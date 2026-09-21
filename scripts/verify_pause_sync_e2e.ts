import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import WebSocket from 'ws';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { io } from 'socket.io-client';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SERVER_URL = 'http://localhost:5000';
const FRONTEND_URL = 'http://localhost:5173';
const MOVIE_ID = 'mov_0d5985e3';
const MANIFEST_URL = 'http://localhost:5000/storage/mov_0d5985e3/manifest.mpd';
const PADMAAVAT_VIDEO_URL = 'http://localhost:5000/storage/mov_0d5985e3.mp4';
const ROOM_CODE = 'PAUSE_' + Math.random().toString(36).substring(2, 6).toUpperCase();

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
  public consoleLogs: Array<{ text: string; args: any[] }> = [];

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
  }

  public async connect(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.ws.on('open', () => resolve());
      this.ws.on('error', reject);
    });

    this.ws.on('message', (data: WebSocket.Data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.method === 'Runtime.consoleAPICalled') {
          const args = (msg.params.args || []).map((a: any) => a.value ?? a.description);
          this.consoleLogs.push({
            text: args.join(' '),
            args,
          });
        }
      } catch {}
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
      if (ready) {
        await client.send('Page.enable');
        await client.send('Runtime.enable');
        return;
      }
    } catch {}
  }
}

async function runPauseSyncE2E() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — REAL PAUSE & SYNC VERIFICATION GATE');
  console.log('Dual-Browser Test: Host (Port 9222) vs Watcher (Port 9223)');
  console.log(`Movie ID: ${MOVIE_ID} (Padmaavat DASH / MSE)`);
  console.log(`Room Code: ${ROOM_CODE}`);
  console.log('================================================================\n');

  const screenshotsDir = path.resolve('C:/Users/Krishna/.gemini/antigravity-ide/brain/5bab205f-12dd-4da4-9cf2-2080e9dc0ad0/screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const profileDirA = path.join(os.tmpdir(), 'chrome_pause_host_' + Date.now());
  const profileDirB = path.join(os.tmpdir(), 'chrome_pause_watcher_' + Date.now());
  fs.mkdirSync(profileDirA, { recursive: true });
  fs.mkdirSync(profileDirB, { recursive: true });

  let chromeA: ChildProcess | null = null;
  let chromeB: ChildProcess | null = null;
  let clientA: CdpClient | null = null;
  let clientB: CdpClient | null = null;

  const testReport: Array<{
    step: string;
    pass: boolean;
    details: string;
  }> = [];

  try {
    // 1. Create Room on Server via Socket with real Padmaavat DASH stream
    console.log('[Step 1] Creating Room with real Padmaavat DASH stream on backend...');
    let actualRoomCode = '';
    const setupSocket = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Room creation timeout')), 10000);
      setupSocket.on('connect', () => {
        setupSocket.emit('room:create', {
          userId: 'usr_host_pause_test',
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
        // Disconnect setup socket so Host Chrome becomes the sole connected host socket
        setupSocket.disconnect();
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
      localStorage.setItem('user', JSON.stringify({ id: 'usr_host_pause_test', username: 'HostUser' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_host_pause_test', username: 'HostUser' }));
      localStorage.setItem('room_movie_${actualRoomCode}', '${movieMetaJson.replace(/'/g, "\\'")}');
    `);

    // Navigate Host to Watch Room
    console.log(`[Step 3] Navigating Host to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientA, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await sleep(3000);

    // Install log interceptor in Host page
    await clientA.eval(`
      window.__playbackLogs = window.__playbackLogs || [];
      const origLog = console.log;
      console.log = function(...args) {
        if (args[0] === '[PLAYBACK]' && typeof args[1] === 'object') {
          window.__playbackLogs.push(args[1]);
        }
        origLog.apply(console, args);
      };
    `);

    // Wait for Host video element and DASH player to initialize
    console.log('[Step 4] Waiting for Host DASH player to initialize and load metadata...');
    let hostReady = false;
    for (let i = 0; i < 30; i++) {
      const info = await clientA.eval(`
        (() => {
          const v = document.querySelector('video');
          const dash = window.__dashAdapter;
          const sync = window.__syncEngine;
          return {
            hasVideo: !!v,
            duration: v?.duration || 0,
            readyState: v?.readyState || 0,
            currentTime: v?.currentTime || 0,
            dashInit: !!dash,
            isHost: sync?.isHost,
          };
        })()
      `);
      if (info.hasVideo && info.readyState >= 1 && info.duration > 100) {
        console.log(`✓ Host Video ready: duration=${info.duration.toFixed(1)}s, readyState=${info.readyState}, isHost=${info.isHost}`);
        hostReady = true;
        break;
      }
      await sleep(1000);
    }
    if (!hostReady) throw new Error('Host video failed to load Padmaavat DASH stream within 30s');

    // 3. Launch Watcher Browser (Chrome B) on port 9223
    console.log('\n[Step 5] Launching Browser B (Incognito Watcher) on port 9223...');
    chromeB = spawn(CHROME_PATH, [
      '--remote-debugging-port=9223',
      `--user-data-dir=${profileDirB}`,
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

    await clientB.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);
    await clientB.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_watcher_pause_test', username: 'WatcherUser' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_watcher_pause_test', username: 'WatcherUser' }));
      localStorage.setItem('room_movie_${actualRoomCode}', '${movieMetaJson.replace(/'/g, "\\'")}');
    `);

    // Navigate Watcher to Watch Room
    console.log(`[Step 6] Navigating Watcher to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await sleep(3000);

    // Install log interceptor in Watcher page
    await clientB.eval(`
      window.__playbackLogs = window.__playbackLogs || [];
      const origLog = console.log;
      console.log = function(...args) {
        if (args[0] === '[PLAYBACK]' && typeof args[1] === 'object') {
          window.__playbackLogs.push(args[1]);
        }
        origLog.apply(console, args);
      };
    `);

    // Wait for Watcher video element and DASH player to initialize
    console.log('[Step 7] Waiting for Watcher DASH player to initialize and load metadata...');
    let watcherReady = false;
    for (let i = 0; i < 30; i++) {
      const info = await clientB.eval(`
        (() => {
          const v = document.querySelector('video');
          const dash = window.__dashAdapter;
          const sync = window.__syncEngine;
          return {
            hasVideo: !!v,
            duration: v?.duration || 0,
            readyState: v?.readyState || 0,
            currentTime: v?.currentTime || 0,
            dashInit: !!dash,
            isHost: sync?.isHost,
          };
        })()
      `);
      if (info.hasVideo && info.readyState >= 1 && info.duration > 100) {
        console.log(`✓ Watcher Video ready: duration=${info.duration.toFixed(1)}s, readyState=${info.readyState}, isHost=${info.isHost}`);
        watcherReady = true;
        break;
      }
      await sleep(1000);
    }
    if (!watcherReady) throw new Error('Watcher video failed to load Padmaavat DASH stream within 30s');

    // =========================================================================
    // TEST 1: HOST STARTS PLAYBACK
    // =========================================================================
    console.log('\n================================================================');
    console.log('TEST 1 — HOST STARTS PLAYBACK VIA PLAY BUTTON');
    console.log('================================================================');

    // Host clicks play button
    const clickPlayRes = await clientA.eval(`
      (() => {
        const btn = document.getElementById('play-pause-btn');
        if (btn) {
          btn.click();
          return { found: true };
        }
        return { found: false };
      })()
    `);
    console.log('[Click Play Button]', clickPlayRes);
    await sleep(2500);

    const playStateA = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          paused: v?.paused,
          currentTime: v?.currentTime || 0,
        };
      })()
    `);

    const playStateB = await clientB.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          paused: v?.paused,
          currentTime: v?.currentTime || 0,
        };
      })()
    `);

    console.log(`[Host Playing] paused=${playStateA.paused}, currentTime=${playStateA.currentTime.toFixed(2)}s`);
    console.log(`[Watcher Playing] paused=${playStateB.paused}, currentTime=${playStateB.currentTime.toFixed(2)}s`);

    const playDrift = Math.abs(playStateA.currentTime - playStateB.currentTime);
    const test1Pass = playStateA.paused === false && playStateB.paused === false && playStateA.currentTime > 1.0 && playDrift <= 0.6;
    testReport.push({
      step: 'Test 1: Host and Watcher start playback in sync',
      pass: test1Pass,
      details: `Host paused=${playStateA.paused}, Watcher paused=${playStateB.paused}, drift=${playDrift.toFixed(3)}s`,
    });

    // =========================================================================
    // TEST 2: HOST PRESSES PAUSE (A1, A2, A3)
    // =========================================================================
    console.log('\n================================================================');
    console.log('TEST 2 — HOST PRESSES PAUSE (VERIFY VIDEO STOPS & REMAINS STOPPED)');
    console.log('================================================================');

    // Host clicks pause button
    const clickPauseRes = await clientA.eval(`
      (() => {
        const btn = document.getElementById('play-pause-btn');
        if (btn) {
          btn.click();
          return { found: true };
        }
        return { found: false };
      })()
    `);
    console.log('[Click Pause Button]', clickPauseRes);

    // Verify immediately after click: video.paused === true
    const immediatePauseA = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          paused: v?.paused,
          currentTime: v?.currentTime || 0,
        };
      })()
    `);

    console.log(`[Immediate Host Pause Check] video.paused=${immediatePauseA.paused}, currentTime=${immediatePauseA.currentTime.toFixed(2)}s`);
    const test2ImmediatePass = immediatePauseA.paused === true;
    testReport.push({
      step: 'Test 2A: Host video element paused immediately on click',
      pass: test2ImmediatePass,
      details: `video.paused === ${immediatePauseA.paused}`,
    });

    // Check [PLAYBACK] diagnostics
    console.log('\nInspecting Host console logs for [PLAYBACK] diagnostics...');
    const playbackLogsHost: any[] = await clientA.eval(`window.__playbackLogs || []`);
    console.log(`Found ${playbackLogsHost.length} [PLAYBACK] entries:`, JSON.stringify(playbackLogsHost, null, 2));

    let validDiagnostics = false;
    let diagDetails = 'No matching [PLAYBACK] diagnostic found';
    for (const obj of playbackLogsHost) {
      if (obj && obj.action === 'pause') {
        console.log('Matched [PLAYBACK] pause diagnostic object:', obj);
        if (
          obj.action === 'pause' &&
          obj.host === true &&
          obj.beforePaused === false &&
          obj.afterPaused === true &&
          typeof obj.beforeTime === 'number' &&
          typeof obj.afterTime === 'number' &&
          obj.serverIsPlaying !== undefined &&
          obj.stateVersion !== undefined
        ) {
          validDiagnostics = true;
          diagDetails = `action=${obj.action}, host=${obj.host}, beforePaused=${obj.beforePaused}, afterPaused=${obj.afterPaused}, beforeTime=${obj.beforeTime.toFixed(2)}, afterTime=${obj.afterTime.toFixed(2)}, stateVersion=${obj.stateVersion}`;
          break;
        }
      }
    }

    testReport.push({
      step: 'Test 2B: [PLAYBACK] diagnostics contains required fields (action, host, beforePaused, afterPaused, beforeTime, afterTime, serverIsPlaying, stateVersion)',
      pass: validDiagnostics,
      details: diagDetails,
    });

    // =========================================================================
    // TEST 3: HOST MUST REMAIN PAUSED (currentTime MUST STOP ADVANCING)
    // =========================================================================
    console.log('\n================================================================');
    console.log('TEST 3 — HOST MUST REMAIN PAUSED OVER TIME (A3)');
    console.log('================================================================');

    const t0_Host = await clientA.eval(`document.querySelector('video')?.currentTime || 0`);
    const p0_Host = await clientA.eval(`document.querySelector('video')?.paused`);
    await sleep(1500);

    const t1_Host = await clientA.eval(`document.querySelector('video')?.currentTime || 0`);
    const p1_Host = await clientA.eval(`document.querySelector('video')?.paused`);
    await sleep(1500);

    const t2_Host = await clientA.eval(`document.querySelector('video')?.currentTime || 0`);
    const p2_Host = await clientA.eval(`document.querySelector('video')?.paused`);

    const hostAdvancement = Math.abs(t2_Host - t0_Host);
    console.log(`[Host Stability] t0=${t0_Host.toFixed(3)}s (paused=${p0_Host}), t1=${t1_Host.toFixed(3)}s (paused=${p1_Host}), t2=${t2_Host.toFixed(3)}s (paused=${p2_Host}) -> advancement=${hostAdvancement.toFixed(4)}s`);

    const hostRemainedPaused = p0_Host === true && p1_Host === true && p2_Host === true && hostAdvancement < 0.05;
    testReport.push({
      step: 'Test 3: Host HTMLVideoElement remains strictly paused with zero currentTime advancement',
      pass: hostRemainedPaused,
      details: `paused=[${p0_Host}, ${p1_Host}, ${p2_Host}], currentTime advancement=${hostAdvancement.toFixed(4)}s`,
    });

    // =========================================================================
    // TEST 4: WATCHER SYNCHRONIZES TO PAUSE STATE
    // =========================================================================
    console.log('\n================================================================');
    console.log('TEST 4 — WATCHER SYNCHRONIZES TO PAUSE STATE');
    console.log('================================================================');

    const t0_Watcher = await clientB.eval(`document.querySelector('video')?.currentTime || 0`);
    const p0_Watcher = await clientB.eval(`document.querySelector('video')?.paused`);
    await sleep(1500);

    const t1_Watcher = await clientB.eval(`document.querySelector('video')?.currentTime || 0`);
    const p1_Watcher = await clientB.eval(`document.querySelector('video')?.paused`);

    const watcherAdvancement = Math.abs(t1_Watcher - t0_Watcher);
    const syncDriftAfterPause = Math.abs(t1_Host - t1_Watcher);

    console.log(`[Watcher Stability] t0=${t0_Watcher.toFixed(3)}s (paused=${p0_Watcher}), t1=${t1_Watcher.toFixed(3)}s (paused=${p1_Watcher}) -> advancement=${watcherAdvancement.toFixed(4)}s`);
    console.log(`[Host vs Watcher Drift] Host=${t1_Host.toFixed(3)}s, Watcher=${t1_Watcher.toFixed(3)}s, Drift=${syncDriftAfterPause.toFixed(4)}s`);

    const watcherPausePass = p0_Watcher === true && p1_Watcher === true && watcherAdvancement < 0.05 && syncDriftAfterPause <= 0.25;
    testReport.push({
      step: 'Test 4: Watcher converges to paused and stays paused within 0.25s drift of host',
      pass: watcherPausePass,
      details: `Watcher paused=[${p0_Watcher}, ${p1_Watcher}], advancement=${watcherAdvancement.toFixed(4)}s, drift=${syncDriftAfterPause.toFixed(4)}s`,
    });

    // Capture screenshots of paused state
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_padmaavat_host_paused.png'));
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_padmaavat_watcher_paused.png'));

    // =========================================================================
    // TEST 5: HOST SEEKS WHILE PAUSED (BOTH REMAIN PAUSED AT TARGET)
    // =========================================================================
    console.log('\n================================================================');
    console.log('TEST 5 — HOST SEEKS WHILE PAUSED (60s)');
    console.log('================================================================');

    await clientA.eval(`
      (() => {
        const slider = document.getElementById('krewplay-seek-slider');
        if (slider) {
          slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          slider.value = '60';
          slider.dispatchEvent(new Event('change', { bubbles: true }));
          slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        } else {
          window.__syncEngine?.seek(60);
        }
      })()
    `);

    // Wait 2.5 seconds for convergence
    await sleep(2500);

    const seekPauseHost = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          paused: v?.paused,
          currentTime: v?.currentTime || 0,
        };
      })()
    `);

    const seekPauseWatcher = await clientB.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          paused: v?.paused,
          currentTime: v?.currentTime || 0,
        };
      })()
    `);

    console.log(`[Host After Seek 60s] paused=${seekPauseHost.paused}, currentTime=${seekPauseHost.currentTime.toFixed(2)}s`);
    console.log(`[Watcher After Seek 60s] paused=${seekPauseWatcher.paused}, currentTime=${seekPauseWatcher.currentTime.toFixed(2)}s`);

    const seekPauseDrift = Math.abs(seekPauseHost.currentTime - seekPauseWatcher.currentTime);
    const test5Pass = seekPauseHost.paused === true && seekPauseWatcher.paused === true &&
                      Math.abs(seekPauseHost.currentTime - 60) <= 1.0 && seekPauseDrift <= 0.5;

    testReport.push({
      step: 'Test 5: Seeking while paused keeps both players paused at target position (60s)',
      pass: test5Pass,
      details: `Host: paused=${seekPauseHost.paused}, time=${seekPauseHost.currentTime.toFixed(2)}s; Watcher: paused=${seekPauseWatcher.paused}, time=${seekPauseWatcher.currentTime.toFixed(2)}s, drift=${seekPauseDrift.toFixed(3)}s`,
    });

    // =========================================================================
    // TEST 6: HOST RESUMES PLAYBACK AFTER PAUSE & SEEK
    // =========================================================================
    console.log('\n================================================================');
    console.log('TEST 6 — HOST RESUMES PLAYBACK FROM 60s');
    console.log('================================================================');

    await clientA.eval(`
      (() => {
        const btn = document.getElementById('play-pause-btn');
        if (btn) btn.click();
      })()
    `);
    await sleep(2500);

    const resumeHost = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          paused: v?.paused,
          currentTime: v?.currentTime || 0,
        };
      })()
    `);

    const resumeWatcher = await clientB.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          paused: v?.paused,
          currentTime: v?.currentTime || 0,
        };
      })()
    `);

    console.log(`[Host Resumed] paused=${resumeHost.paused}, currentTime=${resumeHost.currentTime.toFixed(2)}s`);
    console.log(`[Watcher Resumed] paused=${resumeWatcher.paused}, currentTime=${resumeWatcher.currentTime.toFixed(2)}s`);

    const resumeDrift = Math.abs(resumeHost.currentTime - resumeWatcher.currentTime);
    const test6Pass = resumeHost.paused === false && resumeWatcher.paused === false &&
                      resumeHost.currentTime >= 61.5 && resumeDrift <= 0.6;

    testReport.push({
      step: 'Test 6: Resumed playback continues playing smoothly and synchronized from 60s',
      pass: test6Pass,
      details: `Host: paused=${resumeHost.paused}, time=${resumeHost.currentTime.toFixed(2)}s; Watcher: paused=${resumeWatcher.paused}, time=${resumeWatcher.currentTime.toFixed(2)}s, drift=${resumeDrift.toFixed(3)}s`,
    });

  } catch (err: any) {
    console.error('\n❌ Test Error:', err);
    testReport.push({
      step: 'Execution',
      pass: false,
      details: err?.message || String(err),
    });
  } finally {
    if (clientA) clientA.close();
    if (clientB) clientB.close();
    if (chromeA) {
      try { chromeA.kill(); } catch {}
    }
    if (chromeB) {
      try { chromeB.kill(); } catch {}
    }
    // Clean up temporary profiles
    try { fs.rmSync(profileDirA, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(profileDirB, { recursive: true, force: true }); } catch {}
  }

  // Summary Report Table
  console.log('\n================================================================');
  console.log('FINAL E2E PAUSE & SYNC VERIFICATION RESULTS');
  console.log('================================================================');
  console.table(testReport);

  const allPassed = testReport.length >= 6 && testReport.every(t => t.pass);
  if (allPassed) {
    console.log('\n🎉 ALL TESTS PASSED! PAUSE & SYNC VERIFIED AUTHORITATIVELY.');
    process.exit(0);
  } else {
    console.error('\n❌ ONE OR MORE TESTS FAILED.');
    process.exit(1);
  }
}

runPauseSyncE2E().catch((err) => {
  console.error('Fatal execution failure:', err);
  process.exit(1);
});
