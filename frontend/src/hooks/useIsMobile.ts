import { useSyncExternalStore } from 'react';

/**
 * Phone detection. A device counts as mobile when the viewport is narrow (< 768 px), or when
 * the primary pointer is coarse (touch) and the short side is under 600 px, which also
 * catches phones in landscape. Re-evaluated on resize and rotation.
 */
const QUERY = '(max-width: 767px), (pointer: coarse) and (max-height: 599px), (pointer: coarse) and (max-width: 599px)';

function subscribe(cb: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const mql = window.matchMedia(QUERY);
  mql.addEventListener('change', cb);
  window.addEventListener('orientationchange', cb);
  return () => {
    mql.removeEventListener('change', cb);
    window.removeEventListener('orientationchange', cb);
  };
}

export const detectMobile = () => (typeof window !== 'undefined' && !!window.matchMedia ? window.matchMedia(QUERY).matches : false);

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, detectMobile, () => false);
}
