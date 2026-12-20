export interface SnapRectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SnapGuide {
  axis: 'vertical' | 'horizontal';
  position: number;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuide[];
}

interface AxisSnap {
  start: number;
  guide: number | null;
}

function snapAxis(
  start: number,
  size: number,
  targetPositions: number[],
  threshold: number,
): AxisSnap {
  const offsets = [0, size / 2, size];
  let bestDelta = 0;
  let bestGuide: number | null = null;
  let bestDistance = threshold;

  for (const target of targetPositions) {
    for (const offset of offsets) {
      const delta = target - (start + offset);
      const distance = Math.abs(delta);
      if (distance <= bestDistance) {
        bestDistance = distance;
        bestDelta = delta;
        bestGuide = target;
      }
    }
  }

  return bestGuide === null
    ? { start, guide: null }
    : { start: start + bestDelta, guide: bestGuide };
}

export function snapRectangle(
  rectangle: SnapRectangle,
  otherRectangles: SnapRectangle[],
  slideCount: number,
  slideWidth: number,
  slideHeight: number,
  margin: number,
  threshold: number,
  manualGuides: SnapGuide[] = [],
): SnapResult {
  const xTargets = new Set<number>();
  const yTargets = new Set<number>([0, slideHeight / 2, slideHeight, margin, slideHeight - margin]);

  for (let index = 0; index < slideCount; index += 1) {
    const left = index * slideWidth;
    xTargets.add(left);
    xTargets.add(left + slideWidth / 2);
    xTargets.add(left + slideWidth);
    xTargets.add(left + margin);
    xTargets.add(left + slideWidth - margin);
  }

  for (const other of otherRectangles) {
    xTargets.add(other.x);
    xTargets.add(other.x + other.width / 2);
    xTargets.add(other.x + other.width);
    yTargets.add(other.y);
    yTargets.add(other.y + other.height / 2);
    yTargets.add(other.y + other.height);
  }
  for (const guide of manualGuides) {
    (guide.axis === 'vertical' ? xTargets : yTargets).add(guide.position);
  }

  const xSnap = snapAxis(rectangle.x, rectangle.width, [...xTargets], threshold);
  const ySnap = snapAxis(rectangle.y, rectangle.height, [...yTargets], threshold);
  const guides: SnapGuide[] = [];
  if (xSnap.guide !== null) guides.push({ axis: 'vertical', position: xSnap.guide });
  if (ySnap.guide !== null) guides.push({ axis: 'horizontal', position: ySnap.guide });

  return { x: xSnap.start, y: ySnap.start, guides };
}
