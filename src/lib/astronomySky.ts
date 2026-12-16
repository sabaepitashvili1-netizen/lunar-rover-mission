import * as Astronomy from 'astronomy-engine';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const SUN_RADIUS_KM = 695_700;
export const EARTH_RADIUS_KM = 6_371.0;
export const KM_PER_AU = 149_597_870.7;

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const TWO_PI = Math.PI * 2;

export interface CalibrationStarSpec {
  id: string;
  nameKa: string;
  raHours: number;
  decDeg: number;
  eqj: Vec3;
}

export const CALIBRATION_STARS: ReadonlyArray<CalibrationStarSpec> = [
  {
    id: 'sirius',
    nameKa: 'სირიუსი',
    raHours: 6 + 45.15 / 60,
    decDeg: -16.7161,
    eqj: eqjFromRaDec(6 + 45.15 / 60, -16.7161),
  },
  {
    id: 'polaris',
    nameKa: 'პოლარული',
    raHours: 2 + 31.8 / 60,
    decDeg: 89.2641,
    eqj: eqjFromRaDec(2 + 31.8 / 60, 89.2641),
  },
  {
    id: 'mintaka',
    nameKa: 'მინტაკა (ორიონი)',
    raHours: 5 + 32.01 / 60,
    decDeg: -0.2991,
    eqj: eqjFromRaDec(5 + 32.01 / 60, -0.2991),
  },
  {
    id: 'alnilam',
    nameKa: 'ალნილამი (ორიონი)',
    raHours: 5 + 36.21 / 60,
    decDeg: -1.2019,
    eqj: eqjFromRaDec(5 + 36.21 / 60, -1.2019),
  },
  {
    id: 'alnitak',
    nameKa: 'ალნიტაკი (ორიონი)',
    raHours: 5 + 40.76 / 60,
    decDeg: -1.9426,
    eqj: eqjFromRaDec(5 + 40.76 / 60, -1.9426),
  },
];

export interface MoonFixedFrame {
  /** Selenographic +90°E (0° lat, +90° lon) unit axis expressed in J2000 Equatorial (EQJ). */
  eX: Vec3;
  /** Selenographic Lunar North Pole (+90°N) unit axis expressed in J2000 Equatorial (EQJ). */
  eY: Vec3;
  /** Selenographic Prime Meridian (0° lat, 0° lon — mean Near Side center) in EQJ. */
  eZ: Vec3;
  /** Geocentric Moon vector in EQJ (AU). */
  geoMoonAu: Vec3;
  libration: {
    elatDeg: number;
    elonDeg: number;
    distKm: number;
  };
}

export interface PlanetEphemeris {
  id: 'mercury' | 'venus' | 'mars' | 'jupiter' | 'saturn';
  nameKa: string;
  mag: number;
  brightness: number;
  sizePx: number;
  colorHex: number;
  dirMoon: Vec3;
  dirLocal: Vec3;
  altitudeDeg: number;
  azimuthDeg: number;
}

export interface SkyEphemeris {
  timeMs: number;
  moonPhaseDeg: number;
  moonPhaseNameKa: string;
  frame: MoonFixedFrame;
  sun: {
    dirEqj: Vec3;
    dirMoon: Vec3;
    dirLocal: Vec3;
    angularDiameterDeg: number;
    distanceAu: number;
    selenoLatDeg: number;
    selenoLonDeg: number;
    altitudeDeg: number;
    azimuthDeg: number;
  };
  earth: {
    dirEqj: Vec3;
    dirMoon: Vec3;
    dirLocal: Vec3;
    sunDirMoonForEarth: Vec3;
    sunDirLocalForEarth: Vec3;
    angularDiameterDeg: number;
    distanceKm: number;
    phaseFraction: number;
    selenoLatDeg: number;
    selenoLonDeg: number;
    altitudeDeg: number;
    azimuthDeg: number;
  };
  planets: PlanetEphemeris[];
  /** Column-major 3x3 matrix mapping Moon-fixed scene vector -> EQJ vector. */
  eqjFromMoonMat3: number[];
  /** Column-major 3x3 matrix mapping Surface Local (East, Up, South) vector -> EQJ vector. */
  eqjFromLocalMat3: number[];
}

function normVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= 1e-12) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function subVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function scaleVec3(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function eqjFromRaDec(raHours: number, decDeg: number): Vec3 {
  const ra = (raHours * 15) * DEG2RAD;
  const dec = decDeg * DEG2RAD;
  const cosDec = Math.cos(dec);
  return {
    x: cosDec * Math.cos(ra),
    y: cosDec * Math.sin(ra),
    z: Math.sin(dec),
  };
}

export function raDecFromEqj(v: Vec3): { raHours: number; decDeg: number } {
  const u = normVec3(v);
  let raRad = Math.atan2(u.y, u.x);
  if (raRad < 0) raRad += TWO_PI;
  const decDeg = Math.asin(Math.max(-1, Math.min(1, u.z))) * RAD2DEG;
  return {
    raHours: (raRad * 12) / Math.PI,
    decDeg,
  };
}

/**
 * Maps a J2000 Equatorial (EQJ) unit direction vector to NASA SVS Deep Star Maps 2020
 * equirectangular texture coordinates: centered at RA 0h (u=0.5), RA increasing to the left,
 * v=1 at Dec +90 deg, v=0 at Dec -90 deg.
 */
export function starmapUvFromEqj(v: Vec3): { u: number; v: number } {
  const uEq = normVec3(v);
  const ra = Math.atan2(uEq.y, uEq.x);
  const dec = Math.asin(Math.max(-1, Math.min(1, uEq.z)));
  const uRaw = 0.5 - ra / TWO_PI;
  const u = ((uRaw % 1) + 1) % 1;
  const texV = Math.max(0, Math.min(1, 0.5 + dec / Math.PI));
  return { u, v: texV };
}

export function getMoonPhaseLabelKa(phaseDeg: number): string {
  const p = ((phaseDeg % 360) + 360) % 360;
  if (p < 22.5 || p >= 337.5) return 'ახალი მთვარე';
  if (p < 67.5) return 'მზარდი ნამგალი';
  if (p < 112.5) return 'პირველი მეოთხედი';
  if (p < 157.5) return 'მზარდი კუზიანი';
  if (p < 202.5) return 'სავსე მთვარე';
  if (p < 247.5) return 'კლებადი კუზიანი';
  if (p < 292.5) return 'ბოლო მეოთხედი';
  return 'კლებადი ნამგალი';
}

/**
 * Converts J2000 Equatorial coordinates into the Moon-fixed selenographic frame
 * (+X = 90°E, +Y = North Pole, +Z = Mean Near Side 0°,0°) using Astronomy.Libration
 * optical/physical libration angles (elat, elon) and IAU Moon North axis.
 */
export function computeMoonFixedFrame(date: Date): MoonFixedFrame {
  const gm = Astronomy.GeoMoon(date);
  const lib = Astronomy.Libration(date);
  const axis = Astronomy.RotationAxis(Astronomy.Body.Moon, date);

  const eY = normVec3(axis.north);
  const m2e = normVec3({ x: -gm.x, y: -gm.y, z: -gm.z });

  const projLen = dotVec3(m2e, eY);
  const eqProj = normVec3(subVec3(m2e, scaleVec3(eY, projLen)));
  const elonR = lib.elon * DEG2RAD;
  const eYxEq = crossVec3(eY, eqProj);

  const eZ = normVec3(
    subVec3(scaleVec3(eqProj, Math.cos(elonR)), scaleVec3(eYxEq, Math.sin(elonR)))
  );
  const eX = normVec3(crossVec3(eY, eZ));

  return {
    eX,
    eY,
    eZ,
    geoMoonAu: { x: gm.x, y: gm.y, z: gm.z },
    libration: {
      elatDeg: lib.elat,
      elonDeg: lib.elon,
      distKm: lib.dist_km,
    },
  };
}

export function moonFixedFromEqj(vEqj: Vec3, frame: MoonFixedFrame): Vec3 {
  return {
    x: dotVec3(vEqj, frame.eX),
    y: dotVec3(vEqj, frame.eY),
    z: dotVec3(vEqj, frame.eZ),
  };
}

export function eqjFromMoonFixed(vMoon: Vec3, frame: MoonFixedFrame): Vec3 {
  return {
    x: frame.eX.x * vMoon.x + frame.eY.x * vMoon.y + frame.eZ.x * vMoon.z,
    y: frame.eX.y * vMoon.x + frame.eY.y * vMoon.y + frame.eZ.y * vMoon.z,
    z: frame.eX.z * vMoon.x + frame.eY.z * vMoon.y + frame.eZ.z * vMoon.z,
  };
}

/**
 * Converts a Moon-fixed vector into the MissionDrive3DView local surface coordinate frame
 * where +X = East, +Y = Up (local zenith), +Z = South (-North).
 */
export function localSurfaceFromMoonFixed(
  vMoon: Vec3,
  latDeg: number,
  lonDeg: number
): Vec3 {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);

  const east = vMoon.x * cosLon - vMoon.z * sinLon;
  const up =
    vMoon.x * cosLat * sinLon + vMoon.y * sinLat + vMoon.z * cosLat * cosLon;
  const north =
    -vMoon.x * sinLat * sinLon + vMoon.y * cosLat - vMoon.z * sinLat * cosLon;

  return { x: east, y: up, z: -north };
}

export function moonFixedFromLocalSurface(
  vLocal: Vec3,
  latDeg: number,
  lonDeg: number
): Vec3 {
  const east = vLocal.x;
  const up = vLocal.y;
  const north = -vLocal.z;

  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);

  return {
    x: east * cosLon + up * cosLat * sinLon - north * sinLat * sinLon,
    y: up * sinLat + north * cosLat,
    z: -east * sinLon + up * cosLat * cosLon - north * sinLat * cosLon,
  };
}

function latLonFromMoonDir(v: Vec3): { latDeg: number; lonDeg: number } {
  const u = normVec3(v);
  return {
    latDeg: Math.asin(Math.max(-1, Math.min(1, u.y))) * RAD2DEG,
    lonDeg: Math.atan2(u.x, u.z) * RAD2DEG,
  };
}

function altAzFromLocalDir(v: Vec3): { altitudeDeg: number; azimuthDeg: number } {
  const u = normVec3(v);
  const altitudeDeg = Math.asin(Math.max(-1, Math.min(1, u.y))) * RAD2DEG;
  const north = -u.z;
  const east = u.x;
  const azimuthDeg = ((Math.atan2(east, north) * RAD2DEG) % 360 + 360) % 360;
  return { altitudeDeg, azimuthDeg };
}

const PLANET_SPECS: ReadonlyArray<{
  id: PlanetEphemeris['id'];
  body: Astronomy.Body;
  nameKa: string;
  colorHex: number;
}> = [
  { id: 'mercury', body: Astronomy.Body.Mercury, nameKa: 'მერკური', colorHex: 0xd9d2c5 },
  { id: 'venus', body: Astronomy.Body.Venus, nameKa: 'ვენერა', colorHex: 0xfff3d1 },
  { id: 'mars', body: Astronomy.Body.Mars, nameKa: 'მარსი', colorHex: 0xf08a5d },
  { id: 'jupiter', body: Astronomy.Body.Jupiter, nameKa: 'იუპიტერი', colorHex: 0xf7e3be },
  { id: 'saturn', body: Astronomy.Body.Saturn, nameKa: 'სატურნი', colorHex: 0xe6d3a3 },
];

export function computeSkyEphemeris(
  timeMs: number,
  observerLatDeg = -89.45,
  observerLonDeg = -137.3
): SkyEphemeris {
  const date = new Date(timeMs);
  const frame = computeMoonFixedFrame(date);
  const moonPhaseDeg = Astronomy.MoonPhase(date);

  const geoSun = Astronomy.GeoVector(Astronomy.Body.Sun, date, true);
  const moonToSunRaw = subVec3(geoSun, frame.geoMoonAu);
  const sunDistAu = Math.hypot(moonToSunRaw.x, moonToSunRaw.y, moonToSunRaw.z);
  const sunDirEqj = normVec3(moonToSunRaw);
  const sunDirMoon = normVec3(moonFixedFromEqj(sunDirEqj, frame));
  const sunDirLocal = normVec3(
    localSurfaceFromMoonFixed(sunDirMoon, observerLatDeg, observerLonDeg)
  );
  const sunSeleno = latLonFromMoonDir(sunDirMoon);
  const sunAltAz = altAzFromLocalDir(sunDirLocal);
  const sunAngularDiameterDeg =
    2 *
    Math.asin(Math.min(0.99, SUN_RADIUS_KM / Math.max(1e6, sunDistAu * KM_PER_AU))) *
    RAD2DEG;

  const moonToEarthEqj = normVec3(scaleVec3(frame.geoMoonAu, -1));
  const earthDirMoon = normVec3(moonFixedFromEqj(moonToEarthEqj, frame));
  const earthDirLocal = normVec3(
    localSurfaceFromMoonFixed(earthDirMoon, observerLatDeg, observerLonDeg)
  );
  const earthSeleno = latLonFromMoonDir(earthDirMoon);
  const earthAltAz = altAzFromLocalDir(earthDirLocal);
  const earthDistKm = frame.libration.distKm;
  const earthAngularDiameterDeg =
    2 * Math.asin(Math.min(0.99, EARTH_RADIUS_KM / Math.max(EARTH_RADIUS_KM + 1, earthDistKm))) *
    RAD2DEG;

  const earthToSunEqj = normVec3({ x: geoSun.x, y: geoSun.y, z: geoSun.z });
  const sunDirMoonForEarth = normVec3(moonFixedFromEqj(earthToSunEqj, frame));
  const sunDirLocalForEarth = normVec3(
    localSurfaceFromMoonFixed(sunDirMoonForEarth, observerLatDeg, observerLonDeg)
  );
  // Earth-to-Moon unit vector dotted with Earth-to-Sun yields illuminated Earth phase fraction [0..1]
  const earthToMoonEqj = normVec3(frame.geoMoonAu);
  const phaseFraction = Math.max(
    0,
    Math.min(1, (1 + dotVec3(earthToMoonEqj, earthToSunEqj)) * 0.5)
  );

  const planets: PlanetEphemeris[] = PLANET_SPECS.map((spec) => {
    const geoPlanet = Astronomy.GeoVector(spec.body, date, true);
    const m2pRaw = subVec3(geoPlanet, frame.geoMoonAu);
    const distMoonAu = Math.hypot(m2pRaw.x, m2pRaw.y, m2pRaw.z);
    const distEarthAu = Math.hypot(geoPlanet.x, geoPlanet.y, geoPlanet.z);
    const illum = Astronomy.Illumination(spec.body, date);
    const magAdj =
      illum.mag +
      5 * Math.log10(Math.max(0.05, distMoonAu) / Math.max(0.05, distEarthAu));

    const dirEqj = normVec3(m2pRaw);
    const dirMoon = normVec3(moonFixedFromEqj(dirEqj, frame));
    const dirLocal = normVec3(
      localSurfaceFromMoonFixed(dirMoon, observerLatDeg, observerLonDeg)
    );
    const altAz = altAzFromLocalDir(dirLocal);

    // Map magnitude (-4.6 Venus .. +2.0 faint) cleanly to brightness & screen point scale
    const brightness = Math.max(0.28, Math.min(1.0, (2.4 - magAdj) / 6.2));
    const sizePx = Math.max(4.5, Math.min(11.5, 8.2 - magAdj * 0.72));

    return {
      id: spec.id,
      nameKa: spec.nameKa,
      mag: Number(magAdj.toFixed(2)),
      brightness,
      sizePx,
      colorHex: spec.colorHex,
      dirMoon,
      dirLocal,
      altitudeDeg: altAz.altitudeDeg,
      azimuthDeg: altAz.azimuthDeg,
    };
  });

  // Column-major 3x3 basis matrices (for Three.js Matrix3.fromArray):
  // col0 = eqj image of scene +X, col1 = eqj image of scene +Y, col2 = eqj image of scene +Z
  const eqjFromMoonMat3 = [
    frame.eX.x, frame.eX.y, frame.eX.z,
    frame.eY.x, frame.eY.y, frame.eY.z,
    frame.eZ.x, frame.eZ.y, frame.eZ.z,
  ];

  const colLocalX = normVec3(
    eqjFromMoonFixed(
      moonFixedFromLocalSurface({ x: 1, y: 0, z: 0 }, observerLatDeg, observerLonDeg),
      frame
    )
  );
  const colLocalY = normVec3(
    eqjFromMoonFixed(
      moonFixedFromLocalSurface({ x: 0, y: 1, z: 0 }, observerLatDeg, observerLonDeg),
      frame
    )
  );
  const colLocalZ = normVec3(
    eqjFromMoonFixed(
      moonFixedFromLocalSurface({ x: 0, y: 0, z: 1 }, observerLatDeg, observerLonDeg),
      frame
    )
  );
  const eqjFromLocalMat3 = [
    colLocalX.x, colLocalX.y, colLocalX.z,
    colLocalY.x, colLocalY.y, colLocalY.z,
    colLocalZ.x, colLocalZ.y, colLocalZ.z,
  ];

  return {
    timeMs,
    moonPhaseDeg,
    moonPhaseNameKa: getMoonPhaseLabelKa(moonPhaseDeg),
    frame,
    sun: {
      dirEqj: sunDirEqj,
      dirMoon: sunDirMoon,
      dirLocal: sunDirLocal,
      angularDiameterDeg: sunAngularDiameterDeg,
      distanceAu: sunDistAu,
      selenoLatDeg: sunSeleno.latDeg,
      selenoLonDeg: sunSeleno.lonDeg,
      altitudeDeg: sunAltAz.altitudeDeg,
      azimuthDeg: sunAltAz.azimuthDeg,
    },
    earth: {
      dirEqj: moonToEarthEqj,
      dirMoon: earthDirMoon,
      dirLocal: earthDirLocal,
      sunDirMoonForEarth,
      sunDirLocalForEarth,
      angularDiameterDeg: earthAngularDiameterDeg,
      distanceKm: earthDistKm,
      phaseFraction,
      selenoLatDeg: earthSeleno.latDeg,
      selenoLonDeg: earthSeleno.lonDeg,
      altitudeDeg: earthAltAz.altitudeDeg,
      azimuthDeg: earthAltAz.azimuthDeg,
    },
    planets,
    eqjFromMoonMat3,
    eqjFromLocalMat3,
  };
}
