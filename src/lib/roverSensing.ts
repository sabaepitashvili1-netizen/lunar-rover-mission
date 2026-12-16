import type { Point } from './astar.ts';
import {
  sampleRealSlopeInfo,
  type Rover3DPose,
  type SurfaceContext,
} from './lunarTerrain3d.ts';
import { type LunarRock } from './rockField.ts';
import type { TerrainData } from './terrain.ts';

export const SENSOR_RANGE_M = 15;
export const SENSOR_HALF_FOV_DEG = 38;
export const SENSOR_HALF_FOV_RAD = (SENSOR_HALF_FOV_DEG * Math.PI) / 180;

export interface SensorDetection {
  kind: 'rock' | 'steep';
  eastM: number;
  northM: number;
  distanceM: number;
  angleRad: number; // relative to rover forward: + = left, - = right
  severity: 'caution' | 'critical';
  slopeDeg?: number;
  rockHeightM?: number;
}

export interface ForwardSensorScan {
  detections: SensorDetection[];
  nearestRockDistM: number | null;
  nearestBlockingRockDistM: number | null;
  nearestSteepSlopeDistM: number | null;
  steepestAheadDeg: number;
  hasBlockingHazard: boolean;
  hasCautionHazard: boolean;
  minClearanceDistM: number | null;
}

export interface AgentControlOutput {
  throttle: number;
  steer: number;
  waypointIdx: number;
  reachedGoal: boolean;
  detourActive: boolean;
  enteredDetour: boolean;
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Simulates a 15 m forward-looking lidar/stereo hazard cone in front of the rover.
 * Detects both statistical blocking/caution rocks (when illustrativeDetailEnabled) and
 * steep real DEM terrain cells (>= cautionDeg / >= forbiddenDeg).
 */
export function scanForwardSensor(
  ctx: SurfaceContext,
  pose: Rover3DPose,
  rocks: ReadonlyArray<LunarRock>,
  cautionDeg: number,
  forbiddenDeg: number
): ForwardSensorScan {
  const fwdE = -Math.sin(pose.yawRad);
  const fwdN = Math.cos(pose.yawRad);
  const rightE = Math.cos(pose.yawRad);
  const rightN = Math.sin(pose.yawRad);

  const detections: SensorDetection[] = [];
  let nearestRockDistM: number | null = null;
  let nearestBlockingRockDistM: number | null = null;
  let nearestSteepSlopeDistM: number | null = null;
  let steepestAheadDeg = 0;

  // 1. Scan rocks inside 15 m forward cone
  if (ctx.illustrativeDetailEnabled !== false) {
    for (let i = 0; i < rocks.length; i++) {
      const rock = rocks[i];
      const de = rock.eastM - pose.eastM;
      const dn = rock.northM - pose.northM;
      const dist = Math.hypot(de, dn);
      if (dist > SENSOR_RANGE_M + rock.radiusXZ || dist < 0.4) continue;

      const fwdComp = de * fwdE + dn * fwdN;
      const rightComp = de * rightE + dn * rightN;
      // Angle: + = left (-rightComp), - = right (+rightComp)
      const angleRad = Math.atan2(-rightComp, fwdComp);
      if (Math.abs(angleRad) > SENSOR_HALF_FOV_RAD + 0.08) continue;

      const clearDist = Math.max(0.2, dist - rock.radiusXZ);
      if (clearDist > SENSOR_RANGE_M) continue;

      if (nearestRockDistM === null || clearDist < nearestRockDistM) {
        nearestRockDistM = clearDist;
      }
      if (
        rock.blocking &&
        (nearestBlockingRockDistM === null || clearDist < nearestBlockingRockDistM)
      ) {
        nearestBlockingRockDistM = clearDist;
      }

      detections.push({
        kind: 'rock',
        eastM: rock.eastM,
        northM: rock.northM,
        distanceM: clearDist,
        angleRad,
        severity: rock.blocking ? 'critical' : 'caution',
        rockHeightM: rock.heightM,
      });
    }
  }

  // 2. Scan real DEM terrain slope rays inside the 15 m forward cone
  const rayAngles = [-0.58, -0.32, 0, 0.32, 0.58];
  const rayDists = [3.5, 7, 10.5, 14.5];
  for (let a = 0; a < rayAngles.length; a++) {
    const relAng = rayAngles[a];
    const worldYaw = pose.yawRad + relAng;
    const rFwdE = -Math.sin(worldYaw);
    const rFwdN = Math.cos(worldYaw);

    for (let d = 0; d < rayDists.length; d++) {
      const rDist = rayDists[d];
      const ptE = pose.eastM + rFwdE * rDist;
      const ptN = pose.northM + rFwdN * rDist;
      const slopeDeg = sampleRealSlopeInfo(ctx, ptE, ptN).slopeDeg;
      if (slopeDeg > steepestAheadDeg) steepestAheadDeg = slopeDeg;

      if (slopeDeg >= cautionDeg) {
        if (nearestSteepSlopeDistM === null || rDist < nearestSteepSlopeDistM) {
          nearestSteepSlopeDistM = rDist;
        }
        detections.push({
          kind: 'steep',
          eastM: ptE,
          northM: ptN,
          distanceM: rDist,
          angleRad: relAng,
          severity: slopeDeg >= forbiddenDeg ? 'critical' : 'caution',
          slopeDeg,
        });
        break; // nearest steep hazard along this ray is sufficient
      }
    }
  }

  detections.sort((a, b) => a.distanceM - b.distanceM);

  const hasBlockingHazard =
    nearestBlockingRockDistM !== null ||
    detections.some((d) => d.kind === 'steep' && d.severity === 'critical');
  const hasCautionHazard = hasBlockingHazard || detections.length > 0;

  let minClearanceDistM: number | null = null;
  for (let i = 0; i < detections.length; i++) {
    if (detections[i].severity === 'critical') {
      minClearanceDistM = detections[i].distanceM;
      break;
    }
  }
  if (minClearanceDistM === null && detections.length > 0) {
    minClearanceDistM = detections[0].distanceM;
  }

  return {
    detections,
    nearestRockDistM,
    nearestBlockingRockDistM,
    nearestSteepSlopeDistM,
    steepestAheadDeg,
    hasBlockingHazard,
    hasCautionHazard,
    minClearanceDistM,
  };
}

export function patchCellToWorldMeters(
  patchGrid: TerrainData,
  pt: Point
): { eastM: number; northM: number } {
  const half = (patchGrid.size - 1) / 2;
  return {
    eastM: (pt.x - half) * patchGrid.cellMeters,
    northM: (half - pt.y) * patchGrid.cellMeters,
  };
}

/**
 * Autonomous Rover Driver combining:
 * 1. Global A* path following over real LOLA slope data
 * 2. Local reactive obstacle avoidance around statistical boulders & local steep cells
 *    detected inside the simulated 15 m forward sensor cone.
 */
export function computeReactiveAgentStep(
  pose: Rover3DPose,
  patchGrid: TerrainData,
  globalPath: ReadonlyArray<Point>,
  goalCell: Point,
  currentWaypointIdx: number,
  scan: ForwardSensorScan,
  wasDetourActive: boolean
): AgentControlOutput {
  const goalM = patchCellToWorldMeters(patchGrid, goalCell);
  const distToGoal = Math.hypot(goalM.eastM - pose.eastM, goalM.northM - pose.northM);
  if (distToGoal <= 16) {
    return {
      throttle: 0,
      steer: 0,
      waypointIdx: Math.max(0, globalPath.length - 1),
      reachedGoal: true,
      detourActive: false,
      enteredDetour: false,
    };
  }

  let targetM = goalM;
  let nextIdx = currentWaypointIdx;

  if (globalPath.length > 0) {
    nextIdx = Math.max(0, Math.min(globalPath.length - 1, currentWaypointIdx));
    while (nextIdx < globalPath.length - 1) {
      const wpM = patchCellToWorldMeters(patchGrid, globalPath[nextIdx]);
      const reachR = Math.max(9, patchGrid.cellMeters * 0.72);
      if (Math.hypot(wpM.eastM - pose.eastM, wpM.northM - pose.northM) < reachR) {
        nextIdx++;
      } else {
        break;
      }
    }
    targetM = patchCellToWorldMeters(patchGrid, globalPath[nextIdx]);
  }

  // Desired global heading toward next A* waypoint (+yaw = CCW left from North)
  const dx = targetM.eastM - pose.eastM;
  const dn = targetM.northM - pose.northM;
  const desiredGlobalYaw = Math.atan2(-dx, dn);
  let headingErr = normalizeAngle(desiredGlobalYaw - pose.yawRad);

  // Local reactive repulsion from critical obstacles inside the 15 m sensor cone
  let avoidanceBias = 0;
  let closestCriticalDist = Infinity;

  for (let i = 0; i < scan.detections.length; i++) {
    const det = scan.detections[i];
    if (det.severity !== 'critical') continue;
    // Narrow corridor focus: react strongly to obstacles within +/- 28°
    if (Math.abs(det.angleRad) > 0.56 && det.distanceM > 5.5) continue;

    if (det.distanceM < closestCriticalDist) {
      closestCriticalDist = det.distanceM;
    }
    const proximity = Math.max(0, 1 - det.distanceM / SENSOR_RANGE_M);
    // Obstacle on left (+angleRad) -> steer right (-); obstacle on right (-angleRad) -> steer left (+)
    const dirSign = det.angleRad >= 0 ? -1 : 1;
    const weight = proximity * (1.25 - Math.min(0.95, Math.abs(det.angleRad)));
    avoidanceBias += dirSign * weight * 1.45;
  }

  const detourActive = Math.abs(avoidanceBias) > 0.14;
  const enteredDetour = detourActive && !wasDetourActive;

  let steer = Math.max(-1, Math.min(1, headingErr * 1.35 + avoidanceBias));
  let throttle = 0.72;

  if (closestCriticalDist < 2.2) {
    // Tight emergency pivot/slowdown when right in front of a boulder
    throttle = closestCriticalDist < 1.35 ? -0.35 : 0.22;
    steer = avoidanceBias >= 0 ? 1.0 : -1.0;
  } else if (detourActive) {
    throttle = 0.52;
  } else if (Math.abs(headingErr) > 0.9) {
    throttle = 0.35;
  }

  return {
    throttle,
    steer,
    waypointIdx: nextIdx,
    reachedGoal: false,
    detourActive,
    enteredDetour,
  };
}
