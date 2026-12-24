// The chat, New Look: your messages as bubbles on the right with their files as chips, replies as plain
// text, steps folded into one line, edits as cards, and Claude's questions above the reply box. Everything
// goes through the extension, which holds the app key.
//
// Drawing: the conversation is a list of turns (one of your messages and what followed), each a list of
// keyed blocks. A redraw only touches the blocks whose HTML changed, so opened steps, selected text and
// the scroll position stay put while a reply streams in.
import { ENGINES } from '../../../src/shared/deepseek'
import type { SkillInfo } from '../../../src/shared/extensions'
import { engineFeature } from '../../../src/shared/features'
import { applyEvent } from '../../../src/shared/reducer'
import { cap, parsedInput, stepText, type Step } from '../../../src/shared/steps'
import type {
  AgentEvent,
  Attachment,
  ChatMessage,
  ChatState,
  ContextUsage,
  Effort,
  Engine,
  FileMatch,
  ModelOption,
  PermissionModeUI,
  PermissionRequest,
  QueuedMessage,
  SessionMeta,
  RewindPreview,
  SlashCommandInfo,
  TaskInfo
} from '../../../src/shared/types'
import type { ChatGroup, VsKey } from '../../../src/shared/vscode'
import { askCard, isAsk, keepCards } from './ask'
import { blank, call, copyText, onMessage, post, toEl, vscode, type Bookmark, type PageState, type Width } from './bridge'
import { byGroup } from './chats'
import { applyColors, type Colors } from './colors'
import { closeFind, findAgain, finding, openFind } from './find'
import { icons, mark } from './icons'
import { esc, markdown } from './markdown'
import { closeMenu, menuKey, menuTyping, openedBy, openMenu, type MenuItem } from './menu'
import { composeText, edits, mentionAt, parseMessage, refLabel, refToken, replyText, stepsText, toMarkdown, took, turns, type Item, type Ref, type Turn } from './message'
import { base, diffRows, diffTable, field, langOf, todoList, toolIcon, type Tool } from './tools'

const boot = window.PHOTON_PAGE ?? { host: 'tab', chatId: null }
applyColors(boot.colors)
const isTab = boot.host === 'tab'

interface Saved {
  chatId?: string | null
  draft?: string
  refs?: Ref[]
  mode?: PermissionModeUI
  model?: string
  effort?: '' | Effort
  focus?: boolean
}
const saved = (vscode.getState() as Saved | undefined) ?? {}

let state: PageState = { ...blank, width: boot.width ?? 'medium' }
let sessions: SessionMeta[] = []
let chatId: string | null = boot.chatId ?? saved.chatId ?? null
let history: ChatMessage[] = []
const status: Record<string, string> = {}
let permissions: PermissionRequest[] = []
let queue: QueuedMessage[] = []
let context: ContextUsage | undefined
let models: ModelOption[] = []
let notice = ''
let draft = saved.draft ?? ''
let refs: Ref[] = saved.refs ?? []
let images: Attachment[] = []
/** mode and model for a chat that doesn't exist yet (used when your first message makes it) */
let nextMode: PermissionModeUI = saved.mode ?? 'default'
let nextModel = saved.model ?? ''
let nextEffort: '' | Effort = saved.effort ?? ''
/** your own effort for every chat (Photon's Settings), for "Default" in the menu */
let usualEffort: '' | Effort = ''
/** Focus view: only your messages and the replies */
let focusView = saved.focus === true
/** a likely next message; Tab takes it */
let suggestion = ''
/** subagents and commands Claude Code runs beside the reply */
let tasks: TaskInfo[] = []
let bookmarks: Bookmark[] = []
let editor: { file: string | null; lines?: [number, number] | null } = { file: null }
/** what you opened or closed stays that way while the reply streams */
const opened = new Map<string, boolean>()
let loading = false
let renaming = false
/** when you pressed Stop here: the messages that were waiting come back to this reply box */
let stoppedAt = 0
let hiddenEngines: Engine[] = []
const chatCommands: Record<string, SlashCommandInfo[]> = {}
let skills: SkillInfo[] | null = null
let companyMenu: ModelOption[] = []

const MODES: { value: PermissionModeUI; label: string; short: string; hint: string; icon: string }[] = [
  { value: 'default', label: 'Ask before edits', short: 'Ask first', hint: 'Claude asks before changing files or running commands', icon: icons.hand },
  { value: 'acceptEdits', label: 'Edit automatically', short: 'Auto-edit', hint: 'File edits go through; commands still ask', icon: icons.bolt },
  { value: 'plan', label: 'Plan mode', short: 'Plan', hint: 'Claude looks around and proposes a plan, changing nothing', icon: icons.plan },
  { value: 'auto', label: 'Auto', short: 'Auto', hint: 'A safety check approves or blocks each action for you', icon: icons.shield },
  { value: 'bypassPermissions', label: 'Full access', short: 'Full access', hint: 'No questions, except what the command guard stops', icon: icons.unlock }
]
/** Shift+Tab cycles these; Full access is only in the menu */
const CYCLE: PermissionModeUI[] = ['default', 'acceptEdits', 'plan', 'auto']
const EFFORTS: { value: Effort; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' }
]
const effortName = (e?: string): string => EFFORTS.find((x) => x.value === e)?.label ?? ''
const WIDTHS: { value: Width; label: string }[] = [
  { value: 'narrow', label: 'Narrow' },
  { value: 'medium', label: 'Medium' },
  { value: 'wide', label: 'Wide' },
  { value: 'full', label: 'Full width' }
]
const VERBS = ['Thinking', 'Entangling', 'Refracting', 'Tunnelling', 'Resonating', 'Interfering', 'Superposing', 'Measuring']
const STARTERS = ['Explain the open file', 'Find bugs in my selection', 'Write tests for this file', 'What changed recently in this repo?']
const TIPS = [
  '<kbd>Shift</kbd><kbd>Tab</kbd> switches between asking first, editing by itself and planning.',
  'Select code and press <kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>P</kbd> to ask about it.',
  'Paste a screenshot into the reply box to show it to Claude.',
  'Keep typing while Claude works: your message waits its turn.',
  '<kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>↑</kbd> and <kbd>↓</kbd> go from one of your messages to the next.',
  '<kbd>Ctrl</kbd><kbd>F</kbd> finds words in the chat.',
  'Drag a file here with <kbd>Shift</kbd> held to add it to your message.'
]

const app = document.getElementById('app')!
const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => app.querySelector(sel) as T
const on = (k: VsKey): boolean => state.on[k] === true
const meta = (): SessionMeta | undefined => sessions.find((s) => s.id === chatId)
const running = (): boolean => !!chatId && (status[chatId] === 'running' || status[chatId] === 'starting')
const engineOf = (m?: SessionMeta): Engine => m?.engine ?? 'claude'
const engineName = (e: Engine): string => ENGINES.find((x) => x.value === e)?.label ?? e
const mine = (): PermissionRequest[] => permissions.filter((p) => p.sessionId === chatId)
const readOnly = (): boolean => meta()?.shared?.level === 'view'
const failed = (e: unknown): void => show((e as Error).message)

function save(): void {
  // code you added can be long: VS Code keeps this state on disk, so only what fits comes back
  const keep = JSON.stringify(refs).length < 200_000 ? refs : []
  vscode.setState({ chatId, draft, refs: keep, mode: nextMode, model: nextModel, effort: nextEffort, focus: focusView } satisfies Saved)
}

function show(text: string): void {
  notice = text
  renderBanners()
}

// ---- the chat
async function refreshSessions(): Promise<void> {
  sessions = (await call<SessionMeta[]>('listSessions')).filter((s) => !s.design && !s.temporary)
}

/** `quiet`: the same chat read again (the connection came back), without moving you or taking the focus */
async function openChat(id: string | null, quiet = false): Promise<void> {
  const other = id !== chatId
  chatId = id
  if (!quiet) {
    history = []
    queue = []
    context = undefined
    suggestion = ''
    tasks = []
    renaming = false
  }
  notice = ''
  if (other) {
    opened.clear()
    bookmarks = []
    closeFind()
  }
  if (id && !quiet) post({ type: 'bookmarks', chatId: id })
  save()
  if (id) {
    loading = !quiet
    renderAll()
    try {
      if (!sessions.some((s) => s.id === id)) await refreshSessions()
      const [h, s] = await Promise.all([call<ChatMessage[]>('history', id), chatState(id)])
      if (chatId !== id) return // you moved on meanwhile
      history = h
      status[id] = s.running ? 'running' : 'idle'
      queue = s.queued
      context = s.context
      tasks = s.tasks
      suggestion = s.suggestion ?? ''
      if (s.commands?.length) chatCommands[id] = s.commands
    } catch (e) {
      if (chatId !== id) return
      notice = (e as Error).message
      chatId = null
      save()
    }
    loading = false
  }
  if (!quiet) stick = true
  renderAll()
  await loadModels()
  renderAll()
  seen()
  if (!quiet) focusInput()
}

/** what a chat is doing now; an older Photon answers with less */
async function chatState(id: string): Promise<ChatState> {
  if (state.modern) return call<ChatState>('chatState', id)
  const [isRunning, queued] = await Promise.all([call<boolean>('isRunning', id), call<QueuedMessage[]>('queued', id).catch(() => [])])
  return { running: isRunning, queued, tasks: [] }
}

/** questions asked before this page opened */
async function loadWaiting(): Promise<void> {
  if (!state.modern) return
  const a = await call<{ running: string[]; permissions: PermissionRequest[] }>('chatActivity').catch(() => null)
  if (!a) return
  permissions = a.permissions
  keepCards(permissions)
}

/** you're looking at the chat: it isn't unread any more, on any device */
function seen(): void {
  const m = meta()
  if (!m?.unread || !on('vsUnread') || document.hidden || !state.focused || m.shared) return
  m.unread = undefined
  void call('updateSession', m.id, { unread: false }).catch(() => undefined)
}

async function loadModels(): Promise<void> {
  const engine = engineOf(meta())
  try {
    companyMenu = await call<ModelOption[]>('companyModels').catch(() => [])
    const mySettings = await call<{ hiddenEngines?: Engine[]; effort?: '' | Effort }>('getSettings').catch(() => null)
    hiddenEngines = mySettings?.hiddenEngines ?? hiddenEngines
    usualEffort = mySettings?.effort ?? usualEffort
    models =
      engine === 'company'
        ? companyMenu
        : engine === 'gemini' || engine === 'codex'
          ? [{ value: '', displayName: 'Default', description: 'Its own default model' }, ...(await call<ModelOption[]>('engineModels', engine).catch(() => []))]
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
  if (need && state.can[need] === false) return false
  if (need === 'otherEngines' && !state.otherEngines) return false
  if (e === 'company' && !companyMenu.length) return false
  return !hiddenEngines.includes(e)
}

async function newChat(): Promise<SessionMeta> {
  const m = await call<SessionMeta>('createSession', state.folder || undefined)
  sessions = [m, ...sessions.filter((s) => s.id !== m.id)]
  if (nextMode !== m.permissionMode) await call('setMode', m.id, nextMode).then(() => (m.permissionMode = nextMode), () => undefined)
  if (nextModel && nextModel !== m.model) await call('setModel', m.id, nextModel).then(() => (m.model = nextModel), () => undefined)
  if (nextEffort && on('vsEffort') && engineOf(m) === 'claude') await call('setEffort', m.id, nextEffort).then(() => (m.effort = nextEffort || undefined), () => undefined)
  chatId = m.id
  history = []
  save()
  return m
}

let sending = false
async function sendText(text: string, attachments: Attachment[] = []): Promise<void> {
  const id = chatId ?? (await newChat()).id
  stick = true
  suggestion = ''
  // an older Photon doesn't know about suggestions
  await call('send', { sessionId: id, text, attachments, ...(state.modern ? { suggest: on('vsSuggest') } : {}) })
}

const textOf = (m: ChatMessage): string => m.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('')

/** a last reply that failed or was stopped, or any last reply: your message goes again, from before it */
async function tryAgain(b: HTMLElement): Promise<void> {
  const m = shown[shown.length - 1]?.user
  const id = chatId
  if (!m || !id || running() || sending) return
  const again = async (code: boolean): Promise<void> => {
    const r = await call<{ ok: boolean; error?: string }>('rewind', id, { messageId: m.id, code, conversation: true, keep: state.can.retryVariants === true })
    if (!r.ok) throw new Error(r.error ?? 'Couldn’t go back to that message.')
    stick = true
    await call('send', { sessionId: id, text: textOf(m).trim(), attachments: [], reuseImages: m.imageRefs, research: (m.research && state.can.research) || undefined })
  }
  // sent before going back was possible: it goes once more, after the reply
  if (!m.forkAt) return void (await call('send', { sessionId: id, text: textOf(m), attachments: [], reuseImages: m.imageRefs }))
  const p = m.uuid ? await call<RewindPreview>('rewindPreview', id, m.id) : { canRewind: false }
  const n = p.canRewind ? (p.filesChanged?.length ?? 0) : 0
  if (!n) return again(false)
  const files = `${n} file${n === 1 ? '' : 's'}`
  openMenu(b, [
    { label: `Undo the changes to ${files} first`, hint: p.filesChanged!.map(base).slice(0, 4).join(', '), section: 'Claude changed files in this reply', run: () => void again(true).catch(failed) },
    { label: 'Keep the changes', section: 'Claude changed files in this reply', run: () => void again(false).catch(failed) }
  ])
}

/** back to before one of your messages: the chat, the files Claude changed since, or both */
async function rewindMenu(b: HTMLElement): Promise<void> {
  const m = history.find((x) => x.id === b.dataset.rewind)
  const id = chatId
  if (!m || !id || running()) return
  const p: RewindPreview = m.uuid ? await call<RewindPreview>('rewindPreview', id, m.id) : { canRewind: false }
  const files = p.canRewind ? (p.filesChanged ?? []) : []
  const n = `${files.length} file${files.length === 1 ? '' : 's'}`
  const names = files.map(base).slice(0, 4).join(', ') + (files.length > 4 ? '…' : '')
  const go = (code: boolean, conversation: boolean) => (): void =>
    void (async () => {
      const r = await call<{ ok: boolean; error?: string; text?: string; filesChanged?: number }>('rewind', id, { messageId: m.id, code, conversation, keep: false })
      if (!r.ok) throw new Error(r.error ?? 'Couldn’t go back to that message.')
      if (conversation && chatId === id) giveBack([textOf(m)])
      if (code) post({ type: 'say', text: `${r.filesChanged ?? files.length} file${(r.filesChanged ?? files.length) === 1 ? '' : 's'} put back to before “${textOf(m).trim().slice(0, 50)}”.` })
    })().catch(failed)
  const section = 'Rewind to before this message'
  openMenu(
    b,
    [
      ...(files.length && m.forkAt ? [{ label: 'The chat and the files', hint: `Puts back ${n}: ${names}`, icon: icons.rewind, section, run: go(true, true) }] : []),
      ...(m.forkAt ? [{ label: 'Only the chat', hint: 'Your message comes back to the reply box', icon: icons.history, section, run: go(false, true) }] : []),
      ...(files.length ? [{ label: 'Only the files', hint: `Puts back ${n}: ${names}`, icon: icons.file, section, run: go(true, false) }] : [])
    ],
    { down: true }
  )
}

/** everything Claude changed in this chat, file by file, for one diff tab */
function review(): void {
  const files = new Map<string, { path: string; before: string[]; after: string[] }>()
  for (const p of edits(history)) {
    const input = parsedInput(p)
    const path = field(input, 'file_path', 'filePath', 'notebook_path', 'path')
    if (!path) continue
    const d = diffRows(p, input)
    const f = files.get(path) ?? { path, before: [], after: [] }
    f.before.push(d.before)
    f.after.push(d.after)
    files.set(path, f)
  }
  const join = (x: string[]): string => x.join('\n\n⋯\n\n')
  if (files.size) post({ type: 'review', title: meta()?.title ?? 'this chat', files: [...files.values()].map((f) => ({ path: f.path, before: join(f.before), after: join(f.after) })) })
}

/** lines and files changed so far; worked out again only when the chat has moved on */
let countedFor: ChatMessage[] | undefined
let counted = { adds: 0, dels: 0, files: 0 }
function changes(): typeof counted {
  if (countedFor === history) return counted
  countedFor = history
  const files = new Set<string>()
  counted = { adds: 0, dels: 0, files: 0 }
  for (const p of edits(history)) {
    const input = parsedInput(p)
    const d = diffRows(p, input)
    counted.adds += d.adds
    counted.dels += d.dels
    files.add(field(input, 'file_path', 'filePath', 'notebook_path', 'path'))
  }
  counted.files = files.size
  return counted
}

/** a copy of this chat up to and with this reply (the last one: all of it) */
async function fork(key?: string): Promise<void> {
  if (!chatId) return
  const next = key ? shown[shown.findIndex((t) => t.key === key) + 1]?.user?.id : undefined
  const m = await call<SessionMeta>('forkChat', chatId, next)
  sessions = [m, ...sessions.filter((s) => s.id !== m.id)]
  await openChat(m.id)
}

function setFocusView(v: boolean): void {
  focusView = v
  save()
  renderAll()
  findAgain()
}

/** the chat after or before this one, in the order of the Chats list */
async function moveChat(by: number): Promise<void> {
  const groups = on('vsGroups') ? await call<ChatGroup[]>('chatGroups').catch(() => []) : []
  const order = byGroup(
    sessions.filter((s) => !(on('vsArchive') && s.archived)),
    groups,
    { archive: false, grouped: groups.length > 0, all: false }
  ).flatMap((x) => x.chats)
  const i = order.findIndex((s) => s.id === chatId)
  const to = order[i < 0 ? 0 : i + by]
  if (to && to.id !== chatId) post({ type: 'open', chatId: to.id })
}

/** your next or previous message, at the top */
function movePrompt(by: number): void {
  if (!built) return
  const log = $('#log')
  const top = log.getBoundingClientRect().top
  const secs = [...app.querySelectorAll<HTMLElement>('.turn')].map((el) => ({ el, y: el.getBoundingClientRect().top - top }))
  const to = by > 0 ? secs.find((s) => s.y > 4) : secs.reverse().find((s) => s.y < -4)
  if (to) bring(to.el)
  else if (by > 0) log.scrollTop = log.scrollHeight
}

/** one of your messages and its reply, at the top (or as near as the end lets it), lit for a moment */
function bring(turn: HTMLElement): void {
  const log = $('#log')
  log.scrollTop += turn.getBoundingClientRect().top - log.getBoundingClientRect().top
  turn.querySelector('.bubble')?.animate?.([{ boxShadow: '0 0 0 2px var(--accent)' }, { boxShadow: '0 0 0 2px transparent' }], 900)
}

async function sendDraft(): Promise<void> {
  if (sending || readOnly() || (!draft.trim() && !images.length && !refs.length)) return
  // a command has to start the message, so what goes with it follows
  const text = composeText(draft, refs)
  const was = { draft, refs, images }
  sending = true
  draft = ''
  refs = []
  images = []
  save()
  closeMenu()
  renderComposer()
  try {
    await sendText(text, was.images)
  } catch (e) {
    // nothing is lost: it goes back in the box
    draft = [was.draft, draft].filter(Boolean).join('\n')
    refs = [...was.refs, ...refs]
    images = [...was.images, ...images]
    save()
    failed(e)
  }
  sending = false
  soon()
}

function stop(): void {
  if (!chatId) return
  stoppedAt = Date.now()
  void call('interrupt', chatId).catch(failed)
}

// ---- the conversation as blocks
interface Block {
  key: string
  html: string
}

const clock = (ts: number): string => {
  const d = new Date(ts)
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`
}

function chip(r: Ref, i?: number): string {
  const title = `${r.path}${r.lines ? `, lines ${r.lines[0]} to ${r.lines[1]}` : ''}${r.code && !r.lines ? ' (its text goes with the message)' : ''}`
  return `<span class="ref" title="${esc(title)}">${r.path.endsWith('/') ? icons.folder : icons.file}<a data-open="${esc(r.path)}"${r.lines ? ` data-line="${r.lines[0]}"` : ''}>${esc(refLabel(r))}</a>${
    i === undefined ? '' : `<button class="x" data-ref="${i}" title="Remove" aria-label="Remove ${esc(refLabel(r))}">${icons.close}</button>`
  }</span>`
}

function userBlock(m: ChatMessage): string {
  const p = parseMessage(m.parts.map((x) => (x.kind === 'text' ? x.text : '')).join(''))
  const n = m.images ?? m.imageRefs?.length ?? 0
  const long = p.text.length > 600 || p.text.split('\n').length > 8
  const all = opened.get(m.id) === true
  const command = /^\/[\w:.-]+(\s|$)/.test(p.text)
  return `<div class="u${on('vsPinnedPrompt') && !(long && all) ? ' pin' : ''}">${
    on('vsRewind') && (m.forkAt || m.uuid) && !running() && !readOnly() ? `<button class="icon u-back" data-rewind="${esc(m.id)}" title="Rewind to before this message">${icons.rewind}</button>` : ''
  }${on('vsMessageTools') ? `<span class="u-at muted">${clock(m.ts)}</span>` : ''}<div class="bubble${long && !all ? ' clamp' : ''}">${p.text ? `<div class="u-text${command ? ' cmdline' : ''}">${esc(p.text)}</div>` : ''}${
    long ? `<button class="link" data-more="${esc(m.id)}">${all ? 'Show less' : 'Show all'}</button>` : ''
  }${p.refs.length || n ? `<div class="refs">${p.refs.map((r) => chip(r)).join('')}${n ? `<span class="ref">${icons.image}${n} image${n === 1 ? '' : 's'}</span>` : ''}</div>` : ''}</div></div>`
}

/** one step inside an opened fold */
function stepRow(p: Step, key: string): string {
  const t = stepText(p)
  if (p.kind === 'thinking') return `<details class="step" data-keep="${esc(key)}"${opened.get(key) ? ' open' : ''}><summary><span class="ti">${icons.brain}</span><span>${esc(t.title)}</span></summary><div class="md think">${markdown(p.text)}</div></details>`
  const input = parsedInput(p)
  const cmd = field(input, 'command')
  const file = field(input, 'file_path', 'filePath', 'notebook_path')
  const failedEdit = p.isError && /^(Edit|MultiEdit|Write)/.test(p.name) ? diffRows(p, input).rows : []
  const body =
    (cmd ? `<pre class="cmd"><span class="prompt">$</span> ${esc(cmd)}</pre>` : '') +
    (failedEdit.length ? diffTable(failedEdit, langOf(file), 60) : '') +
    (p.result ? `<pre class="result${p.isError ? ' error' : ''}">${esc(p.result.length > 8000 ? p.result.slice(0, 8000) + '\n…' : p.result)}</pre>` : '')
  const detail = cmd ? '' : (t.detail ?? '')
  const line = `<span class="ti">${toolIcon(p.name)}</span><span class="st">${file ? `<a data-open="${esc(file)}" title="${esc(file)}">${esc(t.title)}</a>` : esc(t.title)}</span>${detail ? `<span class="muted sd">${esc(detail)}</span>` : ''}${p.isError ? '<span class="bad">failed</span>' : ''}`
  return body
    ? `<details class="step${p.isError ? ' failed' : ''}" data-keep="${esc(p.toolUseId)}"${opened.get(p.toolUseId) ? ' open' : ''}><summary>${line}</summary>${body}</details>`
    : `<div class="step"><div class="sline">${line}</div></div>`
}

function stepsBlock(i: Extract<Item, { kind: 'steps' }>, live: boolean): string {
  const id = 's:' + i.key
  const last = i.steps[i.steps.length - 1]
  const open = opened.get(id) === true
  const text = live ? stepText(last).title + '…' : stepsText(i.steps)
  const ms = i.to ? i.to - i.from : 0
  const bad = !live && last.kind === 'tool' && last.isError
  return `<details class="steps${live ? ' live' : ''}" data-keep="${esc(id)}"${open ? ' open' : ''}><summary><span class="chev">${icons.chevronRight}</span><span class="${live ? 'shimmer' : ''}">${esc(text)}</span>${
    live && i.steps.length > 1 ? `<span class="muted took">${i.steps.length} steps</span>` : ''
  }${!live && ms >= 1000 ? `<span class="muted took">${took(ms)}</span>` : ''}${bad ? '<span class="bad">failed</span>' : ''}</summary>${
    // the rows are only made once it's open: long chats stay light
    open ? `<div class="step-list">${i.steps.map((s, n) => stepRow(s, `${id}:${n}`)).join('')}</div>` : ''
  }</details>`
}

const FEW = 12
function editBlock(p: Tool): string {
  const input = parsedInput(p)
  const file = field(input, 'file_path', 'filePath', 'notebook_path', 'path')
  const d = diffRows(p, input)
  const all = opened.get(p.toolUseId) === true
  const more = d.rows.length - FEW
  return `<div class="card edit${p.done ? '' : ' running'}"><div class="card-head">${icons.file}<a class="path" data-open="${esc(file)}" title="${esc(file)}">${esc(base(file) || 'file')}</a><span class="counts"><span class="plus">+${d.adds}</span> <span class="minus">−${d.dels}</span></span><span class="grow"></span>${
    d.rows.length ? `<button class="ghost" data-diff="${esc(p.toolUseId)}" title="Open in VS Code’s diff editor">Open diff</button>` : ''
  }</div>${d.rows.length ? diffTable(all ? d.rows : d.rows.slice(0, more > 3 ? FEW : undefined), langOf(file), 600) : ''}${
    more > 3 ? `<button class="card-more" data-more="${esc(p.toolUseId)}">${all ? 'Show fewer lines' : `Show ${more} more lines`}</button>` : ''
  }</div>`
}

function askedBlock(p: Tool): string {
  const input = parsedInput(p) as { questions?: { question?: string }[]; answers?: Record<string, string> }
  const said = (q: string): string => {
    if (input.answers?.[q]) return input.answers[q]
    // Claude Code writes the answers as "question"="answer"
    const at = p.result?.indexOf(`"${q}"="`) ?? -1
    return at >= 0 ? p.result!.slice(at + q.length + 4).split(/"(?=,|\.|$|\s)/)[0] : ''
  }
  const list = (Array.isArray(input.questions) ? input.questions : []).filter((q) => q?.question)
  const any = list.some((q) => said(q.question!))
  return `<div class="card asked"><div class="card-head">${icons.question}<span>Claude asked</span></div>${list
    .map((q) => `<div class="qa"><div>${esc(q.question!)}</div>${said(q.question!) ? `<div class="qa-a">${esc(said(q.question!))}</div>` : ''}</div>`)
    .join('')}${!any && p.result ? `<div class="qa"><div class="${p.isError ? 'muted' : 'qa-a'}">${p.isError && /skipped/i.test(p.result) ? 'Skipped' : esc(p.result.slice(0, 600))}</div></div>` : ''}</div>`
}

function planBlock(p: Tool): string {
  const plan = field(parsedInput(p), 'plan')
  const stands = !p.done ? '' : p.isError ? 'Changes asked' : 'Approved'
  return `<div class="card planned"><div class="card-head">${icons.plan}<span>Plan</span><span class="grow"></span>${stands ? `<span class="muted small">${stands}</span>` : ''}</div>${plan ? `<div class="md">${markdown(plan)}</div>` : ''}</div>`
}

function itemBlock(i: Item, live: boolean): string {
  switch (i.kind) {
    case 'text':
      return `<div class="r md${live ? ' streaming' : ''}">${markdown(i.text)}</div>`
    case 'steps':
      return stepsBlock(i, live)
    case 'edit':
      return editBlock(i.tool)
    case 'todo':
      return `<div class="todo-card">${todoList(parsedInput(i.tool))}</div>`
    case 'asked':
      // while it's open, the question is above the reply box
      return i.tool.done ? askedBlock(i.tool) : ''
    case 'plan':
      return planBlock(i.tool)
    case 'error':
      return `<div class="failed-note">${esc(i.text)}</div>`
  }
}

/** the reply was cut short: Claude Code's last word in it is that a step didn't finish */
function wasStopped(t: Turn): boolean {
  const i = t.items[t.items.length - 1]
  const s = i?.kind === 'steps' ? i.steps[i.steps.length - 1] : undefined
  return s?.kind === 'tool' && (!s.done || !!s.isError)
}

function turnBlocks(t: Turn, last: boolean, busy: boolean): Block[] {
  const out: Block[] = []
  if (t.user) out.push({ key: t.user.id, html: userBlock(t.user) })
  // stopped before anything came back
  if (t.user && !t.items.length && !busy && (!last || Date.now() - t.at > 5000)) out.push({ key: t.key + ':none', html: '<div class="muted small">Stopped</div>' })
  t.items.forEach((i, n) => {
    const html = itemBlock(i, busy && last && n === t.items.length - 1)
    if (html) out.push({ key: i.key, html })
  })
  if (busy && last) {
    const asked = mine().length > 0
    out.push({
      key: 'working',
      html: `<div class="working">${mark(18, !asked)}<span class="verb${asked ? '' : ' shimmer'}">${asked ? 'Waiting for your answer' : VERBS[0] + '…'}</span><span class="elapsed muted"></span></div>`
    })
  } else if (t.user && (on('vsMessageTools') || on('vsFork'))) {
    const said = t.items.some((i) => i.kind === 'text')
    const bad = last && (!t.items.length || t.items[t.items.length - 1].kind === 'error' || wasStopped(t))
    const marked = bookmarks.some((x) => x.key === t.key)
    const k = esc(t.key)
    const own = !readOnly()
    const tools = on('vsMessageTools')
    const html = [
      tools && last && own ? (bad ? `<button class="ghost" data-again>${icons.retry}<span>Try again</span></button>` : `<button class="icon" data-again title="Try again">${icons.retry}</button>`) : '',
      tools && said ? `<button class="icon" data-copyturn="${k}" title="Copy the reply">${icons.copy}</button>` : '',
      tools && said ? `<button class="icon${marked ? ' marked' : ''}" data-mark="${k}" title="${marked ? 'Remove the bookmark' : 'Bookmark this reply'}" aria-pressed="${marked}">${marked ? icons.marked : icons.bookmark}</button>` : '',
      on('vsFork') && own && !meta()?.shared && said ? `<button class="icon" data-fork="${k}" title="Fork from here: a copy of the chat up to this reply">${icons.fork}</button>` : ''
    ].join('')
    if (html) out.push({ key: t.key + ':end', html: `<div class="tools${bad || marked ? ' keep' : ''}">${html}${tools ? `<span class="muted">${clock(t.at)}</span>` : ''}</div>` })
  }
  return out
}

function emptyState(): string {
  const where = meta()?.cwd || state.folder
  const tip = TIPS[Math.floor(Date.now() / 86400000) % TIPS.length]
  if (loading) return `<div class="empty"><div class="hero-mark">${mark(48, true)}</div><p class="muted">Opening the chat…</p></div>`
  return `<div class="empty"><div class="hero-mark">${mark(56)}</div><h1>What are we working on?</h1>
<p class="muted">${where ? `New chats work in <code title="${esc(where)}">${esc(base(where))}</code>.` : 'New chats work in your Photon’s own folder.'}</p>
<div class="suggest">${STARTERS.map((s) => `<button class="chip" data-suggest="${esc(s)}">${esc(s)}</button>`).join('')}</div><p class="tip muted">${tip}</p></div>`
}

// ---- drawing
let built = false
let stick = true

function shell(): void {
  app.innerHTML = `<div class="shell look">
<header class="top">
  <span class="t-mark">${mark(16)}</span><button class="t-title" id="title" data-act="rename" title="Rename"></button>
  <span class="grow"></span>
  <button class="pill" id="changed" data-act="review"></button>
  <button class="pill on" id="focusing" data-act="focusView" title="Focus view is on: steps and edits are hidden. Press to show them (Ctrl+Alt+F)">${icons.focus}<span>Focus</span></button>
  <button class="icon dotted" id="chats" data-act="chats" title="Your chats">${icons.history}</button>
  <button class="icon" data-act="new" title="New chat">${icons.plus}</button>
  <button class="icon" data-act="more" title="More" aria-haspopup="menu">${icons.more}</button>
</header>
<div id="banners"></div>
<div id="find"></div>
<main class="log" id="log"><div class="col" id="turns"></div></main>
<div class="dock"><button class="jump" id="jump" data-act="jump" title="Jump to the latest">${icons.arrowDown}</button><div class="col">
  <div id="asks"></div>
  <div id="tasks"></div>
  <div id="queue"></div>
  <div class="composer" id="composer">
    <div class="thumbs" id="thumbs"></div>
    <div class="refs" id="refs"></div>
    <div class="typing"><textarea id="input" rows="1" spellcheck="true" aria-label="Message"></textarea><button class="tab-hint" id="take" data-act="take" title="Take this suggestion (Tab)"><kbd>Tab</kbd></button></div>
    <div class="composer-bar">
      <button class="icon" data-act="attach" title="Add files">${icons.plus}</button>
      <button class="icon" data-act="slash" id="slash" title="Commands and skills">${icons.slash}</button>
      <button class="ctx" id="ctx" data-act="addFile"></button>
      <span class="grow"></span>
      <button class="pill meter" id="meter" data-act="context" aria-haspopup="menu"></button>
      <button class="pill" id="model" data-act="model" aria-haspopup="menu"></button>
      <button class="pill" id="mode" data-act="mode" aria-haspopup="menu"></button>
      <button class="send" id="send" data-act="send"></button>
    </div>
  </div>
</div></div>
</div>`
  closeFind()
  built = true
  drawn.clear()
  sections.clear()
  emptyShown = false
  lastAsks = lastQueue = lastTasks = '\u0000'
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
  document.body.dataset.width = state.width
  if (!state.signedIn) return renderWelcome()
  if (!built) shell()
  renderHeader()
  renderBanners()
  renderLog()
  renderComposer()
}

function renderWelcome(): void {
  built = false
  app.innerHTML = `<div class="welcome"><div class="hero-mark">${mark(64, state.signingIn)}</div><div class="wordmark">Photon</div>
<p>Your Photon’s chats, right beside your code.</p>
${
  state.signingIn
    ? `<p class="waiting"><span class="spinner"></span>Waiting for you to press Approve in the browser…</p>
<p class="muted small">Log in to your Photon there and press <b>Approve</b>: VS Code signs in by itself. If your Photon says it’s waiting for an admin to approve this device, ask them. <a data-act="cancelSignIn">Cancel</a></p>`
    : ''
}
${state.error ? `<p class="error">${esc(state.error)}</p>` : ''}
<div class="actions"><button class="primary" data-act="signIn">${state.signingIn ? 'Open the browser again' : 'Sign in with your browser'}</button></div>
<p class="alt muted small">Or <a data-act="signInKey">use an app key</a> from Account → Apps.</p></div>`
}

let told = ''
function renderHeader(): void {
  const focused = focusView && on('vsFocusView')
  document.body.classList.toggle('focus-view', focused)
  $('#focusing').hidden = !focused
  const c = on('vsReview') ? changes() : { adds: 0, dels: 0, files: 0 }
  const changed = $('#changed')
  changed.hidden = !c.files
  const html = `<span class="plus">+${c.adds}</span><span class="minus">−${c.dels}</span><span class="n-files">${c.files} file${c.files === 1 ? '' : 's'}</span>`
  if (c.files && changed.dataset.now !== html) {
    changed.innerHTML = changed.dataset.now = html
    changed.title = `Claude changed ${c.files} file${c.files === 1 ? '' : 's'} in this chat. Press to review them all`
  }
  const m = meta()
  const title = m?.title || 'New chat'
  const el = $('#title')
  if (!renaming) {
    el.textContent = title
    ;(el as HTMLButtonElement).disabled = !m || !!m.shared
  }
  // the extension names the tab, and finds this chat again when it's picked in the list
  const now = `${chatId}\n${title}`
  if (now !== told) post({ type: 'chat', chatId, title })
  told = now
  $('#chats').classList.toggle('dot', permissions.some((p) => p.sessionId !== chatId))
}

function renderBanners(): void {
  if (!built) return
  $('#banners').innerHTML =
    (!state.connected ? `<div class="banner"><span class="spinner"></span>Reconnecting to ${esc(state.server)}…${state.error ? ` <span class="muted">${esc(state.error)}</span>` : ''}</div>` : '') +
    (notice ? `<div class="banner error"><span class="grow">${esc(notice)}</span><button class="icon" data-act="dismiss" title="Dismiss">${icons.close}</button></div>` : '')
}

const drawn = new Map<string, { html: string; el: HTMLElement }>()
const sections = new Map<string, HTMLElement>()
let emptyShown = false
let shown: Turn[] = []

/** put `el` where it belongs in `host`, moving nothing that's already there */
function place(host: HTMLElement, el: HTMLElement, prev: Element | null): void {
  const want = prev ? prev.nextElementSibling : host.firstElementChild
  if (want !== el) host.insertBefore(el, want)
}

function renderLog(): void {
  const host = $('#turns')
  const log = $('#log')
  shown = turns(history)
  const busy = running()
  // a message is on its way, or Claude goes on by itself
  if (busy && !shown.length) shown = [{ key: 't:none', items: [], at: Date.now() }]
  if (!shown.length) {
    if (!emptyShown || loading) {
      host.innerHTML = emptyState()
      drawn.clear()
      sections.clear()
      emptyShown = !loading
    }
    return
  }
  if (emptyShown || host.querySelector(':scope > .empty')) {
    host.innerHTML = ''
    emptyShown = false
  }
  const keep = new Set<string>()
  let prevTurn: Element | null = null
  shown.forEach((t, n) => {
    let sec = sections.get(t.key)
    if (!sec) {
      sec = document.createElement('section')
      sec.className = 'turn'
      sec.dataset.turn = t.key
      sections.set(t.key, sec)
    }
    place(host, sec, prevTurn)
    prevTurn = sec
    let prev: Element | null = null
    for (const b of turnBlocks(t, n === shown.length - 1, busy)) {
      keep.add(b.key)
      let d = drawn.get(b.key)
      if (!d || d.html !== b.html) {
        const el = toEl(b.html)
        if (d) d.el.replaceWith(el)
        else el.classList.add('enter')
        drawn.set(b.key, (d = { html: b.html, el }))
      }
      place(sec, d.el, prev)
      prev = d.el
    }
  })
  for (const [k, d] of drawn) if (!keep.has(k)) d.el.remove(), drawn.delete(k)
  const keys = new Set(shown.map((t) => t.key))
  for (const [k, el] of sections) if (!keys.has(k)) el.remove(), sections.delete(k)
  tick()
  if (stick) log.scrollTop = log.scrollHeight
  if (finding()) findAgain()
}

/** the working line's word and timer, updated in place */
function tick(): void {
  if (built && tasks.length) renderTasks()
  const w = app.querySelector('.working')
  if (!w) return
  const from = shown[shown.length - 1]?.user?.ts ?? 0
  const secs = from ? Math.max(0, Math.round((Date.now() - from) / 1000)) : 0
  if (!mine().length) {
    const verb = VERBS[Math.floor(secs / 4) % VERBS.length] + '…'
    const v = w.querySelector('.verb')!
    if (v.textContent !== verb) v.textContent = verb
  }
  w.querySelector('.elapsed')!.textContent = secs ? took(secs * 1000) : ''
}
setInterval(tick, 1000)

function permissionCard(p: PermissionRequest, first: boolean): string {
  const input = p.input ?? {}
  const file = field(input, 'file_path', 'filePath', 'notebook_path')
  const cmd = field(input, 'command')
  const isEdit = /^(Edit|MultiEdit|Write|NotebookEdit)/.test(p.toolName) && file
  let preview = ''
  if (cmd) preview = `<pre class="cmd"><span class="prompt">$</span> ${esc(cmd)}</pre>`
  else if (isEdit) {
    const d = diffRows({ kind: 'tool', toolUseId: p.requestId, name: p.toolName, input, done: false }, input)
    preview = `<div class="perm-file">${icons.file}<a class="path" data-open="${esc(file)}">${esc(base(file))}</a><span class="counts"><span class="plus">+${d.adds}</span> <span class="minus">−${d.dels}</span></span><span class="grow"></span>${on('vsReview') && d.rows.length ? `<button class="ghost" data-proposed="${esc(p.requestId)}" title="Open in VS Code’s diff editor">Open diff</button>` : ''}</div>${d.rows.length ? diffTable(d.rows, langOf(file), 60) : ''}`
  } else {
    const about = field(input, 'url', 'query', 'pattern', 'path')
    preview = about ? `<pre class="cmd">${esc(about)}</pre>` : ''
  }
  const question = p.guard
    ? `The command guard stopped this: ${esc(p.guard.label)}`
    : cmd
      ? 'Allow this command?'
      : isEdit
        ? `Make this edit to <b>${esc(base(file))}</b>?`
        : `Allow ${esc(p.displayName || p.title || p.toolName)}?`
  const what = field(input, 'description')
  const opts = [
    { act: 'allow', label: 'Yes' },
    ...(p.hasSuggestions ? [{ act: 'always', label: p.guard ? 'Yes, and don’t ask about this again in this chat' : cmd ? 'Yes, and don’t ask again for this command' : 'Yes, and don’t ask again in this chat' }] : []),
    { act: 'deny', label: 'No, and say what to do instead' }
  ]
  return `<div class="ask perm${first ? ' active' : ''}" data-req="${esc(p.requestId)}"><div class="ask-head"><span class="ask-q">${question}</span></div>${cmd && what ? `<div class="muted small">${esc(what)}</div>` : ''}${preview}${
    p.decisionReason ? `<div class="muted small">${esc(p.decisionReason)}</div>` : ''
  }${p.blockedPath ? `<div class="muted small">Outside the chat’s folders: ${esc(p.blockedPath)}</div>` : ''}
<div class="ask-opts">${opts.map((o, i) => `<button class="ask-opt${i === 0 ? ' on' : ''}" data-perm="${o.act}"><span class="ask-key">${i + 1}</span><span class="ask-text">${esc(o.label)}</span></button>`).join('')}</div></div>`
}

const modeOf = (): PermissionModeUI => meta()?.permissionMode ?? nextMode

function modelLabel(): string {
  const m = meta()
  const value = m ? m.model : nextModel
  const name = models.find((x) => x.value === value)?.displayName ?? (cap(value) || models[0]?.displayName || 'Default model')
  const e = engineOf(m)
  if (e !== 'claude') return `${engineName(e)} · ${name}`
  const effort = on('vsEffort') ? effortName(m ? m.effort : nextEffort) : ''
  return effort ? `${name} · ${effort}` : name
}

let lastAsks = ''
function renderAsks(): void {
  const list = mine()
  const now = list.map((p) => p.requestId).join('|')
  if (now === lastAsks) return
  lastAsks = now
  const host = $('#asks')
  host.textContent = ''
  list.forEach((p, i) => host.appendChild(isAsk(p) ? askCard(p, (a) => respond(p, a)).el : toEl(permissionCard(p, i === 0))))
  if (stick) requestAnimationFrame(() => ($('#log').scrollTop = $('#log').scrollHeight))
}

let lastQueue = ''
function renderQueue(): void {
  const html = queue
    .map((q, i) => {
      const p = parseMessage(q.text)
      const extra = p.refs.length + q.images
      const text = p.text || (p.refs.length ? p.refs.map(refLabel).join(', ') : 'image')
      return `<div class="waits"><span class="w-text" title="${esc(q.text.slice(0, 1000))}"><span class="muted">${i ? 'Then' : 'Next'}:</span> ${esc(text)}${p.text && extra ? ` <span class="muted">+${extra}</span>` : ''}</span>${
        q.images ? '' : `<button class="ghost" data-qedit="${esc(q.id)}">Edit</button>`
      }${on('vsSendNow') ? `<button class="ghost" data-qnow="${esc(q.id)}" title="Claude stops what it’s doing and reads this">Send now</button>` : ''}<button class="ghost" data-qdrop="${esc(q.id)}">Remove</button></div>`
    })
    .join('')
  if (html !== lastQueue) $('#queue').innerHTML = lastQueue = html
}

/** what runs beside the reply: subagents at once, a command once it takes a while */
let lastTasks = ''
function renderTasks(): void {
  const now = Date.now()
  const live = on('vsBackground') ? tasks.filter((t) => t.status === 'running' && (t.background || t.kind === 'agent' || now - t.startedAt > 3000)) : []
  const html = live
    .slice(0, 4)
    .map((t) => {
      const what = t.kind === 'agent' ? 'Subagent' : t.background ? 'In the background' : 'Running'
      return `<div class="task"><span class="spinner"></span><span class="w-text" title="${esc([t.description, t.now].filter(Boolean).join('\n'))}"><span class="muted">${what}:</span> ${esc(t.description || 'a task')}${t.now ? ` <span class="muted">${esc(t.now)}</span>` : ''}</span><span class="muted took">${took(Math.max(0, now - t.startedAt))}</span>${
        readOnly()
          ? ''
          : `${t.background ? '' : `<button class="ghost" data-tback="${esc(t.toolUseId ?? '')}" title="The reply goes on while this runs">Run in background</button>`}<button class="ghost" data-tstop="${esc(t.id)}">Stop</button>`
      }</div>`
    })
    .join('')
  const all = html + (live.length > 4 ? `<div class="task muted">and ${live.length - 4} more</div>` : '')
  if (all !== lastTasks) $('#tasks').innerHTML = lastTasks = all
}

const ring = (pct: number): string => {
  const c = 2 * Math.PI * 6
  return `<svg class="ring" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><circle class="full" cx="8" cy="8" r="6" stroke-dasharray="${((c * Math.min(100, pct)) / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 8 8)"/></svg>`
}

/** the suggested next message, while it makes sense to take it */
const offered = (): string => (suggestion && on('vsSuggest') && !running() && !mine().length && !readOnly() ? suggestion : '')

function renderComposer(): void {
  if (!built) return
  const busy = running()
  const waiting = mine().length > 0
  renderAsks()
  renderTasks()
  renderQueue()
  $('#composer').classList.toggle('off', readOnly())
  const input = $<HTMLTextAreaElement>('#input')
  input.disabled = readOnly()
  input.placeholder = readOnly()
    ? `Shared with you by ${meta()?.shared?.by ?? 'someone'}, to read`
    : waiting
      ? 'Answer above, or say what to do instead'
      : busy
        ? 'Queue another message…'
        : chatId
          ? offered() || 'Reply…'
          : 'Ask Photon anything…'
  $('#take').hidden = !offered() || !!draft
  if (input.value !== draft) input.value = draft
  autosize(input)
  $('#thumbs').innerHTML = images
    .map((a, i) => `<div class="thumb"><img src="data:${esc(a.mediaType)};base64,${a.base64}" alt=""><button class="x" data-img="${i}" title="Remove" aria-label="Remove the image">${icons.close}</button></div>`)
    .join('')
  $('#refs').innerHTML = refs.map((r, i) => chip(r, i)).join('')
  const ctx = $('#ctx')
  const open = editor.file
  const has = open && refs.some((r) => r.path === open && String(r.lines ?? '') === String(editor.lines ?? ''))
  ctx.hidden = !open || !!has
  if (open) {
    const n = editor.lines ? editor.lines[1] - editor.lines[0] + 1 : 0
    ctx.innerHTML = `${icons.plus}<span>${esc(base(open))}${n ? `, ${n} line${n === 1 ? '' : 's'}` : ''}</span>`
    ctx.title = editor.lines ? `Add lines ${editor.lines[0]} to ${editor.lines[1]} of ${open} to the message` : `Add ${open} to the message`
  }
  const meter = $('#meter')
  meter.hidden = !context || !on('vsContext')
  if (context) {
    const pct = Math.round(context.percentage)
    meter.innerHTML = `${ring(pct)}<span>${pct}%</span>`
    meter.title = `${pct}% of this chat’s context is used`
    meter.classList.toggle('high', pct >= 80)
  }
  const mode = MODES.find((x) => x.value === modeOf()) ?? MODES[0]
  const modeBtn = $('#mode')
  modeBtn.innerHTML = `<span>${esc(mode.short)}</span>`
  modeBtn.className = `pill mode-${mode.value}`
  modeBtn.title = `${mode.label}: ${mode.hint} (Shift+Tab to switch)`
  $('#model').innerHTML = `<span>${esc(modelLabel())}</span>`
  $('#model').title = `Model: ${modelLabel()}`
  const nothing = !draft.trim() && !images.length && !refs.length
  const send = $<HTMLButtonElement>('#send')
  const stops = busy && nothing
  send.innerHTML = stops ? icons.stop : icons.send
  send.className = `send${stops ? ' stop' : ''}${!stops && nothing ? ' idle' : ''}`
  send.title = stops ? 'Stop (Esc)' : busy ? 'Queue this message (Enter)' : 'Send (Enter)'
  send.disabled = readOnly()
  $('#slash').hidden = engineOf(meta()) !== 'claude'
}

function autosize(t: HTMLTextAreaElement): void {
  t.style.height = 'auto'
  t.style.height = Math.min(t.scrollHeight, Math.max(160, window.innerHeight * 0.4)) + 'px'
}

// ---- menus
async function setMode(mode: PermissionModeUI): Promise<void> {
  const m = meta()
  if (!m) {
    nextMode = mode
    save()
    return renderComposer()
  }
  m.permissionMode = mode
  renderComposer()
  await call('setMode', m.id, mode).catch(failed)
}

function modelItems(): MenuItem[] {
  const m = meta()
  const current = m ? m.model : nextModel
  const list: MenuItem[] = models.map((x) => ({
    label: x.displayName,
    hint: x.description,
    section: engineName(engineOf(m)),
    checked: x.value === current || (!current && x === models[0]),
    run: () => {
      if (m) {
        m.model = x.value
        void call('setModel', m.id, x.value).catch(failed)
      } else {
        nextModel = x.value
        save()
      }
      renderComposer()
    }
  }))
  const model = models.find((x) => x.value === current) ?? models[0]
  // left out when Claude Code hasn't said yet; empty when the model has none
  const levels = model?.efforts ?? ['low', 'medium', 'high']
  if (engineOf(m) === 'claude' && on('vsEffort') && levels.length) {
    const now = (m ? m.effort : nextEffort) ?? ''
    const pick = (e: '' | Effort) => (): void => {
      if (m) {
        m.effort = e || undefined
        void call('setEffort', m.id, e).catch(failed)
      } else {
        nextEffort = e
        save()
      }
      renderComposer()
    }
    list.push({ label: usualEffort ? `Default (${effortName(usualEffort)})` : 'Default', section: 'Effort', checked: !now, run: pick('') })
    for (const e of EFFORTS) if (levels.includes(e.value)) list.push({ label: e.label, section: 'Effort', checked: now === e.value, run: pick(e.value) })
  }
  if (m)
    for (const e of ENGINES)
      if (canSwitchTo(e.value, engineOf(m)))
        list.push({
          label: `Switch to ${e.label}`,
          section: 'Harness',
          hint: 'Carries on this chat there',
          run: () => {
            void call<SessionMeta>('setEngine', m.id, e.value)
              .then(async (nm) => {
                sessions = sessions.map((s) => (s.id === nm.id ? nm : s))
                await loadModels()
                renderComposer()
              })
              .catch(failed)
          }
        })
  return list.length ? list : [{ label: 'No models listed', run: () => undefined }]
}

function contextItems(): MenuItem[] {
  if (!context) return []
  const k = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
  const top = [...context.categories].filter((c) => c.tokens > 0 && !/free|buffer/i.test(c.name)).sort((a, b) => b.tokens - a.tokens)
  return [
    {
      label: `${k(context.totalTokens)} of ${k(context.maxTokens)} tokens used`,
      hint: top
        .slice(0, 4)
        .map((c) => `${c.name} ${k(c.tokens)}`)
        .join(', '),
      section: 'Context',
      run: () => undefined
    },
    ...(engineOf(meta()) === 'claude' && !readOnly()
      ? [{ label: 'Compact the chat', hint: 'Claude sums up what came before, so there’s room to go on. The messages stay here', icon: icons.archive, section: '', run: () => void sendText('/compact').catch(failed) }]
      : [])
  ]
}

function moreItems(): MenuItem[] {
  const m = meta()
  const own = m && !m.shared
  const patch = (p: Partial<SessionMeta>): void => void call<SessionMeta>('updateSession', m!.id, p).catch(failed)
  const open = (where: string): (() => void) => () => post({ type: 'openIn', where, chatId })
  return [
    ...(own
      ? [
          { label: 'Rename', icon: icons.pencil, run: startRename },
          { label: m.pinned ? 'Unpin' : 'Pin to the top of the list', icon: icons.pin, run: () => patch({ pinned: !m.pinned }) },
          ...(on('vsArchive') ? [{ label: m.archived ? 'Bring back from the archive' : 'Archive', icon: icons.archive, run: () => patch({ archived: !m.archived }) }] : []),
          ...(on('vsFork') && history.length && !running() ? [{ label: 'Fork this chat', icon: icons.fork, run: () => void fork().catch(failed) }] : [])
        ]
      : []),
    ...(on('vsMoveAround') && history.length ? [{ label: 'Find in this chat', icon: icons.search, section: '   ', run: find }] : []),
    ...(on('vsFocusView') ? [{ label: 'Focus view', icon: icons.focus, section: '   ', checked: focusView, run: () => setFocusView(!focusView) }] : []),
    ...(on('vsReview') && changes().files ? [{ label: 'Review all changes', icon: icons.diff, section: '   ', run: review }] : []),
    ...(state.can.export !== false && history.length
      ? [{ label: 'Export as Markdown…', icon: icons.download, section: '   ', run: () => post({ type: 'export', title: m?.title ?? 'Chat', text: toMarkdown(m?.title || 'Chat', turns(history), (ts) => new Date(ts).toLocaleString()) }) }]
      : []),
    ...(on('vsMessageTools') ? bookmarks.filter((x) => sections.has(x.key)).slice(-8).map((x) => ({ label: x.text, icon: icons.marked, section: 'Bookmarks', run: () => bring(sections.get(x.key)!) })) : []),
    ...(isTab
      ? [
          { label: 'Move to the side bar', icon: icons.sidebar, section: ' ', run: open('sidebar') },
          { label: state.maximized ? 'Restore the layout' : 'Fill the window', icon: state.maximized ? icons.minimize : icons.maximize, section: ' ', run: () => post({ type: 'toggleMaximize' }) }
        ]
      : [
          { label: 'Open in an editor tab', icon: icons.tab, section: ' ', run: open('tab') },
          { label: 'Open full screen', icon: icons.maximize, section: ' ', run: open('full') }
        ]),
    ...(isTab ? WIDTHS.map((w) => ({ label: w.label, section: 'Chat width', icon: '', checked: state.width === w.value, run: () => post({ type: 'width', width: w.value }) })) : []),
    { label: 'Photon in VS Code’s settings', icon: icons.settings, section: '  ', run: () => post({ type: 'settings' }) },
    { label: 'Sign out', icon: icons.signOut, section: '  ', hint: `${state.user ?? ''} · ${state.server.replace(/^https?:\/\//, '')}`, run: () => post({ type: 'signOut' }) }
  ]
}

function find(): void {
  if (built && on('vsMoveAround')) openFind($('#find'), $('#turns'), $('#log'), focusInput)
}

function toggleMenu(b: HTMLElement, items: () => MenuItem[], down = false): void {
  if (openedBy(b)) closeMenu()
  else openMenu(b, items(), { down })
}

/** what "/" offers: the chat's own commands once Claude Code has reported them, else your skills */
function slashChoices(): SlashCommandInfo[] {
  if (engineOf(meta()) !== 'claude') return []
  const own = (chatId && chatCommands[chatId]) || []
  const seenNames = new Set(own.map((c) => c.name))
  return [...own, ...(skills ?? []).filter((k) => k.enabled !== false && !seenNames.has(k.id)).map((k) => ({ name: k.id, description: k.description, argumentHint: '' }))]
}

/** typing "/name" at the start of the reply box: a menu of matching commands and skills */
async function slashMenu(): Promise<void> {
  if (!/^\/\S*$/.test(draft)) return
  if (!skills) skills = await call<SkillInfo[]>('listSkills').catch(() => [])
  const m = /^\/(\S*)$/.exec(draft)
  if (!m) return
  const q = m[1].toLowerCase()
  const all = slashChoices()
  const starts = all.filter((c) => c.name.toLowerCase().startsWith(q))
  const inside = q ? all.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q)) : []
  openMenu(
    $('#input'),
    [...starts, ...inside].slice(0, 40).map((c) => ({
      label: '/' + c.name,
      hint: c.description || c.argumentHint || undefined,
      section: 'Commands and skills',
      run: () => setDraft('/' + c.name + ' ')
    })),
    { typing: true }
  )
}

/** typing "@name": files and folders of the chat's folder, and the ones open here when Photon can't reach them */
let found: { id: number; done: (list: Ref[]) => void } | null = null
let asked = 0
let mentionTimer: ReturnType<typeof setTimeout> | undefined
function mentionMenu(query: string): void {
  clearTimeout(mentionTimer)
  mentionTimer = setTimeout(async () => {
    const n = ++asked
    const id = chatId
    const [there, here] = await Promise.all([
      id && on('vsMentions') ? call<FileMatch[]>('searchFiles', id, query).catch(() => []) : [],
      new Promise<Ref[]>((done) => {
        found = { id: n, done }
        post({ type: 'findFiles', id: n, query, chat: !!id })
        setTimeout(() => done([]), 1500)
      })
    ])
    const input = $<HTMLTextAreaElement>('#input')
    const at = mentionAt(draft, input.selectionStart)
    // you typed on, or went elsewhere
    if (n !== asked || !at || at.query !== query || document.activeElement !== input) return
    const put = (text: string): void => {
      const now = mentionAt(draft, input.selectionStart) ?? at
      const end = now.from + 1 + now.query.length
      draft = draft.slice(0, now.from) + text + draft.slice(end)
      save()
      renderComposer()
      input.focus()
      input.selectionStart = input.selectionEnd = now.from + text.length
    }
    const items: MenuItem[] = [
      ...there.slice(0, 30).map((f) => {
        const path = f.dir && !f.path.endsWith('/') ? f.path + '/' : f.path
        return { label: base(path), hint: path, icon: f.dir ? icons.folder : icons.file, section: 'In the chat’s folder', run: () => put(refToken({ path }) + ' ') }
      }),
      ...here.slice(0, 30).map((r) => ({
        label: base(r.path),
        hint: r.path,
        icon: icons.file,
        section: 'In this window',
        run: () => {
          put('')
          post({ type: 'addPath', path: r.path })
        }
      }))
    ]
    if (items.length) openMenu(input, items, { typing: true })
    else closeMenu()
  }, 120)
}

function typed(): void {
  const input = $<HTMLTextAreaElement>('#input')
  const at = on('vsMentions') ? mentionAt(draft, input.selectionStart) : null
  if (at) return mentionMenu(at.query)
  asked++
  if (/^\/\S*$/.test(draft)) void slashMenu()
  else if (menuTyping()) closeMenu()
}

// ---- doing things
function setDraft(text: string): void {
  draft = text
  save()
  renderComposer()
  focusInput()
}

function insertText(text: string): void {
  setDraft(draft && !/\s$/.test(draft) ? `${draft} ${text}` : draft + text)
}

function addRefs(list: Ref[]): void {
  for (const r of list) {
    const same = refs.findIndex((x) => x.path === r.path && String(x.lines ?? '') === String(r.lines ?? ''))
    if (same >= 0) refs[same] = r
    else refs.push(r)
  }
  save()
  renderComposer()
  focusInput()
}

function startRename(): void {
  const m = meta()
  if (!m || m.shared) return
  renaming = true
  const el = $('#title')
  const input = document.createElement('input')
  input.className = 't-rename'
  input.value = m.title
  input.setAttribute('aria-label', 'The chat’s name')
  el.replaceWith(input)
  input.focus()
  input.select()
  const done = (keep: boolean): void => {
    if (!renaming) return
    renaming = false
    input.replaceWith(el)
    const t = input.value.trim()
    if (keep && t && t !== m.title) {
      m.title = t
      void call('updateSession', m.id, { title: t }).catch(failed)
    }
    renderHeader()
  }
  input.addEventListener('blur', () => done(true))
  input.addEventListener('keydown', (ev) => {
    ev.stopPropagation()
    if (ev.key !== 'Enter' && ev.key !== 'Escape') return
    // or the reply box, which takes the focus next, would get the key too
    ev.preventDefault()
    done(ev.key === 'Enter')
    focusInput()
  })
}

function focusInput(): void {
  const input = document.getElementById('input') as HTMLTextAreaElement | null
  if (!input || renaming) return
  input.focus()
  input.selectionStart = input.selectionEnd = input.value.length
}

function respond(r: PermissionRequest, d: unknown): void {
  permissions = permissions.filter((p) => p !== r)
  renderComposer()
  renderLog()
  focusInput()
  void call('respond', r.sessionId, r.requestId, d).catch(failed)
}

function answer(r: PermissionRequest, act: string): void {
  if (act !== 'deny') return respond(r, { behavior: 'allow', always: act === 'always' })
  const message = draft.trim() || undefined
  if (message) {
    draft = ''
    save()
  }
  respond(r, { behavior: 'deny', message })
}

const findTool = (id: string): Tool | undefined => {
  for (const m of history) for (const p of m.parts) if (p.kind === 'tool' && p.toolUseId === id) return p
  return undefined
}

async function copied(text: string, b: HTMLElement): Promise<void> {
  await copyText(text)
  if (b.dataset.was) return
  b.dataset.was = b.innerHTML
  b.classList.add('done')
  b.innerHTML = b.classList.contains('icon') ? icons.check : `${icons.check}<span>Copied</span>`
  setTimeout(() => {
    b.innerHTML = b.dataset.was ?? ''
    delete b.dataset.was
    b.classList.remove('done')
  }, 1200)
}

async function editQueued(id: string): Promise<void> {
  const q = queue.find((x) => x.id === id)
  if (!q || !chatId) return
  await call('unqueue', chatId, id)
  queue = queue.filter((x) => x !== q)
  giveBack([q.text])
}

/** messages that weren't sent after all go back in the reply box, before what's there now */
function giveBack(list: string[]): void {
  const parts = list.map(parseMessage)
  draft = [...parts.map((p) => p.text), draft].filter((t) => t.trim()).join('\n\n')
  refs = [...parts.flatMap((p) => p.refs), ...refs]
  save()
  renderComposer()
  focusInput()
}

// ---- events from the page
const hit = (t: HTMLElement, name: string): HTMLElement | null => t.closest<HTMLElement>(`[data-${name}]`)

app.addEventListener('click', (ev) => {
  const t = ev.target as HTMLElement
  const open = hit(t, 'open')
  if (open) {
    ev.preventDefault()
    ev.stopPropagation()
    return post({ type: 'openFile', path: open.dataset.open, line: open.dataset.line ? Number(open.dataset.line) : undefined, cwd: meta()?.cwd })
  }
  const diff = hit(t, 'diff')
  if (diff) {
    const p = findTool(diff.dataset.diff!)
    if (!p) return
    const input = parsedInput(p)
    const d = diffRows(p, input)
    return post({ type: 'openDiff', path: field(input, 'file_path', 'filePath', 'notebook_path') || 'file', before: d.before, after: d.after })
  }
  const cp = hit(t, 'copy')
  if (cp) return void copied(cp.closest('.codeblock')?.querySelector('code')?.textContent ?? '', cp)
  const ct = hit(t, 'copyturn')
  if (ct) {
    const turn = shown.find((x) => x.key === ct.dataset.copyturn)
    return void (turn && copied(replyText(turn), ct))
  }
  const rw = hit(t, 'rewind')
  if (rw) return openedBy(rw) ? closeMenu() : void rewindMenu(rw).catch(failed)
  const pr = hit(t, 'proposed')
  if (pr) {
    const r = permissions.find((p) => p.requestId === pr.dataset.proposed)
    if (!r) return
    const d = diffRows({ kind: 'tool', toolUseId: r.requestId, name: r.toolName, input: r.input, done: false }, r.input)
    return post({ type: 'openProposed', path: field(r.input, 'file_path', 'filePath', 'notebook_path') || 'file', cwd: meta()?.cwd, before: d.before, after: d.after, input: r.input })
  }
  const again = hit(t, 'again')
  if (again) return openedBy(again) ? closeMenu() : void tryAgain(again).catch(failed)
  const fk = hit(t, 'fork')
  if (fk) return void fork(fk.dataset.fork).catch(failed)
  const mk = hit(t, 'mark')
  if (mk && chatId) {
    const key = mk.dataset.mark!
    const turn = shown.find((x) => x.key === key)
    if (!turn) return
    const had = bookmarks.some((x) => x.key === key)
    const text = replyText(turn).replace(/[#*`>_]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60)
    bookmarks = had ? bookmarks.filter((x) => x.key !== key) : [...bookmarks, { key, text }]
    post({ type: 'bookmark', chatId, list: bookmarks })
    return renderLog()
  }
  const back = hit(t, 'tback')
  if (back && chatId) return void call('runInBackground', chatId, back.dataset.tback || undefined).catch(failed)
  const end = hit(t, 'tstop')
  if (end && chatId) return void call('stopTask', chatId, end.dataset.tstop).catch(failed)
  const more = hit(t, 'more')
  if (more) {
    const k = more.dataset.more!
    opened.set(k, !opened.get(k))
    return renderLog()
  }
  const perm = hit(t, 'perm')
  if (perm) {
    const r = permissions.find((p) => p.requestId === hit(perm, 'req')?.dataset.req)
    return void (r && answer(r, perm.dataset.perm!))
  }
  const q = hit(t, 'qedit') ?? hit(t, 'qnow') ?? hit(t, 'qdrop')
  if (q && chatId) {
    const { qedit, qnow, qdrop } = q.dataset
    if (qedit) void editQueued(qedit).catch(failed)
    else if (qnow) void call('sendNow', chatId, qnow).catch(failed)
    else void call('unqueue', chatId, qdrop).catch(failed)
    return
  }
  const sug = hit(t, 'suggest')
  if (sug) {
    const s = sug.dataset.suggest!
    if (editor.file && /open file|selection|this file/.test(s)) post({ type: 'addActiveFile' })
    return setDraft(s)
  }
  const ref = hit(t, 'ref')
  if (ref) {
    refs.splice(Number(ref.dataset.ref), 1)
    save()
    return renderComposer()
  }
  const img = hit(t, 'img')
  if (img) {
    images.splice(Number(img.dataset.img), 1)
    return renderComposer()
  }
  const b = hit(t, 'act')
  switch (b?.dataset.act) {
    case 'signIn':
    case 'signInKey':
    case 'cancelSignIn':
      return post({ type: b.dataset.act })
    case 'rename':
      return startRename()
    case 'review':
      return review()
    case 'focusView':
      return setFocusView(!focusView)
    case 'take':
      return setDraft(offered())
    case 'chats':
      return post({ type: 'showChats' })
    case 'new':
      return void openChat(null)
    case 'more':
      return toggleMenu(b, moreItems, true)
    case 'model':
      return toggleMenu(b, modelItems)
    case 'mode':
      return toggleMenu(b, () => MODES.map((x) => ({ label: x.label, hint: x.hint, icon: x.icon, checked: x.value === modeOf(), run: () => void setMode(x.value) })))
    case 'context':
      return toggleMenu(b, contextItems)
    case 'slash':
      if (!draft.trim()) setDraft('/')
      return typed()
    case 'send':
      if (running() && !draft.trim() && !images.length && !refs.length) return stop()
      return void sendDraft()
    case 'attach':
      return post({ type: 'pickFiles' })
    case 'addFile':
      return post({ type: 'addActiveFile' })
    case 'jump':
      stick = true
      $('#log').scrollTo({ top: $('#log').scrollHeight, behavior: 'smooth' })
      return
    case 'dismiss':
      notice = ''
      return renderBanners()
  }
})

app.addEventListener(
  'toggle',
  (ev) => {
    const d = ev.target as HTMLDetailsElement
    const k = d.dataset?.keep
    if (!k || opened.get(k) === d.open || (!d.open && !opened.has(k))) return
    opened.set(k, d.open)
    // a fold's rows are made when it opens
    if (k.startsWith('s:') && d.classList.contains('steps')) renderLog()
  },
  true
)

app.addEventListener('input', (ev) => {
  const t = ev.target as HTMLTextAreaElement
  if (t.id !== 'input') return
  draft = t.value
  save()
  autosize(t)
  typed()
  const nothing = !draft.trim() && !images.length && !refs.length
  const send = $('#send')
  if (send.classList.contains('idle') !== (nothing && !running()) || send.classList.contains('stop') !== (nothing && running())) renderComposer()
})

app.addEventListener('paste', (ev) => {
  const files = [...(ev.clipboardData?.items ?? [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
  if (!files.length || readOnly()) return
  ev.preventDefault()
  for (const it of files) {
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
  const list = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#'))
  if (list.length) post({ type: 'addDropped', list: list.slice(0, 50) })
})

document.addEventListener('keydown', (ev) => {
  const t = ev.target as HTMLElement
  if (menuKey(ev, focusInput)) return
  if (!built) return
  const typing = /^(INPUT|TEXTAREA)$/.test(t.tagName)
  const first = mine()[0]
  if (first && (!typing || (t.id === 'input' && !draft)) && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    if (isAsk(first)) {
      if (askCard(first, (a) => respond(first, a)).key(ev)) return ev.preventDefault()
    } else if (/^[1-3]$/.test(ev.key)) {
      const b = app.querySelectorAll<HTMLElement>('.perm.active [data-perm]')[Number(ev.key) - 1]
      if (b) {
        ev.preventDefault()
        return answer(first, b.dataset.perm!)
      }
    }
  }
  if (ev.key.toLowerCase() === 'f' && (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && on('vsMoveAround')) {
    ev.preventDefault()
    return find()
  }
  if (ev.key === 'Escape' && running() && !ev.isComposing) {
    ev.preventDefault()
    return stop()
  }
  if (t.id !== 'input') return
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault()
    void sendDraft()
  } else if (ev.key === 'Tab' && ev.shiftKey) {
    ev.preventDefault()
    void setMode(CYCLE[(CYCLE.indexOf(modeOf()) + 1) % CYCLE.length])
  } else if (ev.key === 'Tab' && !draft && offered()) {
    ev.preventDefault()
    setDraft(offered())
  } else if (ev.key === 'Backspace' && refs.length && !draft) {
    refs.pop()
    save()
    renderComposer()
  }
})

// ---- quoting: a button by the words you select in a reply
let quoteBtn: HTMLElement | null = null
const chosenText = (): Range | null => {
  const s = getSelection()
  if (!built || !s || s.isCollapsed || !s.rangeCount || !String(s).trim()) return null
  const r = s.getRangeAt(0)
  const inside = (n: Node): boolean => !!(n instanceof Element ? n : n.parentElement)?.closest('.turn')
  return inside(r.startContainer) && inside(r.endContainer) ? r : null
}
function offerQuote(): void {
  const r = on('vsMessageTools') && !readOnly() ? chosenText() : null
  if (!r) {
    if (quoteBtn) quoteBtn.hidden = true
    return
  }
  if (!quoteBtn) {
    quoteBtn = toEl(`<button class="quote">${icons.quote}<span>Quote</span></button>`)
    document.body.appendChild(quoteBtn)
    // or pressing it would clear the selection first
    quoteBtn.addEventListener('mousedown', (ev) => ev.preventDefault())
    quoteBtn.addEventListener('click', () => {
      const text = String(getSelection() ?? '').trim()
      quoteBtn!.hidden = true
      getSelection()?.removeAllRanges()
      if (text) setDraft(`${draft.trim() ? draft.trimEnd() + '\n\n' : ''}${text.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')}\n\n`)
    })
  }
  quoteBtn.hidden = false
  const rects = r.getClientRects()
  const end = rects[rects.length - 1] ?? r.getBoundingClientRect()
  const box = quoteBtn.getBoundingClientRect()
  quoteBtn.style.left = `${Math.max(6, Math.min(end.right - box.width / 2, innerWidth - box.width - 6))}px`
  quoteBtn.style.top = `${end.bottom + box.height + 10 > innerHeight ? end.top - box.height - 6 : end.bottom + 6}px`
}
document.addEventListener('mouseup', () => setTimeout(offerQuote))
document.addEventListener('selectionchange', () => {
  if (quoteBtn && !quoteBtn.hidden && !chosenText()) quoteBtn.hidden = true
})
app.addEventListener('scroll', () => quoteBtn && (quoteBtn.hidden = true), true)

window.addEventListener('focus', () => post({ type: 'focus' }))
document.addEventListener('visibilitychange', seen)
window.addEventListener('resize', () => {
  const input = document.getElementById('input') as HTMLTextAreaElement | null
  if (input) autosize(input)
  if (stick && built) $('#log').scrollTop = $('#log').scrollHeight
})

// ---- messages from the extension
onMessage((m) => {
  switch (m.type) {
    case 'colors':
      return applyColors(m.colors as Colors)
    case 'state': {
      const was = state
      state = { ...blank, ...(m as unknown as PageState) }
      if (!state.signedIn) return renderAll()
      if (!was.signedIn || (state.connected && !was.connected)) {
        // signed in, or back after the connection dropped: things may have moved on meanwhile
        void Promise.all([refreshSessions(), loadWaiting()])
          .then(() => {
            const here = chatId && sessions.some((s) => s.id === chatId) ? chatId : null
            return openChat(here, was.signedIn && here === chatId)
          })
          .catch(failed)
      }
      // a switch may have changed what a message looks like
      if (JSON.stringify(was.on) !== JSON.stringify(state.on)) lastQueue = '\u0000'
      renderAll()
      return seen()
    }
    case 'focused':
      state.focused = !!m.on
      return seen()
    case 'maximized':
      state.maximized = !!m.on
      return
    case 'editor':
      editor = { file: (m.file as string | null) ?? null, lines: (m.lines as [number, number] | null) ?? null }
      return renderComposer()
    case 'addRefs':
      return addRefs(m.refs as Ref[])
    case 'insert':
      return insertText(String(m.text))
    case 'newChat':
      return void openChat(null)
    case 'openChat':
      return void openChat((m.chatId as string | null) ?? null)
    case 'focusInput':
      return focusInput()
    case 'bookmarks':
      if (m.chatId !== chatId) return
      bookmarks = (m.list as Bookmark[]) ?? []
      return built && state.signedIn ? renderLog() : undefined
    case 'found':
      if (found && found.id === m.id) found.done(m.list as Ref[])
      return
    case 'focusView':
      return on('vsFocusView') ? setFocusView(!focusView) : undefined
    case 'find':
      return find()
    case 'moveChat':
      return on('vsMoveAround') ? void moveChat(Number(m.by)).catch(failed) : undefined
    case 'movePrompt':
      return on('vsMoveAround') ? movePrompt(Number(m.by)) : undefined
    case 'event':
      return onEvent(m.e as AgentEvent)
  }
})

// a streaming reply redraws at most once a frame
let waitingFrame = false
function soon(): void {
  if (waitingFrame) return
  waitingFrame = true
  requestAnimationFrame(() => {
    waitingFrame = false
    if (!state.signedIn || !built) return
    renderHeader()
    renderBanners()
    renderLog()
    renderComposer()
  })
}

function onEvent(e: AgentEvent): void {
  if (e.type === 'permission') {
    if (!permissions.some((p) => p.requestId === e.request.requestId)) permissions.push(e.request)
    return soon()
  }
  if (e.type === 'permission-cancel') {
    permissions = permissions.filter((p) => p.requestId !== e.requestId)
    keepCards(permissions)
    return soon()
  }
  if (e.type === 'meta') {
    const i = sessions.findIndex((s) => s.id === e.meta.id)
    if (i >= 0) sessions[i] = e.meta
    else if (!e.meta.design && !e.meta.temporary) sessions.push(e.meta)
    if (e.meta.id === chatId) seen()
    return soon()
  }
  if (!('sessionId' in e) || !e.sessionId) return
  const id = e.sessionId
  if (e.type === 'status') status[id] = e.status
  if (e.type === 'synced' && e.removed) {
    sessions = sessions.filter((s) => s.id !== id)
    if (id === chatId) return void openChat(null)
  }
  if (e.type === 'commands') chatCommands[id] = e.commands
  else if (e.type === 'init' && !chatCommands[id]?.length) chatCommands[id] = e.info.slashCommands.map((name) => ({ name, description: '', argumentHint: '' }))
  if (id !== chatId) return
  if (e.type === 'queue') {
    queue = e.items
    if (e.returned?.length && Date.now() - stoppedAt < 15_000) giveBack(e.returned)
  } else if (e.type === 'context') context = e.usage
  else if (e.type === 'tasks') tasks = e.tasks
  else if (e.type === 'suggestion') suggestion = e.text
  else {
    if (e.type === 'turn-done' && e.isError && e.errorText) notice = e.errorText
    history = applyEvent(history, e)
  }
  soon()
}

document.body.classList.add('new-look')
post({ type: 'ready' })
renderAll()
