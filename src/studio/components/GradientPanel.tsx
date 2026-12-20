import { BRAND_SWATCHES } from '../store/editorStore';
import type { GradientDirection, GradientOverlay } from '../store/editorStore';

type GradientSettings = Pick<GradientOverlay, 'direction' | 'opacity' | 'spread' | 'color'>;

interface GradientPanelProps {
  gradients: GradientOverlay[];
  selected: GradientOverlay | null;
  selectedId: string | null;
  selectedCellHasImage: boolean;
  activeSlide: number;
  visible: boolean;
  onAddToCell: () => void;
  onAddToSlide: () => void;
  onAddFree: () => void;
  onSelect: (id: string | null) => void;
  onUpdate: (changes: Partial<GradientSettings>) => void;
  onRemove: () => void;
  onVisibilityChange: (visible: boolean) => void;
}

const DIRECTIONS: Array<{ value: GradientDirection; label: string }> = [
  { value: 'bottom-up', label: 'Bottom up' },
  { value: 'top-down', label: 'Top down' },
  { value: 'left-to-right', label: 'Left to right' },
  { value: 'right-to-left', label: 'Right to left' },
  { value: 'full-dim', label: 'Full dim' },
];

const OPPOSITE_DIRECTION: Partial<Record<GradientDirection, GradientDirection>> = {
  'bottom-up': 'top-down',
  'top-down': 'bottom-up',
  'left-to-right': 'right-to-left',
  'right-to-left': 'left-to-right',
};

function getGradientLabel(gradient: GradientOverlay): string {
  if (gradient.target.type === 'free') return 'Free strip gradient';
  const slideNumber = gradient.target.slideIndex + 1;
  return gradient.target.type === 'cell'
    ? `Cell · slide ${slideNumber}`
    : `Slide ${slideNumber}`;
}

export function GradientPanel({
  gradients,
  selected,
  selectedId,
  selectedCellHasImage,
  activeSlide,
  visible,
  onAddToCell,
  onAddToSlide,
  onAddFree,
  onSelect,
  onUpdate,
  onRemove,
  onVisibilityChange,
}: GradientPanelProps) {
  const opacityPercent = selected ? Math.round(selected.opacity * 100) : 50;
  const spreadPercent = selected ? Math.round(selected.spread * 100) : 50;
  const selectedColor = selected?.color ?? '#000000';

  return (
    <section className="gradient-panel" aria-label="Gradient overlays">
      <div className="gradient-panel-heading">
        <div>
          <span className="control-label">Gradient overlays</span>
          <span className="gradient-panel-description">
            Fade images for readable text, with text always above.
          </span>
        </div>
        <button
          type="button"
          className={`button gradient-visibility${visible ? '' : ' is-hidden'}`}
          aria-pressed={visible}
          onClick={() => onVisibilityChange(!visible)}
        >
          {visible ? 'Hide gradients' : 'Show gradients'}
        </button>
      </div>

      <div className="gradient-add-actions">
        <button
          type="button"
          className="button button-primary"
          onClick={onAddToCell}
          disabled={!selectedCellHasImage}
          title={selectedCellHasImage ? 'Add to the selected image cell' : 'Select a filled image cell first'}
        >
          Add to selected cell
        </button>
        <button type="button" className="button" onClick={onAddToSlide}>
          Add to slide {String(activeSlide + 1).padStart(2, '0')}
        </button>
        <button type="button" className="button" onClick={onAddFree}>
          Add free gradient across strip
        </button>
      </div>

      <label className="gradient-layer-select">
        <span className="control-label">Edit layer</span>
        <select
          aria-label="Select gradient layer"
          value={selectedId ?? ''}
          onChange={(event) => onSelect(event.target.value || null)}
        >
          <option value="">No gradient selected</option>
          {gradients.map((gradient) => (
            <option key={gradient.id} value={gradient.id}>
              {getGradientLabel(gradient)} · {gradient.id.slice(0, 6)}
            </option>
          ))}
        </select>
      </label>

      {selected && (
        <div className="gradient-settings">
          <div className="gradient-direction-setting">
            <span className="control-label">Preset</span>
            <div className="gradient-direction-list" role="group" aria-label="Gradient direction">
              {DIRECTIONS.map((direction) => (
                <button
                  type="button"
                  key={direction.value}
                  className={`button${selected.direction === direction.value ? ' is-active' : ''}`}
                  aria-pressed={selected.direction === direction.value}
                  onClick={() => onUpdate({ direction: direction.value })}
                >
                  {direction.label}
                </button>
              ))}
            </div>
          </div>

          <label className="gradient-slider">
            <span>
              <span className="control-label">Opacity</span>
              <b>{opacityPercent}%</b>
            </span>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              aria-label={`Gradient opacity ${opacityPercent}%`}
              value={opacityPercent}
              onChange={(event) =>
                onUpdate({ opacity: Number(event.target.value) / 100 })
              }
            />
          </label>

          <label className="gradient-slider">
            <span>
              <span className="control-label">Size / spread</span>
              <b>{spreadPercent}%</b>
            </span>
            <input
              type="range"
              min="5"
              max="100"
              step="1"
              aria-label={`Gradient size ${spreadPercent}%`}
              value={spreadPercent}
              disabled={selected.direction === 'full-dim'}
              onChange={(event) =>
                onUpdate({ spread: Number(event.target.value) / 100 })
              }
            />
          </label>

          <div className="gradient-color-setting">
            <span className="control-label">Color</span>
            <div className="swatch-list" role="group" aria-label="Gradient color">
              {BRAND_SWATCHES.map((swatch) => (
                <button
                  type="button"
                  key={swatch.value}
                  className={`swatch${selectedColor.toLowerCase() === swatch.value ? ' is-selected' : ''}`}
                  title={swatch.name}
                  aria-label={swatch.name}
                  aria-pressed={selectedColor.toLowerCase() === swatch.value}
                  style={{ backgroundColor: swatch.value }}
                  onClick={() => onUpdate({ color: swatch.value })}
                />
              ))}
              <label className="custom-color" title="Choose a custom gradient color">
                <input
                  type="color"
                  aria-label="Choose a custom gradient color"
                  value={selectedColor}
                  onChange={(event) => onUpdate({ color: event.target.value })}
                />
                <span>+</span>
              </label>
            </div>
          </div>

          <div className="gradient-layer-actions">
            <button
              type="button"
              className="button"
              disabled={!OPPOSITE_DIRECTION[selected.direction]}
              onClick={() => {
                const direction = OPPOSITE_DIRECTION[selected.direction];
                if (direction) onUpdate({ direction });
              }}
            >
              Flip direction
            </button>
            <button
              type="button"
              className="button button-danger"
              aria-label="Remove gradient"
              onClick={onRemove}
            >
              Remove gradient
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
