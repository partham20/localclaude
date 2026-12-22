// Claude Code, the engine behind Claude chats. Photon ships with the version its Agent SDK bundles (the
// one it was tested with). A newer one can be installed from npm into Photon's own folder with one click,
// and you can go back to the bundled one any time, like Gemini CLI and Codex. Shared by both sides.

export const CLAUDE_SDK_PKG = '@anthropic-ai/claude-agent-sdk'

export interface ClaudeCodeStatus {
  /** the Claude Code that came with Photon */
  bundled?: string
  /** a newer one Photon installed into its own folder, if any */
  installed?: string
  /** which one chats use now */
  using: 'bundled' | 'installed'
  /** its version */
  version?: string
  /** the newest Claude Code on npm, when it was looked up (Settings → updates on) */
  latest?: string
  /** the Agent SDK version that carries `latest` (what Photon installs) */
  latestSdk?: string
  /** a newer Claude Code than the one in use is out */
  updateAvailable: boolean
  /** npm is there, so Photon can install it */
  canInstall: boolean
  installing: boolean
}

export interface ClaudeCodeInstallEvent {
  type: 'output' | 'done'
  text?: string
  ok?: boolean
  error?: string
  version?: string
}

/** Claude Code's version from the Agent SDK's package.json ("claudeCodeVersion"), or one worked out from the SDK's (0.3.354 → 2.1.354). */
export function claudeCodeVersionOf(pkg: { version?: string; claudeCodeVersion?: string } | undefined): string | undefined {
  if (!pkg) return undefined
  if (typeof pkg.claudeCodeVersion === 'string' && pkg.claudeCodeVersion) return pkg.claudeCodeVersion
  const m = /^0\.(\d+)\.(\d+)$/.exec(pkg.version ?? '')
  return m && m[1] === '3' ? `2.1.${m[2]}` : undefined
}

/** A version npm will take for the SDK: 'latest' or a plain x.y.z. */
export function cleanSdkVersion(v: string | undefined): string | null {
  if (!v || v === 'latest') return 'latest'
  return /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(v) ? v : null
}
