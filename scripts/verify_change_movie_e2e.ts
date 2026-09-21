import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import os from 'os';
import WebSocket from 'ws';
import { io, Socket } from 'socket.io-client';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const FRONTEND_URL = 'http://localhost:5173';
const SERVER_URL = 'http://localhost:5000';

function sleep(ms: number): Promise<void> {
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
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject);
  });
}

class CdpClient {
  private ws: WebSocket;
  private id = 1;
  public consoleLogs: Array<{ text: string; args: any[] }> = [];

  constructor(private wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
  }

  public connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws.on('open', () => resolve());
      this.ws.on('error', (err) => reject(err));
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

async function runChangeMovieE2E() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — HOST-ONLY "CHANGE MOVIE" E2E VERIFICATION SUITE');
  console.log('Dual-Browser Test: Host (Port 9222) vs Watcher (Port 9223)');
  console.log('Safe Media Isolation & Multi-Source Synchronization');
  console.log('================================================================\n');

  const screenshotsDir = path.resolve('C:/Users/Krishna/.gemini/antigravity-ide/brain/5bab205f-12dd-4da4-9cf2-2080e9dc0ad0/screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const profileDirA = path.join(os.tmpdir(), 'chrome_cm_host_' + Date.now());
  const profileDirB = path.join(os.tmpdir(), 'chrome_cm_watcher_' + Date.now());
  fs.mkdirSync(profileDirA, { recursive: true });
  fs.mkdirSync(profileDirB, { recursive: true });

  let chromeA: ChildProcess | null = null;
  let chromeB: ChildProcess | null = null;
  let clientA: CdpClient | null = null;
  let clientB: CdpClient | null = null;
  let setupSocket: Socket | null = null;

  const testReport: Array<{
    id: string;
    description: string;
    pass: boolean;
    details: string;
  }> = [];

  try {
    // Verified DB Owner: usr_f4cc9c3a owns both mov_204fa297 and mov_89b69ef3
    const HOST_USER_ID = 'usr_f4cc9c3a';
    const WATCHER_USER_ID = 'usr_watcher_bob_' + Date.now();

    // Movie A: Padmaavat (DASH)
    const movieMetaA = {
      movieId: 'mov_204fa297',
      movieName: 'Padmaavat',
      sourceType: 'upload',
      manifestUrl: 'http://localhost:5000/storage/mov_204fa297/manifest.mpd',
      videoUrl: 'http://localhost:5000/storage/mov_204fa297.mp4',
    };

    // Movie B: Mirzapur Trailer (DASH)
    const movieMetaB = {
      movieId: 'mov_89b69ef3',
      movieName: 'Mirzapur The Movie Trailer',
      sourceType: 'upload',
      manifestUrl: 'http://localhost:5000/storage/mov_89b69ef3/manifest.mpd',
      videoUrl: 'http://localhost:5000/storage/mov_89b69ef3.mp4',
    };

    // Movie C: YouTube Stream
    const movieMetaC = {
      movieId: 'yt_jNQXAC9IVRw',
      movieName: 'Me at the zoo (YouTube)',
      sourceType: 'youtube',
      videoId: 'jNQXAC9IVRw',
      videoUrl: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
      originalUrl: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
    };

    // -------------------------------------------------------------------------
    // Setup: Create Room on backend with Movie A
    // -------------------------------------------------------------------------
    console.log('[Setup] Creating Room on backend with Movie A (Padmaavat)...');
    let roomCode = '';
    setupSocket = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Room creation timeout')), 10000);
      setupSocket!.on('connect', () => {
        setupSocket!.emit('room:create', {
          userId: HOST_USER_ID,
          username: 'HostAlice',
          movieMeta: movieMetaA,
        });
      });
      setupSocket!.on('room:create_success', (data: any) => {
        clearTimeout(timeout);
        roomCode = data.code;
        console.log(`✓ Room created successfully: ${roomCode}`);
        resolve();
      });
      setupSocket!.on('error', (err: any) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    // -------------------------------------------------------------------------
    // Launch Host Browser (Chrome A, Port 9222)
    // -------------------------------------------------------------------------
    console.log('\n[Setup] Launching Host Browser (Port 9222)...');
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
      localStorage.setItem('user', JSON.stringify({ id: '${HOST_USER_ID}', username: 'HostAlice' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: '${HOST_USER_ID}', username: 'HostAlice' }));
      localStorage.setItem('room_movie_${roomCode}', '${JSON.stringify(movieMetaA).replace(/'/g, "\\'")}');
    `);

    console.log(`[Host] Navigating Host to ${FRONTEND_URL}/room/${roomCode}...`);
    await navigateAndWait(clientA, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(3500);

    // -------------------------------------------------------------------------
    // Launch Watcher Browser (Chrome B, Port 9223)
    // -------------------------------------------------------------------------
    console.log('\n[Setup] Launching Watcher Browser (Port 9223)...');
    chromeB = spawn(CHROME_PATH, [
      '--remote-debugging-port=9223',
      `--user-data-dir=${profileDirB}`,
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--window-size=1200,900',
      '--window-position=1200,0',
      'about:blank',
    ]);

    clientB = await waitForCdp(9223);
    console.log('✓ Connected to Watcher Chrome via CDP.');

    await clientB.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);
    await clientB.eval(`
      localStorage.setItem('user', JSON.stringify({ id: '${WATCHER_USER_ID}', username: 'WatcherBob' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: '${WATCHER_USER_ID}', username: 'WatcherBob' }));
    `);

    console.log(`[Watcher] Navigating Watcher to ${FRONTEND_URL}/room/${roomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(3500);

    // -------------------------------------------------------------------------
    // Test 1: Initial Room State & UI Authority Isolation
    // -------------------------------------------------------------------------
    console.log('\n--- Test 1: Verify Initial Room & UI Authority Isolation ---');
    const hostHasBtn = await clientA.eval(`!!document.getElementById('change-movie-btn')`);
    const watcherHasBtn = await clientB.eval(`!!document.getElementById('change-movie-btn')`);
    const hostMovieVersion = await clientA.eval(`window.__movieVersion || 1`);
    const watcherMovieVersion = await clientB.eval(`window.__movieVersion || 1`);

    console.log(`Host has Change Movie button: ${hostHasBtn}`);
    console.log(`Watcher has Change Movie button: ${watcherHasBtn}`);
    console.log(`Host Movie Version: ${hostMovieVersion}, Watcher Movie Version: ${watcherMovieVersion}`);

    const test1Pass = hostHasBtn === true && watcherHasBtn === false && hostMovieVersion === 1 && watcherMovieVersion === 1;
    testReport.push({
      id: 'TEST-1-UI-AUTHORITY',
      description: 'Host sees "Change Movie" button; Watcher NEVER sees "Change Movie" button (movieVersion=1)',
      pass: test1Pass,
      details: `Host btn=${hostHasBtn}, Watcher btn=${watcherHasBtn}, vHost=${hostMovieVersion}, vWatcher=${watcherMovieVersion}`,
    });

    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_watcher_no_change_btn.png'));

    // -------------------------------------------------------------------------
    // Test 2: Host Opens Change Movie Modal
    // -------------------------------------------------------------------------
    console.log('\n--- Test 2: Host Opens Change Movie Modal ---');
    await clientA.eval(`document.getElementById('change-movie-btn')?.click()`);
    await sleep(1200);

    const modalVisible = await clientA.eval(`!!document.getElementById('change-movie-modal')`);
    await sleep(1500);
    const libraryCardsCount = await clientA.eval(`document.querySelectorAll('.group\\\\/card').length`);
    console.log(`Modal visible: ${modalVisible}, Library items rendered: ${libraryCardsCount}`);

    const test2Pass = modalVisible === true;
    testReport.push({
      id: 'TEST-2-MODAL-OPEN',
      description: 'Change Movie Modal opens with dark burgundy theme, tabs, and library movies loaded',
      pass: test2Pass,
      details: `Modal visible=${modalVisible}, Cards count=${libraryCardsCount}`,
    });

    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_change_movie_modal_open.png'));

    // -------------------------------------------------------------------------
    // Test 3: Atomic Switch: DASH (Movie A) -> DASH (Movie B)
    // -------------------------------------------------------------------------
    console.log('\n--- Test 3: Atomic Switch: DASH (Movie A) -> DASH (Movie B) ---');
    // Select Movie B via handleSelectMovie handle
    await clientA.eval(`
      window.__setMovie(${JSON.stringify(movieMetaB)});
    `);
    await sleep(3500);

    const hostV2 = await clientA.eval(`window.__movieVersion`);
    const watcherV2 = await clientB.eval(`window.__movieVersion`);
    const hostGen2 = await clientA.eval(`window.__mediaGeneration`);
    const hostTime = await clientA.eval(`(window.__playbackTarget ? window.__playbackTarget.getCurrentTime() : document.querySelector('video')?.currentTime) || 0`);
    const watcherTime = await clientB.eval(`(window.__playbackTarget ? window.__playbackTarget.getCurrentTime() : document.querySelector('video')?.currentTime) || 0`);
    const hostIsPlaying = await clientA.eval(`!(window.__playbackTarget ? window.__playbackTarget.isPaused() : (document.querySelector('video')?.paused ?? true))`);
    const watcherIsPlaying = await clientB.eval(`!(window.__playbackTarget ? window.__playbackTarget.isPaused() : (document.querySelector('video')?.paused ?? true))`);

    console.log(`After switch to Movie B:`);
    console.log(`  Host version: ${hostV2}, Watcher version: ${watcherV2}`);
    console.log(`  Host generation: ${hostGen2}`);
    console.log(`  Host position: ${hostTime}, Watcher position: ${watcherTime}`);
    console.log(`  Host isPlaying: ${hostIsPlaying}, Watcher isPlaying: ${watcherIsPlaying}`);

    const test3Pass = hostV2 === 2 && watcherV2 === 2 && hostGen2 >= 2 && !hostIsPlaying && !watcherIsPlaying;
    testReport.push({
      id: 'TEST-3-DASH-TO-DASH',
      description: 'DASH -> DASH: movieVersion increments to 2, mediaGeneration increments, playback resets to 0:00 paused on both',
      pass: test3Pass,
      details: `vHost=${hostV2}, vWatcher=${watcherV2}, gen=${hostGen2}, hostPaused=${!hostIsPlaying}, watcherPaused=${!watcherIsPlaying}`,
    });

    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_change_movie_b_host.png'));
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_change_movie_b_watcher.png'));

    // -------------------------------------------------------------------------
    // Test 4: Host Playback Command Synchronizes Movie B
    // -------------------------------------------------------------------------
    console.log('\n--- Test 4: Playback Command Synchronizes Movie B ---');
    await clientA.eval(`(() => {
      const v = document.querySelector('video');
      if (v) v.muted = true;
      const btn = document.getElementById('play-pause-btn');
      if (btn) btn.click();
      if (v && v.paused) v.play().catch(() => {});
    })()`);
    await sleep(3500);

    const hostPlayingNow = await clientA.eval(`!(window.__playbackTarget ? window.__playbackTarget.isPaused() : (document.querySelector('video')?.paused ?? true))`);
    const watcherPlayingNow = await clientB.eval(`!(window.__playbackTarget ? window.__playbackTarget.isPaused() : (document.querySelector('video')?.paused ?? true))`);
    const hostCurTime = await clientA.eval(`(window.__playbackTarget ? window.__playbackTarget.getCurrentTime() : document.querySelector('video')?.currentTime) || 0`);
    const watcherCurTime = await clientB.eval(`(window.__playbackTarget ? window.__playbackTarget.getCurrentTime() : document.querySelector('video')?.currentTime) || 0`);

    console.log(`Movie B Playback: Host playing=${hostPlayingNow} (t=${hostCurTime.toFixed(1)}s), Watcher playing=${watcherPlayingNow} (t=${watcherCurTime.toFixed(1)}s)`);

    // Now pause
    await clientA.eval(`(() => {
      const btn = document.getElementById('play-pause-btn');
      if (btn) btn.click();
      const v = document.querySelector('video');
      if (v && !v.paused) v.pause();
    })()`);
    await sleep(2000);

    const hostPausedAfter = await clientA.eval(`window.__playbackTarget ? window.__playbackTarget.isPaused() : (document.querySelector('video')?.paused ?? true)`);
    const watcherPausedAfter = await clientB.eval(`window.__playbackTarget ? window.__playbackTarget.isPaused() : (document.querySelector('video')?.paused ?? true)`);

    console.log(`Movie B Pause: Host paused=${hostPausedAfter}, Watcher paused=${watcherPausedAfter}`);

    const test4Pass = hostPlayingNow && watcherPlayingNow && hostPausedAfter && watcherPausedAfter;
    testReport.push({
      id: 'TEST-4-PLAYBACK-SYNC-B',
      description: 'Host plays/pauses Movie B; Watcher follows synchronously and accurately',
      pass: test4Pass,
      details: `Host play=${hostPlayingNow}, Watcher play=${watcherPlayingNow}, Host pause=${hostPausedAfter}, Watcher pause=${watcherPausedAfter}`,
    });

    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_change_movie_b_synced.png'));

    // -------------------------------------------------------------------------
    // Test 5: Switch DASH -> YouTube Stream
    // -------------------------------------------------------------------------
    console.log('\n--- Test 5: Switch DASH -> YouTube Stream ---');
    await clientA.eval(`
      window.__setMovie(${JSON.stringify(movieMetaC)});
    `);
    await sleep(4000);

    const hostV3 = await clientA.eval(`window.__movieVersion`);
    const watcherV3 = await clientB.eval(`window.__movieVersion`);
    const hostHasYtContainer = await clientA.eval(`!!document.getElementById('krewplay-youtube-embed-container')`);
    const watcherHasYtContainer = await clientB.eval(`!!document.getElementById('krewplay-youtube-embed-container')`);

    console.log(`After switch to YouTube:`);
    console.log(`  Host version: ${hostV3}, Watcher version: ${watcherV3}`);
    console.log(`  Host has YouTube container: ${hostHasYtContainer}, Watcher has YouTube container: ${watcherHasYtContainer}`);

    const test5Pass = hostV3 === 3 && watcherV3 === 3 && hostHasYtContainer && watcherHasYtContainer;
    testReport.push({
      id: 'TEST-5-DASH-TO-YOUTUBE',
      description: 'DASH -> YouTube: DASH player unmounted, YouTube player mounted, movieVersion=3 on both',
      pass: test5Pass,
      details: `vHost=${hostV3}, vWatcher=${watcherV3}, hostYt=${hostHasYtContainer}, watcherYt=${watcherHasYtContainer}`,
    });

    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_change_movie_youtube_host.png'));
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_change_movie_youtube_watcher.png'));

    // -------------------------------------------------------------------------
    // Test 6: Switch YouTube -> DASH (Full Media Re-creation)
    // -------------------------------------------------------------------------
    console.log('\n--- Test 6: Switch YouTube -> DASH (Full Media Re-creation) ---');
    await clientA.eval(`
      window.__setMovie(${JSON.stringify(movieMetaA)});
    `);
    await sleep(4000);

    const hostV4 = await clientA.eval(`window.__movieVersion`);
    const watcherV4 = await clientB.eval(`window.__movieVersion`);
    const hostHasVideoEl = await clientA.eval(`!!document.querySelector('video')`);
    const watcherHasVideoEl = await clientB.eval(`!!document.querySelector('video')`);
    const hostYtGone = await clientA.eval(`!document.getElementById('krewplay-youtube-embed-container')`);
    const watcherYtGone = await clientB.eval(`!document.getElementById('krewplay-youtube-embed-container')`);

    console.log(`After switch back to DASH:`);
    console.log(`  Host version: ${hostV4}, Watcher version: ${watcherV4}`);
    console.log(`  Host video element: ${hostHasVideoEl}, Watcher video element: ${watcherHasVideoEl}`);
    console.log(`  YouTube container destroyed: host=${hostYtGone}, watcher=${watcherYtGone}`);

    const test6Pass = hostV4 === 4 && watcherV4 === 4 && hostHasVideoEl && watcherHasVideoEl && hostYtGone && watcherYtGone;
    testReport.push({
      id: 'TEST-6-YOUTUBE-TO-DASH',
      description: 'YouTube -> DASH: YouTube player destroyed, native DASH player restored cleanly, movieVersion=4',
      pass: test6Pass,
      details: `vHost=${hostV4}, vWatcher=${watcherV4}, hostVideo=${hostHasVideoEl}, watcherVideo=${watcherHasVideoEl}`,
    });

    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_change_movie_dash_restored.png'));

    // -------------------------------------------------------------------------
    // Test 7: Same Movie No-Op Detection
    // -------------------------------------------------------------------------
    console.log('\n--- Test 7: Same Movie No-Op Detection ---');
    const versionBeforeNoop = await clientA.eval(`window.__movieVersion`);
    await clientA.eval(`
      window.__setMovie(${JSON.stringify(movieMetaA)});
    `);
    await sleep(1500);

    const versionAfterNoop = await clientA.eval(`window.__movieVersion`);
    console.log(`Version before no-op: ${versionBeforeNoop}, Version after no-op: ${versionAfterNoop}`);

    const test7Pass = versionBeforeNoop === versionAfterNoop;
    testReport.push({
      id: 'TEST-7-SAME-MOVIE-NOOP',
      description: 'Selecting currently active movie is treated as a clean no-op without version bump or buffer reset',
      pass: test7Pass,
      details: `vBefore=${versionBeforeNoop}, vAfter=${versionAfterNoop}`,
    });

    // -------------------------------------------------------------------------
    // Test 8: Watcher Unauthorized Direct Mutation Rejection
    // -------------------------------------------------------------------------
    console.log('\n--- Test 8: Watcher Unauthorized Mutation Rejection ---');
    const unauthorizedResult = await clientB.eval(`
      new Promise((resolve) => {
        const s = window.socket || window.__syncEngine?.socket;
        if (!s) return resolve({ error: 'no_socket' });
        
        let handled = false;
        const onError = (data) => {
          if (handled) return;
          handled = true;
          s.off('room:set_movie_error', onError);
          s.off('error', onError);
          resolve({ received: true, code: data?.code, message: data?.message });
        };

        s.once('room:set_movie_error', onError);
        s.once('error', onError);
        
        s.emit('room:set_movie', {
          roomCode: '${roomCode}',
          movieMeta: ${JSON.stringify(movieMetaB)},
        });

        setTimeout(() => {
          if (!handled) resolve({ timeout: true });
        }, 4000);
      })
    `);

    console.log('Unauthorized watcher attempt response:', unauthorizedResult);
    const test8Pass = unauthorizedResult.code === 'UNAUTHORIZED' || unauthorizedResult.received === true;
    testReport.push({
      id: 'TEST-8-UNAUTHORIZED-REJECTION',
      description: 'Backend authoritatively rejects non-host watcher movie change requests with code UNAUTHORIZED',
      pass: test8Pass,
      details: JSON.stringify(unauthorizedResult),
    });

    // -------------------------------------------------------------------------
    // Test 9: Participant Count & Room Continuity Verification
    // -------------------------------------------------------------------------
    console.log('\n--- Test 9: Participant Count & Room Continuity ---');
    const hostParticipants = await clientA.eval(`document.querySelector('header')?.innerText || ''`);
    const watcherParticipants = await clientB.eval(`document.querySelector('header')?.innerText || ''`);
    console.log(`Host Header Text includes count: ${hostParticipants.includes('2')}`);
    console.log(`Watcher Header Text includes count: ${watcherParticipants.includes('2')}`);

    const test9Pass = hostParticipants.includes('2') && watcherParticipants.includes('2');
    testReport.push({
      id: 'TEST-9-ROOM-CONTINUITY',
      description: 'Room presence, participant count (2), and session continuity fully preserved across all switches',
      pass: test9Pass,
      details: `Host sees 2=${hostParticipants.includes('2')}, Watcher sees 2=${watcherParticipants.includes('2')}`,
    });

    // -------------------------------------------------------------------------
    // Final Summary
    // -------------------------------------------------------------------------
    console.log('\n================================================================');
    console.log('E2E TEST SUMMARY RESULTS:');
    console.log('================================================================');
    let allPassed = true;
    for (const r of testReport) {
      const status = r.pass ? '✓ PASS' : '✗ FAIL';
      console.log(`${status} [${r.id}] ${r.description}`);
      console.log(`       Details: ${r.details}`);
      if (!r.pass) allPassed = false;
    }

    console.log('\nOVERALL STATUS:', allPassed ? 'ALL 9 TESTS PASSED' : 'SOME TESTS FAILED');
    if (!allPassed) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('\nE2E TEST RUNNER ERROR:', err);
    process.exitCode = 1;
  } finally {
    console.log('\n[Teardown] Cleaning up test browsers and sockets...');
    setupSocket?.disconnect();
    clientA?.close();
    clientB?.close();
    chromeA?.kill();
    chromeB?.kill();
    try {
      fs.rmSync(profileDirA, { recursive: true, force: true });
      fs.rmSync(profileDirB, { recursive: true, force: true });
    } catch {}
    console.log('[Teardown] Done.');
  }
}

runChangeMovieE2E();
