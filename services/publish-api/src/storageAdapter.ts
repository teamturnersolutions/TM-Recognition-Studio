import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

export interface StoredObjectMeta {
  generation: string;
  etag: string;
  size: number;
  contentType: string;
  cacheControl: string;
  updatedAt: string;
}

export interface StoredObjectResult extends StoredObjectMeta {
  data: Uint8Array;
}

export interface NotModifiedResult {
  notModified: true;
  generation: string;
  etag: string;
  cacheControl: string;
}

export interface PutObjectOptions {
  contentType: string;
  cacheControl: string;
  ifGenerationMatch?: string;
}

export class PreconditionFailedError extends Error {
  readonly statusCode = 412;

  constructor(objectPath: string, expectedGen: string, actualGen: string) {
    super(
      `Storage precondition failed on "${objectPath}" (expected generation ${expectedGen}, actual ${actualGen}).`,
    );
    this.name = 'PreconditionFailedError';
  }
}

export interface PublicationStorageAdapter {
  headObject(objectPath: string): Promise<StoredObjectMeta | null>;
  getObject(
    objectPath: string,
    ifNoneMatch?: string,
  ): Promise<StoredObjectResult | NotModifiedResult | null>;
  putObject(
    objectPath: string,
    data: Uint8Array,
    options: PutObjectOptions,
  ): Promise<StoredObjectMeta>;
  listObjects(prefix: string): Promise<string[]>;
}

function assertSafeRelativePath(objectPath: string): string {
  const cleaned = objectPath.trim();
  if (
    !cleaned ||
    cleaned.startsWith('/') ||
    cleaned.includes('..') ||
    cleaned.includes('\\') ||
    !/^[a-zA-Z0-9._/-]+$/.test(cleaned)
  ) {
    throw new Error(`Unsafe storage object path rejected: "${objectPath}"`);
  }
  return cleaned;
}

function computeEtag(data: Uint8Array, generation: string): string {
  const digest = createHash('sha256').update(data).update(`:${generation}`).digest('hex').slice(0, 24);
  return `"${digest}"`;
}

export class InMemoryStorageAdapter implements PublicationStorageAdapter {
  private seq = 1000;
  private readonly store = new Map<string, StoredObjectResult>();

  async headObject(objectPath: string): Promise<StoredObjectMeta | null> {
    const clean = assertSafeRelativePath(objectPath);
    const entry = this.store.get(clean);
    if (!entry) {
      return null;
    }
    const { data: _d, ...meta } = entry;
    return { ...meta };
  }

  async getObject(
    objectPath: string,
    ifNoneMatch?: string,
  ): Promise<StoredObjectResult | NotModifiedResult | null> {
    const clean = assertSafeRelativePath(objectPath);
    const entry = this.store.get(clean);
    if (!entry) {
      return null;
    }
    if (ifNoneMatch && ifNoneMatch.trim() === entry.etag) {
      return {
        notModified: true,
        generation: entry.generation,
        etag: entry.etag,
        cacheControl: entry.cacheControl,
      };
    }
    return {
      ...entry,
      data: new Uint8Array(entry.data),
    };
  }

  async putObject(
    objectPath: string,
    data: Uint8Array,
    options: PutObjectOptions,
  ): Promise<StoredObjectMeta> {
    const clean = assertSafeRelativePath(objectPath);
    const existing = this.store.get(clean);
    const currentGen = existing ? existing.generation : '0';

    if (options.ifGenerationMatch !== undefined && options.ifGenerationMatch !== currentGen) {
      throw new PreconditionFailedError(clean, options.ifGenerationMatch, currentGen);
    }

    this.seq += 1;
    const generation = String(this.seq);
    const copy = new Uint8Array(data);
    const meta: StoredObjectMeta = {
      generation,
      etag: computeEtag(copy, generation),
      size: copy.byteLength,
      contentType: options.contentType,
      cacheControl: options.cacheControl,
      updatedAt: new Date().toISOString(),
    };
    this.store.set(clean, { ...meta, data: copy });
    return meta;
  }

  async listObjects(prefix: string): Promise<string[]> {
    const cleanPrefix = prefix ? assertSafeRelativePath(prefix.replace(/\/+$/, '')) : '';
    const results: string[] = [];
    for (const key of this.store.keys()) {
      if (!cleanPrefix || key.startsWith(cleanPrefix)) {
        results.push(key);
      }
    }
    return results.sort();
  }
}

export class LocalFileStorageAdapter implements PublicationStorageAdapter {
  private readonly rootDir: string;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(rootDir: string) {
    this.rootDir = resolve(rootDir);
  }

  private resolveSafeFile(objectPath: string): { dataFile: string; metaFile: string } {
    const clean = assertSafeRelativePath(objectPath);
    const target = resolve(this.rootDir, ...clean.split('/'));
    if (!target.startsWith(this.rootDir + sep)) {
      throw new Error(`Path escapes storage root: ${objectPath}`);
    }
    return {
      dataFile: target,
      metaFile: `${target}.__meta__.json`,
    };
  }

  async headObject(objectPath: string): Promise<StoredObjectMeta | null> {
    const { dataFile, metaFile } = this.resolveSafeFile(objectPath);
    try {
      await stat(dataFile);
      const rawMeta = await readFile(metaFile, 'utf8');
      return JSON.parse(rawMeta) as StoredObjectMeta;
    } catch {
      return null;
    }
  }

  async getObject(
    objectPath: string,
    ifNoneMatch?: string,
  ): Promise<StoredObjectResult | NotModifiedResult | null> {
    const meta = await this.headObject(objectPath);
    if (!meta) {
      return null;
    }
    if (ifNoneMatch && ifNoneMatch.trim() === meta.etag) {
      return {
        notModified: true,
        generation: meta.generation,
        etag: meta.etag,
        cacheControl: meta.cacheControl,
      };
    }
    const { dataFile } = this.resolveSafeFile(objectPath);
    try {
      const buf = await readFile(dataFile);
      return {
        ...meta,
        data: new Uint8Array(buf),
      };
    } catch {
      return null;
    }
  }

  async putObject(
    objectPath: string,
    data: Uint8Array,
    options: PutObjectOptions,
  ): Promise<StoredObjectMeta> {
    // Serialize local filesystem conditional writes inside process so ifGenerationMatch is strictly atomic
    let release!: () => void;
    const prev = this.writeChain;
    this.writeChain = new Promise<void>((res) => {
      release = res;
    });
    await prev;

    try {
      const { dataFile, metaFile } = this.resolveSafeFile(objectPath);
      const existing = await this.headObject(objectPath);
      const currentGen = existing ? existing.generation : '0';

      if (options.ifGenerationMatch !== undefined && options.ifGenerationMatch !== currentGen) {
        throw new PreconditionFailedError(objectPath, options.ifGenerationMatch, currentGen);
      }

      await mkdir(dirname(dataFile), { recursive: true });
      const generation = String(Date.now() * 1000 + Math.floor(Math.random() * 1000));
      const meta: StoredObjectMeta = {
        generation,
        etag: computeEtag(data, generation),
        size: data.byteLength,
        contentType: options.contentType,
        cacheControl: options.cacheControl,
        updatedAt: new Date().toISOString(),
      };

      const tmpData = `${dataFile}.tmp.${generation}`;
      const tmpMeta = `${metaFile}.tmp.${generation}`;
      await writeFile(tmpData, data);
      await writeFile(tmpMeta, JSON.stringify(meta, null, 2), 'utf8');
      await rename(tmpData, dataFile);
      await rename(tmpMeta, metaFile);
      return meta;
    } finally {
      release();
    }
  }

  async listObjects(prefix: string): Promise<string[]> {
    const cleanPrefix = prefix ? assertSafeRelativePath(prefix.replace(/\/+$/, '')) : '';
    const startDir = cleanPrefix
      ? resolve(this.rootDir, ...cleanPrefix.split('/'))
      : this.rootDir;

    const results: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile() && !entry.name.endsWith('.__meta__.json') && !entry.name.includes('.tmp.')) {
          const rel = full.slice(this.rootDir.length + 1).split(sep).join('/');
          results.push(rel);
        }
      }
    };

    await walk(startDir);
    return results.sort();
  }
}

export class GcsRestStorageAdapter implements PublicationStorageAdapter {
  private readonly bucket: string;
  private cachedToken: { token: string; expiresAtMs: number } | null = null;

  constructor(bucket: string) {
    if (!bucket.trim()) {
      throw new Error('GCS_BUCKET must be configured when STORAGE_BACKEND=gcs.');
    }
    this.bucket = bucket.trim();
  }

  private async getAccessToken(): Promise<string> {
    if (process.env.GOOGLE_OAUTH_ACCESS_TOKEN) {
      return process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim();
    }

    const now = Date.now();
    if (this.cachedToken && now < this.cachedToken.expiresAtMs - 60_000) {
      return this.cachedToken.token;
    }

    const response = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
      },
    );
    if (!response.ok) {
      throw new Error(`Unable to retrieve Cloud Run service account token (HTTP ${response.status}).`);
    }
    const body = (await response.json()) as { access_token: string; expires_in: number };
    this.cachedToken = {
      token: body.access_token,
      expiresAtMs: now + body.expires_in * 1000,
    };
    return body.access_token;
  }

  async headObject(objectPath: string): Promise<StoredObjectMeta | null> {
    const clean = assertSafeRelativePath(objectPath);
    const token = await this.getAccessToken();
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(this.bucket)}/o/${encodeURIComponent(clean)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`GCS metadata lookup failed (HTTP ${res.status}).`);
    }
    const meta = (await res.json()) as Record<string, unknown>;
    return {
      generation: String(meta.generation ?? '0'),
      etag: `"${String(meta.etag ?? '')}"`,
      size: Number(meta.size ?? 0),
      contentType: String(meta.contentType ?? 'application/octet-stream'),
      cacheControl: String(meta.cacheControl ?? ''),
      updatedAt: String(meta.updated ?? new Date().toISOString()),
    };
  }

  async getObject(
    objectPath: string,
    ifNoneMatch?: string,
  ): Promise<StoredObjectResult | NotModifiedResult | null> {
    const meta = await this.headObject(objectPath);
    if (!meta) {
      return null;
    }
    if (ifNoneMatch && ifNoneMatch.trim() === meta.etag) {
      return {
        notModified: true,
        generation: meta.generation,
        etag: meta.etag,
        cacheControl: meta.cacheControl,
      };
    }

    const clean = assertSafeRelativePath(objectPath);
    const token = await this.getAccessToken();
    const mediaUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(this.bucket)}/o/${encodeURIComponent(clean)}?alt=media`;
    const res = await fetch(mediaUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`GCS object download failed (HTTP ${res.status}).`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    return {
      ...meta,
      data: buf,
    };
  }

  async putObject(
    objectPath: string,
    data: Uint8Array,
    options: PutObjectOptions,
  ): Promise<StoredObjectMeta> {
    const clean = assertSafeRelativePath(objectPath);
    const token = await this.getAccessToken();

    const params = new URLSearchParams({ uploadType: 'multipart' });
    if (options.ifGenerationMatch !== undefined) {
      params.set('ifGenerationMatch', options.ifGenerationMatch);
    }

    const boundary = `tm_pub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
    const jsonPart = JSON.stringify({
      name: clean,
      contentType: options.contentType,
      cacheControl: options.cacheControl,
    });

    const preamble = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${jsonPart}\r\n--${boundary}\r\nContent-Type: ${options.contentType}\r\n\r\n`,
      'utf8',
    );
    const epilogue = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const multipartBody = Buffer.concat([preamble, Buffer.from(data), epilogue]);

    const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(this.bucket)}/o?${params.toString()}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(multipartBody.byteLength),
      },
      body: multipartBody,
    });

    if (res.status === 412) {
      throw new PreconditionFailedError(clean, options.ifGenerationMatch ?? 'any', 'changed');
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`GCS upload failed (HTTP ${res.status}): ${errText.slice(0, 200)}`);
    }

    const meta = (await res.json()) as Record<string, unknown>;
    return {
      generation: String(meta.generation ?? '0'),
      etag: `"${String(meta.etag ?? '')}"`,
      size: Number(meta.size ?? data.byteLength),
      contentType: String(meta.contentType ?? options.contentType),
      cacheControl: String(meta.cacheControl ?? options.cacheControl),
      updatedAt: String(meta.updated ?? new Date().toISOString()),
    };
  }

  async listObjects(prefix: string): Promise<string[]> {
    const cleanPrefix = prefix ? assertSafeRelativePath(prefix.replace(/\/+$/, '')) : '';
    const token = await this.getAccessToken();
    const params = new URLSearchParams({ prefix: cleanPrefix, maxResults: '200' });
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(this.bucket)}/o?${params.toString()}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`GCS list failed (HTTP ${res.status}).`);
    }
    const body = (await res.json()) as { items?: Array<{ name?: string }> };
    return (body.items ?? [])
      .map((item) => item.name)
      .filter((name): name is string => typeof name === 'string')
      .sort();
  }
}
