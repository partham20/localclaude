// Who started each chat in the browser version. Chats started before accounts existed, or from the
// desktop side (imports, Remote Control), have no owner: they belong to the admins' and members'
// shared space and guests never see them.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

export class ChatOwners {
  private map: Record<string, string> = {}
  private timer: NodeJS.Timeout | null = null

  constructor(private file: string) {
    if (existsSync(file)) {
      try {
        this.map = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
      } catch {
        this.map = {}
      }
    }
  }

  owner(chatId: string): string | undefined {
    return Object.hasOwn(this.map, chatId) ? this.map[chatId] : undefined
  }

  set(chatId: string, userId: string): void {
    this.map[chatId] = userId
    this.save()
  }

  forget(chatId: string): void {
    if (!Object.hasOwn(this.map, chatId)) return
    delete this.map[chatId]
    this.save()
  }

  /** Chats of a user who was removed go to the shared space. */
  forgetUser(userId: string): void {
    let changed = false
    for (const [k, v] of Object.entries(this.map))
      if (v === userId) {
        delete this.map[k]
        changed = true
      }
    if (changed) this.save()
  }

  chatsOf(userId: string): string[] {
    return Object.entries(this.map)
      .filter(([, v]) => v === userId)
      .map(([k]) => k)
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.map), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  private save(): void {
    if (this.timer) return
    this.timer = setTimeout(() => this.flush(), 200)
  }
}
