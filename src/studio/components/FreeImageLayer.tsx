import { useCallback, useEffect, useRef, useState } from 'react';
import Konva from 'konva';
import { Group, Image as KonvaImage, Transformer } from 'react-konva';
import type { FreeImage } from '../store/editorStore';
import type { SlideLayout, TextElement } from '../store/editorStore';
import { getCellBounds } from '../utils/layoutGeometry';
import { snapRectangle, type SnapGuide, type SnapRectangle } from '../utils/snapGuides';
import type { PhotoAsset } from './PhotoTray';
import { useImageElement } from './useImageElement';

interface FreeImageLayerProps {
  images: FreeImage[];
  photosById: Map<string, PhotoAsset>;
  selectedImageId: string | null;
  scale: number;
  snapEnabled: boolean;
  manualGuides: SnapGuide[];
  texts: TextElement[];
  layouts: Record<number, SlideLayout>;
  slideCount: number;
  slideWidth: number;
  slideHeight: number;
  onSelect: (id: string) => void;
  onUpdate: (id: string, transform: Partial<Omit<FreeImage, 'id' | 'imageId'>>) => void;
  onSnapGuidesChange: (guides: SnapGuide[]) => void;
}

interface FreeImageNodeProps {
  image: FreeImage;
  photo: PhotoAsset;
  onSelect: (id: string) => void;
  onDrag: (id: string, node: Konva.Image) => void;
  onDragEnd: () => void;
  onUpdate: (id: string, transform: Partial<Omit<FreeImage, 'id' | 'imageId'>>) => void;
  setNode: (id: string, node: Konva.Image | null) => void;
}

function FreeImageNode({
  image,
  photo,
  onSelect,
  onDrag,
  onDragEnd,
  onUpdate,
  setNode,
}: FreeImageNodeProps) {
  const htmlImage = useImageElement(photo.url);
  const setImageNode = useCallback(
    (node: Konva.Image | null) => setNode(image.id, node),
    [image.id, setNode],
  );

  return htmlImage ? (
    <KonvaImage
      ref={setImageNode}
      image={htmlImage}
      x={image.x}
      y={image.y}
      width={image.width}
      height={image.height}
      rotation={image.rotation}
      draggable
      onClick={() => {
        onSelect(image.id);
      }}
      onTap={() => {
        onSelect(image.id);
      }}
      onDragMove={(event) => onDrag(image.id, event.target as Konva.Image)}
      onDragEnd={(event) => {
        onUpdate(image.id, { x: event.target.x(), y: event.target.y() });
        onDragEnd();
      }}
      onTransformEnd={(event) => {
        const node = event.target as Konva.Image;
        const width = Math.max(80, node.width() * node.scaleX());
        const height = Math.max(80, node.height() * node.scaleY());
        const rotation = node.rotation();
        node.scaleX(1);
        node.scaleY(1);
        onUpdate(image.id, {
          x: node.x(),
          y: node.y(),
          width,
          height,
          rotation,
        });
      }}
      listening
      perfectDrawEnabled={false}
    />
  ) : null;
}

export function FreeImageLayer({
  images,
  photosById,
  selectedImageId,
  scale,
  snapEnabled,
  manualGuides,
  texts,
  layouts,
  slideCount,
  slideWidth,
  slideHeight,
  onSelect,
  onUpdate,
  onSnapGuidesChange,
}: FreeImageLayerProps) {
  const transformerRef = useRef<Konva.Transformer>(null);
  const imageNodes = useRef(new Map<string, Konva.Image>());
  const [nodeRevision, setNodeRevision] = useState(0);

  useEffect(() => {
    const node = selectedImageId ? imageNodes.current.get(selectedImageId) : undefined;
    transformerRef.current?.nodes(node ? [node] : []);
    transformerRef.current?.getLayer()?.batchDraw();
  }, [images, nodeRevision, selectedImageId]);

  const setNode = useCallback((id: string, node: Konva.Image | null) => {
    if (node) {
      imageNodes.current.set(id, node);
      setNodeRevision((revision) => revision + 1);
    } else {
      imageNodes.current.delete(id);
    }
  }, []);
  const getOtherRectangles = (movingId: string): SnapRectangle[] => {
    const textRectangles = texts.map((text) => ({
      x: text.x,
      y: text.y,
      width: text.width,
      height: Math.max(text.fontSize * text.lineHeight, 1),
    }));
    const imageRectangles = images
      .filter((image) => image.id !== movingId)
      .map(({ x, y, width, height }) => ({ x, y, width, height }));
    const cellRectangles = Object.entries(layouts).flatMap(([startText, layout]) => {
      const start = Number(startText);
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
    return [...textRectangles, ...imageRectangles, ...cellRectangles];
  };
  const handleDrag = (id: string, node: Konva.Image) => {
    if (!snapEnabled) {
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
      {images.map((image) => {
        const photo = photosById.get(image.imageId);
        return photo ? (
          <FreeImageNode
            key={image.id}
            image={image}
            photo={photo}
            onSelect={onSelect}
            onDrag={handleDrag}
            onDragEnd={() => onSnapGuidesChange([])}
            onUpdate={onUpdate}
            setNode={setNode}
          />
        ) : null;
      })}
      <Transformer
        id="free-image-transformer"
        ref={transformerRef}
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
      />
    </Group>
  );
}
