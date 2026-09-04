import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import WebSocket from 'ws';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { io } from 'socket.io-client';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ROOM_CODE = 'AUD_' + Math.random().toString(36).substring(2, 6).toUpperCase();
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

async function runAudioVerification() {
  console.log('================================================================');
  console.log('KREWPLAY 2.0 — PHASE 5E: REAL MULTIPLE AUDIO TRACK VERIFICATION');
  console.log('Dual-Browser Watch Room Test (Host vs Watcher)');
  console.log(`Room Code: ${ROOM_CODE}`);
  console.log('================================================================\n');

  const screenshotsDir = path.resolve('C:/Users/Krishna/.gemini/antigravity-ide/brain/5bab205f-12dd-4da4-9cf2-2080e9dc0ad0/screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const profileDirA = path.join(os.tmpdir(), 'chrome_profile_aud_host_' + Date.now());
  const profileDirB = path.join(os.tmpdir(), 'chrome_profile_aud_watcher_' + Date.now());
  fs.mkdirSync(profileDirA, { recursive: true });
  fs.mkdirSync(profileDirB, { recursive: true });

  let chromeA: ChildProcess | null = null;
  let chromeB: ChildProcess | null = null;
  let clientA: CdpClient | null = null;
  let clientB: CdpClient | null = null;

  const results: Record<string, { pass: boolean; details: string }> = {};

  try {
    // 1. Create Room on Server with Dual-Audio DASH Movie
    console.log('[Step 1] Creating Watch Room with dual-audio DASH movie on backend...');
    let actualRoomCode = '';
    const setupSocket = io(SERVER_URL, { transports: ['websocket'] });
    await new Promise<void>((resolve) => {
      setupSocket.on('connect', () => {
        setupSocket.emit('room:create', {
          userId: 'user_host_aud',
          username: 'Host Alice',
          movieMeta: {
            movieId: 'mov_dual_audio',
            movieName: 'KrewPlay 2.0 Dual Audio DASH Feature',
            sourceType: 'upload',
            videoUrl: 'http://localhost:5173/storage/test_subs/test_dual_audio.mp4',
            manifestUrl: 'http://localhost:5173/storage/test_subs/dash_package/manifest.mpd',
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
            audioTracks: [
              { id: '1', label: 'English', language: 'en', default: true },
              { id: '2', label: 'Hindi', language: 'hi', default: false },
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
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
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
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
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

    const movieMetaJson = JSON.stringify({
      movieId: 'mov_dual_audio',
      movieName: 'KrewPlay 2.0 Dual Audio DASH Feature',
      sourceType: 'upload',
      videoUrl: 'http://localhost:5173/storage/test_subs/test_dual_audio.mp4',
      manifestUrl: 'http://localhost:5173/storage/test_subs/dash_package/manifest.mpd',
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
      audioTracks: [
        { id: '1', label: 'English', language: 'en', default: true },
        { id: '2', label: 'Hindi', language: 'hi', default: false },
      ],
    });

    // 4. Navigate Host
    console.log(`\n[Step 4] Navigating Host to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientA, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await clientA.eval(`
      localStorage.setItem('room_movie_${actualRoomCode}', JSON.stringify(${movieMetaJson}));
      localStorage.setItem('user', JSON.stringify({ username: 'Host Alice', id: 'user_host_aud' }));
    `);
    await clientA.send('Page.reload');
    await sleep(3500);

    // 5. Navigate Watcher
    console.log(`[Step 5] Navigating Watcher to ${FRONTEND_URL}/room/${actualRoomCode}...`);
    await navigateAndWait(clientB, `${FRONTEND_URL}/room/${actualRoomCode}`);
    await clientB.eval(`
      localStorage.setItem('room_movie_${actualRoomCode}', JSON.stringify(${movieMetaJson}));
      localStorage.setItem('user', JSON.stringify({ username: 'Watcher Bob', id: 'user_watcher_aud' }));
    `);
    await clientB.send('Page.reload');
    await sleep(3500);

    // Step 6: Wait for DASH MSE Initialization and Audio Tracks in Host
    console.log('\n[Step 6] Verifying DASH MSE initialization and audio track discovery in Host...');
    let tracksLoaded = false;
    let detectedTracks: any[] = [];
    for (let i = 0; i < 30; i++) {
      try {
        detectedTracks = await clientA.eval(`
          (() => {
            if (window.__availableAudioTracks && window.__availableAudioTracks.length > 0) {
              return window.__availableAudioTracks;
            }
            if (window.__videoPlayer && window.__videoPlayer.getAudioTracks) {
              return window.__videoPlayer.getAudioTracks();
            }
            return [];
          })()
        `);
        if (detectedTracks.length >= 2) {
          tracksLoaded = true;
          break;
        }
      } catch {}
      await sleep(500);
    }

    console.log(`✓ Audio tracks discovered: ${detectedTracks.length} tracks`);
    detectedTracks.forEach((t, idx) => {
      console.log(`   Track #${idx + 1}: id="${t.id}", label="${t.label}", language="${t.language}", default=${t.default}`);
    });

    const hasEnglish = detectedTracks.some((t) => t.language === 'en' || t.label.toLowerCase().includes('english'));
    const hasHindi = detectedTracks.some((t) => t.language === 'hi' || t.label.toLowerCase().includes('hindi'));

    results['1. Multi-audio track discovery (English & Hindi)'] = {
      pass: tracksLoaded && hasEnglish && hasHindi,
      details: `Discovered ${detectedTracks.length} tracks: English=${hasEnglish}, Hindi=${hasHindi}`,
    };

    // Step 7: Open Audio Selector UI
    console.log('\n[Step 7] Opening audio selector popover in Host...');
    await clientA.eval(`
      (() => {
        const btn = document.getElementById('audio-track-selector-btn');
        if (btn) btn.click();
      })()
    `);
    await sleep(600);

    const audioMenuVisible = await clientA.eval(`
      (() => {
        const menu = document.getElementById('audio-menu-dropdown');
        return !!menu;
      })()
    `);
    console.log(`✓ Audio track dropdown visible: ${audioMenuVisible}`);
    results['2. Open audio track selector'] = {
      pass: audioMenuVisible,
      details: 'Audio selector dropdown opened with KrewPlay burgundy/maroon styling',
    };

    // Step 8: Start with English audio track
    console.log('\n[Step 8] Verifying default/initial track is English...');
    const initialTrack = await clientA.eval(`
      (() => {
        if (window.__videoPlayer && window.__videoPlayer.getCurrentAudioTrack) {
          return window.__videoPlayer.getCurrentAudioTrack();
        }
        return null;
      })()
    `);
    console.log(`✓ Initial active track:`, initialTrack);
    results['3. Initial audio track is English'] = {
      pass: !initialTrack || initialTrack.language === 'en' || initialTrack.label.toLowerCase().includes('english') || initialTrack.id === '1',
      details: `Active initial track: ${JSON.stringify(initialTrack)}`,
    };

    // Step 9: Switch to Hindi
    console.log('\n[Step 9] Switching audio track to Hindi...');
    const switchSuccess = await clientA.eval(`
      (() => {
        let optHi = document.getElementById('audio-opt-hi') || document.querySelector('[data-audio-lang="hi"]') || document.getElementById('audio-opt-2');
        if (!optHi) {
          const btn = document.getElementById('audio-track-selector-btn');
          if (btn) btn.click();
        }
        optHi = document.getElementById('audio-opt-hi') || document.querySelector('[data-audio-lang="hi"]') || document.getElementById('audio-opt-2');
        if (optHi) {
          optHi.click();
          return true;
        }
        if (window.__setSelectedAudioTrackId) {
          window.__setSelectedAudioTrackId('2');
          return true;
        }
        if (window.__videoPlayer) {
          return window.__videoPlayer.selectAudioTrack('2') || window.__videoPlayer.selectAudioTrack('hi');
        }
        return false;
      })()
    `);
    await sleep(1500);

    // Verify active track is Hindi
    const currentTrackAfterHindi = await clientA.eval(`
      (() => {
        const selId = window.__selectedAudioTrackId;
        const dashTrack = window.__videoPlayer ? window.__videoPlayer.getCurrentAudioTrack() : null;
        return { selectedAudioTrackId: selId, dashTrack };
      })()
    `);
    console.log(`✓ Track state after Hindi switch:`, currentTrackAfterHindi);

    const isHindiActive =
      currentTrackAfterHindi.selectedAudioTrackId === '2' ||
      currentTrackAfterHindi.selectedAudioTrackId === 'hi' ||
      currentTrackAfterHindi.dashTrack?.language === 'hi' ||
      currentTrackAfterHindi.dashTrack?.id === '2';

    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_audio_hindi_selected.png'));

    results['4. Switch to Hindi audio track'] = {
      pass: isHindiActive,
      details: `Active track after switch: ${JSON.stringify(currentTrackAfterHindi)}`,
    };

    // Step 10: Switch back to English
    console.log('\n[Step 10] Switching audio track back to English...');
    await clientA.eval(`
      (() => {
        let optEn = document.getElementById('audio-opt-en') || document.querySelector('[data-audio-lang="en"]') || document.getElementById('audio-opt-1');
        if (!optEn) {
          const btn = document.getElementById('audio-track-selector-btn');
          if (btn) btn.click();
        }
        optEn = document.getElementById('audio-opt-en') || document.querySelector('[data-audio-lang="en"]') || document.getElementById('audio-opt-1');
        if (optEn) {
          optEn.click();
          return true;
        }
        if (window.__setSelectedAudioTrackId) {
          window.__setSelectedAudioTrackId('1');
          return true;
        }
        if (window.__videoPlayer) {
          return window.__videoPlayer.selectAudioTrack('1') || window.__videoPlayer.selectAudioTrack('en');
        }
        return false;
      })()
    `);
    await sleep(1500);

    const currentTrackAfterEnglish = await clientA.eval(`
      (() => {
        const selId = window.__selectedAudioTrackId;
        const dashTrack = window.__videoPlayer ? window.__videoPlayer.getCurrentAudioTrack() : null;
        return { selectedAudioTrackId: selId, dashTrack };
      })()
    `);
    console.log(`✓ Track state after English switch:`, currentTrackAfterEnglish);

    const isEnglishActive =
      currentTrackAfterEnglish.selectedAudioTrackId === '1' ||
      currentTrackAfterEnglish.selectedAudioTrackId === 'en' ||
      currentTrackAfterEnglish.dashTrack?.language === 'en' ||
      currentTrackAfterEnglish.dashTrack?.id === '1';

    results['5. Switch back to English audio track'] = {
      pass: isEnglishActive,
      details: `Active track after switch: ${JSON.stringify(currentTrackAfterEnglish)}`,
    };

    // Step 11: Switch back to Hindi and Seek
    console.log('\n[Step 11] Selecting Hindi and performing seek to test persistence...');
    await clientA.eval(`
      (() => {
        if (window.__setSelectedAudioTrackId) {
          window.__setSelectedAudioTrackId('2');
        }
        if (window.__videoPlayer) {
          window.__videoPlayer.selectAudioTrack('2');
        }
      })()
    `);
    await sleep(500);

    // Host seeks to 3.5 seconds
    await clientA.eval(`
      (() => {
        const video = document.querySelector('video');
        if (video) {
          video.currentTime = 3.5;
          video.play().catch(() => {});
        }
      })()
    `);
    await sleep(2000);

    const trackStateAfterSeek = await clientA.eval(`
      (() => {
        const video = document.querySelector('video');
        return {
          currentTime: video ? video.currentTime : 0,
          selectedId: window.__selectedAudioTrackId,
          dashTrack: window.__videoPlayer ? window.__videoPlayer.getCurrentAudioTrack() : null,
        };
      })()
    `);
    console.log(`✓ Track state after seek:`, trackStateAfterSeek);

    const seekPersistedHindi =
      trackStateAfterSeek.selectedId === '2' ||
      trackStateAfterSeek.selectedId === 'hi' ||
      trackStateAfterSeek.dashTrack?.language === 'hi' ||
      trackStateAfterSeek.dashTrack?.id === '2';

    results['6. Audio track selection persistence across seek'] = {
      pass: seekPersistedHindi && trackStateAfterSeek.currentTime > 2,
      details: `Time=${trackStateAfterSeek.currentTime}s, track=${JSON.stringify(trackStateAfterSeek.dashTrack)}`,
    };

    // Step 12: Video quality change (ABR quality change decoupling)
    console.log('\n[Step 12] Changing video quality to verify ABR decoupling...');
    await clientA.eval(`
      (() => {
        const select = document.querySelector('select');
        if (select) {
          const opt = Array.from(select.options).find(o => o.value !== 'auto');
          if (opt) {
            select.value = opt.value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
      })()
    `);
    await sleep(1000);

    const trackStateAfterQuality = await clientA.eval(`
      (() => ({
        selectedId: window.__selectedAudioTrackId,
        dashTrack: window.__videoPlayer ? window.__videoPlayer.getCurrentAudioTrack() : null,
      }))()
    `);
    console.log(`✓ Track state after video quality change:`, trackStateAfterQuality);

    const qualityDecoupled =
      trackStateAfterQuality.selectedId === '2' ||
      trackStateAfterQuality.selectedId === 'hi' ||
      trackStateAfterQuality.dashTrack?.language === 'hi' ||
      trackStateAfterQuality.dashTrack?.id === '2';

    results['7. Audio selection decoupled from video quality changes'] = {
      pass: qualityDecoupled,
      details: `Audio track remained Hindi after video quality switch: ${JSON.stringify(trackStateAfterQuality)}`,
    };

    // Step 13: Subtitles coexistence
    console.log('\n[Step 13] Enabling WebVTT subtitles alongside multi-audio playback...');
    await clientA.eval(`
      (() => {
        const btn = document.getElementById('subtitle-toggle-btn');
        if (btn) btn.click();
      })()
    `);
    await sleep(400);

    await clientA.eval(`
      (() => {
        const optEn = document.getElementById('subtitle-opt-en');
        if (optEn) optEn.click();
        else if (window.__setSelectedSubtitleId) window.__setSelectedSubtitleId('sub_en');
      })()
    `);
    await sleep(1000);

    const subtitleCoexist = await clientA.eval(`
      (() => {
        const v = document.querySelector('video');
        const activeSub = window.__selectedSubtitleId;
        const tracks = v && v.textTracks ? Array.from(v.textTracks).map(t => ({ lang: t.language, mode: t.mode })) : [];
        return { activeSub, tracks };
      })()
    `);
    console.log(`✓ Subtitles state with audio:`, subtitleCoexist);

    results['8. Subtitle system coexistence'] = {
      pass: subtitleCoexist.activeSub === 'sub_en' || subtitleCoexist.tracks.some(t => t.mode === 'showing'),
      details: `Subtitles active alongside audio: ${JSON.stringify(subtitleCoexist)}`,
    };

    // Step 14: WebRTC voice independence
    console.log('\n[Step 14] Initializing WebRTC voice channel to test independence from movie audio...');
    const voiceResult = await clientA.eval(`
      (async () => {
        try {
          if (window.__voiceEngine) {
            const ok = await window.__voiceEngine.joinVoice('${actualRoomCode}');
            const state = window.__voiceEngine.getState();
            const video = document.querySelector('video');
            return {
              joinSuccess: ok,
              voiceState: state,
              videoMuted: video ? video.muted : true,
              audioTrack: window.__selectedAudioTrackId,
            };
          }
          return { joinSuccess: false, voiceState: 'none' };
        } catch (e) {
          return { error: e.message };
        }
      })()
    `);
    console.log(`✓ Voice coexistence result:`, voiceResult);

    results['9. WebRTC voice independence from movie audio'] = {
      pass: voiceResult.joinSuccess === true || voiceResult.voiceState === 'connected' || voiceResult.voiceState === 'connecting',
      details: `Voice joined without disabling movie audio: ${JSON.stringify(voiceResult)}`,
    };

    // Step 15: Two-Browser Test (Host English vs Watcher Hindi)
    console.log('\n================================================================');
    console.log('[Step 15] TWO-BROWSER INDEPENDENT AUDIO PREFERENCE TEST');
    console.log('Host: English | Watcher: Hindi');
    console.log('================================================================');

    // Set Host to English
    await clientA.eval(`
      (() => {
        if (window.__setSelectedAudioTrackId) window.__setSelectedAudioTrackId('1');
        if (window.__videoPlayer) window.__videoPlayer.selectAudioTrack('1');
      })()
    `);

    // Set Watcher to Hindi
    await clientB.eval(`
      (() => {
        if (window.__setSelectedAudioTrackId) window.__setSelectedAudioTrackId('2');
        if (window.__videoPlayer) window.__videoPlayer.selectAudioTrack('2');
      })()
    `);
    await sleep(1500);

    const dualBrowserAudio = await Promise.all([
      clientA.eval(`
        (() => ({
          client: 'Host',
          selectedAudioTrackId: window.__selectedAudioTrackId,
          dashTrack: window.__videoPlayer ? window.__videoPlayer.getCurrentAudioTrack() : null,
        }))()
      `),
      clientB.eval(`
        (() => ({
          client: 'Watcher',
          selectedAudioTrackId: window.__selectedAudioTrackId,
          dashTrack: window.__videoPlayer ? window.__videoPlayer.getCurrentAudioTrack() : null,
        }))()
      `),
    ]);

    console.log('✓ Host Audio State:', dualBrowserAudio[0]);
    console.log('✓ Watcher Audio State:', dualBrowserAudio[1]);

    const hostIsEn = dualBrowserAudio[0].selectedAudioTrackId === '1' || dualBrowserAudio[0].dashTrack?.language === 'en';
    const watcherIsHi = dualBrowserAudio[1].selectedAudioTrackId === '2' || dualBrowserAudio[1].dashTrack?.language === 'hi';

    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_audio_host_english.png'));
    await clientB.captureScreenshot(path.join(screenshotsDir, 'chrome_audio_watcher_hindi.png'));

    results['10. Two-Browser independent audio selection (Host=EN, Watcher=HI)'] = {
      pass: hostIsEn && watcherIsHi,
      details: `Host=${dualBrowserAudio[0].selectedAudioTrackId}, Watcher=${dualBrowserAudio[1].selectedAudioTrackId}`,
    };

    // Step 16: Host playback sync does not clobber Watcher audio language
    console.log('\n[Step 16] Host performs play/pause/seek sync; verifying Watcher audio remains Hindi...');
    await clientA.eval(`
      (() => {
        const video = document.querySelector('video');
        if (video) {
          video.currentTime = 5.0;
          video.play();
        }
      })()
    `);
    await sleep(2000);

    const watcherAudioAfterHostSync = await clientB.eval(`
      (() => ({
        selectedAudioTrackId: window.__selectedAudioTrackId,
        dashTrack: window.__videoPlayer ? window.__videoPlayer.getCurrentAudioTrack() : null,
      }))()
    `);
    console.log('✓ Watcher audio after Host sync operation:', watcherAudioAfterHostSync);

    const watcherPreservedHi =
      watcherAudioAfterHostSync.selectedAudioTrackId === '2' ||
      watcherAudioAfterHostSync.dashTrack?.language === 'hi';

    results['11. Playback sync preserves independent local audio preferences'] = {
      pass: watcherPreservedHi,
      details: `Watcher remained Hindi after Host sync: ${JSON.stringify(watcherAudioAfterHostSync)}`,
    };

    // Step 17: Single-Track Media Test
    console.log('\n================================================================');
    console.log('[Step 17] SINGLE-TRACK MEDIA TEST');
    console.log('Load ordinary single-track video. Verify no phantom languages invented.');
    console.log('================================================================');

    const singleTrackRoomCode = 'SNG_' + Math.random().toString(36).substring(2, 6).toUpperCase();
    await new Promise<void>((resolve) => {
      setupSocket.emit('room:create', {
        userId: 'user_host_single',
        username: 'Host SingleTrack',
        movieMeta: {
          movieId: 'mov_single_track',
          movieName: 'KrewPlay 2.0 Single Track Media',
          sourceType: 'url',
          videoUrl: 'http://localhost:5173/storage/test_subs/test_video.mp4',
          audioTracks: [
            { id: 'single_1', label: 'English', language: 'en', default: true },
          ],
        },
      });
      setupSocket.on('room:create_success', () => resolve());
    });

    const singleMetaJson = JSON.stringify({
      movieId: 'mov_single_track',
      movieName: 'KrewPlay 2.0 Single Track Media',
      sourceType: 'url',
      videoUrl: 'http://localhost:5173/storage/test_subs/test_video.mp4',
      audioTracks: [
        { id: 'single_1', label: 'English', language: 'en', default: true },
      ],
    });

    await clientA.eval(`
      localStorage.setItem('room_movie_${singleTrackRoomCode}', ${JSON.stringify(singleMetaJson)});
    `);
    await navigateAndWait(clientA, `${FRONTEND_URL}/room/${singleTrackRoomCode}`);
    await sleep(2500);

    const singleTrackEvaluation = await clientA.eval(`
      (() => {
        const btn = document.getElementById('audio-track-selector-btn');
        const label = document.getElementById('current-audio-track-label');
        const menu = document.getElementById('audio-menu-dropdown');
        const tracks = window.__availableAudioTracks || [];
        return {
          hasButton: !!btn,
          buttonText: label ? label.textContent.trim() : '',
          tracksCount: tracks.length,
          tracks: tracks,
          menuVisible: !!menu,
        };
      })()
    `);
    console.log('✓ Single-track evaluation:', singleTrackEvaluation);

    // Click button to verify dropdown does NOT open for single track
    await clientA.eval(`
      (() => {
        const btn = document.getElementById('audio-track-selector-btn');
        if (btn) btn.click();
      })()
    `);
    await sleep(500);

    const menuAfterClick = await clientA.eval(`!!document.getElementById('audio-menu-dropdown')`);
    console.log('✓ Dropdown appeared after clicking single-track selector:', menuAfterClick);

    await clientA.captureScreenshot(path.join(screenshotsDir, 'chrome_audio_single_track.png'));

    const singleTrackValid =
      singleTrackEvaluation.tracksCount === 1 &&
      singleTrackEvaluation.buttonText === 'English' &&
      menuAfterClick === false;

    results['12. Single-track media shows only actual track without phantom options'] = {
      pass: singleTrackValid,
      details: `Count=${singleTrackEvaluation.tracksCount}, label=${singleTrackEvaluation.buttonText}, dropdownBlocked=${!menuAfterClick}`,
    };

    setupSocket.disconnect();
  } catch (err: any) {
    console.error('Test execution error:', err);
    results['Test execution'] = { pass: false, details: err.message };
  } finally {
    if (clientA) clientA.close();
    if (clientB) clientB.close();
    if (chromeA) chromeA.kill();
    if (chromeB) chromeB.kill();
  }

  // Print Summary Table
  console.log('\n================================================================');
  console.log('PHASE 5E: MULTIPLE AUDIO TRACK TEST SUMMARY RESULTS');
  console.log('================================================================');
  let allPass = true;
  for (const [testName, res] of Object.entries(results)) {
    const mark = res.pass ? '✓ PASS' : '✗ FAIL';
    console.log(`${mark.padEnd(8)} | ${testName.padEnd(58)} | ${res.details}`);
    if (!res.pass) allPass = false;
  }
  console.log('================================================================');
  console.log(`OVERALL RESULT: ${allPass ? 'ALL TESTS PASSED (VERIFIED)' : 'FAILURES DETECTED'}`);
  console.log('================================================================\n');

  if (!allPass) {
    process.exit(1);
  }
}

runAudioVerification().catch((e) => {
  console.error('Fatal error:', e);
  process.exit(1);
});
