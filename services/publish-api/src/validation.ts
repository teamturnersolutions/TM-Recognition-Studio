import { createHash } from 'node:crypto';

export const MAX_SLIDE_BYTES = 8 * 1024 * 1024; // 8 MB per slide PNG
export const MAX_SLIDES_PER_PUBLICATION = 25;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SLIDE_FILENAME_RE = /^slide-\d{2}\.png$/;
const PUB_ID_RE = /^pub-\d{4,8}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

export class ValidationHttpError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ValidationHttpError';
  }
}

export function validateDcId(dcId: string, allowedDcs: readonly string[]): string {
  const trimmed = dcId.trim();
  if (!/^\d{3,4}$/.test(trimmed) || !allowedDcs.includes(trimmed)) {
    throw new ValidationHttpError(
      `Invalid Distribution Center "${dcId}". Allowed DCs: ${allowedDcs.join(', ')}.`,
    );
  }
  return trimmed;
}

export function validatePublicationId(pubId: string): string {
  const trimmed = pubId.trim();
  if (!PUB_ID_RE.test(trimmed)) {
    throw new ValidationHttpError(`Invalid publication identifier "${pubId}".`);
  }
  return trimmed;
}

export function validateSlideFilename(filename: string): string {
  const trimmed = filename.trim();
  if (!SLIDE_FILENAME_RE.test(trimmed)) {
    throw new ValidationHttpError(`Invalid slide asset filename "${filename}".`);
  }
  return trimmed;
}

export interface PngInspectionResult {
  width: number;
  height: number;
  sha256: string;
  byteLength: number;
}

export function inspectAndValidatePng(
  bytes: Uint8Array,
  expectedWidth: number,
  expectedHeight: number,
  expectedSha256?: string,
  expectedByteLength?: number,
): PngInspectionResult {
  if (bytes.byteLength < 33) {
    throw new ValidationHttpError('Uploaded slide is too small to be a valid PNG image.');
  }
  if (bytes.byteLength > MAX_SLIDE_BYTES) {
    throw new ValidationHttpError(
      `Uploaded slide exceeds the ${Math.round(MAX_SLIDE_BYTES / (1024 * 1024))} MB size limit.`,
    );
  }
  if (expectedByteLength !== undefined && bytes.byteLength !== expectedByteLength) {
    throw new ValidationHttpError(
      `Slide byte length mismatch (expected ${expectedByteLength}, received ${bytes.byteLength}).`,
    );
  }

  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new ValidationHttpError('Uploaded file does not have a valid PNG header signature.');
  }

  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') {
    throw new ValidationHttpError('Uploaded PNG is missing an initial IHDR header chunk.');
  }

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new ValidationHttpError(
      `Slide dimensions must be ${expectedWidth}x${expectedHeight} (received ${width}x${height}).`,
    );
  }

  const sha256 = createHash('sha256').update(buf).digest('hex');
  if (expectedSha256 && sha256 !== expectedSha256.toLowerCase()) {
    throw new ValidationHttpError('Slide SHA-256 checksum mismatch.');
  }

  return {
    width,
    height,
    sha256,
    byteLength: bytes.byteLength,
  };
}

export interface ValidatedSlideInitInput {
  index: number;
  id: string;
  kind: 'nominees-grid' | 'nominee-card' | 'winner-grid' | 'winner-card';
  label: string;
  filename: string;
  width: number;
  height: number;
  sha256: string;
  byteLength: number;
  durationMs: number;
}

export interface ValidatedInitPayload {
  recognitionPeriod?: string;
  template: {
    id: string;
    name: string;
    version: string;
    layoutMode: 'grid' | 'card-deck';
    canvas: { width: number; height: number };
  };
  defaultSlideDurationMs: number;
  slides: ValidatedSlideInitInput[];
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export function validateInitPayload(raw: unknown): ValidatedInitPayload {
  if (!isRecord(raw)) {
    throw new ValidationHttpError('Request body must be a JSON object.');
  }

  const recognitionPeriod =
    typeof raw.recognitionPeriod === 'string' && raw.recognitionPeriod.trim().length > 0
      ? raw.recognitionPeriod.trim().slice(0, 64)
      : undefined;

  if (!isRecord(raw.template)) {
    throw new ValidationHttpError('Missing "template" metadata.');
  }
  const tplId = typeof raw.template.id === 'string' ? raw.template.id.trim() : '';
  const tplName = typeof raw.template.name === 'string' ? raw.template.name.trim() : '';
  const tplVersion = typeof raw.template.version === 'string' ? raw.template.version.trim() : '';
  const layoutMode = raw.template.layoutMode === 'card-deck' ? 'card-deck' : 'grid';
  const canvas = isRecord(raw.template.canvas) ? raw.template.canvas : null;
  const canvasWidth = typeof canvas?.width === 'number' ? canvas.width : 0;
  const canvasHeight = typeof canvas?.height === 'number' ? canvas.height : 0;

  if (!tplId || !tplName || !tplVersion || canvasWidth !== 1920 || canvasHeight !== 1080) {
    throw new ValidationHttpError(
      'Invalid template metadata; expected 1920x1080 canvas dimensions.',
    );
  }

  const defaultSlideDurationMs =
    typeof raw.defaultSlideDurationMs === 'number' &&
    Number.isFinite(raw.defaultSlideDurationMs) &&
    raw.defaultSlideDurationMs >= 3000 &&
    raw.defaultSlideDurationMs <= 300_000
      ? Math.round(raw.defaultSlideDurationMs)
      : 15_000;

  if (
    !Array.isArray(raw.slides) ||
    raw.slides.length < 1 ||
    raw.slides.length > MAX_SLIDES_PER_PUBLICATION
  ) {
    throw new ValidationHttpError(
      `Publication must contain between 1 and ${MAX_SLIDES_PER_PUBLICATION} slides.`,
    );
  }

  const seenFilenames = new Set<string>();
  const slides: ValidatedSlideInitInput[] = raw.slides.map((item, idx) => {
    if (!isRecord(item)) {
      throw new ValidationHttpError(`Slide descriptor at index ${idx} must be an object.`);
    }
    if (item.index !== idx) {
      throw new ValidationHttpError(`Slide index must be sequential starting at 0 (got ${String(item.index)}).`);
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const kind = item.kind;
    if (
      !id ||
      (kind !== 'nominees-grid' &&
        kind !== 'nominee-card' &&
        kind !== 'winner-grid' &&
        kind !== 'winner-card')
    ) {
      throw new ValidationHttpError(`Slide ${idx} has an invalid id or kind.`);
    }

    const expectedFilename = `slide-${String(idx + 1).padStart(2, '0')}.png`;
    const filename = validateSlideFilename(typeof item.filename === 'string' ? item.filename : '');
    if (filename !== expectedFilename || seenFilenames.has(filename)) {
      throw new ValidationHttpError(
        `Slide ${idx} filename must be "${expectedFilename}".`,
      );
    }
    seenFilenames.add(filename);

    const sha256 = typeof item.sha256 === 'string' ? item.sha256.trim().toLowerCase() : '';
    if (!SHA256_RE.test(sha256)) {
      throw new ValidationHttpError(`Slide ${idx} is missing a valid 64-char SHA-256 hex digest.`);
    }

    const byteLength = typeof item.byteLength === 'number' ? item.byteLength : 0;
    if (!Number.isInteger(byteLength) || byteLength < 33 || byteLength > MAX_SLIDE_BYTES) {
      throw new ValidationHttpError(`Slide ${idx} has an invalid byteLength.`);
    }

    const durationMs =
      typeof item.durationMs === 'number' &&
      item.durationMs >= 3000 &&
      item.durationMs <= 300_000
        ? Math.round(item.durationMs)
        : defaultSlideDurationMs;

    return {
      index: idx,
      id,
      kind,
      label: typeof item.label === 'string' ? item.label.trim().slice(0, 120) : `Slide ${idx + 1}`,
      filename,
      width: 1920,
      height: 1080,
      sha256,
      byteLength,
      durationMs,
    };
  });

  return {
    recognitionPeriod,
    template: {
      id: tplId,
      name: tplName,
      version: tplVersion,
      layoutMode,
      canvas: { width: canvasWidth, height: canvasHeight },
    },
    defaultSlideDurationMs,
    slides,
  };
}
