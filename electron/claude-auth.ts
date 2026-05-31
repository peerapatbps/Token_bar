// claude-auth.ts
// Claude quota via web session is not feasible:
//   - Claude Desktop uses OAuth Bearer tokens for api.anthropic.com, not claude.ai web cookies
//   - The Desktop Cookies file contains no claude.ai web session cookies
//   - All hidden-BrowserWindow attempts load unauthenticated (login page only)
//
// This file is kept as a stub so imports in main.ts compile cleanly.
// It exports no-op functions; the quota bars show "not available" in the UI.

export interface ClaudeQuota {
  primaryUsedPct:         number
  primaryWindowMinutes:   number
  primaryResetSeconds:    number
  weeklyUsedPct:          number
  weeklyWindowMinutes:    number
  weeklyResetSeconds:     number
  planType:               string
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function startClaudeQuotaWatcher(_onUpdate: (quota: ClaudeQuota) => void): void {
  console.log('[Claude Auth] Quota watcher disabled — no accessible claude.ai web session')
}

export function stopClaudeQuotaWatcher(): void {
  // no-op
}
