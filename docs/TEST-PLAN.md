# KrewPlay 2.0 Test Plan

## Overview
Quality assurance in KrewPlay 2.0 relies on automated unit testing, component testing, socket simulation testing, network condition ABR testing, and manual cross-device validation.

---

## 1. Automated Testing Strategy

### 1.1 Backend Unit & Integration Tests (Vitest / Jest)
- **Authentication**: Registration, login with correct/incorrect passwords, JWT generation, expired token rejection.
- **Repository Layer**: CRUD operations on `UserRepo`, `MovieRepo`, `RoomRepo` against SQLite test DB.
- **Socket Handlers**: Room creation, participant join/leave events, host permissions, chat rate limiting.
- **Streaming Endpoints**: Manifest requests, HTTP 206 range chunk responses, valid content-type headers.

### 1.2 Frontend Unit & Logic Tests (Vitest / React Testing Library)
- **`ClockSync` Engine**: Ping/pong offset calculations, RTT outlier filtering, clock drift math.
- **`DriftController` Logic**: Speed adjustments based on drift thresholds ($<250$ms, $250-500$ms, $500-2000$ms, $>2000$ms).
- **`AbrController` Logic**: Quality selection decisions based on simulated throughput and buffer levels.

---

## 2. Simulated ABR Test Scenarios

The ABR engine must pass 10 specific test scenarios under simulated network throttling:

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

- **Desktop Chrome / Firefox / Safari**: Multi-tab synchronization test (Host + 3 Watchers).
- **Mobile Android (Capacitor)**: Touch gesture controls, portrait/landscape rotation, WebRTC voice microphone permissions.
- **Visual Design Audit**: 1:1 visual match check against KrewPlay 1.x reference screens.
