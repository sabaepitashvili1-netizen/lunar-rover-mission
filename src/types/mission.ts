import type { PlanningMode, Point, StraightLineBaseline } from '../lib/astar.ts';

export type ScreenId = 'intro' | 'mission' | 'history' | 'debrief' | 'sources';

export type ControlMode = 'manual' | 'agent';

export type PlacementTarget = 'start' | 'goal';

export type MissionCycleStage = 'task' | 'plan' | 'execute' | 'report';

export interface AgentTraceEntry {
  toolName: string;
  args: Record<string, unknown>;
  ok: boolean;
  result: Record<string, unknown>;
}

export interface MissionPlan {
  status: 'ready' | 'refused' | 'clarification';
  taskText: string;
  goalLabel: string;
  goalCell: Point | null;
  constraints: {
    maxSlopeDeg: number;
    avoidCraters: boolean;
    rockMarginM: number;
    mode: PlanningMode;
  };
  steps: string[];
  path: Point[];
  lengthKm: number;
  maxSlopeDeg: number;
  estimatedRisk: number;
  whatCouldGoWrong: string[];
  refusalReason?: string;
  alternativeSuggestion?: {
    label: string;
    commandText: string;
  } | null;
  agentSummary: string;
  trace: AgentTraceEntry[];
}

export type RunEventKind =
  | 'start'
  | 'waypoint'
  | 'rock'
  | 'crater'
  | 'slope'
  | 'replan'
  | 'collision'
  | 'stop'
  | 'done'
  | 'fail';

export interface RunEventEntry {
  tSec: number;
  kind: RunEventKind;
  messageKa: string;
}

export interface MissionRunLog {
  taskText: string;
  siteLabel: string;
  outcome: 'completed' | 'stopped' | 'failed';
  failureReason?: string;
  planDistanceKm: number;
  actualDistanceKm: number;
  planMaxSlopeDeg: number;
  actualMaxSlopeDeg: number;
  maxSlopeLimitDeg: number;
  elapsedSec: number;
  collisions: number;
  replans: number;
  rocksAvoided: number;
  craterRimsAvoided: number;
  planPath: Point[];
  actualPath: Point[];
  gridSize: number;
  cellMeters: number;
  heights: number[];
  goalCell: Point | null;
  events: RunEventEntry[];
}

export type MissionVerdictKind =
  | 'safe_success'
  | 'completed_with_collisions'
  | 'stopped_by_user'
  | 'failed_safety';

export interface MissionReportRecord {
  id: string;
  createdAtIso: string;
  runLog: MissionRunLog;
  verdictKind: MissionVerdictKind;
  verdictTitle: string;
  whatWentWrong: string;
  statisticalRocksNote: string;
  agentReportText: string;
  aiGenerated: boolean;
}

export interface RunMetrics {
  mode: 'manual' | 'agent';
  completed: boolean;
  found: boolean;
  distanceKm: number;
  globalDistanceKm?: number;
  localDetours?: number;
  localDetourMeters?: number;
  replans?: number;
  rocksAvoided?: number;
  craterRimsAvoided?: number;
  riskScore?: number;
  uphillMeters?: number;
  collisions: number;
  steepestSlopeDeg: number;
  elapsedMs: number;
  path: Point[];
  stepSlopesDeg: number[];
  stepHeights: number[];
  maxSlopeLimitDeg: number;
  exploredCount?: number;
  baseline?: StraightLineBaseline | null;
  missionTitle?: string;
  parDistanceKm?: number;
  parCollisions?: number;
  stars?: 1 | 2 | 3;
}
