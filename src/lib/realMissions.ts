import { findSafeRouteAStar, type AStarResult, type Point } from './astar.ts';
import { findVerifiedDemoMission } from './demoMission.ts';
import { sampleElevationMeters, type MoonMetadata } from './moonSurface.ts';
import type { TerrainData } from './terrain.ts';

export type RealMissionId = 'south-pole-ridge' | 'crater-rim' | 'mare-crossing';

export interface RealMissionSpec {
  id: RealMissionId;
  title: string;
  locationLabel: string;
  centerLatDeg: number;
  centerLonDeg: number;
  recommendedSlopeDeg: number;
  gridSize: number;
  cellMeters: number;
  briefing: string;
}

export interface RealMissionInstance {
  spec: RealMissionSpec;
  terrain: TerrainData;
  start: Point;
  goal: Point;
  parRoute: AStarResult;
  parDistanceKm: number;
  parCollisions: number;
}

export interface MissionStarEvaluation {
  stars: 1 | 2 | 3;
  parDistanceKm: number;
  parCollisions: number;
  distanceRatio: number;
  summary: string;
}

export const REAL_MISSION_SPECS: ReadonlyArray<RealMissionSpec> = [
  {
    id: 'south-pole-ridge',
    title: 'სამხრეთ პოლუსის ქედი',
    locationLabel: 'მალაპერტის მასივი · 86.0° ს.გ., 0.0°',
    centerLatDeg: -86.0,
    centerLonDeg: 0.0,
    recommendedSlopeDeg: 12,
    gridSize: 56,
    cellMeters: 3800,
    briefing:
      'გადაკვეთეთ სამხრეთ პოლუსის მალაპერტის მასივის მიმდებარე ქედი კრატერის ციცაბო კალთების გვერდის ავლით.',
  },
  {
    id: 'crater-rim',
    title: 'კრატერის კიდე',
    locationLabel: 'ტიხოს კრატერი · 43.3° ს.გ., 11.2° დ.გ.',
    centerLatDeg: -43.3,
    centerLonDeg: -11.2,
    recommendedSlopeDeg: 12,
    gridSize: 56,
    cellMeters: 3800,
    briefing:
      'შემოუარეთ ტიხოს კრატერის ციცაბო ტერასულ კიდეს და იპოვეთ უსაფრთხო გადასასვლელი დაშვების ზონამდე.',
  },
  {
    id: 'mare-crossing',
    title: 'ზღვის გადაკვეთა',
    locationLabel: 'მოწმენდილობის ზღვა · მონს ჰედლი · 26.5° ჩ.გ., 4.0° ა.გ.',
    centerLatDeg: 26.5,
    centerLonDeg: 4.0,
    recommendedSlopeDeg: 10,
    gridSize: 56,
    cellMeters: 3800,
    briefing:
      'გაიარეთ ბაზალტის ზღვის ვაკე მონს ჰედლისა და აპენინების ფერდობების ზღვარზე შეჯახებების გარეშე.',
  },
];

/**
 * Extracts an isotropic local tangent-plane grid (gnomonic projection) directly
 * from true 1-meter NASA LRO LOLA elevation meters (moon_heights.png) so distances
 * and slopes remain accurate even at high polar latitudes.
 */
export function extractTangentTerrainFromElevationMeters(
  heightsMeters: Float32Array,
  width: number,
  height: number,
  meta: MoonMetadata,
  spec: RealMissionSpec
): TerrainData {
  const size = spec.gridSize;
  const cellMeters = spec.cellMeters;
  const R = meta.radiusKm * 1000;
  const phi0 = (spec.centerLatDeg * Math.PI) / 180;
  const lam0 = (spec.centerLonDeg * Math.PI) / 180;
  const heights = new Array<number>(size * size);
  const half = (size - 1) / 2;

  for (let y = 0; y < size; y++) {
    const northM = (half - y) * cellMeters;
    for (let x = 0; x < size; x++) {
      const eastM = (x - half) * cellMeters;
      const rho = Math.hypot(eastM, northM);
      let lat = spec.centerLatDeg;
      let lon = spec.centerLonDeg;

      if (rho > 1e-3) {
        const c = Math.atan(rho / R);
        const sinC = Math.sin(c);
        const cosC = Math.cos(c);
        lat =
          (Math.asin(cosC * Math.sin(phi0) + (northM * sinC * Math.cos(phi0)) / rho) *
            180) /
          Math.PI;
        lon =
          ((lam0 +
            Math.atan2(
              eastM * sinC,
              rho * Math.cos(phi0) * cosC - northM * Math.sin(phi0) * sinC
            )) *
            180) /
          Math.PI;
      }

      heights[y * size + x] =
        Math.round(sampleElevationMeters(heightsMeters, width, height, lat, lon) * 10) /
        10;
    }
  }

  return {
    size,
    cellMeters,
    source: meta.source,
    product: `${meta.product} — ${spec.locationLabel}`,
    heights,
  };
}

/**
 * Builds a complete real-place mission with start, goal, par distance, and par
 * collision count computed strictly from the real terrain by the A* planner.
 */
export function buildRealMissionInstance(
  heightsMeters: Float32Array,
  width: number,
  height: number,
  meta: MoonMetadata,
  spec: RealMissionSpec,
  maxSlopeDeg = spec.recommendedSlopeDeg
): RealMissionInstance | null {
  const terrain = extractTangentTerrainFromElevationMeters(
    heightsMeters,
    width,
    height,
    meta,
    spec
  );
  const pair = findVerifiedDemoMission(terrain, maxSlopeDeg);
  if (!pair) return null;

  const parRoute = findSafeRouteAStar(
    { size: terrain.size, cellMeters: terrain.cellMeters, heights: terrain.heights },
    { start: pair.start, goal: pair.goal, maxSlopeDeg }
  );
  if (!parRoute.found) return null;

  return {
    spec,
    terrain,
    start: pair.start,
    goal: pair.goal,
    parRoute,
    parDistanceKm: parRoute.distanceKm,
    parCollisions: 0,
  };
}

/**
 * Computes par distance & par collisions directly from the A* planner for any
 * active (start, goal, terrain, maxSlopeDeg) mission configuration.
 */
export function computeMissionPar(
  terrain: TerrainData,
  start: Point,
  goal: Point,
  maxSlopeDeg: number
): { found: boolean; parDistanceKm: number; parCollisions: number; route: AStarResult } {
  const route = findSafeRouteAStar(
    { size: terrain.size, cellMeters: terrain.cellMeters, heights: terrain.heights },
    { start, goal, maxSlopeDeg }
  );
  return {
    found: route.found,
    parDistanceKm: route.found ? route.distanceKm : 0,
    parCollisions: 0,
    route,
  };
}

/**
 * Evaluates a completed manual drive (1..3 stars) strictly against the
 * planner-computed par distance and par collision count (0).
 */
export function evaluateMissionStars(
  manualDistanceKm: number,
  manualCollisions: number,
  parDistanceKm: number,
  parCollisions = 0
): MissionStarEvaluation {
  const safeParDist = Math.max(0.01, parDistanceKm);
  const distanceRatio = manualDistanceKm / safeParDist;

  if (manualCollisions <= parCollisions && distanceRatio <= 1.15) {
    return {
      stars: 3,
      parDistanceKm,
      parCollisions,
      distanceRatio,
      summary: 'შესანიშნავი გავლა — უშეცდომო ნავიგაცია აგენტის ნორმის ფარგლებში.',
    };
  }

  if (manualCollisions <= parCollisions + 2 && distanceRatio <= 1.4) {
    return {
      stars: 2,
      parDistanceKm,
      parCollisions,
      distanceRatio,
      summary: 'კარგი შედეგი — მცირე გადახვევა ან ერთეული შეჯახება აგენტის ნორმასთან შედარებით.',
    };
  }

  return {
    stars: 1,
    parDistanceKm,
    parCollisions,
    distanceRatio,
    summary: 'მისია დასრულებულია — სცადეთ უფრო მოკლე შემოვლა შეჯახებების გარეშე.',
  };
}
