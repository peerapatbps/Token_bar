import { useEffect, useLayoutEffect, useRef } from 'react'
import { ModelKey, useTokenStore } from './store'
import { CompactCard } from './components/CompactCard'
import { Controls } from './components/Controls'

interface TokenUpdatePayload {
  model: ModelKey | 'openai'   // 'openai' still emitted by watcher even though bar removed
  contextTokens: number
  contextLimit: number
  modelName: string
  timestamp: number
  tokensToday?: number
  dailyLimit?: number
  quotaPrimary?:   { usedPct: number; windowMinutes: number; resetAfterSeconds: number }
  quotaSecondary?: { usedPct: number; windowMinutes: number; resetAfterSeconds: number }
  planType?: string
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function resetAsTime(seconds: number): string {
  if (seconds <= 0) return 'now'
  const at = new Date(Date.now() + seconds * 1000)
  return at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
}

function resetAsWeekday(seconds: number): string {
  if (seconds <= 0) return 'now'
  const at = new Date(Date.now() + seconds * 1000)
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return `${days[at.getDay()]} ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`
}

function fmtK(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000)     return `${Math.round(n / 1_000)}k`
  return String(n)
}

// ─── App ─────────────────────────────────────────────────────────────────────

export default function App() {
  const { models, updateModel, resetModel, setClickThrough } = useTokenStore()
  const rootRef = useRef<HTMLDivElement>(null)

  // Auto-resize window height after every render
  useLayoutEffect(() => {
    const el = rootRef.current
    if (el) window.tokenBar?.resize(el.scrollHeight)
  })

  useEffect(() => {
    if (!window.tokenBar) return

    const offUpdate = window.tokenBar.onTokenUpdate((raw) => {
      const data = raw as TokenUpdatePayload
      // 'openai' (Codex context) is still emitted but has no UI bar — just update store silently
      if (data.model === 'openai') return
      updateModel(data.model as ModelKey, data.contextTokens, data.contextLimit, data.modelName, {
        tokensToday:    data.tokensToday,
        dailyLimit:     data.dailyLimit,
        quotaPrimary:   data.quotaPrimary,
        quotaSecondary: data.quotaSecondary,
        planType:       data.planType,
      })
    })

    const offCT    = window.tokenBar.onClickThroughChanged((val) => setClickThrough(val))
    const offReset = window.tokenBar.onTokensReset((model) => resetModel(model as ModelKey))

    return () => { offUpdate(); offCT(); offReset() }
  }, [updateModel, resetModel, setClickThrough])

  const handleReset = (model: ModelKey) => {
    resetModel(model)
    window.tokenBar?.resetTokens(model)
  }

  // ── Derived values ─────────────────────────────────────────────────────────

  const quota     = models.openaiQuota
  const ccCtx     = models.claudeCode
  const desktop   = models.claude

  const p5h = quota.quotaPrimary
  const pWk = quota.quotaSecondary

  const codex5hPct    = p5h ? 100 - p5h.usedPct : 0
  const codexWeekPct  = pWk ? 100 - pWk.usedPct : 0
  const codex5hSub    = p5h ? `resets ${resetAsTime(p5h.resetAfterSeconds)}` : 'no data'
  const codexWeekSub  = pWk ? `resets ${resetAsWeekday(pWk.resetAfterSeconds)}` : 'no data'

  const ctxPct   = ccCtx.contextLimit > 0
    ? ((ccCtx.contextLimit - ccCtx.contextTokens) / ccCtx.contextLimit) * 100
    : 100
  const ctxSub   = `${ccCtx.modelName} · ${fmtK(ccCtx.contextTokens)}/${fmtK(ccCtx.contextLimit)}`

  const tokensToday   = desktop.tokensToday ?? desktop.contextTokens
  const DAILY_LIMIT   = desktop.dailyLimit ?? 1_000_000
  const desktopPct    = ((DAILY_LIMIT - tokensToday) / DAILY_LIMIT) * 100
  const desktopSub    = `${tokensToday.toLocaleString()} today`

  return (
    <div
      ref={rootRef}
      className="select-none p-2"
      style={{ background: 'transparent' }}
    >
      <div
        className="w-full rounded-xl px-2.5 pt-2 pb-1.5"
        style={{
          background:     'rgba(10, 10, 20, 0.87)',
          backdropFilter: 'blur(12px)',
          border:         '1px solid rgba(255,255,255,0.08)',
          boxShadow:      '0 8px 32px rgba(0,0,0,0.5)',
        }}
      >
        {/* Header — drag handle only on this strip */}
        <div
          className="flex items-center justify-between mb-2 cursor-grab active:cursor-grabbing"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        >
          <div className="flex items-center gap-1.5">
            <div className="w-1.5 h-1.5 rounded-full bg-blue-400/80" />
            <span className="text-[9px] font-bold text-white/55 tracking-widest uppercase">
              Token Bar
            </span>
          </div>
          <span className="text-[8px] text-white/20 italic">log watcher</span>
        </div>

        {/* 2×2 grid */}
        <div className="grid grid-cols-2 gap-1.5">
          <CompactCard
            label="Codex 5hr"
            percent={codex5hPct}
            subtitle={codex5hSub}
            waiting={quota.waiting || !p5h}
            onReset={() => handleReset('openaiQuota')}
          />
          <CompactCard
            label="Codex Weekly"
            percent={codexWeekPct}
            subtitle={codexWeekSub}
            waiting={quota.waiting || !pWk}
            onReset={() => handleReset('openaiQuota')}
          />
          <CompactCard
            label="Claude Code"
            percent={ctxPct}
            subtitle={ctxSub}
            waiting={ccCtx.waiting}
            onReset={() => handleReset('claudeCode')}
          />
          <CompactCard
            label="Claude Desktop"
            percent={desktopPct}
            subtitle={desktopSub}
            waiting={desktop.waiting}
            onReset={() => handleReset('claude')}
          />
        </div>

        {/* Footer status bar */}
        <Controls />
      </div>
    </div>
  )
}
