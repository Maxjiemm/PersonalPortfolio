import { useCallback, useEffect, useRef } from 'react';
import Konva from 'konva';
import { Group, Text as KonvaText, Transformer } from 'react-konva';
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

interface TextNodeProps {
  element: TextElement;
  editing: boolean;
  onSelect: (id: string) => void;
  onEdit: (id: string, geometry: TextEditGeometry) => void;
  onUpdate: (id: string, changes: Partial<Omit<TextElement, 'id'>>) => void;
  onDrag: (id: string, node: Konva.Text) => void;
  onDragEnd: (id: string, node: Konva.Text) => void;
  setNode: (id: string, node: Konva.Text | null) => void;
}

function TextNodeView({
  element,
  editing,
  onSelect,
  onEdit,
  onUpdate,
  onDrag,
  onDragEnd,
  setNode,
}: TextNodeProps) {
  const setTextNode = useCallback(
    (node: Konva.Text | null) => setNode(element.id, node),
    [element.id, setNode],
  );
  const displayText = element.uppercase ? element.text.toUpperCase() : element.text;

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
      onTransform={(event) => {
        // Convert the stretch into a real width while dragging, so the text keeps its
        // size and simply re-wraps onto more or fewer lines.
        const node = event.target as Konva.Text;
        node.setAttrs({
          width: Math.max(80, node.width() * node.scaleX()),
          scaleX: 1,
          scaleY: 1,
        });
      }}
      onTransformEnd={(event) => {
        const node = event.target as Konva.Text;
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
  const textNodes = useRef(new Map<string, Konva.Text>());

  useEffect(() => {
    const node = selectedId && selectedId !== editingId
      ? textNodes.current.get(selectedId)
      : undefined;
    transformerRef.current?.nodes(node ? [node] : []);
    transformerRef.current?.getLayer()?.batchDraw();
  }, [editingId, selectedId]);

  const setNode = useCallback((id: string, node: Konva.Text | null) => {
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

  const handleDrag = (id: string, node: Konva.Text) => {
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
          onSelect={onSelect}
          onEdit={onEdit}
          onUpdate={onUpdate}
          onDrag={handleDrag}
          onDragEnd={(id, node) => {
            onUpdate(id, { x: node.x(), y: node.y() });
            onSnapGuidesChange([]);
          }}
          setNode={setNode}
        />
      ))}
      <Transformer
        id="text-transformer"
        ref={transformerRef}
        enabledAnchors={['middle-left', 'middle-right']}
        keepRatio={false}
        flipEnabled={false}
        anchorSize={11}
        anchorCornerRadius={6}
        anchorStrokeWidth={1.5}
        borderStrokeWidth={1.5}
        rotateAnchorOffset={24}
        borderStroke="#5bbbd1"
        anchorStroke="#5bbbd1"
        anchorFill="#ffffff"
        boundBoxFunc={(oldBox, nextBox) => nextBox.width < 80 * scale ? oldBox : nextBox}
      />
    </Group>
  );
}
