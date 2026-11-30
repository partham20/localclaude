// The integrated terminal: a panel under the chat with a tab per shell. Each shell keeps running
// when the panel is hidden (or the page is closed, in the browser version), and its output is
// drawn again when you come back.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import type { TerminalEvent, TerminalInfo } from '../../../shared/terminal'
import { api } from '../api'
import { Icon } from './Icon'

/** what one tab holds: the drawn terminal, and how much of its output it has drawn */
interface View {
  term: Terminal
  fit: FitAddon
  host: HTMLDivElement
  /** characters drawn so far; -1 until the first attach is in */
  seen: number
  /** output that came while the attach was on its way */
  early: { data: string; end: number }[]
  typed: string
  typeTimer?: number
  sizeTimer?: number
}

const HEIGHT_KEY = 'photon.terminal.height'
const MIN_HEIGHT = 120

function savedHeight(): number {
  try {
    const n = Number(localStorage.getItem(HEIGHT_KEY))
    if (Number.isFinite(n) && n >= MIN_HEIGHT) return n
  } catch {
    /* no storage */
  }
  return 260
}

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

function theme(): Record<string, string> {
  return {
    background: cssVar('--code-bg', '#1e1e1c'),
    foreground: '#e8e6df',
    cursor: cssVar('--accent', '#c2603e'),
    cursorAccent: cssVar('--code-bg', '#1e1e1c'),
    selectionBackground: 'rgba(194, 96, 62, 0.35)'
  }
}

/** draw output, skipping whatever is already on screen */
function draw(v: View, data: string, end: number): void {
  if (end <= v.seen) return
  const start = end - data.length
  v.term.write(start < v.seen ? data.slice(v.seen - start) : data)
  v.seen = end
}

export function TerminalPanel({ cwd, onClose, passKey }: { cwd?: string; onClose: () => void; passKey?: (e: KeyboardEvent) => boolean }) {
  const [tabs, setTabs] = useState<TerminalInfo[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [height, setHeight] = useState(savedHeight)
  const views = useRef(new Map<string, View>())
  const body = useRef<HTMLDivElement>(null)
  const cwdRef = useRef(cwd)
  cwdRef.current = cwd
  const passRef = useRef(passKey)
  passRef.current = passKey

  const view = useCallback((info: TerminalInfo): View => {
    const had = views.current.get(info.id)
    if (had) return had
    const term = new Terminal({
      fontFamily: cssVar('--mono', 'monospace'),
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      theme: theme()
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    // Photon's own shortcut for the panel (and, on a Mac, the ⌘ ones) reach the app, not the shell
    term.attachCustomKeyEventHandler((e) => !(e.type === 'keydown' && passRef.current?.(e)))
    const host = document.createElement('div')
    host.className = 'terminal-host'
    const v: View = { term, fit, host, seen: -1, early: [], typed: '' }
    views.current.set(info.id, v)
    // keys go out in small batches, so a paste or fast typing isn't a call per character
    term.onData((d) => {
      v.typed += d
      if (v.typeTimer) return
      v.typeTimer = window.setTimeout(() => {
        const out = v.typed
        v.typed = ''
        v.typeTimer = undefined
        void api.terminalWrite(info.id, out).catch(() => {})
      }, 20)
    })
    term.onResize(({ cols, rows }) => {
      window.clearTimeout(v.sizeTimer)
      v.sizeTimer = window.setTimeout(() => void api.terminalResize(info.id, cols, rows).catch(() => {}), 80)
    })
    void api
      .terminalAttach(info.id)
      .then(({ buffer, end }) => {
        term.write(buffer)
        v.seen = end
        for (const e of v.early) draw(v, e.data, e.end)
        v.early = []
      })
      .catch(() => {
        v.seen = 0
      })
    return v
  }, [])

  const drop = useCallback((id: string) => {
    const v = views.current.get(id)
    if (v) {
      window.clearTimeout(v.typeTimer)
      window.clearTimeout(v.sizeTimer)
      v.term.dispose()
      v.host.remove()
      views.current.delete(id)
    }
    setTabs((t) => t.filter((x) => x.id !== id))
    setActive((a) => (a === id ? null : a))
  }, [])

  const openNew = useCallback(async () => {
    setError(null)
    try {
      const info = await api.terminalOpen({ cwd: cwdRef.current })
      setTabs((t) => (t.some((x) => x.id === info.id) ? t : [...t, info]))
      setActive(info.id)
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
    }
  }, [])

  // what's already open (from before the panel was hidden, or another window); a first shell if none
  useEffect(() => {
    let live = true
    void api
      .terminalList()
      .then((list) => {
        if (!live) return
        if (list.length) {
          setTabs(list)
          setActive(list[list.length - 1].id)
        } else void openNew()
      })
      .catch((e) => live && setError(String(e instanceof Error ? e.message : e)))
    return () => {
      live = false
    }
  }, [openNew])

  // output, exits and shells opened or closed elsewhere
  useEffect(
    () =>
      api.onTerminal((e: TerminalEvent) => {
        // the desktop window's own shells have no owner (ones opened from a browser are someone else's)
        if (!api.isWeb && e.owner) return
        if (e.type === 'data') {
          const v = views.current.get(e.id)
          if (!v) return
          if (v.seen < 0) v.early.push({ data: e.data, end: e.end })
          else draw(v, e.data, e.end)
        } else if (e.type === 'exit') {
          setTabs((t) => t.map((x) => (x.id === e.id ? { ...x, exitCode: e.exitCode } : x)))
          views.current.get(e.id)?.term.write(`\r\n\x1b[2m[The shell exited${e.exitCode ? ` with code ${e.exitCode}` : ''}.]\x1b[0m\r\n`)
        } else if (e.type === 'opened') setTabs((t) => (t.some((x) => x.id === e.id) ? t : [...t, e.info]))
        else if (e.type === 'closed') drop(e.id)
      }),
    [drop]
  )

  // show the active tab's terminal, sized to the panel
  const shown = active && tabs.some((t) => t.id === active) ? active : (tabs[tabs.length - 1]?.id ?? null)
  useEffect(() => {
    const el = body.current
    if (!el || !shown) return
    const info = tabs.find((t) => t.id === shown)
    if (!info) return
    const v = view(info)
    for (const other of views.current.values()) other.host.style.display = other === v ? '' : 'none'
    if (v.host.parentElement !== el) {
      el.appendChild(v.host)
      if (!v.term.element) v.term.open(v.host)
    }
    const fit = (): void => {
      try {
        if (el.clientWidth > 0 && el.clientHeight > 0) v.fit.fit()
      } catch {
        /* not laid out yet */
      }
    }
    fit()
    v.term.focus()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [shown, tabs, view])

  // the drawn terminals go when the panel does (the shells keep running)
  useEffect(
    () => () => {
      for (const [id, v] of views.current) {
        window.clearTimeout(v.typeTimer)
        window.clearTimeout(v.sizeTimer)
        if (v.typed) void api.terminalWrite(id, v.typed).catch(() => {})
        v.term.dispose()
      }
      views.current.clear()
    },
    []
  )

  // drag the top edge to make it taller or shorter
  const startDrag = (e: React.PointerEvent): void => {
    e.preventDefault()
    const y0 = e.clientY
    const h0 = height
    const max = Math.max(MIN_HEIGHT, window.innerHeight - 160)
    let h = h0
    const move = (m: PointerEvent): void => {
      h = Math.min(max, Math.max(MIN_HEIGHT, h0 + (y0 - m.clientY)))
      setHeight(h)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      try {
        localStorage.setItem(HEIGHT_KEY, String(Math.round(h)))
      } catch {
        /* no storage */
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const close = (id: string): void => {
    void api.terminalClose(id).catch(() => {})
    drop(id)
  }

  return (
    <section className="terminal-panel" style={{ height }} aria-label="Terminal">
      <div className="terminal-resize" onPointerDown={startDrag} role="separator" aria-orientation="horizontal" aria-label="Resize the terminal" />
      <div className="terminal-bar">
        <div className="terminal-tabs" role="tablist">
          {tabs.map((t) => (
            <div key={t.id} className={`terminal-tab${t.id === shown ? ' active' : ''}${t.exitCode !== undefined ? ' exited' : ''}`} role="tab" aria-selected={t.id === shown}>
              <button className="terminal-tab-name" onClick={() => setActive(t.id)} title={t.cwd}>
                <Icon name="terminal" size={13} />
                {t.title}
              </button>
              <button className="terminal-tab-close" onClick={() => close(t.id)} title="Close this terminal (stops what runs in it)" aria-label={`Close ${t.title}`}>
                <Icon name="x" size={12} />
              </button>
            </div>
          ))}
          <button className="terminal-new" onClick={() => void openNew()} title="New terminal" aria-label="New terminal">
            <Icon name="plus" size={14} />
          </button>
        </div>
        <button className="terminal-hide" onClick={onClose} title="Hide the terminal (it keeps running)" aria-label="Hide the terminal">
          <Icon name="chevronDown" size={15} />
        </button>
      </div>
      {error && <div className="terminal-error">{error}</div>}
      <div className="terminal-body" ref={body} />
    </section>
  )
}
