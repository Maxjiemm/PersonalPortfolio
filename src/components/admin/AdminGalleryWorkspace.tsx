import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  GripVertical,
  Heart,
  Link2,
  Loader2,
  MessageSquare,
  RefreshCw,
  Save,
  ShieldOff,
  ThumbsDown,
  Trash2,
} from 'lucide-react';
import {
  deleteGallery,
  deletePhoto,
  formatBytes,
  reorderGalleryPhotos,
  updateDeliveryLink,
  updateGallery,
} from '../../lib/api';
import { exportStandaloneGallerySite, type ZipProgress } from '../../lib/exportSite';
import type {
  AdminGalleryDetailResponse,
  AdminPhoto,
  DeliveryScope,
  HeroLayout,
  WatermarkPreset,
} from '../../types';
import { EditorialImage } from '../WatermarkFrame';
import { useToast } from '../Toast';
import {
  BatchPhotoQueue,
  createStagedPhotoItems,
  revokeStagedPhotoUrls,
  runGalleryBatchUpload,
  type StagedPhotoItem,
} from './BatchPhotoQueue';
import { HeroLayoutPicker } from './HeroLayoutPicker';

interface AdminGalleryWorkspaceProps {
  detail: AdminGalleryDetailResponse;
  onRefresh: () => Promise<void>;
  onDeleted: () => Promise<void>;
  onOpenAnalytics?: (galleryId: string) => void;
}

type WorkspaceTab = 'photos' | 'hero' | 'feedback';
type FeedbackFilter = 'all' | 'liked' | 'disliked' | 'commented';

export function AdminGalleryWorkspace({ detail, onRefresh, onDeleted, onOpenAnalytics }: AdminGalleryWorkspaceProps) {
  const { showToast } = useToast();
  const { gallery, photos } = detail;

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('photos');

  // Editable Settings State
  const [title, setTitle] = useState(gallery.title);
  const [clientName, setClientName] = useState(gallery.clientName);
  const [shootDate, setShootDate] = useState(gallery.shootDate);
  const [slug, setSlug] = useState(gallery.slug);
  const [heroLayout, setHeroLayout] = useState<HeroLayout>(gallery.heroLayout);
  const [heroPhotoIds, setHeroPhotoIds] = useState<string[]>(gallery.heroPhotoIds);
  const [allowProofDownload, setAllowProofDownload] = useState(gallery.allowProofDownload);
  const [isListed, setIsListed] = useState(gallery.isListed);
  const [watermarkPreset, setWatermarkPreset] = useState<WatermarkPreset>(gallery.watermarkPreset);
  const [newPin, setNewPin] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Batch Staging & Upload Queue State
  const [stagedQueue, setStagedQueue] = useState<StagedPhotoItem[]>([]);
  const stagedQueueRef = useRef<StagedPhotoItem[]>([]);
  const [uploading, setUploading] = useState(false);

  // Drag-and-Drop Reorder State
  const [orderedPhotos, setOrderedPhotos] = useState<AdminPhoto[]>(photos);
  const [draggedId, setDraggedId] = useState<string | null>(null);

  // Delivery & Export State
  const [deliveryScope, setDeliveryScope] = useState<DeliveryScope>(gallery.deliveryScope);
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  const [exportProgress, setExportProgress] = useState<ZipProgress | null>(null);
  const [exporting, setExporting] = useState(false);
  const [confirmDeleteGallery, setConfirmDeleteGallery] = useState(false);
  const [deletingGallery, setDeletingGallery] = useState(false);

  // Feedback Filter
  const [feedbackFilter, setFeedbackFilter] = useState<FeedbackFilter>('all');

  useEffect(() => {
    stagedQueueRef.current = stagedQueue;
  }, [stagedQueue]);

  // Revoke staged object URLs on unmount
  useEffect(() => {
    return () => {
      revokeStagedPhotoUrls(stagedQueueRef.current);
    };
  }, []);

  // Clear staged queue when switching to a different gallery
  useEffect(() => {
    setStagedQueue((prev) => {
      revokeStagedPhotoUrls(prev);
      return [];
    });
  }, [gallery.id]);

  // Sync local state when gallery prop updates
  useEffect(() => {
    setTitle(gallery.title);
    setClientName(gallery.clientName);
    setShootDate(gallery.shootDate);
    setSlug(gallery.slug);
    setHeroLayout(gallery.heroLayout);
    setHeroPhotoIds(gallery.heroPhotoIds);
    setAllowProofDownload(gallery.allowProofDownload);
    setIsListed(gallery.isListed);
    setWatermarkPreset(gallery.watermarkPreset);
    setDeliveryScope(gallery.deliveryScope);
    setOrderedPhotos(photos);
    setConfirmDeleteGallery(false);
  }, [gallery, photos]);

  const baseOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const proofingUrl = `${baseOrigin}/g/${gallery.slug}`;
  const deliveryUrl = gallery.deliveryToken ? `${baseOrigin}/deliver/${gallery.deliveryToken}` : '';

  const likedPhotos = useMemo(() => orderedPhotos.filter((p) => p.likesCount > 0), [orderedPhotos]);

  const filteredFeedbackPhotos = useMemo(() => {
    if (feedbackFilter === 'liked') return orderedPhotos.filter((p) => p.likesCount > 0);
    if (feedbackFilter === 'disliked') return orderedPhotos.filter((p) => p.dislikesCount > 0);
    if (feedbackFilter === 'commented') return orderedPhotos.filter((p) => p.comments.length > 0);
    return orderedPhotos;
  }, [orderedPhotos, feedbackFilter]);

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast(`${label} copied to clipboard`, 'success');
    } catch {
      showToast('Clipboard blocked by browser', 'error');
    }
  };

  const handleAddStagedFiles = (fileList: FileList | File[]) => {
    const nextItems = createStagedPhotoItems(fileList);
    if (nextItems.length === 0) {
      showToast('Please select image files (JPG, PNG, or WebP)', 'error');
      return;
    }
    setStagedQueue((prev) => [...prev, ...nextItems]);
  };

  const handleRemoveStagedItem = (id: string) => {
    setStagedQueue((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) revokeStagedPhotoUrls([target]);
      return prev.filter((i) => i.id !== id);
    });
  };

  const handleClearStagedQueue = () => {
    setStagedQueue((prev) => {
      revokeStagedPhotoUrls(prev);
      return [];
    });
  };

  // Batch Upload Pipeline: Canvas Watermark WebP + Sequential NAS Upload Proxy
  const executeBatchUpload = async () => {
    const snapshot = stagedQueueRef.current;
    const pendingCount = snapshot.filter((i) => i.stage === 'ready' || i.stage === 'error').length;
    if (pendingCount === 0 || uploading) return;

    setUploading(true);
    const { succeeded, failed } = await runGalleryBatchUpload({
      galleryId: gallery.id,
      gallerySlug: gallery.slug,
      items: snapshot,
      watermarkPreset,
      onUpdateItem: (id, patch) => {
        setStagedQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
      },
    });
    setUploading(false);

    if (succeeded > 0) {
      showToast(
        failed > 0
          ? `Uploaded ${succeeded} ${succeeded === 1 ? 'photo' : 'photos'}; ${failed} failed`
          : `Uploaded & watermarked ${succeeded} ${succeeded === 1 ? 'photo' : 'photos'}`,
        failed > 0 ? 'error' : 'success'
      );
      await onRefresh();
    } else if (failed > 0) {
      showToast(`Failed to upload ${failed} ${failed === 1 ? 'photo' : 'photos'}`, 'error');
    }

    if (failed === 0 && succeeded > 0) {
      setStagedQueue((prev) => {
        revokeStagedPhotoUrls(prev);
        return [];
      });
    }
  };

  const hasUnsavedSettings = useMemo(() => {
    const heroChanged =
      heroPhotoIds.length !== gallery.heroPhotoIds.length ||
      heroPhotoIds.some((id, idx) => id !== gallery.heroPhotoIds[idx]);
    return (
      title !== gallery.title ||
      clientName !== gallery.clientName ||
      shootDate !== gallery.shootDate ||
      slug !== gallery.slug ||
      heroLayout !== gallery.heroLayout ||
      heroChanged ||
      allowProofDownload !== gallery.allowProofDownload ||
      isListed !== gallery.isListed ||
      watermarkPreset !== gallery.watermarkPreset ||
      newPin.trim().length > 0
    );
  }, [
    allowProofDownload,
    clientName,
    gallery.allowProofDownload,
    gallery.clientName,
    gallery.heroLayout,
    gallery.heroPhotoIds,
    gallery.isListed,
    gallery.shootDate,
    gallery.slug,
    gallery.title,
    gallery.watermarkPreset,
    heroLayout,
    heroPhotoIds,
    isListed,
    newPin,
    shootDate,
    slug,
    title,
    watermarkPreset,
  ]);

  // Drag-and-Drop & Button Reorder Handlers
  const handleDragStart = (id: string) => setDraggedId(id);

  const persistPhotoOrder = async (next: AdminPhoto[]) => {
    setOrderedPhotos(next);
    try {
      await reorderGalleryPhotos(
        gallery.id,
        next.map((p) => p.id)
      );
      showToast('Gallery order saved', 'success');
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save order', 'error');
    }
  };

  const handleDropOnPhoto = async (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      return;
    }
    const fromIdx = orderedPhotos.findIndex((p) => p.id === draggedId);
    const toIdx = orderedPhotos.findIndex((p) => p.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const next = [...orderedPhotos];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setDraggedId(null);
    await persistPhotoOrder(next);
  };

  const handleMovePhoto = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= orderedPhotos.length) return;
    const next = [...orderedPhotos];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    await persistPhotoOrder(next);
  };

  const handleDeleteSinglePhoto = async (photoId: string) => {
    try {
      await deletePhoto(photoId);
      setOrderedPhotos((prev) => prev.filter((p) => p.id !== photoId));
      showToast('Photo removed from gallery and storage', 'success');
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete photo', 'error');
    }
  };

  const handleSaveSettings = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSavingSettings(true);
    try {
      await updateGallery(gallery.id, {
        title,
        clientName,
        shootDate,
        slug,
        heroLayout,
        heroPhotoIds,
        allowProofDownload,
        isListed,
        watermarkPreset,
        ...(newPin.trim() ? { pin: newPin.trim() } : {}),
      });
      setNewPin('');
      showToast('Gallery settings saved', 'success');
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save settings', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleClearPin = async () => {
    try {
      await updateGallery(gallery.id, { clearPin: true });
      showToast('Client access PIN removed', 'success');
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to remove PIN', 'error');
    }
  };

  const handleDeliveryAction = async (action: 'generate' | 'revoke' | 'scope', nextScope: DeliveryScope) => {
    setDeliveryBusy(true);
    try {
      await updateDeliveryLink(gallery.id, action, nextScope);
      setDeliveryScope(nextScope);
      showToast(
        action === 'revoke'
          ? 'Clean delivery link revoked'
          : action === 'generate'
            ? 'New clean delivery link generated'
            : 'Delivery scope updated',
        'success'
      );
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update delivery link', 'error');
    } finally {
      setDeliveryBusy(false);
    }
  };

  const handleCopyLightroomFilenames = () => {
    if (likedPhotos.length === 0) {
      showToast('No liked photos to copy yet', 'error');
      return;
    }
    // Adobe Lightroom Library Filter accepts comma-separated filenames
    const formatted = likedPhotos.map((p) => p.originalFilename).join(', ');
    copyText(formatted, `${likedPhotos.length} Lightroom filenames`);
  };

  const handleExportStandalone = async () => {
    if (exporting) return;
    setExporting(true);
    setExportProgress({ completed: 0, total: orderedPhotos.length, percent: 5, currentFile: 'Preparing backup…' });
    try {
      await exportStandaloneGallerySite(gallery, orderedPhotos, (p) => setExportProgress(p));
      showToast('Standalone static gallery site exported', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setExporting(false);
      window.setTimeout(() => setExportProgress(null), 2000);
    }
  };

  const handleDeleteEntireGallery = async () => {
    setDeletingGallery(true);
    try {
      await deleteGallery(gallery.id);
      showToast('Gallery and stored media deleted', 'success');
      await onDeleted();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete gallery', 'error');
      setDeletingGallery(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Gallery Header Summary */}
      <div className="flex flex-col justify-between gap-4 border-b border-[#E6E0D6] pb-5 lg:flex-row lg:items-end dark:border-[#26262A]">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
            <span>{gallery.clientName}</span>
            <span aria-hidden="true">·</span>
            <span>{gallery.shootDate}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{orderedPhotos.length} photos</span>
            <span aria-hidden="true">·</span>
            {onOpenAnalytics ? (
              <button
                type="button"
                onClick={() => onOpenAnalytics(gallery.id)}
                className="inline-flex items-center gap-1 font-mono tabular-nums underline-offset-4 hover:text-[#181715] hover:underline dark:hover:text-[#F5F3EE]"
              >
                <Eye className="h-3 w-3" />
                <span>{gallery.viewCount ?? 0} views</span>
              </button>
            ) : (
              <span className="font-mono tabular-nums">{gallery.viewCount ?? 0} views</span>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatBytes(gallery.storageBytes)}</span>
          </div>
          <h2 className="mt-1.5 font-serif text-3xl font-normal text-[#181715] dark:text-[#F5F3EE]">
            {gallery.title}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => copyText(proofingUrl, 'Proofing link')}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#DCD5CA] px-3.5 text-xs font-medium text-[#181715] whitespace-nowrap shrink-0 transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Copy Proofing Link</span>
          </button>
          <Link
            to={`/g/${gallery.slug}`}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] whitespace-nowrap shrink-0 transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
          >
            <span>Open Proofing</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
          {!confirmDeleteGallery ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteGallery(true)}
              title="Delete gallery and stored files"
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#9F4A54]/40 px-3 text-xs font-medium text-[#8A2F3A] whitespace-nowrap shrink-0 transition-colors hover:bg-[#9F4A54] hover:text-white dark:text-[#E18993]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5 rounded-lg border border-[#9F4A54]/40 bg-[#9F4A54]/8 p-1">
              <button
                type="button"
                disabled={deletingGallery}
                onClick={() => setConfirmDeleteGallery(false)}
                className="h-8 rounded-md px-2.5 text-xs text-[#181715] hover:bg-[#EFEAE2] disabled:opacity-45 dark:text-[#F5F3EE] dark:hover:bg-[#222226]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingGallery}
                onClick={handleDeleteEntireGallery}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#9F4A54] px-3 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#843841] disabled:opacity-50"
              >
                {deletingGallery ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                <span>{deletingGallery ? 'Deleting…' : 'Confirm Delete'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F3EFE9] p-1 dark:bg-[#141416]">
        {(
          [
            ['photos', `Photos & Upload (${orderedPhotos.length})`],
            ['hero', 'Hero Layout & Settings'],
            ['feedback', `Client Feedback & Delivery (${likedPhotos.length} liked)`],
          ] as Array<[WorkspaceTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`rounded-md px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === key
                ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: Bulk Drag-and-Drop Uploader + Reorderable Photo Grid */}
      {activeTab === 'photos' && (
        <div className="space-y-6">
          {/* Watermark Preset Bar + Dropzone */}
          <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#111113]">
            <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h3 className="text-sm font-semibold text-[#181715] dark:text-[#F5F3EE]">
                  Bulk Upload &amp; Browser-Side Watermarking
                </h3>
                <p className="mt-0.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
                  Automatically renders watermarked 1600px WebP proofs alongside untouched private originals.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label
                  htmlFor="upload-watermark-preset"
                  className="text-xs text-[#6E685F] whitespace-nowrap dark:text-[#9A958C]"
                >
                  Watermark:
                </label>
                <select
                  id="upload-watermark-preset"
                  value={watermarkPreset}
                  onChange={async (e) => {
                    const nextPreset = e.target.value as WatermarkPreset;
                    setWatermarkPreset(nextPreset);
                    await updateGallery(gallery.id, { watermarkPreset: nextPreset });
                    showToast('Watermark preset updated', 'success');
                  }}
                  className="h-9 rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                >
                  <option value="lower-third">Lower-Third Editorial Signature (Default)</option>
                  <option value="centered">Centered Horizontal Wordmark</option>
                  <option value="diagonal">Diagonal Repeating Pattern</option>
                </select>
              </div>
            </div>

            <BatchPhotoQueue
              items={stagedQueue}
              uploading={uploading}
              onAddFiles={handleAddStagedFiles}
              onRemoveItem={handleRemoveStagedItem}
              onClearAll={handleClearStagedQueue}
              onStartUpload={() => void executeBatchUpload()}
              onRetryFailed={() => void executeBatchUpload()}
            />
          </div>

          {/* Drag-and-Drop Photo Grid */}
          <div>
            <div className="mb-3 flex items-center justify-between text-xs text-[#6E685F] dark:text-[#9A958C]">
              <span>Drag cards to reorder gallery sequence</span>
              <span className="font-mono tabular-nums">{orderedPhotos.length} frames</span>
            </div>

            {orderedPhotos.length === 0 ? (
              <div className="border border-[#E6E0D6] py-12 text-center text-sm text-[#6E685F] dark:border-[#26262A] dark:text-[#9A958C]">
                No photos uploaded yet. Drop images above to start this gallery.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {orderedPhotos.map((photo, index) => (
                  <div
                    key={photo.id}
                    draggable
                    onDragStart={() => handleDragStart(photo.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropOnPhoto(photo.id)}
                    className={`group flex flex-col border border-[#E6E0D6] bg-[#FAF8F5] transition-opacity dark:border-[#26262A] dark:bg-[#111113] ${
                      draggedId === photo.id ? 'opacity-45' : ''
                    }`}
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden">
                      <EditorialImage
                        src={photo.previewUrl}
                        alt={photo.originalFilename}
                        className="h-full w-full"
                        showSeededWatermark={Boolean(photo.isSeeded)}
                        watermarkPreset={watermarkPreset}
                      />
                      <span className="absolute left-2 top-2 inline-flex h-6 items-center gap-1 rounded bg-black/65 px-1.5 font-mono text-[10px] tabular-nums text-white">
                        <GripVertical className="h-3 w-3 opacity-75" />
                        {index + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteSinglePhoto(photo.id)}
                        title="Delete photo & free storage"
                        aria-label={`Delete ${photo.originalFilename}`}
                        className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded bg-black/65 text-white/85 opacity-0 transition-opacity hover:bg-[#9F4A54] group-hover:opacity-100 focus:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                      <div className="flex items-center justify-between gap-2 px-2.5 py-2 text-[11px]">
                        <span className="truncate font-mono text-[#181715] dark:text-[#F5F3EE]">
                          {photo.originalFilename}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {orderedPhotos.length > 1 && (
                            <div className="inline-flex items-center">
                              <button
                                type="button"
                                disabled={index === 0}
                                onClick={() => void handleMovePhoto(index, -1)}
                                title="Move earlier"
                                aria-label={`Move ${photo.originalFilename} earlier`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#6E685F] hover:bg-[#EFEAE2] hover:text-[#181715] disabled:opacity-25 dark:text-[#9A958C] dark:hover:bg-[#222228] dark:hover:text-[#F5F3EE]"
                              >
                                <ChevronLeft className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={index === orderedPhotos.length - 1}
                                onClick={() => void handleMovePhoto(index, 1)}
                                title="Move later"
                                aria-label={`Move ${photo.originalFilename} later`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#6E685F] hover:bg-[#EFEAE2] hover:text-[#181715] disabled:opacity-25 dark:text-[#9A958C] dark:hover:bg-[#222228] dark:hover:text-[#F5F3EE]"
                              >
                                <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                          <span className="font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                            {photo.likesCount}♥
                          </span>
                        </div>
                      </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Hero Layout Picker & Gallery Settings */}
      {activeTab === 'hero' && (
        <form onSubmit={handleSaveSettings} className="space-y-8">
          {hasUnsavedSettings && (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-amber-500/35 bg-amber-500/8 px-4 py-3 text-xs text-[#181715] dark:text-[#F5F3EE]">
              <span>You have unsaved changes to this gallery&apos;s layout or settings.</span>
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#181715] px-3.5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
              >
                {savingSettings ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                <span>Save Changes</span>
              </button>
            </div>
          )}

          <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-6 dark:border-[#26262A] dark:bg-[#111113]">
            <HeroLayoutPicker
              layout={heroLayout}
              heroPhotoIds={heroPhotoIds}
              photos={orderedPhotos}
              onChangeLayout={setHeroLayout}
              onChangeHeroPhotos={setHeroPhotoIds}
            />
          </div>

          <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-6 dark:border-[#26262A] dark:bg-[#111113]">
            <h3 className="font-serif text-xl font-medium text-[#181715] dark:text-[#F5F3EE]">
              Gallery Details &amp; Access Controls
            </h3>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">Photoshoot Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">Client Name</label>
                <input
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  required
                  className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">Shoot Date</label>
                <input
                  type="date"
                  value={shootDate}
                  onChange={(e) => setShootDate(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                  Custom URL Slug (`/g/{slug}`)
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  required
                  className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                  Optional Client Access PIN {gallery.hasPin ? '(PIN Currently Set)' : '(None)'}
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    type="password"
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                    placeholder={gallery.hasPin ? 'Enter new PIN to replace' : 'e.g. 2480'}
                    className="h-10 flex-1 rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                  />
                  {gallery.hasPin && (
                    <button
                      type="button"
                      onClick={handleClearPin}
                      className="h-10 rounded-lg border border-[#9F4A54]/40 px-3 text-xs font-medium text-[#9F4A54] whitespace-nowrap hover:bg-[#9F4A54]/10 dark:text-[#E18993]"
                    >
                      Remove PIN
                    </button>
                  )}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">Watermark Preset</label>
                <select
                  value={watermarkPreset}
                  onChange={(e) => setWatermarkPreset(e.target.value as WatermarkPreset)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                >
                  <option value="lower-third">Lower-Third Editorial Signature (Default)</option>
                  <option value="centered">Centered Horizontal Wordmark</option>
                  <option value="diagonal">Diagonal Repeating Pattern</option>
                </select>
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-3 border-t border-[#E6E0D6] pt-5 sm:flex-row sm:items-center sm:justify-between dark:border-[#26262A]">
              <div className="flex flex-wrap items-center gap-6">
                <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs text-[#181715] dark:text-[#F5F3EE]">
                  <input
                    type="checkbox"
                    checked={allowProofDownload}
                    onChange={(e) => setAllowProofDownload(e.target.checked)}
                    className="h-4 w-4 accent-[#181715] dark:accent-[#F5F3EE]"
                  />
                  <span>Allow watermarked proof downloads</span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs text-[#181715] dark:text-[#F5F3EE]">
                  <input
                    type="checkbox"
                    checked={isListed}
                    onChange={(e) => setIsListed(e.target.checked)}
                    className="h-4 w-4 accent-[#181715] dark:accent-[#F5F3EE]"
                  />
                  <span>Show in Client Galleries directory</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] whitespace-nowrap shrink-0 transition-colors hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
              >
                {savingSettings ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                <span>Save Changes</span>
              </button>
            </div>
          </div>

          {/* Whole-Gallery Deletion */}
          <div className="border border-[#9F4A54]/30 bg-[#9F4A54]/5 p-5">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <h4 className="text-sm font-semibold text-[#8A2F3A] dark:text-[#E18993]">Delete Gallery &amp; Remove NAS Files</h4>
                <p className="mt-0.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
                  Permanently removes all photos, likes, comments, and stored Buffalo NAS files for this shoot.
                </p>
              </div>
              {!confirmDeleteGallery ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteGallery(true)}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#9F4A54]/45 px-4 text-xs font-medium text-[#8A2F3A] whitespace-nowrap shrink-0 hover:bg-[#9F4A54] hover:text-white dark:text-[#E18993]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Gallery</span>
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteGallery(false)}
                    className="h-10 rounded-lg border border-[#DCD5CA] px-3 text-xs text-[#181715] dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deletingGallery}
                    onClick={handleDeleteEntireGallery}
                    className="h-10 rounded-lg bg-[#9F4A54] px-4 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#843841] disabled:opacity-50"
                  >
                    {deletingGallery ? 'Deleting…' : 'Confirm Delete'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </form>
      )}

      {/* TAB 3: Client Feedback, Lightroom Copy, Clean Delivery Link & Standalone Export */}
      {activeTab === 'feedback' && (
        <div className="space-y-6">
          {/* Two-Link Workflow & Export Controls */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Clean Delivery Link Generator */}
            <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-6 dark:border-[#26262A] dark:bg-[#111113]">
              <h3 className="font-serif text-xl font-medium text-[#181715] dark:text-[#F5F3EE]">
                Stage 2: Clean Unwatermarked Delivery Link
              </h3>
              <p className="mt-1 text-xs text-[#6E685F] dark:text-[#9A958C]">
                Generate an unguessable delivery link streaming full-resolution originals securely from your Buffalo NAS.
              </p>

              {/* Scope Radio Selector */}
              <div className="mt-4 flex flex-wrap gap-4">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#181715] dark:text-[#F5F3EE]">
                  <input
                    type="radio"
                    name={`scope-${gallery.id}`}
                    checked={deliveryScope === 'liked'}
                    onChange={() => {
                      setDeliveryScope('liked');
                      if (gallery.deliveryToken) handleDeliveryAction('scope', 'liked');
                    }}
                    className="accent-[#181715] dark:accent-[#F5F3EE]"
                  />
                  <span>Liked Photos Only ({likedPhotos.length})</span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#181715] dark:text-[#F5F3EE]">
                  <input
                    type="radio"
                    name={`scope-${gallery.id}`}
                    checked={deliveryScope === 'all'}
                    onChange={() => {
                      setDeliveryScope('all');
                      if (gallery.deliveryToken) handleDeliveryAction('scope', 'all');
                    }}
                    className="accent-[#181715] dark:accent-[#F5F3EE]"
                  />
                  <span>All Gallery Photos ({orderedPhotos.length})</span>
                </label>
              </div>

              {gallery.deliveryToken ? (
                <div className="mt-4 space-y-3">
                  <div className="flex items-center gap-2 rounded-lg border border-[#DCD5CA] bg-[#F3EFE9]/60 px-3 py-2 font-mono text-xs text-[#181715] dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]">
                    <Link2 className="h-3.5 w-3.5 shrink-0 text-[#15803D] dark:text-[#34D399]" />
                    <span className="truncate">{deliveryUrl}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyText(deliveryUrl, 'Clean delivery link')}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] whitespace-nowrap transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Clean Delivery Link</span>
                    </button>

                    <Link
                      to={`/deliver/${gallery.deliveryToken}`}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#DCD5CA] px-3.5 text-xs font-medium text-[#181715] whitespace-nowrap hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                    >
                      <span>Open</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>

                    <button
                      type="button"
                      disabled={deliveryBusy}
                      onClick={() => handleDeliveryAction('generate', deliveryScope)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#DCD5CA] px-3 text-xs text-[#6E685F] whitespace-nowrap hover:text-[#181715] dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Regenerate</span>
                    </button>

                    <button
                      type="button"
                      disabled={deliveryBusy}
                      onClick={() => handleDeliveryAction('revoke', deliveryScope)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#9F4A54]/35 px-3 text-xs text-[#9F4A54] whitespace-nowrap hover:bg-[#9F4A54]/10 dark:text-[#E18993]"
                    >
                      <ShieldOff className="h-3.5 w-3.5" />
                      <span>Revoke</span>
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={deliveryBusy}
                  onClick={() => handleDeliveryAction('generate', deliveryScope)}
                  className="mt-5 inline-flex h-10 items-center gap-2 rounded-lg bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] whitespace-nowrap transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                >
                  {deliveryBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                  <span>Generate Clean Delivery Link</span>
                </button>
              )}
            </div>

            {/* Lightroom Helper & Export Standalone Site */}
            <div className="flex flex-col justify-between border border-[#E6E0D6] bg-[#FAF8F5] p-6 dark:border-[#26262A] dark:bg-[#111113]">
              <div>
                <h3 className="font-serif text-xl font-medium text-[#181715] dark:text-[#F5F3EE]">
                  Lightroom Workflow &amp; Archival Backup
                </h3>
                <p className="mt-1 text-xs text-[#6E685F] dark:text-[#9A958C]">
                  Copy client-liked filenames straight into Adobe Lightroom&apos;s Library Filter bar, or archive this
                  entire gallery as an offline static HTML/JS/JSON backup.
                </p>

                <div className="mt-5 flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={handleCopyLightroomFilenames}
                    className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] whitespace-nowrap transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                  >
                    <Check className="h-3.5 w-3.5 text-[#15803D] dark:text-[#34D399]" />
                    <span>Copy Liked Filenames ({likedPhotos.length})</span>
                  </button>

                  <button
                    type="button"
                    disabled={exporting || orderedPhotos.length === 0}
                    onClick={handleExportStandalone}
                    className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] whitespace-nowrap transition-colors hover:bg-[#EFEAE2] disabled:opacity-45 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                  >
                    {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Archive className="h-3.5 w-3.5" />}
                    <span>Export Standalone Site</span>
                  </button>
                </div>
              </div>

              {exportProgress && (
                <div className="mt-4 border-t border-[#E6E0D6] pt-3 dark:border-[#26262A]">
                  <div className="flex justify-between text-[11px] font-mono text-[#6E685F] dark:text-[#9A958C]">
                    <span className="truncate">{exportProgress.currentFile}</span>
                    <span className="tabular-nums">{exportProgress.percent}%</span>
                  </div>
                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#E6E0D6] dark:bg-[#26262A]">
                    <div
                      className="h-full bg-[#181715] transition-all dark:bg-[#F5F3EE]"
                      style={{ width: `${exportProgress.percent}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Client Feedback Grouped by Photo */}
          <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-6 dark:border-[#26262A] dark:bg-[#111113]">
            <div className="flex flex-col justify-between gap-3 border-b border-[#E6E0D6] pb-4 sm:flex-row sm:items-center dark:border-[#26262A]">
              <h3 className="font-serif text-xl font-medium text-[#181715] dark:text-[#F5F3EE]">
                Client Feedback by Photograph
              </h3>

              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F3EFE9] p-1 dark:bg-[#18181B]">
                {(
                  [
                    ['all', `All (${orderedPhotos.length})`],
                    ['liked', `Liked (${likedPhotos.length})`],
                    ['disliked', `Disliked (${orderedPhotos.filter((p) => p.dislikesCount > 0).length})`],
                    ['commented', `Commented (${orderedPhotos.filter((p) => p.comments.length > 0).length})`],
                  ] as Array<[FeedbackFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFeedbackFilter(key)}
                    className={`rounded-md px-3 py-1 text-xs font-medium tabular-nums whitespace-nowrap transition-colors ${
                      feedbackFilter === key
                        ? 'bg-[#FAF8F5] text-[#181715] dark:bg-[#26262C] dark:text-[#F5F3EE]'
                        : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredFeedbackPhotos.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#6E685F] dark:text-[#9A958C]">
                No photos match this feedback filter yet.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-[#E6E0D6] dark:divide-[#26262A]">
                {filteredFeedbackPhotos.map((photo) => (
                  <div key={photo.id} className="flex flex-col gap-4 py-4 sm:flex-row">
                    <div className="h-24 w-32 shrink-0 overflow-hidden">
                      <EditorialImage
                        src={photo.previewUrl}
                        alt={photo.originalFilename}
                        className="h-full w-full"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="truncate font-mono text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                          {photo.originalFilename}
                        </span>
                        <div className="flex items-center gap-4 text-xs tabular-nums">
                          <span className="inline-flex items-center gap-1 text-[#15803D] dark:text-[#34D399]">
                            <Heart className="h-3.5 w-3.5" />
                            {photo.likesCount}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[#9F4A54] dark:text-[#E18993]">
                            <ThumbsDown className="h-3.5 w-3.5" />
                            {photo.dislikesCount}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[#6E685F] dark:text-[#9A958C]">
                            <MessageSquare className="h-3.5 w-3.5" />
                            {photo.comments.length}
                          </span>
                        </div>
                      </div>

                      {photo.comments.length > 0 ? (
                        <ul className="mt-2.5 space-y-2">
                          {photo.comments.map((c) => (
                            <li
                              key={c.id}
                              className="rounded-md bg-[#F3EFE9]/70 px-3 py-2 text-xs text-[#2C2A27] dark:bg-[#18181B] dark:text-[#DEDBD4]"
                            >
                              <span className="font-semibold text-[#181715] dark:text-[#F5F3EE]">{c.authorName}:</span>{' '}
                              <span>{c.body}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-2 text-xs text-[#6E685F] dark:text-[#9A958C]">No written comments.</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
