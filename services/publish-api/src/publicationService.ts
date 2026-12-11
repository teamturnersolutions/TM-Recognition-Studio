import { createHash } from 'node:crypto';
import {
  PreconditionFailedError,
  type PublicationStorageAdapter,
} from './storageAdapter.ts';
import {
  inspectAndValidatePng,
  validateDcId,
  validateInitPayload,
  validatePublicationId,
  validateSlideFilename,
  ValidationHttpError,
  type ValidatedInitPayload,
} from './validation.ts';

export class ConflictHttpError extends Error {
  readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = 'ConflictHttpError';
  }
}

export class NotFoundHttpError extends Error {
  readonly statusCode = 404;

  constructor(message: string) {
    super(message);
    this.name = 'NotFoundHttpError';
  }
}

interface PendingPublicationSession {
  dcId: string;
  publicationId: string;
  expectedActiveGeneration: string;
  idempotencyKey?: string;
  payloadHash: string;
  createdAt: string;
  payload: ValidatedInitPayload;
}

export interface ActivePointerDocument {
  schemaVersion: '1.0';
  dcId: string;
  publicationId: string;
  publishedAt: string;
  recognitionPeriod?: string;
  templateId: string;
  templateName: string;
  templateVersion: string;
  slideCount: number;
  manifestPath: string;
}

export interface PublicationManifestDocument {
  schemaVersion: '1.0';
  publicationId: string;
  dcId: string;
  publishedAt: string;
  recognitionPeriod?: string;
  template: ValidatedInitPayload['template'];
  rotation: {
    defaultSlideDurationMs: number;
  };
  slides: Array<{
    index: number;
    id: string;
    kind: ValidatedInitPayload['slides'][number]['kind'];
    label: string;
    assetPath: string;
    width: number;
    height: number;
    sha256: string;
    byteLength: number;
    durationMs: number;
  }>;
}

export interface InitPublicationServiceResult {
  dcId: string;
  publicationId: string;
  expectedActiveGeneration: string;
  uploadTargets: Array<{
    index: number;
    filename: string;
    uploadPath: string;
    assetPath: string;
  }>;
}

export interface FinalizePublicationServiceResult {
  status: 'published';
  dcId: string;
  publicationId: string;
  publishedAt: string;
  recognitionPeriod?: string;
  slideCount: number;
  manifestPath: string;
  activePointer: ActivePointerDocument;
}

const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const POINTER_CACHE_CONTROL = 'no-cache, max-age=0, must-revalidate';
const INTERNAL_META_CACHE_CONTROL = 'no-store';

function encodeJson(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
}

function decodeJson<T>(bytes: Uint8Array): T {
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

function sanitizeIdempotencyKey(raw?: string): string | undefined {
  if (!raw) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) {
    return undefined;
  }
  return createHash('sha256').update(trimmed, 'utf8').digest('hex').slice(0, 32);
}

export class PublicationService {
  private readonly storage: PublicationStorageAdapter;
  private readonly allowedDcs: readonly string[];

  constructor(
    storage: PublicationStorageAdapter,
    allowedDcs: readonly string[] = ['546', '582', '820'],
  ) {
    this.storage = storage;
    this.allowedDcs = allowedDcs;
  }

  private async allocateNextPublicationId(dcId: string): Promise<string> {
    const seqPath = `dc-${dcId}/_meta/sequence.json`;
    for (let attempt = 0; attempt < 8; attempt++) {
      const existing = await this.storage.getObject(seqPath);
      const currentGen = existing && !('notModified' in existing) ? existing.generation : '0';
      const lastSeq =
        existing && !('notModified' in existing)
          ? (decodeJson<{ lastSeq?: number }>(existing.data).lastSeq ?? 0)
          : 0;
      const nextSeq = lastSeq + 1;

      try {
        await this.storage.putObject(seqPath, encodeJson({ lastSeq: nextSeq }), {
          contentType: 'application/json',
          cacheControl: INTERNAL_META_CACHE_CONTROL,
          ifGenerationMatch: currentGen,
        });
        return `pub-${String(nextSeq).padStart(4, '0')}`;
      } catch (err) {
        if (err instanceof PreconditionFailedError && attempt < 7) {
          continue;
        }
        throw err;
      }
    }
    throw new ConflictHttpError('Unable to allocate publication sequence number due to contention.');
  }

  async initPublication(
    rawDcId: string,
    rawBody: unknown,
    rawIdempotencyKey?: string,
  ): Promise<InitPublicationServiceResult> {
    const dcId = validateDcId(rawDcId, this.allowedDcs);
    const payload = validateInitPayload(rawBody);
    const payloadHash = createHash('sha256')
      .update(JSON.stringify(payload), 'utf8')
      .digest('hex');
    const idemHash = sanitizeIdempotencyKey(rawIdempotencyKey);

    if (idemHash) {
      const idemPath = `dc-${dcId}/_meta/idempotency/${idemHash}.json`;
      const existingIdem = await this.storage.getObject(idemPath);
      if (existingIdem && !('notModified' in existingIdem)) {
        const record = decodeJson<{
          payloadHash: string;
          initResult: InitPublicationServiceResult;
        }>(existingIdem.data);
        if (record.payloadHash !== payloadHash) {
          throw new ConflictHttpError(
            'Idempotency-Key was already used with a different publication payload.',
          );
        }
        return record.initResult;
      }
    }

    const activeHead = await this.storage.headObject(`dc-${dcId}/active.json`);
    const expectedActiveGeneration = activeHead ? activeHead.generation : '0';
    const publicationId = await this.allocateNextPublicationId(dcId);

    const pending: PendingPublicationSession = {
      dcId,
      publicationId,
      expectedActiveGeneration,
      idempotencyKey: idemHash,
      payloadHash,
      createdAt: new Date().toISOString(),
      payload,
    };

    await this.storage.putObject(
      `dc-${dcId}/_meta/pending/${publicationId}.json`,
      encodeJson(pending),
      {
        contentType: 'application/json',
        cacheControl: INTERNAL_META_CACHE_CONTROL,
        ifGenerationMatch: '0',
      },
    );

    const initResult: InitPublicationServiceResult = {
      dcId,
      publicationId,
      expectedActiveGeneration,
      uploadTargets: payload.slides.map((s) => ({
        index: s.index,
        filename: s.filename,
        uploadPath: `/v1/dcs/${dcId}/publications/${publicationId}/slides/${s.filename}`,
        assetPath: `dc-${dcId}/publications/${publicationId}/slides/${s.filename}`,
      })),
    };

    if (idemHash) {
      try {
        await this.storage.putObject(
          `dc-${dcId}/_meta/idempotency/${idemHash}.json`,
          encodeJson({ payloadHash, initResult }),
          {
            contentType: 'application/json',
            cacheControl: INTERNAL_META_CACHE_CONTROL,
            ifGenerationMatch: '0',
          },
        );
      } catch (err) {
        if (!(err instanceof PreconditionFailedError)) {
          throw err;
        }
      }
    }

    return initResult;
  }

  async uploadSlide(
    rawDcId: string,
    rawPubId: string,
    rawFilename: string,
    pngBytes: Uint8Array,
  ): Promise<{ assetPath: string; byteLength: number; sha256: string }> {
    const dcId = validateDcId(rawDcId, this.allowedDcs);
    const pubId = validatePublicationId(rawPubId);
    const filename = validateSlideFilename(rawFilename);

    const pendingObj = await this.storage.getObject(`dc-${dcId}/_meta/pending/${pubId}.json`);
    if (!pendingObj || 'notModified' in pendingObj) {
      throw new NotFoundHttpError(`Publication session "${pubId}" for DC ${dcId} was not found.`);
    }

    const pending = decodeJson<PendingPublicationSession>(pendingObj.data);
    const expectedSlide = pending.payload.slides.find((s) => s.filename === filename);
    if (!expectedSlide) {
      throw new ValidationHttpError(
        `Slide "${filename}" is not declared in publication "${pubId}".`,
      );
    }

    const inspected = inspectAndValidatePng(
      pngBytes,
      expectedSlide.width,
      expectedSlide.height,
      expectedSlide.sha256,
      expectedSlide.byteLength,
    );

    const assetPath = `dc-${dcId}/publications/${pubId}/slides/${filename}`;
    try {
      await this.storage.putObject(assetPath, pngBytes, {
        contentType: 'image/png',
        cacheControl: IMMUTABLE_CACHE_CONTROL,
        ifGenerationMatch: '0',
      });
    } catch (err) {
      if (err instanceof PreconditionFailedError) {
        // Idempotent retry of the exact same slide upload (checksum already verified above)
        return {
          assetPath,
          byteLength: inspected.byteLength,
          sha256: inspected.sha256,
        };
      }
      throw err;
    }

    return {
      assetPath,
      byteLength: inspected.byteLength,
      sha256: inspected.sha256,
    };
  }

  async finalizePublication(
    rawDcId: string,
    rawPubId: string,
    expectedActiveGeneration?: string,
  ): Promise<FinalizePublicationServiceResult> {
    const dcId = validateDcId(rawDcId, this.allowedDcs);
    const pubId = validatePublicationId(rawPubId);

    const pendingObj = await this.storage.getObject(`dc-${dcId}/_meta/pending/${pubId}.json`);
    if (!pendingObj || 'notModified' in pendingObj) {
      throw new NotFoundHttpError(`Publication session "${pubId}" for DC ${dcId} was not found.`);
    }
    const pending = decodeJson<PendingPublicationSession>(pendingObj.data);

    const manifestPath = `dc-${dcId}/publications/${pubId}/manifest.json`;
    const activePath = `dc-${dcId}/active.json`;

    // Idempotent retry check: if manifest & active pointer already point to this pubId, return receipt
    const existingActiveObj = await this.storage.getObject(activePath);
    if (existingActiveObj && !('notModified' in existingActiveObj)) {
      const currentPointer = decodeJson<ActivePointerDocument>(existingActiveObj.data);
      if (currentPointer.publicationId === pubId) {
        return {
          status: 'published',
          dcId,
          publicationId: pubId,
          publishedAt: currentPointer.publishedAt,
          recognitionPeriod: currentPointer.recognitionPeriod,
          slideCount: currentPointer.slideCount,
          manifestPath,
          activePointer: currentPointer,
        };
      }
    }

    // 1. Verify every declared slide asset was uploaded completely
    for (const slide of pending.payload.slides) {
      const assetPath = `dc-${dcId}/publications/${pubId}/slides/${slide.filename}`;
      const head = await this.storage.headObject(assetPath);
      if (!head || head.size !== slide.byteLength) {
        throw new ValidationHttpError(
          `Cannot finalize publication "${pubId}": missing or incomplete slide "${slide.filename}".`,
        );
      }
    }

    const publishedAt = new Date().toISOString();
    const manifest: PublicationManifestDocument = {
      schemaVersion: '1.0',
      publicationId: pubId,
      dcId,
      publishedAt,
      ...(pending.payload.recognitionPeriod
        ? { recognitionPeriod: pending.payload.recognitionPeriod }
        : {}),
      template: pending.payload.template,
      rotation: {
        defaultSlideDurationMs: pending.payload.defaultSlideDurationMs,
      },
      slides: pending.payload.slides.map((s) => ({
        index: s.index,
        id: s.id,
        kind: s.kind,
        label: s.label,
        assetPath: `dc-${dcId}/publications/${pubId}/slides/${s.filename}`,
        width: s.width,
        height: s.height,
        sha256: s.sha256,
        byteLength: s.byteLength,
        durationMs: s.durationMs,
      })),
    };

    // 2. Write immutable manifest.json (tolerate PreconditionFailed if retrying finalize)
    try {
      await this.storage.putObject(manifestPath, encodeJson(manifest), {
        contentType: 'application/json',
        cacheControl: IMMUTABLE_CACHE_CONTROL,
        ifGenerationMatch: '0',
      });
    } catch (err) {
      if (!(err instanceof PreconditionFailedError)) {
        throw err;
      }
    }

    // 3. Atomically update active.json guarded by expectedActiveGeneration
    const requiredGen = expectedActiveGeneration ?? pending.expectedActiveGeneration;
    const activePointer: ActivePointerDocument = {
      schemaVersion: '1.0',
      dcId,
      publicationId: pubId,
      publishedAt,
      ...(pending.payload.recognitionPeriod
        ? { recognitionPeriod: pending.payload.recognitionPeriod }
        : {}),
      templateId: pending.payload.template.id,
      templateName: pending.payload.template.name,
      templateVersion: pending.payload.template.version,
      slideCount: pending.payload.slides.length,
      manifestPath,
    };

    try {
      await this.storage.putObject(activePath, encodeJson(activePointer), {
        contentType: 'application/json',
        cacheControl: POINTER_CACHE_CONTROL,
        ifGenerationMatch: requiredGen,
      });
    } catch (err) {
      if (err instanceof PreconditionFailedError) {
        throw new ConflictHttpError(
          `Another publication was published to DC ${dcId} while this upload was in progress. Refresh status and retry if you want to overwrite it.`,
        );
      }
      throw err;
    }

    return {
      status: 'published',
      dcId,
      publicationId: pubId,
      publishedAt,
      recognitionPeriod: pending.payload.recognitionPeriod,
      slideCount: activePointer.slideCount,
      manifestPath,
      activePointer,
    };
  }

  async getActivePointer(rawDcId: string): Promise<ActivePointerDocument | null> {
    const dcId = validateDcId(rawDcId, this.allowedDcs);
    const obj = await this.storage.getObject(`dc-${dcId}/active.json`);
    if (!obj || 'notModified' in obj) {
      return null;
    }
    return decodeJson<ActivePointerDocument>(obj.data);
  }

  async listHistory(rawDcId: string): Promise<PublicationManifestDocument[]> {
    const dcId = validateDcId(rawDcId, this.allowedDcs);
    const paths = await this.storage.listObjects(`dc-${dcId}/publications/`);
    const manifestPaths = paths.filter((p) => p.endsWith('/manifest.json')).sort().reverse();

    const manifests = await Promise.all(
      manifestPaths.slice(0, 25).map(async (p) => {
        const obj = await this.storage.getObject(p);
        if (!obj || 'notModified' in obj) {
          return null;
        }
        return decodeJson<PublicationManifestDocument>(obj.data);
      }),
    );

    return manifests.filter((m): m is PublicationManifestDocument => m !== null);
  }
}
