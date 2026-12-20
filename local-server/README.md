# KrewPlay PC Media Server

This small Node.js program runs on your Windows PC and streams movies from ONE folder you select to KrewPlay devices. Files are never uploaded to KrewPlay, Supabase, or any cloud storage.

It has two connection modes:

| Mode | Network | Address example | Use when |
| --- | --- | --- | --- |
| **Local Network** | Same Wi-Fi | `http://192.168.1.5:6789` | Phone and PC are on the same Wi-Fi. |
| **Remote Network** | Private Tailscale network | `http://100.64.1.20:6790` | Devices are on different Wi-Fi networks or on mobile data. |

Both modes use the same server, the same folder rules, HTTP Range streaming and the same access token. Remote mode adds a second listener on the PC's Tailscale address only. It does not open any router port.

## Requirements

- Windows 10 or 11
- Node.js 18 or newer (https://nodejs.org)
- For Local Network mode: PC and phone on the same Wi-Fi
- For Remote Network mode: Tailscale (free) installed on the PC and on every device that watches

No `npm install` is needed for this folder. It only uses Node.js built-in modules.

## Start the server (Windows)

Option A - double-click:

1. Open the `local-server` folder.
2. Double-click `start-krewplay-pc-server.bat`.
3. Enter the movie folder path (for example `D:\Movies`). Press Enter for the default port `6789`.
4. The script asks: `Start Remote Network sharing if Tailscale is connected? (y/N)`. Press Enter for Local only, or `y` for Remote too.
5. Keep the window open while you watch.

The server window shows:

- `PC address` / `Phone address` for Local Network mode
- `Tailscale : Connected (100.x.y.z)` or `Not installed` / `Installed, but not connected`
- `Remote sharing : ACTIVE` or `STOPPED`
- `Remote address: http://100.x.y.z:6790` when Remote sharing is active
- the random Access token

While the server runs, type a letter and press Enter:

| Key | Action |
| --- | --- |
| `r` | Start or stop Remote Network sharing |
| `s` | Show server and Tailscale status |
| `t` | Show address and access token |
| `q` | Stop the server |

Option B - command line:

```bat
node local-server\server.mjs --folder "D:\Movies" --port 6789
node local-server\server.mjs --folder "D:\Movies" --remote
```

Available flags:

| Flag | Meaning |
| --- | --- |
| `--folder, -f` | Folder to share. Only this folder is served. |
| `--port, -p` | Local port. Default `6789`. |
| `--host` | Local bind address. Default `0.0.0.0`. |
| `--remote` | Start Remote sharing at startup (needs connected Tailscale). |
| `--no-remote` | Do not ask about Remote sharing. |
| `--remote-port` | Tailscale-only port. Default `6790`. |
| `--remote-host` | Tailscale address to bind. Default: detected `100.x` address. |
| `--token, -t` | Fixed access token. Must be at least 16 characters. Default: a new random token each start. |
| `--origins` | Website origins allowed by CORS. Default `*`. |
| `--cert`, `--key` | Optional PEM certificate and key for HTTPS. |
| `--no-prompt` | Do not ask interactive questions. |

## Stop the server (Windows)

Double-click `stop-krewplay-pc-server.bat`. It stops the server process recorded in `.krewplay-server.pid` and any leftover KrewPlay server started from this folder. You can also press `q` + Enter or `Ctrl+C` in the server window.

## Remote Network mode with Tailscale

Tailscale is a free private network. Devices signed in to the same Tailscale account get private `100.x.y.z` addresses and can reach each other over the internet. Traffic is encrypted by Tailscale. No router port is opened and nothing is forwarded on the public internet.

Setup:

1. Install Tailscale on the PC: https://tailscale.com/download/windows
2. Install Tailscale on the phone or other device and sign in with the **same account**.
3. Start the PC server. Check that the window shows `Tailscale : Connected (100.x.y.z)`.
4. Start Remote sharing: answer `y` in `start-krewplay-pc-server.bat`, or type `r` + Enter in the server window.
5. Copy the `Remote address` (for example `http://100.64.1.20:6790`) and the Access token.
6. On KrewPlay open **Stream from My PC**, choose **Remote Network**, enter the address and token, and press **Connect**.
7. Every participant who joins the watch party must install Tailscale, sign in to the same account, and keep it connected. The PC must stay awake and online.

Notes:

- Remote streaming speed depends on the PC's **internet upload speed**. A slow upload causes buffering for remote watchers. Local Network mode is faster when devices are on the same Wi-Fi.
- If the phone uses mobile data, Remote Network mode works as long as Tailscale is active on both devices.
- Windows Firewall: allow Node.js on **Private** networks only. Tailscale traffic arrives on the Tailscale network adapter and needs no public rule.
- Do **not** forward port 6789 or 6790 on your router. It is not needed and would expose the server.

## Windows Firewall

When Windows Defender Firewall asks about Node.js, allow access on **Private networks only**. Do not allow Public networks.

If no prompt appears and the phone on the same Wi-Fi cannot connect, open an Administrator PowerShell and add a rule for the private network:

```powershell
New-NetFirewallRule -DisplayName "KrewPlay PC Media Server" -Direction Inbound -Protocol TCP -LocalPort 6789,6790 -Profile Private -Action Allow
```

Remove it later with `Remove-NetFirewallRule -DisplayName "KrewPlay PC Media Server"`.

## Connect a phone

1. Open KrewPlay and create a room. Choose the **My PC** tab (or **Stream from My PC** in Change Movie).
2. Choose **Local Network** or **Remote Network**.
3. Enter the matching address and the access token.
4. Press **Connect**. Select a movie and press Play.

During playback KrewPlay shows the current streaming speed, connection quality, buffering status and selected quality. Watch-party play/pause, seek and speed sync use the same room code, chat and voice as before. Guests can only watch a PC movie when their device can reach the PC server. KrewPlay checks this and shows a clear notice when it is not reachable.

## HTTPS and browser limits

- A KrewPlay page on `https://` that loads a movie from `http://...` is **mixed content**. Browsers can block or auto-upgrade it. Chrome may also ask for **Local network access** permission. Both Local and Remote addresses are plain `http://` unless you start the server with `--cert` and `--key`.
- `http://localhost` and `http://127.0.0.1` are treated as secure by browsers, so playback on the PC itself works with HTTP.
- If the browser blocks an HTTP connection from the hosted HTTPS site, use one of these:
  - Open KrewPlay over `http://` on the local network (for example a local dev server `http://<pc-ip>:5173`).
  - Run this server with HTTPS (`--cert` and `--key`) using a certificate the device trusts, such as one made with `mkcert`.
- Supported formats depend on the browser. MP4 (H.264/AAC) and WebM (VP8/VP9) work in most browsers. MKV, AVI and some codecs may not play. KrewPlay shows an error message for unsupported files.

## Security

- Only the selected folder is indexed. Clients receive opaque ids, never file paths. There is no directory listing.
- Directory traversal and symlinks that point outside the folder are rejected.
- All movie and API requests need the access token. The ping endpoint returns only a service name and the computer name.
- Tokens are 256-bit random values by default. A user-supplied token must be at least 16 characters with no spaces.
- Failed token attempts and request floods are rate limited per IP (HTTP 429 with `Retry-After`).
- The token is sent as a header for API calls and as a query parameter for video stream URLs (the video element cannot send custom headers). Request logs never include the query string or the token.
- Local Network mode listens on `0.0.0.0` on the local port so phones on the same Wi-Fi can connect. Remote Network mode is a separate listener bound only to the Tailscale `100.x` address. The server never opens a router port or a public tunnel.
- No credentials are hardcoded.

## Tests

From the project root:

```bash
npx vitest run local-server
```

This covers Range parsing, streaming, auth failures, rate limiting, token strength, path security, Tailscale detection and startup/shutdown.
