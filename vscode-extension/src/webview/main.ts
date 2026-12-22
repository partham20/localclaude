// The Photon chat page in VS Code (the side bar's copy, or an editor tab's): pick or start a chat,
// follow Claude's reply as it streams, answer its permission questions, and send messages.
// Everything goes through the extension (which holds the app key); this page never talks to the
// server itself.
//
// Drawing: the conversation is a flat list of blocks (a message you sent, or one part of a reply),
// each with a key. A redraw only replaces the blocks whose HTML changed, so a streaming reply doesn't
// disturb the rest of the chat: open tool rows, selected text and the scroll position stay put.
import { applyEvent } from '../../../src/shared/reducer'
import { resultPreview, toolSummary } from '../../../src/shared/clientText'
import type { AgentEvent, Attachment, ChatMessage, ContentPart, DiffHunk, Engine, PermissionModeUI, PermissionRequest, SessionMeta, SlashCommandInfo } from '../../../src/shared/types'
import { ENGINES } from '../../../src/shared/deepseek'
import { engineFeature, type FeatureMap } from '../../../src/shared/features'
import type { SkillInfo } from '../../../src/shared/extensions'
import { icons, mark } from './icons'
import { codeBlock, esc, highlight, markdown } from './markdown'

declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): unknown; setState(s: unknown): void }
declare global {
  interface Window {
    PHOTON_BOOT?: { host: 'sidebar' | 'tab'; chatId: string | null; colors?: Colors }
  }
}
const vscode = acquireVsCodeApi()
const boot = window.PHOTON_BOOT ?? { host: 'sidebar', chatId: null }

interface Colors {
  reply: string
  accent: string
}

/** Settings → Photon: the reply text colour ('' = the theme's) and the accent ('' = Photon's, 'theme' = the theme's button colour). */
export function colorVars(c: Colors | undefined, valid: (v: string) => boolean): Record<string, string | null> {
  const ok = (v: string | undefined): string | null => (v && valid(v) ? v : null)
  const accent = c?.accent === 'theme' ? 'var(--vscode-button-background)' : ok(c?.accent)
  return {
    '--reply-fg': ok(c?.reply),
    '--accent': accent,
    '--accent-hover': accent ? `color-mix(in srgb, ${accent} 85%, var(--fg))` : null,
    '--accent-soft': accent ? `color-mix(in srgb, ${accent} 14%, transparent)` : null,
    '--accent-text': c?.accent === 'theme' ? 'var(--vscode-button-foreground)' : accent ? 'var(--vscode-button-foreground, #fff)' : null
  }
}

function applyColors(c: Colors | undefined): void {
  const valid = (v: string): boolean => typeof CSS !== 'undefined' && CSS.supports('color', v)
  for (const [k, v] of Object.entries(colorVars(c, valid))) {
    if (v) document.body.style.setProperty(k, v)
    else document.body.style.removeProperty(k)
  }
}
applyColors(boot.colors)
const isTab = boot.host === 'tab'

interface State {
  server: string
  signedIn: boolean
  user?: string
  connected: boolean
  error: string
  folder: string
  otherEngines: boolean
  /** what's on for you on the server (Admin → Features) */
  can?: Partial<FeatureMap>
  maximized: boolean
  signingIn?: boolean
}
interface Saved {
  chatId?: string | null
  draft?: string
  mode?: PermissionModeUI
  model?: string
}
type Tool = Extract<ContentPart, { kind: 'tool' }>

const saved = (vscode.getState() as Saved | undefined) ?? {}
let state: State = { server: '', signedIn: false, connected: false, error: '', folder: '', otherEngines: true, maximized: false }
let sessions: SessionMeta[] = []
let chatId: string | null = boot.chatId ?? saved.chatId ?? null
let history: ChatMessage[] = []
const status: Record<string, string> = {}
let permissions: PermissionRequest[] = []
let models: { value: string; displayName: string; description?: string }[] = []
let notice = ''
let draft = saved.draft ?? ''
let images: Attachment[] = []
/** mode and model for a chat that doesn't exist yet (used when your first message makes it) */
let nextMode: PermissionModeUI = saved.mode ?? 'default'
let nextModel = saved.model ?? ''
let editor: { file: string | null; lines?: [number, number] | null } = { file: null }
/** tool rows you opened (or closed) stay that way while the reply streams */
const toggled = new Map<string, boolean>()
let historyOpen = false
let historyQuery = ''
let historyIndex = 0
let renaming: string | null = null
let confirmDelete: string | null = null
let loading = false
let startedAt = 0

const MODES: { value: PermissionModeUI; label: string; short: string; hint: string; icon: string }[] = [
  { value: 'default', label: 'Ask before edits', short: 'Ask first', hint: 'Claude asks before changing files or running commands', icon: icons.hand },
  { value: 'acceptEdits', label: 'Edit automatically', short: 'Auto-edit', hint: 'File edits go through; commands still ask', icon: icons.bolt },
  { value: 'plan', label: 'Plan mode', short: 'Plan', hint: 'Claude looks around and proposes a plan, changing nothing', icon: icons.plan },
  { value: 'auto', label: 'Auto', short: 'Auto', hint: 'A safety check approves or blocks each action for you', icon: icons.shield },
  { value: 'bypassPermissions', label: 'Full access', short: 'Full access', hint: 'No questions, except what the command guard stops', icon: icons.unlock }
]
/** Shift+Tab cycles these; Full access is only in the menu */
const CYCLE: PermissionModeUI[] = ['default', 'acceptEdits', 'plan', 'auto']
/** harnesses you hid in Photon's Settings (the server keeps them) */
let hiddenEngines: Engine[] = []
/** slash commands each chat's Claude Code reported, and your skills (the server's, and your own) */
const chatCommands: Record<string, SlashCommandInfo[]> = {}
let skills: SkillInfo[] = []
let skillsLoaded = false
/** the company model's menu (empty until an admin switches it on, or when it's off for you) */
let companyMenu: { value: string; displayName: string; description: string }[] = []
const VERBS = ['Thinking', 'Entangling', 'Refracting', 'Tunnelling', 'Resonating', 'Interfering', 'Superposing', 'Measuring']
const TIPS = [
  'Press <kbd>Shift</kbd><kbd>Tab</kbd> to switch between asking first, editing automatically and planning.',
  'Select code and press <kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>P</kbd> to ask about it.',
  'Paste a screenshot into the reply box to show it to Claude.',
  'Drag a file here with <kbd>Shift</kbd> held to mention it.',
  'Open Photon in its own tab and make it fill the window with the ⤢ button.'
]
const SUGGESTIONS = ['Explain the open file', 'Find bugs in my selection', 'Write tests for this file', 'What changed recently in this repo?']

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
const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => app.querySelector(sel) as T
const meta = (): SessionMeta | undefined => sessions.find((s) => s.id === chatId)
const running = (): boolean => !!chatId && (status[chatId] === 'running' || status[chatId] === 'starting')
const engineOf = (m?: SessionMeta): Engine => m?.engine ?? 'claude'
const engineName = (e: Engine): string => ENGINES.find((x) => x.value === e)?.label ?? e
const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

function save(): void {
  vscode.setState({ chatId, draft, mode: nextMode, model: nextModel } satisfies Saved)
}

function show(text: string): void {
  notice = text
  renderBanners()
}

async function refreshSessions(): Promise<void> {
  sessions = (await call<SessionMeta[]>('listSessions')).filter((s) => !s.design && !s.temporary).sort((a, b) => b.updatedAt - a.updatedAt)
}

async function openChat(id: string | null): Promise<void> {
  chatId = id
  history = []
  notice = ''
  historyOpen = false
  save()
  if (id) {
    loading = true
    renderAll()
    try {
      history = await call<ChatMessage[]>('history', id)
      status[id] = (await call<boolean>('isRunning', id)) ? 'running' : 'idle'
      if (status[id] === 'running' && !startedAt) startedAt = Date.now()
    } catch (e) {
      notice = (e as Error).message
      chatId = null
      save()
    }
    loading = false
  }
  await loadModels()
  stick = true
  renderAll()
  focusInput()
}

async function loadModels(): Promise<void> {
  const engine = engineOf(meta())
  try {
    companyMenu = await call<typeof companyMenu>('companyModels').catch(() => [])
    hiddenEngines = (await call<{ hiddenEngines?: Engine[] }>('getSettings').catch(() => null))?.hiddenEngines ?? hiddenEngines
    models =
      engine === 'company'
        ? companyMenu
        : engine === 'gemini' || engine === 'codex'
          ? [{ value: '', displayName: 'Default', description: 'Its own default model' }, ...(await call<typeof models>('engineModels', engine).catch(() => []))]
          : await call(engine === 'deepseek' ? 'deepseekModels' : engine === 'opencode' ? 'opencodeModels' : 'listModels')
  } catch {
    models = []
  }
}

/** a harness this chat may switch to: on for you (Admin → Features), set up, and not hidden by you */
function canSwitchTo(e: Engine, current: Engine): boolean {
  if (e === current) return false
  if (e === 'claude') return true
  const need = engineFeature(e)
  if (need && state.can?.[need] === false) return false
  if (need === 'otherEngines' && !state.otherEngines) return false
  if (e === 'company' && !companyMenu.length) return false
  return !hiddenEngines.includes(e)
}

/** what "/" offers: the chat's own commands once Claude Code has reported them, else your skills */
function slashChoices(): SlashCommandInfo[] {
  if (engineOf(meta()) !== 'claude') return []
  const own = (chatId && chatCommands[chatId]) || []
  const seen = new Set(own.map((c) => c.name))
  const fromSkills = skills.filter((k) => k.enabled !== false && !seen.has(k.id)).map((k) => ({ name: k.id, description: k.description, argumentHint: '' }))
  return [...own, ...fromSkills]
}

async function loadSkills(): Promise<void> {
  if (skillsLoaded) return
  skillsLoaded = true
  skills = await call<SkillInfo[]>('listSkills').catch(() => [])
}

/** typing "/name" at the start of the reply box: a menu of matching commands and skills */
function slashMenu(): void {
  const input = document.getElementById('input') as HTMLTextAreaElement | null
  const m = /^\/(\S*)$/.exec(draft)
  if (!input || !m) {
    if (slashOpen) closeMenu()
    return
  }
  void loadSkills().then(() => {
    if (!/^\/\S*$/.test(draft)) return
    const q = (/^\/(\S*)$/.exec(draft)?.[1] ?? '').toLowerCase()
    const all = slashChoices()
    const starts = all.filter((c) => c.name.toLowerCase().startsWith(q))
    const contains = q ? all.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q)) : []
    const hits = [...starts, ...contains].slice(0, 12)
    if (!hits.length) {
      if (slashOpen) closeMenu()
      return
    }
    slashOpen = true
    openMenu(
      input,
      hits.map((c) => ({
        label: '/' + c.name,
        hint: c.description || c.argumentHint || undefined,
        section: 'Commands and skills',
        run: () => {
          draft = '/' + c.name + ' '
          save()
          renderComposer()
          focusInput()
        }
      })),
      true
    )
  })
}
let slashOpen = false

async function newChat(): Promise<SessionMeta> {
  const m = await call<SessionMeta>('createSession', state.folder || undefined)
  sessions = [m, ...sessions.filter((s) => s.id !== m.id)]
  chatId = m.id
  if (nextMode !== m.permissionMode) await call('setMode', m.id, nextMode).catch(() => undefined)
  if (nextModel && nextModel !== m.model) await call('setModel', m.id, nextModel).catch(() => undefined)
  await openChat(m.id)
  return m
}

async function sendDraft(): Promise<void> {
  const text = draft.trim()
  if (!text && !images.length) return
  const attachments = images
  try {
    const id = chatId ?? (await newChat()).id
    draft = ''
    images = []
    save()
    stick = true
    if (!running()) startedAt = Date.now()
    renderComposer()
    await call('send', { sessionId: id, text, attachments })
  } catch (e) {
    images = attachments
    show((e as Error).message)
  }
}

// ---- the conversation as blocks
interface Block {
  key: string
  html: string
}

function toolIcon(name: string): string {
  if (/^(Bash|BashOutput|KillShell|PowerShell|shell)/i.test(name)) return icons.terminal
  if (/^(Read|Write|Edit|MultiEdit|NotebookEdit|str_replace|create_file|view)/i.test(name)) return icons.file
  if (/^(Grep|Glob|LS|Search|find)/i.test(name)) return icons.search
  if (/^Web/i.test(name)) return icons.globe
  if (/^TodoWrite/i.test(name)) return icons.list
  if (/^(Task|Agent)/i.test(name)) return icons.agent
  return icons.tool
}

function safeJson(s?: string): unknown {
  try {
    return s ? JSON.parse(s) : undefined
  } catch {
    return undefined
  }
}

const field = (input: unknown, ...keys: string[]): string => {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  for (const k of keys) if (typeof i[k] === 'string') return i[k] as string
  return ''
}

/** The lines of a diff with their old and new line numbers. */
function diffRows(p: Tool, input: unknown): { rows: { kind: '+' | '-' | ' ' | '@'; text: string; o?: number; n?: number }[]; adds: number; dels: number; before: string; after: string } {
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
    const oldS = field(input, 'old_string', 'oldString')
    const newS = field(input, 'new_string', 'newString')
    if (/^(Write|create_file)/i.test(p.name) && content) {
      content.split('\n').forEach((t, i) => rows.push({ kind: '+', text: t, n: i + 1 }))
      adds = rows.length
      after.push(content)
    } else if (oldS || newS) {
      for (const t of oldS ? oldS.split('\n') : []) rows.push({ kind: '-', text: t }), dels++
      for (const t of newS ? newS.split('\n') : []) rows.push({ kind: '+', text: t }), adds++
      before.push(oldS)
      after.push(newS)
    }
  }
  return { rows, adds, dels, before: before.join('\n'), after: after.join('\n') }
}

function diffTable(rows: ReturnType<typeof diffRows>['rows'], lang: string, limit = 400): string {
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

const langOf = (path: string): string => (/\.([\w]+)$/.exec(path)?.[1] ?? '').toLowerCase()

function todoList(input: unknown): string {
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

function toolBlock(p: Tool): string {
  const input = p.input ?? safeJson(p.inputJsonPartial)
  const st = !p.done ? 'running' : p.isError ? 'error' : 'done'
  const name = p.name.replace(/^mcp__([^_]+(?:_[^_]+)*)__/, '$1 · ')
  const file = field(input, 'file_path', 'filePath', 'notebook_path', 'path')
  const isEdit = /^(Edit|MultiEdit|Write|NotebookEdit|str_replace|create_file)/i.test(p.name)

  if (/^TodoWrite/i.test(p.name)) return `<div class="tool todo ${st}"><div class="tool-head"><span class="ti">${icons.list}</span><span class="tn">To-dos</span></div>${todoList(input)}</div>`

  if (isEdit && file) {
    const d = diffRows(p, input)
    const open = toggled.get(p.toolUseId) ?? true
    return `<details class="tool edit ${st}" data-tool="${esc(p.toolUseId)}"${open ? ' open' : ''}>
<summary><span class="ti">${icons.file}</span><span class="tn">${esc(/^Write|create_file/i.test(p.name) ? 'Write' : 'Edit')}</span><a class="ta path" data-open="${esc(file)}" title="${esc(file)}">${esc(base(file))}</a>${
      d.adds || d.dels ? `<span class="counts"><span class="plus">+${d.adds}</span> <span class="minus">−${d.dels}</span></span>` : ''
    }<span class="grow"></span>${
      d.rows.length ? `<button class="ghost mini" data-diff="${esc(p.toolUseId)}" title="Open in VS Code’s diff editor">${icons.diff}<span>Diff</span></button>` : ''
    }</summary>${d.rows.length ? diffTable(d.rows, langOf(file)) : ''}${p.isError && p.result ? `<pre class="result error">${esc(p.result.slice(0, 4000))}</pre>` : ''}</details>`
  }

  const open = toggled.get(p.toolUseId) ?? false
  const label = toolSummary(p.name, input, 400)
  const arg = label.startsWith(p.name.replace(/^mcp__([^_]+(?:_[^_]+)*)__/, '$1: ') + '(') ? label.slice(label.indexOf('(') + 1, -1) : ''
  const cmd = field(input, 'command')
  const body =
    (cmd ? `<pre class="cmd"><span class="prompt">$</span> ${esc(cmd)}</pre>` : '') +
    (p.result ? `<pre class="result${p.isError ? ' error' : ''}">${esc(p.result.length > 8000 ? p.result.slice(0, 8000) + '\n…' : p.result)}</pre>` : '')
  return `<details class="tool ${st}" data-tool="${esc(p.toolUseId)}"${open ? ' open' : ''}>
<summary><span class="ti">${toolIcon(p.name)}</span><span class="tn">${esc(name)}</span>${
    arg ? (file ? `<a class="ta path" data-open="${esc(file)}" title="${esc(file)}">${esc(arg)}</a>` : `<span class="ta">${esc(arg)}</span>`) : ''
  }${p.done && p.result && !cmd ? `<span class="preview">${esc(resultPreview(p.result, 90))}</span>` : ''}${body ? `<span class="chev">${icons.chevronRight}</span>` : ''}</summary>${body}</details>`
}

function partBlock(p: ContentPart): string {
  if (p.kind === 'text') return p.text.trim() ? `<div class="md">${markdown(p.text)}</div>` : ''
  if (p.kind === 'thinking')
    return p.text.trim() ? `<details class="thinking"><summary>${icons.brain}<span>Thinking</span><span class="chev">${icons.chevronRight}</span></summary><div class="md">${markdown(p.text)}</div></details>` : ''
  return toolBlock(p)
}

function blocks(): Block[] {
  const out: Block[] = []
  const busy = running()
  for (const m of history) {
    if (m.parentToolUseId || m.role === 'system') continue
    if (m.role === 'user') {
      const text = m.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('')
      const n = m.images ?? m.imageRefs?.length ?? 0
      out.push({
        key: m.id,
        html: `<div class="b user"><div class="bubble">${esc(text)}${n ? `<div class="imgs">${n} image${n === 1 ? '' : 's'}</div>` : ''}</div></div>`
      })
    } else if (m.role === 'error') {
      out.push({ key: m.id, html: `<div class="b err">${esc(m.parts.map((p) => (p.kind === 'text' ? p.text : '')).join(''))}</div>` })
    } else {
      m.parts.forEach((p, i) => {
        const html = partBlock(p)
        if (html) out.push({ key: `${m.id}:${i}`, html: `<div class="b ai ${p.kind}">${html}</div>` })
      })
    }
  }
  // the reply that is still coming in gets a blinking caret
  const last = out[out.length - 1]
  if (busy && last && last.html.startsWith('<div class="b ai text">')) last.html = last.html.replace('<div class="b ai text">', '<div class="b ai text streaming">')
  if (busy)
    out.push({
      key: 'working',
      html: `<div class="b working">${mark(18, true)}<span class="verb shimmer">${VERBS[0]}…</span><span class="elapsed muted"></span><span class="muted esc-hint"><kbd>Esc</kbd> to stop</span></div>`
    })
  return out
}

function emptyState(): string {
  const m = meta()
  const where = m?.cwd || state.folder
  const tip = TIPS[Math.floor(Date.now() / 86400000) % TIPS.length]
  return `<div class="empty"><div class="hero-mark">${mark(64)}</div><div class="wordmark">Photon</div>
<p class="muted">${loading ? 'Opening the chat…' : `Ask anything. ${where ? `Works in <code title="${esc(where)}">${esc(base(where))}</code>` : 'Works in your Photon’s folder'}${m && engineOf(m) !== 'claude' ? ` with ${esc(engineName(engineOf(m)))}` : ''}.`}</p>
${loading ? '' : `<div class="suggest">${SUGGESTIONS.map((s) => `<button class="chip" data-suggest="${esc(s)}">${esc(s)}</button>`).join('')}</div><p class="tip muted">${tip}</p>`}</div>`
}

// ---- drawing
let built = false
let stick = true

function shell(): void {
  app.innerHTML = `<div class="shell${isTab ? ' tab' : ''}">
<header class="bar">
  <button class="title-btn" data-act="history" title="Your chats"><span class="title-mark">${mark(16)}</span><span id="title" class="title"></span><span class="chev">${icons.chevron}</span></button>
  <span class="grow"></span>
  <button class="icon" data-act="history" title="Chat history">${icons.history}</button>
  <button class="icon" data-act="new" title="New chat">${icons.newChat}</button>
  ${
    isTab
      ? `<button class="icon" data-act="toSidebar" title="Move to the side bar">${icons.sidebar}</button><button class="icon" id="max" data-act="maximize" title="Fill the window">${icons.maximize}</button>`
      : `<button class="icon" data-act="toTab" title="Open in an editor tab">${icons.beside}</button><button class="icon" data-act="toFull" title="Open full screen">${icons.maximize}</button>`
  }
  <button class="icon" data-act="more" title="More">${icons.more}</button>
</header>
<div id="banners"></div>
<main class="log" id="log"><div class="col" id="blocks"></div></main>
<button class="jump" id="jump" data-act="jump" title="Jump to the latest">${icons.arrowDown}</button>
<div class="dock"><div class="col">
  <div id="perms"></div>
  <div class="composer" id="composer">
    <div class="thumbs" id="thumbs"></div>
    <textarea id="input" rows="1" spellcheck="true"></textarea>
    <div class="composer-bar">
      <button class="icon" data-act="attach" title="Add files">${icons.plus}</button>
      <button class="ctx" id="ctx" data-act="addFile"></button>
      <span class="grow"></span>
      <button class="pill" id="model" data-act="modelMenu"></button>
      <button class="pill" id="mode" data-act="modeMenu"></button>
      <button class="send" id="send" data-act="send"></button>
    </div>
  </div>
  <div class="hint muted" id="hint"></div>
</div></div>
<div class="history" id="history" hidden></div>
<div class="menu" id="menu" hidden></div>
</div>`
  built = true
  const log = $('#log')
  log.addEventListener(
    'scroll',
    () => {
      stick = log.scrollHeight - log.scrollTop - log.clientHeight < 48
      $('#jump').classList.toggle('on', !stick)
    },
    { passive: true }
  )
}

function renderAll(): void {
  if (!state.signedIn) return renderWelcome()
  if (!built) shell()
  renderHeader()
  renderBanners()
  renderLog()
  renderComposer()
  renderHistory()
}

function renderWelcome(): void {
  built = false
  app.innerHTML = `<div class="welcome"><div class="hero-mark">${mark(72, !!state.signingIn)}</div><div class="wordmark">Photon</div>
<p>Your Photon’s chats, right beside your code.</p>
${
  state.signingIn
    ? `<p class="waiting"><span class="spinner"></span>Waiting for your browser… Sign in there and allow VS Code.</p>
<p class="muted small">If your Photon says it’s waiting for an admin to approve this device, ask them: you come back here once they do. If the browser asks to open VS Code, allow it. <a data-act="cancelSignIn">Cancel</a></p>`
    : '<p class="muted small">Sign in on your Photon in the browser and allow VS Code. You’ll come straight back here.</p>'
}
${state.error ? `<p class="error">${esc(state.error)}</p>` : ''}
<div class="actions"><button class="primary" data-act="signIn">${state.signingIn ? 'Open the browser again' : 'Sign in with your browser'}</button></div>
<p class="alt muted small">Or <a data-act="signInKey">use an app key</a> from Account → Apps.</p></div>`
}

let lastTitle = ''
function renderHeader(): void {
  const m = meta()
  const title = m?.title || 'New chat'
  $('#title').textContent = title
  if (title !== lastTitle && isTab) vscode.postMessage({ type: 'title', title })
  lastTitle = title
  const max = document.getElementById('max')
  if (max) {
    max.innerHTML = state.maximized ? icons.minimize : icons.maximize
    max.title = state.maximized ? 'Restore the layout' : 'Fill the window'
  }
}

function renderBanners(): void {
  if (!built) return
  $('#banners').innerHTML =
    (!state.connected ? `<div class="banner"><span class="spinner"></span>Reconnecting to ${esc(state.server)}…${state.error ? ` <span class="muted">${esc(state.error)}</span>` : ''}</div>` : '') +
    (notice ? `<div class="banner error"><span class="grow">${esc(notice)}</span><button class="icon" data-act="dismiss" title="Dismiss">${icons.close}</button></div>` : '')
}

const drawn = new Map<string, { html: string; el: HTMLElement }>()
let emptyShown = false

function renderLog(): void {
  const host = $('#blocks')
  const log = $('#log')
  const list = blocks()
  if (!list.length) {
    if (!emptyShown || loading) {
      host.innerHTML = emptyState()
      drawn.clear()
      emptyShown = true
    }
    return
  }
  if (emptyShown) {
    host.innerHTML = ''
    emptyShown = false
  }
  const keep = new Set(list.map((b) => b.key))
  for (const [k, d] of drawn) if (!keep.has(k)) d.el.remove(), drawn.delete(k)
  let prev: Element | null = null
  for (const b of list) {
    let d = drawn.get(b.key)
    if (!d) {
      const el = toEl(b.html)
      el.classList.add('enter')
      d = { html: b.html, el }
      drawn.set(b.key, d)
    } else if (d.html !== b.html) {
      const el = toEl(b.html)
      d.el.replaceWith(el)
      d = { html: b.html, el }
      drawn.set(b.key, d)
    }
    const want: Element | null = prev ? prev.nextElementSibling : host.firstElementChild
    if (want !== d.el) host.insertBefore(d.el, want)
    prev = d.el
  }
  // a new turn starts a new group (for spacing)
  let after = false
  for (const el of host.children) {
    const ai = el.classList.contains('ai') || el.classList.contains('working')
    el.classList.toggle('first', ai && !after)
    after = ai
  }
  tickWorking()
  if (stick) log.scrollTop = log.scrollHeight
}

function toEl(html: string): HTMLElement {
  const t = document.createElement('template')
  t.innerHTML = html.trim()
  return t.content.firstElementChild as HTMLElement
}

/** the working line's verb and timer, updated in place */
function tickWorking(): void {
  const w = app.querySelector('.b.working')
  if (!w) return
  const secs = startedAt ? Math.max(0, Math.round((Date.now() - startedAt) / 1000)) : 0
  const verb = VERBS[Math.floor(secs / 4) % VERBS.length]
  const v = w.querySelector('.verb')!
  if (v.textContent !== verb + '…') v.textContent = verb + '…'
  const e = w.querySelector('.elapsed')!
  e.textContent = secs ? `${secs >= 60 ? `${Math.floor(secs / 60)}m ` : ''}${secs % 60}s` : ''
}
setInterval(tickWorking, 1000)

function permissionCard(p: PermissionRequest, index: number): string {
  const input = p.input ?? {}
  const file = field(input, 'file_path', 'filePath', 'notebook_path')
  const cmd = field(input, 'command')
  const isEdit = /^(Edit|MultiEdit|Write|NotebookEdit)/.test(p.toolName) && file
  let preview = ''
  if (cmd) preview = `<pre class="cmd"><span class="prompt">$</span> ${esc(cmd)}</pre>`
  else if (isEdit) {
    const d = diffRows({ kind: 'tool', toolUseId: p.requestId, name: p.toolName, input, done: false }, input)
    preview = `<div class="perm-file">${icons.file}<a class="path" data-open="${esc(file)}">${esc(base(file))}</a><span class="counts"><span class="plus">+${d.adds}</span> <span class="minus">−${d.dels}</span></span></div>${
      d.rows.length ? diffTable(d.rows, langOf(file), 60) : ''
    }`
  } else {
    const url = field(input, 'url', 'query', 'pattern', 'path')
    preview = url ? `<pre class="cmd">${esc(url)}</pre>` : ''
  }
  const question = p.guard
    ? `The command guard stopped this: ${esc(p.guard.label)}`
    : cmd
      ? 'Allow this command?'
      : isEdit
        ? `Make this edit to <b>${esc(base(file))}</b>?`
        : `Allow ${esc(p.displayName || p.title || p.toolName)}?`
  const opts = [
    { act: 'allow', label: 'Yes' },
    ...(p.hasSuggestions ? [{ act: 'always', label: cmd ? 'Yes, and don’t ask again for this command' : 'Yes, and don’t ask again this session' }] : []),
    { act: 'deny', label: 'No, and tell Claude what to do instead' }
  ]
  return `<div class="permission${index === 0 ? ' active' : ''}" data-req="${esc(p.requestId)}">
<div class="perm-q">${icons.shield}<span>${question}</span></div>${preview}${p.decisionReason ? `<div class="muted small">${esc(p.decisionReason)}</div>` : ''}
<div class="perm-opts">${opts.map((o, i) => `<button class="opt${i === 0 ? ' primary' : ''}" data-perm="${o.act}"><kbd>${i + 1}</kbd>${esc(o.label)}</button>`).join('')}</div></div>`
}

function modeOf(): PermissionModeUI {
  return meta()?.permissionMode ?? nextMode
}

function modelLabel(): string {
  const m = meta()
  const value = m ? m.model : nextModel
  const found = models.find((x) => x.value === value)
  const name = found?.displayName ?? (value || models[0]?.displayName || 'Default model')
  const e = engineOf(m)
  return e === 'claude' ? name : `${engineName(e)} · ${name}`
}

let lastPerms = ''
function renderComposer(): void {
  if (!built) return
  const busy = running()
  const mine = permissions.filter((p) => p.sessionId === chatId)
  const permHtml = mine.map(permissionCard).join('')
  if (permHtml !== lastPerms) {
    $('#perms').innerHTML = permHtml
    lastPerms = permHtml
  }
  $('#composer').classList.toggle('waiting', mine.length > 0)
  const input = $<HTMLTextAreaElement>('#input')
  input.placeholder = mine.length
    ? 'Answer above, or type what Claude should do instead'
    : busy
      ? 'Claude is working. Type to queue a message…'
      : chatId
        ? 'Reply to Photon…'
        : 'Ask Photon anything… (@ to add files)'
  if (input.value !== draft) input.value = draft
  autosize(input)
  $('#thumbs').innerHTML = images
    .map((a, i) => `<div class="thumb"><img src="data:${esc(a.mediaType)};base64,${a.base64}" alt=""><button class="x" data-img="${i}" title="Remove">${icons.close}</button></div>`)
    .join('')
  const ctx = $('#ctx')
  if (editor.file) {
    const lines = editor.lines ? (editor.lines[0] === editor.lines[1] ? `:${editor.lines[0]}` : `:${editor.lines[0]}-${editor.lines[1]}`) : ''
    ctx.innerHTML = `${icons.file}<span>${esc(base(editor.file))}${lines}</span>`
    ctx.title = `Add ${editor.lines ? 'the selection in ' : ''}${editor.file} to the message`
    ctx.hidden = false
  } else ctx.hidden = true
  const mode = MODES.find((x) => x.value === modeOf()) ?? MODES[0]
  const modeBtn = $('#mode')
  modeBtn.innerHTML = `${mode.icon}<span>${esc(mode.short)}</span>`
  modeBtn.className = `pill mode-${mode.value}`
  modeBtn.title = `${mode.label}: ${mode.hint} (Shift+Tab to switch)`
  $('#model').innerHTML = `<span>${esc(modelLabel())}</span>${icons.chevron}`
  const send = $('#send')
  const stop = busy && !draft.trim() && !images.length
  send.innerHTML = stop ? icons.stop : icons.send
  send.className = `send${stop ? ' stop' : ''}${!stop && !draft.trim() && !images.length ? ' idle' : ''}`
  send.title = stop ? 'Stop (Esc)' : busy ? 'Queue this message' : 'Send (Enter)'
  $('#hint').innerHTML = busy
    ? '<kbd>Esc</kbd> stop · <kbd>Enter</kbd> queue a message'
    : '<kbd>Enter</kbd> send · <kbd>Shift</kbd><kbd>Enter</kbd> new line · <kbd>Shift</kbd><kbd>Tab</kbd> mode'
}

function autosize(t: HTMLTextAreaElement): void {
  t.style.height = 'auto'
  t.style.height = Math.min(t.scrollHeight, Math.max(160, window.innerHeight * 0.4)) + 'px'
}

function group(ts: number): string {
  const d = new Date(ts)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const day = 86400000
  if (d >= today) return 'Today'
  if (d.getTime() >= today.getTime() - day) return 'Yesterday'
  if (d.getTime() >= today.getTime() - 7 * day) return 'Previous 7 days'
  if (d.getTime() >= today.getTime() - 30 * day) return 'Previous 30 days'
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

function ago(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000)
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function filteredSessions(): SessionMeta[] {
  const q = historyQuery.trim().toLowerCase()
  return q ? sessions.filter((s) => (s.title || '').toLowerCase().includes(q) || s.cwd.toLowerCase().includes(q)) : sessions
}

function renderHistory(): void {
  if (!built) return
  const el = $('#history')
  el.hidden = !historyOpen
  app.querySelector('.shell')?.classList.toggle('history-open', historyOpen)
  if (!historyOpen) return
  const list = filteredSessions()
  historyIndex = Math.min(historyIndex, Math.max(0, list.length - 1))
  let lastGroup = ''
  const rows = list
    .slice(0, 200)
    .map((s, i) => {
      const g = group(s.updatedAt)
      const head = g !== lastGroup ? `<div class="h-group">${esc(g)}</div>` : ''
      lastGroup = g
      const e = engineOf(s)
      if (renaming === s.id)
        return `${head}<div class="h-row renaming"><input id="rename" value="${esc(s.title || '')}" data-id="${esc(s.id)}"></div>`
      return `${head}<div class="h-row${s.id === chatId ? ' current' : ''}${i === historyIndex ? ' sel' : ''}" data-chat="${esc(s.id)}">
<div class="h-main"><div class="h-title">${s.pinned ? '• ' : ''}${esc(s.title || 'New chat')}</div><div class="h-meta muted">${esc(base(s.cwd))}${e !== 'claude' ? ` · <span class="badge">${esc(engineName(e))}</span>` : ''}${
        status[s.id] === 'running' ? ' · <span class="live">working</span>' : ''
      }</div></div>
<span class="h-time muted">${ago(s.updatedAt)}</span>
<span class="h-actions">${
        confirmDelete === s.id
          ? `<button class="danger mini" data-del="${esc(s.id)}">Delete</button>`
          : `<button class="icon" data-rename="${esc(s.id)}" title="Rename">${icons.pencil}</button><button class="icon" data-askdel="${esc(s.id)}" title="Delete">${icons.trash}</button>`
      }</span></div>`
    })
    .join('')
  const hadFocus = document.activeElement?.id === 'hsearch'
  el.innerHTML = `<div class="h-panel"><div class="h-top"><div class="search">${icons.search}<input id="hsearch" placeholder="Search chats" value="${esc(historyQuery)}"></div><button class="icon" data-act="closeHistory" title="Close (Esc)">${icons.close}</button></div>
<button class="h-new" data-act="new">${icons.plus}<span>New chat</span></button>
<div class="h-list">${rows || `<div class="muted h-none">${historyQuery ? 'No chats match.' : 'No chats yet.'}</div>`}</div></div>`
  const search = document.getElementById('hsearch') as HTMLInputElement
  if (hadFocus || !renaming) {
    search.focus()
    search.selectionStart = search.selectionEnd = search.value.length
  }
  const r = document.getElementById('rename') as HTMLInputElement | null
  if (r) {
    r.focus()
    r.select()
  }
  el.querySelector('.h-row.sel')?.scrollIntoView({ block: 'nearest' })
}

// ---- menus (model and mode)
interface MenuItem {
  label: string
  hint?: string
  icon?: string
  checked?: boolean
  section?: string
  run: () => void
}
let menuItems: MenuItem[] = []
let menuIndex = 0

/** `typing`: a menu that follows what you type (the "/" one), so the reply box keeps the focus */
function openMenu(anchor: HTMLElement, items: MenuItem[], typing = false): void {
  menuItems = items
  menuIndex = Math.max(0, items.findIndex((i) => i.checked))
  drawMenu()
  const menu = $('#menu')
  menu.hidden = false
  const a = anchor.getBoundingClientRect()
  const m = menu.getBoundingClientRect()
  menu.style.left = Math.max(8, Math.min(typing ? a.left : a.right - m.width, window.innerWidth - m.width - 8)) + 'px'
  menu.style.top = Math.max(8, a.top - m.height - 6) + 'px'
  if (!typing) menu.focus()
}

function drawMenu(): void {
  let section = ''
  $('#menu').innerHTML = menuItems
    .map((it, i) => {
      const head = it.section && it.section !== section ? `<div class="m-section">${esc(it.section)}</div>` : ''
      section = it.section ?? section
      return `${head}<button class="m-item${i === menuIndex ? ' sel' : ''}${it.checked ? ' checked' : ''}" data-mi="${i}">${it.icon ? `<span class="m-icon">${it.icon}</span>` : ''}<span class="m-text"><span>${esc(it.label)}</span>${
        it.hint ? `<span class="m-hint">${esc(it.hint)}</span>` : ''
      }</span><span class="m-check">${it.checked ? icons.check : ''}</span></button>`
    })
    .join('')
}

function closeMenu(): void {
  const menu = document.getElementById('menu')
  if (menu) menu.hidden = true
  menuItems = []
  slashOpen = false
}

async function setMode(mode: PermissionModeUI): Promise<void> {
  const m = meta()
  if (!m) {
    nextMode = mode
    save()
    return renderComposer()
  }
  m.permissionMode = mode
  renderComposer()
  await call('setMode', m.id, mode).catch((e: Error) => show(e.message))
}

function modeMenu(anchor: HTMLElement): void {
  openMenu(
    anchor,
    MODES.map((x) => ({ label: x.label, hint: x.hint, icon: x.icon, checked: x.value === modeOf(), run: () => void setMode(x.value) }))
  )
}

function modelMenu(anchor: HTMLElement): void {
  const m = meta()
  const current = m ? m.model : nextModel
  const items: MenuItem[] = models.map((x) => ({
    label: x.displayName,
    hint: x.description,
    section: engineName(engineOf(m)),
    checked: x.value === current || (!current && x === models[0]),
    run: () => {
      if (m) {
        m.model = x.value
        renderComposer()
        void call('setModel', m.id, x.value).catch((e: Error) => show(e.message))
      } else {
        nextModel = x.value
        save()
        renderComposer()
      }
    }
  }))
  if (m)
    for (const e of ENGINES)
      if (canSwitchTo(e.value, engineOf(m)))
        items.push({
          label: `Switch to ${e.label}`,
          section: 'Harness',
          hint: 'Carries on this chat there',
          run: () => {
            void call<SessionMeta>('setEngine', m.id, e.value)
              .then(async (nm) => {
                const i = sessions.findIndex((s) => s.id === nm.id)
                if (i >= 0) sessions[i] = nm
                await loadModels()
                renderComposer()
              })
              .catch((err: Error) => show(err.message))
          }
        })
  if (!items.length) items.push({ label: 'No models listed', run: () => undefined })
  openMenu(anchor, items)
}

function moreMenu(anchor: HTMLElement): void {
  const items: MenuItem[] = [
    ...(isTab
      ? [{ label: 'Open beside the editor', icon: icons.beside, run: () => vscode.postMessage({ type: 'openIn', where: 'beside', chatId }) }]
      : [
          { label: 'Open in an editor tab', icon: icons.tab, run: () => vscode.postMessage({ type: 'openIn', where: 'tab', chatId }) },
          { label: 'Open beside the editor', icon: icons.beside, run: () => vscode.postMessage({ type: 'openIn', where: 'beside', chatId }) }
        ]),
    { label: 'Open full screen', icon: icons.maximize, run: () => vscode.postMessage({ type: 'openIn', where: 'full', chatId }) },
    ...(chatId ? [{ label: 'Rename this chat', icon: icons.pencil, run: () => startRename(chatId!) }] : []),
    { label: 'Sign out', icon: icons.signOut, hint: `${state.user ?? ''} · ${state.server.replace(/^https?:\/\//, '')}`, run: () => vscode.postMessage({ type: 'signOut' }) }
  ]
  openMenu(anchor, items)
  // this menu opens downwards, under the header
  const menu = $('#menu')
  const a = anchor.getBoundingClientRect()
  menu.style.top = a.bottom + 6 + 'px'
}

function startRename(id: string): void {
  historyOpen = true
  renaming = id
  renderHistory()
}

async function finishRename(id: string, title: string): Promise<void> {
  renaming = null
  const t = title.trim()
  const s = sessions.find((x) => x.id === id)
  if (s && t && t !== s.title) {
    s.title = t
    renderHeader()
    await call('updateSession', id, { title: t }).catch((e: Error) => show(e.message))
  }
  renderHistory()
}

function focusInput(): void {
  const input = document.getElementById('input') as HTMLTextAreaElement | null
  if (!input || historyOpen) return
  input.focus()
  input.selectionStart = input.selectionEnd = input.value.length
}

function insertText(text: string, inline = false): void {
  if (inline) draft = draft && !/\s$/.test(draft) ? `${draft} ${text}` : draft + text
  else draft = (draft && !draft.endsWith('\n') ? draft + '\n' : draft) + text
  save()
  renderComposer()
  focusInput()
}

function answer(req: PermissionRequest, act: string): void {
  const d = act === 'deny' ? { behavior: 'deny', message: draft.trim() || undefined } : { behavior: 'allow', always: act === 'always' }
  if (act === 'deny' && draft.trim()) {
    draft = ''
    save()
  }
  permissions = permissions.filter((p) => p !== req)
  renderComposer()
  void call('respond', req.sessionId, req.requestId, d).catch((e: Error) => show(e.message))
}

async function copy(text: string, btn: HTMLElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const t = document.createElement('textarea')
    t.value = text
    document.body.appendChild(t)
    t.select()
    document.execCommand('copy')
    t.remove()
  }
  btn.classList.add('done')
  const was = btn.innerHTML
  btn.innerHTML = `${icons.check}<span>Copied</span>`
  setTimeout(() => {
    btn.innerHTML = was
    btn.classList.remove('done')
  }, 1200)
}

function findTool(id: string): Tool | undefined {
  for (const m of history) for (const p of m.parts) if (p.kind === 'tool' && p.toolUseId === id) return p
  return undefined
}

// ---- events from the page
app.addEventListener('click', (ev) => {
  const t = ev.target as HTMLElement
  const mi = t.closest<HTMLElement>('[data-mi]')
  if (mi) {
    const item = menuItems[Number(mi.dataset.mi)]
    closeMenu()
    item?.run()
    return
  }
  if (!t.closest('#menu') && !t.closest('[data-act$="Menu"],[data-act="more"]')) closeMenu()

  const open = t.closest<HTMLElement>('[data-open]')
  if (open) {
    ev.preventDefault()
    ev.stopPropagation()
    vscode.postMessage({ type: 'openFile', path: open.dataset.open, line: open.dataset.line ? Number(open.dataset.line) : undefined, cwd: meta()?.cwd })
    return
  }
  const diff = t.closest<HTMLElement>('[data-diff]')
  if (diff) {
    ev.preventDefault()
    const p = findTool(diff.dataset.diff!)
    if (p) {
      const input = p.input ?? safeJson(p.inputJsonPartial)
      const d = diffRows(p, input)
      vscode.postMessage({ type: 'openDiff', path: field(input, 'file_path', 'filePath', 'notebook_path') || 'file', before: d.before, after: d.after })
    }
    return
  }
  const cp = t.closest<HTMLElement>('[data-copy]')
  if (cp) {
    const code = cp.closest('.codeblock')?.querySelector('code')?.textContent ?? ''
    void copy(code, cp)
    return
  }
  const perm = t.closest<HTMLElement>('[data-perm]')
  if (perm) {
    const req = permissions.find((p) => p.requestId === perm.closest<HTMLElement>('[data-req]')?.dataset.req)
    if (req) answer(req, perm.dataset.perm!)
    return
  }
  const sug = t.closest<HTMLElement>('[data-suggest]')
  if (sug) {
    const s = sug.dataset.suggest!
    const ref = editor.file && /open file|selection|this file/.test(s) ? ` @${editor.file}${editor.lines ? `:${editor.lines[0]}-${editor.lines[1]}` : ''}` : ''
    insertText(s + ref + ' ', true)
    return
  }
  const img = t.closest<HTMLElement>('[data-img]')
  if (img) {
    images.splice(Number(img.dataset.img), 1)
    renderComposer()
    return
  }
  const chat = t.closest<HTMLElement>('[data-chat]')
  if (chat && !t.closest('.h-actions')) {
    void openChat(chat.dataset.chat!)
    return
  }
  const rn = t.closest<HTMLElement>('[data-rename]')
  if (rn) return startRename(rn.dataset.rename!)
  const ask = t.closest<HTMLElement>('[data-askdel]')
  if (ask) {
    confirmDelete = ask.dataset.askdel!
    return renderHistory()
  }
  const del = t.closest<HTMLElement>('[data-del]')
  if (del) {
    const id = del.dataset.del!
    confirmDelete = null
    sessions = sessions.filter((s) => s.id !== id)
    if (id === chatId) void openChat(null)
    renderHistory()
    void call('deleteSession', id).catch((e: Error) => show(e.message))
    return
  }
  if (confirmDelete && !t.closest('.h-actions')) {
    confirmDelete = null
    renderHistory()
  }
  if (historyOpen && t.id === 'history') {
    historyOpen = false
    return renderHistory()
  }

  const actEl = t.closest<HTMLElement>('[data-act]')
  const act = actEl?.dataset.act
  switch (act) {
    case 'signIn':
    case 'signInKey':
    case 'cancelSignIn':
    case 'signOut':
    case 'openServer':
      vscode.postMessage({ type: act })
      break
    case 'new':
      historyOpen = false
      renderHistory()
      void openChat(null)
      break
    case 'history':
      historyOpen = !historyOpen
      historyQuery = ''
      historyIndex = Math.max(0, sessions.findIndex((s) => s.id === chatId))
      renderHistory()
      if (historyOpen) void refreshSessions().then(renderHistory)
      break
    case 'closeHistory':
      historyOpen = false
      renderHistory()
      focusInput()
      break
    case 'send':
      if (running() && !draft.trim() && !images.length) void call('interrupt', chatId).catch((e: Error) => show(e.message))
      else void sendDraft()
      break
    case 'attach':
      vscode.postMessage({ type: 'pickFiles' })
      break
    case 'addFile':
      vscode.postMessage({ type: 'addActiveFile' })
      break
    case 'modeMenu':
      if (menuItems.length) closeMenu()
      else modeMenu(actEl!)
      break
    case 'modelMenu':
      if (menuItems.length) closeMenu()
      else modelMenu(actEl!)
      break
    case 'more':
      if (menuItems.length) closeMenu()
      else moreMenu(actEl!)
      break
    case 'toTab':
      vscode.postMessage({ type: 'openIn', where: 'beside', chatId })
      break
    case 'toFull':
      vscode.postMessage({ type: 'openIn', where: 'full', chatId })
      break
    case 'toSidebar':
      vscode.postMessage({ type: 'openIn', where: 'sidebar', chatId })
      break
    case 'maximize':
      vscode.postMessage({ type: 'toggleMaximize' })
      break
    case 'jump':
      stick = true
      $('#log').scrollTo({ top: $('#log').scrollHeight, behavior: 'smooth' })
      break
    case 'dismiss':
      notice = ''
      renderBanners()
      break
  }
})

app.addEventListener(
  'toggle',
  (ev) => {
    const d = ev.target as HTMLDetailsElement
    const id = d.dataset?.tool
    if (id) toggled.set(id, d.open)
  },
  true
)

app.addEventListener('input', (ev) => {
  const t = ev.target as HTMLInputElement
  if (t.id === 'input') {
    draft = t.value
    save()
    autosize(t as unknown as HTMLTextAreaElement)
    if (draft.startsWith('/') || slashOpen) slashMenu()
    const busy = running()
    const send = $('#send')
    const stop = busy && !draft.trim() && !images.length
    if (send.classList.contains('stop') !== stop || send.classList.contains('idle') !== (!stop && !draft.trim() && !images.length)) renderComposer()
  } else if (t.id === 'hsearch') {
    historyQuery = t.value
    historyIndex = 0
    renderHistory()
  }
})

app.addEventListener('focusout', (ev) => {
  const t = ev.target as HTMLInputElement
  if (t.id === 'rename' && renaming) void finishRename(t.dataset.id!, t.value)
})

app.addEventListener('paste', (ev) => {
  const items = [...(ev.clipboardData?.items ?? [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
  if (!items.length) return
  ev.preventDefault()
  for (const it of items) {
    const f = it.getAsFile()
    if (!f) continue
    const r = new FileReader()
    r.onload = () => {
      const url = String(r.result)
      images.push({ kind: 'image', mediaType: f.type, base64: url.slice(url.indexOf(',') + 1), name: f.name || 'pasted.png' })
      renderComposer()
    }
    r.readAsDataURL(f)
  }
})

app.addEventListener('dragover', (ev) => {
  ev.preventDefault()
  app.classList.add('drop')
})
app.addEventListener('dragleave', (ev) => {
  if (!ev.relatedTarget) app.classList.remove('drop')
})
app.addEventListener('drop', (ev) => {
  ev.preventDefault()
  app.classList.remove('drop')
  const dt = ev.dataTransfer
  if (!dt) return
  const raw = dt.getData('application/vnd.code.uri-list') || dt.getData('text/uri-list') || dt.getData('text/plain')
  const paths = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#'))
    .map((s) => {
      if (!s.startsWith('file:')) return s
      const p = decodeURIComponent(s.replace(/^file:\/\//, ''))
      return /^\/[a-zA-Z]:/.test(p) ? p.slice(1) : p
    })
  if (paths.length) insertText(paths.map((p) => '@' + p).join(' ') + ' ', true)
})

app.addEventListener('keydown', (ev) => {
  const t = ev.target as HTMLElement
  // menus
  if (menuItems.length && !$('#menu').hidden) {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault()
      menuIndex = (menuIndex + (ev.key === 'ArrowDown' ? 1 : -1) + menuItems.length) % menuItems.length
      return drawMenu()
    }
    if (ev.key === 'Enter') {
      ev.preventDefault()
      const it = menuItems[menuIndex]
      closeMenu()
      return it?.run()
    }
    if (ev.key === 'Escape') {
      ev.preventDefault()
      closeMenu()
      return focusInput()
    }
  }
  // the chat list
  if (historyOpen) {
    if (t.id === 'rename') {
      if (ev.key === 'Enter') void finishRename(t.dataset.id!, (t as HTMLInputElement).value)
      else if (ev.key === 'Escape') {
        renaming = null
        renderHistory()
      }
      return
    }
    const list = filteredSessions()
    if (ev.key === 'Escape') {
      historyOpen = false
      renderHistory()
      return focusInput()
    }
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault()
      historyIndex = Math.max(0, Math.min(list.length - 1, historyIndex + (ev.key === 'ArrowDown' ? 1 : -1)))
      return renderHistory()
    }
    if (ev.key === 'Enter' && list[historyIndex]) {
      ev.preventDefault()
      return void openChat(list[historyIndex].id)
    }
    return
  }
  // a permission question: 1, 2, 3 answer it (when you aren't typing)
  const mine = permissions.filter((p) => p.sessionId === chatId)
  if (mine.length && /^[1-3]$/.test(ev.key) && (t.id !== 'input' || !draft)) {
    const card = app.querySelector<HTMLElement>('.permission.active')
    const btn = card?.querySelectorAll<HTMLElement>('[data-perm]')[Number(ev.key) - 1]
    if (btn) {
      ev.preventDefault()
      return answer(mine[0], btn.dataset.perm!)
    }
  }
  if (t.id !== 'input') return
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault()
    void sendDraft()
  } else if (ev.key === 'Tab' && ev.shiftKey) {
    ev.preventDefault()
    const i = CYCLE.indexOf(modeOf())
    void setMode(CYCLE[(i + 1) % CYCLE.length])
  } else if (ev.key === 'Escape' && running()) {
    ev.preventDefault()
    void call('interrupt', chatId).catch((e: Error) => show(e.message))
  } else if (ev.key === '@' && !draft.trim() && editor.file) {
    // nothing special: @ is plain text, files come from the + button or the file chip
  }
})

window.addEventListener('focus', () => vscode.postMessage({ type: 'focus' }))
window.addEventListener('resize', () => {
  const input = document.getElementById('input') as HTMLTextAreaElement | null
  if (input) autosize(input)
  closeMenu()
})

// ---- messages from the extension
window.addEventListener('message', (ev: MessageEvent) => {
  const m = ev.data as { type: string; [k: string]: unknown }
  switch (m.type) {
    case 'result': {
      const w = waiting.get(m.id as number)
      waiting.delete(m.id as number)
      if (m.ok) w?.ok(m.value)
      else w?.fail(new Error(String(m.error)))
      return
    }
    case 'colors':
      applyColors(m.colors as Colors)
      return
    case 'state': {
      const was = state.signedIn
      state = m as unknown as State
      if (state.signedIn && !was) {
        if (!built) shell()
        renderAll()
        void refreshSessions()
          .then(() => openChat(chatId && sessions.some((s) => s.id === chatId) ? chatId : null))
          .catch((e: Error) => show(e.message))
      } else if (!state.signedIn) renderWelcome()
      else {
        renderBanners()
        renderHeader()
      }
      return
    }
    case 'maximized':
      state.maximized = !!m.on
      return renderHeader()
    case 'editor':
      editor = { file: (m.file as string | null) ?? null, lines: (m.lines as [number, number] | null) ?? null }
      return renderComposer()
    case 'insert':
      return insertText(String(m.text), !!m.inline)
    case 'newChat':
      return void openChat(null)
    case 'openChat':
      return void openChat((m.chatId as string | null) ?? null)
    case 'history':
      historyOpen = true
      historyQuery = ''
      renderHistory()
      return void refreshSessions().then(renderHistory)
    case 'focusInput':
      return focusInput()
    case 'event':
      return onEvent(m.e as AgentEvent)
  }
})

// streaming replies redraw at most once a frame
let queued = false
function soon(): void {
  if (queued) return
  queued = true
  requestAnimationFrame(() => {
    queued = false
    if (!state.signedIn || !built) return
    renderHeader()
    renderBanners()
    renderLog()
    renderComposer()
    if (historyOpen && !renaming) renderHistory()
  })
}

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
    else if (!e.meta.design && !e.meta.temporary) sessions.unshift(e.meta)
    sessions.sort((a, b) => b.updatedAt - a.updatedAt)
    return soon()
  }
  if (!('sessionId' in e) || !e.sessionId) return
  if (e.type === 'status') {
    if (e.sessionId === chatId && e.status !== 'idle' && status[e.sessionId] === 'idle') startedAt = Date.now()
    status[e.sessionId] = e.status
    if (e.sessionId === chatId && e.status === 'idle') startedAt = 0
  }
  if (e.type === 'synced' && e.removed) sessions = sessions.filter((s) => s.id !== e.sessionId)
  if (e.type === 'commands') chatCommands[e.sessionId] = e.commands
  else if (e.type === 'init' && !chatCommands[e.sessionId]?.length) chatCommands[e.sessionId] = e.info.slashCommands.map((name) => ({ name, description: '', argumentHint: '' }))
  if (e.sessionId !== chatId) return soon()
  if (e.type === 'history-reset') history = e.history
  else if (e.type === 'error') notice = e.text
  else if (e.type === 'turn-done' && e.isError && e.errorText) notice = e.errorText
  else history = applyEvent(history, e)
  soon()
}

document.body.classList.toggle('reduced', matchMedia('(prefers-reduced-motion: reduce)').matches)
vscode.postMessage({ type: 'ready' })
renderAll()

export { codeBlock }
