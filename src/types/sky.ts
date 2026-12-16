export interface SkySettingsState {
  timeMs: number;
  baseNowMs: number;
  showEarth: boolean;
  showPlanetLabels: boolean;
  milkyWayBrightness: number;
  showDebugMarkers: boolean;
  autoSunFromTime: boolean;
}

export function createInitialSkySettings(nowMs = Date.now()): SkySettingsState {
  return {
    timeMs: nowMs,
    baseNowMs: nowMs,
    showEarth: true,
    showPlanetLabels: false,
    milkyWayBrightness: 1.0,
    showDebugMarkers: false,
    autoSunFromTime: true,
  };
}
