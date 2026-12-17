import {
  buildCraterHazardMask,
  findSafeRouteAStar,
  type GridInput,
  type Point,
} from './astar.ts';
import { eastNorthToLatLon } from './lunarTerrain3d.ts';
import { computeCellMaxSlopes } from './terrain.ts';

export type FeatureKind = 'hill' | 'crater_rim' | 'flat' | 'start' | 'cliff';

export interface TopographicFeature {
  id: string;
  kind: FeatureKind;
  georgianName: string;
  cell: Point;
  latDeg: number;
  lonDeg: number;
  elevationM: number;
  slopeDeg: number;
  distanceFromStartM: number;
}

export interface GoalResolution {
  ok: boolean;
  cell?: Point;
  latDeg?: number;
  lonDeg?: number;
  matchedFeature?: string;
  distanceFromStartM?: number;
  clampedNote?: string;
  error?: string;
}

export function latLonToPatchCell(
  landingLatDeg: number,
  landingLonDeg: number,
  targetLatDeg: number,
  targetLonDeg: number,
  size: number,
  cellMeters: number,
  radiusKm = 1737.4
): Point | null {
  const R = radiusKm * 1000;
  const phi0 = (landingLatDeg * Math.PI) / 180;
  const lam0 = (landingLonDeg * Math.PI) / 180;
  const phi = (targetLatDeg * Math.PI) / 180;
  const lam = (targetLonDeg * Math.PI) / 180;
  const dLam = lam - lam0;

  const cosC =
    Math.sin(phi0) * Math.sin(phi) +
    Math.cos(phi0) * Math.cos(phi) * Math.cos(dLam);
  if (cosC <= 0.1) return null;

  const k = R / cosC;
  const eastM = k * Math.cos(phi) * Math.sin(dLam);
  const northM =
    k *
    (Math.cos(phi0) * Math.sin(phi) -
      Math.sin(phi0) * Math.cos(phi) * Math.cos(dLam));

  const half = (size - 1) / 2;
  const gx = Math.round(half + eastM / cellMeters);
  const gy = Math.round(half - northM / cellMeters);
  if (gx < 0 || gx >= size || gy < 0 || gy >= size) {
    return null;
  }
  return { x: gx, y: gy };
}

export function cellToPatchLatLon(
  landingLatDeg: number,
  landingLonDeg: number,
  cell: Point,
  size: number,
  cellMeters: number
): { latDeg: number; lonDeg: number } {
  const half = (size - 1) / 2;
  const eastM = (cell.x - half) * cellMeters;
  const northM = (half - cell.y) * cellMeters;
  return eastNorthToLatLon(landingLatDeg, landingLonDeg, eastM, northM);
}

const cellToLatLon = cellToPatchLatLon;

/**
 * Extracts real named topographic features directly from the active DEM patch grid:
 * - ბორცვი / ქედი (hill / local elevation peak)
 * - კრატერის კიდე (crater rim overlooking concave depression)
 * - ვაკე (gentlest low-slope plain)
 * - ციცაბო კლდე (steepest cliff slope)
 */
export function analyzeTerrainFeatures(
  grid: GridInput,
  landingLatDeg: number,
  landingLonDeg: number,
  startCell: Point,
  maxSlopeDeg: number
): TopographicFeature[] {
  const { size, cellMeters, heights } = grid;
  const slopes = computeCellMaxSlopes({
    size,
    cellMeters,
    source: 'runtime',
    product: 'runtime',
    heights: Array.from(heights),
  });
  const craterMask = buildCraterHazardMask(grid);

  let bestHillIdx = -1;
  let bestHillScore = -Infinity;
  let bestRimIdx = -1;
  let bestRimScore = -Infinity;
  let bestFlatIdx = -1;
  let bestFlatScore = -Infinity;
  let steepestIdx = -1;
  let steepestSlope = -1;

  for (let y = 2; y < size - 2; y++) {
    for (let x = 2; x < size - 2; x++) {
      const idx = y * size + x;
      const distCells = Math.hypot(x - startCell.x, y - startCell.y);
      if (distCells < 4) continue;

      const s = slopes[idx];
      const h = heights[idx];

      if (s > steepestSlope) {
        steepestSlope = s;
        steepestIdx = idx;
      }

      if (s <= maxSlopeDeg) {
        const hillScore = h - s * 0.4 + Math.min(8, distCells * 0.25);
        if (hillScore > bestHillScore) {
          bestHillScore = hillScore;
          bestHillIdx = idx;
        }

        const flatScore = -s * 4 - Math.abs(distCells - size * 0.22) * 0.4;
        if (flatScore > bestFlatScore) {
          bestFlatScore = flatScore;
          bestFlatIdx = idx;
        }

        if (craterMask[idx] === 2) {
          const rimScore = 20 - distCells * 0.35 + Math.abs(h) * 0.05;
          if (rimScore > bestRimScore) {
            bestRimScore = rimScore;
            bestRimIdx = idx;
          }
        }
      }
    }
  }

  const features: TopographicFeature[] = [];

  const pushFeature = (
    id: string,
    kind: FeatureKind,
    georgianName: string,
    idx: number
  ) => {
    if (idx < 0) return;
    const cell = { x: idx % size, y: Math.floor(idx / size) };
    const { latDeg, lonDeg } = cellToLatLon(
      landingLatDeg,
      landingLonDeg,
      cell,
      size,
      cellMeters
    );
    features.push({
      id,
      kind,
      georgianName,
      cell,
      latDeg,
      lonDeg,
      elevationM: heights[idx],
      slopeDeg: slopes[idx],
      distanceFromStartM: Math.hypot(cell.x - startCell.x, cell.y - startCell.y) * cellMeters,
    });
  };

  pushFeature('start', 'start', 'საწყისი წერტილი', startCell.y * size + startCell.x);
  pushFeature('hill', 'hill', 'უახლოესი ბორცვი', bestHillIdx);
  pushFeature('crater_rim', 'crater_rim', 'კრატერის კიდე', bestRimIdx);
  pushFeature('flat', 'flat', 'უსაფრთხო ვაკე', bestFlatIdx);
  pushFeature('cliff', 'cliff', 'ციცაბო კლდე', steepestIdx);

  return features;
}

/**
 * Resolves a tool-provided goal specification (lat/lon, cellX/cellY, named feature, or distanceKm)
 * against the real loaded terrain grid. Never invents unreachable or fake positions.
 */
export function resolveGoalSpec(
  grid: GridInput,
  landingLatDeg: number,
  landingLonDeg: number,
  startCell: Point,
  maxSlopeDeg: number,
  params: {
    lat?: number;
    lon?: number;
    cellX?: number;
    cellY?: number;
    feature?: string;
    distanceKm?: number;
  }
): GoalResolution {
  const { size, cellMeters } = grid;

  // 1. Explicit grid cell
  if (
    typeof params.cellX === 'number' &&
    typeof params.cellY === 'number' &&
    Number.isFinite(params.cellX) &&
    Number.isFinite(params.cellY)
  ) {
    const cx = Math.round(params.cellX);
    const cy = Math.round(params.cellY);
    if (cx < 0 || cx >= size || cy < 0 || cy >= size) {
      return {
        ok: false,
        error: `უჯრის კოორდინატები (${cx}, ${cy}) რუკის ფარგლებს გარეთაა [0..${size - 1}].`,
      };
    }
    const { latDeg, lonDeg } = cellToLatLon(
      landingLatDeg,
      landingLonDeg,
      { x: cx, y: cy },
      size,
      cellMeters
    );
    return {
      ok: true,
      cell: { x: cx, y: cy },
      latDeg,
      lonDeg,
      matchedFeature: `უჯრა (${cx}, ${cy})`,
      distanceFromStartM: Math.hypot(cx - startCell.x, cy - startCell.y) * cellMeters,
    };
  }

  // 2. Explicit lat/lon
  if (
    typeof params.lat === 'number' &&
    typeof params.lon === 'number' &&
    Number.isFinite(params.lat) &&
    Number.isFinite(params.lon)
  ) {
    const projected = latLonToPatchCell(
      landingLatDeg,
      landingLonDeg,
      params.lat,
      params.lon,
      size,
      cellMeters
    );
    if (!projected) {
      return {
        ok: false,
        error: `მითითებული კოორდინატები (${params.lat.toFixed(3)}°, ${params.lon.toFixed(3)}°) მიმდინარე ლოკალური რუკის (${((size * cellMeters) / 1000).toFixed(2)} კმ) ფარგლებს გარეთაა.`,
      };
    }
    return {
      ok: true,
      cell: projected,
      latDeg: params.lat,
      lonDeg: params.lon,
      matchedFeature: `${params.lat.toFixed(3)}°, ${params.lon.toFixed(3)}°`,
      distanceFromStartM:
        Math.hypot(projected.x - startCell.x, projected.y - startCell.y) * cellMeters,
    };
  }

  // 3. Distance-based target (e.g. "5 კმ-ზე" or safest path out to target radius)
  if (typeof params.distanceKm === 'number' && Number.isFinite(params.distanceKm) && params.distanceKm > 0) {
    const requestedM = params.distanceKm * 1000;
    const maxRadiusM = ((size - 4) * 0.5) * cellMeters;
    const effectiveM = Math.min(requestedM, maxRadiusM);
    const targetSteps = Math.max(4, Math.floor(effectiveM / cellMeters));
    const clamped = requestedM > maxRadiusM + cellMeters * 2;

    let bestCell: Point | null = null;
    let bestScore = Infinity;

    const candidates = 16;
    for (let i = 0; i < candidates; i++) {
      const ang = (i / candidates) * Math.PI * 2;
      const gx = Math.max(
        2,
        Math.min(size - 3, Math.round(startCell.x + Math.cos(ang) * targetSteps))
      );
      const gy = Math.max(
        2,
        Math.min(size - 3, Math.round(startCell.y + Math.sin(ang) * targetSteps))
      );
      const res = findSafeRouteAStar(grid, {
        start: startCell,
        goal: { x: gx, y: gy },
        maxSlopeDeg,
        avoidCraters: true,
        mode: 'safest',
      });
      if (res.found && (res.riskScore ?? 100) < bestScore) {
        bestScore = res.riskScore ?? 100;
        bestCell = { x: gx, y: gy };
      }
    }

    if (!bestCell) {
      return {
        ok: false,
        error: `${params.distanceKm.toFixed(1)} კმ დისტანციაზე (${Math.round(effectiveM)} მ ლოკალურ რუკაზე) უსაფრთხო მისადგომი წერტილი ვერ მოიძებნა ${maxSlopeDeg}° ზღვარში.`,
      };
    }

    const { latDeg, lonDeg } = cellToLatLon(
      landingLatDeg,
      landingLonDeg,
      bestCell,
      size,
      cellMeters
    );
    return {
      ok: true,
      cell: bestCell,
      latDeg,
      lonDeg,
      matchedFeature: `უსაფრთხო წერტილი (${Math.round(effectiveM)} მ)`,
      distanceFromStartM:
        Math.hypot(bestCell.x - startCell.x, bestCell.y - startCell.y) * cellMeters,
      clampedNote: clamped
        ? `მოთხოვნილი ${params.distanceKm.toFixed(1)} კმ აღემატება აქტიური რუკის (${((size * cellMeters) / 1000).toFixed(2)} კმ) რადიუსს — შერჩეულია მაქსიმალურად დაშორებული უსაფრთხო წერტილი (${Math.round(effectiveM)} მ).`
        : undefined,
    };
  }

  // 4. Named topographic feature
  if (typeof params.feature === 'string' && params.feature.trim().length > 0) {
    const q = params.feature.trim().toLowerCase();
    const features = analyzeTerrainFeatures(
      grid,
      landingLatDeg,
      landingLonDeg,
      startCell,
      maxSlopeDeg
    );

    if (
      q.includes('start') ||
      q.includes('საწყის') ||
      q.includes('უკან') ||
      q.includes('home') ||
      q.includes('base')
    ) {
      const f = features.find((x) => x.kind === 'start')!;
      return {
        ok: true,
        cell: f.cell,
        latDeg: f.latDeg,
        lonDeg: f.lonDeg,
        matchedFeature: f.georgianName,
        distanceFromStartM: 0,
      };
    }

    if (
      q.includes('cliff') ||
      q.includes('კლდე') ||
      q.includes('ციცაბო') ||
      q.includes('steep')
    ) {
      const f = features.find((x) => x.kind === 'cliff');
      if (f) {
        return {
          ok: true,
          cell: f.cell,
          latDeg: f.latDeg,
          lonDeg: f.lonDeg,
          matchedFeature: f.georgianName,
          distanceFromStartM: f.distanceFromStartM,
        };
      }
    }

    if (
      q.includes('crater') ||
      q.includes('კრატერ') ||
      q.includes('rim') ||
      q.includes('კიდე')
    ) {
      const f = features.find((x) => x.kind === 'crater_rim');
      if (f) {
        return {
          ok: true,
          cell: f.cell,
          latDeg: f.latDeg,
          lonDeg: f.lonDeg,
          matchedFeature: f.georgianName,
          distanceFromStartM: f.distanceFromStartM,
        };
      }
    }

    if (
      q.includes('flat') ||
      q.includes('ვაკე') ||
      q.includes('სწორ') ||
      q.includes('safe') ||
      q.includes('უსაფრთხო')
    ) {
      const f = features.find((x) => x.kind === 'flat');
      if (f) {
        return {
          ok: true,
          cell: f.cell,
          latDeg: f.latDeg,
          lonDeg: f.lonDeg,
          matchedFeature: f.georgianName,
          distanceFromStartM: f.distanceFromStartM,
        };
      }
    }

    if (
      q.includes('hill') ||
      q.includes('ბორცვ') ||
      q.includes('ridge') ||
      q.includes('ქედ') ||
      q.includes('peak') ||
      q.includes('მთა')
    ) {
      const f = features.find((x) => x.kind === 'hill');
      if (f) {
        return {
          ok: true,
          cell: f.cell,
          latDeg: f.latDeg,
          lonDeg: f.lonDeg,
          matchedFeature: f.georgianName,
          distanceFromStartM: f.distanceFromStartM,
        };
      }
    }

    // Cardinal direction fallback
    const dirMap: Array<[string[], number, number, string]> = [
      [['north', 'ჩრდილ'], 0, -1, 'ჩრდილოეთი წერტილი'],
      [['south', 'სამხრეთ'], 0, 1, 'სამხრეთი წერტილი'],
      [['east', 'აღმოსავლ'], 1, 0, 'აღმოსავლეთი წერტილი'],
      [['west', 'დასავლ'], -1, 0, 'დასავლეთი წერტილი'],
    ];
    for (const [keys, dx, dy, label] of dirMap) {
      if (keys.some((k) => q.includes(k))) {
        const step = Math.max(6, Math.round(size * 0.25));
        const cell = {
          x: Math.max(2, Math.min(size - 3, startCell.x + dx * step)),
          y: Math.max(2, Math.min(size - 3, startCell.y + dy * step)),
        };
        const { latDeg, lonDeg } = cellToLatLon(
          landingLatDeg,
          landingLonDeg,
          cell,
          size,
          cellMeters
        );
        return {
          ok: true,
          cell,
          latDeg,
          lonDeg,
          matchedFeature: label,
          distanceFromStartM:
            Math.hypot(cell.x - startCell.x, cell.y - startCell.y) * cellMeters,
        };
      }
    }

    return {
      ok: false,
      error: `რელიეფზე ობიექტი "${params.feature}" ვერ ამოიცნო. ხელმისაწვდომია: უახლოესი ბორცვი, კრატერის კიდე, უსაფრთხო ვაკე, საწყისი წერტილი ან კოორდინატები.`,
    };
  }

  return {
    ok: false,
    error: 'მიზნის დასაყენებლად საჭიროა კოორდინატები (lat/lon), უჯრა (cellX/cellY), ობიექტის სახელი ან მანძილი.',
  };
}
