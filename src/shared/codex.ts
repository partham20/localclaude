// Coding-agent extras that Codex has, each one switched on or off in Settings → Coding agent (by each
// person for themselves in the browser version) and by an admin in Admin → Features.
import type { FeatureKey, FeatureMap } from './features'
import type { AppSettings } from './types'

export type CodexKey = 'attempts' | 'pullRequests' | 'codeReview' | 'sandbox' | 'agentsMd' | 'followUps' | 'appPreview'

export type CodexSettings = Partial<Record<CodexKey, boolean>>

export interface CodexInfo {
  key: CodexKey & FeatureKey
  label: string
  /** what it does, for Settings */
  hint: string
  /** on unless you switch it off */
  default: boolean
}

export const CODEX_FEATURES: CodexInfo[] = [
  {
    key: 'attempts',
    label: 'Several tries at once',
    hint: 'A new chat in a git folder can run the same ask 2 to 4 times, each in its own worktree, so you keep the best one',
    default: true
  },
  {
    key: 'pullRequests',
    label: 'Pull requests from a chat',
    hint: 'Buttons to commit, push and open a pull request for the chat’s branch, and to fix its review comments (needs the GitHub CLI, gh)',
    default: true
  },
  { key: 'codeReview', label: 'Review button', hint: 'Claude reviews the changes in the chat’s folder for bugs before you commit or merge, without editing', default: true },
  {
    key: 'sandbox',
    label: 'Sandbox for Claude Code',
    hint: 'Claude’s shell commands run in an OS sandbox: writes only in the chat’s folders, network only where allowed. macOS and Linux (Linux needs bubblewrap)',
    default: false
  },
  { key: 'agentsMd', label: 'Read AGENTS.md', hint: 'Claude Code chats follow the folder’s AGENTS.md, the instructions file Codex and other agents use', default: true },
  {
    key: 'followUps',
    label: 'Follow-ups and scheduled chats',
    hint: 'Claude can schedule its own follow-up in a chat, and a scheduled task can carry on in the same chat each run',
    default: true
  },
  { key: 'appPreview', label: 'Comment on your running app', hint: 'Open your local app beside the chat, click any part of it and leave Claude a note about it (desktop app)', default: true }
]

/** Whether a coding-agent extra is on: your setting, and the admin's (browser version) when given. */
export function codexOn(s: Pick<AppSettings, 'codex'> | null | undefined, key: CodexKey, can?: Partial<FeatureMap>): boolean {
  if (can && can[key] === false) return false
  const v = s?.codex?.[key]
  return typeof v === 'boolean' ? v : (CODEX_FEATURES.find((f) => f.key === key)?.default ?? false)
}
