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
const CDP_PORT = 9225;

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

interface SegmentRequest {
  timestamp: number;
  url: string;
  repId: string;
  resolution: string;
}

class RobustCdp {
  public ws: WebSocket;
  private id = 1;
  public segmentRequests: SegmentRequest[] = [];
  public browserLogs: string[] = [];

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);

    this.ws.on('message', (data: WebSocket.Data) => {
      try {
        const msg = JSON.parse(data.toString());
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
          const text = msg.params?.args?.map((a: any) => a.value ?? a.description ?? '').join(' ') || '';
          if (text.includes('[PLAYBACK]') || text.includes('[Dash') || text.includes('[Abr') || text.includes('Error')) {
            this.browserLogs.push(text);
          }
        }
      } catch (err: any) {}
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

async function navigateAndWait(cdp: RobustCdp, url: string, timeoutMs = 25000): Promise<void> {
  await cdp.send('Page.navigate', { url });
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await sleep(500);
    try {
      const ready = await cdp.eval('document.readyState === "complete" && window.location.href.includes("/room/")');
      if (ready) return;
    } catch {}
  }
}

async function main() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — REAL AUTO ABR VERIFICATION TEST (AFTER FIXES)');
  console.log(`Movie ID: ${MOVIE_ID}`);
  console.log(`Manifest URL: ${MANIFEST_URL}`);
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
        userId: 'usr_abr_host',
        username: 'AbrHost',
        movieMeta,
      });
    });
    setupSocket.on('room:create_success', (data: any) => {
      clearTimeout(timeout);
      roomCode = data.code;
      console.log(`✓ Room created successfully: ${roomCode}`);
      resolve();
    });
  });

  const profileDir = path.join(os.tmpdir(), 'chrome_abr_suite_' + Date.now());
  fs.mkdirSync(profileDir, { recursive: true });

  const targetUrl = `${FRONTEND_URL}/room/${roomCode}`;
  console.log(`[Step 2] Launching Chrome with CDP on port ${CDP_PORT}...`);
  const chromeProcess = spawn(CHROME_PATH, [
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${profileDir}`,
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--window-size=1280,800',
    'about:blank',
  ]);

  let cdp: RobustCdp | null = null;

  try {
    let wsUrl = '';
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      try {
        const targets = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json`);
        const page = targets.find((t: any) => t.type === 'page');
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {}
    }

    if (!wsUrl) throw new Error('Failed to find Chrome page target');
    cdp = new RobustCdp(wsUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    console.log('✓ CDP Client connected, Network/Page/Runtime enabled');

    console.log('Navigating to frontend origin to initialize localStorage...');
    await cdp.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(2000);

    console.log('Setting localStorage for room session...');
    await cdp.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_abr_host', username: 'AbrHost', isGuest: false }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_abr_host', username: 'AbrHost', isGuest: false }));
      localStorage.setItem('room_movie_${roomCode}', '${JSON.stringify(movieMeta).replace(/'/g, "\\'")}');
    `);

    console.log(`[Host] Navigating to room URL: ${targetUrl}...`);
    await navigateAndWait(cdp, targetUrl);
    await sleep(3500);

    // Step 3: Wait for MSE Player and Multi-Renditions
    console.log('\n[Step 3] Waiting for MSE player initialization and bitrate detection...');
    let playerInfo: any = null;
    for (let poll = 1; poll <= 30; poll++) {
      await sleep(1000);
      try {
        const info = await cdp.eval(`
          (() => {
            const v = document.querySelector('video');
            const adapter = window.__dashAdapter;
            const p = adapter?.player;
            const bitrates = p ? p.getBitrateInfoListFor('video') : null;
            return {
              href: window.location.href,
              title: document.title,
              hasVideo: !!v,
              hasAdapter: !!adapter,
              isMseActive: adapter ? adapter.getIsMseActive() : false,
              bitrates: bitrates ? bitrates.map(b => ({ idx: b.qualityIndex, w: b.width, h: b.height, br: b.bitrate })) : null,
              readyState: v ? v.readyState : 0,
              currentQuality: p ? p.getQualityFor('video') : -1,
              autoSwitchSettings: p ? p.getSettings()?.streaming?.abr?.autoSwitchBitrate : null
            };
          })()
        `);
        console.log(`  [Poll ${poll}s]:`, JSON.stringify(info));
        if (info.isMseActive && info.bitrates && info.bitrates.length > 0) {
          playerInfo = info;
          console.log(`✓ MSE Player active! Detected ${info.bitrates.length} video representations:`);
          for (const b of info.bitrates) {
            console.log(`   Representation Index ${b.idx}: ${b.w}x${b.h} @ ${(b.br / 1000).toFixed(0)} kbps`);
          }
          console.log(`   Initial quality index selected:`, info.currentQuality);
          console.log(`   dash.js autoSwitchBitrate:`, JSON.stringify(info.autoSwitchSettings));
          break;
        }
      } catch (e: any) {
        console.log(`  [Poll ${poll}s Error]:`, e.message);
      }
    }

    if (!playerInfo) {
      throw new Error('MSE Player with representations failed to initialize within 25 seconds');
    }

    // Start playback through authoritative room controller
    console.log('\nStarting authoritative room playback...');
    await cdp.eval(`
      (() => {
        if (typeof window.__handleTogglePlay === 'function') {
          window.__handleTogglePlay();
        } else {
          document.querySelector('video').play();
        }
      })()
    `);

    // TEST A: Fast / Unthrottled Playback
    console.log('\n================================================================');
    console.log('[TEST A] Fast Connection (Unthrottled Playback, 12 seconds)...');
    console.log('================================================================');
    for (let sec = 1; sec <= 6; sec++) {
      await sleep(2000);
      const m = await cdp.eval(`
        (() => {
          const v = document.querySelector('video');
          const p = window.__dashAdapter?.player;
          const abr = window.__dashAdapter?.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            time: v ? v.currentTime.toFixed(2) : '0',
            paused: v ? v.paused : true,
            qualityIndex: p ? p.getQualityFor('video') : -1,
            buffer: buf.toFixed(2),
            estBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()
      `);
      console.log(`  [TEST A +${sec * 2}s]: Quality: ${m.qualityIndex}, Time: ${m.time}s, Buffer: ${m.buffer}s, EstBps: ${m.estBps}, Samples: ${m.samples}`);
    }

    // TEST B: Slow Network (Throttle to 750 kbps)
    console.log('\n================================================================');
    console.log('[TEST B] Throttling Network to 750 kbps (Slow Connection, 16 seconds)...');
    console.log('================================================================');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 120,
      downloadThroughput: (750 * 1024) / 8, // 750 kbps
      uploadThroughput: (500 * 1024) / 8,
    });

    for (let sec = 1; sec <= 8; sec++) {
      await sleep(2000);
      const m = await cdp.eval(`
        (() => {
          const v = document.querySelector('video');
          const p = window.__dashAdapter?.player;
          const abr = window.__dashAdapter?.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            time: v ? v.currentTime.toFixed(2) : '0',
            qualityIndex: p ? p.getQualityFor('video') : -1,
            buffer: buf.toFixed(2),
            estBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()
      `);
      console.log(`  [TEST B +${sec * 2}s]: Quality: ${m.qualityIndex}, Time: ${m.time}s, Buffer: ${m.buffer}s, EstBps: ${m.estBps}, Samples: ${m.samples}`);
    }

    // TEST C: Very Slow Network (Throttle to 350 kbps)
    console.log('\n================================================================');
    console.log('[TEST C] Throttling Network to 350 kbps (Very Slow Connection, 14 seconds)...');
    console.log('================================================================');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 200,
      downloadThroughput: (350 * 1024) / 8, // 350 kbps
      uploadThroughput: (200 * 1024) / 8,
    });

    for (let sec = 1; sec <= 7; sec++) {
      await sleep(2000);
      const m = await cdp.eval(`
        (() => {
          const v = document.querySelector('video');
          const p = window.__dashAdapter?.player;
          const abr = window.__dashAdapter?.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            time: v ? v.currentTime.toFixed(2) : '0',
            qualityIndex: p ? p.getQualityFor('video') : -1,
            buffer: buf.toFixed(2),
            estBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()
      `);
      console.log(`  [TEST C +${sec * 2}s]: Quality: ${m.qualityIndex}, Time: ${m.time}s, Buffer: ${m.buffer}s, EstBps: ${m.estBps}, Samples: ${m.samples}`);
    }

    // TEST D: Restore Fast Network (Unthrottled)
    console.log('\n================================================================');
    console.log('[TEST D] Restoring Fast Network (Unthrottled Recovery, 16 seconds)...');
    console.log('================================================================');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });

    for (let sec = 1; sec <= 8; sec++) {
      await sleep(2000);
      const m = await cdp.eval(`
        (() => {
          const v = document.querySelector('video');
          const p = window.__dashAdapter?.player;
          const abr = window.__dashAdapter?.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            time: v ? v.currentTime.toFixed(2) : '0',
            qualityIndex: p ? p.getQualityFor('video') : -1,
            buffer: buf.toFixed(2),
            estBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()
      `);
      console.log(`  [TEST D +${sec * 2}s]: Quality: ${m.qualityIndex}, Time: ${m.time}s, Buffer: ${m.buffer}s, EstBps: ${m.estBps}, Samples: ${m.samples}`);
    }

    // TEST E: Manual Quality Selection (Auto -> Manual 720p -> Auto)
    console.log('\n================================================================');
    console.log('[TEST E] Manual Quality Control (Auto -> Manual 720p -> Auto)...');
    console.log('================================================================');
    await cdp.eval(`window.__dashAdapter.setManualQuality('720p')`);
    await sleep(2000);
    const manual720 = await cdp.eval(`
      (() => {
        const p = window.__dashAdapter.player;
        return {
          qualityIndex: p.getQualityFor('video'),
          manualSetting: window.__dashAdapter.getManualQuality()
        };
      })()
    `);
    console.log('  Switched to Manual 720p:', manual720);

    await cdp.eval(`window.__dashAdapter.setManualQuality('auto')`);
    await sleep(2000);
    const restoredAuto = await cdp.eval(`
      (() => {
        const p = window.__dashAdapter.player;
        return {
          qualityIndex: p.getQualityFor('video'),
          manualSetting: window.__dashAdapter.getManualQuality()
        };
      })()
    `);
    console.log('  Switched back to Auto (ABR restored):', restoredAuto);

    // TEST F: Seeking Test
    console.log('\n================================================================');
    console.log('[TEST F] Seeking Test (+15s forward jump)...');
    console.log('================================================================');
    const timeBeforeSeek = await cdp.eval(`document.querySelector('video').currentTime`);
    console.log(`  Time before seek: ${timeBeforeSeek.toFixed(2)}s`);
    await cdp.eval(`document.querySelector('video').currentTime = ${timeBeforeSeek + 15}`);
    await sleep(3000);
    const timeAfterSeek = await cdp.eval(`
      (() => {
        const v = document.querySelector('video');
        const p = window.__dashAdapter?.player;
        let buf = 0;
        if (v && v.buffered.length > 0) {
          buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
        }
        return {
          time: v ? v.currentTime.toFixed(2) : 0,
          paused: v ? v.paused : true,
          qualityIndex: p ? p.getQualityFor('video') : -1,
          buffer: buf.toFixed(2)
        };
      })()
    `);
    console.log(`  After seek: Time = ${timeAfterSeek.time}s, Paused = ${timeAfterSeek.paused}, Buffer = ${timeAfterSeek.buffer}s, Quality = ${timeAfterSeek.qualityIndex}`);

    // TEST G: Playback Speed Test (1.5x and 2.0x)
    console.log('\n================================================================');
    console.log('[TEST G] Playback Rate Test (1.5x, 2.0x, restore 1.0x)...');
    console.log('================================================================');
    await cdp.eval(`
      (() => {
        if (typeof window.__handlePlaybackRateChange === 'function') {
          window.__handlePlaybackRateChange(1.5);
        } else {
          document.querySelector('video').playbackRate = 1.5;
        }
      })()
    `);
    await sleep(2000);
    const rate15 = await cdp.eval(`document.querySelector('video').playbackRate`);
    console.log(`  Playback rate set to 1.5x: Actual = ${rate15}x`);

    await cdp.eval(`
      (() => {
        if (typeof window.__handlePlaybackRateChange === 'function') {
          window.__handlePlaybackRateChange(2.0);
        } else {
          document.querySelector('video').playbackRate = 2.0;
        }
      })()
    `);
    await sleep(2000);
    const rate20 = await cdp.eval(`document.querySelector('video').playbackRate`);
    console.log(`  Playback rate set to 2.0x: Actual = ${rate20}x`);

    await cdp.eval(`
      (() => {
        if (typeof window.__handlePlaybackRateChange === 'function') {
          window.__handlePlaybackRateChange(1.0);
        } else {
          document.querySelector('video').playbackRate = 1.0;
        }
      })()
    `);
    console.log(`  Playback rate restored to 1.0x`);

    // Segment Requests Breakdown
    console.log('\n================================================================');
    console.log('=== NETWORK SEGMENT REQUESTS CAPTURED ===');
    console.log('================================================================');
    console.log(`Total .m4s segment requests logged: ${cdp.segmentRequests.length}`);
    const segmentCounts: Record<string, number> = {};
    for (const req of cdp.segmentRequests) {
      segmentCounts[req.resolution] = (segmentCounts[req.resolution] || 0) + 1;
    }
    console.log('Breakdown by representation:', segmentCounts);
    console.log('\nChronological segment request log:');
    for (const req of cdp.segmentRequests) {
      console.log(`  ${new Date(req.timestamp).toISOString().slice(14, 23)} | Rep ${req.repId} (${req.resolution}) | ${path.basename(req.url)}`);
    }

    console.log('\n================================================================');
    console.log('=== REAL AUTO ABR VERIFICATION COMPLETE ===');
    console.log('================================================================');
  } finally {
    if (cdp) cdp.close();
    setupSocket.disconnect();
    chromeProcess.kill();
  }
}

main().catch((err) => {
  console.error('[SUITE FAILURE]:', err);
});
