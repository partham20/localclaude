// The desktop app's own updates, the same way in both desktop apps: the local app through its preload
// (window.api), the installed account app through its window's preload (window.photonDesktop). A plain
// browser or phone has neither, so nothing about updates shows there.
import { useEffect, useState } from 'react'
import type { AppUpdateBridge, AppUpdateStatus } from '../../shared/appUpdate'
import { api } from './api'

declare global {
  interface Window {
    photonDesktop?: { updates?: AppUpdateBridge }
  }
}

let bridge: AppUpdateBridge | null | undefined

export function updateBridge(): AppUpdateBridge | null {
  if (bridge !== undefined) return bridge
  if (!api.isWeb)
    bridge = {
      status: api.updateStatus,
      check: api.checkForUpdates,
      download: api.downloadUpdate,
      restart: api.restartToUpdate,
      setMode: api.setUpdateMode,
      openReleasePage: api.openReleasePage,
      onStatus: api.onUpdateStatus
    }
  else bridge = window.photonDesktop?.updates ?? null
  return bridge
}

/** Where updates can be managed here, the status now (null until known, or where there are none). */
export function useAppUpdate(): AppUpdateStatus | null {
  const [s, setS] = useState<AppUpdateStatus | null>(null)
  useEffect(() => {
    const b = updateBridge()
    if (!b) return
    let live = true
    void b.status().then(
      (x) => live && setS(x),
      () => {}
    )
    const off = b.onStatus((x) => live && setS(x))
    return () => {
      live = false
      off()
    }
  }, [])
  return s
}
