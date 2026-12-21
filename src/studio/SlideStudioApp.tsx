import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type Konva from 'konva';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowLeftRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Download,
  Eye,
  FolderOpen,
  Frame,
  Heart,
  HelpCircle,
  Images,
  LayoutGrid,
  Layers,
  MessageCircle,
  Minus,
  Moon,
  MoreHorizontal,
  Plus,
  Redo2,
  Ruler,
  Save,
  Send,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { ensureEditorFonts } from './utils/fontLoader';
import './slide-studio.css';
import { GradientPanel } from './components/GradientPanel';
import { FramesPanel } from './components/FramesPanel';
import { LayersPopover } from './components/LayersPopover';
import { PhotoTray, type PhotoAsset } from './components/PhotoTray';
import { Toast } from './components/Toast';
import { SlideNumberPanel } from './components/SlideNumberPanel';
import { TemplatePicker } from './components/TemplatePicker';
import { TextPropertiesPanel } from './components/TextPropertiesPanel';
import type { TextEditGeometry } from './components/TextLayer';
import {
  CANVAS_FORMATS,
  MAX_SLIDES,
  SLIDE_BACKGROUND_SWATCHES,
  createBlankEditorDocument,
  getCurrentEditorDocument,
  useEditorStore,
  type CanvasFormat,
  type EditorDocument,
  type CellSelection,
  type TextPreset,
} from './store/editorStore';
import type { TemplateSpan } from './templates/gridTemplates';
import {
  addPhotosToProject,
  isSupportedImageFile,
  listPhotos,
  migrateLegacyPhotos,
  releaseProjectPhotos,
  removePhotosFromProject,
  savePhoto,
  type StoredPhoto,
} from './utils/photoStorage';
import {
  deleteProject as deleteProjectRecord,
  getProject,
  listProjects,
  saveProject,
  type ProjectRecord,
} from './utils/projectStorage';
import type { ExportImageFormat } from './utils/exportSlides';
import { preloadImageSources } from './components/useImageElement';
import { getCellBounds } from './utils/layoutGeometry';
import { getCreativeFrameDefinition, type CreativeFrameKind } from './templates/creativeFrames';

const ACTIVE_PROJECT_KEY = 'slide-studio-active-project-v1';
const STUDIO_MODE_KEY = 'slide-studio-mode-v1';
type StudioMode = 'personal' | 'professional';
const LazySlideStrip = lazy(() =>
  import('./components/SlideStrip').then((module) => ({ default: module.SlideStrip })),
);

type ToolId = 'canvas' | 'layout' | 'photos' | 'text' | 'frames' | 'overlay';

const TOOLS: Array<{ id: ToolId; label: string; icon: LucideIcon }> = [
  { id: 'layout', label: 'Layout', icon: LayoutGrid },
  { id: 'photos', label: 'Photos', icon: Images },
  { id: 'frames', label: 'Frames', icon: Frame },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'overlay', label: 'Overlay', icon: Layers },
  { id: 'canvas', label: 'Canvas', icon: SlidersHorizontal },
];

/** Black or white, whichever reads better on the given background color. */
function readableOn(hex: string): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!match) return '#ffffff';
  const value = parseInt(match[1], 16);
  const luminance = 0.299 * ((value >> 16) & 255) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255);
  return luminance > 150 ? '#111111' : '#ffffff';
}

function referencedPhotoIds(document: EditorDocument): Set<string> {
  return new Set([
    ...document.backgroundImages.filter((id): id is string => Boolean(id)),
    ...Object.values(document.layouts).flatMap((layout) =>
      layout.cells.flatMap((cell) => cell.imageId ? [cell.imageId] : []),
    ),
    ...document.freeImages.map((image) => image.imageId),
    ...(document.creativeFrames ?? []).flatMap((frame) =>
      Object.values(frame.slots).filter((id): id is string => Boolean(id)),
    ),
  ]);
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not encode an image for project export.'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read an image for project export.'));
    reader.readAsDataURL(blob);
  });
}

function imageBlobFromDataUrl(dataUrl: string): Blob {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([a-zA-Z0-9+/=]+)$/.exec(dataUrl);
  if (!match) throw new Error('The project contains an invalid embedded image.');
  const binary = atob(match[2]);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: match[1] });
}

function isEditorDocument(value: unknown): value is EditorDocument {
  if (!value || typeof value !== 'object') return false;
  const document = value as Record<string, unknown>;
  return (
    ['portrait', 'square', 'story'].includes(String(document.format)) &&
    Array.isArray(document.backgrounds) &&
    document.backgrounds.length >= 2 &&
    document.backgrounds.length <= MAX_SLIDES &&
    document.backgrounds.every((color: unknown) => typeof color === 'string') &&
    Array.isArray(document.backgroundImages) &&
    Array.isArray(document.backgroundGradients) &&
    document.backgroundImages.length === document.backgrounds.length &&
    document.backgroundGradients.length === document.backgrounds.length &&
    (!('canvasGuides' in document) ||
      (Array.isArray(document.canvasGuides) && document.canvasGuides.every((guide: unknown) =>
        Boolean(guide) &&
        typeof guide === 'object' &&
        typeof (guide as Record<string, unknown>).id === 'string' &&
        ['vertical', 'horizontal'].includes(String((guide as Record<string, unknown>).axis)) &&
        typeof (guide as Record<string, unknown>).position === 'number' &&
        Number.isFinite((guide as Record<string, unknown>).position),
      ))) &&
    Boolean(document.layouts) &&
    typeof document.layouts === 'object' &&
    Array.isArray(document.freeImages) &&
    Array.isArray(document.texts) &&
    Array.isArray(document.gradients) &&
    Boolean(document.slideNumberSettings) &&
    typeof document.slideNumberSettings === 'object' &&
    Boolean(document.slideNumberOverrides) &&
    typeof document.slideNumberOverrides === 'object'
  );
}

function saveDownload(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function waitForPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function SlideStudioApp() {
  const { theme, toggleTheme } = useTheme();
  useEffect(() => {
    useEditorStore.getState().syncDefaultBackgroundToTheme(theme);
  }, [theme]);
  const stageRef = useRef<Konva.Stage>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const pendingCellRef = useRef<CellSelection | null>(null);
  const pendingFrameSlotRef = useRef<{ frameId: string; slotId: string } | null>(null);
  const photoUrlsRef = useRef<string[]>([]);
  const photoAssetsRef = useRef(new Map<string, PhotoAsset>());
  const photoRefreshIdRef = useRef(0);
  const activeProjectRef = useRef<ProjectRecord | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const historyPointerCountRef = useRef(0);
  const clipboardRef = useRef<
    | { type: 'text'; value: ReturnType<typeof useEditorStore.getState>['texts'][number] }
    | { type: 'image'; value: ReturnType<typeof useEditorStore.getState>['freeImages'][number] }
    | { type: 'frame'; value: ReturnType<typeof useEditorStore.getState>['creativeFrames'][number] }
    | { type: 'gradient'; value: ReturnType<typeof useEditorStore.getState>['gradients'][number] }
    | { type: 'cell'; imageId: string | null }
    | null
  >(null);
  const [studioMode, setStudioMode] = useState<StudioMode>(() => {
    try {
      return localStorage.getItem(STUDIO_MODE_KEY) === 'professional' ? 'professional' : 'personal';
    } catch {
      return 'personal';
    }
  });
  const isPersonalMode = studioMode === 'personal';
  const visibleTools = TOOLS.filter((item) =>
    isPersonalMode ? item.id !== 'overlay' : item.id !== 'frames',
  );

  const updateStudioMode = (nextMode: StudioMode) => {
    setStudioMode(nextMode);
    try {
      localStorage.setItem(STUDIO_MODE_KEY, nextMode);
    } catch {
      // ignore storage errors
    }
    if (nextMode === 'personal') {
      setSelectedGradientId(null);
      setTool((current) => (current === 'overlay' ? 'layout' : current));
    } else {
      setSelectedFrameId(null);
      setLayersMenuOpen(false);
      setTool((current) => (current === 'frames' ? 'layout' : current));
    }
  };

  const [scale, setScale] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState('');
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportScope, setExportScope] = useState<'all' | 'active'>('all');
  const [exportFormat, setExportFormat] = useState<ExportImageFormat>('jpg');
  const [exportQuality, setExportQuality] = useState(0.9);
  const [exportOutputScale, setExportOutputScale] = useState<1 | 2>(1);
  const [exportAsZip, setExportAsZip] = useState(true);
  const [exportProgress, setExportProgress] = useState<{ complete: number; total: number } | null>(null);
  const [originalPhotoSlide, setOriginalPhotoSlide] = useState<number | null>(null);
  const originalPreloadReleaseRef = useRef<(() => void) | null>(null);
  const [fitMode, setFitMode] = useState<'all' | 'one'>('all');
  const [zoom, setZoom] = useState(1);
  const [viewResetKey, setViewResetKey] = useState(0);
  const [safeZonesVisible, setSafeZonesVisible] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(
    () => localStorage.getItem('slide-studio-snap-enabled') !== 'false',
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewImages, setPreviewImages] = useState<string[]>([]);
  const [previewSlide, setPreviewSlide] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewLiked, setPreviewLiked] = useState(false);
  const [previewSaved, setPreviewSaved] = useState(false);
  const [previewHeartBurst, setPreviewHeartBurst] = useState(false);
  const [previewDragOffset, setPreviewDragOffset] = useState(0);
  const [previewDragging, setPreviewDragging] = useState(false);
  const previewViewportRef = useRef<HTMLDivElement>(null);
  const previewDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    lockedAxis: 'x' | 'y' | null;
    moved: boolean;
  } | null>(null);
  const previewLastTapRef = useRef(0);
  const previewWheelLockRef = useRef(0);
  const [onboardingVisible, setOnboardingVisible] = useState(
    () => localStorage.getItem('slide-studio-onboarding-dismissed') !== 'true',
  );
  const [libraryMessage, setLibraryMessage] = useState('');
  const [photos, setPhotos] = useState<PhotoAsset[]>([]);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [projectRecords, setProjectRecords] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState('');
  const [activeProjectName, setActiveProjectName] = useState('My carousel');
  const [projectManagerOpen, setProjectManagerOpen] = useState(false);
  const [projectMessage, setProjectMessage] = useState('');
  const [projectBusy, setProjectBusy] = useState(false);
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>('saved');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [tool, setTool] = useState<ToolId | null>(() =>
    window.matchMedia('(max-width: 820px)').matches ? null : 'layout',
  );
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const viewMenuRef = useRef<HTMLDivElement>(null);
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const layersMenuRef = useRef<HTMLDivElement>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mobileMoreRef = useRef<HTMLDivElement>(null);
  const [cropTarget, setCropTarget] = useState<CellSelection | null>(null);
  const [swapMode, setSwapMode] = useState(false);
  const [pendingTextPreset, setPendingTextPreset] = useState<TextPreset | null>(null);
  const [textEditSession, setTextEditSession] = useState<{
    id: string;
    geometry: TextEditGeometry;
  } | null>(null);
  const [templateScope, setTemplateScope] = useState<TemplateSpan>(1);
  const [templateStart, setTemplateStart] = useState(() => {
    const state = useEditorStore.getState();
    const existing = Object.entries(state.layouts).find(([startString, layout]) => {
      const start = Number(startString);
      return state.activeSlide >= start && state.activeSlide < start + (layout.span ?? 1);
    });
    return existing ? Number(existing[0]) : state.activeSlide;
  });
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
    selectedCell,
    selectedFrameId,
    selectedTextId,
    selectedGradientId,
    gradientsVisible,
    history,
    slideNumberSettings,
    slideNumberOverrides,
    activeSlide,
    applyToAll,
    freeImageMode,
    setFormat,
    setSlideCount,
    setActiveSlide,
    addCanvasGuide,
    clearCanvasGuides,
    setApplyToAll,
    setFreeImageMode,
    setBackground,
    setBackgroundImage,
    setBackgroundGradient,
    beginHistoryBatch,
    endHistoryBatch,
    undo,
    redo,
    deleteSlide,
    duplicateSlide,
    reorderSlideGroup,
    setSelectedCell,
    addCellGradient,
    addSlideGradient,
    addFreeGradient,
    updateGradient,
    setSelectedGradientId,
    deleteGradient,
    setGradientsVisible,
    moveSlideGroup,
    updateSlideNumberSettings,
    setSlideNumberOverride,
    applyTemplate,
    setLayoutSettings,
    setCellImage,
    updateCellCrop,
    addFreeImage,
    updateFreeImage,
    duplicateFreeImage,
    deleteFreeImage,
    setSelectedFreeImageId,
    addCreativeFrame,
    updateCreativeFrame,
    setCreativeFrameSlot,
    setCreativeFrameText,
    setCreativeFrameMeta,
    duplicateCreativeFrame,
    deleteCreativeFrame,
    setCreativeFrameLayerOrder,
    moveCreativeFrameStep,
    reorderCreativeFrame,
    setSelectedFrameId,
    addText,
    updateText,
    setSelectedTextId,
    duplicateText,
    deleteText,
    setTextLayerOrder,
    duplicateGradient,
    loadDocument,
  } = useEditorStore();
  const slideCount = backgrounds.length;
  const { width: slideWidth, height: slideHeight } = CANVAS_FORMATS[format];
  const activeLayoutEntry = Object.entries(layouts).find(([startString, candidate]) => {
    const start = Number(startString);
    return activeSlide >= start && activeSlide < start + (candidate.span ?? 1);
  });
  const layoutStart = activeLayoutEntry ? Number(activeLayoutEntry[0]) : activeSlide;
  const layout = activeLayoutEntry?.[1];
  const layoutSpan = layout?.span ?? 1;
  const templateLayout = layouts[templateStart];
  const selectedText = texts.find((text) => text.id === selectedTextId) ?? null;
  const selectedGradient = gradients.find(
    (gradient) => gradient.id === selectedGradientId,
  ) ?? null;
  const selectedCellHasImage = Boolean(
    selectedCell &&
    layouts[selectedCell.slideIndex]?.cells.find(
      (cell) => cell.id === selectedCell.cellId,
    )?.imageId,
  );

  const resetViewportScroll = useCallback(() => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.documentElement.scrollLeft = 0;
    document.body.scrollTop = 0;
    document.body.scrollLeft = 0;
    const shell = document.querySelector('.app-shell');
    if (shell instanceof HTMLElement) {
      shell.scrollTop = 0;
      shell.scrollLeft = 0;
    }
    const editor = document.querySelector('.editor');
    if (editor instanceof HTMLElement) {
      editor.scrollTop = 0;
      editor.scrollLeft = 0;
    }
  }, []);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Slide Studio — max_with_a_camera';

    let active = true;
    const handleFontsDone = () => {
      if (active) stageRef.current?.batchDraw();
    };
    void ensureEditorFonts()
      .then(() => {
        if (active) stageRef.current?.batchDraw();
      })
      .catch((error: unknown) => {
        console.error('Slide Studio could not load its bundled fonts.', error);
      });

    document.fonts?.addEventListener?.('loadingdone', handleFontsDone);
    return () => {
      active = false;
      document.title = previousTitle;
      document.fonts?.removeEventListener?.('loadingdone', handleFontsDone);
    };
  }, []);

  useEffect(() => {
    const handleWindowScroll = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        resetViewportScroll();
      }
    };
    window.addEventListener('scroll', handleWindowScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleWindowScroll);
  }, [resetViewportScroll]);

  const selectSlide = useCallback((index: number) => {
    setActiveSlide(index);
    setTemplateStart(index);
  }, [setActiveSlide]);

  useEffect(() => {
    if (!viewMenuOpen) return undefined;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && viewMenuRef.current?.contains(event.target)) return;
      setViewMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setViewMenuOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [viewMenuOpen]);

  useEffect(() => {
    if (!layersMenuOpen) return undefined;
    const close = (event: PointerEvent) => {
      if (layersMenuRef.current && !layersMenuRef.current.contains(event.target as Node)) {
        setLayersMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLayersMenuOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [layersMenuOpen]);

  useEffect(() => {
    if (!mobileMoreOpen) return undefined;
    const close = (event: PointerEvent) => {
      if (mobileMoreRef.current && !mobileMoreRef.current.contains(event.target as Node)) {
        setMobileMoreOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMoreOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [mobileMoreOpen]);

  useEffect(() => {
    if (!cropTarget && !swapMode) return undefined;
    const closeModesOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Enter') {
        setCropTarget(null);
        setSwapMode(false);
      }
    };
    document.addEventListener('keydown', closeModesOnEscape);
    return () => document.removeEventListener('keydown', closeModesOnEscape);
  }, [cropTarget, swapMode]);

  useEffect(() => {
    if (!selectedCell || !selectedCellHasImage) {
      setSwapMode(false);
    }
  }, [selectedCell, selectedCellHasImage]);

  const openProjects = () => {
    setProjectMessage('');
    setProjectManagerOpen(true);
    void refreshProjects().catch((error: unknown) =>
      setProjectMessage(error instanceof Error ? error.message : 'Could not list projects.'),
    );
  };

  const handleGradientSelect = (id: string | null) => {
    if (isPersonalMode) {
      setSelectedGradientId(null);
      return;
    }
    setSelectedGradientId(id);
    const gradient = gradients.find((candidate) => candidate.id === id);
    if (!gradient) return;
    setTool('overlay');
    const index = gradient.target.type === 'free' && gradient.geometry
      ? Math.floor((gradient.geometry.x + gradient.geometry.width / 2) / slideWidth)
      : gradient.target.type === 'free' ? activeSlide : gradient.target.slideIndex;
    selectSlide(Math.max(0, Math.min(slideCount - 1, index)));
  };

  const handleMoveSlideGroup = (direction: 'left' | 'right') => {
    const nextActiveSlide = moveSlideGroup(activeSlide, direction);
    const nextLayouts = useEditorStore.getState().layouts;
    const activeLayout = Object.entries(nextLayouts).find(([startString, candidate]) => {
      const start = Number(startString);
      return nextActiveSlide >= start && nextActiveSlide < start + (candidate.span ?? 1);
    });
    setTemplateStart(activeLayout ? Number(activeLayout[0]) : nextActiveSlide);
  };

  const selectedFrame = creativeFrames.find((frame) => frame.id === selectedFrameId) ?? null;

  const handleAddCreativeFrame = (kind: CreativeFrameKind) => {
    addCreativeFrame(kind, activeSlide);
    setTool('frames');
  };

  const handleFrameSelect = (id: string) => {
    if (!isPersonalMode) return;
    setSelectedFrameId(id);
    setTool('frames');
  };

  const handleAutoFillFrameSlots = (frameId: string) => {
    const frame = creativeFrames.find((item) => item.id === frameId);
    if (!frame || photos.length === 0) return;
    const def = getCreativeFrameDefinition(frame.kind);
    let photoIdx = 0;
    for (const slot of def.slots) {
      if (!frame.slots[slot.id]) {
        const photo = photos[photoIdx % photos.length];
        setCreativeFrameSlot(frameId, slot.id, photo.id);
        photoIdx += 1;
      }
    }
  };

  const hasSpanningContent = () =>
    freeImages.some((image) => Math.floor(image.x / slideWidth) !== Math.floor((image.x + image.width) / slideWidth)) ||
    creativeFrames.some((frame) => Math.floor(frame.x / slideWidth) !== Math.floor((frame.x + frame.width) / slideWidth)) ||
    texts.some((text) => Math.floor(text.x / slideWidth) !== Math.floor((text.x + text.width) / slideWidth)) ||
    gradients.some((gradient) =>
      gradient.target.type === 'free' &&
      gradient.geometry &&
      Math.floor(gradient.geometry.x / slideWidth) !==
        Math.floor((gradient.geometry.x + gradient.geometry.width) / slideWidth),
    );

  const handleReorderSlide = (from: number, to: number) => {
    if (from === to) return;
    if (hasSpanningContent() && !window.confirm(
      'Some objects cross slide borders. They will stay anchored to their original left slide while the slide groups move. Continue?',
    )) return;
    reorderSlideGroup(from, to);
    const nextActive = useEditorStore.getState().activeSlide;
    const nextLayout = Object.entries(useEditorStore.getState().layouts).find(([startText, candidate]) => {
      const start = Number(startText);
      return nextActive >= start && nextActive < start + (candidate.span ?? 1);
    });
    setTemplateStart(nextLayout ? Number(nextLayout[0]) : nextActive);
  };

  const handleTextSelect = (id: string) => {
    const text = texts.find((element) => element.id === id);
    setTool('text');
    setSelectedTextId(id);
    setPendingTextPreset(null);
    setTextEditSession(null);
    if (text) {
      selectSlide(Math.max(0, Math.min(
        slideCount - 1,
        Math.floor((text.x + text.width / 2) / slideWidth),
      )));
    }
  };

  const handlePlaceText = (preset: TextPreset, point: { x: number; y: number }) => {
    addText(preset, point);
    setTextEditSession(null);
    setPendingTextPreset(null);
  };

  const handleChooseTextPreset = (preset: TextPreset) => {
    setTool('text');
    setPendingTextPreset((current) => current === preset ? null : preset);
    setTextEditSession(null);
  };

  const duplicateSelectedText = () => {
    if (!selectedText) return;
    duplicateText(selectedText.id);
    setTextEditSession(null);
  };

  const deleteSelectedText = () => {
    if (!selectedText) return;
    deleteText(selectedText.id);
    setTextEditSession(null);
  };
  const cropCell = cropTarget
    ? layouts[cropTarget.slideIndex]?.cells.find((cell) => cell.id === cropTarget.cellId)
    : undefined;

  const placeFreePhoto = useCallback((
    imageId: string,
    imageWidth: number,
    imageHeight: number,
    point: { x: number; y: number },
  ) => {
    const aspect = imageWidth / imageHeight;
    let width = Math.min(560, slideWidth * 0.72);
    let height = width / aspect;
    if (height > slideHeight * 0.72) {
      height = slideHeight * 0.72;
      width = height * aspect;
    }
    addFreeImage({
      imageId,
      x: point.x - width / 2,
      y: point.y - height / 2,
      width,
      height,
      rotation: 0,
    });
    setSelectedCell(null);
    selectSlide(Math.max(0, Math.min(slideCount - 1, Math.floor(point.x / slideWidth))));
  }, [addFreeImage, selectSlide, setSelectedCell, slideCount, slideHeight, slideWidth]);

  const refreshPhotos = useCallback(async () => {
    const refreshId = ++photoRefreshIdRef.current;
    const trayProjectId = activeProjectRef.current?.id;
    const stored = trayProjectId ? await listPhotos(trayProjectId) : [];
    const previousAssets = photoAssetsRef.current;
    const nextPhotos = stored.map((photo) =>
      previousAssets.get(photo.id) ?? {
        id: photo.id,
        name: photo.name,
        width: photo.width,
        height: photo.height,
        url: URL.createObjectURL(photo.editBlob ?? photo.blob),
        originalUrl: URL.createObjectURL(photo.blob),
        thumbnailUrl: URL.createObjectURL(photo.thumbnail),
      },
    );
    if (refreshId !== photoRefreshIdRef.current) {
      nextPhotos
        .filter((photo) => !previousAssets.has(photo.id))
        .forEach((photo) => {
          URL.revokeObjectURL(photo.url);
          URL.revokeObjectURL(photo.originalUrl);
          URL.revokeObjectURL(photo.thumbnailUrl);
        });
      return;
    }

    const nextIds = new Set(nextPhotos.map((photo) => photo.id));
    previousAssets.forEach((photo) => {
      if (!nextIds.has(photo.id)) {
        URL.revokeObjectURL(photo.url);
        URL.revokeObjectURL(photo.originalUrl);
        URL.revokeObjectURL(photo.thumbnailUrl);
      }
    });
    photoAssetsRef.current = new Map(nextPhotos.map((photo) => [photo.id, photo]));
    photoUrlsRef.current = nextPhotos.flatMap((photo) => [
      photo.url,
      photo.originalUrl,
      photo.thumbnailUrl,
    ]);
    setPhotos(nextPhotos);
  }, []);

  useEffect(() => {
    let active = true;
    void refreshPhotos().catch((error: unknown) => {
      if (active) {
        setLibraryMessage(
          error instanceof Error ? `Photo library error: ${error.message}` : 'Could not load photos.',
        );
      }
    });
    return () => {
      active = false;
      photoRefreshIdRef.current += 1;
      photoUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      photoUrlsRef.current = [];
      photoAssetsRef.current.clear();
    };
  }, [refreshPhotos]);

  useEffect(() => {
    if (!activeProjectId) return;
    void refreshPhotos().catch((error: unknown) => {
      setLibraryMessage(
        error instanceof Error ? `Photo library error: ${error.message}` : 'Could not load photos.',
      );
    });
  }, [activeProjectId, refreshPhotos]);

  useEffect(() => {
    let active = true;
    const initializeProjects = async () => {
      try {
        const projects = await listProjects();
        if (!active) return;
        const savedId = localStorage.getItem(ACTIVE_PROJECT_KEY);
        const existing = projects.find((project) => project.id === savedId);
        const project = existing ?? {
          id: crypto.randomUUID(),
          name: 'My carousel',
          updatedAt: Date.now(),
          document: getCurrentEditorDocument(),
        };
        if (!existing) await saveProject(project);
        if (!active) return;
        await migrateLegacyPhotos(
          [...projects, ...(existing ? [] : [project])].map((record) => ({
            projectId: record.id,
            photoIds: referencedPhotoIds(record.document),
          })),
          project.id,
        );
        if (!active) return;
        activeProjectRef.current = project;
        setActiveProjectId(project.id);
        setActiveProjectName(project.name);
        localStorage.setItem(ACTIVE_PROJECT_KEY, project.id);
        loadDocument(project.document);
        setProjectRecords(existing ? projects : [project, ...projects]);
      } catch (error) {
        if (active) {
          setProjectMessage(error instanceof Error ? error.message : 'Could not restore project storage.');
          setSaveState('error');
        }
      }
    };
    void initializeProjects();
    return () => {
      active = false;
    };
  }, [loadDocument]);

  useEffect(() => {
    let lastSavedDocument = JSON.stringify(getCurrentEditorDocument());
    const saveBeforePageExit = () => {
      const activeProject = activeProjectRef.current;
      if (!activeProject) return;
      void saveProject({
        ...activeProject,
        document: getCurrentEditorDocument(),
        updatedAt: Date.now(),
      }).catch((error: unknown) => {
        console.error('Slide Studio could not save the project before closing.', error);
      });
    };
    const unsubscribe = useEditorStore.subscribe(() => {
      const document = getCurrentEditorDocument();
      const serialized = JSON.stringify(document);
      if (serialized === lastSavedDocument || !activeProjectRef.current) return;
      lastSavedDocument = serialized;
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      setSaveState('saving');
      const project = { ...activeProjectRef.current, document, updatedAt: Date.now() };
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void saveProject(project).then(() => {
          if (activeProjectRef.current?.id !== project.id) return;
          activeProjectRef.current = project;
          setSaveState('saved');
          setProjectRecords((records) => [
            project,
            ...records.filter((record) => record.id !== project.id),
          ]);
        }).catch((error: unknown) => {
          if (activeProjectRef.current?.id === project.id) {
            setSaveState('error');
            setProjectMessage(error instanceof Error ? error.message : 'Autosave failed.');
          }
        });
      }, 500);
    });
    window.addEventListener('pagehide', saveBeforePageExit);
    return () => {
      unsubscribe();
      window.removeEventListener('pagehide', saveBeforePageExit);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const flushActiveProject = useCallback(async () => {
    const activeProject = activeProjectRef.current;
    if (!activeProject) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const updated = { ...activeProject, document: getCurrentEditorDocument(), updatedAt: Date.now() };
    await saveProject(updated);
    activeProjectRef.current = updated;
  }, []);

  const refreshProjects = useCallback(async () => {
    setProjectRecords(await listProjects());
  }, []);

  const openProjectById = useCallback(async (id: string) => {
    setProjectBusy(true);
    setProjectMessage('');
    try {
      await flushActiveProject();
      const project = await getProject(id);
      if (!project) throw new Error('That project no longer exists.');
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      activeProjectRef.current = project;
      setActiveProjectId(project.id);
      setActiveProjectName(project.name);
      localStorage.setItem(ACTIVE_PROJECT_KEY, project.id);
      loadDocument(project.document);
      setProjectManagerOpen(false);
      setSaveState('saved');
      setProjectRecords(await listProjects());
    } catch (error) {
      setProjectMessage(error instanceof Error ? error.message : 'Could not open that project.');
    } finally {
      setProjectBusy(false);
    }
  }, [flushActiveProject, loadDocument]);

  const createProject = useCallback(async () => {
    setProjectBusy(true);
    setProjectMessage('');
    try {
      await flushActiveProject();
      const project: ProjectRecord = {
        id: crypto.randomUUID(),
        name: 'Untitled carousel',
        updatedAt: Date.now(),
        document: createBlankEditorDocument(),
      };
      await saveProject(project);
      activeProjectRef.current = project;
      setActiveProjectId(project.id);
      setActiveProjectName(project.name);
      localStorage.setItem(ACTIVE_PROJECT_KEY, project.id);
      loadDocument(project.document);
      setProjectRecords(await listProjects());
      setProjectManagerOpen(false);
      setSaveState('saved');
    } catch (error) {
      setProjectMessage(error instanceof Error ? error.message : 'Could not create a project.');
    } finally {
      setProjectBusy(false);
    }
  }, [flushActiveProject, loadDocument]);

  const renameProject = useCallback(async (project: ProjectRecord) => {
    const name = window.prompt('Project name', project.name)?.trim();
    if (!name || name === project.name) return;
    setProjectBusy(true);
    try {
      if (activeProjectRef.current?.id === project.id) await flushActiveProject();
      const current = activeProjectRef.current?.id === project.id ? activeProjectRef.current : project;
      const renamed = { ...current, name, updatedAt: Date.now() };
      await saveProject(renamed);
      if (activeProjectRef.current?.id === project.id) {
        activeProjectRef.current = renamed;
        setActiveProjectName(name);
      }
      await refreshProjects();
    } catch (error) {
      setProjectMessage(error instanceof Error ? error.message : 'Could not rename the project.');
    } finally {
      setProjectBusy(false);
    }
  }, [flushActiveProject, refreshProjects]);

  const duplicateProject = useCallback(async (project: ProjectRecord) => {
    setProjectBusy(true);
    try {
      if (activeProjectRef.current?.id === project.id) await flushActiveProject();
      const latest = activeProjectRef.current?.id === project.id ? activeProjectRef.current : project;
      const duplicate: ProjectRecord = {
        ...latest,
        id: crypto.randomUUID(),
        name: `${latest.name} copy`,
        updatedAt: Date.now(),
        document: JSON.parse(JSON.stringify(latest.document)) as EditorDocument,
      };
      await saveProject(duplicate);
      await addPhotosToProject(
        [...(await listPhotos(latest.id)).map((photo) => photo.id), ...referencedPhotoIds(duplicate.document)],
        duplicate.id,
      );
      await refreshProjects();
    } catch (error) {
      setProjectMessage(error instanceof Error ? error.message : 'Could not duplicate the project.');
    } finally {
      setProjectBusy(false);
    }
  }, [flushActiveProject, refreshProjects]);

  const removeProject = useCallback(async (project: ProjectRecord) => {
    if (!window.confirm(`Delete “${project.name}”? This cannot be undone.`)) return;
    setProjectBusy(true);
    try {
      if (activeProjectRef.current?.id === project.id) await flushActiveProject();
      await deleteProjectRecord(project.id);
      await releaseProjectPhotos(project.id);
      if (activeProjectRef.current?.id === project.id) {
        const remaining = await listProjects();
        if (remaining[0]) {
          activeProjectRef.current = remaining[0];
          setActiveProjectId(remaining[0].id);
          setActiveProjectName(remaining[0].name);
          localStorage.setItem(ACTIVE_PROJECT_KEY, remaining[0].id);
          loadDocument(remaining[0].document);
        } else {
          const replacement: ProjectRecord = {
            id: crypto.randomUUID(),
            name: 'My carousel',
            updatedAt: Date.now(),
            document: createBlankEditorDocument(),
          };
          await saveProject(replacement);
          activeProjectRef.current = replacement;
          setActiveProjectId(replacement.id);
          setActiveProjectName(replacement.name);
          localStorage.setItem(ACTIVE_PROJECT_KEY, replacement.id);
          loadDocument(replacement.document);
        }
      }
      await refreshProjects();
    } catch (error) {
      setProjectMessage(error instanceof Error ? error.message : 'Could not delete the project.');
    } finally {
      setProjectBusy(false);
    }
  }, [flushActiveProject, loadDocument, refreshProjects]);

  const exportProjectJson = useCallback(async () => {
    setProjectBusy(true);
    setProjectMessage('');
    try {
      await flushActiveProject();
      const document = getCurrentEditorDocument();
      const ids = referencedPhotoIds(document);
      const storedPhotos = await listPhotos();
      const assets = await Promise.all(
        storedPhotos.filter((photo) => ids.has(photo.id)).map(async (photo) => ({
          id: photo.id,
          name: photo.name,
          dataUrl: await readBlobAsDataUrl(photo.blob),
        })),
      );
      if (assets.length !== ids.size) throw new Error('Some project images are missing from the photo library.');
      const payload = { version: 1, name: activeProjectName, document, assets };
      saveDownload(
        `${activeProjectName.replace(/[<>:"/\\|?*]+/g, '-').trim() || 'carousel'}.json`,
        new Blob([JSON.stringify(payload)], { type: 'application/json' }),
      );
      setProjectMessage('Project exported with embedded images.');
    } catch (error) {
      setProjectMessage(error instanceof Error ? error.message : 'Could not export the project.');
    } finally {
      setProjectBusy(false);
    }
  }, [activeProjectName, flushActiveProject]);

  const importProjectJson = useCallback(async (file: File) => {
    setProjectBusy(true);
    setProjectMessage('');
    try {
      const payload = JSON.parse(await file.text()) as {
        version?: unknown;
        name?: unknown;
        document?: unknown;
        assets?: unknown;
      };
      const documentValue = payload.document;
      if (
        payload.version !== 1 ||
        typeof payload.name !== 'string' ||
        !isEditorDocument(documentValue) ||
        !Array.isArray(payload.assets)
      ) throw new Error('This is not a supported Slide Studio project file.');
      const importedDocument = JSON.parse(JSON.stringify(documentValue)) as EditorDocument;
      const importedProjectId = crypto.randomUUID();
      const remappedIds = new Map<string, string>();
      for (const asset of payload.assets) {
        if (
          !asset ||
          typeof asset !== 'object' ||
          typeof (asset as { id?: unknown }).id !== 'string' ||
          typeof (asset as { name?: unknown }).name !== 'string' ||
          typeof (asset as { dataUrl?: unknown }).dataUrl !== 'string'
        ) throw new Error('The project contains an invalid image asset.');
        const imageAsset = asset as { id: string; name: string; dataUrl: string };
        const blob = imageBlobFromDataUrl(imageAsset.dataUrl);
        const stored = await savePhoto(new File([blob], imageAsset.name, { type: blob.type }), importedProjectId);
        remappedIds.set(imageAsset.id, stored.id);
      }
      const remapPhotoId = (id: string | null): string | null => {
        if (!id) return null;
        const remapped = remappedIds.get(id);
        if (!remapped) throw new Error(`The embedded image “${id}” is missing.`);
        return remapped;
      };
      const remapRequiredPhotoId = (id: string): string => {
        const remapped = remapPhotoId(id);
        if (!remapped) throw new Error(`The embedded image “${id}” is missing.`);
        return remapped;
      };
      importedDocument.backgroundImages = importedDocument.backgroundImages.map((id) =>
        remapPhotoId(id),
      );
      importedDocument.layouts = Object.fromEntries(
        Object.entries(importedDocument.layouts).map(([index, layout]) => [
          index,
          {
            ...layout,
            cells: layout.cells.map((cell) => ({
              ...cell,
              imageId: remapPhotoId(cell.imageId),
            })),
          },
        ]),
      );
      importedDocument.freeImages = importedDocument.freeImages.map((image) => ({
        ...image,
        imageId: remapRequiredPhotoId(image.imageId),
      }));
      const project: ProjectRecord = {
        id: importedProjectId,
        name: payload.name,
        updatedAt: Date.now(),
        document: importedDocument,
      };
      await flushActiveProject();
      await saveProject(project);
      activeProjectRef.current = project;
      setActiveProjectId(project.id);
      setActiveProjectName(project.name);
      localStorage.setItem(ACTIVE_PROJECT_KEY, project.id);
      loadDocument(project.document);
      setProjectRecords(await listProjects());
      setProjectManagerOpen(false);
    } catch (error) {
      setProjectMessage(error instanceof Error ? error.message : 'Could not import the project.');
    } finally {
      setProjectBusy(false);
    }
  }, [flushActiveProject, loadDocument]);

  const clearPhotoTray = useCallback(async () => {
    const projectId = activeProjectRef.current?.id;
    if (!projectId || photos.length === 0) return;
    // Photos that slides still use stay, otherwise those slides would lose their images.
    const inUse = referencedPhotoIds(getCurrentEditorDocument());
    const removable = photos.filter((photo) => !inUse.has(photo.id));
    const keptCount = photos.length - removable.length;
    if (removable.length === 0) {
      setLibraryMessage('Every photo in the tray is used on your slides, so nothing was cleared.');
      return;
    }
    const keptNote = keptCount > 0
      ? ` ${keptCount} ${keptCount === 1 ? 'photo is' : 'photos are'} used on your slides and will stay.`
      : '';
    if (!window.confirm(`Remove ${removable.length} unused ${removable.length === 1 ? 'photo' : 'photos'} from this project's tray?${keptNote}`)) return;
    try {
      await removePhotosFromProject(removable.map((photo) => photo.id), projectId);
      await refreshPhotos();
      setLibraryMessage(`Cleared ${removable.length} ${removable.length === 1 ? 'photo' : 'photos'} from the tray.`);
    } catch (error) {
      setLibraryMessage(error instanceof Error ? `Photo library error: ${error.message}` : 'Could not clear the photo tray.');
    }
  }, [photos, refreshPhotos]);

  const importFiles = useCallback(async (
    files: File[],
    target: CellSelection | null,
    point?: { x: number; y: number },
    frameSlotTarget?: { frameId: string; slotId: string } | null,
  ) => {
    if (files.length === 0) return;
    const saved: StoredPhoto[] = [];
    const errors: string[] = [];

    for (const file of files) {
      try {
        saved.push(await savePhoto(file, activeProjectRef.current?.id));
      } catch (error) {
        errors.push(error instanceof Error ? `${file.name}: ${error.message}` : `${file.name}: import failed.`);
      }
    }

    if (saved.length > 0) {
      try {
        await refreshPhotos();
        if (frameSlotTarget) {
          setCreativeFrameSlot(frameSlotTarget.frameId, frameSlotTarget.slotId, saved[0].id);
          setSelectedFrameId(frameSlotTarget.frameId);
        } else if (target) {
          setCellImage(target.slideIndex, target.cellId, saved[0].id);
          selectSlide(target.activeSlide ?? target.slideIndex);
          setSelectedCell(target);
        } else if (point && freeImageMode) {
          placeFreePhoto(saved[0].id, saved[0].width, saved[0].height, point);
        }
        setLibraryMessage(`${saved.length} ${saved.length === 1 ? 'image' : 'images'} added to the photo tray.`);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : 'Could not refresh the photo tray.');
      }
    }

    if (errors.length > 0) {
      setLibraryMessage(`Some images could not be added: ${errors.join(' · ')}`);
    }
  }, [freeImageMode, placeFreePhoto, refreshPhotos, selectSlide, setCellImage, setCreativeFrameSlot, setSelectedCell, setSelectedFrameId]);

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.items ?? [])
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null && isSupportedImageFile(file));
      if (files.length === 0) return;
      event.preventDefault();
      void importFiles(files, useEditorStore.getState().selectedCell);
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [importFiles]);

  useEffect(() => {
    const targetLayout = cropTarget ? layouts[cropTarget.slideIndex] : undefined;
    const targetEnd = cropTarget
      ? cropTarget.slideIndex + (targetLayout?.span ?? 1)
      : 0;
    if (cropTarget && (activeSlide < cropTarget.slideIndex || activeSlide >= targetEnd)) {
      setCropTarget(null);
    }
  }, [activeSlide, cropTarget, layouts]);

  useEffect(() => {
    if (templateScope <= slideCount && templateStart + templateScope > slideCount) {
      setTemplateStart(slideCount - templateScope);
    }
  }, [slideCount, templateScope, templateStart]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (previewOpen) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) return;

      const state = useEditorStore.getState();
      const command = event.ctrlKey || event.metaKey;
      const selectedTextItem = state.texts.find((text) => text.id === state.selectedTextId);
      const selectedImage = state.freeImages.find((image) => image.id === state.selectedFreeImageId);
      const selectedFrameItem = state.creativeFrames.find((frame) => frame.id === state.selectedFrameId);
      const selectedGradientItem = state.gradients.find((gradient) => gradient.id === state.selectedGradientId);
      if (event.key === '?' || (event.shiftKey && event.key === '/')) {
        event.preventDefault();
        setShortcutsOpen(true);
      } else if (command && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (command && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
      } else if (command && event.key.toLowerCase() === 'c') {
        if (selectedTextItem) clipboardRef.current = { type: 'text', value: { ...selectedTextItem } };
        else if (selectedImage) clipboardRef.current = { type: 'image', value: { ...selectedImage } };
        else if (selectedFrameItem) clipboardRef.current = { type: 'frame', value: { ...selectedFrameItem } };
        else if (selectedGradientItem) clipboardRef.current = { type: 'gradient', value: { ...selectedGradientItem } };
        else if (state.selectedCell) {
          const cell = state.layouts[state.selectedCell.slideIndex]?.cells.find(
            (item) => item.id === state.selectedCell?.cellId,
          );
          clipboardRef.current = { type: 'cell', imageId: cell?.imageId ?? null };
        } else return;
        event.preventDefault();
      } else if (command && event.key.toLowerCase() === 'v') {
        const clipboard = clipboardRef.current;
        if (!clipboard) return;
        event.preventDefault();
        if (clipboard.type === 'text' && state.texts.some((text) => text.id === clipboard.value.id)) {
          duplicateText(clipboard.value.id);
        } else if (clipboard.type === 'image' && state.freeImages.some((image) => image.id === clipboard.value.id)) {
          duplicateFreeImage(clipboard.value.id);
        } else if (clipboard.type === 'frame' && state.creativeFrames.some((frame) => frame.id === clipboard.value.id)) {
          duplicateCreativeFrame(clipboard.value.id);
        } else if (clipboard.type === 'gradient' && state.gradients.some((gradient) => gradient.id === clipboard.value.id)) {
          duplicateGradient(clipboard.value.id);
        } else if (clipboard.type === 'cell' && state.selectedCell) {
          setCellImage(state.selectedCell.slideIndex, state.selectedCell.cellId, clipboard.imageId);
        }
      } else if (command && event.key.toLowerCase() === 'd') {
        if (selectedTextItem) duplicateText(selectedTextItem.id);
        else if (selectedImage) duplicateFreeImage(selectedImage.id);
        else if (selectedFrameItem) duplicateCreativeFrame(selectedFrameItem.id);
        else if (selectedGradientItem) duplicateGradient(selectedGradientItem.id);
        else return;
        event.preventDefault();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selectedTextItem) deleteText(selectedTextItem.id);
        else if (selectedImage) deleteFreeImage(selectedImage.id);
        else if (selectedFrameItem) deleteCreativeFrame(selectedFrameItem.id);
        else if (selectedGradientItem) deleteGradient(selectedGradientItem.id);
        else if (state.selectedCell) setCellImage(state.selectedCell.slideIndex, state.selectedCell.cellId, null);
        else return;
        event.preventDefault();
      } else if (!command && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        const distance = event.shiftKey ? 10 : 1;
        const x = event.key === 'ArrowLeft' ? -distance : event.key === 'ArrowRight' ? distance : 0;
        const y = event.key === 'ArrowUp' ? -distance : event.key === 'ArrowDown' ? distance : 0;
        if (selectedTextItem) updateText(selectedTextItem.id, { x: selectedTextItem.x + x, y: selectedTextItem.y + y });
        else if (selectedImage) updateFreeImage(selectedImage.id, { x: selectedImage.x + x, y: selectedImage.y + y });
        else if (selectedFrameItem) updateCreativeFrame(selectedFrameItem.id, { x: selectedFrameItem.x + x, y: selectedFrameItem.y + y });
        else return;
        event.preventDefault();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    deleteCreativeFrame,
    deleteFreeImage,
    deleteGradient,
    deleteText,
    previewOpen,
    duplicateCreativeFrame,
    duplicateFreeImage,
    duplicateGradient,
    duplicateText,
    redo,
    setCellImage,
    undo,
    updateCreativeFrame,
    updateFreeImage,
    updateText,
  ]);

  useEffect(() => {
    const finishPointerBatch = () => {
      while (historyPointerCountRef.current > 0) {
        historyPointerCountRef.current -= 1;
        endHistoryBatch();
      }
    };
    window.addEventListener('pointerup', finishPointerBatch);
    window.addEventListener('pointercancel', finishPointerBatch);
    return () => {
      window.removeEventListener('pointerup', finishPointerBatch);
      window.removeEventListener('pointercancel', finishPointerBatch);
      finishPointerBatch();
    };
  }, [endHistoryBatch]);

  const openPhotoPicker = (target: CellSelection | null = null) => {
    pendingCellRef.current = target;
    pendingFrameSlotRef.current = null;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const openFrameSlotPhotoPicker = (frameId: string, slotId: string, useSelectedTrayPhoto = false) => {
    setSelectedFrameId(frameId);
    setTool('frames');
    if (useSelectedTrayPhoto && selectedPhotoId) {
      setCreativeFrameSlot(frameId, slotId, selectedPhotoId);
      return;
    }
    pendingCellRef.current = null;
    pendingFrameSlotRef.current = { frameId, slotId };
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleBrowseCell = (target: CellSelection) => {
    if (freeImageMode) return;
    selectSlide(target.activeSlide ?? target.slideIndex);
    setSelectedCell(target);
    if (selectedPhotoId) {
      setCellImage(target.slideIndex, target.cellId, selectedPhotoId);
      return;
    }
    openPhotoPicker(target);
  };

  const handleTrayPhoto = (photo: PhotoAsset) => {
    setSelectedPhotoId(photo.id);
  };

  const handleDropPhoto = (
    photoId: string,
    target: CellSelection | null,
    point?: { x: number; y: number },
  ) => {
    setSelectedPhotoId(photoId);
    const photo = photos.find((candidate) => candidate.id === photoId);
    if (target && !freeImageMode) {
      setCellImage(target.slideIndex, target.cellId, photoId);
      selectSlide(target.activeSlide ?? target.slideIndex);
      setSelectedCell(target);
      setSelectedFreeImageId(null);
    } else if (photo && point && freeImageMode) {
      placeFreePhoto(photo.id, photo.width, photo.height, point);
    }
  };

  const handleTemplateScope = (span: TemplateSpan) => {
    const existing = Object.entries(layouts).find(([startString, candidate]) => {
      const start = Number(startString);
      return (candidate.span ?? 1) === span && activeSlide >= start && activeSlide < start + span;
    });
    const start = existing ? Number(existing[0]) : activeSlide;
    const maxStart = span <= slideCount ? slideCount - span : MAX_SLIDES - span;
    const nextStart = Math.min(start, maxStart);
    setTemplateScope(span);
    setTemplateStart(nextStart);
    selectSlide(nextStart);
  };
  const activeTemplateId = templateLayout && (templateLayout.span ?? 1) === templateScope
    ? templateLayout.templateId
    : undefined;
  const templateRangeStart = templateStart;
  const templateCanApply =
    templateScope <= slideCount && templateRangeStart + templateScope <= slideCount;

  const openCrop = (target: CellSelection | null) => {
    setSwapMode(false);
    setCropTarget(target);
    if (target) {
      selectSlide(target.activeSlide ?? target.slideIndex);
      setSelectedCell(target);
    }
  };

  const changeScale = useCallback((nextScale: number) => setScale(nextScale), []);

  const runExport = async () => {
    const stage = stageRef.current;
    if (!stage || exporting) return;

    setExporting(true);
    setExportMessage('');
    setExportProgress({ complete: 0, total: exportScope === 'all' ? slideCount : 1 });
    try {
      const slideIndices = exportScope === 'all'
        ? Array.from({ length: slideCount }, (_, index) => index)
        : [activeSlide];
      const { exportSlides } = await import('./utils/exportSlides');
      await exportSlides({
        stage,
        slideIndices,
        slideWidth,
        slideHeight,
        stageScale: scale,
        outputScale: exportOutputScale,
        format: exportFormat,
        quality: exportQuality,
        asZip: exportAsZip,
        onProgress: (complete, total) => setExportProgress({ complete, total }),
        onBeforeSlide: async (slideIndex) => {
          const slideStart = slideIndex * slideWidth;
          const slideEnd = slideStart + slideWidth;
          const ids = new Set<string>();
          const backgroundImageId = backgroundImages[slideIndex];
          if (backgroundImageId) ids.add(backgroundImageId);
          for (const [layoutStartText, slideLayout] of Object.entries(layouts)) {
            const layoutStart = Number(layoutStartText);
            const layoutWidth = slideWidth * (slideLayout.span ?? 1);
            for (const cell of slideLayout.cells) {
              if (!cell.imageId) continue;
              const bounds = getCellBounds(cell, layoutWidth, slideHeight, slideLayout, slideWidth);
              const cellStart = layoutStart * slideWidth + bounds.x;
              const cellEnd = cellStart + bounds.width;
              if (cellStart < slideEnd && cellEnd > slideStart) ids.add(cell.imageId);
            }
          }
          for (const image of freeImages) {
            if (image.x < slideEnd && image.x + image.width > slideStart) ids.add(image.imageId);
          }

          const releaseCurrent = await preloadImageSources(
            photos.filter((photo) => ids.has(photo.id)).map((photo) => photo.originalUrl),
          );
          const releasePrevious = originalPreloadReleaseRef.current;
          setOriginalPhotoSlide(slideIndex);
          await waitForPaint();
          releasePrevious?.();
          originalPreloadReleaseRef.current = releaseCurrent;
        },
      });
      setExportMessage(
        `${slideIndices.length} ${slideIndices.length === 1 ? 'slide' : 'slides'} exported${exportAsZip ? ' as a ZIP' : ''}.`,
      );
    } catch (error) {
      setExportMessage(
        error instanceof Error ? `Export failed: ${error.message}` : 'Export failed.',
      );
    } finally {
      setOriginalPhotoSlide(null);
      await waitForPaint();
      originalPreloadReleaseRef.current?.();
      originalPreloadReleaseRef.current = null;
      setExportProgress(null);
      setExporting(false);
    }
  };

  useEffect(() => {
    if (!previewOpen) return undefined;
    const handlePreviewKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPreviewOpen(false);
        setPreviewImages([]);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setPreviewSlide((current) => Math.min(slideCount - 1, current + 1));
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setPreviewSlide((current) => Math.max(0, current - 1));
      }
    };
    document.addEventListener('keydown', handlePreviewKeys);
    return () => document.removeEventListener('keydown', handlePreviewKeys);
  }, [previewOpen, slideCount]);

  const triggerPreviewLikeBurst = () => {
    setPreviewLiked(true);
    setPreviewHeartBurst(true);
    window.setTimeout(() => setPreviewHeartBurst(false), 650);
  };

  const openInstagramPreview = async () => {
    const stage = stageRef.current;
    if (!stage) return;
    setPreviewOpen(true);
    setPreviewLoading(true);
    setPreviewSlide(activeSlide);
    setPreviewDragOffset(0);
    setPreviewDragging(false);
    setPreviewLiked(false);
    setPreviewSaved(false);
    try {
      const { captureSlidePreviews } = await import('./utils/exportSlides');
      const previews = await captureSlidePreviews({
        stage,
        slideCount,
        slideWidth,
        slideHeight,
        stageScale: scale,
      });
      setPreviewImages(previews);
    } catch (error) {
      setExportMessage(error instanceof Error ? `Preview failed: ${error.message}` : 'Preview failed.');
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  return (
    <main
      className="slide-studio-root app-shell"
      onScroll={resetViewportScroll}
      onPointerDownCapture={(event) => {
        const target = event.target;
        if (
          target instanceof HTMLInputElement && target.type === 'range' ||
          target instanceof HTMLElement && target.closest('.stage-surface')
        ) {
          historyPointerCountRef.current += 1;
          beginHistoryBatch();
        }
      }}
    >
      <header className="topbar">
        <div className="topbar-left">
          <Link
            to="/"
            className="studio-back-link"
            title="Back to max_with_a_camera portfolio"
            aria-label="Back to max_with_a_camera portfolio"
          >
            <ArrowLeft size={14} strokeWidth={1.75} />
            <span className="studio-site-wordmark">max_with_a_camera</span>
          </Link>
          <span className="topbar-divider" aria-hidden="true" />
          <span className="brand-name">Slide Studio</span>
        </div>

        <button
          type="button"
          className="project-pill"
          onClick={openProjects}
          title={saveState === 'error' ? projectMessage || 'Save failed' : 'Open projects'}
          aria-label={`Projects. Current project: ${activeProjectName}`}
        >
          <FolderOpen size={15} />
          <span className="project-pill-name">{activeProjectName}</span>
          <span className={`project-pill-status save-status-${saveState}`}>
            <span className="save-dot" />
            <span className="save-text">
              {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : 'Saved'}
            </span>
          </span>
        </button>

        <div className="topbar-right">
          <button
            type="button"
            className="icon-btn"
            onClick={undo}
            disabled={!history.canUndo}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
          ><Undo2 size={17} /></button>
          <button
            type="button"
            className="icon-btn"
            onClick={redo}
            disabled={!history.canRedo}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
          ><Redo2 size={17} /></button>
          <button
            type="button"
            className="icon-btn hide-on-phone"
            onClick={() => setShortcutsOpen(true)}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
          ><HelpCircle size={17} /></button>
          <button
            type="button"
            className="theme-toggle-pill hide-on-phone"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Light Editorial mode' : 'Switch to Dark Studio mode'}
            title={theme === 'dark' ? 'Switch to Light Editorial' : 'Switch to Dark Studio'}
          >
            {theme === 'dark' ? (
              <>
                <Sun size={14} strokeWidth={1.75} />
                <span className="theme-toggle-label">Light Editorial</span>
              </>
            ) : (
              <>
                <Moon size={14} strokeWidth={1.75} />
                <span className="theme-toggle-label">Dark Studio</span>
              </>
            )}
          </button>
          <div className="menu-wrap show-on-phone" ref={mobileMoreRef}>
            <button
              type="button"
              className={`icon-btn${mobileMoreOpen ? ' is-active' : ''}`}
              aria-label="More studio options"
              aria-expanded={mobileMoreOpen}
              aria-haspopup="menu"
              title="More options"
              onClick={() => setMobileMoreOpen((open) => !open)}
            >
              <MoreHorizontal size={18} />
            </button>
            {mobileMoreOpen && (
              <div className="popover mobile-more-popover" role="menu" aria-label="Studio options">
                <div className="mobile-more-section">
                  <span className="mobile-more-label">Mode</span>
                  <div className="segmented mobile-more-segmented" role="group" aria-label="Studio workspace mode">
                    <button
                      type="button"
                      className={isPersonalMode ? 'is-active' : ''}
                      aria-pressed={isPersonalMode}
                      onClick={() => updateStudioMode('personal')}
                    >Personal</button>
                    <button
                      type="button"
                      className={!isPersonalMode ? 'is-active' : ''}
                      aria-pressed={!isPersonalMode}
                      onClick={() => updateStudioMode('professional')}
                    >Professional</button>
                  </div>
                </div>
                <div className="mobile-more-divider" />
                <button
                  type="button"
                  className="mobile-more-row"
                  onClick={() => {
                    toggleTheme();
                    setMobileMoreOpen(false);
                  }}
                >
                  {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
                  <span>{theme === 'dark' ? 'Switch to Light Editorial' : 'Switch to Dark Studio'}</span>
                </button>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={safeZonesVisible}
                    onChange={(event) => setSafeZonesVisible(event.target.checked)}
                  />
                  <span>Profile safe zones</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={snapEnabled}
                    onChange={(event) => {
                      const enabled = event.target.checked;
                      setSnapEnabled(enabled);
                      localStorage.setItem('slide-studio-snap-enabled', String(enabled));
                    }}
                  />
                  <span>Snap to guides</span>
                </label>
                <div className="popover-actions" role="group" aria-label="Slide order and guides">
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={layoutStart <= 0}
                    onClick={() => handleMoveSlideGroup('left')}
                  >
                    <ChevronLeft size={14} /> Move slide left
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={layoutStart + layoutSpan >= slideCount}
                    onClick={() => handleMoveSlideGroup('right')}
                  >
                    <ChevronRight size={14} /> Move slide right
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={() => addCanvasGuide('vertical', (activeSlide + 0.5) * slideWidth)}
                  >
                    <Ruler size={14} /> Vertical guide
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={() => addCanvasGuide('horizontal', slideHeight / 2)}
                  >
                    <Ruler size={14} /> Horizontal guide
                  </button>
                  {canvasGuides.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-quiet"
                      onClick={clearCanvasGuides}
                    >
                      Clear guides
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setExportScope('all');
              setExportAsZip(true);
              setExportDialogOpen(true);
            }}
            disabled={exporting}
          >
            <ArrowDownToLine size={15} strokeWidth={2} />
            <span>{exporting ? 'Exporting…' : 'Export'}</span>
          </button>
        </div>
      </header>

      <div className="editor" onScroll={resetViewportScroll}>
        <nav className="tool-rail" aria-label="Editor tools">
          {visibleTools.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              className={`tool-tab${tool === id ? ' is-active' : ''}`}
              aria-pressed={tool === id}
              onClick={() => {
                setTool((current) => current === id ? null : id);
                resetViewportScroll();
              }}
            >
              <Icon size={20} strokeWidth={1.75} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        {tool && (
          <aside className="tool-panel" aria-label={`${TOOLS.find((item) => item.id === tool)?.label} tools`}>
            <div className="panel-head">
              <h2>{TOOLS.find((item) => item.id === tool)?.label}</h2>
              <button type="button" className="icon-btn" aria-label="Collapse panel" title="Collapse panel" onClick={() => setTool(null)}>
                <X size={16} />
              </button>
            </div>

            <div className="panel-body">
              {onboardingVisible && (
                <div className="onboarding-chip" role="status">
                  <span>Pick a grid, add photos, then drag to arrange. Your project saves on this device.</span>
                  <button
                    type="button"
                    className="icon-btn icon-btn-sm"
                    aria-label="Dismiss getting started hint"
                    onClick={() => {
                      localStorage.setItem('slide-studio-onboarding-dismissed', 'true');
                      setOnboardingVisible(false);
                    }}
                  ><X size={14} /></button>
                </div>
              )}
              {tool === 'canvas' && (
                <>
                  <div className="field-row">
                    <label className="field">
                      <span className="field-label">Format</span>
                      <select
                        id="format-select"
                        value={format}
                        onChange={(event) => setFormat(event.target.value as CanvasFormat)}
                        className="select-control"
                      >
                        {Object.entries(CANVAS_FORMATS).map(([key, value]) => (
                          <option key={key} value={key}>{value.label}</option>
                        ))}
                      </select>
                    </label>
                    <div className="field">
                      <span className="field-label">Slides</span>
                      <div className="stepper" role="group" aria-label="Number of slides">
                        <button
                          type="button"
                          aria-label="Remove a slide"
                          onClick={() => setSlideCount(slideCount - 1)}
                          disabled={slideCount <= 2}
                        >
                          <Minus size={14} />
                        </button>
                        <span>{slideCount}</span>
                        <button
                          type="button"
                          aria-label="Add a slide"
                          onClick={() => setSlideCount(slideCount + 1)}
                          disabled={slideCount >= MAX_SLIDES}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>
                  </div>

                  <section className="group" aria-label="Background">
                    <div className="group-head">
                      <h3>Background</h3>
                      <label className="switch">
                        <input
                          type="checkbox"
                          checked={applyToAll}
                          onFocus={resetViewportScroll}
                          onChange={(event) => {
                            setApplyToAll(event.target.checked);
                            resetViewportScroll();
                            requestAnimationFrame(resetViewportScroll);
                          }}
                        />
                        <span className="toggle-track"><span /></span>
                        <span>All slides</span>
                      </label>
                    </div>
                    <div className="swatch-list" role="group" aria-label="Background color">
                      {SLIDE_BACKGROUND_SWATCHES.map((swatch) => {
                        const isSelected = backgrounds[activeSlide]?.toLowerCase() === swatch.value.toLowerCase();
                        return (
                          <button
                            type="button"
                            key={swatch.value}
                            className={`swatch${isSelected ? ' is-selected' : ''}`}
                            style={{ backgroundColor: swatch.value }}
                            aria-label={`${swatch.name}${applyToAll ? ', apply to all slides' : ''}`}
                            aria-pressed={isSelected}
                            title={swatch.name}
                            onClick={() => setBackground(swatch.value)}
                          >
                            {isSelected && <Check size={13} color={readableOn(swatch.value)} />}
                          </button>
                        );
                      })}
                      <label className="custom-color" title="Choose a custom color">
                        <input
                          type="color"
                          aria-label="Choose a custom background color"
                          value={backgrounds[activeSlide]}
                          onChange={(event) => setBackground(event.target.value)}
                        />
                        <span>+</span>
                      </label>
                    </div>
                    <div className="background-extra-controls">
                      <select
                        aria-label="Slide background image"
                        className="select-control"
                        value={backgroundImages[activeSlide] ?? ''}
                        onChange={(event) => setBackgroundImage(event.target.value || null)}
                      >
                        <option value="">No background image</option>
                        {photos.map((photo) => <option key={photo.id} value={photo.id}>{photo.name}</option>)}
                      </select>
                      {!isPersonalMode && (
                        <>
                          <button
                            type="button"
                            className={`btn btn-quiet${backgroundGradients[activeSlide] ? ' is-active' : ''}`}
                            onClick={() => setBackgroundGradient(
                              backgroundGradients[activeSlide]
                                ? null
                                : { startColor: '#000000', endColor: '#1a1a1a', direction: 'vertical' },
                            )}
                            aria-pressed={Boolean(backgroundGradients[activeSlide])}
                          >
                            {backgroundGradients[activeSlide] ? 'Remove background gradient' : 'Add background gradient'}
                          </button>
                          {backgroundGradients[activeSlide] && (
                            <div className="gradient-stops">
                              <label className="mini-color" title="Start color">
                                <input
                                  type="color"
                                  aria-label="Background gradient start color"
                                  value={backgroundGradients[activeSlide]?.startColor ?? '#000000'}
                                  onChange={(event) => setBackgroundGradient({
                                    ...backgroundGradients[activeSlide]!,
                                    startColor: event.target.value,
                                  })}
                                />
                              </label>
                              <label className="mini-color" title="End color">
                                <input
                                  type="color"
                                  aria-label="Background gradient end color"
                                  value={backgroundGradients[activeSlide]?.endColor ?? '#1a1a1a'}
                                  onChange={(event) => setBackgroundGradient({
                                    ...backgroundGradients[activeSlide]!,
                                    endColor: event.target.value,
                                  })}
                                />
                              </label>
                              <select
                                className="select-control"
                                aria-label="Background gradient direction"
                                value={backgroundGradients[activeSlide]?.direction ?? 'vertical'}
                                onChange={(event) => setBackgroundGradient({
                                  ...backgroundGradients[activeSlide]!,
                                  direction: event.target.value as 'vertical' | 'horizontal',
                                })}
                              >
                                <option value="vertical">Vertical</option>
                                <option value="horizontal">Horizontal</option>
                              </select>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </section>

                  {!isPersonalMode && (
                    <SlideNumberPanel
                      activeSlide={activeSlide}
                      settings={slideNumberSettings}
                      override={slideNumberOverrides[activeSlide] ?? 'follow'}
                      onUpdate={updateSlideNumberSettings}
                      onOverrideChange={(override) => setSlideNumberOverride(activeSlide, override)}
                    />
                  )}
                </>
              )}

              {tool === 'layout' && (
                <>
                  <section className="group" aria-label="Grid templates">
                    <div className="group-head">
                      <h3>Grid</h3>
                      <span className="muted">
                        {layout
                          ? `Slide ${String(layoutStart + 1).padStart(2, '0')}${layoutSpan > 1 ? `–${String(layoutStart + layoutSpan).padStart(2, '0')}` : ''}, ${layout.cells.length} cells`
                          : 'Pick a template'}
                      </span>
                    </div>
                    {templateScope > 1 && (
                      templateCanApply ? (
                        <label className="field inline-field">
                          <span className="field-label">Starts at slide</span>
                          <select
                            aria-label="Template range start slide"
                            value={templateRangeStart}
                            onChange={(event) => selectSlide(Number(event.target.value))}
                            className="select-control"
                          >
                            {Array.from({ length: slideCount - templateScope + 1 }, (_, index) => (
                              <option key={index} value={index}>
                                {String(index + 1).padStart(2, '0')}–{String(index + templateScope).padStart(2, '0')}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-quiet"
                          onClick={() => setSlideCount(Math.min(MAX_SLIDES, templateStart + templateScope))}
                          disabled={slideCount >= MAX_SLIDES}
                        >
                          Add slides for this range
                        </button>
                      )
                    )}
                    <TemplatePicker
                      activeTemplateId={activeTemplateId}
                      scope={templateScope}
                      canApply={templateCanApply}
                      onScopeChange={handleTemplateScope}
                      onSelect={(templateId) => {
                        applyTemplate(templateRangeStart, templateId);
                        setCropTarget(null);
                      }}
                    />
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={freeImageMode}
                        onFocus={resetViewportScroll}
                        onChange={(event) => {
                          setFreeImageMode(event.target.checked);
                          resetViewportScroll();
                          requestAnimationFrame(resetViewportScroll);
                        }}
                      />
                      <span className="toggle-track"><span /></span>
                      <span>Free image mode</span>
                    </label>
                  </section>

                  {layout && (
                    <>
                      <section className="group" aria-label="Spacing">
                        <div className="group-head"><h3>Spacing</h3></div>
                        <label className="range-control">
                          <span>Gap <b>{layout.gap}px</b></span>
                          <input
                            type="range"
                            min="0"
                            max="48"
                            value={layout.gap}
                            onChange={(event) => setLayoutSettings(layoutStart, { gap: Number(event.target.value) })}
                          />
                        </label>
                        <label className="range-control">
                          <span>Outer margin <b>{layout.margin}px</b></span>
                          <input
                            type="range"
                            min="0"
                            max={Math.floor(Math.min(slideWidth * layoutSpan, slideHeight) / 5)}
                            value={layout.margin}
                            onChange={(event) => setLayoutSettings(layoutStart, { margin: Number(event.target.value) })}
                          />
                        </label>
                        <label className="range-control">
                          <span>Corner radius <b>{layout.radius}px</b></span>
                          <input
                            type="range"
                            min="0"
                            max="80"
                            value={layout.radius}
                            onChange={(event) => setLayoutSettings(layoutStart, { radius: Number(event.target.value) })}
                          />
                        </label>
                        {layoutSpan > 1 && (
                          <label className="check-row">
                            <input
                              type="checkbox"
                              checked={layout.hideBorderGap ?? false}
                              onChange={(event) =>
                                setLayoutSettings(layoutStart, { hideBorderGap: event.target.checked })
                              }
                            />
                            <span>Hide gap at the slide border</span>
                          </label>
                        )}
                      </section>

                      <section className="group" aria-label="Picture style">
                        <div className="group-head"><h3>Picture style</h3></div>
                        <label className="range-control">
                          <span>Border width <b>{layout.borderWidth ?? 0}px</b></span>
                          <input
                            type="range"
                            min="0"
                            max="40"
                            value={layout.borderWidth ?? 0}
                            onChange={(event) => setLayoutSettings(layoutStart, { borderWidth: Number(event.target.value) })}
                          />
                        </label>
                        <div className="field-row">
                          <label className="field">
                            <span className="field-label">Border placement</span>
                            <select
                              className="select-control"
                              value={layout.borderPlacement ?? 'inside'}
                              onChange={(event) =>
                                setLayoutSettings(layoutStart, {
                                  borderPlacement: event.target.value as 'inside' | 'outside',
                                })
                              }
                            >
                              <option value="inside">Inward</option>
                              <option value="outside">Outward</option>
                            </select>
                          </label>
                          <label className="field">
                            <span className="field-label">Border color</span>
                            <input
                              type="color"
                              className="color-input"
                              aria-label="Picture border color"
                              value={layout.borderColor ?? '#ffffff'}
                              onChange={(event) => setLayoutSettings(layoutStart, { borderColor: event.target.value })}
                            />
                          </label>
                        </div>
                        <label className="check-row">
                          <input
                            type="checkbox"
                            checked={layout.backgroundColor === '#ffffff'}
                            onChange={(event) =>
                              setLayoutSettings(layoutStart, {
                                backgroundColor: event.target.checked ? '#ffffff' : undefined,
                              })
                            }
                          />
                          <span>White grid background</span>
                        </label>
                      </section>
                    </>
                  )}
                </>
              )}

              {tool === 'photos' && (
                <PhotoTray
                  photos={photos}
                  usedPhotoIds={new Set([
                    ...backgroundImages.filter((id): id is string => Boolean(id)),
                    ...Object.values(layouts).flatMap((item) =>
                      item.cells.flatMap((cell) => cell.imageId ? [cell.imageId] : []),
                    ),
                    ...freeImages.map((image) => image.imageId),
                    ...creativeFrames.flatMap((frame) =>
                      Object.values(frame.slots).filter((id): id is string => Boolean(id)),
                    ),
                  ])}
                  selectedPhotoId={selectedPhotoId}
                  onAddPhotos={() => openPhotoPicker()}
                  onClear={() => void clearPhotoTray()}
                  onSelectPhoto={handleTrayPhoto}
                  onDropFiles={(files) => void importFiles(files, null)}
                />
              )}

              {isPersonalMode && tool === 'frames' && (
                <FramesPanel
                  frames={creativeFrames}
                  selected={selectedFrame}
                  photos={photos}
                  onAddFrame={handleAddCreativeFrame}
                  onSelectFrame={handleFrameSelect}
                  onPickSlotPhoto={(frameId, slotId) => openFrameSlotPhotoPicker(frameId, slotId, false)}
                  onClearSlotPhoto={(frameId, slotId) => setCreativeFrameSlot(frameId, slotId, null)}
                  onAutoFillSlots={handleAutoFillFrameSlots}
                  onUpdateText={setCreativeFrameText}
                  onUpdateMeta={setCreativeFrameMeta}
                  onUpdateFrame={updateCreativeFrame}
                  onDuplicate={duplicateCreativeFrame}
                  onDelete={deleteCreativeFrame}
                  onLayerOrder={setCreativeFrameLayerOrder}
                />
              )}

              {tool === 'text' && (
                <TextPropertiesPanel
                  selected={selectedText}
                  pendingPreset={pendingTextPreset}
                  editing={Boolean(textEditSession)}
                  isPersonalMode={isPersonalMode}
                  onChoosePreset={handleChooseTextPreset}
                  onUpdate={(changes) => {
                    if (selectedText) updateText(selectedText.id, changes);
                  }}
                  onDuplicate={duplicateSelectedText}
                  onDelete={deleteSelectedText}
                  onLayerOrder={(order) => {
                    if (selectedText) setTextLayerOrder(selectedText.id, order);
                  }}
                />
              )}

              {!isPersonalMode && tool === 'overlay' && (
                <GradientPanel
                  gradients={gradients}
                  selected={selectedGradient}
                  selectedId={selectedGradientId}
                  selectedCellHasImage={selectedCellHasImage}
                  activeSlide={activeSlide}
                  visible={gradientsVisible}
                  onAddToCell={() => {
                    if (selectedCell && selectedCellHasImage) addCellGradient(selectedCell);
                  }}
                  onAddToSlide={() => addSlideGradient(activeSlide)}
                  onAddFree={() =>
                    addFreeGradient({
                      x: 0,
                      y: 0,
                      width: slideWidth * slideCount,
                      height: slideHeight,
                    })
                  }
                  onSelect={handleGradientSelect}
                  onUpdate={(changes) => {
                    if (selectedGradient) updateGradient(selectedGradient.id, changes);
                  }}
                  onRemove={() => {
                    if (selectedGradient) deleteGradient(selectedGradient.id);
                  }}
                  onVisibilityChange={setGradientsVisible}
                />
              )}
            </div>
          </aside>
        )}

        <section className="canvas-column" aria-label="Slide canvas editor">
          <div className="stage-area">
            <div className="canvas-toolbar" role="group" aria-label="Canvas view controls">
              <div className="segmented" role="group" aria-label="Fit canvas">
                <button
                  type="button"
                  className={fitMode === 'all' ? 'is-active' : ''}
                  aria-pressed={fitMode === 'all'}
                  onClick={() => {
                    setFitMode('all');
                    setZoom(1);
                    setViewResetKey((current) => current + 1);
                  }}
                >All slides</button>
                <button
                  type="button"
                  className={fitMode === 'one' ? 'is-active' : ''}
                  aria-pressed={fitMode === 'one'}
                  onClick={() => {
                    setFitMode('one');
                    setZoom(1);
                    setViewResetKey((current) => current + 1);
                  }}
                >One slide</button>
              </div>

              <div className="zoom-control">
                <button
                  type="button"
                  className="icon-btn icon-btn-sm"
                  aria-label="Zoom out"
                  onClick={() => setZoom(Math.max(0.5, Math.round((zoom - 0.1) * 100) / 100))}
                  disabled={zoom <= 0.5}
                ><ZoomOut size={15} /></button>
                <input
                  type="range"
                  aria-label="Canvas zoom"
                  min="0.5"
                  max="2"
                  step="0.05"
                  value={zoom}
                  onChange={(event) => setZoom(Number(event.target.value))}
                />
                <button
                  type="button"
                  className="icon-btn icon-btn-sm"
                  aria-label="Zoom in"
                  onClick={() => setZoom(Math.min(2, Math.round((zoom + 0.1) * 100) / 100))}
                  disabled={zoom >= 2}
                ><ZoomIn size={15} /></button>
                <span className="zoom-value">{Math.round(zoom * 100)}%</span>
              </div>

              {selectedCell && selectedCellHasImage && (
                <>
                  <button
                    type="button"
                    className="btn btn-light btn-crop"
                    onClick={() => openCrop(selectedCell)}
                    title="Crop or zoom selected photo"
                  >
                    <Crop size={15} /> <span>Crop</span>
                  </button>
                  <button
                    type="button"
                    className={`btn btn-quiet btn-crop${swapMode ? ' is-active' : ''}`}
                    aria-pressed={swapMode}
                    onClick={() => setSwapMode((current) => !current)}
                    title="Tap or drag to another frame to swap photos"
                  >
                    <ArrowLeftRight size={15} /> <span>{swapMode ? 'Tap target…' : 'Swap'}</span>
                  </button>
                </>
              )}

              <div className="menu-wrap hide-on-phone" ref={viewMenuRef}>
                <button
                  type="button"
                  className={`btn btn-ghost${viewMenuOpen ? ' is-active' : ''}`}
                  aria-expanded={viewMenuOpen}
                  aria-haspopup="true"
                  onClick={() => setViewMenuOpen((open) => !open)}
                >
                  <Eye size={15} /> <span>View</span> <ChevronDown size={14} />
                </button>
                {viewMenuOpen && (
                  <div className="popover" role="menu" aria-label="View options">
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={safeZonesVisible}
                        onChange={(event) => setSafeZonesVisible(event.target.checked)}
                      />
                      <span>Profile safe zones</span>
                    </label>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={snapEnabled}
                        onChange={(event) => {
                          const enabled = event.target.checked;
                          setSnapEnabled(enabled);
                          localStorage.setItem('slide-studio-snap-enabled', String(enabled));
                        }}
                      />
                      <span>Snap to guides</span>
                    </label>
                    <div className="popover-actions" role="group" aria-label="Snapping guides">
                      <button
                        type="button"
                        className="btn btn-quiet"
                        onClick={() => addCanvasGuide('vertical', (activeSlide + 0.5) * slideWidth)}
                        aria-label="Add vertical snapping guide"
                      >
                        <Ruler size={14} /> Vertical guide
                      </button>
                      <button
                        type="button"
                        className="btn btn-quiet"
                        onClick={() => addCanvasGuide('horizontal', slideHeight / 2)}
                        aria-label="Add horizontal snapping guide"
                      >
                        <Ruler size={14} /> Horizontal guide
                      </button>
                      {canvasGuides.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-quiet"
                          onClick={clearCanvasGuides}
                          aria-label="Clear all snapping guides"
                        >
                          Clear guides
                        </button>
                      )}
                    </div>
                    <p className="popover-hint">
                      Drag a guide to move it, select it to remove it. Hold Space and drag to pan, Ctrl and scroll to zoom.
                    </p>
                  </div>
                )}
              </div>

              <button type="button" className="btn btn-ghost preview-toolbar-btn" onClick={() => void openInstagramPreview()}>
                <Smartphone size={15} /> <span>Preview</span>
              </button>

              <div className="segmented studio-mode-toggle hide-on-phone" role="group" aria-label="Studio workspace mode">
                <button
                  type="button"
                  className={isPersonalMode ? 'is-active' : ''}
                  aria-pressed={isPersonalMode}
                  onClick={() => updateStudioMode('personal')}
                  title="Personal mode — streamlined UI without gradient or slide-number controls"
                >Personal</button>
                <button
                  type="button"
                  className={!isPersonalMode ? 'is-active' : ''}
                  aria-pressed={!isPersonalMode}
                  onClick={() => updateStudioMode('professional')}
                  title="Professional mode — shows gradient overlays, background gradients, and slide numbers/arrows"
                >Professional</button>
              </div>
            </div>

            {cropTarget && cropCell && (
              <div className="crop-pill" role="group" aria-label="Crop mode">
                <Crop size={15} />
                <span className="crop-title">Crop</span>
                <label className="switch crop-fit-switch" title="Fit entire photo inside frame">
                  <input
                    type="checkbox"
                    checked={Boolean(cropCell.crop.fit)}
                    onFocus={resetViewportScroll}
                    onChange={(event) => {
                      updateCellCrop(cropTarget.slideIndex, cropTarget.cellId, {
                        zoom: 1,
                        panX: 0.5,
                        panY: 0.5,
                        fit: event.target.checked,
                      });
                      resetViewportScroll();
                    }}
                  />
                  <span className="toggle-track"><span /></span>
                  <span>Fit</span>
                </label>
                <label className="crop-zoom">
                  <span className="visually-hidden">Zoom</span>
                  <input
                    type="range"
                    min="1"
                    max="6"
                    step="0.05"
                    value={cropCell.crop.zoom}
                    onChange={(event) =>
                      updateCellCrop(cropTarget.slideIndex, cropTarget.cellId, {
                        ...cropCell.crop,
                        zoom: Number(event.target.value),
                      })
                    }
                  />
                  <b>{cropCell.crop.zoom.toFixed(1)}×</b>
                </label>
                <button
                  type="button"
                  className="btn btn-quiet crop-center-btn"
                  title="Center photo in frame"
                  disabled={Math.abs(cropCell.crop.panX - 0.5) < 0.001 && Math.abs(cropCell.crop.panY - 0.5) < 0.001}
                  onClick={() =>
                    updateCellCrop(cropTarget.slideIndex, cropTarget.cellId, {
                      ...cropCell.crop,
                      panX: 0.5,
                      panY: 0.5,
                    })
                  }
                >
                  Center
                </button>
                <span className="crop-hint">Drag to pan</span>
                <button type="button" className="btn btn-light" onClick={() => setCropTarget(null)}>
                  Done
                </button>
              </div>
            )}

            <div className="canvas-stage">
              <Suspense fallback={<div className="canvas-loading" role="status">Preparing canvas…</div>}>
                <LazySlideStrip
                  stageRef={stageRef}
                  onScaleChange={changeScale}
                  fitMode={fitMode}
                  zoom={zoom}
                  onZoomChange={setZoom}
                  viewResetKey={viewResetKey}
                  safeZonesVisible={safeZonesVisible}
                  snapEnabled={snapEnabled}
                  originalPhotoSlide={originalPhotoSlide}
                  onActiveSlideChange={setTemplateStart}
                  pendingTextPreset={pendingTextPreset}
                  onPendingTextPresetChange={setPendingTextPreset}
                  onPlaceText={handlePlaceText}
                  onTextSelect={handleTextSelect}
                  onGradientSelect={handleGradientSelect}
                  framesInteractive={isPersonalMode}
                  onFrameSelect={handleFrameSelect}
                  onFrameSlotClick={(frameId, slotId) => openFrameSlotPhotoPicker(frameId, slotId, true)}
                  onDropPhotoToFrameSlot={(photoId, frameId, slotId) => {
                    setSelectedPhotoId(photoId);
                    setCreativeFrameSlot(frameId, slotId, photoId);
                    setSelectedFrameId(frameId);
                    setTool('frames');
                  }}
                  onDropFilesToFrameSlot={(files, frameId, slotId) => {
                    void importFiles(files, null, undefined, { frameId, slotId });
                  }}
                  textEditSession={textEditSession}
                  onTextEditStart={(id, geometry) => {
                    setSelectedTextId(id);
                    setPendingTextPreset(null);
                    setTextEditSession({ id, geometry });
                    setTool('text');
                  }}
                  onTextEditFinish={() => setTextEditSession(null)}
                  photos={photos}
                  cropTarget={cropTarget}
                  onCropTargetChange={openCrop}
                  swapMode={swapMode}
                  onSwapComplete={() => setSwapMode(false)}
                  onBrowseCell={handleBrowseCell}
                  onDropFiles={(files, target, point) => void importFiles(files, target, point)}
                  onDropPhoto={handleDropPhoto}
                />
              </Suspense>
            </div>
          </div>

          <div className="slide-rail">
            <div className="slide-picker" role="group" aria-label="Select a slide">
              {backgrounds.map((background, index) => (
                <button
                  type="button"
                  key={`slide-${index}`}
                  onClick={() => selectSlide(index)}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('application/x-slide-studio-slide', String(index));
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    const source = Number(event.dataTransfer.getData('application/x-slide-studio-slide'));
                    if (Number.isInteger(source)) handleReorderSlide(source, index);
                  }}
                  className={`slide-chip${activeSlide === index ? ' is-active' : ''}`}
                  style={{ backgroundColor: background, color: readableOn(background) }}
                  aria-pressed={activeSlide === index}
                  aria-label={`Select slide ${index + 1}`}
                  title={`Slide ${index + 1}. Drag to reorder; seamless layout groups stay together.`}
                >
                  <span>{index + 1}</span>
                </button>
              ))}
              <button
                type="button"
                className="slide-chip add-slide-chip"
                onClick={() => setSlideCount(slideCount + 1)}
                disabled={slideCount >= MAX_SLIDES}
                aria-label="Add slide"
                title="Add slide"
              >
                <Plus size={16} />
              </button>
            </div>
            <div className="slide-actions" role="group" aria-label="Slide actions">
              <button
                type="button"
                className="icon-btn hide-on-narrow-phone"
                aria-label="Move selected slide left"
                title="Move left (moves the whole seamless group)"
                onClick={() => handleMoveSlideGroup('left')}
                disabled={layoutStart <= 0}
              >
                <ChevronLeft size={17} />
              </button>
              <button
                type="button"
                className="icon-btn hide-on-narrow-phone"
                aria-label="Move selected slide right"
                title="Move right (moves the whole seamless group)"
                onClick={() => handleMoveSlideGroup('right')}
                disabled={layoutStart + layoutSpan >= slideCount}
              >
                <ChevronRight size={17} />
              </button>
              {isPersonalMode && (
                <div className="layers-menu-wrap" ref={layersMenuRef}>
                  <button
                    type="button"
                    className={`icon-btn layers-trigger-btn${layersMenuOpen ? ' is-active' : ''}`}
                    aria-label="Frame layers"
                    aria-expanded={layersMenuOpen}
                    aria-haspopup="dialog"
                    title="Frame layers (reorder front to back)"
                    onClick={() => setLayersMenuOpen((open) => !open)}
                  >
                    <Layers size={16} />
                    {creativeFrames.length > 0 && (
                      <span className="layers-count-badge">{creativeFrames.length}</span>
                    )}
                  </button>
                  {layersMenuOpen && (
                    <LayersPopover
                      frames={creativeFrames}
                      selectedFrameId={selectedFrameId}
                      photosById={new Map(photos.map((photo) => [photo.id, photo]))}
                      slideWidth={slideWidth}
                      slideCount={slideCount}
                      onSelect={(id) => {
                        const target = creativeFrames.find((frame) => frame.id === id);
                        handleFrameSelect(id);
                        if (target) {
                          selectSlide(Math.max(0, Math.min(
                            slideCount - 1,
                            Math.floor((target.x + target.width / 2) / slideWidth),
                          )));
                        }
                      }}
                      onMoveStep={moveCreativeFrameStep}
                      onReorder={reorderCreativeFrame}
                      onDuplicate={duplicateCreativeFrame}
                      onDelete={deleteCreativeFrame}
                      onClose={() => setLayersMenuOpen(false)}
                    />
                  )}
                </div>
              )}
              <button
                type="button"
                className="icon-btn"
                aria-label="Duplicate selected slide"
                title="Duplicate slide"
                onClick={() => duplicateSlide(activeSlide)}
                disabled={slideCount + layoutSpan > MAX_SLIDES}
              >
                <Copy size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="Delete selected slide"
                title="Delete slide"
                onClick={() => {
                  if (hasSpanningContent() && !window.confirm(
                    'Some objects cross slide borders. They will remain anchored to their original position. Delete this slide?',
                  )) return;
                  deleteSlide(activeSlide);
                }}
                disabled={slideCount <= 2}
              >
                <Trash2 size={16} />
              </button>
              <span className="canvas-size">{slideWidth} × {slideHeight}</span>
            </div>
          </div>
        </section>
      </div>

      <div className="toast-stack">
        <Toast message={exportMessage} isError={exportMessage.startsWith('Export failed')} />
        <Toast
          message={libraryMessage}
          isError={libraryMessage.toLowerCase().includes('error') || libraryMessage.startsWith('Some images')}
        />
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.heic,.heif,image/heic,image/heif"
        multiple
        className="visually-hidden-file-input"
        aria-label="Choose photos to add"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          void importFiles(files, pendingCellRef.current, undefined, pendingFrameSlotRef.current);
          pendingCellRef.current = null;
          pendingFrameSlotRef.current = null;
        }}
      />
      <input
        ref={projectInputRef}
        type="file"
        accept="application/json,.json"
        className="visually-hidden-file-input"
        aria-label="Import a Slide Studio project"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importProjectJson(file);
          event.target.value = '';
        }}
      />
      {projectManagerOpen && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setProjectManagerOpen(false);
        }}>
          <section className="projects-dialog" role="dialog" aria-modal="true" aria-labelledby="projects-title">
            <div className="dialog-heading">
              <div>
                <h2 id="projects-title">Your projects</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close projects" onClick={() => setProjectManagerOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="project-toolbar">
              <button type="button" className="button button-primary" onClick={() => void createProject()} disabled={projectBusy}>
                <Plus size={15} /> New project
              </button>
              <button type="button" className="button button-secondary" onClick={() => void exportProjectJson()} disabled={projectBusy}>
                <Download size={15} /> Export JSON
              </button>
              <button type="button" className="button button-secondary" onClick={() => projectInputRef.current?.click()} disabled={projectBusy}>
                <Upload size={15} /> Import JSON
              </button>
            </div>
            <div className="project-list">
              {projectRecords.length === 0 ? (
                <p className="project-empty">No saved projects yet.</p>
              ) : projectRecords.map((project) => (
                <article className={`project-card${project.id === activeProjectId ? ' is-active' : ''}`} key={project.id}>
                  <div className="project-card-main">
                    <strong>{project.name}</strong>
                    <span>{project.document.backgrounds.length} slides · Updated {new Date(project.updatedAt).toLocaleString()}</span>
                  </div>
                  <div className="project-card-actions">
                    <button type="button" className="button button-secondary" onClick={() => void openProjectById(project.id)} disabled={projectBusy}>
                      {project.id === activeProjectId ? 'Current' : 'Open'}
                    </button>
                    <button type="button" className="icon-button" aria-label={`Rename ${project.name}`} onClick={() => void renameProject(project)} disabled={projectBusy}><span className="rename-glyph">Aa</span></button>
                    <button type="button" className="icon-button" aria-label={`Duplicate ${project.name}`} onClick={() => void duplicateProject(project)} disabled={projectBusy}><Copy size={14} /></button>
                    <button type="button" className="icon-button project-delete-button" aria-label={`Delete ${project.name}`} onClick={() => void removeProject(project)} disabled={projectBusy}><Trash2 size={14} /></button>
                  </div>
                </article>
              ))}
            </div>
            {projectMessage && <p className="project-message" role="status">{projectMessage}</p>}
            <p className="project-storage-note"><Save size={13} /> Projects and photos stay on this device.</p>
          </section>
        </div>
      )}
      {shortcutsOpen && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShortcutsOpen(false);
        }}>
          <section className="shortcuts-dialog" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
            <div className="dialog-heading">
              <div>
                <h2 id="shortcuts-title">Keyboard shortcuts</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close shortcuts" onClick={() => setShortcutsOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <dl className="shortcut-list">
              <div><dt>Undo / redo</dt><dd><kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd></dd></div>
              <div><dt>Duplicate</dt><dd><kbd>Ctrl</kbd> + <kbd>D</kbd></dd></div>
              <div><dt>Copy / paste selected element</dt><dd><kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>Ctrl</kbd> + <kbd>V</kbd></dd></div>
              <div><dt>Delete selected element</dt><dd><kbd>Delete</kbd></dd></div>
              <div><dt>Nudge selected text or image</dt><dd><kbd>←</kbd> <kbd>↑</kbd> <kbd>↓</kbd> <kbd>→</kbd> · <kbd>Shift</kbd> for 10px</dd></div>
              <div><dt>Pan / zoom canvas</dt><dd><kbd>Space</kbd> + drag · <kbd>Ctrl</kbd> + scroll</dd></div>
              <div><dt>Show this help</dt><dd><kbd>?</kbd></dd></div>
            </dl>
          </section>
        </div>
      )}
      {exportDialogOpen && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
          if (!exporting && event.target === event.currentTarget) setExportDialogOpen(false);
        }}>
          <section className="export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title">
            <div className="dialog-heading">
              <div>
                <h2 id="export-title">Export carousel</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close export settings" onClick={() => setExportDialogOpen(false)} disabled={exporting}>
                <X size={16} />
              </button>
            </div>
            <label className="export-field">
              <span>Slides</span>
              <select className="select-control" value={exportScope} disabled={exporting} onChange={(event) => {
                const nextScope = event.target.value as 'all' | 'active';
                setExportScope(nextScope);
                setExportAsZip(nextScope === 'all');
              }}>
                <option value="all">All slides ({slideCount})</option>
                <option value="active">Selected slide ({String(activeSlide + 1).padStart(2, '0')})</option>
              </select>
            </label>
            <div className="export-options-grid">
              <label className="export-field">
                <span>Format</span>
                <select className="select-control" value={exportFormat} disabled={exporting} onChange={(event) => setExportFormat(event.target.value as ExportImageFormat)}>
                  <option value="jpg">JPG</option>
                  <option value="png">PNG</option>
                </select>
              </label>
              <label className="export-field">
                <span>Size</span>
                <select className="select-control" value={exportOutputScale} disabled={exporting} onChange={(event) => setExportOutputScale(Number(event.target.value) as 1 | 2)}>
                  <option value={1}>1× · {slideWidth} × {slideHeight}</option>
                  <option value={2}>2× · {slideWidth * 2} × {slideHeight * 2}</option>
                </select>
              </label>
            </div>
            {exportFormat === 'jpg' && (
              <label className="export-quality">
                <span>JPG quality <b>{Math.round(exportQuality * 100)}%</b></span>
                <input type="range" min="0.5" max="1" step="0.01" value={exportQuality} disabled={exporting} onChange={(event) => setExportQuality(Number(event.target.value))} />
              </label>
            )}
            {exportScope === 'all' && (
              <label className="export-zip-toggle">
                <input type="checkbox" checked={exportAsZip} disabled={exporting} onChange={(event) => setExportAsZip(event.target.checked)} />
                <span>Bundle slides into a ZIP</span>
              </label>
            )}
            {exporting && exportProgress && (
              <div className="export-progress" role="progressbar" aria-valuemin={0} aria-valuemax={exportProgress.total} aria-valuenow={Math.floor(exportProgress.complete)}>
                <div className="export-progress-label">
                  <span>Rendering slides…</span>
                  <span>{Math.min(exportProgress.total, Math.floor(exportProgress.complete))} / {exportProgress.total}</span>
                </div>
                <div className="export-progress-track">
                  <span style={{ width: `${Math.min(100, exportProgress.complete / exportProgress.total * 100)}%` }} />
                </div>
              </div>
            )}
            <div className="export-dialog-actions">
              <button type="button" className="button button-secondary" onClick={() => setExportDialogOpen(false)} disabled={exporting}>Cancel</button>
              <button type="button" className="button button-primary" onClick={() => void runExport()} disabled={exporting}>
                <ArrowDownToLine size={15} /> {exporting ? 'Exporting…' : 'Download'}
              </button>
            </div>
          </section>
        </div>
      )}
      {previewOpen && (() => {
        const previewHandle =
          activeProjectName
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9._]+/g, '.')
            .replace(/^\.+|\.+$/g, '') || 'max_with_a_camera';
        const isStoryFormat = format === 'story';
        const mediaAspectRatio = format === 'square' ? '1 / 1' : format === 'story' ? '9 / 16' : '4 / 5';

        const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
          if (previewLoading || previewImages.length === 0) return;
          if (event.pointerType === 'mouse' && event.button !== 0) return;
          if (event.target instanceof Element && event.target.closest('button')) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          previewDragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            startTime: performance.now(),
            lockedAxis: null,
            moved: false,
          };
          setPreviewDragging(true);
          setPreviewDragOffset(0);
        };

        const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
          const drag = previewDragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          const dx = event.clientX - drag.startX;
          const dy = event.clientY - drag.startY;
          if (!drag.lockedAxis) {
            if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
            drag.lockedAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
          }
          if (drag.lockedAxis !== 'x') return;
          drag.moved = true;
          const atLeadingEdge = previewSlide === 0 && dx > 0;
          const atTrailingEdge = previewSlide === slideCount - 1 && dx < 0;
          setPreviewDragOffset(atLeadingEdge || atTrailingEdge ? dx * 0.32 : dx);
        };

        const finishPointerDrag = (event: React.PointerEvent<HTMLDivElement>) => {
          const drag = previewDragRef.current;
          if (!drag || drag.pointerId !== event.pointerId) return;
          try {
            event.currentTarget.releasePointerCapture(event.pointerId);
          } catch {
            // Pointer capture may already be released.
          }
          const dx = event.clientX - drag.startX;
          const dt = Math.max(1, performance.now() - drag.startTime);
          const velocity = dx / dt;
          const width = previewViewportRef.current?.clientWidth || 320;

          if (drag.lockedAxis === 'x' && drag.moved) {
            if (dx < -width * 0.22 || (dx < -24 && velocity < -0.35)) {
              setPreviewSlide((current) => Math.min(slideCount - 1, current + 1));
            } else if (dx > width * 0.22 || (dx > 24 && velocity > 0.35)) {
              setPreviewSlide((current) => Math.max(0, current - 1));
            }
          } else if (!drag.moved) {
            const now = performance.now();
            if (now - previewLastTapRef.current < 280) {
              triggerPreviewLikeBurst();
              previewLastTapRef.current = 0;
            } else {
              previewLastTapRef.current = now;
              if (isStoryFormat && previewViewportRef.current) {
                const rect = previewViewportRef.current.getBoundingClientRect();
                const ratioX = (event.clientX - rect.left) / Math.max(1, rect.width);
                if (ratioX < 0.3) {
                  setPreviewSlide((current) => Math.max(0, current - 1));
                } else {
                  setPreviewSlide((current) => Math.min(slideCount - 1, current + 1));
                }
              }
            }
          }

          previewDragRef.current = null;
          setPreviewDragging(false);
          setPreviewDragOffset(0);
        };

        const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
          if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) || Math.abs(event.deltaX) < 18) return;
          const now = Date.now();
          if (now - previewWheelLockRef.current < 320) return;
          previewWheelLockRef.current = now;
          if (event.deltaX > 0) {
            setPreviewSlide((current) => Math.min(slideCount - 1, current + 1));
          } else {
            setPreviewSlide((current) => Math.max(0, current - 1));
          }
        };

        return (
          <div className="dialog-backdrop instagram-backdrop" role="presentation" onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setPreviewOpen(false);
              setPreviewImages([]);
            }
          }}>
            <section className="instagram-dialog" role="dialog" aria-modal="true" aria-label="Instagram carousel preview">
              <div className="instagram-dialog-heading">
                <strong className="instagram-title">
                  {isStoryFormat ? 'Instagram Story preview' : 'Instagram Feed preview'}{' '}
                  <span className="muted">{previewSlide + 1} / {slideCount}</span>
                </strong>
                <button type="button" className="icon-button" aria-label="Close Instagram preview" onClick={() => {
                  setPreviewOpen(false);
                  setPreviewImages([]);
                }}><X size={16} /></button>
              </div>

              <div className={`instagram-phone${isStoryFormat ? ' is-story' : ''}`}>
                {!isStoryFormat && (
                  <div className="instagram-header">
                    <span className="instagram-avatar"><span>{previewHandle[0]?.toUpperCase() ?? 'S'}</span></span>
                    <div className="instagram-user-meta">
                      <strong>{previewHandle}</strong>
                      <span>Original audio</span>
                    </div>
                    <MoreHorizontal size={16} className="instagram-more" aria-hidden="true" />
                  </div>
                )}

                <div
                  ref={previewViewportRef}
                  className="instagram-image-wrap"
                  style={{ aspectRatio: mediaAspectRatio }}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={finishPointerDrag}
                  onPointerCancel={finishPointerDrag}
                  onWheel={handleWheel}
                >
                  {isStoryFormat && (
                    <div className="instagram-story-chrome">
                      <div className="instagram-story-bars" aria-hidden="true">
                        {Array.from({ length: slideCount }, (_, index) => (
                          <span key={index} className={index <= previewSlide ? 'is-filled' : ''} />
                        ))}
                      </div>
                      <div className="instagram-story-header">
                        <span className="instagram-avatar"><span>{previewHandle[0]?.toUpperCase() ?? 'S'}</span></span>
                        <strong>{previewHandle}</strong>
                        <span className="instagram-story-time">2h</span>
                      </div>
                    </div>
                  )}

                  {previewLoading ? (
                    <span className="preview-loading">Preparing preview…</span>
                  ) : (
                    <div
                      className={`instagram-track${previewDragging ? ' is-dragging' : ''}`}
                      style={{
                        transform: `translate3d(calc(${-previewSlide * 100}% + ${previewDragOffset}px), 0, 0)`,
                      }}
                    >
                      {previewImages.map((src, index) => (
                        <div className="instagram-slide-item" key={`preview-slide-${index}`}>
                          <img
                            src={src}
                            alt={`Carousel slide ${index + 1}`}
                            draggable={false}
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {!previewLoading && !isStoryFormat && slideCount > 1 && (
                    <span className="instagram-counter-pill" aria-hidden="true">
                      {previewSlide + 1}/{slideCount}
                    </span>
                  )}

                  {!previewLoading && previewSlide > 0 && (
                    <button
                      type="button"
                      className="instagram-edge-arrow is-prev"
                      aria-label="Previous slide"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        setPreviewDragging(false);
                        setPreviewDragOffset(0);
                        setPreviewSlide((current) => Math.max(0, current - 1));
                      }}
                    >
                      <ChevronLeft size={16} strokeWidth={2.5} aria-hidden="true" />
                    </button>
                  )}

                  {!previewLoading && previewSlide < slideCount - 1 && (
                    <button
                      type="button"
                      className="instagram-edge-arrow is-next"
                      aria-label="Next slide"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        setPreviewDragging(false);
                        setPreviewDragOffset(0);
                        setPreviewSlide((current) => Math.min(slideCount - 1, current + 1));
                      }}
                    >
                      <ChevronRight size={16} strokeWidth={2.5} aria-hidden="true" />
                    </button>
                  )}

                  {previewHeartBurst && (
                    <div className="instagram-heart-burst" aria-hidden="true">
                      <Heart size={64} fill="#ffffff" color="#ffffff" />
                    </div>
                  )}

                  {isStoryFormat && (
                    <div className="instagram-story-footer">
                      <span className="instagram-story-reply">Send message</span>
                      <button
                        type="button"
                        className={`instagram-icon-btn${previewLiked ? ' is-liked' : ''}`}
                        aria-label={previewLiked ? 'Unlike story' : 'Like story'}
                        onClick={() => setPreviewLiked((liked) => !liked)}
                      >
                        <Heart size={20} fill={previewLiked ? '#ed1a37' : 'none'} />
                      </button>
                      <Send size={19} aria-hidden="true" />
                    </div>
                  )}
                </div>

                {!isStoryFormat && (
                  <>
                    <div className="instagram-controls">
                      <div className="instagram-actions">
                        <button
                          type="button"
                          className={`instagram-icon-btn${previewLiked ? ' is-liked' : ''}`}
                          aria-label={previewLiked ? 'Unlike post' : 'Like post'}
                          onClick={() => setPreviewLiked((liked) => !liked)}
                        >
                          <Heart size={20} fill={previewLiked ? '#ed1a37' : 'none'} />
                        </button>
                        <MessageCircle size={20} aria-hidden="true" />
                        <Send size={19} aria-hidden="true" />
                      </div>
                      <div className="instagram-dots" role="tablist" aria-label={`Slide ${previewSlide + 1} of ${slideCount}`}>
                        {previewImages.map((_, index) => {
                          const distance = Math.abs(index - previewSlide);
                          return (
                            <button
                              type="button"
                              key={index}
                              aria-label={`Go to slide ${index + 1}`}
                              aria-selected={index === previewSlide}
                              className={`${index === previewSlide ? 'is-active' : ''}${distance >= 3 ? ' is-far' : ''}`}
                              onClick={() => setPreviewSlide(index)}
                            />
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        className="instagram-icon-btn instagram-save"
                        aria-label={previewSaved ? 'Remove bookmark' : 'Save post'}
                        onClick={() => setPreviewSaved((saved) => !saved)}
                      >
                        <Bookmark size={20} fill={previewSaved ? '#f2f2f3' : 'none'} />
                      </button>
                    </div>
                    <div className="instagram-likes">
                      Liked by <strong>photography.nl</strong> and <strong>{previewLiked ? '129' : '128'} others</strong>
                    </div>
                    <div className="instagram-caption">
                      <strong>{previewHandle}</strong> {activeProjectName} — swipe through to see the full sequence.
                    </div>
                    <div className="instagram-timestamp">JUST NOW</div>
                  </>
                )}
              </div>

              <p className="instagram-swipe-hint">
                Swipe or drag across the image to test panoramic transitions
              </p>
            </section>
          </div>
        );
      })()}
    </main>
  );
}

export default SlideStudioApp;
