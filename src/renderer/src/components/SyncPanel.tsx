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
  const parts = [l.live && `${l.live} replying now, sent as it streams`, l.pulled && `${l.pulled} from the server`, l.pushed && `${l.pushed} to the server`, l.deleted && `${l.deleted} deleted`, l.conflicts && `${l.conflicts} changed on both sides (both versions kept)`, l.waiting && `${l.waiting} waiting for the next sync`].filter(Boolean)
  return parts.length ? parts.join(', ') : 'Everything was already the same.'
}

export function SyncPanel() {
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [withKey, setWithKey] = useState(false)
  useEffect(() => {
    void api.syncStatus().then(setStatus)
    return api.onSyncStatus(setStatus)
  }, [])

  const clean = (e: unknown): string => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))

  const signIn = async (): Promise<void> => {
    setWaiting(true)
    setError('')
    try {
      setStatus(await api.syncSignIn(url))
    } catch (e) {
      const text = clean(e)
      if (text !== 'Cancelled.') setError(text)
    } finally {
      setWaiting(false)
    }
  }

  const connect = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      setStatus(await api.syncConnect(url, key))
      setKey('')
    } catch (e) {
      setError(clean(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2>Sync</h2>
      <p className="muted small">
        Keep your chats the same here and on your Photon server, so they're on the website, your phone and VS Code too. A chat started anywhere shows
        up here within seconds, and a reply Claude is writing here shows up there as it streams in. The chats already on this computer are uploaded
        once when you connect. A chat deleted on one side is deleted on the other; when a chat changed on both sides, both versions are kept. Only your
        own chats sync, over HTTPS, and each side keeps them encrypted as before.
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
            <span className="small muted">{status.live ? 'Live: changes on your other devices show up here within seconds.' : 'Not live right now: syncing every few minutes until the server can be reached.'}</span>
            {status.lastError && <div className="danger-text small">{status.lastError}</div>}
          </div>
          <p className="muted small">Disconnecting stops syncing. Your chats stay here and on the server.</p>
        </>
      ) : (
        <>
          <div className="field">
            <label htmlFor="sync-url">Server address</label>
            <input id="sync-url" className="input mono" placeholder="https://chat.example.com" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" />
          </div>
          {!withKey ? (
            <>
              <p className="small muted">Your browser opens your server. Sign in there if you aren't already, type your authenticator code, and choose Allow.</p>
              {error && <div className="danger-text small">{error}</div>}
              <div className="row gap">
                <button className="btn primary" disabled={waiting || !url.trim()} onClick={() => void signIn()}>
                  {waiting ? 'Waiting for your browser…' : 'Sign in with your browser'}
                </button>
                {waiting && (
                  <button className="btn ghost" onClick={() => void api.syncCancelSignIn()}>
                    Cancel
                  </button>
                )}
                <button className="btn ghost" onClick={() => (setWithKey(true), setError(''))}>
                  Use a sync key instead
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="small">
                On your server, open <b>Account</b> → <b>Desktop app sync</b>, make a sync key, and paste it here.
              </p>
              <div className="field">
                <label htmlFor="sync-key">Sync key</label>
                <input id="sync-key" className="input mono" type="password" placeholder="lcs_…" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
              </div>
              {error && <div className="danger-text small">{error}</div>}
              <div className="row gap">
                <button className="btn primary" disabled={busy || !url.trim() || !key.trim()} onClick={() => void connect()}>
                  {busy ? 'Connecting…' : 'Connect and sync'}
                </button>
                <button className="btn ghost" onClick={() => (setWithKey(false), setError(''))}>
                  Sign in with your browser instead
                </button>
              </div>
            </>
          )}
        </>
      )}
    </>
  )
}
