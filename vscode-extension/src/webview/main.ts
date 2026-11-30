// The Photon panel in VS Code: pick or start a chat, follow Claude's reply as it streams, answer its
// permission questions, and send messages. Everything goes through the extension (which holds the app
// key); this page never talks to the server itself.
import { applyEvent } from '../../../src/shared/reducer'
import { resultPreview, toolSummary } from '../../../src/shared/clientText'
import type { AgentEvent, ChatMessage, ContentPart, PermissionModeUI, PermissionRequest, SessionMeta } from '../../../src/shared/types'
import { esc, markdown } from './markdown'

declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): unknown; setState(s: unknown): void }
const vscode = acquireVsCodeApi()

interface State {
  server: string
  signedIn: boolean
  user?: string
  connected: boolean
  error: string
  folder: string
}

let state: State = { server: '', signedIn: false, connected: false, error: '', folder: '' }
let sessions: SessionMeta[] = []
let chatId: string | null = (vscode.getState() as { chatId?: string } | undefined)?.chatId ?? null
let history: ChatMessage[] = []
let status: Record<string, string> = {}
let permissions: PermissionRequest[] = []
let models: { value: string; displayName: string }[] = []
let notice = ''
/** tool rows you opened stay open while the reply streams */
const opened = new Set<string>()
let draft = ''

// ---- calls to the server, through the extension
let nextId = 1
const waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>()
function call<T>(method: string, ...args: unknown[]): Promise<T> {
  const id = nextId++
  return new Promise<T>((ok, fail) => {
    waiting.set(id, { ok: ok as (v: unknown) => void, fail })
    vscode.postMessage({ type: 'call', id, method, args })
  })
}

const app = document.getElementById('app')!
const meta = (): SessionMeta | undefined => sessions.find((s) => s.id === chatId)
const running = (): boolean => !!chatId && (status[chatId] === 'running' || status[chatId] === 'starting')

function show(text: string): void {
  notice = text
  render()
}

async function refreshSessions(): Promise<void> {
  sessions = (await call<SessionMeta[]>('listSessions')).filter((s) => !s.design).sort((a, b) => b.updatedAt - a.updatedAt)
}

async function openChat(id: string | null): Promise<void> {
  chatId = id
  vscode.setState({ chatId })
  history = []
  notice = ''
  if (id) {
    try {
      history = await call<ChatMessage[]>('history', id)
      status[id] = (await call<boolean>('isRunning', id)) ? 'running' : 'idle'
    } catch (e) {
      notice = (e as Error).message
      chatId = null
    }
  }
  await loadModels()
  render(true)
}

async function loadModels(): Promise<void> {
  const m = meta()
  try {
    const engine = m?.engine ?? 'claude'
    models = await call(engine === 'deepseek' ? 'deepseekModels' : engine === 'opencode' ? 'opencodeModels' : 'listModels')
  } catch {
    models = []
  }
}

async function newChat(): Promise<SessionMeta> {
  const m = await call<SessionMeta>('createSession', state.folder || undefined)
  sessions = [m, ...sessions.filter((s) => s.id !== m.id)]
  await openChat(m.id)
  return m
}

async function sendDraft(): Promise<void> {
  const text = draft.trim()
  if (!text) return
  try {
    const id = chatId ?? (await newChat()).id
    draft = ''
    render()
    await call('send', { sessionId: id, text, attachments: [] })
  } catch (e) {
    show((e as Error).message)
  }
}

// ---- drawing
function part(p: ContentPart): string {
  if (p.kind === 'text') return `<div class="md">${markdown(p.text)}</div>`
  if (p.kind === 'thinking') return p.text.trim() ? `<details class="thinking"><summary>Thinking</summary><div class="md">${markdown(p.text)}</div></details>` : ''
  const input = p.input ?? safeJson(p.inputJsonPartial)
  const label = toolSummary(p.name, input)
  const file = filePath(input)
  const st = !p.done ? 'running' : p.isError ? 'error' : 'done'
  const diff = p.patch?.length
    ? `<pre class="diff">${p.patch
        .flatMap((h) => h.lines)
        .slice(0, 400)
        .map((l) => `<span class="${l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : ''}">${esc(l)}</span>`)
        .join('\n')}</pre>`
    : ''
  const result = p.result ? `<pre class="result">${esc(p.result.length > 6000 ? p.result.slice(0, 6000) + '\n…' : p.result)}</pre>` : ''
  return `<details class="tool ${st}" data-tool="${esc(p.toolUseId)}"${opened.has(p.toolUseId) ? ' open' : ''}><summary><span class="dot"></span><span class="tool-name">${esc(label)}</span>${
    file ? `<a class="open" data-open="${esc(file)}" title="Open in the editor">↗</a>` : ''
  }${p.done && !diff ? `<span class="preview">${esc(resultPreview(p.result))}</span>` : ''}</summary>${diff}${result}</details>`
}

function safeJson(s?: string): unknown {
  try {
    return s ? JSON.parse(s) : undefined
  } catch {
    return undefined
  }
}

function filePath(input: unknown): string {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const p = i.file_path ?? i.filePath ?? i.notebook_path
  return typeof p === 'string' && /^([a-zA-Z]:)?[\\/]/.test(p) ? p : ''
}

function message(m: ChatMessage): string {
  if (m.parentToolUseId) return ''
  if (m.role === 'user') {
    const text = m.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('')
    return `<div class="msg user"><div class="bubble">${esc(text)}${m.images ? `<div class="muted">${m.images} image${m.images === 1 ? '' : 's'}</div>` : ''}</div></div>`
  }
  if (m.role === 'error') return `<div class="msg error">${esc(m.parts.map((p) => (p.kind === 'text' ? p.text : '')).join(''))}</div>`
  if (m.role === 'system') return ''
  return `<div class="msg assistant">${m.parts.map(part).join('')}</div>`
}

function permissionCard(p: PermissionRequest): string {
  const what = p.title || toolSummary(p.toolName, p.input, 200)
  const cmd = typeof p.input.command === 'string' ? `<pre class="result">${esc(p.input.command)}</pre>` : ''
  return `<div class="permission" data-req="${esc(p.requestId)}">
<div class="perm-title">${esc(p.guard ? `Command guard: ${p.guard.label}` : 'Claude wants to')}</div>
<div class="perm-what">${esc(what)}</div>${cmd}${p.decisionReason ? `<div class="muted">${esc(p.decisionReason)}</div>` : ''}
<div class="perm-buttons"><button data-perm="allow">Allow</button>${p.hasSuggestions ? '<button class="secondary" data-perm="always">Always allow</button>' : ''}<button class="secondary" data-perm="deny">Deny</button></div></div>`
}

const MODES: [PermissionModeUI, string][] = [
  ['default', 'Ask before edits'],
  ['acceptEdits', 'Edit automatically'],
  ['plan', 'Plan first'],
  ['bypassPermissions', 'Full access']
]

let lastChat: string | null = null
let built = false
const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T

/** the parts that stay put while Claude streams (so typing in the reply box isn't disturbed) */
function build(): void {
  app.innerHTML = `<div class="top"><select id="chat" title="Your chats"></select>
<button class="icon" data-act="new" id="new">＋</button></div>
<div id="banners"></div>
<div class="log"></div>
<div id="perms"></div>
<div class="composer">
<textarea id="input" rows="3"></textarea>
<div class="row" id="controls"></div>
<div class="foot muted"><span id="who"></span> · <a data-act="signOut">Sign out</a></div></div>`
  built = true
}

function render(scrollDown = false): void {
  if (!state.signedIn) {
    built = false
    app.innerHTML = `<div class="welcome"><h2>Photon</h2>
<p>Your Photon’s chats, here in VS Code.</p>
<p class="muted">On your Photon, open <b>Account → Apps</b>, make an app key, then sign in with it and your Photon’s address.</p>
${state.error ? `<p class="error">${esc(state.error)}</p>` : ''}
<button data-act="signIn">Sign in</button>${state.server ? ` <button class="secondary" data-act="openServer">Open Account → Apps</button>` : ''}</div>`
    return
  }
  if (!built) build()
  const m = meta()
  const busy = running()
  $('#chat').innerHTML =
    (chatId ? '' : '<option value="" selected>New chat</option>') +
    sessions
      .slice(0, 60)
      .map((s) => `<option value="${esc(s.id)}"${s.id === chatId ? ' selected' : ''}>${esc(s.title || 'New chat')}</option>`)
      .join('')
  $('#new').title = `New chat in ${state.folder || 'your Photon’s folder'}`
  $('#banners').innerHTML =
    (!state.connected ? `<div class="banner">Reconnecting to ${esc(state.server)}…${state.error ? ` ${esc(state.error)}` : ''}</div>` : '') +
    (notice ? `<div class="banner error">${esc(notice)}</div>` : '')
  const log = $('.log')
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40
  log.innerHTML =
    (history.length
      ? history.map(message).join('')
      : `<div class="empty"><p>Ask anything. New chats start in</p><code>${esc(m?.cwd || state.folder || 'your Photon’s folder')}</code></div>`) +
    (busy ? '<div class="working"><span class="spinner"></span>Working…</div>' : '')
  if (scrollDown || chatId !== lastChat || atBottom) log.scrollTop = log.scrollHeight
  lastChat = chatId
  $('#perms').innerHTML = permissions
    .filter((p) => p.sessionId === chatId)
    .map(permissionCard)
    .join('')
  const input = $<HTMLTextAreaElement>('#input')
  input.placeholder = busy ? 'Claude is working. Your message waits for it.' : 'Message Photon (Enter to send, Shift+Enter for a new line)'
  if (input.value !== draft) input.value = draft
  $('#controls').innerHTML = `${
    m ? `<select id="mode" title="What Claude may do">${MODES.map(([v, l]) => `<option value="${v}"${m.permissionMode === v ? ' selected' : ''}>${l}</option>`).join('')}</select>` : ''
  }${m && models.length ? `<select id="model" title="Model">${models.map((x) => `<option value="${esc(x.value)}"${m.model === x.value ? ' selected' : ''}>${esc(x.displayName)}</option>`).join('')}</select>` : ''}
<span class="grow"></span>${busy ? '<button class="secondary" data-act="stop">Stop</button>' : ''}<button data-act="send">Send</button>`
  $('#who').textContent = `${state.user ?? ''} · ${state.server}`
  if (scrollDown) {
    input.focus()
    input.selectionStart = input.selectionEnd = input.value.length
  }
}

// streaming replies redraw at most once a frame
let queued = false
function soon(): void {
  if (queued) return
  queued = true
  requestAnimationFrame(() => {
    queued = false
    render()
  })
}

// ---- events from the page
app.addEventListener('click', (ev) => {
  const t = ev.target as HTMLElement
  const open = t.closest<HTMLElement>('[data-open]')
  if (open) {
    ev.preventDefault()
    vscode.postMessage({ type: 'openFile', path: open.dataset.open })
    return
  }
  const perm = t.closest<HTMLElement>('[data-perm]')
  if (perm) {
    const card = perm.closest<HTMLElement>('[data-req]')!
    const req = permissions.find((p) => p.requestId === card.dataset.req)
    if (!req) return
    const d = perm.dataset.perm === 'deny' ? { behavior: 'deny' } : { behavior: 'allow', always: perm.dataset.perm === 'always' }
    permissions = permissions.filter((p) => p !== req)
    render()
    void call('respond', req.sessionId, req.requestId, d).catch((e: Error) => show(e.message))
    return
  }
  const act = t.closest<HTMLElement>('[data-act]')?.dataset.act
  if (act === 'signIn' || act === 'signOut' || act === 'openServer') vscode.postMessage({ type: act })
  else if (act === 'new') void newChat().catch((e: Error) => show(e.message))
  else if (act === 'send') void sendDraft()
  else if (act === 'stop' && chatId) void call('interrupt', chatId).catch((e: Error) => show(e.message))
})

app.addEventListener(
  'toggle',
  (ev) => {
    const d = ev.target as HTMLDetailsElement
    const id = d.dataset?.tool
    if (!id) return
    if (d.open) opened.add(id)
    else opened.delete(id)
  },
  true
)

app.addEventListener('change', (ev) => {
  const t = ev.target as HTMLSelectElement
  if (t.id === 'chat') void openChat(t.value || null)
  else if (t.id === 'mode' && chatId) void call('setMode', chatId, t.value).catch((e: Error) => show(e.message))
  else if (t.id === 'model' && chatId) void call('setModel', chatId, t.value).catch((e: Error) => show(e.message))
})

app.addEventListener('input', (ev) => {
  const t = ev.target as HTMLTextAreaElement
  if (t.id === 'input') draft = t.value
})

app.addEventListener('keydown', (ev) => {
  const t = ev.target as HTMLElement
  if (t.id === 'input' && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault()
    void sendDraft()
  }
})

// ---- messages from the extension
window.addEventListener('message', (ev: MessageEvent) => {
  const m = ev.data as { type: string; [k: string]: unknown }
  if (m.type === 'result') {
    const w = waiting.get(m.id as number)
    waiting.delete(m.id as number)
    if (m.ok) w?.ok(m.value)
    else w?.fail(new Error(String(m.error)))
  } else if (m.type === 'state') {
    const was = state.signedIn
    state = m as unknown as State
    if (state.signedIn && !was) {
      void refreshSessions()
        .then(() => openChat(chatId && sessions.some((s) => s.id === chatId) ? chatId : null))
        .catch((e: Error) => show(e.message))
    } else render()
  } else if (m.type === 'insert') {
    draft = (draft && !draft.endsWith('\n') ? draft + '\n' : draft) + String(m.text)
    render()
    const input = document.getElementById('input') as HTMLTextAreaElement | null
    input?.focus()
  } else if (m.type === 'newChat') {
    void openChat(null)
  } else if (m.type === 'event') onEvent(m.e as AgentEvent)
})

function onEvent(e: AgentEvent): void {
  if (e.type === 'permission') {
    if (!permissions.some((p) => p.requestId === e.request.requestId)) permissions.push(e.request)
    return soon()
  }
  if (e.type === 'permission-cancel') {
    permissions = permissions.filter((p) => p.requestId !== e.requestId)
    return soon()
  }
  if (e.type === 'meta') {
    const i = sessions.findIndex((s) => s.id === e.meta.id)
    if (i >= 0) sessions[i] = e.meta
    else sessions.unshift(e.meta)
    return soon()
  }
  if (!('sessionId' in e) || !e.sessionId) return
  if (e.type === 'status') status[e.sessionId] = e.status
  if (e.type === 'synced' && e.removed) sessions = sessions.filter((s) => s.id !== e.sessionId)
  if (e.sessionId !== chatId) return soon()
  if (e.type === 'history-reset') history = e.history
  else if (e.type === 'error') notice = e.text
  else if (e.type === 'turn-done' && e.isError && e.errorText) notice = e.errorText
  else history = applyEvent(history, e)
  soon()
}

vscode.postMessage({ type: 'ready' })
render()
