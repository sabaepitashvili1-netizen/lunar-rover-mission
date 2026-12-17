import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDeterministicReport,
  clearMissionReports,
  computeHonestVerdict,
  createReportRecord,
  HISTORY_STORAGE_KEY,
  loadMissionReports,
  MAX_SAVED_REPORTS,
  saveMissionReport,
  STATISTICAL_ROCKS_NOTE,
} from './missionHistory.ts';
import type { MissionRunLog } from '../types/mission.ts';

function makeRunLog(overrides: Partial<MissionRunLog> = {}): MissionRunLog {
  return {
    taskText: 'წადი ბორცვთან',
    siteLabel: 'Site01 სამხრეთ პოლუსი',
    outcome: 'completed',
    planDistanceKm: 1.25,
    actualDistanceKm: 1.32,
    planMaxSlopeDeg: 14.0,
    actualMaxSlopeDeg: 16.5,
    maxSlopeLimitDeg: 20,
    elapsedSec: 28.4,
    collisions: 0,
    replans: 1,
    rocksAvoided: 3,
    craterRimsAvoided: 2,
    planPath: [
      { x: 1, y: 1 },
      { x: 4, y: 4 },
    ],
    actualPath: [
      { x: 1, y: 1 },
      { x: 2, y: 3 },
      { x: 4, y: 4 },
    ],
    gridSize: 10,
    cellMeters: 80,
    heights: new Array(100).fill(0),
    goalCell: { x: 4, y: 4 },
    events: [{ tSec: 0, kind: 'start', messageKa: 'მისია დაიწყო' }],
    ...overrides,
  };
}

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test('computeHonestVerdict never claims clean success when collisions > 0 or mission stopped/failed', () => {
  const clean = computeHonestVerdict(makeRunLog({ outcome: 'completed', collisions: 0 }));
  assert.equal(clean.verdictKind, 'safe_success');
  assert.match(clean.verdictTitle, /უსაფრთხოდ/);

  const collided = computeHonestVerdict(makeRunLog({ outcome: 'completed', collisions: 2 }));
  assert.equal(collided.verdictKind, 'completed_with_collisions');
  assert.match(collided.verdictTitle, /შეჯახებებით/);

  const stopped = computeHonestVerdict(makeRunLog({ outcome: 'stopped', collisions: 0 }));
  assert.equal(stopped.verdictKind, 'stopped_by_user');
  assert.match(stopped.verdictTitle, /შეწყვეტილია/);

  const failed = computeHonestVerdict(makeRunLog({ outcome: 'failed', collisions: 1 }));
  assert.equal(failed.verdictKind, 'failed_safety');
  assert.match(failed.verdictTitle, /ვერ შესრულდა/);
});

test('buildDeterministicReport preserves exact telemetry numbers and statistical rocks disclosure', () => {
  const log = makeRunLog({
    collisions: 3,
    replans: 2,
    rocksAvoided: 5,
    craterRimsAvoided: 4,
    actualDistanceKm: 1.48,
  });
  const report = buildDeterministicReport(log, 'კავშირის შეფერხება');
  assert.equal(report.verdictKind, 'completed_with_collisions');
  assert.equal(report.statisticalRocksNote, STATISTICAL_ROCKS_NOTE);
  assert.match(report.whatWentWrong, /3 შეჯახება/);
  assert.match(report.agentReportText, /1\.48/);
  assert.match(report.agentReportText, /ქვები=5/);
  assert.match(report.agentReportText, /კრატერის კიდეები=4/);
});

test('saveMissionReport retains at most 10 reports in localStorage order and clearMissionReports removes them', () => {
  const storage = makeMemoryStorage();
  for (let i = 1; i <= 12; i++) {
    const rec = createReportRecord({
      runLog: makeRunLog({ taskText: `დავალება #${i}` }),
      aiGenerated: false,
    });
    saveMissionReport(rec, storage);
  }

  const loaded = loadMissionReports(storage);
  assert.equal(loaded.length, MAX_SAVED_REPORTS);
  assert.equal(loaded[0].runLog.taskText, 'დავალება #12');
  assert.equal(loaded[9].runLog.taskText, 'დავალება #3');
  assert.ok(storage.getItem(HISTORY_STORAGE_KEY));

  clearMissionReports(storage);
  assert.deepEqual(loadMissionReports(storage), []);
});

test('buildDeterministicReport lists captured photos with triggers and simulation honesty caption', () => {
  const log = makeRunLog({
    missionId: 'mis_photo_rep',
    photosCount: 2,
    photos: [
      {
        id: 'ph_1',
        sequence: 1,
        timeUtc: '2026-12-17 08:10:00 UTC',
        latDeg: -89.45,
        lonDeg: -137.3,
        heightMeters: -1200,
        slopeDeg: 4.2,
        trigger: 'scheduled',
        label: 'კრატერის კიდე',
      },
      {
        id: 'ph_2',
        sequence: 2,
        timeUtc: '2026-12-17 08:12:00 UTC',
        latDeg: -89.452,
        lonDeg: -137.304,
        heightMeters: -1198,
        slopeDeg: 7.0,
        trigger: 'manual',
        label: 'ბორცვი',
      },
    ],
  });
  const rec = createReportRecord({ runLog: log, aiGenerated: false });
  assert.equal(rec.photosCount, 2);
  assert.equal(rec.missionId, 'mis_photo_rep');
  assert.match(rec.agentReportText, /ფოტოები: 2 კადრი/);
  assert.match(rec.agentReportText, /კრატერის კიდე/);
  assert.match(rec.agentReportText, /სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო/);
});

test('buildDeterministicReport includes visitedOrder, returnToStart, and per-leg statuses when interrupted', () => {
  const log = makeRunLog({
    visitedOrder: ['A', 'B', 'C'],
    returnToStart: true,
    legs: [
      {
        legIndex: 0,
        fromLetter: 'A',
        toLetter: 'B',
        fromLabel: 'სტარტი',
        toLabel: 'ბორცვი B',
        colorHex: '#5FD0C5',
        status: 'completed',
        plannedDistanceKm: 0.4,
        actualDistanceKm: 0.42,
        plannedMaxSlopeDeg: 10,
        actualMaxSlopeDeg: 11.5,
        elapsedSec: 12,
        collisions: 0,
        replans: 0,
        photosCount: 1,
      },
      {
        legIndex: 1,
        fromLetter: 'B',
        toLetter: 'C',
        fromLabel: 'ბორცვი B',
        toLabel: 'კრატერი C',
        colorHex: '#F2A541',
        status: 'skipped',
        failureReason: 'მომხმარებელმა გამოტოვა ეტაპი',
        plannedDistanceKm: 0.6,
        actualDistanceKm: 0.25,
        plannedMaxSlopeDeg: 16,
        actualMaxSlopeDeg: 14.2,
        elapsedSec: 8.5,
        collisions: 0,
        replans: 1,
        photosCount: 0,
      },
    ],
  });

  const rec = createReportRecord({ runLog: log, aiGenerated: false });
  assert.match(rec.whatWentWrong, /B→C \(გამოტოვებული: მომხმარებელმა გამოტოვა ეტაპი\)/);
  assert.match(rec.agentReportText, /მონახულებული წერტილები: A → B → C \(საწყისთან დაბრუნებით\)/);
  assert.match(rec.agentReportText, /მარშრუტის ეტაპები \(2\):/);
});


