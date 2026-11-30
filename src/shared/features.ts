// Features an admin can switch on or off for each role, person and device (browser version, Admin →
// Features). The server checks every call against what's on for the caller, and the app hides what's
// off. The desktop app has no accounts, so everything is on there.
import type { GuardMode } from './guard'

export type FeatureKey =
  | 'voice'
  | 'voiceGemini'
  | 'voiceGroq'
  | 'queue'
  | 'scheduled'
  | 'retryVariants'
  | 'research'
  | 'temporaryChat'
  | 'projects'
  | 'memory'
  | 'artifacts'
  | 'chatSearch'
  | 'design'
  | 'otherEngines'
  | 'export'
  | 'sharing'
  | 'connectors'
  | 'chrome'
  | 'computerUse'
  | 'obsidian'
  | 'terminal'
  | 'fullAccess'

export type FeatureGroup = 'chat' | 'content' | 'tools' | 'safety'

export interface FeatureInfo {
  key: FeatureKey
  label: string
  /** what switching it off stops, in a few words */
  hint: string
  group: FeatureGroup
}

export const FEATURE_GROUPS: { id: FeatureGroup; label: string }[] = [
  { id: 'chat', label: 'Chatting' },
  { id: 'content', label: 'Projects, memory and what Claude makes' },
  { id: 'tools', label: 'Tools Claude can use' },
  { id: 'safety', label: 'Safety' }
]

/** Every feature, in the order the admin page lists them. */
export const FEATURES: FeatureInfo[] = [
  { key: 'voice', label: 'Voice typing and read-aloud', hint: 'The mic button in the reply box, and reading replies aloud', group: 'chat' },
  { key: 'voiceGemini', label: 'Voice typing with Gemini', hint: 'Picking Gemini to write out speech: the recording goes to Google', group: 'chat' },
  { key: 'voiceGroq', label: 'Voice typing with Groq', hint: 'Picking Groq (Whisper large) to write out speech: the recording goes to Groq', group: 'chat' },
  { key: 'queue', label: 'Type while Claude works', hint: 'Sending the next message before the reply finishes (it waits its turn)', group: 'chat' },
  { key: 'retryVariants', label: 'Keep earlier replies on retry', hint: 'Retry keeps the old reply, with a 1/2 switcher to go back to it', group: 'chat' },
  { key: 'temporaryChat', label: 'Temporary chats', hint: 'Chats that aren’t saved and don’t touch memory', group: 'chat' },
  { key: 'research', label: 'Research mode', hint: 'Long, many-source searches that end in a cited report', group: 'chat' },
  { key: 'scheduled', label: 'Scheduled tasks', hint: 'Running a prompt at set times, with a notification', group: 'chat' },
  { key: 'otherEngines', label: 'DeepSeek and OpenCode', hint: 'Switching a chat to another harness', group: 'chat' },
  { key: 'projects', label: 'Projects', hint: 'Making, opening and changing projects', group: 'content' },
  { key: 'memory', label: 'Memory', hint: 'Claude remembering facts across chats, and the Memory page', group: 'content' },
  { key: 'artifacts', label: 'Artifacts', hint: 'Pages, apps, diagrams and documents in the side panel', group: 'content' },
  { key: 'design', label: 'Design', hint: 'The Design page and its canvas chats', group: 'content' },
  { key: 'chatSearch', label: 'Searching earlier chats', hint: 'Claude searching and reading your other chats', group: 'content' },
  { key: 'export', label: 'Export', hint: 'Downloading chats, projects and memory', group: 'content' },
  { key: 'sharing', label: 'Sharing chats', hint: 'Sharing a chat with someone, or as a read-only link', group: 'content' },
  { key: 'connectors', label: 'Connectors (MCP)', hint: 'The MCP servers set up in Settings → Connectors', group: 'tools' },
  { key: 'chrome', label: 'Chrome control', hint: 'Claude driving Chrome through the Claude in Chrome extension', group: 'tools' },
  { key: 'computerUse', label: 'Computer use', hint: 'Screenshots, mouse and keyboard on the server’s screen', group: 'tools' },
  { key: 'obsidian', label: 'Obsidian vault', hint: 'Searching, writing and syncing the linked vault', group: 'tools' },
  { key: 'terminal', label: 'Terminal', hint: 'A shell on the server under the chat (admins only)', group: 'tools' },
  { key: 'fullAccess', label: 'Full access and Auto modes', hint: 'Letting Claude work without asking first', group: 'safety' }
]

export const FEATURE_KEYS: FeatureKey[] = FEATURES.map((f) => f.key)

export type FeatureMap = Record<FeatureKey, boolean>

/**
 * The command guard for someone: '' follows Settings → Safety, the others replace its mode for them
 * (an admin can make it stricter for one person or device, or switch it off for their own).
 */
export type GuardOverride = '' | GuardMode

export const GUARD_CHOICES: { value: GuardOverride; label: string }[] = [
  { value: '', label: 'As in Settings → Safety' },
  { value: 'ask', label: 'Ask first' },
  { value: 'block', label: 'Block' },
  { value: 'off', label: 'Off (full control)' }
]

/** What's on for the person and device using the app right now. */
export interface FeatureAccess {
  features: FeatureMap
  guard: GuardOverride
}

export function allOn(): FeatureMap {
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, true])) as FeatureMap
}

/** The desktop app, and the browser version before it hears from the server. */
export const ALL_FEATURES: FeatureAccess = { features: allOn(), guard: '' }

export function featureLabel(key: FeatureKey): string {
  return FEATURES.find((f) => f.key === key)?.label ?? key
}
