import { del, head, put } from '@vercel/blob';
import { isBlobUrl } from './blob-hosts';
import type { StorageProvider, StoredObjectInfo } from './storage-provider';

/** Vercel Blob backend. Public files, token from BLOB_READ_WRITE_TOKEN. */
export class BlobStorageProvider implements StorageProvider {
  readonly id = 'BLOB' as const;

  private get token(): string | undefined {
    return process.env.BLOB_READ_WRITE_TOKEN;
  }

  isConfigured(): boolean {
    return !!this.token;
  }

  owns(url: string): boolean {
    return isBlobUrl(url);
  }

  async put(key: string, body: Buffer | string, contentType: string, options?: { exact?: boolean }) {
    const blob = await put(key, body, {
      access: 'public',
      contentType,
      token: this.token,
      addRandomSuffix: !options?.exact,
      // @vercel/blob 1.0+ refuses to replace an existing path unless asked.
      // Only exact-path files (the TikTok verification file) need to be rewritten.
      ...(options?.exact ? { allowOverwrite: true } : {}),
    });
    return { url: blob.url, key: blob.pathname };
  }

  async head(url: string): Promise<StoredObjectInfo> {
    const blob = await head(url, { token: this.token });
    return { url: blob.url, pathname: blob.pathname, size: blob.size, contentType: blob.contentType };
  }

  async delete(url: string): Promise<void> {
    await del(url, { token: this.token });
  }
}
