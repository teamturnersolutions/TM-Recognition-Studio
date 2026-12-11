import type { RenderedSlideSpec, TemplateLayoutMode } from './template';

export const CANONICAL_DC_IDS = ['546', '582', '820'] as const;
export type CanonicalDcId = (typeof CANONICAL_DC_IDS)[number];

export const ALLOWED_REFRESH_INTERVAL_HOURS = [1, 6, 12, 24] as const;
export type RefreshIntervalHours = (typeof ALLOWED_REFRESH_INTERVAL_HOURS)[number];

export const DEFAULT_REFRESH_INTERVAL_HOURS: RefreshIntervalHours = 6;
export const MIN_REFRESH_INTERVAL_MS = 60 * 60 * 1000; // 1 hour hard floor
export const DEFAULT_SLIDE_DURATION_MS = 15_000; // 15 seconds

export interface ActivePublicationPointer {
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

export interface PublicationSlideEntry {
  index: number;
  id: string;
  kind: RenderedSlideSpec['kind'];
  label: string;
  assetPath: string;
  width: number;
  height: number;
  sha256: string;
  byteLength: number;
  durationMs: number;
}

export interface PublicationTemplateMeta {
  id: string;
  name: string;
  version: string;
  layoutMode: TemplateLayoutMode;
  canvas: {
    width: number;
    height: number;
  };
}

export interface PublicationManifest {
  schemaVersion: '1.0';
  publicationId: string;
  dcId: string;
  publishedAt: string;
  recognitionPeriod?: string;
  template: PublicationTemplateMeta;
  rotation: {
    defaultSlideDurationMs: number;
  };
  slides: PublicationSlideEntry[];
}

export interface PreparedSlideUploadDescriptor {
  index: number;
  id: string;
  kind: RenderedSlideSpec['kind'];
  label: string;
  filename: string;
  width: number;
  height: number;
  sha256: string;
  byteLength: number;
  durationMs: number;
}

export interface InitPublicationRequest {
  dcId: string;
  recognitionPeriod?: string;
  template: PublicationTemplateMeta;
  defaultSlideDurationMs: number;
  slides: PreparedSlideUploadDescriptor[];
}

export interface InitPublicationResponse {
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

export interface FinalizePublicationRequest {
  expectedActiveGeneration: string;
}

export interface FinalizePublicationResponse {
  status: 'published';
  dcId: string;
  publicationId: string;
  publishedAt: string;
  recognitionPeriod?: string;
  slideCount: number;
  manifestPath: string;
  activePointer: ActivePublicationPointer;
}

export interface DcPublicationStatusRecord {
  dcId: string;
  label: string;
  signageUrl: string;
  status: 'active' | 'empty' | 'error';
  activePointer: ActivePublicationPointer | null;
  errorMessage?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const SAFE_OBJECT_PATH_RE = /^dc-\d{3,4}\/[a-zA-Z0-9._/-]+$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export function isSafeStorageObjectPath(pathValue: unknown): pathValue is string {
  if (typeof pathValue !== 'string') {
    return false;
  }
  if (pathValue.includes('..') || pathValue.startsWith('/') || pathValue.includes('\\')) {
    return false;
  }
  return SAFE_OBJECT_PATH_RE.test(pathValue);
}

export function isValidActivePointer(raw: unknown, expectedDcId?: string): raw is ActivePublicationPointer {
  if (!isRecord(raw)) {
    return false;
  }
  if (raw.schemaVersion !== '1.0') {
    return false;
  }
  if (typeof raw.dcId !== 'string' || !/^\d{3,4}$/.test(raw.dcId)) {
    return false;
  }
  if (expectedDcId && raw.dcId !== expectedDcId) {
    return false;
  }
  if (typeof raw.publicationId !== 'string' || !/^pub-\d{3,8}$/.test(raw.publicationId)) {
    return false;
  }
  if (typeof raw.publishedAt !== 'string' || Number.isNaN(Date.parse(raw.publishedAt))) {
    return false;
  }
  if (typeof raw.templateId !== 'string' || !raw.templateId.trim()) {
    return false;
  }
  if (typeof raw.templateName !== 'string' || !raw.templateName.trim()) {
    return false;
  }
  if (typeof raw.templateVersion !== 'string' || !raw.templateVersion.trim()) {
    return false;
  }
  if (
    typeof raw.slideCount !== 'number' ||
    !Number.isInteger(raw.slideCount) ||
    raw.slideCount < 1 ||
    raw.slideCount > 50
  ) {
    return false;
  }
  if (
    !isSafeStorageObjectPath(raw.manifestPath) ||
    !raw.manifestPath.startsWith(`dc-${raw.dcId}/publications/${raw.publicationId}/`)
  ) {
    return false;
  }
  return true;
}

export function isValidPublicationManifest(
  raw: unknown,
  expectedDcId?: string,
  expectedPublicationId?: string,
): raw is PublicationManifest {
  if (!isRecord(raw)) {
    return false;
  }
  if (raw.schemaVersion !== '1.0') {
    return false;
  }
  if (typeof raw.dcId !== 'string' || !/^\d{3,4}$/.test(raw.dcId)) {
    return false;
  }
  if (expectedDcId && raw.dcId !== expectedDcId) {
    return false;
  }
  if (typeof raw.publicationId !== 'string' || !/^pub-\d{3,8}$/.test(raw.publicationId)) {
    return false;
  }
  if (expectedPublicationId && raw.publicationId !== expectedPublicationId) {
    return false;
  }
  if (typeof raw.publishedAt !== 'string' || Number.isNaN(Date.parse(raw.publishedAt))) {
    return false;
  }
  if (!isRecord(raw.template) || typeof raw.template.id !== 'string' || !raw.template.id.trim()) {
    return false;
  }
  if (
    !isRecord(raw.rotation) ||
    typeof raw.rotation.defaultSlideDurationMs !== 'number' ||
    raw.rotation.defaultSlideDurationMs < 1000
  ) {
    return false;
  }
  if (!Array.isArray(raw.slides) || raw.slides.length < 1 || raw.slides.length > 50) {
    return false;
  }

  for (let i = 0; i < raw.slides.length; i++) {
    const slide = raw.slides[i];
    if (!isRecord(slide)) {
      return false;
    }
    if (slide.index !== i) {
      return false;
    }
    if (typeof slide.id !== 'string' || !slide.id.trim()) {
      return false;
    }
    if (typeof slide.label !== 'string') {
      return false;
    }
    if (
      !isSafeStorageObjectPath(slide.assetPath) ||
      !slide.assetPath.startsWith(`dc-${raw.dcId}/publications/${raw.publicationId}/slides/`)
    ) {
      return false;
    }
    if (
      typeof slide.width !== 'number' ||
      typeof slide.height !== 'number' ||
      slide.width <= 0 ||
      slide.height <= 0
    ) {
      return false;
    }
    if (typeof slide.sha256 !== 'string' || !SHA256_HEX_RE.test(slide.sha256)) {
      return false;
    }
    if (typeof slide.byteLength !== 'number' || slide.byteLength <= 0) {
      return false;
    }
    if (typeof slide.durationMs !== 'number' || slide.durationMs < 1000) {
      return false;
    }
  }

  return true;
}
