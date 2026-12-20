export interface LanMovie {
  id: string;
  title: string;
  fileName: string;
  size: number;
  format: string;
  mimeType: string;
  modifiedAt: string;
}

export interface LanPingResult {
  reachable: boolean;
  serverName?: string;
  error?: string;
}

export type PcConnectionMode = 'local' | 'remote';

export type LanErrorCode =
  | 'INVALID_ADDRESS'
  | 'UNREACHABLE'
  | 'MIXED_CONTENT_OR_CORS'
  | 'INVALID_TOKEN'
  | 'HTTP_ERROR'
  | 'BAD_RESPONSE';

export class LanClientError extends Error {
  public code: LanErrorCode;
  constructor(code: LanErrorCode, message: string) {
    super(message);
    this.name = 'LanClientError';
    this.code = code;
  }
}

/**
 * Accepts addresses such as "192.168.1.5:6789", "http://192.168.1.5:6789/"
 * and returns a clean origin ("http://192.168.1.5:6789").
 * HTTPS addresses are also accepted (for users who run the PC server with TLS).
 */
export function normalizeServerAddress(input: string): string {
  const raw = (input || '').trim();
  if (!raw) {
    throw new LanClientError('INVALID_ADDRESS', 'Enter the PC server address.');
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  if (hasScheme && !/^https?:\/\//i.test(raw)) {
    throw new LanClientError('INVALID_ADDRESS', 'Only http:// and https:// addresses are allowed.');
  }
  const withScheme = hasScheme ? raw : `http://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new LanClientError('INVALID_ADDRESS', 'That address is not valid. Example: http://192.168.1.5:6789');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new LanClientError('INVALID_ADDRESS', 'Only http:// and https:// addresses are allowed.');
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    throw new LanClientError('INVALID_ADDRESS', 'Enter a plain address without a user name or password.');
  }
  return parsed.origin;
}

function getFetch(fetchImpl?: typeof fetch): typeof fetch {
  const fn = fetchImpl || (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fn) throw new LanClientError('UNREACHABLE', 'This browser cannot make network requests.');
  return fn;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetchImpl(url, { ...init, signal: controller?.signal });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function networkErrorMessage(base: string, mode: PcConnectionMode = 'local'): LanClientError {
  const isMixedContent =
    typeof window !== 'undefined' &&
    window.location?.protocol === 'https:' &&
    base.startsWith('http://') &&
    !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(base);
  if (isMixedContent) {
    return new LanClientError(
      'MIXED_CONTENT_OR_CORS',
      mode === 'remote'
        ? 'The KrewPlay page uses HTTPS and the PC server uses HTTP. The browser can block this request. Allow "Local network access" for this site, use HTTPS on the PC server, or open KrewPlay over http://.'
        : 'The KrewPlay page uses HTTPS and the PC server uses HTTP. The browser can block this request. Allow "Local network access" for this site, or open KrewPlay over http:// on your Wi-Fi network.'
    );
  }
  if (mode === 'remote') {
    return new LanClientError(
      'UNREACHABLE',
      `Cannot reach the PC server at ${base}. Check that the PC server is running with Remote sharing active, that Tailscale is connected on both devices with the same account, and that the address and port are correct.`
    );
  }
  return new LanClientError(
    'UNREACHABLE',
    `Cannot reach the PC server at ${base}. Check that the server is running, both devices are on the same Wi-Fi, and the address and port are correct.`
  );
}

/**
 * Check if a PC media server is reachable. This uses the public /api/ping
 * endpoint, so no token is sent.
 */
export async function pingLanServer(
  address: string,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch; mode?: PcConnectionMode } = {}
): Promise<LanPingResult> {
  let base: string;
  try {
    base = normalizeServerAddress(address);
  } catch (err: any) {
    return { reachable: false, error: err.message };
  }
  const mode = options.mode === 'remote' ? 'remote' : 'local';
  const fetchImpl = getFetch(options.fetchImpl);
  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `${base}/api/ping`,
      { method: 'GET', mode: 'cors', cache: 'no-store' },
      options.timeoutMs ?? 4000
    );
    if (!res.ok) {
      return { reachable: false, error: `PC server answered with status ${res.status}.` };
    }
    const data = await res.json().catch(() => null);
    if (!data || data.service !== 'krewplay-local-media') {
      return { reachable: false, error: `The device at ${base} is not a KrewPlay PC media server.` };
    }
    return { reachable: true, serverName: data.serverName };
  } catch {
    return { reachable: false, error: networkErrorMessage(base, mode).message };
  }
}

/**
 * Fetch the list of movies from the shared folder. Requires the access token.
 */
export async function fetchLanMovies(
  address: string,
  token: string,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch; mode?: PcConnectionMode } = {}
): Promise<LanMovie[]> {
  const mode = options.mode === 'remote' ? 'remote' : 'local';
  const base = normalizeServerAddress(address);
  const cleanToken = (token || '').trim();
  if (!cleanToken) {
    throw new LanClientError('INVALID_TOKEN', 'Enter the access token shown in the PC server window.');
  }
  const fetchImpl = getFetch(options.fetchImpl);
  let res: Response;
  try {
    res = await fetchWithTimeout(
      fetchImpl,
      `${base}/api/movies`,
      {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        headers: { 'X-KrewPlay-Token': cleanToken },
      },
      options.timeoutMs ?? 6000
    );
  } catch {
    throw networkErrorMessage(base, mode);
  }
  if (res.status === 401) {
    throw new LanClientError('INVALID_TOKEN', 'The access token is not correct. Copy the token again from the PC server window.');
  }
  if (!res.ok) {
    throw new LanClientError('HTTP_ERROR', `PC server answered with status ${res.status}.`);
  }
  const data = await res.json().catch(() => null);
  if (!data || !Array.isArray(data.movies)) {
    throw new LanClientError('BAD_RESPONSE', 'The PC server sent an unexpected answer.');
  }
  return data.movies as LanMovie[];
}

/**
 * Build a direct streaming URL for a movie. The token is passed as a query
 * parameter because the HTML <video> element cannot send custom headers.
 */
export function buildLanStreamUrl(address: string, movieId: string, token: string): string {
  const base = normalizeServerAddress(address);
  return `${base}/stream/${encodeURIComponent(movieId)}?token=${encodeURIComponent((token || '').trim())}`;
}

export function formatLanBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / 1024 / 1024;
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb < 1) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${mb.toFixed(1)} MB`;
}
