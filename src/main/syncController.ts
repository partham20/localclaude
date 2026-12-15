// The desktop app's side of chat sync: talks to your Photon server over HTTPS with a sync key, and keeps
// both sides the same as things happen. It listens to the server (/sync/v1/events) and syncs within a
// second or two of a chat changing there (on the website, your phone or VS Code), sends a chat Claude is
// replying in here while the reply streams in, and still runs a full pass every few minutes in case the
// connection dropped. It tells the window how it went (Settings → Sync).
import { ChatSyncSide, runSync, type SyncRemote } from './chatSync'
import { log } from './log'
import type { SyncState } from './store'
import { decodeWire, encodeWire } from '../shared/wire'
import { looksLikeSyncKey, syncServerUrl, type SyncChat, type SyncHead, type SyncHeadsReply, type SyncStatus } from '../shared/sync'

const TIMEOUT_MS = 60_000
const EVERY_MS = 3 * 60_000
const FIRST_MS = 3_000
const AFTER_REPLY_MS = 1_500
/** after the server says a chat changed */
const AFTER_SERVER_MS = 300
/** a chat replying here is sent at most this often while it streams */
const LIVE_MS = 2_500
/** waits before listening again after the server's stream ends: 2s, 4s, … up to a minute */
const RETRY_MAX_MS = 60_000

export class SyncHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

/** Plain http only to this computer (for testing); everything else must be https. */
export function allowedSyncUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
  } catch {
    return false
  }
}

/** Your server, reached with fetch. */
export function httpRemote(url: string, key: string, fetchFn: typeof fetch = fetch): SyncRemote & { hello(): Promise<{ user: string; name: string; version: string }> } {
  const call = async <T>(method: string, path: string, body?: unknown, okStatus: number[] = [200]): Promise<{ status: number; value: T }> => {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
    try {
      const res = await fetchFn(url + path, {
        method,
        headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: body !== undefined ? encodeWire(body) : undefined,
        signal: ctl.signal,
        redirect: 'error'
      })
      const text = await res.text()
      let value: unknown
      try {
        value = text ? decodeWire(text) : undefined
      } catch {
        value = undefined
      }
      if (!okStatus.includes(res.status)) {
        const msg = (value as { error?: string } | undefined)?.error
        throw new SyncHttpError(res.status, msg || (res.status === 404 ? 'This server has no chat sync. Update it to the newest Photon.' : `The server answered ${res.status}.`))
      }
      return { status: res.status, value: value as T }
    } catch (e) {
      if (e instanceof SyncHttpError) throw e
      if ((e as Error).name === 'AbortError') throw new Error('The server took too long to answer.')
      throw new Error(`Couldn't reach the server: ${(e as Error).message}`)
    } finally {
      clearTimeout(timer)
    }
  }
  const chat = (id: string): string => `/sync/v1/chats/${encodeURIComponent(id)}`
  return {
    hello: async () => (await call<{ user: string; name: string; version: string }>('GET', '/sync/v1/hello')).value,
    heads: async () => {
      const v = (await call<SyncHeadsReply>('GET', '/sync/v1/heads')).value
      return { heads: Array.isArray(v?.heads) ? v.heads : [], deleted: Array.isArray(v?.deleted) ? v.deleted : [] }
    },
    get: async (id) => (await call<{ chat: SyncChat; fp: string }>('GET', chat(id))).value,
    put: async (id, c, base) => {
      const r = await call<{ head: SyncHead }>('PUT', chat(id), { chat: c, base }, [200, 409])
      return r.status === 409 ? { conflict: true } : { head: r.value.head }
    },
    remove: async (id, base) => {
      const r = await call('DELETE', `${chat(id)}?base=${encodeURIComponent(base)}`, undefined, [200, 409])
      return r.status === 409 ? { conflict: true } : { ok: true }
    }
  }
}

export interface SyncControllerDeps {
  side: ChatSyncSide
  get(): SyncState
  set(patch: Partial<SyncState>): void
  clear(): void
  /** tell the window */
  status(s: SyncStatus): void
  fetchFn?: typeof fetch
}

/**
 * Listens to the server's stream of changed chats and calls `changed` for each batch. Returns a stop
 * function. Reconnects with a growing wait when the stream ends or fails.
 */
export function listenForChanges(url: string, key: string, changed: (ids: string[]) => void, fetchFn: typeof fetch = fetch, onState?: (live: boolean) => void): () => void {
  let stopped = false
  let ctl: AbortController | null = null
  let wait = 2_000
  let timer: NodeJS.Timeout | null = null
  const again = (): void => {
    if (stopped) return
    timer = setTimeout(() => void open(), wait)
    timer.unref?.()
    wait = Math.min(wait * 2, RETRY_MAX_MS)
  }
  const open = async (): Promise<void> => {
    if (stopped) return
    ctl = new AbortController()
    try {
      const res = await fetchFn(url + '/sync/v1/events', { headers: { authorization: `Bearer ${key}`, accept: 'text/event-stream' }, signal: ctl.signal, redirect: 'error' })
      // an older server has no stream: the timed passes still sync, just later
      if (res.status === 404) return
      if (!res.ok || !res.body) throw new Error(`events: ${res.status}`)
      onState?.(true)
      // a changed chat while we weren't listening: one pass catches up
      changed([])
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        wait = 2_000
        buf += dec.decode(value, { stream: true })
        let i: number
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i)
          buf = buf.slice(i + 2)
          if (!/^event: changed$/m.test(block)) continue
          const data = /^data: (.*)$/m.exec(block)?.[1]
          try {
            const ids = (JSON.parse(data ?? '{}') as { ids?: unknown }).ids
            changed(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [])
          } catch {
            changed([])
          }
        }
      }
    } catch (e) {
      if (stopped) return
      log('info', `sync: event stream: ${(e as Error).message}`)
    } finally {
      onState?.(false)
    }
    again()
  }
  void open()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    ctl?.abort()
  }
}

export class SyncController {
  private running = false
  private again = false
  private timer: NodeJS.Timeout | null = null
  private soon: NodeJS.Timeout | null = null
  private unlisten: (() => void) | null = null
  private listening = false
  private lastLive = 0

  constructor(private d: SyncControllerDeps) {}

  status(): SyncStatus {
    const s = this.d.get()
    return { configured: !!(s.url && s.key), url: s.url, account: s.account, running: this.running, live: this.listening, lastAt: s.lastAt, lastError: s.lastError, last: s.last }
  }

  start(): void {
    this.stop()
    this.timer = setInterval(() => void this.run(), EVERY_MS)
    this.timer.unref()
    this.later(FIRST_MS)
    const s = this.d.get()
    if (s.url && s.key)
      this.unlisten = listenForChanges(
        s.url,
        s.key,
        () => this.later(AFTER_SERVER_MS),
        this.d.fetchFn,
        (live) => {
          if (live === this.listening) return
          this.listening = live
          this.d.status(this.status())
        }
      )
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.soon) clearTimeout(this.soon)
    this.timer = this.soon = null
    this.unlisten?.()
    this.unlisten = null
    this.listening = false
  }

  /** Claude is replying in a chat here: send what's there so far, every few seconds while it streams. */
  live(): void {
    if (!this.status().configured || this.soon) return
    const gap = LIVE_MS - (Date.now() - this.lastLive)
    this.later(Math.max(gap, 0))
  }

  /** A sync a little later (after a reply, so a burst of turns makes one sync). */
  later(ms = AFTER_REPLY_MS): void {
    if (!this.status().configured) return
    if (this.soon) clearTimeout(this.soon)
    this.soon = setTimeout(() => {
      this.soon = null
      void this.run()
    }, ms)
    this.soon.unref()
  }

  /** A chat deleted here: the server deletes it too at the next sync (if it hasn't changed there). */
  deleted(id: string): void {
    const s = this.d.get()
    if (!s.url || !s.key || !s.pairs?.[id]) return
    this.d.set({ deleted: { ...s.deleted, [id]: Date.now() } })
    this.later()
  }

  async connect(urlIn: string, keyIn: string): Promise<SyncStatus> {
    const url = syncServerUrl(urlIn)
    const key = keyIn.trim()
    if (!url) throw new Error('That isn’t a web address.')
    if (!allowedSyncUrl(url)) throw new Error('Use your server’s https:// address.')
    if (!looksLikeSyncKey(key)) throw new Error('That doesn’t look like a sync key. Make one on your server’s Account page (Desktop app sync).')
    const hello = await httpRemote(url, key, this.d.fetchFn).hello()
    const before = this.d.get()
    // another server or account: start over (nothing is deleted, every chat is compared again)
    const fresh = before.url !== url || before.account !== hello.user
    this.d.set({ url, key, account: hello.user, lastError: undefined, ...(fresh ? { pairs: {}, deleted: {}, lastAt: undefined, last: undefined } : {}) })
    this.start()
    void this.run()
    return this.status()
  }

  /** "Sign in with your browser": `signIn` opens the server's approve page and returns the key it gave. */
  async signIn(urlIn: string, signIn: (url: string) => Promise<{ key: string }>): Promise<SyncStatus> {
    const url = syncServerUrl(urlIn)
    if (!url) throw new Error('That isn’t a web address.')
    if (!allowedSyncUrl(url)) throw new Error('Use your server’s https:// address.')
    const { key } = await signIn(url)
    return this.connect(url, key)
  }

  disconnect(): SyncStatus {
    this.stop()
    this.d.clear()
    this.d.status(this.status())
    return this.status()
  }

  /** One pass now (or right after the one that's running). */
  async run(): Promise<SyncStatus> {
    const s = this.d.get()
    if (!s.url || !s.key) return this.status()
    if (this.running) {
      this.again = true
      return this.status()
    }
    this.running = true
    this.lastLive = Date.now()
    this.d.status(this.status())
    try {
      const r = await runSync(this.d.side, httpRemote(s.url, s.key, this.d.fetchFn), { pairs: s.pairs ?? {}, deleted: s.deleted ?? {} }, (m) => this.d.set(m), { here: 'desktop', there: 'server' })
      const { errors, ...last } = r
      this.d.set({ lastAt: Date.now(), last, lastError: errors.length ? errors[0] : undefined })
      if (errors.length) log('warn', `sync: ${errors.length} chat(s) failed: ${errors[0]}`)
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e)
      this.d.set({ lastError: text })
      log('warn', 'sync:', text)
    } finally {
      this.running = false
      this.d.status(this.status())
    }
    if (this.again) {
      this.again = false
      return this.run()
    }
    return this.status()
  }
}
