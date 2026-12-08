import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  Download,
  Eye,
  File as FileIcon,
  Film,
  Folder,
  FolderInput,
  FolderOpen,
  Image as ImageIcon,
  Pencil,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { formatBytes } from '../../lib/api';
import type { NasDriveEntry } from '../../types';

export interface NasContextMenuState {
  x: number;
  y: number;
  entry: NasDriveEntry;
}

interface NasContextMenuProps {
  menu: NasContextMenuState | null;
  selectedEntries: NasDriveEntry[];
  onClose: () => void;
  onOpen: (entry: NasDriveEntry) => void;
  onSelectItem?: (entry: NasDriveEntry) => void;
  onMove: (entries: NasDriveEntry[]) => void;
  onRename: (entry: NasDriveEntry) => void;
  onDownload: (entries: NasDriveEntry[]) => void;
  onShareFolder: (entry: NasDriveEntry) => void;
  onDelete: (entries: NasDriveEntry[]) => void;
  onClearSelection: () => void;
}

export function NasContextMenu({
  menu,
  selectedEntries,
  onClose,
  onOpen,
  onSelectItem,
  onMove,
  onRename,
  onDownload,
  onShareFolder,
  onDelete,
  onClearSelection,
}: NasContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [isMobileSheet, setIsMobileSheet] = useState(false);

  useLayoutEffect(() => {
    if (!menu) return;
    const mobile = window.innerWidth < 640;
    setIsMobileSheet(mobile);
    if (mobile) return;
    const width = menuRef.current?.offsetWidth || 224;
    const height = menuRef.current?.offsetHeight || 280;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(8, Math.min(menu.x, vw - width - 8));
    const top = Math.max(8, Math.min(menu.y, vh - height - 8));
    setPos({ left, top });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const handleDismiss = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleResize = () => onClose();

    window.addEventListener('mousedown', handleDismiss);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleResize);
    if (!isMobileSheet) {
      window.addEventListener('scroll', handleResize, true);
    }
    return () => {
      window.removeEventListener('mousedown', handleDismiss);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleResize, true);
    };
  }, [menu, isMobileSheet, onClose]);

  if (!menu) return null;

  const isMulti = selectedEntries.length > 1;
  const targets = isMulti ? selectedEntries : [menu.entry];
  const downloadableFiles = targets.filter((t) => !t.isDirectory && Boolean(t.downloadUrl));

  const actionRowClass = isMobileSheet
    ? 'flex w-full min-h-[48px] items-center gap-3.5 px-5 py-3 text-left text-sm font-medium text-[#181715] active:bg-[#EFEAE2] dark:text-[#F5F3EE] dark:active:bg-[#222228]'
    : 'flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-[#181715] hover:bg-[#F3EFE9] dark:text-[#F5F3EE] dark:hover:bg-[#1F1F24]';

  const iconClass = isMobileSheet
    ? 'h-4.5 w-4.5 shrink-0 text-[#6E685F] dark:text-[#9A958C]'
    : 'h-3.5 w-3.5 shrink-0 text-[#6E685F] dark:text-[#9A958C]';

  const menuItems = (
    <>
      {!isMulti && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onOpen(menu.entry);
            onClose();
          }}
          className={actionRowClass}
        >
          {menu.entry.isDirectory ? <FolderOpen className={iconClass} /> : <Eye className={iconClass} />}
          <span>{menu.entry.isDirectory ? 'Open Folder' : 'Preview'}</span>
        </button>
      )}

      {!isMulti && isMobileSheet && onSelectItem && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onSelectItem(menu.entry);
            onClose();
          }}
          className={actionRowClass}
        >
          <CheckSquare className={iconClass} />
          <span>Select multiple</span>
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onMove(targets);
          onClose();
        }}
        className={actionRowClass}
      >
        <FolderInput className={iconClass} />
        <span>{isMulti ? `Move ${targets.length} items to…` : 'Move to…'}</span>
      </button>

      {!isMulti && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onRename(menu.entry);
            onClose();
          }}
          className={actionRowClass}
        >
          <Pencil className={iconClass} />
          <span>Rename</span>
          {!isMobileSheet && <span className="ml-auto font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">F2</span>}
        </button>
      )}

      {downloadableFiles.length > 0 && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onDownload(downloadableFiles);
            onClose();
          }}
          className={actionRowClass}
        >
          <Download className={iconClass} />
          <span>
            {downloadableFiles.length === 1
              ? 'Download Full Size'
              : `Download ${downloadableFiles.length} files`}
          </span>
        </button>
      )}

      {!isMulti && menu.entry.isDirectory && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onShareFolder(menu.entry);
            onClose();
          }}
          className={actionRowClass}
        >
          <Share2 className={iconClass} />
          <span>{menu.entry.share ? 'Manage Share Link' : 'Share Folder'}</span>
        </button>
      )}

      <div className="my-1 border-t border-[#E6E0D6] dark:border-[#26262A]" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onDelete(targets);
          onClose();
        }}
        className={
          isMobileSheet
            ? 'flex w-full min-h-[48px] items-center gap-3.5 px-5 py-3 text-left text-sm font-medium text-[#9F4A54] active:bg-[#9F4A54]/15 dark:text-[#E18993]'
            : 'flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-[#9F4A54] hover:bg-[#9F4A54]/10 dark:text-[#E18993] dark:hover:bg-[#9F4A54]/20'
        }
      >
        <Trash2 className={isMobileSheet ? 'h-4.5 w-4.5 shrink-0' : 'h-3.5 w-3.5 shrink-0'} />
        <span>{isMulti ? `Delete ${targets.length} items` : 'Delete'}</span>
      </button>

      {isMulti && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClearSelection();
            onClose();
          }}
          className={
            isMobileSheet
              ? 'flex w-full min-h-[48px] items-center gap-3.5 px-5 py-3 text-left text-sm text-[#6E685F] active:bg-[#EFEAE2] dark:text-[#9A958C]'
              : 'flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-[#6E685F] hover:bg-[#F3EFE9] dark:text-[#9A958C] dark:hover:bg-[#1F1F24]'
          }
        >
          <X className={iconClass} />
          <span>Clear Selection</span>
        </button>
      )}
    </>
  );

  // Mobile Bottom Action Sheet (< 640px)
  if (isMobileSheet) {
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center sm:hidden">
        <div onClick={onClose} className="fixed inset-0 bg-black/55 backdrop-blur-xs" />
        <div
          ref={menuRef}
          role="menu"
          className="relative z-10 w-full max-h-[82vh] overflow-y-auto border-t border-[#DCD5CA] bg-[#FAF8F5] pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl dark:border-[#2C2C32] dark:bg-[#141416]"
        >
          {/* Sheet handle */}
          <div className="flex justify-center pt-2.5 pb-1">
            <div className="h-1 w-10 bg-[#DCD5CA] dark:bg-[#32323A]" />
          </div>

          {/* Header with thumbnail / icon */}
          <div className="flex items-center justify-between gap-3 border-b border-[#E6E0D6] px-5 py-3 dark:border-[#26262A]">
            <div className="flex min-w-0 items-center gap-3">
              {!isMulti && menu.entry.kind === 'image' && (menu.entry.previewUrl || menu.entry.streamUrl) ? (
                <img
                  src={menu.entry.previewUrl || menu.entry.streamUrl || ''}
                  alt=""
                  className="h-10 w-10 shrink-0 border border-[#E6E0D6] object-cover dark:border-[#26262A]"
                />
              ) : (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-[#E6E0D6] bg-[#F3EFE9] text-[#181715] dark:border-[#26262A] dark:bg-[#1B1B20] dark:text-[#F5F3EE]">
                  {menu.entry.isDirectory ? (
                    <Folder className="h-5 w-5" />
                  ) : menu.entry.kind === 'video' ? (
                    <Film className="h-5 w-5" />
                  ) : menu.entry.kind === 'image' ? (
                    <ImageIcon className="h-5 w-5" />
                  ) : (
                    <FileIcon className="h-5 w-5" />
                  )}
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[#181715] dark:text-[#F5F3EE]">
                  {isMulti ? `${targets.length} items selected` : menu.entry.name}
                </p>
                <p className="truncate font-mono text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                  {isMulti
                    ? 'Choose an action for selected items'
                    : menu.entry.isDirectory
                      ? `Folder · /${menu.entry.path}`
                      : `${formatBytes(menu.entry.size)} · /${menu.entry.path}`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close menu"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center text-[#6E685F] dark:text-[#9A958C]"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <div className="py-1">{menuItems}</div>
        </div>
      </div>
    );
  }

  // Desktop Floating Context Menu (>= 640px)
  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-50 w-56 border border-[#DCD5CA] bg-[#FAF8F5] py-1.5 shadow-xl dark:border-[#2C2C32] dark:bg-[#141416]"
    >
      <div className="border-b border-[#E6E0D6] px-3 py-1.5 dark:border-[#26262A]">
        <p className="truncate font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
          {isMulti ? `${targets.length} items selected` : menu.entry.name}
        </p>
      </div>
      {menuItems}
    </div>
  );
}
