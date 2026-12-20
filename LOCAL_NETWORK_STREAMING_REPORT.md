# Local Network Media Server (Stream from PC) - Implementation Report

Feature: **Stream from My PC**. Users run a lightweight local media server on their Windows PC, share one movie folder, and play movies in the existing KrewPlay player directly from the PC over the local Wi-Fi network. No movie file is uploaded to Supabase, cloud storage, or the KrewPlay backend.

## 1. Files created and modified

### Created

| File | Purpose |
| --- | --- |
| `local-server/mediaServer.mjs` | Core local media server (dependency-free Node.js). Folder scan, token auth, CORS/PNA headers, movie list API, HTTP Range streaming with 206 responses, optional HTTPS. |
| `local-server/server.mjs` | Windows PC command-line launcher. Detects local IPv4 addresses, prints address and token, handles `Ctrl+C` shutdown. |
| `local-server/start-krewplay-pc-server.bat` | Double-click launcher for Windows. Asks for folder and port, then starts the server. |
| `local-server/README.md` | Setup, phone connection, firewall, HTTPS/browser notes and security summary. |
| `local-server/mediaServer.test.mjs` | 13 server tests (Range parsing, 206/416/404/401, traversal, symlink escape, CORS, PNA preflight, token not in logs, shutdown). |
| `src/streaming/lan/LanMediaClient.ts` | Frontend LAN client: address normalization, ping/reachability, token check, movie list, stream URL builder, size formatter. |
| `src/streaming/lan/LanMediaClient.test.ts` | 8 client tests. |
| `src/streaming/sources/LanMovieSource.ts` | New movie source class for `sourceType: 'lan'`. |
| `src/streaming/sources/LanMovieSource.test.ts` | 2 source and factory tests. |
| `src/components/movie/PcStreamPanel.tsx` | "Stream from My PC" panel: instructions, address and token fields, Connect, Refresh, status indicators, error messages, movie list with size/format/date, Play. Uses existing KrewPlay colors and styles. |
| `LOCAL_NETWORK_STREAMING_REPORT.md` | This report. |

### Modified

| File | Change |
| --- | --- |
| `src/types/index.ts` | Added `'lan'` to `MovieSourceType` and `RoomMovieMeta.sourceType`. Added optional `fileSize` and `format` to `RoomMovieMeta`. |
| `src/streaming/sources/MovieSourceFactory.ts` | Added `lan` case returning `LanMovieSource`. |
| `src/components/player/VideoPlayer.tsx` | Native `<video>` playback for `lan` sources with engine label "LAN Direct HTTP Range". Added an error overlay for unsupported codecs and connection loss (only for `lan`). Existing branches unchanged. |
| `src/pages/Host/Host.tsx` | Added a 5th source tab "My PC" and `handlePlayPcStream`. Existing tabs and handlers unchanged. |
| `src/components/room/ChangeMovieModal.tsx` | Added a 4th tab "Stream from My PC" for the host. Existing tabs unchanged. |
| `src/pages/Room/Room.tsx` | Creates `lan` movie source. Host notice about local reachability. Watcher reachability check with `pingLanServer`. Watchers who cannot reach the host PC server see a clear local-only overlay instead of fake sync. Existing local-file, upload, URL, YouTube, chat, voice and sync logic unchanged. |
| `server/src/sockets/room.socket.ts` | Added `'lan'` to `sourceType` unions only. Existing room, sync, screening and host-authority logic unchanged. |

## 2. Architecture

```
Windows PC                                         Browser (host or same-Wi-Fi guest)
+------------------------------+                  +--------------------------------------+
| local-server/server.mjs      |                  | KrewPlay React app                   |
|  -> mediaServer.mjs          |   HTTP + token   |  PcStreamPanel (Host / ChangeMovie)  |
|  scan selected folder        |<---------------->|  LanMediaClient (ping, list, URL)    |
|  GET /api/ping (no token)    |   Range 206      |  LanMovieSource (sourceType 'lan')   |
|  GET /api/movies (token)     |<---------------->|  VideoPlayer <video src=...>         |
|  GET /stream/:id (token)     |                  |  existing PlaybackSyncEngine         |
+------------------------------+                  +--------------------------------------+
        |                                                          |
        | room:join / room:state (metadata only)                   |
        v                                                          v
  Existing KrewPlay backend (Express + Socket.IO). No movie bytes pass through it.
```

- Movie bytes go from the PC disk directly to each browser that can reach the PC server. The KrewPlay backend and database are not involved in streaming. The room metadata contains the LAN stream URL so guests on the same Wi-Fi can load the same stream.
- `movieId` is `lan_<fileId>`. `videoUrl` is `http://<pc-ip>:6789/stream/<id>?token=<token>`.
- The existing `PlaybackSyncEngine` controls the native `<video>` element through `HtmlVideoPlaybackTarget`. Because the LAN source uses the same native video element, play/pause, seek and playback speed sync work with existing host controls when every participant can load the stream.
- Watch party honesty rule: the Room page checks `/api/ping` from the guest device. If the guest cannot reach the host PC server, the player shows "PC Server Not Reachable From This Device" and states that playback is limited to the host and sync is not available for that guest. The host also sees a notice that guests must be on the same Wi-Fi and able to reach the PC server.

### Server endpoints

| Endpoint | Auth | Result |
| --- | --- | --- |
| `GET /api/ping` | No | `{ service: 'krewplay-local-media', version: 1, status: 'ok', serverName }` |
| `GET /api/movies` | Token | Folder name, count, and movie list: `id, title, fileName, size, format, mimeType, modifiedAt` (no paths) |
| `GET /api/movies/:id` | Token | One movie's metadata |
| `GET /stream/:id` | Token | Full file (200) or `Range` partial content (206), `Accept-Ranges: bytes`, streams with backpressure. Supports `bytes=a-b`, `bytes=a-`, `bytes=-n`. Bad range gives 416. |
| `OPTIONS *` | No | CORS preflight, includes `Access-Control-Allow-Private-Network: true` when requested |

## 3. Setup instructions for Windows

1. Install Node.js 18 or newer from https://nodejs.org.
2. Put a movie folder on the PC, for example `D:\Movies`.
3. Start the server with one of these:
   - Double-click `local-server\start-krewplay-pc-server.bat`, enter `D:\Movies`, press Enter (default port 6789).
   - Or run: `node local-server\server.mjs --folder "D:\Movies" --port 6789`
4. If Windows Firewall asks, allow Node.js on **Private networks only**. If no prompt appears, add the rule from `local-server/README.md` (Administrator PowerShell, inbound TCP 6789, Private profile).
5. The server window shows the phone address (`http://192.168.x.x:6789`) and the random access token. Keep the window open while watching. Press `Ctrl+C` to stop.
6. Optional: add `--origins https://your-krewplay-site` to limit CORS, or `--token` to use a fixed token, or `--cert`/`--key` for HTTPS.

## 4. How to connect a phone

1. Connect the phone to the same Wi-Fi network as the PC.
2. Open KrewPlay on the phone. Create a room (Host) and select the **My PC** tab.
3. Enter the phone address shown in the server window (for example `http://192.168.1.5:6789`).
4. Enter the access token from the server window.
5. Press **Connect**. The panel shows server running, Connected, and the movie list.
6. Press Play on a movie. The existing KrewPlay player opens and streams from the PC.
7. For watch parties, guests must be on the same Wi-Fi and must be able to reach the PC server. The room shows a clear message when a guest cannot reach it.

## 5. Browser limitations (HTTPS, mixed content, local network access)

KrewPlay can be hosted on HTTPS. Browsers restrict HTTPS pages that load HTTP resources and local network resources:

1. **Mixed content.** A movie URL like `http://192.168.1.5:6789/stream/...` on an `https://` page is HTTP content inside an HTTPS page. Browsers can block or auto-upgrade it. `http://localhost` and `http://127.0.0.1` are treated as trustworthy, so playback on the PC itself works with HTTP.
2. **Local Network Access / Private Network Access.** Chromium browsers (Chrome, Edge) require permission when a public website requests a device on the local network. Chrome shows a "Allow access to local network" prompt. The PC server answers the preflight with `Access-Control-Allow-Private-Network: true`, and the site must be allowed in the prompt or in site settings.
3. **CORS.** The `<video crossOrigin="anonymous">` element needs CORS headers. The server sends them for allowed origins (`*` by default, or the list given with `--origins`).
4. **Video element headers.** `<video>` cannot send custom HTTP headers, so the stream endpoint accepts the token as `?token=`. API calls use the `X-KrewPlay-Token` header.

Practical connection approaches:

- **Best for the PC itself:** open KrewPlay on the PC and use `http://127.0.0.1:6789` (or the LAN address). Works in HTTP dev mode.
- **Hosted HTTPS site + guests:** allow "Local network access" in the browser prompt/site settings. If the browser still blocks mixed content, use one of the options below.
- **Serve KrewPlay over HTTP on the LAN** (for example the Vite dev server at `http://<pc-ip>:3000`): no mixed content. The PC server address can also be `http://<pc-ip>:6789`.
- **Run the PC server over HTTPS:** create a certificate trusted by the devices (for example with `mkcert`), install the mkcert root certificate on the phone, then start with `--cert cert.pem --key key.pem` and use the `https://` address shown by the server. A self-signed certificate that the phone does not trust gives a certificate warning.

I did not verify mixed-content or local-network permission behavior in every browser or on a real phone in this environment. These are documented limits, not claims that every browser works.

## 6. Security measures

- **Random access token:** 24 random bytes (base64url), new on each start unless `--token` is given. Compared with constant-time `timingSafeEqual`.
- **Folder restriction:** the server indexes only the folder given with `--folder`. Clients send opaque ids (SHA-1 prefix of the relative path), never paths.
- **Path traversal:** the `/stream/:id` and `/api/movies/:id` routes accept only `[A-Za-z0-9_-]+` ids mapped to indexed files. `resolveSafeFile` (exported and tested) rejects `..`, absolute paths, NUL bytes, and symlinks whose real path leaves the folder. Each stream re-checks `realpath` inside the root before opening the file.
- **No filesystem browsing:** there is no directory listing endpoint, no upload, no write, no delete, and no file other than indexed media files is served.
- **No public exposure by default:** server binds to the LAN (`0.0.0.0`) only so phones on the same Wi-Fi can connect. It does not create tunnels or public URLs. Users can restrict CORS with `--origins`.
- **Logs:** request logs print the method and path without the query string, so tokens are not logged. The access token is printed once in the local server console (the user needs it) and is never sent in `/api/ping` or logged per request.
- **HTTP headers:** `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Cross-Origin-Resource-Policy: cross-origin`, restricted `Content-Disposition` filename.
- **Firewall:** the batch file and README instruct the user to allow Private networks only.
- **Not using Python `http.server`:** the server is a custom Node.js implementation with Range parsing, 206/416 handling, backpressure streaming, abort cleanup, auth and CORS.

## 7. Test results

Commands run from the project root on 2026-12-20 in the Linux VM:

| Check | Command | Result |
| --- | --- | --- |
| Frontend + local server + client tests | `npx vitest run` | **29 files, 223 tests passed** (before this feature: 159 tests passed, 3 files failed only because server deps were not installed) |
| Local media server tests | `npx vitest run local-server` | **13 passed** |
| LAN client tests | `npx vitest run src/streaming/lan` | **8 passed** |
| LAN source/factory tests | included in `src/streaming/sources` | **2 passed** |
| Backend tests | `cd server && npx vitest run` | **4 files, 48 tests passed** |
| Frontend build | `npm run build` (`tsc -b && vite build`) | **passed** |
| Backend type check | `cd server && npx tsc --noEmit` | **passed** |
| CLI end-to-end test | `node local-server/server.mjs --folder /tmp/kp-movies --port 6799` with a 200 MB file | **passed** (see below) |
| HTTPS option test | CLI with `--cert`/`--key` self-signed cert, `curl -k` | ping 200 and movies 200 over HTTPS |

CLI end-to-end test details:

- **Startup and shutdown:** request before start failed (connection refused). After start, `/api/ping` returned 200. After `Ctrl+C` (SIGINT), ping failed again (connection refused).
- **Auth:** `/api/movies` without token returned 401. With token returned both movies (MP4 and WebM) with size, format, mime type and date, without paths.
- **Movie discovery:** nested folder `Sub/Short Clip.webm` was found. A `.txt` file and a symlink to a file outside the folder were excluded (also covered in unit tests).
- **Direct streaming / Range / large file:** for the 200 MB file, `Range: bytes=104857600-104857613` returned **206**, `Content-Range: bytes 104857600-104857613/209715200`, `Content-Length: 14`, the exact 14 bytes at the 100 MB offset, in about 5 ms, with 14 bytes downloaded. The full 200 MB file was not downloaded.
- **Unsupported formats:** unit tests confirm `.txt` is not listed. Client-side, the player shows an unsupported format/codec message on video error. Real codec testing needs a real browser.
- **Token in logs:** the token appears once in the CLI log (the startup banner for the user). Request log lines (`GET /stream/<id> 206 ...`, `/api/movies 200`) contain no token. Unit test asserts the log output contains no token.

### Not tested in this environment

- Real Windows PC startup with the `.bat` file and Windows Firewall prompts (the VM is Linux).
- Real phone-to-PC connection over Wi-Fi.
- Real browser playback of MP4/WebM, seeking, and playback speed sync across a real watch party.
- Real browser mixed-content / Local Network Access permission prompts on a hosted HTTPS KrewPlay site.
- HTTPS with a trusted certificate on a phone.

These need a manual test on a Windows PC with a phone on the same Wi-Fi before release.

## 8. Known limitations

- **Watch-party guests need network access to the host PC.** The PC server is reachable only on the host's local network. Guests on mobile data, another Wi-Fi, or behind guest Wi-Fi isolation cannot load the movie. KrewPlay detects this and shows that playback is limited to the host instead of pretending sync works.
- **Host PC must stay awake and the server window open.** If the server stops or the PC sleeps, playback stops. The player shows a connection-lost/codec error and the user can reconnect. Reloading the page after a server restart gives a new random token if `--token` was not used, so the user must reconnect with the new token.
- **Browser codec support.** Only formats the browser can play work. MP4 (H.264/AAC) and WebM are typical. MKV, AVI, HEVC and some audio codecs may not play or may play video without sound. No transcoding is done on the PC.
- **Token in stream URL.** The stream URL carries the token in the query string because the video element cannot send headers. Anyone in the room who receives the room metadata can use the same LAN stream URL while the server runs. Use `--token` to pick a new token per session if needed.
- **Mixed content on hosted HTTPS.** See section 5. Some browsers will block HTTP LAN streams from an HTTPS page until the user allows local network access or KrewPlay is opened over HTTP on the LAN.
- **Subtitles and multi-audio tracks** are not discovered from the PC folder. Only video/audio files in the folder are listed.
- **Screening / pre-show queue** is not extended to PC streams. This feature is only added as a single movie source.
- **Folder depth and file count:** scanning goes 4 folder levels deep and up to 5000 files. Hidden folders and system folders (`$RECYCLE.BIN`, `System Volume Information`, `node_modules`, `.git`) are skipped.
- **Pre-existing tests:** 3 frontend test files import the backend and need `server/node_modules` installed. They pass after `cd server && npm ci`.
