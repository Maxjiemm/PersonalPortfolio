import { prefetchRouteTiles, renderRouteFrame } from './tileRenderer';
import { ASPECT_FORMATS, type AnimationConfig, type RoutePoint } from './types';

function slugifyFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'travel-route'
  );
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function exportRoutePng(
  points: RoutePoint[],
  progress: number,
  config: AnimationConfig
): Promise<void> {
  const spec = ASPECT_FORMATS[config.format];
  const canvas = document.createElement('canvas');
  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is not available.');

  await prefetchRouteTiles(points, spec.width, spec.height, config, undefined, undefined, 1);
  renderRouteFrame(ctx, spec.width, spec.height, points, progress, config);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Could not generate PNG image.'))),
      'image/png'
    );
  });

  triggerDownload(blob, `${slugifyFilename(config.tripTitle)}-${spec.id.replace(':', 'x')}.png`);
}

function pickRecorderMimeType(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Video export (MediaRecorder) is not supported in this browser.');
  }
  const candidates: Array<{ mimeType: string; ext: string }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: '', ext: 'webm' };
}

export interface VideoExportCallbacks {
  onStage: (stage: 'tiles' | 'recording' | 'saving') => void;
  onProgress: (ratio: number) => void;
}

export async function exportRouteVideo(
  points: RoutePoint[],
  config: AnimationConfig,
  callbacks: VideoExportCallbacks,
  signal?: AbortSignal
): Promise<{ ext: string }> {
  const spec = ASPECT_FORMATS[config.format];
  const { mimeType, ext } = pickRecorderMimeType();

  const canvas = document.createElement('canvas');
  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is not available.');

  callbacks.onStage('tiles');
  callbacks.onProgress(0);
  await prefetchRouteTiles(
    points,
    spec.width,
    spec.height,
    config,
    (ratio) => callbacks.onProgress(ratio * 0.28),
    signal,
    Math.min(42, Math.max(24, Math.round(config.durationSec * 0.9)))
  );

  if (signal?.aborted) {
    throw new Error('Export cancelled');
  }

  // Draw opening frame before recording starts
  renderRouteFrame(ctx, spec.width, spec.height, points, 0, config);

  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: 6_500_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      chunks.push(e.data);
    }
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType || `video/${ext}` }));
    };
    recorder.onerror = () => {
      reject(new Error('Video recording failed.'));
    };
  });

  callbacks.onStage('recording');
  recorder.start(250);

  const moveDurationMs = Math.max(2000, config.durationSec * 1000);
  const holdDurationMs = config.showEndCard ? 2400 : 800; // Settle cleanly on the ending frame / recap island
  const totalDurationMs = moveDurationMs + holdDurationMs;
  const startedAt = performance.now();

  await new Promise<void>((resolve, reject) => {
    const tick = (now: number) => {
      if (signal?.aborted) {
        recorder.stop();
        stream.getTracks().forEach((t) => t.stop());
        reject(new Error('Export cancelled'));
        return;
      }
      const elapsed = now - startedAt;
      const moveProgress = Math.max(0, Math.min(1, elapsed / moveDurationMs));
      renderRouteFrame(ctx, spec.width, spec.height, points, moveProgress, config);
      callbacks.onProgress(0.28 + Math.min(1, elapsed / totalDurationMs) * 0.7);

      if (elapsed >= totalDurationMs) {
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  callbacks.onStage('saving');
  recorder.stop();
  stream.getTracks().forEach((t) => t.stop());

  const blob = await stopPromise;
  callbacks.onProgress(1);
  triggerDownload(
    blob,
    `${slugifyFilename(config.tripTitle)}-${spec.id.replace(':', 'x')}.${ext}`
  );
  return { ext };
}
