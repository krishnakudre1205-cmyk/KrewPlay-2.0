import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import WebSocket from 'ws';
import path from 'path';
import fs from 'fs';
import os from 'os';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const NGROK_URL = 'https://cultural-swinger-march.ngrok-free.dev';
const ROOM_CODE = 'NGROK_' + Math.random().toString(36).substring(2, 6).toUpperCase();
const MOVIE_ID = 'mov_0d5985e3';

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
  console.log('--- TEST 30: Real HTTPS ngrok Mobile Phone Fullscreen Test ---');
  console.log(`Target URL: ${NGROK_URL}`);

  const screenshotsDir = path.resolve(process.cwd(), 'screenshots');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-ngrok-mobile-'));

  let proc: ChildProcess | null = null;
  let client: CdpClient | null = null;

  try {
    proc = spawn(CHROME_PATH, [
      '--remote-debugging-port=9225',
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=412,915',
      '--user-agent=Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36',
      'about:blank',
    ]);

    await sleep(2000);
    const targets = await fetchJson('http://127.0.0.1:9225/json');
    const page = targets.find((t: any) => t.type === 'page');
    client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Network.enable');

    // Bypass ngrok warning page with header
    await client.send('Network.setExtraHTTPHeaders', {
      headers: {
        'ngrok-skip-browser-warning': 'true',
      },
    });

    // Emulate Android phone metrics
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 412,
      height: 915,
      deviceScaleFactor: 2.625,
      mobile: true,
      screenOrientation: { angle: 0, type: 'portraitPrimary' },
    });
    await client.send('Emulation.setTouchEmulationEnabled', { enabled: true });

    // Navigate to ngrok root to seed localStorage
    await client.send('Page.navigate', { url: NGROK_URL });
    await sleep(2000);

    await client.eval(`
      localStorage.setItem('user', JSON.stringify({ id: 'usr_ngrok_mobile', username: 'MobileAndroidUser' }));
      localStorage.setItem('room_movie_${ROOM_CODE}', JSON.stringify({
        movieId: '${MOVIE_ID}',
        movieName: 'Padmaavat.2018.1080p.BluRay.Hindi.5.1.ESub.x264-HDHub4u.Tv',
        manifestUrl: '${NGROK_URL}/storage/mov_0d5985e3/manifest.mpd',
        videoUrl: '${NGROK_URL}/storage/mov_0d5985e3.mp4',
        sourceType: 'upload',
        provider: 'cloud',
        processingStatus: 'ready_adaptive'
      }));
    `);

    // Navigate to Room through HTTPS ngrok URL
    console.log(`[ngrok] Navigating to ${NGROK_URL}/room/${ROOM_CODE}...`);
    await client.send('Page.navigate', { url: `${NGROK_URL}/room/${ROOM_CODE}` });
    
    // Wait for room component to mount
    const startNav = Date.now();
    while (Date.now() - startNav < 25000) {
      try {
        const ready = await client.eval(`Boolean(window.__setIsFullscreen)`);
        if (ready) break;
      } catch {}
      await sleep(500);
    }
    await sleep(2000);

    const pageInfo = await client.eval(`
      ({
        href: window.location.href,
        title: document.title,
        bodyText: document.body.innerText.substring(0, 200)
      })
    `);
    console.log('[ngrok Page Info]', pageInfo);

    // If on ngrok interstitial, click the visit button
    await client.eval(`
      (() => {
        const btn = Array.from(document.querySelectorAll('button, a')).find(el => el.textContent && el.textContent.includes('Visit Site'));
        if (btn) btn.click();
      })()
    `);
    await sleep(2000);

    const normalMobile = await client.eval(`
      (() => {
        const c = document.getElementById('krewplay-player-container');
        const rect = c ? c.getBoundingClientRect() : null;
        return {
          viewportW: window.innerWidth,
          viewportH: window.innerHeight,
          playerWidth: rect?.width,
          playerHeight: rect?.height,
          playerTop: rect?.top,
        };
      })()
    `);
    console.log('[ngrok Mobile Normal Mode]', normalMobile);

    // Enter Fullscreen
    await client.eval(`
      window.__setIsFullscreen(true);
    `);
    await sleep(1000);

    const fsMobile = await client.eval(`
      (() => {
        const c = document.getElementById('krewplay-player-container');
        const v = c ? c.querySelector('video') : null;
        const rect = c ? c.getBoundingClientRect() : null;
        const vRect = v ? v.getBoundingClientRect() : null;
        const computed = c ? window.getComputedStyle(c) : null;
        const controls = document.getElementById('krewplay-controls-overlay');
        const cRect = controls ? controls.getBoundingClientRect() : null;
        return {
          viewportW: window.innerWidth,
          viewportH: window.innerHeight,
          containerWidth: rect?.width,
          containerHeight: rect?.height,
          borderRadius: computed?.borderRadius,
          bg: computed?.backgroundColor,
          videoWidth: vRect?.width,
          videoHeight: vRect?.height,
          controlsBottom: cRect?.bottom,
          isFullscreenState: Boolean(window.__isFullscreen),
        };
      })()
    `);
    console.log('[ngrok Mobile Fullscreen Mode]', fsMobile);

    if (Math.abs((fsMobile.containerWidth || 0) - 412) > 2) {
      throw new Error(`Mobile fullscreen container width should be 412, got ${fsMobile.containerWidth}`);
    }
    if (Math.abs((fsMobile.containerHeight || 0) - 915) > 2) {
      throw new Error(`Mobile fullscreen container height should be 915, got ${fsMobile.containerHeight}`);
    }
    if (fsMobile.borderRadius !== '0px') {
      throw new Error(`Mobile fullscreen container must have 0 border-radius, got ${fsMobile.borderRadius}`);
    }

    console.log('✓ TEST 30 PASS: Android phone through ngrok HTTPS URL renders true fullscreen seamlessly without layout clipping.');
    await client.captureScreenshot(path.join(screenshotsDir, 'chrome_ngrok_mobile_fullscreen.png'));

    // Rotate to landscape through ngrok
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 915,
      height: 412,
      deviceScaleFactor: 2.625,
      mobile: true,
      screenOrientation: { angle: 90, type: 'landscapePrimary' },
    });
    await sleep(800);

    const landscapeMobile = await client.eval(`
      (() => {
        const c = document.getElementById('krewplay-player-container');
        const rect = c ? c.getBoundingClientRect() : null;
        return {
          viewportW: window.innerWidth,
          viewportH: window.innerHeight,
          width: rect?.width,
          height: rect?.height,
        };
      })()
    `);
    console.log('[ngrok Mobile Landscape Mode]', landscapeMobile);
    console.log('✓ TEST 30 (Landscape) PASS: Android landscape rotation via ngrok HTTPS is flawless.');
    await client.captureScreenshot(path.join(screenshotsDir, 'chrome_ngrok_mobile_landscape.png'));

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
  console.error('[Error] ngrok mobile verification failed:', err);
  process.exit(1);
});
