import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeScaleBar,
  gridToScreen,
  screenToGrid,
  zoomAtScreenPoint,
  type ViewportTransform,
} from './mapViewport.ts';

test('screenToGrid matches gridToScreen across 375px, 768px, and 1440px viewports', () => {
  const viewports: ViewportTransform[] = [
    { widthCss: 375, heightCss: 320, gridSize: 256, zoom: 1, centerX: 128, centerY: 128 },
    { widthCss: 448, heightCss: 600, gridSize: 256, zoom: 2.5, centerX: 90, centerY: 140 },
    { widthCss: 1120, heightCss: 840, gridSize: 256, zoom: 4.2, centerX: 200, centerY: 45 },
  ];

  const sampleCells = [
    { x: 0, y: 0 },
    { x: 128, y: 128 },
    { x: 90, y: 140 },
    { x: 200, y: 45 },
    { x: 255, y: 255 },
  ];

  for (const vp of viewports) {
    for (const cell of sampleCells) {
      const { cx, cy } = gridToScreen(vp, cell.x, cell.y);
      // Only test cells whose screen centers fall inside the viewport
      if (cx >= 0 && cx < vp.widthCss && cy >= 0 && cy < vp.heightCss) {
        const mapped = screenToGrid(vp, cx, cy);
        assert.deepEqual(mapped, cell);
      }
    }
  }
});

test('zoomAtScreenPoint preserves the grid cell under cursor', () => {
  const vp: ViewportTransform = {
    widthCss: 1000,
    heightCss: 800,
    gridSize: 256,
    zoom: 1,
    centerX: 128,
    centerY: 128,
  };

  const cursorX = 620;
  const cursorY = 290;
  const beforeCell = screenToGrid(vp, cursorX, cursorY);
  assert.ok(beforeCell !== null);

  const zoomed = zoomAtScreenPoint(vp, cursorX, cursorY, 3.5);
  const vpAfter: ViewportTransform = {
    ...vp,
    zoom: zoomed.zoom,
    centerX: zoomed.centerX,
    centerY: zoomed.centerY,
  };
  const afterCell = screenToGrid(vpAfter, cursorX, cursorY);
  assert.deepEqual(afterCell, beforeCell);
});

test('computeScaleBar yields clean readable metric labels as zoom changes', () => {
  const bar1 = computeScaleBar(2.5, 80); // 1x zoom on ~640px
  const barZoomed = computeScaleBar(10, 80); // 4x zoom
  assert.ok(bar1.widthPx >= 24);
  assert.ok(barZoomed.widthPx >= 24);
  assert.match(bar1.label, /(მ|კმ)$/);
  assert.match(barZoomed.label, /(მ|კმ)$/);
});
