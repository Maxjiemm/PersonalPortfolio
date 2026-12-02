import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { saveAs } from 'file-saver';
import { Archive, CheckCircle2, Download, Loader2 } from 'lucide-react';
import { fetchDeliveryGallery, formatBytes } from '../lib/api';
import { downloadDeliveryZip, type ZipProgress } from '../lib/exportSite';
import type { DeliveryGalleryResponse, DeliveryPhoto } from '../types';
import { HeroRenderer } from '../components/HeroRenderer';
import { EditorialImage } from '../components/WatermarkFrame';
import { LightboxModal, type LightboxPhoto } from '../components/LightboxModal';
import { NasOfflineBanner, useNasOfflineMonitor } from '../components/NasOfflineBanner';
import { useToast } from '../components/Toast';

export function DeliveryGalleryPage() {
  const { deliveryToken = '' } = useParams<{ deliveryToken: string }>();
  const { showToast } = useToast();

  const [data, setData] = useState<DeliveryGalleryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [zipProgress, setZipProgress] = useState<ZipProgress | null>(null);
  const [zipping, setZipping] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const { nasOffline, retrying, retryKey, reportImageError, markOffline, handleRetry } = useNasOfflineMonitor();

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchDeliveryGallery(deliveryToken)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Delivery link is invalid or expired');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [deliveryToken]);

  const photos = data?.photos ?? [];

  const totalBytes = useMemo(() => photos.reduce((sum, p) => sum + (p.originalSizeBytes || 0), 0), [photos]);

  const lightboxPhotos: LightboxPhoto[] = useMemo(
    () =>
      photos.map((p) => ({
        id: p.id,
        src: p.previewUrl || p.originalUrl,
        title: p.originalFilename,
        subtitle: `Full-resolution original · ${formatBytes(p.originalSizeBytes)}`,
      })),
    [photos]
  );

  const handleDownloadSingle = async (photo: DeliveryPhoto) => {
    setDownloadingId(photo.id);
    try {
      const res = await fetch(photo.originalUrl);
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        markOffline();
        throw new Error('Gallery Temporarily Offline — Please Check Back Shortly');
      }
      if (!res.ok) throw new Error('Unable to fetch full-resolution original');
      const blob = await res.blob();
      saveAs(blob, photo.originalFilename);
      showToast(`Downloaded ${photo.originalFilename}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed', 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadAllZip = async () => {
    if (!data || photos.length === 0 || zipping) return;
    setZipping(true);
    setZipProgress({ completed: 0, total: photos.length, percent: 2, currentFile: 'Preparing originals…' });
    try {
      await downloadDeliveryZip(photos, data.gallery.title, (progress) => setZipProgress(progress));
      showToast('Full-resolution ZIP archive saved', 'success');
    } catch (err) {
      const e = err as Error & { nasOffline?: boolean };
      if (e.nasOffline) markOffline();
      showToast(e instanceof Error ? e.message : 'Unable to create ZIP archive', 'error');
    } finally {
      setZipping(false);
      window.setTimeout(() => setZipProgress(null), 2200);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8">
        <div className="h-80 w-full animate-pulse bg-[#EFEAE2] dark:bg-[#141416]" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto flex min-h-[65vh] max-w-lg flex-col items-center justify-center px-5 text-center">
        <h1 className="font-serif text-4xl font-normal text-[#181715] dark:text-[#F5F3EE]">
          Delivery Link Unavailable
        </h1>
        <p className="mt-3 text-sm text-[#6E685F] dark:text-[#9A958C]">
          {error || 'This clean delivery link has been revoked or does not exist.'}
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex h-10 items-center rounded-full border border-[#181715] px-5 text-xs font-medium text-[#181715] dark:border-[#F5F3EE] dark:text-[#F5F3EE]"
        >
          Return to max_with_a_camera
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] pb-20">
      {nasOffline ? (
        <section className="mx-auto max-w-7xl px-5 pt-12 sm:px-8 sm:pt-16">
          <div className="mb-8 border-b border-[#E6E0D6] pb-8 dark:border-[#26262A]">
            <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">
              {data.gallery.clientName} · {data.gallery.shootDate} · Final Unwatermarked Delivery
            </p>
            <h1 className="mt-2 font-serif text-4xl font-normal tracking-tight text-[#181715] sm:text-5xl dark:text-[#F5F3EE]">
              {data.gallery.title}
            </h1>
          </div>
          <NasOfflineBanner onRetry={handleRetry} retrying={retrying} />
        </section>
      ) : (
        <>
          {/* Unwatermarked Hero using the same chosen Hero layout */}
          <HeroRenderer
            key={`delivery-hero-${retryKey}`}
            title={data.gallery.title}
            clientName={data.gallery.clientName}
            shootDate={data.gallery.shootDate}
            subtitle={`Final Unwatermarked Delivery · ${photos.length} full-resolution originals`}
            layout={data.gallery.heroLayout}
            heroPhotoIds={data.gallery.heroPhotoIds}
            photos={photos.map((p) => ({
              id: p.id,
              src: p.previewUrl || p.originalUrl,
              alt: p.originalFilename,
            }))}
            showProofWatermark={false}
            onImageError={reportImageError}
            onSelectPhoto={(photoId) => {
              const idx = photos.findIndex((p) => p.id === photoId);
              if (idx >= 0) setLightboxIndex(idx);
            }}
          />

      {/* Download All Clean Originals (ZIP) Bar */}
      <section className="mx-auto max-w-7xl px-5 pt-8 sm:px-8">
        <div className="border border-[#E6E0D6] bg-[#F3EFE9]/60 p-6 dark:border-[#26262A] dark:bg-[#141416]">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-center">
            <div>
              <div className="flex items-center gap-2 text-xs text-[#15803D] dark:text-[#34D399]">
                <CheckCircle2 className="h-4 w-4" />
                <span>Clean Unwatermarked Originals Ready</span>
              </div>
              <h2 className="mt-1.5 font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                Download your full-resolution collection
              </h2>
              <p className="mt-1 font-mono text-xs tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                {photos.length} files · {formatBytes(totalBytes)} total ·{' '}
                {data.gallery.deliveryScope === 'liked' ? 'Client selected favorites' : 'Complete gallery'}
              </p>
            </div>

            <button
              type="button"
              onClick={handleDownloadAllZip}
              disabled={zipping || photos.length === 0}
              className="inline-flex h-12 items-center justify-center gap-2.5 rounded-full bg-[#181715] px-7 text-xs font-semibold tracking-wide text-[#FAF8F5] whitespace-nowrap shrink-0 transition-colors hover:bg-[#312E2A] disabled:opacity-45 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
            >
              {zipping ? <Loader2 className="h-4 w-4 animate-spin" /> : <Archive className="h-4 w-4" />}
              <span>{zipping ? 'Building ZIP Archive…' : 'Download All Clean Originals (ZIP)'}</span>
            </button>
          </div>

          {zipProgress && (
            <div className="mt-5 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
              <div className="flex items-center justify-between text-xs text-[#6E685F] dark:text-[#9A958C]">
                <span className="truncate font-mono">{zipProgress.currentFile}</span>
                <span className="ml-4 font-mono tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                  {zipProgress.percent}% ({zipProgress.completed}/{zipProgress.total})
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E6E0D6] dark:bg-[#26262A]">
                <div
                  className="h-full bg-[#181715] transition-all duration-200 dark:bg-[#F5F3EE]"
                  style={{ width: `${zipProgress.percent}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Clean Originals Masonry Grid */}
      <section className="relative z-10 mx-auto max-w-7xl px-5 pt-8 sm:px-8">
        {photos.length === 0 ? (
          <div className="border border-[#E6E0D6] py-16 text-center dark:border-[#26262A]">
            <p className="font-serif text-2xl text-[#181715] dark:text-[#F5F3EE]">No photographs in this delivery set</p>
            <p className="mt-2 text-sm text-[#6E685F] dark:text-[#9A958C]">
              This delivery link is configured for liked photos only, and none are currently marked as liked.
            </p>
          </div>
        ) : (
          <div key={`delivery-grid-${retryKey}`} className="columns-1 gap-5 sm:columns-2 lg:columns-3">
            {photos.map((photo, idx) => (
              <article
                key={photo.id}
                className="mb-5 break-inside-avoid rounded-xl border border-[#DED7CB] bg-[#FFFFFF] p-2.5 shadow-[0_1px_2px_rgba(24,23,21,0.04)] dark:border-[#2A2A30] dark:bg-[#141416]"
              >
                <button
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  className="group relative block w-full overflow-hidden rounded-lg text-left focus-visible:outline-2"
                >
                  <EditorialImage
                    src={photo.previewUrl || photo.originalUrl}
                    alt={photo.originalFilename}
                    className="w-full"
                    imgClassName="h-auto w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                    showSeededWatermark={false}
                    onImageError={reportImageError}
                  />
                </button>

                <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-[#ECE6DC] px-1 pt-2.5 dark:border-[#26262A]">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs text-[#181715] dark:text-[#F5F3EE]">
                      {photo.originalFilename}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                      {photo.width}×{photo.height} · {formatBytes(photo.originalSizeBytes)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDownloadSingle(photo)}
                    disabled={downloadingId === photo.id}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#DCD5CA] px-3.5 text-xs font-medium text-[#181715] whitespace-nowrap shrink-0 transition-colors hover:bg-[#181715] hover:text-[#FAF8F5] disabled:opacity-50 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#F5F3EE] dark:hover:text-[#0B0B0C]"
                  >
                    {downloadingId === photo.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>Full-Res</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
        </>
      )}

      <LightboxModal
        photos={lightboxPhotos}
        currentIndex={lightboxIndex}
        mode="delivery"
        onClose={() => setLightboxIndex(null)}
        onNavigate={(next) => setLightboxIndex(next)}
        onDownload={(item) => {
          const found = photos.find((p) => p.id === item.id);
          if (found) handleDownloadSingle(found);
        }}
      />
    </div>
  );
}
