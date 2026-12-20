#!/usr/bin/env node
/**
 * KrewPlay PC Media Server - Windows PC launcher
 *
 * Streams ONE selected folder from this PC to KrewPlay.
 *
 *  - Local Network mode: devices on the same Wi-Fi use the LAN address.
 *  - Remote Network mode: devices on the same private Tailscale network use
 *    the Tailscale address. No router port is opened and nothing is uploaded.
 *
 * Usage:
 *   node local-server/server.mjs --folder "D:\Movies" --port 6789
 */

import readline from 'node:readline';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startMediaServer, isStrongToken, MIN_TOKEN_LENGTH } from './mediaServer.mjs';
import { detectTailscale, describeTailscale } from './tailscale.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PID_FILE = path.join(__dirname, '.krewplay-server.pid');

function parseArgs(argv) {
  const args = {
    port: Number(process.env.KREWPLAY_LOCAL_PORT || 6789),
    remotePort: Number(process.env.KREWPLAY_REMOTE_PORT || 6790),
    host: '0.0.0.0',
  };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    const next = argv[i + 1];
    if (key === '--folder' || key === '-f') {
      args.folder = next;
      i++;
    } else if (key === '--port' || key === '-p') {
      args.port = Number(next);
      i++;
    } else if (key === '--token' || key === '-t') {
      args.token = next;
      i++;
    } else if (key === '--host') {
      args.host = next;
      i++;
    } else if (key === '--origins') {
      args.origins = (next || '').split(',').map((s) => s.trim()).filter(Boolean);
      i++;
    } else if (key === '--cert') {
      args.cert = next;
      i++;
    } else if (key === '--key') {
      args.key = next;
      i++;
    } else if (key === '--remote') {
      args.remote = true;
    } else if (key === '--no-remote') {
      args.noRemote = true;
    } else if (key === '--remote-port') {
      args.remotePort = Number(next);
      i++;
    } else if (key === '--remote-host') {
      args.remoteHost = next;
      i++;
    } else if (key === '--no-prompt') {
      args.noPrompt = true;
    } else if (key === '--help' || key === '-h') {
      args.help = true;
    }
  }
  return args;
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

function isValidPort(port) {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`
KrewPlay PC Media Server

Local Network mode (same Wi-Fi):
  --folder, -f <path>   Folder to share (required, or you will be asked)
  --port, -p <number>   Local port to listen on (default: 6789)
  --host <address>      Local bind address (default: 0.0.0.0)

Remote Network mode (private Tailscale network, no public internet exposure):
  --remote              Start Remote sharing at startup when Tailscale is connected
  --no-remote           Do not ask about Remote sharing
  --remote-port <n>     Tailscale-only port (default: 6790)
  --remote-host <ip>    Tailscale address to bind (default: detected 100.x address)

Security:
  --token, -t <token>   Fixed access token (min ${MIN_TOKEN_LENGTH} characters).
                        Default: a new strong random token each start.
  --origins <list>      Comma separated website origins for CORS (default: *)
  --cert <file>         Optional TLS certificate (PEM) for HTTPS
  --key <file>          Optional TLS private key (PEM) for HTTPS
  --no-prompt           Do not ask interactive questions

Only the selected folder is shared. Nothing is uploaded to any cloud service.
Press Ctrl+C to stop the server.
`);
    return;
  }

  let folder = args.folder;
  if (!folder) {
    folder = (await ask('Movie folder path (example D:\\Movies): ')).trim().replace(/^"|"$/g, '');
  }
  if (!folder) {
    console.error('No folder given. Server not started.');
    process.exitCode = 1;
    return;
  }
  folder = path.resolve(folder);
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
    console.error(`Folder not found: ${folder}`);
    process.exitCode = 1;
    return;
  }
  if (!isValidPort(args.port)) {
    console.error('Port must be a number between 1 and 65535.');
    process.exitCode = 1;
    return;
  }
  if (!isValidPort(args.remotePort)) {
    console.error('Remote port must be a number between 1 and 65535.');
    process.exitCode = 1;
    return;
  }
  if (args.remotePort === args.port) {
    console.error('Remote port must be different from the local port.');
    process.exitCode = 1;
    return;
  }
  if (args.token !== undefined && !isStrongToken(args.token)) {
    console.error(`The access token must be at least ${MIN_TOKEN_LENGTH} characters with no spaces.`);
    process.exitCode = 1;
    return;
  }

  // Detect Tailscale before starting. This only reads status; it never changes
  // the Tailscale setup and never opens a router port.
  const tailscale = await detectTailscale();

  const commonOptions = {
    folder,
    token: args.token,
    allowedOrigins: args.origins && args.origins.length > 0 ? args.origins : ['*'],
    tls: args.cert && args.key ? { cert: args.cert, key: args.key } : null,
  };

  let instance;
  try {
    instance = await startMediaServer({
      ...commonOptions,
      port: args.port,
      host: args.host,
    });
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`Port ${args.port} is already in use. Try another port with --port.`);
    } else if (err && err.code === 'EACCES') {
      console.error(`Permission denied for port ${args.port}. Try a port above 1024.`);
    } else {
      console.error(`Could not start server: ${err && err.message ? err.message : err}`);
    }
    process.exitCode = 1;
    return;
  }

  // Remember this process so stop-krewplay-pc-server.bat can stop it.
  try {
    fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');
  } catch {
    // A read-only folder must not stop the server.
  }

  const scheme = commonOptions.tls ? 'https' : 'http';
  let remoteInstance = null;
  let remoteAddress = null;

  const printRemoteStatus = () => {
    console.log(` Tailscale     : ${describeTailscale(tailscale)}`);
    if (tailscale.installed && !tailscale.connected) {
      console.log('                 Install/open Tailscale and sign in to use Remote Network mode.');
    } else if (!tailscale.installed) {
      console.log('                 Optional: install Tailscale from https://tailscale.com/download');
    }
    if (remoteInstance && remoteAddress) {
      console.log(` Remote sharing: ACTIVE`);
      console.log(` Remote address: ${remoteAddress}`);
      console.log('                 Works only for devices signed in to your Tailscale network.');
    } else {
      console.log(` Remote sharing: STOPPED`);
      console.log('                 Type r + Enter to start Remote sharing (Tailscale must be connected).');
    }
  };

  const startRemote = async () => {
    if (remoteInstance) return true;
    if (!tailscale.connected || !tailscale.ipv4) {
      console.error('Remote sharing not started: Tailscale is not installed, not connected, or has no 100.x address.');
      console.error('Install Tailscale on this PC, sign in, and run the server again.');
      return false;
    }
    const remoteHost = args.remoteHost || tailscale.ipv4;
    try {
      remoteInstance = await startMediaServer({
        ...commonOptions,
        // Remote sharing must use the same token that is shown in the window.
        token: instance.token,
        allowedOrigins: commonOptions.allowedOrigins,
        tls: commonOptions.tls,
        port: args.remotePort,
        host: remoteHost,
      });
      remoteAddress = `${scheme}://${remoteHost}:${remoteInstance.port}`;
      console.log('');
      console.log(` Remote sharing STARTED. Remote address: ${remoteAddress}`);
      console.log(' Only devices in your Tailscale network can reach this address. No router port was opened.');
      return true;
    } catch (err) {
      remoteInstance = null;
      remoteAddress = null;
      if (err && err.code === 'EADDRINUSE') {
        console.error(`Remote port ${args.remotePort} is already in use. Use --remote-port with another port.`);
      } else if (err && err.code === 'EADDRNOTAVAIL') {
        console.error(`Cannot bind to ${remoteHost}. Check the Tailscale address or use --remote-host.`);
      } else {
        console.error(`Could not start Remote sharing: ${err && err.message ? err.message : err}`);
      }
      return false;
    }
  };

  const stopRemote = async () => {
    if (!remoteInstance) return;
    try {
      await remoteInstance.close();
    } catch {
      // Ignore close errors during shutdown.
    }
    remoteInstance = null;
    remoteAddress = null;
    console.log('Remote sharing STOPPED.');
  };

  console.log('');
  console.log('==========================================================');
  console.log(' KrewPlay PC Media Server is RUNNING');
  console.log('==========================================================');
  console.log(` Shared folder : ${instance.folder}`);
  console.log(` Local port    : ${instance.port}`);
  console.log(` PC address    : ${instance.urls.local}`);
  if (instance.urls.lan.length > 0) {
    instance.urls.lan.forEach((u) => console.log(` Phone address : ${u}  (Local Network mode, same Wi-Fi)`));
  } else {
    console.log(' Phone address : No Wi-Fi / LAN IPv4 address found. Connect the PC to Wi-Fi for Local Network mode.');
  }
  console.log(` Access token  : ${instance.token}`);
  console.log('');
  printRemoteStatus();
  console.log('');
  console.log(' How to connect:');
  console.log('  1. Keep this window open while you watch.');
  console.log('  2. On KrewPlay choose "Stream from My PC".');
  console.log('  3. Local Network mode: enter a Phone address and the access token. Same Wi-Fi only.');
  console.log('  4. Remote Network mode: start Remote sharing, then enter the Remote address and token.');
  console.log('     Both devices must be signed in to the same Tailscale account.');
  console.log('  5. Windows Firewall: allow Node.js on PRIVATE networks only.');
  console.log('');
  console.log(' Remote streaming speed depends on this PC\'s internet upload speed.');
  console.log(' Movies are streamed directly from this PC. Nothing is uploaded to any cloud.');
  console.log('');
  console.log(' Commands: r = start/stop Remote sharing, s = status, t = show address/token, q = stop');
  console.log(' Press Ctrl+C to stop the server.');
  console.log('==========================================================');
  console.log('');

  // Optionally ask before starting Remote sharing. It never starts silently.
  if (!args.noRemote && !args.remote && !args.noPrompt && process.stdin.isTTY) {
    if (tailscale.connected && tailscale.ipv4) {
      const answer = (await ask(`Start Remote Network sharing through Tailscale (${tailscale.ipv4})? (y/N): `)).trim().toLowerCase();
      if (answer === 'y' || answer === 'yes') {
        await startRemote();
      } else {
        console.log('Remote sharing stays STOPPED. Type r + Enter at any time to start it.');
      }
    } else if (!tailscale.installed) {
      console.log('Tailscale not found. Local Network mode works now. For Remote Network mode install Tailscale.');
    } else {
      console.log('Tailscale is not connected. Connect Tailscale to use Remote Network mode.');
    }
  } else if (args.remote) {
    if (!(await startRemote())) {
      // Keep the local server running even when Remote sharing cannot start.
      console.log('Local Network mode is still running.');
    }
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\nStopping server...');
    try {
      await stopRemote();
      await instance.close();
    } finally {
      try {
        fs.unlinkSync(PID_FILE);
      } catch {
        // Already removed.
      }
      process.exit(0);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', () => {
    try {
      fs.unlinkSync(PID_FILE);
    } catch {
      // Already removed.
    }
  });

  // Interactive command loop (type a letter and press Enter).
  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
    rl.on('line', async (raw) => {
      const cmd = raw.trim().toLowerCase();
      if (cmd === 'r' || cmd === 'remote') {
        if (remoteInstance) await stopRemote();
        else await startRemote();
      } else if (cmd === 's' || cmd === 'status') {
        console.log('');
        console.log(` Local server  : RUNNING on port ${instance.port}`);
        console.log(` Phone address : ${instance.urls.lan.length > 0 ? instance.urls.lan.join(', ') : 'No LAN address found'}`);
        printRemoteStatus();
        console.log('');
      } else if (cmd === 't' || cmd === 'token') {
        console.log('');
        console.log(` Access token  : ${instance.token}`);
        if (remoteAddress) console.log(` Remote address: ${remoteAddress}`);
        if (instance.urls.lan.length > 0) console.log(` Phone address : ${instance.urls.lan.join(', ')}`);
        console.log('');
      } else if (cmd === 'q' || cmd === 'quit' || cmd === 'stop') {
        rl.close();
        await shutdown();
      } else if (cmd) {
        console.log('Unknown command. Use r (remote sharing), s (status), t (address/token), q (stop).');
      }
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
