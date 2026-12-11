import { describe, expect, it } from 'vitest';
import { resolveSignageRouteDc } from '../src/config/appConfig';
import {
  computeNextRefreshDelayMs,
  normalizeRefreshIntervalHours,
} from '../src/signage/refreshScheduler';
import { MIN_REFRESH_INTERVAL_MS } from '../src/types/publication';

describe('resolveSignageRouteDc', () => {
  it('resolves /546, /582, and /820 signage routes and ignores Studio or unknown paths', () => {
    expect(resolveSignageRouteDc('/546', ['546', '582', '820'])).toBe('546');
    expect(resolveSignageRouteDc('/582/', ['546', '582', '820'])).toBe('582');
    expect(resolveSignageRouteDc('/820', ['546', '582', '820'])).toBe('820');
    expect(resolveSignageRouteDc('/', ['546', '582', '820'])).toBeNull();
    expect(resolveSignageRouteDc('/999', ['546', '582', '820'])).toBeNull();
    expect(resolveSignageRouteDc('/546/edit', ['546', '582', '820'])).toBeNull();
  });
});

describe('Signage Refresh Scheduler', () => {
  it('supports 1, 6, 12, and 24 hour intervals, defaulting to 6h and clamping <1h to 1h', () => {
    expect(normalizeRefreshIntervalHours(undefined)).toBe(6);
    expect(normalizeRefreshIntervalHours('invalid')).toBe(6);
    expect(normalizeRefreshIntervalHours(1)).toBe(1);
    expect(normalizeRefreshIntervalHours(6)).toBe(6);
    expect(normalizeRefreshIntervalHours(12)).toBe(12);
    expect(normalizeRefreshIntervalHours(24)).toBe(24);
    expect(normalizeRefreshIntervalHours(0.25)).toBe(1);
    expect(normalizeRefreshIntervalHours(0)).toBe(1);
  });

  it('aligns to top-of-interval boundaries while enforcing >= 1 hour minimum delay', () => {
    // 01:00 UTC with 6h interval -> next boundary is 06:00 UTC (5 hours later)
    const oneAmUtc = Date.UTC(2026, 11, 11, 1, 0, 0);
    const delayFromOneAm = computeNextRefreshDelayMs(oneAmUtc, 6, oneAmUtc);
    expect(delayFromOneAm).toBe(5 * 60 * 60 * 1000);

    // 05:50 UTC (only 10 minutes before 06:00 boundary!) -> must skip 06:00 and schedule 12:00 UTC
    // so periodic polling NEVER runs faster than once per hour
    const fiveFiftyAmUtc = Date.UTC(2026, 11, 11, 5, 50, 0);
    const delayNearBoundary = computeNextRefreshDelayMs(fiveFiftyAmUtc, 6, fiveFiftyAmUtc);
    expect(delayNearBoundary).toBeGreaterThanOrEqual(MIN_REFRESH_INTERVAL_MS);
    expect(delayNearBoundary).toBe((6 * 60 + 10) * 60 * 1000);
  });
});
