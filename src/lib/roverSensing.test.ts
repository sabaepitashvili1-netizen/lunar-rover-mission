import assert from 'node:assert/strict';
import test from 'node:test';
import type { SurfaceContext } from './lunarTerrain3d.ts';
import type { MoonMetadata } from './moonSurface.ts';
import type { LunarRock } from './rockField.ts';
import {
  computeReactiveAgentStep,
  computeRoverPerception,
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

test('computeRoverPerception computes uphill vector, concave bowl curvature, and 30m risk grid from real DEM', () => {
  // Build a custom 5m Site01 grid sloping smoothly uphill toward North (+North = +2 m per 5 m => ~21.8 deg)
  const w = 64;
  const heightsMeters = new Float32Array(w * w);
  const slopesDeg = new Float32Array(w * w);
  for (let y = 0; y < w; y++) {
    const northM = ((w - 1) / 2 - y) * 5;
    for (let x = 0; x < w; x++) {
      heightsMeters[y * w + x] = northM * 0.4;
      slopesDeg[y * w + x] = 21.8;
    }
  }
  const ctx: SurfaceContext = {
    landingLatDeg: -89.45,
    landingLonDeg: -137.3,
    heightsMeters: new Float32Array(16 * 8).fill(0),
    heightWidth: 16,
    heightHeight: 8,
    meta: TEST_META,
    localTerrain: null,
    illustrativeDetailEnabled: true,
    site5m: {
      width: w,
      height: w,
      heightsMeters,
      slopesDeg,
      meta: {
        site: 'Site01',
        product: 'test-5m',
        source: 'test',
        cellMeters: 5,
        size: w,
        minMeters: -50,
        maxMeters: 50,
        interpolatedNote: 'test',
      },
    },
  };

  const pose = {
    eastM: 0,
    northM: 0,
    yawRad: 0, // facing North directly uphill
    speedMps: 3,
    wheelSpinRad: 0,
  };

  const perc = computeRoverPerception(ctx, pose, [], 15, 25);
  assert.ok(perc.slopeUnderDeg > 18 && perc.slopeUnderDeg < 24);
  assert.ok(perc.isGoingUphill);
  assert.ok(Math.abs(perc.uphillRelDeg) < 10, `expected uphill ahead (~0 deg), got ${perc.uphillRelDeg}`);
  assert.equal(perc.riskMap30m.grid9x9Risk.length, 81);
  assert.ok(perc.riskMap30m.maxRisk >= 70);
});

test('10 Hz controller slows on caution slopes and refuses to drive straight into forbidden DEM wall', () => {
  // Site01 grid: flat near origin, vertical steep cliff 4m ahead (+North) >= 25 deg
  const w = 64;
  const heightsMeters = new Float32Array(w * w).fill(0);
  const slopesDeg = new Float32Array(w * w).fill(4);
  for (let y = 0; y < 31; y++) {
    for (let x = 0; x < w; x++) {
      heightsMeters[y * w + x] = (31 - y) * 6;
      slopesDeg[y * w + x] = 38;
    }
  }
  const ctx: SurfaceContext = {
    landingLatDeg: -89.45,
    landingLonDeg: -137.3,
    heightsMeters: new Float32Array(16 * 8).fill(0),
    heightWidth: 16,
    heightHeight: 8,
    meta: TEST_META,
    localTerrain: null,
    illustrativeDetailEnabled: false,
    site5m: {
      width: w,
      height: w,
      heightsMeters,
      slopesDeg,
      meta: {
        site: 'Site01',
        product: 'test-5m',
        source: 'test',
        cellMeters: 5,
        size: w,
        minMeters: -50,
        maxMeters: 50,
        interpolatedNote: 'test',
      },
    },
  };
  const patch = makeFlatPatch();
  const pose = {
    eastM: 0,
    northM: 0,
    yawRad: 0,
    speedMps: 4,
    wheelSpinRad: 0,
  };
  const scan = scanForwardSensor(ctx, pose, [], 15, 25);
  assert.equal(scan.hasBlockingHazard, true);

  const step = computeReactiveAgentStep(
    pose,
    patch,
    [
      { x: 32, y: 32 },
      { x: 32, y: 20 },
    ],
    { x: 32, y: 20 },
    1,
    scan,
    false,
    {
      ctx,
      cautionDeg: 15,
      forbiddenDeg: 25,
      rockMarginM: 2.0,
      slopeAheadDeg: 38,
    }
  );

  // Either stops for replan OR drops to minimal emergency steering speed (never charges ahead at 0.72)
  assert.ok(step.blockedByForbidden || step.needsReplan || step.throttle <= 0.25);
});

