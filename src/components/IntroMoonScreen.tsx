import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Car,
  Crosshair,
  FastForward,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Sun,
  Video,
  VideoOff,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadMoonAssets } from '../lib/moonLoader.ts';
import {
  computePhysicalDisplacement,
  computeSunPositionFromAngle,
  sampleElevationMeters,
  type MoonMetadata,
} from '../lib/moonSurface.ts';
import { lunarAudio } from '../lib/audio.ts';
import {
  formatDistanceValue,
  formatElevationValue,
  getDistanceUnitLabel,
  getElevationUnitLabel,
  type AppSettings,
} from '../lib/settings.ts';
import {
  clampCameraDistance,
  computeZoomScaledSpeed,
  getLatLonFromQuaternion,
  quaternionFromSurfacePoint,
  stepRoverQuaternion,
} from '../lib/sphereRover.ts';
import {
  isInsideSouthPoleZone,
  LANDING_PRESETS,
  SITE01_CENTER,
  type LandingSite,
} from '../lib/lunarTerrain3d.ts';
import type { TerrainData } from '../lib/terrain.ts';

interface IntroMoonScreenProps {
  terrain: TerrainData | null;
  settings: AppSettings;
  paused: boolean;
  selectedSite: LandingSite;
  onSelectSite: (site: LandingSite) => void;
  playIntroOnMount?: boolean;
  onIntroFinished?: () => void;
  onLandAtSite: (site: LandingSite) => void;
  onOpenSources: () => void;
}

const MAX_TRAIL_POINTS = 2500;
const MIN_CAM_DIST = 1.06;
const MAX_CAM_DIST = 5.8;
const DEFAULT_CAM_POS = new THREE.Vector3(0, -0.68, 3.25);
const DEFAULT_TARGET = new THREE.Vector3(0, 0, 0);
const DEFAULT_SUN_ANGLE_DEG = 10;

const _camStart = new THREE.Vector3();
const _camGoal = new THREE.Vector3(0, -1.62, 0.22);
const _targetStart = new THREE.Vector3();
const _targetGoal = new THREE.Vector3(0, -0.82, 0);
const _siteDir = new THREE.Vector3();
const _siteWorld = new THREE.Vector3();
const _roverUp = new THREE.Vector3();
const _roverFwd = new THREE.Vector3();
const _roverWorld = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _toCamLocal = new THREE.Vector3();
const _poleWorld = new THREE.Vector3();
const _poleNdc = new THREE.Vector3();
const _desiredTarget = new THREE.Vector3();
const _desiredCamPos = new THREE.Vector3();
const _camOffsetDir = new THREE.Vector3();
const _invMoonQuat = new THREE.Quaternion();
const _localRight = new THREE.Vector3(1, 0, 0);
const _localUp = new THREE.Vector3(0, 1, 0);
const _localFwd = new THREE.Vector3(0, 0, -1);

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

function createSoftGlowRingTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(242, 165, 65, 0.08)');
    grad.addColorStop(0.55, 'rgba(242, 165, 65, 0.20)');
    grad.addColorStop(0.74, 'rgba(242, 165, 65, 0.88)');
    grad.addColorStop(0.86, 'rgba(242, 165, 65, 0.38)');
    grad.addColorStop(1.0, 'rgba(242, 165, 65, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createFallbackRoverTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const half = size / 2;
    ctx.translate(half, half);
    ctx.fillStyle = '#F2A541';
    ctx.strokeStyle = '#05070D';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, -40);
    ctx.lineTo(32, 34);
    ctx.lineTo(0, 18);
    ctx.lineTo(-32, 34);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

async function loadRoverSpriteTexture(): Promise<THREE.Texture | null> {
  try {
    const resp = await fetch('/assets/rover.png', { cache: 'no-store' });
    if (!resp.ok) {
      console.warn(
        `Failed to load /assets/rover.png for 3D globe (HTTP ${resp.status}); using fallback marker.`
      );
      return null;
    }
    const ctype = resp.headers.get('content-type') || '';
    if (!ctype.startsWith('image/')) {
      console.warn(
        'File /assets/rover.png is not an image MIME type; using fallback marker.'
      );
      return null;
    }
    const blob = await resp.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('image decode failed'));
        el.src = objectUrl;
      });
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        console.warn(
          'Rover image /assets/rover.png has empty dimensions; using fallback marker.'
        );
        return null;
      }
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      return tex;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    console.warn(
      'Failed to load /assets/rover.png for 3D globe; using fallback marker.'
    );
    return null;
  }
}

export function IntroMoonScreen({
  terrain,
  settings,
  paused,
  selectedSite,
  onSelectSite,
  playIntroOnMount = true,
  onIntroFinished,
  onLandAtSite,
  onOpenSources,
}: IntroMoonScreenProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const poleLabelRef = useRef<HTMLDivElement | null>(null);
  const triggerLandingRef = useRef<(() => void) | null>(null);
  const zoomStepRef = useRef<((factor: number) => void) | null>(null);
  const resetViewRef = useRef<(() => void) | null>(null);
  const placeRoverCenterRef = useRef<(() => void) | null>(null);
  const focusSiteRef = useRef<((site: LandingSite) => void) | null>(null);

  const onLandAtSiteRef = useRef(onLandAtSite);
  onLandAtSiteRef.current = onLandAtSite;
  const onSelectSiteRef = useRef(onSelectSite);
  onSelectSiteRef.current = onSelectSite;
  const selectedSiteRef = useRef(selectedSite);
  selectedSiteRef.current = selectedSite;
  const onIntroFinishedRef = useRef(onIntroFinished);
  onIntroFinishedRef.current = onIntroFinished;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading'
  );
  const [loadProgress, setLoadProgress] = useState({
    percent: 0,
    stage: 'ინიციალიზაცია...',
  });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [moonMeta, setMoonMeta] = useState<MoonMetadata | null>(null);

  const [sunAngleDeg, setSunAngleDeg] = useState(DEFAULT_SUN_ANGLE_DEG);
  const sunAngleRef = useRef(DEFAULT_SUN_ANGLE_DEG);
  sunAngleRef.current = sunAngleDeg;

  const [landingState, setLandingState] = useState<'idle' | 'flying' | 'fading'>(
    'idle'
  );
  const [selectedElevationMeters, setSelectedElevationMeters] = useState<number | null>(
    null
  );

  // Intro cinema phase: fade (3s from black) -> briefing (skippable Georgian crawl) -> done
  const [introPhase, setIntroPhase] = useState<'waiting' | 'fade' | 'briefing' | 'done'>(
    playIntroOnMount ? 'waiting' : 'done'
  );
  const [fadeVeilOpaque, setFadeVeilOpaque] = useState(playIntroOnMount);

  // Free driving state
  const [freeDriveActive, setFreeDriveActive] = useState(false);
  const [roverPlaced, setRoverPlaced] = useState(false);
  const [followCamera, setFollowCamera] = useState(true);
  const [telemetry, setTelemetry] = useState({
    latDeg: 0,
    lonDeg: 0,
    distanceKm: 0,
    elevationMeters: 0,
  });

  const freeDriveActiveRef = useRef(false);
  freeDriveActiveRef.current = freeDriveActive;
  const followCameraRef = useRef(true);
  followCameraRef.current = followCamera;
  const roverPlacedRef = useRef(false);
  roverPlacedRef.current = roverPlaced;

  const keyInputRef = useRef({
    forward: false,
    backward: false,
    left: false,
    right: false,
  });
  const touchInputRef = useRef({
    forward: false,
    backward: false,
    left: false,
    right: false,
  });

  useEffect(() => {
    if (paused) {
      keyInputRef.current = { forward: false, backward: false, left: false, right: false };
      touchInputRef.current = { forward: false, backward: false, left: false, right: false };
      lunarAudio.setEngineActivity(0);
    }
  }, [paused]);

  const skipIntro = useCallback(() => {
    setFadeVeilOpaque(false);
    setIntroPhase('done');
    onIntroFinishedRef.current?.();
  }, []);

  // Trigger 3-second fade from black + briefing crawl once scene data is ready
  useEffect(() => {
    if (loadStatus !== 'ready' || introPhase !== 'waiting') return;

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;

    if (!playIntroOnMount || reducedMotion) {
      skipIntro();
      return;
    }

    setIntroPhase('fade');
    setFadeVeilOpaque(true);

    const rafId = window.requestAnimationFrame(() => {
      setFadeVeilOpaque(false);
    });

    const fadeTimer = window.setTimeout(() => {
      setIntroPhase((cur) => (cur === 'fade' ? 'briefing' : cur));
    }, 3000);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(fadeTimer);
    };
  }, [loadStatus, introPhase, playIntroOnMount, skipIntro]);

  // Auto-finish briefing crawl after reading time unless user skips earlier
  useEffect(() => {
    if (introPhase !== 'briefing') return;
    const doneTimer = window.setTimeout(() => {
      skipIntro();
    }, 13500);
    return () => window.clearTimeout(doneTimer);
  }, [introPhase, skipIntro]);

  // Keyboard listener for skipping intro & WASD/Arrows driving
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pausedRef.current) return;
      if (
        (introPhase === 'fade' || introPhase === 'briefing') &&
        (e.key === ' ')
      ) {
        e.preventDefault();
        skipIntro();
        return;
      }

      if (!freeDriveActiveRef.current || !roverPlacedRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      let handled = true;
      switch (e.key) {
        case 'w':
        case 'W':
        case 'ArrowUp':
          keyInputRef.current.forward = true;
          break;
        case 's':
        case 'S':
        case 'ArrowDown':
          keyInputRef.current.backward = true;
          break;
        case 'a':
        case 'A':
        case 'ArrowLeft':
          keyInputRef.current.left = true;
          break;
        case 'd':
        case 'D':
        case 'ArrowRight':
          keyInputRef.current.right = true;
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
          keyInputRef.current.forward = false;
          break;
        case 's':
        case 'S':
        case 'ArrowDown':
          keyInputRef.current.backward = false;
          break;
        case 'a':
        case 'A':
        case 'ArrowLeft':
          keyInputRef.current.left = false;
          break;
        case 'd':
        case 'D':
        case 'ArrowRight':
          keyInputRef.current.right = false;
          break;
      }
    };

    const onBlur = () => {
      keyInputRef.current = {
        forward: false,
        backward: false,
        left: false,
        right: false,
      };
      touchInputRef.current = {
        forward: false,
        backward: false,
        left: false,
        right: false,
      };
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [introPhase, skipIntro]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let disposed = false;
    const abortCtrl = new AbortController();
    let frameId = 0;
    let timeoutId = 0;
    let renderer: THREE.WebGLRenderer | null = null;
    let controls: OrbitControls | null = null;
    let colorTexture: THREE.Texture | null = null;
    let heightTexture: THREE.DataTexture | null = null;
    let normalTexture: THREE.DataTexture | null = null;
    let starGeo: THREE.BufferGeometry | null = null;
    let starMat: THREE.PointsMaterial | null = null;
    let moonGeo: THREE.SphereGeometry | null = null;
    let moonMat: THREE.MeshStandardMaterial | null = null;
    let depthMat: THREE.MeshDepthMaterial | null = null;
    let coreGeo: THREE.CircleGeometry | null = null;
    let coreMat: THREE.MeshBasicMaterial | null = null;
    let ringGeo: THREE.RingGeometry | null = null;
    let ringMat: THREE.MeshBasicMaterial | null = null;
    let pulseGeo: THREE.RingGeometry | null = null;
    let pulseMat: THREE.MeshBasicMaterial | null = null;
    let trailGeo: THREE.BufferGeometry | null = null;
    let trailMat: THREE.LineBasicMaterial | null = null;
    let glowTexture: THREE.CanvasTexture | null = null;
    let roverSpriteTexture: THREE.Texture | null = null;
    let fallbackRoverTexture: THREE.CanvasTexture | null = null;
    let glowSpriteMat: THREE.SpriteMaterial | null = null;
    let roverSpriteMat: THREE.SpriteMaterial | null = null;
    let roverSpriteGroup: THREE.Group | null = null;

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    const isSoftwareGl = detectSoftwareWebGL();

    const init = async () => {
      setLoadStatus('loading');
      setLoadError(null);
      setLoadProgress({ percent: 0, stage: 'მზადდება 3D მთვარე...' });

      let loaded;
      try {
        loaded = await loadMoonAssets(
          (info) => {
            if (!disposed) setLoadProgress(info);
          },
          abortCtrl.signal
        );
      } catch (err) {
        if (disposed || (err as Error)?.name === 'AbortError') return;
        setLoadStatus('error');
        setLoadError(
          err instanceof Error
            ? err.message
            : 'მთვარის მონაცემების ჩატვირთვა ვერ მოხერხდა.'
        );
        return;
      }

      if (disposed) return;
      setMoonMeta(loaded.meta);

      try {
        renderer = new THREE.WebGLRenderer({
          antialias: !isSoftwareGl,
          powerPreference: 'high-performance',
        });
      } catch {
        setLoadStatus('error');
        setLoadError('WebGL 3D რენდერერი ვერ ჩაირთო ამ ბრაუზერში.');
        return;
      }

      const initQuality = settingsRef.current.quality;
      let currentPixelRatio =
        isSoftwareGl || initQuality === 'low'
          ? 1
          : initQuality === 'medium'
            ? Math.min(window.devicePixelRatio || 1, 1.35)
            : Math.min(window.devicePixelRatio || 1, 2);

      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.96;
      renderer.shadowMap.enabled = initQuality !== 'low';
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.setPixelRatio(currentPixelRatio);
      renderer.setSize(
        mount.clientWidth || window.innerWidth,
        mount.clientHeight || window.innerHeight
      );
      renderer.setClearColor(0x020308, 1);

      mount.innerHTML = '';
      mount.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x020308);

      const w = mount.clientWidth || window.innerWidth;
      const h = mount.clientHeight || window.innerHeight;
      const camera = new THREE.PerspectiveCamera(42, w / h, 0.01, 120);
      camera.position.copy(DEFAULT_CAM_POS);

      // Single strong directional Sun casting hard lunar relief shadows + very low ambient
      const sunLight = new THREE.DirectionalLight(0xfff7ea, 3.35);
      const initSunPos = computeSunPositionFromAngle(sunAngleRef.current, 6.5);
      sunLight.position.set(initSunPos.x, initSunPos.y, initSunPos.z);
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(isSoftwareGl ? 1024 : 2048, isSoftwareGl ? 1024 : 2048);
      sunLight.shadow.camera.near = 1.5;
      sunLight.shadow.camera.far = 11.5;
      sunLight.shadow.camera.left = -1.04;
      sunLight.shadow.camera.right = 1.04;
      sunLight.shadow.camera.top = 1.04;
      sunLight.shadow.camera.bottom = -1.04;
      sunLight.shadow.bias = -0.0002;
      sunLight.shadow.normalBias = 0.0006;
      scene.add(sunLight);

      const ambientLight = new THREE.AmbientLight(0xcdd8e8, 0.025);
      scene.add(ambientLight);

      // Dense, subtle deep-space starfield
      const starCount = 2800;
      const starPos = new Float32Array(starCount * 3);
      const starColors = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const r = 24 + Math.random() * 20;
        starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        starPos[i * 3 + 1] = r * Math.cos(phi);
        starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

        const brightness = 0.42 + Math.random() * 0.58;
        starColors[i * 3] = brightness * 0.94;
        starColors[i * 3 + 1] = brightness * 0.96;
        starColors[i * 3 + 2] = brightness;
      }
      starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
      starMat = new THREE.PointsMaterial({
        size: 0.055,
        sizeAttenuation: true,
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
      });
      const stars = new THREE.Points(starGeo, starMat);
      stars.frustumCulled = false;
      scene.add(stars);

      // Build Moon sphere textures from real NASA LRO LOLA + CGI Moon Kit files
      const maxAniso = renderer.capabilities.getMaxAnisotropy();

      colorTexture = new THREE.Texture(loaded.colorImg);
      colorTexture.colorSpace = THREE.SRGBColorSpace;
      colorTexture.wrapS = THREE.RepeatWrapping;
      colorTexture.wrapT = THREE.ClampToEdgeWrapping;
      colorTexture.minFilter = THREE.LinearMipmapLinearFilter;
      colorTexture.magFilter = THREE.LinearFilter;
      colorTexture.anisotropy = maxAniso;
      colorTexture.generateMipmaps = true;
      colorTexture.needsUpdate = true;

      heightTexture = new THREE.DataTexture(
        loaded.displacementData,
        loaded.heightWidth,
        loaded.heightHeight,
        THREE.RGBAFormat
      );
      heightTexture.colorSpace = THREE.NoColorSpace;
      heightTexture.wrapS = THREE.RepeatWrapping;
      heightTexture.wrapT = THREE.ClampToEdgeWrapping;
      heightTexture.minFilter = THREE.LinearFilter;
      heightTexture.magFilter = THREE.LinearFilter;
      heightTexture.generateMipmaps = false;
      heightTexture.flipY = false;
      heightTexture.needsUpdate = true;

      normalTexture = new THREE.DataTexture(
        loaded.normalData.data,
        loaded.normalData.width,
        loaded.normalData.height,
        THREE.RGBAFormat
      );
      normalTexture.colorSpace = THREE.NoColorSpace;
      normalTexture.wrapS = THREE.RepeatWrapping;
      normalTexture.wrapT = THREE.ClampToEdgeWrapping;
      normalTexture.minFilter = THREE.LinearMipmapLinearFilter;
      normalTexture.magFilter = THREE.LinearFilter;
      normalTexture.anisotropy = maxAniso;
      normalTexture.generateMipmaps = true;
      normalTexture.flipY = false;
      normalTexture.needsUpdate = true;

      const { displacementScale, displacementBias } = computePhysicalDisplacement(
        loaded.meta
      );

      moonGeo = new THREE.SphereGeometry(
        1,
        isSoftwareGl ? 192 : 320,
        isSoftwareGl ? 96 : 160,
        -Math.PI / 2
      );
      moonMat = new THREE.MeshStandardMaterial({
        map: colorTexture,
        displacementMap: heightTexture,
        displacementScale,
        displacementBias,
        normalMap: normalTexture,
        normalScale: new THREE.Vector2(1.85, 1.85),
        roughness: 0.94,
        metalness: 0.0,
      });

      // Custom depth material matches displaced vertex positions for genuine relief self-shadows
      depthMat = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
        displacementMap: heightTexture,
        displacementScale,
        displacementBias,
      });

      const moonGroup = new THREE.Group();
      scene.add(moonGroup);

      const moonMesh = new THREE.Mesh(moonGeo, moonMat);
      moonMesh.customDepthMaterial = depthMat;
      moonMesh.castShadow = true;
      moonMesh.receiveShadow = true;
      moonGroup.add(moonMesh);

      // Amber Landing Site Marker oriented smoothly along surface normal at any lat/lon
      const spR = loaded.southPoleRadius;
      const { displacementScale: dispScale, displacementBias: dispBias } =
        computePhysicalDisplacement(loaded.meta);
      const spanMeters = Math.max(1, loaded.meta.maxMeters - loaded.meta.minMeters);

      const unitDirFromLatLon = (latDeg: number, lonDeg: number, out: THREE.Vector3) => {
        const latR = (latDeg * Math.PI) / 180;
        const lonR = (lonDeg * Math.PI) / 180;
        const cosLat = Math.cos(latR);
        return out.set(
          cosLat * Math.sin(lonR),
          Math.sin(latR),
          cosLat * Math.cos(lonR)
        );
      };

      const radiusAtLatLon = (latDeg: number, lonDeg: number) => {
        const elevM = sampleElevationMeters(
          loaded.heightsMeters,
          loaded.heightWidth,
          loaded.heightHeight,
          latDeg,
          lonDeg
        );
        const norm = Math.max(0, Math.min(1, (elevM - loaded.meta.minMeters) / spanMeters));
        return {
          elevM,
          radius: 1.0 + norm * dispScale + dispBias + 0.005,
        };
      };

      const poleGroup = new THREE.Group();
      const beaconDiskGroup = new THREE.Group();
      beaconDiskGroup.rotation.x = -Math.PI / 2;
      poleGroup.add(beaconDiskGroup);

      coreGeo = new THREE.CircleGeometry(0.022, 32);
      coreMat = new THREE.MeshBasicMaterial({
        color: 0xf2a541,
        side: THREE.DoubleSide,
      });
      beaconDiskGroup.add(new THREE.Mesh(coreGeo, coreMat));

      ringGeo = new THREE.RingGeometry(0.036, 0.046, 48);
      ringMat = new THREE.MeshBasicMaterial({
        color: 0xf2a541,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
      });
      beaconDiskGroup.add(new THREE.Mesh(ringGeo, ringMat));

      pulseGeo = new THREE.RingGeometry(0.05, 0.068, 48);
      pulseMat = new THREE.MeshBasicMaterial({
        color: 0xf2a541,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      });
      const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
      beaconDiskGroup.add(pulseRing);
      moonGroup.add(poleGroup);

      const syncLandingMarker = (site: LandingSite) => {
        unitDirFromLatLon(site.latDeg, site.lonDeg, _siteDir);
        const { elevM, radius } = radiusAtLatLon(site.latDeg, site.lonDeg);
        poleGroup.position.copy(_siteDir).multiplyScalar(Math.max(spR * 0.99, radius));
        poleGroup.quaternion.copy(quaternionFromSurfacePoint(_siteDir));
        setSelectedElevationMeters(elevM);
      };
      syncLandingMarker(selectedSiteRef.current);

      // Camera-facing Rover Sprite (/assets/rover.png or fallback marker) + Soft Glow Ring + Surface Trail
      glowTexture = createSoftGlowRingTexture();
      roverSpriteTexture = await loadRoverSpriteTexture();
      if (disposed) {
        glowTexture.dispose();
        roverSpriteTexture?.dispose();
        return;
      }
      if (!roverSpriteTexture) {
        fallbackRoverTexture = createFallbackRoverTexture();
      } else {
        roverSpriteTexture.anisotropy = maxAniso;
      }

      glowSpriteMat = new THREE.SpriteMaterial({
        map: glowTexture,
        transparent: true,
        depthWrite: false,
        opacity: 0.85,
      });
      const glowSprite = new THREE.Sprite(glowSpriteMat);
      glowSprite.renderOrder = 2;

      roverSpriteMat = new THREE.SpriteMaterial({
        map: roverSpriteTexture ?? fallbackRoverTexture,
        transparent: true,
        depthWrite: false,
      });
      const roverSprite = new THREE.Sprite(roverSpriteMat);
      roverSprite.renderOrder = 3;

      roverSpriteGroup = new THREE.Group();
      roverSpriteGroup.visible = false;
      roverSpriteGroup.add(glowSprite);
      roverSpriteGroup.add(roverSprite);
      moonGroup.add(roverSpriteGroup);

      const trailPositions = new Float32Array(MAX_TRAIL_POINTS * 3);
      trailGeo = new THREE.BufferGeometry();
      trailGeo.setAttribute(
        'position',
        new THREE.BufferAttribute(trailPositions, 3)
      );
      trailGeo.setDrawRange(0, 0);
      trailMat = new THREE.LineBasicMaterial({
        color: 0x5fd0c5,
        transparent: true,
        opacity: 0.92,
      });
      const trailLine = new THREE.Line(trailGeo, trailMat);
      trailLine.frustumCulled = false;
      moonGroup.add(trailLine);

      const roverQuat = new THREE.Quaternion();
      let totalDistanceKm = 0;
      let trailCount = 0;
      const lastTrailUp = new THREE.Vector3();
      let followZoomDist = 3.15;

      const updateRoverSpriteVisual = (elapsedSec: number) => {
        if (!roverSpriteGroup || !roverSpriteMat || !glowSpriteMat) return;
        _roverUp.copy(_localUp).applyQuaternion(roverQuat).normalize();
        _roverWorld.copy(_roverUp).applyQuaternion(moonGroup.quaternion);

        const camDist = camera.position.length();
        _toCam.copy(camera.position).sub(_roverWorld);
        const distToCam = Math.max(0.08, _toCam.length());
        _toCam.multiplyScalar(1 / distToCam);

        const zoomT = Math.max(
          0,
          Math.min(1, (camDist - MIN_CAM_DIST) / (MAX_CAM_DIST - MIN_CAM_DIST))
        );
        const screenFrac = 0.11 - 0.038 * zoomT;
        const frustumHeight = 2 * distToCam * Math.tan((42 * Math.PI) / 360);
        const spriteSize = Math.max(
          0.01,
          Math.min(0.28, frustumHeight * screenFrac)
        );

        _invMoonQuat.copy(moonGroup.quaternion).invert();
        _toCamLocal.copy(_toCam).applyQuaternion(_invMoonQuat);

        roverSpriteGroup.position
          .copy(_roverUp)
          .multiplyScalar(1.012)
          .addScaledVector(_toCamLocal, spriteSize * 0.54);

        roverSprite.scale.set(spriteSize, spriteSize, 1);
        glowSprite.scale.set(spriteSize * 1.48, spriteSize * 1.48, 1);

        if (!reducedMotion) {
          glowSpriteMat.opacity = 0.72 + 0.2 * Math.sin(elapsedSec * 2.6);
        }

        _roverFwd
          .copy(_localFwd)
          .applyQuaternion(roverQuat)
          .applyQuaternion(moonGroup.quaternion)
          .normalize();
        _camRight.copy(_localRight).applyQuaternion(camera.quaternion);
        _camUp.copy(_localUp).applyQuaternion(camera.quaternion);
        const fx = _roverFwd.dot(_camRight);
        const fy = _roverFwd.dot(_camUp);
        if (fx * fx + fy * fy > 1e-4) {
          roverSpriteMat.rotation = -Math.atan2(fx, fy);
        }
      };

      const appendTrailPoint = (upVec: THREE.Vector3) => {
        if (!trailGeo) return;
        if (trailCount >= MAX_TRAIL_POINTS) {
          trailPositions.copyWithin(0, 3);
          trailCount = MAX_TRAIL_POINTS - 1;
        }
        const i3 = trailCount * 3;
        trailPositions[i3] = upVec.x * 1.012;
        trailPositions[i3 + 1] = upVec.y * 1.012;
        trailPositions[i3 + 2] = upVec.z * 1.012;
        trailCount++;
        lastTrailUp.copy(upVec);
        const attr = trailGeo.getAttribute('position') as THREE.BufferAttribute;
        attr.needsUpdate = true;
        trailGeo.setDrawRange(0, trailCount);
      };

      const placeRoverAtUnitNormal = (unitNormal: THREE.Vector3) => {
        if (!roverSpriteGroup) return;
        roverQuat.copy(quaternionFromSurfacePoint(unitNormal));
        roverSpriteGroup.visible = true;
        const { latDeg, lonDeg, up } = getLatLonFromQuaternion(roverQuat);

        trailCount = 0;
        totalDistanceKm = 0;
        appendTrailPoint(up);

        followZoomDist = clampCameraDistance(
          camera.position.length(),
          MIN_CAM_DIST,
          MAX_CAM_DIST
        );
        updateRoverSpriteVisual(0);

        roverPlacedRef.current = true;
        setRoverPlaced(true);
        const elevationMeters = sampleElevationMeters(
          loaded.heightsMeters,
          loaded.heightWidth,
          loaded.heightHeight,
          latDeg,
          lonDeg
        );
        setTelemetry({ latDeg, lonDeg, distanceKm: 0, elevationMeters });
      };

      controls = new OrbitControls(camera, renderer.domElement);
      controls.enablePan = false;
      controls.minDistance = MIN_CAM_DIST;
      controls.maxDistance = MAX_CAM_DIST;
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.06;
      controls.rotateSpeed = 0.78 * settingsRef.current.sensitivity;
      controls.zoomSpeed = 0.95 * settingsRef.current.sensitivity;
      controls.autoRotate = false;
      controls.target.copy(DEFAULT_TARGET);
      controls.update();

      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      const activePointers = new Map<number, { x: number; y: number }>();
      let pointerDownInfo: { x: number; y: number; button: number } | null = null;
      let prevPinchDist: number | null = null;
      let hadMultiTouch = false;
      let isFlying = false;
      let flyStartMs = 0;
      const flyDurationMs = reducedMotion ? 60 : 1250;

      const domEl = renderer.domElement;

      const getPinchDist = (): number | null => {
        if (activePointers.size < 2) return null;
        const pts = Array.from(activePointers.values());
        return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      };

      const onPointerDown = (e: PointerEvent) => {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activePointers.size === 1) {
          pointerDownInfo = { x: e.clientX, y: e.clientY, button: e.button };
          hadMultiTouch = false;
          prevPinchDist = null;
        } else {
          hadMultiTouch = true;
          pointerDownInfo = null;
          prevPinchDist = getPinchDist();
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (!activePointers.has(e.pointerId)) return;
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (activePointers.size >= 2) {
          const curPinchDist = getPinchDist();
          if (
            curPinchDist &&
            prevPinchDist &&
            prevPinchDist > 4 &&
            !isFlying &&
            freeDriveActiveRef.current &&
            followCameraRef.current &&
            roverPlacedRef.current
          ) {
            const ratio = prevPinchDist / curPinchDist;
            followZoomDist = clampCameraDistance(
              followZoomDist * ratio,
              MIN_CAM_DIST,
              MAX_CAM_DIST
            );
          }
          prevPinchDist = curPinchDist;
          return;
        }

        if (!pointerDownInfo || hadMultiTouch) return;
        if (
          freeDriveActiveRef.current &&
          followCameraRef.current &&
          Math.hypot(e.clientX - pointerDownInfo.x, e.clientY - pointerDownInfo.y) > 8
        ) {
          followCameraRef.current = false;
          setFollowCamera(false);
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        activePointers.delete(e.pointerId);
        if (activePointers.size < 2) {
          prevPinchDist = null;
        }
        const down = pointerDownInfo;
        if (activePointers.size === 0) {
          pointerDownInfo = null;
        }
        if (!down || hadMultiTouch || down.button !== 0 || isFlying) return;
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;

        const rect = domEl.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObject(moonMesh, false);
        if (hits.length > 0) {
          const localPt = moonGroup.worldToLocal(hits[0].point.clone()).normalize();
          if (freeDriveActiveRef.current) {
            placeRoverAtUnitNormal(localPt);
          } else {
            const latDeg =
              (Math.asin(Math.max(-1, Math.min(1, localPt.y))) * 180) / Math.PI;
            const lonDeg = (Math.atan2(localPt.x, localPt.z) * 180) / Math.PI;
            const picked: LandingSite = {
              latDeg,
              lonDeg,
              label: 'მორგებული წერტილი',
            };
            selectedSiteRef.current = picked;
            syncLandingMarker(picked);
            onSelectSiteRef.current(picked);
          }
        }
      };

      const onPointerCancel = (e: PointerEvent) => {
        activePointers.delete(e.pointerId);
        if (activePointers.size < 2) {
          prevPinchDist = null;
        }
        if (activePointers.size === 0) {
          pointerDownInfo = null;
        }
      };

      const onWheel = (e: WheelEvent) => {
        if (isFlying) return;
        if (freeDriveActiveRef.current && followCameraRef.current && roverPlacedRef.current) {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 0.88 : 1.14;
          followZoomDist = clampCameraDistance(
            followZoomDist * factor,
            MIN_CAM_DIST,
            MAX_CAM_DIST
          );
        }
      };

      domEl.addEventListener('pointerdown', onPointerDown);
      domEl.addEventListener('pointermove', onPointerMove);
      domEl.addEventListener('pointerup', onPointerUp);
      domEl.addEventListener('pointercancel', onPointerCancel);
      domEl.addEventListener('wheel', onWheel, { passive: false });

      zoomStepRef.current = (factor: number) => {
        if (isFlying || !controls) return;
        if (freeDriveActiveRef.current && followCameraRef.current && roverPlacedRef.current) {
          followZoomDist = clampCameraDistance(
            followZoomDist * factor,
            MIN_CAM_DIST,
            MAX_CAM_DIST
          );
          return;
        }
        const dir = camera.position.clone().sub(controls.target);
        const curLen = dir.length();
        const nextLen = clampCameraDistance(curLen * factor, MIN_CAM_DIST, MAX_CAM_DIST);
        dir.normalize().multiplyScalar(nextLen);
        camera.position.copy(controls.target).add(dir);
        if (camera.position.length() < MIN_CAM_DIST) {
          camera.position.setLength(MIN_CAM_DIST);
        }
        controls.update();
      };

      resetViewRef.current = () => {
        if (isFlying || !controls) return;
        if (freeDriveActiveRef.current && followCameraRef.current) {
          followCameraRef.current = false;
          setFollowCamera(false);
        }
        moonGroup.rotation.set(0, 0, 0);
        controls.target.copy(DEFAULT_TARGET);
        camera.position.copy(DEFAULT_CAM_POS);
        camera.lookAt(DEFAULT_TARGET);
        controls.update();
      };

      placeRoverCenterRef.current = () => {
        if (!controls) return;
        const localCenter = moonGroup.worldToLocal(camera.position.clone());
        placeRoverAtUnitNormal(localCenter.normalize());
      };

      focusSiteRef.current = (site: LandingSite) => {
        selectedSiteRef.current = site;
        syncLandingMarker(site);
        if (isFlying || !controls || freeDriveActiveRef.current) return;
        unitDirFromLatLon(site.latDeg, site.lonDeg, _siteDir);
        _siteWorld.copy(_siteDir).applyQuaternion(moonGroup.quaternion).normalize();
        const curDist = clampCameraDistance(
          camera.position.length(),
          MIN_CAM_DIST,
          MAX_CAM_DIST
        );
        const targetDist = Math.max(2.3, curDist);
        camera.position.copy(_siteWorld).multiplyScalar(targetDist);
        if (Math.abs(_siteWorld.y) > 0.96) {
          camera.position.z += 0.48;
          camera.position.setLength(targetDist);
        }
        controls.target.copy(DEFAULT_TARGET);
        camera.lookAt(DEFAULT_TARGET);
        controls.update();
      };

      triggerLandingRef.current = () => {
        if (isFlying || disposed) return;
        if (freeDriveActiveRef.current) {
          freeDriveActiveRef.current = false;
          setFreeDriveActive(false);
          lunarAudio.setEngineActivity(0);
        }
        isFlying = true;
        flyStartMs = performance.now();
        const site = selectedSiteRef.current;
        unitDirFromLatLon(site.latDeg, site.lonDeg, _siteDir);
        _siteWorld.copy(_siteDir).applyQuaternion(moonGroup.quaternion).normalize();

        // Slight tangential tilt so landing descent glides cleanly onto surface relief
        const tangentRef = Math.abs(_siteWorld.y) < 0.9 ? _localUp : _localRight;
        const tangent = new THREE.Vector3().crossVectors(tangentRef, _siteWorld).normalize();
        _camGoal.copy(_siteWorld).multiplyScalar(1.22).addScaledVector(tangent, 0.14);
        _targetGoal.copy(_siteWorld).multiplyScalar(0.96);

        if (controls) {
          controls.autoRotate = false;
          controls.enabled = false;
          _targetStart.copy(controls.target);
        }
        _camStart.copy(camera.position);
        setLandingState('flying');
      };

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      setLoadStatus('ready');

      const onResize = () => {
        if (!mount || !renderer) return;
        const nw = mount.clientWidth || window.innerWidth;
        const nh = mount.clientHeight || window.innerHeight;
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      };
      window.addEventListener('resize', onResize);

      const clock = new THREE.Clock();
      let lastTelemetryPushMs = 0;
      let lastSunAngle = sunAngleRef.current;
      let lastAppliedQuality = settingsRef.current.quality;
      let lastAppliedSensitivity = settingsRef.current.sensitivity;

      // Adaptive pixel ratio state for consistent 60fps on laptops
      let perfFrameCount = 0;
      let perfAccumDt = 0;
      const getMaxDpr = () => {
        if (isSoftwareGl || settingsRef.current.quality === 'low') return 1;
        if (settingsRef.current.quality === 'medium') {
          return Math.min(window.devicePixelRatio || 1, 1.35);
        }
        return Math.min(window.devicePixelRatio || 1, 2);
      };

      const afterDraw = (cb: () => void) => {
        if (!renderer) return;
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
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            timeoutId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            timeoutId = window.setTimeout(cb, 80);
          }
        };
        timeoutId = window.setTimeout(poll, 5);
      };

      const tick = () => {
        if (disposed || !renderer) return;
        const rawDt = clock.getDelta();
        const dt = pausedRef.current ? 0 : Math.min(0.05, rawDt);
        const elapsed = clock.elapsedTime;

        // Apply runtime settings updates (quality & sensitivity) cleanly
        if (settingsRef.current.quality !== lastAppliedQuality) {
          lastAppliedQuality = settingsRef.current.quality;
          renderer.shadowMap.enabled = lastAppliedQuality !== 'low';
          renderer.shadowMap.needsUpdate = true;
          currentPixelRatio = getMaxDpr();
          renderer.setPixelRatio(currentPixelRatio);
        }
        if (settingsRef.current.sensitivity !== lastAppliedSensitivity && controls) {
          lastAppliedSensitivity = settingsRef.current.sensitivity;
          controls.rotateSpeed = 0.78 * lastAppliedSensitivity;
          controls.zoomSpeed = 0.95 * lastAppliedSensitivity;
        }

        // Adaptive pixel ratio tuner (checks every 36 frames)
        if (!isSoftwareGl && settingsRef.current.quality === 'high' && rawDt > 0 && rawDt < 0.25) {
          perfFrameCount++;
          perfAccumDt += rawDt;
          if (perfFrameCount >= 36) {
            const avgDt = perfAccumDt / perfFrameCount;
            const maxDpr = getMaxDpr();
            if (avgDt > 0.024 && currentPixelRatio > 0.85) {
              currentPixelRatio = Math.max(0.85, currentPixelRatio - 0.25);
              renderer.setPixelRatio(currentPixelRatio);
            } else if (avgDt < 0.014 && currentPixelRatio < maxDpr) {
              currentPixelRatio = Math.min(maxDpr, currentPixelRatio + 0.25);
              renderer.setPixelRatio(currentPixelRatio);
            }
            perfFrameCount = 0;
            perfAccumDt = 0;
          }
        }

        // Update directional sun position when slider moves
        if (sunAngleRef.current !== lastSunAngle) {
          lastSunAngle = sunAngleRef.current;
          const sp = computeSunPositionFromAngle(lastSunAngle, 6.5);
          sunLight.position.set(sp.x, sp.y, sp.z);
        }

        if (!reducedMotion && !pausedRef.current && pulseMat) {
          const cycle = (elapsed * 0.9) % 1;
          const s = 1 + cycle * 1.45;
          pulseRing.scale.set(s, s, 1);
          pulseMat.opacity = (1 - cycle) * 0.85;
        }

        if (isFlying) {
          const t = Math.min(1, (performance.now() - flyStartMs) / flyDurationMs);
          const ease = t * t * (3 - 2 * t);
          camera.position.lerpVectors(_camStart, _camGoal, ease);
          if (controls) {
            controls.target.lerpVectors(_targetStart, _targetGoal, ease);
            camera.lookAt(controls.target);
          }
          if (t >= 1) {
            isFlying = false;
            setLandingState('fading');
            timeoutId = window.setTimeout(() => {
              if (!disposed) onLandAtSiteRef.current(selectedSiteRef.current);
            }, reducedMotion ? 10 : 340);
          }
        } else {
          // Slow physical rotation of the Moon under the fixed directional Sun when idle
          if (
            !pausedRef.current &&
            !reducedMotion &&
            !freeDriveActiveRef.current &&
            activePointers.size === 0
          ) {
            moonGroup.rotation.y += 0.018 * dt;
          }

          if (
            !pausedRef.current &&
            freeDriveActiveRef.current &&
            roverPlacedRef.current &&
            roverSpriteGroup
          ) {
            const k = keyInputRef.current;
            const tIn = touchInputRef.current;
            const drive =
              (k.forward || tIn.forward ? 1 : 0) -
              (k.backward || tIn.backward ? 1 : 0);
            const turn =
              (k.right || tIn.right ? 1 : 0) - (k.left || tIn.left ? 1 : 0);

            const camDist = followCameraRef.current
              ? followZoomDist
              : camera.position.length();
            const sens = settingsRef.current.sensitivity;
            const angSpeed = computeZoomScaledSpeed(camDist) * sens;
            const turnSpeed = 2.1 * sens;

            if (drive !== 0 || turn !== 0) {
              lunarAudio.setEngineActivity(drive !== 0 ? 0.85 : 0.45);
              const step = stepRoverQuaternion(
                roverQuat,
                drive,
                turn,
                angSpeed,
                turnSpeed,
                dt
              );
              totalDistanceKm += step.distanceKm;

              _roverUp.copy(_localUp).applyQuaternion(roverQuat).normalize();
              if (_roverUp.distanceTo(lastTrailUp) >= 0.0025) {
                appendTrailPoint(_roverUp);
              }
            } else {
              lunarAudio.setEngineActivity(0);
            }

            const altitude = Math.max(0.06, camDist - 1.0);

            if (followCameraRef.current && controls) {
              _roverUp
                .copy(_localUp)
                .applyQuaternion(roverQuat)
                .applyQuaternion(moonGroup.quaternion)
                .normalize();
              _roverFwd
                .copy(_localFwd)
                .applyQuaternion(roverQuat)
                .applyQuaternion(moonGroup.quaternion)
                .normalize();
              const closeBlend = Math.max(
                0,
                Math.min(1, 1 - (altitude - 0.08) / 1.4)
              );
              _desiredTarget.copy(_roverUp).multiplyScalar(closeBlend * 0.97);
              const tilt = 0.42 * closeBlend;
              _camOffsetDir
                .copy(_roverUp)
                .addScaledVector(_roverFwd, -tilt)
                .normalize();
              _desiredCamPos
                .copy(_roverUp)
                .addScaledVector(_camOffsetDir, altitude);

              if (_desiredCamPos.length() < MIN_CAM_DIST) {
                _desiredCamPos.setLength(MIN_CAM_DIST);
              }

              const dampAlpha = reducedMotion ? 1 : 1 - Math.exp(-7.5 * dt);
              controls.target.lerp(_desiredTarget, dampAlpha);
              camera.position.lerp(_desiredCamPos, dampAlpha);
              if (camera.position.length() < MIN_CAM_DIST) {
                camera.position.setLength(MIN_CAM_DIST);
              }
              camera.lookAt(controls.target);
            } else if (controls) {
              controls.target.lerp(
                _desiredTarget.set(0, 0, 0),
                reducedMotion ? 1 : 1 - Math.exp(-8 * dt)
              );
              controls.update();
              if (camera.position.length() < MIN_CAM_DIST) {
                camera.position.setLength(MIN_CAM_DIST);
              }
            }

            const nowMs = performance.now();
            if (nowMs - lastTelemetryPushMs > 80) {
              lastTelemetryPushMs = nowMs;
              const info = getLatLonFromQuaternion(roverQuat);
              const elevationMeters = sampleElevationMeters(
                loaded.heightsMeters,
                loaded.heightWidth,
                loaded.heightHeight,
                info.latDeg,
                info.lonDeg
              );
              setTelemetry({
                latDeg: info.latDeg,
                lonDeg: info.lonDeg,
                distanceKm: totalDistanceKm,
                elevationMeters,
              });
            }
          } else if (controls) {
            controls.target.lerp(
              _desiredTarget.set(0, 0, 0),
              reducedMotion ? 1 : 1 - Math.exp(-8 * dt)
            );
            controls.update();
            if (camera.position.length() < MIN_CAM_DIST) {
              camera.position.setLength(MIN_CAM_DIST);
            }
          }

          if (roverPlacedRef.current && roverSpriteGroup) {
            updateRoverSpriteVisual(elapsed);
          }
        }

        // Update 2D projected selected landing site coordinate label cleanly
        const labelEl = poleLabelRef.current;
        if (labelEl) {
          const site = selectedSiteRef.current;
          unitDirFromLatLon(site.latDeg, site.lonDeg, _siteDir);
          _poleWorld.copy(_siteDir).applyQuaternion(moonGroup.quaternion);
          _toCam.copy(camera.position).sub(_poleWorld).normalize();
          const facingCamera = _toCam.dot(_poleWorld) > -0.05;
          _poleNdc.copy(_poleWorld).project(camera);
          const cw = mount.clientWidth || window.innerWidth;
          const ch = mount.clientHeight || window.innerHeight;
          const sx = (_poleNdc.x * 0.5 + 0.5) * cw;
          const sy = (-_poleNdc.y * 0.5 + 0.5) * ch;
          if (
            facingCamera &&
            _poleNdc.z >= -1 &&
            _poleNdc.z <= 1 &&
            sx > 36 &&
            sx < cw - 36 &&
            sy > 52 &&
            sy < ch - 155
          ) {
            labelEl.style.opacity = '1';
            labelEl.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(sy + 14)}px, 0) translate(-50%, 0)`;
          } else {
            labelEl.style.opacity = '0';
          }
        }

        renderer.render(scene, camera);
        if (isSoftwareGl) {
          afterDraw(tick);
        } else {
          frameId = window.requestAnimationFrame(tick);
        }
      };

      tick();

      return () => {
        window.removeEventListener('resize', onResize);
        domEl.removeEventListener('pointerdown', onPointerDown);
        domEl.removeEventListener('pointermove', onPointerMove);
        domEl.removeEventListener('pointerup', onPointerUp);
        domEl.removeEventListener('pointercancel', onPointerCancel);
        domEl.removeEventListener('wheel', onWheel);
      };
    };

    let cleanupEvents: (() => void) | undefined;
    void init().then((fn) => {
      cleanupEvents = fn;
    });

    return () => {
      disposed = true;
      lunarAudio.setEngineActivity(0);
      abortCtrl.abort();
      cleanupEvents?.();
      if (frameId) window.cancelAnimationFrame(frameId);
      if (timeoutId) window.clearTimeout(timeoutId);
      controls?.dispose();
      starGeo?.dispose();
      starMat?.dispose();
      moonGeo?.dispose();
      moonMat?.dispose();
      depthMat?.dispose();
      colorTexture?.dispose();
      heightTexture?.dispose();
      normalTexture?.dispose();
      coreGeo?.dispose();
      coreMat?.dispose();
      ringGeo?.dispose();
      ringMat?.dispose();
      pulseGeo?.dispose();
      pulseMat?.dispose();
      trailGeo?.dispose();
      trailMat?.dispose();
      glowSpriteMat?.dispose();
      roverSpriteMat?.dispose();
      glowTexture?.dispose();
      roverSpriteTexture?.dispose();
      fallbackRoverTexture?.dispose();
      renderer?.dispose();
    };
  }, [reloadNonce]);

  const handleToggleFreeDrive = useCallback(() => {
    if (landingState !== 'idle' || loadStatus !== 'ready') return;
    if (!freeDriveActive) {
      setFreeDriveActive(true);
      setFollowCamera(true);
      if (!roverPlaced) {
        placeRoverCenterRef.current?.();
      }
    } else {
      setFreeDriveActive(false);
    }
  }, [landingState, loadStatus, freeDriveActive, roverPlaced]);

  const bindHoldButton = (dir: 'forward' | 'backward' | 'left' | 'right') => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      touchInputRef.current[dir] = true;
    },
    onPointerUp: () => {
      touchInputRef.current[dir] = false;
    },
    onPointerCancel: () => {
      touchInputRef.current[dir] = false;
    },
    onPointerLeave: () => {
      touchInputRef.current[dir] = false;
    },
  });

  // Factual Georgian mission briefing lines strictly derived from real loaded metadata
  const briefingLines = useMemo(() => {
    const lines: string[] = ['მისია: მთვარის სამხრეთ პოლუსი'];
    if (moonMeta) {
      lines.push(
        `მთვარის საშუალო რადიუსი: ${moonMeta.radiusKm} კმ · რელიეფი: ${moonMeta.product}.`
      );
      lines.push(
        `გლობალური სიმაღლის დიაპაზონი: ${moonMeta.minMeters} მ-დან +${moonMeta.maxMeters} მ-მდე.`
      );
      lines.push(
        'სიმაღლეების რუკა (2880×1440, 1 მ სიზუსტე) და ფერადი რუკა ცენტრირებულია 0° გრძედზე.'
      );
    }
    if (terrain) {
      const spanKm = ((terrain.size * terrain.cellMeters) / 1000).toFixed(2);
      lines.push(
        `სამხრეთ პოლუსის მისიის არეალი (90.0° ს.გ., 0.0°): ${spanKm} × ${spanKm} კმ (${terrain.cellMeters} მ გარჩევადობა).`
      );
    } else {
      lines.push('სამხრეთ პოლუსის სამიზნე წერტილი: 90.0° ს.გ., 0.0° გრძ.');
    }
    lines.push('დანიშნულება: მოძებნეთ უსაფრთხო გზა კრატერებისა და ციცაბო ფერდობების გვერდის ავლით.');
    return lines;
  }, [moonMeta, terrain]);

  const latLabel = `${Math.abs(telemetry.latDeg).toFixed(1)}° ${
    telemetry.latDeg >= 0 ? 'ჩ' : 'ს'
  }`;
  const lonLabel = `${Math.abs(telemetry.lonDeg).toFixed(1)}° ${
    telemetry.lonDeg >= 0 ? 'ა' : 'დ'
  }`;

  const siteLatLabel = `${Math.abs(selectedSite.latDeg).toFixed(2)}° ${
    selectedSite.latDeg >= 0 ? 'ჩ.გ.' : 'ს.გ.'
  }`;
  const siteLonLabel = `${Math.abs(selectedSite.lonDeg).toFixed(2)}° ${
    selectedSite.lonDeg >= 0 ? 'ა.გ.' : 'დ.გ.'
  }`;
  const siteInSite5m =
    selectedSite.presetId === 'site01-5m' ||
    (Math.abs(selectedSite.latDeg - SITE01_CENTER.latDeg) < 0.25 &&
      Math.abs(selectedSite.lonDeg - SITE01_CENTER.lonDeg) < 12);
  const siteInSouthPole = isInsideSouthPoleZone(
    selectedSite.latDeg,
    selectedSite.lonDeg,
    terrain,
    moonMeta?.radiusKm ?? 1737.4
  );

  return (
    <section
      className={`relative w-full flex-1 min-h-0 bg-[#020308] overflow-hidden transition-opacity duration-300 ${
        landingState === 'fading' ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* Isolated WebGL canvas container with restrained cinematic color grade */}
      <div
        ref={mountRef}
        aria-label="მთვარის 3D გლობუსი"
        className={`absolute inset-0 w-full h-full ${
          settings.quality !== 'low' ? 'lunar-grade' : ''
        } ${
          freeDriveActive
            ? 'cursor-crosshair'
            : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* Restrained lens vignette + optional subtle film grain (disabled on low quality) */}
      {settings.quality !== 'low' && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-5 lunar-lens-vignette"
          />
          {settings.quality === 'high' && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-5 lunar-film-grain mix-blend-overlay"
            />
          )}
        </>
      )}

      {/* Selected landing site projected coordinate label */}
      <div
        ref={poleLabelRef}
        style={{ opacity: 0 }}
        className="pointer-events-none absolute top-0 left-0 z-10 px-2 py-1 bg-[#05070D]/90 border border-[#F2A541]/60 text-[11px] text-[#E8EEF5] whitespace-nowrap transition-opacity duration-150"
      >
        <span className="text-[#F2A541] font-medium">{selectedSite.label}</span>{' '}
        <span className="font-mono tabular-nums text-[#E8EEF5]">
          {siteLatLabel}, {siteLonLabel}
        </span>
      </div>

      {/* Loading progress indicator */}
      {loadStatus === 'loading' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center px-4 bg-[#020308]">
          <div className="max-w-sm w-full border border-[#8C8A86]/35 bg-[#05070D] p-5 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#E8EEF5]">{loadProgress.stage}</span>
              <span className="font-mono tabular-nums text-[#F2A541]">
                {loadProgress.percent}%
              </span>
            </div>
            <div className="w-full h-1.5 bg-[#8C8A86]/25 overflow-hidden">
              <div
                className="h-full bg-[#F2A541] transition-all duration-150"
                style={{ width: `${Math.max(4, loadProgress.percent)}%` }}
              />
            </div>
            <p className="text-[11px] text-[#8C8A86]">
              იტვირთება NASA LRO LOLA სიმაღლეები და ფერადი რუკა...
            </p>
          </div>
        </div>
      )}

      {/* Missing / invalid data error state (never invents fallback moon data) */}
      {loadStatus === 'error' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center px-4 bg-[#020308]">
          <div className="max-w-md w-full border border-[#E5533D]/55 bg-[#05070D] p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="w-5 h-5 text-[#E5533D] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <h2 className="text-base font-semibold text-[#E8EEF5] mb-1">
                  მთვარის 3D მონაცემები ვერ ჩაიტვირთა
                </h2>
                <p className="text-sm text-[#E8EEF5]/90 leading-relaxed">
                  {loadError}
                </p>
              </div>
            </div>
            <div className="text-xs text-[#8C8A86] space-y-1 border-t border-[#8C8A86]/20 pt-3">
              <p>საჭირო ფაილები საქაღალდეში public/data/:</p>
              <p className="text-[#E8EEF5] font-mono">
                moon_meta.json · moon_color.jpg · moon_heights.png
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>ხელახლა ცდა</span>
              </button>
              <button
                type="button"
                onClick={() => onLandAtSiteRef.current(selectedSite)}
                className="inline-flex items-center gap-2 px-4 py-2 border border-[#8C8A86]/45 text-xs text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm transition-colors cursor-pointer"
              >
                <span>მისიაზე გადასვლა</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3-second fade from pure black */}
      {loadStatus === 'ready' && introPhase === 'fade' && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 z-25 bg-black transition-opacity duration-[3000ms] ease-out ${
            fadeVeilOpaque ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Skippable Georgian Mission-Briefing Text Crawl */}
      {loadStatus === 'ready' && introPhase === 'briefing' && (
        <div
          role="region"
          aria-label="მისიის ბრიფინგი"
          className="pointer-events-none absolute inset-x-3 bottom-[228px] sm:bottom-[155px] z-20 flex justify-center"
        >
          <div className="pointer-events-auto w-[min(94vw,560px)] bg-[#05070D]/88 border border-[#8C8A86]/35 px-4 py-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-3 border-b border-[#8C8A86]/20 pb-2">
              <span className="text-xs font-semibold text-[#F2A541]">
                მისიის ბრიფინგი
              </span>
              <button
                type="button"
                onClick={skipIntro}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-[#8C8A86]/40 text-xs text-[#E8EEF5] hover:border-[#F2A541] hover:text-[#F2A541] rounded-sm transition-colors cursor-pointer"
              >
                <span>გამოტოვება</span>
                <FastForward className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>

            <div className="h-24 sm:h-28 overflow-hidden relative [mask-image:linear-gradient(to_bottom,transparent,black_18%,black_82%,transparent)]">
              <div className="lunar-briefing-crawl space-y-2 text-xs sm:text-sm text-[#E8EEF5]/95 leading-relaxed">
                {briefingLines.map((line, i) => (
                  <p key={i} className={i === 0 ? 'font-semibold text-[#E8EEF5]' : ''}>
                    {line}
                  </p>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Top HUD: Left mode/meta, Right + / - / Reset camera buttons */}
      {loadStatus === 'ready' && (
        <div className="pointer-events-none absolute top-3 left-3 right-3 z-15 flex items-start justify-between gap-2">
          <div className="pointer-events-auto flex-1 min-w-0 bg-[#05070D]/86 border border-[#8C8A86]/30 px-3 sm:px-3.5 py-2 sm:py-2.5 max-w-[360px]">
            {freeDriveActive ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h1 className="text-sm sm:text-base font-semibold text-[#E8EEF5] truncate">
                    თავისუფალი ტარება
                  </h1>
                  <span className="text-[11px] text-[#5FD0C5] shrink-0">3D გლობუსი</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#E8EEF5]">
                  <span>
                    განედი:{' '}
                    <span className="font-mono tabular-nums">{latLabel}</span>
                  </span>
                  <span>
                    გრძედი:{' '}
                    <span className="font-mono tabular-nums">{lonLabel}</span>
                  </span>
                  <span>
                    მანძილი:{' '}
                    <span className="font-mono tabular-nums">
                      {formatDistanceValue(telemetry.distanceKm, settings.units, 1)}
                    </span>{' '}
                    <span className="text-[#8C8A86]">
                      {getDistanceUnitLabel(settings.units)}
                    </span>
                  </span>
                  <span>
                    სიმაღლე:{' '}
                    <span className="font-mono tabular-nums">
                      {formatElevationValue(telemetry.elevationMeters, settings.units, 0)}
                    </span>{' '}
                    <span className="text-[#8C8A86]">
                      {getElevationUnitLabel(settings.units)}
                    </span>
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <h1 className="text-sm sm:text-base font-semibold text-[#E8EEF5] truncate">
                  {selectedSite.label}
                </h1>
                <p className="text-[11px] text-[#E8EEF5]/90 font-mono tabular-nums">
                  {siteLatLabel} · {siteLonLabel}
                  {selectedElevationMeters !== null && (
                    <>
                      {' '}·{' '}
                      {formatElevationValue(selectedElevationMeters, settings.units, 0)}{' '}
                      <span className="font-sans text-[#8C8A86]">
                        {getElevationUnitLabel(settings.units)}
                      </span>
                    </>
                  )}
                </p>
                <p className="text-[11px] text-[#8C8A86] truncate">
                  {siteInSite5m
                    ? '5 მ რუკა; პიქსელების ~90% ინტერპოლირებულია'
                    : siteInSouthPole
                      ? 'ზონა: 80 მ რეალური LOLA · დააწექით გლობუსს წერტილის შესაცვლელად'
                      : 'ზონა: LOLA 16-ბიტიანი · დააწექით გლობუსს ნებისმიერ ადგილას'}
                </p>
              </div>
            )}
          </div>

          <div className="pointer-events-auto shrink-0 flex items-center border border-[#8C8A86]/35 bg-[#05070D]/90">
            <button
              type="button"
              disabled={landingState !== 'idle'}
              onClick={() => zoomStepRef.current?.(0.78)}
              aria-label="მთვარის გადიდება"
              title="გადიდება"
              className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center text-[#E8EEF5] hover:bg-white/10 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={landingState !== 'idle'}
              onClick={() => zoomStepRef.current?.(1.28)}
              aria-label="მთვარის დაშორება"
              title="დაშორება"
              className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center border-l border-[#8C8A86]/25 text-[#E8EEF5] hover:bg-white/10 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={landingState !== 'idle'}
              onClick={() => resetViewRef.current?.()}
              aria-label="ხედის განულება"
              title="ხედის განულება"
              className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center border-l border-[#8C8A86]/25 text-[#8C8A86] hover:text-[#E8EEF5] hover:bg-white/10 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Bottom Dock + Footer Credit */}
      {loadStatus === 'ready' && (
        <div className="pointer-events-none absolute bottom-2 left-2 right-2 z-15 flex flex-col items-center gap-1.5">
          <div className="pointer-events-auto w-[min(100%,620px)] bg-[#05070D]/90 border border-[#8C8A86]/35 px-3 sm:px-4 py-2.5 space-y-2.5">
            {/* Sun angle slider for reading crater shadows and terrain relief */}
            <div className="flex items-center gap-3">
              <label
                htmlFor="sun-angle-slider"
                className="inline-flex items-center gap-1.5 text-xs text-[#E8EEF5] whitespace-nowrap shrink-0"
              >
                <Sun className="w-3.5 h-3.5 text-[#F2A541]" aria-hidden="true" />
                <span>მზის კუთხე</span>
              </label>
              <input
                id="sun-angle-slider"
                type="range"
                min={2}
                max={80}
                step={1}
                disabled={landingState !== 'idle'}
                value={sunAngleDeg}
                onChange={(e) => setSunAngleDeg(Number(e.target.value))}
                className="lunar-slider flex-1 min-w-0"
              />
              <span className="font-mono tabular-nums text-xs text-[#E8EEF5] w-9 text-right shrink-0">
                {sunAngleDeg}°
              </span>
            </div>

            {freeDriveActive && roverPlaced && (
              <div className="w-full flex flex-col sm:flex-row items-center justify-between gap-2.5 pt-2 border-t border-[#8C8A86]/20">
                <div className="flex items-center gap-1.5" role="group" aria-label="როვერის მართვა">
                  <button
                    type="button"
                    aria-label="მარცხნივ მოხვევა"
                    className="h-10 min-w-[44px] px-2 flex items-center justify-center border border-[#8C8A86]/40 bg-[#05070D] text-[#E8EEF5] hover:border-[#E8EEF5] active:bg-white/15 rounded-sm select-none touch-none cursor-pointer"
                    {...bindHoldButton('left')}
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="წინ სვლა"
                    className="h-10 min-w-[44px] px-2 flex items-center justify-center border border-[#8C8A86]/40 bg-[#05070D] text-[#E8EEF5] hover:border-[#E8EEF5] active:bg-white/15 rounded-sm select-none touch-none cursor-pointer"
                    {...bindHoldButton('forward')}
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="უკან სვლა"
                    className="h-10 min-w-[44px] px-2 flex items-center justify-center border border-[#8C8A86]/40 bg-[#05070D] text-[#E8EEF5] hover:border-[#E8EEF5] active:bg-white/15 rounded-sm select-none touch-none cursor-pointer"
                    {...bindHoldButton('backward')}
                  >
                    <ArrowDown className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="მარჯვნივ მოხვევა"
                    className="h-10 min-w-[44px] px-2 flex items-center justify-center border border-[#8C8A86]/40 bg-[#05070D] text-[#E8EEF5] hover:border-[#E8EEF5] active:bg-white/15 rounded-sm select-none touch-none cursor-pointer"
                    {...bindHoldButton('right')}
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFollowCamera((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border rounded-sm transition-colors cursor-pointer ${
                      followCamera
                        ? 'border-[#5FD0C5]/65 text-[#5FD0C5]'
                        : 'border-[#8C8A86]/35 text-[#8C8A86] hover:text-[#E8EEF5]'
                    }`}
                  >
                    {followCamera ? (
                      <Video className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <VideoOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>{followCamera ? 'მიყოლა: ჩართ.' : 'მიყოლა: გამორთ.'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => placeRoverCenterRef.current?.()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border border-[#8C8A86]/35 text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm transition-colors cursor-pointer"
                  >
                    <Crosshair className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>ცენტრში დასმა</span>
                  </button>
                </div>
              </div>
            )}

            {!freeDriveActive && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#8C8A86]/20">
                {LANDING_PRESETS.map((preset) => {
                  const isActive =
                    Math.abs(preset.latDeg - selectedSite.latDeg) < 0.05 &&
                    Math.abs(preset.lonDeg - selectedSite.lonDeg) < 0.05;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={landingState !== 'idle'}
                      onClick={() => {
                        const site: LandingSite = {
                          latDeg: preset.latDeg,
                          lonDeg: preset.lonDeg,
                          label: preset.label,
                          presetId: preset.id,
                        };
                        onSelectSite(site);
                        focusSiteRef.current?.(site);
                      }}
                      className={`px-2.5 py-1 text-[11px] border rounded-sm transition-colors cursor-pointer disabled:opacity-40 ${
                        isActive
                          ? 'border-[#F2A541] bg-[#F2A541]/15 text-[#F2A541] font-medium'
                          : 'border-[#8C8A86]/35 text-[#8C8A86] hover:text-[#E8EEF5] hover:border-[#E8EEF5]/60'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1 border-t border-[#8C8A86]/20">
              <button
                type="button"
                disabled={landingState !== 'idle'}
                onClick={() => {
                  if (introPhase !== 'done') skipIntro();
                  handleToggleFreeDrive();
                }}
                className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium border rounded-sm transition-colors cursor-pointer disabled:opacity-45 ${
                  freeDriveActive
                    ? 'border-[#5FD0C5] bg-[#5FD0C5]/12 text-[#5FD0C5]'
                    : 'border-[#8C8A86]/45 text-[#E8EEF5] hover:border-[#E8EEF5]'
                }`}
              >
                <Car className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>როვერის ტარება</span>
              </button>

              <button
                type="button"
                disabled={landingState !== 'idle'}
                onClick={() => {
                  if (introPhase !== 'done') skipIntro();
                  triggerLandingRef.current?.();
                }}
                className="inline-flex items-center justify-center gap-2 px-5 py-2 bg-[#F2A541] text-[#05070D] text-xs sm:text-sm font-semibold rounded-sm hover:bg-[#F2A541]/90 disabled:opacity-45 transition-colors cursor-pointer"
              >
                <span>დაშვება</span>
                <ArrowDown className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>

              <button
                type="button"
                disabled={landingState !== 'idle'}
                onClick={onOpenSources}
                className="inline-flex items-center justify-center px-3 py-2 border border-[#8C8A86]/35 text-xs text-[#8C8A86] hover:text-[#E8EEF5] hover:border-[#E8EEF5] disabled:opacity-45 rounded-sm transition-colors cursor-pointer"
              >
                წყაროები
              </button>
            </div>
          </div>

          <footer className="pointer-events-auto text-[11px] text-[#8C8A86] text-center px-2 py-0.5 bg-[#020308]/80">
            მონაცემები: NASA LRO LOLA; ფერადი რუკა: NASA SVS CGI Moon Kit
          </footer>
        </div>
      )}
    </section>
  );
}

export default IntroMoonScreen;
