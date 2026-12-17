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

export type PhotoTriggerKind = 'manual' | 'scheduled' | 'agent';

export type PhotoScheduleMode = 'every_km' | 'at_features' | 'at_waypoints';

export type PhotoFeatureTarget = 'crater_edge' | 'ridge' | 'rock' | 'hill';

export interface PhotoScheduleRule {
  id: string;
  mode: PhotoScheduleMode;
  everyKm?: number;
  features?: PhotoFeatureTarget[];
  label?: string;
}

export interface RoverPhotoSidecar {
  id: string;
  missionId: string;
  sequence: number;
  timeUtc: string;
  simTimeMs: number;
  latDeg: number;
  lonDeg: number;
  heightMeters: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  slopeDeg: number;
  sunElevationDeg: number;
  trigger: PhotoTriggerKind;
  label: string;
  camera: {
    mount: 'mast_stereo';
    width: number;
    height: number;
    fovDeg: number;
  };
  dataProducts: string[];
  honestyNotice: string;
}

export interface MissionPhotoSummary {
  id: string;
  sequence: number;
  timeUtc: string;
  latDeg: number;
  lonDeg: number;
  heightMeters: number;
  slopeDeg: number;
  trigger: PhotoTriggerKind;
  label: string;
}

export interface StoredMissionPhoto {
  id: string;
  missionId: string;
  sidecar: RoverPhotoSidecar;
  imageBlob: Blob;
  thumbnailDataUrl?: string;
}

export interface TrackSampleRow {
  timeUtc: string;
  elapsedSec: number;
  latDeg: number;
  lonDeg: number;
  heightMeters: number;
  slopeDeg: number;
  speedMps: number;
  headingDeg: number;
}

export type WaypointActionKind = 'none' | 'photo' | 'wait';

export interface MissionWaypoint {
  id: string;
  letter: string; // 'A'..'H'
  label: string;
  cell: Point;
  latDeg: number;
  lonDeg: number;
  action: WaypointActionKind;
  waitSec?: number;
  isStart?: boolean;
}

export interface PlannedMissionLeg {
  index: number;
  fromId: string;
  toId: string;
  fromLetter: string;
  toLetter: string;
  fromLabel: string;
  toLabel: string;
  colorHex: string;
  found: boolean;
  reason?: string;
  path: Point[];
  distanceKm: number;
  distanceMeters: number;
  maxSlopeDeg: number;
  riskScore: number;
  estimatedTimeSec: number;
  exploredCount: number;
  uphillMeters: number;
  craterRimsAvoided: number;
  stepSlopesDeg: number[];
  isReturnLeg?: boolean;
}

export type LegExecutionStatus =
  | 'pending'
  | 'active'
  | 'completed'
  | 'skipped'
  | 'stopped'
  | 'failed';

export interface LegExecutionRecord {
  legIndex: number;
  fromLetter: string;
  toLetter: string;
  fromLabel: string;
  toLabel: string;
  colorHex?: string;
  status: LegExecutionStatus;
  failureReason?: string;
  plannedDistanceKm: number;
  actualDistanceKm: number;
  plannedMaxSlopeDeg: number;
  actualMaxSlopeDeg: number;
  elapsedSec: number;
  collisions: number;
  replans: number;
  photosCount: number;
}

export interface WaypointOptimizationResult {
  orderedIds: string[];
  originalDistanceKm: number;
  optimizedDistanceKm: number;
  savedDistanceKm: number;
  originalCost: number;
  optimizedCost: number;
  algorithm: 'brute_force' | 'nearest_neighbor';
  fixedEnd: boolean;
  returnToStart: boolean;
  costMode: PlanningMode;
  explanationKa: string;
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
  photoSchedule?: PhotoScheduleRule[];
  waypoints?: MissionWaypoint[];
  legs?: PlannedMissionLeg[];
  returnToStart?: boolean;
  optimization?: WaypointOptimizationResult | null;
  totalEstimatedTimeSec?: number;
  unreachableLegIndex?: number | null;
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
  | 'photo'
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
  missionId?: string;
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
  photosCount?: number;
  photos?: MissionPhotoSummary[];
  trackSamples?: TrackSampleRow[];
  waypoints?: MissionWaypoint[];
  legs?: LegExecutionRecord[];
  visitedOrder?: string[];
  returnToStart?: boolean;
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
  missionId?: string;
  createdAtIso: string;
  runLog: MissionRunLog;
  verdictKind: MissionVerdictKind;
  verdictTitle: string;
  whatWentWrong: string;
  statisticalRocksNote: string;
  agentReportText: string;
  aiGenerated: boolean;
  photosCount?: number;
  photos?: MissionPhotoSummary[];
  trackSamples?: TrackSampleRow[];
  waypoints?: MissionWaypoint[];
  legs?: LegExecutionRecord[];
  visitedOrder?: string[];
  returnToStart?: boolean;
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
