// The company model: a model your company runs on its own server behind an API endpoint, with each
// person's own API key. An admin sets the address and the models (Settings → Company model); each
// person pastes their own key, which stays in Photon's encrypted store and is never sent back to any
// browser, the admin's included. Chats on it run through OpenCode, with the company server as its only
// provider, so they get the same tools (files, commands, edits) as other chats.
// Shared by the main process and the window.

/** How the server speaks: OpenAI's /v1/chat/completions (vLLM, Ollama, LiteLLM…) or Anthropic's /v1/messages. */
export type CompanyApiStyle = 'openai' | 'anthropic'

/** The admin's setup (server-wide). Off until switched on with an address and at least one model. */
export interface CompanyEndpoint {
  on: boolean
  /** what people see in menus, e.g. "Delta AI" ('' = Company model) */
  name: string
  /** the address up to /v1, e.g. https://ai.example.internal/v1 */
  baseUrl: string
  style: CompanyApiStyle
  /** model names as the server knows them, separated by commas or new lines; the first is the default */
  models: string
  /** extra certificate authority (PEM), for a server with an internal or self-signed certificate */
  caCert: string
}

export const DEFAULT_COMPANY: CompanyEndpoint = { on: false, name: '', baseUrl: '', style: 'openai', models: '', caCert: '' }

export const COMPANY_STYLES: { value: CompanyApiStyle; label: string; hint: string }[] = [
  { value: 'openai', label: 'OpenAI-compatible', hint: '/v1/chat/completions, as vLLM, Ollama, LiteLLM and most self-hosted servers speak' },
  { value: 'anthropic', label: 'Anthropic-compatible', hint: '/v1/messages, the Anthropic Messages format' }
]

/** OpenCode's provider id for it: chat models are company/<model>. */
export const COMPANY_PROVIDER = 'company'

export const companyName = (c: Pick<CompanyEndpoint, 'name'> | undefined): string => c?.name.trim() || 'Company model'

/** The setup with every field present and of the right kind. */
export function cleanCompany(v: unknown): CompanyEndpoint {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const str = (x: unknown, max: number): string => (typeof x === 'string' ? x.slice(0, max) : '')
  return {
    on: o.on === true,
    name: str(o.name, 40).trim(),
    baseUrl: str(o.baseUrl, 500).trim(),
    style: o.style === 'anthropic' ? 'anthropic' : 'openai',
    models: str(o.models, 2000),
    caCert: str(o.caCert, 64_000).trim()
  }
}

export const companySettings = (s: { companyEndpoint?: unknown }): CompanyEndpoint => cleanCompany(s.companyEndpoint)

/** The model names, in order, without repeats. */
export function companyModels(c: Pick<CompanyEndpoint, 'models'>): string[] {
  const out: string[] = []
  for (const m of c.models.split(/[,\n]/)) {
    const t = m.trim()
    if (t && /^[\w.:/@+-]{1,120}$/.test(t) && !out.includes(t)) out.push(t)
  }
  return out
}

/**
 * The address the provider gets, up to /v1: http(s) only, no trailing slash, and without an endpoint
 * pasted on the end (…/chat/completions, …/messages). A bare host gets /v1. Undefined when it isn't one.
 */
export function companyBaseUrl(raw: string | undefined): string | undefined {
  let s = (raw ?? '').trim()
  if (!s) return undefined
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    if (!/^https?:\/\//i.test(s)) return undefined
  } else s = 'http://' + s
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return undefined
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined
  if (u.username || u.password) return undefined
  let path = u.pathname.replace(/\/+$/, '')
  path = path.replace(/\/(chat\/completions|completions|messages|models)$/i, '')
  if (!path) path = '/v1'
  return `${u.protocol}//${u.host}${path}`
}

/** Switched on, with an address and a model: chats can move to it. */
export function companyReady(c: CompanyEndpoint): boolean {
  return c.on && !!companyBaseUrl(c.baseUrl) && companyModels(c).length > 0
}

/** A model value as OpenCode names it, and back. */
export const companyModelValue = (model: string): string => `${COMPANY_PROVIDER}/${model}`
export const companyModelName = (value: string): string => (value.startsWith(COMPANY_PROVIDER + '/') ? value.slice(COMPANY_PROVIDER.length + 1) : value)

/** The model menu for chats on it. */
export function companyModelMenu(c: CompanyEndpoint): { value: string; displayName: string; description: string }[] {
  return companyModels(c).map((m, i) => ({ value: companyModelValue(m), displayName: m, description: i === 0 ? `${companyName(c)} · default` : companyName(c) }))
}

/** What one person sees about it. Never holds the key. */
export interface CompanyStatus {
  /** the admin switched it on, with an address and a model */
  ready: boolean
  name: string
  style: CompanyApiStyle
  models: string[]
  /** your own key is saved */
  keySaved: boolean
  /** OpenCode, which runs these chats, is on this computer (or server) */
  opencode: boolean
}

/** A key as pasted: no quotes, no spaces, a sensible length. */
export function cleanCompanyKey(raw: unknown): { key: string } | { error: string } {
  const key = String(raw ?? '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^Bearer\s+/i, '')
  if (!key) return { error: 'Paste your API key.' }
  if (/\s/.test(key)) return { error: 'That doesn’t look like a key: it has spaces in it.' }
  if (key.length > 4096) return { error: 'That key is too long.' }
  return { key }
}

/** "Check the connection": what the server answered. */
export interface CompanyCheck {
  ok: boolean
  /** milliseconds */
  ms: number
  /** what happened, in words */
  text: string
}
