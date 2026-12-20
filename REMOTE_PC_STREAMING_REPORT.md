# Remote PC Streaming Report — KrewPlay 2.0

Date: 2026-12-20

## 1. Summary

"Stream from My PC" now has two connection modes that share one PC media server:

- **Local Network** — same Wi-Fi, LAN IP address. Existing behavior is unchanged.
- **Remote Network** — different Wi-Fi or mobile data, through an optional private Tailscale network. No movie upload, no cloud storage, no router port forwarding.

The existing local-server architecture was reused and extended. No second media server was created. All existing KrewPlay features (library, uploads, DASH, watch parties, chat, voice, screening) are unchanged.

## 2. Architecture

```
Windows PC (local-server/)
  - mediaServer.mjs   HTTP Range streaming core (shared by both listeners)
  - tailscale.mjs     Tailscale detection (read-only status checks)
  - server.mjs        CLI launcher, status display, remote sharing control, PID file
  - start-krewplay-pc-server.bat
  - stop-krewplay-pc-server.bat

Local listener   : 0.0.0.0 : 6789  (default, same as before)
Remote listener  : <Tailscale 100.x.y.z> : 6790  (only when Remote sharing is active)
Same folder scan, same access token, same Range/auth/rate-limit handler.

KrewPlay website
  PcStreamPanel (Host "My PC" tab and Change Movie modal)
    -> mode selector: Local Network | Remote Network
    -> LanMediaClient: ping / movie list / stream URL (mode-aware errors)
    -> LanMovieSource (sourceType 'lan', unchanged)
    -> Room renders notices + reachability check (same for both modes)
    -> VideoPlayer: native <video> HTTP Range, stats overlay, error overlay, auto-reconnect
    -> Existing PlaybackSyncEngine for watch-party sync
```

### Data flow

1. PC scans only the selected folder. Each movie gets an opaque SHA-1 id; clients never see file paths.
2. Browser calls `GET /api/ping` (no token, no folder data), then `GET /api/movies` with `X-KrewPlay-Token`.
3. Playback uses `<video src="http://host:port/stream/<id>?token=<token>">`. The browser sends `Range` headers. The server answers `206 Partial Content`, `Content-Range`, `Accept-Ranges: bytes`, or `416` for an invalid range.
4. A periodic small Range request (128 KB, every 6 s) measures the real download speed for the stats overlay. Streaming itself is one native progressive stream — the movie is never downloaded in full first.

### Watch-party behavior

- Host play/pause, seek and playback speed sync reuse the existing `PlaybackSyncEngine` and room codes. Chat and voice are untouched.
- Watchers ping the PC server origin from their own device. If it is not reachable, KrewPlay shows an overlay that explains the host-only limit and disables playback for that watcher. It never claims a private movie is accessible.
- Remote mode reachability requires Tailscale connected on the watcher device with the same account. Host and watcher notices now show mode-specific text.

## 3. Files changed

| File | Change |
| --- | --- |
| `local-server/mediaServer.mjs` | Stronger tokens (256-bit default, minimum 16 characters for user-supplied tokens), per-IP rate limiting (failed auth and request floods, HTTP 429 + `Retry-After`), `Timing-Allow-Origin` header. Range/stream/auth/folder logic unchanged. |
| `local-server/tailscale.mjs` | New. Detects Tailscale CLI (Windows/macOS/Linux paths and PATH), parses `tailscale status --json`, finds `100.64.0.0/10` interface address, describes status. Read-only. |
| `local-server/server.mjs` | Detects and displays Tailscale status and IP. Shows Local and Remote addresses/status. Starts a second listener bound only to the Tailscale `100.x` address on `--remote-port` (default `6790`) with the **same** access token. `--remote`, `--no-remote`, `--remote-port`, `--remote-host`, `--no-prompt` flags. Interactive commands `r` (start/stop remote sharing), `s` (status), `t` (address/token), `q` (stop). Writes `.krewplay-server.pid`. |
| `local-server/start-krewplay-pc-server.bat` | Asks whether to enable Remote sharing when Tailscale is connected; shows mode summary. |
| `local-server/stop-krewplay-pc-server.bat` | New. Stops the recorded PID and any leftover KrewPlay server process. |
| `local-server/.gitignore` | Ignore PID/log files. |
| `local-server/README.md` | Local + Remote (Tailscale) setup, stop script, security, performance note. |
| `local-server/tailscale.test.mjs` | New tests for Tailscale detection. |
| `local-server/mediaServer.test.mjs` | Added token-strength, auth rate-limit and request flood tests. |
| `src/streaming/lan/LanMediaClient.ts` | `PcConnectionMode` type; mode-aware unreachable/mixed-content hints (local keeps old text, remote mentions Remote sharing and Tailscale). |
| `src/streaming/lan/LanMediaClient.test.ts` | Added remote mode tests. |
| `src/components/movie/PcStreamPanel.tsx` | Local/Remote mode selector. Remote mode has its own address/token storage, instructions, placeholder and badge. Existing Local UI and test ids kept. Selection includes `connectionMode`. |
| `src/types/index.ts` | Added optional `pcConnectionMode` to `RoomMovieMeta`. |
| `src/pages/Host/Host.tsx` | Passes `pcConnectionMode` when creating the room movie metadata. |
| `src/components/room/ChangeMovieModal.tsx` | Same for the mid-room movie change modal. |
| `src/pages/Room/Room.tsx` | Mode-specific host/watcher notices and unreachable overlay; passes mode and quality label to the player. Existing reachability ping reused. |
| `src/components/player/VideoPlayer.tsx` | Remote engine label; stats overlay for PC streams (speed, connection quality, buffering, selected quality, remote upload note); up to 2 automatic reconnect attempts on connection loss (resumes at last position); remote-specific error text. Existing players untouched. |

## 4. Windows setup

### Local Network mode (unchanged)

1. Run `local-server\start-krewplay-pc-server.bat`.
2. Enter the movie folder and port (Enter = 6789).
3. Answer `N` to the Remote question.
4. On the phone (same Wi-Fi) open KrewPlay → **Stream from My PC** → **Local Network**.
5. Enter `http://<phone address>:6789` and the access token → **Connect**.

### Remote Network mode (Tailscale)

1. Install Tailscale (free) on the Windows PC: https://tailscale.com/download/windows
2. Install Tailscale on every device that will watch and sign in with the **same account**.
3. Run `start-krewplay-pc-server.bat`. The window shows `Tailscale : Connected (100.x.y.z)`.
4. Answer `y` to Remote sharing, or type `r` + Enter later. The window shows `Remote sharing: ACTIVE` and `Remote address: http://100.x.y.z:6790`.
5. On KrewPlay choose **Stream from My PC** → **Remote Network**. Enter the remote address and the access token → **Connect**.
6. Every watch-party guest must also have Tailscale connected and the same token/address (the host shares these). Guests without reachable Tailscale see a clear "PC Server Not Reachable" overlay.
7. Stop with `q` + Enter, `Ctrl+C`, or `stop-krewplay-pc-server.bat`.

Notes:

- Tailscale traffic is encrypted between devices in the same tailnet. No router port is forwarded and no public tunnel is created.
- Windows Firewall: allow Node.js on **Private** networks only.
- Remote speed depends on the PC's internet **upload** speed. The stats overlay states this in Remote mode.

## 5. Security

| Requirement | Implementation |
| --- | --- |
| Strong tokens | 32 random bytes (base64url, 43 chars) generated per start. User-supplied `--token` must be at least 16 characters with no spaces. Constant-time comparison. |
| Restricted folder | Only the selected folder is scanned; depth 4, max 5000 files; hidden/system folders skipped. Clients get opaque ids. |
| Directory traversal | Movie ids map to files server side; realpath is checked again on each stream; traversal and symlink escapes return 404. |
| Rate limiting | Per-IP window (60 s): max 1200 requests, max 10 failed token attempts. Returns 429 with `Retry-After`. |
| Secure connection handling | Remote listener binds only to the Tailscale `100.x` address and is off by default. Optional `--cert`/`--key` TLS. No public bind for remote. |
| No directory listing | Only `/api/ping`, `/api/movies`, `/api/movies/:id`, `/api/status`, `/stream/:id`. No static files. |
| No port forwarding | Server never changes router/firewall rules. Docs say not to forward ports. |
| No hardcoded credentials | Tokens are generated at runtime or supplied by the user. No secrets in code or repo. |
| Logs | Request logs omit query strings; tests confirm the token never appears in request log lines. |

## 6. Performance display

For PC streams the player shows a small overlay (top-right, same style as the engine badge):

- **Speed** — measured download speed in Mbps from a small Range request every 6 s.
- **Connection** — Good / Fair / Poor from measured speed.
- **Buffer** — Buffering… or OK with seconds buffered ahead.
- **Quality** — selected video quality (Original + file format, e.g. `Original (MP4)`).
- Remote mode adds: "Remote speed depends on the PC upload speed".

## 7. Test results

### Automated tests (run on Linux VM, 2026-12-20)

| Check | Result |
| --- | --- |
| `npx vitest run` (root, all unit tests including `local-server`) | **236 passed / 30 files** |
| `local-server/mediaServer.test.mjs` | 16 passed (Range, 206/416, traversal, symlink escape, auth, CORS/PNA, logs, token strength, rate limits, startup/shutdown) |
| `local-server/tailscale.test.mjs` | 8 passed (IP range, interface detection, status parsing, Windows/Linux paths, connected/stopped/not-installed/interface fallback) |
| `src/streaming/lan/LanMediaClient.test.ts` | 10 passed (address normalize, ping, token header, errors, remote-mode hints) |
| `src/streaming/sources/LanMovieSource.test.ts` | 2 passed |
| `npm run build` (`tsc -b && vite build`) | Passed (only the pre-existing >500 kB chunk warning) |

### CLI end-to-end test (fake Tailscale status, 200 MB file)

A fake `tailscale` executable reported `BackendState: Running`, IP `100.64.1.20`. The server was started with `--remote --remote-host 127.0.0.1 --remote-port 16790` (loopback stands in for the Tailscale interface in this VM). **21/21 checks passed:**

- Remote sharing started; window showed `Tailscale : Connected (100.64.1.20)`; token length 43.
- PID file written, then removed on stop.
- Local and remote listeners both answered `/api/ping` 200.
- `/api/movies` over the remote listener accepted the **same** token shown in the window (this caught and fixed a token mismatch bug between listeners).
- Remote `Range: bytes=104857600-104857617` → `206`, `Content-Range: bytes 104857600-104857617/209715200`, exact mid-file bytes `KREWPLAY-REMOTE-OK` (seek without downloading the full file).
- `Range: bytes=0-9` → `206`, 10 bytes; `Accept-Ranges: bytes`.
- Stream without token → 401; API with wrong token → 401; traversal path → 404.
- Token absent from all `[media-server]` request log lines.
- Rate limit: failures 1–9 → 401, 10th → 429; valid token then blocked with 429 and `Retry-After`.
- After SIGTERM both listeners refused connections.

A second run with Tailscale missing (`TAILSCALE_BIN` pointing to a nonexistent path) passed **5/5**: displays "Not installed", Remote sharing stays STOPPED, Local mode still runs, remote listener not started.

### Not tested on real hardware (must be checked by you)

These could not be tested in the Linux cloud VM and are **not verified**:

- Real Windows execution of `start-krewplay-pc-server.bat` and `stop-krewplay-pc-server.bat`, and Windows Firewall prompts.
- Real Tailscale installation, login, and Windows `tailscale.exe` path/status output (parsing was tested with sample JSON and a fake executable).
- Two physical devices on the same Wi-Fi; two devices on different Wi-Fi networks; PC on Wi-Fi with phone on mobile data (real Tailscale NAT traversal/DERP relay).
- Real browser playback, seeking, auto-reconnect and watch-party sync across devices (logic reuses existing tested sync engine; UI was compiled and the app builds, but the new UI was not clicked through in a browser here).
- HTTPS mixed-content / "Local network access" permission prompts on a hosted `https://` site with real phones.
- Actual remote throughput (depends on host upload speed and Tailscale path).

## 8. Known limitations

- Tailscale must be installed and connected on the PC and on every remote viewer; devices outside the tailnet cannot connect.
- Remote speed is limited by the PC's internet upload speed. No transcoding or adaptive bitrate for PC files; the source file is streamed as-is.
- Browser support for codecs applies (MP4 H.264/AAC and WebM VP8/VP9 recommended; MKV/AVI may fail with an error overlay).
- The token is sent in the stream URL query string because `<video>` cannot send custom headers. Anyone with the full URL can stream until the server restarts (new token) or stops.
- Tokens are regenerated each server start; there is no token file/persistence.
- The stats overlay speed is measured with small Range probes, not from byte counts inside the video element, so it is an estimate of current throughput.
- `--remote-host 127.0.0.1` was used only for the loopback E2E test; on Windows leave it unset to bind the detected Tailscale IP. Binding a non-local address fails with `EADDRNOTAVAIL`.
- Existing PC streaming limits remain: no subtitle/audio discovery from PC files, screening queue not extended to PC streams, scan depth 4 / 5000 files.
- Only one remote sharing listener; changing its port requires restarting the server (or `--remote-port`).
- No changes were pushed or deployed.

## 9. How to verify on your devices

1. **Same Wi-Fi:** start server without Remote sharing, connect from phone in Local mode, play a 100+ MB MP4, seek forward/back, check stats overlay.
2. **Remote:** connect both devices to Tailscale, start Remote sharing, confirm `Remote sharing: ACTIVE`, connect in Remote mode, play and seek.
3. **Mobile data:** turn off Wi-Fi on phone, keep Tailscale on, reconnect and play.
4. **Different Wi-Fi:** PC on home Wi-Fi, phone on another Wi-Fi/hotspot with Tailscale, repeat.
5. **Auth failures:** enter a wrong token → "access token is not correct"; try 10 wrong tokens → rate-limited message; stop server mid-playback → reconnect attempts then error overlay; restart server and press Reconnect.
6. **Watch party:** second device joins the room code with Tailscale connected → play/pause/seek/speed sync; without Tailscale → unreachable overlay appears and the guest cannot play.
