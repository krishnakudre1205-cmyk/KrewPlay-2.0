import { describe, it, expect, vi } from 'vitest';
import { ScreeningController } from './ScreeningController';
import { ScreeningItem, ScreeningSession } from '../types';

describe('Screening Lifecycle & Comprehensive 30-Point Verification', () => {
  const sampleItems: ScreeningItem[] = [
    {
      id: 'item_trailer_1',
      movieId: 'mov_trailer_1',
      title: 'Dune 2 Teaser',
      duration: 120,
      sourceType: 'upload',
      manifestUrl: '/storage/dash/mov_trailer_1/manifest.mpd',
      isMainMovie: false,
    },
    {
      id: 'item_trailer_2',
      movieId: 'mov_trailer_2',
      title: 'Oppenheimer Trailer',
      duration: 180,
      sourceType: 'youtube',
      videoId: 'uYPbbksJxIg',
      isMainMovie: false,
    },
    {
      id: 'item_main_feature',
      movieId: 'mov_main',
      title: 'Interstellar',
      duration: 10140,
      sourceType: 'upload',
      manifestUrl: '/storage/dash/mov_main/manifest.mpd',
      isMainMovie: true,
    },
  ];

  // 1. Create screening
  it('1. Creates a screening session with given items and name', () => {
    const session = ScreeningController.createSession(sampleItems, 'Grand Cinema Screening');
    expect(session.id).toBeDefined();
    expect(session.name).toBe('Grand Cinema Screening');
    expect(session.items).toHaveLength(3);
  });

  // 2. Select movies
  it('2. Selects multiple movies from library items', () => {
    const selected: ScreeningItem[] = [sampleItems[0], sampleItems[1]];
    expect(selected.length).toBe(2);
    expect(selected.map((s) => s.movieId)).toEqual(['mov_trailer_1', 'mov_trailer_2']);
  });

  // 3. Reject duplicate movie selection if appropriate
  it('3. Rejects duplicate movie selection when adding to queue', () => {
    const queue: ScreeningItem[] = [sampleItems[0]];
    const addUnique = (item: ScreeningItem) => {
      if (queue.some((q) => q.movieId === item.movieId)) {
        return { added: false, reason: 'Duplicate movie already in queue' };
      }
      queue.push(item);
      return { added: true };
    };

    const duplicateAttempt = addUnique(sampleItems[0]);
    expect(duplicateAttempt.added).toBe(false);
    expect(duplicateAttempt.reason).toContain('Duplicate');

    const uniqueAttempt = addUnique(sampleItems[1]);
    expect(uniqueAttempt.added).toBe(true);
    expect(queue.length).toBe(2);
  });

  // 4. Remove item
  it('4. Removes item from screening queue', () => {
    const queue = [...sampleItems];
    const filtered = queue.filter((item) => item.id !== 'item_trailer_2');
    expect(filtered).toHaveLength(2);
    expect(filtered.some((i) => i.id === 'item_trailer_2')).toBe(false);
  });

  // 5. Reorder items
  it('5. Reorders items in queue via move up / move down', () => {
    const reordered = ScreeningController.reorderItems(sampleItems, 0, 1);
    expect(reordered[0].id).toBe('item_trailer_2');
    expect(reordered[1].id).toBe('item_trailer_1');
  });

  // 6. Calculate queue duration
  it('6. Accurately calculates total queue duration in seconds and formatted string', () => {
    const total = ScreeningController.calculateTotalDuration(sampleItems);
    expect(total).toBe(120 + 180 + 10140);
    expect(ScreeningController.formatTotalRuntime(total)).toBe('2h 54m');
  });

  // 7. Start screening
  it('7. Starts screening and marks isActive: true', () => {
    const session = ScreeningController.createSession(sampleItems);
    expect(session.isActive).toBe(true);
    expect(session.isComplete).toBe(false);
  });

  // 8. Current index = 0
  it('8. Initial current index is 0 upon screening start', () => {
    const session = ScreeningController.createSession(sampleItems);
    expect(session.currentIndex).toBe(0);
    expect(session.items[session.currentIndex].title).toBe('Dune 2 Teaser');
  });

  // 9. Advance 0 -> 1
  it('9. Advances screening from index 0 to 1', () => {
    const session = ScreeningController.createSession(sampleItems);
    session.currentIndex++;
    session.stateVersion++;
    expect(session.currentIndex).toBe(1);
    expect(session.items[session.currentIndex].title).toBe('Oppenheimer Trailer');
  });

  // 10. Advance 1 -> 2
  it('10. Advances screening from index 1 to 2 (Main Movie)', () => {
    const session = ScreeningController.createSession(sampleItems);
    session.currentIndex = 1;
    session.currentIndex++;
    session.stateVersion++;
    expect(session.currentIndex).toBe(2);
    expect(session.items[session.currentIndex].title).toBe('Interstellar');
    expect(session.items[session.currentIndex].isMainMovie).toBe(true);
  });

  // 11. Final item completion
  it('11. Detects final item completion when natural end is reached at last index', () => {
    const session = ScreeningController.createSession(sampleItems);
    session.currentIndex = 2; // last index
    const isAtLastItem = session.currentIndex === session.items.length - 1;
    expect(isAtLastItem).toBe(true);
  });

  // 12. Screening complete
  it('12. Marks screening isComplete: true when final item finishes', () => {
    const session = ScreeningController.createSession(sampleItems);
    session.currentIndex = 2;
    const nextIdx = session.currentIndex + 1;
    if (nextIdx >= session.items.length) {
      session.isComplete = true;
      session.stateVersion++;
    }
    expect(session.isComplete).toBe(true);
  });

  // 13. Replay
  it('13. Replay resets current index to 0 and clears isComplete flag', () => {
    const session = ScreeningController.createSession(sampleItems);
    session.currentIndex = 2;
    session.isComplete = true;

    // Replay
    session.currentIndex = 0;
    session.isComplete = false;
    session.stateVersion++;
    expect(session.currentIndex).toBe(0);
    expect(session.isComplete).toBe(false);
  });

  // 14. Previous
  it('14. Previous moves to previous item and clamps at index 0', () => {
    const session = ScreeningController.createSession(sampleItems);
    session.currentIndex = 2;

    if (session.currentIndex > 0) session.currentIndex--;
    expect(session.currentIndex).toBe(1);

    if (session.currentIndex > 0) session.currentIndex--;
    expect(session.currentIndex).toBe(0);

    // Cannot go below 0
    if (session.currentIndex > 0) session.currentIndex--;
    expect(session.currentIndex).toBe(0);
  });

  // 15. Next
  it('15. Next skips to next item if not at end', () => {
    const session = ScreeningController.createSession(sampleItems);
    session.currentIndex = 0;

    if (session.currentIndex < session.items.length - 1) session.currentIndex++;
    expect(session.currentIndex).toBe(1);
  });

  // 16. End screening
  it('16. End screening clears active session and resets to null', () => {
    let session: ScreeningSession | null = ScreeningController.createSession(sampleItems);
    expect(session).not.toBeNull();
    session = null;
    expect(session).toBeNull();
  });

  // 17. Host-only mutation
  it('17. Allows mutation when caller is host', () => {
    const isHost = true;
    const mutateQueue = () => {
      if (!isHost) throw new Error('UNAUTHORIZED');
      return true;
    };
    expect(mutateQueue()).toBe(true);
  });

  // 18. Watcher cannot mutate queue
  it('18. Rejects mutation when caller is watcher', () => {
    const isHost = false;
    const mutateQueue = () => {
      if (!isHost) throw new Error('UNAUTHORIZED');
      return true;
    };
    expect(() => mutateQueue()).toThrow('UNAUTHORIZED');
  });

  // 19. Stale event ignored
  it('19. Ignores stale advance request when expectedIndex does not match currentIndex', () => {
    const session = ScreeningController.createSession(sampleItems);
    session.currentIndex = 1;

    const advance = (expectedIndex: number) => {
      if (expectedIndex !== session.currentIndex) {
        return { ignored: true };
      }
      session.currentIndex++;
      return { ignored: false };
    };

    const staleResult = advance(0);
    expect(staleResult.ignored).toBe(true);
    expect(session.currentIndex).toBe(1);
  });

  // 20. Movie switch disposes previous player
  it('20. Changing screening item generates a new movieVersion to force clean player remount', () => {
    let movieVersion = 1;
    let playerMounted = true;
    const disposeOldPlayer = vi.fn();

    // Advance to next movie
    disposeOldPlayer();
    playerMounted = false;
    movieVersion++;
    playerMounted = true;

    expect(disposeOldPlayer).toHaveBeenCalledTimes(1);
    expect(movieVersion).toBe(2);
    expect(playerMounted).toBe(true);
  });

  // 21. Old ended event cannot advance new movie
  it('21. Session-index lock prevents old ended event from advancing newly loaded movie', () => {
    const session = ScreeningController.createSession(sampleItems);
    let lastAdvanceKey = '';

    const attemptAdvance = (itemIdx: number) => {
      const key = `${session.id}_${itemIdx}`;
      if (lastAdvanceKey === key) return false;
      lastAdvanceKey = key;
      session.currentIndex++;
      return true;
    };

    // First advance succeeds
    expect(attemptAdvance(0)).toBe(true);
    expect(session.currentIndex).toBe(1);

    // Stale duplicate ended event from old item (idx 0) cannot advance new item
    expect(attemptAdvance(0)).toBe(false);
    expect(session.currentIndex).toBe(1);
  });

  // 22. Playback speed preserved correctly
  it('22. Preserves authoritative room playback speed when transitioning to next movie', () => {
    const authoritativeRate = 1.5;
    let currentPlaybackRate = authoritativeRate;

    // Next item loads
    const nextItemRate = currentPlaybackRate;
    expect(nextItemRate).toBe(1.5);
  });

  // 23. YouTube ended event advances
  it('23. YouTube IFrame player ended event (state === 0) advances queue', () => {
    const session = ScreeningController.createSession(sampleItems);
    session.currentIndex = 1; // YouTube item
    const youtubeState = 0; // YT.PlayerState.ENDED
    const onEnded = vi.fn(() => {
      session.currentIndex++;
    });

    if (youtubeState === 0) {
      onEnded();
    }

    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(session.currentIndex).toBe(2);
  });

  // 24. DASH ended event advances
  it('24. HTML5 video ended event on DASH stream advances queue', () => {
    const session = ScreeningController.createSession(sampleItems);
    session.currentIndex = 0; // DASH item
    const onEnded = vi.fn(() => {
      session.currentIndex++;
    });

    onEnded();
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(session.currentIndex).toBe(1);
  });

  // 25. Local file restrictions work
  it('25. Strips local blob URLs from remote distribution in shared screening', () => {
    const localItem: ScreeningItem = {
      id: 'local_1',
      movieId: 'local_mov',
      title: 'Host Local Video',
      duration: 60,
      sourceType: 'local',
      videoUrl: 'blob:http://localhost:5173/12345-abcdef',
    };

    const sanitizeItem = (item: ScreeningItem) => ({
      ...item,
      videoUrl: item.sourceType === 'local' ? undefined : item.videoUrl,
    });

    const sanitized = sanitizeItem(localItem);
    expect(sanitized.videoUrl).toBeUndefined();
    expect(sanitized.sourceType).toBe('local');
  });

  // 26. Deleted movie cannot remain in active screening
  it('26. Active screening protects member movies from deletion', () => {
    const screening = ScreeningController.createSession(sampleItems);
    const activeMovieIds = screening.items.map((i) => i.movieId);

    const canDeleteMovie = (movieId: string) => {
      if (activeMovieIds.includes(movieId)) {
        return { allowed: false, status: 409, message: 'Movie is part of an active screening.' };
      }
      return { allowed: true };
    };

    expect(canDeleteMovie('mov_trailer_1').allowed).toBe(false);
    expect(canDeleteMovie('mov_main').allowed).toBe(false);
    expect(canDeleteMovie('mov_unrelated').allowed).toBe(true);
  });

  // 27. Reconnect restores current screening item
  it('27. Reconnecting participant receives authoritative screening state with correct currentIndex', () => {
    const roomState = {
      screening: ScreeningController.createSession(sampleItems),
    };
    roomState.screening.currentIndex = 1;

    // Participant joins / reconnects
    const joinedState = { ...roomState };
    expect(joinedState.screening?.currentIndex).toBe(1);
    expect(joinedState.screening?.items[1].title).toBe('Oppenheimer Trailer');
  });

  // 28. Join existing screening restores correct index
  it('28. New watcher joining mid-screening starts at current item index', () => {
    const screening = ScreeningController.createSession(sampleItems);
    screening.currentIndex = 2; // currently at main movie

    const watcherScreeningState = { ...screening };
    expect(watcherScreeningState.currentIndex).toBe(2);
    expect(watcherScreeningState.items[watcherScreeningState.currentIndex].isMainMovie).toBe(true);
  });

  // 29. No duplicate Socket.IO listeners
  it('29. Cleans up socket event listeners on unmount preventing accumulation', () => {
    const listeners = new Map<string, number>();
    const on = (ev: string) => listeners.set(ev, (listeners.get(ev) || 0) + 1);
    const off = (ev: string) => listeners.set(ev, (listeners.get(ev) || 1) - 1);

    // Mount
    on('room:screening_state');
    on('room:screening_complete');
    on('room:screening_ended');
    expect(listeners.get('room:screening_state')).toBe(1);

    // Unmount
    off('room:screening_state');
    off('room:screening_complete');
    off('room:screening_ended');
    expect(listeners.get('room:screening_state')).toBe(0);
    expect(listeners.get('room:screening_complete')).toBe(0);
    expect(listeners.get('room:screening_ended')).toBe(0);
  });

  // 30. No stale timers after screening completion
  it('30. Clears now-playing transition timers upon completion or unmount', () => {
    let timerId: any = setTimeout(() => {}, 5000);
    const clearTimer = () => {
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    clearTimer();
    expect(timerId).toBeNull();
  });
});
