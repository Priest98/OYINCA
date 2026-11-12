import { randomBytes } from 'crypto';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Readable } from 'stream';
import { isSafeR2Key, r2FileUrl, r2KeyFromUrl } from './r2-urls';
import type { StorageProvider, StoredObjectInfo } from './storage-provider';

/** Browser parts are this size (S3 minimum is 5 MiB except the last part). */
export const R2_PART_BYTES = 16 * 1024 * 1024;
/** Signed part URLs are short-lived; the browser asks for fresh ones to resume. */
export const R2_PART_URL_SECONDS = 60 * 60;
/** S3 allows at most 10,000 parts. */
export const R2_MAX_PARTS = 10_000;

export interface R2ObjectStream {
  status: 200 | 206;
  body: Readable;
  contentType: string;
  contentLength?: number;
  contentRange?: string;
}

/**
 * Cloudflare R2 backend over the S3 API. The bucket is private. Files are
 * addressed by `<brandId>/<file>` keys and exposed only through
 * Oyinca's own /api/media/r2/ route (see r2-urls.ts).
 */
export class R2StorageProvider implements StorageProvider {
  readonly id = 'R2' as const;
  private cached: S3Client | null = null;

  constructor(private readonly injectedClient?: S3Client) {}

  private get bucket(): string {
    return process.env.R2_BUCKET || '';
  }

  isConfigured(): boolean {
    return !!(this.injectedClient || (process.env.R2_ENDPOINT && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY)) && !!this.bucket;
  }

  private get client(): S3Client {
    if (this.injectedClient) return this.injectedClient;
    if (!this.cached) {
      this.cached = new S3Client({
        region: 'auto',
        // Origin only: an endpoint copied with a trailing /<bucket> would double the bucket in every key.
        endpoint: new URL(process.env.R2_ENDPOINT || 'https://invalid.invalid').origin,
        credentials: {
          accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
          secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
        },
      });
    }
    return this.cached;
  }

  owns(url: string): boolean {
    return r2KeyFromUrl(url) !== null;
  }

  /** A fresh `<brandId>/<time>-<random>-<name>` key from a caller's `<brandId>/<name>` path. */
  static uniqueKey(pathname: string): string {
    const [brand, ...rest] = pathname.split('/');
    const name = (rest.join('_') || 'file').replace(/[^a-zA-Z0-9.\-_]/g, '_').slice(-120);
    return `${brand.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64)}/${Date.now()}-${randomBytes(6).toString('hex')}-${name}`;
  }

  async put(key: string, body: Buffer | string, contentType: string, options?: { exact?: boolean }) {
    if (options?.exact) throw new Error('R2 does not hold exact-path files; they stay in Blob.');
    const finalKey = R2StorageProvider.uniqueKey(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: finalKey, Body: body, ContentType: contentType }));
    return { url: r2FileUrl(finalKey), key: finalKey };
  }

  async head(url: string): Promise<StoredObjectInfo> {
    const key = r2KeyFromUrl(url);
    if (!key) throw new Error('Not an R2 file URL.');
    const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    return { url, pathname: key, size: res.ContentLength ?? 0, contentType: res.ContentType || 'application/octet-stream' };
  }

  async delete(url: string): Promise<void> {
    const key = r2KeyFromUrl(url);
    if (!key) throw new Error('Not an R2 file URL.');
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  // ---- Browser multipart upload (the server creates/completes; the browser only PUTs parts) ----

  /** A new unique key for a browser upload. The brand is always the first segment. */
  newUploadKey(brandId: string, filename: string): string {
    return R2StorageProvider.uniqueKey(`${brandId}/${filename}`);
  }

  async createMultipart(key: string, contentType: string): Promise<string> {
    if (!isSafeR2Key(key)) throw new Error('Unsafe key.');
    const res = await this.client.send(new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }));
    if (!res.UploadId) throw new Error('R2 did not return an upload id.');
    return res.UploadId;
  }

  async presignPart(key: string, uploadId: string, partNumber: number): Promise<string> {
    if (!isSafeR2Key(key)) throw new Error('Unsafe key.');
    return getSignedUrl(this.client, new UploadPartCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }), {
      expiresIn: R2_PART_URL_SECONDS,
    });
  }

  /** A short-lived signed GET URL, so a background job (ffmpeg) can read the file straight from the bucket. */
  async presignGet(key: string, seconds = 15 * 60): Promise<string> {
    if (!isSafeR2Key(key)) throw new Error('Unsafe key.');
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: seconds });
  }

  async completeMultipart(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]): Promise<void> {
    if (!isSafeR2Key(key)) throw new Error('Unsafe key.');
    const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    await this.client.send(new CompleteMultipartUploadCommand({
      Bucket: this.bucket,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: ordered.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })) },
    }));
  }

  async abortMultipart(key: string, uploadId: string): Promise<void> {
    if (!isSafeR2Key(key)) return;
    await this.client.send(new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId }));
  }

  /** Streams an object (optionally a byte range) for the /api/media/r2/ route. */
  async getStream(key: string, range?: string): Promise<R2ObjectStream | null> {
    if (!isSafeR2Key(key)) return null;
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, ...(range ? { Range: range } : {}) }));
      if (!res.Body) return null;
      return {
        status: res.ContentRange ? 206 : 200,
        body: res.Body as Readable,
        contentType: res.ContentType || 'application/octet-stream',
        contentLength: res.ContentLength,
        contentRange: res.ContentRange,
      };
    } catch (error: any) {
      if (error?.$metadata?.httpStatusCode === 404 || error?.name === 'NoSuchKey' || error?.name === 'NotFound') return null;
      throw error;
    }
  }
}

let sharedProvider: R2StorageProvider | null = null;

/**
 * The URL a server-side job should read a file from. Oyinca's own R2 file URLs
 * (https://oyinca.com/api/media/r2/...) would send every byte out through the
 * web host and back in again, which counts against its transfer limit, so they
 * become short-lived signed links straight to the bucket. Anything else, or any
 * failure, keeps the original URL.
 */
export async function directReadUrl(url: string): Promise<string> {
  try {
    const key = r2KeyFromUrl(url);
    if (!key) return url;
    sharedProvider = sharedProvider || new R2StorageProvider();
    if (!sharedProvider.isConfigured()) return url;
    return await sharedProvider.presignGet(key, 15 * 60);
  } catch {
    return url;
  }
}
