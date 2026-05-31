import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('tokenBar', {
  onTokenUpdate: (cb: (data: unknown) => void) => {
    ipcRenderer.on('token-update', (_event, data) => cb(data))
    return () => ipcRenderer.removeAllListeners('token-update')
  },
  onClickThroughChanged: (cb: (val: boolean) => void) => {
    ipcRenderer.on('click-through-changed', (_event, val) => cb(val))
    return () => ipcRenderer.removeAllListeners('click-through-changed')
  },
  onTokensReset: (cb: (model: string) => void) => {
    ipcRenderer.on('tokens-reset', (_event, model) => cb(model))
    return () => ipcRenderer.removeAllListeners('tokens-reset')
  },
  toggleClickThrough: () => ipcRenderer.send('toggle-click-through'),
  closeWindow: () => ipcRenderer.send('close-window'),
  setOpacity: (opacity: number) => ipcRenderer.send('set-opacity', opacity),
  resetTokens: (model: string) => ipcRenderer.send('reset-tokens', model),
  resize: (height: number) => ipcRenderer.send('resize', height),
})
