import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import os from 'os';
import WebSocket from 'ws';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const FRONTEND_URL = 'http://localhost:5173';
const ARTIFACT_DIR = 'C:\\Users\\Krishna\\.gemini\\antigravity-ide\\brain\\5bab205f-12dd-4da4-9cf2-2080e9dc0ad0';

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

  public async evaluate(expression: string): Promise<any> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(`Eval failed: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res?.result?.value;
  }

  public async screenshot(filePath: string): Promise<void> {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(res.data, 'base64');
    fs.writeFileSync(filePath, buffer);
  }

  public close() {
    this.ws.close();
  }
}

async function launchChrome(port: number, userDataDir: string): Promise<{ proc: ChildProcess; cdp: CdpClient }> {
  if (fs.existsSync(userDataDir)) {
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
  fs.mkdirSync(userDataDir, { recursive: true });

  const proc = spawn(
    CHROME_PATH,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-popup-blocking',
      '--window-size=1280,800',
      '--autoplay-policy=no-user-gesture-required',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let targets: any[] = [];
  for (let i = 0; i < 30; i++) {
    await sleep(300);
    try {
      targets = await fetchJson(`http://localhost:${port}/json`);
      if (targets.length > 0) break;
    } catch {}
  }

  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('DOM.enable');

  return { proc, cdp };
}

async function main() {
  console.log('=== VERIFYING CLEANED LIBRARY IN REAL CHROME BROWSER ===\n');

  const profileDir = path.join(os.tmpdir(), `chrome_krewplay_lib_verify_${Date.now()}`);
  const { proc, cdp } = await launchChrome(9333, profileDir);

  try {
    // 1. Navigate to /host
    console.log('Navigating to Host page...');
    await cdp.send('Page.navigate', { url: `${FRONTEND_URL}/host` });
    await sleep(2500);

    // 2. Set authenticated user session in localStorage if not already present
    await cdp.evaluate(`(() => {
      localStorage.setItem('user', JSON.stringify({
        id: 'usr_f4cc9c3a',
        username: 'LibraryInspector',
        token: 'dev-token'
      }));
    })()`);

    // Reload to apply user
    await cdp.send('Page.navigate', { url: `${FRONTEND_URL}/host` });
    await sleep(2000);

    // 3. Fill in nickname and click Create Session
    await cdp.evaluate(`(() => {
      const input = document.querySelector('input[placeholder*="name" i], input[type="text"]');
      if (input) {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        if (nativeSetter) {
          nativeSetter.call(input, 'LibraryInspector');
        } else {
          input.value = 'LibraryInspector';
        }
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`);
    await sleep(800);

    await cdp.evaluate(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => 
        b.textContent.includes('Create Session') || b.textContent.includes('Create Watch Room')
      );
      if (btn) btn.click();
    })()`);
    await sleep(2000);

    // 4. Ensure "📚 Library" tab is selected
    await cdp.evaluate(`(() => {
      const libTab = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Library'));
      if (libTab) libTab.click();
    })()`);
    
    // Wait for library movies to be rendered in the DOM
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      const count = await cdp.evaluate(`(() => document.querySelectorAll('div.grid h3').length)()`);
      if (count > 0) break;
    }

    // 5. Extract all movie titles from the Library
    const libraryMovies: Array<{ title: string; sizeText: string; status: string }> = await cdp.evaluate(`(() => {
      const h3s = Array.from(document.querySelectorAll('div.grid h3'));
      return h3s.map(h3 => {
        const card = h3.closest('div.group') || h3.parentElement?.parentElement;
        const sizeEl = card?.querySelector('p');
        const badgeEl = card?.querySelector('span');
        return {
          title: h3.textContent?.trim() || '',
          sizeText: sizeEl?.textContent?.trim() || '',
          status: badgeEl?.textContent?.trim() || ''
        };
      }).filter(m => m.title.length > 0);
    })()`);

    console.log(`Visible Library Movies in Browser: (${libraryMovies.length} found)`);
    libraryMovies.forEach((m, idx) => {
      console.log(`  ${idx + 1}. "${m.title}" [${m.sizeText}]`);
    });

    // 6. Verification checks on Host Library Tab
    const titles = libraryMovies.map(m => m.title);
    const hasKnownGood = titles.some(t => t.includes('Known-Good H264 Movie'));
    const hasTestHevc = titles.some(t => t.includes('Test HEVC MKV Movie'));
    const hasPadmaavat = titles.some(t => t.toLowerCase().includes('padmaavat'));

    if (hasKnownGood) {
      throw new Error('FAIL: "Known-Good H264 Movie" is still visible in browser library!');
    }
    if (hasTestHevc) {
      throw new Error('FAIL: "Test HEVC MKV Movie" is still visible in browser library!');
    }
    if (!hasPadmaavat) {
      throw new Error('FAIL: Padmaavat is NOT visible in browser library!');
    }

    console.log('\n[PASS] "Known-Good H264 Movie" is NOT visible in Library.');
    console.log('[PASS] "Test HEVC MKV Movie" is NOT visible in Library.');
    console.log('[PASS] Padmaavat is visible and intact in Library.');

    // Save screenshot of Host Library
    const hostScreenshotPath = path.join(ARTIFACT_DIR, 'chrome_library_host_cleaned.png');
    await cdp.screenshot(hostScreenshotPath);
    console.log(`Saved screenshot: ${hostScreenshotPath}`);

    // 7. Click on Padmaavat to enter room
    console.log('\nEntering room with Padmaavat to test Change Movie modal...');
    await cdp.evaluate(`(() => {
      const playButtons = Array.from(document.querySelectorAll('button[title*="Select movie"]'));
      // Click the button for Padmaavat
      const padmaavatCard = Array.from(document.querySelectorAll('div.grid > div')).find(c => c.textContent.toLowerCase().includes('padmaavat'));
      if (padmaavatCard) {
        const btn = padmaavatCard.querySelector('button');
        if (btn) btn.click();
      } else if (playButtons.length > 0) {
        playButtons[0].click();
      }
    })()`);
    await sleep(4000);

    // 8. In room, click #change-movie-btn to open ChangeMovieModal
    console.log('Opening Change Movie Modal in room...');
    const changeBtnClicked = await cdp.evaluate(`(() => {
      const btn = document.querySelector('#change-movie-btn');
      if (btn) {
        btn.click();
        return true;
      }
      return false;
    })()`);

    if (!changeBtnClicked) {
      console.warn('Warning: #change-movie-btn not found directly, checking TopBar...');
    }
    await sleep(1500);

    // 9. Extract movies inside ChangeMovieModal
    const modalMovies: string[] = await cdp.evaluate(`(() => {
      const modal = document.querySelector('#change-movie-modal');
      if (!modal) return [];
      const h4s = Array.from(modal.querySelectorAll('h4'));
      return h4s.map(h => h.textContent ? h.textContent.trim() : '').filter(t => t.length > 0);
    })()`);

    console.log(`Movies inside Change Movie Modal: (${modalMovies.length} found)`);
    modalMovies.forEach((t, idx) => {
      console.log(`  ${idx + 1}. "${t}"`);
    });

    const modalHasKnownGood = modalMovies.some(t => t.includes('Known-Good H264 Movie'));
    const modalHasTestHevc = modalMovies.some(t => t.includes('Test HEVC MKV Movie'));
    const modalHasPadmaavat = modalMovies.some(t => t.toLowerCase().includes('padmaavat'));

    if (modalHasKnownGood) {
      throw new Error('FAIL: "Known-Good H264 Movie" is still visible inside Change Movie modal!');
    }
    if (modalHasTestHevc) {
      throw new Error('FAIL: "Test HEVC MKV Movie" is still visible inside Change Movie modal!');
    }
    if (!modalHasPadmaavat) {
      throw new Error('FAIL: Padmaavat is NOT visible inside Change Movie modal!');
    }

    console.log('\n[PASS] Change Movie Modal: "Known-Good H264 Movie" is NOT visible.');
    console.log('[PASS] Change Movie Modal: "Test HEVC MKV Movie" is NOT visible.');
    console.log('[PASS] Change Movie Modal: Padmaavat is visible and selectable.');

    const modalScreenshotPath = path.join(ARTIFACT_DIR, 'chrome_change_movie_modal_cleaned.png');
    await cdp.screenshot(modalScreenshotPath);
    console.log(`Saved screenshot: ${modalScreenshotPath}`);

    console.log('\n==================================================');
    console.log('ALL BROWSER VERIFICATIONS PASSED 100%');
    console.log('==================================================');
  } finally {
    cdp.close();
    proc.kill('SIGTERM');
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch(err => {
  console.error('\nBrowser verification FAILED:', err);
  process.exit(1);
});
