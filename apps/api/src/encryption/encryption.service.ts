import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

/** Thrown when stored ciphertext cannot be opened with any configured key. */
export class CredentialDecryptionError extends Error {
  constructor() {
    super('Stored credential could not be decrypted with the configured encryption keys.');
    this.name = 'CredentialDecryptionError';
  }
}

export function isCredentialDecryptionError(error: unknown): boolean {
  return error instanceof CredentialDecryptionError || (error as any)?.name === 'CredentialDecryptionError';
}

/**
 * AES-256-GCM encryption for credentials at rest.
 *
 * Key rotation: new values are always written with ENCRYPTION_SECRET.
 * ENCRYPTION_SECRET_PREVIOUS (comma-separated) lists retired secrets that are
 * still accepted for decryption, so rotating the primary secret no longer
 * makes every stored OAuth token unreadable. Callers that can recover (for
 * example by asking the user to reconnect) catch CredentialDecryptionError.
 */
@Injectable()
export class EncryptionService {
  private readonly algorithm = 'aes-256-gcm';
  private readonly secretKey: Buffer;
  private readonly previousKeys: Buffer[];

  constructor() {
    const secret = process.env.ENCRYPTION_SECRET;
    if (!secret) {
      throw new Error('[FATAL] ENCRYPTION_SECRET environment variable is not set. Application cannot start securely — it is used to encrypt connected-account access tokens at rest.');
    }
    this.secretKey = EncryptionService.deriveKey(secret);
    this.previousKeys = (process.env.ENCRYPTION_SECRET_PREVIOUS || '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value && value !== secret)
      .map(EncryptionService.deriveKey);
  }

  private static deriveKey(secret: string): Buffer {
    return crypto.scryptSync(secret, 'salt', 32);
  }

  encrypt(text: string): string {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(this.algorithm, this.secretKey, iv);

    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag().toString('hex');

    // Store IV, Encrypted Data, and AuthTag together
    return `${iv.toString('hex')}:${authTag}:${encrypted}`;
  }

  decrypt(encryptedText: string): string {
    const parts = encryptedText.split(':');
    if (parts.length !== 3) {
      throw new CredentialDecryptionError();
    }

    const iv = Buffer.from(parts[0], 'hex');
    const authTag = Buffer.from(parts[1], 'hex');
    const encrypted = parts[2];

    for (const key of [this.secretKey, ...this.previousKeys]) {
      try {
        const decipher = crypto.createDecipheriv(this.algorithm, key, iv);
        decipher.setAuthTag(authTag);
        let decrypted = decipher.update(encrypted, 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        return decrypted;
      } catch {
        // Try the next configured key.
      }
    }
    throw new CredentialDecryptionError();
  }

  /** True when the value can be opened with the current or a previous key. */
  canDecrypt(encryptedText: string | null | undefined): boolean {
    if (!encryptedText) return false;
    try {
      this.decrypt(encryptedText);
      return true;
    } catch {
      return false;
    }
  }
}
