import React, { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Plus, RefreshCw, Upload, X } from 'lucide-react';
import {
  formatBytes,
  generateClientHexId,
  registerGalleryPhoto,
  sanitizeClientFilename,
  uploadFileToNasProxy,
} from '../../lib/api';
import { generateWatermarkedPreview } from '../../lib/watermark';
import type { WatermarkPreset } from '../../types';

export interface StagedPhotoItem {
  id: string;
  file: File;
  previewUrl: string;
  stage: 'ready' | 'watermarking' | 'uploading' | 'done' | 'error';
  progress: number;
  error?: string;
}

export function createStagedPhotoItems(fileList: FileList | File[]): StagedPhotoItem[] {
  const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
  return files.map((file, idx) => ({
    id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
    file,
    previewUrl: URL.createObjectURL(file),
    stage: 'ready',
    progress: 0,
  }));
}

export function revokeStagedPhotoUrls(items: StagedPhotoItem[]): void {
  for (const item of items) {
    try {
      URL.revokeObjectURL(item.previewUrl);
    } catch {
      // ignore
    }
  }
}

/**
 * Processes batch uploads strictly 1 photo at a time (watermarked preview first,
 * then full-res original) through the server-side NAS upload proxy so the Cloudflare
 * Worker never hits memory limits on large camera files.
 */
export async function runGalleryBatchUpload(options: {
  galleryId: string;
  gallerySlug: string;
  items: StagedPhotoItem[];
  watermarkPreset: WatermarkPreset;
  onUpdateItem: (id: string, patch: Partial<StagedPhotoItem>) => void;
}): Promise<{ succeeded: number; failed: number }> {
  const { galleryId, gallerySlug, items, watermarkPreset, onUpdateItem } = options;
  const targets = items.filter((item) => item.stage === 'ready' || item.stage === 'error');
  let succeeded = 0;
  let failed = 0;

  for (const item of targets) {
    try {
      onUpdateItem(item.id, { stage: 'watermarking', progress: 15, error: undefined });
      const preview = await generateWatermarkedPreview(item.file, watermarkPreset);

      const photoId = generateClientHexId(10);
      const safeOrigName = sanitizeClientFilename(item.file.name);

      onUpdateItem(item.id, { stage: 'uploading', progress: 30 });
      const previewRes = await uploadFileToNasProxy(
        preview.blob,
        `${gallerySlug}/previews`,
        `${photoId}.webp`,
        (pct) => {
          onUpdateItem(item.id, { progress: 30 + Math.round(pct * 0.25) });
        }
      );

      const originalRes = await uploadFileToNasProxy(
        item.file,
        `${gallerySlug}/originals`,
        `${photoId}-${safeOrigName}`,
        (pct) => {
          onUpdateItem(item.id, { progress: 55 + Math.round(pct * 0.4) });
        }
      );

      const resolvedOriginalBytes = originalRes.sizeBytes || item.file.size;
      const resolvedPreviewBytes = previewRes.sizeBytes || preview.blob.size;

      await registerGalleryPhoto(galleryId, {
        photoId,
        originalFilename: item.file.name,
        previewKey: previewRes.key,
        originalKey: originalRes.key,
        width: preview.originalWidth,
        height: preview.originalHeight,
        originalSizeBytes: resolvedOriginalBytes,
        previewSizeBytes: resolvedPreviewBytes,
        originalBytes: resolvedOriginalBytes,
        previewBytes: resolvedPreviewBytes,
      });

      onUpdateItem(item.id, { stage: 'done', progress: 100 });
      succeeded++;
    } catch (err) {
      failed++;
      onUpdateItem(item.id, {
        stage: 'error',
        progress: 0,
        error: err instanceof Error ? err.message : 'Upload failed',
      });
    }
  }

  return { succeeded, failed };
}

interface BatchPhotoQueueProps {
  items: StagedPhotoItem[];
  uploading: boolean;
  compact?: boolean;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveItem: (id: string) => void;
  onClearAll: () => void;
  onStartUpload?: () => void;
  onRetryFailed?: () => void;
}

export function BatchPhotoQueue({
  items,
  uploading,
  compact = false,
  onAddFiles,
  onRemoveItem,
  onClearAll,
  onStartUpload,
  onRetryFailed,
}: BatchPhotoQueueProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const readyCount = items.filter((i) => i.stage === 'ready').length;
  const failedCount = items.filter((i) => i.stage === 'error').length;
  const doneCount = items.filter((i) => i.stage === 'done').length;
  const totalBytes = items.reduce((acc, i) => acc + i.file.size, 0);

  const handleDragOver = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    if (!uploading) setDragOver(true);
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    setDragOver(false);
    if (!uploading && e.dataTransfer.files?.length) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  return (
    <div className="space-y-4">
      {/* Hidden Multi-File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        disabled={uploading}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onAddFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Dropzone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => {
          if (!uploading) fileInputRef.current?.click();
        }}
        className={`flex flex-col items-center justify-center rounded-lg border border-dashed text-center transition-colors ${
          compact ? 'px-4 py-6' : 'px-6 py-9'
        } ${
          uploading
            ? 'cursor-not-allowed border-[#E6E0D6] opacity-60 dark:border-[#26262A]'
            : dragOver
              ? 'cursor-pointer border-[#181715] bg-[#F3EFE9] dark:border-[#F5F3EE] dark:bg-[#1C1C20]'
              : 'cursor-pointer border-[#CFC7BA] hover:border-[#181715]/60 dark:border-[#2E2E35] dark:hover:border-[#F5F3EE]/50'
        }`}
      >
        <Upload className={`${compact ? 'h-5 w-5' : 'h-6 w-6'} text-[#6E685F] dark:text-[#9A958C]`} />
        <p className={`mt-2.5 font-medium text-[#181715] dark:text-[#F5F3EE] ${compact ? 'text-xs' : 'text-sm'}`}>
          {items.length > 0
            ? 'Drop more photos here, or click to add to this batch'
            : 'Drag and drop multiple photos here, or click to select'}
        </p>
        <p className="mt-1 text-[11px] text-[#6E685F] dark:text-[#9A958C]">
          Select as many JPG, PNG, or WebP files as you like · Watermarked proofs &amp; clean originals generated
          automatically
        </p>
      </div>

      {/* Staged Thumbnail Preview Queue */}
      {items.length > 0 && (
        <div className="space-y-3 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#6E685F] dark:text-[#9A958C]">
              <span className="font-medium text-[#181715] dark:text-[#F5F3EE]">
                {items.length} {items.length === 1 ? 'photo' : 'photos'} queued
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatBytes(totalBytes)}</span>
              {doneCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-[#15803D] dark:text-[#34D399]">
                    {doneCount} uploaded
                  </span>
                </>
              )}
              {failedCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-[#9F4A54] dark:text-[#E18993]">
                    {failedCount} failed
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!uploading && (
                <>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#DCD5CA] px-2.5 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add More</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClearAll}
                    className="h-8 rounded-md px-2.5 text-xs text-[#6E685F] transition-colors hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                  >
                    Clear
                  </button>
                </>
              )}

              {failedCount > 0 && onRetryFailed && !uploading && (
                <button
                  type="button"
                  onClick={onRetryFailed}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#9F4A54] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#843841]"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Retry Failed ({failedCount})</span>
                </button>
              )}

              {readyCount > 0 && onStartUpload && (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={onStartUpload}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#181715] px-3.5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                >
                  {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  <span>
                    {uploading
                      ? 'Uploading…'
                      : `Upload ${readyCount} ${readyCount === 1 ? 'Photo' : 'Photos'}`}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div
            className={`grid gap-3 ${
              compact
                ? 'max-h-56 grid-cols-3 overflow-y-auto pr-1 sm:grid-cols-4'
                : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5'
            }`}
          >
            {items.map((item) => {
              const isWorking = item.stage === 'watermarking' || item.stage === 'uploading';
              return (
                <div
                  key={item.id}
                  className="group relative flex flex-col overflow-hidden border border-[#E6E0D6] bg-[#FAF8F5] dark:border-[#26262A] dark:bg-[#141416]"
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#ECE6DC] dark:bg-[#1A1A1E]">
                    <img
                      src={item.previewUrl}
                      alt={item.file.name}
                      className={`h-full w-full object-cover transition-opacity ${
                        isWorking ? 'opacity-65' : item.stage === 'error' ? 'opacity-50' : ''
                      }`}
                    />

                    {/* Status Overlay */}
                    {isWorking && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/45 px-2 text-center text-white">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span className="mt-1 font-mono text-[10px] tabular-nums">
                          {item.stage === 'watermarking' ? 'Watermarking…' : `${item.progress}%`}
                        </span>
                      </div>
                    )}

                    {item.stage === 'done' && (
                      <div className="absolute right-1.5 bottom-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#15803D] text-white">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </div>
                    )}

                    {item.stage === 'error' && (
                      <div
                        title={item.error || 'Upload failed'}
                        className="absolute inset-0 flex flex-col items-center justify-center bg-[#9F4A54]/75 px-2 text-center text-white"
                      >
                        <AlertCircle className="h-4 w-4" />
                        <span className="mt-1 line-clamp-2 text-[10px] leading-tight">
                          {item.error || 'Failed'}
                        </span>
                      </div>
                    )}

                    {/* Remove Button (available when idle / done / error) */}
                    {!uploading && (
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.id)}
                        aria-label={`Remove ${item.file.name}`}
                        className="absolute top-1.5 right-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white transition-colors hover:bg-[#9F4A54]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  {/* Progress Strip */}
                  <div className="h-1 w-full bg-[#E6E0D6] dark:bg-[#26262A]">
                    <div
                      className={`h-full transition-all duration-150 ${
                        item.stage === 'error'
                          ? 'bg-[#9F4A54]'
                          : item.stage === 'done'
                            ? 'bg-[#15803D] dark:bg-[#34D399]'
                            : 'bg-[#181715] dark:bg-[#F5F3EE]'
                      }`}
                      style={{ width: `${item.stage === 'ready' ? 0 : item.progress}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-1.5 px-2 py-1.5 text-[10px]">
                    <span className="truncate font-mono text-[#181715] dark:text-[#F5F3EE]" title={item.file.name}>
                      {item.file.name}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                      {formatBytes(item.file.size)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
