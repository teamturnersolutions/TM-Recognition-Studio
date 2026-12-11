import {
  ALLOWED_REFRESH_INTERVAL_HOURS,
  CANONICAL_DC_IDS,
  DEFAULT_REFRESH_INTERVAL_HOURS,
  DEFAULT_SLIDE_DURATION_MS,
  type RefreshIntervalHours,
} from '../types/publication';

export type AppEnvironment = 'development' | 'staging' | 'production';

export interface AppConfig {
  appEnv: AppEnvironment;
  publicationApiBaseUrl: string;
  publicStorageBaseUrl: string;
  storageBucket: string;
  allowedDcs: readonly string[];
  refreshIntervalHours: RefreshIntervalHours;
  defaultSlideDurationMs: number;
  publicAppOrigin: string;
}

function trimTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function parseRefreshIntervalHours(raw: unknown): RefreshIntervalHours {
  const num = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if ((ALLOWED_REFRESH_INTERVAL_HOURS as readonly number[]).includes(num)) {
    return num as RefreshIntervalHours;
  }
  return DEFAULT_REFRESH_INTERVAL_HOURS;
}

export function parseSlideDurationMs(rawSeconds: unknown): number {
  const parsed = typeof rawSeconds === 'number' ? rawSeconds : Number(String(rawSeconds ?? '').trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SLIDE_DURATION_MS;
  }
  // Clamp between 3 seconds and 300 seconds
  const clampedSeconds = Math.min(300, Math.max(3, parsed));
  return Math.round(clampedSeconds * 1000);
}

export function parseAllowedDcs(raw?: string): readonly string[] {
  if (!raw || !raw.trim()) {
    return CANONICAL_DC_IDS;
  }
  const items = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^\d{3,4}$/.test(part));
  return items.length > 0 ? Array.from(new Set(items)) : CANONICAL_DC_IDS;
}

function parseAppEnvironment(raw?: string, isDev?: boolean): AppEnvironment {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (normalized === 'production' || normalized === 'staging' || normalized === 'development') {
    return normalized;
  }
  return isDev ? 'development' : 'production';
}

export function buildAppConfig(
  env: Record<string, string | boolean | undefined> = import.meta.env,
  windowOrigin?: string,
): AppConfig {
  const isDev = Boolean(env.DEV);
  const appEnv = parseAppEnvironment(
    typeof env.VITE_APP_ENV === 'string' ? env.VITE_APP_ENV : undefined,
    isDev,
  );

  const rawBucket =
    typeof env.VITE_PUBLICATION_BUCKET === 'string' ? env.VITE_PUBLICATION_BUCKET.trim() : '';

  const rawApiUrl =
    typeof env.VITE_PUBLICATION_API_URL === 'string'
      ? trimTrailingSlash(env.VITE_PUBLICATION_API_URL)
      : '';
  const publicationApiBaseUrl = rawApiUrl || (isDev ? 'http://localhost:8787' : '');

  const rawStorageBase =
    typeof env.VITE_PUBLICATION_STORAGE_BASE_URL === 'string'
      ? trimTrailingSlash(env.VITE_PUBLICATION_STORAGE_BASE_URL)
      : '';
  const derivedGcsUrl = rawBucket ? `https://storage.googleapis.com/${rawBucket}` : '';
  const publicStorageBaseUrl =
    rawStorageBase || derivedGcsUrl || (isDev ? 'http://localhost:8787/storage' : '');

  const allowedDcs = parseAllowedDcs(
    typeof env.VITE_ALLOWED_DCS === 'string' ? env.VITE_ALLOWED_DCS : undefined,
  );

  const refreshIntervalHours = parseRefreshIntervalHours(env.VITE_SIGNAGE_REFRESH_HOURS);
  const defaultSlideDurationMs = parseSlideDurationMs(env.VITE_SIGNAGE_SLIDE_DURATION_SECONDS);

  const rawPublicOrigin =
    typeof env.VITE_PUBLIC_APP_ORIGIN === 'string'
      ? trimTrailingSlash(env.VITE_PUBLIC_APP_ORIGIN)
      : '';
  const fallbackOrigin =
    windowOrigin ??
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://teamturnersolutions.com');

  return {
    appEnv,
    publicationApiBaseUrl,
    publicStorageBaseUrl,
    storageBucket: rawBucket,
    allowedDcs,
    refreshIntervalHours,
    defaultSlideDurationMs,
    publicAppOrigin: rawPublicOrigin || fallbackOrigin,
  };
}

export const appConfig: AppConfig = buildAppConfig();

export function resolveSignageRouteDc(
  pathname: string,
  allowedDcs: readonly string[] = appConfig.allowedDcs,
): string | null {
  const cleaned = pathname.trim().replace(/\/+$/, '');
  const match = /^\/(\d{3,4})$/.exec(cleaned);
  if (!match) {
    return null;
  }
  const dcId = match[1];
  if (!dcId || !allowedDcs.includes(dcId)) {
    return null;
  }
  return dcId;
}

export function buildStorageObjectUrl(storageBaseUrl: string, objectPath: string): string {
  const base = trimTrailingSlash(storageBaseUrl);
  const cleanPath = objectPath.replace(/^\/+/, '');
  return `${base}/${cleanPath}`;
}

export function buildPublicSignageUrl(
  dcId: string,
  origin: string = appConfig.publicAppOrigin,
): string {
  return `${trimTrailingSlash(origin)}/${dcId}`;
}
