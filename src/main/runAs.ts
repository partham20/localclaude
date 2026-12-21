// Separate Linux users (server mode): each person's Claude Code and engines run as their own Linux
// user, who can only reach their own folder. A small setuid helper (docker/photon-runas.c) does the
// switch; this file decides who a process runs as and starts it that way. With the feature off (or on
// the desktop) nothing here does anything: every lookup answers null.
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { claudeProjectsDir, projectDirName } from './transcripts'

/** One person's Linux user. */
export interface RunAs {
  uid: number
  /** their folder, also their home */
  home: string
  /** their login name in the container (photon-<name>) */
  login: string
  /** the setuid helper */
  helper: string
  /** folders of theirs copied into their home when the feature was turned on: old path -> new path */
  moved?: Record<string, string>
}

export interface RunAsResolver {
  /** who a chat's Claude Code or engine runs as (null: the server's own account) */
  forChat(chatId: string): RunAs | null
  /** who owns a folder inside the people's folders (null: anything else) */
  forPath(path: string): RunAs | null
}

let resolver: RunAsResolver | null = null

export function setRunAsResolver(r: RunAsResolver | null): void {
  resolver = r
}

export function runAsForChat(chatId: string): RunAs | null {
  return resolver?.forChat(chatId) ?? null
}

export function runAsForPath(path: string): RunAs | null {
  return path ? (resolver?.forPath(path) ?? null) : null
}

/** Whether `p` is `dir` or inside it. */
export function insideDir(p: string, dir: string): boolean {
  if (!p || !dir) return false
  const a = resolve(p)
  const b = resolve(dir)
  return a === b || a.startsWith(b.endsWith(sep) ? b : b + sep)
}

/** Where a folder of theirs is now: under a folder that was copied into their home, or their home. */
export function homePathFor(r: RunAs, p: string): string {
  if (insideDir(p, r.home)) return resolve(p)
  let best: [string, string] | undefined
  for (const [from, to] of Object.entries(r.moved ?? {})) if (insideDir(p, from) && (!best || from.length > best[0].length)) best = [from, to]
  return best ? join(best[1], resolve(p).slice(resolve(best[0]).length)) : r.home
}

/**
 * The server's own settings and secrets aren't for a person's programs. OPENCODE_CONFIG_CONTENT passes:
 * Photon writes it for each chat (its permission rules, and the company model's provider).
 */
const SERVER_ONLY = /^(LOCALCLAUDE_|XDG_|CODEX_HOME$|OPENCODE_CONFIG$|OPENCODE_CONFIG_DIR$|PWD$|OLDPWD$|MAIL$|TMPDIR$)/

/** Environment for a person's process: the one given, minus the server's own, with their own home and Claude folder. */
export function personEnv(r: RunAs, env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !SERVER_ONLY.test(k)) out[k] = v
  out.HOME = r.home
  out.USER = r.login
  out.LOGNAME = r.login
  out.CLAUDE_CONFIG_DIR = join(r.home, '.claude')
  return out
}

/** The helper's command line for running `bin args` as the person, in `cwd`. */
export function wrapCommand(r: RunAs, bin: string, args: string[], cwd: string): { bin: string; args: string[] } {
  return { bin: r.helper, args: ['exec', String(r.uid), resolve(cwd || r.home), bin, ...args] }
}

/** Start a program as the person (the Agent SDK's spawnClaudeCodeProcess, engines). */
export function spawnAs(r: RunAs, bin: string, args: string[], o: { cwd?: string; env: Record<string, string | undefined>; signal?: AbortSignal }): ChildProcessWithoutNullStreams {
  const w = wrapCommand(r, bin, args, o.cwd || r.home)
  return spawn(w.bin, w.args, { env: personEnv(r, o.env), stdio: ['pipe', 'pipe', 'pipe'], signal: o.signal, windowsHide: true }) as ChildProcessWithoutNullStreams
}

/** Run a short command as the person and wait for it. */
export function runAsSync(r: RunAs, bin: string, args: string[], o: { cwd?: string; input?: string | Buffer; timeout?: number } = {}): { status: number | null; stdout: string; stderr: string } {
  const w = wrapCommand(r, bin, args, o.cwd || r.home)
  const p = spawnSync(w.bin, w.args, { env: personEnv(r, process.env), input: o.input, timeout: o.timeout ?? 15000, maxBuffer: 1024 * 1024, encoding: 'utf8' })
  return { status: p.status, stdout: p.stdout ?? '', stderr: p.stderr ?? String(p.error ?? '') }
}

const SESSION_ID = /^[0-9a-f-]{36}$/i

/** The person's own Claude Code folder for chat transcripts. */
export function personProjectsDir(r: RunAs): string {
  return join(r.home, '.claude', 'projects')
}

/** Whether the person's Claude Code still has a chat's transcript (checked as them: their folder may be closed to the server). */
export function personTranscriptExists(r: RunAs, sessionId: string, cwd: string): boolean {
  if (!SESSION_ID.test(sessionId)) return false
  const script = 'f="$3.jsonl"; [ -f "$1/$2/$f" ] && exit 0; for d in "$1"/*/; do [ -f "$d$f" ] && exit 0; done; exit 1'
  return runAsSync(r, '/bin/sh', ['-c', script, 'sh', personProjectsDir(r), projectDirName(cwd), sessionId]).status === 0
}

/** Delete a chat's transcript from the person's Claude Code folder. */
export function removePersonTranscript(r: RunAs, sessionId: string): void {
  if (!SESSION_ID.test(sessionId)) return
  runAsSync(r, '/bin/sh', ['-c', 'for d in "$1"/*/; do rm -rf "$d$2.jsonl" "$d$2"; done', 'sh', personProjectsDir(r), sessionId])
}

/** The server's own copy of a transcript (from before separate Linux users), if there is one. */
export function serverTranscript(sessionId: string, cwd: string, base = claudeProjectsDir()): string | null {
  if (!SESSION_ID.test(sessionId)) return null
  const file = sessionId + '.jsonl'
  const first = join(base, projectDirName(cwd), file)
  if (existsSync(first)) return first
  try {
    for (const d of readdirSync(base, { withFileTypes: true })) if (d.isDirectory() && existsSync(join(base, d.name, file))) return join(base, d.name, file)
  } catch {
    /* no Claude Code data */
  }
  return null
}

/**
 * Give a chat that started under the server's account to its person: its transcript is copied into
 * their own Claude Code folder, filed under the folder the chat now works in. False if there was
 * nothing to copy or the copy failed (the chat then starts again without Claude's memory of it).
 */
export function copyTranscriptToPerson(r: RunAs, sessionId: string, fromCwd: string, toCwd: string): boolean {
  const src = serverTranscript(sessionId, fromCwd)
  if (!src) return false
  let data: Buffer
  try {
    data = readFileSync(src)
  } catch {
    return false
  }
  const dest = join(personProjectsDir(r), projectDirName(toCwd))
  return runAsSync(r, '/bin/sh', ['-c', 'mkdir -p "$1" && cat > "$1/$2.jsonl"', 'sh', dest, sessionId], { input: data, timeout: 60000 }).status === 0
}
