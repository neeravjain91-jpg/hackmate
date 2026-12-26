import crypto from 'crypto';
import { IStorageAdapter, StoredFileResult } from './types';
import { sanitizeFileName } from './localStorage';
import { SupabaseClient } from '@supabase/supabase-js';

const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function assertSafeIdentifier(value: string, label: string): string {
  if (!value || !SAFE_ID_PATTERN.test(value)) {
    throw new Error(`Invalid ${label} for storage path.`);
  }
  return value;
}

function isScopedStoragePath(projectId: string, storagePath: string): boolean {
  if (!projectId || !SAFE_ID_PATTERN.test(projectId) || !storagePath) {
    return false;
  }
  if (
    storagePath.startsWith('/') ||
    storagePath.includes('\\') ||
    storagePath.includes('\0')
  ) {
    return false;
  }
  const segments = storagePath.split('/');
  if (segments.length < 2 || segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return false;
  }
  return segments[0] === projectId;
}

export class SupabaseStorageAdapter implements IStorageAdapter {
  private client: SupabaseClient;
  private bucket: string;

  constructor(client: SupabaseClient, bucket = 'hackmate-contributions') {
    this.client = client;
    this.bucket = bucket;
  }

  async saveFile(
    projectId: string,
    fileId: string,
    fileName: string,
    buffer: Buffer,
    mimeType: string
  ): Promise<StoredFileResult> {
    const safeProjectId = assertSafeIdentifier(projectId, 'projectId');
    const safeFileId = assertSafeIdentifier(fileId, 'fileId');
    const cleanName = sanitizeFileName(fileName);
    const storagePath = `${safeProjectId}/${safeFileId}_${cleanName}`;

    const { error } = await this.client.storage
      .from(this.bucket)
      .upload(storagePath, buffer, {
        contentType: mimeType,
        upsert: false,
      });

    if (error) {
      throw new Error(`Failed to upload file to Supabase Storage: ${error.message}`);
    }

    const hash = crypto.createHash('sha256').update(buffer).digest('hex');

    return {
      storagePath,
      checksum: hash,
      fileSize: buffer.length,
    };
  }

  async getFile(
    projectId: string,
    storagePath: string
  ): Promise<{ buffer: Buffer; mimeType?: string } | null> {
    if (!isScopedStoragePath(projectId, storagePath)) {
      return null;
    }

    const { data, error } = await this.client.storage
      .from(this.bucket)
      .download(storagePath);

    if (error || !data) {
      return null;
    }

    const arrayBuffer = await data.arrayBuffer();
    return {
      buffer: Buffer.from(arrayBuffer),
      mimeType: data.type,
    };
  }

  async deleteFile(projectId: string, storagePath: string): Promise<boolean> {
    if (!isScopedStoragePath(projectId, storagePath)) {
      return false;
    }

    const { error } = await this.client.storage
      .from(this.bucket)
      .remove([storagePath]);

    return !error;
  }
}
