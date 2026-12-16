export type GraphicsQuality = 'low' | 'medium' | 'high';
export type UnitSystem = 'metric' | 'imperial';

export interface AppSettings {
  quality: GraphicsQuality;
  sensitivity: number; // 0.5 .. 2.0
  units: UnitSystem;
}

const SETTINGS_STORAGE_KEY = 'lunar_rover_settings_v1';
const GUIDE_STORAGE_KEY = 'lunar_rover_guide_seen_v1';

export function getDefaultQuality(): GraphicsQuality {
  if (typeof window === 'undefined') return 'high';
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const isSmallScreen = window.innerWidth < 768;
  const lowMem =
    typeof navigator !== 'undefined' &&
    'deviceMemory' in navigator &&
    Number((navigator as { deviceMemory?: number }).deviceMemory) <= 4;

  if (reducedMotion || lowMem) return 'low';
  if (isSmallScreen) return 'medium';
  return 'high';
}

export function getDefaultSettings(): AppSettings {
  return {
    quality: getDefaultQuality(),
    sensitivity: 1.0,
    units: 'metric',
  };
}

export function loadSettings(): AppSettings {
  const defaults = getDefaultSettings();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const quality: GraphicsQuality =
      parsed.quality === 'low' || parsed.quality === 'medium' || parsed.quality === 'high'
        ? parsed.quality
        : defaults.quality;
    const sensitivity =
      typeof parsed.sensitivity === 'number' &&
      Number.isFinite(parsed.sensitivity) &&
      parsed.sensitivity >= 0.5 &&
      parsed.sensitivity <= 2.0
        ? Math.round(parsed.sensitivity * 10) / 10
        : defaults.sensitivity;
    const units: UnitSystem =
      parsed.units === 'imperial' || parsed.units === 'metric'
        ? parsed.units
        : defaults.units;
    return { quality, sensitivity, units };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function hasSeenGuide(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(GUIDE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markGuideSeen(seen = true): void {
  if (typeof window === 'undefined') return;
  try {
    if (seen) {
      window.localStorage.setItem(GUIDE_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(GUIDE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

const KM_TO_MILES = 0.621371;
const M_TO_FEET = 3.28084;

export function formatDistanceValue(km: number, units: UnitSystem, decimals = 2): string {
  const val = units === 'imperial' ? km * KM_TO_MILES : km;
  return val.toFixed(decimals);
}

export function getDistanceUnitLabel(units: UnitSystem): string {
  return units === 'imperial' ? 'მილი' : 'კმ';
}

export function formatElevationValue(meters: number, units: UnitSystem, decimals = 1): string {
  const val = units === 'imperial' ? meters * M_TO_FEET : meters;
  return val.toFixed(decimals);
}

export function getElevationUnitLabel(units: UnitSystem): string {
  return units === 'imperial' ? 'ფტ' : 'მ';
}
