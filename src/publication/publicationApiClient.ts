import {
  appConfig,
  buildPublicSignageUrl,
  buildStorageObjectUrl,
} from '../config/appConfig';
import {
  isValidActivePointer,
  type ActivePublicationPointer,
  type DcPublicationStatusRecord,
  type FinalizePublicationResponse,
  type InitPublicationResponse,
} from '../types/publication';
import type { PreparedPublicationPackage } from './publicationPackager';

export class PublicationApiError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'PublicationApiError';
    this.statusCode = statusCode;
  }
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const json = (await res.json()) as { error?: string };
    if (json && typeof json.error === 'string' && json.error.trim()) {
      return json.error.trim();
    }
  } catch {
    // ignore JSON parse failures
  }
  return fallback;
}

export interface PublishProgressUpdate {
  phase: 'initializing' | 'uploading' | 'finalizing';
  message: string;
  completedSlides?: number;
  totalSlides?: number;
}

export async function publishPreparedPackage(
  prepared: PreparedPublicationPackage,
  options: {
    passcode: string;
    apiBaseUrl?: string;
    fetchImpl?: typeof fetch;
    onProgress?: (update: PublishProgressUpdate) => void;
  },
): Promise<FinalizePublicationResponse> {
  const apiBase = (options.apiBaseUrl ?? appConfig.publicationApiBaseUrl).trim().replace(/\/+$/, '');
  if (!apiBase) {
    throw new PublicationApiError(
      'Publication API URL is not configured (set VITE_PUBLICATION_API_URL).',
      0,
    );
  }

  const trimmedPasscode = options.passcode.trim();
  if (!trimmedPasscode) {
    throw new PublicationApiError('Enter the publisher passcode to publish.', 401);
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const authHeaders = {
    Authorization: `Bearer ${trimmedPasscode}`,
  };

  // 1. Initialize publication session
  options.onProgress?.({
    phase: 'initializing',
    message: `Initializing publication for DC ${prepared.dcId}…`,
  });

  const initRes = await fetchFn(`${apiBase}/v1/dcs/${encodeURIComponent(prepared.dcId)}/publications/init`, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
      'Idempotency-Key': prepared.idempotencyKey,
    },
    body: JSON.stringify(prepared.initRequest),
  });

  if (!initRes.ok) {
    throw new PublicationApiError(
      await parseErrorMessage(initRes, `Publication initialization failed (HTTP ${initRes.status}).`),
      initRes.status,
    );
  }

  const initBody = (await initRes.json()) as InitPublicationResponse;

  // 2. Upload each rendered slide PNG asset
  for (let i = 0; i < prepared.slides.length; i++) {
    const slide = prepared.slides[i]!;
    const target = initBody.uploadTargets.find((t) => t.filename === slide.descriptor.filename);
    const uploadPath =
      target?.uploadPath ??
      `/v1/dcs/${encodeURIComponent(prepared.dcId)}/publications/${encodeURIComponent(initBody.publicationId)}/slides/${encodeURIComponent(slide.descriptor.filename)}`;

    options.onProgress?.({
      phase: 'uploading',
      message: `Uploading slide ${i + 1} of ${prepared.slides.length}…`,
      completedSlides: i,
      totalSlides: prepared.slides.length,
    });

    const bodyCopy = new Uint8Array(slide.bytes.byteLength);
    bodyCopy.set(slide.bytes);

    const putRes = await fetchFn(`${apiBase}${uploadPath}`, {
      method: 'PUT',
      headers: {
        ...authHeaders,
        'Content-Type': 'image/png',
      },
      body: bodyCopy.buffer,
    });

    if (!putRes.ok) {
      throw new PublicationApiError(
        await parseErrorMessage(
          putRes,
          `Failed uploading slide ${i + 1} (HTTP ${putRes.status}).`,
        ),
        putRes.status,
      );
    }
  }

  // 3. Finalize manifest and atomically swap active.json pointer
  options.onProgress?.({
    phase: 'finalizing',
    message: `Finalizing active signage pointer for DC ${prepared.dcId}…`,
    completedSlides: prepared.slides.length,
    totalSlides: prepared.slides.length,
  });

  const finalizeRes = await fetchFn(
    `${apiBase}/v1/dcs/${encodeURIComponent(prepared.dcId)}/publications/${encodeURIComponent(initBody.publicationId)}/finalize`,
    {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
        'Idempotency-Key': `${prepared.idempotencyKey}:finalize`,
      },
      body: JSON.stringify({
        expectedActiveGeneration: initBody.expectedActiveGeneration,
      }),
    },
  );

  if (!finalizeRes.ok) {
    throw new PublicationApiError(
      await parseErrorMessage(
        finalizeRes,
        `Publication finalization failed (HTTP ${finalizeRes.status}).`,
      ),
      finalizeRes.status,
    );
  }

  const finalized = (await finalizeRes.json()) as FinalizePublicationResponse;
  if (
    finalized.status !== 'published' ||
    !isValidActivePointer(finalized.activePointer, prepared.dcId)
  ) {
    throw new PublicationApiError(
      'Server returned an incomplete publication confirmation.',
      502,
    );
  }

  return finalized;
}

export async function fetchDcPublicationStatus(
  dcId: string,
  options?: {
    storageBaseUrl?: string;
    apiBaseUrl?: string;
    publicOrigin?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<DcPublicationStatusRecord> {
  const storageBase = (options?.storageBaseUrl ?? appConfig.publicStorageBaseUrl).trim();
  const apiBase = (options?.apiBaseUrl ?? appConfig.publicationApiBaseUrl).trim().replace(/\/+$/, '');
  const signageUrl = buildPublicSignageUrl(dcId, options?.publicOrigin ?? appConfig.publicAppOrigin);
  const fetchFn = options?.fetchImpl ?? fetch;

  if (!storageBase && !apiBase) {
    return {
      dcId,
      label: `DC ${dcId}`,
      signageUrl,
      status: 'empty',
      activePointer: null,
    };
  }

  try {
    if (storageBase) {
      const pointerUrl = buildStorageObjectUrl(storageBase, `dc-${dcId}/active.json`);
      const res = await fetchFn(pointerUrl, { cache: 'no-cache' });
      if (res.status === 404) {
        return {
          dcId,
          label: `DC ${dcId}`,
          signageUrl,
          status: 'empty',
          activePointer: null,
        };
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const raw = (await res.json()) as unknown;
      if (!isValidActivePointer(raw, dcId)) {
        throw new Error('Invalid active pointer payload.');
      }
      return {
        dcId,
        label: `DC ${dcId}`,
        signageUrl,
        status: 'active',
        activePointer: raw,
      };
    }

    const res = await fetchFn(`${apiBase}/v1/dcs/${encodeURIComponent(dcId)}/status`, {
      cache: 'no-cache',
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const body = (await res.json()) as { activePointer?: ActivePublicationPointer | null };
    if (!body.activePointer) {
      return {
        dcId,
        label: `DC ${dcId}`,
        signageUrl,
        status: 'empty',
        activePointer: null,
      };
    }
    if (!isValidActivePointer(body.activePointer, dcId)) {
      throw new Error('Invalid active pointer payload.');
    }
    return {
      dcId,
      label: `DC ${dcId}`,
      signageUrl,
      status: 'active',
      activePointer: body.activePointer,
    };
  } catch (error) {
    return {
      dcId,
      label: `DC ${dcId}`,
      signageUrl,
      status: 'error',
      activePointer: null,
      errorMessage:
        error instanceof Error ? error.message : 'Unable to reach publication storage.',
    };
  }
}

export async function fetchAllDcPublicationStatuses(options?: {
  allowedDcs?: readonly string[];
  storageBaseUrl?: string;
  apiBaseUrl?: string;
  publicOrigin?: string;
  fetchImpl?: typeof fetch;
}): Promise<DcPublicationStatusRecord[]> {
  const dcs = options?.allowedDcs ?? appConfig.allowedDcs;
  return Promise.all(dcs.map((dcId) => fetchDcPublicationStatus(dcId, options)));
}
