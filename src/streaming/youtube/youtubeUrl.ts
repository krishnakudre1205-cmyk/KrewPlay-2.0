/**
 * YouTube URL Parser and Video ID Validator for KrewPlay 2.0
 */

export interface ParsedYouTubeInfo {
  videoId: string;
  cleanUrl: string;
  embedUrl: string;
  startSeconds?: number;
}

const YOUTUBE_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/**
 * Validates whether a given string is a valid 11-character YouTube video ID
 */
export function isValidYouTubeVideoId(id: string): boolean {
  if (!id || typeof id !== 'string') return false;
  return YOUTUBE_VIDEO_ID_REGEX.test(id.trim());
}

/**
 * Parses timestamp string like "120", "120s", "2m30s", "1h2m3s" into total seconds
 */
export function parseYouTubeTimestamp(timeStr?: string | null): number | undefined {
  if (!timeStr) return undefined;
  const str = timeStr.trim().toLowerCase();

  // Pure numeric seconds e.g. "120"
  if (/^\d+$/.test(str)) {
    const s = parseInt(str, 10);
    return isNaN(s) || s < 0 ? undefined : s;
  }

  // Duration with suffixes e.g. "1h2m30s", "2m30s", "45s"
  let totalSeconds = 0;
  let hasMatch = false;

  const hoursMatch = str.match(/(\d+)h/);
  if (hoursMatch) {
    totalSeconds += parseInt(hoursMatch[1], 10) * 3600;
    hasMatch = true;
  }

  const minsMatch = str.match(/(\d+)m/);
  if (minsMatch) {
    totalSeconds += parseInt(minsMatch[1], 10) * 60;
    hasMatch = true;
  }

  const secsMatch = str.match(/(\d+)s/);
  if (secsMatch) {
    totalSeconds += parseInt(secsMatch[1], 10);
    hasMatch = true;
  }

  return hasMatch && totalSeconds > 0 ? totalSeconds : undefined;
}

/**
 * Detects and extracts YouTube Video ID and start time from diverse YouTube URL formats.
 * Gracefully returns null for non-YouTube, malformed, or invalid URLs.
 */
export function parseYouTubeUrl(rawUrl: string): ParsedYouTubeInfo | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  let urlString = rawUrl.trim();
  // Ensure protocol prefix if user pasted "youtube.com/watch?v=..."
  if (!/^https?:\/\//i.test(urlString)) {
    urlString = 'https://' + urlString;
  }

  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return null;
  }

  // Hostname validation
  const hostname = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(hostname) && !hostname.endsWith('.youtube.com')) {
    return null;
  }

  let videoId: string | null = null;
  let timeParam: string | null = parsed.searchParams.get('t') || parsed.searchParams.get('start');

  if (hostname === 'youtu.be') {
    // Format: https://youtu.be/VIDEO_ID
    const pathParts = parsed.pathname.split('/').filter(Boolean);
    if (pathParts.length > 0) {
      videoId = pathParts[0];
    }
  } else {
    const pathname = parsed.pathname;

    if (pathname.startsWith('/watch')) {
      // Format: https://www.youtube.com/watch?v=VIDEO_ID
      videoId = parsed.searchParams.get('v');
    } else if (pathname.startsWith('/shorts/')) {
      // Format: https://www.youtube.com/shorts/VIDEO_ID
      const parts = pathname.split('/shorts/')[1]?.split('/');
      videoId = parts ? parts[0] : null;
    } else if (pathname.startsWith('/embed/')) {
      // Format: https://www.youtube.com/embed/VIDEO_ID
      const parts = pathname.split('/embed/')[1]?.split('/');
      videoId = parts ? parts[0] : null;
    } else if (pathname.startsWith('/v/')) {
      // Legacy Format: https://www.youtube.com/v/VIDEO_ID
      const parts = pathname.split('/v/')[1]?.split('/');
      videoId = parts ? parts[0] : null;
    } else if (pathname.startsWith('/live/')) {
      // Live Format: https://www.youtube.com/live/VIDEO_ID
      const parts = pathname.split('/live/')[1]?.split('/');
      videoId = parts ? parts[0] : null;
    }
  }

  if (!videoId || !isValidYouTubeVideoId(videoId)) {
    return null;
  }

  const startSeconds = parseYouTubeTimestamp(timeParam);
  const cleanUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const embedUrl = `https://www.youtube.com/embed/${videoId}?enablejsapi=1&origin=${encodeURIComponent(
    typeof window !== 'undefined' ? window.location.origin : 'https://krewplay.local'
  )}`;

  return {
    videoId,
    cleanUrl,
    embedUrl,
    startSeconds,
  };
}

/**
 * Fast boolean check whether a URL matches YouTube patterns
 */
export function isYouTubeUrl(rawUrl: string): boolean {
  return parseYouTubeUrl(rawUrl) !== null;
}
