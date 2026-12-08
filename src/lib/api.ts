import type {
  AdminAuthStatus,
  AdminBookingsResponse,
  AdminGalleryDetailResponse,
  AdminOverviewResponse,
  AnalyticsRangeDays,
  BookingEmailStatus,
  BookingStatus,
  DeliveryGalleryResponse,
  DeliveryScope,
  GalleryViewsAnalyticsResponse,
  HeroLayout,
  NasAlertConfig,
  NasAlertLogItem,
  NasDriveListResponse,
  NasHealthStatus,
  NasShareRecord,
  NasSyncResponse,
  NasTelemetryResponse,
  NasUploadResponse,
  PhotoComment,
  PortfolioItem,
  ProofingGalleryResponse,
  PublicShareListResponse,
  ReactionType,
  WatermarkPreset,
} from '../types';

const SESSION_KEY = 'mwac_session_id';
const CLIENT_NAME_KEY = 'mwac_client_name';

export function getOrCreateSessionId(): string {
  try {
    let existing = localStorage.getItem(SESSION_KEY);
    if (!existing) {
      existing = `sess_${crypto.randomUUID()}`;
      localStorage.setItem(SESSION_KEY, existing);
    }
    return existing;
  } catch {
    return 'sess_fallback';
  }
}

export function getSavedClientName(): string {
  try {
    return localStorage.getItem(CLIENT_NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveClientName(name: string): void {
  try {
    localStorage.setItem(CLIENT_NAME_KEY, name.trim());
  } catch {
    // ignore storage errors
  }
}

export function getGalleryPinToken(slug: string): string {
  try {
    return sessionStorage.getItem(`mwac_pin_${slug}`) || '';
  } catch {
    return '';
  }
}

export function saveGalleryPinToken(slug: string, token: string): void {
  try {
    sessionStorage.setItem(`mwac_pin_${slug}`, token);
  } catch {
    // ignore
  }
}

export function getSharePinToken(token: string): string {
  try {
    return sessionStorage.getItem(`mwac_share_pin_${token}`) || '';
  } catch {
    return '';
  }
}

export function saveSharePinToken(token: string, pinToken: string): void {
  try {
    sessionStorage.setItem(`mwac_share_pin_${token}`, pinToken);
  } catch {
    // ignore
  }
}

// Held exclusively in JS memory (never localStorage or sessionStorage) so Studio Admin
// stays authenticated inside cross-site preview iframes even when third-party cookies are blocked.
let inMemoryAdminToken: string | null = null;

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (inMemoryAdminToken && url.startsWith('/api/') && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAdminToken}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    if (res.status === 401 && url.startsWith('/api/admin/') && !url.startsWith('/api/admin/auth/')) {
      inMemoryAdminToken = null;
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function generateClientHexId(bytes = 10): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function sanitizeClientFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() || 'photo.jpg';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 120);
  return cleaned || 'photo.jpg';
}

export function uploadFileToNasProxy(
  file: Blob,
  folder: string,
  filename: string,
  onProgress?: (percent: number) => void
): Promise<NasUploadResponse> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('folder', folder);
    form.append('filename', filename);
    form.append('file', file, filename);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload', true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    if (inMemoryAdminToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${inMemoryAdminToken}`);
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      let parsed: { error?: string; nasOffline?: boolean } & Partial<NasUploadResponse> = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}');
      } catch {
        // ignore non-JSON body
      }

      if (xhr.status >= 200 && xhr.status < 300 && parsed.success && parsed.key) {
        onProgress?.(100);
        resolve(parsed as NasUploadResponse);
      } else if (xhr.status === 502 || xhr.status === 503 || xhr.status === 504 || parsed.nasOffline) {
        reject(new Error(parsed.error || 'Gallery Temporarily Offline — Buffalo NAS Gateway is unreachable.'));
      } else {
        reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading to NAS gateway'));
    xhr.send(form);
  });
}

export async function fetchPublicNasHealth(): Promise<NasHealthStatus> {
  try {
    return await requestJson<NasHealthStatus>('/api/nas/health');
  } catch {
    return {
      online: false,
      nasConnected: false,
      status: 'unreachable',
      latencyMs: 0,
      itemsInRoot: null,
      mode: 'nas',
    };
  }
}

// ---------------------------------------------------------------------------
// Public & Client Endpoints
// ---------------------------------------------------------------------------

export async function fetchPortfolio(): Promise<PortfolioItem[]> {
  const res = await requestJson<{ items: PortfolioItem[] }>('/api/portfolio');
  return res.items;
}

export interface ListedGalleryItem {
  id: string;
  slug: string;
  title: string;
  clientName: string;
  shootDate: string;
  heroLayout: HeroLayout;
  hasPin: boolean;
  photoCount: number;
  coverUrl: string | null;
}

export async function fetchListedGalleries(): Promise<ListedGalleryItem[]> {
  const res = await requestJson<{ galleries: ListedGalleryItem[] }>('/api/galleries/listed');
  return res.galleries;
}

export async function fetchProofingGallery(slug: string): Promise<ProofingGalleryResponse> {
  const sessionId = getOrCreateSessionId();
  const pinToken = getGalleryPinToken(slug);
  return requestJson<ProofingGalleryResponse>(`/api/galleries/${encodeURIComponent(slug)}`, {
    headers: {
      'X-Session-Id': sessionId,
      ...(pinToken ? { 'X-Gallery-Pin-Token': pinToken } : {}),
    },
  });
}

export async function verifyGalleryPin(slug: string, pin: string): Promise<{ verified: boolean; pinToken?: string }> {
  return requestJson(`/api/galleries/${encodeURIComponent(slug)}/verify-pin`, {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
}

export async function setPhotoReaction(
  photoId: string,
  reaction: ReactionType,
  gallerySlug?: string
): Promise<{ photoId: string; userReaction: ReactionType; likesCount: number; dislikesCount: number }> {
  const pinToken = gallerySlug ? getGalleryPinToken(gallerySlug) : '';
  return requestJson(`/api/photos/${encodeURIComponent(photoId)}/reaction`, {
    method: 'POST',
    headers: pinToken ? { 'X-Gallery-Pin-Token': pinToken } : undefined,
    body: JSON.stringify({ sessionId: getOrCreateSessionId(), reaction }),
  });
}

export async function postPhotoComment(
  photoId: string,
  authorName: string,
  body: string,
  gallerySlug?: string
): Promise<PhotoComment> {
  const pinToken = gallerySlug ? getGalleryPinToken(gallerySlug) : '';
  const res = await requestJson<{ comment: PhotoComment }>(`/api/photos/${encodeURIComponent(photoId)}/comments`, {
    method: 'POST',
    headers: pinToken ? { 'X-Gallery-Pin-Token': pinToken } : undefined,
    body: JSON.stringify({ authorName, body }),
  });
  return res.comment;
}

export async function fetchDeliveryGallery(deliveryToken: string): Promise<DeliveryGalleryResponse> {
  return requestJson<DeliveryGalleryResponse>(`/api/deliver/${encodeURIComponent(deliveryToken)}`, {
    headers: {
      'X-Session-Id': getOrCreateSessionId(),
    },
  });
}

export async function submitBookingInquiry(payload: {
  firstName: string;
  lastName?: string;
  email: string;
  phone?: string;
  shootType?: string;
  preferredDate?: string;
  notes?: string;
  website?: string;
}): Promise<{ id: string; emailStatus: BookingEmailStatus }> {
  return requestJson('/api/bookings', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ---------------------------------------------------------------------------
// Admin Endpoints
// ---------------------------------------------------------------------------

export async function fetchAdminAuthStatus(): Promise<AdminAuthStatus> {
  return requestJson<AdminAuthStatus>('/api/admin/auth/status');
}

export async function setupAdminPassword(password: string): Promise<{ authenticated: boolean }> {
  const res = await requestJson<{ authenticated: boolean; sessionToken?: string }>('/api/admin/auth/setup', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
  if (res.sessionToken) {
    inMemoryAdminToken = res.sessionToken;
  }
  return { authenticated: res.authenticated };
}

export async function loginAdmin(password: string): Promise<{ authenticated: boolean }> {
  const res = await requestJson<{ authenticated: boolean; sessionToken?: string }>('/api/admin/auth/login', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
  if (res.sessionToken) {
    inMemoryAdminToken = res.sessionToken;
  }
  return { authenticated: res.authenticated };
}

export async function logoutAdmin(): Promise<void> {
  try {
    await requestJson('/api/admin/auth/logout', { method: 'POST' });
  } finally {
    inMemoryAdminToken = null;
  }
}

export async function fetchAdminOverview(): Promise<AdminOverviewResponse> {
  return requestJson<AdminOverviewResponse>('/api/admin/overview');
}

export async function fetchAdminNasTelemetry(): Promise<NasTelemetryResponse> {
  return requestJson<NasTelemetryResponse>('/api/admin/nas/telemetry');
}

export async function updateAdminNasAlertConfig(
  payload: Partial<NasAlertConfig>
): Promise<{ alertConfig: NasAlertConfig; emailConfigured: boolean }> {
  return requestJson('/api/admin/nas/alerts/config', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function sendAdminNasTestAlert(): Promise<{
  emailStatus: 'sent' | 'not_configured' | 'failed';
  recipientEmail: string;
  recentAlerts: NasAlertLogItem[];
}> {
  return requestJson('/api/admin/nas/alerts/test', {
    method: 'POST',
  });
}

export async function fetchGalleryViewsAnalytics(
  galleryId: string = 'all',
  days: AnalyticsRangeDays = 30
): Promise<GalleryViewsAnalyticsResponse> {
  const params = new URLSearchParams({
    galleryId: galleryId || 'all',
    days: String(days),
  });
  return requestJson<GalleryViewsAnalyticsResponse>(`/api/admin/analytics/views?${params.toString()}`);
}

export async function createGallery(payload: {
  title: string;
  clientName: string;
  shootDate: string;
  slug: string;
  pin?: string;
  allowProofDownload: boolean;
  isListed: boolean;
  heroLayout: HeroLayout;
  watermarkPreset: WatermarkPreset;
}): Promise<{ id: string; slug: string }> {
  return requestJson('/api/admin/galleries', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminGalleryDetail(id: string): Promise<AdminGalleryDetailResponse> {
  return requestJson<AdminGalleryDetailResponse>(`/api/admin/galleries/${encodeURIComponent(id)}`);
}

export async function updateGallery(
  id: string,
  payload: Partial<{
    title: string;
    clientName: string;
    shootDate: string;
    slug: string;
    pin: string;
    clearPin: boolean;
    allowProofDownload: boolean;
    isListed: boolean;
    heroLayout: HeroLayout;
    heroPhotoIds: string[];
    watermarkPreset: WatermarkPreset;
  }>
): Promise<void> {
  await requestJson(`/api/admin/galleries/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function deleteGallery(
  id: string,
  onProgress?: (remainingPhotos: number) => void
): Promise<void> {
  // Delete in small Worker-safe chunks so large shoots never time out NAS file cleanup
  for (let pass = 0; pass < 200; pass++) {
    const res = await requestJson<{
      deleted?: boolean;
      remainingPhotos?: number;
      deletedPhotos?: number;
    }>(`/api/admin/galleries/${encodeURIComponent(id)}?chunk=1`, { method: 'DELETE' });

    if (typeof res.remainingPhotos === 'number') {
      onProgress?.(res.remainingPhotos);
    }
    if (res.deleted || (res.remainingPhotos ?? 0) <= 0) {
      return;
    }
  }
  throw new Error('Gallery deletion took too many batches — please try again to finish cleanup.');
}

export async function registerGalleryPhoto(
  galleryId: string,
  payload: {
    photoId: string;
    originalFilename: string;
    previewKey: string;
    originalKey: string;
    width: number;
    height: number;
    originalSizeBytes: number;
    previewSizeBytes: number;
    originalBytes?: number;
    previewBytes?: number;
  }
): Promise<{ id: string }> {
  return requestJson(`/api/admin/galleries/${encodeURIComponent(galleryId)}/photos`, {
    method: 'POST',
    body: JSON.stringify({
      ...payload,
      originalBytes: payload.originalBytes ?? payload.originalSizeBytes,
      previewBytes: payload.previewBytes ?? payload.previewSizeBytes,
    }),
  });
}

export async function reorderGalleryPhotos(galleryId: string, photoIds: string[]): Promise<void> {
  await requestJson(`/api/admin/galleries/${encodeURIComponent(galleryId)}/reorder`, {
    method: 'PATCH',
    body: JSON.stringify({ photoIds }),
  });
}

export async function deletePhoto(photoId: string): Promise<void> {
  await requestJson(`/api/admin/photos/${encodeURIComponent(photoId)}`, { method: 'DELETE' });
}

export async function updateDeliveryLink(
  galleryId: string,
  action: 'generate' | 'revoke' | 'scope',
  scope: DeliveryScope
): Promise<{ deliveryToken: string | null; deliveryScope: DeliveryScope }> {
  return requestJson(`/api/admin/galleries/${encodeURIComponent(galleryId)}/delivery`, {
    method: 'POST',
    body: JSON.stringify({ action, scope }),
  });
}

export async function syncPortfolioFromNas(): Promise<NasSyncResponse> {
  return requestJson<NasSyncResponse>('/api/admin/portfolio/sync-nas', {
    method: 'POST',
  });
}

export async function createPortfolioItem(payload: {
  itemId: string;
  clientName?: string;
  location?: string;
  title?: string;
  category?: string;
  year?: string;
  imageKey: string;
  width: number;
  height: number;
  sizeBytes: number;
  priority?: number;
  featured: boolean;
}): Promise<{ id: string }> {
  return requestJson('/api/admin/portfolio', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updatePortfolioItem(
  id: string,
  payload: Partial<{
    clientName: string;
    location: string;
    title: string;
    category: string;
    year: string;
    priority: number;
    featured: boolean;
  }>
): Promise<void> {
  await requestJson(`/api/admin/portfolio/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function deletePortfolioItem(id: string): Promise<void> {
  await requestJson(`/api/admin/portfolio/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchAdminBookings(): Promise<AdminBookingsResponse> {
  return requestJson<AdminBookingsResponse>('/api/admin/bookings');
}

export async function updateBookingStatus(id: string, status: BookingStatus): Promise<void> {
  await requestJson(`/api/admin/bookings/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function deleteBooking(id: string): Promise<void> {
  await requestJson(`/api/admin/bookings/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Admin NAS Cloud Drive & Shared Event Link Endpoints
// ---------------------------------------------------------------------------

export async function fetchAdminNasFiles(folderPath = ''): Promise<NasDriveListResponse> {
  const qs = folderPath ? `?path=${encodeURIComponent(folderPath)}` : '';
  return requestJson<NasDriveListResponse>(`/api/admin/nas/files${qs}`);
}

export async function createAdminNasFolder(parentPath: string, name: string): Promise<{ path: string; name: string }> {
  return requestJson('/api/admin/nas/folders', {
    method: 'POST',
    body: JSON.stringify({ parentPath, name }),
  });
}

export function uploadAdminNasFile(
  file: Blob,
  folder: string,
  filename: string,
  onProgress?: (percent: number) => void,
  previewBlob?: Blob | null
): Promise<{
  success: boolean;
  filename: string;
  path: string;
  sizeBytes: number;
  hasPreview?: boolean;
  previewSizeBytes?: number;
  storage?: 'nas' | 'local';
}> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('folder', folder);
    form.append('filename', filename);
    form.append('file', file, filename);
    if (previewBlob && previewBlob.size > 0) {
      form.append('preview', previewBlob, 'preview.webp');
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/admin/nas/upload', true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    if (inMemoryAdminToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${inMemoryAdminToken}`);
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      let parsed: {
        error?: string;
        nasOffline?: boolean;
        success?: boolean;
        filename?: string;
        path?: string;
        sizeBytes?: number;
        hasPreview?: boolean;
        previewSizeBytes?: number;
        storage?: 'nas' | 'local';
      } = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}');
      } catch {
        // ignore
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed.success) {
        onProgress?.(100);
        resolve({
          success: true,
          filename: parsed.filename || filename,
          path: parsed.path || (folder ? `${folder}/${filename}` : filename),
          sizeBytes: parsed.sizeBytes ?? file.size,
          hasPreview: parsed.hasPreview,
          previewSizeBytes: parsed.previewSizeBytes,
          storage: parsed.storage,
        });
      } else {
        reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading to NAS Drive'));
    xhr.send(form);
  });
}

export async function uploadAdminNasPreview(
  originalPath: string,
  previewBlob: Blob
): Promise<{ success: boolean; previewPath: string; sizeBytes: number }> {
  const form = new FormData();
  form.append('path', originalPath);
  form.append('preview', previewBlob, 'preview.webp');

  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (inMemoryAdminToken) {
    headers.Authorization = `Bearer ${inMemoryAdminToken}`;
  }

  const res = await fetch('/api/admin/nas/preview', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: form,
  });
  const parsed = (await res.json().catch(() => ({}))) as {
    error?: string;
    success?: boolean;
    previewPath?: string;
    sizeBytes?: number;
  };
  if (!res.ok || !parsed.success) {
    throw new Error(parsed.error || `Preview upload failed (${res.status})`);
  }
  return {
    success: true,
    previewPath: parsed.previewPath || '',
    sizeBytes: parsed.sizeBytes ?? previewBlob.size,
  };
}

export async function deleteAdminNasEntry(path: string, isDirectory: boolean): Promise<void> {
  await requestJson('/api/admin/nas/files', {
    method: 'DELETE',
    body: JSON.stringify({ path, isDirectory }),
  });
}

export async function moveAdminNasEntry(payload: {
  path: string;
  isDirectory?: boolean;
  destinationFolder: string;
  newName?: string;
  autoDeduplicate?: boolean;
}): Promise<{
  ok: boolean;
  moved: boolean;
  oldPath: string;
  newPath: string;
  name: string;
  isDirectory: boolean;
  movedFilesCount: number;
  skippedSameLocation?: boolean;
}> {
  return requestJson('/api/admin/nas/move', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminNasShares(): Promise<NasShareRecord[]> {
  const res = await requestJson<{ shares: NasShareRecord[] }>('/api/admin/nas/shares');
  return res.shares;
}

export async function createAdminNasShare(payload: {
  rootPath: string;
  title: string;
  description?: string;
  allowUploads?: boolean;
  maxFileMb?: number;
  maxTotalMb?: number;
  pin?: string;
  expiresAt?: string;
  createFolder?: boolean;
}): Promise<NasShareRecord> {
  const res = await requestJson<{ share: NasShareRecord }>('/api/admin/nas/shares', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.share;
}

export async function updateAdminNasShare(
  id: string,
  payload: Partial<{
    title: string;
    description: string;
    allowUploads: boolean;
    maxFileMb: number;
    maxTotalMb: number;
    pin: string;
    clearPin: boolean;
    expiresAt: string | null;
    regenerateToken: boolean;
    resetQuota: boolean;
  }>
): Promise<NasShareRecord> {
  const res = await requestJson<{ share: NasShareRecord }>(`/api/admin/nas/shares/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return res.share;
}

export async function deleteAdminNasShare(id: string): Promise<void> {
  await requestJson(`/api/admin/nas/shares/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Public Shared Event Portal Endpoints (/share/:token)
// ---------------------------------------------------------------------------

export async function fetchPublicShare(token: string, subPath = ''): Promise<PublicShareListResponse> {
  const pinToken = getSharePinToken(token);
  const qs = subPath ? `?path=${encodeURIComponent(subPath)}` : '';
  return requestJson<PublicShareListResponse>(`/api/share/${encodeURIComponent(token)}${qs}`, {
    headers: {
      ...(pinToken ? { 'X-Share-Pin-Token': pinToken } : {}),
    },
  });
}

export async function verifyPublicSharePin(
  token: string,
  pin: string
): Promise<{ verified: boolean; pinToken?: string }> {
  return requestJson(`/api/share/${encodeURIComponent(token)}/verify-pin`, {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
}

export async function createPublicShareFolder(
  token: string,
  name: string
): Promise<{ subPath: string; name: string }> {
  const pinToken = getSharePinToken(token);
  return requestJson(`/api/share/${encodeURIComponent(token)}/folders`, {
    method: 'POST',
    headers: {
      ...(pinToken ? { 'X-Share-Pin-Token': pinToken } : {}),
    },
    body: JSON.stringify({ name }),
  });
}

export function uploadPublicShareFile(
  token: string,
  file: Blob,
  subPath: string,
  filename: string,
  onProgress?: (percent: number) => void,
  previewBlob?: Blob | null
): Promise<{
  success: boolean;
  filename: string;
  subPath: string;
  sizeBytes: number;
  hasPreview?: boolean;
  totalUploadedBytes: number;
  remainingBytes: number;
}> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('subPath', subPath);
    form.append('filename', filename);
    form.append('file', file, filename);
    if (previewBlob && previewBlob.size > 0) {
      form.append('preview', previewBlob, 'preview.webp');
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/share/${encodeURIComponent(token)}/upload`, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    const pinToken = getSharePinToken(token);
    if (pinToken) {
      xhr.setRequestHeader('X-Share-Pin-Token', pinToken);
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      let parsed: {
        error?: string;
        success?: boolean;
        filename?: string;
        subPath?: string;
        sizeBytes?: number;
        hasPreview?: boolean;
        totalUploadedBytes?: number;
        remainingBytes?: number;
      } = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}');
      } catch {
        // ignore
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed.success) {
        onProgress?.(100);
        resolve({
          success: true,
          filename: parsed.filename || filename,
          subPath: parsed.subPath || filename,
          sizeBytes: parsed.sizeBytes ?? file.size,
          hasPreview: parsed.hasPreview,
          totalUploadedBytes: parsed.totalUploadedBytes ?? 0,
          remainingBytes: parsed.remainingBytes ?? 0,
        });
      } else {
        reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading file'));
    xhr.send(form);
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}
