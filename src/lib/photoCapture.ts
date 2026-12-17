import * as THREE from 'three';
import type {
  PhotoTriggerKind,
  RoverPhotoSidecar,
  StoredMissionPhoto,
} from '../types/mission.ts';
import type { GraphicsQuality } from './settings.ts';
import { PHOTO_HONESTY_CAPTION } from './missionStore.ts';

export const MAST_CAMERA_FOV_DEG = 58;

export interface PhotoCaptionMeta {
  missionId: string;
  sequence: number;
  siteLabel: string;
  simTimeMs: number;
  latDeg: number;
  lonDeg: number;
  heightMeters: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  slopeDeg: number;
  sunElevationDeg: number;
  trigger: PhotoTriggerKind;
  label: string;
  inSite5m: boolean;
  inSouthPole80m: boolean;
  illustrativeDetailEnabled: boolean;
}

export function getPhotoCaptureResolution(
  viewportWidth: number,
  quality: GraphicsQuality
): { width: number; height: number } {
  const isMobile =
    viewportWidth < 768 ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches);
  if (isMobile || quality === 'low') {
    return { width: 1280, height: 720 };
  }
  return { width: 1920, height: 1080 };
}

export function formatUtcTimestamp(ms: number): string {
  const d = new Date(Number.isFinite(ms) ? ms : Date.now());
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function buildPhotoDataProductsList(meta: {
  inSite5m: boolean;
  inSouthPole80m: boolean;
  illustrativeDetailEnabled: boolean;
}): string[] {
  const products: string[] = [];
  if (meta.inSite5m) {
    products.push('NASA LRO LOLA Site01 5 m DEM & Slope (site_heights.png, site_slope.png)');
  } else if (meta.inSouthPole80m) {
    products.push('NASA LRO LOLA South Pole 80 m DEM (terrain.json)');
  }
  products.push('NASA LRO LOLA Global 16-bit DEM (moon_heights.png) & SVS Moon Color');
  products.push('NASA SVS Deep Star Maps 2020 (starmap.jpg, J2000) + astronomy-engine');
  if (meta.illustrativeDetailEnabled) {
    products.push('Illustrative surface PBR regolith & statistical rock size-frequency field');
  }
  return products;
}

export function buildPhotoSidecar(
  photoId: string,
  meta: PhotoCaptionMeta,
  width: number,
  height: number
): RoverPhotoSidecar {
  return {
    id: photoId,
    missionId: meta.missionId,
    sequence: meta.sequence,
    timeUtc: formatUtcTimestamp(meta.simTimeMs),
    simTimeMs: meta.simTimeMs,
    latDeg: Number(meta.latDeg.toFixed(6)),
    lonDeg: Number(meta.lonDeg.toFixed(6)),
    heightMeters: Number(meta.heightMeters.toFixed(2)),
    headingDeg: Number((((meta.headingDeg % 360) + 360) % 360).toFixed(1)),
    pitchDeg: Number(meta.pitchDeg.toFixed(2)),
    rollDeg: Number(meta.rollDeg.toFixed(2)),
    slopeDeg: Number(meta.slopeDeg.toFixed(2)),
    sunElevationDeg: Number(meta.sunElevationDeg.toFixed(2)),
    trigger: meta.trigger,
    label: meta.label,
    camera: {
      mount: 'mast_stereo',
      width,
      height,
      fovDeg: MAST_CAMERA_FOV_DEG,
    },
    dataProducts: buildPhotoDataProductsList(meta),
    honestyNotice: PHOTO_HONESTY_CAPTION,
  };
}

// Fast linear -> sRGB LUT + gentle ACES highlight roll-off fallback when HalfFloat FBO is unavailable
const LINEAR_TO_SRGB_LUT = new Uint8ClampedArray(256);
for (let i = 0; i < 256; i++) {
  const lin = i / 255;
  const exposed = lin * 1.12;
  const mapped =
    (exposed * (2.51 * exposed + 0.03)) /
    (exposed * (2.43 * exposed + 0.59) + 0.14);
  const clamped = Math.max(0, Math.min(1, mapped));
  const srgb =
    clamped <= 0.0031308
      ? clamped * 12.92
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  LINEAR_TO_SRGB_LUT[i] = Math.round(Math.max(0, Math.min(1, srgb)) * 255);
}

export interface OffscreenMastRenderRig {
  renderSceneToRgba: (
    scene: THREE.Scene,
    mastCam: THREE.PerspectiveCamera,
    width: number,
    height: number,
    exposure: number
  ) => Uint8Array;
  dispose: () => void;
}

/**
 * Renders the Three.js scene strictly into an offscreen WebGLRenderTarget (never touching
 * the DOM canvas or HUD overlays), applying ACESFilmic tone mapping + sRGB conversion
 * even on render targets where Three.js skips output encoding.
 */
export function createOffscreenMastRenderRig(
  renderer: THREE.WebGLRenderer
): OffscreenMastRenderRig {
  const gl = renderer.getContext();
  const supportsFloatFbo =
    renderer.capabilities.isWebGL2 &&
    Boolean(
      gl.getExtension('EXT_color_buffer_half_float') ||
        gl.getExtension('EXT_color_buffer_float')
    );

  let cachedW = 0;
  let cachedH = 0;
  let hdrTarget: THREE.WebGLRenderTarget | null = null;
  let ldrTarget: THREE.WebGLRenderTarget | null = null;
  let pixelBuf: Uint8Array | null = null;

  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postUniforms = {
    tDiffuse: { value: null as THREE.Texture | null },
    uExposure: { value: 1.04 },
  };
  const postMat = new THREE.ShaderMaterial({
    uniforms: postUniforms,
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uExposure;
      varying vec2 vUv;

      vec3 acesFilmic(vec3 x) {
        x *= 0.6;
        float a = 2.51;
        float b = 0.03;
        float c = 2.43;
        float d = 0.59;
        float e = 0.14;
        return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
      }

      vec3 linearToSrgb(vec3 c) {
        vec3 lo = c * 12.92;
        vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
        return mix(lo, hi, step(vec3(0.0031308), c));
      }

      void main() {
        vec4 texel = texture2D(tDiffuse, vUv);
        vec3 mapped = acesFilmic(texel.rgb * uExposure);
        gl_FragColor = vec4(linearToSrgb(mapped), 1.0);
      }
    `,
  });
  const postQuadGeo = new THREE.PlaneGeometry(2, 2);
  const postQuad = new THREE.Mesh(postQuadGeo, postMat);
  postScene.add(postQuad);

  const ensureSize = (w: number, h: number) => {
    if (cachedW === w && cachedH === h && ldrTarget && pixelBuf) return;
    hdrTarget?.dispose();
    ldrTarget?.dispose();
    cachedW = w;
    cachedH = h;
    if (supportsFloatFbo) {
      hdrTarget = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      });
    } else {
      hdrTarget = null;
    }
    ldrTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: !supportsFloatFbo,
      stencilBuffer: false,
    });
    pixelBuf = new Uint8Array(w * h * 4);
  };

  const renderSceneToRgba = (
    scene: THREE.Scene,
    mastCam: THREE.PerspectiveCamera,
    width: number,
    height: number,
    exposure: number
  ): Uint8Array => {
    ensureSize(width, height);
    const prevTarget = renderer.getRenderTarget();
    const prevAspect = mastCam.aspect;
    if (Math.abs(prevAspect - width / height) > 1e-4) {
      mastCam.aspect = width / height;
      mastCam.updateProjectionMatrix();
    }

    try {
      if (supportsFloatFbo && hdrTarget && ldrTarget) {
        renderer.setRenderTarget(hdrTarget);
        renderer.clear();
        renderer.render(scene, mastCam);

        postUniforms.tDiffuse.value = hdrTarget.texture;
        postUniforms.uExposure.value = exposure;
        renderer.setRenderTarget(ldrTarget);
        renderer.clear();
        renderer.render(postScene, postCam);
        renderer.readRenderTargetPixels(ldrTarget, 0, 0, width, height, pixelBuf!);
      } else if (ldrTarget) {
        renderer.setRenderTarget(ldrTarget);
        renderer.clear();
        renderer.render(scene, mastCam);
        renderer.readRenderTargetPixels(ldrTarget, 0, 0, width, height, pixelBuf!);
        for (let i = 0; i < pixelBuf!.length; i += 4) {
          pixelBuf![i] = LINEAR_TO_SRGB_LUT[pixelBuf![i]];
          pixelBuf![i + 1] = LINEAR_TO_SRGB_LUT[pixelBuf![i + 1]];
          pixelBuf![i + 2] = LINEAR_TO_SRGB_LUT[pixelBuf![i + 2]];
          pixelBuf![i + 3] = 255;
        }
      }
      return pixelBuf!;
    } finally {
      renderer.setRenderTarget(prevTarget);
    }
  };

  const dispose = () => {
    hdrTarget?.dispose();
    ldrTarget?.dispose();
    postQuadGeo.dispose();
    postMat.dispose();
    hdrTarget = null;
    ldrTarget = null;
    pixelBuf = null;
  };

  return { renderSceneToRgba, dispose };
}

export function flipGlRgbaToCanvas(
  rgbaBottomUp: Uint8Array,
  width: number,
  height: number,
  targetCtx: CanvasRenderingContext2D
): void {
  const imgData = targetCtx.createImageData(width, height);
  const dst = imgData.data;
  const rowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    const srcOffset = (height - 1 - y) * rowBytes;
    const dstOffset = y * rowBytes;
    dst.set(rgbaBottomUp.subarray(srcOffset, srcOffset + rowBytes), dstOffset);
  }
  targetCtx.putImageData(imgData, 0, 0);
}

export async function composeCaptionedMastPhoto(params: {
  rgbaBottomUp: Uint8Array;
  width: number;
  height: number;
  photoId: string;
  meta: PhotoCaptionMeta;
}): Promise<StoredMissionPhoto> {
  const { rgbaBottomUp, width, height, photoId, meta } = params;
  const stripH = Math.max(40, Math.round(height * 0.055));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height + stripH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D კონტექსტი მიუწვდომელია ფოტოს კომპოზიციისთვის.');
  }

  flipGlRgbaToCanvas(rgbaBottomUp, width, height, ctx);

  // Burn clean dark bottom telemetry strip (never covers 3D frame above y=height)
  ctx.fillStyle = '#05070D';
  ctx.fillRect(0, height, width, stripH);
  ctx.fillStyle = 'rgba(140, 138, 134, 0.45)';
  ctx.fillRect(0, height, width, 1);

  const fontSize = width >= 1600 ? 15 : 12;
  const padX = width >= 1600 ? 18 : 12;
  const textY = height + Math.round(stripH * 0.64);

  const utcStr = formatUtcTimestamp(meta.simTimeMs);
  const latDir = meta.latDeg >= 0 ? 'N' : 'S';
  const lonDir = meta.lonDeg >= 0 ? 'E' : 'W';
  const hdg = (((meta.headingDeg % 360) + 360) % 360).toFixed(0);
  const leftText = `${meta.siteLabel}  |  ${utcStr}  |  ${Math.abs(meta.latDeg).toFixed(4)}°${latDir}, ${Math.abs(meta.lonDeg).toFixed(4)}°${lonDir}  |  HDG ${hdg}°  |  SLOPE ${meta.slopeDeg.toFixed(1)}°`;
  const rightText = PHOTO_HONESTY_CAPTION;

  ctx.textBaseline = 'middle';
  ctx.font = `600 ${fontSize}px "IBM Plex Mono", ui-monospace, monospace`;
  ctx.fillStyle = '#E8EEF5';
  ctx.textAlign = 'left';
  ctx.fillText(leftText, padX, textY, width * 0.58);

  ctx.font = `600 ${fontSize}px "Noto Sans Georgian", system-ui, sans-serif`;
  ctx.fillStyle = '#F2A541';
  ctx.textAlign = 'right';
  ctx.fillText(rightText, width - padX, textY, width * 0.39);

  const imageBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG ფაილის კოდირება ვერ მოხერხდა.'));
    }, 'image/png');
  });

  // Compact thumbnail for gallery & offline report.html
  const thumbW = 320;
  const thumbH = Math.round((canvas.height / canvas.width) * thumbW);
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = thumbW;
  thumbCanvas.height = thumbH;
  const tCtx = thumbCanvas.getContext('2d');
  let thumbnailDataUrl: string | undefined;
  if (tCtx) {
    tCtx.drawImage(canvas, 0, 0, thumbW, thumbH);
    thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.82);
  }

  const sidecar = buildPhotoSidecar(photoId, meta, width, height);
  return {
    id: photoId,
    missionId: meta.missionId,
    sidecar,
    imageBlob,
    thumbnailDataUrl,
  };
}
