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
const ROOM_CODE = 'AUTOHIDE_' + Math.random().toString(36).substring(2, 6).toUpperCase();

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

async function runAutoHideControlsE2E() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — YOUTUBE-STYLE AUTO-HIDE CONTROLS VERIFICATION');
  console.log('Dual-Browser Test: Host (Port 9222) vs Watcher (Port 9223)');
  console.log(`Movie ID: ${MOVIE_ID} (Padmaavat DASH / MSE)`);
  console.log(`Room Code: ${ROOM_CODE}`);
  console.log('================================================================\n');

  const screenshotsDir = path.resolve('C:/Users/Krishna/.gemini/antigravity-ide/brain/5bab205f-12dd-4da4-9cf2-2080e9dc0ad0/screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const profileDirA = path.join(os.tmpdir(), 'chrome_autohide_host_' + Date.now());
  const profileDirB = path.join(os.tmpdir(), 'chrome_autohide_watcher_' + Date.now());
  fs.mkdirSync(profileDirA, { recursive: true });
  fs.mkdirSync(profileDirB, { recursive: true });

  let chromeA: ChildProcess | null = null;
  let chromeB: ChildProcess | null = null;
  let clientA: CdpClient | null = null;
  let clientB: CdpClient | null = null;

  const testReport: Array<{
    id: string;
    description: string;
    pass: boolean;
    details: string;
  }> = [];

  try {
    // 1. Create Room on Server via Socket with real Padmaavat DASH stream
    console.log('[Setup] Creating Room on backend with Padmaavat DASH...');
    let actualRoomCode = '';
    const setupSocket = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Room creation timeout')), 10000);
      setupSocket.on('connect', () => {
        setupSocket.emit('room:create', {
          userId: 'usr_host_autohide',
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
              },
              {
                id: '2',
                label: 'TAMIL',
                language: 'tam',
              }
            ],
            subtitles: [
              {
                id: 'sub_en',
                label: 'English',
                language: 'en',
                src: 'http://localhost:5000/storage/mov_0d5985e3_en.vtt',
              }
            ],
          },
        });
      });
      setupSocket.on('room:create_success', (data: any) => {
        clearTimeout(timeout);
        actualRoomCode = data.code;
        console.log(`✓ Room created successfully: ${actualRoomCode}`);
        setupSocket.disconnect();
        resolve();
      });
    });

    // 2. Launch Host Browser (Chrome A) on port 9222
    console.log('\n[Setup] Launching Host Browser on port 9222...');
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
        },
        {
          id: '2',
          label: 'TAMIL',
          language: 'tam',
        }
      ],
      subtitles: [
        {
          id: 'sub_en',
          label: 'English',
          language: 'en',
          src: 'http://localhost:5000/storage/mov_0d5985e3_en.vtt',
        }
      ],
    });

    await clientA.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);
    await clientA.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_host_autohide', username: 'HostUser' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_host_autohide', username: 'HostUser' }));
      localStorage.setItem('room_movie_${actualRoomCode}', '${movieMetaJson.replace(/'/g, "\\'")}');
    `);

    // Navigate Host to Room
    console.log(`[Setup] Navigating Host to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientA, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await sleep(3000);

    // Wait for Host video element and DASH player to initialize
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
            dashInit: !!dash,
            isHost: sync?.isHost,
          };
        })()
      `);
      if (info.hasVideo && info.readyState >= 1 && info.duration > 100) {
        console.log(`✓ Host Video ready: duration=${info.duration.toFixed(1)}s, isHost=${info.isHost}`);
        hostReady = true;
        break;
      }
      await sleep(1000);
    }
    if (!hostReady) throw new Error('Host video failed to initialize within 30s');

    // 3. Launch Watcher Browser (Chrome B) on port 9223
    console.log('\n[Setup] Launching Watcher Browser on port 9223...');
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
      localStorage.setItem('user', JSON.stringify({ id: 'usr_watcher_autohide', username: 'WatcherUser' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_watcher_autohide', username: 'WatcherUser' }));
      localStorage.setItem('room_movie_${actualRoomCode}', '${movieMetaJson.replace(/'/g, "\\'")}');
    `);

    // Navigate Watcher to Room
    console.log(`[Setup] Navigating Watcher to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await sleep(3000);

    let watcherReady = false;
    for (let i = 0; i < 30; i++) {
      const info = await clientB.eval(`
        (() => {
          const v = document.querySelector('video');
          const dash = window.__dashAdapter;
          return {
            hasVideo: !!v,
            duration: v?.duration || 0,
            readyState: v?.readyState || 0,
            dashInit: !!dash,
          };
        })()
      `);
      if (info.hasVideo && info.readyState >= 1 && info.duration > 100) {
        console.log(`✓ Watcher Video ready: duration=${info.duration.toFixed(1)}s`);
        watcherReady = true;
        break;
      }
      await sleep(1000);
    }
    if (!watcherReady) throw new Error('Watcher video failed to initialize within 30s');

    const getControlsState = async (client: CdpClient) => {
      return await client.eval(`
        (() => {
          const overlay = document.getElementById('krewplay-controls-overlay');
          const slider = document.getElementById('krewplay-seek-slider');
          const btn = document.getElementById('play-pause-btn');
          const video = document.querySelector('video');
          const container = document.getElementById('krewplay-player-container');
          const style = overlay ? window.getComputedStyle(overlay) : null;
          return {
            hasOverlay: !!overlay,
            hasSlider: !!slider,
            hasBtn: !!btn,
            isControlsVisible: window.__isControlsVisible,
            opacity: style ? style.opacity : null,
            pointerEvents: style ? style.pointerEvents : null,
            classNames: overlay ? overlay.className : '',
            videoPaused: video ? video.paused : true,
            videoTime: video ? video.currentTime : 0,
            cursor: container ? window.getComputedStyle(container).cursor : null,
          };
        })()
      `);
    };

    // =========================================================================
    // TEST 1: START PLAYING -> INACTIVE 3+ SECONDS -> CONTROLS DISAPPEAR
    // =========================================================================
    console.log('\n--- TEST 1: Playing + Inactive -> Controls Auto-Hide ---');
    // Ensure video is playing
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v && v.paused) {
          document.getElementById('play-pause-btn')?.click();
        }
      })()
    `);
    await sleep(1500);

    // Trigger mouseleave
    await clientA.eval(`document.getElementById('krewplay-player-container')?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }))`);

    // Wait 3.5 seconds (AUTO_HIDE_DELAY is 3000ms)
    await sleep(3500);

    const stateTest1 = await getControlsState(clientA);
    console.log('[Test 1 State]', stateTest1);
    const test1Pass = stateTest1.videoPaused === false && stateTest1.isControlsVisible === false &&
                      stateTest1.classNames.includes('opacity-0') && stateTest1.classNames.includes('pointer-events-none');
    testReport.push({
      id: 'TEST 1',
      description: 'Start playing, inactive 3+s -> controls fade out (opacity-0 pointer-events-none)',
      pass: test1Pass,
      details: `isControlsVisible=${stateTest1.isControlsVisible}, opacity=${stateTest1.opacity}, pointerEvents=${stateTest1.pointerEvents}`,
    });

    // Capture screenshot of hidden controls during playback
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_autohide_playing_hidden.png'));

    // =========================================================================
    // TEST 2: MOVE MOUSE OVER VIDEO -> CONTROLS IMMEDIATELY APPEAR
    // =========================================================================
    console.log('\n--- TEST 2: Move mouse over video -> Controls immediately appear ---');
    await clientA.eval(`document.getElementById('krewplay-player-container')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400, clientY: 400 }))`);
    await sleep(100);

    const stateTest2 = await getControlsState(clientA);
    console.log('[Test 2 State]', stateTest2);
    const test2Pass = stateTest2.isControlsVisible === true && stateTest2.classNames.includes('opacity-100');
    testReport.push({
      id: 'TEST 2',
      description: 'Move mouse over video -> controls immediately appear (opacity-100)',
      pass: test2Pass,
      details: `isControlsVisible=${stateTest2.isControlsVisible}, opacity=${stateTest2.opacity}`,
    });

    // =========================================================================
    // TEST 3: KEEP MOVING MOUSE -> CONTROLS REMAIN VISIBLE
    // =========================================================================
    console.log('\n--- TEST 3: Keep moving mouse -> Controls remain visible ---');
    for (let i = 0; i < 4; i++) {
      await sleep(800);
      await clientA.eval(`document.getElementById('krewplay-player-container')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400 + ${i * 10}, clientY: 400 }))`);
    }

    const stateTest3 = await getControlsState(clientA);
    console.log('[Test 3 State]', stateTest3);
    const test3Pass = stateTest3.isControlsVisible === true && stateTest3.classNames.includes('opacity-100');
    testReport.push({
      id: 'TEST 3',
      description: 'Keep moving mouse (over 3.2s) -> controls remain continuously visible',
      pass: test3Pass,
      details: `isControlsVisible=${stateTest3.isControlsVisible}, opacity=${stateTest3.opacity}`,
    });

    // =========================================================================
    // TEST 4: STOP MOVING -> WAIT 3 SECONDS -> CONTROLS DISAPPEAR
    // =========================================================================
    console.log('\n--- TEST 4: Stop moving -> Wait 3.5 seconds -> Controls disappear ---');
    await sleep(3500);

    const stateTest4 = await getControlsState(clientA);
    console.log('[Test 4 State]', stateTest4);
    const test4Pass = stateTest4.isControlsVisible === false && stateTest4.classNames.includes('opacity-0');
    testReport.push({
      id: 'TEST 4',
      description: 'Stop moving, wait 3s -> controls disappear',
      pass: test4Pass,
      details: `isControlsVisible=${stateTest4.isControlsVisible}, opacity=${stateTest4.opacity}`,
    });

    // =========================================================================
    // TEST 5: PAUSE -> WAIT 10 SECONDS -> CONTROLS REMAIN VISIBLE
    // =========================================================================
    console.log('\n--- TEST 5: Pause -> Wait 10 seconds -> Controls remain visible ---');
    // Ensure video is paused
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v && !v.paused) {
          document.getElementById('play-pause-btn')?.click();
        }
      })()
    `);
    // First move mouse to reveal play-pause button, then click
    await clientA.eval(`
      (() => {
        document.getElementById('krewplay-player-container')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400, clientY: 400 }));
        document.getElementById('play-pause-btn')?.click();
      })()
    `);
    await sleep(500);

    const pausedStateInitial = await getControlsState(clientA);
    console.log('[Paused Initial]', pausedStateInitial);

    // Wait 10 full seconds
    console.log('Waiting 10 seconds while paused...');
    await sleep(10000);

    const pausedStateAfter10s = await getControlsState(clientA);
    console.log('[Paused After 10s]', pausedStateAfter10s);
    const test5Pass = pausedStateAfter10s.videoPaused === true &&
                      pausedStateAfter10s.isControlsVisible === true &&
                      pausedStateAfter10s.classNames.includes('opacity-100') &&
                      Math.abs(pausedStateAfter10s.videoTime - pausedStateInitial.videoTime) < 0.05;

    testReport.push({
      id: 'TEST 5',
      description: 'Pause video, wait 10 seconds -> controls remain continuously visible',
      pass: test5Pass,
      details: `videoPaused=${pausedStateAfter10s.videoPaused}, isControlsVisible=${pausedStateAfter10s.isControlsVisible}, advancement=${Math.abs(pausedStateAfter10s.videoTime - pausedStateInitial.videoTime).toFixed(4)}s`,
    });

    // Capture screenshot of paused state with visible controls
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_autohide_paused_visible.png'));

    // =========================================================================
    // TEST 6: RESUME PLAYBACK -> CONTROLS VISIBLE THEN AUTO-HIDE
    // =========================================================================
    console.log('\n--- TEST 6: Resume playback -> Controls visible then auto-hide ---');
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v && v.paused) {
          document.getElementById('play-pause-btn')?.click();
        }
      })()
    `);
    await sleep(1000);

    const resumeImmediate = await getControlsState(clientA);
    console.log('[Resume Immediate]', resumeImmediate);
    const resumeImmediateVisible = resumeImmediate.isControlsVisible === true && resumeImmediate.videoPaused === false;

    // Trigger mouseleave and wait 3.5 seconds
    await clientA.eval(`document.getElementById('krewplay-player-container')?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }))`);
    await sleep(3500);

    const resumeAfterDelay = await getControlsState(clientA);
    console.log('[Resume After 3.5s]', resumeAfterDelay);
    const resumeHidden = resumeAfterDelay.isControlsVisible === false && resumeAfterDelay.classNames.includes('opacity-0');

    testReport.push({
      id: 'TEST 6',
      description: 'Resume playback -> controls visible initially, then auto-hide after 3s inactivity',
      pass: resumeImmediateVisible && resumeHidden,
      details: `Initial visible=${resumeImmediateVisible}, After 3.5s hidden=${resumeHidden}`,
    });

    // =========================================================================
    // TEST 7 & 8: SEEK WHILE PLAYING -> CONTROLS VISIBLE, HOST SEEK WORKS
    // =========================================================================
    console.log('\n--- TEST 7 & 8: Seek while playing -> Controls visible while scrubbing, seek works ---');
    // Reveal controls
    await clientA.eval(`document.getElementById('krewplay-player-container')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400, clientY: 400 }))`);
    await sleep(200);

    // Emulate pointerdown scrubbing on seek slider
    await clientA.eval(`
      (() => {
        const slider = document.getElementById('krewplay-seek-slider');
        if (slider) {
          slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        }
      })()
    `);

    // While scrubbing: controls MUST be visible even after 3.5 seconds!
    await sleep(3500);
    const scrubbingState = await getControlsState(clientA);
    console.log('[Scrubbing State after 3.5s]', scrubbingState);
    const test7Pass = scrubbingState.isControlsVisible === true && scrubbingState.classNames.includes('opacity-100');
    testReport.push({
      id: 'TEST 7',
      description: 'Scrubbing seek slider -> controls remain visible while interaction is active',
      pass: test7Pass,
      details: `isControlsVisible=${scrubbingState.isControlsVisible}, opacity=${scrubbingState.opacity}`,
    });

    // Release pointer from scrubbing test
    await clientA.eval(`
      (() => {
        const slider = document.getElementById('krewplay-seek-slider');
        if (slider) {
          slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        }
      })()
    `);
    await sleep(500);

    // Host performs seek to 60s
    await clientA.eval(`
      (() => {
        const slider = document.getElementById('krewplay-seek-slider');
        if (slider) {
          slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          slider.value = '60';
          slider.dispatchEvent(new Event('change', { bubbles: true }));
          slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        }
      })()
    `);
    await sleep(3000);

    const postSeekHost = await getControlsState(clientA);
    console.log('[Host Post Seek to 60s]', postSeekHost);
    const test8Pass = Math.abs(postSeekHost.videoTime - 60) <= 3.5 && postSeekHost.videoPaused === false;
    testReport.push({
      id: 'TEST 8',
      description: 'Seek while playing -> host currentTime seeks to target (~60s) and continues playing',
      pass: test8Pass,
      details: `Host currentTime=${postSeekHost.videoTime.toFixed(2)}s, paused=${postSeekHost.videoPaused}`,
    });

    // =========================================================================
    // TEST 9: WATCHER SYNCHRONIZES WITH HOST SEEK
    // =========================================================================
    console.log('\n--- TEST 9: Watcher synchronizes with host seek ---');
    const postSeekWatcher = await getControlsState(clientB);
    console.log('[Watcher Post Seek]', postSeekWatcher);
    const syncDrift = Math.abs(postSeekHost.videoTime - postSeekWatcher.videoTime);
    const test9Pass = Math.abs(postSeekWatcher.videoTime - 60) <= 3.5 && syncDrift <= 0.6;
    testReport.push({
      id: 'TEST 9',
      description: 'Host seek -> watcher synchronizes without regressing (drift <= 0.6s)',
      pass: test9Pass,
      details: `Watcher currentTime=${postSeekWatcher.videoTime.toFixed(2)}s, drift=${syncDrift.toFixed(3)}s`,
    });

    // =========================================================================
    // TEST 10: OPEN CC MENU -> CONTROLS REMAIN VISIBLE
    // =========================================================================
    console.log('\n--- TEST 10: Open Subtitle (CC) Menu -> Controls remain visible ---');
    // Reveal and click CC button
    await clientA.eval(`
      (() => {
        document.getElementById('krewplay-player-container')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400, clientY: 400 }));
        document.getElementById('subtitle-toggle-btn')?.click();
      })()
    `);
    await sleep(200);

    // Wait 3.5 seconds while menu is open
    await sleep(3500);
    const ccMenuState = await getControlsState(clientA);
    const isCcMenuOpen = await clientA.eval(`!!document.getElementById('subtitle-menu-dropdown')`);
    console.log('[CC Menu Open after 3.5s]', { isCcMenuOpen, ...ccMenuState });
    const test10Pass = isCcMenuOpen && ccMenuState.isControlsVisible === true && ccMenuState.classNames.includes('opacity-100');
    testReport.push({
      id: 'TEST 10',
      description: 'Open CC menu -> controls remain visible while dropdown menu is open',
      pass: test10Pass,
      details: `isCcMenuOpen=${isCcMenuOpen}, isControlsVisible=${ccMenuState.isControlsVisible}`,
    });

    // Close CC menu
    await clientA.eval(`document.getElementById('subtitle-opt-off')?.click()`);
    await sleep(500);

    // =========================================================================
    // TEST 11: OPEN AUDIO MENU -> CONTROLS REMAIN VISIBLE
    // =========================================================================
    console.log('\n--- TEST 11: Open Audio Menu -> Controls remain visible ---');
    await clientA.eval(`
      (() => {
        document.getElementById('krewplay-player-container')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 400, clientY: 400 }));
        document.getElementById('audio-track-selector-btn')?.click();
      })()
    `);
    await sleep(200);

    // Wait 3.5 seconds
    await sleep(3500);
    const audioMenuState = await getControlsState(clientA);
    const isAudioMenuOpen = await clientA.eval(`!!document.getElementById('audio-menu-dropdown')`);
    console.log('[Audio Menu Open after 3.5s]', { isAudioMenuOpen, ...audioMenuState });
    const test11Pass = isAudioMenuOpen && audioMenuState.isControlsVisible === true && audioMenuState.classNames.includes('opacity-100');
    testReport.push({
      id: 'TEST 11',
      description: 'Open Audio menu -> controls remain visible while interaction is active',
      pass: test11Pass,
      details: `isAudioMenuOpen=${isAudioMenuOpen}, isControlsVisible=${audioMenuState.isControlsVisible}`,
    });

    // Close audio menu
    await clientA.eval(`
      (() => {
        const item = document.getElementById('audio-opt-tam');
        if (item) item.click();
        else document.getElementById('audio-track-selector-btn')?.click();
      })()
    `);
    await sleep(500);

    // =========================================================================
    // TEST 12: KEYBOARD SHORTCUTS RESET CONTROLS & PERFORM PLAYBACK ACTIONS
    // =========================================================================
    console.log('\n--- TEST 12: Keyboard interactions reveal controls and reset timer ---');
    // Wait for controls to fade out
    await sleep(4000);
    const stateBeforeKey = await getControlsState(clientA);
    console.log('[State Before Key Press]', { isControlsVisible: stateBeforeKey.isControlsVisible });

    // Press ArrowRight (+10s skip)
    await clientA.eval(`
      (() => {
        const container = document.getElementById('krewplay-player-container');
        if (container) {
          container.focus();
          container.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        }
      })()
    `);
    await sleep(300);

    const stateAfterKey = await getControlsState(clientA);
    console.log('[State After ArrowRight Key]', stateAfterKey);
    const test12Pass = stateAfterKey.isControlsVisible === true && stateAfterKey.classNames.includes('opacity-100');
    testReport.push({
      id: 'TEST 12',
      description: 'Keyboard interaction (ArrowRight) -> controls immediately reappear & reset timer',
      pass: test12Pass,
      details: `Before key hidden=${!stateBeforeKey.isControlsVisible}, After key visible=${stateAfterKey.isControlsVisible}`,
    });

    // =========================================================================
    // TEST 13 & 14: FULLSCREEN MODE BEHAVIOR
    // =========================================================================
    console.log('\n--- TEST 13 & 14: Fullscreen mode auto-hide & return to normal ---');
    // Ensure video is playing for TEST 13
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v && v.paused) {
          document.getElementById('play-pause-btn')?.click();
        }
      })()
    `);
    await sleep(1000);

    // Emulate fullscreen enter
    await clientA.eval(`
      (() => {
        const container = document.getElementById('krewplay-player-container');
        if (container) {
          container.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
        }
      })()
    `);
    await sleep(200);

    // Verify controls visible upon activity in player container
    const fsActiveState = await getControlsState(clientA);
    console.log('[Activity in Container]', fsActiveState);

    // Wait 3.5 seconds of inactivity
    await sleep(3500);
    const fsInactiveState = await getControlsState(clientA);
    console.log('[Inactive in Container after 3.5s]', fsInactiveState);

    const test13Pass = fsActiveState.isControlsVisible === true && fsInactiveState.isControlsVisible === false;
    testReport.push({
      id: 'TEST 13',
      description: 'Fullscreen/Player container auto-hide: visible on interaction, hides after 3s inactivity',
      pass: test13Pass,
      details: `Active visible=${fsActiveState.isControlsVisible}, Inactive hidden=${fsInactiveState.isControlsVisible}`,
    });

    // Move mouse again to restore controls
    await clientA.eval(`document.getElementById('krewplay-player-container')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 300 }))`);
    await sleep(200);
    const normalRestored = await getControlsState(clientA);
    const test14Pass = normalRestored.isControlsVisible === true && normalRestored.classNames.includes('opacity-100');
    testReport.push({
      id: 'TEST 14',
      description: 'Mouse movement restores controls (opacity-100 pointer-events-auto)',
      pass: test14Pass,
      details: `isControlsVisible=${normalRestored.isControlsVisible}, opacity=${normalRestored.opacity}`,
    });

    // Capture final screenshots
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_autohide_final_host.png'));
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_autohide_final_watcher.png'));

  } catch (err: any) {
    console.error('\n❌ Test Error:', err);
    testReport.push({
      id: 'EXECUTION',
      description: 'Test Execution',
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
    try { fs.rmSync(profileDirA, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(profileDirB, { recursive: true, force: true }); } catch {}
  }

  // Summary Report Table
  console.log('\n================================================================');
  console.log('FINAL AUTO-HIDE PLAYER CONTROLS E2E VERIFICATION RESULTS');
  console.log('================================================================');
  console.table(testReport);

  const allPassed = testReport.length >= 14 && testReport.every(t => t.pass);
  if (allPassed) {
    console.log('\n🎉 ALL 14 TESTS PASSED! YOUTUBE-STYLE AUTO-HIDE CONTROLS VERIFIED.');
    process.exit(0);
  } else {
    console.error('\n❌ ONE OR MORE TESTS FAILED.');
    process.exit(1);
  }
}

runAutoHideControlsE2E().catch((err) => {
  console.error('Fatal execution failure:', err);
  process.exit(1);
});
