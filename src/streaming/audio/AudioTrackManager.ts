import { AudioTrack } from '../../types';

const LANGUAGE_MAP: Record<string, { code: string; label: string }> = {
  en: { code: 'en', label: 'English' },
  eng: { code: 'en', label: 'English' },
  english: { code: 'en', label: 'English' },
  hi: { code: 'hi', label: 'Hindi' },
  hin: { code: 'hi', label: 'Hindi' },
  hindi: { code: 'hi', label: 'Hindi' },
  mr: { code: 'mr', label: 'Marathi' },
  mar: { code: 'mr', label: 'Marathi' },
  marathi: { code: 'mr', label: 'Marathi' },
  es: { code: 'es', label: 'Spanish' },
  spa: { code: 'es', label: 'Spanish' },
  spanish: { code: 'es', label: 'Spanish' },
  fr: { code: 'fr', label: 'French' },
  fra: { code: 'fr', label: 'French' },
  fre: { code: 'fr', label: 'French' },
  french: { code: 'fr', label: 'French' },
  de: { code: 'de', label: 'German' },
  deu: { code: 'de', label: 'German' },
  ger: { code: 'de', label: 'German' },
  german: { code: 'de', label: 'German' },
  ja: { code: 'ja', label: 'Japanese' },
  jpn: { code: 'ja', label: 'Japanese' },
  japanese: { code: 'ja', label: 'Japanese' },
  zh: { code: 'zh', label: 'Chinese' },
  zho: { code: 'zh', label: 'Chinese' },
  chi: { code: 'zh', label: 'Chinese' },
  chinese: { code: 'zh', label: 'Chinese' },
  it: { code: 'it', label: 'Italian' },
  ita: { code: 'it', label: 'Italian' },
  italian: { code: 'it', label: 'Italian' },
  pt: { code: 'pt', label: 'Portuguese' },
  por: { code: 'pt', label: 'Portuguese' },
  portuguese: { code: 'pt', label: 'Portuguese' },
  ru: { code: 'ru', label: 'Russian' },
  rus: { code: 'ru', label: 'Russian' },
  russian: { code: 'ru', label: 'Russian' },
};

export class AudioTrackManager {
  /**
   * Normalizes arbitrary language strings/codes into standard ISO 639-1 code and display label.
   */
  public static normalizeLanguage(rawLang?: string | null): { code: string; label: string } {
    if (!rawLang || typeof rawLang !== 'string') {
      return { code: 'und', label: 'Original' };
    }
    const clean = rawLang.trim().toLowerCase();
    if (LANGUAGE_MAP[clean]) {
      return LANGUAGE_MAP[clean];
    }
    // If standard 2-letter or 3-letter code not in map
    return {
      code: clean,
      label: clean.length <= 3 ? clean.toUpperCase() : clean.charAt(0).toUpperCase() + clean.slice(1),
    };
  }

  /**
   * Creates a normalized, validated AudioTrack object.
   */
  public static createTrack(params: {
    id: string;
    label?: string;
    language?: string;
    kind?: string;
    default?: boolean;
    role?: string;
    accessibility?: string;
    codec?: string;
  }): AudioTrack {
    const norm = this.normalizeLanguage(params.language || params.label);
    return {
      id: String(params.id),
      label: params.label || norm.label,
      language: norm.code,
      kind: params.kind || 'main',
      default: Boolean(params.default),
      role: params.role,
      accessibility: params.accessibility,
      codec: params.codec,
    };
  }

  /**
   * Sanitizes and deduplicates a list of audio tracks.
   */
  public static filterValidTracks(tracks: (AudioTrack | null | undefined)[]): AudioTrack[] {
    const valid: AudioTrack[] = [];
    const seenIds = new Set<string>();

    for (const t of tracks) {
      if (!t || !t.id) continue;
      if (seenIds.has(t.id)) continue;
      seenIds.add(t.id);
      valid.push(t);
    }
    return valid;
  }

  /**
   * Finds a track by matching id, language, or label.
   */
  public static findTrack(
    tracks: AudioTrack[],
    targetIdOrLang: string
  ): AudioTrack | undefined {
    if (!targetIdOrLang || tracks.length === 0) return undefined;
    const targetNorm = this.normalizeLanguage(targetIdOrLang);

    return tracks.find(
      (t) =>
        t.id === targetIdOrLang ||
        t.language === targetIdOrLang ||
        t.language === targetNorm.code ||
        t.label.toLowerCase() === targetIdOrLang.toLowerCase()
    );
  }
}
