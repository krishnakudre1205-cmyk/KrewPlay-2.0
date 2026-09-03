# KrewPlay 1.x vs 2.0 Feature Matrix

## Feature Comparison Matrix

| Feature | KrewPlay 1.x Behavior | KrewPlay 2.0 Implementation | Status | Test Method |
| :--- | :--- | :--- | :--- | :--- |
| **Authentication** | JWT authentication, bcrypt hashing, local storage persistence | Modular JWT Auth service, secure cookies/headers, strict Zod validation, token renewal | Planned (Phase 3) | Unit tests (auth routes), E2E login/register flow |
| **Movie Discovery & Home** | Movie grid, categories, search bar, continue watching row | Exact UI visual match, optimized search indexing, continuous progress sync | Planned (Phase 2 & 12) | Component UI visual check, mock search tests |
| **My Library & Upload** | Single upload endpoint, client-side progress bar, direct S3 upload | Resumable chunked upload pipeline, async background FFmpeg worker, status reporting | Planned (Phase 4 & 6) | Upload integration test, bad file validation test |
| **Video Streaming** | HTTP 206 Range requests / single MP4 file | True ABR (DASH/MSE multi-representation 360p-1080p) + HTTP 206 Fallback | Planned (Phase 7) | ABR network throttling simulation tests |
| **Auto Quality Switching** | Manual quality selector or single representation | Dynamic `AbrController` with hysteresis, throughput estimation, buffer monitoring | Planned (Phase 7) | Network degradation unit & integration tests |
| **Watch Rooms & Code** | Socket.IO room code join/create, room lock toggle | Modular `RoomSocket` service, authorization middleware, state recovery on reconnect | Planned (Phase 8) | Socket integration tests (multi-client) |
| **Authoritative Clock Sync** | Server ping/pong clock offset estimation | Calibrated NTP-style `ClockSync` with RTT filtering and 10s re-calibration | Planned (Phase 9) | Time offset unit math tests, simulated delay tests |
| **Drift Correction** | 4-tier drift threshold ($<250$ms, $250-500$ms, $500-2000$ms, $>2000$ms) | Configurable `DriftController` with smooth progressive rate changes & HUD telemetry | Planned (Phase 9) | Simulated drift injection tests |
| **Room Chat** | Socket chat messages with quick emote buttons | Validated, rate-limited room chat with XSS sanitization and timestamping | Planned (Phase 10) | Socket message unit tests, rate-limit test |
| **Emoji Reactions** | Realtime floating emoji reactions | Realtime synchronized floating reaction canvas overlay | Planned (Phase 10) | UI reaction burst test |
| **WebRTC Voice Chat** | Socket.IO signaling WebRTC peer connections | Modular `VoiceService` with auto-reconnect, mute controls, speaking state indicator | Planned (Phase 11) | Peer signaling unit tests |
| **Continue Watching** | Basic local storage playhead saving | Server-synced watch history per user with percentage calculation | Planned (Phase 12) | Watch progress API integration test |
| **Mobile App (Android)** | Capacitor wrapper | Capacitor 6 Android wrapper with touch gesture support & orientation lock | Planned (Phase 13) | Android emulator / mobile viewport check |
| **Security & Headers** | Basic CORS and helmet setup | Strict Helmet rules, rate limiting, S3 presigned URL authorization, Zod validation | Planned (Phase 14) | OWASP security audit checklist, lint security scan |
| **Testing Infrastructure** | Basic placeholder scripts (`"test": "echo ..."`)| Vitest / Jest unit tests, integration test suite, GitHub Actions CI pipeline | Planned (Phase 15 & 16)| `npm test` execution, CI status check |
