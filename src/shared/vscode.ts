// Photon in VS Code: the switches for what the extension shows and does. One list, used in three places:
// Admin → Features (per role, person and device), Settings → VS Code (each person's own, on every
// computer), and VS Code's own settings (photon.features, that VS Code only). An admin's "off" always
// wins; then what this VS Code says; then the person's own setting; then the starting value.
import type { FeatureKey, FeatureMap } from './features'

export type VsKey =
  | 'vsNewLook'
  | 'vsGroups'
  | 'vsArchive'
  | 'vsUnread'
  | 'vsUsage'
  | 'vsPinnedPrompt'
  | 'vsMessageTools'
  | 'vsContext'
  | 'vsSendNow'
  | 'vsFocusView'
  | 'vsMoveAround'
  | 'vsSuggest'
  | 'vsNotify'
  | 'vsFork'
  | 'vsEffort'
  | 'vsBackground'
  | 'vsRewind'
  | 'vsReview'
  | 'vsEditorActions'
  | 'vsMentions'

export interface VsInfo {
  key: VsKey & FeatureKey
  label: string
  /** what it does, for Settings and the admin page */
  hint: string
  /** on unless you switch it off */
  default: boolean
  /** it needs this Photon's server to know about it (1.35.0 or newer) */
  server?: boolean
}

export const VS_FEATURES: VsInfo[] = [
  { key: 'vsNewLook', label: 'New Look', hint: 'The new chat panel and the Chats list. Off brings back the earlier design', default: true },
  { key: 'vsGroups', label: 'Chat groups', hint: 'Your own groups in the Chats list. They don’t change a chat’s project or instructions', default: true, server: true },
  { key: 'vsArchive', label: 'Archive', hint: 'Putting chats away at the bottom of the list, by hand or by themselves after some days without activity', default: true, server: true },
  { key: 'vsUnread', label: 'Unread marks', hint: 'A mark on chats that finished and that you haven’t opened yet, on every device', default: true, server: true },
  { key: 'vsUsage', label: 'Plan usage bar', hint: 'How much of the Claude plan’s 5-hour limit is used, under the Chats list', default: true },
  { key: 'vsPinnedPrompt', label: 'Pinned prompt', hint: 'Your message stays at the top while you scroll through its reply', default: true },
  { key: 'vsMessageTools', label: 'Buttons under messages', hint: 'The time, Copy, Bookmark, Quote and Try again, shown when you point at a message', default: true },
  { key: 'vsContext', label: 'Context meter', hint: 'How full the chat’s context is, with a button to compact it', default: true },
  { key: 'vsSendNow', label: 'Send now', hint: 'Sending a waiting message at once: Claude stops what it’s doing and reads it', default: true, server: true },
  { key: 'vsFocusView', label: 'Focus view', hint: 'Hiding the steps so only your messages and Claude’s replies show', default: true },
  { key: 'vsMoveAround', label: 'Find and move around', hint: 'Find in the chat, and keys for the next and previous prompt or chat', default: true },
  { key: 'vsSuggest', label: 'Suggested next message', hint: 'After a reply, a likely next message you can take with Tab. Uses a little of the plan after each reply', default: false, server: true },
  { key: 'vsNotify', label: 'Notifications', hint: 'A notification in VS Code when Claude finishes or needs you in a chat you aren’t looking at', default: false },
  { key: 'vsFork', label: 'Fork a chat', hint: 'Carrying on from any point in a copy, leaving the chat as it is', default: true, server: true },
  { key: 'vsEffort', label: 'Effort per chat', hint: 'Picking how hard Claude thinks for one chat, in the model menu', default: true, server: true },
  { key: 'vsBackground', label: 'Background work', hint: 'Moving a long command to the background, and seeing what subagents and background commands are doing', default: true, server: true },
  { key: 'vsRewind', label: 'Rewind', hint: 'Going back to one of your messages: the files, the chat or both', default: true },
  { key: 'vsReview', label: 'Review changes', hint: 'Lines changed in the header, every edited file in one diff tab, and an edit as a diff before you allow it', default: true },
  { key: 'vsEditorActions', label: 'Editor buttons', hint: '“Fix with Photon” on errors and warnings, and adding folders or changed files to a message', default: true },
  { key: 'vsMentions', label: 'Type @ for files', hint: 'Finding files and folders of the chat’s folder by typing @', default: true, server: true }
]

export const VS_KEYS: VsKey[] = VS_FEATURES.map((f) => f.key)

/** Days without activity before a chat archives itself (0: never). */
export const ARCHIVE_DAYS = [0, 1, 2, 7, 14] as const
export type ArchiveDays = (typeof ARCHIVE_DAYS)[number]

/** Each person's own choices (Settings → VS Code). */
export interface VscodeSettings {
  /** a switch left out keeps its starting value */
  features?: Partial<Record<VsKey, boolean>>
  /** chats archive themselves after this many days without activity (0: never) */
  archiveAfter?: ArchiveDays
}

/** One of your own groups in the Chats list. */
export interface ChatGroup {
  id: string
  name: string
}

export const MAX_GROUPS = 50

/** Only what Photon knows, in the right shape. */
export function cleanVscode(v: unknown): VscodeSettings {
  const out: VscodeSettings = {}
  if (!v || typeof v !== 'object') return out
  const x = v as { features?: unknown; archiveAfter?: unknown }
  if (x.features && typeof x.features === 'object') {
    const f: Partial<Record<VsKey, boolean>> = {}
    for (const k of VS_KEYS) if (typeof (x.features as Record<string, unknown>)[k] === 'boolean') f[k] = (x.features as Record<string, boolean>)[k]
    out.features = f
  }
  if ((ARCHIVE_DAYS as readonly unknown[]).includes(x.archiveAfter)) out.archiveAfter = x.archiveAfter as ArchiveDays
  return out
}

export const isGroupId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{1,40}$/i.test(v)

export function cleanGroups(v: unknown): ChatGroup[] {
  const out: ChatGroup[] = []
  const seen = new Set<string>()
  for (const g of Array.isArray(v) ? v : []) {
    const x = (g ?? {}) as Partial<ChatGroup>
    const name = typeof x.name === 'string' ? x.name.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
    if (!isGroupId(x.id) || !name || seen.has(x.id)) continue
    seen.add(x.id)
    out.push({ id: x.id, name })
    if (out.length >= MAX_GROUPS) break
  }
  return out
}

/**
 * Whether a switch is on here. `can` is what the server lets you use (Admin → Features): an older Photon
 * doesn't list these switches, so what needs its server stays off and the rest works. `here` is this VS
 * Code's own setting, which wins over yours but never over the admin's.
 */
export function vsOn(key: VsKey, o: { can?: Partial<FeatureMap>; mine?: VscodeSettings; here?: Partial<Record<VsKey, boolean>> }): boolean {
  const info = VS_FEATURES.find((f) => f.key === key)
  const can = o.can?.[key]
  if (!info || can === false || (info.server && can !== true)) return false
  return o.here?.[key] ?? o.mine?.features?.[key] ?? info.default
}

/** The days after which someone's chats archive themselves (0: never). */
export function archiveDays(mine: VscodeSettings | undefined, can?: Partial<FeatureMap>): ArchiveDays {
  if (can?.vsArchive === false || mine?.features?.vsArchive === false) return 0
  return mine?.archiveAfter ?? 0
}
