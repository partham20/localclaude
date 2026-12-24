// Chat sync, the part both sides share: reading a chat out of this app's encrypted store, writing one
// that came from the other side, and (on the desktop) running a sync pass against your server.
// The rules for what to copy where are in src/shared/sync.ts; the server's side is in server/index.ts.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { referencedImages } from './images'
import { planSync, type SyncChat, type SyncHead, type SyncHeadsReply, type SyncPair, type SyncResult } from '../shared/sync'
import type { AppSettings, Artifact, ChatMessage, ContentPart, Engine, PermissionModeUI, Project, SessionMeta } from '../shared/types'

/** The parts of the encrypted store chat sync uses. */
export interface SyncStore {
  listSessions(): SessionMeta[]
  getSession(id: string): SessionMeta | undefined
  loadHistory(id: string): ChatMessage[]
  loadArtifacts(id: string): Artifact[]
  loadImage(sessionId: string, id: string): Buffer | null
  saveImage(sessionId: string, id: string, data: Buffer): void
  hasImage(sessionId: string, id: string): boolean
  chatStamp(id: string): string
  getProject(id: string): Project | undefined
  getSettings(): AppSettings
}

/** The parts of the session manager chat sync uses. */
export interface SyncSessions {
  flushOne(id: string): void
  isRunning(id: string): boolean
  applySynced(meta: SessionMeta, history: ChatMessage[], artifacts: Artifact[]): void
  deleteSynced(id: string): void
}

/** How the server takes a chat in: it never trusts a folder or a permission mode that came over the network. */
export interface ServerWrite {
  /** the folder a new chat works in (the server's default folder) */
  cwd: string
  /** a new chat's permission mode (the person's own default, never one their access doesn't allow) */
  permissionMode: PermissionModeUI
  /** whether the chat may stay in this project (the person's own projects only) */
  mayUseProject: (projectId: string) => boolean
}

/** Images go along up to this much per chat (base64); past it, the rest stay behind. */
export const SYNC_IMAGE_BUDGET = 24 * 1024 * 1024
const ENGINES: Engine[] = ['deepseek', 'opencode', 'gemini', 'codex']
const MODES: PermissionModeUI[] = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions']
const ROLES = new Set(['user', 'assistant', 'system', 'error'])

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v ? v.slice(0, max) : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)
export const validChatId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(id)

/** What a chat's fingerprint covers besides its messages and artifacts (not what's tied to one computer). */
function metaPart(m: SessionMeta): string {
  return JSON.stringify([m.title, m.titleSource ?? null, !!m.pinned, m.projectId ?? null, m.style ?? null, m.engine ?? null, m.model ?? null, m.design ?? null])
}

/** Rewind points belong to the harness's own record on the computer that made them, so they don't travel. */
function withoutRewindPoints(history: ChatMessage[]): ChatMessage[] {
  return history.map((m) => (m.role === 'user' && (m.uuid || m.forkAt) ? { ...m, uuid: undefined, forkAt: undefined } : m))
}

/** Messages that came over the network: keep the ones shaped like messages. */
function cleanHistory(v: unknown): ChatMessage[] {
  if (!Array.isArray(v)) return []
  return v.filter(
    (m): m is ChatMessage =>
      !!m && typeof m === 'object' && typeof (m as ChatMessage).id === 'string' && ROLES.has((m as ChatMessage).role) && Array.isArray((m as ChatMessage).parts) && (m as ChatMessage).parts.every((p: ContentPart) => !!p && typeof p === 'object' && typeof p.kind === 'string')
  )
}

function cleanArtifacts(v: unknown): Artifact[] {
  if (!Array.isArray(v)) return []
  return v.filter((a): a is Artifact => !!a && typeof a === 'object' && typeof (a as Artifact).id === 'string' && Array.isArray((a as Artifact).versions))
}

/** Two versions of a chat say the same thing (rewind points aside). */
export function sameContent(a: Pick<SyncChat, 'history' | 'artifacts'>, b: Pick<SyncChat, 'history' | 'artifacts'>): boolean {
  return JSON.stringify(withoutRewindPoints(a.history)) === JSON.stringify(withoutRewindPoints(b.history)) && JSON.stringify(a.artifacts) === JSON.stringify(b.artifacts)
}

/** One side of a sync: this app's own chats. */
export class ChatSyncSide {
  private hashes = new Map<string, { stamp: string; hash: string }>()

  constructor(
    private store: SyncStore,
    private sessions: SyncSessions,
    private transcriptExists: (sdkSessionId: string, cwd: string) => boolean
  ) {}

  /** Chats that take part: not temporary ones. `only` narrows them (on the server: one person's own). */
  heads(only?: (id: string) => boolean): SyncHead[] {
    return this.store
      .listSessions()
      .filter((m) => !m.temporary && (!only || only(m.id)))
      .map((m) => ({ id: m.id, fp: this.fingerprint(m.id), updatedAt: m.updatedAt, title: m.title }))
  }

  isBusy(id: string): boolean {
    return this.sessions.isRunning(id)
  }

  /** Whether this side has a chat with this id at all (a temporary one too, so it's never taken over). */
  exists(id: string): boolean {
    return !!this.store.getSession(id)
  }

  /** Changes whenever what's synced changes. Messages are only read again when their file changed. */
  fingerprint(id: string): string {
    const meta = this.store.getSession(id)
    if (!meta) return ''
    this.sessions.flushOne(id)
    const stamp = this.store.chatStamp(id)
    let c = this.hashes.get(id)
    if (!c || c.stamp !== stamp) {
      c = { stamp, hash: sha(JSON.stringify(this.store.loadHistory(id)) + '\0' + JSON.stringify(this.store.loadArtifacts(id))) }
      this.hashes.set(id, c)
    }
    return sha(metaPart(meta) + c.hash).slice(0, 32)
  }

  /** A whole chat, to send to the other side. */
  read(id: string): SyncChat | null {
    const meta = this.store.getSession(id)
    if (!meta || meta.temporary) return null
    this.sessions.flushOne(id)
    const history = this.store.loadHistory(id)
    const images: Record<string, string> = {}
    let budget = SYNC_IMAGE_BUDGET
    for (const ref of referencedImages(history)) {
      if (images[ref.id]) continue
      const data = this.store.loadImage(id, ref.id)
      if (!data) continue
      const b64 = data.toString('base64')
      if (b64.length > budget) continue
      budget -= b64.length
      images[ref.id] = b64
    }
    const { shared: _s, ownedBy: _o, ...clean } = meta
    return { meta: clean, history, artifacts: this.store.loadArtifacts(id), images }
  }

  /**
   * Take in a chat from the other side. When only its details changed (a new title, a pin), this side keeps
   * going with its own harness session. When its messages changed, the chat continues the way restored
   * chats do: the earlier messages go to Claude as context with the next message.
   */
  write(incoming: SyncChat, server?: ServerWrite, asId?: string, title?: string): SyncHead {
    const inc = (incoming?.meta ?? {}) as Partial<SessionMeta>
    const id = asId ?? inc.id
    if (!validChatId(id)) throw new Error('That chat has no valid id.')
    const existing = asId ? undefined : this.store.getSession(id)
    const history = cleanHistory(incoming.history)
    const artifacts = cleanArtifacts(incoming.artifacts)
    const settings = this.store.getSettings()
    const sameMessages = !!existing && sameContent({ history: this.store.loadHistory(id), artifacts: [] }, { history, artifacts: [] })
    const engine = ENGINES.includes(inc.engine as Engine) ? (inc.engine as Engine) : undefined
    const projectId = typeof inc.projectId === 'string' && this.store.getProject(inc.projectId) && (!server || server.mayUseProject(inc.projectId)) ? inc.projectId : existing?.projectId
    const cwd = existing?.cwd ?? (server ? server.cwd : typeof inc.cwd === 'string' && inc.cwd && existsSync(inc.cwd) ? inc.cwd : settings.defaultCwd)
    const additionalDirs = existing?.additionalDirs ?? (server ? [] : Array.isArray(inc.additionalDirs) ? inc.additionalDirs.filter((d): d is string => typeof d === 'string' && existsSync(d)) : [])
    const permissionMode = existing?.permissionMode ?? (server ? server.permissionMode : MODES.includes(inc.permissionMode as PermissionModeUI) ? (inc.permissionMode as PermissionModeUI) : settings.defaultPermissionMode)
    const design = inc.design && typeof inc.design === 'object' && typeof inc.design.kind === 'string' ? { kind: inc.design.kind, matchStyle: inc.design.matchStyle === true || undefined } : undefined
    const meta: SessionMeta = {
      id,
      title: (title ?? str(inc.title, 300)) || 'Synced chat',
      titleSource: title ? 'user' : inc.titleSource === 'auto' || inc.titleSource === 'ai' || inc.titleSource === 'user' ? inc.titleSource : undefined,
      pinned: inc.pinned === true || undefined,
      style: str(inc.style, 200),
      engine,
      model: str(inc.model, 200) ?? existing?.model ?? settings.defaultModel,
      design,
      projectId,
      cwd,
      additionalDirs,
      permissionMode,
      artifactCount: artifacts.length,
      // each side keeps its own groups, archive, unread marks and effort
      group: existing?.group,
      archived: existing?.archived,
      unread: existing?.unread,
      effort: existing?.effort,
      createdAt: num(inc.createdAt) ?? existing?.createdAt ?? Date.now(),
      updatedAt: Math.max(num(inc.updatedAt) ?? Date.now(), existing?.updatedAt ?? 0)
    }
    let saved = history
    if (sameMessages && existing && (existing.engine ?? 'claude') === (engine ?? 'claude')) {
      // same conversation: keep this side's own place in it (its harness session and rewind points)
      Object.assign(meta, { sdkSessionId: existing.sdkSessionId, tip: existing.tip, resumeAt: existing.resumeAt, imported: existing.imported, switchedFrom: existing.switchedFrom })
      saved = this.store.loadHistory(id)
    } else {
      const sdk = typeof inc.sdkSessionId === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(inc.sdkSessionId) ? inc.sdkSessionId : undefined
      if (!engine && !server && sdk && this.transcriptExists(sdk, cwd)) {
        Object.assign(meta, { sdkSessionId: sdk, tip: str(inc.tip, 100), imported: inc.imported === true || undefined })
      } else {
        // no harness session for it here: its messages go along as context with the next one
        meta.imported = history.some((m) => m.role === 'user') || undefined
        saved = withoutRewindPoints(history)
      }
    }
    if (meta.imported && !meta.sdkSessionId && saved.length && inc.switchedFrom && ENGINES.concat('claude').includes(inc.switchedFrom)) meta.switchedFrom = inc.switchedFrom
    const wanted = new Set(referencedImages(saved).map((r) => r.id))
    for (const [imgId, b64] of Object.entries(incoming.images ?? {})) {
      if (!wanted.has(imgId) || typeof b64 !== 'string' || this.store.hasImage(id, imgId)) continue
      this.store.saveImage(id, imgId, Buffer.from(b64, 'base64'))
    }
    this.sessions.applySynced(meta, saved, artifacts)
    this.hashes.delete(id)
    return { id, fp: this.fingerprint(id), updatedAt: meta.updatedAt, title: meta.title }
  }

  /** Keep a version of a chat as a chat of its own (a copy kept when both sides changed it). */
  keepCopy(chat: SyncChat, title: string): SyncHead {
    const id = randomUUID()
    return this.write({ ...chat, meta: { ...chat.meta, id, sdkSessionId: undefined } }, undefined, id, title)
  }

  remove(id: string): void {
    this.sessions.deleteSynced(id)
    this.hashes.delete(id)
  }
}

/** Your server, as the desktop app reaches it. */
export interface SyncRemote {
  heads(): Promise<SyncHeadsReply>
  get(id: string): Promise<{ chat: SyncChat; fp: string }>
  /** `base`: the server's fingerprint this change was made on (none for a chat the server doesn't have) */
  put(id: string, chat: SyncChat, base?: string): Promise<{ head: SyncHead } | { conflict: true }>
  remove(id: string, base: string): Promise<{ ok: true } | { conflict: true }>
}

/** What the desktop app remembers between syncs. */
export interface SyncMemory {
  pairs: Record<string, SyncPair>
  /** chats deleted here since the last sync: chat id → when */
  deleted: Record<string, number>
}

/** One sync pass: the desktop app's chats against the server's. */
export async function runSync(side: ChatSyncSide, remote: SyncRemote, mem: SyncMemory, save: (m: SyncMemory) => void, label = { here: 'this computer', there: 'server' }): Promise<SyncResult & { errors: string[] }> {
  const r: SyncResult & { errors: string[] } = { pushed: 0, pulled: 0, deleted: 0, conflicts: 0, waiting: 0, errors: [] }
  const reply = await remote.heads()
  const local = side.heads()
  const busy = new Set(local.filter((h) => side.isBusy(h.id)).map((h) => h.id))
  r.waiting += busy.size
  const remoteFp = new Map(reply.heads.map((h) => [h.id, h.fp]))
  const pairs = { ...mem.pairs }
  const deleted = { ...mem.deleted }
  const commit = (): void => save({ pairs, deleted })
  const push = async (id: string): Promise<boolean> => {
    const chat = side.read(id)
    if (!chat) return false
    const out = await remote.put(id, chat, remoteFp.get(id))
    if ('conflict' in out) {
      r.waiting++
      return false
    }
    pairs[id] = { local: side.fingerprint(id), remote: out.head.fp }
    delete deleted[id]
    r.pushed++
    return true
  }
  for (const a of planSync(local, reply.heads, reply.deleted, deleted, pairs, busy)) {
    try {
      switch (a.kind) {
        case 'push':
          await push(a.id)
          break
        case 'pull': {
          const { chat, fp } = await remote.get(a.id)
          if (side.isBusy(a.id)) {
            r.waiting++
            break
          }
          const head = side.write(chat)
          pairs[a.id] = { local: head.fp, remote: fp }
          delete deleted[a.id]
          r.pulled++
          break
        }
        case 'both': {
          const { chat: theirs, fp } = await remote.get(a.id)
          const mine = side.read(a.id)
          if (!mine) break
          if (sameContent(mine, theirs)) {
            // same messages: only details (a title, a pin) may differ; the newer details win
            if (theirs.meta.updatedAt > mine.meta.updatedAt && JSON.stringify([theirs.meta.title, theirs.meta.pinned]) !== JSON.stringify([mine.meta.title, mine.meta.pinned])) {
              const head = side.write(theirs)
              pairs[a.id] = { local: head.fp, remote: fp }
            } else {
              remoteFp.set(a.id, fp)
              if (!(await push(a.id))) break
              r.pushed--
            }
            break
          }
          // both changed: the newer one keeps the chat, the other is kept as a copy (on both sides, next sync)
          r.conflicts++
          if ((theirs.meta.updatedAt ?? 0) >= (mine.meta.updatedAt ?? 0)) {
            side.keepCopy(mine, `${mine.meta.title} (${label.here}'s copy)`)
            const head = side.write(theirs)
            pairs[a.id] = { local: head.fp, remote: fp }
            r.pulled++
          } else {
            side.keepCopy(theirs, `${theirs.meta.title} (${label.there}'s copy)`)
            remoteFp.set(a.id, fp)
            await push(a.id)
          }
          break
        }
        case 'delete-local':
          side.remove(a.id)
          delete pairs[a.id]
          r.deleted++
          break
        case 'delete-remote': {
          const out = await remote.remove(a.id, remoteFp.get(a.id) ?? '')
          if ('conflict' in out) {
            r.waiting++
            break
          }
          delete pairs[a.id]
          delete deleted[a.id]
          r.deleted++
          break
        }
        case 'forget':
          delete pairs[a.id]
          delete deleted[a.id]
          break
      }
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e)
      if (/replying/i.test(text)) r.waiting++
      else r.errors.push(text)
    }
    commit()
  }
  // chats Claude is replying in here: what's there so far goes to the server as it streams in (when the
  // server's copy hasn't changed since; the finished reply follows with the next pass)
  const goneRemote = new Set(reply.deleted.map((t) => t.id))
  for (const h of local) {
    if (!busy.has(h.id)) continue
    const st = pairs[h.id]
    const theirs = remoteFp.get(h.id)
    const fresh = st ? h.fp !== st.local && theirs === st.remote : theirs === undefined && !goneRemote.has(h.id)
    if (!fresh) continue
    try {
      if (await push(h.id)) {
        r.pushed--
        r.waiting--
        r.live = (r.live ?? 0) + 1
      } else r.waiting--
    } catch (e) {
      r.errors.push(e instanceof Error ? e.message : String(e))
    }
    commit()
  }
  commit()
  return r
}
