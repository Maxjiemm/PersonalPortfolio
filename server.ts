import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const PORT = 3000;
const TEN_GB_BYTES = 10 * 1024 * 1024 * 1024;
const ADMIN_COOKIE_NAME = 'mwac_admin_session';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const MEDIA_ROOT = path.resolve(DATA_DIR, 'media');
const DB_PATH = path.resolve(DATA_DIR, 'local-preview.db');

fs.mkdirSync(path.join(MEDIA_ROOT, 'previews'), { recursive: true });
fs.mkdirSync(path.join(MEDIA_ROOT, 'originals'), { recursive: true });
fs.mkdirSync(path.join(MEDIA_ROOT, 'portfolio'), { recursive: true });

// ---------------------------------------------------------------------------
// SQLite Initialization (Executes exact schema.sql)
// ---------------------------------------------------------------------------

const db = new Database(DB_PATH);
db.pragma('foreign_keys = ON');
const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'schema.sql'), 'utf-8');
db.exec(schemaSql);

// Idempotent migrations for existing local preview DBs
const portfolioColumns = db.prepare('PRAGMA table_info(portfolio_items)').all() as Array<{ name: string }>;
if (!portfolioColumns.some((col) => col.name === 'client_name')) {
  db.exec("ALTER TABLE portfolio_items ADD COLUMN client_name TEXT NOT NULL DEFAULT ''");
  db.prepare("UPDATE portfolio_items SET client_name = 'Atelier Solis' WHERE id = 'seed_port_2'").run();
  db.prepare("UPDATE portfolio_items SET client_name = 'Clara & Matteo' WHERE id = 'seed_port_3'").run();
  db.prepare("UPDATE portfolio_items SET client_name = 'Casa Terracotta' WHERE id = 'seed_port_6'").run();
}
if (!portfolioColumns.some((col) => col.name === 'priority')) {
  db.exec('ALTER TABLE portfolio_items ADD COLUMN priority INTEGER NOT NULL DEFAULT 0');
  db.prepare('UPDATE portfolio_items SET priority = 5 WHERE featured = 1 AND priority = 0').run();
}

// ---------------------------------------------------------------------------
// Crypto, Auth & Confinement Helpers
// ---------------------------------------------------------------------------

const JWT_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
    ? process.env.JWT_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

function randomHex(bytes = 16): string {
  return crypto.randomBytes(bytes).toString('hex');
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

function safeMediaPath(key: string): string | null {
  const normalized = key.replace(/^\/+/, '');
  const resolved = path.resolve(MEDIA_ROOT, normalized);
  if (!resolved.startsWith(MEDIA_ROOT + path.sep)) return null;
  return resolved;
}

function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(secret, salt, 32);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function verifySecret(secret: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  const actual = crypto.scryptSync(secret, salt, 32);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function signToken(payload: Record<string, unknown>, ttlSeconds = 60 * 60 * 24 * 7): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyToken(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
    if (!constantTimeStringEqual(sig, expected)) return null;
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof decoded.exp !== 'number' || decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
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

function setAdminCookie(res: express.Response, token: string, maxAgeSeconds: number): void {
  const cookieStr = `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None; Partitioned`;
  res.setHeader('Set-Cookie', cookieStr);
}

function getBearerToken(req: express.Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || typeof auth !== 'string') return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function isAdminAuthenticated(req: express.Request): boolean {
  const bearer = getBearerToken(req);
  if (bearer) {
    const decoded = verifyToken(bearer);
    if (decoded && decoded.role === 'admin') return true;
  }
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[ADMIN_COOKIE_NAME];
  if (!token) return false;
  const decoded = verifyToken(token);
  return Boolean(decoded && decoded.role === 'admin');
}

function verifyCsrf(req: express.Request): boolean {
  const m = req.method.toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return true;
  if (getBearerToken(req)) return true;
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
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
// Cloudflare R2 S3-Compatible Bridge (Active when R2 secrets are configured)
// ---------------------------------------------------------------------------

interface R2Config {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function getR2Config(): R2Config | null {
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucket = (process.env.R2_BUCKET_NAME || 'max-with-a-camera-media').trim();
  if (!accountId || !accessKeyId || !secretAccessKey) return null;
  if (!/^[a-zA-Z0-9-]+$/.test(accountId)) return null;
  return { accountId, bucket, accessKeyId, secretAccessKey };
}

function getSafeR2PublicBase(): string | null {
  const raw = (process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return null;
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

let preferredR2Jurisdiction: '' | 'eu' = '';

function getR2Hosts(accountId: string): Array<{ host: string; jurisdiction: '' | 'eu' }> {
  const globalEntry = { host: `${accountId}.r2.cloudflarestorage.com`, jurisdiction: '' as const };
  const euEntry = { host: `${accountId}.eu.r2.cloudflarestorage.com`, jurisdiction: 'eu' as const };
  return preferredR2Jurisdiction === 'eu' ? [euEntry, globalEntry] : [globalEntry, euEntry];
}

function createR2SignedUrl(
  cfg: R2Config,
  method: 'GET' | 'PUT' | 'DELETE',
  objectKey: string,
  expiresSeconds = 300,
  hostOverride?: string
): string {
  const host = hostOverride || `${cfg.accountId}.r2.cloudflarestorage.com`;
  const region = 'auto';
  const service = 's3';

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  const encodedKey = objectKey
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
  const canonicalUri = `/${encodeRfc3986(cfg.bucket)}/${encodedKey}`;

  const queryEntries: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${cfg.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'host',
  };

  const canonicalQuery = Object.keys(queryEntries)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryEntries[k])}`)
    .join('&');

  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const reqHash = crypto.createHash('sha256').update(canonicalRequest).digest('hex');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, reqHash].join('\n');

  const kDate = crypto.createHmac('sha256', `AWS4${cfg.secretAccessKey}`).update(dateStamp).digest();
  const kRegion = crypto.createHmac('sha256', kDate).update(region).digest();
  const kService = crypto.createHmac('sha256', kRegion).update(service).digest();
  const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest();
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function fetchFromR2(
  cfg: R2Config,
  method: 'GET' | 'PUT' | 'DELETE',
  objectKey: string,
  init?: RequestInit
): Promise<{ res: Response; errorCode: string }> {
  const hosts = getR2Hosts(cfg.accountId);
  let lastRes: Response | null = null;
  let lastCode = '';

  for (const entry of hosts) {
    const signed = createR2SignedUrl(cfg, method, objectKey, 300, entry.host);
    const res = await fetch(signed, init);
    if (res.ok) {
      preferredR2Jurisdiction = entry.jurisdiction;
      return { res, errorCode: '' };
    }
    const errText = await res.text().catch(() => '');
    const codeMatch = errText.match(/<Code>([A-Za-z0-9]+)<\/Code>/);
    lastCode = codeMatch ? codeMatch[1] : '';
    lastRes = res;
    if (res.status !== 404 || lastCode !== 'NoSuchBucket') {
      return { res, errorCode: lastCode };
    }
  }

  return { res: lastRes!, errorCode: lastCode };
}

async function deleteMediaKey(key: string): Promise<void> {
  if (!key || key.startsWith('/') || key.includes('..')) return;
  const fp = safeMediaPath(key);
  if (fp && fs.existsSync(fp)) {
    try {
      fs.unlinkSync(fp);
    } catch {
      // ignore local cleanup error
    }
  }
  const r2 = getR2Config();
  if (r2) {
    try {
      await fetchFromR2(r2, 'DELETE', key, { method: 'DELETE' });
    } catch {
      // best-effort remote R2 cleanup
    }
  }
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

function getPreviewUrl(key: string): string {
  if (key.startsWith('/')) return key;
  return `/api/media/${key}`;
}

function getFileSizeOrDefault(relAssetPath: string, fallback: number): number {
  try {
    const full = path.resolve(process.cwd(), relAssetPath.replace(/^\/+/, ''));
    return fs.statSync(full).size;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// First-Run Sample Data Seeder (Curated Portfolio + Sample Client Gallery)
// ---------------------------------------------------------------------------

function seedInitialData(): void {
  const portfolioCount = (db.prepare('SELECT COUNT(*) AS cnt FROM portfolio_items').get() as { cnt: number }).cnt;
  const galleryCount = (db.prepare('SELECT COUNT(*) AS cnt FROM galleries').get() as { cnt: number }).cnt;

  const seededAssets = [
    {
      path: '/src/assets/images/editorial_coast_golden_1795480402561.jpg',
      filename: 'MWAC_0412_Amalfi_Cliffside.jpg',
      title: 'Amalfi Terrace at Last Light',
      clientName: '',
      category: 'Coastal Editorial',
      location: 'Ravello, Italy',
      year: '2026',
      width: 1600,
      height: 900,
      featured: 1,
    },
    {
      path: '/src/assets/images/portrait_studio_linen_1795480401728.jpg',
      filename: 'MWAC_0428_Linen_Portrait.jpg',
      title: 'North Window Linen Study',
      clientName: 'Atelier Solis',
      category: 'Portraiture',
      location: 'Milan, Italy',
      year: '2026',
      width: 1200,
      height: 1600,
      featured: 0,
    },
    {
      path: '/src/assets/images/couple_terrace_dusk_1795480412216.jpg',
      filename: 'MWAC_0441_Villa_Walk.jpg',
      title: 'Clara & Matteo, Villa Dusk',
      clientName: 'Clara & Matteo',
      category: 'Couples & Intimate',
      location: 'Tuscany, Italy',
      year: '2026',
      width: 1600,
      height: 1200,
      featured: 0,
    },
    {
      path: '/src/assets/images/architecture_courtyard_light_1795480402556.jpg',
      filename: 'MWAC_0456_Travertine_Geometry.jpg',
      title: 'Travertine Afternoon Geometry',
      clientName: '',
      category: 'Architecture',
      location: 'Puglia, Italy',
      year: '2026',
      width: 1600,
      height: 1200,
      featured: 0,
    },
    {
      path: '/src/assets/images/street_morning_mist_1795480425684.jpg',
      filename: 'MWAC_0473_Morning_Mist.jpg',
      title: 'Early Cobblestone Silence',
      clientName: '',
      category: 'Documentary',
      location: 'Prague, Czechia',
      year: '2025',
      width: 1200,
      height: 1600,
      featured: 0,
    },
    {
      path: '/src/assets/images/ceramic_still_life_1795480401553.jpg',
      filename: 'MWAC_0489_Olive_Stoneware.jpg',
      title: 'Olive Branch & Stoneware',
      clientName: 'Casa Terracotta',
      category: 'Still Life',
      location: 'Florence, Italy',
      year: '2026',
      width: 1600,
      height: 1200,
      featured: 0,
    },
  ];

  if (portfolioCount === 0) {
    const insertPortfolio = db.prepare(
      `INSERT INTO portfolio_items (id, title, client_name, category, location, year, image_key, width, height, size_bytes, sort_order, featured, is_seeded)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );
    seededAssets.forEach((asset, idx) => {
      const size = getFileSizeOrDefault(asset.path, 480_000);
      insertPortfolio.run(
        `seed_port_${idx + 1}`,
        asset.title,
        asset.clientName,
        asset.category,
        asset.location,
        asset.year,
        asset.path,
        asset.width,
        asset.height,
        size,
        idx,
        asset.featured
      );
    });
  }

  if (galleryCount === 0) {
    const galleryId = 'seed_gal_amalfi';
    const photoIds = seededAssets.map((_, i) => `seed_photo_${i + 1}`);
    const heroIds = JSON.stringify([photoIds[2], photoIds[0], photoIds[1]]);

    db.prepare(
      `INSERT INTO galleries (
        id, slug, title, client_name, shoot_date, hero_layout, hero_photo_ids,
        access_pin_hash, allow_proof_download, is_listed, watermark_preset, delivery_token, delivery_scope
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, 1, 'lower-third', ?, 'liked')`
    ).run(
      galleryId,
      'villa-dusk-editorial',
      'Villa Cimbrone Dusk Editorial',
      'Clara & Matteo',
      '2026-09-18',
      'triptych',
      heroIds,
      'demo-clean-delivery-amalfi-2026'
    );

    const insertPhoto = db.prepare(
      `INSERT INTO photos (
        id, gallery_id, original_filename, preview_key, original_key, width, height,
        original_size_bytes, preview_size_bytes, sort_order, is_seeded
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );

    seededAssets.forEach((asset, idx) => {
      const origSize = getFileSizeOrDefault(asset.path, 3_200_000) * 6;
      const prevSize = Math.round(origSize * 0.14);
      insertPhoto.run(
        photoIds[idx],
        galleryId,
        asset.filename,
        asset.path,
        asset.path,
        asset.width,
        asset.height,
        origSize,
        prevSize,
        idx
      );
    });

    // Seed sample client likes and named comments so the proofing + Lightroom workflow is immediately rich
    const insertReaction = db.prepare(
      `INSERT INTO photo_reactions (id, photo_id, session_id, reaction) VALUES (?, ?, ?, ?)`
    );
    insertReaction.run('seed_react_1', 'seed_photo_3', 'clara-browser-seed', 'like');
    insertReaction.run('seed_react_2', 'seed_photo_1', 'clara-browser-seed', 'like');
    insertReaction.run('seed_react_3', 'seed_photo_2', 'clara-browser-seed', 'like');

    const insertComment = db.prepare(
      `INSERT INTO photo_comments (id, photo_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)`
    );
    insertComment.run(
      'seed_cmt_1',
      'seed_photo_3',
      'Clara',
      'This is our absolute favorite frame for the framed living room print—love the warm sunset glow.',
      '2026-09-20T14:15:00.000Z'
    );
    insertComment.run(
      'seed_cmt_2',
      'seed_photo_2',
      'Matteo',
      'Could we keep the natural grain on this portrait for the final export? Looks timeless.',
      '2026-09-20T14:22:00.000Z'
    );
  }
}

seedInitialData();

// ---------------------------------------------------------------------------
// Express App & Unified API Routes
// ---------------------------------------------------------------------------

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Raw binary body parser specifically for signed PUT upload routes (forwards to R2 when configured)
  app.put(
    '/api/local-upload/:token',
    express.raw({ type: '*/*', limit: '60mb' }),
    async (req, res) => {
      const decoded = verifyToken(req.params.token);
      if (!decoded || decoded.purpose !== 'local_upload' || typeof decoded.key !== 'string') {
        res.status(403).json({ error: 'Invalid or expired upload URL' });
        return;
      }
      const key = decoded.key.replace(/^\/+/, '');
      if (
        key.includes('..') ||
        (!key.startsWith('previews/') && !key.startsWith('originals/') && !key.startsWith('portfolio/'))
      ) {
        res.status(400).json({ error: 'Invalid upload destination' });
        return;
      }

      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
      const saveLocally = () => {
        const targetPath = safeMediaPath(key);
        if (!targetPath) return false;
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, buf);
        return true;
      };

      const isProd = process.env.NODE_ENV === 'production';
      const r2 = getR2Config();
      if (r2) {
        try {
          const contentType = String(req.headers['content-type'] || 'application/octet-stream');
          const { res: r2Res, errorCode } = await fetchFromR2(r2, 'PUT', key, {
            method: 'PUT',
            headers: { 'Content-Type': contentType },
            body: buf,
          });
          if (r2Res.ok) {
            // Mirror public previews & portfolio frames locally as a fast read cache
            if (key.startsWith('previews/') || key.startsWith('portfolio/')) {
              try {
                saveLocally();
              } catch {
                // best-effort local cache
              }
            }
            res.status(200).json({ ok: true, bytes: buf.length, storage: 'r2' });
            return;
          }
          console.error(
            `[upload] Cloudflare R2 PUT failed (${r2Res.status}${errorCode ? ` ${errorCode}` : ''}). Verify R2_BUCKET_NAME and R2 API token permissions.`
          );
          if (isProd) {
            res.status(502).json({
              error: `Cloudflare R2 upload failed (${r2Res.status}${errorCode ? ` ${errorCode}` : ''}). Verify R2_BUCKET_NAME and R2 API token permissions.`,
            });
            return;
          }
          // In local preview, fall back to local disk so uploaded images still display immediately
          if (!saveLocally()) {
            res.status(400).json({ error: 'Invalid upload destination' });
            return;
          }
          res.status(200).json({ ok: true, bytes: buf.length, storage: 'local-fallback' });
          return;
        } catch {
          console.error('[upload] Unable to reach Cloudflare R2 storage endpoint.');
          if (isProd) {
            res.status(502).json({ error: 'Unable to reach Cloudflare R2 storage endpoint.' });
            return;
          }
          if (!saveLocally()) {
            res.status(400).json({ error: 'Invalid upload destination' });
            return;
          }
          res.status(200).json({ ok: true, bytes: buf.length, storage: 'local-fallback' });
          return;
        }
      }

      if (!saveLocally()) {
        res.status(400).json({ error: 'Invalid upload destination' });
        return;
      }
      res.status(200).json({ ok: true, bytes: buf.length, storage: 'local' });
    }
  );

  app.use(express.json({ limit: '2mb' }));

  // Serve public previews & portfolio images from local cache or Cloudflare R2 (never originals!)
  app.get('/api/media/*', async (req, res) => {
    const key = decodeURIComponent(req.path.replace(/^\/api\/media\//, ''));
    if (key.includes('..') || (!key.startsWith('previews/') && !key.startsWith('portfolio/'))) {
      res.status(403).json({ error: 'Direct access forbidden' });
      return;
    }
    const targetPath = safeMediaPath(key);
    if (targetPath && fs.existsSync(targetPath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(targetPath);
      return;
    }

    const writeLocalCache = (buffer: Buffer) => {
      if (!targetPath) return;
      try {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, buffer);
      } catch {
        // best-effort local cache
      }
    };

    const r2 = getR2Config();
    if (r2) {
      try {
        const { res: r2Res, errorCode } = await fetchFromR2(r2, 'GET', key);
        if (r2Res.ok) {
          const buf = Buffer.from(await r2Res.arrayBuffer());
          writeLocalCache(buf);
          res.setHeader('Content-Type', r2Res.headers.get('content-type') || 'image/webp');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.send(buf);
          return;
        }
        console.error(`[media] R2 signed GET returned status ${r2Res.status}${errorCode ? ` (${errorCode})` : ''}`);
      } catch (err) {
        console.error('[media] R2 signed GET network error:', err instanceof Error ? err.message : 'unknown');
      }
    }

    const publicBase = getSafeR2PublicBase();
    if (publicBase) {
      try {
        const encodedKey = key
          .split('/')
          .map((seg) => encodeURIComponent(seg))
          .join('/');
        const pubRes = await fetch(`${publicBase}/${encodedKey}`);
        if (pubRes.ok) {
          const buf = Buffer.from(await pubRes.arrayBuffer());
          writeLocalCache(buf);
          res.setHeader('Content-Type', pubRes.headers.get('content-type') || 'image/webp');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.send(buf);
          return;
        }
      } catch {
        // fall through to 404
      }
    }

    res.status(404).json({ error: 'Not found' });
  });

  // Short-lived signed original download route (serves local assets or streams private R2 originals)
  app.get('/api/local-original/:token', async (req, res) => {
    const decoded = verifyToken(req.params.token);
    if (!decoded || decoded.purpose !== 'local_original' || typeof decoded.key !== 'string') {
      res.status(403).json({ error: 'Invalid or expired download link' });
      return;
    }
    const filename = sanitizeFilename(String(decoded.filename || 'photo.jpg'));
    const rawKey = decoded.key;

    let filePath: string | null = null;
    if (rawKey.startsWith('/src/assets/images/')) {
      const assetsBase = path.resolve(process.cwd(), 'src', 'assets', 'images');
      const candidate = path.resolve(process.cwd(), rawKey.replace(/^\/+/, ''));
      if (candidate.startsWith(assetsBase + path.sep)) {
        filePath = candidate;
      }
    } else {
      filePath = safeMediaPath(rawKey);
    }

    if (filePath && fs.existsSync(filePath)) {
      if (req.query.download === '1') {
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      }
      res.sendFile(filePath);
      return;
    }

    const r2 = getR2Config();
    if (r2 && !rawKey.startsWith('/') && !rawKey.includes('..') && rawKey.startsWith('originals/')) {
      try {
        const { res: r2Res } = await fetchFromR2(r2, 'GET', rawKey);
        if (r2Res.ok) {
          const arrBuf = await r2Res.arrayBuffer();
          res.setHeader('Content-Type', r2Res.headers.get('content-type') || 'application/octet-stream');
          if (req.query.download === '1') {
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
          }
          res.send(Buffer.from(arrBuf));
          return;
        }
      } catch {
        // fall through to 404
      }
    }

    res.status(404).json({ error: 'Original file not found' });
  });

  // Public Portfolio Showcase
  app.get('/api/portfolio', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, title, client_name, category, location, year, image_key, width, height, size_bytes, sort_order, priority, featured, is_seeded
         FROM portfolio_items ORDER BY priority DESC, featured DESC, sort_order ASC, created_at DESC`
      )
      .all() as Record<string, unknown>[];

    res.json({
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        clientName: r.client_name || '',
        category: r.category,
        location: r.location || '',
        year: r.year,
        imageKey: r.image_key,
        imageUrl: getPreviewUrl(String(r.image_key)),
        width: r.width,
        height: r.height,
        sizeBytes: r.size_bytes,
        sortOrder: r.sort_order,
        priority: Number(r.priority || 0),
        featured: Boolean(r.featured),
        isSeeded: Boolean(r.is_seeded),
      })),
    });
  });

  // Listed Active Client Galleries
  app.get('/api/galleries/listed', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT g.id, g.slug, g.title, g.client_name, g.shoot_date, g.hero_layout,
                g.access_pin_hash,
                (SELECT COUNT(*) FROM photos p WHERE p.gallery_id = g.id) AS photo_count,
                (SELECT p.preview_key FROM photos p WHERE p.gallery_id = g.id ORDER BY p.sort_order ASC LIMIT 1) AS first_preview_key
         FROM galleries g
         WHERE g.is_listed = 1
         ORDER BY g.shoot_date DESC, g.created_at DESC`
      )
      .all() as Record<string, unknown>[];

    res.json({
      galleries: rows.map((g) => ({
        id: g.id,
        slug: g.slug,
        title: g.title,
        clientName: g.client_name,
        shootDate: g.shoot_date,
        heroLayout: g.hero_layout,
        hasPin: Boolean(g.access_pin_hash),
        photoCount: Number(g.photo_count || 0),
        coverUrl: g.first_preview_key ? getPreviewUrl(String(g.first_preview_key)) : null,
      })),
    });
  });

  // Verify Client Access PIN
  app.post('/api/galleries/:slug/verify-pin', (req, res) => {
    const slug = sanitizeSlug(req.params.slug);
    const pin = String(req.body?.pin || '').trim();
    const g = db.prepare('SELECT id, access_pin_hash FROM galleries WHERE slug = ?').get(slug) as
      | { id: string; access_pin_hash: string | null }
      | undefined;

    if (!g) {
      res.status(404).json({ error: 'Gallery not found' });
      return;
    }
    if (!g.access_pin_hash) {
      res.json({ verified: true });
      return;
    }
    if (!verifySecret(pin, g.access_pin_hash)) {
      res.status(401).json({ error: 'Incorrect access PIN' });
      return;
    }
    const pinToken = signToken({ role: 'gallery_pin', galleryId: g.id }, 60 * 60 * 24);
    res.json({ verified: true, pinToken });
  });

  // Stage 1: Proofing Gallery
  app.get('/api/galleries/:slug', (req, res) => {
    const slug = sanitizeSlug(req.params.slug);
    const sessionId = String(req.headers['x-session-id'] || '').trim().slice(0, 80);
    const pinTokenHeader = String(req.headers['x-gallery-pin-token'] || '').trim();

    const g = db
      .prepare(
        `SELECT id, slug, title, client_name, shoot_date, hero_layout, hero_photo_ids,
                access_pin_hash, allow_proof_download, watermark_preset
         FROM galleries WHERE slug = ?`
      )
      .get(slug) as Record<string, unknown> | undefined;

    if (!g) {
      res.status(404).json({ error: 'Gallery not found' });
      return;
    }

    const hasPin = Boolean(g.access_pin_hash);
    let pinAuthorized = !hasPin;
    if (hasPin) {
      if (isAdminAuthenticated(req)) {
        pinAuthorized = true;
      } else if (pinTokenHeader) {
        const decoded = verifyToken(pinTokenHeader);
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
      res.json({ requiresPin: true, gallery: baseGallery, photos: [] });
      return;
    }

    // Record client view (deduplicated within 10s per session to prevent double-counting)
    const viewerSession = sessionId || 'anonymous';
    const recentView = db
      .prepare(
        `SELECT id FROM gallery_views
         WHERE gallery_id = ? AND session_id = ? AND view_type = 'proofing'
           AND viewed_at >= datetime('now', '-10 seconds')
         LIMIT 1`
      )
      .get(g.id, viewerSession);
    if (!recentView) {
      db.prepare(
        `INSERT INTO gallery_views (id, gallery_id, session_id, view_type, viewed_at)
         VALUES (?, ?, ?, 'proofing', datetime('now'))`
      ).run(randomHex(12), g.id, viewerSession);
    }

    const photoRows = db
      .prepare(
        `SELECT id, gallery_id, original_filename, preview_key, width, height, sort_order, is_seeded
         FROM photos WHERE gallery_id = ? ORDER BY sort_order ASC, created_at ASC`
      )
      .all(g.id) as Record<string, unknown>[];

    const reactionRows = db
      .prepare(
        `SELECT r.photo_id, r.session_id, r.reaction
         FROM photo_reactions r INNER JOIN photos p ON p.id = r.photo_id
         WHERE p.gallery_id = ?`
      )
      .all(g.id) as { photo_id: string; session_id: string; reaction: 'like' | 'dislike' }[];

    const commentRows = db
      .prepare(
        `SELECT c.id, c.photo_id, c.author_name, c.body, c.created_at
         FROM photo_comments c INNER JOIN photos p ON p.id = c.photo_id
         WHERE p.gallery_id = ? ORDER BY c.created_at ASC`
      )
      .all(g.id) as { id: string; photo_id: string; author_name: string; body: string; created_at: string }[];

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
        previewUrl: getPreviewUrl(String(p.preview_key)),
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

    res.json({ requiresPin: false, gallery: baseGallery, photos });
  });

  // Like / Dislike Toggle
  app.post('/api/photos/:photoId/reaction', (req, res) => {
    const photoId = req.params.photoId;
    const sessionId = String(req.body?.sessionId || '').trim().slice(0, 80);
    const reaction = req.body?.reaction;
    if (!sessionId) {
      res.status(400).json({ error: 'Missing sessionId' });
      return;
    }

    const exists = db.prepare('SELECT id FROM photos WHERE id = ?').get(photoId);
    if (!exists) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }

    if (reaction === 'like' || reaction === 'dislike') {
      db.prepare(
        `INSERT INTO photo_reactions (id, photo_id, session_id, reaction, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(photo_id, session_id) DO UPDATE SET reaction = excluded.reaction, updated_at = datetime('now')`
      ).run(randomHex(12), photoId, sessionId, reaction);
    } else {
      db.prepare('DELETE FROM photo_reactions WHERE photo_id = ? AND session_id = ?').run(photoId, sessionId);
    }

    const counts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN reaction = 'like' THEN 1 ELSE 0 END) AS likes,
           SUM(CASE WHEN reaction = 'dislike' THEN 1 ELSE 0 END) AS dislikes
         FROM photo_reactions WHERE photo_id = ?`
      )
      .get(photoId) as { likes: number | null; dislikes: number | null };

    res.json({
      photoId,
      userReaction: reaction === 'like' || reaction === 'dislike' ? reaction : null,
      likesCount: Number(counts?.likes || 0),
      dislikesCount: Number(counts?.dislikes || 0),
    });
  });

  // Named Comments
  app.post('/api/photos/:photoId/comments', (req, res) => {
    const photoId = req.params.photoId;
    const authorName = String(req.body?.authorName || '').trim().slice(0, 80);
    const commentBody = String(req.body?.body || '').trim().slice(0, 1200);
    if (!authorName || !commentBody) {
      res.status(400).json({ error: 'Name and comment are required' });
      return;
    }

    const exists = db.prepare('SELECT id FROM photos WHERE id = ?').get(photoId);
    if (!exists) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }

    const id = randomHex(12);
    const createdAt = new Date().toISOString();
    db.prepare(`INSERT INTO photo_comments (id, photo_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)`).run(
      id,
      photoId,
      authorName,
      commentBody,
      createdAt
    );

    res.status(201).json({ comment: { id, photoId, authorName, body: commentBody, createdAt } });
  });

  // Stage 2: Clean Unwatermarked Delivery
  app.get('/api/deliver/:deliveryToken', (req, res) => {
    const token = req.params.deliveryToken;
    const g = db
      .prepare(
        `SELECT id, slug, title, client_name, shoot_date, hero_layout, hero_photo_ids, delivery_scope
         FROM galleries WHERE delivery_token = ?`
      )
      .get(token) as Record<string, unknown> | undefined;

    if (!g) {
      res.status(404).json({ error: 'Delivery link is invalid or has been revoked' });
      return;
    }

    const deliverySession = String(req.headers['x-session-id'] || '').trim().slice(0, 80) || 'anonymous';
    const recentDeliveryView = db
      .prepare(
        `SELECT id FROM gallery_views
         WHERE gallery_id = ? AND session_id = ? AND view_type = 'delivery'
           AND viewed_at >= datetime('now', '-10 seconds')
         LIMIT 1`
      )
      .get(g.id, deliverySession);
    if (!recentDeliveryView) {
      db.prepare(
        `INSERT INTO gallery_views (id, gallery_id, session_id, view_type, viewed_at)
         VALUES (?, ?, ?, 'delivery', datetime('now'))`
      ).run(randomHex(12), g.id, deliverySession);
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

    const rows = db.prepare(photoQuery).all(g.id) as Record<string, unknown>[];
    const photos = rows.map((p) => {
      const signed = signToken(
        { purpose: 'local_original', key: String(p.original_key), filename: String(p.original_filename) },
        3600
      );
      const originalUrl = `/api/local-original/${signed}`;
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
    });

    res.json({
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
  });

  // -------------------------------------------------------------------------
  // Public Booking Inquiry Endpoint + Resend Email Alert
  // -------------------------------------------------------------------------
  const DEFAULT_BOOKING_NOTIFY_EMAIL = 'maxim.klinkhamer@gmail.com';
  const DEFAULT_RESEND_FROM = 'max_with_a_camera <onboarding@resend.dev>';
  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const VALID_BOOKING_STATUSES = new Set(['new', 'replied', 'booked', 'archived']);
  const bookingRateBuckets = new Map<string, number[]>();

  function escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function checkBookingRateLimit(ip: string): boolean {
    const now = Date.now();
    const windowMs = 15 * 60 * 1000;
    const recent = (bookingRateBuckets.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= 5) {
      bookingRateBuckets.set(ip, recent);
      return false;
    }
    recent.push(now);
    bookingRateBuckets.set(ip, recent);
    return true;
  }

  async function sendBookingNotificationEmail(booking: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    shootType: string;
    preferredDate: string;
    notes: string;
  }): Promise<'sent' | 'not_configured' | 'failed'> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) return 'not_configured';

    const toEmail = process.env.BOOKING_NOTIFY_EMAIL?.trim() || DEFAULT_BOOKING_NOTIFY_EMAIL;
    const fromEmail = process.env.RESEND_FROM_EMAIL?.trim() || DEFAULT_RESEND_FROM;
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
      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        console.warn('[bookings] Resend API returned', response.status, errBody.slice(0, 200));
        return 'failed';
      }
      return 'sent';
    } catch (err) {
      console.warn('[bookings] Failed to dispatch Resend email:', err instanceof Error ? err.message : err);
      return 'failed';
    }
  }

  app.post('/api/bookings', async (req, res) => {
    const body = req.body || {};
    // Honeypot anti-spam trap: silently succeed without saving or emailing
    if (typeof body.website === 'string' && body.website.trim().length > 0) {
      res.status(201).json({ id: randomHex(8), emailStatus: 'not_configured' });
      return;
    }

    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    if (!checkBookingRateLimit(clientIp)) {
      res.status(429).json({ error: 'Too many booking inquiries in a short time. Please try again in a few minutes.' });
      return;
    }

    const firstName = String(body.firstName || '').trim().slice(0, 80);
    const lastName = String(body.lastName || '').trim().slice(0, 80);
    const email = String(body.email || '').trim().slice(0, 160);
    const phone = String(body.phone || '').trim().slice(0, 40);
    const shootType = String(body.shootType || '').trim().slice(0, 60);
    const preferredDateRaw = String(body.preferredDate || '').trim().slice(0, 32);
    const preferredDate = preferredDateRaw && /^\d{4}-\d{2}-\d{2}$/.test(preferredDateRaw) ? preferredDateRaw : '';
    const notes = String(body.notes || '').trim().slice(0, 4000);

    if (!firstName) {
      res.status(400).json({ error: 'First name is required' });
      return;
    }
    if (!email || !EMAIL_REGEX.test(email) || /[\r\n]/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address' });
      return;
    }

    const id = randomHex(12);
    db.prepare(
      `INSERT INTO bookings (id, first_name, last_name, email, phone, shoot_type, preferred_date, notes, status, email_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', 'not_configured', datetime('now'), datetime('now'))`
    ).run(id, firstName, lastName, email, phone, shootType, preferredDate, notes);

    const emailStatus = await sendBookingNotificationEmail({
      id,
      firstName,
      lastName,
      email,
      phone,
      shootType,
      preferredDate,
      notes,
    });

    db.prepare("UPDATE bookings SET email_status = ?, updated_at = datetime('now') WHERE id = ?").run(emailStatus, id);

    res.status(201).json({ id, emailStatus });
  });

  // -------------------------------------------------------------------------
  // Admin Auth Endpoints
  // -------------------------------------------------------------------------
  app.get('/api/admin/auth/status', (req, res) => {
    const authenticated = isAdminAuthenticated(req);
    const envPasswordConfigured = Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0);
    const stored = db.prepare("SELECT value FROM admin_settings WHERE key = 'admin_password_hash'").get() as
      | { value: string }
      | undefined;

    res.json({
      authenticated,
      envPasswordConfigured,
      needsSetup: !envPasswordConfigured && !stored,
    });
  });

  app.post('/api/admin/auth/setup', (req, res) => {
    if (!verifyCsrf(req)) {
      res.status(403).json({ error: 'Invalid request origin' });
      return;
    }
    if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0) {
      res.status(409).json({ error: 'Admin password is already configured via ADMIN_PASSWORD secret' });
      return;
    }
    const existing = db.prepare("SELECT value FROM admin_settings WHERE key = 'admin_password_hash'").get();
    if (existing) {
      res.status(409).json({ error: 'Admin password has already been claimed' });
      return;
    }
    const password = String(req.body?.password || '');
    if (password.length < 8) {
      res.status(400).json({ error: 'Choose an admin password of at least 8 characters' });
      return;
    }
    const hashed = hashSecret(password);
    db.prepare(
      `INSERT INTO admin_settings (key, value, updated_at) VALUES ('admin_password_hash', ?, datetime('now'))`
    ).run(hashed);

    const jwt = signToken({ role: 'admin' });
    setAdminCookie(res, jwt, 60 * 60 * 24 * 7);
    res.status(201).json({ authenticated: true, sessionToken: jwt });
  });

  app.post('/api/admin/auth/login', (req, res) => {
    if (!verifyCsrf(req)) {
      res.status(403).json({ error: 'Invalid request origin' });
      return;
    }
    const candidate = String(req.body?.password || '');
    let valid = false;

    if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0) {
      const configured = process.env.ADMIN_PASSWORD.trim();
      valid = constantTimeStringEqual(candidate, configured) || constantTimeStringEqual(candidate.trim(), configured);
    } else {
      const stored = db.prepare("SELECT value FROM admin_settings WHERE key = 'admin_password_hash'").get() as
        | { value: string }
        | undefined;
      if (stored) {
        valid = verifySecret(candidate, stored.value);
      }
    }

    if (!valid) {
      res.status(401).json({ error: 'Invalid admin password' });
      return;
    }
    const jwt = signToken({ role: 'admin' });
    setAdminCookie(res, jwt, 60 * 60 * 24 * 7);
    res.json({ authenticated: true, sessionToken: jwt });
  });

  app.post('/api/admin/auth/logout', (req, res) => {
    if (!verifyCsrf(req)) {
      res.status(403).json({ error: 'Invalid request origin' });
      return;
    }
    setAdminCookie(res, '', 0);
    res.json({ authenticated: false });
  });

  // Admin Auth Middleware
  const requireAdmin: express.RequestHandler = (req, res, next) => {
    if (!verifyCsrf(req)) {
      res.status(403).json({ error: 'Invalid request origin' });
      return;
    }
    if (!isAdminAuthenticated(req)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    next();
  };

  // Admin Overview
  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const gRows = db
      .prepare(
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
      )
      .all() as Record<string, unknown>[];

    const pRows = db
      .prepare('SELECT * FROM portfolio_items ORDER BY priority DESC, featured DESC, sort_order ASC, created_at DESC')
      .all() as Record<string, unknown>[];

    const galleryStorage = gRows.reduce((acc, row) => acc + Number(row.storage_bytes || 0), 0);
    const portfolioStorage = pRows.reduce((acc, row) => acc + Number(row.size_bytes || 0), 0);
    const unreadBookingsRow = db
      .prepare("SELECT COUNT(*) AS count FROM bookings WHERE status = 'new'")
      .get() as { count: number } | undefined;

    res.json({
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
        coverUrl: g.cover_key ? getPreviewUrl(String(g.cover_key)) : null,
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
        imageUrl: getPreviewUrl(String(r.image_key)),
        width: Number(r.width || 1600),
        height: Number(r.height || 1200),
        sizeBytes: Number(r.size_bytes || 0),
        sortOrder: Number(r.sort_order || 0),
        priority: Number(r.priority || 0),
        featured: Boolean(r.featured),
        isSeeded: Boolean(r.is_seeded),
      })),
    });
  });

  // Admin Gallery Views Analytics (Daily Time-Series for Recharts)
  app.get('/api/admin/analytics/views', requireAdmin, (req, res) => {
    const rawDays = Number(req.query.days || 30);
    const days = [7, 14, 30, 90].includes(rawDays) ? rawDays : 30;
    const rawGalleryId = String(req.query.galleryId || 'all').trim();
    const galleryFilterId =
      rawGalleryId !== 'all' && /^[a-zA-Z0-9_-]{1,64}$/.test(rawGalleryId) ? rawGalleryId : 'all';

    // Build continuous daily date buckets (UTC) from today - (days - 1) through today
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

    const dailyRows = (
      galleryFilterId === 'all'
        ? db
            .prepare(
              `SELECT substr(viewed_at, 1, 10) AS day,
                      COUNT(*) AS views,
                      COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
               FROM gallery_views
               WHERE substr(viewed_at, 1, 10) >= ?
               GROUP BY day
               ORDER BY day ASC`
            )
            .all(startIso)
        : db
            .prepare(
              `SELECT substr(viewed_at, 1, 10) AS day,
                      COUNT(*) AS views,
                      COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
               FROM gallery_views
               WHERE gallery_id = ? AND substr(viewed_at, 1, 10) >= ?
               GROUP BY day
               ORDER BY day ASC`
            )
            .all(galleryFilterId, startIso)
    ) as Array<{ day: string; views: number; unique_visitors: number }>;

    for (const row of dailyRows) {
      const bucket = bucketMap.get(row.day);
      if (bucket) {
        bucket.views = Number(row.views || 0);
        bucket.uniqueVisitors = Number(row.unique_visitors || 0);
      }
    }

    const summaryRow = (
      galleryFilterId === 'all'
        ? db
            .prepare(
              `SELECT COUNT(*) AS total_views,
                      SUM(CASE WHEN substr(viewed_at, 1, 10) >= ? THEN 1 ELSE 0 END) AS views_in_range,
                      COUNT(DISTINCT CASE WHEN substr(viewed_at, 1, 10) >= ? THEN NULLIF(session_id, '') END) AS unique_visitors,
                      MAX(viewed_at) AS last_viewed_at
               FROM gallery_views`
            )
            .get(startIso, startIso)
        : db
            .prepare(
              `SELECT COUNT(*) AS total_views,
                      SUM(CASE WHEN substr(viewed_at, 1, 10) >= ? THEN 1 ELSE 0 END) AS views_in_range,
                      COUNT(DISTINCT CASE WHEN substr(viewed_at, 1, 10) >= ? THEN NULLIF(session_id, '') END) AS unique_visitors,
                      MAX(viewed_at) AS last_viewed_at
               FROM gallery_views
               WHERE gallery_id = ?`
            )
            .get(startIso, startIso, galleryFilterId)
    ) as {
      total_views: number | null;
      views_in_range: number | null;
      unique_visitors: number | null;
      last_viewed_at: string | null;
    };

    const byGalleryRows = db
      .prepare(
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
      .all(startIso, startIso) as Array<Record<string, unknown>>;

    res.json({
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
  });

  // Create Gallery
  app.post('/api/admin/galleries', requireAdmin, (req, res) => {
    const body = req.body || {};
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
    const pinHash = pinRaw ? hashSecret(pinRaw) : null;

    if (!title || !clientName || !slug) {
      res.status(400).json({ error: 'Photoshoot title, client name, and URL slug are required' });
      return;
    }

    const exists = db.prepare('SELECT id FROM galleries WHERE slug = ?').get(slug);
    if (exists) {
      res.status(409).json({ error: 'That URL slug is already in use' });
      return;
    }

    const id = randomHex(12);
    db.prepare(
      `INSERT INTO galleries (id, slug, title, client_name, shoot_date, hero_layout, hero_photo_ids,
        access_pin_hash, allow_proof_download, is_listed, watermark_preset, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, datetime('now'), datetime('now'))`
    ).run(id, slug, title, clientName, shootDate, heroLayout, pinHash, allowProofDownload, isListed, watermarkPreset);

    res.status(201).json({ id, slug });
  });

  // Admin Gallery Detail
  app.get('/api/admin/galleries/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const g = db.prepare('SELECT * FROM galleries WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!g) {
      res.status(404).json({ error: 'Gallery not found' });
      return;
    }

    const photoRows = db
      .prepare('SELECT * FROM photos WHERE gallery_id = ? ORDER BY sort_order ASC, created_at ASC')
      .all(id) as Record<string, unknown>[];

    const reactionRows = db
      .prepare(
        `SELECT r.photo_id, r.reaction FROM photo_reactions r INNER JOIN photos p ON p.id = r.photo_id WHERE p.gallery_id = ?`
      )
      .all(id) as { photo_id: string; reaction: 'like' | 'dislike' }[];

    const commentRows = db
      .prepare(
        `SELECT c.id, c.photo_id, c.author_name, c.body, c.created_at
         FROM photo_comments c INNER JOIN photos p ON p.id = c.photo_id
         WHERE p.gallery_id = ? ORDER BY c.created_at ASC`
      )
      .all(id) as { id: string; photo_id: string; author_name: string; body: string; created_at: string }[];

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
        previewUrl: getPreviewUrl(String(p.preview_key)),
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

    const viewStats = db
      .prepare('SELECT COUNT(*) AS view_count, MAX(viewed_at) AS last_viewed_at FROM gallery_views WHERE gallery_id = ?')
      .get(id) as { view_count: number | null; last_viewed_at: string | null };

    res.json({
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
  });

  // Update Gallery
  app.patch('/api/admin/galleries/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const existing = db.prepare('SELECT * FROM galleries WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Gallery not found' });
      return;
    }

    const body = req.body || {};
    const title = body.title !== undefined ? String(body.title).trim().slice(0, 140) : String(existing.title);
    const clientName = body.clientName !== undefined ? String(body.clientName).trim().slice(0, 120) : String(existing.client_name);
    const shootDate = body.shootDate !== undefined ? String(body.shootDate).trim().slice(0, 32) : String(existing.shoot_date);
    const slug = body.slug !== undefined ? sanitizeSlug(String(body.slug)) : String(existing.slug);
    const heroLayout =
      body.heroLayout && ['single', 'split', 'triptych', 'quad'].includes(String(body.heroLayout))
        ? String(body.heroLayout)
        : String(existing.hero_layout);
    const heroPhotoIds = Array.isArray(body.heroPhotoIds)
      ? JSON.stringify(body.heroPhotoIds.filter((x: unknown): x is string => typeof x === 'string').slice(0, 4))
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
      pinHash = hashSecret(body.pin.trim());
    }

    db.prepare(
      `UPDATE galleries
       SET slug = ?, title = ?, client_name = ?, shoot_date = ?, hero_layout = ?, hero_photo_ids = ?,
           access_pin_hash = ?, allow_proof_download = ?, is_listed = ?, watermark_preset = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(slug, title, clientName, shootDate, heroLayout, heroPhotoIds, pinHash, allowProofDownload, isListed, watermarkPreset, id);

    res.json({ ok: true });
  });

  // Delete Gallery + Local/R2 Files
  app.delete('/api/admin/galleries/:id', requireAdmin, async (req, res) => {
    const id = req.params.id;
    const photos = db
      .prepare('SELECT preview_key, original_key, is_seeded FROM photos WHERE gallery_id = ?')
      .all(id) as { preview_key: string; original_key: string; is_seeded: number }[];

    for (const p of photos) {
      if (!p.is_seeded) {
        await Promise.all([deleteMediaKey(p.preview_key), deleteMediaKey(p.original_key)]);
      }
    }
    db.prepare('DELETE FROM galleries WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Presign Dual Upload URLs (Local signed PUT mirror)
  app.post('/api/admin/galleries/:id/presign-upload', requireAdmin, (req, res) => {
    const id = req.params.id;
    const g = db.prepare('SELECT slug FROM galleries WHERE id = ?').get(id) as { slug: string } | undefined;
    if (!g) {
      res.status(404).json({ error: 'Gallery not found' });
      return;
    }

    const sanitized = sanitizeFilename(String(req.body?.originalFilename || 'photo.jpg'));
    const photoId = randomHex(10);
    const previewKey = `previews/${g.slug}/${photoId}.webp`;
    const originalKey = `originals/${g.slug}/${photoId}-${sanitized}`;

    const previewToken = signToken({ purpose: 'local_upload', key: previewKey }, 900);
    const originalToken = signToken({ purpose: 'local_upload', key: originalKey }, 900);

    res.json({
      photoId,
      previewKey,
      originalKey,
      previewUploadUrl: `/api/local-upload/${previewToken}`,
      originalUploadUrl: `/api/local-upload/${originalToken}`,
    });
  });

  // Register Uploaded Photo
  app.post('/api/admin/galleries/:id/photos', requireAdmin, (req, res) => {
    const galleryId = req.params.id;
    const body = req.body || {};
    const photoId = String(body.photoId || randomHex(10));
    const originalFilename = sanitizeFilename(String(body.originalFilename || 'photo.jpg'));
    const previewKey = String(body.previewKey || '');
    const originalKey = String(body.originalKey || '');
    const width = Math.max(1, Number(body.width || 1600));
    const height = Math.max(1, Number(body.height || 1067));
    const originalSizeBytes = Math.max(0, Number(body.originalSizeBytes || 0));
    const previewSizeBytes = Math.max(0, Number(body.previewSizeBytes || 0));

    const maxRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM photos WHERE gallery_id = ?')
      .get(galleryId) as { max_order: number };
    const nextOrder = Number(maxRow?.max_order ?? -1) + 1;

    db.prepare(
      `INSERT INTO photos (id, gallery_id, original_filename, preview_key, original_key, width, height,
         original_size_bytes, preview_size_bytes, sort_order, is_seeded, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))`
    ).run(photoId, galleryId, originalFilename, previewKey, originalKey, width, height, originalSizeBytes, previewSizeBytes, nextOrder);

    res.status(201).json({ id: photoId });
  });

  // Reorder Gallery Photos
  app.patch('/api/admin/galleries/:id/reorder', requireAdmin, (req, res) => {
    const galleryId = req.params.id;
    const photoIds = req.body?.photoIds;
    if (!Array.isArray(photoIds)) {
      res.status(400).json({ error: 'photoIds array required' });
      return;
    }
    const update = db.prepare('UPDATE photos SET sort_order = ? WHERE id = ? AND gallery_id = ?');
    const tx = db.transaction((ids: string[]) => {
      ids.forEach((pid, idx) => update.run(idx, pid, galleryId));
    });
    tx(photoIds.filter((x: unknown): x is string => typeof x === 'string'));
    res.json({ ok: true });
  });

  // Delete Single Photo
  app.delete('/api/admin/photos/:photoId', requireAdmin, async (req, res) => {
    const photoId = req.params.photoId;
    const photo = db
      .prepare('SELECT preview_key, original_key, is_seeded FROM photos WHERE id = ?')
      .get(photoId) as { preview_key: string; original_key: string; is_seeded: number } | undefined;
    if (!photo) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
    if (!photo.is_seeded) {
      await Promise.all([deleteMediaKey(photo.preview_key), deleteMediaKey(photo.original_key)]);
    }
    db.prepare('DELETE FROM photos WHERE id = ?').run(photoId);
    res.json({ ok: true });
  });

  // Generate / Revoke / Update Delivery Link
  app.post('/api/admin/galleries/:id/delivery', requireAdmin, (req, res) => {
    const galleryId = req.params.id;
    const action = req.body?.action;
    const scope = req.body?.scope === 'all' ? 'all' : 'liked';

    if (action === 'revoke') {
      db.prepare("UPDATE galleries SET delivery_token = NULL, updated_at = datetime('now') WHERE id = ?").run(galleryId);
      res.json({ deliveryToken: null, deliveryScope: scope });
      return;
    }
    if (action === 'scope') {
      db.prepare("UPDATE galleries SET delivery_scope = ?, updated_at = datetime('now') WHERE id = ?").run(scope, galleryId);
      const row = db.prepare('SELECT delivery_token FROM galleries WHERE id = ?').get(galleryId) as
        | { delivery_token: string | null }
        | undefined;
      res.json({ deliveryToken: row?.delivery_token || null, deliveryScope: scope });
      return;
    }

    const token = randomHex(18);
    db.prepare("UPDATE galleries SET delivery_token = ?, delivery_scope = ?, updated_at = datetime('now') WHERE id = ?").run(
      token,
      scope,
      galleryId
    );
    res.json({ deliveryToken: token, deliveryScope: scope });
  });

  // Portfolio Presign, R2/Media Sync & CRUD
  app.post('/api/admin/portfolio/sync-r2', requireAdmin, (_req, res) => {
    const IMAGE_KEY_RE = /\.(jpe?g|png|webp|avif|gif)$/i;
    const HEX_ID_RE = /^[a-f0-9]{16,32}$/i;
    const portfolioDir = path.join(MEDIA_ROOT, 'portfolio');
    const discovered: Array<{ key: string; size: number }> = [];

    if (fs.existsSync(portfolioDir)) {
      for (const entry of fs.readdirSync(portfolioDir, { withFileTypes: true })) {
        if (!entry.isFile() || !IMAGE_KEY_RE.test(entry.name)) continue;
        const fullPath = path.join(portfolioDir, entry.name);
        const stat = fs.statSync(fullPath);
        discovered.push({ key: `portfolio/${entry.name}`, size: stat.size });
      }
    }

    const existingRows = db.prepare('SELECT image_key FROM portfolio_items').all() as Array<{ image_key: string }>;
    const existingKeys = new Set(existingRows.map((r) => String(r.image_key)));
    const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM portfolio_items').get() as {
      max_order: number;
    };
    let nextOrder = Number(maxRow?.max_order ?? -1) + 1;

    const insertStmt = db.prepare(
      `INSERT INTO portfolio_items (id, title, client_name, category, location, year, image_key, width, height, size_bytes, sort_order, priority, featured, is_seeded, created_at)
       VALUES (?, ?, '', '', '', '', ?, 1600, 1200, ?, ?, 0, 0, 0, datetime('now'))`
    );

    let imported = 0;
    let skipped = 0;
    const tx = db.transaction(() => {
      for (const obj of discovered) {
        if (existingKeys.has(obj.key)) {
          skipped++;
          continue;
        }
        const basename = (obj.key.split('/').pop() || '').replace(/\.[^.]+$/, '');
        const title = HEX_ID_RE.test(basename) ? '' : basename.replace(/[-_]+/g, ' ').trim().slice(0, 120);
        insertStmt.run(randomHex(10), title, obj.key, obj.size, nextOrder++);
        imported++;
      }
    });
    tx();

    res.json({ imported, skipped, totalFound: discovered.length });
  });

  app.post('/api/admin/portfolio/presign-upload', requireAdmin, (_req, res) => {
    const itemId = randomHex(10);
    const imageKey = `portfolio/${itemId}.webp`;
    const token = signToken({ purpose: 'local_upload', key: imageKey }, 900);
    res.json({ itemId, imageKey, uploadUrl: `/api/local-upload/${token}` });
  });

  app.post('/api/admin/portfolio', requireAdmin, (req, res) => {
    const body = req.body || {};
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

    const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM portfolio_items').get() as {
      max_order: number;
    };
    const nextOrder = Number(maxRow?.max_order ?? -1) + 1;

    db.prepare(
      `INSERT INTO portfolio_items (id, title, client_name, category, location, year, image_key, width, height, size_bytes, sort_order, priority, featured, is_seeded, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))`
    ).run(id, title, clientName, category, location, year, imageKey, width, height, sizeBytes, nextOrder, priority, featured);

    res.status(201).json({ id });
  });

  app.patch('/api/admin/portfolio/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const current = db.prepare('SELECT * FROM portfolio_items WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!current) {
      res.status(404).json({ error: 'Portfolio item not found' });
      return;
    }
    const body = req.body || {};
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

    db.prepare(
      `UPDATE portfolio_items SET title = ?, client_name = ?, category = ?, location = ?, year = ?, priority = ?, featured = ? WHERE id = ?`
    ).run(
      body.title !== undefined ? String(body.title).trim().slice(0, 120) : current.title,
      body.clientName !== undefined ? String(body.clientName).trim().slice(0, 120) : current.client_name,
      body.category !== undefined ? String(body.category).trim().slice(0, 240) : current.category,
      body.location !== undefined ? String(body.location).trim().slice(0, 80) : current.location,
      body.year !== undefined ? String(body.year).trim().slice(0, 12) : current.year,
      nextPriority,
      nextFeatured,
      id
    );
    res.json({ ok: true });
  });

  app.delete('/api/admin/portfolio/:id', requireAdmin, async (req, res) => {
    const id = req.params.id;
    const item = db.prepare('SELECT image_key, is_seeded FROM portfolio_items WHERE id = ?').get(id) as
      | { image_key: string; is_seeded: number }
      | undefined;
    if (!item) {
      res.status(404).json({ error: 'Portfolio item not found' });
      return;
    }
    if (!item.is_seeded && item.image_key && !item.image_key.startsWith('/')) {
      await deleteMediaKey(item.image_key);
    }
    db.prepare('DELETE FROM portfolio_items WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Admin Bookings Inbox Routes
  app.get('/api/admin/bookings', requireAdmin, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM bookings ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];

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
    res.json({
      bookings,
      unreadCount,
      emailConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
      notifyEmail: process.env.BOOKING_NOTIFY_EMAIL?.trim() || DEFAULT_BOOKING_NOTIFY_EMAIL,
    });
  });

  app.patch('/api/admin/bookings/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const status = String(req.body?.status || '').trim();
    if (!VALID_BOOKING_STATUSES.has(status)) {
      res.status(400).json({ error: 'Invalid booking status' });
      return;
    }
    const existing = db.prepare('SELECT id FROM bookings WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }
    db.prepare("UPDATE bookings SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, id);
    res.json({ ok: true });
  });

  app.delete('/api/admin/bookings/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const existing = db.prepare('SELECT id FROM bookings WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }
    db.prepare('DELETE FROM bookings WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Vite Middleware (Dev) or Static Dist (Prod)
  // -------------------------------------------------------------------------
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`max_with_a_camera preview server listening on http://localhost:${PORT}`);
  });
}

startServer();
