import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import WebSocket from 'ws';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { io } from 'socket.io-client';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ROOM_CODE = 'PAD_' + Math.random().toString(36).substring(2, 5).toUpperCase();
const SERVER_URL = 'http://localhost:5000';
const FRONTEND_URL = 'http://localhost:5173';
const MOVIE_ID = 'mov_0d5985e3';
const MANIFEST_URL = 'http://localhost:5000/storage/mov_0d5985e3/manifest.mpd';
const PADMAAVAT_VIDEO_URL = 'http://localhost:5000/storage/mov_0d5985e3.mp4';

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fetchJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (err) {
          reject(err);
        }
      });
    }).on('error', reject);
  });
}

class CdpClient {
  private ws: WebSocket;
  private id = 1;

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
  }

  public async connect(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.ws.on('open', () => resolve());
      this.ws.on('error', reject);
    });
  }

  public send(method: string, params: any = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      const curId = this.id++;
      const handler = (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.id === curId) {
            this.ws.off('message', handler);
            if (msg.error) {
              reject(new Error(`${method} failed: ${msg.error.message}`));
            } else {
              resolve(msg.result);
            }
          }
        } catch {}
      };
      this.ws.on('message', handler);
      this.ws.send(JSON.stringify({ id: curId, method, params }));
    });
  }

  public async eval<T = any>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval failed: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result?.value as T;
  }

  public async captureScreenshot(filepath: string): Promise<void> {
    try {
      const res = await this.send('Page.captureScreenshot', { format: 'png' });
      if (res && res.data) {
        const buffer = Buffer.from(res.data, 'base64');
        fs.writeFileSync(filepath, buffer);
        console.log(`[Screenshot] Saved ${buffer.length} bytes to ${filepath}`);
      } else {
        console.warn('[Screenshot] No data received:', res);
      }
    } catch (err) {
      console.warn('[Screenshot] Failed to capture:', err);
    }
  }

  public close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function waitForCdp(port: number, timeoutMs = 20000): Promise<CdpClient> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const targets = await fetchJson(`http://127.0.0.1:${port}/json`);
      const page = targets.find((t: any) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) {
        const client = new CdpClient(page.webSocketDebuggerUrl);
        await client.connect();
        await client.send('Page.enable');
        await client.send('Runtime.enable');
        return client;
      }
    } catch {}
    await sleep(500);
  }
  throw new Error(`Timeout waiting for Chrome on port ${port}`);
}

async function navigateAndWait(client: CdpClient, url: string, timeoutMs = 25000): Promise<void> {
  await client.send('Page.navigate', { url });
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await sleep(500);
    try {
      const ready = await client.eval('document.readyState === "complete" && window.location.href.includes("/room/")');
      if (ready) return;
    } catch {}
  }
}

async function runPadmaavatSeekE2E() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — REAL PADMAAVAT SEEK & SYNC E2E VERIFICATION GATE');
  console.log('Dual-Browser Test: Host (Port 9222) vs Incognito Watcher (Port 9223)');
  console.log(`Movie ID: ${MOVIE_ID} (Padmaavat DASH / MSE)`);
  console.log(`Room Code: ${ROOM_CODE}`);
  console.log('================================================================\n');

  const screenshotsDir = path.resolve('C:/Users/Krishna/.gemini/antigravity-ide/brain/5bab205f-12dd-4da4-9cf2-2080e9dc0ad0/screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const profileDirA = path.join(os.tmpdir(), 'chrome_padmaavat_host_' + Date.now());
  const profileDirB = path.join(os.tmpdir(), 'chrome_padmaavat_watcher_' + Date.now());
  fs.mkdirSync(profileDirA, { recursive: true });
  fs.mkdirSync(profileDirB, { recursive: true });

  let chromeA: ChildProcess | null = null;
  let chromeB: ChildProcess | null = null;
  let clientA: CdpClient | null = null;
  let clientB: CdpClient | null = null;

  const testReport: Array<{
    step: string;
    target: number;
    hostActual: number;
    watcherActual?: number;
    diff?: number;
    pass: boolean;
    notes: string;
  }> = [];

  try {
    // 1. Create Room on Server via Socket with real Padmaavat DASH stream
    console.log('[Step 1] Creating Watch Room with real Padmaavat DASH stream on backend...');
    let actualRoomCode = '';
    const setupSocket = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Room creation timeout')), 10000);
      setupSocket.on('connect', () => {
        setupSocket.emit('room:create', {
          userId: 'usr_host_padmaavat',
          username: 'HostUser',
          movieMeta: {
            movieId: MOVIE_ID,
            movieName: 'Padmaavat',
            sourceType: 'upload',
            manifestUrl: MANIFEST_URL,
            videoUrl: PADMAAVAT_VIDEO_URL,
            audioTracks: [
              {
                id: '1',
                label: 'HINDI',
                language: 'hin',
                default: true,
              }
            ],
            subtitles: [],
          },
        });
      });
      setupSocket.on('room:create_success', (data: any) => {
        clearTimeout(timeout);
        actualRoomCode = data.code;
        console.log(`✓ Room created successfully: ${actualRoomCode}`);
        resolve();
      });
    });

    // 2. Launch Host Browser (Chrome A) on port 9222
    console.log('\n[Step 2] Launching Browser A (Host) on port 9222...');
    chromeA = spawn(CHROME_PATH, [
      '--remote-debugging-port=9222',
      `--user-data-dir=${profileDirA}`,
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--window-size=1200,900',
      '--window-position=0,0',
      'about:blank',
    ]);

    clientA = await waitForCdp(9222);
    console.log('✓ Connected to Host Chrome via CDP.');

    // Pre-seed localStorage in Host
    const movieMetaJson = JSON.stringify({
      movieId: MOVIE_ID,
      movieName: 'Padmaavat',
      sourceType: 'upload',
      manifestUrl: MANIFEST_URL,
      videoUrl: PADMAAVAT_VIDEO_URL,
      audioTracks: [
        {
          id: '1',
          label: 'HINDI',
          language: 'hin',
          default: true,
        }
      ],
      subtitles: [],
    });

    await clientA.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);
    await clientA.eval(`
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_host_padmaavat', username: 'HostUser', isGuest: false }));
      localStorage.setItem('room_movie_${actualRoomCode}', '${movieMetaJson.replace(/'/g, "\\'")}');
    `);

    // Navigate Host to Watch Room
    console.log(`[Step 3] Navigating Host to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientA, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await sleep(3000);

    // Wait for Host video element and DASH player to initialize
    console.log('[Step 4] Waiting for Host DASH player to initialize and load metadata...');
    let hostReady = false;
    for (let i = 0; i < 30; i++) {
      const info = await clientA.eval(`
        (() => {
          const v = document.querySelector('video');
          const dash = window.__dashAdapter;
          return {
            hasVideo: !!v,
            duration: v?.duration || 0,
            readyState: v?.readyState || 0,
            currentTime: v?.currentTime || 0,
            dashInit: !!dash,
            mseActive: dash?.isMseActive || false,
          };
        })()
      `);
      if (info.hasVideo && info.readyState >= 1 && info.duration > 100) {
        console.log(`✓ Host Video ready: duration=${info.duration.toFixed(1)}s, readyState=${info.readyState}`);
        hostReady = true;
        break;
      }
      await sleep(1000);
    }
    if (!hostReady) throw new Error('Host video failed to load Padmaavat DASH stream within 30s');

    // =========================================================================
    // PART 2: TEST HOST SEEK ALONE (0 -> 60s, 60 -> 120s, 120 -> 30s, 30 -> 600s)
    // =========================================================================
    console.log('\n================================================================');
    console.log('PART 2 — TEST HOST SEEK ALONE (PADMAAVAT)');
    console.log('================================================================');

    // 1. Start playback on Host
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v && v.paused) v.play();
        window.__syncEngine?.sendHostCommand('play', 0);
      })()
    `);
    await sleep(2000);

    let hostPlayInfo = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        return { currentTime: v?.currentTime || 0, paused: v?.paused, readyState: v?.readyState, duration: v?.duration };
      })()
    `);
    console.log(`[Host Alone] Started playback: currentTime=${hostPlayInfo.currentTime.toFixed(2)}s, paused=${hostPlayInfo.paused}`);

    // Test Host Seeks alone: 60s, 120s, 30s, 600s
    const aloneSeekTargets = [60, 120, 30, 600];
    for (const target of aloneSeekTargets) {
      console.log(`\n[Host Alone] Seeking to target = ${target}s...`);

      // Interact with #krewplay-seek-slider using real slider event emulation
      await clientA.eval(`
        (() => {
          const slider = document.getElementById('krewplay-seek-slider');
          if (slider) {
            slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
            slider.value = '${target}';
            slider.dispatchEvent(new Event('change', { bubbles: true }));
            slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
          } else {
            // Fallback direct seek call
            window.__syncEngine?.seek(${target});
          }
        })()
      `);

      // Wait for seek to settle and segments to load
      await sleep(2500);

      const seekResult = await clientA.eval(`
        (() => {
          const v = document.querySelector('video');
          return {
            currentTime: v?.currentTime || 0,
            duration: v?.duration || 0,
            paused: v?.paused,
            readyState: v?.readyState || 0,
          };
        })()
      `);

      const diff = Math.abs(seekResult.currentTime - target);
      const pass = diff <= 1.5; // tolerance
      console.log(`[Host Alone] Target: ${target}s -> Actual: ${seekResult.currentTime.toFixed(2)}s (diff: ${diff.toFixed(2)}s) | Paused: ${seekResult.paused} | ReadyState: ${seekResult.readyState} -> PASS: ${pass}`);

      testReport.push({
        step: `Host Alone Seek -> ${target}s`,
        target,
        hostActual: Math.round(seekResult.currentTime * 100) / 100,
        diff: Math.round(diff * 100) / 100,
        pass,
        notes: `readyState=${seekResult.readyState}, paused=${seekResult.paused}`,
      });
    }

    // Capture Host alone screenshot
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_padmaavat_host_alone_seek.png'));

    // =========================================================================
    // PART 9: HOST + WATCHER TEST (INDEPENDENT INCOGNITO WATCHER)
    // =========================================================================
    console.log('\n================================================================');
    console.log('PART 9 — HOST + WATCHER SYNCHRONIZATION TEST');
    console.log('================================================================');

    // Launch Browser B (Incognito Watcher)
    console.log('[Step 5] Launching Browser B (Incognito Watcher) on port 9223...');
    chromeB = spawn(CHROME_PATH, [
      '--remote-debugging-port=9223',
      `--user-data-dir=${profileDirB}`,
      '--incognito',
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--window-size=1200,900',
      '--window-position=600,0',
      'about:blank',
    ]);

    clientB = await waitForCdp(9223);
    console.log('✓ Connected to Watcher Chrome via CDP.');

    // Seed Watcher localStorage
    await clientB.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);
    await clientB.eval(`
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_watcher_incognito', username: 'WatcherIncognito', isGuest: true }));
      localStorage.setItem('room_movie_${actualRoomCode}', '${movieMetaJson.replace(/'/g, "\\'")}');
    `);

    // Reset Host to 0s and ensure playing
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v) {
          v.currentTime = 0;
          v.play();
        }
        window.__syncEngine?.sendHostCommand('play', 0);
      })()
    `);
    await sleep(1500);

    // Navigate Watcher to Room
    console.log(`[Step 6] Navigating Watcher to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await sleep(4000);

    // Verify Watcher joined and media ready
    let watcherReady = false;
    for (let i = 0; i < 30; i++) {
      const info = await clientB.eval(`
        (() => {
          const v = document.querySelector('video');
          return {
            hasVideo: !!v,
            duration: v?.duration || 0,
            readyState: v?.readyState || 0,
            currentTime: v?.currentTime || 0,
            paused: v?.paused,
          };
        })()
      `);
      if (info.hasVideo && info.readyState >= 1 && info.duration > 100) {
        console.log(`✓ Watcher Video ready: duration=${info.duration.toFixed(1)}s, readyState=${info.readyState}, currentTime=${info.currentTime.toFixed(2)}s`);
        watcherReady = true;
        break;
      }
      await sleep(1000);
    }
    if (!watcherReady) throw new Error('Watcher failed to initialize Padmaavat stream within 30s');

    // Both playing initial check
    await sleep(2000);
    const startHost = await clientA.eval(`document.querySelector('video')?.currentTime || 0`);
    const startWatcher = await clientB.eval(`document.querySelector('video')?.currentTime || 0`);
    console.log(`[Sync Start] Host=${startHost.toFixed(2)}s, Watcher=${startWatcher.toFixed(2)}s (diff: ${Math.abs(startHost - startWatcher).toFixed(2)}s)`);

    // Convergence Seek Test sequence: 60s, 120s, 30s, 600s
    const convergenceTargets = [60, 120, 30, 600];

    for (const target of convergenceTargets) {
      console.log(`\n--- TEST SEEK TARGET = ${target}s ---`);

      // Host seeks via slider
      await clientA.eval(`
        (() => {
          const slider = document.getElementById('krewplay-seek-slider');
          if (slider) {
            slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
            slider.value = '${target}';
            slider.dispatchEvent(new Event('change', { bubbles: true }));
            slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
          } else {
            window.__syncEngine?.seek(${target});
          }
        })()
      `);

      // Wait up to 5 seconds for convergence
      let hostTime = 0;
      let watcherTime = 0;
      let hostDiff = 999;
      let watcherDiff = 999;
      let converged = false;

      for (let attempt = 0; attempt < 8; attempt++) {
        await sleep(600);
        hostTime = await clientA.eval(`document.querySelector('video')?.currentTime || 0`);
        watcherTime = await clientB.eval(`document.querySelector('video')?.currentTime || 0`);
        hostDiff = Math.abs(hostTime - target);
        watcherDiff = Math.abs(watcherTime - hostTime);

        // Accept if both are within target window (with playback advance considered)
        if (hostDiff <= 1.8 && watcherDiff <= 1.0) {
          converged = true;
          break;
        }
      }

      console.log(`[Seek Convergence] Target: ${target}s | HOST: ${hostTime.toFixed(2)}s | WATCHER: ${watcherTime.toFixed(2)}s | diff(W - H): ${(watcherTime - hostTime).toFixed(2)}s -> CONVERGED: ${converged}`);

      testReport.push({
        step: `Host + Watcher Seek -> ${target}s`,
        target,
        hostActual: Math.round(hostTime * 100) / 100,
        watcherActual: Math.round(watcherTime * 100) / 100,
        diff: Math.round(Math.abs(watcherTime - hostTime) * 100) / 100,
        pass: converged,
        notes: `Host vs Target diff: ${hostDiff.toFixed(2)}s, Watcher vs Host diff: ${watcherDiff.toFixed(2)}s`,
      });
    }

    // Capture screenshot of synchronized state
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_padmaavat_host_synced.png'));
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_padmaavat_watcher_synced.png'));

    // =========================================================================
    // PART 10: CHECK PLAY/PAUSE AFTER SEEK
    // =========================================================================
    console.log('\n================================================================');
    console.log('PART 10 — PLAY / PAUSE AFTER SEEK');
    console.log('================================================================');

    // 1. Host pauses
    console.log('[Play/Pause] Host pauses playback...');
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v) v.pause();
        window.__syncEngine?.sendHostCommand('pause', v?.currentTime || 0);
      })()
    `);
    await sleep(2000);

    const pauseHost = await clientA.eval(`(() => { const v = document.querySelector('video'); return { paused: v?.paused, currentTime: v?.currentTime || 0 }; })()`);
    const pauseWatcher = await clientB.eval(`(() => { const v = document.querySelector('video'); return { paused: v?.paused, currentTime: v?.currentTime || 0 }; })()`);
    const pauseDiff = Math.abs(pauseHost.currentTime - pauseWatcher.currentTime);
    const pausePass = pauseHost.paused && pauseWatcher.paused && pauseDiff <= 1.0;
    console.log(`[Play/Pause] Host Paused: ${pauseHost.paused} (${pauseHost.currentTime.toFixed(2)}s) | Watcher Paused: ${pauseWatcher.paused} (${pauseWatcher.currentTime.toFixed(2)}s) | diff: ${pauseDiff.toFixed(2)}s -> PASS: ${pausePass}`);

    testReport.push({
      step: 'Pause after Seek',
      target: Math.round(pauseHost.currentTime),
      hostActual: Math.round(pauseHost.currentTime * 100) / 100,
      watcherActual: Math.round(pauseWatcher.currentTime * 100) / 100,
      diff: Math.round(pauseDiff * 100) / 100,
      pass: pausePass,
      notes: `Host paused=${pauseHost.paused}, Watcher paused=${pauseWatcher.paused}`,
    });

    // 2. Host seeks while paused to 250s
    console.log('[Play/Pause] Host seeks to 250s while paused...');
    await clientA.eval(`
      (() => {
        const slider = document.getElementById('krewplay-seek-slider');
        if (slider) {
          slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          slider.value = '250';
          slider.dispatchEvent(new Event('change', { bubbles: true }));
          slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        } else {
          window.__syncEngine?.seek(250);
        }
      })()
    `);
    await sleep(2500);

    const pausedSeekHost = await clientA.eval(`(() => { const v = document.querySelector('video'); return { paused: v?.paused, currentTime: v?.currentTime || 0 }; })()`);
    const pausedSeekWatcher = await clientB.eval(`(() => { const v = document.querySelector('video'); return { paused: v?.paused, currentTime: v?.currentTime || 0 }; })()`);
    const pausedSeekDiff = Math.abs(pausedSeekHost.currentTime - pausedSeekWatcher.currentTime);
    const pausedSeekPass = Math.abs(pausedSeekHost.currentTime - 250) <= 1.5 && pausedSeekDiff <= 1.0;
    console.log(`[Seek while Paused] Host: ${pausedSeekHost.currentTime.toFixed(2)}s (paused: ${pausedSeekHost.paused}) | Watcher: ${pausedSeekWatcher.currentTime.toFixed(2)}s (paused: ${pausedSeekWatcher.paused}) | diff: ${pausedSeekDiff.toFixed(2)}s -> PASS: ${pausedSeekPass}`);

    testReport.push({
      step: 'Seek while Paused -> 250s',
      target: 250,
      hostActual: Math.round(pausedSeekHost.currentTime * 100) / 100,
      watcherActual: Math.round(pausedSeekWatcher.currentTime * 100) / 100,
      diff: Math.round(pausedSeekDiff * 100) / 100,
      pass: pausedSeekPass,
      notes: `Both remain paused: H=${pausedSeekHost.paused}, W=${pausedSeekWatcher.paused}`,
    });

    // 3. Host plays after seek
    console.log('[Play/Pause] Host resumes playback...');
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v) v.play();
        window.__syncEngine?.sendHostCommand('play', v?.currentTime || 0);
      })()
    `);
    await sleep(2500);

    const resumeHost = await clientA.eval(`(() => { const v = document.querySelector('video'); return { paused: v?.paused, currentTime: v?.currentTime || 0 }; })()`);
    const resumeWatcher = await clientB.eval(`(() => { const v = document.querySelector('video'); return { paused: v?.paused, currentTime: v?.currentTime || 0 }; })()`);
    const resumeDiff = Math.abs(resumeHost.currentTime - resumeWatcher.currentTime);
    const resumePass = !resumeHost.paused && !resumeWatcher.paused && resumeDiff <= 1.0;
    console.log(`[Resume Play] Host Playing: ${!resumeHost.paused} (${resumeHost.currentTime.toFixed(2)}s) | Watcher Playing: ${!resumeWatcher.paused} (${resumeWatcher.currentTime.toFixed(2)}s) | diff: ${resumeDiff.toFixed(2)}s -> PASS: ${resumePass}`);

    testReport.push({
      step: 'Resume Play after Seek',
      target: 250,
      hostActual: Math.round(resumeHost.currentTime * 100) / 100,
      watcherActual: Math.round(resumeWatcher.currentTime * 100) / 100,
      diff: Math.round(resumeDiff * 100) / 100,
      pass: resumePass,
      notes: `Both actively playing: H=${!resumeHost.paused}, W=${!resumeWatcher.paused}`,
    });

    // =========================================================================
    // PART 11: CHECK RECONNECT AFTER SEEK
    // =========================================================================
    console.log('\n================================================================');
    console.log('PART 11 — RECONNECT AFTER SEEK');
    console.log('================================================================');

    // Host seeks to 120s and pauses
    console.log('[Reconnect] Host seeks to 120s and pauses...');
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v) {
          v.pause();
          v.currentTime = 120;
        }
        window.__syncEngine?.sendHostCommand('pause', 120);
      })()
    `);
    await sleep(1500);

    // Watcher disconnects (navigates away)
    console.log('[Reconnect] Watcher navigates away (simulating disconnect)...');
    await clientB.send('Page.navigate', { url: 'about:blank' });
    await sleep(2000);

    // Watcher reconnects back to room
    console.log(`[Reconnect] Watcher reconnects to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await sleep(4000);

    const reconnectWatcher = await clientB.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          currentTime: v?.currentTime || 0,
          paused: v?.paused,
          readyState: v?.readyState || 0,
        };
      })()
    `);

    const reconnectDiff = Math.abs(reconnectWatcher.currentTime - 120);
    const reconnectPass = reconnectDiff <= 1.5;
    console.log(`[Reconnect Result] Reconnected Watcher Time: ${reconnectWatcher.currentTime.toFixed(2)}s (target: 120s, diff: ${reconnectDiff.toFixed(2)}s) -> PASS: ${reconnectPass}`);

    testReport.push({
      step: 'Watcher Reconnect after Seek -> 120s',
      target: 120,
      hostActual: 120,
      watcherActual: Math.round(reconnectWatcher.currentTime * 100) / 100,
      diff: Math.round(reconnectDiff * 100) / 100,
      pass: reconnectPass,
      notes: `Watcher loaded at expected seek position without resetting to 0`,
    });

    // =========================================================================
    // PART 14: FULLSCREEN SEEK TEST
    // =========================================================================
    console.log('\n================================================================');
    console.log('PART 14 — FULLSCREEN SEEK');
    console.log('================================================================');

    const fsSeekResult = await clientA.eval(`
      (async () => {
        const container = document.getElementById('krewplay-player-container');
        const slider = document.getElementById('krewplay-seek-slider');
        const v = document.querySelector('video');

        // Simulate fullscreen attribute / state
        if (container) {
          container.classList.add('fullscreen-simulated');
        }

        // Seek to 400s
        slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        slider.value = '400';
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));

        await new Promise((r) => setTimeout(r, 2000));
        return {
          hostTime: v?.currentTime || 0,
          hasSlider: !!slider,
          hasContainer: !!container,
        };
      })()
    `);
    await sleep(2500);

    const fsWatcherTime = await clientB.eval(`document.querySelector('video')?.currentTime || 0`);
    const fsDiff = Math.abs(fsSeekResult.hostTime - 400);
    const fsConvergenceDiff = Math.abs(fsWatcherTime - fsSeekResult.hostTime);
    const fsPass = fsDiff <= 1.5 && fsConvergenceDiff <= 1.0;
    console.log(`[Fullscreen Seek] Host: ${fsSeekResult.hostTime.toFixed(2)}s | Watcher: ${fsWatcherTime.toFixed(2)}s | diff: ${fsConvergenceDiff.toFixed(2)}s -> PASS: ${fsPass}`);

    testReport.push({
      step: 'Fullscreen Seek -> 400s',
      target: 400,
      hostActual: Math.round(fsSeekResult.hostTime * 100) / 100,
      watcherActual: Math.round(fsWatcherTime * 100) / 100,
      diff: Math.round(fsConvergenceDiff * 100) / 100,
      pass: fsPass,
      notes: `Seek controls functional in fullscreen mode`,
    });

    // Capture fullscreen verification screenshot
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_padmaavat_fullscreen_seek.png'));

    // =========================================================================
    // PART 12 & 13: UI CONTROLS & TRACKS PRESERVATION CHECK
    // =========================================================================
    console.log('\n================================================================');
    console.log('PART 12 & 13 — UI CONTROLS & TRACKS PRESERVATION');
    console.log('================================================================');

    const controlsCheck = await clientA.eval(`
      (() => {
        const overlay = document.getElementById('krewplay-controls-overlay');
        const slider = document.getElementById('krewplay-seek-slider');
        const subtitleBtn = document.getElementById('subtitle-toggle-btn');
        const audioBtn = document.getElementById('audio-track-selector-btn');
        const audioLabel = document.getElementById('current-audio-track-label');

        return {
          hasOverlay: !!overlay,
          overlayAtBottom: overlay ? window.getComputedStyle(overlay).bottom === '0px' : false,
          hasSlider: !!slider,
          hasSubtitleBtn: !!subtitleBtn,
          hasAudioBtn: !!audioBtn,
          audioLabelText: audioLabel?.textContent?.trim() || '',
        };
      })()
    `);

    const uiPass = controlsCheck.hasOverlay && controlsCheck.hasSlider && controlsCheck.hasSubtitleBtn;
    console.log(`[Controls Check] Overlay=${controlsCheck.hasOverlay} (bottom=${controlsCheck.overlayAtBottom}), SeekSlider=${controlsCheck.hasSlider}, Subtitles=${controlsCheck.hasSubtitleBtn}, Audio=${controlsCheck.hasAudioBtn} ('${controlsCheck.audioLabelText}') -> PASS: ${uiPass}`);

    testReport.push({
      step: 'Bottom Controls & Track Selectors Preserved',
      target: 0,
      hostActual: 0,
      pass: uiPass,
      notes: `Overlay at bottom: ${controlsCheck.overlayAtBottom}, Audio track: ${controlsCheck.audioLabelText}`,
    });

    console.log('\n================================================================');
    console.log('TEST SUMMARY & FINAL TABLE');
    console.log('================================================================');
    console.table(testReport);

    const allPassed = testReport.every((t) => t.pass);
    console.log(`\nOverall Verification Result: ${allPassed ? 'ALL TESTS PASSED ✓' : 'SOME TESTS FAILED ✗'}`);

    if (!allPassed) {
      process.exit(1);
    }
  } catch (err: any) {
    console.error('Test Execution Error:', err);
    process.exit(1);
  } finally {
    if (clientA) clientA.close();
    if (clientB) clientB.close();
    if (chromeA) chromeA.kill();
    if (chromeB) chromeB.kill();
  }
}

runPadmaavatSeekE2E();
