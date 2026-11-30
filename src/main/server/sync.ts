// Sync keys (how the desktop app signs in to sync chats with this server) and the server's record of
// deleted chats, so a chat deleted here is deleted on the desktop too. A key is shown once when it's
// made; only its sha256 hash is kept, in web/sync-keys.json.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { SyncTombstone } from '../../shared/sync'

export interface SyncKey {
  id: string
  userId: string
  /** what the person called it, e.g. "Work laptop" */
  name: string
  hash: string
  createdAt: number
  lastUsedAt?: number
}

/** How long the server remembers a deleted chat (a desktop that syncs later than this keeps it). */
export const TOMBSTONE_DAYS = 90
const MAX_KEYS = 20

const hashOf = (key: string): string => createHash('sha256').update(key).digest('hex')

function readJson<T>(file: string, fallback: T): T {
  if (!existsSync(file)) return fallback
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

function writeJson(file: string, value: unknown): void {
  const tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 })
  renameSync(tmp, file)
}

/**
 * Keys that sign a program in as someone: sync keys (lcs_, the desktop app syncing chats) and app keys
 * (lca_, the VS Code extension and the command line, which use the account like the browser does).
 */
export class SyncKeys {
  private keys: SyncKey[]

  constructor(
    private file: string,
    private prefix: 'lcs_' | 'lca_' = 'lcs_',
    private kind = 'sync'
  ) {
    const v = readJson<SyncKey[]>(file, [])
    this.keys = Array.isArray(v) ? v.filter((k) => k && typeof k.hash === 'string' && typeof k.userId === 'string') : []
  }

  /** A new key for someone: the key itself is only returned here. */
  create(userId: string, name: string): { key: string; row: SyncKey } {
    const mine = this.keys.filter((k) => k.userId === userId)
    if (mine.length >= MAX_KEYS) throw new Error(`You have ${MAX_KEYS} ${this.kind} keys. Revoke one you don't use first.`)
    const key = this.prefix + randomBytes(32).toString('base64url')
    const row: SyncKey = { id: randomUUID(), userId, name: name.trim().slice(0, 60) || (this.prefix === 'lca_' ? 'App' : 'Desktop app'), hash: hashOf(key), createdAt: Date.now() }
    this.keys.push(row)
    this.save()
    return { key, row }
  }

  /** The key's record, if it's one of ours (and notes when it was used, at most once a minute). */
  find(key: string): SyncKey | undefined {
    if (!key.startsWith(this.prefix) || !/^[A-Za-z0-9_-]{40,60}$/.test(key.slice(4))) return undefined
    const h = hashOf(key)
    const row = this.keys.find((k) => k.hash === h)
    if (row && (!row.lastUsedAt || Date.now() - row.lastUsedAt > 60_000)) {
      row.lastUsedAt = Date.now()
      this.save()
    }
    return row
  }

  /** a key's record by its id (to name it in the audit log) */
  byId(id: string): Omit<SyncKey, 'hash'> | undefined {
    const row = this.keys.find((k) => k.id === id)
    if (!row) return undefined
    const { hash: _h, ...k } = row
    return k
  }

  list(userId: string): Omit<SyncKey, 'hash'>[] {
    return this.keys.filter((k) => k.userId === userId).map(({ hash: _h, ...k }) => k)
  }

  revoke(userId: string, id: string): SyncKey | undefined {
    const row = this.keys.find((k) => k.id === id && k.userId === userId)
    if (!row) return undefined
    this.keys = this.keys.filter((k) => k !== row)
    this.save()
    return row
  }

  forgetUser(userId: string): void {
    const before = this.keys.length
    this.keys = this.keys.filter((k) => k.userId !== userId)
    if (this.keys.length !== before) this.save()
  }

  private save(): void {
    writeJson(this.file, this.keys)
  }
}

/** Chats deleted on the server, by whose they were. */
export class SyncTombstones {
  private map: Record<string, { userId: string; at: number }>

  constructor(private file: string) {
    const v = readJson<Record<string, { userId: string; at: number }>>(file, {})
    this.map = v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  }

  add(chatId: string, userId: string, at = Date.now()): void {
    this.map[chatId] = { userId, at }
    this.prune()
    this.save()
  }

  clear(chatId: string): void {
    if (!Object.hasOwn(this.map, chatId)) return
    delete this.map[chatId]
    this.save()
  }

  list(userId: string): SyncTombstone[] {
    const from = Date.now() - TOMBSTONE_DAYS * 86_400_000
    return Object.entries(this.map)
      .filter(([, t]) => t.userId === userId && t.at >= from)
      .map(([id, t]) => ({ id, at: t.at }))
  }

  forgetUser(userId: string): void {
    let changed = false
    for (const [k, v] of Object.entries(this.map))
      if (v.userId === userId) {
        delete this.map[k]
        changed = true
      }
    if (changed) this.save()
  }

  private prune(): void {
    const from = Date.now() - TOMBSTONE_DAYS * 86_400_000
    for (const [k, v] of Object.entries(this.map)) if (v.at < from) delete this.map[k]
  }

  private save(): void {
    writeJson(this.file, this.map)
  }
}
