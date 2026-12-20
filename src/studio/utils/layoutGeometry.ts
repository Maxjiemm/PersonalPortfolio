import type { TemplateCell } from '../templates/gridTemplates';

export interface LayoutSettings {
  gap: number;
  margin: number;
  radius: number;
  hideBorderGap?: boolean;
}

export interface CellBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export interface DividerSegment {
  id: string;
  axis: 'vertical' | 'horizontal';
  coordinate: number;
  start: number;
  end: number;
  leftCellIds: string[];
  rightCellIds: string[];
}

export interface DividerLimits {
  min: number;
  max: number;
}

export function getCellBounds(
  cell: TemplateCell,
  layoutWidth: number,
  slideHeight: number,
  settings: LayoutSettings,
  slideWidth = 0,
): CellBounds {
  const innerWidth = Math.max(1, layoutWidth - settings.margin * 2);
  const innerHeight = Math.max(1, slideHeight - settings.margin * 2);
  // Half-gaps on touching edges combine into a single, consistent seam.
  const leftEdge = cell.x * innerWidth + settings.margin;
  const rightEdge = (cell.x + cell.w) * innerWidth + settings.margin;
  const leftAtSlideBorder = settings.hideBorderGap && isSlideBorder(leftEdge, layoutWidth, slideWidth);
  const rightAtSlideBorder = settings.hideBorderGap && isSlideBorder(rightEdge, layoutWidth, slideWidth);
  const leftGap = cell.x > 0.0001 && !leftAtSlideBorder ? settings.gap / 2 : 0;
  const topGap = cell.y > 0.0001 ? settings.gap / 2 : 0;
  const rightGap = cell.x + cell.w < 0.9999 && !rightAtSlideBorder ? settings.gap / 2 : 0;
  const bottomGap = cell.y + cell.h < 0.9999 ? settings.gap / 2 : 0;
  const width = Math.max(1, cell.w * innerWidth - leftGap - rightGap);
  const height = Math.max(1, cell.h * innerHeight - topGap - bottomGap);

  return {
    x: settings.margin + cell.x * innerWidth + leftGap,
    y: settings.margin + cell.y * innerHeight + topGap,
    width,
    height,
    radius: Math.max(0, Math.min(settings.radius, width / 2, height / 2)),
  };
}

function isSlideBorder(position: number, layoutWidth: number, slideWidth: number): boolean {
  if (slideWidth <= 0) return false;
  const nearest = Math.round(position / slideWidth);
  return nearest > 0 &&
    nearest * slideWidth < layoutWidth &&
    Math.abs(position - nearest * slideWidth) < 0.01;
}

export function getDividerSegments(cells: TemplateCell[]): DividerSegment[] {
  const vertical = new Map<number, { left: Set<string>; right: Set<string> }>();
  const horizontal = new Map<number, { left: Set<string>; right: Set<string> }>();

  const addEdge = (
    edges: Map<number, { left: Set<string>; right: Set<string> }>,
    position: number,
    side: 'left' | 'right',
    cellId: string,
  ) => {
    const key = Number(position.toFixed(6));
    const group = edges.get(key) ?? { left: new Set<string>(), right: new Set<string>() };
    group[side].add(cellId);
    edges.set(key, group);
  };

  for (const cell of cells) {
    if (cell.x > 0.0001) addEdge(vertical, cell.x, 'right', cell.id);
    if (cell.x + cell.w < 0.9999) addEdge(vertical, cell.x + cell.w, 'left', cell.id);
    if (cell.y > 0.0001) addEdge(horizontal, cell.y, 'right', cell.id);
    if (cell.y + cell.h < 0.9999) addEdge(horizontal, cell.y + cell.h, 'left', cell.id);
  }

  const segments: DividerSegment[] = [];
  for (const [coordinate, group] of vertical) {
    if (group.left.size === 0 || group.right.size === 0) continue;
    for (const leftCellId of group.left) {
      const left = cells.find((cell) => cell.id === leftCellId);
      if (!left) continue;
      for (const rightCellId of group.right) {
        const right = cells.find((cell) => cell.id === rightCellId);
        if (!right) continue;
        const start = Math.max(left.y, right.y);
        const end = Math.min(left.y + left.h, right.y + right.h);
        if (end - start <= 0.0001) continue;
        segments.push({
          id: `vertical-${leftCellId}-${rightCellId}`,
          axis: 'vertical',
          coordinate,
          start,
          end,
          leftCellIds: [...group.left],
          rightCellIds: [...group.right],
        });
      }
    }
  }

  for (const [coordinate, group] of horizontal) {
    if (group.left.size === 0 || group.right.size === 0) continue;
    for (const topCellId of group.left) {
      const top = cells.find((cell) => cell.id === topCellId);
      if (!top) continue;
      for (const bottomCellId of group.right) {
        const bottom = cells.find((cell) => cell.id === bottomCellId);
        if (!bottom) continue;
        const start = Math.max(top.x, bottom.x);
        const end = Math.min(top.x + top.w, bottom.x + bottom.w);
        if (end - start <= 0.0001) continue;
        segments.push({
          id: `horizontal-${topCellId}-${bottomCellId}`,
          axis: 'horizontal',
          coordinate,
          start,
          end,
          leftCellIds: [...group.left],
          rightCellIds: [...group.right],
        });
      }
    }
  }
  return segments;
}

export function getDividerLimits(
  cells: TemplateCell[],
  axis: DividerSegment['axis'],
  leftCellIds: string[],
  rightCellIds: string[],
  layoutWidth: number,
  slideHeight: number,
  margin: number,
  minCellSize: number,
): DividerLimits {
  const innerWidth = Math.max(1, layoutWidth - margin * 2);
  const innerHeight = Math.max(1, slideHeight - margin * 2);
  const minimumFraction = minCellSize / (axis === 'vertical' ? innerWidth : innerHeight);
  let min = 0;
  let max = 1;
  let current = 0.5;

  for (const id of leftCellIds) {
    const cell = cells.find((candidate) => candidate.id === id);
    if (!cell) continue;
    const start = axis === 'vertical' ? cell.x : cell.y;
    const end = start + (axis === 'vertical' ? cell.w : cell.h);
    current = end;
    min = Math.max(min, start + minimumFraction);
  }
  for (const id of rightCellIds) {
    const cell = cells.find((candidate) => candidate.id === id);
    if (!cell) continue;
    const start = axis === 'vertical' ? cell.x : cell.y;
    const end = start + (axis === 'vertical' ? cell.w : cell.h);
    current = start;
    max = Math.min(max, end - minimumFraction);
  }

  return min > max ? { min: current, max: current } : { min, max };
}
