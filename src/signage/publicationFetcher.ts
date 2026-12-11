import { appConfig, buildStorageObjectUrl } from '../config/appConfig';
import {
  isValidActivePointer,
  isValidPublicationManifest,
  type ActivePublicationPointer,
  type PublicationManifest,
} from '../types/publication';
import {
  getCachedSlideBlob,
  loadLastCachedPublicationBundle,
  savePublicationToSignageCache,
  type LoadedSignageBundle,
  type LoadedSignageSlide,
} from './signageCache';

export type SignageFetchOutcome =
  | { kind: 'unchanged'; etag?: string }
  | { kind: 'empty' }
  | { kind: 'updated'; bundle: LoadedSignageBundle }
  | { kind: 'recovered-from-cache'; bundle: LoadedSignageBundle }
  | { kind: 'error-keep-current'; message: string }
  | { kind: 'error-no-cache'; message: string };

export interface SignageFetchOptions {
  storageBaseUrl?: string;
  fetchImpl?: typeof fetch;
  validateImageBlob?: (blob: Blob) => Promise<void>;
}

async function defaultValidateImageBlob(blob: Blob): Promise<void> {
  if (!blob || blob.size < 33) {
    throw new Error('Slide image asset is empty or truncated.');
  }
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(blob);
    const valid = bmp.width > 0 && bmp.height > 0;
    bmp.close();
    if (!valid) {
      throw new Error('Decoded slide image has invalid dimensions.');
    }
  }
}

export async function checkAndLoadDcPublication(
  dcId: string,
  currentBundle: LoadedSignageBundle | null,
  options?: SignageFetchOptions,
): Promise<SignageFetchOutcome> {
  const storageBase = (options?.storageBaseUrl ?? appConfig.publicStorageBaseUrl).trim();
  const fetchFn = options?.fetchImpl ?? fetch;
  const validateBlob = options?.validateImageBlob ?? defaultValidateImageBlob;
  const toUrl = (objectPath: string): string => buildStorageObjectUrl(storageBase, objectPath);

  if (!storageBase) {
    return {
      kind: 'empty',
    };
  }

  try {
    const pointerUrl = toUrl(`dc-${dcId}/active.json`);
    const headers: Record<string, string> = {};
    if (currentBundle?.etag) {
      headers['If-None-Match'] = currentBundle.etag;
    }

    const pointerRes = await fetchFn(pointerUrl, {
      method: 'GET',
      cache: 'no-cache',
      headers,
    });

    if (pointerRes.status === 304 && currentBundle) {
      return {
        kind: 'unchanged',
        etag: pointerRes.headers.get('ETag') ?? currentBundle.etag,
      };
    }

    if (pointerRes.status === 404) {
      return { kind: 'empty' };
    }

    if (!pointerRes.ok) {
      throw new Error(`Active pointer check returned HTTP ${pointerRes.status}.`);
    }

    const responseEtag = pointerRes.headers.get('ETag') ?? undefined;
    const rawPointer = (await pointerRes.json()) as unknown;
    if (!isValidActivePointer(rawPointer, dcId)) {
      throw new Error('Active publication pointer failed schema validation.');
    }
    const pointer: ActivePublicationPointer = rawPointer;

    // Skip downloading manifest & slide assets if publicationId has not changed
    if (currentBundle && currentBundle.publicationId === pointer.publicationId) {
      return {
        kind: 'unchanged',
        etag: responseEtag ?? currentBundle.etag,
      };
    }

    // Fetch immutable publication manifest
    const manifestUrl = toUrl(pointer.manifestPath);
    const manifestRes = await fetchFn(manifestUrl, { method: 'GET' });
    if (!manifestRes.ok) {
      throw new Error(`Manifest download failed (HTTP ${manifestRes.status}).`);
    }
    const rawManifest = (await manifestRes.json()) as unknown;
    if (!isValidPublicationManifest(rawManifest, dcId, pointer.publicationId)) {
      throw new Error('Publication manifest failed schema validation.');
    }
    const manifest: PublicationManifest = rawManifest;

    // Download & validate every slide asset before activating
    const downloadedSlides: Array<{ url: string; blob: Blob }> = [];
    const createdUrls: string[] = [];

    try {
      const loadedSlides: LoadedSignageSlide[] = [];

      for (const slideEntry of manifest.slides) {
        const slideUrl = toUrl(slideEntry.assetPath);
        let blob = await getCachedSlideBlob(dcId, pointer.publicationId, slideUrl);
        if (!blob) {
          const slideRes = await fetchFn(slideUrl, { method: 'GET' });
          if (!slideRes.ok) {
            throw new Error(
              `Slide asset "${slideEntry.assetPath}" download failed (HTTP ${slideRes.status}).`,
            );
          }
          blob = await slideRes.blob();
        }

        await validateBlob(blob);
        downloadedSlides.push({ url: slideUrl, blob });

        const objectUrl = URL.createObjectURL(blob);
        createdUrls.push(objectUrl);

        loadedSlides.push({
          index: slideEntry.index,
          id: slideEntry.id,
          label: slideEntry.label,
          objectUrl,
          durationMs: slideEntry.durationMs || manifest.rotation.defaultSlideDurationMs,
        });
      }

      await savePublicationToSignageCache(
        dcId,
        pointer,
        manifest,
        downloadedSlides,
        responseEtag,
      );

      return {
        kind: 'updated',
        bundle: {
          dcId,
          publicationId: pointer.publicationId,
          etag: responseEtag,
          pointer,
          manifest,
          slides: loadedSlides,
        },
      };
    } catch (innerErr) {
      for (const url of createdUrls) {
        URL.revokeObjectURL(url);
      }
      throw innerErr;
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unable to retrieve signage publication.';

    if (currentBundle) {
      return {
        kind: 'error-keep-current',
        message,
      };
    }

    const recovered = await loadLastCachedPublicationBundle(dcId, toUrl);
    if (recovered) {
      return {
        kind: 'recovered-from-cache',
        bundle: recovered,
      };
    }

    return {
      kind: 'error-no-cache',
      message,
    };
  }
}
