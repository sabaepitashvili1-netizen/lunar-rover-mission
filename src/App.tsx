import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { DebriefScreen } from './components/DebriefScreen.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { HistoryScreen } from './components/HistoryScreen.tsx';
import { LunarRoverSection } from './components/LunarRoverSection.tsx';
import { MissionOverlays, type ActiveModal } from './components/MissionOverlays.tsx';
import { MissionScreen } from './components/MissionScreen.tsx';
import { SourcesScreen } from './components/SourcesScreen.tsx';
import type { Point } from './lib/astar.ts';
import { lunarAudio } from './lib/audio.ts';
import { LANDING_PRESETS, type LandingSite } from './lib/lunarTerrain3d.ts';
import {
  clearAllMissionFolders,
  deleteMissionFolder,
  deletePhotoFromMissionStore,
  estimateMissionStorageQuota,
  getMissionFolder,
  getMissionPhotos,
  listMissionFolders,
  migrateLegacyReportsToIndexedDb,
  type MissionFolderRecord,
  type StorageQuotaStatus,
} from './lib/missionStore.ts';
import {
  hasSeenGuide,
  loadSettings,
  markGuideSeen,
  saveSettings,
  type AppSettings,
} from './lib/settings.ts';
import { validateTerrainJson, type TerrainData } from './lib/terrain.ts';
import type {
  MissionReportRecord,
  RunMetrics,
  ScreenId,
  StoredMissionPhoto,
} from './types/mission.ts';
import { createInitialSkySettings, type SkySettingsState } from './types/sky.ts';
import type { QueuedGlobeWaypoint } from './components/IntroMoonScreen.tsx';

const IntroMoonScreen = lazy(() => import('./components/IntroMoonScreen.tsx'));

const NAV_ITEMS: ReadonlyArray<{ id: ScreenId; label: string }> = [
  { id: 'mission', label: 'მისია' },
  { id: 'history', label: 'ისტორია' },
  { id: 'sources', label: 'წყაროები' },
];

export default function App() {
  const [screen, setScreen] = useState<ScreenId>('intro');
  const [introFinished, setIntroFinished] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(false);

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [activeModal, setActiveModal] = useState<ActiveModal>('none');
  const [restartNonce, setRestartNonce] = useState(0);

  const [terrain, setTerrain] = useState<TerrainData | null>(null);
  const [terrainLoading, setTerrainLoading] = useState(true);
  const [terrainError, setTerrainError] = useState<string | null>(null);
  const [isLocalFile, setIsLocalFile] = useState(false);

  const [landingSite, setLandingSite] = useState<LandingSite>({
    latDeg: LANDING_PRESETS[0].latDeg,
    lonDeg: LANDING_PRESETS[0].lonDeg,
    label: LANDING_PRESETS[0].label,
    presetId: LANDING_PRESETS[0].id,
  });

  const [maxSlopeDeg, setMaxSlopeDeg] = useState(20);
  const [start, setStart] = useState<Point | null>(null);
  const [goal, setGoal] = useState<Point | null>(null);
  const [manualRun, setManualRun] = useState<RunMetrics | null>(null);
  const [agentRun, setAgentRun] = useState<RunMetrics | null>(null);

  const [pendingTaskRequest, setPendingTaskRequest] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const [pendingWaypoints, setPendingWaypoints] = useState<{
    id: number;
    items: QueuedGlobeWaypoint[];
  } | null>(null);
  const [manualModeRequested, setManualModeRequested] = useState(false);
  const [missionFolders, setMissionFolders] = useState<MissionFolderRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [storageQuota, setStorageQuota] = useState<StorageQuotaStatus | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [activeReport, setActiveReport] = useState<MissionReportRecord | null>(null);
  const [debriefPhotos, setDebriefPhotos] = useState<StoredMissionPhoto[]>([]);
  const [skySettings, setSkySettings] = useState<SkySettingsState>(() =>
    createInitialSkySettings()
  );

  const refreshMissionHistory = useCallback(async () => {
    try {
      const [folders, quota] = await Promise.all([
        listMissionFolders(),
        estimateMissionStorageQuota(),
      ]);
      setMissionFolders(folders);
      setStorageQuota(quota);
      setStorageError(null);
    } catch (err) {
      setStorageError(
        err instanceof Error
          ? err.message
          : 'მისიების ისტორიის ჩატვირთვა ვერ მოხერხდა.'
      );
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const fetchTerrain = useCallback(async () => {
    setTerrainLoading(true);
    setTerrainError(null);
    setIsLocalFile(false);

    try {
      const resp = await fetch('/api/terrain', { cache: 'no-store' });
      if (!resp.ok) {
        setTerrainError(`რელიეფის ჩატვირთვა ვერ მოხერხდა (HTTP ${resp.status}).`);
        setTerrain(null);
        return;
      }

      const body = (await resp.json()) as {
        ok: boolean;
        missing?: boolean;
        error?: string;
        data?: unknown;
      };

      if (!body.ok || !body.data) {
        setTerrainError(
          body.error ||
            'ფაილი public/data/terrain.json ვერ მოიძებნა. გთხოვთ ატვირთოთ რელიეფის მონაცემები მითითებულ საქაღალდეში.'
        );
        setTerrain(null);
        return;
      }

      const validated = validateTerrainJson(body.data);
      if (!validated.ok) {
        setTerrainError(validated.error);
        setTerrain(null);
        return;
      }

      setTerrain(validated.data);
      setTerrainError(null);
    } catch {
      setTerrainError(
        'public/data/terrain.json ფაილის წაკითხვა ან JSON ანალიზი ვერ მოხერხდა.'
      );
      setTerrain(null);
    } finally {
      setTerrainLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchTerrain();
    void (async () => {
      await migrateLegacyReportsToIndexedDb();
      await refreshMissionHistory();
    })();
    return () => {
      lunarAudio.dispose();
    };
  }, [fetchTerrain, refreshMissionHistory]);

  const navigateTo = useCallback((nextScreen: ScreenId, suppressGuide = false) => {
    setScreen(nextScreen);
    if (nextScreen === 'mission' && !suppressGuide && !hasSeenGuide()) {
      setActiveModal('guide');
    }
  }, []);

  const handleDismissGuide = useCallback(() => {
    markGuideSeen(true);
    setActiveModal('none');
  }, []);

  const handleUpdateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  // Global keyboard shortcuts: Esc (Pause menu) and ? (Shortcuts overlay)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'TEXTAREA' ||
          (target.tagName === 'INPUT' &&
            (target as HTMLInputElement).type !== 'button'));

      if (e.key === 'Escape') {
        e.preventDefault();
        setActiveModal((cur) => {
          if (cur === 'guide') {
            markGuideSeen(true);
            return 'none';
          }
          if (cur !== 'none') return 'none';
          return 'pause';
        });
        return;
      }

      if (!inEditable && (e.key === '?' || (e.key === '/' && e.shiftKey))) {
        e.preventDefault();
        setActiveModal((cur) => (cur === 'shortcuts' ? 'none' : 'shortcuts'));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleLoadLocalTerrain = useCallback((data: TerrainData) => {
    setTerrain(data);
    setTerrainError(null);
    setIsLocalFile(true);
    setStart(null);
    setGoal(null);
    setManualRun(null);
    setAgentRun(null);
  }, []);

  const handleToggleAudio = useCallback(() => {
    const next = lunarAudio.toggle();
    setAudioEnabled(next);
  }, []);

  const handleSaveMissionReport = useCallback(
    (record: MissionReportRecord, photos: StoredMissionPhoto[] = []) => {
      setActiveReport(record);
      setDebriefPhotos(photos);
      void refreshMissionHistory();
    },
    [refreshMissionHistory]
  );

  const handleOpenFolder = useCallback(async (folder: MissionFolderRecord) => {
    try {
      const [freshFolder, photos] = await Promise.all([
        getMissionFolder(folder.id),
        getMissionPhotos(folder.id),
      ]);
      const target = freshFolder ?? folder;
      setActiveReport(target.report);
      setDebriefPhotos(photos);
      if (!target.report) {
        setManualRun(null);
        setAgentRun(null);
      }
      setScreen('debrief');
    } catch (err) {
      setStorageError(
        err instanceof Error
          ? err.message
          : 'მისიის ფოლდერის გახსნა ვერ მოხერხდა.'
      );
    }
  }, []);

  const handleDeleteFolder = useCallback(
    async (missionId: string) => {
      try {
        await deleteMissionFolder(missionId);
        if (activeReport?.missionId === missionId || activeReport?.runLog.missionId === missionId) {
          setActiveReport(null);
          setDebriefPhotos([]);
        }
        await refreshMissionHistory();
      } catch (err) {
        setStorageError(
          err instanceof Error ? err.message : 'მისიის წაშლა ვერ მოხერხდა.'
        );
      }
    },
    [activeReport, refreshMissionHistory]
  );

  const handleClearHistory = useCallback(() => {
    void clearAllMissionFolders()
      .then(() => {
        setMissionFolders([]);
        setDebriefPhotos([]);
        return refreshMissionHistory();
      })
      .catch((err) => {
        setStorageError(
          err instanceof Error ? err.message : 'ისტორიის გასუფთავება ვერ მოხერხდა.'
        );
      });
  }, [refreshMissionHistory]);

  const handleDeleteDebriefPhoto = useCallback(
    (photoId: string) => {
      const targetPhoto = debriefPhotos.find((p) => p.id === photoId);
      const missionId =
        targetPhoto?.missionId ||
        activeReport?.missionId ||
        activeReport?.runLog.missionId;
      setDebriefPhotos((prev) => prev.filter((p) => p.id !== photoId));
      setActiveReport((prev) => {
        if (!prev) return prev;
        const nextPhotos = (prev.photos ?? prev.runLog.photos ?? []).filter(
          (p) => p.id !== photoId
        );
        return {
          ...prev,
          photos: nextPhotos,
          photosCount: nextPhotos.length,
          runLog: {
            ...prev.runLog,
            photos: nextPhotos,
            photosCount: nextPhotos.length,
          },
        };
      });
      if (missionId) {
        void deletePhotoFromMissionStore(missionId, photoId).then(() =>
          refreshMissionHistory()
        );
      }
    },
    [debriefPhotos, activeReport, refreshMissionHistory]
  );

  const handleStartNewMission = useCallback(() => {
    setPendingTaskRequest(null);
    setPendingWaypoints(null);
    setManualModeRequested(false);
    setActiveReport(null);
    setDebriefPhotos([]);
    setScreen('intro');
  }, []);

  const isFullscreenScreen = screen === 'intro' || screen === 'mission';

  return (
    <div
      className={`bg-[#05070D] text-[#E8EEF5] flex flex-col ${
        isFullscreenScreen ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      }`}
    >
      <header className="shrink-0 border-b border-[#8C8A86]/25 bg-[#05070D]">
        <div className="w-full px-3 sm:px-6 h-[52px] flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigateTo('intro')}
            className="text-sm sm:text-base font-semibold tracking-tight text-[#E8EEF5] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Lunar Rover Mission
          </button>

          <nav
            aria-label="მთავარი ნავიგაცია"
            className="flex items-center gap-4 sm:gap-6 shrink-0"
          >
            {NAV_ITEMS.map((item) => {
              const active =
                screen === item.id ||
                (item.id === 'history' && screen === 'debrief' && activeReport !== null);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`py-1 text-xs sm:text-sm font-medium border-b transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-[#E8EEF5] border-[#E8EEF5]'
                      : 'text-[#8C8A86] border-transparent hover:text-[#E8EEF5]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className={`flex-1 ${isFullscreenScreen ? 'min-h-0 flex flex-col' : ''}`}>
        <ErrorBoundary key={screen}>
          {screen === 'intro' && (
            <Suspense
              fallback={
                <section className="w-full flex-1 min-h-0 bg-[#020308] flex items-center justify-center px-4">
                  <p className="text-xs text-[#8C8A86]">
                    იტვირთება 3D მთვარის მოდული...
                  </p>
                </section>
              }
            >
              <IntroMoonScreen
                terrain={terrain}
                settings={settings}
                skySettings={skySettings}
                onChangeSkySettings={setSkySettings}
                paused={activeModal !== 'none'}
                selectedSite={landingSite}
                onSelectSite={setLandingSite}
                playIntroOnMount={!introFinished}
                onIntroFinished={() => setIntroFinished(true)}
                onLandAtSite={(site, wps) => {
                  setLandingSite(site);
                  setManualRun(null);
                  setAgentRun(null);
                  setActiveReport(null);
                  setDebriefPhotos([]);
                  setPendingTaskRequest(null);
                  setPendingWaypoints(
                    wps && wps.length > 0 ? { id: Date.now(), items: wps } : null
                  );
                  setManualModeRequested(false);
                  navigateTo('mission');
                }}
                onStartTaskPlan={(taskText, site, wps) => {
                  setLandingSite(site);
                  setManualRun(null);
                  setAgentRun(null);
                  setActiveReport(null);
                  setDebriefPhotos([]);
                  setManualModeRequested(false);
                  setPendingWaypoints(
                    wps && wps.length > 0 ? { id: Date.now(), items: wps } : null
                  );
                  setPendingTaskRequest({ id: Date.now(), text: taskText });
                  navigateTo('mission', true);
                }}
                onStartManualDrive={(site, wps) => {
                  setLandingSite(site);
                  setManualRun(null);
                  setAgentRun(null);
                  setActiveReport(null);
                  setDebriefPhotos([]);
                  setPendingTaskRequest(null);
                  setPendingWaypoints(
                    wps && wps.length > 0 ? { id: Date.now(), items: wps } : null
                  );
                  setManualModeRequested(true);
                  navigateTo('mission');
                }}
                onOpenSources={() => navigateTo('sources')}
              />
            </Suspense>
          )}

          {screen === 'mission' && (
            <MissionScreen
              terrain={terrain}
              terrainLoading={terrainLoading}
              terrainError={terrainError}
              isLocalFile={isLocalFile}
              landingSite={landingSite}
              onSelectLandingSite={setLandingSite}
              settings={settings}
              skySettings={skySettings}
              onChangeSkySettings={setSkySettings}
              paused={activeModal !== 'none'}
              restartNonce={restartNonce}
              initialTaskRequest={pendingTaskRequest}
              initialWaypoints={pendingWaypoints}
              initialManualMode={manualModeRequested}
              onClearInitialTask={() => {
                setPendingTaskRequest(null);
                setManualModeRequested(false);
                setPendingWaypoints(null);
              }}
              onSaveMissionReport={handleSaveMissionReport}
              onMissionFolderChanged={() => void refreshMissionHistory()}
              onRetryLoadTerrain={() => void fetchTerrain()}
              onLoadLocalTerrain={handleLoadLocalTerrain}
              maxSlopeDeg={maxSlopeDeg}
              onChangeMaxSlopeDeg={setMaxSlopeDeg}
              start={start}
              goal={goal}
              onChangeStart={setStart}
              onChangeGoal={setGoal}
              manualRun={manualRun}
              agentRun={agentRun}
              onSaveManualRun={setManualRun}
              onSaveAgentRun={setAgentRun}
              onOpenDebrief={(photos) => {
                if (photos) setDebriefPhotos(photos);
                navigateTo('debrief');
              }}
              onBackToGlobe={() => navigateTo('intro')}
            />
          )}

          {screen === 'history' && (
            <HistoryScreen
              folders={missionFolders}
              quota={storageQuota}
              loading={historyLoading}
              storageError={storageError}
              units={settings.units}
              onOpenFolder={(folder) => void handleOpenFolder(folder)}
              onDeleteFolder={(missionId) => void handleDeleteFolder(missionId)}
              onClearHistory={handleClearHistory}
              onStartNewMission={handleStartNewMission}
            />
          )}

          {screen === 'debrief' && (
            <DebriefScreen
              manualRun={manualRun}
              agentRun={agentRun}
              activeReport={activeReport}
              photos={debriefPhotos}
              onDeletePhoto={handleDeleteDebriefPhoto}
              maxSlopeDeg={maxSlopeDeg}
              units={settings.units}
              onBackToMission={() => navigateTo('mission')}
              onStartNewMission={handleStartNewMission}
              onOpenSources={() => navigateTo('sources')}
            />
          )}

          {screen === 'sources' && (
            <div className="space-y-8">
              <LunarRoverSection />
              <SourcesScreen
                terrain={terrain}
                units={settings.units}
                onBackToMission={() => navigateTo('mission')}
              />
            </div>
          )}
        </ErrorBoundary>
      </main>

      <MissionOverlays
        activeModal={activeModal}
        onChangeModal={setActiveModal}
        settings={settings}
        onChangeSettings={handleUpdateSettings}
        canRestartMission={screen === 'mission'}
        onRestartMission={() => setRestartNonce((n) => n + 1)}
        audioEnabled={audioEnabled}
        onToggleAudio={handleToggleAudio}
        onOpenSources={() => navigateTo('sources')}
        onDismissGuide={handleDismissGuide}
      />
    </div>
  );
}
