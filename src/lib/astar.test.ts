import assert from 'node:assert/strict';
import test from 'node:test';
import { computeStraightLineBaseline, findSafeRouteAStar, type GridInput } from './astar.ts';

test('finds direct straight path on completely flat 5x5 grid', () => {
  const grid: GridInput = {
    size: 5,
    cellMeters: 80,
    heights: new Array(25).fill(0),
  };

  const result = findSafeRouteAStar(grid, {
    start: { x: 0, y: 0 },
    goal: { x: 4, y: 4 },
    maxSlopeDeg: 20,
  });

  assert.equal(result.found, true);
  assert.equal(result.path.length, 5);
  assert.deepEqual(result.path[0], { x: 0, y: 0 });
  assert.deepEqual(result.path[result.path.length - 1], { x: 4, y: 4 });
  assert.equal(result.steepestSlopeDeg, 0);
  // 4 diagonal steps of 80 * sqrt(2)
  assert.ok(Math.abs(result.distanceMeters - 4 * 80 * Math.SQRT2) < 1e-6);
});

test('detours around an impassable steep ridge above maxSlopeDeg', () => {
  // 5x5 grid with a steep wall at x=2, y=0..3 (height = 100m => slope ~51.3° > 20°)
  // Leaving y=4 flat (0m) as the only safe corridor.
  const heights = [
    0, 0, 100, 0, 0,
    0, 0, 100, 0, 0,
    0, 0, 100, 0, 0,
    0, 0, 100, 0, 0,
    0, 0,   0, 0, 0,
  ];
  const grid: GridInput = { size: 5, cellMeters: 80, heights };

  const result = findSafeRouteAStar(grid, {
    start: { x: 0, y: 1 },
    goal: { x: 4, y: 1 },
    maxSlopeDeg: 20,
  });

  assert.equal(result.found, true);
  assert.ok(result.steepestSlopeDeg <= 20);
  // Must pass through row y=4 around x=2
  assert.ok(result.path.some((p) => p.x === 2 && p.y === 4));
  // Must never step onto any wall cell (x=2, y<4)
  assert.equal(
    result.path.some((p) => p.x === 2 && p.y < 4),
    false
  );

  const baseline = computeStraightLineBaseline(grid, { x: 0, y: 1 }, { x: 4, y: 1 }, 20);
  assert.equal(baseline.unsafeSegments, 2); // step into ridge and step out of ridge
});

test('honestly reports when no safe route exists (enclosed crater)', () => {
  // Start at center (1,1) surrounded by 100m cliffs on all 8 neighbors
  const heights = [
    100, 100, 100, 100,
    100,   0, 100, 100,
    100, 100, 100, 100,
    100, 100, 100,   0,
  ];
  const grid: GridInput = { size: 4, cellMeters: 80, heights };

  const result = findSafeRouteAStar(grid, {
    start: { x: 1, y: 1 },
    goal: { x: 3, y: 3 },
    maxSlopeDeg: 20,
  });

  assert.equal(result.found, false);
  assert.equal(result.path.length, 0);
  assert.ok(result.exploredCount >= 1);
  assert.ok(typeof result.reason === 'string' && result.reason.length > 0);
});

test('prefers gentler slope path when quadratic penalty makes steep direct path costlier', () => {
  // Grid 5x3:
  // Row 0: 0, 28, 28, 28, 0   (step 0->28m at 80m => atan(28/80)=19.29°, just under 20°)
  // Row 1: 0, 28, 28, 28, 0
  // Row 2: 0,  0,  0,  0, 0   (flat detour, slightly longer distance, 0° slope)
  // From (0,0) to (4,0):
  // Direct along y=0 has two ~19.29° edges -> penalty 1 + 4*(19.29/20)^2 = ~4.72x on those edges
  // Detour via y=2 is longer by ~2*(sqrt(2)-1)*80 + ... but penalty = 1.0x!
  const heights = [
    0, 28, 28, 28, 0,
    0, 28, 28, 28, 0,
    0,  0,  0,  0, 0,
  ];
  // Pad to 5x5
  const padded = [
    ...heights,
    0, 0, 0, 0, 0,
    0, 0, 0, 0, 0,
  ];
  const grid: GridInput = { size: 5, cellMeters: 80, heights: padded };

  const result = findSafeRouteAStar(grid, {
    start: { x: 0, y: 0 },
    goal: { x: 4, y: 0 },
    maxSlopeDeg: 20,
  });

  assert.equal(result.found, true);
  assert.equal(result.steepestSlopeDeg, 0);
  assert.ok(result.path.some((p) => p.y === 2));
});

test('handles start equal to goal cleanly', () => {
  const grid: GridInput = {
    size: 3,
    cellMeters: 80,
    heights: new Array(9).fill(12),
  };

  const result = findSafeRouteAStar(grid, {
    start: { x: 1, y: 1 },
    goal: { x: 1, y: 1 },
    maxSlopeDeg: 20,
  });

  assert.equal(result.found, true);
  assert.deepEqual(result.path, [{ x: 1, y: 1 }]);
  assert.equal(result.distanceMeters, 0);
  assert.equal(result.totalCost, 0);
});

test('detours around crater bowl/rim when goal is behind a crater', () => {
  // 9x9 grid (cellMeters=10) with a smooth concave crater bowl centered at (4,4)
  // Depression is traversable (< 20 deg) on its outer flank, so straight line cuts straight through
  // unless avoidCraters steers around the crater bowl/rim.
  const size = 9;
  const heights = new Array<number>(size * size).fill(0);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - 4, y - 4);
      if (d <= 1.5) heights[y * size + x] = -3.0;
      else if (d <= 2.3) heights[y * size + x] = -1.2;
    }
  }
  const grid: GridInput = { size, cellMeters: 10, heights };

  const route = findSafeRouteAStar(grid, {
    start: { x: 1, y: 4 },
    goal: { x: 7, y: 4 },
    maxSlopeDeg: 25,
    avoidCraters: true,
    mode: 'safest',
  });

  assert.equal(route.found, true);
  assert.equal(
    route.path.some((p) => p.x === 4 && p.y === 4),
    false,
    'path should detour around crater center (4,4)'
  );
  assert.ok((route.craterRimsAvoided ?? 0) >= 1);
});

test('refuses goal situated on an impassable cliff (> maxSlopeDeg)', () => {
  const size = 5;
  const heights = new Array<number>(size * size).fill(0);
  // Pinnacle cliff at (4, 2) rising 120m above all neighbors (~56 deg on 80m cells)
  heights[2 * size + 4] = 120;
  const grid: GridInput = { size, cellMeters: 80, heights };

  const route = findSafeRouteAStar(grid, {
    start: { x: 0, y: 2 },
    goal: { x: 4, y: 2 },
    maxSlopeDeg: 20,
  });

  assert.equal(route.found, false);
  assert.equal(route.path.length, 0);
  assert.ok(route.reason && route.reason.length > 0);
});

test('supports many sequential blockedCells re-plans until boxed in', () => {
  const size = 7;
  const grid: GridInput = {
    size,
    cellMeters: 10,
    heights: new Array(size * size).fill(0),
  };

  const blocked: Array<{ x: number; y: number }> = [];
  // Progressively block cells across column x=3 from y=0..5 -> 6 valid re-plans detouring lower each time
  for (let blockY = 0; blockY < 6; blockY++) {
    blocked.push({ x: 3, y: blockY });
    const res = findSafeRouteAStar(grid, {
      start: { x: 1, y: 3 },
      goal: { x: 5, y: 3 },
      maxSlopeDeg: 20,
      blockedCells: blocked,
    });
    assert.equal(res.found, true, `replan #${blockY + 1} should still find open corridor`);
    assert.equal(
      res.path.some((p) => p.x === 3 && p.y <= blockY),
      false
    );
  }

  // Blocking y=6 seals the entire column -> honest no-route stop
  blocked.push({ x: 3, y: 6 });
  const sealed = findSafeRouteAStar(grid, {
    start: { x: 1, y: 3 },
    goal: { x: 5, y: 3 },
    maxSlopeDeg: 20,
    blockedCells: blocked,
  });
  assert.equal(sealed.found, false);
});

