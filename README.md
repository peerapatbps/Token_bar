# Token Bar

Small Electron overlay for watching token usage across Codex, Claude Code, and Claude Desktop in one place.

## What It Shows

- `Codex 5hr`: remaining percentage for the short Codex quota window
- `Codex Weekly`: remaining percentage for the longer Codex quota window
- `Claude Code`: remaining context window from the latest Claude Code session
- `Claude Desktop`: tokens used today from Claude Desktop local data

The overlay stays on top, can be click-through, and can be hidden to the system tray.

## How It Works

Token Bar reads data from local sources on Windows:

- Codex quotas and context from `~/.codex/logs_2.sqlite`
- Claude Code context from the newest `~/.claude/projects/*/*.jsonl`
- Claude Desktop daily usage from `AppData/Local/Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude/buddy-tokens.json`

It polls these sources every few seconds and updates the overlay automatically.

## Shortcuts

- `Ctrl+Shift+T`: toggle click-through
- `Ctrl+Shift+H`: show or hide overlay
- `Ctrl+Shift+Q`: quit app

## Development

```powershell
npm install
npm run dev
```

In development, Electron loads the Vite app at `http://localhost:5173`.

## Build

```powershell
npm run build
```

Build output is written to `release/`.

## Stack

- Electron
- React
- TypeScript
- Vite
- Zustand
- better-sqlite3

## Notes

- This project is currently Windows-focused because the watcher paths target local Windows app data.
- `electron/proxy.ts` is older proxy-based work; the current app flow is driven by local log/file watchers.
- Claude web quota watching is stubbed out right now because there is no accessible authenticated web session to reuse from Claude Desktop.
