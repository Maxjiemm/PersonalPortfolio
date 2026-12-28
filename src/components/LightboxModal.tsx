import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronRight, Download, Heart, Loader2, MessageSquare, ThumbsDown, X } from 'lucide-react';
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
  getOriginRect?: (photoId: string) => DOMRect | null;
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
  onReact?: (photoId: string, reaction: ReactionType) => void;
  onSubmitComment?: (photoId: string, authorName: string, body: string) => Promise<void>;
  onDownload?: (photo: LightboxPhoto) => void;
}

interface FlipDelta {
  x: number;
  y: number;
  scale: number;
}

function computeFlipDelta(rect: DOMRect | null): FlipDelta | null {
  if (!rect || typeof window === 'undefined') return null;
  if (rect.width <= 0 || rect.height <= 0) return null;
  if (rect.bottom < 0 || rect.top > window.innerHeight) return null;
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const dx = centerX - window.innerWidth / 2;
  const dy = centerY - window.innerHeight / 2;
  const targetRefWidth = Math.min(window.innerWidth * 0.84, 1080);
  const scale = Math.min(0.95, Math.max(0.32, rect.width / Math.max(1, targetRefWidth)));
  return { x: dx, y: dy, scale };
}

export function LightboxModal({
  photos,
  currentIndex,
  mode,
  allowDownload = true,
  watermarkPreset = 'lower-third',
  getOriginRect,
  onClose,
  onNavigate,
  onReact,
  onSubmitComment,
  onDownload,
}: LightboxModalProps) {
  const prefersReducedMotion = useReducedMotion();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [imageLoading, setImageLoading] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [navDirection, setNavDirection] = useState<-1 | 0 | 1>(0);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const isOpen = currentIndex !== null && currentIndex >= 0 && currentIndex < photos.length;
  const current = isOpen ? photos[currentIndex] : null;

  const navigateWithDirection = useCallback(
    (nextIndex: number, dir: -1 | 1) => {
      setNavDirection(dir);
      onNavigate(nextIndex);
    },
    [onNavigate]
  );

  // Capture origin grid card rect once when lightbox opens for Print-Table Lift (#1)
  const openFlip = useMemo(() => {
    if (!isOpen || !current || prefersReducedMotion || !getOriginRect) return null;
    return computeFlipDelta(getOriginRect(current.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Reset comments drawer & browse direction whenever lightbox closes
  useEffect(() => {
    if (!isOpen) {
      setCommentsOpen(false);
      setNavDirection(0);
    }
  }, [isOpen]);

  // Move focus into the dialog on open and restore to the opener button on close
  useEffect(() => {
    if (isOpen) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const frame = requestAnimationFrame(() => {
        (closeButtonRef.current ?? dialogRef.current)?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }

    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) {
      opener.focus();
    }
  }, [isOpen]);

  // Mark background app root inert while lightbox is open so AT/Tab stays inside modal
  useEffect(() => {
    if (!isOpen) return;
    const root = document.getElementById('root') as (HTMLElement & { inert?: boolean }) | null;
    if (!root) return;
    const prevInert = root.inert;
    const prevAriaHidden = root.getAttribute('aria-hidden');
    root.inert = true;
    root.setAttribute('aria-hidden', 'true');
    return () => {
      root.inert = Boolean(prevInert);
      if (prevAriaHidden === null) {
        root.removeAttribute('aria-hidden');
      } else {
        root.setAttribute('aria-hidden', prevAriaHidden);
      }
    };
  }, [isOpen]);

  // Show subtle loading indicator while uncached high-res photos decode & reset swipe drag state
  useEffect(() => {
    setImageLoading(Boolean(isOpen && current?.src));
    setDragY(0);
    touchStart.current = null;
  }, [isOpen, current?.src, currentIndex]);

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

      if (e.key === 'Tab') {
        const container = dialogRef.current;
        if (!container) return;
        const focusable = Array.from(
          container.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) {
          e.preventDefault();
          container.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
        return;
      }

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
        navigateWithDirection((currentIndex + 1) % photos.length, 1);
      } else if (e.key === 'ArrowLeft') {
        navigateWithDirection((currentIndex - 1 + photos.length) % photos.length, -1);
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
  }, [isOpen, currentIndex, current, mode, photos.length, commentsOpen, onClose, navigateWithDirection, onReact]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (commentsOpen || e.touches.length !== 1) {
      touchStart.current = null;
      setDragY(0);
      return;
    }
    const touch = e.touches[0];
    touchStart.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStart.current || commentsOpen || e.touches.length !== 1) {
      touchStart.current = null;
      setDragY(0);
      return;
    }
    const touch = e.touches[0];
    const deltaX = touch.clientX - touchStart.current.x;
    const deltaY = touch.clientY - touchStart.current.y;
    if (deltaY > 10 && deltaY > Math.abs(deltaX) * 1.2) {
      setDragY(Math.min(deltaY, 180));
    } else if (dragY !== 0) {
      setDragY(0);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    setDragY(0);
    if (!start || currentIndex === null || commentsOpen) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;

    if (deltaY > 72 && deltaY > Math.abs(deltaX) * 1.2) {
      onClose();
      return;
    }
    if (Math.abs(deltaX) > 54 && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) {
      if (photos.length <= 1) return;
      if (deltaX < 0) navigateWithDirection((currentIndex + 1) % photos.length, 1);
      else navigateWithDirection((currentIndex - 1 + photos.length) % photos.length, -1);
    }
  };

  const handleTouchCancel = () => {
    touchStart.current = null;
    setDragY(0);
  };

  const modalTree = (
    <AnimatePresence>
      {isOpen && current && currentIndex !== null && (
        <motion.div
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={current.title}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.14 : 0.24, ease: [0.16, 1, 0.3, 1] }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchCancel}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0B0C]/92 backdrop-blur-xl"
        >
          {/* Top Bar inside Lightbox */}
          <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between gap-4 px-5 py-4 sm:px-8">
            <div className="pointer-events-auto flex min-w-0 items-center gap-3 text-xs text-[#F5F3EE]/85">
              <span className="shrink-0 font-mono tabular-nums">
                {currentIndex + 1} / {photos.length}
              </span>
              <span aria-hidden="true" className="shrink-0 opacity-40">
                ·
              </span>
              <div className="flex min-w-0 flex-col sm:flex-row sm:items-center sm:gap-2">
                <span className="max-w-[200px] truncate sm:max-w-md">{current.title}</span>
                {current.subtitle && (
                  <>
                    <span aria-hidden="true" className="hidden opacity-40 sm:inline">
                      ·
                    </span>
                    <span className="max-w-[200px] truncate text-[#F5F3EE]/60 sm:max-w-xs">
                      {current.subtitle}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="pointer-events-auto flex shrink-0 items-center gap-3">
              {mode === 'proofing' && (
                <span className="hidden text-xs text-[#F5F3EE]/55 md:inline">
                  ← → navigate · L like · D dislike · C notes
                </span>
              )}
              <button
                ref={closeButtonRef}
                type="button"
                onClick={onClose}
                aria-label="Close lightbox"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#F5F3EE]/18 bg-[#0B0B0C]/65 text-[#F5F3EE] backdrop-blur-md transition-colors hover:bg-[#F5F3EE]/15"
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
                onClick={() => navigateWithDirection((currentIndex - 1 + photos.length) % photos.length, -1)}
                aria-label="Previous photograph"
                className="fixed left-3 top-1/2 z-20 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-[#F5F3EE]/18 bg-[#0B0B0C]/65 text-[#F5F3EE] backdrop-blur-md transition-colors hover:bg-[#F5F3EE]/15 sm:left-6"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => navigateWithDirection((currentIndex + 1) % photos.length, 1)}
                aria-label="Next photograph"
                className={`fixed top-1/2 z-20 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-[#F5F3EE]/18 bg-[#0B0B0C]/65 text-[#F5F3EE] backdrop-blur-md transition-colors hover:bg-[#F5F3EE]/15 ${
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
            className={`flex h-full w-full items-center justify-center px-4 ${
              mode === 'portfolio' ? 'py-16' : 'pb-20 pt-16'
            } sm:px-16 ${
              commentsOpen ? 'lg:pr-[26rem]' : ''
            }`}
          >
            <div
              style={
                dragY > 0
                  ? {
                      transform: `translateY(${dragY}px)`,
                      opacity: Math.max(0.45, 1 - dragY / 260),
                    }
                  : undefined
              }
              className="flex max-h-[90vh] max-w-full items-center justify-center"
            >
              <motion.div
                variants={{
                  openFrom: () =>
                    openFlip
                      ? { x: openFlip.x, y: openFlip.y, scale: openFlip.scale, opacity: 0.55 }
                      : { opacity: 0, scale: prefersReducedMotion ? 1 : 0.985 },
                  open: { x: 0, y: 0, scale: 1, opacity: 1 },
                  closeTo: () => {
                    const closeFlip =
                      !prefersReducedMotion && dragY === 0 && getOriginRect
                        ? computeFlipDelta(getOriginRect(current.id))
                        : null;
                    if (closeFlip) {
                      return {
                        x: closeFlip.x,
                        y: closeFlip.y,
                        scale: closeFlip.scale,
                        opacity: 0.25,
                        transition: { duration: 0.24, ease: [0.4, 0, 1, 1] as const },
                      };
                    }
                    return {
                      opacity: 0,
                      scale: prefersReducedMotion ? 1 : 0.985,
                      transition: {
                        duration: prefersReducedMotion ? 0.14 : 0.18,
                        ease: [0.4, 0, 1, 1] as const,
                      },
                    };
                  },
                }}
                initial="openFrom"
                animate="open"
                exit="closeTo"
                transition={{
                  duration: prefersReducedMotion ? 0.16 : 0.34,
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="relative flex max-h-[90vh] max-w-full items-center justify-center"
              >
                <AnimatePresence mode="popLayout" custom={navDirection} initial={false}>
                  <motion.div
                    key={current.id}
                    custom={navDirection}
                    variants={{
                      enter: (dir: number) =>
                        prefersReducedMotion || dir === 0
                          ? { opacity: 0 }
                          : { opacity: 0, x: dir * 28, scale: 0.99 },
                      center: { opacity: 1, x: 0, scale: 1 },
                      exit: (dir: number) =>
                        prefersReducedMotion || dir === 0
                          ? { opacity: 0 }
                          : { opacity: 0, x: -dir * 24, scale: 0.99 },
                    }}
                    initial="enter"
                    animate="center"
                    exit="exit"
                    transition={{
                      duration: prefersReducedMotion ? 0.15 : 0.24,
                      ease: [0.16, 1, 0.3, 1],
                    }}
                    className="relative flex max-h-[90vh] max-w-full items-center justify-center"
                  >
                    {imageLoading && (
                      <div
                        aria-label="Loading photograph"
                        className="pointer-events-none absolute inset-0 flex items-center justify-center"
                      >
                        <Loader2 className="h-5 w-5 animate-spin text-[#F5F3EE]/50" />
                      </div>
                    )}
                    <EditorialImage
                      src={current.src}
                      alt={current.title}
                      loading="eager"
                      className="max-h-[80vh] max-w-[90vw] bg-transparent shadow-2xl"
                      imgClassName={`max-h-[80vh] max-w-[90vw] w-auto h-auto object-contain transition-opacity duration-200 ${
                        imageLoading ? 'opacity-0' : 'opacity-100'
                      }`}
                      showSeededWatermark={mode === 'proofing' && Boolean(current.isSeeded)}
                      watermarkPreset={watermarkPreset}
                      onImageLoad={() => setImageLoading(false)}
                      onImageError={() => setImageLoading(false)}
                    />
                  </motion.div>
                </AnimatePresence>
              </motion.div>
            </div>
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

  if (typeof document === 'undefined') return null;
  return createPortal(modalTree, document.body);
}
