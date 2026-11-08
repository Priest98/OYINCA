/**
 * What every storage backend must do. StorageService is the only caller; the
 * rest of the API keeps using StorageService and never sees which backend
 * holds a file. Phase 1 has one backend (Vercel Blob). The R2 backend is
 * added behind the same interface in a later phase.
 */
export type StorageProviderId = 'BLOB' | 'R2';

export interface StoredObjectInfo {
  url: string;
  /** Key within the backend, without a leading slash. */
  pathname: string;
  size: number;
  contentType: string;
}

export interface StorageProvider {
  readonly id: StorageProviderId;
  /** True when the credentials this backend needs are present. */
  isConfigured(): boolean;
  /** True when the URL points at a file this backend holds. */
  owns(url: string): boolean;
  /** Writes content under a unique key (random suffix) unless `exact` is set. */
  put(key: string, body: Buffer | string, contentType: string, options?: { exact?: boolean }): Promise<{ url: string; key: string }>;
  /** Authoritative size and type from the backend, never from the client. */
  head(url: string): Promise<StoredObjectInfo>;
  delete(url: string): Promise<void>;
}
