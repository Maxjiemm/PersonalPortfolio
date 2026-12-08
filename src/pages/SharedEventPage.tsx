import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import JSZip from 'jszip';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  File as FileIcon,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  createPublicShareFolder,
  fetchPublicShare,
  formatBytes,
  sanitizeClientFilename,
  saveSharePinToken,
  uploadPublicShareFile,
  verifyPublicSharePin,
} from '../lib/api';
import { generateNasPreviewImage } from '../lib/watermark';
import type { PublicShareEntry, PublicShareInfo } from '../types';
import { NasOfflineBanner } from '../components/NasOfflineBanner';
import { useToast } from '../components/Toast';

interface GuestUploadTask {
  id: string;
  file: File;
  filename: string;
  progress: number;
  status: 'queued' | 'preparing' | 'uploading' | 'done' | 'error';
  error?: string;
}

const ALLOWED_MEDIA_EXT_RE = /\.(jpe?g|png|webp|gif|heic|heif|mp4|mov|m4v|webm)$/i;

function formatFolderLabel(slug: string): string {
  return slug
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function SharedEventPage() {
  const { token = '' } = useParams<{ token: string }>();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nasOffline, setNasOffline] = useState(false);
  const [requiresPin, setRequiresPin] = useState(false);
  const [share, setShare] = useState<PublicShareInfo | null>(null);
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<PublicShareEntry[]>([]);
  const [subfolders, setSubfolders] = useState<Array<{ name: string; subPath: string }>>([]);

  // PIN unlock state
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);

  // Guest Upload Drawer state
  const [uploadPanelOpen, setUploadPanelOpen] = useState(false);
  const [uploadTargetFolder, setUploadTargetFolder] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<GuestUploadTask[]>([]);
  const [uploading, setUploading] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Media Lightbox state
  const [activeMedia, setActiveMedia] = useState<PublicShareEntry | null>(null);
  const [lightboxImageLoading, setLightboxImageLoading] = useState(false);

  // Bulk ZIP Download state
  const [zipping, setZipping] = useState(false);
  const [zipProgress, setZipProgress] = useState({ current: 0, total: 0 });

  const loadShare = useCallback(
    async (subPath: string, silent = false) => {
      if (!token) return;
      if (!silent) setLoading(true);
      setError('');
      setNasOffline(false);
      try {
        const res = await fetchPublicShare(token, subPath);
        setShare(res.share);
        setRequiresPin(res.requiresPin);
        setCurrentPath(res.currentPath);
        setEntries(res.entries);
        setSubfolders(res.subfolders);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load shared event';
        if (msg.toLowerCase().includes('temporarily offline') || msg.toLowerCase().includes('unreachable')) {
          setNasOffline(true);
        } else {
          setError(msg);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [token]
  );

  useEffect(() => {
    void loadShare('');
  }, [loadShare]);

  useEffect(() => {
    setUploadTargetFolder(currentPath);
  }, [currentPath]);

  const mediaEntries = useMemo(
    () => entries.filter((e) => !e.isDirectory && (e.kind === 'image' || e.kind === 'video') && (e.previewUrl || e.streamUrl)),
    [entries]
  );

  const otherFiles = useMemo(
    () => entries.filter((e) => !e.isDirectory && e.kind !== 'image' && e.kind !== 'video'),
    [entries]
  );

  const imageEntries = useMemo(
    () => entries.filter((e) => !e.isDirectory && e.kind === 'image' && e.downloadUrl),
    [entries]
  );

  useEffect(() => {
    if (activeMedia && activeMedia.kind === 'image') {
      setLightboxImageLoading(true);
    } else {
      setLightboxImageLoading(false);
    }
  }, [activeMedia?.subPath]);

  // Keyboard navigation in media lightbox
  useEffect(() => {
    if (!activeMedia) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveMedia(null);
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && mediaEntries.length > 1) {
        const idx = mediaEntries.findIndex((m) => m.subPath === activeMedia.subPath);
        if (idx === -1) return;
        const nextIdx =
          e.key === 'ArrowRight'
            ? (idx + 1) % mediaEntries.length
            : (idx - 1 + mediaEntries.length) % mediaEntries.length;
        setActiveMedia(mediaEntries[nextIdx]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeMedia, mediaEntries]);

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !pinInput.trim()) return;
    setVerifyingPin(true);
    setPinError('');
    try {
      const res = await verifyPublicSharePin(token, pinInput.trim());
      if (res.pinToken) {
        saveSharePinToken(token, res.pinToken);
      }
      setPinInput('');
      await loadShare('');
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Incorrect PIN');
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleCreateGuestFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const created = await createPublicShareFolder(token, newFolderName.trim());
      setNewFolderName('');
      setUploadTargetFolder(created.subPath);
      showToast(`Created your folder "${formatFolderLabel(created.name)}"`, 'success');
      await loadShare(created.subPath, true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create folder', 'error');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleGuestUploadFiles = async (fileList: FileList | File[]) => {
    if (!token || !share) return;
    const rawFiles = Array.from(fileList).filter((f) => f.size > 0);
    if (rawFiles.length === 0) return;

    const maxBytes = share.maxFileMb * 1024 * 1024;
    const validFiles: File[] = [];
    let rejectedCount = 0;

    for (const f of rawFiles) {
      if (!ALLOWED_MEDIA_EXT_RE.test(f.name)) {
        rejectedCount++;
        continue;
      }
      if (f.size > maxBytes) {
        showToast(`${f.name} exceeds the ${share.maxFileMb} MB per-file limit`, 'error');
        rejectedCount++;
        continue;
      }
      validFiles.push(f);
    }

    if (rejectedCount > 0 && validFiles.length === 0) {
      showToast('Only photos (JPG, PNG, WebP, GIF, HEIC) and videos (MP4, MOV, WebM) can be uploaded.', 'error');
      return;
    }

    const tasks: GuestUploadTask[] = validFiles.map((file) => ({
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
    const targetSub = uploadTargetFolder;

    for (const task of tasks) {
      setUploadQueue((prev) =>
        prev.map((item) => (item.id === task.id ? { ...item, status: 'preparing', progress: 4 } : item))
      );
      try {
        const preview = await generateNasPreviewImage(task.file, task.filename);
        setUploadQueue((prev) =>
          prev.map((item) => (item.id === task.id ? { ...item, status: 'uploading', progress: 12 } : item))
        );
        const res = await uploadPublicShareFile(
          token,
          task.file,
          targetSub,
          task.filename,
          (pct) => {
            setUploadQueue((prev) =>
              prev.map((item) => (item.id === task.id ? { ...item, progress: Math.max(12, pct) } : item))
            );
          },
          preview?.blob ?? null
        );
        succeeded++;
        setShare((prev) =>
          prev
            ? {
                ...prev,
                totalUploadedBytes: res.totalUploadedBytes,
                remainingBytes: res.remainingBytes,
              }
            : prev
        );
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
    await loadShare(targetSub, true);

    if (failed === 0) {
      showToast(`Shared ${succeeded} ${succeeded === 1 ? 'file' : 'files'} — everyone with the link can now view them!`, 'success');
      window.setTimeout(() => {
        setUploadQueue((prev) => prev.filter((item) => item.status !== 'done'));
      }, 3200);
    } else {
      showToast(`Uploaded ${succeeded} file(s), ${failed} failed`, 'error');
    }
  };

  const handleDownloadFolderZip = async () => {
    if (imageEntries.length === 0 || zipping) return;
    setZipping(true);
    setZipProgress({ current: 0, total: imageEntries.length });
    try {
      const zip = new JSZip();
      let completed = 0;
      for (const item of imageEntries) {
        if (!item.downloadUrl) continue;
        const res = await fetch(item.downloadUrl, { credentials: 'include' });
        if (!res.ok) continue;
        const blob = await res.blob();
        zip.file(item.name, blob);
        completed++;
        setZipProgress({ current: completed, total: imageEntries.length });
      }
      const archive = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(archive);
      const a = document.createElement('a');
      const safeZipName = `${(share?.title || 'shared-event')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')}${currentPath ? `-${currentPath}` : ''}.zip`;
      a.href = url;
      a.download = safeZipName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`Downloaded ${completed} photos as ZIP`, 'success');
    } catch {
      showToast('Could not build ZIP archive — try downloading individual files', 'error');
    } finally {
      setZipping(false);
    }
  };

  if (loading && !share) {
    return (
      <div className="mx-auto flex min-h-[65vh] max-w-md flex-col items-center justify-center gap-3 px-5">
        <Loader2 className="h-5 w-5 animate-spin text-[#6E685F] dark:text-[#9A958C]" />
        <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Opening shared event folder…</p>
      </div>
    );
  }

  if (nasOffline) {
    return (
      <div className="mx-auto max-w-4xl px-5 py-16 sm:px-8">
        <NasOfflineBanner onRetry={() => void loadShare(currentPath)} retrying={loading} />
      </div>
    );
  }

  if (error && !share) {
    return (
      <div className="mx-auto flex min-h-[65vh] max-w-md flex-col items-center justify-center px-5 text-center">
        <div className="w-full border border-[#E6E0D6] bg-[#FAF8F5] p-8 dark:border-[#26262A] dark:bg-[#141416]">
          <p className="font-mono text-[11px] uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
            Shared Event Link
          </p>
          <h1 className="mt-2 font-serif text-3xl font-normal text-[#181715] dark:text-[#F5F3EE]">
            Link Unavailable
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-[#6E685F] dark:text-[#9A958C]">{error}</p>
        </div>
      </div>
    );
  }

  // Event PIN Gate
  if (requiresPin && share) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-5 py-16">
        <div className="w-full border border-[#E6E0D6] bg-[#FAF8F5] p-8 dark:border-[#26262A] dark:bg-[#141416]">
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[#E6E0D6] dark:border-[#26262A]">
            <Lock className="h-4 w-4 text-[#181715] dark:text-[#F5F3EE]" />
          </div>
          <p className="mt-5 font-mono text-[11px] uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
            Private Shared Event
          </p>
          <h1 className="mt-1 font-serif text-3xl font-normal text-[#181715] dark:text-[#F5F3EE]">{share.title}</h1>
          {share.description && (
            <p className="mt-2 text-xs leading-relaxed text-[#6E685F] dark:text-[#9A958C]">{share.description}</p>
          )}

          <form onSubmit={handlePinSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="share-pin-input" className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                Enter Event Access PIN
              </label>
              <input
                id="share-pin-input"
                type="password"
                required
                autoFocus
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Event PIN"
                className="mt-1.5 h-11 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3.5 font-mono text-sm text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
              />
            </div>
            {pinError && <p className="text-xs text-[#9F4A54] dark:text-[#E18993]">{pinError}</p>}
            <button
              type="submit"
              disabled={verifyingPin}
              className="h-11 w-full bg-[#181715] text-xs font-semibold tracking-wide text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
            >
              {verifyingPin ? 'Verifying…' : 'Open Shared Event'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] pb-24">
      {/* Editorial Event Header */}
      <section className="border-b border-[#E6E0D6] bg-[#F3EFE9]/50 dark:border-[#26262A] dark:bg-[#111113]">
        <div className="mx-auto max-w-7xl px-5 py-10 sm:px-8">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div className="max-w-2xl">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#6E685F] dark:text-[#9A958C]">
                max_with_a_camera · Shared Event Archive
              </p>
              <h1 className="mt-2 font-serif text-4xl font-normal leading-tight text-[#181715] sm:text-5xl dark:text-[#F5F3EE]">
                {share?.title}
              </h1>
              {share?.description && (
                <p className="mt-3 text-sm leading-relaxed text-[#6E685F] dark:text-[#9A958C]">{share.description}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {imageEntries.length > 0 && (
                <button
                  type="button"
                  disabled={zipping}
                  onClick={() => void handleDownloadFolderZip()}
                  className="inline-flex h-10 items-center gap-2 border border-[#DCD5CA] bg-[#FAF8F5] px-4 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] disabled:opacity-50 dark:border-[#2C2C32] dark:bg-[#161619] dark:text-[#F5F3EE] dark:hover:bg-[#1F1F24]"
                >
                  {zipping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  <span>
                    {zipping
                      ? `Packing ZIP (${zipProgress.current}/${zipProgress.total})…`
                      : `Download ${imageEntries.length} ${imageEntries.length === 1 ? 'Photo' : 'Photos'} (ZIP)`}
                  </span>
                </button>
              )}

              {share?.allowUploads && (
                <button
                  type="button"
                  onClick={() => setUploadPanelOpen((v) => !v)}
                  className="inline-flex h-10 items-center gap-2 bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploadPanelOpen ? 'Hide Upload Panel' : 'Add Your Photos & Videos'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Subfolder Strip: Browse Main Event Folder + Everyone's Uploaded Folders */}
          <div className="mt-8 flex flex-wrap items-center gap-2 border-t border-[#E6E0D6] pt-5 dark:border-[#26262A]">
            <button
              type="button"
              onClick={() => void loadShare('')}
              className={`inline-flex h-9 items-center gap-1.5 border px-3.5 text-xs font-medium transition-colors ${
                currentPath === ''
                  ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                  : 'border-[#DCD5CA] bg-[#FAF8F5] text-[#181715] hover:border-[#181715] dark:border-[#2C2C32] dark:bg-[#141416] dark:text-[#F5F3EE]'
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Main Event Folder</span>
            </button>

            {subfolders.map((folder) => {
              const active = currentPath === folder.subPath;
              return (
                <button
                  key={folder.subPath}
                  type="button"
                  onClick={() => void loadShare(folder.subPath)}
                  className={`inline-flex h-9 items-center gap-1.5 border px-3.5 text-xs font-medium transition-colors ${
                    active
                      ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                      : 'border-[#DCD5CA] bg-[#FAF8F5] text-[#181715] hover:border-[#181715] dark:border-[#2C2C32] dark:bg-[#141416] dark:text-[#F5F3EE]'
                  }`}
                >
                  <Folder className="h-3.5 w-3.5" />
                  <span>{formatFolderLabel(folder.name)}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => void loadShare(currentPath)}
              title="Refresh gallery"
              className="ml-auto inline-flex h-9 w-9 items-center justify-center border border-[#DCD5CA] bg-[#FAF8F5] text-[#6E685F] hover:text-[#181715] dark:border-[#2C2C32] dark:bg-[#141416] dark:text-[#9A958C]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl px-5 pt-8 sm:px-8">
        {/* Safe Guest Upload Drawer (Create Your Own Folder + Upload Photos & Videos) */}
        {share?.allowUploads && uploadPanelOpen && (
          <section className="mb-10 border border-[#181715]/25 bg-[#F3EFE9]/55 p-6 dark:border-[#F5F3EE]/20 dark:bg-[#141416]">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E6E0D6] pb-4 dark:border-[#26262A]">
              <div>
                <h2 className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                  Share Your Photos &amp; Videos From This Event
                </h2>
                <p className="mt-1 text-xs text-[#6E685F] dark:text-[#9A958C]">
                  Create a folder with your name (or pick an existing folder) and drop your photos &amp; videos.
                  Everything uploaded here becomes viewable and downloadable by everyone with this event link.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUploadPanelOpen(false)}
                aria-label="Close upload panel"
                className="inline-flex h-8 w-8 items-center justify-center text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Step 1: Create Your Own Folder or Pick Destination */}
              <div className="space-y-4 lg:col-span-5">
                <div>
                  <label className="block text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
                    1. Create Your Own Upload Folder
                  </label>
                  <form onSubmit={handleCreateGuestFolder} className="mt-2 flex gap-2">
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="Your name (e.g. Sarah's Camera)"
                      className="h-10 flex-1 border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                    />
                    <button
                      type="submit"
                      disabled={creatingFolder || newFolderName.trim().length < 2}
                      className="inline-flex h-10 items-center gap-1.5 bg-[#181715] px-3.5 text-xs font-semibold text-[#FAF8F5] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
                    >
                      {creatingFolder ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FolderPlus className="h-3.5 w-3.5" />
                      )}
                      <span>Create</span>
                    </button>
                  </form>
                </div>

                <div>
                  <label
                    htmlFor="guest-upload-folder-select"
                    className="block text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]"
                  >
                    Uploading Into Folder
                  </label>
                  <select
                    id="guest-upload-folder-select"
                    value={uploadTargetFolder}
                    onChange={(e) => setUploadTargetFolder(e.target.value)}
                    className="mt-1.5 h-10 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  >
                    <option value="">Main Event Folder</option>
                    {subfolders.map((f) => (
                      <option key={f.subPath} value={f.subPath}>
                        {formatFolderLabel(f.name)} (/{f.subPath})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-start gap-2 border border-[#E6E0D6] bg-[#FAF8F5] p-3 text-[11px] leading-relaxed text-[#6E685F] dark:border-[#26262A] dark:bg-[#111113] dark:text-[#9A958C]">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D] dark:text-[#34D399]" />
                  <span>
                    Accepted formats: JPG, PNG, WebP, GIF, HEIC, MP4, MOV, WebM · Max{' '}
                    <strong className="text-[#181715] dark:text-[#F5F3EE]">{share.maxFileMb} MB</strong> per file ·{' '}
                    <strong className="text-[#181715] dark:text-[#F5F3EE]">{formatBytes(share.remainingBytes)}</strong>{' '}
                    remaining in this event&apos;s shared quota.
                  </span>
                </div>
              </div>

              {/* Step 2: Drag & Drop Upload Zone */}
              <div className="lg:col-span-7">
                <label className="block text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
                  2. Drop Photos &amp; Videos
                </label>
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
                    if (e.dataTransfer.files?.length) void handleGuestUploadFiles(e.dataTransfer.files);
                  }}
                  className={`mt-2 flex min-h-[168px] flex-col items-center justify-center border border-dashed p-6 text-center transition-colors ${
                    draggingOver
                      ? 'border-[#181715] bg-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#1B1B20]'
                      : 'border-[#CFC7BA] bg-[#FAF8F5]/80 dark:border-[#32323A] dark:bg-[#0F0F12]'
                  }`}
                >
                  <Upload className="h-6 w-6 text-[#6E685F] dark:text-[#9A958C]" />
                  <p className="mt-2 text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Drag &amp; drop photos or videos here
                  </p>
                  <p className="mt-1 text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                    Destination:{' '}
                    <span className="font-mono text-[#181715] dark:text-[#F5F3EE]">
                      {uploadTargetFolder ? `/${uploadTargetFolder}` : 'Main Event Folder'}
                    </span>
                  </p>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-4 inline-flex h-9 items-center gap-1.5 bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Choose Photos &amp; Videos</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*,video/*,.heic,.heif"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files) void handleGuestUploadFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </div>

                {/* Live Guest Upload Progress */}
                {uploadQueue.length > 0 && (
                  <div className="mt-3 space-y-2 border border-[#E6E0D6] bg-[#FAF8F5] p-3 dark:border-[#26262A] dark:bg-[#111113]">
                    {uploadQueue.map((task) => (
                      <div key={task.id} className="text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-[#181715] dark:text-[#F5F3EE]">{task.filename}</span>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 font-mono tabular-nums ${
                              task.status === 'error'
                                ? 'text-[#9F4A54] dark:text-[#E18993]'
                                : task.status === 'done'
                                  ? 'text-[#15803D] dark:text-[#34D399]'
                                  : 'text-[#6E685F] dark:text-[#9A958C]'
                            }`}
                          >
                            {task.status === 'done' && <Check className="h-3 w-3" />}
                            {task.status === 'error'
                              ? task.error || 'Failed'
                              : task.status === 'done'
                                ? 'Shared'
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
                )}
              </div>
            </div>
          </section>
        )}

        {/* Current Folder Summary Line */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
            <span className="font-medium text-[#181715] dark:text-[#F5F3EE]">
              {currentPath ? formatFolderLabel(currentPath) : 'Main Event Folder'}
            </span>
            <span>·</span>
            <span className="font-mono tabular-nums">
              {mediaEntries.length} {mediaEntries.length === 1 ? 'photo / video' : 'photos & videos'}
            </span>
          </div>

          {currentPath && (
            <button
              type="button"
              onClick={() => void loadShare('')}
              className="text-xs text-[#6E685F] underline hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
            >
              ← Back to Main Event Folder
            </button>
          )}
        </div>

        {/* Media Gallery Grid */}
        {loading ? (
          <div className="flex min-h-[260px] items-center justify-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading photos &amp; videos…</span>
          </div>
        ) : mediaEntries.length === 0 && otherFiles.length === 0 ? (
          <div className="flex min-h-[280px] flex-col items-center justify-center border border-[#E6E0D6] bg-[#FAF8F5] p-10 text-center dark:border-[#26262A] dark:bg-[#111113]">
            <ImageIcon className="h-8 w-8 text-[#6E685F]/60 dark:text-[#9A958C]/60" />
            <p className="mt-3 font-serif text-2xl text-[#181715] dark:text-[#F5F3EE]">
              No photos or videos in this folder yet
            </p>
            <p className="mt-1.5 max-w-sm text-xs text-[#6E685F] dark:text-[#9A958C]">
              {share?.allowUploads
                ? 'Be the first to drop your camera roll photos or videos here!'
                : 'Check back shortly or browse another folder above.'}
            </p>
            {share?.allowUploads && !uploadPanelOpen && (
              <button
                type="button"
                onClick={() => setUploadPanelOpen(true)}
                className="mt-5 inline-flex h-10 items-center gap-2 bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Add Your Photos &amp; Videos</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-8">
            {mediaEntries.length > 0 && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {mediaEntries.map((item) => (
                  <div
                    key={item.subPath}
                    className="group relative flex flex-col overflow-hidden border border-[#E6E0D6] bg-[#FAF8F5] transition-colors hover:border-[#181715]/45 dark:border-[#26262A] dark:bg-[#141416] dark:hover:border-[#F5F3EE]/40"
                  >
                    <button
                      type="button"
                      onClick={() => setActiveMedia(item)}
                      className="relative aspect-[4/3] w-full overflow-hidden bg-[#EFEAE2] dark:bg-[#1B1B20]"
                    >
                      {item.kind === 'video' ? (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[#181715] dark:text-[#F5F3EE]">
                          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[#181715]/25 bg-[#FAF8F5]/90 transition-transform group-hover:scale-105 dark:border-[#F5F3EE]/25 dark:bg-[#141416]/90">
                            <Play className="ml-0.5 h-5 w-5" />
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
                            <Film className="h-3 w-3" />
                            <span>Play Video</span>
                          </span>
                        </div>
                      ) : (
                        <img
                          src={item.previewUrl || item.streamUrl || ''}
                          alt={item.name}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                      )}
                    </button>

                    <div className="flex items-center justify-between gap-2 border-t border-[#E6E0D6] px-3 py-2 dark:border-[#26262A]">
                      <div className="min-w-0">
                        <p className="truncate text-xs text-[#181715] dark:text-[#F5F3EE]" title={item.name}>
                          {item.name}
                        </p>
                        <p className="font-mono text-[10px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                          {formatBytes(item.size)}
                        </p>
                      </div>

                      {item.downloadUrl && (
                        <a
                          href={item.downloadUrl}
                          download={item.name}
                          title={`Download ${item.name}`}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center border border-[#DCD5CA] text-[#181715] transition-colors hover:bg-[#181715] hover:text-[#FAF8F5] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#F5F3EE] dark:hover:text-[#0B0B0C]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Any non-photo/video downloadable files Max shared */}
            {otherFiles.length > 0 && (
              <div className="border border-[#E6E0D6] bg-[#FAF8F5] dark:border-[#26262A] dark:bg-[#111113]">
                <div className="border-b border-[#E6E0D6] px-4 py-2.5 text-xs font-medium text-[#6E685F] dark:border-[#26262A] dark:text-[#9A958C]">
                  Other Shared Files
                </div>
                <div className="divide-y divide-[#E6E0D6] dark:divide-[#26262A]">
                  {otherFiles.map((file) => (
                    <div key={file.subPath} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <FileIcon className="h-4 w-4 shrink-0 text-[#6E685F] dark:text-[#9A958C]" />
                        <span className="truncate font-medium text-[#181715] dark:text-[#F5F3EE]">{file.name}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                          {formatBytes(file.size)}
                        </span>
                        {file.downloadUrl && (
                          <a
                            href={file.downloadUrl}
                            download={file.name}
                            className="inline-flex h-8 items-center gap-1.5 border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Download</span>
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Full-Screen Photo & Video Viewer Modal */}
      {activeMedia && (activeMedia.previewUrl || activeMedia.streamUrl) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/92 p-4">
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden border border-white/15 bg-[#0B0B0C]">
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 text-white">
              <div className="min-w-0">
                <p className="truncate font-mono text-xs">{activeMedia.name}</p>
                <p className="font-mono text-[10px] text-white/60">
                  {formatBytes(activeMedia.size)}
                  {activeMedia.kind === 'image' && activeMedia.hasPreview
                    ? ' · Fast preview — download for full resolution'
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {activeMedia.downloadUrl && (
                  <a
                    href={activeMedia.downloadUrl}
                    download={activeMedia.name}
                    className="inline-flex h-8 items-center gap-1.5 border border-white/25 bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/20"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Original</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setActiveMedia(null)}
                  aria-label="Close viewer"
                  className="inline-flex h-8 w-8 items-center justify-center border border-white/20 text-white hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
              {mediaEntries.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const idx = mediaEntries.findIndex((m) => m.subPath === activeMedia.subPath);
                      const prev = mediaEntries[(idx - 1 + mediaEntries.length) % mediaEntries.length];
                      if (prev) setActiveMedia(prev);
                    }}
                    aria-label="Previous"
                    className="absolute left-4 z-10 inline-flex h-10 w-10 items-center justify-center border border-white/20 bg-black/60 text-white hover:bg-black/85"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const idx = mediaEntries.findIndex((m) => m.subPath === activeMedia.subPath);
                      const next = mediaEntries[(idx + 1) % mediaEntries.length];
                      if (next) setActiveMedia(next);
                    }}
                    aria-label="Next"
                    className="absolute right-4 z-10 inline-flex h-10 w-10 items-center justify-center border border-white/20 bg-black/60 text-white hover:bg-black/85"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}

              {activeMedia.kind === 'video' ? (
                <video
                  key={activeMedia.streamUrl}
                  src={activeMedia.streamUrl || ''}
                  controls
                  autoPlay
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
                    key={activeMedia.previewUrl || activeMedia.streamUrl}
                    ref={(el) => {
                      if (el?.complete && el.naturalWidth > 0) setLightboxImageLoading(false);
                    }}
                    src={activeMedia.previewUrl || activeMedia.streamUrl || ''}
                    alt={activeMedia.name}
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
    </div>
  );
}
