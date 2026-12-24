// The Chats list, New Look: your Photon's chats in VS Code's activity bar, in your own groups, with what
// each one is doing. Picking one opens it in the editor (or wherever Settings → Photon → Open In says).
import { ENGINES } from '../../../src/shared/deepseek'
import type { AgentEvent, ChatActivity, ChatSearchHit, PermissionRequest, PlanUsage, SessionMeta } from '../../../src/shared/types'
import type { ChatGroup, VsKey } from '../../../src/shared/vscode'
import { ago, blank, call, onMessage, post, vscode, type PageState } from './bridge'
import { applyColors, type Colors } from './colors'
import { byGroup, dotOf, stateLine, type Doing } from './chats'
import { icons, mark } from './icons'
import { esc } from './markdown'
import { menuKey, openMenu, type MenuItem } from './menu'
import { base } from './tools'

const boot = window.PHOTON_PAGE ?? { host: 'list', chatId: null }
applyColors(boot.colors)

type Filter = 'all' | 'active' | 'needs'
interface Saved {
  folded?: string[]
  filter?: Filter
}
const saved = (vscode.getState() as Saved | undefined) ?? {}

let state: PageState = blank
let sessions: SessionMeta[] = []
let groups: ChatGroup[] = []
let permissions: PermissionRequest[] = []
const busy = new Map<string, number>()
let current: string | null = null
let query = ''
/** chats whose messages match the search, with the words around the match */
let hits = new Map<string, string>()
let filter: Filter = saved.filter ?? 'all'
/** sections you folded; the archive starts folded */
const folded = new Set<string>(saved.folded ?? ['archived'])
let cursor: string | null = null
let renaming: string | null = null
let renamingGroup: string | null = null
let deleting: string | null = null
let usage: PlanUsage | null = null
let notice = ''
let loaded = false
const shownMore = new Set<string>()
const PAGE = 60

const app = document.getElementById('app')!
const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => app.querySelector(sel) as T
const on = (k: VsKey): boolean => state.on[k] === true
const save = (): void => vscode.setState({ folded: [...folded], filter } satisfies Saved)
const failed = (e: unknown): void => {
  notice = (e as Error).message
  render()
}
const engineName = (e: string): string => ENGINES.find((x) => x.value === e)?.label ?? e
const doing = (): Doing => ({ permissions, busy, unread: on('vsUnread') })

let loadedAt = 0
async function load(): Promise<void> {
  loadedAt = Date.now()
  const [list, act, gs] = await Promise.all([
    call<SessionMeta[]>('listSessions'),
    state.modern ? call<ChatActivity>('chatActivity').catch(() => null) : null,
    on('vsGroups') ? call<ChatGroup[]>('chatGroups').catch(() => []) : []
  ])
  sessions = list.filter((s) => !s.design && !s.temporary)
  groups = gs
  if (act) {
    permissions = act.permissions
    for (const id of [...busy.keys()]) if (!act.running.includes(id)) busy.delete(id)
    for (const id of act.running) if (!busy.has(id)) busy.set(id, 0)
  }
  loaded = true
  notice = ''
  render()
  void loadUsage()
}

/** read it all again, at most every five seconds */
let reloading: ReturnType<typeof setTimeout> | undefined
function reload(): void {
  reloading ??= setTimeout(
    () => {
      reloading = undefined
      if (state.signedIn) void load().catch(failed)
    },
    Math.max(200, 5000 - (Date.now() - loadedAt))
  )
}

let usageAt = 0
async function loadUsage(): Promise<void> {
  if (!on('vsUsage') || Date.now() - usageAt < 60_000) return
  usageAt = Date.now()
  // not everyone may see it (Admin → Features): then there's just no bar
  usage = await call<PlanUsage>('usage').catch(() => null)
  render()
}

// ---- drawing
function row(s: SessionMeta): string {
  if (renaming === s.id) return `<div class="row"><span class="dot"></span><input class="edit" id="rename" value="${esc(s.title || '')}" aria-label="The chat’s name"></div>`
  if (deleting === s.id)
    return `<div class="row ask-del"><span class="r-main"><span class="r-title">Delete “${esc(s.title || 'New chat')}”?</span></span><button class="ghost" data-act="keep">Keep</button><button class="danger mini" data-act="del">Delete</button></div>`
  const d = doing()
  const dot = dotOf(s, d)
  const where = [base(s.cwd), (s.engine ?? 'claude') === 'claude' ? '' : engineName(s.engine!), s.shared ? `shared by ${s.shared.by}` : ''].filter(Boolean).join(' · ')
  const line = hits.get(s.id) ?? stateLine(s, d) ?? where
  return `<div class="row${s.id === current ? ' current' : ''}${s.id === cursor ? ' cursor' : ''} ${dot}" role="option" aria-selected="${s.id === current}" data-chat="${esc(s.id)}" draggable="${on('vsGroups') && !s.shared}" title="${esc(s.title || 'New chat')}">
<span class="dot"></span><span class="r-main"><span class="r-title">${s.pinned ? `<span class="pinned">${icons.pin}</span>` : ''}${esc(s.title || 'New chat')}</span><span class="r-line">${esc(line)}</span></span><span class="r-time">${ago(s.updatedAt)}</span><button class="icon r-more" data-rowmenu="${esc(s.id)}" title="More" aria-label="More for ${esc(s.title || 'New chat')}">${icons.more}</button></div>`
}

function listed(): SessionMeta[] {
  const q = query.trim().toLowerCase()
  const d = doing()
  return sessions.filter((s) => {
    if (q && !(s.title || '').toLowerCase().includes(q) && !base(s.cwd).toLowerCase().includes(q) && !hits.has(s.id)) return false
    const dot = dotOf(s, d)
    if (filter === 'active') return dot === 'needs' || dot === 'working'
    if (filter === 'needs') return dot === 'needs' || dot === 'unread'
    return true
  })
}

let redrawing = false
function renderList(): void {
  // a name you're typing stays as it is until you're done
  if ((renaming || renamingGroup) && app.querySelector('.edit')) return
  const list = listed()
  const parts = byGroup(list, on('vsGroups') ? groups : [], { archive: on('vsArchive'), grouped: on('vsGroups') && groups.length > 0, all: filter === 'all' && !query.trim() })
  const html = parts
    .map((p) => {
      // what you searched for always shows
      const closed = folded.has(p.id) && !query.trim()
      const n = shownMore.has(p.id) || query.trim() ? 1000 : PAGE
      const head =
        renamingGroup === p.id && p.group
          ? `<div class="sec-head"><input class="edit" id="group-name" value="${esc(p.group.name)}" aria-label="The group’s name"></div>`
          : `<div class="sec-head" data-sec="${esc(p.id)}"${p.group ? ` data-group="${esc(p.group.id)}"` : ''} role="button" aria-expanded="${!closed}"><span class="chev${closed ? '' : ' open'}">${icons.chevronRight}</span><span class="sec-name">${esc(p.name)}</span><span class="grow"></span>${
              p.group ? `<button class="icon r-more" data-groupmenu="${esc(p.group.id)}" title="More" aria-label="More for the group ${esc(p.name)}">${icons.more}</button>` : ''
            }<span class="count">${p.chats.length}</span></div>`
      return `<section class="sec" data-drop="${p.drop ? esc(p.group?.id ?? '') : 'no'}">${head}${
        closed
          ? ''
          : p.chats.slice(0, n).map(row).join('') +
            (p.chats.length > n ? `<button class="ghost more-rows" data-showmore="${esc(p.id)}">Show ${p.chats.length - n} more</button>` : '') +
            (!p.chats.length ? '<div class="none muted">Drag chats here</div>' : '')
      }</section>`
    })
    .join('')
  const nothing = !loaded ? 'Loading your chats…' : query.trim() ? 'No chats match.' : filter === 'needs' ? 'Nothing needs you.' : filter === 'active' ? 'Nothing is running.' : 'No chats yet.'
  redrawing = true
  $('#list').innerHTML = html || `<div class="none muted">${nothing}</div>`
  redrawing = false
  const edit = document.getElementById('rename') ?? document.getElementById('group-name')
  if (edit && document.activeElement !== edit) {
    ;(edit as HTMLInputElement).focus()
    ;(edit as HTMLInputElement).select()
  }
}

function usageBar(): string {
  const w = usage?.available ? usage.windows.find((x) => x.key === 'five_hour' && x.utilization !== null) : undefined
  if (!w || !on('vsUsage')) return ''
  const pct = Math.round(w.utilization!)
  const resets = w.resetsAt ? new Date(w.resetsAt) : null
  const at = resets ? `Starts again at ${resets.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : ''
  return `<div class="usage${pct >= 80 ? ' high' : ''}" title="${esc([at, ...usage!.windows.filter((x) => x !== w && x.utilization !== null).map((x) => `${x.label}: ${Math.round(x.utilization!)}%`)].filter(Boolean).join('\n'))}"><div class="usage-line"><span>Usage</span><span>${pct}% of 5 hours</span></div><div class="usage-bar"><span></span></div></div>`
}

let built = false
function render(): void {
  if (!state.signedIn) {
    built = false
    app.innerHTML = `<div class="l-welcome"><div>${mark(44, state.signingIn)}</div><p>${state.signingIn ? 'Press <b>Approve</b> in the browser, and VS Code signs in by itself.' : 'Your Photon’s chats show here once you sign in.'}</p>${
      state.error ? `<p class="error">${esc(state.error)}</p>` : ''
    }<button class="primary wide" data-act="signIn">${state.signingIn ? 'Open the browser again' : 'Sign in with your browser'}</button>${state.signingIn ? '<a data-act="cancelSignIn">Cancel</a>' : '<a data-act="signInKey">Use an app key</a>'}</div>`
    return
  }
  if (!built) {
    app.innerHTML = `<div class="l"><div class="l-top"><label class="search">${icons.search}<input id="q" type="text" placeholder="Search titles and messages" spellcheck="false" aria-label="Search titles and messages"><button class="icon" id="clear" data-act="clear" title="Clear" hidden>${icons.close}</button></label>
<div class="filters" role="tablist"></div></div><div id="note"></div><div id="list" class="l-list" role="listbox" tabindex="0" aria-label="Chats"></div><div id="usage"></div></div>`
    built = true
  }
  const d = doing()
  const live = sessions.filter((s) => !s.archived)
  const needs = live.filter((s) => dotOf(s, d) === 'needs').length
  app.querySelector('.filters')!.innerHTML = (
    [
      ['all', 'All'],
      ['active', 'Active'],
      ['needs', 'Needs you']
    ] as [Filter, string][]
  )
    .map(([k, label]) => `<button class="f${filter === k ? ' on' : ''}" role="tab" aria-selected="${filter === k}" data-filter="${k}">${label}${k === 'needs' && needs ? `<span class="n">${needs}</span>` : ''}</button>`)
    .join('')
  $('#clear').hidden = !query
  $('#note').innerHTML = notice
    ? `<div class="banner error"><span class="grow">${esc(notice)}</span><button class="icon" data-act="dismiss" title="Dismiss">${icons.close}</button></div>`
    : state.connected
      ? ''
      : `<div class="banner"><span class="spinner"></span>Reconnecting…</div>`
  renderList()
  $('#usage').innerHTML = usageBar()
  const fill = app.querySelector<HTMLElement>('.usage-bar span')
  if (fill) fill.style.width = `${Math.min(100, Math.round(usage!.windows.find((x) => x.key === 'five_hour')!.utilization!))}%`
  post({ type: 'badge', count: needs })
}

let waiting = false
function soon(): void {
  if (waiting) return
  waiting = true
  requestAnimationFrame(() => {
    waiting = false
    render()
  })
}
setInterval(soon, 30_000)

// ---- doing things
function patch(id: string, p: Partial<SessionMeta>): void {
  const s = sessions.find((x) => x.id === id)
  if (s) Object.assign(s, p)
  render()
  void call<SessionMeta>('updateSession', id, p).catch((e) => (failed(e), void load().catch(failed)))
}

async function saveGroups(next: ChatGroup[]): Promise<void> {
  groups = next
  render()
  groups = await call<ChatGroup[]>('saveChatGroups', next)
  render()
}

function newGroup(withChat?: string): void {
  const id = 'g-' + Math.random().toString(36).slice(2, 10)
  filter = 'all'
  query = ''
  if (built) ($('#q') as HTMLInputElement).value = ''
  renamingGroup = 'g:' + id
  void saveGroups([...groups, { id, name: 'New group' }])
    .then(() => {
      if (withChat) patch(withChat, { group: id })
      renderList()
    })
    .catch(failed)
}

function rowMenu(s: SessionMeta): MenuItem[] {
  const open = [
    { label: 'Open', icon: icons.open, run: () => post({ type: 'open', chatId: s.id }) },
    { label: 'Open in a new tab', icon: icons.tab, run: () => post({ type: 'open', chatId: s.id, fresh: true }) }
  ]
  if (s.shared) return open
  const away = !!s.archived
  return [
    ...open,
    { label: 'Rename', icon: icons.pencil, section: ' ', run: () => ((renaming = s.id), renderList()) },
    { label: s.pinned ? 'Unpin' : 'Pin to the top', icon: icons.pin, section: ' ', run: () => patch(s.id, { pinned: !s.pinned }) },
    ...(on('vsFork') && !busy.has(s.id)
      ? [
          {
            label: 'Fork: a copy to carry on in',
            icon: icons.fork,
            section: ' ',
            run: () =>
              void call<SessionMeta>('forkChat', s.id)
                .then((m) => post({ type: 'open', chatId: m.id }))
                .catch(failed)
          }
        ]
      : []),
    ...(on('vsUnread') && !busy.has(s.id) ? [{ label: s.unread ? 'Mark as read' : 'Mark as unread', icon: icons.unread, section: ' ', run: () => patch(s.id, { unread: !s.unread }) }] : []),
    ...(on('vsGroups')
      ? [
          ...groups.map((g) => ({ label: g.name, icon: icons.folder, section: 'Move to', checked: s.group === g.id, run: () => patch(s.id, { group: s.group === g.id ? '' : g.id }) })),
          ...(s.group ? [{ label: 'No group', icon: '', section: 'Move to', run: () => patch(s.id, { group: '' }) }] : []),
          { label: 'New group…', icon: icons.newGroup, section: 'Move to', run: () => newGroup(s.id) }
        ]
      : []),
    ...(on('vsArchive') ? [{ label: away ? 'Bring back' : 'Archive', icon: icons.archive, section: '  ', run: () => patch(s.id, { archived: !away }) }] : []),
    { label: 'Delete…', icon: icons.trash, section: '  ', danger: true, run: () => ((deleting = s.id), renderList()) }
  ]
}

function groupMenu(id: string): MenuItem[] {
  const i = groups.findIndex((g) => g.id === id)
  if (i < 0) return []
  const swap = (j: number): void => {
    const next = [...groups]
    ;[next[i], next[j]] = [next[j], next[i]]
    void saveGroups(next).catch(failed)
  }
  return [
    { label: 'Rename', icon: icons.pencil, run: () => ((renamingGroup = 'g:' + id), renderList()) },
    ...(i > 0 ? [{ label: 'Move up', icon: '', run: () => swap(i - 1) }] : []),
    ...(i < groups.length - 1 ? [{ label: 'Move down', icon: '', run: () => swap(i + 1) }] : []),
    { label: 'Remove the group', hint: 'Its chats stay, with no group', icon: icons.trash, danger: true, run: () => void saveGroups(groups.filter((g) => g.id !== id)).catch(failed) }
  ]
}

function finishEdit(el: HTMLInputElement, keep: boolean): void {
  const name = el.value.trim()
  if (el.id === 'rename' && renaming) {
    const s = sessions.find((x) => x.id === renaming)
    renaming = null
    if (keep && s && name && name !== s.title) return patch(s.id, { title: name })
  } else if (el.id === 'group-name' && renamingGroup) {
    const id = renamingGroup.slice(2)
    renamingGroup = null
    if (keep && name) return void saveGroups(groups.map((g) => (g.id === id ? { ...g, name } : g))).catch(failed)
  } else return
  renderList()
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
function search(q: string): void {
  query = q
  hits = new Map()
  clearTimeout(searchTimer)
  render()
  if (q.trim().length < 2) return
  searchTimer = setTimeout(() => {
    void call<ChatSearchHit[]>('searchChats', q.trim())
      .then((found) => {
        if (query !== q) return
        hits = new Map(found.map((h) => [h.sessionId, h.snippet]))
        render()
      })
      .catch(() => undefined)
  }, 250)
}

// ---- events from the page
app.addEventListener('click', (ev) => {
  const t = ev.target as HTMLElement
  const at = (name: string): HTMLElement | null => t.closest<HTMLElement>(`[data-${name}]`)
  const act = at('act')?.dataset.act
  if (act) {
    if (act === 'signIn' || act === 'signInKey' || act === 'cancelSignIn') return post({ type: act })
    if (act === 'clear') {
      ;($('#q') as HTMLInputElement).value = ''
      $('#q').focus()
      return search('')
    }
    if (act === 'dismiss') notice = ''
    if (act === 'del' && deleting) {
      const id = deleting
      sessions = sessions.filter((s) => s.id !== id)
      void call('deleteSession', id).catch((e) => (failed(e), void load().catch(failed)))
    }
    deleting = null
    return render()
  }
  const f = at('filter')
  if (f) {
    filter = f.dataset.filter as Filter
    save()
    return render()
  }
  const rm = at('rowmenu')
  if (rm) {
    const s = sessions.find((x) => x.id === rm.dataset.rowmenu)
    return void (s && openMenu(rm, rowMenu(s), { down: true }))
  }
  const gm = at('groupmenu')
  if (gm) return openMenu(gm, groupMenu(gm.dataset.groupmenu!), { down: true })
  const more = at('showmore')
  if (more) {
    shownMore.add(more.dataset.showmore!)
    return renderList()
  }
  const chat = at('chat')
  if (chat) {
    cursor = chat.dataset.chat!
    return post({ type: 'open', chatId: cursor, fresh: ev.ctrlKey || ev.metaKey })
  }
  const sec = at('sec')
  if (sec) {
    const id = sec.dataset.sec!
    if (!folded.delete(id)) folded.add(id)
    save()
    return renderList()
  }
})
app.addEventListener('auxclick', (ev) => {
  const chat = (ev.target as HTMLElement).closest<HTMLElement>('[data-chat]')
  if (chat && ev.button === 1) post({ type: 'open', chatId: chat.dataset.chat, fresh: true })
})
app.addEventListener('contextmenu', (ev) => {
  const t = ev.target as HTMLElement
  if (t.tagName === 'INPUT') return
  ev.preventDefault()
  const id = t.closest<HTMLElement>('[data-chat]')?.dataset.chat
  const s = sessions.find((x) => x.id === id)
  if (s) return openMenu({ x: ev.clientX, y: ev.clientY }, rowMenu(s))
  const g = t.closest<HTMLElement>('[data-group]')
  if (g) openMenu({ x: ev.clientX, y: ev.clientY }, groupMenu(g.dataset.group!))
})
app.addEventListener('input', (ev) => {
  const t = ev.target as HTMLInputElement
  if (t.id === 'q') search(t.value)
})
app.addEventListener('focusout', (ev) => {
  const t = ev.target as HTMLInputElement
  if (t.classList?.contains('edit') && !redrawing) finishEdit(t, true)
})

app.addEventListener('mousedown', () => document.body.classList.remove('keys'))

// dragging a chat onto a group
let dragging: string | null = null
app.addEventListener('dragstart', (ev) => {
  dragging = (ev.target as HTMLElement).closest<HTMLElement>('[data-chat]')?.dataset.chat ?? null
  ev.dataTransfer?.setData('text/plain', '')
})
const dropZone = (ev: DragEvent): HTMLElement | null => {
  const z = (ev.target as HTMLElement).closest<HTMLElement>('[data-drop]')
  return dragging && z && z.dataset.drop !== 'no' ? z : null
}
app.addEventListener('dragover', (ev) => {
  const z = dropZone(ev)
  for (const x of app.querySelectorAll('.sec.over')) if (x !== z) x.classList.remove('over')
  if (!z) return
  ev.preventDefault()
  z.classList.add('over')
})
app.addEventListener('drop', (ev) => {
  const z = dropZone(ev)
  if (!z) return
  ev.preventDefault()
  patch(dragging!, { group: z.dataset.drop ?? '' })
})
app.addEventListener('dragend', () => {
  dragging = null
  for (const x of app.querySelectorAll('.sec.over')) x.classList.remove('over')
})

document.addEventListener('keydown', (ev) => {
  if (menuKey(ev, () => $('#list')?.focus())) return
  const t = ev.target as HTMLInputElement
  if (t.classList?.contains('edit')) {
    if (ev.key !== 'Enter' && ev.key !== 'Escape') return
    ev.preventDefault()
    return finishEdit(t, ev.key === 'Enter')
  }
  if (!built) return
  const rows = [...app.querySelectorAll<HTMLElement>('[data-chat]')].map((r) => r.dataset.chat!)
  const i = cursor ? rows.indexOf(cursor) : -1
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault()
    document.body.classList.add('keys')
    cursor = rows[Math.max(0, Math.min(rows.length - 1, i + (ev.key === 'ArrowDown' ? 1 : -1)))] ?? null
    renderList()
    app.querySelector('.row.cursor')?.scrollIntoView({ block: 'nearest' })
  } else if (ev.key === 'Enter' && (cursor || (t.id === 'q' && rows[0]))) post({ type: 'open', chatId: cursor ?? rows[0] })
  else if (ev.key === 'Escape') {
    if (deleting) (deleting = null), renderList()
    else if (query) ($('#q') as HTMLInputElement).value = '', search('')
  } else if (cursor && t.id !== 'q') {
    const s = sessions.find((x) => x.id === cursor)
    if (!s || s.shared) return
    if (ev.key === 'F2') (renaming = s.id), renderList()
    else if (ev.key === 'Delete') (deleting = s.id), renderList()
  }
})

// ---- messages from the extension
onMessage((m) => {
  switch (m.type) {
    case 'colors':
      return applyColors(m.colors as Colors)
    case 'state': {
      const was = state
      state = { ...blank, ...(m as unknown as PageState) }
      const changed = JSON.stringify(was.on) !== JSON.stringify(state.on)
      render()
      if (state.signedIn && (!was.signedIn || changed || (state.connected && !was.connected))) void load().catch(failed)
      return
    }
    case 'focused':
      // back in VS Code: chats and groups may have been changed in the browser or on your phone
      if (m.on && state.signedIn) reload()
      return
    case 'current':
      current = (m.chatId as string | null) ?? null
      // a chat this list hasn't heard of, such as a fork
      if (loaded && current && !sessions.some((s) => s.id === current)) reload()
      return state.signedIn ? render() : undefined
    case 'newGroup':
      return on('vsGroups') ? newGroup() : undefined
    case 'search':
      return (document.getElementById('q') as HTMLInputElement | null)?.focus()
    case 'event':
      return onEvent(m.e as AgentEvent)
  }
})

function onEvent(e: AgentEvent): void {
  if (e.type === 'permission') {
    if (!permissions.some((p) => p.requestId === e.request.requestId)) permissions.push(e.request)
  } else if (e.type === 'permission-cancel') permissions = permissions.filter((p) => p.requestId !== e.requestId)
  else if (e.type === 'meta') {
    const i = sessions.findIndex((s) => s.id === e.meta.id)
    if (i >= 0) sessions[i] = e.meta
    else if (!e.meta.design && !e.meta.temporary) sessions.push(e.meta)
    // moved to a group made somewhere else
    if (e.meta.group && on('vsGroups') && !groups.some((g) => g.id === e.meta.group)) reload()
  } else if (e.type === 'status') {
    if (e.status === 'idle') {
      busy.delete(e.sessionId)
      permissions = permissions.filter((p) => p.sessionId !== e.sessionId)
    } else if (!busy.has(e.sessionId)) busy.set(e.sessionId, Date.now())
  } else if (e.type === 'synced' && e.removed) sessions = sessions.filter((s) => s.id !== e.sessionId)
  else if (e.type === 'turn-done') void loadUsage()
  else return
  soon()
}

document.body.classList.add('new-look')
post({ type: 'ready' })
render()
