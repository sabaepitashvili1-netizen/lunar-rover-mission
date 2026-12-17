import type {
  LegExecutionRecord,
  MissionPhotoSummary,
  MissionReportRecord,
  MissionWaypoint,
  StoredMissionPhoto,
  TrackSampleRow,
} from '../types/mission.ts';
import {
  clearMissionReports as clearLegacyLocalReports,
  loadMissionReports as loadLegacyLocalReports,
} from './missionHistory.ts';

export const MISSION_DB_NAME = 'lunar_rover_missions_v1';
export const MISSION_DB_VERSION = 1;
export const MISSIONS_STORE = 'missions';
export const PHOTOS_STORE = 'photos';
export const PHOTO_HONESTY_CAPTION = 'სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო';

export interface MissionFolderRecord {
  id: string;
  createdAtIso: string;
  updatedAtIso: string;
  siteLabel: string;
  taskText: string;
  report: MissionReportRecord | null;
  trackSamples: TrackSampleRow[];
  photoSummaries: MissionPhotoSummary[];
  photoCount: number;
  waypoints?: MissionWaypoint[];
  legs?: LegExecutionRecord[];
  visitedOrder?: string[];
  returnToStart?: boolean;
}

export interface StorageQuotaStatus {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  ratio: number;
  nearLimit: boolean;
}

export class MissionStorageError extends Error {
  readonly code: 'QUOTA_EXCEEDED' | 'UNAVAILABLE' | 'IO_ERROR';
  constructor(code: 'QUOTA_EXCEEDED' | 'UNAVAILABLE' | 'IO_ERROR', message: string) {
    super(message);
    this.name = 'MissionStorageError';
    this.code = code;
  }
}

export function createMissionId(nowMs = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `mis_${nowMs}_${rand}`;
}

function classifyIndexedDbError(err: unknown, fallbackKa: string): MissionStorageError {
  if (err instanceof MissionStorageError) return err;
  const domErr = err as { name?: string; message?: string } | null;
  const name = domErr?.name ?? '';
  const msg = domErr?.message ?? '';
  if (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    /quota/i.test(msg)
  ) {
    return new MissionStorageError(
      'QUOTA_EXCEEDED',
      'ბრაუზერის მეხსიერება გადავსებულია — ჩამოტვირთეთ ZIP ან წაშალეთ ძველი მისიები.'
    );
  }
  if (name === 'SecurityError' || name === 'InvalidStateError') {
    return new MissionStorageError(
      'UNAVAILABLE',
      'მისიების მეხსიერება (IndexedDB) მიუწვდომელია ამ ბრაუზერში/რეჟიმში.'
    );
  }
  return new MissionStorageError('IO_ERROR', fallbackKa);
}

function getIndexedDbFactory(customFactory?: IDBFactory | null): IDBFactory {
  const factory =
    customFactory !== undefined
      ? customFactory
      : typeof globalThis !== 'undefined' && 'indexedDB' in globalThis
        ? globalThis.indexedDB
        : null;
  if (!factory) {
    throw new MissionStorageError(
      'UNAVAILABLE',
      'IndexedDB არ არის მხარდაჭერილი — მისიის ფაილების ლოკალურად შენახვა ვერ მოხერხდა.'
    );
  }
  return factory;
}

export function openMissionDatabase(customFactory?: IDBFactory | null): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let factory: IDBFactory;
    try {
      factory = getIndexedDbFactory(customFactory);
    } catch (err) {
      reject(err);
      return;
    }

    try {
      const req = factory.open(MISSION_DB_NAME, MISSION_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MISSIONS_STORE)) {
          const mStore = db.createObjectStore(MISSIONS_STORE, { keyPath: 'id' });
          mStore.createIndex('by_created', 'createdAtIso', { unique: false });
        }
        if (!db.objectStoreNames.contains(PHOTOS_STORE)) {
          const pStore = db.createObjectStore(PHOTOS_STORE, { keyPath: 'id' });
          pStore.createIndex('by_mission', 'missionId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () =>
        reject(
          classifyIndexedDbError(
            req.error,
            'მისიების ბაზის გახსნა ვერ მოხერხდა.'
          )
        );
      req.onblocked = () =>
        reject(
          new MissionStorageError(
            'UNAVAILABLE',
            'მისიების ბაზა დაბლოკილია სხვა ჩანართის მიერ.'
          )
        );
    } catch (err) {
      reject(classifyIndexedDbError(err, 'მისიების ბაზის ინიციალიზაცია ვერ მოხერხდა.'));
    }
  });
}

function requestPromise<T>(req: IDBRequest<T>, errorMsg: string): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(classifyIndexedDbError(req.error, errorMsg));
  });
}

function txDonePromise(tx: IDBTransaction, errorMsg: string): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(classifyIndexedDbError(tx.error, errorMsg));
    tx.onerror = () =>
      reject(classifyIndexedDbError(tx.error, errorMsg));
  });
}

export async function upsertMissionFolder(
  record: MissionFolderRecord,
  dbFactory?: IDBFactory | null
): Promise<MissionFolderRecord> {
  const db = await openMissionDatabase(dbFactory);
  try {
    const tx = db.transaction(MISSIONS_STORE, 'readwrite');
    const store = tx.objectStore(MISSIONS_STORE);
    await requestPromise(
      store.put(record),
      'მისიის ჩანაწერის შენახვა ვერ მოხერხდა.'
    );
    await txDonePromise(tx, 'მისიის ტრანზაქცია ვერ დასრულდა.');
    return record;
  } finally {
    db.close();
  }
}

export async function savePhotoToMissionStore(
  photo: StoredMissionPhoto,
  metaSeed: {
    siteLabel?: string;
    taskText?: string;
    createdAtIso?: string;
  } = {},
  dbFactory?: IDBFactory | null
): Promise<void> {
  const db = await openMissionDatabase(dbFactory);
  try {
    const tx = db.transaction([PHOTOS_STORE, MISSIONS_STORE], 'readwrite');
    const photoStore = tx.objectStore(PHOTOS_STORE);
    const missionStore = tx.objectStore(MISSIONS_STORE);

    await requestPromise(
      photoStore.put(photo),
      'ფოტოს შენახვა IndexedDB-ში ვერ მოხერხდა.'
    );

    const existing = (await requestPromise(
      missionStore.get(photo.missionId),
      'მისიის მეტამონაცემების წაკითხვა ვერ მოხერხდა.'
    )) as MissionFolderRecord | undefined;

    const summary: MissionPhotoSummary = {
      id: photo.id,
      sequence: photo.sidecar.sequence,
      timeUtc: photo.sidecar.timeUtc,
      latDeg: photo.sidecar.latDeg,
      lonDeg: photo.sidecar.lonDeg,
      heightMeters: photo.sidecar.heightMeters,
      slopeDeg: photo.sidecar.slopeDeg,
      trigger: photo.sidecar.trigger,
      label: photo.sidecar.label,
    };

    const nowIso = new Date().toISOString();
    const prevSummaries = (existing?.photoSummaries ?? []).filter((p) => p.id !== photo.id);
    const nextSummaries = [...prevSummaries, summary].sort((a, b) => a.sequence - b.sequence);

    const nextFolder: MissionFolderRecord = existing
      ? {
          ...existing,
          updatedAtIso: nowIso,
          siteLabel: metaSeed.siteLabel || existing.siteLabel,
          taskText: metaSeed.taskText || existing.taskText,
          photoSummaries: nextSummaries,
          photoCount: nextSummaries.length,
        }
      : {
          id: photo.missionId,
          createdAtIso: metaSeed.createdAtIso || nowIso,
          updatedAtIso: nowIso,
          siteLabel: metaSeed.siteLabel || 'მთვარის ზონა',
          taskText: metaSeed.taskText || 'ფოტო-დაკვირვების მისია',
          report: null,
          trackSamples: [],
          photoSummaries: nextSummaries,
          photoCount: nextSummaries.length,
        };

    await requestPromise(
      missionStore.put(nextFolder),
      'მისიის ფოტოების სიის განახლება ვერ მოხერხდა.'
    );
    await txDonePromise(tx, 'ფოტოს შენახვის ტრანზაქცია ვერ დასრულდა.');
  } finally {
    db.close();
  }
}

export async function deletePhotoFromMissionStore(
  missionId: string,
  photoId: string,
  dbFactory?: IDBFactory | null
): Promise<void> {
  const db = await openMissionDatabase(dbFactory);
  try {
    const tx = db.transaction([PHOTOS_STORE, MISSIONS_STORE], 'readwrite');
    const photoStore = tx.objectStore(PHOTOS_STORE);
    const missionStore = tx.objectStore(MISSIONS_STORE);

    await requestPromise(
      photoStore.delete(photoId),
      'ფოტოს წაშლა ვერ მოხერხდა.'
    );

    const existing = (await requestPromise(
      missionStore.get(missionId),
      'მისიის წაკითხვა ვერ მოხერხდა.'
    )) as MissionFolderRecord | undefined;

    if (existing) {
      const nextSummaries = existing.photoSummaries.filter((p) => p.id !== photoId);
      const nextReport = existing.report
        ? {
            ...existing.report,
            photosCount: nextSummaries.length,
            photos: nextSummaries,
            runLog: {
              ...existing.report.runLog,
              photosCount: nextSummaries.length,
              photos: nextSummaries,
            },
          }
        : null;
      await requestPromise(
        missionStore.put({
          ...existing,
          updatedAtIso: new Date().toISOString(),
          photoSummaries: nextSummaries,
          photoCount: nextSummaries.length,
          report: nextReport,
        } satisfies MissionFolderRecord),
        'მისიის განახლება ვერ მოხერხდა.'
      );
    }

    await txDonePromise(tx, 'ფოტოს წაშლის ტრანზაქცია ვერ დასრულდა.');
  } finally {
    db.close();
  }
}

export async function getMissionPhotos(
  missionId: string,
  dbFactory?: IDBFactory | null
): Promise<StoredMissionPhoto[]> {
  const db = await openMissionDatabase(dbFactory);
  try {
    const tx = db.transaction(PHOTOS_STORE, 'readonly');
    const store = tx.objectStore(PHOTOS_STORE);
    const idx = store.index('by_mission');
    const rows = (await requestPromise(
      idx.getAll(missionId),
      'მისიის ფოტოების წაკითხვა ვერ მოხერხდა.'
    )) as StoredMissionPhoto[];
    return (rows ?? []).sort((a, b) => a.sidecar.sequence - b.sidecar.sequence);
  } finally {
    db.close();
  }
}

export async function getMissionFolder(
  missionId: string,
  dbFactory?: IDBFactory | null
): Promise<MissionFolderRecord | null> {
  const db = await openMissionDatabase(dbFactory);
  try {
    const tx = db.transaction(MISSIONS_STORE, 'readonly');
    const store = tx.objectStore(MISSIONS_STORE);
    const row = (await requestPromise(
      store.get(missionId),
      'მისიის ფოლდერის წაკითხვა ვერ მოხერხდა.'
    )) as MissionFolderRecord | undefined;
    return row ?? null;
  } finally {
    db.close();
  }
}

export async function listMissionFolders(
  dbFactory?: IDBFactory | null
): Promise<MissionFolderRecord[]> {
  const db = await openMissionDatabase(dbFactory);
  try {
    const tx = db.transaction(MISSIONS_STORE, 'readonly');
    const store = tx.objectStore(MISSIONS_STORE);
    const rows = (await requestPromise(
      store.getAll(),
      'მისიების ისტორიის ჩატვირთვა ვერ მოხერხდა.'
    )) as MissionFolderRecord[];
    return (rows ?? []).sort((a, b) =>
      b.createdAtIso.localeCompare(a.createdAtIso)
    );
  } finally {
    db.close();
  }
}

export async function deleteMissionFolder(
  missionId: string,
  dbFactory?: IDBFactory | null
): Promise<void> {
  const db = await openMissionDatabase(dbFactory);
  try {
    const tx = db.transaction([MISSIONS_STORE, PHOTOS_STORE], 'readwrite');
    const missionStore = tx.objectStore(MISSIONS_STORE);
    const photoStore = tx.objectStore(PHOTOS_STORE);
    const idx = photoStore.index('by_mission');

    const keys = (await requestPromise(
      idx.getAllKeys(missionId),
      'მისიის ფოტოების სიის წაკითხვა ვერ მოხერხდა.'
    )) as IDBValidKey[];

    for (const key of keys) {
      photoStore.delete(key);
    }
    missionStore.delete(missionId);
    await txDonePromise(tx, 'მისიის წაშლა ვერ დასრულდა.');
  } finally {
    db.close();
  }
}

export async function clearAllMissionFolders(
  dbFactory?: IDBFactory | null
): Promise<void> {
  const db = await openMissionDatabase(dbFactory);
  try {
    const tx = db.transaction([MISSIONS_STORE, PHOTOS_STORE], 'readwrite');
    tx.objectStore(MISSIONS_STORE).clear();
    tx.objectStore(PHOTOS_STORE).clear();
    await txDonePromise(tx, 'ისტორიის გასუფთავება ვერ მოხერხდა.');
  } finally {
    db.close();
  }
}

export async function migrateLegacyReportsToIndexedDb(
  dbFactory?: IDBFactory | null
): Promise<void> {
  if (typeof window === 'undefined') return;
  const legacy = loadLegacyLocalReports();
  if (legacy.length === 0) return;

  try {
    const existing = await listMissionFolders(dbFactory);
    const existingIds = new Set(existing.map((m) => m.id));
    for (const rep of legacy) {
      const mId = rep.missionId || rep.runLog.missionId || rep.id;
      if (existingIds.has(mId)) continue;
      await upsertMissionFolder(
        {
          id: mId,
          createdAtIso: rep.createdAtIso,
          updatedAtIso: rep.createdAtIso,
          siteLabel: rep.runLog.siteLabel,
          taskText: rep.runLog.taskText,
          report: { ...rep, missionId: mId },
          trackSamples: rep.trackSamples ?? rep.runLog.trackSamples ?? [],
          photoSummaries: rep.photos ?? rep.runLog.photos ?? [],
          photoCount: (rep.photos ?? rep.runLog.photos ?? []).length,
        },
        dbFactory
      );
    }
    clearLegacyLocalReports();
  } catch {
    // Keep legacy reports untouched if IndexedDB migration cannot run
  }
}

export async function estimateMissionStorageQuota(): Promise<StorageQuotaStatus> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.estimate !== 'function'
  ) {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      ratio: 0,
      nearLimit: false,
    };
  }
  try {
    const est = await navigator.storage.estimate();
    const usage = typeof est.usage === 'number' ? est.usage : 0;
    const quota = typeof est.quota === 'number' ? est.quota : 0;
    const ratio = quota > 0 ? Math.min(1, usage / quota) : 0;
    return {
      supported: true,
      usageBytes: usage,
      quotaBytes: quota,
      ratio,
      nearLimit: quota > 0 && ratio >= 0.8,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      ratio: 0,
      nearLimit: false,
    };
  }
}
