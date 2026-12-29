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
  // Use HD-capable H.264 Level 4.0 profiles (avc1.xx0028) — Level 3.0 caps at SD 720x576
  // and stalls/cuts off HD recordings on Chrome/Android. Prefer VP8 over VP9 for real-time speed.
  const candidates: Array<{ mimeType: string; ext: string }> = [
    { mimeType: 'video/mp4;codecs=avc1.640028', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1.4D4028', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1.42E028', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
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

type FramePushTrack = MediaStreamTrack & { requestFrame?: () => void };

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const id = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
    const onAbort = () => {
      window.clearTimeout(id);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function exportRouteVideo(
  points: RoutePoint[],
  config: AnimationConfig,
  callbacks: VideoExportCallbacks,
  signal?: AbortSignal
): Promise<{ ext: string }> {
  const spec = ASPECT_FORMATS[config.format];
  const { mimeType, ext } = pickRecorderMimeType();

  // Attach the offscreen export canvas to the DOM so mobile browsers do not throttle it
  const canvas = document.createElement('canvas');
  canvas.width = spec.width;
  canvas.height = spec.height;
  canvas.style.position = 'fixed';
  canvas.style.left = '-9999px';
  canvas.style.top = '-9999px';
  canvas.style.width = '1px';
  canvas.style.height = '1px';
  canvas.style.opacity = '0.01';
  canvas.style.pointerEvents = 'none';
  document.body.appendChild(canvas);

  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;

  try {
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

    const FPS = 30;
    const frameMs = 1000 / FPS;

    // Prefer manual frame push (captureStream(0) + requestFrame) so each rendered frame is
    // encoded exactly once without 120Hz over-rendering or duplicate frame stalls.
    const manualStream = canvas.captureStream(0);
    const manualTrack = manualStream.getVideoTracks()[0] as FramePushTrack | undefined;
    const hasRequestFrame = Boolean(manualTrack && typeof manualTrack.requestFrame === 'function');
    if (hasRequestFrame) {
      stream = manualStream;
    } else {
      manualStream.getTracks().forEach((t) => t.stop());
      stream = canvas.captureStream(FPS);
    }

    const videoTrack = stream.getVideoTracks()[0] as FramePushTrack | undefined;
    const pushFrame = () => {
      if (hasRequestFrame) {
        videoTrack?.requestFrame?.();
      }
    };

    recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 4_500_000,
    });

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunks.push(e.data);
      }
    };

    const stopPromise = new Promise<Blob>((resolve, reject) => {
      recorder!.onstop = () => {
        resolve(new Blob(chunks, { type: mimeType || `video/${ext}` }));
      };
      recorder!.onerror = () => {
        reject(new Error('Video recording failed.'));
      };
    });

    callbacks.onStage('recording');
    recorder.start(1000);
    pushFrame();

    const moveDurationMs = Math.max(2000, config.durationSec * 1000);
    const holdDurationMs = config.showEndCard ? 2400 : 800;
    const totalDurationMs = moveDurationMs + holdDurationMs;
    const startedAt = performance.now();
    let lastProgressUpdateAt = 0;
    let nextFrameAt = startedAt + frameMs;

    while (true) {
      if (signal?.aborted) {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        throw new Error('Export cancelled');
      }

      const now = performance.now();
      const elapsed = now - startedAt;
      const moveProgress = Math.max(0, Math.min(1, elapsed / moveDurationMs));

      renderRouteFrame(ctx, spec.width, spec.height, points, moveProgress, config);
      pushFrame();

      if (now - lastProgressUpdateAt >= 150 || elapsed >= totalDurationMs) {
        lastProgressUpdateAt = now;
        callbacks.onProgress(0.28 + Math.min(1, elapsed / totalDurationMs) * 0.7);
      }

      if (elapsed >= totalDurationMs) {
        break;
      }

      const waitMs = Math.max(4, nextFrameAt - performance.now());
      nextFrameAt = Math.max(nextFrameAt + frameMs, performance.now() + 4);
      await sleepMs(waitMs, signal);
    }

    // Flush the final frame cleanly BEFORE stopping the recorder and BEFORE stopping tracks
    renderRouteFrame(ctx, spec.width, spec.height, points, 1, config);
    pushFrame();
    callbacks.onStage('saving');
    await sleepMs(180);

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    const blob = await stopPromise;

    callbacks.onProgress(1);
    triggerDownload(
      blob,
      `${slugifyFilename(config.tripTitle)}-${spec.id.replace(':', 'x')}.${ext}`
    );
    return { ext };
  } finally {
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore already-stopping state
      }
    }
    stream?.getTracks().forEach((t) => t.stop());
    canvas.remove();
  }
}
