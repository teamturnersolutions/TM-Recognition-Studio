import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import cardsManifestJson from '../public/templates/bjs-spotlight-cards/manifest.json';
import { PublisherAuthenticator } from '../services/publish-api/src/auth';
import { createPublishApiHandler } from '../services/publish-api/src/server';
import { InMemoryStorageAdapter } from '../services/publish-api/src/storageAdapter';
import {
  fetchAllDcPublicationStatuses,
  PublicationApiError,
  publishPreparedPackage,
} from '../src/publication/publicationApiClient';
import { preparePublicationPackage } from '../src/publication/publicationPackager';
import { validateTemplateManifest } from '../src/templates/templateLoader';
import type { NormalizedRecognitionData } from '../src/types/recognition';
import type { LoadedTemplatePackage } from '../src/types/template';

function createSyntheticPngBlob(seed: string): Blob {
  const payload = new TextEncoder().encode(seed);
  const bytes = new Uint8Array(33 + payload.byteLength);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  view.setUint32(16, 1920, false);
  view.setUint32(20, 1080, false);
  bytes[24] = 8;
  bytes[25] = 6;
  bytes.set(payload, 33);
  return new Blob([bytes], { type: 'image/png' });
}

const sampleNormalizedData: NormalizedRecognitionData = {
  recognitionPeriod: 'December 2026',
  includeWinnerSlide: true,
  nominees: [
    {
      slotIndex: 0,
      name: 'Neil Terhune',
      photo: null,
      location: 'DC 546',
      recognizedFor: 'Drive for Results',
      story: 'Took the time to sweep out dock plates',
    },
    {
      slotIndex: 1,
      name: 'Elena Rostova',
      photo: null,
      location: 'DC 546',
      recognizedFor: 'Teamwork',
      story: 'Trained two new associates.',
    },
  ],
  winner: {
    slotIndex: 0,
    name: 'Neil Terhune',
    photo: null,
    location: 'DC 546',
    storeDepartment: 'DC 546',
    category: 'Drive for Results',
    summary: 'Took the time to sweep out dock plates',
  },
};

const sampleTemplatePkg: LoadedTemplatePackage = {
  manifest: validateTemplateManifest(cardsManifestJson as unknown),
  basePath: '/templates/bjs-spotlight-cards/',
  backgrounds: { nominees: null, winner: null },
};

describe('Publication Packager & End-to-End API Client', () => {
  let server: Server | null = null;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('packages variable-count slides + winner slide and publishes atomically to selected DC', async () => {
    const storage = new InMemoryStorageAdapter();
    server = createServer(
      createPublishApiHandler({
        storage,
        allowedDcs: ['546', '582', '820'],
        allowedOrigins: ['*'],
        enablePublicLocalStorageRoute: true,
        authenticator: new PublisherAuthenticator(() => 'unit-test-pass'),
      }),
    );

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const apiBaseUrl = `http://127.0.0.1:${port}`;
    const storageBaseUrl = `${apiBaseUrl}/storage`;

    const prepared = await preparePublicationPackage(sampleNormalizedData, sampleTemplatePkg, '546', {
      attemptToken: 'test-attempt-1',
      renderBlobFn: async (_data, _pkg, spec) => createSyntheticPngBlob(`slide:${spec.id}`),
    });

    // 2 nominee cards + 1 winner card = 3 slides
    expect(prepared.slides).toHaveLength(3);
    expect(prepared.slides.map((s) => s.descriptor.filename)).toEqual([
      'slide-01.png',
      'slide-02.png',
      'slide-03.png',
    ]);

    // Wrong passcode must fail without updating DC 546 active pointer
    await expect(
      publishPreparedPackage(prepared, { passcode: 'wrong-pass', apiBaseUrl }),
    ).rejects.toThrow(PublicationApiError);

    let statuses = await fetchAllDcPublicationStatuses({
      allowedDcs: ['546', '582', '820'],
      storageBaseUrl,
      apiBaseUrl,
      publicOrigin: 'https://teamturnersolutions.com',
    });
    expect(statuses.every((s) => s.status === 'empty')).toBe(true);

    // Valid passcode publishes and finalizes DC 546
    const phases: string[] = [];
    const receipt = await publishPreparedPackage(prepared, {
      passcode: 'unit-test-pass',
      apiBaseUrl,
      onProgress: (p) => phases.push(p.phase),
    });

    expect(receipt.status).toBe('published');
    expect(receipt.dcId).toBe('546');
    expect(receipt.publicationId).toBe('pub-0001');
    expect(receipt.slideCount).toBe(3);
    expect(phases).toContain('initializing');
    expect(phases).toContain('uploading');
    expect(phases).toContain('finalizing');

    statuses = await fetchAllDcPublicationStatuses({
      allowedDcs: ['546', '582', '820'],
      storageBaseUrl,
      apiBaseUrl,
      publicOrigin: 'https://teamturnersolutions.com',
    });

    expect(statuses.find((s) => s.dcId === '546')?.status).toBe('active');
    expect(statuses.find((s) => s.dcId === '546')?.activePointer?.publicationId).toBe('pub-0001');
    expect(statuses.find((s) => s.dcId === '582')?.status).toBe('empty');
    expect(statuses.find((s) => s.dcId === '820')?.status).toBe('empty');
  });
});
