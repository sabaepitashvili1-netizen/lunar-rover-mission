import assert from 'node:assert/strict';
import test from 'node:test';
import { findSafeRouteAStar } from './astar.ts';
import { findVerifiedDemoMission } from './demoMission.ts';
import type { TerrainData } from './terrain.ts';

test('findVerifiedDemoMission selects an A*-verified pair detouring a ridge', () => {
  const size = 16;
  const heights = new Array(size * size).fill(0);
  // Add a steep ridge in the center leaving safe corridors around edges
  for (let y = 4; y < 12; y++) {
    heights[y * size + 8] = 120;
  }
  const terrain: TerrainData = {
    size,
    cellMeters: 80,
    source: 'test',
    product: 'test-grid',
    heights,
  };

  const demo = findVerifiedDemoMission(terrain, 20);
  assert.ok(demo !== null);

  const route = findSafeRouteAStar(
    { size: terrain.size, cellMeters: terrain.cellMeters, heights: terrain.heights },
    { start: demo.start, goal: demo.goal, maxSlopeDeg: 20 }
  );
  assert.equal(route.found, true);
  assert.ok(route.steepestSlopeDeg <= 20);
});
