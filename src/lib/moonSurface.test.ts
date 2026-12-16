import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDisplacementTextureDataFromMeters,
  computePhysicalDisplacement,
  computeSunPositionFromAngle,
  decodeMoonHeightsFromRgba,
  decodeSiteHeightsFromRgba,
  decodeSiteSlopeFromRgba,
  generateNormalMapDataFromHeightRgba,
  generateNormalMapDataFromMeters,
  getSouthPoleRadiusFromHeightRgba,
  getSouthPoleRadiusFromMeters,
  sampleElevationMeters,
  validateMoonMetadata,
  validateSiteMetadata,
  type MoonMetadata,
} from './moonSurface.ts';

const SAMPLE_META: MoonMetadata = {
  product: 'LRO LOLA LDEM_16 (16 px/deg)',
  source: 'https://imbrium.mit.edu/DATA/LOLA_GDR/CYLINDRICAL/IMG/LDEM_16.IMG',
  radiusKm: 1737.4,
  minMeters: -8981.5,
  maxMeters: 10685.5,
  heightPng: {
    file: 'moon_height.png',
    width: 4096,
    height: 2048,
  },
};

test('validateMoonMetadata accepts valid LRO LOLA metadata and rejects missing/bad fields', () => {
  const ok = validateMoonMetadata(SAMPLE_META);
  assert.equal(ok.ok, true);

  const badRange = validateMoonMetadata({ ...SAMPLE_META, maxMeters: -10000 });
  assert.equal(badRange.ok, false);

  const missingProduct = validateMoonMetadata({ ...SAMPLE_META, product: '' });
  assert.equal(missingProduct.ok, false);

  const nonObject = validateMoonMetadata(null);
  assert.equal(nonObject.ok, false);
});

test('decodeMoonHeightsFromRgba decodes 16-bit (R*256+G)-32768 elevations accurately', () => {
  const encode = (meters: number): [number, number] => {
    const raw = meters + 32768;
    return [(raw >> 8) & 0xff, raw & 0xff];
  };
  const samples = [-8729, -1, 0, 256, 10552];
  const rgba = new Uint8ClampedArray(samples.length * 4);
  samples.forEach((m, i) => {
    const [r, g] = encode(m);
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = 0;
    rgba[i * 4 + 3] = 255;
  });

  const decoded = decodeMoonHeightsFromRgba(rgba);
  assert.equal(decoded.length, samples.length);
  samples.forEach((m, i) => {
    assert.equal(decoded[i], m);
  });
});

test('validateSiteMetadata & Site01 5m decoders decode ((R*256+G)-32768)/2 and value/4 accurately', () => {
  const valid = validateSiteMetadata({
    site: 'Site01',
    product: 'LRO LOLA 5 m/pix south pole site DEM',
    source: 'https://pgda.gsfc.nasa.gov/data/LOLA_5mpp/Site01/Site01_final_adj_5mpp_surf.tif',
    cellMeters: 5.0,
    size: 2048,
    minMeters: 436.4,
    maxMeters: 1959.5,
    interpolatedNote: '~90% interpolated',
  });
  assert.equal(valid.ok, true);

  // meters = ((R*256+G) - 32768) / 2
  const expectedMeters = [436.5, 1945.0, 1959.5];
  const heightRgba = new Uint8ClampedArray(expectedMeters.length * 4);
  expectedMeters.forEach((m, i) => {
    const raw = Math.round(m * 2 + 32768);
    heightRgba[i * 4] = (raw >> 8) & 0xff;
    heightRgba[i * 4 + 1] = raw & 0xff;
    heightRgba[i * 4 + 3] = 255;
  });
  const decH = decodeSiteHeightsFromRgba(heightRgba);
  expectedMeters.forEach((m, i) => assert.equal(decH[i], m));

  // degrees = value / 4
  const slopeRgba = new Uint8ClampedArray([15, 15, 15, 255, 120, 120, 120, 255]);
  const decS = decodeSiteSlopeFromRgba(slopeRgba);
  assert.equal(decS[0], 3.75);
  assert.equal(decS[1], 30.0);
});

test('sampleElevationMeters interpolates North-to-South, -180..180 lon seamlessly', () => {
  const w = 4;
  const h = 2;
  // Row 0 (North, +45 deg), Row 1 (South, -45 deg)
  const meters = new Float32Array([
    100, 200, 300, 400,
    -100, -200, -300, -400,
  ]);
  const northCenter = sampleElevationMeters(meters, w, h, 45, 0);
  // At lon=0 (u=0.5), fx = 0.5*4 - 0.5 = 1.5 -> midpoint between col 1 (200) and col 2 (300)
  assert.ok(Math.abs(northCenter - 250) < 1e-4);

  const southWrap = sampleElevationMeters(meters, w, h, -45, -180);
  // At lon=-180 (u=0), fx = -0.5 -> midpoint between col 3 (-400) and col 0 (-100)
  assert.ok(Math.abs(southWrap - -250) < 1e-4);
});

test('computePhysicalDisplacement computes modest physically grounded displacement around unit sphere', () => {
  const { displacementScale, displacementBias, elevationSpanMeters } =
    computePhysicalDisplacement(SAMPLE_META);
  assert.ok(Math.abs(elevationSpanMeters - 19667.0) < 0.01);
  assert.ok(displacementScale > 0.01 && displacementScale < 0.03);
  assert.ok(1.0 + displacementBias < 1.0);
  assert.ok(1.0 + displacementScale + displacementBias < 1.03);
});

test('generateNormalMapDataFromMeters & buildDisplacementTextureDataFromMeters match orientation and range', () => {
  const w = 16;
  const h = 8;
  const flatMeters = new Float32Array(w * h).fill(0);

  const flatNormals = generateNormalMapDataFromMeters(flatMeters, w, h, SAMPLE_META.radiusKm, w, h);
  const centerIdx = (4 * w + 8) * 4;
  assert.ok(Math.abs(flatNormals.data[centerIdx] - 128) <= 1);
  assert.ok(Math.abs(flatNormals.data[centerIdx + 1] - 128) <= 1);
  assert.equal(flatNormals.data[centerIdx + 2], 255);

  const stepMeters = new Float32Array(flatMeters);
  for (let y = 0; y < h; y++) {
    for (let x = 8; x < w; x++) {
      stepMeters[y * w + x] = -6000;
    }
  }
  const stepNormals = generateNormalMapDataFromMeters(stepMeters, w, h, 14, w, h);
  const edgeIdx = (3 * w + 7) * 4;
  assert.ok(stepNormals.data[edgeIdx] > 170);

  const disp = buildDisplacementTextureDataFromMeters(stepMeters, w, h, SAMPLE_META);
  assert.equal(disp.length, w * h * 4);
  // Pixel at (y=0, x=0) maps to bottom row (destRow = h - 1) in DataTexture(flipY=false)
  const topLeftIdx = ((h - 1) * w + 0) * 4;
  assert.ok(disp[topLeftIdx] > 100 && disp[topLeftIdx] < 130);
  assert.equal(disp[topLeftIdx + 3], 255);

  const spRadius = getSouthPoleRadiusFromMeters(flatMeters, w, h, SAMPLE_META);
  assert.ok(spRadius > 0.98 && spRadius < 1.02);
});

test('generateNormalMapDataFromHeightRgba produces flat (128,128,255) on uniform height and tilts correctly on crater wall', () => {
  const w = 16;
  const h = 8;
  const flatRgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    flatRgba[i * 4] = 128;
    flatRgba[i * 4 + 1] = 128;
    flatRgba[i * 4 + 2] = 128;
    flatRgba[i * 4 + 3] = 255;
  }

  const flatNormals = generateNormalMapDataFromHeightRgba(flatRgba, w, h, SAMPLE_META, w, h);
  const centerIdx = (4 * w + 8) * 4;
  assert.ok(Math.abs(flatNormals.data[centerIdx] - 128) <= 1);
  assert.ok(Math.abs(flatNormals.data[centerIdx + 1] - 128) <= 1);
  assert.equal(flatNormals.data[centerIdx + 2], 255);

  const stepRgba = new Uint8Array(flatRgba);
  for (let y = 0; y < h; y++) {
    for (let x = 8; x < w; x++) {
      stepRgba[(y * w + x) * 4] = 40;
    }
  }
  const stepNormals = generateNormalMapDataFromHeightRgba(stepRgba, w, h, SAMPLE_META, w, h);
  const edgeIdx = (3 * w + 7) * 4;
  assert.ok(stepNormals.data[edgeIdx] > 128);

  const spRadius = getSouthPoleRadiusFromHeightRgba(flatRgba, w, h, SAMPLE_META);
  assert.ok(spRadius > 0.98 && spRadius < 1.02);
});

test('computeSunPositionFromAngle sweeps from grazing limb at low angle to frontal illumination at high angle', () => {
  const lowSun = computeSunPositionFromAngle(5, 6.5);
  const highSun = computeSunPositionFromAngle(75, 6.5);
  assert.ok(lowSun.x > lowSun.z);
  assert.ok(highSun.z > highSun.x);
  assert.ok(Math.abs(Math.hypot(lowSun.x, lowSun.y, lowSun.z) - 6.5) < 1e-4);
});
