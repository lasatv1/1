import { describe, expect, it } from 'vitest';
import { isStale, STALE_AFTER_MS } from './freshness';

const NOW = Date.parse('2026-12-01T12:00:00Z');

describe('isStale', () => {
  it('flags ok sources that have not synced within the window', () => {
    expect(isStale({ status: 'ok', lastSync: new Date(NOW - STALE_AFTER_MS - 1).toISOString() }, NOW)).toBe(true);
    expect(isStale({ status: 'ok', lastSync: new Date(NOW - 60_000).toISOString() }, NOW)).toBe(false);
    expect(isStale({ status: 'ok', lastSync: null }, NOW)).toBe(true);
    expect(isStale({ status: 'ok', lastSync: 'garbage' }, NOW)).toBe(true);
  });
  it('never flags sources whose status already explains them', () => {
    for (const status of ['not_configured', 'unavailable', 'degraded', 'demo']) expect(isStale({ status, lastSync: null }, NOW)).toBe(false);
  });
});
