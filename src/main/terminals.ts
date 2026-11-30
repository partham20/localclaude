// The integrated terminal: real shells (a pseudo-terminal each, through node-pty) in the chat's
// folder, shown in a panel under the chat. On the desktop they're yours; in the browser version
// only an admin may open one (it's a shell on the server), and each terminal is seen and typed
// into only by the person who opened it.
import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename } from 'node:path'
import type { TerminalEvent, TerminalInfo } from '../shared/terminal'

export interface PtyLike {
  pid: number
  onData(cb: (data: string) => void): unknown
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): unknown
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(signal?: string): void
}

export type SpawnPty = (file: string, args: string[], opts: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> }) => PtyLike

/** how much of each terminal's output is kept to show again when the panel (or the page) opens it */
export const SCROLLBACK_CHARS = 256 * 1024
/** open terminals per person (or on the desktop) */
export const MAX_TERMINALS = 8
/** output is sent at most this often per terminal, so a busy command doesn't flood the window */
const FLUSH_MS = 16

interface Term {
  info: TerminalInfo
  pty?: PtyLike
  buffer: string
  pending: string
  /** characters it has shown since it opened */
  total: number
  timer?: NodeJS.Timeout
}

const clamp = (n: unknown, lo: number, hi: number, d: number): number => {
  const v = Math.floor(Number(n))
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d
}

/** The shell to start: yours on macOS and Linux, PowerShell on Windows. */
export function defaultShell(platform = process.platform, env: NodeJS.ProcessEnv = process.env): { file: string; args: string[] } {
  if (platform === 'win32') return { file: 'powershell.exe', args: ['-NoLogo'] }
  const sh = env.SHELL && existsSync(env.SHELL) ? env.SHELL : existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh'
  return { file: sh, args: [] }
}

/** The shell's environment: yours, without Photon's own settings, and telling programs what the terminal can do. */
export function terminalEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue
    // Photon's own settings (and Electron's) aren't for the programs you run
    if (/^(LOCALCLAUDE_|ELECTRON_|CHROME_|VITE_)/.test(k)) continue
    out[k] = v
  }
  out.TERM = 'xterm-256color'
  out.COLORTERM = 'truecolor'
  out.TERM_PROGRAM = 'Photon'
  return out
}

export class TerminalManager {
  private terms = new Map<string, Term>()
  private loader?: Promise<SpawnPty>

  constructor(
    private emit: (e: TerminalEvent) => void,
    private spawnPty?: SpawnPty
  ) {}

  private async spawner(): Promise<SpawnPty> {
    if (this.spawnPty) return this.spawnPty
    this.loader ??= import('@lydell/node-pty').then((m) => {
      const pty = (m as unknown as { default?: typeof m }).default ?? m
      return ((file, args, opts) => pty.spawn(file, args, opts)) as SpawnPty
    })
    return this.loader
  }

  private mine(owner: string | undefined): Term[] {
    return [...this.terms.values()].filter((t) => t.info.owner === owner)
  }

  private get(id: unknown, owner: string | undefined): Term {
    const t = typeof id === 'string' ? this.terms.get(id) : undefined
    // someone else's terminal is the same as none
    if (!t || t.info.owner !== owner) throw new Error('That terminal is closed.')
    return t
  }

  /** Open a shell in this folder (your home folder if it isn't one). */
  async open(opts: { cwd?: unknown; cols?: unknown; rows?: unknown } = {}, owner?: string): Promise<TerminalInfo> {
    if (this.mine(owner).filter((t) => t.info.exitCode === undefined).length >= MAX_TERMINALS)
      throw new Error(`You have ${MAX_TERMINALS} terminals open. Close one first.`)
    const want = typeof opts.cwd === 'string' ? opts.cwd : ''
    let cwd = homedir()
    try {
      if (want && existsSync(want) && statSync(want).isDirectory()) cwd = want
    } catch {
      /* not reachable: home */
    }
    const cols = clamp(opts.cols, 2, 500, 80)
    const rows = clamp(opts.rows, 1, 200, 24)
    const shell = defaultShell()
    let spawn: SpawnPty
    try {
      spawn = await this.spawner()
    } catch (e) {
      throw new Error(`The terminal couldn’t start on this computer: ${e instanceof Error ? e.message : String(e)}`)
    }
    const pty = spawn(shell.file, shell.args, { name: 'xterm-256color', cols, rows, cwd, env: terminalEnv() })
    const n = this.mine(owner).length + 1
    const info: TerminalInfo = { id: randomUUID(), title: `${basename(shell.file).replace(/\.exe$/i, '')} ${n}`, cwd, shell: shell.file, owner, createdAt: Date.now(), cols, rows }
    const t: Term = { info, pty, buffer: '', pending: '', total: 0 }
    this.terms.set(info.id, t)
    pty.onData((d) => this.output(t, d))
    pty.onExit((e) => {
      this.flush(t)
      t.info.exitCode = e.exitCode ?? 0
      t.pty = undefined
      this.emit({ type: 'exit', id: info.id, owner, exitCode: t.info.exitCode })
    })
    this.emit({ type: 'opened', id: info.id, owner, info: { ...info } })
    return { ...info }
  }

  private output(t: Term, data: string): void {
    t.buffer = (t.buffer + data).slice(-SCROLLBACK_CHARS)
    t.pending += data
    t.total += data.length
    if (!t.timer) t.timer = setTimeout(() => this.flush(t), FLUSH_MS)
  }

  private flush(t: Term): void {
    if (t.timer) clearTimeout(t.timer)
    t.timer = undefined
    if (!t.pending) return
    const data = t.pending
    t.pending = ''
    this.emit({ type: 'data', id: t.info.id, owner: t.info.owner, data, end: t.total })
  }

  /** Your terminals, oldest first. */
  list(owner?: string): TerminalInfo[] {
    return this.mine(owner).map((t) => ({ ...t.info }))
  }

  /** A terminal and what it has shown so far (to draw it again); end says where that leaves off. */
  attach(id: unknown, owner?: string): { info: TerminalInfo; buffer: string; end: number } {
    const t = this.get(id, owner)
    return { info: { ...t.info }, buffer: t.buffer, end: t.total }
  }

  /** Keys (and pasted text) typed into it. */
  write(id: unknown, data: unknown, owner?: string): void {
    const t = this.get(id, owner)
    if (typeof data !== 'string' || !data) return
    t.pty?.write(data.slice(0, 64 * 1024))
  }

  resize(id: unknown, cols: unknown, rows: unknown, owner?: string): void {
    const t = this.get(id, owner)
    t.info.cols = clamp(cols, 2, 500, t.info.cols)
    t.info.rows = clamp(rows, 1, 200, t.info.rows)
    try {
      t.pty?.resize(t.info.cols, t.info.rows)
    } catch {
      /* it just exited */
    }
  }

  /** Close it: the shell and what runs in it stop. */
  close(id: unknown, owner?: string): void {
    const t = this.get(id, owner)
    if (t.timer) clearTimeout(t.timer)
    this.terms.delete(t.info.id)
    try {
      t.pty?.kill()
    } catch {
      /* already gone */
    }
    this.emit({ type: 'closed', id: t.info.id, owner })
  }

  /** Someone's account was removed: their terminals go too. */
  closeFor(owner: string): void {
    for (const t of this.mine(owner)) this.close(t.info.id, owner)
  }

  closeAll(): void {
    for (const t of [...this.terms.values()]) this.close(t.info.id, t.info.owner)
  }
}
