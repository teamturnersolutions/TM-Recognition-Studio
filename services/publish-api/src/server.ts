import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AuthError, PublisherAuthenticator } from './auth.ts';
import {
  ConflictHttpError,
  NotFoundHttpError,
  PublicationService,
} from './publicationService.ts';
import {
  GcsRestStorageAdapter,
  LocalFileStorageAdapter,
  type PublicationStorageAdapter,
} from './storageAdapter.ts';
import { MAX_SLIDE_BYTES, ValidationHttpError } from './validation.ts';

const MAX_JSON_BODY_BYTES = 256 * 1024; // 256 KB

function parseAllowedDcs(raw?: string): string[] {
  const parts = (raw ?? '546,582,820')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d{3,4}$/.test(s));
  return parts.length > 0 ? Array.from(new Set(parts)) : ['546', '582', '820'];
}

function parseAllowedOrigins(raw?: string): string[] {
  return (raw ?? 'https://teamturnersolutions.com,http://localhost:5173,http://localhost:8080')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function readRequestBytes(req: IncomingMessage, maxBytes: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.byteLength;
    if (total > maxBytes) {
      const err = new ValidationHttpError(`Request payload exceeds ${maxBytes} bytes limit.`);
      throw err;
    }
    chunks.push(buf);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown, extraHeaders?: Record<string, string>): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(payload);
}

export interface PublishApiServerOptions {
  storage: PublicationStorageAdapter;
  allowedDcs: readonly string[];
  allowedOrigins: readonly string[];
  enablePublicLocalStorageRoute: boolean;
  authenticator?: PublisherAuthenticator;
}

export function createPublishApiHandler(options: PublishApiServerOptions) {
  const service = new PublicationService(options.storage, options.allowedDcs);
  const auth = options.authenticator ?? new PublisherAuthenticator();

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const origin = req.headers.origin;
    const allowOrigin =
      origin && (options.allowedOrigins.includes('*') || options.allowedOrigins.includes(origin))
        ? origin
        : options.allowedOrigins[0] ?? '';

    if (allowOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowOrigin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, Idempotency-Key, If-None-Match',
    );
    res.setHeader('Access-Control-Expose-Headers', 'ETag, Cache-Control, Retry-After');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;
    const clientIp =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ??
      req.socket.remoteAddress ??
      'unknown';

    try {
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/healthz') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : 'ok\n');
        return;
      }

      // Local development storage mirror: serves public read-only objects identically to GCS
      if (
        options.enablePublicLocalStorageRoute &&
        (req.method === 'GET' || req.method === 'HEAD') &&
        pathname.startsWith('/storage/')
      ) {
        const objectPath = decodeURIComponent(pathname.slice('/storage/'.length));
        if (objectPath.includes('/_meta/') || !/^dc-\d{3,4}\//.test(objectPath)) {
          sendJson(res, 404, { error: 'Object not found.' });
          return;
        }
        const ifNoneMatch =
          typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : undefined;
        const found = await options.storage.getObject(objectPath, ifNoneMatch);
        if (!found) {
          sendJson(res, 404, { error: 'Object not found.' });
          return;
        }
        if ('notModified' in found) {
          res.writeHead(304, {
            ETag: found.etag,
            'Cache-Control': found.cacheControl,
            'X-Content-Type-Options': 'nosniff',
          });
          res.end();
          return;
        }
        res.writeHead(200, {
          'Content-Type': found.contentType,
          'Content-Length': String(found.size),
          ETag: found.etag,
          'Cache-Control': found.cacheControl,
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(req.method === 'HEAD' ? undefined : Buffer.from(found.data));
        return;
      }

      // POST /v1/auth/verify
      if (req.method === 'POST' && pathname === '/v1/auth/verify') {
        auth.verifyAuthorizationHeader(req.headers.authorization, clientIp);
        sendJson(res, 200, { authenticated: true });
        return;
      }

      // POST /v1/dcs/:dcId/publications/init
      const initMatch = /^\/v1\/dcs\/([^/]+)\/publications\/init$/.exec(pathname);
      if (req.method === 'POST' && initMatch) {
        auth.verifyAuthorizationHeader(req.headers.authorization, clientIp);
        const bodyBytes = await readRequestBytes(req, MAX_JSON_BODY_BYTES);
        const rawJson = JSON.parse(new TextDecoder().decode(bodyBytes)) as unknown;
        const idemKey =
          typeof req.headers['idempotency-key'] === 'string'
            ? req.headers['idempotency-key']
            : undefined;
        const result = await service.initPublication(initMatch[1] ?? '', rawJson, idemKey);
        sendJson(res, 200, result);
        return;
      }

      // PUT /v1/dcs/:dcId/publications/:pubId/slides/:filename
      const slideMatch = /^\/v1\/dcs\/([^/]+)\/publications\/([^/]+)\/slides\/([^/]+)$/.exec(
        pathname,
      );
      if (req.method === 'PUT' && slideMatch) {
        auth.verifyAuthorizationHeader(req.headers.authorization, clientIp);
        const pngBytes = await readRequestBytes(req, MAX_SLIDE_BYTES + 1024);
        const result = await service.uploadSlide(
          slideMatch[1] ?? '',
          slideMatch[2] ?? '',
          slideMatch[3] ?? '',
          pngBytes,
        );
        sendJson(res, 200, result);
        return;
      }

      // POST /v1/dcs/:dcId/publications/:pubId/finalize
      const finalizeMatch = /^\/v1\/dcs\/([^/]+)\/publications\/([^/]+)\/finalize$/.exec(pathname);
      if (req.method === 'POST' && finalizeMatch) {
        auth.verifyAuthorizationHeader(req.headers.authorization, clientIp);
        const bodyBytes = await readRequestBytes(req, MAX_JSON_BODY_BYTES);
        const parsed =
          bodyBytes.byteLength > 0
            ? (JSON.parse(new TextDecoder().decode(bodyBytes)) as {
                expectedActiveGeneration?: string;
              })
            : {};
        const result = await service.finalizePublication(
          finalizeMatch[1] ?? '',
          finalizeMatch[2] ?? '',
          parsed.expectedActiveGeneration,
        );
        sendJson(res, 200, result);
        return;
      }

      // GET /v1/dcs/:dcId/history
      const historyMatch = /^\/v1\/dcs\/([^/]+)\/history$/.exec(pathname);
      if (req.method === 'GET' && historyMatch) {
        auth.verifyAuthorizationHeader(req.headers.authorization, clientIp);
        const history = await service.listHistory(historyMatch[1] ?? '');
        sendJson(res, 200, { dcId: historyMatch[1], publications: history });
        return;
      }

      // GET /v1/dcs/:dcId/status (publicly readable operational summary, mirrors active.json)
      const statusMatch = /^\/v1\/dcs\/([^/]+)\/status$/.exec(pathname);
      if (req.method === 'GET' && statusMatch) {
        const activePointer = await service.getActivePointer(statusMatch[1] ?? '');
        sendJson(res, 200, { dcId: statusMatch[1], activePointer });
        return;
      }

      sendJson(res, 404, { error: 'Endpoint not found.' });
    } catch (error) {
      if (error instanceof SyntaxError) {
        sendJson(res, 400, { error: 'Malformed JSON request body.' });
        return;
      }
      if (error instanceof AuthError) {
        const headers: Record<string, string> = {};
        if (error.retryAfterSeconds) {
          headers['Retry-After'] = String(error.retryAfterSeconds);
        }
        sendJson(res, error.statusCode, { error: error.message }, headers);
        return;
      }
      if (
        error instanceof ValidationHttpError ||
        error instanceof ConflictHttpError ||
        error instanceof NotFoundHttpError
      ) {
        sendJson(res, error.statusCode, { error: error.message });
        return;
      }
      console.error('Unhandled publish-api error:', error);
      sendJson(res, 500, { error: 'Internal publication server error.' });
    }
  };
}

// Entrypoint when executed directly
const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(resolve(process.argv[1]!)).href;

if (isDirectRun) {
  const port = Number(process.env.PORT ?? 8787);
  const backendMode = (process.env.STORAGE_BACKEND ?? 'local').trim().toLowerCase();
  const allowedDcs = parseAllowedDcs(process.env.ALLOWED_DCS);
  const allowedOrigins = parseAllowedOrigins(
    process.env.ALLOWED_ORIGINS ?? process.env.CORS_ALLOWED_ORIGINS,
  );
  const gcsBucket = (process.env.GCS_BUCKET ?? process.env.GCS_BUCKET_NAME ?? '').trim();

  const storage: PublicationStorageAdapter =
    backendMode === 'gcs'
      ? new GcsRestStorageAdapter(gcsBucket)
      : new LocalFileStorageAdapter(
          process.env.LOCAL_STORAGE_DIR ?? resolve(process.cwd(), '.local-gcs'),
        );

  const server = createServer(
    createPublishApiHandler({
      storage,
      allowedDcs,
      allowedOrigins,
      enablePublicLocalStorageRoute: backendMode !== 'gcs',
    }),
  );

  server.listen(port, '0.0.0.0', () => {
    console.log(
      `[tm-publish-api] listening on 0.0.0.0:${port} (backend=${backendMode}, dcs=${allowedDcs.join(',')})`,
    );
  });
}
