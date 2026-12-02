import { useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import type { WatermarkPreset } from '../types';

interface EditorialImageProps {
  src: string;
  alt: string;
  className?: string;
  imgClassName?: string;
  loading?: 'lazy' | 'eager';
  /** Only true for seeded demo proofing previews that aren't pre-baked on canvas yet */
  showSeededWatermark?: boolean;
  watermarkPreset?: WatermarkPreset;
  onImageLoad?: (naturalWidth: number, naturalHeight: number) => void;
  onImageError?: (src: string) => void;
}

export function EditorialImage({
  src,
  alt,
  className = '',
  imgClassName = 'h-full w-full object-cover',
  loading = 'lazy',
  showSeededWatermark = false,
  watermarkPreset = 'lower-third',
  onImageLoad,
  onImageError,
}: EditorialImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 bg-[#EFEAE2] text-[#6E685F] dark:bg-[#17171A] dark:text-[#9A958C] ${className}`}
      >
        <Camera className="h-6 w-6 opacity-50" />
        <span className="max-w-[80%] truncate text-xs">{alt}</span>
      </div>
    );
  }

  return (
    <div className={`relative overflow-hidden bg-[#EFEAE2] dark:bg-[#141416] ${className}`}>
      <img
        src={src}
        alt={alt}
        loading={loading}
        referrerPolicy="no-referrer"
        onLoad={(e) => {
          if (onImageLoad && e.currentTarget.naturalWidth > 0 && e.currentTarget.naturalHeight > 0) {
            onImageLoad(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
          }
        }}
        onError={() => {
          setFailed(true);
          onImageError?.(src);
        }}
        draggable={false}
        className={imgClassName}
      />

      {showSeededWatermark && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 select-none overflow-hidden"
        >
          {watermarkPreset === 'lower-third' && (
            <div className="absolute inset-x-0 bottom-[14%] flex flex-col items-center justify-center px-4 text-center">
              <div className="mb-1.5 h-px w-16 bg-white/40" />
              <span className="font-serif text-base tracking-[0.06em] text-white/70 drop-shadow-[0_1px_6px_rgba(0,0,0,0.55)] sm:text-lg">
                max_with_a_camera
              </span>
            </div>
          )}

          {watermarkPreset === 'centered' && (
            <div className="absolute inset-0 flex items-center justify-center px-4">
              <span className="font-serif text-xl tracking-[0.06em] text-white/55 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)] sm:text-2xl">
                max_with_a_camera
              </span>
            </div>
          )}

          {watermarkPreset === 'diagonal' && (
            <div className="absolute -inset-1/2 flex -rotate-24 flex-wrap items-center justify-center gap-x-12 gap-y-10 opacity-35">
              {Array.from({ length: 12 }).map((_, i) => (
                <span
                  key={i}
                  className="font-sans text-xs font-medium tracking-[0.08em] text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]"
                >
                  max_with_a_camera
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
