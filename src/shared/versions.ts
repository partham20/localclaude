// Earlier versions of an exchange, kept when you retry or edit a message.
import type { ChatMessage } from './types'

/**
 * The chat as shown: your messages with earlier versions (kept on retry) show the one you picked,
 * and an earlier version replaces everything after it. `versions` maps each shown message that has
 * versions to the live message that keeps them.
 */
export function viewVersions(
  history: ChatMessage[],
  shown: Record<string, number>
): { display: ChatMessage[]; versions: Map<string, { live: string; index: number; count: number }>; olderShown: boolean } {
  const versions = new Map<string, { live: string; index: number; count: number }>()
  for (let i = 0; i < history.length; i++) {
    const m = history[i]
    if (m.role !== 'user' || !m.earlier?.length) continue
    const count = m.earlier.length + 1
    const index = Math.max(0, Math.min(shown[m.id] ?? count - 1, count - 1))
    if (index < count - 1 && m.earlier[index].length) {
      const old = m.earlier[index]
      versions.set(old[0].id, { live: m.id, index, count })
      return { display: [...history.slice(0, i), ...old], versions, olderShown: true }
    }
    versions.set(m.id, { live: m.id, index, count })
  }
  return { display: history, versions, olderShown: false }
}
