import { describe, expect, it, vi } from 'vitest';
import { detectMobile } from './useIsMobile';

describe('detectMobile', () => {
  it('returns true when matchMedia matches mobile query', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    expect(detectMobile()).toBe(true);
    vi.unstubAllGlobals();
  });

  it('returns false when matchMedia does not match', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    expect(detectMobile()).toBe(false);
    vi.unstubAllGlobals();
  });
});
