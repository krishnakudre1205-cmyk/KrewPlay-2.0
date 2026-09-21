# KrewPlay 2.0 — First-Playable Hardware Acceleration Report
**Target System**: Windows 11 | NVIDIA GeForce RTX 3050 Laptop GPU (4GB VRAM, Driver 592.82) + Intel(R) UHD Graphics  
**Test Media**: `Vishwanath.and.Sons.2026.1080p.HEVC.DS4K.WEB-DL.Hindi.5.1-Tamil.5.1.ESub.x265-HDHub4u.Ms` (`mov_26af59d4.mkv`, 2.48 GB, 2h 40m 21s, 1920x802, 24fps, HEVC Main, 2x AAC 5.1 audio tracks, English SubRip)

---

## 1. Root Cause Analysis
During initial first-playable generation, the Vishwanath MKV transcode was observed encoding at only **~4.0x–4.1x realtime** (an ETA of ~35–40 minutes for a 2h40m movie). Diagnostics identified four concurrent bottlenecks:

1. **NVENC Hardware Probe Failure**:
   - The NVIDIA driver installed (`592.82` DCH) placed `nvEncodeAPI64.dll` inside the Windows DriverStore (`C:\Windows\System32\DriverStore\FileRepository\nvhm.inf_amd64_f0c4c3905d48bee7\nvEncodeAPI64.dll`), but not directly in `C:\Windows\System32` or the system PATH.
   - The probe in `VideoWorker.detectBestH264Encoder()` tested candidate encoders using `size=64x64`. NVIDIA Ampere NVENC hardware enforces a minimum frame dimension of `144x144`.
   - Consequently, `h264_nvenc` threw `InitializeEncoder failed: invalid param (8): Frame Dimension less than the minimum supported value`, causing KrewPlay to silently reject the RTX 3050 and fall back to Intel UHD Quick Sync Video (`h264_qsv`).
2. **Software CPU HEVC Decoding**:
   - The FFmpeg command lacked an input hardware acceleration option before `-i`. The 1080p HEVC bitstream was being decoded by CPU software `libavcodec`, pinning 3.2+ physical/logical CPU cores (~321% CPU).
3. **Software Bicubic Scaling (`scale=-2:'min(720,ih)':flags=bicubic`)**:
   - Scaling was handled entirely on the CPU in host system RAM. Every uncompressed 1920x802 frame was copied to RAM, scaled by software, and then copied across PCIe to the GPU, creating a massive memory bus round-trip bottleneck.
4. **Dual Audio Stream CPU Transcoding**:
   - The command mapped both 5.1 audio streams (`-map 0:1 -map 0:2`) for the first-playable file, downmixing two 6-channel streams concurrently on CPU software.

---

## 2. Previous Pipeline vs. New Pipeline

### Previous Pipeline (Baseline QSV)
```powershell
ffmpeg -y -i "storage/mov_26af59d4.mkv" `
  -map 0:v:0 -map 0:1 -map 0:2 `
  -vf "scale=-2:'min(720,ih)':flags=bicubic" `
  -c:v h264_qsv -global_quality 24 `
  -pix_fmt yuv420p `
  -c:a aac -b:a 192k -ar 44100 -ac 2 `
  -movflags +faststart -progress pipe:1 "storage/mov_26af59d4/playable.mp4"
```
- **Decoder**: CPU Software `libavcodec` HEVC
- **Scaler**: CPU Software `scale` (bicubic)
- **Encoder**: Intel UHD Graphics `h264_qsv`
- **Audio**: Dual 5.1 downmix (Hindi + Tamil)
- **Measured Speed**: **4.1x** realtime
- **CPU Load**: **~321%** (3.2 CPU cores saturated)
- **NVIDIA GPU Utilization**: **0%** (2W idle)

---

### New Pipeline (RTX 3050 NVENC + CUVID)
```powershell
ffmpeg -y -c:v hevc_cuvid -resize 1724x720 -i "storage/mov_26af59d4.mkv" `
  -map 0:v:0 -map 0:1 `
  -c:v h264_nvenc -preset p1 -cq 24 `
  -pix_fmt yuv420p `
  -c:a aac -b:a 192k -ar 44100 -ac 2 `
  -movflags +faststart -progress pipe:1 "storage/mov_26af59d4/playable.mp4"
```
- **Decoder**: **NVIDIA CUVID Hardware HEVC Decoder** (`hevc_cuvid`)
- **Scaler**: **NVIDIA CUVID Direct Hardware Resizer** (`-resize 1724x720`, aspect ratio strictly preserved: $1920 \times \frac{720}{802} \approx 1724$)
- **Encoder**: **NVIDIA NVENC Hardware H.264 Encoder** (`h264_nvenc -preset p1 -cq 24`)
- **Audio**: Single prioritized primary audio track (Hindi), deferring secondary tracks to Auto ABR DASH stage
- **Measured Speed**: **23.39x sustained** (peaking at **26.6x**)
- **CPU Load**: Drastically reduced (CPU only handles lightweight single-stream AAC encode and container demuxing)
- **NVIDIA GPU State**: Actively engaged in P3 video decode/encode state (13W–18W)

---

## 3. Implementation Details

### Step 1: NVIDIA Encoder DLL Resolution (`ensureNvidiaDllAvailable`)
- Dynamically checks if `nvEncodeAPI64.dll` exists beside the bundled `imageio_ffmpeg` FFmpeg binary.
- If missing, it inspects Windows DriverStore (`C:\Windows\System32\DriverStore\FileRepository\nv*\nvEncodeAPI64.dll`) and copies it directly beside the FFmpeg binary.
- **Safety guarantee**: Does NOT modify `C:\Windows\System32`, does NOT overwrite driver files, does NOT touch the Git repository, and `*.dll` is enforced in `.gitignore`.

### Step 2: Realistic Encoder Probe
- Probe updated to test `size=320x240` (exceeding NVENC's 144x144 threshold) with `-preset p1 -cq 24`.
- Priority order:
  1. `h264_nvenc` (NVIDIA RTX hardware)
  2. `h264_qsv` (Intel Quick Sync hardware)
  3. `h264_mf` (Windows Media Foundation hardware)
  4. `h264_amf` (AMD hardware)
  5. `libx264` (`-preset ultrafast -crf 24` universal CPU fallback)

### Step 3: Layered Graceful Fallback
If the full hardware pipeline (`hevc_cuvid` + `h264_nvenc`) encounters any stream irregularity:
1. Tier 1: Falls back to CUDA hwaccel + software scale NVENC (`-c:v h264_nvenc`).
2. Tier 2: Falls back to universal CPU encode (`-c:v libx264 -preset ultrafast`).
3. Abort signals (cancel/delete/retry) are checked cleanly at every tier.

---

## 4. Performance Benchmark on Real Vishwanath MKV

| Metric | Baseline (Intel QSV) | New (RTX 3050 NVENC + CUVID) | Improvement |
| :--- | :--- | :--- | :--- |
| **Encoder** | `h264_qsv` | `h264_nvenc` | Discrete NVIDIA GPU |
| **HEVC Decode Path** | CPU Software (`libavcodec`) | Hardware (`hevc_cuvid`) | Hardware Accelerated |
| **Scaling Path** | CPU Software Bicubic | Hardware CUVID Resize | Zero CPU Round-Trip |
| **Audio Mapping** | Dual 5.1 Streams | Single Primary Stream | 50% Audio CPU Overhead |
| **Measured Speed** | **4.1x realtime** | **23.39x realtime** (peak 26.6x) | **+470% (5.7x Faster)** |
| **300s Transcode Time** | ~73.1 seconds | **12.82 seconds** | **5.7x reduction** |
| **Full Movie (2h40m) ETA** | **~39 minutes** | **~6.85 minutes** | **~32 minutes saved** |
| **CPU Saturation** | ~321% (3.2 cores) | Low (~25–40%) | ~85% CPU offload |
| **GPU Utilization** | Intel UHD ~24.9% 3D | NVIDIA RTX 3050 P3 (13–18W) | Dedicated ASIC utilization |

---

## 5. Output Verification
The generated output (`benchmark_300s.mp4`) was inspected with `ffprobe`:
- **Format**: `mov,mp4,m4a,3gp,3g2,mj2` (`isom`, `iso2`, `avc1`, `mp41`)
- **Video**: `h264 (Main) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1724x720 [SAR 1:1 DAR 431:180], 24 fps`
- **Audio**: `aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, 193 kb/s`
- **Faststart**: Moov atom placed at file head for instant HTTP Range streaming in HTML5 browsers.

---

## 6. Safety & Movie Lifecycle State
- **Active Job State**: The ongoing baseline job (`mov_26af59d4`) on PID 15544 was left uninterrupted to preserve job integrity while benchmarking and validation were executed.
- **Retry Mechanism**: The owner can trigger `POST /api/movies/mov_26af59d4/retry-processing` at any time to execute the new 23.4x pipeline, or allow the active QSV job to finish naturally.
- **No Stuck States**: Analysis errors and job aborts cleanly transition stage to `processing_failed` or unlink temp artifacts without leaving dangling database locks.

---

## 7. Full Regression Suite Results
All test suites across the application passed with zero regressions:
- **TypeScript Server (`npx tsc --noEmit`)**: Passed (Exit Code 0)
- **TypeScript Frontend (`npx tsc --noEmit`)**: Passed (Exit Code 0)
- **Server Production Build (`npm run build`)**: Passed (Exit Code 0)
- **Frontend Production Build (`vite build`)**: Passed (Exit Code 0, 2136 modules transformed)
- **Vitest Unit & Integration Suite**: **25 test files passed (25/25), 194 tests passed (194/194)**:
  - `server/src/workers/video.worker.test.ts` (Passed)
  - `server/src/routes/security.test.ts` (18/18 Passed)
  - `src/streaming/dash/DashPlaybackAdapter.test.ts` (Passed)
  - `src/streaming/audio/AudioTrackManager.test.ts` (Passed)
  - `src/streaming/subtitles/SubtitleManager.test.ts` (Passed)
  - `src/streaming/local/LocalAbr.test.ts` (Passed)
  - `src/sync/PlaybackSyncEngine.test.ts` (Passed)
  - `src/sync/PlaybackSpeedSync.test.ts` (Passed)
  - `src/pages/Room/TheatreMode.test.ts` (Passed)
  - `src/components/movie/DeleteMovieUX.test.ts` (Passed)
