import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  ALLOWED_PUBLIC_SHARE_MEDIA_RE,
  NAS_PREVIEW_SUBDIR,
  buildNasPublicUrl,
  checkNasHealth,
  createNasFolder,
  deleteFileFromNas,
  deleteNasFilesInBatches,
  fetchOriginalFromNas,
  getNasConfig,
  getNasPreviewFilename,
  getNasPreviewLocation,
  hasInternalPreviewSegment,
  isFolderMarkerFile,
  isPreviewableImageName,
  listNasFolder,
  moveDirectoryOnNas,
  moveFileOnNas,
  normalizeNasRelativePath,
  probeNasAndTermuxTelemetry,
  resolvePathWithinRoot,
  resolveUniqueNasFilename,
  sanitizeNasFilename,
  sanitizeNasFolderSegment,
  uploadChunkToNas,
  uploadFileToNas,
  validateNasUploadFolder,
  type NasFileEntry,
} from './lib/nasGateway';
import {
  API_SECURITY_HEADERS,
  BLOCKED_DANGEROUS_EXT_RE,
  CHUNK_UPLOAD_ID_RE,
  MAX_STUDIO_UPLOAD_BYTES,
  NAS_MAX_CHUNKS,
  NAS_MAX_CHUNKED_FILE_BYTES,
  extractClientIpFromHeaders,
  resolveSafeStreamHeaders,
  validateAdminDriveChunk,
  validateAdminDriveUpload,
  validateNasPreviewBlob,
  verifyMediaMagicBytes,
} from './lib/security';
import {
  buildNasAlertEmail,
  evaluateNasAlerts,
  getDefaultNasAlertConfig,
  sanitizeBatteryDrainState,
  sanitizeNasAlertConfig,
  updateBatteryDrainStateAndEstimate,
  type BatteryDischargeHistoryPoint,
  type BatteryDrainState,
  type BatteryEstimate,
  type NasActiveAlert,
  type NasAlertConfig,
  type NasAlertLogItem,
} from './lib/nasAlerts';
import {
  getCountryName,
  normalizeCountryCode,
  normalizeVisitedRoute,
  sanitizeErrorPath,
} from './lib/analytics';

dotenv.config();

const PORT = 3000;
const ADMIN_COOKIE_NAME = 'mwac_admin_session';
const IMAGE_KEY_RE = /\.(jpe?g|png|webp|avif|gif)$/i;
const HEX_ID_RE = /^[a-f0-9]{16,32}$/i;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const MEDIA_ROOT = path.resolve(DATA_DIR, 'media');
const DB_PATH = path.resolve(DATA_DIR, 'local-preview.db');

fs.mkdirSync(path.join(MEDIA_ROOT, 'portfolio'), { recursive: true });

// ---------------------------------------------------------------------------
// SQLite Initialization (Executes exact schema.sql + idempotent upgrades)
// ---------------------------------------------------------------------------

const db = new Database(DB_PATH);
db.pragma('foreign_keys = ON');
const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'schema.sql'), 'utf-8');
db.exec(schemaSql);

const portfolioColumns = db.prepare('PRAGMA table_info(portfolio_items)').all() as Array<{ name: string }>;
if (!portfolioColumns.some((col) => col.name === 'client_name')) {
  db.exec("ALTER TABLE portfolio_items ADD COLUMN client_name TEXT NOT NULL DEFAULT ''");
}
if (!portfolioColumns.some((col) => col.name === 'priority')) {
  db.exec('ALTER TABLE portfolio_items ADD COLUMN priority INTEGER NOT NULL DEFAULT 0');
  db.prepare('UPDATE portfolio_items SET priority = 5 WHERE featured = 1 AND priority = 0').run();
}

const photoColumns = db.prepare('PRAGMA table_info(photos)').all() as Array<{ name: string }>;
if (!photoColumns.some((col) => col.name === 'original_bytes')) {
  db.exec('ALTER TABLE photos ADD COLUMN original_bytes INTEGER NOT NULL DEFAULT 0');
  db.prepare('UPDATE photos SET original_bytes = original_size_bytes WHERE original_bytes = 0 AND original_size_bytes > 0').run();
}
if (!photoColumns.some((col) => col.name === 'preview_bytes')) {
  db.exec('ALTER TABLE photos ADD COLUMN preview_bytes INTEGER NOT NULL DEFAULT 0');
  db.prepare('UPDATE photos SET preview_bytes = preview_size_bytes WHERE preview_bytes = 0 AND preview_size_bytes > 0').run();
}

db.exec(`
  CREATE TABLE IF NOT EXISTS rate_limits (
    bucket_key TEXT PRIMARY KEY,
    hits INTEGER NOT NULL DEFAULT 1,
    window_start INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS nas_alert_log (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    severity TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    email_status TEXT NOT NULL DEFAULT 'not_configured',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_nas_alert_log_code_time ON nas_alert_log(code, created_at DESC);
  CREATE TABLE IF NOT EXISTS site_visits (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    section TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT 'UNKNOWN',
    session_id TEXT NOT NULL DEFAULT '',
    visited_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS site_errors (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    status_code INTEGER NOT NULL DEFAULT 500,
    error_kind TEXT NOT NULL DEFAULT 'server_error',
    country TEXT NOT NULL DEFAULT 'UNKNOWN',
    occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_site_visits_time ON site_visits(visited_at);
  CREATE INDEX IF NOT EXISTS idx_site_visits_path ON site_visits(path, visited_at);
  CREATE INDEX IF NOT EXISTS idx_site_visits_country ON site_visits(country, visited_at);
  CREATE INDEX IF NOT EXISTS idx_site_errors_time ON site_errors(occurred_at);
`);

function getReqClientIp(req: express.Request): string {
  const fromHeaders = extractClientIpFromHeaders((name) => {
    const val = req.headers[name.toLowerCase()];
    return Array.isArray(val) ? val[0] : val;
  });
  if (fromHeaders !== 'unknown') return fromHeaders;
  return String(req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function checkSqliteRateLimit(
  bucketKey: string,
  maxHits: number,
  windowSeconds: number
): { allowed: boolean; retryAfterSeconds: number } {
  const nowSec = Math.floor(Date.now() / 1000);
  const existing = db
    .prepare('SELECT hits, window_start FROM rate_limits WHERE bucket_key = ?')
    .get(bucketKey) as { hits: number; window_start: number } | undefined;

  if (!existing || nowSec - Number(existing.window_start) >= windowSeconds) {
    db.prepare(
      `INSERT INTO rate_limits (bucket_key, hits, window_start) VALUES (?, 1, ?)
       ON CONFLICT(bucket_key) DO UPDATE SET hits = 1, window_start = excluded.window_start`
    ).run(bucketKey, nowSec);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const nextHits = Number(existing.hits) + 1;
  if (nextHits > maxHits) {
    return { allowed: false, retryAfterSeconds: Math.max(1, windowSeconds - (nowSec - Number(existing.window_start))) };
  }
  db.prepare('UPDATE rate_limits SET hits = ? WHERE bucket_key = ?').run(nextHits, bucketKey);
  return { allowed: true, retryAfterSeconds: 0 };
}

function clearSqliteRateLimit(bucketKey: string): void {
  db.prepare('DELETE FROM rate_limits WHERE bucket_key = ?').run(bucketKey);
}

function loadNasAlertConfigLocal(): NasAlertConfig {
  const fallbackEmail = process.env.BOOKING_NOTIFY_EMAIL?.trim() || 'maxim.klinkhamer@gmail.com';
  try {
    const row = db.prepare("SELECT value FROM admin_settings WHERE key = 'nas_alert_config'").get() as
      | { value: string }
      | undefined;
    if (row?.value) {
      return sanitizeNasAlertConfig(JSON.parse(row.value) as Record<string, unknown>, fallbackEmail);
    }
  } catch {
    // ignore parse errors
  }
  return getDefaultNasAlertConfig(fallbackEmail);
}

function saveNasAlertConfigLocal(config: NasAlertConfig): void {
  db.prepare(
    `INSERT INTO admin_settings (key, value, updated_at) VALUES ('nas_alert_config', ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(JSON.stringify(config));
}

function fetchRecentAlertLogsLocal(limit = 15): NasAlertLogItem[] {
  const rows = db
    .prepare('SELECT id, code, severity, title, message, email_status, created_at FROM nas_alert_log ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    code: String(r.code),
    severity: (r.severity === 'critical' || r.severity === 'warning' ? r.severity : 'info') as NasAlertLogItem['severity'],
    title: String(r.title),
    message: String(r.message),
    emailStatus: (r.email_status === 'sent' || r.email_status === 'failed' || r.email_status === 'cooldown'
      ? r.email_status
      : 'not_configured') as NasAlertLogItem['emailStatus'],
    createdAt: String(r.created_at),
  }));
}

async function sendNasAlertEmailLocal(
  recipientEmail: string,
  payload: { subject: string; text: string; html: string }
): Promise<'sent' | 'not_configured' | 'failed'> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return 'not_configured';
  const fromEmail = process.env.RESEND_FROM_EMAIL?.trim() || 'max_with_a_camera <onboarding@resend.dev>';
  const safeTo = recipientEmail.replace(/[\r\n]+/g, '').trim();
  if (!safeTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(safeTo)) return 'failed';

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [safeTo],
        subject: payload.subject.replace(/[\r\n]+/g, ' ').slice(0, 140),
        html: payload.html,
        text: payload.text,
      }),
    });
    return response.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

function loadBatteryDrainStateLocal(): BatteryDrainState | null {
  try {
    const row = db.prepare("SELECT value FROM admin_settings WHERE key = 'nas_battery_drain_state'").get() as
      | { value: string }
      | undefined;
    if (row?.value) {
      return sanitizeBatteryDrainState(JSON.parse(row.value));
    }
  } catch {
    // ignore
  }
  return null;
}

function saveBatteryDrainStateLocal(state: BatteryDrainState): void {
  try {
    db.prepare(
      `INSERT INTO admin_settings (key, value, updated_at) VALUES ('nas_battery_drain_state', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    ).run(JSON.stringify(state));
  } catch {
    // ignore
  }
}

async function evaluateAndDispatchNasAlertsLocal(
  health: Awaited<ReturnType<typeof probeNasAndTermuxTelemetry>>['health'],
  termux: Awaited<ReturnType<typeof probeNasAndTermuxTelemetry>>['termux'],
  gatewayUrl: string,
  mode: 'nas' | 'local'
): Promise<{
  batteryEstimate: BatteryEstimate | null;
  batteryDischargeHistory: BatteryDischargeHistoryPoint[];
  alerts: NasActiveAlert[];
  alertConfig: NasAlertConfig;
  emailConfigured: boolean;
  recentAlerts: NasAlertLogItem[];
  emailedCount: number;
}> {
  const alertConfig = loadNasAlertConfigLocal();
  const prevDrainState = loadBatteryDrainStateLocal();
  const { nextState, estimate: batteryEstimate, stateChanged } = updateBatteryDrainStateAndEstimate(
    prevDrainState,
    termux
  );
  if (stateChanged && nextState) {
    saveBatteryDrainStateLocal(nextState);
  }

  const alerts = evaluateNasAlerts(health, termux, alertConfig, mode, batteryEstimate);
  const emailConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
  let emailedCount = 0;

  const emailCandidates = alertConfig.enabled ? alerts.filter((a) => a.shouldEmail) : [];
  if (emailCandidates.length > 0) {
    const cooldownModifier = `-${Math.max(5, alertConfig.cooldownMinutes)} minutes`;
    const dueAlerts: NasActiveAlert[] = [];
    for (const alert of emailCandidates) {
      const recent = db
        .prepare(
          `SELECT id FROM nas_alert_log
           WHERE code = ? AND email_status IN ('sent', 'not_configured')
             AND created_at >= datetime('now', ?)
           LIMIT 1`
        )
        .get(alert.code, cooldownModifier);
      if (!recent) dueAlerts.push(alert);
    }

    if (dueAlerts.length > 0) {
      const emailPayload = buildNasAlertEmail({ alerts: dueAlerts, health, termux, gatewayUrl, batteryEstimate });
      const status = await sendNasAlertEmailLocal(alertConfig.recipientEmail, emailPayload);
      if (status === 'sent') emailedCount = dueAlerts.length;
      const insertLog = db.prepare(
        `INSERT INTO nas_alert_log (id, code, severity, title, message, email_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
      );
      for (const alert of dueAlerts) {
        insertLog.run(randomHex(10), alert.code, alert.severity, alert.title, alert.message, status);
      }
    }
  }

  return {
    batteryEstimate,
    batteryDischargeHistory: nextState?.history ?? prevDrainState?.history ?? [],
    alerts,
    alertConfig,
    emailConfigured,
    recentAlerts: fetchRecentAlertLogsLocal(15),
    emailedCount,
  };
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
  return sanitizeNasFilename(raw);
}

function safeMediaPath(key: string, allowRoot = false): string | null {
  const normalized = normalizeNasRelativePath(key, allowRoot);
  if (normalized === null) return null;
  if (!normalized) return allowRoot ? MEDIA_ROOT : null;
  const resolved = path.resolve(MEDIA_ROOT, normalized);
  if (!resolved.startsWith(MEDIA_ROOT + path.sep)) return null;
  return resolved;
}

const DRIVE_IMAGE_RE = /\.(jpe?g|png|webp|avif|gif|heic|heif)$/i;
const DRIVE_VIDEO_RE = /\.(mp4|mov|m4v|webm)$/i;
const DRIVE_DOC_RE = /\.(pdf|txt|md|csv|json|zip|rar|7z|doc|docx|xls|xlsx)$/i;

function classifyDriveKind(filename: string, isDirectory: boolean): 'folder' | 'image' | 'video' | 'document' | 'other' {
  if (isDirectory) return 'folder';
  if (DRIVE_IMAGE_RE.test(filename)) return 'image';
  if (DRIVE_VIDEO_RE.test(filename)) return 'video';
  if (DRIVE_DOC_RE.test(filename)) return 'document';
  return 'other';
}

function guessMediaMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.m4v')) return 'video/x-m4v';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

function isSafeShareUploadFile(file: Blob, filename: string): boolean {
  if (!ALLOWED_PUBLIC_SHARE_MEDIA_RE.test(filename)) return false;
  const mime = (file.type || '').toLowerCase().trim();
  if (!mime || mime === 'application/octet-stream') return true;
  if (mime === 'image/svg+xml' || mime.includes('html') || mime.includes('javascript') || mime.includes('script')) {
    return false;
  }
  return mime.startsWith('image/') || mime.startsWith('video/');
}

function isShareExpired(expiresAt: unknown): boolean {
  if (!expiresAt || typeof expiresAt !== 'string') return false;
  const trimmed = expiresAt.trim();
  if (!trimmed) return false;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return false;
  return Date.now() > parsed;
}

function formatShareRow(row: Record<string, unknown>) {
  const maxTotalMb = Math.max(50, Number(row.max_total_mb || 2048));
  const totalUploadedBytes = Math.max(0, Number(row.total_uploaded_bytes || 0));
  const maxTotalBytes = maxTotalMb * 1024 * 1024;
  return {
    id: String(row.id),
    token: String(row.token),
    title: String(row.title),
    description: String(row.description || ''),
    rootPath: String(row.root_path),
    allowUploads: Boolean(row.allow_uploads),
    maxFileMb: Math.min(95, Math.max(1, Number(row.max_file_mb || 50))),
    maxTotalMb,
    totalUploadedBytes,
    remainingBytes: Math.max(0, maxTotalBytes - totalUploadedBytes),
    hasPin: Boolean(row.access_pin_hash),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function listLocalMediaFolder(folderPath: string): NasFileEntry[] {
  const dir = safeMediaPath(folderPath, true);
  if (!dir || !fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: NasFileEntry[] = [];
  for (const entry of entries) {
    if (entry.name === '.' || entry.name === '..' || isFolderMarkerFile(entry.name)) continue;
    const full = path.join(dir, entry.name);
    let size = 0;
    let modifiedAt: string | null = null;
    try {
      const st = fs.statSync(full);
      size = entry.isDirectory() ? 0 : st.size;
      modifiedAt = st.mtime.toISOString();
    } catch {
      // ignore stat errors
    }
    results.push({
      name: entry.name,
      path: folderPath ? `${folderPath}/${entry.name}` : entry.name,
      size,
      isDirectory: entry.isDirectory(),
      modifiedAt,
    });
  }
  results.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
  return results;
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

function getCurrentNasConfig() {
  return getNasConfig({
    NAS_GATEWAY_URL: process.env.NAS_GATEWAY_URL,
    NAS_PROJECT_NAME: process.env.NAS_PROJECT_NAME,
    NAS_API_KEY: process.env.NAS_API_KEY,
  });
}

function getPreviewUrl(key: string): string {
  if (!key) return '';
  if (key.startsWith('/')) return key;
  const nasConfig = getCurrentNasConfig();
  if (nasConfig.configured) {
    return buildNasPublicUrl(nasConfig, key);
  }
  const localFile = safeMediaPath(key);
  if (localFile && fs.existsSync(localFile)) {
    const normalized = normalizeNasRelativePath(key);
    return normalized ? `/api/local-media/${normalized}` : '';
  }
  return buildNasPublicUrl(nasConfig, key);
}

function deleteLocalMediaKey(key: string): void {
  if (!key || key.startsWith('/') || key.includes('..')) return;
  const fp = safeMediaPath(key);
  if (fp && fs.existsSync(fp)) {
    try {
      fs.unlinkSync(fp);
    } catch {
      // ignore local cleanup error
    }
  }
}

async function deleteMediaKeys(keys: string[]): Promise<void> {
  const cleanKeys = keys.filter((k) => k && !k.startsWith('/') && !k.includes('..'));
  for (const k of cleanKeys) {
    deleteLocalMediaKey(k);
  }
  const nasConfig = getCurrentNasConfig();
  if (nasConfig.configured && cleanKeys.length > 0) {
    await deleteNasFilesInBatches(nasConfig, cleanKeys, 3);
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

function computeStorageBreakdown() {
  const photoAgg = db
    .prepare(
      `SELECT
         COUNT(*) AS photo_count,
         COALESCE(SUM(CASE WHEN original_bytes > 0 THEN original_bytes ELSE original_size_bytes END), 0) AS originals_bytes,
         COALESCE(SUM(CASE WHEN preview_bytes > 0 THEN preview_bytes ELSE preview_size_bytes END), 0) AS previews_bytes
       FROM photos`
    )
    .get() as { photo_count: number; originals_bytes: number; previews_bytes: number };

  const portfolioAgg = db
    .prepare('SELECT COUNT(*) AS portfolio_count, COALESCE(SUM(size_bytes), 0) AS portfolio_bytes FROM portfolio_items')
    .get() as { portfolio_count: number; portfolio_bytes: number };

  const galleryAgg = db.prepare('SELECT COUNT(*) AS gallery_count FROM galleries').get() as { gallery_count: number };

  const originalsBytes = Number(photoAgg?.originals_bytes || 0);
  const previewsBytes = Number(photoAgg?.previews_bytes || 0);
  const portfolioBytes = Number(portfolioAgg?.portfolio_bytes || 0);

  return {
    totalBytes: originalsBytes + previewsBytes + portfolioBytes,
    originalsBytes,
    previewsBytes,
    portfolioBytes,
    galleryCount: Number(galleryAgg?.gallery_count || 0),
    photoCount: Number(photoAgg?.photo_count || 0),
    portfolioCount: Number(portfolioAgg?.portfolio_count || 0),
  };
}

async function deleteGalleryWithCleanup(
  galleryId: string,
  chunked: boolean
): Promise<{ ok: true; deleted: boolean; remainingPhotos: number; removedInChunk: number }> {
  const chunkLimit = chunked ? 12 : 10_000;
  const photoBatch = db
    .prepare('SELECT id, preview_key, original_key, is_seeded FROM photos WHERE gallery_id = ? LIMIT ?')
    .all(galleryId, chunkLimit) as Array<{ id: string; preview_key: string; original_key: string; is_seeded: number }>;

  const keysToDelete: string[] = [];
  for (const p of photoBatch) {
    if (!p.is_seeded) {
      if (p.preview_key && !p.preview_key.startsWith('/')) keysToDelete.push(p.preview_key);
      if (p.original_key && !p.original_key.startsWith('/')) keysToDelete.push(p.original_key);
    }
  }

  if (keysToDelete.length > 0) {
    await deleteMediaKeys(keysToDelete);
  }

  if (chunked && photoBatch.length > 0) {
    const delStmt = db.prepare('DELETE FROM photos WHERE id = ?');
    const tx = db.transaction((ids: string[]) => {
      for (const pid of ids) delStmt.run(pid);
    });
    tx(photoBatch.map((p) => p.id));

    const remaining = (
      db.prepare('SELECT COUNT(*) AS cnt FROM photos WHERE gallery_id = ?').get(galleryId) as { cnt: number }
    ).cnt;

    if (remaining > 0) {
      return { ok: true, deleted: false, remainingPhotos: remaining, removedInChunk: photoBatch.length };
    }
  }

  db.prepare('DELETE FROM galleries WHERE id = ?').run(galleryId);
  return { ok: true, deleted: true, remainingPhotos: 0, removedInChunk: photoBatch.length };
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
      category: 'Travel',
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
      clientName: '',
      category: 'Portraits',
      location: 'Milan, Italy',
      year: '2026',
      width: 1200,
      height: 1600,
      featured: 0,
    },
    {
      path: '/src/assets/images/couple_terrace_dusk_1795480412216.jpg',
      filename: 'MWAC_0441_Villa_Walk.jpg',
      title: 'Villa Terrace at Dusk',
      clientName: '',
      category: 'Portraits',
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
      category: 'Editorial',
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
      category: 'Travel',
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
      clientName: '',
      category: 'Editorial',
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
  } else {
    // Keep existing local preview seed rows aligned with PRODUCT.md disciplines (never touches real NAS items)
    const updateSeeded = db.prepare(
      `UPDATE portfolio_items SET title = ?, client_name = ?, category = ? WHERE id = ? AND is_seeded = 1`
    );
    seededAssets.forEach((asset, idx) => {
      updateSeeded.run(asset.title, asset.clientName, asset.category, `seed_port_${idx + 1}`);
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
        original_size_bytes, preview_size_bytes, original_bytes, preview_bytes, sort_order, is_seeded
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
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
        origSize,
        prevSize,
        idx
      );
    });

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
  app.disable('x-powered-by');

  // Baseline security headers on all responses (iframe-safe)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (req.path.startsWith('/api/')) {
      for (const [k, v] of Object.entries(API_SECURITY_HEADERS)) {
        res.setHeader(k, v);
      }
    }
    next();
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

  // Protected Upload Proxy (POST /api/upload)
  // Parses multipart/form-data via Web standard Response.formData(), forwards to NAS when configured,
  // or falls back to local disk (`data/media`) when NAS_API_KEY is unset locally.
  app.post(
    '/api/upload',
    requireAdmin,
    express.raw({ type: 'multipart/form-data', limit: '80mb' }),
    async (req, res) => {
      const contentType = String(req.headers['content-type'] || '');
      if (!contentType.toLowerCase().includes('multipart/form-data')) {
        res.status(400).json({ error: 'Expected multipart/form-data body' });
        return;
      }

      try {
        const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        const formData = await new Response(rawBuf, {
          headers: { 'content-type': contentType },
        }).formData();

        const file = formData.get('file');
        const rawFolder = String(formData.get('folder') || '').trim();
        const rawFilename = String(formData.get('filename') || '').trim();

        if (!(file instanceof Blob) || file.size === 0) {
          res.status(400).json({ error: 'Missing or empty file field' });
          return;
        }
        if (file.size > MAX_STUDIO_UPLOAD_BYTES) {
          res.status(413).json({ error: 'File exceeds the 95 MB upload ceiling.' });
          return;
        }

        const safeFolder = validateNasUploadFolder(rawFolder);
        if (!safeFolder) {
          res.status(400).json({ error: 'Invalid upload folder. Allowed: portfolio, <slug>/previews, <slug>/originals' });
          return;
        }

        const fallbackName = file instanceof File && file.name ? file.name : 'photo.jpg';
        const safeFilename = sanitizeNasFilename(rawFilename || fallbackName);
        const magicCheck = await verifyMediaMagicBytes(file, safeFilename, 'image-only');
        if (!magicCheck.ok) {
          res.status(400).json({ error: magicCheck.reason || 'Invalid image file signature' });
          return;
        }
        const nasConfig = getCurrentNasConfig();

        if (nasConfig.configured) {
          try {
            const uploaded = await uploadFileToNas(nasConfig, {
              file,
              folder: safeFolder,
              filename: safeFilename,
            });
            res.json({
              success: true,
              filename: uploaded.filename,
              key: uploaded.relativePath,
              publicUrl: uploaded.publicUrl,
              sizeBytes: uploaded.sizeBytes,
              storage: 'nas',
            });
            return;
          } catch (err) {
            const e = err as Error & { status?: number; nasOffline?: boolean };
            if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
              res.status(503).json({
                error: 'Gallery Temporarily Offline — Buffalo NAS Gateway could not be reached.',
                nasOffline: true,
              });
              return;
            }
            res.status(502).json({ error: e.message || 'NAS upload failed' });
            return;
          }
        }

        // Local disk fallback when NAS_API_KEY is not set yet
        const relativePath = `${safeFolder}/${safeFilename}`;
        const targetPath = safeMediaPath(relativePath);
        if (!targetPath) {
          res.status(400).json({ error: 'Invalid upload destination' });
          return;
        }
        const arrBuf = await file.arrayBuffer();
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, Buffer.from(arrBuf));

        res.json({
          success: true,
          filename: safeFilename,
          key: relativePath,
          publicUrl: safeFolder.endsWith('/originals') ? '' : `/api/local-media/${relativePath}`,
          sizeBytes: file.size,
          storage: 'local',
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to parse multipart upload' });
      }
    }
  );

  // Admin NAS Drive Arbitrary Folder Upload Proxy (POST /api/admin/nas/upload)
  app.post(
    '/api/admin/nas/upload',
    requireAdmin,
    express.raw({ type: 'multipart/form-data', limit: '98mb' }),
    async (req, res) => {
      const contentType = String(req.headers['content-type'] || '');
      if (!contentType.toLowerCase().includes('multipart/form-data')) {
        res.status(400).json({ error: 'Expected multipart/form-data body' });
        return;
      }

      try {
        const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        const formData = await new Response(rawBuf, { headers: { 'content-type': contentType } }).formData();
        const file = formData.get('file');
        const previewField = formData.get('preview');
        const rawFolder = String(formData.get('folder') || '').trim();
        const rawFilename = String(formData.get('filename') || '').trim();

        if (!(file instanceof Blob) || file.size === 0) {
          res.status(400).json({ error: 'Missing or empty file' });
          return;
        }
        const safeFolder = normalizeNasRelativePath(rawFolder, true);
        if (safeFolder === null || hasInternalPreviewSegment(safeFolder)) {
          res.status(400).json({ error: 'Invalid NAS destination folder' });
          return;
        }
        const fallbackName = file instanceof File && file.name ? file.name : 'file.bin';
        const safeFilename = sanitizeNasFilename(rawFilename || fallbackName);
        const driveCheck = await validateAdminDriveUpload(file, safeFilename);
        if (!driveCheck.ok) {
          res.status(400).json({ error: driveCheck.reason || 'Blocked file type or signature' });
          return;
        }

        let validPreview: Blob | null = null;
        if (previewField instanceof Blob && previewField.size > 0 && isPreviewableImageName(safeFilename)) {
          const previewCheck = await validateNasPreviewBlob(previewField);
          if (!previewCheck.ok) {
            res.status(400).json({ error: previewCheck.reason || 'Invalid preview image' });
            return;
          }
          validPreview = previewField;
        }

        const nasConfig = getCurrentNasConfig();

        if (nasConfig.configured) {
          try {
            const uploaded = await uploadFileToNas(nasConfig, {
              file,
              folder: safeFolder,
              filename: safeFilename,
              allowAnyFolder: true,
            });
            let hasPreview = false;
            let previewSizeBytes: number | undefined;
            if (validPreview) {
              const previewLoc = getNasPreviewLocation(uploaded.relativePath);
              if (previewLoc) {
                try {
                  await uploadFileToNas(nasConfig, {
                    file: validPreview,
                    folder: previewLoc.previewDir,
                    filename: previewLoc.previewFilename,
                    allowAnyFolder: true,
                  });
                  hasPreview = true;
                  previewSizeBytes = validPreview.size;
                } catch {
                  // Original uploaded safely; preview is best-effort
                }
              }
            }
            res.status(201).json({
              success: true,
              filename: uploaded.filename,
              path: uploaded.relativePath,
              sizeBytes: uploaded.sizeBytes,
              hasPreview,
              previewSizeBytes,
              storage: 'nas',
            });
            return;
          } catch (err) {
            const e = err as Error & { nasOffline?: boolean; status?: number };
            if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
              res.status(503).json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true });
              return;
            }
            res.status(502).json({ error: e.message || 'NAS upload failed' });
            return;
          }
        }

        const relPath = safeFolder ? `${safeFolder}/${safeFilename}` : safeFilename;
        const target = safeMediaPath(relPath);
        if (!target) {
          res.status(400).json({ error: 'Invalid upload destination' });
          return;
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, Buffer.from(await file.arrayBuffer()));

        let hasPreview = false;
        let previewSizeBytes: number | undefined;
        if (validPreview) {
          const previewLoc = getNasPreviewLocation(relPath);
          const localPreviewTarget = previewLoc ? safeMediaPath(previewLoc.previewPath) : null;
          if (localPreviewTarget) {
            fs.mkdirSync(path.dirname(localPreviewTarget), { recursive: true });
            fs.writeFileSync(localPreviewTarget, Buffer.from(await validPreview.arrayBuffer()));
            hasPreview = true;
            previewSizeBytes = validPreview.size;
          }
        }

        res.status(201).json({
          success: true,
          filename: safeFilename,
          path: relPath,
          sizeBytes: file.size,
          hasPreview,
          previewSizeBytes,
          storage: 'local',
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to parse multipart upload' });
      }
    }
  );

  // Admin NAS Drive Chunked Upload Proxy for >90 MB files (POST /api/admin/nas/upload/chunk)
  app.post(
    '/api/admin/nas/upload/chunk',
    requireAdmin,
    express.raw({ type: 'multipart/form-data', limit: '36mb' }),
    async (req, res) => {
      const contentType = String(req.headers['content-type'] || '');
      if (!contentType.toLowerCase().includes('multipart/form-data')) {
        res.status(400).json({ error: 'Expected multipart/form-data body' });
        return;
      }

      try {
        const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        const formData = await new Response(rawBuf, { headers: { 'content-type': contentType } }).formData();
        const chunkField = formData.get('chunk');
        const uploadId = String(formData.get('uploadId') || '').trim().toLowerCase();
        const chunkIndex = Number(formData.get('chunkIndex'));
        const totalChunks = Number(formData.get('totalChunks'));
        const totalSize = Number(formData.get('totalSize'));
        const rawFolder = String(formData.get('folder') || '').trim();
        const rawFilename = String(formData.get('filename') || '').trim();

        if (!CHUNK_UPLOAD_ID_RE.test(uploadId)) {
          res.status(400).json({ error: 'Invalid upload session ID' });
          return;
        }
        if (
          !Number.isInteger(totalChunks) ||
          totalChunks < 1 ||
          totalChunks > NAS_MAX_CHUNKS ||
          !Number.isInteger(chunkIndex) ||
          chunkIndex < 0 ||
          chunkIndex >= totalChunks
        ) {
          res.status(400).json({ error: 'Invalid chunk index or chunk count' });
          return;
        }
        if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > NAS_MAX_CHUNKED_FILE_BYTES) {
          res.status(413).json({ error: 'File exceeds the 2 GB maximum chunked upload ceiling' });
          return;
        }
        if (!(chunkField instanceof Blob) || chunkField.size === 0) {
          res.status(400).json({ error: 'Missing or empty upload chunk' });
          return;
        }

        const safeFolder = normalizeNasRelativePath(rawFolder, true);
        if (safeFolder === null || hasInternalPreviewSegment(safeFolder)) {
          res.status(400).json({ error: 'Invalid NAS destination folder' });
          return;
        }
        const safeFilename = sanitizeNasFilename(rawFilename || 'upload.bin');
        const chunkCheck = await validateAdminDriveChunk(chunkField, safeFilename, chunkIndex);
        if (!chunkCheck.ok) {
          res.status(400).json({ error: chunkCheck.reason || 'Blocked file type or signature' });
          return;
        }

        const nasConfig = getCurrentNasConfig();
        if (nasConfig.configured) {
          try {
            const result = await uploadChunkToNas(nasConfig, {
              uploadId,
              chunkIndex,
              totalChunks,
              totalSize: Math.round(totalSize),
              folder: safeFolder,
              filename: safeFilename,
              chunk: chunkField,
            });
            res.status(result.completed ? 201 : 200).json({
              ok: true,
              success: true,
              completed: result.completed,
              receivedChunks: result.receivedChunks,
              totalChunks: result.totalChunks,
              filename: result.filename || safeFilename,
              path: result.relativePath || (safeFolder ? `${safeFolder}/${safeFilename}` : safeFilename),
              sizeBytes: result.sizeBytes ?? Math.round(totalSize),
              storage: 'nas',
            });
            return;
          } catch (err) {
            const e = err as Error & { nasOffline?: boolean; gatewayChunkUnsupported?: boolean; status?: number };
            if (e.gatewayChunkUnsupported) {
              res.status(501).json({ error: e.message, gatewayChunkUnsupported: true });
              return;
            }
            if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
              res.status(503).json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true });
              return;
            }
            res.status(502).json({ error: e.message || 'Chunked NAS upload failed' });
            return;
          }
        }

        // Local disk reassembly fallback (strictly confined under DATA_DIR/.nas_chunks/<uploadId>)
        const chunkRoot = path.resolve(DATA_DIR, '.nas_chunks');
        const sessionDir = path.resolve(chunkRoot, uploadId);
        if (!sessionDir.startsWith(`${chunkRoot}${path.sep}`)) {
          res.status(400).json({ error: 'Invalid upload session path' });
          return;
        }
        fs.mkdirSync(sessionDir, { recursive: true });
        const partFile = path.join(sessionDir, `part-${String(chunkIndex).padStart(5, '0')}`);
        fs.writeFileSync(partFile, Buffer.from(await chunkField.arrayBuffer()));

        const isFinal = chunkIndex === totalChunks - 1;
        if (!isFinal) {
          res.json({
            ok: true,
            success: true,
            completed: false,
            receivedChunks: chunkIndex + 1,
            totalChunks,
            storage: 'local',
          });
          return;
        }

        const relPath = safeFolder ? `${safeFolder}/${safeFilename}` : safeFilename;
        const target = safeMediaPath(relPath);
        if (!target) {
          fs.rmSync(sessionDir, { recursive: true, force: true });
          res.status(400).json({ error: 'Invalid upload destination' });
          return;
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });

        // Verify all chunks exist and assemble sequentially without holding entire file in RAM
        let assembledBytes = 0;
        const outFd = fs.openSync(target, 'w');
        try {
          for (let i = 0; i < totalChunks; i++) {
            const p = path.join(sessionDir, `part-${String(i).padStart(5, '0')}`);
            if (!fs.existsSync(p)) {
              throw new Error(`Missing upload chunk ${i + 1} of ${totalChunks}`);
            }
            const buf = fs.readFileSync(p);
            fs.writeSync(outFd, buf);
            assembledBytes += buf.length;
          }
        } finally {
          fs.closeSync(outFd);
          fs.rmSync(sessionDir, { recursive: true, force: true });
        }

        res.status(201).json({
          ok: true,
          success: true,
          completed: true,
          receivedChunks: totalChunks,
          totalChunks,
          filename: safeFilename,
          path: relPath,
          sizeBytes: assembledBytes,
          storage: 'local',
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to parse chunk upload' });
      }
    }
  );

  // Admin NAS Preview Backfill Proxy (POST /api/admin/nas/preview)
  app.post(
    '/api/admin/nas/preview',
    requireAdmin,
    express.raw({ type: 'multipart/form-data', limit: '8mb' }),
    async (req, res) => {
      const contentType = String(req.headers['content-type'] || '');
      if (!contentType.toLowerCase().includes('multipart/form-data')) {
        res.status(400).json({ error: 'Expected multipart/form-data body' });
        return;
      }

      try {
        const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        const formData = await new Response(rawBuf, { headers: { 'content-type': contentType } }).formData();
        const previewField = formData.get('preview');
        const rawPath = String(formData.get('path') || '').trim();
        const previewLoc = getNasPreviewLocation(rawPath);
        if (!previewLoc) {
          res.status(400).json({ error: 'Invalid original image path' });
          return;
        }
        if (!(previewField instanceof Blob) || previewField.size === 0) {
          res.status(400).json({ error: 'Missing preview image' });
          return;
        }
        const previewCheck = await validateNasPreviewBlob(previewField);
        if (!previewCheck.ok) {
          res.status(400).json({ error: previewCheck.reason || 'Invalid preview image' });
          return;
        }

        const nasConfig = getCurrentNasConfig();
        if (nasConfig.configured) {
          try {
            const uploaded = await uploadFileToNas(nasConfig, {
              file: previewField,
              folder: previewLoc.previewDir,
              filename: previewLoc.previewFilename,
              allowAnyFolder: true,
            });
            res.status(201).json({
              success: true,
              previewPath: uploaded.relativePath,
              sizeBytes: previewField.size,
            });
            return;
          } catch (err) {
            const e = err as Error & { nasOffline?: boolean; status?: number };
            if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
              res.status(503).json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true });
              return;
            }
            res.status(502).json({ error: e.message || 'Preview upload failed' });
            return;
          }
        }

        const localPreviewTarget = safeMediaPath(previewLoc.previewPath);
        if (!localPreviewTarget) {
          res.status(400).json({ error: 'Invalid preview destination' });
          return;
        }
        fs.mkdirSync(path.dirname(localPreviewTarget), { recursive: true });
        fs.writeFileSync(localPreviewTarget, Buffer.from(await previewField.arrayBuffer()));
        res.status(201).json({
          success: true,
          previewPath: previewLoc.previewPath,
          sizeBytes: previewField.size,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to parse preview upload' });
      }
    }
  );

  // Public Shared Event Friend Upload Proxy (POST /api/share/:token/upload)
  app.post(
    '/api/share/:token/upload',
    express.raw({ type: 'multipart/form-data', limit: '98mb' }),
    async (req, res) => {
      const token = String(req.params.token || '');
      const rl = checkSqliteRateLimit(`supload:${getReqClientIp(req)}:${token}`, 40, 900);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Upload rate limit reached. Please wait a few minutes and try again.' });
        return;
      }
      const share = db.prepare('SELECT * FROM nas_shares WHERE token = ?').get(token) as
        | Record<string, unknown>
        | undefined;
      if (!share) {
        res.status(404).json({ error: 'Shared folder link not found or has been revoked' });
        return;
      }
      if (isShareExpired(share.expires_at)) {
        res.status(410).json({ error: 'This shared event link has expired', expired: true });
        return;
      }
      if (!share.allow_uploads) {
        res.status(403).json({ error: 'Uploads are currently disabled for this event' });
        return;
      }

      if (share.access_pin_hash) {
        let unlocked = isAdminAuthenticated(req);
        const pinTok = String(req.headers['x-share-pin-token'] || '').trim();
        if (!unlocked && pinTok) {
          const decoded = verifyToken(pinTok);
          if (decoded && decoded.role === 'share_pin' && decoded.shareId === String(share.id)) unlocked = true;
        }
        if (!unlocked) {
          res.status(401).json({ error: 'Event PIN required' });
          return;
        }
      }

      const contentType = String(req.headers['content-type'] || '');
      if (!contentType.toLowerCase().includes('multipart/form-data')) {
        res.status(400).json({ error: 'Expected multipart/form-data body' });
        return;
      }

      try {
        const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        const formData = await new Response(rawBuf, { headers: { 'content-type': contentType } }).formData();
        const file = formData.get('file');
        const previewField = formData.get('preview');
        const rawSubPath = String(formData.get('subPath') || '').trim();
        const rawFilename = String(formData.get('filename') || '').trim();

        if (!(file instanceof Blob) || file.size === 0) {
          res.status(400).json({ error: 'Missing or empty file' });
          return;
        }
        const safeSubPath = normalizeNasRelativePath(rawSubPath, true);
        if (
          safeSubPath === null ||
          hasInternalPreviewSegment(safeSubPath) ||
          (safeSubPath && safeSubPath.split('/').length > 2)
        ) {
          res.status(400).json({ error: 'Invalid upload destination folder' });
          return;
        }
        const targetFolder = resolvePathWithinRoot(String(share.root_path), safeSubPath);
        if (!targetFolder || hasInternalPreviewSegment(targetFolder)) {
          res.status(400).json({ error: 'Invalid upload destination folder' });
          return;
        }

        const fallbackName = file instanceof File && file.name ? file.name : 'upload.jpg';
        const safeOrigName = sanitizeNasFilename(rawFilename || fallbackName);
        if (!isSafeShareUploadFile(file, safeOrigName)) {
          res.status(400).json({
            error: 'Only photos (JPG, PNG, WebP, GIF, HEIC) and videos (MP4, MOV, M4V, WebM) can be uploaded.',
          });
          return;
        }
        const magicCheck = await verifyMediaMagicBytes(file, safeOrigName, 'image-or-video');
        if (!magicCheck.ok) {
          res.status(400).json({ error: magicCheck.reason || 'File failed security signature verification.' });
          return;
        }

        let validPreview: Blob | null = null;
        if (previewField instanceof Blob && previewField.size > 0 && isPreviewableImageName(safeOrigName)) {
          const previewCheck = await validateNasPreviewBlob(previewField);
          if (!previewCheck.ok) {
            res.status(400).json({ error: previewCheck.reason || 'Invalid preview image' });
            return;
          }
          validPreview = previewField;
        }

        const maxFileMb = Math.min(95, Math.max(1, Number(share.max_file_mb || 50)));
        if (file.size > maxFileMb * 1024 * 1024) {
          res.status(413).json({ error: `File exceeds the ${maxFileMb} MB per-file upload limit.` });
          return;
        }

        const maxTotalMb = Math.max(50, Number(share.max_total_mb || 2048));
        const maxTotalBytes = maxTotalMb * 1024 * 1024;
        const currentUploadedBytes = Math.max(0, Number(share.total_uploaded_bytes || 0));
        const plannedBytes = file.size + (validPreview?.size || 0);
        if (currentUploadedBytes + plannedBytes > maxTotalBytes) {
          res.status(413).json({ error: 'This event folder has reached its shared upload storage quota.' });
          return;
        }

        const uniqueFilename = sanitizeNasFilename(`${Date.now().toString(36)}-${randomHex(3)}-${safeOrigName}`);
        const nasConfig = getCurrentNasConfig();

        if (nasConfig.configured) {
          try {
            const uploaded = await uploadFileToNas(nasConfig, {
              file,
              folder: targetFolder,
              filename: uniqueFilename,
              allowAnyFolder: true,
            });
            let hasPreview = false;
            let uploadedPreviewBytes = 0;
            if (validPreview) {
              const previewLoc = getNasPreviewLocation(uploaded.relativePath);
              if (previewLoc) {
                try {
                  await uploadFileToNas(nasConfig, {
                    file: validPreview,
                    folder: previewLoc.previewDir,
                    filename: previewLoc.previewFilename,
                    allowAnyFolder: true,
                  });
                  hasPreview = true;
                  uploadedPreviewBytes = validPreview.size;
                } catch {
                  // Original uploaded safely; preview is best-effort
                }
              }
            }
            const totalAddedBytes = file.size + uploadedPreviewBytes;
            db.prepare(
              "UPDATE nas_shares SET total_uploaded_bytes = total_uploaded_bytes + ?, updated_at = datetime('now') WHERE id = ?"
            ).run(totalAddedBytes, String(share.id));
            const nextTotal = currentUploadedBytes + totalAddedBytes;
            res.status(201).json({
              success: true,
              filename: uploaded.filename,
              subPath: safeSubPath ? `${safeSubPath}/${uploaded.filename}` : uploaded.filename,
              sizeBytes: file.size,
              hasPreview,
              totalUploadedBytes: nextTotal,
              remainingBytes: Math.max(0, maxTotalBytes - nextTotal),
            });
            return;
          } catch (err) {
            const e = err as Error & { nasOffline?: boolean; status?: number };
            if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
              res.status(503).json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true });
              return;
            }
            res.status(502).json({ error: e.message || 'Upload failed' });
            return;
          }
        }

        // Local disk fallback
        const relPath = `${targetFolder}/${uniqueFilename}`;
        const localTarget = safeMediaPath(relPath);
        if (!localTarget) {
          res.status(400).json({ error: 'Invalid upload destination' });
          return;
        }
        fs.mkdirSync(path.dirname(localTarget), { recursive: true });
        fs.writeFileSync(localTarget, Buffer.from(await file.arrayBuffer()));

        let hasPreview = false;
        let uploadedPreviewBytes = 0;
        if (validPreview) {
          const previewLoc = getNasPreviewLocation(relPath);
          const localPreviewTarget = previewLoc ? safeMediaPath(previewLoc.previewPath) : null;
          if (localPreviewTarget) {
            fs.mkdirSync(path.dirname(localPreviewTarget), { recursive: true });
            fs.writeFileSync(localPreviewTarget, Buffer.from(await validPreview.arrayBuffer()));
            hasPreview = true;
            uploadedPreviewBytes = validPreview.size;
          }
        }

        const totalAddedBytes = file.size + uploadedPreviewBytes;
        db.prepare(
          "UPDATE nas_shares SET total_uploaded_bytes = total_uploaded_bytes + ?, updated_at = datetime('now') WHERE id = ?"
        ).run(totalAddedBytes, String(share.id));
        const nextTotal = currentUploadedBytes + totalAddedBytes;
        res.status(201).json({
          success: true,
          filename: uniqueFilename,
          subPath: safeSubPath ? `${safeSubPath}/${uniqueFilename}` : uniqueFilename,
          sizeBytes: file.size,
          hasPreview,
          totalUploadedBytes: nextTotal,
          remainingBytes: Math.max(0, maxTotalBytes - nextTotal),
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to parse multipart upload' });
      }
    }
  );

  app.use(express.json({ limit: '2mb' }));

  // Lightweight server/API error recorder for the Admin Site Analytics view
  app.use('/api', (req, res, next) => {
    const reqPath = req.originalUrl || req.path || '/api';
    res.on('finish', () => {
      if (reqPath.startsWith('/api/analytics')) return;
      const status = res.statusCode;
      if (status < 500 && status !== 404) return;
      try {
        const ip = getReqClientIp(req);
        const isLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip === 'unknown';
        const cfCountry = Array.isArray(req.headers['cf-ipcountry'])
          ? req.headers['cf-ipcountry'][0]
          : req.headers['cf-ipcountry'];
        const country = normalizeCountryCode(cfCountry, isLocal);
        const errorKind = status >= 500 ? 'server_error' : 'not_found';
        db.prepare(
          `INSERT INTO site_errors (id, path, status_code, error_kind, country, occurred_at)
           VALUES (?, ?, ?, ?, ?, datetime('now'))`
        ).run(randomHex(10), sanitizeErrorPath(reqPath), status, errorKind, country);
      } catch {
        // Never disrupt responses for analytics logging
      }
    });
    next();
  });

  // Public anonymous page-visit recorder (ignores /admin)
  app.post('/api/analytics/visit', (req, res) => {
    const ip = getReqClientIp(req);
    const rl = checkSqliteRateLimit(`visit:${ip}`, 120, 60);
    if (!rl.allowed) {
      res.status(429).json({ ok: false });
      return;
    }

    const body = req.body || {};
    const route = normalizeVisitedRoute(String(body.path || ''));
    if (!route) {
      res.json({ ok: true, ignored: true });
      return;
    }

    const sessionId = String(body.sessionId || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);

    const isLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip === 'unknown';
    const cfCountry = Array.isArray(req.headers['cf-ipcountry'])
      ? req.headers['cf-ipcountry'][0]
      : req.headers['cf-ipcountry'];
    const country = normalizeCountryCode(cfCountry, isLocal);

    if (sessionId) {
      const dup = db
        .prepare(
          `SELECT id FROM site_visits
           WHERE session_id = ? AND path = ? AND visited_at >= datetime('now', '-3 seconds')
           LIMIT 1`
        )
        .get(sessionId, route.path);
      if (dup) {
        res.json({ ok: true, deduped: true });
        return;
      }
    }

    db.prepare(
      `INSERT INTO site_visits (id, path, section, country, session_id, visited_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`
    ).run(randomHex(10), route.path, route.section, country, sessionId);

    res.json({ ok: true });
  });

  // Local disk preview fallback route (used only locally when NAS_API_KEY is unset; strictly allows only portfolio/* and <slug>/previews/*)
  app.get('/api/local-media/*', (req, res) => {
    let rawKey = '';
    try {
      rawKey = decodeURIComponent(req.path.replace(/^\/api\/local-media\//, ''));
    } catch {
      res.status(400).json({ error: 'Invalid media path' });
      return;
    }
    const normalized = normalizeNasRelativePath(rawKey);
    const parts = normalized ? normalized.split('/') : [];
    const isPublicPortfolio = parts.length === 2 && parts[0] === 'portfolio';
    const isPublicPreview = parts.length === 3 && parts[1] === 'previews';
    if (!normalized || (!isPublicPortfolio && !isPublicPreview)) {
      res.status(403).json({ error: 'Direct access forbidden' });
      return;
    }
    const targetPath = safeMediaPath(normalized);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Media file not found' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(targetPath);
  });

  // Public NAS Gateway Health Probe (omits internal root counts)
  app.get('/api/nas/health', async (_req, res) => {
    const nasConfig = getCurrentNasConfig();
    const health = await checkNasHealth(nasConfig, 4000);
    if (!nasConfig.configured) {
      res.json({
        online: true,
        nasConnected: health.nasConnected,
        gatewayOnline: health.online,
        status: health.online ? health.status : 'local',
        latencyMs: health.latencyMs,
        mode: 'local',
      });
      return;
    }
    res.json({
      online: health.online,
      nasConnected: health.nasConnected,
      status: health.status,
      latencyMs: health.latencyMs,
      mode: 'nas',
    });
  });

  // Optional 24/7 Termux Watchdog Alert Trigger (authenticated via NAS_API_KEY Bearer secret)
  app.post('/api/nas/watchdog', async (req, res) => {
    const nasConfig = getCurrentNasConfig();
    if (!nasConfig.configured) {
      res.status(503).json({ error: 'NAS_API_KEY is not configured.' });
      return;
    }
    const auth = String(req.headers.authorization || '');
    const m = auth.match(/^Bearer\s+(.+)$/i);
    const bearer = m ? m[1].trim() : '';
    if (!bearer || !constantTimeStringEqual(bearer, nasConfig.apiKey)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const rl = checkSqliteRateLimit(`watchdog:${getReqClientIp(req)}`, 30, 600);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Too many watchdog checks' });
      return;
    }
    const { health, termux } = await probeNasAndTermuxTelemetry(nasConfig);
    const alertState = await evaluateAndDispatchNasAlertsLocal(health, termux, nasConfig.gatewayUrl, 'nas');
    res.json({
      ok: true,
      online: health.online && health.nasConnected,
      activeAlertCount: alertState.alerts.length,
      emailedCount: alertState.emailedCount,
      checkedAt: new Date().toISOString(),
    });
  });

  // Protected Delete Proxy Aliases (DELETE /api/photos/:photoId & DELETE /api/galleries/:slug)
  app.delete('/api/photos/:photoId', requireAdmin, async (req, res) => {
    const photoId = req.params.photoId;
    const photo = db
      .prepare('SELECT preview_key, original_key, is_seeded FROM photos WHERE id = ?')
      .get(photoId) as { preview_key: string; original_key: string; is_seeded: number } | undefined;
    if (!photo) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
    if (!photo.is_seeded) {
      await deleteMediaKeys([photo.preview_key, photo.original_key]);
    }
    db.prepare('DELETE FROM photos WHERE id = ?').run(photoId);
    res.json({ ok: true });
  });

  app.delete('/api/galleries/:slug', requireAdmin, async (req, res) => {
    const slug = sanitizeSlug(req.params.slug);
    const gallery = db.prepare('SELECT id FROM galleries WHERE slug = ?').get(slug) as { id: string } | undefined;
    if (!gallery) {
      res.status(404).json({ error: 'Gallery not found' });
      return;
    }
    const chunked = req.query.chunk === '1';
    const result = await deleteGalleryWithCleanup(gallery.id, chunked);
    res.json(result);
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

  // Verify Client Access PIN (Rate-Limited)
  app.post('/api/galleries/:slug/verify-pin', (req, res) => {
    const slug = sanitizeSlug(req.params.slug);
    const rl = checkSqliteRateLimit(`gpin:${getReqClientIp(req)}:${slug}`, 8, 900);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Too many PIN attempts. Please wait a few minutes before trying again.' });
      return;
    }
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
    clearSqliteRateLimit(`gpin:${getReqClientIp(req)}:${slug}`);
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

  // Like / Dislike Toggle (Enforces parent gallery PIN when set)
  app.post('/api/photos/:photoId/reaction', (req, res) => {
    const photoId = req.params.photoId;
    const sessionId = String(req.body?.sessionId || '').trim().slice(0, 80);
    const reaction = req.body?.reaction;
    if (!sessionId) {
      res.status(400).json({ error: 'Missing sessionId' });
      return;
    }

    const photoRow = db
      .prepare(
        `SELECT p.id, p.gallery_id, g.access_pin_hash
         FROM photos p INNER JOIN galleries g ON g.id = p.gallery_id
         WHERE p.id = ?`
      )
      .get(photoId) as { id: string; gallery_id: string; access_pin_hash: string | null } | undefined;
    if (!photoRow) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
    if (photoRow.access_pin_hash) {
      let unlocked = isAdminAuthenticated(req);
      const pinTok = String(req.headers['x-gallery-pin-token'] || '').trim();
      if (!unlocked && pinTok) {
        const decoded = verifyToken(pinTok);
        if (decoded && decoded.role === 'gallery_pin' && decoded.galleryId === photoRow.gallery_id) {
          unlocked = true;
        }
      }
      if (!unlocked) {
        res.status(401).json({ error: 'Gallery access PIN required' });
        return;
      }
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

  // Named Comments (Rate-Limited + Enforces parent gallery PIN when set)
  app.post('/api/photos/:photoId/comments', (req, res) => {
    const rl = checkSqliteRateLimit(`comment:${getReqClientIp(req)}`, 20, 900);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Too many comments submitted. Please wait a moment.' });
      return;
    }
    const photoId = req.params.photoId;
    const authorName = String(req.body?.authorName || '').trim().slice(0, 80);
    const commentBody = String(req.body?.body || '').trim().slice(0, 1200);
    if (!authorName || !commentBody) {
      res.status(400).json({ error: 'Name and comment are required' });
      return;
    }

    const photoRow = db
      .prepare(
        `SELECT p.id, p.gallery_id, g.access_pin_hash
         FROM photos p INNER JOIN galleries g ON g.id = p.gallery_id
         WHERE p.id = ?`
      )
      .get(photoId) as { id: string; gallery_id: string; access_pin_hash: string | null } | undefined;
    if (!photoRow) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
    if (photoRow.access_pin_hash) {
      let unlocked = isAdminAuthenticated(req);
      const pinTok = String(req.headers['x-gallery-pin-token'] || '').trim();
      if (!unlocked && pinTok) {
        const decoded = verifyToken(pinTok);
        if (decoded && decoded.role === 'gallery_pin' && decoded.galleryId === photoRow.gallery_id) {
          unlocked = true;
        }
      }
      if (!unlocked) {
        res.status(401).json({ error: 'Gallery access PIN required' });
        return;
      }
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

  // Stage 2: Clean Original Download Proxy (GET /api/deliver/:deliveryToken/photo/:photoId)
  app.get('/api/deliver/:deliveryToken/photo/:photoId', async (req, res) => {
    const token = req.params.deliveryToken;
    const photoId = req.params.photoId;
    const inlineView = req.query.view === '1';

    const g = db
      .prepare('SELECT id, slug, delivery_scope FROM galleries WHERE delivery_token = ?')
      .get(token) as { id: string; slug: string; delivery_scope: string } | undefined;
    if (!g) {
      res.status(404).json({ error: 'Delivery link is invalid or has been revoked' });
      return;
    }

    const photo = db
      .prepare('SELECT id, original_filename, original_key, is_seeded FROM photos WHERE id = ? AND gallery_id = ?')
      .get(photoId, g.id) as { id: string; original_filename: string; original_key: string; is_seeded: number } | undefined;
    if (!photo) {
      res.status(404).json({ error: 'Photograph not found in this delivery' });
      return;
    }

    const scope = String(g.delivery_scope || 'liked');
    if (scope === 'liked') {
      const likedRow = db
        .prepare("SELECT id FROM photo_reactions WHERE photo_id = ? AND reaction = 'like' LIMIT 1")
        .get(photo.id);
      if (!likedRow) {
        res.status(403).json({ error: 'This photograph is not included in the Liked Photos delivery set' });
        return;
      }
    }

    const safeFilename = sanitizeFilename(photo.original_filename || 'photo.jpg');
    const rawKey = String(photo.original_key || '');

    // Seeded demo image fallback
    if (rawKey.startsWith('/src/assets/images/')) {
      const assetsBase = path.resolve(process.cwd(), 'src', 'assets', 'images');
      const candidate = path.resolve(process.cwd(), rawKey.replace(/^\/+/, ''));
      if (candidate.startsWith(assetsBase + path.sep) && fs.existsSync(candidate)) {
        res.setHeader(
          'Content-Disposition',
          `${inlineView ? 'inline' : 'attachment'}; filename="${safeFilename}"`
        );
        res.sendFile(candidate);
        return;
      }
    }

    const normalizedKey = normalizeNasRelativePath(rawKey);
    if (!normalizedKey) {
      res.status(400).json({ error: 'Invalid original file path' });
      return;
    }

    const nasConfig = getCurrentNasConfig();
    if (nasConfig.configured) {
      try {
        const upstream = await fetchOriginalFromNas(nasConfig, normalizedKey);
        if (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) {
          res.status(503).json({
            error: 'Gallery Temporarily Offline — Please Check Back Shortly',
            nasOffline: true,
          });
          return;
        }
        if (upstream.ok) {
          const arrBuf = await upstream.arrayBuffer();
          const safeStream = resolveSafeStreamHeaders({
            upstreamContentType: upstream.headers.get('content-type'),
            filename: safeFilename,
            fallbackMime: guessMediaMime(safeFilename),
            forceDownload: !inlineView,
          });
          res.setHeader('Content-Type', safeStream.contentType);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
          res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox");
          res.setHeader('Content-Disposition', `${safeStream.disposition}; filename="${safeFilename}"`);
          res.setHeader('Cache-Control', 'private, max-age=300');
          res.send(Buffer.from(arrBuf));
          return;
        }
        res.status(upstream.status === 404 ? 404 : 502).json({
          error: upstream.status === 404 ? 'Original file not found on NAS' : 'Unable to stream original file',
        });
        return;
      } catch {
        res.status(503).json({
          error: 'Gallery Temporarily Offline — Please Check Back Shortly',
          nasOffline: true,
        });
        return;
      }
    }

    // Local disk fallback when NAS_API_KEY is unset
    const localFile = safeMediaPath(normalizedKey);
    if (localFile && fs.existsSync(localFile)) {
      res.setHeader(
        'Content-Disposition',
        `${inlineView ? 'inline' : 'attachment'}; filename="${safeFilename}"`
      );
      res.sendFile(localFile);
      return;
    }

    res.status(404).json({ error: 'Original file not found' });
  });

  // Stage 2: Clean Unwatermarked Delivery Manifest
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
                  p.width, p.height, p.original_size_bytes, p.original_bytes, p.sort_order
           FROM photos p
           INNER JOIN photo_reactions r ON r.photo_id = p.id AND r.reaction = 'like'
           WHERE p.gallery_id = ?
           ORDER BY p.sort_order ASC`
        : `SELECT id, gallery_id, original_filename, preview_key, original_key,
                  width, height, original_size_bytes, original_bytes, sort_order
           FROM photos
           WHERE gallery_id = ?
           ORDER BY sort_order ASC`;

    const rows = db.prepare(photoQuery).all(g.id) as Record<string, unknown>[];
    const encodedToken = encodeURIComponent(token);
    const photos = rows.map((p) => {
      const pid = String(p.id);
      const originalUrl = `/api/deliver/${encodedToken}/photo/${encodeURIComponent(pid)}`;
      const previewUrl = `/api/deliver/${encodedToken}/photo/${encodeURIComponent(pid)}?view=1`;
      const sizeBytes = Number(p.original_bytes || 0) || Number(p.original_size_bytes || 0);
      return {
        id: pid,
        galleryId: String(p.gallery_id),
        originalFilename: String(p.original_filename),
        originalUrl,
        previewUrl,
        width: Number(p.width || 1600),
        height: Number(p.height || 1067),
        originalSizeBytes: sizeBytes,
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
      if (!response.ok) return 'failed';
      return 'sent';
    } catch {
      return 'failed';
    }
  }

  app.post('/api/bookings', async (req, res) => {
    const body = req.body || {};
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
    const rl = checkSqliteRateLimit(`admin_login:${getReqClientIp(req)}`, 6, 900);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait 15 minutes before trying again.' });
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
    clearSqliteRateLimit(`admin_login:${getReqClientIp(req)}`);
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

  // Admin NAS & Termux Phone Telemetry Probe + Automated Alert Engine
  app.get('/api/admin/nas/telemetry', requireAdmin, async (_req, res) => {
    const nasConfig = getCurrentNasConfig();
    const { health, termux } = await probeNasAndTermuxTelemetry(nasConfig);
    const storage = computeStorageBreakdown();
    const mode = nasConfig.configured ? 'nas' : 'local';
    const alertState = await evaluateAndDispatchNasAlertsLocal(health, termux, nasConfig.gatewayUrl, mode);

    res.json({
      gatewayUrl: nasConfig.gatewayUrl,
      projectName: nasConfig.projectName,
      configured: nasConfig.configured,
      mode,
      health,
      termux,
      storage,
      batteryEstimate: alertState.batteryEstimate,
      batteryDischargeHistory: alertState.batteryDischargeHistory,
      alerts: alertState.alerts,
      alertConfig: alertState.alertConfig,
      emailConfigured: alertState.emailConfigured,
      recentAlerts: alertState.recentAlerts,
      checkedAt: new Date().toISOString(),
    });
  });

  app.patch('/api/admin/nas/alerts/config', requireAdmin, (req, res) => {
    const fallbackEmail = process.env.BOOKING_NOTIFY_EMAIL?.trim() || 'maxim.klinkhamer@gmail.com';
    const current = loadNasAlertConfigLocal();
    const merged = sanitizeNasAlertConfig({ ...current, ...(req.body || {}) }, fallbackEmail);
    saveNasAlertConfigLocal(merged);
    res.json({
      alertConfig: merged,
      emailConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
    });
  });

  app.post('/api/admin/nas/alerts/test', requireAdmin, async (_req, res) => {
    const nasConfig = getCurrentNasConfig();
    const { health, termux } = await probeNasAndTermuxTelemetry(nasConfig);
    const alertConfig = loadNasAlertConfigLocal();
    const { estimate: batteryEstimate } = updateBatteryDrainStateAndEstimate(loadBatteryDrainStateLocal(), termux);
    const testAlerts: NasActiveAlert[] = [
      {
        code: 'battery_low_unplugged',
        severity: 'warning',
        title: 'Test Notification — Termux & NAS Alerting Active',
        message: `Warnings will email ${alertConfig.recipientEmail} when the phone is unplugged below ${alertConfig.lowBatteryPercent}%, temperature exceeds ${alertConfig.tempWarningC}°C, or the NAS goes offline.`,
        metricValue: 'Test Check',
        thresholdLabel: 'Manual test',
        shouldEmail: true,
      },
    ];
    const payload = buildNasAlertEmail({
      alerts: testAlerts,
      health,
      termux,
      gatewayUrl: nasConfig.gatewayUrl,
      batteryEstimate,
      isTest: true,
    });
    const emailStatus = await sendNasAlertEmailLocal(alertConfig.recipientEmail, payload);
    db.prepare(
      `INSERT INTO nas_alert_log (id, code, severity, title, message, email_status, created_at)
       VALUES (?, 'test_alert', 'info', ?, ?, ?, datetime('now'))`
    ).run(randomHex(10), 'Test Alert Email', `Sent to ${alertConfig.recipientEmail}`, emailStatus);

    res.json({
      emailStatus,
      recipientEmail: alertConfig.recipientEmail,
      recentAlerts: fetchRecentAlertLogsLocal(15),
    });
  });

  // Admin Overview
  app.get('/api/admin/overview', requireAdmin, async (_req, res) => {
    const gRows = db
      .prepare(
        `SELECT g.*,
           (SELECT COUNT(*) FROM photos p WHERE p.gallery_id = g.id) AS photo_count,
           (SELECT COUNT(DISTINCT p.id) FROM photos p INNER JOIN photo_reactions r ON r.photo_id = p.id AND r.reaction = 'like' WHERE p.gallery_id = g.id) AS liked_photo_count,
           (SELECT COUNT(*) FROM photo_comments c INNER JOIN photos p ON p.id = c.photo_id WHERE p.gallery_id = g.id) AS comment_count,
           (SELECT COUNT(*) FROM gallery_views v WHERE v.gallery_id = g.id) AS view_count,
           (SELECT MAX(v.viewed_at) FROM gallery_views v WHERE v.gallery_id = g.id) AS last_viewed_at,
           (SELECT COALESCE(SUM(
              (CASE WHEN p.original_bytes > 0 THEN p.original_bytes ELSE p.original_size_bytes END) +
              (CASE WHEN p.preview_bytes > 0 THEN p.preview_bytes ELSE p.preview_size_bytes END)
            ), 0) FROM photos p WHERE p.gallery_id = g.id) AS storage_bytes,
           (SELECT p.preview_key FROM photos p WHERE p.gallery_id = g.id ORDER BY p.sort_order ASC LIMIT 1) AS cover_key
         FROM galleries g
         ORDER BY g.created_at DESC`
      )
      .all() as Record<string, unknown>[];

    const pRows = db
      .prepare('SELECT * FROM portfolio_items ORDER BY priority DESC, featured DESC, sort_order ASC, created_at DESC')
      .all() as Record<string, unknown>[];

    const unreadBookingsRow = db
      .prepare("SELECT COUNT(*) AS count FROM bookings WHERE status = 'new'")
      .get() as { count: number } | undefined;

    const storage = computeStorageBreakdown();
    const nasConfig = getCurrentNasConfig();
    const nasHealth = await checkNasHealth(nasConfig, 2500);

    res.json({
      storageUsedBytes: storage.totalBytes,
      storageBreakdown: {
        originalsBytes: storage.originalsBytes,
        previewsBytes: storage.previewsBytes,
        portfolioBytes: storage.portfolioBytes,
      },
      nas: {
        gatewayUrl: nasConfig.gatewayUrl,
        projectName: nasConfig.projectName,
        configured: nasConfig.configured,
        online: nasHealth.online,
        nasConnected: nasHealth.nasConnected,
        latencyMs: nasHealth.latencyMs,
        mode: nasConfig.configured ? 'nas' : 'local',
      },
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

  // Admin Site Analytics (Visits, Errors, Pages & Sections, Countries)
  app.get('/api/admin/analytics/site', requireAdmin, (req, res) => {
    const rawDays = Number(req.query.days || 7);
    const days = [7, 14, 30, 90].includes(rawDays) ? rawDays : 7;

    try {
      db.prepare("DELETE FROM site_visits WHERE visited_at < datetime('now', '-95 days')").run();
      db.prepare("DELETE FROM site_errors WHERE occurred_at < datetime('now', '-95 days')").run();
    } catch {
      // ignore prune error
    }

    const now = new Date();
    const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const startDate = new Date(todayUtc);
    startDate.setUTCDate(startDate.getUTCDate() - (days - 1));
    const startIso = startDate.toISOString().slice(0, 10);

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const bucketKeys: string[] = [];
    const bucketMap = new Map<
      string,
      { date: string; label: string; visits: number; uniqueVisitors: number; errors: number }
    >();

    for (let i = 0; i < days; i++) {
      const d = new Date(startDate);
      d.setUTCDate(startDate.getUTCDate() + i);
      const iso = d.toISOString().slice(0, 10);
      const label = `${monthNames[d.getUTCMonth()]} ${d.getUTCDate()}`;
      bucketKeys.push(iso);
      bucketMap.set(iso, { date: iso, label, visits: 0, uniqueVisitors: 0, errors: 0 });
    }

    const dailyVisitRows = db
      .prepare(
        `SELECT substr(visited_at, 1, 10) AS day,
                COUNT(*) AS visits,
                COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
         FROM site_visits
         WHERE substr(visited_at, 1, 10) >= ?
         GROUP BY day
         ORDER BY day ASC`
      )
      .all(startIso) as Array<{ day: string; visits: number; unique_visitors: number }>;

    for (const row of dailyVisitRows) {
      const bucket = bucketMap.get(row.day);
      if (bucket) {
        bucket.visits = Number(row.visits || 0);
        bucket.uniqueVisitors = Number(row.unique_visitors || 0);
      }
    }

    const dailyErrorRows = db
      .prepare(
        `SELECT substr(occurred_at, 1, 10) AS day,
                COUNT(*) AS errors
         FROM site_errors
         WHERE substr(occurred_at, 1, 10) >= ?
         GROUP BY day
         ORDER BY day ASC`
      )
      .all(startIso) as Array<{ day: string; errors: number }>;

    for (const row of dailyErrorRows) {
      const bucket = bucketMap.get(row.day);
      if (bucket) {
        bucket.errors = Number(row.errors || 0);
      }
    }

    const summaryVisitRow = db
      .prepare(
        `SELECT COUNT(*) AS total_visits,
                COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
         FROM site_visits
         WHERE substr(visited_at, 1, 10) >= ?`
      )
      .get(startIso) as { total_visits: number; unique_visitors: number } | undefined;

    const summaryErrorRow = db
      .prepare(
        `SELECT COUNT(*) AS total_errors
         FROM site_errors
         WHERE substr(occurred_at, 1, 10) >= ?`
      )
      .get(startIso) as { total_errors: number } | undefined;

    const totalVisits = Number(summaryVisitRow?.total_visits || 0);
    const uniqueVisitors = Number(summaryVisitRow?.unique_visitors || 0);
    const totalErrors = Number(summaryErrorRow?.total_errors || 0);

    const daily = bucketKeys.map((k) => bucketMap.get(k)!);
    let busiestDay: { date: string; label: string; visits: number } | null = null;
    for (const point of daily) {
      if (point.visits > 0 && (!busiestDay || point.visits > busiestDay.visits)) {
        busiestDay = { date: point.date, label: point.label, visits: point.visits };
      }
    }

    const pageRows = db
      .prepare(
        `SELECT path,
                MAX(section) AS section,
                COUNT(*) AS visits,
                COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
         FROM site_visits
         WHERE substr(visited_at, 1, 10) >= ?
         GROUP BY path
         ORDER BY visits DESC
         LIMIT 20`
      )
      .all(startIso) as Array<{ path: string; section: string; visits: number; unique_visitors: number }>;

    const countryRows = db
      .prepare(
        `SELECT country,
                COUNT(*) AS visits,
                COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
         FROM site_visits
         WHERE substr(visited_at, 1, 10) >= ?
         GROUP BY country
         ORDER BY visits DESC`
      )
      .all(startIso) as Array<{ country: string; visits: number; unique_visitors: number }>;

    const realCountries = countryRows.filter(
      (r) => r.country && r.country !== 'LOCAL' && r.country !== 'UNKNOWN'
    );
    const topCountryRow = realCountries[0] || null;

    const recentErrorRows = db
      .prepare(
        `SELECT path,
                status_code,
                error_kind,
                COUNT(*) AS cnt,
                MAX(occurred_at) AS last_occurred_at
         FROM site_errors
         WHERE substr(occurred_at, 1, 10) >= ?
         GROUP BY path, status_code, error_kind
         ORDER BY cnt DESC, last_occurred_at DESC
         LIMIT 10`
      )
      .all(startIso) as Array<{
      path: string;
      status_code: number;
      error_kind: string;
      cnt: number;
      last_occurred_at: string;
    }>;

    res.json({
      rangeDays: days,
      summary: {
        totalVisits,
        uniqueVisitors,
        totalErrors,
        busiestDay,
        countriesCount: realCountries.length,
        topCountry: topCountryRow
          ? {
              code: topCountryRow.country,
              name: getCountryName(topCountryRow.country),
              visits: Number(topCountryRow.visits || 0),
            }
          : null,
      },
      daily,
      pages: pageRows.map((row) => {
        const visits = Number(row.visits || 0);
        return {
          path: row.path,
          section: row.section || row.path,
          label: row.path,
          visits,
          uniqueVisitors: Number(row.unique_visitors || 0),
          sharePct: totalVisits > 0 ? Math.round((visits / totalVisits) * 100) : 0,
        };
      }),
      countries: countryRows.map((row) => {
        const visits = Number(row.visits || 0);
        const code = String(row.country || 'UNKNOWN').toUpperCase();
        return {
          code,
          name: getCountryName(code),
          visits,
          uniqueVisitors: Number(row.unique_visitors || 0),
          sharePct: totalVisits > 0 ? Math.round((visits / totalVisits) * 100) : 0,
        };
      }),
      recentErrors: recentErrorRows.map((row) => ({
        path: row.path,
        statusCode: Number(row.status_code || 500),
        errorKind: row.error_kind || 'server_error',
        count: Number(row.cnt || 0),
        lastOccurredAt: row.last_occurred_at,
      })),
    });
  });

  // Admin Gallery Views Analytics
  app.get('/api/admin/analytics/views', requireAdmin, (req, res) => {
    const rawDays = Number(req.query.days || 30);
    const days = [7, 14, 30, 90].includes(rawDays) ? rawDays : 30;
    const rawGalleryId = String(req.query.galleryId || 'all').trim();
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
      const origBytes = Number(p.original_bytes || 0) || Number(p.original_size_bytes || 0);
      const prevBytes = Number(p.preview_bytes || 0) || Number(p.preview_size_bytes || 0);
      storageBytes += origBytes + prevBytes;
      return {
        id: pid,
        galleryId: String(p.gallery_id),
        originalFilename: String(p.original_filename),
        previewKey: String(p.preview_key),
        originalKey: String(p.original_key),
        previewUrl: getPreviewUrl(String(p.preview_key)),
        width: Number(p.width || 1600),
        height: Number(p.height || 1067),
        originalSizeBytes: origBytes,
        previewSizeBytes: prevBytes,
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

  // Delete Gallery + Safe Batched NAS/Local Cleanup (supports ?chunk=1)
  app.delete('/api/admin/galleries/:id', requireAdmin, async (req, res) => {
    const id = req.params.id;
    const exists = db.prepare('SELECT id FROM galleries WHERE id = ?').get(id);
    if (!exists) {
      res.status(404).json({ error: 'Gallery not found' });
      return;
    }
    const chunked = req.query.chunk === '1';
    const result = await deleteGalleryWithCleanup(id, chunked);
    res.json(result);
  });

  // Register Uploaded Photo (populates preview_bytes & original_bytes)
  app.post('/api/admin/galleries/:id/photos', requireAdmin, (req, res) => {
    const galleryId = req.params.id;
    const body = req.body || {};
    const photoId = String(body.photoId || randomHex(10));
    const originalFilename = sanitizeFilename(String(body.originalFilename || 'photo.jpg'));
    const previewKey = normalizeNasRelativePath(String(body.previewKey || '')) || '';
    const originalKey = normalizeNasRelativePath(String(body.originalKey || '')) || '';
    if (!previewKey || !originalKey) {
      res.status(400).json({ error: 'Valid previewKey and originalKey are required' });
      return;
    }

    const width = Math.max(1, Number(body.width || 1600));
    const height = Math.max(1, Number(body.height || 1067));
    const originalBytes = Math.max(0, Number(body.originalBytes ?? body.originalSizeBytes ?? 0));
    const previewBytes = Math.max(0, Number(body.previewBytes ?? body.previewSizeBytes ?? 0));

    const maxRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM photos WHERE gallery_id = ?')
      .get(galleryId) as { max_order: number };
    const nextOrder = Number(maxRow?.max_order ?? -1) + 1;

    db.prepare(
      `INSERT INTO photos (id, gallery_id, original_filename, preview_key, original_key, width, height,
         original_size_bytes, preview_size_bytes, original_bytes, preview_bytes, sort_order, is_seeded, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))`
    ).run(
      photoId,
      galleryId,
      originalFilename,
      previewKey,
      originalKey,
      width,
      height,
      originalBytes,
      previewBytes,
      originalBytes,
      previewBytes,
      nextOrder
    );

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
      await deleteMediaKeys([photo.preview_key, photo.original_key]);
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

  // Import Portfolio Images from Buffalo NAS (or local disk fallback)
  app.post('/api/admin/portfolio/sync-nas', requireAdmin, async (_req, res) => {
    const nasConfig = getCurrentNasConfig();
    const discovered: Array<{ key: string; size: number }> = [];

    if (nasConfig.configured) {
      try {
        const entries = await listNasFolder(nasConfig, 'portfolio');
        for (const entry of entries) {
          if (entry.isDirectory || !IMAGE_KEY_RE.test(entry.name)) continue;
          discovered.push({ key: `portfolio/${entry.name}`, size: Math.max(0, Number(entry.size || 0)) });
        }
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          res.status(503).json({ error: 'Buffalo NAS Gateway is temporarily offline.', nasOffline: true });
          return;
        }
        res.status(502).json({ error: e.message || 'Unable to list NAS portfolio folder' });
        return;
      }
    } else {
      const portfolioDir = path.join(MEDIA_ROOT, 'portfolio');
      if (fs.existsSync(portfolioDir)) {
        for (const entry of fs.readdirSync(portfolioDir, { withFileTypes: true })) {
          if (!entry.isFile() || !IMAGE_KEY_RE.test(entry.name)) continue;
          const fullPath = path.join(portfolioDir, entry.name);
          const stat = fs.statSync(fullPath);
          discovered.push({ key: `portfolio/${entry.name}`, size: stat.size });
        }
      }
    }

    const existingRows = db.prepare('SELECT id, image_key, size_bytes FROM portfolio_items').all() as Array<{
      id: string;
      image_key: string;
      size_bytes: number;
    }>;
    const existingMap = new Map(existingRows.map((r) => [String(r.image_key), r]));
    const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM portfolio_items').get() as {
      max_order: number;
    };
    let nextOrder = Number(maxRow?.max_order ?? -1) + 1;

    const insertStmt = db.prepare(
      `INSERT INTO portfolio_items (id, title, client_name, category, location, year, image_key, width, height, size_bytes, sort_order, priority, featured, is_seeded, created_at)
       VALUES (?, ?, '', '', '', '', ?, 1600, 1200, ?, ?, 0, 0, 0, datetime('now'))`
    );
    const updateSizeStmt = db.prepare('UPDATE portfolio_items SET size_bytes = ? WHERE id = ?');
    const relinkStmt = db.prepare('UPDATE portfolio_items SET image_key = ?, size_bytes = ? WHERE id = ?');

    const matchedRowIds = new Set<string>();
    let imported = 0;
    let relinked = 0;
    let updatedSizes = 0;
    let skipped = 0;
    const tx = db.transaction(() => {
      for (const obj of discovered) {
        let existing = existingMap.get(obj.key);
        let needsRelink = false;

        if (!existing) {
          const prefixedMatch = obj.key.match(/^portfolio\/portfolio_(.+)$/i);
          const altKey = prefixedMatch
            ? `portfolio/${prefixedMatch[1]}`
            : obj.key.replace(/^portfolio\/(.+)$/i, 'portfolio/portfolio_$1');
          const altRow = altKey !== obj.key ? existingMap.get(altKey) : undefined;
          if (altRow && !matchedRowIds.has(altRow.id)) {
            existing = altRow;
            needsRelink = true;
          }
        }

        if (existing) {
          matchedRowIds.add(existing.id);
          if (needsRelink) {
            const nextSize = obj.size > 0 ? obj.size : Number(existing.size_bytes || 0);
            relinkStmt.run(obj.key, nextSize, existing.id);
            relinked++;
          } else if (obj.size > 0 && Number(existing.size_bytes || 0) !== obj.size) {
            updateSizeStmt.run(obj.size, existing.id);
            updatedSizes++;
          } else {
            skipped++;
          }
          continue;
        }

        const basename = (obj.key.split('/').pop() || '')
          .replace(/^portfolio_/i, '')
          .replace(/\.[^.]+$/, '');
        const title = HEX_ID_RE.test(basename) ? '' : basename.replace(/[-_]+/g, ' ').trim().slice(0, 120);
        insertStmt.run(randomHex(10), title, obj.key, obj.size, nextOrder++);
        imported++;
      }
    });
    tx();

    res.json({ imported, relinked, updatedSizes, skipped, totalFound: discovered.length });
  });

  app.post('/api/admin/portfolio', requireAdmin, (req, res) => {
    const body = req.body || {};
    const id = String(body.itemId || randomHex(10));
    const title = String(body.title || '').trim().slice(0, 120);
    const clientName = String(body.clientName || '').trim().slice(0, 120);
    const category = String(body.category || '').trim().slice(0, 240);
    const location = String(body.location || '').trim().slice(0, 80);
    const year = String(body.year || '').trim().slice(0, 12);
    const imageKey = normalizeNasRelativePath(String(body.imageKey || '')) || '';
    if (!imageKey) {
      res.status(400).json({ error: 'Valid imageKey is required' });
      return;
    }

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
      deleteLocalMediaKey(item.image_key);
      const nasConfig = getCurrentNasConfig();
      if (nasConfig.configured) {
        await deleteFileFromNas(nasConfig, item.image_key);
      }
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
  // Public Shared Event Portal Endpoints (/api/share/:token/...)
  // -------------------------------------------------------------------------
  app.post('/api/share/:token/verify-pin', (req, res) => {
    const token = String(req.params.token || '');
    const rl = checkSqliteRateLimit(`spin:${getReqClientIp(req)}:${token}`, 8, 900);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Too many PIN attempts. Please wait a few minutes before trying again.' });
      return;
    }
    const pin = String(req.body?.pin || '').trim();
    const share = db.prepare('SELECT id, access_pin_hash, expires_at FROM nas_shares WHERE token = ?').get(token) as
      | Record<string, unknown>
      | undefined;
    if (!share) {
      res.status(404).json({ error: 'Shared folder link not found or has been revoked' });
      return;
    }
    if (isShareExpired(share.expires_at)) {
      res.status(410).json({ error: 'This shared event link has expired', expired: true });
      return;
    }
    if (!share.access_pin_hash) {
      res.json({ verified: true });
      return;
    }
    if (!verifySecret(pin, String(share.access_pin_hash))) {
      res.status(401).json({ error: 'Incorrect event PIN' });
      return;
    }
    clearSqliteRateLimit(`spin:${getReqClientIp(req)}:${token}`);
    const pinToken = signToken({ role: 'share_pin', shareId: String(share.id) }, 60 * 60 * 24);
    res.json({ verified: true, pinToken });
  });

  app.get('/api/share/:token/file', async (req, res) => {
    const token = String(req.params.token || '');
    const share = db.prepare('SELECT * FROM nas_shares WHERE token = ?').get(token) as
      | Record<string, unknown>
      | undefined;
    if (!share) {
      res.status(404).json({ error: 'Shared folder link not found or has been revoked' });
      return;
    }
    if (isShareExpired(share.expires_at)) {
      res.status(410).json({ error: 'This shared event link has expired', expired: true });
      return;
    }

    if (share.access_pin_hash) {
      let unlocked = isAdminAuthenticated(req);
      const pinTok = String(req.headers['x-share-pin-token'] || req.query.pinToken || '').trim();
      if (!unlocked && pinTok) {
        const decoded = verifyToken(pinTok);
        if (decoded && decoded.role === 'share_pin' && decoded.shareId === String(share.id)) unlocked = true;
      }
      if (!unlocked) {
        res.status(401).json({ error: 'Event PIN required' });
        return;
      }
    }

    const rawSubPath = String(req.query.path || '').trim();
    if (!rawSubPath || hasInternalPreviewSegment(rawSubPath)) {
      res.status(400).json({ error: 'Missing or invalid file path' });
      return;
    }
    const fullPath = resolvePathWithinRoot(String(share.root_path), rawSubPath);
    if (!fullPath || fullPath === String(share.root_path) || hasInternalPreviewSegment(fullPath)) {
      res.status(400).json({ error: 'Invalid file path' });
      return;
    }

    const download = req.query.download === '1';
    const wantPreview = !download && req.query.preview === '1';
    const safeName = sanitizeNasFilename(fullPath.split('/').pop() || 'file');
    const nasConfig = getCurrentNasConfig();

    if (nasConfig.configured) {
      try {
        let upstream: Response | null = null;
        let servedPreview = false;
        let servedName = safeName;

        if (wantPreview && isPreviewableImageName(safeName)) {
          const previewLoc = getNasPreviewLocation(fullPath);
          if (previewLoc) {
            const previewRes = await fetchOriginalFromNas(nasConfig, previewLoc.previewPath, null);
            if (previewRes.ok) {
              upstream = previewRes;
              servedPreview = true;
              servedName = previewLoc.previewFilename;
            }
          }
        }
        if (!upstream) {
          upstream = await fetchOriginalFromNas(nasConfig, fullPath, req.headers.range || null);
        }

        if (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) {
          res.status(503).json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true });
          return;
        }
        if (!upstream.ok && upstream.status !== 206) {
          res.status(upstream.status === 404 ? 404 : 502).json({
            error: upstream.status === 404 ? 'File not found on NAS' : 'Unable to stream file',
          });
          return;
        }
        const safeStream = resolveSafeStreamHeaders({
          upstreamContentType: upstream.headers.get('content-type'),
          filename: servedName,
          fallbackMime: servedPreview ? 'image/webp' : guessMediaMime(safeName),
          forceDownload: download,
        });
        res.status(upstream.status === 206 ? 206 : 200);
        res.setHeader('Content-Type', safeStream.contentType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox");
        res.setHeader('Content-Disposition', `${safeStream.disposition}; filename="${servedName}"`);
        res.setHeader('Cache-Control', servedPreview ? 'private, max-age=86400' : 'private, max-age=300');
        if (servedPreview) res.setHeader('X-Preview-Served', '1');
        const contentRange = upstream.headers.get('content-range');
        if (contentRange) res.setHeader('Content-Range', contentRange);
        res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
        const buf = Buffer.from(await upstream.arrayBuffer());
        res.send(buf);
        return;
      } catch {
        res.status(503).json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true });
        return;
      }
    }

    // Local disk fallback
    let targetLocalFile: string | null = null;
    let servedPreview = false;
    let servedName = safeName;
    if (wantPreview && isPreviewableImageName(safeName)) {
      const previewLoc = getNasPreviewLocation(fullPath);
      const localPreview = previewLoc ? safeMediaPath(previewLoc.previewPath) : null;
      if (localPreview && fs.existsSync(localPreview)) {
        targetLocalFile = localPreview;
        servedPreview = true;
        servedName = previewLoc!.previewFilename;
      }
    }
    if (!targetLocalFile) {
      targetLocalFile = safeMediaPath(fullPath);
    }
    if (!targetLocalFile || !fs.existsSync(targetLocalFile)) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    const safeStream = resolveSafeStreamHeaders({
      upstreamContentType: null,
      filename: servedName,
      fallbackMime: servedPreview ? 'image/webp' : guessMediaMime(safeName),
      forceDownload: download,
    });
    res.setHeader('Content-Type', safeStream.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox");
    res.setHeader('Content-Disposition', `${safeStream.disposition}; filename="${servedName}"`);
    res.setHeader('Cache-Control', servedPreview ? 'private, max-age=86400' : 'private, max-age=300');
    if (servedPreview) res.setHeader('X-Preview-Served', '1');
    res.sendFile(targetLocalFile);
  });

  app.post('/api/share/:token/folders', async (req, res) => {
    const token = String(req.params.token || '');
    const rl = checkSqliteRateLimit(`sfolder:${getReqClientIp(req)}:${token}`, 10, 3600);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Too many folders created. Please wait before creating another.' });
      return;
    }
    const share = db.prepare('SELECT * FROM nas_shares WHERE token = ?').get(token) as
      | Record<string, unknown>
      | undefined;
    if (!share) {
      res.status(404).json({ error: 'Shared folder link not found or has been revoked' });
      return;
    }
    if (isShareExpired(share.expires_at)) {
      res.status(410).json({ error: 'This shared event link has expired', expired: true });
      return;
    }
    if (!share.allow_uploads) {
      res.status(403).json({ error: 'Uploads are currently disabled for this event' });
      return;
    }

    if (share.access_pin_hash) {
      let unlocked = isAdminAuthenticated(req);
      const pinTok = String(req.headers['x-share-pin-token'] || '').trim();
      if (!unlocked && pinTok) {
        const decoded = verifyToken(pinTok);
        if (decoded && decoded.role === 'share_pin' && decoded.shareId === String(share.id)) unlocked = true;
      }
      if (!unlocked) {
        res.status(401).json({ error: 'Event PIN required' });
        return;
      }
    }

    const safeName = sanitizeNasFolderSegment(String(req.body?.name || ''));
    if (!safeName || safeName.length < 2) {
      res.status(400).json({ error: 'Enter a folder name (at least 2 letters or numbers)' });
      return;
    }
    const targetFolder = resolvePathWithinRoot(String(share.root_path), safeName);
    if (!targetFolder) {
      res.status(400).json({ error: 'Invalid folder name' });
      return;
    }

    const nasConfig = getCurrentNasConfig();
    if (nasConfig.configured) {
      const existingRoot = await listNasFolder(nasConfig, String(share.root_path)).catch(() => []);
      const existingDirs = existingRoot.filter((e) => e.isDirectory);
      if (existingDirs.length >= 50 && !existingDirs.some((d) => d.name === safeName)) {
        res.status(403).json({ error: 'Maximum number of guest upload folders reached for this event.' });
        return;
      }
      try {
        await createNasFolder(nasConfig, targetFolder);
        res.status(201).json({ subPath: safeName, name: safeName });
        return;
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          res.status(503).json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true });
          return;
        }
        res.status(502).json({ error: e.message || 'Unable to create upload folder' });
        return;
      }
    }

    const localDir = safeMediaPath(targetFolder);
    if (!localDir) {
      res.status(400).json({ error: 'Invalid folder path' });
      return;
    }
    fs.mkdirSync(localDir, { recursive: true });
    res.status(201).json({ subPath: safeName, name: safeName });
  });

  app.get('/api/share/:token', async (req, res) => {
    const token = String(req.params.token || '');
    const share = db.prepare('SELECT * FROM nas_shares WHERE token = ?').get(token) as
      | Record<string, unknown>
      | undefined;
    if (!share) {
      res.status(404).json({ error: 'Shared folder link not found or has been revoked' });
      return;
    }
    if (isShareExpired(share.expires_at)) {
      res.status(410).json({ error: 'This shared event link has expired', expired: true });
      return;
    }

    const formatted = formatShareRow(share);
    const pinTok = String(req.headers['x-share-pin-token'] || '').trim();
    let unlocked = !formatted.hasPin;
    if (formatted.hasPin) {
      if (isAdminAuthenticated(req)) {
        unlocked = true;
      } else if (pinTok) {
        const decoded = verifyToken(pinTok);
        if (decoded && decoded.role === 'share_pin' && decoded.shareId === formatted.id) unlocked = true;
      }
    }

    if (!unlocked) {
      res.json({
        requiresPin: true,
        share: {
          token: formatted.token,
          title: formatted.title,
          description: formatted.description,
          allowUploads: formatted.allowUploads,
          maxFileMb: formatted.maxFileMb,
          maxTotalMb: formatted.maxTotalMb,
          totalUploadedBytes: formatted.totalUploadedBytes,
          remainingBytes: formatted.remainingBytes,
          hasPin: true,
          expiresAt: formatted.expiresAt,
        },
        currentPath: '',
        entries: [],
        subfolders: [],
      });
      return;
    }

    const rawSubPath = String(req.query.path || '').trim();
    const safeSubPath = normalizeNasRelativePath(rawSubPath, true);
    if (safeSubPath === null || hasInternalPreviewSegment(safeSubPath)) {
      res.status(400).json({ error: 'Invalid folder path' });
      return;
    }
    const targetFolder = resolvePathWithinRoot(formatted.rootPath, safeSubPath);
    if (!targetFolder || hasInternalPreviewSegment(targetFolder)) {
      res.status(400).json({ error: 'Invalid folder path' });
      return;
    }

    const nasConfig = getCurrentNasConfig();
    let rawEntries: NasFileEntry[] = [];
    let rootEntries: NasFileEntry[] | null = null;
    let previewEntries: NasFileEntry[] = [];

    if (nasConfig.configured) {
      try {
        [rawEntries, rootEntries] = await Promise.all([
          listNasFolder(nasConfig, targetFolder),
          safeSubPath ? listNasFolder(nasConfig, formatted.rootPath) : Promise.resolve(null),
        ]);
        if (rawEntries.some((item) => !item.isDirectory && isPreviewableImageName(item.name))) {
          previewEntries = await listNasFolder(nasConfig, `${targetFolder}/${NAS_PREVIEW_SUBDIR}`).catch(() => []);
        }
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          res.status(503).json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true });
          return;
        }
        res.status(502).json({ error: e.message || 'Unable to load shared folder' });
        return;
      }
    } else {
      rawEntries = listLocalMediaFolder(targetFolder);
      rootEntries = safeSubPath ? listLocalMediaFolder(formatted.rootPath) : null;
      if (rawEntries.some((item) => !item.isDirectory && isPreviewableImageName(item.name))) {
        previewEntries = listLocalMediaFolder(`${targetFolder}/${NAS_PREVIEW_SUBDIR}`);
      }
    }

    const previewNameSet = new Set(previewEntries.filter((p) => !p.isDirectory).map((p) => p.name));
    const pinQuery = pinTok ? `&pinToken=${encodeURIComponent(pinTok)}` : '';
    const encodedToken = encodeURIComponent(token);
    const toSubPath = (fullPath: string) =>
      fullPath.startsWith(`${formatted.rootPath}/`) ? fullPath.slice(formatted.rootPath.length + 1) : fullPath;

    const entries = rawEntries.map((item) => {
      const subPath = toSubPath(item.path);
      const kind = classifyDriveKind(item.name, item.isDirectory);
      const streamUrl = item.isDirectory
        ? null
        : `/api/share/${encodedToken}/file?path=${encodeURIComponent(subPath)}${pinQuery}`;
      const hasPreview =
        !item.isDirectory &&
        isPreviewableImageName(item.name) &&
        previewNameSet.has(getNasPreviewFilename(item.name));
      const previewUrl = item.isDirectory
        ? null
        : hasPreview
          ? `/api/share/${encodedToken}/file?path=${encodeURIComponent(subPath)}&preview=1${pinQuery}`
          : kind === 'image'
            ? streamUrl
            : null;
      return {
        name: item.name,
        subPath,
        size: item.size,
        isDirectory: item.isDirectory,
        modifiedAt: item.modifiedAt || null,
        kind,
        previewUrl,
        hasPreview,
        streamUrl,
        downloadUrl: item.isDirectory
          ? null
          : `/api/share/${encodedToken}/file?path=${encodeURIComponent(subPath)}&download=1${pinQuery}`,
      };
    });

    const baseRootList = rootEntries ?? rawEntries;
    const subfolders = baseRootList
      .filter((item) => item.isDirectory)
      .map((item) => ({
        name: item.name,
        subPath: toSubPath(item.path),
      }));

    res.json({
      requiresPin: false,
      share: {
        token: formatted.token,
        title: formatted.title,
        description: formatted.description,
        allowUploads: formatted.allowUploads,
        maxFileMb: formatted.maxFileMb,
        maxTotalMb: formatted.maxTotalMb,
        totalUploadedBytes: formatted.totalUploadedBytes,
        remainingBytes: formatted.remainingBytes,
        hasPin: formatted.hasPin,
        expiresAt: formatted.expiresAt,
      },
      currentPath: safeSubPath,
      entries,
      subfolders,
    });
  });

  // -------------------------------------------------------------------------
  // Admin NAS Personal Cloud Drive & Shared Event Link Endpoints
  // -------------------------------------------------------------------------
  app.get('/api/admin/nas/file', async (req, res) => {
    let authorized = isAdminAuthenticated(req);
    if (!authorized) {
      const mt = String(req.query.mt || '').trim();
      if (mt) {
        const decoded = verifyToken(mt);
        if (decoded && decoded.role === 'admin_media') authorized = true;
      }
    }
    if (!authorized) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const rawPath = String(req.query.path || '').trim();
    const normalized = normalizeNasRelativePath(rawPath, false);
    if (!normalized || hasInternalPreviewSegment(normalized)) {
      res.status(400).json({ error: 'Invalid file path' });
      return;
    }

    const download = req.query.download === '1';
    const wantPreview = !download && req.query.preview === '1';
    const safeName = sanitizeNasFilename(normalized.split('/').pop() || 'file');
    const nasConfig = getCurrentNasConfig();

    if (nasConfig.configured) {
      try {
        let upstream: Response | null = null;
        let servedPreview = false;
        let servedName = safeName;

        if (wantPreview && isPreviewableImageName(safeName)) {
          const previewLoc = getNasPreviewLocation(normalized);
          if (previewLoc) {
            const previewRes = await fetchOriginalFromNas(nasConfig, previewLoc.previewPath, null);
            if (previewRes.ok) {
              upstream = previewRes;
              servedPreview = true;
              servedName = previewLoc.previewFilename;
            }
          }
        }
        if (!upstream) {
          upstream = await fetchOriginalFromNas(nasConfig, normalized, req.headers.range || null);
        }

        if (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) {
          res.status(503).json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true });
          return;
        }
        if (!upstream.ok && upstream.status !== 206) {
          res.status(upstream.status === 404 ? 404 : 502).json({
            error: upstream.status === 404 ? 'File not found on NAS' : 'Unable to stream NAS file',
          });
          return;
        }
        const safeStream = resolveSafeStreamHeaders({
          upstreamContentType: upstream.headers.get('content-type'),
          filename: servedName,
          fallbackMime: servedPreview ? 'image/webp' : guessMediaMime(safeName),
          forceDownload: download,
        });
        res.status(upstream.status === 206 ? 206 : 200);
        res.setHeader('Content-Type', safeStream.contentType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox");
        res.setHeader('Content-Disposition', `${safeStream.disposition}; filename="${servedName}"`);
        res.setHeader('Cache-Control', servedPreview ? 'private, max-age=86400' : 'private, max-age=120');
        if (servedPreview) res.setHeader('X-Preview-Served', '1');
        const contentRange = upstream.headers.get('content-range');
        if (contentRange) res.setHeader('Content-Range', contentRange);
        res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
        const buf = Buffer.from(await upstream.arrayBuffer());
        res.send(buf);
        return;
      } catch {
        res.status(503).json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true });
        return;
      }
    }

    let targetLocalFile: string | null = null;
    let servedPreview = false;
    let servedName = safeName;
    if (wantPreview && isPreviewableImageName(safeName)) {
      const previewLoc = getNasPreviewLocation(normalized);
      const localPreview = previewLoc ? safeMediaPath(previewLoc.previewPath) : null;
      if (localPreview && fs.existsSync(localPreview)) {
        targetLocalFile = localPreview;
        servedPreview = true;
        servedName = previewLoc!.previewFilename;
      }
    }
    if (!targetLocalFile) {
      targetLocalFile = safeMediaPath(normalized);
    }
    if (!targetLocalFile || !fs.existsSync(targetLocalFile)) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    const safeStream = resolveSafeStreamHeaders({
      upstreamContentType: null,
      filename: servedName,
      fallbackMime: servedPreview ? 'image/webp' : guessMediaMime(safeName),
      forceDownload: download,
    });
    res.setHeader('Content-Type', safeStream.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox");
    res.setHeader('Content-Disposition', `${safeStream.disposition}; filename="${servedName}"`);
    res.setHeader('Cache-Control', servedPreview ? 'private, max-age=86400' : 'private, max-age=120');
    if (servedPreview) res.setHeader('X-Preview-Served', '1');
    res.sendFile(targetLocalFile);
  });

  app.get('/api/admin/nas/files', requireAdmin, async (req, res) => {
    const rawPath = String(req.query.path || '').trim();
    const normalized = normalizeNasRelativePath(rawPath, true);
    if (normalized === null || hasInternalPreviewSegment(normalized)) {
      res.status(400).json({ error: 'Invalid NAS folder path' });
      return;
    }

    const nasConfig = getCurrentNasConfig();
    let rawEntries: NasFileEntry[] = [];
    let previewEntries: NasFileEntry[] = [];
    const previewDir = normalized ? `${normalized}/${NAS_PREVIEW_SUBDIR}` : NAS_PREVIEW_SUBDIR;

    if (nasConfig.configured) {
      try {
        rawEntries = await listNasFolder(nasConfig, normalized);
        if (rawEntries.some((item) => !item.isDirectory && isPreviewableImageName(item.name))) {
          previewEntries = await listNasFolder(nasConfig, previewDir).catch(() => []);
        }
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          res.status(503).json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true });
          return;
        }
        res.status(502).json({ error: e.message || 'Unable to list NAS folder' });
        return;
      }
    } else {
      rawEntries = listLocalMediaFolder(normalized);
      if (rawEntries.some((item) => !item.isDirectory && isPreviewableImageName(item.name))) {
        previewEntries = listLocalMediaFolder(previewDir);
      }
    }

    const previewNameSet = new Set(previewEntries.filter((p) => !p.isDirectory).map((p) => p.name));
    const shareRows = db.prepare('SELECT * FROM nas_shares ORDER BY created_at DESC').all() as Record<string, unknown>[];
    const shares = shareRows.map(formatShareRow);
    const shareByRoot = new Map(shares.map((s) => [s.rootPath, s]));
    const mediaToken = signToken({ role: 'admin_media' }, 60 * 60);

    const entries = rawEntries.map((item) => {
      const kind = classifyDriveKind(item.name, item.isDirectory);
      const streamUrl = item.isDirectory
        ? null
        : `/api/admin/nas/file?path=${encodeURIComponent(item.path)}&mt=${encodeURIComponent(mediaToken)}`;
      const hasPreview =
        !item.isDirectory &&
        isPreviewableImageName(item.name) &&
        previewNameSet.has(getNasPreviewFilename(item.name));
      const previewUrl = item.isDirectory
        ? null
        : hasPreview
          ? `/api/admin/nas/file?path=${encodeURIComponent(item.path)}&preview=1&mt=${encodeURIComponent(mediaToken)}`
          : kind === 'image'
            ? streamUrl
            : null;
      return {
        name: item.name,
        path: item.path,
        size: item.size,
        isDirectory: item.isDirectory,
        modifiedAt: item.modifiedAt || null,
        kind,
        previewUrl,
        hasPreview,
        streamUrl,
        downloadUrl: item.isDirectory
          ? null
          : `/api/admin/nas/file?path=${encodeURIComponent(item.path)}&download=1&mt=${encodeURIComponent(mediaToken)}`,
        share: item.isDirectory ? shareByRoot.get(item.path) || null : null,
      };
    });

    res.json({
      currentPath: normalized,
      entries,
      shares,
      currentFolderShare: normalized ? shareByRoot.get(normalized) || null : null,
      storageMode: nasConfig.configured ? 'nas' : 'local',
    });
  });

  app.post('/api/admin/nas/folders', requireAdmin, async (req, res) => {
    const parent = normalizeNasRelativePath(String(req.body?.parentPath || ''), true);
    if (parent === null || hasInternalPreviewSegment(parent)) {
      res.status(400).json({ error: 'Invalid parent folder path' });
      return;
    }
    const safeName = sanitizeNasFolderSegment(String(req.body?.name || ''));
    if (!safeName || safeName === NAS_PREVIEW_SUBDIR) {
      res.status(400).json({ error: 'Enter a valid folder name (letters, numbers, hyphens)' });
      return;
    }
    const fullPath = parent ? `${parent}/${safeName}` : safeName;
    if (!normalizeNasRelativePath(fullPath, false) || hasInternalPreviewSegment(fullPath)) {
      res.status(400).json({ error: 'Folder path is too deep or invalid' });
      return;
    }

    const nasConfig = getCurrentNasConfig();
    if (nasConfig.configured) {
      try {
        await createNasFolder(nasConfig, fullPath);
        res.status(201).json({ path: fullPath, name: safeName });
        return;
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          res.status(503).json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true });
          return;
        }
        res.status(502).json({ error: e.message || 'Unable to create NAS folder' });
        return;
      }
    }

    const localDir = safeMediaPath(fullPath);
    if (!localDir) {
      res.status(400).json({ error: 'Invalid folder path' });
      return;
    }
    fs.mkdirSync(localDir, { recursive: true });
    res.status(201).json({ path: fullPath, name: safeName });
  });

  app.post('/api/admin/nas/move', requireAdmin, async (req, res) => {
    const sourcePath = normalizeNasRelativePath(String(req.body?.path || ''), false);
    if (!sourcePath || hasInternalPreviewSegment(sourcePath)) {
      res.status(400).json({ error: 'Invalid source NAS path' });
      return;
    }
    const destFolder = normalizeNasRelativePath(String(req.body?.destinationFolder ?? ''), true);
    if (destFolder === null || hasInternalPreviewSegment(destFolder)) {
      res.status(400).json({ error: 'Invalid destination NAS folder' });
      return;
    }

    const isDirectory = Boolean(req.body?.isDirectory);
    const rawNewName =
      typeof req.body?.newName === 'string' && req.body.newName.trim() ? req.body.newName.trim() : undefined;

    if (!isDirectory && rawNewName) {
      const sanitizedTarget = sanitizeNasFilename(rawNewName);
      if (BLOCKED_DANGEROUS_EXT_RE.test(sanitizedTarget)) {
        res.status(400).json({ error: 'This file extension is blocked for security reasons.' });
        return;
      }
    }

    const syncMovedShares = (oldPath: string, newPath: string) => {
      if (oldPath === newPath) return;
      const shareRows = db.prepare('SELECT id, root_path FROM nas_shares').all() as Array<{
        id: string;
        root_path: string;
      }>;
      for (const row of shareRows) {
        if (row.root_path === oldPath) {
          db.prepare("UPDATE nas_shares SET root_path = ?, updated_at = datetime('now') WHERE id = ?").run(
            newPath,
            row.id
          );
        } else if (row.root_path.startsWith(`${oldPath}/`)) {
          const updatedRoot = `${newPath}${row.root_path.slice(oldPath.length)}`;
          db.prepare("UPDATE nas_shares SET root_path = ?, updated_at = datetime('now') WHERE id = ?").run(
            updatedRoot,
            row.id
          );
        }
      }
    };

    const nasConfig = getCurrentNasConfig();
    if (nasConfig.configured) {
      try {
        const result = isDirectory
          ? await moveDirectoryOnNas(nasConfig, {
              sourcePath,
              destinationFolder: destFolder,
              newName: rawNewName,
            })
          : await moveFileOnNas(nasConfig, {
              sourcePath,
              destinationFolder: destFolder,
              newFilename: rawNewName,
              autoDeduplicate: req.body?.autoDeduplicate !== false,
            });
        if (result.moved && result.isDirectory) {
          syncMovedShares(result.oldPath, result.newPath);
        }
        res.json({ ok: true, ...result });
        return;
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          res.status(503).json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true });
          return;
        }
        const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 400;
        res.status(status).json({ error: e.message || 'Unable to move item on NAS' });
        return;
      }
    }

    // Local disk preview fallback
    const localSrc = safeMediaPath(sourcePath);
    if (!localSrc || !fs.existsSync(localSrc)) {
      res.status(404).json({ error: 'Source file or folder not found' });
      return;
    }

    const srcName = sourcePath.split('/').pop() || '';
    const desiredName = isDirectory
      ? rawNewName
        ? sanitizeNasFolderSegment(rawNewName)
        : sanitizeNasFolderSegment(srcName)
      : rawNewName
        ? sanitizeNasFilename(rawNewName)
        : sanitizeNasFilename(srcName);

    if (!desiredName || desiredName === NAS_PREVIEW_SUBDIR || isFolderMarkerFile(desiredName)) {
      res.status(400).json({ error: 'Invalid target name' });
      return;
    }

    const existingEntries = listLocalMediaFolder(destFolder);
    const existingLower = new Set(existingEntries.map((e) => e.name.toLowerCase()));
    let finalName = desiredName;
    const tentativeDest = destFolder ? `${destFolder}/${desiredName}` : desiredName;

    if (tentativeDest === sourcePath) {
      res.json({
        ok: true,
        moved: false,
        oldPath: sourcePath,
        newPath: sourcePath,
        name: desiredName,
        isDirectory,
        movedFilesCount: 0,
        skippedSameLocation: true,
      });
      return;
    }

    if (isDirectory && tentativeDest.startsWith(`${sourcePath}/`)) {
      res.status(400).json({ error: 'Cannot move a folder into itself or one of its subfolders.' });
      return;
    }

    if (existingLower.has(desiredName.toLowerCase())) {
      if (isDirectory || req.body?.autoDeduplicate === false) {
        res.status(409).json({ error: `An item named "${desiredName}" already exists in this folder.` });
        return;
      }
      finalName = resolveUniqueNasFilename(existingLower, desiredName);
    }

    const finalDestRel = destFolder ? `${destFolder}/${finalName}` : finalName;
    if (!normalizeNasRelativePath(finalDestRel, false) || hasInternalPreviewSegment(finalDestRel)) {
      res.status(400).json({ error: 'Destination path is too deep or invalid.' });
      return;
    }

    const localDest = safeMediaPath(finalDestRel);
    if (!localDest) {
      res.status(400).json({ error: 'Invalid destination path' });
      return;
    }
    fs.mkdirSync(path.dirname(localDest), { recursive: true });
    fs.renameSync(localSrc, localDest);

    if (!isDirectory) {
      const oldPrev = getNasPreviewLocation(sourcePath);
      const newPrev = getNasPreviewLocation(finalDestRel);
      const localOldPrev = oldPrev ? safeMediaPath(oldPrev.previewPath) : null;
      const localNewPrev = newPrev ? safeMediaPath(newPrev.previewPath) : null;
      if (localOldPrev && localNewPrev && fs.existsSync(localOldPrev)) {
        fs.mkdirSync(path.dirname(localNewPrev), { recursive: true });
        fs.renameSync(localOldPrev, localNewPrev);
      }
    } else {
      syncMovedShares(sourcePath, finalDestRel);
    }

    res.json({
      ok: true,
      moved: true,
      oldPath: sourcePath,
      newPath: finalDestRel,
      name: finalName,
      isDirectory,
      movedFilesCount: 1,
    });
  });

  app.delete('/api/admin/nas/files', requireAdmin, async (req, res) => {
    const targetPath = normalizeNasRelativePath(String(req.body?.path || ''), false);
    if (!targetPath || hasInternalPreviewSegment(targetPath)) {
      res.status(400).json({ error: 'Invalid NAS path' });
      return;
    }
    const isDirectory = Boolean(req.body?.isDirectory);
    const nasConfig = getCurrentNasConfig();

    if (nasConfig.configured) {
      if (isDirectory) {
        const filesToDelete: string[] = [];
        const previewDirsToDelete: string[] = [`${targetPath}/${NAS_PREVIEW_SUBDIR}`];
        try {
          const children = await listNasFolder(nasConfig, targetPath);
          for (const c of children) {
            if (c.isDirectory) {
              previewDirsToDelete.push(`${c.path}/${NAS_PREVIEW_SUBDIR}`);
              const grandChildren = await listNasFolder(nasConfig, c.path).catch(() => []);
              for (const g of grandChildren) {
                if (!g.isDirectory) filesToDelete.push(g.path);
              }
              const grandPreviews = await listNasFolder(nasConfig, `${c.path}/${NAS_PREVIEW_SUBDIR}`).catch(() => []);
              for (const gp of grandPreviews) {
                if (!gp.isDirectory) filesToDelete.push(gp.path);
              }
              filesToDelete.push(`${c.path}/.nas_folder`);
            } else {
              filesToDelete.push(c.path);
            }
          }
          const directPreviews = await listNasFolder(nasConfig, `${targetPath}/${NAS_PREVIEW_SUBDIR}`).catch(() => []);
          for (const p of directPreviews) {
            if (!p.isDirectory) filesToDelete.push(p.path);
          }
        } catch {
          // ignore
        }
        filesToDelete.push(`${targetPath}/.nas_folder`);
        if (filesToDelete.length > 0) {
          await deleteNasFilesInBatches(nasConfig, filesToDelete, 3);
        }
        for (const pDir of previewDirsToDelete) {
          await deleteFileFromNas(nasConfig, pDir).catch(() => {});
        }
        await deleteFileFromNas(nasConfig, targetPath);
        res.json({ ok: true, deletedFiles: filesToDelete.length });
        return;
      }
      const ok = await deleteFileFromNas(nasConfig, targetPath);
      const previewLoc = getNasPreviewLocation(targetPath);
      if (previewLoc) {
        await deleteFileFromNas(nasConfig, previewLoc.previewPath).catch(() => {});
      }
      res.json({ ok });
      return;
    }

    const localTarget = safeMediaPath(targetPath);
    if (localTarget && fs.existsSync(localTarget)) {
      fs.rmSync(localTarget, { recursive: true, force: true });
    }
    if (!isDirectory) {
      const previewLoc = getNasPreviewLocation(targetPath);
      const localPreview = previewLoc ? safeMediaPath(previewLoc.previewPath) : null;
      if (localPreview && fs.existsSync(localPreview)) {
        fs.rmSync(localPreview, { force: true });
      }
    }
    res.json({ ok: true });
  });

  app.get('/api/admin/nas/shares', requireAdmin, (_req, res) => {
    const rows = db.prepare('SELECT * FROM nas_shares ORDER BY created_at DESC').all() as Record<string, unknown>[];
    res.json({ shares: rows.map(formatShareRow) });
  });

  app.post('/api/admin/nas/shares', requireAdmin, async (req, res) => {
    const body = req.body || {};
    const rootPath = normalizeNasRelativePath(String(body.rootPath || ''), false);
    if (!rootPath) {
      res.status(400).json({ error: 'Choose a valid NAS folder path to share (e.g. drive/summer-bbq)' });
      return;
    }
    if (rootPath.split('/').includes('originals')) {
      res.status(403).json({ error: 'Protected client /originals folders cannot be shared via public event links.' });
      return;
    }
    const title = String(body.title || rootPath.split('/').pop() || 'Shared Event')
      .trim()
      .slice(0, 120);
    const description = String(body.description || '').trim().slice(0, 600);
    const allowUploads = body.allowUploads !== false ? 1 : 0;
    const maxFileMb = Math.min(95, Math.max(5, Math.round(Number(body.maxFileMb || 50))));
    const maxTotalMb = Math.min(20_480, Math.max(50, Math.round(Number(body.maxTotalMb || 2048))));
    const rawPin = String(body.pin || '').trim().slice(0, 32);
    const pinHash = rawPin ? hashSecret(rawPin) : null;
    const rawExpires = String(body.expiresAt || '').trim();
    const expiresAt = rawExpires && Number.isFinite(Date.parse(rawExpires)) ? new Date(rawExpires).toISOString() : null;

    const nasConfig = getCurrentNasConfig();
    if (nasConfig.configured && body.createFolder !== false) {
      await createNasFolder(nasConfig, rootPath).catch(() => {});
    } else if (!nasConfig.configured) {
      const localDir = safeMediaPath(rootPath);
      if (localDir) fs.mkdirSync(localDir, { recursive: true });
    }

    const id = randomHex(10);
    const token = randomHex(16);
    db.prepare(
      `INSERT INTO nas_shares (id, token, title, description, root_path, allow_uploads, max_file_mb, max_total_mb, total_uploaded_bytes, access_pin_hash, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, datetime('now'), datetime('now'))`
    ).run(id, token, title, description, rootPath, allowUploads, maxFileMb, maxTotalMb, pinHash, expiresAt);

    const created = db.prepare('SELECT * FROM nas_shares WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    res.status(201).json({ share: created ? formatShareRow(created) : null });
  });

  app.patch('/api/admin/nas/shares/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const current = db.prepare('SELECT * FROM nas_shares WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!current) {
      res.status(404).json({ error: 'Shared link not found' });
      return;
    }
    const body = req.body || {};
    const nextTitle =
      body.title !== undefined ? String(body.title).trim().slice(0, 120) || String(current.title) : String(current.title);
    const nextDescription =
      body.description !== undefined ? String(body.description).trim().slice(0, 600) : String(current.description || '');
    const nextAllowUploads =
      body.allowUploads !== undefined ? (body.allowUploads ? 1 : 0) : Number(current.allow_uploads || 0);
    const nextMaxFileMb =
      body.maxFileMb !== undefined
        ? Math.min(95, Math.max(5, Math.round(Number(body.maxFileMb) || 50)))
        : Number(current.max_file_mb || 50);
    const nextMaxTotalMb =
      body.maxTotalMb !== undefined
        ? Math.min(20_480, Math.max(50, Math.round(Number(body.maxTotalMb) || 2048)))
        : Number(current.max_total_mb || 2048);
    const nextToken = body.regenerateToken ? randomHex(16) : String(current.token);
    const nextTotalBytes = body.resetQuota ? 0 : Number(current.total_uploaded_bytes || 0);

    let nextPinHash: string | null = current.access_pin_hash ? String(current.access_pin_hash) : null;
    if (body.clearPin === true) {
      nextPinHash = null;
    } else if (typeof body.pin === 'string' && body.pin.trim().length > 0) {
      nextPinHash = hashSecret(body.pin.trim().slice(0, 32));
    }

    let nextExpiresAt: string | null = current.expires_at ? String(current.expires_at) : null;
    if (body.expiresAt !== undefined) {
      const rawExp = String(body.expiresAt || '').trim();
      nextExpiresAt = rawExp && Number.isFinite(Date.parse(rawExp)) ? new Date(rawExp).toISOString() : null;
    }

    db.prepare(
      `UPDATE nas_shares
       SET token = ?, title = ?, description = ?, allow_uploads = ?, max_file_mb = ?, max_total_mb = ?,
           total_uploaded_bytes = ?, access_pin_hash = ?, expires_at = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      nextToken,
      nextTitle,
      nextDescription,
      nextAllowUploads,
      nextMaxFileMb,
      nextMaxTotalMb,
      nextTotalBytes,
      nextPinHash,
      nextExpiresAt,
      id
    );

    const updated = db.prepare('SELECT * FROM nas_shares WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    res.json({ share: updated ? formatShareRow(updated) : null });
  });

  app.delete('/api/admin/nas/shares/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const existing = db.prepare('SELECT id FROM nas_shares WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Shared link not found' });
      return;
    }
    db.prepare('DELETE FROM nas_shares WHERE id = ?').run(id);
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
