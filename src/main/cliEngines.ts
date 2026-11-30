// Gemini CLI and Codex as chat engines. Each runs as a child process in its ACP mode, one process per
// open chat, and acpEngine.ts does the talking. Photon installs them with npm into its own folder (at
// the version it was tested with), runs them on its own Node, and offers newer versions from npm
// without installing them by itself.
import { app } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CLI_ENGINES, compareVersions, type CliEngineId, type CliEngineInstallEvent, type CliEngineStatus } from '../shared/cliEngines'
import { isEnvName } from '../shared/opencode'
import type { AgentEvent, AppSettings, PermissionModeUI, SessionMeta } from '../shared/types'
import { AcpSession, type AcpDeps, type AcpEngine, type ToolHints } from './acpEngine'
import { onPath } from './deepseek'
import { log } from './log'
import type { SecureStore } from './store'

const commandSetting = (e: CliEngineId): 'geminiCommand' | 'codexCommand' => (e === 'gemini' ? 'geminiCommand' : 'codexCommand')

// ---------------------------------------------------------------- finding it
/** Where Photon installs it: its own folder, one per engine. */
export function cliInstallDir(e: CliEngineId): string {
  return join(app.getPath('userData'), 'engines', e)
}

const entryIn = (e: CliEngineId, nodeModules: string): string => join(nodeModules, ...CLI_ENGINES[e].pkg.split('/'), ...CLI_ENGINES[e].entry.split('/'))

export interface CliLaunch {
  bin: string
  args: string[]
  /** bin is Photon itself, running args[0] as Node */
  asNode: boolean
  via: NonNullable<CliEngineStatus['via']>
  location: string
  version?: string
}

function packageVersion(entry: string, e: CliEngineId): string | undefined {
  // the package folder is the entry file's folder, as many levels up as the entry is deep
  let dir = entry
  for (let i = 0; i < CLI_ENGINES[e].entry.split('/').length; i++) dir = join(dir, '..')
  try {
    return (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version?: string }).version
  } catch {
    return undefined
  }
}

function viaEntry(e: CliEngineId, entry: string, via: CliLaunch['via']): CliLaunch {
  return { bin: process.execPath, args: [entry, ...CLI_ENGINES[e].acpArgs], asNode: true, via, location: entry, version: packageVersion(entry, e) }
}

/** How to start it, or null when it isn't on this computer. */
export function findCli(e: CliEngineId, s: Partial<Pick<AppSettings, 'geminiCommand' | 'codexCommand'>>): CliLaunch | null {
  const info = CLI_ENGINES[e]
  // tests point this at a stand-in
  const env = process.env[e === 'gemini' ? 'LOCALCLAUDE_GEMINI' : 'LOCALCLAUDE_CODEX']
  if (env) return { bin: process.execPath, args: [env, ...info.acpArgs], asNode: true, via: 'env', location: env }
  const custom = (s[commandSetting(e)] ?? '').trim()
  if (custom) {
    if (/\.(c|m)?js$/i.test(custom)) return viaEntry(e, custom, 'custom')
    return { bin: custom, args: [...info.acpArgs], asNode: false, via: 'custom', location: custom }
  }
  const mine = entryIn(e, join(cliInstallDir(e), 'node_modules'))
  if (existsSync(mine)) return viaEntry(e, mine, 'app')
  for (const c of info.commands) {
    const cmd = onPath(c.cmd)
    if (cmd) return { bin: cmd, args: [...c.args], asNode: false, via: 'path', location: cmd }
  }
  return null
}

// ---------------------------------------------------------------- keys and sign-ins
/** The keys it gets: yours saved in Photon (Settings → the engine, or OpenCode's), then the environment's. */
export function cliKeys(e: CliEngineId, store: SecureStore): Record<string, string> {
  const saved = store.getOpenCodeKeys()
  const out: Record<string, string> = {}
  for (const k of CLI_ENGINES[e].keys) {
    const v = process.env[k.env]?.trim() || saved[k.env]
    if (v) out[k.env] = v
  }
  // Codex reads CODEX_API_KEY too
  if (e === 'codex' && process.env.CODEX_API_KEY?.trim()) out.CODEX_API_KEY = process.env.CODEX_API_KEY.trim()
  return out
}

export function cliSignedIn(e: CliEngineId): boolean {
  const base = e === 'codex' && process.env.CODEX_HOME ? process.env.CODEX_HOME : homedir()
  const file = e === 'codex' && process.env.CODEX_HOME ? join(base, 'auth.json') : join(base, ...CLI_ENGINES[e].loginFile.split('/'))
  return existsSync(file)
}

// ---------------------------------------------------------------- versions on npm
const registry = (): string => (process.env.LOCALCLAUDE_NPM_REGISTRY || 'https://registry.npmjs.org').replace(/\/$/, '')
const latestCache = new Map<CliEngineId, { version?: string; at: number }>()

/** The newest version on npm (looked up at most every few hours; undefined when npm can't be reached). */
export async function latestVersion(e: CliEngineId, force = false): Promise<string | undefined> {
  const c = latestCache.get(e)
  if (!force && c && Date.now() - c.at < 6 * 3600_000) return c.version
  let version: string | undefined
  try {
    const r = await fetch(`${registry()}/${CLI_ENGINES[e].pkg.replace('/', '%2f')}/latest`, { signal: AbortSignal.timeout(15000) })
    if (r.ok) version = ((await r.json()) as { version?: string }).version
  } catch {
    version = undefined
  }
  latestCache.set(e, { version, at: Date.now() })
  return version
}

let installing: CliEngineId | null = null

export async function cliStatus(e: CliEngineId, store: SecureStore, s: AppSettings): Promise<CliEngineStatus> {
  const l = findCli(e, s)
  const pinned = CLI_ENGINES[e].pinned
  // only Photon's own install is Photon's to update; looked up only when updates are on
  const latest = s.engineUpdates !== 'off' && l?.via === 'app' ? await latestVersion(e) : undefined
  return {
    engine: e,
    found: !!l,
    via: l?.via,
    location: l?.location,
    version: l?.version,
    pinned,
    latest,
    updateAvailable: !!(latest && l?.version && compareVersions(latest, l.version) > 0),
    canInstall: !!onPath('npm'),
    installing: installing === e,
    keys: Object.keys(cliKeys(e, store)),
    signedIn: cliSignedIn(e)
  }
}

/** A version npm will take: the pinned one, 'latest', or a plain x.y.z. */
export function cleanVersion(e: CliEngineId, v: string | undefined): string | null {
  if (!v || v === 'pinned') return CLI_ENGINES[e].pinned
  if (v === 'latest' || /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(v)) return v
  return null
}

/** Install (or update) it into Photon's own folder with npm. */
export function installCli(e: CliEngineId, version: string | undefined, onEvent: (ev: CliEngineInstallEvent) => void): void {
  const v = cleanVersion(e, version)
  if (!v) return onEvent({ engine: e, type: 'done', ok: false, error: 'That isn’t a version npm knows.' })
  if (installing) return onEvent({ engine: e, type: 'done', ok: false, error: `${CLI_ENGINES[installing].label} is installing. Try again when it’s done.` })
  installing = e
  const dir = cliInstallDir(e)
  const win = process.platform === 'win32'
  const args = ['install', '--prefix', dir, `${CLI_ENGINES[e].pkg}@${v}`, '--no-audit', '--no-fund', '--engine-strict=false', '--loglevel=error']
  onEvent({ engine: e, type: 'output', text: `npm ${args.join(' ')}\n` })
  let p: ReturnType<typeof spawn>
  try {
    p = spawn(win ? 'npm.cmd' : 'npm', args, { shell: win, windowsHide: true, env: process.env })
  } catch (err) {
    installing = null
    onEvent({ engine: e, type: 'done', ok: false, error: err instanceof Error ? err.message : String(err) })
    return
  }
  let tail = ''
  const out = (d: Buffer): void => {
    const t = d.toString()
    tail = (tail + t).slice(-4000)
    onEvent({ engine: e, type: 'output', text: t })
  }
  p.stdout?.on('data', out)
  p.stderr?.on('data', out)
  p.on('error', (err) => {
    installing = null
    onEvent({ engine: e, type: 'done', ok: false, error: /ENOENT/.test(String(err)) ? 'npm wasn’t found. Install Node.js from nodejs.org, then try again.' : String(err) })
  })
  p.on('close', (code) => {
    if (installing !== e) return
    installing = null
    const entry = entryIn(e, join(dir, 'node_modules'))
    const ok = code === 0 && existsSync(entry)
    const got = ok ? packageVersion(entry, e) : undefined
    latestCache.delete(e)
    log(ok ? 'info' : 'warn', `${CLI_ENGINES[e].label} install finished (${code}${got ? ', ' + got : ''})`)
    onEvent({ engine: e, type: 'done', ok, version: got, error: ok ? undefined : `npm stopped with code ${code}. ${tail.trim().split('\n').slice(-3).join(' ')}` })
  })
}

// ---------------------------------------------------------------- tools
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** A command as one line: Codex sends ["bash", "-lc", "npm test"]. */
function commandOf(v: unknown): string | undefined {
  if (typeof v === 'string') return v
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) {
    const a = v as string[]
    if (a.length >= 3 && /(^|\/)(ba|z|da)?sh$/.test(a[0]) && /^-\w*c$/.test(a[a.length - 2])) return a[a.length - 1]
    return a.map((x) => (/\s/.test(x) ? JSON.stringify(x) : x)).join(' ')
  }
  return undefined
}

/** Tool names these engines use, as Claude Code's. */
const NAMES: Record<string, string> = {
  run_shell_command: 'Bash',
  shell: 'Bash',
  bash: 'Bash',
  exec: 'Bash',
  exec_command: 'Bash',
  read_file: 'Read',
  read_many_files: 'Read',
  read: 'Read',
  write_file: 'Write',
  write: 'Write',
  replace: 'Edit',
  edit: 'Edit',
  edit_file: 'Edit',
  apply_patch: 'Patch',
  patch: 'Patch',
  glob: 'Glob',
  search_file_content: 'Grep',
  grep_search: 'Grep',
  grep: 'Grep',
  list_directory: 'LS',
  ls: 'LS',
  web_fetch: 'WebFetch',
  google_web_search: 'WebSearch',
  web_search: 'WebSearch',
  write_todos: 'TodoWrite',
  update_plan: 'TodoWrite',
  save_memory: 'Memory'
}

/** By ACP's kind, when the name says nothing. */
const BY_KIND: Record<string, string> = { execute: 'Bash', read: 'Read', edit: 'Edit', delete: 'Edit', move: 'Edit', search: 'Grep', fetch: 'WebFetch' }

/**
 * A tool call from Gemini CLI or Codex, shown with Claude Code's name and input shape where there is
 * one, so it gets the same card. They name tools in a title meant for people ("Read file src/a.ts"),
 * so the kind and the input decide when the name doesn't.
 */
export function acpTool(name: string | undefined, title: string | undefined, rawInput: unknown, hints?: ToolHints): { name: string; input: Record<string, unknown> } {
  const raw = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? (rawInput as Record<string, unknown>) : {}
  const key = (name ?? '').toLowerCase()
  let mapped = NAMES[key]
  if (!mapped && hints?.kind) mapped = BY_KIND[hints.kind]
  if (!mapped) {
    const t = (title ?? '').toLowerCase()
    if (/^(run|shell|exec|\$)/.test(t)) mapped = 'Bash'
    else if (/^read/.test(t)) mapped = 'Read'
    else if (/^(write|create)/.test(t)) mapped = 'Write'
    else if (/^(edit|replace|apply)/.test(t)) mapped = 'Edit'
    else if (/^(search|grep|find)/.test(t)) mapped = 'Grep'
  }
  const path = str(raw.file_path) ?? str(raw.absolute_path) ?? str(raw.path) ?? str(raw.filePath) ?? hints?.locations?.[0]?.path
  switch (mapped) {
    case 'Bash': {
      const command = commandOf(raw.command) ?? commandOf(raw.cmd) ?? (title && !name ? title.replace(/^(run|\$)\s+/i, '') : undefined) ?? ''
      return { name: 'Bash', input: { ...raw, command, description: str(raw.description) } }
    }
    case 'Read':
      return { name: 'Read', input: { ...raw, file_path: path ?? (Array.isArray(raw.paths) ? (raw.paths as unknown[]).join(', ') : '') } }
    case 'Write':
      return { name: 'Write', input: { ...raw, file_path: path ?? '', content: str(raw.content) ?? '' } }
    case 'Edit':
      if (str(raw.content) !== undefined && raw.old_string === undefined && raw.oldString === undefined) return { name: 'Write', input: { ...raw, file_path: path ?? '', content: raw.content } }
      return {
        name: 'Edit',
        input: {
          ...raw,
          file_path: path ?? '',
          old_string: str(raw.old_string) ?? str(raw.oldString) ?? '',
          new_string: str(raw.new_string) ?? str(raw.newString) ?? '',
          replace_all: raw.replace_all ?? raw.replaceAll
        }
      }
    case 'Grep':
      return { name: 'Grep', input: { ...raw, pattern: str(raw.pattern) ?? str(raw.query) ?? title ?? '', path: str(raw.path) ?? str(raw.dir_path) } }
    case 'LS':
      return { name: 'Glob', input: { ...raw, pattern: '*', path: path ?? str(raw.dir_path) ?? '' } }
    case 'WebFetch':
      if (str(raw.query) && !str(raw.url)) return { name: 'WebSearch', input: { ...raw, query: raw.query } }
      return { name: 'WebFetch', input: { ...raw, url: str(raw.url) ?? str(raw.prompt) ?? title ?? '' } }
    case 'WebSearch':
      return { name: 'WebSearch', input: { ...raw, query: str(raw.query) ?? title ?? '' } }
    case 'TodoWrite': {
      const list = (Array.isArray(raw.todos) ? raw.todos : Array.isArray(raw.plan) ? raw.plan : []) as Record<string, unknown>[]
      const todos = list.map((t) => ({ content: str(t.description) ?? str(t.content) ?? str(t.step) ?? '', status: str(t.status) ?? 'pending' }))
      return { name: 'TodoWrite', input: { todos } }
    }
    case 'Patch':
      return { name: 'Patch', input: raw }
    case undefined:
      return { name: name || title || 'tool', input: raw }
    default:
      return { name: mapped, input: raw }
  }
}

// ---------------------------------------------------------------- the engines
/** Photon's permission modes, as Gemini CLI's session modes (best first). */
export function geminiModes(mode: PermissionModeUI): string[] {
  if (mode === 'plan') return ['plan', 'default']
  if (mode === 'acceptEdits') return ['autoEdit', 'auto_edit', 'default']
  if (mode === 'bypassPermissions') return ['yolo']
  if (mode === 'auto') return ['autoEdit', 'auto_edit', 'default']
  return ['default']
}

/** Photon's permission modes, as Codex's (read-only asks before edits; full access asks for nothing). */
export function codexModes(mode: PermissionModeUI): string[] {
  if (mode === 'plan' || mode === 'default') return ['read-only']
  if (mode === 'acceptEdits') return ['workspace-write', 'auto']
  if (mode === 'auto') return ['agent', 'workspace-write']
  if (mode === 'bypassPermissions') return ['agent-full-access', 'full-access']
  return ['read-only']
}

function launchCli(e: CliEngineId, ctx: { settings: AppSettings; meta: SessionMeta; store: SecureStore }): ReturnType<AcpEngine['launch']> {
  const info = CLI_ENGINES[e]
  const l = findCli(e, ctx.settings)
  if (!l) throw new Error(`${info.label} isn’t on this computer yet. Install it in Settings → ${info.label}, then send your message again.`)
  const env: Record<string, string | undefined> = { ...process.env }
  for (const [k, v] of Object.entries(cliKeys(e, ctx.store))) if (isEnvName(k)) env[k] = v
  if (e === 'gemini') {
    // Photon offers updates itself, and the chat isn't a terminal
    env.GEMINI_CLI_DISABLE_AUTO_UPDATE = '1'
    env.NO_BROWSER = env.NO_BROWSER ?? '1'
  }
  if (l.asNode) env.ELECTRON_RUN_AS_NODE = '1'
  else delete env.ELECTRON_RUN_AS_NODE
  return {
    bin: l.bin,
    args: l.args,
    env,
    shell: process.platform === 'win32' && !l.asNode && /\.(cmd|bat)$/i.test(l.bin),
    version: l.version,
    describe: `${l.via}, ${ctx.meta.permissionMode}`
  }
}

function friendlyFor(e: CliEngineId): (text: string) => string {
  const info = CLI_ENGINES[e]
  return (text) => {
    if (/authentication required|api key is missing|not configured|no credential|401|unauthori[sz]ed|invalid.{0,10}api.?key|PERMISSION_DENIED|login/i.test(text))
      return `${info.label} needs a key or a sign-in. Add one in Settings → ${info.label}. ${info.loginHint}\n\n${text}`
    if (/429|quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(text)) return `${info.label} hit its provider’s usage limit. Wait a little, or check the account’s quota.\n\n${text}`
    if (/402|insufficient|billing/i.test(text)) return `The ${e === 'gemini' ? 'Google' : 'OpenAI'} account is out of credit.\n\n${text}`
    if (/unknown (argument|option)|unexpected argument/i.test(text)) return `This ${info.label} is too old for Photon. Install Photon’s tested version in Settings → ${info.label}.\n\n${text}`
    if (/ENOENT|EACCES|not recognized|command not found|is not a valid Win32/i.test(text)) return `${info.label} couldn’t be started. Install it again in Settings → ${info.label}.\n\n${text}`
    return text
  }
}

export const geminiEngine: AcpEngine = {
  engine: 'gemini',
  label: 'Gemini CLI',
  idPrefix: 'gm-',
  tag: 'gemini',
  images: true,
  // Photon's skills, the ones you switched off left out (Gemini CLI has no Claude skills of its own)
  skillsInPreamble: true,
  sse: true,
  launch: (ctx) => launchCli('gemini', ctx),
  // the mode is switched in the running session
  restartKey: () => '',
  friendly: friendlyFor('gemini'),
  tool: acpTool,
  config: () => [],
  modes: (meta) => geminiModes(meta.permissionMode),
  // it can reload a session (session/load), not resume one
  reopen: 'load'
}

export const codexEngine: AcpEngine = {
  engine: 'codex',
  label: 'Codex',
  idPrefix: 'cx-',
  tag: 'codex',
  images: true,
  skillsInPreamble: true,
  launch: (ctx) => launchCli('codex', ctx),
  restartKey: () => '',
  friendly: friendlyFor('codex'),
  tool: acpTool,
  // your effort setting, when Codex has that level
  config: (_meta, s) => (s.effort ? [['reasoning_effort', s.effort]] : []),
  modes: (meta) => codexModes(meta.permissionMode),
  // an API key you gave Photon, when Codex isn't signed in already (a ChatGPT sign-in stays as it is)
  authenticate: ({ env, init }) => {
    const status = (init._meta as { authStatus?: { kind?: string } } | undefined)?.authStatus
    if (status?.kind) return undefined
    return env.OPENAI_API_KEY || env.CODEX_API_KEY ? 'api-key' : undefined
  }
}

/** One chat on Gemini CLI or Codex. */
export class CliEngineSession extends AcpSession {
  constructor(engine: CliEngineId, meta: SessionMeta, store: SecureStore, emit: (e: AgentEvent) => void, settings: () => AppSettings, deps: AcpDeps) {
    super(engine === 'gemini' ? geminiEngine : codexEngine, meta, store, emit, settings, deps)
  }
}

// ---------------------------------------------------------------- signing in to Codex with ChatGPT
let signingIn: Promise<{ ok: boolean; error?: string }> | null = null

/**
 * Sign Codex in with ChatGPT: Codex opens the sign-in page in your browser and keeps the sign-in in
 * ~/.codex, as `codex login` does. Desktop only (the browser would open on the server).
 */
export function signInCodex(s: AppSettings): Promise<{ ok: boolean; error?: string }> {
  if (signingIn) return signingIn
  const l = findCli('codex', s)
  if (!l) return Promise.resolve({ ok: false, error: 'Install Codex first.' })
  const env: Record<string, string | undefined> = { ...process.env }
  if (l.asNode) env.ELECTRON_RUN_AS_NODE = '1'
  signingIn = new Promise<{ ok: boolean; error?: string }>((resolve) => {
    const p = spawn(l.bin, l.args, { env, windowsHide: true, shell: process.platform === 'win32' && !l.asNode && /\.(cmd|bat)$/i.test(l.bin) })
    let buf = ''
    let done = false
    const finish = (r: { ok: boolean; error?: string }): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        p.stdin.end()
        p.kill()
      } catch {
        /* gone */
      }
      resolve(r)
    }
    const timer = setTimeout(() => finish({ ok: false, error: 'The sign-in took too long. Try again.' }), 10 * 60_000)
    const write = (msg: unknown): void => void p.stdin.write(JSON.stringify(msg) + '\n')
    p.stdout.on('data', (d: Buffer) => {
      buf += d.toString()
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        let m: { id?: number; result?: unknown; error?: { message?: string } }
        try {
          m = JSON.parse(line)
        } catch {
          continue
        }
        if (m.id === 1) write({ jsonrpc: '2.0', id: 2, method: 'authenticate', params: { methodId: 'chat-gpt' } })
        if (m.id === 2) finish(m.error ? { ok: false, error: m.error.message || 'Codex couldn’t sign in.' } : { ok: true })
      }
    })
    p.on('error', (e) => finish({ ok: false, error: String(e) }))
    p.on('exit', () => finish({ ok: false, error: 'Codex stopped before the sign-in finished.' }))
    write({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'Photon', version: app.getVersion() } } })
  }).finally(() => (signingIn = null))
  return signingIn
}
