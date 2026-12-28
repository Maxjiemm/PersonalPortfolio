/**
 * Cloudflare Workers / Pages Functions API for max_with_a_camera
 * Catch-all route: /functions/api/[[route]].ts
 *
 * Uses native Web Crypto API & Fetch (zero Node-only dependencies):
 * - D1 SQLite with parameterized prepared statements for metadata & storage tracking
 * - Self-hosted Buffalo NAS Gateway API adapter (with NAS_API_KEY strictly server-side)
 * - HTTP-only signed HMAC-SHA256 JWT cookies + PBKDF2 password/PIN hashing
 */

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
  isPreviewableImageName,
  listNasFolder,
  moveDirectoryOnNas,
  moveFileOnNas,
  normalizeNasRelativePath,
  probeNasAndTermuxTelemetry,
  resolvePathWithinRoot,
  sanitizeNasFilename,
  sanitizeNasFolderSegment,
  uploadChunkToNas,
  uploadFileToNas,
  validateNasUploadFolder,
} from '../../lib/nasGateway';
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
} from '../../lib/security';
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
} from '../../lib/nasAlerts';
import {
  getCountryName,
  normalizeCountryCode,
  normalizeVisitedRoute,
  sanitizeErrorPath,
} from '../../lib/analytics';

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

export interface Env {
  DB: D1Database;
  ADMIN_PASSWORD?: string;
  JWT_SECRET?: string;
  NAS_GATEWAY_URL?: string;
  NAS_PROJECT_NAME?: string;
  NAS_API_KEY?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  BOOKING_NOTIFY_EMAIL?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
  params: { route?: string[] };
  waitUntil?: (promise: Promise<unknown>) => void;
}

const ADMIN_COOKIE_NAME = 'mwac_admin_session';
const DEFAULT_BOOKING_NOTIFY_EMAIL = 'maxim.klinkhamer@gmail.com';
const DEFAULT_RESEND_FROM = 'max_with_a_camera <onboarding@resend.dev>';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_BOOKING_STATUSES = new Set(['new', 'replied', 'booked', 'archived']);
const IMAGE_KEY_RE = /\.(jpe?g|png|webp|avif|gif)$/i;
const HEX_ID_RE = /^[a-f0-9]{16,32}$/i;
const encoder = new TextEncoder();

let storageColumnsEnsured = false;
let nasSharesTableEnsured = false;
let securityAndAlertTablesEnsured = false;
let siteAnalyticsTablesEnsured = false;

async function ensureSiteAnalyticsTables(db: D1Database): Promise<void> {
  if (siteAnalyticsTablesEnsured) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS site_visits (
          id TEXT PRIMARY KEY,
          path TEXT NOT NULL,
          section TEXT NOT NULL DEFAULT '',
          country TEXT NOT NULL DEFAULT 'UNKNOWN',
          session_id TEXT NOT NULL DEFAULT '',
          visited_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      )
      .run();
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS site_errors (
          id TEXT PRIMARY KEY,
          path TEXT NOT NULL,
          status_code INTEGER NOT NULL DEFAULT 500,
          error_kind TEXT NOT NULL DEFAULT 'server_error',
          country TEXT NOT NULL DEFAULT 'UNKNOWN',
          occurred_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      )
      .run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_site_visits_time ON site_visits(visited_at)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_site_visits_path ON site_visits(path, visited_at)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_site_visits_country ON site_visits(country, visited_at)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_site_errors_time ON site_errors(occurred_at)').run();
    siteAnalyticsTablesEnsured = true;
  } catch {
    // Ignore if already created
  }
}

function getRequestCountry(request: Request): string {
  const cfCountry = (request as Request & { cf?: { country?: string } }).cf?.country;
  return normalizeCountryCode(cfCountry || request.headers.get('cf-ipcountry'), false);
}

async function recordWorkerSiteError(
  db: D1Database,
  rawPath: string,
  statusCode: number,
  country: string
): Promise<void> {
  try {
    await ensureSiteAnalyticsTables(db);
    const errorKind = statusCode >= 500 ? 'server_error' : 'not_found';
    await db
      .prepare(
        `INSERT INTO site_errors (id, path, status_code, error_kind, country, occurred_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`
      )
      .bind(randomHex(10), sanitizeErrorPath(rawPath), statusCode, errorKind, country)
      .run();
  } catch {
    // Never disrupt API responses for analytics logging
  }
}

async function ensurePhotoStorageColumns(db: D1Database): Promise<void> {
  if (storageColumnsEnsured) return;
  try {
    const { results } = await db.prepare('PRAGMA table_info(photos)').all<{ name: string }>();
    const names = new Set(results.map((r) => String(r.name)));
    if (!names.has('original_bytes')) {
      await db.prepare('ALTER TABLE photos ADD COLUMN original_bytes INTEGER NOT NULL DEFAULT 0').run();
      await db.prepare('UPDATE photos SET original_bytes = original_size_bytes WHERE original_bytes = 0 AND original_size_bytes > 0').run();
    }
    if (!names.has('preview_bytes')) {
      await db.prepare('ALTER TABLE photos ADD COLUMN preview_bytes INTEGER NOT NULL DEFAULT 0').run();
      await db.prepare('UPDATE photos SET preview_bytes = preview_size_bytes WHERE preview_bytes = 0 AND preview_size_bytes > 0').run();
    }
    storageColumnsEnsured = true;
  } catch {
    // Allow requests to continue using original_size_bytes / preview_size_bytes if PRAGMA/ALTER is restricted
  }
}

async function ensureNasSharesTable(db: D1Database): Promise<void> {
  if (nasSharesTableEnsured) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS nas_shares (
          id TEXT PRIMARY KEY,
          token TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          root_path TEXT NOT NULL,
          allow_uploads INTEGER NOT NULL DEFAULT 1,
          max_file_mb INTEGER NOT NULL DEFAULT 50,
          max_total_mb INTEGER NOT NULL DEFAULT 2048,
          total_uploaded_bytes INTEGER NOT NULL DEFAULT 0,
          access_pin_hash TEXT,
          expires_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      )
      .run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_nas_shares_token ON nas_shares(token)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_nas_shares_root ON nas_shares(root_path)').run();
    nasSharesTableEnsured = true;
  } catch {
    // Table may already exist in D1
  }
}

async function ensureSecurityAndAlertTables(db: D1Database): Promise<void> {
  if (securityAndAlertTablesEnsured) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS rate_limits (
          bucket_key TEXT PRIMARY KEY,
          hits INTEGER NOT NULL DEFAULT 1,
          window_start INTEGER NOT NULL
        )`
      )
      .run();
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS nas_alert_log (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL,
          severity TEXT NOT NULL,
          title TEXT NOT NULL,
          message TEXT NOT NULL,
          email_status TEXT NOT NULL DEFAULT 'not_configured',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      )
      .run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_nas_alert_log_code_time ON nas_alert_log(code, created_at DESC)').run();
    securityAndAlertTablesEnsured = true;
  } catch {
    // Ignore if already created
  }
}

function getClientIp(request: Request): string {
  return extractClientIpFromHeaders((name) => request.headers.get(name));
}

async function checkRateLimit(
  db: D1Database,
  bucketKey: string,
  maxHits: number,
  windowSeconds: number
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  await ensureSecurityAndAlertTables(db);
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const existing = await db
      .prepare('SELECT hits, window_start FROM rate_limits WHERE bucket_key = ?')
      .bind(bucketKey)
      .first<{ hits: number; window_start: number }>();

    if (!existing || nowSec - Number(existing.window_start) >= windowSeconds) {
      await db
        .prepare(
          `INSERT INTO rate_limits (bucket_key, hits, window_start) VALUES (?, 1, ?)
           ON CONFLICT(bucket_key) DO UPDATE SET hits = 1, window_start = excluded.window_start`
        )
        .bind(bucketKey, nowSec)
        .run();
      return { allowed: true, retryAfterSeconds: 0 };
    }

    const nextHits = Number(existing.hits) + 1;
    if (nextHits > maxHits) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, windowSeconds - (nowSec - Number(existing.window_start))),
      };
    }

    await db.prepare('UPDATE rate_limits SET hits = ? WHERE bucket_key = ?').bind(nextHits, bucketKey).run();
    return { allowed: true, retryAfterSeconds: 0 };
  } catch {
    // Fail open only if D1 rate_limits table cannot be queried
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

async function clearRateLimit(db: D1Database, bucketKey: string): Promise<void> {
  try {
    await db.prepare('DELETE FROM rate_limits WHERE bucket_key = ?').bind(bucketKey).run();
  } catch {
    // ignore
  }
}

async function loadNasAlertConfig(env: Env): Promise<NasAlertConfig> {
  const fallbackEmail = env.BOOKING_NOTIFY_EMAIL?.trim() || DEFAULT_BOOKING_NOTIFY_EMAIL;
  try {
    const row = await env.DB.prepare("SELECT value FROM admin_settings WHERE key = 'nas_alert_config'")
      .first<{ value: string }>();
    if (row?.value) {
      return sanitizeNasAlertConfig(JSON.parse(row.value) as Record<string, unknown>, fallbackEmail);
    }
  } catch {
    // ignore
  }
  return getDefaultNasAlertConfig(fallbackEmail);
}

async function saveNasAlertConfig(db: D1Database, config: NasAlertConfig): Promise<void> {
  await db
    .prepare(
      `INSERT INTO admin_settings (key, value, updated_at) VALUES ('nas_alert_config', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
    .bind(JSON.stringify(config))
    .run();
}

async function fetchRecentAlertLogs(db: D1Database, limit = 15): Promise<NasAlertLogItem[]> {
  await ensureSecurityAndAlertTables(db);
  try {
    const { results } = await db
      .prepare('SELECT id, code, severity, title, message, email_status, created_at FROM nas_alert_log ORDER BY created_at DESC LIMIT ?')
      .bind(limit)
      .all<Record<string, unknown>>();
    return results.map((r) => ({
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
  } catch {
    return [];
  }
}

async function sendNasAlertEmail(
  env: Env,
  recipientEmail: string,
  payload: { subject: string; text: string; html: string }
): Promise<'sent' | 'not_configured' | 'failed'> {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return 'not_configured';
  const fromEmail = env.RESEND_FROM_EMAIL?.trim() || DEFAULT_RESEND_FROM;
  const safeTo = recipientEmail.replace(/[\r\n]+/g, '').trim();
  if (!safeTo || !EMAIL_REGEX.test(safeTo)) return 'failed';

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

async function loadBatteryDrainState(db: D1Database): Promise<BatteryDrainState | null> {
  try {
    const row = await db
      .prepare("SELECT value FROM admin_settings WHERE key = 'nas_battery_drain_state'")
      .first<{ value: string }>();
    if (row?.value) {
      return sanitizeBatteryDrainState(JSON.parse(row.value));
    }
  } catch {
    // ignore
  }
  return null;
}

async function saveBatteryDrainState(db: D1Database, state: BatteryDrainState): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO admin_settings (key, value, updated_at) VALUES ('nas_battery_drain_state', ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      )
      .bind(JSON.stringify(state))
      .run();
  } catch {
    // ignore
  }
}

async function evaluateAndDispatchNasAlerts(
  env: Env,
  health: Awaited<ReturnType<typeof probeNasAndTermuxTelemetry>>['health'],
  termux: Awaited<ReturnType<typeof probeNasAndTermuxTelemetry>>['termux'],
  gatewayUrl: string
): Promise<{
  batteryEstimate: BatteryEstimate | null;
  batteryDischargeHistory: BatteryDischargeHistoryPoint[];
  alerts: NasActiveAlert[];
  alertConfig: NasAlertConfig;
  emailConfigured: boolean;
  recentAlerts: NasAlertLogItem[];
  emailedCount: number;
}> {
  await ensureSecurityAndAlertTables(env.DB);
  const [alertConfig, prevDrainState] = await Promise.all([
    loadNasAlertConfig(env),
    loadBatteryDrainState(env.DB),
  ]);
  const { nextState, estimate: batteryEstimate, stateChanged } = updateBatteryDrainStateAndEstimate(
    prevDrainState,
    termux
  );
  if (stateChanged && nextState) {
    await saveBatteryDrainState(env.DB, nextState);
  }

  const alerts = evaluateNasAlerts(health, termux, alertConfig, 'nas', batteryEstimate);
  const emailConfigured = Boolean(env.RESEND_API_KEY?.trim());
  let emailedCount = 0;

  const emailCandidates = alertConfig.enabled ? alerts.filter((a) => a.shouldEmail) : [];
  if (emailCandidates.length > 0) {
    const cooldownModifier = `-${Math.max(5, alertConfig.cooldownMinutes)} minutes`;
    const dueAlerts: NasActiveAlert[] = [];
    for (const alert of emailCandidates) {
      const recent = await env.DB.prepare(
        `SELECT id FROM nas_alert_log
         WHERE code = ? AND email_status IN ('sent', 'not_configured')
           AND created_at >= datetime('now', ?)
         LIMIT 1`
      )
        .bind(alert.code, cooldownModifier)
        .first();
      if (!recent) dueAlerts.push(alert);
    }

    if (dueAlerts.length > 0) {
      const emailPayload = buildNasAlertEmail({ alerts: dueAlerts, health, termux, gatewayUrl, batteryEstimate });
      const status = await sendNasAlertEmail(env, alertConfig.recipientEmail, emailPayload);
      if (status === 'sent') emailedCount = dueAlerts.length;
      for (const alert of dueAlerts) {
        await env.DB.prepare(
          `INSERT INTO nas_alert_log (id, code, severity, title, message, email_status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
        )
          .bind(randomHex(10), alert.code, alert.severity, alert.title, alert.message, status)
          .run()
          .catch(() => {});
      }
    }
  }

  return {
    batteryEstimate,
    batteryDischargeHistory: nextState?.history ?? prevDrainState?.history ?? [],
    alerts,
    alertConfig,
    emailConfigured,
    recentAlerts: await fetchRecentAlertLogs(env.DB, 15),
    emailedCount,
  };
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
      ...API_SECURITY_HEADERS,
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
  return sanitizeNasFilename(raw);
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

function getPreviewUrl(env: Env, key: string): string {
  return buildNasPublicUrl(getNasConfig(env), key);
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

async function computeStorageBreakdown(db: D1Database): Promise<{
  totalBytes: number;
  originalsBytes: number;
  previewsBytes: number;
  portfolioBytes: number;
  galleryCount: number;
  photoCount: number;
  portfolioCount: number;
}> {
  await ensurePhotoStorageColumns(db);

  const photoAgg = await db
    .prepare(
      `SELECT
         COUNT(*) AS photo_count,
         COALESCE(SUM(CASE WHEN original_bytes > 0 THEN original_bytes ELSE original_size_bytes END), 0) AS originals_bytes,
         COALESCE(SUM(CASE WHEN preview_bytes > 0 THEN preview_bytes ELSE preview_size_bytes END), 0) AS previews_bytes
       FROM photos`
    )
    .first<{ photo_count: number; originals_bytes: number; previews_bytes: number }>();

  const portfolioAgg = await db
    .prepare('SELECT COUNT(*) AS portfolio_count, COALESCE(SUM(size_bytes), 0) AS portfolio_bytes FROM portfolio_items')
    .first<{ portfolio_count: number; portfolio_bytes: number }>();

  const galleryAgg = await db
    .prepare('SELECT COUNT(*) AS gallery_count FROM galleries')
    .first<{ gallery_count: number }>();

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

async function deleteGalleryWithNasCleanup(
  env: Env,
  galleryId: string,
  chunked: boolean
): Promise<{ ok: true; deleted: boolean; remainingPhotos: number; removedInChunk: number }> {
  const nasConfig = getNasConfig(env);
  const chunkLimit = chunked ? 12 : 10_000;

  const { results: photoBatch } = await env.DB.prepare(
    'SELECT id, preview_key, original_key, is_seeded FROM photos WHERE gallery_id = ? LIMIT ?'
  )
    .bind(galleryId, chunkLimit)
    .all<{ id: string; preview_key: string; original_key: string; is_seeded: number }>();

  const keysToDelete: string[] = [];
  for (const p of photoBatch) {
    if (!p.is_seeded) {
      if (p.preview_key && !p.preview_key.startsWith('/')) keysToDelete.push(p.preview_key);
      if (p.original_key && !p.original_key.startsWith('/')) keysToDelete.push(p.original_key);
    }
  }

  if (keysToDelete.length > 0 && nasConfig.configured) {
    await deleteNasFilesInBatches(nasConfig, keysToDelete, 3);
  }

  if (chunked && photoBatch.length > 0) {
    const deleteStmts = photoBatch.map((p) => env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(p.id));
    await env.DB.batch(deleteStmts);

    const remainingRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM photos WHERE gallery_id = ?')
      .bind(galleryId)
      .first<{ cnt: number }>();
    const remainingPhotos = Number(remainingRow?.cnt || 0);

    if (remainingPhotos > 0) {
      return { ok: true, deleted: false, remainingPhotos, removedInChunk: photoBatch.length };
    }
  }

  await env.DB.prepare('DELETE FROM galleries WHERE id = ?').bind(galleryId).run();
  return { ok: true, deleted: true, remainingPhotos: 0, removedInChunk: photoBatch.length };
}

// ---------------------------------------------------------------------------
// Main Pages Function / Worker Entrypoint
// ---------------------------------------------------------------------------

const handleApiRequest = async (context: PagesContext): Promise<Response> => {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/^\/api/, '') || '/';
  const method = request.method.toUpperCase();
  const nasConfig = getNasConfig(env);

  try {
    // -----------------------------------------------------------------------
    // Public Anonymous Site Visit Tracker (excludes /admin)
    // -----------------------------------------------------------------------
    if (method === 'POST' && pathname === '/analytics/visit') {
      const rl = await checkRateLimit(env.DB, `visit:${getClientIp(request)}`, 120, 60);
      if (!rl.allowed) {
        return json({ ok: false }, 429);
      }
      await ensureSiteAnalyticsTables(env.DB);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const route = normalizeVisitedRoute(String(body.path || ''));
      if (!route) {
        return json({ ok: true, ignored: true });
      }
      const sessionId = String(body.sessionId || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64);
      const country = getRequestCountry(request);

      if (sessionId) {
        const dup = await env.DB.prepare(
          `SELECT id FROM site_visits
           WHERE session_id = ? AND path = ? AND visited_at >= datetime('now', '-3 seconds')
           LIMIT 1`
        )
          .bind(sessionId, route.path)
          .first();
        if (dup) {
          return json({ ok: true, deduped: true });
        }
      }

      await env.DB.prepare(
        `INSERT INTO site_visits (id, path, section, country, session_id, visited_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`
      )
        .bind(randomHex(10), route.path, route.section, country, sessionId)
        .run();

      return json({ ok: true });
    }

    // -----------------------------------------------------------------------
    // Public NAS Gateway Health Probe (omits internal root item counts)
    // -----------------------------------------------------------------------
    if (method === 'GET' && pathname === '/nas/health') {
      const health = await checkNasHealth(nasConfig, 4000);
      return json({
        online: health.online,
        nasConnected: health.nasConnected,
        status: health.status,
        latencyMs: health.latencyMs,
        mode: 'nas',
      });
    }

    // -----------------------------------------------------------------------
    // Optional 24/7 Termux Watchdog Alert Trigger (authenticated via NAS_API_KEY)
    // -----------------------------------------------------------------------
    if (method === 'POST' && pathname === '/nas/watchdog') {
      if (!nasConfig.configured) {
        return json({ error: 'NAS_API_KEY is not configured.' }, 503);
      }
      const auth = request.headers.get('Authorization') || '';
      const m = auth.match(/^Bearer\s+(.+)$/i);
      const bearer = m ? m[1].trim() : '';
      if (!bearer || !constantTimeEqual(bearer, nasConfig.apiKey)) {
        return json({ error: 'Unauthorized' }, 401);
      }
      const rl = await checkRateLimit(env.DB, `watchdog:${getClientIp(request)}`, 30, 600);
      if (!rl.allowed) {
        return json({ error: 'Too many watchdog checks' }, 429, { 'Retry-After': String(rl.retryAfterSeconds) });
      }
      const { health, termux } = await probeNasAndTermuxTelemetry(nasConfig);
      const alertState = await evaluateAndDispatchNasAlerts(env, health, termux, nasConfig.gatewayUrl);
      return json({
        ok: true,
        online: health.online && health.nasConnected,
        activeAlertCount: alertState.alerts.length,
        emailedCount: alertState.emailedCount,
        checkedAt: new Date().toISOString(),
      });
    }

    // -----------------------------------------------------------------------
    // Protected Upload Proxy (POST /api/upload)
    // Keeps NAS_API_KEY strictly on the server while forwarding multipart/form-data
    // -----------------------------------------------------------------------
    if (method === 'POST' && pathname === '/upload') {
      if (!verifyCsrfHeader(request)) return json({ error: 'Invalid request origin' }, 403);
      if (!(await isAdminAuthenticated(request, env))) {
        return json({ error: 'Unauthorized' }, 401);
      }

      if (!nasConfig.configured) {
        return json(
          { error: 'NAS_API_KEY secret is not configured in Cloudflare Workers environment variables.' },
          503
        );
      }

      const formData = await request.formData().catch(() => null);
      if (!formData) return json({ error: 'Expected multipart/form-data body' }, 400);

      const file = formData.get('file');
      const rawFolder = String(formData.get('folder') || '').trim();
      const rawFilename = String(formData.get('filename') || '').trim();

      if (!(file instanceof Blob) || file.size === 0) {
        return json({ error: 'Missing or empty file field' }, 400);
      }
      if (file.size > MAX_STUDIO_UPLOAD_BYTES) {
        return json({ error: 'File exceeds the 95 MB upload ceiling.' }, 413);
      }

      const safeFolder = validateNasUploadFolder(rawFolder);
      if (!safeFolder) {
        return json({ error: 'Invalid upload folder. Allowed: portfolio, <slug>/previews, <slug>/originals' }, 400);
      }

      const fallbackName = file instanceof File && file.name ? file.name : 'photo.jpg';
      const safeFilename = sanitizeNasFilename(rawFilename || fallbackName);
      const magicCheck = await verifyMediaMagicBytes(file, safeFilename, 'image-only');
      if (!magicCheck.ok) {
        return json({ error: magicCheck.reason || 'Invalid image file signature' }, 400);
      }

      try {
        const uploaded = await uploadFileToNas(nasConfig, {
          file,
          folder: safeFolder,
          filename: safeFilename,
        });
        return json({
          success: true,
          filename: uploaded.filename,
          key: uploaded.relativePath,
          publicUrl: uploaded.publicUrl,
          sizeBytes: uploaded.sizeBytes,
          storage: 'nas',
        });
      } catch (err) {
        const e = err as Error & { status?: number; nasOffline?: boolean };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json(
            {
              error: 'Gallery Temporarily Offline — Buffalo NAS Gateway could not be reached.',
              nasOffline: true,
            },
            503
          );
        }
        return json({ error: e.message || 'NAS upload failed' }, 502);
      }
    }

    // -----------------------------------------------------------------------
    // Protected Delete Proxy Aliases (DELETE /api/photos/:photoId & DELETE /api/galleries/:slug)
    // -----------------------------------------------------------------------
    const directPhotoDeleteMatch = pathname.match(/^\/photos\/([a-zA-Z0-9_-]+)$/);
    if (method === 'DELETE' && directPhotoDeleteMatch) {
      if (!verifyCsrfHeader(request)) return json({ error: 'Invalid request origin' }, 403);
      if (!(await isAdminAuthenticated(request, env))) return json({ error: 'Unauthorized' }, 401);

      const photoId = directPhotoDeleteMatch[1];
      const photo = await env.DB.prepare('SELECT preview_key, original_key, is_seeded FROM photos WHERE id = ?')
        .bind(photoId)
        .first<{ preview_key: string; original_key: string; is_seeded: number }>();
      if (!photo) return json({ error: 'Photo not found' }, 404);

      if (!photo.is_seeded && nasConfig.configured) {
        const keys = [photo.preview_key, photo.original_key].filter((k) => k && !k.startsWith('/'));
        if (keys.length > 0) await deleteNasFilesInBatches(nasConfig, keys, 2);
      }
      await env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(photoId).run();
      return json({ ok: true });
    }

    const directGalleryDeleteMatch = pathname.match(/^\/galleries\/([a-z0-9-]+)$/);
    if (method === 'DELETE' && directGalleryDeleteMatch) {
      if (!verifyCsrfHeader(request)) return json({ error: 'Invalid request origin' }, 403);
      if (!(await isAdminAuthenticated(request, env))) return json({ error: 'Unauthorized' }, 401);

      const slug = directGalleryDeleteMatch[1];
      const gallery = await env.DB.prepare('SELECT id FROM galleries WHERE slug = ?')
        .bind(slug)
        .first<{ id: string }>();
      if (!gallery) return json({ error: 'Gallery not found' }, 404);

      const chunked = url.searchParams.get('chunk') === '1';
      const result = await deleteGalleryWithNasCleanup(env, gallery.id, chunked);
      return json(result);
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
      const bucket = `gpin:${getClientIp(request)}:${slug}`;
      const rl = await checkRateLimit(env.DB, bucket, 8, 900);
      if (!rl.allowed) {
        return json(
          { error: 'Too many PIN attempts. Please wait a few minutes before trying again.' },
          429,
          { 'Retry-After': String(rl.retryAfterSeconds) }
        );
      }
      const body = (await request.json().catch(() => ({}))) as { pin?: string };
      const pin = String(body.pin || '').trim();
      const gallery = await env.DB.prepare('SELECT id, access_pin_hash FROM galleries WHERE slug = ?')
        .bind(slug)
        .first<{ id: string; access_pin_hash: string | null }>();
      if (!gallery) return json({ error: 'Gallery not found' }, 404);
      if (!gallery.access_pin_hash) return json({ verified: true });

      const ok = await verifySecret(pin, gallery.access_pin_hash);
      if (!ok) return json({ error: 'Incorrect access PIN' }, 401);

      await clearRateLimit(env.DB, bucket);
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
    // Photo Reaction (Like / Dislike — Enforces parent gallery PIN when set)
    // -----------------------------------------------------------------------
    const reactionMatch = pathname.match(/^\/photos\/([a-zA-Z0-9_-]+)\/reaction$/);
    if (method === 'POST' && reactionMatch) {
      const photoId = reactionMatch[1];
      const body = (await request.json().catch(() => ({}))) as { sessionId?: string; reaction?: 'like' | 'dislike' | null };
      const sessionId = String(body.sessionId || '').trim().slice(0, 80);
      if (!sessionId) return json({ error: 'Missing sessionId' }, 400);

      const photoRow = await env.DB.prepare(
        `SELECT p.id, p.gallery_id, g.access_pin_hash
         FROM photos p INNER JOIN galleries g ON g.id = p.gallery_id
         WHERE p.id = ?`
      )
        .bind(photoId)
        .first<{ id: string; gallery_id: string; access_pin_hash: string | null }>();
      if (!photoRow) return json({ error: 'Photo not found' }, 404);

      if (photoRow.access_pin_hash) {
        let unlocked = await isAdminAuthenticated(request, env);
        const pinTok = (request.headers.get('X-Gallery-Pin-Token') || '').trim();
        if (!unlocked && pinTok) {
          const decoded = await verifyJwt(pinTok, env);
          if (decoded && decoded.role === 'gallery_pin' && decoded.galleryId === photoRow.gallery_id) {
            unlocked = true;
          }
        }
        if (!unlocked) return json({ error: 'Gallery access PIN required' }, 401);
      }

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
    // Named Photo Comments (Rate-Limited + Enforces parent gallery PIN when set)
    // -----------------------------------------------------------------------
    const commentMatch = pathname.match(/^\/photos\/([a-zA-Z0-9_-]+)\/comments$/);
    if (method === 'POST' && commentMatch) {
      const rl = await checkRateLimit(env.DB, `comment:${getClientIp(request)}`, 20, 900);
      if (!rl.allowed) {
        return json({ error: 'Too many comments submitted. Please wait a moment.' }, 429, {
          'Retry-After': String(rl.retryAfterSeconds),
        });
      }
      const photoId = commentMatch[1];
      const body = (await request.json().catch(() => ({}))) as { authorName?: string; body?: string };
      const authorName = String(body.authorName || '').trim().slice(0, 80);
      const commentBody = String(body.body || '').trim().slice(0, 1200);
      if (!authorName || !commentBody) {
        return json({ error: 'Name and comment text are required' }, 400);
      }

      const photoRow = await env.DB.prepare(
        `SELECT p.id, p.gallery_id, g.access_pin_hash
         FROM photos p INNER JOIN galleries g ON g.id = p.gallery_id
         WHERE p.id = ?`
      )
        .bind(photoId)
        .first<{ id: string; gallery_id: string; access_pin_hash: string | null }>();
      if (!photoRow) return json({ error: 'Photo not found' }, 404);

      if (photoRow.access_pin_hash) {
        let unlocked = await isAdminAuthenticated(request, env);
        const pinTok = (request.headers.get('X-Gallery-Pin-Token') || '').trim();
        if (!unlocked && pinTok) {
          const decoded = await verifyJwt(pinTok, env);
          if (decoded && decoded.role === 'gallery_pin' && decoded.galleryId === photoRow.gallery_id) {
            unlocked = true;
          }
        }
        if (!unlocked) return json({ error: 'Gallery access PIN required' }, 401);
      }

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
    // Stage 2: Clean Original Download Proxy
    // GET /api/deliver/:deliveryToken/photo/:photoId
    // -----------------------------------------------------------------------
    const deliverPhotoMatch = pathname.match(/^\/deliver\/([a-zA-Z0-9_-]+)\/photo\/([a-zA-Z0-9_-]+)$/);
    if (method === 'GET' && deliverPhotoMatch) {
      const token = deliverPhotoMatch[1];
      const photoId = deliverPhotoMatch[2];
      const inlineView = url.searchParams.get('view') === '1';

      const g = await env.DB.prepare('SELECT id, slug, delivery_scope FROM galleries WHERE delivery_token = ?')
        .bind(token)
        .first<{ id: string; slug: string; delivery_scope: string }>();
      if (!g) return json({ error: 'Delivery link is invalid or has been revoked' }, 404);

      const photo = await env.DB.prepare(
        'SELECT id, original_filename, original_key, is_seeded FROM photos WHERE id = ? AND gallery_id = ?'
      )
        .bind(photoId, g.id)
        .first<{ id: string; original_filename: string; original_key: string; is_seeded: number }>();
      if (!photo) return json({ error: 'Photograph not found in this delivery' }, 404);

      const scope = String(g.delivery_scope || 'liked');
      if (scope === 'liked') {
        const likedRow = await env.DB.prepare(
          "SELECT id FROM photo_reactions WHERE photo_id = ? AND reaction = 'like' LIMIT 1"
        )
          .bind(photo.id)
          .first();
        if (!likedRow) {
          return json({ error: 'This photograph is not included in the Liked Photos delivery set' }, 403);
        }
      }

      const safeFilename = sanitizeFilename(photo.original_filename || 'photo.jpg');
      const rawKey = String(photo.original_key || '');

      // Seeded demo image fallback
      if (rawKey.startsWith('/')) {
        return Response.redirect(new URL(rawKey, url.origin).toString(), 302);
      }

      const normalizedKey = normalizeNasRelativePath(rawKey);
      if (!normalizedKey) {
        return json({ error: 'Invalid original file path' }, 400);
      }

      if (!nasConfig.configured) {
        return json(
          { error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true },
          503
        );
      }

      try {
        const upstream = await fetchOriginalFromNas(nasConfig, normalizedKey);
        if (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) {
          return json(
            { error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true },
            503
          );
        }
        if (!upstream.ok || !upstream.body) {
          return json(
            { error: upstream.status === 404 ? 'Original file not found on NAS' : 'Unable to stream original file' },
            upstream.status === 404 ? 404 : 502
          );
        }

        const safeStream = resolveSafeStreamHeaders({
          upstreamContentType: upstream.headers.get('content-type'),
          filename: safeFilename,
          fallbackMime: guessMediaMime(safeFilename),
          forceDownload: !inlineView,
        });
        const headers = new Headers();
        headers.set('Content-Type', safeStream.contentType);
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Cross-Origin-Resource-Policy', 'same-origin');
        headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox");
        const contentLength = upstream.headers.get('content-length');
        if (contentLength) headers.set('Content-Length', contentLength);
        headers.set('Content-Disposition', `${safeStream.disposition}; filename="${safeFilename}"`);
        headers.set('Cache-Control', 'private, max-age=300');

        return new Response(upstream.body, {
          status: 200,
          headers,
        });
      } catch {
        return json(
          { error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true },
          503
        );
      }
    }

    // -----------------------------------------------------------------------
    // Stage 2: Clean Unwatermarked Delivery Manifest (/api/deliver/:deliveryToken)
    // -----------------------------------------------------------------------
    const deliverMatch = pathname.match(/^\/deliver\/([a-zA-Z0-9_-]+)$/);
    if (method === 'GET' && deliverMatch) {
      await ensurePhotoStorageColumns(env.DB);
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

      const { results: photoRows } = await env.DB.prepare(photoQuery).bind(g.id).all<Record<string, unknown>>();

      const encodedToken = encodeURIComponent(token);
      const photos = photoRows.map((p) => {
        const origKey = String(p.original_key || '');
        const pid = String(p.id);
        const originalUrl = origKey.startsWith('/')
          ? origKey
          : `/api/deliver/${encodedToken}/photo/${encodeURIComponent(pid)}`;
        const previewUrl = origKey.startsWith('/')
          ? origKey
          : `/api/deliver/${encodedToken}/photo/${encodeURIComponent(pid)}?view=1`;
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

    // Public Booking Inquiry Submission (Rate-Limited)
    if (method === 'POST' && pathname === '/bookings') {
      const rl = await checkRateLimit(env.DB, `booking:${getClientIp(request)}`, 4, 3600);
      if (!rl.allowed) {
        return json(
          { error: 'Too many booking inquiries submitted from your network. Please try again later.' },
          429,
          { 'Retry-After': String(rl.retryAfterSeconds) }
        );
      }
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
      const bucket = `admin_login:${getClientIp(request)}`;
      const rl = await checkRateLimit(env.DB, bucket, 6, 900);
      if (!rl.allowed) {
        return json(
          { error: 'Too many sign-in attempts. Please wait 15 minutes before trying again.' },
          429,
          { 'Retry-After': String(rl.retryAfterSeconds) }
        );
      }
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

      await clearRateLimit(env.DB, bucket);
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
    // Public Shared Event Portal (/api/share/:token/...)
    // Strictly root-confined to share.root_path; zero delete/overwrite rights.
    // -----------------------------------------------------------------------
    const sharePinVerifyMatch = pathname.match(/^\/share\/([a-zA-Z0-9_-]{8,96})\/verify-pin$/);
    if (method === 'POST' && sharePinVerifyMatch) {
      await ensureNasSharesTable(env.DB);
      const token = sharePinVerifyMatch[1];
      const bucket = `spin:${getClientIp(request)}:${token}`;
      const rl = await checkRateLimit(env.DB, bucket, 8, 900);
      if (!rl.allowed) {
        return json(
          { error: 'Too many PIN attempts. Please wait a few minutes before trying again.' },
          429,
          { 'Retry-After': String(rl.retryAfterSeconds) }
        );
      }
      const body = (await request.json().catch(() => ({}))) as { pin?: string };
      const pin = String(body.pin || '').trim();
      const share = await env.DB.prepare('SELECT id, access_pin_hash, expires_at FROM nas_shares WHERE token = ?')
        .bind(token)
        .first<Record<string, unknown>>();
      if (!share) return json({ error: 'Shared folder link not found or has been revoked' }, 404);
      if (isShareExpired(share.expires_at)) return json({ error: 'This shared event link has expired', expired: true }, 410);
      if (!share.access_pin_hash) return json({ verified: true });

      const ok = await verifySecret(pin, String(share.access_pin_hash));
      if (!ok) return json({ error: 'Incorrect event PIN' }, 401);
      await clearRateLimit(env.DB, bucket);
      const pinToken = await signJwt({ role: 'share_pin', shareId: String(share.id) }, env, 60 * 60 * 24);
      return json({ verified: true, pinToken });
    }

    const shareFileMatch = pathname.match(/^\/share\/([a-zA-Z0-9_-]{8,96})\/file$/);
    if (method === 'GET' && shareFileMatch) {
      await ensureNasSharesTable(env.DB);
      const token = shareFileMatch[1];
      const share = await env.DB.prepare('SELECT * FROM nas_shares WHERE token = ?')
        .bind(token)
        .first<Record<string, unknown>>();
      if (!share) return json({ error: 'Shared folder link not found or has been revoked' }, 404);
      if (isShareExpired(share.expires_at)) return json({ error: 'This shared event link has expired', expired: true }, 410);

      if (share.access_pin_hash) {
        let unlocked = await isAdminAuthenticated(request, env);
        const pinTok = (request.headers.get('X-Share-Pin-Token') || url.searchParams.get('pinToken') || '').trim();
        if (!unlocked && pinTok) {
          const decoded = await verifyJwt(pinTok, env);
          if (decoded && decoded.role === 'share_pin' && decoded.shareId === String(share.id)) {
            unlocked = true;
          }
        }
        if (!unlocked) return json({ error: 'Event PIN required' }, 401);
      }

      const rawSubPath = (url.searchParams.get('path') || '').trim();
      if (!rawSubPath || hasInternalPreviewSegment(rawSubPath)) return json({ error: 'Missing or invalid file path' }, 400);
      const fullPath = resolvePathWithinRoot(String(share.root_path), rawSubPath);
      if (!fullPath || fullPath === String(share.root_path) || hasInternalPreviewSegment(fullPath)) {
        return json({ error: 'Invalid file path' }, 400);
      }

      if (!nasConfig.configured) {
        return json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true }, 503);
      }

      const download = url.searchParams.get('download') === '1';
      const wantPreview = !download && url.searchParams.get('preview') === '1';
      const safeName = sanitizeNasFilename(fullPath.split('/').pop() || 'file');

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
          upstream = await fetchOriginalFromNas(nasConfig, fullPath, request.headers.get('Range'));
        }

        if (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) {
          return json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true }, 503);
        }
        if (!upstream.ok && upstream.status !== 206) {
          return json(
            { error: upstream.status === 404 ? 'File not found on NAS' : 'Unable to stream file' },
            upstream.status === 404 ? 404 : 502
          );
        }

        const safeStream = resolveSafeStreamHeaders({
          upstreamContentType: upstream.headers.get('content-type'),
          filename: servedName,
          fallbackMime: servedPreview ? 'image/webp' : guessMediaMime(safeName),
          forceDownload: download,
        });
        const headers = new Headers();
        headers.set('Content-Type', safeStream.contentType);
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Cross-Origin-Resource-Policy', 'same-origin');
        headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox");
        headers.set('Content-Disposition', `${safeStream.disposition}; filename="${servedName}"`);
        headers.set('Cache-Control', servedPreview ? 'private, max-age=86400' : 'private, max-age=300');
        if (servedPreview) headers.set('X-Preview-Served', '1');
        const contentLength = upstream.headers.get('content-length');
        if (contentLength) headers.set('Content-Length', contentLength);
        const contentRange = upstream.headers.get('content-range');
        if (contentRange) headers.set('Content-Range', contentRange);
        const acceptRanges = upstream.headers.get('accept-ranges');
        headers.set('Accept-Ranges', acceptRanges || 'bytes');

        return new Response(upstream.body, {
          status: upstream.status === 206 ? 206 : 200,
          headers,
        });
      } catch {
        return json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true }, 503);
      }
    }

    const shareFoldersMatch = pathname.match(/^\/share\/([a-zA-Z0-9_-]{8,96})\/folders$/);
    if (method === 'POST' && shareFoldersMatch) {
      await ensureNasSharesTable(env.DB);
      const token = shareFoldersMatch[1];
      const rl = await checkRateLimit(env.DB, `sfolder:${getClientIp(request)}:${token}`, 10, 3600);
      if (!rl.allowed) {
        return json({ error: 'Too many folders created. Please wait before creating another.' }, 429, {
          'Retry-After': String(rl.retryAfterSeconds),
        });
      }
      const share = await env.DB.prepare('SELECT * FROM nas_shares WHERE token = ?')
        .bind(token)
        .first<Record<string, unknown>>();
      if (!share) return json({ error: 'Shared folder link not found or has been revoked' }, 404);
      if (isShareExpired(share.expires_at)) return json({ error: 'This shared event link has expired', expired: true }, 410);
      if (!share.allow_uploads) return json({ error: 'Uploads are currently disabled for this event' }, 403);

      if (share.access_pin_hash) {
        let unlocked = await isAdminAuthenticated(request, env);
        const pinTok = (request.headers.get('X-Share-Pin-Token') || '').trim();
        if (!unlocked && pinTok) {
          const decoded = await verifyJwt(pinTok, env);
          if (decoded && decoded.role === 'share_pin' && decoded.shareId === String(share.id)) unlocked = true;
        }
        if (!unlocked) return json({ error: 'Event PIN required' }, 401);
      }

      if (!nasConfig.configured) {
        return json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true }, 503);
      }

      const body = (await request.json().catch(() => ({}))) as { name?: string };
      const safeName = sanitizeNasFolderSegment(String(body.name || ''));
      if (!safeName || safeName.length < 2) {
        return json({ error: 'Enter a folder name (at least 2 letters or numbers)' }, 400);
      }

      // Strictly 1 level deep inside share.root_path
      const targetFolder = resolvePathWithinRoot(String(share.root_path), safeName);
      if (!targetFolder) return json({ error: 'Invalid folder name' }, 400);

      const existingRoot = await listNasFolder(nasConfig, String(share.root_path)).catch(() => []);
      const existingDirs = existingRoot.filter((e) => e.isDirectory);
      if (existingDirs.length >= 50 && !existingDirs.some((d) => d.name === safeName)) {
        return json({ error: 'Maximum number of guest upload folders reached for this event.' }, 403);
      }

      try {
        await createNasFolder(nasConfig, targetFolder);
        return json({ subPath: safeName, name: safeName }, 201);
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true }, 503);
        }
        return json({ error: e.message || 'Unable to create upload folder' }, 502);
      }
    }

    const shareUploadMatch = pathname.match(/^\/share\/([a-zA-Z0-9_-]{8,96})\/upload$/);
    if (method === 'POST' && shareUploadMatch) {
      await ensureNasSharesTable(env.DB);
      const token = shareUploadMatch[1];
      const rl = await checkRateLimit(env.DB, `supload:${getClientIp(request)}:${token}`, 40, 900);
      if (!rl.allowed) {
        return json(
          { error: 'Upload rate limit reached. Please wait a few minutes and try again.' },
          429,
          { 'Retry-After': String(rl.retryAfterSeconds) }
        );
      }
      const share = await env.DB.prepare('SELECT * FROM nas_shares WHERE token = ?')
        .bind(token)
        .first<Record<string, unknown>>();
      if (!share) return json({ error: 'Shared folder link not found or has been revoked' }, 404);
      if (isShareExpired(share.expires_at)) return json({ error: 'This shared event link has expired', expired: true }, 410);
      if (!share.allow_uploads) return json({ error: 'Uploads are currently disabled for this event' }, 403);

      if (share.access_pin_hash) {
        let unlocked = await isAdminAuthenticated(request, env);
        const pinTok = (request.headers.get('X-Share-Pin-Token') || '').trim();
        if (!unlocked && pinTok) {
          const decoded = await verifyJwt(pinTok, env);
          if (decoded && decoded.role === 'share_pin' && decoded.shareId === String(share.id)) unlocked = true;
        }
        if (!unlocked) return json({ error: 'Event PIN required' }, 401);
      }

      if (!nasConfig.configured) {
        return json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true }, 503);
      }

      const formData = await request.formData().catch(() => null);
      if (!formData) return json({ error: 'Expected multipart/form-data body' }, 400);

      const file = formData.get('file');
      const previewField = formData.get('preview');
      const rawSubPath = String(formData.get('subPath') || '').trim();
      const rawFilename = String(formData.get('filename') || '').trim();

      if (!(file instanceof Blob) || file.size === 0) {
        return json({ error: 'Missing or empty file' }, 400);
      }

      const safeSubPath = normalizeNasRelativePath(rawSubPath, true);
      if (
        safeSubPath === null ||
        hasInternalPreviewSegment(safeSubPath) ||
        (safeSubPath && safeSubPath.split('/').length > 2)
      ) {
        return json({ error: 'Invalid upload destination folder' }, 400);
      }

      const targetFolder = resolvePathWithinRoot(String(share.root_path), safeSubPath);
      if (!targetFolder || hasInternalPreviewSegment(targetFolder)) {
        return json({ error: 'Invalid upload destination folder' }, 400);
      }

      const fallbackName = file instanceof File && file.name ? file.name : 'upload.jpg';
      const safeOrigName = sanitizeNasFilename(rawFilename || fallbackName);
      if (!isSafeShareUploadFile(file, safeOrigName)) {
        return json(
          { error: 'Only photos (JPG, PNG, WebP, GIF, HEIC) and videos (MP4, MOV, M4V, WebM) can be uploaded.' },
          400
        );
      }
      const magicCheck = await verifyMediaMagicBytes(file, safeOrigName, 'image-or-video');
      if (!magicCheck.ok) {
        return json({ error: magicCheck.reason || 'File failed security signature verification.' }, 400);
      }

      let validPreview: Blob | null = null;
      if (previewField instanceof Blob && previewField.size > 0 && isPreviewableImageName(safeOrigName)) {
        const previewCheck = await validateNasPreviewBlob(previewField);
        if (!previewCheck.ok) {
          return json({ error: previewCheck.reason || 'Invalid preview image' }, 400);
        }
        validPreview = previewField;
      }

      const maxFileMb = Math.min(95, Math.max(1, Number(share.max_file_mb || 50)));
      const maxFileBytes = maxFileMb * 1024 * 1024;
      if (file.size > maxFileBytes) {
        return json({ error: `File exceeds the ${maxFileMb} MB per-file upload limit.` }, 413);
      }

      const maxTotalMb = Math.max(50, Number(share.max_total_mb || 2048));
      const maxTotalBytes = maxTotalMb * 1024 * 1024;
      const currentUploadedBytes = Math.max(0, Number(share.total_uploaded_bytes || 0));
      const plannedBytes = file.size + (validPreview?.size || 0);
      if (currentUploadedBytes + plannedBytes > maxTotalBytes) {
        return json({ error: 'This event folder has reached its shared upload storage quota.' }, 413);
      }

      // Collision-proof filename so guests can never overwrite existing photos
      const uniqueFilename = sanitizeNasFilename(`${Date.now().toString(36)}-${randomHex(3)}-${safeOrigName}`);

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
        await env.DB.prepare(
          "UPDATE nas_shares SET total_uploaded_bytes = total_uploaded_bytes + ?, updated_at = datetime('now') WHERE id = ?"
        )
          .bind(totalAddedBytes, String(share.id))
          .run();

        const nextTotal = currentUploadedBytes + totalAddedBytes;
        return json(
          {
            success: true,
            filename: uploaded.filename,
            subPath: safeSubPath ? `${safeSubPath}/${uploaded.filename}` : uploaded.filename,
            sizeBytes: file.size,
            hasPreview,
            totalUploadedBytes: nextTotal,
            remainingBytes: Math.max(0, maxTotalBytes - nextTotal),
          },
          201
        );
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true }, 503);
        }
        return json({ error: e.message || 'Upload failed' }, 502);
      }
    }

    const shareGetMatch = pathname.match(/^\/share\/([a-zA-Z0-9_-]{8,96})$/);
    if (method === 'GET' && shareGetMatch) {
      await ensureNasSharesTable(env.DB);
      const token = shareGetMatch[1];
      const share = await env.DB.prepare('SELECT * FROM nas_shares WHERE token = ?')
        .bind(token)
        .first<Record<string, unknown>>();
      if (!share) return json({ error: 'Shared folder link not found or has been revoked' }, 404);
      if (isShareExpired(share.expires_at)) return json({ error: 'This shared event link has expired', expired: true }, 410);

      const formatted = formatShareRow(share);
      const pinTok = (request.headers.get('X-Share-Pin-Token') || '').trim();
      let unlocked = !formatted.hasPin;
      if (formatted.hasPin) {
        if (await isAdminAuthenticated(request, env)) {
          unlocked = true;
        } else if (pinTok) {
          const decoded = await verifyJwt(pinTok, env);
          if (decoded && decoded.role === 'share_pin' && decoded.shareId === formatted.id) {
            unlocked = true;
          }
        }
      }

      if (!unlocked) {
        return json({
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
      }

      const rawSubPath = (url.searchParams.get('path') || '').trim();
      const safeSubPath = normalizeNasRelativePath(rawSubPath, true);
      if (safeSubPath === null || hasInternalPreviewSegment(safeSubPath)) return json({ error: 'Invalid folder path' }, 400);

      const targetFolder = resolvePathWithinRoot(formatted.rootPath, safeSubPath);
      if (!targetFolder || hasInternalPreviewSegment(targetFolder)) return json({ error: 'Invalid folder path' }, 400);

      if (!nasConfig.configured) {
        return json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true }, 503);
      }

      try {
        const [rawEntries, rootEntries] = await Promise.all([
          listNasFolder(nasConfig, targetFolder),
          safeSubPath ? listNasFolder(nasConfig, formatted.rootPath) : Promise.resolve(null),
        ]);

        const hasImages = rawEntries.some((item) => !item.isDirectory && isPreviewableImageName(item.name));
        const previewEntries = hasImages
          ? await listNasFolder(nasConfig, `${targetFolder}/${NAS_PREVIEW_SUBDIR}`).catch(() => [])
          : [];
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

        return json({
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
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json({ error: 'Gallery Temporarily Offline — Please Check Back Shortly', nasOffline: true }, 503);
        }
        return json({ error: e.message || 'Unable to load shared folder' }, 502);
      }
    }

    // -----------------------------------------------------------------------
    // Admin NAS Drive File Streaming (GET /api/admin/nas/file)
    // Accepts either standard Admin session OR a scoped 1h `admin_media` JWT (`?mt=`)
    // so <img> / <video> previews work reliably even inside iframe previews.
    // -----------------------------------------------------------------------
    if (method === 'GET' && pathname === '/admin/nas/file') {
      let authorized = await isAdminAuthenticated(request, env);
      if (!authorized) {
        const mt = (url.searchParams.get('mt') || '').trim();
        if (mt) {
          const decoded = await verifyJwt(mt, env);
          if (decoded && decoded.role === 'admin_media') {
            authorized = true;
          }
        }
      }
      if (!authorized) return json({ error: 'Unauthorized' }, 401);

      const rawPath = (url.searchParams.get('path') || '').trim();
      const normalized = normalizeNasRelativePath(rawPath, false);
      if (!normalized || hasInternalPreviewSegment(normalized)) return json({ error: 'Invalid file path' }, 400);

      if (!nasConfig.configured) {
        return json({ error: 'NAS_API_KEY is not configured on the server.', nasOffline: true }, 503);
      }

      const download = url.searchParams.get('download') === '1';
      const wantPreview = !download && url.searchParams.get('preview') === '1';
      const safeName = sanitizeNasFilename(normalized.split('/').pop() || 'file');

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
          upstream = await fetchOriginalFromNas(nasConfig, normalized, request.headers.get('Range'));
        }

        if (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) {
          return json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true }, 503);
        }
        if (!upstream.ok && upstream.status !== 206) {
          return json(
            { error: upstream.status === 404 ? 'File not found on NAS' : 'Unable to stream NAS file' },
            upstream.status === 404 ? 404 : 502
          );
        }

        const safeStream = resolveSafeStreamHeaders({
          upstreamContentType: upstream.headers.get('content-type'),
          filename: servedName,
          fallbackMime: servedPreview ? 'image/webp' : guessMediaMime(safeName),
          forceDownload: download,
        });
        const headers = new Headers();
        headers.set('Content-Type', safeStream.contentType);
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Cross-Origin-Resource-Policy', 'same-origin');
        headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox");
        headers.set('Content-Disposition', `${safeStream.disposition}; filename="${servedName}"`);
        headers.set('Cache-Control', servedPreview ? 'private, max-age=86400' : 'private, max-age=120');
        if (servedPreview) headers.set('X-Preview-Served', '1');
        const contentLength = upstream.headers.get('content-length');
        if (contentLength) headers.set('Content-Length', contentLength);
        const contentRange = upstream.headers.get('content-range');
        if (contentRange) headers.set('Content-Range', contentRange);
        headers.set('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');

        return new Response(upstream.body, {
          status: upstream.status === 206 ? 206 : 200,
          headers,
        });
      } catch {
        return json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true }, 503);
      }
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

    // Admin NAS & Termux Phone Telemetry Probe + Automated Alert Engine
    if (method === 'GET' && pathname === '/admin/nas/telemetry') {
      const [{ health, termux }, storage] = await Promise.all([
        probeNasAndTermuxTelemetry(nasConfig),
        computeStorageBreakdown(env.DB),
      ]);
      const alertState = await evaluateAndDispatchNasAlerts(env, health, termux, nasConfig.gatewayUrl);

      return json({
        gatewayUrl: nasConfig.gatewayUrl,
        projectName: nasConfig.projectName,
        configured: nasConfig.configured,
        mode: 'nas',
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
    }

    if (method === 'PATCH' && pathname === '/admin/nas/alerts/config') {
      const fallbackEmail = env.BOOKING_NOTIFY_EMAIL?.trim() || DEFAULT_BOOKING_NOTIFY_EMAIL;
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const current = await loadNasAlertConfig(env);
      const merged = sanitizeNasAlertConfig({ ...current, ...body }, fallbackEmail);
      await saveNasAlertConfig(env.DB, merged);
      return json({
        alertConfig: merged,
        emailConfigured: Boolean(env.RESEND_API_KEY?.trim()),
      });
    }

    if (method === 'POST' && pathname === '/admin/nas/alerts/test') {
      await ensureSecurityAndAlertTables(env.DB);
      const { health, termux } = await probeNasAndTermuxTelemetry(nasConfig);
      const [alertConfig, prevDrain] = await Promise.all([
        loadNasAlertConfig(env),
        loadBatteryDrainState(env.DB),
      ]);
      const { estimate: batteryEstimate } = updateBatteryDrainStateAndEstimate(prevDrain, termux);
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
      const emailStatus = await sendNasAlertEmail(env, alertConfig.recipientEmail, payload);
      await env.DB.prepare(
        `INSERT INTO nas_alert_log (id, code, severity, title, message, email_status, created_at)
         VALUES (?, 'test_alert', 'info', ?, ?, ?, datetime('now'))`
      )
        .bind(randomHex(10), 'Test Alert Email', `Sent to ${alertConfig.recipientEmail}`, emailStatus)
        .run()
        .catch(() => {});

      return json({
        emailStatus,
        recipientEmail: alertConfig.recipientEmail,
        recentAlerts: await fetchRecentAlertLogs(env.DB, 15),
      });
    }

    // Admin Overview (Galleries + Live NAS Status + D1 Storage + Portfolio)
    if (method === 'GET' && pathname === '/admin/overview') {
      await ensurePhotoStorageColumns(env.DB);

      const [{ results: gRows }, { results: pRows }, unreadBookingsRow, storage, nasHealth] = await Promise.all([
        env.DB.prepare(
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
        ).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT * FROM portfolio_items ORDER BY priority DESC, featured DESC, sort_order ASC, created_at DESC`
        ).all<Record<string, unknown>>(),
        env.DB.prepare("SELECT COUNT(*) AS count FROM bookings WHERE status = 'new'").first<{ count: number }>(),
        computeStorageBreakdown(env.DB),
        checkNasHealth(nasConfig, 2500),
      ]);

      return json({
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
          mode: 'nas',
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

    // Admin Site Analytics (Visits, Errors, Pages & Sections, Countries)
    if (method === 'GET' && pathname === '/admin/analytics/site') {
      await ensureSiteAnalyticsTables(env.DB);
      const rawDays = Number(url.searchParams.get('days') || 7);
      const days = [7, 14, 30, 90].includes(rawDays) ? rawDays : 7;

      // Best-effort 95-day retention cleanup
      await Promise.allSettled([
        env.DB.prepare("DELETE FROM site_visits WHERE visited_at < datetime('now', '-95 days')").run(),
        env.DB.prepare("DELETE FROM site_errors WHERE occurred_at < datetime('now', '-95 days')").run(),
      ]);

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

      const [
        dailyVisitsRes,
        dailyErrorsRes,
        summaryVisitRow,
        summaryErrorRow,
        pagesRes,
        countriesRes,
        recentErrorsRes,
      ] = await Promise.all([
        env.DB.prepare(
          `SELECT substr(visited_at, 1, 10) AS day,
                  COUNT(*) AS visits,
                  COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
           FROM site_visits
           WHERE substr(visited_at, 1, 10) >= ?
           GROUP BY day
           ORDER BY day ASC`
        )
          .bind(startIso)
          .all<{ day: string; visits: number; unique_visitors: number }>(),
        env.DB.prepare(
          `SELECT substr(occurred_at, 1, 10) AS day,
                  COUNT(*) AS errors
           FROM site_errors
           WHERE substr(occurred_at, 1, 10) >= ?
           GROUP BY day
           ORDER BY day ASC`
        )
          .bind(startIso)
          .all<{ day: string; errors: number }>(),
        env.DB.prepare(
          `SELECT COUNT(*) AS total_visits,
                  COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
           FROM site_visits
           WHERE substr(visited_at, 1, 10) >= ?`
        )
          .bind(startIso)
          .first<{ total_visits: number; unique_visitors: number }>(),
        env.DB.prepare(
          `SELECT COUNT(*) AS total_errors
           FROM site_errors
           WHERE substr(occurred_at, 1, 10) >= ?`
        )
          .bind(startIso)
          .first<{ total_errors: number }>(),
        env.DB.prepare(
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
          .bind(startIso)
          .all<{ path: string; section: string; visits: number; unique_visitors: number }>(),
        env.DB.prepare(
          `SELECT country,
                  COUNT(*) AS visits,
                  COUNT(DISTINCT NULLIF(session_id, '')) AS unique_visitors
           FROM site_visits
           WHERE substr(visited_at, 1, 10) >= ?
           GROUP BY country
           ORDER BY visits DESC`
        )
          .bind(startIso)
          .all<{ country: string; visits: number; unique_visitors: number }>(),
        env.DB.prepare(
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
          .bind(startIso)
          .all<{
            path: string;
            status_code: number;
            error_kind: string;
            cnt: number;
            last_occurred_at: string;
          }>(),
      ]);

      for (const row of dailyVisitsRes.results) {
        const bucket = bucketMap.get(String(row.day));
        if (bucket) {
          bucket.visits = Number(row.visits || 0);
          bucket.uniqueVisitors = Number(row.unique_visitors || 0);
        }
      }
      for (const row of dailyErrorsRes.results) {
        const bucket = bucketMap.get(String(row.day));
        if (bucket) {
          bucket.errors = Number(row.errors || 0);
        }
      }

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

      const realCountries = countriesRes.results.filter(
        (r) => r.country && r.country !== 'LOCAL' && r.country !== 'UNKNOWN'
      );
      const topCountryRow = realCountries[0] || null;

      return json({
        rangeDays: days,
        summary: {
          totalVisits,
          uniqueVisitors,
          totalErrors,
          busiestDay,
          countriesCount: realCountries.length,
          topCountry: topCountryRow
            ? {
                code: String(topCountryRow.country),
                name: getCountryName(String(topCountryRow.country)),
                visits: Number(topCountryRow.visits || 0),
              }
            : null,
        },
        daily,
        pages: pagesRes.results.map((row) => {
          const visits = Number(row.visits || 0);
          return {
            path: String(row.path),
            section: String(row.section || row.path),
            label: String(row.path),
            visits,
            uniqueVisitors: Number(row.unique_visitors || 0),
            sharePct: totalVisits > 0 ? Math.round((visits / totalVisits) * 100) : 0,
          };
        }),
        countries: countriesRes.results.map((row) => {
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
        recentErrors: recentErrorsRes.results.map((row) => ({
          path: String(row.path),
          statusCode: Number(row.status_code || 500),
          errorKind: String(row.error_kind || 'server_error'),
          count: Number(row.cnt || 0),
          lastOccurredAt: String(row.last_occurred_at || ''),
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
      await ensurePhotoStorageColumns(env.DB);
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
        const origBytes = Number(p.original_bytes || 0) || Number(p.original_size_bytes || 0);
        const prevBytes = Number(p.preview_bytes || 0) || Number(p.preview_size_bytes || 0);
        storageBytes += origBytes + prevBytes;
        return {
          id: pid,
          galleryId: String(p.gallery_id),
          originalFilename: String(p.original_filename),
          previewKey: String(p.preview_key),
          originalKey: String(p.original_key),
          previewUrl: getPreviewUrl(env, String(p.preview_key)),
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

    // Delete Gallery & Purge NAS Files in Safe Small Batches (supports ?chunk=1 for large shoots)
    if (method === 'DELETE' && adminGalleryMatch) {
      const id = adminGalleryMatch[1];
      const exists = await env.DB.prepare('SELECT id FROM galleries WHERE id = ?').bind(id).first();
      if (!exists) return json({ error: 'Gallery not found' }, 404);

      const chunked = url.searchParams.get('chunk') === '1';
      const result = await deleteGalleryWithNasCleanup(env, id, chunked);
      return json(result);
    }

    // Register Uploaded Photo Metadata (populates preview_bytes & original_bytes in D1)
    const addPhotoMatch = pathname.match(/^\/admin\/galleries\/([a-zA-Z0-9_-]+)\/photos$/);
    if (method === 'POST' && addPhotoMatch) {
      await ensurePhotoStorageColumns(env.DB);
      const galleryId = addPhotoMatch[1];
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const photoId = String(body.photoId || randomHex(10));
      const originalFilename = sanitizeFilename(String(body.originalFilename || 'photo.jpg'));
      const previewKey = normalizeNasRelativePath(String(body.previewKey || '')) || '';
      const originalKey = normalizeNasRelativePath(String(body.originalKey || '')) || '';
      if (!previewKey || !originalKey) {
        return json({ error: 'Valid previewKey and originalKey are required' }, 400);
      }

      const width = Math.max(1, Number(body.width || 1600));
      const height = Math.max(1, Number(body.height || 1067));
      const originalBytes = Math.max(0, Number(body.originalBytes ?? body.originalSizeBytes ?? 0));
      const previewBytes = Math.max(0, Number(body.previewBytes ?? body.previewSizeBytes ?? 0));

      const maxRow = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM photos WHERE gallery_id = ?')
        .bind(galleryId)
        .first<{ max_order: number }>();
      const nextOrder = Number(maxRow?.max_order ?? -1) + 1;

      await env.DB.prepare(
        `INSERT INTO photos (id, gallery_id, original_filename, preview_key, original_key, width, height,
           original_size_bytes, preview_size_bytes, original_bytes, preview_bytes, sort_order, is_seeded, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))`
      )
        .bind(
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
        )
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

    // Delete Single Photo (DB + NAS)
    const deletePhotoMatch = pathname.match(/^\/admin\/photos\/([a-zA-Z0-9_-]+)$/);
    if (method === 'DELETE' && deletePhotoMatch) {
      const photoId = deletePhotoMatch[1];
      const photo = await env.DB.prepare('SELECT preview_key, original_key, is_seeded FROM photos WHERE id = ?')
        .bind(photoId)
        .first<{ preview_key: string; original_key: string; is_seeded: number }>();
      if (!photo) return json({ error: 'Photo not found' }, 404);

      if (!photo.is_seeded && nasConfig.configured) {
        const keys = [photo.preview_key, photo.original_key].filter((k) => k && !k.startsWith('/'));
        if (keys.length > 0) await deleteNasFilesInBatches(nasConfig, keys, 2);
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

    // Import Portfolio Images from Buffalo NAS (`portfolio` folder)
    if (method === 'POST' && pathname === '/admin/portfolio/sync-nas') {
      if (!nasConfig.configured) {
        return json({ error: 'NAS_API_KEY secret is not configured.' }, 503);
      }

      let entries;
      try {
        entries = await listNasFolder(nasConfig, 'portfolio');
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json({ error: 'Buffalo NAS Gateway is temporarily offline.', nasOffline: true }, 503);
        }
        return json({ error: e.message || 'Unable to list NAS portfolio folder' }, 502);
      }

      const discovered = entries
        .filter((e) => !e.isDirectory && IMAGE_KEY_RE.test(e.name))
        .map((e) => ({ key: `portfolio/${e.name}`, size: Math.max(0, Number(e.size || 0)) }));

      const { results: existingRows } = await env.DB.prepare('SELECT id, image_key, size_bytes FROM portfolio_items').all<{
        id: string;
        image_key: string;
        size_bytes: number;
      }>();
      const existingMap = new Map(existingRows.map((r) => [String(r.image_key), r]));

      const maxRow = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM portfolio_items').first<{
        max_order: number;
      }>();
      let nextOrder = Number(maxRow?.max_order ?? -1) + 1;

      const statements: D1PreparedStatement[] = [];
      const matchedRowIds = new Set<string>();
      let imported = 0;
      let relinked = 0;
      let updatedSizes = 0;
      let skipped = 0;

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
            statements.push(
              env.DB.prepare('UPDATE portfolio_items SET image_key = ?, size_bytes = ? WHERE id = ?').bind(
                obj.key,
                nextSize,
                existing.id
              )
            );
            relinked++;
          } else if (obj.size > 0 && Number(existing.size_bytes || 0) !== obj.size) {
            statements.push(
              env.DB.prepare('UPDATE portfolio_items SET size_bytes = ? WHERE id = ?').bind(obj.size, existing.id)
            );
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
        const id = randomHex(10);
        statements.push(
          env.DB.prepare(
            `INSERT INTO portfolio_items (id, title, client_name, category, location, year, image_key, width, height, size_bytes, sort_order, priority, featured, is_seeded, created_at)
             VALUES (?, ?, '', '', '', '', ?, 1600, 1200, ?, ?, 0, 0, 0, datetime('now'))`
          ).bind(id, title, obj.key, obj.size, nextOrder++)
        );
        imported++;
      }

      if (statements.length > 0) {
        await env.DB.batch(statements);
      }

      return json({
        imported,
        relinked,
        updatedSizes,
        skipped,
        totalFound: discovered.length,
      });
    }

    if (method === 'POST' && pathname === '/admin/portfolio') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const id = String(body.itemId || randomHex(10));
      const title = String(body.title || '').trim().slice(0, 120);
      const clientName = String(body.clientName || '').trim().slice(0, 120);
      const category = String(body.category || '').trim().slice(0, 240);
      const location = String(body.location || '').trim().slice(0, 80);
      const year = String(body.year || '').trim().slice(0, 12);
      const imageKey = normalizeNasRelativePath(String(body.imageKey || '')) || '';
      if (!imageKey) return json({ error: 'Valid imageKey is required' }, 400);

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
      if (!item.is_seeded && item.image_key && !item.image_key.startsWith('/') && nasConfig.configured) {
        await deleteFileFromNas(nasConfig, item.image_key);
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

    // -----------------------------------------------------------------------
    // Admin NAS Personal Cloud Drive & Shared Event Links Routes
    // -----------------------------------------------------------------------
    if (method === 'GET' && pathname === '/admin/nas/files') {
      await ensureNasSharesTable(env.DB);
      const rawPath = (url.searchParams.get('path') || '').trim();
      const normalized = normalizeNasRelativePath(rawPath, true);
      if (normalized === null || hasInternalPreviewSegment(normalized)) return json({ error: 'Invalid NAS folder path' }, 400);

      if (!nasConfig.configured) {
        return json(
          { error: 'NAS_API_KEY secret is not configured in Cloudflare Workers environment variables.', nasOffline: true },
          503
        );
      }

      try {
        const [rawEntries, { results: shareRows }, mediaToken] = await Promise.all([
          listNasFolder(nasConfig, normalized),
          env.DB.prepare('SELECT * FROM nas_shares ORDER BY created_at DESC').all<Record<string, unknown>>(),
          signJwt({ role: 'admin_media' }, env, 60 * 60),
        ]);

        const hasImages = rawEntries.some((item) => !item.isDirectory && isPreviewableImageName(item.name));
        const previewDir = normalized ? `${normalized}/${NAS_PREVIEW_SUBDIR}` : NAS_PREVIEW_SUBDIR;
        const previewEntries = hasImages ? await listNasFolder(nasConfig, previewDir).catch(() => []) : [];
        const previewNameSet = new Set(previewEntries.filter((p) => !p.isDirectory).map((p) => p.name));

        const shares = shareRows.map(formatShareRow);
        const shareByRoot = new Map(shares.map((s) => [s.rootPath, s]));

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

        return json({
          currentPath: normalized,
          entries,
          shares,
          currentFolderShare: normalized ? shareByRoot.get(normalized) || null : null,
          storageMode: 'nas',
        });
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true }, 503);
        }
        return json({ error: e.message || 'Unable to list NAS folder' }, 502);
      }
    }

    if (method === 'POST' && pathname === '/admin/nas/folders') {
      if (!nasConfig.configured) {
        return json({ error: 'NAS_API_KEY secret is not configured.' }, 503);
      }
      const body = (await request.json().catch(() => ({}))) as { parentPath?: string; name?: string };
      const parent = normalizeNasRelativePath(String(body.parentPath || ''), true);
      if (parent === null || hasInternalPreviewSegment(parent)) return json({ error: 'Invalid parent folder path' }, 400);
      const safeName = sanitizeNasFolderSegment(String(body.name || ''));
      if (!safeName || safeName === NAS_PREVIEW_SUBDIR) {
        return json({ error: 'Enter a valid folder name (letters, numbers, hyphens)' }, 400);
      }

      const fullPath = parent ? `${parent}/${safeName}` : safeName;
      if (!normalizeNasRelativePath(fullPath, false) || hasInternalPreviewSegment(fullPath)) {
        return json({ error: 'Folder path is too deep or invalid' }, 400);
      }

      try {
        await createNasFolder(nasConfig, fullPath);
        return json({ path: fullPath, name: safeName }, 201);
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true }, 503);
        }
        return json({ error: e.message || 'Unable to create NAS folder' }, 502);
      }
    }

    if (method === 'POST' && pathname === '/admin/nas/upload') {
      if (!nasConfig.configured) {
        return json({ error: 'NAS_API_KEY secret is not configured.' }, 503);
      }
      const formData = await request.formData().catch(() => null);
      if (!formData) return json({ error: 'Expected multipart/form-data body' }, 400);

      const file = formData.get('file');
      const previewField = formData.get('preview');
      const rawFolder = String(formData.get('folder') || '').trim();
      const rawFilename = String(formData.get('filename') || '').trim();

      if (!(file instanceof Blob) || file.size === 0) {
        return json({ error: 'Missing or empty file' }, 400);
      }

      const safeFolder = normalizeNasRelativePath(rawFolder, true);
      if (safeFolder === null || hasInternalPreviewSegment(safeFolder)) {
        return json({ error: 'Invalid NAS destination folder' }, 400);
      }

      const fallbackName = file instanceof File && file.name ? file.name : 'file.bin';
      const safeFilename = sanitizeNasFilename(rawFilename || fallbackName);
      const driveCheck = await validateAdminDriveUpload(file, safeFilename);
      if (!driveCheck.ok) {
        return json({ error: driveCheck.reason || 'Blocked file type or signature' }, 400);
      }

      let validPreview: Blob | null = null;
      if (previewField instanceof Blob && previewField.size > 0 && isPreviewableImageName(safeFilename)) {
        const previewCheck = await validateNasPreviewBlob(previewField);
        if (!previewCheck.ok) {
          return json({ error: previewCheck.reason || 'Invalid preview image' }, 400);
        }
        validPreview = previewField;
      }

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

        return json(
          {
            success: true,
            filename: uploaded.filename,
            path: uploaded.relativePath,
            sizeBytes: uploaded.sizeBytes,
            hasPreview,
            previewSizeBytes,
            storage: 'nas',
          },
          201
        );
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true }, 503);
        }
        return json({ error: e.message || 'NAS upload failed' }, 502);
      }
    }

    if (method === 'POST' && pathname === '/admin/nas/upload/chunk') {
      if (!nasConfig.configured) {
        return json({ error: 'NAS_API_KEY secret is not configured.' }, 503);
      }
      const formData = await request.formData().catch(() => null);
      if (!formData) return json({ error: 'Expected multipart/form-data body' }, 400);

      const chunkField = formData.get('chunk');
      const uploadId = String(formData.get('uploadId') || '').trim().toLowerCase();
      const chunkIndex = Number(formData.get('chunkIndex'));
      const totalChunks = Number(formData.get('totalChunks'));
      const totalSize = Number(formData.get('totalSize'));
      const rawFolder = String(formData.get('folder') || '').trim();
      const rawFilename = String(formData.get('filename') || '').trim();

      if (!CHUNK_UPLOAD_ID_RE.test(uploadId)) {
        return json({ error: 'Invalid upload session ID' }, 400);
      }
      if (
        !Number.isInteger(totalChunks) ||
        totalChunks < 1 ||
        totalChunks > NAS_MAX_CHUNKS ||
        !Number.isInteger(chunkIndex) ||
        chunkIndex < 0 ||
        chunkIndex >= totalChunks
      ) {
        return json({ error: 'Invalid chunk index or chunk count' }, 400);
      }
      if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > NAS_MAX_CHUNKED_FILE_BYTES) {
        return json({ error: 'File exceeds the 2 GB maximum chunked upload ceiling' }, 413);
      }
      if (!(chunkField instanceof Blob) || chunkField.size === 0) {
        return json({ error: 'Missing or empty upload chunk' }, 400);
      }

      const safeFolder = normalizeNasRelativePath(rawFolder, true);
      if (safeFolder === null || hasInternalPreviewSegment(safeFolder)) {
        return json({ error: 'Invalid NAS destination folder' }, 400);
      }
      const safeFilename = sanitizeNasFilename(rawFilename || 'upload.bin');
      const chunkCheck = await validateAdminDriveChunk(chunkField, safeFilename, chunkIndex);
      if (!chunkCheck.ok) {
        return json({ error: chunkCheck.reason || 'Blocked file type or signature' }, 400);
      }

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
        return json(
          {
            ok: true,
            success: true,
            completed: result.completed,
            receivedChunks: result.receivedChunks,
            totalChunks: result.totalChunks,
            filename: result.filename || safeFilename,
            path: result.relativePath || (safeFolder ? `${safeFolder}/${safeFilename}` : safeFilename),
            sizeBytes: result.sizeBytes ?? Math.round(totalSize),
            storage: 'nas',
          },
          result.completed ? 201 : 200
        );
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; gatewayChunkUnsupported?: boolean; status?: number };
        if (e.gatewayChunkUnsupported) {
          return json({ error: e.message, gatewayChunkUnsupported: true }, 501);
        }
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true }, 503);
        }
        return json({ error: e.message || 'Chunked NAS upload failed' }, 502);
      }
    }

    if (method === 'POST' && pathname === '/admin/nas/preview') {
      if (!nasConfig.configured) {
        return json({ error: 'NAS_API_KEY secret is not configured.' }, 503);
      }
      const formData = await request.formData().catch(() => null);
      if (!formData) return json({ error: 'Expected multipart/form-data body' }, 400);

      const previewField = formData.get('preview');
      const rawPath = String(formData.get('path') || '').trim();
      const previewLoc = getNasPreviewLocation(rawPath);
      if (!previewLoc) {
        return json({ error: 'Invalid original image path' }, 400);
      }
      if (!(previewField instanceof Blob) || previewField.size === 0) {
        return json({ error: 'Missing preview image' }, 400);
      }
      const previewCheck = await validateNasPreviewBlob(previewField);
      if (!previewCheck.ok) {
        return json({ error: previewCheck.reason || 'Invalid preview image' }, 400);
      }

      try {
        const uploaded = await uploadFileToNas(nasConfig, {
          file: previewField,
          folder: previewLoc.previewDir,
          filename: previewLoc.previewFilename,
          allowAnyFolder: true,
        });
        return json(
          {
            success: true,
            previewPath: uploaded.relativePath,
            sizeBytes: previewField.size,
          },
          201
        );
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true }, 503);
        }
        return json({ error: e.message || 'Preview upload failed' }, 502);
      }
    }

    if (method === 'POST' && pathname === '/admin/nas/move') {
      if (!nasConfig.configured) {
        return json({ error: 'NAS_API_KEY secret is not configured.' }, 503);
      }
      await ensureNasSharesTable(env.DB);
      const body = (await request.json().catch(() => ({}))) as {
        path?: string;
        isDirectory?: boolean;
        destinationFolder?: string;
        newName?: string;
        autoDeduplicate?: boolean;
      };

      const sourcePath = normalizeNasRelativePath(String(body.path || ''), false);
      if (!sourcePath || hasInternalPreviewSegment(sourcePath)) {
        return json({ error: 'Invalid source NAS path' }, 400);
      }
      const destFolder = normalizeNasRelativePath(String(body.destinationFolder ?? ''), true);
      if (destFolder === null || hasInternalPreviewSegment(destFolder)) {
        return json({ error: 'Invalid destination NAS folder' }, 400);
      }

      const isDirectory = Boolean(body.isDirectory);
      const rawNewName = typeof body.newName === 'string' && body.newName.trim() ? body.newName.trim() : undefined;

      if (!isDirectory && rawNewName) {
        const sanitizedTarget = sanitizeNasFilename(rawNewName);
        if (BLOCKED_DANGEROUS_EXT_RE.test(sanitizedTarget)) {
          return json({ error: 'This file extension is blocked for security reasons.' }, 400);
        }
      }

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
              autoDeduplicate: body.autoDeduplicate !== false,
            });

        // Keep any active Shared Event Links synced if a shared folder or ancestor moved/renamed
        if (result.moved && result.isDirectory && result.oldPath !== result.newPath) {
          const { results: shareRows } = await env.DB.prepare('SELECT id, root_path FROM nas_shares').all<{
            id: string;
            root_path: string;
          }>();
          for (const row of shareRows) {
            if (row.root_path === result.oldPath) {
              await env.DB.prepare("UPDATE nas_shares SET root_path = ?, updated_at = datetime('now') WHERE id = ?")
                .bind(result.newPath, row.id)
                .run();
            } else if (row.root_path.startsWith(`${result.oldPath}/`)) {
              const updatedRoot = `${result.newPath}${row.root_path.slice(result.oldPath.length)}`;
              await env.DB.prepare("UPDATE nas_shares SET root_path = ?, updated_at = datetime('now') WHERE id = ?")
                .bind(updatedRoot, row.id)
                .run();
            }
          }
        }

        return json({ ok: true, ...result });
      } catch (err) {
        const e = err as Error & { nasOffline?: boolean; status?: number };
        if (e.nasOffline || e.status === 502 || e.status === 503 || e.status === 504) {
          return json({ error: 'Buffalo NAS Gateway is temporarily unreachable.', nasOffline: true }, 503);
        }
        const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 400;
        return json({ error: e.message || 'Unable to move item on NAS' }, status);
      }
    }

    if (method === 'DELETE' && pathname === '/admin/nas/files') {
      if (!nasConfig.configured) {
        return json({ error: 'NAS_API_KEY secret is not configured.' }, 503);
      }
      const body = (await request.json().catch(() => ({}))) as { path?: string; isDirectory?: boolean };
      const targetPath = normalizeNasRelativePath(String(body.path || ''), false);
      if (!targetPath || hasInternalPreviewSegment(targetPath)) return json({ error: 'Invalid NAS path' }, 400);

      if (body.isDirectory) {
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
          // best-effort listing before cleanup
        }
        filesToDelete.push(`${targetPath}/.nas_folder`);
        if (filesToDelete.length > 0) {
          await deleteNasFilesInBatches(nasConfig, filesToDelete, 3);
        }
        for (const pDir of previewDirsToDelete) {
          await deleteFileFromNas(nasConfig, pDir).catch(() => {});
        }
        await deleteFileFromNas(nasConfig, targetPath);
        return json({ ok: true, deletedFiles: filesToDelete.length });
      }

      const ok = await deleteFileFromNas(nasConfig, targetPath);
      const previewLoc = getNasPreviewLocation(targetPath);
      if (previewLoc) {
        await deleteFileFromNas(nasConfig, previewLoc.previewPath).catch(() => {});
      }
      return json({ ok });
    }

    if (method === 'GET' && pathname === '/admin/nas/shares') {
      await ensureNasSharesTable(env.DB);
      const { results } = await env.DB.prepare('SELECT * FROM nas_shares ORDER BY created_at DESC').all<
        Record<string, unknown>
      >();
      return json({ shares: results.map(formatShareRow) });
    }

    if (method === 'POST' && pathname === '/admin/nas/shares') {
      await ensureNasSharesTable(env.DB);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const rootPath = normalizeNasRelativePath(String(body.rootPath || ''), false);
      if (!rootPath) return json({ error: 'Choose a valid NAS folder path to share (e.g. drive/summer-bbq)' }, 400);
      if (rootPath.split('/').includes('originals')) {
        return json({ error: 'Protected client /originals folders cannot be shared via public event links.' }, 403);
      }

      const title = String(body.title || rootPath.split('/').pop() || 'Shared Event')
        .trim()
        .slice(0, 120);
      const description = String(body.description || '').trim().slice(0, 600);
      const allowUploads = body.allowUploads !== false ? 1 : 0;
      const maxFileMb = Math.min(95, Math.max(5, Math.round(Number(body.maxFileMb || 50))));
      const maxTotalMb = Math.min(20_480, Math.max(50, Math.round(Number(body.maxTotalMb || 2048))));
      const rawPin = String(body.pin || '').trim().slice(0, 32);
      const pinHash = rawPin ? await hashSecret(rawPin) : null;
      const rawExpires = String(body.expiresAt || '').trim();
      const expiresAt = rawExpires && Number.isFinite(Date.parse(rawExpires)) ? new Date(rawExpires).toISOString() : null;

      if (nasConfig.configured && body.createFolder !== false) {
        await createNasFolder(nasConfig, rootPath).catch(() => {});
      }

      const id = randomHex(10);
      const token = randomHex(16);
      await env.DB.prepare(
        `INSERT INTO nas_shares (id, token, title, description, root_path, allow_uploads, max_file_mb, max_total_mb, total_uploaded_bytes, access_pin_hash, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, datetime('now'), datetime('now'))`
      )
        .bind(id, token, title, description, rootPath, allowUploads, maxFileMb, maxTotalMb, pinHash, expiresAt)
        .run();

      const created = await env.DB.prepare('SELECT * FROM nas_shares WHERE id = ?').bind(id).first<Record<string, unknown>>();
      return json({ share: created ? formatShareRow(created) : null }, 201);
    }

    const nasShareMatch = pathname.match(/^\/admin\/nas\/shares\/([a-zA-Z0-9_-]+)$/);
    if (method === 'PATCH' && nasShareMatch) {
      await ensureNasSharesTable(env.DB);
      const id = nasShareMatch[1];
      const current = await env.DB.prepare('SELECT * FROM nas_shares WHERE id = ?').bind(id).first<Record<string, unknown>>();
      if (!current) return json({ error: 'Shared link not found' }, 404);

      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const nextTitle = body.title !== undefined ? String(body.title).trim().slice(0, 120) || String(current.title) : String(current.title);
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
        nextPinHash = await hashSecret(body.pin.trim().slice(0, 32));
      }

      let nextExpiresAt: string | null = current.expires_at ? String(current.expires_at) : null;
      if (body.expiresAt !== undefined) {
        const rawExp = String(body.expiresAt || '').trim();
        nextExpiresAt = rawExp && Number.isFinite(Date.parse(rawExp)) ? new Date(rawExp).toISOString() : null;
      }

      await env.DB.prepare(
        `UPDATE nas_shares
         SET token = ?, title = ?, description = ?, allow_uploads = ?, max_file_mb = ?, max_total_mb = ?,
             total_uploaded_bytes = ?, access_pin_hash = ?, expires_at = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
        .bind(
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
        )
        .run();

      const updated = await env.DB.prepare('SELECT * FROM nas_shares WHERE id = ?').bind(id).first<Record<string, unknown>>();
      return json({ share: updated ? formatShareRow(updated) : null });
    }

    if (method === 'DELETE' && nasShareMatch) {
      await ensureNasSharesTable(env.DB);
      const id = nasShareMatch[1];
      const existing = await env.DB.prepare('SELECT id FROM nas_shares WHERE id = ?').bind(id).first();
      if (!existing) return json({ error: 'Shared link not found' }, 404);
      await env.DB.prepare('DELETE FROM nas_shares WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }

    return json({ error: 'Not found' }, 404);
  } catch {
    return json({ error: 'Internal server error' }, 500);
  }
};

export const onRequest = async (context: PagesContext): Promise<Response> => {
  const response = await handleApiRequest(context);
  const url = new URL(context.request.url);
  const pathname = url.pathname.replace(/^\/api/, '') || '/';
  if (
    !pathname.startsWith('/analytics') &&
    (response.status >= 500 || response.status === 404)
  ) {
    const recordPromise = recordWorkerSiteError(
      context.env.DB,
      url.pathname,
      response.status,
      getRequestCountry(context.request)
    );
    if (context.waitUntil) {
      context.waitUntil(recordPromise);
    }
  }
  return response;
};
