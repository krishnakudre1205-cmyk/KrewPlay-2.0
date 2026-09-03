# KrewPlay 2.0 Test Plan

## Overview
Quality assurance in KrewPlay 2.0 relies on automated unit testing, component testing, socket simulation testing, network condition ABR testing, multi-source movie resolution testing, and manual cross-device validation.

---

## 1. Automated Testing Strategy

### 1.1 Backend Unit & Integration Tests (Vitest / Jest)
- **Authentication**: Registration, login with correct/incorrect passwords, JWT generation, expired token rejection.
- **Repository Layer**: CRUD operations on `UserRepo`, `MovieRepo`, `RoomRepo` against SQLite test DB.
- **Socket Handlers**: Room creation, participant join/leave events, host permissions, chat rate limiting.
- **Streaming Endpoints**: Manifest requests, HTTP 206 range chunk responses, valid content-type headers.

### 1.2 Frontend Unit & Logic Tests (Vitest / React Testing Library)
- **`MovieSource` Resolution**: Source selection (`UploadedMovieSource`, `RemoteUrlSource`, `LocalFileSource`).
- **`ClockSync` Engine**: Ping/pong offset calculations, RTT outlier filtering, clock drift math.
- **`DriftController` Logic**: Speed adjustments based on drift thresholds ($<250$ms, $250-500$ms, $500-2000$ms, $>2000$ms).
- **`AbrController` Logic**: Quality selection decisions based on simulated throughput, buffer levels, and local WASM rendition availability.

---

## 2. Multi-Source & ABR Test Scenarios

### 2.1 Movie Source Mode Test Scenarios
1. **Source Mode 1 (Upload Movie)**: Uploads MP4 to server library $\rightarrow$ Async FFmpeg generates renditions $\rightarrow$ Plays ABR DASH stream.
2. **Source Mode 2 (Paste Video URL)**: Pastes external direct MP4 URL $\rightarrow$ Validates CORS/range headers $\rightarrow$ Plays instant HTTP 206 Range stream.
3. **Source Mode 3 (Play Local File - Instant Playback)**: Selects local 4K file $\rightarrow$ Starts playback **instantly (0s delay)** using local Blob URL.
4. **Source Mode 3 (Play Local File - Background ABR)**: Background WASM worker builds 720p/480p renditions $\rightarrow$ Shared `AbrController` dynamically switches resolution without playback interruption.
5. **Source Mode 3 (Play Local File - Low-Memory Fallback)**: On memory-constrained devices, player locks to Original Local Quality without crash or stuttering.

### 2.2 Simulated ABR Network & System Test Scenarios
1. **Fast Network ($>10\text{ Mbps}$)** $\rightarrow$ Selects highest rendition (1080p).
2. **Medium Network ($3\text{ Mbps}$)** $\rightarrow$ Selects medium rendition (720p).
3. **Poor Network ($800\text{ Kbps}$)** $\rightarrow$ Downgrades to 480p/360p before buffer starvation occurs.
4. **Sudden Drop ($10\text{ Mbps} \rightarrow 500\text{ Kbps}$)** $\rightarrow$ Immediately switches down to 360p within 1 segment.
5. **Network Recovery ($500\text{ Kbps} \rightarrow 10\text{ Mbps}$)** $\rightarrow$ Cautiously upgrades quality step-by-step with 10s cooldown.
6. **Oscillating Network ($1\text{ Mbps} \leftrightarrow 5\text{ Mbps}$)** $\rightarrow$ Maintains stable rendition without rapid flapping.
7. **Temporary Disconnection (2s outage)** $\rightarrow$ Retries segment download, resumes playback smoothly without crash.
8. **Mobile Network Switch (Wi-Fi to Cellular)** $\rightarrow$ Re-evaluates bandwidth, recovers playback cleanly.
9. **Low-Resolution Source (720p input)** $\rightarrow$ Max quality capped at 720p; no fake 1080p/4K renditions generated.
10. **Late Room Join** $\rightarrow$ Viewer instantly seeks to current synced room playhead upon initial load.

---

## 3. Manual & Cross-Platform Verification

- **Desktop Chrome / Firefox / Edge**: Multi-tab synchronization test (Host + 3 Watchers) across Uploaded, URL, and Local file sources.
- **Mobile Android (Capacitor)**: Touch gesture controls, portrait/landscape rotation, WebRTC voice microphone permissions, local Android file picker.
- **Visual Design Audit**: 1:1 visual match check against KrewPlay 1.x reference screens + new `+ ADD MOVIE` source selector.
