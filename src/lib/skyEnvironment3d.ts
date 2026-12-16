import * as THREE from 'three';
import {
  CALIBRATION_STARS,
  type SkyEphemeris,
  type Vec3,
} from './astronomySky.ts';
import type { SkySettingsState } from '../types/sky.ts';

export interface SkyOverlayLabel {
  id: string;
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  visible: boolean;
  kind: 'earth' | 'planet' | 'debug';
  colorHex?: string;
}

export interface SkyUpdateParams {
  camera: THREE.PerspectiveCamera;
  viewportWidth: number;
  viewportHeight: number;
  pixelRatio: number;
  ephemeris: SkyEphemeris;
  skySettings: SkySettingsState;
  /** Transforms Moon-fixed / base frame -> World scene frame (used on Globe when Moon rotates). */
  worldFromBaseQuat?: THREE.Quaternion;
  /** Optional World-space unit vector toward the Sun (used when manual Sun slider overrides ephemeris). */
  sunDirWorldOverride?: THREE.Vector3;
  /** Optional direct occlusion factor [0..1] where 1 = fully occluded (turns off glare & hides labels). */
  sunOccluded?: boolean;
  /** Optional test whether a world-space unit ray is blocked by Moon globe or terrain horizon. */
  isDirOccluded?: (dirWorld: THREE.Vector3) => boolean;
}

export interface SpaceSkyEnvironment {
  group: THREE.Group;
  update: (params: SkyUpdateParams) => SkyOverlayLabel[];
  dispose: () => void;
}

const DEG2RAD = Math.PI / 180;
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vSun = new THREE.Vector3();
const _vEarth = new THREE.Vector3();
const _vEarthSun = new THREE.Vector3();
const _camFwd = new THREE.Vector3();
const _ndc = new THREE.Vector3();
const _invQuat = new THREE.Quaternion();
const _rotMat4 = new THREE.Matrix4();
const _rotMat3 = new THREE.Matrix3();
const _baseEqjMat3 = new THREE.Matrix3();

function createProceduralEarthTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Deep oceanic gradient base
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0.0, '#dce8f7');
    bg.addColorStop(0.11, '#1a497f');
    bg.addColorStop(0.5, '#133e73');
    bg.addColorStop(0.89, '#1a497f');
    bg.addColorStop(1.0, '#e3eef9');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Deterministic procedural landmasses (illustrative marble continents)
    const landBlobs: Array<[number, number, number, number, string]> = [
      [118, 92, 34, 48, '#3f6e4b'],
      [148, 158, 22, 36, '#48744f'],
      [268, 86, 46, 34, '#4c764e'],
      [272, 136, 26, 42, '#6f7349'],
      [348, 92, 58, 42, '#4f7a52'],
      [396, 174, 24, 18, '#7a684a'],
      [205, 42, 24, 15, '#c8d8e6'],
    ];
    for (const [cx, cy, rx, ry, col] of landBlobs) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0.25, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft swirling white atmospheric cloud bands
    ctx.fillStyle = 'rgba(242, 247, 255, 0.42)';
    for (let i = 0; i < 42; i++) {
      const t = i * 1.37;
      const cx = ((Math.sin(t * 2.13) * 0.5 + 0.5) * w) % w;
      const cy = 24 + ((Math.cos(t * 1.71) * 0.5 + 0.5) * (h - 48));
      const rx = 22 + (i % 5) * 11;
      const ry = 4 + (i % 3) * 3;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, Math.sin(t) * 0.28, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

async function fetchAndVerifyStarmap(
  url: string,
  signal: AbortSignal
): Promise<THREE.Texture> {
  const resp = await fetch(url, { cache: 'force-cache', signal });
  if (!resp.ok) {
    throw new Error(`ვარსკვლავების რუკა (${url}) ვერ ჩაიტვირთა (HTTP ${resp.status}).`);
  }
  const ctype = resp.headers.get('content-type') || '';
  if (!ctype.startsWith('image/')) {
    throw new Error(`ფაილი ${url} არ არის გამოსახულების ფორმატში.`);
  }
  const blob = await resp.blob();
  const objUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`ფაილის დეკოდირება ვერ მოხერხდა: ${url}`));
      el.src = objUrl;
    });
    if (img.naturalWidth < 64 || img.naturalHeight < 32) {
      throw new Error(`ვარსკვლავების რუკას (${url}) არასწორი ზომა აქვს.`);
    }
    const tex = new THREE.Texture(img);
    // starmapUvFromEqj puts v=1 at Dec +90 deg (top row), which matches WebGL flipY = true
    tex.flipY = true;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

export function createSpaceSkyEnvironment(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  options: {
    mode: 'globe' | 'local';
    skyDistance: number;
    onStarmapError?: (msg: string) => void;
  }
): SpaceSkyEnvironment {
  const { mode, skyDistance, onStarmapError } = options;
  const group = new THREE.Group();
  group.name = 'SpaceSkyEnvironment';
  scene.add(group);

  let disposed = false;
  const abortCtrl = new AbortController();

  // 1. INFINITE STARMAP SKY SPHERE (1 draw call, NASA SVS Deep Star Maps 2020 J2000)
  const skyUniforms = {
    uStarMap: { value: null as THREE.Texture | null },
    uHasStarMap: { value: 0.0 },
    uMilkyWayBrightness: { value: 1.0 },
    uExposure: { value: 1.08 },
    uEqjFromScene: { value: new THREE.Matrix3() },
  };

  const skyGeo = new THREE.SphereGeometry(skyDistance, 40, 28);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDirScene;
      void main() {
        vDirScene = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uStarMap;
      uniform float uHasStarMap;
      uniform float uMilkyWayBrightness;
      uniform float uExposure;
      uniform mat3 uEqjFromScene;
      varying vec3 vDirScene;

      const float TWO_PI = 6.283185307179586;
      const float PI = 3.141592653589793;

      void main() {
        if (uHasStarMap < 0.5) {
          gl_FragColor = vec4(0.004, 0.006, 0.015, 1.0);
          return;
        }
        vec3 eqj = normalize(uEqjFromScene * normalize(vDirScene));
        float ra = atan(eqj.y, eqj.x);
        float raAlt = atan(-eqj.y, -eqj.x);
        float dec = asin(clamp(eqj.z, -1.0, 1.0));

        float uA = fract(0.5 - ra / TWO_PI);
        float uB = fract(0.5 - raAlt / TWO_PI);
        float v = clamp(0.5 + dec / PI, 0.0, 1.0);

        vec2 dA_x = dFdx(vec2(uA, v));
        vec2 dA_y = dFdy(vec2(uA, v));
        vec2 dB_x = dFdx(vec2(uB, v));
        vec2 dB_y = dFdy(vec2(uB, v));
        vec2 ddx = abs(dA_x.x) < 0.25 ? dA_x : dB_x;
        vec2 ddy = abs(dA_y.x) < 0.25 ? dA_y : dB_y;

        vec3 baseLinear = texture2DGradEXT(uStarMap, vec2(uA, v), ddx, ddy).rgb;

        // Subtle bright-star halo bloom (no twinkle in vacuum)
        float stepU = 0.00055;
        float stepV = 0.0011;
        vec3 b1 = texture2DGradEXT(uStarMap, vec2(fract(uA + stepU), v), ddx, ddy).rgb;
        vec3 b2 = texture2DGradEXT(uStarMap, vec2(fract(uA - stepU), v), ddx, ddy).rgb;
        vec3 b3 = texture2DGradEXT(uStarMap, vec2(uA, min(1.0, v + stepV)), ddx, ddy).rgb;
        vec3 b4 = texture2DGradEXT(uStarMap, vec2(uA, max(0.0, v - stepV)), ddx, ddy).rgb;
        vec3 avgNbr = (b1 + b2 + b3 + b4) * 0.25;
        float starPeak = max(max(avgNbr.r, avgNbr.g), avgNbr.b);
        vec3 halo = avgNbr * smoothstep(0.42, 0.94, starPeak) * 0.38;

        float luma = dot(baseLinear, vec3(0.299, 0.587, 0.114));
        float brightStarMask = smoothstep(0.52, 0.95, luma);
        float bandScale = mix(uMilkyWayBrightness, max(0.78, uMilkyWayBrightness * 0.45 + 0.55), brightStarMask);

        vec3 col = (baseLinear * bandScale + halo) * uExposure;
        col = max(col, vec3(0.0025, 0.004, 0.01));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -1000;
  group.add(skyMesh);

  let loadedStarTexture: THREE.Texture | null = null;
  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  void Promise.all([
    fetch('/data/starmap_meta.json', { cache: 'force-cache', signal: abortCtrl.signal }).then(
      (r) => {
        if (!r.ok) {
          throw new Error(`starmap_meta.json ვერ ჩაიტვირთა (HTTP ${r.status}).`);
        }
        return r.json();
      }
    ),
    fetchAndVerifyStarmap('/data/starmap.jpg', abortCtrl.signal),
  ])
    .then(([, tex]) => {
      if (disposed) {
        tex.dispose();
        return;
      }
      tex.anisotropy = maxAniso;
      loadedStarTexture = tex;
      skyUniforms.uStarMap.value = tex;
      skyUniforms.uHasStarMap.value = 1.0;
    })
    .catch((err) => {
      if (disposed || (err as Error)?.name === 'AbortError') return;
      onStarmapError?.(
        err instanceof Error
          ? err.message
          : 'NASA SVS ვარსკვლავების რუკა (/data/starmap.jpg) ვერ ჩაიტვირთა.'
      );
    });

  // 2. SUN DISC (~0.53 deg angular diameter) + RESTRAINED LENS GLARE
  const sunQuadGeo = new THREE.PlaneGeometry(2, 2);
  const sunQuadMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv * 2.0 - 1.0) * 1.45;
        float r = length(p);
        if (r > 1.45) discard;
        // Exact photosphere edge at r = 1.0 with slight limb darkening + crisp aureole
        float disc = 1.0 - smoothstep(0.92, 1.03, r);
        float limb = mix(0.86, 1.0, sqrt(max(0.0, 1.0 - min(1.0, r * r))));
        float corona = exp(-max(0.0, r - 0.94) * 7.5) * 0.42;
        float intensity = disc * limb * 2.8 + corona;
        vec3 col = mix(vec3(1.0, 0.89, 0.72), vec3(1.0, 0.99, 0.96), disc);
        float alpha = clamp(disc + corona, 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col * intensity, alpha);
      }
    `,
  });
  const sunDiscMesh = new THREE.Mesh(sunQuadGeo, sunQuadMat);
  sunDiscMesh.frustumCulled = false;
  sunDiscMesh.renderOrder = -990;
  group.add(sunDiscMesh);

  const sunGlareUniforms = {
    uOpacity: { value: 0.0 },
  };
  const sunGlareGeo = new THREE.PlaneGeometry(2, 2);
  const sunGlareMat = new THREE.ShaderMaterial({
    uniforms: sunGlareUniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        if (uOpacity <= 0.005) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float core = exp(-r * 6.5) * 0.34;
        float halo = exp(-r * 2.4) * 0.09;
        // Subtle 6-point optical diffraction spikes
        float a1 = atan(p.y, p.x);
        float spikes = pow(abs(cos(a1 * 3.0)), 18.0) * exp(-r * 3.8) * 0.14;
        float anamorphic = exp(-abs(p.y) * 28.0) * exp(-abs(p.x) * 3.2) * 0.11;
        float g = (core + halo + spikes + anamorphic) * uOpacity;
        vec3 col = vec3(1.0, 0.93, 0.80) * g;
        gl_FragColor = vec4(col, g);
      }
    `,
  });
  const sunGlareMesh = new THREE.Mesh(sunGlareGeo, sunGlareMat);
  sunGlareMesh.frustumCulled = false;
  sunGlareMesh.renderOrder = 20;
  group.add(sunGlareMesh);

  // 3. EARTH SPHERE (~1.9 deg angular size, real phase from astronomy-engine)
  const earthTexture = createProceduralEarthTexture();
  earthTexture.anisotropy = maxAniso;
  const earthUniforms = {
    uEarthMap: { value: earthTexture },
    uSunDirScene: { value: new THREE.Vector3(0, 0, 1) },
  };
  const earthGeo = new THREE.SphereGeometry(1, 32, 24);
  const earthMat = new THREE.ShaderMaterial({
    uniforms: earthUniforms,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalWorld;
      varying vec3 vViewDirWorld;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        vViewDirWorld = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uEarthMap;
      uniform vec3 uSunDirScene;
      varying vec2 vUv;
      varying vec3 vNormalWorld;
      varying vec3 vViewDirWorld;
      void main() {
        vec3 N = normalize(vNormalWorld);
        vec3 L = normalize(uSunDirScene);
        vec3 V = normalize(vViewDirWorld);
        vec3 albedo = texture2D(uEarthMap, vUv).rgb;
        float ndl = dot(N, L);
        float dayFactor = smoothstep(-0.08, 0.28, ndl);
        float limbFresnel = pow(1.0 - max(0.0, dot(N, V)), 3.2);
        vec3 atmoRim = vec3(0.45, 0.72, 1.0) * limbFresnel * smoothstep(-0.12, 0.35, ndl) * 0.75;
        vec3 dayCol = albedo * (0.2 + 1.35 * max(0.0, ndl)) + atmoRim;
        vec3 nightCol = vec3(0.008, 0.012, 0.024);
        vec3 col = mix(nightCol, dayCol, dayFactor);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const earthMesh = new THREE.Mesh(earthGeo, earthMat);
  earthMesh.frustumCulled = false;
  earthMesh.renderOrder = -980;
  earthMesh.rotation.y = 1.1;
  earthMesh.rotation.z = 0.25;
  group.add(earthMesh);

  // 4. VISIBLE PLANETS (Mercury-Saturn, 1 Points draw call)
  const PLANET_COUNT = 5;
  const planetPos = new Float32Array(PLANET_COUNT * 3);
  const planetCol = new Float32Array(PLANET_COUNT * 3);
  const planetSize = new Float32Array(PLANET_COUNT);
  const planetGeo = new THREE.BufferGeometry();
  planetGeo.setAttribute('position', new THREE.BufferAttribute(planetPos, 3));
  planetGeo.setAttribute('aColor', new THREE.BufferAttribute(planetCol, 3));
  planetGeo.setAttribute('aSize', new THREE.BufferAttribute(planetSize, 1));

  const planetUniforms = {
    uPixelRatio: { value: 1.0 },
  };
  const planetMat = new THREE.ShaderMaterial({
    uniforms: planetUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      uniform float uPixelRatio;
      varying vec3 vColor;
      void main() {
        vColor = aColor;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize * uPixelRatio, 3.0, 18.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord - vec2(0.5);
        float r = length(d) * 2.0;
        if (r > 1.0) discard;
        float core = 1.0 - smoothstep(0.18, 0.56, r);
        float halo = exp(-r * 3.0) * 0.5;
        float alpha = clamp(core + halo, 0.0, 1.0);
        gl_FragColor = vec4(vColor * (1.25 * core + 0.7 * halo), alpha);
      }
    `,
  });
  const planetPoints = new THREE.Points(planetGeo, planetMat);
  planetPoints.frustumCulled = false;
  planetPoints.renderOrder = -975;
  group.add(planetPoints);

  // 5. DEBUG CALIBRATION STAR MARKERS (Sirius, Polaris, Orion Belt; hidden by default)
  const debugCount = CALIBRATION_STARS.length;
  const debugPos = new Float32Array(debugCount * 3);
  const debugGeo = new THREE.BufferGeometry();
  debugGeo.setAttribute('position', new THREE.BufferAttribute(debugPos, 3));
  const debugUniforms = {
    uPixelRatio: { value: 1.0 },
  };
  const debugMat = new THREE.ShaderMaterial({
    uniforms: debugUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uPixelRatio;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = 26.0 * uPixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      void main() {
        vec2 d = (gl_PointCoord - vec2(0.5)) * 2.0;
        float r = length(d);
        float ring = smoothstep(0.60, 0.68, r) * (1.0 - smoothstep(0.84, 0.92, r));
        float crossH = step(abs(d.y), 0.08) * step(0.32, abs(d.x)) * step(abs(d.x), 0.92);
        float crossV = step(abs(d.x), 0.08) * step(0.32, abs(d.y)) * step(abs(d.y), 0.92);
        float alpha = clamp(ring + (crossH + crossV) * 0.85, 0.0, 1.0);
        if (alpha < 0.05) discard;
        gl_FragColor = vec4(0.95, 0.65, 0.25, alpha);
      }
    `,
  });
  const debugPoints = new THREE.Points(debugGeo, debugMat);
  debugPoints.frustumCulled = false;
  debugPoints.visible = false;
  debugPoints.renderOrder = -970;
  group.add(debugPoints);

  const tmpColor = new THREE.Color();

  const update = (params: SkyUpdateParams): SkyOverlayLabel[] => {
    const {
      camera,
      viewportWidth,
      viewportHeight,
      pixelRatio,
      ephemeris,
      skySettings,
      worldFromBaseQuat,
      sunDirWorldOverride,
      sunOccluded,
      isDirOccluded,
    } = params;

    // Anchor sky sphere & celestial shells to camera so sky appears at infinity
    group.position.copy(camera.position);

    // Update starmap orientation: uEqjFromScene = eqjFromBase * inv(worldFromBaseQuat)
    const baseArr =
      mode === 'globe' ? ephemeris.eqjFromMoonMat3 : ephemeris.eqjFromLocalMat3;
    _baseEqjMat3.fromArray(baseArr);
    if (worldFromBaseQuat) {
      _invQuat.copy(worldFromBaseQuat).invert();
      _rotMat4.makeRotationFromQuaternion(_invQuat);
      _rotMat3.setFromMatrix4(_rotMat4);
      skyUniforms.uEqjFromScene.value.multiplyMatrices(_baseEqjMat3, _rotMat3);
    } else {
      skyUniforms.uEqjFromScene.value.copy(_baseEqjMat3);
    }
    skyUniforms.uMilkyWayBrightness.value = skySettings.milkyWayBrightness;
    planetUniforms.uPixelRatio.value = pixelRatio;
    debugUniforms.uPixelRatio.value = pixelRatio;

    const toSceneVec = (baseVec: Vec3, out: THREE.Vector3): THREE.Vector3 => {
      out.set(baseVec.x, baseVec.y, baseVec.z);
      if (worldFromBaseQuat) {
        out.applyQuaternion(worldFromBaseQuat);
      }
      return out.normalize();
    };

    // Position Sun Disc & Lens Glare
    if (sunDirWorldOverride) {
      _vSun.copy(sunDirWorldOverride).normalize();
    } else {
      toSceneVec(
        mode === 'globe' ? ephemeris.sun.dirMoon : ephemeris.sun.dirLocal,
        _vSun
      );
    }
    const rSun = skyDistance * 0.94;
    const sunRadius =
      rSun * Math.tan((ephemeris.sun.angularDiameterDeg * DEG2RAD) / 2);
    const sunQuadHalf = sunRadius * 1.45;
    sunDiscMesh.position.copy(_vSun).multiplyScalar(rSun);
    sunDiscMesh.quaternion.copy(camera.quaternion);
    sunDiscMesh.scale.set(sunQuadHalf, sunQuadHalf, 1);

    // Subtle lens glare ONLY when Sun is in frame AND not occluded
    camera.getWorldDirection(_camFwd);
    const sunInFront = _vSun.dot(_camFwd);
    _ndc.copy(camera.position).add(_vSun).project(camera);
    const edgeMargin = Math.max(Math.abs(_ndc.x), Math.abs(_ndc.y));
    const inFrustum =
      sunInFront > 0.25 && _ndc.z < 1.0 && edgeMargin < 1.05
        ? Math.max(0, Math.min(1, (1.05 - edgeMargin) / 0.35))
        : 0;
    const occludedByWorld =
      sunOccluded === true || (isDirOccluded ? isDirOccluded(_vSun) : false);
    const glareOpacity = occludedByWorld ? 0 : inFrustum * 0.72;
    sunGlareMesh.visible = glareOpacity > 0.01;
    sunGlareMesh.position.copy(_vSun).multiplyScalar(rSun * 0.995);
    sunGlareMesh.quaternion.copy(camera.quaternion);
    const glareScale = sunRadius * 18;
    sunGlareMesh.scale.set(glareScale, glareScale, 1);
    sunGlareUniforms.uOpacity.value = glareOpacity;

    const overlays: SkyOverlayLabel[] = [];
    const projectDir = (
      dirWorld: THREE.Vector3,
      checkOccluded: boolean
    ): { x: number; y: number; visible: boolean } => {
      if (dirWorld.dot(_camFwd) <= 0.12) {
        return { x: 0, y: 0, visible: false };
      }
      if (checkOccluded && isDirOccluded && isDirOccluded(dirWorld)) {
        return { x: 0, y: 0, visible: false };
      }
      _ndc.copy(camera.position).addScaledVector(dirWorld, skyDistance * 0.9).project(camera);
      if (_ndc.z < -1 || _ndc.z > 1) {
        return { x: 0, y: 0, visible: false };
      }
      const x = (_ndc.x * 0.5 + 0.5) * viewportWidth;
      const y = (-_ndc.y * 0.5 + 0.5) * viewportHeight;
      const visible =
        x > 24 && x < viewportWidth - 24 && y > 40 && y < viewportHeight - 36;
      return { x, y, visible };
    };

    // Position Earth & phase lighting
    earthMesh.visible = skySettings.showEarth;
    if (skySettings.showEarth) {
      toSceneVec(
        mode === 'globe' ? ephemeris.earth.dirMoon : ephemeris.earth.dirLocal,
        _vEarth
      );
      if (sunDirWorldOverride) {
        _vEarthSun.copy(sunDirWorldOverride).normalize();
      } else {
        toSceneVec(
          mode === 'globe'
            ? ephemeris.earth.sunDirMoonForEarth
            : ephemeris.earth.sunDirLocalForEarth,
          _vEarthSun
        );
      }
      const rEarth = skyDistance * 0.92;
      const earthRadius =
        rEarth * Math.tan((ephemeris.earth.angularDiameterDeg * DEG2RAD) / 2);
      earthMesh.position.copy(_vEarth).multiplyScalar(rEarth);
      earthMesh.scale.setScalar(earthRadius);
      earthUniforms.uSunDirScene.value.copy(_vEarthSun);

      const proj = projectDir(_vEarth, true);
      if (proj.visible) {
        overlays.push({
          id: 'earth',
          label: 'დედამიწა',
          sublabel: 'ილუსტრაციული ტექსტურა',
          x: proj.x,
          y: proj.y,
          visible: true,
          kind: 'earth',
        });
      }
    }

    // Update Planets (Mercury..Saturn)
    const rPlanet = skyDistance * 0.95;
    for (let i = 0; i < Math.min(PLANET_COUNT, ephemeris.planets.length); i++) {
      const pl = ephemeris.planets[i];
      toSceneVec(mode === 'globe' ? pl.dirMoon : pl.dirLocal, _vA);
      planetPos[i * 3] = _vA.x * rPlanet;
      planetPos[i * 3 + 1] = _vA.y * rPlanet;
      planetPos[i * 3 + 2] = _vA.z * rPlanet;

      tmpColor.setHex(pl.colorHex);
      planetCol[i * 3] = tmpColor.r * pl.brightness;
      planetCol[i * 3 + 1] = tmpColor.g * pl.brightness;
      planetCol[i * 3 + 2] = tmpColor.b * pl.brightness;
      planetSize[i] = pl.sizePx;

      if (skySettings.showPlanetLabels) {
        const proj = projectDir(_vA, true);
        if (proj.visible) {
          overlays.push({
            id: `planet_${pl.id}`,
            label: pl.nameKa,
            x: proj.x,
            y: proj.y,
            visible: true,
            kind: 'planet',
          });
        }
      }
    }
    (planetGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (planetGeo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (planetGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;

    // Update Debug Calibration Markers (Sirius, Polaris, Orion Belt) when toggled on
    debugPoints.visible = skySettings.showDebugMarkers;
    if (skySettings.showDebugMarkers) {
      // sceneDir = transpose(uEqjFromScene) * eqj
      const m = skyUniforms.uEqjFromScene.value.elements;
      const rDbg = skyDistance * 0.96;
      for (let i = 0; i < debugCount; i++) {
        const star = CALIBRATION_STARS[i];
        const sx = m[0] * star.eqj.x + m[1] * star.eqj.y + m[2] * star.eqj.z;
        const sy = m[3] * star.eqj.x + m[4] * star.eqj.y + m[5] * star.eqj.z;
        const sz = m[6] * star.eqj.x + m[7] * star.eqj.y + m[8] * star.eqj.z;
        _vB.set(sx, sy, sz).normalize();
        debugPos[i * 3] = _vB.x * rDbg;
        debugPos[i * 3 + 1] = _vB.y * rDbg;
        debugPos[i * 3 + 2] = _vB.z * rDbg;

        const proj = projectDir(_vB, true);
        if (proj.visible) {
          overlays.push({
            id: `debug_${star.id}`,
            label: star.nameKa,
            x: proj.x,
            y: proj.y,
            visible: true,
            kind: 'debug',
          });
        }
      }
      (debugGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    return overlays;
  };

  const dispose = () => {
    disposed = true;
    abortCtrl.abort();
    scene.remove(group);
    skyGeo.dispose();
    skyMat.dispose();
    loadedStarTexture?.dispose();
    sunQuadGeo.dispose();
    sunQuadMat.dispose();
    sunGlareGeo.dispose();
    sunGlareMat.dispose();
    earthGeo.dispose();
    earthMat.dispose();
    earthTexture.dispose();
    planetGeo.dispose();
    planetMat.dispose();
    debugGeo.dispose();
    debugMat.dispose();
  };

  return { group, update, dispose };
}
