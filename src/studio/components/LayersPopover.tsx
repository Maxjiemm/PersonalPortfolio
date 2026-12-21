import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Menu,
  Trash2,
  X,
} from 'lucide-react';
import type { CreativeFrame } from '../store/editorStore';
import { getCreativeFrameDefinition } from '../templates/creativeFrames';
import { FrameMiniPreview } from './FramesPanel';
import type { PhotoAsset } from './PhotoTray';

interface LayersPopoverProps {
  frames: CreativeFrame[];
  selectedFrameId: string | null;
  photosById: Map<string, PhotoAsset>;
  slideWidth: number;
  slideCount: number;
  onSelect: (id: string) => void;
  onMoveStep: (id: string, direction: 'forward' | 'backward') => void;
  onReorder: (fromId: string, toId: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

export function LayersPopover({
  frames,
  selectedFrameId,
  photosById,
  slideWidth,
  slideCount,
  onSelect,
  onMoveStep,
  onReorder,
  onDuplicate,
  onDelete,
  onClose,
}: LayersPopoverProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  // Display top-to-bottom = front-to-back (matching SCRL / Photoshop layer order)
  const orderedFrontToBack = [...frames].reverse();

  return (
    <section className="layers-popover" role="dialog" aria-label="Frame layers">
      <div className="layers-popover-head">
        <div className="layers-popover-title">
          <h3>Layers</h3>
          <span className="muted">Front to back</span>
        </div>
        <button
          type="button"
          className="icon-btn icon-btn-sm"
          aria-label="Close layers menu"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>

      {orderedFrontToBack.length === 0 ? (
        <p className="layers-empty">
          No frames on the canvas yet. Add one from the <strong>Frames</strong> tab on the left.
        </p>
      ) : (
        <div className="layers-list" role="list">
          {orderedFrontToBack.map((frame, visualIndex) => {
            const def = getCreativeFrameDefinition(frame.kind);
            const isSelected = frame.id === selectedFrameId;
            const isTop = visualIndex === 0;
            const isBottom = visualIndex === orderedFrontToBack.length - 1;
            const firstPhotoId = Object.values(frame.slots).find((id): id is string => Boolean(id));
            const firstPhoto = firstPhotoId ? photosById.get(firstPhotoId) : undefined;
            const slideNum = Math.max(
              1,
              Math.min(slideCount, Math.floor((frame.x + frame.width / 2) / slideWidth) + 1),
            );
            const customLabel = def.textFields
              .map((field) => frame.texts[field.key]?.trim())
              .find((val) => Boolean(val));

            return (
              <div
                key={frame.id}
                role="listitem"
                draggable
                onDragStart={(event) => {
                  setDraggingId(frame.id);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('application/x-slide-studio-frame-layer', frame.id);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  if (draggingId && draggingId !== frame.id) {
                    setDragOverId(frame.id);
                  }
                }}
                onDragLeave={() => {
                  setDragOverId((current) => (current === frame.id ? null : current));
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const fromId =
                    event.dataTransfer.getData('application/x-slide-studio-frame-layer') || draggingId;
                  if (fromId && fromId !== frame.id) {
                    onReorder(fromId, frame.id);
                  }
                  setDraggingId(null);
                  setDragOverId(null);
                }}
                onDragEnd={() => {
                  setDraggingId(null);
                  setDragOverId(null);
                }}
                className={`layer-row${isSelected ? ' is-active' : ''}${draggingId === frame.id ? ' is-dragging' : ''}${dragOverId === frame.id ? ' is-drag-over' : ''}`}
              >
                <div className="layer-row-actions">
                  <button
                    type="button"
                    className="icon-btn icon-btn-xs"
                    aria-label={`Bring ${def.name} forward`}
                    title="Move forward (up)"
                    disabled={isTop}
                    onClick={(event) => {
                      event.stopPropagation();
                      onMoveStep(frame.id, 'forward');
                    }}
                  >
                    <ChevronUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-xs"
                    aria-label={`Send ${def.name} backward`}
                    title="Move backward (down)"
                    disabled={isBottom}
                    onClick={(event) => {
                      event.stopPropagation();
                      onMoveStep(frame.id, 'backward');
                    }}
                  >
                    <ChevronDown size={13} />
                  </button>
                </div>

                <button
                  type="button"
                  className="layer-row-card"
                  onClick={() => onSelect(frame.id)}
                >
                  <span className="layer-row-preview">
                    {firstPhoto ? (
                      <img src={firstPhoto.url} alt="" className="layer-row-photo" />
                    ) : (
                      <FrameMiniPreview kind={frame.kind} />
                    )}
                  </span>
                  <span className="layer-row-meta">
                    <span className="layer-row-name">{def.name}</span>
                    <span className="layer-row-sub">
                      Slide {String(slideNum).padStart(2, '0')}
                      {customLabel ? ` · ${customLabel}` : ''}
                    </span>
                  </span>
                </button>

                <div className="layer-row-tail">
                  <button
                    type="button"
                    className="icon-btn icon-btn-xs"
                    aria-label={`Duplicate ${def.name}`}
                    title="Duplicate frame"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDuplicate(frame.id);
                    }}
                  >
                    <Copy size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-xs layer-delete-btn"
                    aria-label={`Delete ${def.name}`}
                    title="Delete frame"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(frame.id);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                  <span className="layer-drag-handle" title="Drag to reorder layer" aria-hidden="true">
                    <Menu size={15} />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
