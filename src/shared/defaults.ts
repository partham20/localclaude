import type { AppSettings } from './types'

/** The newest one-time default change; settings saved before it get it once (upgradeDefaults). */
export const DEFAULTS_VERSION = 1

/**
 * One-time move of an existing install to Photon's current defaults.
 *
 * Version 1 (Photon 1.21): new chats run on Claude Code with Sonnet at medium effort, for everyone. Installs
 * that had OpenCode (or another harness) as the default for new chats move to Claude, and the default model
 * and effort become Sonnet and medium. Each chat can still switch harness, model (Opus included) and effort.
 *
 * It waits until Claude can actually run here (`claudeReady`): an install that only uses OpenCode or DeepSeek
 * without a Claude sign-in keeps its harness, and gets the move the first time it starts signed in to Claude.
 * Returns the settings to save, or null when there is nothing to do yet.
 */
export function upgradeDefaults(s: Pick<AppSettings, 'defaultsVersion'>, claudeReady: boolean): Partial<AppSettings> | null {
  if ((s.defaultsVersion ?? 0) >= DEFAULTS_VERSION || !claudeReady) return null
  return { defaultsVersion: DEFAULTS_VERSION, defaultEngine: 'claude', defaultModel: 'sonnet', effort: 'medium' }
}
