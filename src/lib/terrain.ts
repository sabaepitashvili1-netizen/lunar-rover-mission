export interface TerrainData {
  size: number;
  cellMeters: number;
  source: string;
  product: string;
  heights: number[];
}

export interface TerrainStats {
  minHeight: number;
  maxHeight: number;
  meanHeight: number;
  widthKm: number;
  areaKm2: number;
}

export interface GridPoint {
  x: number;
  y: number;
}

export function validateTerrainJson(
  raw: unknown
): { ok: true; data: TerrainData } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      error: 'terrain.json არ არის ვალიდური JSON ობიექტი.',
    };
  }

  const obj = raw as Record<string, unknown>;
  const size = obj.size;
  const cellMeters = obj.cellMeters;
  const source = obj.source;
  const product = obj.product;
  const heights = obj.heights;

  if (typeof size !== 'number' || !Number.isInteger(size) || size < 2 || size > 4096) {
    return {
      ok: false,
      error: 'ველი "size" უნდა იყოს მთელი დადებითი რიცხვი (მაგ. 256).',
    };
  }

  if (typeof cellMeters !== 'number' || !Number.isFinite(cellMeters) || cellMeters <= 0) {
    return {
      ok: false,
      error: 'ველი "cellMeters" უნდა იყოს დადებითი რიცხვი (მაგ. 80).',
    };
  }

  if (typeof source !== 'string' || source.trim().length === 0) {
    return {
      ok: false,
      error: 'ველი "source" აუცილებელია და უნდა იყოს ტექსტი.',
    };
  }

  if (typeof product !== 'string' || product.trim().length === 0) {
    return {
      ok: false,
      error: 'ველი "product" აუცილებელია და უნდა იყოს ტექსტი.',
    };
  }

  const expectedLen = size * size;
  if (!Array.isArray(heights) || heights.length !== expectedLen) {
    return {
      ok: false,
      error: `ველი "heights" უნდა შეიცავდეს ზუსტად ${expectedLen} (${size}×${size}) რიცხვს.`,
    };
  }

  for (let i = 0; i < heights.length; i++) {
    const val = heights[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return {
        ok: false,
        error: `მასივში "heights" ინდექსზე ${i} ნაპოვნია არავალიდური მნიშვნელობა.`,
      };
    }
  }

  return {
    ok: true,
    data: {
      size,
      cellMeters,
      source: source.trim(),
      product: product.trim(),
      heights,
    },
  };
}

export function computeTerrainStats(terrain: TerrainData): TerrainStats {
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  let sum = 0;

  for (let i = 0; i < terrain.heights.length; i++) {
    const h = terrain.heights[i];
    if (h < minHeight) minHeight = h;
    if (h > maxHeight) maxHeight = h;
    sum += h;
  }

  const widthKm = (terrain.size * terrain.cellMeters) / 1000;
  return {
    minHeight,
    maxHeight,
    meanHeight: sum / terrain.heights.length,
    widthKm,
    areaKm2: widthKm * widthKm,
  };
}

export function getHeightAt(terrain: TerrainData, x: number, y: number): number {
  const cx = Math.max(0, Math.min(terrain.size - 1, x));
  const cy = Math.max(0, Math.min(terrain.size - 1, y));
  return terrain.heights[cy * terrain.size + cx];
}

export function computeMoveSlopeDeg(
  hFrom: number,
  hTo: number,
  dx: number,
  dy: number,
  cellMeters: number
): number {
  const horizDist = Math.hypot(dx, dy) * cellMeters;
  if (horizDist <= 0) return 0;
  const dh = Math.abs(hTo - hFrom);
  return (Math.atan(dh / horizDist) * 180) / Math.PI;
}

/**
 * Computes steepest 8-neighbor move slope (degrees) for each cell.
 * Used for hazard overlay and HUD inspection so visual hazards align directly
 * with discrete 8-direction rover movement constraints.
 */
export function computeCellMaxSlopes(terrain: TerrainData): Float32Array {
  const { size, cellMeters, heights } = terrain;
  const slopes = new Float32Array(size * size);
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const h0 = heights[idx];
      let maxS = 0;
      for (let d = 0; d < dirs.length; d++) {
        const nx = x + dirs[d][0];
        const ny = y + dirs[d][1];
        if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
        const s = computeMoveSlopeDeg(h0, heights[ny * size + nx], dirs[d][0], dirs[d][1], cellMeters);
        if (s > maxS) maxS = s;
      }
      slopes[idx] = maxS;
    }
  }
  return slopes;
}

/**
 * Computes Horn (1981) hillshade intensity [0..255] per cell using low solar
 * elevation characteristic of the lunar south pole.
 */
export function computeHillshade(
  terrain: TerrainData,
  azimuthDeg = 315,
  altitudeDeg = 22
): Uint8ClampedArray {
  const { size, cellMeters, heights } = terrain;
  const shade = new Uint8ClampedArray(size * size);

  const zenithRad = ((90 - altitudeDeg) * Math.PI) / 180;
  const azimuthRad = (((360 - azimuthDeg + 90) % 360) * Math.PI) / 180;
  const cosZ = Math.cos(zenithRad);
  const sinZ = Math.sin(zenithRad);

  const getH = (x: number, y: number): number => {
    const cx = x < 0 ? 0 : x >= size ? size - 1 : x;
    const cy = y < 0 ? 0 : y >= size ? size - 1 : y;
    return heights[cy * size + cx];
  };

  // Compute elevation normalization for subtle relief tinting
  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    if (heights[i] < minH) minH = heights[i];
    if (heights[i] > maxH) maxH = heights[i];
  }
  const hRange = maxH - minH || 1;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = getH(x - 1, y - 1);
      const b = getH(x, y - 1);
      const c = getH(x + 1, y - 1);
      const d = getH(x - 1, y);
      const f = getH(x + 1, y);
      const g = getH(x - 1, y + 1);
      const h = getH(x, y + 1);
      const i = getH(x + 1, y + 1);

      const dzdx = (c + 2 * f + i - (a + 2 * d + g)) / (8 * cellMeters);
      const dzdy = (g + 2 * h + i - (a + 2 * b + c)) / (8 * cellMeters);

      const slopeRad = Math.atan(Math.hypot(dzdx, dzdy));
      let aspectRad = 0;
      if (dzdx !== 0) {
        aspectRad = Math.atan2(dzdy, -dzdx);
        if (aspectRad < 0) aspectRad += 2 * Math.PI;
      } else {
        if (dzdy > 0) aspectRad = Math.PI / 2;
        else if (dzdy < 0) aspectRad = (3 * Math.PI) / 2;
      }

      const raw =
        cosZ * Math.cos(slopeRad) +
        sinZ * Math.sin(slopeRad) * Math.cos(azimuthRad - aspectRad);

      // Blend hillshade with gentle hypsometric elevation luminance so deep craters stay legible
      const normElev = (heights[y * size + x] - minH) / hRange;
      const clampedShade = Math.max(0.06, Math.min(1, raw * 0.85 + 0.15));
      const lum = Math.round((clampedShade * 0.84 + normElev * 0.16) * 235);
      shade[y * size + x] = Math.max(10, Math.min(242, lum));
    }
  }

  return shade;
}
