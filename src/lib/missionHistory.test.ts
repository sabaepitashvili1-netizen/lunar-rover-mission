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
