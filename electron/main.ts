import { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, globalShortcut } from 'electron'
import { join } from 'path'
import { startWatcher, stopWatcher, resetWatcherModel, getLastKnownStates, ModelKey } from './watcher'
import { startClaudeQuotaWatcher, stopClaudeQuotaWatcher } from './claude-auth'

let overlayWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isClickThrough = false

const WINDOW_WIDTH = 320
const WINDOW_HEIGHT = 260  // tall enough for initial render; resized dynamically

function createOverlayWindow() {
  const { width } = screen.getPrimaryDisplay().workAreaSize

  overlayWindow = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    x: width - WINDOW_WIDTH - 20,
    y: 20,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  overlayWindow.setAlwaysOnTop(true, 'screen-saver')
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

  if (process.env.NODE_ENV === 'development') {
    overlayWindow.loadURL('http://localhost:5173')
  } else {
    overlayWindow.loadFile(join(__dirname, '../dist/index.html'))
  }

  // Once the renderer's JS has run and IPC listeners are attached, flush any
  // already-known state so bars show immediately without waiting for the next poll.
  overlayWindow.webContents.on('did-finish-load', () => {
    for (const payload of getLastKnownStates()) {
      overlayWindow?.webContents.send('token-update', payload)
    }
  })

  overlayWindow.on('closed', () => {
    overlayWindow = null
  })
}

function createTray() {
  const icon = nativeImage.createEmpty()
  tray = new Tray(icon)
  tray.setToolTip('Token Bar')

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Show / Hide',
      click: () => {
        if (overlayWindow) {
          overlayWindow.isVisible() ? overlayWindow.hide() : overlayWindow.show()
        }
      },
    },
    {
      label: 'Toggle Click-Through',
      click: () => toggleClickThrough(),
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => app.quit(),
    },
  ])
  tray.setContextMenu(contextMenu)
}

function toggleClickThrough() {
  if (!overlayWindow) return
  isClickThrough = !isClickThrough
  overlayWindow.setIgnoreMouseEvents(isClickThrough, { forward: true })
  overlayWindow.webContents.send('click-through-changed', isClickThrough)
}

// IPC handlers
ipcMain.on('toggle-click-through', () => toggleClickThrough())

ipcMain.on('close-window', () => overlayWindow?.hide())

ipcMain.on('set-opacity', (_event, opacity: number) => {
  if (overlayWindow) overlayWindow.setOpacity(Math.max(0.3, Math.min(1, opacity)))
})

ipcMain.on('reset-tokens', (_event, model: string) => {
  resetWatcherModel(model as ModelKey)
  overlayWindow?.webContents.send('tokens-reset', model)
})

ipcMain.on('resize', (_event, contentHeight: number) => {
  if (!overlayWindow) return
  // Add 4px buffer to avoid any sub-pixel clipping
  const h = Math.max(80, Math.ceil(contentHeight) + 4)
  overlayWindow.setContentSize(WINDOW_WIDTH, h)
})


app.whenReady().then(() => {
  createOverlayWindow()
  createTray()

  startWatcher((data) => {
    overlayWindow?.webContents.send('token-update', data)
  })

  // Claude quota watcher (currently disabled — no accessible web session)
  startClaudeQuotaWatcher(() => {})

  // Ctrl+Shift+T — toggle click-through from anywhere, even when PASS mode is active
  globalShortcut.register('Ctrl+Shift+T', () => toggleClickThrough())

  // Ctrl+Shift+Q — quit from anywhere
  globalShortcut.register('Ctrl+Shift+Q', () => app.quit())

  // Ctrl+Shift+H — show / hide
  globalShortcut.register('Ctrl+Shift+H', () => {
    if (!overlayWindow) return
    overlayWindow.isVisible() ? overlayWindow.hide() : overlayWindow.show()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') stopWatcher()
})

app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('before-quit', () => { stopWatcher(); stopClaudeQuotaWatcher() })

app.on('activate', () => {
  if (!overlayWindow) createOverlayWindow()
})
