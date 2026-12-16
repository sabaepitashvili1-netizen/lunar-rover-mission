import type { Point } from './astar.ts';
import {
  computeRoverPitchRollDeg,
  isPointInSite5m,
  sampleRealDemHeightMeters,
  sampleRealSlopeInfo,
  type Rover3DPose,
  type SurfaceContext,
} from './lunarTerrain3d.ts';
import { type LunarRock } from './rockField.ts';
import type { TerrainData } from './terrain.ts';

export const SENSOR_RANGE_M = 15;
export const SENSOR_HALF_FOV_DEG = 38;
export const SENSOR_HALF_FOV_RAD = (SENSOR_HALF_FOV_DEG * Math.PI) / 180;

export type LandformClass = 'bowl' | 'rim' | 'ridge' | 'flat';

export interface SensorDetection {
  kind: 'rock' | 'steep' | 'crater_edge';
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
  nearestCraterEdgeDistM: number | null;
  steepestAheadDeg: number;
  hasBlockingHazard: boolean;
  hasCautionHazard: boolean;
  minClearanceDistM: number | null;
}

export interface RiskMap30m {
  maxRisk: number;
  avgRisk: number;
  steepCellCount: number;
  craterRimCount: number;
  rockCount: number;
  grid9x9Risk: number[]; // row-major 9x9 covering +-30 m around rover (north-to-south, west-to-east), 0..1
}

export interface RoverPerception {
  slopeUnderDeg: number;
  slopeAheadDeg: number;
  uphillAzimuthDeg: number; // 0 = N, 90 = E, 180 = S, 270 = W
  uphillRelDeg: number; // clockwise relative to rover forward (-180..+180)
  uphillSlopeDeg: number;
  isGoingUphill: boolean;
  pitchDeg: number;
  rollDeg: number;
  curvature: number; // positive = concave bowl, negative = convex rim/ridge
  landform: LandformClass;
  nearestCraterRimDistM: number | null;
  riskMap30m: RiskMap30m;
}

export interface AgentControlOutput {
  throttle: number;
  steer: number;
  waypointIdx: number;
  reachedGoal: boolean;
  detourActive: boolean;
  enteredDetour: boolean;
  needsReplan: boolean;
  blockedByForbidden: boolean;
  avoidedRock: boolean;
  avoidedCraterEdge: boolean;
  slowingForSlope: boolean;
}

export interface ReactiveAgentOptions {
  rockMarginM?: number;
  cautionDeg?: number;
  forbiddenDeg?: number;
  ctx?: SurfaceContext;
  slopeAheadDeg?: number;
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function signedDemLaplacian(
  ctx: SurfaceContext,
  eastM: number,
  northM: number,
  stepM?: number
): number {
  const step = stepM ?? (isPointInSite5m(ctx, eastM, northM) ? 8 : 24);
  const hC = sampleRealDemHeightMeters(ctx, eastM, northM);
  const hE = sampleRealDemHeightMeters(ctx, eastM + step, northM);
  const hW = sampleRealDemHeightMeters(ctx, eastM - step, northM);
  const hN = sampleRealDemHeightMeters(ctx, eastM, northM + step);
  const hS = sampleRealDemHeightMeters(ctx, eastM, northM - step);
  return (0.25 * (hE + hW + hN + hS) - hC) / step;
}

/**
 * Computes comprehensive real-DEM perception around the rover:
 * - slope under rover & 6m ahead
 * - uphill direction vector (world azimuth & rover-relative arrow angle)
 * - curvature & landform classification (bowl / rim / ridge / flat)
 * - 30 m radius risk grid combining slope, curvature/crater rims, and active rocks
 */
export function computeRoverPerception(
  ctx: SurfaceContext,
  pose: Rover3DPose,
  rocks: ReadonlyArray<LunarRock>,
  cautionDeg: number,
  forbiddenDeg: number
): RoverPerception {
  const fwdE = -Math.sin(pose.yawRad);
  const fwdN = Math.cos(pose.yawRad);
  const rightE = Math.cos(pose.yawRad);
  const rightN = Math.sin(pose.yawRad);

  const under = sampleRealSlopeInfo(ctx, pose.eastM, pose.northM);
  const ahead6 = sampleRealSlopeInfo(ctx, pose.eastM + fwdE * 6, pose.northM + fwdN * 6);
  const { pitchDeg, rollDeg } = computeRoverPitchRollDeg(
    under.gradEast,
    under.gradNorth,
    pose.yawRad
  );

  // Uphill gradient vector = (gradEast, gradNorth)
  const gradMag = Math.hypot(under.gradEast, under.gradNorth);
  let uphillAzimuthDeg = 0;
  let uphillRelDeg = 0;
  let isGoingUphill = false;
  if (gradMag > 1e-4) {
    uphillAzimuthDeg =
      ((Math.atan2(under.gradEast, under.gradNorth) * 180) / Math.PI + 360) % 360;
    const gradFwd = under.gradEast * fwdE + under.gradNorth * fwdN;
    const gradRight = under.gradEast * rightE + under.gradNorth * rightN;
    uphillRelDeg = (Math.atan2(gradRight, gradFwd) * 180) / Math.PI;
    isGoingUphill = gradFwd > 0.03;
  }

  const curvature = signedDemLaplacian(ctx, pose.eastM, pose.northM);
  let landform: LandformClass = 'flat';
  if (curvature > 0.055) {
    landform = 'bowl';
  } else if (curvature < -0.055 && under.slopeDeg >= cautionDeg * 0.6) {
    landform = 'rim';
  } else if (curvature < -0.045) {
    landform = 'ridge';
  }

  // Build 9x9 local risk map covering +-30 m (step = 7.5 m)
  const grid9x9Risk = new Array<number>(81).fill(0);
  const stepM = 7.5;
  let maxRisk = 0;
  let sumRisk = 0;
  let steepCellCount = 0;
  let craterRimCount = 0;
  let nearestCraterRimDistM: number | null = null;

  for (let gy = 0; gy < 9; gy++) {
    const offN = (4 - gy) * stepM;
    for (let gx = 0; gx < 9; gx++) {
      const offE = (gx - 4) * stepM;
      const dist = Math.hypot(offE, offN);
      const eM = pose.eastM + offE;
      const nM = pose.northM + offN;

      const sInfo = sampleRealSlopeInfo(ctx, eM, nM);
      const lap = signedDemLaplacian(ctx, eM, nM);
      const isBowlOrRim = Math.abs(lap) > 0.06 && sInfo.slopeDeg >= cautionDeg * 0.55;

      if (sInfo.slopeDeg >= cautionDeg) steepCellCount++;
      if (isBowlOrRim) {
        craterRimCount++;
        if (
          dist > 0.5 &&
          dist <= 30 &&
          (nearestCraterRimDistM === null || dist < nearestCraterRimDistM)
        ) {
          nearestCraterRimDistM = dist;
        }
      }

      const slopeRisk = Math.min(1, sInfo.slopeDeg / Math.max(1, forbiddenDeg));
      const rimRisk = isBowlOrRim ? 0.32 : 0;
      const risk = Math.min(1, slopeRisk * 0.85 + rimRisk);
      grid9x9Risk[gy * 9 + gx] = risk;
    }
  }

  let rockCount = 0;
  if (ctx.illustrativeDetailEnabled !== false) {
    for (let i = 0; i < rocks.length; i++) {
      const r = rocks[i];
      const de = r.eastM - pose.eastM;
      const dn = r.northM - pose.northM;
      if (Math.hypot(de, dn) > 30) continue;
      rockCount++;
      const gx = Math.max(0, Math.min(8, Math.round(de / stepM + 4)));
      const gy = Math.max(0, Math.min(8, Math.round(4 - dn / stepM)));
      const idx = gy * 9 + gx;
      const boost = r.blocking ? 0.45 : 0.18;
      grid9x9Risk[idx] = Math.min(1, grid9x9Risk[idx] + boost);
    }
  }

  for (let i = 0; i < 81; i++) {
    const v = grid9x9Risk[i];
    if (v > maxRisk) maxRisk = v;
    sumRisk += v;
  }

  return {
    slopeUnderDeg: under.slopeDeg,
    slopeAheadDeg: ahead6.slopeDeg,
    uphillAzimuthDeg,
    uphillRelDeg,
    uphillSlopeDeg: under.slopeDeg,
    isGoingUphill,
    pitchDeg,
    rollDeg,
    curvature,
    landform,
    nearestCraterRimDistM,
    riskMap30m: {
      maxRisk: Math.round(maxRisk * 100),
      avgRisk: Math.round((sumRisk / 81) * 100),
      steepCellCount,
      craterRimCount,
      rockCount,
      grid9x9Risk,
    },
  };
}

/**
 * Simulates a 15 m forward-looking lidar/stereo hazard cone in front of the rover.
 * Detects statistical rocks, crater edges (real DEM concave drops/rims), and steep DEM slopes.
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
  let nearestCraterEdgeDistM: number | null = null;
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

  // 2. Scan real DEM terrain slope & crater edges inside the 15 m forward cone
  const roverH = sampleRealDemHeightMeters(ctx, pose.eastM, pose.northM);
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

      const hPt = sampleRealDemHeightMeters(ctx, ptE, ptN);
      const lap = signedDemLaplacian(ctx, ptE, ptN);
      const isCraterDrop =
        (lap > 0.065 || hPt - roverH < -1.1) && slopeDeg >= Math.max(8, cautionDeg * 0.65);

      if (isCraterDrop || slopeDeg >= cautionDeg) {
        const kind: 'crater_edge' | 'steep' = isCraterDrop ? 'crater_edge' : 'steep';
        if (isCraterDrop) {
          if (nearestCraterEdgeDistM === null || rDist < nearestCraterEdgeDistM) {
            nearestCraterEdgeDistM = rDist;
          }
        } else if (nearestSteepSlopeDistM === null || rDist < nearestSteepSlopeDistM) {
          nearestSteepSlopeDistM = rDist;
        }

        detections.push({
          kind,
          eastM: ptE,
          northM: ptN,
          distanceM: rDist,
          angleRad: relAng,
          severity: slopeDeg >= forbiddenDeg ? 'critical' : 'caution',
          slopeDeg,
        });
        break; // nearest hazard along this ray is sufficient
      }
    }
  }

  detections.sort((a, b) => a.distanceM - b.distanceM);

  const hasBlockingHazard =
    nearestBlockingRockDistM !== null ||
    detections.some(
      (d) => (d.kind === 'steep' || d.kind === 'crater_edge') && d.severity === 'critical'
    );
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
    nearestCraterEdgeDistM,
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
 * 10 Hz autonomous controller combining:
 * 1. Global A* path following over real LOLA slope + crater data
 * 2. Local reactive avoidance around rocks (respecting rockMarginM) & crater edges
 * 3. Speed modulation on slopes + hard safety guard against entering forbidden cells
 * 4. Automatic re-plan trigger when blocked or unable to bypass safely
 */
export function computeReactiveAgentStep(
  pose: Rover3DPose,
  patchGrid: TerrainData,
  globalPath: ReadonlyArray<Point>,
  goalCell: Point,
  currentWaypointIdx: number,
  scan: ForwardSensorScan,
  wasDetourActive: boolean,
  options: ReactiveAgentOptions = {}
): AgentControlOutput {
  const rockMarginM = options.rockMarginM ?? 1.5;
  const cautionDeg = options.cautionDeg ?? 15;
  const forbiddenDeg = options.forbiddenDeg ?? 25;

  const goalM = patchCellToWorldMeters(patchGrid, goalCell);
  const distToGoal = Math.hypot(goalM.eastM - pose.eastM, goalM.northM - pose.northM);
  if (distToGoal <= Math.max(12, Math.min(18, patchGrid.cellMeters * 0.9))) {
    return {
      throttle: 0,
      steer: 0,
      waypointIdx: Math.max(0, globalPath.length - 1),
      reachedGoal: true,
      detourActive: false,
      enteredDetour: false,
      needsReplan: false,
      blockedByForbidden: false,
      avoidedRock: false,
      avoidedCraterEdge: false,
      slowingForSlope: false,
    };
  }

  let targetM = goalM;
  let nextIdx = currentWaypointIdx;

  if (globalPath.length > 0) {
    nextIdx = Math.max(0, Math.min(globalPath.length - 1, currentWaypointIdx));
    while (nextIdx < globalPath.length - 1) {
      const wpM = patchCellToWorldMeters(patchGrid, globalPath[nextIdx]);
      const reachR = Math.max(8, patchGrid.cellMeters * 0.72);
      if (Math.hypot(wpM.eastM - pose.eastM, wpM.northM - pose.northM) < reachR) {
        nextIdx++;
      } else {
        break;
      }
    }
    targetM = patchCellToWorldMeters(patchGrid, globalPath[nextIdx]);
  }

  const dx = targetM.eastM - pose.eastM;
  const dn = targetM.northM - pose.northM;
  const desiredGlobalYaw = Math.atan2(-dx, dn);
  const headingErr = normalizeAngle(desiredGlobalYaw - pose.yawRad);

  let avoidanceBias = 0;
  let closestCriticalDist = Infinity;
  let avoidedRock = false;
  let avoidedCraterEdge = false;
  let leftThreat = 0;
  let rightThreat = 0;

  const effectiveRange = Math.min(SENSOR_RANGE_M + 2, 12 + rockMarginM * 1.8);

  for (let i = 0; i < scan.detections.length; i++) {
    const det = scan.detections[i];
    const treatAsHazard =
      det.severity === 'critical' ||
      (det.kind === 'crater_edge' && det.distanceM < 11) ||
      (det.kind === 'rock' && det.distanceM < 5.5 + rockMarginM);

    if (!treatAsHazard) continue;
    if (Math.abs(det.angleRad) > 0.64 && det.distanceM > 5.5 + rockMarginM) continue;

    const paddedDist = Math.max(0.2, det.distanceM - Math.max(0, rockMarginM - 0.8));
    if (det.severity === 'critical' && paddedDist < closestCriticalDist) {
      closestCriticalDist = paddedDist;
    }

    const proximity = Math.max(0, 1 - paddedDist / effectiveRange);
    const dirSign = det.angleRad >= 0 ? -1 : 1;
    const baseGain = det.severity === 'critical' ? 1.55 : 0.85;
    const weight = proximity * (1.28 - Math.min(0.92, Math.abs(det.angleRad))) * baseGain;
    avoidanceBias += dirSign * weight;

    if (det.angleRad >= 0) leftThreat += weight;
    else rightThreat += weight;

    if (det.kind === 'rock') avoidedRock = true;
    if (det.kind === 'crater_edge') avoidedCraterEdge = true;
  }

  const detourActive = Math.abs(avoidanceBias) > 0.14;
  const enteredDetour = detourActive && !wasDetourActive;

  let steer = Math.max(-1, Math.min(1, headingErr * 1.35 + avoidanceBias));
  let throttle = 0.72;
  let slowingForSlope = false;
  let needsReplan = false;
  let blockedByForbidden = false;

  // Slow down proportionally on real slopes
  const slopeMetric = Math.max(options.slopeAheadDeg ?? 0, scan.steepestAheadDeg);
  if (slopeMetric >= cautionDeg) {
    slowingForSlope = true;
    const frac = Math.max(
      0,
      Math.min(1, (slopeMetric - cautionDeg) / Math.max(2, forbiddenDeg - cautionDeg))
    );
    throttle = Math.min(throttle, 0.56 - frac * 0.28);
  }

  // Hard guard: never intentionally drive forward into a forbidden DEM cell
  if (options.ctx) {
    const curSlope = sampleRealSlopeInfo(options.ctx, pose.eastM, pose.northM).slopeDeg;
    const checkYaw = pose.yawRad + steer * 0.28;
    const fE = -Math.sin(checkYaw);
    const fN = Math.cos(checkYaw);
    const look3 = sampleRealSlopeInfo(options.ctx, pose.eastM + fE * 3.2, pose.northM + fN * 3.2).slopeDeg;
    const look6 = sampleRealSlopeInfo(options.ctx, pose.eastM + fE * 6.0, pose.northM + fN * 6.0).slopeDeg;

    if ((look3 >= forbiddenDeg || look6 >= forbiddenDeg) && Math.max(look3, look6) >= curSlope) {
      // Check left vs right escape heading
      const leftYaw = pose.yawRad + 0.75;
      const rightYaw = pose.yawRad - 0.75;
      const leftSlope = sampleRealSlopeInfo(
        options.ctx,
        pose.eastM - Math.sin(leftYaw) * 5.0,
        pose.northM + Math.cos(leftYaw) * 5.0
      ).slopeDeg;
      const rightSlope = sampleRealSlopeInfo(
        options.ctx,
        pose.eastM - Math.sin(rightYaw) * 5.0,
        pose.northM + Math.cos(rightYaw) * 5.0
      ).slopeDeg;

      if (leftSlope < forbiddenDeg - 1 || rightSlope < forbiddenDeg - 1) {
        steer = leftSlope <= rightSlope ? 0.95 : -0.95;
        throttle = 0.24;
        slowingForSlope = true;
      } else {
        throttle = 0;
        steer = 0;
        blockedByForbidden = true;
        needsReplan = true;
      }
    }
  }

  // Symmetrical dead-end trap (hazards on both sides very close) -> stop and trigger re-plan
  if (!blockedByForbidden && closestCriticalDist < 1.9) {
    if (leftThreat > 0.65 && rightThreat > 0.65) {
      throttle = 0;
      steer = leftThreat >= rightThreat ? -1 : 1;
      needsReplan = true;
    } else {
      throttle = closestCriticalDist < 1.15 ? 0 : 0.22;
      steer = avoidanceBias >= 0 ? 1.0 : -1.0;
      if (closestCriticalDist < 1.15) needsReplan = true;
    }
  } else if (detourActive) {
    throttle = Math.min(throttle, 0.52);
  } else if (Math.abs(headingErr) > 0.9) {
    throttle = Math.min(throttle, 0.35);
  }

  return {
    throttle,
    steer,
    waypointIdx: nextIdx,
    reachedGoal: false,
    detourActive,
    enteredDetour,
    needsReplan,
    blockedByForbidden,
    avoidedRock,
    avoidedCraterEdge,
    slowingForSlope,
  };
}
