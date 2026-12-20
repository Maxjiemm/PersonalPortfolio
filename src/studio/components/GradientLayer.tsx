import { useCallback, useEffect, useRef, useState } from 'react';
import Konva from 'konva';
import { Group, Rect, Transformer } from 'react-konva';
import type {
  GradientGeometry,
  GradientOverlay,
  SlideLayout,
} from '../store/editorStore';
import { getCellBounds } from '../utils/layoutGeometry';

interface GradientLayerProps {
  gradients: GradientOverlay[];
  layouts: Record<number, SlideLayout>;
  visible: boolean;
  selectedId: string | null;
  scale: number;
  slideWidth: number;
  slideHeight: number;
  onSelect: (gradient: GradientOverlay) => void;
  onUpdate: (
    id: string,
    changes: Partial<Pick<GradientOverlay, 'geometry'>>,
  ) => void;
}

interface GradientBounds extends GradientGeometry {
  radius: number;
}

interface GradientShapeProps {
  id: string;
  bounds: GradientBounds;
  fill?: string;
  gradientStart: Konva.Vector2d;
  gradientEnd: Konva.Vector2d;
  stops?: Array<number | string>;
  isFree: boolean;
  isSelected: boolean;
  onSelect: () => void;
  onUpdate: (changes: Partial<Pick<GradientOverlay, 'geometry'>>) => void;
  setNode: (id: string, node: Konva.Rect | null) => void;
}

function colorStops(color: string, opacity: number): Array<number | string> {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) {
    throw new Error(`Gradient color "${color}" is not a six-digit hex color.`);
  }
  const value = Number.parseInt(match[1], 16);
  const red = (value >> 16) & 0xff;
  const green = (value >> 8) & 0xff;
  const blue = value & 0xff;
  const stops: Array<number | string> = [];

  for (let index = 0; index <= 10; index += 1) {
    const position = index / 10;
    const eased = position * position * (3 - 2 * position);
    const alpha = opacity * (1 - eased);
    stops.push(position, `rgba(${red},${green},${blue},${alpha})`);
  }
  return stops;
}

function GradientShape({
  id,
  bounds,
  fill,
  gradientStart,
  gradientEnd,
  stops,
  isFree,
  isSelected,
  onSelect,
  onUpdate,
  setNode,
}: GradientShapeProps) {
  const setGradientNode = useCallback(
    (node: Konva.Rect | null) => setNode(id, node),
    [id, setNode],
  );

  return (
    <Rect
      ref={setGradientNode}
      x={bounds.x}
      y={bounds.y}
      width={bounds.width}
      height={bounds.height}
      cornerRadius={bounds.radius}
      fill={fill}
      fillPriority={stops ? 'linear-gradient' : 'color'}
      fillLinearGradientStartPoint={gradientStart}
      fillLinearGradientEndPoint={gradientEnd}
      fillLinearGradientColorStops={stops}
      draggable={isFree && isSelected}
      listening={isFree && isSelected}
      onClick={(event) => {
        event.cancelBubble = true;
        onSelect();
      }}
      onTap={(event) => {
        event.cancelBubble = true;
        onSelect();
      }}
      onDragEnd={(event) => {
        onUpdate({
          geometry: {
            x: event.target.x(),
            y: event.target.y(),
            width: bounds.width,
            height: bounds.height,
          },
        });
      }}
      onTransformEnd={(event) => {
        const node = event.target as Konva.Rect;
        const geometry = {
          x: node.x(),
          y: node.y(),
          width: Math.max(80, node.width() * node.scaleX()),
          height: Math.max(80, node.height() * node.scaleY()),
        };
        node.scaleX(1);
        node.scaleY(1);
        onUpdate({ geometry });
      }}
      perfectDrawEnabled={false}
    />
  );
}

function rgbaColor(color: string, opacity: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) {
    throw new Error(`Gradient color "${color}" is not a six-digit hex color.`);
  }
  const value = Number.parseInt(match[1], 16);
  return `rgba(${(value >> 16) & 0xff},${(value >> 8) & 0xff},${value & 0xff},${opacity})`;
}

function getGradientBounds(
  gradient: GradientOverlay,
  layouts: Record<number, SlideLayout>,
  slideWidth: number,
  slideHeight: number,
): GradientBounds | null {
  const target = gradient.target;
  if (target.type === 'free') {
    return gradient.geometry
      ? { ...gradient.geometry, radius: 0 }
      : null;
  }

  if (target.type === 'slide') {
    return {
      x: target.slideIndex * slideWidth,
      y: 0,
      width: slideWidth,
      height: slideHeight,
      radius: 0,
    };
  }

  const layout = layouts[target.slideIndex];
  const cell = layout?.cells.find((candidate) => candidate.id === target.cellId);
  if (!layout || !cell) return null;

  const bounds = getCellBounds(
    cell,
    slideWidth * (layout.span ?? 1),
    slideHeight,
    layout,
    slideWidth,
  );
  return {
    x: target.slideIndex * slideWidth + bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    radius: bounds.radius,
  };
}

function getVector(
  direction: GradientOverlay['direction'],
  width: number,
  height: number,
  spread: number,
): { start: Konva.Vector2d; end: Konva.Vector2d } {
  switch (direction) {
    case 'top-down':
      return { start: { x: 0, y: 0 }, end: { x: 0, y: height * spread } };
    case 'left-to-right':
      return { start: { x: 0, y: 0 }, end: { x: width * spread, y: 0 } };
    case 'right-to-left':
      return { start: { x: width, y: 0 }, end: { x: width * (1 - spread), y: 0 } };
    case 'bottom-up':
      return { start: { x: 0, y: height }, end: { x: 0, y: height * (1 - spread) } };
    case 'full-dim':
      return { start: { x: 0, y: 0 }, end: { x: width, y: height } };
  }
}

export function GradientLayer({
  gradients,
  layouts,
  visible,
  selectedId,
  scale,
  slideWidth,
  slideHeight,
  onSelect,
  onUpdate,
}: GradientLayerProps) {
  const transformerRef = useRef<Konva.Transformer>(null);
  const gradientNodes = useRef(new Map<string, Konva.Rect>());
  const [nodeRevision, setNodeRevision] = useState(0);

  useEffect(() => {
    const selected = gradients.find((gradient) => gradient.id === selectedId);
    const node = selected?.target.type === 'free'
      ? gradientNodes.current.get(selected.id)
      : undefined;
    transformerRef.current?.nodes(node ? [node] : []);
    transformerRef.current?.getLayer()?.batchDraw();
  }, [gradients, nodeRevision, selectedId, visible]);

  const setNode = useCallback((id: string, node: Konva.Rect | null) => {
    if (node) {
      gradientNodes.current.set(id, node);
      setNodeRevision((revision) => revision + 1);
    } else {
      gradientNodes.current.delete(id);
    }
  }, []);

  if (!visible) return null;

  return (
    <Group>
      {gradients.map((gradient) => {
        const bounds = getGradientBounds(gradient, layouts, slideWidth, slideHeight);
        if (!bounds) return null;
        const isSelected = gradient.id === selectedId;
        const isFree = gradient.target.type === 'free';
        const vector = getVector(
          gradient.direction,
          bounds.width,
          bounds.height,
          Math.max(0.05, Math.min(1, gradient.spread)),
        );
        const fill = gradient.direction === 'full-dim'
          ? rgbaColor(gradient.color, gradient.opacity)
          : undefined;
        const stops = gradient.direction === 'full-dim'
          ? undefined
          : colorStops(gradient.color, gradient.opacity);

        return (
          <Group key={gradient.id}>
            <GradientShape
              id={gradient.id}
              bounds={bounds}
              fill={fill}
              gradientStart={vector.start}
              gradientEnd={vector.end}
              stops={stops}
              isFree={isFree}
              isSelected={isSelected}
              onSelect={() => onSelect(gradient)}
              onUpdate={(changes) => onUpdate(gradient.id, changes)}
              setNode={setNode}
            />
            {isSelected && !isFree && (
              <Rect
                id="gradient-selection-outline"
                x={bounds.x}
                y={bounds.y}
                width={bounds.width}
                height={bounds.height}
                cornerRadius={bounds.radius}
                stroke="#5bbbd1"
                strokeWidth={4 / scale}
                dash={[14 / scale, 10 / scale]}
                listening={false}
              />
            )}
          </Group>
        );
      })}
      <Transformer
        id="gradient-transformer"
        ref={transformerRef}
        keepRatio={false}
        flipEnabled={false}
        anchorSize={11}
        anchorCornerRadius={6}
        anchorStrokeWidth={1.5}
        borderStrokeWidth={1.5}
        rotateEnabled={false}
        borderStroke="#5bbbd1"
        anchorStroke="#5bbbd1"
        anchorFill="#ffffff"
      />
    </Group>
  );
}
