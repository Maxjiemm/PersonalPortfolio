import { useEffect, useMemo, useRef, useState } from 'react';
import Konva from 'konva';
import { Group, Image as KonvaImage, Layer, Line, Rect, Stage, Text } from 'react-konva';
import {
  CANVAS_FORMATS,
  useEditorStore,
  type CellSelection,
  type DividerAxis,
  type BackgroundGradient,
  type CanvasGuide,
  type GradientOverlay,
  type GridCell,
  type ImageCrop,
  type SlideLayout,
  type TextPreset,
} from '../store/editorStore';
import { FreeImageLayer } from './FreeImageLayer';
import { CreativeFrameLayer, findFrameSlotAtPoint } from './CreativeFrameLayer';
import { GradientLayer } from './GradientLayer';
import { SlideNumberLayer } from './SlideNumberLayer';
import { TextLayer, type TextEditGeometry } from './TextLayer';
import { TextInlineEditor } from './TextInlineEditor';
import { PHOTO_DRAG_TYPE, type PhotoAsset } from './PhotoTray';
import { isSupportedImageFile } from '../utils/photoStorage';
import { useImageElement } from './useImageElement';
import { getCellBounds, getDividerLimits, getDividerSegments, type DividerSegment } from '../utils/layoutGeometry';
import { useTheme } from '../../context/ThemeContext';

interface CanvasPoint {
  x: number;
  y: number;
}

interface SlideStripProps {
  stageRef: React.RefObject<Konva.Stage | null>;
  onScaleChange: (scale: number) => void;
  fitMode: 'all' | 'one';
  zoom: number;
  onZoomChange: (zoom: number) => void;
  viewResetKey: number;
  safeZonesVisible: boolean;
  originalPhotoSlide: number | null;
  snapEnabled: boolean;
  onActiveSlideChange: (index: number) => void;
  photos: PhotoAsset[];
  pendingTextPreset: TextPreset | null;
  onPendingTextPresetChange: (preset: TextPreset | null) => void;
  onPlaceText: (preset: TextPreset, point: CanvasPoint) => void;
  onTextSelect: (id: string) => void;
  onGradientSelect: (id: string | null) => void;
  framesInteractive: boolean;
  onFrameSelect: (id: string) => void;
  onFrameSlotClick: (frameId: string, slotId: string) => void;
  onDropPhotoToFrameSlot: (photoId: string, frameId: string, slotId: string) => void;
  onDropFilesToFrameSlot: (files: File[], frameId: string, slotId: string) => void;
  textEditSession: { id: string; geometry: TextEditGeometry } | null;
  onTextEditStart: (id: string, geometry: TextEditGeometry) => void;
  onTextEditFinish: () => void;
  cropTarget: CellSelection | null;
  onCropTargetChange: (selection: CellSelection | null) => void;
  swapMode: boolean;
  onSwapComplete: () => void;
  onBrowseCell: (selection: CellSelection) => void;
  onDropFiles: (files: File[], target: CellSelection | null, point: CanvasPoint) => void;
  onDropPhoto: (photoId: string, target: CellSelection | null, point: CanvasPoint) => void;
}

interface CellViewProps {
  cell: GridCell;
  layout: SlideLayout;
  layoutStart: number;
  slideWidth: number;
  slideHeight: number;
  slideCount: number;
  scale: number;
  photo: PhotoAsset | undefined;
  selected: boolean;
  cropping: boolean;
  swapMode: boolean;
  isDarkTheme: boolean;
  slideBackground?: string;
  onSelect: (selection: CellSelection) => void;
  onOpenCrop: (selection: CellSelection) => void;
  onBrowse: (selection: CellSelection) => void;
  onCropChange: (selection: CellSelection, crop: ImageCrop) => void;
  onMove: (source: CellSelection, x: number, y: number) => void;
}

interface DividerLineProps {
  layout: SlideLayout;
  layoutStart: number;
  divider: DividerSegment;
  slideWidth: number;
  slideHeight: number;
  scale: number;
  isDarkTheme: boolean;
  onResize: (
    layoutStart: number,
    axis: DividerAxis,
    leftCellIds: string[],
    rightCellIds: string[],
    coordinate: number,
  ) => void;
  onReset: (
    layoutStart: number,
    axis: DividerAxis,
    leftCellIds: string[],
    rightCellIds: string[],
  ) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isLightHexColor(color: string | undefined, fallbackLight: boolean): boolean {
  if (!color) return fallbackLight;
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return fallbackLight;
  const hex = match[1].length === 3
    ? match[1].split('').map((ch) => ch + ch).join('')
    : match[1];
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance >= 0.55;
}

function SlideBackground({
  index,
  width,
  height,
  color,
  imageUrl,
  gradient,
}: {
  index: number;
  width: number;
  height: number;
  color: string;
  imageUrl?: string;
  gradient: BackgroundGradient | null;
}) {
  const image = useImageElement(imageUrl);
  const scale = image ? Math.max(width / image.naturalWidth, height / image.naturalHeight) : 1;
  const imageWidth = image ? image.naturalWidth * scale : width;
  const imageHeight = image ? image.naturalHeight * scale : height;
  return (
    <Group x={index * width} listening={false}>
      <Rect width={width} height={height} fill={color} />
      {image && (
        <KonvaImage
          image={image}
          x={(width - imageWidth) / 2}
          y={(height - imageHeight) / 2}
          width={imageWidth}
          height={imageHeight}
        />
      )}
      {gradient && (
        <Rect
          width={width}
          height={height}
          fillLinearGradientStartPoint={{ x: 0, y: 0 }}
          fillLinearGradientEndPoint={gradient.direction === 'vertical' ? { x: 0, y: height } : { x: width, y: 0 }}
          fillLinearGradientColorStops={[0, gradient.startColor, 1, gradient.endColor]}
        />
      )}
    </Group>
  );
}

function DividerLine({
  layout,
  layoutStart,
  divider,
  slideWidth,
  slideHeight,
  scale,
  isDarkTheme,
  onResize,
  onReset,
}: DividerLineProps) {
  const span = layout.span ?? 1;
  const layoutWidth = slideWidth * span;
  const innerWidth = Math.max(1, layoutWidth - layout.margin * 2);
  const innerHeight = Math.max(1, slideHeight - layout.margin * 2);
  const vertical = divider.axis === 'vertical';
  const x = vertical
    ? layoutStart * slideWidth + layout.margin + divider.coordinate * innerWidth
    : layoutStart * slideWidth;
  const y = vertical ? 0 : layout.margin + divider.coordinate * innerHeight;
  const points = vertical
    ? [0, layout.margin + divider.start * innerHeight, 0, layout.margin + divider.end * innerHeight]
    : [layout.margin + divider.start * innerWidth, 0, layout.margin + divider.end * innerWidth, 0];

  const limits = getDividerLimits(
    layout.cells,
    divider.axis,
    divider.leftCellIds,
    divider.rightCellIds,
    layoutWidth,
    slideHeight,
    layout.margin,
    80,
  );
  const minPosition = vertical
    ? (layoutStart * slideWidth + layout.margin + limits.min * innerWidth) * scale
    : (layout.margin + limits.min * innerHeight) * scale;
  const maxPosition = vertical
    ? (layoutStart * slideWidth + layout.margin + limits.max * innerWidth) * scale
    : (layout.margin + limits.max * innerHeight) * scale;
  const stableId = `${divider.axis}-${divider.leftCellIds.join('.')}-${divider.rightCellIds.join('.')}`;

  const updateFromNode = (node: Konva.Line) => {
    const coordinate = vertical
      ? (node.x() - layoutStart * slideWidth - layout.margin) / innerWidth
      : (node.y() - layout.margin) / innerHeight;
    onResize(
      layoutStart,
      divider.axis,
      divider.leftCellIds,
      divider.rightCellIds,
      clamp(coordinate, limits.min, limits.max),
    );
  };

  return (
    <Line
      key={stableId}
      x={x}
      y={y}
      points={points}
      stroke={isDarkTheme ? 'rgba(245, 243, 238, 0.42)' : 'rgba(24, 23, 21, 0.34)'}
      strokeWidth={1.5 / scale}
      hitStrokeWidth={20 / scale}
      draggable
      dragBoundFunc={(position) => vertical
        ? { x: clamp(position.x, minPosition, maxPosition), y: 0 }
        : { x: layoutStart * slideWidth * scale, y: clamp(position.y, minPosition, maxPosition) }}
      onDragMove={(event) => updateFromNode(event.target as Konva.Line)}
      onDragEnd={(event) => updateFromNode(event.target as Konva.Line)}
      onDblClick={(event) => {
        event.cancelBubble = true;
        onReset(layoutStart, divider.axis, divider.leftCellIds, divider.rightCellIds);
      }}
      onDblTap={(event) => {
        event.cancelBubble = true;
        onReset(layoutStart, divider.axis, divider.leftCellIds, divider.rightCellIds);
      }}
      onMouseEnter={(event) => {
        const stage = event.target.getStage();
        if (stage) stage.container().style.cursor = vertical ? 'col-resize' : 'row-resize';
      }}
      onMouseLeave={(event) => {
        const stage = event.target.getStage();
        if (stage) stage.container().style.cursor = 'default';
      }}
    />
  );
}

function CellView({
  cell,
  layout,
  layoutStart,
  slideWidth,
  slideHeight,
  slideCount,
  scale,
  photo,
  selected,
  cropping,
  swapMode,
  isDarkTheme,
  slideBackground,
  onSelect,
  onOpenCrop,
  onBrowse,
  onCropChange,
  onMove,
}: CellViewProps) {
  const image = useImageElement(photo?.url);
  const imageNodeRef = useRef<Konva.Image>(null);
  const pinchDistance = useRef<number | null>(null);
  const layoutWidth = slideWidth * (layout.span ?? 1);
  const bounds = getCellBounds(cell, layoutWidth, slideHeight, layout, slideWidth);
  const polaroid = layout.polaroid ?? false;
  const borderWidth = Math.max(0, layout.borderWidth ?? 0);
  const polaroidPadding = polaroid
    ? Math.min(Math.max(borderWidth, 16), bounds.width * 0.18, bounds.height * 0.18)
    : 0;
  const contentX = polaroidPadding;
  const contentY = polaroidPadding;
  const contentWidth = Math.max(1, bounds.width - polaroidPadding * 2);
  const contentHeight = Math.max(1, bounds.height - polaroidPadding * (polaroid ? 4 : 2));
  const centerSlide = clamp(
    Math.floor((layoutStart * slideWidth + bounds.x + bounds.width / 2) / slideWidth),
    0,
    slideCount - 1,
  );
  const source: CellSelection = { slideIndex: layoutStart, activeSlide: centerSlide, cellId: cell.id };
  const isFit = Boolean(cell.crop.fit);
  const baseScale = image
    ? isFit
      ? Math.min(contentWidth / image.naturalWidth, contentHeight / image.naturalHeight)
      : Math.max(contentWidth / image.naturalWidth, contentHeight / image.naturalHeight)
    : 1;
  const imageScale = baseScale * cell.crop.zoom;
  const imageWidth = image ? image.naturalWidth * imageScale : contentWidth;
  const imageHeight = image ? image.naturalHeight * imageScale : contentHeight;
  const imageX = imageWidth >= contentWidth
    ? -(imageWidth - contentWidth) * cell.crop.panX
    : (contentWidth - imageWidth) * cell.crop.panX;
  const imageY = imageHeight >= contentHeight
    ? -(imageHeight - contentHeight) * cell.crop.panY
    : (contentHeight - imageHeight) * cell.crop.panY;

  // Local coordinate bounds inside the clipped cell group (independent of slide offset or stage scale).
  const minLocalX = Math.min(0, contentWidth - imageWidth);
  const maxLocalX = Math.max(0, contentWidth - imageWidth);
  const minLocalY = Math.min(0, contentHeight - imageHeight);
  const maxLocalY = Math.max(0, contentHeight - imageHeight);
  const canPanImage = Boolean(photo) && !swapMode;

  useEffect(() => {
    const node = imageNodeRef.current;
    if (!node || node.isDragging()) return;
    node.position({ x: imageX, y: imageY });
    node.getLayer()?.batchDraw();
  }, [imageX, imageY]);

  const clipRoundedRect = (context: Konva.Context) => {
    const radius = polaroid ? 0 : bounds.radius;
    context.beginPath();
    if (radius === 0) {
      context.rect(0, 0, contentWidth, contentHeight);
    } else {
      context.moveTo(radius, 0);
      context.lineTo(contentWidth - radius, 0);
      context.arcTo(contentWidth, 0, contentWidth, radius, radius);
      context.lineTo(contentWidth, contentHeight - radius);
      context.arcTo(contentWidth, contentHeight, contentWidth - radius, contentHeight, radius);
      context.lineTo(radius, contentHeight);
      context.arcTo(0, contentHeight, 0, contentHeight - radius, radius);
      context.lineTo(0, radius);
      context.arcTo(0, 0, radius, 0, radius);
    }
    context.closePath();
  };

  const useLightPlaceholder = isLightHexColor(slideBackground, !isDarkTheme);
  const emptyCellFill = polaroid ? '#ffffff' : useLightPlaceholder ? '#f3efe9' : '#212226';
  const emptyCellStroke = useLightPlaceholder ? '#c9c1b6' : '#5a5b61';
  const emptyCellPlusFill = useLightPlaceholder ? '#7d766d' : '#87888e';
  const photoBackingFill = useLightPlaceholder ? '#ece7df' : '#202124';

  return (
    <Group
      x={layoutStart * slideWidth + bounds.x}
      y={bounds.y}
      draggable={Boolean(photo) && swapMode}
      onClick={() => {
        onSelect(source);
        if (!photo && !swapMode) onBrowse(source);
      }}
      onTap={() => {
        onSelect(source);
        if (!photo && !swapMode) onBrowse(source);
      }}
      onDblClick={() => {
        onSelect(source);
        if (photo && !swapMode) onOpenCrop(source);
      }}
      onDblTap={() => {
        onSelect(source);
        if (photo && !swapMode) onOpenCrop(source);
      }}
      onDragEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        const stage = event.target.getStage();
        const pointer = stage?.getPointerPosition();
        const absPos = event.target.getAbsolutePosition();
        const dropX = pointer ? pointer.x / scale : (absPos.x / scale + bounds.width / 2);
        const dropY = pointer ? pointer.y / scale : (absPos.y / scale + bounds.height / 2);
        onMove(source, dropX, dropY);
        event.target.position({ x: layoutStart * slideWidth + bounds.x, y: bounds.y });
        event.target.getLayer()?.batchDraw();
      }}
    >
      {polaroid && (
        <Rect
          width={bounds.width}
          height={bounds.height}
          fill={layout.borderColor ?? '#ffffff'}
          listening={false}
        />
      )}
      {!polaroid && borderWidth > 0 && layout.borderPlacement === 'outside' && (
        <Rect
          x={-borderWidth}
          y={-borderWidth}
          width={bounds.width + borderWidth * 2}
          height={bounds.height + borderWidth * 2}
          fill={layout.borderColor ?? '#ffffff'}
          listening={false}
        />
      )}
      <Group x={contentX} y={contentY} clipFunc={clipRoundedRect}>
        <Rect
          width={contentWidth}
          height={contentHeight}
          fill={photo ? (isFit ? undefined : photoBackingFill) : emptyCellFill}
          stroke={photo ? undefined : emptyCellStroke}
          strokeWidth={photo ? 0 : 2}
          dash={photo ? undefined : [8, 7]}
        />
        {image && (
          <KonvaImage
            ref={imageNodeRef}
            image={image}
            x={imageX}
            y={imageY}
            width={imageWidth}
            height={imageHeight}
            draggable={canPanImage}
            onDragMove={(event) => {
              const node = event.target as Konva.Image;
              node.position({
                x: clamp(node.x(), minLocalX, maxLocalX),
                y: clamp(node.y(), minLocalY, maxLocalY),
              });
            }}
            onDblClick={() => {
              onSelect(source);
              if (!swapMode) onOpenCrop(source);
            }}
            onDblTap={() => {
              onSelect(source);
              if (!swapMode) onOpenCrop(source);
            }}
            onDragEnd={(event) => {
              const node = event.target as Konva.Image;
              const clampedX = clamp(node.x(), minLocalX, maxLocalX);
              const clampedY = clamp(node.y(), minLocalY, maxLocalY);
              node.position({ x: clampedX, y: clampedY });
              node.getLayer()?.batchDraw();

              const nextPanX = Math.abs(imageWidth - contentWidth) < 0.5
                ? 0.5
                : imageWidth > contentWidth
                  ? clamp(-clampedX / (imageWidth - contentWidth), 0, 1)
                  : clamp(clampedX / (contentWidth - imageWidth), 0, 1);
              const nextPanY = Math.abs(imageHeight - contentHeight) < 0.5
                ? 0.5
                : imageHeight > contentHeight
                  ? clamp(-clampedY / (imageHeight - contentHeight), 0, 1)
                  : clamp(clampedY / (contentHeight - imageHeight), 0, 1);
              onSelect(source);
              onCropChange(source, {
                ...cell.crop,
                panX: nextPanX,
                panY: nextPanY,
              });
            }}
            onWheel={(event) => {
              if (!cropping) return;
              event.evt.preventDefault();
              const zoom = clamp(cell.crop.zoom * (event.evt.deltaY > 0 ? 0.9 : 1.1), 1, 6);
              onCropChange(source, { ...cell.crop, zoom });
            }}
            onTouchStart={(event) => {
              if (event.evt.touches.length === 2) {
                pinchDistance.current = Math.hypot(
                  event.evt.touches[0].clientX - event.evt.touches[1].clientX,
                  event.evt.touches[0].clientY - event.evt.touches[1].clientY,
                );
              }
            }}
            onTouchMove={(event) => {
              if (!cropping || event.evt.touches.length !== 2 || pinchDistance.current === null) return;
              const distance = Math.hypot(
                event.evt.touches[0].clientX - event.evt.touches[1].clientX,
                event.evt.touches[0].clientY - event.evt.touches[1].clientY,
              );
              const zoom = clamp(cell.crop.zoom * (distance / pinchDistance.current), 1, 6);
              pinchDistance.current = distance;
              onCropChange(source, { ...cell.crop, zoom });
            }}
            onTouchEnd={() => {
              pinchDistance.current = null;
            }}
          />
        )}
        {!photo && (
          <Text
            x={0}
            y={0}
            width={contentWidth}
            height={contentHeight}
            text="+"
            fontSize={Math.min(52, contentWidth / 4, contentHeight / 4)}
            fontFamily="IBM Plex Sans"
            fill={emptyCellPlusFill}
            align="center"
            verticalAlign="middle"
            listening={false}
          />
        )}
        {!polaroid && borderWidth > 0 && layout.borderPlacement !== 'outside' && (
          <Rect
            width={contentWidth}
            height={contentHeight}
            stroke={layout.borderColor ?? '#ffffff'}
            strokeWidth={borderWidth * 2}
            listening={false}
          />
        )}
      </Group>
      {selected && (
        <Rect
          id="selected-cell-outline"
          width={bounds.width}
          height={bounds.height}
          cornerRadius={polaroid ? 0 : bounds.radius}
          stroke={
            swapMode
              ? '#5bbbd1'
              : cropping
                ? (isDarkTheme ? '#E6B450' : '#B45309')
                : (isDarkTheme ? 'rgba(245, 243, 238, 0.82)' : 'rgba(24, 23, 21, 0.78)')
          }
          strokeWidth={2 / scale}
          shadowColor={isDarkTheme ? 'rgba(0, 0, 0, 0.5)' : 'rgba(250, 248, 245, 0.75)'}
          shadowBlur={4}
          shadowOpacity={0.9}
          dash={swapMode ? [14, 10] : undefined}
          listening={false}
        />
      )}
    </Group>
  );
}

export function SlideStrip({
  stageRef,
  onScaleChange,
  fitMode,
  zoom,
  onZoomChange,
  viewResetKey,
  safeZonesVisible,
  originalPhotoSlide,
  snapEnabled,
  onActiveSlideChange,
  photos,
  pendingTextPreset,
  onPendingTextPresetChange,
  onPlaceText,
  onTextSelect,
  onGradientSelect,
  framesInteractive,
  onFrameSelect,
  onFrameSlotClick,
  onDropPhotoToFrameSlot,
  onDropFilesToFrameSlot,
  textEditSession,
  onTextEditStart,
  onTextEditFinish,
  cropTarget,
  onCropTargetChange,
  swapMode,
  onSwapComplete,
  onBrowseCell,
  onDropFiles,
  onDropPhoto,
}: SlideStripProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const isDarkTheme = theme === 'dark';
  const [containerWidth, setContainerWidth] = useState(0);
  const [containerHeight, setContainerHeight] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const pinchStartRef = useRef<{ distance: number; zoom: number } | null>(null);
  const spacePressedRef = useRef(false);
  const panStartRef = useRef<{ pointerX: number; pointerY: number; x: number; y: number } | null>(null);
  const {
    format,
    backgrounds,
    canvasGuides,
    backgroundImages,
    backgroundGradients,
    layouts,
    freeImages,
    creativeFrames,
    texts,
    gradients,
    selectedGradientId,
    gradientsVisible,
    slideNumberSettings,
    slideNumberOverrides,
    freeImageMode,
    selectedCell,
    selectedFreeImageId,
    selectedFrameId,
    selectedTextId,
    activeSlide,
    setActiveSlide,
    setSelectedCell,
    setSelectedFreeImageId,
    updateCreativeFrame,
    updateGradient,
    clearSelection,
    updateCellCrop,
    moveCellImage,
    resizeDivider,
    resetDivider,
    updateFreeImage,
    updateText,
    updateCanvasGuide,
    deleteCanvasGuide,
  } = useEditorStore();
  const { width: slideWidth, height: slideHeight } = CANVAS_FORMATS[format];
  const slideCount = backgrounds.length;
  const designWidth = slideWidth * slideCount;
  // Space kept free around the canvas: the floating toolbar sits at the top.
  const padTop = containerWidth < 640 ? (cropTarget ? 84 : 52) : 64;
  const padBottom = 24;
  const padSide = containerWidth < 640 ? 16 : 40;
  const availableHeight = Math.max(80, containerHeight - padTop - padBottom);
  const fitScale = Math.max(
    0.01,
    Math.min(
      1.5,
      (containerWidth - padSide) / (fitMode === 'one' ? slideWidth : designWidth),
      availableHeight / slideHeight,
    ),
  );
  const scale = Math.min(2, fitScale * zoom);
  const stageWidth = designWidth * scale;
  const stageHeight = slideHeight * scale;
  const fitOffsetX = fitMode === 'one'
    ? (containerWidth - slideWidth * scale) / 2 - activeSlide * slideWidth * scale
    : Math.max(0, (containerWidth - stageWidth) / 2);
  const fitOffsetY = padTop + Math.max(0, (availableHeight - stageHeight) / 2);
  const [snapGuides, setSnapGuides] = useState<Array<{ axis: 'vertical' | 'horizontal'; position: number }>>([]);
  const [selectedCanvasGuideId, setSelectedCanvasGuideId] = useState<string | null>(null);
  const originalPhotoIds = useMemo(() => {
    if (originalPhotoSlide === null) return new Set<string>();
    const slideStart = originalPhotoSlide * slideWidth;
    const slideEnd = slideStart + slideWidth;
    const ids = new Set<string>();
    const backgroundImageId = backgroundImages[originalPhotoSlide];
    if (backgroundImageId) ids.add(backgroundImageId);
    for (const [startText, layout] of Object.entries(layouts)) {
      const layoutStart = Number(startText);
      const layoutWidth = slideWidth * (layout.span ?? 1);
      for (const cell of layout.cells) {
        if (!cell.imageId) continue;
        const bounds = getCellBounds(cell, layoutWidth, slideHeight, layout, slideWidth);
        const cellStart = layoutStart * slideWidth + bounds.x;
        const cellEnd = cellStart + bounds.width;
        if (cellStart < slideEnd && cellEnd > slideStart) ids.add(cell.imageId);
      }
    }
    for (const image of freeImages) {
      if (image.x < slideEnd && image.x + image.width > slideStart) ids.add(image.imageId);
    }
    return ids;
  }, [backgroundImages, freeImages, layouts, originalPhotoSlide, slideHeight, slideWidth]);
  const photosById = useMemo(
    () => new Map(photos.map((photo) => [
      photo.id,
      originalPhotoIds.has(photo.id) ? { ...photo, url: photo.originalUrl } : photo,
    ])),
    [originalPhotoIds, photos],
  );
  const selectedText = texts.find((text) => text.id === textEditSession?.id);

  const findCellAtPoint = (x: number, y: number): CellSelection | null => {
    if (x < 0 || y < 0 || x >= designWidth || y > slideHeight) return null;
    for (const [startString, layout] of Object.entries(layouts)) {
      const layoutStart = Number(startString);
      const layoutWidth = slideWidth * (layout.span ?? 1);
      const relativeX = x - layoutStart * slideWidth;
      if (relativeX < 0 || relativeX > layoutWidth) continue;
      const cell = layout.cells.find((candidate) => {
        const bounds = getCellBounds(candidate, layoutWidth, slideHeight, layout, slideWidth);
        return relativeX >= bounds.x && relativeX <= bounds.x + bounds.width &&
          y >= bounds.y && y <= bounds.y + bounds.height;
      });
      if (cell) {
        return {
          slideIndex: layoutStart,
          activeSlide: Math.floor(x / slideWidth),
          cellId: cell.id,
        };
      }
    }
    return null;
  };

  const handleFreeDrop = (
    event: React.DragEvent<HTMLDivElement>,
  ) => {
    const stage = stageRef.current;
    const stageContainer = stage?.container();
    if (!stageContainer) return null;
    const bounds = stageContainer.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) / scale,
      y: (event.clientY - bounds.top) / scale,
    };
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(([entry]) => {
      setContainerWidth(entry.contentRect.width);
      setContainerHeight(entry.contentRect.height);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const handleWheel = (event: WheelEvent) => {
      if (cropTarget) return;
      if (event.ctrlKey) {
        event.preventDefault();
        onZoomChange(clamp(zoom * (event.deltaY < 0 ? 1.1 : 0.9), 0.5, 2));
        return;
      }
      // Plain wheel / trackpad scroll pans the canvas when it is larger than the view.
      const overflowX = stageWidth > containerWidth - 8;
      const overflowY = stageHeight > availableHeight + 8;
      if (!overflowX && !overflowY) return;
      event.preventDefault();
      const dx = overflowX ? (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) : 0;
      const dy = overflowY && !(event.shiftKey && overflowX) ? event.deltaY : 0;
      setPan((current) => ({
        x: overflowX
          ? clamp(current.x - dx, -(stageWidth + fitOffsetX) + 96, containerWidth - fitOffsetX - 96)
          : current.x,
        y: overflowY
          ? clamp(current.y - dy, -(stageHeight + fitOffsetY) + 96, containerHeight - fitOffsetY - 96)
          : current.y,
      }));
    };
    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [cropTarget, onZoomChange, zoom, stageWidth, stageHeight, containerWidth, containerHeight, availableHeight, fitOffsetX, fitOffsetY]);

  useEffect(() => onScaleChange(scale), [onScaleChange, scale]);

  useEffect(() => {
    setPan({ x: 0, y: 0 });
  }, [activeSlide, fitMode, viewResetKey]);

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !(event.target instanceof HTMLElement &&
        (event.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)))) {
        event.preventDefault();
        spacePressedRef.current = true;
      }
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') spacePressedRef.current = false;
    };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    return () => {
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
    };
  }, []);

  const activateSlide = (index: number) => {
    setActiveSlide(index);
    onActiveSlideChange(index);
  };

  const placeTextFromCanvas = (point: Konva.Vector2d, target: Konva.Node) => {
    const slideIndex = Math.min(slideCount - 1, Math.floor(point.x / (slideWidth * scale)));
    activateSlide(slideIndex);
    if (pendingTextPreset) {
      onPlaceText(pendingTextPreset, { x: point.x / scale, y: point.y / scale });
      onPendingTextPresetChange(null);
    } else if (target === stageRef.current) {
      clearSelection();
    }
  };

  const renderDivider = (layoutStart: number, layout: SlideLayout, divider: DividerSegment) => (
    <DividerLine
      key={`${layoutStart}-${divider.id}`}
      layout={layout}
      layoutStart={layoutStart}
      divider={divider}
      slideWidth={slideWidth}
      slideHeight={slideHeight}
      scale={scale}
      isDarkTheme={isDarkTheme}
      onResize={resizeDivider}
      onReset={resetDivider}
    />
  );

  return (
    <div
      ref={containerRef}
      className="strip-viewport"
      onTouchStart={(event) => {
        if (cropTarget || event.touches.length !== 2) return;
        pinchStartRef.current = {
          distance: Math.hypot(
            event.touches[0].clientX - event.touches[1].clientX,
            event.touches[0].clientY - event.touches[1].clientY,
          ),
          zoom,
        };
      }}
      onTouchMove={(event) => {
        const start = pinchStartRef.current;
        if (cropTarget || !start || event.touches.length !== 2) return;
        const distance = Math.hypot(
          event.touches[0].clientX - event.touches[1].clientX,
          event.touches[0].clientY - event.touches[1].clientY,
        );
        onZoomChange(clamp(start.zoom * (distance / start.distance), 0.5, 2));
      }}
      onTouchEnd={() => {
        pinchStartRef.current = null;
      }}
      onPointerDown={(event) => {
        if (!spacePressedRef.current) return;
        event.preventDefault();
        panStartRef.current = {
          pointerX: event.clientX,
          pointerY: event.clientY,
          x: pan.x,
          y: pan.y,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const start = panStartRef.current;
        if (!start) return;
        setPan({ x: start.x + event.clientX - start.pointerX, y: start.y + event.clientY - start.pointerY });
      }}
      onPointerUp={() => { panStartRef.current = null; }}
      onPointerCancel={() => { panStartRef.current = null; }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(event) => {
        event.preventDefault();
        const point = handleFreeDrop(event);
        if (!point) return;
        const photoId = event.dataTransfer.getData(PHOTO_DRAG_TYPE);
        const files = Array.from(event.dataTransfer.files).filter((file) =>
          isSupportedImageFile(file),
        );
        if (framesInteractive && creativeFrames.length > 0) {
          const frameHit = findFrameSlotAtPoint(creativeFrames, point);
          if (frameHit) {
            if (photoId) {
              onDropPhotoToFrameSlot(photoId, frameHit.frameId, frameHit.slotId);
              return;
            }
            if (files.length > 0) {
              onDropFilesToFrameSlot(files, frameHit.frameId, frameHit.slotId);
              return;
            }
          }
        }
        const target = freeImageMode ? null : findCellAtPoint(point.x, point.y);
        if (photoId) {
          onDropPhoto(photoId, target, point);
          return;
        }
        if (files.length > 0) onDropFiles(files, target, point);
      }}
    >
      {containerWidth > 0 && containerHeight > 0 && (
        <div className="stage-surface" style={{
          width: stageWidth,
          height: stageHeight,
          transform: `translate(${fitOffsetX + pan.x}px, ${fitOffsetY + pan.y}px)`,
        }}>
          <Stage
            ref={stageRef}
            width={stageWidth}
            height={stageHeight}
            style={{ touchAction: 'none' }}
            onClick={(event) => {
              const stage = event.target.getStage();
              const point = stage?.getPointerPosition();
              if (stage && point) placeTextFromCanvas(point, event.target);
            }}
            onTap={(event) => {
              const stage = event.target.getStage();
              const point = stage?.getPointerPosition();
              if (stage && point) placeTextFromCanvas(point, event.target);
            }}
            aria-label="Continuous carousel slide canvas"
          >
            <Layer>
              <Group scaleX={scale} scaleY={scale}>
                {backgrounds.map((background, index) => (
                  <SlideBackground
                    key={`background-${index}`}
                    index={index}
                    width={slideWidth}
                    height={slideHeight}
                    color={background}
                    imageUrl={photosById.get(backgroundImages[index] ?? '')?.url}
                    gradient={backgroundGradients[index] ?? null}
                  />
                ))}
                {Object.entries(layouts).flatMap(([startText, layout]) =>
                  layout.backgroundColor
                    ? [(
                        <Rect
                          key={`layout-background-${startText}`}
                          x={Number(startText) * slideWidth}
                          y={0}
                          width={slideWidth * (layout.span ?? 1)}
                          height={slideHeight}
                          fill={layout.backgroundColor}
                          listening={false}
                        />
                      )]
                    : [],
                )}
                {Object.entries(layouts).flatMap(([startString, layout]) => {
                  const layoutStart = Number(startString);
                  return layout.cells.map((cell) => {
                    const isCropping = cropTarget?.slideIndex === layoutStart &&
                      cropTarget.cellId === cell.id;
                    return (
                      <CellView
                        key={cell.id}
                        cell={cell}
                        layout={layout}
                        layoutStart={layoutStart}
                        slideWidth={slideWidth}
                        slideHeight={slideHeight}
                        slideCount={slideCount}
                        scale={scale}
                        photo={cell.imageId ? photosById.get(cell.imageId) : undefined}
                        selected={selectedCell?.slideIndex === layoutStart && selectedCell.cellId === cell.id}
                        cropping={isCropping}
                        swapMode={swapMode}
                        isDarkTheme={isDarkTheme}
                        slideBackground={layout.backgroundColor ?? backgrounds[layoutStart]}
                        onSelect={(nextSelection) => {
                          if (
                            swapMode &&
                            selectedCell &&
                            (selectedCell.slideIndex !== nextSelection.slideIndex ||
                              selectedCell.cellId !== nextSelection.cellId)
                          ) {
                            moveCellImage(selectedCell, nextSelection);
                            activateSlide(nextSelection.activeSlide ?? nextSelection.slideIndex);
                            setSelectedCell(nextSelection);
                            setSelectedFreeImageId(null);
                            onSwapComplete();
                            return;
                          }
                          activateSlide(nextSelection.activeSlide ?? nextSelection.slideIndex);
                          setSelectedCell(nextSelection);
                          setSelectedFreeImageId(null);
                        }}
                        onOpenCrop={onCropTargetChange}
                        onBrowse={onBrowseCell}
                        onCropChange={(nextSelection, crop) =>
                          updateCellCrop(nextSelection.slideIndex, nextSelection.cellId, crop)
                        }
                        onMove={moveCellImageAt}
                      />
                    );
                  });
                })}
                <FreeImageLayer
                  images={freeImages}
                  photosById={photosById}
                  selectedImageId={selectedFreeImageId}
                  scale={scale}
                  snapEnabled={snapEnabled}
                  manualGuides={canvasGuides}
                  texts={texts}
                  layouts={layouts}
                  slideCount={slideCount}
                  slideWidth={slideWidth}
                  slideHeight={slideHeight}
                  onSelect={(id) => {
                    const image = freeImages.find((candidate) => candidate.id === id);
                    setSelectedFreeImageId(id);
                    if (image) {
                      activateSlide(Math.min(
                        slideCount - 1,
                        Math.floor((image.x + image.width / 2) / slideWidth),
                      ));
                    }
                  }}
                  onUpdate={updateFreeImage}
                  onSnapGuidesChange={setSnapGuides}
                />
                <CreativeFrameLayer
                  frames={creativeFrames}
                  photosById={photosById}
                  selectedFrameId={selectedFrameId}
                  interactive={framesInteractive}
                  scale={scale}
                  snapEnabled={snapEnabled}
                  manualGuides={canvasGuides}
                  texts={texts}
                  freeImages={freeImages}
                  layouts={layouts}
                  slideCount={slideCount}
                  slideWidth={slideWidth}
                  slideHeight={slideHeight}
                  onSelect={(id) => {
                    const frame = creativeFrames.find((candidate) => candidate.id === id);
                    onFrameSelect(id);
                    if (frame) {
                      activateSlide(Math.min(
                        slideCount - 1,
                        Math.max(0, Math.floor((frame.x + frame.width / 2) / slideWidth)),
                      ));
                    }
                  }}
                  onSlotClick={onFrameSlotClick}
                  onUpdate={updateCreativeFrame}
                  onSnapGuidesChange={setSnapGuides}
                />
                <GradientLayer
                  gradients={gradients}
                  layouts={layouts}
                  visible={gradientsVisible}
                  selectedId={selectedGradientId}
                  scale={scale}
                  slideWidth={slideWidth}
                  slideHeight={slideHeight}
                  onSelect={(gradient: GradientOverlay) =>
                    onGradientSelect(gradient.id)
                  }
                  onUpdate={updateGradient}
                />
                <TextLayer
                  elements={texts}
                  layouts={layouts}
                  freeImages={freeImages}
                  selectedId={selectedTextId}
                  editingId={textEditSession?.id ?? null}
                  scale={scale}
                  slideCount={slideCount}
                  slideWidth={slideWidth}
                  slideHeight={slideHeight}
                  snapEnabled={snapEnabled}
                  manualGuides={canvasGuides}
                  onSelect={onTextSelect}
                  onUpdate={updateText}
                  onEdit={onTextEditStart}
                  onSnapGuidesChange={setSnapGuides}
                />
              </Group>
            </Layer>
            <Layer id="grid-dividers">
              <Group scaleX={scale} scaleY={scale}>
                {Object.entries(layouts).flatMap(([startString, layout]) => {
                  const layoutStart = Number(startString);
                  return getDividerSegments(layout.cells).map((divider) =>
                    renderDivider(layoutStart, layout, divider),
                  );
                })}
              </Group>
            </Layer>
            <Layer id="slide-guides" listening={false}>
              <Group scaleX={scale} scaleY={scale}>
                {Array.from({ length: slideCount - 1 }, (_, index) => (
                  <Line
                    key={`divider-${index}`}
                    points={[(index + 1) * slideWidth, 0, (index + 1) * slideWidth, slideHeight]}
                    stroke={isDarkTheme ? 'rgba(245, 243, 238, 0.28)' : 'rgba(24, 23, 21, 0.22)'}
                    strokeWidth={1.5 / scale}
                    dash={[12 / scale, 10 / scale]}
                    listening={false}
                  />
                ))}
                {snapGuides.map((guide, index) => (
                  <Line
                    key={`snap-${guide.axis}-${guide.position}-${index}`}
                    points={guide.axis === 'vertical'
                      ? [guide.position, 0, guide.position, slideHeight]
                      : [0, guide.position, designWidth, guide.position]}
                    stroke="#5bbbd1"
                    strokeWidth={1 / scale}
                    listening={false}
                  />
                ))}
                <Rect
                  x={activeSlide * slideWidth + 1 / scale}
                  y={1 / scale}
                  width={slideWidth - 2 / scale}
                  height={slideHeight - 2 / scale}
                  stroke={isDarkTheme ? 'rgba(245, 243, 238, 0.52)' : 'rgba(24, 23, 21, 0.45)'}
                  strokeWidth={1.75 / scale}
                  shadowColor={isDarkTheme ? 'rgba(0, 0, 0, 0.55)' : 'rgba(250, 248, 245, 0.7)'}
                  shadowBlur={5}
                  shadowOpacity={0.85}
                  listening={false}
                />
              </Group>
            </Layer>
            <Layer id="safe-zone-guides" listening={false} visible={safeZonesVisible}>
              <Group scaleX={scale} scaleY={scale}>
                {backgrounds.map((_, index) => {
                  const crop = (ratio: number) => {
                    const slideRatio = slideWidth / slideHeight;
                    if (slideRatio > ratio) {
                      const width = slideHeight * ratio;
                      return { x: index * slideWidth + (slideWidth - width) / 2, y: 0, width, height: slideHeight };
                    }
                    const height = slideWidth / ratio;
                    return { x: index * slideWidth, y: (slideHeight - height) / 2, width: slideWidth, height };
                  };
                  const square = crop(1);
                  const profile = crop(3 / 4);
                  return (
                    <Group key={`safe-zones-${index}`} listening={false}>
                      <Rect {...profile} stroke="#5bbbd1" strokeWidth={4} dash={[18, 12]} />
                      <Text
                        x={profile.x + 14}
                        y={profile.y + 14}
                        text="3:4 profile crop"
                        fontFamily="IBM Plex Sans"
                        fontSize={20}
                        fill="#5bbbd1"
                      />
                      <Rect {...square} stroke="#f59697" strokeWidth={4} dash={[10, 10]} />
                      <Text
                        x={square.x + 14}
                        y={square.y + 42}
                        text="1:1 profile crop"
                        fontFamily="IBM Plex Sans"
                        fontSize={20}
                        fill="#f59697"
                      />
                    </Group>
                  );
                })}
              </Group>
            </Layer>
            <Layer id="manual-canvas-guides">
              <Group scaleX={scale} scaleY={scale}>
                {canvasGuides.map((guide: CanvasGuide) => (
                  <Line
                    key={guide.id}
                    x={guide.axis === 'vertical' ? guide.position : 0}
                    y={guide.axis === 'horizontal' ? guide.position : 0}
                    points={guide.axis === 'vertical'
                      ? [0, 0, 0, slideHeight]
                      : [0, 0, designWidth, 0]}
                    stroke={selectedCanvasGuideId === guide.id ? '#f59697' : '#5bbbd1'}
                    strokeWidth={2 / scale}
                    hitStrokeWidth={16 / scale}
                    dash={[12 / scale, 8 / scale]}
                    draggable
                    onClick={(event) => {
                      event.cancelBubble = true;
                      setSelectedCanvasGuideId(guide.id);
                    }}
                    onTap={(event) => {
                      event.cancelBubble = true;
                      setSelectedCanvasGuideId(guide.id);
                    }}
                    onDragStart={() => setSelectedCanvasGuideId(guide.id)}
                    onDragEnd={(event) => {
                      const position = guide.axis === 'vertical'
                        ? event.target.x()
                        : event.target.y();
                      updateCanvasGuide(
                        guide.id,
                        clamp(position, 0, guide.axis === 'vertical' ? designWidth : slideHeight),
                      );
                    }}
                    perfectDrawEnabled={false}
                  />
                ))}
              </Group>
            </Layer>
            <SlideNumberLayer
              slideCount={slideCount}
              slideWidth={slideWidth}
              slideHeight={slideHeight}
              scale={scale}
              settings={slideNumberSettings}
              overrides={slideNumberOverrides}
            />
          </Stage>
          {textEditSession && selectedText && (
            <TextInlineEditor
              key={textEditSession.id}
              element={selectedText}
              geometry={textEditSession.geometry}
              scale={scale}
              onChange={(text) => updateText(textEditSession.id, { text })}
              onFinish={onTextEditFinish}
              onCancel={onTextEditFinish}
            />
          )}
        </div>
      )}
      {selectedCanvasGuideId && canvasGuides.some((guide) => guide.id === selectedCanvasGuideId) && (
        <button
          type="button"
          className="canvas-guide-remove"
          onClick={() => {
            deleteCanvasGuide(selectedCanvasGuideId);
            setSelectedCanvasGuideId(null);
          }}
        >
          Remove selected guide
        </button>
      )}
    </div>
  );

  function moveCellImageAt(source: CellSelection, x: number, y: number) {
    const target = findCellAtPoint(x, y);
    if (target) {
      moveCellImage(source, target);
      setSelectedCell(target);
    }
    onSwapComplete();
  }
}
