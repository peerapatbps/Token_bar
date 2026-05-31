import Database from 'better-sqlite3'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'

export type ModelKey = 'claude' | 'openai' | 'openaiQuota' | 'claudeCode'

export type TokenUpdatePayload = {
  model: ModelKey
  contextTokens: number
  contextLimit: number
  modelName: string
  timestamp: number
  // Claude daily fields
  tokensToday?: number
  dailyLimit?: number
  // Codex quota fields (model === 'openaiQuota')
  quotaPrimary?:   { usedPct: number; windowMinutes: number; resetAfterSeconds: number }
  quotaSecondary?: { usedPct: number; windowMinutes: number; resetAfterSeconds: number }
  planType?: string
}

type UpdateCallback = (data: TokenUpdatePayload) => void

// ─── Path helpers ─────────────────────────────────────────────────────────────

function getCodexLogsDb(): string {
  return path.join(os.homedir(), '.codex', 'logs_2.sqlite')
}

/** Shorten model strings to fit the compact overlay label */
function shortenModel(raw: string): string {
  return raw
    .replace(/^claude-sonnet-(\d+)-(\d+)$/, 'c-s$1.$2')   // claude-sonnet-4-6 → c-s4.6
    .replace(/^claude-opus-(\d+)-(\d+)$/, 'c-o$1.$2')      // claude-opus-4-8   → c-o4.8
    .replace(/^claude-haiku-(\d+)-(\d+)$/, 'c-h$1.$2')     // claude-haiku-4-5  → c-h4.5
    .replace(/^claude-sonnet-(\d+)$/, 'c-s$1')              // claude-sonnet-4   → c-s4
    .replace(/^gpt-(\S+)$/, 'gpt-$1')                       // already short, keep as-is
}

function getClaudeCodeProjectsDir(): string {
  return path.join(os.homedir(), '.claude', 'projects')
}

function getBuddyTokensPath(): string {
  // Claude Desktop is packaged as a UWP/MSIX app; its roaming data lives in LocalCache
  return path.join(
    os.homedir(),
    'AppData', 'Local', 'Packages', 'Claude_pzs8sxrjxfjjc',
    'LocalCache', 'Roaming', 'Claude', 'buddy-tokens.json'
  )
}

// ─── In-memory cache ──────────────────────────────────────────────────────────

const lastKnown: Partial<Record<ModelKey, TokenUpdatePayload>> = {}

export function getLastKnownStates(): TokenUpdatePayload[] {
  return Object.values(lastKnown).filter(Boolean) as TokenUpdatePayload[]
}

// ─── SQLite helpers ───────────────────────────────────────────────────────────

function parseSpanKV(body: string): Record<string, string> {
  const result: Record<string, string> = {}
  const re = /([\w.]+)=(?:Some\((\d+)\)|(\S+?)(?=\s[\w.:]+=|\s*$))/g
  let m: RegExpExecArray | null
  while ((m = re.exec(body)) !== null) result[m[1]] = m[2] ?? m[3]
  return result
}

interface LogRow { id: number; feedback_log_body: string; ts: number }

let codexDb: Database.Database | null = null
let codexContextLastRowId = 0
let codexQuotaLastRowId   = 0

function openCodexDb(dbPath: string): Database.Database | null {
  if (!fs.existsSync(dbPath)) return null
  try {
    const db = new Database(dbPath, { readonly: true, fileMustExist: true })
    db.pragma('journal_mode = WAL')
    console.log(`[TokenBar] Opened Codex DB: ${dbPath}`)
    return db
  } catch (e) {
    console.error(`[TokenBar] Failed to open Codex DB: ${e}`)
    return null
  }
}

function ensureCodexDb(): Database.Database | null {
  if (!codexDb) codexDb = openCodexDb(getCodexLogsDb())
  return codexDb
}

// ─── Codex context-window polling ─────────────────────────────────────────────

function parseContextRow(row: LogRow): TokenUpdatePayload | null {
  const kv = parseSpanKV(row.feedback_log_body)
  const contextTokens = parseInt(kv['auto_compact_scope_tokens'] ?? kv['total_usage_tokens'] ?? '0', 10)
  const contextLimit  = parseInt(kv['auto_compact_scope_limit'] ?? '128000', 10)
  if (!contextTokens && !contextLimit) return null
  const modelMatch = row.feedback_log_body.match(/\bmodel=([\w.\-]+)/)
  return {
    model: 'openai',
    contextTokens,
    contextLimit,
    modelName: shortenModel(modelMatch?.[1] ?? 'gpt-4o'),
    timestamp: row.ts * 1000,
  }
}

function loadLatestContextRow(db: Database.Database): LogRow | undefined {
  return db.prepare(`
    SELECT id, feedback_log_body, ts FROM logs
    WHERE  target = 'codex_core::session::turn'
      AND  feedback_log_body LIKE '%total_usage_tokens=%'
    ORDER  BY id DESC LIMIT 1
  `).get() as LogRow | undefined
}

function pollCodexContext(onUpdate: UpdateCallback): void {
  const db = ensureCodexDb()
  if (!db) return
  try {
    const rows = db.prepare(`
      SELECT id, feedback_log_body, ts FROM logs
      WHERE  id > ?
        AND  target = 'codex_core::session::turn'
        AND  feedback_log_body LIKE '%total_usage_tokens=%'
      ORDER  BY id ASC
    `).all(codexContextLastRowId) as LogRow[]

    if (rows.length === 0) {
      if (lastKnown.openai) onUpdate(lastKnown.openai)
      return
    }
    for (const row of rows) {
      codexContextLastRowId = row.id
      const payload = parseContextRow(row)
      if (!payload) continue
      const t = row.feedback_log_body.match(/thread[._]id=([\w-]+)/)
      console.log(`[TokenBar Codex ctx] thread=${t?.[1] ?? '?'} model=${payload.modelName} ctx=${payload.contextTokens}/${payload.contextLimit}`)
      lastKnown.openai = payload
      onUpdate(payload)
    }
  } catch (e) {
    console.error('[TokenBar] Error polling Codex context:', e)
    try { codexDb?.close() } catch {}
    codexDb = null
  }
}

// ─── Codex quota polling ──────────────────────────────────────────────────────

interface RateLimitWindow { used_percent: number; window_minutes: number; reset_after_seconds: number }
interface RateLimitsMsg {
  type: 'codex.rate_limits'
  plan_type: string
  rate_limits: { primary: RateLimitWindow; secondary: RateLimitWindow }
}

function parseQuotaRow(row: LogRow): TokenUpdatePayload | null {
  // The JSON is embedded after "websocket event: "
  const match = row.feedback_log_body.match(/websocket event:\s*(\{.*"codex\.rate_limits".*\})\s*$/)
  if (!match) {
    // Fallback: grab first {...} that contains codex.rate_limits
    const m2 = row.feedback_log_body.match(/(\{"type":"codex\.rate_limits".*\})\s*$/)
    if (!m2) return null
    match ? null : Object.assign(match ?? [], [null, m2[1]])
    try {
      const msg: RateLimitsMsg = JSON.parse(m2[1])
      return buildQuotaPayload(msg, row.ts)
    } catch { return null }
  }
  try {
    const msg: RateLimitsMsg = JSON.parse(match[1])
    return buildQuotaPayload(msg, row.ts)
  } catch { return null }
}

function buildQuotaPayload(msg: RateLimitsMsg, ts: number): TokenUpdatePayload | null {
  const rl = msg.rate_limits
  if (!rl?.primary) return null
  // Use primary (short window) as the "main" bar value
  const pctRemaining = 100 - rl.primary.used_percent
  console.log(`[TokenBar Codex quota] plan=${msg.plan_type} primary=${rl.primary.used_percent}% used (${rl.primary.window_minutes}min) secondary=${rl.secondary?.used_percent}% used (${rl.secondary?.window_minutes}min)`)
  return {
    model: 'openaiQuota',
    contextTokens: pctRemaining,    // "remaining" out of 100
    contextLimit:  100,
    modelName:     msg.plan_type ?? 'plus',
    timestamp:     ts * 1000,
    planType:      msg.plan_type,
    quotaPrimary: {
      usedPct:           rl.primary.used_percent,
      windowMinutes:     rl.primary.window_minutes,
      resetAfterSeconds: rl.primary.reset_after_seconds,
    },
    quotaSecondary: rl.secondary ? {
      usedPct:           rl.secondary.used_percent,
      windowMinutes:     rl.secondary.window_minutes,
      resetAfterSeconds: rl.secondary.reset_after_seconds,
    } : undefined,
  }
}

function loadLatestQuotaRow(db: Database.Database): LogRow | undefined {
  return db.prepare(`
    SELECT id, feedback_log_body, ts FROM logs
    WHERE  feedback_log_body LIKE '%codex.rate_limits%'
      AND  feedback_log_body LIKE '%used_percent%'
    ORDER  BY id DESC LIMIT 1
  `).get() as LogRow | undefined
}

function pollCodexQuota(onUpdate: UpdateCallback): void {
  const db = ensureCodexDb()
  if (!db) return
  try {
    const rows = db.prepare(`
      SELECT id, feedback_log_body, ts FROM logs
      WHERE  id > ?
        AND  feedback_log_body LIKE '%codex.rate_limits%'
        AND  feedback_log_body LIKE '%used_percent%'
      ORDER  BY id ASC
    `).all(codexQuotaLastRowId) as LogRow[]

    if (rows.length === 0) {
      if (lastKnown.openaiQuota) onUpdate(lastKnown.openaiQuota)
      return
    }
    for (const row of rows) {
      codexQuotaLastRowId = row.id
      const payload = parseQuotaRow(row)
      if (!payload) continue
      lastKnown.openaiQuota = payload
      onUpdate(payload)
    }
  } catch (e) {
    console.error('[TokenBar] Error polling Codex quota:', e)
    try { codexDb?.close() } catch {}
    codexDb = null
  }
}

// ─── Claude Code JSONL polling ───────────────────────────────────────────────
//
// Claude Code writes one JSON object per line to:
//   ~/.claude/projects/{slug}/{session-id}.jsonl
//
// Assistant turns contain:
//   { type: "assistant", message: { usage: {
//       input_tokens, cache_read_input_tokens, cache_creation_input_tokens,
//       output_tokens, model
//   }}}
//
// Context window fill = input_tokens + cache_read_input_tokens + cache_creation_input_tokens
// Context limit       = 200,000 for claude-sonnet-4-x

const CLAUDE_CODE_CONTEXT_LIMIT = 200_000

interface ClaudeCodeUsage {
  input_tokens:                number
  cache_read_input_tokens?:    number
  cache_creation_input_tokens?: number
  output_tokens:               number
}
interface ClaudeCodeMsg {
  type:    string
  message?: { model?: string; usage?: ClaudeCodeUsage }
}

/** Return path + mtime of the most recently modified .jsonl in ~/.claude/projects/ */
function findNewestJsonl(): { filePath: string; mtime: number } | null {
  const projectsDir = getClaudeCodeProjectsDir()
  if (!fs.existsSync(projectsDir)) return null
  let best: { filePath: string; mtime: number } | null = null
  try {
    for (const slug of fs.readdirSync(projectsDir)) {
      const slugDir = path.join(projectsDir, slug)
      if (!fs.statSync(slugDir).isDirectory()) continue
      for (const file of fs.readdirSync(slugDir)) {
        if (!file.endsWith('.jsonl')) continue
        const filePath = path.join(slugDir, file)
        try {
          const mtime = fs.statSync(filePath).mtimeMs
          if (!best || mtime > best.mtime) best = { filePath, mtime }
        } catch {}
      }
    }
  } catch {}
  return best
}

/** Read the last N bytes of a file and return lines that might be JSON */
function tailLines(filePath: string, maxBytes = 32_768): string[] {
  try {
    const stat = fs.statSync(filePath)
    const size = stat.size
    const start = Math.max(0, size - maxBytes)
    const fd  = fs.openSync(filePath, 'r')
    const buf = Buffer.alloc(size - start)
    fs.readSync(fd, buf, 0, buf.length, start)
    fs.closeSync(fd)
    return buf.toString('utf8').split('\n').filter(Boolean)
  } catch { return [] }
}

let claudeCodeLastFilePath = ''
let claudeCodeLastMtime    = 0

function pollClaudeCodeContext(onUpdate: UpdateCallback): void {
  const newest = findNewestJsonl()
  if (!newest) {
    if (lastKnown.claudeCode) onUpdate(lastKnown.claudeCode)
    return
  }

  const { filePath, mtime } = newest
  const stat = (() => { try { return fs.statSync(filePath) } catch { return null } })()
  if (!stat) return

  // Re-emit cached state if file hasn't changed
  const currentMtime = stat.mtimeMs
  if (filePath === claudeCodeLastFilePath && currentMtime === claudeCodeLastMtime) {
    if (lastKnown.claudeCode) onUpdate(lastKnown.claudeCode)
    return
  }

  claudeCodeLastFilePath = filePath
  claudeCodeLastMtime    = currentMtime

  // Scan lines from the end to find the latest assistant turn with usage
  const lines = tailLines(filePath)
  for (let i = lines.length - 1; i >= 0; i--) {
    let obj: ClaudeCodeMsg
    try { obj = JSON.parse(lines[i]) } catch { continue }
    if (obj.type !== 'assistant' || !obj.message?.usage) continue

    const u = obj.message.usage
    const contextTokens =
      (u.input_tokens ?? 0) +
      (u.cache_read_input_tokens ?? 0) +
      (u.cache_creation_input_tokens ?? 0)
    const modelName = shortenModel(obj.message.model ?? 'claude-sonnet-4')

    const payload: TokenUpdatePayload = {
      model:         'claudeCode',
      contextTokens: Math.min(contextTokens, CLAUDE_CODE_CONTEXT_LIMIT),
      contextLimit:  CLAUDE_CODE_CONTEXT_LIMIT,
      modelName,
      timestamp:     currentMtime,
    }
    console.log(`[TokenBar Claude Code ctx] ${contextTokens}/${CLAUDE_CODE_CONTEXT_LIMIT} model=${modelName} file=${path.basename(filePath)}`)
    lastKnown.claudeCode = payload
    onUpdate(payload)
    return
  }
  // No usage found — re-emit cached
  if (lastKnown.claudeCode) onUpdate(lastKnown.claudeCode)
}

// ─── Claude buddy-tokens.json polling ────────────────────────────────────────

const CLAUDE_DAILY_LIMIT = 1_000_000

interface BuddyTokens { 'tokens-today': { date: string; tokens: number } }

function getTodayDate(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function pollBuddyTokens(onUpdate: UpdateCallback): void {
  const filePath = getBuddyTokensPath()
  if (!fs.existsSync(filePath)) return
  try {
    const raw    = fs.readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw) as BuddyTokens
    const entry  = parsed['tokens-today']
    if (!entry) return
    const today       = getTodayDate()
    const tokensToday = entry.date === today ? entry.tokens : 0
    console.log(`[TokenBar Claude] buddy-tokens: date=${entry.date} tokens=${entry.tokens} → today=${tokensToday}`)
    const payload: TokenUpdatePayload = {
      model: 'claude',
      contextTokens: tokensToday,
      contextLimit:  CLAUDE_DAILY_LIMIT,
      modelName:     'Claude Desktop',
      timestamp:     Date.now(),
      tokensToday,
      dailyLimit: CLAUDE_DAILY_LIMIT,
    }
    lastKnown.claude = payload
    onUpdate(payload)
  } catch (e) {
    console.error('[TokenBar] Error reading buddy-tokens.json:', e)
  }
}

// ─── Watcher lifecycle ────────────────────────────────────────────────────────

let pollInterval: ReturnType<typeof setInterval> | null = null

export function startWatcher(onUpdate: UpdateCallback): void {
  const dbPath    = getCodexLogsDb()
  const buddyPath = getBuddyTokensPath()

  const ccDir = getClaudeCodeProjectsDir()

  console.log('[TokenBar] === Starting watcher ===')
  console.log(`[TokenBar] Codex DB:             ${dbPath}    — exists: ${fs.existsSync(dbPath)}`)
  console.log(`[TokenBar] Claude buddy-tokens:  ${buddyPath} — exists: ${fs.existsSync(buddyPath)}`)
  console.log(`[TokenBar] Claude Code projects: ${ccDir}     — exists: ${fs.existsSync(ccDir)}`)

  // Pre-load latest rows into cache; main.ts flushes them on did-finish-load
  if (fs.existsSync(dbPath)) {
    const db = openCodexDb(dbPath)
    if (db) {
      try {
        const ctxRow = loadLatestContextRow(db)
        if (ctxRow) {
          const p = parseContextRow(ctxRow)
          if (p) {
            lastKnown.openai = p
            codexContextLastRowId = ctxRow.id
            console.log(`[TokenBar Codex ctx] Initial: ${p.contextTokens}/${p.contextLimit} model=${p.modelName}`)
          }
        }
        const qRow = loadLatestQuotaRow(db)
        if (qRow) {
          const p = parseQuotaRow(qRow)
          if (p) {
            lastKnown.openaiQuota = p
            codexQuotaLastRowId = qRow.id
            console.log(`[TokenBar Codex quota] Initial: primary=${p.quotaPrimary?.usedPct}% used secondary=${p.quotaSecondary?.usedPct}% used`)
          }
        }
      } catch (e) {
        console.error('[TokenBar] Error loading initial Codex state:', e)
      }
      db.close()
    }
  }

  // Pre-load Claude Desktop
  pollBuddyTokens((p) => { lastKnown.claude = p })

  // Pre-load Claude Code context (reads newest .jsonl tail synchronously)
  pollClaudeCodeContext((p) => { lastKnown.claudeCode = p })

  // Poll Codex every 3s; Claude buddy-tokens every 6s; Claude Code every 3s
  let claudeTick = 0
  pollInterval = setInterval(() => {
    pollCodexContext(onUpdate)
    pollCodexQuota(onUpdate)
    pollClaudeCodeContext(onUpdate)
    claudeTick++
    if (claudeTick >= 2) {
      pollBuddyTokens(onUpdate)
      claudeTick = 0
    }
  }, 3000)
}

export function stopWatcher(): void {
  if (pollInterval) { clearInterval(pollInterval); pollInterval = null }
  try { codexDb?.close() } catch {}
  codexDb = null
  console.log('[TokenBar] Watcher stopped.')
}

export function resetWatcherModel(model: ModelKey): void {
  if (model === 'openai') {
    codexContextLastRowId = 0
    delete lastKnown.openai
  } else if (model === 'openaiQuota') {
    codexQuotaLastRowId = 0
    delete lastKnown.openaiQuota
  } else if (model === 'claudeCode') {
    claudeCodeLastFilePath = ''
    claudeCodeLastMtime    = 0
    delete lastKnown.claudeCode
  } else {
    delete lastKnown.claude
  }
  // Reset the shared DB connection so next poll reopens cleanly
  if (model === 'openai' || model === 'openaiQuota') {
    try { codexDb?.close() } catch {}
    codexDb = null
  }
  console.log(`[TokenBar] Reset watcher state for: ${model}`)
}
