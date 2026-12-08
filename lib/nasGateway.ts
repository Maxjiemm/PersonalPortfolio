/**
 * Shared Buffalo NAS Gateway Storage Adapter
 * Pure Web Standard APIs (fetch, FormData, Blob, URL, AbortController) so it runs
 * identically on Cloudflare Workers / Pages Functions and local Node.js Express.
 */

export const DEFAULT_NAS_GATEWAY_URL = 'https://nas.maxwithacamera.date';
export const DEFAULT_NAS_PROJECT_NAME = 'photo-delivery';

export interface NasEnvLike {
  NAS_GATEWAY_URL?: string;
  NAS_PROJECT_NAME?: string;
  NAS_API_KEY?: string;
}

export interface NasConfig {
  gatewayUrl: string;
  projectName: string;
  apiKey: string;
  configured: boolean;
}

export interface NasHealthResult {
  online: boolean;
  nasConnected: boolean;
  status: string;
  itemsInRoot: number | null;
  latencyMs: number;
  httpStatus: number | null;
  error?: string;
  raw?: Record<string, unknown>;
}

export interface NasFileEntry {
  name: string;
  path: string;
  size: number;
  isDirectory: boolean;
  modifiedAt?: string | null;
}

export interface NasUploadResult {
  success: boolean;
  filename: string;
  relativePath: string;
  publicUrl: string;
  sizeBytes: number;
}

export interface TermuxThermalSensor {
  label: string;
  celsius: number;
}

export interface TermuxSystemMetrics {
  available: boolean;
  source: '/api/system' | '/health' | 'unavailable';
  hostname?: string | null;
  platform?: string | null;
  arch?: string | null;
  nodeVersion?: string | null;
  uptimeSeconds?: number | null;
  processUptimeSeconds?: number | null;
  cpuCores?: number | null;
  cpuModel?: string | null;
  cpuUsagePercent?: number | null;
  loadAvg?: [number, number, number] | null;
  memory?: {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usedPercent: number;
  } | null;
  battery?: {
    percentage: number | null;
    status: string | null;
    plugged: string | null;
    health: string | null;
    temperatureC: number | null;
  } | null;
  temperatures: TermuxThermalSensor[];
  disk?: {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usedPercent: number;
    mount?: string | null;
  } | null;
}

const SLUG_SEGMENT_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const FOLDER_MARKER_FILE = '.nas_folder';
export const NAS_PREVIEW_SUBDIR = '__previews';

export const ALLOWED_PUBLIC_SHARE_MEDIA_RE =
  /\.(jpe?g|png|webp|gif|heic|heif|mp4|mov|m4v|webm)$/i;

export const PREVIEWABLE_IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif)$/i;

export function isFolderMarkerFile(name: string): boolean {
  const base = name.split('/').pop() || name;
  return base === FOLDER_MARKER_FILE || base === '.keep' || base === '.DS_Store' || base === NAS_PREVIEW_SUBDIR;
}

export function isPreviewableImageName(filename: string): boolean {
  return PREVIEWABLE_IMAGE_EXT_RE.test(filename);
}

export function hasInternalPreviewSegment(rawPath: string): boolean {
  return rawPath
    .split('/')
    .map((s) => s.trim())
    .some((seg) => seg === NAS_PREVIEW_SUBDIR);
}

/**
 * Deterministic WebP preview filename for a given NAS image filename.
 * Guaranteed <= 140 chars so sanitizeNasFilename never truncates or mismatches it.
 */
export function getNasPreviewFilename(originalFilename: string): string {
  const safeOrig = sanitizeNasFilename(originalFilename);
  const trimmed = safeOrig.length > 134 ? safeOrig.slice(0, 134) : safeOrig;
  return `${trimmed}.webp`;
}

/**
 * Resolves the companion preview folder and path (`<dir>/__previews/<name>.webp`)
 * for an already-validated original NAS image relative path.
 */
export function getNasPreviewLocation(originalRelativePath: string): {
  previewDir: string;
  previewFilename: string;
  previewPath: string;
} | null {
  const normalized = normalizeNasRelativePath(originalRelativePath, false);
  if (!normalized || hasInternalPreviewSegment(normalized)) return null;
  const parts = normalized.split('/');
  const filename = parts.pop() || '';
  if (!filename || !isPreviewableImageName(filename)) return null;
  const parentDir = parts.join('/');
  const previewDir = parentDir ? `${parentDir}/${NAS_PREVIEW_SUBDIR}` : NAS_PREVIEW_SUBDIR;
  const previewFilename = getNasPreviewFilename(filename);
  const previewPath = `${previewDir}/${previewFilename}`;
  return { previewDir, previewFilename, previewPath };
}

/**
 * Sanitizes a user-chosen folder name (e.g. "Sarah's Camera Roll" -> "sarahs-camera-roll").
 */
export function sanitizeNasFolderSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/['’]+/g, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 64);
  return cleaned;
}

/**
 * Validates and normalizes NAS gateway configuration from Worker env or process.env.
 */
export function getNasConfig(env: NasEnvLike): NasConfig {
  const rawUrl = (env.NAS_GATEWAY_URL || DEFAULT_NAS_GATEWAY_URL).trim().replace(/\/+$/, '');
  let gatewayUrl = DEFAULT_NAS_GATEWAY_URL;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      gatewayUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
    }
  } catch {
    gatewayUrl = DEFAULT_NAS_GATEWAY_URL;
  }

  const rawProject = (env.NAS_PROJECT_NAME || DEFAULT_NAS_PROJECT_NAME).trim().replace(/^\/+|\/+$/g, '');
  const projectName = SAFE_SEGMENT_RE.test(rawProject) ? rawProject : DEFAULT_NAS_PROJECT_NAME;
  const apiKey = (env.NAS_API_KEY || '').trim();

  return {
    gatewayUrl,
    projectName,
    apiKey,
    configured: apiKey.length > 0,
  };
}

/**
 * Sanitizes a target filename for NAS storage (no slashes, traversal, or control chars).
 */
export function sanitizeNasFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() || 'photo.jpg';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 140);
  return cleaned || 'photo.jpg';
}

/**
 * Strictly allowlists upload destination folders for studio galleries/portfolio:
 * - `portfolio`
 * - `<slug>/previews`
 * - `<slug>/originals`
 */
export function validateNasUploadFolder(rawFolder: string): string | null {
  const normalized = rawFolder.trim().replace(/^\/+|\/+$/g, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\\')) return null;

  if (normalized === 'portfolio') return 'portfolio';

  const parts = normalized.split('/');
  if (parts.length === 2) {
    const [slug, sub] = parts;
    if (SLUG_SEGMENT_RE.test(slug) && (sub === 'previews' || sub === 'originals')) {
      return `${slug}/${sub}`;
    }
  }
  return null;
}

/**
 * Validates a relative NAS file/folder path (supports up to 8 nested segments for Cloud Drive).
 * Rejects path traversal, leading/trailing slashes, backslashes, and unsafe characters.
 */
export function normalizeNasRelativePath(rawPath: string, allowEmpty = false): string | null {
  const cleaned = rawPath.trim().replace(/^\/+|\/+$/g, '');
  if (!cleaned) return allowEmpty ? '' : null;
  if (cleaned.includes('..') || cleaned.includes('\\') || /[\0\r\n]/.test(cleaned)) {
    return null;
  }
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0 || segments.length > 10) return null;
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || !SAFE_SEGMENT_RE.test(seg)) {
      return null;
    }
  }
  return segments.join('/');
}

/**
 * Strictly resolves a subpath inside a shared folder root (preventing any escape).
 */
export function resolvePathWithinRoot(rootPath: string, subPath: string): string | null {
  const safeRoot = normalizeNasRelativePath(rootPath, false);
  if (!safeRoot) return null;
  const safeSub = normalizeNasRelativePath(subPath || '', true);
  if (safeSub === null) return null;
  if (!safeSub) return safeRoot;
  const combined = `${safeRoot}/${safeSub}`;
  if (!combined.startsWith(`${safeRoot}/`)) return null;
  return combined;
}

/**
 * Encodes each path segment cleanly for URL paths.
 */
function encodePathSegments(relativePath: string): string {
  return relativePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * Builds the direct public preview URL on the Buffalo NAS Gateway.
 * Refuses to ever build a public URL for `/originals/`.
 */
export function buildNasPublicUrl(config: NasConfig, relativePath: string): string {
  if (!relativePath) return '';
  if (relativePath.startsWith('/')) return relativePath;
  if (/^https?:\/\//i.test(relativePath)) return relativePath;

  const normalized = normalizeNasRelativePath(relativePath);
  if (!normalized) return '';
  if (normalized.split('/').includes('originals')) {
    return '';
  }

  return `${config.gatewayUrl}/public/${encodeURIComponent(config.projectName)}/${encodePathSegments(normalized)}`;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 10_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks live NAS Gateway health (`GET ${NAS_GATEWAY_URL}/health`).
 */
export async function checkNasHealth(config: NasConfig, timeoutMs = 4500): Promise<NasHealthResult> {
  const start = Date.now();
  try {
    const res = await fetchWithTimeout(`${config.gatewayUrl}/health`, { method: 'GET' }, timeoutMs);
    const latencyMs = Math.max(1, Date.now() - start);
    if (!res.ok) {
      return {
        online: false,
        nasConnected: false,
        status: `http_${res.status}`,
        itemsInRoot: null,
        latencyMs,
        httpStatus: res.status,
        error: `Gateway returned HTTP ${res.status}`,
      };
    }

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const statusStr = typeof data.status === 'string' ? data.status : 'ok';
    const nasConnected = data.nasConnected === true || statusStr.toLowerCase() === 'ok';
    const itemsInRoot = typeof data.itemsInRoot === 'number' && Number.isFinite(data.itemsInRoot)
      ? data.itemsInRoot
      : null;

    return {
      online: true,
      nasConnected: Boolean(data.nasConnected ?? nasConnected),
      status: statusStr,
      itemsInRoot,
      latencyMs,
      httpStatus: res.status,
      raw: data,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - start);
    const message = err instanceof Error ? err.message : 'Unable to reach NAS Gateway';
    return {
      online: false,
      nasConnected: false,
      status: 'unreachable',
      itemsInRoot: null,
      latencyMs,
      httpStatus: null,
      error: message,
    };
  }
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function extractTermuxMetrics(
  payload: Record<string, unknown>,
  source: '/api/system' | '/health'
): TermuxSystemMetrics | null {
  const root = (payload.system && typeof payload.system === 'object'
    ? (payload.system as Record<string, unknown>)
    : payload.telemetry && typeof payload.telemetry === 'object'
      ? (payload.telemetry as Record<string, unknown>)
      : payload) as Record<string, unknown>;

  const loadRaw = Array.isArray(root.loadAvg)
    ? root.loadAvg
    : Array.isArray(root.loadavg)
      ? root.loadavg
      : root.cpu && typeof root.cpu === 'object' && Array.isArray((root.cpu as Record<string, unknown>).loadAvg)
        ? ((root.cpu as Record<string, unknown>).loadAvg as unknown[])
        : null;

  let loadAvg: [number, number, number] | null = null;
  if (loadRaw && loadRaw.length >= 3) {
    const l1 = toFiniteNumber(loadRaw[0]);
    const l5 = toFiniteNumber(loadRaw[1]);
    const l15 = toFiniteNumber(loadRaw[2]);
    if (l1 !== null && l5 !== null && l15 !== null) {
      loadAvg = [l1, l5, l15];
    }
  }

  const cpuObj = root.cpu && typeof root.cpu === 'object' ? (root.cpu as Record<string, unknown>) : null;
  const cpuCores = toFiniteNumber(root.cpuCores ?? cpuObj?.cores ?? cpuObj?.count);
  const cpuModel = typeof (root.cpuModel ?? cpuObj?.model) === 'string' ? String(root.cpuModel ?? cpuObj?.model) : null;
  let cpuUsagePercent = toFiniteNumber(root.cpuUsagePercent ?? root.cpuPercent ?? cpuObj?.usagePercent ?? cpuObj?.percent);
  if (cpuUsagePercent === null && loadAvg && cpuCores && cpuCores > 0) {
    cpuUsagePercent = Math.min(100, Math.max(0, Math.round((loadAvg[0] / cpuCores) * 1000) / 10));
  }

  const memObj = (root.memory && typeof root.memory === 'object'
    ? (root.memory as Record<string, unknown>)
    : root.mem && typeof root.mem === 'object'
      ? (root.mem as Record<string, unknown>)
      : null);

  let memory: TermuxSystemMetrics['memory'] = null;
  if (memObj) {
    const total = toFiniteNumber(memObj.totalBytes ?? memObj.total);
    const free = toFiniteNumber(memObj.freeBytes ?? memObj.free ?? memObj.availableBytes);
    const used = toFiniteNumber(memObj.usedBytes ?? memObj.used) ?? (total !== null && free !== null ? Math.max(0, total - free) : null);
    if (total !== null && total > 0 && used !== null) {
      const resolvedFree = free !== null ? free : Math.max(0, total - used);
      memory = {
        totalBytes: total,
        usedBytes: used,
        freeBytes: resolvedFree,
        usedPercent: Math.min(100, Math.max(0, Math.round((used / total) * 1000) / 10)),
      };
    }
  }

  const batObj = root.battery && typeof root.battery === 'object' ? (root.battery as Record<string, unknown>) : null;
  let battery: TermuxSystemMetrics['battery'] = null;
  if (batObj) {
    const percentage = toFiniteNumber(batObj.percentage ?? batObj.level ?? batObj.percent);
    const temperatureC = toFiniteNumber(batObj.temperatureC ?? batObj.temperature ?? batObj.tempC);
    const status = typeof batObj.status === 'string' ? batObj.status : null;
    const plugged = typeof batObj.plugged === 'string' ? batObj.plugged : null;
    const health = typeof batObj.health === 'string' ? batObj.health : null;
    if (percentage !== null || temperatureC !== null || status !== null) {
      battery = { percentage, status, plugged, health, temperatureC };
    }
  }

  const temperatures: TermuxThermalSensor[] = [];
  const rawTemps = root.temperatures ?? root.thermals ?? root.temps;
  if (Array.isArray(rawTemps)) {
    for (const item of rawTemps) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const c = toFiniteNumber(rec.celsius ?? rec.tempC ?? rec.temp ?? rec.value);
        const label = typeof (rec.label ?? rec.name ?? rec.zone ?? rec.type) === 'string'
          ? String(rec.label ?? rec.name ?? rec.zone ?? rec.type)
          : `Sensor ${temperatures.length + 1}`;
        if (c !== null && c > -40 && c < 150) {
          temperatures.push({ label: label.slice(0, 48), celsius: Math.round(c * 10) / 10 });
        }
      }
    }
  } else if (rawTemps && typeof rawTemps === 'object') {
    for (const [k, v] of Object.entries(rawTemps as Record<string, unknown>)) {
      const c = toFiniteNumber(v);
      if (c !== null && c > -40 && c < 150) {
        temperatures.push({ label: k.slice(0, 48), celsius: Math.round(c * 10) / 10 });
      }
    }
  }
  const singleTemp = toFiniteNumber(root.temperatureC ?? root.cpuTempC ?? root.cpuTemp);
  if (singleTemp !== null && singleTemp > -40 && singleTemp < 150 && !temperatures.some((t) => t.label.toLowerCase().includes('cpu'))) {
    temperatures.unshift({ label: 'CPU / SoC', celsius: Math.round(singleTemp * 10) / 10 });
  }
  if (battery?.temperatureC !== null && battery?.temperatureC !== undefined && !temperatures.some((t) => t.label.toLowerCase().includes('battery'))) {
    temperatures.push({ label: 'Battery', celsius: Math.round(battery.temperatureC * 10) / 10 });
  }

  const diskObj = root.disk && typeof root.disk === 'object'
    ? (root.disk as Record<string, unknown>)
    : root.storage && typeof root.storage === 'object'
      ? (root.storage as Record<string, unknown>)
      : null;
  let disk: TermuxSystemMetrics['disk'] = null;
  if (diskObj) {
    const total = toFiniteNumber(diskObj.totalBytes ?? diskObj.total);
    const used = toFiniteNumber(diskObj.usedBytes ?? diskObj.used);
    const free = toFiniteNumber(diskObj.freeBytes ?? diskObj.free ?? diskObj.availableBytes);
    if (total !== null && total > 0 && (used !== null || free !== null)) {
      const resolvedUsed = used !== null ? used : Math.max(0, total - (free || 0));
      const resolvedFree = free !== null ? free : Math.max(0, total - resolvedUsed);
      disk = {
        totalBytes: total,
        usedBytes: resolvedUsed,
        freeBytes: resolvedFree,
        usedPercent: Math.min(100, Math.max(0, Math.round((resolvedUsed / total) * 1000) / 10)),
        mount: typeof diskObj.mount === 'string' ? diskObj.mount : null,
      };
    }
  }

  const uptimeSeconds = toFiniteNumber(root.uptimeSeconds ?? root.uptime);
  const processUptimeSeconds = toFiniteNumber(root.processUptimeSeconds ?? root.processUptime);

  const hasAnyHardwareData = Boolean(
    loadAvg ||
      cpuUsagePercent !== null ||
      memory ||
      battery ||
      temperatures.length > 0 ||
      disk ||
      uptimeSeconds !== null
  );
  if (!hasAnyHardwareData) return null;

  return {
    available: true,
    source,
    hostname: typeof root.hostname === 'string' ? root.hostname : null,
    platform: typeof root.platform === 'string' ? root.platform : null,
    arch: typeof root.arch === 'string' ? root.arch : null,
    nodeVersion: typeof root.nodeVersion === 'string' ? root.nodeVersion : null,
    uptimeSeconds,
    processUptimeSeconds,
    cpuCores,
    cpuModel,
    cpuUsagePercent,
    loadAvg,
    memory,
    battery,
    temperatures,
    disk,
  };
}

/**
 * Probes both `/health` and (if configured) `/api/system` to gather real Termux phone telemetry.
 * Never fabricates placeholder numbers if hardware telemetry is unavailable.
 */
export async function probeNasAndTermuxTelemetry(config: NasConfig): Promise<{
  health: NasHealthResult;
  termux: TermuxSystemMetrics;
}> {
  const health = await checkNasHealth(config, 4500);

  if (!health.online) {
    return {
      health,
      termux: { available: false, source: 'unavailable', temperatures: [] },
    };
  }

  // First try dedicated authenticated `/api/system` endpoint on the Termux gateway
  if (config.configured) {
    try {
      const sysRes = await fetchWithTimeout(
        `${config.gatewayUrl}/api/system`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
          },
        },
        2500
      );
      if (sysRes.ok) {
        const sysData = (await sysRes.json().catch(() => null)) as Record<string, unknown> | null;
        if (sysData) {
          const parsed = extractTermuxMetrics(sysData, '/api/system');
          if (parsed) {
            return { health, termux: parsed };
          }
        }
      }
    } catch {
      // Optional endpoint not present or timed out; fall back gracefully
    }
  }

  // Second: check whether `/health` itself included hardware fields
  if (health.raw) {
    const fromHealth = extractTermuxMetrics(health.raw, '/health');
    if (fromHealth) {
      return { health, termux: fromHealth };
    }
  }

  return {
    health,
    termux: { available: false, source: 'unavailable', temperatures: [] },
  };
}

/**
 * Uploads a single binary file to any validated folder on the Buffalo NAS Gateway (`POST /api/upload`).
 */
export async function uploadFileToNas(
  config: NasConfig,
  params: {
    file: Blob;
    folder: string;
    filename: string;
    allowAnyFolder?: boolean;
  }
): Promise<NasUploadResult> {
  if (!config.configured) {
    throw new Error('NAS_API_KEY is not configured on the server.');
  }

  const safeFolder = params.allowAnyFolder
    ? normalizeNasRelativePath(params.folder, true)
    : validateNasUploadFolder(params.folder);
  if (safeFolder === null) {
    throw new Error('Invalid NAS upload folder.');
  }
  const safeFilename =
    params.filename === FOLDER_MARKER_FILE ? FOLDER_MARKER_FILE : sanitizeNasFilename(params.filename);

  const form = new FormData();
  if (safeFolder) form.append('folder', safeFolder);
  form.append('filename', safeFilename);
  form.append('file', params.file, safeFilename);

  const res = await fetchWithTimeout(
    `${config.gatewayUrl}/api/upload`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: form,
    },
    90_000
  );

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    const err = new Error('Buffalo NAS Gateway is temporarily unreachable.') as Error & {
      status?: number;
      nasOffline?: boolean;
    };
    err.status = res.status;
    err.nasOffline = true;
    throw err;
  }

  const data = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    filename?: string;
    publicUrl?: string;
    error?: string;
    message?: string;
  };

  if (!res.ok || data.success === false) {
    throw new Error(data.error || data.message || `NAS upload failed (HTTP ${res.status})`);
  }

  const returnedFilename =
    data.filename === FOLDER_MARKER_FILE
      ? FOLDER_MARKER_FILE
      : sanitizeNasFilename(data.filename || safeFilename);
  const relativePath = safeFolder ? `${safeFolder}/${returnedFilename}` : returnedFilename;
  const publicUrl =
    relativePath.split('/').includes('originals')
      ? ''
      : data.publicUrl && typeof data.publicUrl === 'string'
        ? data.publicUrl
        : buildNasPublicUrl(config, relativePath);

  return {
    success: true,
    filename: returnedFilename,
    relativePath,
    publicUrl,
    sizeBytes: params.file.size,
  };
}

export interface NasChunkUploadResult {
  ok: boolean;
  completed: boolean;
  receivedChunks: number;
  totalChunks: number;
  filename?: string;
  relativePath?: string;
  sizeBytes?: number;
}

/**
 * Forwards a single chunk (<= 24 MB) of a large file to the Buffalo NAS Gateway
 * (`POST ${NAS_GATEWAY_URL}/api/upload-chunk`), which reassembles on Termux disk
 * and streams to Buffalo NAS FTP on the final chunk.
 */
export async function uploadChunkToNas(
  config: NasConfig,
  params: {
    uploadId: string;
    chunkIndex: number;
    totalChunks: number;
    totalSize: number;
    folder: string;
    filename: string;
    chunk: Blob;
  }
): Promise<NasChunkUploadResult> {
  if (!config.configured) {
    throw new Error('NAS_API_KEY is not configured on the server.');
  }

  const safeFolder = normalizeNasRelativePath(params.folder, true);
  if (safeFolder === null || hasInternalPreviewSegment(safeFolder)) {
    throw new Error('Invalid NAS upload folder.');
  }
  const safeFilename = sanitizeNasFilename(params.filename);
  if (!safeFilename || isFolderMarkerFile(safeFilename)) {
    throw new Error('Invalid upload filename.');
  }

  const form = new FormData();
  form.append('uploadId', params.uploadId);
  form.append('chunkIndex', String(params.chunkIndex));
  form.append('totalChunks', String(params.totalChunks));
  form.append('totalSize', String(params.totalSize));
  if (safeFolder) form.append('folder', safeFolder);
  form.append('filename', safeFilename);
  form.append('chunk', params.chunk, `${safeFilename}.part${params.chunkIndex}`);

  const isFinalChunk = params.chunkIndex === params.totalChunks - 1;
  const res = await fetchWithTimeout(
    `${config.gatewayUrl}/api/upload-chunk`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: form,
    },
    isFinalChunk ? 180_000 : 90_000
  );

  if (res.status === 404 || res.status === 405 || res.status === 501) {
    const err = new Error(
      'Your Termux NAS Gateway does not have the /api/upload-chunk route yet. Add the snippet below to ~/nas-gateway/server.js to upload files larger than 90 MB.'
    ) as Error & { status?: number; gatewayChunkUnsupported?: boolean };
    err.status = 501;
    err.gatewayChunkUnsupported = true;
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  const data = (
    contentType.includes('application/json') ? await res.json().catch(() => ({})) : {}
  ) as {
    ok?: boolean;
    success?: boolean;
    completed?: boolean;
    receivedChunks?: number;
    totalChunks?: number;
    filename?: string;
    relativePath?: string;
    sizeBytes?: number;
    error?: string;
    message?: string;
  };

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    // If Termux itself returned a JSON error payload (e.g. FTP upload error), surface the real message
    // instead of masking it as a Cloudflare Tunnel offline 503.
    const gatewayMsg = data.error || data.message;
    if (gatewayMsg) {
      throw new Error(`NAS Gateway error: ${gatewayMsg}`);
    }
    const err = new Error('Buffalo NAS Gateway is temporarily unreachable.') as Error & {
      status?: number;
      nasOffline?: boolean;
    };
    err.status = res.status;
    err.nasOffline = true;
    throw err;
  }

  if (!res.ok || data.success === false || data.ok === false) {
    throw new Error(data.error || data.message || `Chunked NAS upload failed (HTTP ${res.status})`);
  }

  const completed = Boolean(data.completed ?? isFinalChunk);
  const returnedFilename = data.filename ? sanitizeNasFilename(data.filename) : safeFilename;
  const relativePath =
    data.relativePath || (safeFolder ? `${safeFolder}/${returnedFilename}` : returnedFilename);

  return {
    ok: true,
    completed,
    receivedChunks: Number(data.receivedChunks ?? params.chunkIndex + 1),
    totalChunks: Number(data.totalChunks ?? params.totalChunks),
    filename: completed ? returnedFilename : undefined,
    relativePath: completed ? relativePath : undefined,
    sizeBytes: completed ? Number(data.sizeBytes ?? params.totalSize) : undefined,
  };
}

/**
 * Creates a folder on the Buffalo NAS by uploading a tiny hidden marker file inside it
 * (compatible with the existing live NAS Gateway `/api/upload` endpoint without requiring server edits).
 */
export async function createNasFolder(config: NasConfig, folderPath: string): Promise<string> {
  const safeFolder = normalizeNasRelativePath(folderPath, false);
  if (!safeFolder) {
    throw new Error('Invalid folder path.');
  }
  const markerBlob = new Blob([`folder:${safeFolder}\n`], { type: 'text/plain' });
  await uploadFileToNas(config, {
    file: markerBlob,
    folder: safeFolder,
    filename: FOLDER_MARKER_FILE,
    allowAnyFolder: true,
  });
  return safeFolder;
}

/**
 * Streams an authenticated file from the Buffalo NAS Gateway
 * (`GET ${NAS_GATEWAY_URL}/api/download/<relativePath>`).
 * Optionally forwards Range headers for smooth HTML5 video playback.
 */
export async function fetchOriginalFromNas(
  config: NasConfig,
  relativePath: string,
  rangeHeader?: string | null
): Promise<Response> {
  if (!config.configured) {
    throw new Error('NAS_API_KEY is not configured on the server.');
  }
  const normalized = normalizeNasRelativePath(relativePath, false);
  if (!normalized) {
    throw new Error('Invalid file path.');
  }

  const encoded = encodePathSegments(normalized);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
  };
  if (rangeHeader) {
    headers.Range = rangeHeader;
  }

  return fetchWithTimeout(
    `${config.gatewayUrl}/api/download/${encoded}`,
    {
      method: 'GET',
      headers,
    },
    60_000
  );
}

function isFtpNotFoundMessage(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('550') ||
    lower.includes('no such file') ||
    lower.includes('not found') ||
    lower.includes('enoent') ||
    lower.includes('failed to change directory') ||
    lower.includes('cannot find')
  );
}

/**
 * Lists files and subfolders inside any NAS folder (`GET ${NAS_GATEWAY_URL}/api/files?path=<folder>`).
 * Supports empty string `""` to list the project root directory.
 */
export async function listNasFolder(config: NasConfig, folderPath: string): Promise<NasFileEntry[]> {
  if (!config.configured) {
    throw new Error('NAS_API_KEY is not configured on the server.');
  }
  const normalizedFolder = normalizeNasRelativePath(folderPath || '', true);
  if (normalizedFolder === null) {
    throw new Error('Invalid NAS folder path.');
  }

  const query = normalizedFolder ? `?path=${encodeURIComponent(normalizedFolder)}` : '';
  const res = await fetchWithTimeout(
    `${config.gatewayUrl}/api/files${query}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
      },
    },
    15_000
  );

  if (res.status === 404) {
    return [];
  }

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    const err = new Error('Buffalo NAS Gateway is temporarily unreachable.') as Error & {
      status?: number;
      nasOffline?: boolean;
    };
    err.status = res.status;
    err.nasOffline = true;
    throw err;
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    // Buffalo NAS FTP returns 550 ("No such file or directory") via HTTP 500 when a folder
    // (such as photo-delivery, drive, or portfolio) has not been initialized with any files yet.
    if (isFtpNotFoundMessage(errText)) {
      return [];
    }
    throw new Error(`Failed to list NAS folder (HTTP ${res.status})${errText ? `: ${errText.slice(0, 140)}` : ''}`);
  }

  const payload = (await res.json().catch(() => [])) as unknown;
  const rawList: unknown[] = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? Array.isArray((payload as Record<string, unknown>).files)
        ? ((payload as Record<string, unknown>).files as unknown[])
        : Array.isArray((payload as Record<string, unknown>).items)
          ? ((payload as Record<string, unknown>).items as unknown[])
          : Array.isArray((payload as Record<string, unknown>).entries)
            ? ((payload as Record<string, unknown>).entries as unknown[])
            : []
      : [];

  const results: NasFileEntry[] = [];
  for (const item of rawList) {
    if (typeof item === 'string') {
      if (isFolderMarkerFile(item)) continue;
      const name = sanitizeNasFilename(item);
      results.push({
        name,
        path: normalizedFolder ? `${normalizedFolder}/${name}` : name,
        size: 0,
        isDirectory: false,
      });
      continue;
    }

    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const isDirectory =
      rec.isDirectory === true ||
      rec.type === 'directory' ||
      rec.type === 'dir' ||
      rec.type === 2;
    const rawName = String(
      rec.name ?? rec.filename ?? (typeof rec.path === 'string' ? rec.path.split('/').pop() : '') ?? ''
    ).trim();
    if (!rawName || rawName === '.' || rawName === '..' || isFolderMarkerFile(rawName)) continue;

    const safeName = sanitizeNasFilename(rawName);
    const size = Math.max(0, Number(rec.size ?? rec.bytes ?? rec.fileSize ?? rec.sizeBytes ?? 0) || 0);
    const modifiedAt =
      typeof rec.modifiedAt === 'string'
        ? rec.modifiedAt
        : typeof rec.rawModifiedAt === 'string'
          ? rec.rawModifiedAt
          : typeof rec.date === 'string'
            ? rec.date
            : null;

    results.push({
      name: safeName,
      path: normalizedFolder ? `${normalizedFolder}/${safeName}` : safeName,
      size,
      isDirectory,
      modifiedAt,
    });
  }

  results.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });

  return results;
}

/**
 * Deletes a single file on the Buffalo NAS Gateway (`DELETE ${NAS_GATEWAY_URL}/api/files`).
 */
export async function deleteFileFromNas(config: NasConfig, relativePath: string): Promise<boolean> {
  if (!config.configured) return false;
  const normalized = normalizeNasRelativePath(relativePath);
  if (!normalized) return false;

  try {
    const res = await fetchWithTimeout(
      `${config.gatewayUrl}/api/files`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ path: normalized }),
      },
      10_000
    );
    // 200/204/404 or FTP 550 ("No such file") are all acceptable cleanup states
    if (res.ok || res.status === 404) return true;
    const errText = await res.text().catch(() => '');
    return isFtpNotFoundMessage(errText);
  } catch {
    return false;
  }
}

/**
 * Deletes multiple NAS files in small concurrency-capped batches (default 3)
 * so large shoots never overwhelm the Buffalo NAS FTP connection limit or time out the Worker.
 */
export async function deleteNasFilesInBatches(
  config: NasConfig,
  relativePaths: string[],
  batchSize = 3
): Promise<{ attempted: number; succeeded: number; failed: number }> {
  const uniquePaths = Array.from(
    new Set(
      relativePaths
        .map((p) => normalizeNasRelativePath(p))
        .filter((p): p is string => Boolean(p))
    )
  );

  let succeeded = 0;
  let failed = 0;
  const safeBatchSize = Math.max(1, Math.min(5, batchSize));

  for (let i = 0; i < uniquePaths.length; i += safeBatchSize) {
    const chunk = uniquePaths.slice(i, i + safeBatchSize);
    const outcomes = await Promise.all(chunk.map((p) => deleteFileFromNas(config, p)));
    for (const ok of outcomes) {
      if (ok) succeeded++;
      else failed++;
    }
  }

  return {
    attempted: uniquePaths.length,
    succeeded,
    failed,
  };
}

export interface NasMoveResult {
  moved: boolean;
  oldPath: string;
  newPath: string;
  name: string;
  isDirectory: boolean;
  movedFilesCount: number;
  skippedSameLocation?: boolean;
}

const gatewayRenameSupportCache = new Map<string, boolean>();

/**
 * Generates a collision-safe filename (e.g. `photo-2.jpg`) when moving files
 * into a folder that already contains a file with the same name.
 */
export function resolveUniqueNasFilename(existingNamesLower: Set<string>, desiredName: string): string {
  const safeDesired = sanitizeNasFilename(desiredName);
  if (!existingNamesLower.has(safeDesired.toLowerCase())) {
    return safeDesired;
  }

  const lastDot = safeDesired.lastIndexOf('.');
  const hasExt = lastDot > 0 && lastDot < safeDesired.length - 1;
  const stem = hasExt ? safeDesired.slice(0, lastDot) : safeDesired;
  const ext = hasExt ? safeDesired.slice(lastDot) : '';

  for (let i = 2; i <= 999; i++) {
    const suffix = `-${i}`;
    const maxStemLen = Math.max(1, 140 - ext.length - suffix.length);
    const candidate = sanitizeNasFilename(`${stem.slice(0, maxStemLen)}${suffix}${ext}`);
    if (!existingNamesLower.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  const tsSuffix = `-${Date.now().toString(36)}`;
  const maxStemLen = Math.max(1, 140 - ext.length - tsSuffix.length);
  return sanitizeNasFilename(`${stem.slice(0, maxStemLen)}${tsSuffix}${ext}`);
}

/**
 * Attempts a fast server-side rename if the NAS gateway supports `POST /api/rename`.
 * Caches unsupported gateways (404/405/501) so bulk moves skip unnecessary probes.
 */
async function tryFastGatewayRename(config: NasConfig, fromPath: string, toPath: string): Promise<boolean> {
  if (gatewayRenameSupportCache.get(config.gatewayUrl) === false) {
    return false;
  }
  try {
    const res = await fetchWithTimeout(
      `${config.gatewayUrl}/api/rename`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: fromPath, to: toPath }),
      },
      4_500
    );
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      gatewayRenameSupportCache.set(config.gatewayUrl, false);
      return false;
    }
    if (!res.ok) return false;
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; success?: boolean };
    if (data.ok === true || data.success === true) {
      gatewayRenameSupportCache.set(config.gatewayUrl, true);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Best-effort migration of a single image's companion `__previews/<name>.webp` file.
 */
async function moveCompanionPreviewOnNas(
  config: NasConfig,
  oldRelativePath: string,
  newRelativePath: string
): Promise<void> {
  const oldPreview = getNasPreviewLocation(oldRelativePath);
  const newPreview = getNasPreviewLocation(newRelativePath);
  if (!oldPreview || !newPreview || oldPreview.previewPath === newPreview.previewPath) return;

  try {
    const previewRes = await fetchOriginalFromNas(config, oldPreview.previewPath, null);
    if (!previewRes.ok) return;
    const blob = await previewRes.blob();
    if (!blob || blob.size === 0) return;
    await uploadFileToNas(config, {
      file: blob,
      folder: newPreview.previewDir,
      filename: newPreview.previewFilename,
      allowAnyFolder: true,
    });
    await deleteFileFromNas(config, oldPreview.previewPath).catch(() => {});
  } catch {
    // Best-effort: never fail the primary move if preview migration fails
  }
}

/**
 * Moves or renames a single file on the Buffalo NAS Gateway.
 * Uses fast `/api/rename` if supported, otherwise safely downloads -> uploads to destination
 * -> verifies -> deletes source, and migrates companion `__previews/<name>.webp` when present.
 */
export async function moveFileOnNas(
  config: NasConfig,
  params: {
    sourcePath: string;
    destinationFolder: string;
    newFilename?: string;
    autoDeduplicate?: boolean;
  }
): Promise<NasMoveResult> {
  if (!config.configured) {
    throw new Error('NAS_API_KEY is not configured on the server.');
  }

  const safeSource = normalizeNasRelativePath(params.sourcePath, false);
  if (!safeSource || hasInternalPreviewSegment(safeSource)) {
    throw new Error('Invalid source file path.');
  }
  const safeDestFolder = normalizeNasRelativePath(params.destinationFolder || '', true);
  if (safeDestFolder === null || hasInternalPreviewSegment(safeDestFolder)) {
    throw new Error('Invalid destination folder path.');
  }

  const sourceFilename = safeSource.split('/').pop() || '';
  const desiredFilename = params.newFilename ? sanitizeNasFilename(params.newFilename) : sanitizeNasFilename(sourceFilename);
  if (!desiredFilename || isFolderMarkerFile(desiredFilename)) {
    throw new Error('Invalid target filename.');
  }

  const initialDestPath = safeDestFolder ? `${safeDestFolder}/${desiredFilename}` : desiredFilename;
  if (initialDestPath === safeSource) {
    return {
      moved: false,
      oldPath: safeSource,
      newPath: safeSource,
      name: desiredFilename,
      isDirectory: false,
      movedFilesCount: 0,
      skippedSameLocation: true,
    };
  }

  // Check destination for collisions so we never silently overwrite an existing file
  const destEntries = await listNasFolder(config, safeDestFolder).catch(() => []);
  const existingNamesLower = new Set(destEntries.map((e) => e.name.toLowerCase()));
  let finalFilename = desiredFilename;

  if (existingNamesLower.has(desiredFilename.toLowerCase())) {
    if (params.autoDeduplicate === false) {
      const err = new Error(`An item named "${desiredFilename}" already exists in this folder.`) as Error & {
        status?: number;
      };
      err.status = 409;
      throw err;
    }
    finalFilename = resolveUniqueNasFilename(existingNamesLower, desiredFilename);
  }

  const finalDestPath = safeDestFolder ? `${safeDestFolder}/${finalFilename}` : finalFilename;
  if (!normalizeNasRelativePath(finalDestPath, false) || hasInternalPreviewSegment(finalDestPath)) {
    throw new Error('Destination path is too deep or invalid.');
  }

  const fastRenamed = await tryFastGatewayRename(config, safeSource, finalDestPath);
  if (!fastRenamed) {
    const upstream = await fetchOriginalFromNas(config, safeSource, null);
    if (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) {
      const err = new Error('Buffalo NAS Gateway is temporarily unreachable.') as Error & {
        status?: number;
        nasOffline?: boolean;
      };
      err.status = upstream.status;
      err.nasOffline = true;
      throw err;
    }
    if (upstream.status === 404) {
      const err = new Error('Source file was not found on the NAS.') as Error & { status?: number };
      err.status = 404;
      throw err;
    }
    if (!upstream.ok) {
      throw new Error(`Unable to read source file from NAS (HTTP ${upstream.status}).`);
    }

    const blob = await upstream.blob();
    await uploadFileToNas(config, {
      file: blob,
      folder: safeDestFolder,
      filename: finalFilename,
      allowAnyFolder: true,
    });
    // Only delete original after destination upload succeeded
    await deleteFileFromNas(config, safeSource);
  }

  // Migrate companion fast preview if applicable
  if (isPreviewableImageName(sourceFilename) || isPreviewableImageName(finalFilename)) {
    await moveCompanionPreviewOnNas(config, safeSource, finalDestPath);
  }

  return {
    moved: true,
    oldPath: safeSource,
    newPath: finalDestPath,
    name: finalFilename,
    isDirectory: false,
    movedFilesCount: 1,
  };
}

/**
 * Moves or renames a NAS folder (and up to 80 nested files/previews) safely.
 * Refuses moving a folder into itself or any of its descendants.
 */
export async function moveDirectoryOnNas(
  config: NasConfig,
  params: {
    sourcePath: string;
    destinationFolder: string;
    newName?: string;
    maxFiles?: number;
  }
): Promise<NasMoveResult> {
  if (!config.configured) {
    throw new Error('NAS_API_KEY is not configured on the server.');
  }

  const safeSource = normalizeNasRelativePath(params.sourcePath, false);
  if (!safeSource || hasInternalPreviewSegment(safeSource)) {
    throw new Error('Invalid source folder path.');
  }
  const safeDestParent = normalizeNasRelativePath(params.destinationFolder || '', true);
  if (safeDestParent === null || hasInternalPreviewSegment(safeDestParent)) {
    throw new Error('Invalid destination folder path.');
  }

  const sourceName = safeSource.split('/').pop() || '';
  const targetName = params.newName ? sanitizeNasFolderSegment(params.newName) : sanitizeNasFolderSegment(sourceName);
  if (!targetName || targetName === NAS_PREVIEW_SUBDIR) {
    throw new Error('Enter a valid folder name (letters, numbers, hyphens).');
  }

  const destPath = safeDestParent ? `${safeDestParent}/${targetName}` : targetName;
  if (!normalizeNasRelativePath(destPath, false) || hasInternalPreviewSegment(destPath)) {
    throw new Error('Destination folder path is too deep or invalid.');
  }

  if (destPath === safeSource) {
    return {
      moved: false,
      oldPath: safeSource,
      newPath: safeSource,
      name: targetName,
      isDirectory: true,
      movedFilesCount: 0,
      skippedSameLocation: true,
    };
  }

  if (destPath.startsWith(`${safeSource}/`)) {
    const err = new Error('Cannot move a folder into itself or one of its subfolders.') as Error & {
      status?: number;
    };
    err.status = 400;
    throw err;
  }

  // Prevent overwriting an existing folder with the same name
  const destSiblings = await listNasFolder(config, safeDestParent).catch(() => []);
  if (destSiblings.some((e) => e.name.toLowerCase() === targetName.toLowerCase())) {
    const err = new Error(`A folder or file named "${targetName}" already exists in the destination.`) as Error & {
      status?: number;
    };
    err.status = 409;
    throw err;
  }

  const maxFiles = Math.max(1, Math.min(80, params.maxFiles ?? 60));
  const filesToMove: Array<{ src: string; relDir: string; filename: string }> = [];
  const subdirsToCreate: string[] = [destPath];
  const dirsToCleanup: string[] = [];

  const collectRecursive = async (dirPath: string, relPrefix: string, depth: number) => {
    if (depth > 4) {
      throw new Error('Folder nesting is too deep to move automatically.');
    }
    const items = await listNasFolder(config, dirPath);
    for (const item of items) {
      if (item.isDirectory) {
        const nextRel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
        subdirsToCreate.push(`${destPath}/${nextRel}`);
        await collectRecursive(item.path, nextRel, depth + 1);
      } else {
        filesToMove.push({
          src: item.path,
          relDir: relPrefix,
          filename: item.name,
        });
        if (filesToMove.length > maxFiles) {
          throw new Error(
            `This folder contains more than ${maxFiles} files. Move files in batches inside the folder first.`
          );
        }
      }
    }
    dirsToCleanup.push(dirPath);
  };

  await collectRecursive(safeSource, '', 0);

  // Create destination root & subdirectories first
  for (const dir of subdirsToCreate) {
    await createNasFolder(config, dir);
  }

  // Move each file (and its companion preview) sequentially
  for (const item of filesToMove) {
    const targetFolder = item.relDir ? `${destPath}/${item.relDir}` : destPath;
    await moveFileOnNas(config, {
      sourcePath: item.src,
      destinationFolder: targetFolder,
      newFilename: item.filename,
      autoDeduplicate: false,
    });
  }

  // Clean up old markers, preview directories, and empty directories bottom-up
  for (const oldDir of dirsToCleanup) {
    const oldPreviewDir = `${oldDir}/${NAS_PREVIEW_SUBDIR}`;
    const leftoverPreviews = await listNasFolder(config, oldPreviewDir).catch(() => []);
    if (leftoverPreviews.length > 0) {
      await deleteNasFilesInBatches(
        config,
        leftoverPreviews.filter((p) => !p.isDirectory).map((p) => p.path),
        3
      );
    }
    await deleteFileFromNas(config, `${oldDir}/.nas_folder`).catch(() => {});
    await deleteFileFromNas(config, oldPreviewDir).catch(() => {});
    await deleteFileFromNas(config, oldDir).catch(() => {});
  }

  return {
    moved: true,
    oldPath: safeSource,
    newPath: destPath,
    name: targetName,
    isDirectory: true,
    movedFilesCount: filesToMove.length,
  };
}

