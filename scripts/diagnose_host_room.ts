import { spawn } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import * as http from 'http';
import WebSocket from 'ws';
import { io } from 'socket.io-client';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SERVER_URL = 'http://localhost:5000';
const FRONTEND_URL = 'http://localhost:5173';
const TEST_YOUTUBE_VIDEO_ID = 'M7lc1UVf-VE';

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

async function main() {
  const profileDir = path.join(os.tmpdir(), 'chrome_diag_' + Date.now());
  fs.mkdirSync(profileDir, { recursive: true });

  const roomCode = 'DIAG_' + Math.random().toString(36).substring(2, 6).toUpperCase();
  const socket = io(SERVER_URL, { transports: ['websocket'] });

  const movieMeta = {
    movieId: `yt_${TEST_YOUTUBE_VIDEO_ID}`,
    movieName: 'YouTube Developers Live: Embedded Web Player API',
    sourceType: 'youtube',
    provider: 'youtube',
    videoId: TEST_YOUTUBE_VIDEO_ID,
    originalUrl: `https://www.youtube.com/watch?v=${TEST_YOUTUBE_VIDEO_ID}`,
    audioTracks: [],
    subtitles: [],
  };

  await new Promise<void>((resolve) => {
    socket.on('connect', () => {
      socket.emit('room:create', {
        userId: 'usr_diag_host',
        username: 'DiagHost',
        movieMeta,
      });
    });
    socket.on('room:create_success', (data: any) => {
      console.log('Backend room created:', data.code);
      resolve();
    });
  });

  const chrome = spawn(CHROME_PATH, [
    '--remote-debugging-port=9222',
    `--user-data-dir=${profileDir}`,
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--window-size=1200,900',
    'about:blank',
  ]);

  await sleep(2000);
  const targets = await fetchJson('http://127.0.0.1:9222/json');
  const page = targets.find((t: any) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));

  let id = 1;
  const send = (method: string, params: any = {}) =>
    new Promise<any>((resolve) => {
      const cur = id++;
      const h = (d: any) => {
        const m = JSON.parse(d.toString());
        if (m.id === cur) {
          ws.off('message', h);
          resolve(m.result);
        }
      };
      ws.on('message', h);
      ws.send(JSON.stringify({ id: cur, method, params }));
    });

  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.method === 'Runtime.consoleAPICalled') {
      const args = (m.params.args || []).map((a: any) => a.value ?? a.description);
      console.log('[Console]', ...args);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      console.error('[Exception]', m.params.exceptionDetails);
    }
  });

  await send('Page.enable');
  await send('Runtime.enable');

  await send('Page.navigate', { url: FRONTEND_URL });
  await sleep(1500);

  await send('Runtime.evaluate', {
    expression: `
      localStorage.setItem('user', JSON.stringify({ id: 'usr_diag_host', username: 'DiagHost' }));
      localStorage.setItem('krewplay_user', JSON.stringify({ id: 'usr_diag_host', username: 'DiagHost' }));
      localStorage.setItem('room_movie_${roomCode}', '${JSON.stringify(movieMeta).replace(/'/g, "\\'")}');
    `,
  });

  console.log(`Navigating to ${FRONTEND_URL}/room/${roomCode}...`);
  await send('Page.navigate', { url: `${FRONTEND_URL}/room/${roomCode}` });
  await sleep(2000);

  console.log('Waiting for YouTube player to be ready...');
  for (let i = 0; i < 20; i++) {
    await sleep(1000);
    const check = await send('Runtime.evaluate', {
      expression: `(() => {
        const target = window.__playbackTarget;
        const yt = window.__ytPlayer;
        return {
          hasIframe: !!document.querySelector('iframe'),
          ready: target ? target.isReady() : false,
          dur: target ? target.getDuration() : 0,
          ytDefined: !!yt,
          err: document.body.innerText.includes('unavailable') || document.body.innerText.includes('error'),
        };
      })()`,
      returnByValue: true,
    });
    console.log(`Poll ${i + 1}:`, check.result?.value);
    if (check.result?.value?.ready) {
      console.log('✓ YouTube player became ready!');
      break;
    }
  }

  console.log('Testing seek to 30s...');
  const seekRes = await send('Runtime.evaluate', {
    expression: `(() => {
      console.log('Calling __handleSeekCommit(30)...');
      if (typeof window.__handleSeekCommit === 'function') {
        window.__handleSeekCommit(30);
      }
      return {
        hasFn: typeof window.__handleSeekCommit,
        currentTime: window.__playbackTarget?.getCurrentTime(),
        duration: window.__playbackTarget?.getDuration(),
      };
    })()`,
    returnByValue: true,
  });
  console.log('Seek call result:', seekRes.result?.value);
  await sleep(3000);
  const timeAfter = await send('Runtime.evaluate', {
    expression: 'window.__playbackTarget?.getCurrentTime()',
    returnByValue: true,
  });
  console.log('Time after 3s:', timeAfter.result?.value);

  const res = await send('Runtime.evaluate', {
    expression: `(() => {
      return {
        url: window.location.href,
        title: document.title,
        bodyText: document.body.innerText.slice(0, 500),
        ytPlayer: typeof window.__ytPlayer,
        playbackTarget: typeof window.__playbackTarget,
        syncEngine: typeof window.__syncEngine,
        movieSource: typeof window.__movieSource,
        hasIframe: !!document.querySelector('iframe'),
        iframeSrc: document.querySelector('iframe')?.src,
        html: document.getElementById('krewplay-player-container')?.innerHTML?.slice(0, 500),
      };
    })()`,
    returnByValue: true,
  });

  console.log('Evaluation result:', JSON.stringify(res.result?.value, null, 2));

  socket.disconnect();
  ws.close();
  chrome.kill();
  try {
    fs.rmSync(profileDir, { recursive: true, force: true });
  } catch {}
}

main().catch(console.error);
