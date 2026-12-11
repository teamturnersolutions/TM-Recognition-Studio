import {
  ALLOWED_REFRESH_INTERVAL_HOURS,
  DEFAULT_REFRESH_INTERVAL_HOURS,
  MIN_REFRESH_INTERVAL_MS,
  type RefreshIntervalHours,
} from '../types/publication';

export function normalizeRefreshIntervalHours(input: unknown): RefreshIntervalHours {
  if (input === undefined || input === null) {
    return DEFAULT_REFRESH_INTERVAL_HOURS;
  }
  if (typeof input === 'string' && input.trim() === '') {
    return DEFAULT_REFRESH_INTERVAL_HOURS;
  }
  const num = typeof input === 'number' ? input : Number(String(input).trim());
  if (!Number.isFinite(num)) {
    return DEFAULT_REFRESH_INTERVAL_HOURS;
  }
  if (num <= 1) {
    return 1;
  }
  if ((ALLOWED_REFRESH_INTERVAL_HOURS as readonly number[]).includes(num)) {
    return num as RefreshIntervalHours;
  }
  return DEFAULT_REFRESH_INTERVAL_HOURS;
}

/**
 * Computes milliseconds until the next top-of-interval refresh boundary while strictly
 * enforcing that periodic checks NEVER occur less than 1 hour (MIN_REFRESH_INTERVAL_MS)
 * after the previous check (including startup checks).
 */
export function computeNextRefreshDelayMs(
  nowMs: number,
  intervalHoursInput: unknown,
  lastCheckTimestampMs: number = nowMs,
): number {
  const intervalHours = normalizeRefreshIntervalHours(intervalHoursInput);
  const intervalMs = intervalHours * 60 * 60 * 1000;

  // Align to next top-of-interval boundary (UTC epoch aligned to 1h / 6h / 12h / 24h)
  let nextBoundaryMs = Math.ceil((nowMs + 1) / intervalMs) * intervalMs;

  // Guarantee hard >= 1 hour floor from both nowMs and lastCheckTimestampMs
  const earliestAllowedMs = Math.max(nowMs, lastCheckTimestampMs) + MIN_REFRESH_INTERVAL_MS;
  while (nextBoundaryMs < earliestAllowedMs) {
    nextBoundaryMs += intervalMs;
  }

  return Math.max(MIN_REFRESH_INTERVAL_MS, nextBoundaryMs - nowMs);
}
