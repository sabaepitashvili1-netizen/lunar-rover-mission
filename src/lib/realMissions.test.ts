import assert from 'node:assert/strict';
import test from 'node:test';
import type { MoonMetadata } from './moonSurface.ts';
import {
  buildRealMissionInstance,
  computeMissionPar,
  evaluateMissionStars,
  extractTangentTerrainFromElevationMeters,
  REAL_MISSION_SPECS,
} from './realMissions.ts';
import {
  formatDistanceValue,
  formatElevationValue,
  getDistanceUnitLabel,
  getElevationUnitLabel,
} from './settings.ts';

function createSyntheticElevationMeters(
  width: number,
  height: number
): Float32Array {
  const meters = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const ridge =
        Math.sin(u * Math.PI * 16) * 1800 +
        Math.cos(v * Math.PI * 12) * 2100 +
        Math.exp(-Math.pow((u - 0.5) * 25, 2)) * 8500;
      meters[y * width + x] = Math.round(ridge);
    }
  }
  return meters;
}

const TEST_META: MoonMetadata = {
  source: 'NASA LRO LOLA',
  product: 'LRO_LOLA_GDR_LDEM_16',
  radiusKm: 1737.4,
  minMeters: -8981.5,
  maxMeters: 10685.5,
  heightPng: {
    file: 'moon_height.png',
    width: 128,
    height: 64,
  },
};

test('extractTangentTerrainFromElevationMeters produces valid TerrainData for all 3 real specs', () => {
  const w = 128;
  const h = 64;
  const heightsMeters = createSyntheticElevationMeters(w, h);

  for (const spec of REAL_MISSION_SPECS) {
    const terrain = extractTangentTerrainFromElevationMeters(
      heightsMeters,
      w,
      h,
      TEST_META,
      spec
    );
    assert.equal(terrain.size, spec.gridSize);
    assert.equal(terrain.cellMeters, spec.cellMeters);
    assert.equal(terrain.heights.length, spec.gridSize * spec.gridSize);
    for (const val of terrain.heights) {
      assert.ok(Number.isFinite(val));
      assert.ok(val >= TEST_META.minMeters - 500 && val <= TEST_META.maxMeters + 500);
    }
  }
});

test('buildRealMissionInstance and computeMissionPar compute par dynamically from planner', () => {
  const w = 128;
  const h = 64;
  const heightsMeters = createSyntheticElevationMeters(w, h);
  const spec = REAL_MISSION_SPECS[2]; // mare-crossing

  const instance = buildRealMissionInstance(heightsMeters, w, h, TEST_META, spec, 24);
  assert.ok(instance !== null);
  assert.equal(instance.parCollisions, 0);
  assert.ok(instance.parDistanceKm > 0);
  assert.equal(instance.parRoute.found, true);

  const parCheck = computeMissionPar(
    instance.terrain,
    instance.start,
    instance.goal,
    24
  );
  assert.equal(parCheck.found, true);
  assert.equal(parCheck.parDistanceKm, instance.parDistanceKm);
  assert.equal(parCheck.parCollisions, 0);
});

test('evaluateMissionStars awards 3, 2, or 1 stars accurately relative to planner Par', () => {
  const three = evaluateMissionStars(11.0, 0, 10.0, 0);
  assert.equal(three.stars, 3);

  const twoByDist = evaluateMissionStars(13.0, 0, 10.0, 0);
  assert.equal(twoByDist.stars, 2);

  const twoByCollision = evaluateMissionStars(10.5, 1, 10.0, 0);
  assert.equal(twoByCollision.stars, 2);

  const one = evaluateMissionStars(16.0, 4, 10.0, 0);
  assert.equal(one.stars, 1);
});

test('settings unit formatters convert metric and imperial cleanly', () => {
  assert.equal(formatDistanceValue(10, 'metric', 2), '10.00');
  assert.equal(formatDistanceValue(10, 'imperial', 2), '6.21');
  assert.equal(getDistanceUnitLabel('metric'), 'კმ');
  assert.equal(getDistanceUnitLabel('imperial'), 'მილი');

  assert.equal(formatElevationValue(100, 'metric', 1), '100.0');
  assert.equal(formatElevationValue(100, 'imperial', 1), '328.1');
  assert.equal(getElevationUnitLabel('metric'), 'მ');
  assert.equal(getElevationUnitLabel('imperial'), 'ფტ');
});
