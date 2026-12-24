// The Chats list's own rules (no page here, so they can be tested): what each chat's dot and line say,
// and which section it goes in.
import type { PermissionRequest, SessionMeta } from '../../../src/shared/types'
import type { ChatGroup } from '../../../src/shared/vscode'
import { took } from './message'

export interface Doing {
  permissions: PermissionRequest[]
  /** chats at work, and when that started (0: before this list opened) */
  busy: Map<string, number>
  /** unread marks are on */
  unread: boolean
}

export type Dot = 'needs' | 'working' | 'unread' | 'quiet'

export function dotOf(s: SessionMeta, d: Doing): Dot {
  if (d.permissions.some((p) => p.sessionId === s.id)) return 'needs'
  if (d.busy.has(s.id)) return 'working'
  return d.unread && s.unread ? 'unread' : 'quiet'
}

/** "Needs you: allow a command", "Working, 2m 14s" or "Done, not opened yet" */
export function stateLine(s: SessionMeta, d: Doing, now = Date.now()): string | undefined {
  switch (dotOf(s, d)) {
    case 'needs': {
      const p = d.permissions.find((x) => x.sessionId === s.id)!
      const what =
        p.toolName === 'AskUserQuestion'
          ? 'answer a question'
          : p.toolName === 'ExitPlanMode'
            ? 'look at a plan'
            : /^(Bash|PowerShell)/.test(p.toolName)
              ? 'allow a command'
              : /^(Edit|MultiEdit|Write|NotebookEdit)/.test(p.toolName)
                ? 'allow an edit'
                : `allow ${p.displayName || p.toolName.replace(/^mcp__/, '').replace(/__/g, ' ')}`
      return `Needs you: ${what}`
    }
    case 'working': {
      const from = d.busy.get(s.id)!
      return from && now - from >= 60_000 ? `Working, ${took(now - from)}` : 'Working'
    }
    case 'unread':
      return 'Done, not opened yet'
    default:
      return undefined
  }
}

export interface Section {
  id: string
  name: string
  group?: ChatGroup
  chats: SessionMeta[]
  /** chats can be dragged here */
  drop: boolean
}

function day(ts: number, now: number): string {
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const ago = today.getTime() - ts
  const one = 86400000
  return ago <= 0 ? 'Today' : ago <= one ? 'Yesterday' : ago <= 7 * one ? 'Last 7 days' : ago <= 30 * one ? 'Last 30 days' : 'Older'
}

/**
 * Pinned chats first, then your groups in your order, then the rest (by day when you have no groups), and
 * the archive last. `all`: empty groups show too (not while you search or filter).
 */
export function byGroup(list: SessionMeta[], groups: ChatGroup[], o: { archive: boolean; grouped: boolean; all: boolean }, now = Date.now()): Section[] {
  const sorted = [...list].sort((a, b) => b.updatedAt - a.updatedAt)
  const away = o.archive ? sorted.filter((s) => s.archived) : []
  const here = o.archive ? sorted.filter((s) => !s.archived) : sorted
  const out: Section[] = []
  const pinned = here.filter((s) => s.pinned)
  if (pinned.length) out.push({ id: 'pinned', name: 'Pinned', chats: pinned, drop: false })
  const rest = here.filter((s) => !s.pinned)
  const known = new Set(groups.map((g) => g.id))
  for (const g of groups) {
    const chats = rest.filter((s) => s.group === g.id)
    if (chats.length || o.all) out.push({ id: 'g:' + g.id, name: g.name, group: g, chats, drop: true })
  }
  const loose = rest.filter((s) => !s.group || !known.has(s.group))
  if (o.grouped) {
    if (loose.length) out.push({ id: 'none', name: 'No group', chats: loose, drop: true })
  } else
    for (const s of loose) {
      const name = day(s.updatedAt, now)
      const last = out[out.length - 1]
      if (last?.name === name) last.chats.push(s)
      else out.push({ id: 'd:' + name, name, chats: [s], drop: false })
    }
  if (away.length) out.push({ id: 'archived', name: 'Archived', chats: away, drop: false })
  return out
}
