export interface StoredPhoto {
  id: string;
  name: string;
  type: string;
  width: number;
  height: number;
  blob: Blob;
  editBlob?: Blob;
  thumbnail: Blob;
  createdAt: number;
  /** Projects whose photo tray contains this photo. Missing on photos saved by older versions. */
  projectIds?: string[];
}

const DATABASE_NAME = 'slide-studio-assets';
const DATABASE_VERSION = 1;
const PHOTO_STORE = 'photos';
const THUMBNAIL_SIZE = 200;
const EDIT_IMAGE_SIZE = 1600;
const HEIC_EXT_RE = /\.(heic|heif)$/i;
const HEIC_MIME_RE = /^image\/(heic|heif|heic-sequence|heif-sequence)$/i;

export function isHeicFile(file: Pick<File, 'type' | 'name'>): boolean {
  return HEIC_MIME_RE.test(file.type || '') || HEIC_EXT_RE.test(file.name || '');
}

export function isSupportedImageFile(file: Pick<File, 'type' | 'name'>): boolean {
  return (file.type || '').startsWith('image/') || isHeicFile(file);
}

async function normalizeImageBlob(file: File): Promise<{ blob: Blob; type: string }> {
  if (!isHeicFile(file)) {
    return { blob: file, type: file.type || 'image/jpeg' };
  }
  try {
    const { default: heic2any } = await import('heic2any');
    const converted = await heic2any({
      blob: file,
      toType: 'image/jpeg',
      quality: 0.94,
    });
    const resultBlob = Array.isArray(converted) ? converted[0] : converted;
    if (resultBlob) {
      return { blob: resultBlob, type: resultBlob.type || 'image/jpeg' };
    }
  } catch (error) {
    // heic2any throws code 1 when the file is actually already browser-readable (e.g. a renamed JPEG).
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
    if (code === 1) {
      return { blob: file, type: file.type || 'image/jpeg' };
    }
    throw new Error(
      `Could not decode HEIC image${file.name ? ` (${file.name})` : ''}. Try exporting as JPEG if this file uses an unsupported HEIF variant.`,
    );
  }
  return { blob: file, type: file.type || 'image/jpeg' };
}

let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  if (!('indexedDB' in window)) {
    return Promise.reject(new Error('This browser does not support IndexedDB.'));
  }

  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PHOTO_STORE)) {
        database.createObjectStore(PHOTO_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error('Could not open the photo library.'));
    request.onblocked = () => reject(new Error('The photo library is blocked by another tab.'));
  });
  const shared = opening.catch((error: unknown) => {
    databasePromise = null;
    throw error;
  });
  databasePromise = shared;
  return shared;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('The browser could not prepare an image preview.'));
    }, type, quality);
  });
}

async function createPhotoPreviews(blob: Blob): Promise<{
  thumbnail: Blob;
  editBlob: Blob;
  width: number;
  height: number;
}> {
  const bitmap = await createImageBitmap(blob);
  const originalWidth = bitmap.width;
  const originalHeight = bitmap.height;
  try {
    const thumbnailScale = Math.min(1, THUMBNAIL_SIZE / bitmap.width, THUMBNAIL_SIZE / bitmap.height);
    const thumbnailCanvas = document.createElement('canvas');
    thumbnailCanvas.width = Math.max(1, Math.round(bitmap.width * thumbnailScale));
    thumbnailCanvas.height = Math.max(1, Math.round(bitmap.height * thumbnailScale));
    const thumbnailContext = thumbnailCanvas.getContext('2d');
    if (!thumbnailContext) throw new Error('Could not prepare an image thumbnail.');
    thumbnailContext.drawImage(bitmap, 0, 0, thumbnailCanvas.width, thumbnailCanvas.height);

    const editScale = Math.min(1, EDIT_IMAGE_SIZE / bitmap.width, EDIT_IMAGE_SIZE / bitmap.height);
    const editCanvas = document.createElement('canvas');
    editCanvas.width = Math.max(1, Math.round(bitmap.width * editScale));
    editCanvas.height = Math.max(1, Math.round(bitmap.height * editScale));
    const editContext = editCanvas.getContext('2d');
    if (!editContext) throw new Error('Could not prepare an editing copy of the image.');
    editContext.drawImage(bitmap, 0, 0, editCanvas.width, editCanvas.height);

    const editType = blob.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const [thumbnail, editBlob] = await Promise.all([
      canvasToBlob(thumbnailCanvas, 'image/jpeg', 0.86),
      canvasToBlob(editCanvas, editType, editType === 'image/jpeg' ? 0.9 : 1),
    ]);
    return { thumbnail, editBlob, width: originalWidth, height: originalHeight };
  } finally {
    bitmap.close();
  }
}

async function createEditingCopy(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, EDIT_IMAGE_SIZE / bitmap.width, EDIT_IMAGE_SIZE / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare an editing copy of the image.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const editType = blob.type === 'image/png' ? 'image/png' : 'image/jpeg';
    return await canvasToBlob(canvas, editType, editType === 'image/jpeg' ? 0.9 : 1);
  } finally {
    bitmap.close();
  }
}

async function persistPhotoUpdate(photo: StoredPhoto): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(PHOTO_STORE, 'readwrite');
    transaction.objectStore(PHOTO_STORE).put(photo);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error(`Could not update ${photo.name}.`));
    transaction.onabort = () => reject(transaction.error ?? new Error(`Updating ${photo.name} was canceled.`));
  });
}

export async function savePhoto(file: File, projectId?: string): Promise<StoredPhoto> {
  if (!isSupportedImageFile(file)) {
    throw new Error(`${file.name || 'The selected file'} is not an image.`);
  }

  const { blob: normalizedBlob, type: normalizedType } = await normalizeImageBlob(file);
  const { thumbnail, editBlob, width, height } = await createPhotoPreviews(normalizedBlob);
  const photo: StoredPhoto = {
    id: crypto.randomUUID(),
    name: file.name || 'Untitled image',
    type: normalizedType,
    width,
    height,
    blob: normalizedBlob,
    editBlob,
    thumbnail,
    createdAt: Date.now(),
    projectIds: projectId ? [projectId] : [],
  };
  const database = await openDatabase();

  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(PHOTO_STORE, 'readwrite');
    transaction.objectStore(PHOTO_STORE).put(photo);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error(`Could not save ${photo.name} to the photo library.`));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error(`Saving ${photo.name} was canceled.`));
  });

  return photo;
}

/** Lists photos. With a project id, only that project's tray is returned. */
export async function listPhotos(projectId?: string): Promise<StoredPhoto[]> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(PHOTO_STORE, 'readonly');
    const request = transaction.objectStore(PHOTO_STORE).getAll() as IDBRequest<StoredPhoto[]>;
    request.onsuccess = () => {
      void (async () => {
        const photos = request.result
          .filter((photo) => !projectId || photo.projectIds?.includes(projectId))
          .sort((a, b) => a.createdAt - b.createdAt);
        for (const photo of photos) {
          if (photo.editBlob) continue;
          photo.editBlob = await createEditingCopy(photo.blob);
          await persistPhotoUpdate(photo);
        }
        resolve(photos);
      })().catch(reject);
    };
    request.onerror = () =>
      reject(request.error ?? new Error('Could not read the photo library.'));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('Reading the photo library was canceled.'));
  });
}

async function readAllPhotos(database: IDBDatabase): Promise<StoredPhoto[]> {
  return new Promise((resolve, reject) => {
    const request = database.transaction(PHOTO_STORE, 'readonly').objectStore(PHOTO_STORE).getAll() as IDBRequest<StoredPhoto[]>;
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not read the photo library.'));
  });
}

/** Writes and deletes several photo records in one transaction. */
async function applyPhotoChanges(puts: StoredPhoto[], deletes: string[]): Promise<void> {
  if (puts.length === 0 && deletes.length === 0) return;
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(PHOTO_STORE, 'readwrite');
    const store = transaction.objectStore(PHOTO_STORE);
    puts.forEach((photo) => store.put(photo));
    deletes.forEach((id) => store.delete(id));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not update the photo library.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Updating the photo library was canceled.'));
  });
}

/** Adds the given photos to another project's tray (used when duplicating a project). */
export async function addPhotosToProject(ids: string[], projectId: string): Promise<void> {
  const wanted = new Set(ids);
  const photos = (await readAllPhotos(await openDatabase())).filter((photo) => wanted.has(photo.id));
  await applyPhotoChanges(
    photos.map((photo) => ({ ...photo, projectIds: [...new Set([...(photo.projectIds ?? []), projectId])] })),
    [],
  );
}

/**
 * Removes photos from one project's tray. A photo that no project uses any more
 * is deleted from the device so it does not take up storage.
 */
export async function removePhotosFromProject(ids: string[], projectId: string): Promise<void> {
  const wanted = new Set(ids);
  const photos = (await readAllPhotos(await openDatabase())).filter((photo) => wanted.has(photo.id));
  const puts: StoredPhoto[] = [];
  const deletes: string[] = [];
  for (const photo of photos) {
    const remaining = (photo.projectIds ?? []).filter((id) => id !== projectId);
    if (remaining.length === 0) deletes.push(photo.id);
    else puts.push({ ...photo, projectIds: remaining });
  }
  await applyPhotoChanges(puts, deletes);
}

/** Detaches a deleted project from every photo it owned. */
export async function releaseProjectPhotos(projectId: string): Promise<void> {
  const photos = (await readAllPhotos(await openDatabase())).filter((photo) => photo.projectIds?.includes(projectId));
  await removePhotosFromProject(photos.map((photo) => photo.id), projectId);
}

/**
 * One-time upgrade for photos saved before trays were per project. Each photo goes to
 * the projects whose slides already use it, or to the fallback project if none do.
 */
export async function migrateLegacyPhotos(
  usage: Array<{ projectId: string; photoIds: Set<string> }>,
  fallbackProjectId: string,
): Promise<void> {
  const legacy = (await readAllPhotos(await openDatabase())).filter((photo) => !photo.projectIds);
  const puts = legacy.map((photo) => {
    const owners = usage.filter((entry) => entry.photoIds.has(photo.id)).map((entry) => entry.projectId);
    return { ...photo, projectIds: owners.length > 0 ? owners : [fallbackProjectId] };
  });
  await applyPhotoChanges(puts, []);
}
