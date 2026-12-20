import { describe, it, expect, vi } from 'vitest';
import {
  isTailscaleIpv4,
  getTailscaleInterfaceIp,
  parseTailscaleStatus,
  tailscaleCandidates,
  detectTailscale,
  describeTailscale,
} from './tailscale.mjs';

const RUNNING_JSON = JSON.stringify({
  BackendState: 'Running',
  Self: {
    HostName: 'DESKTOP-KREW',
    DNSName: 'desktop-krew.tailnet.ts.net.',
    TailscaleIPs: ['100.64.1.20', 'fd7a:115c:a1e0::1'],
  },
});

const STOPPED_JSON = JSON.stringify({
  BackendState: 'Stopped',
  Self: { HostName: 'DESKTOP-KREW', TailscaleIPs: [] },
});

describe('Tailscale detection helpers', () => {
  it('recognizes Tailscale 100.64.0.0/10 IPv4 addresses', () => {
    expect(isTailscaleIpv4('100.64.0.1')).toBe(true);
    expect(isTailscaleIpv4('100.101.102.103')).toBe(true);
    expect(isTailscaleIpv4('100.127.255.254')).toBe(true);
    expect(isTailscaleIpv4('100.63.255.255')).toBe(false);
    expect(isTailscaleIpv4('100.128.0.1')).toBe(false);
    expect(isTailscaleIpv4('192.168.1.5')).toBe(false);
    expect(isTailscaleIpv4('')).toBe(false);
    expect(isTailscaleIpv4(null)).toBe(false);
  });

  it('finds a Tailscale address from network interfaces', () => {
    const interfaces = {
      Ethernet: [{ family: 'IPv4', internal: false, address: '192.168.1.5' }],
      Tailscale: [
        { family: 'IPv6', internal: false, address: 'fd7a:115c:a1e0::1' },
        { family: 'IPv4', internal: false, address: '100.64.1.20' },
      ],
    };
    expect(getTailscaleInterfaceIp(interfaces)).toBe('100.64.1.20');
    expect(getTailscaleInterfaceIp({ Ethernet: interfaces.Ethernet })).toBeNull();
    expect(getTailscaleInterfaceIp({})).toBeNull();
  });

  it('parses connected and disconnected status JSON', () => {
    const running = parseTailscaleStatus(RUNNING_JSON);
    expect(running).toMatchObject({
      installed: true,
      connected: true,
      ipv4: '100.64.1.20',
      hostname: 'DESKTOP-KREW',
      state: 'Running',
    });

    const stopped = parseTailscaleStatus(STOPPED_JSON);
    expect(stopped).toMatchObject({
      installed: true,
      connected: false,
      ipv4: null,
      state: 'Stopped',
    });

    expect(parseTailscaleStatus('not json')).toBeNull();
    expect(parseTailscaleStatus('')).toBeNull();
  });

  it('lists platform-specific Tailscale executable candidates', () => {
    const win = tailscaleCandidates({ platform: 'win32', env: { ProgramFiles: 'C:\\Program Files' } });
    expect(win).toContain('C:\\Program Files\\Tailscale\\tailscale.exe');
    expect(win).toContain('tailscale');

    const custom = tailscaleCandidates({ platform: 'linux', env: { TAILSCALE_BIN: '/opt/ts/tailscale' } });
    expect(custom[0]).toBe('/opt/ts/tailscale');
  });

  it('detects a connected Tailscale from CLI status output', async () => {
    const execImpl = vi.fn().mockResolvedValue({ error: null, stdout: RUNNING_JSON, stderr: '' });
    const result = await detectTailscale({
      platform: 'linux',
      env: {},
      interfaces: {},
      existsSync: () => true,
      execImpl,
    });
    expect(result.installed).toBe(true);
    expect(result.connected).toBe(true);
    expect(result.ipv4).toBe('100.64.1.20');
    expect(result.hostname).toBe('DESKTOP-KREW');
    expect(execImpl).toHaveBeenCalledWith(
      '/usr/bin/tailscale',
      ['status', '--json'],
      expect.objectContaining({ timeout: 4000 })
    );
  });

  it('reports installed but not connected when Tailscale is stopped', async () => {
    const execImpl = vi.fn().mockResolvedValue({ error: null, stdout: STOPPED_JSON, stderr: '' });
    const result = await detectTailscale({
      platform: 'linux',
      env: {},
      interfaces: {},
      existsSync: () => false,
      execImpl,
    });
    expect(result.installed).toBe(true);
    expect(result.connected).toBe(false);
    expect(result.ipv4).toBeNull();
    expect(describeTailscale(result)).toContain('not connected');
  });

  it('reports not installed when the CLI is missing and no interface exists', async () => {
    const enoent = Object.assign(new Error('spawn tailscale ENOENT'), { code: 'ENOENT' });
    const execImpl = vi.fn().mockResolvedValue({ error: enoent, stdout: '', stderr: '' });
    const result = await detectTailscale({
      platform: 'linux',
      env: {},
      interfaces: {},
      existsSync: () => false,
      execImpl,
    });
    expect(result.installed).toBe(false);
    expect(result.connected).toBe(false);
    expect(result.ipv4).toBeNull();
    expect(describeTailscale(result)).toBe('Not installed');
  });

  it('falls back to the Tailscale network interface when the CLI status fails', async () => {
    const failed = Object.assign(new Error('service not running'), { code: 1 });
    const execImpl = vi.fn().mockResolvedValue({ error: failed, stdout: '', stderr: 'Tailscale is stopped' });
    const result = await detectTailscale({
      platform: 'linux',
      env: {},
      interfaces: {
        tailscale0: [{ family: 'IPv4', internal: false, address: '100.101.1.2' }],
      },
      existsSync: () => false,
      execImpl,
    });
    expect(result.installed).toBe(true);
    expect(result.connected).toBe(true);
    expect(result.ipv4).toBe('100.101.1.2');
    expect(result.state).toBe('interface-only');
  });
});
