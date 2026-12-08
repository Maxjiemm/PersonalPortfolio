import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Plus,
  X,
} from 'lucide-react';
import { createAdminNasFolder, fetchAdminNasFiles } from '../../lib/api';
import type { NasDriveEntry } from '../../types';

interface NasMoveModalProps {
  open: boolean;
  items: NasDriveEntry[];
  currentPath: string;
  busy?: boolean;
  onClose: () => void;
  onConfirmMove: (destinationFolder: string) => void;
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

function getParentDir(path: string): string {
  const parts = path.split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

export function NasMoveModal({
  open,
  items,
  currentPath,
  busy = false,
  onClose,
  onConfirmMove,
}: NasMoveModalProps) {
  const [browsePath, setBrowsePath] = useState<string>(currentPath);
  const [folders, setFolders] = useState<NasDriveEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creating, setCreating] = useState(false);

  const selectedDirPaths = useMemo(
    () => items.filter((i) => i.isDirectory).map((i) => i.path),
    [items]
  );

  const isInvalidTargetFolder = useCallback(
    (candidatePath: string) => {
      return selectedDirPaths.some(
        (dir) => candidatePath === dir || candidatePath.startsWith(`${dir}/`)
      );
    },
    [selectedDirPaths]
  );

  const loadBrowseDir = useCallback(async (target: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchAdminNasFiles(target);
      setBrowsePath(res.currentPath);
      setFolders(res.entries.filter((e) => e.isDirectory));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to browse NAS folders');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setCreatingOpen(false);
    setNewFolderName('');
    void loadBrowseDir(currentPath);
  }, [open, currentPath, loadBrowseDir]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  const breadcrumbs = useMemo(() => {
    if (!browsePath) return [];
    const parts = browsePath.split('/').filter(Boolean);
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join('/'),
    }));
  }, [browsePath]);

  const allAlreadyInBrowsePath = useMemo(() => {
    if (items.length === 0) return true;
    return items.every((item) => getParentDir(item.path) === browsePath);
  }, [items, browsePath]);

  const canMoveHere = !busy && items.length > 0 && !allAlreadyInBrowsePath && !isInvalidTargetFolder(browsePath);

  const handleCreateSubfolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = slugifyFolder(newFolderName);
    if (!cleaned) return;
    setCreating(true);
    setError('');
    try {
      const created = await createAdminNasFolder(browsePath, cleaned);
      setNewFolderName('');
      setCreatingOpen(false);
      await loadBrowseDir(created.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create folder');
    } finally {
      setCreating(false);
    }
  };

  if (!open) return null;

  const summaryLabel =
    items.length === 1
      ? `"${items[0].name}"`
      : `${items.length} selected items`;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        onClick={() => !busy && onClose()}
        className="fixed inset-0 bg-black/60 backdrop-blur-xs"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Move NAS items to folder"
        className="relative z-10 flex max-h-[88vh] w-full flex-col border-t border-[#DCD5CA] bg-[#FAF8F5] pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[85vh] sm:max-w-lg sm:border dark:border-[#26262A] dark:bg-[#141416]"
      >
        {/* Mobile grab bar */}
        <div className="flex justify-center pt-2 sm:hidden">
          <div className="h-1 w-10 bg-[#DCD5CA] dark:bg-[#32323A]" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#E6E0D6] px-4 py-3.5 sm:px-5 sm:py-4 dark:border-[#26262A]">
          <div className="min-w-0">
            <h2 className="truncate font-serif text-xl font-normal text-[#181715] sm:text-2xl dark:text-[#F5F3EE]">
              Move {summaryLabel}
            </h2>
            <p className="mt-0.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
              Tap a folder to open it, or tap Move Here.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Quick Roots */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[#E6E0D6] bg-[#F3EFE9]/45 px-4 py-2.5 sm:px-5 dark:border-[#26262A] dark:bg-[#111113]">
          {[
            { label: 'NAS Root', path: '', icon: HardDrive },
            { label: 'Personal Drive', path: 'drive', icon: FolderOpen },
            { label: 'Portfolio', path: 'portfolio', icon: ImageIcon },
          ].map((loc) => {
            const Icon = loc.icon;
            const active = browsePath === loc.path;
            return (
              <button
                key={loc.path || '__root__'}
                type="button"
                onClick={() => void loadBrowseDir(loc.path)}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 border px-3 text-xs font-medium whitespace-nowrap transition-colors sm:h-7.5 sm:px-2.5 sm:text-[11px] ${
                  active
                    ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                    : 'border-[#DCD5CA] bg-[#FAF8F5] text-[#181715] hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:bg-[#141416] dark:text-[#F5F3EE] dark:hover:bg-[#1D1D22]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                <span>{loc.label}</span>
              </button>
            );
          })}
        </div>

        {/* Breadcrumb Bar + Back + New Folder Toggle */}
        <div className="flex items-center justify-between gap-2 border-b border-[#E6E0D6] px-4 py-2.5 sm:px-5 dark:border-[#26262A]">
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto font-mono text-xs text-[#6E685F] sm:text-[11px] dark:text-[#9A958C]">
            {browsePath && (
              <button
                type="button"
                onClick={() => void loadBrowseDir(getParentDir(browsePath))}
                aria-label="Up one folder"
                className="mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center border border-[#DCD5CA] text-[#181715] sm:h-6.5 sm:w-6.5 dark:border-[#2C2C32] dark:text-[#F5F3EE]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadBrowseDir('')}
              className={`shrink-0 px-1 py-0.5 hover:text-[#181715] dark:hover:text-[#F5F3EE] ${
                !browsePath ? 'font-semibold text-[#181715] dark:text-[#F5F3EE]' : ''
              }`}
            >
              NAS
            </button>
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={crumb.path}>
                <ChevronRight className="h-3 w-3 shrink-0 opacity-50" />
                <button
                  type="button"
                  onClick={() => void loadBrowseDir(crumb.path)}
                  className={`max-w-[140px] shrink-0 truncate px-1 py-0.5 hover:text-[#181715] dark:hover:text-[#F5F3EE] ${
                    idx === breadcrumbs.length - 1 ? 'font-semibold text-[#181715] dark:text-[#F5F3EE]' : ''
                  }`}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setCreatingOpen((v) => !v)}
            className="inline-flex h-8.5 shrink-0 items-center gap-1 border border-[#DCD5CA] px-2.5 text-xs font-medium text-[#181715] hover:bg-[#F3EFE9] sm:h-7 sm:px-2 sm:text-[11px] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
          >
            <FolderPlus className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
            <span>New</span>
          </button>
        </div>

        {/* Inline New Folder Input (16px font on mobile to prevent iOS auto-zoom) */}
        {creatingOpen && (
          <form
            onSubmit={handleCreateSubfolder}
            className="flex items-center gap-2 border-b border-[#E6E0D6] bg-[#F3EFE9]/35 px-4 py-2.5 sm:px-5 dark:border-[#26262A] dark:bg-[#111113]"
          >
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="New subfolder name…"
              autoFocus
              className="h-10 flex-1 border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-base text-[#181715] focus:border-[#181715] focus:outline-none sm:h-8 sm:text-xs dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
            />
            <button
              type="submit"
              disabled={creating || !newFolderName.trim()}
              className="inline-flex h-10 items-center gap-1 bg-[#181715] px-3.5 text-xs font-semibold text-[#FAF8F5] disabled:opacity-45 sm:h-8 sm:px-3 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
            >
              {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              <span>Create</span>
            </button>
          </form>
        )}

        {/* Folder List */}
        <div className="min-h-[220px] flex-1 overflow-y-auto px-2 py-2">
          {error ? (
            <div className="p-6 text-center text-xs text-[#9F4A54] dark:text-[#E18993]">{error}</div>
          ) : loading ? (
            <div className="flex h-48 items-center justify-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading folders…</span>
            </div>
          ) : folders.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center p-6 text-center">
              <FolderOpen className="h-6 w-6 text-[#6E685F]/50 dark:text-[#9A958C]/50" />
              <p className="mt-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
                No subfolders inside /{browsePath || ''}
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              {folders.map((folder) => {
                const blocked = isInvalidTargetFolder(folder.path);
                return (
                  <div
                    key={folder.path}
                    className={`flex min-h-[48px] items-center justify-between gap-2 px-3 py-2 text-sm transition-colors sm:min-h-[38px] sm:text-xs ${
                      blocked
                        ? 'cursor-not-allowed opacity-40'
                        : 'active:bg-[#EFEAE2] hover:bg-[#F3EFE9] dark:active:bg-[#222228] dark:hover:bg-[#1C1C21]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={blocked}
                      onClick={() => void loadBrowseDir(folder.path)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Folder className="h-4.5 w-4.5 shrink-0 text-[#181715] sm:h-4 sm:w-4 dark:text-[#F5F3EE]" />
                      <span className="truncate font-medium text-[#181715] dark:text-[#F5F3EE]">{folder.name}</span>
                    </button>
                    {!blocked && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onConfirmMove(folder.path)}
                          disabled={busy}
                          className="h-8.5 border border-[#DCD5CA] px-2.5 text-xs font-medium text-[#181715] hover:bg-[#181715] hover:text-[#FAF8F5] sm:h-7 sm:px-2 sm:text-[11px] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#F5F3EE] dark:hover:text-[#0B0B0C]"
                        >
                          Move Here
                        </button>
                        <button
                          type="button"
                          onClick={() => void loadBrowseDir(folder.path)}
                          title="Open folder"
                          className="inline-flex h-8.5 w-8 items-center justify-center text-[#6E685F] hover:text-[#181715] sm:h-7 sm:w-7 dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                        >
                          <ChevronRight className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col gap-2.5 border-t border-[#E6E0D6] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-[#26262A]">
          <span className="truncate font-mono text-[11px] text-[#6E685F] dark:text-[#9A958C]">
            Destination: <strong className="text-[#181715] dark:text-[#F5F3EE]">/{browsePath || ''}</strong>
          </span>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="h-11 border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] hover:bg-[#F3EFE9] sm:h-9 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canMoveHere}
              onClick={() => onConfirmMove(browsePath)}
              className="inline-flex h-11 items-center justify-center gap-1.5 bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-40 sm:h-9 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderInput className="h-3.5 w-3.5" />}
              <span>Move Here</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
