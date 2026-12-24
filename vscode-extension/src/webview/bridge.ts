// The page's side of the conversation with the extension. The extension holds the app key and talks to
// your Photon; the page asks it for things and hears what happens.
import type { FeatureMap } from '../../../src/shared/features'
import type { VsKey } from '../../../src/shared/vscode'
import type { Colors } from './colors'

declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): unknown; setState(s: unknown): void }
export const vscode = acquireVsCodeApi()

export type Width = 'narrow' | 'medium' | 'wide' | 'full'

/** What the extension tells every page: who's signed in where, and what's on. */
export interface PageState {
  server: string
  signedIn: boolean
  user?: string
  connected: boolean
  error: string
  folder: string
  otherEngines: boolean
  /** what the server lets you use (Admin → Features) */
  can: Partial<FeatureMap>
  /** the New Look's switches as they stand here */
  on: Partial<Record<VsKey, boolean>>
  /** the server knows the New Look's calls (Photon 1.35.0 or newer) */
  modern: boolean
  maximized: boolean
  signingIn: boolean
  /** VS Code's window has the focus */
  focused: boolean
  width: Width
}

export const blank: PageState = {
  server: '',
  signedIn: false,
  connected: false,
  error: '',
  folder: '',
  otherEngines: true,
  can: {},
  on: {},
  modern: false,
  maximized: false,
  signingIn: false,
  focused: true,
  width: 'medium'
}

declare global {
  interface Window {
    PHOTON_PAGE?: { host: 'sidebar' | 'tab' | 'list'; chatId: string | null; colors?: Colors; width?: Width }
  }
}

export const post = (m: unknown): void => vscode.postMessage(m)

let nextId = 1
const waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>()

/** Ask your Photon for something, through the extension. */
export function call<T>(method: string, ...args: unknown[]): Promise<T> {
  const id = nextId++
  return new Promise<T>((ok, fail) => {
    waiting.set(id, { ok: ok as (v: unknown) => void, fail })
    post({ type: 'call', id, method, args })
  })
}

export function onMessage(fn: (m: { type: string; [k: string]: unknown }) => void): void {
  window.addEventListener('message', (ev: MessageEvent) => {
    const m = ev.data as { type: string; [k: string]: unknown }
    if (m?.type !== 'result') return fn(m)
    const w = waiting.get(m.id as number)
    waiting.delete(m.id as number)
    if (m.ok) w?.ok(m.value)
    else w?.fail(new Error(String(m.error)))
  })
}

/** a reply you marked, to find it again (kept by VS Code, on this computer) */
export interface Bookmark {
  /** the message it answers (see message.ts, Turn.key) */
  key: string
  text: string
}

export function toEl(html: string): HTMLElement {
  const t = document.createElement('template')
  t.innerHTML = html.trim()
  return t.content.firstElementChild as HTMLElement
}

export function ago(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const t = document.createElement('textarea')
    t.value = text
    document.body.appendChild(t)
    t.select()
    document.execCommand('copy')
    t.remove()
  }
}
