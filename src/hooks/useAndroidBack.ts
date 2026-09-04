import { useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

/**
 * Pure handler function for Android back navigation:
 * 1. Exits fullscreen if active
 * 2. Exits theatre mode if active
 * 3. Closes any open modal/dialog if active
 * 4. Navigates back in history (Room -> previous, Movie -> previous, Host/Join -> previous, Account -> previous)
 * 5. Prevents accidental app termination when on root ('/')
 */
export function handleAndroidBackNavigation(
  navigate: (delta: number) => void,
  pathname: string
): boolean {
  // 1. Exit HTML5 Fullscreen if active
  if (typeof document !== 'undefined' && document.fullscreenElement) {
    if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    return true;
  }

  // 2. Exit Theatre mode in Room if active
  if (typeof window !== 'undefined' && typeof (window as any).__krewplayExitTheatre === 'function') {
    const handled = (window as any).__krewplayExitTheatre();
    if (handled) return true;
  }

  // 3. Close open modal if active
  if (typeof window !== 'undefined' && typeof (window as any).__krewplayCloseModal === 'function') {
    const handled = (window as any).__krewplayCloseModal();
    if (handled) return true;
  }

  // 4. Navigate back if not on home root
  if (pathname !== '/') {
    navigate(-1);
    return true;
  }

  // 5. On root ('/'), return false so native system can minimize the app gracefully
  return false;
}

export function useAndroidBack() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const onBack = () => handleAndroidBackNavigation(navigate, location.pathname);

    // Attach to global window object for MainActivity.java bridge
    (window as any).__krewplayBackHandler = onBack;

    const onCustomBack = (e: Event) => {
      const handled = onBack();
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('backbutton', onCustomBack);

    return () => {
      delete (window as any).__krewplayBackHandler;
      window.removeEventListener('backbutton', onCustomBack);
    };
  }, [navigate, location]);
}
