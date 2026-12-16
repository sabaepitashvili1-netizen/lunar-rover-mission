import assert from 'node:assert/strict';
import test from 'node:test';
import type { SurfaceContext } from './lunarTerrain3d.ts';
import type { MoonMetadata } from './moonSurface.ts';
import type { LunarRock } from './rockField.ts';
import {
  computeReactiveAgentStep,
  scanForwardSensor,
  SENSOR_RANGE_M,
} from './roverSensing.ts';
import type { TerrainData } from './terrain.ts';

const TEST_META: MoonMetadata = {
  product: 'LOLA test',
  source: 'test',
  radiusKm: 1737.4,
  minMeters: -5000,
  maxMeters: 5000,
  heightPng: { file: 'moon_heights.png', width: 16, height: 8 },
};

function makeFlatContext(illustrativeDetailEnabled = true): SurfaceContext {
  return {
    landingLatDeg: -89.45,
    landingLonDeg: -137.3,
    heightsMeters: new Float32Array(16 * 8).fill(0),
    heightWidth: 16,
    heightHeight: 8,
    meta: TEST_META,
    localTerrain: null,
    illustrativeDetailEnabled,
  };
}

function makeFlatPatch(): TerrainData {
  return {
    size: 64,
    cellMeters: 10,
    source: 'test',
    product: 'test',
    heights: new Array(64 * 64).fill(0),
  };
}

test('15 m forward sensor detects blocking boulders inside cone & ignores rocks outside 15 m or behind rover', () => {
  const ctx = makeFlatContext(true);
  const pose = {
    eastM: 0,
    northM: 0,
    yawRad: 0, // facing North
    speedMps: 4,
    wheelSpinRad: 0,
  };

  const rocks: LunarRock[] = [
    {
      id: 'ahead-blocking',
      eastM: 1.5, // slightly right of centerline -> -angleRad
      northM: 9.0,
      groundY: 0,
      radiusXZ: 0.45,
      heightM: 0.65,
      rotY: 0,
      tiltX: 0,
      tiltZ: 0,
      shade: 0.9,
      blocking: true,
    },
    {
      id: 'too-far',
      eastM: 0,
      northM: SENSOR_RANGE_M + 4,
      groundY: 0,
      radiusXZ: 0.4,
      heightM: 0.7,
      rotY: 0,
      tiltX: 0,
      tiltZ: 0,
      shade: 0.9,
      blocking: true,
    },
    {
      id: 'behind',
      eastM: 0,
      northM: -5,
      groundY: 0,
      radiusXZ: 0.4,
      heightM: 0.7,
      rotY: 0,
      tiltX: 0,
      tiltZ: 0,
      shade: 0.9,
      blocking: true,
    },
  ];

  const scan = scanForwardSensor(ctx, pose, rocks, 15, 25);
  assert.equal(scan.hasBlockingHazard, true);
  assert.ok(scan.nearestBlockingRockDistM !== null && scan.nearestBlockingRockDistM < 10);
  assert.equal(scan.detections.length, 1);

  // Turning off illustrative detail disables synthetic rock detections cleanly
  const offScan = scanForwardSensor(makeFlatContext(false), pose, rocks, 15, 25);
  assert.equal(offScan.detections.filter((d) => d.kind === 'rock').length, 0);
});

test('reactive autonomous agent steers laterally around statistical boulder and triggers local detour entry', () => {
  const ctx = makeFlatContext(true);
  const patch = makeFlatPatch();
  const pose = {
    eastM: 0,
    northM: 0,
    yawRad: 0,
    speedMps: 6,
    wheelSpinRad: 0,
  };
  const globalPath = [
    { x: 32, y: 32 },
    { x: 32, y: 20 },
  ];
  const goalCell = { x: 32, y: 20 };

  // Blocking boulder slightly to the LEFT (+angleRad) ahead of the rover -> agent must steer RIGHT (steer < 0)
  const leftBoulder: LunarRock = {
    id: 'left-boulder',
    eastM: -1.1,
    northM: 6.5,
    groundY: 0,
    radiusXZ: 0.5,
    heightM: 0.72,
    rotY: 0,
    tiltX: 0,
    tiltZ: 0,
    shade: 0.9,
    blocking: true,
  };

  const scan = scanForwardSensor(ctx, pose, [leftBoulder], 15, 25);
  const step = computeReactiveAgentStep(
    pose,
    patch,
    globalPath,
    goalCell,
    1,
    scan,
    false
  );

  assert.equal(step.detourActive, true);
  assert.equal(step.enteredDetour, true);
  assert.ok(step.steer < -0.2, `expected right steer (< -0.2) to avoid left boulder, got ${step.steer}`);
  assert.equal(step.reachedGoal, false);
});
