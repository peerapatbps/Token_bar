import { ModelKey, ModelState, colorForClaudeDaily, colorForContextPct, colorForQuota, percentUsed } from '../store'

interface Props {
  modelKey: ModelKey
  model: ModelState
  onReset: () => void
}

function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1000)      return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

function fmtExact(n: number): string { return n.toLocaleString() }

function fmtReset(seconds: number): string {
  if (seconds <= 0) return 'now'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function fmtWindow(minutes: number): string {
  if (minutes >= 10080) return 'weekly'
  if (minutes >= 1440)  return `${Math.round(minutes / 1440)}d`
  if (minutes >= 60)    return `${Math.round(minutes / 60)}h`
  return `${minutes}m`
}

// ─── Shared pieces ────────────────────────────────────────────────────────────

function ResetBtn({ onReset }: { onReset: () => void }) {
  return (
    <button
      onClick={onReset}
      className="text-[9px] text-white/35 hover:text-white/70 transition-colors px-1 rounded border border-white/10 hover:border-white/30 leading-[14px] flex-shrink-0"
      title="Reset"
    >
      RST
    </button>
  )
}

function Bar({ pct, color }: { pct: number; color: string }) {
  return (
    <div className="h-2.5 rounded-full bg-white/10 overflow-hidden mt-0.5">
      <div
        className="h-full rounded-full transition-all duration-700"
        style={{ width: `${Math.min(pct, 100)}%`, backgroundColor: color }}
      />
    </div>
  )
}

/** Single-line label row: [label · model-tag] [pct] [RST] — never wraps */
function LabelRow({
  label,
  modelTag,
  right,
  onReset,
}: {
  label: string
  modelTag?: string
  right: React.ReactNode
  onReset: () => void
}) {
  return (
    <div className="flex items-center justify-between gap-1 min-w-0">
      {/* Left: label + optional model tag — flex-1 + min-w-0 lets it shrink */}
      <div className="flex items-center gap-1 min-w-0 flex-1">
        <span className="text-[11px] font-semibold text-white/90 whitespace-nowrap leading-none">
          {label}
        </span>
        {modelTag && (
          <span className="text-[9px] text-white/30 leading-none truncate" style={{ maxWidth: 72 }}>
            {modelTag}
          </span>
        )}
      </div>
      {/* Right: value + reset — flex-shrink-0 so it never collapses */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        {right}
        <ResetBtn onReset={onReset} />
      </div>
    </div>
  )
}

function WaitingBar({ label, onReset }: { label: string; onReset: () => void }) {
  return (
    <div>
      <LabelRow label={label} right={null} onReset={onReset} />
      <div className="h-2.5 rounded-full bg-white/10 overflow-hidden mt-0.5">
        <div className="h-full w-full rounded-full bg-white/5 animate-pulse" />
      </div>
      <div className="mt-0.5 text-[9px] text-white/25 italic">Waiting for data…</div>
    </div>
  )
}

// ─── Codex context window ─────────────────────────────────────────────────────

function CodexBar({ model, onReset }: { model: ModelState; onReset: () => void }) {
  if (model.waiting) return <WaitingBar label="Codex — Context" onReset={onReset} />

  const used         = model.contextTokens
  const remaining    = Math.max(0, model.contextLimit - used)
  const pctRemaining = Math.min(((model.contextLimit - used) / model.contextLimit) * 100, 100)
  const color        = colorForContextPct(pctRemaining)

  return (
    <div>
      <LabelRow
        label="Codex — Context"
        modelTag={model.modelName}
        onReset={onReset}
        right={
          <span className="text-[11px] font-bold tabular-nums leading-none" style={{ color }}>
            {pctRemaining.toFixed(1)}% left
          </span>
        }
      />
      <Bar pct={percentUsed(model)} color={color} />
      <div className="flex justify-between mt-0.5 text-[9px] text-white/35 tabular-nums">
        <span>Used {fmt(used)}</span>
        <span>Free {fmt(remaining)} / {fmt(model.contextLimit)}</span>
      </div>
    </div>
  )
}

// ─── Codex quota ──────────────────────────────────────────────────────────────

function CodexQuotaBar({ model, onReset }: { model: ModelState; onReset: () => void }) {
  if (model.waiting) return <WaitingBar label="Codex — Quota" onReset={onReset} />

  const primary   = model.quotaPrimary
  const secondary = model.quotaSecondary

  if (!primary) {
    return (
      <div>
        <LabelRow label="Codex — Quota" onReset={onReset} right={null} />
        <div className="mt-0.5 text-[9px] text-white/30 italic">quota data not found in logs</div>
      </div>
    )
  }

  const primaryRemaining   = 100 - primary.usedPct
  const secondaryRemaining = secondary ? 100 - secondary.usedPct : null
  const color              = colorForQuota(primaryRemaining)
  const planLabel          = model.planType ? `(${model.planType})` : ''

  return (
    <div>
      <LabelRow
        label="Codex — Quota"
        modelTag={planLabel}
        onReset={onReset}
        right={
          <span className="text-[11px] font-bold tabular-nums leading-none" style={{ color }}>
            {primaryRemaining}% left
          </span>
        }
      />
      <Bar pct={primaryRemaining} color={color} />
      <div className="flex justify-between mt-0.5 text-[9px] text-white/35 tabular-nums">
        <span>
          {fmtWindow(primary.windowMinutes)} · resets {fmtReset(primary.resetAfterSeconds)}
        </span>
        {secondaryRemaining !== null && secondary && (
          <span style={{ color: colorForQuota(secondaryRemaining) }}>
            {fmtWindow(secondary.windowMinutes)} {secondaryRemaining}%
          </span>
        )}
      </div>
    </div>
  )
}

// ─── Claude Code context window ───────────────────────────────────────────────

function ClaudeCodeBar({ model, onReset }: { model: ModelState; onReset: () => void }) {
  if (model.waiting) return <WaitingBar label="Claude Code — Ctx" onReset={onReset} />

  const used         = model.contextTokens
  const remaining    = Math.max(0, model.contextLimit - used)
  const pctRemaining = Math.min(((model.contextLimit - used) / model.contextLimit) * 100, 100)
  const color        = colorForContextPct(pctRemaining)

  return (
    <div>
      <LabelRow
        label="Claude Code — Ctx"
        modelTag={model.modelName}
        onReset={onReset}
        right={
          <span className="text-[11px] font-bold tabular-nums leading-none" style={{ color }}>
            {pctRemaining.toFixed(1)}% left
          </span>
        }
      />
      <Bar pct={percentUsed(model)} color={color} />
      <div className="flex justify-between mt-0.5 text-[9px] text-white/35 tabular-nums">
        <span>Used {fmt(used)}</span>
        <span>Free {fmt(remaining)} / {fmt(model.contextLimit)}</span>
      </div>
    </div>
  )
}

// ─── Claude Desktop daily ─────────────────────────────────────────────────────

function ClaudeBar({ model, onReset }: { model: ModelState; onReset: () => void }) {
  if (model.waiting) return <WaitingBar label="Claude Desktop" onReset={onReset} />

  const tokensToday = model.tokensToday ?? model.contextTokens
  const dailyLimit  = model.dailyLimit  ?? model.contextLimit
  const pctUsed     = Math.min((tokensToday / dailyLimit) * 100, 100)
  const color       = colorForClaudeDaily(pctUsed)

  return (
    <div>
      <LabelRow
        label="Claude Desktop"
        modelTag="daily"
        onReset={onReset}
        right={
          <span className="text-[11px] font-bold tabular-nums leading-none" style={{ color }}>
            {pctUsed.toFixed(1)}%
          </span>
        }
      />
      <Bar pct={pctUsed} color={color} />
      <div className="mt-0.5 text-[9px] text-white/35 tabular-nums">
        {fmtExact(tokensToday)} tokens today
        <span className="text-white/20"> / {fmt(dailyLimit)} est. limit</span>
      </div>
    </div>
  )
}

// ─── Router ───────────────────────────────────────────────────────────────────

export function TokenBar({ modelKey, model, onReset }: Props) {
  if (modelKey === 'claude')      return <ClaudeBar     model={model} onReset={onReset} />
  if (modelKey === 'openaiQuota') return <CodexQuotaBar model={model} onReset={onReset} />
  if (modelKey === 'claudeCode')  return <ClaudeCodeBar model={model} onReset={onReset} />
  return                                 <CodexBar       model={model} onReset={onReset} />
}
