# KrewPlay 2.0 Technical Architecture

## Overview
KrewPlay 2.0 is a clean-slate rebuild of KrewPlay 1.x designed for maximum reliability, true adaptive bitrate streaming across multiple movie sources, rock-solid room synchronization, modular code architecture, zero-cost operations, and complete cross-platform support (Desktop Web & Capacitor Android).

---

## 1. High-Level System Architecture

```
[ Web Browser / Android App ]
             │
      ┌──────┴──────────────────────────┐
      │  Frontend (React 19 + Vite + TS) │
      │                                 │
      │  MovieSource Abstraction Layer  │
      │   ├── UploadedMovieSource       │
      │   ├── RemoteUrlSource           │
      │   └── LocalFileSource           │
      └──────┬──────────────────┬───────┘
             │ HTTP / REST      │ Socket.IO / WebSockets
             ▼                  ▼
      ┌─────────────────────────────────┐
      │ Backend Server (Express + TS)   │
      └──────┬──────────────────┬───────┘
             │                  │
   ┌─────────┴────────┐  ┌──────┴───────────────┐
   │ SQLite / libSQL  │  │ Object Storage      │
   │ Database         │  │ (Supabase S3 / R2 / │
   └──────────────────┘  │ Local Storage)      │
                         └─────────────────────┘
```

---

## 2. Movie Source Abstraction Architecture

KrewPlay 2.0 unifies video playback across **Three Primary Movie Source Modes** (with future extension points):

```
MovieSource (Interface)
  ├── UploadedMovieSource         (Stored on KrewPlay server/S3 with pre-generated ABR)
  ├── RemoteUrlSource             (External direct MP4 or CORS HTTP stream)
  └── LocalFileSource             (Local file from user disk / File System API)
  │
  ├── [Future Extension] CloudImportSource
  └── [Future Extension] P2pLocalWatchSource
```

### Source Mode Breakdown

| Source Mode | Ingestion Flow | Immediate Playback | ABR Support | Storage Impact |
| :--- | :--- | :--- | :--- | :--- |
| **1. Upload Movie** | File uploaded to KrewPlay server/storage | Instant once validated | Full ABR via server FFmpeg renditions (360p–1080p) | Server/S3 Storage |
| **2. Paste Video URL** | Direct URL input | Instant HTTP Range stream | Single representation fallback or Manifest ABR | ₹0 Server Storage |
| **3. Play Local File** | Selected via File System / HTML File Picker | **INSTANT** (Original local Blob URL) | **Progressive Local Quality Switching** (In-browser WebAssembly FFmpeg / Blob URL replacement with playhead preservation) | Local OPFS / IndexedDB cache only (NO server upload) |
| *Cloud Import (Future)* | OAuth Cloud Storage fetch | Streamed via proxy | Server-assisted ABR | Temporary Server Cache |
| *P2P Watch (Future)* | WebRTC data channel chunking | Chunk-buffered | P2P ABR segment distribution | Local RAM / IndexedDB |

---

## 3. Unified Streaming & ABR Engine Architecture

To avoid duplicating ABR logic across source modes, KrewPlay 2.0 uses a single shared streaming engine:

```
StreamingEngine
  ├── AdaptiveRepresentationSource   (Multi-rendition ABR via DASH / MSE)
  └── SingleRepresentationFallback  (Direct HTTP 206 Range / Local Blob)

AbrEngine (Shared Single Instance)
  ├── ThroughputEstimator    (Calculates network/disk read throughput)
  ├── AbrController          (Hysteresis-driven 10s cooldown quality switcher)
  ├── BufferController       (15s–30s buffer target and starvation recovery)
  ├── QualitySelector        (Auto ABR vs manual resolution lock)
  └── RecoveryController     (Segment retry & graceful single-representation fallback)
```

---

## 4. Local File Progressive ABR Pipeline

For `Play Local File`, the user experience is designed for **instant playback with background rendition building**:

```
[ User Selects Local Video File ]
               │
               ▼
[ Immediate Original Playback ] ── (Blob URL / FileReader MSE, 0s delay)
               │
               ▼ (Background Task)
[ WebWorker / FFmpeg.wasm Local Transcoder ]
               │
               ├── Builds 360p rendition   ──► Registered in Local Manifest
               ├── Builds 480p rendition   ──► Registered in Local Manifest
               ├── Builds 720p rendition   ──► Registered in Local Manifest
               └── Builds 1080p rendition  ──► Registered in Local Manifest
               │
               ▼
[ Seamless ABR Quality Switcher Activated ]
```

### Safety & Graceful Degradation Rules:
1. **Zero Waiting**: Playback begins immediately using the file's original representation.
2. **No Server Upload**: Local file renditions are stored in browser origin memory (Origin Private File System / IndexedDB).
3. **Graceful Fallback**: If browser WebAssembly FFmpeg is unsupported or constrained by device memory/CPU, KrewPlay gracefully locks to **Original Quality (Direct Local Playback)** with clear UI feedback.

---

## 5. UI Add Movie UX Flow

The **Add Movie Modal / Action** provides a clean sub-menu:

```
+ ADD MOVIE
    ├── Upload Movie       (Select file -> Upload to server library)
    ├── Paste Video URL    (Paste direct MP4 / HLS / DASH URL)
    └── Play Local File    (Select local file on device -> Instant Playback)
```

---

## 6. Directory Layout & Layered Design

### Frontend (`src/`)
```
src/
├── app/                  # Application initialization & providers
├── assets/               # Static icons, logos, stylesheets
├── components/           # UI components
│   ├── common/           # Buttons, Modals, AddMovieModal
│   ├── layout/           # Navbar, Sidebar, Footer, Layout wrapper
│   ├── movie/            # MovieCard, MovieGrid, SourceSelector, UploadDropzone
│   ├── player/           # Theater Player, Controls, QualitySelector, HUD
│   └── room/             # TopBar, ChatPanel, VoiceBar, ThemeParticles
├── config/               # API endpoints, themes, feature flags
├── hooks/                # Custom React hooks (useAuth, useSync, useAbr, useMovieSource)
├── pages/                # Top-level page views (Home, Host, Join, Room, Login, Account)
├── services/             # API client, Storage client, WebRTC voice
├── sockets/              # Socket.IO client event emitters
├── streaming/            # Adaptive Bitrate Engine
│   ├── sources/          # MovieSource, UploadedSource, RemoteUrlSource, LocalFileSource
│   ├── AbrController.ts
│   ├── BufferController.ts
│   ├── LocalRenditionBuilder.ts  (WebAssembly FFmpeg background worker)
│   └── ThroughputEstimator.ts
├── sync/                 # ClockSync, DriftController, SyncTelemetry
├── types/                # TypeScript interfaces and type declarations
└── utils/                # Helper utilities (formatters, network test)
```

### Backend (`server/src/`)
```
server/src/
├── config/               # Database & S3 configuration
├── controllers/          # Auth, Movie, Room, Stream controllers
├── middleware/           # Auth guard, Zod validation, rate limiter
├── repositories/         # UserRepo, MovieRepo, RoomRepo
├── routes/               # Express API routes
├── services/             # AuthService, ProcessingService, StorageService
├── sockets/              # RoomSocket, SyncSocket, ChatSocket
├── types/                # Backend schemas
├── utils/                # Security helpers, crypto
└── workers/              # Asynchronous FFmpeg rendition builder (Server upload mode)
```
