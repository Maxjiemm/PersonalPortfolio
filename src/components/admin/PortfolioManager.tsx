import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckSquare, CloudDownload, Loader2, Pencil, Search, Square, Star, Trash2, Upload, X } from 'lucide-react';
import {
  createPortfolioItem,
  deletePortfolioItem,
  generateClientHexId,
  syncPortfolioFromNas,
  updatePortfolioItem,
  uploadFileToNasProxy,
} from '../../lib/api';
import {
  formatCategories,
  loadSavedCategories,
  mergeUniqueCategories,
  parseCategories,
  saveCategoriesToStorage,
} from '../../lib/categories';
import { processPortfolioImage } from '../../lib/watermark';
import type { PortfolioItem } from '../../types';
import { EditorialImage } from '../WatermarkFrame';
import { useToast } from '../Toast';
import { CategoryMultiSelect } from './CategoryMultiSelect';

interface PortfolioManagerProps {
  items: PortfolioItem[];
  onRefresh: () => Promise<void>;
}

interface PortfolioUploadQueueItem {
  id: string;
  filename: string;
  stage: 'queued' | 'optimizing' | 'uploading' | 'done' | 'error';
  progress: number;
  error?: string;
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif)$/i;

function isImageFile(file: File): boolean {
  if (file.type) return file.type.startsWith('image/');
  return IMAGE_EXT_RE.test(file.name);
}

function hasDraggedFiles(e: DragEvent | React.DragEvent): boolean {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes('Files');
}

const PRIORITY_LABELS = ['Standard', 'Weight 1', 'Weight 2', 'Weight 3', 'High', 'Top Pick'] as const;

function getPriorityLabel(priority: number): string {
  const clamped = Math.max(0, Math.min(5, Math.round(priority || 0)));
  return PRIORITY_LABELS[clamped];
}

export function PortfolioManager({ items, onRefresh }: PortfolioManagerProps) {
  const { showToast } = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const dragCounterRef = useRef(0);
  const uploadingRef = useRef(false);

  const [clientName, setClientName] = useState('');
  const [location, setLocation] = useState('');
  const [uploadPriority, setUploadPriority] = useState<number>(0);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [newCategoryInput, setNewCategoryInput] = useState('');
  const [savedCategories, setSavedCategories] = useState<string[]>(() => loadSavedCategories());
  const [dragOverZone, setDragOverZone] = useState(false);
  const [windowDragActive, setWindowDragActive] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<PortfolioUploadQueueItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [syncingNas, setSyncingNas] = useState(false);
  const [pendingPriorities, setPendingPriorities] = useState<Record<string, number>>({});
  const [savingPriorityIds, setSavingPriorityIds] = useState<Record<string, boolean>>({});
  const [portfolioSearch, setPortfolioSearch] = useState('');
  const [portfolioCategoryFilter, setPortfolioCategoryFilter] = useState('All');

  // Inline editing state for existing portfolio photos
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editClient, setEditClient] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editCategories, setEditCategories] = useState<string[]>([]);
  const [editCategoryInput, setEditCategoryInput] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Bulk-select edit state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastClickedId, setLastClickedId] = useState<string | null>(null);
  const [bulkClient, setBulkClient] = useState('');
  const [bulkLocation, setBulkLocation] = useState('');
  const [bulkCategories, setBulkCategories] = useState<string[]>([]);
  const [bulkCategoryInput, setBulkCategoryInput] = useState('');
  const [bulkCategoryMode, setBulkCategoryMode] = useState<'add' | 'replace'>('add');
  const [bulkPriority, setBulkPriority] = useState<number | null>(null);
  const [savingBulk, setSavingBulk] = useState(false);

  const availableCategories = useMemo(
    () => mergeUniqueCategories(savedCategories, ...items.map((item) => item.category)),
    [savedCategories, items]
  );

  // Keep saved category list synced with categories present on existing portfolio items
  useEffect(() => {
    const fromItems = mergeUniqueCategories(...items.map((item) => item.category));
    if (fromItems.length === 0) return;
    setSavedCategories((prev) => {
      const merged = mergeUniqueCategories(prev, fromItems);
      if (merged.length !== prev.length) {
        saveCategoriesToStorage(merged);
        return merged;
      }
      return prev;
    });
  }, [items]);

  const registerCategories = useCallback((raw: string | string[]) => {
    const parsed = parseCategories(raw);
    if (parsed.length === 0) return [];
    setSavedCategories((prev) => {
      const merged = mergeUniqueCategories(prev, parsed);
      saveCategoriesToStorage(merged);
      return merged;
    });
    return parsed;
  }, []);

  const toggleUploadCategory = useCallback((cat: string) => {
    setSelectedCategories((prev) => {
      const exists = prev.some((c) => c.toLowerCase() === cat.toLowerCase());
      if (exists) return prev.filter((c) => c.toLowerCase() !== cat.toLowerCase());
      return mergeUniqueCategories(prev, [cat]);
    });
  }, []);

  const addUploadCategories = useCallback(
    (raw: string) => {
      const added = registerCategories(raw);
      if (added.length > 0) {
        setSelectedCategories((prev) => mergeUniqueCategories(prev, added));
      }
    },
    [registerCategories]
  );

  const toggleEditCategory = useCallback((cat: string) => {
    setEditCategories((prev) => {
      const exists = prev.some((c) => c.toLowerCase() === cat.toLowerCase());
      if (exists) return prev.filter((c) => c.toLowerCase() !== cat.toLowerCase());
      return mergeUniqueCategories(prev, [cat]);
    });
  }, []);

  const addEditCategories = useCallback(
    (raw: string) => {
      const added = registerCategories(raw);
      if (added.length > 0) {
        setEditCategories((prev) => mergeUniqueCategories(prev, added));
      }
    },
    [registerCategories]
  );

  const toggleBulkCategory = useCallback((cat: string) => {
    setBulkCategories((prev) => {
      const exists = prev.some((c) => c.toLowerCase() === cat.toLowerCase());
      if (exists) return prev.filter((c) => c.toLowerCase() !== cat.toLowerCase());
      return mergeUniqueCategories(prev, [cat]);
    });
  }, []);

  const addBulkCategories = useCallback(
    (raw: string) => {
      const added = registerCategories(raw);
      if (added.length > 0) {
        setBulkCategories((prev) => mergeUniqueCategories(prev, added));
      }
    },
    [registerCategories]
  );

  // Keep selectedIds pruned if photos are deleted
  useEffect(() => {
    const validIds = new Set(items.map((i) => i.id));
    setSelectedIds((prev) => {
      const filtered = prev.filter((id) => validIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [items]);

  const processPortfolioFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (uploadingRef.current) {
        showToast('Please wait for the current upload to finish', 'default');
        return;
      }

      const incoming = Array.from(fileList);
      const files = incoming.filter(isImageFile);
      if (files.length === 0) {
        showToast('Please drop image files (JPG, PNG, or WebP)', 'error');
        return;
      }

      const skippedCount = incoming.length - files.length;
      if (skippedCount > 0) {
        showToast(
          `Skipped ${skippedCount} non-image ${skippedCount === 1 ? 'file' : 'files'}`,
          'default'
        );
      }

      const batchClient = clientName.trim();
      const batchLocation = location.trim();
      const batchPriority = uploadPriority;
      const pendingTyped = registerCategories(newCategoryInput);
      const finalCategories = mergeUniqueCategories(selectedCategories, pendingTyped);
      const batchCategory = formatCategories(finalCategories);

      const initialQueue: PortfolioUploadQueueItem[] = files.map((f, i) => ({
        id: `${Date.now()}_${i}`,
        filename: f.name,
        stage: 'queued',
        progress: 0,
      }));

      uploadingRef.current = true;
      setUploading(true);
      setUploadQueue(initialQueue);

      const updateQueueItem = (id: string, patch: Partial<PortfolioUploadQueueItem>) => {
        setUploadQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
      };

      let succeeded = 0;
      try {
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const qItem = initialQueue[i];
          try {
            updateQueueItem(qItem.id, { stage: 'optimizing', progress: 20 });
            const processed = await processPortfolioImage(file);

            updateQueueItem(qItem.id, { stage: 'uploading', progress: 40 });
            const itemId = generateClientHexId(10);
            const uploaded = await uploadFileToNasProxy(processed.blob, 'portfolio', `${itemId}.webp`, (pct) => {
              updateQueueItem(qItem.id, { progress: 40 + Math.round(pct * 0.5) });
            });

            await createPortfolioItem({
              itemId,
              clientName: batchClient,
              location: batchLocation,
              category: batchCategory,
              imageKey: uploaded.key,
              width: processed.width,
              height: processed.height,
              sizeBytes: uploaded.sizeBytes || processed.blob.size,
              priority: batchPriority,
              featured: batchPriority >= 5,
            });

            updateQueueItem(qItem.id, { stage: 'done', progress: 100 });
            succeeded++;
          } catch (err) {
            updateQueueItem(qItem.id, {
              stage: 'error',
              error: err instanceof Error ? err.message : 'Upload failed',
            });
          }
        }
      } finally {
        uploadingRef.current = false;
        setUploading(false);
      }

      if (succeeded > 0) {
        setClientName('');
        setLocation('');
        setUploadPriority(0);
        setSelectedCategories([]);
        setNewCategoryInput('');
        showToast(
          succeeded === 1
            ? 'Photograph published to public portfolio'
            : `Published ${succeeded} photographs to public portfolio`,
          'success'
        );
        await onRefresh();
      }
    },
    [clientName, location, newCategoryInput, onRefresh, registerCategories, selectedCategories, showToast, uploadPriority]
  );

  // Full-window drag-and-drop support while viewing the Portfolio Showcase section
  useEffect(() => {
    const resetDragState = () => {
      dragCounterRef.current = 0;
      setWindowDragActive(false);
      setDragOverZone(false);
    };

    const handleWindowDragEnter = (e: DragEvent) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      setWindowDragActive(true);
    };

    const handleWindowDragOver = (e: DragEvent) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };

    const handleWindowDragLeave = (e: DragEvent) => {
      if (dragCounterRef.current <= 0) return;
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0 || (e.clientX === 0 && e.clientY === 0)) {
        dragCounterRef.current = 0;
        setWindowDragActive(false);
      }
    };

    const handleWindowDrop = (e: DragEvent) => {
      if (!hasDraggedFiles(e)) return;
      e.preventDefault();
      resetDragState();
      if (e.dataTransfer?.files?.length) {
        void processPortfolioFiles(e.dataTransfer.files);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') resetDragState();
    };

    window.addEventListener('dragenter', handleWindowDragEnter);
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragleave', handleWindowDragLeave);
    window.addEventListener('drop', handleWindowDrop);
    window.addEventListener('blur', resetDragState);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('dragenter', handleWindowDragEnter);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragleave', handleWindowDragLeave);
      window.removeEventListener('drop', handleWindowDrop);
      window.removeEventListener('blur', resetDragState);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [processPortfolioFiles]);

  const startEditing = (item: PortfolioItem) => {
    setEditingId(item.id);
    setEditClient(item.clientName || '');
    setEditLocation(item.location || '');
    setEditCategories(parseCategories(item.category));
    setEditCategoryInput('');
  };

  const handleSaveEdit = async (id: string) => {
    setSavingEdit(true);
    try {
      const pendingTyped = registerCategories(editCategoryInput);
      const finalCategories = mergeUniqueCategories(editCategories, pendingTyped);
      await updatePortfolioItem(id, {
        clientName: editClient.trim(),
        location: editLocation.trim(),
        category: formatCategories(finalCategories),
      });
      setEditingId(null);
      setEditCategoryInput('');
      showToast('Portfolio photo updated', 'success');
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update photo', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSetPriority = async (item: PortfolioItem, targetStars: number) => {
    const current = pendingPriorities[item.id] ?? item.priority ?? 0;
    const nextPriority = current === targetStars ? 0 : targetStars;

    setPendingPriorities((prev) => ({ ...prev, [item.id]: nextPriority }));
    setSavingPriorityIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      await updatePortfolioItem(item.id, { priority: nextPriority });
      showToast(
        nextPriority === 0
          ? 'Reset photo weight to Standard'
          : `Set photo preference weight to ${nextPriority}/5 (${getPriorityLabel(nextPriority)})`,
        'success'
      );
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update preference weight', 'error');
    } finally {
      setPendingPriorities((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setSavingPriorityIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deletePortfolioItem(id);
      showToast('Removed from public portfolio', 'success');
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not remove item', 'error');
    }
  };

  const orderedItems = useMemo(() => {
    return [...items].sort((a, b) => {
      const pa = pendingPriorities[a.id] ?? a.priority ?? 0;
      const pb = pendingPriorities[b.id] ?? b.priority ?? 0;
      if (pb !== pa) return pb - pa;
      if (Boolean(b.featured) !== Boolean(a.featured)) return b.featured ? 1 : -1;
      return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    });
  }, [items, pendingPriorities]);

  const filteredOrderedItems = useMemo(() => {
    const q = portfolioSearch.trim().toLowerCase();
    return orderedItems.filter((item) => {
      if (portfolioCategoryFilter !== 'All') {
        const cats = parseCategories(item.category);
        if (!cats.some((c) => c.toLowerCase() === portfolioCategoryFilter.toLowerCase())) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.clientName.toLowerCase().includes(q) ||
        item.location.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [orderedItems, portfolioCategoryFilter, portfolioSearch]);

  const pendingPreviewCategories = mergeUniqueCategories(selectedCategories, parseCategories(newCategoryInput));
  const activeTags = [
    clientName.trim(),
    location.trim(),
    ...pendingPreviewCategories,
    uploadPriority > 0 ? `★ ${uploadPriority}/5 Weight` : '',
  ].filter(Boolean);

  return (
    <div className="space-y-8">
      {/* Full-Viewport Drag-and-Drop Overlay */}
      {windowDragActive && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#FAF8F5]/85 p-6 backdrop-blur-xs dark:bg-[#0B0B0C]/85"
        >
          <div className="flex w-full max-w-lg flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#181715] bg-[#FAF8F5] px-8 py-14 text-center shadow-2xl dark:border-[#F5F3EE] dark:bg-[#141416]">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#DCD5CA] bg-[#F3EFE9] dark:border-[#2C2C32] dark:bg-[#1E1E22]">
              <Upload className="h-5 w-5 text-[#181715] dark:text-[#F5F3EE]" />
            </div>
            <p className="mt-4 font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
              Drop photographs to publish
            </p>
            <p className="mt-1.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
              {activeTags.length > 0
                ? `Will tag dropped photos with: ${activeTags.join(' · ')}`
                : 'Release to add one or multiple photos to your public portfolio'}
            </p>
          </div>
        </div>
      )}

      {/* Add New Curated Work Panel */}
      <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-6 dark:border-[#26262A] dark:bg-[#111113]">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div>
            <h2 className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
              Add to Public Portfolio
            </h2>
            <p className="mt-1 text-xs text-[#6E685F] dark:text-[#9A958C]">
              Optional details below are applied to the photos you drop or select. Only client name and location appear
              underneath each photo on the portfolio; category powers the top filter bar.
            </p>
          </div>

          <button
            type="button"
            disabled={syncingNas || uploading}
            onClick={async () => {
              setSyncingNas(true);
              try {
                const res = await syncPortfolioFromNas();
                const relinked = res.relinked ?? 0;
                const sizeUpdates = res.updatedSizes ?? 0;
                if (res.imported > 0 || relinked > 0) {
                  const parts: string[] = [];
                  if (relinked > 0) parts.push(`relinked ${relinked}`);
                  if (res.imported > 0) parts.push(`imported ${res.imported}`);
                  if (sizeUpdates > 0) parts.push(`updated ${sizeUpdates} sizes`);
                  showToast(`NAS sync complete: ${parts.join(', ')}`, 'success');
                  await onRefresh();
                } else if (sizeUpdates > 0) {
                  showToast(
                    `Synced file sizes for ${sizeUpdates} existing NAS portfolio ${sizeUpdates === 1 ? 'photo' : 'photos'}`,
                    'success'
                  );
                  await onRefresh();
                } else if (res.totalFound > 0) {
                  showToast(`All ${res.totalFound} NAS portfolio photos are already synced`, 'default');
                } else {
                  showToast('No portfolio images found in the NAS portfolio folder', 'default');
                }
              } catch (err) {
                showToast(err instanceof Error ? err.message : 'Unable to import from NAS', 'error');
              } finally {
                setSyncingNas(false);
              }
            }}
            className="inline-flex h-9 shrink-0 items-center gap-2 self-start rounded-lg border border-[#DCD5CA] px-3.5 text-xs font-medium text-[#181715] whitespace-nowrap transition-colors hover:bg-[#EFEAE2] disabled:opacity-45 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
          >
            {syncingNas ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudDownload className="h-3.5 w-3.5" />}
            <span>{syncingNas ? 'Importing from NAS…' : 'Import from NAS'}</span>
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
              Client Name <span className="font-normal text-[#6E685F] dark:text-[#9A958C]">(Optional)</span>
            </label>
            <input
              type="text"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="e.g. Atelier Solis"
              className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
              Location <span className="font-normal text-[#6E685F] dark:text-[#9A958C]">(Optional)</span>
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. Milan, Italy"
              className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
            />
          </div>
        </div>

        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
              Filter Categories{' '}
              <span className="font-normal text-[#6E685F] dark:text-[#9A958C]">
                (Optional · select multiple or add new)
              </span>
            </label>
            {selectedCategories.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedCategories([])}
                className="text-[11px] text-[#6E685F] underline hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
              >
                Clear selected
              </button>
            )}
          </div>
          <CategoryMultiSelect
            availableCategories={availableCategories}
            selectedCategories={selectedCategories}
            pendingInput={newCategoryInput}
            onPendingInputChange={setNewCategoryInput}
            onToggleCategory={toggleUploadCategory}
            onAddCategories={addUploadCategories}
          />
        </div>

        {/* Preference Weight Selector for Incoming Photos */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E6E0D6] bg-[#F3EFE9]/45 px-3.5 py-2.5 dark:border-[#26262A] dark:bg-[#161619]">
          <div>
            <span className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
              Preference Weight
            </span>
            <p className="text-[11px] text-[#6E685F] dark:text-[#9A958C]">
              Higher-weighted photos float to the top of your portfolio automatically
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-0.5" role="group" aria-label="Default preference weight">
              {[1, 2, 3, 4, 5].map((star) => {
                const active = star <= uploadPriority;
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setUploadPriority((prev) => (prev === star ? 0 : star))}
                    aria-label={`Set preference weight to ${star} of 5`}
                    aria-pressed={active}
                    className={`rounded p-1 transition-colors ${
                      active
                        ? 'text-amber-500 dark:text-amber-400'
                        : 'text-[#C8C0B4] hover:text-[#6E685F] dark:text-[#3A3A42] dark:hover:text-[#9A958C]'
                    }`}
                  >
                    <Star className={`h-4 w-4 ${active ? 'fill-current' : ''}`} />
                  </button>
                );
              })}
            </div>
            <span className="min-w-[64px] text-right text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
              {getPriorityLabel(uploadPriority)}
            </span>
          </div>
        </div>

        {/* Drag-and-Drop Upload Zone */}
        <div
          role="button"
          tabIndex={0}
          aria-disabled={uploading}
          onDragEnter={(e) => {
            if (!hasDraggedFiles(e)) return;
            e.preventDefault();
            setDragOverZone(true);
          }}
          onDragOver={(e) => {
            if (!hasDraggedFiles(e)) return;
            e.preventDefault();
            setDragOverZone(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragOverZone(false);
            }
          }}
          onDrop={(e) => {
            if (!hasDraggedFiles(e)) return;
            e.preventDefault();
            e.stopPropagation();
            dragCounterRef.current = 0;
            setWindowDragActive(false);
            setDragOverZone(false);
            if (e.dataTransfer.files?.length) {
              void processPortfolioFiles(e.dataTransfer.files);
            }
          }}
          onClick={() => {
            if (!uploading) fileRef.current?.click();
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
              e.preventDefault();
              fileRef.current?.click();
            }
          }}
          className={`mt-5 flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-6 py-10 text-center transition-colors ${
            uploading
              ? 'pointer-events-none border-[#DCD5CA] opacity-60 dark:border-[#26262A]'
              : dragOverZone
                ? 'border-[#181715] bg-[#F3EFE9] dark:border-[#F5F3EE] dark:bg-[#1C1C20]'
                : 'border-[#CFC7BA] hover:border-[#181715]/60 dark:border-[#2E2E35] dark:hover:border-[#F5F3EE]/50'
          }`}
        >
          {uploading ? (
            <Loader2 className="h-6 w-6 animate-spin text-[#6E685F] dark:text-[#9A958C]" />
          ) : (
            <Upload className="h-6 w-6 text-[#6E685F] dark:text-[#9A958C]" />
          )}
          <p className="mt-3 text-sm font-medium text-[#181715] dark:text-[#F5F3EE]">
            {uploading
              ? 'Optimizing & publishing to portfolio…'
              : 'Drag and drop photographs here, or click to select'}
          </p>
          <p className="mt-1 text-xs text-[#6E685F] dark:text-[#9A958C]">
            Supports JPG, PNG, WebP · Drop one or multiple photos anywhere on this page to publish immediately
          </p>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            disabled={uploading}
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void processPortfolioFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
        </div>

        {/* Real-Time Optimization & Upload Progress List */}
        {uploadQueue.length > 0 && (
          <div className="mt-4 space-y-2 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
            <div className="flex items-center justify-between text-xs text-[#6E685F] dark:text-[#9A958C]">
              <span>{uploading ? 'Publishing photographs…' : 'Upload batch finished'}</span>
              {!uploading && (
                <button
                  type="button"
                  onClick={() => setUploadQueue([])}
                  className="underline hover:text-[#181715] dark:hover:text-[#F5F3EE]"
                >
                  Clear log
                </button>
              )}
            </div>
            {uploadQueue.map((item) => (
              <div key={item.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="truncate font-mono text-[#181715] dark:text-[#F5F3EE]">{item.filename}</span>
                  <span className="ml-3 shrink-0 font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                    {item.stage === 'optimizing'
                      ? 'Optimizing…'
                      : item.stage === 'uploading'
                        ? `Uploading ${item.progress}%`
                        : item.stage === 'done'
                          ? 'Published'
                          : item.stage === 'error'
                            ? item.error || 'Error'
                            : 'Queued'}
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-[#E6E0D6] dark:bg-[#26262A]">
                  <div
                    className={`h-full transition-all duration-150 ${
                      item.stage === 'error'
                        ? 'bg-[#9F4A54]'
                        : item.stage === 'done'
                          ? 'bg-[#15803D] dark:bg-[#34D399]'
                          : 'bg-[#181715] dark:bg-[#F5F3EE]'
                    }`}
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Current Portfolio Grid with Bulk-Select Edit Bar, Inline Editor & Preference Weight Controls */}
      <div className="space-y-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <h3 className="text-sm font-medium text-[#181715] dark:text-[#F5F3EE]">
              Published Portfolio ({filteredOrderedItems.length}
              {filteredOrderedItems.length !== orderedItems.length ? ` of ${orderedItems.length}` : ''})
            </h3>
            <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">
              Ordered by preference weight — click checkboxes (or Shift-click) to bulk-tag captions, locations, and categories
            </p>
          </div>

          {orderedItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const visibleIds = filteredOrderedItems.map((i) => i.id);
                  const allVisibleSelected =
                    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
                  if (allVisibleSelected) {
                    setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
                  } else {
                    setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs font-medium text-[#181715] whitespace-nowrap transition-colors hover:bg-[#EFEAE2] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
              >
                {filteredOrderedItems.length > 0 &&
                filteredOrderedItems.every((i) => selectedIds.includes(i.id)) ? (
                  <CheckSquare className="h-3.5 w-3.5" />
                ) : (
                  <Square className="h-3.5 w-3.5" />
                )}
                <span>
                  {filteredOrderedItems.length > 0 &&
                  filteredOrderedItems.every((i) => selectedIds.includes(i.id))
                    ? 'Deselect Visible'
                    : 'Select All Visible'}
                </span>
              </button>

              {availableCategories.length > 0 && (
                <select
                  aria-label="Filter portfolio by category"
                  value={portfolioCategoryFilter}
                  onChange={(e) => setPortfolioCategoryFilter(e.target.value)}
                  className="h-9 rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#141416] dark:text-[#F5F3EE]"
                >
                  <option value="All">All Categories</option>
                  {availableCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              )}

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6E685F] dark:text-[#9A958C]" />
                <input
                  type="text"
                  value={portfolioSearch}
                  onChange={(e) => setPortfolioSearch(e.target.value)}
                  placeholder="Search client or location…"
                  aria-label="Search portfolio photos"
                  className="h-9 w-48 rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] pr-7 pl-8 text-xs text-[#181715] placeholder:text-[#6E685F]/75 focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#141416] dark:text-[#F5F3EE] dark:placeholder:text-[#9A958C]/70"
                />
                {portfolioSearch && (
                  <button
                    type="button"
                    onClick={() => setPortfolioSearch('')}
                    aria-label="Clear portfolio search"
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Bulk-Select Edit Bar */}
        {selectedIds.length > 0 && (
          <div className="sticky top-18 z-30 border border-[#181715] bg-[#FAF8F5] p-5 shadow-lg dark:border-[#F5F3EE] dark:bg-[#141416]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E0D6] pb-3.5 dark:border-[#26262A]">
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-xs font-semibold tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                  {selectedIds.length} {selectedIds.length === 1 ? 'photo' : 'photos'} selected
                </span>
                <span aria-hidden="true" className="text-[#DCD5CA] dark:text-[#2C2C32]">
                  ·
                </span>
                <span className="text-xs text-[#6E685F] dark:text-[#9A958C]">
                  Leave any field blank to keep each photo&apos;s existing value
                </span>
              </div>

              <button
                type="button"
                disabled={savingBulk}
                onClick={() => {
                  setSelectedIds([]);
                  setLastClickedId(null);
                  setBulkClient('');
                  setBulkLocation('');
                  setBulkCategories([]);
                  setBulkCategoryInput('');
                  setBulkPriority(null);
                }}
                className="inline-flex h-8 items-center gap-1 rounded-md border border-[#DCD5CA] px-2.5 text-xs text-[#6E685F] hover:text-[#181715] disabled:opacity-45 dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
              >
                <X className="h-3.5 w-3.5" />
                <span>Clear Selection</span>
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                  Client / Caption
                </label>
                <input
                  type="text"
                  disabled={savingBulk}
                  value={bulkClient}
                  onChange={(e) => setBulkClient(e.target.value)}
                  placeholder="Keep existing (or type to overwrite)"
                  className="mt-1.5 h-9 w-full rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">Location</label>
                <input
                  type="text"
                  disabled={savingBulk}
                  value={bulkLocation}
                  onChange={(e) => setBulkLocation(e.target.value)}
                  placeholder="Keep existing (e.g. Rotterdam, Netherlands)"
                  className="mt-1.5 h-9 w-full rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                  Preference Weight
                </label>
                <div className="mt-1.5 flex h-9 items-center justify-between rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 dark:border-[#26262A] dark:bg-[#0B0B0C]">
                  <div className="flex items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((star) => {
                      const active = bulkPriority !== null && star <= bulkPriority;
                      return (
                        <button
                          key={star}
                          type="button"
                          disabled={savingBulk}
                          onClick={() => setBulkPriority(bulkPriority === star ? 0 : star)}
                          aria-label={`Set bulk weight to ${star} stars`}
                          className={`rounded p-0.5 ${
                            active
                              ? 'text-amber-500 dark:text-amber-400'
                              : 'text-[#6E685F]/45 hover:text-amber-500/80 dark:text-[#9A958C]/45'
                          }`}
                        >
                          <Star className={`h-3.5 w-3.5 ${active ? 'fill-current' : ''}`} />
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                      {bulkPriority === null ? 'Keep' : getPriorityLabel(bulkPriority)}
                    </span>
                    {bulkPriority !== null && (
                      <button
                        type="button"
                        onClick={() => setBulkPriority(null)}
                        className="text-[10px] underline text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">Categories</span>
                <div className="flex items-center gap-1 rounded-md bg-[#F3EFE9] p-0.5 text-[11px] dark:bg-[#1C1C20]">
                  <button
                    type="button"
                    onClick={() => setBulkCategoryMode('add')}
                    className={`rounded px-2 py-0.5 font-medium transition-colors ${
                      bulkCategoryMode === 'add'
                        ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#2A2A30] dark:text-[#F5F3EE]'
                        : 'text-[#6E685F] dark:text-[#9A958C]'
                    }`}
                  >
                    Add to existing
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkCategoryMode('replace')}
                    className={`rounded px-2 py-0.5 font-medium transition-colors ${
                      bulkCategoryMode === 'replace'
                        ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#2A2A30] dark:text-[#F5F3EE]'
                        : 'text-[#6E685F] dark:text-[#9A958C]'
                    }`}
                  >
                    Replace categories
                  </button>
                </div>
              </div>
              <CategoryMultiSelect
                availableCategories={availableCategories}
                selectedCategories={bulkCategories}
                pendingInput={bulkCategoryInput}
                onPendingInputChange={setBulkCategoryInput}
                onToggleCategory={toggleBulkCategory}
                onAddCategories={addBulkCategories}
                compact
              />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#E6E0D6] pt-3.5 dark:border-[#26262A]">
              <button
                type="button"
                disabled={savingBulk}
                onClick={async () => {
                  const trimmedClient = bulkClient.trim();
                  const trimmedLocation = bulkLocation.trim();
                  const extraCats = bulkCategoryInput.trim() ? registerCategories(bulkCategoryInput) : [];
                  const targetCats = mergeUniqueCategories(bulkCategories, extraCats);

                  if (!trimmedClient && !trimmedLocation && targetCats.length === 0 && bulkPriority === null) {
                    showToast('Enter at least one field to update', 'error');
                    return;
                  }

                  setSavingBulk(true);
                  try {
                    const selectedItems = items.filter((i) => selectedIds.includes(i.id));
                    let updated = 0;
                    for (const target of selectedItems) {
                      const patch: Parameters<typeof updatePortfolioItem>[1] = {};
                      if (trimmedClient) patch.clientName = trimmedClient;
                      if (trimmedLocation) patch.location = trimmedLocation;
                      if (targetCats.length > 0) {
                        const nextCats =
                          bulkCategoryMode === 'replace'
                            ? targetCats
                            : mergeUniqueCategories(parseCategories(target.category), targetCats);
                        patch.category = formatCategories(nextCats);
                      }
                      if (bulkPriority !== null) {
                        patch.priority = bulkPriority;
                        patch.featured = bulkPriority >= 5;
                      }
                      await updatePortfolioItem(target.id, patch);
                      updated++;
                    }
                    setBulkClient('');
                    setBulkLocation('');
                    setBulkCategories([]);
                    setBulkCategoryInput('');
                    setBulkPriority(null);
                    setSelectedIds([]);
                    setLastClickedId(null);
                    showToast(`Updated ${updated} ${updated === 1 ? 'photo' : 'photos'}`, 'success');
                    await onRefresh();
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Bulk update failed', 'error');
                  } finally {
                    setSavingBulk(false);
                  }
                }}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
              >
                {savingBulk ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>
                  {savingBulk
                    ? 'Applying changes…'
                    : `Apply to ${selectedIds.length} ${selectedIds.length === 1 ? 'Photo' : 'Photos'}`}
                </span>
              </button>
            </div>
          </div>
        )}

        {filteredOrderedItems.length === 0 && orderedItems.length > 0 ? (
          <div className="border border-[#E6E0D6] py-12 text-center text-xs text-[#6E685F] dark:border-[#26262A] dark:text-[#9A958C]">
            No portfolio photographs match your current filter.{' '}
            <button
              type="button"
              onClick={() => {
                setPortfolioSearch('');
                setPortfolioCategoryFilter('All');
              }}
              className="font-medium text-[#181715] underline underline-offset-4 dark:text-[#F5F3EE]"
            >
              Reset filters
            </button>
          </div>
        ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredOrderedItems.map((item) => {
            const isEditing = editingId === item.id;
            const isSelected = selectedIds.includes(item.id);
            const currentPriority = pendingPriorities[item.id] ?? item.priority ?? 0;
            const isSavingPriority = Boolean(savingPriorityIds[item.id]);

            const toggleSelect = (e: React.MouseEvent) => {
              e.stopPropagation();
              if (e.shiftKey && lastClickedId) {
                const idxA = filteredOrderedItems.findIndex((x) => x.id === lastClickedId);
                const idxB = filteredOrderedItems.findIndex((x) => x.id === item.id);
                if (idxA !== -1 && idxB !== -1) {
                  const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
                  const rangeIds = filteredOrderedItems.slice(start, end + 1).map((x) => x.id);
                  setSelectedIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
                  setLastClickedId(item.id);
                  return;
                }
              }
              setSelectedIds((prev) =>
                prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id]
              );
              setLastClickedId(item.id);
            };

            return (
              <article
                key={item.id}
                className={`flex flex-col border bg-[#FAF8F5] transition-shadow dark:bg-[#111113] ${
                  isSelected
                    ? 'border-[#181715] ring-2 ring-[#181715]/25 dark:border-[#F5F3EE] dark:ring-[#F5F3EE]/25'
                    : 'border-[#E6E0D6] dark:border-[#26262A]'
                }`}
              >
                <div
                  onClick={selectedIds.length > 0 ? toggleSelect : undefined}
                  className={`relative aspect-[4/3] w-full overflow-hidden ${
                    selectedIds.length > 0 ? 'cursor-pointer' : ''
                  }`}
                >
                  <EditorialImage
                    src={item.imageUrl}
                    alt={item.clientName || item.location || 'Portfolio photograph'}
                    className="h-full w-full"
                  />
                  {currentPriority > 0 && (
                    <div className="pointer-events-none absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded bg-[#181715]/80 px-2 py-0.5 text-[11px] font-medium text-[#FAF8F5] backdrop-blur-xs">
                      <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                      <span>{currentPriority}</span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={toggleSelect}
                    aria-label={isSelected ? 'Deselect photo for bulk edit' : 'Select photo for bulk edit'}
                    aria-pressed={isSelected}
                    title="Select for bulk edit (Shift-click for range)"
                    className={`absolute top-2.5 right-2.5 inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                      isSelected
                        ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                        : 'border-white/50 bg-black/50 text-white hover:bg-black/75'
                    }`}
                  >
                    {isSelected ? <Check className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <div className="flex flex-1 flex-col justify-between p-4">
                  {isEditing ? (
                    <div className="space-y-2.5">
                      <input
                        type="text"
                        value={editClient}
                        onChange={(e) => setEditClient(e.target.value)}
                        placeholder="Client name (optional)"
                        className="h-9 w-full rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                      />
                      <input
                        type="text"
                        value={editLocation}
                        onChange={(e) => setEditLocation(e.target.value)}
                        placeholder="Location (optional)"
                        className="h-9 w-full rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-xs text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                      />
                      <div className="pt-0.5">
                        <p className="mb-1.5 text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">Categories</p>
                        <CategoryMultiSelect
                          availableCategories={availableCategories}
                          selectedCategories={editCategories}
                          pendingInput={editCategoryInput}
                          onPendingInputChange={setEditCategoryInput}
                          onToggleCategory={toggleEditCategory}
                          onAddCategories={addEditCategories}
                          compact
                        />
                      </div>
                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex h-8 items-center gap-1 rounded-md border border-[#DCD5CA] px-2.5 text-xs text-[#6E685F] dark:border-[#2C2C32] dark:text-[#9A958C]"
                        >
                          <X className="h-3 w-3" />
                          <span>Cancel</span>
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => handleSaveEdit(item.id)}
                          className="inline-flex h-8 items-center gap-1 rounded-md bg-[#181715] px-3 text-xs font-medium text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
                        >
                          <Check className="h-3 w-3" />
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 text-xs">
                        {item.clientName || item.location ? (
                          <>
                            {item.clientName && (
                              <p className="truncate font-medium text-[#181715] dark:text-[#F5F3EE]">
                                {item.clientName}
                              </p>
                            )}
                            {item.location && (
                              <p className="truncate text-[#6E685F] dark:text-[#9A958C]">{item.location}</p>
                            )}
                          </>
                        ) : (
                          <p className="italic text-[#6E685F]/75 dark:text-[#9A958C]/75">No caption</p>
                        )}
                        {parseCategories(item.category).length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {parseCategories(item.category).map((cat) => (
                              <span
                                key={cat}
                                className="inline-block rounded border border-[#E6E0D6] bg-[#F3EFE9]/70 px-1.5 py-0.5 text-[10px] font-medium text-[#6E685F] dark:border-[#26262A] dark:bg-[#1A1A1E] dark:text-[#9A958C]"
                              >
                                {cat}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => startEditing(item)}
                        aria-label="Edit photo details"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#6E685F] transition-colors hover:bg-[#EFEAE2] hover:text-[#181715] dark:text-[#9A958C] dark:hover:bg-[#1E1E22] dark:hover:text-[#F5F3EE]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#E6E0D6] pt-3 dark:border-[#26262A]">
                    <div className="flex items-center gap-1.5">
                      <div
                        className="flex items-center gap-0.5"
                        role="group"
                        aria-label="Photo preference weight"
                      >
                        {[1, 2, 3, 4, 5].map((star) => {
                          const active = star <= currentPriority;
                          return (
                            <button
                              key={star}
                              type="button"
                              disabled={isSavingPriority}
                              onClick={() => void handleSetPriority(item, star)}
                              title={
                                currentPriority === star
                                  ? 'Click again to reset to Standard'
                                  : `Set preference weight to ${star}/5 (${getPriorityLabel(star)})`
                              }
                              aria-label={`Set preference weight to ${star} of 5`}
                              aria-pressed={active}
                              className={`rounded p-0.5 transition-colors disabled:opacity-50 ${
                                active
                                  ? 'text-amber-500 dark:text-amber-400'
                                  : 'text-[#C8C0B4] hover:text-[#6E685F] dark:text-[#3A3A42] dark:hover:text-[#9A958C]'
                              }`}
                            >
                              <Star className={`h-3.5 w-3.5 ${active ? 'fill-current' : ''}`} />
                            </button>
                          );
                        })}
                      </div>
                      <span className="text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                        {getPriorityLabel(currentPriority)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      className="inline-flex shrink-0 items-center gap-1 text-xs text-[#9F4A54] hover:underline dark:text-[#E18993]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        )}
      </div>
    </div>
  );
}
