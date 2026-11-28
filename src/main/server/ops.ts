// Running the browser version: copies of the server's own files (accounts, devices, shares, usage and
// the activity log), a daily check for a newer release, and numbers for monitoring (/metrics).
// Chats, projects and memory have their own password-protected backups (Settings → Backups).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createZip } from '../zip'

// ---------------------------------------------------------------- server backups
export interface ServerBackupFile {
  name: string
  size: number
  at: number
}

const BACKUP_NAME = /^server-\d{4}-\d{2}-\d{2}-\d{6}\.zip$/
const DAY = 86_400_000

/** Daily ZIPs of the files in the server's web folder (not uploads or downloads), the newest `keep` kept. */
export class ServerBackups {
  lastError?: string

  constructor(
    private webDir: string,
    readonly dir: string,
    private keep = 14
  ) {}

  list(): ServerBackupFile[] {
    if (!existsSync(this.dir)) return []
    return readdirSync(this.dir)
      .filter((n) => BACKUP_NAME.test(n))
      .map((name) => {
        const st = statSync(join(this.dir, name))
        return { name, size: st.size, at: st.mtimeMs }
      })
      .sort((a, b) => b.at - a.at)
  }

  /** The path of a backup by its name, if it's one of ours. */
  path(name: string): string | undefined {
    return BACKUP_NAME.test(name) && existsSync(join(this.dir, name)) ? join(this.dir, name) : undefined
  }

  due(now = Date.now()): boolean {
    const last = this.list()[0]
    return !last || now - last.at >= DAY
  }

  /** Write a backup now. Returns it, or throws (the error is also kept for the Server page). */
  run(now = Date.now()): ServerBackupFile {
    try {
      const entries = readdirSync(this.webDir, { withFileTypes: true })
        .filter((e) => e.isFile() && !e.name.endsWith('.tmp') && e.name !== 'recover')
        .map((e) => ({ name: `web/${e.name}`, data: readFileSync(join(this.webDir, e.name)), mtime: new Date(statSync(join(this.webDir, e.name)).mtimeMs) }))
      if (!entries.length) throw new Error('There is nothing to back up yet.')
      mkdirSync(this.dir, { recursive: true, mode: 0o700 })
      const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
      const name = `server-${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}-${stamp.slice(9, 15)}.zip`
      const tmp = join(this.dir, name + '.tmp')
      writeFileSync(tmp, createZip(entries), { mode: 0o600 })
      renameSync(tmp, join(this.dir, name))
      for (const old of this.list().slice(this.keep)) rmSync(join(this.dir, old.name), { force: true })
      this.lastError = undefined
      const file = this.list().find((f) => f.name === name)
      return file ?? { name, size: 0, at: now }
    } catch (e) {
      this.lastError = (e as Error).message
      throw e
    }
  }
}

// ---------------------------------------------------------------- update notice
export interface UpdateState {
  latest?: string
  url?: string
  checkedAt?: number
  error?: string
}

/** Whether version a is newer than b ("1.17.0" vs "1.16.2"; a leading v and anything after - are ignored). */
export function isNewer(a: string, b: string): boolean {
  const parse = (v: string): number[] =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((x) => Number.parseInt(x, 10) || 0)
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

export const RELEASES_URL = 'https://api.github.com/repos/partham20/localclaude/releases/latest'

/** Asks GitHub once a day for the newest release. Sends nothing about this server but the request itself. */
export class UpdateCheck {
  state: UpdateState = {}

  constructor(
    readonly current: string,
    private url: string,
    private fetchFn: typeof fetch = fetch
  ) {}

  get available(): boolean {
    return !!this.state.latest && isNewer(this.state.latest, this.current)
  }

  async check(now = Date.now()): Promise<UpdateState> {
    try {
      const r = await this.fetchFn(this.url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'LocalClaude-server' }, signal: AbortSignal.timeout(15_000) })
      if (!r.ok) throw new Error(`GitHub answered ${r.status}`)
      const j = (await r.json()) as { tag_name?: unknown; html_url?: unknown }
      if (typeof j.tag_name !== 'string') throw new Error('No release found')
      const url = typeof j.html_url === 'string' && /^https:\/\/github\.com\//.test(j.html_url) ? j.html_url : undefined
      this.state = { latest: j.tag_name.replace(/^v/i, ''), url, checkedAt: now }
    } catch (e) {
      this.state = { ...this.state, checkedAt: now, error: (e as Error).message }
    }
    return this.state
  }
}

// ---------------------------------------------------------------- metrics
export interface Metric {
  name: string
  help: string
  type: 'gauge' | 'counter'
  values: { labels?: Record<string, string>; value: number }[]
}

/** The Prometheus text format. */
export function metricsText(metrics: Metric[]): string {
  const lines: string[] = []
  const label = (l?: Record<string, string>): string =>
    l && Object.keys(l).length
      ? `{${Object.entries(l)
          .map(([k, v]) => `${k}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`)
          .join(',')}}`
      : ''
  for (const m of metrics) {
    lines.push(`# HELP ${m.name} ${m.help}`, `# TYPE ${m.name} ${m.type}`)
    for (const v of m.values) lines.push(`${m.name}${label(v.labels)} ${Number.isFinite(v.value) ? v.value : 0}`)
  }
  return lines.join('\n') + '\n'
}

/** Total size of a folder (not following links). */
export function folderSize(dir: string, skip: Set<string> = new Set()): number {
  let total = 0
  let list: import('node:fs').Dirent[]
  try {
    list = readdirSync(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const e of list) {
    if (skip.has(e.name)) continue
    const p = join(dir, e.name)
    try {
      if (e.isDirectory()) total += folderSize(p)
      else if (e.isFile()) total += statSync(p).size
    } catch {
      /* gone meanwhile */
    }
  }
  return total
}
