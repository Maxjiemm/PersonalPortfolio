/**
 * Cloudflare Pages Functions API for max_with_a_camera
 * Catch-all route: /functions/api/[[route]].ts
 *
 * Uses native Web Crypto API (zero Node-only dependencies):
 * - D1 SQLite with parameterized prepared statements
 * - R2 S3-compatible AWS Signature v4 presigned PUT & GET URLs
 * - HTTP-only signed HMAC-SHA256 JWT cookies + PBKDF2 password/PIN hashing
 */

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta: Record<string, unknown> }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<T[]>;
}

interface R2Bucket {
  delete(keys: string | string[]): Promise<void>;
  get(key: string): Promise<{ body: ReadableStream | null; httpMetadata?: { contentType?: string } } | null>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<{
    objects: Array<{ key: string; size: number; uploaded?: Date }>;
    truncated: boolean;
    cursor?: string;
  }>;
}

export interface Env {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  ADMIN_PASSWORD?: string;
  JWT_SECRET?: string;
  R2_ACCOUNT_ID?: string;
  R2_BUCKET_NAME?: string;
  R2_PUBLIC_URL?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  BOOKING_NOTIFY_EMAIL?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
  params: { route?: string[] };
}

const TEN_GB_BYTES = 10 * 1024 * 1024 * 1024;
const ADMIN_COOKIE_NAME = 'mwac_admin_session';
const DEFAULT_BOOKING_NOTIFY_EMAIL = 'maxim.klinkhamer@gmail.com';
const DEFAULT_RESEND_FROM = 'max_with_a_camera <onboarding@resend.dev>';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_BOOKING_STATUSES = new Set(['new', 'replied', 'booked', 'archived']);
const encoder = new TextEncoder();

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendBookingNotificationEmail(
  env: Env,
  booking: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    shootType: string;
    preferredDate: string;
    notes: string;
  }
): Promise<'sent' | 'not_configured' | 'failed'> {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return 'not_configured';

  const toEmail = env.BOOKING_NOTIFY_EMAIL?.trim() || DEFAULT_BOOKING_NOTIFY_EMAIL;
  const fromEmail = env.RESEND_FROM_EMAIL?.trim() || DEFAULT_RESEND_FROM;
  const fullName = [booking.firstName, booking.lastName].filter(Boolean).join(' ');
  const safeSubjectName = fullName.replace(/[\r\n]+/g, ' ').slice(0, 80);
  const safeSubjectType = booking.shootType ? ` (${booking.shootType.replace(/[\r\n]+/g, ' ').slice(0, 40)})` : '';
  const subject = `New Booking Inquiry — ${safeSubjectName}${safeSubjectType}`;

  const textLines = [
    `New photography booking inquiry on max_with_a_camera`,
    ``,
    `Name: ${fullName}`,
    `Email: ${booking.email}`,
    booking.phone ? `Phone: ${booking.phone}` : null,
    booking.shootType ? `Shoot Type: ${booking.shootType}` : null,
    booking.preferredDate ? `Preferred Date: ${booking.preferredDate}` : null,
    ``,
    `Project Notes:`,
    booking.notes || '(No additional notes provided)',
    ``,
    `Reply directly to this email to respond to ${booking.firstName}.`,
  ].filter((line): line is string => line !== null);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #181715; max-width: 600px; margin: 0 auto; padding: 24px; background: #FAF8F5; border: 1px solid #E6E0D6;">
      <p style="font-size: 12px; color: #6E685F; margin: 0 0 8px 0;">max_with_a_camera · New Booking Inquiry</p>
      <h2 style="font-family: Georgia, serif; font-weight: 500; font-size: 24px; margin: 0 0 20px 0;">${escapeHtml(fullName)}</h2>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px; margin-bottom: 20px;">
        <tr><td style="padding: 8px 0; color: #6E685F; width: 130px; border-bottom: 1px solid #E6E0D6;">Email</td><td style="padding: 8px 0; border-bottom: 1px solid #E6E0D6;"><a href="mailto:${escapeHtml(booking.email)}" style="color: #181715;">${escapeHtml(booking.email)}</a></td></tr>
        ${booking.phone ? `<tr><td style="padding: 8px 0; color: #6E685F; border-bottom: 1px solid #E6E0D6;">Phone</td><td style="padding: 8px 0; border-bottom: 1px solid #E6E0D6;">${escapeHtml(booking.phone)}</td></tr>` : ''}
        ${booking.shootType ? `<tr><td style="padding: 8px 0; color: #6E685F; border-bottom: 1px solid #E6E0D6;">Shoot Type</td><td style="padding: 8px 0; border-bottom: 1px solid #E6E0D6;">${escapeHtml(booking.shootType)}</td></tr>` : ''}
        ${booking.preferredDate ? `<tr><td style="padding: 8px 0; color: #6E685F; border-bottom: 1px solid #E6E0D6;">Preferred Date</td><td style="padding: 8px 0; border-bottom: 1px solid #E6E0D6;">${escapeHtml(booking.preferredDate)}</td></tr>` : ''}
      </table>
      <div style="background: #FFFFFF; border: 1px solid #E6E0D6; padding: 16px; font-size: 14px; line-height: 1.6; white-space: pre-wrap;">${escapeHtml(booking.notes || 'No additional notes provided.')}</div>
      <p style="font-size: 12px; color: #6E685F; margin: 20px 0 0 0;">Hit Reply to respond directly to ${escapeHtml(booking.firstName)} (${escapeHtml(booking.email)}).</p>
    </div>
  `;

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        reply_to: booking.email.replace(/[\r\n]+/g, ''),
        subject,
        html,
        text: textLines.join('\n'),
      }),
    });
    return response.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

// ---------------------------------------------------------------------------
// Utility & Crypto Helpers (Web Crypto API)
// ---------------------------------------------------------------------------

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function toHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64Url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? encoder.encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function randomHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

function sanitizeSlug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function sanitizeFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() || 'photo.jpg';
  return base.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 140) || 'photo.jpg';
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const raw = typeof data === 'string' ? encoder.encode(data) : data;
  const bytes = new Uint8Array(raw.byteLength);
  bytes.set(raw);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return toHex(hash);
}

async function hmacSha256(keyBytes: Uint8Array | string, data: string): Promise<Uint8Array<ArrayBuffer>> {
  const src = typeof keyBytes === 'string' ? encoder.encode(keyBytes) : keyBytes;
  const rawKey = new Uint8Array(src.byteLength);
  rawKey.set(src);
  const key = await crypto.subtle.importKey('raw', rawKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return new Uint8Array(sig);
}

async function hashSecret(secret: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2$${toHex(salt)}$${toHex(derived)}`;
}

async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const saltHex = parts[1];
  const expectedHex = parts[2];
  const salt = new Uint8Array(saltHex.match(/.{1,2}/g)?.map((b) => parseInt(b, 16)) || []);
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return constantTimeEqual(toHex(derived), expectedHex);
}

// ---------------------------------------------------------------------------
// JWT Cookie Auth (Web Crypto HMAC-SHA256)
// ---------------------------------------------------------------------------

let ephemeralJwtSecret: string | null = null;
function getJwtSecret(env: Env): string {
  if (env.JWT_SECRET && env.JWT_SECRET.trim().length >= 16) {
    return env.JWT_SECRET.trim();
  }
  if (!ephemeralJwtSecret) {
    ephemeralJwtSecret = randomHex(32);
  }
  return ephemeralJwtSecret;
}

async function signJwt(payload: Record<string, unknown>, env: Env, ttlSeconds = 60 * 60 * 24 * 7): Promise<string> {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = toBase64Url(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds }));
  const unsigned = `${header}.${body}`;
  const sig = await hmacSha256(getJwtSecret(env), unsigned);
  return `${unsigned}.${toBase64Url(sig)}`;
}

async function verifyJwt(token: string, env: Env): Promise<Record<string, unknown> | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expectedSig = toBase64Url(await hmacSha256(getJwtSecret(env), `${header}.${body}`));
    if (!constantTimeEqual(sig, expectedSig)) return null;
    const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as Record<string, unknown>;
    if (typeof decoded.exp !== 'number' || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function buildAdminCookie(token: string, maxAgeSeconds: number): string {
  return `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None; Partitioned`;
}

function getBearerToken(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function isAdminAuthenticated(request: Request, env: Env): Promise<boolean> {
  const bearer = getBearerToken(request);
  if (bearer) {
    const payload = await verifyJwt(bearer, env);
    if (payload && payload.role === 'admin') return true;
  }
  const cookies = parseCookies(request.headers.get('Cookie'));
  const token = cookies[ADMIN_COOKIE_NAME];
  if (!token) return false;
  const payload = await verifyJwt(token, env);
  return Boolean(payload && payload.role === 'admin');
}

function verifyCsrfHeader(request: Request): boolean {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (getBearerToken(request)) return true;
  if (request.headers.get('X-Requested-With') === 'XMLHttpRequest') return true;
  const origin = request.headers.get('Origin');
  const host = request.headers.get('X-Forwarded-Host') || request.headers.get('Host');
  if (origin && host) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Cloudflare R2 AWS Signature v4 Presigned URL Generator (Pure Web Crypto)
// ---------------------------------------------------------------------------

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

async function createR2PresignedUrl(
  env: Env,
  method: 'GET' | 'PUT',
  objectKey: string,
  expiresSeconds: number,
  extraQuery: Record<string, string> = {}
): Promise<string> {
  const accountId = env.R2_ACCOUNT_ID?.trim();
  const bucket = env.R2_BUCKET_NAME?.trim() || 'max-with-a-camera-media';
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim();

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error('Missing R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, or R2_SECRET_ACCESS_KEY secrets.');
  }

  const host = `${accountId}.r2.cloudflarestorage.com`;
  const region = 'auto';
  const service = 's3';

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  const encodedKey = objectKey
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
  const canonicalUri = `/${encodeRfc3986(bucket)}/${encodedKey}`;

  const queryEntries: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'host',
    ...extraQuery,
  };

  const canonicalQuery = Object.keys(queryEntries)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryEntries[k])}`)
    .join('&');

  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, 'host', 'UNSIGNED-PAYLOAD'].join('\n');

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, await sha256Hex(canonicalRequest)].join('\n');

  const kDate = await hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

function getPreviewUrl(env: Env, key: string): string {
  if (key.startsWith('/')) return key;
  const base = (env.R2_PUBLIC_URL || '').replace(/\/+$/, '');
  if (base) {
    return `${base}/${key}`;
  }
  return `/api/media/${key}`;
}

function safeParseArray(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Main Pages Function Entrypoint
// ---------------------------------------------------------------------------

export const onRequest = async (context: PagesContext): Promise<Response> => {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/^\/api/, '') || '/';
  const method = request.method.toUpperCase();

  try {
    // Public R2 preview fallback proxy if R2_PUBLIC_URL isn't set
    if (method === 'GET' && pathname.startsWith('/media/previews/')) {
      const key = pathname.replace(/^\/media\//, '');
      if (key.includes('..') || !key.startsWith('previews/')) {
        return json({ error: 'Invalid media key' }, 400);
      }
      const obj = await env.MEDIA_BUCKET.get(key);
      if (!obj || !obj.body) return new Response('Not found', { status: 404 });
      return new Response(obj.body, {
        headers: {
          'Content-Type': obj.httpMetadata?.contentType || 'image/webp',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    }

    if (method === 'GET' && pathname.startsWith('/media/portfolio/')) {
      const key = pathname.replace(/^\/media\//, '');
      if (key.includes('..') || !key.startsWith('portfolio/')) {
        return json({ error: 'Invalid media key' }, 400);
      }
      const obj = await env.MEDIA_BUCKET.get(key);
      if (!obj || !obj.body) return new Response('Not found', { status: 404 });
      return new Response(obj.body, {
        headers: {
          'Content-Type': obj.httpMetadata?.contentType || 'image/webp',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    }

    // -----------------------------------------------------------------------
    // Public Portfolio Showcase
    // -----------------------------------------------------------------------
    if (method === 'GET' && pathname === '/portfolio') {
      const { results } = await env.DB.prepare(
        `SELECT id, title, client_name, category, location, year, image_key, width, height, size_bytes, sort_order, priority, featured, is_seeded
         FROM portfolio_items ORDER BY priority DESC, featured DESC, sort_order ASC, created_at DESC`
      ).all<Record<string, unknown>>();

      return json({
        items: results.map((r) => ({
          id: r.id,
          title: r.title,
          clientName: r.client_name || '',
          category: r.category,
          location: r.location || '',
          year: r.year,
          imageKey: r.image_key,
          imageUrl: getPreviewUrl(env, String(r.image_key)),
          width: r.width,
          height: r.height,
          sizeBytes: r.size_bytes,
          sortOrder: r.sort_order,
          priority: Number(r.priority || 0),
          featured: Boolean(r.featured),
          isSeeded: Boolean(r.is_seeded),
        })),
      });
    }

    // -----------------------------------------------------------------------
    // Listed Active Client Galleries (Directory)
    // -----------------------------------------------------------------------
    if (method === 'GET' && pathname === '/galleries/listed') {
      const { results } = await env.DB.prepare(
        `SELECT g.id, g.slug, g.title, g.client_name, g.shoot_date, g.hero_layout, g.hero_photo_ids,
                g.access_pin_hash, g.allow_proof_download, g.watermark_preset,
                (SELECT COUNT(*) FROM photos p WHERE p.gallery_id = g.id) AS photo_count,
                (SELECT p.preview_key FROM photos p WHERE p.gallery_id = g.id ORDER BY p.sort_order ASC LIMIT 1) AS first_preview_key
         FROM galleries g
         WHERE g.is_listed = 1
         ORDER BY g.shoot_date DESC, g.created_at DESC`
      ).all<Record<string, unknown>>();

      return json({
        galleries: results.map((g) => ({
          id: g.id,
          slug: g.slug,
          title: g.title,
          clientName: g.client_name,
          shootDate: g.shoot_date,
          heroLayout: g.hero_layout,
          hasPin: Boolean(g.access_pin_hash),
          photoCount: Number(g.photo_count || 0),
          coverUrl: g.first_preview_key ? getPreviewUrl(env, String(g.first_preview_key)) : null,
        })),
      });
    }

    // -----------------------------------------------------------------------
    // Stage 1: Proofing Gallery (/api/galleries/:slug)
    // -----------------------------------------------------------------------
    const pinVerifyMatch = pathname.match(/^\/galleries\/([a-z0-9-]+)\/verify-pin$/);
    if (method === 'POST' && pinVerifyMatch) {
      const slug = pinVerifyMatch[1];
      const body = (await request.json().catch(() => ({}))) as { pin?: string };
      const pin = String(body.pin || '').trim();
      const gallery = await env.DB.prepare('SELECT id, access_pin_hash FROM galleries WHERE slug = ?').bind(slug).first<{
        id: string;
        access_pin_hash: string | null;
      }>();
      if (!gallery) return json({ error: 'Gallery not found' }, 404);
      if (!gallery.access_pin_hash) return json({ verified: true });

      const ok = await verifySecret(pin, gallery.access_pin_hash);
      if (!ok) return json({ error: 'Incorrect access PIN' }, 401);

      const pinToken = await signJwt({ role: 'gallery_pin', galleryId: gallery.id }, env, 60 * 60 * 24);
      return json({ verified: true, pinToken });
    }

    const gallerySlugMatch = pathname.match(/^\/galleries\/([a-z0-9-]+)$/);
    if (method === 'GET' && gallerySlugMatch) {
      const slug = gallerySlugMatch[1];
      const sessionId = (request.headers.get('X-Session-Id') || '').trim().slice(0, 80);
      const pinTokenHeader = (request.headers.get('X-Gallery-Pin-Token') || '').trim();

      const g = await env.DB.prepare(
        `SELECT id, slug, title, client_name, shoot_date, hero_layout, hero_photo_ids,
                access_pin_hash, allow_proof_download, watermark_preset
         FROM galleries WHERE slug = ?`
      )
        .bind(slug)
        .first<Record<string, unknown>>();

      if (!g) return json({ error: 'Gallery not found' }, 404);

      const hasPin = Boolean(g.access_pin_hash);
      let pinAuthorized = !hasPin;
      if (hasPin) {
        if (await isAdminAuthenticated(request, env)) {
          pinAuthorized = true;
        } else if (pinTokenHeader) {
          const decoded = await verifyJwt(pinTokenHeader, env);
          if (decoded && decoded.role === 'gallery_pin' && decoded.galleryId === g.id) {
            pinAuthorized = true;
          }
        }
      }

      const baseGallery = {
        id: String(g.id),
        slug: String(g.slug),
        title: String(g.title),
        clientName: String(g.client_name),
        shootDate: String(g.shoot_date),
        heroLayout: String(g.hero_layout),
        heroPhotoIds: safeParseArray(g.hero_photo_ids),
        allowProofDownload: Boolean(g.allow_proof_download),
        watermarkPreset: String(g.watermark_preset),
      };

      if (!pinAuthorized) {
        return json({ requiresPin: true, gallery: baseGallery, photos: [] });
      }

      // Best-effort client view logging (deduplicated within 10s per session)
      try {
        const viewerSession = sessionId || 'anonymous';
        const recentView = await env.DB.prepare(
          `SELECT id FROM gallery_views
           WHERE gallery_id = ? AND session_id = ? AND view_type = 'proofing'
             AND viewed_at >= datetime('now', '-10 seconds')
           LIMIT 1`
        )
          .bind(g.id, viewerSession)
          .first();
        if (!recentView) {
          await env.DB.prepare(
            `INSERT INTO gallery_views (id, gallery_id, session_id, view_type, viewed_at)
             VALUES (?, ?, ?, 'proofing', datetime('now'))`
          )
            .bind(randomHex(12), g.id, viewerSession)
            .run();
        }
      } catch {
        // Ignore if gallery_views table has not been migrated on remote D1 yet
      }

      const { results: photoRows } = await env.DB.prepare(
        `SELECT id, gallery_id, original_filename, preview_key, width, height, sort_order, is_seeded
         FROM photos WHERE gallery_id = ? ORDER BY sort_order ASC, created_at ASC`
      )
        .bind(g.id)
        .all<Record<string, unknown>>();

      const { results: reactionRows } = await env.DB.prepare(
        `SELECT r.photo_id, r.session_id, r.reaction
         FROM photo_reactions r
         INNER JOIN photos p ON p.id = r.photo_id
         WHERE p.gallery_id = ?`
      )
        .bind(g.id)
        .all<{ photo_id: string; session_id: string; reaction: 'like' | 'dislike' }>();

      const { results: commentRows } = await env.DB.prepare(
        `SELECT c.id, c.photo_id, c.author_name, c.body, c.created_at
         FROM photo_comments c
         INNER JOIN photos p ON p.id = c.photo_id
         WHERE p.gallery_id = ?
         ORDER BY c.created_at ASC`
      )
        .bind(g.id)
        .all<{ id: string; photo_id: string; author_name: string; body: string; created_at: string }>();

      const photos = photoRows.map((p) => {
        const pid = String(p.id);
        let likesCount = 0;
        let dislikesCount = 0;
        let userReaction: 'like' | 'dislike' | null = null;
        for (const r of reactionRows) {
          if (r.photo_id !== pid) continue;
          if (r.reaction === 'like') likesCount++;
          if (r.reaction === 'dislike') dislikesCount++;
          if (sessionId && r.session_id === sessionId) userReaction = r.reaction;
        }
        return {
          id: pid,
          galleryId: String(p.gallery_id),
          originalFilename: String(p.original_filename),
          previewUrl: getPreviewUrl(env, String(p.preview_key)),
          width: Number(p.width || 1600),
          height: Number(p.height || 1067),
          sortOrder: Number(p.sort_order || 0),
          likesCount,
          dislikesCount,
          userReaction,
          isSeeded: Boolean(p.is_seeded),
          comments: commentRows
            .filter((c) => c.photo_id === pid)
            .map((c) => ({
              id: c.id,
              photoId: c.photo_id,
              authorName: c.author_name,
              body: c.body,
              createdAt: c.created_at,
            })),
        };
      });

      return json({ requiresPin: false, gallery: baseGallery, photos });
    }

    // -----------------------------------------------------------------------
    // Photo Reaction (Like / Dislike — Mutually Exclusive per Session)
    // -----------------------------------------------------------------------
    const reactionMatch = pathname.match(/^\/photos\/([a-zA-Z0-9_-]+)\/reaction$/);
    if (method === 'POST' && reactionMatch) {
      const photoId = reactionMatch[1];
      const body = (await request.json().catch(() => ({}))) as { sessionId?: string; reaction?: 'like' | 'dislike' | null };
      const sessionId = String(body.sessionId || '').trim().slice(0, 80);
      if (!sessionId) return json({ error: 'Missing sessionId' }, 400);

      const exists = await env.DB.prepare('SELECT id FROM photos WHERE id = ?').bind(photoId).first();
      if (!exists) return json({ error: 'Photo not found' }, 404);

      if (body.reaction === 'like' || body.reaction === 'dislike') {
        await env.DB.prepare(
          `INSERT INTO photo_reactions (id, photo_id, session_id, reaction, updated_at)
           VALUES (?, ?, ?, ?, datetime('now'))
           ON CONFLICT(photo_id, session_id) DO UPDATE SET reaction = excluded.reaction, updated_at = datetime('now')`
        )
          .bind(randomHex(12), photoId, sessionId, body.reaction)
          .run();
      } else {
        await env.DB.prepare('DELETE FROM photo_reactions WHERE photo_id = ? AND session_id = ?')
          .bind(photoId, sessionId)
          .run();
      }

      const counts = await env.DB.prepare(
        `SELECT
           SUM(CASE WHEN reaction = 'like' THEN 1 ELSE 0 END) AS likes,
           SUM(CASE WHEN reaction = 'dislike' THEN 1 ELSE 0 END) AS dislikes
         FROM photo_reactions WHERE photo_id = ?`
      )
        .bind(photoId)
        .first<{ likes: number | null; dislikes: number | null }>();

      return json({
        photoId,
        userReaction: body.reaction === 'like' || body.reaction === 'dislike' ? body.reaction : null,
        likesCount: Number(counts?.likes || 0),
        dislikesCount: Number(counts?.dislikes || 0),
      });
    }

    // -----------------------------------------------------------------------
    // Named Photo Comments
    // -----------------------------------------------------------------------
    const commentMatch = pathname.match(/^\/photos\/([a-zA-Z0-9_-]+)\/comments$/);
    if (method === 'POST' && commentMatch) {
      const photoId = commentMatch[1];
      const body = (await request.json().catch(() => ({}))) as { authorName?: string; body?: string };
      const authorName = String(body.authorName || '').trim().slice(0, 80);
      const commentBody = String(body.body || '').trim().slice(0, 1200);
      if (!authorName || !commentBody) {
        return json({ error: 'Name and comment text are required' }, 400);
      }

      const exists = await env.DB.prepare('SELECT id FROM photos WHERE id = ?').bind(photoId).first();
      if (!exists) return json({ error: 'Photo not found' }, 404);

      const id = randomHex(12);
      const createdAt = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO photo_comments (id, photo_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)`
      )
        .bind(id, photoId, authorName, commentBody, createdAt)
        .run();

      return json({ comment: { id, photoId, authorName, body: commentBody, createdAt } }, 201);
    }

    // -----------------------------------------------------------------------
    // Stage 2: Clean Unwatermarked Delivery (/api/deliver/:deliveryToken)
    // -----------------------------------------------------------------------
    const deliverMatch = pathname.match(/^\/deliver\/([a-zA-Z0-9_-]+)$/);
    if (method === 'GET' && deliverMatch) {
      const token = deliverMatch[1];
      const g = await env.DB.prepare(
        `SELECT id, slug, title, client_name, shoot_date, hero_layout, hero_photo_ids, delivery_scope
         FROM galleries WHERE delivery_token = ?`
      )
        .bind(token)
        .first<Record<string, unknown>>();

      if (!g) return json({ error: 'Delivery link is invalid or has been revoked' }, 404);

      try {
        const deliverySession = (request.headers.get('X-Session-Id') || '').trim().slice(0, 80) || 'anonymous';
        const recentDeliveryView = await env.DB.prepare(
          `SELECT id FROM gallery_views
           WHERE gallery_id = ? AND session_id = ? AND view_type = 'delivery'
             AND viewed_at >= datetime('now', '-10 seconds')
           LIMIT 1`
        )
          .bind(g.id, deliverySession)
          .first();
        if (!recentDeliveryView) {
          await env.DB.prepare(
            `INSERT INTO gallery_views (id, gallery_id, session_id, view_type, viewed_at)
             VALUES (?, ?, ?, 'delivery', datetime('now'))`
          )
            .bind(randomHex(12), g.id, deliverySession)
            .run();
        }
      } catch {
        // Ignore if gallery_views table has not been migrated on remote D1 yet
      }

      const scope = String(g.delivery_scope || 'liked');
      const photoQuery =
        scope === 'liked'
          ? `SELECT DISTINCT p.id, p.gallery_id, p.original_filename, p.preview_key, p.original_key,
                    p.width, p.height, p.original_size_bytes, p.sort_order
             FROM photos p
             INNER JOIN photo_reactions r ON r.photo_id = p.id AND r.reaction = 'like'
             WHERE p.gallery_id = ?
             ORDER BY p.sort_order ASC`
          : `SELECT id, gallery_id, original_filename, preview_key, original_key,
                    width, height, original_size_bytes, sort_order
             FROM photos
             WHERE gallery_id = ?
             ORDER BY sort_order ASC`;

      const { results: photoRows } = await env.DB.prepare(photoQuery).bind(g.id).all<Record<string, unknown>>();

      const photos = await Promise.all(
        photoRows.map(async (p) => {
          const origKey = String(p.original_key);
          const originalUrl = origKey.startsWith('/')
            ? origKey
            : await createR2PresignedUrl(env, 'GET', origKey, 3600, {
                'response-content-disposition': `attachment; filename="${sanitizeFilename(String(p.original_filename))}"`,
              });
          return {
            id: String(p.id),
            galleryId: String(p.gallery_id),
            originalFilename: String(p.original_filename),
            originalUrl,
            previewUrl: originalUrl,
            width: Number(p.width || 1600),
            height: Number(p.height || 1067),
            originalSizeBytes: Number(p.original_size_bytes || 0),
            sortOrder: Number(p.sort_order || 0),
          };
        })
      );

      return json({
        gallery: {
          id: String(g.id),
          slug: String(g.slug),
          title: String(g.title),
          clientName: String(g.client_name),
          shootDate: String(g.shoot_date),
          heroLayout: String(g.hero_layout),
          heroPhotoIds: safeParseArray(g.hero_photo_ids),
          deliveryScope: scope,
        },
        photos,
      });
    }

    // Public Booking Inquiry Submission
    if (method === 'POST' && pathname === '/bookings') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      if (typeof body.website === 'string' && body.website.trim().length > 0) {
        return json({ id: randomHex(8), emailStatus: 'not_configured' }, 201);
      }

      const firstName = String(body.firstName || '').trim().slice(0, 80);
      const lastName = String(body.lastName || '').trim().slice(0, 80);
      const email = String(body.email || '').trim().slice(0, 160);
      const phone = String(body.phone || '').trim().slice(0, 40);
      const shootType = String(body.shootType || '').trim().slice(0, 60);
      const preferredDateRaw = String(body.preferredDate || '').trim().slice(0, 32);
      const preferredDate = preferredDateRaw && /^\d{4}-\d{2}-\d{2}$/.test(preferredDateRaw) ? preferredDateRaw : '';
      const notes = String(body.notes || '').trim().slice(0, 4000);

      if (!firstName) return json({ error: 'First name is required' }, 400);
      if (!email || !EMAIL_REGEX.test(email) || /[\r\n]/.test(email)) {
        return json({ error: 'Please enter a valid email address' }, 400);
      }

      const id = randomHex(12);
      await env.DB.prepare(
        `INSERT INTO bookings (id, first_name, last_name, email, phone, shoot_type, preferred_date, notes, status, email_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', 'not_configured', datetime('now'), datetime('now'))`
      )
        .bind(id, firstName, lastName, email, phone, shootType, preferredDate, notes)
        .run();

      const emailStatus = await sendBookingNotificationEmail(env, {
        id,
        firstName,
        lastName,
        email,
        phone,
        shootType,
        preferredDate,
        notes,
      });

      await env.DB.prepare("UPDATE bookings SET email_status = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(emailStatus, id)
        .run();

      return json({ id, emailStatus }, 201);
    }

    // -----------------------------------------------------------------------
    // Admin Auth Endpoints
    // -----------------------------------------------------------------------
    if (method === 'GET' && pathname === '/admin/auth/status') {
      const authenticated = await isAdminAuthenticated(request, env);
      const envPasswordConfigured = Boolean(env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.trim().length > 0);
      const storedRow = await env.DB.prepare('SELECT value FROM admin_settings WHERE key = ?')
        .bind('admin_password_hash')
        .first<{ value: string }>();
      return json({
        authenticated,
        envPasswordConfigured,
        needsSetup: !envPasswordConfigured && !storedRow,
      });
    }

    if (method === 'POST' && pathname === '/admin/auth/setup') {
      if (!verifyCsrfHeader(request)) return json({ error: 'Invalid request origin' }, 403);
      if (env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.trim().length > 0) {
        return json({ error: 'Admin password is already configured via environment secret' }, 409);
      }
      const existing = await env.DB.prepare('SELECT value FROM admin_settings WHERE key = ?')
        .bind('admin_password_hash')
        .first();
      if (existing) {
        return json({ error: 'Admin password has already been claimed' }, 409);
      }
      const body = (await request.json().catch(() => ({}))) as { password?: string };
      const password = String(body.password || '');
      if (password.length < 8) {
        return json({ error: 'Choose an admin password of at least 8 characters' }, 400);
      }
      const hashed = await hashSecret(password);
      await env.DB.prepare(
        `INSERT INTO admin_settings (key, value, updated_at) VALUES ('admin_password_hash', ?, datetime('now'))`
      )
        .bind(hashed)
        .run();

      const jwt = await signJwt({ role: 'admin' }, env);
      return json({ authenticated: true, sessionToken: jwt }, 201, {
        'Set-Cookie': buildAdminCookie(jwt, 60 * 60 * 24 * 7),
      });
    }

    if (method === 'POST' && pathname === '/admin/auth/login') {
      if (!verifyCsrfHeader(request)) return json({ error: 'Invalid request origin' }, 403);
      const body = (await request.json().catch(() => ({}))) as { password?: string };
      const candidate = String(body.password || '');

      let valid = false;
      if (env.ADMIN_PASSWORD && env.ADMIN_PASSWORD.trim().length > 0) {
        const configured = env.ADMIN_PASSWORD.trim();
        valid = constantTimeEqual(candidate, configured) || constantTimeEqual(candidate.trim(), configured);
      } else {
        const storedRow = await env.DB.prepare('SELECT value FROM admin_settings WHERE key = ?')
          .bind('admin_password_hash')
          .first<{ value: string }>();
        if (storedRow) {
          valid = await verifySecret(candidate, storedRow.value);
        }
      }

      if (!valid) return json({ error: 'Invalid admin password' }, 401);

      const jwt = await signJwt({ role: 'admin' }, env);
      return json({ authenticated: true, sessionToken: jwt }, 200, {
        'Set-Cookie': buildAdminCookie(jwt, 60 * 60 * 24 * 7),
      });
    }

    if (method === 'POST' && pathname === '/admin/auth/logout') {
      if (!verifyCsrfHeader(request)) return json({ error: 'Invalid request origin' }, 403);
      return json({ authenticated: false }, 200, { 'Set-Cookie': buildAdminCookie('', 0) });
    }

    // -----------------------------------------------------------------------
    // Protected Admin Routes Guard
    // -----------------------------------------------------------------------
    if (pathname.startsWith('/admin/')) {
      if (!verifyCsrfHeader(request)) return json({ error: 'Invalid request origin' }, 403);
      if (!(await isAdminAuthenticated(request, env))) {
        return json({ error: 'Unauthorized' }, 401);
      }
    }

    // Admin Overview (Galleries + Storage + Portfolio)
    if (method === 'GET' && pathname === '/admin/overview') {
      const { results: gRows } = await env.DB.prepare(
        `SELECT g.*,
           (SELECT COUNT(*) FROM photos p WHERE p.gallery_id = g.id) AS photo_count,
           (SELECT COUNT(DISTINCT p.id) FROM photos p INNER JOIN photo_reactions r ON r.photo_id = p.id AND r.reaction = 'like' WHERE p.gallery_id = g.id) AS liked_photo_count,
           (SELECT COUNT(*) FROM photo_comments c INNER JOIN photos p ON p.id = c.photo_id WHERE p.gallery_id = g.id) AS comment_count,
           (SELECT COUNT(*) FROM gallery_views v WHERE v.gallery_id = g.id) AS view_count,
           (SELECT MAX(v.viewed_at) FROM gallery_views v WHERE v.gallery_id = g.id) AS last_viewed_at,
           (SELECT COALESCE(SUM(p.original_size_bytes + p.preview_size_bytes), 0) FROM photos p WHERE p.gallery_id = g.id) AS storage_bytes,
           (SELECT p.preview_key FROM photos p WHERE p.gallery_id = g.id ORDER BY p.sort_order ASC LIMIT 1) AS cover_key
         FROM galleries g
         ORDER BY g.created_at DESC`
      ).all<Record<string, unknown>>();

      const { results: pRows } = await env.DB.prepare(
        `SELECT * FROM portfolio_items ORDER BY priority DESC, featured DESC, sort_order ASC, created_at DESC`
      ).all<Record<string, unknown>>();

      const galleryStorage = gRows.reduce((acc, row) => acc + Number(row.storage_bytes || 0), 0);
      const portfolioStorage = pRows.reduce((acc, row) => acc + Number(row.size_bytes || 0), 0);
      const unreadBookingsRow = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM bookings WHERE status = 'new'"
      ).first<{ count: number }>();

      return json({
        storageUsedBytes: galleryStorage + portfolioStorage,
        storageQuotaBytes: TEN_GB_BYTES,
        unreadBookingsCount: Number(unreadBookingsRow?.count || 0),
        galleries: gRows.map((g) => ({
          id: g.id,
          slug: g.slug,
          title: g.title,
          clientName: g.client_name,
          shootDate: g.shoot_date,
          heroLayout: g.hero_layout,
          heroPhotoIds: safeParseArray(g.hero_photo_ids),
          hasPin: Boolean(g.access_pin_hash),
          allowProofDownload: Boolean(g.allow_proof_download),
          isListed: Boolean(g.is_listed),
          watermarkPreset: g.watermark_preset,
          deliveryToken: g.delivery_token || null,
          deliveryScope: g.delivery_scope,
          photoCount: Number(g.photo_count || 0),
          likedPhotoCount: Number(g.liked_photo_count || 0),
          commentCount: Number(g.comment_count || 0),
          viewCount: Number(g.view_count || 0),
          lastViewedAt: g.last_viewed_at ? String(g.last_viewed_at) : null,
          storageBytes: Number(g.storage_bytes || 0),
          coverUrl: g.cover_key ? getPreviewUrl(env, String(g.cover_key)) : null,
          createdAt: g.created_at,
          updatedAt: g.updated_at,
        })),
        portfolio: pRows.map((r) => ({
          id: r.id,
          title: r.title,
          clientName: r.client_name || '',
          category: r.category,
          location: r.location || '',
          year: r.year,
          imageKey: r.image_key,
          imageUrl: getPreviewUrl(env, String(r.image_key)),
          width: Number(r.width || 1600),
          height: Number(r.height || 1200),
          sizeBytes: Number(r.size_bytes || 0),
          sortOrder: Number(r.sort_order || 0),
          priority: Number(r.priority || 0),
          featured: Boolean(r.featured),
          isSeeded: Boolean(r.is_seeded),
        })),
      });
    }

    // Admin Gallery Views Analytics (Daily Time-Series for Recharts)
    if (method === 'GET' && pathname === '/admin/analytics/views') {
      const rawDays = Number(url.searchParams.get('days') || 30);
      const days = [7, 14, 30, 90].includes(rawDays) ? rawDays : 30;
      const rawGalleryId = (url.searchParams.get('galleryId') || 'all').trim();
      const galleryFilterId =
        rawGalleryId !== 'all' && /^[a-zA-Z0-9_-]{1,64}$/.test(rawGalleryId) ? rawGalleryId : 'all';

      const now = new Date();
      const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const startDate = new Date(todayUtc);
      startDate.setUTCDate(startDate.getUTCDate() - (days - 1));
      const startIso = startDate.toISOString().slice(0, 10);

      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const bucketKeys: string[] = [];
      const bucketMap = new Map<string, { date: string; label: string; views: number; uniqueVisitors: number }>();

      for (let i = 0; i < days; i++) {
        const d = new Date(startDate);
        d.setUTCDate(startDate.getUTCDate() + i);
        const iso = d.toISOString().slice(0, 10);
        const label = `${monthNames[d.getUTCMonth()]} ${d.getUTCDate()}`;
        bucketKeys.push(iso);
        bucketMap.set(iso, { date: iso, label, views: 0, uniqueVisitors: 0 });
      }

      const dailyQuery =
        galleryFilterId === 'all'
          ? env.DB.prepare(
              `SELECT substr(viewed_at, 1, 10) AS day,
                      COUNT(*) AS views,
                      COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
               FROM gallery_views
               WHERE substr(viewed_at, 1, 10) >= ?
               GROUP BY day
               ORDER BY day ASC`
            ).bind(startIso)
          : env.DB.prepare(
              `SELECT substr(viewed_at, 1, 10) AS day,
                      COUNT(*) AS views,
                      COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
               FROM gallery_views
               WHERE gallery_id = ? AND substr(viewed_at, 1, 10) >= ?
               GROUP BY day
               ORDER BY day ASC`
            ).bind(galleryFilterId, startIso);

      const { results: dailyRows } = await dailyQuery.all<{
        day: string;
        views: number;
        unique_visitors: number;
      }>();

      for (const row of dailyRows) {
        const bucket = bucketMap.get(row.day);
        if (bucket) {
          bucket.views = Number(row.views || 0);
          bucket.uniqueVisitors = Number(row.unique_visitors || 0);
        }
      }

      const summaryRow = await (galleryFilterId === 'all'
        ? env.DB.prepare(
            `SELECT COUNT(*) AS total_views,
                    SUM(CASE WHEN substr(viewed_at, 1, 10) >= ? THEN 1 ELSE 0 END) AS views_in_range,
                    COUNT(DISTINCT CASE WHEN substr(viewed_at, 1, 10) >= ? THEN NULLIF(session_id, '') END) AS unique_visitors,
                    MAX(viewed_at) AS last_viewed_at
             FROM gallery_views`
          ).bind(startIso, startIso)
        : env.DB.prepare(
            `SELECT COUNT(*) AS total_views,
                    SUM(CASE WHEN substr(viewed_at, 1, 10) >= ? THEN 1 ELSE 0 END) AS views_in_range,
                    COUNT(DISTINCT CASE WHEN substr(viewed_at, 1, 10) >= ? THEN NULLIF(session_id, '') END) AS unique_visitors,
                    MAX(viewed_at) AS last_viewed_at
             FROM gallery_views
             WHERE gallery_id = ?`
          ).bind(startIso, startIso, galleryFilterId)
      ).first<{
        total_views: number | null;
        views_in_range: number | null;
        unique_visitors: number | null;
        last_viewed_at: string | null;
      }>();

      const { results: byGalleryRows } = await env.DB.prepare(
        `SELECT g.id, g.slug, g.title, g.client_name, g.shoot_date,
           (SELECT COUNT(*) FROM photos p WHERE p.gallery_id = g.id) AS photo_count,
           (SELECT COUNT(DISTINCT p.id) FROM photos p INNER JOIN photo_reactions r ON r.photo_id = p.id AND r.reaction = 'like' WHERE p.gallery_id = g.id) AS liked_photo_count,
           (SELECT COUNT(*) FROM gallery_views v WHERE v.gallery_id = g.id) AS total_views,
           (SELECT COUNT(*) FROM gallery_views v WHERE v.gallery_id = g.id AND substr(v.viewed_at, 1, 10) >= ?) AS views_in_range,
           (SELECT COUNT(DISTINCT NULLIF(v.session_id, '')) FROM gallery_views v WHERE v.gallery_id = g.id AND substr(v.viewed_at, 1, 10) >= ?) AS unique_visitors,
           (SELECT MAX(v.viewed_at) FROM gallery_views v WHERE v.gallery_id = g.id) AS last_viewed_at
         FROM galleries g
         ORDER BY views_in_range DESC, total_views DESC, g.created_at DESC`
      )
        .bind(startIso, startIso)
        .all<Record<string, unknown>>();

      return json({
        days,
        selectedGalleryId: galleryFilterId,
        summary: {
          viewsInRange: Number(summaryRow?.views_in_range || 0),
          totalViews: Number(summaryRow?.total_views || 0),
          uniqueVisitors: Number(summaryRow?.unique_visitors || 0),
          lastViewedAt: summaryRow?.last_viewed_at ? String(summaryRow.last_viewed_at) : null,
        },
        series: bucketKeys.map((k) => bucketMap.get(k)!),
        byGallery: byGalleryRows.map((row) => ({
          galleryId: String(row.id),
          slug: String(row.slug),
          title: String(row.title),
          clientName: String(row.client_name),
          shootDate: String(row.shoot_date),
          photoCount: Number(row.photo_count || 0),
          likedPhotoCount: Number(row.liked_photo_count || 0),
          totalViews: Number(row.total_views || 0),
          viewsInRange: Number(row.views_in_range || 0),
          uniqueVisitors: Number(row.unique_visitors || 0),
          lastViewedAt: row.last_viewed_at ? String(row.last_viewed_at) : null,
        })),
      });
    }

    // Create Gallery
    if (method === 'POST' && pathname === '/admin/galleries') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const title = String(body.title || '').trim().slice(0, 140);
      const clientName = String(body.clientName || '').trim().slice(0, 120);
      const shootDate = String(body.shootDate || new Date().toISOString().slice(0, 10)).trim().slice(0, 32);
      const slug = sanitizeSlug(String(body.slug || title));
      const heroLayout = ['single', 'split', 'triptych', 'quad'].includes(String(body.heroLayout))
        ? String(body.heroLayout)
        : 'triptych';
      const watermarkPreset = ['lower-third', 'centered', 'diagonal'].includes(String(body.watermarkPreset))
        ? String(body.watermarkPreset)
        : 'lower-third';
      const allowProofDownload = body.allowProofDownload === false ? 0 : 1;
      const isListed = body.isListed ? 1 : 0;
      const pinRaw = String(body.pin || '').trim();
      const pinHash = pinRaw ? await hashSecret(pinRaw) : null;

      if (!title || !clientName || !slug) {
        return json({ error: 'Photoshoot title, client name, and URL slug are required' }, 400);
      }

      const existing = await env.DB.prepare('SELECT id FROM galleries WHERE slug = ?').bind(slug).first();
      if (existing) return json({ error: 'That URL slug is already in use' }, 409);

      const id = randomHex(12);
      await env.DB.prepare(
        `INSERT INTO galleries (id, slug, title, client_name, shoot_date, hero_layout, hero_photo_ids,
          access_pin_hash, allow_proof_download, is_listed, watermark_preset, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, datetime('now'), datetime('now'))`
      )
        .bind(id, slug, title, clientName, shootDate, heroLayout, pinHash, allowProofDownload, isListed, watermarkPreset)
        .run();

      return json({ id, slug }, 201);
    }

    // Admin Gallery Detail
    const adminGalleryMatch = pathname.match(/^\/admin\/galleries\/([a-zA-Z0-9_-]+)$/);
    if (method === 'GET' && adminGalleryMatch) {
      const id = adminGalleryMatch[1];
      const g = await env.DB.prepare('SELECT * FROM galleries WHERE id = ?').bind(id).first<Record<string, unknown>>();
      if (!g) return json({ error: 'Gallery not found' }, 404);

      const { results: photoRows } = await env.DB.prepare(
        `SELECT * FROM photos WHERE gallery_id = ? ORDER BY sort_order ASC, created_at ASC`
      )
        .bind(id)
        .all<Record<string, unknown>>();

      const { results: reactionRows } = await env.DB.prepare(
        `SELECT r.photo_id, r.reaction FROM photo_reactions r INNER JOIN photos p ON p.id = r.photo_id WHERE p.gallery_id = ?`
      )
        .bind(id)
        .all<{ photo_id: string; reaction: 'like' | 'dislike' }>();

      const { results: commentRows } = await env.DB.prepare(
        `SELECT c.id, c.photo_id, c.author_name, c.body, c.created_at
         FROM photo_comments c INNER JOIN photos p ON p.id = c.photo_id
         WHERE p.gallery_id = ? ORDER BY c.created_at ASC`
      )
        .bind(id)
        .all<{ id: string; photo_id: string; author_name: string; body: string; created_at: string }>();

      let storageBytes = 0;
      let likedPhotoCount = 0;
      const photos = photoRows.map((p) => {
        const pid = String(p.id);
        let likesCount = 0;
        let dislikesCount = 0;
        for (const r of reactionRows) {
          if (r.photo_id !== pid) continue;
          if (r.reaction === 'like') likesCount++;
          if (r.reaction === 'dislike') dislikesCount++;
        }
        if (likesCount > 0) likedPhotoCount++;
        storageBytes += Number(p.original_size_bytes || 0) + Number(p.preview_size_bytes || 0);
        return {
          id: pid,
          galleryId: String(p.gallery_id),
          originalFilename: String(p.original_filename),
          previewKey: String(p.preview_key),
          originalKey: String(p.original_key),
          previewUrl: getPreviewUrl(env, String(p.preview_key)),
          width: Number(p.width || 1600),
          height: Number(p.height || 1067),
          originalSizeBytes: Number(p.original_size_bytes || 0),
          previewSizeBytes: Number(p.preview_size_bytes || 0),
          sortOrder: Number(p.sort_order || 0),
          likesCount,
          dislikesCount,
          userReaction: null,
          isSeeded: Boolean(p.is_seeded),
          comments: commentRows
            .filter((c) => c.photo_id === pid)
            .map((c) => ({
              id: c.id,
              photoId: c.photo_id,
              authorName: c.author_name,
              body: c.body,
              createdAt: c.created_at,
            })),
        };
      });

      const viewStats = await env.DB.prepare(
        'SELECT COUNT(*) AS view_count, MAX(viewed_at) AS last_viewed_at FROM gallery_views WHERE gallery_id = ?'
      )
        .bind(id)
        .first<{ view_count: number | null; last_viewed_at: string | null }>();

      return json({
        gallery: {
          id: g.id,
          slug: g.slug,
          title: g.title,
          clientName: g.client_name,
          shootDate: g.shoot_date,
          heroLayout: g.hero_layout,
          heroPhotoIds: safeParseArray(g.hero_photo_ids),
          hasPin: Boolean(g.access_pin_hash),
          allowProofDownload: Boolean(g.allow_proof_download),
          isListed: Boolean(g.is_listed),
          watermarkPreset: g.watermark_preset,
          deliveryToken: g.delivery_token || null,
          deliveryScope: g.delivery_scope,
          photoCount: photos.length,
          likedPhotoCount,
          commentCount: commentRows.length,
          viewCount: Number(viewStats?.view_count || 0),
          lastViewedAt: viewStats?.last_viewed_at ? String(viewStats.last_viewed_at) : null,
          storageBytes,
          coverUrl: photos[0]?.previewUrl || null,
          createdAt: g.created_at,
          updatedAt: g.updated_at,
        },
        photos,
      });
    }

    // Update Gallery
    if (method === 'PATCH' && adminGalleryMatch) {
      const id = adminGalleryMatch[1];
      const existing = await env.DB.prepare('SELECT * FROM galleries WHERE id = ?').bind(id).first<Record<string, unknown>>();
      if (!existing) return json({ error: 'Gallery not found' }, 404);

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const title = body.title !== undefined ? String(body.title).trim().slice(0, 140) : String(existing.title);
      const clientName = body.clientName !== undefined ? String(body.clientName).trim().slice(0, 120) : String(existing.client_name);
      const shootDate = body.shootDate !== undefined ? String(body.shootDate).trim().slice(0, 32) : String(existing.shoot_date);
      const slug = body.slug !== undefined ? sanitizeSlug(String(body.slug)) : String(existing.slug);
      const heroLayout =
        body.heroLayout && ['single', 'split', 'triptych', 'quad'].includes(String(body.heroLayout))
          ? String(body.heroLayout)
          : String(existing.hero_layout);
      const heroPhotoIds = Array.isArray(body.heroPhotoIds)
        ? JSON.stringify(body.heroPhotoIds.filter((x): x is string => typeof x === 'string').slice(0, 4))
        : String(existing.hero_photo_ids);
      const allowProofDownload =
        body.allowProofDownload !== undefined ? (body.allowProofDownload ? 1 : 0) : Number(existing.allow_proof_download);
      const isListed = body.isListed !== undefined ? (body.isListed ? 1 : 0) : Number(existing.is_listed);
      const watermarkPreset =
        body.watermarkPreset && ['lower-third', 'centered', 'diagonal'].includes(String(body.watermarkPreset))
          ? String(body.watermarkPreset)
          : String(existing.watermark_preset);

      let pinHash = existing.access_pin_hash as string | null;
      if (body.clearPin === true) {
        pinHash = null;
      } else if (typeof body.pin === 'string' && body.pin.trim().length > 0) {
        pinHash = await hashSecret(body.pin.trim());
      }

      await env.DB.prepare(
        `UPDATE galleries
         SET slug = ?, title = ?, client_name = ?, shoot_date = ?, hero_layout = ?, hero_photo_ids = ?,
             access_pin_hash = ?, allow_proof_download = ?, is_listed = ?, watermark_preset = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
        .bind(slug, title, clientName, shootDate, heroLayout, heroPhotoIds, pinHash, allowProofDownload, isListed, watermarkPreset, id)
        .run();

      return json({ ok: true });
    }

    // Delete Gallery & Purge R2 Objects
    if (method === 'DELETE' && adminGalleryMatch) {
      const id = adminGalleryMatch[1];
      const { results: photos } = await env.DB.prepare(
        'SELECT preview_key, original_key, is_seeded FROM photos WHERE gallery_id = ?'
      )
        .bind(id)
        .all<{ preview_key: string; original_key: string; is_seeded: number }>();

      const keysToDelete: string[] = [];
      for (const p of photos) {
        if (!p.is_seeded) {
          if (p.preview_key && !p.preview_key.startsWith('/')) keysToDelete.push(p.preview_key);
          if (p.original_key && !p.original_key.startsWith('/')) keysToDelete.push(p.original_key);
        }
      }
      if (keysToDelete.length > 0) {
        await env.MEDIA_BUCKET.delete(keysToDelete);
      }

      await env.DB.prepare('DELETE FROM galleries WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }

    // Presign Dual Upload URLs (Watermarked WebP Preview + Private Original)
    const presignMatch = pathname.match(/^\/admin\/galleries\/([a-zA-Z0-9_-]+)\/presign-upload$/);
    if (method === 'POST' && presignMatch) {
      const id = presignMatch[1];
      const g = await env.DB.prepare('SELECT slug FROM galleries WHERE id = ?').bind(id).first<{ slug: string }>();
      if (!g) return json({ error: 'Gallery not found' }, 404);

      const body = (await request.json().catch(() => ({}))) as { originalFilename?: string };
      const sanitized = sanitizeFilename(String(body.originalFilename || 'photo.jpg'));
      const photoId = randomHex(10);
      const previewKey = `previews/${g.slug}/${photoId}.webp`;
      const originalKey = `originals/${g.slug}/${photoId}-${sanitized}`;

      const [previewUploadUrl, originalUploadUrl] = await Promise.all([
        createR2PresignedUrl(env, 'PUT', previewKey, 900),
        createR2PresignedUrl(env, 'PUT', originalKey, 900),
      ]);

      return json({ photoId, previewKey, originalKey, previewUploadUrl, originalUploadUrl });
    }

    // Register Uploaded Photo Metadata
    const addPhotoMatch = pathname.match(/^\/admin\/galleries\/([a-zA-Z0-9_-]+)\/photos$/);
    if (method === 'POST' && addPhotoMatch) {
      const galleryId = addPhotoMatch[1];
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const photoId = String(body.photoId || randomHex(10));
      const originalFilename = sanitizeFilename(String(body.originalFilename || 'photo.jpg'));
      const previewKey = String(body.previewKey || '');
      const originalKey = String(body.originalKey || '');
      const width = Math.max(1, Number(body.width || 1600));
      const height = Math.max(1, Number(body.height || 1067));
      const originalSizeBytes = Math.max(0, Number(body.originalSizeBytes || 0));
      const previewSizeBytes = Math.max(0, Number(body.previewSizeBytes || 0));

      const maxRow = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM photos WHERE gallery_id = ?')
        .bind(galleryId)
        .first<{ max_order: number }>();
      const nextOrder = Number(maxRow?.max_order ?? -1) + 1;

      await env.DB.prepare(
        `INSERT INTO photos (id, gallery_id, original_filename, preview_key, original_key, width, height,
           original_size_bytes, preview_size_bytes, sort_order, is_seeded, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))`
      )
        .bind(photoId, galleryId, originalFilename, previewKey, originalKey, width, height, originalSizeBytes, previewSizeBytes, nextOrder)
        .run();

      return json({ id: photoId }, 201);
    }

    // Reorder Gallery Photos
    const reorderMatch = pathname.match(/^\/admin\/galleries\/([a-zA-Z0-9_-]+)\/reorder$/);
    if (method === 'PATCH' && reorderMatch) {
      const galleryId = reorderMatch[1];
      const body = (await request.json().catch(() => ({}))) as { photoIds?: string[] };
      if (!Array.isArray(body.photoIds)) return json({ error: 'photoIds array required' }, 400);

      const stmts = body.photoIds.map((pid, index) =>
        env.DB.prepare('UPDATE photos SET sort_order = ? WHERE id = ? AND gallery_id = ?').bind(index, pid, galleryId)
      );
      if (stmts.length > 0) await env.DB.batch(stmts);
      return json({ ok: true });
    }

    // Delete Single Photo (DB + R2)
    const deletePhotoMatch = pathname.match(/^\/admin\/photos\/([a-zA-Z0-9_-]+)$/);
    if (method === 'DELETE' && deletePhotoMatch) {
      const photoId = deletePhotoMatch[1];
      const photo = await env.DB.prepare('SELECT preview_key, original_key, is_seeded FROM photos WHERE id = ?')
        .bind(photoId)
        .first<{ preview_key: string; original_key: string; is_seeded: number }>();
      if (!photo) return json({ error: 'Photo not found' }, 404);

      if (!photo.is_seeded) {
        const keys = [photo.preview_key, photo.original_key].filter((k) => k && !k.startsWith('/'));
        if (keys.length > 0) await env.MEDIA_BUCKET.delete(keys);
      }
      await env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(photoId).run();
      return json({ ok: true });
    }

    // Generate / Update / Revoke Delivery Token
    const deliveryCtrlMatch = pathname.match(/^\/admin\/galleries\/([a-zA-Z0-9_-]+)\/delivery$/);
    if (method === 'POST' && deliveryCtrlMatch) {
      const galleryId = deliveryCtrlMatch[1];
      const body = (await request.json().catch(() => ({}))) as { action?: 'generate' | 'revoke' | 'scope'; scope?: 'liked' | 'all' };
      const scope = body.scope === 'all' ? 'all' : 'liked';

      if (body.action === 'revoke') {
        await env.DB.prepare("UPDATE galleries SET delivery_token = NULL, updated_at = datetime('now') WHERE id = ?")
          .bind(galleryId)
          .run();
        return json({ deliveryToken: null, deliveryScope: scope });
      }

      if (body.action === 'scope') {
        await env.DB.prepare("UPDATE galleries SET delivery_scope = ?, updated_at = datetime('now') WHERE id = ?")
          .bind(scope, galleryId)
          .run();
        const row = await env.DB.prepare('SELECT delivery_token FROM galleries WHERE id = ?')
          .bind(galleryId)
          .first<{ delivery_token: string | null }>();
        return json({ deliveryToken: row?.delivery_token || null, deliveryScope: scope });
      }

      const token = randomHex(20);
      await env.DB.prepare(
        "UPDATE galleries SET delivery_token = ?, delivery_scope = ?, updated_at = datetime('now') WHERE id = ?"
      )
        .bind(token, scope, galleryId)
        .run();
      return json({ deliveryToken: token, deliveryScope: scope });
    }

    // Portfolio Management Routes
    if (method === 'POST' && pathname === '/admin/portfolio/sync-r2') {
      const IMAGE_KEY_RE = /\.(jpe?g|png|webp|avif|gif)$/i;
      const HEX_ID_RE = /^[a-f0-9]{16,32}$/i;

      const discovered: Array<{ key: string; size: number }> = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page++) {
        const listed = await env.MEDIA_BUCKET.list({ cursor, limit: 500 });
        for (const obj of listed.objects) {
          if (!obj.key || !IMAGE_KEY_RE.test(obj.key)) continue;
          // Exclude private client gallery proofs and originals
          if (obj.key.startsWith('previews/') || obj.key.startsWith('originals/')) continue;
          discovered.push({ key: obj.key, size: Number(obj.size || 0) });
        }
        if (!listed.truncated || !listed.cursor) break;
        cursor = listed.cursor;
      }

      const { results: existingRows } = await env.DB.prepare('SELECT image_key FROM portfolio_items').all<{
        image_key: string;
      }>();
      const existingKeys = new Set(existingRows.map((r) => String(r.image_key)));

      const maxRow = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM portfolio_items').first<{
        max_order: number;
      }>();
      let nextOrder = Number(maxRow?.max_order ?? -1) + 1;

      const statements: D1PreparedStatement[] = [];
      let skipped = 0;
      for (const obj of discovered) {
        if (existingKeys.has(obj.key)) {
          skipped++;
          continue;
        }
        const basename = (obj.key.split('/').pop() || '').replace(/\.[^.]+$/, '');
        const title = HEX_ID_RE.test(basename) ? '' : basename.replace(/[-_]+/g, ' ').trim().slice(0, 120);
        const id = randomHex(10);
        statements.push(
          env.DB.prepare(
            `INSERT INTO portfolio_items (id, title, client_name, category, location, year, image_key, width, height, size_bytes, sort_order, priority, featured, is_seeded, created_at)
             VALUES (?, ?, '', '', '', '', ?, 1600, 1200, ?, ?, 0, 0, 0, datetime('now'))`
          ).bind(id, title, obj.key, obj.size, nextOrder++)
        );
      }

      if (statements.length > 0) {
        await env.DB.batch(statements);
      }

      return json({
        imported: statements.length,
        skipped,
        totalFound: discovered.length,
      });
    }

    if (method === 'POST' && pathname === '/admin/portfolio/presign-upload') {
      const itemId = randomHex(10);
      const imageKey = `portfolio/${itemId}.webp`;
      const uploadUrl = await createR2PresignedUrl(env, 'PUT', imageKey, 900);
      return json({ itemId, imageKey, uploadUrl });
    }

    if (method === 'POST' && pathname === '/admin/portfolio') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const id = String(body.itemId || randomHex(10));
      const title = String(body.title || '').trim().slice(0, 120);
      const clientName = String(body.clientName || '').trim().slice(0, 120);
      const category = String(body.category || '').trim().slice(0, 240);
      const location = String(body.location || '').trim().slice(0, 80);
      const year = String(body.year || '').trim().slice(0, 12);
      const imageKey = String(body.imageKey || '');
      const width = Math.max(1, Number(body.width || 1600));
      const height = Math.max(1, Number(body.height || 1200));
      const sizeBytes = Math.max(0, Number(body.sizeBytes || 0));
      const priority = Math.max(0, Math.min(5, Math.round(Number(body.priority || 0))));
      const featured = body.featured || priority >= 5 ? 1 : 0;

      const maxRow = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM portfolio_items').first<{
        max_order: number;
      }>();
      const nextOrder = Number(maxRow?.max_order ?? -1) + 1;

      await env.DB.prepare(
        `INSERT INTO portfolio_items (id, title, client_name, category, location, year, image_key, width, height, size_bytes, sort_order, priority, featured, is_seeded, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))`
      )
        .bind(id, title, clientName, category, location, year, imageKey, width, height, sizeBytes, nextOrder, priority, featured)
        .run();

      return json({ id }, 201);
    }

    const portfolioItemMatch = pathname.match(/^\/admin\/portfolio\/([a-zA-Z0-9_-]+)$/);
    if (method === 'PATCH' && portfolioItemMatch) {
      const id = portfolioItemMatch[1];
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const current = await env.DB.prepare('SELECT * FROM portfolio_items WHERE id = ?').bind(id).first<Record<string, unknown>>();
      if (!current) return json({ error: 'Portfolio item not found' }, 404);

      const nextPriority =
        body.priority !== undefined
          ? Math.max(0, Math.min(5, Math.round(Number(body.priority) || 0)))
          : Number(current.priority || 0);
      const nextFeatured =
        body.featured !== undefined
          ? body.featured
            ? 1
            : 0
          : body.priority !== undefined
            ? nextPriority >= 5
              ? 1
              : 0
            : current.featured;

      await env.DB.prepare(
        `UPDATE portfolio_items SET title = ?, client_name = ?, category = ?, location = ?, year = ?, priority = ?, featured = ? WHERE id = ?`
      )
        .bind(
          body.title !== undefined ? String(body.title).trim().slice(0, 120) : current.title,
          body.clientName !== undefined ? String(body.clientName).trim().slice(0, 120) : current.client_name,
          body.category !== undefined ? String(body.category).trim().slice(0, 240) : current.category,
          body.location !== undefined ? String(body.location).trim().slice(0, 80) : current.location,
          body.year !== undefined ? String(body.year).trim().slice(0, 12) : current.year,
          nextPriority,
          nextFeatured,
          id
        )
        .run();
      return json({ ok: true });
    }

    if (method === 'DELETE' && portfolioItemMatch) {
      const id = portfolioItemMatch[1];
      const item = await env.DB.prepare('SELECT image_key, is_seeded FROM portfolio_items WHERE id = ?')
        .bind(id)
        .first<{ image_key: string; is_seeded: number }>();
      if (!item) return json({ error: 'Portfolio item not found' }, 404);
      if (!item.is_seeded && item.image_key && !item.image_key.startsWith('/')) {
        await env.MEDIA_BUCKET.delete(item.image_key);
      }
      await env.DB.prepare('DELETE FROM portfolio_items WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }

    // Admin Bookings Inbox Routes
    if (method === 'GET' && pathname === '/admin/bookings') {
      const { results: rows } = await env.DB.prepare('SELECT * FROM bookings ORDER BY created_at DESC').all<
        Record<string, unknown>
      >();

      const bookings = rows.map((row) => ({
        id: String(row.id),
        firstName: String(row.first_name || ''),
        lastName: String(row.last_name || ''),
        email: String(row.email || ''),
        phone: String(row.phone || ''),
        shootType: String(row.shoot_type || ''),
        preferredDate: String(row.preferred_date || ''),
        notes: String(row.notes || ''),
        status: String(row.status || 'new'),
        emailStatus: String(row.email_status || 'not_configured'),
        createdAt: String(row.created_at || ''),
        updatedAt: String(row.updated_at || ''),
      }));

      const unreadCount = bookings.filter((b) => b.status === 'new').length;
      return json({
        bookings,
        unreadCount,
        emailConfigured: Boolean(env.RESEND_API_KEY?.trim()),
        notifyEmail: env.BOOKING_NOTIFY_EMAIL?.trim() || DEFAULT_BOOKING_NOTIFY_EMAIL,
      });
    }

    const bookingItemMatch = pathname.match(/^\/admin\/bookings\/([a-zA-Z0-9_-]+)$/);
    if (method === 'PATCH' && bookingItemMatch) {
      const id = bookingItemMatch[1];
      const body = (await request.json().catch(() => ({}))) as { status?: string };
      const status = String(body.status || '').trim();
      if (!VALID_BOOKING_STATUSES.has(status)) return json({ error: 'Invalid booking status' }, 400);

      const existing = await env.DB.prepare('SELECT id FROM bookings WHERE id = ?').bind(id).first();
      if (!existing) return json({ error: 'Booking not found' }, 404);

      await env.DB.prepare("UPDATE bookings SET status = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(status, id)
        .run();
      return json({ ok: true });
    }

    if (method === 'DELETE' && bookingItemMatch) {
      const id = bookingItemMatch[1];
      const existing = await env.DB.prepare('SELECT id FROM bookings WHERE id = ?').bind(id).first();
      if (!existing) return json({ error: 'Booking not found' }, 404);
      await env.DB.prepare('DELETE FROM bookings WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }

    return json({ error: 'Not found' }, 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    return json({ error: message }, 500);
  }
};
