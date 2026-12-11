import { appConfig } from '../config/appConfig';
import { buildSlideList } from '../engine/slideRenderer';
import { renderSlidePngBlob } from '../export/pngExporter';
import type {
  InitPublicationRequest,
  PreparedSlideUploadDescriptor,
} from '../types/publication';
import type { NormalizedRecognitionData } from '../types/recognition';
import type { LoadedTemplatePackage } from '../types/template';

export interface PreparedSlideAsset {
  descriptor: PreparedSlideUploadDescriptor;
  bytes: Uint8Array;
}

export interface PreparedPublicationPackage {
  dcId: string;
  idempotencyKey: string;
  initRequest: InitPublicationRequest;
  slides: PreparedSlideAsset[];
}

// Pure JS SHA-256 fallback for environments where Web Crypto subtle is unavailable (e.g., plain HTTP LAN or jsdom)
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256Fallback(data: Uint8Array): string {
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLen = data.byteLength * 8;
  const paddedLen = Math.ceil((data.byteLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.byteLength] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const buf = await crypto.subtle.digest('SHA-256', copy);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha256Fallback(bytes);
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== 'undefined') {
    return new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = reader.result;
        if (res && typeof (res as ArrayBuffer).byteLength === 'number') {
          resolve(new Uint8Array(res as ArrayBuffer));
        } else {
          reject(new Error('Failed to read rendered slide Blob as ArrayBuffer.'));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error('FileReader error reading slide Blob.'));
      reader.readAsArrayBuffer(blob);
    });
  }
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

export async function preparePublicationPackage(
  data: NormalizedRecognitionData,
  pkg: LoadedTemplatePackage,
  dcId: string,
  options?: {
    defaultSlideDurationMs?: number;
    attemptToken?: string;
    onSlideRendered?: (completed: number, total: number) => void;
    renderBlobFn?: typeof renderSlidePngBlob;
  },
): Promise<PreparedPublicationPackage> {
  const cleanDc = dcId.trim();
  if (!/^\d{3,4}$/.test(cleanDc)) {
    throw new Error(`Invalid destination DC "${dcId}".`);
  }

  const slideSpecs = buildSlideList(data, pkg.manifest);
  if (slideSpecs.length === 0) {
    throw new Error('No slides available to publish.');
  }

  const defaultSlideDurationMs =
    options?.defaultSlideDurationMs ?? appConfig.defaultSlideDurationMs;
  const renderFn = options?.renderBlobFn ?? renderSlidePngBlob;

  const slides: PreparedSlideAsset[] = [];

  for (let i = 0; i < slideSpecs.length; i++) {
    const spec = slideSpecs[i]!;
    const blob = await renderFn(data, pkg, spec);
    const bytes = await readBlobBytes(blob);
    if (bytes.byteLength < 33) {
      throw new Error(`Rendered slide "${spec.shortLabel}" produced invalid empty image data.`);
    }
    const sha256 = await computeSha256Hex(bytes);
    const filename = `slide-${String(i + 1).padStart(2, '0')}.png`;

    slides.push({
      descriptor: {
        index: i,
        id: spec.id,
        kind: spec.kind,
        label: spec.shortLabel,
        filename,
        width: pkg.manifest.canvas.width,
        height: pkg.manifest.canvas.height,
        sha256,
        byteLength: bytes.byteLength,
        durationMs: defaultSlideDurationMs,
      },
      bytes,
    });

    options?.onSlideRendered?.(i + 1, slideSpecs.length);
  }

  const keySeed = [
    cleanDc,
    pkg.manifest.id,
    pkg.manifest.version,
    data.recognitionPeriod ?? '',
    slides.map((s) => s.descriptor.sha256).join(':'),
    options?.attemptToken ?? 'default',
  ].join('|');
  const idempotencyKey = await computeSha256Hex(new TextEncoder().encode(keySeed));

  const initRequest: InitPublicationRequest = {
    dcId: cleanDc,
    ...(data.recognitionPeriod ? { recognitionPeriod: data.recognitionPeriod } : {}),
    template: {
      id: pkg.manifest.id,
      name: pkg.manifest.name,
      version: pkg.manifest.version,
      layoutMode: pkg.manifest.layoutMode ?? 'grid',
      canvas: {
        width: pkg.manifest.canvas.width,
        height: pkg.manifest.canvas.height,
      },
    },
    defaultSlideDurationMs,
    slides: slides.map((s) => s.descriptor),
  };

  return {
    dcId: cleanDc,
    idempotencyKey,
    initRequest,
    slides,
  };
}
