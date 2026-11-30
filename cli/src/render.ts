// Claude's reply in a terminal, as it streams: its words as they come, each tool call on a line of its
// own ("⏺ Edit(src/app.ts)") with a short result under it, and a closing line with how long it took.
import { messageText, resultPreview, toolSummary } from '../../src/shared/clientText'
import type { AgentEvent, ChatMessage, PermissionRequest } from '../../src/shared/types'

export interface Style {
  dim(s: string): string
  red(s: string): string
  accent(s: string): string
  bold(s: string): string
}

const plain: Style = { dim: (s) => s, red: (s) => s, accent: (s) => s, bold: (s) => s }

export function ansiStyle(on: boolean): Style {
  if (!on) return plain
  const wrap = (a: string, b: string) => (s: string) => `\x1b[${a}m${s}\x1b[${b}m`
  return { dim: wrap('2', '22'), red: wrap('31', '39'), accent: wrap('38;5;173', '39'), bold: wrap('1', '22') }
}

interface Tool {
  name: string
  json: string
  input?: unknown
  shown: boolean
}

export class Renderer {
  private atLineStart = true
  private tools = new Map<string, Tool>()
  /** tool-start's partIndex → its toolUseId, per message (input deltas name only the part) */
  private parts = new Map<string, string>()
  private thinking = false

  constructor(
    private sessionId: string,
    private write: (s: string) => void,
    private style: Style = plain
  ) {}

  setSession(id: string): void {
    this.sessionId = id
    this.tools.clear()
    this.parts.clear()
  }

  private out(s: string): void {
    if (!s) return
    this.write(s)
    this.atLineStart = s.endsWith('\n')
  }

  /** start a line of its own */
  private line(s: string): void {
    if (!this.atLineStart) this.out('\n')
    this.out(s + '\n')
  }

  private showTool(id: string): void {
    const t = this.tools.get(id)
    if (!t || t.shown) return
    let input = t.input
    if (input === undefined && t.json) {
      try {
        input = JSON.parse(t.json)
      } catch {
        input = undefined
      }
    }
    t.shown = true
    this.line(`${this.style.accent('⏺')} ${this.style.bold(toolSummary(t.name, input))}`)
  }

  /** Draws one event. Returns 'done' when this chat's turn is over (with whether it failed). */
  event(e: AgentEvent): { done: true; failed: boolean } | undefined {
    if ('sessionId' in e && e.sessionId !== this.sessionId) return undefined
    switch (e.type) {
      case 'thinking-delta':
        if (!this.thinking) {
          this.thinking = true
          this.line(this.style.dim('✻ Thinking…'))
        }
        return undefined
      case 'text-delta':
        this.thinking = false
        this.out(e.text)
        return undefined
      case 'tool-start':
        this.thinking = false
        this.tools.set(e.toolUseId, { name: e.name, json: '', shown: false })
        this.parts.set(`${e.messageId}:${e.partIndex}`, e.toolUseId)
        return undefined
      case 'tool-input-delta': {
        const id = this.parts.get(`${e.messageId}:${e.partIndex}`)
        const t = id ? this.tools.get(id) : undefined
        if (t) t.json += e.json
        return undefined
      }
      case 'message-final':
        // the whole message is in: its tool calls' inputs are known now
        for (const p of e.message.parts) {
          if (p.kind !== 'tool') continue
          const t = this.tools.get(p.toolUseId) ?? { name: p.name, json: '', shown: false }
          t.input = p.input
          this.tools.set(p.toolUseId, t)
          this.showTool(p.toolUseId)
        }
        return undefined
      case 'tool-result': {
        this.showTool(e.toolUseId)
        const preview = resultPreview(e.result, 110)
        if (preview || e.isError) this.line(`  ${this.style.dim('⎿')}  ${e.isError ? this.style.red(preview || 'failed') : this.style.dim(preview)}`)
        return undefined
      }
      case 'error':
        this.line(this.style.red(`✗ ${e.text}`))
        return undefined
      case 'turn-done': {
        const secs = e.stats?.durationMs ? `${(e.stats.durationMs / 1000).toFixed(1)}s` : ''
        if (e.isError && e.errorText) this.line(this.style.red(`✗ ${e.errorText}`))
        const tail = secs
        if (!this.atLineStart) this.out('\n')
        if (tail) this.line(this.style.dim(tail))
        this.thinking = false
        return { done: true, failed: e.isError }
      }
      default:
        return undefined
    }
  }
}

/** A permission question, in one or two lines. */
export function describePermission(p: PermissionRequest): string {
  const what = p.title || toolSummary(p.toolName, p.input, 200)
  const why = p.guard ? ` (${p.guard.label})` : p.decisionReason ? ` (${p.decisionReason})` : ''
  return `${what}${why}`
}

/** A saved chat as text, for `photon history`. */
export function transcript(history: ChatMessage[], style: Style = plain): string {
  const out: string[] = []
  for (const m of history) {
    if (m.parentToolUseId) continue
    if (m.role === 'user') out.push(`${style.accent('›')} ${messageText(m).trim()}`)
    else if (m.role === 'error') out.push(style.red(`✗ ${messageText(m).trim()}`))
    else if (m.role === 'assistant') {
      for (const p of m.parts) {
        if (p.kind === 'text' && p.text.trim()) out.push(p.text.trim())
        else if (p.kind === 'tool') {
          out.push(`${style.accent('⏺')} ${toolSummary(p.name, p.input)}`)
          const r = resultPreview(p.result, 110)
          if (r) out.push(`  ${style.dim('⎿')}  ${p.isError ? style.red(r) : style.dim(r)}`)
        }
      }
    }
    out.push('')
  }
  return out.join('\n')
}
