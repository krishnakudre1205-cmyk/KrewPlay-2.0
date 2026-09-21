import { ScreeningItem, ScreeningSession } from '../types';

export class ScreeningController {
  /**
   * Calculates total estimated duration in seconds for all items in the queue
   */
  static calculateTotalDuration(items: ScreeningItem[]): number {
    return items.reduce((acc, item) => acc + (typeof item.duration === 'number' && item.duration > 0 ? item.duration : 0), 0);
  }

  /**
   * Formats duration in seconds into a clean human-readable cinema string (e.g. "2h 15m" or "18m 45s")
   */
  static formatTotalRuntime(totalSeconds: number): string {
    if (!totalSeconds || totalSeconds <= 0) return '0m';
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = Math.floor(totalSeconds % 60);

    if (hours > 0) {
      return `${hours}h ${minutes}m`;
    }
    if (minutes > 0) {
      return `${minutes}m ${seconds}s`;
    }
    return `${seconds}s`;
  }

  /**
   * Checks if any pre-show item is placed AFTER the designated main movie
   * Returns a helpful warning message if detected, or null if order is standard.
   */
  static checkMainMoviePlacementWarning(items: ScreeningItem[]): string | null {
    const mainIndex = items.findIndex((i) => i.isMainMovie);
    if (mainIndex !== -1 && mainIndex < items.length - 1) {
      return 'Usually trailers and teasers are played before the main movie.';
    }
    return null;
  }

  /**
   * Guards against premature or false HTML5/YouTube ended events (such as during seeking,
   * player mounting, or DASH stream switching).
   */
  static isGenuineVideoEnd(currentTime: number, duration: number): boolean {
    if (duration <= 0 || isNaN(duration) || isNaN(currentTime)) {
      return false;
    }
    // Video must have advanced to within 3 seconds of duration or at least 95% of total length
    const timeRemaining = duration - currentTime;
    return timeRemaining <= 3.0 || (currentTime / duration >= 0.95);
  }

  /**
   * Reorders an array of items deterministically (e.g., from index to index)
   */
  static reorderItems(items: ScreeningItem[], fromIndex: number, toIndex: number): ScreeningItem[] {
    if (fromIndex < 0 || fromIndex >= items.length || toIndex < 0 || toIndex >= items.length) {
      return items;
    }
    const result = [...items];
    const [moved] = result.splice(fromIndex, 1);
    result.splice(toIndex, 0, moved);
    return result;
  }

  /**
   * Sets the main movie in the items list, ensuring only one item has isMainMovie: true
   */
  static setMainMovie(items: ScreeningItem[], targetItemId: string): ScreeningItem[] {
    return items.map((item) => ({
      ...item,
      isMainMovie: item.id === targetItemId,
    }));
  }

  /**
   * Creates a new screening session object from an array of items
   */
  static createSession(items: ScreeningItem[], name?: string): ScreeningSession {
    const mainIndex = items.findIndex((i) => i.isMainMovie);
    return {
      id: `scr_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      name: name?.trim() || 'Theatre Pre-Show Screening',
      items,
      currentIndex: 0,
      isActive: true,
      isComplete: false,
      stateVersion: 1,
      mainMovieIndex: mainIndex >= 0 ? mainIndex : items.length - 1,
    };
  }
}
