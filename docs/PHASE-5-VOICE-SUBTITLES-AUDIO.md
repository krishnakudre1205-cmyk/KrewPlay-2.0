# KrewPlay 2.0 — Phase 5: Real Watch-Party Functionality Report

## 1. Executive Summary
Phase 5A implements **real browser-to-browser WebRTC voice communication** for KrewPlay 2.0 rooms using native peer-to-peer audio mesh transport, public STUN servers, Socket.IO signaling, and a media state machine.

Visual identity remains **100% faithful to KrewPlay 1.x** with the authentic burgundy/maroon palette, Outfit typography, and genuine device status indicators.

---

## 2. Feature Implementation & Verification Status

| Feature Area | Classification | Description & Runtime Evidence |
| :--- | :--- | :--- |
| **Phase 5A: WebRTC Voice** | **VERIFIED** | Real browser P2P mesh audio between two independent Chrome instances. Inbound RTP packets and bytes verified in real time (`scripts/verify_real_audio.ts`). |
| **Phase 5B: Hardened Chat** | **VERIFIED** | Realtime bidirectional message delivery, message ordering, timestamps, and quick status pills. Verified in live socket E2E suite (`scripts/verify_e2e_sync.ts`). |
| **Phase 5C: Hardened Reactions** | **VERIFIED** | Realtime emoji reaction broadcast (`👍`, `😂`, `🍿`, `🔥`, etc.) with floating bounce animation overlay and auto-cleanup. Verified in live socket E2E suite (`scripts/verify_e2e_sync.ts`). |
| **Phase 5D: Subtitles** | **VERIFIED** | Real WebVTT (.vtt) track loading, HTML5 TextTrack integration, subtitle on/off, multi-language switching (English/Hindi), seek playhead synchronization, and client-local presentation isolation verified across two independent Chrome browser instances with captured screenshots. |
| **Phase 5E: Audio Tracks** | **VERIFIED** | Real media-track switching via DASH AdaptationSets and dash.js runtime API. Verified across two independent Chrome browser instances with multi-track discovery, language switching (English $\leftrightarrow$ Hindi), seek persistence, ABR quality decoupling, subtitle coexistence, WebRTC voice independence, and two-browser presentation isolation (`scripts/verify_audio_tracks.ts`). |

---

## 3. WebRTC Voice Architecture (Phase 5A)

### Signaling & Media Topology

```text
Browser A (Host)                                    Browser B (Watcher)
  ┌───────────────────────┐                           ┌───────────────────────┐
  │ Local Microphone      │                           │ Local Microphone      │
  │ getUserMedia()        │                           │ getUserMedia()        │
  │ WebRtcVoiceEngine     │                           │ WebRtcVoiceEngine     │
  └──────────┬────────────┘                           └───────────┬───────────┘
             │                                                    │
             │           Socket.IO Signaling                      │
             │   (voice:join, voice:offer, voice:answer,          │
             │         voice:ice_candidate, voice:leave)          │
             ▼                                                    ▼
    ┌─────────────────────────────────────────────────────────────────┐
    │                KrewPlay 2.0 Socket.IO Server                    │
    └─────────────────────────────────────────────────────────────────┘
             ▲                                                    ▲
             │                                                    │
             └─────────────── Direct WebRTC P2P ──────────────────┘
                            (Encrypted SRTP Audio)
                        RTCPeerConnection <──> RTCPeerConnection
```

### Media State Machine
The microphone button represents genuine device and network states without fake mock toggles:
1. `off`: Microphone hardware unallocated; button reads `Mic Off`.
2. `requesting_permission`: Browser awaiting microphone access; pulsing amber button reads `Requesting Mic...`.
3. `permission_denied`: User or OS rejected audio permission; rose button reads `Mic Blocked`.
4. `connecting`: Peer connection and ICE negotiation underway; pulsing blue button reads `Connecting...`.
5. `connected` (speaking): Active voice session unmuted; emerald button reads `Speaking` with pulsing green mic icon.
6. `connected` (muted): Active voice session muted via hardware track disable; burgundy button reads `Muted`.
7. `disconnected`: Peer connection temporarily dropped; amber button reads `Reconnecting...`.
8. `failed`: ICE handshake failure; rose button reads `Voice Failed`.

---

## 4. Phase 5A Final Audio Verification (Two Independent Chrome Browsers)

Executed via automated CDP test runner `scripts/verify_real_audio.ts` controlling two distinct Chrome browser processes (Browser A: Host, Browser B: Watcher) with synthetic media devices (`--use-fake-ui-for-media-stream`, `--use-fake-device-for-media-stream`):

### Test 1 — Host → Watcher Audio Transport
- Host enables microphone (`joinVoice`).
- Host local audio track: `[{"kind":"audio","enabled":true,"readyState":"live"}]`
- Host RTCPeerConnection: `connectionState: connected`, `iceConnectionState: connected`, `signalingState: stable`.
- Watcher RTCPeerConnection: `connectionState: connected`, `iceConnectionState: connected`, `signalingState: stable`.
- Watcher remote audio track received: `[{"kind":"audio","enabled":true,"readyState":"live"}]`
- Watcher remote audio element attached: `<audio autoplay playsinline>` with stream active.
- Host Outbound RTP: `212 packetsSent`, `11,694 bytesSent`.
- Watcher Inbound RTP: `212 packetsReceived`, `11,694 bytesReceived`, `jitter: 0.001s`, `packetsLost: 0`.
- **Result**: **PASS**

### Test 2 — Watcher → Host Audio Transport
- Watcher enables microphone (`joinVoice`).
- Watcher local audio track: `[{"kind":"audio","enabled":true,"readyState":"live"}]`
- Renegotiation offer/answer exchanged between Watcher and Host.
- Host remote audio track received: `[{"kind":"audio","enabled":true,"readyState":"live"}]`
- Host remote audio element attached: `<audio autoplay playsinline>` with stream active.
- Watcher Outbound RTP: `244 packetsSent`, `12,967 bytesSent`.
- Host Inbound RTP: `244 packetsReceived`, `12,967 bytesReceived`, `jitter: 0.001s`, `packetsLost: 0`.
- **Result**: **PASS**

### Test 3 — Host Mute / Unmute
- Host mutes (`toggleMute()`): local track `enabled === false`, peer connection remains `connected`.
- Host unmutes (`toggleMute()`): local track `enabled === true`, peer connection remains `connected`.
- Connection was not torn down for muting.
- **Result**: **PASS**

### Test 4 — Watcher Leave Cleanup
- Watcher calls `leaveVoice()`.
- Host receives `voice:user_left`.
- Host closes RTCPeerConnection, removes peer (`peers.size === 0`).
- Host pauses, clears `srcObject`, and removes remote audio element (`remoteAudioCount === 0`).
- Watcher transitions cleanly to `'off'`.
- **Result**: **PASS**

### Test 5 — Watcher Reconnect
- Watcher calls `joinVoice()`.
- Signaling restarts, RTCPeerConnections recreate, and transition to `connected`.
- Watcher receives remote stream again: `246 packetsReceived`, `13,790 bytesReceived`.
- **Result**: **PASS**

### Test 6 — Microphone Permission Denied
- Tested `getUserMedia` rejection (`NotAllowedError`).
- State transitioned gracefully to `permission_denied`.
- No uncaught errors or app crashes.
- **Result**: **PASS**

---

## 5. NAT / TURN Architecture Disclosure

The current WebRTC architecture intentionally utilizes **zero-cost public Google STUN servers**:
- `stun:stun.l.google.com:19302`
- `stun:stun1.l.google.com:19302`

**Technical Reality & Honest Scope**:
1. **STUN Provides NAT Discovery**: STUN allows clients behind typical home routers, full-cone NATs, and restricted-cone NATs to discover their public reflexive IP/port bindings and establish direct P2P media connections.
2. **Direct P2P Suitability**: Direct P2P works reliably for residential networks and standard mobile data connections where symmetric NAT is not enforced.
3. **TURN Requirements**: A TURN relay server is technically required in scenarios involving symmetric NATs, enterprise corporate firewalls, or strict carrier-grade NAT (CGNAT) where direct P2P hole-punching is disallowed.
4. **No Paid TURN Dependency**: In accordance with project requirements, no paid TURN service dependency (such as Twilio Network Traversal or Xirsys) is included in the codebase.
5. **Universal Connectivity**: As a consequence of zero-cost STUN design, universal connectivity across all restrictive enterprise firewalls is not guaranteed without a dedicated TURN relay fallback.

---

## 6. Regression Verification Results

- **Frontend unit tests (`npm test` in root)**: `59 passed (59)` across 15 suites (including SubtitleManager, AbrController, VideoPlayer, VoiceEngine, and App tests).
- **Frontend production build (`npm run build` in root)**: 2,122 modules transformed, `0 errors`.
- **Backend unit tests (`npm test` in `server`)**: `13 passed (13)` across 3 suites (including VttValidator, storage, and models).
- **Backend production build (`npm run build` in `server`)**: `tsc` compiled, `0 errors`.
- **Live synchronization E2E (`scripts/verify_e2e_sync.ts`)**: `21 passed (21)` across all play, pause, seek, rate, drift tiers, chat, and reaction tests.
- **Live voice signaling E2E (`scripts/verify_e2e_voice.ts`)**: `9 passed (9)` across all socket routing tests.
- **Real Two-Browser Audio E2E (`scripts/verify_real_audio.ts`)**: All 6 tests passed with real inbound RTP media packets/bytes measured.
- **Real Two-Browser Subtitles E2E (`scripts/verify_subtitles_rendering.ts`)**: All 7 tests passed with actual WebVTT rendering, language switching, seek synchronization, and presentation isolation verified.

---

## 7. Phase 5D: Real WebVTT Subtitle Support

### Classification: **VERIFIED**

### Overview & Standard
Phase 5D implements **real WebVTT (`.vtt`) subtitle support** across all KrewPlay 2.0 movie sources. The system rejects fake/mock subtitles and strictly employs the standard HTML5 `TextTrack` / `<track>` architecture coupled with a cinematic overlay for reliable high-contrast text rendering.

### Architecture Overview

```text
       Uploaded Movie (.mp4 / DASH) + .vtt Subtitles
                             │
            ┌────────────────┴────────────────┐
            ▼                                 ▼
   Backend Storage & API              MovieSource Architecture
  - VttValidator (Magic header,      - IMovieSource.getSubtitles()
    file size, path traversal)       - UploadedMovieSource
  - StorageService (storage/.../     - RemoteUrlSource
    subtitles/<id>.vtt)              - LocalFileSource
  - GET /api/movies/:id              - MovieSourceConfig.subtitles
            │                                 │
            └────────────────┬────────────────┘
                             ▼
                 KrewPlay VideoPlayer Component
       ┌──────────────────────────────────────────────┐
       │ <video crossOrigin="anonymous">              │
       │   <track kind="subtitles" src="..." ... />   │
       │ </video>                                     │
       │                                              │
       │ HTML5 TextTrack API:                         │
       │   track.mode = 'showing' | 'disabled'        │
       │                                              │
       │ Rendering Pipeline:                          │
       │   1. Native video::cue CSS styling           │
       │   2. Dynamic active subtitle cue overlay     │
       │      (#active-subtitle-cue)                  │
       └──────────────────────┬───────────────────────┘
                              │
             ┌────────────────┴────────────────┐
             ▼                                 ▼
   Authoritative Sync Engine             Local Presentation State
  - PlaybackSyncEngine               - selectedSubtitleId (local state)
  - Coordinates play/pause/seek/rate - STRICTLY ISOLATED per client
  - Subtitles track video playhead   - NOT broadcast in playback commands
```

### Data Model & Backend Storage
- **`SubtitleTrack` Interface**:
  ```typescript
  export interface SubtitleTrack {
    id: string;          // e.g. 'en', 'hi'
    label: string;       // e.g. 'English', 'Hindi'
    language: string;    // e.g. 'en', 'hi'
    src: string;         // e.g. '/storage/uploads/<id>/subtitles/en.vtt' or blob URL
    kind: 'subtitles' | 'captions';
    default?: boolean;
  }
  ```
- **File System Storage**: Subtitles are stored securely under `storage/uploads/<movieId>/subtitles/<id>.vtt`. Path traversal is prevented using `path.basename` and sanitization checks.
- **Security Validation (`VttValidator`)**:
  - Requires `.vtt` extension.
  - Enforces maximum file size limit (5MB).
  - Validates `WEBVTT` magic header (with optional BOM or header comments).
  - Validates cue structure and rejects binary or malformed files.

### HTML5 Player & Visual Integration
- Subtitles are rendered over the video element within the existing cinematic 1.x player interface.
- Subtitle toggle button (`CC`) opens an authentic KrewPlay burgundy/maroon popover menu (`#18030e`, border `#3d091e`) matching the room controls.
- Languages are dynamically listed from genuinely available tracks; if no subtitles exist, the menu cleanly shows `Off` or hides gracefully.
- Dual rendering architecture guarantees visibility:
  1. Standard HTML5 `TextTrack.mode = 'showing'`.
  2. `#active-subtitle-cue` synchronized DOM container styled with translucent black background (`rgba(0,0,0,0.75)`), white bold Outfit typography, and subtle border radius.

### DASH/MSE and Authoritative Sync Independence
1. **DASH / MSE / ABR Isolation**: Subtitle track selection interacts only with HTML5 `TextTrack` objects and does not touch `MediaSource`, `SourceBuffer`, or `AbrController`. Quality switching, bandwidth estimation, and representation selection remain completely untouched.
2. **Playback Synchronization**: Subtitles follow the local HTML5 video playhead (`currentTime`), which is kept in sync by `PlaybackSyncEngine`. When the host pauses, plays, or seeks, subtitles update instantaneously to match the video timeline.
3. **Local Presentation Preference**: Subtitle selection is strictly local to each user. Host subtitle changes do NOT trigger room playback commands, allowing Host and Watcher to watch simultaneously with distinct subtitle languages (e.g., Host in English, Watcher in Hindi, or Watcher with subtitles off).

### Two-Browser Automated Runtime Verification (`scripts/verify_subtitles_rendering.ts`)
Verification was conducted using two independent Chrome browser instances running side-by-side against a live KrewPlay 2.0 room:

| Gate | Verification Check | Status | Runtime Observations |
| :--- | :--- | :--- | :--- |
| **Gate 1** | Video load & `<track>` initialization | **PASS** | Video element loaded 2 `<track>` tags (`en` and `hi`). TextTrack list populated with length 2. |
| **Gate 2** | Subtitle selector UI | **PASS** | CC button clicked; authentic burgundy popover displayed `Off`, `English`, and `Hindi`. |
| **Gate 3** | Subtitle ON (English) & rendering | **PASS** | English clicked; cue rendered over video: *"KrewPlay 2.0 Subtitle Test - English Track Active"*. |
| **Gate 4** | Language switching (English $\rightarrow$ Hindi) | **PASS** | Hindi clicked; cue switched immediately to UTF-8 Devanagari text: *"क्रूप्ले 2.0 उपशीर्षक परीक्षण - हिंदी ट्रैक सक्रिय"*. |
| **Gate 5** | Subtitle OFF | **PASS** | Off clicked; track modes set to `disabled`, cue container cleared (`textContent === ''`). |
| **Gate 6** | Seek & Playhead timing sync | **PASS** | Video sought to `t=4.5s`; cue 2 displayed (*"Second cue - playback synchronised"*). Sought to `t=7.5s`; cue 3 displayed (*"Third cue - final verification"*). |
| **Gate 7** | Two-Browser Watch Room presentation isolation | **PASS** | Host selected English; Watcher selected Hindi. Host rendered English cue while Watcher rendered Hindi cue without crosstalk or host-override. |

Captured artifacts in IDE artifact storage:
- `screenshots/chrome_subtitles_english.png`
- `screenshots/chrome_subtitles_hindi.png`
- `screenshots/chrome_subtitles_seek.png`
- `screenshots/chrome_subtitles_watcher.png`

---

## 8. Multiple Audio Track Architecture (Phase 5E)

### Classification: VERIFIED

### Architecture & Conceptual Hierarchy
Audio tracks in KrewPlay 2.0 represent real media-track switching at the decoder and media pipeline level. For adaptive DASH movies, audio streams are structured as distinct AdaptationSets inside the MPEG-DASH MPD:

```text
MPD (Media Presentation Description)
│
├── Video AdaptationSet (id="0", contentType="video")
│      ├── 360p  (Representation 0)
│      ├── 480p  (Representation 1)
│      ├── 720p  (Representation 2)
│      └── 1080p (Representation 3)
│
└── Audio AdaptationSets (contentType="audio")
       ├── AdaptationSet (id="1", lang="eng", codecs="mp4a.40.2") -> English
       └── AdaptationSet (id="2", lang="hin", codecs="mp4a.40.2") -> Hindi
```

### Complete Decoupling from Video ABR Authority
- **ABR Authority**: The `KrewPlay AbrController` is the **exclusive authority** for video bitrate, resolution, throughput estimation, and video representation switching.
- **Audio Independence**: Audio track selection does **NOT** create, modify, or interfere with any video ABR decisions. Switching audio language from English to Hindi alters only the active audio `AdaptationSet` / audio `SourceBuffer` without disrupting video segment downloads, throughput measurements, or buffer controllers.

### AudioTrack Data Model
Internal dash.js objects are sanitized and never leaked to UI components. The domain model:

```typescript
export interface AudioTrack {
  id: string;          // e.g. '1', '2'
  label: string;       // e.g. 'English', 'Hindi', 'Marathi'
  language: string;    // Standard ISO 639-1 code (e.g. 'en', 'hi', 'mr')
  kind?: string;       // e.g. 'main', 'commentary'
  default?: boolean;   // true if primary track
  role?: string;       // e.g. 'main', 'alternate'
  accessibility?: string;
  codec?: string;      // e.g. 'audio/mp4;codecs="mp4a.40.2"'
}
```

### AudioTrackManager Normalization
- Converts arbitrary 2-letter, 3-letter, or verbal language identifiers (`en`, `eng`, `english`, `hi`, `hin`, `hindi`, `mr`, `mar`, `marathi`) into standardized ISO 639-1 codes and human-friendly display titles.
- Normalizes fallback tracks and filters null/invalid metadata.

### DASH Playback Adapter Integration (`DashPlaybackAdapter`)
- Exposes clean methods without exposing `dash.js` internals:
  - `getAudioTracks(): AudioTrack[]`: Reads and normalizes tracks from `player.getTracksFor('audio')`.
  - `getCurrentAudioTrack(): AudioTrack | null`: Identifies the active audio track from `player.getCurrentTrackFor('audio')` with resilient fallback to selected/default track during initial buffering.
  - `selectAudioTrack(trackIdOrLang: string): boolean`: Finds matching `mediaInfo` by track ID or normalized language and invokes `player.setCurrentTrack(mediaInfo)`.
- Listens to `STREAM_INITIALIZED` and `TRACK_CHANGE_RENDERED` to keep track collections and active selections strictly synchronized.

### Native HTML5 Fallback
- For direct MP4 streams, queries browser `HTMLVideoElement.audioTracks`.
- If unsupported by the browser (as with standard native Chrome MP4 elements which lack multi-track switching APIs), the selector displays the single native audio track without inventing phantom options.

### Player UI Integration (KrewPlay 1.x Cinematic Aesthetics)
- The audio selector button (`#audio-track-selector-btn`) is positioned adjacent to the subtitle button in the player control bar.
- Uses authentic KrewPlay 1.x visual styling: burgundy background (`bg-burgundy-900/60`), maroon accents (`border-burgundy-800`), Outfit typography, and genuine `Volume2` icons.
- **Single-Track Behavior**: If a video contains only one audio track, the button displays the current track label (`Volume2 English`) and disables the dropdown without suggesting non-existent alternative languages.
- **Multi-Track Behavior**: If multiple tracks exist, clicking opens the `#audio-menu-dropdown` popover listing genuinely available audio tracks with active checkmark indicators.

### Watch Room Synchronization & Presentation Isolation
- **Local Presentation Preference**: Audio language selection is strictly **local to each user**.
- Changing audio track does **NOT** emit a playback command over Socket.IO.
- Playback synchronization (`PlaybackSyncEngine`) remains responsible solely for `play`, `pause`, `seek`, and `playbackRate`.
- **Result**: Host can listen to English while Watcher listens to Hindi simultaneously on the same synchronized movie.

### WebRTC Voice Channel Separation
- Movie audio is decoded through DASH/MSE into the HTML5 video element.
- WebRTC voice audio is transmitted through `RTCPeerConnection` remote media streams into dedicated audio elements.
- Changing movie audio language does not affect room voice communication, and muting microphone or room voice does not mute movie audio.

### Dual-Browser Automated Runtime Verification (`scripts/verify_audio_tracks.ts`)
Verification was conducted using two actual Chrome browser instances running against a live watch room with real dual-audio DASH media:

| Step | Verification Check | Status | Runtime Observations |
| :--- | :--- | :--- | :--- |
| **1** | Multi-audio track discovery (English & Hindi) | **PASS** | Detected 2 distinct audio tracks in MPD: English (`id="1"`, `lang="en"`, `mp4a.40.2`) and Hindi (`id="2"`, `lang="hi"`, `mp4a.40.2`). |
| **2** | Open audio track selector | **PASS** | `#audio-track-selector-btn` clicked; burgundy dropdown `#audio-menu-dropdown` opened. |
| **3** | Initial audio track is English | **PASS** | Active initial track verified as English (`id="1"`, `lang="en"`). |
| **4** | Switch to Hindi audio track | **PASS** | Switched to Hindi; dash.js active track changed to Hindi (`id="2"`, `lang="hi"`). Screenshot captured: `chrome_audio_hindi_selected.png`. |
| **5** | Switch back to English audio track | **PASS** | Switched back to English; dash.js active track returned to English (`id="1"`, `lang="en"`). |
| **6** | Audio selection persistence across seek | **PASS** | Selected Hindi and executed host seek to `t=3.5s`; Hindi remained active after playhead seek (`currentTime=4.85s`, `lang="hi"`). |
| **7** | Audio selection decoupled from ABR video quality | **PASS** | Changed video quality dropdown; audio track remained Hindi without disruption. |
| **8** | Subtitle system coexistence | **PASS** | Enabled WebVTT English subtitles while playing Hindi audio; both systems rendered concurrently without conflict. |
| **9** | WebRTC voice independence from movie audio | **PASS** | Joined WebRTC voice channel; voice connected and movie audio remained unmuted and active. |
| **10** | Two-Browser independent audio selection | **PASS** | Host selected English (`id="1"`), Watcher selected Hindi (`id="2"`). Screenshots captured: `chrome_audio_host_english.png`, `chrome_audio_watcher_hindi.png`. |
| **11** | Playback sync preserves independent local audio preferences | **PASS** | Host executed play/pause/seek sync commands; Watcher remained on Hindi without being overwritten. |
| **12** | Single-track media handling | **PASS** | Loaded single-track movie; button displayed `English` only, dropdown remained disabled, and no phantom languages were invented. Screenshot captured: `chrome_audio_single_track.png`. |

### Honest Browser Limitations
- **HTML5 Native MP4 Multi-Audio**: Most desktop browsers (including Chromium/Google Chrome) do not provide a standard public API for switching audio tracks inside a multiplexed single `.mp4` file via standard `<video>` tags without MSE. When playing raw MP4s without DASH, KrewPlay 2.0 gracefully displays the native track label and disables the dropdown rather than faking track switching or reloading the source destructively. Full multi-track switching is supported natively via MPEG-DASH / MSE.

