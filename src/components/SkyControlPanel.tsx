import { Clock, RotateCcw, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SkyEphemeris } from '../lib/astronomySky.ts';
import type { SkyOverlayLabel } from '../lib/skyEnvironment3d.ts';
import type { SkySettingsState } from '../types/sky.ts';

interface SkyControlPanelProps {
  skySettings: SkySettingsState;
  ephemeris: SkyEphemeris;
  onChangeSkySettings: (next: SkySettingsState) => void;
  starmapError?: string | null;
  compactButton?: boolean;
  openDirection?: 'up' | 'down';
  align?: 'left' | 'right';
}

const MS_PER_DAY = 86_400_000;
const HALF_SYNODIC_MS = Math.round(14.8 * MS_PER_DAY);
const STEP_MS = 3_600_000; // 1 hour steps

function formatSkyUtcTimestamp(timeMs: number): string {
  const d = new Date(timeMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}

function formatOffsetHours(deltaMs: number): string {
  const hours = Math.round(deltaMs / 3_600_000);
  if (hours === 0) return 'ახლა';
  const absH = Math.abs(hours);
  const days = Math.floor(absH / 24);
  const remH = absH % 24;
  const sign = hours > 0 ? '+' : '−';
  if (days > 0) {
    return `${sign}${days} დღე${remH > 0 ? ` ${remH} სთ` : ''}`;
  }
  return `${sign}${remH} სთ`;
}

export function SkyControlPanel({
  skySettings,
  ephemeris,
  onChangeSkySettings,
  starmapError,
  compactButton = false,
  openDirection = 'down',
  align = 'right',
}: SkyControlPanelProps) {
  const [open, setOpen] = useState(false);

  const deltaMs = skySettings.timeMs - skySettings.baseNowMs;
  const sliderMin = skySettings.baseNowMs - HALF_SYNODIC_MS;
  const sliderMax = skySettings.baseNowMs + HALF_SYNODIC_MS;
  const clampedTime = Math.max(sliderMin, Math.min(sliderMax, skySettings.timeMs));

  const panelVerticalClass =
    openDirection === 'up' ? 'bottom-full mb-1.5' : 'top-full mt-1.5';
  const panelAlignClass = align === 'left' ? 'left-0' : 'right-0';

  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1 border bg-[#05070D]/90 transition-colors rounded-sm cursor-pointer ${
          compactButton
            ? 'px-1.5 sm:px-2.5 py-1 sm:py-1.5 text-[10px] sm:text-[11px]'
            : 'px-2.5 py-1 text-[11px]'
        } ${
          open
            ? 'border-[#F2A541] text-[#F2A541]'
            : 'border-[#8C8A86]/40 text-[#E8EEF5] hover:border-[#F2A541]'
        }`}
        title="ცა, ვარსკვლავები, მზე, დედამიწა და პლანეტები"
      >
        <Sparkles className="w-3 h-3 text-[#F2A541]" aria-hidden="true" />
        <span>ცა</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="ცის პარამეტრები"
          className={`absolute ${panelVerticalClass} ${panelAlignClass} z-30 w-[min(calc(100vw-20px),316px)] bg-[#05070D]/95 border border-[#8C8A86]/45 p-3 space-y-2.5 text-xs shadow-2xl`}
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#8C8A86]/25">
            <div className="flex items-center gap-1.5 text-[#E8EEF5] font-medium">
              <Sparkles className="w-3.5 h-3.5 text-[#F2A541]" aria-hidden="true" />
              <span>ცა · ასტრონომია</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
              aria-label="ცის პანელის დახურვა"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {starmapError && (
            <p
              role="alert"
              className="border border-[#E5533D]/50 bg-[#E5533D]/10 px-2 py-1.5 text-[10px] text-[#E5533D]"
            >
              {starmapError}
            </p>
          )}

          {/* Real Time + Lunar & Earth Phase Readout */}
          <div className="space-y-1.5 border-b border-[#8C8A86]/20 pb-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-[#E8EEF5]">
                <Clock className="w-3 h-3 text-[#5FD0C5]" aria-hidden="true" />
                {formatSkyUtcTimestamp(skySettings.timeMs)}
              </span>
              <button
                type="button"
                onClick={() => {
                  const now = Date.now();
                  onChangeSkySettings({
                    ...skySettings,
                    timeMs: now,
                    baseNowMs: now,
                    autoSunFromTime: true,
                  });
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#5FD0C5]/60 text-[10px] text-[#5FD0C5] hover:bg-[#5FD0C5]/15 rounded-sm cursor-pointer"
              >
                <RotateCcw className="w-2.5 h-2.5" aria-hidden="true" />
                <span>ახლა</span>
              </button>
            </div>

            <div className="flex items-center justify-between text-[10px] text-[#8C8A86] font-mono tabular-nums">
              <span>{ephemeris.moonPhaseNameKa}</span>
              <span>
                დედამიწის ფაზა: {Math.round(ephemeris.earth.phaseFraction * 100)}%
              </span>
            </div>

            <div>
              <div className="flex items-center justify-between text-[10px] text-[#8C8A86] mb-0.5">
                <label htmlFor="sky-time-slider">დროის ძვრა (±14.8 დღე)</label>
                <span className="font-mono tabular-nums text-[#F2A541]">
                  {formatOffsetHours(deltaMs)}
                </span>
              </div>
              <input
                id="sky-time-slider"
                type="range"
                min={sliderMin}
                max={sliderMax}
                step={STEP_MS}
                value={clampedTime}
                onChange={(e) =>
                  onChangeSkySettings({
                    ...skySettings,
                    timeMs: Number(e.target.value),
                    autoSunFromTime: true,
                  })
                }
                className="lunar-slider w-full"
              />
            </div>

            <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#8C8A86]">
              <span>
                მზე ({ephemeris.sun.angularDiameterDeg.toFixed(2)}°): სიმაღლე{' '}
                {ephemeris.sun.altitudeDeg.toFixed(1)}°
              </span>
              <span>
                დედ. ({ephemeris.earth.angularDiameterDeg.toFixed(2)}°):{' '}
                {ephemeris.earth.altitudeDeg.toFixed(1)}°
              </span>
            </div>
          </div>

          {/* Celestial Toggles */}
          <div className="space-y-1.5 text-[11px]">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-[#E8EEF5]">დედამიწა ცაზე</span>
              <input
                type="checkbox"
                checked={skySettings.showEarth}
                onChange={(e) =>
                  onChangeSkySettings({
                    ...skySettings,
                    showEarth: e.target.checked,
                  })
                }
                className="accent-[#5FD0C5] cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-[#E8EEF5]">პლანეტების სახელები</span>
              <input
                type="checkbox"
                checked={skySettings.showPlanetLabels}
                onChange={(e) =>
                  onChangeSkySettings({
                    ...skySettings,
                    showPlanetLabels: e.target.checked,
                  })
                }
                className="accent-[#F2A541] cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-[#8C8A86]">
                ორიენტაციის მარკერები (სირიუსი, პოლარული, ორიონი)
              </span>
              <input
                type="checkbox"
                checked={skySettings.showDebugMarkers}
                onChange={(e) =>
                  onChangeSkySettings({
                    ...skySettings,
                    showDebugMarkers: e.target.checked,
                  })
                }
                className="accent-[#F2A541] cursor-pointer"
              />
            </label>
          </div>

          {/* Milky Way Brightness Slider */}
          <div className="pt-1 border-t border-[#8C8A86]/20">
            <div className="flex items-center justify-between text-[10px] mb-0.5">
              <label htmlFor="sky-mw-brightness" className="text-[#E8EEF5]">
                ირმის ნახტომის სიკაშკაშე
              </label>
              <span className="font-mono tabular-nums text-[#E8EEF5]">
                {skySettings.milkyWayBrightness.toFixed(2)}×
              </span>
            </div>
            <input
              id="sky-mw-brightness"
              type="range"
              min={0.2}
              max={2.0}
              step={0.05}
              value={skySettings.milkyWayBrightness}
              onChange={(e) =>
                onChangeSkySettings({
                  ...skySettings,
                  milkyWayBrightness: Number(e.target.value),
                })
              }
              className="lunar-slider w-full"
            />
          </div>

          <p className="pt-1.5 border-t border-[#8C8A86]/20 text-[9px] text-[#8C8A86] leading-snug">
            ვარსკვლავები: NASA SVS Deep Star Maps 2020; პოზიციები: astronomy-engine
          </p>
        </div>
      )}
    </div>
  );
}

const MAX_ANNOTATION_SLOTS = 12;

export interface SkyOverlayPoolHandle {
  update: (labels: SkyOverlayLabel[]) => void;
}

/**
 * Zero-re-render DOM label pool updated imperatively from WebGL rAF ticks
 * for Earth ("დედამიწა · ილუსტრაციული ტექსტურა"), Planets, and Debug calibration stars.
 */
export function SkyAnnotationsLayer({
  poolRef,
}: {
  poolRef: { current: SkyOverlayPoolHandle | null };
}) {
  const slotRefs = useRef<Array<HTMLDivElement | null>>([]);
  const titleRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const subRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    poolRef.current = {
      update: (labels: SkyOverlayLabel[]) => {
        for (let i = 0; i < MAX_ANNOTATION_SLOTS; i++) {
          const el = slotRefs.current[i];
          const tEl = titleRefs.current[i];
          const sEl = subRefs.current[i];
          if (!el || !tEl || !sEl) continue;

          const item = labels[i];
          if (!item || !item.visible) {
            if (el.style.opacity !== '0') el.style.opacity = '0';
            continue;
          }

          if (tEl.textContent !== item.label) tEl.textContent = item.label;
          const nextSub = item.sublabel ? `· ${item.sublabel}` : '';
          if (sEl.textContent !== nextSub) sEl.textContent = nextSub;

          el.dataset.kind = item.kind;
          el.style.opacity = '1';
          el.style.transform = `translate3d(${Math.round(item.x)}px, ${Math.round(item.y + 10)}px, 0) translate(-50%, 0)`;
        }
      },
    };
    return () => {
      poolRef.current = null;
    };
  }, [poolRef]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden z-9"
    >
      {Array.from({ length: MAX_ANNOTATION_SLOTS }).map((_, idx) => (
        <div
          key={idx}
          ref={(el) => {
            slotRefs.current[idx] = el;
          }}
          style={{ opacity: 0 }}
          className="absolute top-0 left-0 px-1.5 py-0.5 bg-[#05070D]/80 border-b border-[#5FD0C5]/45 text-[10px] leading-tight whitespace-nowrap text-[#E8EEF5] data-[kind=debug]:border-[#F2A541]/75 data-[kind=debug]:text-[#F2A541] data-[kind=planet]:border-[#8C8A86]/55"
        >
          <span
            ref={(el) => {
              titleRefs.current[idx] = el;
            }}
            className="font-medium"
          />
          <span
            ref={(el) => {
              subRefs.current[idx] = el;
            }}
            className="ml-1 text-[9px] text-[#8C8A86]"
          />
        </div>
      ))}
    </div>
  );
}
