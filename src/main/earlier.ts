import type { ChatMessage } from '../shared/types'

/** The most earlier versions a message keeps (the oldest go first). */
export const MAX_EARLIER = 10

/**
 * What a retry or edit removes (your message and everything after it), as one earlier version, after
 * the versions that message already had. A version doesn't carry versions of its own first message.
 */
export function keepEarlier(tail: ChatMessage[]): ChatMessage[][] | undefined {
  if (!tail.length) return undefined
  const [first, ...rest] = tail
  const { earlier, ...plain } = first
  return [...(earlier ?? []), [plain, ...rest]].slice(-MAX_EARLIER)
}
