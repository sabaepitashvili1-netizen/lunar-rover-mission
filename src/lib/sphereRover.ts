import * as THREE from 'three';

export const LUNAR_RADIUS_KM = 1737.4;

const LOCAL_X = new THREE.Vector3(1, 0, 0);
const LOCAL_Y = new THREE.Vector3(0, 1, 0);
const WORLD_Y = new THREE.Vector3(0, 1, 0);
const WORLD_Z = new THREE.Vector3(0, 0, 1);

const _dq = new THREE.Quaternion();
const _basis = new THREE.Matrix4();
const _xAxis = new THREE.Vector3();
const _yAxis = new THREE.Vector3();
const _zAxis = new THREE.Vector3();
const _prevUp = new THREE.Vector3();
const _nextUp = new THREE.Vector3();

/**
 * Builds a right-handed surface frame quaternion at a given unit sphere normal:
 * +Y = outward surface normal, -Z = tangent forward (toward North except near poles), +X = tangent right.
 * Safe at both North and South poles without gimbal lock.
 */
export function quaternionFromSurfacePoint(point: THREE.Vector3): THREE.Quaternion {
  _yAxis.copy(point).normalize();
  const ref = Math.abs(_yAxis.y) < 0.9999 ? WORLD_Y : WORLD_Z;
  _xAxis.crossVectors(ref, _yAxis).normalize();
  _zAxis.crossVectors(_xAxis, _yAxis).normalize();
  _basis.makeBasis(_xAxis, _yAxis, _zAxis);
  return new THREE.Quaternion().setFromRotationMatrix(_basis).normalize();
}

/**
 * Steps rover orientation quaternion cleanly across the unit sphere.
 * Because yaw is around local +Y (surface normal) and drive is around local +X,
 * driving directly across the North or South pole never flips or locks.
 */
export function stepRoverQuaternion(
  q: THREE.Quaternion,
  driveInput: number, // -1 (reverse) to +1 (forward)
  turnInput: number, // -1 (left) to +1 (right)
  angSpeedRadPerSec: number,
  turnSpeedRadPerSec: number,
  dtSec: number
): { distanceKm: number } {
  if (dtSec <= 0) return { distanceKm: 0 };

  _prevUp.copy(LOCAL_Y).applyQuaternion(q).normalize();

  if (turnInput !== 0) {
    _dq.setFromAxisAngle(LOCAL_Y, -turnInput * turnSpeedRadPerSec * dtSec);
    q.multiply(_dq);
  }

  if (driveInput !== 0) {
    _dq.setFromAxisAngle(LOCAL_X, -driveInput * angSpeedRadPerSec * dtSec);
    q.multiply(_dq);
  }

  q.normalize();
  _nextUp.copy(LOCAL_Y).applyQuaternion(q).normalize();

  const dot = Math.max(-1, Math.min(1, _prevUp.dot(_nextUp)));
  const arcRad = Math.acos(dot);
  return { distanceKm: arcRad * LUNAR_RADIUS_KM };
}

/**
 * Extracts latitude (-90..+90) and longitude (-180..+180) in degrees
 * matching equirectangular Moon texture (0° longitude at +Z center).
 */
export function getLatLonFromQuaternion(q: THREE.Quaternion): {
  latDeg: number;
  lonDeg: number;
  up: THREE.Vector3;
} {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q).normalize();
  const latRad = Math.asin(Math.max(-1, Math.min(1, up.y)));
  const lonRad = Math.atan2(up.x, up.z);
  return {
    latDeg: (latRad * 180) / Math.PI,
    lonDeg: (lonRad * 180) / Math.PI,
    up,
  };
}

/**
 * Scales angular rover speed smoothly with camera altitude above unit sphere
 * so close-up crater driving is controllable while full-globe travel feels responsive.
 */
export function computeZoomScaledSpeed(cameraDistance: number): number {
  const altitude = Math.max(0.06, cameraDistance - 1.0);
  return Math.max(0.012, Math.min(0.45, altitude * 0.19));
}

export function clampCameraDistance(distance: number, minDist = 1.08, maxDist = 5.2): number {
  if (!Number.isFinite(distance)) return 3.1;
  return Math.max(minDist, Math.min(maxDist, distance));
}
