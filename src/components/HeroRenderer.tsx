import type { HeroLayout, WatermarkPreset } from '../types';
import { EditorialImage } from './WatermarkFrame';

export interface HeroPhotoItem {
  id: string;
  src: string;
  alt: string;
  isSeeded?: boolean;
}

interface HeroRendererProps {
  title: string;
  clientName: string;
  shootDate: string;
  subtitle?: string;
  layout: HeroLayout;
  heroPhotoIds: string[];
  photos: HeroPhotoItem[];
  showProofWatermark?: boolean;
  watermarkPreset?: WatermarkPreset;
  onSelectPhoto?: (photoId: string) => void;
  onImageError?: (src: string) => void;
}

function formatEditorialDate(dateStr: string): string {
  if (!dateStr) return '';
  const parsed = new Date(`${dateStr}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

export function HeroRenderer({
  title,
  clientName,
  shootDate,
  subtitle,
  layout,
  heroPhotoIds,
  photos,
  showProofWatermark = false,
  watermarkPreset = 'lower-third',
  onSelectPhoto,
  onImageError,
}: HeroRendererProps) {
  const neededCount = layout === 'single' ? 1 : layout === 'split' ? 2 : layout === 'triptych' ? 3 : 4;

  // Resolve configured hero slots first, then backfill from gallery photos so the layout is always balanced
  const resolved: HeroPhotoItem[] = [];
  for (const id of heroPhotoIds) {
    const found = photos.find((p) => p.id === id);
    if (found && !resolved.some((r) => r.id === found.id)) {
      resolved.push(found);
    }
  }
  for (const p of photos) {
    if (resolved.length >= neededCount) break;
    if (!resolved.some((r) => r.id === p.id)) {
      resolved.push(p);
    }
  }

  const formattedDate = formatEditorialDate(shootDate);

  if (resolved.length === 0) {
    return (
      <section className="mx-auto max-w-7xl px-5 pb-8 pt-12 sm:px-8 sm:pt-16">
        <div className="border-b border-[#E6E0D6] pb-10 dark:border-[#26262A]">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
            <span>{clientName}</span>
            {formattedDate && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formattedDate}</span>
              </>
            )}
            {subtitle && (
              <>
                <span aria-hidden="true">·</span>
                <span>{subtitle}</span>
              </>
            )}
          </div>
          <h1 className="mt-3 font-serif text-4xl font-normal tracking-tight text-[#181715] sm:text-6xl dark:text-[#F5F3EE]">
            {title}
          </h1>
        </div>
      </section>
    );
  }

  // 1. Single Full-Bleed Hero
  if (layout === 'single') {
    const hero = resolved[0];
    return (
      <section className="relative w-full overflow-hidden">
        <button
          type="button"
          onClick={() => onSelectPhoto?.(hero.id)}
          className="group relative block h-[64vh] min-h-[400px] max-h-[680px] w-full overflow-hidden text-left focus-visible:outline-2"
        >
          <EditorialImage
            src={hero.src}
            alt={hero.alt}
            loading="eager"
            className="absolute inset-0 h-full w-full"
            imgClassName="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.015]"
            showSeededWatermark={showProofWatermark && Boolean(hero.isSeeded)}
            watermarkPreset={watermarkPreset}
            onImageError={onImageError}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 mx-auto max-w-7xl px-5 pb-10 sm:px-8 sm:pb-14">
            <div className="flex flex-wrap items-center gap-2 text-xs text-white/80">
              <span>{clientName}</span>
              {formattedDate && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formattedDate}</span>
                </>
              )}
              {subtitle && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{subtitle}</span>
                </>
              )}
            </div>
            <h1 className="mt-2.5 max-w-3xl font-serif text-4xl font-normal leading-[1.06] tracking-tight text-white sm:text-6xl">
              {title}
            </h1>
          </div>
        </button>
      </section>
    );
  }

  // 2. Editorial Split (2 Images)
  if (layout === 'split') {
    const [left, right] = [resolved[0], resolved[1] || resolved[0]];
    return (
      <section className="mx-auto max-w-7xl px-5 pb-4 pt-8 sm:px-8 sm:pt-12">
        <div className="relative">
          <div className="grid grid-cols-1 gap-4 overflow-hidden md:h-[500px] md:grid-cols-12">
            <button
              type="button"
              onClick={() => onSelectPhoto?.(left.id)}
              className="group relative block aspect-[4/3] w-full overflow-hidden md:col-span-7 md:aspect-auto md:h-full md:min-h-0"
            >
              <EditorialImage
                src={left.src}
                alt={left.alt}
                loading="eager"
                className="absolute inset-0 h-full w-full"
                imgClassName="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                showSeededWatermark={showProofWatermark && Boolean(left.isSeeded)}
                watermarkPreset={watermarkPreset}
                onImageError={onImageError}
              />
            </button>
            <button
              type="button"
              onClick={() => onSelectPhoto?.(right.id)}
              className="group relative block aspect-[4/3] w-full overflow-hidden md:col-span-5 md:aspect-auto md:h-full md:min-h-0"
            >
              <EditorialImage
                src={right.src}
                alt={right.alt}
                loading="eager"
                className="absolute inset-0 h-full w-full"
                imgClassName="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                showSeededWatermark={showProofWatermark && Boolean(right.isSeeded)}
                watermarkPreset={watermarkPreset}
                onImageError={onImageError}
              />
            </button>
          </div>

          {/* Anchored Frosted Editorial Title Card */}
          <div className="mt-4 md:absolute md:bottom-6 md:left-6 md:z-10 md:mt-0 md:max-w-lg">
            <div className="border border-[#E6E0D6] bg-[#FAF8F5]/92 px-6 py-5 backdrop-blur-md dark:border-[#26262A] dark:bg-[#0B0B0C]/88">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
                <span>{clientName}</span>
                {formattedDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{formattedDate}</span>
                  </>
                )}
                {subtitle && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{subtitle}</span>
                  </>
                )}
              </div>
              <h1 className="mt-2 font-serif text-3xl font-normal leading-tight text-[#181715] sm:text-5xl dark:text-[#F5F3EE]">
                {title}
              </h1>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // 3. Triptych Feature (3 Images: 1 Dominant Left + 2 Stacked Right)
  if (layout === 'triptych') {
    const [main, topRight, bottomRight] = [
      resolved[0],
      resolved[1] || resolved[0],
      resolved[2] || resolved[0],
    ];
    return (
      <section className="mx-auto max-w-7xl px-5 pb-4 pt-8 sm:px-8 sm:pt-12">
        <div className="mb-7 flex flex-col justify-between gap-3 border-b border-[#E6E0D6] pb-6 md:flex-row md:items-end dark:border-[#26262A]">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
              <span>{clientName}</span>
              {formattedDate && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formattedDate}</span>
                </>
              )}
              {subtitle && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{subtitle}</span>
                </>
              )}
            </div>
            <h1 className="mt-2 font-serif text-4xl font-normal leading-[1.08] tracking-tight text-[#181715] sm:text-5xl dark:text-[#F5F3EE]">
              {title}
            </h1>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 overflow-hidden md:h-[520px] md:grid-cols-12">
          <button
            type="button"
            onClick={() => onSelectPhoto?.(main.id)}
            className="group relative block aspect-[4/3] w-full overflow-hidden md:col-span-7 md:aspect-auto md:h-full md:min-h-0"
          >
            <EditorialImage
              src={main.src}
              alt={main.alt}
              loading="eager"
              className="absolute inset-0 h-full w-full"
              imgClassName="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
              showSeededWatermark={showProofWatermark && Boolean(main.isSeeded)}
              watermarkPreset={watermarkPreset}
              onImageError={onImageError}
            />
          </button>

          <div className="grid grid-cols-2 gap-4 overflow-hidden md:col-span-5 md:h-full md:min-h-0 md:grid-cols-1 md:grid-rows-[minmax(0,1fr)_minmax(0,1fr)]">
            <button
              type="button"
              onClick={() => onSelectPhoto?.(topRight.id)}
              className="group relative block aspect-[4/3] w-full overflow-hidden md:aspect-auto md:h-full md:min-h-0"
            >
              <EditorialImage
                src={topRight.src}
                alt={topRight.alt}
                loading="eager"
                className="absolute inset-0 h-full w-full"
                imgClassName="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                showSeededWatermark={showProofWatermark && Boolean(topRight.isSeeded)}
                watermarkPreset={watermarkPreset}
                onImageError={onImageError}
              />
            </button>
            <button
              type="button"
              onClick={() => onSelectPhoto?.(bottomRight.id)}
              className="group relative block aspect-[4/3] w-full overflow-hidden md:aspect-auto md:h-full md:min-h-0"
            >
              <EditorialImage
                src={bottomRight.src}
                alt={bottomRight.alt}
                loading="eager"
                className="absolute inset-0 h-full w-full"
                imgClassName="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                showSeededWatermark={showProofWatermark && Boolean(bottomRight.isSeeded)}
                watermarkPreset={watermarkPreset}
                onImageError={onImageError}
              />
            </button>
          </div>
        </div>
      </section>
    );
  }

  // 4. Quad Mosaic (4 Images + Sleek Editorial Header Banner)
  const quad = [
    resolved[0],
    resolved[1] || resolved[0],
    resolved[2] || resolved[0],
    resolved[3] || resolved[0],
  ];

  return (
    <section className="mx-auto max-w-7xl px-5 pb-4 pt-8 sm:px-8 sm:pt-12">
      <div className="mb-7 flex flex-col items-center text-center">
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
          <span>{clientName}</span>
          {formattedDate && (
            <>
              <span aria-hidden="true">·</span>
              <span>{formattedDate}</span>
            </>
          )}
          {subtitle && (
            <>
              <span aria-hidden="true">·</span>
              <span>{subtitle}</span>
            </>
          )}
        </div>
        <h1 className="mt-2.5 max-w-3xl font-serif text-4xl font-normal leading-[1.08] tracking-tight text-[#181715] sm:text-6xl dark:text-[#F5F3EE]">
          {title}
        </h1>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {quad.map((item, idx) => (
          <button
            key={`${item.id}_${idx}`}
            type="button"
            onClick={() => onSelectPhoto?.(item.id)}
            className="group relative block aspect-[3/4] w-full overflow-hidden"
          >
            <EditorialImage
              src={item.src}
              alt={item.alt}
              loading="eager"
              className="absolute inset-0 h-full w-full"
              imgClassName="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.025]"
              showSeededWatermark={showProofWatermark && Boolean(item.isSeeded)}
              watermarkPreset={watermarkPreset}
              onImageError={onImageError}
            />
          </button>
        ))}
      </div>
    </section>
  );
}
