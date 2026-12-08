import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  File as FileIcon,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  createAdminNasFolder,
  createAdminNasShare,
  deleteAdminNasEntry,
  deleteAdminNasShare,
  fetchAdminNasFiles,
  formatBytes,
  sanitizeClientFilename,
  updateAdminNasShare,
  uploadAdminNasFile,
  uploadAdminNasPreview,
} from '../../lib/api';
import { generateNasPreviewImage } from '../../lib/watermark';
import type { NasDriveEntry, NasShareRecord } from '../../types';
import { useToast } from '../Toast';

interface UploadTask {
  id: string;
  file: File;
  filename: string;
  progress: number;
  status: 'queued' | 'preparing' | 'uploading' | 'done' | 'error';
  error?: string;
}

function slugifyFolder(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’]+/g, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 64);
}

function formatDateShort(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function NasDriveManager() {
  const { showToast } = useToast();

  const [currentPath, setCurrentPath] = useState<string>('');
  const [entries, setEntries] = useState<NasDriveEntry[]>([]);
  const [shares, setShares] = useState<NasShareRecord[]>([]);
  const [currentFolderShare, setCurrentFolderShare] = useState<NasShareRecord | null>(null);
  const [storageMode, setStorageMode] = useState<'nas' | 'local'>('nas');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [draggingOver, setDraggingOver] = useState(false);

  // Create Folder modal / inline state
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  // Sequential Upload Queue
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadQueue, setUploadQueue] = useState<UploadTask[]>([]);
  const [uploading, setUploading] = useState(false);

  // Preview Lightbox Modal
  const [previewEntry, setPreviewEntry] = useState<NasDriveEntry | null>(null);
  const [lightboxImageLoading, setLightboxImageLoading] = useState(false);

  // Legacy Preview Backfill State
  const [buildingPreviews, setBuildingPreviews] = useState(false);
  const [previewBuildProgress, setPreviewBuildProgress] = useState({ current: 0, total: 0 });

  // Delete Entry Confirmation
  const [deleteTarget, setDeleteTarget] = useState<NasDriveEntry | null>(null);
  const [deletingEntry, setDeletingEntry] = useState(false);

  // Create / Edit Shared Event Link Modal
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [editingShare, setEditingShare] = useState<NasShareRecord | null>(null);
  const [shareTitle, setShareTitle] = useState('');
  const [shareDescription, setShareDescription] = useState('');
  const [shareRootPath, setShareRootPath] = useState('');
  const [shareAllowUploads, setShareAllowUploads] = useState(true);
  const [shareMaxFileMb, setShareMaxFileMb] = useState(60);
  const [shareMaxTotalMb, setShareMaxTotalMb] = useState(2048);
  const [sharePin, setSharePin] = useState('');
  const [shareClearPin, setShareClearPin] = useState(false);
  const [shareExpiresAt, setShareExpiresAt] = useState('');
  const [savingShare, setSavingShare] = useState(false);
  const [copiedShareId, setCopiedShareId] = useState<string | null>(null);

  const loadFolder = useCallback(async (targetPath: string, silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await fetchAdminNasFiles(targetPath);
      setCurrentPath(res.currentPath);
      setEntries(res.entries);
      setShares(res.shares);
      setCurrentFolderShare(res.currentFolderShare);
      setStorageMode(res.storageMode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read NAS directory');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFolder('');
  }, [loadFolder]);

  const navigateTo = (path: string) => {
    setSearch('');
    void loadFolder(path);
  };

  const breadcrumbs = useMemo(() => {
    if (!currentPath) return [];
    const parts = currentPath.split('/').filter(Boolean);
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join('/'),
    }));
  }, [currentPath]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, search]);

  const previewableMedia = useMemo(
    () =>
      filteredEntries.filter(
        (e) => !e.isDirectory && (e.kind === 'image' || e.kind === 'video') && (e.previewUrl || e.streamUrl)
      ),
    [filteredEntries]
  );

  const missingPreviewEntries = useMemo(
    () =>
      entries.filter(
        (e) =>
          !e.isDirectory &&
          e.kind === 'image' &&
          e.hasPreview === false &&
          Boolean(e.streamUrl) &&
          /\.(jpe?g|png|webp|avif)$/i.test(e.name) &&
          (e.size === 0 || e.size > 180 * 1024)
      ),
    [entries]
  );

  useEffect(() => {
    if (previewEntry && previewEntry.kind === 'image') {
      setLightboxImageLoading(true);
    } else {
      setLightboxImageLoading(false);
    }
  }, [previewEntry?.path]);

  // Keyboard navigation in media preview lightbox
  useEffect(() => {
    if (!previewEntry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewEntry(null);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const idx = previewableMedia.findIndex((item) => item.path === previewEntry.path);
        if (idx === -1) return;
        const nextIdx =
          e.key === 'ArrowRight'
            ? (idx + 1) % previewableMedia.length
            : (idx - 1 + previewableMedia.length) % previewableMedia.length;
        setPreviewEntry(previewableMedia[nextIdx]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewEntry, previewableMedia]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = slugifyFolder(newFolderName);
    if (!cleaned) {
      showToast('Enter a valid folder name', 'error');
      return;
    }
    setCreatingFolder(true);
    try {
      const created = await createAdminNasFolder(currentPath, cleaned);
      setNewFolderName('');
      setNewFolderOpen(false);
      showToast(`Folder "${created.name}" created`, 'success');
      await loadFolder(currentPath, true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create folder', 'error');
    } finally {
      setCreatingFolder(false);
    }
  };

  const enqueueFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f.size > 0);
    if (files.length === 0) return;

    const tasks: UploadTask[] = files.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      filename: sanitizeClientFilename(file.name),
      progress: 0,
      status: 'queued',
    }));

    setUploadQueue((prev) => [...prev, ...tasks]);
    if (uploading) return;

    setUploading(true);
    let succeeded = 0;
    let failed = 0;
    const destinationFolder = currentPath;

    for (const task of tasks) {
      setUploadQueue((prev) =>
        prev.map((item) => (item.id === task.id ? { ...item, status: 'preparing', progress: 4 } : item))
      );
      try {
        const preview = await generateNasPreviewImage(task.file, task.filename);
        setUploadQueue((prev) =>
          prev.map((item) => (item.id === task.id ? { ...item, status: 'uploading', progress: 12 } : item))
        );
        await uploadAdminNasFile(
          task.file,
          destinationFolder,
          task.filename,
          (pct) => {
            setUploadQueue((prev) =>
              prev.map((item) => (item.id === task.id ? { ...item, progress: Math.max(12, pct) } : item))
            );
          },
          preview?.blob ?? null
        );
        succeeded++;
        setUploadQueue((prev) =>
          prev.map((item) => (item.id === task.id ? { ...item, status: 'done', progress: 100 } : item))
        );
      } catch (err) {
        failed++;
        setUploadQueue((prev) =>
          prev.map((item) =>
            item.id === task.id
              ? { ...item, status: 'error', error: err instanceof Error ? err.message : 'Upload failed' }
              : item
          )
        );
      }
    }

    setUploading(false);
    await loadFolder(destinationFolder, true);
    if (failed === 0) {
      showToast(`Uploaded ${succeeded} ${succeeded === 1 ? 'file' : 'files'} to NAS with fast previews`, 'success');
      window.setTimeout(() => {
        setUploadQueue((prev) => prev.filter((item) => item.status !== 'done'));
      }, 2600);
    } else {
      showToast(`Uploaded ${succeeded} file(s), ${failed} failed`, 'error');
    }
  };

  const handleBuildMissingPreviews = async () => {
    if (buildingPreviews || missingPreviewEntries.length === 0) return;
    setBuildingPreviews(true);
    const targets = [...missingPreviewEntries];
    setPreviewBuildProgress({ current: 0, total: targets.length });
    let created = 0;
    let skipped = 0;

    for (let i = 0; i < targets.length; i++) {
      const entry = targets[i];
      setPreviewBuildProgress({ current: i + 1, total: targets.length });
      if (!entry.streamUrl) {
        skipped++;
        continue;
      }
      try {
        const res = await fetch(entry.streamUrl, { credentials: 'include' });
        if (!res.ok) {
          skipped++;
          continue;
        }
        const origBlob = await res.blob();
        const preview = await generateNasPreviewImage(origBlob, entry.name);
        if (!preview) {
          skipped++;
          continue;
        }
        await uploadAdminNasPreview(entry.path, preview.blob);
        created++;
      } catch {
        skipped++;
      }
    }

    setBuildingPreviews(false);
    await loadFolder(currentPath, true);
    if (created > 0) {
      showToast(
        `Generated ${created} fast ${created === 1 ? 'preview' : 'previews'}${skipped > 0 ? ` (${skipped} already compact)` : ''}`,
        'success'
      );
    } else {
      showToast('Existing images are already compact or could not be resized in browser', 'default');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletingEntry(true);
    try {
      await deleteAdminNasEntry(deleteTarget.path, deleteTarget.isDirectory);
      showToast(`Deleted "${deleteTarget.name}"`, 'success');
      if (previewEntry?.path === deleteTarget.path) setPreviewEntry(null);
      setDeleteTarget(null);
      await loadFolder(currentPath, true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete item', 'error');
    } finally {
      setDeletingEntry(false);
    }
  };

  const openNewEventShareModal = (prefillFolderPath?: string) => {
    const existing = prefillFolderPath ? shares.find((s) => s.rootPath === prefillFolderPath) : null;
    if (existing) {
      openEditShareModal(existing);
      return;
    }
    setEditingShare(null);
    const defaultFolder = prefillFolderPath || (currentPath ? currentPath : '');
    setShareRootPath(defaultFolder);
    const guessedTitle = defaultFolder
      ? defaultFolder
          .split('/')
          .pop()!
          .replace(/[-_]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase())
      : '';
    setShareTitle(guessedTitle);
    setShareDescription('');
    setShareAllowUploads(true);
    setShareMaxFileMb(60);
    setShareMaxTotalMb(2048);
    setSharePin('');
    setShareClearPin(false);
    setShareExpiresAt('');
    setShareModalOpen(true);
  };

  const openEditShareModal = (share: NasShareRecord) => {
    setEditingShare(share);
    setShareRootPath(share.rootPath);
    setShareTitle(share.title);
    setShareDescription(share.description);
    setShareAllowUploads(share.allowUploads);
    setShareMaxFileMb(share.maxFileMb);
    setShareMaxTotalMb(share.maxTotalMb);
    setSharePin('');
    setShareClearPin(false);
    setShareExpiresAt(share.expiresAt ? share.expiresAt.slice(0, 10) : '');
    setShareModalOpen(true);
  };

  const buildShareUrl = (token: string) => `${window.location.origin}/share/${token}`;

  const handleCopyShareLink = async (share: NasShareRecord) => {
    try {
      await navigator.clipboard.writeText(buildShareUrl(share.token));
      setCopiedShareId(share.id);
      showToast('Event share link copied to clipboard', 'success');
      window.setTimeout(() => setCopiedShareId(null), 2200);
    } catch {
      showToast('Clipboard blocked by browser', 'error');
    }
  };

  const handleSaveShare = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingShare(true);
    try {
      if (editingShare) {
        await updateAdminNasShare(editingShare.id, {
          title: shareTitle.trim(),
          description: shareDescription.trim(),
          allowUploads: shareAllowUploads,
          maxFileMb: shareMaxFileMb,
          maxTotalMb: shareMaxTotalMb,
          pin: sharePin.trim() || undefined,
          clearPin: shareClearPin,
          expiresAt: shareExpiresAt ? `${shareExpiresAt}T23:59:59.000Z` : null,
        });
        showToast('Shared event settings updated', 'success');
      } else {
        const autoFolderSlug = slugifyFolder(shareTitle || 'event-folder');
        const resolvedRoot = shareRootPath.trim()
          ? shareRootPath.trim().replace(/^\/+|\/+$/g, '')
          : `drive/${autoFolderSlug || 'shared-event'}`;
        const created = await createAdminNasShare({
          rootPath: resolvedRoot,
          title: shareTitle.trim() || autoFolderSlug || 'Shared Event',
          description: shareDescription.trim(),
          allowUploads: shareAllowUploads,
          maxFileMb: shareMaxFileMb,
          maxTotalMb: shareMaxTotalMb,
          pin: sharePin.trim() || undefined,
          expiresAt: shareExpiresAt ? `${shareExpiresAt}T23:59:59.000Z` : undefined,
          createFolder: true,
        });
        showToast('Shared event link created', 'success');
        try {
          await navigator.clipboard.writeText(buildShareUrl(created.token));
        } catch {
          // ignore clipboard denial
        }
      }
      setShareModalOpen(false);
      await loadFolder(currentPath, true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save shared link', 'error');
    } finally {
      setSavingShare(false);
    }
  };

  const handleRevokeShare = async (share: NasShareRecord) => {
    try {
      await deleteAdminNasShare(share.id);
      showToast('Share link revoked (NAS files preserved)', 'success');
      if (editingShare?.id === share.id) setShareModalOpen(false);
      await loadFolder(currentPath, true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to revoke share link', 'error');
    }
  };

  const handleToggleShareUploads = async (share: NasShareRecord) => {
    try {
      await updateAdminNasShare(share.id, { allowUploads: !share.allowUploads });
      showToast(
        !share.allowUploads ? 'Friend uploads enabled for this link' : 'Friend uploads paused (view & download only)',
        'success'
      );
      await loadFolder(currentPath, true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update share link', 'error');
    }
  };

  const handleResetQuota = async (share: NasShareRecord) => {
    try {
      const updated = await updateAdminNasShare(share.id, { resetQuota: true });
      setEditingShare(updated);
      showToast('Upload quota counter reset', 'success');
      await loadFolder(currentPath, true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not reset quota', 'error');
    }
  };

  const handleRegenerateToken = async (share: NasShareRecord) => {
    try {
      const updated = await updateAdminNasShare(share.id, { regenerateToken: true });
      setEditingShare(updated);
      showToast('New share URL generated (previous link invalidated)', 'success');
      await loadFolder(currentPath, true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not regenerate share link', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
      {/* Left Sidebar: Quick Locations & Active Shared Event Links */}
      <aside className="space-y-6 lg:col-span-3">
        {/* Quick Drive Locations */}
        <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-4 dark:border-[#26262A] dark:bg-[#111113]">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
              NAS Cloud Drive
            </h2>
            <span className="font-mono text-[10px] uppercase text-[#6E685F] dark:text-[#9A958C]">
              {storageMode === 'nas' ? 'Buffalo NAS' : 'Local Disk'}
            </span>
          </div>

          <nav className="mt-3 space-y-1">
            {[
              { label: 'All NAS Files (Root)', path: '', icon: HardDrive },
              { label: 'Personal Drive (/drive)', path: 'drive', icon: FolderOpen },
              { label: 'Portfolio (/portfolio)', path: 'portfolio', icon: ImageIcon },
            ].map((loc) => {
              const Icon = loc.icon;
              const active = currentPath === loc.path;
              return (
                <button
                  key={loc.path || '__root__'}
                  type="button"
                  onClick={() => navigateTo(loc.path)}
                  className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#181715] text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                      : 'text-[#181715] hover:bg-[#F3EFE9] dark:text-[#F5F3EE] dark:hover:bg-[#1A1A1E]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{loc.label}</span>
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => openNewEventShareModal()}
            className="mt-4 inline-flex h-9 w-full items-center justify-center gap-2 bg-[#181715] px-3 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>New Shared Event Link</span>
          </button>
        </div>

        {/* Active Shared Event Links */}
        <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-4 dark:border-[#26262A] dark:bg-[#111113]">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
              Shared Event Links ({shares.length})
            </h2>
          </div>

          {shares.length === 0 ? (
            <p className="mt-3 text-xs leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
              Share any personal folder with friends so they can view, download, and upload their own event photos &amp;
              videos safely.
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {shares.map((share) => {
                const maxBytes = share.maxTotalMb * 1024 * 1024;
                const usedPct = maxBytes > 0 ? Math.min(100, Math.round((share.totalUploadedBytes / maxBytes) * 100)) : 0;
                return (
                  <div
                    key={share.id}
                    className="border border-[#E6E0D6] bg-[#F3EFE9]/35 p-3 dark:border-[#26262A] dark:bg-[#161619]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => navigateTo(share.rootPath)}
                        className="min-w-0 text-left"
                      >
                        <p className="truncate font-serif text-base font-medium text-[#181715] hover:underline dark:text-[#F5F3EE]">
                          {share.title}
                        </p>
                        <p className="truncate font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                          /{share.rootPath}
                        </p>
                      </button>
                      {share.hasPin && (
                        <span title="PIN Protected" className="mt-1 shrink-0 text-[#6E685F] dark:text-[#9A958C]">
                          <Lock className="h-3 w-3" />
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 flex items-center justify-between font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                      <span>{share.allowUploads ? 'Friend uploads ON' : 'View / download only'}</span>
                      <span className="tabular-nums">
                        {formatBytes(share.totalUploadedBytes)} / {share.maxTotalMb >= 1024 ? `${(share.maxTotalMb / 1024).toFixed(1)} GB` : `${share.maxTotalMb} MB`}
                      </span>
                    </div>
                    <div className="mt-1 h-1 w-full overflow-hidden bg-[#E6E0D6] dark:bg-[#26262A]">
                      <div className="h-full bg-[#181715] dark:bg-[#F5F3EE]" style={{ width: `${usedPct}%` }} />
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyShareLink(share)}
                        className="inline-flex h-7 items-center gap-1 border border-[#DCD5CA] bg-[#FAF8F5] px-2 text-[11px] font-medium text-[#181715] hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                      >
                        {copiedShareId === share.id ? (
                          <Check className="h-3 w-3 text-[#15803D]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedShareId === share.id ? 'Copied' : 'Copy Link'}</span>
                      </button>

                      <a
                        href={`/share/${share.token}`}
                        target="_blank"
                        rel="noreferrer"
                        title="Open Shared Event Portal"
                        className="inline-flex h-7 items-center gap-1 border border-[#DCD5CA] bg-[#FAF8F5] px-2 text-[11px] text-[#6E685F] hover:text-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>

                      <button
                        type="button"
                        onClick={() => openEditShareModal(share)}
                        title="Edit Share Settings"
                        className="inline-flex h-7 items-center gap-1 border border-[#DCD5CA] bg-[#FAF8F5] px-2 text-[11px] text-[#6E685F] hover:text-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                      >
                        <Settings2 className="h-3 w-3" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleToggleShareUploads(share)}
                        title={share.allowUploads ? 'Pause friend uploads' : 'Enable friend uploads'}
                        className="ml-auto font-mono text-[10px] underline text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                      >
                        {share.allowUploads ? 'Pause uploads' : 'Enable uploads'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Main File Explorer Workspace */}
      <div className="space-y-4 lg:col-span-9">
        {/* Top Explorer Bar: Breadcrumbs & Primary Actions */}
        <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-4 dark:border-[#26262A] dark:bg-[#111113]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Breadcrumb Trail */}
            <div className="flex min-w-0 flex-wrap items-center gap-1 font-mono text-xs text-[#6E685F] dark:text-[#9A958C]">
              <button
                type="button"
                onClick={() => navigateTo('')}
                className={`px-1.5 py-0.5 transition-colors hover:text-[#181715] dark:hover:text-[#F5F3EE] ${
                  !currentPath ? 'font-semibold text-[#181715] dark:text-[#F5F3EE]' : ''
                }`}
              >
                NAS
              </button>
              {breadcrumbs.map((crumb, idx) => (
                <React.Fragment key={crumb.path}>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-50" />
                  <button
                    type="button"
                    onClick={() => navigateTo(crumb.path)}
                    className={`max-w-[180px] truncate px-1.5 py-0.5 transition-colors hover:text-[#181715] dark:hover:text-[#F5F3EE] ${
                      idx === breadcrumbs.length - 1 ? 'font-semibold text-[#181715] dark:text-[#F5F3EE]' : ''
                    }`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              ))}
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadFolder(currentPath)}
                title="Refresh folder"
                className="inline-flex h-9 w-9 items-center justify-center border border-[#DCD5CA] text-[#6E685F] hover:bg-[#F3EFE9] hover:text-[#181715] dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:bg-[#1E1E22] dark:hover:text-[#F5F3EE]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => setNewFolderOpen((v) => !v)}
                className="inline-flex h-9 items-center gap-1.5 border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] hover:bg-[#F3EFE9] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>New Folder</span>
              </button>

              {currentPath && (
                <button
                  type="button"
                  onClick={() => openNewEventShareModal(currentPath)}
                  className="inline-flex h-9 items-center gap-1.5 border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] hover:bg-[#F3EFE9] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>{currentFolderShare ? 'Manage Share' : 'Share Folder'}</span>
                </button>
              )}

              {missingPreviewEntries.length > 0 && (
                <button
                  type="button"
                  disabled={buildingPreviews || uploading}
                  onClick={() => void handleBuildMissingPreviews()}
                  title="Generate smaller WebP preview images for existing photos in this folder"
                  className="inline-flex h-9 items-center gap-1.5 border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] hover:bg-[#F3EFE9] disabled:opacity-50 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                >
                  {buildingPreviews ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {buildingPreviews
                      ? `Previews ${previewBuildProgress.current}/${previewBuildProgress.total}…`
                      : `Build Previews (${missingPreviewEntries.length})`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-9 items-center gap-1.5 bg-[#181715] px-3.5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Upload Files</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) void enqueueFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {/* Inline New Folder Form */}
          {newFolderOpen && (
            <form
              onSubmit={handleCreateFolder}
              className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]"
            >
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Folder name (e.g. rooftop-birthday-2026)"
                autoFocus
                className="h-9 min-w-[220px] flex-1 border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
              />
              <button
                type="submit"
                disabled={creatingFolder || !newFolderName.trim()}
                className="inline-flex h-9 items-center gap-1.5 bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
              >
                {creatingFolder ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                <span>Create</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewFolderOpen(false);
                  setNewFolderName('');
                }}
                className="h-9 border border-[#DCD5CA] px-3 text-xs text-[#6E685F] hover:text-[#181715] dark:border-[#2C2C32] dark:text-[#9A958C]"
              >
                Cancel
              </button>
            </form>
          )}

          {/* Active Share Banner for Current Folder */}
          {currentFolderShare && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-[#15803D]/30 bg-[#15803D]/8 px-3.5 py-2.5 text-xs dark:border-[#34D399]/30 dark:bg-[#34D399]/10">
              <div className="flex min-w-0 items-center gap-2 text-[#181715] dark:text-[#F5F3EE]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#15803D] dark:text-[#34D399]" />
                <span className="truncate">
                  Shared as <strong>{currentFolderShare.title}</strong> ·{' '}
                  {currentFolderShare.allowUploads ? 'Friends can view, download & upload' : 'View & download only'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyShareLink(currentFolderShare)}
                  className="inline-flex h-7 items-center gap-1 border border-[#181715]/25 bg-[#FAF8F5] px-2.5 text-[11px] font-medium text-[#181715] hover:bg-[#EFEAE2] dark:border-[#F5F3EE]/25 dark:bg-[#141416] dark:text-[#F5F3EE]"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy Event Link</span>
                </button>
                <button
                  type="button"
                  onClick={() => openEditShareModal(currentFolderShare)}
                  className="inline-flex h-7 items-center gap-1 border border-[#181715]/25 bg-[#FAF8F5] px-2.5 text-[11px] text-[#181715] hover:bg-[#EFEAE2] dark:border-[#F5F3EE]/25 dark:bg-[#141416] dark:text-[#F5F3EE]"
                >
                  <Settings2 className="h-3 w-3" />
                  <span>Settings</span>
                </button>
              </div>
            </div>
          )}

          {/* Search & View Switcher Row */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E6E0D6] pt-3.5 dark:border-[#26262A]">
            <div className="relative min-w-[200px] flex-1 max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6E685F] dark:text-[#9A958C]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter files and folders…"
                className="h-8.5 w-full border border-[#E6E0D6] bg-[#FAF8F5] pr-7 pl-8 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-[#6E685F] hover:text-[#181715]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-3">
              <span className="font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                {filteredEntries.length} {filteredEntries.length === 1 ? 'item' : 'items'}
              </span>
              <div className="flex items-center border border-[#DCD5CA] dark:border-[#2C2C32]">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="Grid view"
                  className={`inline-flex h-8 w-8 items-center justify-center ${
                    viewMode === 'grid'
                      ? 'bg-[#181715] text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                      : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C]'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  className={`inline-flex h-8 w-8 items-center justify-center ${
                    viewMode === 'list'
                      ? 'bg-[#181715] text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                      : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C]'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Active Sequential Upload Progress Bar */}
        {uploadQueue.length > 0 && (
          <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-3.5 dark:border-[#26262A] dark:bg-[#111113]">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium text-[#181715] dark:text-[#F5F3EE]">
                {uploading ? 'Uploading to NAS (1 file at a time)…' : 'Recent Uploads'}
              </span>
              {!uploading && (
                <button
                  type="button"
                  onClick={() => setUploadQueue([])}
                  className="text-[11px] text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C]"
                >
                  Dismiss
                </button>
              )}
            </div>
            <div className="space-y-2">
              {uploadQueue.map((task) => (
                <div key={task.id} className="text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[#181715] dark:text-[#F5F3EE]">{task.filename}</span>
                    <span
                      className={`shrink-0 font-mono tabular-nums ${
                        task.status === 'error'
                          ? 'text-[#9F4A54] dark:text-[#E18993]'
                          : task.status === 'done'
                            ? 'text-[#15803D] dark:text-[#34D399]'
                            : 'text-[#6E685F] dark:text-[#9A958C]'
                      }`}
                    >
                      {task.status === 'error'
                        ? task.error || 'Failed'
                        : task.status === 'done'
                          ? 'Uploaded'
                          : task.status === 'preparing'
                            ? 'Creating preview…'
                            : `${task.progress}%`}
                    </span>
                  </div>
                  <div className="mt-1 h-1 w-full overflow-hidden bg-[#E6E0D6] dark:bg-[#26262A]">
                    <div
                      className={`h-full transition-all ${
                        task.status === 'error' ? 'bg-[#9F4A54]' : 'bg-[#181715] dark:bg-[#F5F3EE]'
                      }`}
                      style={{ width: `${task.progress}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Drag-and-Drop File Area */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingOver(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setDraggingOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDraggingOver(false);
            if (e.dataTransfer.files?.length) {
              void enqueueFiles(e.dataTransfer.files);
            }
          }}
          className={`min-h-[380px] border transition-colors ${
            draggingOver
              ? 'border-[#181715] bg-[#F3EFE9]/80 dark:border-[#F5F3EE] dark:bg-[#1B1B20]'
              : 'border-[#E6E0D6] bg-[#FAF8F5] dark:border-[#26262A] dark:bg-[#111113]'
          }`}
        >
          {error ? (
            <div className="flex min-h-[340px] flex-col items-center justify-center p-8 text-center">
              <p className="font-serif text-xl text-[#181715] dark:text-[#F5F3EE]">Unable to reach NAS folder</p>
              <p className="mt-1.5 max-w-md text-xs text-[#9F4A54] dark:text-[#E18993]">{error}</p>
              <button
                type="button"
                onClick={() => void loadFolder(currentPath)}
                className="mt-4 inline-flex h-9 items-center gap-1.5 border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] hover:bg-[#F3EFE9] dark:border-[#2C2C32] dark:text-[#F5F3EE]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </button>
            </div>
          ) : loading ? (
            <div className="flex min-h-[340px] items-center justify-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Reading NAS directory…</span>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="flex min-h-[340px] flex-col items-center justify-center p-10 text-center">
              <FolderOpen className="h-8 w-8 text-[#6E685F]/60 dark:text-[#9A958C]/60" />
              <p className="mt-3 font-serif text-2xl text-[#181715] dark:text-[#F5F3EE]">
                {search ? `No items matching "${search}"` : 'This folder is empty'}
              </p>
              <p className="mt-1.5 max-w-sm text-xs text-[#6E685F] dark:text-[#9A958C]">
                Drag and drop photos, videos, or documents anywhere here, or create a subfolder to organize your
                personal NAS drive.
              </p>
              {!search && (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-9 items-center gap-1.5 bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload Files</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewFolderOpen(true)}
                    className="inline-flex h-9 items-center gap-1.5 border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>Create Folder</span>
                  </button>
                </div>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 xl:grid-cols-4">
              {filteredEntries.map((entry) => (
                <div
                  key={entry.path}
                  className="group relative flex flex-col border border-[#E6E0D6] bg-[#F3EFE9]/30 transition-colors hover:border-[#181715]/45 dark:border-[#26262A] dark:bg-[#161619] dark:hover:border-[#F5F3EE]/40"
                >
                  {/* Thumbnail / Icon Area */}
                  <button
                    type="button"
                    onClick={() => {
                      if (entry.isDirectory) {
                        navigateTo(entry.path);
                      } else if (entry.kind === 'image' || entry.kind === 'video') {
                        setPreviewEntry(entry);
                      } else if (entry.downloadUrl) {
                        window.location.href = entry.downloadUrl;
                      }
                    }}
                    className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-[#EFEAE2]/65 dark:bg-[#1C1C20]"
                  >
                    {entry.isDirectory ? (
                      <div className="flex flex-col items-center gap-1.5">
                        <Folder className="h-10 w-10 text-[#181715]/80 dark:text-[#F5F3EE]/80" />
                        {entry.share && (
                          <span className="font-mono text-[10px] uppercase tracking-wider text-[#15803D] dark:text-[#34D399]">
                            Shared
                          </span>
                        )}
                      </div>
                    ) : entry.kind === 'image' && (entry.previewUrl || entry.streamUrl) ? (
                      <img
                        src={entry.previewUrl || entry.streamUrl || ''}
                        alt={entry.name}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : entry.kind === 'video' ? (
                      <div className="flex flex-col items-center gap-1.5 text-[#181715] dark:text-[#F5F3EE]">
                        <Film className="h-9 w-9 opacity-80" />
                        <span className="font-mono text-[10px] uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
                          Video
                        </span>
                      </div>
                    ) : entry.kind === 'document' ? (
                      <FileText className="h-9 w-9 text-[#6E685F] dark:text-[#9A958C]" />
                    ) : (
                      <FileIcon className="h-9 w-9 text-[#6E685F] dark:text-[#9A958C]" />
                    )}
                  </button>

                  {/* Footer Metadata & Actions */}
                  <div className="flex items-center justify-between gap-2 border-t border-[#E6E0D6] px-2.5 py-2 dark:border-[#26262A]">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[#181715] dark:text-[#F5F3EE]" title={entry.name}>
                        {entry.name}
                      </p>
                      <p className="font-mono text-[10px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {entry.isDirectory ? 'Folder' : formatBytes(entry.size)}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {entry.isDirectory ? (
                        <button
                          type="button"
                          onClick={() => openNewEventShareModal(entry.path)}
                          title={entry.share ? 'Manage share link' : 'Share folder with friends'}
                          className={`inline-flex h-7 w-7 items-center justify-center hover:bg-[#EFEAE2] dark:hover:bg-[#222226] ${
                            entry.share
                              ? 'text-[#15803D] dark:text-[#34D399]'
                              : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C]'
                          }`}
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        entry.downloadUrl && (
                          <a
                            href={entry.downloadUrl}
                            download={entry.name}
                            title="Download file"
                            className="inline-flex h-7 w-7 items-center justify-center text-[#6E685F] hover:bg-[#EFEAE2] hover:text-[#181715] dark:text-[#9A958C] dark:hover:bg-[#222226] dark:hover:text-[#F5F3EE]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => setDeleteTarget(entry)}
                        title={`Delete ${entry.name}`}
                        className="inline-flex h-7 w-7 items-center justify-center text-[#6E685F] hover:bg-[#9F4A54]/15 hover:text-[#9F4A54] dark:text-[#9A958C] dark:hover:text-[#E18993]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="divide-y divide-[#E6E0D6] dark:divide-[#26262A]">
              {filteredEntries.map((entry) => (
                <div
                  key={entry.path}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-[#F3EFE9]/50 dark:hover:bg-[#18181C]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (entry.isDirectory) navigateTo(entry.path);
                      else if (entry.kind === 'image' || entry.kind === 'video') setPreviewEntry(entry);
                      else if (entry.downloadUrl) window.location.href = entry.downloadUrl;
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    {entry.isDirectory ? (
                      <Folder className="h-4 w-4 shrink-0 text-[#181715] dark:text-[#F5F3EE]" />
                    ) : entry.kind === 'image' ? (
                      <ImageIcon className="h-4 w-4 shrink-0 text-[#6E685F] dark:text-[#9A958C]" />
                    ) : entry.kind === 'video' ? (
                      <Film className="h-4 w-4 shrink-0 text-[#6E685F] dark:text-[#9A958C]" />
                    ) : (
                      <FileText className="h-4 w-4 shrink-0 text-[#6E685F] dark:text-[#9A958C]" />
                    )}
                    <span className="truncate font-medium text-[#181715] dark:text-[#F5F3EE]">{entry.name}</span>
                    {entry.share && (
                      <span className="shrink-0 font-mono text-[10px] uppercase text-[#15803D] dark:text-[#34D399]">
                        Shared
                      </span>
                    )}
                  </button>

                  <span className="hidden w-24 shrink-0 text-right font-mono text-[11px] tabular-nums text-[#6E685F] sm:inline dark:text-[#9A958C]">
                    {entry.isDirectory ? '—' : formatBytes(entry.size)}
                  </span>
                  <span className="hidden w-28 shrink-0 text-right font-mono text-[11px] text-[#6E685F] md:inline dark:text-[#9A958C]">
                    {formatDateShort(entry.modifiedAt)}
                  </span>

                  <div className="flex shrink-0 items-center gap-1">
                    {entry.isDirectory ? (
                      <button
                        type="button"
                        onClick={() => openNewEventShareModal(entry.path)}
                        title="Share folder"
                        className="inline-flex h-7 w-7 items-center justify-center text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      entry.downloadUrl && (
                        <a
                          href={entry.downloadUrl}
                          download={entry.name}
                          title="Download"
                          className="inline-flex h-7 w-7 items-center justify-center text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                      )
                    )}
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(entry)}
                      title="Delete"
                      className="inline-flex h-7 w-7 items-center justify-center text-[#6E685F] hover:text-[#9F4A54] dark:text-[#9A958C] dark:hover:text-[#E18993]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Inline Photo & Video Preview Lightbox Modal */}
      {previewEntry && (previewEntry.previewUrl || previewEntry.streamUrl) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4">
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden border border-white/15 bg-[#0B0B0C]">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 text-white">
              <div className="min-w-0">
                <p className="truncate font-mono text-xs">{previewEntry.name}</p>
                <p className="font-mono text-[10px] text-white/60">
                  /{previewEntry.path} · {formatBytes(previewEntry.size)}
                  {previewEntry.kind === 'image' && previewEntry.hasPreview ? ' · Fast preview (download for full size)' : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {previewEntry.downloadUrl && (
                  <a
                    href={previewEntry.downloadUrl}
                    download={previewEntry.name}
                    className="inline-flex h-8 items-center gap-1.5 border border-white/20 px-3 text-xs text-white hover:bg-white/10"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{previewEntry.kind === 'image' ? 'Download Full Size' : 'Download'}</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewEntry(null)}
                  className="inline-flex h-8 w-8 items-center justify-center border border-white/20 text-white hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
              {previewableMedia.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const idx = previewableMedia.findIndex((i) => i.path === previewEntry.path);
                      const prev = previewableMedia[(idx - 1 + previewableMedia.length) % previewableMedia.length];
                      if (prev) setPreviewEntry(prev);
                    }}
                    className="absolute left-4 z-10 inline-flex h-10 w-10 items-center justify-center border border-white/20 bg-black/50 text-white hover:bg-black/80"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const idx = previewableMedia.findIndex((i) => i.path === previewEntry.path);
                      const next = previewableMedia[(idx + 1) % previewableMedia.length];
                      if (next) setPreviewEntry(next);
                    }}
                    className="absolute right-4 z-10 inline-flex h-10 w-10 items-center justify-center border border-white/20 bg-black/50 text-white hover:bg-black/80"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}

              {previewEntry.kind === 'video' ? (
                <video
                  key={previewEntry.streamUrl}
                  src={previewEntry.streamUrl || ''}
                  controls
                  playsInline
                  className="max-h-[76vh] max-w-full"
                />
              ) : (
                <>
                  {lightboxImageLoading && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <Loader2 className="h-6 w-6 animate-spin text-white/70" />
                    </div>
                  )}
                  <img
                    key={previewEntry.previewUrl || previewEntry.streamUrl}
                    ref={(el) => {
                      if (el?.complete && el.naturalWidth > 0) setLightboxImageLoading(false);
                    }}
                    src={previewEntry.previewUrl || previewEntry.streamUrl || ''}
                    alt={previewEntry.name}
                    onLoad={() => setLightboxImageLoading(false)}
                    onError={() => setLightboxImageLoading(false)}
                    className={`max-h-[76vh] max-w-full object-contain transition-opacity duration-200 ${
                      lightboxImageLoading ? 'opacity-0' : 'opacity-100'
                    }`}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Shared Event Link Modal */}
      {shareModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div onClick={() => !savingShare && setShareModalOpen(false)} className="fixed inset-0 bg-black/60 backdrop-blur-xs" />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={editingShare ? 'Manage shared event link' : 'Create shared event link'}
            className="relative z-10 max-h-[90vh] w-full max-w-xl overflow-y-auto border border-[#DCD5CA] bg-[#FAF8F5] p-6 shadow-2xl dark:border-[#26262A] dark:bg-[#141416]"
          >
            <div className="flex items-center justify-between border-b border-[#E6E0D6] pb-4 dark:border-[#26262A]">
              <div>
                <h2 className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                  {editingShare ? 'Shared Event Link Settings' : 'Share Personal Event Folder'}
                </h2>
                <p className="mt-0.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
                  Friends with this link can view, download, and optionally upload photos/videos in their own folder.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {editingShare && (
              <div className="mt-4 border border-[#E6E0D6] bg-[#F3EFE9]/55 p-3 dark:border-[#26262A] dark:bg-[#18181C]">
                <div className="flex items-center justify-between gap-2">
                  <code className="truncate font-mono text-[11px] text-[#181715] dark:text-[#F5F3EE]">
                    {buildShareUrl(editingShare.token)}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyShareLink(editingShare)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 bg-[#181715] px-2.5 text-[11px] font-medium text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Copy</span>
                  </button>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                  <span>
                    Guest uploads used: {formatBytes(editingShare.totalUploadedBytes)} / {editingShare.maxTotalMb} MB
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleResetQuota(editingShare)}
                      className="underline hover:text-[#181715] dark:hover:text-[#F5F3EE]"
                    >
                      Reset quota
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRegenerateToken(editingShare)}
                      className="underline hover:text-[#181715] dark:hover:text-[#F5F3EE]"
                    >
                      Rotate URL
                    </button>
                  </div>
                </div>
              </div>
            )}

            <form onSubmit={handleSaveShare} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">Event Title</label>
                  <input
                    type="text"
                    required
                    value={shareTitle}
                    onChange={(e) => setShareTitle(e.target.value)}
                    placeholder="e.g. Rooftop Birthday Dinner"
                    className="mt-1.5 h-10 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    NAS Folder Path
                  </label>
                  <input
                    type="text"
                    disabled={Boolean(editingShare)}
                    value={shareRootPath}
                    onChange={(e) => setShareRootPath(e.target.value)}
                    placeholder={shareTitle ? `drive/${slugifyFolder(shareTitle)}` : 'drive/summer-bbq'}
                    className="mt-1.5 h-10 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-xs text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-60 dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                  Welcome Note <span className="font-normal text-[#6E685F] dark:text-[#9A958C]">(optional)</span>
                </label>
                <textarea
                  rows={2}
                  value={shareDescription}
                  onChange={(e) => setShareDescription(e.target.value)}
                  placeholder="Download any photos you like, and feel free to drop your own camera roll shots in a folder with your name!"
                  className="mt-1.5 w-full border border-[#DCD5CA] bg-[#FAF8F5] p-3 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                />
              </div>

              {/* Friend Upload Safety Controls */}
              <div className="border border-[#E6E0D6] bg-[#F3EFE9]/35 p-3.5 dark:border-[#26262A] dark:bg-[#161619]">
                <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                  <input
                    type="checkbox"
                    checked={shareAllowUploads}
                    onChange={(e) => setShareAllowUploads(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#181715] dark:accent-[#F5F3EE]"
                  />
                  <span>
                    <strong className="text-[#181715] dark:text-[#F5F3EE]">
                      Allow friends to create their own upload folder &amp; upload photos/videos
                    </strong>
                    <span className="mt-1 block text-[11px] leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                      Protected by strict server-side safeguards: strictly confined to this folder, media-only
                      allowlist (JPG, PNG, WebP, HEIC, MP4, MOV, WebM), unique filenames (no overwriting), enforced
                      storage quotas, and zero delete rights.
                    </span>
                  </span>
                </label>

                {shareAllowUploads && (
                  <div className="mt-3.5 grid grid-cols-2 gap-3 border-t border-[#E6E0D6] pt-3 dark:border-[#26262A]">
                    <div>
                      <label className="block text-[11px] font-medium text-[#181715] dark:text-[#F5F3EE]">
                        Max File Size (MB)
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={95}
                        value={shareMaxFileMb}
                        onChange={(e) => setShareMaxFileMb(Math.min(95, Math.max(5, Number(e.target.value) || 50)))}
                        className="mt-1 h-9 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 font-mono text-xs text-[#181715] dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#181715] dark:text-[#F5F3EE]">
                        Total Guest Quota (MB)
                      </label>
                      <input
                        type="number"
                        min={50}
                        max={20480}
                        step={50}
                        value={shareMaxTotalMb}
                        onChange={(e) =>
                          setShareMaxTotalMb(Math.min(20480, Math.max(50, Number(e.target.value) || 2048)))
                        }
                        className="mt-1 h-9 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 font-mono text-xs text-[#181715] dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Optional PIN & Expiration */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    {editingShare?.hasPin ? 'Replace Event PIN' : 'Optional Event PIN'}
                  </label>
                  <input
                    type="password"
                    value={sharePin}
                    onChange={(e) => {
                      setSharePin(e.target.value);
                      if (e.target.value) setShareClearPin(false);
                    }}
                    placeholder={editingShare?.hasPin ? 'Leave blank to keep current PIN' : 'Optional access PIN'}
                    className="mt-1.5 h-10 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-xs text-[#181715] dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  />
                  {editingShare?.hasPin && (
                    <label className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                      <input
                        type="checkbox"
                        checked={shareClearPin}
                        onChange={(e) => setShareClearPin(e.target.checked)}
                      />
                      <span>Remove PIN protection</span>
                    </label>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Link Expiration Date <span className="font-normal text-[#6E685F]">(optional)</span>
                  </label>
                  <input
                    type="date"
                    value={shareExpiresAt}
                    onChange={(e) => setShareExpiresAt(e.target.value)}
                    className="mt-1.5 h-10 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                {editingShare ? (
                  <button
                    type="button"
                    onClick={() => void handleRevokeShare(editingShare)}
                    className="inline-flex h-9 items-center gap-1.5 border border-[#9F4A54]/40 px-3 text-xs font-medium text-[#9F4A54] hover:bg-[#9F4A54]/10 dark:text-[#E18993]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Revoke Link</span>
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingShare}
                    onClick={() => setShareModalOpen(false)}
                    className="h-9 border border-[#DCD5CA] px-4 text-xs text-[#181715] dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingShare}
                    className="inline-flex h-9 items-center gap-1.5 bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
                  >
                    {savingShare && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{editingShare ? 'Save Settings' : 'Create & Copy Link'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete File / Folder Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            onClick={() => !deletingEntry && setDeleteTarget(null)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm NAS file deletion"
            className="relative z-10 w-full max-w-md border border-[#DCD5CA] bg-[#FAF8F5] p-6 shadow-2xl dark:border-[#26262A] dark:bg-[#141416]"
          >
            <h2 className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
              Delete {deleteTarget.isDirectory ? 'Folder' : 'File'} from NAS?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
              Permanently deletes <code className="font-mono text-[#181715] dark:text-[#F5F3EE]">/{deleteTarget.path}</code>
              {deleteTarget.isDirectory ? ' and files inside it' : ''} from your Buffalo NAS. This cannot be undone.
            </p>
            <div className="mt-6 flex justify-end gap-2 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
              <button
                type="button"
                disabled={deletingEntry}
                onClick={() => setDeleteTarget(null)}
                className="h-9 border border-[#DCD5CA] px-4 text-xs text-[#181715] dark:border-[#2C2C32] dark:text-[#F5F3EE]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingEntry}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex h-9 items-center gap-1.5 bg-[#9F4A54] px-4 text-xs font-semibold text-white hover:bg-[#843841] disabled:opacity-50"
              >
                {deletingEntry ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                <span>{deletingEntry ? 'Deleting…' : 'Delete Permanently'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
