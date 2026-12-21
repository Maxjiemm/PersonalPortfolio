import JSZip from 'jszip';
import type Konva from 'konva';
import { useEditorStore } from '../store/editorStore';
import { ensureEditorFonts } from './fontLoader';

export type ExportImageFormat = 'png' | 'jpg';

interface SlideRenderOptions {
  stage: Konva.Stage;
  slideIndex: number;
  slideWidth: number;
  slideHeight: number;
  stageScale: number;
  outputScale: number;
}

export interface ExportBatchOptions {
  stage: Konva.Stage;
  slideIndices: number[];
  slideWidth: number;
  slideHeight: number;
  stageScale: number;
  outputScale: 1 | 2;
  format: ExportImageFormat;
  quality: number;
  asZip: boolean;
  onProgress?: (complete: number, total: number) => void;
  onBeforeSlide?: (slideIndex: number) => Promise<void>;
}

function renderSlide({
  stage,
  slideIndex,
  slideWidth,
  slideHeight,
  stageScale,
  outputScale,
}: SlideRenderOptions): HTMLCanvasElement {
  const overlays = [
    stage.findOne('#slide-guides'),
    stage.findOne('#safe-zone-guides'),
    stage.findOne('#manual-canvas-guides'),
    stage.findOne('#grid-dividers'),
    stage.findOne('#free-image-transformer'),
    stage.findOne('#creative-frame-transformer'),
    stage.findOne('#creative-frame-perspective-handle'),
    stage.findOne('#minecraft-perspective-handle'),
    stage.findOne('#text-transformer'),
    stage.findOne('#gradient-transformer'),
    stage.findOne('#gradient-selection-outline'),
    stage.findOne('#selected-cell-outline'),
  ].filter((node): node is Konva.Node => node !== undefined);
  const previousVisibility = overlays.map((node) => node.visible());

  try {
    overlays.forEach((node) => node.visible(false));
    return stage.toCanvas({
      x: slideIndex * slideWidth * stageScale,
      y: 0,
      width: slideWidth * stageScale,
      height: slideHeight * stageScale,
      pixelRatio: outputScale / stageScale,
    });
  } finally {
    overlays.forEach((node, index) => {
      node.visible(previousVisibility[index]);
      node.getLayer()?.batchDraw();
    });
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: ExportImageFormat,
  quality: number,
): Promise<Blob> {
  const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error(`The browser could not encode this slide as ${format.toUpperCase()}.`));
    }, mimeType, format === 'jpg' ? quality : undefined);
  });
}

function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportSlides({
  stage,
  slideIndices,
  slideWidth,
  slideHeight,
  stageScale,
  outputScale,
  format,
  quality,
  asZip,
  onProgress,
  onBeforeSlide,
}: ExportBatchOptions): Promise<void> {
  if (slideIndices.length === 0) throw new Error('Choose at least one slide to export.');
  const usedFonts = useEditorStore.getState().texts.map((text) => text.fontFamily);
  await ensureEditorFonts(usedFonts);
  const zip = asZip ? new JSZip() : null;
  const total = slideIndices.length;
  const extension = format === 'jpg' ? 'jpg' : 'png';

  for (let index = 0; index < total; index += 1) {
    const slideIndex = slideIndices[index];
    await onBeforeSlide?.(slideIndex);
    const canvas = renderSlide({
      stage,
      slideIndex,
      slideWidth,
      slideHeight,
      stageScale,
      outputScale,
    });
    try {
      const blob = await canvasToBlob(canvas, format, quality);
      const fileName = `post-${String(slideIndex + 1).padStart(2, '0')}.${extension}`;
      if (zip) zip.file(fileName, blob);
      else download(blob, fileName);
      onProgress?.(index + 1, total);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  if (zip) {
    const archive = await zip.generateAsync({ type: 'blob' }, (metadata) => {
      onProgress?.(total * 0.9 + (metadata.percent / 100) * total * 0.1, total);
    });
    download(archive, `carousel-${extension}.zip`);
  }
}

export async function captureSlidePreviews({
  stage,
  slideCount,
  slideWidth,
  slideHeight,
  stageScale,
}: {
  stage: Konva.Stage;
  slideCount: number;
  slideWidth: number;
  slideHeight: number;
  stageScale: number;
}): Promise<string[]> {
  const usedFonts = useEditorStore.getState().texts.map((text) => text.fontFamily);
  await ensureEditorFonts(usedFonts);
  const previewScale = Math.min(1, 420 / slideWidth);
  const previews: string[] = [];

  for (let slideIndex = 0; slideIndex < slideCount; slideIndex += 1) {
    const canvas = renderSlide({
      stage,
      slideIndex,
      slideWidth,
      slideHeight,
      stageScale,
      outputScale: previewScale,
    });
    try {
      previews.push(canvas.toDataURL('image/jpeg', 0.82));
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
  return previews;
}
