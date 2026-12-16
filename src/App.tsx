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
  clearMissionReports,
  loadMissionReports,
  saveMissionReport,
} from './lib/missionHistory.ts';
import {
  hasSeenGuide,
  loadSettings,
  markGuideSeen,
  saveSettings,
  type AppSettings,
} from './lib/settings.ts';
import { validateTerrainJson, type TerrainData } from './lib/terrain.ts';
import type { MissionReportRecord, RunMetrics, ScreenId } from './types/mission.ts';
import { createInitialSkySettings, type SkySettingsState } from './types/sky.ts';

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
  const [manualModeRequested, setManualModeRequested] = useState(false);
  const [missionHistory, setMissionHistory] = useState<MissionReportRecord[]>(() =>
    loadMissionReports()
  );
  const [activeReport, setActiveReport] = useState<MissionReportRecord | null>(null);
  const [skySettings, setSkySettings] = useState<SkySettingsState>(() =>
    createInitialSkySettings()
  );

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
    return () => {
      lunarAudio.dispose();
    };
  }, [fetchTerrain]);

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

  const handleSaveMissionReport = useCallback((record: MissionReportRecord) => {
    const updated = saveMissionReport(record);
    setMissionHistory(updated);
    setActiveReport(record);
  }, []);

  const handleClearHistory = useCallback(() => {
    clearMissionReports();
    setMissionHistory([]);
  }, []);

  const handleStartNewMission = useCallback(() => {
    setPendingTaskRequest(null);
    setManualModeRequested(false);
    setActiveReport(null);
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
                onLandAtSite={(site) => {
                  setLandingSite(site);
                  setManualRun(null);
                  setAgentRun(null);
                  setActiveReport(null);
                  setPendingTaskRequest(null);
                  setManualModeRequested(false);
                  navigateTo('mission');
                }}
                onStartTaskPlan={(taskText, site) => {
                  setLandingSite(site);
                  setManualRun(null);
                  setAgentRun(null);
                  setActiveReport(null);
                  setManualModeRequested(false);
                  setPendingTaskRequest({ id: Date.now(), text: taskText });
                  navigateTo('mission', true);
                }}
                onStartManualDrive={(site) => {
                  setLandingSite(site);
                  setManualRun(null);
                  setAgentRun(null);
                  setActiveReport(null);
                  setPendingTaskRequest(null);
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
              initialManualMode={manualModeRequested}
              onClearInitialTask={() => {
                setPendingTaskRequest(null);
                setManualModeRequested(false);
              }}
              onSaveMissionReport={handleSaveMissionReport}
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
              onOpenDebrief={() => navigateTo('debrief')}
              onBackToGlobe={() => navigateTo('intro')}
            />
          )}

          {screen === 'history' && (
            <HistoryScreen
              reports={missionHistory}
              units={settings.units}
              onSelectReport={(report) => {
                setActiveReport(report);
                navigateTo('debrief');
              }}
              onClearHistory={handleClearHistory}
              onStartNewMission={handleStartNewMission}
            />
          )}

          {screen === 'debrief' && (
            <DebriefScreen
              manualRun={manualRun}
              agentRun={agentRun}
              activeReport={activeReport}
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
