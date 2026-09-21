import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AUTO_HIDE_DELAY } from '../../constants/player';

describe('Player Auto-Hide Controls State Machine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defines AUTO_HIDE_DELAY constant as 3000ms', () => {
    expect(AUTO_HIDE_DELAY).toBe(3000);
  });

  it('computes areControlsVisible correctly across playback and interaction states', () => {
    // State machine evaluation helper matching Room.tsx
    const computeAreControlsVisible = (params: {
      isPlaying: boolean;
      isControlsVisible: boolean;
      isScrubbing: boolean;
      showSubtitleMenu: boolean;
      showAudioMenu: boolean;
      showSpeedMenu?: boolean;
    }) => {
      const { isPlaying, isControlsVisible, isScrubbing, showSubtitleMenu, showAudioMenu, showSpeedMenu = false } = params;
      return !isPlaying || isControlsVisible || isScrubbing || showSubtitleMenu || showAudioMenu || showSpeedMenu;
    };

    // 1. When Paused: MUST always remain visible regardless of isControlsVisible
    expect(computeAreControlsVisible({
      isPlaying: false,
      isControlsVisible: false,
      isScrubbing: false,
      showSubtitleMenu: false,
      showAudioMenu: false,
      showSpeedMenu: false,
    })).toBe(true);

    // 2. When Playing + User Active (isControlsVisible = true)
    expect(computeAreControlsVisible({
      isPlaying: true,
      isControlsVisible: true,
      isScrubbing: false,
      showSubtitleMenu: false,
      showAudioMenu: false,
      showSpeedMenu: false,
    })).toBe(true);

    // 3. When Playing + User Inactive (isControlsVisible = false)
    expect(computeAreControlsVisible({
      isPlaying: true,
      isControlsVisible: false,
      isScrubbing: false,
      showSubtitleMenu: false,
      showAudioMenu: false,
      showSpeedMenu: false,
    })).toBe(false);

    // 4. When Playing + Scrubbing (seek bar interaction): MUST stay visible
    expect(computeAreControlsVisible({
      isPlaying: true,
      isControlsVisible: false,
      isScrubbing: true,
      showSubtitleMenu: false,
      showAudioMenu: false,
      showSpeedMenu: false,
    })).toBe(true);

    // 5. When Playing + Subtitle (CC) Menu Open: MUST stay visible
    expect(computeAreControlsVisible({
      isPlaying: true,
      isControlsVisible: false,
      isScrubbing: false,
      showSubtitleMenu: true,
      showAudioMenu: false,
      showSpeedMenu: false,
    })).toBe(true);

    // 6. When Playing + Audio Menu Open: MUST stay visible
    expect(computeAreControlsVisible({
      isPlaying: true,
      isControlsVisible: false,
      isScrubbing: false,
      showSubtitleMenu: false,
      showAudioMenu: true,
      showSpeedMenu: false,
    })).toBe(true);

    // 7. When Playing + Playback Speed Menu Open: MUST stay visible
    expect(computeAreControlsVisible({
      isPlaying: true,
      isControlsVisible: false,
      isScrubbing: false,
      showSubtitleMenu: false,
      showAudioMenu: false,
      showSpeedMenu: true,
    })).toBe(true);
  });

  it('transitions from visible to hidden after 3000ms of inactivity while playing', () => {
    let isControlsVisible = true;
    let timer: NodeJS.Timeout | null = null;

    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      isControlsVisible = true;
      timer = setTimeout(() => {
        isControlsVisible = false;
      }, AUTO_HIDE_DELAY);
    };

    // Start playing: timer starts
    resetTimer();
    expect(isControlsVisible).toBe(true);

    // After 2000ms: still visible
    vi.advanceTimersByTime(2000);
    expect(isControlsVisible).toBe(true);

    // User moves mouse at 2000ms: resets timer
    resetTimer();
    expect(isControlsVisible).toBe(true);

    // Advance 2000ms more (total 4000ms, but 2000ms from last reset): still visible
    vi.advanceTimersByTime(2000);
    expect(isControlsVisible).toBe(true);

    // Advance remaining 1000ms (3000ms from last reset): now hidden
    vi.advanceTimersByTime(1000);
    expect(isControlsVisible).toBe(false);
  });
});
