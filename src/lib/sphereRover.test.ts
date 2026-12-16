import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  LUNAR_RADIUS_KM,
  clampCameraDistance,
  computeZoomScaledSpeed,
  getLatLonFromQuaternion,
  quaternionFromSurfacePoint,
  stepRoverQuaternion,
} from './sphereRover.ts';

test('drives smoothly straight across the South Pole without gimbal lock or heading flip', () => {
  // Start just north of South Pole at -85° latitude on 0° meridian
  const latRad = (-85 * Math.PI) / 180;
  const startPt = new THREE.Vector3(
    0,
    Math.sin(latRad),
    Math.cos(latRad)
  );
  const q = quaternionFromSurfacePoint(startPt);

  // Turn 180° around local Y so rover faces South (toward -Y South Pole)
  stepRoverQuaternion(q, 0, 1, 0, Math.PI, 1.0);

  let totalDist = 0;
  const steps = 40;
  const dt = 0.05;
  const angSpeed = 0.1; // total arc = 40 * 0.05 * 0.1 = 0.2 rad (~11.46°, crosses from -85° across -90° to ~-83.5° on far side!)

  for (let i = 0; i < steps; i++) {
    const res = stepRoverQuaternion(q, 1, 0, angSpeed, 1, dt);
    totalDist += res.distanceKm;
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    assert.ok(Math.abs(up.length() - 1) < 1e-6);
  }

  // Verify great-circle distance matches 0.2 * 1737.4 km
  const expectedKm = 0.2 * LUNAR_RADIUS_KM;
  assert.ok(Math.abs(totalDist - expectedKm) < 1e-3);

  // Verify rover crossed over the South Pole onto the opposite meridian (~±180° longitude)
  const { latDeg, lonDeg } = getLatLonFromQuaternion(q);
  assert.ok(latDeg > -85 && latDeg < -82);
  assert.ok(Math.abs(Math.abs(lonDeg) - 180) < 2);
});

test('drives smoothly across the North Pole as well', () => {
  const latRad = (86 * Math.PI) / 180;
  const startPt = new THREE.Vector3(0, Math.sin(latRad), Math.cos(latRad));
  const q = quaternionFromSurfacePoint(startPt); // default heading faces North

  let totalDist = 0;
  for (let i = 0; i < 20; i++) {
    totalDist += stepRoverQuaternion(q, 1, 0, 0.15, 1, 0.05).distanceKm;
  }
  // Total arc = 0.15 rad (~8.59°), crossing +90° to ~+85.4° on far meridian
  const { latDeg, lonDeg } = getLatLonFromQuaternion(q);
  assert.ok(latDeg > 84 && latDeg < 87);
  assert.ok(Math.abs(Math.abs(lonDeg) - 180) < 2);
  assert.ok(Math.abs(totalDist - 0.15 * LUNAR_RADIUS_KM) < 1e-3);
});

test('zoom clamping prevents camera from entering sphere and speed scales with zoom', () => {
  assert.equal(clampCameraDistance(0.5), 1.08);
  assert.equal(clampCameraDistance(1.0), 1.08);
  assert.equal(clampCameraDistance(9.0), 5.2);
  assert.equal(clampCameraDistance(Number.NaN), 3.1);

  const closeSpeed = computeZoomScaledSpeed(1.08);
  const farSpeed = computeZoomScaledSpeed(3.5);
  assert.ok(closeSpeed < farSpeed);
  assert.ok(closeSpeed >= 0.012);
});

test('reverse and combined turn+drive steps preserve unit sphere normal and distance', () => {
  const q = quaternionFromSurfacePoint(new THREE.Vector3(0, 0, 1));
  let total = 0;
  for (let i = 0; i < 30; i++) {
    total += stepRoverQuaternion(q, -1, 1, 0.08, 1.2, 0.05).distanceKm;
  }
  const { latDeg, up } = getLatLonFromQuaternion(q);
  assert.ok(Math.abs(up.length() - 1) < 1e-6);
  assert.ok(total > 0);
  assert.ok(latDeg < 0); // reverse from 0° facing north goes south
});

