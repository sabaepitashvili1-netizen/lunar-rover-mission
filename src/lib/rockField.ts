import {
  sampleRealCurvature,
  sampleRealSlopeInfo,
  sampleVisualSurfaceHeightMeters,
  type Rover3DPose,
  type SurfaceContext,
} from './lunarTerrain3d.ts';

/**
 * Statistical Lunar Rock Field Model (Illustrative — NEVER real LOLA positions)
 * -----------------------------------------------------------------------------
 * 1. Spatial cells of 16 m × 16 m seeded deterministically from (landingLat, landingLon, gx, gy).
 * 2. Rock abundance slider (0.0 .. 2.0) sets baseline areal count, boosted locally near steep
 *    slopes (slopeDeg >= 10°) and sharp crater rims / ridge breaks (DEM Laplacian curvature).
 * 3. Size-frequency distribution follows an inverse-CDF power law (α = 2.15, H_min = 0.11 m,
 *    H_max = 1.05 m): many cobbles/pebbles (<= 0.36 m) and rare tall boulders (> 0.36 m).
 * 4. Rover wheel radius = 0.36 m (wheel diameter = 0.72 m -> half wheel diameter = 0.36 m):
 *    - heightM > 0.36 m: blocks forward/reverse travel (collision +1, rover stops).
 *    - heightM <= 0.36 m: traversable bump lifting matching wheel & slightly pitching/rolling hull.
 */

export const ROVER_WHEEL_RADIUS_M = 0.36;
export const ROVER_WHEEL_DIAMETER_M = ROVER_WHEEL_RADIUS_M * 2; // 0.72 m
export const ROCK_BLOCKING_HEIGHT_M = ROVER_WHEEL_DIAMETER_M * 0.5; // 0.36 m
export const ROCK_CELL_SIZE_M = 16;

export interface LunarRock {
  id: string;
  eastM: number;
  northM: number;
  groundY: number;
  radiusXZ: number;
  heightM: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  shade: number; // 0.72 .. 1.08 brightness multiplier
  blocking: boolean; // heightM > ROCK_BLOCKING_HEIGHT_M (0.36 m)
}

export interface RockInteractionResult {
  blocked: boolean;
  blockingRock: LunarRock | null;
  bumpPitchDeg: number;
  bumpRollDeg: number;
  wheelLifts: number[]; // 6 wheel lift offsets in meters [FL, ML, RL, FR, MR, RR]
}

function createPrng(seedA: number, seedB: number, seedC: number): () => number {
  let state =
    ((Math.imul(seedA | 0, 374761393) ^
      Math.imul(seedB | 0, 668265263) ^
      Math.imul(seedC | 0, 2147483647)) >>>
      0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Documented power-law rock height SFD (alpha = 2.15, H_min = 0.11 m, H_max = 1.05 m).
 * Produces ~86% small rocks (<= 0.36 m) and ~14% blocking boulders (> 0.36 m).
 */
export function samplePowerLawRockHeightMeters(u: number): number {
  const hMin = 0.11;
  const hMax = 1.05;
  const alpha = 2.15;
  const clampedU = Math.max(0, Math.min(0.999999, u));
  const ratioPow = Math.pow(hMin / hMax, alpha);
  const denom = 1 - clampedU * (1 - ratioPow);
  return hMin * Math.pow(denom, -1 / alpha);
}

/**
 * Generates deterministic statistical rocks inside grid cell (gx, gy).
 * Landing origin (within 6.5 m of (0, 0)) is kept rock-free so the rover never spawns embedded.
 */
export function generateCellRocks(
  ctx: SurfaceContext,
  gx: number,
  gy: number,
  rockAbundance: number
): LunarRock[] {
  if (rockAbundance <= 0.01) return [];

  const siteSeed =
    Math.round(ctx.landingLatDeg * 1000) * 131 + Math.round(ctx.landingLonDeg * 1000);
  const rand = createPrng(gx, gy, siteSeed);

  const cellCenterE = (gx + 0.5) * ROCK_CELL_SIZE_M;
  const cellCenterN = (gy + 0.5) * ROCK_CELL_SIZE_M;

  const slopeDeg = sampleRealSlopeInfo(ctx, cellCenterE, cellCenterN).slopeDeg;
  const curvature = sampleRealCurvature(ctx, cellCenterE, cellCenterN);

  const slopeBoost = Math.min(1.35, Math.max(0, (slopeDeg - 6) * 0.065));
  const rimBoost = Math.min(1.65, curvature * 6.5);
  const meanCount = rockAbundance * (1.25 + slopeBoost + rimBoost);

  const baseCount = Math.floor(meanCount);
  const fracCount = rand() < meanCount - baseCount ? 1 : 0;
  const count = Math.min(9, baseCount + fracCount);

  const rocks: LunarRock[] = [];
  for (let i = 0; i < count; i++) {
    const eastM = (gx + 0.08 + rand() * 0.84) * ROCK_CELL_SIZE_M;
    const northM = (gy + 0.08 + rand() * 0.84) * ROCK_CELL_SIZE_M;
    const uHeight = rand();
    const aspect = 1.05 + rand() * 0.65;
    const rotY = rand() * Math.PI * 2;
    const tiltX = (rand() - 0.5) * 0.45;
    const tiltZ = (rand() - 0.5) * 0.45;
    const shade = 0.74 + rand() * 0.34;

    // Keep exact landing pad clear of obstacles so spawn is always safe
    if (Math.hypot(eastM, northM) < 6.5) continue;

    const heightM = samplePowerLawRockHeightMeters(uHeight);
    const radiusXZ = Math.max(0.14, heightM * aspect * 0.68);
    const groundY = sampleVisualSurfaceHeightMeters(ctx, eastM, northM);

    rocks.push({
      id: `${gx},${gy}:${i}`,
      eastM,
      northM,
      groundY,
      radiusXZ,
      heightM,
      rotY,
      tiltX,
      tiltZ,
      shade,
      blocking: heightM > ROCK_BLOCKING_HEIGHT_M,
    });
  }

  return rocks;
}

/**
 * Queries all statistical rocks within `radiusM` of `(centerEastM, centerNorthM)`.
 * Sorted nearest-first so InstancedMesh priority always keeps nearby rocks crisp.
 */
export function queryRocksInRadius(
  ctx: SurfaceContext,
  centerEastM: number,
  centerNorthM: number,
  radiusM: number,
  rockAbundance: number
): LunarRock[] {
  if (rockAbundance <= 0.01 || ctx.illustrativeDetailEnabled === false) return [];

  const minGx = Math.floor((centerEastM - radiusM) / ROCK_CELL_SIZE_M);
  const maxGx = Math.floor((centerEastM + radiusM) / ROCK_CELL_SIZE_M);
  const minGy = Math.floor((centerNorthM - radiusM) / ROCK_CELL_SIZE_M);
  const maxGy = Math.floor((centerNorthM + radiusM) / ROCK_CELL_SIZE_M);
  const r2 = radiusM * radiusM;

  const out: Array<{ rock: LunarRock; d2: number }> = [];
  for (let gy = minGy; gy <= maxGy; gy++) {
    for (let gx = minGx; gx <= maxGx; gx++) {
      const cellRocks = generateCellRocks(ctx, gx, gy, rockAbundance);
      for (let i = 0; i < cellRocks.length; i++) {
        const rock = cellRocks[i];
        const de = rock.eastM - centerEastM;
        const dn = rock.northM - centerNorthM;
        const d2 = de * de + dn * dn;
        if (d2 <= r2) {
          out.push({ rock, d2 });
        }
      }
    }
  }

  out.sort((a, b) => a.d2 - b.d2);
  return out.map((item) => item.rock);
}

/**
 * Evaluates physical interaction between statistical rocks and the 6-wheeled rover:
 * - Any rock taller than half wheel diameter (> 0.36 m) intersecting the chassis or wheels blocks movement.
 * - Smaller traversable rocks (<= 0.36 m) lift individual wheels & induce realistic body pitch/roll bumps.
 */
export function evaluateRockInteraction(
  rocks: ReadonlyArray<LunarRock>,
  pose: Rover3DPose,
  wheelOffsets: ReadonlyArray<{ x: number; z: number }>,
  moveEast: number,
  moveNorth: number
): RockInteractionResult {
  const wheelLifts = new Array<number>(wheelOffsets.length).fill(0);
  if (rocks.length === 0) {
    return {
      blocked: false,
      blockingRock: null,
      bumpPitchDeg: 0,
      bumpRollDeg: 0,
      wheelLifts,
    };
  }

  const fwdE = -Math.sin(pose.yawRad);
  const fwdN = Math.cos(pose.yawRad);
  const rightE = Math.cos(pose.yawRad);
  const rightN = Math.sin(pose.yawRad);
  const isMoving = Math.hypot(moveEast, moveNorth) > 1e-4;

  let blockingRock: LunarRock | null = null;
  let blocked = false;

  for (let i = 0; i < rocks.length; i++) {
    const rock = rocks[i];
    const de = rock.eastM - pose.eastM;
    const dn = rock.northM - pose.northM;
    const dist = Math.hypot(de, dn);
    if (dist > 3.2 + rock.radiusXZ) continue;

    // Check against rover chassis rectangle (~2.2m wide x 2.6m long) + wheel contact circles
    const localRight = de * rightE + dn * rightN;
    const localFwd = de * fwdE + dn * fwdN;
    const chassisHalfW = 1.18 + rock.radiusXZ * 0.72;
    const chassisHalfL = 1.32 + rock.radiusXZ * 0.72;

    if (
      rock.blocking &&
      Math.abs(localRight) <= chassisHalfW &&
      Math.abs(localFwd) <= chassisHalfL
    ) {
      // Only block if motion drives into/closer to the blocking boulder (allows reversing out cleanly!)
      const dotToward = de * moveEast + dn * moveNorth;
      if (!isMoving || dotToward > 0) {
        blocked = true;
        blockingRock = rock;
        break;
      }
    }

    // Small rock wheel bump & lift (<= 0.36 m)
    if (!rock.blocking) {
      for (let w = 0; w < wheelOffsets.length; w++) {
        const wo = wheelOffsets[w];
        const wE = pose.eastM + rightE * wo.x - fwdE * wo.z;
        const wN = pose.northM + rightN * wo.x - fwdN * wo.z;
        const wd = Math.hypot(rock.eastM - wE, rock.northM - wN);
        const reach = rock.radiusXZ + 0.34;
        if (wd < reach) {
          const factor = 1 - wd / reach;
          wheelLifts[w] = Math.max(wheelLifts[w], rock.heightM * 0.75 * factor);
        }
      }
    }
  }

  let bumpPitchDeg = 0;
  let bumpRollDeg = 0;
  if (wheelLifts.length >= 6) {
    const frontAvg = (wheelLifts[0] + wheelLifts[3]) * 0.5;
    const rearAvg = (wheelLifts[2] + wheelLifts[5]) * 0.5;
    const leftAvg = (wheelLifts[0] + wheelLifts[1] + wheelLifts[2]) / 3;
    const rightAvg = (wheelLifts[3] + wheelLifts[4] + wheelLifts[5]) / 3;
    bumpPitchDeg = (Math.atan2(frontAvg - rearAvg, 2.1) * 180) / Math.PI;
    bumpRollDeg = (Math.atan2(leftAvg - rightAvg, 2.04) * 180) / Math.PI;
  }

  return {
    blocked,
    blockingRock,
    bumpPitchDeg,
    bumpRollDeg,
    wheelLifts,
  };
}
