// Finding a file or folder by typing "@" in a chat: the files of the chat's folder (what git knows about
// and doesn't ignore, else a walk of the folder), matched the way editors do.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { FileMatch } from '../shared/types'
import { git } from './git'

const MAX_FILES = 50_000
const CACHE_MS = 15_000
/** folders a walk leaves out (a git folder uses its own ignore list) */
const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', 'out', 'target', '.next', '.cache'])

const cache = new Map<string, { at: number; files: Promise<string[]> }>()

/** Every file under a folder, breadth first, up to a limit. Links aren't followed. */
export function walkFiles(root: string, limit = MAX_FILES): string[] {
  const out: string[] = []
  const queue = ['']
  while (queue.length && out.length < limit) {
    const dir = queue.shift()!
    let entries
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      const p = dir ? `${dir}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) queue.push(p)
      } else if (e.isFile()) out.push(p)
      if (out.length >= limit) break
    }
  }
  return out
}

async function filesOf(cwd: string): Promise<string[]> {
  const hit = cache.get(cwd)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.files
  const files = git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    .then((o) => [...new Set(o.split('\0').filter(Boolean))].slice(0, MAX_FILES))
    .catch(() => walkFiles(cwd))
  cache.set(cwd, { at: Date.now(), files })
  if (cache.size > 20) cache.delete(cache.keys().next().value!)
  return files
}

/** How well a path matches (higher is better), or -1: the name's start, the name, the path, then its letters in order. */
export function matchScore(path: string, query: string): number {
  const p = path.toLowerCase()
  const q = query.toLowerCase().replace(/\\/g, '/')
  const name = p.slice(p.lastIndexOf('/') + 1)
  const shorter = 1 - Math.min(p.length, 400) / 400
  if (!q) return shorter + (p.includes('/') ? 0 : 1)
  if (name === q) return 500 + shorter
  if (name.startsWith(q)) return 400 + shorter
  if (name.includes(q)) return 300 + shorter
  if (p.includes(q)) return 200 + shorter
  let at = 0
  let gaps = 0
  for (const c of q) {
    const i = p.indexOf(c, at)
    if (i < 0) return -1
    gaps += i - at
    at = i + 1
  }
  return 100 - Math.min(gaps, 99) + shorter
}

/** The best matches among files and the folders they're in. */
export function matchFiles(files: string[], query: string, limit = 50): FileMatch[] {
  const dirs = new Set<string>()
  for (const f of files) for (let i = f.lastIndexOf('/'); i > 0; i = f.lastIndexOf('/', i - 1)) {
    const d = f.slice(0, i)
    if (dirs.has(d)) break
    dirs.add(d)
  }
  const scored: { m: FileMatch; s: number }[] = []
  for (const f of files) {
    const s = matchScore(f, query)
    if (s >= 0) scored.push({ m: { path: f }, s })
  }
  for (const d of dirs) {
    const s = matchScore(d, query)
    if (s >= 0) scored.push({ m: { path: d, dir: true }, s: s - 0.5 })
  }
  return scored.sort((a, b) => b.s - a.s || a.m.path.localeCompare(b.m.path)).slice(0, limit).map((x) => x.m)
}

export async function searchFiles(cwd: string, query: string, limit = 50): Promise<FileMatch[]> {
  if (!cwd) return []
  return matchFiles(await filesOf(cwd), String(query ?? '').trim().slice(0, 200), limit)
}
