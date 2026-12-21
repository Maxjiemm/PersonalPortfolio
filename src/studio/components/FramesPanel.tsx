import {
  ArrowDownToLine,
  ArrowUpToLine,
  Copy,
  ImagePlus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { CreativeFrame } from '../store/editorStore';
import {
  CREATIVE_FRAMES,
  getCreativeFrameDefinition,
  type CreativeFrameKind,
} from '../templates/creativeFrames';
import type { PhotoAsset } from './PhotoTray';

interface FramesPanelProps {
  frames: CreativeFrame[];
  selected: CreativeFrame | null;
  photos: PhotoAsset[];
  onAddFrame: (kind: CreativeFrameKind) => void;
  onSelectFrame: (id: string) => void;
  onPickSlotPhoto: (frameId: string, slotId: string) => void;
  onClearSlotPhoto: (frameId: string, slotId: string) => void;
  onAutoFillSlots: (frameId: string) => void;
  onUpdateText: (frameId: string, key: string, value: string) => void;
  onUpdateMeta: (frameId: string, key: string, value: number) => void;
  onUpdateFrame: (frameId: string, changes: Partial<Omit<CreativeFrame, 'id' | 'kind'>>) => void;
  onDuplicate: (frameId: string) => void;
  onDelete: (frameId: string) => void;
  onLayerOrder: (frameId: string, order: 'front' | 'back') => void;
}

export function FrameMiniPreview({ kind }: { kind: CreativeFrameKind }) {
  switch (kind) {
    case 'polaroid-single':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="14" y="6" width="36" height="52" rx="1.5" fill="#fafaf8" stroke="currentColor" strokeOpacity="0.2" />
          <rect x="18" y="10" width="28" height="34" fill="currentColor" fillOpacity="0.22" />
          <circle cx="32" cy="27" r="4.5" fill="currentColor" fillOpacity="0.45" />
        </svg>
      );
    case 'airdrop':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="12" y="6" width="40" height="52" rx="6" fill="#f8f8fa" stroke="currentColor" strokeOpacity="0.2" />
          <rect x="22" y="10" width="20" height="3" rx="1.5" fill="#181715" fillOpacity="0.7" />
          <rect x="12" y="18" width="40" height="29" fill="currentColor" fillOpacity="0.22" />
          <line x1="12" y1="47" x2="52" y2="47" stroke="#d1d5db" strokeWidth="1" />
          <line x1="32" y1="47" x2="32" y2="58" stroke="#d1d5db" strokeWidth="1" />
          <rect x="16" y="51" width="12" height="2.5" rx="1" fill="#007aff" />
          <rect x="36" y="51" width="12" height="2.5" rx="1" fill="#007aff" />
        </svg>
      );
    case 'music-player':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="14" y="5" width="36" height="54" rx="7" fill="#525257" />
          <rect x="18" y="9" width="28" height="26" rx="3" fill="#c4c4c7" />
          <rect x="18" y="40" width="28" height="2" rx="1" fill="#ffffff" fillOpacity="0.4" />
          <rect x="18" y="40" width="18" height="2" rx="1" fill="#ffffff" />
          <circle cx="32" cy="49" r="5" fill="#ffffff" />
        </svg>
      );
    case 'captcha':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="12" y="5" width="40" height="54" rx="2" fill="#ffffff" stroke="currentColor" strokeOpacity="0.2" />
          <rect x="14" y="7" width="36" height="12" fill="#1a73e8" />
          {[0, 1, 2].map((r) =>
            [0, 1, 2].map((c) => (
              <rect
                key={`${r}-${c}`}
                x={15 + c * 11.8}
                y={21 + r * 10}
                width="10.2"
                height="8.6"
                fill="currentColor"
                fillOpacity="0.24"
              />
            )),
          )}
          <rect x="37" y="52.5" width="12" height="4.5" rx="1" fill="#1a73e8" />
        </svg>
      );
    case 'incoming-call':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="4" y="21" width="56" height="22" rx="11" fill="#111113" />
          <circle cx="15" cy="32" r="6.5" fill="#bdbdc0" />
          <rect x="24" y="28" width="14" height="3" rx="1.5" fill="#ffffff" />
          <rect x="24" y="33.5" width="9" height="2" rx="1" fill="#9ca3af" />
          <circle cx="44.5" cy="32" r="4.5" fill="#ff3b30" />
          <circle cx="54" cy="32" r="4.5" fill="#34c759" />
        </svg>
      );
    case 'polaroid-stack':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <g transform="rotate(10 38 18)">
            <rect x="24" y="6" width="22" height="24" fill="#fafaf8" stroke="currentColor" strokeOpacity="0.25" />
            <rect x="26.5" y="8.5" width="17" height="16" fill="currentColor" fillOpacity="0.22" />
          </g>
          <g transform="rotate(-11 24 30)">
            <rect x="13" y="18" width="22" height="24" fill="#fafaf8" stroke="currentColor" strokeOpacity="0.25" />
            <rect x="15.5" y="20.5" width="17" height="16" fill="currentColor" fillOpacity="0.24" />
          </g>
          <g transform="rotate(9 39 42)">
            <rect x="26" y="31" width="22" height="24" fill="#fafaf8" stroke="currentColor" strokeOpacity="0.25" />
            <rect x="28.5" y="33.5" width="17" height="16" fill="currentColor" fillOpacity="0.26" />
          </g>
        </svg>
      );
    case 'polaroid-cluster':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <g transform="rotate(-20 38 18)">
            <rect x="28" y="8" width="22" height="18" fill="#fafaf8" stroke="currentColor" strokeOpacity="0.25" />
            <rect x="30" y="10" width="18" height="11" fill="currentColor" fillOpacity="0.2" />
          </g>
          <g transform="rotate(16 24 28)">
            <rect x="11" y="17" width="22" height="19" fill="#fafaf8" stroke="currentColor" strokeOpacity="0.25" />
            <rect x="13" y="19" width="18" height="12" fill="currentColor" fillOpacity="0.24" />
          </g>
          <g transform="rotate(-8 34 42)">
            <rect x="23" y="31" width="24" height="24" fill="#fafaf8" stroke="currentColor" strokeOpacity="0.25" />
            <rect x="25.5" y="33.5" width="19" height="16" fill="currentColor" fillOpacity="0.28" />
          </g>
        </svg>
      );
    case 'camera-viewfinder':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="15" y="5" width="34" height="54" rx="2" fill="#2e2e30" />
          <rect x="15" y="11" width="34" height="36" fill="#bdbdc0" />
          <line x1="26.3" y1="11" x2="26.3" y2="47" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="0.8" />
          <line x1="37.6" y1="11" x2="37.6" y2="47" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="0.8" />
          <line x1="15" y1="23" x2="49" y2="23" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="0.8" />
          <line x1="15" y1="35" x2="49" y2="35" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="0.8" />
          <circle cx="32" cy="53" r="4" fill="#ffffff" />
        </svg>
      );
    case 'film-strip':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="4" y="16" width="56" height="32" rx="2" fill="#18181b" />
          {[7, 15, 23, 31, 39, 47, 55].map((x) => (
            <g key={x}>
              <rect x={x} y="18.5" width="3.5" height="2.5" rx="0.5" fill="#f4f2ee" />
              <rect x={x} y="43" width="3.5" height="2.5" rx="0.5" fill="#f4f2ee" />
            </g>
          ))}
          <rect x="7" y="23.5" width="15" height="17" rx="1" fill="#9ca3af" />
          <rect x="24.5" y="23.5" width="15" height="17" rx="1" fill="#9ca3af" />
          <rect x="42" y="23.5" width="15" height="17" rx="1" fill="#9ca3af" />
        </svg>
      );
    case 'imessage-notif':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="5" y="22" width="54" height="20" rx="8" fill="#f8f8fa" stroke="currentColor" strokeOpacity="0.2" />
          <circle cx="15" cy="32" r="5.5" fill="currentColor" fillOpacity="0.28" />
          <rect x="24" y="27.5" width="16" height="3" rx="1.5" fill="#181715" fillOpacity="0.75" />
          <rect x="24" y="33" width="28" height="2.5" rx="1" fill="#6b7280" fillOpacity="0.65" />
        </svg>
      );
    case 'retro-window':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="7" y="10" width="50" height="44" rx="4" fill="#f3f2ef" stroke="currentColor" strokeOpacity="0.25" />
          <rect x="7" y="10" width="50" height="10" rx="4" fill="#e5e3dd" />
          <circle cx="13" cy="15" r="1.8" fill="#ff5f57" />
          <circle cx="18.5" cy="15" r="1.8" fill="#febc2e" />
          <circle cx="24" cy="15" r="1.8" fill="#28c840" />
          <rect x="10" y="22.5" width="44" height="28.5" rx="1.5" fill="currentColor" fillOpacity="0.22" />
        </svg>
      );
    case 'boarding-pass':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="13" y="5" width="38" height="54" rx="5" fill="#fbf9f4" stroke="currentColor" strokeOpacity="0.22" />
          <rect x="18" y="10" width="22" height="4" rx="1" fill="#181715" fillOpacity="0.8" />
          <rect x="18" y="19" width="28" height="24" rx="2" fill="currentColor" fillOpacity="0.24" />
          <line x1="16" y1="47" x2="48" y2="47" stroke="#cfc9be" strokeDasharray="3 2" />
          <rect x="18" y="51" width="28" height="4.5" fill="#181715" fillOpacity="0.7" />
        </svg>
      );
    case 'postage-stamp':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="12" y="7" width="40" height="50" fill="#fcfbf8" stroke="currentColor" strokeOpacity="0.3" strokeDasharray="2.5 2" />
          <rect x="17" y="12" width="30" height="32" fill="currentColor" fillOpacity="0.24" />
          <rect x="17" y="48" width="18" height="3" rx="1" fill="#2b2824" fillOpacity="0.7" />
          <rect x="40" y="47.5" width="7" height="3.5" rx="1" fill="#2b2824" fillOpacity="0.7" />
        </svg>
      );
    case 'vinyl-sleeve':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <circle cx="42" cy="32" r="17" fill="#18181b" />
          <circle cx="42" cy="32" r="6" fill="#d97757" />
          <circle cx="42" cy="32" r="1.5" fill="#ffffff" />
          <rect x="6" y="14" width="36" height="36" rx="2" fill="#bdbdc0" stroke="currentColor" strokeOpacity="0.2" />
        </svg>
      );
    case 'minecraft-armor':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          <rect x="22" y="4" width="20" height="56" fill="#c6c6c6" stroke="#111111" strokeWidth="1.5" />
          {[0, 1, 2, 3].map((i) => (
            <g key={i}>
              <rect x="25.5" y={7.5 + i * 12.6} width="13" height="11" fill="#8b8b8b" stroke="#373737" strokeWidth="0.9" />
              <line x1="25.5" y1={18.5 + i * 12.6} x2="38.5" y2={18.5 + i * 12.6} stroke="#ffffff" strokeWidth="0.9" />
              <line x1="38.5" y1={7.5 + i * 12.6} x2="38.5" y2={18.5 + i * 12.6} stroke="#ffffff" strokeWidth="0.9" />
            </g>
          ))}
        </svg>
      );
    case 'minecraft-hotbar':
      return (
        <svg viewBox="0 0 64 64" className="frame-mini-svg" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <rect key={`h-${i}`} x={5 + i * 4.6} y="19" width="3.6" height="3.6" rx="0.5" fill="#ff1313" />
          ))}
          {[0, 1, 2, 3, 4].map((i) => (
            <rect key={`f-${i}`} x={36 + i * 4.6} y="19" width="3.6" height="3.6" rx="0.5" fill="#c97a3d" />
          ))}
          <rect x="5" y="25" width="54" height="3" fill="#1e241b" stroke="#111111" strokeWidth="0.6" />
          <rect x="5.5" y="25.5" width="22" height="2" fill="#80ff20" />
          <rect x="4" y="31" width="56" height="11" fill="#c6c6c6" stroke="#1f1f1f" strokeWidth="1" />
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <rect
              key={`s-${i}`}
              x={5.6 + i * 5.95}
              y="32.6"
              width="5"
              height="7.8"
              fill="#8b8b8b"
              stroke={i === 0 ? '#ffffff' : '#373737'}
              strokeWidth={i === 0 ? '1' : '0.6'}
            />
          ))}
        </svg>
      );
  }
}

export function FramesPanel({
  frames,
  selected,
  photos,
  onAddFrame,
  onSelectFrame,
  onPickSlotPhoto,
  onClearSlotPhoto,
  onAutoFillSlots,
  onUpdateText,
  onUpdateMeta,
  onUpdateFrame,
  onDuplicate,
  onDelete,
  onLayerOrder,
}: FramesPanelProps) {
  const scrlFrames = CREATIVE_FRAMES.filter((item) => item.category === 'scrl');
  const creativeFrames = CREATIVE_FRAMES.filter((item) => item.category === 'creative');
  const selectedDef = selected ? getCreativeFrameDefinition(selected.kind) : null;
  const photosById = new Map(photos.map((photo) => [photo.id, photo]));

  return (
    <div className="frames-panel">
      {selected && selectedDef && (
        <section className="group frame-inspector" aria-label="Selected frame properties">
          <div className="group-head">
            <h3>{selectedDef.name}</h3>
            <span className="muted">{Math.round(selected.width)} × {Math.round(selected.height)}</span>
          </div>

          {selectedDef.freeAspectResize && (
            <p className="frame-hint">
              Drag any corner or edge on the canvas to freely adjust size and aspect ratio.
            </p>
          )}

          {selected.kind === 'minecraft-hotbar' && (() => {
            const hearts = Math.max(0, Math.min(20, Math.round(selected.meta?.hearts ?? 20)));
            const hunger = Math.max(0, Math.min(20, Math.round(selected.meta?.hunger ?? 20)));
            const xpProgress = Math.max(0, Math.min(100, Math.round(selected.meta?.xpProgress ?? 35)));
            const selectedSlot = Math.max(0, Math.min(9, Math.round(selected.meta?.selectedSlot ?? 1)));
            return (
              <div className="frame-text-fields">
                <label className="range-control">
                  <span>Hearts <b>{(hearts / 2).toFixed(hearts % 2 ? 1 : 0)} / 10</b></span>
                  <input
                    type="range"
                    min="0"
                    max="20"
                    step="1"
                    value={hearts}
                    onChange={(event) => onUpdateMeta(selected.id, 'hearts', Number(event.target.value))}
                  />
                </label>
                <label className="range-control">
                  <span>Hunger <b>{(hunger / 2).toFixed(hunger % 2 ? 1 : 0)} / 10</b></span>
                  <input
                    type="range"
                    min="0"
                    max="20"
                    step="1"
                    value={hunger}
                    onChange={(event) => onUpdateMeta(selected.id, 'hunger', Number(event.target.value))}
                  />
                </label>
                <label className="range-control">
                  <span>XP Bar <b>{xpProgress}%</b></span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={xpProgress}
                    onChange={(event) => onUpdateMeta(selected.id, 'xpProgress', Number(event.target.value))}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Selected Slot</span>
                  <select
                    className="select-control"
                    value={selectedSlot}
                    onChange={(event) => onUpdateMeta(selected.id, 'selectedSlot', Number(event.target.value))}
                  >
                    <option value={0}>None</option>
                    {Array.from({ length: 9 }, (_, i) => (
                      <option key={i + 1} value={i + 1}>Slot {i + 1}</option>
                    ))}
                  </select>
                </label>
              </div>
            );
          })()}

          {selectedDef.supportsPerspective && (
            <div className="frame-text-fields">
              <div className="group-head">
                <span className="field-label">3D Perspective</span>
                <button
                  type="button"
                  className="btn btn-quiet btn-xs"
                  onClick={() => onUpdateFrame(selected.id, { perspectiveYaw: 0, perspectivePitch: 0, rotation: 0 })}
                >
                  Reset
                </button>
              </div>
              <label className="range-control">
                <span>Turn (Yaw) <b>{Math.round(selected.perspectiveYaw ?? 0)}°</b></span>
                <input
                  type="range"
                  min="-60"
                  max="60"
                  value={selected.perspectiveYaw ?? 0}
                  onChange={(event) => onUpdateFrame(selected.id, { perspectiveYaw: Number(event.target.value) })}
                />
              </label>
              <label className="range-control">
                <span>Tilt (Pitch) <b>{Math.round(selected.perspectivePitch ?? 0)}°</b></span>
                <input
                  type="range"
                  min="-45"
                  max="45"
                  value={selected.perspectivePitch ?? 0}
                  onChange={(event) => onUpdateFrame(selected.id, { perspectivePitch: Number(event.target.value) })}
                />
              </label>
              <p className="frame-hint">
                Drag the green 3D handle on the canvas to tilt and turn the frame.
              </p>
            </div>
          )}

          {selectedDef.textFields.length > 0 && (
            <div className="frame-text-fields">
              {selectedDef.textFields.map((field) => (
                <label className="field" key={field.key}>
                  <span className="field-label">{field.label}</span>
                  <input
                    type="text"
                    className="text-input"
                    value={selected.texts[field.key] ?? field.defaultValue}
                    placeholder={field.placeholder ?? field.defaultValue}
                    onChange={(event) => onUpdateText(selected.id, field.key, event.target.value)}
                  />
                </label>
              ))}
            </div>
          )}

          <div className="frame-slots-section">
            <div className="group-head">
              <span className="field-label">Frame photos ({selectedDef.slots.length})</span>
              {selectedDef.slots.length > 1 && photos.length > 0 && (
                <button
                  type="button"
                  className="btn btn-quiet btn-xs"
                  onClick={() => onAutoFillSlots(selected.id)}
                  title="Fill empty slots with photos from your tray"
                >
                  <Sparkles size={12} /> Auto-fill
                </button>
              )}
            </div>
            <div className="frame-slot-list">
              {selectedDef.slots.map((slot) => {
                const photoId = selected.slots[slot.id];
                const photo = photoId ? photosById.get(photoId) : undefined;
                return (
                  <div className="frame-slot-row" key={slot.id}>
                    <button
                      type="button"
                      className="frame-slot-pick"
                      onClick={() => onPickSlotPhoto(selected.id, slot.id)}
                      title={`Choose photo for ${slot.label}`}
                    >
                      {photo ? (
                        <img src={photo.url} alt="" className="frame-slot-thumb" />
                      ) : (
                        <span className="frame-slot-empty"><ImagePlus size={13} /></span>
                      )}
                      <span className="frame-slot-label">{photo ? photo.name : slot.label}</span>
                    </button>
                    {photo && (
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        aria-label={`Remove photo from ${slot.label}`}
                        title="Clear slot"
                        onClick={() => onClearSlotPhoto(selected.id, slot.id)}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="frame-actions-row">
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => onLayerOrder(selected.id, 'front')}
              title="Bring frame to front"
            >
              <ArrowUpToLine size={14} /> Front
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => onLayerOrder(selected.id, 'back')}
              title="Send frame to back"
            >
              <ArrowDownToLine size={14} /> Back
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => onDuplicate(selected.id)}
              title="Duplicate frame"
            >
              <Copy size={14} />
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-danger-quiet"
              onClick={() => onDelete(selected.id)}
              title="Delete frame"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </section>
      )}

      <section className="group" aria-label="SCRL inspired frames">
        <div className="group-head">
          <h3>SCRL Frames</h3>
          <span className="muted">Tap to place</span>
        </div>
        <div className="frame-card-grid">
          {scrlFrames.map((def) => (
            <button
              type="button"
              key={def.kind}
              className="frame-card"
              onClick={() => onAddFrame(def.kind)}
              title={`Add ${def.name} frame`}
            >
              <span className="frame-card-thumb">
                <FrameMiniPreview kind={def.kind} />
              </span>
              <span className="frame-card-name">{def.name}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="group" aria-label="Creative extra frames">
        <div className="group-head">
          <h3>Creative Extras</h3>
          <span className="muted">{creativeFrames.length} frames</span>
        </div>
        <div className="frame-card-grid">
          {creativeFrames.map((def) => (
            <button
              type="button"
              key={def.kind}
              className="frame-card"
              onClick={() => onAddFrame(def.kind)}
              title={`Add ${def.name} frame`}
            >
              <span className="frame-card-thumb">
                <FrameMiniPreview kind={def.kind} />
              </span>
              <span className="frame-card-name">{def.name}</span>
            </button>
          ))}
        </div>
      </section>

      {frames.length > 0 && (
        <section className="group" aria-label="Frames on canvas">
          <div className="group-head">
            <h3>On canvas</h3>
            <span className="muted">{frames.length}</span>
          </div>
          <div className="frame-layer-list">
            {frames.map((frame, idx) => {
              const def = getCreativeFrameDefinition(frame.kind);
              const active = selected?.id === frame.id;
              return (
                <button
                  type="button"
                  key={frame.id}
                  className={`frame-layer-item${active ? ' is-active' : ''}`}
                  onClick={() => onSelectFrame(frame.id)}
                >
                  <span>{idx + 1}. {def.name}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
