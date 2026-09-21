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
const MOVIE_ID = 'mov_real_abr_test';
const MANIFEST_URL = 'http://localhost:5000/storage/mov_real_abr_test/manifest.mpd';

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

interface SegmentRequest {
  timestamp: number;
  url: string;
  repId: string;
  resolution: string;
}

class CdpClient {
  public ws: WebSocket;
  private id = 1;
  private pending = new Map<number, { resolve: (val: any) => void; reject: (err: any) => void }>();
  public segmentRequests: SegmentRequest[] = [];
  public consoleLogs: string[] = [];

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);

    this.ws.on('message', (data: WebSocket.Data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          if (msg.error) {
            reject(new Error(msg.error.message || 'CDP Error'));
          } else {
            resolve(msg.result);
          }
          return;
        }

        if (msg.method === 'Network.requestWillBeSent') {
          const url: string = msg.params?.request?.url || '';
          if (url.includes('.m4s')) {
            let repId = 'unknown';
            let res = 'unknown';
            const m = url.match(/chunk-([0-9]+)-/);
            if (m) {
              repId = m[1];
              if (repId === '0') res = '360p';
              else if (repId === '1') res = '480p';
              else if (repId === '2') res = '720p';
              else if (repId === '3') res = '1080p';
              else if (repId === '4') res = 'Audio';
            }
            this.segmentRequests.push({
              timestamp: Date.now(),
              url: url.split('?')[0],
              repId,
              resolution: res,
            });
          }
        }

        if (msg.method === 'Runtime.consoleAPICalled') {
          const text = msg.params.args?.map((a: any) => a.value || a.description).join(' ') || '';
          this.consoleLogs.push(text);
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
      this.pending.set(curId, { resolve, reject });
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
    try {
      this.ws.close();
    } catch {}
  }
}

async function waitForCdp(port: number, timeoutMs = 25000): Promise<CdpClient> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const targets = await fetchJson(`http://127.0.0.1:${port}/json`);
      const page = targets.find((t: any) => t.type === 'page' && t.url.includes('room'));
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

async function runExistingAbrMeasurement() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — MEASURING EXISTING AUTO ABR IMPLEMENTATION');
  console.log(`Movie ID: ${MOVIE_ID}`);
  console.log(`Manifest URL: ${MANIFEST_URL}`);
  console.log('================================================================\n');

  // Step 1: Create room
  console.log('[Phase 1] Creating watch room on backend with multi-representation movie...');
  let roomCode = '';
  const setupSocket = io(SERVER_URL, { transports: ['websocket', 'polling'] });
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Room creation timeout')), 10000);
    setupSocket.on('connect', () => {
      setupSocket.emit('room:create', {
        userId: 'usr_abr_host',
        username: 'AbrHost',
        movieMeta: {
          movieId: MOVIE_ID,
          movieName: 'Real ABR Test Movie (Multi-Rendition 360p-1080p)',
          sourceType: 'upload',
          manifestUrl: MANIFEST_URL,
          videoUrl: MANIFEST_URL,
          audioTracks: [{ id: '4', label: 'Hindi', language: 'hin', default: true }],
          subtitles: [],
        },
      });
    });
    setupSocket.on('room:create_success', (data: any) => {
      clearTimeout(timeout);
      roomCode = data.code;
      console.log(`✓ Room created successfully: ${roomCode}`);
      resolve();
    });
  });

  const profileDir = path.join(os.tmpdir(), 'chrome_abr_measure_' + Date.now());
  fs.mkdirSync(profileDir, { recursive: true });

  const targetUrl = `${FRONTEND_URL}/room/${roomCode}`;
  console.log('\n[Phase 2] Launching Chrome with CDP pointing to:', targetUrl);
  const chromeProcess = spawn(CHROME_PATH, [
    '--remote-debugging-port=9225',
    `--user-data-dir=${profileDir}`,
    '--headless=new',
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    targetUrl,
  ]);

  let client: CdpClient | null = null;
  try {
    client = await waitForCdp(9225);
    console.log('✓ CDP Client connected and Network/Runtime enabled');

    // Wait for player to be ready
    console.log('\n[Phase 3] Waiting for MSE player initialization and multi-rendition detection...');
    let playerReady = false;
    for (let i = 0; i < 25; i++) {
      await sleep(1000);
      try {
        const state = await client.eval(`
          (() => {
            const v = document.querySelector('video');
            const adapter = window.__dashAdapter;
            const p = adapter?.player;
            const bitrates = p ? p.getBitrateInfoListFor('video') : null;
            return {
              href: window.location.href,
              title: document.title,
              text: document.body?.innerText?.slice(0, 80),
              hasVideo: !!v,
              hasAdapter: !!adapter,
              isMseActive: adapter ? adapter.getIsMseActive() : false,
              bitratesCount: bitrates ? bitrates.length : 0,
              bitrates: bitrates ? bitrates.map(b => ({ idx: b.qualityIndex, w: b.width, h: b.height, br: b.bitrate })) : null,
              videoWidth: v ? v.videoWidth : 0,
              videoHeight: v ? v.videoHeight : 0,
              readyState: v ? v.readyState : 0,
              currentQuality: p ? p.getQualityFor('video') : -1,
              autoSwitch: p ? p.getSettings()?.streaming?.abr?.autoSwitchBitrate : null
            };
          })()
        `);
        console.log(`  [Poll ${i + 1}s]:`, JSON.stringify(state));
        if (state.isMseActive && state.bitratesCount > 0) {
          console.log('✓ MSE Player initialized with representations:');
          for (const b of state.bitrates) {
            console.log(`   Rep Index ${b.idx}: ${b.w}x${b.h} @ ${(b.br / 1000).toFixed(0)} kbps`);
          }
          console.log(`   dash.js autoSwitchBitrate settings:`, JSON.stringify(state.autoSwitch));
          console.log(`   Initial quality index selected:`, state.currentQuality);
          playerReady = true;
          break;
        }
      } catch (err: any) {
        console.log(`  [Poll ${i + 1}s Error]:`, err.message);
      }
    }

    if (!playerReady) {
      throw new Error('Player failed to initialize within 20 seconds');
    }

    // Phase 4: TEST A - Fast Connection (Unthrottled)
    console.log('\n================================================================');
    console.log('[TEST A] Unthrottled / Fast Network Playback (10 seconds)...');
    console.log('================================================================');
    await client.eval(`document.querySelector('video').play()`);
    
    for (let sec = 1; sec <= 5; sec++) {
      await sleep(2000);
      const metrics = await client.eval(`
        (() => {
          const v = document.querySelector('video');
          const adapter = window.__dashAdapter;
          const p = adapter?.player;
          const abr = adapter?.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            currentTime: v ? v.currentTime.toFixed(2) : '0',
            paused: v ? v.paused : true,
            qualityIndex: p ? p.getQualityFor('video') : -1,
            buffer: buf.toFixed(2),
            estimatedBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()
      `);
      console.log(`  [TEST A +${sec * 2}s]: Quality Index: ${metrics.qualityIndex}, Time: ${metrics.currentTime}s, Buffer: ${metrics.buffer}s, EstBps: ${metrics.estimatedBps}, Samples: ${metrics.samples}`);
    }

    // Phase 5: TEST B - Slow Network (Throttle to 750 kbps)
    console.log('\n================================================================');
    console.log('[TEST B] Throttling network to 750 kbps (Slow connection, 16 seconds)...');
    console.log('================================================================');
    await client.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 120,
      downloadThroughput: (750 * 1024) / 8, // 750 kbps
      uploadThroughput: (500 * 1024) / 8,
    });

    for (let sec = 1; sec <= 8; sec++) {
      await sleep(2000);
      const metrics = await client.eval(`
        (() => {
          const v = document.querySelector('video');
          const adapter = window.__dashAdapter;
          const p = adapter?.player;
          const abr = adapter?.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            currentTime: v ? v.currentTime.toFixed(2) : '0',
            qualityIndex: p ? p.getQualityFor('video') : -1,
            buffer: buf.toFixed(2),
            estimatedBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()
      `);
      console.log(`  [TEST B +${sec * 2}s]: Quality Index: ${metrics.qualityIndex}, Time: ${metrics.currentTime}s, Buffer: ${metrics.buffer}s, EstBps: ${metrics.estimatedBps}, Samples: ${metrics.samples}`);
    }

    // Phase 6: TEST C - Very Slow Network (Throttle to 350 kbps)
    console.log('\n================================================================');
    console.log('[TEST C] Throttling network to 350 kbps (Very slow connection, 12 seconds)...');
    console.log('================================================================');
    await client.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 200,
      downloadThroughput: (350 * 1024) / 8, // 350 kbps
      uploadThroughput: (200 * 1024) / 8,
    });

    for (let sec = 1; sec <= 6; sec++) {
      await sleep(2000);
      const metrics = await client.eval(`
        (() => {
          const v = document.querySelector('video');
          const adapter = window.__dashAdapter;
          const p = adapter?.player;
          const abr = adapter?.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            currentTime: v ? v.currentTime.toFixed(2) : '0',
            qualityIndex: p ? p.getQualityFor('video') : -1,
            buffer: buf.toFixed(2),
            estimatedBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()
      `);
      console.log(`  [TEST C +${sec * 2}s]: Quality Index: ${metrics.qualityIndex}, Time: ${metrics.currentTime}s, Buffer: ${metrics.buffer}s, EstBps: ${metrics.estimatedBps}, Samples: ${metrics.samples}`);
    }

    // Phase 7: TEST D - Restore Fast Network (Unthrottled)
    console.log('\n================================================================');
    console.log('[TEST D] Restoring Fast Network (Unthrottled, 14 seconds)...');
    console.log('================================================================');
    await client.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });

    for (let sec = 1; sec <= 7; sec++) {
      await sleep(2000);
      const metrics = await client.eval(`
        (() => {
          const v = document.querySelector('video');
          const adapter = window.__dashAdapter;
          const p = adapter?.player;
          const abr = adapter?.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            currentTime: v ? v.currentTime.toFixed(2) : '0',
            qualityIndex: p ? p.getQualityFor('video') : -1,
            buffer: buf.toFixed(2),
            estimatedBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()
      `);
      console.log(`  [TEST D +${sec * 2}s]: Quality Index: ${metrics.qualityIndex}, Time: ${metrics.currentTime}s, Buffer: ${metrics.buffer}s, EstBps: ${metrics.estimatedBps}, Samples: ${metrics.samples}`);
    }

    // Phase 8: Analysis of Network Segment Requests
    console.log('\n================================================================');
    console.log('=== NETWORK SEGMENT REQUESTS CAPTURED ===');
    console.log('================================================================');
    console.log(`Total .m4s segment requests: ${client.segmentRequests.length}`);
    const segmentCounts: Record<string, number> = {};
    for (const req of client.segmentRequests) {
      segmentCounts[req.resolution] = (segmentCounts[req.resolution] || 0) + 1;
    }
    console.log('Breakdown by representation:', segmentCounts);
    console.log('\nSegment request chronological timeline (first 15 and last 10):');
    const displayList = client.segmentRequests.length <= 25 
      ? client.segmentRequests 
      : [...client.segmentRequests.slice(0, 15), ...client.segmentRequests.slice(-10)];
    for (const req of displayList) {
      console.log(`  ${new Date(req.timestamp).toISOString().slice(14, 23)} | Rep ${req.repId} (${req.resolution}) | ${path.basename(req.url)}`);
    }

    console.log('\n=== BASELINE MEASUREMENT COMPLETE ===');
  } finally {
    if (client) client.close();
    setupSocket.disconnect();
    chromeProcess.kill();
  }
}

runExistingAbrMeasurement().catch((err) => {
  console.error('[Baseline Error]:', err);
});
