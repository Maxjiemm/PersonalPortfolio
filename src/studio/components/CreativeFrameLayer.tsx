import { useCallback, useEffect, useRef, useState } from 'react';
import Konva from 'konva';
import {
  Circle,
  Group,
  Image as KonvaImage,
  Line,
  Path,
  Rect,
  Text,
  Transformer,
} from 'react-konva';
import type { CreativeFrame, FreeImage, SlideLayout, TextElement } from '../store/editorStore';
import { getCreativeFrameDefinition } from '../templates/creativeFrames';
import { getCellBounds } from '../utils/layoutGeometry';
import { snapRectangle, type SnapGuide, type SnapRectangle } from '../utils/snapGuides';
import type { PhotoAsset } from './PhotoTray';
import { useImageElement } from './useImageElement';

export interface FrameSlotRect {
  slotId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
  circle?: boolean;
  radius?: number;
}

/** Returns local slot rectangles in frame's own coordinate space (0..width, 0..height). */
export function getFrameSlotRects(frame: CreativeFrame): FrameSlotRect[] {
  const def = getCreativeFrameDefinition(frame.kind);
  const w = frame.kind === 'polaroid-single' ? frame.width : def.defaultWidth;
  const h = frame.kind === 'polaroid-single' ? frame.height : def.defaultHeight;
  const sx = frame.kind === 'polaroid-single' ? 1 : frame.width / def.defaultWidth;
  const sy = frame.kind === 'polaroid-single' ? 1 : frame.height / def.defaultHeight;

  let raw: FrameSlotRect[] = [];
  switch (frame.kind) {
    case 'polaroid-single': {
      const pad = Math.round(Math.max(16, Math.min(w, h) * 0.068));
      const bottomChin = Math.round(Math.max(pad * 2.9, h * 0.19));
      raw = [{ slotId: 'slot-1', x: pad, y: pad, w: Math.max(20, w - pad * 2), h: Math.max(20, h - pad - bottomChin) }];
      break;
    }
    case 'airdrop':
      raw = [{ slotId: 'slot-1', x: 0, y: 120, w: 480, h: 386 }];
      break;
    case 'music-player':
      raw = [{ slotId: 'slot-1', x: 34, y: 34, w: 402, h: 402, radius: 18 }];
      break;
    case 'captcha': {
      const pad = 14;
      const gap = 8;
      const top = 152;
      const size = (500 - pad * 2 - gap * 2) / 3;
      raw = Array.from({ length: 9 }, (_, i) => {
        const col = i % 3;
        const row = Math.floor(i / 3);
        return {
          slotId: `slot-${i + 1}`,
          x: pad + col * (size + gap),
          y: top + row * (size + gap),
          w: size,
          h: size,
        };
      });
      break;
    }
    case 'incoming-call':
      raw = [{ slotId: 'slot-1', x: 36, y: 39, w: 112, h: 112, circle: true }];
      break;
    case 'polaroid-stack':
      raw = [
        { slotId: 'slot-1', x: 185, y: 24, w: 280, h: 270, rotation: 11 },
        { slotId: 'slot-2', x: 42, y: 210, w: 275, h: 265, rotation: -12 },
        { slotId: 'slot-3', x: 205, y: 390, w: 275, h: 265, rotation: 10 },
        { slotId: 'slot-4', x: 52, y: 550, w: 265, h: 245, rotation: -14 },
      ];
      break;
    case 'polaroid-cluster':
      raw = [
        { slotId: 'slot-1', x: 265, y: 38, w: 250, h: 185, rotation: -26 },
        { slotId: 'slot-2', x: 75, y: 155, w: 225, h: 185, rotation: 24 },
        { slotId: 'slot-3', x: 330, y: 215, w: 260, h: 180, rotation: 16 },
        { slotId: 'slot-4', x: 355, y: 375, w: 255, h: 185, rotation: -17 },
        { slotId: 'slot-5', x: 148, y: 300, w: 220, h: 240, rotation: -7 },
      ];
      break;
    case 'camera-viewfinder':
      raw = [{ slotId: 'slot-1', x: 0, y: 74, w: 460, h: 520 }];
      break;
    case 'film-strip': {
      const gap = 22;
      const side = 28;
      const slotW = (820 - side * 2 - gap * 2) / 3;
      raw = [0, 1, 2].map((i) => ({
        slotId: `slot-${i + 1}`,
        x: side + i * (slotW + gap),
        y: 66,
        w: slotW,
        h: 228,
        radius: 6,
      }));
      break;
    }
    case 'imessage-notif':
      raw = [{ slotId: 'slot-1', x: 28, y: 34, w: 106, h: 106, circle: true }];
      break;
    case 'retro-window':
      raw = [{ slotId: 'slot-1', x: 14, y: 56, w: 532, h: 390, radius: 4 }];
      break;
    case 'boarding-pass':
      raw = [{ slotId: 'slot-1', x: 32, y: 150, w: 476, h: 396, radius: 14 }];
      break;
    case 'postage-stamp':
      raw = [{ slotId: 'slot-1', x: 48, y: 48, w: 364, h: 396 }];
      break;
    case 'vinyl-sleeve':
      raw = [{ slotId: 'slot-1', x: 0, y: 0, w: 440, h: 440, radius: 8 }];
      break;
    case 'minecraft-armor':
      raw = [0, 1, 2, 3].map((i) => ({
        slotId: `slot-${i + 1}`,
        x: 27,
        y: 22 + i * 126,
        w: 114,
        h: 114,
      }));
      break;
    case 'minecraft-hotbar': {
      const slotOuter = 90.6;
      const innerPad = 7;
      raw = Array.from({ length: 9 }, (_, i) => ({
        slotId: `slot-${i + 1}`,
        x: 12 + i * slotOuter + innerPad,
        y: 111,
        w: 76.6,
        h: 76.6,
      }));
      break;
    }
  }

  return raw.map((slot) => ({
    ...slot,
    x: slot.x * sx,
    y: slot.y * sy,
    w: slot.w * sx,
    h: slot.h * sy,
  }));
}

/** Hit-test a canvas point against creative frames (topmost first) to support drag-and-drop into slots. */
export function findFrameSlotAtPoint(
  frames: CreativeFrame[],
  point: { x: number; y: number },
): { frameId: string; slotId: string } | null {
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    const frame = frames[i];
    const rad = (-frame.rotation * Math.PI) / 180;
    const dx = point.x - frame.x;
    const dy = point.y - frame.y;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
    if (lx < -40 || ly < -40 || lx > frame.width + 40 || ly > frame.height + 40) continue;

    const slots = getFrameSlotRects(frame);
    for (let s = slots.length - 1; s >= 0; s -= 1) {
      const slot = slots[s];
      if (lx >= slot.x && lx <= slot.x + slot.w && ly >= slot.y && ly <= slot.y + slot.h) {
        return { frameId: frame.id, slotId: slot.slotId };
      }
    }
    if (lx >= 0 && ly >= 0 && lx <= frame.width && ly <= frame.height && slots.length > 0) {
      const firstEmpty = slots.find((slot) => !frame.slots[slot.slotId]) ?? slots[0];
      return { frameId: frame.id, slotId: firstEmpty.slotId };
    }
  }
  return null;
}

interface PhotoSlotProps {
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
  circle?: boolean;
  fit?: 'cover' | 'contain';
  padding?: number;
  hideEmptyBadge?: boolean;
  photo?: PhotoAsset;
  onActivate: () => void;
  onDoubleActivate?: () => void;
  placeholderFill?: string;
}

function PhotoSlot({
  x,
  y,
  width,
  height,
  radius = 0,
  circle = false,
  fit = 'cover',
  padding = 0,
  hideEmptyBadge = false,
  photo,
  onActivate,
  onDoubleActivate,
  placeholderFill = '#bdbdc0',
}: PhotoSlotProps) {
  const image = useImageElement(photo?.url);

  const clipFunc = (ctx: Konva.Context) => {
    ctx.beginPath();
    if (circle) {
      const r = Math.min(width, height) / 2;
      ctx.arc(width / 2, height / 2, r, 0, Math.PI * 2);
    } else if (radius > 0) {
      const r = Math.min(radius, width / 2, height / 2);
      ctx.moveTo(r, 0);
      ctx.arcTo(width, 0, width, height, r);
      ctx.arcTo(width, height, 0, height, r);
      ctx.arcTo(0, height, 0, 0, r);
      ctx.arcTo(0, 0, width, 0, r);
    } else {
      ctx.rect(0, 0, width, height);
    }
    ctx.closePath();
  };

  let imgX = padding;
  let imgY = padding;
  let imgW = Math.max(1, width - padding * 2);
  let imgH = Math.max(1, height - padding * 2);
  if (image && image.naturalWidth > 0 && image.naturalHeight > 0) {
    const availW = Math.max(1, width - padding * 2);
    const availH = Math.max(1, height - padding * 2);
    const imgScale = fit === 'contain'
      ? Math.min(availW / image.naturalWidth, availH / image.naturalHeight)
      : Math.max(availW / image.naturalWidth, availH / image.naturalHeight);
    imgW = image.naturalWidth * imgScale;
    imgH = image.naturalHeight * imgScale;
    imgX = padding + (availW - imgW) / 2;
    imgY = padding + (availH - imgH) / 2;
  }

  const badgeRadius = Math.max(11, Math.min(26, Math.min(width, height) * 0.14));

  return (
    <Group
      x={x}
      y={y}
      clipFunc={clipFunc}
      onClick={(event) => {
        if (!photo) {
          event.cancelBubble = true;
          onActivate();
        }
      }}
      onTap={(event) => {
        if (!photo) {
          event.cancelBubble = true;
          onActivate();
        }
      }}
      onDblClick={(event) => {
        event.cancelBubble = true;
        (onDoubleActivate ?? onActivate)();
      }}
      onDblTap={(event) => {
        event.cancelBubble = true;
        (onDoubleActivate ?? onActivate)();
      }}
    >
      <Rect width={width} height={height} fill={placeholderFill} />
      {image && (
        <KonvaImage
          image={image}
          x={imgX}
          y={imgY}
          width={imgW}
          height={imgH}
          perfectDrawEnabled={false}
        />
      )}
      {!photo && !hideEmptyBadge && (
        <Group name="frame-empty-badge" listening={false}>
          <Circle
            x={width / 2}
            y={height / 2}
            radius={badgeRadius}
            fill="rgba(42, 42, 46, 0.72)"
          />
          <Text
            x={width / 2 - badgeRadius}
            y={height / 2 - badgeRadius}
            width={badgeRadius * 2}
            height={badgeRadius * 2}
            text="+"
            fontSize={badgeRadius * 1.32}
            fontStyle="600"
            fontFamily="IBM Plex Sans"
            fill="#ffffff"
            align="center"
            verticalAlign="middle"
          />
        </Group>
      )}
    </Group>
  );
}

/** Classic recessed Minecraft inventory slot (#8b8b8b gray with #373737 top/left shadow and #ffffff bottom/right highlight). */
function MinecraftSlotBevel({
  x,
  y,
  size,
  bevel = 4,
}: {
  x: number;
  y: number;
  size: number;
  bevel?: number;
}) {
  return (
    <Group x={x} y={y} listening={false}>
      <Rect width={size} height={size} fill="#8b8b8b" />
      {/* Top shadow */}
      <Rect x={0} y={0} width={size - bevel} height={bevel} fill="#373737" />
      {/* Left shadow */}
      <Rect x={0} y={0} width={bevel} height={size - bevel} fill="#373737" />
      {/* Bottom highlight */}
      <Rect x={bevel} y={size - bevel} width={size - bevel} height={bevel} fill="#ffffff" />
      {/* Right highlight */}
      <Rect x={size - bevel} y={bevel} width={bevel} height={size - bevel} fill="#ffffff" />
    </Group>
  );
}

const MC_ARMOR_BITMAPS: Record<'helmet' | 'chestplate' | 'leggings' | 'boots', string[]> = {
  helmet: [
    '....########....',
    '..##........##..',
    '.#............#.',
    '.#............#.',
    '.#..##....##..#.',
    '.#............#.',
    '..#..........#..',
    '...##......##...',
    '.....######.....',
  ],
  chestplate: [
    '..###......###..',
    '.#...######...#.',
    '#..............#',
    '#..#........#..#',
    '.###........###.',
    '..#..........#..',
    '..#..........#..',
    '..#..........#..',
    '...#........#...',
    '....########....',
  ],
  leggings: [
    '..############..',
    '..#..........#..',
    '..#...####...#..',
    '..#..#....#..#..',
    '..#..#....#..#..',
    '..#..#....#..#..',
    '..#..#....#..#..',
    '..#..#....#..#..',
    '..#..#....#..#..',
    '..####....####..',
  ],
  boots: [
    '..####....####..',
    '..#..#....#..#..',
    '..#..#....#..#..',
    '..#..#....#..#..',
    '.#...#....#...#.',
    '#....#....#....#',
    '#....#....#....#',
    '######....######',
  ],
};

function MinecraftArmorOutline({
  type,
  x,
  y,
  size,
}: {
  type: 'helmet' | 'chestplate' | 'leggings' | 'boots';
  x: number;
  y: number;
  size: number;
}) {
  const rows = MC_ARMOR_BITMAPS[type];
  const cols = rows[0].length;
  const cell = (size * 0.72) / cols;
  const ox = x + (size - cols * cell) / 2;
  const oy = y + (size - rows.length * cell) / 2;
  const rects: Array<{ rx: number; ry: number; rw: number }> = [];
  rows.forEach((row, r) => {
    let start = -1;
    for (let c = 0; c <= cols; c += 1) {
      if (row[c] === '#' && start === -1) start = c;
      else if (row[c] !== '#' && start !== -1) {
        rects.push({ rx: ox + start * cell, ry: oy + r * cell, rw: (c - start) * cell + 0.35 });
        start = -1;
      }
    }
  });
  return (
    <Group listening={false} opacity={0.85}>
      {rects.map((item, idx) => (
        <Rect key={idx} x={item.rx} y={item.ry} width={item.rw} height={cell + 0.35} fill="#5b5b5b" />
      ))}
    </Group>
  );
}

const MC_HEART_ROWS = [
  '.##.##.',
  '#FF#FF#',
  '#FFFFF#',
  '#FFFFF#',
  '.#FFF#.',
  '..#F#..',
  '...#...',
];

function MinecraftHeart({
  x,
  y,
  size,
  state,
}: {
  x: number;
  y: number;
  size: number;
  state: 'full' | 'half' | 'empty';
}) {
  const cols = 7;
  const rows = 7;
  const p = size / cols;
  const elements: React.ReactNode[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const ch = MC_HEART_ROWS[r][c];
      if (ch === '.') continue;
      let fill = '#111111';
      if (ch === 'F') {
        const isLeftHalf = c < 3 || (c === 3 && r >= 2);
        const filled = state === 'full' || (state === 'half' && isLeftHalf);
        if (!filled) {
          fill = '#2c2c2c';
        } else if (r === 1 && c === 1) {
          fill = '#ffffff';
        } else if (r >= 4) {
          fill = '#c80000';
        } else {
          fill = '#ff1313';
        }
      }
      elements.push(
        <Rect key={`${r}-${c}`} x={c * p} y={r * p} width={p + 0.4} height={p + 0.4} fill={fill} />,
      );
    }
  }
  return (
    <Group x={x} y={y} listening={false}>
      {elements}
    </Group>
  );
}

const MC_DRUMSTICK_ROWS = [
  '.....##..',
  '....#MM#.',
  '...#MMMH#',
  '...#MMMM#',
  '..#MMMM#.',
  '.#.#MM#..',
  '#B#.##...',
  '.#B#.....',
  '..#......',
];

function MinecraftDrumstick({
  x,
  y,
  size,
  state,
}: {
  x: number;
  y: number;
  size: number;
  state: 'full' | 'half' | 'empty';
}) {
  const cols = 9;
  const rows = 9;
  const p = size / cols;
  const elements: React.ReactNode[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const ch = MC_DRUMSTICK_ROWS[r][c];
      if (ch === '.') continue;
      let fill = '#111111';
      if (ch === 'B') {
        fill = state === 'empty' ? '#3a2b20' : '#e8dec8';
      } else if (ch === 'H') {
        fill = state === 'empty' ? '#3a2b20' : '#e29955';
      } else if (ch === 'M') {
        const isLowerHalf = r >= 3 && c <= 5;
        const filled = state === 'full' || (state === 'half' && isLowerHalf);
        fill = filled ? (r >= 4 ? '#9c5324' : '#c97a3d') : '#3a2b20';
      }
      elements.push(
        <Rect key={`${r}-${c}`} x={c * p} y={r * p} width={p + 0.4} height={p + 0.4} fill={fill} />,
      );
    }
  }
  return (
    <Group x={x} y={y} listening={false}>
      {elements}
    </Group>
  );
}

function MiniPolaroid({
  x,
  y,
  w,
  h,
  rotation,
  photo,
  onSlotClick,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  photo?: PhotoAsset;
  onSlotClick: () => void;
}) {
  const pad = Math.max(10, Math.min(w, h) * 0.068);
  const chin = Math.max(pad * 2.5, h * 0.18);
  return (
    <Group x={x} y={y} rotation={rotation}>
      <Rect
        width={w}
        height={h}
        fill="#fafaf8"
        stroke="rgba(0,0,0,0.08)"
        strokeWidth={1}
        shadowColor="rgba(0,0,0,0.22)"
        shadowBlur={18}
        shadowOffsetY={7}
        shadowOpacity={0.9}
      />
      <PhotoSlot
        x={pad}
        y={pad}
        width={Math.max(10, w - pad * 2)}
        height={Math.max(10, h - pad - chin)}
        photo={photo}
        onActivate={onSlotClick}
      />
    </Group>
  );
}

interface FrameNodeProps {
  frame: CreativeFrame;
  photosById: Map<string, PhotoAsset>;
  interactive: boolean;
  selected: boolean;
  scale: number;
  onSelect: (id: string) => void;
  onSlotClick: (frameId: string, slotId: string) => void;
  onDrag: (id: string, node: Konva.Group) => void;
  onDragEnd: () => void;
  onUpdate: (id: string, changes: Partial<Omit<CreativeFrame, 'id' | 'kind'>>) => void;
  setNode: (id: string, node: Konva.Group | null) => void;
}

function CreativeFrameNode({
  frame,
  photosById,
  interactive,
  selected,
  scale,
  onSelect,
  onSlotClick,
  onDrag,
  onDragEnd,
  onUpdate,
  setNode,
}: FrameNodeProps) {
  const def = getCreativeFrameDefinition(frame.kind);
  const setGroupNode = useCallback(
    (node: Konva.Group | null) => setNode(frame.id, node),
    [frame.id, setNode],
  );

  const slotPhoto = (slotId: string) => {
    const id = frame.slots[slotId];
    return id ? photosById.get(id) : undefined;
  };
  const txt = (key: string, fallback = '') => frame.texts[key] ?? fallback;

  const renderInner = () => {
    const w = frame.kind === 'polaroid-single' ? frame.width : def.defaultWidth;
    const h = frame.kind === 'polaroid-single' ? frame.height : def.defaultHeight;

    switch (frame.kind) {
      case 'polaroid-single': {
        const pad = Math.round(Math.max(16, Math.min(w, h) * 0.068));
        const bottomChin = Math.round(Math.max(pad * 2.9, h * 0.19));
        const caption = txt('caption').trim();
        return (
          <Group>
            <Rect
              width={w}
              height={h}
              fill="#fbfbf9"
              stroke="rgba(24,23,21,0.08)"
              strokeWidth={1.5}
              shadowColor="rgba(0,0,0,0.22)"
              shadowBlur={24}
              shadowOffsetY={10}
              shadowOpacity={0.9}
            />
            <PhotoSlot
              x={pad}
              y={pad}
              width={Math.max(20, w - pad * 2)}
              height={Math.max(20, h - pad - bottomChin)}
              photo={slotPhoto('slot-1')}
              onActivate={() => onSlotClick(frame.id, 'slot-1')}
              placeholderFill="#dcdcdc"
            />
            {caption && (
              <Text
                x={pad}
                y={h - bottomChin + 4}
                width={Math.max(20, w - pad * 2)}
                height={bottomChin - 8}
                text={caption}
                fontFamily="IBM Plex Sans"
                fontSize={Math.max(16, Math.min(34, bottomChin * 0.32))}
                fontStyle="500"
                fill="#2b2a27"
                align="center"
                verticalAlign="middle"
                listening={false}
              />
            )}
          </Group>
        );
      }

      case 'airdrop':
        return (
          <Group>
            <Rect
              width={480}
              height={590}
              cornerRadius={28}
              fill="#f8f8fa"
              shadowColor="rgba(0,0,0,0.2)"
              shadowBlur={28}
              shadowOffsetY={10}
            />
            <Text
              x={24}
              y={26}
              width={432}
              text={txt('title', 'AirDrop')}
              fontFamily="IBM Plex Sans"
              fontSize={28}
              fontStyle="700"
              fill="#111111"
              align="center"
              listening={false}
            />
            <Text
              x={28}
              y={64}
              width={424}
              text={txt('subtitle', 'max_with_a_camera would like to share a photo.')}
              fontFamily="IBM Plex Sans"
              fontSize={19}
              fill="#2c2c2e"
              align="center"
              lineHeight={1.25}
              listening={false}
            />
            <PhotoSlot
              x={0}
              y={120}
              width={480}
              height={386}
              photo={slotPhoto('slot-1')}
              onActivate={() => onSlotClick(frame.id, 'slot-1')}
            />
            <Line points={[0, 506, 480, 506]} stroke="#d8d8dc" strokeWidth={1.5} listening={false} />
            <Line points={[240, 506, 240, 590]} stroke="#d8d8dc" strokeWidth={1.5} listening={false} />
            <Text
              x={0}
              y={506}
              width={240}
              height={84}
              text={txt('decline', 'Decline')}
              fontFamily="IBM Plex Sans"
              fontSize={26}
              fontStyle="500"
              fill="#007aff"
              align="center"
              verticalAlign="middle"
              listening={false}
            />
            <Text
              x={240}
              y={506}
              width={240}
              height={84}
              text={txt('accept', 'Accept')}
              fontFamily="IBM Plex Sans"
              fontSize={26}
              fontStyle="600"
              fill="#007aff"
              align="center"
              verticalAlign="middle"
              listening={false}
            />
          </Group>
        );

      case 'music-player':
        return (
          <Group>
            <Rect
              width={470}
              height={710}
              cornerRadius={44}
              fillLinearGradientStartPoint={{ x: 0, y: 0 }}
              fillLinearGradientEndPoint={{ x: 0, y: 710 }}
              fillLinearGradientColorStops={[0, '#6a6a6e', 1, '#4f4f53']}
              shadowColor="rgba(0,0,0,0.28)"
              shadowBlur={30}
              shadowOffsetY={12}
            />
            <PhotoSlot
              x={34}
              y={34}
              width={402}
              height={402}
              radius={18}
              photo={slotPhoto('slot-1')}
              onActivate={() => onSlotClick(frame.id, 'slot-1')}
              placeholderFill="#bababc"
            />
            <Text
              x={34}
              y={458}
              width={215}
              text={txt('track', 'Midnight Drive')}
              fontFamily="IBM Plex Sans"
              fontSize={19}
              fontStyle="600"
              fill="#f2f2f5"
              ellipsis
              wrap="none"
              listening={false}
            />
            <Text
              x={250}
              y={458}
              width={186}
              text={txt('artist', 'max_with_a_camera')}
              fontFamily="IBM Plex Sans"
              fontSize={17}
              fill="rgba(255,255,255,0.72)"
              align="right"
              ellipsis
              wrap="none"
              listening={false}
            />
            {/* Progress track */}
            <Rect x={34} y={512} width={402} height={7} cornerRadius={4} fill="rgba(255,255,255,0.28)" listening={false} />
            <Rect x={34} y={512} width={285} height={7} cornerRadius={4} fill="#ffffff" listening={false} />
            <Circle x={319} y={515.5} radius={6.5} fill="#ffffff" listening={false} />
            <Text
              x={300}
              y={528}
              width={136}
              text={txt('timestamp', '2:45')}
              fontFamily="IBM Plex Sans"
              fontSize={16}
              fontStyle="500"
              fill="rgba(255,255,255,0.85)"
              align="right"
              listening={false}
            />
            {/* Transport controls: Prev / Play-Pause / Next */}
            <Group x={235} y={592} listening={false}>
              {/* Prev */}
              <Rect x={-106} y={-14} width={5} height={28} cornerRadius={2} fill="#ffffff" />
              <Path data="M -76 -14 L -99 0 L -76 14 Z" fill="#ffffff" />
              {/* Center circle pause */}
              <Circle x={0} y={0} radius={34} fill="#ffffff" />
              <Rect x={-11} y={-13} width={7.5} height={26} cornerRadius={2} fill="#525256" />
              <Rect x={3.5} y={-13} width={7.5} height={26} cornerRadius={2} fill="#525256" />
              {/* Next */}
              <Path data="M 76 -14 L 99 0 L 76 14 Z" fill="#ffffff" />
              <Rect x={101} y={-14} width={5} height={28} cornerRadius={2} fill="#ffffff" />
            </Group>
            {/* Volume bar */}
            <Group y={662} listening={false}>
              <Path data="M 42 -6 L 48 -6 L 54 -11 L 54 11 L 48 6 L 42 6 Z" fill="rgba(255,255,255,0.45)" />
              <Rect x={74} y={-3.5} width={316} height={7} cornerRadius={4} fill="rgba(255,255,255,0.28)" />
              <Rect x={74} y={-3.5} width={220} height={7} cornerRadius={4} fill="rgba(255,255,255,0.9)" />
              <Path data="M 406 -6 L 412 -6 L 418 -11 L 418 11 L 412 6 L 406 6 Z" fill="rgba(255,255,255,0.65)" />
              <Path data="M 423 -7 C 427 -3 427 3 423 7" stroke="rgba(255,255,255,0.65)" strokeWidth={2.2} lineCap="round" />
              <Path data="M 427 -11 C 433 -5 433 5 427 11" stroke="rgba(255,255,255,0.5)" strokeWidth={2.2} lineCap="round" />
            </Group>
          </Group>
        );

      case 'captcha': {
        const pad = 14;
        const gap = 8;
        const top = 152;
        const size = (500 - pad * 2 - gap * 2) / 3;
        return (
          <Group>
            <Rect
              width={500}
              height={700}
              fill="#ffffff"
              stroke="#dcdce0"
              strokeWidth={1.5}
              shadowColor="rgba(0,0,0,0.18)"
              shadowBlur={22}
              shadowOffsetY={8}
            />
            <Rect x={pad} y={pad} width={500 - pad * 2} height={128} fill="#1a73e8" />
            <Text
              x={pad + 22}
              y={pad + 18}
              width={500 - pad * 2 - 44}
              text={txt('promptPrefix', 'Select all images with')}
              fontFamily="IBM Plex Sans"
              fontSize={20}
              fill="rgba(255,255,255,0.92)"
              listening={false}
            />
            <Text
              x={pad + 22}
              y={pad + 48}
              width={500 - pad * 2 - 44}
              text={txt('promptSubject', 'good memories')}
              fontFamily="IBM Plex Sans"
              fontSize={36}
              fontStyle="700"
              fill="#ffffff"
              ellipsis
              wrap="none"
              listening={false}
            />
            {Array.from({ length: 9 }, (_, i) => {
              const col = i % 3;
              const row = Math.floor(i / 3);
              const slotId = `slot-${i + 1}`;
              return (
                <PhotoSlot
                  key={slotId}
                  x={pad + col * (size + gap)}
                  y={top + row * (size + gap)}
                  width={size}
                  height={size}
                  photo={slotPhoto(slotId)}
                  onActivate={() => onSlotClick(frame.id, slotId)}
                />
              );
            })}
            <Line points={[0, 636, 500, 636]} stroke="#e5e5ea" strokeWidth={1.5} listening={false} />
            <Text
              x={20}
              y={636}
              width={310}
              height={64}
              text={txt('footerBrand', 'max_with_a_camera')}
              fontFamily="IBM Plex Sans"
              fontSize={16}
              fill="#9e9ea6"
              verticalAlign="middle"
              listening={false}
            />
            <Rect x={346} y={646} width={136} height={44} cornerRadius={4} fill="#1a73e8" listening={false} />
            <Text
              x={346}
              y={646}
              width={136}
              height={44}
              text={txt('buttonLabel', 'NEXT')}
              fontFamily="IBM Plex Sans"
              fontSize={18}
              fontStyle="600"
              fill="#ffffff"
              align="center"
              verticalAlign="middle"
              listening={false}
            />
          </Group>
        );
      }

      case 'incoming-call':
        return (
          <Group>
            <Rect
              width={740}
              height={190}
              cornerRadius={95}
              fill="#0a0a0c"
              shadowColor="rgba(0,0,0,0.34)"
              shadowBlur={28}
              shadowOffsetY={10}
            />
            <PhotoSlot
              x={36}
              y={39}
              width={112}
              height={112}
              circle
              photo={slotPhoto('slot-1')}
              onActivate={() => onSlotClick(frame.id, 'slot-1')}
              placeholderFill="#bdbdc0"
            />
            <Text
              x={172}
              y={46}
              width={320}
              text={txt('caller', 'Incoming Call')}
              fontFamily="IBM Plex Sans"
              fontSize={34}
              fontStyle="600"
              fill="#ffffff"
              ellipsis
              wrap="none"
              listening={false}
            />
            <Text
              x={172}
              y={94}
              width={320}
              text={txt('subtitle', 'mobile')}
              fontFamily="IBM Plex Sans"
              fontSize={26}
              fill="#9b9ba2"
              ellipsis
              wrap="none"
              listening={false}
            />
            {/* Red decline button */}
            <Circle x={556} y={95} radius={42} fill="#ff3b30" listening={false} />
            <Path
              x={556}
              y={95}
              offsetX={12}
              offsetY={11.5}
              data="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08c-.18-.17-.29-.42-.29-.7 0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28-.79-.74-1.69-1.36-2.67-1.85-.33-.16-.56-.5-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"
              fill="#ffffff"
              scaleX={1.85}
              scaleY={1.85}
              listening={false}
            />
            {/* Green accept button */}
            <Circle x={662} y={95} radius={42} fill="#34c759" listening={false} />
            <Path
              x={662}
              y={95}
              offsetX={12}
              offsetY={12}
              data="M20.01 15.38c-1.23 0-2.42-.2-3.53-.56-.35-.12-.74-.03-1.01.24l-1.57 1.97c-2.83-1.35-5.48-3.9-6.89-6.83l1.95-1.66c.27-.28.35-.67.24-1.02-.37-1.11-.56-2.3-.56-3.53 0-.54-.45-.99-.99-.99H4.19C3.65 3 3 3.24 3 3.99 3 13.28 10.73 21 20.01 21c.71 0 .99-.63.99-1.18v-3.45c0-.54-.45-.99-.99-.99z"
              fill="#ffffff"
              scaleX={2.05}
              scaleY={2.05}
              listening={false}
            />
          </Group>
        );

      case 'polaroid-stack':
        return (
          <Group>
            <MiniPolaroid x={185} y={24} w={280} h={310} rotation={11} photo={slotPhoto('slot-1')} onSlotClick={() => onSlotClick(frame.id, 'slot-1')} />
            <MiniPolaroid x={42} y={210} w={275} h={305} rotation={-12} photo={slotPhoto('slot-2')} onSlotClick={() => onSlotClick(frame.id, 'slot-2')} />
            <MiniPolaroid x={205} y={390} w={275} h={305} rotation={10} photo={slotPhoto('slot-3')} onSlotClick={() => onSlotClick(frame.id, 'slot-3')} />
            <MiniPolaroid x={52} y={530} w={275} h={300} rotation={-14} photo={slotPhoto('slot-4')} onSlotClick={() => onSlotClick(frame.id, 'slot-4')} />
          </Group>
        );

      case 'polaroid-cluster':
        return (
          <Group>
            <MiniPolaroid x={265} y={88} w={265} h={215} rotation={-26} photo={slotPhoto('slot-1')} onSlotClick={() => onSlotClick(frame.id, 'slot-1')} />
            <MiniPolaroid x={105} y={130} w={225} h={210} rotation={24} photo={slotPhoto('slot-2')} onSlotClick={() => onSlotClick(frame.id, 'slot-2')} />
            <MiniPolaroid x={355} y={195} w={265} h={205} rotation={16} photo={slotPhoto('slot-3')} onSlotClick={() => onSlotClick(frame.id, 'slot-3')} />
            <MiniPolaroid x={355} y={375} w={265} h={210} rotation={-17} photo={slotPhoto('slot-4')} onSlotClick={() => onSlotClick(frame.id, 'slot-4')} />
            <MiniPolaroid x={148} y={285} w={235} h={275} rotation={-7} photo={slotPhoto('slot-5')} onSlotClick={() => onSlotClick(frame.id, 'slot-5')} />
          </Group>
        );

      case 'camera-viewfinder': {
        const activeMode = txt('mode', 'PHOTO').toUpperCase();
        const activeZoom = txt('zoom', '1x');
        return (
          <Group>
            <Rect
              width={460}
              height={740}
              fill="#2e2e30"
              shadowColor="rgba(0,0,0,0.28)"
              shadowBlur={24}
              shadowOffsetY={10}
            />
            {/* Top bar chevron */}
            <Circle x={230} y={37} radius={13} fill="rgba(255,255,255,0.14)" listening={false} />
            <Path data="M 225 40 L 230 34 L 235 40" stroke="#ffffff" strokeWidth={2.2} lineCap="round" lineJoin="round" listening={false} />
            {/* Photo viewport */}
            <PhotoSlot
              x={0}
              y={74}
              width={460}
              height={520}
              photo={slotPhoto('slot-1')}
              onActivate={() => onSlotClick(frame.id, 'slot-1')}
              placeholderFill="#bababc"
            />
            {/* Rule of thirds grid */}
            <Line points={[460 / 3, 74, 460 / 3, 594]} stroke="rgba(255,255,255,0.34)" strokeWidth={1.2} listening={false} />
            <Line points={[(460 * 2) / 3, 74, (460 * 2) / 3, 594]} stroke="rgba(255,255,255,0.34)" strokeWidth={1.2} listening={false} />
            <Line points={[0, 74 + 520 / 3, 460, 74 + 520 / 3]} stroke="rgba(255,255,255,0.34)" strokeWidth={1.2} listening={false} />
            <Line points={[0, 74 + (520 * 2) / 3, 460, 74 + (520 * 2) / 3]} stroke="rgba(255,255,255,0.34)" strokeWidth={1.2} listening={false} />
            {/* Zoom pill */}
            <Group x={144} y={544} listening={false}>
              <Rect width={172} height={36} cornerRadius={18} fill="rgba(20,20,22,0.58)" />
              <Text x={8} y={0} width={38} height={36} text="0.5" fontSize={12} fontFamily="IBM Plex Sans" fill="rgba(255,255,255,0.75)" align="center" verticalAlign="middle" />
              <Circle x={68} y={18} radius={15} fill="rgba(0,0,0,0.68)" />
              <Text x={50} y={0} width={36} height={36} text={activeZoom} fontSize={13} fontStyle="700" fontFamily="IBM Plex Sans" fill="#facc15" align="center" verticalAlign="middle" />
              <Text x={92} y={0} width={34} height={36} text="2" fontSize={12} fontFamily="IBM Plex Sans" fill="rgba(255,255,255,0.75)" align="center" verticalAlign="middle" />
              <Text x={128} y={0} width={34} height={36} text="3" fontSize={12} fontFamily="IBM Plex Sans" fill="rgba(255,255,255,0.75)" align="center" verticalAlign="middle" />
            </Group>
            {/* Mode strip */}
            <Text x={18} y={612} width={88} text="CINEMATIC" fontSize={11} fontStyle="600" fontFamily="IBM Plex Sans" fill="rgba(255,255,255,0.5)" align="center" listening={false} />
            <Text x={110} y={612} width={66} text="VIDEO" fontSize={11} fontStyle="600" fontFamily="IBM Plex Sans" fill="rgba(255,255,255,0.55)" align="center" listening={false} />
            <Text x={182} y={612} width={96} text={activeMode} fontSize={12} fontStyle="700" fontFamily="IBM Plex Sans" fill="#facc15" align="center" listening={false} />
            <Text x={282} y={612} width={82} text="PORTRAIT" fontSize={11} fontStyle="600" fontFamily="IBM Plex Sans" fill="rgba(255,255,255,0.55)" align="center" listening={false} />
            <Text x={368} y={612} width={72} text="PANO" fontSize={11} fontStyle="600" fontFamily="IBM Plex Sans" fill="rgba(255,255,255,0.5)" align="center" listening={false} />
            {/* Bottom shutter row */}
            <Rect x={42} y={656} width={52} height={52} cornerRadius={8} fill="#8a8a8e" listening={false} />
            <Circle x={230} y={682} radius={34} stroke="#ffffff" strokeWidth={4} listening={false} />
            <Circle x={230} y={682} radius={27} fill="#ffffff" listening={false} />
            <Circle x={392} y={682} radius={24} fill="rgba(255,255,255,0.14)" listening={false} />
            <Path x={392} y={682} data="M -9 -3 A 10 10 0 0 1 8 -6 M 9 3 A 10 10 0 0 1 -8 6" stroke="#ffffff" strokeWidth={2.2} lineCap="round" listening={false} />
          </Group>
        );
      }

      case 'film-strip': {
        const gap = 22;
        const side = 28;
        const slotW = (820 - side * 2 - gap * 2) / 3;
        const sprockets = Array.from({ length: 16 }, (_, i) => 22 + i * 50);
        return (
          <Group>
            <Rect
              width={820}
              height={360}
              cornerRadius={6}
              fill="#141416"
              shadowColor="rgba(0,0,0,0.32)"
              shadowBlur={24}
              shadowOffsetY={10}
            />
            {sprockets.map((sx, idx) => (
              <Group key={idx} listening={false}>
                <Rect x={sx} y={16} width={26} height={18} cornerRadius={4} fill="#f4f2ee" opacity={0.92} />
                <Rect x={sx} y={326} width={26} height={18} cornerRadius={4} fill="#f4f2ee" opacity={0.92} />
              </Group>
            ))}
            <Text
              x={28}
              y={42}
              width={420}
              text={txt('stock', 'KODAK PORTRA 400')}
              fontFamily="Oswald"
              fontSize={16}
              letterSpacing={2}
              fill="#f59e0b"
              listening={false}
            />
            <Text
              x={560}
              y={42}
              width={232}
              text={txt('code', '36A')}
              fontFamily="Oswald"
              fontSize={16}
              letterSpacing={2}
              fill="#f59e0b"
              align="right"
              listening={false}
            />
            {[0, 1, 2].map((i) => {
              const slotId = `slot-${i + 1}`;
              return (
                <PhotoSlot
                  key={slotId}
                  x={side + i * (slotW + gap)}
                  y={66}
                  width={slotW}
                  height={228}
                  radius={6}
                  photo={slotPhoto(slotId)}
                  onActivate={() => onSlotClick(frame.id, slotId)}
                  placeholderFill="#34343a"
                />
              );
            })}
            <Text
              x={28}
              y={301}
              width={764}
              text={`▸  ${txt('code', '36A')}        ${txt('stock', 'KODAK PORTRA 400')}        ▸`}
              fontFamily="Oswald"
              fontSize={14}
              letterSpacing={2}
              fill="rgba(245, 158, 11, 0.85)"
              align="center"
              listening={false}
            />
          </Group>
        );
      }

      case 'imessage-notif':
        return (
          <Group>
            <Rect
              width={740}
              height={175}
              cornerRadius={38}
              fill="rgba(248, 248, 250, 0.94)"
              stroke="rgba(0,0,0,0.08)"
              strokeWidth={1.5}
              shadowColor="rgba(0,0,0,0.22)"
              shadowBlur={28}
              shadowOffsetY={10}
            />
            <PhotoSlot
              x={28}
              y={34}
              width={106}
              height={106}
              circle
              photo={slotPhoto('slot-1')}
              onActivate={() => onSlotClick(frame.id, 'slot-1')}
            />
            <Text
              x={156}
              y={42}
              width={440}
              text={txt('sender', 'Messages')}
              fontFamily="IBM Plex Sans"
              fontSize={28}
              fontStyle="700"
              fill="#111113"
              ellipsis
              wrap="none"
              listening={false}
            />
            <Text
              x={590}
              y={46}
              width={118}
              text={txt('time', 'now')}
              fontFamily="IBM Plex Sans"
              fontSize={22}
              fill="#8a8a93"
              align="right"
              listening={false}
            />
            <Text
              x={156}
              y={84}
              width={548}
              text={txt('message', 'Sent a photo from tonight')}
              fontFamily="IBM Plex Sans"
              fontSize={24}
              fill="#333338"
              ellipsis
              wrap="none"
              listening={false}
            />
          </Group>
        );

      case 'retro-window':
        return (
          <Group>
            <Rect
              width={560}
              height={460}
              cornerRadius={14}
              fill="#f3f2ef"
              stroke="#cfcdc7"
              strokeWidth={2}
              shadowColor="rgba(0,0,0,0.24)"
              shadowBlur={26}
              shadowOffsetY={10}
            />
            <Rect x={0} y={0} width={560} height={44} cornerRadius={[14, 14, 0, 0]} fill="#e6e4de" listening={false} />
            <Line points={[0, 44, 560, 44]} stroke="#cfcdc7" strokeWidth={1.5} listening={false} />
            <Circle x={24} y={22} radius={7.5} fill="#ff5f57" listening={false} />
            <Circle x={48} y={22} radius={7.5} fill="#febc2e" listening={false} />
            <Circle x={72} y={22} radius={7.5} fill="#28c840" listening={false} />
            <Text
              x={96}
              y={0}
              width={368}
              height={44}
              text={txt('title', 'IMG_0429.RAW — Preview')}
              fontFamily="IBM Plex Sans"
              fontSize={16}
              fontStyle="600"
              fill="#3d3c39"
              align="center"
              verticalAlign="middle"
              ellipsis
              wrap="none"
              listening={false}
            />
            <PhotoSlot
              x={14}
              y={56}
              width={532}
              height={390}
              radius={4}
              photo={slotPhoto('slot-1')}
              onActivate={() => onSlotClick(frame.id, 'slot-1')}
            />
          </Group>
        );

      case 'boarding-pass':
        return (
          <Group>
            <Rect
              width={540}
              height={740}
              cornerRadius={24}
              fill="#fbf9f4"
              stroke="rgba(24,23,21,0.1)"
              strokeWidth={1.5}
              shadowColor="rgba(0,0,0,0.22)"
              shadowBlur={26}
              shadowOffsetY={10}
            />
            <Text
              x={32}
              y={28}
              width={476}
              text={txt('route', 'AMS → TFS')}
              fontFamily="Oswald"
              fontSize={52}
              fontStyle="700"
              letterSpacing={2}
              fill="#181715"
              listening={false}
            />
            <Text
              x={32}
              y={98}
              width={476}
              text={txt('meta', 'DEC 2026 · GATE B14 · SEAT 12A')}
              fontFamily="IBM Plex Sans"
              fontSize={17}
              fontStyle="600"
              letterSpacing={1.4}
              fill="#6e685f"
              listening={false}
            />
            <PhotoSlot
              x={32}
              y={150}
              width={476}
              height={396}
              radius={14}
              photo={slotPhoto('slot-1')}
              onActivate={() => onSlotClick(frame.id, 'slot-1')}
            />
            <Line points={[24, 578, 516, 578]} stroke="#cfc9be" strokeWidth={2} dash={[10, 8]} listening={false} />
            <Text
              x={32}
              y={598}
              width={476}
              text={txt('passenger', 'BOARDING PASS · WINDOW')}
              fontFamily="IBM Plex Sans"
              fontSize={16}
              fontStyle="600"
              letterSpacing={2}
              fill="#5a554e"
              listening={false}
            />
            {/* Minimal editorial barcode */}
            <Group x={32} y={634} listening={false}>
              {[4, 14, 22, 34, 40, 54, 62, 74, 88, 96, 112, 120, 134, 146, 160, 168, 184, 198, 210, 224, 236, 250, 260, 276, 290, 304, 314, 330, 342, 356, 368, 384, 396, 412, 426, 442, 456].map((bx, i) => (
                <Rect
                  key={i}
                  x={bx}
                  y={0}
                  width={i % 3 === 0 ? 6 : i % 2 === 0 ? 3 : 2}
                  height={68}
                  fill="#181715"
                />
              ))}
            </Group>
          </Group>
        );

      case 'postage-stamp': {
        const dotsX = Array.from({ length: 12 }, (_, i) => 20 + i * 38.2);
        const dotsY = Array.from({ length: 14 }, (_, i) => 22 + i * 39.6);
        return (
          <Group>
            <Rect
              width={460}
              height={560}
              fill="#fcfbf8"
              stroke="#dcd7ce"
              strokeWidth={2}
              shadowColor="rgba(0,0,0,0.2)"
              shadowBlur={22}
              shadowOffsetY={8}
            />
            {/* Subtle postage perforation dots */}
            {dotsX.map((px, i) => (
              <Group key={`x-${i}`} listening={false}>
                <Circle x={px} y={8} radius={5} fill="#e5dfd5" />
                <Circle x={px} y={552} radius={5} fill="#e5dfd5" />
              </Group>
            ))}
            {dotsY.map((py, i) => (
              <Group key={`y-${i}`} listening={false}>
                <Circle x={8} y={py} radius={5} fill="#e5dfd5" />
                <Circle x={452} y={py} radius={5} fill="#e5dfd5" />
              </Group>
            ))}
            <PhotoSlot
              x={48}
              y={48}
              width={364}
              height={396}
              photo={slotPhoto('slot-1')}
              onActivate={() => onSlotClick(frame.id, 'slot-1')}
            />
            <Text
              x={48}
              y={464}
              width={270}
              text={txt('label', 'NETHERLANDS · 2026')}
              fontFamily="Oswald"
              fontSize={24}
              letterSpacing={2}
              fill="#2b2824"
              listening={false}
            />
            <Text
              x={320}
              y={460}
              width={92}
              text={txt('value', '€1')}
              fontFamily="Oswald"
              fontSize={30}
              fontStyle="700"
              fill="#2b2824"
              align="right"
              listening={false}
            />
          </Group>
        );
      }

      case 'vinyl-sleeve':
        return (
          <Group>
            {/* Vinyl disc peeking out the right side */}
            <Group x={440} y={220} listening={false}>
              <Circle radius={205} fill="#141416" shadowColor="rgba(0,0,0,0.3)" shadowBlur={20} shadowOffsetY={6} />
              <Circle radius={185} stroke="rgba(255,255,255,0.08)" strokeWidth={1.5} />
              <Circle radius={160} stroke="rgba(255,255,255,0.06)" strokeWidth={1.5} />
              <Circle radius={132} stroke="rgba(255,255,255,0.07)" strokeWidth={1.5} />
              <Circle radius={104} stroke="rgba(255,255,255,0.06)" strokeWidth={1.5} />
              <Circle radius={68} fill="#d97757" />
              <Circle radius={11} fill="#f5f3ee" />
              <Text
                x={-54}
                y={22}
                width={108}
                text={txt('label', 'SIDE A · 33 RPM')}
                fontFamily="IBM Plex Sans"
                fontSize={10}
                fontStyle="700"
                fill="#ffffff"
                align="center"
              />
            </Group>
            {/* Square album sleeve */}
            <Rect
              width={440}
              height={440}
              cornerRadius={8}
              fill="#1c1c1e"
              shadowColor="rgba(0,0,0,0.34)"
              shadowBlur={24}
              shadowOffsetX={8}
              shadowOffsetY={8}
            />
            <PhotoSlot
              x={0}
              y={0}
              width={440}
              height={440}
              radius={8}
              photo={slotPhoto('slot-1')}
              onActivate={() => onSlotClick(frame.id, 'slot-1')}
            />
          </Group>
        );

      case 'minecraft-armor': {
        const armorTypes: Array<'helmet' | 'chestplate' | 'leggings' | 'boots'> = [
          'helmet',
          'chestplate',
          'leggings',
          'boots',
        ];
        return (
          <Group>
            {/* Classic Minecraft inventory panel */}
            <Rect width={168} height={540} fill="#000000" />
            <Rect x={4} y={4} width={160} height={532} fill="#c6c6c6" />
            {/* Top/left light bevel */}
            <Rect x={4} y={4} width={154} height={6} fill="#ffffff" listening={false} />
            <Rect x={4} y={4} width={6} height={526} fill="#ffffff" listening={false} />
            {/* Bottom/right dark bevel */}
            <Rect x={10} y={530} width={154} height={6} fill="#555555" listening={false} />
            <Rect x={158} y={10} width={6} height={526} fill="#555555" listening={false} />

            {armorTypes.map((armorType, i) => {
              const slotId = `slot-${i + 1}`;
              const sy = 22 + i * 126;
              const photo = slotPhoto(slotId);
              return (
                <Group key={slotId}>
                  <MinecraftSlotBevel x={23} y={sy - 4} size={122} bevel={4} />
                  <PhotoSlot
                    x={27}
                    y={sy}
                    width={114}
                    height={114}
                    fit="contain"
                    padding={8}
                    placeholderFill="#8b8b8b"
                    hideEmptyBadge
                    photo={photo}
                    onActivate={() => onSlotClick(frame.id, slotId)}
                  />
                  {!photo && (
                    <MinecraftArmorOutline type={armorType} x={27} y={sy} size={114} />
                  )}
                </Group>
              );
            })}
          </Group>
        );
      }

      case 'minecraft-hotbar': {
        const hearts = Math.max(0, Math.min(20, Math.round(frame.meta?.hearts ?? 20)));
        const hunger = Math.max(0, Math.min(20, Math.round(frame.meta?.hunger ?? 20)));
        const xpProgress = Math.max(0, Math.min(100, frame.meta?.xpProgress ?? 35));
        const selectedSlot = Math.max(0, Math.min(9, Math.round(frame.meta?.selectedSlot ?? 1)));
        const xpLevel = txt('xpLevel', '13').trim();
        const barX = 12;
        const barY = 104;
        const slotOuter = 90.6;
        const barW = slotOuter * 9;

        return (
          <Group>
            {/* Top HUD Row: Hearts (left) & Hunger (right) — NO armor bar */}
            {Array.from({ length: 10 }, (_, i) => {
              const diff = hearts - i * 2;
              const heartState: 'full' | 'half' | 'empty' =
                diff >= 2 ? 'full' : diff === 1 ? 'half' : 'empty';
              return (
                <MinecraftHeart
                  key={`heart-${i}`}
                  x={12 + i * 35}
                  y={10}
                  size={34}
                  state={heartState}
                />
              );
            })}

            {Array.from({ length: 10 }, (_, i) => {
              // Hunger fills right-to-left like Minecraft
              const drumIndex = 9 - i;
              const diff = hunger - drumIndex * 2;
              const drumState: 'full' | 'half' | 'empty' =
                diff >= 2 ? 'full' : diff === 1 ? 'half' : 'empty';
              return (
                <MinecraftDrumstick
                  key={`hunger-${i}`}
                  x={828 - (9 - i + 1) * 35 + 1}
                  y={10}
                  size={34}
                  state={drumState}
                />
              );
            })}

            {/* XP Bar */}
            <Rect x={barX} y={60} width={barW} height={18} fill="#000000" listening={false} />
            <Rect x={barX + 2} y={62} width={barW - 4} height={14} fill="#1e241b" listening={false} />
            {xpProgress > 0 && (
              <Rect
                x={barX + 2}
                y={62}
                width={Math.max(4, ((barW - 4) * xpProgress) / 100)}
                height={14}
                fill="#80ff20"
                listening={false}
              />
            )}
            {/* Subtle segment ticks */}
            {Array.from({ length: 17 }, (_, i) => (
              <Rect
                key={`xp-tick-${i}`}
                x={barX + 2 + ((barW - 4) / 18) * (i + 1)}
                y={62}
                width={2}
                height={14}
                fill="rgba(0,0,0,0.42)"
                listening={false}
              />
            ))}

            {/* XP Level */}
            {xpLevel && (
              <Text
                x={0}
                y={30}
                width={840}
                text={xpLevel}
                fontFamily="Silkscreen"
                fontSize={30}
                fontStyle="400"
                fill="#80ff20"
                stroke="#000000"
                strokeWidth={5}
                fillAfterStrokeEnabled
                align="center"
                listening={false}
              />
            )}

            {/* 9-Slot Hotbar Frame */}
            <Rect x={barX - 4} y={barY - 4} width={barW + 8} height={96} fill="#1f1f1f" listening={false} />
            <Rect x={barX} y={barY} width={barW} height={88} fill="#c6c6c6" listening={false} />

            {Array.from({ length: 9 }, (_, i) => {
              const slotId = `slot-${i + 1}`;
              const sx = barX + i * slotOuter;
              const innerX = sx + 7;
              const innerY = barY + 7;
              const innerSize = 76.6;
              return (
                <Group key={slotId}>
                  <MinecraftSlotBevel x={innerX - 3} y={innerY - 3} size={innerSize + 6} bevel={3} />
                  <PhotoSlot
                    x={innerX}
                    y={innerY}
                    width={innerSize}
                    height={innerSize}
                    fit="contain"
                    padding={6}
                    placeholderFill="#8b8b8b"
                    hideEmptyBadge
                    photo={slotPhoto(slotId)}
                    onActivate={() => onSlotClick(frame.id, slotId)}
                  />
                </Group>
              );
            })}

            {/* Active selected slot highlight box */}
            {selectedSlot >= 1 && selectedSlot <= 9 && (() => {
              const activeX = barX + (selectedSlot - 1) * slotOuter;
              return (
                <Group x={activeX - 4} y={barY - 4} listening={false}>
                  <Rect
                    width={slotOuter + 8}
                    height={96}
                    stroke="#f4f4f4"
                    strokeWidth={7}
                  />
                  <Rect
                    x={3.5}
                    y={3.5}
                    width={slotOuter + 1}
                    height={89}
                    stroke="#7c7c7c"
                    strokeWidth={2}
                  />
                  <Rect
                    x={-3.5}
                    y={-3.5}
                    width={slotOuter + 15}
                    height={103}
                    stroke="#111111"
                    strokeWidth={2}
                  />
                </Group>
              );
            })()}
          </Group>
        );
      }
    }
  };

  const isFreeAspect = Boolean(def.freeAspectResize);
  const scaleX = isFreeAspect ? 1 : frame.width / def.defaultWidth;
  const scaleY = isFreeAspect ? 1 : frame.height / def.defaultHeight;
  const supportsPerspective = Boolean(def.supportsPerspective);
  const yawDeg = frame.perspectiveYaw ?? 0;
  const pitchDeg = frame.perspectivePitch ?? 0;
  const yawRad = (yawDeg * Math.PI) / 180;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const perspScaleX = supportsPerspective ? Math.max(0.35, Math.cos(yawRad)) : 1;
  const perspScaleY = supportsPerspective ? Math.max(0.45, Math.cos(pitchRad)) : 1;
  const perspSkewY = supportsPerspective ? Math.sin(yawRad) * 0.36 : 0;
  const perspSkewX = supportsPerspective ? -Math.sin(pitchRad) * 0.32 : 0;

  const handleBaseX = frame.width / 2;
  const handleBaseY = -Math.max(54 / scale, 38);
  const handleOffsetX = (yawDeg / 60) * (76 / scale);
  const handleOffsetY = -(pitchDeg / 45) * (46 / scale);

  return (
    <Group
      ref={setGroupNode}
      id={`creative-frame-${frame.id}`}
      x={frame.x}
      y={frame.y}
      width={frame.width}
      height={frame.height}
      rotation={frame.rotation}
      draggable={interactive}
      listening={interactive}
      onClick={(event) => {
        if (!interactive) return;
        event.cancelBubble = true;
        onSelect(frame.id);
      }}
      onTap={(event) => {
        if (!interactive) return;
        event.cancelBubble = true;
        onSelect(frame.id);
      }}
      onDragMove={(event) => onDrag(frame.id, event.currentTarget as unknown as Konva.Group)}
      onDragEnd={(event) => {
        const node = event.currentTarget as unknown as Konva.Group;
        onUpdate(frame.id, { x: node.x(), y: node.y() });
        onDragEnd();
      }}
      onTransformEnd={(event) => {
        const node = event.currentTarget as unknown as Konva.Group;
        const nextWidth = Math.max(def.minWidth, Math.round(frame.width * Math.abs(node.scaleX())));
        const nextHeight = Math.max(def.minHeight, Math.round(frame.height * Math.abs(node.scaleY())));
        const nextRotation = node.rotation();
        node.scaleX(1);
        node.scaleY(1);
        onUpdate(frame.id, {
          x: node.x(),
          y: node.y(),
          width: nextWidth,
          height: nextHeight,
          rotation: nextRotation,
        });
      }}
    >
      <Group
        x={frame.width / 2}
        y={frame.height / 2}
        offsetX={frame.width / 2}
        offsetY={frame.height / 2}
        scaleX={perspScaleX}
        scaleY={perspScaleY}
        skewX={perspSkewX}
        skewY={perspSkewY}
      >
        <Group scaleX={scaleX} scaleY={scaleY}>
          {renderInner()}
        </Group>
      </Group>

      {supportsPerspective && interactive && selected && (
        <Group id="creative-frame-perspective-handle">
          <Line
            points={[frame.width / 2, 0, handleBaseX + handleOffsetX, handleBaseY + handleOffsetY]}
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
              onUpdate(frame.id, { perspectiveYaw: nextYaw, perspectivePitch: nextPitch });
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

interface CreativeFrameLayerProps {
  frames: CreativeFrame[];
  photosById: Map<string, PhotoAsset>;
  selectedFrameId: string | null;
  interactive: boolean;
  scale: number;
  snapEnabled: boolean;
  manualGuides: SnapGuide[];
  texts: TextElement[];
  freeImages: FreeImage[];
  layouts: Record<number, SlideLayout>;
  slideCount: number;
  slideWidth: number;
  slideHeight: number;
  onSelect: (id: string) => void;
  onSlotClick: (frameId: string, slotId: string) => void;
  onUpdate: (id: string, changes: Partial<Omit<CreativeFrame, 'id' | 'kind'>>) => void;
  onSnapGuidesChange: (guides: SnapGuide[]) => void;
}

export function CreativeFrameLayer({
  frames,
  photosById,
  selectedFrameId,
  interactive,
  scale,
  snapEnabled,
  manualGuides,
  texts,
  freeImages,
  layouts,
  slideCount,
  slideWidth,
  slideHeight,
  onSelect,
  onSlotClick,
  onUpdate,
  onSnapGuidesChange,
}: CreativeFrameLayerProps) {
  const transformerRef = useRef<Konva.Transformer>(null);
  const frameNodes = useRef(new Map<string, Konva.Group>());
  const [nodeRevision, setNodeRevision] = useState(0);

  const selectedFrame = interactive && selectedFrameId
    ? frames.find((frame) => frame.id === selectedFrameId) ?? null
    : null;
  const selectedDef = selectedFrame ? getCreativeFrameDefinition(selectedFrame.kind) : null;
  const freeAspect = Boolean(selectedDef?.freeAspectResize);

  useEffect(() => {
    const node = interactive && selectedFrameId ? frameNodes.current.get(selectedFrameId) : undefined;
    transformerRef.current?.nodes(node ? [node] : []);
    transformerRef.current?.forceUpdate();
    transformerRef.current?.getLayer()?.batchDraw();
  }, [frames, interactive, nodeRevision, selectedFrameId]);

  const setNode = useCallback((id: string, node: Konva.Group | null) => {
    if (node) {
      frameNodes.current.set(id, node);
      setNodeRevision((rev) => rev + 1);
    } else {
      frameNodes.current.delete(id);
    }
  }, []);

  const getOtherRectangles = (movingId: string): SnapRectangle[] => {
    const textRectangles = texts.map((text) => ({
      x: text.x,
      y: text.y,
      width: text.width,
      height: Math.max(text.fontSize * text.lineHeight, 1),
    }));
    const imageRectangles = freeImages.map(({ x, y, width, height }) => ({ x, y, width, height }));
    const otherFrames = frames
      .filter((frame) => frame.id !== movingId)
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
    return [...textRectangles, ...imageRectangles, ...otherFrames, ...cellRectangles];
  };

  const handleDrag = (id: string, node: Konva.Group) => {
    if (!snapEnabled) {
      onSnapGuidesChange([]);
      return;
    }
    const targetFrame = frames.find((f) => f.id === id);
    if (!targetFrame) return;
    const snapped = snapRectangle(
      { x: node.x(), y: node.y(), width: targetFrame.width, height: targetFrame.height },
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
      {frames.map((frame) => (
        <CreativeFrameNode
          key={frame.id}
          frame={frame}
          photosById={photosById}
          interactive={interactive}
          selected={selectedFrameId === frame.id}
          scale={scale}
          onSelect={onSelect}
          onSlotClick={onSlotClick}
          onDrag={handleDrag}
          onDragEnd={() => onSnapGuidesChange([])}
          onUpdate={onUpdate}
          setNode={setNode}
        />
      ))}
      <Transformer
        id="creative-frame-transformer"
        ref={transformerRef}
        enabledAnchors={
          freeAspect
            ? ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'top-center', 'bottom-center', 'middle-left', 'middle-right']
            : ['top-left', 'top-right', 'bottom-left', 'bottom-right']
        }
        keepRatio={!freeAspect}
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
          const minW = (selectedDef?.minWidth ?? 160) * scale;
          const minH = (selectedDef?.minHeight ?? 160) * scale;
          if (nextBox.width < minW || nextBox.height < minH) return oldBox;
          return nextBox;
        }}
      />
    </Group>
  );
}
