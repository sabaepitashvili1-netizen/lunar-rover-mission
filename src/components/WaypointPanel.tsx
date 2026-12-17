import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  Clock,
  Crosshair,
  GripVertical,
  MapPin,
  Play,
  Plus,
  Route,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState, type DragEvent, type FormEvent } from 'react';
import type { PlanningMode } from '../lib/astar.ts';
import {
  findRecoveryOptionsForUnsafeLeg,
  formatDurationKa,
  MAX_WAYPOINTS,
  type UnsafeLegRecoveryOptions,
} from '../lib/multiWaypoint.ts';
import type { TerrainData } from '../lib/terrain.ts';
import type {
  MissionWaypoint,
  PlannedMissionLeg,
  WaypointActionKind,
  WaypointOptimizationResult,
} from '../types/mission.ts';

interface WaypointPanelProps {
  waypoints: MissionWaypoint[];
  plannedLegs: PlannedMissionLeg[];
  grid: TerrainData;
  landingLatDeg: number;
  landingLonDeg: number;
  maxSlopeDeg: number;
  avoidCraters: boolean;
  rockMarginM: number;
  planningMode: PlanningMode;
  returnToStart: boolean;
  fixedEndOptimization: boolean;
  optimizationResult: WaypointOptimizationResult | null;
  replacingWaypointId: string | null;
  canApprovePlan: boolean;
  onToggleReturnToStart: (val: boolean) => void;
  onToggleFixedEnd: (val: boolean) => void;
  onReorderWaypoints: (orderedIds: string[]) => void;
  onMoveWaypoint: (index: number, direction: 'up' | 'down') => void;
  onRenameWaypoint: (id: string, label: string) => void;
  onDeleteWaypoint: (id: string) => void;
  onSetWaypointAction: (
    id: string,
    action: WaypointActionKind,
    waitSec?: number
  ) => void;
  onAddByLatLon: (
    latDeg: number,
    lonDeg: number,
    label?: string
  ) => string | null;
  onStartReplaceWaypoint: (id: string | null) => void;
  onOptimizeOrder: () => void;
  onPlanMission: () => void;
  onApproveMission: () => void;
  onRelaxSlope: (nextSlopeDeg: number) => void;
  onDisableCraterAvoidance: () => void;
  onSkipWaypoint: (waypointId: string) => void;
  onInsertDetour: (
    beforeWaypointId: string,
    detour: NonNullable<UnsafeLegRecoveryOptions['detourSuggestion']>
  ) => void;
  onClose: () => void;
}

export function WaypointPanel({
  waypoints,
  plannedLegs,
  grid,
  landingLatDeg,
  landingLonDeg,
  maxSlopeDeg,
  avoidCraters,
  rockMarginM,
  planningMode,
  returnToStart,
  fixedEndOptimization,
  optimizationResult,
  replacingWaypointId,
  canApprovePlan,
  onToggleReturnToStart,
  onToggleFixedEnd,
  onReorderWaypoints,
  onMoveWaypoint,
  onRenameWaypoint,
  onDeleteWaypoint,
  onSetWaypointAction,
  onAddByLatLon,
  onStartReplaceWaypoint,
  onOptimizeOrder,
  onPlanMission,
  onApproveMission,
  onRelaxSlope,
  onDisableCraterAvoidance,
  onSkipWaypoint,
  onInsertDetour,
  onClose,
}: WaypointPanelProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [latInput, setLatInput] = useState('');
  const [lonInput, setLonInput] = useState('');
  const [coordLabelInput, setCoordLabelInput] = useState('');
  const [coordError, setCoordError] = useState<string | null>(null);

  const recoveryByLegIndex = useMemo(() => {
    const map = new Map<number, UnsafeLegRecoveryOptions>();
    const wpMap = new Map(waypoints.map((wp) => [wp.id, wp]));
    for (const leg of plannedLegs) {
      if (leg.found) continue;
      const fromWp = wpMap.get(leg.fromId);
      const toWp = wpMap.get(leg.toId);
      if (!fromWp || !toWp) continue;
      map.set(
        leg.index,
        findRecoveryOptionsForUnsafeLeg(
          grid,
          leg,
          fromWp,
          toWp,
          landingLatDeg,
          landingLonDeg,
          {
            maxSlopeDeg,
            avoidCraters,
            rockMarginM,
            mode: planningMode,
          }
        )
      );
    }
    return map;
  }, [
    plannedLegs,
    waypoints,
    grid,
    landingLatDeg,
    landingLonDeg,
    maxSlopeDeg,
    avoidCraters,
    rockMarginM,
    planningMode,
  ]);

  const totalDistanceKm = useMemo(
    () =>
      plannedLegs.reduce((sum, l) => sum + (l.found ? l.distanceKm : 0), 0),
    [plannedLegs]
  );
  const totalTimeSec = useMemo(
    () =>
      plannedLegs.reduce(
        (sum, l) => sum + (l.found ? l.estimatedTimeSec : 0),
        0
      ),
    [plannedLegs]
  );
  const maxSlopeAll = useMemo(
    () =>
      plannedLegs.reduce(
        (m, l) => (l.found && l.maxSlopeDeg > m ? l.maxSlopeDeg : m),
        0
      ),
    [plannedLegs]
  );
  const unsafeLegsCount = useMemo(
    () => plannedLegs.filter((l) => !l.found).length,
    [plannedLegs]
  );

  const handleDropOnRow = (targetId: string) => {
    if (!draggingId || draggingId === targetId) return;
    const movable = waypoints.slice(1);
    const fromIdx = movable.findIndex((w) => w.id === draggingId);
    const toIdx = movable.findIndex((w) => w.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const next = [...movable];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onReorderWaypoints(next.map((w) => w.id));
    setDraggingId(null);
  };

  const handleManualCoordSubmit = (e: FormEvent) => {
    e.preventDefault();
    const lat = Number(latInput.replace(',', '.').trim());
    const lon = Number(lonInput.replace(',', '.').trim());
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      setCoordError('შეიყვანეთ ვალიდური განედი და გრძედი გრადუსებში.');
      return;
    }
    const err = onAddByLatLon(lat, lon, coordLabelInput.trim() || undefined);
    if (err) {
      setCoordError(err);
      return;
    }
    setCoordError(null);
    setLatInput('');
    setLonInput('');
    setCoordLabelInput('');
  };

  return (
    <div className="pointer-events-auto mb-1.5 w-[min(100%,860px)] max-h-[60dvh] overflow-y-auto bg-[#05070D]/95 border border-[#8C8A86]/45 p-3 sm:p-3.5 space-y-3 text-xs">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#8C8A86]/25">
        <div className="flex items-center gap-2">
          <Route className="w-4 h-4 text-[#F2A541]" aria-hidden="true" />
          <span className="font-semibold text-[#E8EEF5]">
            მრავალწერტილიანი მარშრუტი
          </span>
          <span className="font-mono text-[11px] px-1.5 py-0.5 border border-[#8C8A86]/40 text-[#5FD0C5]">
            {waypoints.length}/{MAX_WAYPOINTS}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#E8EEF5] cursor-pointer">
            <input
              type="checkbox"
              checked={returnToStart}
              onChange={(e) => onToggleReturnToStart(e.target.checked)}
              className="accent-[#F2A541]"
            />
            <span>A-ში დაბრუნება</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8C8A86] cursor-pointer">
            <input
              type="checkbox"
              checked={fixedEndOptimization}
              onChange={(e) => onToggleFixedEnd(e.target.checked)}
              className="accent-[#5FD0C5]"
            />
            <span>ბოლო ფიქსირებული</span>
          </label>

          <button
            type="button"
            onClick={onClose}
            className="text-[#8C8A86] hover:text-[#E8EEF5] cursor-pointer p-0.5"
            aria-label="მარშრუტის პანელის დახურვა"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {replacingWaypointId && (
        <div className="border border-[#F2A541] bg-[#F2A541]/10 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-[#F2A541]">
          <span>
            დააწექით 3D რელიეფს ან მინირუკას არჩეული წერტილის ახალი პოზიციის მოსანიშნად.
          </span>
          <button
            type="button"
            onClick={() => onStartReplaceWaypoint(null)}
            className="underline cursor-pointer shrink-0"
          >
            გაუქმება
          </button>
        </div>
      )}

      {/* Waypoint Ordered List A..H */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[10px] text-[#8C8A86]">
          <span>წერტილები (დააჭირეთ რუკას დასამატებლად; გადმოათრიეთ ან გამოიყენეთ ისრები)</span>
          <span>მოქმედება</span>
        </div>

        <div className="space-y-1">
          {waypoints.map((wp, idx) => {
            const isReplacing = replacingWaypointId === wp.id;
            return (
              <div
                key={wp.id}
                draggable={!wp.isStart}
                onDragStart={() => {
                  if (!wp.isStart) setDraggingId(wp.id);
                }}
                onDragOver={(e: DragEvent<HTMLDivElement>) => {
                  if (!wp.isStart && draggingId && draggingId !== wp.id) {
                    e.preventDefault();
                  }
                }}
                onDrop={() => {
                  if (!wp.isStart) handleDropOnRow(wp.id);
                }}
                onDragEnd={() => setDraggingId(null)}
                className={`flex flex-wrap sm:flex-nowrap items-center gap-1.5 px-2 py-1.5 border bg-[#0A0F1A] ${
                  isReplacing
                    ? 'border-[#F2A541]'
                    : draggingId === wp.id
                      ? 'border-[#5FD0C5] opacity-70'
                      : 'border-[#8C8A86]/30'
                }`}
              >
                <span
                  className="text-[#8C8A86] shrink-0"
                  title={wp.isStart ? 'საწყისი წერტილი ფიქსირებულია' : 'გადმოთრევა'}
                >
                  <GripVertical className="w-3.5 h-3.5" aria-hidden="true" />
                </span>

                <span
                  className={`w-6 h-6 inline-flex items-center justify-center font-mono font-bold text-[11px] shrink-0 border ${
                    wp.isStart
                      ? 'bg-[#5FD0C5]/15 border-[#5FD0C5] text-[#5FD0C5]'
                      : 'bg-[#F2A541]/15 border-[#F2A541] text-[#F2A541]'
                  }`}
                >
                  {wp.letter}
                </span>

                <input
                  type="text"
                  value={wp.label}
                  maxLength={48}
                  onChange={(e) => onRenameWaypoint(wp.id, e.target.value)}
                  aria-label={`წერტილი ${wp.letter} სახელი`}
                  className="flex-1 min-w-[110px] bg-transparent border-b border-transparent focus:border-[#5FD0C5] px-1 py-0.5 text-[11px] text-[#E8EEF5] focus:outline-none"
                />

                <span className="font-mono text-[10px] text-[#8C8A86] tabular-nums shrink-0 hidden md:inline">
                  {wp.latDeg.toFixed(3)}°, {wp.lonDeg.toFixed(3)}°
                </span>

                {/* Action per point */}
                {!wp.isStart ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <select
                      aria-label={`წერტილი ${wp.letter} მოქმედება`}
                      value={wp.action}
                      onChange={(e) =>
                        onSetWaypointAction(
                          wp.id,
                          e.target.value as WaypointActionKind,
                          wp.waitSec ?? 5
                        )
                      }
                      className="bg-[#05070D] border border-[#8C8A86]/35 px-1.5 py-0.5 text-[10px] text-[#E8EEF5]"
                    >
                      <option value="none">არაფერი</option>
                      <option value="photo">ფოტო</option>
                      <option value="wait">მოცდა (წმ)</option>
                    </select>

                    {wp.action === 'wait' && (
                      <input
                        type="number"
                        min={1}
                        max={60}
                        value={wp.waitSec ?? 5}
                        onChange={(e) =>
                          onSetWaypointAction(
                            wp.id,
                            'wait',
                            Math.max(1, Math.min(60, Number(e.target.value) || 5))
                          )
                        }
                        aria-label={`მოცდის წამები ${wp.letter}`}
                        className="w-11 bg-[#05070D] border border-[#8C8A86]/35 px-1 py-0.5 text-[10px] font-mono text-[#E8EEF5]"
                      />
                    )}
                  </div>
                ) : (
                  <span className="text-[10px] font-mono text-[#5FD0C5] px-1.5 shrink-0">
                    სტარტი
                  </span>
                )}

                {/* Accessible reorder + relocate + delete */}
                {!wp.isStart && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx <= 1}
                      onClick={() => onMoveWaypoint(idx, 'up')}
                      title="ზემოთ აწევა"
                      aria-label={`${wp.letter} ზემოთ აწევა`}
                      className="p-1 border border-[#8C8A86]/25 text-[#E8EEF5] disabled:opacity-30 hover:border-[#E8EEF5] cursor-pointer"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx >= waypoints.length - 1}
                      onClick={() => onMoveWaypoint(idx, 'down')}
                      title="ქვემოთ ჩამოწევა"
                      aria-label={`${wp.letter} ქვემოთ ჩამოწევა`}
                      className="p-1 border border-[#8C8A86]/25 text-[#E8EEF5] disabled:opacity-30 hover:border-[#E8EEF5] cursor-pointer"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onStartReplaceWaypoint(isReplacing ? null : wp.id)
                      }
                      title="პოზიციის შეცვლა რუკაზე"
                      aria-label={`${wp.letter} შეცვლა რუკაზე`}
                      className={`p-1 border cursor-pointer ${
                        isReplacing
                          ? 'border-[#F2A541] text-[#F2A541] bg-[#F2A541]/15'
                          : 'border-[#8C8A86]/25 text-[#8C8A86] hover:text-[#E8EEF5]'
                      }`}
                    >
                      <Crosshair className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteWaypoint(wp.id)}
                      title="წაშლა"
                      aria-label={`${wp.letter} წაშლა`}
                      className="p-1 border border-[#8C8A86]/25 text-[#8C8A86] hover:text-[#E5533D] hover:border-[#E5533D] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Add Waypoint by lat/lon */}
      {waypoints.length < MAX_WAYPOINTS && (
        <form
          onSubmit={handleManualCoordSubmit}
          className="pt-2 border-t border-[#8C8A86]/20 space-y-1.5"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#F2A541] shrink-0" aria-hidden="true" />
            <input
              type="text"
              inputMode="decimal"
              value={latInput}
              onChange={(e) => setLatInput(e.target.value)}
              placeholder={`განედი (${landingLatDeg.toFixed(3)}°)`}
              aria-label="განედი გრადუსებში"
              className="w-28 bg-[#0A0F1A] border border-[#8C8A86]/40 px-2 py-1 text-[11px] font-mono text-[#E8EEF5] placeholder:text-[#8C8A86] focus:outline-none focus:border-[#F2A541]"
            />
            <input
              type="text"
              inputMode="decimal"
              value={lonInput}
              onChange={(e) => setLonInput(e.target.value)}
              placeholder={`გრძედი (${landingLonDeg.toFixed(3)}°)`}
              aria-label="გრძედი გრადუსებში"
              className="w-28 bg-[#0A0F1A] border border-[#8C8A86]/40 px-2 py-1 text-[11px] font-mono text-[#E8EEF5] placeholder:text-[#8C8A86] focus:outline-none focus:border-[#F2A541]"
            />
            <input
              type="text"
              value={coordLabelInput}
              maxLength={40}
              onChange={(e) => setCoordLabelInput(e.target.value)}
              placeholder="სახელი (არასავალდ.)"
              aria-label="წერტილის სახელი"
              className="flex-1 min-w-[110px] bg-[#0A0F1A] border border-[#8C8A86]/40 px-2 py-1 text-[11px] text-[#E8EEF5] placeholder:text-[#8C8A86] focus:outline-none focus:border-[#5FD0C5]"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#5FD0C5]/60 text-[#5FD0C5] hover:bg-[#5FD0C5]/10 text-[11px] font-medium cursor-pointer"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              <span>დამატება</span>
            </button>
          </div>
          {coordError && (
            <p className="text-[11px] text-[#E5533D]" role="alert">
              {coordError}
            </p>
          )}
        </form>
      )}

      {/* Action Buttons: Optimize Order, Plan Mission, Approve */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#8C8A86]/20">
        <button
          type="button"
          disabled={waypoints.length < 3}
          onClick={onOptimizeOrder}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-[#5FD0C5]/60 text-[#5FD0C5] hover:bg-[#5FD0C5]/10 text-[11px] font-medium disabled:opacity-40 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          <span>რიგის ოპტიმიზაცია</span>
        </button>

        <button
          type="button"
          disabled={waypoints.length < 2}
          onClick={onPlanMission}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#F2A541] text-[#F2A541] hover:bg-[#F2A541] hover:text-[#05070D] text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
        >
          <Route className="w-3.5 h-3.5" aria-hidden="true" />
          <span>მისიის დაგეგმვა</span>
        </button>

        {canApprovePlan && (
          <button
            type="button"
            onClick={onApproveMission}
            className="ml-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#F2A541] text-[#05070D] text-[11px] font-semibold hover:bg-[#F2A541]/90 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>დამტკიცება და გაშვება</span>
          </button>
        )}
      </div>

      {/* Optimization disclosure */}
      {optimizationResult && (
        <div className="border border-[#5FD0C5]/45 bg-[#5FD0C5]/8 px-2.5 py-2 text-[11px] text-[#E8EEF5] space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
            <span className="text-[#5FD0C5] font-semibold">
              ოპტიმიზაცია ({optimizationResult.algorithm === 'brute_force' ? 'ზუსტი' : 'ევრისტიკა'})
            </span>
            <span>
              {optimizationResult.originalDistanceKm.toFixed(2)} კმ →{' '}
              {optimizationResult.optimizedDistanceKm.toFixed(2)} კმ
              {optimizationResult.savedDistanceKm > 0 &&
                ` (დაზოგილი ${optimizationResult.savedDistanceKm.toFixed(2)} კმ)`}
            </span>
          </div>
          <p className="text-[10px] text-[#8C8A86] leading-snug">
            {optimizationResult.explanationKa}
          </p>
        </div>
      )}

      {/* Per-leg A* plan summary + unsafe leg recovery */}
      {plannedLegs.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-[#8C8A86]/25">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-[#E8EEF5]">
              ეტაპები ({plannedLegs.length})
            </span>
            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
              <span>ჯამი: {totalDistanceKm.toFixed(2)} კმ</span>
              <span>მაქს. დახრა: {maxSlopeAll.toFixed(1)}°</span>
              <span>დრო: ~{formatDurationKa(totalTimeSec)}</span>
              {unsafeLegsCount > 0 ? (
                <span className="text-[#E5533D]">
                  შეუძლებელი: {unsafeLegsCount}
                </span>
              ) : (
                <span className="text-[#5FD0C5] inline-flex items-center gap-1">
                  <Check className="w-3 h-3" aria-hidden="true" />
                  ყველა უსაფრთხოა
                </span>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            {plannedLegs.map((leg) => {
              const recovery = !leg.found
                ? recoveryByLegIndex.get(leg.index)
                : undefined;
              const destWp = waypoints.find((w) => w.id === leg.toId);
              return (
                <div
                  key={`${leg.index}_${leg.fromId}_${leg.toId}`}
                  className={`border px-2.5 py-2 space-y-1.5 ${
                    leg.found
                      ? 'border-[#8C8A86]/30 bg-[#080C15]'
                      : 'border-[#E5533D] bg-[#E5533D]/10'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-block w-2.5 h-2.5 shrink-0"
                        style={{ backgroundColor: leg.colorHex }}
                      />
                      <span className="font-mono font-semibold text-[#E8EEF5]">
                        {leg.fromLetter} → {leg.toLetter}
                      </span>
                      {leg.isReturnLeg && (
                        <span className="text-[10px] font-mono text-[#8C8A86]">
                          (დაბრუნება)
                        </span>
                      )}
                      {destWp?.action === 'photo' && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-[#5FD0C5]">
                          <Camera className="w-3 h-3" aria-hidden="true" />
                          ფოტო
                        </span>
                      )}
                      {destWp?.action === 'wait' && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] text-[#F2A541]">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          {destWp.waitSec ?? 5} წმ
                        </span>
                      )}
                    </div>

                    {leg.found ? (
                      <div className="flex flex-wrap items-center gap-2.5 font-mono tabular-nums text-[10px] text-[#E8EEF5]">
                        <span>{leg.distanceKm.toFixed(2)} კმ</span>
                        <span>{leg.maxSlopeDeg.toFixed(1)}°</span>
                        <span className="text-[#8C8A86]">
                          რისკი {leg.riskScore}/100
                        </span>
                        <span className="text-[#5FD0C5]">
                          ~{formatDurationKa(leg.estimatedTimeSec)}
                        </span>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E5533D]">
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        შეუძლებელი ეტაპი
                      </span>
                    )}
                  </div>

                  {!leg.found && (
                    <div className="space-y-1.5 pt-1 border-t border-[#E5533D]/30">
                      <p className="text-[11px] text-[#E8EEF5]">
                        {leg.reason ||
                          `${leg.fromLetter} → ${leg.toLetter} მონაკვეთზე უსაფრთხო გზა ვერ მოიძებნა.`}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {!leg.isReturnLeg && (
                          <button
                            type="button"
                            onClick={() => onStartReplaceWaypoint(leg.toId)}
                            className="px-2 py-1 border border-[#F2A541] text-[#F2A541] text-[10px] hover:bg-[#F2A541]/15 cursor-pointer"
                          >
                            1. წერტილის შეცვლა ({leg.toLetter})
                          </button>
                        )}

                        {recovery?.relaxedMaxSlopeDeg !== null &&
                        recovery?.relaxedMaxSlopeDeg !== undefined ? (
                          <button
                            type="button"
                            onClick={() =>
                              onRelaxSlope(recovery.relaxedMaxSlopeDeg!)
                            }
                            className="px-2 py-1 border border-[#5FD0C5] text-[#5FD0C5] text-[10px] hover:bg-[#5FD0C5]/15 cursor-pointer"
                          >
                            2. დახრის შერბილება ({maxSlopeDeg}° →{' '}
                            {recovery.relaxedMaxSlopeDeg}°)
                          </button>
                        ) : recovery?.disableCraterAvoidanceWorks ? (
                          <button
                            type="button"
                            onClick={onDisableCraterAvoidance}
                            className="px-2 py-1 border border-[#5FD0C5] text-[#5FD0C5] text-[10px] hover:bg-[#5FD0C5]/15 cursor-pointer"
                          >
                            2. კრატერის არიდების შერბილება
                          </button>
                        ) : null}

                        {!leg.isReturnLeg && (
                          <button
                            type="button"
                            onClick={() => onSkipWaypoint(leg.toId)}
                            className="px-2 py-1 border border-[#8C8A86]/50 text-[#E8EEF5] text-[10px] hover:border-[#E5533D] hover:text-[#E5533D] cursor-pointer"
                          >
                            3. წერტილის გამოტოვება ({leg.toLetter})
                          </button>
                        )}

                        {!leg.isReturnLeg && recovery?.detourSuggestion && (
                          <button
                            type="button"
                            onClick={() =>
                              onInsertDetour(leg.toId, recovery.detourSuggestion!)
                            }
                            className="px-2 py-1 border border-[#5FD0C5]/60 text-[#5FD0C5] text-[10px] hover:bg-[#5FD0C5]/15 cursor-pointer"
                          >
                            4. შემოვლა ({recovery.detourSuggestion.label})
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
