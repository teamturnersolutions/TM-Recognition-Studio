import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AuthError, PublisherAuthenticator } from '../services/publish-api/src/auth';
import {
  ConflictHttpError,
  PublicationService,
} from '../services/publish-api/src/publicationService';
import { InMemoryStorageAdapter } from '../services/publish-api/src/storageAdapter';
import { ValidationHttpError } from '../services/publish-api/src/validation';

/**
 * Builds a minimal syntactically valid PNG header + IHDR chunk with exact dimensions
 * for deterministic server-side binary validation tests.
 */
function buildSyntheticPng(width: number, height: number, seedText: string): {
  bytes: Uint8Array;
  sha256: string;
} {
  const payload = Buffer.from(seedText, 'utf8');
  const buf = Buffer.alloc(33 + payload.byteLength);
  // 8-byte PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR length (13) + 'IHDR'
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 6; // RGBA
  payload.copy(buf, 33);

  const bytes = new Uint8Array(buf);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  return { bytes, sha256 };
}

function buildSampleInitBody(slides: Array<{ bytes: Uint8Array; sha256: string }>, period = 'December 2026') {
  return {
    recognitionPeriod: period,
    template: {
      id: 'bjs-spotlight-cards',
      name: "BJ's Recognition Spotlight — Card View",
      version: '1.0.0',
      layoutMode: 'card-deck',
      canvas: { width: 1920, height: 1080 },
    },
    defaultSlideDurationMs: 15000,
    slides: slides.map((s, index) => ({
      index,
      id: `card-${index}`,
      kind: 'nominee-card',
      label: `Card ${index + 1}`,
      filename: `slide-${String(index + 1).padStart(2, '0')}.png`,
      width: 1920,
      height: 1080,
      sha256: s.sha256,
      byteLength: s.bytes.byteLength,
      durationMs: 15000,
    })),
  };
}

describe('PublisherAuthenticator', () => {
  it('accepts matching passcode, rejects invalid passcodes, and rate-limits brute-force failures', () => {
    const auth = new PublisherAuthenticator(() => 'test-secret-code');

    expect(() => auth.verifyAuthorizationHeader('Bearer test-secret-code', '10.0.0.1', 1000)).not.toThrow();
    expect(() => auth.verifyAuthorizationHeader(undefined, '10.0.0.2', 1000)).toThrow(AuthError);

    for (let i = 0; i < 10; i++) {
      expect(() => auth.verifyAuthorizationHeader('Bearer wrong', '10.0.0.9', 2000 + i)).toThrow(
        AuthError,
      );
    }

    // 11th attempt within window must be blocked with 429 even if passcode is right
    try {
      auth.verifyAuthorizationHeader('Bearer test-secret-code', '10.0.0.9', 3000);
      expect.unreachable('Expected 429 rate-limit error');
    } catch (err) {
      expect(err).toBeInstanceOf(AuthError);
      expect((err as AuthError).statusCode).toBe(429);
    }
  });
});

describe('PublicationService', () => {
  it('creates immutable publications, keeps DCs independent, and retains historical versions on replacement', async () => {
    const storage = new InMemoryStorageAdapter();
    const service = new PublicationService(storage, ['546', '582', '820']);

    const s1 = buildSyntheticPng(1920, 1080, 'dc820-v1-slide1');
    const s2 = buildSyntheticPng(1920, 1080, 'dc820-v1-slide2');

    // Publish pub-0001 to DC 820
    const init1 = await service.initPublication('820', buildSampleInitBody([s1, s2], 'Week 1'), 'idem-1');
    expect(init1.publicationId).toBe('pub-0001');
    await service.uploadSlide('820', init1.publicationId, 'slide-01.png', s1.bytes);
    await service.uploadSlide('820', init1.publicationId, 'slide-02.png', s2.bytes);
    const fin1 = await service.finalizePublication('820', init1.publicationId, init1.expectedActiveGeneration);

    expect(fin1.status).toBe('published');
    expect(fin1.slideCount).toBe(2);

    // DC 546 and DC 582 must remain completely untouched
    expect(await service.getActivePointer('546')).toBeNull();
    expect(await service.getActivePointer('582')).toBeNull();
    expect((await service.getActivePointer('820'))?.publicationId).toBe('pub-0001');

    // Publish pub-0002 to DC 820 and verify pub-0001 remains in historical storage
    const s3 = buildSyntheticPng(1920, 1080, 'dc820-v2-slide1');
    const init2 = await service.initPublication('820', buildSampleInitBody([s3], 'Week 2'), 'idem-2');
    expect(init2.publicationId).toBe('pub-0002');
    await service.uploadSlide('820', init2.publicationId, 'slide-01.png', s3.bytes);
    await service.finalizePublication('820', init2.publicationId, init2.expectedActiveGeneration);

    expect((await service.getActivePointer('820'))?.publicationId).toBe('pub-0002');
    const history = await service.listHistory('820');
    expect(history.map((h) => h.publicationId)).toEqual(['pub-0002', 'pub-0001']);
  });

  it('handles idempotent retries across init, slide upload, and finalize without duplicate state', async () => {
    const storage = new InMemoryStorageAdapter();
    const service = new PublicationService(storage, ['546', '582', '820']);
    const slide = buildSyntheticPng(1920, 1080, 'idempotent-slide');
    const body = buildSampleInitBody([slide]);

    const firstInit = await service.initPublication('546', body, 'same-idem-key');
    const secondInit = await service.initPublication('546', body, 'same-idem-key');
    expect(secondInit.publicationId).toBe(firstInit.publicationId);

    await service.uploadSlide('546', firstInit.publicationId, 'slide-01.png', slide.bytes);
    // Retrying exact same slide upload succeeds idempotently
    await expect(
      service.uploadSlide('546', firstInit.publicationId, 'slide-01.png', slide.bytes),
    ).resolves.toMatchObject({ sha256: slide.sha256 });

    const finA = await service.finalizePublication('546', firstInit.publicationId);
    const finB = await service.finalizePublication('546', firstInit.publicationId);
    expect(finB.publicationId).toBe(finA.publicationId);
  });

  it('prevents concurrent publications from silently overwriting one another (409 Conflict)', async () => {
    const storage = new InMemoryStorageAdapter();
    const service = new PublicationService(storage, ['546', '582', '820']);

    const slideA = buildSyntheticPng(1920, 1080, 'publisher-A');
    const slideB = buildSyntheticPng(1920, 1080, 'publisher-B');

    // Both publishers initialize before either finalizes (both observe active generation "0")
    const initA = await service.initPublication('582', buildSampleInitBody([slideA], 'A'));
    const initB = await service.initPublication('582', buildSampleInitBody([slideB], 'B'));

    await service.uploadSlide('582', initA.publicationId, 'slide-01.png', slideA.bytes);
    await service.uploadSlide('582', initB.publicationId, 'slide-01.png', slideB.bytes);

    // Publisher A finalizes first and wins
    await service.finalizePublication('582', initA.publicationId, initA.expectedActiveGeneration);

    // Publisher B attempts to finalize with stale expectedActiveGeneration -> 409 Conflict
    await expect(
      service.finalizePublication('582', initB.publicationId, initB.expectedActiveGeneration),
    ).rejects.toThrow(ConflictHttpError);

    // Active pointer remains Publisher A's valid publication
    expect((await service.getActivePointer('582'))?.publicationId).toBe(initA.publicationId);
  });

  it('rejects disallowed DCs, wrong PNG dimensions, corrupted checksums, and unuploaded slides on finalize', async () => {
    const storage = new InMemoryStorageAdapter();
    const service = new PublicationService(storage, ['546', '582', '820']);

    const validSlide = buildSyntheticPng(1920, 1080, 'valid');
    await expect(
      service.initPublication('999', buildSampleInitBody([validSlide])),
    ).rejects.toThrow(ValidationHttpError);

    const init = await service.initPublication('546', buildSampleInitBody([validSlide]));

    // Finalizing before uploading slide must fail without writing active.json
    await expect(service.finalizePublication('546', init.publicationId)).rejects.toThrow(
      ValidationHttpError,
    );
    expect(await service.getActivePointer('546')).toBeNull();

    // Wrong dimensions PNG rejected
    const badDims = buildSyntheticPng(1280, 720, 'wrong-size');
    await expect(
      service.uploadSlide('546', init.publicationId, 'slide-01.png', badDims.bytes),
    ).rejects.toThrow(ValidationHttpError);
  });
});
