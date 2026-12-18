import { NextRequest } from 'next/server';

/**
 * Safely parses a JSON request body and ensures it is a non-null plain object.
 * Returns null when the body is malformed JSON, null, an array, or a primitive.
 */
export async function parseJsonObject(
  request: NextRequest
): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await request.json();
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Extracts a trimmed non-empty string or returns null if missing/blank/non-string.
 */
export function parseNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Maps project join failures to HTTP 409 when team capacity is reached, otherwise 400.
 */
export function getJoinErrorStatus(err: unknown): number {
  const message = err instanceof Error ? err.message : '';
  return message.toLowerCase().includes('full') ? 409 : 400;
}

/**
 * Sanitizes Content-Type and Content-Disposition header values for file downloads
 * to prevent header injection or malformed quoted filename parameters.
 */
export function sanitizeDownloadHeaders(
  fileName: string,
  mimeType?: string | null
): { contentType: string; contentDisposition: string } {
  const baseName = fileName
    .replace(/[\r\n\x00-\x1f\x7f]/g, '')
    .split(/[\\/]/)
    .pop() || 'download';

  const asciiFallback =
    baseName
      .replace(/["\\;]/g, '_')
      .replace(/[^\x20-\x7e]/g, '_')
      .trim() || 'download';

  const encodedUtf8 = encodeURIComponent(baseName);
  const safeMime = (mimeType || '')
    .replace(/[\r\n\x00-\x1f\x7f]/g, '')
    .trim();

  return {
    contentType: safeMime || 'application/octet-stream',
    contentDisposition: `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`,
  };
}
