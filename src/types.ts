export type HeroLayout = 'single' | 'split' | 'triptych' | 'quad';

export type WatermarkPreset = 'lower-third' | 'centered' | 'diagonal';

export type DeliveryScope = 'liked' | 'all';

export type ReactionType = 'like' | 'dislike' | null;

export interface PhotoComment {
  id: string;
  photoId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface ProofingPhoto {
  id: string;
  galleryId: string;
  originalFilename: string;
  previewUrl: string;
  width: number;
  height: number;
  sortOrder: number;
  likesCount: number;
  dislikesCount: number;
  userReaction: ReactionType;
  comments: PhotoComment[];
  isSeeded?: boolean;
}

export interface AdminPhoto extends ProofingPhoto {
  previewKey: string;
  originalKey: string;
  originalSizeBytes: number;
  previewSizeBytes: number;
}

export interface DeliveryPhoto {
  id: string;
  galleryId: string;
  originalFilename: string;
  originalUrl: string;
  previewUrl: string;
  width: number;
  height: number;
  originalSizeBytes: number;
  sortOrder: number;
}

export interface GallerySummary {
  id: string;
  slug: string;
  title: string;
  clientName: string;
  shootDate: string;
  heroLayout: HeroLayout;
  heroPhotoIds: string[];
  hasPin: boolean;
  allowProofDownload: boolean;
  isListed: boolean;
  watermarkPreset: WatermarkPreset;
  deliveryToken: string | null;
  deliveryScope: DeliveryScope;
  photoCount: number;
  likedPhotoCount: number;
  commentCount: number;
  viewCount?: number;
  lastViewedAt?: string | null;
  storageBytes: number;
  coverUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProofingGalleryResponse {
  requiresPin: boolean;
  gallery: {
    id: string;
    slug: string;
    title: string;
    clientName: string;
    shootDate: string;
    heroLayout: HeroLayout;
    heroPhotoIds: string[];
    allowProofDownload: boolean;
    watermarkPreset: WatermarkPreset;
  };
  photos: ProofingPhoto[];
}

export interface DeliveryGalleryResponse {
  gallery: {
    id: string;
    slug: string;
    title: string;
    clientName: string;
    shootDate: string;
    heroLayout: HeroLayout;
    heroPhotoIds: string[];
    deliveryScope: DeliveryScope;
  };
  photos: DeliveryPhoto[];
}

export interface PortfolioItem {
  id: string;
  title: string;
  clientName: string;
  category: string;
  location: string;
  year: string;
  imageUrl: string;
  imageKey: string;
  width: number;
  height: number;
  sizeBytes: number;
  sortOrder: number;
  priority: number;
  featured: boolean;
  isSeeded?: boolean;
}

export interface AdminAuthStatus {
  authenticated: boolean;
  needsSetup: boolean;
  envPasswordConfigured: boolean;
}

export interface NasHealthStatus {
  online: boolean;
  nasConnected: boolean;
  status: string;
  latencyMs: number;
  itemsInRoot: number | null;
  mode: 'nas' | 'local';
  httpStatus?: number | null;
  error?: string;
}

export interface NasOverviewStatus {
  gatewayUrl: string;
  projectName: string;
  configured: boolean;
  online: boolean;
  nasConnected: boolean;
  latencyMs: number;
  mode: 'nas' | 'local';
}

export interface StorageBreakdown {
  totalBytes?: number;
  originalsBytes: number;
  previewsBytes: number;
  portfolioBytes: number;
  galleryCount?: number;
  photoCount?: number;
  portfolioCount?: number;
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

export type NasAlertSeverity = 'info' | 'warning' | 'critical';

export interface NasAlertConfig {
  enabled: boolean;
  recipientEmail: string;
  lowBatteryPercent: number;
  criticalBatteryPercent: number;
  notifyWhenUnplugged: boolean;
  tempWarningC: number;
  tempCriticalC: number;
  cpuWarningPercent: number;
  memoryWarningPercent: number;
  diskWarningPercent: number;
  notifyOnNasOffline: boolean;
  cooldownMinutes: number;
}

export interface NasActiveAlert {
  code: string;
  severity: NasAlertSeverity;
  title: string;
  message: string;
  metricValue: string;
  thresholdLabel: string;
  shouldEmail: boolean;
}

export interface NasAlertLogItem {
  id: string;
  code: string;
  severity: NasAlertSeverity;
  title: string;
  message: string;
  emailStatus: 'sent' | 'not_configured' | 'failed' | 'cooldown';
  createdAt: string;
}

export interface BatteryEstimate {
  remainingMinutes: number;
  estimatedEmptyAt: string;
  drainRatePctPerHour: number;
  source: 'huber' | 'learned' | 'baseline';
  sampleCount: number;
  sampleMinutes: number;
  unpluggedSince: string | null;
}

export interface BatteryDischargeHistoryPoint {
  tMs: number;
  ratePctPerHour: number;
  batteryPct: number;
  sampleCount: number;
  sessionStartedAtMs: number;
}

export interface NasTelemetryResponse {
  gatewayUrl: string;
  projectName: string;
  configured: boolean;
  mode: 'nas' | 'local';
  health: NasHealthStatus;
  termux: TermuxSystemMetrics;
  storage: Required<StorageBreakdown>;
  batteryEstimate?: BatteryEstimate | null;
  batteryDischargeHistory?: BatteryDischargeHistoryPoint[];
  alerts?: NasActiveAlert[];
  alertConfig?: NasAlertConfig;
  emailConfigured?: boolean;
  recentAlerts?: NasAlertLogItem[];
  checkedAt: string;
}

export interface NasUploadResponse {
  success: boolean;
  filename: string;
  key: string;
  publicUrl: string;
  sizeBytes: number;
  storage?: 'nas' | 'local';
}

export interface NasSyncResponse {
  imported: number;
  relinked?: number;
  updatedSizes?: number;
  skipped: number;
  totalFound: number;
}

export interface AdminOverviewResponse {
  storageUsedBytes: number;
  storageBreakdown?: StorageBreakdown;
  nas?: NasOverviewStatus;
  unreadBookingsCount?: number;
  galleries: GallerySummary[];
  portfolio: PortfolioItem[];
}

export interface AdminGalleryDetailResponse {
  gallery: GallerySummary;
  photos: AdminPhoto[];
}

export type AnalyticsRangeDays = 7 | 14 | 30 | 90;

export interface GalleryViewSeriesPoint {
  date: string;
  label: string;
  views: number;
  uniqueVisitors: number;
}

export interface GalleryViewBreakdownItem {
  galleryId: string;
  slug: string;
  title: string;
  clientName: string;
  shootDate: string;
  photoCount: number;
  likedPhotoCount: number;
  totalViews: number;
  viewsInRange: number;
  uniqueVisitors: number;
  lastViewedAt: string | null;
}

export interface GalleryViewsAnalyticsResponse {
  days: AnalyticsRangeDays;
  selectedGalleryId: string;
  summary: {
    viewsInRange: number;
    totalViews: number;
    uniqueVisitors: number;
    lastViewedAt: string | null;
  };
  series: GalleryViewSeriesPoint[];
  byGallery: GalleryViewBreakdownItem[];
}

export type BookingStatus = 'new' | 'replied' | 'booked' | 'archived';

export type BookingEmailStatus = 'sent' | 'not_configured' | 'failed';

export interface BookingInquiry {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  shootType: string;
  preferredDate: string;
  notes: string;
  status: BookingStatus;
  emailStatus: BookingEmailStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AdminBookingsResponse {
  bookings: BookingInquiry[];
  unreadCount: number;
  emailConfigured: boolean;
  notifyEmail: string;
}

export type NasDriveEntryKind = 'folder' | 'image' | 'video' | 'document' | 'other';

export interface NasShareRecord {
  id: string;
  token: string;
  title: string;
  description: string;
  rootPath: string;
  allowUploads: boolean;
  maxFileMb: number;
  maxTotalMb: number;
  totalUploadedBytes: number;
  remainingBytes: number;
  hasPin: boolean;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NasDriveEntry {
  name: string;
  path: string;
  size: number;
  isDirectory: boolean;
  modifiedAt: string | null;
  kind: NasDriveEntryKind;
  previewUrl: string | null;
  hasPreview?: boolean;
  streamUrl: string | null;
  downloadUrl: string | null;
  share: NasShareRecord | null;
}

export interface NasDriveListResponse {
  currentPath: string;
  entries: NasDriveEntry[];
  shares: NasShareRecord[];
  currentFolderShare: NasShareRecord | null;
  storageMode: 'nas' | 'local';
}

export interface PublicShareInfo {
  token: string;
  title: string;
  description: string;
  allowUploads: boolean;
  maxFileMb: number;
  maxTotalMb: number;
  totalUploadedBytes: number;
  remainingBytes: number;
  hasPin: boolean;
  expiresAt: string | null;
}

export interface PublicShareEntry {
  name: string;
  subPath: string;
  size: number;
  isDirectory: boolean;
  modifiedAt: string | null;
  kind: NasDriveEntryKind;
  previewUrl: string | null;
  hasPreview?: boolean;
  streamUrl: string | null;
  downloadUrl: string | null;
}

export interface PublicShareListResponse {
  requiresPin: boolean;
  share: PublicShareInfo;
  currentPath: string;
  entries: PublicShareEntry[];
  subfolders: Array<{ name: string; subPath: string }>;
}

export interface SiteAnalyticsDailyPoint {
  date: string;
  label: string;
  visits: number;
  uniqueVisitors: number;
  errors: number;
}

export interface SiteAnalyticsPageItem {
  path: string;
  section: string;
  label: string;
  visits: number;
  uniqueVisitors: number;
  sharePct: number;
}

export interface SiteAnalyticsCountryItem {
  code: string;
  name: string;
  visits: number;
  uniqueVisitors: number;
  sharePct: number;
}

export interface SiteAnalyticsErrorItem {
  path: string;
  statusCode: number;
  errorKind: string;
  count: number;
  lastOccurredAt: string;
}

export interface SiteAnalyticsResponse {
  rangeDays: AnalyticsRangeDays;
  summary: {
    totalVisits: number;
    uniqueVisitors: number;
    totalErrors: number;
    busiestDay: { date: string; label: string; visits: number } | null;
    countriesCount: number;
    topCountry: { code: string; name: string; visits: number } | null;
  };
  daily: SiteAnalyticsDailyPoint[];
  pages: SiteAnalyticsPageItem[];
  countries: SiteAnalyticsCountryItem[];
  recentErrors: SiteAnalyticsErrorItem[];
}

