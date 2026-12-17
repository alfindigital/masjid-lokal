import { fail, ok, type Result } from '../../domain/errors';

export const DEFAULT_MAX_IMAGE_BYTES = 102_400;

const DATA_URL_PATTERN = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
const STRICT_BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50] as const;

function hasBytesAt(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (bytes.byteLength < offset + expected.length) return false;
  for (let i = 0; i < expected.length; i += 1) {
    if (bytes[offset + i] !== expected[i]) return false;
  }
  return true;
}

function decodeBase64(base64: string): Uint8Array | null {
  if (base64.length === 0 || base64.length % 4 !== 0 || !STRICT_BASE64_PATTERN.test(base64)) {
    return null;
  }
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function matchesDeclaredMime(mime: string, bytes: Uint8Array): boolean {
  if (mime === 'image/png') {
    return hasBytesAt(bytes, 0, PNG_MAGIC);
  }
  if (mime === 'image/jpeg') {
    return hasBytesAt(bytes, 0, JPEG_MAGIC);
  }
  if (mime === 'image/webp') {
    return hasBytesAt(bytes, 0, RIFF_MAGIC) && hasBytesAt(bytes, 8, WEBP_MAGIC);
  }
  return false;
}

export function validateRasterDataUrl(
  dataUrl: string,
  maxBytes = DEFAULT_MAX_IMAGE_BYTES,
): Result<string> {
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    return fail('VALIDATION_ERROR', 'Batas ukuran gambar tidak valid.');
  }

  const match = DATA_URL_PATTERN.exec(dataUrl);
  if (match === null) {
    return fail(
      'VALIDATION_ERROR',
      'Format gambar harus PNG, JPEG, atau WebP dalam format data URL base64.',
    );
  }

  const mime = match[1];
  const base64 = match[2];
  if (mime === undefined || base64 === undefined) {
    return fail('VALIDATION_ERROR', 'Data gambar tidak valid.');
  }

  const maxBase64Length = Math.ceil(maxBytes / 3) * 4;
  if (base64.length > maxBase64Length) {
    return fail('VALIDATION_ERROR', 'Ukuran gambar melebihi batas maksimal 100 KB.');
  }

  const bytes = decodeBase64(base64);
  if (bytes === null || bytes.byteLength < 1) {
    return fail('VALIDATION_ERROR', 'Isi base64 gambar tidak valid atau kosong.');
  }

  if (bytes.byteLength > maxBytes) {
    return fail('VALIDATION_ERROR', 'Ukuran gambar melebihi batas maksimal 100 KB.');
  }

  if (!matchesDeclaredMime(mime, bytes)) {
    return fail(
      'VALIDATION_ERROR',
      'Isi file gambar tidak sesuai dengan format PNG, JPEG, atau WebP yang diizinkan.',
    );
  }

  return ok(dataUrl);
}
