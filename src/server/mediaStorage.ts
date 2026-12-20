import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
import { getPostgresPool, withTenantTransaction } from '../db/index.ts';
import { HttpError } from './httpError.ts';

export type MediaKind = 'EVIDENCE' | 'INTAKE' | 'BRANDING_LOGO';
export type MediaMimeType = 'image/png' | 'image/jpeg';
export type MediaStorageProvider = 'POSTGRES_BLOB' | 'LOCAL_DISK' | 'GCS' | 'S3';

export const DEFAULT_MAX_MEDIA_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB per file
export const DEFAULT_MAX_COMPANY_MEDIA_QUOTA_BYTES = 50 * 1024 * 1024; // 50 MiB interim staging quota per company

export interface PutMediaObjectInput {
  companyId: string;
  id: string;
  branchId?: string | null;
  kind: MediaKind;
  originalFilename: string;
  declaredMime: string;
  content: Buffer;
  uploadedBy: string;
  storageKey?: string;
}

export interface StoredMediaMetadata {
  companyId: string;
  id: string;
  branchId: string | null;
  kind: MediaKind;
  storageProvider: MediaStorageProvider;
  storageKey: string;
  originalFilename: string;
  mimeType: MediaMimeType;
  byteSize: number;
  sha256: string;
  uploadedBy: string;
  createdAt: string;
}

export interface RetrievedMediaObject {
  metadata: StoredMediaMetadata;
  content: Buffer;
}

export interface MediaIntegrityResult {
  exists: boolean;
  valid: boolean;
  expectedSha256: string | null;
  actualSha256: string | null;
  byteSize: number | null;
  reason: string;
}

export interface MediaUsageSummary {
  companyId: string;
  objectCount: number;
  totalBytes: number;
  quotaBytes: number;
}

/**
 * Provider-agnostic private media storage boundary.
 * Phase 8B.3 implements PostgresMediaBlobAdapter (interim staging/demo) alongside LocalDiskMediaAdapter.
 * Replacing interim PostgreSQL storage with private GCS/S3 requires only swapping this adapter.
 */
export interface MediaStorageAdapter {
  readonly provider: MediaStorageProvider;
  putObject(input: PutMediaObjectInput): Promise<StoredMediaMetadata>;
  getObject(companyId: string, mediaObjectId: string): Promise<RetrievedMediaObject | null>;
  verifyIntegrity(companyId: string, mediaObjectId: string): Promise<MediaIntegrityResult>;
  deleteObject(companyId: string, mediaObjectId: string): Promise<boolean>;
  getUsageSummary(companyId: string): Promise<MediaUsageSummary>;
}

/** Detects real PNG or JPEG magic bytes — never trusts caller-supplied MIME or extension alone. */
export function detectAllowedImageMime(content: Buffer): MediaMimeType | null {
  if (content.length >= 8) {
    const isPng =
      content[0] === 0x89 &&
      content[1] === 0x50 &&
      content[2] === 0x4e &&
      content[3] === 0x47 &&
      content[4] === 0x0d &&
      content[5] === 0x0a &&
      content[6] === 0x1a &&
      content[7] === 0x0a;
    if (isPng) return 'image/png';
  }
  if (content.length >= 3) {
    const isJpeg = content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff;
    if (isJpeg) return 'image/jpeg';
  }
  return null;
}

export function normalizeSafeStorageKey(rawKey: string, companyId: string, id: string, mime: MediaMimeType): string {
  const ext = mime === 'image/png' ? 'png' : 'jpg';
  const candidate = rawKey.trim() || `${companyId}/${id}.${ext}`;
  if (
    candidate.includes('\0') ||
    candidate.includes('..') ||
    candidate.startsWith('/') ||
    candidate.startsWith('\\') ||
    /^[a-zA-Z]:/.test(candidate)
  ) {
    throw new HttpError(400, 'INVALID_STORAGE_KEY', 'Unsafe media storage key rejected.');
  }
  if (!/^[a-zA-Z0-9._\-/]+$/.test(candidate)) {
    throw new HttpError(400, 'INVALID_STORAGE_KEY', 'Storage key contains disallowed characters.');
  }
  return candidate;
}

export function sha256Buffer(content: Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export interface PostgresMediaBlobAdapterOptions {
  pool?: Pool;
  maxFileBytes?: number;
  maxCompanyQuotaBytes?: number;
}

/**
 * Interim PostgreSQL BYTEA implementation of MediaStorageAdapter for Phase 8B.3 staging/demo.
 * Enforces strict magic-byte validation, file-size & per-company quota caps, SHA-256 verification,
 * and PostgreSQL Row-Level Security via withTenantTransaction.
 */
export class PostgresMediaBlobAdapter implements MediaStorageAdapter {
  public readonly provider: MediaStorageProvider = 'POSTGRES_BLOB';
  private readonly pool?: Pool;
  private readonly maxFileBytes: number;
  private readonly maxCompanyQuotaBytes: number;

  constructor(options: PostgresMediaBlobAdapterOptions = {}) {
    this.pool = options.pool;
    this.maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_MEDIA_FILE_BYTES;
    this.maxCompanyQuotaBytes = options.maxCompanyQuotaBytes ?? DEFAULT_MAX_COMPANY_MEDIA_QUOTA_BYTES;
  }

  private resolvePool(): Pool {
    return this.pool ?? getPostgresPool();
  }

  public async putObject(input: PutMediaObjectInput): Promise<StoredMediaMetadata> {
    if (!input.content || input.content.length === 0) {
      throw new HttpError(400, 'EMPTY_MEDIA_UPLOAD', 'Uploaded media file is empty.');
    }
    if (input.content.length > this.maxFileBytes) {
      throw new HttpError(
        413,
        'MEDIA_FILE_TOO_LARGE',
        `Uploaded file exceeds maximum allowed size of ${Math.floor(this.maxFileBytes / (1024 * 1024))} MiB.`,
      );
    }

    const detectedMime = detectAllowedImageMime(input.content);
    if (!detectedMime) {
      throw new HttpError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'Only genuine PNG and JPEG images are accepted by private media storage.',
      );
    }

    const sha256 = sha256Buffer(input.content);
    const storageKey = normalizeSafeStorageKey(
      input.storageKey ?? '',
      input.companyId,
      input.id,
      detectedMime,
    );
    const safeFilename = path.basename(input.originalFilename || `${input.id}`).slice(0, 200);

    return withTenantTransaction(
      input.companyId,
      input.uploadedBy,
      async (client) => {
        // Idempotency check for identical (company_id, id)
        const existing = await client.query<{
          company_id: string;
          id: string;
          branch_id: string | null;
          kind: MediaKind;
          storage_provider: MediaStorageProvider;
          storage_key: string;
          original_filename: string;
          mime_type: MediaMimeType;
          byte_size: number;
          sha256: string;
          uploaded_by: string;
          created_at: Date;
        }>(
          `SELECT company_id, id, branch_id, kind, storage_provider, storage_key,
                  original_filename, mime_type, byte_size, sha256, uploaded_by, created_at
           FROM media_objects
           WHERE company_id = $1 AND id = $2`,
          [input.companyId, input.id],
        );
        if (existing.rows.length > 0) {
          const row = existing.rows[0];
          if (row.sha256 !== sha256) {
            throw new HttpError(
              409,
              'MEDIA_ID_CONFLICT',
              'A different file is already stored with this media ID.',
            );
          }
          return {
            companyId: row.company_id,
            id: row.id,
            branchId: row.branch_id,
            kind: row.kind,
            storageProvider: row.storage_provider,
            storageKey: row.storage_key,
            originalFilename: row.original_filename,
            mimeType: row.mime_type,
            byteSize: Number(row.byte_size),
            sha256: row.sha256,
            uploadedBy: row.uploaded_by,
            createdAt: new Date(row.created_at).toISOString(),
          };
        }

        // Enforce per-company interim staging quota inside the same transaction
        const usageRes = await client.query<{ total_bytes: string }>(
          `SELECT COALESCE(SUM(byte_size), 0)::text AS total_bytes
           FROM media_objects
           WHERE company_id = $1`,
          [input.companyId],
        );
        const currentTotal = Number(usageRes.rows[0]?.total_bytes ?? '0');
        if (currentTotal + input.content.length > this.maxCompanyQuotaBytes) {
          throw new HttpError(
            507,
            'MEDIA_QUOTA_EXCEEDED',
            'Company staging media storage quota exceeded. External private object storage (GCS/S3) is required for larger volumes.',
          );
        }

        const insertMeta = await client.query<{ created_at: Date }>(
          `INSERT INTO media_objects (
             company_id, id, branch_id, kind, storage_provider, storage_key,
             original_filename, mime_type, byte_size, sha256, uploaded_by
           ) VALUES ($1, $2, $3, $4, 'POSTGRES_BLOB', $5, $6, $7, $8, $9, $10)
           RETURNING created_at`,
          [
            input.companyId,
            input.id,
            input.branchId ?? null,
            input.kind,
            storageKey,
            safeFilename,
            detectedMime,
            input.content.length,
            sha256,
            input.uploadedBy,
          ],
        );

        await client.query(
          `INSERT INTO media_blobs (company_id, media_object_id, mime_type, byte_size, sha256, content)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [input.companyId, input.id, detectedMime, input.content.length, sha256, input.content],
        );

        return {
          companyId: input.companyId,
          id: input.id,
          branchId: input.branchId ?? null,
          kind: input.kind,
          storageProvider: 'POSTGRES_BLOB',
          storageKey,
          originalFilename: safeFilename,
          mimeType: detectedMime,
          byteSize: input.content.length,
          sha256,
          uploadedBy: input.uploadedBy,
          createdAt: new Date(insertMeta.rows[0].created_at).toISOString(),
        };
      },
      this.resolvePool(),
    );
  }

  public async getObject(companyId: string, mediaObjectId: string): Promise<RetrievedMediaObject | null> {
    return withTenantTransaction(
      companyId,
      null,
      async (client) => {
        const res = await client.query<{
          company_id: string;
          id: string;
          branch_id: string | null;
          kind: MediaKind;
          storage_provider: MediaStorageProvider;
          storage_key: string;
          original_filename: string;
          mime_type: MediaMimeType;
          byte_size: number;
          sha256: string;
          uploaded_by: string;
          created_at: Date;
          content: Buffer;
        }>(
          `SELECT m.company_id, m.id, m.branch_id, m.kind, m.storage_provider, m.storage_key,
                  m.original_filename, m.mime_type, m.byte_size, m.sha256, m.uploaded_by,
                  m.created_at, b.content
           FROM media_objects m
           INNER JOIN media_blobs b
             ON b.company_id = m.company_id AND b.media_object_id = m.id
           WHERE m.company_id = $1 AND m.id = $2`,
          [companyId, mediaObjectId],
        );
        if (res.rows.length === 0) return null;
        const row = res.rows[0];
        const buf = Buffer.isBuffer(row.content) ? row.content : Buffer.from(row.content);
        const actualSha = sha256Buffer(buf);
        if (actualSha !== row.sha256) {
          throw new HttpError(
            500,
            'MEDIA_INTEGRITY_FAILED',
            'Stored media checksum does not match recorded SHA-256 digest.',
          );
        }
        return {
          metadata: {
            companyId: row.company_id,
            id: row.id,
            branchId: row.branch_id,
            kind: row.kind,
            storageProvider: row.storage_provider,
            storageKey: row.storage_key,
            originalFilename: row.original_filename,
            mimeType: row.mime_type,
            byteSize: Number(row.byte_size),
            sha256: row.sha256,
            uploadedBy: row.uploaded_by,
            createdAt: new Date(row.created_at).toISOString(),
          },
          content: buf,
        };
      },
      this.resolvePool(),
    );
  }

  public async verifyIntegrity(companyId: string, mediaObjectId: string): Promise<MediaIntegrityResult> {
    return withTenantTransaction(
      companyId,
      null,
      async (client) => {
        const res = await client.query<{
          expected_sha: string;
          byte_size: number;
          content: Buffer | null;
        }>(
          `SELECT m.sha256 AS expected_sha, m.byte_size, b.content
           FROM media_objects m
           LEFT JOIN media_blobs b
             ON b.company_id = m.company_id AND b.media_object_id = m.id
           WHERE m.company_id = $1 AND m.id = $2`,
          [companyId, mediaObjectId],
        );
        if (res.rows.length === 0) {
          return {
            exists: false,
            valid: false,
            expectedSha256: null,
            actualSha256: null,
            byteSize: null,
            reason: 'Media object not found in active company scope.',
          };
        }
        const row = res.rows[0];
        if (!row.content) {
          return {
            exists: false,
            valid: false,
            expectedSha256: row.expected_sha,
            actualSha256: null,
            byteSize: null,
            reason: 'Binary media blob is missing.',
          };
        }
        const buf = Buffer.isBuffer(row.content) ? row.content : Buffer.from(row.content);
        const actual = sha256Buffer(buf);
        const valid = actual === row.expected_sha && buf.length === Number(row.byte_size);
        return {
          exists: true,
          valid,
          expectedSha256: row.expected_sha,
          actualSha256: actual,
          byteSize: buf.length,
          reason: valid ? 'SHA-256 and byte length match.' : 'Checksum or byte size mismatch detected.',
        };
      },
      this.resolvePool(),
    );
  }

  public async deleteObject(companyId: string, mediaObjectId: string): Promise<boolean> {
    return withTenantTransaction(
      companyId,
      null,
      async (client) => {
        const del = await client.query(
          `DELETE FROM media_objects WHERE company_id = $1 AND id = $2`,
          [companyId, mediaObjectId],
        );
        return (del.rowCount ?? 0) > 0;
      },
      this.resolvePool(),
    );
  }

  public async getUsageSummary(companyId: string): Promise<MediaUsageSummary> {
    return withTenantTransaction(
      companyId,
      null,
      async (client) => {
        const res = await client.query<{ cnt: string; total_bytes: string }>(
          `SELECT COUNT(*)::text AS cnt, COALESCE(SUM(byte_size), 0)::text AS total_bytes
           FROM media_objects
           WHERE company_id = $1`,
          [companyId],
        );
        return {
          companyId,
          objectCount: Number(res.rows[0]?.cnt ?? '0'),
          totalBytes: Number(res.rows[0]?.total_bytes ?? '0'),
          quotaBytes: this.maxCompanyQuotaBytes,
        };
      },
      this.resolvePool(),
    );
  }
}

/**
 * Local private disk adapter for the existing JSON persistence mode (not durable on ephemeral containers).
 */
export class LocalDiskMediaAdapter implements MediaStorageAdapter {
  public readonly provider: MediaStorageProvider = 'LOCAL_DISK';
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
  }

  private safeResolve(key: string): string {
    const resolved = path.resolve(this.baseDir, key);
    if (resolved !== this.baseDir && !resolved.startsWith(`${this.baseDir}${path.sep}`)) {
      throw new HttpError(400, 'INVALID_STORAGE_KEY', 'Path traversal rejected.');
    }
    return resolved;
  }

  public async putObject(input: PutMediaObjectInput): Promise<StoredMediaMetadata> {
    if (!input.content || input.content.length === 0) {
      throw new HttpError(400, 'EMPTY_MEDIA_UPLOAD', 'Uploaded media file is empty.');
    }
    if (input.content.length > DEFAULT_MAX_MEDIA_FILE_BYTES) {
      throw new HttpError(413, 'MEDIA_FILE_TOO_LARGE', 'Uploaded file exceeds 5 MiB limit.');
    }
    const detectedMime = detectAllowedImageMime(input.content);
    if (!detectedMime) {
      throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Only genuine PNG and JPEG images are allowed.');
    }
    const storageKey = normalizeSafeStorageKey(input.storageKey ?? '', input.companyId, input.id, detectedMime);
    const dest = this.safeResolve(storageKey);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, input.content);
    return {
      companyId: input.companyId,
      id: input.id,
      branchId: input.branchId ?? null,
      kind: input.kind,
      storageProvider: 'LOCAL_DISK',
      storageKey,
      originalFilename: path.basename(input.originalFilename || input.id).slice(0, 200),
      mimeType: detectedMime,
      byteSize: input.content.length,
      sha256: sha256Buffer(input.content),
      uploadedBy: input.uploadedBy,
      createdAt: new Date().toISOString(),
    };
  }

  public async getObject(): Promise<RetrievedMediaObject | null> {
    return null;
  }

  public async verifyIntegrity(): Promise<MediaIntegrityResult> {
    return {
      exists: false,
      valid: false,
      expectedSha256: null,
      actualSha256: null,
      byteSize: null,
      reason: 'Local disk metadata lookup is managed by PersistentStore evidence/branding records.',
    };
  }

  public async deleteObject(): Promise<boolean> {
    return false;
  }

  public async getUsageSummary(companyId: string): Promise<MediaUsageSummary> {
    return {
      companyId,
      objectCount: 0,
      totalBytes: 0,
      quotaBytes: DEFAULT_MAX_COMPANY_MEDIA_QUOTA_BYTES,
    };
  }
}

/**
 * Placeholder adapter for future private GCS/S3 object storage replacement.
 * Fails closed without fabricating cloud bucket credentials.
 */
export class UnconfiguredObjectStorageAdapter implements MediaStorageAdapter {
  public readonly provider: MediaStorageProvider;

  constructor(provider: 'GCS' | 'S3' = 'GCS') {
    this.provider = provider;
  }

  private fail(): never {
    throw new HttpError(
      503,
      'MEDIA_STORAGE_NOT_CONFIGURED',
      `External private object storage (${this.provider}) is not configured yet.`,
    );
  }

  public async putObject(_input: PutMediaObjectInput): Promise<StoredMediaMetadata> {
    this.fail();
  }
  public async getObject(_companyId: string, _mediaObjectId: string): Promise<RetrievedMediaObject | null> {
    this.fail();
  }
  public async verifyIntegrity(_companyId: string, _mediaObjectId: string): Promise<MediaIntegrityResult> {
    this.fail();
  }
  public async deleteObject(_companyId: string, _mediaObjectId: string): Promise<boolean> {
    this.fail();
  }
  public async getUsageSummary(_companyId: string): Promise<MediaUsageSummary> {
    this.fail();
  }
}
