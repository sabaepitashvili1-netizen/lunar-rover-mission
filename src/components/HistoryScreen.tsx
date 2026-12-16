import { ArrowRight, History, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  formatDistanceValue,
  getDistanceUnitLabel,
  type UnitSystem,
} from '../lib/settings.ts';
import type { MissionReportRecord, MissionVerdictKind } from '../types/mission.ts';

interface HistoryScreenProps {
  reports: MissionReportRecord[];
  units?: UnitSystem;
  onSelectReport: (report: MissionReportRecord) => void;
  onClearHistory: () => void;
  onStartNewMission: () => void;
}

const VERDICT_META: Record<
  MissionVerdictKind,
  { accent: string; text: string; shortLabel: string }
> = {
  safe_success: {
    accent: 'bg-[#5FD0C5]',
    text: 'text-[#5FD0C5]',
    shortLabel: 'უსაფრთხო',
  },
  completed_with_collisions: {
    accent: 'bg-[#E5533D]',
    text: 'text-[#E5533D]',
    shortLabel: 'შეჯახებით',
  },
  stopped_by_user: {
    accent: 'bg-[#F2A541]',
    text: 'text-[#F2A541]',
    shortLabel: 'შეჩერებული',
  },
  failed_safety: {
    accent: 'bg-[#E5533D]',
    text: 'text-[#E5533D]',
    shortLabel: 'გაჩერდა',
  },
};

export function HistoryScreen({
  reports,
  units = 'metric',
  onSelectReport,
  onClearHistory,
  onStartNewMission,
}: HistoryScreenProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const distUnit = getDistanceUnitLabel(units);

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-[#8C8A86]/25">
        <div>
          <p className="text-xs text-[#8C8A86] mb-1.5 flex items-center gap-2">
            <History className="w-3.5 h-3.5 text-[#5FD0C5]" aria-hidden="true" />
            <span>შენახული ანგარიშები (ბოლო 10)</span>
            <span className="font-mono tabular-nums text-[#E8EEF5]">
              {reports.length} / 10
            </span>
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#E8EEF5]">
            მისიების ისტორია
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onStartNewMission}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>ახალი მისია</span>
          </button>

          {reports.length > 0 && (
            !confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 border border-[#8C8A86]/40 text-xs font-medium text-[#8C8A86] hover:text-[#E5533D] hover:border-[#E5533D]/60 rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>გასუფთავება</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClear(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#E5533D] bg-[#E5533D]/15 text-xs font-semibold text-[#E5533D] rounded-sm hover:bg-[#E5533D]/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>დადასტურება: წაშლა</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-3 py-2 border border-[#8C8A86]/35 text-xs text-[#8C8A86] hover:text-[#E8EEF5] rounded-sm transition-colors cursor-pointer"
                >
                  გაუქმება
                </button>
              </div>
            )
          )}
        </div>
      </div>

      {reports.length === 0 ? (
        <div className="border border-[#8C8A86]/25 bg-[#05070D] p-10 text-center space-y-4">
          <p className="text-sm text-[#8C8A86]">
            შენახული ავტონომიური მისიის ანგარიშები ჯერ არ არის.
          </p>
          <p className="text-xs text-[#8C8A86]/80">
            მთავარ ეკრანზე შეიყვანეთ დავალება, დაამტკიცეთ გეგმა და გაუშვით როვერი — დასრულების შემდეგ ანგარიში ავტომატურად შეინახება აქ.
          </p>
          <div>
            <button
              type="button"
              onClick={onStartNewMission}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 transition-colors cursor-pointer"
            >
              <span>პირველი მისიის დაწყება</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="border border-[#8C8A86]/25 divide-y divide-[#8C8A86]/20 bg-[#05070D]">
          {reports.map((report) => {
            const meta = VERDICT_META[report.verdictKind];
            return (
              <div
                key={report.id}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#E8EEF5]/[0.02] transition-colors"
              >
                <div className="min-w-0 flex items-start gap-3.5">
                  <span
                    className={`w-1 self-stretch shrink-0 ${meta.accent}`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                      <span className={`font-semibold ${meta.text}`}>
                        {meta.shortLabel}
                      </span>
                      <span className="font-mono tabular-nums text-[#8C8A86]">
                        {new Date(report.createdAtIso).toLocaleString('ka-GE')}
                      </span>
                      <span className="text-[#8C8A86]">
                        {report.runLog.siteLabel}
                      </span>
                    </div>

                    <p className="text-sm font-medium text-[#E8EEF5] truncate">
                      {report.runLog.taskText}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono tabular-nums text-[#8C8A86]">
                      <span>
                        მანძილი:{' '}
                        <span className="text-[#E8EEF5]">
                          {formatDistanceValue(report.runLog.actualDistanceKm, units, 2)}
                        </span>
                        /{formatDistanceValue(report.runLog.planDistanceKm, units, 2)} {distUnit}
                      </span>
                      <span>
                        მაქს. დახრა:{' '}
                        <span className="text-[#E8EEF5]">
                          {report.runLog.actualMaxSlopeDeg.toFixed(1)}°
                        </span>
                      </span>
                      <span>
                        შეჯახება:{' '}
                        <span
                          className={
                            report.runLog.collisions > 0 ? 'text-[#E5533D]' : 'text-[#5FD0C5]'
                          }
                        >
                          {report.runLog.collisions}
                        </span>
                      </span>
                      <span>
                        გადაგეგმვა:{' '}
                        <span className="text-[#E8EEF5]">{report.runLog.replans}</span>
                      </span>
                      <span>
                        დრო:{' '}
                        <span className="text-[#E8EEF5]">
                          {report.runLog.elapsedSec.toFixed(1)}წმ
                        </span>
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectReport(report)}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2 border border-[#8C8A86]/40 text-xs font-medium text-[#E8EEF5] hover:border-[#F2A541] hover:text-[#F2A541] rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>ანგარიშის ნახვა</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
