# Local WASM Transcoding & ABR Feasibility Audit

## Overview
This document evaluates the technical feasibility of performing **in-browser WebAssembly (WASM) media transcoding** for `Play Local File` in KrewPlay 2.0.

---

## 1. Chosen Technical Approach

- **Core Library**: `@ffmpeg/ffmpeg` (v0.12+) compiled with Emscripten to WebAssembly.
- **Execution Model**: Dedicated WebWorker thread to prevent blocking the React UI thread or main video rendering looper.
- **Input Pipeline**: HTML5 `File` object converted to `Uint8Array` in chunks or mapped into WASM Virtual File System (MEMFS / OPFS).
- **Output Storage**: Local OPFS (Origin Private File System) / Blob URLs managed by `LocalRepresentationStore`.
- **Playback Integration**: Dynamic Blob URL swapping via `LocalFileSource` / MediaSource Extensions (MSE).

---

## 2. Technical Evaluation & Comparison

| Vector | In-Browser FFmpeg WASM | Server-Side FFmpeg (Upload) | Direct Local Original Playback |
| :--- | :--- | :--- | :--- |
| **Server Cost** | **₹0** (100% Client-Side) | High CPU / Server Transcode | **₹0** (100% Client-Side) |
| **Server Storage** | **0 Bytes** | 100MB–5GB per movie | **0 Bytes** |
| **Privacy** | 100% On-Device (0 bytes sent) | File sent to server | 100% On-Device |
| **Start Delay** | **0 Seconds** (Original Blob URL) | Wait for upload + transcode | **0 Seconds** |
| **Processing Speed** | ~0.3x–0.8x realtime (Slow) | ~3x–10x realtime (Fast) | N/A (No processing) |
| **Browser Compatibility** | Chrome, Edge, Firefox (Desktop) | All Browsers | All Browsers |
| **Android / Mobile** | **Not Recommended** (RAM/CPU throttling) | All Devices | Fully Supported |

---

## 3. Browser & Mobile Constraints

### 3.1 Memory (RAM) Limitations
- In-browser WebAssembly memory instances require contiguous SharedArrayBuffer / WebAssembly.Memory allocations (typically 1GB–2GB limit per tab in 32-bit/64-bit browsers).
- Transcoding a full 1080p 2-hour movie inside browser WASM can cause `OOM (Out Of Memory)` crashes if the file is loaded entirely into a single JS ArrayBuffer.
- **Mitigation**: Transcoding MUST be restricted to **small video clips or progressive chunking**, or gracefully fall back to **Original Quality Local Playback** on memory-constrained devices.

### 3.2 Mobile / Capacitor Android Limitations
- Android Webviews enforce a strict per-app heap limit (~512MB).
- Android OS aggressively throttles background WebWorkers when CPU spikes or the app is minimized.
- **Mobile Strategy**: On Android/Capacitor, KrewPlay **locks to Original Quality Local Playback** (`Local Original`), utilizing native hardware MediaCodec for smooth playback without WASM overhead.

---

## 4. Codec & Packaging Compatibility (MSE)

- Native browser `HTMLVideoElement` and MSE require fragmented MP4 (`fMP4`) or WebM format (`video/mp4; codecs="avc1.42E01E, mp4a.40.2"`).
- Standard FFmpeg MP4 output must include `-movflags +faststart` or fragmented MP4 flags (`-movflags frag_keyframe+empty_moov`) to enable MSE segment playback.

---

## 5. Security & Privacy Safeguards

- **Zero Data Transmission**: Video file bytes remain strictly inside the user's browser memory / OPFS.
- **CORS / SharedArrayBuffer Headers**: Cross-Origin Opener Policy (`COOP`) and Cross-Origin Embedder Policy (`COEP`) configured in Vite for multi-threaded WASM support.
