import type { ChatBranch, ChatMessage } from '../shared/types'

/** The most earlier versions a message keeps (the oldest go first). */
export const MAX_EARLIER = 10

/**
 * What a retry or edit removes (your message and everything after it), as one earlier version, after
 * the versions that message already had. A version doesn't carry versions of its own first message.
 * `branch` is where that version's conversation ended, so you can carry on from it later.
 */
export function keepEarlier(tail: ChatMessage[], branch?: ChatBranch): ChatMessage[][] | undefined {
  if (!tail.length) return undefined
  const [first, ...rest] = tail
  const { earlier, ...plain } = first
  return [...(earlier ?? []), [branchOf(plain, branch), ...rest]].slice(-MAX_EARLIER)
}

/**
 * Carry on from an earlier version of one of your messages: that version becomes the chat from that
 * message on, and the one it replaces is kept as an earlier version (so it moves to the end of the list,
 * as the latest you left). Returns the new history and where the picked version's conversation ended.
 */
export function continueEarlier(
  history: ChatMessage[],
  messageId: string,
  index: number,
  current?: ChatBranch
): { history: ChatMessage[]; branch?: ChatBranch } | undefined {
  const idx = history.findIndex((m) => m.id === messageId && m.role === 'user')
  const live = history[idx]
  const picked = live?.earlier?.[index]
  if (!picked?.length) return undefined
  const { earlier, ...plain } = live
  const others = [...earlier!.filter((_, i) => i !== index), [branchOf(plain, current), ...history.slice(idx + 1)]].slice(-MAX_EARLIER)
  const [first, ...rest] = picked
  const { branch, ...first2 } = first
  return { history: [...history.slice(0, idx), { ...first2, earlier: others }, ...rest], branch }
}

function branchOf(m: ChatMessage, branch?: ChatBranch): ChatMessage {
  const { branch: _old, ...plain } = m
  return branch?.at ? { ...plain, branch } : plain
}
