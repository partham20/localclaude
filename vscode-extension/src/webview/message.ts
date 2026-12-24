// What a chat looks like, worked out from its messages (no page here, so it can be tested on its own):
// your messages with the files and code they carry as chips, and each reply as text, folded steps,
// edits, to-dos, questions and plans.
import { summarize, type Step, type ToolPart } from '../../../src/shared/steps'
import type { ChatMessage } from '../../../src/shared/types'

/** A file, folder or piece of code that goes with a message. */
export interface Ref {
  path: string
  lines?: [number, number]
  /** the text itself: a selection, or a file your Photon can't reach */
  code?: string
  lang?: string
}

/** "@src/app.ts:12-20", with quotes when the path has spaces */
export function refToken(r: Ref): string {
  const p = /\s/.test(r.path) ? `"${r.path}"` : r.path
  return `@${p}${r.lines ? `:${r.lines[0]}-${r.lines[1]}` : ''}`
}

/** What a chip says: the file's name and its lines */
export function refLabel(r: Ref): string {
  const name = r.path.split(/[\\/]/).filter(Boolean).pop() ?? r.path
  if (!r.lines) return name
  return r.lines[0] === r.lines[1] ? `${name}:${r.lines[0]}` : `${name}:${r.lines[0]}-${r.lines[1]}`
}

/** The message as it's sent: your words first (a chat's title comes from them), then what goes with it. */
export function composeText(text: string, refs: Ref[]): string {
  const plain = refs.filter((r) => r.code === undefined).map(refToken)
  const withCode = refs
    .filter((r) => r.code !== undefined)
    .map((r) => {
      const longest = Math.max(2, ...[...r.code!.matchAll(/`+/g)].map((m) => m[0].length))
      const fence = '`'.repeat(longest + 1)
      return `${refToken(r)}\n${fence}${r.lang ?? ''}\n${r.code}\n${fence}`
    })
  return [text.trim(), plain.join(' '), ...withCode].filter(Boolean).join('\n\n')
}

const WITH_CODE = /(^|\n)@(?:"([^"\n]+)"|([^\n]+?))(?::(\d+)-(\d+))?\n(`{3,})([^\n`]*)\n([\s\S]*?)\n\6(?=\n|$)/g
const ONLY_REFS = /^(?:@(?:"[^"\n]+"|\S+)\s*)+$/
const TOKEN = /@(?:"([^"\n]+)"|([^\s"@]+?))(?::(\d+)-(\d+))?(?=\s|$)/g

/** A sent message back into your words and what went with it. */
export function parseMessage(sent: string): { text: string; refs: Ref[] } {
  const refs: Ref[] = []
  const lines = (a?: string, b?: string): Pick<Ref, 'lines'> => (a && b ? { lines: [Number(a), Number(b)] } : {})
  let text = sent.replace(WITH_CODE, (_all, _nl, quoted, bare, a, b, _fence, lang, code) => {
    refs.push({ path: quoted ?? bare, ...lines(a, b), code, lang: lang || undefined })
    return '\n'
  })
  // a line that only names files is chips too; a name inside a sentence stays where it is
  text = text
    .split('\n')
    .filter((line) => {
      if (!ONLY_REFS.test(line.trim()) || !/[\\/.]/.test(line)) return true
      for (const m of line.matchAll(TOKEN)) refs.push({ path: m[1] ?? m[2], ...lines(m[3], m[4]) })
      return false
    })
    .join('\n')
  return { text: text.replace(/\n{3,}/g, '\n\n').trim(), refs }
}

export type Item =
  | { kind: 'text'; key: string; text: string; id: string }
  | { kind: 'steps'; key: string; steps: Step[]; from: number; to?: number }
  | { kind: 'edit' | 'todo' | 'asked' | 'plan'; key: string; tool: ToolPart }
  | { kind: 'error'; key: string; text: string }

/** One of your messages and everything that came after it, until the next one. */
export interface Turn {
  key: string
  user?: ChatMessage
  items: Item[]
  /** when its last part came */
  at: number
}

const isEdit = (t: ToolPart): boolean => /^(Edit|MultiEdit|Write|NotebookEdit|str_replace|create_file)/i.test(t.name)

export function turns(history: ChatMessage[]): Turn[] {
  const out: Turn[] = []
  let turn: Turn | undefined
  const open = (m: ChatMessage): Turn => {
    if (!turn) out.push((turn = { key: 't:' + m.id, items: [], at: m.ts }))
    return turn
  }
  for (const m of history) {
    if (m.parentToolUseId || m.role === 'system') continue
    if (m.role === 'user') {
      out.push((turn = { key: 't:' + m.id, user: m, items: [], at: m.ts }))
      continue
    }
    const t = open(m)
    // steps that ended with an earlier message took until this one
    const before = t.items[t.items.length - 1]
    if (before?.kind === 'steps') before.to = m.ts
    t.at = m.ts
    if (m.role === 'error') {
      t.items.push({ kind: 'error', key: m.id, text: m.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('') })
      continue
    }
    m.parts.forEach((p, i) => {
      const key = `${m.id}:${i}`
      if (p.kind === 'text') {
        if (p.text.trim()) t.items.push({ kind: 'text', key, text: p.text, id: m.id })
        return
      }
      if (p.kind === 'thinking' && !p.text.trim()) return
      if (p.kind === 'tool') {
        const own = p.name === 'AskUserQuestion' ? 'asked' : p.name === 'ExitPlanMode' ? 'plan' : p.name === 'TodoWrite' ? 'todo' : isEdit(p) && !p.isError ? 'edit' : null
        if (own === 'todo') {
          // only the latest list shows; the ones before it are steps like any other
          const old = t.items.findIndex((x) => x.kind === 'todo')
          if (old >= 0) t.items.splice(old, 1)
        }
        if (own) {
          t.items.push({ kind: own, key, tool: p })
          return
        }
      }
      const last = t.items[t.items.length - 1]
      if (last?.kind === 'steps') {
        last.steps.push(p)
        last.to = undefined
      } else t.items.push({ kind: 'steps', key, steps: [p], from: m.ts })
    })
  }
  return out
}

/** "Read 4 files, ran 2 commands" */
export const stepsText = (steps: Step[]): string => summarize(steps)

/** 38s, 2m 14s, 1h 3m */
export function took(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

/** An edit Claude made, for the count in the header and the review. */
export const edits = (history: ChatMessage[]): ToolPart[] => history.flatMap((m) => m.parts.filter((p): p is ToolPart => p.kind === 'tool' && isEdit(p) && p.done && !p.isError))

/** The "@…" you're typing: from where to where, and what's after the @. */
export function mentionAt(text: string, caret: number): { from: number; query: string } | null {
  const m = /(^|[\s(])@([^\s@"]*)$/.exec(text.slice(0, caret))
  return m ? { from: caret - m[2].length - 1, query: m[2] } : null
}

/** The chat as Markdown: your messages, the replies, and one line for the steps between them. */
export function toMarkdown(title: string, list: Turn[], date: (ts: number) => string): string {
  const out = [`# ${title}`]
  for (const t of list) {
    if (t.user) {
      const p = parseMessage(t.user.parts.map((x) => (x.kind === 'text' ? x.text : '')).join(''))
      const names = p.refs.map((r) => `\`${r.path}${r.lines ? `:${r.lines[0]}-${r.lines[1]}` : ''}\``)
      out.push(`## You, ${date(t.user.ts)}`, p.text, names.length ? `With: ${names.join(', ')}` : '')
    }
    if (!t.items.length) continue
    out.push('## Claude')
    for (const i of t.items) {
      if (i.kind === 'text') out.push(i.text.trim())
      else if (i.kind === 'steps') out.push(`*${stepsText(i.steps)}*`)
      else if (i.kind === 'error') out.push(`> ${i.text.replace(/\n/g, '\n> ')}`)
      else out.push(`*${summarize([i.tool])}*`)
    }
  }
  return out.filter(Boolean).join('\n\n') + '\n'
}

/** The words of a reply, for Copy. */
export const replyText = (t: Turn): string =>
  t.items
    .filter((i): i is Extract<Item, { kind: 'text' }> => i.kind === 'text')
    .map((i) => i.text.trim())
    .join('\n\n')
