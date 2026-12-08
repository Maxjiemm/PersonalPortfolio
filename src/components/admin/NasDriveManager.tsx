import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  File as FileIcon,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Lock,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Share2,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  NAS_CHUNK_SIZE_BYTES,
  NAS_MAX_CHUNKED_FILE_BYTES,
  NAS_SINGLE_UPLOAD_LIMIT_BYTES,
  createAdminNasFolder,
  createAdminNasShare,
  deleteAdminNasEntry,
  deleteAdminNasShare,
  fetchAdminNasFiles,
  formatBytes,
  moveAdminNasEntry,
  sanitizeClientFilename,
  updateAdminNasShare,
  uploadAdminNasFile,
  uploadAdminNasFileChunked,
  uploadAdminNasPreview,
  type NasUploadError,
} from '../../lib/api';
import { TERMUX_CHUNK_UPLOAD_SNIPPET } from '../../lib/nasSnippets';
import { generateNasPreviewImage } from '../../lib/watermark';
import type { NasDriveEntry, NasShareRecord } from '../../types';
import { useToast } from '../Toast';
import { NasContextMenu, type NasContextMenuState } from './NasContextMenu';
import { NasMoveModal } from './NasMoveModal';

interface UploadTask {
  id: string;
  file: File;
  filename: string;
  sizeBytes: number;
  progress: number;
  status: 'queued' | 'preparing' | 'uploading' | 'done' | 'error';
  error?: string;
  chunked?: boolean;
  chunkIndex?: number;
  totalChunks?: number;
  finalizing?: boolean;
  retrying?: boolean;
  gatewayChunkUnsupported?: boolean;
}

interface LargeFileWarningState {
  chunkedCount: number;
  largestName: string;
  largestBytes: number;
  rejectedTooBig: string[];
}

interface BatchActivityState {
  kind: 'move' | 'delete';
  current: number;
  total: number;
  currentName: string;
  destinationLabel?: string;
}

type TypeFilter = 'all' | 'folders' | 'image' | 'video' | 'other';
type SortField = 'name' | 'size' | 'modified';
type SortDir = 'asc' | 'desc';

const INTERNAL_DRAG_MIME = 'application/x-mwac-nas-paths';
const LONG_PRESS_MS = 420;

function slugifyFolder(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’]+/g, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 64);
}

function getParentFolder(relativePath: string): string {
  const parts = relativePath.split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

function formatDateShort(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function canDropEntriesIntoFolder(destFolder: string, items: NasDriveEntry[]): boolean {
  if (items.length === 0) return false;
  for (const item of items) {
    if (item.isDirectory && (destFolder === item.path || destFolder.startsWith(`${item.path}/`))) {
      return false;
    }
  }
  return items.some((item) => getParentFolder(item.path) !== destFolder);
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
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [sortBy, setSortBy] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Responsive Touch / Phone Mode
  const [isTouchLayout, setIsTouchLayout] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(max-width: 1023px), (pointer: coarse)').matches;
  });
  const [mobileSelectMode, setMobileSelectMode] = useState(false);
  const [mobileSharesOpen, setMobileSharesOpen] = useState(false);

  // Long-press gesture refs for touch selection
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  // Swipe gesture refs for mobile lightbox
  const lightboxTouchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  // External file upload drag-over vs Internal NAS item drag-and-drop move
  const [draggingExternalOver, setDraggingExternalOver] = useState(false);
  const [draggingEntries, setDraggingEntries] = useState<NasDriveEntry[]>([]);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);

  // Google Drive–style Multi-Selection & Shift+Click Range Anchor
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [lastSelectedPath, setLastSelectedPath] = useState<string | null>(null);

  // Right-click Context Menu / Mobile Action Sheet
  const [contextMenu, setContextMenu] = useState<NasContextMenuState | null>(null);

  // Move To… Modal & Rename Modal
  const [moveModalEntries, setMoveModalEntries] = useState<NasDriveEntry[] | null>(null);
  const [renameTarget, setRenameTarget] = useState<NasDriveEntry | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  // Batch Move / Delete Live Progress Panel
  const [batchActivity, setBatchActivity] = useState<BatchActivityState | null>(null);

  // Create Folder modal / inline state
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  // Sequential Upload Queue & Large-File Chunked Warning
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadQueue, setUploadQueue] = useState<UploadTask[]>([]);
  const [uploading, setUploading] = useState(false);
  const [largeFileWarning, setLargeFileWarning] = useState<LargeFileWarningState | null>(null);
  const [showChunkSnippet, setShowChunkSnippet] = useState(false);
  const [copiedChunkSnippet, setCopiedChunkSnippet] = useState(false);

  // Preview Lightbox Modal
  const [previewEntry, setPreviewEntry] = useState<NasDriveEntry | null>(null);
  const [lightboxImageLoading, setLightboxImageLoading] = useState(false);

  // Legacy Preview Backfill State
  const [buildingPreviews, setBuildingPreviews] = useState(false);
  const [previewBuildProgress, setPreviewBuildProgress] = useState({ current: 0, total: 0 });

  // Delete Entry / Batch Confirmation
  const [deleteTargets, setDeleteTargets] = useState<NasDriveEntry[] | null>(null);
  const [deletingEntries, setDeletingEntries] = useState(false);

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

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px), (pointer: coarse)');
    const sync = () => setIsTouchLayout(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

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
      const livePaths = new Set(res.entries.map((e) => e.path));
      setSelectedPaths((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set<string>();
        prev.forEach((p) => {
          if (livePaths.has(p)) next.add(p);
        });
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read NAS directory');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFolder('');
  }, [loadFolder]);

  const clearSelection = useCallback(() => {
    setSelectedPaths(new Set());
    setLastSelectedPath(null);
    setMobileSelectMode(false);
  }, []);

  const navigateTo = useCallback(
    (path: string) => {
      setSearch('');
      setTypeFilter('all');
      setContextMenu(null);
      setMobileSharesOpen(false);
      clearSelection();
      void loadFolder(path);
    },
    [clearSelection, loadFolder]
  );

  const breadcrumbs = useMemo(() => {
    if (!currentPath) return [];
    const parts = currentPath.split('/').filter(Boolean);
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join('/'),
    }));
  }, [currentPath]);

  const displayedEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = entries.filter((e) => {
      if (q && !e.name.toLowerCase().includes(q)) return false;
      if (typeFilter === 'folders') return e.isDirectory;
      if (typeFilter === 'image') return !e.isDirectory && e.kind === 'image';
      if (typeFilter === 'video') return !e.isDirectory && e.kind === 'video';
      if (typeFilter === 'other') return !e.isDirectory && e.kind !== 'image' && e.kind !== 'video';
      return true;
    });

    const dirMultiplier = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      if (sortBy === 'size') {
        const diff = (a.size - b.size) * dirMultiplier;
        if (diff !== 0) return diff;
      } else if (sortBy === 'modified') {
        const ta = a.modifiedAt ? Date.parse(a.modifiedAt) || 0 : 0;
        const tb = b.modifiedAt ? Date.parse(b.modifiedAt) || 0 : 0;
        const diff = (ta - tb) * dirMultiplier;
        if (diff !== 0) return diff;
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * dirMultiplier;
    });
  }, [entries, search, typeFilter, sortBy, sortDir]);

  const displayedFolders = useMemo(
    () => displayedEntries.filter((e) => e.isDirectory),
    [displayedEntries]
  );

  const displayedFiles = useMemo(
    () => displayedEntries.filter((e) => !e.isDirectory),
    [displayedEntries]
  );

  const selectedEntries = useMemo(
    () => displayedEntries.filter((e) => selectedPaths.has(e.path)),
    [displayedEntries, selectedPaths]
  );

  const selectedDownloadableFiles = useMemo(
    () => selectedEntries.filter((e) => !e.isDirectory && Boolean(e.downloadUrl)),
    [selectedEntries]
  );

  const selectedTotalBytes = useMemo(
    () => selectedEntries.reduce((sum, item) => sum + (item.isDirectory ? 0 : item.size), 0),
    [selectedEntries]
  );

  const previewableMedia = useMemo(
    () =>
      displayedEntries.filter(
        (e) => !e.isDirectory && (e.kind === 'image' || e.kind === 'video') && (e.previewUrl || e.streamUrl)
      ),
    [displayedEntries]
  );

  const previewIndex = useMemo(
    () => (previewEntry ? previewableMedia.findIndex((item) => item.path === previewEntry.path) : -1),
    [previewEntry, previewableMedia]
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

  const openEntry = useCallback(
    (entry: NasDriveEntry) => {
      if (entry.isDirectory) {
        navigateTo(entry.path);
      } else if (entry.kind === 'image' || entry.kind === 'video') {
        setPreviewEntry(entry);
      } else if (entry.downloadUrl) {
        const a = document.createElement('a');
        a.href = entry.downloadUrl;
        a.download = entry.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    },
    [navigateTo]
  );

  const triggerDownloadFiles = useCallback(
    (files: NasDriveEntry[]) => {
      const valid = files.filter((f) => !f.isDirectory && Boolean(f.downloadUrl));
      if (valid.length === 0) return;
      valid.forEach((file, idx) => {
        window.setTimeout(() => {
          const a = document.createElement('a');
          a.href = file.downloadUrl!;
          a.download = file.name;
          document.body.appendChild(a);
          a.click();
          a.remove();
        }, idx * 260);
      });
      if (valid.length > 1) {
        showToast(`Starting ${valid.length} full-size downloads…`, 'default');
      }
    },
    [showToast]
  );

  const isSelectingOnTouch = mobileSelectMode || selectedPaths.size > 0;

  // Unified click/tap handler:
  // - Touch/Phone normal mode: single tap opens folder or previews photo/video immediately!
  // - Touch/Phone selection mode (after long-press or tapping "Select"): single tap toggles item!
  // - Desktop: click selects, Shift+click range selects, Ctrl/Cmd+click toggles, double-click opens!
  const handleItemActivate = useCallback(
    (e: React.MouseEvent, entry: NasDriveEntry, forceToggle = false) => {
      e.stopPropagation();
      setContextMenu(null);

      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }

      if (isTouchLayout && !forceToggle) {
        if (!isSelectingOnTouch) {
          openEntry(entry);
          return;
        }
        // In touch selection mode, every tap cleanly toggles selection
        setSelectedPaths((prev) => {
          const next = new Set(prev);
          if (next.has(entry.path)) next.delete(entry.path);
          else next.add(entry.path);
          if (next.size === 0) setMobileSelectMode(false);
          return next;
        });
        setLastSelectedPath(entry.path);
        return;
      }

      const isShift = e.shiftKey && !forceToggle;
      const isMetaToggle = forceToggle || e.metaKey || e.ctrlKey;

      if (isShift) {
        const targetIdx = displayedEntries.findIndex((item) => item.path === entry.path);
        const anchorIdx = lastSelectedPath
          ? displayedEntries.findIndex((item) => item.path === lastSelectedPath)
          : 0;
        if (targetIdx !== -1) {
          const start = Math.min(anchorIdx === -1 ? 0 : anchorIdx, targetIdx);
          const end = Math.max(anchorIdx === -1 ? 0 : anchorIdx, targetIdx);
          setSelectedPaths((prev) => {
            const next = e.metaKey || e.ctrlKey ? new Set(prev) : new Set<string>();
            for (let i = start; i <= end; i++) {
              next.add(displayedEntries[i].path);
            }
            return next;
          });
          if (!lastSelectedPath) setLastSelectedPath(displayedEntries[start].path);
          return;
        }
      }

      if (isMetaToggle) {
        setSelectedPaths((prev) => {
          const next = new Set(prev);
          if (next.has(entry.path)) next.delete(entry.path);
          else next.add(entry.path);
          if (isTouchLayout) setMobileSelectMode(next.size > 0);
          return next;
        });
        setLastSelectedPath(entry.path);
        return;
      }

      // Desktop plain single click: select only this item
      setSelectedPaths(new Set([entry.path]));
      setLastSelectedPath(entry.path);
    },
    [displayedEntries, isSelectingOnTouch, isTouchLayout, lastSelectedPath, openEntry]
  );

  // Touch long-press handlers to enter multi-select cleanly on phones
  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  const handleTouchStartItem = useCallback(
    (e: React.TouchEvent, entry: NasDriveEntry) => {
      if (!isTouchLayout || e.touches.length !== 1) return;
      cancelLongPress();
      const touch = e.touches[0];
      longPressStartRef.current = { x: touch.clientX, y: touch.clientY };
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        suppressNextClickRef.current = true;
        setMobileSelectMode(true);
        setSelectedPaths((prev) => {
          const next = new Set(prev);
          next.add(entry.path);
          return next;
        });
        setLastSelectedPath(entry.path);
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate(15);
          } catch {
            // ignore unsupported haptics
          }
        }
      }, LONG_PRESS_MS);
    },
    [cancelLongPress, isTouchLayout]
  );

  const handleTouchMoveItem = useCallback(
    (e: React.TouchEvent) => {
      if (!longPressStartRef.current || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = Math.abs(touch.clientX - longPressStartRef.current.x);
      const dy = Math.abs(touch.clientY - longPressStartRef.current.y);
      if (dx > 10 || dy > 10) {
        cancelLongPress();
      }
    },
    [cancelLongPress]
  );

  const handleItemContextMenu = useCallback(
    (e: React.MouseEvent, entry: NasDriveEntry) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isTouchLayout && !selectedPaths.has(entry.path)) {
        setSelectedPaths(new Set([entry.path]));
        setLastSelectedPath(entry.path);
      }
      setContextMenu({ x: e.clientX, y: e.clientY, entry });
    },
    [isTouchLayout, selectedPaths]
  );

  const openMoreMenuForEntry = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>, entry: NasDriveEntry) => {
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      if (!isTouchLayout && !selectedPaths.has(entry.path)) {
        setSelectedPaths(new Set([entry.path]));
        setLastSelectedPath(entry.path);
      }
      setContextMenu({ x: rect.left, y: rect.bottom + 4, entry });
    },
    [isTouchLayout, selectedPaths]
  );

  const openRenameDialog = useCallback((entry: NasDriveEntry) => {
    setRenameTarget(entry);
    setRenameValue(entry.name);
  }, []);

  useEffect(() => {
    if (!renameTarget) return;
    const timer = window.setTimeout(() => {
      const input = renameInputRef.current;
      if (!input) return;
      input.focus();
      if (!renameTarget.isDirectory) {
        const dotIdx = renameTarget.name.lastIndexOf('.');
        if (dotIdx > 0) {
          input.setSelectionRange(0, dotIdx);
          return;
        }
      }
      input.select();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [renameTarget]);

  useEffect(() => {
    if (previewEntry && previewEntry.kind === 'image') {
      setLightboxImageLoading(true);
    } else {
      setLightboxImageLoading(false);
    }
  }, [previewEntry?.path]);

  const stepLightbox = useCallback(
    (delta: 1 | -1) => {
      if (!previewEntry || previewableMedia.length < 2) return;
      const idx = previewableMedia.findIndex((item) => item.path === previewEntry.path);
      if (idx === -1) return;
      const nextIdx = (idx + delta + previewableMedia.length) % previewableMedia.length;
      setPreviewEntry(previewableMedia[nextIdx]);
    },
    [previewEntry, previewableMedia]
  );

  // Global keyboard shortcuts (Google Drive ergonomics)
  useEffect(() => {
    const anyModalOpen = Boolean(
      previewEntry ||
        moveModalEntries ||
        renameTarget ||
        deleteTargets ||
        shareModalOpen ||
        newFolderOpen ||
        mobileSharesOpen
    );

    const onKey = (e: KeyboardEvent) => {
      if (previewEntry) {
        if (e.key === 'Escape') {
          setPreviewEntry(null);
        } else if (e.key === 'ArrowRight') {
          stepLightbox(1);
        } else if (e.key === 'ArrowLeft') {
          stepLightbox(-1);
        }
        return;
      }

      if (anyModalOpen) return;

      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTyping) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        if (displayedEntries.length > 0) {
          e.preventDefault();
          setSelectedPaths(new Set(displayedEntries.map((item) => item.path)));
          setLastSelectedPath(displayedEntries[0].path);
        }
        return;
      }

      if (e.key === 'Escape') {
        if (contextMenu) setContextMenu(null);
        else if (selectedPaths.size > 0 || mobileSelectMode) clearSelection();
        return;
      }

      if (e.key === 'F2' && selectedEntries.length === 1) {
        e.preventDefault();
        openRenameDialog(selectedEntries[0]);
        return;
      }

      if (e.key === 'Enter' && selectedEntries.length === 1) {
        e.preventDefault();
        openEntry(selectedEntries[0]);
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedEntries.length > 0 && !batchActivity) {
        e.preventDefault();
        setDeleteTargets(selectedEntries);
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    previewEntry,
    stepLightbox,
    moveModalEntries,
    renameTarget,
    deleteTargets,
    shareModalOpen,
    newFolderOpen,
    mobileSharesOpen,
    displayedEntries,
    selectedEntries,
    selectedPaths.size,
    mobileSelectMode,
    contextMenu,
    batchActivity,
    clearSelection,
    openRenameDialog,
    openEntry,
  ]);

  // Execute sequential move of 1 or many selected items into destinationFolder
  const executeMoveEntries = useCallback(
    async (itemsToMove: NasDriveEntry[], destinationFolder: string) => {
      if (batchActivity || itemsToMove.length === 0) return;

      const validItems = itemsToMove.filter((item) => {
        if (getParentFolder(item.path) === destinationFolder) return false;
        if (item.isDirectory && (destinationFolder === item.path || destinationFolder.startsWith(`${item.path}/`))) {
          return false;
        }
        return true;
      });

      if (validItems.length === 0) {
        showToast('Items are already in that folder', 'default');
        return;
      }

      setMoveModalEntries(null);
      if (previewEntry && validItems.some((item) => item.path === previewEntry.path)) {
        setPreviewEntry(null);
      }

      const destLabel = destinationFolder ? `/${destinationFolder}` : '/ (NAS Root)';
      let moved = 0;
      let failed = 0;
      let lastErr = '';

      for (let i = 0; i < validItems.length; i++) {
        const item = validItems[i];
        setBatchActivity({
          kind: 'move',
          current: i + 1,
          total: validItems.length,
          currentName: item.name,
          destinationLabel: destLabel,
        });
        try {
          const res = await moveAdminNasEntry({
            path: item.path,
            isDirectory: item.isDirectory,
            destinationFolder,
            autoDeduplicate: true,
          });
          if (res.moved || res.skippedSameLocation) moved++;
        } catch (err) {
          failed++;
          lastErr = err instanceof Error ? err.message : 'Move failed';
        }
      }

      setBatchActivity(null);
      clearSelection();
      await loadFolder(currentPath, true);

      if (failed === 0) {
        showToast(`Moved ${moved} ${moved === 1 ? 'item' : 'items'} to ${destLabel}`, 'success');
      } else if (moved > 0) {
        showToast(`Moved ${moved} item(s), ${failed} failed (${lastErr})`, 'error');
      } else {
        showToast(lastErr || 'Could not move selected items', 'error');
      }
    },
    [batchActivity, clearSelection, currentPath, loadFolder, previewEntry, showToast]
  );

  // Desktop Drag-and-Drop handlers for moving selected items
  const handleItemDragStart = (e: React.DragEvent, entry: NasDriveEntry) => {
    if (isTouchLayout || batchActivity) {
      e.preventDefault();
      return;
    }

    const toDrag = selectedPaths.has(entry.path) && selectedEntries.length > 0 ? selectedEntries : [entry];
    if (!selectedPaths.has(entry.path)) {
      setSelectedPaths(new Set([entry.path]));
      setLastSelectedPath(entry.path);
    }

    setDraggingEntries(toDrag);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(INTERNAL_DRAG_MIME, JSON.stringify(toDrag.map((i) => i.path)));
    e.dataTransfer.setData('text/plain', toDrag.map((i) => i.name).join(', '));

    const ghost = document.createElement('div');
    ghost.style.position = 'fixed';
    ghost.style.top = '-999px';
    ghost.style.left = '-999px';
    ghost.style.padding = '7px 12px';
    ghost.style.background = '#181715';
    ghost.style.color = '#FAF8F5';
    ghost.style.fontSize = '12px';
    ghost.style.fontWeight = '600';
    ghost.style.fontFamily = 'ui-sans-serif, system-ui, sans-serif';
    ghost.style.border = '1px solid rgba(250,248,245,0.25)';
    ghost.style.boxShadow = '0 10px 25px rgba(0,0,0,0.28)';
    ghost.style.whiteSpace = 'nowrap';
    ghost.textContent = toDrag.length === 1 ? `Move "${toDrag[0].name}"` : `Move ${toDrag.length} items`;
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, 14, 14);
    window.setTimeout(() => ghost.remove(), 0);
  };

  const handleItemDragEnd = () => {
    setDraggingEntries([]);
    setDropTargetPath(null);
  };

  const handleFolderTargetDragOver = (e: React.DragEvent, destFolder: string) => {
    if (draggingEntries.length === 0) return;
    if (!canDropEntriesIntoFolder(destFolder, draggingEntries)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (dropTargetPath !== destFolder) setDropTargetPath(destFolder);
  };

  const handleFolderTargetDragLeave = (e: React.DragEvent, destFolder: string) => {
    if (draggingEntries.length === 0) return;
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) return;
    if (dropTargetPath === destFolder) setDropTargetPath(null);
  };

  const handleFolderTargetDrop = (e: React.DragEvent, destFolder: string) => {
    if (draggingEntries.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const items = draggingEntries;
    setDraggingEntries([]);
    setDropTargetPath(null);
    if (canDropEntriesIntoFolder(destFolder, items)) {
      void executeMoveEntries(items, destFolder);
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    const nextName = renameValue.trim();
    if (nextName === renameTarget.name) {
      setRenameTarget(null);
      return;
    }

    setRenaming(true);
    try {
      const res = await moveAdminNasEntry({
        path: renameTarget.path,
        isDirectory: renameTarget.isDirectory,
        destinationFolder: getParentFolder(renameTarget.path),
        newName: nextName,
        autoDeduplicate: false,
      });
      showToast(`Renamed to "${res.name}"`, 'success');
      if (previewEntry?.path === renameTarget.path) setPreviewEntry(null);
      setRenameTarget(null);
      clearSelection();
      await loadFolder(currentPath, true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to rename item', 'error');
    } finally {
      setRenaming(false);
    }
  };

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

  const handleCopyChunkSnippet = async () => {
    try {
      await navigator.clipboard.writeText(TERMUX_CHUNK_UPLOAD_SNIPPET);
      setCopiedChunkSnippet(true);
      showToast('Termux /api/upload-chunk snippet copied', 'success');
      window.setTimeout(() => setCopiedChunkSnippet(false), 2400);
    } catch {
      showToast('Clipboard blocked by browser', 'error');
    }
  };

  const enqueueFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f.size > 0);
    if (files.length === 0) return;

    const largeFiles = files.filter(
      (f) => f.size > NAS_SINGLE_UPLOAD_LIMIT_BYTES && f.size <= NAS_MAX_CHUNKED_FILE_BYTES
    );
    const rejectedTooBig = files.filter((f) => f.size > NAS_MAX_CHUNKED_FILE_BYTES);

    if (largeFiles.length > 0 || rejectedTooBig.length > 0) {
      const largest = [...largeFiles, ...rejectedTooBig].sort((a, b) => b.size - a.size)[0];
      setLargeFileWarning({
        chunkedCount: largeFiles.length,
        largestName: sanitizeClientFilename(largest.name),
        largestBytes: largest.size,
        rejectedTooBig: rejectedTooBig.map((f) => `${sanitizeClientFilename(f.name)} (${formatBytes(f.size)})`),
      });
    }

    const tasks: UploadTask[] = files.map((file) => {
      const safeName = sanitizeClientFilename(file.name);
      if (file.size > NAS_MAX_CHUNKED_FILE_BYTES) {
        return {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          filename: safeName,
          sizeBytes: file.size,
          progress: 0,
          status: 'error',
          error: 'Exceeds 2 GB web upload limit — transfer directly to NAS on your local network',
        };
      }
      const isChunked = file.size > NAS_SINGLE_UPLOAD_LIMIT_BYTES;
      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        filename: safeName,
        sizeBytes: file.size,
        progress: 0,
        status: 'queued',
        chunked: isChunked,
        chunkIndex: isChunked ? 0 : undefined,
        totalChunks: isChunked ? Math.ceil(file.size / NAS_CHUNK_SIZE_BYTES) : undefined,
      };
    });

    setUploadQueue((prev) => [...prev, ...tasks]);
    if (uploading) return;

    setUploading(true);
    let succeeded = 0;
    let failed = 0;
    let chunkedSucceeded = 0;
    const destinationFolder = currentPath;

    for (const task of tasks) {
      if (task.status === 'error') {
        failed++;
        continue;
      }

      if (task.chunked) {
        setUploadQueue((prev) =>
          prev.map((item) =>
            item.id === task.id
              ? { ...item, status: 'uploading', progress: 1, chunkIndex: 0, finalizing: false }
              : item
          )
        );
        try {
          const uploaded = await uploadAdminNasFileChunked(
            task.file,
            destinationFolder,
            task.filename,
            ({ percent, chunkIndex, totalChunks, finalizing, retrying }) => {
              setUploadQueue((prev) =>
                prev.map((item) =>
                  item.id === task.id
                    ? {
                        ...item,
                        status: 'uploading',
                        progress: percent,
                        chunkIndex,
                        totalChunks,
                        finalizing: Boolean(finalizing),
                        retrying: Boolean(retrying),
                      }
                    : item
                )
              );
            }
          );

          // Best-effort companion WebP preview for large images (>90 MB)
          if (/\.(jpe?g|png|webp|avif)$/i.test(task.filename)) {
            try {
              const preview = await generateNasPreviewImage(task.file, task.filename);
              if (preview?.blob) {
                await uploadAdminNasPreview(uploaded.path, preview.blob);
              }
            } catch {
              // Original file is already safely stored on NAS
            }
          }

          succeeded++;
          chunkedSucceeded++;
          setUploadQueue((prev) =>
            prev.map((item) =>
              item.id === task.id
                ? { ...item, status: 'done', progress: 100, finalizing: false, retrying: false }
                : item
            )
          );
          // Give Cloudflare & Termux a short breather between multi-hundred-MB videos
          await new Promise((resolve) => window.setTimeout(resolve, 400));
        } catch (err) {
          failed++;
          const uploadErr = err as NasUploadError;
          const unsupported = Boolean(uploadErr?.gatewayChunkUnsupported);
          if (unsupported) {
            setShowChunkSnippet(true);
          }
          setUploadQueue((prev) =>
            prev.map((item) =>
              item.id === task.id
                ? {
                    ...item,
                    status: 'error',
                    finalizing: false,
                    retrying: false,
                    gatewayChunkUnsupported: unsupported,
                    error: err instanceof Error ? err.message : 'Chunked upload failed',
                  }
                : item
            )
          );
          await new Promise((resolve) => window.setTimeout(resolve, 500));
        }
        continue;
      }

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
      showToast(
        chunkedSucceeded > 0
          ? `Uploaded ${succeeded} ${succeeded === 1 ? 'file' : 'files'} to NAS via chunked transfer`
          : `Uploaded ${succeeded} ${succeeded === 1 ? 'file' : 'files'} to NAS with fast previews`,
        'success'
      );
      window.setTimeout(() => {
        setUploadQueue((prev) => prev.filter((item) => item.status !== 'done'));
      }, 2600);
    } else if (succeeded > 0) {
      showToast(`Uploaded ${succeeded} file(s), ${failed} failed`, 'error');
    } else {
      showToast(`Upload failed for ${failed} ${failed === 1 ? 'file' : 'files'}`, 'error');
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
    if (!deleteTargets || deleteTargets.length === 0) return;
    const targets = [...deleteTargets];
    setDeletingEntries(true);
    setDeleteTargets(null);

    let deleted = 0;
    let failed = 0;

    for (let i = 0; i < targets.length; i++) {
      const item = targets[i];
      setBatchActivity({
        kind: 'delete',
        current: i + 1,
        total: targets.length,
        currentName: item.name,
      });
      try {
        await deleteAdminNasEntry(item.path, item.isDirectory);
        if (previewEntry?.path === item.path) setPreviewEntry(null);
        deleted++;
      } catch {
        failed++;
      }
    }

    setBatchActivity(null);
    setDeletingEntries(false);
    clearSelection();
    await loadFolder(currentPath, true);

    if (failed === 0) {
      showToast(targets.length === 1 ? `Deleted "${targets[0].name}"` : `Deleted ${deleted} items`, 'success');
    } else {
      showToast(`Deleted ${deleted} item(s), ${failed} failed`, 'error');
    }
  };

  const openNewEventShareModal = (prefillFolderPath?: string) => {
    setMobileSharesOpen(false);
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
    setMobileSharesOpen(false);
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

  const toggleSortColumn = (field: SortField) => {
    if (sortBy === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  };

  const allVisibleSelected =
    displayedEntries.length > 0 && displayedEntries.every((item) => selectedPaths.has(item.path));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      clearSelection();
    } else {
      setSelectedPaths(new Set(displayedEntries.map((i) => i.path)));
      if (displayedEntries[0]) setLastSelectedPath(displayedEntries[0].path);
      if (isTouchLayout) setMobileSelectMode(true);
    }
  };

  const isDraggingInternal = draggingEntries.length > 0;
  const showMobileDock = selectedEntries.length > 0 || mobileSelectMode;

  const renderShareCards = () => (
    <div className="space-y-2.5">
      {shares.map((share) => {
        const maxBytes = share.maxTotalMb * 1024 * 1024;
        const usedPct = maxBytes > 0 ? Math.min(100, Math.round((share.totalUploadedBytes / maxBytes) * 100)) : 0;
        const isDropTarget = isDraggingInternal && dropTargetPath === share.rootPath;
        return (
          <div
            key={share.id}
            onDragOver={(e) => handleFolderTargetDragOver(e, share.rootPath)}
            onDragLeave={(e) => handleFolderTargetDragLeave(e, share.rootPath)}
            onDrop={(e) => handleFolderTargetDrop(e, share.rootPath)}
            className={`border p-3 transition-colors ${
              isDropTarget
                ? 'border-[#181715] bg-[#181715]/10 ring-2 ring-[#181715] dark:border-[#F5F3EE] dark:bg-[#F5F3EE]/12 dark:ring-[#F5F3EE]'
                : 'border-[#E6E0D6] bg-[#F3EFE9]/35 dark:border-[#26262A] dark:bg-[#161619]'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <button type="button" onClick={() => navigateTo(share.rootPath)} className="min-w-0 text-left">
                <p className="truncate font-serif text-base font-medium text-[#181715] hover:underline dark:text-[#F5F3EE]">
                  {share.title}
                </p>
                <p className="truncate font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">/{share.rootPath}</p>
              </button>
              {isDropTarget ? (
                <span className="shrink-0 font-mono text-[10px] font-semibold uppercase text-[#181715] dark:text-[#F5F3EE]">
                  Drop here
                </span>
              ) : share.hasPin ? (
                <span title="PIN Protected" className="mt-1 shrink-0 text-[#6E685F] dark:text-[#9A958C]">
                  <Lock className="h-3 w-3" />
                </span>
              ) : null}
            </div>

            <div className="mt-2.5 flex items-center justify-between font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
              <span>{share.allowUploads ? 'Friend uploads ON' : 'View / download only'}</span>
              <span className="tabular-nums">
                {formatBytes(share.totalUploadedBytes)} /{' '}
                {share.maxTotalMb >= 1024 ? `${(share.maxTotalMb / 1024).toFixed(1)} GB` : `${share.maxTotalMb} MB`}
              </span>
            </div>
            <div className="mt-1 h-1 w-full overflow-hidden bg-[#E6E0D6] dark:bg-[#26262A]">
              <div className="h-full bg-[#181715] dark:bg-[#F5F3EE]" style={{ width: `${usedPct}%` }} />
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyShareLink(share)}
                className="inline-flex h-8 items-center gap-1 border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-[11px] font-medium text-[#181715] hover:bg-[#EFEAE2] sm:h-7 sm:px-2 dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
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
                className="inline-flex h-8 items-center gap-1 border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-[11px] text-[#6E685F] hover:text-[#181715] sm:h-7 sm:px-2 dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
              >
                <ExternalLink className="h-3 w-3" />
              </a>

              <button
                type="button"
                onClick={() => openEditShareModal(share)}
                title="Edit Share Settings"
                className="inline-flex h-8 items-center gap-1 border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-[11px] text-[#6E685F] hover:text-[#181715] sm:h-7 sm:px-2 dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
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
  );

  return (
    <div className={`grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-8 ${showMobileDock ? 'pb-32 sm:pb-0' : ''}`}>
      {/* Mobile Compact Top Location Strip (keeps files immediately visible above the fold on phones!) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:hidden">
        {[
          { label: 'Root', path: '', icon: HardDrive },
          { label: 'Drive', path: 'drive', icon: FolderOpen },
          { label: 'Portfolio', path: 'portfolio', icon: ImageIcon },
        ].map((loc) => {
          const Icon = loc.icon;
          const active = currentPath === loc.path;
          return (
            <button
              key={loc.path || '__root__'}
              type="button"
              onClick={() => navigateTo(loc.path)}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 border px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                active
                  ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                  : 'border-[#E6E0D6] bg-[#FAF8F5] text-[#181715] dark:border-[#26262A] dark:bg-[#111113] dark:text-[#F5F3EE]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{loc.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileSharesOpen(true)}
          className="ml-auto inline-flex h-9 shrink-0 items-center gap-1.5 border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs font-medium whitespace-nowrap text-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE]"
        >
          <Share2 className="h-3.5 w-3.5" />
          <span>Shared ({shares.length})</span>
        </button>
      </div>

      {/* Desktop Left Sidebar: Quick Locations & Active Shared Event Links */}
      <aside className="hidden space-y-6 lg:col-span-3 lg:block">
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
              const isDropTarget = isDraggingInternal && dropTargetPath === loc.path;
              const canDrop = isDraggingInternal && canDropEntriesIntoFolder(loc.path, draggingEntries);
              return (
                <button
                  key={loc.path || '__root__'}
                  type="button"
                  onClick={() => navigateTo(loc.path)}
                  onDragOver={(e) => handleFolderTargetDragOver(e, loc.path)}
                  onDragLeave={(e) => handleFolderTargetDragLeave(e, loc.path)}
                  onDrop={(e) => handleFolderTargetDrop(e, loc.path)}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium transition-colors ${
                    isDropTarget
                      ? 'bg-[#181715]/12 text-[#181715] ring-2 ring-[#181715] dark:bg-[#F5F3EE]/15 dark:text-[#F5F3EE] dark:ring-[#F5F3EE]'
                      : active
                        ? 'bg-[#181715] text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                        : canDrop
                          ? 'text-[#181715] ring-1 ring-dashed ring-[#181715]/35 hover:bg-[#F3EFE9] dark:text-[#F5F3EE] dark:ring-[#F5F3EE]/35 dark:hover:bg-[#1A1A1E]'
                          : 'text-[#181715] hover:bg-[#F3EFE9] dark:text-[#F5F3EE] dark:hover:bg-[#1A1A1E]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{loc.label}</span>
                  </span>
                  {isDropTarget && <span className="shrink-0 font-mono text-[10px] uppercase">Drop</span>}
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
            <div className="mt-3">{renderShareCards()}</div>
          )}
        </div>
      </aside>

      {/* Main File Explorer Workspace */}
      <div className="space-y-3 sm:space-y-4 lg:col-span-9">
        {/* Top Explorer Bar: Back Button + Scrollable Breadcrumbs & Primary Actions */}
        <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-3 sm:p-4 dark:border-[#26262A] dark:bg-[#111113]">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            {/* Back Button + Scrollable Breadcrumb Trail */}
            <div className="flex min-w-0 items-center gap-1.5">
              {currentPath && (
                <button
                  type="button"
                  onClick={() => navigateTo(getParentFolder(currentPath))}
                  aria-label="Go up one folder"
                  title="Up one folder"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center border border-[#DCD5CA] text-[#181715] active:bg-[#EFEAE2] hover:bg-[#F3EFE9] sm:h-8 sm:w-8 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                >
                  <ArrowLeft className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                </button>
              )}

              <div className="flex min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-[#6E685F] dark:text-[#9A958C]">
                <button
                  type="button"
                  onClick={() => navigateTo('')}
                  onDragOver={(e) => handleFolderTargetDragOver(e, '')}
                  onDragLeave={(e) => handleFolderTargetDragLeave(e, '')}
                  onDrop={(e) => handleFolderTargetDrop(e, '')}
                  className={`shrink-0 px-1.5 py-1 transition-colors ${
                    isDraggingInternal && dropTargetPath === ''
                      ? 'bg-[#181715] text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                      : !currentPath
                        ? 'font-semibold text-[#181715] dark:text-[#F5F3EE]'
                        : isDraggingInternal && canDropEntriesIntoFolder('', draggingEntries)
                          ? 'ring-1 ring-dashed ring-[#181715]/45 hover:text-[#181715] dark:ring-[#F5F3EE]/45 dark:hover:text-[#F5F3EE]'
                          : 'hover:text-[#181715] dark:hover:text-[#F5F3EE]'
                  }`}
                >
                  NAS
                </button>
                {breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === breadcrumbs.length - 1;
                  const isDropTarget = isDraggingInternal && dropTargetPath === crumb.path;
                  const canDrop = isDraggingInternal && canDropEntriesIntoFolder(crumb.path, draggingEntries);
                  return (
                    <React.Fragment key={crumb.path}>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-50" />
                      <button
                        type="button"
                        onClick={() => navigateTo(crumb.path)}
                        onDragOver={(e) => handleFolderTargetDragOver(e, crumb.path)}
                        onDragLeave={(e) => handleFolderTargetDragLeave(e, crumb.path)}
                        onDrop={(e) => handleFolderTargetDrop(e, crumb.path)}
                        className={`max-w-[160px] shrink-0 truncate px-1.5 py-1 transition-colors sm:max-w-[180px] ${
                          isDropTarget
                            ? 'bg-[#181715] text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                            : isLast
                              ? 'font-semibold text-[#181715] dark:text-[#F5F3EE]'
                              : canDrop
                                ? 'ring-1 ring-dashed ring-[#181715]/45 hover:text-[#181715] dark:ring-[#F5F3EE]/45 dark:hover:text-[#F5F3EE]'
                                : 'hover:text-[#181715] dark:hover:text-[#F5F3EE]'
                        }`}
                      >
                        {crumb.name}
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* Action Buttons (thumb-friendly 40px height on mobile, crisp 36px on desktop) */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 bg-[#181715] px-3.5 text-xs font-semibold whitespace-nowrap text-[#FAF8F5] transition-colors hover:bg-[#312E2A] sm:h-9 sm:flex-none dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Upload</span>
              </button>

              <button
                type="button"
                onClick={() => setNewFolderOpen((v) => !v)}
                className="inline-flex h-10 items-center gap-1.5 border border-[#DCD5CA] px-3 text-xs font-medium whitespace-nowrap text-[#181715] hover:bg-[#F3EFE9] sm:h-9 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">New Folder</span>
                <span className="sm:hidden">Folder</span>
              </button>

              {/* Touch / Phone Select Mode Toggle */}
              {isTouchLayout && displayedEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (isSelectingOnTouch) clearSelection();
                    else setMobileSelectMode(true);
                  }}
                  className={`inline-flex h-10 items-center gap-1.5 border px-3 text-xs font-medium whitespace-nowrap transition-colors sm:h-9 ${
                    isSelectingOnTouch
                      ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                      : 'border-[#DCD5CA] text-[#181715] dark:border-[#2C2C32] dark:text-[#F5F3EE]'
                  }`}
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  <span>{isSelectingOnTouch ? 'Done' : 'Select'}</span>
                </button>
              )}

              {currentPath && (
                <button
                  type="button"
                  onClick={() => openNewEventShareModal(currentPath)}
                  title={currentFolderShare ? 'Manage share link' : 'Share this folder'}
                  className="inline-flex h-10 items-center gap-1.5 border border-[#DCD5CA] px-3 text-xs font-medium whitespace-nowrap text-[#181715] hover:bg-[#F3EFE9] sm:h-9 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{currentFolderShare ? 'Manage Share' : 'Share Folder'}</span>
                </button>
              )}

              {missingPreviewEntries.length > 0 && (
                <button
                  type="button"
                  disabled={buildingPreviews || uploading}
                  onClick={() => void handleBuildMissingPreviews()}
                  title="Generate smaller WebP preview images for existing photos in this folder"
                  className="inline-flex h-10 items-center gap-1.5 border border-[#DCD5CA] px-3 text-xs font-medium whitespace-nowrap text-[#181715] hover:bg-[#F3EFE9] disabled:opacity-50 sm:h-9 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                >
                  {buildingPreviews ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {buildingPreviews
                      ? `${previewBuildProgress.current}/${previewBuildProgress.total}…`
                      : `Previews (${missingPreviewEntries.length})`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void loadFolder(currentPath)}
                title="Refresh folder"
                aria-label="Refresh folder"
                className="inline-flex h-10 w-10 items-center justify-center border border-[#DCD5CA] text-[#6E685F] hover:bg-[#F3EFE9] hover:text-[#181715] sm:h-9 sm:w-9 dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:bg-[#1E1E22] dark:hover:text-[#F5F3EE]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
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

          {/* Inline New Folder Form (16px font on mobile to prevent iOS zoom) */}
          {newFolderOpen && (
            <form
              onSubmit={handleCreateFolder}
              className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-[#E6E0D6] pt-3.5 dark:border-[#26262A]"
            >
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Folder name (e.g. rooftop-birthday-2026)"
                autoFocus
                className="h-10 min-w-[200px] flex-1 border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-base text-[#181715] focus:border-[#181715] focus:outline-none sm:h-9 sm:text-xs dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
              />
              <button
                type="submit"
                disabled={creatingFolder || !newFolderName.trim()}
                className="inline-flex h-10 items-center gap-1.5 bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] disabled:opacity-45 sm:h-9 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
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
                className="h-10 border border-[#DCD5CA] px-3 text-xs text-[#6E685F] hover:text-[#181715] sm:h-9 dark:border-[#2C2C32] dark:text-[#9A958C]"
              >
                Cancel
              </button>
            </form>
          )}

          {/* Active Share Banner for Current Folder */}
          {currentFolderShare && (
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 border border-[#15803D]/30 bg-[#15803D]/8 px-3 py-2.5 text-xs dark:border-[#34D399]/30 dark:bg-[#34D399]/10">
              <div className="flex min-w-0 items-center gap-2 text-[#181715] dark:text-[#F5F3EE]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#15803D] dark:text-[#34D399]" />
                <span className="truncate">
                  Shared as <strong>{currentFolderShare.title}</strong>
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyShareLink(currentFolderShare)}
                  className="inline-flex h-8 items-center gap-1 border border-[#181715]/25 bg-[#FAF8F5] px-2.5 text-[11px] font-medium text-[#181715] hover:bg-[#EFEAE2] sm:h-7 dark:border-[#F5F3EE]/25 dark:bg-[#141416] dark:text-[#F5F3EE]"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy Link</span>
                </button>
                <button
                  type="button"
                  onClick={() => openEditShareModal(currentFolderShare)}
                  className="inline-flex h-8 items-center gap-1 border border-[#181715]/25 bg-[#FAF8F5] px-2.5 text-[11px] text-[#181715] hover:bg-[#EFEAE2] sm:h-7 dark:border-[#F5F3EE]/25 dark:bg-[#141416] dark:text-[#F5F3EE]"
                >
                  <Settings2 className="h-3 w-3" />
                  <span>Settings</span>
                </button>
              </div>
            </div>
          )}

          {/* Desktop Contextual Selection Bar (>= sm) OR Search / Filter / Sort Bar */}
          {selectedEntries.length > 0 && !isTouchLayout ? (
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-[#E6E0D6] pt-3.5 dark:border-[#26262A]">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={clearSelection}
                  title="Clear selection (Esc)"
                  className="inline-flex h-8 w-8 items-center justify-center border border-[#DCD5CA] text-[#181715] hover:bg-[#F3EFE9] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <span className="text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
                  {selectedEntries.length} selected
                </span>
                {selectedTotalBytes > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                    ({formatBytes(selectedTotalBytes)})
                  </span>
                )}
                {!allVisibleSelected && displayedEntries.length > 1 && (
                  <button
                    type="button"
                    onClick={toggleSelectAllVisible}
                    className="font-mono text-[11px] underline text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                  >
                    Select all ({displayedEntries.length})
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={Boolean(batchActivity)}
                  onClick={() => setMoveModalEntries(selectedEntries)}
                  className="inline-flex h-8 items-center gap-1.5 bg-[#181715] px-3 text-xs font-semibold whitespace-nowrap text-[#FAF8F5] hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                >
                  <FolderInput className="h-3.5 w-3.5" />
                  <span>Move to…</span>
                </button>

                {selectedEntries.length === 1 && (
                  <button
                    type="button"
                    disabled={Boolean(batchActivity)}
                    onClick={() => openRenameDialog(selectedEntries[0])}
                    className="inline-flex h-8 items-center gap-1.5 border border-[#DCD5CA] px-2.5 text-xs font-medium whitespace-nowrap text-[#181715] hover:bg-[#F3EFE9] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Rename</span>
                  </button>
                )}

                {selectedDownloadableFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => triggerDownloadFiles(selectedDownloadableFiles)}
                    className="inline-flex h-8 items-center gap-1.5 border border-[#DCD5CA] px-2.5 text-xs font-medium whitespace-nowrap text-[#181715] hover:bg-[#F3EFE9] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      Download{selectedDownloadableFiles.length > 1 ? ` (${selectedDownloadableFiles.length})` : ''}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={Boolean(batchActivity)}
                  onClick={() => setDeleteTargets(selectedEntries)}
                  className="inline-flex h-8 items-center gap-1.5 border border-[#9F4A54]/40 px-2.5 text-xs font-medium whitespace-nowrap text-[#9F4A54] hover:bg-[#9F4A54]/10 dark:text-[#E18993]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3.5 flex flex-col gap-2.5 border-t border-[#E6E0D6] pt-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between dark:border-[#26262A]">
              {/* Search Input (16px on phones to stop iOS Safari auto-zoom) */}
              <div className="relative w-full sm:max-w-xs sm:flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6E685F] dark:text-[#9A958C]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter in this folder…"
                  className="h-10 w-full border border-[#E6E0D6] bg-[#FAF8F5] pr-8 pl-8.5 text-base text-[#181715] focus:border-[#181715] focus:outline-none sm:h-8.5 sm:text-xs dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear filter"
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#6E685F] hover:text-[#181715]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Filter Strip + Sort + Grid/List */}
              <div className="flex items-center justify-between gap-2 overflow-x-auto">
                <div className="flex shrink-0 items-center border border-[#E6E0D6] dark:border-[#26262A]">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'folders', label: 'Folders' },
                      { id: 'image', label: 'Photos' },
                      { id: 'video', label: 'Videos' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTypeFilter(f.id)}
                      className={`h-9 px-2.5 text-[11px] font-medium whitespace-nowrap transition-colors sm:h-8 ${
                        typeFilter === f.id
                          ? 'bg-[#181715] text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                          : 'text-[#6E685F] hover:bg-[#F3EFE9] hover:text-[#181715] dark:text-[#9A958C] dark:hover:bg-[#1B1B20] dark:hover:text-[#F5F3EE]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <div className="flex items-center border border-[#DCD5CA] dark:border-[#2C2C32]">
                    <select
                      aria-label="Sort files by"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SortField)}
                      className="h-9 bg-[#FAF8F5] px-2 text-xs text-[#181715] focus:outline-none sm:h-8 sm:text-[11px] dark:bg-[#111113] dark:text-[#F5F3EE]"
                    >
                      <option value="name">Name</option>
                      <option value="modified">Date</option>
                      <option value="size">Size</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                      title={sortDir === 'asc' ? 'Ascending order' : 'Descending order'}
                      className="inline-flex h-9 w-8 items-center justify-center border-l border-[#DCD5CA] text-[#6E685F] hover:text-[#181715] sm:h-8 sm:w-7 dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                    >
                      {sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
                    </button>
                  </div>

                  <div className="flex items-center border border-[#DCD5CA] dark:border-[#2C2C32]">
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      aria-label="Grid view"
                      className={`inline-flex h-9 w-9 items-center justify-center sm:h-8 sm:w-8 ${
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
                      className={`inline-flex h-9 w-9 items-center justify-center sm:h-8 sm:w-8 ${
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
          )}
        </div>

        {/* Large-File Cloudflare 100 MB Warning & Auto-Chunking Banner */}
        {largeFileWarning && (
          <div className="border border-[#E4C589] bg-[#FDF8EC] p-3.5 text-xs dark:border-[#533F17] dark:bg-[#1B160C]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309] dark:text-[#F59E0B]" />
                <div className="space-y-1 text-[#5A4212] dark:text-[#EAD8B0]">
                  <p className="font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Large file detected ({largeFileWarning.largestName} · {formatBytes(largeFileWarning.largestBytes)})
                  </p>
                  {largeFileWarning.chunkedCount > 0 && (
                    <p className="leading-relaxed">
                      Cloudflare caps single HTTP uploads at <span className="font-mono font-medium">100 MB</span> (which
                      causes <span className="font-mono">413</span> errors).{' '}
                      {largeFileWarning.chunkedCount === 1
                        ? 'This file is'
                        : `These ${largeFileWarning.chunkedCount} files are`}{' '}
                      being split automatically into <span className="font-mono font-medium">8 MB</span> chunks (up to{' '}
                      <span className="font-mono font-medium">2 GB</span> max) with automatic retry and reassembled on your NAS Gateway.
                    </p>
                  )}
                  {largeFileWarning.rejectedTooBig.length > 0 && (
                    <p className="leading-relaxed text-[#9F4A54] dark:text-[#E18993]">
                      Skipped (over 2 GB browser limit): {largeFileWarning.rejectedTooBig.join(', ')}. Copy multi-gigabyte
                      files directly to the Buffalo NAS over your local network.
                    </p>
                  )}
                  {storageMode === 'nas' && largeFileWarning.chunkedCount > 0 && (
                    <div className="pt-0.5">
                      <button
                        type="button"
                        onClick={() => setShowChunkSnippet((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 font-medium text-[#92400E] underline underline-offset-4 hover:text-[#181715] dark:text-[#F59E0B] dark:hover:text-[#F5F3EE]"
                      >
                        <Terminal className="h-3.5 w-3.5" />
                        {showChunkSnippet ? 'Hide Termux /api/upload-chunk snippet' : 'Need the Termux /api/upload-chunk route?'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLargeFileWarning(null)}
                aria-label="Dismiss large file notice"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-[#7A6434] hover:text-[#181715] dark:text-[#C4AE7E] dark:hover:text-[#F5F3EE]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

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
            <div className="space-y-2.5">
              {uploadQueue.map((task) => {
                const statusLabel =
                  task.status === 'error'
                    ? task.error || 'Failed'
                    : task.status === 'done'
                      ? 'Uploaded'
                      : task.status === 'preparing'
                        ? 'Creating preview…'
                        : task.chunked && task.retrying && task.totalChunks
                          ? `Retrying chunk ${Math.min((task.chunkIndex ?? 0) + 1, task.totalChunks)}/${task.totalChunks}…`
                          : task.chunked && task.finalizing
                            ? 'Finalizing on NAS…'
                            : task.chunked && task.totalChunks
                              ? `Chunk ${Math.min((task.chunkIndex ?? 0) + 1, task.totalChunks)}/${task.totalChunks} · ${task.progress}%`
                              : `${task.progress}%`;

                return (
                  <div key={task.id} className="text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-mono text-[#181715] dark:text-[#F5F3EE]">{task.filename}</span>
                        <span className="shrink-0 font-mono text-[10px] text-[#8E887E] tabular-nums dark:text-[#7A756C]">
                          {formatBytes(task.sizeBytes)}
                          {task.chunked ? ' · chunked' : ''}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 font-mono tabular-nums ${
                          task.status === 'error'
                            ? 'text-[#9F4A54] dark:text-[#E18993]'
                            : task.status === 'done'
                              ? 'text-[#15803D] dark:text-[#34D399]'
                              : 'text-[#6E685F] dark:text-[#9A958C]'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    <div className="mt-1 h-1 w-full overflow-hidden bg-[#E6E0D6] dark:bg-[#26262A]">
                      <div
                        className={`h-full transition-all ${
                          task.status === 'error' ? 'bg-[#9F4A54]' : 'bg-[#181715] dark:bg-[#F5F3EE]'
                        }`}
                        style={{ width: `${task.status === 'error' ? 100 : task.progress}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Inline Termux Chunked Upload Route Setup Card (auto-opens on 501 or via banner link) */}
        {showChunkSnippet && (
          <div className="border border-[#DCD5CA] bg-[#FAF8F5] p-4 dark:border-[#2C2C32] dark:bg-[#111113]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-[#181715] dark:text-[#F5F3EE]" />
                  <h4 className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Enable Chunked Uploads (&gt;90 MB) on Termux NAS Gateway
                  </h4>
                </div>
                <p className="max-w-2xl text-[11px] leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                  Paste this route into <span className="font-mono text-[#181715] dark:text-[#F5F3EE]">~/nas-gateway/server.js</span>{' '}
                  on your Android phone and restart the gateway. It saves incoming 8 MB parts to disk, streams them back together on
                  the final chunk, and uploads the assembled video or RAW file to your Buffalo NAS.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyChunkSnippet()}
                  className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap border border-[#181715] bg-[#181715] px-3 text-[11px] font-medium text-[#FAF8F5] hover:bg-[#2B2926] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E5E2DC]"
                >
                  {copiedChunkSnippet ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedChunkSnippet ? 'Copied' : 'Copy Snippet'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowChunkSnippet(false)}
                  aria-label="Close Termux snippet"
                  className="inline-flex h-8 w-8 items-center justify-center border border-[#DCD5CA] text-[#6E685F] hover:text-[#181715] dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <pre className="mt-3 max-h-64 overflow-auto border border-[#E6E0D6] bg-[#141416] p-3 font-mono text-[11px] leading-relaxed text-[#E8E4DC] dark:border-[#26262A]">
              <code>{TERMUX_CHUNK_UPLOAD_SNIPPET}</code>
            </pre>
          </div>
        )}

        {/* Drag-and-Drop & Touch-Native File Explorer Canvas */}
        <div
          onClick={() => {
            if (!isTouchLayout && selectedPaths.size > 0) clearSelection();
            if (contextMenu) setContextMenu(null);
          }}
          onDragOver={(e) => {
            if (isDraggingInternal) return;
            if (!e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            setDraggingExternalOver(true);
          }}
          onDragLeave={(e) => {
            if (isDraggingInternal) return;
            const related = e.relatedTarget as Node | null;
            if (related && e.currentTarget.contains(related)) return;
            setDraggingExternalOver(false);
          }}
          onDrop={(e) => {
            if (isDraggingInternal) return;
            e.preventDefault();
            setDraggingExternalOver(false);
            if (e.dataTransfer.files?.length) {
              void enqueueFiles(e.dataTransfer.files);
            }
          }}
          className={`min-h-[360px] select-none border transition-colors sm:min-h-[420px] ${
            draggingExternalOver
              ? 'border-[#181715] bg-[#F3EFE9]/80 dark:border-[#F5F3EE] dark:bg-[#1B1B20]'
              : 'border-[#E6E0D6] bg-[#FAF8F5] dark:border-[#26262A] dark:bg-[#111113]'
          }`}
        >
          {error ? (
            <div className="flex min-h-[320px] flex-col items-center justify-center p-6 text-center sm:p-8">
              <p className="font-serif text-xl text-[#181715] dark:text-[#F5F3EE]">Unable to reach NAS folder</p>
              <p className="mt-1.5 max-w-md text-xs text-[#9F4A54] dark:text-[#E18993]">{error}</p>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void loadFolder(currentPath);
                }}
                className="mt-4 inline-flex h-10 items-center gap-1.5 border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] hover:bg-[#F3EFE9] sm:h-9 dark:border-[#2C2C32] dark:text-[#F5F3EE]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </button>
            </div>
          ) : loading ? (
            <div className="flex min-h-[320px] items-center justify-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Reading NAS directory…</span>
            </div>
          ) : displayedEntries.length === 0 ? (
            <div className="flex min-h-[320px] flex-col items-center justify-center p-8 text-center sm:p-10">
              <FolderOpen className="h-8 w-8 text-[#6E685F]/60 dark:text-[#9A958C]/60" />
              <p className="mt-3 font-serif text-2xl text-[#181715] dark:text-[#F5F3EE]">
                {search || typeFilter !== 'all' ? 'No matching items in this folder' : 'This folder is empty'}
              </p>
              <p className="mt-1.5 max-w-sm text-xs text-[#6E685F] dark:text-[#9A958C]">
                {search || typeFilter !== 'all'
                  ? 'Try clearing your search or type filter to see all files.'
                  : 'Upload photos, videos, or documents straight from your phone or create a subfolder.'}
              </p>
              {!search && typeFilter === 'all' ? (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      fileInputRef.current?.click();
                    }}
                    className="inline-flex h-10 items-center gap-1.5 bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] sm:h-9 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload Files</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setNewFolderOpen(true);
                    }}
                    className="inline-flex h-10 items-center gap-1.5 border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] sm:h-9 dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>Create Folder</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSearch('');
                    setTypeFilter('all');
                  }}
                  className="mt-4 h-9 border border-[#DCD5CA] px-4 text-xs text-[#181715] hover:bg-[#F3EFE9] sm:h-8 dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            <div className="space-y-5 p-3 sm:space-y-6 sm:p-4">
              {/* Folders Section */}
              {displayedFolders.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
                      Folders ({displayedFolders.length})
                    </h3>
                    <span className="hidden font-mono text-[10px] text-[#6E685F] sm:inline dark:text-[#9A958C]">
                      Drag files onto any folder · Double-click to open
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-2.5 md:grid-cols-3 xl:grid-cols-4">
                    {displayedFolders.map((entry) => {
                      const isSelected = selectedPaths.has(entry.path);
                      const isBeingDragged = draggingEntries.some((d) => d.path === entry.path);
                      const isDropTarget = isDraggingInternal && dropTargetPath === entry.path;
                      const canDropHere = isDraggingInternal && canDropEntriesIntoFolder(entry.path, draggingEntries);

                      return (
                        <div
                          key={entry.path}
                          draggable={!isTouchLayout}
                          onDragStart={(e) => handleItemDragStart(e, entry)}
                          onDragEnd={handleItemDragEnd}
                          onDragOver={(e) => handleFolderTargetDragOver(e, entry.path)}
                          onDragLeave={(e) => handleFolderTargetDragLeave(e, entry.path)}
                          onDrop={(e) => handleFolderTargetDrop(e, entry.path)}
                          onTouchStart={(e) => handleTouchStartItem(e, entry)}
                          onTouchMove={handleTouchMoveItem}
                          onTouchEnd={cancelLongPress}
                          onTouchCancel={cancelLongPress}
                          onClick={(e) => handleItemActivate(e, entry)}
                          onDoubleClick={(e) => {
                            if (isTouchLayout) return;
                            e.stopPropagation();
                            openEntry(entry);
                          }}
                          onContextMenu={(e) => handleItemContextMenu(e, entry)}
                          className={`group relative flex min-h-[52px] cursor-pointer items-center justify-between gap-2.5 border px-3 py-2.5 transition-all sm:min-h-0 ${
                            isBeingDragged ? 'opacity-40' : ''
                          } ${
                            isDropTarget
                              ? 'border-[#181715] bg-[#181715]/10 ring-2 ring-[#181715] dark:border-[#F5F3EE] dark:bg-[#F5F3EE]/12 dark:ring-[#F5F3EE]'
                              : isSelected
                                ? 'border-[#181715] bg-[#181715]/8 ring-1 ring-[#181715] dark:border-[#F5F3EE] dark:bg-[#F5F3EE]/10 dark:ring-[#F5F3EE]'
                                : canDropHere
                                  ? 'border-dashed border-[#181715]/45 bg-[#F3EFE9]/45 hover:border-[#181715] dark:border-[#F5F3EE]/45 dark:bg-[#161619]'
                                  : 'border-[#E6E0D6] bg-[#F3EFE9]/35 active:bg-[#EFEAE2] hover:border-[#181715]/45 dark:border-[#26262A] dark:bg-[#161619] dark:active:bg-[#202026] dark:hover:border-[#F5F3EE]/40'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            {(!isTouchLayout || isSelectingOnTouch) && (
                              <button
                                type="button"
                                aria-label={`Select folder ${entry.name}`}
                                onClick={(e) => handleItemActivate(e, entry, true)}
                                onDoubleClick={(e) => e.stopPropagation()}
                                className={`inline-flex h-5 w-5 shrink-0 items-center justify-center border transition-opacity sm:h-4 sm:w-4 ${
                                  isSelected
                                    ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] opacity-100 dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                                    : isTouchLayout
                                      ? 'border-[#BDB5A9] bg-[#FAF8F5] text-transparent opacity-100 dark:border-[#3A3A42] dark:bg-[#111113]'
                                      : 'border-[#BDB5A9] bg-[#FAF8F5] text-transparent opacity-0 group-hover:opacity-100 dark:border-[#3A3A42] dark:bg-[#111113]'
                                }`}
                              >
                                <Check className="h-3 w-3" />
                              </button>
                            )}
                            <Folder className="h-4.5 w-4.5 shrink-0 text-[#181715] sm:h-4 sm:w-4 dark:text-[#F5F3EE]" />
                            <div className="min-w-0">
                              <p
                                className="truncate text-sm font-medium text-[#181715] sm:text-xs dark:text-[#F5F3EE]"
                                title={entry.name}
                              >
                                {entry.name}
                              </p>
                              {isDropTarget ? (
                                <p className="font-mono text-[10px] font-semibold uppercase text-[#181715] dark:text-[#F5F3EE]">
                                  Drop {draggingEntries.length} {draggingEntries.length === 1 ? 'item' : 'items'}
                                </p>
                              ) : entry.share ? (
                                <p className="font-mono text-[10px] uppercase tracking-wider text-[#15803D] dark:text-[#34D399]">
                                  Shared
                                </p>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            {!isTouchLayout && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEntry(entry);
                                }}
                                title="Open folder"
                                className="inline-flex h-7 w-7 items-center justify-center text-[#6E685F] opacity-0 transition-opacity hover:bg-[#EFEAE2] hover:text-[#181715] group-hover:opacity-100 dark:text-[#9A958C] dark:hover:bg-[#222226] dark:hover:text-[#F5F3EE]"
                              >
                                <FolderOpen className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => openMoreMenuForEntry(e, entry)}
                              onDoubleClick={(e) => e.stopPropagation()}
                              title="More actions"
                              aria-label={`Actions for ${entry.name}`}
                              className="inline-flex h-9 w-9 items-center justify-center text-[#6E685F] hover:bg-[#EFEAE2] hover:text-[#181715] sm:h-7 sm:w-7 dark:text-[#9A958C] dark:hover:bg-[#222226] dark:hover:text-[#F5F3EE]"
                            >
                              <MoreVertical className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Files Grid */}
              {displayedFiles.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
                      Files ({displayedFiles.length})
                    </h3>
                    <span className="font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                      {isTouchLayout
                        ? isSelectingOnTouch
                          ? 'Tap items to select'
                          : 'Tap to preview · Hold to select'
                        : 'Click to select · Shift+click range · Double-click to preview'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 xl:grid-cols-4">
                    {displayedFiles.map((entry) => {
                      const isSelected = selectedPaths.has(entry.path);
                      const isBeingDragged = draggingEntries.some((d) => d.path === entry.path);
                      return (
                        <div
                          key={entry.path}
                          draggable={!isTouchLayout}
                          onDragStart={(e) => handleItemDragStart(e, entry)}
                          onDragEnd={handleItemDragEnd}
                          onTouchStart={(e) => handleTouchStartItem(e, entry)}
                          onTouchMove={handleTouchMoveItem}
                          onTouchEnd={cancelLongPress}
                          onTouchCancel={cancelLongPress}
                          onClick={(e) => handleItemActivate(e, entry)}
                          onDoubleClick={(e) => {
                            if (isTouchLayout) return;
                            e.stopPropagation();
                            openEntry(entry);
                          }}
                          onContextMenu={(e) => handleItemContextMenu(e, entry)}
                          className={`group relative flex cursor-pointer flex-col border transition-all ${
                            isBeingDragged ? 'opacity-40' : ''
                          } ${
                            isSelected
                              ? 'border-[#181715] bg-[#181715]/6 ring-2 ring-[#181715] sm:ring-1 dark:border-[#F5F3EE] dark:bg-[#F5F3EE]/8 dark:ring-[#F5F3EE]'
                              : 'border-[#E6E0D6] bg-[#F3EFE9]/30 hover:border-[#181715]/45 dark:border-[#26262A] dark:bg-[#161619] dark:hover:border-[#F5F3EE]/40'
                          }`}
                        >
                          {/* Selection checkbox overlay (always visible in touch selection mode, hover on desktop) */}
                          {(!isTouchLayout || isSelectingOnTouch) && (
                            <button
                              type="button"
                              aria-label={`Select ${entry.name}`}
                              onClick={(e) => handleItemActivate(e, entry, true)}
                              onDoubleClick={(e) => e.stopPropagation()}
                              className={`absolute top-2 left-2 z-10 inline-flex h-6 w-6 items-center justify-center border transition-opacity sm:h-5 sm:w-5 ${
                                isSelected
                                  ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] opacity-100 dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                                  : isTouchLayout
                                    ? 'border-white/85 bg-black/45 text-transparent opacity-100'
                                    : 'border-white/70 bg-black/45 text-transparent opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {/* Desktop quick preview button (hidden on touch since single tap opens preview directly!) */}
                          {!isTouchLayout && (entry.kind === 'image' || entry.kind === 'video') && (
                            <button
                              type="button"
                              aria-label={`Preview ${entry.name}`}
                              title="Preview"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEntry(entry);
                              }}
                              onDoubleClick={(e) => e.stopPropagation()}
                              className="absolute top-2 right-2 z-10 inline-flex h-6 w-6 items-center justify-center bg-black/55 text-white opacity-0 transition-opacity hover:bg-black/80 group-hover:opacity-100"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {/* Thumbnail / Icon Area */}
                          <div className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-[#EFEAE2]/65 dark:bg-[#1C1C20]">
                            {entry.kind === 'image' && (entry.previewUrl || entry.streamUrl) ? (
                              <img
                                src={entry.previewUrl || entry.streamUrl || ''}
                                alt={entry.name}
                                loading="lazy"
                                decoding="async"
                                draggable={false}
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
                          </div>

                          {/* Footer Metadata & Actions */}
                          <div className="flex items-center justify-between gap-1.5 border-t border-[#E6E0D6] px-2.5 py-2 dark:border-[#26262A]">
                            <div className="min-w-0">
                              <p
                                className="truncate text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
                                title={entry.name}
                              >
                                {entry.name}
                              </p>
                              <p className="font-mono text-[10px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                                {formatBytes(entry.size)}
                              </p>
                            </div>

                            <div className="flex shrink-0 items-center gap-0.5">
                              {!isTouchLayout && entry.downloadUrl && (
                                <a
                                  href={entry.downloadUrl}
                                  download={entry.name}
                                  onClick={(e) => e.stopPropagation()}
                                  onDoubleClick={(e) => e.stopPropagation()}
                                  title="Download full size"
                                  className="inline-flex h-7 w-7 items-center justify-center text-[#6E685F] hover:bg-[#EFEAE2] hover:text-[#181715] dark:text-[#9A958C] dark:hover:bg-[#222226] dark:hover:text-[#F5F3EE]"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={(e) => openMoreMenuForEntry(e, entry)}
                                onDoubleClick={(e) => e.stopPropagation()}
                                title="More actions"
                                aria-label={`Actions for ${entry.name}`}
                                className="inline-flex h-8 w-8 items-center justify-center text-[#6E685F] hover:bg-[#EFEAE2] hover:text-[#181715] sm:h-7 sm:w-7 dark:text-[#9A958C] dark:hover:bg-[#222226] dark:hover:text-[#F5F3EE]"
                              >
                                <MoreVertical className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Sortable List View (thumb-sized rows on mobile) */
            <div>
              <div
                onClick={(e) => e.stopPropagation()}
                className="flex items-center justify-between gap-3 border-b border-[#E6E0D6] bg-[#F3EFE9]/45 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-[#6E685F] sm:px-4 dark:border-[#26262A] dark:bg-[#141417] dark:text-[#9A958C]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <button
                    type="button"
                    aria-label={allVisibleSelected ? 'Deselect all' : 'Select all'}
                    onClick={toggleSelectAllVisible}
                    className={`inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center border sm:h-4 sm:w-4 ${
                      allVisibleSelected
                        ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                        : 'border-[#BDB5A9] bg-[#FAF8F5] text-transparent dark:border-[#3A3A42] dark:bg-[#0B0B0C]'
                    }`}
                  >
                    <Check className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleSortColumn('name')}
                    className="inline-flex items-center gap-1 hover:text-[#181715] dark:hover:text-[#F5F3EE]"
                  >
                    <span>Name</span>
                    {sortBy === 'name' &&
                      (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => toggleSortColumn('size')}
                  className="hidden w-24 shrink-0 items-center justify-end gap-1 hover:text-[#181715] sm:inline-flex dark:hover:text-[#F5F3EE]"
                >
                  <span>Size</span>
                  {sortBy === 'size' &&
                    (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                </button>
                <button
                  type="button"
                  onClick={() => toggleSortColumn('modified')}
                  className="hidden w-28 shrink-0 items-center justify-end gap-1 hover:text-[#181715] md:inline-flex dark:hover:text-[#F5F3EE]"
                >
                  <span>Modified</span>
                  {sortBy === 'modified' &&
                    (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                </button>
                <span className="w-10 shrink-0 text-right sm:w-20">Actions</span>
              </div>

              <div className="divide-y divide-[#E6E0D6] dark:divide-[#26262A]">
                {displayedEntries.map((entry) => {
                  const isSelected = selectedPaths.has(entry.path);
                  const isBeingDragged = draggingEntries.some((d) => d.path === entry.path);
                  const isDropTarget = entry.isDirectory && isDraggingInternal && dropTargetPath === entry.path;

                  return (
                    <div
                      key={entry.path}
                      draggable={!isTouchLayout}
                      onDragStart={(e) => handleItemDragStart(e, entry)}
                      onDragEnd={handleItemDragEnd}
                      onDragOver={entry.isDirectory ? (e) => handleFolderTargetDragOver(e, entry.path) : undefined}
                      onDragLeave={entry.isDirectory ? (e) => handleFolderTargetDragLeave(e, entry.path) : undefined}
                      onDrop={entry.isDirectory ? (e) => handleFolderTargetDrop(e, entry.path) : undefined}
                      onTouchStart={(e) => handleTouchStartItem(e, entry)}
                      onTouchMove={handleTouchMoveItem}
                      onTouchEnd={cancelLongPress}
                      onTouchCancel={cancelLongPress}
                      onClick={(e) => handleItemActivate(e, entry)}
                      onDoubleClick={(e) => {
                        if (isTouchLayout) return;
                        e.stopPropagation();
                        openEntry(entry);
                      }}
                      onContextMenu={(e) => handleItemContextMenu(e, entry)}
                      className={`group flex min-h-[54px] cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs transition-colors sm:min-h-0 sm:px-4 ${
                        isBeingDragged ? 'opacity-40' : ''
                      } ${
                        isDropTarget
                          ? 'bg-[#181715]/12 ring-2 ring-inset ring-[#181715] dark:bg-[#F5F3EE]/14 dark:ring-[#F5F3EE]'
                          : isSelected
                            ? 'bg-[#181715]/8 dark:bg-[#F5F3EE]/10'
                            : 'active:bg-[#EFEAE2] hover:bg-[#F3EFE9]/55 dark:active:bg-[#202026] dark:hover:bg-[#18181C]'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <button
                          type="button"
                          aria-label={`Select ${entry.name}`}
                          onClick={(e) => handleItemActivate(e, entry, true)}
                          onDoubleClick={(e) => e.stopPropagation()}
                          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center border sm:h-4 sm:w-4 ${
                            isSelected
                              ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                              : 'border-[#BDB5A9] bg-[#FAF8F5] text-transparent opacity-70 group-hover:opacity-100 dark:border-[#3A3A42] dark:bg-[#0B0B0C]'
                          }`}
                        >
                          <Check className="h-3 w-3" />
                        </button>

                        {entry.isDirectory ? (
                          <Folder className="h-4.5 w-4.5 shrink-0 text-[#181715] sm:h-4 sm:w-4 dark:text-[#F5F3EE]" />
                        ) : entry.kind === 'image' && (entry.previewUrl || entry.streamUrl) ? (
                          <img
                            src={entry.previewUrl || entry.streamUrl || ''}
                            alt=""
                            loading="lazy"
                            draggable={false}
                            className="h-8 w-8 shrink-0 border border-[#E6E0D6] object-cover sm:h-6 sm:w-6 dark:border-[#26262A]"
                          />
                        ) : entry.kind === 'video' ? (
                          <Film className="h-4.5 w-4.5 shrink-0 text-[#6E685F] sm:h-4 sm:w-4 dark:text-[#9A958C]" />
                        ) : (
                          <FileText className="h-4.5 w-4.5 shrink-0 text-[#6E685F] sm:h-4 sm:w-4 dark:text-[#9A958C]" />
                        )}

                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-[#181715] sm:text-xs dark:text-[#F5F3EE]">
                            {entry.name}
                          </p>
                          <p className="font-mono text-[10px] text-[#6E685F] sm:hidden dark:text-[#9A958C]">
                            {entry.isDirectory ? 'Folder' : formatBytes(entry.size)}
                            {entry.modifiedAt ? ` · ${formatDateShort(entry.modifiedAt)}` : ''}
                            {entry.share ? ' · Shared' : ''}
                          </p>
                        </div>

                        {isDropTarget ? (
                          <span className="shrink-0 font-mono text-[10px] font-semibold uppercase text-[#181715] dark:text-[#F5F3EE]">
                            Drop {draggingEntries.length} here
                          </span>
                        ) : entry.share ? (
                          <span className="hidden shrink-0 font-mono text-[10px] uppercase text-[#15803D] sm:inline dark:text-[#34D399]">
                            Shared
                          </span>
                        ) : null}
                      </div>

                      <span className="hidden w-24 shrink-0 text-right font-mono text-[11px] tabular-nums text-[#6E685F] sm:inline dark:text-[#9A958C]">
                        {entry.isDirectory ? '—' : formatBytes(entry.size)}
                      </span>
                      <span className="hidden w-28 shrink-0 text-right font-mono text-[11px] text-[#6E685F] md:inline dark:text-[#9A958C]">
                        {formatDateShort(entry.modifiedAt)}
                      </span>

                      <div className="flex w-10 shrink-0 items-center justify-end gap-0.5 sm:w-20">
                        {!isTouchLayout && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEntry(entry);
                            }}
                            onDoubleClick={(e) => e.stopPropagation()}
                            title={entry.isDirectory ? 'Open folder' : 'Preview'}
                            className="inline-flex h-7 w-7 items-center justify-center text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                          >
                            {entry.isDirectory ? (
                              <FolderOpen className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        {!isTouchLayout && !entry.isDirectory && entry.downloadUrl && (
                          <a
                            href={entry.downloadUrl}
                            download={entry.name}
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                            title="Download full size"
                            className="inline-flex h-7 w-7 items-center justify-center text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={(e) => openMoreMenuForEntry(e, entry)}
                          onDoubleClick={(e) => e.stopPropagation()}
                          title="More actions"
                          aria-label={`Actions for ${entry.name}`}
                          className="inline-flex h-9 w-9 items-center justify-center text-[#6E685F] hover:text-[#181715] sm:h-7 sm:w-7 dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                        >
                          <MoreVertical className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer item count & shortcut hint */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
          <span>
            {displayedEntries.length} {displayedEntries.length === 1 ? 'item' : 'items'}
            {selectedEntries.length > 0 ? ` · ${selectedEntries.length} selected` : ''}
          </span>
          <span className="hidden lg:inline">
            Shift+click range · Ctrl/Cmd+click multi-select · Drag items onto folders, breadcrumbs, or sidebar · Right-click for menu
          </span>
          <span className="lg:hidden">Tap to open · Hold any item to select multiple</span>
        </div>
      </div>

      {/* Sticky Thumb-Reachable Bottom Selection Dock on Phones & Touch Devices */}
      {showMobileDock && isTouchLayout && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[#DCD5CA] bg-[#FAF8F5]/95 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-10px_30px_rgba(0,0,0,0.12)] backdrop-blur-md dark:border-[#2C2C32] dark:bg-[#141416]/95">
          <div className="mx-auto max-w-xl">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={clearSelection}
                  aria-label="Exit selection mode"
                  className="inline-flex h-8 w-8 items-center justify-center border border-[#DCD5CA] text-[#181715] dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                >
                  <X className="h-4 w-4" />
                </button>
                <div>
                  <p className="text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
                    {selectedEntries.length > 0 ? `${selectedEntries.length} selected` : 'Select items'}
                  </p>
                  {selectedTotalBytes > 0 && (
                    <p className="font-mono text-[10px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                      {formatBytes(selectedTotalBytes)}
                    </p>
                  )}
                </div>
              </div>

              {displayedEntries.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAllVisible}
                  className="h-8 border border-[#DCD5CA] px-2.5 font-mono text-[11px] font-medium text-[#181715] dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                >
                  {allVisibleSelected ? 'Deselect all' : `Select all (${displayedEntries.length})`}
                </button>
              )}
            </div>

            {selectedEntries.length > 0 && (
              <div className="grid grid-cols-4 gap-1.5">
                <button
                  type="button"
                  disabled={Boolean(batchActivity)}
                  onClick={() => setMoveModalEntries(selectedEntries)}
                  className="flex h-11 flex-col items-center justify-center gap-0.5 bg-[#181715] text-[11px] font-semibold text-[#FAF8F5] disabled:opacity-40 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
                >
                  <FolderInput className="h-4 w-4" />
                  <span>Move</span>
                </button>

                <button
                  type="button"
                  disabled={selectedDownloadableFiles.length === 0}
                  onClick={() => triggerDownloadFiles(selectedDownloadableFiles)}
                  className="flex h-11 flex-col items-center justify-center gap-0.5 border border-[#DCD5CA] bg-[#FAF8F5] text-[11px] font-medium text-[#181715] disabled:opacity-35 dark:border-[#2C2C32] dark:bg-[#1A1A1E] dark:text-[#F5F3EE]"
                >
                  <Download className="h-4 w-4" />
                  <span>Download</span>
                </button>

                <button
                  type="button"
                  disabled={selectedEntries.length !== 1 || Boolean(batchActivity)}
                  onClick={() => {
                    if (selectedEntries.length === 1) openRenameDialog(selectedEntries[0]);
                  }}
                  className="flex h-11 flex-col items-center justify-center gap-0.5 border border-[#DCD5CA] bg-[#FAF8F5] text-[11px] font-medium text-[#181715] disabled:opacity-35 dark:border-[#2C2C32] dark:bg-[#1A1A1E] dark:text-[#F5F3EE]"
                >
                  <Pencil className="h-4 w-4" />
                  <span>Rename</span>
                </button>

                <button
                  type="button"
                  disabled={Boolean(batchActivity)}
                  onClick={() => setDeleteTargets(selectedEntries)}
                  className="flex h-11 flex-col items-center justify-center gap-0.5 border border-[#9F4A54]/45 bg-[#9F4A54]/10 text-[11px] font-semibold text-[#9F4A54] disabled:opacity-40 dark:text-[#E18993]"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile Shared Event Links Bottom Sheet */}
      {mobileSharesOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center lg:hidden">
          <div onClick={() => setMobileSharesOpen(false)} className="fixed inset-0 bg-black/60 backdrop-blur-xs" />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Shared event links"
            className="relative z-10 flex max-h-[85vh] w-full flex-col border-t border-[#DCD5CA] bg-[#FAF8F5] pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl dark:border-[#2C2C32] dark:bg-[#141416]"
          >
            <div className="flex justify-center pt-2.5 pb-1">
              <div className="h-1 w-10 bg-[#DCD5CA] dark:bg-[#32323A]" />
            </div>
            <div className="flex items-center justify-between border-b border-[#E6E0D6] px-4 py-3 dark:border-[#26262A]">
              <div>
                <h2 className="font-serif text-xl text-[#181715] dark:text-[#F5F3EE]">
                  Shared Event Links ({shares.length})
                </h2>
                <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">
                  Tap any event folder to open it in your NAS Drive.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileSharesOpen(false)}
                aria-label="Close"
                className="inline-flex h-9 w-9 items-center justify-center text-[#6E685F] dark:text-[#9A958C]"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              <button
                type="button"
                onClick={() => openNewEventShareModal()}
                className="mb-4 inline-flex h-11 w-full items-center justify-center gap-2 bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
              >
                <Share2 className="h-4 w-4" />
                <span>New Shared Event Link</span>
              </button>

              {shares.length === 0 ? (
                <p className="py-6 text-center text-xs leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                  No shared event links yet. Share any NAS folder so friends can view, download, and upload their own
                  photos safely.
                </p>
              ) : (
                renderShareCards()
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Batch Move / Delete Progress Panel (full-width on phone, corner toast on desktop) */}
      {batchActivity && (
        <div
          className={`fixed inset-x-3 z-50 border border-[#DCD5CA] bg-[#FAF8F5] p-4 shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-80 dark:border-[#2C2C32] dark:bg-[#141416] ${
            showMobileDock && isTouchLayout ? 'bottom-28' : 'bottom-4'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
            <span className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>
                {batchActivity.kind === 'move'
                  ? `Moving ${batchActivity.current} of ${batchActivity.total}`
                  : `Deleting ${batchActivity.current} of ${batchActivity.total}`}
              </span>
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
              {Math.round((batchActivity.current / Math.max(1, batchActivity.total)) * 100)}%
            </span>
          </div>
          <p className="mt-1.5 truncate font-mono text-[11px] text-[#6E685F] dark:text-[#9A958C]">
            {batchActivity.currentName}
            {batchActivity.destinationLabel ? ` → ${batchActivity.destinationLabel}` : ''}
          </p>
          <div className="mt-2.5 h-1 w-full overflow-hidden bg-[#E6E0D6] dark:bg-[#26262A]">
            <div
              className="h-full bg-[#181715] transition-all dark:bg-[#F5F3EE]"
              style={{ width: `${Math.round((batchActivity.current / Math.max(1, batchActivity.total)) * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Right-Click Context Menu (Desktop) / Bottom Action Sheet (Phone) */}
      <NasContextMenu
        menu={contextMenu}
        selectedEntries={selectedEntries}
        onClose={() => setContextMenu(null)}
        onOpen={openEntry}
        onSelectItem={(entry) => {
          setMobileSelectMode(true);
          setSelectedPaths(new Set([entry.path]));
          setLastSelectedPath(entry.path);
        }}
        onMove={(items) => setMoveModalEntries(items)}
        onRename={openRenameDialog}
        onDownload={triggerDownloadFiles}
        onShareFolder={(entry) => openNewEventShareModal(entry.path)}
        onDelete={(items) => setDeleteTargets(items)}
        onClearSelection={clearSelection}
      />

      {/* Move To… Folder Picker Modal */}
      <NasMoveModal
        open={Boolean(moveModalEntries && moveModalEntries.length > 0)}
        items={moveModalEntries || []}
        currentPath={currentPath}
        busy={Boolean(batchActivity)}
        onClose={() => setMoveModalEntries(null)}
        onConfirmMove={(destFolder) => {
          if (moveModalEntries) void executeMoveEntries(moveModalEntries, destFolder);
        }}
      />

      {/* Rename Modal (Bottom sheet on phones, centered dialog on desktop) */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <div
            onClick={() => !renaming && setRenameTarget(null)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Rename NAS item"
            className="relative z-10 w-full border-t border-[#DCD5CA] bg-[#FAF8F5] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:border sm:p-6 dark:border-[#26262A] dark:bg-[#141416]"
          >
            <h2 className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
              Rename {renameTarget.isDirectory ? 'Folder' : 'File'}
            </h2>
            <p className="mt-1 truncate font-mono text-[11px] text-[#6E685F] dark:text-[#9A958C]">/{renameTarget.path}</p>
            <form onSubmit={handleConfirmRename} className="mt-4 space-y-4">
              <input
                ref={renameInputRef}
                type="text"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                disabled={renaming}
                className="h-11 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-base text-[#181715] focus:border-[#181715] focus:outline-none sm:h-10 sm:text-xs dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
              />
              <div className="grid grid-cols-2 gap-2 border-t border-[#E6E0D6] pt-4 sm:flex sm:justify-end dark:border-[#26262A]">
                <button
                  type="button"
                  disabled={renaming}
                  onClick={() => setRenameTarget(null)}
                  className="h-11 border border-[#DCD5CA] px-4 text-xs text-[#181715] sm:h-9 dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={renaming || !renameValue.trim()}
                  className="inline-flex h-11 items-center justify-center gap-1.5 bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] disabled:opacity-45 sm:h-9 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
                >
                  {renaming && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{renaming ? 'Renaming…' : 'Save Name'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Swipeable Full-Screen Photo & Video Preview Lightbox Modal */}
      {previewEntry && (previewEntry.previewUrl || previewEntry.streamUrl) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 sm:bg-black/90 sm:p-4">
          <div className="flex h-full w-full flex-col overflow-hidden bg-[#0B0B0C] sm:max-h-[92vh] sm:max-w-5xl sm:border sm:border-white/15">
            {/* Lightbox Header */}
            <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-3 text-white sm:px-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setPreviewEntry(null)}
                  aria-label="Close preview"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center border border-white/20 text-white hover:bg-white/10 sm:hidden"
                >
                  <ArrowLeft className="h-4.5 w-4.5" />
                </button>
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs">{previewEntry.name}</p>
                  <p className="truncate font-mono text-[10px] text-white/60">
                    {previewIndex !== -1 && previewableMedia.length > 1
                      ? `${previewIndex + 1} / ${previewableMedia.length} · `
                      : ''}
                    {formatBytes(previewEntry.size)}
                    {previewEntry.kind === 'image' && previewEntry.hasPreview ? ' · Fast preview' : ''}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {previewEntry.downloadUrl && (
                  <a
                    href={previewEntry.downloadUrl}
                    download={previewEntry.name}
                    className="hidden h-8 items-center gap-1.5 border border-white/20 px-3 text-xs text-white hover:bg-white/10 sm:inline-flex"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{previewEntry.kind === 'image' ? 'Download Full Size' : 'Download'}</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewEntry(null)}
                  aria-label="Close preview"
                  className="hidden h-8 w-8 items-center justify-center border border-white/20 text-white hover:bg-white/10 sm:inline-flex"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Swipeable Media Stage */}
            <div
              onTouchStart={(e) => {
                if (e.touches.length !== 1) return;
                lightboxTouchStartRef.current = {
                  x: e.touches[0].clientX,
                  y: e.touches[0].clientY,
                  time: Date.now(),
                };
              }}
              onTouchEnd={(e) => {
                const start = lightboxTouchStartRef.current;
                lightboxTouchStartRef.current = null;
                if (!start || e.changedTouches.length !== 1) return;
                const dx = e.changedTouches[0].clientX - start.x;
                const dy = e.changedTouches[0].clientY - start.y;
                if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.25) {
                  stepLightbox(dx < 0 ? 1 : -1);
                }
              }}
              className="relative flex flex-1 items-center justify-center overflow-hidden p-2 sm:p-4"
            >
              {previewableMedia.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => stepLightbox(-1)}
                    aria-label="Previous item"
                    className="absolute left-2 z-10 inline-flex h-10 w-10 items-center justify-center border border-white/20 bg-black/55 text-white hover:bg-black/80 sm:left-4"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepLightbox(1)}
                    aria-label="Next item"
                    className="absolute right-2 z-10 inline-flex h-10 w-10 items-center justify-center border border-white/20 bg-black/55 text-white hover:bg-black/80 sm:right-4"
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
                  className="max-h-full max-w-full sm:max-h-[76vh]"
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
                    className={`max-h-full max-w-full object-contain transition-opacity duration-200 sm:max-h-[76vh] ${
                      lightboxImageLoading ? 'opacity-0' : 'opacity-100'
                    }`}
                  />
                </>
              )}
            </div>

            {/* Mobile Lightbox Bottom Action Bar */}
            <div className="grid grid-cols-4 border-t border-white/10 bg-[#111113] pb-[max(0.5rem,env(safe-area-inset-bottom))] text-white sm:hidden">
              <button
                type="button"
                onClick={() => setMoveModalEntries([previewEntry])}
                className="flex h-13 flex-col items-center justify-center gap-1 text-[11px] text-white/85 active:bg-white/10"
              >
                <FolderInput className="h-4 w-4" />
                <span>Move</span>
              </button>
              <button
                type="button"
                onClick={() => openRenameDialog(previewEntry)}
                className="flex h-13 flex-col items-center justify-center gap-1 text-[11px] text-white/85 active:bg-white/10"
              >
                <Pencil className="h-4 w-4" />
                <span>Rename</span>
              </button>
              {previewEntry.downloadUrl ? (
                <a
                  href={previewEntry.downloadUrl}
                  download={previewEntry.name}
                  className="flex h-13 flex-col items-center justify-center gap-1 text-[11px] text-white/85 active:bg-white/10"
                >
                  <Download className="h-4 w-4" />
                  <span>Full Size</span>
                </a>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setDeleteTargets([previewEntry])}
                className="flex h-13 flex-col items-center justify-center gap-1 text-[11px] text-[#E18993] active:bg-white/10"
              >
                <Trash2 className="h-4 w-4" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Shared Event Link Modal (Bottom sheet on phones, centered on desktop) */}
      {shareModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <div
            onClick={() => !savingShare && setShareModalOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={editingShare ? 'Manage shared event link' : 'Create shared event link'}
            className="relative z-10 max-h-[90vh] w-full overflow-y-auto border-t border-[#DCD5CA] bg-[#FAF8F5] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-xl sm:border sm:p-6 dark:border-[#26262A] dark:bg-[#141416]"
          >
            <div className="flex items-center justify-between border-b border-[#E6E0D6] pb-4 dark:border-[#26262A]">
              <div>
                <h2 className="font-serif text-xl font-normal text-[#181715] sm:text-2xl dark:text-[#F5F3EE]">
                  {editingShare ? 'Shared Event Link Settings' : 'Share Personal Event Folder'}
                </h2>
                <p className="mt-0.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
                  Friends with this link can view, download, and optionally upload photos/videos in their own folder.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C]"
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
                    className="inline-flex h-8 shrink-0 items-center gap-1 bg-[#181715] px-2.5 text-[11px] font-medium text-[#FAF8F5] sm:h-7 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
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
                    className="mt-1.5 h-11 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-base text-[#181715] focus:border-[#181715] focus:outline-none sm:h-10 sm:text-sm dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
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
                    className="mt-1.5 h-11 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-base text-[#181715] focus:border-[#181715] focus:outline-none disabled:opacity-60 sm:h-10 sm:text-xs dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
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
                  className="mt-1.5 w-full border border-[#DCD5CA] bg-[#FAF8F5] p-3 text-base text-[#181715] focus:border-[#181715] focus:outline-none sm:text-xs dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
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
                        className="mt-1 h-10 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 font-mono text-base text-[#181715] sm:h-9 sm:text-xs dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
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
                        className="mt-1 h-10 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 font-mono text-base text-[#181715] sm:h-9 sm:text-xs dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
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
                    className="mt-1.5 h-11 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-base text-[#181715] sm:h-10 sm:text-xs dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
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
                    className="mt-1.5 h-11 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-base text-[#181715] sm:h-10 sm:text-xs dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                {editingShare ? (
                  <button
                    type="button"
                    onClick={() => void handleRevokeShare(editingShare)}
                    className="inline-flex h-10 items-center gap-1.5 border border-[#9F4A54]/40 px-3 text-xs font-medium text-[#9F4A54] hover:bg-[#9F4A54]/10 sm:h-9 dark:text-[#E18993]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Revoke Link</span>
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex flex-1 items-center justify-end gap-2 sm:flex-none">
                  <button
                    type="button"
                    disabled={savingShare}
                    onClick={() => setShareModalOpen(false)}
                    className="h-10 border border-[#DCD5CA] px-4 text-xs text-[#181715] sm:h-9 dark:border-[#2C2C32] dark:text-[#F5F3EE]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingShare}
                    className="inline-flex h-10 items-center gap-1.5 bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] disabled:opacity-45 sm:h-9 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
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

      {/* Delete File(s) / Folder(s) Confirmation Modal (Bottom sheet on phones, centered on desktop) */}
      {deleteTargets && deleteTargets.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <div
            onClick={() => !deletingEntries && setDeleteTargets(null)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm NAS file deletion"
            className="relative z-10 w-full border-t border-[#DCD5CA] bg-[#FAF8F5] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:border sm:p-6 dark:border-[#26262A] dark:bg-[#141416]"
          >
            <h2 className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
              {deleteTargets.length === 1
                ? `Delete ${deleteTargets[0].isDirectory ? 'Folder' : 'File'} from NAS?`
                : `Delete ${deleteTargets.length} Items from NAS?`}
            </h2>
            {deleteTargets.length === 1 ? (
              <p className="mt-2 text-xs leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                Permanently deletes <code className="font-mono text-[#181715] dark:text-[#F5F3EE]">/{deleteTargets[0].path}</code>
                {deleteTargets[0].isDirectory ? ' and files inside it' : ''} from your Buffalo NAS. This cannot be undone.
              </p>
            ) : (
              <div className="mt-2 space-y-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
                <p>Permanently deletes the following {deleteTargets.length} items from your Buffalo NAS. This cannot be undone.</p>
                <ul className="max-h-32 overflow-y-auto border border-[#E6E0D6] bg-[#F3EFE9]/45 p-2 font-mono text-[11px] text-[#181715] dark:border-[#26262A] dark:bg-[#111113] dark:text-[#F5F3EE]">
                  {deleteTargets.slice(0, 12).map((t) => (
                    <li key={t.path} className="truncate">
                      /{t.path}
                    </li>
                  ))}
                  {deleteTargets.length > 12 && (
                    <li className="text-[#6E685F] dark:text-[#9A958C]">…and {deleteTargets.length - 12} more</li>
                  )}
                </ul>
              </div>
            )}
            <div className="mt-6 grid grid-cols-2 gap-2 border-t border-[#E6E0D6] pt-4 sm:flex sm:justify-end dark:border-[#26262A]">
              <button
                type="button"
                disabled={deletingEntries}
                onClick={() => setDeleteTargets(null)}
                className="h-11 border border-[#DCD5CA] px-4 text-xs text-[#181715] sm:h-9 dark:border-[#2C2C32] dark:text-[#F5F3EE]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingEntries}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex h-11 items-center justify-center gap-1.5 bg-[#9F4A54] px-4 text-xs font-semibold text-white hover:bg-[#843841] disabled:opacity-50 sm:h-9"
              >
                {deletingEntries ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                <span>{deletingEntries ? 'Deleting…' : 'Delete Permanently'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
