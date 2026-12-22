// Separate Linux users (Admin → Server): one Claude sign-in for the whole server, but each person's
// Claude Code, engines and git run as their own Linux user in the container, with a folder of their own
// (<workspace>/users/<username>) that only they and the server can open. Admins keep running as the
// server's account, so they can work in every folder. Kept in the data folder (web/linux-users.json).
//
// It needs the container to start as root (docker-compose.yml does), so the setuid helper
// docker/photon-runas.c can switch users; the server itself still runs unprivileged.
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { log } from '../log'
import { insideDir, runAsSync, spawnAs, type RunAs } from '../runAs'

export const RUNAS_HELPER = '/usr/local/lib/photon/photon-runas'
export const RUNAS_CONF = '/etc/photon-runas.conf'

interface PersonEntry {
  uid: number
  /** their folder's name under the users folder */
  name: string
  /** folders of theirs copied into their folder when this was turned on: old path -> new path */
  moved?: Record<string, string>
  /** what the copy said, for Admin → Server */
  note?: string
}

interface StateFile {
  version: 1
  enabled: boolean
  /** Photon user id -> their Linux user */
  people: Record<string, PersonEntry>
}

export interface HelperConf {
  callerUid: number
  callerGid: number
  uidMin: number
  uidMax: number
  usersDir: string
}

/** /etc/photon-runas.conf, as the entrypoint wrote it. */
export function readHelperConf(text: string): HelperConf | null {
  const v: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const m = /^\s*([a-z_]+)=(.*)$/.exec(line)
    if (m) v[m[1]] = m[2].trim()
  }
  const n = (k: string): number => (/^\d+$/.test(v[k] ?? '') ? Number(v[k]) : NaN)
  const c = { callerUid: n('caller_uid'), callerGid: n('caller_gid'), uidMin: n('uid_min'), uidMax: n('uid_max'), usersDir: v.users_dir ?? '' }
  if (![c.callerUid, c.callerGid, c.uidMin, c.uidMax].every(Number.isFinite) || c.uidMax < c.uidMin || !c.usersDir.startsWith('/')) return null
  return c
}

/** A folder name for a username: what the helper accepts (lowercase letters, digits, . _ -, up to 32), not already taken. */
export function folderName(username: string, taken: Set<string>): string {
  let base = username.toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 28) || 'user'
  if (base === 'lost+found') base = 'user'
  let name = base
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}`
  return name
}

/** The first free uid in the range. */
export function nextUid(used: number[], min: number, max: number): number | null {
  const set = new Set(used)
  for (let u = min; u <= max; u++) if (!set.has(u)) return u
  return null
}

// ---------------------------------------------------------------- calls from someone with their own Linux user
/** Argument keys that hold paths on the server. */
const PATH_KEYS = new Set(['cwd', 'path', 'paths', 'dir', 'dirs', 'folder', 'folders', 'file', 'files', 'parent'])
/** Calls whose paths are about Photon's own things, not the person's files. */
const NOT_THEIR_FILES = new Set(['skills:read', 'search:chats', 'memory:add', 'memory:edit'])

const looksLikePath = (v: unknown): v is string => typeof v === 'string' && (v.startsWith('/') || v.startsWith('~') || /^[A-Za-z]:[\\/]/.test(v))
const isUrl = (v: string): boolean => /^[a-z][a-z0-9+.-]*:\/\//i.test(v)
/** A relative path that climbs out of where it is resolved (the server resolves it against its own folder). */
const climbs = (v: unknown): v is string => typeof v === 'string' && !isUrl(v) && (/^\.\.?([\\/]|$)/.test(v) || /(^|[\\/])\.\.([\\/]|$)/.test(v))
/** In a list of paths or under a path key, any relative path counts: it is resolved on the server, not in their folder. */
const inPathSlot = (v: unknown): v is string => looksLikePath(v) || climbs(v) || (typeof v === 'string' && !isUrl(v) && (/[\\/]/.test(v) || v.startsWith('.')))

/** Server paths a call names: plain path arguments, lists of them, and path-like fields of an object argument. */
export function pathsIn(ch: string, args: unknown[]): string[] {
  if (NOT_THEIR_FILES.has(ch)) return []
  const out: string[] = []
  const add = (v: unknown, slot = false): void => {
    if (looksLikePath(v) || climbs(v) || (slot && inPathSlot(v))) out.push(v)
    else if (Array.isArray(v)) for (const x of v) if (inPathSlot(x)) out.push(x)
  }
  for (const a of args) {
    if (Array.isArray(a) || typeof a === 'string') add(a)
    else if (a && typeof a === 'object')
      for (const [k, v] of Object.entries(a as Record<string, unknown>)) {
        if (PATH_KEYS.has(k)) add(v, true)
        else if (k === 'attachments' && Array.isArray(v)) for (const x of v) if (x && typeof x === 'object') add((x as { path?: unknown }).path)
      }
  }
  return out
}

/** Where a path really leads, links followed (for a path that doesn't exist yet, its nearest folder that does). */
export function realPath(p: string, real: (p: string) => string = realpathSync): string {
  let at = resolve(p)
  let rest = ''
  for (;;) {
    try {
      return rest ? join(real(at), rest) : real(at)
    } catch {
      const up = dirname(at)
      if (up === at) return resolve(p)
      rest = rest ? join(basename(at), rest) : basename(at)
      at = up
    }
  }
}

/** Why a call reaches outside the person's own folders, or null. A link in their folder that leads out counts as outside. */
export function outsideProblem(ch: string, args: unknown[], allowed: string[], real?: (p: string) => string): string | null {
  for (const p of pathsIn(ch, args))
    if (p.startsWith('~') || !allowed.some((d) => insideDir(p, d) && insideDir(realPath(p, real), realPath(d, real)))) return `Your files are in ${allowed[0]}. ${p} is outside it.`
  return null
}

/** A call's arguments with the person's folder where none was given: a new chat starts there. */
/** A folder that isn't on this server (another computer's, like d:\dev\app from VS Code on Windows): left out, so the server's own is used. */
export function serverFolderArgs(ch: string, args: unknown[], exists: (p: string) => boolean = existsSync, platform = process.platform): unknown[] {
  const foreign = (v: unknown): boolean => typeof v === 'string' && v !== '' && ((platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(v)) || !exists(v))
  if (ch === 'sessions:create' && foreign(args[0])) return [undefined, ...args.slice(1)]
  if (ch === 'sessions:update' && args[1] && typeof args[1] === 'object' && foreign((args[1] as { cwd?: unknown }).cwd)) {
    const { cwd: _cwd, ...rest } = args[1] as Record<string, unknown>
    return [args[0], rest, ...args.slice(2)]
  }
  return args
}

export function ownFolderArgs(ch: string, args: unknown[], home: string): unknown[] {
  if (ch === 'sessions:create' && !args[0]) return [home, ...args.slice(1)]
  return args
}

// ---------------------------------------------------------------- the people's Linux users
export class LinuxUsers {
  private state: StateFile = { version: 1, enabled: false, people: Object.create(null) }
  /** what `photon-runas check` said, once per run (and after Check again) */
  private checked?: { ok: boolean; why?: string }
  /** people whose Linux user and folder were set up in this run (the container's /etc/passwd starts fresh) */
  private ready = new Map<string, RunAs>()
  private conf: HelperConf | null = null
  /** chats should restart under their new user (or the server's again) */
  onChange?: () => void

  constructor(
    private file: string,
    private o: { helper?: string; confFile?: string; workspace: string; dataDir: string }
  ) {
    try {
      const d = JSON.parse(readFileSync(file, 'utf8')) as Partial<StateFile>
      this.state = { version: 1, enabled: !!d.enabled, people: Object.assign(Object.create(null), d.people) }
    } catch {
      /* not set up yet */
    }
    try {
      this.conf = readHelperConf(readFileSync(o.confFile ?? RUNAS_CONF, 'utf8'))
    } catch {
      this.conf = null
    }
    if (this.on) this.tighten()
  }

  get helper(): string {
    return this.o.helper ?? RUNAS_HELPER
  }

  get usersDir(): string {
    return this.conf?.usersDir ?? join(this.o.workspace, 'users')
  }

  private save(): void {
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.state, null, 1), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  /** Whether this server can do it: the helper is installed setuid root and can switch users, and the disk takes ACLs. */
  availability(fresh = false): { ok: boolean; why?: string } {
    if (this.checked && !fresh) return this.checked
    if (process.platform !== 'linux') return (this.checked = { ok: false, why: 'Only on Linux (the Docker image).' })
    if (!this.conf) return (this.checked = { ok: false, why: 'The container didn’t start as root, so there’s no way to switch users. Use the docker-compose.yml from this version (see docs/self-hosting.md).' })
    if (process.getuid?.() !== this.conf.callerUid) return (this.checked = { ok: false, why: `Photon runs as uid ${process.getuid?.()}, but the helper was set up for uid ${this.conf.callerUid}.` })
    try {
      const st = statSync(this.helper)
      if (st.uid !== 0 || !(st.mode & 0o4000)) return (this.checked = { ok: false, why: `${this.helper} isn’t set up (it needs to be setuid root).` })
    } catch {
      return (this.checked = { ok: false, why: `${this.helper} is missing. Rebuild the image from this version.` })
    }
    const r = spawnSync(this.helper, ['check'], { encoding: 'utf8', timeout: 10000 })
    if (r.status !== 0) return (this.checked = { ok: false, why: (r.stderr || String(r.error ?? 'it failed')).trim().replace(/^photon-runas: /, '') })
    return (this.checked = { ok: true })
  }

  /** On, and possible here. */
  get on(): boolean {
    return this.state.enabled && !!this.conf && this.availability().ok
  }

  get savedOn(): boolean {
    return this.state.enabled
  }

  /** Turn it on or off (Admin → Server). Returns a message to show when it can't. */
  setEnabled(on: boolean): string | null {
    if (on) {
      const a = this.availability(true)
      if (!a.ok) return a.why ?? 'This server can’t switch users.'
    }
    this.state.enabled = on
    this.save()
    this.ready.clear()
    if (on) this.tighten()
    this.onChange?.()
    return null
  }

  /** Whether someone works as their own Linux user: everyone but admins, while it's on. */
  isolated(user: { role: string } | undefined): boolean {
    return !!user && user.role !== 'admin' && this.on
  }

  /** The person's Linux user, set up (once per run) if it isn't yet. Null for admins, with it off, or when setting up fails. */
  forUser(user: { id: string; username: string; role: string } | undefined): RunAs | null {
    if (!user || !this.isolated(user)) return null
    const have = this.ready.get(user.id)
    if (have) return have
    const conf = this.conf!
    let e = this.state.people[user.id]
    if (!e) {
      const uid = nextUid(
        Object.values(this.state.people).map((p) => p.uid),
        conf.uidMin,
        conf.uidMax
      )
      if (uid === null) {
        log('error', 'separate Linux users: no uid left in the range')
        return null
      }
      e = { uid, name: folderName(user.username, new Set(Object.values(this.state.people).map((p) => p.name))) }
      this.state.people[user.id] = e
      this.save()
    }
    const r = spawnSync(this.helper, ['setup', String(e.uid), e.name], { encoding: 'utf8', timeout: 15000 })
    if (r.status !== 0) {
      log('error', `separate Linux users: setting up ${user.username} failed: ${(r.stderr || String(r.error)).trim()}`)
      return null
    }
    let login = `photon-${e.name}`
    try {
      login = readFileSync('/etc/passwd', 'utf8').split('\n').find((l) => l.split(':')[2] === String(e.uid))?.split(':')[0] || login
    } catch {
      /* keep the usual name */
    }
    const runAs: RunAs = { uid: e.uid, home: join(this.usersDir, e.name), login, helper: this.helper, moved: e.moved }
    this.ready.set(user.id, runAs)
    return runAs
  }

  /** Who owns a folder inside the people's folders (set up in this run). */
  forPath(p: string): RunAs | null {
    if (!this.on || !insideDir(p, this.usersDir)) return null
    for (const r of this.ready.values()) if (insideDir(p, r.home)) return r
    return null
  }

  /** Everyone with a Linux user, for Admin → Server. */
  people(): { userId: string; uid: number; folder: string; note?: string }[] {
    return Object.entries(this.state.people).map(([userId, e]) => ({ userId, uid: e.uid, folder: join(this.usersDir, e.name), note: e.note }))
  }

  /**
   * Others can't look into the server's own files: the data and workspace folders keep only the
   * way through to the people's folders and the harnesses Photon installed. Run at start and when
   * turned on; Photon's own new files are closed to others from then on (umask 007).
   */
  tighten(): void {
    process.umask(0o007)
    const own = process.getuid?.()
    const close = (p: string, mode: (m: number) => number): void => {
      try {
        const st = lstatSync(p)
        if (st.isSymbolicLink() || st.uid !== own) return
        const m = mode(st.mode & 0o7777)
        if (m !== (st.mode & 0o7777)) chmodSync(p, m)
      } catch {
        /* gone or not ours */
      }
    }
    const closeAllBut = (dir: string, keep: Set<string>): void => {
      close(dir, (m) => (m & ~0o007) | 0o001)
      try {
        for (const n of readdirSync(dir)) if (!keep.has(n)) close(join(dir, n), (m) => m & ~0o007)
      } catch {
        /* not there */
      }
    }
    const users = resolve(this.usersDir)
    const ws = resolve(this.o.workspace)
    if (insideDir(users, ws) && users !== ws) closeAllBut(ws, new Set([users.slice(ws.length + 1).split(sep)[0]]))
    // the users folder: through, not listing
    close(users, (m) => (m & ~0o007) | 0o001)
    const data = resolve(this.o.dataDir)
    const app = process.env.LOCALCLAUDE_USER_DATA ? resolve(process.env.LOCALCLAUDE_USER_DATA) : join(data, 'app')
    const harnesses = ['engines', 'opencode', 'deepseek-harness']
    if (insideDir(app, data) && app !== data) {
      closeAllBut(data, new Set([app.slice(data.length + 1).split(sep)[0]]))
      closeAllBut(app, new Set(harnesses))
    } else closeAllBut(data, new Set())
    this.openHarnesses(app, harnesses)
  }

  /** Harnesses Photon installed are for everyone to run: readable through and through. */
  openHarnesses(app = process.env.LOCALCLAUDE_USER_DATA || join(this.o.dataDir, 'app'), names = ['engines', 'opencode', 'deepseek-harness']): void {
    const own = process.getuid?.()
    const walk = (p: string, depth: number): void => {
      let st
      try {
        st = lstatSync(p)
      } catch {
        return
      }
      if (st.isSymbolicLink() || st.uid !== own) return
      const mode = st.mode & 0o7777
      const want = mode | (st.isDirectory() || mode & 0o100 ? 0o005 : 0o004)
      try {
        if (want !== mode) chmodSync(p, want)
      } catch {
        /* leave it */
      }
      if (st.isDirectory() && depth < 40) for (const n of safeList(p)) walk(join(p, n), depth + 1)
    }
    for (const n of names) if (existsSync(join(app, n))) walk(join(app, n), 0)
  }

  /**
   * Copy the folders of someone's projects that are outside their folder into it (the originals stay),
   * and move the projects there. Their chats in those folders follow on their next message.
   */
  async moveProjects(
    user: { id: string; username: string; role: string },
    projects: { id: string; cwd?: string; dirs?: string[] }[],
    update: (id: string, patch: { cwd?: string }) => Promise<unknown>
  ): Promise<string> {
    const r = this.forUser(user)
    const e = this.state.people[user.id]
    if (!r || !e) return ''
    const moved = (e.moved ??= {})
    const done: string[] = []
    const failed: string[] = []
    const ws = resolve(this.o.workspace)
    for (const p of projects) {
      for (const dir of [p.cwd, ...(p.dirs ?? [])]) {
        if (!dir || insideDir(dir, r.home) || moved[resolve(dir)]) continue
        const src = resolve(dir)
        // only folders in the workspace, and never the workspace itself or the people's folders
        if (!insideDir(src, ws) || src === ws || insideDir(this.usersDir, src) || insideDir(src, this.usersDir)) continue
        const dest = uniqueIn(r, basename(src))
        const ok = await copyAs(r, src, dest)
        if (ok) {
          moved[src] = dest
          done.push(basename(src))
        } else failed.push(basename(src))
      }
      const to = p.cwd && moved[resolve(p.cwd)]
      if (to) await update(p.id, { cwd: to })
    }
    e.note = [done.length ? `Copied ${done.join(', ')} into their folder.` : '', failed.length ? `Couldn’t copy ${failed.join(', ')}.` : ''].filter(Boolean).join(' ') || e.note
    r.moved = moved
    this.save()
    return e.note ?? ''
  }
}

function safeList(p: string): string[] {
  try {
    return readdirSync(p)
  } catch {
    return []
  }
}

/** A name for a folder in their home that isn't taken. */
function uniqueIn(r: RunAs, name: string): string {
  const base = name.replace(/^\.+/, '') || 'project'
  for (let i = 1; ; i++) {
    const p = join(r.home, i === 1 ? base : `${base}-${i}`)
    if (runAsSync(r, '/bin/sh', ['-c', '[ -e "$1" ]', 'sh', p]).status !== 0) return p
  }
}

/** Copy a folder of the server's into the person's folder as them: the server reads, they write. */
function copyAs(r: RunAs, src: string, dest: string): Promise<boolean> {
  if (runAsSync(r, '/bin/mkdir', ['-p', dest]).status !== 0) return Promise.resolve(false)
  return new Promise((done) => {
    const out = spawn('tar', ['-C', src, '-cf', '-', '.'], { stdio: ['ignore', 'pipe', 'pipe'] })
    const into = spawnAs(r, 'tar', ['-C', dest, '-xf', '-', '--no-same-owner', '--no-same-permissions'], { cwd: dest, env: process.env })
    let codes = 0
    let ok = true
    const end = (code: number | null): void => {
      if (code !== 0) ok = false
      if (++codes === 2) done(ok)
    }
    out.stdout.pipe(into.stdin!)
    into.stdin!.on('error', () => (ok = false))
    out.on('error', () => end(1))
    into.on('error', () => end(1))
    out.on('close', end)
    into.on('close', end)
  })
}
