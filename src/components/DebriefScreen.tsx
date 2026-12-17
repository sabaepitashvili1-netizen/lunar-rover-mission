import { ArrowLeft, BookOpen, Camera, Compass, Printer, RotateCcw, Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { StraightLineBaseline } from '../lib/astar.ts';
import { PHOTO_HONESTY_CAPTION } from '../lib/missionStore.ts';
import {
  formatDistanceValue,
  getDistanceUnitLabel,
  type UnitSystem,
} from '../lib/settings.ts';
import type {
  MissionReportRecord,
  MissionRunLog,
  MissionVerdictKind,
  RunMetrics,
  StoredMissionPhoto,
} from '../types/mission.ts';
import { PhotoGalleryPanel } from './PhotoGalleryPanel.tsx';

interface DebriefScreenProps {
  manualRun: RunMetrics | null;
  agentRun: RunMetrics | null;
  activeReport?: MissionReportRecord | null;
  photos?: StoredMissionPhoto[];
  onDeletePhoto?: (photoId: string) => void;
  maxSlopeDeg: number;
  units?: UnitSystem;
  onBackToMission: () => void;
  onStartNewMission?: () => void;
  onOpenSources: () => void;
}

const VERDICT_STYLE_MAP: Record<
  MissionVerdictKind,
  { border: string; text: string; badge: string }
> = {
  safe_success: {
    border: 'border-[#5FD0C5]/60',
    text: 'text-[#5FD0C5]',
    badge: 'უსაფრთხო',
  },
  completed_with_collisions: {
    border: 'border-[#E5533D]/70',
    text: 'text-[#E5533D]',
    badge: 'შეჯახებით',
  },
  stopped_by_user: {
    border: 'border-[#F2A541]/60',
    text: 'text-[#F2A541]',
    badge: 'შეჩერებული',
  },
  failed_safety: {
    border: 'border-[#E5533D]/70',
    text: 'text-[#E5533D]',
    badge: 'უსაფრთხოების გაჩერება',
  },
};

function RouteSnapshotSvg({ runLog }: { runLog: MissionRunLog }) {
  const gridSize = Math.max(2, runLog.gridSize || 15);
  const svgSize = 260;

  const { minH, maxH, step } = useMemo(() => {
    const heights = runLog.heights || [];
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < heights.length; i++) {
      if (heights[i] < lo) lo = heights[i];
      if (heights[i] > hi) hi = heights[i];
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo < 1e-3) {
      lo = 0;
      hi = 1;
    }
    return {
      minH: lo,
      maxH: hi,
      step: Math.max(1, Math.floor(gridSize / 40)),
    };
  }, [runLog.heights, gridSize]);

  const toCoord = (v: number) =>
    10 + (v / Math.max(1, gridSize - 1)) * (svgSize - 20);

  const planPoints = useMemo(
    () =>
      runLog.planPath
        .map((p) => `${toCoord(p.x).toFixed(1)},${toCoord(p.y).toFixed(1)}`)
        .join(' '),
    [runLog.planPath, gridSize]
  );

  const actualPoints = useMemo(
    () =>
      runLog.actualPath
        .map((p) => `${toCoord(p.x).toFixed(1)},${toCoord(p.y).toFixed(1)}`)
        .join(' '),
    [runLog.actualPath, gridSize]
  );

  const startPt = runLog.actualPath[0] ?? runLog.planPath[0] ?? null;
  const endPt =
    runLog.goalCell ??
    runLog.planPath[runLog.planPath.length - 1] ??
    runLog.actualPath[runLog.actualPath.length - 1] ??
    null;

  const cells: Array<{ x: number; y: number; shade: number }> = [];
  if (runLog.heights && runLog.heights.length === gridSize * gridSize) {
    for (let y = 0; y < gridSize; y += step) {
      for (let x = 0; x < gridSize; x += step) {
        const h = runLog.heights[y * gridSize + x];
        const norm = (h - minH) / (maxH - minH);
        const shade = Math.round(18 + norm * 52);
        cells.push({ x, y, shade });
      }
    }
  }
  const cellDrawSize = (step / Math.max(1, gridSize - 1)) * (svgSize - 20);

  return (
    <div className="border border-[#8C8A86]/25 bg-[#05070D] p-3">
      <div className="flex items-center justify-between gap-2 mb-2 text-[11px] text-[#8C8A86]">
        <span>მარშრუტის სქემა (გეგმა vs ფაქტობრივი)</span>
        <span className="font-mono tabular-nums">
          {gridSize}×{gridSize} · {runLog.cellMeters}მ
        </span>
      </div>
      <svg
        viewBox={`0 0 ${svgSize} ${svgSize}`}
        className="w-full max-w-[280px] mx-auto block border border-[#8C8A86]/25 bg-[#070A12]"
        role="img"
        aria-label="დაგეგმილი და ფაქტობრივად გავლილი მარშრუტის შედარება"
      >
        {cells.map((c) => (
          <rect
            key={`${c.x}_${c.y}`}
            x={toCoord(c.x) - cellDrawSize * 0.5}
            y={toCoord(c.y) - cellDrawSize * 0.5}
            width={cellDrawSize + 0.6}
            height={cellDrawSize + 0.6}
            fill={`rgb(${c.shade},${c.shade + 2},${c.shade + 6})`}
          />
        ))}

        {planPoints && (
          <polyline
            fill="none"
            stroke="#5FD0C5"
            strokeWidth={2.2}
            strokeDasharray="5 3"
            points={planPoints}
          />
        )}

        {actualPoints && (
          <polyline
            fill="none"
            stroke="#F2A541"
            strokeWidth={2.5}
            points={actualPoints}
          />
        )}

        {startPt && (
          <rect
            x={toCoord(startPt.x) - 4}
            y={toCoord(startPt.y) - 4}
            width={8}
            height={8}
            fill="#E8EEF5"
            stroke="#05070D"
            strokeWidth={1.2}
          />
        )}

        {endPt && !(runLog.waypoints && runLog.waypoints.length >= 2) && (
          <g transform={`translate(${toCoord(endPt.x)}, ${toCoord(endPt.y)})`}>
            <circle r={5.5} fill="none" stroke="#F2A541" strokeWidth={1.8} />
            <circle r={2} fill="#F2A541" />
          </g>
        )}

        {runLog.waypoints &&
          runLog.waypoints.length >= 2 &&
          runLog.waypoints.map((wp, idx) => {
            const cx = toCoord(wp.cell.x);
            const cy = toCoord(wp.cell.y);
            const color = idx === 0 ? '#E8EEF5' : '#5FD0C5';
            return (
              <g key={wp.id} transform={`translate(${cx}, ${cy})`}>
                <rect
                  x={-7}
                  y={-7}
                  width={14}
                  height={14}
                  fill="#05070D"
                  stroke={color}
                  strokeWidth={1.4}
                />
                <text
                  x={0}
                  y={3.2}
                  textAnchor="middle"
                  fontSize="9"
                  fontWeight="bold"
                  fontFamily="monospace"
                  fill={color}
                >
                  {wp.letter}
                </text>
              </g>
            );
          })}
      </svg>
      <div className="mt-2.5 flex flex-wrap items-center justify-center gap-4 text-[11px] text-[#8C8A86]">
        <span className="inline-flex items-center gap-1.5 text-[#5FD0C5]">
          <span className="inline-block w-3.5 h-0 border-t-2 border-dashed border-[#5FD0C5]" />
          გეგმა
        </span>
        <span className="inline-flex items-center gap-1.5 text-[#F2A541]">
          <span className="inline-block w-3.5 h-[2px] bg-[#F2A541]" />
          ფაქტობრივი
        </span>
        <span className="inline-flex items-center gap-1.5 text-[#E8EEF5]">
          <span className="inline-block w-2 h-2 bg-[#E8EEF5]" />
          საწყისი
        </span>
      </div>
    </div>
  );
}

function buildSlopePolyline(
  slopes: number[],
  width: number,
  height: number,
  maxY: number
): string {
  if (slopes.length === 0) return '';
  if (slopes.length === 1) {
    const y = height - (Math.min(maxY, slopes[0]) / maxY) * height;
    return `0,${y.toFixed(1)} ${width},${y.toFixed(1)}`;
  }
  return slopes
    .map((s, idx) => {
      const x = (idx / (slopes.length - 1)) * width;
      const y = height - (Math.min(maxY, s) / maxY) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export function DebriefScreen({
  manualRun,
  agentRun,
  activeReport = null,
  photos = [],
  onDeletePhoto,
  maxSlopeDeg,
  units = 'metric',
  onBackToMission,
  onStartNewMission,
  onOpenSources,
}: DebriefScreenProps) {
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const distUnit = getDistanceUnitLabel(units);
  const parDistanceKm =
    manualRun?.parDistanceKm ?? (agentRun?.found ? agentRun.distanceKm : undefined);
  const parCollisions = manualRun?.parCollisions ?? 0;

  const baseline: StraightLineBaseline | null =
    agentRun?.baseline ?? manualRun?.baseline ?? null;

  const chartW = 720;
  const chartH = 220;

  const maxChartSlope = useMemo(() => {
    const all = [
      maxSlopeDeg + 5,
      ...(manualRun?.stepSlopesDeg ?? []),
      ...(agentRun?.stepSlopesDeg ?? []),
    ];
    return Math.max(25, Math.ceil(Math.max(...all) / 5) * 5);
  }, [manualRun, agentRun, maxSlopeDeg]);

  const manualPoly = useMemo(
    () =>
      manualRun && manualRun.stepSlopesDeg.length > 0
        ? buildSlopePolyline(manualRun.stepSlopesDeg, chartW, chartH, maxChartSlope)
        : '',
    [manualRun, maxChartSlope]
  );

  const agentPoly = useMemo(
    () =>
      agentRun && agentRun.found && agentRun.stepSlopesDeg.length > 0
        ? buildSlopePolyline(agentRun.stepSlopesDeg, chartW, chartH, maxChartSlope)
        : '',
    [agentRun, maxChartSlope]
  );

  const limitY =
    chartH - (Math.min(maxChartSlope, maxSlopeDeg) / maxChartSlope) * chartH;

  const sampleAtPct = (
    slopes: number[] | undefined,
    pct: number
  ): number | null => {
    if (!slopes || slopes.length === 0) return null;
    const idx = Math.min(
      slopes.length - 1,
      Math.max(0, Math.round(pct * (slopes.length - 1)))
    );
    return slopes[idx];
  };

  const hoverManualSlope =
    hoverPct !== null ? sampleAtPct(manualRun?.stepSlopesDeg, hoverPct) : null;
  const hoverAgentSlope =
    hoverPct !== null && agentRun?.found
      ? sampleAtPct(agentRun.stepSlopesDeg, hoverPct)
      : null;

  const verdictStyle = activeReport
    ? VERDICT_STYLE_MAP[activeReport.verdictKind]
    : null;

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-[#8C8A86]/25">
        <div>
          <p className="text-xs text-[#8C8A86] mb-1.5">
            {activeReport ? (
              <>
                მისიის ანგარიში ·{' '}
                <span className="font-mono tabular-nums text-[#E8EEF5]">
                  {new Date(activeReport.createdAtIso).toLocaleString('ka-GE')}
                </span>{' '}
                · {activeReport.runLog.siteLabel}
              </>
            ) : (
              <>
                მისიის შედარება · დახრილობის ზღვარი{' '}
                <span className="font-mono tabular-nums text-[#E8EEF5]">
                  {maxSlopeDeg}°
                </span>
              </>
            )}
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#E8EEF5] [text-wrap:balance]">
            {activeReport ? 'ავტონომიური მისიის ანგარიში' : 'ხელით მართვა და A* აგენტი'}
          </h1>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2.5">
          {onStartNewMission && (
            <button
              type="button"
              onClick={onStartNewMission}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>ახალი მისია</span>
            </button>
          )}

          <button
            type="button"
            onClick={onBackToMission}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              onStartNewMission
                ? 'border border-[#8C8A86]/40 text-[#E8EEF5] hover:border-[#E8EEF5]'
                : 'bg-[#F2A541] text-[#05070D] hover:bg-[#F2A541]/90'
            }`}
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>მისიაზე დაბრუნება</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2 border border-[#8C8A86]/40 text-xs font-medium text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            <span>ბეჭდვა/PDF</span>
          </button>

          <button
            type="button"
            onClick={onOpenSources}
            className="inline-flex items-center gap-2 px-4 py-2 border border-[#8C8A86]/40 text-xs font-medium text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>წყაროები</span>
          </button>
        </div>
      </div>

      {/* Autonomous Task Cycle Report */}
      {activeReport && verdictStyle && (
        <div className="space-y-6">
          <div className={`border ${verdictStyle.border} bg-[#05070D] p-5 space-y-2`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={`text-xs font-semibold uppercase tracking-wide ${verdictStyle.text}`}>
                {verdictStyle.badge}
              </span>
              <span className="text-[11px] font-mono text-[#8C8A86]">
                {activeReport.aiGenerated
                  ? 'AI ანალიზი (ჟურნალის მონაცემებზე დაფუძნებული)'
                  : 'ტელემეტრიული ანგარიში'}
              </span>
            </div>
            <p className={`text-lg font-semibold ${verdictStyle.text}`}>
              {activeReport.verdictTitle}
            </p>
            <p className="text-xs text-[#E8EEF5]">
              დავალება:{' '}
              <span className="text-[#8C8A86]">«{activeReport.runLog.taskText}»</span>
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)] gap-6 items-start">
            <RouteSnapshotSvg runLog={activeReport.runLog} />

            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-[#8C8A86]/25 border border-[#8C8A86]/25">
                <div className="bg-[#05070D] p-3">
                  <span className="block text-[11px] text-[#8C8A86]">გეგმური მანძილი</span>
                  <span className="font-mono tabular-nums text-sm text-[#5FD0C5]">
                    {formatDistanceValue(activeReport.runLog.planDistanceKm, units, 2)} {distUnit}
                  </span>
                </div>
                <div className="bg-[#05070D] p-3">
                  <span className="block text-[11px] text-[#8C8A86]">ფაქტობრივი მანძილი</span>
                  <span className="font-mono tabular-nums text-sm text-[#F2A541]">
                    {formatDistanceValue(activeReport.runLog.actualDistanceKm, units, 2)} {distUnit}
                  </span>
                </div>
                <div className="bg-[#05070D] p-3">
                  <span className="block text-[11px] text-[#8C8A86]">ხანგრძლივობა</span>
                  <span className="font-mono tabular-nums text-sm text-[#E8EEF5]">
                    {activeReport.runLog.elapsedSec.toFixed(1)} წმ
                  </span>
                </div>
                <div className="bg-[#05070D] p-3">
                  <span className="block text-[11px] text-[#8C8A86]">შეჯახებები</span>
                  <span
                    className={`font-mono tabular-nums text-sm ${
                      activeReport.runLog.collisions > 0 ? 'text-[#E5533D]' : 'text-[#5FD0C5]'
                    }`}
                  >
                    {activeReport.runLog.collisions}
                  </span>
                </div>
                <div className="bg-[#05070D] p-3">
                  <span className="block text-[11px] text-[#8C8A86]">გეგმური / ფაქტ. დახრა</span>
                  <span className="font-mono tabular-nums text-sm text-[#E8EEF5]">
                    {activeReport.runLog.planMaxSlopeDeg.toFixed(1)}° /{' '}
                    {activeReport.runLog.actualMaxSlopeDeg.toFixed(1)}°
                  </span>
                </div>
                <div className="bg-[#05070D] p-3">
                  <span className="block text-[11px] text-[#8C8A86]">დახრის ზღვარი</span>
                  <span className="font-mono tabular-nums text-sm text-[#E8EEF5]">
                    {activeReport.runLog.maxSlopeLimitDeg}°
                  </span>
                </div>
                <div className="bg-[#05070D] p-3">
                  <span className="block text-[11px] text-[#8C8A86]">ხელახალი გეგმვა</span>
                  <span className="font-mono tabular-nums text-sm text-[#E8EEF5]">
                    {activeReport.runLog.replans}
                  </span>
                </div>
                <div className="bg-[#05070D] p-3">
                  <span className="block text-[11px] text-[#8C8A86]">არიდებული ქვა / კრატერი</span>
                  <span className="font-mono tabular-nums text-sm text-[#5FD0C5]">
                    {activeReport.runLog.rocksAvoided} / {activeReport.runLog.craterRimsAvoided}
                  </span>
                </div>
              </div>

              {(() => {
                const legs = activeReport.runLog.legs ?? activeReport.legs ?? [];
                const visitedOrder =
                  activeReport.runLog.visitedOrder ?? activeReport.visitedOrder ?? [];
                const returnToStart =
                  activeReport.runLog.returnToStart ?? activeReport.returnToStart ?? false;
                if (legs.length === 0) return null;

                const statusLabel = (s: string) => {
                  if (s === 'completed') return { text: 'შესრულდა', cls: 'text-[#5FD0C5]' };
                  if (s === 'skipped') return { text: 'გამოტოვდა', cls: 'text-[#F2A541]' };
                  if (s === 'stopped') return { text: 'შეჩერდა', cls: 'text-[#F2A541]' };
                  if (s === 'failed') return { text: 'ჩაიშალა', cls: 'text-[#E5533D]' };
                  if (s === 'active') return { text: 'მიმდინარე', cls: 'text-[#5FD0C5]' };
                  return { text: 'მოლოდინში', cls: 'text-[#8C8A86]' };
                };

                return (
                  <div className="border border-[#8C8A86]/25 bg-[#05070D] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-xs font-semibold text-[#5FD0C5]">
                        ეტაპების ანგარიში ({legs.length} ეტაპი)
                      </h2>
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        {visitedOrder.length > 0 && (
                          <span className="font-mono tabular-nums text-[#E8EEF5]">
                            მონახულებული წერტილები: {visitedOrder.join(' → ')}
                          </span>
                        )}
                        {returnToStart && (
                          <span className="border border-[#5FD0C5]/40 px-1.5 py-0.5 text-[#5FD0C5]">
                            დაბრუნება A-ში
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="overflow-x-auto border border-[#8C8A86]/20">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#8C8A86]/20 text-[#8C8A86]">
                            <th className="py-2 px-2.5">ეტაპი</th>
                            <th className="py-2 px-2.5">სტატუსი</th>
                            <th className="py-2 px-2.5">გეგმ. / ფაქტ.</th>
                            <th className="py-2 px-2.5">მაქს. დახრა</th>
                            <th className="py-2 px-2.5">შეჯახ. / გადაგ.</th>
                            <th className="py-2 px-2.5">ფოტო</th>
                            <th className="py-2 px-2.5">დრო</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#8C8A86]/15 font-mono tabular-nums">
                          {legs.map((leg) => {
                            const st = statusLabel(leg.status);
                            return (
                              <tr key={`${leg.legIndex}_${leg.fromLetter}_${leg.toLetter}`}>
                                <td className="py-2 px-2.5 font-sans text-[#E8EEF5]">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span
                                      className="inline-block w-2 h-2 shrink-0"
                                      style={{ backgroundColor: leg.colorHex ?? '#5FD0C5' }}
                                    />
                                    <span className="font-mono font-semibold">
                                      {leg.fromLetter} → {leg.toLetter}
                                    </span>
                                  </span>
                                  {leg.failureReason && (
                                    <span className="block text-[10px] text-[#E5533D] mt-0.5">
                                      {leg.failureReason}
                                    </span>
                                  )}
                                </td>
                                <td className={`py-2 px-2.5 font-sans ${st.cls}`}>{st.text}</td>
                                <td className="py-2 px-2.5 text-[#E8EEF5]">
                                  {formatDistanceValue(leg.plannedDistanceKm, units, 2)} /{' '}
                                  {formatDistanceValue(leg.actualDistanceKm, units, 2)} {distUnit}
                                </td>
                                <td className="py-2 px-2.5 text-[#E8EEF5]">
                                  {leg.plannedMaxSlopeDeg.toFixed(1)}° / {leg.actualMaxSlopeDeg.toFixed(1)}°
                                </td>
                                <td className="py-2 px-2.5 text-[#E8EEF5]">
                                  {leg.collisions} / {leg.replans}
                                </td>
                                <td className="py-2 px-2.5 text-[#5FD0C5]">
                                  {leg.photosCount}
                                </td>
                                <td className="py-2 px-2.5 text-[#8C8A86]">
                                  {leg.elapsedSec.toFixed(1)} წმ
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              <div className="border border-[#8C8A86]/25 bg-[#05070D] p-4 space-y-2">
                <h2 className="text-xs font-semibold text-[#F2A541] flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>რა წავიდა არასწორად და რატომ</span>
                </h2>
                <p className="text-xs text-[#E8EEF5] leading-relaxed">
                  {activeReport.whatWentWrong}
                </p>
              </div>

              <div className="border border-[#8C8A86]/25 bg-[#05070D] p-4 space-y-2">
                <h2 className="text-xs font-semibold text-[#8C8A86]">
                  აგენტის სრული ანგარიში
                </h2>
                <p className="text-xs text-[#E8EEF5] whitespace-pre-line leading-relaxed">
                  {activeReport.agentReportText}
                </p>
              </div>

              {activeReport.runLog.events.length > 0 && (
                <div className="border border-[#8C8A86]/25 bg-[#05070D] p-4 space-y-2">
                  <h2 className="text-xs font-semibold text-[#8C8A86]">
                    მოვლენების ჟურნალი ({activeReport.runLog.events.length})
                  </h2>
                  <ul className="space-y-1 max-h-40 overflow-y-auto text-xs">
                    {activeReport.runLog.events.map((ev, i) => (
                      <li key={`${ev.tSec}_${i}`} className="flex items-start gap-2 text-[#E8EEF5]">
                        <span className="font-mono tabular-nums text-[#8C8A86] shrink-0">
                          {ev.tSec.toFixed(1)}წმ
                        </span>
                        <span>{ev.messageKa}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="border border-[#F2A541]/40 bg-[#05070D] px-4 py-3 text-xs text-[#8C8A86] leading-relaxed">
                {activeReport.statisticalRocksNote}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rover Mast Camera Photos & Traceable Simulation Metadata */}
      {(activeReport || photos.length > 0) && (() => {
        const summaryPhotos =
          activeReport?.photos ?? activeReport?.runLog.photos ?? [];
        const totalCount =
          photos.length > 0
            ? photos.length
            : activeReport?.photosCount ??
              activeReport?.runLog.photosCount ??
              summaryPhotos.length;

        return (
          <div className="border border-[#8C8A86]/25 bg-[#05070D] p-5 space-y-4">
            {photos.length > 0 ? (
              <PhotoGalleryPanel
                photos={photos}
                onDeletePhoto={onDeletePhoto}
                title={`როვერის კამერის ფოტოები (${totalCount})`}
              />
            ) : summaryPhotos.length > 0 ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#E8EEF5] flex items-center gap-2">
                    <Camera className="w-4 h-4 text-[#F2A541]" aria-hidden="true" />
                    <span>როვერის კამერის ფოტოები ({totalCount})</span>
                  </h2>
                  <span className="text-[11px] font-mono text-[#F2A541]">
                    {PHOTO_HONESTY_CAPTION}
                  </span>
                </div>
                <div className="overflow-x-auto border border-[#8C8A86]/20">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#8C8A86]/20 text-[#8C8A86]">
                        <th className="py-2 px-3">#</th>
                        <th className="py-2 px-3">აღწერა</th>
                        <th className="py-2 px-3">ტრიგერი</th>
                        <th className="py-2 px-3">UTC დრო</th>
                        <th className="py-2 px-3">კოორდინატი</th>
                        <th className="py-2 px-3">დახრა</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#8C8A86]/15 font-mono tabular-nums">
                      {summaryPhotos.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2 px-3 text-[#8C8A86]">#{p.sequence}</td>
                          <td className="py-2 px-3 font-sans text-[#E8EEF5]">{p.label}</td>
                          <td className="py-2 px-3 font-sans text-[#5FD0C5]">
                            {p.trigger === 'scheduled'
                              ? 'ავტო'
                              : p.trigger === 'agent'
                                ? 'აგენტი'
                                : 'ხელით'}
                          </td>
                          <td className="py-2 px-3 text-[#8C8A86]">{p.timeUtc}</td>
                          <td className="py-2 px-3 text-[#E8EEF5]">
                            {p.latDeg.toFixed(4)}°, {p.lonDeg.toFixed(4)}°
                          </td>
                          <td className="py-2 px-3 text-[#E8EEF5]">{p.slopeDeg.toFixed(1)}°</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-[#8C8A86]">
                  <Camera className="w-4 h-4 text-[#8C8A86]" aria-hidden="true" />
                  <span>ამ მისიაში როვერის კამერის ფოტოები არ გადაღებულა (0 კადრი).</span>
                </div>
                <span className="font-mono text-[11px] text-[#F2A541]">
                  {PHOTO_HONESTY_CAPTION}
                </span>
              </div>
            )}
          </div>
        );
      })()}

      {/* Star Rating & Planner Par Summary */}
      {manualRun && manualRun.stars && (
        <div className="border border-[#F2A541]/45 bg-[#05070D] p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs text-[#8C8A86]">
              {manualRun.missionTitle || 'მისიის შეფასება'}
            </p>
            <div className="flex items-center gap-1.5" aria-label={`${manualRun.stars} ვარსკვლავი 3-დან`}>
              {[1, 2, 3].map((idx) => (
                <Star
                  key={idx}
                  className={`w-5 h-5 ${
                    idx <= (manualRun.stars ?? 0)
                      ? 'text-[#F2A541] fill-[#F2A541]'
                      : 'text-[#8C8A86]/35'
                  }`}
                  aria-hidden="true"
                />
              ))}
              <span className="ml-2 text-sm font-semibold text-[#E8EEF5]">
                <span className="font-mono tabular-nums">{manualRun.stars}</span> / 3 ვარსკვლავი
              </span>
            </div>
          </div>

          {parDistanceKm !== undefined && parDistanceKm > 0 && (
            <div className="flex flex-wrap items-center gap-6 text-xs">
              <div>
                <span className="text-[#8C8A86] block">ნორმა (A* Par მანძილი)</span>
                <span className="font-mono tabular-nums text-sm font-semibold text-[#5FD0C5]">
                  {formatDistanceValue(parDistanceKm, units, 2)} {distUnit}
                </span>
              </div>
              <div>
                <span className="text-[#8C8A86] block">ნორმა (შეჯახებები)</span>
                <span className="font-mono tabular-nums text-sm font-semibold text-[#5FD0C5]">
                  {parCollisions}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Comparison Table */}
      <div className="border border-[#8C8A86]/25 bg-[#05070D] overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#8C8A86]/25 text-xs text-[#8C8A86]">
              <th className="py-3.5 px-4 font-medium">მაჩვენებელი</th>
              <th className="py-3.5 px-4 font-medium text-[#E8EEF5]">ხელით მართვა</th>
              <th className="py-3.5 px-4 font-medium text-[#5FD0C5]">A* აგენტი</th>
              <th className="py-3.5 px-4 font-medium">სწორი ხაზის ბაზა</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#8C8A86]/15 text-sm">
            <tr>
              <td className="py-3.5 px-4 text-[#E8EEF5]">სტატუსი</td>
              <td className="py-3.5 px-4 text-xs">
                {manualRun ? (
                  <span className="text-[#5FD0C5]">დასრულებულია</span>
                ) : (
                  <span className="text-[#8C8A86]">არ ჩატარებულა</span>
                )}
              </td>
              <td className="py-3.5 px-4 text-xs">
                {agentRun ? (
                  agentRun.found ? (
                    <span className="text-[#5FD0C5]">უსაფრთხო გზა ნაპოვნია</span>
                  ) : (
                    <span className="text-[#E5533D]">უსაფრთხო გზა არ არსებობს</span>
                  )
                ) : (
                  <span className="text-[#8C8A86]">არ ჩატარებულა</span>
                )}
              </td>
              <td className="py-3.5 px-4 text-xs">
                {baseline ? (
                  baseline.unsafeSegments === 0 ? (
                    <span className="text-[#5FD0C5]">სახიფათო სეგმენტები არ არის</span>
                  ) : (
                    <span className="text-[#E5533D]">
                      <span className="font-mono tabular-nums">
                        {baseline.unsafeSegments}
                      </span>{' '}
                      სახიფათო სეგმენტი
                    </span>
                  )
                ) : (
                  <span className="text-[#8C8A86]">—</span>
                )}
              </td>
            </tr>

            <tr>
              <td className="py-3.5 px-4 text-[#E8EEF5]">გავლილი მანძილი (სრული)</td>
              <td className="py-3.5 px-4 text-[#E8EEF5]">
                {manualRun ? (
                  <>
                    <span className="font-mono tabular-nums">
                      {formatDistanceValue(manualRun.distanceKm, units, 2)}
                    </span>{' '}
                    <span className="text-xs text-[#8C8A86]">{distUnit}</span>
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td className="py-3.5 px-4 text-[#5FD0C5]">
                {agentRun && agentRun.found ? (
                  <>
                    <span className="font-mono tabular-nums">
                      {formatDistanceValue(agentRun.distanceKm, units, 2)}
                    </span>{' '}
                    <span className="text-xs text-[#8C8A86]">{distUnit}</span>
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td className="py-3.5 px-4 text-[#8C8A86]">
                {baseline ? (
                  <>
                    <span className="font-mono tabular-nums">
                      {formatDistanceValue(baseline.distanceKm, units, 2)}
                    </span>{' '}
                    <span className="text-xs">{distUnit}</span>
                  </>
                ) : (
                  '—'
                )}
              </td>
            </tr>

            <tr>
              <td className="py-3.5 px-4 text-[#E8EEF5]">გლობალური A* / ლოკალური შემოვლები</td>
              <td className="py-3.5 px-4 text-xs text-[#8C8A86]">ხელით მართვა</td>
              <td className="py-3.5 px-4 text-xs text-[#5FD0C5]">
                {agentRun && agentRun.found ? (
                  <div className="space-y-0.5">
                    <div>
                      A* მარშრუტი:{' '}
                      <span className="font-mono tabular-nums text-[#E8EEF5]">
                        {formatDistanceValue(
                          agentRun.globalDistanceKm ?? agentRun.distanceKm,
                          units,
                          2
                        )}{' '}
                        {distUnit}
                      </span>
                    </div>
                    <div className="text-[#F2A541]">
                      ლოკალური შემოვლა:{' '}
                      <span className="font-mono tabular-nums">
                        {agentRun.localDetours ?? 0}
                      </span>{' '}
                      (
                      <span className="font-mono tabular-nums">
                        {Math.round(agentRun.localDetourMeters ?? 0)}
                      </span>{' '}
                      მ)
                    </div>
                  </div>
                ) : (
                  '—'
                )}
              </td>
              <td className="py-3.5 px-4 text-xs text-[#8C8A86]">—</td>
            </tr>

            <tr>
              <td className="py-3.5 px-4 text-[#E8EEF5]">ხელახალი გეგმვები (Re-plans)</td>
              <td className="py-3.5 px-4 text-xs text-[#8C8A86]">—</td>
              <td className="py-3.5 px-4 font-mono tabular-nums text-[#E8EEF5]">
                {agentRun && agentRun.found ? agentRun.replans ?? 0 : '—'}
              </td>
              <td className="py-3.5 px-4 text-xs text-[#8C8A86]">—</td>
            </tr>

            <tr>
              <td className="py-3.5 px-4 text-[#E8EEF5]">არიდებული ქვები / კრატერის კიდეები</td>
              <td className="py-3.5 px-4 text-xs text-[#8C8A86]">მძღოლის მანევრი</td>
              <td className="py-3.5 px-4 text-xs text-[#5FD0C5] font-mono tabular-nums">
                {agentRun && agentRun.found
                  ? `ქვა: ${agentRun.rocksAvoided ?? 0} · კრატერი: ${agentRun.craterRimsAvoided ?? 0}`
                  : '—'}
              </td>
              <td className="py-3.5 px-4 text-xs text-[#8C8A86]">—</td>
            </tr>

            <tr>
              <td className="py-3.5 px-4 text-[#E8EEF5]">ასვლა / რისკის შეფასება</td>
              <td className="py-3.5 px-4 text-xs text-[#8C8A86]">—</td>
              <td className="py-3.5 px-4 text-xs text-[#E8EEF5] font-mono tabular-nums">
                {agentRun && agentRun.found
                  ? `+${Math.round(agentRun.uphillMeters ?? 0)} მ · რისკი ${agentRun.riskScore ?? 0}/100`
                  : '—'}
              </td>
              <td className="py-3.5 px-4 text-xs text-[#8C8A86]">—</td>
            </tr>

            <tr>
              <td className="py-3.5 px-4 text-[#E8EEF5]">შეჯახებები (ფერდობი / ქვა)</td>
              <td className="py-3.5 px-4 font-mono tabular-nums text-[#E8EEF5]">
                {manualRun ? manualRun.collisions : '—'}
              </td>
              <td className="py-3.5 px-4 font-mono tabular-nums text-[#E8EEF5]">
                {agentRun && agentRun.found ? agentRun.collisions : '—'}
              </td>
              <td className="py-3.5 px-4 text-[#E5533D]">
                {baseline ? (
                  <>
                    <span className="font-mono tabular-nums">
                      {baseline.unsafeSegments}
                    </span>{' '}
                    <span className="text-xs">სეგმ.</span>
                  </>
                ) : (
                  '—'
                )}
              </td>
            </tr>

            <tr>
              <td className="py-3.5 px-4 text-[#E8EEF5]">მაქსიმალური დახრილობა</td>
              <td className="py-3.5 px-4 font-mono tabular-nums text-[#E8EEF5]">
                {manualRun ? `${manualRun.steepestSlopeDeg.toFixed(2)}°` : '—'}
              </td>
              <td className="py-3.5 px-4 font-mono tabular-nums text-[#5FD0C5]">
                {agentRun && agentRun.found
                  ? `${agentRun.steepestSlopeDeg.toFixed(2)}°`
                  : '—'}
              </td>
              <td className="py-3.5 px-4 font-mono tabular-nums text-[#8C8A86]">
                {baseline ? `${baseline.steepestSlopeDeg.toFixed(2)}°` : '—'}
              </td>
            </tr>

            <tr>
              <td className="py-3.5 px-4 text-[#E8EEF5]">დრო / შემოწმებული უჯრები</td>
              <td className="py-3.5 px-4 text-[#E8EEF5]">
                {manualRun ? (
                  <>
                    <span className="font-mono tabular-nums">
                      {(manualRun.elapsedMs / 1000).toFixed(1)}
                    </span>{' '}
                    <span className="text-xs text-[#8C8A86]">წმ</span>
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td className="py-3.5 px-4 text-[#E8EEF5]">
                {agentRun ? (
                  <>
                    <span className="font-mono tabular-nums">
                      {(agentRun.elapsedMs / 1000).toFixed(1)}
                    </span>{' '}
                    <span className="text-xs text-[#8C8A86]">წმ ·</span>{' '}
                    <span className="font-mono tabular-nums">
                      {agentRun.exploredCount ?? 0}
                    </span>{' '}
                    <span className="text-xs text-[#8C8A86]">უჯრა</span>
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td className="py-3.5 px-4 text-[#8C8A86]">
                {baseline ? (
                  <>
                    <span className="font-mono tabular-nums">
                      {baseline.segmentCount}
                    </span>{' '}
                    <span className="text-xs">სეგმ.</span>
                  </>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Slope Profile SVG Chart */}
      <div className="border border-[#8C8A86]/25 bg-[#05070D] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[#E8EEF5]">
              ნაბიჯების დახრილობის პროფილი
            </h2>
            <p className="text-xs text-[#8C8A86]">
              დახრილობა გავლილი გზის პროგრესის მიხედვით
            </p>
          </div>

          <div className="flex items-center gap-4 text-xs text-[#E8EEF5]">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3.5 h-[2px] bg-[#E8EEF5]" />
              ხელით
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#5FD0C5]">
              <span className="inline-block w-3.5 h-[2px] bg-[#5FD0C5]" />
              A* აგენტი
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#E5533D]">
              <span className="inline-block w-3.5 h-[1px] border-t border-dashed border-[#E5533D]" />
              ზღვარი (<span className="font-mono tabular-nums">{maxSlopeDeg}°</span>)
            </span>
          </div>
        </div>

        {!manualPoly && !agentPoly ? (
          <p className="text-sm text-[#8C8A86] py-10 text-center">
            გრაფიკის სანახავად დაასრულეთ ხელით მართვა ან გაუშვით A* აგენტი.
          </p>
        ) : (
          <div>
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="w-full h-56 overflow-visible border border-[#8C8A86]/20 bg-[#05070D]"
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const pct = Math.min(
                  1,
                  Math.max(0, (e.clientX - rect.left) / rect.width)
                );
                setHoverPct(pct);
              }}
              onMouseLeave={() => setHoverPct(null)}
            >
              {[0.25, 0.5, 0.75].map((frac) => (
                <line
                  key={frac}
                  x1={0}
                  y1={chartH * frac}
                  x2={chartW}
                  y2={chartH * frac}
                  stroke="rgba(140, 138, 134, 0.16)"
                  strokeWidth={1}
                />
              ))}

              <line
                x1={0}
                y1={limitY}
                x2={chartW}
                y2={limitY}
                stroke="#E5533D"
                strokeWidth={1.25}
                strokeDasharray="5 5"
              />

              {manualPoly && (
                <polyline
                  fill="none"
                  stroke="#E8EEF5"
                  strokeWidth={2}
                  points={manualPoly}
                />
              )}

              {agentPoly && (
                <polyline
                  fill="none"
                  stroke="#5FD0C5"
                  strokeWidth={2.2}
                  points={agentPoly}
                />
              )}

              {hoverPct !== null && (
                <line
                  x1={hoverPct * chartW}
                  y1={0}
                  x2={hoverPct * chartW}
                  y2={chartH}
                  stroke="rgba(232, 238, 245, 0.45)"
                  strokeWidth={1}
                />
              )}
            </svg>

            <div className="mt-2.5 flex flex-wrap items-center justify-between text-xs text-[#8C8A86]">
              <span>
                მაქს. ღერძი:{' '}
                <span className="font-mono tabular-nums text-[#E8EEF5]">
                  {maxChartSlope}°
                </span>
              </span>
              {hoverPct !== null ? (
                <span className="text-[#E8EEF5]">
                  პროგრესი{' '}
                  <span className="font-mono tabular-nums">
                    {(hoverPct * 100).toFixed(0)}%
                  </span>
                  {hoverManualSlope !== null && (
                    <>
                      {' '}
                      · ხელით:{' '}
                      <span className="font-mono tabular-nums">
                        {hoverManualSlope.toFixed(1)}°
                      </span>
                    </>
                  )}
                  {hoverAgentSlope !== null && (
                    <>
                      {' '}
                      · A*:{' '}
                      <span className="font-mono tabular-nums text-[#5FD0C5]">
                        {hoverAgentSlope.toFixed(1)}°
                      </span>
                    </>
                  )}
                </span>
              ) : (
                <span>მიიტანეთ კურსორი გრაფიკზე ზუსტი მნიშვნელობების სანახავად</span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Honest Data Resolution & Statistical Rocks Disclosure */}
      <div className="border border-[#F2A541]/35 bg-[#05070D] px-4 py-3 text-xs text-[#8C8A86] leading-relaxed">
        <span className="text-[#F2A541] font-medium">მონაცემთა პატიოსნება:</span>{' '}
        რელიეფის სიმაღლეები, კრატერების სიმრუდე და დახრილობები გამოითვლება NASA LRO LOLA DEM მონაცემებიდან,
        ხოლო ქვების განაწილება სტატისტიკურია; რუკის გარჩევადობაზე (5 მ / 80 მ / გლობალური ბადე) მცირე ზომის ფერდობები და მიკრო-ორმოები უხილავია.
      </div>
    </section>
  );
}
