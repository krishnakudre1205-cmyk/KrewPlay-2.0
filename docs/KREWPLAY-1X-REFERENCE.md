# KrewPlay 1.x Reference Document

## Overview
This document provides a comprehensive reference audit of the existing **KrewPlay 1.x** codebase located at `E:\KrewPlay`. KrewPlay 1.x serves as the authoritative visual and functional reference for KrewPlay 2.0.

---

## 1. Project Structure & Tech Stack

### Frontend (`E:\KrewPlay\krewplay`)
- **Framework**: React 19 with Vite, TypeScript
- **Styling**: Tailwind CSS v4, Lucide React icons, Framer Motion animations
- **State & Router**: React Router (v7/v8), Local State, Custom Hooks
- **Realtime**: Socket.IO client (`socket.io-client` v4.8.3)
- **Playback**: Native HTML5 Video Element & `hls.js` (v1.6.16)
- **UI Components**: Custom TopBar, Avatar, ThemeParticles, ActivityToast, Modal dialogs, Toast notifications (`react-hot-toast`)
- **Mobile**: Capacitor Android integration (`@capacitor/android`, `capacitor.config.ts`)

### Backend (`E:\KrewPlay\server`)
- **Runtime**: Node.js (>=20.0.0), Express 5, TypeScript (`tsx` for dev execution)
- **Database**: libSQL (`@libsql/client`) / SQLite local DB with JSON storage fallback (`data/db.json`)
- **Storage**: AWS S3 SDK (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`) targeting Supabase S3 bucket
- **Realtime**: Socket.IO (`socket.io` v4.8.3)
- **Security & Middleware**: `jsonwebtoken`, `bcryptjs`, `helmet`, `cors`, `express-rate-limit`, `compression`, `multer`
- **Logging**: `pino`, `pino-pretty`

---

## 2. Pages & Navigation Audit

| Page / Route | Path | Key UI Components | Functionality |
| :--- | :--- | :--- | :--- |
| **Home** | `/` | `Navbar`, `MainLayout`, Category Pills, Hero Banner, Movie Cards Grid, Continue Watching Carousel, Footer | Movie discovery, search bar, filtering, continue watching progress bar, click card to view/play/create room |
| **Login / Register** | `/login` | Auth Form Card, Tab switcher (Login/Signup), Input fields, Submit buttons, Toast messages | User authentication via JWT token, stored in `localStorage` |
| **Host / Library** | `/host` | Upload Dropzone, Upload Progress Bar, Metadata Form (Title, Description, Poster, Subtitles, Audio), Movie List Table/Grid, Delete Confirmation Modal, Create Room Button | Personal movie library management, video file upload (direct/presigned), metadata editing, storage usage meter |
| **Join Room** | `/join` | Room Code Input, Display Name Input, Avatar Selector (Emoji + Gradient), Join Button | Room entry screen for guest users |
| **Watch Room** | `/room/:id` | `TopBar`, Main Theater Player, Control Bar, Participant List Sidebar, Chat Panel, Emoji Reactions Overlay, Theme Background, Subtitles & Audio Track Switcher | Synchronized group video watch room, host controls, realtime chat, floating emoji reactions, WebRTC voice chat |
| **Account** | `/account` | User Profile Card, Watch History List, Saved Preferences, Storage Usage, Change Password Form | User settings, profile management, watch history clearing |

---

## 3. Playback Synchronization Architecture (1.x Baseline)

### Server Clock Sync Protocol
1. **Clock Calibration**:
   - Client sends `sync_ping` with local timestamp `t0`.
   - Server responds with `sync_pong` containing server timestamp `t1`.
   - Client records arrival timestamp `t2`.
   - Round-Trip Time ($RTT$) = $t2 - t0$.
   - Server Clock Offset = $t1 - (t0 + \frac{RTT}{2})$.
   - Periodic re-sync happens every 10 seconds to maintain sub-second clock accuracy.

2. **Authoritative Host State**:
   - Host emits `player_state` containing `{ isPlaying, currentTime, playbackRate, timestamp }`.
   - Server broadcasts updated room state to all connected watchers.
   - Non-host clients calculate expected playhead time:
     $$\text{Target Time} = \text{State.currentTime} + (\text{CurrentServerTime} - \text{State.timestamp}) \times \text{PlaybackRate}$$

3. **Drift Detection & Progressive Correction**:
   - Client compares `videoElement.currentTime` with $\text{Target Time}$.
   - Drift = $|\text{videoElement.currentTime} - \text{Target Time}|$.
   - **Correction Matrix**:
     - **$< 250\text{ ms}$**: No correction (normal playback at $1.0\times$).
     - **$250\text{ ms} - 500\text{ ms}$**: Micro playback-rate adjustment ($1.05\times$ if behind, $0.95\times$ if ahead).
     - **$500\text{ ms} - 2000\text{ ms}$**: Moderate rate correction ($1.15\times$ if behind, $0.85\times$ if ahead).
     - **$> 2000\text{ ms}$**: Hard seek directly to $\text{Target Time}$.

4. **Late Join & Reconnect**:
   - On room connection, client receives current room snapshot with server timestamp.
   - Seek performed immediately to current synced playhead.

---

## 4. UI/UX Identity & Styling Tokens

- **Theme**: Dark modern aesthetic (Deep slate `#0f172a`, Pitch black `#020617`, Violet/Indigo accents `#6366f1` / `#8b5cf6`, Cyan highlights `#06b6d4`).
- **Typography**: Inter / Sans-serif system font stack with clean weight hierarchy.
- **Glassmorphism**: Translucent backdrop blur navigation bars (`backdrop-blur-md bg-slate-900/80`).
- **Interactive Feedback**: Micro-hover scaling on movie cards (`hover:scale-105 transition-all duration-300`), vibrant ring focus states, toast notifications.
