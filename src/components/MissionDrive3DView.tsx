import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  findSafeRouteAStar,
  type PlanningMode,
  type Point,
} from '../lib/astar.ts';
import { lunarAudio } from '../lib/audio.ts';
import {
  computeRoverPitchRollDeg,
  eastNorthToLatLon,
  isPointInSite5m,
  isPointUsingIllustrativeDetail,
  sampleMoonColorTint,
  sampleRealDemHeightMeters,
  sampleRealSlopeInfo,
  sampleVisualSurfaceHeightMeters,
  stepRover3DKinematics,
  type Rover3DPose,
  type SurfaceContext,
} from '../lib/lunarTerrain3d.ts';
import { createRegolithPbrMaps } from '../lib/regolithTextures.ts';
import {
  evaluateRockInteraction,
  queryRocksInRadius,
  type LunarRock,
} from '../lib/rockField.ts';
import {
  buildProceduralLunarRover,
  updateRoverSuspensionAndWheels,
} from '../lib/roverModel3d.ts';
import {
  computeReactiveAgentStep,
  computeRoverPerception,
  patchCellToWorldMeters,
  scanForwardSensor,
  SENSOR_HALF_FOV_RAD,
  SENSOR_RANGE_M,
  type ForwardSensorScan,
  type RoverPerception,
} from '../lib/roverSensing.ts';
import type { GraphicsQuality } from '../lib/settings.ts';
import { type SkyEphemeris } from '../lib/astronomySky.ts';
import {
  createSpaceSkyEnvironment,
  type SpaceSkyEnvironment,
} from '../lib/skyEnvironment3d.ts';
import {
  composeCaptionedMastPhoto,
  createOffscreenMastRenderRig,
  flipGlRgbaToCanvas,
  formatUtcTimestamp,
  getPhotoCaptureResolution,
  MAST_CAMERA_FOV_DEG,
} from '../lib/photoCapture.ts';
import type { TerrainData } from '../lib/terrain.ts';
import type {
  MissionWaypoint,
  PhotoScheduleRule,
  PhotoTriggerKind,
  PlannedMissionLeg,
  RunEventKind,
  StoredMissionPhoto,
  TrackSampleRow,
} from '../types/mission.ts';
import type { SkySettingsState } from '../types/sky.ts';
import { SkyAnnotationsLayer, type SkyOverlayPoolHandle } from './SkyControlPanel.tsx';
import type { JoystickAxis } from './TouchJoystick.tsx';

export type CameraMode = 'chase' | 'mast' | 'cockpit' | 'overhead';

export interface LiveTelemetry3D {
  eastM: number;
  northM: number;
  latDeg: number;
  lonDeg: number;
  elevationMeters: number;
  slopeDeg: number;
  pitchDeg: number;
  rollDeg: number;
  speedMps: number;
  yawRad: number;
  distanceKm: number;
  illustrativeDetail: boolean;
  inSite5m: boolean;
  isBlocked: boolean;
}

export interface AgentProgressReport {
  active: boolean;
  completed: boolean;
  progressPct: number;
  legProgressPct?: number;
  legActualDistanceKm?: number;
  legMaxSlopeDeg?: number;
  legCollisions?: number;
  legReplans?: number;
  globalDistanceKm: number;
  actualDistanceKm: number;
  localDetours: number;
  localDetourMeters: number;
  replans: number;
  rocksAvoided: number;
  craterRimsAvoided: number;
  collisions: number;
  detourActive: boolean;
}

interface MissionDrive3DViewProps {
  surfaceContext: SurfaceContext;
  patchGrid: TerrainData;
  activeMissionId: string;
  siteLabel: string;
  inSouthPole80m?: boolean;
  goalCell: Point | null;
  agentPath: ReadonlyArray<Point>;
  waypoints?: ReadonlyArray<MissionWaypoint>;
  plannedLegs?: ReadonlyArray<PlannedMissionLeg>;
  activeLegIndex?: number;
  missionSessionNonce?: number;
  pauseExecution?: boolean;
  cameraMode: CameraMode;
  pipEnabled: boolean;
  onTogglePip?: () => void;
  captureRequest?: { id: number; trigger: PhotoTriggerKind; label: string } | null;
  photoSchedule?: ReadonlyArray<PhotoScheduleRule>;
  showSlopeOverlay: boolean;
  illustrativeDetailEnabled: boolean;
  rockAbundance: number;
  avoidCraters?: boolean;
  rockMarginM?: number;
  planningMode?: PlanningMode;
  autoAgentActive: boolean;
  cautionDeg: number;
  forbiddenDeg: number;
  sunAngleDeg: number;
  earthshineEnabled: boolean;
  skySettings: SkySettingsState;
  ephemeris: SkyEphemeris;
  quality: GraphicsQuality;
  sensitivity: number;
  paused: boolean;
  recoverSignal: number;
  restartSignal: number;
  collisionFlashAt: number;
  touchJoystickRef: { current: JoystickAxis };
  onStarmapError?: (msg: string) => void;
  onTelemetry: (t: LiveTelemetry3D) => void;
  onSensorUpdate: (scan: ForwardSensorScan) => void;
  onPerceptionUpdate?: (perception: RoverPerception) => void;
  onPickGoalCell?: (pt: Point) => void;
  onPhotoCaptured?: (photo: StoredMissionPhoto) => void;
  onPhotoError?: (msg: string) => void;
  onTrackSample?: (sample: TrackSampleRow) => void;
  onAgentReplanned?: (
    newPath: Point[],
    replanCount: number,
    reason: string
  ) => void;
  onAgentEvent?: (kind: RunEventKind, messageKa: string) => void;
  onAgentSafetyStop?: (reason: string) => void;
  onAgentStateChange: (report: AgentProgressReport) => void;
  onCollision: (
    slopeDeg: number,
    reason?: 'slope' | 'rock',
    rockHeightM?: number
  ) => void;
  onTrailSample: (
    eastM: number,
    northM: number,
    slopeDeg: number,
    elevMeters: number
  ) => void;
  onGoalReached: () => void;
}

const CHUNK_SIZE_M = 480;
const CHUNK_SEGMENTS = 46;
const OUTER_SKIRT_SIZE_M = 3400;
const OUTER_SKIRT_SEGMENTS = 60;
const DUST_COUNT = 160;
const MAX_NEAR_ROCKS = 260;
const MAX_FAR_ROCKS = 420;
const MAX_TRACK_MARKS = 1200;
const MAX_SENSOR_PINS = 18;

const _planeX = new THREE.Vector3();
const _planeY = new THREE.Vector3();
const _planeZ = new THREE.Vector3();
const _rotMat = new THREE.Matrix4();
const _camGoal = new THREE.Vector3();
const _lookGoal = new THREE.Vector3();
const _cockpitWorldPos = new THREE.Vector3();
const _cockpitLookWorld = new THREE.Vector3();
const _fwdLocal = new THREE.Vector3(0, 0, -1);
const _trackDummy = new THREE.Object3D();
const _rockDummy = new THREE.Object3D();
const _rockColor = new THREE.Color();
const _pinDummy = new THREE.Object3D();
const _pinColor = new THREE.Color();
const _normalTexScale = new THREE.Vector2(1.15, 1.15);
const _zeroNormalScale = new THREE.Vector2(0, 0);

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createSensorConeGeometry(rangeM: number, halfFovRad: number): THREE.BufferGeometry {
  const segs = 24;
  const positions: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a0 = -halfFovRad + (i / segs) * (halfFovRad * 2);
    const a1 = -halfFovRad + ((i + 1) / segs) * (halfFovRad * 2);
    // Rover forward is -Z, right is +X, left is -X
    positions.push(0, 0, 0);
    positions.push(-Math.sin(a0) * rangeM, 0, -Math.cos(a0) * rangeM);
    positions.push(-Math.sin(a1) * rangeM, 0, -Math.cos(a1) * rangeM);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildBoulderGeometry(detail: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.92, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const facet =
      0.78 +
      0.22 * Math.sin(vx * 4.7 + vy * 3.1) * Math.cos(vz * 4.3 - vx * 2.3) +
      0.14 * Math.abs(Math.cos(vy * 5.9 + vz * 2.7));
    // Anchor bottom slightly flattened so rocks sit naturally in lunar regolith
    const yStretch = vy < 0 ? vy * 0.65 : vy * 0.95;
    pos.setXYZ(i, vx * facet, yStretch * facet, vz * facet);
  }
  geo.computeVertexNormals();
  return geo;
}

function computePathDistanceKm(
  patchGrid: TerrainData,
  path: ReadonlyArray<Point>
): number {
  if (path.length < 2) return 0;
  let totalM = 0;
  for (let i = 1; i < path.length; i++) {
    const a = patchCellToWorldMeters(patchGrid, path[i - 1]);
    const b = patchCellToWorldMeters(patchGrid, path[i]);
    totalM += Math.hypot(b.eastM - a.eastM, b.northM - a.northM);
  }
  return totalM / 1000;
}

export function MissionDrive3DView({
  surfaceContext,
  patchGrid,
  activeMissionId,
  siteLabel,
  inSouthPole80m = false,
  goalCell,
  agentPath,
  waypoints = [],
  plannedLegs = [],
  activeLegIndex = 0,
  missionSessionNonce,
  pauseExecution = false,
  cameraMode,
  pipEnabled,
  onTogglePip,
  captureRequest = null,
  photoSchedule = [],
  showSlopeOverlay,
  illustrativeDetailEnabled,
  rockAbundance,
  avoidCraters = true,
  rockMarginM = 1.5,
  planningMode = 'balanced',
  autoAgentActive,
  cautionDeg,
  forbiddenDeg,
  sunAngleDeg,
  earthshineEnabled,
  skySettings,
  ephemeris,
  quality,
  sensitivity,
  paused,
  recoverSignal,
  restartSignal,
  collisionFlashAt,
  touchJoystickRef,
  onStarmapError,
  onTelemetry,
  onSensorUpdate,
  onPerceptionUpdate,
  onPickGoalCell,
  onPhotoCaptured,
  onPhotoError,
  onTrackSample,
  onAgentReplanned,
  onAgentEvent,
  onAgentSafetyStop,
  onAgentStateChange,
  onCollision,
  onTrailSample,
  onGoalReached,
}: MissionDrive3DViewProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const skyOverlayPoolRef = useRef<SkyOverlayPoolHandle | null>(null);

  const propsRef = useRef({
    surfaceContext,
    patchGrid,
    activeMissionId,
    siteLabel,
    inSouthPole80m,
    goalCell,
    agentPath,
    waypoints,
    plannedLegs,
    activeLegIndex,
    missionSessionNonce,
    pauseExecution,
    cameraMode,
    pipEnabled,
    photoSchedule,
    showSlopeOverlay,
    illustrativeDetailEnabled,
    rockAbundance,
    avoidCraters,
    rockMarginM,
    planningMode,
    autoAgentActive,
    cautionDeg,
    forbiddenDeg,
    sunAngleDeg,
    earthshineEnabled,
    skySettings,
    ephemeris,
    quality,
    sensitivity,
    paused,
  });
  propsRef.current = {
    surfaceContext,
    patchGrid,
    activeMissionId,
    siteLabel,
    inSouthPole80m,
    goalCell,
    agentPath,
    waypoints,
    plannedLegs,
    activeLegIndex,
    missionSessionNonce,
    pauseExecution,
    cameraMode,
    pipEnabled,
    photoSchedule,
    showSlopeOverlay,
    illustrativeDetailEnabled,
    rockAbundance,
    avoidCraters,
    rockMarginM,
    planningMode,
    autoAgentActive,
    cautionDeg,
    forbiddenDeg,
    sunAngleDeg,
    earthshineEnabled,
    skySettings,
    ephemeris,
    quality,
    sensitivity,
    paused,
  };

  const callbacksRef = useRef({
    onStarmapError,
    onTelemetry,
    onSensorUpdate,
    onPerceptionUpdate,
    onPickGoalCell,
    onPhotoCaptured,
    onPhotoError,
    onTrackSample,
    onAgentReplanned,
    onAgentEvent,
    onAgentSafetyStop,
    onAgentStateChange,
    onCollision,
    onTrailSample,
    onGoalReached,
  });
  callbacksRef.current = {
    onStarmapError,
    onTelemetry,
    onSensorUpdate,
    onPerceptionUpdate,
    onPickGoalCell,
    onPhotoCaptured,
    onPhotoError,
    onTrackSample,
    onAgentReplanned,
    onAgentEvent,
    onAgentSafetyStop,
    onAgentStateChange,
    onCollision,
    onTrailSample,
    onGoalReached,
  };

  const recoverFnRef = useRef<(() => void) | null>(null);
  const restartFnRef = useRef<(() => void) | null>(null);
  const rebuildRouteFnRef = useRef<(() => void) | null>(null);
  const refreshSurfaceFnRef = useRef<(() => void) | null>(null);
  const startAgentFnRef = useRef<(() => void) | null>(null);
  const advanceLegFnRef = useRef<(() => void) | null>(null);
  const captureFnRef = useRef<((trigger: PhotoTriggerKind, label: string) => void) | null>(null);
  const handledCaptureIdRef = useRef<number>(0);
  const prevSessionNonceRef = useRef<number | undefined>(missionSessionNonce);
  const prevAutoActiveRef = useRef<boolean>(autoAgentActive);

  useEffect(() => {
    if (recoverSignal > 0) recoverFnRef.current?.();
  }, [recoverSignal]);

  useEffect(() => {
    if (restartSignal > 0) restartFnRef.current?.();
  }, [restartSignal]);

  const [showRedFlash, setShowRedFlash] = useState(false);
  const [showShutterFlash, setShowShutterFlash] = useState(false);

  useEffect(() => {
    if (collisionFlashAt <= 0) {
      setShowRedFlash(false);
      return;
    }
    setShowRedFlash(true);
    const timer = window.setTimeout(() => setShowRedFlash(false), 900);
    return () => window.clearTimeout(timer);
  }, [collisionFlashAt]);

  useEffect(() => {
    rebuildRouteFnRef.current?.();
  }, [goalCell, agentPath, patchGrid, waypoints, plannedLegs, activeLegIndex]);

  useEffect(() => {
    refreshSurfaceFnRef.current?.();
  }, [illustrativeDetailEnabled, rockAbundance]);

  useEffect(() => {
    if (missionSessionNonce !== undefined) {
      if (missionSessionNonce > 0 && missionSessionNonce !== prevSessionNonceRef.current) {
        prevSessionNonceRef.current = missionSessionNonce;
        startAgentFnRef.current?.();
      }
    } else if (autoAgentActive && !prevAutoActiveRef.current) {
      startAgentFnRef.current?.();
    }
    prevAutoActiveRef.current = autoAgentActive;
  }, [autoAgentActive, missionSessionNonce]);

  useEffect(() => {
    if (autoAgentActive) {
      advanceLegFnRef.current?.();
    }
  }, [activeLegIndex, goalCell, autoAgentActive]);

  useEffect(() => {
    if (captureRequest && captureRequest.id > 0 && captureRequest.id !== handledCaptureIdRef.current) {
      handledCaptureIdRef.current = captureRequest.id;
      captureFnRef.current?.(captureRequest.trigger, captureRequest.label);
    }
  }, [captureRequest]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let disposed = false;
    let frameId = 0;
    let timeoutId = 0;
    const isSoftwareGl = detectSoftwareWebGL();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    const qInit = propsRef.current.quality;
    const initDpr =
      isSoftwareGl || qInit === 'low'
        ? 1
        : qInit === 'medium'
          ? Math.min(window.devicePixelRatio || 1, 1.35)
          : Math.min(window.devicePixelRatio || 1, 2);

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = qInit !== 'low';
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setPixelRatio(initDpr);
    renderer.setSize(
      mount.clientWidth || window.innerWidth,
      mount.clientHeight || window.innerHeight
    );
    renderer.setClearColor(0x020308, 1);

    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x020308);
    scene.fog = new THREE.FogExp2(0x020308, 0.00042);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.24;
    roomEnv.dispose();
    pmrem.dispose();

    const w = mount.clientWidth || window.innerWidth;
    const h = mount.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(54, w / h, 0.15, 7000);
    const mastCamera = new THREE.PerspectiveCamera(MAST_CAMERA_FOV_DEG, 16 / 9, 0.12, 7000);
    const mastRenderRig = createOffscreenMastRenderRig(renderer);
    const _mastWorldPos = new THREE.Vector3();
    const _mastWorldQuat = new THREE.Quaternion();

    // Single strong directional sun (long hard shadows at low angle) + Earthshine
    const sunLight = new THREE.DirectionalLight(0xfff6e8, 3.7);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(isSoftwareGl ? 1024 : 2048, isSoftwareGl ? 1024 : 2048);
    sunLight.shadow.camera.near = 20;
    sunLight.shadow.camera.far = 420;
    const shadowHalf = 65;
    sunLight.shadow.camera.left = -shadowHalf;
    sunLight.shadow.camera.right = shadowHalf;
    sunLight.shadow.camera.top = shadowHalf;
    sunLight.shadow.camera.bottom = -shadowHalf;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.08;
    scene.add(sunLight);
    scene.add(sunLight.target);

    const ambientLight = new THREE.AmbientLight(0xb8c8de, 0.045);
    scene.add(ambientLight);

    const earthshineLight = new THREE.DirectionalLight(0x6494e6, 0.38);
    earthshineLight.position.set(-140, 220, -180);
    earthshineLight.visible = propsRef.current.earthshineEnabled;
    scene.add(earthshineLight);
    scene.add(earthshineLight.target);

    // Physically-based NASA SVS 2020 Starmap + Sun Disc + Phased Earth + Planets
    const skyEnv: SpaceSkyEnvironment = createSpaceSkyEnvironment(scene, renderer, {
      mode: 'local',
      skyDistance: 2800,
      onStarmapError: (msg) => callbacksRef.current.onStarmapError?.(msg),
    });
    const _sunDirLocal = new THREE.Vector3();

    // Multi-scale PBR regolith textures + tire tread map
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const regolithPbr = createRegolithPbrMaps(maxAniso);

    const shaderUniforms = {
      uSlopeOverlay: { value: propsRef.current.showSlopeOverlay ? 1.0 : 0.0 },
      uCautionDeg: { value: propsRef.current.cautionDeg },
      uForbiddenDeg: { value: propsRef.current.forbiddenDeg },
      uIllustrativeDetail: {
        value: propsRef.current.illustrativeDetailEnabled ? 1.0 : 0.0,
      },
      uDetailTex: { value: regolithPbr.albedoMap },
    };

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: regolithPbr.albedoMap,
      normalMap: regolithPbr.normalMap,
      normalScale: propsRef.current.illustrativeDetailEnabled
        ? _normalTexScale
        : _zeroNormalScale,
      roughnessMap: regolithPbr.roughnessMap,
      roughness: 0.95,
      metalness: 0.0,
    });

    terrainMat.onBeforeCompile = (shader) => {
      shader.uniforms.uSlopeOverlay = shaderUniforms.uSlopeOverlay;
      shader.uniforms.uCautionDeg = shaderUniforms.uCautionDeg;
      shader.uniforms.uForbiddenDeg = shaderUniforms.uForbiddenDeg;
      shader.uniforms.uIllustrativeDetail = shaderUniforms.uIllustrativeDetail;
      shader.uniforms.uDetailTex = shaderUniforms.uDetailTex;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aRealSlope;
           varying float vRealSlope;
           varying vec2 vWorldXZ;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vRealSlope = aRealSlope;
           vec4 lunarWp = modelMatrix * vec4(transformed, 1.0);
           vWorldXZ = lunarWp.xz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uSlopeOverlay;
           uniform float uCautionDeg;
           uniform float uForbiddenDeg;
           uniform float uIllustrativeDetail;
           uniform sampler2D uDetailTex;
           varying float vRealSlope;
           varying vec2 vWorldXZ;`
        )
        .replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
             if (uIllustrativeDetail > 0.5) {
               vec3 regCoarse = texture2D(map, vWorldXZ * 0.055).rgb;
               vec3 regFine = texture2D(uDetailTex, vWorldXZ * 0.34).rgb;
               diffuseColor.rgb *= mix(regCoarse, regFine, 0.42);
             }
           #endif`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           if (uSlopeOverlay > 0.5) {
             vec3 slopeTint = vec3(0.22, 0.74, 0.56);
             float mixRatio = 0.22;
             if (vRealSlope >= uForbiddenDeg) {
               float stripe = step(0.52, fract((vWorldXZ.x + vWorldXZ.y) * 0.22));
               slopeTint = mix(vec3(0.90, 0.23, 0.16), vec3(0.42, 0.07, 0.05), stripe * 0.62);
               mixRatio = 0.64;
             } else if (vRealSlope >= uCautionDeg) {
               slopeTint = vec3(0.95, 0.65, 0.25);
               mixRatio = 0.44;
             }
             diffuseColor.rgb = mix(diffuseColor.rgb, slopeTint, mixRatio);
           }`
        );
    };

    // Build sliding 3x3 high-res terrain chunks around rover + outer horizon skirt
    interface TerrainChunk {
      key: string;
      cx: number;
      cz: number;
      mesh: THREE.Mesh;
      geo: THREE.PlaneGeometry;
    }

    const buildGridGeometry = (
      sizeMeters: number,
      segments: number
    ): THREE.PlaneGeometry => {
      const geo = new THREE.PlaneGeometry(sizeMeters, sizeMeters, segments, segments);
      geo.rotateX(-Math.PI / 2);
      const vCount = geo.attributes.position.count;
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(vCount * 3), 3));
      geo.setAttribute('aRealSlope', new THREE.BufferAttribute(new Float32Array(vCount), 1));
      return geo;
    };

    const getEffectiveSurfaceCtx = (): SurfaceContext => ({
      ...propsRef.current.surfaceContext,
      illustrativeDetailEnabled: propsRef.current.illustrativeDetailEnabled,
    });

    const populateChunkGeometry = (
      geo: THREE.PlaneGeometry,
      originEastM: number,
      originNorthM: number
    ) => {
      const ctx = getEffectiveSurfaceCtx();
      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      const normAttr = geo.attributes.normal as THREE.BufferAttribute;
      const colAttr = geo.attributes.color as THREE.BufferAttribute;
      const slopeAttr = geo.attributes.aRealSlope as THREE.BufferAttribute;
      const uvAttr = geo.attributes.uv as THREE.BufferAttribute;
      const eps = 2.0;

      for (let i = 0; i < posAttr.count; i++) {
        const lx = posAttr.getX(i);
        const lz = posAttr.getZ(i);
        const eastM = originEastM + lx;
        const northM = originNorthM - lz;

        const hCenter = sampleVisualSurfaceHeightMeters(ctx, eastM, northM);
        const hE = sampleVisualSurfaceHeightMeters(ctx, eastM + eps, northM);
        const hW = sampleVisualSurfaceHeightMeters(ctx, eastM - eps, northM);
        const hN = sampleVisualSurfaceHeightMeters(ctx, eastM, northM + eps);
        const hS = sampleVisualSurfaceHeightMeters(ctx, eastM, northM - eps);

        posAttr.setY(i, hCenter);

        const dhDx = (hE - hW) / (2 * eps);
        const dhDz = (hS - hN) / (2 * eps);
        const nx = -dhDx;
        const ny = 1.0;
        const nz = -dhDz;
        const inv = 1 / Math.hypot(nx, ny, nz);
        normAttr.setXYZ(i, nx * inv, ny * inv, nz * inv);

        uvAttr.setXY(i, eastM * 0.055, northM * 0.055);

        const tint = sampleMoonColorTint(ctx, eastM, northM);
        colAttr.setXYZ(i, tint[0], tint[1], tint[2]);

        const realSlope = sampleRealSlopeInfo(ctx, eastM, northM);
        slopeAttr.setX(i, realSlope.slopeDeg);
      }

      posAttr.needsUpdate = true;
      normAttr.needsUpdate = true;
      uvAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      slopeAttr.needsUpdate = true;
      geo.computeBoundingSphere();
    };

    const skirtGeo = buildGridGeometry(OUTER_SKIRT_SIZE_M, OUTER_SKIRT_SEGMENTS);
    const skirtMesh = new THREE.Mesh(skirtGeo, terrainMat);
    skirtMesh.receiveShadow = true;
    scene.add(skirtMesh);

    const chunks: TerrainChunk[] = [];
    for (let i = 0; i < 9; i++) {
      const geo = buildGridGeometry(CHUNK_SIZE_M, CHUNK_SEGMENTS);
      const mesh = new THREE.Mesh(geo, terrainMat);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      scene.add(mesh);
      chunks.push({ key: '', cx: 999999, cz: 999999, mesh, geo });
    }

    // Statistical Rock Field: Dual-LOD InstancedMeshes (Near detailed boulders <= 55m, Far low-poly 55..175m)
    const rockNearGeo = buildBoulderGeometry(2);
    const rockFarGeo = buildBoulderGeometry(0);
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x86888d,
      roughnessMap: regolithPbr.roughnessMap,
      roughness: 0.93,
      metalness: 0.03,
    });
    const rockNearInstances = new THREE.InstancedMesh(rockNearGeo, rockMat, MAX_NEAR_ROCKS);
    rockNearInstances.castShadow = true;
    rockNearInstances.receiveShadow = true;
    rockNearInstances.frustumCulled = false;
    rockNearInstances.setColorAt(0, _rockColor.setRGB(0.85, 0.85, 0.86));
    scene.add(rockNearInstances);

    const rockFarInstances = new THREE.InstancedMesh(rockFarGeo, rockMat, MAX_FAR_ROCKS);
    rockFarInstances.castShadow = false;
    rockFarInstances.receiveShadow = true;
    rockFarInstances.frustumCulled = false;
    rockFarInstances.setColorAt(0, _rockColor.setRGB(0.85, 0.85, 0.86));
    scene.add(rockFarInstances);

    let activeRocks: LunarRock[] = [];
    const updateStatisticalRocks = (centerEastM: number, centerNorthM: number) => {
      const p = propsRef.current;
      if (!p.illustrativeDetailEnabled || p.rockAbundance <= 0.01) {
        activeRocks = [];
        rockNearInstances.count = 0;
        rockFarInstances.count = 0;
        rockNearInstances.visible = false;
        rockFarInstances.visible = false;
        return;
      }

      const ctx = getEffectiveSurfaceCtx();
      activeRocks = queryRocksInRadius(
        ctx,
        centerEastM,
        centerNorthM,
        175,
        p.rockAbundance
      );

      let nearIdx = 0;
      let farIdx = 0;
      for (let i = 0; i < activeRocks.length; i++) {
        const rock = activeRocks[i];
        const dist = Math.hypot(rock.eastM - centerEastM, rock.northM - centerNorthM);

        _rockDummy.position.set(
          rock.eastM,
          rock.groundY + rock.heightM * 0.24,
          -rock.northM
        );
        _rockDummy.rotation.set(rock.tiltX, rock.rotY, rock.tiltZ);
        _rockDummy.scale.set(rock.radiusXZ, rock.heightM * 0.62, rock.radiusXZ * 0.94);
        _rockDummy.updateMatrix();
        _rockColor.setRGB(rock.shade, rock.shade, rock.shade * 1.02);

        if (dist <= 55 && nearIdx < MAX_NEAR_ROCKS) {
          rockNearInstances.setMatrixAt(nearIdx, _rockDummy.matrix);
          rockNearInstances.setColorAt(nearIdx, _rockColor);
          nearIdx++;
        } else if (farIdx < MAX_FAR_ROCKS) {
          rockFarInstances.setMatrixAt(farIdx, _rockDummy.matrix);
          rockFarInstances.setColorAt(farIdx, _rockColor);
          farIdx++;
        }
      }

      rockNearInstances.count = nearIdx;
      rockFarInstances.count = farIdx;
      rockNearInstances.visible = nearIdx > 0;
      rockFarInstances.visible = farIdx > 0;
      rockNearInstances.instanceMatrix.needsUpdate = true;
      rockFarInstances.instanceMatrix.needsUpdate = true;
      if (rockNearInstances.instanceColor) rockNearInstances.instanceColor.needsUpdate = true;
      if (rockFarInstances.instanceColor) rockFarInstances.instanceColor.needsUpdate = true;
    };

    // Persistent Wheel Tracks (InstancedMesh behind rear wheels)
    const trackGeo = new THREE.PlaneGeometry(0.42, 0.96);
    trackGeo.rotateX(-Math.PI / 2);
    const trackMat = new THREE.MeshBasicMaterial({
      map: regolithPbr.trackMarkMap,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const tracksMesh = new THREE.InstancedMesh(trackGeo, trackMat, MAX_TRACK_MARKS);
    tracksMesh.frustumCulled = false;
    tracksMesh.count = 0;
    scene.add(tracksMesh);
    let trackCount = 0;
    let trackCursor = 0;
    let lastTrackEast = 0;
    let lastTrackNorth = 0;

    const stampWheelTrackPair = (
      ctx: SurfaceContext,
      poseNow: Rover3DPose,
      roverQuat: THREE.Quaternion,
      rightE: number,
      rightN: number
    ) => {
      for (const sideX of [-1.02, 1.02]) {
        const wE = poseNow.eastM + rightE * sideX;
        const wN = poseNow.northM + rightN * sideX;
        const wY = sampleVisualSurfaceHeightMeters(ctx, wE, wN) + 0.04;
        _trackDummy.position.set(wE, wY, -wN);
        _trackDummy.quaternion.copy(roverQuat);
        _trackDummy.scale.set(1, 1, 1);
        _trackDummy.updateMatrix();
        tracksMesh.setMatrixAt(trackCursor, _trackDummy.matrix);
        trackCursor = (trackCursor + 1) % MAX_TRACK_MARKS;
        if (trackCount < MAX_TRACK_MARKS) trackCount++;
      }
      tracksMesh.count = trackCount;
      tracksMesh.instanceMatrix.needsUpdate = true;
    };

    // Procedural 3D Rover
    const roverRig = buildProceduralLunarRover();
    scene.add(roverRig.root);

    // 15 m Forward Hazard Sensor Cone attached to Rover + Hazard Pin Markers
    const sensorConeGeo = createSensorConeGeometry(SENSOR_RANGE_M, SENSOR_HALF_FOV_RAD);
    const sensorConeMat = new THREE.MeshBasicMaterial({
      color: 0x5fd0c5,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sensorConeMesh = new THREE.Mesh(sensorConeGeo, sensorConeMat);
    sensorConeMesh.position.set(0, 0.34, -0.8);
    roverRig.root.add(sensorConeMesh);

    const sensorPinGeo = new THREE.RingGeometry(0.42, 0.62, 16);
    sensorPinGeo.rotateX(-Math.PI / 2);
    const sensorPinMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const sensorPinInstances = new THREE.InstancedMesh(
      sensorPinGeo,
      sensorPinMat,
      MAX_SENSOR_PINS
    );
    sensorPinInstances.frustumCulled = false;
    sensorPinInstances.count = 0;
    sensorPinInstances.setColorAt(0, _pinColor.setHex(0xf2a541));
    scene.add(sensorPinInstances);

    // Dust particle system trailing rear wheels
    const dustPositions = new Float32Array(DUST_COUNT * 3);
    const dustVel = new Float32Array(DUST_COUNT * 3);
    const dustLife = new Float32Array(DUST_COUNT);
    for (let i = 0; i < DUST_COUNT; i++) {
      dustLife[i] = 0;
      dustPositions[i * 3 + 1] = -99999;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
    const dustMat = new THREE.PointsMaterial({
      color: 0xbcbab4,
      size: 0.44,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    dustPoints.frustumCulled = false;
    scene.add(dustPoints);
    let dustCursor = 0;

    // A* ground ribbons (single route + multi-leg colored routes) & lettered 3D waypoint markers
    const routeMat = new THREE.MeshBasicMaterial({
      color: 0x5fd0c5,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
    });
    let routeGeo: THREE.BufferGeometry | null = null;
    const routeMesh = new THREE.Mesh(new THREE.BufferGeometry(), routeMat);
    routeMesh.visible = false;
    scene.add(routeMesh);

    const legsGroup = new THREE.Group();
    scene.add(legsGroup);
    const waypointMarkersGroup = new THREE.Group();
    scene.add(waypointMarkersGroup);

    const disposableRouteGeos: THREE.BufferGeometry[] = [];
    const disposableRouteMats: THREE.Material[] = [];
    const disposableRouteTexs: THREE.Texture[] = [];

    const disposeMultiWaypointMeshes = () => {
      while (legsGroup.children.length > 0) {
        legsGroup.remove(legsGroup.children[0]);
      }
      while (waypointMarkersGroup.children.length > 0) {
        waypointMarkersGroup.remove(waypointMarkersGroup.children[0]);
      }
      while (disposableRouteGeos.length > 0) {
        disposableRouteGeos.pop()?.dispose();
      }
      while (disposableRouteMats.length > 0) {
        disposableRouteMats.pop()?.dispose();
      }
      while (disposableRouteTexs.length > 0) {
        disposableRouteTexs.pop()?.dispose();
      }
    };

    const createWaypointSpriteBadge = (
      letter: string,
      colorHex: string,
      actionTag: string
    ): { sprite: THREE.Sprite; tex: THREE.CanvasTexture; mat: THREE.SpriteMaterial } => {
      const cv = document.createElement('canvas');
      cv.width = 128;
      cv.height = 128;
      const c2 = cv.getContext('2d');
      if (c2) {
        c2.clearRect(0, 0, 128, 128);
        c2.fillStyle = 'rgba(5, 7, 13, 0.92)';
        c2.strokeStyle = colorHex;
        c2.lineWidth = 8;
        c2.beginPath();
        c2.arc(64, 58, 44, 0, Math.PI * 2);
        c2.fill();
        c2.stroke();

        c2.fillStyle = '#E8EEF5';
        c2.font = 'bold 48px monospace';
        c2.textAlign = 'center';
        c2.textBaseline = 'middle';
        c2.fillText(letter, 64, 58);

        if (actionTag) {
          c2.fillStyle = colorHex;
          c2.fillRect(26, 98, 76, 24);
          c2.fillStyle = '#05070D';
          c2.font = 'bold 16px monospace';
          c2.fillText(actionTag, 64, 111);
        }
      }
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(5.4, 5.4, 1);
      sprite.renderOrder = 20;
      return { sprite, tex, mat };
    };

    const beaconGroup = new THREE.Group();
    beaconGroup.visible = false;
    const beaconRingGeo = new THREE.RingGeometry(2.6, 3.4, 32);
    beaconRingGeo.rotateX(-Math.PI / 2);
    const beaconRingMat = new THREE.MeshBasicMaterial({
      color: 0x5fd0c5,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    beaconGroup.add(new THREE.Mesh(beaconRingGeo, beaconRingMat));

    const beaconBeamGeo = new THREE.CylinderGeometry(0.45, 0.9, 60, 16, 1, true);
    const beaconBeamMat = new THREE.MeshBasicMaterial({
      color: 0x5fd0c5,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beaconBeam = new THREE.Mesh(beaconBeamGeo, beaconBeamMat);
    beaconBeam.position.y = 30;
    beaconGroup.add(beaconBeam);
    scene.add(beaconGroup);

    let goalNotified = false;
    let prevGoalKey = '';

    const rebuildRouteAndGoal = () => {
      const {
        patchGrid: pg,
        goalCell: gc,
        agentPath: ap,
        waypoints: wps,
        plannedLegs: legsList,
        activeLegIndex: curLegIdx,
      } = propsRef.current;
      const ctx = getEffectiveSurfaceCtx();

      const nextGoalKey = `${gc ? `${gc.x},${gc.y}` : ''}|${curLegIdx}`;
      if (nextGoalKey !== prevGoalKey) {
        prevGoalKey = nextGoalKey;
        goalNotified = false;
      }

      if (gc) {
        const m = patchCellToWorldMeters(pg, gc);
        const gy = sampleVisualSurfaceHeightMeters(ctx, m.eastM, m.northM);
        beaconGroup.position.set(m.eastM, gy + 0.15, -m.northM);
        beaconGroup.visible = true;
      } else {
        beaconGroup.visible = false;
      }

      disposeMultiWaypointMeshes();

      // Render multi-leg colored paths when plannedLegs exist
      if (legsList && legsList.length > 0) {
        routeMesh.visible = false;
        const wpMap = new Map((wps ?? []).map((w) => [w.id, w]));
        for (let li = 0; li < legsList.length; li++) {
          const leg = legsList[li];
          const isCur = li === curLegIdx;
          if (leg.found && leg.path.length >= 2) {
            const pts: THREE.Vector3[] = [];
            for (let i = 0; i < leg.path.length; i++) {
              const m = patchCellToWorldMeters(pg, leg.path[i]);
              const gy = sampleVisualSurfaceHeightMeters(ctx, m.eastM, m.northM);
              pts.push(new THREE.Vector3(m.eastM, gy + (isCur ? 0.5 : 0.36), -m.northM));
            }
            const curve = new THREE.CatmullRomCurve3(pts);
            const tGeo = new THREE.TubeGeometry(
              curve,
              Math.min(280, leg.path.length * 3),
              isCur ? 0.56 : 0.38,
              5,
              false
            );
            const tMat = new THREE.MeshBasicMaterial({
              color: new THREE.Color(leg.colorHex),
              transparent: true,
              opacity: isCur ? 0.94 : 0.58,
              side: THREE.DoubleSide,
            });
            legsGroup.add(new THREE.Mesh(tGeo, tMat));
            disposableRouteGeos.push(tGeo);
            disposableRouteMats.push(tMat);
          } else if (!leg.found) {
            const fWp = wpMap.get(leg.fromId);
            const tWp = wpMap.get(leg.toId);
            if (fWp && tWp) {
              const fm = patchCellToWorldMeters(pg, fWp.cell);
              const tm = patchCellToWorldMeters(pg, tWp.cell);
              const fy = sampleVisualSurfaceHeightMeters(ctx, fm.eastM, fm.northM) + 0.9;
              const ty = sampleVisualSurfaceHeightMeters(ctx, tm.eastM, tm.northM) + 0.9;
              const pts: THREE.Vector3[] = [];
              for (let s = 0; s <= 12; s++) {
                const t = s / 12;
                const e = fm.eastM + (tm.eastM - fm.eastM) * t;
                const n = fm.northM + (tm.northM - fm.northM) * t;
                const y = Math.max(
                  sampleVisualSurfaceHeightMeters(ctx, e, n) + 0.9,
                  fy + (ty - fy) * t
                );
                pts.push(new THREE.Vector3(e, y, -n));
              }
              const curve = new THREE.CatmullRomCurve3(pts);
              const errGeo = new THREE.TubeGeometry(curve, 36, 0.48, 5, false);
              const errMat = new THREE.MeshBasicMaterial({
                color: 0xe5533d,
                transparent: true,
                opacity: 0.88,
                side: THREE.DoubleSide,
              });
              legsGroup.add(new THREE.Mesh(errGeo, errMat));
              disposableRouteGeos.push(errGeo);
              disposableRouteMats.push(errMat);
            }
          }
        }
      } else {
        if (routeGeo) {
          routeGeo.dispose();
          routeGeo = null;
        }
        if (ap.length >= 2) {
          const pts: THREE.Vector3[] = [];
          for (let i = 0; i < ap.length; i++) {
            const m = patchCellToWorldMeters(pg, ap[i]);
            const gy = sampleVisualSurfaceHeightMeters(ctx, m.eastM, m.northM);
            pts.push(new THREE.Vector3(m.eastM, gy + 0.45, -m.northM));
          }
          const curve = new THREE.CatmullRomCurve3(pts);
          routeGeo = new THREE.TubeGeometry(
            curve,
            Math.min(320, ap.length * 4),
            0.52,
            5,
            false
          );
          routeMesh.geometry.dispose();
          routeMesh.geometry = routeGeo;
          routeMesh.visible = true;
        } else {
          routeMesh.visible = false;
        }
      }

      // Render 3D lettered waypoint pins (A, B, C...)
      if (wps && wps.length > 0) {
        for (let i = 0; i < wps.length; i++) {
          const wp = wps[i];
          const m = patchCellToWorldMeters(pg, wp.cell);
          const gy = sampleVisualSurfaceHeightMeters(ctx, m.eastM, m.northM);
          const inLeg = (legsList ?? []).find((l) => l.toId === wp.id && !l.isReturnLeg);
          const colorHex = wp.isStart
            ? '#F2A541'
            : inLeg && !inLeg.found
              ? '#E5533D'
              : inLeg?.colorHex ?? '#5FD0C5';

          const rGeo = new THREE.RingGeometry(1.7, 2.3, 24);
          rGeo.rotateX(-Math.PI / 2);
          const rMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(colorHex),
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.92,
          });
          const rMesh = new THREE.Mesh(rGeo, rMat);
          rMesh.position.set(m.eastM, gy + 0.14, -m.northM);
          waypointMarkersGroup.add(rMesh);

          const pGeo = new THREE.CylinderGeometry(0.14, 0.22, 6.2, 8);
          const pMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(colorHex),
            transparent: true,
            opacity: 0.72,
          });
          const pMesh = new THREE.Mesh(pGeo, pMat);
          pMesh.position.set(m.eastM, gy + 3.1, -m.northM);
          waypointMarkersGroup.add(pMesh);

          const actionTag =
            wp.action === 'photo'
              ? 'PHOTO'
              : wp.action === 'wait'
                ? `${wp.waitSec ?? 5}s`
                : '';
          const badge = createWaypointSpriteBadge(wp.letter, colorHex, actionTag);
          badge.sprite.position.set(m.eastM, gy + 7.6, -m.northM);
          waypointMarkersGroup.add(badge.sprite);

          disposableRouteGeos.push(rGeo, pGeo);
          disposableRouteMats.push(rMat, pMat, badge.mat);
          disposableRouteTexs.push(badge.tex);
        }
      }
    };
    rebuildRouteFnRef.current = rebuildRouteAndGoal;
    rebuildRouteAndGoal();

    // Driving, Rock Physics & Autonomous Agent State
    let pose: Rover3DPose = {
      eastM: 0,
      northM: 0,
      yawRad: 0,
      speedMps: 0,
      wheelSpinRad: 0,
    };
    let lastSafePose: Rover3DPose = { ...pose };
    let totalDistanceMeters = 0;
    let isSlopeBlocked = false;
    let isRockBlocked = false;
    let lastChunkCenterCx = 999999;
    let lastChunkCenterCz = 999999;
    let lastSkirtEast = 999999;
    let lastSkirtNorth = 999999;
    let lastRockEast = 999999;
    let lastRockNorth = 999999;
    let lastTrailEast = 0;
    let lastTrailNorth = 0;
    let lastTelemetryPushMs = 0;
    let lastSensorPushMs = 0;
    let bumpPitchRad = 0;
    let bumpRollRad = 0;

    // Autonomous agent runtime metrics (10 Hz sense-plan-act loop)
    let agentWaypointIdx = 0;
    let agentDetours = 0;
    let agentDetourMeters = 0;
    let agentActualMeters = 0;
    let legActualMeters = 0;
    let legMaxSlopeDeg = 0;
    let legCollisions = 0;
    let legReplans = 0;
    let agentCollisions = 0;
    let agentReplans = 0;
    let agentRocksAvoided = 0;
    let agentCraterRimsAvoided = 0;
    let agentDetourActive = false;
    let agentGlobalDistKm = 0;
    let lastAgentPushMs = 0;
    let controlAccumSec = 0.1; // run immediately on first tick
    let lastControlThrottle = 0;
    let lastControlSteer = 0;
    let stuckTimerSec = 0;
    let localBlockedCells: Point[] = [];
    let latestPerception: RoverPerception | null = null;
    let lastAnnouncementMs = 0;

    // Photo capture & autonomous photo stop state
    let photoSeqCounter = 0;
    let photoCaptureBusy = false;
    let pendingManualCapture: { trigger: PhotoTriggerKind; label: string } | null = null;
    let lastPipRenderMs = 0;
    let lastTrackSampleMs = 0;
    let missionElapsedRunSec = 0;
    let lastPhotoDistM = 0;
    let lastFeaturePhotoMs = 0;
    let lastFeaturePhotoEast = 0;
    let lastFeaturePhotoNorth = 0;
    const waypointPhotoBuckets = new Set<number>();
    let photoPauseRemainingSec = 0;
    let activeStopPhoto: { label: string; captured: boolean } | null = null;

    captureFnRef.current = (trigger, label) => {
      pendingManualCapture = { trigger, label };
    };

    const emitEvent = (kind: RunEventKind, msg: string, minGapMs = 1400) => {
      const now = performance.now();
      if (kind !== 'start' && kind !== 'done' && kind !== 'fail' && kind !== 'replan' && kind !== 'photo' && now - lastAnnouncementMs < minGapMs) {
        return;
      }
      lastAnnouncementMs = now;
      callbacksRef.current.onAgentEvent?.(kind, msg);
    };
    const computeProgressPct = (pathLen: number, wpIdx: number, completed: boolean) => {
      if (completed) return 100;
      if (pathLen <= 1) return 0;
      return Math.min(99, Math.max(0, Math.round((wpIdx / (pathLen - 1)) * 100)));
    };

    let dropElapsed = reducedMotion ? 1.4 : 0;
    const dropDuration = 1.4;
    let orbitYawOffset = 0;
    let orbitPitchOffset = 0.24;

    const refreshTerrainAroundRover = (force = false) => {
      const cx = Math.round(pose.eastM / CHUNK_SIZE_M);
      const cz = Math.round(-pose.northM / CHUNK_SIZE_M);
      if (force || cx !== lastChunkCenterCx || cz !== lastChunkCenterCz) {
        lastChunkCenterCx = cx;
        lastChunkCenterCz = cz;
        let idx = 0;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const c = chunks[idx++];
            const tcx = cx + dx;
            const tcz = cz + dz;
            const key = `${tcx},${tcz}`;
            if (force || c.key !== key) {
              c.key = key;
              c.cx = tcx;
              c.cz = tcz;
              const worldX = tcx * CHUNK_SIZE_M;
              const worldZ = tcz * CHUNK_SIZE_M;
              c.mesh.position.set(worldX, 0, worldZ);
              populateChunkGeometry(c.geo, worldX, -worldZ);
            }
          }
        }
      }

      if (
        force ||
        Math.hypot(pose.eastM - lastSkirtEast, pose.northM - lastSkirtNorth) > 260
      ) {
        lastSkirtEast = pose.eastM;
        lastSkirtNorth = pose.northM;
        skirtMesh.position.set(pose.eastM, -0.45, -pose.northM);
        populateChunkGeometry(skirtGeo, pose.eastM, pose.northM);
      }

      if (
        force ||
        Math.hypot(pose.eastM - lastRockEast, pose.northM - lastRockNorth) > 16
      ) {
        lastRockEast = pose.eastM;
        lastRockNorth = pose.northM;
        updateStatisticalRocks(pose.eastM, pose.northM);
      }
    };

    refreshSurfaceFnRef.current = () => {
      refreshTerrainAroundRover(true);
      rebuildRouteAndGoal();
    };

    startAgentFnRef.current = () => {
      agentWaypointIdx = 0;
      agentDetours = 0;
      agentDetourMeters = 0;
      agentActualMeters = 0;
      legActualMeters = 0;
      legMaxSlopeDeg = 0;
      legCollisions = 0;
      legReplans = 0;
      agentCollisions = 0;
      agentReplans = 0;
      agentRocksAvoided = 0;
      agentCraterRimsAvoided = 0;
      agentDetourActive = false;
      controlAccumSec = 0.1;
      lastControlThrottle = 0;
      lastControlSteer = 0;
      stuckTimerSec = 0;
      localBlockedCells = [];
      missionElapsedRunSec = 0;
      lastPhotoDistM = 0;
      lastFeaturePhotoMs = 0;
      lastFeaturePhotoEast = pose.eastM;
      lastFeaturePhotoNorth = pose.northM;
      waypointPhotoBuckets.clear();
      photoPauseRemainingSec = 0;
      activeStopPhoto = null;
      goalNotified = false;
      agentGlobalDistKm = computePathDistanceKm(
        propsRef.current.patchGrid,
        propsRef.current.agentPath
      );
      emitEvent('start', 'მარშრუტის შესრულება დაიწყო', 0);
    };

    advanceLegFnRef.current = () => {
      agentWaypointIdx = 0;
      legActualMeters = 0;
      legMaxSlopeDeg = 0;
      legCollisions = 0;
      legReplans = 0;
      localBlockedCells = [];
      stuckTimerSec = 0;
      agentDetourActive = false;
      controlAccumSec = 0.1;
      lastControlThrottle = 0;
      lastControlSteer = 0;
      goalNotified = false;
      agentGlobalDistKm = computePathDistanceKm(
        propsRef.current.patchGrid,
        propsRef.current.agentPath
      );
    };

    refreshTerrainAroundRover(true);

    const initY = sampleVisualSurfaceHeightMeters(getEffectiveSurfaceCtx(), 0, 0);
    camera.position.set(28, initY + 210, 85);
    camera.lookAt(0, initY, 0);

    // Input Handling
    const keys = {
      forward: false,
      backward: false,
      left: false,
      right: false,
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (propsRef.current.paused) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      let handled = true;
      switch (e.key) {
        case 'w':
        case 'W':
        case 'ArrowUp':
          keys.forward = true;
          break;
        case 's':
        case 'S':
        case 'ArrowDown':
          keys.backward = true;
          break;
        case 'a':
        case 'A':
        case 'ArrowLeft':
          keys.left = true;
          break;
        case 'd':
        case 'D':
        case 'ArrowRight':
          keys.right = true;
          break;
        default:
          handled = false;
      }
      if (handled) e.preventDefault();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      switch (e.key) {
        case 'w':
        case 'W':
        case 'ArrowUp':
          keys.forward = false;
          break;
        case 's':
        case 'S':
        case 'ArrowDown':
          keys.backward = false;
          break;
        case 'a':
        case 'A':
        case 'ArrowLeft':
          keys.left = false;
          break;
        case 'd':
        case 'D':
        case 'ArrowRight':
          keys.right = false;
          break;
      }
    };

    const onBlur = () => {
      keys.forward = false;
      keys.backward = false;
      keys.left = false;
      keys.right = false;
    };

    let dragPtr: {
      id: number;
      x: number;
      y: number;
      startX: number;
      startY: number;
      moved: number;
    } | null = null;
    const domEl = renderer.domElement;
    const raycaster = new THREE.Raycaster();
    const clickNdc = new THREE.Vector2();

    const onPtrDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      dragPtr = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        moved: 0,
      };
    };
    const onPtrMove = (e: PointerEvent) => {
      if (!dragPtr || dragPtr.id !== e.pointerId) return;
      const dx = e.clientX - dragPtr.x;
      const dy = e.clientY - dragPtr.y;
      dragPtr.moved += Math.hypot(dx, dy);
      dragPtr.x = e.clientX;
      dragPtr.y = e.clientY;
      orbitYawOffset -= dx * 0.0055 * propsRef.current.sensitivity;
      orbitPitchOffset = Math.max(
        0.08,
        Math.min(0.82, orbitPitchOffset + dy * 0.004 * propsRef.current.sensitivity)
      );
    };
    const onPtrUp = (e: PointerEvent) => {
      if (!dragPtr || dragPtr.id !== e.pointerId) return;
      const wasClick = dragPtr.moved <= 6;
      dragPtr = null;
      if (!wasClick || !callbacksRef.current.onPickGoalCell) return;

      const rect = domEl.getBoundingClientRect();
      clickNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      clickNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(clickNdc, camera);

      const terrainTargets: THREE.Object3D[] = [
        ...chunks.map((c) => c.mesh),
        skirtMesh,
      ];
      const hits = raycaster.intersectObjects(terrainTargets, false);
      if (hits.length > 0) {
        const pt = hits[0].point;
        const eastM = pt.x;
        const northM = -pt.z;
        const pg = propsRef.current.patchGrid;
        const half = (pg.size - 1) / 2;
        const gx = Math.max(
          0,
          Math.min(pg.size - 1, Math.round(half + eastM / pg.cellMeters))
        );
        const gy = Math.max(
          0,
          Math.min(pg.size - 1, Math.round(half - northM / pg.cellMeters))
        );
        callbacksRef.current.onPickGoalCell({ x: gx, y: gy });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    domEl.addEventListener('pointerdown', onPtrDown);
    domEl.addEventListener('pointermove', onPtrMove);
    domEl.addEventListener('pointerup', onPtrUp);
    domEl.addEventListener('pointercancel', onPtrUp);

    recoverFnRef.current = () => {
      pose = { ...lastSafePose, speedMps: 0 };
      isSlopeBlocked = false;
      isRockBlocked = false;
      lunarAudio.setEngineActivity(0);
      refreshTerrainAroundRover(true);
    };

    restartFnRef.current = () => {
      pose = {
        eastM: 0,
        northM: 0,
        yawRad: 0,
        speedMps: 0,
        wheelSpinRad: 0,
      };
      lastSafePose = { ...pose };
      totalDistanceMeters = 0;
      isSlopeBlocked = false;
      isRockBlocked = false;
      goalNotified = false;
      lastTrailEast = 0;
      lastTrailNorth = 0;
      trackCount = 0;
      trackCursor = 0;
      tracksMesh.count = 0;
      lastTrackEast = 0;
      lastTrackNorth = 0;
      agentWaypointIdx = 0;
      agentDetours = 0;
      agentDetourMeters = 0;
      agentActualMeters = 0;
      legActualMeters = 0;
      legMaxSlopeDeg = 0;
      legCollisions = 0;
      legReplans = 0;
      agentCollisions = 0;
      agentReplans = 0;
      agentRocksAvoided = 0;
      agentCraterRimsAvoided = 0;
      agentDetourActive = false;
      controlAccumSec = 0.1;
      lastControlThrottle = 0;
      lastControlSteer = 0;
      stuckTimerSec = 0;
      localBlockedCells = [];
      dropElapsed = reducedMotion ? 1.4 : 0;
      orbitYawOffset = 0;
      orbitPitchOffset = 0.24;
      refreshTerrainAroundRover(true);
    };

    const onResize = () => {
      if (!mount) return;
      const nw = mount.clientWidth || window.innerWidth;
      const nh = mount.clientHeight || window.innerHeight;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };
    window.addEventListener('resize', onResize);

    const clock = new THREE.Clock();
    let lastQuality = propsRef.current.quality;
    const wheelDeltas = [0, 0, 0, 0, 0, 0];

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        timeoutId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          timeoutId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          timeoutId = window.setTimeout(cb, 80);
        }
      };
      timeoutId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const rawDt = clock.getDelta();
      const p = propsRef.current;
      const dt = p.paused ? 0 : Math.min(0.05, rawDt);
      const effCtx = getEffectiveSurfaceCtx();

      if (p.quality !== lastQuality) {
        lastQuality = p.quality;
        renderer.shadowMap.enabled = lastQuality !== 'low';
        renderer.setPixelRatio(
          isSoftwareGl || lastQuality === 'low'
            ? 1
            : lastQuality === 'medium'
              ? Math.min(window.devicePixelRatio || 1, 1.35)
              : Math.min(window.devicePixelRatio || 1, 2)
        );
      }

      // Sync illustrative toggles cleanly (stars remain visible on surface by artistic exposure choice)
      const illu = p.illustrativeDetailEnabled;
      shaderUniforms.uSlopeOverlay.value = p.showSlopeOverlay ? 1.0 : 0.0;
      shaderUniforms.uCautionDeg.value = p.cautionDeg;
      shaderUniforms.uForbiddenDeg.value = p.forbiddenDeg;
      shaderUniforms.uIllustrativeDetail.value = illu ? 1.0 : 0.0;
      terrainMat.normalScale.copy(illu ? _normalTexScale : _zeroNormalScale);
      earthshineLight.visible = p.earthshineEnabled && p.skySettings.showEarth;
      dustPoints.visible = illu;
      tracksMesh.visible = illu;

      const sunDist = 220;
      let sx = 0;
      let sy = 0;
      let sz = 0;
      if (p.skySettings.autoSunFromTime) {
        const sLocal = p.ephemeris.sun.dirLocal;
        _sunDirLocal.set(sLocal.x, sLocal.y, sLocal.z).normalize();
        const altDeg = p.ephemeris.sun.altitudeDeg;
        const dayFactor = altDeg <= -1.2 ? 0.0 : altDeg >= 1.5 ? 1.0 : (altDeg + 1.2) / 2.7;
        sunLight.intensity = 3.7 * dayFactor;
        sunLight.castShadow = p.quality !== 'low' && altDeg > -0.8;
        ambientLight.intensity = altDeg < 0 ? 0.085 : 0.04;
        // Clamp light Y above ground when Sun is below horizon to avoid underside artifacts
        const clampedY = Math.max(0.06, _sunDirLocal.y);
        const horizLen = Math.hypot(_sunDirLocal.x, _sunDirLocal.z) || 1;
        const horizScale = Math.sqrt(Math.max(0, 1 - clampedY * clampedY)) / horizLen;
        sx = _sunDirLocal.x * horizScale * sunDist;
        sy = clampedY * sunDist;
        sz = _sunDirLocal.z * horizScale * sunDist;
      } else {
        const sunRad = (Math.max(2, Math.min(80, p.sunAngleDeg)) * Math.PI) / 180;
        const azRad = (p.ephemeris.sun.azimuthDeg * Math.PI) / 180;
        const dx = Math.cos(sunRad) * Math.sin(azRad);
        const dy = Math.sin(sunRad);
        const dz = -Math.cos(sunRad) * Math.cos(azRad);
        _sunDirLocal.set(dx, dy, dz).normalize();
        sunLight.intensity = 3.7;
        sunLight.castShadow = p.quality !== 'low';
        ambientLight.intensity = 0.04;
        sx = _sunDirLocal.x * sunDist;
        sy = _sunDirLocal.y * sunDist;
        sz = _sunDirLocal.z * sunDist;
      }
      const eLocal = p.ephemeris.earth.dirLocal;
      earthshineLight.intensity = 0.14 + 0.58 * p.ephemeris.earth.phaseFraction;

      // Forward 15 m hazard sensor scan + Real-data perception at 10 Hz (0.1s)
      controlAccumSec += dt > 0 ? dt : 0.1;
      const run10HzStep = controlAccumSec >= 0.1;
      if (run10HzStep) {
        controlAccumSec %= 0.1;
      }

      const sensorScan = scanForwardSensor(
        effCtx,
        pose,
        activeRocks,
        p.cautionDeg,
        p.forbiddenDeg
      );
      if (run10HzStep || !latestPerception) {
        latestPerception = computeRoverPerception(
          effCtx,
          pose,
          activeRocks,
          p.cautionDeg,
          p.forbiddenDeg
        );
      }

      // Update sensor cone color & 3D hazard pins (amber = rock, violet/orange = crater_edge, red = steep/critical)
      sensorConeMat.color.setHex(
        sensorScan.hasBlockingHazard
          ? 0xe5533d
          : sensorScan.hasCautionHazard
            ? 0xf2a541
            : 0x5fd0c5
      );
      sensorConeMat.opacity = sensorScan.hasBlockingHazard ? 0.24 : 0.14;

      const pinCount = Math.min(MAX_SENSOR_PINS, sensorScan.detections.length);
      for (let i = 0; i < pinCount; i++) {
        const det = sensorScan.detections[i];
        const py = sampleVisualSurfaceHeightMeters(effCtx, det.eastM, det.northM) + 0.25;
        _pinDummy.position.set(det.eastM, py, -det.northM);
        _pinDummy.rotation.set(0, 0, 0);
        const s = det.severity === 'critical' ? 1.25 : 0.88;
        _pinDummy.scale.set(s, 1, s);
        _pinDummy.updateMatrix();
        sensorPinInstances.setMatrixAt(i, _pinDummy.matrix);
        const pinHex =
          det.kind === 'crater_edge'
            ? det.severity === 'critical'
              ? 0xd946ef
              : 0xa855f7
            : det.severity === 'critical'
              ? 0xe5533d
              : 0xf2a541;
        _pinColor.setHex(pinHex);
        sensorPinInstances.setColorAt(i, _pinColor);
      }
      sensorPinInstances.count = pinCount;
      sensorPinInstances.visible = pinCount > 0;
      sensorPinInstances.instanceMatrix.needsUpdate = true;
      if (sensorPinInstances.instanceColor) {
        sensorPinInstances.instanceColor.needsUpdate = true;
      }

      // Combine manual controls OR 10 Hz reactive autonomous agent
      const joy = touchJoystickRef.current;
      const kThrottle = (keys.forward ? 1 : 0) - (keys.backward ? 1 : 0);
      const kSteer = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
      const manualThrottle = Math.max(-1, Math.min(1, kThrottle + joy.throttle));
      const manualSteer = Math.max(-1, Math.min(1, kSteer + joy.steer));
      const manualOverride =
        Math.abs(manualThrottle) > 0.15 || Math.abs(manualSteer) > 0.15;

      let throttle = manualThrottle;
      let steer = manualSteer;

      if (p.autoAgentActive && p.pauseExecution) {
        throttle = 0;
        steer = 0;
      } else if (p.autoAgentActive && p.goalCell && dt > 0 && dropElapsed >= dropDuration) {
        if (manualOverride) {
          callbacksRef.current.onAgentStateChange({
            active: false,
            completed: false,
            progressPct: computeProgressPct(p.agentPath.length, agentWaypointIdx, false),
            legProgressPct: computeProgressPct(p.agentPath.length, agentWaypointIdx, false),
            legActualDistanceKm: legActualMeters / 1000,
            legMaxSlopeDeg,
            legCollisions,
            legReplans,
            globalDistanceKm: agentGlobalDistKm,
            actualDistanceKm: agentActualMeters / 1000,
            localDetours: agentDetours,
            localDetourMeters: agentDetourMeters,
            replans: agentReplans,
            rocksAvoided: agentRocksAvoided,
            craterRimsAvoided: agentCraterRimsAvoided,
            collisions: agentCollisions,
            detourActive: false,
          });
        } else {
          if (run10HzStep) {
            const agentOut = computeReactiveAgentStep(
              pose,
              p.patchGrid,
              p.agentPath,
              p.goalCell,
              agentWaypointIdx,
              sensorScan,
              agentDetourActive,
              {
                rockMarginM: p.rockMarginM,
                cautionDeg: p.cautionDeg,
                forbiddenDeg: p.forbiddenDeg,
                ctx: effCtx,
                slopeAheadDeg: latestPerception?.slopeAheadDeg,
              }
            );
            agentWaypointIdx = agentOut.waypointIdx;
            if (agentOut.enteredDetour) {
              agentDetours++;
              if (agentOut.avoidedCraterEdge) {
                agentCraterRimsAvoided++;
                emitEvent('crater', 'ვუვლი კრატერის კიდეს');
              } else if (agentOut.avoidedRock) {
                agentRocksAvoided++;
                emitEvent('rock', 'ვუვლი სტატისტიკურ ქვას ლოკალურად');
              }
            } else if (
              agentOut.throttle < 0.72 &&
              (latestPerception?.slopeAheadDeg ?? 0) >= p.cautionDeg
            ) {
              emitEvent(
                'slope',
                `ვანელებ ფერდობზე (${(latestPerception?.slopeAheadDeg ?? 0).toFixed(1)}°)`,
                3200
              );
            }
            agentDetourActive = agentOut.detourActive;
            lastControlThrottle = agentOut.throttle;
            lastControlSteer = agentOut.steer;

            // Evaluate scheduled autonomous photo stops (every_km, at_features, at_waypoints)
            if (photoPauseRemainingSec <= 0 && !agentOut.reachedGoal && p.photoSchedule.length > 0) {
              let triggerLabel: string | null = null;
              for (const rule of p.photoSchedule) {
                if (rule.mode === 'every_km') {
                  const intervalM = Math.max(200, (rule.everyKm ?? 1) * 1000);
                  if (agentActualMeters - lastPhotoDistM >= intervalM) {
                    lastPhotoDistM = agentActualMeters;
                    triggerLabel = rule.label || `გავლილი ${(agentActualMeters / 1000).toFixed(2)} კმ`;
                    break;
                  }
                } else if (rule.mode === 'at_features') {
                  const nowMsCheck = performance.now();
                  const distSinceFeat = Math.hypot(
                    pose.eastM - lastFeaturePhotoEast,
                    pose.northM - lastFeaturePhotoNorth
                  );
                  if (nowMsCheck - lastFeaturePhotoMs >= 7500 && distSinceFeat >= 75) {
                    const targets = rule.features ?? ['crater_edge', 'ridge', 'rock'];
                    const nearCrater = sensorScan.detections.find(
                      (d) => d.kind === 'crater_edge' && d.distanceM <= 13
                    );
                    const nearRock = sensorScan.detections.find(
                      (d) => d.kind === 'rock' && d.distanceM <= 10
                    );
                    if (targets.includes('crater_edge') && (nearCrater || latestPerception?.landform === 'rim')) {
                      triggerLabel = rule.label || 'კრატერის კიდე';
                    } else if (targets.includes('ridge') && latestPerception?.landform === 'ridge') {
                      triggerLabel = rule.label || 'ქედი';
                    } else if (targets.includes('rock') && nearRock) {
                      triggerLabel = rule.label || 'ქვის ველი';
                    }
                    if (triggerLabel) {
                      lastFeaturePhotoMs = nowMsCheck;
                      lastFeaturePhotoEast = pose.eastM;
                      lastFeaturePhotoNorth = pose.northM;
                      break;
                    }
                  }
                } else if (rule.mode === 'at_waypoints' && p.agentPath.length >= 4) {
                  const pct = computeProgressPct(p.agentPath.length, agentWaypointIdx, false);
                  for (const bucket of [30, 65, 92]) {
                    if (pct >= bucket && !waypointPhotoBuckets.has(bucket)) {
                      waypointPhotoBuckets.add(bucket);
                      triggerLabel = rule.label || `საკონტროლო წერტილი (${bucket}%)`;
                      break;
                    }
                  }
                  if (triggerLabel) break;
                }
              }

              if (triggerLabel) {
                photoPauseRemainingSec = 0.72;
                activeStopPhoto = { label: triggerLabel, captured: false };
                emitEvent('photo', `ვჩერდები ფოტოს გადასაღებად (${triggerLabel})`, 0);
              }
            }

            if (Math.abs(lastControlThrottle) > 0.25 && Math.abs(pose.speedMps) < 0.25 && photoPauseRemainingSec <= 0) {
              stuckTimerSec += 0.1;
            } else if (photoPauseRemainingSec <= 0) {
              stuckTimerSec = 0;
            }

            if (agentOut.reachedGoal) {
              lastControlThrottle = 0;
              lastControlSteer = 0;
              const isMultiLeg = Boolean(p.plannedLegs && p.plannedLegs.length > 0);
              const isLastMultiLeg =
                isMultiLeg && (p.activeLegIndex ?? 0) >= p.plannedLegs!.length - 1;
              const finalDone = !isMultiLeg || isLastMultiLeg;
              if (!goalNotified) {
                goalNotified = true;
                lunarAudio.playGoalReached();
                callbacksRef.current.onGoalReached();
              }
              callbacksRef.current.onAgentStateChange({
                active: !finalDone,
                completed: finalDone,
                progressPct: 100,
                legProgressPct: 100,
                legActualDistanceKm: legActualMeters / 1000,
                legMaxSlopeDeg,
                legCollisions,
                legReplans,
                globalDistanceKm: agentGlobalDistKm,
                actualDistanceKm: agentActualMeters / 1000,
                localDetours: agentDetours,
                localDetourMeters: agentDetourMeters,
                replans: agentReplans,
                rocksAvoided: agentRocksAvoided,
                craterRimsAvoided: agentCraterRimsAvoided,
                collisions: agentCollisions,
                detourActive: false,
              });
            } else if (agentOut.needsReplan || stuckTimerSec >= 1.8) {
              stuckTimerSec = 0;
              const halfG = (p.patchGrid.size - 1) / 2;
              const roverCellNow = {
                x: Math.max(
                  0,
                  Math.min(p.patchGrid.size - 1, Math.round(halfG + pose.eastM / p.patchGrid.cellMeters))
                ),
                y: Math.max(
                  0,
                  Math.min(p.patchGrid.size - 1, Math.round(halfG - pose.northM / p.patchGrid.cellMeters))
                ),
              };
              const fwdGridE = -Math.sin(pose.yawRad);
              const fwdGridN = Math.cos(pose.yawRad);
              const blockCell = {
                x: Math.max(
                  0,
                  Math.min(
                    p.patchGrid.size - 1,
                    Math.round(halfG + (pose.eastM + fwdGridE * Math.max(8, p.patchGrid.cellMeters)) / p.patchGrid.cellMeters)
                  )
                ),
                y: Math.max(
                  0,
                  Math.min(
                    p.patchGrid.size - 1,
                    Math.round(halfG - (pose.northM + fwdGridN * Math.max(8, p.patchGrid.cellMeters)) / p.patchGrid.cellMeters)
                  )
                ),
              };
              if (
                (blockCell.x !== roverCellNow.x || blockCell.y !== roverCellNow.y) &&
                !localBlockedCells.some((c) => c.x === blockCell.x && c.y === blockCell.y)
              ) {
                localBlockedCells.push(blockCell);
              }

              if (agentReplans >= 12) {
                lastControlThrottle = 0;
                lastControlSteer = 0;
                const stopMsg =
                  'ზედმეტად ბევრი დაბრკოლება (>12 ხელახალი დაგეგმვა) — როვერი უსაფრთხოდ გაჩერდა.';
                emitEvent('fail', stopMsg, 0);
                callbacksRef.current.onAgentSafetyStop?.(stopMsg);
                callbacksRef.current.onAgentStateChange({
                  active: false,
                  completed: false,
                  progressPct: computeProgressPct(p.agentPath.length, agentWaypointIdx, false),
                  legProgressPct: computeProgressPct(p.agentPath.length, agentWaypointIdx, false),
                  legActualDistanceKm: legActualMeters / 1000,
                  legMaxSlopeDeg,
                  legCollisions,
                  legReplans,
                  globalDistanceKm: agentGlobalDistKm,
                  actualDistanceKm: agentActualMeters / 1000,
                  localDetours: agentDetours,
                  localDetourMeters: agentDetourMeters,
                  replans: agentReplans,
                  rocksAvoided: agentRocksAvoided,
                  craterRimsAvoided: agentCraterRimsAvoided,
                  collisions: agentCollisions,
                  detourActive: false,
                });
              } else {
                const replan = findSafeRouteAStar(
                  {
                    size: p.patchGrid.size,
                    cellMeters: p.patchGrid.cellMeters,
                    heights: p.patchGrid.heights,
                  },
                  {
                    start: roverCellNow,
                    goal: p.goalCell,
                    maxSlopeDeg: p.forbiddenDeg,
                    avoidCraters: p.avoidCraters,
                    rockMarginM: p.rockMarginM,
                    mode: p.planningMode,
                    blockedCells: localBlockedCells,
                  }
                );

                if (replan.found && replan.path.length > 0) {
                  agentReplans++;
                  legReplans++;
                  agentWaypointIdx = 0;
                  const reasonText = agentOut.blockedByForbidden
                    ? `გადავგეგმე მარშრუტი (#${agentReplans}) ციცაბო ფერდობის არიდებით`
                    : `გადავგეგმე მარშრუტი (#${agentReplans}) ლოკალური დაბრკოლების გამო`;
                  emitEvent('replan', reasonText, 0);
                  callbacksRef.current.onAgentReplanned?.(
                    replan.path,
                    agentReplans,
                    agentOut.blockedByForbidden
                      ? 'აკრძალული ფერდობის არიდება'
                      : 'ლოკალური დაბრკოლების შემოვლა'
                  );
                } else {
                  lastControlThrottle = 0;
                  lastControlSteer = 0;
                  const stopMsg =
                    replan.reason ||
                    'უსაფრთხო შემოვლითი გზა ვერ მოიძებნა — როვერი უსაფრთხოდ გაჩერდა.';
                  emitEvent('fail', stopMsg, 0);
                  callbacksRef.current.onAgentSafetyStop?.(stopMsg);
                  callbacksRef.current.onAgentStateChange({
                    active: false,
                    completed: false,
                    progressPct: computeProgressPct(p.agentPath.length, agentWaypointIdx, false),
                    globalDistanceKm: agentGlobalDistKm,
                    actualDistanceKm: agentActualMeters / 1000,
                    localDetours: agentDetours,
                    localDetourMeters: agentDetourMeters,
                    replans: agentReplans,
                    rocksAvoided: agentRocksAvoided,
                    craterRimsAvoided: agentCraterRimsAvoided,
                    collisions: agentCollisions,
                    detourActive: false,
                  });
                }
              }
            }
          }

          if (photoPauseRemainingSec > 0) {
            photoPauseRemainingSec = Math.max(0, photoPauseRemainingSec - dt);
            throttle = 0;
            steer = 0;
            if (activeStopPhoto && !activeStopPhoto.captured && (Math.abs(pose.speedMps) < 0.85 || photoPauseRemainingSec <= 0.3)) {
              activeStopPhoto.captured = true;
              if (!pendingManualCapture) {
                pendingManualCapture = { trigger: 'scheduled', label: activeStopPhoto.label };
              }
            }
            if (photoPauseRemainingSec <= 0) {
              activeStopPhoto = null;
            }
          } else {
            throttle = lastControlThrottle;
            steer = lastControlSteer;
          }
        }
      }

      let rockBumpPitchDeg = 0;
      let rockBumpRollDeg = 0;
      let wheelLifts = [0, 0, 0, 0, 0, 0];

      if (dt > 0 && dropElapsed >= dropDuration) {
        const outcome = stepRover3DKinematics(
          effCtx,
          pose,
          lastSafePose,
          throttle,
          steer,
          dt,
          14.5,
          1.45 * p.sensitivity,
          p.forbiddenDeg,
          isSlopeBlocked
        );

        const moveEast = outcome.pose.eastM - pose.eastM;
        const moveNorth = outcome.pose.northM - pose.northM;
        const rockEval =
          illu && p.rockAbundance > 0.01
            ? evaluateRockInteraction(
                activeRocks,
                outcome.pose,
                roverRig.wheelOffsets,
                moveEast,
                moveNorth
              )
            : {
                blocked: false,
                blockingRock: null,
                bumpPitchDeg: 0,
                bumpRollDeg: 0,
                wheelLifts: [0, 0, 0, 0, 0, 0],
              };

        rockBumpPitchDeg = rockEval.bumpPitchDeg;
        rockBumpRollDeg = rockEval.bumpRollDeg;
        wheelLifts = rockEval.wheelLifts;

        if (rockEval.blocked) {
          pose = {
            eastM: pose.eastM,
            northM: pose.northM,
            yawRad: outcome.pose.yawRad,
            speedMps: 0,
            wheelSpinRad: pose.wheelSpinRad,
          };
          if (!isRockBlocked) {
            isRockBlocked = true;
            if (p.autoAgentActive) {
              agentCollisions++;
              legCollisions++;
              emitEvent('collision', 'დაფიქსირდა სტატისტიკურ ქვასთან კონტაქტი', 500);
            }
            lunarAudio.playCollision();
            callbacksRef.current.onCollision(
              outcome.slopeDeg,
              'rock',
              rockEval.blockingRock?.heightM
            );
          }
        } else {
          isRockBlocked = false;
          pose = outcome.pose;
          lastSafePose = outcome.lastSafePose;
          totalDistanceMeters += outcome.stepDistanceMeters;

          if (p.autoAgentActive && !p.pauseExecution) {
            agentActualMeters += outcome.stepDistanceMeters;
            legActualMeters += outcome.stepDistanceMeters;
            if (outcome.slopeDeg > legMaxSlopeDeg) {
              legMaxSlopeDeg = outcome.slopeDeg;
            }
            if (agentDetourActive) {
              agentDetourMeters += outcome.stepDistanceMeters;
            }
          }

          if (outcome.collided) {
            isSlopeBlocked = true;
            if (p.autoAgentActive) {
              agentCollisions++;
              legCollisions++;
              emitEvent(
                'collision',
                `დაფიქსირდა აკრძალული დახრილობა (${outcome.slopeDeg.toFixed(1)}° ≥ ${p.forbiddenDeg}°)`,
                500
              );
            }
            lunarAudio.playCollision();
            callbacksRef.current.onCollision(outcome.slopeDeg, 'slope');
          } else if (outcome.slopeDeg < p.forbiddenDeg) {
            isSlopeBlocked = false;
          }
        }

        if (Math.abs(pose.speedMps) > 0.35 && !rockEval.blocked && !outcome.collided) {
          lunarAudio.setEngineActivity(Math.min(1, Math.abs(pose.speedMps) / 12));
          if (sensorScan.hasCautionHazard && sensorScan.minClearanceDistM !== null && sensorScan.minClearanceDistM < 12) {
            lunarAudio.playSensorWarning(sensorScan.hasBlockingHazard);
          }
        } else {
          lunarAudio.setEngineActivity(0);
        }

        if (Math.hypot(pose.eastM - lastTrailEast, pose.northM - lastTrailNorth) >= 12) {
          lastTrailEast = pose.eastM;
          lastTrailNorth = pose.northM;
          const elev = sampleRealDemHeightMeters(effCtx, pose.eastM, pose.northM);
          callbacksRef.current.onTrailSample(
            pose.eastM,
            pose.northM,
            outcome.slopeDeg,
            elev
          );
        }

        if (p.goalCell && !goalNotified && !(p.autoAgentActive && p.pauseExecution)) {
          const gm = patchCellToWorldMeters(p.patchGrid, p.goalCell);
          const reachRadiusM = p.autoAgentActive
            ? Math.max(12, Math.min(18, p.patchGrid.cellMeters * 1.05))
            : 24;
          if (Math.hypot(pose.eastM - gm.eastM, pose.northM - gm.northM) <= reachRadiusM) {
            goalNotified = true;
            lunarAudio.playGoalReached();
            callbacksRef.current.onGoalReached();
          }
        }
      } else {
        lunarAudio.setEngineActivity(0);
      }

      refreshTerrainAroundRover(false);

      // Ground rover body & 6-wheel rocker-bogie articulation
      const roverY = sampleVisualSurfaceHeightMeters(effCtx, pose.eastM, pose.northM);
      const fwdE = -Math.sin(pose.yawRad);
      const fwdN = Math.cos(pose.yawRad);
      const rightE = Math.cos(pose.yawRad);
      const rightN = Math.sin(pose.yawRad);

      const hFront = sampleVisualSurfaceHeightMeters(
        effCtx,
        pose.eastM + fwdE * 1.15,
        pose.northM + fwdN * 1.15
      );
      const hBack = sampleVisualSurfaceHeightMeters(
        effCtx,
        pose.eastM - fwdE * 1.15,
        pose.northM - fwdN * 1.15
      );
      const hRight = sampleVisualSurfaceHeightMeters(
        effCtx,
        pose.eastM + rightE * 1.02,
        pose.northM + rightN * 1.02
      );
      const hLeft = sampleVisualSurfaceHeightMeters(
        effCtx,
        pose.eastM - rightE * 1.02,
        pose.northM - rightN * 1.02
      );

      _planeZ.set(-fwdE * 2.3, -(hFront - hBack), fwdN * 2.3).normalize();
      _planeX.set(rightE * 2.04, hRight - hLeft, -rightN * 2.04).normalize();
      _planeY.crossVectors(_planeZ, _planeX).normalize();
      _planeZ.crossVectors(_planeX, _planeY).normalize();
      _rotMat.makeBasis(_planeX, _planeY, _planeZ);

      roverRig.root.position.set(pose.eastM, roverY, -pose.northM);
      roverRig.root.quaternion.setFromRotationMatrix(_rotMat);

      // Smoothly tilt body over small traversable rocks (<= 0.36 m)
      const dampBump = 1 - Math.exp(-12 * (dt || 0.016));
      bumpPitchRad += ((rockBumpPitchDeg * Math.PI) / 180 - bumpPitchRad) * dampBump;
      bumpRollRad += ((rockBumpRollDeg * Math.PI) / 180 - bumpRollRad) * dampBump;
      roverRig.bodyGroup.rotation.x = bumpPitchRad;
      roverRig.bodyGroup.rotation.z = bumpRollRad;

      for (let i = 0; i < roverRig.wheelOffsets.length; i++) {
        const wo = roverRig.wheelOffsets[i];
        const wx = pose.eastM + rightE * wo.x - fwdE * wo.z;
        const wn = pose.northM + rightN * wo.x - fwdN * wo.z;
        const wy = sampleVisualSurfaceHeightMeters(effCtx, wx, wn);
        wheelDeltas[i] = wy - roverY + wheelLifts[i];
      }
      updateRoverSuspensionAndWheels(
        roverRig,
        pose.wheelSpinRad,
        steer,
        wheelDeltas,
        dt || 0.016
      );
      roverRig.root.updateMatrixWorld(true);
      roverRig.mastCameraMount.getWorldPosition(_mastWorldPos);
      roverRig.mastCameraMount.getWorldQuaternion(_mastWorldQuat);
      mastCamera.position.copy(_mastWorldPos);
      mastCamera.quaternion.copy(_mastWorldQuat);

      // Persistent wheel tracks behind moving rover
      if (
        illu &&
        dt > 0 &&
        Math.hypot(pose.eastM - lastTrackEast, pose.northM - lastTrackNorth) >= 0.72
      ) {
        lastTrackEast = pose.eastM;
        lastTrackNorth = pose.northM;
        stampWheelTrackPair(effCtx, pose, roverRig.root.quaternion, rightE, rightN);
      }

      // Dust plumes behind rear wheels
      if (!p.paused && illu) {
        if (Math.abs(pose.speedMps) > 1.2 && p.quality !== 'low') {
          for (const side of [-1.02, 1.02]) {
            const idx3 = dustCursor * 3;
            dustPositions[idx3] = pose.eastM + rightE * side - fwdE * 1.1;
            dustPositions[idx3 + 1] = roverY + 0.16;
            dustPositions[idx3 + 2] = -(pose.northM + rightN * side - fwdN * 1.1);
            dustVel[idx3] =
              (-fwdE * 1.4 + (Math.random() - 0.5) * 1.2) *
              (Math.abs(pose.speedMps) / 10);
            dustVel[idx3 + 1] = 0.7 + Math.random() * 0.9;
            dustVel[idx3 + 2] =
              (fwdN * 1.4 + (Math.random() - 0.5) * 1.2) *
              (Math.abs(pose.speedMps) / 10);
            dustLife[dustCursor] = 0.85;
            dustCursor = (dustCursor + 1) % DUST_COUNT;
          }
        }
        for (let i = 0; i < DUST_COUNT; i++) {
          if (dustLife[i] > 0) {
            dustLife[i] -= dt;
            const i3 = i * 3;
            dustPositions[i3] += dustVel[i3] * dt;
            dustPositions[i3 + 1] += dustVel[i3 + 1] * dt;
            dustPositions[i3 + 2] += dustVel[i3 + 2] * dt;
            dustVel[i3 + 1] -= 1.62 * dt;
          } else {
            dustPositions[i * 3 + 1] = -99999;
          }
        }
        (dustGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }

      sunLight.position.set(pose.eastM + sx, roverY + sy, -pose.northM + sz);
      sunLight.target.position.set(pose.eastM, roverY, -pose.northM);
      earthshineLight.position.set(
        pose.eastM + eLocal.x * 220,
        roverY + Math.max(12, eLocal.y * 220),
        -pose.northM + eLocal.z * 220
      );
      earthshineLight.target.position.set(pose.eastM, roverY, -pose.northM);

      if (beaconGroup.visible && !reducedMotion && !p.paused) {
        const s = 1 + 0.18 * Math.sin(clock.elapsedTime * 3.0);
        beaconGroup.children[0].scale.set(s, 1, s);
      }

      // Smooth Camera Placement
      if (dropElapsed < dropDuration) {
        dropElapsed = Math.min(dropDuration, dropElapsed + (dt || 0.016));
        const t = dropElapsed / dropDuration;
        const ease = 1 - Math.pow(1 - t, 3);
        const startPos = _cockpitWorldPos.set(
          pose.eastM + 26,
          roverY + 205,
          -pose.northM + 75
        );
        _camGoal.set(
          pose.eastM - fwdE * 7.8,
          roverY + 3.4,
          -(pose.northM - fwdN * 7.8)
        );
        camera.position.lerpVectors(startPos, _camGoal, ease);
        camera.lookAt(pose.eastM + fwdE * 4, roverY + 1.1, -(pose.northM + fwdN * 4));
      } else if (p.cameraMode === 'mast') {
        camera.position.copy(mastCamera.position);
        camera.quaternion.copy(mastCamera.quaternion);
      } else if (p.cameraMode === 'cockpit') {
        roverRig.cockpitAnchor.getWorldPosition(_cockpitWorldPos);
        _cockpitLookWorld
          .copy(_fwdLocal)
          .applyQuaternion(roverRig.root.quaternion)
          .multiplyScalar(22)
          .add(_cockpitWorldPos);
        camera.position.copy(_cockpitWorldPos);
        camera.lookAt(_cockpitLookWorld);
      } else if (p.cameraMode === 'overhead') {
        _camGoal.set(pose.eastM, roverY + 46, -pose.northM + 16);
        _lookGoal.set(pose.eastM + fwdE * 6, roverY, -(pose.northM + fwdN * 6));
        const damp = reducedMotion ? 1 : 1 - Math.exp(-8 * (dt || 0.016));
        camera.position.lerp(_camGoal, damp);
        camera.lookAt(_lookGoal);
      } else {
        if (!dragPtr && Math.abs(throttle) > 0.1 && dt > 0) {
          orbitYawOffset *= Math.exp(-1.4 * dt);
        }
        const effYaw = pose.yawRad + orbitYawOffset;
        const backE = Math.sin(effYaw);
        const backN = -Math.cos(effYaw);
        const camDist = 8.4;
        const camHeight = 2.6 + orbitPitchOffset * 7.5;
        const desiredCamX = pose.eastM + backE * camDist;
        const desiredCamZ = -(pose.northM + backN * camDist);
        const groundUnderCam = sampleVisualSurfaceHeightMeters(
          effCtx,
          desiredCamX,
          -desiredCamZ
        );
        const desiredCamY = Math.max(roverY + camHeight, groundUnderCam + 1.8);

        _camGoal.set(desiredCamX, desiredCamY, desiredCamZ);
        _lookGoal.set(
          pose.eastM + fwdE * 5.2,
          roverY + 1.25,
          -(pose.northM + fwdN * 5.2)
        );
        const damp = reducedMotion ? 1 : 1 - Math.exp(-9 * (dt || 0.016));
        camera.position.lerp(_camGoal, damp);
        camera.lookAt(_lookGoal);
      }

      const nowMs = performance.now();
      if (nowMs - lastTelemetryPushMs > 72) {
        lastTelemetryPushMs = nowMs;
        const realSlope = sampleRealSlopeInfo(effCtx, pose.eastM, pose.northM);
        const { pitchDeg, rollDeg } = computeRoverPitchRollDeg(
          realSlope.gradEast,
          realSlope.gradNorth,
          pose.yawRad
        );
        const { latDeg, lonDeg } = eastNorthToLatLon(
          effCtx.landingLatDeg,
          effCtx.landingLonDeg,
          pose.eastM,
          pose.northM,
          effCtx.meta.radiusKm
        );
        const elevM = sampleRealDemHeightMeters(effCtx, pose.eastM, pose.northM);
        callbacksRef.current.onTelemetry({
          eastM: pose.eastM,
          northM: pose.northM,
          latDeg,
          lonDeg,
          elevationMeters: elevM,
          slopeDeg: realSlope.slopeDeg,
          pitchDeg,
          rollDeg,
          speedMps: pose.speedMps,
          yawRad: pose.yawRad,
          distanceKm: totalDistanceMeters / 1000,
          illustrativeDetail: isPointUsingIllustrativeDetail(
            effCtx,
            pose.eastM,
            pose.northM
          ),
          inSite5m: isPointInSite5m(effCtx, pose.eastM, pose.northM),
          isBlocked: isSlopeBlocked || isRockBlocked,
        });
      }

      if (nowMs - lastSensorPushMs > 105) {
        lastSensorPushMs = nowMs;
        callbacksRef.current.onSensorUpdate(sensorScan);
        if (latestPerception) {
          callbacksRef.current.onPerceptionUpdate?.(latestPerception);
        }
      }

      if (p.autoAgentActive && nowMs - lastAgentPushMs > 180) {
        lastAgentPushMs = nowMs;
        const pct = computeProgressPct(p.agentPath.length, agentWaypointIdx, false);
        callbacksRef.current.onAgentStateChange({
          active: true,
          completed: false,
          progressPct: pct,
          legProgressPct: pct,
          legActualDistanceKm: legActualMeters / 1000,
          legMaxSlopeDeg,
          legCollisions,
          legReplans,
          globalDistanceKm: agentGlobalDistKm,
          actualDistanceKm: agentActualMeters / 1000,
          localDetours: agentDetours,
          localDetourMeters: agentDetourMeters,
          replans: agentReplans,
          rocksAvoided: agentRocksAvoided,
          craterRimsAvoided: agentCraterRimsAvoided,
          collisions: agentCollisions,
          detourActive: agentDetourActive,
        });
      }

      if (dt > 0 && !(p.autoAgentActive && p.pauseExecution)) {
        missionElapsedRunSec += dt;
      }

      const curW = mount.clientWidth || window.innerWidth;
      const curH = mount.clientHeight || window.innerHeight;
      const skyOccludedCheck = (camRef: THREE.PerspectiveCamera) => (dirWorld: THREE.Vector3) => {
        if (dirWorld.y < -0.025) return true;
        const camE = camRef.position.x;
        const camN = -camRef.position.z;
        const camY = camRef.position.y;
        for (const dist of [40, 110, 240, 520, 960]) {
          const hGround = sampleVisualSurfaceHeightMeters(
            effCtx,
            camE + dirWorld.x * dist,
            camN - dirWorld.z * dist
          );
          if (hGround > camY + dirWorld.y * dist + 0.3) {
            return true;
          }
        }
        return false;
      };

      const skyLabels = skyEnv.update({
        camera,
        viewportWidth: curW,
        viewportHeight: curH,
        pixelRatio: renderer.getPixelRatio(),
        ephemeris: p.ephemeris,
        skySettings: p.skySettings,
        sunDirWorldOverride: p.skySettings.autoSunFromTime ? undefined : _sunDirLocal,
        isDirOccluded: skyOccludedCheck(camera),
      });
      skyOverlayPoolRef.current?.update(skyLabels);

      renderer.render(scene, camera);

      // Periodic track CSV sample
      if (nowMs - lastTrackSampleMs >= 1400 && (Math.abs(pose.speedMps) > 0.25 || lastTrackSampleMs === 0)) {
        lastTrackSampleMs = nowMs;
        const tSlope = sampleRealSlopeInfo(effCtx, pose.eastM, pose.northM);
        const tPos = eastNorthToLatLon(
          effCtx.landingLatDeg,
          effCtx.landingLonDeg,
          pose.eastM,
          pose.northM,
          effCtx.meta.radiusKm
        );
        const tElev = sampleRealDemHeightMeters(effCtx, pose.eastM, pose.northM);
        const headingDeg = (((-pose.yawRad * 180) / Math.PI) % 360 + 360) % 360;
        callbacksRef.current.onTrackSample?.({
          timeUtc: formatUtcTimestamp(p.skySettings.timeMs),
          elapsedSec: Number(missionElapsedRunSec.toFixed(1)),
          latDeg: Number(tPos.latDeg.toFixed(6)),
          lonDeg: Number(tPos.lonDeg.toFixed(6)),
          heightMeters: Number(tElev.toFixed(2)),
          slopeDeg: Number(tSlope.slopeDeg.toFixed(2)),
          speedMps: Number(Math.abs(pose.speedMps).toFixed(2)),
          headingDeg: Number(headingDeg.toFixed(1)),
        });
      }

      // Dedicated offscreen Mast Camera capture (zero HUD, full 1920x1080 or 1280x720 mobile)
      const capReq = pendingManualCapture;
      if (capReq && !photoCaptureBusy) {
        pendingManualCapture = null;
        photoCaptureBusy = true;
        const capRes = getPhotoCaptureResolution(curW, p.quality);
        const prevConeVis = sensorConeMesh.visible;
        const prevPinVis = sensorPinInstances.visible;
        const prevRouteVis = routeMesh.visible;
        const prevBeaconVis = beaconGroup.visible;
        const prevLegsVis = legsGroup.visible;
        const prevWpMarkersVis = waypointMarkersGroup.visible;

        try {
          sensorConeMesh.visible = false;
          sensorPinInstances.visible = false;
          routeMesh.visible = false;
          beaconGroup.visible = false;
          legsGroup.visible = false;
          waypointMarkersGroup.visible = false;

          skyEnv.update({
            camera: mastCamera,
            viewportWidth: capRes.width,
            viewportHeight: capRes.height,
            pixelRatio: 1,
            ephemeris: p.ephemeris,
            skySettings: p.skySettings,
            sunDirWorldOverride: p.skySettings.autoSunFromTime ? undefined : _sunDirLocal,
            isDirOccluded: skyOccludedCheck(mastCamera),
          });

          const rawRgba = mastRenderRig.renderSceneToRgba(
            scene,
            mastCamera,
            capRes.width,
            capRes.height,
            renderer.toneMappingExposure
          );
          const pixelsCopy = new Uint8Array(rawRgba);

          // Short sound-free shutter flash
          setShowShutterFlash(true);
          window.setTimeout(() => {
            if (!disposed) setShowShutterFlash(false);
          }, 160);

          const cSlope = sampleRealSlopeInfo(effCtx, pose.eastM, pose.northM);
          const cPr = computeRoverPitchRollDeg(
            cSlope.gradEast,
            cSlope.gradNorth,
            pose.yawRad
          );
          const cLatLon = eastNorthToLatLon(
            effCtx.landingLatDeg,
            effCtx.landingLonDeg,
            pose.eastM,
            pose.northM,
            effCtx.meta.radiusKm
          );
          const cElev = sampleRealDemHeightMeters(effCtx, pose.eastM, pose.northM);
          const cHeadingDeg = (((-pose.yawRad * 180) / Math.PI) % 360 + 360) % 360;
          const sunElevDeg = p.skySettings.autoSunFromTime
            ? p.ephemeris.sun.altitudeDeg
            : p.sunAngleDeg;

          photoSeqCounter += 1;
          const seqNow = photoSeqCounter;
          const photoId = `img_${seqNow.toString().padStart(3, '0')}_${Date.now().toString(36)}`;

          void composeCaptionedMastPhoto({
            rgbaBottomUp: pixelsCopy,
            width: capRes.width,
            height: capRes.height,
            photoId,
            meta: {
              missionId: p.activeMissionId,
              sequence: seqNow,
              siteLabel: p.siteLabel,
              simTimeMs: p.skySettings.timeMs,
              latDeg: cLatLon.latDeg,
              lonDeg: cLatLon.lonDeg,
              heightMeters: cElev,
              headingDeg: cHeadingDeg,
              pitchDeg: cPr.pitchDeg,
              rollDeg: cPr.rollDeg,
              slopeDeg: cSlope.slopeDeg,
              sunElevationDeg: sunElevDeg,
              trigger: capReq.trigger,
              label: capReq.label || `კადრი #${seqNow}`,
              inSite5m: isPointInSite5m(effCtx, pose.eastM, pose.northM),
              inSouthPole80m: p.inSouthPole80m,
              illustrativeDetailEnabled: p.illustrativeDetailEnabled,
            },
          })
            .then((storedPhoto) => {
              if (!disposed) {
                callbacksRef.current.onPhotoCaptured?.(storedPhoto);
              }
            })
            .catch((err) => {
              if (!disposed) {
                callbacksRef.current.onPhotoError?.(
                  err instanceof Error ? err.message : 'ფოტოს შენახვა ვერ მოხერხდა.'
                );
              }
            })
            .finally(() => {
              photoCaptureBusy = false;
            });
        } catch (err) {
          photoCaptureBusy = false;
          callbacksRef.current.onPhotoError?.(
            err instanceof Error ? err.message : 'კადრის რენდერი ვერ მოხერხდა.'
          );
        } finally {
          sensorConeMesh.visible = prevConeVis;
          sensorPinInstances.visible = prevPinVis;
          routeMesh.visible = prevRouteVis;
          beaconGroup.visible = prevBeaconVis;
          legsGroup.visible = prevLegsVis;
          waypointMarkersGroup.visible = prevWpMarkersVis;
        }
      } else if (
        p.pipEnabled &&
        pipCanvasRef.current &&
        nowMs - lastPipRenderMs >= (isSoftwareGl ? 180 : 80)
      ) {
        lastPipRenderMs = nowMs;
        const pipCanvas = pipCanvasRef.current;
        const pipW = pipCanvas.width;
        const pipH = pipCanvas.height;
        const pipCtx = pipCanvas.getContext('2d');
        if (pipCtx) {
          skyEnv.update({
            camera: mastCamera,
            viewportWidth: pipW,
            viewportHeight: pipH,
            pixelRatio: 1,
            ephemeris: p.ephemeris,
            skySettings: p.skySettings,
            sunDirWorldOverride: p.skySettings.autoSunFromTime ? undefined : _sunDirLocal,
            isDirOccluded: skyOccludedCheck(mastCamera),
          });
          const pipRgba = mastRenderRig.renderSceneToRgba(
            scene,
            mastCamera,
            pipW,
            pipH,
            renderer.toneMappingExposure
          );
          flipGlRgbaToCanvas(pipRgba, pipW, pipH, pipCtx);
        }
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = window.requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      lunarAudio.setEngineActivity(0);
      if (frameId) window.cancelAnimationFrame(frameId);
      if (timeoutId) window.clearTimeout(timeoutId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      domEl.removeEventListener('pointerdown', onPtrDown);
      domEl.removeEventListener('pointermove', onPtrMove);
      domEl.removeEventListener('pointerup', onPtrUp);
      domEl.removeEventListener('pointercancel', onPtrUp);

      chunks.forEach((c) => c.geo.dispose());
      skirtGeo.dispose();
      terrainMat.dispose();
      regolithPbr.dispose();
      rockNearGeo.dispose();
      rockFarGeo.dispose();
      rockMat.dispose();
      trackGeo.dispose();
      trackMat.dispose();
      sensorConeGeo.dispose();
      sensorConeMat.dispose();
      sensorPinGeo.dispose();
      sensorPinMat.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      skyEnv.dispose();
      mastRenderRig.dispose();
      routeMesh.geometry.dispose();
      if (routeGeo && routeGeo !== routeMesh.geometry) {
        routeGeo.dispose();
      }
      routeMat.dispose();
      disposeMultiWaypointMeshes();
      beaconRingGeo.dispose();
      beaconRingMat.dispose();
      beaconBeamGeo.dispose();
      beaconBeamMat.dispose();
      roverRig.dispose();
      envTarget.dispose();
      renderer.dispose();
    };
  }, [surfaceContext]);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#020308]">
      <div
        ref={mountRef}
        aria-label="3D მთვარის ზედაპირზე მოძრაობა"
        className={`w-full h-full cursor-grab active:cursor-grabbing ${
          quality !== 'low' ? 'lunar-grade' : ''
        }`}
      />
      <SkyAnnotationsLayer poolRef={skyOverlayPoolRef} />

      {/* Mast Camera Picture-in-Picture (PiP) HUD Preview — toggle with V */}
      {pipEnabled && (
        <div className="pointer-events-auto absolute bottom-[252px] sm:bottom-[198px] lg:bottom-14 right-2 sm:right-2.5 z-15 border border-[#8C8A86]/50 bg-[#05070D]/92 w-[136px] sm:w-[200px] lg:w-[224px] shadow-none">
          <div className="flex items-center justify-between gap-1 px-1.5 py-0.5 border-b border-[#8C8A86]/25 text-[9px] sm:text-[10px] font-mono text-[#E8EEF5]">
            <span className="truncate text-[#5FD0C5]">MAST CAM [V]</span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => captureFnRef.current?.('manual', 'ანძის კადრი')}
                className="px-1 py-0.5 border border-[#F2A541]/60 text-[#F2A541] hover:bg-[#F2A541] hover:text-[#05070D] cursor-pointer"
                title="ფოტოს გადაღება [P]"
              >
                [P]
              </button>
              {onTogglePip && (
                <button
                  type="button"
                  onClick={onTogglePip}
                  className="px-1 text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
                  aria-label="PiP კამერის დამალვა"
                  title="PiP გამორთვა [V]"
                >
                  ×
                </button>
              )}
            </div>
          </div>
          <canvas
            ref={pipCanvasRef}
            width={224}
            height={126}
            onClick={() => captureFnRef.current?.('manual', 'ანძის კადრი')}
            className="block w-full aspect-video bg-[#020308] cursor-pointer"
            title="დააწკაპუნეთ კადრის გადასაღებად [P]"
          />
          <p className="px-1.5 py-0.5 text-[8px] sm:text-[9px] text-[#8C8A86] truncate">
            სიმულაცია · 3D ანძის ხედი
          </p>
        </div>
      )}

      {/* Sound-free Camera Shutter Flash */}
      {showShutterFlash && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-30 bg-[#E8EEF5]/70 transition-opacity duration-150"
        />
      )}

      {showRedFlash && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 border-4 border-[#E5533D] bg-[#E5533D]/22 transition-opacity duration-300"
        />
      )}
    </div>
  );
}
