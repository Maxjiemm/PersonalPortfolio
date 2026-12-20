import { useEffect, useState } from 'react';

interface ImageEntry {
  image: HTMLImageElement;
  promise: Promise<HTMLImageElement>;
  references: number;
}

const imageCache = new Map<string, ImageEntry>();

function acquireImage(source: string): ImageEntry {
  const cached = imageCache.get(source);
  if (cached) {
    cached.references += 1;
    return cached;
  }

  const image = new Image();
  image.crossOrigin = 'anonymous';
  const entry: ImageEntry = {
    image,
    references: 1,
    promise: new Promise<HTMLImageElement>((resolve, reject) => {
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not load an image for the canvas.'));
    }),
  };
  imageCache.set(source, entry);
  image.src = source;
  return entry;
}

function releaseImage(source: string): void {
  const entry = imageCache.get(source);
  if (!entry) return;
  entry.references -= 1;
  if (entry.references > 0) return;
  imageCache.delete(source);
  entry.image.onload = null;
  entry.image.onerror = null;
  entry.image.src = '';
}

export async function preloadImageSources(sources: string[]): Promise<() => void> {
  const uniqueSources = [...new Set(sources)];
  const entries = uniqueSources.map((source) => [source, acquireImage(source)] as const);
  try {
    await Promise.all(entries.map(([, entry]) => entry.promise));
  } catch (error) {
    entries.forEach(([source]) => releaseImage(source));
    throw error;
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    entries.forEach(([source]) => releaseImage(source));
  };
}

export function useImageElement(source: string | undefined): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(() => {
    if (!source) return null;
    const cached = imageCache.get(source)?.image;
    return cached?.complete && cached.naturalWidth > 0 ? cached : null;
  });

  useEffect(() => {
    if (!source) {
      setImage(null);
      return;
    }

    let active = true;
    const entry = acquireImage(source);
    setImage(entry.image.complete && entry.image.naturalWidth > 0 ? entry.image : null);
    void entry.promise.then(
      (loadedImage) => {
        if (active) setImage(loadedImage);
      },
      () => {
        if (active) setImage(null);
      },
    );

    return () => {
      active = false;
      releaseImage(source);
    };
  }, [source]);

  return image;
}
