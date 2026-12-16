import { GoogleGenAI } from '@google/genai';
import {
  computeStraightLineBaseline,
  findSafeRouteAStar,
  type PlanningMode,
  type Point,
} from './astar.ts';
import type {
  MissionPlan,
  MissionReportRecord,
  MissionRunLog,
} from '../types/mission.ts';
import { createReportRecord } from './missionHistory.ts';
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
  lastRunSummary?: AgentLastRunSummary | null;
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

  let runLog: MissionRunLog | null = null;
  if (obj.runLog && typeof obj.runLog === 'object') {
    const rl = obj.runLog as Record<string, unknown>;
    runLog = {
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
      lastRunSummary,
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
] as const;

const SYSTEM_INSTRUCTION = [
  'შენ ხარ მთვარის როვერის ავტონომიური ნავიგაციის ინჟინერი-აგენტი.',
  'უპასუხე მხოლოდ ქართულ ენაზე, მოკლედ, ზუსტად და ტექნიკურად პატიოსნად.',
  'აუცილებელი წესები:',
  '1) ნებისმიერი მოქმედებისთვის ან მონაცემის მისაღებად აუცილებლად გამოიძახე ხელმისაწვდომი ხელსაწყოები (tools).',
  '2) საბოლოო ქართულ პასუხში შეგიძლია გამოიყენო მხოლოდ ის რიცხვები, კოორდინატები, მანძილები და დახრები, რომლებიც ხელსაწყოების პასუხში (tool results) დაბრუნდა. არასოდეს მოიგონო რიცხვი ან შედეგი.',
  '3) მარშრუტის დაგეგმვისთვის დაიცავი თანმიმდევრობა: თუ შეზღუდვები იცვლება -> set_constraints, მიზნისთვის -> set_goal, შემდეგ აუცილებლად plan_route. დაგეგმვის (PLAN) ფაზაში start_drive არ გამოიძახო — როვერი არ უნდა დაიძრას მომხმარებლის დამტკიცებამდე.',
  '4) თუ plan_route აბრუნებს found=false (მაგ. მიზანი ციცაბო კლდეზეა ან უსაფრთხო გზა არ არსებობს), არ გამოიძახო start_drive; გულახდილად აუხსენი მომხმარებელს რატომ ვერ წავა როვერი და შესთავაზე უსაფრთხო ალტერნატივა.',
  '5) თუ მომხმარებლის მოთხოვნა გაურკვეველია, უაზროა ან არ ეხება მთვარის როვერის ნავიგაციას, არ შეცვალო მიზანი და არ დაძრა როვერი — გამოიძახე get_status და თავაზიანად აუხსენი, რა ბრძანებები შეუძლია მისცეს.',
  '6) თუ მოთხოვნილი მანძილი (მაგ. 5 კმ) აღემატება აქტიური რუკის რადიუსს, აუცილებლად აღნიშნე set_goal-ის მიერ დაბრუნებული ფაქტობრივი შეზღუდვა და რეალური მანძილი.',
  '7) სტატისტიკური ქვების შესახებ ყოველთვის იყავი გულახდილი: ქვები გენერირებულია სტატისტიკური მოდელით და არა რეალური კოორდინატებით.',
].join('\n');

const PLAN_PHASE_INSTRUCTION =
  SYSTEM_INSTRUCTION +
  '\n[მიმდინარე ფაზა: PLAN] მომხმარებელი ჯერ ამოწმებს გეგმას. დააყენე შეზღუდვები, მიზანი და გამოთვალე მარშრუტი (plan_route), მაგრამ არავითარ შემთხვევაში არ დაძრა როვერი. მოკლედ ახსენი გეგმა, რისკი და რა შეიძლება წავიდეს არასწორად.';

const REPORT_PHASE_SYSTEM_INSTRUCTION = [
  'შენ ხარ მთვარის როვერის მისიის ანალიტიკოსი.',
  'დაწერე მისიის შემაჯამებელი ანგარიში მხოლოდ ქართულ ენაზე.',
  'კრიტიკული წესები:',
  '1) გამოიყენე მხოლოდ და მხოლოდ მოწოდებულ RunLog JSON-ში არსებული ზუსტი რიცხვები (მანძილი, დრო, მაქს. დახრა, შეჯახებები, ხელახალი გეგმვები, ქვები, კრატერები). არასოდეს გამოიგონო დამატებითი რიცხვი.',
  '2) თუ collisions > 0 ან outcome !== "completed", არავითარ შემთხვევაში არ შეაფასო მისია როგორც წარმატებული. გულახდილად დაასახელე რა წავიდა არასწორად და რატომ.',
  '3) აუცილებლად აღნიშნე, რომ გზაზე არსებული ქვები სტატისტიკური მოდელითაა განლაგებული და არ წარმოადგენს რეალური კოორდინატების რუკას.',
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
  const setGoalStep = [...trace].reverse().find((t) => t.toolName === 'set_goal');
  const setGoalRes = setGoalStep?.result ?? {};
  const goalLabel =
    typeof setGoalRes.matchedFeature === 'string' && setGoalRes.matchedFeature
      ? setGoalRes.matchedFeature
      : actions.goalCell
        ? `უჯრა (${actions.goalCell.x}, ${actions.goalCell.y})`
        : 'მიზანი არ არის არჩეული';

  const constraints = actions.constraints ?? {
    maxSlopeDeg: state.forbiddenDeg,
    avoidCraters: state.avoidCraters,
    rockMarginM: state.rockMarginM,
    mode: state.mode,
  };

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

  const steps: string[] = [
    `შეზღუდვების დაყენება: მაქს. დახრა ${constraints.maxSlopeDeg}°, კრატერების არიდება=${constraints.avoidCraters ? 'ჩართული' : 'გამორთული'}, ქვების მარჟა=${constraints.rockMarginM.toFixed(1)} მ.`,
    `მიზნის ფიქსაცია: ${goalLabel} (პირდაპირი მანძილი ${straightM} მ).`,
    `გლობალური A* მარშრუტის გავლა: ${planned.distanceKm.toFixed(2)} კმ (${planned.path.length} წერტილი), მაქს. დახრა ${planned.steepestSlopeDeg.toFixed(1)}°.`,
    '10 Hz ავტონომიური სენსორული კონტროლი (წინა 15 მ რადარი): სტატისტიკური ქვების და კრატერის კიდეების გვერდის ავლა.',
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

  const contextHeader = [
    `მიმდინარე ზონა: ${state.siteLabel} (${state.latDeg.toFixed(3)}°, ${state.lonDeg.toFixed(3)}°) | რუკა: ${state.terrain.size}x${state.terrain.size} უჯრა (${state.terrain.cellMeters} მ/უჯრა)`,
    `შეზღუდვები: მაქს. დახრა ${state.forbiddenDeg}°, კრატერების არიდება=${state.avoidCraters}, ქვების მარჟა=${state.rockMarginM} მ, რეჟიმი=${state.mode}`,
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
