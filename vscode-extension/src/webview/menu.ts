// A small menu: under a button, at the pointer, or above the reply box while you type. The pages own
// what's in it; this draws it, and handles the keys and the clicks outside.
import { icons } from './icons'
import { esc } from './markdown'

export interface MenuItem {
  label: string
  hint?: string
  icon?: string
  checked?: boolean
  danger?: boolean
  section?: string
  run: () => void
}

let el: HTMLElement | null = null
let items: MenuItem[] = []
let index = 0
let opener: HTMLElement | null = null
let typingMenu = false

export const menuOpen = (): boolean => items.length > 0
/** the open menu follows what you type */
export const menuTyping = (): boolean => menuOpen() && typingMenu
export const openedBy = (b: HTMLElement): boolean => menuOpen() && opener === b

export function closeMenu(): void {
  if (el) el.hidden = true
  opener?.removeAttribute('aria-expanded')
  opener = null
  items = []
  typingMenu = false
}

function draw(): void {
  let section = ''
  el!.innerHTML = items
    .map((it, i) => {
      const head = it.section !== undefined && it.section !== section ? (it.section ? `<div class="m-section">${esc(it.section)}</div>` : '<div class="m-line"></div>') : ''
      section = it.section ?? section
      return `${head}<button class="m-item${i === index ? ' sel' : ''}${it.danger ? ' m-danger' : ''}" role="menuitem" data-mi="${i}">${it.icon !== undefined ? `<span class="m-icon">${it.icon}</span>` : ''}<span class="m-text"><span>${esc(it.label)}</span>${
        it.hint ? `<span class="m-hint">${esc(it.hint)}</span>` : ''
      }</span><span class="m-check">${it.checked ? icons.check : ''}</span></button>`
    })
    .join('')
  el!.querySelector('.sel')?.scrollIntoView({ block: 'nearest' })
}

/** `typing`: the reply box keeps the focus, and Tab or Enter takes the marked line. */
export function openMenu(at: HTMLElement | { x: number; y: number }, list: MenuItem[], o: { typing?: boolean; down?: boolean } = {}): void {
  closeMenu()
  if (!list.length) return
  if (!el) {
    el = document.createElement('div')
    el.className = 'menu'
    el.setAttribute('role', 'menu')
    el.tabIndex = -1
    document.body.appendChild(el)
    el.addEventListener('mousedown', (ev) => ev.preventDefault())
    el.addEventListener('click', (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-mi]')
      if (!b) return
      const it = items[Number(b.dataset.mi)]
      closeMenu()
      it?.run()
    })
  }
  items = list
  typingMenu = !!o.typing
  index = Math.max(0, list.findIndex((i) => i.checked))
  draw()
  el.hidden = false
  const m = el.getBoundingClientRect()
  const fit = (v: number, size: number, room: number): number => Math.max(6, Math.min(v, room - size - 6))
  if (at instanceof HTMLElement) {
    opener = at
    at.setAttribute('aria-expanded', 'true')
    const a = at.getBoundingClientRect()
    el.style.left = fit(o.typing ? a.left : a.right - m.width, m.width, innerWidth) + 'px'
    el.style.top = (o.down ? fit(a.bottom + 4, m.height, innerHeight) : Math.max(6, a.top - m.height - 6)) + 'px'
  } else {
    el.style.left = fit(at.x, m.width, innerWidth) + 'px'
    el.style.top = fit(at.y, m.height, innerHeight) + 'px'
  }
  if (!o.typing) el.focus()
}

/** Keys while a menu is open. True: the key was for the menu. */
export function menuKey(ev: KeyboardEvent, done: () => void): boolean {
  if (!menuOpen()) return false
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    index = (index + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    draw()
  } else if ((ev.key === 'Enter' && !ev.shiftKey) || (ev.key === 'Tab' && !ev.shiftKey && typingMenu)) {
    const it = items[index]
    closeMenu()
    it?.run()
  } else if (ev.key === 'Escape') {
    closeMenu()
    done()
  } else return false
  ev.preventDefault()
  ev.stopPropagation()
  return true
}

document.addEventListener('mousedown', (ev) => {
  const t = ev.target as Node
  if (menuOpen() && !el?.contains(t) && !opener?.contains(t)) closeMenu()
})
window.addEventListener('blur', () => closeMenu())
