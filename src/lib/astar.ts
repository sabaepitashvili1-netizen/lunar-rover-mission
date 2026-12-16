export interface Point {
  x: number;
  y: number;
}

export interface GridInput {
  size: number;
  cellMeters: number;
  heights: ArrayLike<number>;
}

export type PlanningMode = 'safest' | 'balanced' | 'fastest';

export interface AStarOptions {
  start: Point;
  goal: Point;
  maxSlopeDeg: number;
  avoidCraters?: boolean;
  rockMarginM?: number;
  mode?: PlanningMode;
  blockedCells?: ReadonlyArray<Point>;
}

export interface AStarResult {
  found: boolean;
  path: Point[];
  explored: Point[];
  exploredCount: number;
  distanceMeters: number;
  distanceKm: number;
  steepestSlopeDeg: number;
  totalCost: number;
  stepSlopesDeg: number[];
  uphillMeters?: number;
  riskScore?: number;
  craterRimsAvoided?: number;
  reason?: string;
}

export interface StraightLineBaseline {
  cells: Point[];
  segmentCount: number;
  unsafeSegments: number;
  distanceMeters: number;
  distanceKm: number;
  steepestSlopeDeg: number;
}

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];

class MinHeap {
  private indices: number[] = [];
  private priorities: number[] = [];

  get length(): number {
    return this.indices.length;
  }

  push(idx: number, priority: number): void {
    this.indices.push(idx);
    this.priorities.push(priority);
    this.bubbleUp(this.indices.length - 1);
  }

  pop(): { idx: number; priority: number } | undefined {
    if (this.indices.length === 0) return undefined;
    const topIdx = this.indices[0];
    const topPri = this.priorities[0];
    const lastIdx = this.indices.pop()!;
    const lastPri = this.priorities.pop()!;
    if (this.indices.length > 0) {
      this.indices[0] = lastIdx;
      this.priorities[0] = lastPri;
      this.sinkDown(0);
    }
    return { idx: topIdx, priority: topPri };
  }

  private bubbleUp(n: number): void {
    const idx = this.indices[n];
    const pri = this.priorities[n];
    while (n > 0) {
      const parentN = (n - 1) >> 1;
      const parentPri = this.priorities[parentN];
      if (pri >= parentPri) break;
      this.indices[n] = this.indices[parentN];
      this.priorities[n] = parentPri;
      n = parentN;
    }
    this.indices[n] = idx;
    this.priorities[n] = pri;
  }

  private sinkDown(n: number): void {
    const len = this.indices.length;
    const idx = this.indices[n];
    const pri = this.priorities[n];
    while (true) {
      const leftN = (n << 1) + 1;
      const rightN = leftN + 1;
      let swapN = -1;
      let swapPri = pri;

      if (leftN < len && this.priorities[leftN] < swapPri) {
        swapN = leftN;
        swapPri = this.priorities[leftN];
      }
      if (rightN < len && this.priorities[rightN] < swapPri) {
        swapN = rightN;
      }
      if (swapN === -1) break;

      this.indices[n] = this.indices[swapN];
      this.priorities[n] = this.priorities[swapN];
      n = swapN;
    }
    this.indices[n] = idx;
    this.priorities[n] = pri;
  }
}

export function edgeSlopeDeg(
  hFrom: number,
  hTo: number,
  dx: number,
  dy: number,
  cellMeters: number
): number {
  const horiz = Math.hypot(dx, dy) * cellMeters;
  if (horiz <= 0) return 0;
  return (Math.atan(Math.abs(hTo - hFrom) / horiz) * 180) / Math.PI;
}

function isInBounds(p: Point, size: number): boolean {
  return (
    Number.isInteger(p.x) &&
    Number.isInteger(p.y) &&
    p.x >= 0 &&
    p.x < size &&
    p.y >= 0 &&
    p.y < size
  );
}

/**
 * Classifies crater bowls (1) and crater rims / caution rings (2) from real DEM heights
 * using local discrete Laplacian curvature and local neighbor relief.
 */
export function buildCraterHazardMask(grid: GridInput): Uint8Array {
  const { size, cellMeters, heights } = grid;
  const total = size * size;
  const mask = new Uint8Array(total); // 0 = normal, 1 = crater bowl, 2 = crater rim/margin
  if (size < 3 || cellMeters <= 0) return mask;

  const bowlThreshold = Math.max(0.03, 0.35 / Math.max(5, cellMeters));
  const basinDepthM = Math.max(0.8, cellMeters * 0.05);

  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const idx = y * size + x;
      const hC = heights[idx];
      const hL = heights[idx - 1];
      const hR = heights[idx + 1];
      const hU = heights[idx - size];
      const hD = heights[idx + size];
      const avgN = 0.25 * (hL + hR + hU + hD);
      const lapNorm = (avgN - hC) / cellMeters;

      let isBowl = lapNorm > bowlThreshold;
      if (!isBowl && x >= 2 && x < size - 2 && y >= 2 && y < size - 2) {
        const ring2 =
          (heights[y * size + (x - 2)] +
            heights[y * size + (x + 2)] +
            heights[(y - 2) * size + x] +
            heights[(y + 2) * size + x] +
            heights[(y - 2) * size + (x - 2)] +
            heights[(y - 2) * size + (x + 2)] +
            heights[(y + 2) * size + (x - 2)] +
            heights[(y + 2) * size + (x + 2)]) /
          8;
        if (ring2 - hC > basinDepthM && avgN - hC >= -0.05) {
          isBowl = true;
        }
      }

      if (isBowl) {
        mask[idx] = 1; // concave bowl
      }
    }
  }

  // Mark 1-cell ring adjacent to crater bowls as crater rim / margin if not already bowl
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const idx = y * size + x;
      if (mask[idx] === 1) continue;
      let nearBowl = false;
      for (let dy = -1; dy <= 1 && !nearBowl; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (mask[(y + dy) * size + (x + dx)] === 1) {
            nearBowl = true;
            break;
          }
        }
      }
      if (nearBowl) {
        mask[idx] = 2; // crater rim / edge caution
      }
    }
  }

  return mask;
}

/**
 * Finds an optimal safe lunar rover route using A* across 8-connected cells.
 * Cost combines distance, quadratic slope penalty, uphill gravitational energy,
 * crater-rim avoidance caution zones, and rock margin proximity.
 * Edges with slope > maxSlopeDeg (or cells in blockedCells) are strictly forbidden.
 * Heuristic = Euclidean horizontal distance in meters (admissible & consistent).
 */
export function findSafeRouteAStar(
  grid: GridInput,
  options: AStarOptions
): AStarResult {
  const { size, cellMeters, heights } = grid;
  const {
    start,
    goal,
    maxSlopeDeg,
    avoidCraters = true,
    rockMarginM = 1.5,
    mode = 'balanced',
    blockedCells,
  } = options;

  if (!Number.isInteger(size) || size < 1 || heights.length !== size * size) {
    return {
      found: false,
      path: [],
      explored: [],
      exploredCount: 0,
      distanceMeters: 0,
      distanceKm: 0,
      steepestSlopeDeg: 0,
      totalCost: 0,
      stepSlopesDeg: [],
      uphillMeters: 0,
      riskScore: 100,
      craterRimsAvoided: 0,
      reason: 'რელიეფის ბადე არავალიდურია.',
    };
  }

  if (!isInBounds(start, size) || !isInBounds(goal, size)) {
    return {
      found: false,
      path: [],
      explored: [],
      exploredCount: 0,
      distanceMeters: 0,
      distanceKm: 0,
      steepestSlopeDeg: 0,
      totalCost: 0,
      stepSlopesDeg: [],
      uphillMeters: 0,
      riskScore: 100,
      craterRimsAvoided: 0,
      reason: 'საწყისი ან საბოლოო წერტილი რუკის საზღვრებს გარეთაა.',
    };
  }

  if (!Number.isFinite(maxSlopeDeg) || maxSlopeDeg < 0 || maxSlopeDeg >= 90) {
    return {
      found: false,
      path: [],
      explored: [],
      exploredCount: 0,
      distanceMeters: 0,
      distanceKm: 0,
      steepestSlopeDeg: 0,
      totalCost: 0,
      stepSlopesDeg: [],
      uphillMeters: 0,
      riskScore: 100,
      craterRimsAvoided: 0,
      reason: 'დასაშვები დახრილობის ზღვარი უნდა იყოს 0°-დან 89°-მდე.',
    };
  }

  const startIdx = start.y * size + start.x;
  const goalIdx = goal.y * size + goal.x;

  if (startIdx === goalIdx) {
    return {
      found: true,
      path: [{ x: start.x, y: start.y }],
      explored: [{ x: start.x, y: start.y }],
      exploredCount: 1,
      distanceMeters: 0,
      distanceKm: 0,
      steepestSlopeDeg: 0,
      totalCost: 0,
      stepSlopesDeg: [],
      uphillMeters: 0,
      riskScore: 0,
      craterRimsAvoided: 0,
    };
  }

  const totalCells = size * size;
  const blockedMask = new Uint8Array(totalCells);
  if (blockedCells && blockedCells.length > 0) {
    for (let i = 0; i < blockedCells.length; i++) {
      const bc = blockedCells[i];
      if (isInBounds(bc, size)) {
        const bIdx = bc.y * size + bc.x;
        if (bIdx !== startIdx) {
          blockedMask[bIdx] = 1;
        }
      }
    }
  }

  if (blockedMask[goalIdx]) {
    return {
      found: false,
      path: [],
      explored: [],
      exploredCount: 0,
      distanceMeters: 0,
      distanceKm: 0,
      steepestSlopeDeg: 0,
      totalCost: 0,
      stepSlopesDeg: [],
      uphillMeters: 0,
      riskScore: 100,
      craterRimsAvoided: 0,
      reason: 'მიზნის წერტილი ბლოკირებულ ან აკრძალულ უბანზე მდებარეობს.',
    };
  }

  // Verify goal has at least one traversable incoming neighbor slope
  let goalHasSafeNeighbor = false;
  const goalH = heights[goalIdx];
  const slopeEpsilon = 1e-9;
  for (let d = 0; d < DIRS.length; d++) {
    const nx = goal.x + DIRS[d][0];
    const ny = goal.y + DIRS[d][1];
    if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
    const nIdx = ny * size + nx;
    if (blockedMask[nIdx]) continue;
    const s = edgeSlopeDeg(heights[nIdx], goalH, DIRS[d][0], DIRS[d][1], cellMeters);
    if (s <= maxSlopeDeg + slopeEpsilon) {
      goalHasSafeNeighbor = true;
      break;
    }
  }
  if (!goalHasSafeNeighbor) {
    return {
      found: false,
      path: [],
      explored: [{ x: start.x, y: start.y }],
      exploredCount: 1,
      distanceMeters: 0,
      distanceKm: 0,
      steepestSlopeDeg: 0,
      totalCost: 0,
      stepSlopesDeg: [],
      uphillMeters: 0,
      riskScore: 100,
      craterRimsAvoided: 0,
      reason: `მიზანი (${goal.x}, ${goal.y}) ციცაბო კლდეზე ან კრატერის ჩაკეტილ ფერდობზეა (> ${maxSlopeDeg.toFixed(0)}°).`,
    };
  }

  const craterMask = avoidCraters ? buildCraterHazardMask(grid) : new Uint8Array(totalCells);

  const slopeWeight = mode === 'safest' ? 7.0 : mode === 'fastest' ? 1.8 : 4.0;
  const uphillWeight = mode === 'safest' ? 2.4 : mode === 'fastest' ? 0.6 : 1.5;
  const craterWeight = mode === 'safest' ? 2.2 : mode === 'fastest' ? 0.6 : 1.4;
  const marginFactor = Math.max(0, Math.min(3, rockMarginM / 2));

  const gScore = new Float64Array(totalCells);
  gScore.fill(Infinity);
  const parent = new Int32Array(totalCells);
  parent.fill(-1);
  const closed = new Uint8Array(totalCells);

  const open = new MinHeap();
  gScore[startIdx] = 0;
  const startH = Math.hypot(goal.x - start.x, goal.y - start.y) * cellMeters;
  open.push(startIdx, startH);

  const explored: Point[] = [];

  while (open.length > 0) {
    const current = open.pop()!;
    const cIdx = current.idx;

    if (closed[cIdx]) continue;
    closed[cIdx] = 1;

    const cx = cIdx % size;
    const cy = Math.floor(cIdx / size);
    explored.push({ x: cx, y: cy });

    if (cIdx === goalIdx) {
      const revPath: Point[] = [];
      let cur = goalIdx;
      while (cur !== -1) {
        revPath.push({ x: cur % size, y: Math.floor(cur / size) });
        cur = parent[cur];
      }
      revPath.reverse();

      let distanceMeters = 0;
      let steepestSlopeDeg = 0;
      let uphillMeters = 0;
      let slopeSum = 0;
      let craterTouches = 0;
      const stepSlopesDeg: number[] = [];

      for (let i = 1; i < revPath.length; i++) {
        const prev = revPath[i - 1];
        const next = revPath[i];
        const dx = next.x - prev.x;
        const dy = next.y - prev.y;
        const dist = Math.hypot(dx, dy) * cellMeters;
        const hFrom = heights[prev.y * size + prev.x];
        const hTo = heights[next.y * size + next.x];
        const s = edgeSlopeDeg(hFrom, hTo, dx, dy, cellMeters);
        distanceMeters += dist;
        stepSlopesDeg.push(s);
        slopeSum += s;
        if (s > steepestSlopeDeg) steepestSlopeDeg = s;
        if (hTo > hFrom) uphillMeters += hTo - hFrom;
        if (craterMask[next.y * size + next.x] > 0) craterTouches++;
      }

      const baseline = computeStraightLineBaseline(grid, start, goal, maxSlopeDeg);
      let baselineCraterHits = 0;
      for (let i = 0; i < baseline.cells.length; i++) {
        const bc = baseline.cells[i];
        if (craterMask[bc.y * size + bc.x] > 0) baselineCraterHits++;
      }
      const craterRimsAvoided = Math.max(0, baselineCraterHits - craterTouches);

      const meanSlope = stepSlopesDeg.length > 0 ? slopeSum / stepSlopesDeg.length : 0;
      const slopeRatio = maxSlopeDeg > 0 ? steepestSlopeDeg / maxSlopeDeg : 0;
      const meanRatio = maxSlopeDeg > 0 ? meanSlope / maxSlopeDeg : 0;
      const riskScore = Math.round(
        Math.max(0, Math.min(100, slopeRatio * 55 + meanRatio * 35 + craterTouches * 3))
      );

      return {
        found: true,
        path: revPath,
        explored,
        exploredCount: explored.length,
        distanceMeters,
        distanceKm: distanceMeters / 1000,
        steepestSlopeDeg,
        totalCost: gScore[goalIdx],
        stepSlopesDeg,
        uphillMeters: Math.round(uphillMeters * 10) / 10,
        riskScore,
        craterRimsAvoided,
      };
    }

    const hFrom = heights[cIdx];
    const gCur = gScore[cIdx];

    for (let d = 0; d < DIRS.length; d++) {
      const dx = DIRS[d][0];
      const dy = DIRS[d][1];
      const nx = cx + dx;
      const ny = cy + dy;

      if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
      const nIdx = ny * size + nx;
      if (closed[nIdx] || blockedMask[nIdx]) continue;

      const horizDist = Math.hypot(dx, dy) * cellMeters;
      const hTo = heights[nIdx];
      const dh = Math.abs(hTo - hFrom);
      const slopeDeg = (Math.atan(dh / horizDist) * 180) / Math.PI;

      if (slopeDeg > maxSlopeDeg + slopeEpsilon) {
        continue;
      }

      const ratio = maxSlopeDeg === 0 ? 0 : slopeDeg / maxSlopeDeg;
      const climbM = hTo > hFrom ? hTo - hFrom : 0;
      const cState = craterMask[nIdx];
      const craterMult =
        cState === 1
          ? (3.2 + marginFactor * 0.8) * craterWeight
          : cState === 2
            ? (1.4 + marginFactor * 0.45) * craterWeight
            : 0;

      const stepCost =
        horizDist * (1 + slopeWeight * ratio * ratio + craterMult) +
        climbM * uphillWeight;

      const tentativeG = gCur + stepCost;

      if (tentativeG < gScore[nIdx]) {
        gScore[nIdx] = tentativeG;
        parent[nIdx] = cIdx;
        const h = Math.hypot(goal.x - nx, goal.y - ny) * cellMeters;
        open.push(nIdx, tentativeG + h);
      }
    }
  }

  return {
    found: false,
    path: [],
    explored,
    exploredCount: explored.length,
    distanceMeters: 0,
    distanceKm: 0,
    steepestSlopeDeg: 0,
    totalCost: 0,
    stepSlopesDeg: [],
    uphillMeters: 0,
    riskScore: 100,
    craterRimsAvoided: 0,
    reason: `დახრილობის ${maxSlopeDeg.toFixed(0)}° ზღვარში უსაფრთხო მარშრუტი ვერ მოიძებნა.`,
  };
}

/**
 * Computes an 8-connected Bresenham straight-line baseline between start and goal
 * and counts how many segments exceed maxSlopeDeg.
 */
export function computeStraightLineBaseline(
  grid: GridInput,
  start: Point,
  goal: Point,
  maxSlopeDeg: number
): StraightLineBaseline {
  const { size, cellMeters, heights } = grid;
  const cells: Point[] = [];

  let x0 = start.x;
  let y0 = start.y;
  const x1 = goal.x;
  const y1 = goal.y;

  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  while (true) {
    cells.push({ x: x0, y: y0 });
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
  }

  let unsafeSegments = 0;
  let distanceMeters = 0;
  let steepestSlopeDeg = 0;

  for (let i = 1; i < cells.length; i++) {
    const a = cells[i - 1];
    const b = cells[i];
    const stepDx = b.x - a.x;
    const stepDy = b.y - a.y;
    const dist = Math.hypot(stepDx, stepDy) * cellMeters;
    const s = edgeSlopeDeg(
      heights[a.y * size + a.x],
      heights[b.y * size + b.x],
      stepDx,
      stepDy,
      cellMeters
    );
    distanceMeters += dist;
    if (s > steepestSlopeDeg) steepestSlopeDeg = s;
    if (s > maxSlopeDeg + 1e-9) unsafeSegments++;
  }

  return {
    cells,
    segmentCount: Math.max(0, cells.length - 1),
    unsafeSegments,
    distanceMeters,
    distanceKm: distanceMeters / 1000,
    steepestSlopeDeg,
  };
}
