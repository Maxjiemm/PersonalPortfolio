import { useState } from 'react';
import { Check, ImagePlus, Trash2 } from 'lucide-react';
import { isSupportedImageFile } from '../utils/photoStorage';

export interface PhotoAsset {
  id: string;
  name: string;
  width: number;
  height: number;
  url: string;
  originalUrl: string;
  thumbnailUrl: string;
}

interface PhotoTrayProps {
  photos: PhotoAsset[];
  usedPhotoIds: Set<string>;
  selectedPhotoId: string | null;
  onAddPhotos: () => void;
  onClear: () => void;
  onSelectPhoto: (photo: PhotoAsset) => void;
  onDropFiles: (files: File[]) => void;
}

const PHOTO_DRAG_TYPE = 'application/x-slide-studio-photo';
const HIDE_USED_STORAGE_KEY = 'slide-studio-hide-used-photos';

export function PhotoTray({
  photos,
  usedPhotoIds,
  selectedPhotoId,
  onAddPhotos,
  onClear,
  onSelectPhoto,
  onDropFiles,
}: PhotoTrayProps) {
  const [hideUsed, setHideUsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HIDE_USED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const usedCount = photos.reduce((count, photo) => count + (usedPhotoIds.has(photo.id) ? 1 : 0), 0);
  const visiblePhotos = hideUsed
    ? photos.filter((photo) => !usedPhotoIds.has(photo.id))
    : photos;

  const toggleHideUsed = (checked: boolean) => {
    setHideUsed(checked);
    try {
      localStorage.setItem(HIDE_USED_STORAGE_KEY, String(checked));
    } catch {
      // ignore storage errors
    }
  };
  return (
    <section
      className="photo-tray"
      aria-label="Photo tray"
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(event) => {
        event.preventDefault();
        const files = Array.from(event.dataTransfer.files).filter((file) =>
          isSupportedImageFile(file),
        );
        if (files.length > 0) onDropFiles(files);
      }}
    >
      <div className="tray-heading">
        <div>
          <span className="control-label">Photo tray</span>
          <span className="tray-count">
            {hideUsed && usedCount > 0
              ? `${visiblePhotos.length} of ${photos.length} unused`
              : `${photos.length} ${photos.length === 1 ? 'image' : 'images'}`}
          </span>
        </div>
        <div className="tray-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={onClear}
            disabled={photos.length === 0}
            aria-label="Clear photo tray"
            title="Clear photo tray (photos used on slides stay)"
          >
            <Trash2 size={16} />
          </button>
          <button type="button" className="button button-secondary add-photos-button" onClick={onAddPhotos}>
            <ImagePlus size={15} /> Add photos
          </button>
        </div>
      </div>
      {photos.length > 0 && (
        <div className="tray-filter-row">
          <label className="switch">
            <input
              type="checkbox"
              checked={hideUsed}
              onChange={(event) => toggleHideUsed(event.target.checked)}
            />
            <span className="toggle-track"><span /></span>
            <span>Hide used photos</span>
          </label>
          <span className="tray-used-count">{usedCount} used</span>
        </div>
      )}
      <div className={`tray-content${visiblePhotos.length === 0 ? ' is-empty' : ''}`}>
        {photos.length === 0 ? (
          <div className="tray-empty">
            <ImagePlus size={17} />
            <span>Drop images here, paste with Ctrl+V, or browse to add them.</span>
          </div>
        ) : visiblePhotos.length === 0 ? (
          <div className="tray-empty tray-all-used">
            <span>All {photos.length} {photos.length === 1 ? 'photo is' : 'photos are'} already on the canvas.</span>
            <button
              type="button"
              className="btn btn-quiet btn-xs"
              onClick={() => toggleHideUsed(false)}
            >
              Show used photos
            </button>
          </div>
        ) : (
          <div className="photo-list">
            {visiblePhotos.map((photo) => {
              const isUsed = usedPhotoIds.has(photo.id);
              return (
                <button
                  type="button"
                  key={photo.id}
                  className={`photo-tile${selectedPhotoId === photo.id ? ' is-selected' : ''}${isUsed ? ' is-used' : ''}`}
                  title={`${photo.name} · ${photo.width} × ${photo.height}${isUsed ? ' · On canvas' : ''}`}
                  aria-label={`Select ${photo.name}${isUsed ? ' (used on canvas)' : ''}`}
                  aria-pressed={selectedPhotoId === photo.id}
                  draggable
                  onClick={() => onSelectPhoto(photo)}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'copy';
                    event.dataTransfer.setData(PHOTO_DRAG_TYPE, photo.id);
                    event.dataTransfer.setData('text/plain', photo.id);
                  }}
                >
                  <img src={photo.thumbnailUrl} alt="" draggable={false} />
                  {isUsed && (
                    <span className="photo-used-badge" aria-hidden="true" title="Used on canvas">
                      <Check size={10} strokeWidth={3} />
                    </span>
                  )}
                  <span>{photo.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export { PHOTO_DRAG_TYPE };
