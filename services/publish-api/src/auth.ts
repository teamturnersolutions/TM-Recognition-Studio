import { createHash, timingSafeEqual } from 'node:crypto';

interface RateBucket {
  failures: number;
  resetAtMs: number;
}

const MAX_FAILURES_PER_WINDOW = 10;
const WINDOW_MS = 60_000;

export class AuthError extends Error {
  readonly statusCode: number;
  readonly retryAfterSeconds?: number;

  constructor(message: string, statusCode: 401 | 429 | 503, retryAfterSeconds?: number) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class PublisherAuthenticator {
  private readonly getExpectedPasscode: () => string | undefined;
  private readonly buckets = new Map<string, RateBucket>();

  constructor(getExpectedPasscode: () => string | undefined = () => process.env.PUBLISHER_PASSCODE) {
    this.getExpectedPasscode = getExpectedPasscode;
  }

  verifyAuthorizationHeader(
    authHeader: string | undefined,
    clientKey = 'unknown',
    nowMs: number = Date.now(),
  ): void {
    const expected = this.getExpectedPasscode()?.trim();
    if (!expected) {
      throw new AuthError(
        'Publishing service authentication is not configured on the server.',
        503,
      );
    }

    const bucket = this.buckets.get(clientKey);
    if (bucket) {
      if (nowMs >= bucket.resetAtMs) {
        this.buckets.delete(clientKey);
      } else if (bucket.failures >= MAX_FAILURES_PER_WINDOW) {
        const retrySec = Math.max(1, Math.ceil((bucket.resetAtMs - nowMs) / 1000));
        throw new AuthError(
          `Too many failed passcode attempts. Try again in ${retrySec}s.`,
          429,
          retrySec,
        );
      }
    }

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      this.recordFailure(clientKey, nowMs);
      throw new AuthError('Publisher passcode is required.', 401);
    }

    const provided = authHeader.slice('Bearer '.length).trim();
    if (!provided) {
      this.recordFailure(clientKey, nowMs);
      throw new AuthError('Publisher passcode is required.', 401);
    }

    // Hash both inputs to 32 bytes so timingSafeEqual never leaks passcode length
    const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
    const providedDigest = createHash('sha256').update(provided, 'utf8').digest();

    if (!timingSafeEqual(expectedDigest, providedDigest)) {
      this.recordFailure(clientKey, nowMs);
      throw new AuthError('Invalid publisher passcode.', 401);
    }

    // Clear failure count on successful authentication
    this.buckets.delete(clientKey);
  }

  private recordFailure(clientKey: string, nowMs: number): void {
    const existing = this.buckets.get(clientKey);
    if (!existing || nowMs >= existing.resetAtMs) {
      this.buckets.set(clientKey, {
        failures: 1,
        resetAtMs: nowMs + WINDOW_MS,
      });
      return;
    }
    existing.failures += 1;
  }
}
