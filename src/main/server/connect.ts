// Browser sign-in for Photon's other apps (the desktop app, the VS Code extension, the command line).
//
// The app opens /connect in the browser with where to hand back to (redirect_uri), a random `state` and a
// PKCE code challenge. The person signs in there as usual (password + code, or a passkey) if they aren't
// already, and sees which app on which device is asking. Allow hands a one-time code back to the app,
// which trades it (with the PKCE verifier only it has) at POST /connect/token for a key: a sync key for
// the desktop app, an app key for the others. Keys made this way are listed and revoked on the Account
// page like the ones made there by hand.
import { createHash, randomBytes } from 'node:crypto'

export type ConnectClient = 'desktop' | 'vscode' | 'cli'

/** What the app asked for, checked. */
export interface ConnectAsk {
  client: ConnectClient
  redirectUri: string
  state: string
  challenge: string
  /** the device name the app sent, e.g. the computer's name */
  name: string
}

interface Pending {
  ask: ConnectAsk
  userId: string
  expires: number
}

export const CONNECT_CODE_MS = 5 * 60_000
const MAX_PENDING = 200

const CLIENTS: Record<ConnectClient, { label: string; kind: 'sync' | 'app' }> = {
  desktop: { label: 'Photon desktop app', kind: 'sync' },
  vscode: { label: 'Photon for VS Code', kind: 'app' },
  cli: { label: 'Photon command line', kind: 'app' }
}

/** Editors that open their own links (vscode://…): VS Code, its Insiders build and its close relatives. */
const APP_SCHEMES = new Set(['vscode:', 'vscode-insiders:', 'vscodium:', 'cursor:', 'windsurf:', 'code-oss:', 'positron:', 'trae:', 'kiro:'])
/** VS Code in a browser hands back through these (vscode.env.asExternalUri). */
const WEB_EDITOR_HOSTS = [/^vscode\.dev$/, /^insiders\.vscode\.dev$/, /^[a-z0-9-]+\.github\.dev$/]

export const clientLabel = (c: ConnectClient): string => CLIENTS[c].label
export const clientKind = (c: ConnectClient): 'sync' | 'app' => CLIENTS[c].kind

/**
 * Where a code may be handed back to: the app on this same computer (http://127.0.0.1:port or localhost),
 * an editor's own link scheme, VS Code on the web, or this server itself. Anything else could be a page
 * collecting keys, so it's refused.
 */
export function allowedRedirect(uri: string, serverOrigin?: string): boolean {
  if (uri.length > 2000) return false
  let u: URL
  try {
    u = new URL(uri)
  } catch {
    return false
  }
  if (u.username || u.password) return false
  if (APP_SCHEMES.has(u.protocol)) return true
  if (u.protocol === 'http:') return (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]') && !!u.port
  if (u.protocol === 'https:') return WEB_EDITOR_HOSTS.some((r) => r.test(u.hostname)) || (!!serverOrigin && u.origin === serverOrigin)
  return false
}

/** The /connect query, checked; a string says what's wrong. */
export function parseAsk(q: URLSearchParams, serverOrigin?: string): ConnectAsk | string {
  const client = q.get('client') ?? ''
  if (!Object.hasOwn(CLIENTS, client)) return 'This link doesn’t say which Photon app is asking.'
  const redirectUri = q.get('redirect_uri') ?? ''
  if (!allowedRedirect(redirectUri, serverOrigin)) return 'This link would send your sign-in somewhere Photon doesn’t trust.'
  const state = q.get('state') ?? ''
  if (!/^[A-Za-z0-9._~-]{8,200}$/.test(state)) return 'This link is missing its check value (state).'
  const challenge = q.get('code_challenge') ?? ''
  if ((q.get('code_challenge_method') ?? 'S256') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return 'This link is missing its PKCE check (S256 code_challenge).'
  const name = (q.get('name') ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60)
  return { client: client as ConnectClient, redirectUri, state, challenge, name }
}

/** The address to hand back to, with the code (or an error) and the app's state. */
export function handBack(ask: Pick<ConnectAsk, 'redirectUri' | 'state'>, params: Record<string, string>): string {
  const u = new URL(ask.redirectUri)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  u.searchParams.set('state', ask.state)
  return u.toString()
}

export const s256 = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url')

/** One-time codes waiting to be traded for a key. Kept in memory: a restart only means signing in again. */
export class ConnectCodes {
  private pending = new Map<string, Pending>()
  /** sign-ins someone denied, by their state, so an app that asks hears it (and stops waiting) */
  private denied = new Map<string, { challenge: string; expires: number }>()

  constructor(private now: () => number = Date.now) {}

  issue(ask: ConnectAsk, userId: string): string {
    this.prune()
    if (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value!)
    const code = 'lcc_' + randomBytes(24).toString('base64url')
    this.pending.set(code, { ask, userId, expires: this.now() + CONNECT_CODE_MS })
    return code
  }

  /** The code's request and who allowed it, once: a wrong verifier uses the code up too. */
  redeem(code: string, verifier: string): { ask: ConnectAsk; userId: string } | null {
    const p = this.pending.get(code)
    if (!p) return null
    this.pending.delete(code)
    if (p.expires < this.now()) return null
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || s256(verifier) !== p.ask.challenge) return null
    return { ask: p.ask, userId: p.userId }
  }

  /**
   * The code for a sign-in that this app started (its `state`) and only it can prove (its PKCE verifier),
   * without the code being handed back: for when the browser can't open the app (a blocked vscode:// link).
   * The code isn't used up here; the app trades it at /connect/token as usual. Null until it's allowed.
   */
  claim(state: string, verifier: string): string | null {
    if (!/^[A-Za-z0-9._~-]{8,200}$/.test(state) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return null
    const challenge = s256(verifier)
    const t = this.now()
    for (const [code, p] of this.pending) if (p.ask.state === state && p.ask.challenge === challenge && p.expires >= t) return code
    return null
  }

  /** Someone pressed Deny: an app asking with this sign-in's state and verifier hears so. */
  deny(ask: ConnectAsk): void {
    this.prune()
    if (this.denied.size >= MAX_PENDING) this.denied.delete(this.denied.keys().next().value!)
    this.denied.set(ask.state, { challenge: ask.challenge, expires: this.now() + CONNECT_CODE_MS })
  }

  /** Whether this sign-in (its state, proven by the verifier) was denied. */
  wasDenied(state: string, verifier: string): boolean {
    const d = this.denied.get(state)
    if (!d || d.expires < this.now() || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || s256(verifier) !== d.challenge) return false
    this.denied.delete(state)
    return true
  }

  private prune(): void {
    const t = this.now()
    for (const [k, v] of this.pending) if (v.expires < t) this.pending.delete(k)
    for (const [k, v] of this.denied) if (v.expires < t) this.denied.delete(k)
  }
}

/** The key's name on the Account page: the device name, or the app's. */
export function keyName(ask: ConnectAsk): string {
  const app = ask.client === 'desktop' ? 'Desktop app' : ask.client === 'vscode' ? 'VS Code' : 'Command line'
  return (ask.name ? `${ask.name} (${app})` : app).slice(0, 60)
}

/** An editor's own link (vscode://…): the editor asks Photon for its code itself (POST /connect/poll). */
export const isEditorLink = (uri: string): boolean => {
  try {
    return APP_SCHEMES.has(new URL(uri).protocol)
  } catch {
    return false
  }
}

/** A plain-words description of where the code goes, for the approve page. */
export function destination(uri: string): string {
  const u = new URL(uri)
  if (u.protocol === 'http:') return 'an app on this computer'
  if (APP_SCHEMES.has(u.protocol)) return u.protocol === 'cursor:' ? 'Cursor' : u.protocol === 'windsurf:' ? 'Windsurf' : u.protocol === 'vscodium:' ? 'VSCodium' : 'VS Code'
  return u.host
}
