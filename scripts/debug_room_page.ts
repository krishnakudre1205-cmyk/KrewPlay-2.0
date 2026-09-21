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
const PORT = 9228;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fetchJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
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

async function runAbrBaselineTest() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — MEASURING EXISTING AUTO ABR IMPLEMENTATION');
  console.log(`Movie ID: ${MOVIE_ID}`);
  console.log(`Manifest URL: ${MANIFEST_URL}`);
  console.log('================================================================\n');

  console.log('[Step 1] Creating room on server...');
  const setupSocket = io(SERVER_URL, { transports: ['websocket', 'polling'] });
  let roomCode = '';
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
      console.log('✓ Room created:', roomCode);
      resolve();
    });
  });

  const profileDir = path.join(os.tmpdir(), 'chrome_abr_test_' + Date.now());
  fs.mkdirSync(profileDir, { recursive: true });

  const targetUrl = `${FRONTEND_URL}/room/${roomCode}`;
  console.log('[Step 2] Launching Chrome directly with URL:', targetUrl);
  const chrome = spawn(CHROME_PATH, [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--window-size=1280,800',
    targetUrl,
  ]);

  const segmentRequests: SegmentRequest[] = [];

  try {
    let wsUrl = '';
    for (let i = 0; i < 25; i++) {
      await sleep(500);
      try {
        const targets = await fetchJson(`http://127.0.0.1:${PORT}/json`);
        const page = targets.find((t: any) => t.type === 'page' && t.url.includes('room'));
        if (page && page.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {}
    }

    if (!wsUrl) {
      throw new Error('Failed to get wsUrl for room page');
    }

    console.log('✓ CDP Target found');
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve) => ws.on('open', resolve));

    let id = 1;
    function send(method: string, params: any = {}): Promise<any> {
      return new Promise((resolve, reject) => {
        const curId = id++;
        const handler = (data: WebSocket.Data) => {
          try {
            const msg = JSON.parse(data.toString());
            if (msg.id === curId) {
              ws.off('message', handler);
              if (msg.error) reject(new Error(msg.error.message));
              else resolve(msg.result);
            }
          } catch {}
        };
        ws.on('message', handler);
        ws.send(JSON.stringify({ id: curId, method, params }));
      });
    }

    ws.on('message', (data: WebSocket.Data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.method === 'Runtime.consoleAPICalled') {
          const text = msg.params.args?.map((a: any) => a.value || a.description).join(' ') || '';
          if (text.includes('[PLAYBACK]') || text.includes('[Dash') || text.includes('[Abr') || text.includes('Error') || text.includes('dash')) {
            console.log('    [Browser Console]:', text);
          }
        }
        if (msg.method === 'Runtime.exceptionThrown') {
          console.error('    [Browser Exception]:', msg.params.exceptionDetails?.text, msg.params.exceptionDetails?.exception?.description);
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
            segmentRequests.push({
              timestamp: Date.now(),
              url: url.split('?')[0],
              repId,
              resolution: res,
            });
          }
        }
      } catch {}
    });

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Network.enable');

    console.log('\n[Step 3] Polling MSE player readiness...');
    let playerReady = false;
    for (let poll = 1; poll <= 20; poll++) {
      await sleep(1000);
      const res = await send('Runtime.evaluate', {
        expression: `(() => {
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
            bitratesCount: bitrates ? bitrates.length : 0,
            bitrates: bitrates ? bitrates.map(b => ({ idx: b.qualityIndex, w: b.width, h: b.height, br: b.bitrate })) : null,
            videoWidth: v ? v.videoWidth : 0,
            videoHeight: v ? v.videoHeight : 0,
            readyState: v ? v.readyState : 0,
            currentQuality: p ? p.getQualityFor('video') : -1,
            autoSwitch: p ? p.getSettings()?.streaming?.abr?.autoSwitchBitrate : null
          };
        })()`,
        returnByValue: true,
      });
      const val = res.result?.value;
      console.log(`  [Poll ${poll}s]:`, JSON.stringify(val));
      if (val?.isMseActive && val?.bitratesCount > 0) {
        console.log('✓ MSE Player initialized with representations:');
        for (const b of val.bitrates) {
          console.log(`   Rep Index ${b.idx}: ${b.w}x${b.h} @ ${(b.br / 1000).toFixed(0)} kbps`);
        }
        console.log('   Initial quality index selected:', val.currentQuality);
        console.log('   dash.js autoSwitchBitrate settings:', JSON.stringify(val.autoSwitch));
        playerReady = true;
        break;
      }
    }

    if (!playerReady) {
      throw new Error('Player failed to initialize');
    }

    // TEST A: Fast / Unthrottled Playback
    console.log('\n================================================================');
    console.log('[TEST A] Unthrottled Playback (Fast Connection, 10s)...');
    console.log('================================================================');
    await send('Runtime.evaluate', { expression: `document.querySelector('video').play()` });

    for (let sec = 1; sec <= 5; sec++) {
      await sleep(2000);
      const m = await send('Runtime.evaluate', {
        expression: `(() => {
          const v = document.querySelector('video');
          const p = window.__dashAdapter.player;
          const abr = window.__dashAdapter.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            time: v.currentTime.toFixed(2),
            qualityIndex: p.getQualityFor('video'),
            buffer: buf.toFixed(2),
            estBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()`,
        returnByValue: true,
      });
      console.log(`  [TEST A +${sec * 2}s]: Quality Index: ${m.result?.value?.qualityIndex}, Time: ${m.result?.value?.time}s, Buffer: ${m.result?.value?.buffer}s, EstBps: ${m.result?.value?.estBps}, Samples: ${m.result?.value?.samples}`);
    }

    // TEST B: Slow Network (750 kbps)
    console.log('\n================================================================');
    console.log('[TEST B] Throttling Network to 750 kbps (Slow Connection, 16s)...');
    console.log('================================================================');
    await send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 120,
      downloadThroughput: (750 * 1024) / 8,
      uploadThroughput: (500 * 1024) / 8,
    });

    for (let sec = 1; sec <= 8; sec++) {
      await sleep(2000);
      const m = await send('Runtime.evaluate', {
        expression: `(() => {
          const v = document.querySelector('video');
          const p = window.__dashAdapter.player;
          const abr = window.__dashAdapter.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            time: v.currentTime.toFixed(2),
            qualityIndex: p.getQualityFor('video'),
            buffer: buf.toFixed(2),
            estBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()`,
        returnByValue: true,
      });
      console.log(`  [TEST B +${sec * 2}s]: Quality Index: ${m.result?.value?.qualityIndex}, Time: ${m.result?.value?.time}s, Buffer: ${m.result?.value?.buffer}s, EstBps: ${m.result?.value?.estBps}, Samples: ${m.result?.value?.samples}`);
    }

    // TEST C: Very Slow Network (350 kbps)
    console.log('\n================================================================');
    console.log('[TEST C] Throttling Network to 350 kbps (Very Slow Connection, 12s)...');
    console.log('================================================================');
    await send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 200,
      downloadThroughput: (350 * 1024) / 8,
      uploadThroughput: (200 * 1024) / 8,
    });

    for (let sec = 1; sec <= 6; sec++) {
      await sleep(2000);
      const m = await send('Runtime.evaluate', {
        expression: `(() => {
          const v = document.querySelector('video');
          const p = window.__dashAdapter.player;
          const abr = window.__dashAdapter.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            time: v.currentTime.toFixed(2),
            qualityIndex: p.getQualityFor('video'),
            buffer: buf.toFixed(2),
            estBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()`,
        returnByValue: true,
      });
      console.log(`  [TEST C +${sec * 2}s]: Quality Index: ${m.result?.value?.qualityIndex}, Time: ${m.result?.value?.time}s, Buffer: ${m.result?.value?.buffer}s, EstBps: ${m.result?.value?.estBps}, Samples: ${m.result?.value?.samples}`);
    }

    // TEST D: Restore Fast Network
    console.log('\n================================================================');
    console.log('[TEST D] Restoring Fast Network (Unthrottled, 14s)...');
    console.log('================================================================');
    await send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });

    for (let sec = 1; sec <= 7; sec++) {
      await sleep(2000);
      const m = await send('Runtime.evaluate', {
        expression: `(() => {
          const v = document.querySelector('video');
          const p = window.__dashAdapter.player;
          const abr = window.__dashAdapter.abrController;
          let buf = 0;
          if (v && v.buffered.length > 0) {
            buf = v.buffered.end(v.buffered.length - 1) - v.currentTime;
          }
          return {
            time: v.currentTime.toFixed(2),
            qualityIndex: p.getQualityFor('video'),
            buffer: buf.toFixed(2),
            estBps: Math.round(abr ? abr.getEstimatedBandwidthBps() : 0),
            samples: abr?.samples ? abr.samples.length : 0
          };
        })()`,
        returnByValue: true,
      });
      console.log(`  [TEST D +${sec * 2}s]: Quality Index: ${m.result?.value?.qualityIndex}, Time: ${m.result?.value?.time}s, Buffer: ${m.result?.value?.buffer}s, EstBps: ${m.result?.value?.estBps}, Samples: ${m.result?.value?.samples}`);
    }

    // Segment Requests Breakdown
    console.log('\n================================================================');
    console.log('=== NETWORK SEGMENT REQUESTS LOGGED ===');
    console.log('================================================================');
    console.log(`Total .m4s segment requests: ${segmentRequests.length}`);
    const segmentCounts: Record<string, number> = {};
    for (const req of segmentRequests) {
      segmentCounts[req.resolution] = (segmentCounts[req.resolution] || 0) + 1;
    }
    console.log('Breakdown by representation:', segmentCounts);
    console.log('\nChronological segment request timeline:');
    for (const req of segmentRequests) {
      console.log(`  ${new Date(req.timestamp).toISOString().slice(14, 23)} | Rep ${req.repId} (${req.resolution}) | ${path.basename(req.url)}`);
    }

    console.log('\n=== BASELINE TEST COMPLETE ===');
    ws.close();
  } finally {
    setupSocket.disconnect();
    chrome.kill();
  }
}

runAbrBaselineTest().catch((err) => {
  console.error('[ABR Baseline Error]:', err);
});
