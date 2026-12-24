// Claude's questions and plans, as cards you answer: pick (or type) an answer to each question, or
// approve a plan and say how to carry on. The card keeps its own state while the chat redraws around it.
import type { PermissionModeUI, PermissionRequest } from '../../../src/shared/types'
import { icons } from './icons'
import { esc, markdown } from './markdown'

export type Answer = { behavior: 'allow'; updatedInput?: Record<string, unknown>; switchMode?: PermissionModeUI } | { behavior: 'deny'; message?: string }

interface Question {
  question: string
  header?: string
  multiSelect?: boolean
  options?: { label: string; description?: string }[]
}

export const isAsk = (r: PermissionRequest): boolean => r.toolName === 'ExitPlanMode' || (r.toolName === 'AskUserQuestion' && Array.isArray(r.input?.questions) && r.input.questions.length > 0)

export interface AskCard {
  el: HTMLElement
  /** a key pressed while you aren't typing somewhere. True: the card used it */
  key(ev: KeyboardEvent): boolean
}

const cards = new Map<string, AskCard>()

/** The card for a question or a plan (the same one each time it's asked for). */
export function askCard(r: PermissionRequest, answer: (a: Answer) => void): AskCard {
  let c = cards.get(r.requestId)
  if (!c) {
    const once = (a: Answer): void => {
      cards.delete(r.requestId)
      answer(a)
    }
    cards.set(r.requestId, (c = r.toolName === 'ExitPlanMode' ? planCard(r, once) : questionCard(r, once)))
  }
  return c
}

/** forget the cards of questions that were answered somewhere else */
export function keepCards(open: PermissionRequest[]): void {
  const ids = new Set(open.map((r) => r.requestId))
  for (const id of cards.keys()) if (!ids.has(id)) cards.delete(id)
}

function questionCard(r: PermissionRequest, answer: (a: Answer) => void): AskCard {
  const list = r.input.questions as Question[]
  const picks = list.map(() => new Set<string>())
  const own = list.map(() => '')
  let at = 0
  const el = document.createElement('div')
  el.className = 'ask'
  const said = (i: number): string => [...picks[i], ...(own[i].trim() ? [own[i].trim()] : [])].join(', ')

  const draw = (): void => {
    const q = list[at]
    const last = at === list.length - 1
    el.innerHTML = `<div class="ask-head"><span class="ask-q">${esc(q.question)}</span>${list.length > 1 ? `<span class="muted ask-n">${at + 1} of ${list.length}</span>` : ''}</div>
${q.multiSelect ? '<div class="muted small">Pick as many as you like</div>' : ''}
<div class="ask-opts" role="${q.multiSelect ? 'group' : 'radiogroup'}">${(q.options ?? [])
      .map((o, i) => {
        const on = picks[at].has(o.label)
        return `<button class="ask-opt${on ? ' on' : ''}" role="${q.multiSelect ? 'checkbox' : 'radio'}" aria-checked="${on}" data-pick="${i}"><span class="ask-key">${q.multiSelect && on ? icons.check : i + 1}</span><span class="ask-text"><span>${esc(o.label)}</span>${
          o.description ? `<span class="muted small">${esc(o.description)}</span>` : ''
        }</span></button>`
      })
      .join('')}</div>
<div class="ask-foot"><input class="ask-own" placeholder="Or type your own answer" value="${esc(own[at])}" aria-label="Your own answer"><button class="ghost" data-go="skip">Skip</button>${
      at ? '<button class="secondary" data-go="back">Back</button>' : ''
    }<button class="primary" data-go="${last ? 'submit' : 'next'}"${said(at) ? '' : ' disabled'}>${last ? 'Submit' : 'Next'}</button></div>`
  }

  const go = (where: string): void => {
    if (where === 'skip') return answer({ behavior: 'deny', message: 'The user skipped the questions.' })
    if (where === 'back') at = Math.max(0, at - 1)
    else if (!said(at)) return
    else if (at < list.length - 1) at++
    else {
      // a question that was passed over goes first
      const missing = list.findIndex((_q, i) => !said(i))
      if (missing < 0) return answer({ behavior: 'allow', updatedInput: { ...r.input, answers: Object.fromEntries(list.map((q, i) => [q.question, said(i)])) } })
      at = missing
    }
    draw()
  }

  const pick = (i: number): void => {
    const o = list[at].options?.[i]
    if (!o) return
    if (list[at].multiSelect) {
      if (!picks[at].delete(o.label)) picks[at].add(o.label)
    } else {
      picks[at] = new Set([o.label])
      own[at] = ''
    }
    draw()
  }

  el.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement
    const p = t.closest<HTMLElement>('[data-pick]')
    if (p) return pick(Number(p.dataset.pick))
    const g = t.closest<HTMLElement>('[data-go]')
    if (g) go(g.dataset.go!)
  })
  el.addEventListener('input', (ev) => {
    const t = ev.target as HTMLInputElement
    if (!t.classList.contains('ask-own')) return
    own[at] = t.value
    if (!list[at].multiSelect && t.value.trim() && picks[at].size) {
      picks[at].clear()
      for (const b of el.querySelectorAll('.ask-opt')) b.classList.remove('on'), b.setAttribute('aria-checked', 'false')
    }
    ;(el.querySelector('.primary') as HTMLButtonElement).disabled = !said(at)
  })
  el.addEventListener('keydown', (ev) => {
    if ((ev.target as HTMLElement).classList.contains('ask-own')) {
      ev.stopPropagation()
      if (ev.key === 'Enter' && !ev.isComposing) ev.preventDefault(), go('next')
    }
  })
  draw()
  return {
    el,
    key(ev) {
      if (/^[1-9]$/.test(ev.key) && list[at].options?.[Number(ev.key) - 1]) pick(Number(ev.key) - 1)
      else if (ev.key === 'Enter' && said(at)) go('next')
      else return false
      return true
    }
  }
}

function planCard(r: PermissionRequest, answer: (a: Answer) => void): AskCard {
  const el = document.createElement('div')
  el.className = 'ask plan'
  el.innerHTML = `<div class="ask-head"><span class="ask-q">Claude’s plan</span></div><div class="plan-text md">${markdown(String(r.input?.plan ?? 'The plan is in the chat above.'))}</div>
<input class="ask-own" placeholder="Or say what to change" aria-label="What to change in the plan">
<div class="ask-foot"><span class="grow"></span><button class="ghost" data-go="keep">Keep planning</button><button class="secondary" data-go="default">Approve, ask before edits</button><button class="primary" data-go="acceptEdits">Approve and edit</button></div>`
  const own = el.querySelector('.ask-own') as HTMLInputElement
  const keep = el.querySelector('[data-go="keep"]') as HTMLElement
  const go = (where: string): void =>
    where === 'keep' ? answer({ behavior: 'deny', message: own.value.trim() || 'Keep planning.' }) : answer({ behavior: 'allow', switchMode: where as PermissionModeUI })
  el.addEventListener('click', (ev) => {
    const g = (ev.target as HTMLElement).closest<HTMLElement>('[data-go]')
    if (g) go(g.dataset.go!)
  })
  own.addEventListener('input', () => (keep.textContent = own.value.trim() ? 'Send the change' : 'Keep planning'))
  own.addEventListener('keydown', (ev) => {
    ev.stopPropagation()
    if (ev.key === 'Enter' && !ev.isComposing && own.value.trim()) ev.preventDefault(), go('keep')
  })
  return { el, key: () => false }
}
