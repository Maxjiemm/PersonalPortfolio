import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Battery,
  FolderOpen,
  HardDrive,
  Images,
  Inbox,
  LineChart as LineChartIcon,
  Loader2,
  Lock,
  LogOut,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  createGallery,
  deleteGallery,
  fetchAdminAuthStatus,
  fetchAdminGalleryDetail,
  fetchAdminOverview,
  loginAdmin,
  logoutAdmin,
  setupAdminPassword,
} from '../lib/api';
import type {
  AdminAuthStatus,
  AdminGalleryDetailResponse,
  AdminOverviewResponse,
  BookingInquiry,
  GallerySummary,
  HeroLayout,
  WatermarkPreset,
} from '../types';
import { AdminBookingsView } from '../components/admin/AdminBookingsView';
import { AdminGalleryWorkspace } from '../components/admin/AdminGalleryWorkspace';
import {
  BatchPhotoQueue,
  createStagedPhotoItems,
  revokeStagedPhotoUrls,
  runGalleryBatchUpload,
  type StagedPhotoItem,
} from '../components/admin/BatchPhotoQueue';
import { BatteryDischargeHistoryChart } from '../components/admin/BatteryDischargeHistoryChart';
import { GalleryAnalyticsView } from '../components/admin/GalleryAnalyticsView';
import { SiteAnalyticsView } from '../components/admin/SiteAnalyticsView';
import { NasDriveManager } from '../components/admin/NasDriveManager';
import { PortfolioManager } from '../components/admin/PortfolioManager';
import { StudioAdminNasBadge } from '../components/admin/StudioAdminNasBadge';
import { useToast } from '../components/Toast';

type AdminSection = 'galleries' | 'drive' | 'bookings' | 'analytics' | 'battery' | 'portfolio';

function buildSlugPreview(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function AdminDashboardPage() {
  const { showToast } = useToast();

  const [authStatus, setAuthStatus] = useState<AdminAuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmInput, setConfirmInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [section, setSection] = useState<AdminSection>('galleries');
  const [analyticsTab, setAnalyticsTab] = useState<'site' | 'galleries'>('site');
  const [analyticsGalleryId, setAnalyticsGalleryId] = useState<string>('all');
  const [gallerySearch, setGallerySearch] = useState('');
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [unreadBookingsCount, setUnreadBookingsCount] = useState(0);
  const [selectedGalleryId, setSelectedGalleryId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<AdminGalleryDetailResponse | null>(null);

  // Create Gallery Modal State
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newClient, setNewClient] = useState('');
  const [newDate, setNewDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newSlug, setNewSlug] = useState('');
  const [newPin, setNewPin] = useState('');
  const [newHeroLayout, setNewHeroLayout] = useState<HeroLayout>('triptych');
  const [newWatermarkPreset, setNewWatermarkPreset] = useState<WatermarkPreset>('lower-third');
  const [newAllowProofDownload, setNewAllowProofDownload] = useState(true);
  const [newIsListed, setNewIsListed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createStagedPhotos, setCreateStagedPhotos] = useState<StagedPhotoItem[]>([]);
  const createStagedPhotosRef = useRef<StagedPhotoItem[]>([]);
  const [createdPendingGalleryId, setCreatedPendingGalleryId] = useState<string | null>(null);
  const [createdPendingGallerySlug, setCreatedPendingGallerySlug] = useState<string | null>(null);

  // Delete Gallery Confirmation Modal State (for sidebar quick-delete)
  const [deleteTarget, setDeleteTarget] = useState<GallerySummary | null>(null);
  const [deletingTarget, setDeletingTarget] = useState(false);

  useEffect(() => {
    createStagedPhotosRef.current = createStagedPhotos;
  }, [createStagedPhotos]);

  useEffect(() => {
    return () => {
      revokeStagedPhotoUrls(createStagedPhotosRef.current);
    };
  }, []);

  const loadOverview = useCallback(async (preferredGalleryId?: string | null) => {
    const data = await fetchAdminOverview();
    setOverview(data);
    setUnreadBookingsCount(data.unreadBookingsCount ?? 0);

    const targetId =
      preferredGalleryId !== undefined && preferredGalleryId !== null
        ? data.galleries.some((g) => g.id === preferredGalleryId)
          ? preferredGalleryId
          : data.galleries[0]?.id || null
        : preferredGalleryId === null
          ? data.galleries[0]?.id || null
          : selectedGalleryId && data.galleries.some((g) => g.id === selectedGalleryId)
            ? selectedGalleryId
            : data.galleries[0]?.id || null;

    setSelectedGalleryId(targetId);
    if (targetId) {
      const detail = await fetchAdminGalleryDetail(targetId);
      setSelectedDetail(detail);
    } else {
      setSelectedDetail(null);
    }
  }, [selectedGalleryId]);

  const checkAuth = useCallback(async () => {
    setAuthLoading(true);
    try {
      const status = await fetchAdminAuthStatus();
      setAuthStatus(status);
      if (status.authenticated) {
        await loadOverview();
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to reach studio API');
    } finally {
      setAuthLoading(false);
    }
  }, [loadOverview]);

  useEffect(() => {
    checkAuth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectGallery = async (id: string) => {
    setSelectedGalleryId(id);
    try {
      const detail = await fetchAdminGalleryDetail(id);
      setSelectedDetail(detail);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load gallery', 'error');
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);
    try {
      if (authStatus?.needsSetup) {
        if (passwordInput.length < 8) {
          throw new Error('Password must be at least 8 characters.');
        }
        if (passwordInput !== confirmInput) {
          throw new Error('Passwords do not match.');
        }
        await setupAdminPassword(passwordInput);
        showToast('Studio admin password configured', 'success');
      } else {
        await loginAdmin(passwordInput);
        showToast('Signed in to Studio Admin', 'success');
      }
      setPasswordInput('');
      setConfirmInput('');
      const nextStatus = await fetchAdminAuthStatus();
      setAuthStatus(nextStatus);
      await loadOverview();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await logoutAdmin();
    setOverview(null);
    setSelectedDetail(null);
    setSelectedGalleryId(null);
    const nextStatus = await fetchAdminAuthStatus();
    setAuthStatus(nextStatus);
    showToast('Signed out', 'default');
  };

  const resetCreateModal = useCallback(() => {
    setCreateOpen(false);
    setNewTitle('');
    setNewClient('');
    setNewDate(new Date().toISOString().slice(0, 10));
    setNewSlug('');
    setNewPin('');
    setCreatedPendingGalleryId(null);
    setCreatedPendingGallerySlug(null);
    setCreateStagedPhotos((prev) => {
      revokeStagedPhotoUrls(prev);
      return [];
    });
  }, []);

  const handleAddCreatePhotos = (fileList: FileList | File[]) => {
    const next = createStagedPhotoItems(fileList);
    if (next.length === 0) {
      showToast('Please select image files (JPG, PNG, or WebP)', 'error');
      return;
    }
    setCreateStagedPhotos((prev) => [...prev, ...next]);
  };

  const handleRemoveCreatePhoto = (id: string) => {
    setCreateStagedPhotos((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) revokeStagedPhotoUrls([target]);
      return prev.filter((i) => i.id !== id);
    });
  };

  const handleClearCreatePhotos = () => {
    setCreateStagedPhotos((prev) => {
      revokeStagedPhotoUrls(prev);
      return [];
    });
  };

  const handleCreateGalleryFromBooking = (booking: BookingInquiry) => {
    const fullName = [booking.firstName, booking.lastName].filter(Boolean).join(' ');
    const suggestedTitle = booking.shootType ? `${fullName} — ${booking.shootType}` : `${fullName} Shoot`;
    resetCreateModal();
    setNewClient(fullName);
    setNewTitle(suggestedTitle);
    setNewDate(booking.preferredDate || new Date().toISOString().slice(0, 10));
    setNewSlug('');
    setSection('galleries');
    setCreateOpen(true);
  };

  const uploadCreateModalQueue = async (galleryId: string, gallerySlug: string) => {
    const snapshot = createStagedPhotosRef.current;
    const pending = snapshot.filter((i) => i.stage === 'ready' || i.stage === 'error');
    if (pending.length === 0) {
      resetCreateModal();
      await loadOverview(galleryId);
      return;
    }

    const { succeeded, failed } = await runGalleryBatchUpload({
      galleryId,
      gallerySlug,
      items: snapshot,
      watermarkPreset: newWatermarkPreset,
      onUpdateItem: (id, patch) => {
        setCreateStagedPhotos((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
      },
    });

    if (failed === 0) {
      showToast(
        `Gallery ready with ${succeeded} ${succeeded === 1 ? 'photo' : 'photos'} uploaded`,
        'success'
      );
      resetCreateModal();
      await loadOverview(galleryId);
    } else {
      showToast(
        `Gallery created (${succeeded} uploaded, ${failed} failed). Retry failed photos below or open the gallery.`,
        'error'
      );
      await loadOverview(galleryId);
    }
  };

  const handleCreateGallery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      let targetGalleryId = createdPendingGalleryId;
      let targetGallerySlug = createdPendingGallerySlug;
      if (!targetGalleryId || !targetGallerySlug) {
        const autoSlug =
          newSlug.trim() ||
          newTitle
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        const created = await createGallery({
          title: newTitle.trim(),
          clientName: newClient.trim(),
          shootDate: newDate,
          slug: autoSlug,
          pin: newPin.trim() || undefined,
          allowProofDownload: newAllowProofDownload,
          isListed: newIsListed,
          heroLayout: newHeroLayout,
          watermarkPreset: newWatermarkPreset,
        });
        targetGalleryId = created.id;
        targetGallerySlug = created.slug;
        setCreatedPendingGalleryId(created.id);
        setCreatedPendingGallerySlug(created.slug);
      }

      if (createStagedPhotosRef.current.length > 0) {
        await uploadCreateModalQueue(targetGalleryId, targetGallerySlug);
      } else {
        resetCreateModal();
        showToast('Client gallery created', 'success');
        await loadOverview(targetGalleryId);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create gallery', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRetryCreateUploads = async () => {
    if (!createdPendingGalleryId || !createdPendingGallerySlug || creating) return;
    setCreating(true);
    try {
      await uploadCreateModalQueue(createdPendingGalleryId, createdPendingGallerySlug);
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDeleteTarget = async () => {
    if (!deleteTarget) return;
    setDeletingTarget(true);
    try {
      const deletingId = deleteTarget.id;
      await deleteGallery(deletingId);
      setDeleteTarget(null);
      showToast('Client gallery and stored media deleted', 'success');
      await loadOverview(selectedGalleryId === deletingId ? null : selectedGalleryId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete gallery', 'error');
    } finally {
      setDeletingTarget(false);
    }
  };

  const filteredSidebarGalleries = useMemo(() => {
    const list = overview?.galleries || [];
    const q = gallerySearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (g) =>
        g.title.toLowerCase().includes(q) ||
        g.clientName.toLowerCase().includes(q) ||
        g.slug.toLowerCase().includes(q)
    );
  }, [overview?.galleries, gallerySearch]);

  const effectiveNewSlug = buildSlugPreview(newSlug.trim() || newTitle);

  if (authLoading) {
    return (
      <div className="mx-auto flex min-h-[65vh] max-w-md items-center justify-center px-5">
        <p className="text-sm text-[#6E685F] dark:text-[#9A958C]">Loading studio session…</p>
      </div>
    );
  }

  // Admin Login / First-Run Setup Gate
  if (!authStatus?.authenticated) {
    const isSetup = Boolean(authStatus?.needsSetup);
    return (
      <div className="mx-auto flex min-h-[72vh] max-w-md flex-col items-center justify-center px-5 py-16">
        <div className="w-full border border-[#E6E0D6] bg-[#FAF8F5] p-8 dark:border-[#26262A] dark:bg-[#141416]">
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[#E6E0D6] dark:border-[#26262A]">
            <Lock className="h-4 w-4 text-[#181715] dark:text-[#F5F3EE]" />
          </div>

          <h1 className="mt-5 font-serif text-3xl font-normal text-[#181715] dark:text-[#F5F3EE]">
            {isSetup ? 'Claim Studio Admin Access' : 'Studio Admin Sign In'}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
            {isSetup
              ? 'No ADMIN_PASSWORD secret is set yet. Choose a studio password below to secure this preview (automatically overridden if you set ADMIN_PASSWORD in Cloudflare or environment secrets).'
              : 'Sign in with your studio password to manage client galleries, uploads, delivery links, and your public portfolio.'}
          </p>

          <form onSubmit={handleAuthSubmit} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="admin-password-input"
                className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
              >
                {isSetup ? 'Create Studio Password (min. 8 characters)' : 'Admin Password'}
              </label>
              <input
                id="admin-password-input"
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                required
                autoFocus
                className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3.5 text-sm text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
              />
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="admin-password-confirm"
                  className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
                >
                  Confirm Studio Password
                </label>
                <input
                  id="admin-password-confirm"
                  type="password"
                  value={confirmInput}
                  onChange={(e) => setConfirmInput(e.target.value)}
                  required
                  className="mt-1.5 h-11 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3.5 text-sm text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
                />
              </div>
            )}

            {authError && <p className="text-xs text-[#9F4A54] dark:text-[#E18993]">{authError}</p>}

            <button
              type="submit"
              disabled={authSubmitting}
              className="h-11 w-full rounded-lg bg-[#181715] text-xs font-semibold tracking-wide text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
            >
              {authSubmitting ? 'Signing in…' : isSetup ? 'Save Password & Enter Studio' : 'Enter Studio Dashboard'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const usedBytes = overview?.storageUsedBytes || 0;
  const nasStatus = overview?.nas;

  return (
    <div className="min-h-[calc(100vh-4rem)] pb-20">
      {/* Admin Studio Workspace Header with Dedicated StudioAdminNasBadge Telemetry Trigger */}
      <section className="border-b border-[#E6E0D6] bg-[#F3EFE9]/50 dark:border-[#26262A] dark:bg-[#111113]">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-6 px-5 py-7 sm:px-8 lg:flex-row lg:items-center">
          <div>
            <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">max_with_a_camera · Studio Dashboard</p>
            <h1 className="mt-1 font-serif text-3xl font-normal text-[#181715] sm:text-4xl dark:text-[#F5F3EE]">
              Gallery, Portfolio &amp; NAS Cloud Control
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Dedicated Studio Admin NAS & Termux Telemetry Header Component */}
            <StudioAdminNasBadge overviewNas={nasStatus} storageUsedBytes={usedBytes} />

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#DCD5CA] px-3.5 text-xs font-medium text-[#181715] whitespace-nowrap shrink-0 transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </section>

      {/* Main Studio Content */}
      <div className="mx-auto max-w-7xl px-5 pt-8 sm:px-8">
        {/* Top Section Switcher */}
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F3EFE9] p-1 dark:bg-[#141416]">
            <button
              type="button"
              onClick={() => setSection('galleries')}
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                section === 'galleries'
                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Client Galleries ({overview?.galleries.length || 0})</span>
            </button>

            <button
              type="button"
              onClick={() => setSection('drive')}
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                section === 'drive'
                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
              }`}
            >
              <HardDrive className="h-3.5 w-3.5" />
              <span>NAS Drive</span>
            </button>

            <button
              type="button"
              onClick={() => setSection('bookings')}
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                section === 'bookings'
                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
              }`}
            >
              <Inbox className="h-3.5 w-3.5" />
              <span>
                Bookings
                {unreadBookingsCount > 0 ? ` (${unreadBookingsCount} new)` : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSection('analytics')}
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                section === 'analytics'
                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
              }`}
            >
              <LineChartIcon className="h-3.5 w-3.5" />
              <span>Analytics</span>
            </button>

            <button
              type="button"
              onClick={() => setSection('battery')}
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                section === 'battery'
                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
              }`}
            >
              <Battery className="h-3.5 w-3.5" />
              <span>Battery Drain</span>
            </button>

            <button
              type="button"
              onClick={() => setSection('portfolio')}
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                section === 'portfolio'
                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
              }`}
            >
              <Images className="h-3.5 w-3.5" />
              <span>Portfolio Showcase ({overview?.portfolio.length || 0})</span>
            </button>
          </div>

          {section === 'galleries' && (
            <button
              type="button"
              onClick={() => {
                resetCreateModal();
                setCreateOpen(true);
              }}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] whitespace-nowrap shrink-0 transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Client Gallery</span>
            </button>
          )}
        </div>

        {/* Client Galleries Workspace */}
        {section === 'galleries' ? (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Left Gallery List Sidebar */}
            <aside className="space-y-2.5 lg:col-span-3">
              {overview && overview.galleries.length > 0 && (
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6E685F] dark:text-[#9A958C]" />
                  <input
                    type="text"
                    value={gallerySearch}
                    onChange={(e) => setGallerySearch(e.target.value)}
                    placeholder="Filter galleries…"
                    aria-label="Filter client galleries"
                    className="h-9 w-full rounded-lg border border-[#E6E0D6] bg-[#FAF8F5] pr-8 pl-8.5 text-xs text-[#181715] placeholder:text-[#6E685F]/75 focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#111113] dark:text-[#F5F3EE] dark:placeholder:text-[#9A958C]/70 dark:focus:border-[#F5F3EE]"
                  />
                  {gallerySearch && (
                    <button
                      type="button"
                      onClick={() => setGallerySearch('')}
                      aria-label="Clear gallery search"
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              )}

              {!overview || overview.galleries.length === 0 ? (
                <div className="border border-[#E6E0D6] p-5 text-center text-xs text-[#6E685F] dark:border-[#26262A] dark:text-[#9A958C]">
                  No client galleries yet. Create your first gallery above.
                </div>
              ) : filteredSidebarGalleries.length === 0 ? (
                <div className="border border-[#E6E0D6] p-5 text-center text-xs text-[#6E685F] dark:border-[#26262A] dark:text-[#9A958C]">
                  No galleries match &ldquo;{gallerySearch}&rdquo;.
                </div>
              ) : (
                filteredSidebarGalleries.map((g) => {
                  const active = g.id === selectedGalleryId;
                  return (
                    <div
                      key={g.id}
                      className={`group relative border transition-colors ${
                        active
                          ? 'border-[#181715] bg-[#F3EFE9]/80 dark:border-[#F5F3EE] dark:bg-[#1A1A1E]'
                          : 'border-[#E6E0D6] bg-[#FAF8F5] hover:border-[#181715]/35 dark:border-[#26262A] dark:bg-[#111113] dark:hover:border-[#F5F3EE]/30'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectGallery(g.id)}
                        className="flex w-full flex-col p-4 pr-10 text-left"
                      >
                        <span className="font-serif text-lg font-medium leading-snug text-[#181715] dark:text-[#F5F3EE]">
                          {g.title}
                        </span>
                        <span className="mt-0.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
                          {g.clientName} · {g.shootDate}
                        </span>
                        <div className="mt-2.5 flex items-center justify-between font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                          <span>
                            {g.photoCount} photos · {g.viewCount ?? 0} views
                          </span>
                          <span>
                            {g.likedPhotoCount} liked
                          </span>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(g);
                        }}
                        title={`Delete ${g.title}`}
                        aria-label={`Delete gallery ${g.title}`}
                        className="absolute top-3 right-2.5 inline-flex h-7 w-7 items-center justify-center rounded-md text-[#6E685F]/75 transition-colors hover:bg-[#9F4A54]/12 hover:text-[#9F4A54] sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 dark:text-[#9A958C]/75 dark:hover:bg-[#9F4A54]/20 dark:hover:text-[#E18993]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </aside>

            {/* Right Active Gallery Detail Workspace */}
            <div className="lg:col-span-9">
              {selectedDetail ? (
                <AdminGalleryWorkspace
                  detail={selectedDetail}
                  onRefresh={() => loadOverview(selectedDetail.gallery.id)}
                  onDeleted={() => loadOverview(null)}
                  onOpenAnalytics={(galleryId) => {
                    setAnalyticsGalleryId(galleryId);
                    setAnalyticsTab('galleries');
                    setSection('analytics');
                  }}
                />
              ) : (
                <div className="flex min-h-[340px] flex-col items-center justify-center border border-[#E6E0D6] p-10 text-center dark:border-[#26262A]">
                  <p className="font-serif text-2xl text-[#181715] dark:text-[#F5F3EE]">Select or create a gallery</p>
                  <p className="mt-2 max-w-sm text-xs text-[#6E685F] dark:text-[#9A958C]">
                    Upload shoots with automated Canvas watermarking, customize hero grids, review client notes, and
                    issue clean delivery links.
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : section === 'drive' ? (
          <NasDriveManager />
        ) : section === 'bookings' ? (
          <AdminBookingsView
            onCountChange={setUnreadBookingsCount}
            onCreateGalleryFromBooking={handleCreateGalleryFromBooking}
          />
        ) : section === 'analytics' ? (
          <div className="space-y-6">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#F3EFE9] p-1 dark:bg-[#141416]">
              <button
                type="button"
                aria-pressed={analyticsTab === 'site'}
                onClick={() => setAnalyticsTab('site')}
                className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  analyticsTab === 'site'
                    ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                    : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                }`}
              >
                Site Overview
              </button>
              <button
                type="button"
                aria-pressed={analyticsTab === 'galleries'}
                onClick={() => setAnalyticsTab('galleries')}
                className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  analyticsTab === 'galleries'
                    ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                    : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                }`}
              >
                Gallery Views
              </button>
            </div>

            {analyticsTab === 'site' ? (
              <SiteAnalyticsView />
            ) : (
              <GalleryAnalyticsView
                galleries={overview?.galleries || []}
                initialGalleryId={analyticsGalleryId}
                onManageGallery={(galleryId) => {
                  setSection('galleries');
                  void handleSelectGallery(galleryId);
                }}
              />
            )}
          </div>
        ) : section === 'battery' ? (
          <BatteryDischargeHistoryChart />
        ) : (
          <PortfolioManager items={overview?.portfolio || []} onRefresh={() => loadOverview()} />
        )}
      </div>

      {/* Create New Client Gallery Modal (with Optional Batch Photo Upload) */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            onClick={() => {
              if (!creating) resetCreateModal();
            }}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Create new client gallery"
            className="relative z-10 max-h-[90vh] w-full max-w-2xl overflow-y-auto border border-[#E6E0D6] bg-[#FAF8F5] p-6 shadow-2xl dark:border-[#26262A] dark:bg-[#141416]"
          >
            <div className="flex items-center justify-between border-b border-[#E6E0D6] pb-4 dark:border-[#26262A]">
              <h2 className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                Create Client Gallery
              </h2>
              <button
                type="button"
                disabled={creating}
                onClick={resetCreateModal}
                aria-label="Close modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#6E685F] hover:bg-[#EFEAE2] disabled:opacity-40 dark:text-[#9A958C] dark:hover:bg-[#222226]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateGallery} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Photoshoot Title
                  </label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(createdPendingGalleryId) || creating}
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g. Autumn Portrait Session"
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-60 dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">Client Name</label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(createdPendingGalleryId) || creating}
                    value={newClient}
                    onChange={(e) => setNewClient(e.target.value)}
                    placeholder="e.g. Elena & Jonas"
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-60 dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">Shoot Date</label>
                  <input
                    type="date"
                    disabled={Boolean(createdPendingGalleryId) || creating}
                    value={newDate}
                    onChange={(e) => setNewDate(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-60 dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Custom URL Slug
                  </label>
                  <input
                    type="text"
                    disabled={Boolean(createdPendingGalleryId) || creating}
                    value={newSlug}
                    onChange={(e) => setNewSlug(e.target.value)}
                    placeholder={effectiveNewSlug || 'auto-generated-from-title'}
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-xs text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-60 dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  />
                  {effectiveNewSlug && (
                    <p className="mt-1 truncate font-mono text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                      Link: /g/{effectiveNewSlug}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">Hero Grid Layout</label>
                  <select
                    disabled={Boolean(createdPendingGalleryId) || creating}
                    value={newHeroLayout}
                    onChange={(e) => setNewHeroLayout(e.target.value as HeroLayout)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-60 dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  >
                    <option value="single">Single Full-Bleed (1 Image)</option>
                    <option value="split">Editorial Split (2 Images)</option>
                    <option value="triptych">Triptych Feature (3 Images)</option>
                    <option value="quad">Quad Mosaic (4 Images)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Watermark Preset
                  </label>
                  <select
                    disabled={creating}
                    value={newWatermarkPreset}
                    onChange={(e) => setNewWatermarkPreset(e.target.value as WatermarkPreset)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-60 dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  >
                    <option value="lower-third">Lower-Third Editorial Signature (Default)</option>
                    <option value="centered">Centered Horizontal Wordmark</option>
                    <option value="diagonal">Diagonal Repeating Pattern</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                  Optional Client Access PIN
                </label>
                <input
                  type="password"
                  disabled={Boolean(createdPendingGalleryId) || creating}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  placeholder="Leave blank for link-only access"
                  className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-xs text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-60 dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                />
              </div>

              <div className="flex flex-wrap gap-6 pt-1">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#181715] dark:text-[#F5F3EE]">
                  <input
                    type="checkbox"
                    disabled={Boolean(createdPendingGalleryId) || creating}
                    checked={newAllowProofDownload}
                    onChange={(e) => setNewAllowProofDownload(e.target.checked)}
                    className="h-4 w-4 accent-[#181715] dark:accent-[#F5F3EE]"
                  />
                  <span>Allow watermarked proof downloads</span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#181715] dark:text-[#F5F3EE]">
                  <input
                    type="checkbox"
                    disabled={Boolean(createdPendingGalleryId) || creating}
                    checked={newIsListed}
                    onChange={(e) => setNewIsListed(e.target.checked)}
                    className="h-4 w-4 accent-[#181715] dark:accent-[#F5F3EE]"
                  />
                  <span>List in Client Galleries directory</span>
                </label>
              </div>

              {/* Optional Initial Batch Photo Upload */}
              <div className="border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                <div className="mb-2.5 flex items-baseline justify-between gap-2">
                  <p className="text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
                    Initial Photos <span className="font-normal text-[#6E685F] dark:text-[#9A958C]">(optional)</span>
                  </p>
                  <span className="text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                    Batch-upload right as the gallery is created
                  </span>
                </div>

                <BatchPhotoQueue
                  items={createStagedPhotos}
                  uploading={creating}
                  compact
                  onAddFiles={handleAddCreatePhotos}
                  onRemoveItem={handleRemoveCreatePhoto}
                  onClearAll={handleClearCreatePhotos}
                  onRetryFailed={createdPendingGalleryId ? () => void handleRetryCreateUploads() : undefined}
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                {createdPendingGalleryId ? (
                  <>
                    <button
                      type="button"
                      disabled={creating}
                      onClick={resetCreateModal}
                      className="h-10 rounded-lg border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] disabled:opacity-45 dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                    >
                      Open Gallery Anyway
                    </button>
                    <button
                      type="button"
                      disabled={creating}
                      onClick={() => void handleRetryCreateUploads()}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                    >
                      {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>{creating ? 'Retrying…' : 'Retry Pending Uploads'}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={creating}
                      onClick={resetCreateModal}
                      className="h-10 rounded-lg border border-[#DCD5CA] px-4 text-xs text-[#181715] disabled:opacity-45 dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={creating}
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                    >
                      {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>
                        {creating
                          ? createStagedPhotos.length > 0
                            ? 'Creating & Uploading…'
                            : 'Creating…'
                          : createStagedPhotos.length > 0
                            ? `Create & Upload ${createStagedPhotos.length} ${
                                createStagedPhotos.length === 1 ? 'Photo' : 'Photos'
                              }`
                            : 'Create Gallery'}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Client Gallery Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            onClick={() => {
              if (!deletingTarget) setDeleteTarget(null);
            }}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm gallery deletion"
            className="relative z-10 w-full max-w-md border border-[#E6E0D6] bg-[#FAF8F5] p-6 shadow-2xl dark:border-[#26262A] dark:bg-[#141416]"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                  Delete Client Gallery?
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                  Permanently removes <strong className="text-[#181715] dark:text-[#F5F3EE]">{deleteTarget.title}</strong>
                  {deleteTarget.clientName ? ` (${deleteTarget.clientName})` : ''} along with all{' '}
                  {deleteTarget.photoCount} {deleteTarget.photoCount === 1 ? 'photo' : 'photos'}, client likes,
                  comments, and stored Buffalo NAS files. This cannot be undone.
                </p>
              </div>
              <button
                type="button"
                disabled={deletingTarget}
                onClick={() => setDeleteTarget(null)}
                aria-label="Close confirmation"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#6E685F] hover:bg-[#EFEAE2] disabled:opacity-40 dark:text-[#9A958C] dark:hover:bg-[#222226]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
              <button
                type="button"
                disabled={deletingTarget}
                onClick={() => setDeleteTarget(null)}
                className="h-10 rounded-lg border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] disabled:opacity-40 dark:border-[#2C2C32] dark:text-[#F5F3EE]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingTarget}
                onClick={() => void handleConfirmDeleteTarget()}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#9F4A54] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#843841] disabled:opacity-50"
              >
                {deletingTarget ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                <span>{deletingTarget ? 'Deleting…' : 'Delete Gallery'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
