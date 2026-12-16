export interface MoonMetadata {
  product: string;
  source: string;
  radiusKm: number;
  minMeters: number;
  maxMeters: number;
  heightPng: {
    file: string;
    width: number;
    height: number;
    note?: string;
  };
}

export interface SiteMetadata {
  site: string;
  product: string;
  source: string;
  cellMeters: number;
  size: number;
  minMeters: number;
  maxMeters: number;
  interpolatedNote: string;
}

export type MoonMetaValidationResult =
  | { ok: true; data: MoonMetadata }
  | { ok: false; error: string };

export type SiteMetaValidationResult =
  | { ok: true; data: SiteMetadata }
  | { ok: false; error: string };

export function validateSiteMetadata(raw: unknown): SiteMetaValidationResult {
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      error: 'ფაილი public/data/site_meta.json არასწორი სტრუქტურისაა.',
    };
  }
  const obj = raw as Record<string, unknown>;
  const site = typeof obj.site === 'string' ? obj.site.trim() : '';
  const product = typeof obj.product === 'string' ? obj.product.trim() : '';
  const source = typeof obj.source === 'string' ? obj.source.trim() : '';
  const cellMeters = obj.cellMeters;
  const size = obj.size;
  const minMeters = obj.minMeters;
  const maxMeters = obj.maxMeters;
  const interpolatedNote =
    typeof obj.interpolatedNote === 'string' ? obj.interpolatedNote.trim() : '';

  if (!site || !product || !source) {
    return {
      ok: false,
      error: 'site_meta.json-ში აკლია სავალდებულო ველები (site, product, source).',
    };
  }
  if (typeof cellMeters !== 'number' || !Number.isFinite(cellMeters) || cellMeters <= 0) {
    return {
      ok: false,
      error: 'site_meta.json-ში cellMeters მნიშვნელობა არასწორია.',
    };
  }
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 16) {
    return {
      ok: false,
      error: 'site_meta.json-ში ბადის ზომა (size) არასწორია.',
    };
  }
  if (
    typeof minMeters !== 'number' ||
    typeof maxMeters !== 'number' ||
    !Number.isFinite(minMeters) ||
    !Number.isFinite(maxMeters) ||
    maxMeters <= minMeters
  ) {
    return {
      ok: false,
      error: 'site_meta.json-ში სიმაღლის დიაპაზონი არასწორია.',
    };
  }

  return {
    ok: true,
    data: {
      site,
      product,
      source,
      cellMeters,
      size,
      minMeters,
      maxMeters,
      interpolatedNote:
        interpolatedNote || '5 მ რუკა; პიქსელების ~90% ინტერპოლირებულია',
    },
  };
}

export function validateMoonMetadata(raw: unknown): MoonMetaValidationResult {
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      error: 'ფაილი public/data/moon_meta.json არასწორი სტრუქტურისაა (საჭიროა JSON ობიექტი).',
    };
  }
  const obj = raw as Record<string, unknown>;
  const product = typeof obj.product === 'string' ? obj.product.trim() : '';
  const source = typeof obj.source === 'string' ? obj.source.trim() : '';
  const radiusKm = obj.radiusKm;
  const minMeters = obj.minMeters;
  const maxMeters = obj.maxMeters;
  const heightPng = obj.heightPng as Record<string, unknown> | undefined;

  if (!product || !source) {
    return {
      ok: false,
      error: 'moon_meta.json-ში აკლია სავალდებულო ველები (product ან source).',
    };
  }
  if (typeof radiusKm !== 'number' || !Number.isFinite(radiusKm) || radiusKm <= 0) {
    return {
      ok: false,
      error: 'moon_meta.json-ში მთვარის რადიუსი (radiusKm) არასწორია.',
    };
  }
  if (
    typeof minMeters !== 'number' ||
    typeof maxMeters !== 'number' ||
    !Number.isFinite(minMeters) ||
    !Number.isFinite(maxMeters) ||
    maxMeters <= minMeters
  ) {
    return {
      ok: false,
      error: 'moon_meta.json-ში სიმაღლის დიაპაზონი (minMeters/maxMeters) არასწორია.',
    };
  }
  if (
    !heightPng ||
    typeof heightPng !== 'object' ||
    typeof heightPng.width !== 'number' ||
    typeof heightPng.height !== 'number' ||
    heightPng.width <= 0 ||
    heightPng.height <= 0
  ) {
    return {
      ok: false,
      error: 'moon_meta.json-ში heightPng ზომები არასწორია.',
    };
  }

  return {
    ok: true,
    data: {
      product,
      source,
      radiusKm,
      minMeters,
      maxMeters,
      heightPng: {
        file: typeof heightPng.file === 'string' ? heightPng.file : 'moon_height.png',
        width: heightPng.width,
        height: heightPng.height,
        note: typeof heightPng.note === 'string' ? heightPng.note : undefined,
      },
    },
  };
}

/**
 * Decodes 16-bit elevation values from an RGB/RGBA PNG decoded with colorSpaceConversion: 'none'.
 * Formula: meters = (R * 256 + G) - 32768.
 * Alpha is always 255 in valid RGB PNG captures.
 */
export function decodeMoonHeightsFromRgba(
  rgba: Uint8Array | Uint8ClampedArray
): Float32Array {
  const pixelCount = Math.floor(rgba.length / 4);
  const meters = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const off = i * 4;
    meters[i] = rgba[off] * 256 + rgba[off + 1] - 32768;
  }
  return meters;
}

/**
 * Decodes 5 m/pixel Site01 elevation values from RGB/RGBA PNG decoded with
 * colorSpaceConversion: 'none', premultiplyAlpha: 'none'.
 * Formula: meters = ((R * 256 + G) - 32768) / 2.
 */
export function decodeSiteHeightsFromRgba(
  rgba: Uint8Array | Uint8ClampedArray
): Float32Array {
  const pixelCount = Math.floor(rgba.length / 4);
  const meters = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const off = i * 4;
    meters[i] = (rgba[off] * 256 + rgba[off + 1] - 32768) / 2;
  }
  return meters;
}

/**
 * Decodes 5 m/pixel Site01 slope degrees from grayscale PNG decoded with
 * colorSpaceConversion: 'none', premultiplyAlpha: 'none'.
 * Formula: degrees = value / 4.
 */
export function decodeSiteSlopeFromRgba(
  rgba: Uint8Array | Uint8ClampedArray
): Float32Array {
  const pixelCount = Math.floor(rgba.length / 4);
  const slopesDeg = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    slopesDeg[i] = rgba[i * 4] / 4;
  }
  return slopesDeg;
}

/**
 * Samples equirectangular lunar elevation (meters) at (latDeg, lonDeg) using bilinear interpolation.
 * Rows run North (+90°) to South (-90°), columns -180° to +180° longitude.
 */
export function sampleElevationMeters(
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
  const xFloor = Math.floor(fx);
  const yFloor = Math.floor(fy);
  const y0 = Math.max(0, Math.min(height - 1, yFloor));
  const y1 = Math.max(0, Math.min(height - 1, y0 + 1));
  const x0 = ((xFloor % width) + width) % width;
  const x1 = (x0 + 1) % width;
  const tx = fx - xFloor;
  const ty = fy - yFloor;

  const h00 = heightsMeters[y0 * width + x0];
  const h10 = heightsMeters[y0 * width + x1];
  const h01 = heightsMeters[y1 * width + x0];
  const h11 = heightsMeters[y1 * width + x1];

  return (h00 * (1 - tx) + h10 * tx) * (1 - ty) + (h01 * (1 - tx) + h11 * tx) * ty;
}

/**
 * Computes modest, physically grounded displacementScale & displacementBias
 * for a unit-radius sphere from real lunar elevation metadata.
 */
export function computePhysicalDisplacement(meta: MoonMetadata): {
  displacementScale: number;
  displacementBias: number;
  elevationSpanMeters: number;
} {
  const elevationSpanMeters = meta.maxMeters - meta.minMeters;
  const trueNormalizedSpan = elevationSpanMeters / (meta.radiusKm * 1000);
  const displacementScale = Math.min(0.03, trueNormalizedSpan * 2.2);
  const zeroFraction = (0 - meta.minMeters) / elevationSpanMeters;
  const displacementBias = -displacementScale * zeroFraction;
  return {
    displacementScale,
    displacementBias,
    elevationSpanMeters,
  };
}

/**
 * Computes directional sun vector on the lunar sky from an elevation/grazing angle (2°..80°).
 * Lower angles cast dramatic long hard shadows across crater floors and polar ridges.
 */
export function computeSunPositionFromAngle(
  sunAngleDeg: number,
  distance = 6.5
): { x: number; y: number; z: number } {
  const clamped = Math.max(1, Math.min(85, sunAngleDeg));
  const rad = (clamped * Math.PI) / 180;
  const dirX = Math.cos(rad);
  const dirY = -0.24 + 0.34 * Math.sin(rad);
  const dirZ = Math.sin(rad);
  const len = Math.hypot(dirX, dirY, dirZ);
  return {
    x: (dirX / len) * distance,
    y: (dirY / len) * distance,
    z: (dirZ / len) * distance,
  };
}

/**
 * Generates an RGBA tangent-space normal map directly from true 16-bit meter heights.
 * Output rows are written bottom-to-top (v=0 South .. v=1 North) for Three.js DataTexture (flipY=false).
 */
export function generateNormalMapDataFromMeters(
  heightsMeters: Float32Array,
  srcWidth: number,
  srcHeight: number,
  radiusKm: number,
  targetWidth = Math.min(2048, srcWidth),
  targetHeight = Math.min(1024, srcHeight),
  reliefStrength = 3.2
): { data: Uint8Array; width: number; height: number } {
  const out = new Uint8Array(targetWidth * targetHeight * 4);
  const radiusMeters = radiusKm * 1000;

  const grid = new Float32Array(targetWidth * targetHeight);
  const scaleX = srcWidth / targetWidth;
  const scaleY = srcHeight / targetHeight;

  for (let ty = 0; ty < targetHeight; ty++) {
    const sy0 = Math.floor(ty * scaleY);
    const sy1 = Math.max(sy0 + 1, Math.min(srcHeight, Math.floor((ty + 1) * scaleY)));
    for (let tx = 0; tx < targetWidth; tx++) {
      const sx0 = Math.floor(tx * scaleX);
      const sx1 = Math.max(sx0 + 1, Math.min(srcWidth, Math.floor((tx + 1) * scaleX)));
      let sum = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const rowOff = sy * srcWidth;
        for (let sx = sx0; sx < sx1; sx++) {
          sum += heightsMeters[rowOff + sx];
          cnt++;
        }
      }
      grid[ty * targetWidth + tx] = sum / Math.max(1, cnt);
    }
  }

  const dyMeters = (Math.PI * radiusMeters) / targetHeight;

  for (let y = 0; y < targetHeight; y++) {
    const latRad = (0.5 - (y + 0.5) / targetHeight) * Math.PI;
    const cosLat = Math.max(0.18, Math.cos(latRad));
    const dxMeters = ((2 * Math.PI * radiusMeters) / targetWidth) * cosLat;

    const yUp = Math.max(0, y - 1);
    const yDown = Math.min(targetHeight - 1, y + 1);
    const destRow = targetHeight - 1 - y; // flipped Y for WebGL DataTexture(flipY=false)

    for (let x = 0; x < targetWidth; x++) {
      const xLeft = (x - 1 + targetWidth) % targetWidth;
      const xRight = (x + 1) % targetWidth;

      const hL = grid[y * targetWidth + xLeft];
      const hR = grid[y * targetWidth + xRight];
      const hU = grid[yUp * targetWidth + x];
      const hD = grid[yDown * targetWidth + x];

      const dMetersDx = (hR - hL) / (2 * dxMeters);
      const dMetersDySouth = (hD - hU) / (2 * dyMeters);

      const nx = -dMetersDx * reliefStrength;
      const ny = dMetersDySouth * reliefStrength;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (destRow * targetWidth + x) * 4;
      out[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  return { data: out, width: targetWidth, height: targetHeight };
}

/**
 * Generates an RGBA normalized displacement buffer (bottom-to-top for DataTexture flipY=false)
 * from 16-bit meter heights so Three.js MeshStandardMaterial.displacementMap reads smoothly.
 */
export function buildDisplacementTextureDataFromMeters(
  heightsMeters: Float32Array,
  width: number,
  height: number,
  meta: MoonMetadata
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const span = Math.max(1, meta.maxMeters - meta.minMeters);

  for (let y = 0; y < height; y++) {
    const srcOff = y * width;
    const destRow = height - 1 - y;
    const dstOff = destRow * width;
    for (let x = 0; x < width; x++) {
      const m = heightsMeters[srcOff + x];
      const norm = Math.max(0, Math.min(1, (m - meta.minMeters) / span));
      const byte = Math.round(norm * 255);
      const i4 = (dstOff + x) * 4;
      out[i4] = byte;
      out[i4 + 1] = byte;
      out[i4 + 2] = byte;
      out[i4 + 3] = 255;
    }
  }

  return out;
}

/**
 * Computes unit-sphere displaced radius at the South Pole directly from true meters.
 */
export function getSouthPoleRadiusFromMeters(
  heightsMeters: Float32Array,
  srcWidth: number,
  srcHeight: number,
  meta: MoonMetadata
): number {
  const y = Math.max(0, srcHeight - 1);
  let sum = 0;
  for (let x = 0; x < srcWidth; x++) {
    sum += heightsMeters[y * srcWidth + x];
  }
  const avgMeters = sum / Math.max(1, srcWidth);
  const span = Math.max(1, meta.maxMeters - meta.minMeters);
  const avgNorm = Math.max(0, Math.min(1, (avgMeters - meta.minMeters) / span));
  const { displacementScale, displacementBias } = computePhysicalDisplacement(meta);
  return 1.0 + avgNorm * displacementScale + displacementBias;
}

/**
 * Legacy 8-bit grayscale normal map generator (kept for backwards test compatibility).
 */
export function generateNormalMapDataFromHeightRgba(
  srcRgba: Uint8Array | Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  meta: MoonMetadata,
  targetWidth = Math.min(2048, srcWidth),
  targetHeight = Math.min(1024, srcHeight),
  reliefStrength = 3.2
): { data: Uint8Array; width: number; height: number } {
  const pixelCount = srcWidth * srcHeight;
  const meters = new Float32Array(pixelCount);
  const span = meta.maxMeters - meta.minMeters;
  for (let i = 0; i < pixelCount; i++) {
    meters[i] = meta.minMeters + (srcRgba[i * 4] / 255) * span;
  }
  return generateNormalMapDataFromMeters(
    meters,
    srcWidth,
    srcHeight,
    meta.radiusKm,
    targetWidth,
    targetHeight,
    reliefStrength
  );
}

/**
 * Legacy 8-bit south pole radius helper.
 */
export function getSouthPoleRadiusFromHeightRgba(
  srcRgba: Uint8Array | Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  meta: MoonMetadata
): number {
  const y = Math.max(0, srcHeight - 1);
  let sum = 0;
  for (let x = 0; x < srcWidth; x++) {
    sum += srcRgba[(y * srcWidth + x) * 4];
  }
  const avgNorm = (sum / Math.max(1, srcWidth)) / 255;
  const { displacementScale, displacementBias } = computePhysicalDisplacement(meta);
  return 1.0 + avgNorm * displacementScale + displacementBias;
}
