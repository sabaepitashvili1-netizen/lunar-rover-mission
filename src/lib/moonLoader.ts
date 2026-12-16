import {
  buildDisplacementTextureDataFromMeters,
  decodeMoonHeightsFromRgba,
  decodeSiteHeightsFromRgba,
  decodeSiteSlopeFromRgba,
  generateNormalMapDataFromMeters,
  getSouthPoleRadiusFromMeters,
  validateMoonMetadata,
  validateSiteMetadata,
  type MoonMetadata,
  type SiteMetadata,
} from './moonSurface.ts';

export interface LoadedMoonAssets {
  meta: MoonMetadata;
  colorImg: HTMLImageElement;
  colorRgba: Uint8ClampedArray;
  colorWidth: number;
  colorHeight: number;
  heightsMeters: Float32Array;
  displacementData: Uint8Array;
  heightWidth: number;
  heightHeight: number;
  normalData: { data: Uint8Array; width: number; height: number };
  southPoleRadius: number;
}

export interface Site5mData {
  meta: SiteMetadata;
  heightsMeters: Float32Array;
  slopesDeg: Float32Array;
  width: number;
  height: number;
}

export interface MoonHeightSource {
  meta: MoonMetadata;
  heightsMeters: Float32Array;
  width: number;
  height: number;
  colorRgba?: Uint8ClampedArray;
  colorWidth?: number;
  colorHeight?: number;
  site5m: Site5mData;
}

export interface MoonLoadProgress {
  percent: number;
  stage: string;
}

let cachedFullAssets: LoadedMoonAssets | null = null;
let cachedHeightSource: MoonHeightSource | null = null;
let cachedSite5m: Site5mData | null = null;

async function fetchWithProgress(
  url: string,
  missingMessage: string,
  onFraction: (fraction: number) => void,
  signal?: AbortSignal
): Promise<{ blob: Blob; contentType: string }> {
  let resp: Response;
  try {
    resp = await fetch(url, { cache: 'no-store', signal });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new Error(missingMessage);
  }

  if (!resp.ok) {
    throw new Error(`${missingMessage} (HTTP ${resp.status})`);
  }

  const contentType = resp.headers.get('content-type') || '';
  const totalHeader = Number(resp.headers.get('content-length') || '0');
  const reader = resp.body?.getReader();

  if (!reader) {
    const blob = await resp.blob();
    onFraction(1);
    return { blob, contentType };
  }

  const chunks: Uint8Array[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      if (totalHeader > 0) {
        onFraction(Math.min(1, loaded / totalHeader));
      } else {
        onFraction(Math.min(0.9, loaded / (1024 * 1024)));
      }
    }
  }

  onFraction(1);
  const blobParts = chunks.map(
    (c) => c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength) as ArrayBuffer
  );
  return { blob: new Blob(blobParts, { type: contentType }), contentType };
}

function decodeImageBlob(blob: Blob, errorMsg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        reject(new Error(errorMsg));
        return;
      }
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(errorMsg));
    };
    img.src = url;
  });
}

function extractColorRgba(
  img: HTMLImageElement,
  maxWidth = 1024,
  maxHeight = 512
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const width = Math.min(maxWidth, img.naturalWidth);
  const height = Math.min(maxHeight, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('ვერ შეიქმნა 2D კონტექსტი ფერადი რუკის დასამუშავებლად.');
  }
  ctx.drawImage(img, 0, 0, width, height);
  return { rgba: ctx.getImageData(0, 0, width, height).data, width, height };
}

/**
 * Decodes public/data/moon_heights.png via createImageBitmap with color management
 * disabled (colorSpaceConversion: 'none', premultiplyAlpha: 'none') so exact R, G bytes
 * are preserved without ICC/sRGB gamma shifts. Alpha is always 255.
 */
async function decodeRawHeightRgbaNoColorMgmt(
  blob: Blob,
  errorMsg: string
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, {
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    });
  } catch {
    throw new Error(errorMsg);
  }

  try {
    const width = bitmap.width;
    const height = bitmap.height;
    if (width <= 0 || height <= 0) {
      throw new Error(errorMsg);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', {
      willReadFrequently: true,
      colorSpace: 'srgb',
    });
    if (!ctx) {
      throw new Error('ვერ შეიქმნა 2D კონტექსტი სიმაღლეების რუკის დასამუშავებლად.');
    }

    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    return { rgba, width, height };
  } finally {
    bitmap.close();
  }
}

async function fetchMetaJson(
  onFraction: (f: number) => void,
  signal?: AbortSignal
): Promise<MoonMetadata> {
  const metaFetch = await fetchWithProgress(
    '/data/moon_meta.json',
    'ფაილი public/data/moon_meta.json ვერ მოიძებნა.',
    onFraction,
    signal
  );

  let rawMeta: unknown;
  try {
    const txt = await metaFetch.blob.text();
    if (txt.trimStart().startsWith('<')) {
      throw new Error('MISSING_META');
    }
    rawMeta = JSON.parse(txt);
  } catch (err) {
    if (err instanceof Error && err.message === 'MISSING_META') {
      throw new Error('ფაილი public/data/moon_meta.json ვერ მოიძებნა.');
    }
    throw new Error('ფაილი public/data/moon_meta.json არ არის ვალიდური JSON ფორმატის.');
  }

  const metaValidation = validateMoonMetadata(rawMeta);
  if (!metaValidation.ok) {
    throw new Error(metaValidation.error);
  }
  return metaValidation.data;
}

async function loadSite5mData(signal?: AbortSignal): Promise<Site5mData> {
  if (cachedSite5m) return cachedSite5m;

  const [metaFetch, heightFetch, slopeFetch] = await Promise.all([
    fetchWithProgress(
      '/data/site_meta.json',
      'ფაილი public/data/site_meta.json ვერ მოიძებნა.',
      () => {},
      signal
    ),
    fetchWithProgress(
      '/data/site_heights.png',
      'ფაილი public/data/site_heights.png ვერ მოიძებნა.',
      () => {},
      signal
    ),
    fetchWithProgress(
      '/data/site_slope.png',
      'ფაილი public/data/site_slope.png ვერ მოიძებნა.',
      () => {},
      signal
    ),
  ]);

  let rawMeta: unknown;
  try {
    const txt = await metaFetch.blob.text();
    if (txt.trimStart().startsWith('<')) {
      throw new Error('MISSING_SITE_META');
    }
    rawMeta = JSON.parse(txt);
  } catch (err) {
    if (err instanceof Error && err.message === 'MISSING_SITE_META') {
      throw new Error('ფაილი public/data/site_meta.json ვერ მოიძებნა.');
    }
    throw new Error('ფაილი public/data/site_meta.json არ არის ვალიდური JSON ფორმატის.');
  }

  const metaValidation = validateSiteMetadata(rawMeta);
  if (!metaValidation.ok) {
    throw new Error(metaValidation.error);
  }
  const siteMeta = metaValidation.data;

  if (!heightFetch.contentType.startsWith('image/')) {
    throw new Error(
      heightFetch.contentType.includes('text/html')
        ? 'ფაილი public/data/site_heights.png ვერ მოიძებნა.'
        : 'ფაილი public/data/site_heights.png არ არის სურათის ფორმატის.'
    );
  }
  if (!slopeFetch.contentType.startsWith('image/')) {
    throw new Error(
      slopeFetch.contentType.includes('text/html')
        ? 'ფაილი public/data/site_slope.png ვერ მოიძებნა.'
        : 'ფაილი public/data/site_slope.png არ არის სურათის ფორმატის.'
    );
  }

  const [decodedHeights, decodedSlope] = await Promise.all([
    decodeRawHeightRgbaNoColorMgmt(
      heightFetch.blob,
      'ფაილი public/data/site_heights.png ვერ გაიშიფრა (createImageBitmap colorSpaceConversion: none).'
    ),
    decodeRawHeightRgbaNoColorMgmt(
      slopeFetch.blob,
      'ფაილი public/data/site_slope.png ვერ გაიშიფრა (createImageBitmap colorSpaceConversion: none).'
    ),
  ]);

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (
    decodedHeights.width !== siteMeta.size ||
    decodedHeights.height !== siteMeta.size ||
    decodedSlope.width !== siteMeta.size ||
    decodedSlope.height !== siteMeta.size
  ) {
    throw new Error(
      `site_heights.png / site_slope.png ზომები არ ემთხვევა site_meta.json-ს (${siteMeta.size}×${siteMeta.size}).`
    );
  }

  const heightsMeters = decodeSiteHeightsFromRgba(decodedHeights.rgba);
  const slopesDeg = decodeSiteSlopeFromRgba(decodedSlope.rgba);

  cachedSite5m = {
    meta: siteMeta,
    heightsMeters,
    slopesDeg,
    width: decodedHeights.width,
    height: decodedHeights.height,
  };
  return cachedSite5m;
}

export async function loadMoonHeightSource(
  signal?: AbortSignal
): Promise<MoonHeightSource> {
  if (cachedHeightSource && cachedHeightSource.colorRgba && cachedHeightSource.site5m) {
    return cachedHeightSource;
  }

  const site5m = await loadSite5mData(signal);

  if (cachedFullAssets) {
    cachedHeightSource = {
      meta: cachedFullAssets.meta,
      heightsMeters: cachedFullAssets.heightsMeters,
      width: cachedFullAssets.heightWidth,
      height: cachedFullAssets.heightHeight,
      colorRgba: cachedFullAssets.colorRgba,
      colorWidth: cachedFullAssets.colorWidth,
      colorHeight: cachedFullAssets.colorHeight,
      site5m,
    };
    return cachedHeightSource;
  }

  const meta = await fetchMetaJson(() => {}, signal);
  const [heightFetch, colorFetch] = await Promise.all([
    fetchWithProgress(
      '/data/moon_heights.png',
      'ფაილი public/data/moon_heights.png ვერ მოიძებნა.',
      () => {},
      signal
    ),
    fetchWithProgress(
      '/data/moon_color.jpg',
      'ფაილი public/data/moon_color.jpg ვერ მოიძებნა.',
      () => {},
      signal
    ).catch(() => null),
  ]);

  if (!heightFetch.contentType.startsWith('image/')) {
    if (heightFetch.contentType.includes('text/html')) {
      throw new Error('ფაილი public/data/moon_heights.png ვერ მოიძებნა.');
    }
    throw new Error('ფაილი public/data/moon_heights.png არ არის სურათის ფორმატის.');
  }

  const decoded = await decodeRawHeightRgbaNoColorMgmt(
    heightFetch.blob,
    'ფაილი public/data/moon_heights.png ვერ გაიშიფრა როგორც RGB სიმაღლეების რუკა.'
  );
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  let colorRgba: Uint8ClampedArray | undefined;
  let colorWidth: number | undefined;
  let colorHeight: number | undefined;
  if (colorFetch && colorFetch.contentType.startsWith('image/')) {
    try {
      const cImg = await decodeImageBlob(colorFetch.blob, '');
      const extracted = extractColorRgba(cImg);
      colorRgba = extracted.rgba;
      colorWidth = extracted.width;
      colorHeight = extracted.height;
    } catch {
      // Optional tint fallback if color map fails
    }
  }

  const heightsMeters = decodeMoonHeightsFromRgba(decoded.rgba);
  cachedHeightSource = {
    meta,
    heightsMeters,
    width: decoded.width,
    height: decoded.height,
    colorRgba,
    colorWidth,
    colorHeight,
    site5m,
  };
  return cachedHeightSource;
}

export async function loadMoonAssets(
  onProgress: (info: MoonLoadProgress) => void,
  signal?: AbortSignal
): Promise<LoadedMoonAssets> {
  if (cachedFullAssets) {
    onProgress({ percent: 100, stage: '3D სცენა მზადაა' });
    return cachedFullAssets;
  }

  // 1. Metadata JSON (0 -> 8%)
  onProgress({ percent: 2, stage: 'იტვირთება მთვარის მეტამონაცემები...' });
  const meta = await fetchMetaJson(
    (f) =>
      onProgress({
        percent: Math.round(2 + f * 6),
        stage: 'იტვირთება მთვარის მეტამონაცემები...',
      }),
    signal
  );

  // 2. Colour map (8 -> 34%)
  onProgress({ percent: 10, stage: 'იტვირთება NASA CGI ფერადი რუკა...' });
  const colorFetch = await fetchWithProgress(
    '/data/moon_color.jpg',
    'ფაილი public/data/moon_color.jpg ვერ მოიძებნა.',
    (f) =>
      onProgress({
        percent: Math.round(10 + f * 24),
        stage: 'იტვირთება NASA CGI ფერადი რუკა...',
      }),
    signal
  );
  if (!colorFetch.contentType.startsWith('image/')) {
    if (colorFetch.contentType.includes('text/html')) {
      throw new Error('ფაილი public/data/moon_color.jpg ვერ მოიძებნა.');
    }
    throw new Error('ფაილი public/data/moon_color.jpg არ არის სურათის ფორმატის.');
  }
  const colorImg = await decodeImageBlob(
    colorFetch.blob,
    'ფაილი public/data/moon_color.jpg ვერ გაიშიფრა როგორც სურათი.'
  );

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // 3. 16-bit RGB Height map public/data/moon_heights.png (34 -> 88%)
  onProgress({ percent: 36, stage: 'იტვირთება 16-ბიტიანი LOLA სიმაღლეების რუკა...' });
  const heightFetch = await fetchWithProgress(
    '/data/moon_heights.png',
    'ფაილი public/data/moon_heights.png ვერ მოიძებნა.',
    (f) =>
      onProgress({
        percent: Math.round(36 + f * 52),
        stage: 'იტვირთება 16-ბიტიანი LOLA სიმაღლეების რუკა...',
      }),
    signal
  );
  if (!heightFetch.contentType.startsWith('image/')) {
    if (heightFetch.contentType.includes('text/html')) {
      throw new Error('ფაილი public/data/moon_heights.png ვერ მოიძებნა.');
    }
    throw new Error('ფაილი public/data/moon_heights.png არ არის სურათის ფორმატის.');
  }

  const decoded = await decodeRawHeightRgbaNoColorMgmt(
    heightFetch.blob,
    'ფაილი public/data/moon_heights.png ვერ გაიშიფრა როგორც RGB სიმაღლეების რუკა.'
  );

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // 4. Decode meters = (R*256 + G) - 32768 & build normal/displacement textures (88 -> 100%)
  onProgress({ percent: 90, stage: 'ითვლება 1-მეტრიანი რელიეფის ნორმალები...' });
  await new Promise((r) => setTimeout(r, 0));

  const colorExtracted = extractColorRgba(colorImg);
  const heightsMeters = decodeMoonHeightsFromRgba(decoded.rgba);
  const w = decoded.width;
  const h = decoded.height;

  const normalData = generateNormalMapDataFromMeters(
    heightsMeters,
    w,
    h,
    meta.radiusKm,
    Math.min(2048, w),
    Math.min(1024, h),
    3.2
  );
  const displacementData = buildDisplacementTextureDataFromMeters(
    heightsMeters,
    w,
    h,
    meta
  );
  const southPoleRadius = getSouthPoleRadiusFromMeters(heightsMeters, w, h, meta);

  cachedHeightSource = null;
  cachedFullAssets = {
    meta,
    colorImg,
    colorRgba: colorExtracted.rgba,
    colorWidth: colorExtracted.width,
    colorHeight: colorExtracted.height,
    heightsMeters,
    displacementData,
    heightWidth: w,
    heightHeight: h,
    normalData,
    southPoleRadius,
  };

  onProgress({ percent: 100, stage: '3D სცენა მზადაა' });

  return cachedFullAssets;
}
