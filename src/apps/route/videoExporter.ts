import { buildAvcMp4, type Mp4Sample } from './mp4Muxer';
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

function toUint8Array(buf: AllowSharedBufferSource): Uint8Array {
  if (buf instanceof Uint8Array) return buf.slice();
  if (ArrayBuffer.isView(buf)) {
    return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }
  return new Uint8Array(buf.slice(0));
}

async function findSupportedAvcConfig(
  width: number,
  height: number,
  fps: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }
  const codecs = [
    'avc1.4D0028',
    'avc1.42E028',
    'avc1.640028',
    'avc1.420028',
    'avc1.4D001F',
    'avc1.64001F',
  ];
  const accelModes: HardwareAcceleration[] = ['prefer-hardware', 'no-preference'];

  for (const hardwareAcceleration of accelModes) {
    for (const codec of codecs) {
      const candidate: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate: 5_000_000,
        framerate: fps,
        latencyMode: 'realtime',
        hardwareAcceleration,
        avc: { format: 'avc' },
      };
      try {
        const res = await VideoEncoder.isConfigSupported(candidate);
        if (res.supported && res.config) {
          return res.config;
        }
      } catch {
        // Try next profile
      }
    }
  }
  return null;
}

/**
 * Primary exporter: offline frame-by-frame WebCodecs H.264 encoder muxed into a
 * constant-30fps fast-start MP4. Immune to CPU slowdowns and broken MediaRecorder VFR metadata.
 */
async function exportViaWebCodecs(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  points: RoutePoint[],
  config: AnimationConfig,
  encoderConfig: VideoEncoderConfig,
  callbacks: VideoExportCallbacks,
  signal?: AbortSignal
): Promise<Blob> {
  const FPS = 30;
  const moveDurationSec = Math.max(2, config.durationSec);
  const holdDurationSec = config.showEndCard ? 2.4 : 0.8;
  const moveFrames = Math.round(moveDurationSec * FPS);
  const holdFrames = Math.round(holdDurationSec * FPS);
  const totalFrames = moveFrames + holdFrames;
  const frameDurationUs = Math.round(1_000_000 / FPS);

  const samples: Mp4Sample[] = [];
  let avcC: Uint8Array | null = null;
  let encoderError: Error | null = null;

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig?.description && !avcC) {
        avcC = toUint8Array(meta.decoderConfig.description);
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, isKey: chunk.type === 'key' });
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    encoder.configure(encoderConfig);
    callbacks.onStage('recording');

    let lastProgressUpdateAt = 0;

    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) {
        throw new Error('Export cancelled');
      }
      if (encoderError) {
        throw encoderError;
      }

      const moveProgress = Math.min(1, f / Math.max(1, moveFrames - 1));
      renderRouteFrame(ctx, width, height, points, moveProgress, config);

      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((f * 1_000_000) / FPS),
        duration: frameDurationUs,
      });
      try {
        encoder.encode(frame, { keyFrame: f % (FPS * 2) === 0 });
      } finally {
        frame.close();
      }

      while (encoder.encodeQueueSize >= 6 && !encoderError && !signal?.aborted) {
        await sleepMs(8, signal);
      }

      const now = performance.now();
      if (now - lastProgressUpdateAt >= 100 || f === totalFrames - 1) {
        lastProgressUpdateAt = now;
        callbacks.onProgress(0.28 + ((f + 1) / totalFrames) * 0.68);
      }

      if (f % 2 === 1) {
        await sleepMs(0, signal);
      }
    }

    if (signal?.aborted) {
      throw new Error('Export cancelled');
    }
    if (encoderError) {
      throw encoderError;
    }

    callbacks.onStage('saving');
    await encoder.flush();

    if (encoderError) {
      throw encoderError;
    }
    if (!avcC || samples.length === 0) {
      throw new Error('WebCodecs encoder produced no H.264 stream.');
    }

    return buildAvcMp4({ width, height, fps: FPS, avcC, samples });
  } finally {
    if (encoder.state !== 'closed') {
      try {
        encoder.close();
      } catch {
        // Ignore already-closed encoder
      }
    }
  }
}

/**
 * Fallback exporter for browsers without WebCodecs H.264 encoding support.
 */
async function exportViaMediaRecorder(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  points: RoutePoint[],
  config: AnimationConfig,
  callbacks: VideoExportCallbacks,
  signal?: AbortSignal
): Promise<{ blob: Blob; ext: string }> {
  const { mimeType, ext } = pickRecorderMimeType();
  const FPS = 30;
  const frameMs = 1000 / FPS;

  renderRouteFrame(ctx, width, height, points, 0, config);

  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;

  try {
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
      if (hasRequestFrame) videoTrack?.requestFrame?.();
    };

    recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 4_500_000,
    });

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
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
        if (recorder.state !== 'inactive') recorder.stop();
        throw new Error('Export cancelled');
      }

      const now = performance.now();
      const elapsed = now - startedAt;
      const moveProgress = Math.max(0, Math.min(1, elapsed / moveDurationMs));

      renderRouteFrame(ctx, width, height, points, moveProgress, config);
      pushFrame();

      if (now - lastProgressUpdateAt >= 150 || elapsed >= totalDurationMs) {
        lastProgressUpdateAt = now;
        callbacks.onProgress(0.28 + Math.min(1, elapsed / totalDurationMs) * 0.7);
      }

      if (elapsed >= totalDurationMs) break;

      const waitMs = Math.max(4, nextFrameAt - performance.now());
      nextFrameAt = Math.max(nextFrameAt + frameMs, performance.now() + 4);
      await sleepMs(waitMs, signal);
    }

    renderRouteFrame(ctx, width, height, points, 1, config);
    pushFrame();
    callbacks.onStage('saving');
    await sleepMs(180);

    if (recorder.state !== 'inactive') recorder.stop();
    const blob = await stopPromise;
    return { blob, ext };
  } finally {
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore already-stopping state
      }
    }
    stream?.getTracks().forEach((t) => t.stop());
  }
}

export async function exportRouteVideo(
  points: RoutePoint[],
  config: AnimationConfig,
  callbacks: VideoExportCallbacks,
  signal?: AbortSignal
): Promise<{ ext: string }> {
  const spec = ASPECT_FORMATS[config.format];

  // Attach hidden export canvas to the DOM so mobile browsers never throttle it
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
      Math.min(56, Math.max(24, Math.round(config.durationSec * 1.25)))
    );

    if (signal?.aborted) {
      throw new Error('Export cancelled');
    }

    const avcConfig = await findSupportedAvcConfig(spec.width, spec.height, 30);
    if (avcConfig) {
      try {
        const blob = await exportViaWebCodecs(
          canvas,
          ctx,
          spec.width,
          spec.height,
          points,
          config,
          avcConfig,
          callbacks,
          signal
        );
        callbacks.onProgress(1);
        triggerDownload(blob, `${slugifyFilename(config.tripTitle)}-${spec.id.replace(':', 'x')}.mp4`);
        return { ext: 'mp4' };
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.message === 'Export cancelled')) {
          throw err;
        }
        // Automatic fallback to MediaRecorder if hardware/software WebCodecs fails
        console.warn('WebCodecs MP4 export failed; falling back to MediaRecorder:', err);
      }
    }

    const { blob, ext } = await exportViaMediaRecorder(
      canvas,
      ctx,
      spec.width,
      spec.height,
      points,
      config,
      callbacks,
      signal
    );
    callbacks.onProgress(1);
    triggerDownload(blob, `${slugifyFilename(config.tripTitle)}-${spec.id.replace(':', 'x')}.${ext}`);
    return { ext };
  } finally {
    canvas.remove();
  }
}
