import { findSafeRouteAStar, type Point } from './astar.ts';
import type { Site5mData } from './moonLoader.ts';
import type { MoonMetadata } from './moonSurface.ts';
import type { TerrainData } from './terrain.ts';

export interface LandingSite {
  latDeg: number;
  lonDeg: number;
  label: string;
  presetId?: string;
}

export const SITE01_CENTER = {
  latDeg: -89.45,
  lonDeg: -137.3,
} as const;

export const LANDING_PRESETS: ReadonlyArray<
  LandingSite & { id: string; description: string }
> = [
  {
    id: 'site01-5m',
    latDeg: SITE01_CENTER.latDeg,
    lonDeg: SITE01_CENTER.lonDeg,
    label: 'Site01 · სამხრეთ პოლუსი (5 მ)',
    presetId: 'site01-5m',
    description: '5 მ LOLA პოლარული DEM · Connecting Ridge (89.45° ს.გ., 137.3° დ.გ.)',
  },
  {
    id: 'south-pole',
    latDeg: -90.0,
    lonDeg: 0.0,
    label: 'სამხრეთ პოლუსი (80 მ)',
    presetId: 'south-pole',
    description: '80 მ LOLA პოლარული არეალი (90.0° ს.გ.)',
  },
  {
    id: 'south-pole-ridge',
    latDeg: -86.0,
    lonDeg: 0.0,
    label: 'მალაპერტის ქედი',
    presetId: 'south-pole-ridge',
    description: 'მალაპერტის მასივი · 86.0° ს.გ., 0.0°',
  },
  {
    id: 'crater-rim',
    latDeg: -42.7,
    lonDeg: -11.3,
    label: 'ტიხოს კრატერის კიდე',
    presetId: 'crater-rim',
    description: 'ტიხოს კედელი · 42.7° ს.გ., 11.3° დ.გ.',
  },
  {
    id: 'mare-crossing',
    latDeg: 26.5,
    lonDeg: 4.0,
    label: 'მონს ჰედლი',
    presetId: 'mare-crossing',
    description: 'აპენინები · 26.5° ჩ.გ., 4.0° ა.გ.',
  },
];

export interface SurfaceContext {
  landingLatDeg: number;
  landingLonDeg: number;
  heightsMeters: Float32Array;
  heightWidth: number;
  heightHeight: number;
  meta: MoonMetadata;
  localTerrain: TerrainData | null; // 80 m real LOLA South Pole terrain.json
  site5m?: Site5mData | null; // 5 m/pixel Site01 South Pole DEM + slope
  illustrativeDetailEnabled?: boolean; // default true
  colorRgba?: Uint8ClampedArray;
  colorWidth?: number;
  colorHeight?: number;
}

function cubicCatmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Smooth bicubic (Catmull-Rom) sampling over the 2880x1440 16-bit moon_heights.png elevation buffer.
 * Zero grid stepping / blockiness on 3D terrain chunks.
 */
export function sampleElevationBicubicMeters(
  heightsMeters: Float32Array,
  width: number,
  height: number,
  latDeg: number,
  lonDeg: number
): number {
  const u = ((((lonDeg + 180) % 360) + 360) % 360) / 360;
  const v = Math.max(0, Math.min(1, (90 - latDeg) / 180));
  const fx = u * width - 0.5;
  const fy = v * height - 0.5;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;

  const colVals = [0, 0, 0, 0];
  for (let j = -1; j <= 2; j++) {
    const yy = Math.max(0, Math.min(height - 1, iy + j));
    const rowOff = yy * width;
    const xM1 = (((ix - 1) % width) + width) % width;
    const x0 = ((ix % width) + width) % width;
    const x1 = (((ix + 1) % width) + width) % width;
    const x2 = (((ix + 2) % width) + width) % width;

    colVals[j + 1] = cubicCatmullRom(
      heightsMeters[rowOff + xM1],
      heightsMeters[rowOff + x0],
      heightsMeters[rowOff + x1],
      heightsMeters[rowOff + x2],
      tx
    );
  }

  return cubicCatmullRom(colVals[0], colVals[1], colVals[2], colVals[3], ty);
}

/**
 * Smooth bicubic sampling over any square DEM height grid (e.g. 80 m terrain.json or 5 m Site01).
 */
export function sampleSquareGridBicubic(
  heights: ArrayLike<number>,
  size: number,
  gx: number,
  gy: number
): number {
  const clampedX = Math.max(0, Math.min(size - 1, gx));
  const clampedY = Math.max(0, Math.min(size - 1, gy));
  const ix = Math.floor(clampedX);
  const iy = Math.floor(clampedY);
  const tx = clampedX - ix;
  const ty = clampedY - iy;

  const rowVals = [0, 0, 0, 0];
  for (let j = -1; j <= 2; j++) {
    const yy = Math.max(0, Math.min(size - 1, iy + j));
    const rowOff = yy * size;
    const xM1 = Math.max(0, Math.min(size - 1, ix - 1));
    const x0 = Math.max(0, Math.min(size - 1, ix));
    const x1 = Math.max(0, Math.min(size - 1, ix + 1));
    const x2 = Math.max(0, Math.min(size - 1, ix + 2));

    rowVals[j + 1] = cubicCatmullRom(
      heights[rowOff + xM1],
      heights[rowOff + x0],
      heights[rowOff + x1],
      heights[rowOff + x2],
      tx
    );
  }

  return cubicCatmullRom(rowVals[0], rowVals[1], rowVals[2], rowVals[3], ty);
}

function sampleSquareGridBilinear(
  values: ArrayLike<number>,
  size: number,
  gx: number,
  gy: number
): number {
  const cx = Math.max(0, Math.min(size - 1, gx));
  const cy = Math.max(0, Math.min(size - 1, gy));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(size - 1, x0 + 1);
  const y1 = Math.min(size - 1, y0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;

  const v00 = values[y0 * size + x0];
  const v10 = values[y0 * size + x1];
  const v01 = values[y1 * size + x0];
  const v11 = values[y1 * size + x1];
  return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}

export function sampleLocalTerrainBicubicMeters(
  terrain: TerrainData,
  gx: number,
  gy: number
): number {
  return sampleSquareGridBicubic(terrain.heights, terrain.size, gx, gy);
}

/**
 * Converts local tangent-plane (eastMeters, northMeters) around (centerLatDeg, centerLonDeg)
 * into spherical lunar (latDeg, lonDeg) using inverse gnomonic projection.
 */
export function eastNorthToLatLon(
  centerLatDeg: number,
  centerLonDeg: number,
  eastMeters: number,
  northMeters: number,
  radiusKm = 1737.4
): { latDeg: number; lonDeg: number } {
  const rho = Math.hypot(eastMeters, northMeters);
  if (rho < 1e-3) {
    return { latDeg: centerLatDeg, lonDeg: centerLonDeg };
  }
  const R = radiusKm * 1000;
  const phi0 = (centerLatDeg * Math.PI) / 180;
  const lam0 = (centerLonDeg * Math.PI) / 180;
  const c = Math.atan(rho / R);
  const sinC = Math.sin(c);
  const cosC = Math.cos(c);

  const sinPhi = Math.max(
    -1,
    Math.min(1, cosC * Math.sin(phi0) + (northMeters * sinC * Math.cos(phi0)) / rho)
  );
  const latDeg = (Math.asin(sinPhi) * 180) / Math.PI;
  let lonDeg =
    ((lam0 +
      Math.atan2(
        eastMeters * sinC,
        rho * Math.cos(phi0) * cosC - northMeters * Math.sin(phi0) * sinC
      )) *
      180) /
    Math.PI;

  while (lonDeg > 180) lonDeg -= 360;
  while (lonDeg < -180) lonDeg += 360;
  return { latDeg, lonDeg };
}

/**
 * Projects (latDeg, lonDeg) onto the 5 m/pixel Site01 South Pole DEM (Connecting Ridge, -89.45°, -137.3°).
 * Returns fractional grid coordinates [0..width-1] or null if outside the 10.24 × 10.24 km site.
 */
export function latLonToSite5mGridXY(
  latDeg: number,
  lonDeg: number,
  site5m: Site5mData,
  radiusKm = 1737.4
): { gx: number; gy: number } | null {
  if (latDeg > -85.0) return null;
  const phi0 = (SITE01_CENTER.latDeg * Math.PI) / 180;
  const lam0 = (SITE01_CENTER.lonDeg * Math.PI) / 180;
  const phi = (latDeg * Math.PI) / 180;
  const lam = (lonDeg * Math.PI) / 180;
  const dLam = lam - lam0;
  const cosC = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(dLam);
  if (cosC <= 0.25) return null;

  const R = radiusKm * 1000;
  const k = R / cosC;
  const eastM = k * Math.cos(phi) * Math.sin(dLam);
  const northM =
    k * (Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(dLam));

  const half = (site5m.width - 1) / 2;
  const gx = half + eastM / site5m.meta.cellMeters;
  const gy = half - northM / site5m.meta.cellMeters;
  if (gx < 0 || gx > site5m.width - 1 || gy < 0 || gy > site5m.height - 1) {
    return null;
  }
  return { gx, gy };
}

export function isInsideSite5mZone(
  latDeg: number,
  lonDeg: number,
  site5m: Site5mData | null | undefined,
  radiusKm = 1737.4
): boolean {
  if (!site5m) return false;
  return latLonToSite5mGridXY(latDeg, lonDeg, site5m, radiusKm) !== null;
}

/**
 * Projects (latDeg, lonDeg) to local South Pole grid coordinates (in meters from -90 deg).
 * At the South Pole: +east corresponds to lon=+90 deg direction, +north along prime meridian (lon=0).
 */
export function latLonToSouthPoleGridXY(
  latDeg: number,
  lonDeg: number,
  terrain: TerrainData,
  radiusKm = 1737.4
): { gx: number; gy: number } | null {
  if (latDeg > -88.0) return null;
  const R = radiusKm * 1000;
  const coLatRad = ((90 + latDeg) * Math.PI) / 180;
  const rMeters = R * Math.tan(coLatRad);
  const lam = (lonDeg * Math.PI) / 180;
  const eastM = rMeters * Math.sin(lam);
  const northM = rMeters * Math.cos(lam);

  const half = (terrain.size - 1) / 2;
  const gx = half + eastM / terrain.cellMeters;
  const gy = half - northM / terrain.cellMeters;
  if (gx < 0 || gx > terrain.size - 1 || gy < 0 || gy > terrain.size - 1) {
    return null;
  }
  return { gx, gy };
}

export function isInsideSouthPoleZone(
  latDeg: number,
  lonDeg: number,
  localTerrain: TerrainData | null,
  radiusKm = 1737.4
): boolean {
  if (!localTerrain) return false;
  return latLonToSouthPoleGridXY(latDeg, lonDeg, localTerrain, radiusKm) !== null;
}

export function isPointInSite5m(
  ctx: SurfaceContext,
  eastMeters: number,
  northMeters: number
): boolean {
  if (!ctx.site5m) return false;
  const { latDeg, lonDeg } = eastNorthToLatLon(
    ctx.landingLatDeg,
    ctx.landingLonDeg,
    eastMeters,
    northMeters,
    ctx.meta.radiusKm
  );
  return isInsideSite5mZone(latDeg, lonDeg, ctx.site5m, ctx.meta.radiusKm);
}

/**
 * Real elevation sampler used by physics, hazards, and A* planner.
 * Priority: 5 m Site01 DEM -> 80 m terrain.json -> global 16-bit moon_heights.png.
 * NEVER includes illustrative fractal ripples, micro-craters, or statistical rocks.
 */
export function sampleRealDemHeightMeters(
  ctx: SurfaceContext,
  eastMeters: number,
  northMeters: number
): number {
  const { latDeg, lonDeg } = eastNorthToLatLon(
    ctx.landingLatDeg,
    ctx.landingLonDeg,
    eastMeters,
    northMeters,
    ctx.meta.radiusKm
  );

  if (ctx.site5m) {
    const s5XY = latLonToSite5mGridXY(latDeg, lonDeg, ctx.site5m, ctx.meta.radiusKm);
    if (s5XY) {
      return sampleSquareGridBicubic(
        ctx.site5m.heightsMeters,
        ctx.site5m.width,
        s5XY.gx,
        s5XY.gy
      );
    }
  }

  if (ctx.localTerrain) {
    const spXY = latLonToSouthPoleGridXY(
      latDeg,
      lonDeg,
      ctx.localTerrain,
      ctx.meta.radiusKm
    );
    if (spXY) {
      return sampleLocalTerrainBicubicMeters(ctx.localTerrain, spXY.gx, spXY.gy);
    }
  }

  return sampleElevationBicubicMeters(
    ctx.heightsMeters,
    ctx.heightWidth,
    ctx.heightHeight,
    latDeg,
    lonDeg
  );
}

/**
 * Deterministic multi-octave visual regolith undulation used ONLY for visual detail
 * outside high-resolution zones. Never affects slope hazard or collision checks.
 */
export function sampleIllustrativeMicroReliefMeters(
  eastMeters: number,
  northMeters: number
): number {
  const n1 =
    Math.sin(eastMeters * 0.043 + 0.4) * Math.cos(northMeters * 0.039 - 0.7) * 0.24;
  const n2 =
    Math.sin((eastMeters + northMeters) * 0.11) *
    Math.sin((eastMeters - northMeters) * 0.095) *
    0.11;
  const n3 = Math.cos(eastMeters * 0.23 - northMeters * 0.19) * 0.045;
  return n1 + n2 + n3;
}

/**
 * Deterministic procedural micro-crater bowls (1.8 m..4.5 m diameter, < 0.28 m depth)
 * purely for illustrative surface realism. Disabled completely when illustrativeDetailEnabled === false.
 */
export function sampleIllustrativeMicroCratersMeters(
  eastMeters: number,
  northMeters: number,
  depthScale = 1.0
): number {
  const cell = 14;
  const gx = Math.floor(eastMeters / cell);
  const gy = Math.floor(northMeters / cell);
  let delta = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = gx + dx;
      const cy = gy + dy;
      const h = ((Math.sin(cx * 91.7 + cy * 213.3) * 43758.5453) % 1 + 1) % 1;
      if (h < 0.42) continue;

      const ox = (cx + 0.2 + ((h * 7.3) % 0.6)) * cell;
      const oy = (cy + 0.2 + ((h * 11.9) % 0.6)) * cell;
      const r = 1.3 + ((h * 19.1) % 2.4);
      const d = Math.hypot(eastMeters - ox, northMeters - oy);
      if (d > r * 1.35) continue;

      const u = d / r;
      if (u <= 1.0) {
        // Bowl depression
        const depth = (0.12 + 0.14 * ((h * 3.7) % 1)) * depthScale;
        delta -= depth * (1 - u * u) * (1 - u * u);
      } else {
        // Subtle ejecta rim (1.0 .. 1.35 r)
        const rimT = (u - 1.0) / 0.35;
        const rim = Math.sin(rimT * Math.PI) * 0.035 * depthScale;
        delta += rim;
      }
    }
  }
  return delta;
}

export function isPointUsingIllustrativeDetail(
  ctx: SurfaceContext,
  eastMeters: number,
  northMeters: number
): boolean {
  const { latDeg, lonDeg } = eastNorthToLatLon(
    ctx.landingLatDeg,
    ctx.landingLonDeg,
    eastMeters,
    northMeters,
    ctx.meta.radiusKm
  );
  return (
    !isInsideSite5mZone(latDeg, lonDeg, ctx.site5m, ctx.meta.radiusKm) &&
    !isInsideSouthPoleZone(latDeg, lonDeg, ctx.localTerrain, ctx.meta.radiusKm)
  );
}

export function sampleVisualSurfaceHeightMeters(
  ctx: SurfaceContext,
  eastMeters: number,
  northMeters: number
): number {
  const base = sampleRealDemHeightMeters(ctx, eastMeters, northMeters);
  if (ctx.illustrativeDetailEnabled === false) {
    return base;
  }
  if (isPointUsingIllustrativeDetail(ctx, eastMeters, northMeters)) {
    return (
      base +
      sampleIllustrativeMicroReliefMeters(eastMeters, northMeters) +
      sampleIllustrativeMicroCratersMeters(eastMeters, northMeters, 1.0)
    );
  }
  if (isPointInSite5m(ctx, eastMeters, northMeters)) {
    return base + sampleIllustrativeMicroCratersMeters(eastMeters, northMeters, 0.55);
  }
  return base;
}

/**
 * Computes real topographic slope in degrees (0..90) strictly from real DEM / site_slope.png data.
 */
export function sampleRealSlopeInfo(
  ctx: SurfaceContext,
  eastMeters: number,
  northMeters: number
): { slopeDeg: number; gradEast: number; gradNorth: number } {
  const { latDeg, lonDeg } = eastNorthToLatLon(
    ctx.landingLatDeg,
    ctx.landingLonDeg,
    eastMeters,
    northMeters,
    ctx.meta.radiusKm
  );

  if (ctx.site5m) {
    const s5XY = latLonToSite5mGridXY(latDeg, lonDeg, ctx.site5m, ctx.meta.radiusKm);
    if (s5XY) {
      const eps = Math.max(2.0, ctx.site5m.meta.cellMeters * 0.5);
      const hE1 = sampleRealDemHeightMeters(ctx, eastMeters + eps, northMeters);
      const hE0 = sampleRealDemHeightMeters(ctx, eastMeters - eps, northMeters);
      const hN1 = sampleRealDemHeightMeters(ctx, eastMeters, northMeters + eps);
      const hN0 = sampleRealDemHeightMeters(ctx, eastMeters, northMeters - eps);
      const gradEast = (hE1 - hE0) / (2 * eps);
      const gradNorth = (hN1 - hN0) / (2 * eps);
      const realSlopeDeg = sampleSquareGridBilinear(
        ctx.site5m.slopesDeg,
        ctx.site5m.width,
        s5XY.gx,
        s5XY.gy
      );
      return { slopeDeg: realSlopeDeg, gradEast, gradNorth };
    }
  }

  const eps =
    ctx.localTerrain &&
    isInsideSouthPoleZone(latDeg, lonDeg, ctx.localTerrain, ctx.meta.radiusKm)
      ? Math.max(8, ctx.localTerrain.cellMeters * 0.2)
      : 28;
  const hE1 = sampleRealDemHeightMeters(ctx, eastMeters + eps, northMeters);
  const hE0 = sampleRealDemHeightMeters(ctx, eastMeters - eps, northMeters);
  const hN1 = sampleRealDemHeightMeters(ctx, eastMeters, northMeters + eps);
  const hN0 = sampleRealDemHeightMeters(ctx, eastMeters, northMeters - eps);
  const gradEast = (hE1 - hE0) / (2 * eps);
  const gradNorth = (hN1 - hN0) / (2 * eps);
  const slopeDeg = (Math.atan(Math.hypot(gradEast, gradNorth)) * 180) / Math.PI;
  return { slopeDeg, gradEast, gradNorth };
}

/**
 * Estimates real topographic curvature (dimensionless Laplacian magnitude) around (eastMeters, northMeters)
 * so statistical rock abundance increases authentically near crater rims and sharp ridge breaks.
 */
export function sampleRealCurvature(
  ctx: SurfaceContext,
  eastMeters: number,
  northMeters: number
): number {
  const step = isPointInSite5m(ctx, eastMeters, northMeters) ? 10 : 40;
  const hC = sampleRealDemHeightMeters(ctx, eastMeters, northMeters);
  const hE = sampleRealDemHeightMeters(ctx, eastMeters + step, northMeters);
  const hW = sampleRealDemHeightMeters(ctx, eastMeters - step, northMeters);
  const hN = sampleRealDemHeightMeters(ctx, eastMeters, northMeters + step);
  const hS = sampleRealDemHeightMeters(ctx, eastMeters, northMeters - step);
  return Math.abs(hE + hW + hN + hS - 4 * hC) / step;
}

/**
 * Samples NASA CGI Moon Kit colour map only as normalized RGB ground tint [0..1].
 */
export function sampleMoonColorTint(
  ctx: SurfaceContext,
  eastMeters: number,
  northMeters: number
): [number, number, number] {
  if (!ctx.colorRgba || !ctx.colorWidth || !ctx.colorHeight) {
    return [0.46, 0.46, 0.47];
  }
  const { latDeg, lonDeg } = eastNorthToLatLon(
    ctx.landingLatDeg,
    ctx.landingLonDeg,
    eastMeters,
    northMeters,
    ctx.meta.radiusKm
  );
  const u = ((((lonDeg + 180) % 360) + 360) % 360) / 360;
  const v = Math.max(0, Math.min(1, (90 - latDeg) / 180));
  const x = Math.max(0, Math.min(ctx.colorWidth - 1, Math.floor(u * ctx.colorWidth)));
  const y = Math.max(0, Math.min(ctx.colorHeight - 1, Math.floor(v * ctx.colorHeight)));
  const idx = (y * ctx.colorWidth + x) * 4;
  return [
    ctx.colorRgba[idx] / 255,
    ctx.colorRgba[idx + 1] / 255,
    ctx.colorRgba[idx + 2] / 255,
  ];
}

/**
 * Extracts a real TerrainData grid centered at (centerEastM, centerNorthM) strictly from
 * real DEM heights so A* pathfinding and the tactical minimap work at any landing site.
 */
export function buildRealLocalPatchGrid(
  ctx: SurfaceContext,
  centerEastM: number,
  centerNorthM: number,
  gridSize?: number,
  cellMeters?: number
): TerrainData {
  const inSite5m = isPointInSite5m(ctx, centerEastM, centerNorthM);
  const in80m =
    !inSite5m &&
    ctx.localTerrain !== null &&
    isInsideSouthPoleZone(ctx.landingLatDeg, ctx.landingLonDeg, ctx.localTerrain, ctx.meta.radiusKm);

  const resolvedSize = gridSize ?? (inSite5m ? 96 : 64);
  const resolvedCellM = cellMeters ?? (inSite5m ? 10 : in80m ? 80 : 65);
  const heights = new Array<number>(resolvedSize * resolvedSize);
  const half = (resolvedSize - 1) / 2;

  for (let y = 0; y < resolvedSize; y++) {
    const northM = centerNorthM + (half - y) * resolvedCellM;
    for (let x = 0; x < resolvedSize; x++) {
      const eastM = centerEastM + (x - half) * resolvedCellM;
      heights[y * resolvedSize + x] =
        Math.round(sampleRealDemHeightMeters(ctx, eastM, northM) * 10) / 10;
    }
  }

  return {
    size: resolvedSize,
    cellMeters: resolvedCellM,
    source: inSite5m && ctx.site5m
      ? ctx.site5m.meta.source
      : in80m && ctx.localTerrain
        ? ctx.localTerrain.source
        : ctx.meta.source,
    product: inSite5m && ctx.site5m
      ? ctx.site5m.meta.product
      : in80m && ctx.localTerrain
        ? ctx.localTerrain.product
        : `${ctx.meta.product} (2880×1440 bicubic)`,
    heights,
  };
}

/**
 * Picks a verifiable safe navigation goal on the local patch grid
 * that is reachable under maxSlopeDeg via A* while passing near realistic terrain relief.
 */
export function find3DMissionGoal(
  patchGrid: TerrainData,
  startCell: Point,
  maxSlopeDeg: number
): { goalCell: Point; path: Point[]; distanceKm: number } | null {
  const size = patchGrid.size;
  const scale = size >= 90 ? 1.5 : 1.0;
  const rawOffsets = [
    [18, -16],
    [-17, -18],
    [20, 12],
    [-19, 14],
    [12, -20],
    [-12, -20],
    [14, 18],
    [-14, 18],
    [10, -10],
    [-10, 10],
  ];

  for (const [odx, ody] of rawOffsets) {
    const dx = Math.round(odx * scale);
    const dy = Math.round(ody * scale);
    const gx = Math.max(3, Math.min(size - 4, startCell.x + dx));
    const gy = Math.max(3, Math.min(size - 4, startCell.y + dy));
    const goalCell = { x: gx, y: gy };
    const route = findSafeRouteAStar(
      { size: patchGrid.size, cellMeters: patchGrid.cellMeters, heights: patchGrid.heights },
      { start: startCell, goal: goalCell, maxSlopeDeg }
    );
    if (route.found && route.path.length >= 6) {
      return {
        goalCell,
        path: route.path,
        distanceKm: route.distanceKm,
      };
    }
  }

  for (let r = 8; r <= 24; r += 4) {
    for (const [dx, dy] of [
      [r, 0],
      [-r, 0],
      [0, r],
      [0, -r],
    ]) {
      const gx = Math.max(2, Math.min(size - 3, startCell.x + dx));
      const gy = Math.max(2, Math.min(size - 3, startCell.y + dy));
      const route = findSafeRouteAStar(
        { size: patchGrid.size, cellMeters: patchGrid.cellMeters, heights: patchGrid.heights },
        { start: startCell, goal: { x: gx, y: gy }, maxSlopeDeg }
      );
      if (route.found && route.path.length >= 4) {
        return {
          goalCell: { x: gx, y: gy },
          path: route.path,
          distanceKm: route.distanceKm,
        };
      }
    }
  }

  return null;
}

export interface Rover3DPose {
  eastM: number;
  northM: number;
  yawRad: number; // 0 = North (-Z), + = CCW left turn toward West (-X)
  speedMps: number;
  wheelSpinRad: number;
}

export interface RoverStepOutcome {
  pose: Rover3DPose;
  lastSafePose: Rover3DPose;
  collided: boolean;
  slopeDeg: number;
  pitchDeg: number;
  rollDeg: number;
  stepDistanceMeters: number;
}

/**
 * Computes ground-plane pitch/roll angles (degrees) from vehicle orientation and terrain slope.
 */
export function computeRoverPitchRollDeg(
  gradEast: number,
  gradNorth: number,
  yawRad: number
): { pitchDeg: number; rollDeg: number } {
  const fwdE = -Math.sin(yawRad);
  const fwdN = Math.cos(yawRad);
  const rightE = Math.cos(yawRad);
  const rightN = Math.sin(yawRad);

  const forwardSlope = gradEast * fwdE + gradNorth * fwdN;
  const rightSlope = gradEast * rightE + gradNorth * rightN;

  const pitchDeg = (Math.atan(forwardSlope) * 180) / Math.PI;
  const rollDeg = (-Math.atan(rightSlope) * 180) / Math.PI;
  return { pitchDeg, rollDeg };
}

/**
 * Advances 3D rover kinematics cleanly for one frame and checks forbidden-slope collision
 * strictly against real DEM slope data.
 */
export function stepRover3DKinematics(
  ctx: SurfaceContext,
  pose: Rover3DPose,
  lastSafePose: Rover3DPose,
  throttle: number,
  steer: number,
  dt: number,
  maxSpeedMps: number,
  turnSpeedRad: number,
  forbiddenSlopeDeg: number,
  wasBlocked: boolean
): RoverStepOutcome {
  const clampedDt = Math.max(0, Math.min(0.05, dt));
  const nextYaw = pose.yawRad + steer * turnSpeedRad * clampedDt;

  const targetSpeed = throttle * maxSpeedMps;
  const accelAlpha = 1 - Math.exp(-5.5 * clampedDt);
  const nextSpeed = pose.speedMps + (targetSpeed - pose.speedMps) * accelAlpha;

  const fwdE = -Math.sin(nextYaw);
  const fwdN = Math.cos(nextYaw);
  const moveDist = nextSpeed * clampedDt;

  const candE = pose.eastM + fwdE * moveDist;
  const candN = pose.northM + fwdN * moveDist;

  const curSlopeInfo = sampleRealSlopeInfo(ctx, pose.eastM, pose.northM);
  const candSlopeInfo = sampleRealSlopeInfo(ctx, candE, candN);

  const enteringForbidden = candSlopeInfo.slopeDeg >= forbiddenSlopeDeg;
  const movingSteeper = candSlopeInfo.slopeDeg >= curSlopeInfo.slopeDeg - 0.15;

  if (
    enteringForbidden &&
    (movingSteeper || Math.abs(moveDist) > 1e-4) &&
    (!wasBlocked || movingSteeper)
  ) {
    const { pitchDeg, rollDeg } = computeRoverPitchRollDeg(
      candSlopeInfo.gradEast,
      candSlopeInfo.gradNorth,
      nextYaw
    );
    return {
      pose: {
        eastM: pose.eastM,
        northM: pose.northM,
        yawRad: nextYaw,
        speedMps: 0,
        wheelSpinRad: pose.wheelSpinRad,
      },
      lastSafePose,
      collided: !wasBlocked && Math.abs(moveDist) > 1e-4,
      slopeDeg: candSlopeInfo.slopeDeg,
      pitchDeg,
      rollDeg,
      stepDistanceMeters: 0,
    };
  }

  const nextPose: Rover3DPose = {
    eastM: candE,
    northM: candN,
    yawRad: nextYaw,
    speedMps: nextSpeed,
    wheelSpinRad: pose.wheelSpinRad + moveDist / 0.36,
  };

  const nextSafe =
    candSlopeInfo.slopeDeg < Math.max(4, forbiddenSlopeDeg - 1.5)
      ? { ...nextPose, speedMps: 0 }
      : lastSafePose;

  const { pitchDeg, rollDeg } = computeRoverPitchRollDeg(
    candSlopeInfo.gradEast,
    candSlopeInfo.gradNorth,
    nextYaw
  );

  return {
    pose: nextPose,
    lastSafePose: nextSafe,
    collided: false,
    slopeDeg: candSlopeInfo.slopeDeg,
    pitchDeg,
    rollDeg,
    stepDistanceMeters: Math.abs(moveDist),
  };
}
