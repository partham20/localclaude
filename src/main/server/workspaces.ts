// Private workspaces in the browser version: who owns each project, who a chat is shared with (to read,
// or to chat in), and read-only links to a chat for people without an account. Chats' owners are in
// owners.ts. Kept in the server's data folder (web/shares.json); link tokens are stored as hashes.
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

/** view: read the chat; chat: read it and send messages in it too */
export type ShareLevel = 'view' | 'chat'
/** what someone may do with a chat: theirs, or shared with them */
export type ChatAccess = 'owner' | ShareLevel

export interface ShareLink {
  id: string
  /** sha256 of the token in the link */
  hash: string
  createdBy: string
  createdAt: number
  expiresAt?: number
  views: number
  lastViewedAt?: number
}

interface ChatShares {
  people: Record<string, ShareLevel>
  links: ShareLink[]
}

interface SharesFile {
  version: 1
  chats: Record<string, ChatShares>
  /** project id -> owner's user id (projects without one belong to the first admin) */
  projects: Record<string, string>
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
const LINK_DAYS = [1, 7, 30, 0]

export class Workspaces {
  private data: SharesFile = { version: 1, chats: Object.create(null), projects: Object.create(null) }
  private timer: NodeJS.Timeout | null = null

  constructor(private file: string) {
    if (existsSync(file)) {
      try {
        const d = JSON.parse(readFileSync(file, 'utf8')) as Partial<SharesFile>
        this.data = { version: 1, chats: Object.assign(Object.create(null), d.chats), projects: Object.assign(Object.create(null), d.projects) }
      } catch {
        /* start empty */
      }
    }
  }

  private save(): void {
    if (this.timer) return
    this.timer = setTimeout(() => this.flush(), 200)
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  // ---------------------------------------------------------------- projects
  projectOwner(id: string): string | undefined {
    return Object.hasOwn(this.data.projects, id) ? this.data.projects[id] : undefined
  }

  setProjectOwner(id: string, userId: string): void {
    this.data.projects[id] = userId
    this.save()
  }

  forgetProject(id: string): void {
    delete this.data.projects[id]
    this.save()
  }

  // ---------------------------------------------------------------- sharing with people
  private entry(chatId: string, create = false): ChatShares | undefined {
    if (Object.hasOwn(this.data.chats, chatId)) return this.data.chats[chatId]
    if (!create) return undefined
    return (this.data.chats[chatId] = { people: Object.create(null), links: [] })
  }

  /** The level a chat is shared with someone at, if it is. */
  sharedLevel(chatId: string, userId: string): ShareLevel | undefined {
    const e = this.entry(chatId)
    return e && Object.hasOwn(e.people, userId) ? e.people[userId] : undefined
  }

  people(chatId: string): { userId: string; level: ShareLevel }[] {
    const e = this.entry(chatId)
    return e ? Object.entries(e.people).map(([userId, level]) => ({ userId, level })) : []
  }

  /** Share a chat with someone (or stop, with null). */
  share(chatId: string, userId: string, level: ShareLevel | null): void {
    if (level) this.entry(chatId, true)!.people[userId] = level
    else {
      const e = this.entry(chatId)
      if (!e) return
      delete e.people[userId]
      this.tidy(chatId)
    }
    this.save()
  }

  /** Chats shared with someone. */
  sharedWith(userId: string): { chatId: string; level: ShareLevel }[] {
    const out: { chatId: string; level: ShareLevel }[] = []
    for (const [chatId, e] of Object.entries(this.data.chats)) if (Object.hasOwn(e.people, userId)) out.push({ chatId, level: e.people[userId] })
    return out
  }

  // ---------------------------------------------------------------- read-only links
  links(chatId: string, now = Date.now()): ShareLink[] {
    return (this.entry(chatId)?.links ?? []).filter((l) => !l.expiresAt || l.expiresAt > now)
  }

  /** A new read-only link. `days` 0 = until revoked. The token is only returned here. */
  createLink(chatId: string, createdBy: string, days: number, now = Date.now()): { link: ShareLink; token: string } {
    if (!LINK_DAYS.includes(days)) throw new Error('That isn’t one of the choices.')
    const e = this.entry(chatId, true)!
    if (this.links(chatId, now).length >= 10) throw new Error('This chat has 10 links already. Revoke one first.')
    const token = randomBytes(24).toString('base64url')
    const link: ShareLink = { id: randomBytes(6).toString('hex'), hash: sha(token), createdBy, createdAt: now, expiresAt: days ? now + days * 86_400_000 : undefined, views: 0 }
    e.links = [...e.links.filter((l) => !l.expiresAt || l.expiresAt > now), link]
    this.save()
    return { link, token }
  }

  /** The chat a link opens, counting the view. Undefined for a revoked, expired or made-up link. */
  openLink(token: string, now = Date.now()): { chatId: string; link: ShareLink } | undefined {
    if (!token || token.length > 100) return undefined
    const h = sha(token)
    for (const [chatId, e] of Object.entries(this.data.chats)) {
      const link = e.links.find((l) => l.hash === h)
      if (!link) continue
      if (link.expiresAt && link.expiresAt <= now) return undefined
      link.views++
      link.lastViewedAt = now
      this.save()
      return { chatId, link }
    }
    return undefined
  }

  revokeLink(chatId: string, id: string): boolean {
    const e = this.entry(chatId)
    if (!e) return false
    const before = e.links.length
    e.links = e.links.filter((l) => l.id !== id)
    this.tidy(chatId)
    this.save()
    return e.links.length !== before
  }

  // ---------------------------------------------------------------- clean-up
  private tidy(chatId: string): void {
    const e = this.entry(chatId)
    if (e && !Object.keys(e.people).length && !e.links.length) delete this.data.chats[chatId]
  }

  /** A deleted chat: its shares and links go. */
  forgetChat(chatId: string): void {
    delete this.data.chats[chatId]
    this.save()
  }

  /** A removed account: chats shared with them stop being, their projects move to someone else. */
  forgetUser(userId: string, projectsTo: string): void {
    for (const id of Object.keys(this.data.chats)) {
      delete this.data.chats[id].people[userId]
      this.tidy(id)
    }
    for (const [id, owner] of Object.entries(this.data.projects)) if (owner === userId) this.data.projects[id] = projectsTo
    this.save()
  }
}
