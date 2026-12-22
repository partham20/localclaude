// Settings → General → Updates: how the desktop app updates itself, and the buttons for now.
import { useState } from 'react'
import { APP_UPDATE_MODES, updateLine, type AppUpdateMode } from '../../../shared/appUpdate'
import { updateBridge, useAppUpdate } from '../appUpdate'

export function AppUpdateSettings() {
  const s = useAppUpdate()
  const [busy, setBusy] = useState(false)
  const b = updateBridge()
  // a browser or phone, or the server: nothing to update here
  if (!b || !s) return null
  // development and tests: nothing to show (the server never gets here: it has no bridge)
  if (!s.supported) return null
  const run = (fn: () => Promise<unknown>): void => {
    setBusy(true)
    void fn().finally(() => setBusy(false))
  }
  return (
    <div className="field">
      <label>Updates</label>
      <div className="row gap">
        <select className="select" name="appUpdates" value={s.mode} disabled={!s.allowed} onChange={(e) => run(() => b.setMode(e.target.value as AppUpdateMode))}>
          {APP_UPDATE_MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
      <p className="muted small">
        You have Photon {s.current}. {updateLine(s)}
      </p>
      {s.how !== 'none' && (
        <div className="row gap">
          {s.state === 'ready' ? (
            <button className="btn primary" name="restartToUpdate" onClick={() => run(() => b.restart())}>
              Restart to update
            </button>
          ) : s.state === 'available' && s.how === 'self' ? (
            <button className="btn primary" name="downloadUpdate" disabled={busy} onClick={() => run(() => b.download())}>
              Download Photon {s.latest}
            </button>
          ) : s.state === 'available' ? (
            <button className="btn primary" name="openReleasePage" onClick={() => run(() => b.openReleasePage())}>
              Open the download page
            </button>
          ) : null}
          {s.state !== 'ready' && s.state !== 'downloading' && (
            <button className="btn" name="checkForUpdates" disabled={busy || s.state === 'checking'} onClick={() => run(() => b.check())}>
              Check for updates now
            </button>
          )}
        </div>
      )}
      {s.how === 'notify' && s.state !== 'available' && (
        <p className="muted small">This copy (the portable download{s.kind === 'mac' ? ', or the Mac app' : ''}) can’t replace itself, so updates open the download page instead.</p>
      )}
    </div>
  )
}
