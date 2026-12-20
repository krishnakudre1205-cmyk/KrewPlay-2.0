/**
 * Tailscale detection helpers for the KrewPlay PC Media Server.
 *
 * Tailscale creates a private network (a "tailnet") between devices signed in
 * to the same account. Devices get a private 100.x.y.z address. Traffic is
 * encrypted end to end by Tailscale. KrewPlay does not open any router port.
 *
 * This file only reads status. It never changes the Tailscale setup.
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Tailscale uses addresses in the 100.64.0.0/10 range (RFC 6598).
 */
export function isTailscaleIpv4(ip) {
  if (typeof ip !== 'string') return false;
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (String(nums[0]) !== parts[0] || String(nums[1]) !== parts[1]) {
    // Reject octal-like or empty parts such as "010".
    if (!/^\d{1,3}$/.test(parts[0]) || !/^\d{1,3}$/.test(parts[1])) return false;
  }
  if (nums[0] !== 100) return false;
  return nums[1] >= 64 && nums[1] <= 127;
}

/**
 * Find a Tailscale IPv4 address from the network interfaces. This works even
 * when the Tailscale command line tool is not in PATH.
 */
export function getTailscaleInterfaceIp(interfaces = os.networkInterfaces()) {
  if (!interfaces || typeof interfaces !== 'object') return null;
  for (const name of Object.keys(interfaces)) {
    for (const info of interfaces[name] || []) {
      if (!info) continue;
      // Newer Node reports "IPv4"; some systems report 4.
      const isV4 = info.family === 'IPv4' || info.family === 4;
      if (isV4 && !info.internal && isTailscaleIpv4(info.address)) {
        return info.address;
      }
    }
  }
  return null;
}

/**
 * Parse the JSON output of `tailscale status --json`.
 * Returns a small status object or null when the input is not valid JSON.
 */
export function parseTailscaleStatus(jsonText) {
  if (!jsonText || typeof jsonText !== 'string') return null;
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const backendState = typeof data.BackendState === 'string' ? data.BackendState : '';
  const self = data.Self && typeof data.Self === 'object' ? data.Self : {};
  const ips = Array.isArray(self.TailscaleIPs) ? self.TailscaleIPs : [];
  const ipv4 = ips.find((ip) => typeof ip === 'string' && isTailscaleIpv4(ip)) || null;
  const connected = backendState === 'Running' && Boolean(ipv4);
  const hostname =
    (typeof self.HostName === 'string' && self.HostName) ||
    (typeof self.DNSName === 'string' && self.DNSName.replace(/\.$/, '')) ||
    null;
  return {
    installed: true,
    connected,
    ipv4,
    hostname,
    state: backendState || 'unknown',
    error: null,
  };
}

/**
 * Candidate paths for the Tailscale command line tool.
 */
export function tailscaleCandidates(options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const candidates = [];
  if (env.TAILSCALE_BIN) candidates.push(env.TAILSCALE_BIN);
  if (platform === 'win32') {
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    candidates.push(`${programFiles.replace(/[\\/]+$/, '')}\\Tailscale\\tailscale.exe`);
    candidates.push(`${programFilesX86.replace(/[\\/]+$/, '')}\\Tailscale\\tailscale.exe`);
    candidates.push('tailscale.exe');
    candidates.push('tailscale');
  } else if (platform === 'darwin') {
    candidates.push('/Applications/Tailscale.app/Contents/MacOS/Tailscale');
    candidates.push('/opt/homebrew/bin/tailscale');
    candidates.push('/usr/local/bin/tailscale');
    candidates.push('tailscale');
  } else {
    candidates.push('/usr/bin/tailscale');
    candidates.push('/usr/local/bin/tailscale');
    candidates.push('tailscale');
  }
  return candidates;
}

function defaultExec(candidate, args, options) {
  return new Promise((resolve) => {
    try {
      execFile(candidate, args, options, (error, stdout, stderr) => {
        resolve({ error, stdout: String(stdout || ''), stderr: String(stderr || '') });
      });
    } catch (err) {
      resolve({ error: err, stdout: '', stderr: '' });
    }
  });
}

function isAbsoluteCandidate(candidate) {
  return path.isAbsolute(candidate) || /^[A-Za-z]:[\\/]/.test(candidate);
}

/**
 * Detect Tailscale on this PC.
 *
 * Returns:
 *   {
 *     installed: boolean,   // CLI found or a Tailscale network interface exists
 *     connected: boolean,   // Tailscale is logged in and running
 *     ipv4: string | null,  // the PC's Tailscale address (100.x.y.z)
 *     hostname: string | null,
 *     state: string,        // Tailscale backend state, e.g. "Running"
 *     cliPath: string | null,
 *     error: string | null,
 *   }
 */
export async function detectTailscale(options = {}) {
  const {
    platform = process.platform,
    env = process.env,
    interfaces = os.networkInterfaces(),
    existsSync = fs.existsSync,
    execImpl = defaultExec,
    timeoutMs = 4000,
  } = options;

  const interfaceIp = getTailscaleInterfaceIp(interfaces);
  const candidates = tailscaleCandidates({ platform, env });
  let foundCli = null;
  let lastError = null;

  for (const candidate of candidates) {
    if (isAbsoluteCandidate(candidate) && !existsSync(candidate)) continue;
    const result = await execImpl(candidate, ['status', '--json'], {
      timeout: timeoutMs,
      windowsHide: true,
    });
    const parsed = parseTailscaleStatus(result.stdout);
    if (parsed) {
      foundCli = candidate;
      return {
        ...parsed,
        ipv4: parsed.ipv4 || interfaceIp || null,
        connected: parsed.connected || (parsed.state === 'Running' && Boolean(parsed.ipv4 || interfaceIp)),
        cliPath: foundCli,
      };
    }
    const errCode = result.error && result.error.code;
    if (errCode === 'ENOENT' || errCode === 'EACCES') {
      // Tool not at this path (or not executable). Try the next candidate.
      continue;
    }
    // CLI exists, but the command failed (for example the service is stopped
    // or not logged in). Keep the error and stop trying other candidates.
    foundCli = candidate;
    lastError = (result.error && result.error.message) || result.stderr || 'Tailscale status failed';
    break;
  }

  const installed = Boolean(foundCli || interfaceIp);
  const connected = Boolean(interfaceIp) && (lastError === null || Boolean(interfaceIp));
  if (foundCli && interfaceIp) {
    return {
      installed: true,
      connected: true,
      ipv4: interfaceIp,
      hostname: os.hostname(),
      state: 'interface-only',
      cliPath: foundCli,
      error: null,
    };
  }
  return {
    installed,
    connected: installed ? connected && Boolean(interfaceIp) : false,
    ipv4: interfaceIp || null,
    hostname: null,
    state: installed ? (interfaceIp ? 'interface-only' : 'stopped') : 'not-installed',
    cliPath: foundCli,
    error: installed ? lastError : null,
  };
}

/**
 * Build a short human-readable description of a Tailscale status object.
 */
export function describeTailscale(status) {
  if (!status) return 'Unknown';
  if (!status.installed) return 'Not installed';
  if (status.connected && status.ipv4) return `Connected (${status.ipv4})`;
  if (status.ipv4) return `Interface present (${status.ipv4}), service state unknown`;
  return 'Installed, but not connected';
}
