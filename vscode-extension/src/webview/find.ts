// Find in the chat: a small bar under the header. Matches are marked with the browser's own highlights
// (no change to the page's elements, so a reply can go on streaming under them).
import { toEl } from './bridge'
import { icons } from './icons'

const MAX = 2000
/** words on both sides of one of these belong to different lines */
const BLOCK = 'p,li,h1,h2,h3,h4,h5,h6,td,th,pre,summary,.u-text,.sline,.card-head,.working,div'

let bar: HTMLElement | null = null
let ranges: Range[] = []
let at = 0
let scope: HTMLElement
let scroller: HTMLElement
let closed: () => void = () => undefined

const marks = (): { set(k: string, h: unknown): void; delete(k: string): void } | undefined => (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
const highlight = (r: Range[]): unknown => new (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight(...r)

export const finding = (): boolean => !!bar

/** every place `q` shows in `root`, also when it runs over bold or coloured words */
export function matches(root: HTMLElement, q: string): Range[] {
  const want = q.toLowerCase()
  if (!want) return []
  const nodes: { node: Text; from: number }[] = []
  let text = ''
  let block: Element | null = null
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('button,.u-at,.ln') || !n.parentElement?.getClientRects().length ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  })
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    const b = n.parentElement!.closest(BLOCK)
    if (b !== block) text += '\n'
    block = b
    nodes.push({ node: n, from: text.length })
    // lower case that changes a letter's length would move everything after it
    const low = n.data.toLowerCase()
    text += low.length === n.data.length ? low : n.data
  }
  const out: Range[] = []
  let i = 0
  const place = (pos: number, end: boolean): [Text, number] => {
    while (i + 1 < nodes.length && nodes[i + 1].from + (end ? 1 : 0) <= pos) i++
    return [nodes[i].node, Math.min(pos - nodes[i].from, nodes[i].node.data.length)]
  }
  for (let p = text.indexOf(want); p >= 0 && out.length < MAX; p = text.indexOf(want, p + want.length)) {
    const r = document.createRange()
    r.setStart(...place(p, false))
    r.setEnd(...place(p + want.length, true))
    out.push(r)
  }
  return out
}

function draw(): void {
  if (!bar) return
  const input = bar.querySelector('input')!
  const n = ranges.length
  bar.querySelector('.f-count')!.textContent = !input.value ? '' : n ? `${at + 1} of ${n}${n === MAX ? '+' : ''}` : 'No results'
  bar.classList.toggle('none', !!input.value && !n)
  const m = marks()
  if (!m) return
  if (n) {
    m.set('found', highlight(ranges))
    m.set('found-now', highlight([ranges[at]]))
  } else {
    m.delete('found')
    m.delete('found-now')
  }
}

function show(): void {
  draw()
  const r = ranges[at]?.getBoundingClientRect()
  if (!r) return
  const box = scroller.getBoundingClientRect()
  if (r.top < box.top + 70 || r.bottom > box.bottom - 40) scroller.scrollTop += r.top - box.top - box.height / 2
}

/** look again: you typed, or the chat changed */
export function findAgain(typed = false): void {
  if (!bar) return
  ranges = matches(scope, bar.querySelector('input')!.value)
  if (typed) {
    // the first one from where you are
    const top = scroller.getBoundingClientRect().top
    const next = ranges.findIndex((r) => r.getBoundingClientRect().top >= top)
    at = Math.max(0, next)
    return show()
  }
  at = Math.min(at, Math.max(0, ranges.length - 1))
  draw()
}

const step = (by: number): void => {
  if (!ranges.length) return
  at = (at + by + ranges.length) % ranges.length
  show()
}

export function closeFind(): void {
  if (!bar) return
  bar.remove()
  bar = null
  ranges = []
  marks()?.delete('found')
  marks()?.delete('found-now')
  closed()
}

/** `host`: where the bar goes; `within`: what's searched; `log`: what scrolls */
export function openFind(host: HTMLElement, within: HTMLElement, log: HTMLElement, done: () => void): void {
  const chosen = String(getSelection() ?? '').split('\n')[0].trim().slice(0, 200)
  scope = within
  scroller = log
  closed = done
  if (!bar) {
    at = 0
    bar = toEl(
      `<div class="findbar" role="search"><input type="text" placeholder="Find in this chat" aria-label="Find in this chat" spellcheck="false"><span class="f-count muted" aria-live="polite"></span><button class="icon" data-f="-1" title="Previous (Shift+Enter)">${icons.arrowUp}</button><button class="icon" data-f="1" title="Next (Enter)">${icons.arrowDown}</button><button class="icon" data-f="0" title="Close (Esc)">${icons.close}</button></div>`
    )
    host.appendChild(bar)
    bar.addEventListener('input', () => findAgain(true))
    bar.addEventListener('click', (ev) => {
      const f = (ev.target as HTMLElement).closest<HTMLElement>('[data-f]')?.dataset.f
      if (f === '0') closeFind()
      else if (f) step(Number(f))
    })
    bar.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      if (ev.key === 'Escape') closeFind()
      else step(ev.shiftKey ? -1 : 1)
    })
  }
  const input = bar.querySelector('input')!
  if (chosen) input.value = chosen
  input.focus()
  input.select()
  findAgain(true)
}
