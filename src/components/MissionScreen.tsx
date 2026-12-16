import {
  AlertTriangle,
  BarChart3,
  Bot,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  Layers,
  Moon,
  Play,
  Radar,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  Undo2,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  computeStraightLineBaseline,
  findSafeRouteAStar,
  type Point,
  type StraightLineBaseline,
} from '../lib/astar.ts';
import { lunarAudio } from '../lib/audio.ts';
import {
  buildRealLocalPatchGrid,
  find3DMissionGoal,
  isInsideSite5mZone,
  isInsideSouthPoleZone,
  LANDING_PRESETS,
  type LandingSite,
  type SurfaceContext,
} from '../lib/lunarTerrain3d.ts';
import { loadMoonHeightSource, type MoonHeightSource } from '../lib/moonLoader.ts';
import { computeMissionPar, evaluateMissionStars } from '../lib/realMissions.ts';
import type { ForwardSensorScan } from '../lib/roverSensing.ts';
import {
  formatDistanceValue,
  formatElevationValue,
  getDistanceUnitLabel,
  getElevationUnitLabel,
  type AppSettings,
} from '../lib/settings.ts';
import { validateTerrainJson, type TerrainData } from '../lib/terrain.ts';
import type { RunMetrics } from '../types/mission.ts';
import { InclinometerGauge } from './InclinometerGauge.tsx';
import {
  MissionDrive3DView,
  type AgentProgressReport,
  type CameraMode,
  type LiveTelemetry3D,
} from './MissionDrive3DView.tsx';
import { MissionMinimap } from './MissionMinimap.tsx';
import { TouchJoystick, type JoystickAxis } from './TouchJoystick.tsx';

interface MissionScreenProps {
  terrain: TerrainData | null;
  terrainLoading: boolean;
  terrainError: string | null;
  isLocalFile: boolean;
  landingSite: LandingSite;
  onSelectLandingSite: (site: LandingSite) => void;
  settings: AppSettings;
  paused: boolean;
  restartNonce: number;
  onRetryLoadTerrain: () => void;
  onLoadLocalTerrain: (data: TerrainData) => void;
  maxSlopeDeg: number;
  onChangeMaxSlopeDeg: (val: number) => void;
  start: Point | null;
  goal: Point | null;
  onChangeStart: (pt: Point | null) => void;
  onChangeGoal: (pt: Point | null) => void;
  manualRun: RunMetrics | null;
  agentRun: RunMetrics | null;
  onSaveManualRun: (run: RunMetrics | null) => void;
  onSaveAgentRun: (run: RunMetrics | null) => void;
  onOpenDebrief: () => void;
  onBackToGlobe: () => void;
}

const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  chase: 'დადევნება',
  cockpit: 'კაბინა',
  overhead: 'ზემოდან',
};

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor((totalSec * 10) % 10);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${tenths}`;
}

export function MissionScreen({
  terrain,
  isLocalFile,
  landingSite,
  onSelectLandingSite,
  settings,
  paused,
  restartNonce,
  onLoadLocalTerrain,
  maxSlopeDeg,
  onChangeMaxSlopeDeg,
  goal,
  onChangeStart,
  onChangeGoal,
  manualRun,
  agentRun,
  onSaveManualRun,
  onSaveAgentRun,
  onOpenDebrief,
  onBackToGlobe,
}: MissionScreenProps) {
  const [moonSource, setMoonSource] = useState<MoonHeightSource | null>(null);
  const [moonLoading, setMoonLoading] = useState(true);
  const [moonError, setMoonError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [showSlopeOverlay, setShowSlopeOverlay] = useState(true);
  const [illustrativeDetailEnabled, setIllustrativeDetailEnabled] = useState(true);
  const [rockAbundance, setRockAbundance] = useState(1.0);
  const [autoAgentActive, setAutoAgentActive] = useState(false);

  const [cautionDeg, setCautionDeg] = useState(15);
  const [forbiddenDeg, setForbiddenDeg] = useState(() =>
    maxSlopeDeg >= 10 && maxSlopeDeg <= 45 ? maxSlopeDeg : 25
  );
  const [sunAngleDeg, setSunAngleDeg] = useState(12);
  const [earthshineEnabled, setEarthshineEnabled] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);

  const [recoverSignal, setRecoverSignal] = useState(0);
  const [restartSignal, setRestartSignal] = useState(0);
  const [collisionFlashAt, setCollisionFlashAt] = useState(0);
  const [collisions, setCollisions] = useState(0);
  const [collisionAlert, setCollisionAlert] = useState<{
    reason: 'slope' | 'rock';
    slopeDeg: number;
    rockHeightM?: number;
  } | null>(null);
  const [goalReached, setGoalReached] = useState(false);

  const [agentPhase, setAgentPhase] = useState<'idle' | 'fetching' | 'done' | 'no_route'>(
    'idle'
  );
  const [agentError, setAgentError] = useState<string | null>(null);
  const [agentPath, setAgentPath] = useState<Point[]>([]);
  const [agentReport, setAgentReport] = useState<AgentProgressReport | null>(null);
  const [localFileError, setLocalFileError] = useState<string | null>(null);

  const [sensorScan, setSensorScan] = useState<ForwardSensorScan>({
    detections: [],
    nearestRockDistM: null,
    nearestBlockingRockDistM: null,
    nearestSteepSlopeDistM: null,
    steepestAheadDeg: 0,
    hasBlockingHazard: false,
    hasCautionHazard: false,
    minClearanceDistM: null,
  });

  const [telemetry, setTelemetry] = useState<LiveTelemetry3D>({
    eastM: 0,
    northM: 0,
    latDeg: landingSite.latDeg,
    lonDeg: landingSite.lonDeg,
    elevationMeters: 0,
    slopeDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    speedMps: 0,
    yawRad: 0,
    distanceKm: 0,
    illustrativeDetail: false,
    inSite5m: false,
    isBlocked: false,
  });

  const [trailCells, setTrailCells] = useState<Point[]>([]);
  const trailSlopesRef = useRef<number[]>([]);
  const trailHeightsRef = useRef<number[]>([]);
  const steepestSlopeRef = useRef<number>(0);
  const elapsedMsRef = useRef<number>(0);
  const [elapsedMs, setElapsedMs] = useState(0);

  const touchJoystickRef = useRef<JoystickAxis>({ throttle: 0, steer: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const prevRestartNonceRef = useRef(restartNonce);

  useEffect(() => {
    if (forbiddenDeg !== maxSlopeDeg) {
      onChangeMaxSlopeDeg(forbiddenDeg);
    }
  }, [forbiddenDeg, maxSlopeDeg, onChangeMaxSlopeDeg]);

  // Load NASA LRO LOLA 16-bit heights + Site01 5m DEM/slope + CGI color map
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    setMoonLoading(true);
    setMoonError(null);

    loadMoonHeightSource(ctrl.signal)
      .then((src) => {
        if (!cancelled) {
          setMoonSource(src);
          setMoonError(null);
        }
      })
      .catch((err) => {
        if (cancelled || (err as Error)?.name === 'AbortError') return;
        setMoonSource(null);
        setMoonError(
          err instanceof Error
            ? err.message
            : 'მთვარის LOLA მონაცემები ვერ ჩაიტვირთა.'
        );
      })
      .finally(() => {
        if (!cancelled) setMoonLoading(false);
      });

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [reloadNonce]);

  const surfaceContext: SurfaceContext | null = useMemo(() => {
    if (!moonSource) return null;
    return {
      landingLatDeg: landingSite.latDeg,
      landingLonDeg: landingSite.lonDeg,
      heightsMeters: moonSource.heightsMeters,
      heightWidth: moonSource.width,
      heightHeight: moonSource.height,
      meta: moonSource.meta,
      localTerrain: terrain,
      site5m: moonSource.site5m,
      colorRgba: moonSource.colorRgba,
      colorWidth: moonSource.colorWidth,
      colorHeight: moonSource.colorHeight,
    };
  }, [moonSource, landingSite.latDeg, landingSite.lonDeg, terrain]);

  const siteStartsInSite5m = useMemo(
    () =>
      isInsideSite5mZone(
        landingSite.latDeg,
        landingSite.lonDeg,
        moonSource?.site5m,
        moonSource?.meta.radiusKm ?? 1737.4
      ),
    [landingSite.latDeg, landingSite.lonDeg, moonSource?.site5m, moonSource?.meta.radiusKm]
  );

  const siteStartsInSouthPole80m = useMemo(
    () =>
      !siteStartsInSite5m &&
      isInsideSouthPoleZone(
        landingSite.latDeg,
        landingSite.lonDeg,
        terrain,
        moonSource?.meta.radiusKm ?? 1737.4
      ),
    [
      siteStartsInSite5m,
      landingSite.latDeg,
      landingSite.lonDeg,
      terrain,
      moonSource?.meta.radiusKm,
    ]
  );

  // Build real local topographic patch grid strictly from real DEM heights (5m -> 80m -> global)
  const patchGrid: TerrainData | null = useMemo(() => {
    if (!surfaceContext) return null;
    return buildRealLocalPatchGrid(surfaceContext, 0, 0);
  }, [surfaceContext]);

  const startCell: Point = useMemo(() => {
    const center = patchGrid ? Math.floor(patchGrid.size / 2) : 32;
    return { x: center, y: center };
  }, [patchGrid]);

  // Automatically pick a verifiable reachable goal beacon on site change
  useEffect(() => {
    if (!patchGrid) return;
    onChangeStart(startCell);
    const found = find3DMissionGoal(patchGrid, startCell, forbiddenDeg);
    if (found) {
      onChangeGoal(found.goalCell);
      setAgentPath(found.path);
      setAgentPhase('done');
      const astarRes = findSafeRouteAStar(patchGrid, {
        start: startCell,
        goal: found.goalCell,
        maxSlopeDeg: forbiddenDeg,
      });
      const base = computeStraightLineBaseline(
        {
          size: patchGrid.size,
          cellMeters: patchGrid.cellMeters,
          heights: patchGrid.heights,
        },
        startCell,
        found.goalCell,
        forbiddenDeg
      );
      if (astarRes.found) {
        const stepHeights = astarRes.path.map(
          (pt) => patchGrid.heights[pt.y * patchGrid.size + pt.x]
        );
        onSaveAgentRun({
          mode: 'agent',
          completed: true,
          found: true,
          distanceKm: astarRes.distanceKm,
          globalDistanceKm: astarRes.distanceKm,
          localDetours: 0,
          localDetourMeters: 0,
          collisions: 0,
          steepestSlopeDeg: astarRes.steepestSlopeDeg,
          elapsedMs: 0,
          path: astarRes.path,
          stepSlopesDeg: astarRes.stepSlopesDeg,
          stepHeights,
          maxSlopeLimitDeg: forbiddenDeg,
          exploredCount: astarRes.exploredCount,
          baseline: base,
        });
      } else {
        onSaveAgentRun(null);
      }
    } else {
      const fallback = Math.min(patchGrid.size - 4, startCell.x + 14);
      onChangeGoal({ x: fallback, y: Math.max(4, startCell.y - 12) });
      setAgentPath([]);
      setAgentPhase('idle');
      onSaveAgentRun(null);
    }
    setAutoAgentActive(false);
    setAgentReport(null);
    setAgentError(null);
    setCollisions(0);
    setCollisionAlert(null);
    setGoalReached(false);
    setTrailCells([startCell]);
    trailSlopesRef.current = [];
    trailHeightsRef.current = [];
    steepestSlopeRef.current = 0;
    elapsedMsRef.current = 0;
    setElapsedMs(0);
    onSaveManualRun(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patchGrid]);

  // Mission elapsed timer
  useEffect(() => {
    if (paused || goalReached || moonLoading || !surfaceContext) return;
    let last = Date.now();
    const id = window.setInterval(() => {
      const now = Date.now();
      elapsedMsRef.current += now - last;
      last = now;
      setElapsedMs(elapsedMsRef.current);
    }, 200);
    return () => window.clearInterval(id);
  }, [paused, goalReached, moonLoading, surfaceContext]);

  const baseline: StraightLineBaseline | null = useMemo(() => {
    if (!patchGrid || !goal) return null;
    return computeStraightLineBaseline(
      {
        size: patchGrid.size,
        cellMeters: patchGrid.cellMeters,
        heights: patchGrid.heights,
      },
      startCell,
      goal,
      forbiddenDeg
    );
  }, [patchGrid, startCell, goal, forbiddenDeg]);

  const missionPar = useMemo(() => {
    if (!patchGrid || !goal) return null;
    return computeMissionPar(patchGrid, startCell, goal, forbiddenDeg);
  }, [patchGrid, startCell, goal, forbiddenDeg]);

  const handleRestartMission = useCallback(() => {
    setAutoAgentActive(false);
    setAgentReport(null);
    setRestartSignal((n) => n + 1);
    setCollisions(0);
    setCollisionAlert(null);
    setCollisionFlashAt(0);
    setGoalReached(false);
    setTrailCells([startCell]);
    trailSlopesRef.current = [];
    trailHeightsRef.current = [];
    steepestSlopeRef.current = 0;
    elapsedMsRef.current = 0;
    setElapsedMs(0);
    onSaveManualRun(null);
  }, [startCell, onSaveManualRun]);

  useEffect(() => {
    if (restartNonce !== prevRestartNonceRef.current) {
      prevRestartNonceRef.current = restartNonce;
      handleRestartMission();
    }
  }, [restartNonce, handleRestartMission]);

  // Mission keyboard shortcuts: C (Camera Mode), R (Recover), O (Slope Overlay)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (paused) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        setCameraMode((m) =>
          m === 'chase' ? 'cockpit' : m === 'cockpit' ? 'overhead' : 'chase'
        );
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        setCollisionAlert(null);
        setRecoverSignal((n) => n + 1);
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        setShowSlopeOverlay((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paused]);

  const handleComputeAStar = useCallback(async () => {
    if (!patchGrid || !goal || agentPhase === 'fetching') return;
    fetchAbortRef.current?.abort();
    const ctrl = new AbortController();
    fetchAbortRef.current = ctrl;

    setAgentPhase('fetching');
    setAgentError(null);

    try {
      const resp = await fetch('/api/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          start: startCell,
          goal,
          maxSlopeDeg: forbiddenDeg,
          size: patchGrid.size,
          cellMeters: patchGrid.cellMeters,
          source: patchGrid.source,
          product: patchGrid.product,
          heights: patchGrid.heights,
        }),
        signal: ctrl.signal,
      });

      const data = (await resp.json()) as {
        ok: boolean;
        error?: string;
        found?: boolean;
        reason?: string | null;
        path?: Point[];
        distanceKm?: number;
        steepestSlopeDeg?: number;
        stepSlopesDeg?: number[];
        exploredCount?: number;
        straightLineBaseline?: StraightLineBaseline;
      };
      if (ctrl.signal.aborted) return;

      if (!resp.ok || !data.ok) {
        setAgentPhase('idle');
        setAgentError(data.error || 'A* მარშრუტის გამოთვლა ვერ მოხერხდა.');
        return;
      }

      if (!data.found || !data.path) {
        setAgentPath([]);
        setAgentPhase('no_route');
        setAgentError(
          data.reason ||
            `აკრძალული ${forbiddenDeg}° ზღვარში უსაფრთხო გზა ვერ მოიძებნა.`
        );
        onSaveAgentRun({
          mode: 'agent',
          completed: true,
          found: false,
          distanceKm: 0,
          collisions: 0,
          steepestSlopeDeg: 0,
          elapsedMs: 0,
          path: [],
          stepSlopesDeg: [],
          stepHeights: [],
          maxSlopeLimitDeg: forbiddenDeg,
          exploredCount: data.exploredCount,
          baseline: data.straightLineBaseline ?? baseline,
        });
        return;
      }

      setAgentPath(data.path);
      setAgentPhase('done');
      const stepHeights = data.path.map(
        (pt) => patchGrid.heights[pt.y * patchGrid.size + pt.x]
      );
      onSaveAgentRun({
        mode: 'agent',
        completed: true,
        found: true,
        distanceKm: data.distanceKm ?? 0,
        globalDistanceKm: data.distanceKm ?? 0,
        localDetours: 0,
        localDetourMeters: 0,
        collisions: 0,
        steepestSlopeDeg: data.steepestSlopeDeg ?? 0,
        elapsedMs: 0,
        path: data.path,
        stepSlopesDeg: data.stepSlopesDeg ?? [],
        stepHeights,
        maxSlopeLimitDeg: forbiddenDeg,
        exploredCount: data.exploredCount,
        baseline: data.straightLineBaseline ?? baseline,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setAgentPhase('idle');
      setAgentError('მარშრუტის სერვისთან კავშირი ვერ დამყარდა.');
    }
  }, [patchGrid, startCell, goal, forbiddenDeg, agentPhase, baseline, onSaveAgentRun]);

  useEffect(() => {
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, []);

  const saveCurrentManualMetrics = useCallback(
    (completedFlag: boolean) => {
      const starEval =
        missionPar && missionPar.found
          ? evaluateMissionStars(
              telemetry.distanceKm,
              collisions,
              missionPar.parDistanceKm,
              missionPar.parCollisions
            )
          : null;
      onSaveManualRun({
        mode: 'manual',
        completed: completedFlag,
        found: true,
        distanceKm: telemetry.distanceKm,
        collisions,
        steepestSlopeDeg: steepestSlopeRef.current,
        elapsedMs: elapsedMsRef.current,
        path: trailCells,
        stepSlopesDeg: trailSlopesRef.current,
        stepHeights: trailHeightsRef.current,
        maxSlopeLimitDeg: forbiddenDeg,
        baseline,
        missionTitle: landingSite.label,
        parDistanceKm: missionPar?.found ? missionPar.parDistanceKm : undefined,
        parCollisions: missionPar?.found ? missionPar.parCollisions : undefined,
        stars: starEval?.stars,
      });
    },
    [
      missionPar,
      telemetry.distanceKm,
      collisions,
      trailCells,
      forbiddenDeg,
      baseline,
      landingSite.label,
      onSaveManualRun,
    ]
  );

  const handleOpenDebriefWithSync = () => {
    if (!manualRun || trailCells.length > 1) {
      saveCurrentManualMetrics(goalReached);
    }
    onOpenDebrief();
  };

  const handleAgentStateChange = useCallback(
    (report: AgentProgressReport) => {
      setAgentReport(report);
      if (!report.active && autoAgentActive) {
        setAutoAgentActive(false);
      }
      if (agentRun && agentRun.found) {
        onSaveAgentRun({
          ...agentRun,
          globalDistanceKm:
            report.globalDistanceKm > 0
              ? report.globalDistanceKm
              : agentRun.globalDistanceKm ?? agentRun.distanceKm,
          distanceKm:
            report.actualDistanceKm > 0
              ? report.actualDistanceKm
              : agentRun.distanceKm,
          localDetours: report.localDetours,
          localDetourMeters: report.localDetourMeters,
          collisions: report.collisions,
        });
      }
    },
    [autoAgentActive, agentRun, onSaveAgentRun]
  );

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLocalFileError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const validated = validateTerrainJson(parsed);
      if (!validated.ok) {
        setLocalFileError(validated.error);
        return;
      }
      onLoadLocalTerrain(validated.data);
      const spPreset =
        LANDING_PRESETS.find((p) => p.id === 'south-pole') ?? LANDING_PRESETS[0];
      onSelectLandingSite({
        latDeg: spPreset.latDeg,
        lonDeg: spPreset.lonDeg,
        label: spPreset.label,
        presetId: spPreset.id,
      });
    } catch {
      setLocalFileError(
        'არჩეული ფაილი არ არის ვალიდური JSON. აირჩიეთ სწორი terrain.json ფაილი.'
      );
    } finally {
      e.target.value = '';
    }
  };

  if (moonLoading) {
    return (
      <section className="w-full flex-1 min-h-0 flex items-center justify-center bg-[#020308] px-6">
        <div className="text-center space-y-2">
          <p className="text-sm text-[#E8EEF5]">იტვირთება 3D მთვარის რელიეფი...</p>
          <p className="text-xs text-[#8C8A86]">
            public/data/moon_heights.png + Site01 5 მ (site_heights.png / site_slope.png)
          </p>
        </div>
      </section>
    );
  }

  if (moonError || !surfaceContext || !patchGrid) {
    return (
      <section className="max-w-xl mx-auto px-4 sm:px-6 py-14">
        <div className="border border-[#E5533D]/50 bg-[#05070D] p-6 sm:p-8 space-y-5">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="w-5 h-5 text-[#E5533D] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-lg font-semibold text-[#E8EEF5] mb-1.5">
                3D რელიეფის მონაცემები ვერ ჩაიტვირთა
              </h2>
              <p className="text-sm text-[#E8EEF5]/90 leading-relaxed">
                {moonError || 'საჭირო LOLA ფაილები ვერ მოიძებნა.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#F2A541] text-[#05070D] text-sm font-semibold rounded-sm hover:bg-[#F2A541]/90 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>ხელახლა ცდა</span>
            </button>
            <button
              type="button"
              onClick={onBackToGlobe}
              className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#8C8A86]/45 text-sm text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm cursor-pointer"
            >
              <Globe className="w-4 h-4" aria-hidden="true" />
              <span>3D გლობუსზე დაბრუნება</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  const distUnit = getDistanceUnitLabel(settings.units);
  const elevUnit = getElevationUnitLabel(settings.units);

  const half = (patchGrid.size - 1) / 2;
  const roverGridCell = {
    gx: Math.max(0, Math.min(patchGrid.size - 1, half + telemetry.eastM / patchGrid.cellMeters)),
    gy: Math.max(0, Math.min(patchGrid.size - 1, half - telemetry.northM / patchGrid.cellMeters)),
  };

  const latLabel = `${Math.abs(telemetry.latDeg).toFixed(3)}° ${
    telemetry.latDeg >= 0 ? 'ჩ.გ.' : 'ს.გ.'
  }`;
  const lonLabel = `${Math.abs(telemetry.lonDeg).toFixed(3)}° ${
    telemetry.lonDeg >= 0 ? 'ა.გ.' : 'დ.გ.'
  }`;

  const sensorBorder = sensorScan.hasBlockingHazard
    ? 'border-[#E5533D] text-[#E5533D]'
    : sensorScan.hasCautionHazard
      ? 'border-[#F2A541] text-[#F2A541]'
      : 'border-[#5FD0C5]/50 text-[#5FD0C5]';

  return (
    <section className="relative w-full flex-1 min-h-0 bg-[#020308] overflow-hidden select-none">
      {/* FULL-SCREEN REAL 3D SURFACE VIEWPORT */}
      <MissionDrive3DView
        surfaceContext={surfaceContext}
        patchGrid={patchGrid}
        goalCell={goal}
        agentPath={agentPath}
        cameraMode={cameraMode}
        showSlopeOverlay={showSlopeOverlay}
        illustrativeDetailEnabled={illustrativeDetailEnabled}
        rockAbundance={rockAbundance}
        autoAgentActive={autoAgentActive}
        cautionDeg={cautionDeg}
        forbiddenDeg={forbiddenDeg}
        sunAngleDeg={sunAngleDeg}
        earthshineEnabled={earthshineEnabled}
        quality={settings.quality}
        sensitivity={settings.sensitivity}
        paused={paused}
        recoverSignal={recoverSignal}
        restartSignal={restartSignal}
        collisionFlashAt={collisionFlashAt}
        touchJoystickRef={touchJoystickRef}
        onTelemetry={(next) => {
          setTelemetry(next);
          if (next.slopeDeg > steepestSlopeRef.current) {
            steepestSlopeRef.current = next.slopeDeg;
          }
        }}
        onSensorUpdate={setSensorScan}
        onAgentStateChange={handleAgentStateChange}
        onCollision={(slopeDeg, reason = 'slope', rockHeightM) => {
          setCollisions((c) => c + 1);
          setCollisionAlert({ reason, slopeDeg, rockHeightM });
          setCollisionFlashAt(Date.now());
        }}
        onTrailSample={(eastM, northM, slopeDeg, elevMeters) => {
          const cx = Math.max(
            0,
            Math.min(patchGrid.size - 1, Math.round(half + eastM / patchGrid.cellMeters))
          );
          const cy = Math.max(
            0,
            Math.min(patchGrid.size - 1, Math.round(half - northM / patchGrid.cellMeters))
          );
          setTrailCells((prev) => [...prev, { x: cx, y: cy }]);
          trailSlopesRef.current.push(slopeDeg);
          trailHeightsRef.current.push(elevMeters);
        }}
        onGoalReached={() => {
          setGoalReached(true);
          saveCurrentManualMetrics(true);
        }}
      />

      {/* TOP HUD ROW: Clean non-overlapping layout at 375px and 1440px */}
      <div className="pointer-events-none absolute top-2 left-2 right-2 sm:top-2.5 sm:left-2.5 sm:right-2.5 z-15 flex items-start justify-between gap-1.5 sm:gap-2.5">
        {/* TOP-LEFT HUD: Site Name, Lat/Lon, Resolution Note & Alerts */}
        <div className="flex-1 min-w-0 max-w-[186px] sm:max-w-[350px] flex flex-col gap-1.5">
          <div className="pointer-events-auto bg-[#05070D]/90 border border-[#8C8A86]/35 px-2 sm:px-3 py-1.5 sm:py-2 space-y-1">
            <div className="flex items-center justify-between gap-1.5 sm:gap-2">
              <h1 className="text-[11px] sm:text-sm font-semibold text-[#E8EEF5] truncate">
                {landingSite.label}
              </h1>
              <button
                type="button"
                onClick={onBackToGlobe}
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 border border-[#8C8A86]/40 text-[10px] sm:text-[11px] text-[#E8EEF5] hover:border-[#F2A541] hover:text-[#F2A541] rounded-sm shrink-0 cursor-pointer"
                title="3D გლობუსზე დაბრუნება"
              >
                <Globe className="w-3 h-3" aria-hidden="true" />
                <span className="hidden sm:inline">გლობუსი</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] sm:text-[11px] font-mono tabular-nums text-[#E8EEF5]">
              <span>{latLabel}</span>
              <span>{lonLabel}</span>
              <span className="text-[#5FD0C5]">
                {formatElevationValue(telemetry.elevationMeters, settings.units, 0)} {elevUnit}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1 pt-0.5 text-[9px] sm:text-[10px]">
              {telemetry.inSite5m || siteStartsInSite5m ? (
                <span className="px-1.5 py-0.5 border border-[#5FD0C5]/55 text-[#5FD0C5] leading-tight">
                  5 მ რუკა; პიქსელების ~90% ინტერპოლირებულია
                </span>
              ) : !telemetry.illustrativeDetail || siteStartsInSouthPole80m ? (
                <span className="px-1.5 py-0.5 border border-[#5FD0C5]/50 text-[#5FD0C5]">
                  80 მ რეალური LOLA {isLocalFile ? '(ლოკალური)' : ''}
                </span>
              ) : (
                <span className="px-1.5 py-0.5 border border-[#8C8A86]/40 text-[#E8EEF5]">
                  LOLA 16-ბიტი · გლობალური
                </span>
              )}

              {illustrativeDetailEnabled && (
                <span
                  className="px-1.5 py-0.5 border border-[#F2A541]/45 text-[#F2A541]"
                  title="რეგოლითის ფაქტურა, მიკრო-კრატერები, კვალი და სტატისტიკური ქვები საილუსტრაციოა"
                >
                  ილუსტრაციული დეტალი
                </span>
              )}
            </div>
          </div>

          {/* Autonomous Agent Live Detour Telemetry Banner */}
          {(autoAgentActive || (agentReport && agentReport.localDetours > 0)) && (
            <div className="pointer-events-auto bg-[#05070D]/92 border border-[#5FD0C5]/55 px-2 sm:px-3 py-1.5 text-[10px] sm:text-[11px] space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[#5FD0C5] font-medium">
                <span>
                  {autoAgentActive
                    ? agentReport?.detourActive
                      ? 'აგენტი: ლოკალური შემოვლა'
                      : 'აგენტი: A* მარშრუტზე სვლა'
                    : 'აგენტის გავლა'}
                </span>
                {autoAgentActive && (
                  <span className="font-mono text-[10px] text-[#8C8A86]">WASD აჩერებს</span>
                )}
              </div>
              {agentReport && (
                <div className="flex flex-wrap gap-x-2.5 text-[#E8EEF5] font-mono tabular-nums">
                  <span>A*: {agentReport.globalDistanceKm.toFixed(2)} კმ</span>
                  <span>
                    შემოვლა: {agentReport.localDetours} ({agentReport.localDetourMeters.toFixed(0)} მ)
                  </span>
                  <span>შეჯახება: {agentReport.collisions}</span>
                </div>
              )}
            </div>
          )}

          {/* Collision Alert (Slope >= forbidden OR Boulder > 0.36m) */}
          {(collisionAlert !== null || telemetry.isBlocked) && (
            <div
              role="alert"
              className="pointer-events-auto bg-[#05070D]/95 border border-[#E5533D] px-2.5 sm:px-3 py-2 space-y-2"
            >
              <div className="flex items-start gap-2 text-xs text-[#E8EEF5]">
                <AlertTriangle className="w-4 h-4 text-[#E5533D] shrink-0 mt-0.5" />
                <div>
                  {collisionAlert?.reason === 'rock' ? (
                    <>
                      <p className="font-semibold text-[#E5533D]">
                        დაბრკოლება: ქვა ({(collisionAlert.rockHeightM ?? 0.4).toFixed(2)} მ &gt; 0.36 მ)
                      </p>
                      <p className="text-[11px] text-[#8C8A86]">
                        როვერი გაჩერდა. უკან სვლა (S) ან უსაფრთხო დაბრუნება [R].
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-semibold text-[#E5533D]">
                        აკრძალული ფერდობი ({(collisionAlert?.slopeDeg ?? telemetry.slopeDeg).toFixed(1)}° ≥ {forbiddenDeg}°)
                      </p>
                      <p className="text-[11px] text-[#8C8A86]">
                        როვერი გაჩერდა. უსაფრთხო პოზიციაზე დასაბრუნებლად დააჭირეთ R-ს.
                      </p>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCollisionAlert(null);
                  setRecoverSignal((n) => n + 1);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#E5533D] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#E5533D]/90 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>დაბრუნება [R]</span>
              </button>
            </div>
          )}

          {/* Goal Reached Celebration Banner */}
          {goalReached && (
            <div className="pointer-events-auto bg-[#05070D]/95 border border-[#5FD0C5] px-2.5 sm:px-3 py-2 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#5FD0C5]">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>მიზანი მიღწეულია!</span>
              </div>
              <button
                type="button"
                onClick={handleOpenDebriefWithSync}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 cursor-pointer"
              >
                <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>შედარების ნახვა</span>
              </button>
            </div>
          )}
        </div>

        {/* TOP-RIGHT HUD: Inclinometer + Live Telemetry + 15m Sensor + Quick Toggles */}
        <div className="shrink-0 flex flex-col items-end gap-1.5">
          <div className="pointer-events-auto flex flex-col sm:flex-row items-end sm:items-stretch gap-1.5">
            <InclinometerGauge
              pitchDeg={telemetry.pitchDeg}
              rollDeg={telemetry.rollDeg}
              slopeDeg={telemetry.slopeDeg}
              cautionDeg={cautionDeg}
              forbiddenDeg={forbiddenDeg}
            />

            <div className="bg-[#05070D]/90 border border-[#8C8A86]/35 px-2 sm:px-2.5 py-1.5 sm:py-2 grid grid-cols-2 gap-x-2 sm:gap-x-3 gap-y-1 text-[10px] sm:text-[11px] w-[142px] sm:w-auto sm:min-w-[152px]">
              <div>
                <span className="text-[#8C8A86] block text-[9px] sm:text-[10px]">მანძილი</span>
                <span className="font-mono tabular-nums text-[#E8EEF5] font-semibold">
                  {formatDistanceValue(telemetry.distanceKm, settings.units, 2)} {distUnit}
                </span>
              </div>
              <div>
                <span className="text-[#8C8A86] block text-[9px] sm:text-[10px]">სიჩქარე</span>
                <span className="font-mono tabular-nums text-[#E8EEF5] font-semibold">
                  {Math.abs(telemetry.speedMps).toFixed(1)} მ/წმ
                </span>
              </div>
              <div>
                <span className="text-[#8C8A86] block text-[9px] sm:text-[10px]">შეჯახება</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    collisions > 0 ? 'text-[#E5533D]' : 'text-[#5FD0C5]'
                  }`}
                >
                  {collisions}
                </span>
              </div>
              <div>
                <span className="text-[#8C8A86] block text-[9px] sm:text-[10px]">დრო</span>
                <span className="font-mono tabular-nums text-[#E8EEF5]">
                  {formatDuration(elapsedMs)}
                </span>
              </div>
            </div>
          </div>

          {/* Simulated 15m Forward Lidar Sensor HUD Readout */}
          <div
            className={`pointer-events-auto bg-[#05070D]/92 border px-2 sm:px-2.5 py-1 flex items-center gap-1.5 text-[10px] sm:text-[11px] max-w-[162px] sm:max-w-none ${sensorBorder}`}
            title="სიმულირებული წინა 15 მ ლაზარული სენსორი"
          >
            <Radar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="font-mono tabular-nums truncate">
              {sensorScan.minClearanceDistM !== null
                ? `${sensorScan.hasBlockingHazard ? 'საფრთხე' : 'დაბრკოლება'} ${sensorScan.minClearanceDistM.toFixed(1)} მ`
                : '15 მ სუფთაა'}
            </span>
          </div>

          {/* Camera Mode, Slope Overlay & Illustrative Detail Toggles */}
          <div className="pointer-events-auto flex flex-wrap justify-end items-center gap-1 sm:gap-1.5 max-w-[172px] sm:max-w-none">
            <button
              type="button"
              onClick={() =>
                setCameraMode((m) =>
                  m === 'chase' ? 'cockpit' : m === 'cockpit' ? 'overhead' : 'chase'
                )
              }
              className="inline-flex items-center gap-1 px-1.5 sm:px-2.5 py-1 sm:py-1.5 bg-[#05070D]/90 border border-[#8C8A86]/35 text-[10px] sm:text-[11px] text-[#E8EEF5] hover:border-[#F2A541] rounded-sm cursor-pointer"
              title="კამერის რეჟიმი [C]"
            >
              <Camera className="w-3 sm:w-3.5 h-3 sm:h-3.5 text-[#F2A541]" aria-hidden="true" />
              <span>{CAMERA_MODE_LABELS[cameraMode]}</span>
              <span className="hidden sm:inline">[C]</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSlopeOverlay((v) => !v)}
              className={`inline-flex items-center gap-1 px-1.5 sm:px-2.5 py-1 sm:py-1.5 bg-[#05070D]/90 border text-[10px] sm:text-[11px] rounded-sm cursor-pointer ${
                showSlopeOverlay
                  ? 'border-[#5FD0C5]/65 text-[#5FD0C5]'
                  : 'border-[#8C8A86]/35 text-[#8C8A86] hover:text-[#E8EEF5]'
              }`}
              title="დახრილობის ფენა [O]"
            >
              <Layers className="w-3 sm:w-3.5 h-3 sm:h-3.5" aria-hidden="true" />
              <span>ფენა</span>
              <span className="hidden sm:inline">[O]</span>
            </button>

            <button
              type="button"
              aria-pressed={illustrativeDetailEnabled}
              onClick={() => setIllustrativeDetailEnabled((v) => !v)}
              className={`inline-flex items-center gap-1 px-1.5 sm:px-2.5 py-1 sm:py-1.5 bg-[#05070D]/90 border text-[10px] sm:text-[11px] rounded-sm cursor-pointer ${
                illustrativeDetailEnabled
                  ? 'border-[#F2A541]/65 text-[#F2A541]'
                  : 'border-[#8C8A86]/35 text-[#8C8A86] hover:text-[#E8EEF5]'
              }`}
              title="გამორთეთ არარეალური ვიზუალური დეტალები (ფაქტურა, ქვები, კვალი, ვარსკვლავები) მხოლოდ რეალური DEM-ის სანახავად"
            >
              {illustrativeDetailEnabled ? (
                <Eye className="w-3 sm:w-3.5 h-3 sm:h-3.5" aria-hidden="true" />
              ) : (
                <EyeOff className="w-3 sm:w-3.5 h-3 sm:h-3.5" aria-hidden="true" />
              )}
              <span>ილუსტრაციული დეტალი</span>
            </button>
          </div>
        </div>
      </div>

      {/* BOTTOM-LEFT: Tactical Minimap */}
      <div className="pointer-events-none absolute bottom-24 sm:bottom-12 left-2 sm:left-2.5 z-15">
        <div className="pointer-events-auto">
          <MissionMinimap
            patchGrid={patchGrid}
            roverCell={roverGridCell}
            roverYawRad={telemetry.yawRad}
            goalCell={goal}
            trailCells={trailCells}
            agentPath={agentPath}
            cautionDeg={cautionDeg}
            forbiddenDeg={forbiddenDeg}
            showSlopeOverlay={showSlopeOverlay}
            onPickGoalCell={(pt) => {
              onChangeGoal(pt);
              setGoalReached(false);
              setAutoAgentActive(false);
              setAgentPath([]);
              setAgentPhase('idle');
              onSaveAgentRun(null);
            }}
          />
        </div>
      </div>

      {/* BOTTOM-RIGHT (mobile & tablet <1024px): Analog Touch Joystick */}
      <div className="lg:hidden pointer-events-none absolute bottom-24 sm:bottom-14 right-3 z-15">
        <div className="pointer-events-auto">
          <TouchJoystick
            disabled={paused}
            onChange={(axis) => {
              touchJoystickRef.current = axis;
            }}
          />
        </div>
      </div>

      {/* BOTTOM CONTROL DOCK + COLLAPSIBLE SIMULATION SLIDERS */}
      <div className="pointer-events-none absolute bottom-2 left-2.5 right-2.5 z-20 flex flex-col items-center">
        {controlsOpen && (
          <div className="pointer-events-auto mb-1.5 w-[min(100%,700px)] max-h-[65dvh] overflow-y-auto bg-[#05070D]/95 border border-[#8C8A86]/40 p-3.5 space-y-3 text-xs">
            {/* Quick Site Switcher */}
            <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-[#8C8A86]/20">
              <span className="text-[11px] text-[#8C8A86] mr-1">დაშვების ზონები:</span>
              {LANDING_PRESETS.map((preset) => {
                const active =
                  Math.abs(preset.latDeg - landingSite.latDeg) < 0.05 &&
                  Math.abs(preset.lonDeg - landingSite.lonDeg) < 0.05;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      onSelectLandingSite({
                        latDeg: preset.latDeg,
                        lonDeg: preset.lonDeg,
                        label: preset.label,
                        presetId: preset.id,
                      })
                    }
                    className={`px-2 py-1 text-[11px] border rounded-sm cursor-pointer ${
                      active
                        ? 'border-[#F2A541] bg-[#F2A541]/15 text-[#F2A541]'
                        : 'border-[#8C8A86]/35 text-[#8C8A86] hover:text-[#E8EEF5]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="ml-auto inline-flex items-center gap-1 px-2 py-1 border border-[#8C8A86]/35 text-[11px] text-[#E8EEF5] hover:border-[#5FD0C5] rounded-sm cursor-pointer"
              >
                <FolderOpen className="w-3 h-3" aria-hidden="true" />
                <span>80 მ JSON</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={handleFileChange}
              />
            </div>

            {localFileError && (
              <p className="text-[11px] text-[#E5533D]" role="alert">
                {localFileError}
              </p>
            )}

            {/* Caution, Forbidden Slope & Statistical Rock Abundance Sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="caution-slope" className="text-[#F2A541] font-medium">
                    გაფრთხილების დახრა
                  </label>
                  <span className="font-mono tabular-nums text-[#E8EEF5]">{cautionDeg}°</span>
                </div>
                <input
                  id="caution-slope"
                  type="range"
                  min={5}
                  max={Math.max(5, forbiddenDeg - 2)}
                  step={1}
                  value={cautionDeg}
                  onChange={(e) => setCautionDeg(Number(e.target.value))}
                  className="lunar-slider w-full"
                />
                <p className="text-[10px] text-[#8C8A86] mt-0.5">
                  სიმულაციის დაშვება (ნაგულისხმევი 15°)
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="forbidden-slope" className="text-[#E5533D] font-medium">
                    აკრძალული დახრა
                  </label>
                  <span className="font-mono tabular-nums text-[#E8EEF5]">{forbiddenDeg}°</span>
                </div>
                <input
                  id="forbidden-slope"
                  type="range"
                  min={Math.min(40, cautionDeg + 2)}
                  max={45}
                  step={1}
                  value={forbiddenDeg}
                  onChange={(e) => setForbiddenDeg(Number(e.target.value))}
                  className="lunar-slider w-full"
                />
                <p className="text-[10px] text-[#8C8A86] mt-0.5">
                  სიმულაციის დაშვება (25°) · შეჯახების ზღვარი
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="rock-abundance" className="text-[#E8EEF5] font-medium">
                    ქვების სიმჭიდროვე
                  </label>
                  <span className="font-mono tabular-nums text-[#F2A541]">
                    {rockAbundance.toFixed(1)}×
                  </span>
                </div>
                <input
                  id="rock-abundance"
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={rockAbundance}
                  onChange={(e) => setRockAbundance(Number(e.target.value))}
                  className="lunar-slider w-full"
                />
                <p className="text-[10px] text-[#8C8A86] mt-0.5 leading-snug">
                  სტატისტიკური მოდელი (არ არის რეალური პოზიციები)
                </p>
              </div>
            </div>

            {/* Sun Angle & Earthshine */}
            <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-[#8C8A86]/20">
              <label
                htmlFor="surface-sun-angle"
                className="inline-flex items-center gap-1.5 text-[11px] text-[#E8EEF5] shrink-0"
              >
                <Sun className="w-3.5 h-3.5 text-[#F2A541]" aria-hidden="true" />
                <span>მზის კუთხე</span>
              </label>
              <input
                id="surface-sun-angle"
                type="range"
                min={2}
                max={75}
                step={1}
                value={sunAngleDeg}
                onChange={(e) => setSunAngleDeg(Number(e.target.value))}
                className="lunar-slider flex-1 min-w-[120px]"
              />
              <span className="font-mono tabular-nums text-[11px] text-[#E8EEF5] w-8 text-right">
                {sunAngleDeg}°
              </span>

              <button
                type="button"
                onClick={() => setEarthshineEnabled((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 border rounded-sm text-[11px] cursor-pointer ${
                  earthshineEnabled
                    ? 'border-[#5FD0C5] bg-[#5FD0C5]/12 text-[#5FD0C5]'
                    : 'border-[#8C8A86]/35 text-[#8C8A86] hover:text-[#E8EEF5]'
                }`}
              >
                <Moon className="w-3 h-3" aria-hidden="true" />
                <span>დედამიწის ნათება</span>
              </button>
            </div>

            {agentError && (
              <p className="text-[11px] text-[#E5533D]" role="alert">
                {agentError}
              </p>
            )}
          </div>
        )}

        {/* Primary Action Strip */}
        <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 sm:gap-1.5 bg-[#05070D]/92 border border-[#8C8A86]/35 px-2 sm:px-2.5 py-1.5">
          <span className="hidden md:inline text-[11px] text-[#8C8A86] px-1.5">
            <span className="font-mono text-[#E8EEF5]">WASD</span>/ისრები: მართვა ·{' '}
            <span className="font-mono text-[#E8EEF5]">R</span>: დაბრუნება
          </span>

          <button
            type="button"
            disabled={agentPhase === 'fetching' || !goal}
            onClick={() => void handleComputeAStar()}
            className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 bg-[#F2A541] text-[#05070D] text-[11px] sm:text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 disabled:opacity-45 cursor-pointer"
          >
            <Bot className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {agentPhase === 'fetching' ? 'ითვლება...' : 'A* მარშრუტი'}
            </span>
          </button>

          <button
            type="button"
            disabled={!goal || agentPath.length < 2}
            onClick={() => setAutoAgentActive((v) => !v)}
            className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 border text-[11px] sm:text-xs font-medium rounded-sm cursor-pointer disabled:opacity-40 ${
              autoAgentActive
                ? 'border-[#E5533D] bg-[#E5533D]/15 text-[#E5533D]'
                : 'border-[#5FD0C5]/65 text-[#5FD0C5] hover:bg-[#5FD0C5]/10'
            }`}
            title="აგენტი მიჰყვება A*-ს და 15 მ სენსორით უვლის ქვებს გვერდს"
          >
            {autoAgentActive ? (
              <Square className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Play className="w-3 h-3" aria-hidden="true" />
            )}
            <span>{autoAgentActive ? 'გაჩერება' : 'აგენტის ტარება'}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenDebriefWithSync}
            className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 border border-[#8C8A86]/45 text-[#E8EEF5] text-[11px] sm:text-xs rounded-sm hover:border-[#5FD0C5] hover:text-[#5FD0C5] cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>შედარება</span>
          </button>

          <button
            type="button"
            onClick={handleRestartMission}
            className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 border border-[#8C8A86]/35 text-[11px] sm:text-xs text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm cursor-pointer"
            title="მისიის თავიდან დაწყება"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">თავიდან</span>
          </button>

          <button
            type="button"
            aria-expanded={controlsOpen}
            onClick={() => setControlsOpen((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 border text-[11px] sm:text-xs rounded-sm cursor-pointer ${
              controlsOpen
                ? 'border-[#F2A541] text-[#F2A541]'
                : 'border-[#8C8A86]/35 text-[#E8EEF5] hover:border-[#E8EEF5]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">პარამეტრები</span>
            {controlsOpen ? (
              <ChevronDown className="w-3 h-3" aria-hidden="true" />
            ) : (
              <ChevronUp className="w-3 h-3" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
