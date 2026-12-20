import { BRAND_SWATCHES } from '../store/editorStore';
import type {
  SlideNumberMode,
  SlideNumberOverride,
  SlideNumberSettings,
} from '../store/editorStore';

interface SlideNumberPanelProps {
  activeSlide: number;
  settings: SlideNumberSettings;
  override: SlideNumberOverride;
  onUpdate: (changes: Partial<SlideNumberSettings>) => void;
  onOverrideChange: (override: SlideNumberOverride) => void;
}

const MODES: Array<{ value: SlideNumberMode; label: string }> = [
  { value: 'both', label: 'Number + arrow' },
  { value: 'number', label: 'Number only' },
  { value: 'arrow', label: 'Arrow only' },
];

export function SlideNumberPanel({
  activeSlide,
  settings,
  override,
  onUpdate,
  onOverrideChange,
}: SlideNumberPanelProps) {
  return (
    <section className="slide-number-panel" aria-label="Slide number and arrow settings">
      <div className="slide-number-panel-heading">
        <div>
          <span className="control-label">Brand element</span>
          <strong>Slide number + arrow</strong>
        </div>
        <label className="slide-number-toggle">
          <input
            type="checkbox"
            aria-label="Show slide number + arrow"
            checked={settings.enabled}
            onChange={(event) => onUpdate({ enabled: event.target.checked })}
          />
          <span>Show on all slides</span>
        </label>
      </div>

      <div className="slide-number-settings">
        <label className="slide-number-property slide-number-override">
          <span className="control-label">Active slide override</span>
          <select
            aria-label={`Slide ${String(activeSlide + 1).padStart(2, '0')} number visibility`}
            value={override}
            onChange={(event) =>
              onOverrideChange(event.target.value as SlideNumberOverride)
            }
          >
            <option value="follow">Follow global</option>
            <option value="on">Force on</option>
            <option value="off">Force off</option>
          </select>
        </label>

        <div className="slide-number-color">
          <span className="control-label">Color</span>
          <div className="swatch-list" role="group" aria-label="Slide number color">
            {BRAND_SWATCHES.map((swatch) => (
              <button
                type="button"
                key={swatch.value}
                className={`swatch${settings.color.toLowerCase() === swatch.value ? ' is-selected' : ''}`}
                title={swatch.name}
                aria-label={swatch.name}
                aria-pressed={settings.color.toLowerCase() === swatch.value}
                style={{ backgroundColor: swatch.value }}
                onClick={() => onUpdate({ color: swatch.value })}
              />
            ))}
            <label className="custom-color" title="Choose a custom slide number color">
              <input
                type="color"
                aria-label="Choose a custom slide number color"
                value={settings.color}
                onChange={(event) => onUpdate({ color: event.target.value })}
              />
              <span>+</span>
            </label>
          </div>
        </div>

        <label className="slide-number-property">
          <span className="control-label">Display</span>
          <select
            aria-label="Slide number display mode"
            value={settings.mode}
            onChange={(event) =>
              onUpdate({ mode: event.target.value as SlideNumberMode })
            }
          >
            {MODES.map((mode) => (
              <option key={mode.value} value={mode.value}>{mode.label}</option>
            ))}
          </select>
        </label>

        <label className="slide-number-property">
          <span className="control-label">
            Size <b>{settings.size.toFixed(2)}×</b>
          </span>
          <input
            type="range"
            min="0.6"
            max="2"
            step="0.05"
            aria-label={`Slide number size ${settings.size.toFixed(2)}x`}
            value={settings.size}
            onChange={(event) => onUpdate({ size: Number(event.target.value) })}
          />
        </label>

        <label className="slide-number-property">
          <span className="control-label">
            Right margin <b>{settings.margin}px</b>
          </span>
          <input
            type="range"
            min="40"
            max="260"
            step="2"
            aria-label={`Slide number right margin ${settings.margin}px`}
            value={settings.margin}
            onChange={(event) => onUpdate({ margin: Number(event.target.value) })}
          />
        </label>

        <label className="slide-number-property">
          <span className="control-label">
            Arrow length <b>{settings.arrowLength}px</b>
          </span>
          <input
            type="range"
            min="30"
            max="260"
            step="2"
            aria-label={`Arrow length ${settings.arrowLength}px`}
            value={settings.arrowLength}
            disabled={settings.mode === 'number'}
            onChange={(event) =>
              onUpdate({ arrowLength: Number(event.target.value) })
            }
          />
        </label>

        <label className="slide-number-property">
          <span className="control-label">
            Line thickness <b>{settings.lineThickness}px</b>
          </span>
          <input
            type="range"
            min="1"
            max="8"
            step="1"
            aria-label={`Arrow line thickness ${settings.lineThickness}px`}
            value={settings.lineThickness}
            disabled={settings.mode === 'number'}
            onChange={(event) =>
              onUpdate({ lineThickness: Number(event.target.value) })
            }
          />
        </label>

        <label className="slide-number-property">
          <span className="control-label">Start number</span>
          <input
            type="number"
            min="0"
            max="99"
            step="1"
            aria-label="Slide number start"
            value={settings.startNumber}
            onChange={(event) =>
              onUpdate({
                startNumber: Math.max(0, Math.min(99, Number(event.target.value) || 0)),
              })
            }
          />
        </label>

        <div className="slide-number-endpoint-options" role="group" aria-label="First and last slide visibility">
          <label className="slide-number-checkbox">
            <input
              type="checkbox"
              aria-label="Hide number on first slide"
              checked={settings.hideNumberOnFirst}
              onChange={(event) =>
                onUpdate({ hideNumberOnFirst: event.target.checked })
              }
            />
            <span>Hide number on first slide</span>
          </label>
          <label className="slide-number-checkbox">
            <input
              type="checkbox"
              aria-label="Hide arrow on first slide"
              checked={settings.hideArrowOnFirst}
              onChange={(event) =>
                onUpdate({ hideArrowOnFirst: event.target.checked })
              }
            />
            <span>Hide arrow on first slide</span>
          </label>
          <label className="slide-number-checkbox">
            <input
              type="checkbox"
              aria-label="Hide number on last slide"
              checked={settings.hideNumberOnLast}
              onChange={(event) =>
                onUpdate({ hideNumberOnLast: event.target.checked })
              }
            />
            <span>Hide number on last slide</span>
          </label>
          <label className="slide-number-checkbox">
            <input
              type="checkbox"
              aria-label="Hide arrow on last slide"
              checked={settings.hideArrowOnLast}
              onChange={(event) =>
                onUpdate({ hideArrowOnLast: event.target.checked })
              }
            />
            <span>Hide arrow on last slide</span>
          </label>
        </div>
      </div>
    </section>
  );
}
