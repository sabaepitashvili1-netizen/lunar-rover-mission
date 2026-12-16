import * as THREE from 'three';

export interface RegolithPbrMaps {
  albedoMap: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  trackMarkMap: THREE.CanvasTexture;
  dispose: () => void;
}

function hash2d(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoiseTileable(x: number, y: number, period: number, seed: number): number {
  const fx = ((x % period) + period) % period;
  const fy = ((y % period) + period) % period;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const v00 = hash2d(x0, y0, seed);
  const v10 = hash2d(x1, y0, seed);
  const v01 = hash2d(x0, y1, seed);
  const v11 = hash2d(x1, y1, seed);
  const nx0 = v00 * (1 - sx) + v10 * sx;
  const nx1 = v01 * (1 - sx) + v11 * sx;
  return nx0 * (1 - sy) + nx1 * sy;
}

/**
 * Generates seamless tiling multi-scale lunar regolith PBR maps (albedo, normal, roughness)
 * plus a crisp tire-tread track decal texture.
 */
export function createRegolithPbrMaps(maxAnisotropy = 8): RegolithPbrMaps {
  const size = 512;
  const heightField = new Float32Array(size * size);

  // 1. Multi-octave seamless scalar height & pebble field
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nCoarse = valueNoiseTileable((x / size) * 8, (y / size) * 8, 8, 11);
      const nMed = valueNoiseTileable((x / size) * 24, (y / size) * 24, 24, 29);
      const nFine = valueNoiseTileable((x / size) * 64, (y / size) * 64, 64, 47);
      const grain = hash2d(x, y, 73);
      // Occasional tiny regolith clod / pebble peak
      const pebble = grain > 0.986 ? 0.38 : 0;
      heightField[y * size + x] =
        nCoarse * 0.45 + nMed * 0.28 + nFine * 0.17 + grain * 0.1 + pebble;
    }
  }

  // Stamp subtle deterministic micro-craters directly into the tiling detail texture
  for (let c = 0; c < 18; c++) {
    const cx = hash2d(c, 1, 101) * size;
    const cy = hash2d(c, 2, 101) * size;
    const rad = 8 + hash2d(c, 3, 101) * 22;
    for (let dy = -Math.ceil(rad * 1.4); dy <= Math.ceil(rad * 1.4); dy++) {
      const py = (((Math.round(cy) + dy) % size) + size) % size;
      for (let dx = -Math.ceil(rad * 1.4); dx <= Math.ceil(rad * 1.4); dx++) {
        const px = (((Math.round(cx) + dx) % size) + size) % size;
        const dist = Math.hypot(dx, dy) / rad;
        if (dist < 1.0) {
          heightField[py * size + px] -= 0.32 * (1 - dist * dist);
        } else if (dist < 1.35) {
          const rT = (dist - 1.0) / 0.35;
          heightField[py * size + px] += 0.08 * Math.sin(rT * Math.PI);
        }
      }
    }
  }

  // 2. Albedo CanvasTexture (subtle neutral regolith variation centered around ~215 to multiply vertexColors cleanly)
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d');
  if (albedoCtx) {
    const img = albedoCtx.createImageData(size, size);
    const d = img.data;
    for (let i = 0; i < size * size; i++) {
      const h = heightField[i];
      const base = Math.max(155, Math.min(252, Math.round(196 + h * 46)));
      const i4 = i * 4;
      d[i4] = base;
      d[i4 + 1] = base;
      d[i4 + 2] = Math.min(255, base + 3);
      d[i4 + 3] = 255;
    }
    albedoCtx.putImageData(img, 0, 0);
  }
  const albedoMap = new THREE.CanvasTexture(albedoCanvas);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.anisotropy = maxAnisotropy;
  albedoMap.needsUpdate = true;

  // 3. Tangent Normal DataTexture + Roughness DataTexture
  const normalBuf = new Uint8Array(size * size * 4);
  const roughBuf = new Uint8Array(size * size * 4);
  const strength = 2.6;

  for (let y = 0; y < size; y++) {
    const yUp = (y - 1 + size) % size;
    const yDn = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xL = (x - 1 + size) % size;
      const xR = (x + 1) % size;
      const dhx = (heightField[y * size + xR] - heightField[y * size + xL]) * strength;
      const dhy = (heightField[yDn * size + x] - heightField[yUp * size + x]) * strength;
      const nx = -dhx;
      const ny = dhy;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);

      const i4 = (y * size + x) * 4;
      normalBuf[i4] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      normalBuf[i4 + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      normalBuf[i4 + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      normalBuf[i4 + 3] = 255;

      const rVal = Math.max(
        205,
        Math.min(252, Math.round(234 - heightField[y * size + x] * 26))
      );
      roughBuf[i4] = rVal;
      roughBuf[i4 + 1] = rVal;
      roughBuf[i4 + 2] = rVal;
      roughBuf[i4 + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(normalBuf, size, size, THREE.RGBAFormat);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.anisotropy = maxAnisotropy;
  normalMap.generateMipmaps = true;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.DataTexture(roughBuf, size, size, THREE.RGBAFormat);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.magFilter = THREE.LinearFilter;
  roughnessMap.anisotropy = maxAnisotropy;
  roughnessMap.generateMipmaps = true;
  roughnessMap.needsUpdate = true;

  // 4. Tire-tread imprint texture for persistent wheel tracks
  const tCanvas = document.createElement('canvas');
  tCanvas.width = 64;
  tCanvas.height = 128;
  const tCtx = tCanvas.getContext('2d');
  if (tCtx) {
    tCtx.clearRect(0, 0, 64, 128);
    // Soft compacted shadow base
    tCtx.fillStyle = 'rgba(18, 20, 24, 0.52)';
    tCtx.fillRect(8, 4, 48, 120);
    // Chevron / ribbed rover cleats
    tCtx.fillStyle = 'rgba(8, 10, 14, 0.72)';
    for (let row = 8; row < 120; row += 16) {
      tCtx.fillRect(10, row, 44, 6);
    }
    // Subtle displaced regolith rim edges
    tCtx.fillStyle = 'rgba(218, 222, 226, 0.24)';
    tCtx.fillRect(4, 4, 4, 120);
    tCtx.fillRect(56, 4, 4, 120);
  }
  const trackMarkMap = new THREE.CanvasTexture(tCanvas);
  trackMarkMap.colorSpace = THREE.SRGBColorSpace;
  trackMarkMap.anisotropy = maxAnisotropy;
  trackMarkMap.needsUpdate = true;

  return {
    albedoMap,
    normalMap,
    roughnessMap,
    trackMarkMap,
    dispose: () => {
      albedoMap.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      trackMarkMap.dispose();
    },
  };
}
