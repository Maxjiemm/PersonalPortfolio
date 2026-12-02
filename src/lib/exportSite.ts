import { saveAs } from 'file-saver';
import JSZip from 'jszip';
import type { AdminPhoto, DeliveryPhoto, GallerySummary } from '../types';

export interface ZipProgress {
  completed: number;
  total: number;
  percent: number;
  currentFile: string;
}

/**
 * Bundles all clean full-resolution originals into a ZIP archive directly in the browser.
 */
export async function downloadDeliveryZip(
  photos: DeliveryPhoto[],
  galleryTitle: string,
  onProgress?: (progress: ZipProgress) => void
): Promise<void> {
  if (photos.length === 0) return;

  const zip = new JSZip();
  const folderName =
    galleryTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'max-with-a-camera-originals';
  const folder = zip.folder(folderName) || zip;

  for (let i = 0; i < photos.length; i++) {
    const photo = photos[i];
    onProgress?.({
      completed: i,
      total: photos.length,
      percent: Math.round((i / photos.length) * 85),
      currentFile: photo.originalFilename,
    });

    const response = await fetch(photo.originalUrl);
    if (!response.ok) {
      if (response.status === 502 || response.status === 503 || response.status === 504) {
        const offlineErr = new Error(
          'Gallery Temporarily Offline — Please Check Back Shortly'
        ) as Error & { nasOffline?: boolean };
        offlineErr.nasOffline = true;
        throw offlineErr;
      }
      throw new Error(`Failed to fetch ${photo.originalFilename}`);
    }
    const blob = await response.blob();
    folder.file(photo.originalFilename, blob);
  }

  onProgress?.({
    completed: photos.length,
    total: photos.length,
    percent: 92,
    currentFile: 'Compressing archive…',
  });

  const archiveBlob = await zip.generateAsync(
    { type: 'blob', compression: 'STORE' },
    (meta) => {
      onProgress?.({
        completed: photos.length,
        total: photos.length,
        percent: Math.min(99, 85 + Math.round(meta.percent * 0.15)),
        currentFile: 'Finalizing ZIP…',
      });
    }
  );

  onProgress?.({
    completed: photos.length,
    total: photos.length,
    percent: 100,
    currentFile: 'Ready',
  });

  saveAs(archiveBlob, `${folderName}-originals.zip`);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Exports a self-contained static HTML/CSS/JS + JSON + Images backup ZIP archive of a gallery.
 */
export async function exportStandaloneGallerySite(
  gallery: GallerySummary,
  photos: AdminPhoto[],
  onProgress?: (progress: ZipProgress) => void
): Promise<void> {
  const zip = new JSZip();
  const rootName = `${gallery.slug || 'gallery'}-standalone-backup`;
  const root = zip.folder(rootName) || zip;
  const imgFolder = root.folder('images') || root;

  const exportedPhotos: Array<{
    id: string;
    filename: string;
    src: string;
    likes: number;
    dislikes: number;
    comments: Array<{ authorName: string; body: string; createdAt: string }>;
  }> = [];

  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    onProgress?.({
      completed: i,
      total: photos.length,
      percent: Math.round((i / Math.max(1, photos.length)) * 85),
      currentFile: p.originalFilename,
    });

    const ext = p.previewUrl.endsWith('.webp') ? 'webp' : 'jpg';
    const localName = `${String(i + 1).padStart(3, '0')}-${p.id}.${ext}`;
    const res = await fetch(p.previewUrl);
    if (res.ok) {
      const blob = await res.blob();
      imgFolder.file(localName, blob);
    }

    exportedPhotos.push({
      id: p.id,
      filename: p.originalFilename,
      src: `images/${localName}`,
      likes: p.likesCount,
      dislikes: p.dislikesCount,
      comments: p.comments.map((c) => ({
        authorName: c.authorName,
        body: c.body,
        createdAt: c.createdAt,
      })),
    });
  }

  const backupJson = {
    brand: 'max_with_a_camera',
    exportedAt: new Date().toISOString(),
    gallery: {
      title: gallery.title,
      clientName: gallery.clientName,
      shootDate: gallery.shootDate,
      slug: gallery.slug,
      heroLayout: gallery.heroLayout,
    },
    photos: exportedPhotos,
  };

  root.file('gallery.json', JSON.stringify(backupJson, null, 2));

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(gallery.title)} — max_with_a_camera</title>
  <style>
    :root { --bg: #FAF8F5; --surface: #F3EFE9; --fg: #181715; --muted: #6E685F; --border: #E6E0D6; }
    .dark { --bg: #0B0B0C; --surface: #141416; --fg: #F5F3EE; --muted: #9A958C; --border: #26262A; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--fg); font-family: system-ui, -apple-system, sans-serif; transition: background .2s, color .2s; }
    header { display: flex; justify-content: space-between; align-items: center; padding: 20px 32px; border-bottom: 1px solid var(--border); }
    .brand { font-family: Georgia, serif; font-size: 20px; letter-spacing: 0.02em; text-decoration: none; color: inherit; }
    button { background: transparent; color: inherit; border: 1px solid var(--border); padding: 8px 14px; border-radius: 999px; cursor: pointer; font-size: 13px; }
    main { max-width: 1280px; margin: 0 auto; padding: 48px 24px 80px; }
    h1 { font-family: Georgia, serif; font-weight: 400; font-size: clamp(32px, 5vw, 56px); margin: 0 0 8px; }
    .meta { color: var(--muted); font-size: 14px; margin-bottom: 40px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 24px; }
    .card { border: 1px solid var(--border); background: var(--surface); overflow: hidden; }
    .card img { width: 100%; aspect-ratio: 4/3; object-fit: cover; display: block; cursor: zoom-in; }
    .card-bar { padding: 12px 14px; font-size: 12px; color: var(--muted); display: flex; justify-content: space-between; gap: 8px; }
    .comments { padding: 0 14px 12px; font-size: 12px; color: var(--fg); border-top: 1px solid var(--border); }
    .comment { margin-top: 8px; }
    .lightbox { position: fixed; inset: 0; background: rgba(0,0,0,.92); display: none; align-items: center; justify-content: center; padding: 24px; z-index: 50; }
    .lightbox.open { display: flex; }
    .lightbox img { max-height: 90vh; max-width: 92vw; object-fit: contain; }
  </style>
</head>
<body>
  <header>
    <a class="brand" href="https://instagram.com/max_with_a_camera" target="_blank" rel="noreferrer">max_with_a_camera</a>
    <button id="themeBtn" type="button">Toggle Dark Studio</button>
  </header>
  <main>
    <h1>${escapeHtml(gallery.title)}</h1>
    <div class="meta">${escapeHtml(gallery.clientName)} &middot; ${escapeHtml(gallery.shootDate)} &middot; ${exportedPhotos.length} photographs</div>
    <div id="grid" class="grid"></div>
  </main>
  <div id="lightbox" class="lightbox"><img id="lbImg" alt="Expanded photograph" /></div>
  <script>
    const DATA = ${JSON.stringify(backupJson).replace(/</g, '\\u003c')};
    const grid = document.getElementById('grid');
    const lb = document.getElementById('lightbox');
    const lbImg = document.getElementById('lbImg');
    document.getElementById('themeBtn').addEventListener('click', () => document.documentElement.classList.toggle('dark'));
    lb.addEventListener('click', () => lb.classList.remove('open'));
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') lb.classList.remove('open'); });
    DATA.photos.forEach((p) => {
      const card = document.createElement('article');
      card.className = 'card';
      const img = document.createElement('img');
      img.src = p.src;
      img.alt = p.filename;
      img.loading = 'lazy';
      img.addEventListener('click', () => { lbImg.src = p.src; lb.classList.add('open'); });
      const bar = document.createElement('div');
      bar.className = 'card-bar';
      const fn = document.createElement('span');
      fn.textContent = p.filename;
      const stats = document.createElement('span');
      stats.textContent = p.likes + ' likes · ' + p.comments.length + ' notes';
      bar.append(fn, stats);
      card.append(img, bar);
      if (p.comments.length) {
        const cmts = document.createElement('div');
        cmts.className = 'comments';
        p.comments.forEach((c) => {
          const row = document.createElement('div');
          row.className = 'comment';
          const strong = document.createElement('strong');
          strong.textContent = c.authorName + ': ';
          row.append(strong, document.createTextNode(c.body));
          cmts.append(row);
        });
        card.append(cmts);
      }
      grid.append(card);
    });
  </script>
</body>
</html>`;

  root.file('index.html', html);

  onProgress?.({
    completed: photos.length,
    total: photos.length,
    percent: 95,
    currentFile: 'Packaging standalone archive…',
  });

  const blob = await zip.generateAsync({ type: 'blob' });
  onProgress?.({
    completed: photos.length,
    total: photos.length,
    percent: 100,
    currentFile: 'Exported',
  });
  saveAs(blob, `${rootName}.zip`);
}
