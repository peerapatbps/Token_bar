import { create } from 'zustand'

// claudeCodeQuota removed — no on-disk data source exists
export type ModelKey = 'claude' | 'openai' | 'openaiQuota' | 'claudeCode'

export interface ModelState {
  displayName: string
  modelName: string
  contextLimit: number
  contextTokens: number
  lastUpdated: number | null
  waiting: boolean
  // Claude daily
  tokensToday?: number
  dailyLimit?: number
  // Codex quota
  quotaPrimary?:   { usedPct: number; windowMinutes: number; resetAfterSeconds: number }
  quotaSecondary?: { usedPct: number; windowMinutes: number; resetAfterSeconds: number }
  planType?: string
}

interface TokenStore {
  models: Record<ModelKey, ModelState>
  isClickThrough: boolean
  opacity: number
  updateModel: (
    model: ModelKey,
    contextTokens: number,
    contextLimit: number,
    modelName: string,
    extra?: Partial<Pick<ModelState, 'tokensToday' | 'dailyLimit' | 'quotaPrimary' | 'quotaSecondary' | 'planType'>>
  ) => void
  resetModel: (model: ModelKey) => void
  setClickThrough: (val: boolean) => void
  setOpacity: (val: number) => void
}

const DEFAULTS: Record<ModelKey, Pick<ModelState, 'displayName' | 'modelName' | 'contextLimit'>> = {
  claude:      { displayName: 'Claude Desktop', modelName: 'Claude Desktop',  contextLimit: 1_000_000 },
  openai:      { displayName: 'Codex',          modelName: 'gpt-4o',          contextLimit: 128_000 },
  openaiQuota: { displayName: 'Codex — Quota',  modelName: 'plus',            contextLimit: 100 },
  claudeCode:  { displayName: 'Claude Code',    modelName: 'claude-sonnet-4', contextLimit: 200_000 },
}

function makeModel(key: ModelKey): ModelState {
  return { ...DEFAULTS[key], contextTokens: 0, lastUpdated: null, waiting: true }
}

export const useTokenStore = create<TokenStore>((set) => ({
  models: {
    claude:      makeModel('claude'),
    openai:      makeModel('openai'),
    openaiQuota: makeModel('openaiQuota'),
    claudeCode:  makeModel('claudeCode'),
  },
  isClickThrough: false,
  opacity: 0.92,

  updateModel: (model, contextTokens, contextLimit, modelName, extra) =>
    set((state) => ({
      models: {
        ...state.models,
        [model]: {
          ...state.models[model],
          contextTokens: Math.min(contextTokens, contextLimit),
          contextLimit,
          modelName,
          lastUpdated: Date.now(),
          waiting: false,
          ...(extra ?? {}),
        },
      },
    })),

  resetModel: (model) =>
    set((state) => ({
      models: { ...state.models, [model]: makeModel(model) },
    })),

  setClickThrough: (val) => set({ isClickThrough: val }),
  setOpacity:      (val) => set({ opacity: val }),
}))

export function percentUsed(m: ModelState): number {
  return Math.min((m.contextTokens / m.contextLimit) * 100, 100)
}

// Claude daily: green when low, red when high
export function colorForClaudeDaily(pct: number): string {
  if (pct < 50) return '#22c55e'
  if (pct < 80) return '#eab308'
  return '#ef4444'
}

// Codex context: green when plenty free, red when nearly full
export function colorForContextPct(pctRemaining: number): string {
  if (pctRemaining > 50) return '#22c55e'
  if (pctRemaining > 20) return '#eab308'
  return '#ef4444'
}

// Codex quota: green when plenty remaining, red when low
export function colorForQuota(pctRemaining: number): string {
  if (pctRemaining > 50) return '#22c55e'
  if (pctRemaining > 20) return '#eab308'
  return '#ef4444'
}
