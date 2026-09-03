# KrewPlay 2.0 Phased Roadmap

## Implementation Strategy
KrewPlay 2.0 is built systematically across **18 distinct phases (Phase 0 to Phase 17)**. Each phase must be fully verified, linted, tested, and documented before proceeding.

---

## Phase Breakdown

### Phase 0: Reference Audit & Architecture Documentation
- Inspect KrewPlay 1.x reference codebase.
- Verify directory state for `E:\KrewPlay-2.0`.
- Create foundational documentation (`docs/*`).
- Produce reference feature matrix and architectural blueprints.

### Phase 1: Clean Project Initialization
- Scaffold fresh Vite + React 19 + TypeScript frontend in `E:\KrewPlay-2.0`.
- Scaffold Express 5 + Node.js + TypeScript backend in `E:\KrewPlay-2.0\server`.
- Configure ESLint, Prettier, TypeScript strict mode, and workspace npm scripts.
- Initialize clean Git repository.

### Phase 2: Design System & UI Recreation
- Recreate KrewPlay 1.x visual design system (dark slate theme, glassmorphism, accent colors, typography).
- Build layout shell: Navbar, Sidebar, Footer, Base Modal, Dropdowns, Toast System.
- Recreate page UI shells: Home, Host, Join, Room, Login, Account.
- **Update**: Implement `+ ADD MOVIE` source-selection UI modal (Upload Movie, Paste Video URL, Play Local File).

### Phase 3: Authentication & User Management
- Implement JWT authentication backend service and password hashing (`bcryptjs`).
- Protected API routes & frontend Auth Provider context (`useAuth`).
- User profile, login, registration, and session persistence.

### Phase 4: Multi-Source Movie Ingestion Pipeline
- Implement `MovieSource` abstraction layer (`UploadedMovieSource`, `RemoteUrlSource`, `LocalFileSource`).
- Recreate My Library UI, upload dropzone, upload progress indicator.
- Implement server Multer upload handling with file type/size validation.
- Implement URL paste parser and Local File picker handlers.

### Phase 5: Storage & Database Abstraction
- Implement Database Repository layer (`UserRepo`, `MovieRepo`, `RoomRepo`) targeting SQLite/libSQL.
- Implement Storage Service abstraction (S3 / Local file adapter).
- Signed/authorized URL generator for video stream access.

### Phase 6: Video Processing Pipeline
- Build asynchronous server background worker for uploaded videos.
- Implement open-source FFmpeg CLI executor to extract metadata and build multi-representation renditions (360p, 480p, 720p, 1080p).
- Track job statuses (`uploaded` → `validating` → `processing` → `ready` → `failed`).

### Phase 7: Adaptive Streaming & Multi-Source ABR Engine
- Build shared `AbrController`, `BufferController`, and `ThroughputEstimator`.
- Implement `LocalRenditionBuilder` for progressive background local file ABR (instant Blob playback with WASM/MSE background renditions).
- Implement DASH/MSE manifest player component with auto and manual quality selection.
- Implement clean HTTP 206 Range fallback mode.

### Phase 8: Watch Rooms Infrastructure
- Build Room management service and socket events (`create_room`, `join_room`, `leave_room`, `room_state`).
- Room authorization, host permissions, participant presence tracking, room locking.

### Phase 9: Authoritative Synchronization
- Reimplement NTP clock synchronization (`sync_ping` / `sync_pong`, RTT calculation, offset estimation).
- Reimplement Host authority player controls (`play`, `pause`, `seek`).
- Build multi-stage drift correction algorithm ($<250\text{ms}$ none, $250-500\text{ms}$ micro-rate, $500-2000\text{ms}$ rate, $>2000\text{ms}$ hard seek).
- Developer Sync HUD telemetry.

### Phase 10: Room Chat & Realtime Reactions
- Implement room chat socket pipeline with timestamping, message limits, rate limiting, and sanitization.
- Floating emoji reactions overlay with canvas/CSS particle animation.

### Phase 11: WebRTC Voice Chat
- Implement peer-to-peer WebRTC voice signaling via Socket.IO.
- Microphone permission handling, mute/unmute toggle, speaking indicators, connection state recovery.

### Phase 12: Continue Watching & Notifications
- Track user watch progress per movie across all 3 source modes.
- "Continue Watching" row on Home page.
- In-app notification system.

### Phase 13: Mobile & Capacitor Integration
- Configure Capacitor Android build.
- Optimize touch controls, responsive mobile room UI, full-screen orientation handling.
- Mobile local file picker integration and memory-safe direct local playback fallback.

### Phase 14: Security Hardening
- Helmet headers, CORS policies, strict input validation (Zod schemas), socket payload security checks.
- Prevent secret leakage, setup `.env.example`.

### Phase 15: Testing & Performance Optimization
- Write unit tests for ABR engine, local file source resolution, sync math, auth service, and room socket handlers.
- Simulated ABR network stress tests and local file playback memory profiling.

### Phase 16: CI/CD Pipeline
- Configure GitHub Actions workflow running lint, format check, TypeScript check, unit tests, and production build verification.

### Phase 17: Final Production-Readiness Audit
- Complete verification of definition-of-done checklist.
- Full end-to-end audit report.
