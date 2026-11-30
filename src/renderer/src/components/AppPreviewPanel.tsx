// Your running app beside the chat (desktop app): open your dev server, click any part of it and leave
// Claude a note about it, which goes into your message. Like Codex's in-app browser comments.
import { createElement, useEffect, useRef, useState } from 'react'
import { PREVIEW_PICK_SCRIPT, previewNote, previewUrl, type PreviewPick } from '../../../shared/codex'
import { Icon } from './Icon'

/** The bits of Electron's <webview> element the panel uses. */
interface WebviewEl extends HTMLElement {
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
  reload(): void
  getURL(): string
  stop(): void
}

function lastUrl(key: string): string {
  try {
    return localStorage.getItem('lc-preview:' + key) || localStorage.getItem('lc-preview:last') || 'http://localhost:3000/'
  } catch {
    return 'http://localhost:3000/'
  }
}
function keepUrl(key: string, url: string): void {
  try {
    localStorage.setItem('lc-preview:' + key, url)
    localStorage.setItem('lc-preview:last', url)
  } catch {
    /* private window */
  }
}

export function AppPreviewPanel(props: { chatId: string; onNote: (text: string) => void; onClose: () => void }) {
  const [url, setUrl] = useState(() => lastUrl(props.chatId))
  const [typed, setTyped] = useState(url)
  const [bad, setBad] = useState(false)
  const [picking, setPicking] = useState(false)
  const [pick, setPick] = useState<PreviewPick | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const view = useRef<WebviewEl | null>(null)

  useEffect(() => {
    const el = view.current
    if (!el) return
    const fail = (e: Event): void => {
      const d = e as Event & { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }
      // -3 is a navigation that was stopped (e.g. a redirect): not worth showing
      if (d.isMainFrame !== false && d.errorCode !== -3) setError(`Couldn’t open it (${d.errorDescription || 'no answer'}). Is your dev server running?`)
    }
    const loaded = (): void => setError('')
    const navigated = (): void => {
      const now = el.getURL()
      setTyped(now)
      keepUrl(props.chatId, now)
    }
    el.addEventListener('did-fail-load', fail)
    el.addEventListener('did-finish-load', loaded)
    el.addEventListener('did-navigate', navigated)
    el.addEventListener('did-navigate-in-page', navigated)
    return () => {
      el.removeEventListener('did-fail-load', fail)
      el.removeEventListener('did-finish-load', loaded)
      el.removeEventListener('did-navigate', navigated)
      el.removeEventListener('did-navigate-in-page', navigated)
    }
  }, [url, props.chatId])

  const go = (): void => {
    const u = previewUrl(typed)
    setBad(!u)
    if (!u) return
    setError('')
    keepUrl(props.chatId, u)
    if (u === url) view.current?.reload()
    else setUrl(u)
  }

  const startPick = async (): Promise<void> => {
    const el = view.current
    if (!el || picking) return
    setPick(null)
    setPicking(true)
    try {
      const r = (await el.executeJavaScript(PREVIEW_PICK_SCRIPT, true)) as PreviewPick | null
      if (r && typeof r.selector === 'string') {
        setPick({ selector: r.selector.slice(0, 300), tag: String(r.tag).slice(0, 20), text: String(r.text ?? '').slice(0, 160), url: String(r.url).slice(0, 500) })
        setNote('')
      }
    } catch {
      setError('Couldn’t pick in this page. Reload it and try again.')
    } finally {
      setPicking(false)
    }
  }

  const addNote = (): void => {
    if (!pick || !note.trim()) return
    props.onNote(previewNote(pick, note))
    setPick(null)
    setNote('')
  }

  return (
    <aside className="artifact-panel preview-panel">
      <div className="artifact-head">
        <span className="files-title">Your app</span>
        <form
          className="preview-url"
          onSubmit={(e) => {
            e.preventDefault()
            go()
          }}
        >
          <input
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value)
              setBad(false)
            }}
            aria-label="Address of your running app"
            title="An address on this computer, like localhost:5173"
            className={bad ? 'bad' : ''}
            spellCheck={false}
          />
        </form>
        <button className="icon-btn" title="Reload" onClick={() => view.current?.reload()}>
          <Icon name="retry" size={15} />
        </button>
        <button
          className={'btn small' + (picking ? ' primary' : ' ghost')}
          title="Click any part of your app to leave Claude a note about it (Esc to stop)"
          onClick={() => (picking ? view.current?.executeJavaScript("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))") : void startPick())}
        >
          {picking ? 'Click something…' : 'Comment'}
        </button>
        <button className="icon-btn" title="Close" onClick={props.onClose}>
          <Icon name="x" size={16} />
        </button>
      </div>
      {bad && <div className="preview-msg danger-text small">The preview opens only your own computer’s addresses, like localhost:5173.</div>}
      {error && <div className="preview-msg muted small">{error}</div>}
      {pick && (
        <div className="preview-note">
          <div className="muted small">
            Note about the &lt;{pick.tag}&gt;{pick.text ? ` “${pick.text.slice(0, 60)}”` : ''}
          </div>
          <textarea
            autoFocus
            rows={2}
            value={note}
            placeholder="What should change here?"
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                addNote()
              }
              if (e.key === 'Escape') setPick(null)
            }}
          />
          <div className="row gap end">
            <button className="btn ghost small" onClick={() => setPick(null)}>
              Cancel
            </button>
            <button className="btn primary small" disabled={!note.trim()} onClick={addNote}>
              Add to message
            </button>
          </div>
        </div>
      )}
      {createElement('webview', { ref: view, src: url, className: 'preview-view', partition: 'persist:app-preview' })}
    </aside>
  )
}
