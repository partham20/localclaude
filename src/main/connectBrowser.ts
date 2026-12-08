// "Sign in with your browser" for the desktop app's chat sync: opens your Photon server's /connect page,
// waits on this computer (http://127.0.0.1:<random port>) for the one-time code it hands back, and trades
// the code (with a PKCE verifier that never leaves this app) for a sync key. See server/connect.ts.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { hostname } from 'node:os'

const WAIT_MS = 5 * 60_000

export interface BrowserSignInDeps {
  open(url: string): Promise<void> | void
  fetchFn?: typeof fetch
  /** what the server lists the key as, e.g. this computer's name */
  deviceName?: string
  waitMs?: number
}

export interface BrowserSignInResult {
  key: string
  user: string
}

const PAGE = (title: string, text: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;display:flex;align-items:center;justify-content:center;min-height:90vh;background:#faf9f5;color:#2b2a27"><div style="max-width:420px;text-align:center"><h1 style="font-size:20px">${title}</h1><p>${text}</p></div>`

/** One sign-in at a time: a second click replaces the first. */
let current: { server: Server; fail: (e: Error) => void } | null = null

export function cancelBrowserSignIn(): void {
  current?.fail(new Error('Cancelled.'))
}

export async function signInWithBrowser(serverUrl: string, d: BrowserSignInDeps): Promise<BrowserSignInResult> {
  cancelBrowserSignIn()
  const verifier = randomBytes(48).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const state = randomBytes(18).toString('base64url')
  const fetchFn = d.fetchFn ?? fetch

  const code = await new Promise<string>((resolve, reject) => {
    let timer: NodeJS.Timeout | null = null
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (u.pathname !== '/callback') {
        res.writeHead(404).end()
        return
      }
      if (u.searchParams.get('state') !== state) {
        res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE('Sign-in didn’t match', 'Start again from Photon’s Settings → Sync.'))
        return
      }
      const error = u.searchParams.get('error')
      const got = u.searchParams.get('code')
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      if (error || !got) {
        res.end(PAGE('Not signed in', 'You can close this tab.'))
        done(new Error(error === 'access_denied' ? 'You chose Deny on the server.' : 'The server didn’t sign this app in.'))
      } else {
        res.end(PAGE('Signed in', 'Photon is syncing your chats. You can close this tab.'))
        done(null, got)
      }
    })
    const done = (e: Error | null, value?: string): void => {
      if (timer) clearTimeout(timer)
      if (current?.server === server) current = null
      server.close()
      server.closeAllConnections?.()
      if (e) reject(e)
      else resolve(value!)
    }
    current = { server, fail: (e) => done(e) }
    server.on('error', (e) => done(e))
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port
      const q = new URLSearchParams({
        client: 'desktop',
        redirect_uri: `http://127.0.0.1:${port}/callback`,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        name: (d.deviceName ?? hostname()).slice(0, 60)
      })
      timer = setTimeout(() => done(new Error('Sign-in timed out. Try again.')), d.waitMs ?? WAIT_MS)
      timer.unref()
      Promise.resolve(d.open(`${serverUrl}/connect?${q}`)).catch((e: Error) => done(e))
    })
  })

  const res = await fetchFn(`${serverUrl}/connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: verifier }),
    redirect: 'error'
  })
  const text = await res.text()
  let v: { key?: string; user?: string; error?: string; error_description?: string } = {}
  try {
    v = JSON.parse(text) as typeof v
  } catch {
    /* not JSON */
  }
  if (res.status === 404) throw new Error('This server has no browser sign-in yet. Update it to the newest Photon, or paste a sync key instead.')
  if (!res.ok || !v.key) throw new Error(v.error_description || v.error || `The server answered ${res.status}.`)
  return { key: v.key, user: v.user ?? '' }
}
