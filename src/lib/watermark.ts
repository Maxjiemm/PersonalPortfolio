import { saveAs } from 'file-saver';
import type { WatermarkPreset } from '../types';

export interface ProcessedPreview {
  blob: Blob;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
}

const WATERMARK_TEXT = 'max_with_a_camera';

function loadImageFromSource(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image file'));
    img.src = src;
  });
}

function drawWatermark(ctx: CanvasRenderingContext2D, width: number, height: number, preset: WatermarkPreset): void {
  const shortSide = Math.min(width, height);
  ctx.save();

  if (preset === 'lower-third') {
    const fontSize = Math.max(18, Math.round(shortSide * 0.036));
    const y = Math.round(height * 0.82);
    const centerX = width / 2;

    // Subtle hairline editorial rule above signature
    const ruleWidth = Math.min(width * 0.22, fontSize * 6.5);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = Math.max(1, Math.round(fontSize * 0.04));
    ctx.beginPath();
    ctx.moveTo(centerX - ruleWidth / 2, y - fontSize * 0.95);
    ctx.lineTo(centerX + ruleWidth / 2, y - fontSize * 0.95);
    ctx.stroke();

    ctx.font = `500 ${fontSize}px "Cormorant Garamond", Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
    ctx.shadowBlur = Math.round(fontSize * 0.45);
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.fillText(WATERMARK_TEXT, centerX, y);

    const subSize = Math.max(10, Math.round(fontSize * 0.36));
    ctx.font = `500 ${subSize}px "Manrope", sans-serif`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.fillText('PROOF  ·  DO NOT REDISTRIBUTE', centerX, y + fontSize * 0.85);
  } else if (preset === 'centered') {
    const fontSize = Math.max(24, Math.round(shortSide * 0.052));
    ctx.font = `500 ${fontSize}px "Cormorant Garamond", Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.38)';
    ctx.shadowBlur = Math.round(fontSize * 0.5);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
    ctx.fillText(WATERMARK_TEXT, width / 2, height / 2);
  } else {
    // Diagonal faint repeating studio grid
    const fontSize = Math.max(16, Math.round(shortSide * 0.032));
    ctx.font = `500 ${fontSize}px "Manrope", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.22)';
    ctx.shadowBlur = 4;

    ctx.translate(width / 2, height / 2);
    ctx.rotate(-Math.PI / 6);

    const stepX = Math.max(240, fontSize * 14);
    const stepY = Math.max(140, fontSize * 7.5);
    const diag = Math.hypot(width, height);

    for (let y = -diag; y <= diag; y += stepY) {
      for (let x = -diag; x <= diag; x += stepX) {
        ctx.fillText(WATERMARK_TEXT, x + ((Math.round(y / stepY) % 2) * stepX) / 2, y);
      }
    }
  }

  ctx.restore();
}

function canvasToWebpBlob(canvas: HTMLCanvasElement, quality = 0.82): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode WebP preview'));
          return;
        }
        resolve(blob);
      },
      'image/webp',
      quality
    );
  });
}

/**
 * Generates a watermarked WebP preview (max-width: 1600px, 82% quality)
 * in the browser without modifying the original file.
 */
export async function generateWatermarkedPreview(
  file: File,
  preset: WatermarkPreset = 'lower-third'
): Promise<ProcessedPreview> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageFromSource(objectUrl);
    const originalWidth = img.naturalWidth || img.width;
    const originalHeight = img.naturalHeight || img.height;

    const maxWidth = 1600;
    const scale = originalWidth > maxWidth ? maxWidth / originalWidth : 1;
    const targetWidth = Math.max(1, Math.round(originalWidth * scale));
    const targetHeight = Math.max(1, Math.round(originalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    drawWatermark(ctx, targetWidth, targetHeight, preset);

    const blob = await canvasToWebpBlob(canvas, 0.82);
    return {
      blob,
      width: targetWidth,
      height: targetHeight,
      originalWidth,
      originalHeight,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Optimizes an unwatermarked Portfolio Showcase photograph to crisp WebP (max-width: 2200px, 88% quality).
 */
export async function processPortfolioImage(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageFromSource(objectUrl);
    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;
    const maxWidth = 2200;
    const scale = origW > maxWidth ? maxWidth / origW : 1;
    const width = Math.max(1, Math.round(origW * scale));
    const height = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await canvasToWebpBlob(canvas, 0.88);
    return { blob, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const PREVIEWABLE_CLIENT_IMAGE_RE = /\.(jpe?g|png|webp|avif)$/i;

function canvasToOptimizedBlob(canvas: HTMLCanvasElement, quality = 0.8): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob && webpBlob.size > 0 && webpBlob.type === 'image/webp') {
          resolve(webpBlob);
          return;
        }
        canvas.toBlob(
          (jpegBlob) => {
            if (!jpegBlob || jpegBlob.size === 0) {
              reject(new Error('Failed to encode preview image'));
              return;
            }
            resolve(jpegBlob);
          },
          'image/jpeg',
          Math.min(0.86, quality + 0.04)
        );
      },
      'image/webp',
      quality
    );
  });
}

/**
 * Generates a lightweight unwatermarked WebP preview (max 1600px on the longest edge, 80% quality)
 * for NAS Cloud Drive and Shared Event uploads so grid & click-to-view previews load near-instantly
 * while keeping the original full-resolution file intact for downloads.
 *
 * Returns `null` gracefully for non-images, animated GIFs, unsupported formats (e.g. HEIC on desktop),
 * or files that are already smaller than the preview.
 */
export async function generateNasPreviewImage(
  source: Blob,
  filename: string,
  options?: { maxDimension?: number; quality?: number }
): Promise<{ blob: Blob; width: number; height: number } | null> {
  const mime = (source.type || '').toLowerCase();
  if (mime === 'image/gif' || /\.gif$/i.test(filename)) return null;
  if (!PREVIEWABLE_CLIENT_IMAGE_RE.test(filename) && !/^image\/(jpeg|png|webp|avif)$/.test(mime)) {
    return null;
  }

  const maxDimension = options?.maxDimension ?? 1600;
  const quality = options?.quality ?? 0.8;
  const objectUrl = URL.createObjectURL(source);
  try {
    const img = await loadImageFromSource(objectUrl);
    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;
    if (!origW || !origH) return null;

    const longest = Math.max(origW, origH);
    const scale = longest > maxDimension ? maxDimension / longest : 1;
    const width = Math.max(1, Math.round(origW * scale));
    const height = Math.max(1, Math.round(origH * scale));

    // Skip creating a duplicate preview if the original is already tiny and web-sized
    if (scale === 1 && source.size <= 180 * 1024) {
      return null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await canvasToOptimizedBlob(canvas, quality);
    // Only store the preview if it is meaningfully smaller than the original
    if (blob.size >= source.size * 0.92) {
      return null;
    }

    return { blob, width, height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Downloads a watermarked proof file cleanly.
 * For newly uploaded photos the preview is already baked-in WebP;
 * for seeded demo photos it stamps the gallery's watermark preset on the fly before saving.
 */
export async function downloadWatermarkedProof(
  previewUrl: string,
  originalFilename: string,
  preset: WatermarkPreset = 'lower-third',
  isSeeded = false
): Promise<void> {
  const baseName = originalFilename.replace(/\.[^.]+$/, '');
  const proofFilename = `${baseName}-proof.webp`;

  if (!isSeeded) {
    const res = await fetch(previewUrl);
    if (!res.ok) throw new Error('Unable to download proof image');
    const blob = await res.blob();
    saveAs(blob, proofFilename);
    return;
  }

  const img = await loadImageFromSource(previewUrl);
  const w = Math.min(1600, img.naturalWidth || 1600);
  const h = Math.round(((img.naturalHeight || 1067) / (img.naturalWidth || 1600)) * w);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(img, 0, 0, w, h);
  drawWatermark(ctx, w, h, preset);
  const blob = await canvasToWebpBlob(canvas, 0.84);
  saveAs(blob, proofFilename);
}
