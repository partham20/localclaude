// Chat sync between the desktop app and your own Photon server (the browser version).
//
// The desktop app drives it: every few minutes it asks the server for a short list of your chats (each
// with a fingerprint of what's in it), compares that with its own list and with what both sides looked
// like at the last sync, and then copies whole chats one way or the other. Each side keeps its own data
// encrypted as before; chats only travel between your desktop and your server, over HTTPS, with a sync
// key you make on the server's Account page.
import type { Artifact, ChatMessage, SessionMeta } from './types'

/** One chat in a side's list. `fp` changes whenever what's synced (messages, artifacts, title…) changes. */
export interface SyncHead {
  id: string
  fp: string
  updatedAt: number
  title: string
}

/** A chat deleted on one side, so the other side deletes it too (when it hasn't changed since). */
export interface SyncTombstone {
  id: string
  at: number
}

/** A whole chat as it travels: its details, messages, artifacts and the images its messages show. */
export interface SyncChat {
  meta: SessionMeta
  history: ChatMessage[]
  artifacts: Artifact[]
  /** image id → base64 bytes (those the messages point to; left out past a size limit) */
  images: Record<string, string>
}

/** What the server answers to the list call. */
export interface SyncHeadsReply {
  heads: SyncHead[]
  deleted: SyncTombstone[]
}

/** What both sides looked like the last time a chat was synced. */
export interface SyncPair {
  local: string
  remote: string
}

export type SyncAction =
  | { kind: 'push'; id: string }
  | { kind: 'pull'; id: string }
  /** both sides changed (or it's the first sync of a chat both sides have): compare, keep both if they differ */
  | { kind: 'both'; id: string }
  | { kind: 'delete-local'; id: string }
  | { kind: 'delete-remote'; id: string }
  /** the chat is gone on both sides: forget it */
  | { kind: 'forget'; id: string }

/**
 * What to do with each chat. Pure, so the rules are easy to test:
 * - changed on one side only: copy it to the other side
 * - changed on both sides: 'both' (the caller compares them and keeps a copy of the older one if they differ)
 * - deleted on one side and unchanged on the other since the last sync: delete it there too;
 *   changed there after the delete: it comes back (nothing is lost)
 * Chats in `busy` (Claude is replying in them) wait for the next sync.
 */
export function planSync(
  local: SyncHead[],
  remote: SyncHead[],
  remoteDeleted: SyncTombstone[],
  localDeleted: Record<string, number>,
  state: Record<string, SyncPair>,
  busy: Set<string> = new Set()
): SyncAction[] {
  const L = new Map(local.map((h) => [h.id, h]))
  const R = new Map(remote.map((h) => [h.id, h]))
  const goneRemote = new Set(remoteDeleted.map((t) => t.id))
  const ids = new Set([...L.keys(), ...R.keys(), ...Object.keys(state), ...Object.keys(localDeleted)])
  const out: SyncAction[] = []
  for (const id of ids) {
    if (busy.has(id)) continue
    const l = L.get(id)
    const r = R.get(id)
    const st = state[id]
    if (l && r) {
      if (!st) {
        out.push({ kind: 'both', id })
        continue
      }
      const lc = l.fp !== st.local
      const rc = r.fp !== st.remote
      if (lc && rc) out.push({ kind: 'both', id })
      else if (lc) out.push({ kind: 'push', id })
      else if (rc) out.push({ kind: 'pull', id })
    } else if (l) {
      if (goneRemote.has(id)) out.push(st && l.fp === st.local ? { kind: 'delete-local', id } : { kind: 'push', id })
      else out.push({ kind: 'push', id })
    } else if (r) {
      if (Object.hasOwn(localDeleted, id)) out.push(st && r.fp === st.remote ? { kind: 'delete-remote', id } : { kind: 'pull', id })
      else out.push({ kind: 'pull', id })
    } else out.push({ kind: 'forget', id })
  }
  return out
}

/** Settings → Sync, as the window shows it (the key itself never goes to the window). */
export interface SyncStatus {
  /** a server and key are saved */
  configured: boolean
  url?: string
  /** who the key belongs to on the server, from the last successful sync */
  account?: string
  running: boolean
  /** listening to the server, so changes there show up here within seconds */
  live?: boolean
  lastAt?: number
  lastError?: string
  /** what the last sync did */
  last?: SyncResult
}

export interface SyncResult {
  pushed: number
  pulled: number
  deleted: number
  /** chats changed on both sides: the older version was kept as a copy */
  conflicts: number
  /** chats skipped this time (Claude was replying, or the server was busy with them) */
  waiting: number
  /** chats Claude is replying in here, sent so far (the rest follows when the reply is done) */
  live?: number
}

/** "chat.example.com" or "https://chat.example.com/" → "https://chat.example.com"; null if it isn't an address. */
export function syncServerUrl(v: string): string | null {
  const t = v.trim()
  if (!t) return null
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    return u.origin
  } catch {
    return null
  }
}

/** A sync key as the server makes it: lcs_ and 43 base64url characters. */
export function looksLikeSyncKey(v: string): boolean {
  return /^lcs_[A-Za-z0-9_-]{40,60}$/.test(v.trim())
}
