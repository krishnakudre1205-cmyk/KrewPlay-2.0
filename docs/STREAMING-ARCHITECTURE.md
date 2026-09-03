# KrewPlay 2.0 Streaming Architecture & Multi-Source ABR Engine

## Overview
Streaming in KrewPlay 2.0 provides **True Adaptive Bitrate (ABR)** across **Three Primary Movie Source Modes**:
1. **Uploaded Movie**: Server-transcoded multi-representation manifest streaming (DASH/MSE).
2. **Paste Video URL**: Direct HTTP Range streaming or manifest stream.
3. **Play Local File**: **Instant local playback** with progressive background local rendition generation.

---

## 1. Multi-Source Pipeline & Abstraction Layer

```
                     ┌───────────────────────────────┐
                     │    MovieSource Interface      │
                     └───────────────┬───────────────┘
                                     │
         ┌───────────────────────────┼───────────────────────────┐
         ▼                           ▼                           ▼
[ UploadedMovieSource ]     [ RemoteUrlSource ]         [ LocalFileSource ]
- Server FFmpeg Job         - HTTP Range / CORS Stream   - Local File / OPFS
- DASH / MSE Manifest       - Single or Multi-res       - Instant Blob Playback
- 360p–1080p Ladder         - Direct Range Playback     - Background Local ABR
         │                           │                           │
         └───────────────────────────┼───────────────────────────┘
                                     │
                                     ▼
                     ┌───────────────────────────────┐
                     │       Unified ABR Engine      │
                     │  (Shared across all sources)  │
                     └───────────────────────────────┘
```

---

## 2. Local File Progressive ABR Engine (`LocalRenditionBuilder`)

### Technical Concept:
When a user selects **Play Local File**:
1. **Immediate Playback (0s Delay)**: The player creates a local Blob URL (`URL.createObjectURL(file)`) and starts playback instantly using the original video representation.
2. **Progressive Background Rendition Preparation**:
   - In compatible browser environments (Chrome/Edge desktop), a background WebWorker runs an in-browser WebAssembly FFmpeg transcoder (`@ffmpeg/ffmpeg` / WebCodecs).
   - Renditions are built incrementally: **360p** $\rightarrow$ **480p** $\rightarrow$ **720p** $\rightarrow$ **1080p**.
   - As each rendition finishes, it registers with the local MSE `MediaSource` manifest.
3. **Dynamic Quality Switch**:
   - Once renditions become available, the shared `AbrController` begins monitoring local buffer and decoding performance, dynamically upgrading or downgrading quality.

### Memory & CPU Management Rules:
- **No Server Upload**: Local video files are NEVER uploaded to KrewPlay server storage just to enable ABR.
- **CPU Throttling**: Local WASM transcoding runs at `idle` priority in a dedicated WebWorker to prevent UI freezing or video stuttering.
- **Graceful Fallback**: If device memory/CPU usage exceeds thresholds or WebAssembly is unsupported (e.g. mobile Safari / low-spec Android), the player gracefully locks to **Original Quality Local Playback** with clear UI status (`Local Original (Single Representation)`).

---

## 3. Shared ABR Decision Engine (`AbrController`)

The `AbrController` is source-agnostic and enforces consistent quality selection logic:

### Measured Metrics:
- **Throughput / Read Speed**: Segment download rate (for Remote/Server) or local disk read speed (for Local File).
- **Buffer Occupancy**: Current seconds of decoded video in `SourceBuffer`.
- **Frame Drop Rate**: Rendered vs dropped frame count from `video.getVideoPlaybackQuality()`.

### Switching Rules & Hysteresis:
- **Down-Switch**: Immediate when buffer occupancy $< 5\text{ seconds}$ or frame drop rate $> 15\%$.
- **Up-Switch**: Enforces **10-second cooldown** and requires throughput to exceed target rendition bitrate by **$40\%$ ($1.4\times$)**.
