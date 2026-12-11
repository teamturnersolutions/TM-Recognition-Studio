import {
  isValidActivePointer,
  isValidPublicationManifest,
  type ActivePublicationPointer,
  type PublicationManifest,
} from '../types/publication';

export const SIGNAGE_CACHE_PREFIX = 'tm-signage-pub-';
export const SIGNAGE_META_CACHE = 'tm-signage-meta-v1';

export interface CachedPublicationMeta {
  dcId: string;
  etag?: string;
  pointer: ActivePublicationPointer;
  manifest: PublicationManifest;
}

export interface LoadedSignageSlide {
  index: number;
  id: string;
  label: string;
  objectUrl: string;
  durationMs: number;
}

export interface LoadedSignageBundle {
  dcId: string;
  publicationId: string;
  etag?: string;
  pointer: ActivePublicationPointer;
  manifest: PublicationManifest;
  slides: LoadedSignageSlide[];
}

// In-memory fallback store used only when browser Cache Storage API is unavailable (e.g., jsdom tests)
const fallbackBlobStore = new Map<string, Map<string, Blob>>();
const fallbackMetaStore = new Map<string, CachedPublicationMeta>();

function hasBrowserCacheApi(): boolean {
  return typeof caches !== 'undefined' && typeof caches.open === 'function';
}

export function buildPublicationCacheName(dcId: string, publicationId: string): string {
  return `${SIGNAGE_CACHE_PREFIX}${dcId}-${publicationId}`;
}

function buildMetaUrl(dcId: string): string {
  return `https://signage.local/dc-${encodeURIComponent(dcId)}/last-active.json`;
}

export async function savePublicationToSignageCache(
  dcId: string,
  pointer: ActivePublicationPointer,
  manifest: PublicationManifest,
  slideBlobsByUrl: ReadonlyArray<{ url: string; blob: Blob }>,
  etag?: string,
): Promise<void> {
  const cacheName = buildPublicationCacheName(dcId, pointer.publicationId);
  const metaRecord: CachedPublicationMeta = {
    dcId,
    ...(etag ? { etag } : {}),
    pointer,
    manifest,
  };

  if (!hasBrowserCacheApi()) {
    const map = new Map<string, Blob>();
    for (const item of slideBlobsByUrl) {
      map.set(item.url, item.blob);
    }
    fallbackBlobStore.set(cacheName, map);
    fallbackMetaStore.set(dcId, metaRecord);
    return;
  }

  const assetCache = await caches.open(cacheName);
  await Promise.all(
    slideBlobsByUrl.map(({ url, blob }) =>
      assetCache.put(
        url,
        new Response(blob, {
          status: 200,
          headers: { 'Content-Type': blob.type || 'image/png' },
        }),
      ),
    ),
  );

  const metaCache = await caches.open(SIGNAGE_META_CACHE);
  await metaCache.put(
    buildMetaUrl(dcId),
    new Response(JSON.stringify(metaRecord), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

export async function getCachedSlideBlob(
  dcId: string,
  publicationId: string,
  assetUrl: string,
): Promise<Blob | null> {
  const cacheName = buildPublicationCacheName(dcId, publicationId);

  if (!hasBrowserCacheApi()) {
    return fallbackBlobStore.get(cacheName)?.get(assetUrl) ?? null;
  }

  const cache = await caches.open(cacheName);
  const matched = await cache.match(assetUrl);
  if (!matched || !matched.ok) {
    return null;
  }
  return matched.blob();
}

export async function loadLastCachedPublicationBundle(
  dcId: string,
  buildAssetUrl: (assetPath: string) => string,
): Promise<LoadedSignageBundle | null> {
  let meta: CachedPublicationMeta | null = null;

  if (!hasBrowserCacheApi()) {
    meta = fallbackMetaStore.get(dcId) ?? null;
  } else {
    try {
      const metaCache = await caches.open(SIGNAGE_META_CACHE);
      const res = await metaCache.match(buildMetaUrl(dcId));
      if (res && res.ok) {
        meta = (await res.json()) as CachedPublicationMeta;
      }
    } catch {
      meta = null;
    }
  }

  if (
    !meta ||
    !isValidActivePointer(meta.pointer, dcId) ||
    !isValidPublicationManifest(meta.manifest, dcId, meta.pointer.publicationId)
  ) {
    return null;
  }

  const createdUrls: string[] = [];
  try {
    const slides: LoadedSignageSlide[] = [];
    for (const slideEntry of meta.manifest.slides) {
      const assetUrl = buildAssetUrl(slideEntry.assetPath);
      const blob = await getCachedSlideBlob(dcId, meta.pointer.publicationId, assetUrl);
      if (!blob || blob.size === 0) {
        throw new Error(`Missing cached slide asset: ${slideEntry.assetPath}`);
      }
      const objectUrl = URL.createObjectURL(blob);
      createdUrls.push(objectUrl);
      slides.push({
        index: slideEntry.index,
        id: slideEntry.id,
        label: slideEntry.label,
        objectUrl,
        durationMs: slideEntry.durationMs || meta.manifest.rotation.defaultSlideDurationMs,
      });
    }

    return {
      dcId,
      publicationId: meta.pointer.publicationId,
      etag: meta.etag,
      pointer: meta.pointer,
      manifest: meta.manifest,
      slides,
    };
  } catch {
    for (const u of createdUrls) {
      URL.revokeObjectURL(u);
    }
    return null;
  }
}

export async function pruneOldSignageCaches(
  dcId: string,
  keepPublicationId: string,
): Promise<void> {
  const dcPrefix = `${SIGNAGE_CACHE_PREFIX}${dcId}-`;
  const keepName = buildPublicationCacheName(dcId, keepPublicationId);

  if (!hasBrowserCacheApi()) {
    for (const key of Array.from(fallbackBlobStore.keys())) {
      if (key.startsWith(dcPrefix) && key !== keepName) {
        fallbackBlobStore.delete(key);
      }
    }
    return;
  }

  try {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(dcPrefix) && key !== keepName)
        .map((staleKey) => caches.delete(staleKey)),
    );
  } catch {
    // Non-fatal cache pruning failure
  }
}

export function releaseSignageBundleUrls(bundle: LoadedSignageBundle | null): void {
  if (!bundle) {
    return;
  }
  for (const slide of bundle.slides) {
    if (
      slide.objectUrl.startsWith('blob:') &&
      typeof URL !== 'undefined' &&
      typeof URL.revokeObjectURL === 'function'
    ) {
      URL.revokeObjectURL(slide.objectUrl);
    }
  }
}

export function resetSignageFallbackMemoryCacheForTests(): void {
  fallbackBlobStore.clear();
  fallbackMetaStore.clear();
}
