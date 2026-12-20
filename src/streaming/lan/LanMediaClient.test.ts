import { describe, it, expect, vi } from 'vitest';
import {
  LanClientError,
  buildLanStreamUrl,
  fetchLanMovies,
  formatLanBytes,
  normalizeServerAddress,
  pingLanServer,
} from './LanMediaClient';

describe('LanMediaClient', () => {
  it('normalizes common PC server address formats', () => {
    expect(normalizeServerAddress('192.168.1.5:6789')).toBe('http://192.168.1.5:6789');
    expect(normalizeServerAddress(' http://192.168.1.5:6789/ ')).toBe('http://192.168.1.5:6789');
    expect(normalizeServerAddress('https://my-pc.local:6789')).toBe('https://my-pc.local:6789');
    expect(normalizeServerAddress('http://localhost:6789/some/path')).toBe('http://localhost:6789');
  });

  it('rejects invalid addresses', () => {
    expect(() => normalizeServerAddress('')).toThrow(LanClientError);
    expect(() => normalizeServerAddress('ftp://192.168.1.5')).toThrow(LanClientError);
    expect(() => normalizeServerAddress('http://user:pass@192.168.1.5:6789')).toThrow(LanClientError);
  });

  it('builds an encoded stream URL with the token', () => {
    expect(buildLanStreamUrl('192.168.1.5:6789', 'abc123', 'tok/en+1')).toBe(
      'http://192.168.1.5:6789/stream/abc123?token=tok%2Fen%2B1'
    );
  });

  it('ping succeeds when the PC server answers with the expected service', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ service: 'krewplay-local-media', version: 1, serverName: 'DESKTOP-PC' }),
    }) as any;
    const result = await pingLanServer('192.168.1.5:6789', { fetchImpl });
    expect(result.reachable).toBe(true);
    expect(result.serverName).toBe('DESKTOP-PC');
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://192.168.1.5:6789/api/ping',
      expect.objectContaining({ method: 'GET' })
    );
  });

  it('ping reports unreachable when fetch fails or the service is different', async () => {
    const failFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as any;
    const failed = await pingLanServer('192.168.1.5:6789', { fetchImpl: failFetch });
    expect(failed.reachable).toBe(false);
    expect(failed.error).toContain('Cannot reach the PC server');

    const otherFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ service: 'something-else' }),
    }) as any;
    const other = await pingLanServer('192.168.1.5:6789', { fetchImpl: otherFetch });
    expect(other.reachable).toBe(false);
    expect(other.error).toContain('not a KrewPlay PC media server');
  });

  it('fetchLanMovies sends the token header and returns the movie list', async () => {
    const movies = [
      { id: 'a1', title: 'Alpha', fileName: 'Alpha.mp4', size: 100, format: 'mp4', mimeType: 'video/mp4', modifiedAt: '2026-01-01T00:00:00.000Z' },
    ];
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ movies }),
    }) as any;
    const result = await fetchLanMovies('http://192.168.1.5:6789', 'secret-token', { fetchImpl });
    expect(result).toEqual(movies);
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://192.168.1.5:6789/api/movies',
      expect.objectContaining({ headers: { 'X-KrewPlay-Token': 'secret-token' } })
    );
  });

  it('fetchLanMovies reports bad tokens, missing tokens, and network errors', async () => {
    const unauthorized = vi.fn().mockResolvedValue({ ok: false, status: 401 }) as any;
    await expect(
      fetchLanMovies('192.168.1.5:6789', 'bad-token', { fetchImpl: unauthorized })
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN' });

    await expect(
      fetchLanMovies('192.168.1.5:6789', '', { fetchImpl: unauthorized })
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN' });

    const offline = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as any;
    await expect(
      fetchLanMovies('192.168.1.5:6789', 'token', { fetchImpl: offline })
    ).rejects.toMatchObject({ code: 'UNREACHABLE' });

    const serverError = vi.fn().mockResolvedValue({ ok: false, status: 500 }) as any;
    await expect(
      fetchLanMovies('192.168.1.5:6789', 'token', { fetchImpl: serverError })
    ).rejects.toMatchObject({ code: 'HTTP_ERROR' });
  });

  it('gives Remote Network hints when Tailscale is unreachable', async () => {
    const offline = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as any;

    const ping = await pingLanServer('100.64.1.20:6790', { fetchImpl: offline, mode: 'remote' });
    expect(ping.reachable).toBe(false);
    expect(ping.error).toContain('Cannot reach the PC server');
    expect(ping.error).toContain('Tailscale');

    await expect(
      fetchLanMovies('http://100.64.1.20:6790', 'remote-token', { fetchImpl: offline, mode: 'remote' })
    ).rejects.toMatchObject({ code: 'UNREACHABLE', message: expect.stringContaining('Remote sharing') });

    const localPing = await pingLanServer('192.168.1.5:6789', { fetchImpl: offline, mode: 'local' });
    expect(localPing.error).toContain('same Wi-Fi');
  });

  it('normalizes a Tailscale 100.x remote address', () => {
    expect(normalizeServerAddress('100.64.1.20:6790')).toBe('http://100.64.1.20:6790');
  });

  it('formats byte sizes', () => {
    expect(formatLanBytes(0)).toBe('0 MB');
    expect(formatLanBytes(512 * 1024)).toBe('512 KB');
    expect(formatLanBytes(10 * 1024 * 1024)).toBe('10.0 MB');
    expect(formatLanBytes(2.5 * 1024 * 1024 * 1024)).toBe('2.50 GB');
  });
});
