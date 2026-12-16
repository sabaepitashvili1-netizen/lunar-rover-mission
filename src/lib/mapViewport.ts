import type { Point } from './astar.ts';

export interface ViewportTransform {
  widthCss: number;
  heightCss: number;
  gridSize: number;
  zoom: number;
  centerX: number;
  centerY: number;
}

export interface ViewportMetrics {
  baseScale: number;
  pxPerCell: number;
  originX: number;
  originY: number;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 12;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_ZOOM;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

export function clampCenter(
  centerX: number,
  centerY: number,
  gridSize: number
): { centerX: number; centerY: number } {
  return {
    centerX: Math.max(0, Math.min(gridSize, centerX)),
    centerY: Math.max(0, Math.min(gridSize, centerY)),
  };
}

export function computeViewportMetrics(t: ViewportTransform): ViewportMetrics {
  const safeW = Math.max(1, t.widthCss);
  const safeH = Math.max(1, t.heightCss);
  const baseScale = Math.min(safeW, safeH) / t.gridSize;
  const pxPerCell = baseScale * clampZoom(t.zoom);
  const originX = safeW / 2 - t.centerX * pxPerCell;
  const originY = safeH / 2 - t.centerY * pxPerCell;
  return { baseScale, pxPerCell, originX, originY };
}

export function screenToGrid(
  t: ViewportTransform,
  sx: number,
  sy: number
): Point | null {
  const { pxPerCell, originX, originY } = computeViewportMetrics(t);
  if (pxPerCell <= 0) return null;
  const gx = Math.floor((sx - originX) / pxPerCell);
  const gy = Math.floor((sy - originY) / pxPerCell);
  if (gx < 0 || gx >= t.gridSize || gy < 0 || gy >= t.gridSize) {
    return null;
  }
  return { x: gx, y: gy };
}

export function gridToScreen(
  t: ViewportTransform,
  gx: number,
  gy: number
): { cx: number; cy: number; pxPerCell: number } {
  const { pxPerCell, originX, originY } = computeViewportMetrics(t);
  return {
    cx: originX + (gx + 0.5) * pxPerCell,
    cy: originY + (gy + 0.5) * pxPerCell,
    pxPerCell,
  };
}

export function zoomAtScreenPoint(
  t: ViewportTransform,
  sx: number,
  sy: number,
  targetZoom: number
): { zoom: number; centerX: number; centerY: number } {
  const nextZoom = clampZoom(targetZoom);
  const oldM = computeViewportMetrics(t);
  const fx = (sx - oldM.originX) / oldM.pxPerCell;
  const fy = (sy - oldM.originY) / oldM.pxPerCell;

  const nextPxPerCell = oldM.baseScale * nextZoom;
  const nextOriginX = sx - fx * nextPxPerCell;
  const nextOriginY = sy - fy * nextPxPerCell;

  const rawCenterX = (t.widthCss / 2 - nextOriginX) / nextPxPerCell;
  const rawCenterY = (t.heightCss / 2 - nextOriginY) / nextPxPerCell;
  const clamped = clampCenter(rawCenterX, rawCenterY, t.gridSize);

  return {
    zoom: nextZoom,
    centerX: clamped.centerX,
    centerY: clamped.centerY,
  };
}

const NICE_KM_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];

export function computeScaleBar(
  pxPerCell: number,
  cellMeters: number
): { label: string; widthPx: number; meters: number } {
  const targetPx = 88;
  const targetKm = (targetPx / Math.max(0.01, pxPerCell)) * (cellMeters / 1000);

  let bestKm = NICE_KM_STEPS[0];
  let bestDiff = Infinity;
  for (const step of NICE_KM_STEPS) {
    const diff = Math.abs(step - targetKm);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestKm = step;
    }
  }

  const meters = bestKm * 1000;
  const widthPx = Math.max(24, Math.round((meters / cellMeters) * pxPerCell));
  const label = bestKm < 1 ? `${Math.round(meters)} მ` : `${bestKm} კმ`;
  return { label, widthPx, meters };
}
