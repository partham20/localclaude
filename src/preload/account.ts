// The installed desktop app's window onto your Photon server (see main/accountWindow.ts). The page gets no
// Node and nothing else from this computer: only the app's own updates (Settings → General → Updates).
import { contextBridge, ipcRenderer } from 'electron'
import type { AppUpdateBridge, AppUpdateStatus } from '../shared/appUpdate'

const inv = <T>(ch: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(`desktop:update:${ch}`, ...args) as Promise<T>

const updates: AppUpdateBridge = {
  status: () => inv('status'),
  check: () => inv('check'),
  download: () => inv('download'),
  restart: () => inv('restart'),
  setMode: (mode) => inv('setMode', mode),
  setAllowed: (allowed) => inv('setAllowed', allowed),
  openReleasePage: () => inv('openReleasePage'),
  onStatus: (cb) => {
    const fn = (_e: unknown, s: AppUpdateStatus): void => cb(s)
    ipcRenderer.on('desktop:update:status', fn)
    return () => void ipcRenderer.removeListener('desktop:update:status', fn)
  }
}

contextBridge.exposeInMainWorld('photonDesktop', { updates })
