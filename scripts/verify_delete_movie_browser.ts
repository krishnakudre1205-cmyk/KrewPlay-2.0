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
        } catch (err) {
          reject(err);
        }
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
    if (res.exceptionDetails) {
      throw new Error(`Evaluation failed: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  public async captureScreenshot(filePath: string): Promise<void> {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(res.data, 'base64');
    fs.writeFileSync(filePath, buffer);
    console.log(`Saved screenshot: ${filePath}`);
  }

  public close() {
    this.ws.close();
  }
}

async function launchChrome(port: number, userDataDir: string): Promise<{ proc: ChildProcess; cdp: CdpClient }> {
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
  console.log('=== VERIFYING DELETE MOVIE UI IN REAL CHROME BROWSER ===\n');

  const profileDir = path.join(os.tmpdir(), `chrome_krewplay_delete_ui_${Date.now()}`);
  const { proc, cdp } = await launchChrome(9334, profileDir);

  try {
    // 1. Navigate to /host
    console.log('Navigating to Host page...');
    await cdp.send('Page.navigate', { url: `${FRONTEND_URL}/host` });
    await sleep(2500);

    // 2. Set authenticated user Krishna in localStorage (owner of Padmaavat movies)
    await cdp.evaluate(`(() => {
      localStorage.setItem('user', JSON.stringify({
        id: 'usr_f4cc9c3a',
        username: 'Krishna',
      }));
    })()`);

    // Reload to apply authenticated session
    await cdp.send('Page.navigate', { url: `${FRONTEND_URL}/host` });
    await sleep(2000);

    // 3. Fill in host nickname and click Create Session to reveal Library Tab
    await cdp.evaluate(`(() => {
      const input = document.querySelector('input[placeholder*="name" i], input[type="text"]');
      if (input) {
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        if (nativeSetter) {
          nativeSetter.call(input, 'Krishna');
        } else {
          input.value = 'Krishna';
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

    // 4. Ensure Library tab is active and movies loaded
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      const count = await cdp.evaluate(`(() => document.querySelectorAll('div.grid h3').length)()`);
      if (count > 0) break;
    }

    // Capture screenshot of Library cards showing Play and Delete buttons
    const libCardsScreenshot = path.join(ARTIFACT_DIR, 'chrome_library_delete_buttons.png');
    await cdp.captureScreenshot(libCardsScreenshot);

    // Verify Delete button exists
    const deleteButtonsCount = await cdp.evaluate(`(() => {
      return document.querySelectorAll('button[title="Delete movie"]').length;
    })()`);
    console.log(`Found ${deleteButtonsCount} Delete movie button(s) in Library.`);
    if (deleteButtonsCount === 0) {
      throw new Error('No delete buttons found on movie cards!');
    }

    // 5. Click Delete on a movie card to open confirmation modal
    console.log('Clicking Delete button on first movie card...');
    await cdp.evaluate(`(() => {
      const delBtn = document.querySelector('button[title="Delete movie"]');
      if (delBtn) delBtn.click();
    })()`);
    await sleep(1000);

    // Verify confirmation modal is visible
    const modalTitle = await cdp.evaluate(`(() => {
      const h2 = document.getElementById('delete-movie-title');
      return h2 ? h2.textContent : null;
    })()`);
    console.log(`Confirmation modal title: "${modalTitle}"`);
    if (modalTitle !== 'Delete Movie?') {
      throw new Error(`Expected modal title "Delete Movie?", got "${modalTitle}"`);
    }

    const modalWarning = await cdp.evaluate(`(() => {
      const modal = document.querySelector('[role="dialog"]');
      return modal ? modal.textContent : '';
    })()`);
    console.log(`Modal contains warning: ${modalWarning.includes('This will permanently remove the movie')}`);

    // Capture screenshot of the confirmation dialog
    const modalScreenshot = path.join(ARTIFACT_DIR, 'chrome_delete_confirmation_modal.png');
    await cdp.captureScreenshot(modalScreenshot);

    // 6. Click Cancel to close modal cleanly without deleting genuine user movies
    console.log('Clicking Cancel button in modal...');
    await cdp.evaluate(`(() => {
      const cancelBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Cancel');
      if (cancelBtn) cancelBtn.click();
    })()`);
    await sleep(800);

    const isModalClosed = await cdp.evaluate(`(() => {
      return document.querySelector('[role="dialog"]') === null;
    })()`);
    console.log(`Modal closed cleanly upon Cancel click: ${isModalClosed}`);

    console.log('\n✅ BROWSER UI VERIFICATION COMPLETED SUCCESSFULLY!');
  } finally {
    cdp.close();
    proc.kill();
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error('\n❌ BROWSER VERIFICATION FAILED:', err);
  process.exit(1);
});
