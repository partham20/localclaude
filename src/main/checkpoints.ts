// File checkpoints for chats on engines that don't keep their own (DeepSeek Harness, OpenCode), so
// rewind can put files back the way they were before one of your messages, like Claude Code does.
// Before a turn's first change to a file, the file as it was is kept (encrypted, with the chat).
// Changes made by shell commands aren't seen, the same as in Claude Code.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { countChanges, diffStrings } from '../shared/diff'

/** a file as it was before a turn changed it: base64, or null when it didn't exist */
export interface CheckpointFile {
  path: string
  before: string | null
}

/** what one of your messages (and the reply to it) changed */
export interface CheckpointTurn {
  messageId: string
  files: CheckpointFile[]
  /** files it changed that couldn't be kept (too big, or seen only after the change) */
  missed?: string[]
}

export interface CheckpointStore {
  loadCheckpoints(chatId: string): CheckpointTurn[]
  saveCheckpoints(chatId: string, turns: CheckpointTurn[]): void
}

/** bigger files aren't kept (their changes can't be undone) */
export const CHECKPOINT_MAX_FILE = 2 * 1024 * 1024
/** per chat: the oldest turns' copies go first past this */
export const CHECKPOINT_MAX_TOTAL = 64 * 1024 * 1024

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Patch'])
const EDIT_KINDS = new Set(['edit', 'delete', 'move'])

/**
 * The files a tool call is about to change (or did), from what the engine says about it: its kind,
 * its locations, the paths in its input, and the files named in a patch.
 */
export function editedPaths(call: { kind?: string | null; locations?: { path: string }[] | null; name?: string; input?: unknown; rawInput?: unknown }): string[] {
  if (!(call.kind && EDIT_KINDS.has(call.kind)) && !(call.name && EDIT_TOOLS.has(call.name))) return []
  const out = new Set<string>()
  for (const l of call.locations ?? []) if (typeof l?.path === 'string' && l.path) out.add(l.path)
  for (const src of [call.input, call.rawInput]) {
    if (!src || typeof src !== 'object') continue
    const o = src as Record<string, unknown>
    for (const k of ['file_path', 'filePath', 'path', 'notebook_path']) if (typeof o[k] === 'string' && o[k]) out.add(o[k] as string)
    for (const v of Object.values(o)) {
      if (typeof v !== 'string' || !v.includes('*** ')) continue
      for (const m of v.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)) out.add((m[1] ?? m[2]).trim())
    }
  }
  return [...out]
}

export class FileCheckpoints {
  private turns?: CheckpointTurn[]
  private cur?: CheckpointTurn

  constructor(
    private store: CheckpointStore,
    private chatId: string,
    private cwd: () => string
  ) {}

  private all(): CheckpointTurn[] {
    if (!this.turns) this.turns = this.store.loadCheckpoints(this.chatId)
    return this.turns
  }

  private abs(p: string): string {
    return isAbsolute(p) ? resolve(p) : resolve(this.cwd() || '.', p)
  }

  private seen(path: string): boolean {
    return !!this.cur && (this.cur.files.some((f) => f.path === path) || !!this.cur.missed?.includes(path))
  }

  private save(): void {
    const turns = this.all()
    // keep the newest turns' copies within the limit
    let total = 0
    for (let i = turns.length - 1; i >= 0; i--) {
      for (const f of turns[i].files) total += f.before?.length ?? 0
      if (total > CHECKPOINT_MAX_TOTAL) {
        // (the turn under way stays)
        this.turns = turns.slice(turns[i] === this.cur ? i : i + 1)
        break
      }
    }
    this.store.saveCheckpoints(this.chatId, this.all())
  }

  /** Your message starts a turn: what changes next belongs to it. */
  begin(messageId: string): void {
    this.cur = { messageId, files: [] }
  }

  end(): void {
    this.cur = undefined
  }

  private keep(path: string, before: Buffer | null): void {
    const turn = this.cur!
    if (!this.all().includes(turn)) this.all().push(turn)
    turn.files.push({ path, before: before ? before.toString('base64') : null })
    this.save()
  }

  private miss(path: string): void {
    const turn = this.cur!
    if (!this.all().includes(turn)) this.all().push(turn)
    ;(turn.missed ??= []).push(path)
    this.save()
  }

  /** About to be changed: keep the file as it is now, the first time this turn touches it. */
  before(paths: string[]): void {
    if (!this.cur) return
    for (const p of paths) {
      const path = this.abs(p)
      if (this.seen(path)) continue
      try {
        if (!existsSync(path)) {
          this.keep(path, null)
          continue
        }
        const st = statSync(path)
        if (!st.isFile()) continue
        if (st.size > CHECKPOINT_MAX_FILE) this.miss(path)
        else this.keep(path, readFileSync(path))
      } catch {
        this.miss(path)
      }
    }
  }

  /**
   * A change the engine reports as done, with the text before and after. When the file now reads
   * exactly as `newText`, `oldText` was the whole file before; otherwise it was only a part, and
   * the change can't be undone.
   */
  changed(path0: string, oldText: string | null | undefined, newText: string): void {
    if (!this.cur) return
    const path = this.abs(path0)
    if (this.seen(path)) return
    try {
      const now = existsSync(path) ? readFileSync(path, 'utf8') : null
      if (now === newText && (oldText == null || Buffer.byteLength(oldText) <= CHECKPOINT_MAX_FILE)) this.keep(path, oldText == null ? null : Buffer.from(oldText))
      else this.miss(path)
    } catch {
      this.miss(path)
    }
  }

  /** Changed already and never seen before the change: noted, so rewind can say it couldn't undo them. */
  missed(paths: string[]): void {
    if (!this.cur) return
    for (const p of paths) {
      const path = this.abs(p)
      if (!this.seen(path)) this.miss(path)
    }
  }

  /** For your messages from the chosen one on (oldest first): each file as it was before the first of them changed it. */
  private plan(messageIds: string[]): Map<string, Buffer | null> {
    const ids = new Set(messageIds)
    const out = new Map<string, Buffer | null>()
    for (const t of this.all())
      if (ids.has(t.messageId)) for (const f of t.files) if (!out.has(f.path)) out.set(f.path, f.before === null ? null : Buffer.from(f.before, 'base64'))
    return out
  }

  private current(path: string): Buffer | null {
    try {
      return existsSync(path) && statSync(path).isFile() ? readFileSync(path) : null
    } catch {
      return null
    }
  }

  /** What restoring would change (nothing is modified). */
  preview(messageIds: string[]): { files: string[]; insertions: number; deletions: number; missed: string[] } {
    const files: string[] = []
    let insertions = 0
    let deletions = 0
    for (const [path, before] of this.plan(messageIds)) {
      const now = this.current(path)
      if (now === null && before === null) continue
      if (now && before && now.equals(before)) continue
      files.push(path)
      // the changes made since then, which restoring takes out
      const c = countChanges(diffStrings(before?.toString('utf8') ?? '', now?.toString('utf8') ?? ''))
      insertions += c.added
      deletions += c.removed
    }
    const ids = new Set(messageIds)
    const missed = [...new Set(this.all().flatMap((t) => (ids.has(t.messageId) ? t.missed ?? [] : [])))]
    return { files, insertions, deletions, missed }
  }

  /** Put the files back. Returns the files changed, and those that couldn't be. */
  restore(messageIds: string[]): { changed: string[]; failed: string[] } {
    const changed: string[] = []
    const failed: string[] = []
    for (const [path, before] of this.plan(messageIds)) {
      const now = this.current(path)
      if (now === null && before === null) continue
      if (now && before && now.equals(before)) continue
      try {
        if (before === null) rmSync(path, { force: true })
        else {
          mkdirSync(dirname(path), { recursive: true })
          writeFileSync(path, before)
        }
        changed.push(path)
      } catch {
        failed.push(path)
      }
    }
    return { changed, failed }
  }

  /** Those messages are gone from the chat: forget what their turns kept. */
  forget(messageIds: string[]): void {
    const ids = new Set(messageIds)
    const turns = this.all()
    if (!turns.some((t) => ids.has(t.messageId))) return
    this.turns = turns.filter((t) => !ids.has(t.messageId))
    if (this.cur && ids.has(this.cur.messageId)) this.cur = undefined
    this.save()
  }
}
