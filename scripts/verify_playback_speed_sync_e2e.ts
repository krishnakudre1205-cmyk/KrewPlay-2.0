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
        return;
      }
    } catch {}
  }
}

async function runPlaybackSpeedSyncE2E() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — PLAYBACK SPEED DUAL-BROWSER E2E VERIFICATION GATE');
  console.log('Host (Chrome 9222) vs Incognito Watcher (Chrome 9223)');
  console.log(`Movie: Padmaavat DASH/MSE (${MOVIE_ID})`);
  console.log('================================================================\n');

  const screenshotsDir = path.resolve('C:/Users/Krishna/.gemini/antigravity-ide/brain/5bab205f-12dd-4da4-9cf2-2080e9dc0ad0/screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const profileDirA = path.join(os.tmpdir(), 'chrome_speed_host_' + Date.now());
  const profileDirB = path.join(os.tmpdir(), 'chrome_speed_watch_' + Date.now());
  fs.mkdirSync(profileDirA, { recursive: true });
  fs.mkdirSync(profileDirB, { recursive: true });

  let chromeA: ChildProcess | null = null;
  let chromeB: ChildProcess | null = null;
  let clientA: CdpClient | null = null;
  let clientB: CdpClient | null = null;

  const testReport: Array<{ step: string; pass: boolean; details: string }> = [];

  try {
    // 1. Create Room via Socket
    console.log('[Step 1] Creating Room on server with Padmaavat DASH stream...');
    let roomCode = '';
    const setupSocket = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Room creation timeout')), 10000);
      setupSocket.on('connect', () => {
        setupSocket.emit('room:create', {
          userId: 'usr_host_speed_test',
          username: 'HostUser',
          movieMeta: {
            movieId: MOVIE_ID,
            movieName: 'Padmaavat',
            sourceType: 'upload',
            manifestUrl: MANIFEST_URL,
            videoUrl: PADMAAVAT_VIDEO_URL,
            audioTracks: [{ id: '1', label: 'HINDI', language: 'hin', default: true }],
            subtitles: [],
          },
        });
      });
      setupSocket.on('room:create_success', (data: any) => {
        clearTimeout(timeout);
        roomCode = data.code;
        console.log(`✓ Room created: ${roomCode}`);
        setupSocket.disconnect();
        resolve();
      });
    });

    // 2. Launch Host Browser A on port 9222
    console.log('\n[Step 2] Launching Host Browser A on port 9222...');
    chromeA = spawn(CHROME_PATH, [
      '--remote-debugging-port=9222',
      `--user-data-dir=${profileDirA}`,
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1200,900',
      'about:blank',
    ]);
    clientA = await waitForCdp(9222);

    const movieMetaJson = JSON.stringify({
      movieId: MOVIE_ID,
      movieName: 'Padmaavat',
      sourceType: 'upload',
      manifestUrl: MANIFEST_URL,
      videoUrl: PADMAAVAT_VIDEO_URL,
      audioTracks: [{ id: '1', label: 'HINDI', language: 'hin', default: true }],
      subtitles: [],
    });

    await clientA.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);
    await clientA.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_host_speed_test', username: 'HostUser' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_host_speed_test', username: 'HostUser' }));
      localStorage.setItem('room_movie_${roomCode}', '${movieMetaJson.replace(/'/g, "\\'")}');
    `);

    console.log(`Navigating Host to ${FRONTEND_URL}/room/${roomCode}...`);
    await navigateAndWait(clientA, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(2000);

    // Wait for Host video to attach and load manifest
    console.log('Waiting for Host video to attach and initialize DASH...');
    let hostReady = false;
    for (let i = 0; i < 30; i++) {
      const info: any = await clientA.eval(`(() => {
        const v = document.querySelector('video');
        return {
          hasVideo: !!v,
          duration: v?.duration || 0,
          readyState: v?.readyState || 0,
          currentTime: v?.currentTime || 0,
        };
      })()`);
      if (info.hasVideo && info.readyState >= 1 && info.duration > 50) {
        console.log(`✓ Host Video ready: duration=${info.duration.toFixed(1)}s, readyState=${info.readyState}`);
        hostReady = true;
        break;
      }
      await sleep(1000);
    }
    if (!hostReady) console.warn('Warning: Host video readyState was not >= 1 before timeout, continuing...');

    // 3. Launch Watcher Browser B on port 9223 (Incognito profile)
    console.log('\n[Step 3] Launching Watcher Browser B (Incognito) on port 9223...');
    chromeB = spawn(CHROME_PATH, [
      '--remote-debugging-port=9223',
      `--user-data-dir=${profileDirB}`,
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1200,900',
      'about:blank',
    ]);
    clientB = await waitForCdp(9223);

    await clientB.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);
    await clientB.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_watcher_speed_test', username: 'WatcherUser' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_watcher_speed_test', username: 'WatcherUser' }));
      localStorage.setItem('room_movie_${roomCode}', '${movieMetaJson.replace(/'/g, "\\'")}');
    `);

    console.log(`Navigating Watcher to ${FRONTEND_URL}/room/${roomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(2000);

    // Wait for Watcher video to attach and load manifest
    console.log('Waiting for Watcher video to attach and initialize DASH...');
    let watcherReady = false;
    for (let i = 0; i < 30; i++) {
      const info: any = await clientB.eval(`(() => {
        const v = document.querySelector('video');
        return {
          hasVideo: !!v,
          duration: v?.duration || 0,
          readyState: v?.readyState || 0,
          currentTime: v?.currentTime || 0,
        };
      })()`);
      if (info.hasVideo && info.readyState >= 1 && info.duration > 50) {
        console.log(`✓ Watcher Video ready: duration=${info.duration.toFixed(1)}s, readyState=${info.readyState}`);
        watcherReady = true;
        break;
      }
      await sleep(1000);
    }
    if (!watcherReady) console.warn('Warning: Watcher video readyState was not >= 1 before timeout, continuing...');

    // Helper to read player metrics
    const getMetrics = async (client: CdpClient) => {
      return client.eval(`(() => {
        const v = document.querySelector('video');
        const speedBtn = document.getElementById('current-playback-speed-label');
        return {
          currentTime: v ? v.currentTime : null,
          playbackRate: v ? v.playbackRate : null,
          paused: v ? v.paused : null,
          uiSpeed: speedBtn ? speedBtn.textContent : null,
          readyState: v ? v.readyState : null,
        };
      })()`);
    };

    // --- PHASE 1: Both at 1x ---
    console.log('\n--- VERIFICATION 1: Both at 1x Default ---');
    // Start playback from Host via play button or handler
    await clientA.eval(`(() => {
      const btn = document.getElementById('play-pause-btn');
      if (btn) btn.click();
      else if (window.__handleTogglePlay) window.__handleTogglePlay();
    })()`);
    await sleep(2500);

    const m1A = await getMetrics(clientA);
    const m1B = await getMetrics(clientB);
    console.log('Host 1x:', m1A);
    console.log('Watcher 1x:', m1B);
    const pass1 = m1A.playbackRate === 1.0 && m1B.playbackRate === 1.0;
    testReport.push({
      step: '1. Both at 1x Default',
      pass: pass1,
      details: `Host rate: ${m1A.playbackRate}, Watcher rate: ${m1B.playbackRate}`,
    });

    // --- PHASE 2: Host opens UI menu and selects 1.5x ---
    console.log('\n--- VERIFICATION 2: Host opens speed dropdown & selects 1.5x ---');
    // Click speed button to open dropdown
    await clientA.eval(`(() => {
      const btn = document.getElementById('playback-speed-btn');
      if (btn) btn.click();
    })()`);
    await sleep(500);

    // Capture screenshot of open dropdown on Host
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_speed_menu_open.png'));

    // Verify dropdown is open in DOM
    const menuOpen = await clientA.eval(`!!document.getElementById('speed-menu-dropdown')`);
    console.log('Host speed menu open in DOM:', menuOpen);

    // Click 1.5x option
    await clientA.eval(`(() => {
      const opt = document.getElementById('speed-opt-1.5');
      if (opt) {
        opt.click();
      } else if (window.__handlePlaybackRateChange) {
        window.__handlePlaybackRateChange(1.5);
      }
    })()`);

    // Poll for watcher convergence
    let m2B: any = null;
    for (let i = 0; i < 12; i++) {
      await sleep(500);
      m2B = await getMetrics(clientB);
      if (Math.abs(m2B.playbackRate - 1.5) < 0.1) break;
    }
    const m2A = await getMetrics(clientA);
    console.log('Host 1.5x:', m2A);
    console.log('Watcher 1.5x converged:', m2B);
    const pass2 = Math.abs(m2A.playbackRate - 1.5) < 0.05 && Math.abs(m2B.playbackRate - 1.5) < 0.1;
    testReport.push({
      step: '2. Host selects 1.5x -> Watcher converges',
      pass: pass2,
      details: `Host rate: ${m2A.playbackRate} (UI: ${m2A.uiSpeed}), Watcher rate: ${m2B.playbackRate} (UI: ${m2B.uiSpeed})`,
    });

    // --- Check Watcher UI: Disabled Options ---
    console.log('\n--- VERIFICATION 2B: Verify Watcher Cannot Change Speed (Host Authority) ---');
    await clientB.eval(`(() => {
      const btn = document.getElementById('playback-speed-btn');
      if (btn) btn.click();
    })()`);
    await sleep(500);
    const watcherOptDisabled = await clientB.eval(`(() => {
      const opt = document.getElementById('speed-opt-2');
      return opt ? (opt as HTMLButtonElement).disabled : false;
    })()`);
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_speed_watcher_menu.png'));
    await clientB.eval(`(() => {
      const btn = document.getElementById('playback-speed-btn');
      if (btn) btn.click(); // close menu
    })()`);
    console.log('Watcher speed options disabled:', watcherOptDisabled);
    testReport.push({
      step: '2B. Watcher speed options disabled (Host-authoritative)',
      pass: watcherOptDisabled === true,
      details: `Watcher speed-opt-2 disabled=${watcherOptDisabled}`,
    });

    // --- PHASE 3: Verify currentTime continues advancing ---
    console.log('\n--- VERIFICATION 3: Verify advancing currentTime ---');
    await sleep(2000);
    const m3A = await getMetrics(clientA);
    const m3B = await getMetrics(clientB);
    console.log(`Host advancing: ${m2A.currentTime} -> ${m3A.currentTime}`);
    console.log(`Watcher advancing: ${m2B.currentTime} -> ${m3B.currentTime}`);
    const pass3 = m3A.currentTime > m2A.currentTime && m3B.currentTime > m2B.currentTime;
    testReport.push({
      step: '3. Advancing currentTime at 1.5x',
      pass: pass3,
      details: `Host delta: ${(m3A.currentTime - m2A.currentTime).toFixed(2)}s, Watcher delta: ${(m3B.currentTime - m2B.currentTime).toFixed(2)}s`,
    });

    // --- PHASE 4: Host selects 2x ---
    console.log('\n--- VERIFICATION 4: Host selects 2x ---');
    await clientA.eval(`(() => {
      if (window.__handlePlaybackRateChange) window.__handlePlaybackRateChange(2.0);
    })()`);

    let m4B: any = null;
    for (let i = 0; i < 10; i++) {
      await sleep(500);
      m4B = await getMetrics(clientB);
      if (Math.abs(m4B.playbackRate - 2.0) < 0.1) break;
    }
    const m4A = await getMetrics(clientA);
    console.log('Host 2x:', m4A);
    console.log('Watcher 2x:', m4B);
    const pass4 = Math.abs(m4A.playbackRate - 2.0) < 0.05 && Math.abs(m4B.playbackRate - 2.0) < 0.1;
    testReport.push({
      step: '4. Host selects 2x -> Watcher converges to 2x',
      pass: pass4,
      details: `Host rate: ${m4A.playbackRate}, Watcher rate: ${m4B.playbackRate}`,
    });

    // --- PHASE 5: Host pauses & changes speed to 0.5x while paused ---
    console.log('\n--- VERIFICATION 5: Pause and change speed to 0.5x while paused ---');
    await clientA.eval(`(() => {
      if (window.__handleTogglePlay) window.__handleTogglePlay();
    })()`);
    await sleep(1500);

    // Host selects 0.5x while paused
    await clientA.eval(`(() => {
      if (window.__handlePlaybackRateChange) window.__handlePlaybackRateChange(0.5);
    })()`);
    await sleep(1500);

    const m5A = await getMetrics(clientA);
    const m5B = await getMetrics(clientB);
    console.log('Host paused at 0.5x:', m5A);
    console.log('Watcher paused at 0.5x:', m5B);
    const pass5 = m5A.paused && m5B.paused && Math.abs(m5A.playbackRate - 0.5) < 0.05 && Math.abs(m5B.playbackRate - 0.5) < 0.05;
    testReport.push({
      step: '5. Speed change to 0.5x while paused (both remain paused)',
      pass: pass5,
      details: `Host paused: ${m5A.paused} (rate ${m5A.playbackRate}), Watcher paused: ${m5B.paused} (rate ${m5B.playbackRate})`,
    });

    // --- PHASE 6: Host resumes playback at 0.5x ---
    console.log('\n--- VERIFICATION 6: Host resumes at 0.5x ---');
    await clientA.eval(`(() => {
      if (window.__handleTogglePlay) window.__handleTogglePlay();
    })()`);
    await sleep(2000);

    const m6A = await getMetrics(clientA);
    const m6B = await getMetrics(clientB);
    console.log('Host playing at 0.5x:', m6A);
    console.log('Watcher playing at 0.5x:', m6B);
    const pass6 = !m6A.paused && !m6B.paused && Math.abs(m6A.playbackRate - 0.5) < 0.1 && Math.abs(m6B.playbackRate - 0.5) < 0.1;
    testReport.push({
      step: '6. Host resumes at 0.5x -> Both play at 0.5x',
      pass: pass6,
      details: `Host: paused=${m6A.paused}, rate=${m6A.playbackRate}; Watcher: paused=${m6B.paused}, rate=${m6B.playbackRate}`,
    });

    // --- PHASE 7: Host seeks while at 0.5x ---
    console.log('\n--- VERIFICATION 7: Host seeks to 45s while at 0.5x ---');
    await clientA.eval(`(() => {
      if (window.__executeHostSeek) window.__executeHostSeek(45.0);
    })()`);
    await sleep(2500);

    const m7A = await getMetrics(clientA);
    const m7B = await getMetrics(clientB);
    const driftSec = Math.abs(m7A.currentTime - m7B.currentTime);
    console.log(`Host seeked pos: ${m7A.currentTime}, Watcher pos: ${m7B.currentTime}, Drift: ${driftSec.toFixed(3)}s`);
    const pass7 = Math.abs(m7A.currentTime - 45.0) < 5.0 && driftSec < 1.0;
    testReport.push({
      step: '7. Host seeks while at 0.5x -> Position converges',
      pass: pass7,
      details: `Host pos: ${m7A.currentTime.toFixed(2)}s, Watcher pos: ${m7B.currentTime.toFixed(2)}s (diff: ${driftSec.toFixed(3)}s)`,
    });

    // --- PHASE 8: Host changes back to 1x ---
    console.log('\n--- VERIFICATION 8: Host restores 1x ---');
    await clientA.eval(`(() => {
      if (window.__handlePlaybackRateChange) window.__handlePlaybackRateChange(1.0);
    })()`);
    await sleep(2000);

    const m8A = await getMetrics(clientA);
    const m8B = await getMetrics(clientB);
    console.log('Host restored 1x:', m8A);
    console.log('Watcher restored 1x:', m8B);
    const pass8 = Math.abs(m8A.playbackRate - 1.0) < 0.05 && Math.abs(m8B.playbackRate - 1.0) < 0.1;
    testReport.push({
      step: '8. Host restores 1x -> Both converge to 1x',
      pass: pass8,
      details: `Host rate: ${m8A.playbackRate}, Watcher rate: ${m8B.playbackRate}`,
    });

    // Capture screenshots
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_speed_host_final.png'));
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_speed_watcher_final.png'));

    console.log('\n================================================================');
    console.log('PLAYBACK SPEED DUAL-BROWSER E2E TEST REPORT');
    console.log('================================================================');
    let allPassed = true;
    for (const r of testReport) {
      console.log(`[${r.pass ? 'PASS' : 'FAIL'}] ${r.step} -> ${r.details}`);
      if (!r.pass) allPassed = false;
    }
    console.log('================================================================');

    if (!allPassed) {
      process.exit(1);
    } else {
      console.log('✓ ALL DUAL-BROWSER PLAYBACK SPEED SYNC GATES PASSED!\n');
    }
  } catch (err) {
    console.error('Test run failed with error:', err);
    process.exit(1);
  } finally {
    clientA?.close();
    clientB?.close();
    chromeA?.kill();
    chromeB?.kill();
    try { fs.rmSync(profileDirA, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(profileDirB, { recursive: true, force: true }); } catch {}
  }
}

runPlaybackSpeedSyncE2E();
