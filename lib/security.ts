/**
 * Shared Security & File-Protection Utilities
 * Pure Web Standard APIs (Blob, Uint8Array, TextDecoder, Headers) so it runs
 * identically on Cloudflare Workers / Pages Functions and local Node.js Express.
 */

export const MAX_STUDIO_UPLOAD_BYTES = 95 * 1024 * 1024; // 95 MB Cloudflare Workers safe ceiling
export const MAX_NAS_PREVIEW_BYTES = 5 * 1024 * 1024; // 5 MB strict ceiling for generated preview images
export const NAS_CHUNK_THRESHOLD_BYTES = 90 * 1024 * 1024; // Switch to chunked uploads above 90 MB
export const NAS_CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB per chunk (keeps Cloudflare Workers well below 128 MB RAM cap)
export const NAS_MAX_CHUNK_BYTES = 32 * 1024 * 1024; // 32 MB strict server-side ceiling per chunk
export const NAS_MAX_CHUNKED_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB max total file size
export const NAS_MAX_CHUNKS = 300;
export const CHUNK_UPLOAD_ID_RE = /^[a-f0-9]{16,40}$/;

export const ALLOWED_STUDIO_IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif|gif)$/i;
export const ALLOWED_PUBLIC_MEDIA_EXT_RE = /\.(jpe?g|png|webp|gif|heic|heif|mp4|mov|m4v|webm)$/i;

/**
 * Dangerous executable, script, markup, and web-active extensions that must
 * never be uploaded to NAS through web endpoints.
 */
export const BLOCKED_DANGEROUS_EXT_RE =
  /\.(html?|xhtml|svgz?|xml|m?js|cjs|jsx|tsx?|php\d?|phtml|phar|aspx?|jsp|cgi|pl|py|rb|sh|bash|zsh|bat|cmd|ps1|exe|dll|msi|scr|com|vbs|vbe|wsf|wsh|jar|hta|swf|lnk|reg|apk|deb|rpm)$/i;

export const INLINE_SAFE_MIME_RE =
  /^(image\/(jpeg|png|webp|gif|avif|heic|heif)|video\/(mp4|quicktime|x-m4v|webm))$/i;

export const API_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

export interface MagicByteCheckResult {
  ok: boolean;
  detectedType?: string;
  reason?: string;
}

const ASCII_DECODER = new TextDecoder('ascii', { fatal: false });

function bytesMatch(buf: Uint8Array, offset: number, sig: number[]): boolean {
  if (buf.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (buf[offset + i] !== sig[i]) return false;
  }
  return true;
}

function asciiAt(buf: Uint8Array, offset: number, length: number): string {
  if (buf.length < offset + length) return '';
  return ASCII_DECODER.decode(buf.subarray(offset, offset + length));
}

function containsDangerousLeadingPayload(buf: Uint8Array): boolean {
  // Block Windows PE (MZ), Linux ELF, and Mach-O executables
  if (bytesMatch(buf, 0, [0x4d, 0x5a])) return true; // MZ (EXE/DLL)
  if (bytesMatch(buf, 0, [0x7f, 0x45, 0x4c, 0x46])) return true; // ELF
  if (
    bytesMatch(buf, 0, [0xfe, 0xed, 0xfa, 0xce]) ||
    bytesMatch(buf, 0, [0xfe, 0xed, 0xfa, 0xcf]) ||
    bytesMatch(buf, 0, [0xcf, 0xfa, 0xed, 0xfe]) ||
    bytesMatch(buf, 0, [0xce, 0xfa, 0xed, 0xfe])
  ) {
    return true;
  }

  // Strip UTF-8 BOM & leading whitespace, then check for HTML/SVG/XML/PHP/script polyglots
  const sample = ASCII_DECODER.decode(buf.subarray(0, Math.min(buf.length, 256)))
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();

  if (
    sample.startsWith('<!doctype') ||
    sample.startsWith('<html') ||
    sample.startsWith('<svg') ||
    sample.startsWith('<script') ||
    sample.startsWith('<?xml') ||
    sample.startsWith('<?php') ||
    sample.startsWith('#!') ||
    sample.includes('<script') ||
    sample.includes('<html') ||
    sample.includes('<svg')
  ) {
    return true;
  }

  return false;
}

/**
 * Inspects actual binary magic bytes of an uploaded Blob to prevent attackers
 * from disguising HTML, SVG, scripts, or executables as photos or videos.
 */
export async function verifyMediaMagicBytes(
  blob: Blob,
  filename: string,
  mode: 'image-only' | 'image-or-video'
): Promise<MagicByteCheckResult> {
  if (BLOCKED_DANGEROUS_EXT_RE.test(filename)) {
    return { ok: false, reason: 'This file type is blocked for security reasons.' };
  }

  const extRe = mode === 'image-only' ? ALLOWED_STUDIO_IMAGE_EXT_RE : ALLOWED_PUBLIC_MEDIA_EXT_RE;
  if (!extRe.test(filename)) {
    return {
      ok: false,
      reason:
        mode === 'image-only'
          ? 'Only JPG, PNG, WebP, AVIF, and GIF images are allowed.'
          : 'Only photos (JPG, PNG, WebP, GIF, HEIC) and videos (MP4, MOV, M4V, WebM) can be uploaded.',
    };
  }

  const mime = (blob.type || '').toLowerCase().trim();
  if (
    mime &&
    mime !== 'application/octet-stream' &&
    (mime.includes('svg') || mime.includes('html') || mime.includes('script') || mime.includes('xml') || mime.includes('php'))
  ) {
    return { ok: false, reason: 'Blocked potentially unsafe file MIME type.' };
  }

  if (blob.size < 12) {
    return { ok: false, reason: 'File is empty or too small to be valid media.' };
  }

  const head = new Uint8Array(await blob.slice(0, 256).arrayBuffer());
  if (containsDangerousLeadingPayload(head)) {
    return { ok: false, reason: 'File failed binary signature inspection and was rejected.' };
  }

  // 1. JPEG: FF D8 FF
  if (bytesMatch(head, 0, [0xff, 0xd8, 0xff])) {
    return { ok: true, detectedType: 'image/jpeg' };
  }

  // 2. PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytesMatch(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { ok: true, detectedType: 'image/png' };
  }

  // 3. GIF: GIF87a / GIF89a
  const sig6 = asciiAt(head, 0, 6);
  if (sig6 === 'GIF87a' || sig6 === 'GIF89a') {
    return { ok: true, detectedType: 'image/gif' };
  }

  // 4. WebP: RIFF....WEBP
  if (asciiAt(head, 0, 4) === 'RIFF' && asciiAt(head, 8, 4) === 'WEBP') {
    return { ok: true, detectedType: 'image/webp' };
  }

  // 5. ISO Base Media File Format (AVIF, HEIC/HEIF, MP4, MOV, M4V)
  const boxType = asciiAt(head, 4, 4);
  if (boxType === 'ftyp') {
    const majorBrand = asciiAt(head, 8, 4).toLowerCase();
    const compatibleBrands = asciiAt(head, 8, Math.min(48, head.length - 8)).toLowerCase();

    // Still image ISO BMFF brands (AVIF / HEIC / HEIF)
    if (
      majorBrand === 'avif' ||
      majorBrand === 'avis' ||
      compatibleBrands.includes('avif') ||
      majorBrand === 'heic' ||
      majorBrand === 'heix' ||
      majorBrand === 'hevc' ||
      majorBrand === 'hevx' ||
      majorBrand === 'mif1' ||
      majorBrand === 'msf1' ||
      compatibleBrands.includes('heic') ||
      compatibleBrands.includes('mif1')
    ) {
      return { ok: true, detectedType: majorBrand.startsWith('avi') ? 'image/avif' : 'image/heic' };
    }

    // Video ISO BMFF brands (MP4 / MOV / M4V) — only permitted in image-or-video mode
    if (mode === 'image-or-video') {
      return { ok: true, detectedType: majorBrand.startsWith('qt') ? 'video/quicktime' : 'video/mp4' };
    }
    return { ok: false, reason: 'Video files cannot be uploaded to image-only galleries.' };
  }

  // 6. Legacy QuickTime MOV containers (wide/moov/mdat/free/skip atom at offset 4)
  if (
    mode === 'image-or-video' &&
    /\.mov$/i.test(filename) &&
    (boxType === 'moov' || boxType === 'wide' || boxType === 'mdat' || boxType === 'free' || boxType === 'skip')
  ) {
    return { ok: true, detectedType: 'video/quicktime' };
  }

  // 7. WebM / EBML: 1A 45 DF A3
  if (mode === 'image-or-video' && bytesMatch(head, 0, [0x1a, 0x45, 0xdf, 0xa3])) {
    return { ok: true, detectedType: 'video/webm' };
  }

  return {
    ok: false,
    reason: 'File contents do not match a valid image or video signature.',
  };
}

/**
 * Validates admin personal NAS Drive uploads:
 * - Blocks web-active / executable / script file extensions
 * - Enforces hard ceiling (95 MB)
 * - Runs magic-byte inspection whenever the filename claims to be an image or video
 */
export async function validateAdminDriveUpload(blob: Blob, filename: string): Promise<MagicByteCheckResult> {
  if (blob.size <= 0) {
    return { ok: false, reason: 'File is empty.' };
  }
  if (blob.size > MAX_STUDIO_UPLOAD_BYTES) {
    return { ok: false, reason: 'File exceeds the 95 MB upload ceiling.' };
  }
  if (BLOCKED_DANGEROUS_EXT_RE.test(filename)) {
    return { ok: false, reason: 'Executable, script, HTML, and SVG files are blocked for NAS security.' };
  }

  const head = new Uint8Array(await blob.slice(0, 256).arrayBuffer());
  if (containsDangerousLeadingPayload(head)) {
    return { ok: false, reason: 'File content contains blocked executable or HTML/script signatures.' };
  }

  if (ALLOWED_STUDIO_IMAGE_EXT_RE.test(filename) || ALLOWED_PUBLIC_MEDIA_EXT_RE.test(filename)) {
    return verifyMediaMagicBytes(blob, filename, 'image-or-video');
  }

  return { ok: true, detectedType: 'application/octet-stream' };
}

/**
 * Validates a single chunk of a large (>90 MB) Admin NAS Drive upload.
 * Always enforces dangerous-extension blocking and per-chunk size cap, and inspects
 * the binary magic-byte header on chunk 0 so disguised executables/HTML/SVG are rejected immediately.
 */
export async function validateAdminDriveChunk(
  chunkBlob: Blob,
  filename: string,
  chunkIndex: number
): Promise<MagicByteCheckResult> {
  if (chunkBlob.size <= 0) {
    return { ok: false, reason: 'Upload chunk is empty.' };
  }
  if (chunkBlob.size > NAS_MAX_CHUNK_BYTES) {
    return { ok: false, reason: 'Upload chunk exceeds the 32 MB per-chunk ceiling.' };
  }
  if (BLOCKED_DANGEROUS_EXT_RE.test(filename)) {
    return { ok: false, reason: 'Executable, script, HTML, and SVG files are blocked for NAS security.' };
  }

  if (chunkIndex === 0) {
    const head = new Uint8Array(await chunkBlob.slice(0, 256).arrayBuffer());
    if (containsDangerousLeadingPayload(head)) {
      return { ok: false, reason: 'File content contains blocked executable or HTML/script signatures.' };
    }
    if (ALLOWED_STUDIO_IMAGE_EXT_RE.test(filename) || ALLOWED_PUBLIC_MEDIA_EXT_RE.test(filename)) {
      return verifyMediaMagicBytes(chunkBlob, filename, 'image-or-video');
    }
  }

  return { ok: true, detectedType: 'application/octet-stream' };
}

/**
 * Validates an optional companion preview image generated alongside a NAS photo upload.
 * Strictly requires a valid raster image signature (WebP/JPEG/PNG/AVIF) under 5 MB.
 */
export async function validateNasPreviewBlob(blob: Blob): Promise<MagicByteCheckResult> {
  if (blob.size <= 0) {
    return { ok: false, reason: 'Preview image is empty.' };
  }
  if (blob.size > MAX_NAS_PREVIEW_BYTES) {
    return { ok: false, reason: 'Preview image exceeds the 5 MB preview ceiling.' };
  }
  const check = await verifyMediaMagicBytes(blob, 'preview.webp', 'image-only');
  if (!check.ok) {
    return { ok: false, reason: check.reason || 'Preview image failed signature verification.' };
  }
  return check;
}

/**
 * Picks a safe Content-Type and forces attachment download for non-media files
 * so streamed NAS files can never execute scripts in the site's origin.
 */
export function resolveSafeStreamHeaders(params: {
  upstreamContentType: string | null;
  filename: string;
  fallbackMime: string;
  forceDownload: boolean;
}): { contentType: string; disposition: 'inline' | 'attachment' } {
  const upstream = (params.upstreamContentType || '').split(';')[0].trim().toLowerCase();
  let contentType = params.fallbackMime;

  if (
    upstream &&
    upstream !== 'application/octet-stream' &&
    !upstream.includes('html') &&
    !upstream.includes('svg') &&
    !upstream.includes('script') &&
    !upstream.includes('xml')
  ) {
    contentType = upstream;
  }

  // Never allow active web types inline even if somehow present on disk
  if (
    contentType.includes('html') ||
    contentType.includes('svg') ||
    contentType.includes('script') ||
    contentType.includes('xml')
  ) {
    contentType = 'application/octet-stream';
  }

  const canRenderInline = !params.forceDownload && INLINE_SAFE_MIME_RE.test(contentType);
  return {
    contentType,
    disposition: canRenderInline ? 'inline' : 'attachment',
  };
}

/**
 * Extracts a normalized client IP string for rate-limiting buckets.
 */
export function extractClientIpFromHeaders(getHeader: (name: string) => string | null | undefined): string {
  const cfIp = (getHeader('cf-connecting-ip') || '').trim();
  if (cfIp) return cfIp.slice(0, 64);

  const xff = (getHeader('x-forwarded-for') || '').trim();
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }

  const realIp = (getHeader('x-real-ip') || '').trim();
  if (realIp) return realIp.slice(0, 64);

  return 'unknown';
}
