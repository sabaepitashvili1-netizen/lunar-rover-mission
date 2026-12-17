import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assignWaypointLetters,
  clearMissionDraft,
  createStartWaypoint,
  createWaypointFromCell,
  findRecoveryOptionsForUnsafeLeg,
  getLegColor,
  loadMissionDraft,
  MAX_WAYPOINTS,
  moveWaypoint,
  optimizeWaypointOrder,
  planMultiLegMission,
  removeWaypointById,
  reorderWaypoints,
  saveMissionDraft,
  UNSAFE_LEG_COLOR,
  type PersistedMissionDraft,
} from './multiWaypoint.ts';
import type { GridInput } from './astar.ts';

function makeGrid(size = 21, cellMeters = 20): GridInput {
  return {
    size,
    cellMeters,
    heights: new Array<number>(size * size).fill(0),
  };
}

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test('4-point mission (A->B->C->D) plans all legs with distinct colors, durations, and optional returnToStart', () => {
  const grid = makeGrid(25, 20);
  const lat = -89.45;
  const lon = -137.3;

  const wpA = createStartWaypoint(grid, { x: 2, y: 12 }, lat, lon, 'სტარტი A');
  const wpB = createWaypointFromCell(grid, { x: 8, y: 6 }, lat, lon, 1, {
    id: 'wp_b',
    label: 'წერტილი B',
    action: 'photo',
  });
  const wpC = createWaypointFromCell(grid, { x: 16, y: 8 }, lat, lon, 2, {
    id: 'wp_c',
    label: 'წერტილი C',
    action: 'wait',
    waitSec: 10,
  });
  const wpD = createWaypointFromCell(grid, { x: 20, y: 18 }, lat, lon, 3, {
    id: 'wp_d',
    label: 'წერტილი D',
  });

  const openPlan = planMultiLegMission(grid, [wpA, wpB, wpC, wpD], {
    maxSlopeDeg: 22,
    avoidCraters: true,
    rockMarginM: 1.5,
    mode: 'balanced',
    returnToStart: false,
  });

  assert.equal(openPlan.allReachable, true);
  assert.equal(openPlan.unreachableLegIndex, null);
  assert.equal(openPlan.legs.length, 3);
  assert.deepEqual(
    openPlan.legs.map((l) => `${l.fromLetter}->${l.toLetter}`),
    ['A->B', 'B->C', 'C->D']
  );
  assert.equal(openPlan.legs[0].colorHex, getLegColor(0, true));
  assert.equal(openPlan.legs[1].colorHex, getLegColor(1, true));
  assert.equal(openPlan.legs[2].colorHex, getLegColor(2, true));
  assert.ok(openPlan.totalDistanceKm > 0);
  assert.ok(openPlan.totalEstimatedTimeSec >= 10);
  assert.ok(openPlan.combinedPath.length >= 4);

  const loopPlan = planMultiLegMission(grid, [wpA, wpB, wpC, wpD], {
    maxSlopeDeg: 22,
    avoidCraters: true,
    rockMarginM: 1.5,
    mode: 'balanced',
    returnToStart: true,
  });

  assert.equal(loopPlan.allReachable, true);
  assert.equal(loopPlan.legs.length, 4);
  assert.equal(loopPlan.legs[3].fromLetter, 'D');
  assert.equal(loopPlan.legs[3].toLetter, 'A');
  assert.equal(loopPlan.legs[3].isReturnLeg, true);
  assert.ok(loopPlan.totalDistanceMeters > openPlan.totalDistanceMeters);
});

test('unreachable middle waypoint marks leg red (#E5533D) with reason and finds recovery options', () => {
  const size = 21;
  const heights = new Array<number>(size * size).fill(0);
  // Build a steep 28° cliff mound at (10, 10) surrounded by moderate slopes:
  // deltaH = 12m over 20m -> atan(12/20) = 30.96°
  heights[10 * size + 10] = 12;
  const grid: GridInput = { size, cellMeters: 20, heights };

  const lat = -89.45;
  const lon = -137.3;
  const wpA = createStartWaypoint(grid, { x: 4, y: 10 }, lat, lon);
  const wpB = createWaypointFromCell(grid, { x: 10, y: 10 }, lat, lon, 1, {
    id: 'wp_cliff',
    label: 'ციცაბო მწვერვალი',
  });
  const wpC = createWaypointFromCell(grid, { x: 16, y: 10 }, lat, lon, 2, {
    id: 'wp_flat',
    label: 'უსაფრთხო ვაკე',
  });

  const plan = planMultiLegMission(grid, [wpA, wpB, wpC], {
    maxSlopeDeg: 20,
    avoidCraters: true,
    rockMarginM: 1.5,
    mode: 'balanced',
    returnToStart: false,
  });

  assert.equal(plan.allReachable, false);
  assert.equal(plan.unreachableLegIndex, 0);
  assert.equal(plan.legs[0].found, false);
  assert.equal(plan.legs[0].colorHex, UNSAFE_LEG_COLOR);
  assert.ok(plan.legs[0].reason && plan.legs[0].reason.length > 0);

  const recovery = findRecoveryOptionsForUnsafeLeg(
    grid,
    plan.legs[0],
    wpA,
    wpB,
    lat,
    lon,
    {
      maxSlopeDeg: 20,
      avoidCraters: true,
      rockMarginM: 1.5,
      mode: 'balanced',
    }
  );

  assert.equal(recovery.legIndex, 0);
  assert.ok(recovery.relaxedMaxSlopeDeg !== null && recovery.relaxedMaxSlopeDeg > 20);
  assert.ok(recovery.detourSuggestion !== null);
  assert.equal(recovery.detourSuggestion?.connectsToGoal, false);
});

test('reordering, moving, and removing waypoints preserves start A and re-letters cleanly up to MAX_WAYPOINTS=8', () => {
  const grid = makeGrid(21, 20);
  const lat = -89.45;
  const lon = -137.3;
  const wps = [
    createStartWaypoint(grid, { x: 2, y: 2 }, lat, lon),
    createWaypointFromCell(grid, { x: 5, y: 2 }, lat, lon, 1, { id: 'b', label: 'B1' }),
    createWaypointFromCell(grid, { x: 10, y: 2 }, lat, lon, 2, { id: 'c', label: 'C1' }),
    createWaypointFromCell(grid, { x: 15, y: 2 }, lat, lon, 3, { id: 'd', label: 'D1' }),
  ];

  const reordered = reorderWaypoints(wps, ['d', 'b', 'c']);
  assert.deepEqual(
    reordered.map((w) => `${w.letter}:${w.id}`),
    ['A:wp_start', 'B:d', 'C:b', 'D:c']
  );
  assert.equal(reordered[0].isStart, true);

  const moved = moveWaypoint(reordered, 2, 'up');
  assert.deepEqual(
    moved.map((w) => w.id),
    ['wp_start', 'b', 'd', 'c']
  );

  const removed = removeWaypointById(moved, 'd');
  assert.deepEqual(
    removed.map((w) => `${w.letter}:${w.id}`),
    ['A:wp_start', 'B:b', 'C:c']
  );

  // Attempting to remove start A keeps A intact
  const keepStart = removeWaypointById(removed, 'A');
  assert.equal(keepStart[0].id, 'wp_start');

  // Capping at MAX_WAYPOINTS=8
  const many = Array.from({ length: 10 }, (_, idx) =>
    idx === 0
      ? createStartWaypoint(grid, { x: 1, y: 1 }, lat, lon)
      : createWaypointFromCell(grid, { x: idx + 1, y: 2 }, lat, lon, idx, { id: `w${idx}` })
  );
  const capped = assignWaypointLetters(many);
  assert.equal(capped.length, MAX_WAYPOINTS);
  assert.equal(capped[7].letter, 'H');
});

test('optimizeWaypointOrder uses exact brute force for <=7 points, reduces inefficient zig-zag cost, and switches to nearest-neighbor at 8 points', () => {
  const grid = makeGrid(30, 20);
  const lat = -89.45;
  const lon = -137.3;

  // Zig-zag order: A(2,15) -> B(24,15) -> C(6,15) -> D(26,15)
  const zigZag = [
    createStartWaypoint(grid, { x: 2, y: 15 }, lat, lon),
    createWaypointFromCell(grid, { x: 24, y: 15 }, lat, lon, 1, { id: 'far1', label: 'შორი 1' }),
    createWaypointFromCell(grid, { x: 6, y: 15 }, lat, lon, 2, { id: 'near', label: 'ახლო' }),
    createWaypointFromCell(grid, { x: 26, y: 15 }, lat, lon, 3, { id: 'far2', label: 'შორი 2' }),
  ];

  const exactRes = optimizeWaypointOrder(grid, zigZag, {
    maxSlopeDeg: 22,
    avoidCraters: true,
    rockMarginM: 1.5,
    mode: 'balanced',
    fixedEnd: false,
    returnToStart: false,
  });

  assert.equal(exactRes.optimization.algorithm, 'brute_force');
  assert.ok(exactRes.optimization.savedDistanceKm > 0.2);
  assert.ok(exactRes.optimization.optimizedCost < exactRes.optimization.originalCost);
  assert.equal(exactRes.orderedWaypoints[0].id, 'wp_start');
  assert.equal(exactRes.orderedWaypoints[1].id, 'near');
  assert.match(exactRes.optimization.explanationKa, /დაიზოგა/);

  // 8-point nearest-neighbor heuristic test
  const eight = [
    createStartWaypoint(grid, { x: 2, y: 15 }, lat, lon),
    createWaypointFromCell(grid, { x: 26, y: 15 }, lat, lon, 1, { id: 'p1' }),
    createWaypointFromCell(grid, { x: 5, y: 15 }, lat, lon, 2, { id: 'p2' }),
    createWaypointFromCell(grid, { x: 22, y: 15 }, lat, lon, 3, { id: 'p3' }),
    createWaypointFromCell(grid, { x: 9, y: 15 }, lat, lon, 4, { id: 'p4' }),
    createWaypointFromCell(grid, { x: 18, y: 15 }, lat, lon, 5, { id: 'p5' }),
    createWaypointFromCell(grid, { x: 13, y: 15 }, lat, lon, 6, { id: 'p6' }),
    createWaypointFromCell(grid, { x: 28, y: 15 }, lat, lon, 7, { id: 'p7' }),
  ];

  const nnRes = optimizeWaypointOrder(grid, eight, {
    maxSlopeDeg: 22,
    avoidCraters: true,
    rockMarginM: 1.5,
    mode: 'fastest',
    fixedEnd: true,
    returnToStart: false,
  });

  assert.equal(nnRes.optimization.algorithm, 'nearest_neighbor');
  assert.equal(nnRes.orderedWaypoints.length, 8);
  assert.equal(nnRes.orderedWaypoints[0].id, 'wp_start');
  assert.equal(nnRes.orderedWaypoints[7].id, 'p7'); // fixedEnd respected
  assert.ok(nnRes.optimization.optimizedDistanceKm < nnRes.optimization.originalDistanceKm);
  assert.match(nnRes.optimization.explanationKa, /ევრისტიკა/);
});

test('mid-plan draft persistence saves, restores, and clears waypoints and constraints', () => {
  const storage = makeMemoryStorage();
  const grid = makeGrid(15, 20);
  const wpA = createStartWaypoint(grid, { x: 7, y: 7 }, -89.45, -137.3);
  const wpB = createWaypointFromCell(grid, { x: 10, y: 5 }, -89.45, -137.3, 1, {
    id: 'wp_b',
    label: 'B წერტილი',
    action: 'photo',
  });

  const draft: PersistedMissionDraft = {
    version: 1,
    savedAtIso: '2026-12-17T08:30:00.000Z',
    siteLatDeg: -89.45,
    siteLonDeg: -137.3,
    siteLabel: 'Site01 ტესტი',
    taskText: 'A -> B ფოტოგადაღებით',
    waypoints: [wpA, wpB],
    returnToStart: true,
    fixedEndOptimization: false,
    cycleStage: 'plan',
    constraints: {
      maxSlopeDeg: 18,
      avoidCraters: true,
      rockMarginM: 2.0,
      mode: 'safest',
    },
    activePlan: null,
  };

  assert.equal(saveMissionDraft(draft, storage), true);
  const loaded = loadMissionDraft(storage);
  assert.ok(loaded);
  assert.equal(loaded?.waypoints.length, 2);
  assert.equal(loaded?.waypoints[1].action, 'photo');
  assert.equal(loaded?.returnToStart, true);
  assert.equal(loaded?.constraints.maxSlopeDeg, 18);

  clearMissionDraft(storage);
  assert.equal(loadMissionDraft(storage), null);
});
