interface InclinometerGaugeProps {
  pitchDeg: number;
  rollDeg: number;
  slopeDeg: number;
  cautionDeg: number;
  forbiddenDeg: number;
}

export function InclinometerGauge({
  pitchDeg,
  rollDeg,
  slopeDeg,
  cautionDeg,
  forbiddenDeg,
}: InclinometerGaugeProps) {
  const isDanger = slopeDeg >= forbiddenDeg;
  const isCaution = !isDanger && slopeDeg >= cautionDeg;
  const ringStroke = isDanger ? '#E5533D' : isCaution ? '#F2A541' : '#5FD0C5';

  // Clamp visual horizon displacement so the dial stays readable even on cliffs
  const clampedRoll = Math.max(-42, Math.min(42, rollDeg));
  const clampedPitchPx = Math.max(-16, Math.min(16, (pitchDeg / 35) * 16));

  return (
    <div
      className="bg-[#05070D]/90 border border-[#8C8A86]/35 px-2 sm:px-2.5 py-1.5 sm:py-2 flex items-center gap-2 sm:gap-2.5 select-none"
      aria-label={`დახრილობის მაჩვენებელი: ${slopeDeg.toFixed(1)} გრადუსი`}
    >
      <svg
        width="56"
        height="56"
        viewBox="0 0 64 64"
        className="w-11 h-11 sm:w-14 sm:h-14 shrink-0"
        aria-hidden="true"
      >
        <defs>
          <clipPath id="inc-dial-clip">
            <circle cx="32" cy="32" r="24" />
          </clipPath>
        </defs>

        <circle
          cx="32"
          cy="32"
          r="25"
          fill="#070B14"
          stroke={ringStroke}
          strokeWidth="2"
        />

        {/* Rotating + pitching lunar horizon line */}
        <g clipPath="url(#inc-dial-clip)">
          <g transform={`translate(32 32) rotate(${-clampedRoll}) translate(0 ${clampedPitchPx})`}>
            <rect x="-38" y="0" width="76" height="40" fill="#182030" />
            <line
              x1="-36"
              y1="0"
              x2="36"
              y2="0"
              stroke={ringStroke}
              strokeWidth="1.6"
            />
            <line
              x1="-12"
              y1="-8"
              x2="12"
              y2="-8"
              stroke="#8C8A86"
              strokeWidth="0.9"
              strokeOpacity="0.65"
            />
            <line
              x1="-12"
              y1="8"
              x2="12"
              y2="8"
              stroke="#8C8A86"
              strokeWidth="0.9"
              strokeOpacity="0.65"
            />
          </g>
        </g>

        {/* Fixed rover reticle */}
        <path
          d="M17 32 H26 M38 32 H47 M32 27 V32"
          stroke="#E8EEF5"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <circle cx="32" cy="32" r="2" fill={ringStroke} />
      </svg>

      <div className="min-w-[70px] sm:min-w-[78px] space-y-0.5 text-[10px] sm:text-[11px] leading-tight">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[#8C8A86]">დახრა</span>
          <span
            className="font-mono tabular-nums font-semibold"
            style={{ color: ringStroke }}
          >
            {slopeDeg.toFixed(1)}°
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[#8C8A86]">ტანგაჟი</span>
          <span className="font-mono tabular-nums text-[#E8EEF5]">
            {pitchDeg >= 0 ? '+' : ''}
            {pitchDeg.toFixed(1)}°
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[#8C8A86]">გვერდული</span>
          <span className="font-mono tabular-nums text-[#E8EEF5]">
            {rollDeg >= 0 ? '+' : ''}
            {rollDeg.toFixed(1)}°
          </span>
        </div>
      </div>
    </div>
  );
}
