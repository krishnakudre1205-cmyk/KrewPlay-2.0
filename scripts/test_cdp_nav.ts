import { spawn } from 'child_process';
import http from 'http';
import WebSocket from 'ws';
import os from 'os';
import path from 'path';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

function fetchJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve(JSON.parse(data)));
    }).on('error', reject);
  });
}

async function test() {
  const profileDir = path.join(os.tmpdir(), 'chrome_nav_test_' + Date.now());
  const chrome = spawn(CHROME_PATH, [
    '--remote-debugging-port=9232',
    `--user-data-dir=${profileDir}`,
    '--headless=new',
    'about:blank',
  ]);

  try {
    let wsUrl = '';
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try {
        const targets = await fetchJson('http://127.0.0.1:9232/json');
        const page = targets.find((t: any) => t.type === 'page');
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {}
    }

    console.log('wsUrl:', wsUrl);
    const ws = new WebSocket(wsUrl);
    await new Promise((r) => ws.on('open', r));

    let id = 1;
    function send(method: string, params: any = {}): Promise<any> {
      return new Promise((resolve, reject) => {
        const curId = id++;
        const handler = (data: WebSocket.Data) => {
          const msg = JSON.parse(data.toString());
          if (msg.id === curId) {
            ws.off('message', handler);
            if (msg.error) reject(new Error(msg.error.message));
            else resolve(msg.result);
          }
        };
        ws.on('message', handler);
        ws.send(JSON.stringify({ id: curId, method, params }));
      });
    }

    let loaded = false;
    ws.on('message', (data: WebSocket.Data) => {
      const msg = JSON.parse(data.toString());
      if (msg.method === 'Page.loadEventFired') {
        console.log('✓ Page.loadEventFired received!');
        loaded = true;
      }
      if (msg.method === 'Runtime.consoleAPICalled') {
        console.log('[Console]:', msg.params.args.map((a: any) => a.value || a.description).join(' '));
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        console.error('[Exception]:', msg.params.exceptionDetails?.text, msg.params.exceptionDetails?.exception?.description);
      }
    });

    await send('Page.enable');
    await send('Runtime.enable');

    console.log('Navigating to http://localhost:5173/room/TEST...');
    await send('Page.navigate', { url: 'http://localhost:5173/room/TEST' });

    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (loaded) break;
    }

    console.log('Polling for React mount in #root...');
    let mounted = false;
    for (let poll = 1; poll <= 15; poll++) {
      await new Promise((r) => setTimeout(r, 1000));
      const chk = await send('Runtime.evaluate', {
        expression: `(() => ({
          href: window.location.href,
          title: document.title,
          rootChildren: document.getElementById('root')?.children.length || 0,
          hasVideo: !!document.querySelector('video'),
          hasDashAdapter: !!window.__dashAdapter,
          text: document.body?.innerText?.slice(0, 80)
        }))()`,
        returnByValue: true,
      });
      console.log(`  [React Poll ${poll}s]:`, JSON.stringify(chk.result?.value));
      if (chk.result?.value?.rootChildren > 0 || chk.result?.value?.hasVideo) {
        mounted = true;
        break;
      }
    }
    ws.close();
  } finally {
    chrome.kill();
  }
}

test().catch(console.error);
