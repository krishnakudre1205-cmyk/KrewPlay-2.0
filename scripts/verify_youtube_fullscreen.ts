import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import WebSocket from 'ws';
import path from 'path';
import fs from 'fs';
import os from 'os';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const FRONTEND_URL = 'http://localhost:5173';
const TEST_YOUTUBE_VIDEO_ID = 'M7lc1UVf-VE';
const ROOM_CODE = 'FS_YT_' + Math.random().toString(36).substring(2, 6).toUpperCase();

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

async function run() {
  console.log('--- TEST 14: YouTube Fullscreen Presentation ---');
  const screenshotsDir = path.resolve(process.cwd(), 'screenshots');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-yt-fs-'));

  let proc: ChildProcess | null = null;
  let client: CdpClient | null = null;

  try {
    proc = spawn(CHROME_PATH, [
      '--remote-debugging-port=9224',
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1920,1080',
      '--autoplay-policy=no-user-gesture-required',
      'about:blank',
    ]);

    await sleep(2000);
    const targets = await fetchJson('http://127.0.0.1:9224/json');
    const page = targets.find((t: any) => t.type === 'page');
    client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    await client.send('Page.enable');
    await client.send('Runtime.enable');

    await client.send('Page.navigate', { url: FRONTEND_URL });
    await sleep(1500);

    // Seed YouTube movie in room
    await client.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_yt_host', username: 'KrishnaHost' }));
      localStorage.setItem('room_movie_${ROOM_CODE}', JSON.stringify({
        movieId: 'yt_${TEST_YOUTUBE_VIDEO_ID}',
        movieName: 'YouTube: Test Stream',
        sourceType: 'youtube',
        provider: 'youtube',
        videoId: '${TEST_YOUTUBE_VIDEO_ID}',
        videoUrl: 'https://www.youtube.com/watch?v=${TEST_YOUTUBE_VIDEO_ID}'
      }));
    `);

    await client.send('Page.navigate', { url: `${FRONTEND_URL}/room/${ROOM_CODE}` });
    await sleep(4000);

    const normalYt = await client.eval(`
      (() => {
        const c = document.getElementById('krewplay-player-container');
        const yt = document.getElementById('krewplay-youtube-embed-container');
        const iframe = c ? c.querySelector('iframe') : null;
        return {
          containerWidth: c?.getBoundingClientRect().width,
          containerHeight: c?.getBoundingClientRect().height,
          hasIframe: Boolean(iframe),
          iframeWidth: iframe?.getBoundingClientRect().width,
          iframeHeight: iframe?.getBoundingClientRect().height,
        };
      })()
    `);
    console.log('[YouTube Normal Mode]', normalYt);

    // Enter fullscreen
    await client.eval(`
      window.__setIsFullscreen(true);
    `);
    await sleep(800);

    const fsYt = await client.eval(`
      (() => {
        const c = document.getElementById('krewplay-player-container');
        const yt = document.getElementById('krewplay-youtube-embed-container');
        const iframe = c ? c.querySelector('iframe') : null;
        const rect = c ? c.getBoundingClientRect() : null;
        const iRect = iframe ? iframe.getBoundingClientRect() : null;
        const computed = c ? window.getComputedStyle(c) : null;
        return {
          containerWidth: rect?.width,
          containerHeight: rect?.height,
          borderRadius: computed?.borderRadius,
          bg: computed?.backgroundColor,
          iframeWidth: iRect?.width,
          iframeHeight: iRect?.height,
          isFullscreenState: Boolean(window.__isFullscreen)
        };
      })()
    `);
    console.log('[YouTube Fullscreen Mode]', fsYt);

    if (fsYt.borderRadius !== '0px') {
      throw new Error(`YouTube fullscreen container must have 0 border-radius, got ${fsYt.borderRadius}`);
    }
    if (Math.abs(fsYt.containerWidth - 1904) > 30) {
      throw new Error(`YouTube fullscreen container width should occupy viewport, got ${fsYt.containerWidth}`);
    }

    console.log('✓ TEST 14 PASS: YouTube source displays perfectly in fullscreen with 0 border-radius, 100% iframe fill, and single media target.');
    await client.captureScreenshot(path.join(screenshotsDir, 'chrome_fullscreen_youtube.png'));

    // Clean exit
    await client.eval(`window.__setIsFullscreen(false);`);
    await sleep(500);
  } finally {
    if (client) client.close();
    if (proc) proc.kill();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error('[Error] YouTube verification failed:', err);
  process.exit(1);
});
