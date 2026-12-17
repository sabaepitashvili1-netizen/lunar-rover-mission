import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Download,
  FolderOpen,
  HardDrive,
  History,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import {
  buildMissionZipBlob,
  supportsDirectoryPicker,
  triggerBlobDownload,
  writeMissionFolderToDisk,
} from '../lib/missionExport.ts';
import {
  getMissionPhotos,
  PHOTO_HONESTY_CAPTION,
  type MissionFolderRecord,
  type StorageQuotaStatus,
} from '../lib/missionStore.ts';
import {
  formatDistanceValue,
  getDistanceUnitLabel,
  type UnitSystem,
} from '../lib/settings.ts';
import type { MissionVerdictKind } from '../types/mission.ts';

interface HistoryScreenProps {
  folders: MissionFolderRecord[];
  quota: StorageQuotaStatus | null;
  loading?: boolean;
  storageError?: string | null;
  units?: UnitSystem;
  onOpenFolder: (folder: MissionFolderRecord) => void;
  onDeleteFolder: (missionId: string) => void;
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

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 მბ';
  return `${(bytes / (1024 * 1024)).toFixed(1)} მბ`;
}

export function HistoryScreen({
  folders,
  quota,
  loading = false,
  storageError = null,
  units = 'metric',
  onOpenFolder,
  onDeleteFolder,
  onClearHistory,
  onStartNewMission,
}: HistoryScreenProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyMissionId, setBusyMissionId] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<{
    kind: 'ok' | 'error';
    message: string;
  } | null>(null);

  const distUnit = getDistanceUnitLabel(units);
  const canPickDirectory = supportsDirectoryPicker();

  const handleDownloadZip = async (folder: MissionFolderRecord) => {
    setBusyMissionId(folder.id);
    setActionStatus(null);
    try {
      const photos = await getMissionPhotos(folder.id);
      const { filename, blob } = await buildMissionZipBlob(folder, photos);
      triggerBlobDownload(blob, filename);
      setActionStatus({
        kind: 'ok',
        message: `ZIP არქივი ჩამოიტვირთა: ${filename} (${photos.length} ფოტო).`,
      });
    } catch (err) {
      setActionStatus({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'ZIP არქივის შექმნა ვერ მოხერხდა.',
      });
    } finally {
      setBusyMissionId(null);
    }
  };

  const handleSaveToDirectory = async (folder: MissionFolderRecord) => {
    setBusyMissionId(folder.id);
    setActionStatus(null);
    try {
      const photos = await getMissionPhotos(folder.id);
      const dirName = await writeMissionFolderToDisk(folder, photos);
      setActionStatus({
        kind: 'ok',
        message: `მისიის ფაილები შეინახა საქაღალდეში: ${dirName}/`,
      });
    } catch (err) {
      const domName = (err as { name?: string } | null)?.name;
      if (domName === 'AbortError') {
        setBusyMissionId(null);
        return;
      }
      setActionStatus({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'საქაღალდეში შენახვა ვერ მოხერხდა — სცადეთ ZIP ჩამოტვირთვა.',
      });
    } finally {
      setBusyMissionId(null);
    }
  };

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-[#8C8A86]/25">
        <div>
          <p className="text-xs text-[#8C8A86] mb-1.5 flex flex-wrap items-center gap-2">
            <History className="w-3.5 h-3.5 text-[#5FD0C5]" aria-hidden="true" />
            <span>ლოკალური მისიების ფოლდერები (IndexedDB)</span>
            <span className="font-mono tabular-nums text-[#E8EEF5]">
              {folders.length} მისია
            </span>
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#E8EEF5]">
            მისიების ისტორია და ფაილები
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

          {folders.length > 0 &&
            (!confirmClear ? (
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
                  <span>დადასტურება: ყველას წაშლა</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-3 py-2 border border-[#8C8A86]/35 text-xs text-[#8C8A86] hover:text-[#E8EEF5] rounded-sm transition-colors cursor-pointer"
                >
                  გაუქმება
                </button>
              </div>
            ))}
        </div>
      </div>

      {/* Browser Storage Quota Indicator */}
      {quota && quota.supported && (
        <div
          className={`border px-4 py-3 space-y-2 text-xs ${
            quota.nearLimit
              ? 'border-[#E5533D]/70 bg-[#E5533D]/10'
              : 'border-[#8C8A86]/25 bg-[#05070D]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[#E8EEF5]">
              <HardDrive
                className={`w-3.5 h-3.5 ${quota.nearLimit ? 'text-[#E5533D]' : 'text-[#5FD0C5]'}`}
                aria-hidden="true"
              />
              <span>ბრაუზერის ლოკალური მეხსიერება (ფოტოები ინახება მხოლოდ თქვენს მოწყობილობაში)</span>
            </div>
            <span className="font-mono tabular-nums text-[#E8EEF5]">
              {formatMegabytes(quota.usageBytes)} / {formatMegabytes(quota.quotaBytes)} (
              {Math.round(quota.ratio * 100)}%)
            </span>
          </div>
          <div className="w-full h-1.5 bg-[#8C8A86]/25 overflow-hidden">
            <div
              className={`h-full transition-all ${
                quota.nearLimit ? 'bg-[#E5533D]' : 'bg-[#5FD0C5]'
              }`}
              style={{ width: `${Math.max(2, Math.min(100, Math.round(quota.ratio * 100)))}%` }}
            />
          </div>
          {quota.nearLimit && (
            <p className="text-[11px] text-[#E5533D] flex items-center gap-1.5" role="alert">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                მეხსიერება თითქმის სავსეა (≥80%). ჩამოტვირთეთ საჭირო მისიები ZIP ფორმატში და წაშალეთ ძველი ჩანაწერები.
              </span>
            </p>
          )}
        </div>
      )}

      {storageError && (
        <div
          role="alert"
          className="border border-[#E5533D]/60 bg-[#E5533D]/10 px-4 py-3 text-xs text-[#E5533D]"
        >
          {storageError}
        </div>
      )}

      {actionStatus && (
        <div
          role={actionStatus.kind === 'error' ? 'alert' : 'status'}
          className={`border px-4 py-2.5 text-xs ${
            actionStatus.kind === 'error'
              ? 'border-[#E5533D]/60 bg-[#E5533D]/10 text-[#E5533D]'
              : 'border-[#5FD0C5]/60 bg-[#5FD0C5]/10 text-[#5FD0C5]'
          }`}
        >
          {actionStatus.message}
        </div>
      )}

      {loading ? (
        <div className="border border-[#8C8A86]/25 bg-[#05070D] p-10 text-center text-xs text-[#8C8A86]">
          იტვირთება მისიების ფოლდერები...
        </div>
      ) : folders.length === 0 ? (
        <div className="border border-[#8C8A86]/25 bg-[#05070D] p-10 text-center space-y-4">
          <p className="text-sm text-[#8C8A86]">
            შენახული მისიები და ფოტო-ფოლდერები ჯერ არ არის.
          </p>
          <p className="text-xs text-[#8C8A86]/80">
            მისიის ეკრანზე გადაიღეთ ანძის კამერის ფოტო ([P]) ან დაასრულეთ ავტონომიური დავალება — mission.json, track.csv და ფოტოები შეინახება აქ.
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
          {folders.map((folder) => {
            const report = folder.report;
            const rl = report?.runLog;
            const meta = report
              ? VERDICT_META[report.verdictKind]
              : { accent: 'bg-[#F2A541]', text: 'text-[#F2A541]', shortLabel: 'ფოტო-სესია' };
            const isBusy = busyMissionId === folder.id;
            const photoCount = Math.max(folder.photoCount, folder.photoSummaries.length);

            return (
              <div
                key={folder.id}
                className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#E8EEF5]/[0.02] transition-colors"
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
                        {new Date(folder.createdAtIso).toLocaleString('ka-GE')}
                      </span>
                      <span className="text-[#8C8A86]">{folder.siteLabel}</span>
                    </div>

                    <p className="text-sm font-medium text-[#E8EEF5] truncate">
                      {folder.taskText}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-[#8C8A86]">
                      {rl ? (
                        <>
                          <span>
                            მანძილი:{' '}
                            <span className="text-[#E8EEF5]">
                              {formatDistanceValue(rl.actualDistanceKm, units, 2)}
                            </span>
                            /{formatDistanceValue(rl.planDistanceKm, units, 2)} {distUnit}
                          </span>
                          <span>
                            მაქს. დახრა:{' '}
                            <span className="text-[#E8EEF5]">
                              {rl.actualMaxSlopeDeg.toFixed(1)}°
                            </span>
                          </span>
                          <span>
                            შეჯახება:{' '}
                            <span
                              className={
                                rl.collisions > 0 ? 'text-[#E5533D]' : 'text-[#5FD0C5]'
                              }
                            >
                              {rl.collisions}
                            </span>
                          </span>
                          <span>
                            დრო:{' '}
                            <span className="text-[#E8EEF5]">
                              {rl.elapsedSec.toFixed(1)}წმ
                            </span>
                          </span>
                        </>
                      ) : (
                        <span>მარშრუტის ანგარიში არ დასრულებულა (შენახული ფოტო-ფოლდერი)</span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[#F2A541]">
                        <Camera className="w-3 h-3" aria-hidden="true" />
                        <span>ფოტო: {photoCount}</span>
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onOpenFolder(folder)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-[#8C8A86]/45 text-xs font-medium text-[#E8EEF5] hover:border-[#F2A541] hover:text-[#F2A541] rounded-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45"
                  >
                    <span>გახსნა</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleDownloadZip(folder)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-[#5FD0C5]/60 text-xs font-medium text-[#5FD0C5] hover:bg-[#5FD0C5]/10 rounded-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isBusy ? 'მზადდება...' : 'ZIP-ის ჩამოტვირთვა'}</span>
                  </button>

                  {canPickDirectory && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSaveToDirectory(folder)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-[#8C8A86]/40 text-xs font-medium text-[#E8EEF5] hover:border-[#5FD0C5] hover:text-[#5FD0C5] rounded-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45"
                    >
                      <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>საქაღალდის არჩევა</span>
                    </button>
                  )}

                  {confirmDeleteId !== folder.id ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDeleteId(folder.id)}
                      className="inline-flex items-center justify-center gap-1 px-2.5 py-2 border border-[#8C8A86]/35 text-xs text-[#8C8A86] hover:text-[#E5533D] hover:border-[#E5533D]/60 rounded-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45"
                      title="მისიის წაშლა"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>წაშლა</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDeleteFolder(folder.id);
                        }}
                        className="px-2.5 py-2 border border-[#E5533D] bg-[#E5533D]/15 text-xs font-semibold text-[#E5533D] rounded-sm cursor-pointer"
                      >
                        დადასტურება
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-2 border border-[#8C8A86]/35 text-xs text-[#8C8A86] rounded-sm cursor-pointer"
                      >
                        არა
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="text-[11px] text-[#8C8A86] border-t border-[#8C8A86]/20 pt-3">
        კონფიდენციალურობა და პატიოსნება: ექსპორტირებული ფაილები (mission.json, report.html, track.csv, photos/*.png) ინახება მხოლოდ ლოკალურად, არ იგზავნება სერვერზე და არ შეიცავს პირად მონაცემებს. ფოტოების მარკირება: «{PHOTO_HONESTY_CAPTION}».
      </p>
    </section>
  );
}
