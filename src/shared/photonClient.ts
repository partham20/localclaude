// A Photon server, used from a program: the VS Code extension and the command line. They sign in with
// an app key (the server's Account page → Apps) and get the same API as the app's own window
// (makeApi), with calls over HTTP and the server's events over one long-lived stream.
import { makeApi } from './api'
import { decodeWire, encodeWire } from './wire'
import type { FeatureAccess } from './features'
import type { WebUserInfo } from './types'

export type PhotonApi = ReturnType<typeof makeApi>

export interface PhotonHello {
  user: WebUserInfo
  version: string
  features?: FeatureAccess
}

export interface PhotonClientOptions {
  /** the server's address, e.g. https://chat.example.com */
  server: string
  /** an app key (lca_…) */
  key: string
  /** the connection to the server's events came or went (it reconnects by itself) */
  onConnection?: (connected: boolean, error?: string) => void
  /** for tests */
  fetch?: typeof fetch
}

export interface PhotonClient {
  api: PhotonApi
  server: string
  /** who the key signs in as (checks the key and the address) */
  hello(): Promise<PhotonHello>
  /** stop listening for events */
  close(): void
}

/** The server's address as typed: https:// added when missing, no trailing slash, no path. */
export function normalizeServer(input: string): string {
  let s = input.trim()
  if (!s) throw new Error('Type your Photon’s address, like https://chat.example.com')
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = (/^(localhost|127\.|\[::1\])/.test(s) ? 'http://' : 'https://') + s
  let u: URL
  try {
    u = new URL(s)
  } catch {
    throw new Error(`“${input.trim()}” isn’t a web address.`)
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('The address should start with https://')
  // an app key over plain http only to this computer
  if (u.protocol === 'http:' && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname)) throw new Error('Use https:// (an app key only goes over plain http to this computer).')
  return u.origin
}

export function isAppKey(key: string): boolean {
  return /^lca_[A-Za-z0-9_-]{40,60}$/.test(key.trim())
}

/** Split a stream of server-sent events into the data of each event. */
export class SseParser {
  private buf = ''
  constructor(private onData: (data: string) => void) {}
  push(chunk: string): void {
    this.buf += chunk.replace(/\r\n/g, '\n')
    let at: number
    while ((at = this.buf.indexOf('\n\n')) >= 0) {
      const block = this.buf.slice(0, at)
      this.buf = this.buf.slice(at + 2)
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n')
      if (data) this.onData(data)
    }
  }
}

export function connectPhoton(o: PhotonClientOptions): PhotonClient {
  const server = normalizeServer(o.server)
  const key = o.key.trim()
  const doFetch = o.fetch ?? fetch
  const auth = { authorization: `Bearer ${key}` }
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  let clientId = ''
  let closed = false
  let stream: AbortController | null = null
  let retry = 1000

  async function failure(r: Response): Promise<Error> {
    let text = ''
    try {
      const j = (await r.json()) as { error?: string }
      text = j.error ?? ''
    } catch {
      /* not JSON */
    }
    return new Error(text || `Your Photon answered ${r.status} ${r.statusText}`.trim())
  }

  async function listen(): Promise<void> {
    while (!closed) {
      stream = new AbortController()
      try {
        const r = await doFetch(server + '/client/v1/events', { headers: { ...auth, accept: 'text/event-stream' }, signal: stream.signal })
        if (!r.ok || !r.body) throw await failure(r)
        retry = 1000
        o.onConnection?.(true)
        const parser = new SseParser((data) => {
          let msg: { ch?: string; payload?: unknown }
          try {
            msg = decodeWire(data) as typeof msg
          } catch {
            return
          }
          if (msg.ch === 'web:hello') clientId = String((msg.payload as { clientId?: string })?.clientId ?? '')
          for (const cb of listeners.get(String(msg.ch)) ?? []) cb(msg.payload)
        })
        const dec = new TextDecoder()
        const reader = r.body.getReader()
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          parser.push(dec.decode(value, { stream: true }))
        }
        if (!closed) o.onConnection?.(false)
      } catch (e) {
        if (closed) return
        o.onConnection?.(false, e instanceof Error ? e.message : String(e))
      }
      if (closed) return
      await new Promise((r) => setTimeout(r, retry))
      retry = Math.min(retry * 2, 30_000)
    }
  }

  let started = false
  const start = (): void => {
    if (started || closed) return
    started = true
    void listen()
  }

  const api = makeApi({
    inv: async <T>(channel: string, ...args: unknown[]): Promise<T> => {
      const r = await doFetch(server + '/client/v1/invoke', {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json', 'x-localclaude-client': clientId, ...(channel === 'terminal:write' ? { 'x-localclaude-call': channel } : {}) },
        body: encodeWire({ ch: channel, args })
      })
      if (!r.ok) throw await failure(r)
      const out = decodeWire(await r.text()) as { ok: boolean; value?: T; error?: string }
      if (!out.ok) throw new Error(out.error || 'Your Photon refused that.')
      return out.value as T
    },
    on: <T>(channel: string, cb: (payload: T) => void): (() => void) => {
      start()
      let set = listeners.get(channel)
      if (!set) listeners.set(channel, (set = new Set()))
      const fn = cb as (p: unknown) => void
      set.add(fn)
      return () => void set!.delete(fn)
    },
    pathForFile: () => '',
    filePaths: async () => [],
    setZoom: () => {},
    platform: 'web',
    web: true
  })

  return {
    api,
    server,
    async hello() {
      const r = await doFetch(server + '/client/v1/hello', { headers: auth })
      if (!r.ok) throw await failure(r)
      const j = (await r.json()) as PhotonHello & { ok: boolean }
      return { user: j.user, version: j.version, features: j.features }
    },
    close() {
      closed = true
      stream?.abort()
    }
  }
}
