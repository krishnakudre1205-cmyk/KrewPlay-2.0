# KrewPlay 2.0 Streaming Architecture & ABR Engine

## Overview
Streaming in KrewPlay 2.0 replaces single-file HTTP Range playback with **True Adaptive Bitrate (ABR)** streaming via open standards (MPEG-DASH / MSE with HLS compatibility) supported by a clean HTTP 206 single-file fallback.

---

## 1. Video Processing & Multi-Representation Ladder

### Ingestion & Processing Pipeline
```
[ Video File Upload ]
        │
        ▼
[ Metadata Extraction ] ── (Resolution, FPS, Bitrate, Codec, Audio Tracks)
        │
        ▼
[ Representation Ladder Selection ]
  (Generates ONLY renditions at or below source resolution)
        │
        ├── 1080p (FHD): 1920x1080 @ 4.5 Mbps  (if source >= 1080p)
        ├── 720p  (HD) : 1280x720  @ 2.5 Mbps  (if source >= 720p)
        ├── 480p  (SD) : 854x480   @ 1.2 Mbps  (if source >= 480p)
        └── 360p  (LD) : 640x360   @ 600 Kbps  (Always generated)
        │
        ▼
[ Asynchronous FFmpeg Batch Job ] ── (Static chunked segments + Manifest generation)
        │
        ▼
[ Storage Upload & Movie Status READY ]
```

---

## 2. ABR Decision Engine (`AbrController`)

The `AbrController` monitors network conditions and buffer levels to dynamically select the optimal video quality representation.

### Inputs Measured Continuously:
- **Measured Throughput**: Exponential Moving Average (EMA) of segment download speeds ($Mbps$).
- **Buffer Occupancy**: Current seconds of decoded video in the `SourceBuffer`.
- **Frame Drop Rate**: Ratio of dropped frames to total rendered frames (where supported by `HTMLVideoElement`).
- **Network Stability**: Variance of download speed over the last 5 segments.

### Quality Switch Algorithm & Hysteresis:
```
                      ┌──────────────────────┐
                      │    Current Quality   │
                      └──────────┬───────────┘
                                 │
           ┌─────────────────────┴─────────────────────┐
           ▼                                           ▼
[ Network Degradation ]                     [ Network Improvement ]
- Buffer < 5s OR                            - Buffer > 15s AND
- Throughput < Current Bitrate              - Throughput > 1.4x Next Bitrate AND
         │                                  - Cooldown (10s) elapsed
         ▼                                             │
[ IMMEDIATE DOWN-SWITCH ]                              ▼
 (Select 360p/480p)                         [ CAUTIOUS UP-SWITCH ]
                                             (Increment quality by 1 step)
```

### Protection Against Oscillation (Hysteresis):
- Up-switching requires measured throughput to exceed the target bitrate by a safety margin of **$40\%$ ($1.4\times$)**.
- Up-switching enforces a **10-second cooldown** timer between resolution upgrades.
- Down-switching is **immediate** when buffer occupancy falls below **5 seconds** or segment request fails.

---

## 3. Buffer Management (`BufferController`)

- **Target Buffer**: 20 seconds ahead of current playhead.
- **Max Buffer**: 45 seconds to prevent excessive RAM/storage usage.
- **Starvation Recovery**: Automatically switches to lowest rendition (360p) and pauses playback briefly to fill 3 seconds of buffer before resuming.

---

## 4. Fallback Architecture (`StreamingService`)

```
StreamingService
  ├── AdaptiveStream (DASH/MSE / Multi-rendition) ── Primary ABR
  └── RangeFallback  (HTTP 206 Single File MP4)  ── Legacy / Direct Playback Fallback
```
- If manifest parsing fails or browser lacks MSE support, the player seamlessly falls back to HTTP Range single-file playback.
