import type { PageDocument, PageNode } from './types';
import { validatePageDocument } from './validation';

export interface StableGridOptions {
  columnGap?: number;
  minimumHeight?: number;
  /** Use content tracks for naturally sized forms/tables; proportional preserves the existing canvas behavior. */
  rowSizing?: 'proportional' | 'content';
}

export interface StableGridContainerStyle {
  display: 'grid';
  gridTemplateColumns: string;
  gridTemplateRows: string;
  columnGap: string;
  rowGap: '0px';
  minHeight: string;
  minWidth: '0px';
  alignItems: 'stretch';
}

export interface StableGridFrameStyle {
  gridColumn: string;
  gridRow: string;
  minHeight: string;
  minWidth: '0px';
  boxSizing: 'border-box';
  alignSelf: 'stretch';
  display?: 'none';
}

export interface StableGridLayout {
  containerStyle: StableGridContainerStyle;
  nodes: Record<string, StableGridFrameStyle>;
}

/** Keep every host widget under one DOM parent; only its CSS grid position changes. */
export function computeStableGridLayout(page: PageDocument, options: StableGridOptions = {}): StableGridLayout {
  const checked = validatePageDocument(page);
  if (!checked.valid) throw new Error(`Invalid layout page: ${checked.errors.join('; ')}`);
  const columnGap = options.columnGap ?? 20;
  const minimumHeight = options.minimumHeight ?? 660;
  const rowSizing = options.rowSizing ?? 'proportional';
  if (!Number.isFinite(columnGap) || columnGap < 0 || columnGap > 128) throw new Error('columnGap must be between 0 and 128');
  if (!Number.isFinite(minimumHeight) || minimumHeight < 0 || minimumHeight > 100000) throw new Error('minimumHeight must be between 0 and 100000');
  if (rowSizing !== 'proportional' && rowSizing !== 'content') throw new Error('rowSizing must be proportional or content');

  const groups = new Map<string, PageNode[]>(page.regions.map(region => [region.id, []]));
  for (const node of page.nodes) if (node.visible) groups.get(node.regionId)?.push(node);
  for (const nodes of groups.values()) nodes.sort((a, b) => a.order - b.order);
  const minHeight = (node: PageNode) => node.style.minHeight ?? 150;
  const requiredHeight = page.regions.map(region => {
    const nodes = groups.get(region.id)!;
    return nodes.reduce((total, node) => total + minHeight(node), 0) + Math.max(0, nodes.length - 1) * region.gap;
  });
  const height = Math.max(minimumHeight, ...requiredHeight);
  const scale = 1000;
  const heightUnits = Math.round(height * scale);
  const boundaries = new Set<number>([0, heightUnits]);
  const positions = new Map<string, { start: number; end: number }>();

  page.regions.forEach((region, index) => {
    const nodes = groups.get(region.id)!;
    const freeHeight = Math.max(0, height - requiredHeight[index]);
    const totalFlex = nodes.reduce((sum, node) => sum + (node.style.flex ?? 1), 0);
    let cursor = 0;
    nodes.forEach((node, nodeIndex) => {
      const start = Math.round(cursor * scale);
      cursor += minHeight(node) + freeHeight * (node.style.flex ?? 1) / totalFlex;
      const end = nodeIndex === nodes.length - 1 ? heightUnits : Math.round(cursor * scale);
      positions.set(node.id, { start, end });
      boundaries.add(start);
      boundaries.add(end);
      cursor += region.gap;
    });
  });

  // At most 2*N+1 shared tracks describe all independent column boundaries.
  const points = [...boundaries].sort((a, b) => a - b);
  const lines = new Map(points.map((point, index) => [point, index + 1]));
  const tracks = points.slice(1).map((point, index) => {
    const minimum = (point - points[index]) / scale;
    return rowSizing === 'content' ? `minmax(${minimum}px, auto)` : `minmax(0, ${minimum}fr)`;
  });
  const columns = new Map(page.regions.map((region, index) => [region.id, index + 1]));
  const frames: Record<string, StableGridFrameStyle> = Object.create(null) as Record<string, StableGridFrameStyle>;
  for (const node of page.nodes) {
    const column = columns.get(node.regionId)!;
    const position = positions.get(node.id);
    frames[node.id] = {
      gridColumn: `${column} / ${column + 1}`,
      gridRow: position ? `${lines.get(position.start)} / ${lines.get(position.end)}` : '1 / 2',
      minHeight: `${minHeight(node)}px`, minWidth: '0px', boxSizing: 'border-box', alignSelf: 'stretch',
      ...(!node.visible ? { display: 'none' as const } : {}),
    };
  }
  return {
    containerStyle: {
      display: 'grid',
      gridTemplateColumns: page.regions.map(region => `minmax(0, ${region.weight}fr)`).join(' '),
      gridTemplateRows: tracks.join(' ') || (rowSizing === 'content' ? 'minmax(0px, auto)' : 'minmax(0, 1fr)'),
      columnGap: `${columnGap}px`, rowGap: '0px', minHeight: `${height}px`, minWidth: '0px', alignItems: 'stretch',
    },
    nodes: frames,
  };
}
