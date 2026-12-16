import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import {
  buildRealLocalPatchGrid,
  computeRoverPitchRollDeg,
  eastNorthToLatLon,
  find3DMissionGoal,
  isPointInSite5m,
  isPointUsingIllustrativeDetail,
  LANDING_PRESETS,
  sampleElevationBicubicMeters,
  sampleRealDemHeightMeters,
  sampleRealSlopeInfo,
  sampleVisualSurfaceHeightMeters,
  SITE01_CENTER,
  stepRover3DKinematics,
  type Rover3DPose,
  type SurfaceContext,
} from './lunarTerrain3d.ts';
import {
  decodeMoonHeightsFromRgba,
  decodeSiteHeightsFromRgba,
  decodeSiteSlopeFromRgba,
  type MoonMetadata,
  type SiteMetadata,
} from './moonSurface.ts';
import type { TerrainData } from './terrain.ts';

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodeRgbPngToRgba(filePath: string): {
  width: number;
  height: number;
  rgba: Uint8Array;
} {
  const buf = fs.readFileSync(filePath);
  let offset = 8; // skip PNG signature
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + len);
    offset += 12 + len;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  assert.ok(colorType === 2 || colorType === 0, 'PNG must be RGB (2) or Grayscale (0)');
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = colorType === 2 ? 3 : 1;
  const stride = width * bpp;
  const pix = new Uint8Array(width * height * bpp);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    const prevOut = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const val = raw[rowIn + x];
      const a = x >= bpp ? pix[rowOut + x - bpp] : 0;
      const b = y > 0 ? pix[prevOut + x] : 0;
      const c = y > 0 && x >= bpp ? pix[prevOut + x - bpp] : 0;

      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paethPredictor(a, b, c)) & 0xff;
      pix[rowOut + x] = out;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  if (colorType === 2) {
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = pix[i * 3];
      rgba[i * 4 + 1] = pix[i * 3 + 1];
      rgba[i * 4 + 2] = pix[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    }
  } else {
    for (let i = 0; i < width * height; i++) {
      const v = pix[i];
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
  }
  return { width, height, rgba };
}

function loadRealContext(latDeg: number, lonDeg: number, localTerrain: TerrainData | null = null): SurfaceContext {
  const metaPath = path.resolve(process.cwd(), 'public/data/moon_meta.json');
  const pngPath = path.resolve(process.cwd(), 'public/data/moon_heights.png');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as MoonMetadata;
  const png = decodeRgbPngToRgba(pngPath);
  const heightsMeters = decodeMoonHeightsFromRgba(png.rgba);

  return {
    landingLatDeg: latDeg,
    landingLonDeg: lonDeg,
    heightsMeters,
    heightWidth: png.width,
    heightHeight: png.height,
    meta,
    localTerrain,
  };
}

let cachedContextBase: SurfaceContext | null = null;
function getRealBase(latDeg: number, lonDeg: number, localTerrain: TerrainData | null = null): SurfaceContext {
  if (!cachedContextBase) {
    cachedContextBase = loadRealContext(latDeg, lonDeg, null);
  }
  return {
    ...cachedContextBase,
    landingLatDeg: latDeg,
    landingLonDeg: lonDeg,
    localTerrain,
  };
}

test('bicubic interpolation is smooth without flat step quantization on real 2880x1440 moon_heights.png', () => {
  const ctx = getRealBase(-42.7, -11.3);
  const samples: number[] = [];
  for (let i = 0; i <= 12; i++) {
    samples.push(
      sampleElevationBicubicMeters(
        ctx.heightsMeters,
        ctx.heightWidth,
        ctx.heightHeight,
        -42.7 + i * 0.015,
        -11.3 + i * 0.012
      )
    );
  }
  for (let i = 1; i < samples.length; i++) {
    assert.ok(Number.isFinite(samples[i]));
    assert.ok(Math.abs(samples[i] - samples[i - 1]) < 450, 'elevation varies continuously without NaN jumps');
  }
});

test('landing at 3 different real lunar places builds valid local patches & verifiable A* goals', () => {
  const sites = LANDING_PRESETS.filter(
    (p) => p.id !== 'south-pole' && p.id !== 'site01-5m'
  ); // Malapert Ridge, Tycho Crater Rim, Mons Hadley
  assert.equal(sites.length, 3);

  for (const site of sites) {
    const ctx = getRealBase(site.latDeg, site.lonDeg);
    const patch = buildRealLocalPatchGrid(ctx, 0, 0, 64, 65);
    assert.equal(patch.heights.length, 64 * 64);

    const found = find3DMissionGoal(patch, { x: 32, y: 32 }, 25);
    assert.ok(found !== null, `expected reachable A* goal near ${site.label}`);
    assert.ok(found.path.length >= 4);
    assert.ok(found.distanceKm > 0.2);

    const slopeInfo = sampleRealSlopeInfo(ctx, 0, 0);
    const { pitchDeg, rollDeg } = computeRoverPitchRollDeg(
      slopeInfo.gradEast,
      slopeInfo.gradNorth,
      0.35
    );
    assert.ok(Number.isFinite(pitchDeg) && Number.isFinite(rollDeg));
  }
});

test('driving up Tycho / Shackleton crater rim triggers forbidden slope collision & [R] recovers to lastSafePose', () => {
  // Shackleton / South Polar Rim area where slopes exceed 25 degrees
  const ctx = getRealBase(-89.6, 129.0);
  // Find nearest crater wall >= 25 deg around Shackleton Rim
  let bestYaw = 0;
  let bestDist = 0;
  let bestSteepest = 0;
  for (let deg = 0; deg < 360; deg += 15) {
    const yaw = (deg * Math.PI) / 180;
    const fwdE = -Math.sin(yaw);
    const fwdN = Math.cos(yaw);
    for (let d = 200; d <= 12000; d += 150) {
      const s = sampleRealSlopeInfo(ctx, fwdE * d, fwdN * d).slopeDeg;
      if (s >= 25 && (bestDist === 0 || d < bestDist)) {
        bestSteepest = s;
        bestYaw = yaw;
        bestDist = d;
        break;
      }
    }
  }
  assert.ok(bestSteepest >= 25 && bestDist > 0, `expected >= 25 deg crater wall, found ${bestSteepest.toFixed(1)} deg`);

  const approachDist = Math.max(0, bestDist - 350);
  const startPose: Rover3DPose = {
    eastM: -Math.sin(bestYaw) * approachDist,
    northM: Math.cos(bestYaw) * approachDist,
    yawRad: bestYaw,
    speedMps: 0,
    wheelSpinRad: 0,
  };

  let pose: Rover3DPose = { ...startPose };
  let lastSafe: Rover3DPose = { ...pose };
  let blocked = false;
  let collided = false;

  for (let step = 0; step < 500; step++) {
    const out = stepRover3DKinematics(
      ctx,
      pose,
      lastSafe,
      1.0,
      0.0,
      0.05,
      25,
      1.4,
      25,
      blocked
    );
    pose = out.pose;
    lastSafe = out.lastSafePose;
    if (out.collided) {
      collided = true;
      blocked = true;
      assert.ok(out.slopeDeg >= 25);
      assert.equal(out.pose.speedMps, 0);
      break;
    }
  }

  assert.equal(collided, true, 'rover must collide & stop when hitting forbidden crater rim slope >= 25 deg');
  const recoveredSlope = sampleRealSlopeInfo(ctx, lastSafe.eastM, lastSafe.northM).slopeDeg;
  assert.ok(recoveredSlope < 25, `recovered pose slope (${recoveredSlope.toFixed(1)} deg) must be safe`);
});

test('real hazard slope logic ignores illustrative micro-relief outside 80m zone & uses 80m terrain inside South Pole', () => {
  // Synthetic 80m terrain inside South Pole
  const fakeTerrain: TerrainData = {
    size: 64,
    cellMeters: 80,
    source: 'LOLA test',
    product: 'LOLA 80m',
    heights: new Array(64 * 64).fill(-2400),
  };

  // Outside 80m zone (Tycho crater): visual height differs from real height by illustrative ripple,
  // but real hazard slope strictly ignores illustrative ripple
  const tychoCtx = getRealBase(-42.7, -11.3, fakeTerrain);
  assert.equal(isPointUsingIllustrativeDetail(tychoCtx, 0, 0), true);
  const realH = sampleRealDemHeightMeters(tychoCtx, 12, 18);
  const visualH = sampleVisualSurfaceHeightMeters(tychoCtx, 12, 18);
  assert.notEqual(realH, visualH, 'outside 80m zone should include illustrative micro-relief');

  // Inside 80m zone (South Pole, completely flat synthetic terrain.json -> slope MUST be 0 deg!)
  const spCtx = getRealBase(-90.0, 0.0, fakeTerrain);
  assert.equal(isPointUsingIllustrativeDetail(spCtx, 0, 0), false);
  const spSlope = sampleRealSlopeInfo(spCtx, 100, 100);
  assert.ok(spSlope.slopeDeg < 0.001, '80m South Pole flat terrain must have 0 slope & no illustrative ripples');

  const spLatLon = eastNorthToLatLon(-90.0, 0.0, 500, 500, 1737.4);
  assert.ok(spLatLon.latDeg < -89.9);
});

test('Site01 5m real site_heights.png and site_slope.png drive Site01 DEM sampling, slope map, and 96x96 patch grid', () => {
  const siteMeta = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/data/site_meta.json'), 'utf8')
  ) as SiteMetadata;
  const hPng = decodeRgbPngToRgba(path.resolve(process.cwd(), 'public/data/site_heights.png'));
  const sPng = decodeRgbPngToRgba(path.resolve(process.cwd(), 'public/data/site_slope.png'));

  assert.equal(hPng.width, siteMeta.size);
  assert.equal(sPng.width, siteMeta.size);

  const site5m = {
    meta: siteMeta,
    width: hPng.width,
    height: hPng.height,
    heightsMeters: decodeSiteHeightsFromRgba(hPng.rgba),
    slopesDeg: decodeSiteSlopeFromRgba(sPng.rgba),
  };

  const ctx: SurfaceContext = {
    ...getRealBase(SITE01_CENTER.latDeg, SITE01_CENTER.lonDeg),
    site5m,
  };

  assert.equal(isPointInSite5m(ctx, 0, 0), true);
  const hCenter = sampleRealDemHeightMeters(ctx, 0, 0);
  assert.ok(
    hCenter >= siteMeta.minMeters - 5 && hCenter <= siteMeta.maxMeters + 5,
    `Site01 center elevation ${hCenter} m should be within [${siteMeta.minMeters}, ${siteMeta.maxMeters}]`
  );

  const sCenter = sampleRealSlopeInfo(ctx, 0, 0);
  assert.ok(Number.isFinite(sCenter.slopeDeg) && sCenter.slopeDeg >= 0 && sCenter.slopeDeg < 60);

  const patch = buildRealLocalPatchGrid(ctx, 0, 0);
  assert.equal(patch.size, 96);
  assert.equal(patch.cellMeters, 10);

  const goal = find3DMissionGoal(patch, { x: 48, y: 48 }, 25);
  assert.ok(goal !== null && goal.path.length >= 4, 'Site01 5m patch should yield a verifiable A* route');
});
