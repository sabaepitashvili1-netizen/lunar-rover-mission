import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import {
  buildMissionExportFilename,
  buildMissionZipBlob,
  buildPrintableReportHtml,
  buildSanitizedMissionJson,
  buildTrackCsv,
} from './missionExport.ts';
import { createReportRecord } from './missionHistory.ts';
import {
  estimateMissionStorageQuota,
  MissionStorageError,
  openMissionDatabase,
  PHOTO_HONESTY_CAPTION,
  type MissionFolderRecord,
} from './missionStore.ts';
import { buildPhotoSidecar, getPhotoCaptureResolution } from './photoCapture.ts';
import type { MissionRunLog, StoredMissionPhoto, TrackSampleRow } from '../types/mission.ts';

function makeSamplePhoto(missionId: string, seq: number): StoredMissionPhoto {
  const photoId = `photo_${String(seq).padStart(3, '0')}`;
  const sidecar = buildPhotoSidecar(
    photoId,
    {
      missionId,
      sequence: seq,
      siteLabel: 'Site01 სამხრეთ პოლუსი',
      simTimeMs: Date.UTC(2026, 11, 17, 8, 0, seq),
      latDeg: -89.45 - seq * 0.0005,
      lonDeg: -137.3 + seq * 0.0008,
      heightMeters: -1240 + seq * 0.4,
      headingDeg: (seq * 11) % 360,
      pitchDeg: 1.5,
      rollDeg: -0.8,
      slopeDeg: 4.2 + (seq % 6),
      sunElevationDeg: 9.4,
      trigger: seq % 3 === 0 ? 'scheduled' : 'manual',
      label: `კადრი #${seq}`,
      inSite5m: true,
      inSouthPole80m: false,
      illustrativeDetailEnabled: true,
    },
    1920,
    1080
  );

  // Minimal valid PNG header bytes for fast offline ZIP testing
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, seq & 0xff]);
  return {
    id: `${missionId}:${photoId}`,
    missionId,
    sidecar,
    imageBlob: new Blob([pngBytes], { type: 'image/png' }),
  };
}

function makeFolder(missionId: string, photos: StoredMissionPhoto[]): MissionFolderRecord {
  const summaries = photos.map((p) => ({
    id: p.id,
    sequence: p.sidecar.sequence,
    timeUtc: p.sidecar.timeUtc,
    latDeg: p.sidecar.latDeg,
    lonDeg: p.sidecar.lonDeg,
    heightMeters: p.sidecar.heightMeters,
    slopeDeg: p.sidecar.slopeDeg,
    trigger: p.sidecar.trigger,
    label: p.sidecar.label,
  }));

  const trackSamples: TrackSampleRow[] = photos.map((p, idx) => ({
    timeUtc: p.sidecar.timeUtc,
    elapsedSec: idx * 2,
    latDeg: p.sidecar.latDeg,
    lonDeg: p.sidecar.lonDeg,
    heightMeters: p.sidecar.heightMeters,
    slopeDeg: p.sidecar.slopeDeg,
    speedMps: 2.1,
    headingDeg: p.sidecar.headingDeg,
  }));

  const runLog: MissionRunLog = {
    missionId,
    taskText: 'ბორცვთან მისვლა და კრატერების გადაღება',
    siteLabel: 'Site01 სამხრეთ პოლუსი',
    outcome: 'completed',
    planDistanceKm: 0.45,
    actualDistanceKm: 0.49,
    planMaxSlopeDeg: 11.2,
    actualMaxSlopeDeg: 13.8,
    maxSlopeLimitDeg: 22,
    elapsedSec: 64,
    collisions: 0,
    replans: 1,
    rocksAvoided: 4,
    craterRimsAvoided: 2,
    photosCount: summaries.length,
    photos: summaries,
    trackSamples,
    planPath: [{ x: 10, y: 10 }, { x: 14, y: 14 }],
    actualPath: [{ x: 10, y: 10 }, { x: 12, y: 13 }, { x: 14, y: 14 }],
    gridSize: 25,
    cellMeters: 5,
    heights: [0, 1, 2],
    goalCell: { x: 14, y: 14 },
    events: [{ tSec: 0, kind: 'start', messageKa: 'სვლა დაიწყო' }],
  };

  const report = createReportRecord({ runLog, aiGenerated: false });
  return {
    id: missionId,
    createdAtIso: '2026-12-17T08:00:00.000Z',
    updatedAtIso: '2026-12-17T08:05:00.000Z',
    siteLabel: runLog.siteLabel,
    taskText: runLog.taskText,
    report,
    trackSamples,
    photoSummaries: summaries,
    photoCount: summaries.length,
  };
}

test('getPhotoCaptureResolution uses 1920x1080 on desktop and 1280x720 on mobile/low quality', () => {
  assert.deepEqual(getPhotoCaptureResolution(1440, 'high'), { width: 1920, height: 1080 });
  assert.deepEqual(getPhotoCaptureResolution(375, 'high'), { width: 1280, height: 720 });
  assert.deepEqual(getPhotoCaptureResolution(1440, 'low'), { width: 1280, height: 720 });
});

test('buildTrackCsv, sanitized mission.json, and report.html preserve telemetry without personal data', () => {
  const photos = [makeSamplePhoto('mis_clean_1', 1)];
  const folder = makeFolder('mis_clean_1', photos);

  const csv = buildTrackCsv(folder.trackSamples);
  assert.ok(csv.startsWith('time,lat,lon,height,slope,speed\n'));
  assert.match(csv, /-89\.450500,-137\.299200/);

  const missionJson = buildSanitizedMissionJson(folder, photos);
  const parsed = JSON.parse(missionJson) as Record<string, unknown>;
  assert.equal(parsed.missionId, 'mis_clean_1');
  assert.ok(!/GEMINI_API_KEY|@gmail\.com|\/Users\//i.test(missionJson));

  const html = buildPrintableReportHtml(folder, photos);
  assert.ok(html.includes(PHOTO_HONESTY_CAPTION));
  assert.ok(html.includes('Site01 სამხრეთ პოლუსი'));
});

test('buildMissionZipBlob packages 32 photos (30+) with valid mission.json, report.html, track.csv, and sidecars', async () => {
  const missionId = 'mis_32_photos';
  const photos = Array.from({ length: 32 }, (_, idx) => makeSamplePhoto(missionId, idx + 1));
  const folder = makeFolder(missionId, photos);

  const { filename, blob } = await buildMissionZipBlob(folder, photos);
  assert.equal(filename, buildMissionExportFilename(missionId, folder.createdAtIso));
  assert.equal(filename, 'mission_mis_32_photos_2026-12-17.zip');

  const buf = new Uint8Array(await blob.arrayBuffer());
  const parsedZip = await JSZip.loadAsync(buf);

  assert.ok(parsedZip.file('mission.json'));
  assert.ok(parsedZip.file('report.html'));
  assert.ok(parsedZip.file('track.csv'));

  const missionJsonText = await parsedZip.file('mission.json')!.async('string');
  const missionObj = JSON.parse(missionJsonText) as { photos: Array<{ id: string }> };
  assert.equal(missionObj.photos.length, 32);

  for (let i = 1; i <= 32; i++) {
    const pid = `photo_${String(i).padStart(3, '0')}`;
    const pngEntry = parsedZip.file(`photos/${pid}.png`);
    const jsonEntry = parsedZip.file(`photos/${pid}.json`);
    assert.ok(pngEntry, `Missing PNG for ${pid}`);
    assert.ok(jsonEntry, `Missing JSON sidecar for ${pid}`);

    const sidecar = JSON.parse(await jsonEntry!.async('string')) as {
      id: string;
      honestyNotice: string;
      camera: { width: number; height: number; fovDeg: number };
      dataProducts: string[];
    };
    assert.equal(sidecar.id, pid);
    assert.equal(sidecar.honestyNotice, PHOTO_HONESTY_CAPTION);
    assert.equal(sidecar.camera.width, 1920);
    assert.equal(sidecar.camera.height, 1080);
    assert.ok(sidecar.dataProducts.length >= 2);
  }
});

test('missionStore handles missing IndexedDB and QuotaExceededError cleanly in Georgian', async () => {
  await assert.rejects(
    () => openMissionDatabase(null),
    (err: unknown) =>
      err instanceof MissionStorageError &&
      err.code === 'UNAVAILABLE' &&
      err.message.includes('IndexedDB')
  );

  const fakeQuotaFactory = {
    open() {
      const req: Record<string, unknown> = {
        error: { name: 'QuotaExceededError', message: 'Quota exceeded' },
      };
      queueMicrotask(() => {
        if (typeof req.onerror === 'function') req.onerror();
      });
      return req;
    },
  } as unknown as IDBFactory;

  await assert.rejects(
    () => openMissionDatabase(fakeQuotaFactory),
    (err: unknown) =>
      err instanceof MissionStorageError &&
      err.code === 'QUOTA_EXCEEDED' &&
      err.message.includes('ZIP')
  );

  const quota = await estimateMissionStorageQuota();
  assert.equal(typeof quota.supported, 'boolean');
});

test('mission.json and report.html export multi-waypoint visitedOrder and per-leg table cleanly', () => {
  const photos = [makeSamplePhoto('mis_multi_export', 1)];
  const folder = makeFolder('mis_multi_export', photos);
  folder.visitedOrder = ['A', 'B', 'A'];
  folder.returnToStart = true;
  folder.legs = [
    {
      legIndex: 0,
      fromLetter: 'A',
      toLetter: 'B',
      fromLabel: 'სტარტი',
      toLabel: 'B კრატერი',
      colorHex: '#5FD0C5',
      status: 'completed',
      plannedDistanceKm: 0.35,
      actualDistanceKm: 0.37,
      plannedMaxSlopeDeg: 9.5,
      actualMaxSlopeDeg: 10.2,
      elapsedSec: 21.4,
      collisions: 0,
      replans: 0,
      photosCount: 1,
    },
    {
      legIndex: 1,
      fromLetter: 'B',
      toLetter: 'A',
      fromLabel: 'B კრატერი',
      toLabel: 'სტარტი',
      colorHex: '#F2A541',
      status: 'completed',
      plannedDistanceKm: 0.35,
      actualDistanceKm: 0.36,
      plannedMaxSlopeDeg: 9.5,
      actualMaxSlopeDeg: 9.8,
      elapsedSec: 19.6,
      collisions: 0,
      replans: 0,
      photosCount: 0,
    },
  ];

  const json = JSON.parse(buildSanitizedMissionJson(folder, photos)) as {
    visitedOrder?: string[];
    returnToStart?: boolean;
    legs?: Array<{ fromLetter: string; toLetter: string }>;
  };
  assert.deepEqual(json.visitedOrder, ['A', 'B', 'A']);
  assert.equal(json.returnToStart, true);
  assert.equal(json.legs?.length, 2);

  const html = buildPrintableReportHtml(folder, photos);
  assert.match(html, /ეტაპების ცხრილი \(2\)/);
  assert.match(html, /მონახულებული წერტილები: A → B → A/);
  assert.match(html, /A → B/);
  assert.match(html, /B → A/);
});

