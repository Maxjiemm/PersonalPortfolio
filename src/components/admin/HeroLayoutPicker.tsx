import type { AdminPhoto, HeroLayout } from '../../types';
import { EditorialImage } from '../WatermarkFrame';

interface HeroLayoutPickerProps {
  layout: HeroLayout;
  heroPhotoIds: string[];
  photos: AdminPhoto[];
  onChangeLayout: (layout: HeroLayout) => void;
  onChangeHeroPhotos: (ids: string[]) => void;
}

const LAYOUT_OPTIONS: Array<{ id: HeroLayout; name: string; slots: number; desc: string }> = [
  { id: 'single', name: 'Single Full-Bleed', slots: 1, desc: '1 large edge-to-edge hero frame' },
  { id: 'split', name: 'Editorial Split', slots: 2, desc: '2 side-by-side frames + frosted card' },
  { id: 'triptych', name: 'Triptych Feature', slots: 3, desc: '1 dominant left + 2 stacked right' },
  { id: 'quad', name: 'Quad Mosaic', slots: 4, desc: '4-frame editorial showcase banner' },
];

function LayoutDiagram({ id, active }: { id: HeroLayout; active: boolean }) {
  const fill = active ? 'bg-[#181715] dark:bg-[#F5F3EE]' : 'bg-[#DCD5CA] dark:bg-[#2E2E35]';

  if (id === 'single') {
    return <div className={`h-11 w-full rounded-[3px] ${fill}`} />;
  }
  if (id === 'split') {
    return (
      <div className="grid h-11 w-full grid-cols-12 gap-1">
        <div className={`col-span-7 rounded-[3px] ${fill}`} />
        <div className={`col-span-5 rounded-[3px] ${fill}`} />
      </div>
    );
  }
  if (id === 'triptych') {
    return (
      <div className="grid h-11 w-full grid-cols-12 gap-1">
        <div className={`col-span-7 rounded-[3px] ${fill}`} />
        <div className="col-span-5 grid grid-rows-2 gap-1">
          <div className={`rounded-[3px] ${fill}`} />
          <div className={`rounded-[3px] ${fill}`} />
        </div>
      </div>
    );
  }
  return (
    <div className="grid h-11 w-full grid-cols-4 gap-1">
      <div className={`rounded-[3px] ${fill}`} />
      <div className={`rounded-[3px] ${fill}`} />
      <div className={`rounded-[3px] ${fill}`} />
      <div className={`rounded-[3px] ${fill}`} />
    </div>
  );
}

export function HeroLayoutPicker({
  layout,
  heroPhotoIds,
  photos,
  onChangeLayout,
  onChangeHeroPhotos,
}: HeroLayoutPickerProps) {
  const activeOption = LAYOUT_OPTIONS.find((o) => o.id === layout) || LAYOUT_OPTIONS[2];
  const slotCount = activeOption.slots;

  const handleAssignSlot = (slotIdx: number, photoId: string) => {
    const next = [...heroPhotoIds];
    while (next.length < slotCount) next.push('');
    next[slotIdx] = photoId;
    onChangeHeroPhotos(next.slice(0, slotCount).filter(Boolean));
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="font-serif text-xl font-medium text-[#181715] dark:text-[#F5F3EE]">Hero Grid Layout</h3>
        <p className="mt-1 text-xs text-[#6E685F] dark:text-[#9A958C]">
          Choose how the top hero displays on both Stage 1 Proofing and Stage 2 Clean Delivery.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {LAYOUT_OPTIONS.map((opt) => {
            const active = layout === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeLayout(opt.id)}
                className={`flex flex-col rounded-lg border p-3.5 text-left transition-colors ${
                  active
                    ? 'border-[#181715] bg-[#F3EFE9] dark:border-[#F5F3EE] dark:bg-[#1C1C20]'
                    : 'border-[#E6E0D6] bg-[#FAF8F5] hover:border-[#181715]/40 dark:border-[#26262A] dark:bg-[#111113] dark:hover:border-[#F5F3EE]/35'
                }`}
              >
                <LayoutDiagram id={opt.id} active={active} />
                <span className="mt-3 text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">{opt.name}</span>
                <span className="mt-0.5 text-[11px] leading-snug text-[#6E685F] dark:text-[#9A958C]">{opt.desc}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Hero Photo Slot Assignments */}
      <div>
        <h4 className="text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
          Assign Uploaded Photos to Hero Slots ({slotCount} {slotCount === 1 ? 'image' : 'images'})
        </h4>
        {photos.length === 0 ? (
          <p className="mt-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
            Upload photographs to this gallery first to assign specific hero frames.
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: slotCount }).map((_, idx) => {
              const selectedId = heroPhotoIds[idx] || photos[idx]?.id || '';
              const selectedPhoto = photos.find((p) => p.id === selectedId) || photos[idx] || null;
              return (
                <div
                  key={idx}
                  className="flex flex-col border border-[#E6E0D6] bg-[#FAF8F5] p-3 dark:border-[#26262A] dark:bg-[#111113]"
                >
                  <span className="text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                    Hero Slot {idx + 1}
                  </span>
                  <div className="mt-2 aspect-[4/3] w-full overflow-hidden">
                    <EditorialImage
                      src={selectedPhoto?.previewUrl || ''}
                      alt={selectedPhoto?.originalFilename || `Slot ${idx + 1}`}
                      className="h-full w-full"
                    />
                  </div>
                  <select
                    value={selectedId}
                    onChange={(e) => handleAssignSlot(idx, e.target.value)}
                    aria-label={`Select photo for hero slot ${idx + 1}`}
                    className="mt-2.5 h-9 w-full rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2 font-mono text-[11px] text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#F5F3EE]"
                  >
                    {photos.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.originalFilename}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
