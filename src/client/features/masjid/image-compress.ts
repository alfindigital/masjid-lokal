import { t } from '../../ui/i18n';
export const MAX_IMAGE_BYTES = 102_400;
const MAX_SOURCE_FILE_BYTES = 15 * 1024 * 1024;

const ALLOWED_INPUT_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
]);

const RASTER_DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

export interface CompressImageOptions {
  maxDimension?: number;
  maxBytes?: number;
  fillWhiteBackground?: boolean;
}

export interface CompressedImageResult {
  dataUrl: string;
  mimeType: 'image/png' | 'image/webp' | 'image/jpeg';
  byteLength: number;
  width: number;
  height: number;
}

export function decodedDataUrlBytes(dataUrl: string): number | null {
  const match = RASTER_DATA_URL_RE.exec(dataUrl);
  if (match === null) return null;
  const base64 = match[2];
  if (base64 === undefined || base64.length === 0 || base64.length % 4 !== 0) {
    return null;
  }
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length / 4) * 3 - padding;
}

export function isAllowedRasterUploadMime(mimeType: string, fileName = ''): boolean {
  const lowerMime = mimeType.trim().toLowerCase();
  const lowerName = fileName.trim().toLowerCase();
  if (lowerMime === 'image/svg+xml' || lowerName.endsWith('.svg') || lowerName.endsWith('.svgz')) {
    return false;
  }
  if (lowerMime === '') {
    return /\.(png|jpe?g|webp|gif|bmp|avif)$/.test(lowerName);
  }
  return ALLOWED_INPUT_MIME.has(lowerMime);
}

async function looksLikeSvgOrText(file: File): Promise<boolean> {
  const sample = new Uint8Array(await file.slice(0, 128).arrayBuffer());
  if (sample.byteLength === 0) return true;
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(sample).trimStart().toLowerCase();
  return headText.startsWith('<svg') || headText.startsWith('<?xml') || headText.startsWith('<!doctype svg');
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      if (img.naturalWidth < 1 || img.naturalHeight < 1) {
        reject(new Error(t("Dimensi gambar tidak valid atau file rusak.", "Invalid dimensions or corrupt image.")));
        return;
      }
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(t("File bukan gambar yang valid atau gambar rusak.", "Invalid or corrupt image.")));
    };
    img.src = objectUrl;
  });
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: 'image/png' | 'image/webp' | 'image/jpeg',
  quality?: number,
): CompressedImageResult | null {
  const dataUrl = quality === undefined ? canvas.toDataURL(mimeType) : canvas.toDataURL(mimeType, quality);
  const match = RASTER_DATA_URL_RE.exec(dataUrl);
  if (match === null) return null;
  const actualMime = match[1] as 'image/png' | 'image/webp' | 'image/jpeg';
  const byteLength = decodedDataUrlBytes(dataUrl);
  if (byteLength === null || byteLength < 1) return null;
  return {
    dataUrl,
    mimeType: actualMime,
    byteLength,
    width: canvas.width,
    height: canvas.height,
  };
}

/**
 * Compresses and re-encodes an uploaded image locally via <canvas> into
 * image/webp or image/png <= 100 KB (102_400 decoded bytes), stepping down
 * dimensions and quality if needed. Rejects SVG, non-image, and corrupt files.
 */
export async function compressImageToDataUrl(
  file: File,
  options: CompressImageOptions = {},
): Promise<CompressedImageResult> {
  const maxDimension = options.maxDimension ?? 640;
  const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;
  const fillWhiteBackground = options.fillWhiteBackground ?? false;

  if (file.size < 1) {
    throw new Error(t("File gambar kosong atau tidak dapat dibaca.", "Empty or unreadable image."));
  }
  if (file.size > MAX_SOURCE_FILE_BYTES) {
    throw new Error(t("Ukuran file sumber melebihi 15 MB. Pilih gambar yang lebih kecil.", "Choose a file under 15 MB."));
  }
  if (!isAllowedRasterUploadMime(file.type, file.name)) {
    throw new Error(t("Format harus berupa gambar PNG, JPEG, atau WebP (SVG tidak diizinkan).", "Use PNG, JPEG or WebP."));
  }
  if (await looksLikeSvgOrText(file)) {
    throw new Error(t("Isi file bukan gambar raster yang valid (SVG/teks ditolak).", "Invalid raster image. SVG and text are not supported."));
  }

  const image = await loadImageFromFile(file);
  const longestSide = Math.max(image.naturalWidth, image.naturalHeight);
  const baseScale = longestSide > maxDimension ? maxDimension / longestSide : 1;
  const scaleFactors = [1, 0.82, 0.65, 0.5, 0.36, 0.25];
  const webpQualities = [0.9, 0.8, 0.68, 0.55, 0.42];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    throw new Error(t("Canvas 2D tidak tersedia pada browser ini.", "Canvas unavailable."));
  }

  for (const factor of scaleFactors) {
    const scale = baseScale * factor;
    const width = Math.max(16, Math.round(image.naturalWidth * scale));
    const height = Math.max(16, Math.round(image.naturalHeight * scale));
    canvas.width = width;
    canvas.height = height;

    ctx.clearRect(0, 0, width, height);
    if (fillWhiteBackground) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(image, 0, 0, width, height);

    // Try lossless PNG first at current dimension; keep if within budget
    const pngAttempt = encodeCanvas(canvas, 'image/png');
    if (pngAttempt !== null && pngAttempt.byteLength <= maxBytes) {
      return pngAttempt;
    }

    // Step down WebP quality
    for (const quality of webpQualities) {
      const webpAttempt = encodeCanvas(canvas, 'image/webp', quality);
      if (webpAttempt !== null && webpAttempt.byteLength <= maxBytes) {
        return webpAttempt;
      }
    }
  }

  throw new Error(
    t("Gambar tidak dapat dikompres hingga di bawah 100 KB. Gunakan gambar dengan detail lebih sederhana.", "Cannot compress below 100 KB."),
  );
}
