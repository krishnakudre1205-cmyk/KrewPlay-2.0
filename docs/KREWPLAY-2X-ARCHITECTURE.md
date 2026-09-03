# KrewPlay 2.0 Technical Architecture

## Overview
KrewPlay 2.0 is a clean-slate rebuild of KrewPlay 1.x designed for maximum reliability, true adaptive bitrate streaming, rock-solid room synchronization, modular code architecture, zero-cost operations, and complete cross-platform support (Desktop Web & Capacitor Android).

---

## 1. High-Level System Architecture

```
[ Web Browser / Android App ]
             │
      ┌──────┴──────────────────────────┐
      │  Frontend (React 19 + Vite + TS) │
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

## 2. Directory Layout & Layered Design

### Frontend (`E:\KrewPlay-2.0\src\`)
```
src/
├── app/                  # Application initialization & global providers
├── assets/               # Static assets (images, icons, fonts)
├── components/           # Reusable UI components
│   ├── common/           # Buttons, Inputs, Modals, Loading Spinners
│   ├── layout/           # Navbar, Sidebar, Footer, Layout wrapper
│   ├── movie/            # Movie Card, Movie Grid, Upload Dropzone
│   ├── player/           # Theater Player, Controls Overlay, Quality Selector, HUD
│   └── room/             # TopBar, Chat Panel, Voice Bar, Theme Overlay, Reaction Canvas
├── config/               # App configuration, theme tokens, API endpoints
├── hooks/                # Custom React hooks (useAuth, useSync, useAbr, useRoom)
├── pages/                # Top-level page views (Home, Host, Join, Room, Login, Account)
├── services/             # API client, Storage client, WebRTC voice service
├── sockets/              # Socket.IO client event emitters and listeners
├── state/                # Global UI and session state management
├── streaming/            # Adaptive Bitrate Engine (AbrController, BufferController, ManifestParser)
├── sync/                 # Synchronizer (ClockSync, DriftController, Telemetry)
├── types/                # TypeScript interfaces and type declarations
└── utils/                # Helper utilities (formatters, math, network speed test)
```

### Backend (`E:\KrewPlay-2.0\server\src\`)
```
server/src/
├── config/               # Environment variables, database & S3 setup
├── controllers/          # HTTP request handlers (Auth, Movie, Room, Library, Stream)
├── middleware/           # Auth guard, validation middleware, rate limiter, error handler
├── repositories/         # Database access layer (UserRepo, MovieRepo, RoomRepo)
├── routes/               # Express route definitions (/api/auth, /api/movies, /api/rooms)
├── services/             # Core business logic (AuthService, ProcessingService, StorageService)
├── sockets/              # Realtime socket event handlers (RoomSocket, SyncSocket, ChatSocket)
├── types/                # Backend TypeScript types and schemas
├── utils/                # Security helpers, JWT utilities, logging (Pino)
└── workers/              # Asynchronous video processing worker (FFmpeg rendition builder)
```

---

## 3. Modular System Breakdown

### 3.1 Adaptive Bitrate (ABR) Player System
- **Player Interface**: Supports DASH / MSE and multi-resolution manifest streaming with seamless HTTP 206 fallback.
- **AbrController**: Measures segment throughput, estimates network bandwidth, tracks buffer occupancy, and executes conservative quality switching.
- **BufferController**: Maintains target buffer window (e.g. 15-30s), handles starvation prevention, and triggers switch-down on packet drops.

### 3.2 Authoritative Room Synchronization Engine
- **ClockSync**: Periodically calculates Server-Client time offset via NTP-style ping/pong $RTT$ filtering.
- **DriftController**: Continuously checks local video playhead against calculated target room playhead, applying multi-stage drift correction ($<250\text{ms}$ none, $250-500\text{ms}$ micro-rate $1.05\times$, $500-2000\text{ms}$ rate $1.15\times$, $>2000\text{ms}$ seek).
- **SyncTelemetry**: Exposes latency, drift, RTT, and sync state for the developer HUD.

### 3.3 Database & Storage Abstraction Layer
- Database commands routed through strict Repository pattern (`UserRepo`, `MovieRepo`, `RoomRepo`).
- Storage operations encapsulated behind `StorageProvider` interface (supporting S3 API and local file system).

---

## 4. Architectural Rules
1. **Clean Separation**: Components must only render UI; business logic belongs in hooks/services/streaming/sync modules.
2. **No Monolithic Files**: Files exceeding 400 lines must be refactored into distinct sub-modules.
3. **Strict Validation**: All socket payloads and REST endpoints must be validated server-side.
