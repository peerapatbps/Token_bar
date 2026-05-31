interface CompactCardProps {
  label:    string
  percent:  number     // 0–100, % REMAINING (higher = better, green)
  subtitle: string
  waiting?: boolean
  onReset?: () => void
}

export function CompactCard({ label, percent, subtitle, waiting, onReset }: CompactCardProps) {
  const clamped = Math.min(100, Math.max(0, percent))

  const color = waiting    ? 'rgba(255,255,255,0.15)'
    : clamped > 50         ? '#22c55e'
    : clamped > 20         ? '#eab308'
    :                        '#ef4444'

  return (
    <div className="bg-white/5 rounded-lg p-2">
      {/* Label + % row */}
      <div className="flex items-center justify-between mb-1 gap-1">
        <span className="text-[9px] font-bold text-white/70 truncate leading-none">
          {label}
        </span>
        <div className="flex items-center gap-0.5 flex-shrink-0">
          {!waiting && (
            <span
              className="text-[11px] font-mono font-bold leading-none tabular-nums"
              style={{ color }}
            >
              {clamped < 1 && clamped > 0
                ? clamped.toFixed(1)
                : Math.round(clamped)}%
            </span>
          )}
          {onReset && (
            <button
              onClick={onReset}
              className="text-[7px] text-white/25 hover:text-white/55 transition-colors leading-none px-0.5 ml-0.5"
              title="Reset"
            >
              RST
            </button>
          )}
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
        {waiting ? (
          <div className="h-full w-full rounded-full bg-white/5 animate-pulse" />
        ) : (
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{ width: `${clamped}%`, backgroundColor: color }}
          />
        )}
      </div>

      {/* Subtitle */}
      <div className="mt-1 text-[7.5px] text-white/35 leading-none truncate">
        {waiting ? 'waiting…' : subtitle}
      </div>
    </div>
  )
}
