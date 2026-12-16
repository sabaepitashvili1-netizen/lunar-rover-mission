import { ArrowLeft, BookOpen, Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { StraightLineBaseline } from '../lib/astar.ts';
import {
  formatDistanceValue,
  getDistanceUnitLabel,
  type UnitSystem,
} from '../lib/settings.ts';
import type { RunMetrics } from '../types/mission.ts';

interface DebriefScreenProps {
  manualRun: RunMetrics | null;
  agentRun: RunMetrics | null;
  maxSlopeDeg: number;
  units?: UnitSystem;
  onBackToMission: () => void;
  onOpenSources: () => void;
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
  maxSlopeDeg,
  units = 'metric',
  onBackToMission,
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

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-[#8C8A86]/25">
        <div>
          <p className="text-xs text-[#8C8A86] mb-1.5">
            მისიის შედარება · დახრილობის ზღვარი{' '}
            <span className="font-mono tabular-nums text-[#E8EEF5]">
              {maxSlopeDeg}°
            </span>
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#E8EEF5] [text-wrap:balance]">
            ხელით მართვა და A* აგენტი
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToMission}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>მისიაზე დაბრუნება</span>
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
    </section>
  );
}
