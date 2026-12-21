// Each person's own skills, connectors and plugins (Admin → Features → "Adding own skills, plugins and
// connectors", off unless an admin turns it on). The server answers every own:* call for whoever is signed
// in, so a browser never names whose they are.
//
//  skills      a small plugin folder of theirs (my-skills), passed only to their own chats. Without a Linux
//              user of their own it sits in the server's data folder, where only Photon writes; with one it
//              sits in their home and is read and written as them, so a link of theirs can't lead the server
//              to show or overwrite a file of its own.
//  connectors  kept in the encrypted store, per person. A remote (HTTP/SSE) one is fine for anyone; a local
//              command runs a program, so it needs a Linux user of their own (the program then runs as them,
//              in their own chats only). The server's connector sign-ins never reach them.
//  plugins     only with a Linux user of their own: `claude plugin` runs as them, in their own Claude folder,
//              and their chats load what it installed. Plugins can carry hooks and programs, so without
//              their own Linux user they would run as the server.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { McpServerEntry } from '../../shared/types'
import { formatSkillMd, parseSkillMd, skillNameError, type PluginAction, type PluginActionResult, type PluginState, type AvailablePlugin } from '../../shared/extensions'
import {
  OWN_LIMITS,
  OWN_SKILLS_PLUGIN,
  PHOTON_CONNECTORS,
  cleanConnector,
  maskConnector,
  ownConnectorProblem,
  unmaskConnector,
  type OwnSkill,
  type OwnSkillDraft,
  type OwnState
} from '../../shared/ownExtensions'
import { runAsSync, type RunAs } from '../runAs'

/** Where someone's own things live, and who they run as (null: the server's account). */
export interface OwnPlace {
  userId: string
  runAs: RunAs | null
}

/** The encrypted store's part: each person's own connectors. */
export interface OwnConnectorStore {
  getOwnConnectors(userId: string): Record<string, McpServerEntry>
  setOwnConnectors(userId: string, servers: Record<string, McpServerEntry>): void
}

/** The plugin's own description file. */
const MANIFEST = JSON.stringify({ name: OWN_SKILLS_PLUGIN, description: 'Your own skills in Photon', version: '1.0.0' }, null, 1) + '\n'
/** A SKILL.md larger than this isn't saved. */
const MAX_SKILL = 64 * 1024

/** What one person's own things are, read and written as whoever they run as. */
interface Files {
  root: string
  /** skill folder name -> the start of its SKILL.md */
  list(): Map<string, string>
  read(name: string): string | null
  write(name: string, text: string): boolean
  remove(name: string): boolean
}

/** In the server's data folder: only Photon writes here, and links are never followed. */
function serverFiles(root: string): Files {
  const skills = join(root, 'skills')
  const plain = (p: string): boolean => {
    try {
      return !lstatSync(p).isSymbolicLink()
    } catch {
      return false
    }
  }
  return {
    root,
    list() {
      const out = new Map<string, string>()
      let names: string[] = []
      try {
        names = readdirSync(skills)
      } catch {
        return out
      }
      for (const n of names) {
        if (skillNameError(n)) continue
        const f = join(skills, n, 'SKILL.md')
        if (!plain(join(skills, n)) || !plain(f)) continue
        try {
          out.set(n, readFileSync(f, 'utf8').slice(0, 8192))
        } catch {
          /* gone meanwhile */
        }
      }
      return out
    },
    read(name) {
      const f = join(skills, name, 'SKILL.md')
      if (!plain(join(skills, name)) || !plain(f)) return null
      try {
        return readFileSync(f, 'utf8')
      } catch {
        return null
      }
    },
    write(name, text) {
      mkdirSync(join(root, '.claude-plugin'), { recursive: true, mode: 0o700 })
      writeFileSync(join(root, '.claude-plugin', 'plugin.json'), MANIFEST)
      mkdirSync(join(skills, name), { recursive: true, mode: 0o700 })
      writeFileSync(join(skills, name, 'SKILL.md'), text, { mode: 0o600 })
      return true
    },
    remove(name) {
      rmSync(join(skills, name), { recursive: true, force: true })
      return true
    }
  }
}

/** In their home, as their Linux user: they own these files, and the server only touches them as them. */
function personFiles(r: RunAs): Files {
  const root = join(r.home, '.photon', 'own')
  const skills = join(root, 'skills')
  return {
    root,
    list() {
      const out = new Map<string, string>()
      // each skill: its folder name, a NUL, the start of its SKILL.md, a NUL
      const script = 'cd "$1" 2>/dev/null || exit 0; for d in */; do d="${d%/}"; [ -f "$d/SKILL.md" ] || continue; printf "%s\\0" "$d"; head -c 8192 "$d/SKILL.md" | tr -d "\\000"; printf "\\0"; done'
      const res = runAsSync(r, '/bin/sh', ['-c', script, 'sh', skills], { timeout: 15_000 })
      if (res.status !== 0) return out
      const parts = res.stdout.split('\0')
      for (let i = 0; i + 1 < parts.length; i += 2) if (!skillNameError(parts[i])) out.set(parts[i], parts[i + 1])
      return out
    },
    read(name) {
      const res = runAsSync(r, '/bin/cat', [join(skills, name, 'SKILL.md')])
      return res.status === 0 ? res.stdout : null
    },
    write(name, text) {
      const script = 'mkdir -p "$1/.claude-plugin" "$2" && printf "%s" "$3" > "$1/.claude-plugin/plugin.json" && cat > "$2/SKILL.md"'
      return runAsSync(r, '/bin/sh', ['-c', script, 'sh', root, join(skills, name), MANIFEST], { input: text }).status === 0
    },
    remove(name) {
      return runAsSync(r, '/bin/rm', ['-rf', '--', join(skills, name)]).status === 0
    }
  }
}

export interface OwnOptions {
  dataDir: string
  store: OwnConnectorStore
  /** the server's connector names (theirs can't take one) */
  serverConnectors: () => string[]
  /** `claude plugin` for someone's own plugins (left out in tests) */
  plugins?: {
    state(as: RunAs): Promise<PluginState>
    available(as: RunAs): Promise<{ plugins: AvailablePlugin[]; error?: string }>
    action(a: PluginAction, as: RunAs): Promise<PluginActionResult>
  }
}

export class OwnExtensions {
  /** bumped on every change of someone's own things, so their chats restart with them */
  private versions = new Map<string, number>()

  constructor(private o: OwnOptions) {}

  private files(p: OwnPlace): Files {
    if (p.runAs) return personFiles(p.runAs)
    if (!/^[A-Za-z0-9_-]+$/.test(p.userId)) throw new Error('Unknown account.')
    return serverFiles(join(this.o.dataDir, 'web', 'own', p.userId))
  }

  private changed(userId: string): void {
    this.versions.set(userId, (this.versions.get(userId) ?? 0) + 1)
  }

  /** What someone's chats depend on, for their restart key. */
  version(userId: string): number {
    return this.versions.get(userId) ?? 0
  }

  taken(): string[] {
    return [...new Set([...PHOTON_CONNECTORS, ...this.o.serverConnectors()])]
  }

  skills(p: OwnPlace): OwnSkill[] {
    const out: OwnSkill[] = []
    for (const [name, text] of this.files(p).list()) {
      const md = parseSkillMd(text)
      out.push({ name, description: (md.description ?? '').slice(0, 1024) })
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }

  async state(p: OwnPlace): Promise<OwnState> {
    const connectors = Object.fromEntries(Object.entries(this.o.store.getOwnConnectors(p.userId)).map(([k, v]) => [k, maskConnector(v)]))
    return {
      isolated: !!p.runAs,
      skills: this.skills(p),
      connectors,
      taken: this.taken(),
      plugins: p.runAs && this.o.plugins ? await this.o.plugins.state(p.runAs) : undefined
    }
  }

  readSkill(p: OwnPlace, name: unknown): OwnSkillDraft | { error: string } {
    if (typeof name !== 'string' || skillNameError(name)) return { error: 'That skill isn’t yours.' }
    const text = this.files(p).read(name)
    if (text === null) return { error: 'That skill is gone.' }
    const md = parseSkillMd(text)
    return { name, description: md.description ?? '', body: md.body, original: name }
  }

  saveSkill(p: OwnPlace, raw: unknown): { ok: true } | { ok: false; error: string } {
    const d = (raw ?? {}) as Partial<OwnSkillDraft>
    const name = typeof d.name === 'string' ? d.name.trim() : ''
    const bad = skillNameError(name)
    if (bad) return { ok: false, error: bad }
    const description = typeof d.description === 'string' ? d.description.trim() : ''
    if (!description) return { ok: false, error: 'Say what the skill is for and when Claude should use it.' }
    const body = typeof d.body === 'string' ? d.body : ''
    const original = typeof d.original === 'string' && !skillNameError(d.original) ? d.original : undefined
    const files = this.files(p)
    const have = files.list()
    if (name !== original && have.has(name)) return { ok: false, error: `You already have a skill called “${name}”.` }
    if (!original && have.size >= OWN_LIMITS.skills) return { ok: false, error: `You can have up to ${OWN_LIMITS.skills} skills of your own.` }
    const text = formatSkillMd({ name, description, body })
    if (Buffer.byteLength(text) > MAX_SKILL) return { ok: false, error: 'That skill is too long (64 KB at most).' }
    if (!files.write(name, text)) return { ok: false, error: 'Couldn’t save it in your folder on this server.' }
    if (original && original !== name) files.remove(original)
    this.changed(p.userId)
    return { ok: true }
  }

  deleteSkill(p: OwnPlace, name: unknown): { ok: boolean; error?: string } {
    if (typeof name !== 'string' || skillNameError(name)) return { ok: false, error: 'That skill isn’t yours.' }
    const ok = this.files(p).remove(name)
    this.changed(p.userId)
    return ok ? { ok } : { ok, error: 'Couldn’t delete it.' }
  }

  saveConnector(p: OwnPlace, name: unknown, entry: unknown, original?: unknown): { ok: true } | { ok: false; error: string } {
    const n = typeof name === 'string' ? name.trim() : ''
    const was = typeof original === 'string' && original ? original : undefined
    const mine = { ...this.o.store.getOwnConnectors(p.userId) }
    if (was && !mine[was]) return { ok: false, error: 'That connector is gone.' }
    const bad = ownConnectorProblem(n, entry, { isolated: !!p.runAs, taken: this.taken(), existing: Object.keys(mine) })
    if (bad) return { ok: false, error: bad }
    if (n !== was && mine[n]) return { ok: false, error: `You already have a connector called “${n}”.` }
    if (!was && Object.keys(mine).length >= OWN_LIMITS.connectors) return { ok: false, error: `You can have up to ${OWN_LIMITS.connectors} connectors of your own.` }
    // a masked value keeps what was saved, only under the same name it was saved with
    const next = cleanConnector(unmaskConnector(entry as McpServerEntry, was ? mine[was] : undefined))
    if (was) delete mine[was]
    mine[n] = next
    this.o.store.setOwnConnectors(p.userId, mine)
    this.changed(p.userId)
    return { ok: true }
  }

  removeConnector(p: OwnPlace, name: unknown): { ok: boolean } {
    const mine = { ...this.o.store.getOwnConnectors(p.userId) }
    if (typeof name !== 'string' || !mine[name]) return { ok: false }
    delete mine[name]
    this.o.store.setOwnConnectors(p.userId, mine)
    this.changed(p.userId)
    return { ok: true }
  }

  toggleConnector(p: OwnPlace, name: unknown, enabled: unknown): { ok: boolean } {
    const mine = { ...this.o.store.getOwnConnectors(p.userId) }
    if (typeof name !== 'string' || !mine[name]) return { ok: false }
    mine[name] = { ...mine[name], enabled: enabled !== false }
    this.o.store.setOwnConnectors(p.userId, mine)
    this.changed(p.userId)
    return { ok: true }
  }

  async availablePlugins(p: OwnPlace): Promise<{ plugins: AvailablePlugin[]; error?: string }> {
    if (!p.runAs || !this.o.plugins) return { plugins: [], error: PLUGINS_NEED_LINUX_USER }
    return this.o.plugins.available(p.runAs)
  }

  async pluginAction(p: OwnPlace, a: unknown): Promise<PluginActionResult> {
    if (!p.runAs || !this.o.plugins) return { ok: false, message: PLUGINS_NEED_LINUX_USER }
    const x = (a ?? {}) as PluginAction
    const kinds = ['install', 'uninstall', 'enable', 'disable', 'update', 'addMarketplace', 'removeMarketplace', 'updateMarketplace']
    if (!kinds.includes(String(x.kind))) return { ok: false, message: 'That isn’t something Photon can do with a plugin.' }
    const r = await this.o.plugins.action(x, p.runAs)
    this.changed(p.userId)
    return r
  }

  /**
   * What someone's own chat gets from their own things. `connectors` says whether connectors are on for
   * them; a local command only with a Linux user of their own, and never the server's connector sign-ins.
   */
  forChat(p: OwnPlace, connectors: boolean): { mcpServers: Record<string, McpServerEntry>; plugins: { type: 'local'; path: string }[] } {
    const taken = new Set(this.taken())
    const mcpServers: Record<string, McpServerEntry> = {}
    if (connectors)
      for (const [name, e] of Object.entries(this.o.store.getOwnConnectors(p.userId))) {
        if (e.enabled === false || taken.has(name)) continue
        if ((e.type ?? 'stdio') === 'stdio' && !p.runAs) continue
        mcpServers[name] = e
      }
    let plugins: { type: 'local'; path: string }[] = []
    try {
      const files = this.files(p)
      // the server's own folder is checked here; a person's is left to Claude Code, which runs as them
      if (p.runAs ? this.skills(p).length : existsSync(join(files.root, '.claude-plugin', 'plugin.json')) && files.list().size) plugins = [{ type: 'local', path: files.root }]
    } catch {
      plugins = []
    }
    return { mcpServers, plugins }
  }

  /** An account was removed: its own skills in the server's folder go with it (their home is the admin's to keep or remove). */
  forget(userId: string): void {
    if (!/^[A-Za-z0-9_-]+$/.test(userId)) return
    rmSync(join(this.o.dataDir, 'web', 'own', userId), { recursive: true, force: true })
    this.o.store.setOwnConnectors(userId, {})
    this.versions.delete(userId)
  }
}

export const PLUGINS_NEED_LINUX_USER =
  'Plugins can run programs on the server, so your own need a Linux user of your own here. Ask an admin to turn on Separate Linux users in Admin → Server.'
