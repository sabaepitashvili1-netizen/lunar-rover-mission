import assert from 'node:assert/strict';
import test from 'node:test';
import type { SurfaceContext } from './lunarTerrain3d.ts';
import type { MoonMetadata } from './moonSurface.ts';
import {
  evaluateRockInteraction,
  generateCellRocks,
  queryRocksInRadius,
  ROCK_BLOCKING_HEIGHT_M,
  samplePowerLawRockHeightMeters,
} from './rockField.ts';

const TEST_META: MoonMetadata = {
  product: 'LOLA test',
  source: 'test',
  radiusKm: 1737.4,
  minMeters: -5000,
  maxMeters: 5000,
  heightPng: { file: 'moon_heights.png', width: 16, height: 8 },
};

function makeFlatContext(slopeWall = false): SurfaceContext {
  const heights = new Float32Array(16 * 8).fill(0);
  if (slopeWall) {
    for (let y = 0; y < 8; y++) {
      for (let x = 8; x < 16; x++) {
        heights[y * 16 + x] = 4500;
      }
    }
  }
  return {
    landingLatDeg: -89.45,
    landingLonDeg: -137.3,
    heightsMeters: heights,
    heightWidth: 16,
    heightHeight: 8,
    meta: TEST_META,
    localTerrain: null,
    illustrativeDetailEnabled: true,
  };
}

test('power-law rock SFD generates predominantly small rocks and rare blocking boulders > 0.36 m', () => {
  let smallCount = 0;
  let bigCount = 0;
  const total = 1000;
  for (let i = 0; i < total; i++) {
    const h = samplePowerLawRockHeightMeters(i / total);
    assert.ok(h >= 0.109 && h <= 1.06);
    if (h > ROCK_BLOCKING_HEIGHT_M) bigCount++;
    else smallCount++;
  }
  assert.ok(smallCount > bigCount * 4, `expected far more small rocks than large boulders (${smallCount} vs ${bigCount})`);
  assert.ok(bigCount > 20, 'expected some blocking boulders > 0.36 m');
});

test('statistical rock field scales with rockAbundance and is strictly suppressed when illustrativeDetailEnabled === false', () => {
  const ctx = makeFlatContext(false);
  const lowAbundance = queryRocksInRadius(ctx, 40, 40, 80, 0.4);
  const highAbundance = queryRocksInRadius(ctx, 40, 40, 80, 2.0);
  assert.ok(highAbundance.length > lowAbundance.length);
  assert.equal(queryRocksInRadius(ctx, 40, 40, 80, 0).length, 0);

  const offCtx: SurfaceContext = { ...ctx, illustrativeDetailEnabled: false };
  assert.equal(queryRocksInRadius(offCtx, 40, 40, 80, 2.0).length, 0);

  // Determinism check for identical cell & coordinates
  const cellA = generateCellRocks(ctx, 3, -2, 1.0);
  const cellB = generateCellRocks(ctx, 3, -2, 1.0);
  assert.deepEqual(cellA, cellB);
});

test('rocks taller than half wheel diameter (> 0.36 m) block rover while small rocks (<= 0.36 m) lift wheels & tilt hull', () => {
  const wheelOffsets = [
    { x: -1.02, z: -1.05 },
    { x: -1.04, z: 0.05 },
    { x: -1.02, z: 1.05 },
    { x: 1.02, z: -1.05 },
    { x: 1.04, z: 0.05 },
    { x: 1.02, z: 1.05 },
  ];
  const pose = {
    eastM: 0,
    northM: 0,
    yawRad: 0, // facing North (+northM)
    speedMps: 5,
    wheelSpinRad: 0,
  };

  // Large boulder directly ahead at (0, 1.1) -> height 0.62 m > 0.36 m blocks forward drive, allows reverse
  const tallBoulder = {
    id: 'tall',
    eastM: 0,
    northM: 1.1,
    groundY: 0,
    radiusXZ: 0.45,
    heightM: 0.62,
    rotY: 0,
    tiltX: 0,
    tiltZ: 0,
    shade: 0.9,
    blocking: true,
  };
  const fwdRes = evaluateRockInteraction([tallBoulder], pose, wheelOffsets, 0, 0.25);
  assert.equal(fwdRes.blocked, true);
  assert.equal(fwdRes.blockingRock?.id, 'tall');

  const revRes = evaluateRockInteraction([tallBoulder], pose, wheelOffsets, 0, -0.25);
  assert.equal(revRes.blocked, false);

  // Small cobble directly under front-left wheel (x = -1.02, north = +1.05) -> does not block, lifts FL wheel & tilts body
  const smallCobble = {
    id: 'small',
    eastM: -1.02,
    northM: 1.05,
    groundY: 0,
    radiusXZ: 0.28,
    heightM: 0.28,
    rotY: 0,
    tiltX: 0,
    tiltZ: 0,
    shade: 0.9,
    blocking: false,
  };
  const bumpRes = evaluateRockInteraction([smallCobble], pose, wheelOffsets, 0, 0.25);
  assert.equal(bumpRes.blocked, false);
  assert.ok(bumpRes.wheelLifts[0] > 0.1, 'front-left wheel should lift over cobble');
  assert.ok(bumpRes.bumpPitchDeg > 0 && bumpRes.bumpRollDeg > 0);
});
