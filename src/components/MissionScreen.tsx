import {
  AlertTriangle,
  ArrowUp,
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
  Images,
  Layers,
  MessageSquare,
  Moon,
  Pause,
  PictureInPicture2,
  Play,
  Radar,
  RefreshCw,
  RotateCcw,
  Route,
  Send,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  Undo2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import type {
  AgentActionBundle,
  AgentToolTraceStep,
} from '../lib/agentService.ts';
import {
  computeStraightLineBaseline,
  findSafeRouteAStar,
  type PlanningMode,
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
import { createReportRecord } from '../lib/missionHistory.ts';
import {
  createMissionId,
  deletePhotoFromMissionStore,
  savePhotoToMissionStore,
  upsertMissionFolder,
} from '../lib/missionStore.ts';
import { loadMoonHeightSource, type MoonHeightSource } from '../lib/moonLoader.ts';
import {
  assignWaypointLetters,
  clearMissionDraft,
  createStartWaypoint,
  createWaypointFromCell,
  formatDurationKa,
  loadMissionDraft,
  MAX_WAYPOINTS,
  moveWaypoint,
  optimizeWaypointOrder,
  planMultiLegMission,
  removeWaypointById,
  reorderWaypoints,
  saveMissionDraft,
  type MultiLegPlanResult,
  type UnsafeLegRecoveryOptions,
} from '../lib/multiWaypoint.ts';
import { computeMissionPar, evaluateMissionStars } from '../lib/realMissions.ts';
import type {
  ForwardSensorScan,
  LandformClass,
  RoverPerception,
} from '../lib/roverSensing.ts';
import {
  formatDistanceValue,
  formatElevationValue,
  getDistanceUnitLabel,
  getElevationUnitLabel,
  type AppSettings,
} from '../lib/settings.ts';
import { computeSkyEphemeris } from '../lib/astronomySky.ts';
import { validateTerrainJson, type TerrainData } from '../lib/terrain.ts';
import { cellToPatchLatLon, latLonToPatchCell } from '../lib/terrainFeatures.ts';
import type {
  LegExecutionRecord,
  MissionCycleStage,
  MissionPhotoSummary,
  MissionPlan,
  MissionReportRecord,
  MissionRunLog,
  MissionWaypoint,
  PhotoScheduleRule,
  PhotoTriggerKind,
  PlannedMissionLeg,
  RunEventEntry,
  RunEventKind,
  RunMetrics,
  StoredMissionPhoto,
  TrackSampleRow,
  WaypointActionKind,
  WaypointOptimizationResult,
} from '../types/mission.ts';
import { createInitialSkySettings, type SkySettingsState } from '../types/sky.ts';
import { InclinometerGauge } from './InclinometerGauge.tsx';
import type { QueuedGlobeWaypoint } from './IntroMoonScreen.tsx';
import {
  MissionDrive3DView,
  type AgentProgressReport,
  type CameraMode,
  type LiveTelemetry3D,
} from './MissionDrive3DView.tsx';
import { MissionMinimap } from './MissionMinimap.tsx';
import { PhotoGalleryPanel } from './PhotoGalleryPanel.tsx';
import { SkyControlPanel } from './SkyControlPanel.tsx';
import { TouchJoystick, type JoystickAxis } from './TouchJoystick.tsx';
import { WaypointPanel } from './WaypointPanel.tsx';

interface MissionScreenProps {
  terrain: TerrainData | null;
  terrainLoading: boolean;
  terrainError: string | null;
  isLocalFile: boolean;
  landingSite: LandingSite;
  onSelectLandingSite: (site: LandingSite) => void;
  settings: AppSettings;
  skySettings?: SkySettingsState;
  onChangeSkySettings?: (next: SkySettingsState) => void;
  paused: boolean;
  restartNonce: number;
  initialTaskRequest?: { id: number; text: string } | null;
  initialWaypoints?: { id: number; items: QueuedGlobeWaypoint[] } | null;
  initialManualMode?: boolean;
  onClearInitialTask?: () => void;
  onSaveMissionReport?: (report: MissionReportRecord, photos?: StoredMissionPhoto[]) => void;
  onMissionFolderChanged?: () => void;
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
  onOpenDebrief: (photos?: StoredMissionPhoto[]) => void;
  onBackToGlobe: () => void;
}

const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  chase: 'დადევნება',
  mast: 'ანძის კამერა',
  cockpit: 'კაბინა',
  overhead: 'ზემოდან',
};

const LANDFORM_LABELS: Record<LandformClass, string> = {
  bowl: 'ქვაბული',
  rim: 'კრატერის კიდე',
  ridge: 'ქედი',
  flat: 'ვაკე',
};

const QUICK_TASK_CHIPS: ReadonlyArray<string> = [
  'წადი იმ ბორცვთან, კრატერები აარიდე და გზაში ფოტოები გადაიღე',
  'იპოვე ყველაზე უსაფრთხო გზა 5 კმ-ზე',
  'დაბრუნდი საწყის წერტილში',
];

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
  skySettings: skySettingsProp,
  onChangeSkySettings: onChangeSkySettingsProp,
  paused,
  restartNonce,
  initialTaskRequest,
  initialWaypoints,
  initialManualMode = false,
  onClearInitialTask,
  onSaveMissionReport,
  onMissionFolderChanged,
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
  const [fallbackSkySettings, setFallbackSkySettings] = useState<SkySettingsState>(() =>
    createInitialSkySettings()
  );
  const skySettings = skySettingsProp ?? fallbackSkySettings;
  const onChangeSkySettings = onChangeSkySettingsProp ?? setFallbackSkySettings;

  const skyEphemeris = useMemo(
    () =>
      computeSkyEphemeris(
        skySettings.timeMs,
        landingSite.latDeg,
        landingSite.lonDeg
      ),
    [skySettings.timeMs, landingSite.latDeg, landingSite.lonDeg]
  );

  const [starmapError, setStarmapError] = useState<string | null>(null);
  const [moonSource, setMoonSource] = useState<MoonHeightSource | null>(null);
  const [moonLoading, setMoonLoading] = useState(true);
  const [moonError, setMoonError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [activeMissionId, setActiveMissionId] = useState<string>(() => createMissionId());
  const [missionPhotos, setMissionPhotos] = useState<StoredMissionPhoto[]>([]);
  const missionPhotosRef = useRef<StoredMissionPhoto[]>([]);
  missionPhotosRef.current = missionPhotos;
  const trackSamplesRef = useRef<TrackSampleRow[]>([]);

  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [pipEnabled, setPipEnabled] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [captureRequest, setCaptureRequest] = useState<{
    id: number;
    trigger: PhotoTriggerKind;
    label: string;
  } | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [activePhotoSchedule, setActivePhotoSchedule] = useState<PhotoScheduleRule[]>([]);

  const [showSlopeOverlay, setShowSlopeOverlay] = useState(true);
  const [illustrativeDetailEnabled, setIllustrativeDetailEnabled] = useState(true);
  const [rockAbundance, setRockAbundance] = useState(1.0);
  const [autoAgentActive, setAutoAgentActive] = useState(false);

  const [cautionDeg, setCautionDeg] = useState(15);
  const [forbiddenDeg, setForbiddenDeg] = useState(() =>
    maxSlopeDeg >= 10 && maxSlopeDeg <= 45 ? maxSlopeDeg : 25
  );
  const [avoidCraters, setAvoidCraters] = useState(true);
  const [rockMarginM, setRockMarginM] = useState(1.5);
  const [planningMode, setPlanningMode] = useState<PlanningMode>('balanced');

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
  const [safetyStopBanner, setSafetyStopBanner] = useState<string | null>(null);

  // Task -> Plan -> Execute -> Report cycle state
  const [cycleStage, setCycleStage] = useState<MissionCycleStage>('task');
  const [activePlan, setActivePlan] = useState<MissionPlan | null>(null);
  const [editingPlanPrompt, setEditingPlanPrompt] = useState(false);
  const [runEvents, setRunEvents] = useState<RunEventEntry[]>([]);
  const [reportGenerating, setReportGenerating] = useState(false);

  // Multi-waypoint state (A..H up to 8 points)
  const [waypoints, setWaypoints] = useState<MissionWaypoint[]>([]);
  const [replacingWaypointId, setReplacingWaypointId] = useState<string | null>(null);
  const [returnToStart, setReturnToStart] = useState(false);
  const [fixedEndOptimization, setFixedEndOptimization] = useState(false);
  const [optimizationResult, setOptimizationResult] =
    useState<WaypointOptimizationResult | null>(null);
  const [plannedLegs, setPlannedLegs] = useState<PlannedMissionLeg[]>([]);
  const [activeLegIndex, setActiveLegIndex] = useState(0);
  const [legExecRecords, setLegExecRecords] = useState<LegExecutionRecord[]>([]);
  const [visitedOrder, setVisitedOrder] = useState<string[]>(['A']);
  const [missionSessionNonce, setMissionSessionNonce] = useState(0);
  const [executionPaused, setExecutionPaused] = useState(false);
  const [pointActionPending, setPointActionPending] = useState<{
    kind: 'photo' | 'wait';
    letter: string;
    label: string;
    remainingSec: number;
    legIndex: number;
  } | null>(null);
  const [waypointPanelOpen, setWaypointPanelOpen] = useState(false);

  // Georgian AI Task Console state
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [taskInput, setTaskInput] = useState(initialTaskRequest?.text ?? '');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiTrace, setAiTrace] = useState<AgentToolTraceStep[]>([]);

  const handledTaskIdRef = useRef<number | null>(null);
  const handledGlobeWpsIdRef = useRef<number | null>(null);
  const execStartedAtRef = useRef<number>(0);
  const legStartedAtRef = useRef<number>(0);
  const execFinalizedRef = useRef<boolean>(false);
  const advancingLegLockRef = useRef<boolean>(false);
  const pointActionTimerRef = useRef<number | null>(null);
  const runEventsRef = useRef<RunEventEntry[]>([]);
  runEventsRef.current = runEvents;
  const planSnapshotRef = useRef<MissionPlan | null>(null);
  planSnapshotRef.current = activePlan;
  const waypointsRef = useRef<MissionWaypoint[]>([]);
  waypointsRef.current = waypoints;
  const plannedLegsRef = useRef<PlannedMissionLeg[]>([]);
  plannedLegsRef.current = plannedLegs;
  const activeLegIndexRef = useRef<number>(0);
  activeLegIndexRef.current = activeLegIndex;
  const legExecRecordsRef = useRef<LegExecutionRecord[]>([]);
  legExecRecordsRef.current = legExecRecords;
  const visitedOrderRef = useRef<string[]>(['A']);
  visitedOrderRef.current = visitedOrder;
  const returnToStartRef = useRef<boolean>(false);
  returnToStartRef.current = returnToStart;

  const [perception, setPerception] = useState<RoverPerception | null>(null);

  const [sensorScan, setSensorScan] = useState<ForwardSensorScan>({
    detections: [],
    nearestRockDistM: null,
    nearestBlockingRockDistM: null,
    nearestSteepSlopeDistM: null,
    nearestCraterEdgeDistM: null,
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
  const agentAbortRef = useRef<AbortController | null>(null);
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

  // Automatically pick a verifiable reachable goal beacon or restore multi-waypoint draft/globe queue on site change
  useEffect(() => {
    if (!patchGrid) return;
    onChangeStart(startCell);

    const startWp = createStartWaypoint(
      patchGrid,
      startCell,
      landingSite.latDeg,
      landingSite.lonDeg
    );

    const buildDefaultSingle = () => {
      const found = find3DMissionGoal(patchGrid, startCell, forbiddenDeg);
      if (found) {
        const destWp = createWaypointFromCell(
          patchGrid,
          found.goalCell,
          landingSite.latDeg,
          landingSite.lonDeg,
          1,
          { id: 'wp_goal_1', label: 'წერტილი B' }
        );
        const wps = [startWp, destWp];
        const multiRes = planMultiLegMission(patchGrid, wps, {
          maxSlopeDeg: forbiddenDeg,
          avoidCraters,
          rockMarginM,
          mode: planningMode,
          returnToStart: false,
        });
        setWaypoints(wps);
        setPlannedLegs(multiRes.legs);
        setReturnToStart(false);
        setOptimizationResult(null);
        onChangeGoal(found.goalCell);
        setAgentPath(found.path);
        setAgentPhase('done');
        const astarRes = findSafeRouteAStar(patchGrid, {
          start: startCell,
          goal: found.goalCell,
          maxSlopeDeg: forbiddenDeg,
          avoidCraters,
          rockMarginM,
          mode: planningMode,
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
            replans: 0,
            rocksAvoided: 0,
            craterRimsAvoided: astarRes.craterRimsAvoided ?? 0,
            riskScore: astarRes.riskScore ?? 0,
            uphillMeters: astarRes.uphillMeters ?? 0,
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
        const fbCell = { x: fallback, y: Math.max(4, startCell.y - 12) };
        setWaypoints([startWp]);
        setPlannedLegs([]);
        onChangeGoal(fbCell);
        setAgentPath([]);
        setAgentPhase('idle');
        onSaveAgentRun(null);
      }
    };

    const hasIncomingGlobeWps =
      initialWaypoints &&
      initialWaypoints.items.length > 0 &&
      handledGlobeWpsIdRef.current !== initialWaypoints.id;

    if (hasIncomingGlobeWps && initialWaypoints) {
      handledGlobeWpsIdRef.current = initialWaypoints.id;
      const mappedWps: MissionWaypoint[] = [startWp];
      let outOfBoundsCount = 0;
      for (const gw of initialWaypoints.items.slice(0, MAX_WAYPOINTS - 1)) {
        const cell = latLonToPatchCell(
          landingSite.latDeg,
          landingSite.lonDeg,
          gw.latDeg,
          gw.lonDeg,
          patchGrid.size,
          patchGrid.cellMeters
        );
        if (!cell) {
          outOfBoundsCount++;
          continue;
        }
        mappedWps.push(
          createWaypointFromCell(
            patchGrid,
            cell,
            landingSite.latDeg,
            landingSite.lonDeg,
            mappedWps.length,
            { label: gw.label }
          )
        );
      }
      if (mappedWps.length >= 2) {
        const multiRes = planMultiLegMission(patchGrid, mappedWps, {
          maxSlopeDeg: forbiddenDeg,
          avoidCraters,
          rockMarginM,
          mode: planningMode,
          returnToStart: false,
        });
        setWaypoints(mappedWps);
        setPlannedLegs(multiRes.legs);
        onChangeGoal(mappedWps[1].cell);
        setAgentPath(multiRes.combinedPath);
        setAgentPhase(multiRes.allReachable ? 'done' : 'no_route');
        setWaypointPanelOpen(true);
      } else {
        buildDefaultSingle();
      }
      if (outOfBoundsCount > 0) {
        const spanKm = ((patchGrid.size * patchGrid.cellMeters) / 1000).toFixed(2);
        setSafetyStopBanner(
          `გლობუსზე არჩეული ${outOfBoundsCount} წერტილი სცდება აქტიური 3D რუკის ფარგლებს (${spanKm}×${spanKm} კმ) და არ დაემატა.`
        );
      } else {
        setSafetyStopBanner(null);
      }
    } else if (!initialTaskRequest && !initialManualMode) {
      const draft = loadMissionDraft();
      const sameSite =
        draft &&
        Math.abs(draft.siteLatDeg - landingSite.latDeg) < 0.005 &&
        Math.abs(draft.siteLonDeg - landingSite.lonDeg) < 0.005 &&
        draft.waypoints.length >= 2;
      if (sameSite && draft) {
        const restoredWps = assignWaypointLetters(draft.waypoints);
        const restoredPlan = planMultiLegMission(patchGrid, restoredWps, {
          maxSlopeDeg: draft.constraints.maxSlopeDeg,
          avoidCraters: draft.constraints.avoidCraters,
          rockMarginM: draft.constraints.rockMarginM,
          mode: draft.constraints.mode,
          returnToStart: draft.returnToStart,
        });
        setWaypoints(restoredWps);
        setReturnToStart(draft.returnToStart);
        setFixedEndOptimization(draft.fixedEndOptimization);
        setForbiddenDeg(draft.constraints.maxSlopeDeg);
        setAvoidCraters(draft.constraints.avoidCraters);
        setRockMarginM(draft.constraints.rockMarginM);
        setPlanningMode(draft.constraints.mode);
        setPlannedLegs(restoredPlan.legs);
        onChangeGoal(restoredWps[1]?.cell ?? null);
        setAgentPath(restoredPlan.combinedPath);
        setAgentPhase(restoredPlan.allReachable ? 'done' : 'no_route');
        if (draft.taskText) setTaskInput(draft.taskText);
        if (draft.activePlan) {
          setActivePlan(draft.activePlan);
          setCycleStage(draft.cycleStage);
        }
        setSafetyStopBanner(null);
      } else {
        buildDefaultSingle();
        setSafetyStopBanner(null);
      }
    } else {
      buildDefaultSingle();
      setSafetyStopBanner(null);
    }

    setAutoAgentActive(false);
    setExecutionPaused(false);
    setPointActionPending(null);
    setActiveLegIndex(0);
    setLegExecRecords([]);
    setVisitedOrder(['A']);
    setReplacingWaypointId(null);
    setAgentReport(null);
    setAgentError(null);
    setCollisions(0);
    setCollisionAlert(null);
    setGoalReached(false);
    setTrailCells([startCell]);
    trailSlopesRef.current = [];
    trailHeightsRef.current = [];
    trackSamplesRef.current = [];
    setActiveMissionId(createMissionId());
    setMissionPhotos([]);
    setActivePhotoSchedule([]);
    setStorageError(null);
    steepestSlopeRef.current = 0;
    elapsedMsRef.current = 0;
    setElapsedMs(0);
    onSaveManualRun(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patchGrid]);

  // Persist mid-plan multi-waypoint draft automatically
  useEffect(() => {
    if (!patchGrid || moonLoading) return;
    if (cycleStage !== 'task' && cycleStage !== 'plan') return;
    if (waypoints.length < 2) return;
    saveMissionDraft({
      version: 1,
      savedAtIso: new Date().toISOString(),
      siteLatDeg: landingSite.latDeg,
      siteLonDeg: landingSite.lonDeg,
      siteLabel: landingSite.label,
      taskText: taskInput,
      waypoints,
      returnToStart,
      fixedEndOptimization,
      cycleStage,
      constraints: {
        maxSlopeDeg: forbiddenDeg,
        avoidCraters,
        rockMarginM,
        mode: planningMode,
      },
      activePlan,
    });
  }, [
    patchGrid,
    moonLoading,
    cycleStage,
    waypoints,
    returnToStart,
    fixedEndOptimization,
    forbiddenDeg,
    avoidCraters,
    rockMarginM,
    planningMode,
    taskInput,
    activePlan,
    landingSite.latDeg,
    landingSite.lonDeg,
    landingSite.label,
  ]);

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

  const queuePhotoCapture = useCallback(
    (trigger: PhotoTriggerKind = 'manual', label = 'მომხმარებლის კადრი') => {
      setCaptureRequest({
        id: Date.now() + Math.floor(Math.random() * 1000),
        trigger,
        label,
      });
    },
    []
  );

  const handlePhotoCaptured = useCallback(
    (photo: StoredMissionPhoto) => {
      setMissionPhotos((prev) => [...prev, photo]);
      setStorageError(null);
      void savePhotoToMissionStore(photo, {
        siteLabel: landingSite.label,
        taskText:
          planSnapshotRef.current?.taskText ||
          taskInput.trim() ||
          'ფოტო-დაკვირვების მისია',
      })
        .then(() => {
          onMissionFolderChanged?.();
        })
        .catch((err) => {
          setStorageError(
            err instanceof Error
              ? err.message
              : 'ფოტოს შენახვა ბრაუზერის მეხსიერებაში ვერ მოხერხდა.'
          );
        });
    },
    [landingSite.label, taskInput, onMissionFolderChanged]
  );

  const handleDeletePhoto = useCallback(
    (photoId: string) => {
      setMissionPhotos((prev) => prev.filter((p) => p.id !== photoId));
      void deletePhotoFromMissionStore(activeMissionId, photoId)
        .then(() => {
          onMissionFolderChanged?.();
        })
        .catch((err) => {
          setStorageError(
            err instanceof Error ? err.message : 'ფოტოს წაშლა ვერ მოხერხდა.'
          );
        });
    },
    [activeMissionId, onMissionFolderChanged]
  );

  const handleRestartMission = useCallback(() => {
    if (pointActionTimerRef.current !== null) {
      window.clearInterval(pointActionTimerRef.current);
      window.clearTimeout(pointActionTimerRef.current);
      pointActionTimerRef.current = null;
    }
    clearMissionDraft();
    setAutoAgentActive(false);
    setExecutionPaused(false);
    setPointActionPending(null);
    setActiveLegIndex(0);
    setLegExecRecords([]);
    setVisitedOrder(['A']);
    advancingLegLockRef.current = false;
    execFinalizedRef.current = false;
    setMissionSessionNonce((n) => n + 1);
    setAgentReport(null);
    setSafetyStopBanner(null);
    setRestartSignal((n) => n + 1);
    setCollisions(0);
    setCollisionAlert(null);
    setCollisionFlashAt(0);
    setGoalReached(false);
    setTrailCells([startCell]);
    trailSlopesRef.current = [];
    trailHeightsRef.current = [];
    trackSamplesRef.current = [];
    setActiveMissionId(createMissionId());
    setMissionPhotos([]);
    setActivePhotoSchedule([]);
    setStorageError(null);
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

  // Mission keyboard shortcuts: C (Camera Mode), V (Mast PiP), P (Photo Capture), R (Recover), O (Slope Overlay)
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
          m === 'chase'
            ? 'mast'
            : m === 'mast'
              ? 'cockpit'
              : m === 'cockpit'
                ? 'overhead'
                : 'chase'
        );
      } else if (e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        setPipEnabled((v) => !v);
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        queuePhotoCapture('manual', 'მომხმარებლის კადრი');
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
  }, [paused, queuePhotoCapture]);

  const handleComputeAStar = useCallback(async () => {
    if (!patchGrid || !goal || agentPhase === 'fetching') return;
    fetchAbortRef.current?.abort();
    const ctrl = new AbortController();
    fetchAbortRef.current = ctrl;

    setAgentPhase('fetching');
    setAgentError(null);
    setSafetyStopBanner(null);

    try {
      const resp = await fetch('/api/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          start: startCell,
          goal,
          maxSlopeDeg: forbiddenDeg,
          avoidCraters,
          rockMarginM,
          mode: planningMode,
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
        uphillMeters?: number;
        riskScore?: number;
        craterRimsAvoided?: number;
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
        replans: 0,
        rocksAvoided: 0,
        craterRimsAvoided: data.craterRimsAvoided ?? 0,
        riskScore: data.riskScore ?? 0,
        uphillMeters: data.uphillMeters ?? 0,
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
  }, [
    patchGrid,
    startCell,
    goal,
    forbiddenDeg,
    avoidCraters,
    rockMarginM,
    planningMode,
    agentPhase,
    baseline,
    onSaveAgentRun,
  ]);

  const handleSubmitAiTask = useCallback(
    async (rawMsg?: string) => {
      if (!patchGrid || aiBusy) return;
      const msg = (rawMsg ?? taskInput).trim().slice(0, 800);
      if (!msg) return;

      agentAbortRef.current?.abort();
      const ctrl = new AbortController();
      agentAbortRef.current = ctrl;

      // In PLAN phase, rover must NEVER move until user clicks "დამტკიცება"
      setAutoAgentActive(false);
      setCycleStage('plan');
      setActivePlan(null);
      setEditingPlanPrompt(false);
      setAiDrawerOpen(false);
      setAiBusy(true);
      setAiError(null);
      setAiReply(null);
      setAiTrace([]);
      setSafetyStopBanner(null);

      const halfPatch = (patchGrid.size - 1) / 2;
      const currentRoverCell: Point = {
        x: Math.max(
          0,
          Math.min(patchGrid.size - 1, Math.round(halfPatch + telemetry.eastM / patchGrid.cellMeters))
        ),
        y: Math.max(
          0,
          Math.min(patchGrid.size - 1, Math.round(halfPatch - telemetry.northM / patchGrid.cellMeters))
        ),
      };

      const activeRun = agentRun ?? manualRun;
      const photosSummary: MissionPhotoSummary[] = missionPhotosRef.current.map((p) => ({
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

      try {
        const resp = await fetch('/api/agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phase: 'plan',
            message: msg,
            roverState: {
              latDeg: telemetry.latDeg,
              lonDeg: telemetry.lonDeg,
              elevationMeters: telemetry.elevationMeters,
              slopeDeg: telemetry.slopeDeg,
              cautionDeg,
              forbiddenDeg,
              rockAbundance,
              avoidCraters,
              rockMarginM,
              mode: planningMode,
              landingLatDeg: landingSite.latDeg,
              landingLonDeg: landingSite.lonDeg,
              siteLabel: landingSite.label,
              startCell,
              roverCell: currentRoverCell,
              goalCell: goal,
              waypoints: waypointsRef.current,
              returnToStart,
              fixedEnd: fixedEndOptimization,
              drivingActive: false,
              collisions,
              replans: agentReport?.replans ?? 0,
              rocksAvoided: agentReport?.rocksAvoided ?? 0,
              craterRimsAvoided: agentReport?.craterRimsAvoided ?? 0,
              terrain: patchGrid,
              photosSummary,
              lastRunSummary: activeRun
                ? {
                    mode: activeRun.mode,
                    distanceKm: activeRun.distanceKm,
                    elapsedSec: Number((activeRun.elapsedMs / 1000).toFixed(1)),
                    steepestSlopeDeg: activeRun.steepestSlopeDeg,
                    collisions: activeRun.collisions,
                    replans: activeRun.replans ?? 0,
                    rocksAvoided: activeRun.rocksAvoided ?? 0,
                    craterRimsAvoided: activeRun.craterRimsAvoided ?? 0,
                    completed: activeRun.completed,
                  }
                : null,
            },
          }),
          signal: ctrl.signal,
        });

        const data = (await resp.json()) as {
          ok: boolean;
          error?: string;
          reply?: string;
          trace?: AgentToolTraceStep[];
          actions?: AgentActionBundle;
          plan?: MissionPlan;
        };

        if (ctrl.signal.aborted) return;

        if (!resp.ok || !data.ok) {
          setAiError(data.error || 'AI აგენტის გამოძახება ვერ მოხერხდა.');
          return;
        }

        if (Array.isArray(data.trace)) setAiTrace(data.trace);
        if (data.reply) setAiReply(data.reply);

        const actions = data.actions;
        if (actions) {
          if (actions.constraints) {
            setForbiddenDeg(actions.constraints.maxSlopeDeg);
            setAvoidCraters(actions.constraints.avoidCraters);
            setRockMarginM(actions.constraints.rockMarginM);
            setPlanningMode(actions.constraints.mode);
          }
          if (actions.goalCell) {
            onChangeGoal(actions.goalCell);
            setGoalReached(false);
          }
          if (Array.isArray(actions.photoSchedule)) {
            setActivePhotoSchedule(actions.photoSchedule);
          }
          if (Array.isArray(actions.photoRequests) && actions.photoRequests.length > 0) {
            const firstPhoto = actions.photoRequests[0];
            queuePhotoCapture('agent', firstPhoto.label);
            setRunEvents((prev) => [
              ...prev.slice(-29),
              {
                tSec: 0,
                kind: 'photo',
                messageKa: `აგენტმა გადაიღო კადრი: ${firstPhoto.label}`,
              },
            ]);
          }
          if (actions.waypoints && actions.waypoints.length >= 1) {
            const normWps = assignWaypointLetters(actions.waypoints);
            setWaypoints(normWps);
            if (typeof actions.returnToStart === 'boolean') {
              setReturnToStart(actions.returnToStart);
            }
            if (actions.multiLegPlan) {
              setPlannedLegs(actions.multiLegPlan.legs);
              setAgentPath(
                actions.plannedRoute?.path ??
                  actions.multiLegPlan.legs.flatMap((l) => l.path)
              );
              setAgentPhase(actions.multiLegPlan.allReachable ? 'done' : 'no_route');
              if (!actions.multiLegPlan.allReachable) {
                setAgentError(
                  `ეტაპი ${
                    actions.multiLegPlan.legs[
                      actions.multiLegPlan.unreachableLegIndex ?? 0
                    ]?.fromLetter ?? '?'
                  } → ${
                    actions.multiLegPlan.legs[
                      actions.multiLegPlan.unreachableLegIndex ?? 0
                    ]?.toLetter ?? '?'
                  } შეუძლებელია.`
                );
                setWaypointPanelOpen(true);
              }
            }
          }
          if (actions.plannedRoute && !actions.multiLegPlan) {
            if (actions.plannedRoute.found) {
              setAgentPath(actions.plannedRoute.path);
              setAgentPhase('done');
              setAgentError(null);
              const stepHeights = actions.plannedRoute.path.map(
                (pt) => patchGrid.heights[pt.y * patchGrid.size + pt.x]
              );
              onSaveAgentRun({
                mode: 'agent',
                completed: false,
                found: true,
                distanceKm: actions.plannedRoute.distanceKm,
                globalDistanceKm: actions.plannedRoute.distanceKm,
                localDetours: 0,
                localDetourMeters: 0,
                replans: 0,
                rocksAvoided: 0,
                craterRimsAvoided: actions.plannedRoute.craterRimsAvoided,
                riskScore: actions.plannedRoute.riskScore,
                uphillMeters: actions.plannedRoute.uphillMeters,
                collisions: 0,
                steepestSlopeDeg: actions.plannedRoute.steepestSlopeDeg,
                elapsedMs: 0,
                path: actions.plannedRoute.path,
                stepSlopesDeg: actions.plannedRoute.stepSlopesDeg,
                stepHeights,
                maxSlopeLimitDeg:
                  actions.constraints?.maxSlopeDeg ?? forbiddenDeg,
                exploredCount: actions.plannedRoute.exploredCount,
                baseline,
              });
            } else {
              setAgentPath([]);
              setAgentPhase('no_route');
              setAgentError(
                actions.plannedRoute.reason ||
                  'აგენტმა უსაფრთხო მარშრუტი ვერ იპოვა.'
              );
            }
          }
        }

        const isPhotoOrStatusOnlyCommand =
          data.plan?.status === 'clarification' &&
          (Boolean(actions?.photoRequests?.length) ||
            Boolean(data.trace?.some((t) => t.toolName === 'list_photos' || t.toolName === 'take_photo')));

        if (isPhotoOrStatusOnlyCommand) {
          setActivePlan(null);
          setCycleStage('task');
          setAiDrawerOpen(true);
        } else if (data.plan) {
          setActivePlan(data.plan);
          if (Array.isArray(data.plan.legs) && data.plan.legs.length > 0) {
            setPlannedLegs(data.plan.legs);
          }
          if (data.plan.optimization) {
            setOptimizationResult(data.plan.optimization);
          }
          setTaskInput(data.plan.taskText);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setAiError(
          'AI აგენტის სერვისთან კავშირი გაწყდა. ხელით მართვა და A* ღილაკები ჩვეულებრივ მუშაობს.'
        );
      } finally {
        if (!ctrl.signal.aborted) setAiBusy(false);
      }
    },
    [
      patchGrid,
      aiBusy,
      taskInput,
      telemetry.eastM,
      telemetry.northM,
      telemetry.latDeg,
      telemetry.lonDeg,
      telemetry.elevationMeters,
      telemetry.slopeDeg,
      cautionDeg,
      forbiddenDeg,
      rockAbundance,
      avoidCraters,
      rockMarginM,
      planningMode,
      landingSite.latDeg,
      landingSite.lonDeg,
      landingSite.label,
      startCell,
      goal,
      collisions,
      agentReport,
      agentRun,
      manualRun,
      onChangeGoal,
      onSaveAgentRun,
      baseline,
      queuePhotoCapture,
    ]
  );

  // Trigger PLAN automatically when arriving from Mission Control Landing with a task
  useEffect(() => {
    if (!patchGrid || moonLoading) return;
    if (initialManualMode) {
      setCycleStage('task');
      setActivePlan(null);
      setAutoAgentActive(false);
      onClearInitialTask?.();
      return;
    }
    if (
      initialTaskRequest &&
      initialTaskRequest.text.trim() &&
      handledTaskIdRef.current !== initialTaskRequest.id
    ) {
      handledTaskIdRef.current = initialTaskRequest.id;
      setTaskInput(initialTaskRequest.text);
      void handleSubmitAiTask(initialTaskRequest.text);
      onClearInitialTask?.();
    }
  }, [
    patchGrid,
    moonLoading,
    initialManualMode,
    initialTaskRequest,
    handleSubmitAiTask,
    onClearInitialTask,
  ]);

  const appendRunEvent = useCallback((kind: RunEventKind, messageKa: string) => {
    const tSec =
      execStartedAtRef.current > 0
        ? Math.max(0, Number(((Date.now() - execStartedAtRef.current) / 1000).toFixed(1)))
        : 0;
    setRunEvents((prev) => [...prev.slice(-29), { tSec, kind, messageKa }]);
  }, []);

  const finalizeExecuteToReport = useCallback(
    async (
      outcome: 'completed' | 'stopped' | 'failed',
      failureReason?: string,
      reportOverride?: AgentProgressReport | null
    ) => {
      if (execFinalizedRef.current || !patchGrid) return;
      execFinalizedRef.current = true;
      advancingLegLockRef.current = false;
      if (pointActionTimerRef.current !== null) {
        window.clearInterval(pointActionTimerRef.current);
        window.clearTimeout(pointActionTimerRef.current);
        pointActionTimerRef.current = null;
      }
      clearMissionDraft();
      setAutoAgentActive(false);
      setExecutionPaused(false);
      setPointActionPending(null);
      setCycleStage('report');
      setReportGenerating(true);

      const finalElapsedSec =
        execStartedAtRef.current > 0
          ? Math.max(0.1, Number(((Date.now() - execStartedAtRef.current) / 1000).toFixed(1)))
          : Number((elapsedMsRef.current / 1000).toFixed(1));

      const plan = planSnapshotRef.current;
      const rep = reportOverride ?? agentReport;
      const actualDistKm = Math.max(rep?.actualDistanceKm ?? 0, telemetry.distanceKm);
      const totalCollisions = Math.max(collisions, rep?.collisions ?? 0);
      const currentPhotos = missionPhotosRef.current;
      const photosSummary: MissionPhotoSummary[] = currentPhotos.map((p) => ({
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
      const trackSamples = trackSamplesRef.current.slice(-2400);

      const finalizedLegs = legExecRecordsRef.current.map((rec, i) => {
        if (rec.status === 'active') {
          const curLegElapsed =
            legStartedAtRef.current > 0
              ? Math.max(0.1, Number(((Date.now() - legStartedAtRef.current) / 1000).toFixed(1)))
              : finalElapsedSec;
          return {
            ...rec,
            status: outcome === 'completed' ? ('completed' as const) : (outcome === 'stopped' ? ('stopped' as const) : ('failed' as const)),
            actualDistanceKm: rep?.legActualDistanceKm ?? actualDistKm,
            actualMaxSlopeDeg: Math.max(rec.actualMaxSlopeDeg, rep?.legMaxSlopeDeg ?? steepestSlopeRef.current),
            collisions: rep?.legCollisions ?? totalCollisions,
            replans: rep?.legReplans ?? rep?.replans ?? 0,
            elapsedSec: curLegElapsed,
            failureReason: outcome !== 'completed' ? failureReason : undefined,
          };
        }
        return i === activeLegIndexRef.current && outcome !== 'completed' && !rec.failureReason
          ? { ...rec, failureReason }
          : rec;
      });
      setLegExecRecords(finalizedLegs);

      const finalVisitedOrder = [...visitedOrderRef.current];
      if (
        outcome === 'completed' &&
        finalizedLegs.length > 0 &&
        finalVisitedOrder[finalVisitedOrder.length - 1] !==
          finalizedLegs[finalizedLegs.length - 1].toLetter
      ) {
        finalVisitedOrder.push(finalizedLegs[finalizedLegs.length - 1].toLetter);
      }

      const runLog: MissionRunLog = {
        missionId: activeMissionId,
        taskText: plan?.taskText || taskInput || 'ავტონომიური მისია',
        siteLabel: landingSite.label,
        outcome,
        failureReason,
        planDistanceKm: plan?.lengthKm ?? agentRun?.globalDistanceKm ?? actualDistKm,
        actualDistanceKm: actualDistKm,
        planMaxSlopeDeg: plan?.maxSlopeDeg ?? agentRun?.steepestSlopeDeg ?? 0,
        actualMaxSlopeDeg: steepestSlopeRef.current,
        maxSlopeLimitDeg: plan?.constraints.maxSlopeDeg ?? forbiddenDeg,
        elapsedSec: finalElapsedSec,
        collisions: totalCollisions,
        replans: rep?.replans ?? 0,
        rocksAvoided: rep?.rocksAvoided ?? 0,
        craterRimsAvoided: rep?.craterRimsAvoided ?? 0,
        photosCount: photosSummary.length,
        photos: photosSummary,
        trackSamples,
        planPath: plan?.path ?? agentPath,
        actualPath: trailCells.length > 0 ? trailCells : [startCell],
        gridSize: patchGrid.size,
        cellMeters: patchGrid.cellMeters,
        heights: patchGrid.heights,
        goalCell: plan?.goalCell ?? goal,
        waypoints: waypointsRef.current.length > 0 ? waypointsRef.current : undefined,
        legs: finalizedLegs.length > 0 ? finalizedLegs : undefined,
        visitedOrder: finalVisitedOrder.length > 1 ? finalVisitedOrder : undefined,
        returnToStart: returnToStartRef.current,
        events: runEventsRef.current,
      };

      if (agentRun) {
        onSaveAgentRun({
          ...agentRun,
          completed: outcome === 'completed',
          distanceKm: actualDistKm,
          replans: runLog.replans,
          rocksAvoided: runLog.rocksAvoided,
          craterRimsAvoided: Math.max(agentRun.craterRimsAvoided ?? 0, runLog.craterRimsAvoided),
          collisions: totalCollisions,
          steepestSlopeDeg: Math.max(agentRun.steepestSlopeDeg, steepestSlopeRef.current),
          elapsedMs: finalElapsedSec * 1000,
        });
      }

      const persistFolderAndFinish = async (finalRecord: MissionReportRecord) => {
        const nowIso = new Date().toISOString();
        try {
          await upsertMissionFolder({
            id: activeMissionId,
            createdAtIso: finalRecord.createdAtIso,
            updatedAtIso: nowIso,
            siteLabel: runLog.siteLabel,
            taskText: runLog.taskText,
            report: finalRecord,
            trackSamples,
            photoSummaries: photosSummary,
            photoCount: photosSummary.length,
            waypoints: runLog.waypoints,
            legs: runLog.legs,
            visitedOrder: runLog.visitedOrder,
            returnToStart: runLog.returnToStart,
          });
          onMissionFolderChanged?.();
        } catch (err) {
          setStorageError(
            err instanceof Error
              ? err.message
              : 'მისიის ფოლდერის შენახვა ბრაუზერში ვერ მოხერხდა.'
          );
        }
        onSaveMissionReport?.(finalRecord, currentPhotos);
      };

      try {
        const resp = await fetch('/api/agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phase: 'report',
            message: runLog.taskText,
            roverState: {
              latDeg: telemetry.latDeg,
              lonDeg: telemetry.lonDeg,
              elevationMeters: telemetry.elevationMeters,
              slopeDeg: telemetry.slopeDeg,
              cautionDeg,
              forbiddenDeg,
              rockAbundance,
              avoidCraters,
              rockMarginM,
              mode: planningMode,
              landingLatDeg: landingSite.latDeg,
              landingLonDeg: landingSite.lonDeg,
              siteLabel: landingSite.label,
              startCell,
              roverCell: startCell,
              goalCell: runLog.goalCell,
              waypoints: waypointsRef.current,
              returnToStart: returnToStartRef.current,
              drivingActive: false,
              collisions: totalCollisions,
              replans: runLog.replans,
              rocksAvoided: runLog.rocksAvoided,
              craterRimsAvoided: runLog.craterRimsAvoided,
              photosSummary,
              terrain: patchGrid,
            },
            runLog,
          }),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          report?: MissionReportRecord;
        };
        const finalRecord: MissionReportRecord =
          data.ok && data.report
            ? {
                ...data.report,
                missionId: activeMissionId,
                photosCount: photosSummary.length,
                photos: photosSummary,
                trackSamples,
                runLog: {
                  ...data.report.runLog,
                  missionId: activeMissionId,
                  photosCount: photosSummary.length,
                  photos: photosSummary,
                  trackSamples,
                  heights: patchGrid.heights,
                  planPath: runLog.planPath,
                  actualPath: runLog.actualPath,
                  events: runLog.events,
                },
              }
            : createReportRecord({ runLog, aiGenerated: false });
        await persistFolderAndFinish(finalRecord);
      } catch {
        const fallbackRecord = createReportRecord({
          runLog,
          aiGenerated: false,
          aiUnavailableReason: 'სერვერთან კავშირი გაწყდა',
        });
        await persistFolderAndFinish(fallbackRecord);
      } finally {
        setReportGenerating(false);
        onOpenDebrief(currentPhotos);
      }
    },
    [
      patchGrid,
      activeMissionId,
      agentReport,
      telemetry.distanceKm,
      telemetry.latDeg,
      telemetry.lonDeg,
      telemetry.elevationMeters,
      telemetry.slopeDeg,
      collisions,
      taskInput,
      landingSite.label,
      landingSite.latDeg,
      landingSite.lonDeg,
      agentRun,
      forbiddenDeg,
      agentPath,
      trailCells,
      startCell,
      goal,
      cautionDeg,
      rockAbundance,
      avoidCraters,
      rockMarginM,
      planningMode,
      onSaveAgentRun,
      onSaveMissionReport,
      onMissionFolderChanged,
      onOpenDebrief,
    ]
  );

  const buildPlanFromMultiLeg = useCallback(
    (
      wps: MissionWaypoint[],
      res: MultiLegPlanResult,
      constraintsOverride?: {
        maxSlopeDeg: number;
        avoidCraters: boolean;
        rockMarginM: number;
        mode: PlanningMode;
      },
      opt?: WaypointOptimizationResult | null
    ): MissionPlan => {
      const c = constraintsOverride ?? {
        maxSlopeDeg: forbiddenDeg,
        avoidCraters,
        rockMarginM,
        mode: planningMode,
      };
      const chain = wps.map((w) => w.letter).join(' → ') + (returnToStart ? ' → A' : '');
      const unsafeLeg =
        res.unreachableLegIndex !== null ? res.legs[res.unreachableLegIndex] : undefined;
      return {
        status: res.allReachable ? 'ready' : 'refused',
        taskText: taskInput.trim() || `მრავალწერტილიანი მარშრუტი (${chain})`,
        goalLabel: chain,
        goalCell: wps[wps.length - 1]?.cell ?? null,
        constraints: c,
        lengthKm: res.totalDistanceKm,
        maxSlopeDeg: res.maxSlopeDeg,
        estimatedRisk: res.overallRiskScore,
        steps: res.legs.map((l) =>
          l.found
            ? `${l.fromLetter} → ${l.toLetter}: ${l.distanceKm.toFixed(2)} კმ (${l.maxSlopeDeg.toFixed(1)}°)`
            : `${l.fromLetter} → ${l.toLetter}: შეუძლებელია`
        ),
        whatCouldGoWrong: res.allReachable
          ? [
              'ლოკალურად ქვებმა ან მცირე ფერდობებმა შეიძლება გამოიწვიოს 15 მ სენსორის გადაგეგმვა.',
            ]
          : [
              unsafeLeg?.reason ||
                'მინიმუმ ერთი ეტაპი არჩეულ შეზღუდვებში შეუძლებელია.',
            ],
        refusalReason: unsafeLeg
          ? `${unsafeLeg.fromLetter} → ${unsafeLeg.toLetter}: ${
              unsafeLeg.reason || 'უსაფრთხო გზა ვერ მოიძებნა.'
            }`
          : undefined,
        path: res.combinedPath,
        waypoints: wps,
        legs: res.legs,
        returnToStart,
        optimization: opt ?? undefined,
        totalEstimatedTimeSec: res.totalEstimatedTimeSec,
        unreachableLegIndex: res.unreachableLegIndex,
        agentSummary: res.allReachable
          ? `მრავალწერტილიანი მისია (${chain}): ${res.totalDistanceKm.toFixed(2)} კმ, მაქს. დახრა ${res.maxSlopeDeg.toFixed(1)}°, რისკი ${res.overallRiskScore}/100.`
          : unsafeLeg?.reason || 'მინიმუმ ერთი ეტაპი შეუძლებელია.',
        trace: [],
      };
    },
    [forbiddenDeg, avoidCraters, rockMarginM, planningMode, returnToStart, taskInput]
  );

  const replanWithWaypoints = useCallback(
    (
      nextWps: MissionWaypoint[],
      overrides?: {
        returnToStart?: boolean;
        maxSlopeDeg?: number;
        avoidCraters?: boolean;
        rockMarginM?: number;
        mode?: PlanningMode;
        openPlanStage?: boolean;
        optimization?: WaypointOptimizationResult | null;
      }
    ): MultiLegPlanResult | null => {
      if (!patchGrid) return null;
      const cleanWps = assignWaypointLetters(nextWps);
      const rts = overrides?.returnToStart ?? returnToStart;
      const maxS = overrides?.maxSlopeDeg ?? forbiddenDeg;
      const avoidC = overrides?.avoidCraters ?? avoidCraters;
      const rMargin = overrides?.rockMarginM ?? rockMarginM;
      const mode = overrides?.mode ?? planningMode;

      setWaypoints(cleanWps);
      if (cleanWps.length < 2) {
        setPlannedLegs([]);
        setAgentPath([]);
        setAgentPhase('idle');
        setAgentError(null);
        return null;
      }

      const res = planMultiLegMission(patchGrid, cleanWps, {
        maxSlopeDeg: maxS,
        avoidCraters: avoidC,
        rockMarginM: rMargin,
        mode,
        returnToStart: rts,
      });
      setPlannedLegs(res.legs);
      setAgentPath(res.combinedPath);
      onChangeGoal(cleanWps[1]?.cell ?? null);
      setGoalReached(false);

      if (res.allReachable) {
        setAgentPhase('done');
        setAgentError(null);
      } else {
        setAgentPhase('no_route');
        const bad = res.legs[res.unreachableLegIndex ?? 0];
        setAgentError(
          bad?.reason ||
            `${bad?.fromLetter ?? ''} → ${bad?.toLetter ?? ''} ეტაპზე გზა ვერ მოიძებნა.`
        );
      }

      if (overrides?.openPlanStage || cycleStage === 'plan') {
        setActivePlan(
          buildPlanFromMultiLeg(
            cleanWps,
            res,
            {
              maxSlopeDeg: maxS,
              avoidCraters: avoidC,
              rockMarginM: rMargin,
              mode,
            },
            overrides?.optimization ?? optimizationResult
          )
        );
        setCycleStage('plan');
      }
      return res;
    },
    [
      patchGrid,
      returnToStart,
      forbiddenDeg,
      avoidCraters,
      rockMarginM,
      planningMode,
      onChangeGoal,
      cycleStage,
      buildPlanFromMultiLeg,
      optimizationResult,
    ]
  );

  const launchMultiLegExecution = useCallback(
    (plan: MissionPlan, legsToRun: PlannedMissionLeg[]) => {
      if (legsToRun.length === 0) return;
      const firstUnreachable = legsToRun.find((l) => !l.found);
      if (firstUnreachable) {
        setSafetyStopBanner(
          `ეტაპი ${firstUnreachable.fromLetter} → ${firstUnreachable.toLetter} შეუძლებელია — შეასწორეთ ან გამოტოვეთ გაშვებამდე.`
        );
        setWaypointPanelOpen(true);
        return;
      }

      if (pointActionTimerRef.current !== null) {
        window.clearInterval(pointActionTimerRef.current);
        window.clearTimeout(pointActionTimerRef.current);
        pointActionTimerRef.current = null;
      }

      execFinalizedRef.current = false;
      advancingLegLockRef.current = false;
      execStartedAtRef.current = Date.now();
      legStartedAtRef.current = Date.now();

      const firstLeg = legsToRun[0];
      const wps = waypointsRef.current;
      const firstDestWp = wps.find((w) => w.id === firstLeg.toId) ?? wps[1];

      const initRecords: LegExecutionRecord[] = legsToRun.map((l, idx) => ({
        legIndex: idx,
        fromLetter: l.fromLetter,
        toLetter: l.toLetter,
        fromLabel: l.fromLabel,
        toLabel: l.toLabel,
        colorHex: l.colorHex,
        status: idx === 0 ? 'active' : 'pending',
        plannedDistanceKm: l.distanceKm,
        actualDistanceKm: 0,
        plannedMaxSlopeDeg: l.maxSlopeDeg,
        actualMaxSlopeDeg: 0,
        collisions: 0,
        replans: 0,
        elapsedSec: 0,
        photosCount: 0,
      }));

      setPlannedLegs(legsToRun);
      setActiveLegIndex(0);
      setLegExecRecords(initRecords);
      setVisitedOrder(['A']);
      setExecutionPaused(false);
      setPointActionPending(null);
      setWaypointPanelOpen(false);
      setAiDrawerOpen(false);
      setControlsOpen(false);

      setMissionSessionNonce((n) => n + 1);
      setAgentPath(firstLeg.path);
      setActivePhotoSchedule(plan.photoSchedule ?? []);
      if (firstDestWp) {
        onChangeGoal(firstDestWp.cell);
      } else if (plan.goalCell) {
        onChangeGoal(plan.goalCell);
      }
      setRestartSignal((n) => n + 1);
      setCollisions(0);
      setCollisionAlert(null);
      setGoalReached(false);
      setSafetyStopBanner(null);
      setTrailCells([startCell]);
      trailSlopesRef.current = [];
      trailHeightsRef.current = [];
      trackSamplesRef.current = [];
      steepestSlopeRef.current = 0;
      elapsedMsRef.current = 0;
      setElapsedMs(0);
      setRunEvents([
        {
          tSec: 0,
          kind: 'start',
          messageKa:
            legsToRun.length > 1
              ? `მისია დამტკიცდა (${legsToRun.length} ეტაპი) — იწყება ${firstLeg.fromLetter} → ${firstLeg.toLetter}`
              : 'გეგმა დამტკიცდა — ავტონომიური მართვა იწყება',
        },
      ]);
      setCycleStage('execute');
      setAutoAgentActive(true);
    },
    [onChangeGoal, startCell]
  );

  const handleApprovePlan = useCallback(() => {
    if (!activePlan || activePlan.status !== 'ready') return;
    const planLegs =
      activePlan.legs && activePlan.legs.length > 0
        ? activePlan.legs
        : plannedLegs.length > 0
          ? plannedLegs
          : activePlan.path.length >= 2 && patchGrid
            ? planMultiLegMission(
                patchGrid,
                waypoints.length >= 2
                  ? waypoints
                  : [
                      createStartWaypoint(
                        patchGrid,
                        startCell,
                        landingSite.latDeg,
                        landingSite.lonDeg
                      ),
                      createWaypointFromCell(
                        patchGrid,
                        activePlan.goalCell ??
                          activePlan.path[activePlan.path.length - 1],
                        landingSite.latDeg,
                        landingSite.lonDeg,
                        1
                      ),
                    ],
                {
                  maxSlopeDeg: activePlan.constraints.maxSlopeDeg,
                  avoidCraters: activePlan.constraints.avoidCraters,
                  rockMarginM: activePlan.constraints.rockMarginM,
                  mode: activePlan.constraints.mode,
                  returnToStart,
                }
              ).legs
            : [];
    if (planLegs.length === 0) return;
    launchMultiLegExecution(activePlan, planLegs);
  }, [
    activePlan,
    plannedLegs,
    patchGrid,
    waypoints,
    startCell,
    landingSite.latDeg,
    landingSite.lonDeg,
    returnToStart,
    launchMultiLegExecution,
  ]);

  const handleCancelPlan = useCallback(() => {
    agentAbortRef.current?.abort();
    clearMissionDraft();
    setAutoAgentActive(false);
    setActivePlan(null);
    setEditingPlanPrompt(false);
    setCycleStage('task');
    setAiError(null);
  }, []);

  useEffect(() => {
    return () => {
      fetchAbortRef.current?.abort();
      agentAbortRef.current?.abort();
      if (pointActionTimerRef.current !== null) {
        window.clearInterval(pointActionTimerRef.current);
        window.clearTimeout(pointActionTimerRef.current);
        pointActionTimerRef.current = null;
      }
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
    onOpenDebrief(missionPhotosRef.current);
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
          completed: report.completed || agentRun.completed,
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
          replans: report.replans,
          rocksAvoided: report.rocksAvoided,
          craterRimsAvoided: Math.max(
            agentRun.craterRimsAvoided ?? 0,
            report.craterRimsAvoided
          ),
          elapsedMs: Math.max(agentRun.elapsedMs, elapsedMsRef.current),
          collisions: report.collisions,
        });
      }
    },
    [autoAgentActive, agentRun, onSaveAgentRun]
  );

  const advanceToLegIndex = useCallback(
    (nextIdx: number) => {
      if (!patchGrid) return;
      const legs = plannedLegsRef.current;
      const wps = waypointsRef.current;
      if (nextIdx >= legs.length) {
        advancingLegLockRef.current = false;
        void finalizeExecuteToReport('completed');
        return;
      }

      const nextLeg = legs[nextIdx];
      const nextDestWp = wps.find((w) => w.id === nextLeg.toId) ?? wps[0];
      const halfPatch = (patchGrid.size - 1) / 2;
      const roverCellNow: Point = {
        x: Math.max(
          0,
          Math.min(
            patchGrid.size - 1,
            Math.round(halfPatch + telemetry.eastM / patchGrid.cellMeters)
          )
        ),
        y: Math.max(
          0,
          Math.min(
            patchGrid.size - 1,
            Math.round(halfPatch - telemetry.northM / patchGrid.cellMeters)
          )
        ),
      };

      const freshRes = findSafeRouteAStar(patchGrid, {
        start: roverCellNow,
        goal: nextDestWp.cell,
        maxSlopeDeg: forbiddenDeg,
        avoidCraters,
        rockMarginM,
        mode: planningMode,
      });

      if (!freshRes.found || freshRes.path.length === 0) {
        const reason =
          freshRes.reason ||
          `ეტაპი ${nextLeg.fromLetter} → ${nextLeg.toLetter} მიმდინარე პოზიციიდან შეუძლებელია.`;
        appendRunEvent('fail', reason);
        setLegExecRecords((prev) =>
          prev.map((r, i) =>
            i === nextIdx ? { ...r, status: 'failed', failureReason: reason } : r
          )
        );
        advancingLegLockRef.current = false;
        void finalizeExecuteToReport('failed', reason);
        return;
      }

      setPlannedLegs((prev) =>
        prev.map((l, i) =>
          i === nextIdx
            ? {
                ...l,
                path: freshRes.path,
                distanceKm: Math.round(freshRes.distanceKm * 1000) / 1000,
                distanceMeters: Math.round(freshRes.distanceMeters),
              }
            : l
        )
      );
      setLegExecRecords((prev) =>
        prev.map((r, i) => (i === nextIdx ? { ...r, status: 'active' } : r))
      );
      legStartedAtRef.current = Date.now();
      setActiveLegIndex(nextIdx);
      setAgentPath(freshRes.path);
      onChangeGoal(nextDestWp.cell);
      setGoalReached(false);
      setExecutionPaused(false);
      setAutoAgentActive(true);
      appendRunEvent(
        'waypoint',
        `იწყება ეტაპი ${nextLeg.fromLetter} → ${nextLeg.toLetter}`
      );
      advancingLegLockRef.current = false;
    },
    [
      patchGrid,
      telemetry.eastM,
      telemetry.northM,
      forbiddenDeg,
      avoidCraters,
      rockMarginM,
      planningMode,
      appendRunEvent,
      finalizeExecuteToReport,
      onChangeGoal,
    ]
  );

  const handleMultiLegWaypointReached = useCallback(() => {
    if (cycleStage !== 'execute') return;
    if (execFinalizedRef.current || advancingLegLockRef.current) return;
    const legs = plannedLegsRef.current;
    const idx = activeLegIndexRef.current;

    if (legs.length === 0 || idx >= legs.length) {
      void finalizeExecuteToReport('completed');
      return;
    }

    advancingLegLockRef.current = true;
    const curLeg = legs[idx];
    const destWp = waypointsRef.current.find((w) => w.id === curLeg.toId);
    const legElapsedSec =
      legStartedAtRef.current > 0
        ? Math.max(0.1, Number(((Date.now() - legStartedAtRef.current) / 1000).toFixed(1)))
        : 0.1;

    setLegExecRecords((prev) =>
      prev.map((r, i) =>
        i === idx
          ? {
              ...r,
              status: 'completed',
              actualDistanceKm:
                agentReport?.legActualDistanceKm ?? curLeg.distanceKm,
              actualMaxSlopeDeg: Math.max(
                r.actualMaxSlopeDeg,
                agentReport?.legMaxSlopeDeg ?? telemetry.slopeDeg
              ),
              collisions: agentReport?.legCollisions ?? 0,
              replans: agentReport?.legReplans ?? 0,
              elapsedSec: legElapsedSec,
            }
          : r
      )
    );

    setVisitedOrder((prev) => [...prev, curLeg.toLetter]);
    appendRunEvent(
      'waypoint',
      `მივაღწიე ${curLeg.toLetter} წერტილს${destWp?.label ? ` (${destWp.label})` : ''}`
    );

    const action = !curLeg.isReturnLeg ? destWp?.action : 'none';
    if (action === 'photo') {
      setExecutionPaused(true);
      setPointActionPending({
        kind: 'photo',
        letter: curLeg.toLetter,
        label: destWp?.label ?? `წერტილი ${curLeg.toLetter}`,
        remainingSec: 2,
        legIndex: idx,
      });
      queuePhotoCapture(
        'scheduled',
        `წერტილი ${curLeg.toLetter}: ${destWp?.label ?? ''}`
      );
      setLegExecRecords((prev) =>
        prev.map((r, i) =>
          i === idx ? { ...r, photosCount: r.photosCount + 1 } : r
        )
      );
      appendRunEvent('photo', `წერტილი ${curLeg.toLetter} · ფოტო გადაღებულია`);
      pointActionTimerRef.current = window.setTimeout(() => {
        pointActionTimerRef.current = null;
        setPointActionPending(null);
        advanceToLegIndex(idx + 1);
      }, 1400);
      return;
    }

    if (action === 'wait') {
      const totalWait = Math.max(1, Math.min(60, destWp?.waitSec ?? 5));
      setExecutionPaused(true);
      setPointActionPending({
        kind: 'wait',
        letter: curLeg.toLetter,
        label: destWp?.label ?? `წერტილი ${curLeg.toLetter}`,
        remainingSec: totalWait,
        legIndex: idx,
      });
      appendRunEvent(
        'waypoint',
        `წერტილი ${curLeg.toLetter} · მოცდა ${totalWait} წმ`
      );
      let remaining = totalWait;
      pointActionTimerRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          if (pointActionTimerRef.current !== null) {
            window.clearInterval(pointActionTimerRef.current);
            pointActionTimerRef.current = null;
          }
          setPointActionPending(null);
          appendRunEvent(
            'waypoint',
            `მოცდა დასრულდა (${curLeg.toLetter}) — გზა გრძელდება`
          );
          advanceToLegIndex(idx + 1);
        } else {
          setPointActionPending((cur) =>
            cur ? { ...cur, remainingSec: remaining } : null
          );
        }
      }, 1000);
      return;
    }

    advanceToLegIndex(idx + 1);
  }, [
    cycleStage,
    finalizeExecuteToReport,
    agentReport,
    telemetry.slopeDeg,
    appendRunEvent,
    queuePhotoCapture,
    advanceToLegIndex,
  ]);

  const handleSkipActiveLeg = useCallback(() => {
    if (cycleStage !== 'execute' || execFinalizedRef.current) return;
    if (pointActionTimerRef.current !== null) {
      window.clearInterval(pointActionTimerRef.current);
      window.clearTimeout(pointActionTimerRef.current);
      pointActionTimerRef.current = null;
    }
    setPointActionPending(null);
    advancingLegLockRef.current = true;

    const idx = activeLegIndexRef.current;
    const curLeg = plannedLegsRef.current[idx];
    if (curLeg) {
      appendRunEvent(
        'replan',
        `გამოტოვდა ეტაპი ${curLeg.fromLetter} → ${curLeg.toLetter}`
      );
    }
    setLegExecRecords((prev) =>
      prev.map((r, i) =>
        i === idx
          ? {
              ...r,
              status: 'skipped',
              failureReason: 'მომხმარებელმა გამოტოვა ეტაპი',
            }
          : r
      )
    );
    advanceToLegIndex(idx + 1);
  }, [cycleStage, appendRunEvent, advanceToLegIndex]);

  const handleAbortAndReplan = useCallback(() => {
    if (!patchGrid || cycleStage !== 'execute') return;
    if (pointActionTimerRef.current !== null) {
      window.clearInterval(pointActionTimerRef.current);
      window.clearTimeout(pointActionTimerRef.current);
      pointActionTimerRef.current = null;
    }
    setPointActionPending(null);
    setAutoAgentActive(false);
    setExecutionPaused(false);
    advancingLegLockRef.current = false;

    const halfPatch = (patchGrid.size - 1) / 2;
    const roverCellNow: Point = {
      x: Math.max(
        0,
        Math.min(
          patchGrid.size - 1,
          Math.round(halfPatch + telemetry.eastM / patchGrid.cellMeters)
        )
      ),
      y: Math.max(
        0,
        Math.min(
          patchGrid.size - 1,
          Math.round(halfPatch - telemetry.northM / patchGrid.cellMeters)
        )
      ),
    };

    const newStart = createStartWaypoint(
      patchGrid,
      roverCellNow,
      landingSite.latDeg,
      landingSite.lonDeg,
      'მიმდინარე პოზიცია'
    );
    const idx = activeLegIndexRef.current;
    const remainingIds = new Set(
      plannedLegsRef.current
        .slice(idx)
        .filter((l) => !l.isReturnLeg)
        .map((l) => l.toId)
    );
    const remainingWps = waypointsRef.current.filter(
      (w, wIdx) => wIdx > 0 && remainingIds.has(w.id)
    );
    const nextList = assignWaypointLetters([newStart, ...remainingWps]);
    setCycleStage('plan');
    replanWithWaypoints(nextList, { openPlanStage: true });
    setWaypointPanelOpen(true);
  }, [
    patchGrid,
    cycleStage,
    telemetry.eastM,
    telemetry.northM,
    landingSite.latDeg,
    landingSite.lonDeg,
    replanWithWaypoints,
  ]);

  const handleGoalPicked = useCallback(
    (pt: Point) => {
      if (!patchGrid || cycleStage === 'execute') return;

      // Relocate an existing waypoint if user clicked "წერტილის შეცვლა"
      if (replacingWaypointId) {
        const geo = cellToPatchLatLon(
          landingSite.latDeg,
          landingSite.lonDeg,
          pt,
          patchGrid.size,
          patchGrid.cellMeters
        );
        const nextWps = waypointsRef.current.map((w) =>
          w.id === replacingWaypointId
            ? {
                ...w,
                cell: { x: pt.x, y: pt.y },
                latDeg: Math.round(geo.latDeg * 10000) / 10000,
                lonDeg: Math.round(geo.lonDeg * 10000) / 10000,
              }
            : w
        );
        setReplacingWaypointId(null);
        setOptimizationResult(null);
        replanWithWaypoints(nextWps);
        return;
      }

      // If WaypointPanel is open OR mission already has 2+ points and panel was opened, append B..H up to MAX_WAYPOINTS
      if (waypointPanelOpen || waypointsRef.current.length > 2) {
        if (waypointsRef.current.length >= MAX_WAYPOINTS) {
          setSafetyStopBanner(`მაქსიმუმ ${MAX_WAYPOINTS} წერტილი (A..H) დასაშვებია.`);
          return;
        }
        const newWp = createWaypointFromCell(
          patchGrid,
          pt,
          landingSite.latDeg,
          landingSite.lonDeg,
          waypointsRef.current.length
        );
        const nextWps = [...waypointsRef.current, newWp];
        setOptimizationResult(null);
        replanWithWaypoints(nextWps);
        return;
      }

      // Standard single-goal pick (updates point B while keeping start A)
      onChangeGoal(pt);
      setGoalReached(false);
      setAutoAgentActive(false);
      setSafetyStopBanner(null);
      const startWp =
        waypointsRef.current[0] ??
        createStartWaypoint(
          patchGrid,
          startCell,
          landingSite.latDeg,
          landingSite.lonDeg
        );
      const destWp = createWaypointFromCell(
        patchGrid,
        pt,
        landingSite.latDeg,
        landingSite.lonDeg,
        1,
        { id: waypointsRef.current[1]?.id ?? 'wp_goal_1', label: 'წერტილი B' }
      );
      replanWithWaypoints([startWp, destWp]);

      const res = findSafeRouteAStar(
        {
          size: patchGrid.size,
          cellMeters: patchGrid.cellMeters,
          heights: patchGrid.heights,
        },
        {
          start: startCell,
          goal: pt,
          maxSlopeDeg: forbiddenDeg,
          avoidCraters,
          rockMarginM,
          mode: planningMode,
        }
      );
      if (res.found) {
        setAgentPath(res.path);
        setAgentPhase('done');
        setAgentError(null);
        const stepHeights = res.path.map(
          (p) => patchGrid.heights[p.y * patchGrid.size + p.x]
        );
        onSaveAgentRun({
          mode: 'agent',
          completed: false,
          found: true,
          distanceKm: res.distanceKm,
          globalDistanceKm: res.distanceKm,
          localDetours: 0,
          localDetourMeters: 0,
          replans: 0,
          rocksAvoided: 0,
          craterRimsAvoided: res.craterRimsAvoided ?? 0,
          riskScore: res.riskScore ?? 0,
          uphillMeters: res.uphillMeters ?? 0,
          collisions: 0,
          steepestSlopeDeg: res.steepestSlopeDeg,
          elapsedMs: 0,
          path: res.path,
          stepSlopesDeg: res.stepSlopesDeg,
          stepHeights,
          maxSlopeLimitDeg: forbiddenDeg,
          exploredCount: res.exploredCount,
          baseline,
        });
      } else {
        setAgentPath([]);
        setAgentPhase('no_route');
        setAgentError(res.reason || 'მიზნამდე უსაფრთხო გზა არ მოიძებნა.');
        onSaveAgentRun(null);
      }
    },
    [
      patchGrid,
      cycleStage,
      replacingWaypointId,
      waypointPanelOpen,
      landingSite.latDeg,
      landingSite.lonDeg,
      replanWithWaypoints,
      onChangeGoal,
      startCell,
      forbiddenDeg,
      avoidCraters,
      rockMarginM,
      planningMode,
      onSaveAgentRun,
      baseline,
    ]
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
        activeMissionId={activeMissionId}
        siteLabel={landingSite.label}
        inSouthPole80m={siteStartsInSouthPole80m}
        goalCell={goal}
        agentPath={agentPath}
        waypoints={waypoints}
        plannedLegs={plannedLegs}
        activeLegIndex={activeLegIndex}
        missionSessionNonce={missionSessionNonce}
        pauseExecution={executionPaused}
        cameraMode={cameraMode}
        pipEnabled={pipEnabled}
        onTogglePip={() => setPipEnabled((v) => !v)}
        captureRequest={captureRequest}
        photoSchedule={cycleStage === 'execute' ? activePhotoSchedule : []}
        showSlopeOverlay={showSlopeOverlay}
        illustrativeDetailEnabled={illustrativeDetailEnabled}
        rockAbundance={rockAbundance}
        avoidCraters={avoidCraters}
        rockMarginM={rockMarginM}
        planningMode={planningMode}
        autoAgentActive={autoAgentActive}
        cautionDeg={cautionDeg}
        forbiddenDeg={forbiddenDeg}
        sunAngleDeg={sunAngleDeg}
        earthshineEnabled={earthshineEnabled}
        skySettings={skySettings}
        ephemeris={skyEphemeris}
        quality={settings.quality}
        sensitivity={settings.sensitivity}
        paused={paused}
        recoverSignal={recoverSignal}
        restartSignal={restartSignal}
        collisionFlashAt={collisionFlashAt}
        touchJoystickRef={touchJoystickRef}
        onStarmapError={setStarmapError}
        onTelemetry={(next) => {
          setTelemetry(next);
          if (next.slopeDeg > steepestSlopeRef.current) {
            steepestSlopeRef.current = next.slopeDeg;
          }
        }}
        onSensorUpdate={setSensorScan}
        onPerceptionUpdate={setPerception}
        onPickGoalCell={handleGoalPicked}
        onPhotoCaptured={handlePhotoCaptured}
        onPhotoError={(msg) => setStorageError(msg)}
        onTrackSample={(sample) => {
          if (trackSamplesRef.current.length < 2400) {
            trackSamplesRef.current.push(sample);
          }
        }}
        onAgentReplanned={(newPath, replanCount) => {
          setAgentPath(newPath);
          setAgentReport((prev) =>
            prev ? { ...prev, replans: replanCount } : prev
          );
        }}
        onAgentEvent={(kind, messageKa) => {
          appendRunEvent(kind, messageKa);
        }}
        onAgentSafetyStop={(reason) => {
          setAutoAgentActive(false);
          setSafetyStopBanner(reason);
          if (cycleStage === 'execute') {
            void finalizeExecuteToReport('failed', reason);
          }
        }}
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
          if (cycleStage === 'execute') {
            handleMultiLegWaypointReached();
          } else {
            setGoalReached(true);
            saveCurrentManualMetrics(true);
          }
        }}
      />

      {/* TOP HUD ROW: Clean non-overlapping layout at 375px and 1440px */}
      <div className="pointer-events-none absolute top-2 left-2 right-2 sm:top-2.5 sm:left-2.5 sm:right-2.5 z-15 flex items-start justify-between gap-1.5 sm:gap-2.5">
        {/* TOP-LEFT HUD: Site Name, Lat/Lon, Real-Data Perception, Resolution Note & Alerts */}
        <div className="flex-1 min-w-0 max-w-[192px] sm:max-w-[360px] flex flex-col gap-1.5">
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

            {/* Real-Data Perception Strip (Uphill arrow, Ahead slope, Landform, 30m Risk) */}
            {perception && (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pt-0.5 border-t border-[#8C8A86]/20 text-[9px] sm:text-[10px] font-mono tabular-nums text-[#E8EEF5]">
                <span
                  className="inline-flex items-center gap-1 text-[#F2A541]"
                  title={`აღმართის აზიმუტი ${Math.round(perception.uphillAzimuthDeg)}°`}
                >
                  <ArrowUp
                    className="w-3 h-3 transition-transform"
                    style={{ transform: `rotate(${Math.round(perception.uphillRelDeg)}deg)` }}
                    aria-hidden="true"
                  />
                  <span>აღმართი {perception.uphillSlopeDeg.toFixed(1)}°</span>
                </span>
                <span>წინ {perception.slopeAheadDeg.toFixed(1)}°</span>
                <span className="text-[#5FD0C5]">
                  {LANDFORM_LABELS[perception.landform]}
                </span>
                <span className="hidden sm:inline text-[#8C8A86]">
                  30მ რისკი:{' '}
                  <span
                    className={
                      perception.riskMap30m.maxRisk >= 70
                        ? 'text-[#E5533D]'
                        : 'text-[#E8EEF5]'
                    }
                  >
                    {perception.riskMap30m.maxRisk}%
                  </span>
                </span>
              </div>
            )}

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

            <p className="hidden sm:block text-[9px] text-[#8C8A86] leading-tight">
              ქვები სტატისტიკურია; რუკის გარჩევადობაზე მცირე ფერდობები უხილავია.
            </p>
          </div>

          {/* PLAN STAGE PANEL (Rover remains stationary until "დამტკიცება") */}
          {cycleStage === 'plan' && (aiBusy || aiError || activePlan) && (
            <div className="pointer-events-auto bg-[#05070D]/95 border border-[#8C8A86]/45 p-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 border-b border-[#8C8A86]/25 pb-1.5">
                <span className="font-mono text-[11px] uppercase tracking-wider text-[#F2A541]">
                  {aiBusy
                    ? 'PLAN · იგეგმება...'
                    : activePlan?.status === 'ready'
                      ? 'PLAN · მზადაა დასამტკიცებლად'
                      : 'PLAN · შეფასება'}
                </span>
                {activePlan && (
                  <span className="font-mono tabular-nums text-[11px] text-[#8C8A86]">
                    რისკი: {activePlan.estimatedRisk}/100
                  </span>
                )}
              </div>

              {aiBusy && (
                <p className="text-xs text-[#E8EEF5]">
                  აგენტი აანალიზებს რელიეფს და თვლის უსაფრთხო A* მარშრუტს...
                </p>
              )}

              {aiError && (
                <div className="space-y-2" role="alert">
                  <p className="text-xs text-[#E5533D]">{aiError}</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSubmitAiTask(taskInput)}
                      className="px-2.5 py-1 border border-[#F2A541] text-[#F2A541] text-[11px] cursor-pointer"
                    >
                      ხელახლა ცდა
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelPlan}
                      className="px-2.5 py-1 border border-[#8C8A86]/45 text-[#E8EEF5] text-[11px] cursor-pointer"
                    >
                      ხელით ტარებაზე გადასვლა
                    </button>
                  </div>
                </div>
              )}

              {activePlan && !aiBusy && (
                <div className="space-y-2.5">
                  <div className="space-y-0.5">
                    <p className="text-[11px] text-[#8C8A86]">მიზანი</p>
                    <p className="font-medium text-[#E8EEF5]">{activePlan.goalLabel}</p>
                  </div>

                  <div className="grid grid-cols-3 gap-2 border-y border-[#8C8A86]/20 py-1.5 font-mono tabular-nums text-[11px]">
                    <div>
                      <span className="text-[#8C8A86] block font-sans text-[10px]">სიგრძე</span>
                      <span className="text-[#E8EEF5]">{activePlan.lengthKm.toFixed(2)} კმ</span>
                    </div>
                    <div>
                      <span className="text-[#8C8A86] block font-sans text-[10px]">მაქს. დახრა</span>
                      <span className="text-[#E8EEF5]">{activePlan.maxSlopeDeg.toFixed(1)}°</span>
                    </div>
                    <div>
                      <span className="text-[#8C8A86] block font-sans text-[10px]">ზღვარი</span>
                      <span className="text-[#5FD0C5]">{activePlan.constraints.maxSlopeDeg}°</span>
                    </div>
                  </div>

                  <div className="text-[10px] text-[#8C8A86] flex flex-wrap gap-x-3 gap-y-0.5 font-mono">
                    <span>კრატერის არიდება: {activePlan.constraints.avoidCraters ? 'კი' : 'არა'}</span>
                    <span>ქვების მარჟა: {activePlan.constraints.rockMarginM.toFixed(1)} მ</span>
                    {activePlan.totalEstimatedTimeSec !== undefined && activePlan.totalEstimatedTimeSec > 0 && (
                      <span>სავარაუდო დრო: ~{formatDurationKa(activePlan.totalEstimatedTimeSec)}</span>
                    )}
                    {activePlan.photoSchedule && activePlan.photoSchedule.length > 0 && (
                      <span className="text-[#5FD0C5]">
                        ფოტო-გრაფიკი: {activePlan.photoSchedule.length} წესი
                      </span>
                    )}
                  </div>

                  {activePlan.legs && activePlan.legs.length > 0 && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] text-[#8C8A86] uppercase tracking-wider">
                        <span>ეტაპები ({activePlan.legs.length})</span>
                        <button
                          type="button"
                          onClick={() => setWaypointPanelOpen(true)}
                          className="text-[#F2A541] hover:underline cursor-pointer normal-case"
                        >
                          წერტილების რედაქტირება
                        </button>
                      </div>
                      <div className="space-y-1 max-h-28 overflow-y-auto">
                        {activePlan.legs.map((leg) => (
                          <div
                            key={`${leg.index}_${leg.fromId}_${leg.toId}`}
                            className={`flex items-center justify-between gap-2 px-2 py-1 border text-[10px] font-mono ${
                              leg.found
                                ? 'border-[#8C8A86]/25 bg-[#080C15] text-[#E8EEF5]'
                                : 'border-[#E5533D] bg-[#E5533D]/10 text-[#E5533D]'
                            }`}
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="inline-block w-2 h-2 shrink-0"
                                style={{ backgroundColor: leg.colorHex }}
                              />
                              <span>
                                {leg.fromLetter} → {leg.toLetter}
                              </span>
                            </span>
                            {leg.found ? (
                              <span className="tabular-nums text-[#8C8A86]">
                                {leg.distanceKm.toFixed(2)} კმ · {leg.maxSlopeDeg.toFixed(1)}° ·{' '}
                                {formatDurationKa(leg.estimatedTimeSec)}
                              </span>
                            ) : (
                              <span>შეუძლებელია</span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {activePlan.status === 'ready' && activePlan.steps.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] text-[#8C8A86] uppercase tracking-wider">
                        შესრულების ნაბიჯები
                      </p>
                      <ol className="list-decimal list-inside space-y-0.5 text-[11px] text-[#E8EEF5]/95 max-h-28 overflow-y-auto">
                        {activePlan.steps.map((st, idx) => (
                          <li key={idx}>{st}</li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {activePlan.refusalReason && (
                    <div className="border-l-2 border-[#E5533D] pl-2 py-0.5 text-[11px] text-[#E5533D]">
                      {activePlan.refusalReason}
                    </div>
                  )}

                  {activePlan.whatCouldGoWrong.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] text-[#F2A541] uppercase tracking-wider">
                        რა შეიძლება წავიდეს არასწორად
                      </p>
                      <ul className="space-y-0.5 text-[10px] text-[#8C8A86] leading-snug max-h-24 overflow-y-auto">
                        {activePlan.whatCouldGoWrong.map((w, idx) => (
                          <li key={idx}>• {w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {activePlan.alternativeSuggestion && (
                    <button
                      type="button"
                      onClick={() => {
                        setTaskInput(activePlan.alternativeSuggestion!.commandText);
                        void handleSubmitAiTask(activePlan.alternativeSuggestion!.commandText);
                      }}
                      className="w-full text-left px-2.5 py-1.5 border border-[#5FD0C5]/60 text-[11px] text-[#5FD0C5] hover:bg-[#5FD0C5]/10 cursor-pointer"
                    >
                      უსაფრთხო ალტერნატივა: {activePlan.alternativeSuggestion.label}
                    </button>
                  )}

                  {editingPlanPrompt && (
                    <form
                      onSubmit={(e: FormEvent) => {
                        e.preventDefault();
                        void handleSubmitAiTask(taskInput);
                      }}
                      className="flex items-center gap-1.5 pt-1"
                    >
                      <input
                        type="text"
                        value={taskInput}
                        onChange={(e) => setTaskInput(e.target.value.slice(0, 800))}
                        maxLength={800}
                        className="flex-1 min-w-0 bg-[#0A0F1A] border border-[#8C8A86]/50 px-2 py-1 text-[11px] text-[#E8EEF5] focus:outline-none focus:border-[#F2A541]"
                      />
                      <button
                        type="submit"
                        disabled={!taskInput.trim()}
                        className="px-2.5 py-1 bg-[#F2A541] text-[#05070D] text-[11px] font-semibold cursor-pointer"
                      >
                        განახლება
                      </button>
                    </form>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#8C8A86]/20">
                    {activePlan.status === 'ready' && (
                      <button
                        type="button"
                        onClick={handleApprovePlan}
                        className="flex-1 px-3 py-1.5 bg-[#F2A541] text-[#05070D] text-xs font-semibold hover:bg-[#F2A541]/90 cursor-pointer"
                      >
                        დამტკიცება
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingPlanPrompt((v) => !v)}
                      className="px-2.5 py-1.5 border border-[#8C8A86]/45 text-xs text-[#E8EEF5] hover:border-[#E8EEF5] cursor-pointer"
                    >
                      შეცვლა
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelPlan}
                      className="px-2.5 py-1.5 border border-[#8C8A86]/35 text-xs text-[#8C8A86] hover:text-[#E5533D] hover:border-[#E5533D] cursor-pointer"
                    >
                      გაუქმება
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* EXECUTE STAGE LIVE TELEMETRY, MULTI-LEG HUD & MID-EXECUTION CONTROLS */}
          {cycleStage === 'execute' && (() => {
            const totalLegs = Math.max(1, plannedLegs.length);
            const activeLeg = plannedLegs[activeLegIndex];
            const legPct = agentReport?.legProgressPct ?? agentReport?.progressPct ?? 0;
            const totalPlannedKm = plannedLegs.reduce(
              (s, l) => s + (l.found ? l.distanceKm : 0),
              0
            );
            const completedLegsKm = legExecRecords.reduce(
              (s, r) => s + (r.status === 'completed' || r.status === 'skipped' ? r.plannedDistanceKm : 0),
              0
            );
            const activeLegKmDone = activeLeg ? (activeLeg.distanceKm * legPct) / 100 : 0;
            const overallPct =
              plannedLegs.length > 0
                ? Math.min(
                    100,
                    Math.round(
                      ((completedLegsKm + activeLegKmDone) /
                        Math.max(0.01, totalPlannedKm)) *
                        100
                    )
                  )
                : legPct;
            const remainingKm = Math.max(
              0,
              totalPlannedKm - (completedLegsKm + activeLegKmDone)
            );
            return (
              <div className="pointer-events-auto bg-[#05070D]/95 border border-[#5FD0C5]/60 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[#5FD0C5]">
                    {activeLeg
                      ? `ეტაპი ${activeLegIndex + 1}/${totalLegs}: ${activeLeg.fromLetter} → ${activeLeg.toLetter}`
                      : 'EXECUTE · ავტონომიური სვლა'}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-[#E8EEF5]">
                    {overallPct}%
                  </span>
                </div>

                {/* Overall mission progress bar */}
                <div className="space-y-1">
                  <div className="w-full h-1.5 bg-[#8C8A86]/25 overflow-hidden">
                    <div
                      className="h-full bg-[#5FD0C5] transition-all duration-150"
                      style={{ width: `${Math.max(3, overallPct)}%` }}
                    />
                  </div>
                  {plannedLegs.length > 1 && (
                    <div className="flex items-center justify-between text-[10px] font-mono text-[#8C8A86]">
                      <span>მიმდინარე ეტაპი: {legPct}%</span>
                      <span>დარჩა: {remainingKm.toFixed(2)} კმ</span>
                    </div>
                  )}
                </div>

                {pointActionPending && (
                  <div className="border border-[#F2A541] bg-[#F2A541]/12 px-2 py-1.5 text-[11px] font-mono text-[#F2A541]">
                    {pointActionPending.kind === 'photo'
                      ? `წერტილი ${pointActionPending.letter}: ანძის ფოტოს გადაღება...`
                      : `წერტილი ${pointActionPending.letter}: მოცდა (${pointActionPending.remainingSec} წმ)`}
                  </div>
                )}

                {activePlan && activePlan.steps.length > 0 && (() => {
                  const pct = overallPct;
                  const stepIdx = Math.min(
                    activePlan.steps.length - 1,
                    Math.floor((pct / 100) * activePlan.steps.length)
                  );
                  return (
                    <p className="text-[11px] text-[#E8EEF5]">
                      <span className="font-mono text-[#F2A541]">
                        ნაბიჯი {stepIdx + 1}/{activePlan.steps.length}:
                      </span>{' '}
                      {activePlan.steps[stepIdx]}
                    </p>
                  );
                })()}

                <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[10px] sm:text-[11px] border-y border-[#8C8A86]/20 py-1.5">
                  <div>
                    <span className="text-[#8C8A86] block font-sans text-[9px]">სიჩქარე / დახრა</span>
                    <span>
                      {Math.abs(telemetry.speedMps).toFixed(1)} მ/წმ · {telemetry.slopeDeg.toFixed(1)}°
                    </span>
                  </div>
                  <div>
                    <span className="text-[#8C8A86] block font-sans text-[9px]">სენსორი / გეგმვა</span>
                    <span>
                      {sensorScan.detections.length} აღმოჩ. · {agentReport?.replans ?? 0} გადაგ.
                    </span>
                  </div>
                  <div>
                    <span className="text-[#8C8A86] block font-sans text-[9px]">შეჯახება</span>
                    <span className={collisions > 0 ? 'text-[#E5533D]' : 'text-[#5FD0C5]'}>
                      {collisions}
                    </span>
                  </div>
                </div>

                {runEvents.length > 0 && (
                  <div className="space-y-0.5 max-h-20 overflow-y-auto text-[10px] font-mono">
                    {runEvents.slice(-4).map((ev, idx) => (
                      <p
                        key={`${ev.tSec}_${idx}`}
                        className={
                          ev.kind === 'collision' || ev.kind === 'fail'
                            ? 'text-[#E5533D]'
                            : ev.kind === 'crater' || ev.kind === 'rock' || ev.kind === 'replan'
                              ? 'text-[#F2A541]'
                              : ev.kind === 'waypoint' || ev.kind === 'photo'
                                ? 'text-[#5FD0C5]'
                                : 'text-[#E8EEF5]/90'
                        }
                      >
                        [{ev.tSec.toFixed(1)}წმ] {ev.messageKa}
                      </p>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={Boolean(pointActionPending)}
                    onClick={() => {
                      setExecutionPaused((p) => {
                        const next = !p;
                        appendRunEvent(
                          'stop',
                          next ? 'სვლა დროებით შეჩერდა (პაუზა)' : 'სვლა გაგრძელდა'
                        );
                        return next;
                      });
                    }}
                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 border border-[#F2A541]/60 text-[#F2A541] text-[11px] font-semibold hover:bg-[#F2A541]/15 disabled:opacity-45 cursor-pointer"
                  >
                    {executionPaused ? (
                      <>
                        <Play className="w-3 h-3" aria-hidden="true" />
                        <span>გაგრძელება</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3 h-3" aria-hidden="true" />
                        <span>პაუზა</span>
                      </>
                    )}
                  </button>

                  {plannedLegs.length > 1 && (
                    <button
                      type="button"
                      onClick={handleSkipActiveLeg}
                      className="inline-flex items-center justify-center gap-1 px-2 py-1.5 border border-[#5FD0C5]/60 text-[#5FD0C5] text-[11px] font-semibold hover:bg-[#5FD0C5]/15 cursor-pointer"
                    >
                      <SkipForward className="w-3 h-3" aria-hidden="true" />
                      <span>ეტაპის გამოტოვება</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleAbortAndReplan}
                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 border border-[#8C8A86]/50 text-[#E8EEF5] text-[11px] font-semibold hover:border-[#F2A541] hover:text-[#F2A541] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>გადაგეგმვა</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      appendRunEvent('stop', 'მომხმარებელმა შეაჩერა მისია');
                      void finalizeExecuteToReport('stopped');
                    }}
                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 border border-[#E5533D] bg-[#E5533D]/15 text-[#E5533D] text-[11px] font-semibold hover:bg-[#E5533D]/25 cursor-pointer"
                  >
                    <Square className="w-3 h-3" aria-hidden="true" />
                    <span>გაჩერება</span>
                  </button>
                </div>
              </div>
            );
          })()}

          {reportGenerating && (
            <div className="pointer-events-auto bg-[#05070D]/95 border border-[#F2A541]/60 px-3 py-2 text-xs text-[#F2A541] font-mono">
              იქმნება მისიის ანგარიში ტელემეტრიიდან...
            </div>
          )}

          {/* Legacy Autonomous Agent Live Detour & Re-plan Telemetry Banner (outside Cycle Execute) */}
          {cycleStage !== 'execute' &&
            (autoAgentActive ||
              (agentReport &&
                (agentReport.localDetours > 0 || agentReport.replans > 0))) && (
            <div className="pointer-events-auto bg-[#05070D]/92 border border-[#5FD0C5]/55 px-2 sm:px-3 py-1.5 text-[10px] sm:text-[11px] space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[#5FD0C5] font-medium">
                <span>
                  {autoAgentActive
                    ? agentReport?.detourActive
                      ? 'აგენტი: ლოკალური შემოვლა'
                      : 'აგენტი: 10 Hz A* მართვა'
                    : 'აგენტის გავლა'}
                </span>
                {autoAgentActive && (
                  <span className="font-mono text-[10px] text-[#8C8A86]">WASD აჩერებს</span>
                )}
              </div>
              {agentReport && (
                <div className="flex flex-wrap gap-x-2.5 text-[#E8EEF5] font-mono tabular-nums">
                  <span>A*: {agentReport.globalDistanceKm.toFixed(2)} კმ</span>
                  <span>გეგმვა: {agentReport.replans}</span>
                  <span>ქვა: {agentReport.rocksAvoided}</span>
                  <span>კრატერი: {agentReport.craterRimsAvoided}</span>
                  <span>შეჯახება: {agentReport.collisions}</span>
                </div>
              )}
            </div>
          )}

          {safetyStopBanner && (
            <div
              role="alert"
              className="pointer-events-auto bg-[#05070D]/95 border border-[#F2A541] px-2.5 py-2 text-[11px] text-[#F2A541] flex items-start justify-between gap-2"
            >
              <span>{safetyStopBanner}</span>
              <button
                type="button"
                onClick={() => setSafetyStopBanner(null)}
                className="text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
                aria-label="დახურვა"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {storageError && (
            <div
              role="alert"
              className="pointer-events-auto bg-[#05070D]/95 border border-[#E5533D] px-2.5 py-2 text-[11px] text-[#E5533D] flex items-start justify-between gap-2"
            >
              <span>{storageError}</span>
              <button
                type="button"
                onClick={() => setStorageError(null)}
                className="text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
                aria-label="დახურვა"
              >
                <X className="w-3.5 h-3.5" />
              </button>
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

          {/* Camera Mode, PiP, Slope Overlay & Illustrative Detail Toggles */}
          <div className="pointer-events-auto flex flex-wrap justify-end items-center gap-1 sm:gap-1.5 max-w-[178px] sm:max-w-none">
            <button
              type="button"
              onClick={() =>
                setCameraMode((m) =>
                  m === 'chase'
                    ? 'mast'
                    : m === 'mast'
                      ? 'cockpit'
                      : m === 'cockpit'
                        ? 'overhead'
                        : 'chase'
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
              aria-pressed={pipEnabled}
              onClick={() => setPipEnabled((v) => !v)}
              className={`inline-flex items-center gap-1 px-1.5 sm:px-2 py-1 sm:py-1.5 bg-[#05070D]/90 border text-[10px] sm:text-[11px] rounded-sm cursor-pointer ${
                pipEnabled
                  ? 'border-[#5FD0C5]/65 text-[#5FD0C5]'
                  : 'border-[#8C8A86]/35 text-[#8C8A86] hover:text-[#E8EEF5]'
              }`}
              title="ანძის კამერის PiP ჩვენება/დამალვა [V]"
            >
              <PictureInPicture2 className="w-3 sm:w-3.5 h-3 sm:h-3.5" aria-hidden="true" />
              <span>PiP</span>
              <span className="hidden sm:inline">[V]</span>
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

            <SkyControlPanel
              skySettings={skySettings}
              ephemeris={skyEphemeris}
              onChangeSkySettings={onChangeSkySettings}
              starmapError={starmapError}
              compactButton
              openDirection="down"
              align="right"
            />
          </div>
        </div>
      </div>

      {/* BOTTOM-LEFT: Tactical Minimap */}
      <div className="pointer-events-none absolute bottom-28 sm:bottom-14 left-2 sm:left-2.5 z-15">
        <div className="pointer-events-auto">
          <MissionMinimap
            patchGrid={patchGrid}
            roverCell={roverGridCell}
            roverYawRad={telemetry.yawRad}
            goalCell={goal}
            trailCells={trailCells}
            agentPath={agentPath}
            waypoints={waypoints}
            plannedLegs={plannedLegs}
            activeLegIndex={activeLegIndex}
            cautionDeg={cautionDeg}
            forbiddenDeg={forbiddenDeg}
            showSlopeOverlay={showSlopeOverlay}
            perception={perception}
            sensorScan={sensorScan}
            onPickGoalCell={handleGoalPicked}
          />
        </div>
      </div>

      {/* BOTTOM-RIGHT (mobile & tablet <1024px): Analog Touch Joystick */}
      <div className="lg:hidden pointer-events-none absolute bottom-28 sm:bottom-14 right-3 z-15">
        <div className="pointer-events-auto">
          <TouchJoystick
            disabled={paused}
            onChange={(axis) => {
              touchJoystickRef.current = axis;
            }}
          />
        </div>
      </div>

      {/* BOTTOM CONTROL DOCK + GALLERY DRAWER + AI TASK CONSOLE + COLLAPSIBLE SIMULATION SLIDERS */}
      <div className="pointer-events-none absolute bottom-2 left-2.5 right-2.5 z-20 flex flex-col items-center">
        {/* Multi-Waypoint Route Builder Drawer */}
        {waypointPanelOpen && (
          <WaypointPanel
            waypoints={waypoints}
            plannedLegs={plannedLegs}
            grid={patchGrid}
            landingLatDeg={landingSite.latDeg}
            landingLonDeg={landingSite.lonDeg}
            maxSlopeDeg={forbiddenDeg}
            avoidCraters={avoidCraters}
            rockMarginM={rockMarginM}
            planningMode={planningMode}
            returnToStart={returnToStart}
            fixedEndOptimization={fixedEndOptimization}
            optimizationResult={optimizationResult}
            replacingWaypointId={replacingWaypointId}
            canApprovePlan={
              waypoints.length >= 2 &&
              plannedLegs.length > 0 &&
              plannedLegs.every((l) => l.found) &&
              cycleStage !== 'execute'
            }
            onToggleReturnToStart={(val) => {
              setReturnToStart(val);
              setOptimizationResult(null);
              replanWithWaypoints(waypoints, { returnToStart: val });
            }}
            onToggleFixedEnd={setFixedEndOptimization}
            onReorderWaypoints={(orderedIds) => {
              setOptimizationResult(null);
              replanWithWaypoints(reorderWaypoints(waypoints, orderedIds));
            }}
            onMoveWaypoint={(index, direction) => {
              setOptimizationResult(null);
              replanWithWaypoints(moveWaypoint(waypoints, index, direction));
            }}
            onRenameWaypoint={(id, label) => {
              setWaypoints((prev) =>
                prev.map((w) => (w.id === id ? { ...w, label } : w))
              );
            }}
            onDeleteWaypoint={(id) => {
              setOptimizationResult(null);
              replanWithWaypoints(removeWaypointById(waypoints, id));
            }}
            onSetWaypointAction={(id, action, waitSec) => {
              const updated = waypoints.map((w) =>
                w.id === id
                  ? {
                      ...w,
                      action,
                      waitSec: action === 'wait' ? waitSec ?? w.waitSec ?? 5 : undefined,
                    }
                  : w
              );
              replanWithWaypoints(updated);
            }}
            onAddByLatLon={(latDeg, lonDeg, label) => {
              if (waypoints.length >= MAX_WAYPOINTS) {
                return `მაქსიმუმ ${MAX_WAYPOINTS} წერტილი (A..H) დასაშვებია.`;
              }
              const cell = latLonToPatchCell(
                landingSite.latDeg,
                landingSite.lonDeg,
                latDeg,
                lonDeg,
                patchGrid.size,
                patchGrid.cellMeters
              );
              if (!cell) {
                const spanKm = ((patchGrid.size * patchGrid.cellMeters) / 1000).toFixed(2);
                return `კოორდინატები სცდება აქტიური ლოკალური რუკის ფარგლებს (${spanKm}×${spanKm} კმ).`;
              }
              const newWp = createWaypointFromCell(
                patchGrid,
                cell,
                landingSite.latDeg,
                landingSite.lonDeg,
                waypoints.length,
                { label }
              );
              setOptimizationResult(null);
              replanWithWaypoints([...waypoints, newWp]);
              return null;
            }}
            onStartReplaceWaypoint={setReplacingWaypointId}
            onOptimizeOrder={() => {
              const out = optimizeWaypointOrder(patchGrid, waypoints, {
                maxSlopeDeg: forbiddenDeg,
                avoidCraters,
                rockMarginM,
                mode: planningMode,
                fixedEnd: fixedEndOptimization,
                returnToStart,
              });
              setOptimizationResult(out.optimization);
              replanWithWaypoints(out.orderedWaypoints, {
                optimization: out.optimization,
              });
            }}
            onPlanMission={() => {
              replanWithWaypoints(waypoints, { openPlanStage: true });
            }}
            onApproveMission={() => {
              const res = replanWithWaypoints(waypoints, { openPlanStage: true });
              if (res && res.allReachable) {
                const built = buildPlanFromMultiLeg(waypoints, res);
                setActivePlan(built);
                launchMultiLegExecution(built, res.legs);
              }
            }}
            onRelaxSlope={(nextSlopeDeg) => {
              setForbiddenDeg(nextSlopeDeg);
              replanWithWaypoints(waypoints, { maxSlopeDeg: nextSlopeDeg });
            }}
            onDisableCraterAvoidance={() => {
              setAvoidCraters(false);
              replanWithWaypoints(waypoints, { avoidCraters: false });
            }}
            onSkipWaypoint={(wpId) => {
              setOptimizationResult(null);
              replanWithWaypoints(removeWaypointById(waypoints, wpId));
            }}
            onInsertDetour={(beforeWpId, detour) => {
              const idx = waypoints.findIndex((w) => w.id === beforeWpId);
              if (idx <= 0 || waypoints.length >= MAX_WAYPOINTS) return;
              const detourWp = createWaypointFromCell(
                patchGrid,
                detour.cell,
                landingSite.latDeg,
                landingSite.lonDeg,
                idx,
                { label: detour.label }
              );
              const next = [
                ...waypoints.slice(0, idx),
                detourWp,
                ...waypoints.slice(idx),
              ];
              setOptimizationResult(null);
              replanWithWaypoints(next);
            }}
            onClose={() => {
              setWaypointPanelOpen(false);
              setReplacingWaypointId(null);
            }}
          />
        )}

        {/* Rover Mast Camera Gallery Drawer */}
        {galleryOpen && (
          <div className="pointer-events-auto mb-1.5 w-[min(100%,860px)] bg-[#05070D]/95 border border-[#F2A541]/50 p-3 sm:p-4">
            <PhotoGalleryPanel
              photos={missionPhotos}
              onDeletePhoto={handleDeletePhoto}
              onCapturePhoto={() => queuePhotoCapture('manual', 'მომხმარებლის კადრი')}
              compact
              onCloseDrawer={() => setGalleryOpen(false)}
            />
          </div>
        )}

        {/* AI Georgian Task & Tool Trace Drawer */}
        {aiDrawerOpen && (
          <div className="pointer-events-auto mb-1.5 w-[min(100%,760px)] max-h-[55dvh] overflow-y-auto bg-[#05070D]/95 border border-[#5FD0C5]/45 p-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#8C8A86]/20">
              <div className="flex items-center gap-1.5 text-[#5FD0C5] font-medium">
                <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                <span>AI მისიის დამგეგმავი (ქართული დავალება)</span>
              </div>
              <button
                type="button"
                onClick={() => setAiDrawerOpen(false)}
                className="text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
                aria-label="დავალების პანელის დახურვა"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Mic-free Quick Task Chips */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_TASK_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={aiBusy}
                  onClick={() => {
                    setTaskInput(chip);
                    void handleSubmitAiTask(chip);
                  }}
                  className="px-2 py-1 text-[10px] sm:text-[11px] bg-[#0A0F1A] border border-[#8C8A86]/35 text-[#E8EEF5] hover:border-[#F2A541] hover:text-[#F2A541] rounded-sm text-left cursor-pointer disabled:opacity-45"
                >
                  {chip}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                void handleSubmitAiTask();
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={taskInput}
                onChange={(e) => setTaskInput(e.target.value)}
                placeholder="მაგ: წადი ბორცვთან, კრატერები აარიდე..."
                maxLength={800}
                disabled={aiBusy}
                className="flex-1 min-w-0 bg-[#0A0F1A] border border-[#8C8A86]/40 px-2.5 py-1.5 text-xs text-[#E8EEF5] placeholder:text-[#8C8A86] focus:outline-none focus:border-[#5FD0C5]"
              />
              <button
                type="submit"
                disabled={aiBusy || !taskInput.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#5FD0C5] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#5FD0C5]/90 disabled:opacity-45 cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>გაგზავნა</span>
              </button>
            </form>

            {aiBusy && (
              <p className="text-[11px] text-[#F2A541] font-mono">
                აგენტი გეგმავს...
              </p>
            )}

            {aiError && (
              <div
                role="alert"
                className="border border-[#E5533D]/55 bg-[#E5533D]/10 px-2.5 py-2 text-[11px] text-[#E8EEF5]"
              >
                {aiError}
              </div>
            )}

            {aiTrace.length > 0 && (
              <div className="space-y-1 border-t border-[#8C8A86]/20 pt-2">
                <p className="text-[10px] text-[#8C8A86] uppercase tracking-wider">
                  გამოძახებული ხელსაწყოები:
                </p>
                <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                  {aiTrace.map((step, i) => (
                    <div
                      key={`${step.toolName}_${i}`}
                      className="text-[10px] font-mono bg-[#080C15] border border-[#8C8A86]/25 px-2 py-1 flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className={step.ok ? 'text-[#5FD0C5]' : 'text-[#E5533D]'}>
                        {i + 1}. {step.toolName}({JSON.stringify(step.args)})
                      </span>
                      <span className="text-[#E8EEF5]/80 truncate max-w-full">
                        {JSON.stringify(step.result)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {aiReply && (
              <div className="border-t border-[#8C8A86]/20 pt-2 text-xs text-[#E8EEF5] leading-relaxed">
                {aiReply}
              </div>
            )}
          </div>
        )}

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

            {/* Autonomous Constraints & Sun Angle */}
            <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-[#8C8A86]/20">
              <label
                htmlFor="rock-margin"
                className="inline-flex items-center gap-1.5 text-[11px] text-[#E8EEF5] shrink-0"
              >
                <span>ქვების მარჟა</span>
              </label>
              <input
                id="rock-margin"
                type="range"
                min={0.5}
                max={4.5}
                step={0.5}
                value={rockMarginM}
                onChange={(e) => setRockMarginM(Number(e.target.value))}
                className="lunar-slider w-24"
              />
              <span className="font-mono tabular-nums text-[11px] text-[#5FD0C5]">
                {rockMarginM.toFixed(1)} მ
              </span>

              <button
                type="button"
                onClick={() => setAvoidCraters((v) => !v)}
                className={`px-2 py-1 border rounded-sm text-[11px] cursor-pointer ${
                  avoidCraters
                    ? 'border-[#5FD0C5] bg-[#5FD0C5]/12 text-[#5FD0C5]'
                    : 'border-[#8C8A86]/35 text-[#8C8A86]'
                }`}
              >
                კრატერების არიდება
              </button>

              <select
                aria-label="დაგეგმვის რეჟიმი"
                value={planningMode}
                onChange={(e) => setPlanningMode(e.target.value as PlanningMode)}
                className="bg-[#0A0F1A] border border-[#8C8A86]/35 px-2 py-1 text-[11px] text-[#E8EEF5] rounded-sm"
              >
                <option value="safest">ყველაზე უსაფრთხო</option>
                <option value="balanced">დაბალანსებული</option>
                <option value="fastest">სწრაფი</option>
              </select>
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
                value={
                  skySettings.autoSunFromTime
                    ? Math.max(2, Math.min(75, Math.round(skyEphemeris.sun.altitudeDeg)))
                    : sunAngleDeg
                }
                onChange={(e) => {
                  setSunAngleDeg(Number(e.target.value));
                  onChangeSkySettings({ ...skySettings, autoSunFromTime: false });
                }}
                className="lunar-slider flex-1 min-w-[120px]"
              />
              <span className="font-mono tabular-nums text-[11px] text-[#E8EEF5] w-14 text-right">
                {skySettings.autoSunFromTime
                  ? `${skyEphemeris.sun.altitudeDeg.toFixed(1)}°`
                  : `${sunAngleDeg}°`}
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

        <p className="hidden sm:block text-[9px] text-[#8C8A86]/80 mb-0.5 select-text">
          ვარსკვლავები: NASA SVS Deep Star Maps 2020; პოზიციები: astronomy-engine
        </p>

        {/* Primary Action Strip */}
        <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 sm:gap-1.5 bg-[#05070D]/92 border border-[#8C8A86]/35 px-2 sm:px-2.5 py-1.5">
          <span className="hidden xl:inline text-[11px] text-[#8C8A86] px-1.5">
            <span className="font-mono text-[#E8EEF5]">WASD</span>/ისრები: მართვა ·{' '}
            <span className="font-mono text-[#E8EEF5]">R</span>: დაბრუნება · დააჭირეთ რელიეფს მიზნისთვის
          </span>

          <button
            type="button"
            aria-expanded={waypointPanelOpen}
            onClick={() => {
              setWaypointPanelOpen((v) => !v);
              setAiDrawerOpen(false);
              setControlsOpen(false);
              setGalleryOpen(false);
            }}
            className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 border text-[11px] sm:text-xs font-semibold rounded-sm cursor-pointer ${
              waypointPanelOpen
                ? 'border-[#F2A541] bg-[#F2A541]/18 text-[#F2A541]'
                : 'border-[#F2A541]/55 text-[#F2A541] hover:bg-[#F2A541]/10'
            }`}
            title="მრავალწერტილიანი მარშრუტის პანელი (A..H)"
          >
            <Route className="w-3.5 h-3.5" aria-hidden="true" />
            <span>მარშრუტი</span>
            <span className="font-mono tabular-nums text-[10px] text-[#E8EEF5]">
              ({waypoints.length})
            </span>
          </button>

          <button
            type="button"
            aria-expanded={aiDrawerOpen}
            onClick={() => {
              setAiDrawerOpen((v) => !v);
              setWaypointPanelOpen(false);
              setControlsOpen(false);
              setGalleryOpen(false);
            }}
            className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 border text-[11px] sm:text-xs font-semibold rounded-sm cursor-pointer ${
              aiDrawerOpen
                ? 'border-[#5FD0C5] bg-[#5FD0C5]/18 text-[#5FD0C5]'
                : 'border-[#5FD0C5]/60 text-[#5FD0C5] hover:bg-[#5FD0C5]/10'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            <span>AI დავალება</span>
          </button>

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
            title="აგენტი მიჰყვება A*-ს და 10 Hz-ზე 15 მ სენსორით უვლის ქვებსა და კრატერებს"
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
            onClick={() => queuePhotoCapture('manual', 'მომხმარებლის კადრი')}
            className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 border border-[#F2A541]/65 text-[#F2A541] text-[11px] sm:text-xs font-semibold rounded-sm hover:bg-[#F2A541] hover:text-[#05070D] cursor-pointer"
            title="სრული ხარისხის კადრის გადაღება ანძის კამერით [P]"
          >
            <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            <span>ფოტო</span>
            <span className="hidden sm:inline font-mono">[P]</span>
          </button>

          <button
            type="button"
            aria-expanded={galleryOpen}
              onClick={() => {
                setGalleryOpen((v) => !v);
                setWaypointPanelOpen(false);
                setAiDrawerOpen(false);
                setControlsOpen(false);
              }}
              className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 border text-[11px] sm:text-xs rounded-sm cursor-pointer ${
                galleryOpen
                  ? 'border-[#F2A541] bg-[#F2A541]/15 text-[#F2A541]'
                  : 'border-[#8C8A86]/45 text-[#E8EEF5] hover:border-[#F2A541] hover:text-[#F2A541]'
              }`}
              title="გადაღებული ფოტოების გალერეა"
            >
              <Images className="w-3.5 h-3.5" aria-hidden="true" />
              <span>გალერეა</span>
              <span className="font-mono tabular-nums text-[#5FD0C5]">
                ({missionPhotos.length})
              </span>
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
              onClick={() => {
                setControlsOpen((v) => !v);
                setWaypointPanelOpen(false);
                setAiDrawerOpen(false);
                setGalleryOpen(false);
              }}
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
