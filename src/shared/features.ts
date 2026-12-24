// Features an admin can switch on or off for each role, person and device (browser version, Admin →
// Features). The server checks every call against what's on for the caller, and the app hides what's
// off. The desktop app has no accounts, so everything is on there.
import type { GuardMode } from './guard'
import { VS_FEATURES, type VsKey } from './vscode'

export type FeatureKey =
  | 'voice'
  | 'voiceGemini'
  | 'voiceGroq'
  | 'voiceServer'
  | 'voiceChat'
  | 'voiceChatGemini'
  | 'voiceChatServer'
  | 'voiceChatByLanguage'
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
  | 'geminiEngine'
  | 'codexEngine'
  | 'companyEngine'
  | 'export'
  | 'sharing'
  | 'connectors'
  | 'ownExtensions'
  | 'webSearch'
  | 'chrome'
  | 'computerUse'
  | 'obsidian'
  | 'meaningSearch'
  | 'terminal'
  | 'fullAccess'
  | 'attempts'
  | 'pullRequests'
  | 'codeReview'
  | 'sandbox'
  | 'agentsMd'
  | 'followUps'
  | 'appPreview'
  | 'appUpdates'
  | VsKey

export type FeatureGroup = 'chat' | 'content' | 'tools' | 'agent' | 'vscode' | 'app' | 'safety'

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
  { id: 'agent', label: 'Coding agent' },
  { id: 'vscode', label: 'Photon in VS Code' },
  { id: 'app', label: 'Desktop app' },
  { id: 'safety', label: 'Safety' }
]

/** Every feature, in the order the admin page lists them. */
export const FEATURES: FeatureInfo[] = [
  { key: 'voice', label: 'Voice typing and read-aloud', hint: 'The mic button in the reply box, and reading replies aloud', group: 'chat' },
  { key: 'voiceGemini', label: 'Voice typing with Gemini', hint: 'Picking Gemini to write out speech: the recording goes to Google', group: 'chat' },
  { key: 'voiceGroq', label: 'Voice typing with Groq', hint: 'Picking Groq (Whisper large) to write out speech: the recording goes to Groq', group: 'chat' },
  { key: 'voiceServer', label: 'Voice typing with our own Whisper server', hint: 'Picking the Whisper server the admin set up (like large-v3 on a GPU computer): the recording goes to that computer', group: 'chat' },
  { key: 'voiceChat', label: 'Voice chat', hint: 'Hands-free spoken conversation: talk, hear the reply, talk again (each person also switches it on in Settings)', group: 'chat' },
  { key: 'voiceChatGemini', label: 'Voice chat replies read by Gemini', hint: 'Picking Gemini to read replies aloud: the reply’s text goes to Google', group: 'chat' },
  {
    key: 'voiceChatServer',
    label: 'Replies read by our own speech server',
    hint: 'Picking the speech server the admin set up (natural English, Tamil and Malayalam voices on a GPU computer) for voice chat and read-aloud: the reply’s text goes to that computer',
    group: 'chat'
  },
  {
    key: 'voiceChatByLanguage',
    label: 'A reply voice for each language',
    hint: 'Picking a different voice for English, Tamil or Malayalam sentences (each person picks in Settings; only voices they may already use)',
    group: 'chat'
  },
  { key: 'queue', label: 'Type while Claude works', hint: 'Sending the next message before the reply finishes (it waits its turn)', group: 'chat' },
  { key: 'retryVariants', label: 'Keep earlier replies on retry', hint: 'Retry keeps the old reply, with a 1/2 switcher to go back to it', group: 'chat' },
  { key: 'temporaryChat', label: 'Temporary chats', hint: 'Chats that aren’t saved and don’t touch memory', group: 'chat' },
  { key: 'research', label: 'Research mode', hint: 'Long, many-source searches that end in a cited report', group: 'chat' },
  { key: 'scheduled', label: 'Scheduled tasks', hint: 'Running a prompt at set times, with a notification', group: 'chat' },
  { key: 'otherEngines', label: 'DeepSeek and OpenCode', hint: 'Switching a chat to DeepSeek Harness or OpenCode', group: 'chat' },
  { key: 'geminiEngine', label: 'Gemini CLI', hint: 'Switching a chat to Gemini CLI', group: 'chat' },
  { key: 'codexEngine', label: 'Codex', hint: 'Switching a chat to Codex', group: 'chat' },
  {
    key: 'companyEngine',
    label: 'Company model',
    hint: 'Switching a chat to the company’s own model server (each person with their own API key; the admin sets it up in Settings → Company model)',
    group: 'chat'
  },
  { key: 'projects', label: 'Projects', hint: 'Making, opening and changing projects', group: 'content' },
  { key: 'memory', label: 'Memory', hint: 'Claude remembering facts across chats, and the Memory page', group: 'content' },
  { key: 'artifacts', label: 'Artifacts', hint: 'Pages, apps, diagrams and documents in the side panel', group: 'content' },
  { key: 'design', label: 'Design', hint: 'The Design page and its canvas chats', group: 'content' },
  { key: 'chatSearch', label: 'Searching earlier chats', hint: 'Claude searching and reading your other chats', group: 'content' },
  { key: 'export', label: 'Export', hint: 'Downloading chats, projects and memory', group: 'content' },
  { key: 'sharing', label: 'Sharing chats', hint: 'Sharing a chat with someone, or as a read-only link', group: 'content' },
  { key: 'connectors', label: 'Connectors (MCP)', hint: 'The MCP servers set up in Settings → Connectors', group: 'tools' },
  {
    key: 'ownExtensions',
    label: 'Adding own skills, plugins and connectors',
    hint: 'Each person adding skills, connectors and plugins that only they see and only their own chats use (local-command connectors and plugins need Separate Linux users). Off unless you turn it on',
    group: 'tools'
  },
  { key: 'webSearch', label: 'Web search', hint: 'Claude searching the web and reading web pages (each person can also turn it off in Settings → Claude)', group: 'tools' },
  { key: 'chrome', label: 'Chrome control', hint: 'Claude driving Chrome through the Claude in Chrome extension', group: 'tools' },
  { key: 'computerUse', label: 'Computer use', hint: 'Screenshots, mouse and keyboard on the server’s screen', group: 'tools' },
  { key: 'obsidian', label: 'Obsidian vault', hint: 'Searching, writing and syncing the linked vault', group: 'tools' },
  {
    key: 'meaningSearch',
    label: 'Search knowledge by meaning',
    hint: 'Searches of project files, linked folders and the vault also finding passages by meaning, not only by their words (the admin also switches it on in Settings → Obsidian). Off for members and guests unless you turn it on',
    group: 'tools'
  },
  { key: 'terminal', label: 'Terminal', hint: 'A shell on the server under the chat (admins only)', group: 'tools' },
  { key: 'attempts', label: 'Several tries at once', hint: 'Running one ask 2 to 4 times in separate worktrees', group: 'agent' },
  { key: 'pullRequests', label: 'Pull requests from a chat', hint: 'Committing, pushing and opening pull requests, and fixing their review comments', group: 'agent' },
  { key: 'codeReview', label: 'Review button', hint: 'Claude reviewing the folder’s changes for bugs', group: 'agent' },
  { key: 'sandbox', label: 'Sandbox for Claude Code', hint: 'Turning on the OS sandbox for Claude’s commands', group: 'agent' },
  { key: 'agentsMd', label: 'Read AGENTS.md', hint: 'Claude Code chats following the folder’s AGENTS.md', group: 'agent' },
  { key: 'followUps', label: 'Follow-ups and scheduled chats', hint: 'Claude scheduling its own follow-ups, and scheduled tasks carrying on in one chat', group: 'agent' },
  { key: 'appPreview', label: 'Comment on your running app', hint: 'The app preview beside the chat, with notes for Claude', group: 'agent' },
  // Photon in VS Code: each person also has these in Settings → VS Code, and each VS Code in its own settings
  ...VS_FEATURES.map((f): FeatureInfo => ({ key: f.key, label: f.label, hint: f.hint + (f.default ? '' : ' (off until each person switches it on)'), group: 'vscode' })),
  {
    key: 'appUpdates',
    label: 'Updating the desktop app',
    hint: 'The Windows and Linux app downloading new versions from GitHub and offering to restart into them (each person can also turn it off in Settings)',
    group: 'app'
  },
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

/** The feature a harness needs (Claude Code needs none). */
export function engineFeature(engine: unknown): FeatureKey | null {
  if (engine === 'gemini') return 'geminiEngine'
  if (engine === 'codex') return 'codexEngine'
  if (engine === 'company') return 'companyEngine'
  return engine && engine !== 'claude' ? 'otherEngines' : null
}
