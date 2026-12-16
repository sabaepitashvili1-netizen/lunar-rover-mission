import {
  computeStraightLineBaseline,
  findSafeRouteAStar,
  type Point,
} from './astar.ts';
import { computeCellMaxSlopes, type TerrainData } from './terrain.ts';

export interface DemoMissionSelection {
  start: Point;
  goal: Point;
}

/**
 * Picks a valid (start, goal) pair on real terrain data, verified by A*.
 * Prefers pairs where a straight line crosses steep hazards while a safe
 * detour exists within maxSlopeDeg.
 */
export function findVerifiedDemoMission(
  terrain: TerrainData,
  maxSlopeDeg: number
): DemoMissionSelection | null {
  const { size, cellMeters, heights } = terrain;
  if (size < 6) return null;

  const cellSlopes = computeCellMaxSlopes(terrain);
  const margin = Math.max(2, Math.floor(size * 0.08));
  const step = Math.max(2, Math.floor((size - 2 * margin) / 7));

  const candidates: Point[] = [];
  for (let y = margin; y < size - margin; y += step) {
    for (let x = margin; x < size - margin; x += step) {
      if (cellSlopes[y * size + x] <= maxSlopeDeg * 0.75) {
        candidates.push({ x, y });
      }
    }
  }

  // Fallback: relax local slope filter if terrain is uniformly steep
  if (candidates.length < 2) {
    for (let y = margin; y < size - margin; y += step) {
      for (let x = margin; x < size - margin; x += step) {
        if (cellSlopes[y * size + x] <= maxSlopeDeg) {
          candidates.push({ x, y });
        }
      }
    }
  }

  if (candidates.length < 2) return null;

  const minDistCells = Math.max(3, Math.floor(size * 0.25));
  const maxDistCells = Math.max(minDistCells + 2, Math.floor(size * 0.65));
  const grid = { size, cellMeters, heights };

  let fallbackPair: DemoMissionSelection | null = null;
  let checked = 0;
  const maxChecks = 48;

  for (let i = 0; i < candidates.length && checked < maxChecks; i++) {
    const a = candidates[i];
    for (let j = candidates.length - 1; j > i && checked < maxChecks; j--) {
      const b = candidates[j];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      if (dist < minDistCells || dist > maxDistCells) continue;

      checked++;
      const baseline = computeStraightLineBaseline(grid, a, b, maxSlopeDeg);
      const route = findSafeRouteAStar(grid, {
        start: a,
        goal: b,
        maxSlopeDeg,
      });

      if (!route.found) continue;

      if (baseline.unsafeSegments > 0) {
        return { start: a, goal: b };
      }

      if (!fallbackPair) {
        fallbackPair = { start: a, goal: b };
      }
    }
  }

  // Final sweep without distance cap if needed
  if (!fallbackPair) {
    for (let i = 0; i < Math.min(candidates.length, 10); i++) {
      for (let j = candidates.length - 1; j > i; j--) {
        const a = candidates[i];
        const b = candidates[j];
        if (Math.hypot(b.x - a.x, b.y - a.y) < 3) continue;
        const route = findSafeRouteAStar(grid, {
          start: a,
          goal: b,
          maxSlopeDeg,
        });
        if (route.found) {
          return { start: a, goal: b };
        }
      }
    }
  }

  return fallbackPair;
}
