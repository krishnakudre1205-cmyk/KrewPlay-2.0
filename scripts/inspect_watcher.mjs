import WebSocket from 'ws';

async function main() {
  const ws = new WebSocket('ws://127.0.0.1:9223/devtools/page/31A340DF3513A7479CA41B543BE03931');
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({
    id: 1,
    method: 'Runtime.evaluate',
    params: {
      expression: `(() => {
        return {
          title: document.title,
          url: window.location.href,
          text: document.body.innerText.slice(0, 300),
          yt: typeof window.__ytPlayer,
          ytReady: !!window.__ytPlayer,
          target: typeof window.__playbackTarget,
          hasIframe: !!document.querySelector('iframe'),
          socketConnected: !!window.__krewplaySocket?.connected,
        };
      })()`,
      returnByValue: true
    }
  }));
  ws.on('message', d => {
    console.log(JSON.stringify(JSON.parse(d.toString()), null, 2));
    process.exit(0);
  });
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
