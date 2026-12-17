import JSZip from 'jszip';
import type {
  MissionReportRecord,
  StoredMissionPhoto,
  TrackSampleRow,
} from '../types/mission.ts';
import type { MissionFolderRecord } from './missionStore.ts';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeIdForFilename(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_');
  return cleaned.slice(0, 48) || 'mission';
}

export function buildMissionExportFilename(missionId: string, createdAtIso: string): string {
  const safeId = sanitizeIdForFilename(missionId);
  const datePart = /^\d{4}-\d{2}-\d{2}/.test(createdAtIso)
    ? createdAtIso.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  return `mission_${safeId}_${datePart}.zip`;
}

export function buildTrackCsv(samples: ReadonlyArray<TrackSampleRow>): string {
  const header = 'time,lat,lon,height,slope,speed';
  if (!samples || samples.length === 0) return `${header}\n`;
  const rows = samples.map((s) =>
    [
      s.timeUtc,
      s.latDeg.toFixed(6),
      s.lonDeg.toFixed(6),
      s.heightMeters.toFixed(2),
      s.slopeDeg.toFixed(2),
      s.speedMps.toFixed(2),
    ].join(',')
  );
  return `${header}\n${rows.join('\n')}\n`;
}

export function buildSanitizedMissionJson(
  folder: MissionFolderRecord,
  photos: ReadonlyArray<StoredMissionPhoto>
): string {
  const reportCopy: MissionReportRecord | null = folder.report
    ? {
        ...folder.report,
        runLog: {
          ...folder.report.runLog,
          // Keep full telemetry, drop dense height array copy if empty/unneeded or keep compact
          trackSamples: undefined,
        },
        trackSamples: undefined,
      }
    : null;

  const legs = folder.legs ?? folder.report?.runLog.legs;
  const waypoints = folder.waypoints ?? folder.report?.runLog.waypoints;
  const visitedOrder = folder.visitedOrder ?? folder.report?.runLog.visitedOrder;
  const returnToStart = folder.returnToStart ?? folder.report?.runLog.returnToStart;

  const payload = {
    schemaVersion: 1,
    missionId: folder.id,
    createdAtIso: folder.createdAtIso,
    updatedAtIso: folder.updatedAtIso,
    siteLabel: folder.siteLabel,
    taskText: folder.taskText,
    honestyDisclaimer:
      'სიმულაციის ფაილები: 3D სცენის კადრები და ტელემეტრია ეფუძნება NASA LRO LOLA DEM-ს, ხოლო ქვები სტატისტიკურია. პირადი მონაცემები არ შედის.',
    waypoints,
    legs,
    visitedOrder,
    returnToStart,
    report: reportCopy,
    photos: photos.map((p) => p.sidecar),
    trackSampleCount: folder.trackSamples.length,
  };
  return JSON.stringify(payload, null, 2);
}

export function buildPrintableReportHtml(
  folder: MissionFolderRecord,
  photos: ReadonlyArray<StoredMissionPhoto>
): string {
  const rep = folder.report;
  const rl = rep?.runLog;
  const verdict = rep?.verdictTitle || 'მისიის ჩანაწერი';
  const task = folder.taskText || rl?.taskText || '—';
  const site = folder.siteLabel || rl?.siteLabel || '—';

  const legs = folder.legs ?? rl?.legs ?? [];
  const visitedOrder = folder.visitedOrder ?? rl?.visitedOrder ?? [];
  const legRows = legs
    .map((l) => {
      const statusKa =
        l.status === 'completed'
          ? 'დასრულებული'
          : l.status === 'skipped'
            ? 'გამოტოვებული'
            : l.status === 'stopped'
              ? 'შეჩერებული'
              : l.status === 'failed'
                ? 'შეჩერდა (რისკი)'
                : l.status === 'active'
                  ? 'მიმდინარე'
                  : 'მოლოდინში';
      return `<tr>
        <td style="font-family:monospace;">${escapeHtml(l.fromLetter)} → ${escapeHtml(l.toLetter)}</td>
        <td>${escapeHtml(statusKa)}</td>
        <td style="font-family:monospace;">${l.plannedDistanceKm.toFixed(2)} / ${l.actualDistanceKm.toFixed(2)} კმ</td>
        <td style="font-family:monospace;">${l.plannedMaxSlopeDeg.toFixed(1)}° / ${l.actualMaxSlopeDeg.toFixed(1)}°</td>
        <td style="font-family:monospace;">${l.collisions} / ${l.replans}</td>
        <td style="font-family:monospace;">${l.elapsedSec.toFixed(1)} წმ</td>
      </tr>`;
    })
    .join('\n');

  const photosRows = photos
    .map((p) => {
      const sc = p.sidecar;
      const thumbImg = p.thumbnailDataUrl
        ? `<img src="${escapeHtml(p.thumbnailDataUrl)}" alt="${escapeHtml(sc.label)}" style="width:180px;height:101px;object-fit:cover;border:1px solid #334155;" />`
        : `<span style="font-family:monospace;">photos/${escapeHtml(sc.id)}.png</span>`;
      return `<tr>
        <td>${sc.sequence}</td>
        <td>${thumbImg}</td>
        <td style="font-family:monospace;">${escapeHtml(sc.timeUtc)}</td>
        <td style="font-family:monospace;">${sc.latDeg.toFixed(4)}°, ${sc.lonDeg.toFixed(4)}°</td>
        <td style="font-family:monospace;">${sc.heightMeters.toFixed(1)} m / ${sc.slopeDeg.toFixed(1)}°</td>
        <td>${escapeHtml(sc.label)} (${escapeHtml(sc.trigger)})</td>
      </tr>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="ka">
<head>
  <meta charset="utf-8" />
  <title>Lunar Rover Mission — ${escapeHtml(folder.id)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #070b14; color: #e8eef5; margin: 0; padding: 28px; line-height: 1.5; }
    .wrap { max-width: 960px; margin: 0 auto; border: 1px solid #2b3446; padding: 24px; background: #05070d; }
    h1 { font-size: 22px; margin: 0 0 6px; }
    h2 { font-size: 15px; margin: 22px 0 10px; color: #f2a541; border-bottom: 1px solid #2b3446; padding-bottom: 4px; }
    .meta { font-family: monospace; font-size: 12px; color: #94a3b8; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-top: 14px; }
    .cell { border: 1px solid #2b3446; padding: 10px; }
    .cell span { display: block; font-size: 11px; color: #94a3b8; }
    .cell strong { font-family: monospace; font-size: 14px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
    th, td { border: 1px solid #2b3446; padding: 8px; text-align: left; vertical-align: top; }
    th { color: #94a3b8; font-weight: 600; }
    .notice { margin-top: 18px; border: 1px solid #f2a541; padding: 10px 12px; font-size: 12px; color: #e8eef5; }
    @media print { body { background: #fff; color: #111; } .wrap { background: #fff; border-color: #ccc; } .cell, th, td { border-color: #ccc; } }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="meta">MISSION ID: ${escapeHtml(folder.id)} · ${escapeHtml(folder.createdAtIso)} · ${escapeHtml(site)}</div>
    <h1>${escapeHtml(verdict)}</h1>
    <p>დავალება: «${escapeHtml(task)}»</p>
    ${
      rl
        ? `<div class="grid">
      <div class="cell"><span>გეგმური / ფაქტ. მანძილი</span><strong>${rl.planDistanceKm.toFixed(2)} / ${rl.actualDistanceKm.toFixed(2)} კმ</strong></div>
      <div class="cell"><span>მაქს. დახრა (ზღვარი)</span><strong>${rl.actualMaxSlopeDeg.toFixed(1)}° (${rl.maxSlopeLimitDeg}°)</strong></div>
      <div class="cell"><span>შეჯახებები / გადაგეგმვა</span><strong>${rl.collisions} / ${rl.replans}</strong></div>
      <div class="cell"><span>არიდებული ქვა / კრატერი</span><strong>${rl.rocksAvoided} / ${rl.craterRimsAvoided}</strong></div>
      <div class="cell"><span>დრო</span><strong>${rl.elapsedSec.toFixed(1)} წმ</strong></div>
      <div class="cell"><span>გადაღებული კადრები</span><strong>${photos.length}</strong></div>
    </div>`
        : ''
    }
    ${
      legs.length > 0
        ? `<h2>ეტაპების ცხრილი (${legs.length})</h2>
    ${
      visitedOrder.length > 0
        ? `<p style="font-family:monospace;font-size:12px;color:#5fd0c5;">მონახულებული წერტილები: ${escapeHtml(visitedOrder.join(' → '))}</p>`
        : ''
    }
    <table>
      <thead>
        <tr><th>ეტაპი</th><th>სტატუსი</th><th>გეგმ. / ფაქტ. კმ</th><th>მაქს. დახრა</th><th>შეჯახება / გადაგეგმვა</th><th>დრო</th></tr>
      </thead>
      <tbody>${legRows}</tbody>
    </table>`
        : ''
    }
    ${
      rep
        ? `<h2>ანგარიში და ანალიზი</h2>
    <p style="white-space:pre-line;font-size:13px;">${escapeHtml(rep.agentReportText)}</p>
    <p style="font-size:12px;color:#cbd5e1;"><strong>რა წავიდა არასწორად:</strong> ${escapeHtml(rep.whatWentWrong)}</p>`
        : ''
    }
    <h2>როვერის კამერის ფოტოები (${photos.length})</h2>
    ${
      photos.length === 0
        ? '<p style="font-size:12px;color:#94a3b8;">ამ მისიაში ფოტო არ გადაღებულა.</p>'
        : `<table>
      <thead>
        <tr><th>#</th><th>კადრი</th><th>UTC დრო</th><th>კოორდინატი</th><th>სიმაღლე / დახრა</th><th>აღწერა</th></tr>
      </thead>
      <tbody>${photosRows}</tbody>
    </table>`
    }
    <div class="notice">
      სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო. რელიეფი ეყრდნობა NASA LRO LOLA DEM-ს, ხოლო ქვების ველი სტატისტიკურია.
    </div>
  </div>
</body>
</html>`;
}

export async function buildMissionZipBlob(
  folder: MissionFolderRecord,
  photos: ReadonlyArray<StoredMissionPhoto>
): Promise<{ filename: string; blob: Blob }> {
  const zip = new JSZip();
  zip.file('mission.json', buildSanitizedMissionJson(folder, photos));
  zip.file('report.html', buildPrintableReportHtml(folder, photos));
  zip.file('track.csv', buildTrackCsv(folder.trackSamples));

  const photosDir = zip.folder('photos');
  if (photosDir) {
    for (const p of photos) {
      const safePhotoId = sanitizeIdForFilename(p.sidecar.id);
      const bytes = new Uint8Array(await p.imageBlob.arrayBuffer());
      photosDir.file(`${safePhotoId}.png`, bytes, { binary: true });
      photosDir.file(`${safePhotoId}.json`, JSON.stringify(p.sidecar, null, 2));
    }
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 4 },
  });

  return {
    filename: buildMissionExportFilename(folder.id, folder.createdAtIso),
    blob,
  };
}

export interface DirectoryPickerWindow {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
}

export function supportsDirectoryPicker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as DirectoryPickerWindow).showDirectoryPicker === 'function'
  );
}

async function writeTextToDir(
  dir: FileSystemDirectoryHandle,
  fileName: string,
  content: string
): Promise<void> {
  const handle = await dir.getFileHandle(fileName, { create: true });
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

async function writeBlobToDir(
  dir: FileSystemDirectoryHandle,
  fileName: string,
  blob: Blob
): Promise<void> {
  const handle = await dir.getFileHandle(fileName, { create: true });
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
}

export async function writeMissionFolderToDisk(
  folder: MissionFolderRecord,
  photos: ReadonlyArray<StoredMissionPhoto>
): Promise<string> {
  const picker = (window as unknown as DirectoryPickerWindow).showDirectoryPicker;
  if (typeof picker !== 'function') {
    throw new Error('საქაღალდის არჩევა ამ ბრაუზერში მიუწვდომელია — გამოიყენეთ ZIP ჩამოტვირთვა.');
  }
  const rootDir = await picker({ mode: 'readwrite' });
  const folderName = buildMissionExportFilename(folder.id, folder.createdAtIso).replace(/\.zip$/, '');
  const missionDir = await rootDir.getDirectoryHandle(folderName, { create: true });
  const photosDir = await missionDir.getDirectoryHandle('photos', { create: true });

  await writeTextToDir(missionDir, 'mission.json', buildSanitizedMissionJson(folder, photos));
  await writeTextToDir(missionDir, 'report.html', buildPrintableReportHtml(folder, photos));
  await writeTextToDir(missionDir, 'track.csv', buildTrackCsv(folder.trackSamples));

  for (const p of photos) {
    const safePhotoId = sanitizeIdForFilename(p.sidecar.id);
    await writeBlobToDir(photosDir, `${safePhotoId}.png`, p.imageBlob);
    await writeTextToDir(photosDir, `${safePhotoId}.json`, JSON.stringify(p.sidecar, null, 2));
  }

  return folderName;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
