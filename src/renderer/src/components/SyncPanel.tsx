// Settings → Sync (desktop app): keep chats the same here and on your own Photon server.
import { useEffect, useState } from 'react'
import type { SyncStatus } from '../../../shared/sync'
import { api } from '../api'

const when = (ts: number): string => {
  const d = new Date(ts)
  const today = new Date().toDateString() === d.toDateString()
  return (today ? 'Today' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })) + ' ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

function summary(s: SyncStatus): string {
  const l = s.last
  if (!l) return ''
  const parts = [l.pulled && `${l.pulled} from the server`, l.pushed && `${l.pushed} to the server`, l.deleted && `${l.deleted} deleted`, l.conflicts && `${l.conflicts} changed on both sides (both versions kept)`, l.waiting && `${l.waiting} waiting for the next sync`].filter(Boolean)
  return parts.length ? parts.join(', ') : 'Everything was already the same.'
}

export function SyncPanel() {
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    void api.syncStatus().then(setStatus)
    return api.onSyncStatus(setStatus)
  }, [])

  const connect = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      setStatus(await api.syncConnect(url, key))
      setKey('')
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2>Sync</h2>
      <p className="muted small">
        Keep your chats the same here and on your own Photon server (the browser version). Chats copy both ways every few minutes and shortly after
        each reply; a chat deleted on one side is deleted on the other. When a chat changed on both sides, both versions are kept. Only your own chats
        on the server sync, over HTTPS, and each side keeps them encrypted as before.
      </p>
      {status?.configured ? (
        <>
          <div className="field">
            <label>Server</label>
            <div className="row gap">
              <span className="small grow mono">
                {status.url}
                {status.account ? ` · ${status.account}` : ''}
              </span>
              <button className="btn" disabled={status.running} onClick={async () => setStatus(await api.syncNow())}>
                {status.running ? 'Syncing…' : 'Sync now'}
              </button>
              <button className="btn ghost" onClick={async () => setStatus(await api.syncDisconnect())}>
                Disconnect
              </button>
            </div>
          </div>
          <div className="field">
            <label>Last sync</label>
            <span className="small">{status.lastAt ? `${when(status.lastAt)}. ${summary(status)}` : status.running ? 'Syncing for the first time…' : 'Not yet'}</span>
            {status.lastError && <div className="danger-text small">{status.lastError}</div>}
          </div>
          <p className="muted small">Disconnecting stops syncing. Your chats stay here and on the server.</p>
        </>
      ) : (
        <>
          <p className="small">
            On your server, open <b>Account</b> → <b>Desktop app sync</b>, make a sync key, and paste it here with the server’s address.
          </p>
          <div className="field">
            <label htmlFor="sync-url">Server address</label>
            <input id="sync-url" className="input mono" placeholder="https://chat.example.com" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="sync-key">Sync key</label>
            <input id="sync-key" className="input mono" type="password" placeholder="lcs_…" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
          </div>
          {error && <div className="danger-text small">{error}</div>}
          <div className="row gap">
            <button className="btn primary" disabled={busy || !url.trim() || !key.trim()} onClick={() => void connect()}>
              {busy ? 'Connecting…' : 'Connect and sync'}
            </button>
          </div>
        </>
      )}
    </>
  )
}
