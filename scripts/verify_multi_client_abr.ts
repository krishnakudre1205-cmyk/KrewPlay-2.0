import { spawn } from 'child_process';
import http from 'http';
import WebSocket from 'ws';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { io } from 'socket.io-client';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SERVER_URL = 'http://localhost:5000';
const FRONTEND_URL = 'http://localhost:5173';
const MOVIE_ID = 'mov_real_abr_test';
const MANIFEST_URL = 'http://localhost:5000/storage/mov_real_abr_test/manifest.mpd';
const HOST_PORT = 9222;
const WATCHER_PORT = 9223;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fetchJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

class CdpClient {
  public ws: WebSocket;
  private id = 1;
  public segmentRequests: any[] = [];

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
    this.ws.on('message', (data: WebSocket.Data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.method === 'Network.requestWillBeSent') {
          const url: string = msg.params?.request?.url || '';
          if (url.includes('.m4s')) {
            let res = 'unknown';
            const m = url.match(/chunk-([0-9]+)-/);
            if (m) {
              const repId = m[1];
              if (repId === '0') res = '360p';
              else if (repId === '1') res = '480p';
              else if (repId === '2') res = '720p';
              else if (repId === '3') res = '1080p';
              else if (repId === '4') res = 'Audio';
            }
            this.segmentRequests.push({ timestamp: Date.now(), url, resolution: res });
          }
        }
      } catch {}
    });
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

  public close() {
    try { this.ws.close(); } catch {}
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
        await client.send('Network.enable');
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

async function main() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — MULTI-CLIENT AUTO ABR & SYNC INTEGRATION TEST');
  console.log('Movie ID: mov_real_abr_test');
  console.log('Host: Unthrottled (Fast) vs Watcher: Throttled to 350 kbps (Slow)');
  console.log('================================================================\n');

  const movieMeta = {
    movieId: MOVIE_ID,
    movieName: 'Real ABR Test Movie (Multi-Rendition 360p-1080p)',
    sourceType: 'upload',
    manifestUrl: MANIFEST_URL,
    videoUrl: MANIFEST_URL,
    audioTracks: [{ id: '4', label: 'Hindi', language: 'hin', default: true }],
    subtitles: [],
  };

  const setupSocket = io(SERVER_URL, { transports: ['websocket', 'polling'] });
  let roomCode = '';
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Room creation timeout')), 10000);
    setupSocket.on('connect', () => {
      setupSocket.emit('room:create', {
        userId: 'usr_abr_multi_host',
        username: 'MultiHost',
        movieMeta,
      });
    });
    setupSocket.on('room:create_success', (data: any) => {
      clearTimeout(timeout);
      roomCode = data.code;
      console.log(`✓ Room created successfully: ${roomCode}`);
      setupSocket.disconnect();
      resolve();
    });
  });

  const profileHost = path.join(os.tmpdir(), 'chrome_host_' + Date.now());
  const profileWatcher = path.join(os.tmpdir(), 'chrome_watcher_' + Date.now());
  fs.mkdirSync(profileHost, { recursive: true });
  fs.mkdirSync(profileWatcher, { recursive: true });

  const targetUrl = `${FRONTEND_URL}/room/${roomCode}`;

  console.log('[Step 1] Launching Host Chrome on port ' + HOST_PORT);
  const hostProc = spawn(CHROME_PATH, [
    `--remote-debugging-port=${HOST_PORT}`,
    `--user-data-dir=${profileHost}`,
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--window-size=1200,800',
    'about:blank',
  ]);

  let hostCdp: CdpClient | null = null;
  let watcherCdp: CdpClient | null = null;
  let watcherProc: any = null;

  try {
    hostCdp = await waitForCdp(HOST_PORT);
    console.log('✓ Host CDP connected');

    console.log('Bootstrapping Host session...');
    await hostCdp.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(2000);
    await hostCdp.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_abr_multi_host', username: 'MultiHost', isGuest: false }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_abr_multi_host', username: 'MultiHost', isGuest: false }));
      localStorage.setItem('room_movie_${roomCode}', '${JSON.stringify(movieMeta).replace(/'/g, "\\'")}');
    `);
    await navigateAndWait(hostCdp, targetUrl);
    await sleep(3000);

    console.log('[Step 2] Launching Watcher Chrome on port ' + WATCHER_PORT);
    watcherProc = spawn(CHROME_PATH, [
      `--remote-debugging-port=${WATCHER_PORT}`,
      `--user-data-dir=${profileWatcher}`,
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--window-size=1200,800',
      'about:blank',
    ]);

    watcherCdp = await waitForCdp(WATCHER_PORT);
    console.log('✓ Watcher CDP connected');

    console.log('Bootstrapping Watcher session...');
    await watcherCdp.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(2000);
    await watcherCdp.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_abr_multi_watcher', username: 'MultiWatcher', isGuest: true }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_abr_multi_watcher', username: 'MultiWatcher', isGuest: true }));
      localStorage.setItem('room_movie_${roomCode}', '${JSON.stringify(movieMeta).replace(/'/g, "\\'")}');
    `);
    await navigateAndWait(watcherCdp, targetUrl);
    await sleep(3500);

    // Wait for both players to initialize
    console.log('\nWaiting for both players to initialize MSE representations...');
    for (let i = 1; i <= 25; i++) {
      const hInfo = await hostCdp.eval(`(() => ({
        href: window.location.href,
        hasVideo: !!document.querySelector('video'),
        hasAdapter: !!window.__dashAdapter,
        isMseActive: window.__dashAdapter ? window.__dashAdapter.getIsMseActive() : false,
        repCount: window.__dashAdapter?.player?.getBitrateInfoListFor('video')?.length || 0,
      }))()`).catch((e) => ({ error: e.message }));

      const wInfo = await watcherCdp.eval(`(() => ({
        href: window.location.href,
        hasVideo: !!document.querySelector('video'),
        hasAdapter: !!window.__dashAdapter,
        isMseActive: window.__dashAdapter ? window.__dashAdapter.getIsMseActive() : false,
        repCount: window.__dashAdapter?.player?.getBitrateInfoListFor('video')?.length || 0,
      }))()`).catch((e) => ({ error: e.message }));

      console.log(`  [Poll ${i}s]: Host = ${JSON.stringify(hInfo)}, Watcher = ${JSON.stringify(wInfo)}`);
      if (hInfo.repCount > 0 && wInfo.repCount > 0) {
        console.log(`✓ Both players ready at poll ${i}s!`);
        break;
      }
      await sleep(1000);
    }

    // Apply Network Throttling ONLY to Watcher (350 kbps)
    console.log('\nApplying 350 kbps network throttling ONLY to Watcher...');
    await watcherCdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: (350 * 1024) / 8, // 350 kbps
      uploadThroughput: (200 * 1024) / 8,
    });
    console.log('✓ Watcher throttled to 350 kbps; Host remains unthrottled');

    // Start authoritative playback on Host
    console.log('\nHost triggering authoritative room playback...');
    await hostCdp.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v && v.paused) v.play();
        if (typeof window.__handleTogglePlay === 'function') window.__handleTogglePlay();
        if (window.__syncEngine) window.__syncEngine.sendHostCommand('play', 0);
      })()
    `);

    // Monitor for 24 seconds (12 samples)
    console.log('\nMonitoring dual-client playback, independent ABR, and sync drift:');
    let samplesCount = 0;
    let totalDrift = 0;
    let maxDrift = 0;

    for (let sec = 1; sec <= 12; sec++) {
      await sleep(2000);
      const hostState = await hostCdp.eval(`
        (() => {
          const v = document.querySelector('video');
          const p = window.__dashAdapter?.player;
          const abr = window.__dashAdapter?.abrController;
          return {
            time: v ? v.currentTime.toFixed(2) : '0',
            paused: v ? v.paused : true,
            quality: p ? p.getQualityFor('video') : -1,
            estBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0)
          };
        })()
      `).catch(() => null);

      const watcherState = await watcherCdp.eval(`
        (() => {
          const v = document.querySelector('video');
          const p = window.__dashAdapter?.player;
          const abr = window.__dashAdapter?.abrController;
          return {
            time: v ? v.currentTime.toFixed(2) : '0',
            paused: v ? v.paused : true,
            quality: p ? p.getQualityFor('video') : -1,
            estBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0)
          };
        })()
      `).catch(() => null);

      if (hostState && watcherState) {
        const drift = Math.abs(parseFloat(hostState.time) - parseFloat(watcherState.time));
        samplesCount++;
        totalDrift += drift;
        if (drift > maxDrift) maxDrift = drift;
        console.log(`  [+${sec * 2}s] Host (Unthrottled): Q=${hostState.quality}, T=${hostState.time}s, Est=${hostState.estBps} bps | Watcher (350k): Q=${watcherState.quality}, T=${watcherState.time}s, Est=${watcherState.estBps} bps | Drift: ${drift.toFixed(3)}s`);
      }
    }

    const avgDrift = samplesCount > 0 ? (totalDrift / samplesCount).toFixed(3) : '0';
    console.log(`\nSynchronization Summary: Samples = ${samplesCount}, Average Drift = ${avgDrift}s, Max Drift = ${maxDrift.toFixed(3)}s`);

    console.log('\n================================================================');
    console.log('=== MULTI-CLIENT AUTO ABR VERIFICATION COMPLETE ===');
    console.log('================================================================');
  } finally {
    if (hostCdp) hostCdp.close();
    if (watcherCdp) watcherCdp.close();
    setupSocket.disconnect();
    hostProc.kill();
    watcherProc.kill();
  }
}

main().catch((err) => {
  console.error('[MULTI-CLIENT SUITE ERROR]:', err);
});
