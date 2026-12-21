// Each person's own skills, connectors and plugins (browser version). An admin turns them on for a role,
// person or device in Admin → Features ("Adding own skills, plugins and connectors"). Nobody else sees them,
// and only that person's own chats load them.
import type { McpServerEntry } from './types'
import type { PluginState } from './extensions'

/** Stands for a saved secret (an env value or a header) in what the browser gets back: send it unchanged to keep it. */
export const OWN_SECRET = '••••••••'

/** How many of each one person may have. */
export const OWN_LIMITS = { skills: 50, connectors: 20 }

/** The plugin folder Photon writes each person's own skills into: Claude Code knows them as my-skills:<name>. */
export const OWN_SKILLS_PLUGIN = 'my-skills'

export interface OwnSkill {
  name: string
  description: string
}

export interface OwnSkillDraft {
  name: string
  description: string
  body: string
  /** the name it had, when you're editing one */
  original?: string
}

export interface OwnState {
  /**
   * They have a Linux user of their own on this server (Admin → Server → Separate Linux users), so things
   * that run a program (local-command connectors and plugins) run as them, away from the server's files.
   */
  isolated: boolean
  skills: OwnSkill[]
  /** their connectors, with every env value and header shown as OWN_SECRET */
  connectors: Record<string, McpServerEntry>
  /** names they can't use for a connector (the server's own and Photon's) */
  taken: string[]
  /** their plugins (only with a Linux user of their own) */
  plugins?: PluginState
}

/** Names Photon's own connectors use in every chat. */
export const PHOTON_CONNECTORS = ['artifacts', 'memory', 'chats', 'knowledge', 'computer-use', 'followups']

/** A connector as someone other than an admin sees the server's: what it is, without its command line, tokens or keys. */
export function publicConnector(e: McpServerEntry): McpServerEntry {
  const type = e.type === 'http' || e.type === 'sse' ? e.type : 'stdio'
  if (type === 'stdio') {
    const cmd = (e.command ?? '').split(/[\\/]/).pop() ?? ''
    return { type, command: cmd, ...(e.enabled === false ? { enabled: false } : {}) }
  }
  let url = ''
  try {
    const u = new URL(e.url ?? '')
    url = `${u.protocol}//${u.host}${u.pathname}`
  } catch {
    url = ''
  }
  return { type, url, ...(e.enabled === false ? { enabled: false } : {}) }
}

/** One of their connectors, as the browser gets it back: secrets masked. */
export function maskConnector(e: McpServerEntry): McpServerEntry {
  const mask = (m?: Record<string, string>): Record<string, string> | undefined => (m ? Object.fromEntries(Object.keys(m).map((k) => [k, OWN_SECRET])) : undefined)
  const out: McpServerEntry = { ...e }
  if (e.env) out.env = mask(e.env)
  if (e.headers) out.headers = mask(e.headers)
  return out
}

/** A connector they sent, with each masked value put back from the one they saved before (same name, same key). */
export function unmaskConnector(next: McpServerEntry, saved: McpServerEntry | undefined): McpServerEntry {
  const fill = (m: Record<string, string> | undefined, was: Record<string, string> | undefined): Record<string, string> | undefined => {
    if (!m) return undefined
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(m)) {
      if (v !== OWN_SECRET) out[k] = v
      else if (was && typeof was[k] === 'string') out[k] = was[k]
      // a masked value with nothing saved behind it is dropped
    }
    return Object.keys(out).length ? out : undefined
  }
  const out: McpServerEntry = { ...next }
  const env = fill(next.env, saved?.env)
  const headers = fill(next.headers, saved?.headers)
  if (env) out.env = env
  else delete out.env
  if (headers) out.headers = headers
  else delete out.headers
  return out
}

/** What's wrong with a connector someone wants as their own, or null. Only the kinds and fields Photon knows are kept. */
export function ownConnectorProblem(name: string, e: unknown, o: { isolated: boolean; taken: string[]; existing: string[] }): string | null {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) return 'Use letters, numbers, - and _ for the name (up to 40).'
  if (o.taken.includes(name)) return `“${name}” is already used on this Photon. Pick another name.`
  if (!e || typeof e !== 'object') return 'That isn’t a connector.'
  const x = e as McpServerEntry
  const type = x.type ?? 'stdio'
  if (type === 'stdio') {
    if (!o.isolated) return 'A local-command connector runs a program on the server, so it needs a Linux user of your own here. Ask an admin to turn on Separate Linux users, or add a remote (HTTP) one.'
    if (typeof x.command !== 'string' || !x.command.trim()) return 'Add the command that starts the server, like npx or python.'
    if (x.args !== undefined && (!Array.isArray(x.args) || x.args.some((a) => typeof a !== 'string'))) return 'The arguments should be text.'
  } else if (type === 'http' || type === 'sse') {
    try {
      const u = new URL(String(x.url ?? ''))
      if (!/^https?:$/.test(u.protocol)) throw new Error()
    } catch {
      return 'Add the server’s URL, starting with https://'
    }
  } else return 'Pick a local command, or a remote (HTTP or SSE) server.'
  const pairs = (m: unknown): boolean => m === undefined || (!!m && typeof m === 'object' && !Array.isArray(m) && Object.values(m).every((v) => typeof v === 'string'))
  if (!pairs(x.env) || !pairs(x.headers)) return 'Values should be text.'
  return null
}

/** A connector cut down to the fields Photon uses (anything else a browser sends is dropped). */
export function cleanConnector(e: McpServerEntry): McpServerEntry {
  const type = e.type ?? 'stdio'
  const enabled = e.enabled !== false
  if (type === 'stdio') return { type, command: String(e.command).trim(), args: e.args ?? [], ...(e.env ? { env: e.env } : {}), enabled }
  return { type, url: String(e.url).trim(), ...(e.headers ? { headers: e.headers } : {}), enabled }
}
