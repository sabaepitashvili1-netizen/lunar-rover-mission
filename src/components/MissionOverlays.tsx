import {
  BookOpen,
  Compass,
  HelpCircle,
  Keyboard,
  Play,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppSettings, GraphicsQuality, UnitSystem } from '../lib/settings.ts';

export type ActiveModal = 'none' | 'pause' | 'settings' | 'shortcuts' | 'guide';

interface MissionOverlaysProps {
  activeModal: ActiveModal;
  onChangeModal: (modal: ActiveModal) => void;
  settings: AppSettings;
  onChangeSettings: (next: AppSettings) => void;
  canRestartMission: boolean;
  onRestartMission: () => void;
  audioEnabled?: boolean;
  onToggleAudio?: () => void;
  onOpenSources: () => void;
  onDismissGuide: () => void;
}

const GUIDE_STEPS: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: '1. აირჩიეთ დაშვების წერტილი გლობუსზე',
    body: 'დააჭირეთ 3D მთვარის ნებისმიერ წერტილს ან აირჩიეთ ოთხი რეალური ლოკაციიდან ერთ-ერთი (სამხრეთ პოლუსი, მალაპერტის ქედი, ტიხოს კრატერის კიდე, მონს ჰედლი) და დააჭირეთ «დაშვება»-ს.',
  },
  {
    title: '2. მართეთ 3D როვერი რეალურ რელიეფზე',
    body: 'იმოძრავეთ WASD / ისრებით ან ეკრანის ჯოისტიკით. ციცაბო ფერდობები (ნაგულისხმევი 25°+) მონიშნულია წითელი ზოლებით: მათზე შესვლა იწვევს შეჯახებას; უსაფრთხო პოზიციაზე დასაბრუნებლად დააჭირეთ R-ს.',
  },
  {
    title: '3. იხილეთ A* მარშრუტი და ანძის კამერა',
    body: 'დააჭირეთ C კამერის შესაცვლელად (დადევნება / ანძა / კაბინა / ზემოდან), V PiP ფანჯრისთვის, P ფოტოს გადასაღებად, O დახრილობის ფენისთვის, ხოლო მისიის ბოლოს შეადარეთ შედეგები.',
  },
];

const SHORTCUTS: ReadonlyArray<{ keys: string; desc: string }> = [
  { keys: 'W / ↑', desc: 'წინ სვლა (გაზი)' },
  { keys: 'S / ↓', desc: 'უკან სვლა / დამუხრუჭება' },
  { keys: 'A / ← · D / →', desc: 'მარცხნივ / მარჯვნივ მოხვევა' },
  { keys: 'C', desc: 'კამერის რეჟიმი (დადევნება / ანძა / კაბინა / ზემოდან)' },
  { keys: 'V', desc: 'ანძის კამერის PiP ჩვენება / დამალვა' },
  { keys: 'P', desc: 'ანძის კამერით ფოტოს გადაღება (PNG + JSON)' },
  { keys: 'R', desc: 'შეჯახების შემდეგ უსაფრთხო პოზიციაზე დაბრუნება' },
  { keys: 'O', desc: 'დახრილობის ფერადი ფენის ჩართვა / გამორთვა' },
  { keys: 'Esc', desc: 'პაუზის მენიუს გახსნა / დახურვა' },
  { keys: '?', desc: 'კლავიშების მალსახმობების ფანჯარა' },
  { keys: 'Space', desc: 'შესავალი ბრიფინგის გამოტოვება' },
];

export function MissionOverlays({
  activeModal,
  onChangeModal,
  settings,
  onChangeSettings,
  canRestartMission,
  onRestartMission,
  audioEnabled = false,
  onToggleAudio,
  onOpenSources,
  onDismissGuide,
}: MissionOverlaysProps) {
  const [guideStep, setGuideStep] = useState(0);

  useEffect(() => {
    if (activeModal === 'guide') {
      setGuideStep(0);
    }
  }, [activeModal]);

  if (activeModal === 'none') return null;

  const closeModal = () => {
    if (activeModal === 'guide') {
      onDismissGuide();
    } else {
      onChangeModal('none');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#020308]/80"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
    >
      {/* 1. FIRST-RUN 3-STEP GUIDE */}
      {activeModal === 'guide' && (
        <div className="w-full max-w-md border border-[#8C8A86]/40 bg-[#05070D] p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-[#8C8A86]/20 pb-3">
            <div className="flex items-center gap-2">
              <Compass className="w-4 h-4 text-[#F2A541]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#E8EEF5]">
                სწრაფი გზამკვლევი ({guideStep + 1} / {GUIDE_STEPS.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={closeModal}
              aria-label="დახურვა"
              className="p-1 text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex gap-1.5" aria-hidden="true">
            {GUIDE_STEPS.map((_, idx) => (
              <div
                key={idx}
                className={`h-1 flex-1 transition-colors ${
                  idx <= guideStep ? 'bg-[#F2A541]' : 'bg-[#8C8A86]/25'
                }`}
              />
            ))}
          </div>

          <div className="space-y-2 min-h-[104px]">
            <h3 className="text-sm font-semibold text-[#E8EEF5]">
              {GUIDE_STEPS[guideStep].title}
            </h3>
            <p className="text-sm text-[#E8EEF5]/85 leading-relaxed">
              {GUIDE_STEPS[guideStep].body}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#8C8A86]/20">
            <button
              type="button"
              onClick={closeModal}
              className="px-3 py-2 text-xs text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
            >
              გამოტოვება
            </button>

            <div className="flex items-center gap-2">
              {guideStep > 0 && (
                <button
                  type="button"
                  onClick={() => setGuideStep((s) => Math.max(0, s - 1))}
                  className="px-3.5 py-2 border border-[#8C8A86]/40 text-xs text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm cursor-pointer"
                >
                  უკან
                </button>
              )}

              {guideStep < GUIDE_STEPS.length - 1 ? (
                <button
                  type="button"
                  onClick={() =>
                    setGuideStep((s) => Math.min(GUIDE_STEPS.length - 1, s + 1))
                  }
                  className="px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 cursor-pointer"
                >
                  შემდეგი
                </button>
              ) : (
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 cursor-pointer"
                >
                  მისიის დაწყება
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. PAUSE MENU */}
      {activeModal === 'pause' && (
        <div className="w-full max-w-sm border border-[#8C8A86]/40 bg-[#05070D] p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-[#8C8A86]/20 pb-3">
            <h2 className="text-base font-semibold text-[#E8EEF5]">პაუზა</h2>
            <button
              type="button"
              onClick={closeModal}
              aria-label="დახურვა"
              className="p-1 text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={closeModal}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#F2A541] text-[#05070D] text-sm font-semibold rounded-sm hover:bg-[#F2A541]/90 cursor-pointer"
            >
              <Play className="w-4 h-4" aria-hidden="true" />
              <span>გაგრძელება</span>
            </button>

            {canRestartMission && (
              <button
                type="button"
                onClick={() => {
                  onRestartMission();
                  onChangeModal('none');
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 border border-[#8C8A86]/40 text-sm text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>თავიდან დაწყება</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onChangeModal('settings')}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 border border-[#8C8A86]/40 text-sm text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm cursor-pointer"
            >
              <Settings className="w-4 h-4" aria-hidden="true" />
              <span>პარამეტრები</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeModal('shortcuts')}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 border border-[#8C8A86]/40 text-sm text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm cursor-pointer"
            >
              <Keyboard className="w-4 h-4" aria-hidden="true" />
              <span>კლავიშები</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeModal('guide')}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 border border-[#8C8A86]/40 text-sm text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" aria-hidden="true" />
              <span>გზამკვლევი (3 ნაბიჯი)</span>
            </button>

            {onToggleAudio && (
              <button
                type="button"
                onClick={onToggleAudio}
                aria-pressed={audioEnabled}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 border border-[#8C8A86]/40 text-sm text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm cursor-pointer"
              >
                {audioEnabled ? (
                  <Volume2 className="w-4 h-4 text-[#5FD0C5]" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-4 h-4 text-[#8C8A86]" aria-hidden="true" />
                )}
                <span>{audioEnabled ? 'ფონური ხმა: ჩართული' : 'ფონური ხმა: გამორთული'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onChangeModal('none');
                onOpenSources();
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 border border-[#8C8A86]/30 text-xs text-[#8C8A86] hover:text-[#E8EEF5] hover:border-[#E8EEF5] rounded-sm cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>წყაროები და შეზღუდვები</span>
            </button>
          </div>
        </div>
      )}

      {/* 3. SETTINGS (Quality, Sensitivity, Units) */}
      {activeModal === 'settings' && (
        <div className="w-full max-w-md border border-[#8C8A86]/40 bg-[#05070D] p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-[#8C8A86]/20 pb-3">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#F2A541]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#E8EEF5]">პარამეტრები</h2>
            </div>
            <button
              type="button"
              onClick={closeModal}
              aria-label="დახურვა"
              className="p-1 text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Quality */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#E8EEF5]">
              გრაფიკის ხარისხი
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'low', label: 'დაბალი' },
                  { id: 'medium', label: 'საშუალო' },
                  { id: 'high', label: 'მაღალი' },
                ] as ReadonlyArray<{ id: GraphicsQuality; label: string }>
              ).map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, quality: q.id })}
                  className={`py-2 px-2 text-xs border rounded-sm transition-colors cursor-pointer ${
                    settings.quality === q.id
                      ? 'border-[#F2A541] bg-[#F2A541]/12 text-[#F2A541] font-semibold'
                      : 'border-[#8C8A86]/35 text-[#8C8A86] hover:text-[#E8EEF5]'
                  }`}
                >
                  {q.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-[#8C8A86]">
              დაბალი რეჟიმი თიშავს ფირის მარცვლიანობას და ჩრდილებს მობილური წარმადობისთვის.
            </p>
          </div>

          {/* Sensitivity */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="settings-sensitivity" className="font-medium text-[#E8EEF5]">
                მართვის მგრძნობელობა
              </label>
              <span className="font-mono tabular-nums text-[#E8EEF5]">
                {settings.sensitivity.toFixed(1)}×
              </span>
            </div>
            <input
              id="settings-sensitivity"
              type="range"
              min={0.5}
              max={2.0}
              step={0.1}
              value={settings.sensitivity}
              onChange={(e) =>
                onChangeSettings({
                  ...settings,
                  sensitivity: Number(e.target.value),
                })
              }
              className="lunar-slider w-full"
            />
          </div>

          {/* Units */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#E8EEF5]">
              საზომი ერთეულები
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'metric', label: 'მეტრული (კმ / მ)' },
                  { id: 'imperial', label: 'იმპერიული (მილი / ფტ)' },
                ] as ReadonlyArray<{ id: UnitSystem; label: string }>
              ).map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, units: u.id })}
                  className={`py-2 px-2 text-xs border rounded-sm transition-colors cursor-pointer ${
                    settings.units === u.id
                      ? 'border-[#5FD0C5] bg-[#5FD0C5]/12 text-[#5FD0C5] font-semibold'
                      : 'border-[#8C8A86]/35 text-[#8C8A86] hover:text-[#E8EEF5]'
                  }`}
                >
                  {u.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-between items-center pt-2 border-t border-[#8C8A86]/20">
            <button
              type="button"
              onClick={() => onChangeModal('pause')}
              className="text-xs text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
            >
              პაუზის მენიუ
            </button>
            <button
              type="button"
              onClick={closeModal}
              className="px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 cursor-pointer"
            >
              მზადაა
            </button>
          </div>
        </div>
      )}

      {/* 4. KEYBOARD SHORTCUTS */}
      {activeModal === 'shortcuts' && (
        <div className="w-full max-w-md border border-[#8C8A86]/40 bg-[#05070D] p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-[#8C8A86]/20 pb-3">
            <div className="flex items-center gap-2">
              <Keyboard className="w-4 h-4 text-[#F2A541]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#E8EEF5]">
                კლავიატურის მალსახმობები
              </h2>
            </div>
            <button
              type="button"
              onClick={closeModal}
              aria-label="დახურვა"
              className="p-1 text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <dl className="divide-y divide-[#8C8A86]/15 text-xs">
            {SHORTCUTS.map((s) => (
              <div
                key={s.keys}
                className="py-2 flex items-center justify-between gap-4"
              >
                <dt className="font-mono text-[#F2A541] shrink-0">{s.keys}</dt>
                <dd className="text-[#E8EEF5]/90 text-right">{s.desc}</dd>
              </div>
            ))}
          </dl>

          <div className="flex justify-between items-center pt-2 border-t border-[#8C8A86]/20">
            <button
              type="button"
              onClick={() => onChangeModal('pause')}
              className="text-xs text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer"
            >
              პაუზის მენიუ
            </button>
            <button
              type="button"
              onClick={closeModal}
              className="px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 cursor-pointer"
            >
              დახურვა
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
