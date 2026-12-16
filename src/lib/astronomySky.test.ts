import assert from 'node:assert/strict';
import test from 'node:test';
import * as Astronomy from 'astronomy-engine';
import {
  CALIBRATION_STARS,
  computeSkyEphemeris,
  eqjFromMoonFixed,
  localSurfaceFromMoonFixed,
  moonFixedFromLocalSurface,
  starmapUvFromEqj,
} from './astronomySky.ts';

test('Calibration stars (Sirius, Polaris, Orion Belt) map cleanly to J2000 starmap UVs', () => {
  const byId = new Map(CALIBRATION_STARS.map((s) => [s.id, s]));

  const sirius = byId.get('sirius');
  assert.ok(sirius);
  const sUv = starmapUvFromEqj(sirius.eqj);
  // RA ~6.75h -> u = 0.5 - 6.75/24 = 0.21875; Dec -16.72 -> v ~ 0.407
  assert.ok(Math.abs(sUv.u - 0.2187) < 0.01);
  assert.ok(Math.abs(sUv.v - 0.407) < 0.01);

  const polaris = byId.get('polaris');
  assert.ok(polaris);
  const pUv = starmapUvFromEqj(polaris.eqj);
  // Dec +89.26 -> near top edge (v ~ 0.996)
  assert.ok(pUv.v > 0.99 && pUv.v <= 1.0);

  for (const beltId of ['mintaka', 'alnilam', 'alnitak']) {
    const star = byId.get(beltId);
    assert.ok(star);
    const uv = starmapUvFromEqj(star.eqj);
    // Orion belt ~RA 5.5-5.7h, Dec 0..-2 deg
    assert.ok(uv.u > 0.25 && uv.u < 0.28);
    assert.ok(uv.v > 0.48 && uv.v < 0.505);
  }
});

test('Full Moon lights Near Side center; New Moon lights Far Side', () => {
  // Real full moon on 2025-03-14 and new moon on 2025-03-29
  const fullMoonTime = Astronomy.SearchMoonPhase(180, new Date('2025-03-01T00:00:00Z'), 35);
  assert.ok(fullMoonTime);
  const fullEphem = computeSkyEphemeris(fullMoonTime.date.getTime(), 0, 0);
  // Sun shines directly onto Near Side center (seleno lon near 0 deg, Earth phase ~ 0%)
  assert.ok(
    Math.abs(fullEphem.sun.selenoLonDeg) < 10,
    `Expected Full Moon Sun selenoLon near 0 deg, got ${fullEphem.sun.selenoLonDeg}`
  );
  assert.ok(
    Math.abs(fullEphem.sun.selenoLatDeg) < 4,
    `Expected Full Moon Sun selenoLat near 0 deg, got ${fullEphem.sun.selenoLatDeg}`
  );
  assert.ok(
    fullEphem.earth.phaseFraction < 0.05,
    `Expected dark Earth during Full Moon, got ${fullEphem.earth.phaseFraction}`
  );

  const newMoonTime = Astronomy.SearchMoonPhase(0, new Date('2025-03-15T00:00:00Z'), 35);
  assert.ok(newMoonTime);
  const newEphem = computeSkyEphemeris(newMoonTime.date.getTime(), 0, 0);
  // Sun shines onto Far Side center (|seleno lon| near 180 deg, Earth phase ~ 100%)
  assert.ok(
    Math.abs(newEphem.sun.selenoLonDeg) > 170,
    `Expected New Moon Sun selenoLon near +/-180 deg, got ${newEphem.sun.selenoLonDeg}`
  );
  assert.ok(
    newEphem.earth.phaseFraction > 0.95,
    `Expected Full Earth during New Moon, got ${newEphem.earth.phaseFraction}`
  );
});

test('Near lunar South Pole Sun stays within a few degrees of horizon and Earth hangs near horizon', () => {
  const sampleDates = [
    Date.UTC(2025, 2, 14, 12, 0, 0),
    Date.UTC(2025, 6, 20, 12, 0, 0),
    Date.UTC(2026, 11, 16, 8, 53, 53),
  ];

  for (const ts of sampleDates) {
    const spPole = computeSkyEphemeris(ts, -90, 0);
    const site01 = computeSkyEphemeris(ts, -89.45, -137.3);

    // Moon axial obliquity to ecliptic is ~1.54 deg, so at the South Pole Sun stays within ~2 deg of horizon
    assert.ok(
      Math.abs(spPole.sun.altitudeDeg) <= 2.5,
      `South Pole Sun altitude ${spPole.sun.altitudeDeg}° out of range`
    );
    assert.ok(
      Math.abs(site01.sun.altitudeDeg) <= 3.0,
      `Site01 Sun altitude ${site01.sun.altitudeDeg}° out of range`
    );

    // Earth stays within optical libration bounds (+/- ~7.5 deg) near horizon at the South Pole
    assert.ok(
      Math.abs(spPole.earth.altitudeDeg) <= 8.5,
      `South Pole Earth altitude ${spPole.earth.altitudeDeg}° out of range`
    );
    assert.ok(
      Math.abs(site01.earth.altitudeDeg) <= 9.0,
      `Site01 Earth altitude ${site01.earth.altitudeDeg}° out of range`
    );

    // Real angular sizes from the Moon: Sun ~0.53 deg, Earth ~1.9 deg
    assert.ok(
      spPole.sun.angularDiameterDeg > 0.5 && spPole.sun.angularDiameterDeg < 0.56,
      `Unexpected Sun angular size ${spPole.sun.angularDiameterDeg}°`
    );
    assert.ok(
      spPole.earth.angularDiameterDeg > 1.75 && spPole.earth.angularDiameterDeg < 2.1,
      `Unexpected Earth angular size ${spPole.earth.angularDiameterDeg}°`
    );

    // Verify all 5 visible planets are computed cleanly
    assert.equal(site01.planets.length, 5);
    for (const p of site01.planets) {
      assert.ok(Number.isFinite(p.mag));
      assert.ok(Number.isFinite(p.altitudeDeg) && Number.isFinite(p.azimuthDeg));
    }
  }
});

test('Local ENU <-> Moon-fixed <-> EQJ transforms are orthonormal inverses', () => {
  const ephem = computeSkyEphemeris(Date.UTC(2026, 5, 10, 14, 0, 0), -43.3, -11.2);
  const sampleLocal = { x: 0.31, y: 0.72, z: -0.62 };
  const moonVec = moonFixedFromLocalSurface(sampleLocal, -43.3, -11.2);
  const roundTripLocal = localSurfaceFromMoonFixed(moonVec, -43.3, -11.2);
  assert.ok(Math.abs(roundTripLocal.x - sampleLocal.x) < 1e-9);
  assert.ok(Math.abs(roundTripLocal.y - sampleLocal.y) < 1e-9);
  assert.ok(Math.abs(roundTripLocal.z - sampleLocal.z) < 1e-9);

  const eqj = eqjFromMoonFixed(moonVec, ephem.frame);
  const eqjLen = Math.hypot(eqj.x, eqj.y, eqj.z);
  const origLen = Math.hypot(sampleLocal.x, sampleLocal.y, sampleLocal.z);
  assert.ok(Math.abs(eqjLen - origLen) < 1e-9);
});
