import { GoogleGenAI } from '@google/genai';
import {
  computeStraightLineBaseline,
  findSafeRouteAStar,
  type PlanningMode,
  type Point,
} from './astar.ts';
import type {
  LegExecutionRecord,
  MissionPhotoSummary,
  MissionPlan,
  MissionReportRecord,
  MissionRunLog,
  MissionWaypoint,
  PhotoFeatureTarget,
  PhotoScheduleMode,
  PhotoScheduleRule,
  PlannedMissionLeg,
  WaypointActionKind,
  WaypointOptimizationResult,
} from '../types/mission.ts';
import { createReportRecord } from './missionHistory.ts';
import {
  MAX_WAYPOINTS,
  assignWaypointLetters,
  createStartWaypoint,
  createWaypointFromCell,
  formatDurationKa,
  optimizeWaypointOrder,
  planMultiLegMission,
  removeWaypointById,
  reorderWaypoints,
} from './multiWaypoint.ts';
import { validateTerrainJson, type TerrainData } from './terrain.ts';
import { analyzeTerrainFeatures, resolveGoalSpec } from './terrainFeatures.ts';

export interface AgentToolTraceStep {
  toolName: string;
  args: Record<string, unknown>;
  ok: boolean;
  result: Record<string, unknown>;
}

export interface AgentActionBundle {
  goalCell?: Point;
  constraints?: {
    maxSlopeDeg: number;
    avoidCraters: boolean;
    rockMarginM: number;
    mode: PlanningMode;
  };
  plannedRoute?: {
    found: boolean;
    path: Point[];
    distanceKm: number;
    distanceMeters: number;
    steepestSlopeDeg: number;
    uphillMeters: number;
    riskScore: number;
    craterRimsAvoided: number;
    stepSlopesDeg: number[];
    exploredCount: number;
    reason?: string;
  };
  driveCommand?: 'start' | 'stop' | 'none';
  photoRequests?: Array<{ label: string }>;
  photoSchedule?: PhotoScheduleRule[];
  waypoints?: MissionWaypoint[];
  returnToStart?: boolean;
  multiLegPlan?: {
    legs: PlannedMissionLeg[];
    totalDistanceKm: number;
    totalEstimatedTimeSec: number;
    maxSlopeDeg: number;
    overallRiskScore: number;
    allReachable: boolean;
    unreachableLegIndex: number | null;
    optimization?: WaypointOptimizationResult | null;
  };
}

export interface AgentLastRunSummary {
  mode: 'manual' | 'agent';
  distanceKm: number;
  elapsedSec: number;
  steepestSlopeDeg: number;
  collisions: number;
  replans: number;
  rocksAvoided: number;
  craterRimsAvoided: number;
  completed: boolean;
}

export interface AgentRoverState {
  latDeg: number;
  lonDeg: number;
  elevationMeters: number;
  slopeDeg: number;
  cautionDeg: number;
  forbiddenDeg: number;
  rockAbundance: number;
  avoidCraters: boolean;
  rockMarginM: number;
  mode: PlanningMode;
  landingLatDeg: number;
  landingLonDeg: number;
  siteLabel: string;
  startCell: Point;
  roverCell: Point;
  goalCell: Point | null;
  drivingActive: boolean;
  collisions: number;
  replans: number;
  rocksAvoided: number;
  craterRimsAvoided: number;
  terrain: TerrainData;
  photosSummary?: MissionPhotoSummary[];
  lastRunSummary?: AgentLastRunSummary | null;
  waypoints?: MissionWaypoint[];
  returnToStart?: boolean;
  fixedEnd?: boolean;
}

export type AgentRequestPhase = 'plan' | 'report' | 'execute';

export interface AgentApiResult {
  status: number;
  ok: boolean;
  errorCode?: string;
  error?: string;
  model?: string;
  reply?: string;
  trace?: AgentToolTraceStep[];
  actions?: AgentActionBundle;
  plan?: MissionPlan;
  report?: MissionReportRecord;
}

export interface AgentHealthStatus {
  ok: true;
  configured: boolean;
  ready: boolean;
  model: string;
  reason?: string;
}

export function getAgentHealthStatus(opts: {
  apiKey?: string;
  model?: string;
} = {}): AgentHealthStatus {
  const apiKey = (opts.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const model = (opts.model ?? process.env.GEMINI_MODEL ?? 'gemini-4-hydrogen').trim();
  const configured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  return {
    ok: true,
    configured,
    ready: configured,
    model,
    reason: configured
      ? undefined
      : 'GEMINI_API_KEY სერვერზე არ არის კონფიგურირებული — ხელმისაწვდომია ხელით ტარება და A* დაგეგმვა.',
  };
}

export interface InteractionLikeResponse {
  id?: string;
  output_text?: string;
  steps?: Array<Record<string, unknown>>;
  outputs?: Array<Record<string, unknown>>;
}

export interface InteractionLikeClient {
  createInteraction: (params: Record<string, unknown>) => Promise<InteractionLikeResponse>;
}

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 20;
const ipBuckets = new Map<string, number[]>();

export function resetAgentRateLimits(): void {
  ipBuckets.clear();
}

export function checkAgentRateLimit(ip: string, nowMs = Date.now()): {
  allowed: boolean;
  retryAfterSec?: number;
} {
  const key = ip || 'unknown';
  const prev = ipBuckets.get(key) ?? [];
  const fresh = prev.filter((t) => nowMs - t < RATE_WINDOW_MS);
  if (fresh.length >= RATE_MAX_REQUESTS) {
    const oldest = fresh[0];
    const retryAfterSec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (nowMs - oldest)) / 1000));
    ipBuckets.set(key, fresh);
    return { allowed: false, retryAfterSec };
  }
  fresh.push(nowMs);
  ipBuckets.set(key, fresh);
  return { allowed: true };
}

function isPointLike(v: unknown, size: number): v is Point {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.x === 'number' &&
    typeof o.y === 'number' &&
    Number.isInteger(o.x) &&
    Number.isInteger(o.y) &&
    o.x >= 0 &&
    o.x < size &&
    o.y >= 0 &&
    o.y < size
  );
}

export function validateAgentRequestPayload(
  body: unknown,
  fallbackTerrain?: TerrainData | null
):
  | {
      ok: true;
      phase: AgentRequestPhase;
      message: string;
      roverState: AgentRoverState;
      runLog: MissionRunLog | null;
    }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return {
      ok: false,
      error: 'მოთხოვნა უნდა შეიცავდეს message და roverState ველებს.',
    };
  }
  const obj = body as Record<string, unknown>;
  const phase: AgentRequestPhase =
    obj.phase === 'plan' || obj.phase === 'report' || obj.phase === 'execute'
      ? obj.phase
      : 'execute';

  if (typeof obj.message !== 'string') {
    return { ok: false, error: 'ველი message უნდა იყოს ტექსტი.' };
  }
  const message = obj.message.trim();
  if (message.length === 0) {
    return { ok: false, error: 'ბრძანების ტექსტი ცარიელია.' };
  }
  if (message.length > 800) {
    return {
      ok: false,
      error: 'ბრძანების ტექსტი ძალიან გრძელია (მაქსიმუმ 800 სიმბოლო).',
    };
  }

  if (!obj.roverState || typeof obj.roverState !== 'object') {
    return { ok: false, error: 'ველი roverState აუცილებელია.' };
  }
  const rs = obj.roverState as Record<string, unknown>;

  let terrain: TerrainData | null = null;
  if (rs.terrain && typeof rs.terrain === 'object') {
    const val = validateTerrainJson(rs.terrain);
    if (!val.ok) {
      return { ok: false, error: `roverState.terrain არავალიდურია: ${val.error}` };
    }
    terrain = val.data;
  } else if (fallbackTerrain) {
    terrain = fallbackTerrain;
  }

  if (!terrain) {
    return {
      ok: false,
      error: 'roverState.terrain რელიეფის ბადე აუცილებელია მარშრუტის დასაგეგმად.',
    };
  }

  const num = (v: unknown, def: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def;

  const center = Math.floor(terrain.size / 2);
  const startCell = isPointLike(rs.startCell, terrain.size)
    ? rs.startCell
    : { x: center, y: center };
  const roverCell = isPointLike(rs.roverCell, terrain.size)
    ? rs.roverCell
    : startCell;
  const goalCell = isPointLike(rs.goalCell, terrain.size) ? rs.goalCell : null;

  const rawMode = rs.mode;
  const mode: PlanningMode =
    rawMode === 'safest' || rawMode === 'fastest' || rawMode === 'balanced'
      ? rawMode
      : 'balanced';

  const lastRunRaw = rs.lastRunSummary as Record<string, unknown> | undefined | null;
  let lastRunSummary: AgentLastRunSummary | null = null;
  if (lastRunRaw && typeof lastRunRaw === 'object') {
    lastRunSummary = {
      mode: lastRunRaw.mode === 'manual' ? 'manual' : 'agent',
      distanceKm: num(lastRunRaw.distanceKm, 0, 0, 500),
      elapsedSec: num(lastRunRaw.elapsedSec, 0, 0, 86400),
      steepestSlopeDeg: num(lastRunRaw.steepestSlopeDeg, 0, 0, 90),
      collisions: Math.round(num(lastRunRaw.collisions, 0, 0, 9999)),
      replans: Math.round(num(lastRunRaw.replans, 0, 0, 9999)),
      rocksAvoided: Math.round(num(lastRunRaw.rocksAvoided, 0, 0, 9999)),
      craterRimsAvoided: Math.round(num(lastRunRaw.craterRimsAvoided, 0, 0, 9999)),
      completed: lastRunRaw.completed === true,
    };
  }

  const rawPhotos = Array.isArray(rs.photosSummary) ? rs.photosSummary : [];
  const photosSummary: MissionPhotoSummary[] = rawPhotos
    .slice(0, 120)
    .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object')
    .map((p, idx) => ({
      id: typeof p.id === 'string' ? p.id.slice(0, 80) : `photo_${idx + 1}`,
      sequence: Math.round(num(p.sequence, idx + 1, 1, 9999)),
      timeUtc: typeof p.timeUtc === 'string' ? p.timeUtc.slice(0, 40) : '',
      latDeg: num(p.latDeg, 0, -90, 90),
      lonDeg: num(p.lonDeg, 0, -180, 180),
      heightMeters: num(p.heightMeters, 0, -15000, 15000),
      slopeDeg: num(p.slopeDeg, 0, 0, 90),
      trigger:
        p.trigger === 'scheduled' || p.trigger === 'agent' || p.trigger === 'manual'
          ? p.trigger
          : 'manual',
      label: typeof p.label === 'string' ? p.label.slice(0, 120) : 'კადრი',
    }));

  let runLog: MissionRunLog | null = null;
  if (obj.runLog && typeof obj.runLog === 'object') {
    const rl = obj.runLog as Record<string, unknown>;
    const rlPhotos: MissionPhotoSummary[] = Array.isArray(rl.photos)
      ? rl.photos
          .slice(0, 120)
          .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object')
          .map((p, idx) => ({
            id: typeof p.id === 'string' ? p.id.slice(0, 80) : `photo_${idx + 1}`,
            sequence: Math.round(num(p.sequence, idx + 1, 1, 9999)),
            timeUtc: typeof p.timeUtc === 'string' ? p.timeUtc.slice(0, 40) : '',
            latDeg: num(p.latDeg, 0, -90, 90),
            lonDeg: num(p.lonDeg, 0, -180, 180),
            heightMeters: num(p.heightMeters, 0, -15000, 15000),
            slopeDeg: num(p.slopeDeg, 0, 0, 90),
            trigger:
              p.trigger === 'scheduled' || p.trigger === 'agent' || p.trigger === 'manual'
                ? p.trigger
                : 'manual',
            label: typeof p.label === 'string' ? p.label.slice(0, 120) : 'კადრი',
          }))
      : [];
    runLog = {
      missionId: typeof rl.missionId === 'string' ? rl.missionId.slice(0, 80) : undefined,
      taskText: typeof rl.taskText === 'string' ? rl.taskText.slice(0, 800) : message,
      siteLabel:
        typeof rl.siteLabel === 'string' && rl.siteLabel.trim()
          ? rl.siteLabel.slice(0, 120)
          : typeof rs.siteLabel === 'string' && rs.siteLabel.trim()
            ? rs.siteLabel.slice(0, 120)
            : 'მთვარის ზონა',
      outcome:
        rl.outcome === 'completed' || rl.outcome === 'stopped' || rl.outcome === 'failed'
          ? rl.outcome
          : 'stopped',
      failureReason:
        typeof rl.failureReason === 'string' ? rl.failureReason.slice(0, 280) : undefined,
      planDistanceKm: num(rl.planDistanceKm, 0, 0, 500),
      actualDistanceKm: num(rl.actualDistanceKm, 0, 0, 500),
      planMaxSlopeDeg: num(rl.planMaxSlopeDeg, 0, 0, 90),
      actualMaxSlopeDeg: num(rl.actualMaxSlopeDeg, 0, 0, 90),
      maxSlopeLimitDeg: num(rl.maxSlopeLimitDeg, 25, 5, 45),
      elapsedSec: num(rl.elapsedSec, 0, 0, 86400),
      collisions: Math.round(num(rl.collisions, 0, 0, 9999)),
      replans: Math.round(num(rl.replans, 0, 0, 9999)),
      rocksAvoided: Math.round(num(rl.rocksAvoided, 0, 0, 9999)),
      craterRimsAvoided: Math.round(num(rl.craterRimsAvoided, 0, 0, 9999)),
      photosCount: Math.round(num(rl.photosCount, rlPhotos.length, 0, 500)),
      photos: rlPhotos,
      planPath: Array.isArray(rl.planPath)
        ? rl.planPath.filter((p): p is Point => isPointLike(p, terrain.size))
        : [],
      actualPath: Array.isArray(rl.actualPath)
        ? rl.actualPath.filter((p): p is Point => isPointLike(p, terrain.size))
        : [],
      gridSize: terrain.size,
      cellMeters: terrain.cellMeters,
      heights: [],
      goalCell: isPointLike(rl.goalCell, terrain.size) ? rl.goalCell : goalCell,
      waypoints: Array.isArray(rl.waypoints)
        ? assignWaypointLetters(
            rl.waypoints
              .slice(0, MAX_WAYPOINTS)
              .filter(
                (w): w is Record<string, unknown> =>
                  Boolean(w) && typeof w === 'object' && isPointLike((w as { cell?: unknown }).cell, terrain.size)
              )
              .map((w, idx) => ({
                id: typeof w.id === 'string' ? w.id.slice(0, 60) : `wp_${idx}`,
                letter: typeof w.letter === 'string' ? w.letter.slice(0, 4) : String.fromCharCode(65 + idx),
                label: typeof w.label === 'string' ? w.label.slice(0, 120) : `წერტილი ${idx + 1}`,
                cell: w.cell as Point,
                latDeg: num(w.latDeg, 0, -90, 90),
                lonDeg: num(w.lonDeg, 0, -180, 180),
                action:
                  w.action === 'photo' || w.action === 'wait' || w.action === 'none'
                    ? w.action
                    : 'none',
                waitSec:
                  w.action === 'wait' ? Math.round(num(w.waitSec, 5, 1, 120)) : undefined,
                isStart: idx === 0,
              }))
          )
        : undefined,
      legs: Array.isArray(rl.legs)
        ? rl.legs
            .slice(0, 16)
            .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === 'object')
            .map((l, idx) => ({
              legIndex: Math.round(num(l.legIndex ?? l.index, idx, 0, 32)),
              fromLetter: typeof l.fromLetter === 'string' ? l.fromLetter.slice(0, 4) : 'A',
              toLetter: typeof l.toLetter === 'string' ? l.toLetter.slice(0, 4) : 'B',
              fromLabel: typeof l.fromLabel === 'string' ? l.fromLabel.slice(0, 120) : '',
              toLabel: typeof l.toLabel === 'string' ? l.toLabel.slice(0, 120) : '',
              colorHex: typeof l.colorHex === 'string' ? l.colorHex.slice(0, 16) : '#5FD0C5',
              status:
                l.status === 'completed' ||
                l.status === 'skipped' ||
                l.status === 'stopped' ||
                l.status === 'failed' ||
                l.status === 'active' ||
                l.status === 'pending'
                  ? l.status
                  : 'completed',
              failureReason:
                typeof l.failureReason === 'string'
                  ? l.failureReason.slice(0, 240)
                  : typeof l.reason === 'string'
                    ? l.reason.slice(0, 240)
                    : undefined,
              plannedDistanceKm: num(l.plannedDistanceKm, 0, 0, 500),
              actualDistanceKm: num(l.actualDistanceKm, 0, 0, 500),
              plannedMaxSlopeDeg: num(l.plannedMaxSlopeDeg ?? l.maxSlopeDeg, 0, 0, 90),
              actualMaxSlopeDeg: num(l.actualMaxSlopeDeg ?? l.maxSlopeDeg, 0, 0, 90),
              elapsedSec: num(l.elapsedSec, 0, 0, 86400),
              collisions: Math.round(num(l.collisions, 0, 0, 9999)),
              replans: Math.round(num(l.replans, 0, 0, 9999)),
              photosCount: Math.round(num(l.photosCount, 0, 0, 500)),
            }))
        : undefined,
      visitedOrder: Array.isArray(rl.visitedOrder)
        ? rl.visitedOrder
            .slice(0, 20)
            .filter((s): s is string => typeof s === 'string')
            .map((s) => s.slice(0, 12))
        : undefined,
      returnToStart: typeof rl.returnToStart === 'boolean' ? rl.returnToStart : undefined,
      events: Array.isArray(rl.events)
        ? rl.events
            .slice(-40)
            .filter((e): e is { tSec: number; kind: MissionRunLog['events'][number]['kind']; messageKa: string } =>
              Boolean(e) && typeof e === 'object' && typeof (e as { messageKa?: unknown }).messageKa === 'string'
            )
            .map((e) => ({
              tSec: num(e.tSec, 0, 0, 86400),
              kind: e.kind ?? 'waypoint',
              messageKa: String(e.messageKa).slice(0, 200),
            }))
        : [],
    };
  }

  const parsedWaypoints: MissionWaypoint[] | undefined = Array.isArray(rs.waypoints)
    ? assignWaypointLetters(
        rs.waypoints
          .slice(0, MAX_WAYPOINTS)
          .filter(
            (w): w is Record<string, unknown> =>
              Boolean(w) &&
              typeof w === 'object' &&
              isPointLike((w as { cell?: unknown }).cell, terrain.size)
          )
          .map((w, idx) => ({
            id: typeof w.id === 'string' && w.id.trim() ? w.id.slice(0, 60) : `wp_${idx + 1}`,
            letter: typeof w.letter === 'string' ? w.letter.slice(0, 4) : String.fromCharCode(65 + idx),
            label: typeof w.label === 'string' && w.label.trim() ? w.label.slice(0, 120) : `წერტილი ${idx + 1}`,
            cell: w.cell as Point,
            latDeg: num(w.latDeg, num(rs.landingLatDeg, -89.45, -90, 90), -90, 90),
            lonDeg: num(w.lonDeg, num(rs.landingLonDeg, -137.3, -180, 180), -180, 180),
            action:
              w.action === 'photo' || w.action === 'wait' || w.action === 'none'
                ? w.action
                : 'none',
            waitSec:
              w.action === 'wait' ? Math.round(num(w.waitSec, 5, 1, 120)) : undefined,
            isStart: idx === 0,
          }))
      )
    : undefined;

  return {
    ok: true,
    phase,
    message,
    runLog,
    roverState: {
      latDeg: num(rs.latDeg, -89.45, -90, 90),
      lonDeg: num(rs.lonDeg, -137.3, -180, 180),
      elevationMeters: num(rs.elevationMeters, 0, -15000, 15000),
      slopeDeg: num(rs.slopeDeg, 0, 0, 90),
      cautionDeg: num(rs.cautionDeg, 15, 3, 40),
      forbiddenDeg: num(rs.forbiddenDeg, 25, 5, 45),
      rockAbundance: num(rs.rockAbundance, 1.0, 0, 2),
      avoidCraters: rs.avoidCraters !== false,
      rockMarginM: num(rs.rockMarginM, 1.5, 0.5, 6),
      mode,
      landingLatDeg: num(rs.landingLatDeg, -89.45, -90, 90),
      landingLonDeg: num(rs.landingLonDeg, -137.3, -180, 180),
      siteLabel:
        typeof rs.siteLabel === 'string' && rs.siteLabel.trim()
          ? rs.siteLabel.trim().slice(0, 120)
          : 'მთვარის ზონა',
      startCell,
      roverCell,
      goalCell,
      drivingActive: rs.drivingActive === true,
      collisions: Math.round(num(rs.collisions, 0, 0, 9999)),
      replans: Math.round(num(rs.replans, 0, 0, 9999)),
      rocksAvoided: Math.round(num(rs.rocksAvoided, 0, 0, 9999)),
      craterRimsAvoided: Math.round(num(rs.craterRimsAvoided, 0, 0, 9999)),
      terrain,
      photosSummary,
      lastRunSummary,
      waypoints: parsedWaypoints,
      returnToStart: rs.returnToStart === true,
      fixedEnd: rs.fixedEnd === true,
    },
  };
}

export const AGENT_TOOL_DECLARATIONS = [
  {
    type: 'function',
    name: 'set_goal',
    description:
      'Sets the rover navigation goal by lat/lon coordinates, grid cell (cellX/cellY), named terrain feature (hill, crater_rim, flat, start, north, south, east, west), or distanceKm.',
    parameters: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Target lunar latitude in degrees (-90..90).' },
        lon: { type: 'number', description: 'Target lunar longitude in degrees (-180..180).' },
        feature: {
          type: 'string',
          description:
            'Named feature in Georgian or English, e.g. "ბორცვი", "კრატერის კიდე", "ვაკე", "საწყისი წერტილი", "ციცაბო კლდე", "north", "hill", "start".',
        },
        distanceKm: {
          type: 'number',
          description: 'Target distance from start in kilometers (e.g. 5 for 5 km).',
        },
        cellX: { type: 'number', description: 'Optional local grid X index.' },
        cellY: { type: 'number', description: 'Optional local grid Y index.' },
      },
    },
  },
  {
    type: 'function',
    name: 'set_constraints',
    description:
      'Updates navigation safety constraints: maximum allowed slope angle (degrees), crater avoidance toggle, boulder clearance margin (meters), and planning mode.',
    parameters: {
      type: 'object',
      properties: {
        maxSlope: {
          type: 'number',
          description: 'Maximum traversable slope in degrees (5..45).',
        },
        avoidCraters: {
          type: 'boolean',
          description: 'Whether global A* and local sensor must avoid crater rims/bowls.',
        },
        rockMargin: {
          type: 'number',
          description: 'Minimum lateral clearance around rocks in meters (0.5..6.0).',
        },
        mode: {
          type: 'string',
          enum: ['safest', 'balanced', 'fastest'],
          description: 'Pathfinding trade-off mode.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'plan_route',
    description:
      'Runs deterministic A* pathfinding on the real DEM heights grid from the rover cell to the active goal cell using current constraints.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'start_drive',
    description:
      'Starts autonomous rover driving along the safe planned A* route. Only succeeds if plan_route found a safe route.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'stop',
    description: 'Immediately stops autonomous driving.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'get_status',
    description:
      'Returns the rover real telemetry, active constraints, current goal, and detected nearby topographic features.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'explain_last_run',
    description:
      'Returns recorded metrics from the most recent completed or active drive (distance, time, steepest slope, collisions, re-plans, rocks avoided, crater rims avoided).',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'take_photo',
    description:
      'Queues a simulated mast-camera PNG + sidecar JSON capture from the rover current position. Note: captures are 3D simulation renders, never real lunar photos.',
    parameters: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          description: 'Short Georgian label describing what the frame captures (e.g. "ბორცვის ხედი", "კრატერის კიდე").',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'schedule_photos',
    description:
      'Schedules autonomous rover stops during mission execution to capture mast-camera photos every N km, at terrain features (crater_edge, ridge, rock, hill), or at route waypoints.',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['every_km', 'at_features', 'at_waypoints'],
          description: 'Trigger mode for autonomous photo stops.',
        },
        everyKm: {
          type: 'number',
          description: 'Distance interval in km when mode="every_km" (0.2 to 5.0, e.g. 0.5 or 1).',
        },
        features: {
          type: 'array',
          items: { type: 'string', enum: ['crater_edge', 'ridge', 'rock', 'hill'] },
          description: 'Target features when mode="at_features".',
        },
        label: {
          type: 'string',
          description: 'Optional Georgian caption prefix for scheduled frames.',
        },
      },
      required: ['mode'],
    },
  },
  {
    type: 'function',
    name: 'list_photos',
    description:
      'Lists simulated mast-camera photos already saved in the active mission folder with coordinates, timestamps, and triggers.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'add_waypoint',
    description:
      'Adds a mission waypoint (B..H, max 8 total including A start) by lat/lon, grid cell (cellX/cellY), named terrain feature (hill, crater_rim, flat, north, south, east, west), or distanceKm, with optional arrival action ("none", "photo", "wait").',
    parameters: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Target latitude in degrees (-90..90).' },
        lon: { type: 'number', description: 'Target longitude in degrees (-180..180).' },
        feature: {
          type: 'string',
          description:
            'Named feature in Georgian or English, e.g. "ბორცვი", "კრატერის კიდე", "ვაკე", "north", "east", "hill".',
        },
        distanceKm: { type: 'number', description: 'Target distance in km.' },
        cellX: { type: 'number', description: 'Optional local grid X index.' },
        cellY: { type: 'number', description: 'Optional local grid Y index.' },
        label: { type: 'string', description: 'Optional Georgian waypoint name.' },
        action: {
          type: 'string',
          enum: ['none', 'photo', 'wait'],
          description: 'Action to execute upon arriving at this waypoint.',
        },
        waitSec: {
          type: 'number',
          description: 'Wait duration in seconds (1..120) when action="wait".',
        },
        insertIndex: {
          type: 'number',
          description: 'Optional 1-based insertion index after start A.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'remove_waypoint',
    description: 'Removes a non-start waypoint by its id or letter (e.g. "B", "C") and re-letters the remaining points.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Waypoint id or letter ("B".."H").' },
      },
      required: ['id'],
    },
  },
  {
    type: 'function',
    name: 'reorder',
    description: 'Reorders non-start mission waypoints given an ordered array of ids or letters (start A always stays first).',
    parameters: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ordered waypoint ids or letters (e.g. ["A", "C", "B", "D"]).',
        },
      },
      required: ['ids'],
    },
  },
  {
    type: 'function',
    name: 'set_point_action',
    description: 'Sets the arrival action (none, photo, wait) on a mission waypoint identified by id or letter.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Waypoint id or letter ("A".."H").' },
        action: { type: 'string', enum: ['none', 'photo', 'wait'] },
        waitSec: { type: 'number', description: 'Wait duration in seconds (1..120) when action="wait".' },
      },
      required: ['id', 'action'],
    },
  },
  {
    type: 'function',
    name: 'optimize_order',
    description:
      'Optimizes waypoint order on real A* route costs with fixed start A and optional fixedEnd/returnToStart. Exact brute force up to 7 points, nearest-neighbor heuristic at 8 points.',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['safest', 'balanced', 'fastest'],
          description: 'Cost criterion for optimization.',
        },
        fixedEnd: {
          type: 'boolean',
          description: 'Keep the final waypoint fixed at the end.',
        },
        returnToStart: {
          type: 'boolean',
          description: 'Also return from the final waypoint back to A.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'plan_mission',
    description:
      'Plans every leg (A->B, B->C, ..., optional return -> A) across the current waypoints list using real-data A* and active constraints.',
    parameters: {
      type: 'object',
      properties: {
        returnToStart: {
          type: 'boolean',
          description: 'Optional override to add return leg from last waypoint back to start A.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'start_mission',
    description:
      'Starts autonomous leg-by-leg mission execution. Blocked during PLAN phase prior to user approval and blocked if any leg is unsafe/impossible.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
] as const;

const SYSTEM_INSTRUCTION = [
  'შენ ხარ მთვარის როვერის ავტონომიური ნავიგაციის ინჟინერი-აგენტი.',
  'უპასუხე მხოლოდ ქართულ ენაზე, მოკლედ, ზუსტად და ტექნიკურად პატიოსნად.',
  'აუცილებელი წესები:',
  '1) ნებისმიერი მოქმედებისთვის ან მონაცემის მისაღებად აუცილებლად გამოიძახე ხელმისაწვდომი ხელსაწყოები (tools).',
  '2) საბოლოო ქართულ პასუხში შეგიძლია გამოიყენო მხოლოდ ის რიცხვები, კოორდინატები, მანძილები და დახრები, რომლებიც ხელსაწყოების პასუხში (tool results) დაბრუნდა. არასოდეს მოიგონო რიცხვი ან შედეგი.',
  '3) ერთწერტილიანი მარშრუტის დაგეგმვისთვის: set_constraints -> set_goal -> plan_route. მრავალწერტილიანი (A->B->C->D...) მისიისთვის გამოიყენე add_waypoint, remove_waypoint, reorder, set_point_action, საჭიროების შემთხვევაში optimize_order, და აუცილებლად plan_mission. დაგეგმვის (PLAN) ფაზაში start_drive / start_mission არ გამოიძახო.',
  '4) თუ მომხმარებელი ითხოვს ფოტოების გადაღებას მარშრუტზე (მაგ. კრატერებთან, ქვებთან, ყოველ კმ-ზე ან წერტილზე), გამოიძახე schedule_photos ან set_point_action(action="photo"). ახლავე გადაღებისთვის -> take_photo, სიისთვის -> list_photos.',
  '5) თუ რომელიმე ეტაპი (leg) ან მარშრუტი აბრუნებს found=false (allReachable=false), არასოდეს დაძრა როვერი და არ გამოტოვო მონაკვეთი ჩუმად — გულახდილად დაასახელე რომელი ეტაპი ვერ გაიარა და რატომ, და შესთავაზე წერტილის შეცვლა, შეზღუდვის შერბილება, გამოტოვება ან შემოვლა.',
  '6) თუ მომხმარებლის მოთხოვნა გაურკვეველია, უაზროა ან არ ეხება მთვარის როვერის ნავიგაციას, არ შეცვალო მიზანი და არ დაძრა როვერი — გამოიძახე get_status და თავაზიანად აუხსენი, რა ბრძანებები შეუძლია მისცეს.',
  '7) თუ მოთხოვნილი მანძილი (მაგ. 5 კმ) აღემატება აქტიური რუკის რადიუსს, აუცილებლად აღნიშნე ხელსაწყოს მიერ დაბრუნებული ფაქტობრივი შეზღუდვა და რეალური მანძილი.',
  '8) optimize_order-ის გამოყენებისას აუცილებლად აღნიშნე დაზოგილი მანძილი და ის, რომ ოპტიმიზაცია ეხება მხოლოდ არჩეულ კრიტერიუმს (ხოლო 8 წერტილზე გამოიყენება ევრისტიკა).',
  '9) ყოველთვის იყავი გულახდილი: ქვები გენერირებულია სტატისტიკური მოდელით, ხოლო როვერის კამერის ფოტოები არის 3D სიმულაციის კადრები და არა ნამდვილი მთვარის ფოტოები.',
].join('\n');

const PLAN_PHASE_INSTRUCTION =
  SYSTEM_INSTRUCTION +
  '\n[მიმდინარე ფაზა: PLAN] მომხმარებელი ჯერ ამოწმებს გეგმას. დააყენე შეზღუდვები, წერტილები/მიზანი, ფოტოგრაფირების ან მოცდის მოქმედებები და გამოთვალე მარშრუტი (plan_route ან plan_mission), მაგრამ არავითარ შემთხვევაში არ დაძრა როვერი. მოკლედ ახსენი გეგმა, რისკი და რა შეიძლება წავიდეს არასწორად.';

const REPORT_PHASE_SYSTEM_INSTRUCTION = [
  'შენ ხარ მთვარის როვერის მისიის ანალიტიკოსი.',
  'დაწერე მისიის შემაჯამებელი ანგარიში მხოლოდ ქართულ ენაზე.',
  'კრიტიკული წესები:',
  '1) გამოიყენე მხოლოდ და მხოლოდ მოწოდებულ RunLog JSON-ში არსებული ზუსტი რიცხვები (მანძილი, დრო, მაქს. დახრა, შეჯახებები, ხელახალი გეგმვები, ქვები, კრატერები, თითოეული ეტაპის სტატუსი/მანძილი, გადაღებული ფოტოების რაოდენობა და კოორდინატები). არასოდეს გამოიგონო დამატებითი რიცხვი.',
  '2) თუ collisions > 0 ან outcome !== "completed" ან რომელიმე ეტაპი არის skipped/failed, არავითარ შემთხვევაში არ შეაფასო მისია როგორც სრულად უპრობლემოდ წარმატებული. გულახდილად დაასახელე რა წავიდა არასწორად და რატომ.',
  '3) მრავალეტაპიან მისიაზე მოკლედ შეაჯამე ეტაპების გავლა (visitedOrder და legs).',
  '4) აუცილებლად მიუთითე გადაღებული ფოტოების ზუსტი რაოდენობა (photosCount) და სად/როდის გადაიღო, ასევე გარკვევით აღნიშნე: "სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო".',
  '5) აუცილებლად აღნიშნე, რომ გზაზე არსებული ქვები სტატისტიკური მოდელითაა განლაგებული და არ წარმოადგენს რეალური კოორდინატების რუკას.',
].join('\n');

export function executeServerTool(
  toolName: string,
  args: Record<string, unknown>,
  state: AgentRoverState,
  actions: AgentActionBundle,
  phase: AgentRequestPhase = 'execute'
): { ok: boolean; result: Record<string, unknown> } {
  const grid = {
    size: state.terrain.size,
    cellMeters: state.terrain.cellMeters,
    heights: state.terrain.heights,
  };

  switch (toolName) {
    case 'set_constraints': {
      const nextMaxSlope =
        typeof args.maxSlope === 'number' && Number.isFinite(args.maxSlope)
          ? Math.max(5, Math.min(45, Math.round(args.maxSlope)))
          : state.forbiddenDeg;
      const nextAvoidCraters =
        typeof args.avoidCraters === 'boolean' ? args.avoidCraters : state.avoidCraters;
      const nextRockMargin =
        typeof args.rockMargin === 'number' && Number.isFinite(args.rockMargin)
          ? Math.max(0.5, Math.min(6, Math.round(args.rockMargin * 10) / 10))
          : state.rockMarginM;
      const nextMode: PlanningMode =
        args.mode === 'safest' || args.mode === 'fastest' || args.mode === 'balanced'
          ? args.mode
          : state.mode;

      state.forbiddenDeg = nextMaxSlope;
      state.avoidCraters = nextAvoidCraters;
      state.rockMarginM = nextRockMargin;
      state.mode = nextMode;

      actions.constraints = {
        maxSlopeDeg: nextMaxSlope,
        avoidCraters: nextAvoidCraters,
        rockMarginM: nextRockMargin,
        mode: nextMode,
      };

      return {
        ok: true,
        result: {
          maxSlopeDeg: nextMaxSlope,
          avoidCraters: nextAvoidCraters,
          rockMarginM: nextRockMargin,
          mode: nextMode,
        },
      };
    }

    case 'set_goal': {
      const resolution = resolveGoalSpec(
        grid,
        state.landingLatDeg,
        state.landingLonDeg,
        state.startCell,
        state.forbiddenDeg,
        {
          lat: typeof args.lat === 'number' ? args.lat : undefined,
          lon: typeof args.lon === 'number' ? args.lon : undefined,
          cellX: typeof args.cellX === 'number' ? args.cellX : undefined,
          cellY: typeof args.cellY === 'number' ? args.cellY : undefined,
          feature: typeof args.feature === 'string' ? args.feature : undefined,
          distanceKm: typeof args.distanceKm === 'number' ? args.distanceKm : undefined,
        }
      );

      if (!resolution.ok || !resolution.cell) {
        return {
          ok: false,
          result: { ok: false, error: resolution.error || 'მიზანი ვერ დაყენდა.' },
        };
      }

      state.goalCell = resolution.cell;
      actions.goalCell = resolution.cell;
      return {
        ok: true,
        result: {
          ok: true,
          cellX: resolution.cell.x,
          cellY: resolution.cell.y,
          latDeg: Number((resolution.latDeg ?? state.landingLatDeg).toFixed(4)),
          lonDeg: Number((resolution.lonDeg ?? state.landingLonDeg).toFixed(4)),
          matchedFeature: resolution.matchedFeature,
          straightDistanceMeters: Math.round(resolution.distanceFromStartM ?? 0),
          clampedNote: resolution.clampedNote ?? null,
        },
      };
    }

    case 'plan_route': {
      if (!state.goalCell) {
        return {
          ok: false,
          result: {
            found: false,
            error: 'მიზანი ჯერ არ არის არჩეული. ჯერ გამოიძახეთ set_goal.',
          },
        };
      }

      const route = findSafeRouteAStar(grid, {
        start: state.roverCell,
        goal: state.goalCell,
        maxSlopeDeg: state.forbiddenDeg,
        avoidCraters: state.avoidCraters,
        rockMarginM: state.rockMarginM,
        mode: state.mode,
      });

      const baseline = computeStraightLineBaseline(
        grid,
        state.roverCell,
        state.goalCell,
        state.forbiddenDeg
      );

      actions.plannedRoute = {
        found: route.found,
        path: route.path,
        distanceKm: Number(route.distanceKm.toFixed(3)),
        distanceMeters: Math.round(route.distanceMeters),
        steepestSlopeDeg: Number(route.steepestSlopeDeg.toFixed(2)),
        uphillMeters: route.uphillMeters ?? 0,
        riskScore: route.riskScore ?? (route.found ? 0 : 100),
        craterRimsAvoided: route.craterRimsAvoided ?? 0,
        stepSlopesDeg: route.stepSlopesDeg,
        exploredCount: route.exploredCount,
        reason: route.reason,
      };

      return {
        ok: route.found,
        result: {
          found: route.found,
          distanceMeters: Math.round(route.distanceMeters),
          distanceKm: Number(route.distanceKm.toFixed(3)),
          steepestSlopeDeg: Number(route.steepestSlopeDeg.toFixed(2)),
          maxSlopeLimitDeg: state.forbiddenDeg,
          uphillMeters: route.uphillMeters ?? 0,
          riskScore: route.riskScore ?? (route.found ? 0 : 100),
          craterRimsAvoided: route.craterRimsAvoided ?? 0,
          waypointCount: route.path.length,
          straightLineUnsafeSegments: baseline.unsafeSegments,
          reason: route.reason ?? null,
        },
      };
    }

    case 'start_drive': {
      if (phase === 'plan') {
        actions.driveCommand = 'none';
        return {
          ok: false,
          result: {
            started: false,
            error:
              'დაგეგმვის (PLAN) ეტაპზე მოძრაობის დაწყება დაბლოკილია — ჯერ აუცილებელია მომხმარებლის "დამტკიცება".',
          },
        };
      }
      if (!actions.plannedRoute || !actions.plannedRoute.found || actions.plannedRoute.path.length === 0) {
        return {
          ok: false,
          result: {
            started: false,
            error: 'უსაფრთხო მარშრუტი არ არის დაგეგმილი — მოძრაობა უარყოფილია უსაფრთხოების გამო.',
          },
        };
      }
      actions.driveCommand = 'start';
      state.drivingActive = true;
      return {
        ok: true,
        result: {
          started: true,
          waypointCount: actions.plannedRoute.path.length,
          distanceMeters: actions.plannedRoute.distanceMeters,
          maxSlopeLimitDeg: state.forbiddenDeg,
        },
      };
    }

    case 'stop': {
      actions.driveCommand = 'stop';
      state.drivingActive = false;
      return {
        ok: true,
        result: { stopped: true },
      };
    }

    case 'get_status': {
      const features = analyzeTerrainFeatures(
        grid,
        state.landingLatDeg,
        state.landingLonDeg,
        state.roverCell,
        state.forbiddenDeg
      );
      return {
        ok: true,
        result: {
          siteLabel: state.siteLabel,
          latDeg: Number(state.latDeg.toFixed(4)),
          lonDeg: Number(state.lonDeg.toFixed(4)),
          elevationMeters: Math.round(state.elevationMeters),
          currentSlopeDeg: Number(state.slopeDeg.toFixed(1)),
          maxSlopeLimitDeg: state.forbiddenDeg,
          cautionDeg: state.cautionDeg,
          avoidCraters: state.avoidCraters,
          rockMarginM: state.rockMarginM,
          mode: state.mode,
          drivingActive: state.drivingActive,
          collisions: state.collisions,
          replans: state.replans,
          rocksAvoided: state.rocksAvoided,
          craterRimsAvoided: state.craterRimsAvoided,
          gridSpanMeters: state.terrain.size * state.terrain.cellMeters,
          cellMeters: state.terrain.cellMeters,
          goalCell: state.goalCell,
          features: features.map((f) => ({
            kind: f.kind,
            name: f.georgianName,
            cellX: f.cell.x,
            cellY: f.cell.y,
            slopeDeg: Number(f.slopeDeg.toFixed(1)),
            distanceMeters: Math.round(f.distanceFromStartM),
          })),
        },
      };
    }

    case 'explain_last_run': {
      if (!state.lastRunSummary) {
        return {
          ok: true,
          result: {
            hasRun: false,
            message: 'ბოლო დასრულებული ან აქტიური გავლა ჯერ არ დაფიქსირებულა.',
            currentCollisions: state.collisions,
            currentReplans: state.replans,
            rocksAvoided: state.rocksAvoided,
            craterRimsAvoided: state.craterRimsAvoided,
          },
        };
      }
      return {
        ok: true,
        result: {
          hasRun: true,
          ...state.lastRunSummary,
        },
      };
    }

    case 'take_photo': {
      const label =
        typeof args.label === 'string' && args.label.trim()
          ? args.label.trim().slice(0, 120)
          : 'აგენტის კადრი';
      const nextReqs = [...(actions.photoRequests ?? []), { label }];
      actions.photoRequests = nextReqs;
      return {
        ok: true,
        result: {
          queued: true,
          label,
          latDeg: Number(state.latDeg.toFixed(4)),
          lonDeg: Number(state.lonDeg.toFixed(4)),
          slopeDeg: Number(state.slopeDeg.toFixed(1)),
          honestyNotice: 'სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო',
        },
      };
    }

    case 'schedule_photos': {
      const rawMode = args.mode;
      const mode: PhotoScheduleMode =
        rawMode === 'every_km' || rawMode === 'at_features' || rawMode === 'at_waypoints'
          ? rawMode
          : 'at_features';
      const everyKm =
        mode === 'every_km' && typeof args.everyKm === 'number' && Number.isFinite(args.everyKm)
          ? Math.max(0.2, Math.min(5, Math.round(args.everyKm * 100) / 100))
          : mode === 'every_km'
            ? 0.5
            : undefined;
      const validFeatures = new Set<PhotoFeatureTarget>(['crater_edge', 'ridge', 'rock', 'hill']);
      const features =
        mode === 'at_features'
          ? (Array.isArray(args.features)
              ? args.features.filter(
                  (f): f is PhotoFeatureTarget => typeof f === 'string' && validFeatures.has(f as PhotoFeatureTarget)
                )
              : []
            )
          : undefined;
      const finalFeatures: PhotoFeatureTarget[] | undefined =
        mode === 'at_features'
          ? features && features.length > 0
            ? features
            : ['crater_edge', 'ridge', 'rock']
          : undefined;
      const label =
        typeof args.label === 'string' && args.label.trim()
          ? args.label.trim().slice(0, 120)
          : undefined;
      const prevRules = actions.photoSchedule ?? [];
      const rule: PhotoScheduleRule = {
        id: `ps_${prevRules.length + 1}`,
        mode,
        ...(everyKm !== undefined ? { everyKm } : {}),
        ...(finalFeatures !== undefined ? { features: finalFeatures } : {}),
        ...(label !== undefined ? { label } : {}),
      };
      actions.photoSchedule = [...prevRules, rule];
      return {
        ok: true,
        result: {
          scheduled: true,
          rule,
          totalRules: actions.photoSchedule.length,
          honestyNotice: 'სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო',
        },
      };
    }

    case 'list_photos': {
      const photos = state.photosSummary ?? [];
      return {
        ok: true,
        result: {
          count: photos.length,
          photos: photos.map((p) => ({
            id: p.id,
            sequence: p.sequence,
            timeUtc: p.timeUtc,
            latDeg: Number(p.latDeg.toFixed(4)),
            lonDeg: Number(p.lonDeg.toFixed(4)),
            slopeDeg: Number(p.slopeDeg.toFixed(1)),
            trigger: p.trigger,
            label: p.label,
          })),
          honestyNotice: 'სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო',
        },
      };
    }

    case 'add_waypoint': {
      const currentWps =
        state.waypoints && state.waypoints.length > 0
          ? assignWaypointLetters(state.waypoints)
          : [createStartWaypoint(grid, state.roverCell, state.landingLatDeg, state.landingLonDeg)];

      if (currentWps.length >= MAX_WAYPOINTS) {
        return {
          ok: false,
          result: {
            ok: false,
            error: `მაქსიმალური რაოდენობა (${MAX_WAYPOINTS} წერტილი: A–H) უკვე შევსებულია.`,
          },
        };
      }

      const originCell = currentWps[currentWps.length - 1]?.cell ?? state.roverCell;
      const resolution = resolveGoalSpec(
        grid,
        state.landingLatDeg,
        state.landingLonDeg,
        originCell,
        state.forbiddenDeg,
        {
          lat: typeof args.lat === 'number' ? args.lat : undefined,
          lon: typeof args.lon === 'number' ? args.lon : undefined,
          cellX: typeof args.cellX === 'number' ? args.cellX : undefined,
          cellY: typeof args.cellY === 'number' ? args.cellY : undefined,
          feature: typeof args.feature === 'string' ? args.feature : undefined,
          distanceKm: typeof args.distanceKm === 'number' ? args.distanceKm : undefined,
        }
      );

      if (!resolution.ok || !resolution.cell) {
        return {
          ok: false,
          result: { ok: false, error: resolution.error || 'საკონტროლო წერტილი ვერ დაემატა.' },
        };
      }

      const action: WaypointActionKind =
        args.action === 'photo' || args.action === 'wait' || args.action === 'none'
          ? args.action
          : 'none';
      const waitSec =
        action === 'wait' && typeof args.waitSec === 'number' && Number.isFinite(args.waitSec)
          ? Math.max(1, Math.min(120, Math.round(args.waitSec)))
          : action === 'wait'
            ? 5
            : undefined;

      const labelArg =
        typeof args.label === 'string' && args.label.trim()
          ? args.label.trim().slice(0, 80)
          : resolution.matchedFeature;

      const newWp = createWaypointFromCell(
        grid,
        resolution.cell,
        state.landingLatDeg,
        state.landingLonDeg,
        currentWps.length,
        {
          label: labelArg,
          action,
          waitSec,
        }
      );

      const insertIdx =
        typeof args.insertIndex === 'number' && Number.isInteger(args.insertIndex)
          ? Math.max(1, Math.min(currentWps.length, args.insertIndex))
          : currentWps.length;

      const nextList = [...currentWps];
      nextList.splice(insertIdx, 0, newWp);
      const lettered = assignWaypointLetters(nextList);
      const inserted = lettered[insertIdx] ?? lettered[lettered.length - 1];

      state.waypoints = lettered;
      state.goalCell = inserted.cell;
      actions.waypoints = lettered;
      actions.goalCell = inserted.cell;

      return {
        ok: true,
        result: {
          ok: true,
          waypoint: {
            id: inserted.id,
            letter: inserted.letter,
            label: inserted.label,
            cellX: inserted.cell.x,
            cellY: inserted.cell.y,
            latDeg: inserted.latDeg,
            lonDeg: inserted.lonDeg,
            action: inserted.action,
            waitSec: inserted.waitSec ?? null,
          },
          totalWaypoints: lettered.length,
          clampedNote: resolution.clampedNote ?? null,
        },
      };
    }

    case 'remove_waypoint': {
      const idOrLetter = typeof args.id === 'string' ? args.id.trim() : '';
      if (!idOrLetter) {
        return {
          ok: false,
          result: { ok: false, error: 'მიუთითეთ წასაშლელი წერტილის id ან ასო (B..H).' },
        };
      }
      const currentWps =
        state.waypoints && state.waypoints.length > 0
          ? assignWaypointLetters(state.waypoints)
          : [createStartWaypoint(grid, state.roverCell, state.landingLatDeg, state.landingLonDeg)];

      const target = currentWps.find(
        (w) => w.id === idOrLetter || w.letter.toUpperCase() === idOrLetter.toUpperCase()
      );
      if (!target) {
        return {
          ok: false,
          result: { ok: false, error: `წერტილი "${idOrLetter}" ვერ მოიძებნა.` },
        };
      }
      if (target.isStart || target.letter === 'A') {
        return {
          ok: false,
          result: { ok: false, error: 'საწყისი წერტილი A-ს წაშლა შეუძლებელია.' },
        };
      }

      const nextList = removeWaypointById(currentWps, idOrLetter);
      state.waypoints = nextList;
      state.goalCell = nextList.length > 1 ? nextList[nextList.length - 1].cell : null;
      actions.waypoints = nextList;
      if (state.goalCell) actions.goalCell = state.goalCell;

      return {
        ok: true,
        result: {
          ok: true,
          removed: target.letter,
          waypoints: nextList.map((w) => ({
            id: w.id,
            letter: w.letter,
            label: w.label,
            action: w.action,
          })),
        },
      };
    }

    case 'reorder': {
      const ids = Array.isArray(args.ids)
        ? args.ids.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : [];
      if (ids.length === 0) {
        return {
          ok: false,
          result: { ok: false, error: 'გთხოვთ გადმოსცეთ წერტილების id ან ასოების სია.' },
        };
      }
      const currentWps =
        state.waypoints && state.waypoints.length > 0
          ? assignWaypointLetters(state.waypoints)
          : [createStartWaypoint(grid, state.roverCell, state.landingLatDeg, state.landingLonDeg)];
      const nextList = reorderWaypoints(currentWps, ids);
      state.waypoints = nextList;
      actions.waypoints = nextList;
      return {
        ok: true,
        result: {
          ok: true,
          order: nextList.map((w) => `${w.letter}:${w.label}`),
          waypoints: nextList.map((w) => ({
            id: w.id,
            letter: w.letter,
            label: w.label,
            action: w.action,
          })),
        },
      };
    }

    case 'set_point_action': {
      const idOrLetter = typeof args.id === 'string' ? args.id.trim() : '';
      const action: WaypointActionKind =
        args.action === 'photo' || args.action === 'wait' || args.action === 'none'
          ? args.action
          : 'none';
      const waitSec =
        action === 'wait' && typeof args.waitSec === 'number' && Number.isFinite(args.waitSec)
          ? Math.max(1, Math.min(120, Math.round(args.waitSec)))
          : action === 'wait'
            ? 5
            : undefined;

      const currentWps =
        state.waypoints && state.waypoints.length > 0
          ? assignWaypointLetters(state.waypoints)
          : [createStartWaypoint(grid, state.roverCell, state.landingLatDeg, state.landingLonDeg)];

      let matched: MissionWaypoint | null = null;
      const nextList = currentWps.map((w) => {
        if (w.id === idOrLetter || w.letter.toUpperCase() === idOrLetter.toUpperCase()) {
          matched = { ...w, action, waitSec };
          return matched;
        }
        return w;
      });

      if (!matched) {
        return {
          ok: false,
          result: { ok: false, error: `წერტილი "${idOrLetter}" ვერ მოიძებნა.` },
        };
      }

      state.waypoints = nextList;
      actions.waypoints = nextList;
      return {
        ok: true,
        result: {
          ok: true,
          letter: (matched as MissionWaypoint).letter,
          action,
          waitSec: waitSec ?? null,
        },
      };
    }

    case 'optimize_order': {
      const currentWps =
        state.waypoints && state.waypoints.length > 0
          ? assignWaypointLetters(state.waypoints)
          : [createStartWaypoint(grid, state.roverCell, state.landingLatDeg, state.landingLonDeg)];

      if (currentWps.length < 3) {
        return {
          ok: false,
          result: {
            ok: false,
            error: 'ოპტიმიზაციისთვის საჭიროა მინიმუმ 3 წერტილი (A, B, C...).',
          },
        };
      }

      const mode: PlanningMode =
        args.mode === 'safest' || args.mode === 'fastest' || args.mode === 'balanced'
          ? args.mode
          : state.mode;
      const fixedEnd = typeof args.fixedEnd === 'boolean' ? args.fixedEnd : Boolean(state.fixedEnd);
      const returnToStart =
        typeof args.returnToStart === 'boolean' ? args.returnToStart : Boolean(state.returnToStart);

      state.mode = mode;
      state.fixedEnd = fixedEnd;
      state.returnToStart = returnToStart;

      const opt = optimizeWaypointOrder(grid, currentWps, {
        maxSlopeDeg: state.forbiddenDeg,
        avoidCraters: state.avoidCraters,
        rockMarginM: state.rockMarginM,
        mode,
        fixedEnd,
        returnToStart,
      });

      state.waypoints = opt.orderedWaypoints;
      state.goalCell = opt.orderedWaypoints[opt.orderedWaypoints.length - 1]?.cell ?? state.goalCell;
      actions.waypoints = opt.orderedWaypoints;
      actions.returnToStart = returnToStart;
      actions.goalCell = state.goalCell ?? undefined;
      actions.multiLegPlan = {
        legs: opt.plan.legs,
        totalDistanceKm: opt.plan.totalDistanceKm,
        totalEstimatedTimeSec: opt.plan.totalEstimatedTimeSec,
        maxSlopeDeg: opt.plan.maxSlopeDeg,
        overallRiskScore: opt.plan.overallRiskScore,
        allReachable: opt.plan.allReachable,
        unreachableLegIndex: opt.plan.unreachableLegIndex,
        optimization: opt.optimization,
      };
      actions.plannedRoute = {
        found: opt.plan.allReachable,
        path: opt.plan.combinedPath,
        distanceKm: opt.plan.totalDistanceKm,
        distanceMeters: opt.plan.totalDistanceMeters,
        steepestSlopeDeg: opt.plan.maxSlopeDeg,
        uphillMeters: opt.plan.legs.reduce((s, l) => s + l.uphillMeters, 0),
        riskScore: opt.plan.overallRiskScore,
        craterRimsAvoided: opt.plan.legs.reduce((s, l) => s + l.craterRimsAvoided, 0),
        stepSlopesDeg: opt.plan.legs.flatMap((l) => l.stepSlopesDeg),
        exploredCount: opt.plan.legs.reduce((s, l) => s + l.exploredCount, 0),
        reason:
          !opt.plan.allReachable && opt.plan.unreachableLegIndex !== null
            ? opt.plan.legs[opt.plan.unreachableLegIndex]?.reason
            : undefined,
      };

      return {
        ok: true,
        result: {
          ok: true,
          algorithm: opt.optimization.algorithm,
          originalDistanceKm: opt.optimization.originalDistanceKm,
          optimizedDistanceKm: opt.optimization.optimizedDistanceKm,
          savedDistanceKm: opt.optimization.savedDistanceKm,
          costMode: opt.optimization.costMode,
          fixedEnd,
          returnToStart,
          order: opt.orderedWaypoints.map((w) => `${w.letter}:${w.label}`),
          allReachable: opt.plan.allReachable,
          explanationKa: opt.optimization.explanationKa,
        },
      };
    }

    case 'plan_mission': {
      const currentWps =
        state.waypoints && state.waypoints.length > 0
          ? assignWaypointLetters(state.waypoints)
          : [createStartWaypoint(grid, state.roverCell, state.landingLatDeg, state.landingLonDeg)];

      if (currentWps.length < 2) {
        return {
          ok: false,
          result: {
            found: false,
            error: 'მისიის დაგეგმვისთვის დაამატეთ მინიმუმ 1 სამიზნე წერტილი (B) add_waypoint-ით.',
          },
        };
      }

      const returnToStart =
        typeof args.returnToStart === 'boolean' ? args.returnToStart : Boolean(state.returnToStart);
      state.returnToStart = returnToStart;
      state.waypoints = currentWps;

      const multi = planMultiLegMission(grid, currentWps, {
        maxSlopeDeg: state.forbiddenDeg,
        avoidCraters: state.avoidCraters,
        rockMarginM: state.rockMarginM,
        mode: state.mode,
        returnToStart,
      });

      const targetGoal = returnToStart
        ? currentWps[0].cell
        : currentWps[currentWps.length - 1].cell;
      state.goalCell = targetGoal;
      actions.waypoints = currentWps;
      actions.returnToStart = returnToStart;
      actions.goalCell = targetGoal;
      actions.multiLegPlan = {
        legs: multi.legs,
        totalDistanceKm: multi.totalDistanceKm,
        totalEstimatedTimeSec: multi.totalEstimatedTimeSec,
        maxSlopeDeg: multi.maxSlopeDeg,
        overallRiskScore: multi.overallRiskScore,
        allReachable: multi.allReachable,
        unreachableLegIndex: multi.unreachableLegIndex,
        optimization: actions.multiLegPlan?.optimization ?? null,
      };
      actions.plannedRoute = {
        found: multi.allReachable,
        path: multi.combinedPath,
        distanceKm: multi.totalDistanceKm,
        distanceMeters: multi.totalDistanceMeters,
        steepestSlopeDeg: multi.maxSlopeDeg,
        uphillMeters: multi.legs.reduce((s, l) => s + l.uphillMeters, 0),
        riskScore: multi.overallRiskScore,
        craterRimsAvoided: multi.legs.reduce((s, l) => s + l.craterRimsAvoided, 0),
        stepSlopesDeg: multi.legs.flatMap((l) => l.stepSlopesDeg),
        exploredCount: multi.legs.reduce((s, l) => s + l.exploredCount, 0),
        reason:
          !multi.allReachable && multi.unreachableLegIndex !== null
            ? multi.legs[multi.unreachableLegIndex]?.reason
            : undefined,
      };

      return {
        ok: multi.allReachable,
        result: {
          allReachable: multi.allReachable,
          unreachableLegIndex: multi.unreachableLegIndex,
          totalDistanceKm: multi.totalDistanceKm,
          totalEstimatedTimeSec: multi.totalEstimatedTimeSec,
          totalEstimatedTimeKa: formatDurationKa(multi.totalEstimatedTimeSec),
          maxSlopeDeg: multi.maxSlopeDeg,
          overallRiskScore: multi.overallRiskScore,
          returnToStart,
          legs: multi.legs.map((l) => ({
            leg: `${l.fromLetter}->${l.toLetter}`,
            fromLabel: l.fromLabel,
            toLabel: l.toLabel,
            found: l.found,
            distanceKm: l.distanceKm,
            maxSlopeDeg: l.maxSlopeDeg,
            riskScore: l.riskScore,
            estimatedTimeSec: l.estimatedTimeSec,
            reason: l.reason ?? null,
          })),
        },
      };
    }

    case 'start_mission': {
      if (phase === 'plan') {
        actions.driveCommand = 'none';
        return {
          ok: false,
          result: {
            started: false,
            error:
              'დაგეგმვის (PLAN) ეტაპზე მისიის დაწყება დაბლოკილია — ჯერ აუცილებელია მომხმარებლის "დამტკიცება".',
          },
        };
      }
      if (actions.multiLegPlan) {
        if (!actions.multiLegPlan.allReachable) {
          const bad =
            actions.multiLegPlan.unreachableLegIndex !== null
              ? actions.multiLegPlan.legs[actions.multiLegPlan.unreachableLegIndex]
              : null;
          return {
            ok: false,
            result: {
              started: false,
              error: bad
                ? `ეტაპი ${bad.fromLetter} → ${bad.toLetter} მიუწვდომელია (${bad.reason ?? 'უსაფრთხო გზა არ არსებობს'}). მისია არ დაიწყება ჩუმი გამოტოვების გარეშე.`
                : 'მისიის ყველა ეტაპი უსაფრთხო არ არის — დაწყება უარყოფილია.',
            },
          };
        }
        actions.driveCommand = 'start';
        state.drivingActive = true;
        return {
          ok: true,
          result: {
            started: true,
            legCount: actions.multiLegPlan.legs.length,
            totalDistanceKm: actions.multiLegPlan.totalDistanceKm,
            totalEstimatedTimeSec: actions.multiLegPlan.totalEstimatedTimeSec,
          },
        };
      }
      if (!actions.plannedRoute || !actions.plannedRoute.found || actions.plannedRoute.path.length === 0) {
        return {
          ok: false,
          result: {
            started: false,
            error: 'უსაფრთხო მისია არ არის დაგეგმილი — ჯერ გამოიძახეთ plan_mission.',
          },
        };
      }
      actions.driveCommand = 'start';
      state.drivingActive = true;
      return {
        ok: true,
        result: {
          started: true,
          distanceMeters: actions.plannedRoute.distanceMeters,
        },
      };
    }

    default:
      return {
        ok: false,
        result: { error: `უცნობი ხელსაწყო: ${toolName}` },
      };
  }
}

function extractTextFromInteraction(interaction: InteractionLikeResponse): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }

  const parts: string[] = [];
  if (Array.isArray(interaction.steps)) {
    for (const step of interaction.steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const block of step.content as Array<Record<string, unknown>>) {
          if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
            parts.push(block.text.trim());
          }
        }
      }
    }
  }
  if (parts.length > 0) return parts.join('\n').trim();

  if (Array.isArray(interaction.outputs)) {
    for (const out of interaction.outputs) {
      if (out.type === 'text' && typeof out.text === 'string' && out.text.trim()) {
        parts.push(out.text.trim());
      }
    }
  }
  return parts.join('\n').trim();
}

function findSafeAlternativeSuggestion(
  state: AgentRoverState
): { label: string; commandText: string } | null {
  const grid = {
    size: state.terrain.size,
    cellMeters: state.terrain.cellMeters,
    heights: state.terrain.heights,
  };
  const features = analyzeTerrainFeatures(
    grid,
    state.landingLatDeg,
    state.landingLonDeg,
    state.roverCell,
    state.forbiddenDeg
  );

  for (const kind of ['flat', 'hill'] as const) {
    const feat = features.find((f) => f.kind === kind);
    if (!feat) continue;
    const route = findSafeRouteAStar(grid, {
      start: state.roverCell,
      goal: feat.cell,
      maxSlopeDeg: state.forbiddenDeg,
      avoidCraters: state.avoidCraters,
      rockMarginM: state.rockMarginM,
      mode: 'safest',
    });
    if (route.found && route.path.length >= 2) {
      return {
        label: `${feat.georgianName} (${route.distanceKm.toFixed(2)} კმ, მაქს. ${route.steepestSlopeDeg.toFixed(1)}°)`,
        commandText: `წადი ${feat.georgianName}-თან, კრატერები და ციცაბო ფერდობები აარიდე`,
      };
    }
  }
  return null;
}

export function buildMissionPlanFromTrace(
  taskText: string,
  state: AgentRoverState,
  actions: AgentActionBundle,
  trace: AgentToolTraceStep[],
  reply: string
): MissionPlan {
  const constraints = actions.constraints ?? {
    maxSlopeDeg: state.forbiddenDeg,
    avoidCraters: state.avoidCraters,
    rockMarginM: state.rockMarginM,
    mode: state.mode,
  };
  const scheduledPhotos = actions.photoSchedule ?? [];

  // Multi-waypoint mission plan branch
  if (actions.multiLegPlan && actions.waypoints && actions.waypoints.length >= 2) {
    const multi = actions.multiLegPlan;
    const wps = actions.waypoints;
    const chainLetters = wps.map((w) => w.letter);
    if (actions.returnToStart && wps.length >= 2) {
      chainLetters.push(wps[0].letter);
    }
    const chainTitle = chainLetters.join(' → ');

    if (!multi.allReachable && multi.unreachableLegIndex !== null) {
      const badLeg = multi.legs[multi.unreachableLegIndex];
      const refusalReason =
        badLeg?.reason ||
        `ეტაპი ${badLeg?.fromLetter ?? '?'} → ${badLeg?.toLetter ?? '?'} უსაფრთხოების ზღვრებში ვერ დაიგეგმა.`;
      const alt = findSafeAlternativeSuggestion(state);
      return {
        status: 'refused',
        taskText,
        goalLabel: chainTitle,
        goalCell: actions.goalCell ?? state.goalCell,
        constraints,
        photoSchedule: scheduledPhotos.length > 0 ? scheduledPhotos : undefined,
        waypoints: wps,
        legs: multi.legs,
        returnToStart: Boolean(actions.returnToStart),
        optimization: multi.optimization ?? null,
        totalEstimatedTimeSec: multi.totalEstimatedTimeSec,
        unreachableLegIndex: multi.unreachableLegIndex,
        steps: multi.legs.map((l) =>
          l.found
            ? `ეტაპი ${l.index + 1}: ${l.fromLetter} → ${l.toLetter} (${l.distanceKm.toFixed(2)} კმ, მაქს. ${l.maxSlopeDeg.toFixed(1)}°, ${formatDurationKa(l.estimatedTimeSec)})`
            : `ეტაპი ${l.index + 1}: ${l.fromLetter} → ${l.toLetter} — შეუძლებელია (${l.reason ?? 'უსაფრთხო გზა ვერ მოიძებნა'})`
        ),
        path: [],
        lengthKm: multi.totalDistanceKm,
        maxSlopeDeg: multi.maxSlopeDeg,
        estimatedRisk: 100,
        whatCouldGoWrong: [
          refusalReason,
          'მისია გაჩერებულია დაგეგმვის ეტაპზე — გამოიყენეთ წერტილის შეცვლა, შეზღუდვის შერბილება, გამოტოვება ან შემოვლა.',
        ],
        refusalReason,
        alternativeSuggestion: alt,
        agentSummary: reply,
        trace,
      };
    }

    const legSteps = multi.legs.map((l) => {
      const destWp = wps.find((w) => w.id === l.toId);
      const actSuffix =
        destWp?.action === 'photo'
          ? ' + ფოტოგადაღება'
          : destWp?.action === 'wait'
            ? ` + მოცდა ${destWp.waitSec ?? 5} წმ`
            : '';
      return `ეტაპი ${l.index + 1}: ${l.fromLetter} → ${l.toLetter} (${l.distanceKm.toFixed(2)} კმ, მაქს. ${l.maxSlopeDeg.toFixed(1)}°, ~${formatDurationKa(l.estimatedTimeSec)}${actSuffix}).`;
    });

    const risks: string[] = [
      'ქვების პოზიციები სტატისტიკურია (არ ასახავს რეალურ კოორდინატებს) — თითოეულ ეტაპზე შესაძლოა საჭირო გახდეს ლოკალური შემოვლა.',
      `რუკის გარჩევადობა (${state.terrain.cellMeters} მ/უჯრა) ვერ აფიქსირებს უჯრაზე მცირე ფერდობებს.`,
    ];
    if (multi.maxSlopeDeg >= state.cautionDeg) {
      risks.push(
        `მისიის ყველაზე ციცაბო მონაკვეთი აღწევს ${multi.maxSlopeDeg.toFixed(1)}°-ს (ზღვარი ${constraints.maxSlopeDeg}°).`
      );
    }

    return {
      status: 'ready',
      taskText,
      goalLabel: chainTitle,
      goalCell: actions.goalCell ?? wps[wps.length - 1].cell,
      constraints,
      photoSchedule: scheduledPhotos.length > 0 ? scheduledPhotos : undefined,
      waypoints: wps,
      legs: multi.legs,
      returnToStart: Boolean(actions.returnToStart),
      optimization: multi.optimization ?? null,
      totalEstimatedTimeSec: multi.totalEstimatedTimeSec,
      unreachableLegIndex: null,
      steps: [
        `მრავალწერტილიანი მისია (${chainTitle}), მაქს. დახრა ${constraints.maxSlopeDeg}°, კრატერების არიდება=${constraints.avoidCraters ? 'ჩართული' : 'გამორთული'}.`,
        ...legSteps,
        'ყოველ წერტილზე მისვლისას შესაბამისი მოქმედების შესრულება და ფაქტობრივი ანგარიშის შედგენა.',
      ],
      path: actions.plannedRoute?.path ?? [],
      lengthKm: multi.totalDistanceKm,
      maxSlopeDeg: multi.maxSlopeDeg,
      estimatedRisk: multi.overallRiskScore,
      whatCouldGoWrong: risks,
      alternativeSuggestion: null,
      agentSummary: reply,
      trace,
    };
  }

  const setGoalStep = [...trace].reverse().find((t) => t.toolName === 'set_goal');
  const setGoalRes = setGoalStep?.result ?? {};
  const goalLabel =
    typeof setGoalRes.matchedFeature === 'string' && setGoalRes.matchedFeature
      ? setGoalRes.matchedFeature
      : actions.goalCell
        ? `უჯრა (${actions.goalCell.x}, ${actions.goalCell.y})`
        : 'მიზანი არ არის არჩეული';

  const planned = actions.plannedRoute;
  const clampedNote =
    typeof setGoalRes.clampedNote === 'string' && setGoalRes.clampedNote
      ? setGoalRes.clampedNote
      : null;

  // Goal failure or unreachable route -> Refused plan with safe alternative
  if ((setGoalStep && !setGoalStep.ok) || (planned && !planned.found)) {
    const alt = findSafeAlternativeSuggestion(state);
    const refusalReason =
      planned?.reason ||
      (typeof setGoalRes.error === 'string' ? setGoalRes.error : '') ||
      reply ||
      'მოთხოვნილი მიზნისკენ უსაფრთხო მარშრუტი ვერ მოიძებნა.';
    return {
      status: 'refused',
      taskText,
      goalLabel,
      goalCell: actions.goalCell ?? state.goalCell,
      constraints,
      steps: [],
      path: [],
      lengthKm: 0,
      maxSlopeDeg: 0,
      estimatedRisk: 100,
      whatCouldGoWrong: [
        refusalReason,
        'დახრილობის ზღვარზე მაღალ ფერდობზე გასვლა გამოიწვევს დაცურებას ან აპარატის დაზიანებას.',
      ],
      refusalReason,
      alternativeSuggestion: alt,
      agentSummary: reply,
      trace,
    };
  }

  // Clarification when no goal and no route was set (e.g. vague/off-topic command)
  if (!planned || !planned.found || !actions.goalCell) {
    const alt = findSafeAlternativeSuggestion(state);
    return {
      status: 'clarification',
      taskText,
      goalLabel: 'მიზანი დასაზუსტებელია',
      goalCell: state.goalCell,
      constraints,
      steps: [],
      path: [],
      lengthKm: 0,
      maxSlopeDeg: 0,
      estimatedRisk: 0,
      whatCouldGoWrong: [
        'ბრძანებიდან ვერ დაზუსტდა ნავიგაციის მიზანი (მაგ. ბორცვი, ვაკე, კოორდინატი ან დისტანცია).',
      ],
      refusalReason: reply || 'გთხოვთ მიუთითოთ კონკრეტული მიმართულება ან ობიექტი.',
      alternativeSuggestion: alt,
      agentSummary: reply,
      trace,
    };
  }

  const straightM =
    typeof setGoalRes.straightDistanceMeters === 'number'
      ? Math.round(setGoalRes.straightDistanceMeters)
      : Math.round(planned.distanceMeters);

  const photoStepText =
    scheduledPhotos.length > 0
      ? `ავტომატური ფოტოგადაღება ანძის კამერით (${scheduledPhotos
          .map((r) =>
            r.mode === 'every_km'
              ? `ყოველ ${r.everyKm ?? 0.5} კმ-ზე`
              : r.mode === 'at_features'
                ? 'ობიექტებთან (კრატერი/ქედი/ქვა)'
                : 'საკონტროლო წერტილებზე'
          )
          .join(', ')}) — 3D სიმულაციის კადრები.`
      : null;

  const steps: string[] = [
    `შეზღუდვების დაყენება: მაქს. დახრა ${constraints.maxSlopeDeg}°, კრატერების არიდება=${constraints.avoidCraters ? 'ჩართული' : 'გამორთული'}, ქვების მარჟა=${constraints.rockMarginM.toFixed(1)} მ.`,
    `მიზნის ფიქსაცია: ${goalLabel} (პირდაპირი მანძილი ${straightM} მ).`,
    `გლობალური A* მარშრუტის გავლა: ${planned.distanceKm.toFixed(2)} კმ (${planned.path.length} წერტილი), მაქს. დახრა ${planned.steepestSlopeDeg.toFixed(1)}°.`,
    '10 Hz ავტონომიური სენსორული კონტროლი (წინა 15 მ რადარი): სტატისტიკური ქვების და კრატერის კიდეების გვერდის ავლა.',
    ...(photoStepText ? [photoStepText] : []),
    'მიზანთან გაჩერება და ფაქტობრივი ტელემეტრიული ანგარიშის შედგენა.',
  ];

  const risks: string[] = [];
  if (clampedNote) {
    risks.push(clampedNote);
  }
  risks.push(
    'ქვების პოზიციები სტატისტიკურია (არ ასახავს რეალურ კოორდინატებს) — მოძრაობისას შესაძლოა გამოჩნდეს დაუგეგმავი ქვა და საჭირო გახდეს ლოკალური შემოვლა.'
  );
  risks.push(
    `რუკის გარჩევადობა (${state.terrain.cellMeters} მ/უჯრა) ვერ აფიქსირებს უჯრაზე მცირე ფერდობებს და მიკრო-ორმოებს.`
  );
  if (planned.steepestSlopeDeg >= state.cautionDeg) {
    risks.push(
      `მარშრუტის ყველაზე ციცაბო მონაკვეთი აღწევს ${planned.steepestSlopeDeg.toFixed(1)}°-ს (ზღვარი ${constraints.maxSlopeDeg}°).`
    );
  }
  if (planned.craterRimsAvoided > 0) {
    risks.push(
      `გზის სიახლოვეს დაფიქსირდა ${planned.craterRimsAvoided} კრატერის კიდე — საჭიროა ზუსტი გვერდის ავლა.`
    );
  }

  return {
    status: 'ready',
    taskText,
    goalLabel,
    goalCell: actions.goalCell,
    constraints,
    photoSchedule: scheduledPhotos.length > 0 ? scheduledPhotos : undefined,
    steps,
    path: planned.path,
    lengthKm: planned.distanceKm,
    maxSlopeDeg: planned.steepestSlopeDeg,
    estimatedRisk: planned.riskScore,
    whatCouldGoWrong: risks,
    alternativeSuggestion: null,
    agentSummary: reply,
    trace,
  };
}

export async function runAutonomousAgent(
  body: unknown,
  opts: {
    ip?: string;
    fallbackTerrain?: TerrainData | null;
    apiKey?: string;
    model?: string;
    client?: InteractionLikeClient;
  } = {}
): Promise<AgentApiResult> {
  const rate = checkAgentRateLimit(opts.ip ?? 'local');
  if (!rate.allowed) {
    return {
      status: 429,
      ok: false,
      errorCode: 'RATE_LIMITED',
      error: `მოთხოვნების ლიმიტი ამოიწურა. გთხოვთ სცადოთ ${rate.retryAfterSec} წამში.`,
    };
  }

  const validated = validateAgentRequestPayload(body, opts.fallbackTerrain);
  if (!validated.ok) {
    return {
      status: 400,
      ok: false,
      errorCode: 'INVALID_REQUEST',
      error: validated.error,
    };
  }

  const apiKey = (opts.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const model = (opts.model ?? process.env.GEMINI_MODEL ?? 'gemini-4-hydrogen').trim();

  // Report phase: strictly uses numbers from runLog; degrades gracefully to telemetry report if Gemini is unconfigured/down
  if (validated.phase === 'report') {
    const runLog: MissionRunLog = validated.runLog ?? {
      taskText: validated.message,
      siteLabel: validated.roverState.siteLabel,
      outcome: 'stopped',
      planDistanceKm: 0,
      actualDistanceKm: 0,
      planMaxSlopeDeg: 0,
      actualMaxSlopeDeg: validated.roverState.slopeDeg,
      maxSlopeLimitDeg: validated.roverState.forbiddenDeg,
      elapsedSec: 0,
      collisions: validated.roverState.collisions,
      replans: validated.roverState.replans,
      rocksAvoided: validated.roverState.rocksAvoided,
      craterRimsAvoided: validated.roverState.craterRimsAvoided,
      planPath: [],
      actualPath: [],
      gridSize: validated.roverState.terrain.size,
      cellMeters: validated.roverState.terrain.cellMeters,
      heights: [],
      goalCell: validated.roverState.goalCell,
      events: [],
    };

    if (!opts.client && (!apiKey || apiKey === 'MY_GEMINI_API_KEY')) {
      const report = createReportRecord({
        runLog,
        aiGenerated: false,
        aiUnavailableReason: 'GEMINI_API_KEY სერვერზე არ არის კონფიგურირებული',
      });
      return {
        status: 200,
        ok: true,
        model,
        reply: report.agentReportText,
        report,
      };
    }

    const client: InteractionLikeClient =
      opts.client ??
      (() => {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        return {
          createInteraction: (params) =>
            ai.interactions.create(
              params as unknown as Parameters<typeof ai.interactions.create>[0]
            ) as unknown as Promise<InteractionLikeResponse>,
        };
      })();

    const reportInput = JSON.stringify({
      taskText: runLog.taskText,
      siteLabel: runLog.siteLabel,
      outcome: runLog.outcome,
      failureReason: runLog.failureReason ?? null,
      planDistanceKm: Number(runLog.planDistanceKm.toFixed(3)),
      actualDistanceKm: Number(runLog.actualDistanceKm.toFixed(3)),
      planMaxSlopeDeg: Number(runLog.planMaxSlopeDeg.toFixed(1)),
      actualMaxSlopeDeg: Number(runLog.actualMaxSlopeDeg.toFixed(1)),
      maxSlopeLimitDeg: runLog.maxSlopeLimitDeg,
      elapsedSec: Number(runLog.elapsedSec.toFixed(1)),
      collisions: runLog.collisions,
      replans: runLog.replans,
      rocksAvoided: runLog.rocksAvoided,
      craterRimsAvoided: runLog.craterRimsAvoided,
      photosCount: runLog.photosCount ?? runLog.photos?.length ?? 0,
      photos: (runLog.photos ?? []).slice(0, 40),
      visitedOrder: runLog.visitedOrder ?? null,
      returnToStart: runLog.returnToStart ?? false,
      legs: (runLog.legs ?? []).slice(0, 16),
      photoHonestyNotice: 'სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო',
      events: runLog.events.slice(-20),
    });

    try {
      const interaction = await client.createInteraction({
        model,
        input: `შექმენი პატიოსანი ქართული ანგარიში მხოლოდ ამ RunLog მონაცემებით:\n${reportInput}`,
        system_instruction: REPORT_PHASE_SYSTEM_INSTRUCTION,
        generation_config: { thinking_level: 'low' },
      });
      const aiText = extractTextFromInteraction(interaction);
      const report = createReportRecord({
        runLog,
        agentReportText: aiText || undefined,
        aiGenerated: Boolean(aiText),
      });
      return {
        status: 200,
        ok: true,
        model,
        reply: report.agentReportText,
        report,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'უცნობი შეცდომა';
      const report = createReportRecord({
        runLog,
        aiGenerated: false,
        aiUnavailableReason: `Gemini შეცდომა (${errMsg.slice(0, 90)})`,
      });
      return {
        status: 200,
        ok: true,
        model,
        reply: report.agentReportText,
        report,
      };
    }
  }

  if (!opts.client && (!apiKey || apiKey === 'MY_GEMINI_API_KEY')) {
    return {
      status: 503,
      ok: false,
      errorCode: 'GEMINI_NOT_CONFIGURED',
      error:
        'AI აგენტი გამორთულია: სერვერზე GEMINI_API_KEY არ არის კონფიგურირებული. ხელით მართვა და A* მარშრუტის ღილაკები ჩვეულებრივ მუშაობს.',
    };
  }

  const client: InteractionLikeClient =
    opts.client ??
    (() => {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      return {
        createInteraction: (params) =>
          ai.interactions.create(
            params as unknown as Parameters<typeof ai.interactions.create>[0]
          ) as unknown as Promise<InteractionLikeResponse>,
      };
    })();

  const state = validated.roverState;
  const actions: AgentActionBundle = { driveCommand: 'none' };
  const trace: AgentToolTraceStep[] = [];

  const wpSummaryLine =
    state.waypoints && state.waypoints.length >= 2
      ? `აქტიური წერტილები (${state.waypoints.length}/8): ${state.waypoints
          .map((w) => `${w.letter}=${w.label}(${w.cell.x},${w.cell.y})${w.action !== 'none' ? `[${w.action}]` : ''}`)
          .join(', ')}${state.returnToStart ? ' + დაბრუნება A-ზე' : ''}`
      : 'აქტიური წერტილები: მხოლოდ A (საწყისი)';

  const contextHeader = [
    `მიმდინარე ზონა: ${state.siteLabel} (${state.latDeg.toFixed(3)}°, ${state.lonDeg.toFixed(3)}°) | რუკა: ${state.terrain.size}x${state.terrain.size} უჯრა (${state.terrain.cellMeters} მ/უჯრა)`,
    `შეზღუდვები: მაქს. დახრა ${state.forbiddenDeg}°, კრატერების არიდება=${state.avoidCraters}, ქვების მარჟა=${state.rockMarginM} მ, რეჟიმი=${state.mode}`,
    wpSummaryLine,
    `მომხმარებლის დავალება: "${validated.message}"`,
  ].join('\n');

  const activeInstruction =
    validated.phase === 'plan' ? PLAN_PHASE_INSTRUCTION : SYSTEM_INSTRUCTION;

  try {
    let interaction = await client.createInteraction({
      model,
      input: contextHeader,
      system_instruction: activeInstruction,
      tools: AGENT_TOOL_DECLARATIONS,
      generation_config: { thinking_level: 'low' },
    });

    const MAX_TURNS = 6;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const steps = Array.isArray(interaction.steps)
        ? interaction.steps
        : Array.isArray(interaction.outputs)
          ? interaction.outputs
          : [];
      const calls = steps.filter((s) => s.type === 'function_call');
      if (calls.length === 0) break;

      const resultsInput: Array<Record<string, unknown>> = [];
      for (const call of calls) {
        const name = typeof call.name === 'string' ? call.name : '';
        const callId = typeof call.id === 'string' ? call.id : `${name}_${turn}`;
        const rawArgs =
          call.arguments && typeof call.arguments === 'object'
            ? (call.arguments as Record<string, unknown>)
            : {};

        const exec = executeServerTool(name, rawArgs, state, actions, validated.phase);
        trace.push({
          toolName: name,
          args: rawArgs,
          ok: exec.ok,
          result: exec.result,
        });

        resultsInput.push({
          type: 'function_result',
          name,
          call_id: callId,
          result: JSON.stringify(exec.result),
        });
      }

      interaction = await client.createInteraction({
        model,
        previous_interaction_id: interaction.id,
        input: resultsInput,
        system_instruction: activeInstruction,
        tools: AGENT_TOOL_DECLARATIONS,
        generation_config: { thinking_level: 'low' },
      });
    }

    // Hard server safety invariant: PLAN phase NEVER allows driving before explicit user approval
    if (validated.phase === 'plan') {
      actions.driveCommand = 'none';
    }

    const reply =
      extractTextFromInteraction(interaction) ||
      'დავალება დამუშავდა. იხილეთ ქვემოთ შესრულებული ინსტრუმენტების შედეგები.';

    const plan =
      validated.phase === 'plan'
        ? buildMissionPlanFromTrace(validated.message, state, actions, trace, reply)
        : undefined;

    return {
      status: 200,
      ok: true,
      model,
      reply,
      trace,
      actions,
      plan,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'უცნობი შეცდომა';
    return {
      status: 502,
      ok: false,
      errorCode: 'GEMINI_UPSTREAM_ERROR',
      error: `Gemini აგენტის სერვისმა შეცდომა დააბრუნა (${errMsg.slice(0, 120)}). ხელით მართვა და A* დაგეგმვა კვლავ მუშაობს.`,
    };
  }
}
