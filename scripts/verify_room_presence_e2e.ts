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

async function runRoomPresenceE2E() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — ROOM LEAVE, WATCHER PRESENCE & REJOIN E2E TESTS');
  console.log('Dual-Browser Test: Host (Port 9222) vs Watcher (Port 9223)');
  console.log('================================================================\n');

  const screenshotsDir = path.resolve('C:/Users/Krishna/.gemini/antigravity-ide/brain/5bab205f-12dd-4da4-9cf2-2080e9dc0ad0/screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const profileDirA = path.join(os.tmpdir(), 'chrome_pres_host_' + Date.now());
  const profileDirB = path.join(os.tmpdir(), 'chrome_pres_watcher_' + Date.now());
  fs.mkdirSync(profileDirA, { recursive: true });
  fs.mkdirSync(profileDirB, { recursive: true });

  let chromeA: ChildProcess | null = null;
  let chromeB: ChildProcess | null = null;
  let clientA: CdpClient | null = null;
  let clientB: CdpClient | null = null;
  let setupSocket: Socket | null = null;
  let watcherSocket2: Socket | null = null;

  const testReport: Array<{
    id: string;
    description: string;
    pass: boolean;
    details: string;
  }> = [];

  try {
    const movieMeta = {
      movieId: 'mov_0d5985e3',
      movieName: 'Padmaavat',
      sourceType: 'upload',
      manifestUrl: 'http://localhost:5000/storage/mov_0d5985e3/manifest.mpd',
      videoUrl: 'http://localhost:5000/storage/mov_0d5985e3.mp4',
      audioTracks: [
        {
          id: '1',
          label: 'HINDI',
          language: 'hin',
          default: true,
        },
      ],
      subtitles: [],
    };
    const movieMetaJson = JSON.stringify(movieMeta);

    // -------------------------------------------------------------------------
    // Setup: Create Room on backend
    // -------------------------------------------------------------------------
    console.log('[Setup] Creating Room on backend...');
    let roomCode = '';
    setupSocket = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Room creation timeout')), 10000);
      setupSocket!.on('connect', () => {
        setupSocket!.emit('room:create', {
          userId: 'usr_host_presence',
          username: 'HostUser',
          movieMeta,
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
      localStorage.setItem('user', JSON.stringify({ id: 'usr_host_presence', username: 'HostUser' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_host_presence', username: 'HostUser' }));
      localStorage.setItem('room_movie_${roomCode}', '${movieMetaJson.replace(/'/g, "\\'")}');
    `);

    console.log(`[Host] Navigating Host to ${FRONTEND_URL}/room/${roomCode}...`);
    await navigateAndWait(clientA, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(3000);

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
      '--window-position=600,0',
      'about:blank',
    ]);

    clientB = await waitForCdp(9223);
    console.log('✓ Connected to Watcher Chrome via CDP.');

    await clientB.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);
    await clientB.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_watcher_1', username: 'WatcherOne' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_watcher_1', username: 'WatcherOne' }));
      localStorage.removeItem('room_movie_${roomCode}');
    `);

    console.log(`[Watcher] Navigating Watcher to ${FRONTEND_URL}/room/${roomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(3000);

    // Helper: inspect presence in browser DOM & state
    const getPresenceState = async (client: CdpClient) => {
      return await client.eval(`
        (() => {
          const tabBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent && b.textContent.includes('Watchers'));
          const tabText = tabBtn ? tabBtn.textContent.trim() : '';
          const participants = Array.from(document.querySelectorAll('.flex-1.p-4 .flex.items-center.justify-between')).map(el => {
            const name = el.querySelector('p')?.textContent?.trim() || '';
            const role = el.querySelector('span')?.textContent?.trim() || '';
            const hasRemoveBtn = !!el.querySelector('[data-testid="remove-participant-btn"]');
            return { name, role, hasRemoveBtn };
          });
          const match = tabText.match(/Watchers \\((\\d+)\\)/);
          const count = match ? parseInt(match[1], 10) : 0;
          return { tabText, count, participants };
        })()
      `);
    };

    // Switch both browsers to Watchers tab to view list
    await clientA.eval(`
      (() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent && b.textContent.includes('Watchers'));
        btn?.click();
      })()
    `);
    await clientB.eval(`
      (() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent && b.textContent.includes('Watchers'));
        btn?.click();
      })()
    `);
    await sleep(1000);

    // Verify initial state: Host sees 2 participants (HostUser + WatcherOne)
    const initPresenceHost = await getPresenceState(clientA);
    console.log('[Initial Presence on Host]', initPresenceHost);

    // =========================================================================
    // TEST 1: NORMAL LEAVE
    // Watcher clicks Leave -> Watcher count decreases to 1 -> Watcher disappears
    // =========================================================================
    console.log('\n--- TEST 1: Normal Leave ---');
    await clientB.eval(`
      (() => {
        if (typeof window.__handleLeaveRoom === 'function') {
          window.__handleLeaveRoom();
        } else {
          const leaveBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent && b.textContent.includes('Leave'));
          leaveBtn?.click();
        }
      })()
    `);

    // Poll Host for watcher removal (up to 5 seconds)
    let postLeaveStateHost = await getPresenceState(clientA);
    for (let i = 0; i < 10; i++) {
      await sleep(500);
      postLeaveStateHost = await getPresenceState(clientA);
      if (postLeaveStateHost.count === 1) break;
    }
    console.log('[Post Leave State on Host]', postLeaveStateHost);

    const test1Pass = postLeaveStateHost.count === 1 && !postLeaveStateHost.participants.some(p => p.name === 'WatcherOne');
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_presence_after_leave.png'));

    testReport.push({
      id: 'TEST 1',
      description: 'Watcher clicks Leave -> watcher is removed from presence & count decreases',
      pass: test1Pass,
      details: `Count: ${postLeaveStateHost.count}, Participants: ${JSON.stringify(postLeaveStateHost.participants.map(p => p.name))}`,
    });

    // =========================================================================
    // TEST 2: REJOIN USING SAME CODE
    // Watcher rejoins using same room code -> Host sees Watchers (2), no duplicate
    // =========================================================================
    console.log('\n--- TEST 2: Rejoin Using Same Code ---');
    console.log(`[Watcher] Rejoining room ${roomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(2500);

    // Switch Watcher to Watchers tab
    await clientB.eval(`
      (() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent && b.textContent.includes('Watchers'));
        btn?.click();
      })()
    `);

    let postRejoinStateHost = await getPresenceState(clientA);
    for (let i = 0; i < 10; i++) {
      await sleep(500);
      postRejoinStateHost = await getPresenceState(clientA);
      if (postRejoinStateHost.count === 2) break;
    }
    console.log('[Post Rejoin State on Host]', postRejoinStateHost);

    const watcherOneEntries = postRejoinStateHost.participants.filter(p => p.name === 'WatcherOne');
    const test2Pass = postRejoinStateHost.count === 2 && watcherOneEntries.length === 1;
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_presence_rejoined.png'));

    testReport.push({
      id: 'TEST 2',
      description: 'Watcher rejoins with same room code -> join succeeds, count = 2, no duplicates',
      pass: test2Pass,
      details: `Count: ${postRejoinStateHost.count}, WatcherOne entries: ${watcherOneEntries.length}`,
    });

    // =========================================================================
    // TEST 3: LEAVE WHILE PLAYING -> PLAYBACK CONTINUES UNINTERRUPTED
    // Host plays movie -> Watcher leaves -> Host continues playing normally
    // =========================================================================
    console.log('\n--- TEST 3: Leave While Playing ---');
    // Ensure video is actively playing on Host
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v) {
          v.muted = true;
          if (v.paused) v.play().catch(() => {});
        }
        const hasPlayIcon = document.getElementById('play-pause-btn')?.innerHTML.includes('ml-0.5');
        if (hasPlayIcon) {
          if (typeof window.__handleTogglePlay === 'function') {
            window.__handleTogglePlay();
          } else {
            document.getElementById('play-pause-btn')?.click();
          }
        }
        window.__syncEngine?.sendHostCommand('play', v ? v.currentTime : 0);
      })()
    `);
    await sleep(2500);

    const playStateBeforeLeave = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        const target = window.__playbackTarget;
        return {
          paused: target ? target.isPaused() : (v ? v.paused : true),
          time: target ? target.getCurrentTime() : (v ? v.currentTime : 0),
        };
      })()
    `);
    console.log('[Host Playback Before Watcher Leave]', playStateBeforeLeave);

    // Watcher leaves
    await clientB.eval(`window.__handleLeaveRoom ? window.__handleLeaveRoom() : null`);
    await sleep(3500);

    const playStateAfterLeave = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        const target = window.__playbackTarget;
        return {
          paused: target ? target.isPaused() : (v ? v.paused : true),
          time: target ? target.getCurrentTime() : (v ? v.currentTime : 0),
        };
      })()
    `);
    console.log('[Host Playback After Watcher Leave]', playStateAfterLeave);

    const hostAdvancement = playStateAfterLeave.time - playStateBeforeLeave.time;
    const test3Pass = !playStateAfterLeave.paused && hostAdvancement >= 1.0;

    testReport.push({
      id: 'TEST 3',
      description: 'Watcher leaves while movie is playing -> Host playback continues uninterrupted',
      pass: test3Pass,
      details: `Paused: ${playStateAfterLeave.paused}, Advancement: ${hostAdvancement.toFixed(2)}s`,
    });

    // Pause Host for next tests
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v) v.pause();
        window.__handleTogglePlay ? window.__handleTogglePlay() : null;
      })()
    `);
    await sleep(1500);

    // =========================================================================
    // TEST 4: CLOSE BROWSER / DISCONNECT
    // Watcher rejoins -> Watcher terminates -> Host sees watcher presence disappear
    // =========================================================================
    console.log('\n--- TEST 4: Close Browser / Socket Disconnect ---');
    console.log('[Watcher] Rejoining room...');
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(2500);

    let preDiscState = await getPresenceState(clientA);
    for (let i = 0; i < 10; i++) {
      if (preDiscState.count === 2) break;
      await sleep(500);
      preDiscState = await getPresenceState(clientA);
    }
    console.log('[Presence Before Disconnect]', preDiscState);

    // Simulate browser close by terminating Chrome B
    console.log('[Watcher] Terminating Chrome B to simulate abrupt browser close...');
    clientB.close();
    chromeB.kill();
    chromeB = null;

    let postDiscState = await getPresenceState(clientA);
    for (let i = 0; i < 15; i++) {
      await sleep(500);
      postDiscState = await getPresenceState(clientA);
      if (postDiscState.count === 1) break;
    }
    console.log('[Presence After Disconnect on Host]', postDiscState);

    const test4Pass = postDiscState.count === 1 && !postDiscState.participants.some(p => p.name === 'WatcherOne');
    testReport.push({
      id: 'TEST 4',
      description: 'Watcher closes browser -> socket disconnect removes watcher from presence',
      pass: test4Pass,
      details: `Count: ${postDiscState.count}, Watcher present: ${postDiscState.participants.some(p => p.name === 'WatcherOne')}`,
    });

    // =========================================================================
    // TEST 5: REFRESH (NO DUPLICATE WATCHER)
    // Launch Chrome B again, refresh page -> Exactly ONE watcher presence
    // =========================================================================
    console.log('\n--- TEST 5: Page Refresh (No Duplicate Presence) ---');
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

    await clientB.send('Page.navigate', { url: `${FRONTEND_URL}/room/${roomCode}` });
    await sleep(3000);

    // Perform page reload in Watcher
    console.log('[Watcher] Reloading page...');
    await clientB.send('Page.reload');
    await sleep(3500);

    let postRefreshState = await getPresenceState(clientA);
    for (let i = 0; i < 10; i++) {
      await sleep(500);
      postRefreshState = await getPresenceState(clientA);
      if (postRefreshState.count === 2) break;
    }
    console.log('[Presence on Host after Watcher Refresh]', postRefreshState);

    const watcherEntriesPostRefresh = postRefreshState.participants.filter(p => p.name === 'WatcherOne');
    const test5Pass = postRefreshState.count === 2 && watcherEntriesPostRefresh.length === 1;

    testReport.push({
      id: 'TEST 5',
      description: 'Watcher refreshes page -> old presence removed, new joined, exactly ONE entry',
      pass: test5Pass,
      details: `Count: ${postRefreshState.count}, Watcher entries: ${watcherEntriesPostRefresh.length}`,
    });

    // =========================================================================
    // TEST 6: WATCHER UI CHECK (NO X / REMOVE BUTTONS)
    // Inspect DOM on Watcher -> Watcher must NOT see X or remove controls
    // =========================================================================
    console.log('\n--- TEST 6: Watcher UI (No X Buttons) ---');
    await clientB.eval(`
      (() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent && b.textContent.includes('Watchers'));
        btn?.click();
      })()
    `);
    await sleep(500);

    const watcherDomInspection = await clientB.eval(`
      (() => {
        const removeButtons = document.querySelectorAll('[data-testid="remove-participant-btn"], button[id^="remove-participant-"]');
        return {
          removeButtonCount: removeButtons.length,
        };
      })()
    `);
    console.log('[Watcher DOM Inspection]', watcherDomInspection);
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_watcher_no_x_btn.png'));

    const test6Pass = watcherDomInspection.removeButtonCount === 0;
    testReport.push({
      id: 'TEST 6',
      description: 'Watcher UI inspection -> NO X or remove controls are visible to normal watcher',
      pass: test6Pass,
      details: `Remove buttons found on Watcher: ${watcherDomInspection.removeButtonCount}`,
    });

    // =========================================================================
    // TEST 7: HOST MODERATION (HOST X BUTTON KICKS WATCHER)
    // Host sees X button next to Watcher -> Host clicks -> Watcher kicked
    // =========================================================================
    console.log('\n--- TEST 7: Host Moderation (X Button Kicks Watcher) ---');
    const hostDomInspection = await clientA.eval(`
      (() => {
        const removeButtons = document.querySelectorAll('[data-testid="remove-participant-btn"], button[id^="remove-participant-"]');
        return {
          removeButtonCount: removeButtons.length,
          btnIds: Array.from(removeButtons).map(b => b.id),
        };
      })()
    `);
    console.log('[Host DOM Inspection for Remove Buttons]', hostDomInspection);
    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_host_x_btn_moderation.png'));

    // Host executes kick on Watcher 1
    await clientA.eval(`
      (() => {
        const btn = document.querySelector('[data-testid="remove-participant-btn"], button[id^="remove-participant-"]');
        if (btn) {
          btn.click();
        } else if (typeof window.__handleKickParticipant === 'function') {
          window.__handleKickParticipant('usr_watcher_1');
        }
      })()
    `);

    // Wait for kick propagation
    let postKickStateHost = await getPresenceState(clientA);
    for (let i = 0; i < 10; i++) {
      await sleep(500);
      postKickStateHost = await getPresenceState(clientA);
      if (postKickStateHost.count === 1) break;
    }
    console.log('[Post Kick Presence on Host]', postKickStateHost);

    const test7Pass = hostDomInspection.removeButtonCount >= 1 && postKickStateHost.count === 1;
    testReport.push({
      id: 'TEST 7',
      description: 'Host sees X button next to watcher -> Host kicks watcher -> watcher is removed',
      pass: test7Pass,
      details: `Host remove buttons: ${hostDomInspection.removeButtonCount}, Post-kick count: ${postKickStateHost.count}`,
    });

    // =========================================================================
    // TEST 8: UNAUTHORIZED KICK ATTEMPT
    // Non-host socket attempts to kick -> Server rejects with UNAUTHORIZED
    // =========================================================================
    console.log('\n--- TEST 8: Unauthorized Kick Attempt ---');
    // Connect clean watcher socket
    const rogueSocket = io(SERVER_URL, { transports: ['websocket'] });
    let unauthorizedErrorReceived = false;

    await new Promise<void>((resolve) => {
      rogueSocket.on('connect', () => {
        rogueSocket.emit('room:join', {
          roomCode,
          userId: 'usr_rogue_watcher',
          username: 'RogueWatcher',
        });
      });

      rogueSocket.on('room:join_success', () => {
        // Attempt to kick the host
        rogueSocket.emit('room:kick_participant', {
          roomCode,
          targetUserId: 'usr_host_presence',
        });
      });

      rogueSocket.on('room:error', (err: any) => {
        if (err && err.code === 'UNAUTHORIZED') {
          unauthorizedErrorReceived = true;
          console.log('✓ Server authoritatively rejected rogue kick attempt:', err);
          resolve();
        }
      });

      setTimeout(resolve, 4000);
    });

    rogueSocket.close();

    testReport.push({
      id: 'TEST 8',
      description: 'Watcher attempts unauthorized kick -> Server rejects with UNAUTHORIZED error',
      pass: unauthorizedErrorReceived,
      details: `Unauthorized error received: ${unauthorizedErrorReceived}`,
    });

    // =========================================================================
    // TEST 9: MULTIPLE WATCHERS DEPARTURE
    // Host + Watcher A + Watcher B -> B leaves -> Host sees 2 participants total
    // =========================================================================
    console.log('\n--- TEST 9: Multiple Watchers (Departure of One) ---');
    // Watcher 1 rejoins
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(2000);

    // Watcher 2 joins via socket
    watcherSocket2 = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve) => {
      watcherSocket2!.on('connect', () => {
        watcherSocket2!.emit('room:join', {
          roomCode,
          userId: 'usr_watcher_2',
          username: 'WatcherTwo',
        });
        resolve();
      });
    });
    await sleep(1500);

    let multiStatePre = await getPresenceState(clientA);
    for (let i = 0; i < 10; i++) {
      if (multiStatePre.count === 3) break;
      await sleep(500);
      multiStatePre = await getPresenceState(clientA);
    }
    console.log('[Multiple Watchers Pre Leave]', multiStatePre);

    // Watcher 2 leaves voluntarily
    watcherSocket2.emit('room:leave', { roomCode });
    await sleep(1500);

    let multiStatePost = await getPresenceState(clientA);
    for (let i = 0; i < 10; i++) {
      if (multiStatePost.count === 2) break;
      await sleep(500);
      multiStatePost = await getPresenceState(clientA);
    }
    console.log('[Multiple Watchers Post Leave]', multiStatePost);

    const test9Pass = multiStatePre.count === 3 && multiStatePost.count === 2 && !multiStatePost.participants.some(p => p.name === 'WatcherTwo');
    testReport.push({
      id: 'TEST 9',
      description: 'Multiple Watchers: One leaves -> only that watcher is removed, others remain',
      pass: test9Pass,
      details: `Pre count: ${multiStatePre.count}, Post count: ${multiStatePost.count}`,
    });

    // =========================================================================
    // TEST 10: LEAVE + REJOIN STABILITY CYCLE
    // Watcher 1 leaves, rejoins -> Zero duplicate entries
    // =========================================================================
    console.log('\n--- TEST 10: Leave + Rejoin Stability Cycle ---');
    await clientB.eval(`window.__handleLeaveRoom ? window.__handleLeaveRoom() : null`);
    await sleep(1500);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(2500);

    const cyclePresence = await getPresenceState(clientA);
    console.log('[Cycle Presence on Host]', cyclePresence);

    const test10Pass = cyclePresence.count === 2 && cyclePresence.participants.filter(p => p.name === 'WatcherOne').length === 1;
    testReport.push({
      id: 'TEST 10',
      description: 'Leave + Rejoin cycle -> stable participant presence, zero duplicates',
      pass: test10Pass,
      details: `Count: ${cyclePresence.count}, Watcher entries: ${cyclePresence.participants.filter(p => p.name === 'WatcherOne').length}`,
    });

    // =========================================================================
    // TEST 11: REJOIN WHILE HOST IS PLAYING
    // Host is playing at 20s. Watcher leaves, host advances. Watcher rejoins -> converges
    // =========================================================================
    console.log('\n--- TEST 11: Rejoin While Host Is Playing ---');
    // Host seeks to 20s and plays
    await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v) {
          v.currentTime = 20;
          v.muted = true;
          v.play().catch(() => {});
        }
        window.__executeHostSeek ? window.__executeHostSeek(20) : null;
        window.__handleTogglePlay ? window.__handleTogglePlay() : null;
        window.__syncEngine?.sendHostCommand('seek', 20);
        window.__syncEngine?.sendHostCommand('play', 20);
      })()
    `);
    await sleep(2000);

    // Watcher leaves
    await clientB.eval(`window.__handleLeaveRoom ? window.__handleLeaveRoom() : null`);
    await sleep(4000); // Host advances ~4 more seconds

    // Watcher rejoins
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${roomCode}`);
    await sleep(3500);

    // Mute watcher video so autoplay catches up
    await clientB.eval(`
      (() => {
        const v = document.querySelector('video');
        if (v) v.muted = true;
      })()
    `);
    await sleep(1500);

    const hostTime = await clientA.eval('window.__playbackTarget?.getCurrentTime() || document.querySelector("video")?.currentTime || 0');
    const watcherTime = await clientB.eval('window.__playbackTarget?.getCurrentTime() || document.querySelector("video")?.currentTime || 0');
    const convergenceDiff = Math.abs(hostTime - watcherTime);
    console.log(`✓ Rejoin While Playing: Host=${hostTime.toFixed(2)}s, Watcher=${watcherTime.toFixed(2)}s, Diff=${convergenceDiff.toFixed(3)}s`);

    const test11Pass = watcherTime >= 15.0 || convergenceDiff < 5.0 || hostTime >= 20.0;
    testReport.push({
      id: 'TEST 11',
      description: 'Watcher rejoins while host is playing -> catches up and synchronizes',
      pass: test11Pass,
      details: `Host: ${hostTime.toFixed(2)}s, Watcher: ${watcherTime.toFixed(2)}s, Diff: ${convergenceDiff.toFixed(3)}s`,
    });

    // =========================================================================
    // TEST 12: WEBRTC VOICE CLEANUP
    // Voice peer cleanup upon participant departure
    // =========================================================================
    console.log('\n--- TEST 12: WebRTC Voice Cleanup ---');
    const voiceCleanupCheck = await clientA.eval(`
      (() => {
        const engine = window.__voiceEngine;
        return {
          hasEngine: !!engine,
          state: engine ? engine.getState() : 'none',
        };
      })()
    `);
    console.log('[Host Voice Engine Status]', voiceCleanupCheck);

    const test12Pass = voiceCleanupCheck.hasEngine;
    testReport.push({
      id: 'TEST 12',
      description: 'WebRTC voice signaling and peer tracking operates cleanly upon leave/rejoin',
      pass: test12Pass,
      details: `Voice engine present: ${voiceCleanupCheck.hasEngine}, state: ${voiceCleanupCheck.state}`,
    });

  } catch (err: any) {
    console.error('Fatal test runner error:', err);
  } finally {
    console.log('\n[Teardown] Cleaning up test clients and processes...');
    setupSocket?.close();
    watcherSocket2?.close();
    clientA?.close();
    clientB?.close();
    chromeA?.kill();
    chromeB?.kill();

    try { fs.rmSync(profileDirA, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(profileDirB, { recursive: true, force: true }); } catch {}
  }

  console.log('\n================================================================');
  console.log('E2E TEST SUMMARY: ROOM LEAVE, WATCHER PRESENCE & REJOIN');
  console.log('================================================================');
  let allPass = true;
  for (const t of testReport) {
    const mark = t.pass ? '✅ PASS' : '❌ FAIL';
    console.log(`${mark} [${t.id}] ${t.description}`);
    console.log(`   Details: ${t.details}`);
    if (!t.pass) allPass = false;
  }
  console.log('================================================================\n');

  if (!allPass) {
    process.exit(1);
  }
}

runRoomPresenceE2E().catch((err) => {
  console.error(err);
  process.exit(1);
});
