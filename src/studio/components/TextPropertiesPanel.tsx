import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowUpToLine,
  Copy,
  Trash2,
} from 'lucide-react';
import {
  BRAND_SWATCHES,
  IDE_FONT_FAMILIES,
  PERSONAL_FONT_FAMILIES,
} from '../store/editorStore';
import type {
  TextAlignment,
  TextElement,
  TextFontFamily,
  TextPreset,
  TextWeight,
} from '../store/editorStore';
import { ensureFontLoaded } from '../utils/fontLoader';

interface TextPropertiesPanelProps {
  selected: TextElement | null;
  pendingPreset: TextPreset | null;
  editing: boolean;
  isPersonalMode?: boolean;
  onChoosePreset: (preset: TextPreset) => void;
  onUpdate: (changes: Partial<Omit<TextElement, 'id'>>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onLayerOrder: (order: 'front' | 'back') => void;
}

const FONT_GROUPS: ReadonlyArray<{ label: string; families: readonly TextFontFamily[] }> = [
  { label: 'IDE', families: IDE_FONT_FAMILIES },
  { label: 'Personal', families: PERSONAL_FONT_FAMILIES },
];
const FONT_WEIGHTS: TextWeight[] = [400, 500, 600, 700];
const ALIGNMENTS: Array<{ value: TextAlignment; label: string; icon: typeof AlignLeft }> = [
  { value: 'left', label: 'Align left', icon: AlignLeft },
  { value: 'center', label: 'Align center', icon: AlignCenter },
  { value: 'right', label: 'Align right', icon: AlignRight },
];

export function TextPropertiesPanel({
  selected,
  pendingPreset,
  editing,
  isPersonalMode = false,
  onChoosePreset,
  onUpdate,
  onDuplicate,
  onDelete,
  onLayerOrder,
}: TextPropertiesPanelProps) {
  const propertiesEnabled = Boolean(selected) && !editing;

  return (
    <section
      className={`text-properties-panel${selected ? ' is-selected' : ''}${editing ? ' is-editing' : ''}`}
      aria-label="Text tools and properties"
    >
      <div className="text-tool-buttons">
        <span className="control-label">Add text</span>
        <button
          type="button"
          className={`button button-secondary${pendingPreset === 'title' ? ' is-active' : ''}`}
          aria-pressed={pendingPreset === 'title'}
          onClick={() => onChoosePreset('title')}
        >
          Add Title
        </button>
        <button
          type="button"
          className={`button button-secondary${pendingPreset === 'body' ? ' is-active' : ''}`}
          aria-pressed={pendingPreset === 'body'}
          onClick={() => onChoosePreset('body')}
        >
          Add Body
        </button>
        {isPersonalMode && (
          <button
            type="button"
            className={`button button-secondary${pendingPreset === 'minecraft-tag' ? ' is-active' : ''}`}
            aria-pressed={pendingPreset === 'minecraft-tag'}
            onClick={() => onChoosePreset('minecraft-tag')}
            title="Place an authentic Minecraft username nametag with 3D perspective"
          >
            Add Minecraft Tag
          </button>
        )}
        {pendingPreset && <span className="text-placement-hint">Click the canvas to place text</span>}
      </div>

      {propertiesEnabled && selected && (
        <div className="text-properties">
          {selected.tagStyle === 'minecraft' && (
            <div className="text-property-row" style={{ flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="control-label">Minecraft Tag · 3D Perspective</span>
                <button
                  type="button"
                  className="btn btn-quiet btn-xs"
                  onClick={() => onUpdate({ perspectiveYaw: 0, perspectivePitch: 0, rotation: 0 })}
                >
                  Reset
                </button>
              </div>
              <label className="text-property">
                <span className="control-label">Turn (Yaw) <b>{Math.round(selected.perspectiveYaw ?? 0)}°</b></span>
                <input
                  type="range"
                  min="-60"
                  max="60"
                  value={selected.perspectiveYaw ?? 0}
                  onChange={(event) => onUpdate({ perspectiveYaw: Number(event.target.value) })}
                />
              </label>
              <label className="text-property">
                <span className="control-label">Tilt (Pitch) <b>{Math.round(selected.perspectivePitch ?? 0)}°</b></span>
                <input
                  type="range"
                  min="-45"
                  max="45"
                  value={selected.perspectivePitch ?? 0}
                  onChange={(event) => onUpdate({ perspectivePitch: Number(event.target.value) })}
                />
              </label>
              <span className="frame-hint">
                Drag the green 3D handle on the canvas to angle the nametag toward the viewer.
              </span>
            </div>
          )}
          <div className="text-property-row text-property-primary">
            <label className="text-property">
              <span className="control-label">Font</span>
              <select
                value={selected.fontFamily}
                onChange={(event) => {
                  const fontFamily = event.target.value as TextFontFamily;
                  void ensureFontLoaded(fontFamily, selected.fontWeight);
                  onUpdate({ fontFamily });
                }}
              >
                {FONT_GROUPS.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.families.map((family) => (
                      <option key={family} value={family} style={{ fontFamily: `"${family}", sans-serif` }}>
                        {family}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="text-property text-size-control">
              <span className="control-label">Size <b>{selected.fontSize}px</b></span>
              <input
                type="range"
                min="16"
                max="220"
                value={selected.fontSize}
                onChange={(event) => onUpdate({ fontSize: Number(event.target.value) })}
              />
            </label>
            <label className="text-property">
              <span className="control-label">Weight</span>
              <select
                value={selected.fontWeight}
                onChange={(event) => onUpdate({ fontWeight: Number(event.target.value) as TextWeight })}
              >
                {FONT_WEIGHTS.map((weight) => <option key={weight} value={weight}>{weight}</option>)}
              </select>
            </label>
            <div className="text-property">
              <span className="control-label">Align</span>
              <div className="text-align-buttons" role="group" aria-label="Text alignment">
                {ALIGNMENTS.map(({ value, label, icon: Icon }) => (
                  <button
                    type="button"
                    key={value}
                    className={selected.align === value ? 'is-active' : ''}
                    aria-label={label}
                    aria-pressed={selected.align === value}
                    onClick={() => onUpdate({ align: value })}
                  >
                    <Icon size={14} />
                  </button>
                ))}
              </div>
            </div>
            <div className="text-property text-color-property">
              <span className="control-label">Color</span>
              <div className="text-color-swatches" role="group" aria-label="Text color">
                {BRAND_SWATCHES.map((swatch) => (
                  <button
                    type="button"
                    key={swatch.value}
                    className={`swatch${selected.fill === swatch.value ? ' is-selected' : ''}`}
                    style={{ backgroundColor: swatch.value }}
                    title={swatch.name}
                    aria-label={swatch.name}
                    aria-pressed={selected.fill === swatch.value}
                    onClick={() => onUpdate({ fill: swatch.value })}
                  />
                ))}
                <label className="custom-color text-custom-color" title="Choose a custom text color">
                  <input
                    type="color"
                    aria-label="Choose a custom text color"
                    value={selected.fill}
                    onChange={(event) => onUpdate({ fill: event.target.value })}
                  />
                  <span>+</span>
                </label>
              </div>
            </div>
          </div>

          <div className="text-property-row text-property-secondary">
            <label className="text-property">
              <span className="control-label">Letter spacing <b>{selected.letterSpacing}px</b></span>
              <input
                type="range"
                min="-5"
                max="30"
                step="0.5"
                value={selected.letterSpacing}
                onChange={(event) => onUpdate({ letterSpacing: Number(event.target.value) })}
              />
            </label>
            <label className="text-property">
              <span className="control-label">Line height <b>{selected.lineHeight.toFixed(2)}</b></span>
              <input
                type="range"
                min="0.8"
                max="2"
                step="0.05"
                value={selected.lineHeight}
                onChange={(event) => onUpdate({ lineHeight: Number(event.target.value) })}
              />
            </label>
            <label className="text-property">
              <span className="control-label">Opacity <b>{Math.round(selected.opacity * 100)}%</b></span>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={selected.opacity}
                onChange={(event) => onUpdate({ opacity: Number(event.target.value) })}
              />
            </label>
            <label className="text-option">
              <input
                type="checkbox"
                checked={selected.uppercase}
                onChange={(event) => onUpdate({ uppercase: event.target.checked })}
              />
              <span>Uppercase</span>
            </label>
            <label className="text-option">
              <input
                type="checkbox"
                checked={selected.shadow}
                onChange={(event) => onUpdate({ shadow: event.target.checked })}
              />
              <span>Text shadow</span>
            </label>
            {selected.shadow && (
              <>
                <label className="text-property shadow-control">
                  <span className="control-label">Blur <b>{selected.shadowBlur}px</b></span>
                  <input
                    type="range"
                    min="0"
                    max="32"
                    value={selected.shadowBlur}
                    onChange={(event) => onUpdate({ shadowBlur: Number(event.target.value) })}
                  />
                </label>
                <label className="text-property shadow-control">
                  <span className="control-label">Shadow opacity <b>{Math.round(selected.shadowOpacity * 100)}%</b></span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={selected.shadowOpacity}
                    onChange={(event) => onUpdate({ shadowOpacity: Number(event.target.value) })}
                  />
                </label>
              </>
            )}
          </div>

          <div className="text-layer-actions">
            <button type="button" className="icon-button" aria-label="Bring text to front" title="Bring to front" onClick={() => onLayerOrder('front')}>
              <ArrowUpToLine size={14} />
            </button>
            <button type="button" className="icon-button" aria-label="Send text to back" title="Send to back" onClick={() => onLayerOrder('back')}>
              <ArrowDownToLine size={14} />
            </button>
            <button type="button" className="icon-button" aria-label="Duplicate text" title="Duplicate (Ctrl+D)" onClick={onDuplicate}>
              <Copy size={14} />
            </button>
            <button type="button" className="icon-button text-delete-button" aria-label="Delete text" title="Delete text" onClick={onDelete}>
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
