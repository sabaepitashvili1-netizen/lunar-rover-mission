import {
  findSafeRouteAStar,
  type AStarResult,
  type GridInput,
  type PlanningMode,
  type Point,
} from './astar.ts';
import { cellToPatchLatLon } from './terrainFeatures.ts';
import type {
  MissionPlan,
  MissionWaypoint,
  PlannedMissionLeg,
  WaypointActionKind,
  WaypointOptimizationResult,
} from '../types/mission.ts';

export const MAX_WAYPOINTS = 8;

export const WAYPOINT_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;

export const LEG_COLORS = [
  '#5FD0C5',
  '#F2A541',
  '#A78BFA',
  '#38BDF8',
  '#34D399',
  '#FB7185',
  '#FBBF24',
  '#60A5FA',
] as const;

export const UNSAFE_LEG_COLOR = '#E5533D';

export const MISSION_DRAFT_STORAGE_KEY = 'lunar_rover_multi_wp_draft_v1';

export interface MultiLegPlanningOptions {
  maxSlopeDeg: number;
  avoidCraters: boolean;
  rockMarginM: number;
  mode: PlanningMode;
  returnToStart: boolean;
  blockedCells?: ReadonlyArray<Point>;
}

export interface MultiLegPlanResult {
  legs: PlannedMissionLeg[];
  totalDistanceKm: number;
  totalDistanceMeters: number;
  totalEstimatedTimeSec: number;
  maxSlopeDeg: number;
  overallRiskScore: number;
  allReachable: boolean;
  unreachableLegIndex: number | null;
  combinedPath: Point[];
}

export interface UnsafeLegRecoveryOptions {
  legIndex: number;
  fromLetter: string;
  toLetter: string;
  reason: string;
  relaxedMaxSlopeDeg: number | null;
  disableCraterAvoidanceWorks: boolean;
  detourSuggestion: {
    cell: Point;
    latDeg: number;
    lonDeg: number;
    label: string;
    leg1Km: number;
    leg2Km: number;
    connectsToGoal: boolean;
  } | null;
}

export interface OptimizeOrderOptions {
  maxSlopeDeg: number;
  avoidCraters: boolean;
  rockMarginM: number;
  mode: PlanningMode;
  fixedEnd: boolean;
  returnToStart: boolean;
}

export interface PersistedMissionDraft {
  version: 1;
  savedAtIso: string;
  siteLatDeg: number;
  siteLonDeg: number;
  siteLabel: string;
  taskText: string;
  waypoints: MissionWaypoint[];
  returnToStart: boolean;
  fixedEndOptimization: boolean;
  cycleStage: 'task' | 'plan';
  constraints: {
    maxSlopeDeg: number;
    avoidCraters: boolean;
    rockMarginM: number;
    mode: PlanningMode;
  };
  activePlan: MissionPlan | null;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function getLegColor(legIndex: number, found = true): string {
  if (!found) return UNSAFE_LEG_COLOR;
  return LEG_COLORS[legIndex % LEG_COLORS.length];
}

export function assignWaypointLetters(
  waypoints: ReadonlyArray<MissionWaypoint>
): MissionWaypoint[] {
  return waypoints.slice(0, MAX_WAYPOINTS).map((wp, idx) => ({
    ...wp,
    letter: WAYPOINT_LETTERS[idx] ?? String(idx + 1),
    isStart: idx === 0,
  }));
}

export function createStartWaypoint(
  grid: GridInput,
  cell: Point,
  landingLatDeg: number,
  landingLonDeg: number,
  label = 'საწყისი წერტილი'
): MissionWaypoint {
  const geo = cellToPatchLatLon(
    landingLatDeg,
    landingLonDeg,
    cell,
    grid.size,
    grid.cellMeters
  );
  return {
    id: 'wp_start',
    letter: 'A',
    label,
    cell: { x: cell.x, y: cell.y },
    latDeg: Math.round(geo.latDeg * 10000) / 10000,
    lonDeg: Math.round(geo.lonDeg * 10000) / 10000,
    action: 'none',
    isStart: true,
  };
}

export function createWaypointFromCell(
  grid: GridInput,
  cell: Point,
  landingLatDeg: number,
  landingLonDeg: number,
  indexHint: number,
  opts?: {
    id?: string;
    label?: string;
    action?: WaypointActionKind;
    waitSec?: number;
  }
): MissionWaypoint {
  const geo = cellToPatchLatLon(
    landingLatDeg,
    landingLonDeg,
    cell,
    grid.size,
    grid.cellMeters
  );
  const letter = WAYPOINT_LETTERS[Math.min(MAX_WAYPOINTS - 1, Math.max(0, indexHint))] ?? 'B';
  return {
    id:
      opts?.id ||
      `wp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    letter,
    label: opts?.label?.trim() || `წერტილი ${letter}`,
    cell: { x: cell.x, y: cell.y },
    latDeg: Math.round(geo.latDeg * 10000) / 10000,
    lonDeg: Math.round(geo.lonDeg * 10000) / 10000,
    action: opts?.action ?? 'none',
    waitSec:
      opts?.action === 'wait'
        ? Math.max(1, Math.min(120, Math.round(opts.waitSec ?? 5)))
        : undefined,
    isStart: indexHint === 0,
  };
}

export function reorderWaypoints(
  waypoints: ReadonlyArray<MissionWaypoint>,
  orderedIds: ReadonlyArray<string>
): MissionWaypoint[] {
  if (waypoints.length <= 1) return assignWaypointLetters(waypoints);
  const start = waypoints[0];
  const rest = waypoints.slice(1);
  const byId = new Map(rest.map((wp) => [wp.id, wp]));
  const byLetter = new Map(rest.map((wp) => [wp.letter.toUpperCase(), wp]));

  const reordered: MissionWaypoint[] = [start];
  const seen = new Set<string>([start.id]);

  for (const key of orderedIds) {
    const clean = key.trim();
    const match = byId.get(clean) || byLetter.get(clean.toUpperCase());
    if (match && !seen.has(match.id)) {
      reordered.push(match);
      seen.add(match.id);
    }
  }

  for (const wp of rest) {
    if (!seen.has(wp.id)) {
      reordered.push(wp);
      seen.add(wp.id);
    }
  }

  return assignWaypointLetters(reordered);
}

export function moveWaypoint(
  waypoints: ReadonlyArray<MissionWaypoint>,
  index: number,
  direction: 'up' | 'down'
): MissionWaypoint[] {
  if (index <= 0 || index >= waypoints.length) {
    return assignWaypointLetters(waypoints);
  }
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target <= 0 || target >= waypoints.length) {
    return assignWaypointLetters(waypoints);
  }
  const next = [...waypoints];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return assignWaypointLetters(next);
}

export function removeWaypointById(
  waypoints: ReadonlyArray<MissionWaypoint>,
  idOrLetter: string
): MissionWaypoint[] {
  const clean = idOrLetter.trim();
  const hasExactId = waypoints.some((wp, idx) => idx > 0 && wp.id === clean);
  const filtered = waypoints.filter((wp, idx) => {
    if (idx === 0) return true;
    if (hasExactId) return wp.id !== clean;
    return wp.letter.toUpperCase() !== clean.toUpperCase();
  });
  return assignWaypointLetters(filtered);
}

export function estimateLegTimeSec(
  distanceMeters: number,
  uphillMeters: number,
  maxSlopeDeg: number,
  mode: PlanningMode,
  action?: WaypointActionKind,
  waitSec?: number
): number {
  const baseSpeed = mode === 'fastest' ? 4.4 : mode === 'safest' ? 2.8 : 3.5;
  const slopePenalty = 1 + Math.min(0.65, Math.max(0, maxSlopeDeg) / 38);
  const effectiveSpeed = Math.max(1.4, baseSpeed / slopePenalty);
  const driveSec = distanceMeters / effectiveSpeed + uphillMeters * 0.45;
  const actionSec =
    action === 'wait'
      ? Math.max(1, Math.min(120, waitSec ?? 5))
      : action === 'photo'
        ? 2
        : 0;
  return Math.max(1, Math.round(driveSec + actionSec));
}

export function formatDurationKa(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  if (sec < 60) return `${sec} წმ`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min} წთ ${rem} წმ` : `${min} წთ`;
}

export function planMultiLegMission(
  grid: GridInput,
  waypoints: ReadonlyArray<MissionWaypoint>,
  opts: MultiLegPlanningOptions
): MultiLegPlanResult {
  const cleanWps = assignWaypointLetters(waypoints);
  if (cleanWps.length < 2) {
    return {
      legs: [],
      totalDistanceKm: 0,
      totalDistanceMeters: 0,
      totalEstimatedTimeSec: 0,
      maxSlopeDeg: 0,
      overallRiskScore: 0,
      allReachable: false,
      unreachableLegIndex: null,
      combinedPath: cleanWps[0] ? [{ ...cleanWps[0].cell }] : [],
    };
  }

  const pairs: Array<{
    from: MissionWaypoint;
    to: MissionWaypoint;
    isReturnLeg: boolean;
  }> = [];

  for (let i = 0; i < cleanWps.length - 1; i++) {
    pairs.push({
      from: cleanWps[i],
      to: cleanWps[i + 1],
      isReturnLeg: false,
    });
  }

  if (opts.returnToStart) {
    pairs.push({
      from: cleanWps[cleanWps.length - 1],
      to: cleanWps[0],
      isReturnLeg: true,
    });
  }

  const legs: PlannedMissionLeg[] = [];
  let totalDistanceMeters = 0;
  let totalEstimatedTimeSec = 0;
  let maxSlopeDeg = 0;
  let riskWeightedSum = 0;
  let riskWeightMeters = 0;
  let unreachableLegIndex: number | null = null;
  const combinedPath: Point[] = [];

  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    const res = findSafeRouteAStar(grid, {
      start: pair.from.cell,
      goal: pair.to.cell,
      maxSlopeDeg: opts.maxSlopeDeg,
      avoidCraters: opts.avoidCraters,
      rockMarginM: opts.rockMarginM,
      mode: opts.mode,
      blockedCells: opts.blockedCells,
    });

    const colorHex = getLegColor(i, res.found);
    const estTimeSec = res.found
      ? estimateLegTimeSec(
          res.distanceMeters,
          res.uphillMeters ?? 0,
          res.steepestSlopeDeg,
          opts.mode,
          pair.to.action,
          pair.to.waitSec
        )
      : 0;

    const leg: PlannedMissionLeg = {
      index: i,
      fromId: pair.from.id,
      toId: pair.to.id,
      fromLetter: pair.from.letter,
      toLetter: pair.to.letter,
      fromLabel: pair.from.label,
      toLabel: pair.to.label,
      colorHex,
      found: res.found,
      reason: res.found ? undefined : res.reason,
      path: res.path,
      distanceKm: Math.round(res.distanceKm * 1000) / 1000,
      distanceMeters: Math.round(res.distanceMeters),
      maxSlopeDeg: Math.round(res.steepestSlopeDeg * 10) / 10,
      riskScore: res.riskScore ?? (res.found ? 0 : 100),
      estimatedTimeSec: estTimeSec,
      exploredCount: res.exploredCount,
      uphillMeters: res.uphillMeters ?? 0,
      craterRimsAvoided: res.craterRimsAvoided ?? 0,
      stepSlopesDeg: res.stepSlopesDeg,
      isReturnLeg: pair.isReturnLeg,
    };
    legs.push(leg);

    if (res.found) {
      totalDistanceMeters += res.distanceMeters;
      totalEstimatedTimeSec += estTimeSec;
      if (res.steepestSlopeDeg > maxSlopeDeg) {
        maxSlopeDeg = res.steepestSlopeDeg;
      }
      const w = Math.max(1, res.distanceMeters);
      riskWeightedSum += leg.riskScore * w;
      riskWeightMeters += w;

      for (let p = 0; p < res.path.length; p++) {
        const pt = res.path[p];
        const last = combinedPath[combinedPath.length - 1];
        if (!last || last.x !== pt.x || last.y !== pt.y) {
          combinedPath.push({ x: pt.x, y: pt.y });
        }
      }
    } else if (unreachableLegIndex === null) {
      unreachableLegIndex = i;
    }
  }

  const allReachable = legs.length > 0 && unreachableLegIndex === null;
  const overallRiskScore =
    !allReachable
      ? 100
      : riskWeightMeters > 0
        ? Math.round(riskWeightedSum / riskWeightMeters)
        : 0;

  return {
    legs,
    totalDistanceKm: Math.round((totalDistanceMeters / 1000) * 1000) / 1000,
    totalDistanceMeters: Math.round(totalDistanceMeters),
    totalEstimatedTimeSec,
    maxSlopeDeg: Math.round(maxSlopeDeg * 10) / 10,
    overallRiskScore,
    allReachable,
    unreachableLegIndex,
    combinedPath,
  };
}

export function findRecoveryOptionsForUnsafeLeg(
  grid: GridInput,
  leg: PlannedMissionLeg,
  fromWp: MissionWaypoint,
  toWp: MissionWaypoint,
  landingLatDeg: number,
  landingLonDeg: number,
  opts: {
    maxSlopeDeg: number;
    avoidCraters: boolean;
    rockMarginM: number;
    mode: PlanningMode;
    blockedCells?: ReadonlyArray<Point>;
  }
): UnsafeLegRecoveryOptions {
  let relaxedMaxSlopeDeg: number | null = null;
  const slopeCandidates = [
    opts.maxSlopeDeg + 3,
    opts.maxSlopeDeg + 5,
    opts.maxSlopeDeg + 8,
    opts.maxSlopeDeg + 12,
    opts.maxSlopeDeg + 18,
    38,
    45,
  ]
    .map((s) => Math.min(45, Math.round(s)))
    .filter((s, idx, arr) => s > opts.maxSlopeDeg && arr.indexOf(s) === idx)
    .sort((a, b) => a - b);

  for (const slope of slopeCandidates) {
    const res = findSafeRouteAStar(grid, {
      start: fromWp.cell,
      goal: toWp.cell,
      maxSlopeDeg: slope,
      avoidCraters: opts.avoidCraters,
      rockMarginM: opts.rockMarginM,
      mode: opts.mode,
      blockedCells: opts.blockedCells,
    });
    if (res.found) {
      relaxedMaxSlopeDeg = slope;
      break;
    }
  }

  let disableCraterAvoidanceWorks = false;
  if (opts.avoidCraters) {
    const noCraterRes = findSafeRouteAStar(grid, {
      start: fromWp.cell,
      goal: toWp.cell,
      maxSlopeDeg: opts.maxSlopeDeg,
      avoidCraters: false,
      rockMarginM: opts.rockMarginM,
      mode: opts.mode,
      blockedCells: opts.blockedCells,
    });
    disableCraterAvoidanceWorks = noCraterRes.found;
  }

  // Search for either:
  // (a) a safe intermediate detour cell M where from -> M -> to succeeds, OR
  // (b) a safe perimeter/approach detour cell M closest to toWp that is reachable from fromWp
  let detourSuggestion: UnsafeLegRecoveryOptions['detourSuggestion'] = null;
  const midX = Math.round((fromWp.cell.x + toWp.cell.x) / 2);
  const midY = Math.round((fromWp.cell.y + toWp.cell.y) / 2);
  const dx = toWp.cell.x - fromWp.cell.x;
  const dy = toWp.cell.y - fromWp.cell.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const perpX = -dy / len;
  const perpY = dx / len;

  const candidateCells: Point[] = [];
  const seen = new Set<string>();
  const pushCand = (cx: number, cy: number) => {
    const x = Math.max(0, Math.min(grid.size - 1, Math.round(cx)));
    const y = Math.max(0, Math.min(grid.size - 1, Math.round(cy)));
    if ((x === fromWp.cell.x && y === fromWp.cell.y) || (x === toWp.cell.x && y === toWp.cell.y)) {
      return;
    }
    const k = `${x},${y}`;
    if (!seen.has(k)) {
      seen.add(k);
      candidateCells.push({ x, y });
    }
  };

  // Perpendicular flank detours around midpoint
  for (const offset of [6, -6, 12, -12, 18, -18]) {
    pushCand(midX + perpX * offset, midY + perpY * offset);
  }
  // Safe approach ring around goal
  for (const r of [2, 4, 6, 9, 12]) {
    for (let a = 0; a < 8; a++) {
      const ang = (a * Math.PI) / 4;
      pushCand(toWp.cell.x + Math.cos(ang) * r, toWp.cell.y + Math.sin(ang) * r);
    }
  }

  let bestBridgeScore = Infinity;
  let bestApproachDist = Infinity;

  for (const cand of candidateCells) {
    const leg1 = findSafeRouteAStar(grid, {
      start: fromWp.cell,
      goal: cand,
      maxSlopeDeg: opts.maxSlopeDeg,
      avoidCraters: opts.avoidCraters,
      rockMarginM: opts.rockMarginM,
      mode: opts.mode,
      blockedCells: opts.blockedCells,
    });
    if (!leg1.found) continue;

    const leg2 = findSafeRouteAStar(grid, {
      start: cand,
      goal: toWp.cell,
      maxSlopeDeg: opts.maxSlopeDeg,
      avoidCraters: opts.avoidCraters,
      rockMarginM: opts.rockMarginM,
      mode: opts.mode,
      blockedCells: opts.blockedCells,
    });

    const geo = cellToPatchLatLon(
      landingLatDeg,
      landingLonDeg,
      cand,
      grid.size,
      grid.cellMeters
    );

    if (leg2.found) {
      const totalKm = Math.round((leg1.distanceKm + leg2.distanceKm) * 1000) / 1000;
      if (totalKm < bestBridgeScore) {
        bestBridgeScore = totalKm;
        detourSuggestion = {
          cell: cand,
          latDeg: Math.round(geo.latDeg * 10000) / 10000,
          lonDeg: Math.round(geo.lonDeg * 10000) / 10000,
          label: `შემოვლითი წერტილი (${toWp.letter})`,
          leg1Km: Math.round(leg1.distanceKm * 1000) / 1000,
          leg2Km: Math.round(leg2.distanceKm * 1000) / 1000,
          connectsToGoal: true,
        };
      }
    } else if (bestBridgeScore === Infinity) {
      const distToGoal = Math.hypot(cand.x - toWp.cell.x, cand.y - toWp.cell.y);
      if (distToGoal < bestApproachDist) {
        bestApproachDist = distToGoal;
        detourSuggestion = {
          cell: cand,
          latDeg: Math.round(geo.latDeg * 10000) / 10000,
          lonDeg: Math.round(geo.lonDeg * 10000) / 10000,
          label: `უსაფრთხო შემოვლითი მისადგომი (${toWp.letter}-სთან)`,
          leg1Km: Math.round(leg1.distanceKm * 1000) / 1000,
          leg2Km: 0,
          connectsToGoal: false,
        };
      }
    }
  }

  return {
    legIndex: leg.index,
    fromLetter: fromWp.letter,
    toLetter: toWp.letter,
    reason:
      leg.reason ||
      `${fromWp.letter} → ${toWp.letter} მონაკვეთზე უსაფრთხო მარშრუტი ვერ მოიძებნა.`,
    relaxedMaxSlopeDeg,
    disableCraterAvoidanceWorks,
    detourSuggestion,
  };
}

interface PairMetric {
  found: boolean;
  cost: number;
  distanceKm: number;
}

function generatePermutations(items: number[]): number[][] {
  if (items.length <= 1) return [items.slice()];
  const result: number[][] = [];
  const used = new Array<boolean>(items.length).fill(false);
  const current: number[] = [];

  function backtrack() {
    if (current.length === items.length) {
      result.push(current.slice());
      return;
    }
    for (let i = 0; i < items.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      current.push(items[i]);
      backtrack();
      current.pop();
      used[i] = false;
    }
  }

  backtrack();
  return result;
}

export function optimizeWaypointOrder(
  grid: GridInput,
  waypoints: ReadonlyArray<MissionWaypoint>,
  opts: OptimizeOrderOptions
): {
  orderedWaypoints: MissionWaypoint[];
  optimization: WaypointOptimizationResult;
  plan: MultiLegPlanResult;
} {
  const clean = assignWaypointLetters(waypoints);
  const baselinePlan = planMultiLegMission(grid, clean, {
    maxSlopeDeg: opts.maxSlopeDeg,
    avoidCraters: opts.avoidCraters,
    rockMarginM: opts.rockMarginM,
    mode: opts.mode,
    returnToStart: opts.returnToStart,
  });

  if (clean.length <= 2 || (opts.fixedEnd && clean.length <= 3)) {
    const baseCost = baselinePlan.legs.reduce(
      (sum, l) => sum + (l.found ? l.distanceMeters * (1 + l.riskScore * 0.01) : 1e9),
      0
    );
    return {
      orderedWaypoints: clean,
      plan: baselinePlan,
      optimization: {
        orderedIds: clean.map((w) => w.id),
        originalDistanceKm: baselinePlan.totalDistanceKm,
        optimizedDistanceKm: baselinePlan.totalDistanceKm,
        savedDistanceKm: 0,
        originalCost: Math.round(baseCost),
        optimizedCost: Math.round(baseCost),
        algorithm: clean.length > 7 ? 'nearest_neighbor' : 'brute_force',
        fixedEnd: opts.fixedEnd,
        returnToStart: opts.returnToStart,
        costMode: opts.mode,
        explanationKa:
          'წერტილების რაოდენობა არსებული ფიქსირებული საზღვრებით გადალაგებას არ საჭიროებს.',
      },
    };
  }

  const n = clean.length;
  const matrix: PairMetric[][] = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => ({
      found: false,
      cost: 1e12,
      distanceKm: 0,
    }))
  );

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) {
        matrix[i][j] = { found: true, cost: 0, distanceKm: 0 };
        continue;
      }
      const res: AStarResult = findSafeRouteAStar(grid, {
        start: clean[i].cell,
        goal: clean[j].cell,
        maxSlopeDeg: opts.maxSlopeDeg,
        avoidCraters: opts.avoidCraters,
        rockMarginM: opts.rockMarginM,
        mode: opts.mode,
      });
      matrix[i][j] = res.found
        ? {
            found: true,
            cost: res.totalCost,
            distanceKm: res.distanceKm,
          }
        : {
            found: false,
            cost: 1e9 + Math.hypot(clean[i].cell.x - clean[j].cell.x, clean[i].cell.y - clean[j].cell.y) * grid.cellMeters,
            distanceKm: 0,
          };
    }
  }

  const evaluateSeq = (seq: number[]): { cost: number; distanceKm: number; allFound: boolean } => {
    let cost = 0;
    let distanceKm = 0;
    let allFound = true;
    for (let k = 0; k < seq.length - 1; k++) {
      const m = matrix[seq[k]][seq[k + 1]];
      cost += m.cost;
      distanceKm += m.distanceKm;
      if (!m.found) allFound = false;
    }
    if (opts.returnToStart && seq.length >= 2) {
      const ret = matrix[seq[seq.length - 1]][seq[0]];
      cost += ret.cost;
      distanceKm += ret.distanceKm;
      if (!ret.found) allFound = false;
    }
    return { cost, distanceKm, allFound };
  };

  const originalSeq = clean.map((_, idx) => idx);
  const originalEval = evaluateSeq(originalSeq);

  const lastFixedIdx = opts.fixedEnd ? n - 1 : -1;
  const movableIndices: number[] = [];
  for (let i = 1; i < n; i++) {
    if (i !== lastFixedIdx) movableIndices.push(i);
  }

  let bestSeq = originalSeq.slice();
  let bestEval = originalEval;
  const useBruteForce = n <= 7;

  if (useBruteForce) {
    const perms = generatePermutations(movableIndices);
    for (const perm of perms) {
      const seq = [0, ...perm];
      if (opts.fixedEnd) seq.push(lastFixedIdx);
      const ev = evaluateSeq(seq);
      if (
        (ev.allFound && !bestEval.allFound) ||
        (ev.allFound === bestEval.allFound && ev.cost < bestEval.cost - 1e-6)
      ) {
        bestEval = ev;
        bestSeq = seq;
      }
    }
  } else {
    // 8 points (> 7): Nearest-Neighbor heuristic from start A (index 0)
    const remaining = new Set<number>(movableIndices);
    const seq = [0];
    let cur = 0;
    while (remaining.size > 0) {
      let pick = -1;
      let pickCost = Infinity;
      for (const cand of remaining) {
        const c = matrix[cur][cand].cost;
        if (c < pickCost) {
          pickCost = c;
          pick = cand;
        }
      }
      if (pick === -1) break;
      seq.push(pick);
      remaining.delete(pick);
      cur = pick;
    }
    if (opts.fixedEnd) seq.push(lastFixedIdx);
    const ev = evaluateSeq(seq);
    if (
      (ev.allFound && !bestEval.allFound) ||
      (ev.allFound === bestEval.allFound && ev.cost < bestEval.cost - 1e-6)
    ) {
      bestEval = ev;
      bestSeq = seq;
    }
  }

  const orderedRaw = bestSeq.map((idx) => clean[idx]);
  const orderedWaypoints = assignWaypointLetters(orderedRaw);
  const optimizedPlan = planMultiLegMission(grid, orderedWaypoints, {
    maxSlopeDeg: opts.maxSlopeDeg,
    avoidCraters: opts.avoidCraters,
    rockMarginM: opts.rockMarginM,
    mode: opts.mode,
    returnToStart: opts.returnToStart,
  });

  const savedDistanceKm =
    Math.round((baselinePlan.totalDistanceKm - optimizedPlan.totalDistanceKm) * 1000) /
    1000;
  const modeLabel =
    opts.mode === 'safest'
      ? 'უსაფრთხოების (დაბალი დახრილობა/კრატერების არიდება)'
      : opts.mode === 'fastest'
        ? 'სიჩქარის/მოკლე მანძილის'
        : 'დაბალანსებული (მანძილი + ფერდობი)';

  const algoNote = useBruteForce
    ? `ზუსტი სრული გადარჩევა (${n} წერტილი ≤ 7)`
    : `უახლოესი მეზობლის ევრისტიკა (${n} წერტილი > 7 — გლობალური ოპტიმუმი გარანტირებული არ არის)`;

  const diffNote =
    savedDistanceKm > 0.005
      ? `დაიზოგა ${savedDistanceKm.toFixed(2)} კმ`
      : savedDistanceKm < -0.005
        ? `მანძილი გაიზარდა ${Math.abs(savedDistanceKm).toFixed(2)} კმ-ით, მაგრამ შემცირდა მარშრუტის სრული ღირებულება`
        : 'არსებული რიგი უკვე ოპტიმალურია ან მინიმალური სხვაობაა';

  const explanationKa = `${diffNote}. მეთოდი: ${algoNote}. ოპტიმალურია მხოლოდ არჩეული კრიტერიუმით — ${modeLabel}${opts.fixedEnd ? ', ფიქსირებული საწყისითა და ბოლო წერტილით' : ', ფიქსირებული საწყისი წერტილით'}${opts.returnToStart ? ' (A-ში დაბრუნებით)' : ''}.`;

  return {
    orderedWaypoints,
    plan: optimizedPlan,
    optimization: {
      orderedIds: orderedWaypoints.map((w) => w.id),
      originalDistanceKm: baselinePlan.totalDistanceKm,
      optimizedDistanceKm: optimizedPlan.totalDistanceKm,
      savedDistanceKm,
      originalCost: Math.round(originalEval.cost),
      optimizedCost: Math.round(bestEval.cost),
      algorithm: useBruteForce ? 'brute_force' : 'nearest_neighbor',
      fixedEnd: opts.fixedEnd,
      returnToStart: opts.returnToStart,
      costMode: opts.mode,
      explanationKa,
    },
  };
}

function getDefaultStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    return window.localStorage;
  }
  return null;
}

export function saveMissionDraft(
  draft: PersistedMissionDraft,
  storageOverride?: StorageLike | null
): boolean {
  const storage = getDefaultStorage(storageOverride);
  if (!storage) return false;
  try {
    storage.setItem(MISSION_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function loadMissionDraft(
  storageOverride?: StorageLike | null
): PersistedMissionDraft | null {
  const storage = getDefaultStorage(storageOverride);
  if (!storage) return null;
  try {
    const raw = storage.getItem(MISSION_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedMissionDraft>;
    if (
      parsed.version !== 1 ||
      typeof parsed.siteLatDeg !== 'number' ||
      typeof parsed.siteLonDeg !== 'number' ||
      !Array.isArray(parsed.waypoints)
    ) {
      return null;
    }
    return {
      version: 1,
      savedAtIso: typeof parsed.savedAtIso === 'string' ? parsed.savedAtIso : '',
      siteLatDeg: parsed.siteLatDeg,
      siteLonDeg: parsed.siteLonDeg,
      siteLabel: typeof parsed.siteLabel === 'string' ? parsed.siteLabel : '',
      taskText: typeof parsed.taskText === 'string' ? parsed.taskText : '',
      waypoints: assignWaypointLetters(parsed.waypoints as MissionWaypoint[]),
      returnToStart: Boolean(parsed.returnToStart),
      fixedEndOptimization: Boolean(parsed.fixedEndOptimization),
      cycleStage: parsed.cycleStage === 'plan' ? 'plan' : 'task',
      constraints: parsed.constraints ?? {
        maxSlopeDeg: 22,
        avoidCraters: true,
        rockMarginM: 1.5,
        mode: 'balanced',
      },
      activePlan: parsed.activePlan ?? null,
    };
  } catch {
    return null;
  }
}

export function clearMissionDraft(storageOverride?: StorageLike | null): void {
  const storage = getDefaultStorage(storageOverride);
  if (!storage) return;
  try {
    storage.removeItem(MISSION_DRAFT_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
