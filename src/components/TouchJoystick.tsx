import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

export interface JoystickAxis {
  throttle: number; // -1 (reverse) .. +1 (forward)
  steer: number; // -1 (right) .. +1 (left)
}

interface TouchJoystickProps {
  disabled?: boolean;
  onChange: (axis: JoystickAxis) => void;
}

const PAD_RADIUS = 48;
const KNOB_MAX = 32;

export function TouchJoystick({ disabled = false, onChange }: TouchJoystickProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [knobOffset, setKnobOffset] = useState({ x: 0, y: 0 });

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(KNOB_MAX, dist);
    const scale = dist > 1e-4 ? clampedDist / dist : 0;
    const kx = dx * scale;
    const ky = dy * scale;

    setKnobOffset({ x: kx, y: ky });

    const normThrottle = -ky / KNOB_MAX;
    const normSteer = -kx / KNOB_MAX; // left drag => +steer (CCW), right drag => -steer (CW)
    onChange({
      throttle: Math.abs(normThrottle) < 0.08 ? 0 : normThrottle,
      steer: Math.abs(normSteer) < 0.08 ? 0 : normSteer,
    });
  };

  const resetStick = () => {
    pointerIdRef.current = null;
    setKnobOffset({ x: 0, y: 0 });
    onChange({ throttle: 0, steer: 0 });
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerIdRef.current = e.pointerId;
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || pointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    resetStick();
  };

  return (
    <div
      ref={padRef}
      role="slider"
      aria-label="სენსორული ჯოისტიკი როვერის სამართავად"
      aria-valuemin={-1}
      aria-valuemax={1}
      aria-valuenow={Math.round((-knobOffset.y / KNOB_MAX) * 100) / 100}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{ width: PAD_RADIUS * 2, height: PAD_RADIUS * 2 }}
      className={`relative rounded-full border border-[#8C8A86]/50 bg-[#05070D]/88 touch-none select-none flex items-center justify-center ${
        disabled ? 'opacity-35 pointer-events-none' : 'cursor-grab active:cursor-grabbing'
      }`}
    >
      {/* Crosshair ticks */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-3 rounded-full border border-[#8C8A86]/20"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1.5 text-[9px] text-[#8C8A86] font-mono"
      >
        ▲
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-1.5 text-[9px] text-[#8C8A86] font-mono"
      >
        ▼
      </span>

      {/* Analog knob */}
      <div
        aria-hidden="true"
        style={{
          transform: `translate3d(${knobOffset.x}px, ${knobOffset.y}px, 0)`,
        }}
        className="pointer-events-none w-9 h-9 rounded-full bg-[#F2A541] border-2 border-[#05070D] shadow-md"
      />
    </div>
  );
}
