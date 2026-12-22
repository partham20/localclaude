// The search box at the top of Settings, its results, and finding the chosen setting on its page.
import { forwardRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { fold, type SectionHits, type SettingEntry } from '../settingsIndex'
import { Icon } from './Icon'

/** Mark the search words inside a line. */
export function markWords(text: string, query: string): ReactNode {
  const words = fold(query)
    .split(/[\s,]+/)
    .filter((w) => w.length >= 1)
  if (!words.length) return text
  // match on the folded text, then cut the original at the same places (folding keeps lengths for these characters)
  const folded = fold(text)
  if (folded.length !== text.length) return text
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, (c) => '\\' + c))
  const re = new RegExp(escaped.join('|'), 'g')
  const out: ReactNode[] = []
  let at = 0
  for (const m of folded.matchAll(re)) {
    if (!m[0]) continue
    const i = m.index ?? 0
    if (i > at) out.push(text.slice(at, i))
    out.push(<mark key={i}>{text.slice(i, i + m[0].length)}</mark>)
    at = i + m[0].length
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}

export const SettingsSearchBox = forwardRef<
  HTMLInputElement,
  { value: string; onChange: (v: string) => void; onPickFirst: () => void; onDown: () => void }
>(function SettingsSearchBox(props, ref) {
  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape' && props.value) {
      // clear the search first; Escape again closes Settings
      e.preventDefault()
      e.stopPropagation()
      props.onChange('')
    } else if (e.key === 'Enter') {
      e.preventDefault()
      props.onPickFirst()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      props.onDown()
    }
  }
  return (
    <div className="side-search settings-search" role="search">
      <Icon name="search" size={15} />
      <input
        ref={ref}
        type="search"
        placeholder="Search settings"
        aria-label="Search settings"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        onKeyDown={onKey}
        autoComplete="off"
        spellCheck={false}
      />
      {props.value && (
        <button className="icon-btn" onClick={() => props.onChange('')} title="Clear search" aria-label="Clear search">
          <Icon name="x" size={13} />
        </button>
      )}
    </div>
  )
})

/** The settings that match, by section. Pressing one opens its section at that setting. */
export function SettingsResults(props: {
  query: string
  groups: SectionHits[]
  icons: Map<string, string>
  onOpen: (tab: string, entry?: SettingEntry) => void
}) {
  const move = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.settings-hit')]
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    if (i < 0) return
    e.preventDefault()
    if (e.key === 'ArrowUp' && i === 0) {
      e.currentTarget.closest('.settings-modal')?.querySelector<HTMLInputElement>('.settings-search input')?.focus()
      return
    }
    items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
  }
  if (!props.groups.length) {
    return (
      <div className="settings-results">
        <p className="muted settings-none">No settings match “{props.query.trim()}”.</p>
      </div>
    )
  }
  return (
    <div className="settings-results" onKeyDown={move} aria-label="Matching settings">
      {props.groups.map((g) => (
        <div key={g.tab} className="settings-result-group">
          <button className="settings-hit settings-hit-section" onClick={() => props.onOpen(g.tab)} data-tab={g.tab}>
            <Icon name={props.icons.get(g.tab) ?? 'settings'} size={15} />
            <span>{g.sectionMatch ? markWords(g.label, props.query) : g.label}</span>
            <Icon name="chevron" size={14} className="settings-hit-chev" />
          </button>
          {g.hits.map(({ entry }) => (
            <button key={entry.title} className="settings-hit" onClick={() => props.onOpen(g.tab, entry)} data-tab={g.tab}>
              <span className="settings-hit-title">{markWords(entry.title, props.query)}</span>
              {entry.hint && <span className="settings-hit-hint">{markWords(entry.hint, props.query)}</span>}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}

const clean = (t: string | null | undefined): string => fold(t ?? '').replace(/\s+/g, ' ').trim()

/**
 * The element on an open section that shows a setting: a heading, a field's label or a switch's name with
 * this exact name first, then one that starts with it (like “Model for new” for “Model for new Codex chats”).
 */
export function findSetting(root: ParentNode, title: string): HTMLElement | null {
  const want = clean(title)
  if (!want) return null
  const named = [...root.querySelectorAll<HTMLElement>('h2, h3, label, b')]
  const plain = [...root.querySelectorAll<HTMLElement>('span, div')]
  const own = (el: HTMLElement): string => {
    // a field's label can hold a count or a note after the name: the name is the first text in it
    const first = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent?.trim())
    return clean(first?.textContent)
  }
  return (
    named.find((el) => own(el) === want || clean(el.textContent) === want) ??
    plain.find((el) => el.children.length === 0 && clean(el.textContent) === want) ??
    named.find((el) => clean(el.textContent).startsWith(want)) ??
    null
  )
}

/** Scroll a found setting into view and flash it, so it's easy to spot. */
export function showSetting(el: HTMLElement): void {
  const box = el.closest<HTMLElement>('label.toggle, .field, .key-row') ?? el
  const still = document.documentElement.dataset.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches
  box.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' })
  box.classList.remove('settings-found')
  void box.offsetWidth
  box.classList.add('settings-found')
  setTimeout(() => box.classList.remove('settings-found'), 2200)
  // with a mouse and keyboard, the setting takes the focus too (on a touch screen that would open the keyboard)
  if (matchMedia('(pointer: fine)').matches) {
    const control = box.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])')
    control?.focus({ preventScroll: true })
  }
}
