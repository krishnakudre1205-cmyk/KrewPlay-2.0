import { describe, it, expect } from 'vitest';
import { ScreeningController } from './ScreeningController';
import { ScreeningItem } from '../types';

describe('ScreeningController - Theatre Pre-Show & Screening Queue', () => {
  const mockItems: ScreeningItem[] = [
    {
      id: 'item_trailer_1',
      movieId: 'mov_trailer_1',
      title: 'Interstellar - Official Teaser',
      duration: 125,
      sourceType: 'upload',
      isMainMovie: false,
    },
    {
      id: 'item_trailer_2',
      movieId: 'mov_trailer_2',
      title: 'Oppenheimer - Announcement Trailer',
      duration: 180,
      sourceType: 'youtube',
      videoId: 'bK6ldnjE3Y0',
      isMainMovie: false,
    },
    {
      id: 'item_main',
      movieId: 'mov_main_feature',
      title: 'Dune: Part Two',
      duration: 9960,
      sourceType: 'upload',
      isMainMovie: true,
    },
  ];

  it('1. Calculates total queue duration accurately', () => {
    const total = ScreeningController.calculateTotalDuration(mockItems);
    expect(total).toBe(125 + 180 + 9960);
  });

  it('2. Formats total runtime cleanly for cinema display', () => {
    expect(ScreeningController.formatTotalRuntime(125)).toBe('2m 5s');
    expect(ScreeningController.formatTotalRuntime(3665)).toBe('1h 1m');
    expect(ScreeningController.formatTotalRuntime(45)).toBe('45s');
    expect(ScreeningController.formatTotalRuntime(0)).toBe('0m');
  });

  it('3. Detects main movie placement warning only when items follow it', () => {
    // Standard order: trailers before main movie
    const validOrder = [...mockItems];
    expect(ScreeningController.checkMainMoviePlacementWarning(validOrder)).toBeNull();

    // Unusual order: trailer placed after main movie
    const invertedOrder: ScreeningItem[] = [
      mockItems[2], // main movie at index 0
      mockItems[0],
      mockItems[1],
    ];
    const warning = ScreeningController.checkMainMoviePlacementWarning(invertedOrder);
    expect(warning).toContain('Usually trailers and teasers are played before the main movie');
  });

  it('4. Guards against false video ended events (during seeking or mounting)', () => {
    const duration = 120; // 2 minutes

    // False ended: video just started or mounted
    expect(ScreeningController.isGenuineVideoEnd(0, duration)).toBe(false);
    expect(ScreeningController.isGenuineVideoEnd(10, duration)).toBe(false);

    // False ended: paused or seeked halfway
    expect(ScreeningController.isGenuineVideoEnd(60, duration)).toBe(false);

    // True ended: within 3 seconds of ending
    expect(ScreeningController.isGenuineVideoEnd(118.5, duration)).toBe(true);
    expect(ScreeningController.isGenuineVideoEnd(120, duration)).toBe(true);

    // True ended: >= 95% of duration
    expect(ScreeningController.isGenuineVideoEnd(115, duration)).toBe(true);

    // Invalid duration
    expect(ScreeningController.isGenuineVideoEnd(50, 0)).toBe(false);
    expect(ScreeningController.isGenuineVideoEnd(NaN, duration)).toBe(false);
  });

  it('5. Reorders queue items deterministically', () => {
    const reordered = ScreeningController.reorderItems(mockItems, 0, 1);
    expect(reordered[0].id).toBe('item_trailer_2');
    expect(reordered[1].id).toBe('item_trailer_1');
    expect(reordered[2].id).toBe('item_main');

    // Invalid indices leave array unchanged
    const unchanged = ScreeningController.reorderItems(mockItems, -1, 5);
    expect(unchanged).toEqual(mockItems);
  });

  it('6. Sets the designated main movie ensuring only one is flagged', () => {
    const updated = ScreeningController.setMainMovie(mockItems, 'item_trailer_1');
    expect(updated[0].isMainMovie).toBe(true);
    expect(updated[1].isMainMovie).toBe(false);
    expect(updated[2].isMainMovie).toBe(false);
  });

  it('7. Creates an active screening session initialized at index 0', () => {
    const session = ScreeningController.createSession(mockItems, 'Friday Night Screening');
    expect(session.id).toMatch(/^scr_/);
    expect(session.name).toBe('Friday Night Screening');
    expect(session.currentIndex).toBe(0);
    expect(session.isActive).toBe(true);
    expect(session.isComplete).toBe(false);
    expect(session.stateVersion).toBe(1);
    expect(session.mainMovieIndex).toBe(2);
    expect(session.items.length).toBe(3);
  });

  it('8. Advance step simulation from Trailer 1 -> Trailer 2 -> Main Movie -> Complete', () => {
    const session = ScreeningController.createSession(mockItems);

    // Item 0: Trailer 1
    expect(session.currentIndex).toBe(0);
    expect(session.items[session.currentIndex].title).toBe('Interstellar - Official Teaser');

    // Advance 0 -> 1: Trailer 2
    session.currentIndex++;
    session.stateVersion++;
    expect(session.currentIndex).toBe(1);
    expect(session.items[session.currentIndex].title).toBe('Oppenheimer - Announcement Trailer');

    // Advance 1 -> 2: Main Movie
    session.currentIndex++;
    session.stateVersion++;
    expect(session.currentIndex).toBe(2);
    expect(session.items[session.currentIndex].title).toBe('Dune: Part Two');
    expect(session.items[session.currentIndex].isMainMovie).toBe(true);

    // Advance 2 -> 3: Reached end of queue -> Screening Complete
    const nextIdx = session.currentIndex + 1;
    if (nextIdx >= session.items.length) {
      session.isComplete = true;
    }
    expect(session.isComplete).toBe(true);

    // Replay Screening resets to index 0
    session.currentIndex = 0;
    session.isComplete = false;
    session.stateVersion++;
    expect(session.currentIndex).toBe(0);
    expect(session.isComplete).toBe(false);
  });

  it('9. Host previous and jump navigation', () => {
    const session = ScreeningController.createSession(mockItems);
    session.currentIndex = 2; // at main movie

    // Step back
    if (session.currentIndex > 0) {
      session.currentIndex--;
    }
    expect(session.currentIndex).toBe(1);

    // Direct jump
    session.currentIndex = 0;
    expect(session.currentIndex).toBe(0);
  });
});
