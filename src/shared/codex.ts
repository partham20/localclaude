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

/** What the Review button asks: a read-only review of the folder's changes, like Codex's /review. */
export const REVIEW_PROMPT = `Review the changes in this folder for bugs before I commit or merge them. Don't edit any files.

1. Look at what's changed: \`git status\`, \`git diff\` and \`git diff --staged\`. If nothing is uncommitted, review this branch against the branch it came from (\`git merge-base\` with main or master, then \`git diff\` from there).
2. Read the code around each change, so you judge it in context.
3. Report only real problems: bugs, wrong behavior, crashes, security holes, data loss and missed edge cases. Skip style nits.

For each problem give the file and line, what goes wrong and when, and how to fix it, most serious first. If you find nothing worth fixing, say so in one line.`

/** What "Open pull request" asks: commit, push and open a pull request with the GitHub CLI. */
export const PULL_REQUEST_PROMPT = `Open a pull request for the work in this folder.

1. Check \`git status\` and the current branch. If it's the default branch (main or master), create a new branch with a short name that says what the change does.
2. Commit the changes that belong to this work, with a clear message. Leave out files that don't belong (build output, secrets, local settings) and tell me which.
3. Push the branch and open the pull request with the GitHub CLI: \`gh pr create\`. Give it a title and a short description of what changed and why, and follow the repository's pull request template if it has one. If a pull request for this branch is already open, push to it instead.
4. Give me the pull request's link.

If \`gh\` isn't installed or isn't signed in, stop and tell me how to set it up (\`gh auth login\`).`

/** What "Fix review comments" asks: read the open pull request's review comments and fix them. */
export const FIX_REVIEW_PROMPT = `Fix the review comments on this branch's pull request.

1. Find the open pull request for the current branch with the GitHub CLI (\`gh pr view --json number,url,reviews,comments\`) and read every review comment, the inline ones too (\`gh api repos/{owner}/{repo}/pulls/{number}/comments\`).
2. Fix each comment that asks for a change. If you disagree with one, or it's unclear, leave it and tell me why.
3. Run the project's tests or checks if it has them, commit the fixes and push to the same branch.
4. Tell me what you fixed and what you left, one line per comment.

If there's no open pull request for this branch, or \`gh\` isn't set up, tell me and stop.`
