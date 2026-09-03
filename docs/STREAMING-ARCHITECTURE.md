# KrewPlay 2.0 Streaming Architecture Specification

## Overview
KrewPlay 2.0 uses a **Source-Tailored Streaming Strategy** designed for maximum performance, rock-solid reliability, and **₹0 infrastructure cost**.

---

## 1. Canonical Streaming Strategies by Movie Source

| Source Mode | Primary Technology | Delivery Format | ABR Switching Mechanism | Fallback Mechanism |
| :--- | :--- | :--- | :--- | :--- |
| **1. UPLOAD MOVIE** | Server FFmpeg / DASH.js / MSE | MPEG-DASH (`.mp4` / `.m4s` + `manifest.mpd`) | Seamless `SourceBuffer` MSE switching via `AbrController` | Single Original HTTP Range MP4 |
| **2. PASTE VIDEO URL** | External Stream / HLS / MSE | HLS (`.m3u8`) or Direct MP4 | Native HLS.js / HTML5 Range switching | Single Direct Stream URL |
| **3. PLAY LOCAL FILE** | In-Browser FFmpeg WASM / Blob | Local MP4 Representations | Progressive Local Quality Switching (Playhead Preserved) | Local Original Blob URL (0s Delay) |

---

## 2. Uploaded Movie Canonical Pipeline

```text
[Uploaded Movie File]
       ↓
POST /api/movies/upload (Multer disk storage)
       ↓
Database Record Created (status: "uploaded")
       ↓
Background VideoWorker (FFmpeg CLI)
       ↓
Source Inspection (Height, Bitrate, Codec)
       ↓
Multi-Rendition Fragmented MP4 (fMP4) Generation
       ↓
MPEG-DASH Manifest Generation (manifest.mpd)
       ↓
Database Status Update (status: "ready")
       ↓
Frontend UploadedMovieSource → DASH.js / MSE Engine
       ↓
Shared AbrController (Throughput + Buffer Depth Monitoring)
```

---

## 3. Storage Layout Specification

Uploaded media assets are organized in the backend storage directory:

```text
storage/
  uploads/
    <movieId>/
      original.mp4                   # Original uploaded source file
      manifest.mpd                   # Canonical MPEG-DASH Manifest
      audio_128k/
        init.mp4                     # Audio Initialization Segment
        chunk-001.m4s                # Audio Media Segments
        chunk-002.m4s
      360p/
        init.mp4                     # 360p Video Initialization Segment
        chunk-001.m4s                # 360p Video Media Segments
      480p/
        init.mp4
        chunk-001.m4s
      720p/
        init.mp4
        chunk-001.m4s
      1080p/
        init.mp4
        chunk-001.m4s
```

---

## 4. Segment & Manifest Specification

- **Video Codec**: H.264 (AVC) Baseline/Main/High profile for 100% cross-browser compatibility.
- **Audio Codec**: AAC-LC 128 kbps (stereo).
- **Segment Duration**: 4.0 seconds per fragment (GOP size = $4 \times \text{FPS}$).
- **Container**: Fragmented MP4 (`fMP4`) with `moov` initialization segment and `moof` / `mdat` media fragments.
- **DASH Manifest (`manifest.mpd`)**: Standard ISO/IEC 23009-1 MPD containing:
  - Video AdaptationSet (`Representation` nodes for 360p, 480p, 720p, 1080p).
  - Audio AdaptationSet (`Representation` node for 128k AAC).

---

## 5. Player & Shared ABR Controller Flow

1. **Initialization**: Frontend fetches `/api/movies/:id` $\rightarrow$ returns `videoUrl` (`/storage/uploads/<id>/manifest.mpd`) and `renditions` array.
2. **Playback Layer**: `UploadedMovieSource` attaches `dashjs` MSE engine to `<video>` element.
3. **ABR Metrics**: `AbrController` monitors real-time segment download throughput (`recordSample(bytes, ms)`) and player buffer depth:
   - **Emergency Down-Switch**: Triggered when buffer depth $< 5.0$ seconds.
   - **Cautious Up-Switch**: Triggered when buffer depth $> 15.0$ seconds and throughput exceeds next bitrate by $\ge 1.4\times$ margin with 10s cooldown hysteresis.
4. **Playback Position Continuity**: Playhead `currentTime` is maintained seamlessly across representation switches by the MSE buffer engine without restarting.

---

## 6. Failure Handling & Zero-Cost Infrastructure

- **Server Without FFmpeg**: If backend host machine lacks FFmpeg CLI, `VideoWorker` logs a warning and marks the movie `status: "ready"` with the original single MP4 file URL.
- **Transcode Job Failure**: If background encoding fails, the movie falls back to `videoUrl = original.mp4`.
- **Zero Cost Guarantee**: 100% open-source local FFmpeg CLI + Express.js static file serving. Zero paid cloud transcoding services (₹0 software cost).
