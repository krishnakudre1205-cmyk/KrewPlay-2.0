import React, { useEffect, useState } from 'react';
import { HardDrive, RefreshCw, Wifi, WifiOff, Loader2, Play, FileVideo, AlertTriangle, Check, Shield, Globe } from 'lucide-react';
import {
  LanMovie,
  LanClientError,
  PcConnectionMode,
  buildLanStreamUrl,
  fetchLanMovies,
  formatLanBytes,
  normalizeServerAddress,
  pingLanServer,
} from '../../streaming/lan/LanMediaClient';

export interface PcStreamSelection {
  movieId: string;
  movieName: string;
  videoUrl: string;
  fileSize?: number;
  format?: string;
  connectionMode: PcConnectionMode;
}

interface PcStreamPanelProps {
  onSelectMovie: (selection: PcStreamSelection) => void;
}

const ADDRESS_KEYS: Record<PcConnectionMode, string> = {
  local: 'krewplay_pc_server_address',
  remote: 'krewplay_pc_remote_address',
};
const TOKEN_KEYS: Record<PcConnectionMode, string> = {
  local: 'krewplay_pc_server_token',
  remote: 'krewplay_pc_remote_token',
};
const MODE_KEY = 'krewplay_pc_connection_mode';

function readStored(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

type ConnectionState = 'disconnected' | 'checking' | 'connected';

export const PcStreamPanel: React.FC<PcStreamPanelProps> = ({ onSelectMovie }) => {
  const [mode, setMode] = useState<PcConnectionMode>(() => {
    return readStored(MODE_KEY) === 'remote' ? 'remote' : 'local';
  });
  const [address, setAddress] = useState<string>(() => readStored(ADDRESS_KEYS[mode]));
  const [token, setToken] = useState<string>(() => readStored(TOKEN_KEYS[mode]));
  const [connection, setConnection] = useState<ConnectionState>('disconnected');
  const [serverName, setServerName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [movies, setMovies] = useState<LanMovie[]>([]);
  const [loadingMovies, setLoadingMovies] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [connectedBase, setConnectedBase] = useState<string>('');

  useEffect(() => {
    try {
      if (address) localStorage.setItem(ADDRESS_KEYS[mode], address);
      if (token) localStorage.setItem(TOKEN_KEYS[mode], token);
    } catch {
      // localStorage can be blocked in private mode; connection still works
    }
  }, [address, token, mode]);

  useEffect(() => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      // Ignore storage limits.
    }
  }, [mode]);

  const isRemote = mode === 'remote';

  const switchMode = (next: PcConnectionMode) => {
    if (next === mode) return;
    setMode(next);
    setAddress(readStored(ADDRESS_KEYS[next]));
    setToken(readStored(TOKEN_KEYS[next]));
    setConnection('disconnected');
    setServerName(null);
    setError(null);
    setMovies([]);
    setSelectedId(null);
    setConnectedBase('');
  };

  const loadMovies = async (base: string, currentToken: string, currentMode: PcConnectionMode) => {
    setLoadingMovies(true);
    setError(null);
    try {
      const list = await fetchLanMovies(base, currentToken, { mode: currentMode });
      setMovies(list);
      setConnection('connected');
      setConnectedBase(base);
      return true;
    } catch (err: any) {
      const message =
        err instanceof LanClientError ? err.message : 'Could not load movies from the PC server.';
      setError(message);
      setConnection('disconnected');
      setMovies([]);
      return false;
    } finally {
      setLoadingMovies(false);
    }
  };

  const handleConnect = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setServerName(null);
    let base: string;
    try {
      base = normalizeServerAddress(address);
    } catch (err: any) {
      setConnection('disconnected');
      setError(err.message || 'Enter a valid address.');
      return;
    }
    setAddress(base);
    setConnection('checking');
    const ping = await pingLanServer(base, { mode });
    if (!ping.reachable) {
      setConnection('disconnected');
      setMovies([]);
      setError(ping.error || 'PC server is not reachable.');
      return;
    }
    setServerName(ping.serverName || 'PC');
    await loadMovies(base, token, mode);
  };

  const handleRefresh = async () => {
    if (connection !== 'connected' && !connectedBase) {
      await handleConnect();
      return;
    }
    const base = connectedBase || normalizeServerAddress(address);
    await loadMovies(base, token, mode);
  };

  const handlePlay = (movie: LanMovie) => {
    let base: string;
    try {
      base = normalizeServerAddress(connectedBase || address);
    } catch (err: any) {
      setError(err.message || 'Enter a valid address.');
      return;
    }
    const streamUrl = buildLanStreamUrl(base, movie.id, token);
    setSelectedId(movie.id);
    onSelectMovie({
      movieId: `lan_${movie.id}`,
      movieName: movie.title,
      videoUrl: streamUrl,
      fileSize: movie.size,
      format: movie.format,
      connectionMode: mode,
    });
  };

  const isConnected = connection === 'connected';

  return (
    <div className="space-y-4">
      {/* Connection mode selector: Local Network (same Wi-Fi) or Remote Network (Tailscale) */}
      <div className="grid grid-cols-2 gap-1.5 bg-burgundy-950/60 p-1.5 rounded-xl border border-burgundy-900/40">
        <button
          type="button"
          data-testid="pc-mode-local"
          onClick={() => switchMode('local')}
          aria-pressed={!isRemote}
          className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
            !isRemote
              ? 'bg-maroon-700 text-white shadow-md'
              : 'text-lavender-200/60 hover:text-white'
          }`}
        >
          <Wifi className="w-3.5 h-3.5" />
          <span>Local Network</span>
        </button>
        <button
          type="button"
          data-testid="pc-mode-remote"
          onClick={() => switchMode('remote')}
          aria-pressed={isRemote}
          className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
            isRemote
              ? 'bg-maroon-700 text-white shadow-md'
              : 'text-lavender-200/60 hover:text-white'
          }`}
        >
          <Globe className="w-3.5 h-3.5" />
          <span>Remote Network</span>
        </button>
      </div>

      {/* Instruction card */}
      <div className="rounded-2xl bg-burgundy-950/60 border border-burgundy-900/50 p-4 space-y-2 text-xs text-lavender-200/80 leading-relaxed">
        <div className="flex items-center gap-2 text-lavender-100 font-bold">
          <HardDrive className="w-4 h-4 text-maroon-400" />
          <span>Stream from My PC {isRemote ? '• Remote Network' : '• Local Network'}</span>
        </div>
        {!isRemote ? (
          <>
            <ol className="list-decimal pl-5 space-y-1">
              <li>On your Windows PC, open <span className="font-mono text-lavender-100">local-server</span> and run <span className="font-mono text-lavender-100">start-krewplay-pc-server.bat</span>.</li>
              <li>Select the movie folder. The server window shows a phone address (like <span className="font-mono">http://192.168.1.5:6789</span>) and an access token.</li>
              <li>Connect this phone or computer to the same Wi-Fi network.</li>
              <li>Enter the address and token below, then press Connect.</li>
            </ol>
            <p className="text-[11px] text-lavender-400/70 flex items-start gap-1.5 pt-1">
              <Shield className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400/80" />
              <span>Movies stream directly over your Wi-Fi with HTTP Range requests. Nothing is uploaded to KrewPlay or any cloud storage. Only the folder you selected is shared.</span>
            </p>
          </>
        ) : (
          <>
            <ol className="list-decimal pl-5 space-y-1">
              <li>Install <span className="font-semibold text-lavender-100">Tailscale</span> (free) on your Windows PC and on this device, then sign in with the same account.</li>
              <li>Run <span className="font-mono text-lavender-100">start-krewplay-pc-server.bat</span> on your PC. Answer <span className="font-mono">y</span> to Remote sharing, or type <span className="font-mono">r</span> + Enter in the server window.</li>
              <li>Check that the server window shows <span className="font-semibold text-lavender-100">Remote sharing: ACTIVE</span> and a remote address (like <span className="font-mono">http://100.64.1.20:6790</span>), plus the access token.</li>
              <li>Enter the remote address and token below, then press Connect. The PC stays on and the server window stays open.</li>
            </ol>
            <p className="text-[11px] text-lavender-400/70 flex items-start gap-1.5 pt-1">
              <Shield className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400/80" />
              <span>Remote movies stream directly from your PC through your private Tailscale network with HTTP Range requests. No router port is opened and nothing is uploaded to KrewPlay or any cloud. Other devices must be signed in to the same Tailscale account.</span>
            </p>
            <p className="text-[11px] text-amber-300/80 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
              <span>Remote streaming speed depends on your PC's internet upload speed. The PC must stay awake and connected to the internet.</span>
            </p>
          </>
        )}
      </div>

      {/* Connection form */}
      <form onSubmit={handleConnect} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-lavender-300 uppercase tracking-wider">
              {isRemote ? 'Remote Server Address' : 'PC Server Address'}
            </label>
            <input
              type="text"
              data-testid="pc-server-address"
              placeholder={isRemote ? 'http://100.64.1.20:6790' : 'http://192.168.1.5:6789'}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-burgundy-950/80 border border-burgundy-900/50 text-xs text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-lavender-300 uppercase tracking-wider">
              Access Token
            </label>
            <input
              type="password"
              data-testid="pc-server-token"
              placeholder="Token from the PC server window"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
              className="w-full px-4 py-2.5 rounded-xl bg-burgundy-950/80 border border-burgundy-900/50 text-xs text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={connection === 'checking'}
            className="flex-1 py-3 rounded-xl bg-gradient-to-r from-maroon-700 to-maroon-600 hover:from-maroon-600 hover:to-maroon-500 text-white font-bold text-xs shadow-lg transition-all disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
          >
            {connection === 'checking' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Checking server...</span>
              </>
            ) : isConnected ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Reconnect</span>
              </>
            ) : (
              <>
                <Wifi className="w-3.5 h-3.5" />
                <span>Connect</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loadingMovies || connection === 'checking'}
            className="py-3 px-4 rounded-xl bg-burgundy-900/60 hover:bg-maroon-800/50 text-lavender-200 border border-burgundy-800/50 text-xs font-bold transition-all disabled:opacity-50 cursor-pointer flex items-center gap-2"
            title="Refresh movie list"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingMovies ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </form>

      {/* Server / connection indicators */}
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
        <span
          data-testid="pc-server-status"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${
            isConnected
              ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
              : connection === 'checking'
              ? 'bg-amber-950/30 border-amber-500/40 text-amber-300'
              : 'bg-burgundy-900/40 border-burgundy-800/50 text-lavender-300/70'
          }`}
        >
          {isConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
          {isConnected
            ? `Server running • Connected${serverName ? ` (${serverName})` : ''}`
            : connection === 'checking'
            ? 'Server running • Checking...'
            : 'Server stopped • Disconnected'}
        </span>
        <span
          data-testid="pc-connection-mode-badge"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-burgundy-900/40 border border-burgundy-800/50 text-lavender-300/70"
        >
          {isRemote ? 'Remote • Tailscale private network • No upload' : 'Local stream only • No upload'}
        </span>
      </div>

      {/* Error message */}
      {error && (
        <div
          data-testid="pc-server-error"
          className="p-3.5 rounded-xl bg-amber-950/30 border border-amber-500/25 text-amber-300 text-xs leading-relaxed flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Movie list */}
      {isConnected && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-lavender-300">
              Movies on PC {movies.length > 0 ? `(${movies.length})` : ''}
            </p>
            <p className="text-[10px] text-lavender-400/60">
              Streams from {connectedBase.replace(/^https?:\/\//, '')}
            </p>
          </div>
          {loadingMovies ? (
            <div className="py-8 text-center text-lavender-400/50">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-maroon-500" />
              <p className="text-xs">Loading movies from PC...</p>
            </div>
          ) : movies.length === 0 ? (
            <div className="py-8 text-center rounded-2xl border border-dashed border-burgundy-900/50 bg-burgundy-950/30">
              <FileVideo className="w-8 h-8 text-lavender-400/30 mx-auto mb-2" />
              <p className="text-xs font-semibold text-lavender-200">No movies in the shared folder</p>
              <p className="text-[11px] text-lavender-400/50 mt-1">
                Add MP4, WebM, MKV, MOV or other video files to the folder, then press Refresh.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1">
              {movies.map((movie) => (
                <div
                  key={movie.id}
                  className={`flex items-center gap-3 p-3 rounded-2xl border transition-all ${
                    selectedId === movie.id
                      ? 'bg-maroon-950/30 border-maroon-600/50'
                      : 'bg-burgundy-950/70 border-burgundy-900/50 hover:border-maroon-700/50'
                  }`}
                >
                  <div className="w-12 h-12 rounded-xl bg-burgundy-900/60 border border-burgundy-800/40 flex items-center justify-center text-lavender-300 shrink-0">
                    <FileVideo className="w-5 h-5 text-maroon-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-xs font-bold text-lavender-100 truncate" title={movie.title}>
                      {movie.title}
                    </h4>
                    <p className="text-[10px] text-lavender-400/60 mt-0.5">
                      {formatLanBytes(movie.size)} • {movie.format.toUpperCase()} •{' '}
                      {new Date(movie.modifiedAt).toLocaleDateString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handlePlay(movie)}
                    className="p-2 rounded-xl bg-maroon-700 hover:bg-maroon-600 text-white shadow-md transition-all hover:scale-105 cursor-pointer shrink-0"
                    title={`Play ${movie.title} from PC`}
                    aria-label={`Play ${movie.title}`}
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
