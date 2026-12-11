import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkAndLoadDcPublication } from '../src/signage/publicationFetcher';
import { resetSignageFallbackMemoryCacheForTests } from '../src/signage/signageCache';
import { useSlideRotation } from '../src/signage/useSlideRotation';
import type { ActivePublicationPointer, PublicationManifest } from '../src/types/publication';

const VALID_SHA = 'a'.repeat(64);

function makePointer(dcId: string, pubId: string, slideCount = 2): ActivePublicationPointer {
  return {
    schemaVersion: '1.0',
    dcId,
    publicationId: pubId,
    publishedAt: '2026-12-11T00:00:00.000Z',
    recognitionPeriod: 'December 2026',
    templateId: 'bjs-spotlight-cards',
    templateName: "BJ's Recognition Spotlight — Card View",
    templateVersion: '1.0.0',
    slideCount,
    manifestPath: `dc-${dcId}/publications/${pubId}/manifest.json`,
  };
}

function makeManifest(dcId: string, pubId: string, labels: string[], durationMs = 5000): PublicationManifest {
  return {
    schemaVersion: '1.0',
    publicationId: pubId,
    dcId,
    publishedAt: '2026-12-11T00:00:00.000Z',
    recognitionPeriod: 'December 2026',
    template: {
      id: 'bjs-spotlight-cards',
      name: "BJ's Recognition Spotlight — Card View",
      version: '1.0.0',
      layoutMode: 'card-deck',
      canvas: { width: 1920, height: 1080 },
    },
    rotation: { defaultSlideDurationMs: durationMs },
    slides: labels.map((label, index) => ({
      index,
      id: `card-${index}`,
      kind: 'nominee-card',
      label,
      assetPath: `dc-${dcId}/publications/${pubId}/slides/slide-0${index + 1}.png`,
      width: 1920,
      height: 1080,
      sha256: VALID_SHA,
      byteLength: 128,
      durationMs,
    })),
  };
}

function makeSlideBlob(content: string): Blob {
  const padded = content.padEnd(64, '_');
  return new Blob([padded], { type: 'image/png' });
}

describe('Signage Publication Fetcher & Offline Cache Recovery', () => {
  beforeEach(() => {
    resetSignageFallbackMemoryCacheForTests();
    let urlCounter = 0;
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => `blob:signage-test-${++urlCounter}`),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns empty state when DC has no active.json (404)', async () => {
    const mockFetch = vi.fn(async () => new Response('Not found', { status: 404 }));
    const res = await checkAndLoadDcPublication('546', null, {
      storageBaseUrl: 'https://storage.example.com/bucket',
      fetchImpl: mockFetch as unknown as typeof fetch,
      validateImageBlob: async () => {},
    });
    expect(res.kind).toBe('empty');
  });

  it('loads publication, skips re-downloading on 304 ETag match, retains current on bad update, and recovers offline from cache', async () => {
    const pointer1 = makePointer('820', 'pub-0001', 2);
    const manifest1 = makeManifest('820', 'pub-0001', ['Card A', 'Card B']);

    let slideDownloads = 0;
    const fetchV1 = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/dc-820/active.json')) {
        const inm = (init?.headers as Record<string, string> | undefined)?.['If-None-Match'];
        if (inm === '"etag-v1"') {
          return new Response(null, { status: 304, headers: { ETag: '"etag-v1"' } });
        }
        return new Response(JSON.stringify(pointer1), {
          status: 200,
          headers: { 'Content-Type': 'application/json', ETag: '"etag-v1"' },
        });
      }
      if (url.endsWith('/manifest.json')) {
        return new Response(JSON.stringify(manifest1), { status: 200 });
      }
      if (url.includes('/slides/')) {
        slideDownloads += 1;
        return new Response(makeSlideBlob(url), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    });

    // 1. Initial load fetches manifest + 2 slides and caches them
    const first = await checkAndLoadDcPublication('820', null, {
      storageBaseUrl: 'https://storage.example.com/bucket',
      fetchImpl: fetchV1 as unknown as typeof fetch,
      validateImageBlob: async () => {},
    });
    expect(first.kind).toBe('updated');
    if (first.kind !== 'updated') {
      throw new Error('Expected updated');
    }
    expect(first.bundle.slides.map((s) => s.label)).toEqual(['Card A', 'Card B']);
    expect(slideDownloads).toBe(2);

    // 2. Periodic check with matching ETag returns unchanged with ZERO slide downloads
    const second = await checkAndLoadDcPublication('820', first.bundle, {
      storageBaseUrl: 'https://storage.example.com/bucket',
      fetchImpl: fetchV1 as unknown as typeof fetch,
      validateImageBlob: async () => {},
    });
    expect(second.kind).toBe('unchanged');
    expect(slideDownloads).toBe(2);

    // 3. Corrupt / failed update while active presentation is playing keeps current presentation
    const failingFetch = vi.fn(async () => {
      throw new Error('Network unreachable');
    });
    const duringOutage = await checkAndLoadDcPublication('820', first.bundle, {
      storageBaseUrl: 'https://storage.example.com/bucket',
      fetchImpl: failingFetch as unknown as typeof fetch,
      validateImageBlob: async () => {},
    });
    expect(duringOutage.kind).toBe('error-keep-current');

    // 4. Cold reboot while completely offline recovers the last valid publication from signageCache
    const coldOfflineBoot = await checkAndLoadDcPublication('820', null, {
      storageBaseUrl: 'https://storage.example.com/bucket',
      fetchImpl: failingFetch as unknown as typeof fetch,
      validateImageBlob: async () => {},
    });
    expect(coldOfflineBoot.kind).toBe('recovered-from-cache');
    if (coldOfflineBoot.kind === 'recovered-from-cache') {
      expect(coldOfflineBoot.bundle.publicationId).toBe('pub-0001');
      expect(coldOfflineBoot.bundle.slides).toHaveLength(2);
    }
  });
});

describe('useSlideRotation continuous looping & slide-boundary replacement', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('URL', {
      ...URL,
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('rotates sequentially, loops back to slide 0, and swaps new publications only at a slide boundary', () => {
    const bundleV1 = {
      dcId: '546',
      publicationId: 'pub-0001',
      pointer: makePointer('546', 'pub-0001', 2),
      manifest: makeManifest('546', 'pub-0001', ['V1 Slide 1', 'V1 Slide 2'], 5000),
      slides: [
        { index: 0, id: 's0', label: 'V1 Slide 1', objectUrl: 'blob:v1-1', durationMs: 5000 },
        { index: 1, id: 's1', label: 'V1 Slide 2', objectUrl: 'blob:v1-2', durationMs: 5000 },
      ],
    };

    const bundleV2 = {
      dcId: '546',
      publicationId: 'pub-0002',
      pointer: makePointer('546', 'pub-0002', 2),
      manifest: makeManifest('546', 'pub-0002', ['V2 Slide 1', 'V2 Slide 2'], 5000),
      slides: [
        { index: 0, id: 'n0', label: 'V2 Slide 1', objectUrl: 'blob:v2-1', durationMs: 5000 },
        { index: 1, id: 'n1', label: 'V2 Slide 2', objectUrl: 'blob:v2-2', durationMs: 5000 },
      ],
    };

    const { result, rerender } = renderHook(
      ({ bundle }) => useSlideRotation(bundle, 5000),
      { initialProps: { bundle: bundleV1 } },
    );

    expect(result.current.currentSlide?.label).toBe('V1 Slide 1');

    // Advance 5s -> V1 Slide 2
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.currentSlide?.label).toBe('V1 Slide 2');

    // Advance 5s -> loops back to V1 Slide 1
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.currentSlide?.label).toBe('V1 Slide 1');

    // Mid-slide (after 2s), a new publication bundle arrives in the background
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    rerender({ bundle: bundleV2 });

    // Must NOT interrupt V1 Slide 1 mid-display!
    expect(result.current.activeBundle?.publicationId).toBe('pub-0001');
    expect(result.current.currentSlide?.label).toBe('V1 Slide 1');

    // Finish remaining 3s of the current slide tick -> promotes V2 cleanly at slide boundary!
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(result.current.activeBundle?.publicationId).toBe('pub-0002');
    expect(result.current.currentSlide?.label).toBe('V2 Slide 1');
  });
});
