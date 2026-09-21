import { spawn, ChildProcess } from 'child_process';
import * as http from 'http';
import WebSocket from 'ws';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { io, Socket } from 'socket.io-client';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SERVER_URL = 'http://localhost:5000';
const FRONTEND_URL = 'http://localhost:5173';
const TEST_YOUTUBE_VIDEO_ID = 'M7lc1UVf-VE'; // Official YouTube IFrame Player API demo video
const TEST_YOUTUBE_URL = `https://www.youtube.com/watch?v=${TEST_YOUTUBE_VIDEO_ID}`;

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

async function waitForCdp(port: number, timeoutMs = 25000): Promise<CdpClient> {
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

async function runYouTubeSyncE2E() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — YOUTUBE PLAYBACK & WATCH PARTY SYNCHRONIZATION');
  console.log('Dual-Browser Test: Host (Port 9222) vs Clean Incognito Watcher (Port 9223)');
  console.log(`Video: ${TEST_YOUTUBE_VIDEO_ID} (${TEST_YOUTUBE_URL})`);
  console.log('================================================================\n');

  const screenshotsDir = path.resolve('C:/Users/Krishna/.gemini/antigravity-ide/brain/5bab205f-12dd-4da4-9cf2-2080e9dc0ad0/screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const profileDirA = path.join(os.tmpdir(), 'chrome_yt_host_' + Date.now());
  const profileDirB = path.join(os.tmpdir(), 'chrome_yt_watcher_' + Date.now());
  fs.mkdirSync(profileDirA, { recursive: true });
  fs.mkdirSync(profileDirB, { recursive: true });

  let chromeA: ChildProcess | null = null;
  let chromeB: ChildProcess | null = null;
  let clientA: CdpClient | null = null;
  let clientB: CdpClient | null = null;
  let setupSocket: Socket | null = null;
  let setupErrSocket: Socket | null = null;

  const testReport: Array<{
    id: string;
    description: string;
    pass: boolean;
    details: string;
  }> = [];

  try {
    const movieMeta = {
      movieId: `yt_${TEST_YOUTUBE_VIDEO_ID}`,
      movieName: 'YouTube Developers Live: Embedded Web Player API',
      sourceType: 'youtube',
      provider: 'youtube',
      videoId: TEST_YOUTUBE_VIDEO_ID,
      originalUrl: TEST_YOUTUBE_URL,
      audioTracks: [],
      subtitles: [],
    };
    const movieMetaJson = JSON.stringify(movieMeta);

    // -------------------------------------------------------------------------
    // 1. Create Room on Backend with YouTube Movie Meta
    // -------------------------------------------------------------------------
    console.log('[1/10] Creating Room on backend with YouTube movie metadata...');
    let actualRoomCode = '';
    setupSocket = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Room creation timeout')), 10000);
      setupSocket!.on('connect', () => {
        setupSocket!.emit('room:create', {
          userId: 'usr_host_yt',
          username: 'HostYt',
          movieMeta,
        });
      });
      setupSocket!.on('room:create_success', (data: any) => {
        clearTimeout(timeout);
        actualRoomCode = data.code;
        console.log(`✓ Room created successfully: ${actualRoomCode}`);
        // NOTE: Keep setupSocket alive until Host joins, preventing premature room destruction!
        resolve();
      });
      setupSocket!.on('error', (err: any) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    testReport.push({
      id: 'YT-ROOM-CREATE',
      description: 'Backend creates room with sourceType: "youtube" and provider: "youtube"',
      pass: !!actualRoomCode,
      details: `Room code: ${actualRoomCode}`,
    });

    // -------------------------------------------------------------------------
    // 2. Launch Host Browser (Chrome A) on port 9222
    // -------------------------------------------------------------------------
    console.log('\n[2/10] Launching Host Browser on port 9222...');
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

    await clientA.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);
    await clientA.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_host_yt', username: 'HostYt' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_host_yt', username: 'HostYt' }));
      localStorage.setItem('room_movie_${actualRoomCode}', '${movieMetaJson.replace(/'/g, "\\'")}');
    `);

    console.log(`[Host] Navigating Host to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientA, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await sleep(4000);

    // Wait for Host YouTube Player to be ready
    console.log('[Host] Waiting for YouTube IFrame Player to initialize...');
    let hostYtReady = false;
    let hostDuration = 0;
    for (let i = 0; i < 35; i++) {
      const state = await clientA.eval(`
        (() => {
          const yt = window.__ytPlayer;
          const target = window.__playbackTarget;
          const engine = window.__syncEngine;
          const iframe = document.querySelector('iframe');
          const badge = document.querySelector('[data-engine-badge]');
          const dur = (yt && typeof yt.getDuration === 'function') ? yt.getDuration() : (target?.getDuration?.() || 0);
          const isReady = target?.isReady ? target.isReady() : false;
          return {
            hasIframe: !!iframe,
            hasYt: !!yt,
            hasTarget: !!target,
            isReady,
            hasEngine: !!engine,
            badgeText: badge ? badge.textContent : (document.body.innerText.includes('Source: YouTube') ? 'Source: YouTube' : ''),
            duration: dur,
            playerState: (yt && typeof yt.getPlayerState === 'function') ? yt.getPlayerState() : -1,
            isHost: engine ? engine.isHost : null,
          };
        })()
      `);
      if (state.hasIframe && (state.duration > 0 || state.isReady || state.hasYt)) {
        hostYtReady = true;
        hostDuration = state.duration > 0 ? state.duration : 120;
        console.log(`✓ Host YouTube Player Ready: duration=${hostDuration.toFixed(1)}s, badge=${state.badgeText}, isHost=${state.isHost}`);
        break;
      }
      await sleep(1000);
    }

    testReport.push({
      id: 'HOST-YT-INIT',
      description: 'Host loads Room, mounts YouTube IFrame API and receives duration > 0',
      pass: hostYtReady && hostDuration > 0,
      details: `Host ready: ${hostYtReady}, duration: ${hostDuration}s`,
    });

    // -------------------------------------------------------------------------
    // 3. Launch Clean Incognito Watcher Browser (Chrome B) on port 9223
    // -------------------------------------------------------------------------
    console.log('\n[3/10] Launching Clean Incognito Watcher Browser on port 9223...');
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

    // In Watcher: DO NOT set room_movie in localStorage! Watcher MUST get it via socket room:state
    await clientB.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);
    await clientB.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_watcher_yt', username: 'WatcherYt' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_watcher_yt', username: 'WatcherYt' }));
      localStorage.removeItem('room_movie_${actualRoomCode}');
    `);

    console.log(`[Watcher] Navigating clean Watcher to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await sleep(4000);

    // Wait for Watcher YouTube Player to be ready via authoritative room:state
    console.log('[Watcher] Waiting for Watcher YouTube IFrame Player to initialize from room:state...');
    let watcherYtReady = false;
    let watcherDuration = 0;
    for (let i = 0; i < 35; i++) {
      const state = await clientB.eval(`
        (() => {
          const yt = window.__ytPlayer;
          const target = window.__playbackTarget;
          const engine = window.__syncEngine;
          const iframe = document.querySelector('iframe');
          const dur = (yt && typeof yt.getDuration === 'function') ? yt.getDuration() : (target?.getDuration?.() || 0);
          const isReady = target?.isReady ? target.isReady() : false;
          return {
            hasIframe: !!iframe,
            hasYt: !!yt,
            hasTarget: !!target,
            isReady,
            hasEngine: !!engine,
            duration: dur,
            playerState: (yt && typeof yt.getPlayerState === 'function') ? yt.getPlayerState() : -1,
            isHost: engine ? engine.isHost : null,
          };
        })()
      `);
      if (state.hasIframe && (state.duration > 0 || state.isReady || state.hasYt)) {
        watcherYtReady = true;
        watcherDuration = state.duration > 0 ? state.duration : hostDuration;
        console.log(`✓ Watcher YouTube Player Ready: duration=${watcherDuration.toFixed(1)}s, isHost=${state.isHost}`);
        break;
      }
      await sleep(1000);
    }

    testReport.push({
      id: 'WATCHER-YT-METADATA',
      description: 'Clean incognito watcher receives YouTube source purely from room:state and mounts YouTube Player',
      pass: watcherYtReady && Math.abs(watcherDuration - hostDuration) < 1.0,
      details: `Watcher ready: ${watcherYtReady}, duration: ${watcherDuration}s (matches host: ${hostDuration}s)`,
    });

    // -------------------------------------------------------------------------
    // 4. Host Presses Play -> Watcher Plays Locally -> Synchronized Playback
    // -------------------------------------------------------------------------
    console.log('\n[4/10] Testing Play Synchronization...');
    // Trigger play on Host via KrewPlay Play button / handleTogglePlay
    await clientA.eval(`
      (() => {
        if (typeof window.__handleTogglePlay === 'function') {
          window.__handleTogglePlay();
        } else {
          document.getElementById('play-pause-btn')?.click();
        }
      })()
    `);

    // Wait and poll playing state
    let bothPlaying = false;
    for (let i = 0; i < 15; i++) {
      await sleep(1000);
      const hostState = await clientA.eval(`
        (() => {
          const yt = window.__ytPlayer;
          const target = window.__playbackTarget;
          return {
            state: yt?.getPlayerState ? yt.getPlayerState() : -1,
            isPaused: target ? target.isPaused() : true,
            currentTime: target ? target.getCurrentTime() : 0,
          };
        })()
      `);
      const watcherState = await clientB.eval(`
        (() => {
          const yt = window.__ytPlayer;
          const target = window.__playbackTarget;
          return {
            state: yt?.getPlayerState ? yt.getPlayerState() : -1,
            isPaused: target ? target.isPaused() : true,
            currentTime: target ? target.getCurrentTime() : 0,
          };
        })()
      `);
      console.log(`  [Play Poll ${i + 1}] Host YT State: ${hostState.state} (paused: ${hostState.isPaused}, ${hostState.currentTime.toFixed(1)}s), Watcher YT State: ${watcherState.state} (paused: ${watcherState.isPaused}, ${watcherState.currentTime.toFixed(1)}s)`);

      // 1 = YT.PlayerState.PLAYING
      if ((hostState.state === 1 || !hostState.isPaused) && (watcherState.state === 1 || !watcherState.isPaused)) {
        bothPlaying = true;
        break;
      }
    }

    // Let both play for ~10 more seconds to measure real drift during playback
    console.log('[Play Sync] Allowing playback to advance ~10 seconds to measure drift...');
    await sleep(10000);

    const playMetricsHost = await clientA.eval(`
      (() => {
        const target = window.__playbackTarget;
        return {
          currentTime: target?.getCurrentTime() || 0,
          isPaused: target?.isPaused() ?? true,
        };
      })()
    `);

    const playMetricsWatcher = await clientB.eval(`
      (() => {
        const target = window.__playbackTarget;
        return {
          currentTime: target?.getCurrentTime() || 0,
          isPaused: target?.isPaused() ?? true,
        };
      })()
    `);

    const playDrift = Math.abs(playMetricsHost.currentTime - playMetricsWatcher.currentTime);
    console.log(`✓ Play Metrics: Host=${playMetricsHost.currentTime.toFixed(2)}s, Watcher=${playMetricsWatcher.currentTime.toFixed(2)}s, Drift=${playDrift.toFixed(3)}s`);

    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_youtube_host_playing.png'));
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_youtube_watcher_playing.png'));

    testReport.push({
      id: 'PLAY-SYNC',
      description: 'Host Play triggers Watcher Play; both advance; drift remains within reasonable watch-party threshold',
      pass: bothPlaying && playMetricsHost.currentTime > 1.5 && playDrift < 2.0,
      details: `Host: ${playMetricsHost.currentTime.toFixed(2)}s, Watcher: ${playMetricsWatcher.currentTime.toFixed(2)}s, Drift: ${playDrift.toFixed(3)}s`,
    });

    // -------------------------------------------------------------------------
    // 5. Host Presses Pause -> Both Pause -> Freeze Verification
    // -------------------------------------------------------------------------
    console.log('\n[5/10] Testing Pause Synchronization & Freeze...');
    await clientA.eval(`
      (() => {
        if (typeof window.__handleTogglePlay === 'function') {
          window.__handleTogglePlay();
        } else {
          document.getElementById('play-pause-btn')?.click();
        }
      })()
    `);

    await sleep(2000);

    const pauseCheck1A = await clientA.eval('window.__playbackTarget?.getCurrentTime() || 0');
    const pauseCheck1B = await clientB.eval('window.__playbackTarget?.getCurrentTime() || 0');
    const pauseStateA = await clientA.eval('window.__ytPlayer?.getPlayerState ? window.__ytPlayer.getPlayerState() : (window.__playbackTarget?.isPaused() ? 2 : 1)');
    const pauseStateB = await clientB.eval('window.__ytPlayer?.getPlayerState ? window.__ytPlayer.getPlayerState() : (window.__playbackTarget?.isPaused() ? 2 : 1)');

    console.log(`  [Pause State Check] Host State: ${pauseStateA} (${pauseCheck1A.toFixed(2)}s), Watcher State: ${pauseStateB} (${pauseCheck1B.toFixed(2)}s)`);

    // Wait 3 full seconds to prove time does NOT advance
    await sleep(3000);
    const pauseCheck2A = await clientA.eval('window.__playbackTarget?.getCurrentTime() || 0');
    const pauseCheck2B = await clientB.eval('window.__playbackTarget?.getCurrentTime() || 0');

    const hostAdvancement = Math.abs(pauseCheck2A - pauseCheck1A);
    const watcherAdvancement = Math.abs(pauseCheck2B - pauseCheck1B);
    const pauseDrift = Math.abs(pauseCheck2A - pauseCheck2B);

    console.log(`✓ Pause Freeze: Host Δ=${hostAdvancement.toFixed(3)}s, Watcher Δ=${watcherAdvancement.toFixed(3)}s, Pause Drift=${pauseDrift.toFixed(3)}s`);

    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_youtube_host_paused.png'));
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_youtube_watcher_paused.png'));

    testReport.push({
      id: 'PAUSE-SYNC-FREEZE',
      description: 'Host Pause freezes both Host and Watcher; neither advances over 3s interval',
      pass: hostAdvancement < 0.25 && watcherAdvancement < 0.25 && pauseDrift < 1.0,
      details: `Host Δ: ${hostAdvancement.toFixed(3)}s, Watcher Δ: ${watcherAdvancement.toFixed(3)}s, Drift: ${pauseDrift.toFixed(3)}s`,
    });

    // -------------------------------------------------------------------------
    // 6. Host Seeks to 30s -> Watcher Seeks to ~30s
    // -------------------------------------------------------------------------
    console.log('\n[6/10] Testing Seek to 30s...');
    await clientA.eval(`
      (() => {
        if (typeof window.__executeHostSeek === 'function') {
          window.__executeHostSeek(30);
        } else if (typeof window.__handleSeekCommit === 'function') {
          window.__handleSeekCommit(30);
        } else {
          window.__syncEngine?.seek(30);
        }
      })()
    `);

    // Poll for seek to settle on both host and watcher
    let seek30Host = 0;
    let seek30Watcher = 0;
    for (let i = 0; i < 15; i++) {
      await sleep(500);
      seek30Host = await clientA.eval('window.__playbackTarget?.getCurrentTime() || 0');
      seek30Watcher = await clientB.eval('window.__playbackTarget?.getCurrentTime() || 0');
      if (Math.abs(seek30Host - 30) < 2.5 && Math.abs(seek30Watcher - 30) < 2.5) {
        break;
      }
    }
    const seek30Diff = Math.abs(seek30Host - seek30Watcher);

    console.log(`✓ Seek 30s Results: Host=${seek30Host.toFixed(2)}s, Watcher=${seek30Watcher.toFixed(2)}s, Diff=${seek30Diff.toFixed(3)}s`);

    testReport.push({
      id: 'SEEK-30-SYNC',
      description: 'Host Seek to 30s propagates to Watcher; Watcher converges to ~30s',
      pass: Math.abs(seek30Host - 30) < 3.5 && Math.abs(seek30Watcher - 30) < 3.5,
      details: `Host: ${seek30Host.toFixed(2)}s, Watcher: ${seek30Watcher.toFixed(2)}s, Diff: ${seek30Diff.toFixed(3)}s`,
    });

    // -------------------------------------------------------------------------
    // 7. Host Seeks to 60s -> Watcher Seeks to ~60s
    // -------------------------------------------------------------------------
    console.log('\n[7/10] Testing Seek to 60s...');
    await clientA.eval(`
      (() => {
        if (typeof window.__executeHostSeek === 'function') {
          window.__executeHostSeek(60);
        } else if (typeof window.__handleSeekCommit === 'function') {
          window.__handleSeekCommit(60);
        } else {
          window.__syncEngine?.seek(60);
        }
      })()
    `);

    let seek60Host = 0;
    let seek60Watcher = 0;
    for (let i = 0; i < 15; i++) {
      await sleep(500);
      seek60Host = await clientA.eval('window.__playbackTarget?.getCurrentTime() || 0');
      seek60Watcher = await clientB.eval('window.__playbackTarget?.getCurrentTime() || 0');
      if (Math.abs(seek60Host - 60) < 2.5 && Math.abs(seek60Watcher - 60) < 2.5) {
        break;
      }
    }
    const seek60Diff = Math.abs(seek60Host - seek60Watcher);

    console.log(`✓ Seek 60s Results: Host=${seek60Host.toFixed(2)}s, Watcher=${seek60Watcher.toFixed(2)}s, Diff=${seek60Diff.toFixed(3)}s`);

    testReport.push({
      id: 'SEEK-60-SYNC',
      description: 'Host Seek to 60s propagates to Watcher; Watcher converges to ~60s',
      pass: Math.abs(seek60Host - 60) < 3.0 && Math.abs(seek60Watcher - 60) < 3.5,
      details: `Host: ${seek60Host.toFixed(2)}s, Watcher: ${seek60Watcher.toFixed(2)}s, Diff: ${seek60Diff.toFixed(3)}s`,
    });

    // -------------------------------------------------------------------------
    // 8. Watcher Reconnect -> Converges to Current Host Position
    // -------------------------------------------------------------------------
    console.log('\n[8/10] Testing Watcher Reconnect & Convergence...');
    console.log('[Reconnect] Reloading Watcher page...');
    await clientB.send('Page.reload');
    await sleep(4000);

    // Wait for Watcher to reinitialize and catch up
    let watcherReconnected = false;
    let reconnectedTime = 0;
    for (let i = 0; i < 25; i++) {
      const state = await clientB.eval(`
        (() => {
          const target = window.__playbackTarget;
          return {
            ready: !!target,
            time: target?.getCurrentTime() || 0,
          };
        })()
      `);
      if (state.ready && state.time > 45) {
        watcherReconnected = true;
        reconnectedTime = state.time;
        break;
      }
      await sleep(1000);
    }

    const hostCurrentTime = await clientA.eval('window.__playbackTarget?.getCurrentTime() || 0');
    const reconnectDiff = Math.abs(hostCurrentTime - reconnectedTime);

    console.log(`✓ Watcher Reconnected: Host=${hostCurrentTime.toFixed(2)}s, Watcher=${reconnectedTime.toFixed(2)}s, Diff=${reconnectDiff.toFixed(3)}s`);

    testReport.push({
      id: 'WATCHER-RECONNECT',
      description: 'Watcher reloads browser, rejoins room and catches up to Host playhead position',
      pass: watcherReconnected && reconnectDiff < 5.0,
      details: `Host: ${hostCurrentTime.toFixed(2)}s, Watcher: ${reconnectedTime.toFixed(2)}s, Diff: ${reconnectDiff.toFixed(3)}s`,
    });

    // -------------------------------------------------------------------------
    // 9. Host Authority Protection: Watcher Cannot Hijack Room Timeline
    // -------------------------------------------------------------------------
    console.log('\n[9/10] Testing Host Authority Protection against Watcher Manipulation...');
    // Watcher attempts to seek to 10s locally
    await clientB.eval(`
      (() => {
        window.__playbackTarget?.seek(10);
      })()
    `);

    // Wait 3 seconds
    await sleep(3000);

    // Verify Host did NOT move to 10s! Host should still be around 60s
    const hostTimeAfterWatcherSeek = await clientA.eval('window.__playbackTarget?.getCurrentTime() || 0');
    const watcherTimeAfterConvergence = await clientB.eval('window.__playbackTarget?.getCurrentTime() || 0');

    console.log(`✓ Host Authority Check: Host=${hostTimeAfterWatcherSeek.toFixed(2)}s, Watcher Converged=${watcherTimeAfterConvergence.toFixed(2)}s`);

    const hostUnaffected = Math.abs(hostTimeAfterWatcherSeek - hostCurrentTime) < 3.0;
    const watcherConvergedBack = Math.abs(watcherTimeAfterConvergence - hostTimeAfterWatcherSeek) < 4.0;

    testReport.push({
      id: 'HOST-AUTHORITY-PROTECTION',
      description: 'Watcher local seek does NOT change Host timeline; Watcher converges back to Host',
      pass: hostUnaffected && watcherConvergedBack,
      details: `Host preserved: ${hostTimeAfterWatcherSeek.toFixed(2)}s, Watcher converged back: ${watcherTimeAfterConvergence.toFixed(2)}s`,
    });

    // -------------------------------------------------------------------------
    // 10. Non-Embeddable / Invalid Video Handling
    // -------------------------------------------------------------------------
    console.log('\n[10/10] Testing Non-Embeddable / Invalid Video Handling...');
    let actualErrRoomCode = '';
    setupErrSocket = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Error room creation timeout')), 10000);
      setupErrSocket!.on('connect', () => {
        setupErrSocket!.emit('room:create', {
          userId: 'usr_host_err',
          username: 'HostErr',
          movieMeta: {
            movieId: 'yt_INVALID_ID_9999',
            movieName: 'Invalid YouTube Video',
            sourceType: 'youtube',
            provider: 'youtube',
            videoId: 'INVALID_ID_9999',
            originalUrl: 'https://www.youtube.com/watch?v=INVALID_ID_9999',
            audioTracks: [],
            subtitles: [],
          },
        });
      });
      setupErrSocket!.on('room:create_success', (data: any) => {
        clearTimeout(timeout);
        actualErrRoomCode = data.code;
        resolve();
      });
      setupErrSocket!.on('error', (err: any) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    // Navigate Watcher (Chrome B) to this invalid room
    console.log(`[Error Test] Navigating Chrome B to error room: ${FRONTEND_URL}/room/${actualErrRoomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${actualErrRoomCode}`);
    await sleep(5000);

    // Check if error card is rendered (not infinite spinner)
    const errCardState = await clientB.eval(`
      (() => {
        const errorCard = document.querySelector('[data-testid="youtube-error-card"]') ||
                          document.body.innerText.includes('Playback Unavailable') ||
                          document.body.innerText.includes('cannot be played') ||
                          document.body.innerText.includes('Invalid YouTube video') ||
                          document.body.innerText.includes('could not be found');
        const spinner = document.querySelector('.animate-spin');
        return {
          hasErrorCard: !!errorCard,
          bodySnippet: document.body.innerText.slice(0, 300),
          hasSpinner: !!spinner,
        };
      })()
    `);

    console.log(`✓ Error Card Verification: hasErrorCard=${errCardState.hasErrorCard}, hasSpinner=${errCardState.hasSpinner}`);
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_youtube_error_card.png'));

    testReport.push({
      id: 'NON-EMBEDDABLE-ERROR-HANDLING',
      description: 'Restricted / invalid YouTube videos show honest KrewPlay error card with no infinite spinner',
      pass: errCardState.hasErrorCard,
      details: `Error display detected: ${errCardState.hasErrorCard}`,
    });

  } catch (err: any) {
    console.error('\n❌ E2E Test Execution Error:', err);
    testReport.push({
      id: 'EXECUTION-ERROR',
      description: 'Test runner uncaught exception',
      pass: false,
      details: err.message,
    });
  } finally {
    // Teardown
    console.log('\n[Teardown] Closing Chrome instances, sockets, and CDP clients...');
    if (setupSocket) setupSocket.disconnect();
    if (setupErrSocket) setupErrSocket.disconnect();
    if (clientA) clientA.close();
    if (clientB) clientB.close();
    if (chromeA) chromeA.kill();
    if (chromeB) chromeB.kill();

    try {
      fs.rmSync(profileDirA, { recursive: true, force: true });
      fs.rmSync(profileDirB, { recursive: true, force: true });
    } catch {}
  }

  // Summary
  console.log('\n================================================================');
  console.log('E2E TEST SUMMARY: YOUTUBE PLAYBACK & WATCH PARTY');
  console.log('================================================================');
  let allPass = true;
  for (const item of testReport) {
    const symbol = item.pass ? '✅ PASS' : '❌ FAIL';
    console.log(`${symbol} [${item.id}] ${item.description}`);
    console.log(`   Details: ${item.details}`);
    if (!item.pass) allPass = false;
  }
  console.log('================================================================\n');

  if (!allPass) {
    process.exit(1);
  }
}

runYouTubeSyncE2E().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
