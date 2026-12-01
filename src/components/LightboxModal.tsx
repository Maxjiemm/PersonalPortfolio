import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Download, Heart, MessageSquare, ThumbsDown, X } from 'lucide-react';
import type { PhotoComment, ReactionType, WatermarkPreset } from '../types';
import { CommentPanelContent } from './CommentDrawer';
import { EditorialImage } from './WatermarkFrame';

export interface LightboxPhoto {
  id: string;
  src: string;
  title: string;
  subtitle?: string;
  likesCount?: number;
  dislikesCount?: number;
  userReaction?: ReactionType;
  comments?: PhotoComment[];
  isSeeded?: boolean;
}

interface LightboxModalProps {
  photos: LightboxPhoto[];
  currentIndex: number | null;
  mode: 'proofing' | 'delivery' | 'portfolio';
  allowDownload?: boolean;
  watermarkPreset?: WatermarkPreset;
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
  onReact?: (photoId: string, reaction: ReactionType) => void;
  onSubmitComment?: (photoId: string, authorName: string, body: string) => Promise<void>;
  onDownload?: (photo: LightboxPhoto) => void;
}

export function LightboxModal({
  photos,
  currentIndex,
  mode,
  allowDownload = true,
  watermarkPreset = 'lower-third',
  onClose,
  onNavigate,
  onReact,
  onSubmitComment,
  onDownload,
}: LightboxModalProps) {
  const [commentsOpen, setCommentsOpen] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const isOpen = currentIndex !== null && currentIndex >= 0 && currentIndex < photos.length;
  const current = isOpen ? photos[currentIndex] : null;

  // Reset comments drawer state whenever lightbox closes
  useEffect(() => {
    if (!isOpen) {
      setCommentsOpen(false);
    }
  }, [isOpen]);

  // Preload adjacent photos so keyboard/arrow browsing feels instant
  useEffect(() => {
    if (!isOpen || currentIndex === null || photos.length <= 1) return;
    const neighbors = [
      photos[(currentIndex + 1) % photos.length]?.src,
      photos[(currentIndex - 1 + photos.length) % photos.length]?.src,
    ];
    for (const src of neighbors) {
      if (src) {
        const preload = new Image();
        preload.src = src;
      }
    }
  }, [isOpen, currentIndex, photos]);

  useEffect(() => {
    if (!isOpen || currentIndex === null || !current) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape') {
        if (commentsOpen) {
          setCommentsOpen(false);
        } else {
          onClose();
        }
        return;
      }
      if (inInput) return;

      if (e.key === 'ArrowRight') {
        onNavigate((currentIndex + 1) % photos.length);
      } else if (e.key === 'ArrowLeft') {
        onNavigate((currentIndex - 1 + photos.length) % photos.length);
      } else if (mode === 'proofing' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'l' && onReact) {
          onReact(current.id, current.userReaction === 'like' ? null : 'like');
        } else if (lower === 'd' && onReact) {
          onReact(current.id, current.userReaction === 'dislike' ? null : 'dislike');
        } else if (lower === 'c') {
          setCommentsOpen((v) => !v);
        }
      }
    };

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, currentIndex, current, mode, photos.length, commentsOpen, onClose, onNavigate, onReact]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || currentIndex === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) > 54) {
      if (delta < 0) onNavigate((currentIndex + 1) % photos.length);
      else onNavigate((currentIndex - 1 + photos.length) % photos.length);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && current && currentIndex !== null && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={current.title}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0B0C]/92 backdrop-blur-xl"
        >
          {/* Top Bar inside Lightbox */}
          <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between px-5 py-4 sm:px-8">
            <div className="pointer-events-auto flex items-center gap-3 text-xs text-white/80">
              <span className="font-mono tabular-nums">
                {currentIndex + 1} / {photos.length}
              </span>
              <span aria-hidden="true" className="opacity-40">
                ·
              </span>
              <span className="max-w-[220px] truncate sm:max-w-md">{current.title}</span>
              {current.subtitle && (
                <>
                  <span aria-hidden="true" className="hidden opacity-40 sm:inline">
                    ·
                  </span>
                  <span className="hidden text-white/60 sm:inline">{current.subtitle}</span>
                </>
              )}
            </div>

            <div className="pointer-events-auto flex items-center gap-3">
              {mode === 'proofing' && (
                <span className="hidden text-[11px] text-white/50 md:inline">
                  ← → navigate · L like · D dislike · C notes
                </span>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close lightbox"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white backdrop-blur-md transition-colors hover:bg-white/15"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Prev / Next Navigation Buttons */}
          {photos.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => onNavigate((currentIndex - 1 + photos.length) % photos.length)}
                aria-label="Previous photograph"
                className="fixed left-3 top-1/2 z-20 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white backdrop-blur-md transition-colors hover:bg-white/15 sm:left-6"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate((currentIndex + 1) % photos.length)}
                aria-label="Next photograph"
                className={`fixed top-1/2 z-20 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white backdrop-blur-md transition-colors hover:bg-white/15 ${
                  commentsOpen ? 'right-3 lg:right-[26rem]' : 'right-3 sm:right-6'
                }`}
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          {/* Main Image Stage (90vh max height) */}
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) onClose();
            }}
            className={`flex h-full w-full items-center justify-center px-4 pb-20 pt-16 sm:px-16 ${
              commentsOpen ? 'lg:pr-[26rem]' : ''
            }`}
          >
            <motion.div
              key={current.id}
              initial={{ opacity: 0, scale: 0.985 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.985 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="relative flex max-h-[90vh] max-w-full items-center justify-center"
            >
              <EditorialImage
                src={current.src}
                alt={current.title}
                loading="eager"
                className="max-h-[80vh] max-w-[90vw] bg-transparent shadow-2xl"
                imgClassName="max-h-[80vh] max-w-[90vw] w-auto h-auto object-contain"
                showSeededWatermark={mode === 'proofing' && Boolean(current.isSeeded)}
                watermarkPreset={watermarkPreset}
              />
            </motion.div>
          </div>

          {/* Bottom-Center Floating Rounded Action Box (Proofing Mode) */}
          {mode === 'proofing' && (
            <div
              className={`fixed bottom-6 left-1/2 z-20 -translate-x-1/2 ${
                commentsOpen ? 'lg:left-[calc(50%-12rem)]' : ''
              }`}
            >
              <div className="flex items-center gap-1 rounded-full border border-white/18 bg-[#181715]/78 p-1.5 text-white shadow-2xl backdrop-blur-md">
                {/* 1. Like */}
                <button
                  type="button"
                  onClick={() => onReact?.(current.id, current.userReaction === 'like' ? null : 'like')}
                  aria-pressed={current.userReaction === 'like'}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    current.userReaction === 'like'
                      ? 'bg-[#15803D] text-white'
                      : 'text-white/85 hover:bg-white/12'
                  }`}
                >
                  <Heart className={`h-4 w-4 ${current.userReaction === 'like' ? 'fill-current' : ''}`} />
                  <span className="tabular-nums">{current.likesCount ?? 0}</span>
                </button>

                {/* 2. Dislike */}
                <button
                  type="button"
                  onClick={() => onReact?.(current.id, current.userReaction === 'dislike' ? null : 'dislike')}
                  aria-pressed={current.userReaction === 'dislike'}
                  aria-label="Dislike photo"
                  className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    current.userReaction === 'dislike'
                      ? 'bg-[#9F4A54] text-white'
                      : 'text-white/85 hover:bg-white/12'
                  }`}
                >
                  <ThumbsDown className={`h-4 w-4 ${current.userReaction === 'dislike' ? 'fill-current' : ''}`} />
                  {(current.dislikesCount ?? 0) > 0 && (
                    <span className="tabular-nums">{current.dislikesCount}</span>
                  )}
                </button>

                {/* 3. Comment */}
                <button
                  type="button"
                  onClick={() => setCommentsOpen((v) => !v)}
                  aria-expanded={commentsOpen}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    commentsOpen ? 'bg-white text-[#181715]' : 'text-white/85 hover:bg-white/12'
                  }`}
                >
                  <MessageSquare className="h-4 w-4" />
                  <span className="tabular-nums">{current.comments?.length ?? 0}</span>
                </button>

                {/* 4. Download (watermarked proof; toggleable by admin) */}
                {allowDownload && (
                  <button
                    type="button"
                    onClick={() => onDownload?.(current)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-medium text-white/85 whitespace-nowrap shrink-0 transition-colors hover:bg-white/12"
                  >
                    <Download className="h-4 w-4" />
                    <span className="hidden sm:inline">Proof</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Bottom-Center Floating Action Box (Delivery Mode) */}
          {mode === 'delivery' && (
            <div className="fixed bottom-6 left-1/2 z-20 -translate-x-1/2">
              <div className="flex items-center gap-2 rounded-full border border-white/18 bg-[#181715]/80 p-1.5 text-white shadow-2xl backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => onDownload?.(current)}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-white px-5 text-xs font-semibold text-[#181715] whitespace-nowrap shrink-0 transition-colors hover:bg-[#EFEAE2]"
                >
                  <Download className="h-4 w-4" />
                  <span>Download Full-Res Original</span>
                </button>
              </div>
            </div>
          )}

          {/* Sliding Comment Panel inside Lightbox */}
          <AnimatePresence>
            {mode === 'proofing' && commentsOpen && (
              <motion.aside
                initial={{ opacity: 0, x: 40 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 40 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className="fixed bottom-4 right-4 top-16 z-30 flex w-[calc(100vw-2rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-[#E6E0D6] bg-[#FAF8F5]/97 text-[#181715] shadow-2xl backdrop-blur-xl dark:border-[#26262A] dark:bg-[#141416]/97 dark:text-[#F5F3EE]"
              >
                <CommentPanelContent
                  photoFilename={current.title}
                  comments={current.comments || []}
                  onClose={() => setCommentsOpen(false)}
                  onSubmitComment={async (authorName, body) => {
                    if (onSubmitComment) {
                      await onSubmitComment(current.id, authorName, body);
                    }
                  }}
                />
              </motion.aside>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
