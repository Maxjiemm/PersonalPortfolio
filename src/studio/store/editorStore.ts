import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { GRID_TEMPLATES } from '../templates/gridTemplates';
import type { TemplateCell, TemplateSpan } from '../templates/gridTemplates';
import {
  getCreativeFrameDefinition,
  getDefaultFrameSlots,
  getDefaultFrameTexts,
  type CreativeFrameKind,
} from '../templates/creativeFrames';

export const BRAND_SWATCHES = [
  { name: 'Red', value: '#ed1a37' },
  { name: 'Light red', value: '#f59697' },
  { name: 'Blue', value: '#007fa6' },
  { name: 'Light blue', value: '#5bbbd1' },
  { name: 'White', value: '#ffffff' },
  { name: 'Black', value: '#000000' },
] as const;

export const SLIDE_BACKGROUND_SWATCHES = [
  { name: 'Charcoal gray', value: '#1a1a1a' },
  { name: 'Slate gray', value: '#4a4a52' },
  { name: 'Light gray', value: '#d4d4d8' },
  { name: 'Warm white', value: '#f5f3ef' },
  { name: 'White', value: '#ffffff' },
  { name: 'Black', value: '#000000' },
  { name: 'Red', value: '#ed1a37' },
  { name: 'Light red', value: '#f59697' },
  { name: 'Blue', value: '#007fa6' },
  { name: 'Light blue', value: '#5bbbd1' },
] as const;

export const DEFAULT_DARK_BACKGROUND = '#1a1a1a';
export const DEFAULT_LIGHT_BACKGROUND = '#ffffff';
export const DEFAULT_BACKGROUND = DEFAULT_LIGHT_BACKGROUND;

export function getDefaultBackgroundForTheme(theme?: 'light' | 'dark'): string {
  if (theme === 'dark') return DEFAULT_DARK_BACKGROUND;
  if (theme === 'light') return DEFAULT_LIGHT_BACKGROUND;
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('mwac_theme') === 'dark'
      ? DEFAULT_DARK_BACKGROUND
      : DEFAULT_LIGHT_BACKGROUND;
  } catch {
    return DEFAULT_LIGHT_BACKGROUND;
  }
}

function isDefaultBackgroundHex(color: string | undefined): boolean {
  const normalized = color?.toLowerCase();
  return normalized === DEFAULT_DARK_BACKGROUND || normalized === DEFAULT_LIGHT_BACKGROUND;
}

function isUntouchedDefaultCanvas(
  doc: Pick<
    EditorDocument,
    'backgrounds' | 'backgroundImages' | 'backgroundGradients' | 'layouts' | 'freeImages' | 'texts' | 'gradients'
  > & { backgroundCustomized?: boolean; creativeFrames?: CreativeFrame[] },
): boolean {
  if (doc.backgroundCustomized) return false;
  if (
    doc.freeImages.length > 0 ||
    doc.texts.length > 0 ||
    doc.gradients.length > 0 ||
    (doc.creativeFrames?.length ?? 0) > 0
  ) return false;
  if (doc.backgroundImages.some(Boolean) || doc.backgroundGradients.some(Boolean)) return false;
  if (Object.values(doc.layouts).some((layout) => layout.cells.some((cell) => Boolean(cell.imageId)))) return false;
  return doc.backgrounds.every((bg) => isDefaultBackgroundHex(bg));
}
export const MAX_SLIDES = 20;

export const CANVAS_FORMATS = {
  portrait: { label: '4:5 Portrait', width: 1080, height: 1350 },
  square: { label: '1:1 Square', width: 1080, height: 1080 },
  story: { label: '9:16 Story', width: 1080, height: 1920 },
} as const;

export type CanvasFormat = keyof typeof CANVAS_FORMATS;

export interface ImageCrop {
  zoom: number;
  panX: number;
  panY: number;
  fit?: boolean;
}

export interface GridCell extends TemplateCell {
  initial?: Pick<TemplateCell, 'x' | 'y' | 'w' | 'h'>;
  imageId: string | null;
  crop: ImageCrop;
}

export interface SlideLayout {
  templateId: string;
  span?: TemplateSpan;
  gap: number;
  margin: number;
  radius: number;
  hideBorderGap?: boolean;
  backgroundColor?: string;
  borderWidth?: number;
  borderColor?: string;
  borderPlacement?: 'inside' | 'outside';
  polaroid?: boolean;
  cells: GridCell[];
}

export interface CellSelection {
  slideIndex: number;
  activeSlide?: number;
  cellId: string;
}

export interface FreeImage {
  id: string;
  imageId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export type TextPreset = 'title' | 'body' | 'minecraft-tag';
export const IDE_FONT_FAMILIES = ['Oswald', 'IBM Plex Sans'] as const;
export const PERSONAL_FONT_FAMILIES = [
  'Cormorant Garamond',
  'Playfair Display',
  'Bodoni Moda',
  'Cinzel',
  'Manrope',
  'Fraunces',
  'Syne',
  'Bricolage Grotesque',
  'Caveat',
  'Fredoka',
  'Silkscreen',
] as const;
export type TextFontFamily =
  | (typeof IDE_FONT_FAMILIES)[number]
  | (typeof PERSONAL_FONT_FAMILIES)[number];
export type TextAlignment = 'left' | 'center' | 'right';
export type TextWeight = 400 | 500 | 600 | 700;

export interface TextElement {
  id: string;
  text: string;
  x: number;
  y: number;
  width: number;
  fontFamily: TextFontFamily;
  fontSize: number;
  fontWeight: TextWeight;
  fill: string;
  align: TextAlignment;
  letterSpacing: number;
  lineHeight: number;
  opacity: number;
  uppercase: boolean;
  rotation: number;
  shadow: boolean;
  shadowBlur: number;
  shadowOpacity: number;
  tagStyle?: 'minecraft';
  perspectiveYaw?: number;
  perspectivePitch?: number;
}

export type GradientDirection =
  | 'bottom-up'
  | 'top-down'
  | 'left-to-right'
  | 'right-to-left'
  | 'full-dim';

export type GradientTarget =
  | { type: 'cell'; slideIndex: number; cellId: string }
  | { type: 'slide'; slideIndex: number }
  | { type: 'free' };

export interface GradientGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasGuide {
  id: string;
  axis: 'vertical' | 'horizontal';
  position: number;
}

export interface GradientOverlay {
  id: string;
  target: GradientTarget;
  direction: GradientDirection;
  opacity: number;
  spread: number;
  color: string;
  geometry?: GradientGeometry;
}

export interface BackgroundGradient {
  startColor: string;
  endColor: string;
  direction: 'vertical' | 'horizontal';
}

export type SlideNumberMode = 'both' | 'number' | 'arrow';
export type SlideNumberOverride = 'follow' | 'on' | 'off';

export interface SlideNumberSettings {
  enabled: boolean;
  color: string;
  size: number;
  margin: number;
  positionY: number;
  arrowLength: number;
  lineThickness: number;
  mode: SlideNumberMode;
  hideNumberOnFirst: boolean;
  hideArrowOnFirst: boolean;
  hideNumberOnLast: boolean;
  hideArrowOnLast: boolean;
  startNumber: number;
}

export interface CreativeFrame {
  id: string;
  kind: CreativeFrameKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  perspectiveYaw?: number;
  perspectivePitch?: number;
  meta?: Record<string, number>;
  slots: Record<string, string | null>;
  texts: Record<string, string>;
}

export interface EditorDocument {
  format: CanvasFormat;
  backgrounds: string[];
  backgroundImages: Array<string | null>;
  backgroundGradients: Array<BackgroundGradient | null>;
  layouts: Record<number, SlideLayout>;
  freeImages: FreeImage[];
  creativeFrames?: CreativeFrame[];
  texts: TextElement[];
  gradients: GradientOverlay[];
  canvasGuides: CanvasGuide[];
  slideNumberSettings: SlideNumberSettings;
  slideNumberOverrides: Record<number, SlideNumberOverride>;
  activeSlide: number;
  backgroundCustomized?: boolean;
}

interface HistoryAvailability {
  canUndo: boolean;
  canRedo: boolean;
}

const DEFAULT_SLIDE_NUMBER_SETTINGS: SlideNumberSettings = {
  enabled: false,
  color: '#ed1a37',
  size: 1,
  margin: 140,
  positionY: 1262,
  arrowLength: 130,
  lineThickness: 2,
  mode: 'both',
  hideNumberOnFirst: false,
  hideArrowOnFirst: false,
  hideNumberOnLast: false,
  hideArrowOnLast: false,
  startNumber: 1,
};

export type DividerAxis = 'vertical' | 'horizontal';

interface EditorState {
  format: CanvasFormat;
  backgrounds: string[];
  backgroundImages: Array<string | null>;
  backgroundGradients: Array<BackgroundGradient | null>;
  layouts: Record<number, SlideLayout>;
  freeImages: FreeImage[];
  creativeFrames: CreativeFrame[];
  texts: TextElement[];
  gradients: GradientOverlay[];
  canvasGuides: CanvasGuide[];
  slideNumberSettings: SlideNumberSettings;
  slideNumberOverrides: Record<number, SlideNumberOverride>;
  activeSlide: number;
  backgroundCustomized: boolean;
  applyToAll: boolean;
  freeImageMode: boolean;
  selectedCell: CellSelection | null;
  selectedFreeImageId: string | null;
  selectedFrameId: string | null;
  selectedTextId: string | null;
  selectedGradientId: string | null;
  gradientsVisible: boolean;
  history: HistoryAvailability;
  undo: () => void;
  redo: () => void;
  beginHistoryBatch: () => void;
  endHistoryBatch: () => void;
  loadDocument: (document: EditorDocument) => void;
  moveSlideGroup: (slideIndex: number, direction: 'left' | 'right') => number;
  reorderSlideGroup: (slideIndex: number, targetSlideIndex: number) => void;
  updateSlideNumberSettings: (changes: Partial<SlideNumberSettings>) => void;
  setSlideNumberOverride: (slideIndex: number, override: SlideNumberOverride) => void;
  clearSelection: () => void;
  setFormat: (format: CanvasFormat) => void;
  setSlideCount: (count: number) => void;
  setActiveSlide: (index: number) => void;
  setApplyToAll: (applyToAll: boolean) => void;
  setFreeImageMode: (enabled: boolean) => void;
  setBackground: (color: string) => void;
  syncDefaultBackgroundToTheme: (theme: 'light' | 'dark') => void;
  setBackgroundImage: (imageId: string | null) => void;
  setBackgroundGradient: (gradient: BackgroundGradient | null) => void;
  deleteSlide: (slideIndex: number) => void;
  duplicateSlide: (slideIndex: number) => void;
  setSelectedCell: (selection: CellSelection | null) => void;
  addCanvasGuide: (axis: CanvasGuide['axis'], position: number) => void;
  updateCanvasGuide: (id: string, position: number) => void;
  deleteCanvasGuide: (id: string) => void;
  clearCanvasGuides: () => void;
  applyTemplate: (slideIndex: number, templateId: string) => void;
  setLayoutSettings: (slideIndex: number, settings: Partial<Pick<SlideLayout, 'gap' | 'margin' | 'radius' | 'hideBorderGap' | 'backgroundColor' | 'borderWidth' | 'borderColor' | 'borderPlacement' | 'polaroid'>>) => void;
  resizeDivider: (slideIndex: number, axis: DividerAxis, leftCellIds: string[], rightCellIds: string[], coordinate: number) => void;
  resetDivider: (slideIndex: number, axis: DividerAxis, leftCellIds: string[], rightCellIds: string[]) => void;
  setCellImage: (slideIndex: number, cellId: string, imageId: string | null) => void;
  updateCellCrop: (slideIndex: number, cellId: string, crop: ImageCrop) => void;
  moveCellImage: (source: CellSelection, target: CellSelection) => void;
  addFreeImage: (image: Omit<FreeImage, 'id'>) => string;
  updateFreeImage: (id: string, transform: Partial<Omit<FreeImage, 'id' | 'imageId'>>) => void;
  duplicateFreeImage: (id: string) => void;
  deleteFreeImage: (id: string) => void;
  setSelectedFreeImageId: (id: string | null) => void;
  addCreativeFrame: (kind: CreativeFrameKind, slideIndex?: number) => string;
  updateCreativeFrame: (id: string, changes: Partial<Omit<CreativeFrame, 'id' | 'kind'>>) => void;
  setCreativeFrameSlot: (id: string, slotId: string, imageId: string | null) => void;
  setCreativeFrameText: (id: string, key: string, value: string) => void;
  setCreativeFrameMeta: (id: string, key: string, value: number) => void;
  duplicateCreativeFrame: (id: string) => void;
  deleteCreativeFrame: (id: string) => void;
  setCreativeFrameLayerOrder: (id: string, order: 'front' | 'back') => void;
  moveCreativeFrameStep: (id: string, direction: 'forward' | 'backward') => void;
  reorderCreativeFrame: (fromId: string, toId: string) => void;
  setSelectedFrameId: (id: string | null) => void;
  addText: (preset: TextPreset, position: Pick<TextElement, 'x' | 'y'>) => string;
  updateText: (id: string, changes: Partial<Omit<TextElement, 'id'>>) => void;
  setSelectedTextId: (id: string | null) => void;
  duplicateText: (id: string) => void;
  deleteText: (id: string) => void;
  setTextLayerOrder: (id: string, order: 'front' | 'back') => void;
  addCellGradient: (selection: CellSelection) => string;
  addSlideGradient: (slideIndex: number) => string;
  addFreeGradient: (geometry: GradientGeometry) => string;
  updateGradient: (
    id: string,
    changes: Partial<Pick<GradientOverlay, 'direction' | 'opacity' | 'spread' | 'color' | 'geometry'>>,
  ) => void;
  duplicateGradient: (id: string) => void;
  setSelectedGradientId: (id: string | null) => void;
  deleteGradient: (id: string) => void;
  setGradientsVisible: (visible: boolean) => void;
}

const MAX_HISTORY_STEPS = 100;

function cloneEditorDocument(document: EditorDocument): EditorDocument {
  return JSON.parse(JSON.stringify(document)) as EditorDocument;
}

function documentFromState(state: EditorState): EditorDocument {
  return cloneEditorDocument({
    format: state.format,
    backgrounds: state.backgrounds,
    backgroundImages: state.backgroundImages,
    backgroundGradients: state.backgroundGradients,
    layouts: state.layouts,
    freeImages: state.freeImages,
    creativeFrames: state.creativeFrames,
    texts: state.texts,
    gradients: state.gradients,
    canvasGuides: state.canvasGuides,
    slideNumberSettings: state.slideNumberSettings,
    slideNumberOverrides: state.slideNumberOverrides,
    activeSlide: state.activeSlide,
    backgroundCustomized: state.backgroundCustomized,
  });
}

function sameHistoryContent(left: EditorDocument, right: EditorDocument): boolean {
  return JSON.stringify({ ...left, activeSlide: undefined }) ===
    JSON.stringify({ ...right, activeSlide: undefined });
}

export function createBlankEditorDocument(): EditorDocument {
  const defaultBackground = getDefaultBackgroundForTheme();
  return {
    format: 'portrait',
    backgrounds: [defaultBackground, defaultBackground, defaultBackground],
    backgroundImages: [null, null, null],
    backgroundGradients: [null, null, null],
    layouts: {},
    freeImages: [],
    creativeFrames: [],
    texts: [],
    gradients: [],
    canvasGuides: [],
    slideNumberSettings: { ...DEFAULT_SLIDE_NUMBER_SETTINGS },
    slideNumberOverrides: {},
    activeSlide: 0,
    backgroundCustomized: false,
  };
}

export function getSlideGroups(document: EditorDocument): number[][] {
  const groups: number[][] = [];
  for (let start = 0; start < document.backgrounds.length;) {
    const span = Math.min(document.layouts[start]?.span ?? 1, document.backgrounds.length - start);
    groups.push(Array.from({ length: span }, (_, offset) => start + offset));
    start += span;
  }
  return groups;
}

function geometryXAfterInsertion(x: number, insertAt: number, span: number, slideWidth: number): number {
  return x >= insertAt * slideWidth ? x + span * slideWidth : x;
}

function isCenterOnSlide(x: number, width: number, slideIndex: number, slideWidth: number): boolean {
  const center = x + width / 2;
  return center >= slideIndex * slideWidth && center < (slideIndex + 1) * slideWidth;
}

export const useEditorStore = create<EditorState>()(
  persist(
    (baseSet, get) => {
      const past: EditorDocument[] = [];
      const future: EditorDocument[] = [];
      let historyBatchDepth = 0;
      let historyBatchStart: EditorDocument | null = null;
      const syncHistory = () =>
        baseSet({ history: { canUndo: past.length > 0, canRedo: future.length > 0 } });
      const pushHistory = (document: EditorDocument) => {
        past.push(cloneEditorDocument(document));
        if (past.length > MAX_HISTORY_STEPS) past.shift();
        future.length = 0;
        syncHistory();
      };
      const set = (
        partial:
          | EditorState
          | Partial<EditorState>
          | ((state: EditorState) => EditorState | Partial<EditorState>),
      ) => {
        const before = documentFromState(get());
        const next = typeof partial === 'function' ? partial(get()) : partial;
        baseSet(next);
        const after = documentFromState(get());
        if (sameHistoryContent(before, after)) return;
        if (historyBatchDepth > 0) {
          if (!historyBatchStart) historyBatchStart = before;
          return;
        }
        pushHistory(before);
      };

      const applyHistoryDocument = (document: EditorDocument) => {
        baseSet({
          ...cloneEditorDocument(document),
          creativeFrames: document.creativeFrames ?? [],
          selectedCell: null,
          selectedFreeImageId: null,
          selectedFrameId: null,
          selectedTextId: null,
          selectedGradientId: null,
          history: { canUndo: past.length > 0, canRedo: future.length > 0 },
        });
        syncHistory();
      };

      const initialBackground = getDefaultBackgroundForTheme();

      return {
      format: 'portrait',
      backgrounds: [initialBackground, initialBackground, initialBackground],
      backgroundImages: [null, null, null],
      backgroundGradients: [null, null, null],
      layouts: {},
      freeImages: [],
      creativeFrames: [],
      texts: [],
      gradients: [],
      canvasGuides: [],
      slideNumberSettings: DEFAULT_SLIDE_NUMBER_SETTINGS,
      slideNumberOverrides: {},
      activeSlide: 0,
      backgroundCustomized: false,
      applyToAll: false,
      freeImageMode: false,
      selectedCell: null,
      selectedFreeImageId: null,
      selectedFrameId: null,
      selectedTextId: null,
      selectedGradientId: null,
      gradientsVisible: true,
      history: { canUndo: false, canRedo: false },
      undo: () => {
        while (historyBatchDepth > 0) get().endHistoryBatch();
        const document = past.pop();
        if (!document) return;
        future.push(documentFromState(get()));
        applyHistoryDocument(document);
      },
      redo: () => {
        while (historyBatchDepth > 0) get().endHistoryBatch();
        const document = future.pop();
        if (!document) return;
        past.push(documentFromState(get()));
        if (past.length > MAX_HISTORY_STEPS) past.shift();
        applyHistoryDocument(document);
      },
      beginHistoryBatch: () => {
        if (historyBatchDepth === 0) historyBatchStart = documentFromState(get());
        historyBatchDepth += 1;
      },
      endHistoryBatch: () => {
        if (historyBatchDepth === 0) return;
        historyBatchDepth -= 1;
        if (historyBatchDepth !== 0 || !historyBatchStart) return;
        const before = historyBatchStart;
        historyBatchStart = null;
        if (!sameHistoryContent(before, documentFromState(get()))) pushHistory(before);
      },
      loadDocument: (document) => {
        past.length = 0;
        future.length = 0;
        historyBatchDepth = 0;
        historyBatchStart = null;
        const cloned = cloneEditorDocument(document);
        const untouched = isUntouchedDefaultCanvas(cloned);
        const themeDefault = getDefaultBackgroundForTheme();
        const backgrounds = untouched
          ? cloned.backgrounds.map(() => themeDefault)
          : cloned.backgrounds;
        baseSet({
          ...cloned,
          backgrounds,
          creativeFrames: cloned.creativeFrames ?? [],
          backgroundCustomized: cloned.backgroundCustomized ?? !untouched,
          canvasGuides: cloned.canvasGuides ?? [],
          activeSlide: Math.max(0, Math.min(backgrounds.length - 1, cloned.activeSlide)),
          selectedCell: null,
          selectedFreeImageId: null,
          selectedFrameId: null,
          selectedTextId: null,
          selectedGradientId: null,
          history: { canUndo: false, canRedo: false },
        });
      },
      setFormat: (format) => set({ format }),
      setSlideCount: (count) =>
        set((state) => {
          const prevCount = state.backgrounds.length;
          const safeCount = Math.max(2, Math.min(MAX_SLIDES, Math.round(count)));
          const slideWidth = CANVAS_FORMATS[state.format].width;
          const activeBoundary = Math.min(prevCount, safeCount) * slideWidth;
          const backgrounds = state.backgrounds.slice(0, safeCount);
          const backgroundImages = state.backgroundImages.slice(0, safeCount);
          const backgroundGradients = state.backgroundGradients.slice(0, safeCount);
          const defaultSlideBackground = getDefaultBackgroundForTheme();
          while (backgrounds.length < safeCount) {
            backgrounds.push(defaultSlideBackground);
          }
          while (backgroundImages.length < safeCount) backgroundImages.push(null);
          while (backgroundGradients.length < safeCount) backgroundGradients.push(null);

          const layouts = Object.fromEntries(
            Object.entries(state.layouts).filter(([index, layout]) => {
              const start = Number(index);
              const span = layout.span ?? 1;
              if (start + span > safeCount) return false;
              if (safeCount > prevCount && start >= prevCount) return false;
              return true;
            }),
          );
          const freeImages = state.freeImages.filter(
            (image) => image.x + image.width / 2 < activeBoundary,
          );
          const creativeFrames = state.creativeFrames.filter(
            (frame) => frame.x + frame.width / 2 < activeBoundary,
          );
          const texts = state.texts.filter(
            (text) => text.x + text.width / 2 < activeBoundary,
          );
          const gradients = state.gradients.filter((gradient) => {
            const target = gradient.target;
            if (target.type === 'free') {
              if (!gradient.geometry) return true;
              return gradient.geometry.x + gradient.geometry.width / 2 < activeBoundary;
            }
            if (target.slideIndex >= safeCount) return false;
            if (safeCount > prevCount && target.slideIndex >= prevCount) return false;
            if (target.type === 'slide') return true;
            return layouts[target.slideIndex]?.cells.some(
              (cell) => cell.id === target.cellId,
            ) ?? false;
          });
          const selectedCell =
            state.selectedCell &&
            state.selectedCell.slideIndex < safeCount &&
            Boolean(layouts[state.selectedCell.slideIndex])
              ? state.selectedCell
              : null;
          const slideNumberOverrides = Object.fromEntries(
            Object.entries(state.slideNumberOverrides).filter(([index]) => {
              const idx = Number(index);
              if (idx >= safeCount) return false;
              if (safeCount > prevCount && idx >= prevCount) return false;
              return true;
            }),
          );
          return {
            backgrounds,
            backgroundImages,
            backgroundGradients,
            layouts,
            freeImages,
            creativeFrames,
            texts,
            gradients,
            slideNumberOverrides,
            selectedGradientId: gradients.some(
              (gradient) => gradient.id === state.selectedGradientId,
            ) ? state.selectedGradientId : null,
            selectedCell,
            selectedFreeImageId: freeImages.some(
              (image) => image.id === state.selectedFreeImageId,
            ) ? state.selectedFreeImageId : null,
            selectedFrameId: creativeFrames.some(
              (frame) => frame.id === state.selectedFrameId,
            ) ? state.selectedFrameId : null,
            selectedTextId: texts.some(
              (text) => text.id === state.selectedTextId,
            ) ? state.selectedTextId : null,
            activeSlide: Math.min(state.activeSlide, safeCount - 1),
          };
        }),
      deleteSlide: (slideIndex) =>
        set((state) => {
          const slideCount = state.backgrounds.length;
          if (slideCount <= 2 || slideIndex < 0 || slideIndex >= slideCount) return state;
          const slideWidth = CANVAS_FORMATS[state.format].width;
          const layouts: Record<number, SlideLayout> = {};
          Object.entries(state.layouts).forEach(([startText, layout]) => {
            const start = Number(startText);
            const end = start + (layout.span ?? 1);
            if (slideIndex >= start && slideIndex < end) return;
            layouts[start > slideIndex ? start - 1 : start] = layout;
          });
          const mapIndex = (index: number) => index > slideIndex ? index - 1 : index;
          const backgrounds = [...state.backgrounds];
          const backgroundImages = [...state.backgroundImages];
          const backgroundGradients = [...state.backgroundGradients];
          backgrounds.splice(slideIndex, 1);
          backgroundImages.splice(slideIndex, 1);
          backgroundGradients.splice(slideIndex, 1);
          const freeImages = state.freeImages
            .filter((image) => !isCenterOnSlide(image.x, image.width, slideIndex, slideWidth))
            .map((image) => ({
              ...image,
              x: image.x >= (slideIndex + 1) * slideWidth ? image.x - slideWidth : image.x,
            }));
          const creativeFrames = state.creativeFrames
            .filter((frame) => !isCenterOnSlide(frame.x, frame.width, slideIndex, slideWidth))
            .map((frame) => ({
              ...frame,
              x: frame.x >= (slideIndex + 1) * slideWidth ? frame.x - slideWidth : frame.x,
            }));
          const texts = state.texts
            .filter((text) => !isCenterOnSlide(text.x, text.width, slideIndex, slideWidth))
            .map((text) => ({
              ...text,
              x: text.x >= (slideIndex + 1) * slideWidth ? text.x - slideWidth : text.x,
            }));
          const mappedGradients: GradientOverlay[] = state.gradients
            .filter((gradient) => {
              if (gradient.target.type === 'free') {
                if (!gradient.geometry) return true;
                return !isCenterOnSlide(
                  gradient.geometry.x,
                  gradient.geometry.width,
                  slideIndex,
                  slideWidth,
                );
              }
              return gradient.target.slideIndex !== slideIndex;
            })
            .map((gradient) => {
              if (gradient.target.type === 'free') {
                const geometry = gradient.geometry
                  ? {
                      ...gradient.geometry,
                      x: gradient.geometry.x >= (slideIndex + 1) * slideWidth
                        ? gradient.geometry.x - slideWidth
                        : gradient.geometry.x,
                    }
                  : undefined;
                return { ...gradient, geometry };
              }
              return {
                ...gradient,
                target: { ...gradient.target, slideIndex: mapIndex(gradient.target.slideIndex) },
              };
            });
          const gradients = mappedGradients.filter((gradient) => {
            const target = gradient.target;
            if (target.type !== 'cell') return true;
            return Object.values(layouts).some((layout) =>
              layout.cells.some((cell) => cell.id === target.cellId),
            );
          });
          const slideNumberOverrides = Object.fromEntries(
            Object.entries(state.slideNumberOverrides)
              .filter(([index]) => Number(index) !== slideIndex)
              .map(([index, override]) => [mapIndex(Number(index)), override]),
          );
          return {
            backgrounds,
            backgroundImages,
            backgroundGradients,
            layouts,
            freeImages,
            creativeFrames,
            texts,
            gradients,
            slideNumberOverrides,
            activeSlide: Math.min(
              slideCount - 2,
              state.activeSlide > slideIndex ? state.activeSlide - 1 : state.activeSlide,
            ),
            selectedCell: null,
            selectedFreeImageId: null,
            selectedFrameId: null,
            selectedTextId: null,
            selectedGradientId: null,
          };
        }),
      duplicateSlide: (slideIndex) =>
        set((state) => {
          const groups = getSlideGroups(documentFromState(state));
          const sourceGroup = groups.find((group) => group.includes(slideIndex));
          if (!sourceGroup || state.backgrounds.length + sourceGroup.length > MAX_SLIDES) return state;
          const start = sourceGroup[0];
          const end = sourceGroup[sourceGroup.length - 1] + 1;
          const span = sourceGroup.length;
          const insertAt = end;
          const slideWidth = CANVAS_FORMATS[state.format].width;
          const backgrounds = [...state.backgrounds];
          const backgroundImages = [...state.backgroundImages];
          const backgroundGradients = [...state.backgroundGradients];
          backgrounds.splice(insertAt, 0, ...state.backgrounds.slice(start, end));
          backgroundImages.splice(insertAt, 0, ...state.backgroundImages.slice(start, end));
          backgroundGradients.splice(insertAt, 0, ...state.backgroundGradients.slice(start, end));
          const layouts: Record<number, SlideLayout> = {};
          const cellIds = new Map<string, string>();
          Object.entries(state.layouts).forEach(([startText, layout]) => {
            const layoutStart = Number(startText);
            const adjustedStart = layoutStart >= insertAt ? layoutStart + span : layoutStart;
            layouts[adjustedStart] = layout;
            if (layoutStart >= start && layoutStart < end) {
              const copiedCells = layout.cells.map((cell) => {
                const id = crypto.randomUUID();
                cellIds.set(cell.id, id);
                return { ...cell, id };
              });
              layouts[layoutStart + span] = { ...layout, cells: copiedCells };
            }
          });
          const mapOriginalSlide = (index: number) => index >= insertAt ? index + span : index;
          const originalGradients = state.gradients.map((gradient) => {
            if (gradient.target.type === 'free') {
              const geometry = gradient.geometry
                ? { ...gradient.geometry, x: geometryXAfterInsertion(gradient.geometry.x, insertAt, span, slideWidth) }
                : undefined;
              return { ...gradient, geometry };
            }
            return {
              ...gradient,
              target: {
                ...gradient.target,
                slideIndex: mapOriginalSlide(gradient.target.slideIndex),
              },
            };
          });
          const copiedGradients: GradientOverlay[] = state.gradients.flatMap((gradient): GradientOverlay[] => {
            if (gradient.target.type === 'free') {
              const geometry = gradient.geometry;
              if (!geometry || geometry.x < start * slideWidth || geometry.x >= end * slideWidth) return [];
              return [{
                ...gradient,
                id: crypto.randomUUID(),
                geometry: { ...geometry, x: geometry.x + span * slideWidth },
              }];
            }
            if (gradient.target.slideIndex < start || gradient.target.slideIndex >= end) return [];
            const target = gradient.target.type === 'cell'
              ? { ...gradient.target, slideIndex: gradient.target.slideIndex + span, cellId: cellIds.get(gradient.target.cellId) ?? gradient.target.cellId }
              : { ...gradient.target, slideIndex: gradient.target.slideIndex + span };
            return [{ ...gradient, id: crypto.randomUUID(), target }];
          });
          const slideNumberOverrides = Object.fromEntries(
            Object.entries(state.slideNumberOverrides).map(([index, override]) => [
              Number(index) >= insertAt ? Number(index) + span : Number(index),
              override,
            ]),
          );
          sourceGroup.forEach((sourceIndex) => {
            const override = state.slideNumberOverrides[sourceIndex];
            if (override) slideNumberOverrides[sourceIndex + span] = override;
          });
          return {
            backgrounds,
            backgroundImages,
            backgroundGradients,
            layouts,
            freeImages: [
              ...state.freeImages.map((image) => ({
                ...image,
                x: image.x >= insertAt * slideWidth ? image.x + span * slideWidth : image.x,
              })),
              ...state.freeImages
                .filter((image) => image.x >= start * slideWidth && image.x < end * slideWidth)
                .map((image) => ({ ...image, id: crypto.randomUUID(), x: image.x + span * slideWidth })),
            ],
            creativeFrames: [
              ...state.creativeFrames.map((frame) => ({
                ...frame,
                x: frame.x >= insertAt * slideWidth ? frame.x + span * slideWidth : frame.x,
              })),
              ...state.creativeFrames
                .filter((frame) => frame.x >= start * slideWidth && frame.x < end * slideWidth)
                .map((frame) => ({
                  ...frame,
                  id: crypto.randomUUID(),
                  x: frame.x + span * slideWidth,
                  meta: frame.meta ? { ...frame.meta } : undefined,
                  slots: { ...frame.slots },
                  texts: { ...frame.texts },
                })),
            ],
            texts: [
              ...state.texts.map((text) => ({
                ...text,
                x: text.x >= insertAt * slideWidth ? text.x + span * slideWidth : text.x,
              })),
              ...state.texts
                .filter((text) => text.x >= start * slideWidth && text.x < end * slideWidth)
                .map((text) => ({ ...text, id: crypto.randomUUID(), x: text.x + span * slideWidth })),
            ],
            gradients: [...originalGradients, ...copiedGradients],
            slideNumberOverrides,
            activeSlide: insertAt + slideIndex - start,
            selectedCell: null,
            selectedFreeImageId: null,
            selectedFrameId: null,
            selectedTextId: null,
            selectedGradientId: null,
          };
        }),
      moveSlideGroup: (slideIndex, direction) => {
        let nextActiveSlide = slideIndex;
        set((state) => {
          const slideCount = state.backgrounds.length;
          const groups: number[][] = [];
          for (let start = 0; start < slideCount;) {
            const span = Math.min(state.layouts[start]?.span ?? 1, slideCount - start);
            groups.push(Array.from({ length: span }, (_, offset) => start + offset));
            start += span;
          }

          const groupIndex = groups.findIndex((group) => group.includes(slideIndex));
          const neighborIndex = groupIndex + (direction === 'left' ? -1 : 1);
          if (groupIndex < 0 || neighborIndex < 0 || neighborIndex >= groups.length) {
            nextActiveSlide = state.activeSlide;
            return state;
          }

          const reorderedGroups = [...groups];
          [reorderedGroups[groupIndex], reorderedGroups[neighborIndex]] = [
            reorderedGroups[neighborIndex],
            reorderedGroups[groupIndex],
          ];
          const slideOrder = reorderedGroups.flat();
          const newIndexByOld = new Map<number, number>();
          slideOrder.forEach((oldIndex, newIndex) => newIndexByOld.set(oldIndex, newIndex));
          const mapIndex = (oldIndex: number) => newIndexByOld.get(oldIndex) ?? oldIndex;
          const mapX = (x: number) => {
            const oldIndex = Math.max(0, Math.min(slideCount - 1, Math.floor(x / CANVAS_FORMATS[state.format].width)));
            return x + (mapIndex(oldIndex) - oldIndex) * CANVAS_FORMATS[state.format].width;
          };
          const backgrounds = slideOrder.map((oldIndex) => state.backgrounds[oldIndex]);
          const backgroundImages = slideOrder.map((oldIndex) => state.backgroundImages[oldIndex]);
          const backgroundGradients = slideOrder.map((oldIndex) => state.backgroundGradients[oldIndex]);
          const layouts = Object.fromEntries(
            Object.entries(state.layouts).map(([startString, layout]) => [
              mapIndex(Number(startString)),
              layout,
            ]),
          );
          const gradients = state.gradients.map((gradient) => {
            if (gradient.target.type === 'free') {
              const geometry = gradient.geometry
                ? { ...gradient.geometry, x: mapX(gradient.geometry.x) }
                : undefined;
              return { ...gradient, geometry };
            }
            return {
              ...gradient,
              target: {
                ...gradient.target,
                slideIndex: mapIndex(gradient.target.slideIndex),
              },
            };
          });
          const slideNumberOverrides = Object.fromEntries(
            Object.entries(state.slideNumberOverrides).map(([oldIndex, override]) => [
              mapIndex(Number(oldIndex)),
              override,
            ]),
          );
          nextActiveSlide = mapIndex(state.activeSlide);
          return {
            backgrounds,
            backgroundImages,
            backgroundGradients,
            layouts,
            freeImages: state.freeImages.map((image) => ({ ...image, x: mapX(image.x) })),
            creativeFrames: state.creativeFrames.map((frame) => ({ ...frame, x: mapX(frame.x) })),
            texts: state.texts.map((text) => ({ ...text, x: mapX(text.x) })),
            gradients,
            slideNumberOverrides,
            activeSlide: nextActiveSlide,
            selectedCell: state.selectedCell
              ? {
                  ...state.selectedCell,
                  slideIndex: mapIndex(state.selectedCell.slideIndex),
                  activeSlide: state.selectedCell.activeSlide === undefined
                    ? undefined
                    : mapIndex(state.selectedCell.activeSlide),
                }
              : null,
          };
        });
        return nextActiveSlide;
      },
      reorderSlideGroup: (slideIndex, targetSlideIndex) =>
        set((state) => {
          const groups = getSlideGroups(documentFromState(state));
          const from = groups.findIndex((group) => group.includes(slideIndex));
          const to = groups.findIndex((group) => group.includes(targetSlideIndex));
          if (from < 0 || to < 0 || from === to) return state;
          const reordered = [...groups];
          const [moving] = reordered.splice(from, 1);
          reordered.splice(to, 0, moving);
          const order = reordered.flat();
          const newIndexByOld = new Map<number, number>();
          order.forEach((oldIndex, newIndex) => newIndexByOld.set(oldIndex, newIndex));
          const mapIndex = (oldIndex: number) => newIndexByOld.get(oldIndex) ?? oldIndex;
          const width = CANVAS_FORMATS[state.format].width;
          const mapX = (x: number) => {
            const oldIndex = Math.max(0, Math.min(state.backgrounds.length - 1, Math.floor(x / width)));
            return x + (mapIndex(oldIndex) - oldIndex) * width;
          };
          const layouts = Object.fromEntries(
            Object.entries(state.layouts).map(([index, layout]) => [mapIndex(Number(index)), layout]),
          );
          const gradients = state.gradients.map((gradient) => {
            if (gradient.target.type === 'free') {
              const geometry = gradient.geometry ? { ...gradient.geometry, x: mapX(gradient.geometry.x) } : undefined;
              return { ...gradient, geometry };
            }
            return { ...gradient, target: { ...gradient.target, slideIndex: mapIndex(gradient.target.slideIndex) } };
          });
          return {
            backgrounds: order.map((index) => state.backgrounds[index]),
            backgroundImages: order.map((index) => state.backgroundImages[index]),
            backgroundGradients: order.map((index) => state.backgroundGradients[index]),
            layouts,
            freeImages: state.freeImages.map((image) => ({ ...image, x: mapX(image.x) })),
            creativeFrames: state.creativeFrames.map((frame) => ({ ...frame, x: mapX(frame.x) })),
            texts: state.texts.map((text) => ({ ...text, x: mapX(text.x) })),
            gradients,
            slideNumberOverrides: Object.fromEntries(
              Object.entries(state.slideNumberOverrides).map(([index, value]) => [mapIndex(Number(index)), value]),
            ),
            activeSlide: mapIndex(state.activeSlide),
            selectedCell: state.selectedCell
              ? {
                  ...state.selectedCell,
                  slideIndex: mapIndex(state.selectedCell.slideIndex),
                  activeSlide: state.selectedCell.activeSlide === undefined
                    ? undefined
                    : mapIndex(state.selectedCell.activeSlide),
                }
              : null,
          };
        }),
      updateSlideNumberSettings: (changes) =>
        set((state) => ({
          slideNumberSettings: { ...state.slideNumberSettings, ...changes },
        })),
      setSlideNumberOverride: (slideIndex, override) =>
        set((state) => {
          const slideNumberOverrides = { ...state.slideNumberOverrides };
          if (override === 'follow') delete slideNumberOverrides[slideIndex];
          else slideNumberOverrides[slideIndex] = override;
          return { slideNumberOverrides };
        }),
      setActiveSlide: (index) =>
        set((state) => {
          const activeSlide = Math.max(0, Math.min(state.backgrounds.length - 1, index));
          return {
            activeSlide,
            selectedCell:
              state.selectedCell &&
              activeSlide >= state.selectedCell.slideIndex &&
              activeSlide < state.selectedCell.slideIndex +
                (state.layouts[state.selectedCell.slideIndex]?.span ?? 1)
                ? state.selectedCell
                : null,
          };
        }),
      setApplyToAll: (applyToAll) => set({ applyToAll }),
      setFreeImageMode: (freeImageMode) => set({ freeImageMode }),
      setBackground: (color) =>
        set((state) => ({
          backgroundCustomized: true,
          backgrounds: state.applyToAll
            ? state.backgrounds.map(() => color)
            : state.backgrounds.map((background, index) =>
                index === state.activeSlide ? color : background,
              ),
        })),
      syncDefaultBackgroundToTheme: (theme) => {
        const state = get();
        if (state.backgroundCustomized) return;
        const nextDefault = getDefaultBackgroundForTheme(theme);
        if (state.backgrounds.every((bg) => isDefaultBackgroundHex(bg)) &&
            state.backgrounds.some((bg) => bg.toLowerCase() !== nextDefault)) {
          baseSet({
            backgrounds: state.backgrounds.map(() => nextDefault),
          });
        }
      },
      setBackgroundImage: (imageId) =>
        set((state) => ({
          backgroundImages: state.backgroundImages.map((image, index) =>
            state.applyToAll || index === state.activeSlide ? imageId : image,
          ),
        })),
      setBackgroundGradient: (gradient) =>
        set((state) => ({
          backgroundGradients: state.backgroundGradients.map((current, index) =>
            state.applyToAll || index === state.activeSlide ? gradient : current,
          ),
        })),
      setSelectedCell: (selectedCell) =>
        set((state) => ({
          selectedCell,
          selectedGradientId: selectedCell ? null : state.selectedGradientId,
          selectedFreeImageId: selectedCell ? null : state.selectedFreeImageId,
          selectedFrameId: selectedCell ? null : state.selectedFrameId,
          selectedTextId: selectedCell ? null : state.selectedTextId,
        })),
      addCanvasGuide: (axis, position) =>
        set((state) => ({
          canvasGuides: [...state.canvasGuides, { id: crypto.randomUUID(), axis, position }],
        })),
      updateCanvasGuide: (id, position) =>
        set((state) => ({
          canvasGuides: state.canvasGuides.map((guide) =>
            guide.id === id ? { ...guide, position } : guide,
          ),
        })),
      deleteCanvasGuide: (id) =>
        set((state) => ({
          canvasGuides: state.canvasGuides.filter((guide) => guide.id !== id),
        })),
      clearCanvasGuides: () => set({ canvasGuides: [] }),
      applyTemplate: (slideIndex, templateId) =>
        set((state) => {
          const template = GRID_TEMPLATES.find((item) => item.id === templateId);
          if (
            !template ||
            slideIndex < 0 ||
            slideIndex + template.span > state.backgrounds.length
          ) return state;

          const endSlide = slideIndex + template.span;
          const replacedCellIds = new Set(
            Object.entries(state.layouts).flatMap(([indexString, existing]) => {
              const existingStart = Number(indexString);
              const existingEnd = existingStart + (existing.span ?? 1);
              return existingEnd <= slideIndex || existingStart >= endSlide
                ? []
                : existing.cells.map((cell) => cell.id);
            }),
          );
          const gradients = state.gradients.filter(
            (gradient) =>
              gradient.target.type !== 'cell' ||
              !replacedCellIds.has(gradient.target.cellId),
          );
          const layouts = Object.fromEntries(
            Object.entries(state.layouts).filter(([index, layout]) => {
              const existingStart = Number(index);
              const existingEnd = existingStart + (layout.span ?? 1);
              return existingEnd <= slideIndex || existingStart >= endSlide;
            }),
          );
          layouts[slideIndex] = {
            templateId,
            span: template.span,
            gap: 0,
            margin: 0,
            radius: 0,
            hideBorderGap: false,
            backgroundColor: template.backgroundColor,
            borderWidth: 0,
            borderColor: '#ffffff',
            borderPlacement: 'inside',
            polaroid: false,
            cells: template.cells.map((cell) => ({
              ...cell,
              id: `${slideIndex}-${templateId}-${cell.id}`,
              initial: { x: cell.x, y: cell.y, w: cell.w, h: cell.h },
              imageId: null,
              crop: { zoom: 1, panX: 0.5, panY: 0.5 },
            })),
          };

          return {
            layouts,
            gradients,
            selectedGradientId: gradients.some(
              (gradient) => gradient.id === state.selectedGradientId,
            ) ? state.selectedGradientId : null,
            selectedCell: null,
            selectedFreeImageId: null,
            selectedFrameId: null,
          };
        }),
      setLayoutSettings: (slideIndex, settings) =>
        set((state) => {
          const layout = state.layouts[slideIndex];
          if (!layout) return state;
          return {
            layouts: {
              ...state.layouts,
              [slideIndex]: { ...layout, ...settings },
            },
          };
        }),
      resizeDivider: (slideIndex, axis, leftCellIds, rightCellIds, coordinate) =>
        set((state) => {
          const layout = state.layouts[slideIndex];
          if (!layout) return state;
          const leftIds = new Set(leftCellIds);
          const rightIds = new Set(rightCellIds);
          return {
            layouts: {
              ...state.layouts,
              [slideIndex]: {
                ...layout,
                cells: layout.cells.map((cell) => {
                  if (leftIds.has(cell.id)) {
                    return axis === 'vertical'
                      ? { ...cell, w: coordinate - cell.x }
                      : { ...cell, h: coordinate - cell.y };
                  }
                  if (rightIds.has(cell.id)) {
                    const end = axis === 'vertical' ? cell.x + cell.w : cell.y + cell.h;
                    return axis === 'vertical'
                      ? { ...cell, x: coordinate, w: end - coordinate }
                      : { ...cell, y: coordinate, h: end - coordinate };
                  }
                  return cell;
                }),
              },
            },
          };
        }),
      resetDivider: (slideIndex, axis, leftCellIds, rightCellIds) =>
        set((state) => {
          const layout = state.layouts[slideIndex];
          if (!layout) return state;
          const left = layout.cells.find((cell) => leftCellIds.includes(cell.id));
          const right = layout.cells.find((cell) => rightCellIds.includes(cell.id));
          if (!left || !right) return state;
          const coordinate = axis === 'vertical'
            ? left.initial
              ? left.initial.x + left.initial.w
              : right.initial?.x ?? right.x
            : left.initial
              ? left.initial.y + left.initial.h
              : right.initial?.y ?? right.y;
          const leftIds = new Set(leftCellIds);
          const rightIds = new Set(rightCellIds);
          return {
            layouts: {
              ...state.layouts,
              [slideIndex]: {
                ...layout,
                cells: layout.cells.map((cell) => {
                  if (leftIds.has(cell.id)) {
                    const initial = cell.initial ?? cell;
                    return axis === 'vertical'
                      ? { ...cell, x: initial.x, w: coordinate - initial.x }
                      : { ...cell, y: initial.y, h: coordinate - initial.y };
                  }
                  if (rightIds.has(cell.id)) {
                    const initial = cell.initial ?? cell;
                    return axis === 'vertical'
                      ? { ...cell, x: coordinate, w: initial.x + initial.w - coordinate }
                      : { ...cell, y: coordinate, h: initial.y + initial.h - coordinate };
                  }
                  return cell;
                }),
              },
            },
          };
        }),
      setCellImage: (slideIndex, cellId, imageId) =>
        set((state) => {
          const layout = state.layouts[slideIndex];
          if (!layout) return state;
          return {
            layouts: {
              ...state.layouts,
              [slideIndex]: {
                ...layout,
                cells: layout.cells.map((cell) =>
                  cell.id === cellId
                    ? {
                        ...cell,
                        imageId,
                        crop: { zoom: 1, panX: 0.5, panY: 0.5 },
                      }
                    : cell,
                ),
              },
            },
          };
        }),
      updateCellCrop: (slideIndex, cellId, crop) =>
        set((state) => {
          const layout = state.layouts[slideIndex];
          if (!layout) return state;
          return {
            layouts: {
              ...state.layouts,
              [slideIndex]: {
                ...layout,
                cells: layout.cells.map((cell) => (cell.id === cellId ? { ...cell, crop } : cell)),
              },
            },
          };
        }),
      moveCellImage: (source, target) =>
        set((state) => {
          const sourceLayout = state.layouts[source.slideIndex];
          const targetLayout = state.layouts[target.slideIndex];
          const sourceCell = sourceLayout?.cells.find((cell) => cell.id === source.cellId);
          const targetCell = targetLayout?.cells.find((cell) => cell.id === target.cellId);
          if (!sourceCell || !targetCell || sourceCell.id === targetCell.id && source.slideIndex === target.slideIndex) {
            return state;
          }

          const layouts = { ...state.layouts };
          if (source.slideIndex === target.slideIndex) {
            layouts[source.slideIndex] = {
              ...sourceLayout,
              cells: sourceLayout.cells.map((cell) => {
                if (cell.id === source.cellId) {
                  return { ...cell, imageId: targetCell.imageId, crop: targetCell.crop };
                }
                if (cell.id === target.cellId) {
                  return { ...cell, imageId: sourceCell.imageId, crop: sourceCell.crop };
                }
                return cell;
              }),
            };
          } else {
            layouts[source.slideIndex] = {
              ...sourceLayout,
              cells: sourceLayout.cells.map((cell) =>
                cell.id === source.cellId
                  ? { ...cell, imageId: targetCell.imageId, crop: targetCell.crop }
                  : cell,
              ),
            };
            layouts[target.slideIndex] = {
              ...targetLayout,
              cells: targetLayout.cells.map((cell) =>
                cell.id === target.cellId
                  ? { ...cell, imageId: sourceCell.imageId, crop: sourceCell.crop }
                  : cell,
              ),
            };
          }
          return { layouts };
        }),
      addFreeImage: (image) => {
        const id = crypto.randomUUID();
        set((state) => ({
          freeImages: [...state.freeImages, { ...image, id }],
          selectedFreeImageId: id,
          selectedFrameId: null,
          selectedTextId: null,
          selectedGradientId: null,
          selectedCell: null,
        }));
        return id;
      },
      updateFreeImage: (id, transform) =>
        set((state) => ({
          freeImages: state.freeImages.map((image) =>
            image.id === id ? { ...image, ...transform } : image,
          ),
        })),
      duplicateFreeImage: (id) =>
        set((state) => {
          const image = state.freeImages.find((item) => item.id === id);
          if (!image) return state;
          const duplicate = { ...image, id: crypto.randomUUID(), x: image.x + 24, y: image.y + 24 };
          return {
            freeImages: [...state.freeImages, duplicate],
            selectedFreeImageId: duplicate.id,
            selectedFrameId: null,
            selectedCell: null,
            selectedTextId: null,
            selectedGradientId: null,
          };
        }),
      deleteFreeImage: (id) =>
        set((state) => ({
          freeImages: state.freeImages.filter((image) => image.id !== id),
          selectedFreeImageId: state.selectedFreeImageId === id ? null : state.selectedFreeImageId,
        })),
      setSelectedFreeImageId: (selectedFreeImageId) =>
        set((state) => ({
          selectedFreeImageId,
          selectedFrameId: selectedFreeImageId ? null : state.selectedFrameId,
          selectedGradientId: selectedFreeImageId ? null : state.selectedGradientId,
          selectedCell: selectedFreeImageId ? null : state.selectedCell,
          selectedTextId: selectedFreeImageId ? null : state.selectedTextId,
        })),
      addCreativeFrame: (kind, slideIndex) => {
        const id = crypto.randomUUID();
        const def = getCreativeFrameDefinition(kind);
        set((state) => {
          const targetSlide = Math.max(0, Math.min(state.backgrounds.length - 1, slideIndex ?? state.activeSlide));
          const { width: slideWidth, height: slideHeight } = CANVAS_FORMATS[state.format];
          const maxW = slideWidth * 0.86;
          const maxH = slideHeight * 0.84;
          const fitScale = Math.min(1, maxW / def.defaultWidth, maxH / def.defaultHeight);
          const width = Math.round(def.defaultWidth * fitScale);
          const height = Math.round(def.defaultHeight * fitScale);
          const offset = (state.creativeFrames.length % 4) * 18;
          const frame: CreativeFrame = {
            id,
            kind,
            x: Math.round(targetSlide * slideWidth + (slideWidth - width) / 2 + offset),
            y: Math.round((slideHeight - height) / 2 + offset),
            width,
            height,
            rotation: 0,
            perspectiveYaw: 0,
            perspectivePitch: 0,
            meta: kind === 'minecraft-hotbar'
              ? { hearts: 20, hunger: 20, selectedSlot: 1, xpProgress: 35 }
              : undefined,
            slots: getDefaultFrameSlots(kind),
            texts: getDefaultFrameTexts(kind),
          };
          return {
            creativeFrames: [...state.creativeFrames, frame],
            selectedFrameId: id,
            selectedCell: null,
            selectedFreeImageId: null,
            selectedTextId: null,
            selectedGradientId: null,
          };
        });
        return id;
      },
      updateCreativeFrame: (id, changes) =>
        set((state) => ({
          creativeFrames: state.creativeFrames.map((frame) =>
            frame.id === id ? { ...frame, ...changes } : frame,
          ),
        })),
      setCreativeFrameSlot: (id, slotId, imageId) =>
        set((state) => ({
          creativeFrames: state.creativeFrames.map((frame) =>
            frame.id === id
              ? { ...frame, slots: { ...frame.slots, [slotId]: imageId } }
              : frame,
          ),
        })),
      setCreativeFrameText: (id, key, value) =>
        set((state) => ({
          creativeFrames: state.creativeFrames.map((frame) =>
            frame.id === id
              ? { ...frame, texts: { ...frame.texts, [key]: value } }
              : frame,
          ),
        })),
      setCreativeFrameMeta: (id, key, value) =>
        set((state) => ({
          creativeFrames: state.creativeFrames.map((frame) =>
            frame.id === id
              ? { ...frame, meta: { ...(frame.meta ?? {}), [key]: value } }
              : frame,
          ),
        })),
      duplicateCreativeFrame: (id) =>
        set((state) => {
          const frame = state.creativeFrames.find((item) => item.id === id);
          if (!frame) return state;
          const duplicate: CreativeFrame = {
            ...frame,
            id: crypto.randomUUID(),
            x: frame.x + 28,
            y: frame.y + 28,
            meta: frame.meta ? { ...frame.meta } : undefined,
            slots: { ...frame.slots },
            texts: { ...frame.texts },
          };
          return {
            creativeFrames: [...state.creativeFrames, duplicate],
            selectedFrameId: duplicate.id,
            selectedCell: null,
            selectedFreeImageId: null,
            selectedTextId: null,
            selectedGradientId: null,
          };
        }),
      deleteCreativeFrame: (id) =>
        set((state) => ({
          creativeFrames: state.creativeFrames.filter((frame) => frame.id !== id),
          selectedFrameId: state.selectedFrameId === id ? null : state.selectedFrameId,
        })),
      setCreativeFrameLayerOrder: (id, order) =>
        set((state) => {
          const target = state.creativeFrames.find((frame) => frame.id === id);
          if (!target) return state;
          const rest = state.creativeFrames.filter((frame) => frame.id !== id);
          return {
            creativeFrames: order === 'front' ? [...rest, target] : [target, ...rest],
          };
        }),
      moveCreativeFrameStep: (id, direction) =>
        set((state) => {
          const index = state.creativeFrames.findIndex((frame) => frame.id === id);
          if (index < 0) return state;
          const targetIndex = direction === 'forward' ? index + 1 : index - 1;
          if (targetIndex < 0 || targetIndex >= state.creativeFrames.length) return state;
          const next = [...state.creativeFrames];
          const [moved] = next.splice(index, 1);
          next.splice(targetIndex, 0, moved);
          return { creativeFrames: next };
        }),
      reorderCreativeFrame: (fromId, toId) =>
        set((state) => {
          if (fromId === toId) return state;
          const fromIndex = state.creativeFrames.findIndex((frame) => frame.id === fromId);
          const toIndex = state.creativeFrames.findIndex((frame) => frame.id === toId);
          if (fromIndex < 0 || toIndex < 0) return state;
          const next = [...state.creativeFrames];
          const [moved] = next.splice(fromIndex, 1);
          next.splice(toIndex, 0, moved);
          return { creativeFrames: next };
        }),
      setSelectedFrameId: (selectedFrameId) =>
        set((state) => ({
          selectedFrameId,
          selectedGradientId: selectedFrameId ? null : state.selectedGradientId,
          selectedCell: selectedFrameId ? null : state.selectedCell,
          selectedFreeImageId: selectedFrameId ? null : state.selectedFreeImageId,
          selectedTextId: selectedFrameId ? null : state.selectedTextId,
        })),
      clearSelection: () =>
        set({
          selectedCell: null,
          selectedFreeImageId: null,
          selectedFrameId: null,
          selectedTextId: null,
          selectedGradientId: null,
        }),
      addText: (preset, position) => {
        const id = crypto.randomUUID();
        const isMinecraft = preset === 'minecraft-tag';
        const text: TextElement = isMinecraft
          ? {
              id,
              text: 'PlayerName',
              x: position.x,
              y: position.y,
              width: 340,
              fontFamily: 'Silkscreen',
              fontSize: 34,
              fontWeight: 400,
              fill: '#ffffff',
              align: 'center',
              letterSpacing: 0,
              lineHeight: 1.15,
              opacity: 1,
              uppercase: false,
              rotation: 0,
              shadow: true,
              shadowBlur: 0,
              shadowOpacity: 0.9,
              tagStyle: 'minecraft',
              perspectiveYaw: 0,
              perspectivePitch: 0,
            }
          : {
              id,
              text: preset === 'title' ? 'YOUR TITLE' : 'Add your body text',
              x: position.x,
              y: position.y,
              width: preset === 'title' ? 680 : 520,
              fontFamily: preset === 'title' ? 'Oswald' : 'IBM Plex Sans',
              fontSize: preset === 'title' ? 88 : 36,
              fontWeight: preset === 'title' ? 700 : 400,
              fill: '#ffffff',
              align: 'left',
              letterSpacing: 0,
              lineHeight: preset === 'title' ? 1 : 1.35,
              opacity: 1,
              uppercase: preset === 'title',
              rotation: 0,
              shadow: false,
              shadowBlur: 8,
              shadowOpacity: 0.35,
            };
        set((state) => ({
          texts: [...state.texts, text],
          selectedTextId: id,
          selectedCell: null,
          selectedFreeImageId: null,
          selectedFrameId: null,
          selectedGradientId: null,
        }));
        return id;
      },
      updateText: (id, changes) =>
        set((state) => ({
          texts: state.texts.map((text) => text.id === id ? { ...text, ...changes } : text),
        })),
      setSelectedTextId: (selectedTextId) =>
        set((state) => ({
          selectedTextId,
          selectedGradientId: selectedTextId ? null : state.selectedGradientId,
          selectedCell: selectedTextId ? null : state.selectedCell,
          selectedFreeImageId: selectedTextId ? null : state.selectedFreeImageId,
          selectedFrameId: selectedTextId ? null : state.selectedFrameId,
        })),
      duplicateText: (id) =>
        set((state) => {
          const text = state.texts.find((element) => element.id === id);
          if (!text) return state;
          const duplicate = { ...text, id: crypto.randomUUID(), x: text.x + 24, y: text.y + 24 };
          return {
            texts: [...state.texts, duplicate],
            selectedTextId: duplicate.id,
            selectedCell: null,
            selectedFreeImageId: null,
            selectedFrameId: null,
          };
        }),
      deleteText: (id) =>
        set((state) => ({
          texts: state.texts.filter((text) => text.id !== id),
          selectedTextId: state.selectedTextId === id ? null : state.selectedTextId,
        })),
      setTextLayerOrder: (id, order) =>
        set((state) => {
          const text = state.texts.find((element) => element.id === id);
          if (!text) return state;
          const rest = state.texts.filter((element) => element.id !== id);
          return { texts: order === 'front' ? [...rest, text] : [text, ...rest] };
        }),
      addCellGradient: (selection) => {
        const id = crypto.randomUUID();
        const gradient: GradientOverlay = {
          id,
          target: {
            type: 'cell',
            slideIndex: selection.slideIndex,
            cellId: selection.cellId,
          },
          direction: 'bottom-up',
          opacity: 0.5,
          spread: 0.5,
          color: '#000000',
        };
        set((state) => ({
          gradients: [...state.gradients, gradient],
          selectedGradientId: id,
          selectedFreeImageId: null,
          selectedTextId: null,
        }));
        return id;
      },
      addSlideGradient: (slideIndex) => {
        const id = crypto.randomUUID();
        const gradient: GradientOverlay = {
          id,
          target: { type: 'slide', slideIndex },
          direction: 'bottom-up',
          opacity: 0.5,
          spread: 0.5,
          color: '#000000',
        };
        set((state) => ({
          gradients: [...state.gradients, gradient],
          selectedGradientId: id,
          selectedFreeImageId: null,
          selectedTextId: null,
        }));
        return id;
      },
      addFreeGradient: (geometry) => {
        const id = crypto.randomUUID();
        const gradient: GradientOverlay = {
          id,
          target: { type: 'free' },
          direction: 'bottom-up',
          opacity: 0.5,
          spread: 0.5,
          color: '#000000',
          geometry,
        };
        set((state) => ({
          gradients: [...state.gradients, gradient],
          selectedGradientId: id,
          selectedCell: null,
          selectedFreeImageId: null,
          selectedTextId: null,
        }));
        return id;
      },
      updateGradient: (id, changes) =>
        set((state) => ({
          gradients: state.gradients.map((gradient) =>
            gradient.id === id ? { ...gradient, ...changes } : gradient,
          ),
        })),
      duplicateGradient: (id) =>
        set((state) => {
          const gradient = state.gradients.find((item) => item.id === id);
          if (!gradient) return state;
          const duplicate = {
            ...gradient,
            id: crypto.randomUUID(),
            geometry: gradient.geometry
              ? { ...gradient.geometry, x: gradient.geometry.x + 24, y: gradient.geometry.y + 24 }
              : undefined,
          };
          return {
            gradients: [...state.gradients, duplicate],
            selectedGradientId: duplicate.id,
            selectedCell: null,
            selectedFreeImageId: null,
            selectedTextId: null,
          };
        }),
      setSelectedGradientId: (selectedGradientId) =>
        set((state) => ({
          selectedGradientId,
          selectedCell: selectedGradientId ? null : state.selectedCell,
          selectedFreeImageId: selectedGradientId ? null : state.selectedFreeImageId,
          selectedFrameId: selectedGradientId ? null : state.selectedFrameId,
          selectedTextId: selectedGradientId ? null : state.selectedTextId,
        })),
      deleteGradient: (id) =>
        set((state) => ({
          gradients: state.gradients.filter((gradient) => gradient.id !== id),
          selectedGradientId: state.selectedGradientId === id ? null : state.selectedGradientId,
        })),
      setGradientsVisible: (gradientsVisible) => set({ gradientsVisible }),
      };
    },
    {
      name: 'slide-studio-project-v1',
      version: 6,
      migrate: (persistedState, version) => {
        const persisted = persistedState as Partial<EditorState> & {
          slideNumberSettings?: Partial<SlideNumberSettings> & {
            hideOnLast?: boolean;
            positionX?: number;
          };
        };
        const previousNumberSettings: Partial<SlideNumberSettings> & {
          hideOnLast?: boolean;
          positionX?: number;
        } = { ...persisted.slideNumberSettings };
        delete previousNumberSettings.positionX;
        const {
          hideOnLast: legacyHideOnLast,
          ...persistedNumberSettings
        } = previousNumberSettings;

        const persistedDocForCheck = {
          backgrounds: persisted.backgrounds ?? [],
          backgroundImages: persisted.backgroundImages ?? [],
          backgroundGradients: persisted.backgroundGradients ?? [],
          layouts: persisted.layouts ?? {},
          freeImages: persisted.freeImages ?? [],
          texts: persisted.texts ?? [],
          gradients: persisted.gradients ?? [],
          backgroundCustomized: persisted.backgroundCustomized,
        };
        const untouchedLegacy = version < 6 && persistedDocForCheck.backgrounds.length > 0 && isUntouchedDefaultCanvas(persistedDocForCheck);
        const migratedBackgrounds = untouchedLegacy
          ? persistedDocForCheck.backgrounds.map(() => getDefaultBackgroundForTheme())
          : persisted.backgrounds;

        return {
          ...persisted,
          ...(migratedBackgrounds ? { backgrounds: migratedBackgrounds } : {}),
          backgroundCustomized: persisted.backgroundCustomized ?? !untouchedLegacy,
          canvasGuides: persisted.canvasGuides ?? [],
          slideNumberSettings: {
            ...DEFAULT_SLIDE_NUMBER_SETTINGS,
            ...persistedNumberSettings,
            margin:
              version < 3 && persistedNumberSettings.margin === 48
                ? DEFAULT_SLIDE_NUMBER_SETTINGS.margin
                : persistedNumberSettings.margin ??
                  DEFAULT_SLIDE_NUMBER_SETTINGS.margin,
            arrowLength:
              version < 2 && persistedNumberSettings.arrowLength === 112
                ? DEFAULT_SLIDE_NUMBER_SETTINGS.arrowLength
                : persistedNumberSettings.arrowLength ??
                  DEFAULT_SLIDE_NUMBER_SETTINGS.arrowLength,
            hideNumberOnLast:
              persistedNumberSettings.hideNumberOnLast ??
              legacyHideOnLast ??
              DEFAULT_SLIDE_NUMBER_SETTINGS.hideNumberOnLast,
            hideArrowOnLast:
              persistedNumberSettings.hideArrowOnLast ??
              legacyHideOnLast ??
              DEFAULT_SLIDE_NUMBER_SETTINGS.hideArrowOnLast,
          },
        } as EditorState;
      },
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<EditorState> & {
          slideNumberSettings?: Partial<SlideNumberSettings> & {
            hideOnLast?: boolean;
            positionX?: number;
          };
        };
        const previousNumberSettings: Partial<SlideNumberSettings> & {
          hideOnLast?: boolean;
          positionX?: number;
        } = { ...persisted.slideNumberSettings };
        delete previousNumberSettings.positionX;
        const {
          hideOnLast: legacyHideOnLast,
          ...persistedNumberSettings
        } = previousNumberSettings;

        return {
          ...currentState,
          ...persisted,
          creativeFrames: persisted.creativeFrames ?? [],
          canvasGuides: persisted.canvasGuides ?? [],
          backgroundImages: Array.from(
            { length: persisted.backgrounds?.length ?? currentState.backgrounds.length },
            (_, index) => persisted.backgroundImages?.[index] ?? null,
          ),
          backgroundGradients: Array.from(
            { length: persisted.backgrounds?.length ?? currentState.backgrounds.length },
            (_, index) => persisted.backgroundGradients?.[index] ?? null,
          ),
          history: { canUndo: false, canRedo: false },
          slideNumberSettings: {
            ...DEFAULT_SLIDE_NUMBER_SETTINGS,
            ...persistedNumberSettings,
            hideNumberOnLast:
              persistedNumberSettings.hideNumberOnLast ??
              legacyHideOnLast ??
              DEFAULT_SLIDE_NUMBER_SETTINGS.hideNumberOnLast,
            hideArrowOnLast:
              persistedNumberSettings.hideArrowOnLast ??
              legacyHideOnLast ??
              DEFAULT_SLIDE_NUMBER_SETTINGS.hideArrowOnLast,
          },
        };
      },
    },
  ),
);

export function getCurrentEditorDocument(): EditorDocument {
  return documentFromState(useEditorStore.getState());
}
