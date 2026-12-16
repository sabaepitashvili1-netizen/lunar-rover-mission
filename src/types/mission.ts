import type { Point, StraightLineBaseline } from '../lib/astar.ts';

export type ScreenId = 'intro' | 'mission' | 'debrief' | 'sources';

export type ControlMode = 'manual' | 'agent';

export type PlacementTarget = 'start' | 'goal';

export interface RunMetrics {
  mode: 'manual' | 'agent';
  completed: boolean;
  found: boolean;
  distanceKm: number;
  globalDistanceKm?: number;
  localDetours?: number;
  localDetourMeters?: number;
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
