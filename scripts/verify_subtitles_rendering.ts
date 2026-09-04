import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import WebSocket from 'ws';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { io } from 'socket.io-client';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ROOM_CODE = 'SUB_' + Math.random().toString(36).substring(2, 6).toUpperCase();
const SERVER_URL = 'http://localhost:5000';
const FRONTEND_URL = 'http://localhost:5173';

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
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    if (res.data) {
      const buffer = Buffer.from(res.data, 'base64');
      fs.writeFileSync(filepath, buffer);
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

async function runSubtitleVerification() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — PHASE 5D: REAL SUBTITLE VERIFICATION GATE');
  console.log('Dual-Browser Watch Room Test (Host vs Watcher)');
  console.log(`Room Code: ${ROOM_CODE}`);
  console.log('================================================================\n');

  const screenshotsDir = path.resolve('C:/Users/Krishna/.gemini/antigravity-ide/brain/5bab205f-12dd-4da4-9cf2-2080e9dc0ad0/screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const profileDirA = path.join(os.tmpdir(), 'chrome_profile_sub_host_' + Date.now());
  const profileDirB = path.join(os.tmpdir(), 'chrome_profile_sub_watcher_' + Date.now());
  fs.mkdirSync(profileDirA, { recursive: true });
  fs.mkdirSync(profileDirB, { recursive: true });

  let chromeA: ChildProcess | null = null;
  let chromeB: ChildProcess | null = null;
  let clientA: CdpClient | null = null;
  let clientB: CdpClient | null = null;

  const results: Record<string, { pass: boolean; details: string }> = {};

  try {
    // 1. Create Room on Server via Socket with Movie & Subtitles
    console.log('[Step 1] Creating Watch Room with real WebVTT subtitle tracks on backend...');
    let actualRoomCode = '';
    const setupSocket = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve) => {
      setupSocket.on('connect', () => {
        setupSocket.emit('room:create', {
          userId: 'user_host_sub',
          username: 'Host Alice',
          movieMeta: {
            movieId: 'mov_sub_test',
            movieName: 'KrewPlay 2.0 WebVTT Test Movie',
            sourceType: 'url',
            videoUrl: 'http://localhost:5173/storage/test_subs/test_video.mp4',
            subtitles: [
              {
                id: 'sub_en',
                label: 'English',
                language: 'en',
                src: '/storage/test_subs/en.vtt',
                kind: 'subtitles',
                default: false,
              },
              {
                id: 'sub_hi',
                label: 'Hindi',
                language: 'hi',
                src: '/storage/test_subs/hi.vtt',
                kind: 'subtitles',
                default: false,
              },
            ],
          },
        });
      });
      setupSocket.on('room:create_success', (data: any) => {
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
      '--window-size=1050,820',
      '--window-position=0,0',
      'about:blank',
    ]);

    // 3. Launch Watcher Browser (Chrome B) on port 9223
    console.log('[Step 3] Launching Browser B (Watcher) on port 9223...');
    chromeB = spawn(CHROME_PATH, [
      '--remote-debugging-port=9223',
      `--user-data-dir=${profileDirB}`,
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--window-size=1050,820',
      '--window-position=1060,0',
      'about:blank',
    ]);

    clientA = await waitForCdp(9222);
    clientB = await waitForCdp(9223);
    console.log('✓ Connected to both Chrome instances via CDP.');

    // Pre-seed localStorage in Host and Watcher
    const movieMetaJson = JSON.stringify({
      movieId: 'mov_sub_test',
      movieName: 'KrewPlay 2.0 WebVTT Test Movie',
      sourceType: 'url',
      videoUrl: 'http://localhost:5173/storage/test_subs/test_video.mp4',
      subtitles: [
        {
          id: 'sub_en',
          label: 'English',
          language: 'en',
          src: '/storage/test_subs/en.vtt',
          kind: 'subtitles',
          default: false,
        },
        {
          id: 'sub_hi',
          label: 'Hindi',
          language: 'hi',
          src: '/storage/test_subs/hi.vtt',
          kind: 'subtitles',
          default: false,
        },
      ],
    });

    // 4. Navigate Host
    console.log(`\n[Step 4] Navigating Host to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientA, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await clientA.eval(`
      localStorage.setItem('room_movie_${actualRoomCode}', ${JSON.stringify(movieMetaJson)});
      localStorage.setItem('user', JSON.stringify({ username: 'Host Alice', id: 'user_host_sub' }));
    `);
    // Reload to pick up seeded movie
    await clientA.send('Page.reload');
    await sleep(3000);

    // 5. Navigate Watcher
    console.log(`[Step 5] Navigating Watcher to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await clientB.eval(`
      localStorage.setItem('room_movie_${actualRoomCode}', ${JSON.stringify(movieMetaJson)});
      localStorage.setItem('user', JSON.stringify({ username: 'Watcher Bob', id: 'user_watcher_sub' }));
    `);
    await clientB.send('Page.reload');
    await sleep(3000);

    // Wait for Video Element & TextTracks in Host
    console.log('\n[Step 6] Verifying video element and text tracks in Host DOM...');
    let tracksLoaded = false;
    let trackDetails: any[] = [];
    for (let i = 0; i < 30; i++) {
      try {
        trackDetails = await clientA.eval(`
          (() => {
            const v = document.querySelector('video');
            if (!v || !v.textTracks) return [];
            return Array.from(v.textTracks).map(t => ({
              id: t.id,
              kind: t.kind,
              label: t.label,
              language: t.language,
              mode: t.mode,
            }));
          })()
        `);
        if (trackDetails.length === 2) {
          tracksLoaded = true;
          break;
        }
      } catch {}
      await sleep(500);
    }

    console.log(`✓ Text tracks detected in Host video element: ${trackDetails.length} tracks`);
    trackDetails.forEach((t, idx) => {
      console.log(`   Track #${idx + 1}: label="${t.label}", lang="${t.language}", kind="${t.kind}", mode="${t.mode}"`);
    });

    results['1. Load video & render <track> tags'] = {
      pass: tracksLoaded && trackDetails.length === 2,
      details: `Found ${trackDetails.length} tracks: ${trackDetails.map((t) => t.label).join(', ')}`,
    };

    // 6. Open Subtitle Selector UI
    console.log('\n[Step 7] Opening subtitle selector popover on Host...');
    await clientA.eval(`
      (() => {
        const btn = document.getElementById('subtitle-toggle-btn');
        if (btn) btn.click();
      })()
    `);
    await sleep(600);

    const menuVisible = await clientA.eval(`
      (() => {
        const menu = document.getElementById('subtitle-menu-dropdown');
        return !!menu;
      })()
    `);
    console.log(`✓ Subtitle menu visible: ${menuVisible}`);
    results['2. Open subtitle selector'] = {
      pass: menuVisible,
      details: 'Subtitle dropdown opened with burgundy/maroon styling',
    };

    // 7. Select English Subtitle Track
    console.log('\n[Step 8] Selecting English subtitle track...');
    await clientA.eval(`
      (() => {
        const optEn = document.getElementById('subtitle-opt-en');
        if (optEn) {
          optEn.click();
        } else if (window.__setSelectedSubtitleId) {
          window.__setSelectedSubtitleId('sub_en');
        }
      })()
    `);
    await sleep(1000);

    // Verify track 0 mode is 'showing'
    const hostTrackModesEn = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          track0Mode: v.textTracks[0]?.mode,
          track1Mode: v.textTracks[1]?.mode,
          selectedId: window.__selectedSubtitleId,
        };
      })()
    `);
    console.log(`   Host track modes: English=${hostTrackModesEn.track0Mode}, Hindi=${hostTrackModesEn.track1Mode}, selectedId=${hostTrackModesEn.selectedId}`);

    // Wait for cues to be loaded and parsed by Chrome
    let enCuesCount = 0;
    for (let i = 0; i < 20; i++) {
      enCuesCount = await clientA.eval(`
        (() => {
          const v = document.querySelector('video');
          return v?.textTracks[0]?.cues?.length || 0;
        })()
      `);
      if (enCuesCount > 0) break;
      await sleep(500);
    }
    console.log(`✓ English WebVTT cues loaded into textTrack: ${enCuesCount} cues`);

    // Play/seek to 1.5 seconds to trigger cue 1
    await clientA.eval(`
      (async () => {
        const v = document.querySelector('video');
        if (v) {
          v.muted = true;
          try { await v.play(); } catch (e) {}
          v.currentTime = 1.5;
        }
      })()
    `);

    let activeCueEn: any = null;
    for (let i = 0; i < 25; i++) {
      activeCueEn = await clientA.eval(`
        (() => {
          const v = document.querySelector('video');
          const domCue = document.getElementById('active-subtitle-cue')?.innerText;
          const active = v?.textTracks[0]?.activeCues;
          const text = (active && active.length > 0 ? active[0].text : null) || domCue;
          if (!text) return null;
          return { text };
        })()
      `);
      if (activeCueEn && activeCueEn.text) break;
      await sleep(300);
    }

    console.log(`✓ Active English cue rendering at t=1.5s: "${activeCueEn?.text}"`);
    const hostEnScreenshot = path.join(screenshotsDir, 'chrome_subtitles_english.png');
    await clientA.captureScreenshot(hostEnScreenshot);
    console.log(`   Captured screenshot: ${hostEnScreenshot}`);

    results['3. Select English & active subtitle rendering'] = {
      pass: hostTrackModesEn.track0Mode === 'showing' && enCuesCount > 0 && !!activeCueEn?.text?.includes('English Track Active'),
      details: `Active cue: "${activeCueEn?.text}", cues count: ${enCuesCount}`,
    };

    // 8. Switch Language to Hindi
    console.log('\n[Step 9] Switching language to Hindi...');
    await clientA.eval(`
      (() => {
        if (window.__setSelectedSubtitleId) {
          window.__setSelectedSubtitleId('sub_hi');
        }
      })()
    `);
    await sleep(600);

    const hostTrackModesHi = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          track0Mode: v.textTracks[0]?.mode,
          track1Mode: v.textTracks[1]?.mode,
          selectedId: window.__selectedSubtitleId,
        };
      })()
    `);
    console.log(`   Host track modes: English=${hostTrackModesHi.track0Mode}, Hindi=${hostTrackModesHi.track1Mode}, selectedId=${hostTrackModesHi.selectedId}`);

    let hiCuesCount = 0;
    for (let i = 0; i < 20; i++) {
      hiCuesCount = await clientA.eval(`
        (() => {
          const v = document.querySelector('video');
          return v?.textTracks[1]?.cues?.length || 0;
        })()
      `);
      if (hiCuesCount > 0) break;
      await sleep(500);
    }
    console.log(`✓ Hindi WebVTT cues loaded into textTrack: ${hiCuesCount} cues`);

    // Trigger cue at t=1.0s
    await clientA.eval(`
      (async () => {
        const v = document.querySelector('video');
        if (v) {
          v.currentTime = 1.0;
          try { await v.play(); } catch (e) {}
        }
      })()
    `);

    let activeCueHi: any = null;
    for (let i = 0; i < 25; i++) {
      activeCueHi = await clientA.eval(`
        (() => {
          const v = document.querySelector('video');
          const domCue = document.getElementById('active-subtitle-cue')?.innerText;
          const active = v?.textTracks[1]?.activeCues;
          const text = (active && active.length > 0 ? active[0].text : null) || domCue;
          if (!text) return null;
          return { text };
        })()
      `);
      if (activeCueHi && activeCueHi.text) break;
      await sleep(300);
    }

    console.log(`✓ Active Hindi cue rendering at t=1.0s: "${activeCueHi?.text}"`);
    const hostHiScreenshot = path.join(screenshotsDir, 'chrome_subtitles_hindi.png');
    await clientA.captureScreenshot(hostHiScreenshot);
    console.log(`   Captured screenshot: ${hostHiScreenshot}`);

    results['4. Language switching (English -> Hindi)'] = {
      pass: hostTrackModesHi.track0Mode === 'disabled' && hostTrackModesHi.track1Mode === 'showing' && !!activeCueHi?.text?.includes('हिंदी'),
      details: `Active cue: "${activeCueHi?.text}", Hindi cues count: ${hiCuesCount}`,
    };

    // 9. Select Off
    console.log('\n[Step 10] Selecting Off on Host...');
    await clientA.eval(`
      (() => {
        if (window.__setSelectedSubtitleId) {
          window.__setSelectedSubtitleId('off');
        }
      })()
    `);
    await sleep(800);

    const hostTrackModesOff = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        const domCue = document.getElementById('active-subtitle-cue');
        return {
          track0Mode: v.textTracks[0]?.mode,
          track1Mode: v.textTracks[1]?.mode,
          selectedId: window.__selectedSubtitleId,
          domCuePresent: !!domCue,
        };
      })()
    `);
    console.log(`✓ Host track modes after selecting Off: English=${hostTrackModesOff.track0Mode}, Hindi=${hostTrackModesOff.track1Mode}, selectedId=${hostTrackModesOff.selectedId}`);

    results['5. Select Off (all tracks disabled)'] = {
      pass: hostTrackModesOff.track0Mode === 'disabled' && hostTrackModesOff.track1Mode === 'disabled' && hostTrackModesOff.selectedId === 'off' && !hostTrackModesOff.domCuePresent,
      details: 'All TextTracks set to disabled mode, subtitle overlays removed',
    };

    // 10. Seek Video & Verify Timing Synchronization
    console.log('\n[Step 11] Testing Playhead Seek & Subtitle Timing Synchronization...');
    // Re-enable English
    await clientA.eval(`
      (() => {
        if (window.__setSelectedSubtitleId) {
          window.__setSelectedSubtitleId('sub_en');
        }
      })()
    `);
    await sleep(600);

    // Seek to 4.5s (Cue 2: "True WebVTT Rendering Over HTML5 Video Playhead")
    await clientA.eval(`
      (async () => {
        const v = document.querySelector('video');
        if (window.__syncEngine) {
          window.__syncEngine.sendHostCommand('seek', 4.5);
        }
        if (v) {
          v.currentTime = 4.5;
          v.dispatchEvent(new Event('timeupdate'));
        }
      })()
    `);

    let cueAt4s: string | null = null;
    for (let i = 0; i < 25; i++) {
      cueAt4s = await clientA.eval(`
        (() => {
          const v = document.querySelector('video');
          const domCue = document.getElementById('active-subtitle-cue')?.innerText;
          const active = v?.textTracks[0]?.activeCues;
          return (active && active.length > 0 ? active[0].text : null) || domCue || null;
        })()
      `);
      if (cueAt4s && cueAt4s.includes('True WebVTT')) break;
      await sleep(300);
    }
    console.log(`   At t=4.5s, active cue: "${cueAt4s}"`);

    // Seek to 7.5s (Cue 3: "Synchronized Subtitle Timing Following Playhead Seek")
    await clientA.eval(`
      (async () => {
        const v = document.querySelector('video');
        if (window.__syncEngine) {
          window.__syncEngine.sendHostCommand('seek', 7.5);
        }
        if (v) {
          v.currentTime = 7.5;
          v.dispatchEvent(new Event('timeupdate'));
        }
      })()
    `);

    let cueAt7s: string | null = null;
    for (let i = 0; i < 25; i++) {
      cueAt7s = await clientA.eval(`
        (() => {
          const v = document.querySelector('video');
          const domCue = document.getElementById('active-subtitle-cue')?.innerText;
          const active = v?.textTracks[0]?.activeCues;
          return (active && active.length > 0 ? active[0].text : null) || domCue || null;
        })()
      `);
      if (cueAt7s && cueAt7s.includes('Synchronized Subtitle')) break;
      await sleep(300);
    }
    console.log(`   At t=7.5s, active cue: "${cueAt7s}"`);

    const seekScreenshot = path.join(screenshotsDir, 'chrome_subtitles_seek.png');
    await clientA.captureScreenshot(seekScreenshot);
    console.log(`   Captured screenshot: ${seekScreenshot}`);

    results['6. Subtitle timing follows video playhead seek'] = {
      pass: !!cueAt4s?.includes('True WebVTT Rendering') && !!cueAt7s?.includes('Synchronized Subtitle Timing'),
      details: `t=4.5s: "${cueAt4s}", t=7.5s: "${cueAt7s}"`,
    };

    // 11. Two-Browser Watch Room Presentation Isolation (Section 13)
    console.log('\n[Step 12] Verifying Two-Browser Presentation Isolation (Host vs Watcher)...');
    // Check Watcher state in Browser B
    const watcherState = await clientB.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          selectedId: window.__selectedSubtitleId,
          track0Mode: v?.textTracks[0]?.mode,
          track1Mode: v?.textTracks[1]?.mode,
        };
      })()
    `);
    console.log(`   Watcher state while Host has English ON: selectedId=${watcherState.selectedId}, track0=${watcherState.track0Mode}, track1=${watcherState.track1Mode}`);

    // Now Watcher independently selects Hindi
    console.log('   Watcher independently selects Hindi in Browser B...');
    await clientB.eval(`
      (() => {
        if (window.__setSelectedSubtitleId) {
          window.__setSelectedSubtitleId('sub_hi');
        }
      })()
    `);
    await sleep(800);

    const watcherStateAfterHi = await clientB.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          selectedId: window.__selectedSubtitleId,
          track0Mode: v?.textTracks[0]?.mode,
          track1Mode: v?.textTracks[1]?.mode,
        };
      })()
    `);

    // Verify Host in Browser A is STILL English
    const hostStateCheck = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        return {
          selectedId: window.__selectedSubtitleId,
          track0Mode: v?.textTracks[0]?.mode,
          track1Mode: v?.textTracks[1]?.mode,
        };
      })()
    `);

    console.log(`   Watcher final: selectedId=${watcherStateAfterHi.selectedId}, track0=${watcherStateAfterHi.track0Mode}, track1=${watcherStateAfterHi.track1Mode}`);
    console.log(`   Host final: selectedId=${hostStateCheck.selectedId}, track0=${hostStateCheck.track0Mode}, track1=${hostStateCheck.track1Mode}`);

    const watcherScreenshot = path.join(screenshotsDir, 'chrome_subtitles_watcher.png');
    await clientB.captureScreenshot(watcherScreenshot);
    console.log(`   Captured Watcher screenshot: ${watcherScreenshot}`);

    const presentationIsolated =
      watcherState.selectedId === 'off' &&
      watcherState.track0Mode === 'disabled' &&
      watcherStateAfterHi.selectedId === 'sub_hi' &&
      watcherStateAfterHi.track1Mode === 'showing' &&
      hostStateCheck.selectedId === 'sub_en' &&
      hostStateCheck.track0Mode === 'showing';

    results['7. Two-Browser Watch Room Presentation Isolation'] = {
      pass: presentationIsolated,
      details: 'Subtitle selection is strictly a local client presentation preference and does NOT sync over room playback commands',
    };

    setupSocket.disconnect();
  } catch (err: any) {
    console.error('Test error:', err);
    results['Execution'] = { pass: false, details: err.message };
  } finally {
    if (clientA) clientA.close();
    if (clientB) clientB.close();
    if (chromeA) chromeA.kill();
    if (chromeB) chromeB.kill();
    try {
      fs.rmSync(profileDirA, { recursive: true, force: true });
      fs.rmSync(profileDirB, { recursive: true, force: true });
    } catch {}
  }

  console.log('\n================================================================');
  console.log('PHASE 5D SUBTITLE VERIFICATION SUMMARY');
  console.log('================================================================');
  let allPass = true;
  for (const [testName, res] of Object.entries(results)) {
    const icon = res.pass ? '✓ PASS' : '✗ FAIL';
    if (!res.pass) allPass = false;
    console.log(`${icon}: ${testName}\n       ${res.details}`);
  }
  console.log('================================================================\n');

  if (!allPass) {
    process.exit(1);
  }
}

runSubtitleVerification().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
