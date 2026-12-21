import { useCallback, useEffect, useRef } from 'react';
import Konva from 'konva';
import { Circle, Group, Line, Rect, Text as KonvaText, Transformer } from 'react-konva';
import type { FreeImage, SlideLayout, TextElement } from '../store/editorStore';
import { ensureFontLoaded } from '../utils/fontLoader';
import { getCellBounds } from '../utils/layoutGeometry';
import { snapRectangle, type SnapGuide, type SnapRectangle } from '../utils/snapGuides';

export interface TextEditGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

interface TextLayerProps {
  elements: TextElement[];
  layouts: Record<number, SlideLayout>;
  freeImages: FreeImage[];
  selectedId: string | null;
  editingId: string | null;
  scale: number;
  slideCount: number;
  slideWidth: number;
  slideHeight: number;
  snapEnabled: boolean;
  manualGuides: SnapGuide[];
  onSelect: (id: string) => void;
  onUpdate: (id: string, changes: Partial<Omit<TextElement, 'id'>>) => void;
  onEdit: (id: string, geometry: TextEditGeometry) => void;
  onSnapGuidesChange: (guides: SnapGuide[]) => void;
}

const MIN_TEXT_FONT_SIZE = 16;
const MAX_TEXT_FONT_SIZE = 220;
const CORNER_ANCHORS = new Set(['top-left', 'top-right', 'bottom-left', 'bottom-right']);

interface TextTransformSession {
  anchor: string | null;
  startFontSize: number;
  startWidth: number;
}

interface TextNodeProps {
  element: TextElement;
  editing: boolean;
  selected: boolean;
  scale: number;
  onSelect: (id: string) => void;
  onEdit: (id: string, geometry: TextEditGeometry) => void;
  onUpdate: (id: string, changes: Partial<Omit<TextElement, 'id'>>) => void;
  onDrag: (id: string, node: Konva.Node) => void;
  onDragEnd: (id: string, node: Konva.Node) => void;
  getActiveAnchor: () => string | null;
  onTransformStart: (session: TextTransformSession) => void;
  onTransformFinish: () => void;
  setNode: (id: string, node: Konva.Node | null) => void;
}

function TextNodeView({
  element,
  editing,
  selected,
  scale,
  onSelect,
  onEdit,
  onUpdate,
  onDrag,
  onDragEnd,
  getActiveAnchor,
  onTransformStart,
  onTransformFinish,
  setNode,
}: TextNodeProps) {
  const transformSessionRef = useRef<TextTransformSession | null>(null);
  const setTextNode = useCallback(
    (node: Konva.Node | null) => setNode(element.id, node),
    [element.id, setNode],
  );
  const displayText = element.uppercase ? element.text.toUpperCase() : element.text;
  const isMinecraft = element.tagStyle === 'minecraft';

  useEffect(() => {
    let active = true;
    void ensureFontLoaded(element.fontFamily, element.fontWeight).then(() => {
      if (!active) return;
      const stage = Konva.stages.find((candidate) => candidate.findOne(`#text-${element.id}`));
      const node = stage?.findOne(`#text-${element.id}`);
      node?.getLayer()?.batchDraw();
    });
    return () => {
      active = false;
    };
  }, [element.fontFamily, element.fontWeight, element.id]);

  if (isMinecraft) {
    const yawDeg = element.perspectiveYaw ?? 0;
    const pitchDeg = element.perspectivePitch ?? 0;
    const yawRad = (yawDeg * Math.PI) / 180;
    const pitchRad = (pitchDeg * Math.PI) / 180;
    const padX = Math.max(8, Math.round(element.fontSize * 0.28));
    const padY = Math.max(4, Math.round(element.fontSize * 0.16));
    const boxHeight = Math.round(element.fontSize * element.lineHeight + padY * 2);
    const boxWidth = Math.max(80, element.width);
    const shadowOffset = Math.max(2, Math.round(element.fontSize * 0.085));
    const perspScaleX = Math.max(0.35, Math.cos(yawRad));
    const perspScaleY = Math.max(0.45, Math.cos(pitchRad));
    const perspSkewY = Math.sin(yawRad) * 0.36;
    const perspSkewX = -Math.sin(pitchRad) * 0.32;

    const handleBaseX = boxWidth / 2;
    const handleBaseY = -Math.max(54 / scale, 38);
    const handleOffsetX = (yawDeg / 60) * (76 / scale);
    const handleOffsetY = -(pitchDeg / 45) * (46 / scale);

    return (
      <Group
        ref={setTextNode}
        id={`text-${element.id}`}
        x={element.x}
        y={element.y}
        width={boxWidth}
        height={boxHeight}
        rotation={element.rotation}
        draggable={!editing}
        visible={!editing}
        onClick={() => onSelect(element.id)}
        onTap={() => onSelect(element.id)}
        onDblClick={(event) => {
          const node = event.currentTarget;
          onSelect(element.id);
          onEdit(element.id, {
            x: node.x(),
            y: node.y(),
            width: boxWidth,
            height: boxHeight,
            rotation: node.rotation(),
          });
        }}
        onDblTap={(event) => {
          const node = event.currentTarget;
          onSelect(element.id);
          onEdit(element.id, {
            x: node.x(),
            y: node.y(),
            width: boxWidth,
            height: boxHeight,
            rotation: node.rotation(),
          });
        }}
        onDragMove={(event) => onDrag(element.id, event.currentTarget)}
        onDragEnd={(event) => onDragEnd(element.id, event.currentTarget)}
        onTransformStart={() => {
          const session: TextTransformSession = {
            anchor: getActiveAnchor(),
            startFontSize: element.fontSize,
            startWidth: element.width,
          };
          transformSessionRef.current = session;
          onTransformStart(session);
        }}
        onTransformEnd={(event) => {
          const node = event.currentTarget;
          const session = transformSessionRef.current;
          const anchor = session?.anchor ?? getActiveAnchor();
          transformSessionRef.current = null;
          onTransformFinish();

          if (anchor && CORNER_ANCHORS.has(anchor)) {
            const startFontSize = session?.startFontSize ?? element.fontSize;
            const startWidth = session?.startWidth ?? element.width;
            const rawScale = Math.max(Math.abs(node.scaleX()), Math.abs(node.scaleY()));
            const nextFontSize = Math.round(
              Math.max(MIN_TEXT_FONT_SIZE, Math.min(MAX_TEXT_FONT_SIZE, startFontSize * rawScale)),
            );
            const effectiveRatio = nextFontSize / Math.max(1, startFontSize);
            const nextWidth = Math.max(80, Math.round(startWidth * effectiveRatio));
            node.scaleX(1);
            node.scaleY(1);
            onUpdate(element.id, {
              x: node.x(),
              y: node.y(),
              width: nextWidth,
              fontSize: nextFontSize,
              rotation: node.rotation(),
            });
            return;
          }

          const nextWidth = Math.max(80, Math.round(boxWidth * Math.abs(node.scaleX())));
          node.scaleX(1);
          node.scaleY(1);
          onUpdate(element.id, {
            x: node.x(),
            y: node.y(),
            width: nextWidth,
            rotation: node.rotation(),
          });
        }}
        listening
      >
        {/* 3D Perspective-projected Minecraft nametag */}
        <Group
          x={boxWidth / 2}
          y={boxHeight / 2}
          offsetX={boxWidth / 2}
          offsetY={boxHeight / 2}
          scaleX={perspScaleX}
          scaleY={perspScaleY}
          skewX={perspSkewX}
          skewY={perspSkewY}
        >
          <Rect
            width={boxWidth}
            height={boxHeight}
            fill="rgba(0, 0, 0, 0.25)"
            cornerRadius={0}
          />
          <KonvaText
            x={padX}
            y={padY}
            width={Math.max(20, boxWidth - padX * 2)}
            height={boxHeight - padY * 2}
            text={displayText}
            fontFamily={element.fontFamily}
            fontSize={element.fontSize}
            fontStyle={String(element.fontWeight)}
            fill={element.fill}
            align={element.align}
            verticalAlign="middle"
            letterSpacing={element.letterSpacing}
            lineHeight={element.lineHeight}
            opacity={element.opacity}
            shadowColor="#3f3f3f"
            shadowBlur={0}
            shadowOpacity={0.95}
            shadowOffsetX={shadowOffset}
            shadowOffsetY={shadowOffset}
            wrap="word"
            perfectDrawEnabled={false}
          />
        </Group>

        {/* Interactive 3D Perspective Handle (hidden on export) */}
        {selected && !editing && (
          <Group id="minecraft-perspective-handle">
            <Line
              points={[boxWidth / 2, 0, handleBaseX + handleOffsetX, handleBaseY + handleOffsetY]}
              stroke="#4ade80"
              strokeWidth={1.5 / scale}
              dash={[4 / scale, 4 / scale]}
              listening={false}
            />
            <Circle
              x={handleBaseX + handleOffsetX}
              y={handleBaseY + handleOffsetY}
              radius={8 / scale}
              fill="#4ade80"
              stroke="#0f172a"
              strokeWidth={1.5 / scale}
              draggable
              onClick={(event) => { event.cancelBubble = true; }}
              onTap={(event) => { event.cancelBubble = true; }}
              onDragStart={(event) => { event.cancelBubble = true; }}
              onDragMove={(event) => {
                event.cancelBubble = true;
                const handle = event.target;
                const dx = handle.x() - handleBaseX;
                const dy = handle.y() - handleBaseY;
                const nextYaw = Math.max(-60, Math.min(60, Math.round((dx / (76 / scale)) * 60)));
                const nextPitch = Math.max(-45, Math.min(45, Math.round((-dy / (46 / scale)) * 45)));
                onUpdate(element.id, { perspectiveYaw: nextYaw, perspectivePitch: nextPitch });
              }}
              onDragEnd={(event) => {
                event.cancelBubble = true;
              }}
            />
          </Group>
        )}
      </Group>
    );
  }

  return (
    <KonvaText
      ref={setTextNode}
      id={`text-${element.id}`}
      x={element.x}
      y={element.y}
      width={element.width}
      text={displayText}
      fontFamily={element.fontFamily}
      fontSize={element.fontSize}
      fontStyle={String(element.fontWeight)}
      fill={element.fill}
      align={element.align}
      letterSpacing={element.letterSpacing}
      lineHeight={element.lineHeight}
      opacity={element.opacity}
      rotation={element.rotation}
      shadowColor="#000000"
      shadowBlur={element.shadow ? element.shadowBlur : 0}
      shadowOpacity={element.shadow ? element.shadowOpacity : 0}
      shadowOffsetY={element.shadow ? element.shadowBlur / 3 : 0}
      padding={0}
      wrap="word"
      draggable={!editing}
      visible={!editing}
      onClick={() => {
        onSelect(element.id);
      }}
      onTap={() => {
        onSelect(element.id);
      }}
      onDblClick={(event) => {
        const node = event.target as Konva.Text;
        onSelect(element.id);
        onEdit(element.id, {
          x: node.x(),
          y: node.y(),
          width: node.width(),
          height: node.height(),
          rotation: node.rotation(),
        });
      }}
      onDblTap={(event) => {
        const node = event.target as Konva.Text;
        onSelect(element.id);
        onEdit(element.id, {
          x: node.x(),
          y: node.y(),
          width: node.width(),
          height: node.height(),
          rotation: node.rotation(),
        });
      }}
      onDragMove={(event) => onDrag(element.id, event.target as Konva.Text)}
      onDragEnd={(event) => onDragEnd(element.id, event.target as Konva.Text)}
      onTransformStart={() => {
        const session: TextTransformSession = {
          anchor: getActiveAnchor(),
          startFontSize: element.fontSize,
          startWidth: element.width,
        };
        transformSessionRef.current = session;
        onTransformStart(session);
      }}
      onTransform={(event) => {
        const node = event.target as Konva.Text;
        const anchor = transformSessionRef.current?.anchor ?? getActiveAnchor();
        if (anchor && CORNER_ANCHORS.has(anchor)) {
          // Keep uniform scaleX/scaleY during corner drag for smooth, anchor-locked resizing;
          // baked cleanly into fontSize + width on transformEnd.
          return;
        }
        // Side handle resize: convert the horizontal stretch into a real width while dragging,
        // so the text keeps its font size and simply re-wraps onto more or fewer lines.
        node.setAttrs({
          width: Math.max(80, node.width() * node.scaleX()),
          scaleX: 1,
          scaleY: 1,
        });
      }}
      onTransformEnd={(event) => {
        const node = event.target as Konva.Text;
        const session = transformSessionRef.current;
        const anchor = session?.anchor ?? getActiveAnchor();
        transformSessionRef.current = null;
        onTransformFinish();

        if (anchor && CORNER_ANCHORS.has(anchor)) {
          const startFontSize = session?.startFontSize ?? element.fontSize;
          const startWidth = session?.startWidth ?? element.width;
          const rawScale = Math.max(Math.abs(node.scaleX()), Math.abs(node.scaleY()));
          const nextFontSize = Math.round(
            Math.max(MIN_TEXT_FONT_SIZE, Math.min(MAX_TEXT_FONT_SIZE, startFontSize * rawScale)),
          );
          const effectiveRatio = nextFontSize / Math.max(1, startFontSize);
          const nextWidth = Math.max(80, Math.round(startWidth * effectiveRatio));
          node.setAttrs({
            scaleX: 1,
            scaleY: 1,
            fontSize: nextFontSize,
            width: nextWidth,
          });
          onUpdate(element.id, {
            x: node.x(),
            y: node.y(),
            width: nextWidth,
            fontSize: nextFontSize,
            rotation: node.rotation(),
          });
          return;
        }

        const width = Math.max(80, node.width() * node.scaleX());
        node.scaleX(1);
        node.scaleY(1);
        node.width(width);
        onUpdate(element.id, {
          x: node.x(),
          y: node.y(),
          width,
          rotation: node.rotation(),
        });
      }}
      listening
      perfectDrawEnabled={false}
    />
  );
}

export function TextLayer({
  elements,
  layouts,
  freeImages,
  selectedId,
  editingId,
  scale,
  slideCount,
  slideWidth,
  slideHeight,
  snapEnabled,
  manualGuides,
  onSelect,
  onUpdate,
  onEdit,
  onSnapGuidesChange,
}: TextLayerProps) {
  const transformerRef = useRef<Konva.Transformer>(null);
  const textNodes = useRef(new Map<string, Konva.Node>());
  const activeTransformRef = useRef<TextTransformSession | null>(null);

  useEffect(() => {
    const node = selectedId && selectedId !== editingId
      ? textNodes.current.get(selectedId)
      : undefined;
    transformerRef.current?.nodes(node ? [node] : []);
    transformerRef.current?.forceUpdate();
    transformerRef.current?.getLayer()?.batchDraw();
  }, [editingId, selectedId, elements]);

  const setNode = useCallback((id: string, node: Konva.Node | null) => {
    if (node) textNodes.current.set(id, node);
    else textNodes.current.delete(id);
  }, []);

  const getOtherRectangles = (movingId: string): SnapRectangle[] => {
    const otherText = elements
      .filter((element) => element.id !== movingId)
      .map((element) => {
        const node = textNodes.current.get(element.id);
        return {
          x: element.x,
          y: element.y,
          width: node?.width() ?? element.width,
          height: node?.height() ?? Math.max(element.fontSize * element.lineHeight, 1),
        };
      });
    const imageRectangles = freeImages.map((image) => ({
      x: image.x,
      y: image.y,
      width: image.width,
      height: image.height,
    }));
    const cellRectangles = Object.entries(layouts).flatMap(([startString, layout]) => {
      const start = Number(startString);
      const layoutWidth = slideWidth * (layout.span ?? 1);
      return layout.cells.map((cell) => {
        const bounds = getCellBounds(cell, layoutWidth, slideHeight, layout, slideWidth);
        return {
          x: start * slideWidth + bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
        };
      });
    });
    return [...otherText, ...imageRectangles, ...cellRectangles];
  };

  const handleDrag = (id: string, node: Konva.Node) => {
    if (!snapEnabled) {
      onUpdate(id, { x: node.x(), y: node.y() });
      onSnapGuidesChange([]);
      return;
    }
    const snapped = snapRectangle(
      { x: node.x(), y: node.y(), width: node.width(), height: node.height() },
      getOtherRectangles(id),
      slideCount,
      slideWidth,
      slideHeight,
      30,
      10 / scale,
      manualGuides,
    );
    node.position({ x: snapped.x, y: snapped.y });
    onUpdate(id, { x: snapped.x, y: snapped.y });
    onSnapGuidesChange(snapped.guides);
    node.getLayer()?.batchDraw();
  };

  return (
    <Group>
      {elements.map((element) => (
        <TextNodeView
          key={element.id}
          element={element}
          editing={editingId === element.id}
          selected={selectedId === element.id}
          scale={scale}
          onSelect={onSelect}
          onEdit={onEdit}
          onUpdate={onUpdate}
          onDrag={handleDrag}
          onDragEnd={(id, node) => {
            onUpdate(id, { x: node.x(), y: node.y() });
            onSnapGuidesChange([]);
          }}
          getActiveAnchor={() => transformerRef.current?.getActiveAnchor() ?? null}
          onTransformStart={(session) => {
            activeTransformRef.current = session;
          }}
          onTransformFinish={() => {
            activeTransformRef.current = null;
          }}
          setNode={setNode}
        />
      ))}
      <Transformer
        id="text-transformer"
        ref={transformerRef}
        enabledAnchors={['top-left', 'top-right', 'bottom-left', 'bottom-right', 'middle-left', 'middle-right']}
        keepRatio
        flipEnabled={false}
        anchorSize={11}
        anchorCornerRadius={6}
        anchorStrokeWidth={1.5}
        borderStrokeWidth={1.5}
        rotateAnchorOffset={24}
        borderStroke="#5bbbd1"
        anchorStroke="#5bbbd1"
        anchorFill="#ffffff"
        boundBoxFunc={(oldBox, nextBox) => {
          if (nextBox.width < 80 * scale) return oldBox;
          const anchor = activeTransformRef.current?.anchor ?? transformerRef.current?.getActiveAnchor();
          if (anchor && CORNER_ANCHORS.has(anchor)) {
            if (nextBox.height < MIN_TEXT_FONT_SIZE * scale) return oldBox;
            const session = activeTransformRef.current;
            if (session && session.startWidth > 0) {
              const ratio = nextBox.width / (session.startWidth * scale);
              const projectedFontSize = session.startFontSize * ratio;
              if (projectedFontSize < MIN_TEXT_FONT_SIZE || projectedFontSize > MAX_TEXT_FONT_SIZE) {
                return oldBox;
              }
            }
          }
          return nextBox;
        }}
      />
    </Group>
  );
}
