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

export interface AdminOverviewResponse {
  storageUsedBytes: number;
  storageQuotaBytes: number;
  unreadBookingsCount?: number;
  galleries: GallerySummary[];
  portfolio: PortfolioItem[];
}

export interface AdminGalleryDetailResponse {
  gallery: GallerySummary;
  photos: AdminPhoto[];
}

export interface PresignUploadResponse {
  photoId: string;
  previewKey: string;
  originalKey: string;
  previewUploadUrl: string;
  originalUploadUrl: string;
}

export interface PresignPortfolioUploadResponse {
  itemId: string;
  imageKey: string;
  uploadUrl: string;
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
