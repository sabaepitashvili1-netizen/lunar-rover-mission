import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  FileJson,
  Maximize2,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { triggerBlobDownload } from '../lib/missionExport.ts';
import { PHOTO_HONESTY_CAPTION } from '../lib/missionStore.ts';
import type { PhotoTriggerKind, StoredMissionPhoto } from '../types/mission.ts';

interface PhotoGalleryPanelProps {
  photos: StoredMissionPhoto[];
  onDeletePhoto?: (photoId: string) => void;
  onCapturePhoto?: () => void;
  captureDisabled?: boolean;
  title?: string;
  compact?: boolean;
  onCloseDrawer?: () => void;
}

const TRIGGER_BADGE: Record<PhotoTriggerKind, { label: string; cls: string }> = {
  manual: {
    label: 'ხელით',
    cls: 'border-[#F2A541]/60 text-[#F2A541]',
  },
  scheduled: {
    label: 'ავტო',
    cls: 'border-[#5FD0C5]/60 text-[#5FD0C5]',
  },
  agent: {
    label: 'აგენტი',
    cls: 'border-[#E8EEF5]/50 text-[#E8EEF5]',
  },
};

export function PhotoGalleryPanel({
  photos,
  onDeletePhoto,
  onCapturePhoto,
  captureDisabled = false,
  title = 'როვერის ანძის კამერის გალერეა',
  compact = false,
  onCloseDrawer,
}: PhotoGalleryPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [modalImgUrl, setModalImgUrl] = useState<string | null>(null);

  const selectedIndex = useMemo(
    () => (selectedId ? photos.findIndex((p) => p.id === selectedId) : -1),
    [photos, selectedId]
  );
  const selectedPhoto = selectedIndex >= 0 ? photos[selectedIndex] : null;

  // Create & revoke full-resolution Blob object URL cleanly for enlarged lightbox
  useEffect(() => {
    if (!selectedPhoto) {
      setModalImgUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedPhoto.imageBlob);
    setModalImgUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedPhoto]);

  // Fallback thumbnail object URLs when thumbnailDataUrl isn't cached
  const fallbackThumbUrls = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of photos) {
      if (!p.thumbnailDataUrl) {
        map.set(p.id, URL.createObjectURL(p.imageBlob));
      }
    }
    return map;
  }, [photos]);

  useEffect(() => {
    return () => {
      fallbackThumbUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [fallbackThumbUrls]);

  useEffect(() => {
    if (!selectedPhoto) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSelectedId(null);
      } else if (e.key === 'ArrowLeft' && selectedIndex > 0) {
        setSelectedId(photos[selectedIndex - 1].id);
      } else if (e.key === 'ArrowRight' && selectedIndex < photos.length - 1) {
        setSelectedId(photos[selectedIndex + 1].id);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selectedPhoto, selectedIndex, photos]);

  const handleDownloadPng = (photo: StoredMissionPhoto) => {
    triggerBlobDownload(photo.imageBlob, `${photo.sidecar.id}.png`);
  };

  const handleDownloadSidecar = (photo: StoredMissionPhoto) => {
    const blob = new Blob([JSON.stringify(photo.sidecar, null, 2)], {
      type: 'application/json',
    });
    triggerBlobDownload(blob, `${photo.sidecar.id}.json`);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#8C8A86]/25">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xs sm:text-sm font-semibold text-[#E8EEF5]">
              {title}
            </h2>
            <span className="font-mono tabular-nums text-[11px] px-1.5 py-0.5 border border-[#5FD0C5]/50 text-[#5FD0C5]">
              {photos.length} კადრი
            </span>
          </div>
          <p className="text-[10px] sm:text-[11px] text-[#F2A541] mt-0.5">
            {PHOTO_HONESTY_CAPTION}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onCapturePhoto && (
            <button
              type="button"
              disabled={captureDisabled}
              onClick={onCapturePhoto}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#F2A541] text-[#05070D] text-[11px] font-semibold rounded-sm hover:bg-[#F2A541]/90 disabled:opacity-45 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              <span>გადაღება [P]</span>
            </button>
          )}
          {onCloseDrawer && (
            <button
              type="button"
              onClick={onCloseDrawer}
              className="p-1.5 border border-[#8C8A86]/35 text-[#8C8A86] hover:text-[#E8EEF5] rounded-sm cursor-pointer"
              aria-label="გალერეის დახურვა"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {photos.length === 0 ? (
        <div className="border border-[#8C8A86]/25 bg-[#05070D] p-5 text-center space-y-1.5">
          <p className="text-xs text-[#E8EEF5]">
            ამ მისიაში ანძის კამერის ფოტოები ჯერ არ გადაღებულა.
          </p>
          <p className="text-[11px] text-[#8C8A86]">
            დააჭირეთ P კლავიშს, ღილაკს «ფოტო [P]» ან უთხარით AI აგენტს ფოტოების დაგეგმვა.
          </p>
        </div>
      ) : (
        <div
          className={`grid gap-2.5 overflow-y-auto pr-0.5 ${
            compact
              ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 max-h-[44dvh]'
              : 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 max-h-[540px]'
          }`}
        >
          {photos.map((photo) => {
            const sc = photo.sidecar;
            const thumbSrc = photo.thumbnailDataUrl ?? fallbackThumbUrls.get(photo.id) ?? '';
            const badge = TRIGGER_BADGE[sc.trigger] ?? TRIGGER_BADGE.manual;

            return (
              <div
                key={photo.id}
                className="border border-[#8C8A86]/30 bg-[#070B14] flex flex-col overflow-hidden group"
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(photo.id)}
                  className="relative block w-full aspect-video bg-[#020308] overflow-hidden cursor-pointer focus:outline-none focus:ring-1 focus:ring-[#F2A541]"
                  title="გადიდება"
                >
                  {thumbSrc && (
                    <img
                      src={thumbSrc}
                      alt={`${sc.label} — ${PHOTO_HONESTY_CAPTION}`}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  )}
                  <span className="absolute top-1 left-1 px-1 py-0.5 bg-[#05070D]/85 border border-[#8C8A86]/40 text-[9px] font-mono tabular-nums text-[#E8EEF5]">
                    #{sc.sequence}
                  </span>
                  <span
                    className={`absolute top-1 right-1 px-1 py-0.5 bg-[#05070D]/85 border text-[9px] ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                  <span className="no-print absolute bottom-1 right-1 p-1 bg-[#05070D]/80 text-[#E8EEF5] opacity-0 group-hover:opacity-100 transition-opacity">
                    <Maximize2 className="w-3 h-3" aria-hidden="true" />
                  </span>
                </button>

                <div className="p-2 space-y-1 text-[10px] flex-1 flex flex-col justify-between">
                  <div>
                    <p className="text-[#E8EEF5] font-medium truncate" title={sc.label}>
                      {sc.label}
                    </p>
                    <p className="font-mono tabular-nums text-[#8C8A86] truncate">
                      {sc.latDeg.toFixed(3)}°, {sc.lonDeg.toFixed(3)}° · {sc.slopeDeg.toFixed(1)}°
                    </p>
                    <p className="font-mono tabular-nums text-[#8C8A86]/80 truncate">
                      {sc.timeUtc}
                    </p>
                  </div>

                  <div className="no-print flex items-center justify-between gap-1 pt-1 border-t border-[#8C8A86]/20">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDownloadPng(photo)}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 border border-[#8C8A86]/35 text-[9px] text-[#E8EEF5] hover:border-[#5FD0C5] hover:text-[#5FD0C5] cursor-pointer"
                        title="PNG ჩამოტვირთვა"
                      >
                        <Download className="w-2.5 h-2.5" aria-hidden="true" />
                        <span>PNG</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadSidecar(photo)}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 border border-[#8C8A86]/35 text-[9px] text-[#8C8A86] hover:border-[#E8EEF5] hover:text-[#E8EEF5] cursor-pointer"
                        title="JSON მეტამონაცემები"
                      >
                        <FileJson className="w-2.5 h-2.5" aria-hidden="true" />
                        <span>JSON</span>
                      </button>
                    </div>
                    {onDeletePhoto && (
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedId === photo.id) setSelectedId(null);
                          onDeletePhoto(photo.id);
                        }}
                        className="p-1 text-[#8C8A86] hover:text-[#E5533D] cursor-pointer"
                        aria-label={`ფოტო #${sc.sequence} წაშლა`}
                        title="ფოტოს წაშლა"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Lightbox Enlarge Modal */}
      {selectedPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`ფოტო #${selectedPhoto.sidecar.sequence} გადიდებული ხედი`}
          className="fixed inset-0 z-50 bg-[#020308]/92 flex items-center justify-center p-3 sm:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedId(null);
          }}
        >
          <div className="w-full max-w-5xl max-h-[92dvh] overflow-y-auto border border-[#8C8A86]/45 bg-[#05070D] p-3 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#8C8A86]/25 pb-2.5">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-[#E8EEF5] truncate">
                  #{selectedPhoto.sidecar.sequence} · {selectedPhoto.sidecar.label}
                </p>
                <p className="text-[11px] font-mono text-[#F2A541]">
                  {selectedPhoto.sidecar.honestyNotice}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={selectedIndex <= 0}
                  onClick={() =>
                    selectedIndex > 0 && setSelectedId(photos[selectedIndex - 1].id)
                  }
                  className="p-1.5 border border-[#8C8A86]/40 text-[#E8EEF5] disabled:opacity-35 cursor-pointer"
                  aria-label="წინა ფოტო"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-mono tabular-nums text-xs text-[#8C8A86] px-1">
                  {selectedIndex + 1}/{photos.length}
                </span>
                <button
                  type="button"
                  disabled={selectedIndex >= photos.length - 1}
                  onClick={() =>
                    selectedIndex < photos.length - 1 &&
                    setSelectedId(photos[selectedIndex + 1].id)
                  }
                  className="p-1.5 border border-[#8C8A86]/40 text-[#E8EEF5] disabled:opacity-35 cursor-pointer"
                  aria-label="შემდეგი ფოტო"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="p-1.5 border border-[#8C8A86]/40 text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer ml-1"
                  aria-label="დახურვა"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {modalImgUrl && (
              <div className="border border-[#8C8A86]/25 bg-[#020308]">
                <img
                  src={modalImgUrl}
                  alt={selectedPhoto.sidecar.label}
                  className="w-full h-auto max-h-[56dvh] object-contain mx-auto"
                />
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums border border-[#8C8A86]/25 bg-[#070B14] p-3">
              <div>
                <span className="block font-sans text-[10px] text-[#8C8A86]">UTC დრო</span>
                <span className="text-[#E8EEF5]">{selectedPhoto.sidecar.timeUtc}</span>
              </div>
              <div>
                <span className="block font-sans text-[10px] text-[#8C8A86]">კოორდინატი</span>
                <span className="text-[#E8EEF5]">
                  {selectedPhoto.sidecar.latDeg.toFixed(4)}°, {selectedPhoto.sidecar.lonDeg.toFixed(4)}°
                </span>
              </div>
              <div>
                <span className="block font-sans text-[10px] text-[#8C8A86]">სიმაღლე / დახრა</span>
                <span className="text-[#5FD0C5]">
                  {selectedPhoto.sidecar.heightMeters.toFixed(1)} მ · {selectedPhoto.sidecar.slopeDeg.toFixed(1)}°
                </span>
              </div>
              <div>
                <span className="block font-sans text-[10px] text-[#8C8A86]">აზიმუტი / მზე</span>
                <span className="text-[#E8EEF5]">
                  {selectedPhoto.sidecar.headingDeg.toFixed(0)}° · მზე {selectedPhoto.sidecar.sunElevationDeg.toFixed(1)}°
                </span>
              </div>
              <div>
                <span className="block font-sans text-[10px] text-[#8C8A86]">Pitch / Roll</span>
                <span className="text-[#E8EEF5]">
                  {selectedPhoto.sidecar.pitchDeg.toFixed(1)}° / {selectedPhoto.sidecar.rollDeg.toFixed(1)}°
                </span>
              </div>
              <div>
                <span className="block font-sans text-[10px] text-[#8C8A86]">კამერა</span>
                <span className="text-[#E8EEF5]">
                  {selectedPhoto.sidecar.camera.width}×{selectedPhoto.sidecar.camera.height} ({selectedPhoto.sidecar.camera.fovDeg}°)
                </span>
              </div>
              <div className="col-span-2">
                <span className="block font-sans text-[10px] text-[#8C8A86]">მისია / ფოტო ID</span>
                <span className="text-[#8C8A86] break-all">
                  {selectedPhoto.sidecar.missionId} · {selectedPhoto.sidecar.id}
                </span>
              </div>
            </div>

            <div className="border border-[#8C8A86]/25 bg-[#070B14] p-2.5 text-[11px] space-y-1">
              <p className="text-[#8C8A86] text-[10px] uppercase tracking-wider">
                გამოყენებული მონაცემთა პროდუქტები (Traceability)
              </p>
              <ul className="list-disc list-inside text-[#E8EEF5]/90 font-mono text-[10px] space-y-0.5">
                {selectedPhoto.sidecar.dataProducts.map((dp) => (
                  <li key={dp}>{dp}</li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadPng(selectedPhoto)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#5FD0C5] text-[#05070D] text-xs font-semibold rounded-sm cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>PNG ჩამოტვირთვა</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadSidecar(selectedPhoto)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#8C8A86]/45 text-[#E8EEF5] text-xs rounded-sm hover:border-[#E8EEF5] cursor-pointer"
                >
                  <FileJson className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sidecar JSON</span>
                </button>
              </div>
              {onDeletePhoto && (
                <button
                  type="button"
                  onClick={() => {
                    const idToDelete = selectedPhoto.id;
                    setSelectedId(null);
                    onDeletePhoto(idToDelete);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#E5533D]/60 text-[#E5533D] text-xs rounded-sm hover:bg-[#E5533D]/15 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>წაშლა</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
