// Showing what Claude did with its tools: icons, diffs and to-do lists, shared by both designs.
import { diffStrings } from '../../../src/shared/diff'
import type { ContentPart, DiffHunk } from '../../../src/shared/types'
import { icons } from './icons'
import { esc, highlight } from './markdown'

export type Tool = Extract<ContentPart, { kind: 'tool' }>
export const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

export function toolIcon(name: string): string {
  if (/^(Bash|BashOutput|KillShell|PowerShell|shell)/i.test(name)) return icons.terminal
  if (/^(Read|Write|Edit|MultiEdit|NotebookEdit|str_replace|create_file|view)/i.test(name)) return icons.file
  if (/^(Grep|Glob|LS|Search|find)/i.test(name)) return icons.search
  if (/^Web/i.test(name)) return icons.globe
  if (/^TodoWrite/i.test(name)) return icons.list
  if (/^(Task|Agent)/i.test(name)) return icons.agent
  return icons.tool
}

export function safeJson(s?: string): unknown {
  try {
    return s ? JSON.parse(s) : undefined
  } catch {
    return undefined
  }
}

export const field = (input: unknown, ...keys: string[]): string => {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  for (const k of keys) if (typeof i[k] === 'string') return i[k] as string
  return ''
}

/** The lines of a diff with their old and new line numbers. */
export function diffRows(p: Tool, input: unknown): { rows: { kind: '+' | '-' | ' ' | '@'; text: string; o?: number; n?: number }[]; adds: number; dels: number; before: string; after: string } {
  const rows: { kind: '+' | '-' | ' ' | '@'; text: string; o?: number; n?: number }[] = []
  let adds = 0
  let dels = 0
  const before: string[] = []
  const after: string[] = []
  const hunks: DiffHunk[] | undefined = p.patch
  if (hunks?.length) {
    hunks.forEach((h, hi) => {
      if (hi > 0) rows.push({ kind: '@', text: '⋯' })
      let o = h.oldStart
      let n = h.newStart
      for (const l of h.lines) {
        const k = l[0]
        const text = l.slice(1)
        if (k === '+') {
          rows.push({ kind: '+', text, n: n++ })
          after.push(text)
          adds++
        } else if (k === '-') {
          rows.push({ kind: '-', text, o: o++ })
          before.push(text)
          dels++
        } else if (k !== '\\') {
          rows.push({ kind: ' ', text, o: o++, n: n++ })
          before.push(text)
          after.push(text)
        }
      }
    })
  } else {
    const content = field(input, 'content')
    if (/^(Write|create_file)/i.test(p.name) && content) {
      content.split('\n').forEach((t, i) => rows.push({ kind: '+', text: t, n: i + 1 }))
      adds = rows.length
      after.push(content)
    } else {
      // no line numbers here: Claude Code only gives them once the edit is made
      const i = (input ?? {}) as { edits?: unknown }
      const edits = Array.isArray(i.edits) ? i.edits : [input]
      edits.forEach((e, n) => {
        const oldS = field(e, 'old_string', 'oldString')
        const newS = field(e, 'new_string', 'newString')
        if (!oldS && !newS) return
        if (n && rows.length) rows.push({ kind: '@', text: '⋯' })
        for (const l of diffStrings(oldS, newS)) {
          if ((l.kind === 'del' && !oldS) || (l.kind === 'add' && !newS)) continue
          rows.push({ kind: l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' ', text: l.text })
          if (l.kind === 'add') adds++
          else if (l.kind === 'del') dels++
        }
        before.push(oldS)
        after.push(newS)
      })
    }
  }
  return { rows, adds, dels, before: before.join('\n'), after: after.join('\n') }
}

export function diffTable(rows: ReturnType<typeof diffRows>['rows'], lang: string, limit = 400): string {
  const shown = rows.slice(0, limit)
  const more = rows.length - shown.length
  return `<div class="diff-body"><table class="diff">${shown
    .map((r) =>
      r.kind === '@'
        ? '<tr class="gap"><td colspan="3">⋯</td></tr>'
        : `<tr class="${r.kind === '+' ? 'add' : r.kind === '-' ? 'del' : ''}"><td class="ln">${r.o ?? ''}</td><td class="ln">${r.n ?? ''}</td><td class="tx"><span class="sign">${
            r.kind === ' ' ? ' ' : r.kind === '-' ? '−' : '+'
          }</span>${highlight(r.text, lang) || ' '}</td></tr>`
    )
    .join('')}</table>${more > 0 ? `<div class="diff-more muted">${more} more line${more === 1 ? '' : 's'}</div>` : ''}</div>`
}

export const langOf = (path: string): string => (/\.([\w]+)$/.exec(path)?.[1] ?? '').toLowerCase()

export function todoList(input: unknown): string {
  const todos = (input as { todos?: { content?: string; status?: string; activeForm?: string }[] } | undefined)?.todos
  if (!Array.isArray(todos)) return ''
  return `<ul class="todos">${todos
    .map(
      (t) =>
        `<li class="${esc(t.status ?? 'pending')}"><span class="box">${t.status === 'completed' ? icons.check : ''}</span><span>${esc(
          (t.status === 'in_progress' ? t.activeForm : t.content) ?? t.content ?? ''
        )}</span></li>`
    )
    .join('')}</ul>`
}
