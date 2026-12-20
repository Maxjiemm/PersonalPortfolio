export type TemplateSpan = 1 | 2 | 3;

export interface TemplateCell {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GridTemplate {
  id: string;
  name: string;
  span: TemplateSpan;
  cells: TemplateCell[];
  backgroundColor?: string;
}

const cells = (...values: Array<[number, number, number, number]>): TemplateCell[] =>
  values.map(([x, y, w, h], index) => ({ id: `cell-${index + 1}`, x, y, w, h }));

const grid = (columns: number, rows: number): TemplateCell[] =>
  cells(
    ...Array.from({ length: rows }, (_, row) =>
      Array.from({ length: columns }, (_, column) => [
        column / columns,
        row / rows,
        1 / columns,
        1 / rows,
      ] as [number, number, number, number]),
    ).flat(),
  );

export const GRID_TEMPLATES: GridTemplate[] = [
  { id: 'full', name: 'Full frame', span: 1, cells: cells([0, 0, 1, 1]) },
  { id: 'two-columns', name: '2 vertical', span: 1, cells: cells([0, 0, 0.5, 1], [0.5, 0, 0.5, 1]) },
  { id: 'two-rows', name: '2 horizontal', span: 1, cells: cells([0, 0, 1, 0.5], [0, 0.5, 1, 0.5]) },
  { id: 'three-columns', name: '3 columns', span: 1, cells: cells([0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]) },
  { id: 'three-rows', name: '3 rows', span: 1, cells: cells([0, 0, 1, 1 / 3], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 1 / 3]) },
  { id: 'large-two-small', name: '1 large + 2', span: 1, cells: cells([0, 0, 0.62, 1], [0.62, 0, 0.38, 0.5], [0.62, 0.5, 0.38, 0.5]) },
  { id: 'large-two-small-right', name: '1 large + 2 · mirrored', span: 1, cells: cells([0.38, 0, 0.62, 1], [0, 0, 0.38, 0.5], [0, 0.5, 0.38, 0.5]) },
  { id: 'large-top-two-portrait', name: 'Wide hero + 2 portraits', span: 1, cells: cells([0, 0, 1, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]) },
  { id: 'large-bottom-two-portrait', name: '2 portraits + wide hero', span: 1, cells: cells([0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 1, 0.5]) },
  { id: 'large-left-two-horizontal', name: 'Tall hero + 2 wide', span: 1, cells: cells([0, 0, 0.56, 1], [0.56, 0, 0.44, 0.5], [0.56, 0.5, 0.44, 0.5]) },
  { id: 'large-right-two-horizontal', name: '2 wide + tall hero', span: 1, cells: cells([0, 0, 0.44, 0.5], [0, 0.5, 0.44, 0.5], [0.44, 0, 0.56, 1]) },
  {
    id: 'white-offset-pair',
    name: 'White · offset portraits',
    span: 1,
    backgroundColor: '#ffffff',
    cells: cells([0.04, 0.03, 0.46, 0.57], [0.5, 0.4, 0.46, 0.57]),
  },
  {
    id: 'white-two-landscapes',
    name: 'White · stacked landscapes',
    span: 1,
    backgroundColor: '#ffffff',
    cells: cells([0.04, 0.03, 0.92, 0.43], [0.04, 0.54, 0.92, 0.43]),
  },
  {
    id: 'white-editorial',
    name: 'White · editorial pair',
    span: 1,
    backgroundColor: '#ffffff',
    cells: cells([0.2, 0.03, 0.6, 0.36], [0.04, 0.51, 0.92, 0.44]),
  },
  {
    id: 'white-staggered-grid',
    name: 'White · staggered grid',
    span: 1,
    backgroundColor: '#ffffff',
    cells: cells([0.04, 0.03, 0.44, 0.42], [0.52, 0.03, 0.44, 0.42], [0.04, 0.53, 0.28, 0.42], [0.36, 0.53, 0.6, 0.42]),
  },
  { id: 'large-three-small', name: '1 large + 3', span: 1, cells: cells([0, 0, 0.6, 1], [0.6, 0, 0.4, 1 / 3], [0.6, 1 / 3, 0.4, 1 / 3], [0.6, 2 / 3, 0.4, 1 / 3]) },
  { id: 'two-by-two', name: '2 × 2', span: 1, cells: grid(2, 2) },
  { id: 'two-by-three', name: '2 × 3', span: 1, cells: grid(3, 2) },
  { id: 'three-by-three', name: '3 × 3', span: 1, cells: grid(3, 3) },
  {
    id: 'asymmetric-one',
    name: 'Asymmetric 01',
    span: 1,
    cells: cells([0, 0, 0.62, 0.64], [0.62, 0, 0.38, 0.32], [0.62, 0.32, 0.38, 0.32], [0, 0.64, 0.38, 0.36], [0.38, 0.64, 0.62, 0.36]),
  },
  {
    id: 'asymmetric-two',
    name: 'Asymmetric 02',
    span: 1,
    cells: cells([0, 0, 0.4, 0.45], [0.4, 0, 0.6, 0.7], [0, 0.45, 0.4, 0.55], [0.4, 0.7, 0.6, 0.3]),
  },

  { id: 'double-panorama', name: 'Panorama', span: 2, cells: cells([0, 0, 1, 1]) },
  { id: 'double-panorama-two', name: 'Panorama + 2', span: 2, cells: cells([0, 0, 1, 0.62], [0, 0.62, 0.5, 0.38], [0.5, 0.62, 0.5, 0.38]) },
  { id: 'double-panorama-grid', name: 'Panorama + grid', span: 2, cells: cells([0, 0, 1, 0.4], ...grid(2, 2).map((cell) => [cell.x, cell.y * 0.6 + 0.4, cell.w, cell.h * 0.6] as [number, number, number, number])) },
  { id: 'double-grid-2x2', name: '2 × 2 spread', span: 2, cells: grid(2, 2) },
  { id: 'double-grid-4x2', name: '4 × 2 mosaic', span: 2, cells: grid(4, 2) },
  { id: 'double-grid-3x3', name: '3 × 3 mosaic', span: 2, cells: grid(3, 3) },
  {
    id: 'double-staggered',
    name: 'Staggered',
    span: 2,
    cells: cells([0, 0, 0.46, 0.64], [0.46, 0, 0.27, 0.32], [0.73, 0, 0.27, 0.32], [0.46, 0.32, 0.54, 0.32], [0, 0.64, 0.27, 0.36], [0.27, 0.64, 0.46, 0.36], [0.73, 0.64, 0.27, 0.36]),
  },
  { id: 'double-center-panorama', name: 'Center panorama', span: 2, cells: cells([0, 0, 0.5, 0.3], [0.5, 0, 0.5, 0.3], [0, 0.3, 1, 0.4], [0, 0.7, 0.5, 0.3], [0.5, 0.7, 0.5, 0.3]) },
  { id: 'double-hero-three', name: 'Hero + 3', span: 2, cells: cells([0, 0, 0.62, 1], [0.62, 0, 0.38, 1 / 3], [0.62, 1 / 3, 0.38, 1 / 3], [0.62, 2 / 3, 0.38, 1 / 3]) },
  { id: 'double-split-panels', name: 'Split panels', span: 2, cells: cells([0, 0, 0.5, 1], [0.5, 0, 0.5, 1]) },
  { id: 'double-top-grid', name: 'Top + 4 grid', span: 2, cells: cells([0, 0, 1, 0.52], ...grid(2, 2).map((cell) => [cell.x, cell.y * 0.48 + 0.52, cell.w, cell.h * 0.48] as [number, number, number, number])) },
  { id: 'double-four-bands', name: 'Four bands', span: 2, cells: cells([0, 0, 1, 0.25], [0, 0.25, 1, 0.25], [0, 0.5, 1, 0.25], [0, 0.75, 1, 0.25]) },
  { id: 'double-diagonal-mosaic', name: 'Mosaic 08', span: 2, cells: cells([0, 0, 0.34, 0.5], [0.34, 0, 0.33, 0.5], [0.67, 0, 0.33, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.25, 0.5], [0.75, 0.5, 0.25, 0.5]) },

  { id: 'triple-panorama', name: 'Wide panorama', span: 3, cells: cells([0, 0, 1, 1]) },
  { id: 'triple-panorama-grid', name: 'Panorama + 3', span: 3, cells: cells([0, 0, 1, 0.55], ...grid(3, 1).map((cell) => [cell.x, cell.y * 0.45 + 0.55, cell.w, cell.h * 0.45] as [number, number, number, number])) },
  { id: 'triple-panorama-middle', name: 'Center band', span: 3, cells: cells([0, 0, 1 / 3, 0.3], [1 / 3, 0, 1 / 3, 0.3], [2 / 3, 0, 1 / 3, 0.3], [0, 0.3, 1, 0.4], [0, 0.7, 1 / 3, 0.3], [1 / 3, 0.7, 1 / 3, 0.3], [2 / 3, 0.7, 1 / 3, 0.3]) },
  { id: 'triple-grid-3x2', name: '3 × 2 spread', span: 3, cells: grid(3, 2) },
  { id: 'triple-grid-4x2', name: '4 × 2 mosaic', span: 3, cells: grid(4, 2) },
  {
    id: 'triple-staggered',
    name: 'Staggered 09',
    span: 3,
    cells: cells([0, 0, 0.5, 0.68], [0.5, 0, 0.25, 0.34], [0.75, 0, 0.25, 0.34], [0.5, 0.34, 0.5, 0.34], [0, 0.68, 0.25, 0.32], [0.25, 0.68, 0.25, 0.32], [0.5, 0.68, 0.5, 0.32]),
  },
  { id: 'triple-hero-side', name: 'Hero + side grid', span: 3, cells: cells([0, 0, 0.68, 1], [0.68, 0, 0.32, 0.5], [0.68, 0.5, 0.32, 0.5]) },
  { id: 'triple-panorama-grid-bottom', name: 'Panorama + 6', span: 3, cells: cells([0, 0, 1, 0.4], ...grid(3, 2).map((cell) => [cell.x, cell.y * 0.6 + 0.4, cell.w, cell.h * 0.6] as [number, number, number, number])) },
];
