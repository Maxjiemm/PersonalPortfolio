import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Download, Heart, Lock, MessageSquare, ThumbsDown } from 'lucide-react';
import {
  fetchProofingGallery,
  getSavedClientName,
  postPhotoComment,
  saveGalleryPinToken,
  setPhotoReaction,
  verifyGalleryPin,
} from '../lib/api';
import { downloadWatermarkedProof } from '../lib/watermark';
import type { ProofingGalleryResponse, ProofingPhoto, ReactionType } from '../types';
import { HeroRenderer } from '../components/HeroRenderer';
import { EditorialImage } from '../components/WatermarkFrame';
import { CommentDrawer } from '../components/CommentDrawer';
import { LightboxModal, type LightboxPhoto } from '../components/LightboxModal';
import { NasOfflineBanner, useNasOfflineMonitor } from '../components/NasOfflineBanner';
import { useToast } from '../components/Toast';

type FilterTab = 'all' | 'liked' | 'disliked' | 'commented';

export function ProofingGalleryPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const { showToast } = useToast();

  const [data, setData] = useState<ProofingGalleryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);

  const [filter, setFilter] = useState<FilterTab>('all');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [drawerPhotoId, setDrawerPhotoId] = useState<string | null>(null);
  const [clientNameBanner, setClientNameBanner] = useState(() => getSavedClientName());
  const { nasOffline, retrying, retryKey, reportImageError, handleRetry } = useNasOfflineMonitor();

  const loadGallery = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchProofingGallery(slug);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load gallery');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    loadGallery();
  }, [loadGallery]);

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    setVerifyingPin(true);
    try {
      const res = await verifyGalleryPin(slug, pinInput);
      if (res.pinToken) {
        saveGalleryPinToken(slug, res.pinToken);
      }
      await loadGallery();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Incorrect access PIN');
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleReaction = async (photoId: string, nextReaction: ReactionType) => {
    if (!data) return;
    const prevPhotos = data.photos;

    // Optimistic update for zero-latency responsiveness
    setData((curr) => {
      if (!curr) return curr;
      return {
        ...curr,
        photos: curr.photos.map((p) => {
          if (p.id !== photoId) return p;
          let likes = p.likesCount;
          let dislikes = p.dislikesCount;
          if (p.userReaction === 'like') likes = Math.max(0, likes - 1);
          if (p.userReaction === 'dislike') dislikes = Math.max(0, dislikes - 1);
          if (nextReaction === 'like') likes += 1;
          if (nextReaction === 'dislike') dislikes += 1;
          return { ...p, userReaction: nextReaction, likesCount: likes, dislikesCount: dislikes };
        }),
      };
    });

    try {
      const updated = await setPhotoReaction(photoId, nextReaction, slug);
      setData((curr) => {
        if (!curr) return curr;
        return {
          ...curr,
          photos: curr.photos.map((p) =>
            p.id === photoId
              ? {
                  ...p,
                  userReaction: updated.userReaction,
                  likesCount: updated.likesCount,
                  dislikesCount: updated.dislikesCount,
                }
              : p
          ),
        };
      });
    } catch (err) {
      setData((curr) => (curr ? { ...curr, photos: prevPhotos } : curr));
      showToast(err instanceof Error ? err.message : 'Could not save selection', 'error');
    }
  };

  const handleSubmitComment = async (photoId: string, authorName: string, body: string) => {
    const comment = await postPhotoComment(photoId, authorName, body, slug);
    setClientNameBanner(authorName);
    setData((curr) => {
      if (!curr) return curr;
      return {
        ...curr,
        photos: curr.photos.map((p) =>
          p.id === photoId ? { ...p, comments: [...p.comments, comment] } : p
        ),
      };
    });
    showToast('Note added to photograph', 'success');
  };

  const handleDownloadProof = async (photo: {
    previewUrl: string;
    originalFilename: string;
    isSeeded?: boolean;
  }) => {
    if (!data?.gallery.allowProofDownload) return;
    try {
      await downloadWatermarkedProof(
        photo.previewUrl,
        photo.originalFilename,
        data.gallery.watermarkPreset,
        Boolean(photo.isSeeded)
      );
      showToast('Watermarked proof downloaded', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed', 'error');
    }
  };

  const photos = data?.photos ?? [];

  const counts = useMemo(() => {
    let liked = 0;
    let disliked = 0;
    let commented = 0;
    for (const p of photos) {
      if (p.likesCount > 0 || p.userReaction === 'like') liked++;
      if (p.dislikesCount > 0 || p.userReaction === 'dislike') disliked++;
      if (p.comments.length > 0) commented++;
    }
    return { all: photos.length, liked, disliked, commented };
  }, [photos]);

  const filteredPhotos = useMemo(() => {
    if (filter === 'liked') return photos.filter((p) => p.likesCount > 0 || p.userReaction === 'like');
    if (filter === 'disliked') return photos.filter((p) => p.dislikesCount > 0 || p.userReaction === 'dislike');
    if (filter === 'commented') return photos.filter((p) => p.comments.length > 0);
    return photos;
  }, [photos, filter]);

  useEffect(() => {
    if (lightboxIndex === null) return;
    if (filteredPhotos.length === 0) {
      setLightboxIndex(null);
    } else if (lightboxIndex >= filteredPhotos.length) {
      setLightboxIndex(filteredPhotos.length - 1);
    }
  }, [filteredPhotos.length, lightboxIndex]);

  const lightboxPhotos: LightboxPhoto[] = useMemo(
    () =>
      filteredPhotos.map((p) => ({
        id: p.id,
        src: p.previewUrl,
        title: p.originalFilename,
        subtitle: `${data?.gallery.title || ''}`,
        likesCount: p.likesCount,
        dislikesCount: p.dislikesCount,
        userReaction: p.userReaction,
        comments: p.comments,
        isSeeded: p.isSeeded,
      })),
    [filteredPhotos, data?.gallery.title]
  );

  const drawerPhoto: ProofingPhoto | null = useMemo(
    () => photos.find((p) => p.id === drawerPhotoId) || null,
    [photos, drawerPhotoId]
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8">
        <div className="h-80 w-full animate-pulse bg-[#EFEAE2] dark:bg-[#141416]" />
        <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="aspect-[4/3] animate-pulse bg-[#EFEAE2] dark:bg-[#141416]" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto flex min-h-[65vh] max-w-lg flex-col items-center justify-center px-5 text-center">
        <h1 className="font-serif text-4xl font-normal text-[#181715] dark:text-[#F5F3EE]">Gallery Unavailable</h1>
        <p className="mt-3 text-sm text-[#6E685F] dark:text-[#9A958C]">
          {error || 'This proofing link could not be found.'}
        </p>
        <Link
          to="/galleries"
          className="mt-6 inline-flex h-10 items-center rounded-full border border-[#181715] px-5 text-xs font-medium text-[#181715] dark:border-[#F5F3EE] dark:text-[#F5F3EE]"
        >
          Back to Client Galleries
        </Link>
      </div>
    );
  }

  // Client PIN Gate
  if (data.requiresPin) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-5 py-16 text-center">
        <div className="w-full border border-[#E6E0D6] bg-[#FAF8F5] p-8 dark:border-[#26262A] dark:bg-[#141416]">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[#E6E0D6] dark:border-[#26262A]">
            <Lock className="h-4 w-4 text-[#181715] dark:text-[#F5F3EE]" />
          </div>
          <p className="mt-5 text-xs text-[#6E685F] dark:text-[#9A958C]">
            {data.gallery.clientName} · {data.gallery.shootDate}
          </p>
          <h1 className="mt-1.5 font-serif text-3xl font-normal text-[#181715] dark:text-[#F5F3EE]">
            {data.gallery.title}
          </h1>
          <p className="mt-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
            Enter the access PIN sent by Max to open this proofing gallery.
          </p>

          <form onSubmit={handlePinSubmit} className="mt-6 space-y-3 text-left">
            <input
              type="password"
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Enter gallery PIN"
              autoFocus
              className="h-11 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-4 text-center font-mono text-base tracking-[0.25em] text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
            />
            {pinError && <p className="text-center text-xs text-[#9F4A54] dark:text-[#E18993]">{pinError}</p>}
            <button
              type="submit"
              disabled={verifyingPin || !pinInput.trim()}
              className="h-11 w-full rounded-lg bg-[#181715] text-xs font-semibold tracking-wide text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-40 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
            >
              {verifyingPin ? 'Verifying…' : 'Unlock Proofing Gallery'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const hasNasPhotos = photos.some((p) => !p.isSeeded);
  const showOfflineState = nasOffline && hasNasPhotos;

  return (
    <div className="min-h-[calc(100vh-4rem)] pb-20">
      {showOfflineState ? (
        <section className="mx-auto max-w-7xl px-5 pt-12 sm:px-8 sm:pt-16">
          <div className="mb-8 border-b border-[#E6E0D6] pb-8 dark:border-[#26262A]">
            <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">
              {data.gallery.clientName} · {data.gallery.shootDate}
            </p>
            <h1 className="mt-2 font-serif text-4xl font-normal tracking-tight text-[#181715] sm:text-5xl dark:text-[#F5F3EE]">
              {data.gallery.title}
            </h1>
          </div>
          <NasOfflineBanner onRetry={handleRetry} retrying={retrying} />
        </section>
      ) : (
        <>
          {/* Configurable 4-Layout Hero Section */}
          <HeroRenderer
            key={`hero-${retryKey}`}
            title={data.gallery.title}
            clientName={data.gallery.clientName}
            shootDate={data.gallery.shootDate}
            subtitle={`${photos.length} watermarked proofs`}
            layout={data.gallery.heroLayout}
            heroPhotoIds={data.gallery.heroPhotoIds}
            photos={photos.map((p) => ({
              id: p.id,
              src: p.previewUrl,
              alt: p.originalFilename,
              isSeeded: p.isSeeded,
            }))}
            showProofWatermark={true}
            watermarkPreset={data.gallery.watermarkPreset}
            onImageError={reportImageError}
            onSelectPhoto={(photoId) => {
              setFilter('all');
              const idx = photos.findIndex((p) => p.id === photoId);
              if (idx >= 0) setLightboxIndex(idx);
            }}
          />

      {/* Proofing Filter & Selection Toolbar */}
      <section className="mx-auto max-w-7xl px-5 pt-8 sm:px-8">
        <div className="flex flex-col justify-between gap-4 border-y border-[#E6E0D6] py-4 sm:flex-row sm:items-center dark:border-[#26262A]">
          <div
            role="tablist"
            aria-label="Filter proofing photographs"
            className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F3EFE9] p-1 dark:bg-[#141416]"
          >
            {(
              [
                ['all', `All (${counts.all})`],
                ['liked', `Liked (${counts.liked})`],
                ['disliked', `Disliked (${counts.disliked})`],
                ['commented', `Notes (${counts.commented})`],
              ] as Array<[FilterTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                onClick={() => setFilter(key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                  filter === key
                    ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                    : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-[#6E685F] dark:text-[#9A958C]">
            <span>Stage 1 Proofing · Click any image to view large</span>
            {clientNameBanner && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Commenting as <strong className="font-medium text-[#181715] dark:text-[#F5F3EE]">{clientNameBanner}</strong>
                </span>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Main Proofing Photo Masonry Grid — Cleanly Below Hero with Individual Framed Border & 4 Buttons per Photo */}
      <section className="relative z-10 mx-auto max-w-7xl px-5 pt-8 sm:px-8">
        {filteredPhotos.length === 0 ? (
          <div className="border border-[#E6E0D6] py-16 text-center dark:border-[#26262A]">
            <p className="font-serif text-2xl text-[#181715] dark:text-[#F5F3EE]">No photographs match this filter</p>
            <button
              type="button"
              onClick={() => setFilter('all')}
              className="mt-4 text-xs font-medium text-[#181715] underline underline-offset-4 dark:text-[#F5F3EE]"
            >
              Show all proofs
            </button>
          </div>
        ) : (
          <div key={`grid-${retryKey}`} className="columns-1 gap-5 sm:columns-2 lg:columns-3 xl:columns-4">
            {filteredPhotos.map((photo, idx) => {
              const isLiked = photo.userReaction === 'like';
              const isDisliked = photo.userReaction === 'dislike';
              return (
                <article
                  key={photo.id}
                  className="mb-5 break-inside-avoid rounded-xl border border-[#DED7CB] bg-[#FFFFFF] p-2.5 shadow-[0_1px_2px_rgba(24,23,21,0.04)] transition-colors dark:border-[#2A2A30] dark:bg-[#141416]"
                >
                  {/* Watermarked Image Preview at Natural Aspect Ratio */}
                  <button
                    type="button"
                    onClick={() => setLightboxIndex(idx)}
                    className="group relative block w-full overflow-hidden rounded-lg text-left focus-visible:outline-2"
                  >
                    <EditorialImage
                      src={photo.previewUrl}
                      alt={photo.originalFilename}
                      className="w-full"
                      imgClassName="h-auto w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                      showSeededWatermark={Boolean(photo.isSeeded)}
                      watermarkPreset={data.gallery.watermarkPreset}
                      onImageError={reportImageError}
                    />
                  </button>

                  {/* Subtle Filename */}
                  <div className="flex items-center justify-between gap-2 px-1 pt-2.5 text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                    <span className="truncate font-mono">{photo.originalFilename}</span>
                  </div>

                  {/* 4-Button Action Bar Directly Under Every Image Preview */}
                  <div className="mt-2 grid grid-cols-4 gap-1 border-t border-[#ECE6DC] pt-2 dark:border-[#26262A]">
                    {/* 1. Like */}
                    <button
                      type="button"
                      onClick={() => handleReaction(photo.id, isLiked ? null : 'like')}
                      aria-pressed={isLiked}
                      title="Like photograph"
                      className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                        isLiked
                          ? 'bg-[#15803D]/14 text-[#15803D] dark:bg-[#34D399]/18 dark:text-[#34D399]'
                          : 'text-[#57524B] hover:bg-[#F3EFE9] hover:text-[#181715] dark:text-[#A8A39B] dark:hover:bg-[#1E1E22] dark:hover:text-[#F5F3EE]'
                      }`}
                    >
                      <Heart className={`h-4 w-4 shrink-0 ${isLiked ? 'fill-current' : ''}`} />
                      <span className="tabular-nums">{photo.likesCount}</span>
                    </button>

                    {/* 2. Dislike */}
                    <button
                      type="button"
                      onClick={() => handleReaction(photo.id, isDisliked ? null : 'dislike')}
                      aria-pressed={isDisliked}
                      title="Dislike photograph"
                      className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                        isDisliked
                          ? 'bg-[#9F4A54]/14 text-[#9F4A54] dark:bg-[#E18993]/18 dark:text-[#E18993]'
                          : 'text-[#57524B] hover:bg-[#F3EFE9] hover:text-[#181715] dark:text-[#A8A39B] dark:hover:bg-[#1E1E22] dark:hover:text-[#F5F3EE]'
                      }`}
                    >
                      <ThumbsDown className={`h-4 w-4 shrink-0 ${isDisliked ? 'fill-current' : ''}`} />
                      {photo.dislikesCount > 0 && <span className="tabular-nums">{photo.dislikesCount}</span>}
                    </button>

                    {/* 3. Comment */}
                    <button
                      type="button"
                      onClick={() => setDrawerPhotoId(photo.id)}
                      title="View or post named notes"
                      className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                        photo.comments.length > 0
                          ? 'bg-[#F3EFE9] text-[#181715] hover:bg-[#E6E0D6] dark:bg-[#1E1E24] dark:text-[#F5F3EE] dark:hover:bg-[#26262C]'
                          : 'text-[#57524B] hover:bg-[#F3EFE9] hover:text-[#181715] dark:text-[#A8A39B] dark:hover:bg-[#1E1E22] dark:hover:text-[#F5F3EE]'
                      }`}
                    >
                      <MessageSquare className="h-4 w-4 shrink-0" />
                      <span className="tabular-nums">{photo.comments.length}</span>
                    </button>

                    {/* 4. Download Watermarked Proof (or cleanly disabled per admin toggle) */}
                    {data.gallery.allowProofDownload ? (
                      <button
                        type="button"
                        onClick={() => handleDownloadProof(photo)}
                        title="Download watermarked proof"
                        aria-label={`Download proof ${photo.originalFilename}`}
                        className="inline-flex h-10 items-center justify-center rounded-lg text-[#57524B] transition-colors hover:bg-[#F3EFE9] hover:text-[#181715] dark:text-[#A8A39B] dark:hover:bg-[#1E1E22] dark:hover:text-[#F5F3EE]"
                      >
                        <Download className="h-4 w-4 shrink-0" />
                      </button>
                    ) : (
                      <span
                        title="Proof downloads disabled by photographer"
                        className="inline-flex h-10 items-center justify-center rounded-lg text-[#6E685F]/35 dark:text-[#9A958C]/30"
                      >
                        <Lock className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
        </>
      )}

      {/* Named Client Comment Drawer (Grid View) */}
      <CommentDrawer
        open={Boolean(drawerPhoto)}
        photoFilename={drawerPhoto?.originalFilename || ''}
        comments={drawerPhoto?.comments || []}
        onClose={() => setDrawerPhotoId(null)}
        onSubmitComment={async (authorName, body) => {
          if (drawerPhoto) {
            await handleSubmitComment(drawerPhoto.id, authorName, body);
          }
        }}
      />

      {/* Full-Screen Lightbox with Floating Rounded Frosted-Glass Action Box */}
      <LightboxModal
        photos={lightboxPhotos}
        currentIndex={lightboxIndex}
        mode="proofing"
        allowDownload={data.gallery.allowProofDownload}
        watermarkPreset={data.gallery.watermarkPreset}
        onClose={() => setLightboxIndex(null)}
        onNavigate={(next) => setLightboxIndex(next)}
        onReact={handleReaction}
        onSubmitComment={handleSubmitComment}
        onDownload={(photo) =>
          handleDownloadProof({
            previewUrl: photo.src,
            originalFilename: photo.title,
            isSeeded: photo.isSeeded,
          })
        }
      />
    </div>
  );
}
