// Short words for what Claude did, shared by the VS Code extension and the command line (which show a
// chat without the app's own transcript view).
import type { ChatMessage } from './types'

/** "Edit(src/app.ts)", "Bash(npm test)": a tool call in one line, Claude Code style. */
export function toolSummary(name: string, input: unknown, max = 80): string {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const pick = (...keys: string[]): string => {
    for (const k of keys) if (typeof i[k] === 'string' && i[k]) return String(i[k])
    return ''
  }
  let arg = pick('file_path', 'filePath', 'notebook_path', 'path', 'command', 'pattern', 'url', 'query', 'description', 'prompt', 'title')
  arg = arg.replace(/\s+/g, ' ').trim()
  if (arg.length > max) arg = arg.slice(0, max - 1) + '…'
  const short = name.replace(/^mcp__([^_]+(?:_[^_]+)*)__/, '$1: ')
  return arg ? `${short}(${arg})` : short
}

/** The plain text of a message (its text parts). */
export function messageText(m: ChatMessage): string {
  return m.parts
    .filter((p) => p.kind === 'text')
    .map((p) => (p as { text: string }).text)
    .join('')
}

/** A tool's result shortened for a one-line preview. */
export function resultPreview(result: string | undefined, max = 120): string {
  const s = (result ?? '').replace(/\s+/g, ' ').trim()
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}
