import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { handleAndroidBackNavigation } from './useAndroidBack';

describe('Android Back Button Navigation Handler', () => {
  const mockNavigate = vi.fn();
  let originalWindow: any;
  let originalDocument: any;

  beforeEach(() => {
    mockNavigate.mockClear();
    originalWindow = globalThis.window;
    originalDocument = globalThis.document;

    (globalThis as any).window = globalThis;
    (globalThis as any).document = {
      fullscreenElement: null,
      exitFullscreen: vi.fn().mockResolvedValue(undefined),
    };

    delete (globalThis as any).__krewplayExitTheatre;
    delete (globalThis as any).__krewplayCloseModal;
  });

  afterEach(() => {
    delete (globalThis as any).__krewplayExitTheatre;
    delete (globalThis as any).__krewplayCloseModal;
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
  });

  it('exits fullscreen first if document.fullscreenElement is active', () => {
    const exitFsSpy = vi.fn().mockResolvedValue(undefined);
    (globalThis as any).document.fullscreenElement = { id: 'mock-fs-element' };
    (globalThis as any).document.exitFullscreen = exitFsSpy;

    const handled = handleAndroidBackNavigation(mockNavigate, '/room/ROOM123');
    expect(handled).toBe(true);
    expect(exitFsSpy).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('exits theatre mode before navigating away if theatre mode is active', () => {
    const exitTheatreSpy = vi.fn().mockReturnValue(true);
    (globalThis as any).__krewplayExitTheatre = exitTheatreSpy;

    const handled = handleAndroidBackNavigation(mockNavigate, '/room/ROOM123');
    expect(handled).toBe(true);
    expect(exitTheatreSpy).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('closes open modal before navigating away if modal is active', () => {
    const closeModalSpy = vi.fn().mockReturnValue(true);
    (globalThis as any).__krewplayCloseModal = closeModalSpy;

    const handled = handleAndroidBackNavigation(mockNavigate, '/host');
    expect(handled).toBe(true);
    expect(closeModalSpy).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('navigates back in history when on room, movie, host, join, or account', () => {
    const handled = handleAndroidBackNavigation(mockNavigate, '/room/ASDF12');
    expect(handled).toBe(true);
    expect(mockNavigate).toHaveBeenCalledWith(-1);

    mockNavigate.mockClear();
    const handledAccount = handleAndroidBackNavigation(mockNavigate, '/account');
    expect(handledAccount).toBe(true);
    expect(mockNavigate).toHaveBeenCalledWith(-1);
  });

  it('returns false on root path / to prevent abrupt accidental termination', () => {
    const handled = handleAndroidBackNavigation(mockNavigate, '/');
    expect(handled).toBe(false);
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
