import type { MissionReportRecord, MissionRunLog, MissionVerdictKind } from '../types/mission.ts';

export const HISTORY_STORAGE_KEY = 'lunar_rover_mission_reports_v1';
export const MAX_SAVED_REPORTS = 10;

export const STATISTICAL_ROCKS_NOTE =
  'შენიშვნა: ქვების პოზიციები გენერირებულია სტატისტიკური განაწილების მოდელით და არ ასახავს რეალურ კოორდინატებს; რელიეფის სიმაღლეები და დახრილობა ეყრდნობა NASA LRO LOLA DEM-ს.';

export function computeHonestVerdict(runLog: MissionRunLog): {
  verdictKind: MissionVerdictKind;
  verdictTitle: string;
} {
  if (runLog.outcome === 'failed') {
    return {
      verdictKind: 'failed_safety',
      verdictTitle: 'მისია შეჩერდა უსაფრთხოების გამო — მიზანი ვერ შესრულდა',
    };
  }
  if (runLog.outcome === 'stopped') {
    return {
      verdictKind: 'stopped_by_user',
      verdictTitle: 'მისია შეწყვეტილია მომხმარებლის მიერ — მიზანი დაუსრულებელია',
    };
  }
  if (runLog.collisions > 0) {
    return {
      verdictKind: 'completed_with_collisions',
      verdictTitle: 'მიზანს მიაღწია შეჯახებებით — უსაფრთხო გავლა ვერ დადასტურდა',
    };
  }
  return {
    verdictKind: 'safe_success',
    verdictTitle: 'მისია უსაფრთხოდ შესრულდა (0 შეჯახება)',
  };
}

export function buildWhatWentWrongSummary(runLog: MissionRunLog): string {
  const issues: string[] = [];

  if (runLog.outcome === 'failed') {
    issues.push(
      runLog.failureReason?.trim() ||
        'ავტონომიურმა ნავიგაციამ ვერ იპოვა უსაფრთხო გზა დაბრკოლებების შემდეგ და გაჩერდა.'
    );
  } else if (runLog.outcome === 'stopped') {
    issues.push('მომხმარებელმა შეაჩერა როვერი მისიის დასრულებამდე.');
  }

  if (runLog.collisions > 0) {
    issues.push(
      `დაფიქსირდა ${runLog.collisions} შეჯახება (სტატისტიკურ ქვასთან ან ${runLog.maxSlopeLimitDeg}° აკრძალულ ფერდობთან), ამიტომ გავლა არ ითვლება სრულად უსაფრთხოდ.`
    );
  }

  if (runLog.actualMaxSlopeDeg > runLog.maxSlopeLimitDeg) {
    issues.push(
      `ფაქტობრივმა დახრილობამ მიაღწია ${runLog.actualMaxSlopeDeg.toFixed(1)}°-ს, რაც აღემატება დადგენილ ${runLog.maxSlopeLimitDeg}° ზღვარს.`
    );
  }

  if (runLog.replans > 0) {
    issues.push(
      `წინა 15 მ სენსორმა გამოავლინა დაუგეგმავი დაბრკოლება, რის გამოც საჭირო გახდა მარშრუტის ${runLog.replans}-ჯერ ხელახალი დაგეგმვა.`
    );
  }

  const interruptedLegs = (runLog.legs ?? []).filter(
    (l) => l.status === 'failed' || l.status === 'skipped' || l.status === 'stopped'
  );
  if (interruptedLegs.length > 0) {
    issues.push(
      `ეტაპების სტატუსი: ${interruptedLegs
        .map(
          (l) =>
            `${l.fromLetter}→${l.toLetter} (${
              l.status === 'skipped'
                ? 'გამოტოვებული'
                : l.status === 'stopped'
                  ? 'შეჩერებული'
                  : 'ჩაშლილი'
            }${l.failureReason ? `: ${l.failureReason}` : ''})`
        )
        .join('; ')}.`
    );
  }

  if (issues.length === 0) {
    return 'გავლის განმავლობაში კრიტიკული ინციდენტები, შეჯახებები ან უსაფრთხოების დარღვევები არ დაფიქსირებულა.';
  }
  return issues.join(' ');
}

export function buildDeterministicReport(
  runLog: MissionRunLog,
  aiUnavailableReason?: string
): {
  verdictKind: MissionVerdictKind;
  verdictTitle: string;
  whatWentWrong: string;
  statisticalRocksNote: string;
  agentReportText: string;
} {
  const { verdictKind, verdictTitle } = computeHonestVerdict(runLog);
  const whatWentWrong = buildWhatWentWrongSummary(runLog);
  const photos = runLog.photos ?? [];
  const photosCount = runLog.photosCount ?? photos.length;
  const photoTriggerLabel = (t: string) =>
    t === 'scheduled' ? 'ავტო' : t === 'agent' ? 'აგენტი' : 'ხელით';
  const photoSummaryStr =
    photosCount > 0
      ? `ფოტოები: ${photosCount} კადრი (${photos
          .slice(0, 5)
          .map(
            (p) =>
              `#${p.sequence} ${p.label} [${photoTriggerLabel(p.trigger)}, ${p.latDeg.toFixed(3)}°, ${p.lonDeg.toFixed(3)}°, ${p.timeUtc}]`
          )
          .join('; ')}${photos.length > 5 ? ` და კიდევ ${photos.length - 5}` : ''}) — სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო.`
      : 'ფოტოები: 0 კადრი გადაღებული (სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო).';

  const legsLine =
    runLog.legs && runLog.legs.length > 0
      ? `მარშრუტის ეტაპები (${runLog.legs.length}): ${runLog.legs
          .map(
            (l) =>
              `${l.fromLetter}→${l.toLetter} [${l.status}, გეგმ.${l.plannedDistanceKm.toFixed(2)}კმ/ფაქტ.${l.actualDistanceKm.toFixed(2)}კმ, დახრა ${l.actualMaxSlopeDeg.toFixed(1)}°, შეჯახება=${l.collisions}]`
          )
          .join('; ')}.`
      : null;

  const visitedLine =
    runLog.visitedOrder && runLog.visitedOrder.length > 0
      ? `მონახულებული წერტილები: ${runLog.visitedOrder.join(' → ')}${runLog.returnToStart ? ' (საწყისთან დაბრუნებით)' : ''}.`
      : null;

  const lines = [
    `შეფასება: ${verdictTitle}.`,
    `დავალება: "${runLog.taskText}" | ზონა: ${runLog.siteLabel}.`,
    ...(visitedLine ? [visitedLine] : []),
    ...(legsLine ? [legsLine] : []),
    `გეგმური მანძილი: ${runLog.planDistanceKm.toFixed(2)} კმ, ფაქტობრივი გავლილი მანძილი: ${runLog.actualDistanceKm.toFixed(2)} კმ (${runLog.elapsedSec.toFixed(1)} წმ).`,
    `დახრილობის ზღვარი: ${runLog.maxSlopeLimitDeg}°, გეგმური მაქს. დახრა: ${runLog.planMaxSlopeDeg.toFixed(1)}°, ფაქტობრივი მაქს. დახრა: ${runLog.actualMaxSlopeDeg.toFixed(1)}°.`,
    `ინციდენტები და აცილება: შეჯახებები=${runLog.collisions}, ხელახალი გეგმვები=${runLog.replans}, არიდებული სტატისტიკური ქვები=${runLog.rocksAvoided}, არიდებული კრატერის კიდეები=${runLog.craterRimsAvoided}.`,
    photoSummaryStr,
    `ანალიზი: ${whatWentWrong}`,
  ];
  if (aiUnavailableReason) {
    lines.push(`(AI ტექსტური ანალიზი მიუწვდომელია — ნაჩვენებია ტელემეტრიული ანგარიში: ${aiUnavailableReason})`);
  }

  return {
    verdictKind,
    verdictTitle,
    whatWentWrong,
    statisticalRocksNote: STATISTICAL_ROCKS_NOTE,
    agentReportText: lines.join('\n'),
  };
}

export function createReportRecord(params: {
  runLog: MissionRunLog;
  agentReportText?: string;
  aiGenerated?: boolean;
  aiUnavailableReason?: string;
}): MissionReportRecord {
  const base = buildDeterministicReport(params.runLog, params.aiUnavailableReason);
  const cleanedAiText = params.agentReportText?.trim();
  const useAiText = Boolean(params.aiGenerated && cleanedAiText);
  const photos = params.runLog.photos ?? [];
  const photosCount = params.runLog.photosCount ?? photos.length;

  return {
    id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    missionId: params.runLog.missionId,
    createdAtIso: new Date().toISOString(),
    runLog: params.runLog,
    verdictKind: base.verdictKind,
    verdictTitle: base.verdictTitle,
    whatWentWrong: base.whatWentWrong,
    statisticalRocksNote: base.statisticalRocksNote,
    agentReportText: useAiText ? cleanedAiText! : base.agentReportText,
    aiGenerated: useAiText,
    photosCount,
    photos,
    trackSamples: params.runLog.trackSamples,
  };
}

export function loadMissionReports(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): MissionReportRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is MissionReportRecord =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as MissionReportRecord).id === 'string' &&
          Boolean((item as MissionReportRecord).runLog)
      )
      .slice(0, MAX_SAVED_REPORTS);
  } catch {
    return [];
  }
}

export function saveMissionReport(
  record: MissionReportRecord,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): MissionReportRecord[] {
  const existing = loadMissionReports(storage).filter((r) => r.id !== record.id);
  const next = [record, ...existing].slice(0, MAX_SAVED_REPORTS);
  if (!storage) return next;

  try {
    storage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Fallback if storage quota is tight: omit dense elevation array on older entries
    const compact = next.map((r, idx) =>
      idx === 0
        ? r
        : {
            ...r,
            runLog: {
              ...r.runLog,
              heights: [],
            },
          }
    );
    try {
      storage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage write failure gracefully
    }
  }
  return next;
}

export function clearMissionReports(
  storage: Pick<Storage, 'removeItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): void {
  if (!storage) return;
  try {
    storage.removeItem(HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}
