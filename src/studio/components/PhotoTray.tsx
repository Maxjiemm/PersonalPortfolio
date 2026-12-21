import { ImagePlus, Trash2 } from 'lucide-react';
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
  selectedPhotoId: string | null;
  onAddPhotos: () => void;
  onClear: () => void;
  onSelectPhoto: (photo: PhotoAsset) => void;
  onDropFiles: (files: File[]) => void;
}

const PHOTO_DRAG_TYPE = 'application/x-slide-studio-photo';

export function PhotoTray({
  photos,
  selectedPhotoId,
  onAddPhotos,
  onClear,
  onSelectPhoto,
  onDropFiles,
}: PhotoTrayProps) {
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
          <span className="tray-count">{photos.length} {photos.length === 1 ? 'image' : 'images'}</span>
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
      <div className={`tray-content${photos.length === 0 ? ' is-empty' : ''}`}>
        {photos.length === 0 ? (
          <div className="tray-empty">
            <ImagePlus size={17} />
            <span>Drop images here, paste with Ctrl+V, or browse to add them.</span>
          </div>
        ) : (
          <div className="photo-list">
            {photos.map((photo) => (
              <button
                type="button"
                key={photo.id}
                className={`photo-tile${selectedPhotoId === photo.id ? ' is-selected' : ''}`}
                title={`${photo.name} · ${photo.width} × ${photo.height}`}
                aria-label={`Select ${photo.name}`}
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
                <span>{photo.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export { PHOTO_DRAG_TYPE };
