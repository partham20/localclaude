import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import type { AuthStatus, ChatSearchHit, Project, SessionMeta } from '../../../shared/types'
import { api } from '../api'
import type { SessionRuntime } from '../App'
import { droppedChats, isChatDrag, startChatDrag } from '../dnd'
import { Avatar, pickAvatar } from './Avatar'
import { AccountPlan } from './Billing'
import { Icon } from './Icon'
import { ProjectIcon } from './ProjectIcon'
import { PHONE, useMedia } from '../useMedia'
import { Menu, type MenuEntry } from './Menu'
import { canManage, useWebUser } from '../web/useWebUser'
import { useFeatures } from '../web/useFeatures'

const RECENT = ['Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days']

function groupLabel(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const startOfDay = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86400000)
  if (days <= 0) return RECENT[0]
  if (days === 1) return RECENT[1]
  if (days < 7) return RECENT[2]
  if (days < 30) return RECENT[3]
  return d.toLocaleString(undefined, { month: 'long', year: 'numeric' })
}

/** the group of chats you put away */
const ARCHIVED = 'Archived'

const folderName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

/** Sidebar width: drag its edge between these; double-click the edge for the default. */
export const SIDEBAR_WIDTH = { min: 240, max: 560, default: 272 }
/** a folder or project group shows this many chats until you ask for more */
const GROUP_PREVIEW = 8

// How the sidebar lists chats (per viewer): grouped by folder or project, or by date; collapsed groups.
const PREFS = 'sidebar.sections'
type Prefs = { collapsed: Record<string, boolean>; hideProjectChats: boolean; groupBy: 'folder' | 'date' }
function loadPrefs(): Prefs {
  try {
    return { collapsed: {}, hideProjectChats: false, groupBy: 'folder', ...JSON.parse(localStorage.getItem(PREFS) ?? '{}') }
  } catch {
    return { collapsed: {}, hideProjectChats: false, groupBy: 'folder' }
  }
}
function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(PREFS, JSON.stringify(p))
  } catch {
    /* per-viewer convenience only */
  }
}

/** Mark the search words inside a snippet. */
function highlight(text: string, query: string): ReactNode {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/"/g, ''))
    .filter((w) => w.length >= 2)
  if (!words.length) return text
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, (c) => '\\' + c))
  const re = new RegExp('(' + escaped.join('|') + ')', 'gi')
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))
}

/** A collapsible sidebar section: Pinned, a folder or project, or a date group. */
/** Browser version: end this browser's session (a form post, so the server can clear the cookie). */
function webSignOut(): void {
  const f = document.createElement('form')
  f.method = 'post'
  f.action = '/logout'
  document.body.append(f)
  f.submit()
}

function Section(props: { label: string; open: boolean; count: number; onToggle: () => void; extra?: ReactNode; title?: string; group?: string; children: ReactNode }) {
  return (
    <div className={'side-section' + (props.open ? '' : ' closed')} data-group={props.group}>
      <div className="group-row">
        <button className="group-label" onClick={props.onToggle} aria-expanded={props.open} title={props.title ?? (props.open ? 'Collapse' : 'Expand')}>
          <span>{props.label}</span>
          {!props.open && <span className="group-count">{props.count}</span>}
          <Icon name="chevron" size={12} className={'chev-i' + (props.open ? ' open' : '')} />
        </button>
        {props.extra}
      </div>
      {props.open && props.children}
    </div>
  )
}

/** A group of chats in the sidebar. */
interface Group {
  key: string
  label: string
  items: SessionMeta[]
  /** folder and project groups: where "+" starts a new chat */
  cwd?: string
  projectId?: string
  title?: string
}

export function Sidebar(props: {
  open: boolean
  /** width in pixels (wide windows; drag the edge to change it) */
  width: number
  onResize: (width: number, done: boolean) => void
  /** what Claude calls you, from Settings ('' = the name from your email) */
  userName: string
  /** your profile picture ('' = your initial) */
  userAvatar: string
  /** change your name or picture right here (the same settings as Settings → General) */
  onProfile: (patch: { userName?: string; userAvatar?: string; showAllChats?: boolean }) => void
  /** browser version, super admins: everyone's chats are listed */
  showAllChats?: boolean
  /** a picture couldn't be read */
  onError: (message: string) => void
  /** "+" on a folder or project group */
  onNewIn: (cwd: string | undefined, projectId: string | undefined) => void
  /** narrow window: slide over the chat instead of taking space */
  overlay: boolean
  onCollapse: () => void
  sessions: SessionMeta[]
  projects: Project[]
  activeId: string | null
  activeProjectId: string | null
  runtime: Record<string, SessionRuntime>
  pending: Record<string, number>
  auth: AuthStatus
  /** chats and designs bill LOCALCLAUDE_API_KEY (shows "API key" instead of the plan) */
  consoleKey: boolean
  canBack: boolean
  canForward: boolean
  onBack: () => void
  onForward: () => void
  onSelect: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
  /** several chats at once (selected with Ctrl/Shift+click, or dragged onto a project) */
  onDeleteChats: (ids: string[]) => void
  onPinChats: (ids: string[], pinned: boolean) => void
  onMoveChats: (ids: string[], projectId: string | undefined) => void
  onExportChats: (ids: string[]) => void
  onRename: (id: string, title: string) => void
  onPin: (id: string, pinned: boolean) => void
  /** the archive and the marks on chats you haven't opened since Claude finished (both also in VS Code) */
  marks: { archive: boolean; unread: boolean }
  onArchive: (id: string, archived: boolean) => void
  onUnread: (id: string, unread: boolean) => void
  onExportChat: (id: string) => void
  /** open a chat found by searching inside messages, with the find bar showing the query */
  onOpenSearchHit: (id: string, query: string) => void
  projectsActive: boolean
  onProjects: () => void
  artifactsActive: boolean
  onArtifacts: () => void
  schedulesActive: boolean
  onSchedules: () => void
  /** the Design page, or a design, is open */
  designActive: boolean
  onDesign: () => void
  onOpenProject: (id: string) => void
  onPinProject: (id: string, pinned: boolean) => void
  onExportAll: () => void
  onImport: () => void
  onSettings: () => void
  /** buttons and status items mods add */
  modItems?: { key: string; label: string; icon?: string; title?: string; onClick: () => void }[]
  statusItems?: { key: string; text: string; title?: string; onClick?: () => void }[]
  /** opens the command palette */
  onPalette?: () => void
  onSignOut: () => void
}) {
  const [filter, setFilter] = useState('')
  /** phones: the drawer is laid out like the Claude app's (title, pinned, recents, a dock with search and new chat) */
  const phone = useMedia(PHONE) && props.overlay
  const [searchOpen, setSearchOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  /** browser version: the Photon account signed in here */
  const webUser = useWebUser()
  const can = useFeatures()
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [prefs, setPrefs] = useState(loadPrefs)
  const archiveOn = props.marks.archive
  const [hits, setHits] = useState<ChatSearchHit[]>([])
  const [showAll, setShowAll] = useState<Record<string, boolean>>({})
  const [selected, setSelected] = useState<string[]>([])
  const [selectMode, setSelectMode] = useState(false)
  const anchor = useRef<string | null>(null)
  /** the project a dragged chat is over */
  const [dropOn, setDropOn] = useState<string | null>(null)
  /** editing your name in the account row */
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  /** set once Enter/Esc/blur has finished the edit, so the blur as the field goes away doesn't save again */
  const nameDone = useRef(false)
  const editName = (): void => {
    nameDone.current = false
    setNameDraft(props.userName)
  }

  // Full-text search inside messages, a moment after you stop typing.
  useEffect(() => {
    const q = filter.trim()
    if (q.length < 2) {
      setHits([])
      return
    }
    let live = true
    const t = setTimeout(() => void api.searchChats(q).then((h) => live && setHits(h)), 200)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [filter])

  const update = (next: typeof prefs): void => {
    setPrefs(next)
    savePrefs(next)
  }
  const searching = filter.trim().length > 0
  // While searching, every section is open so nothing is hidden.
  const isOpen = (label: string): boolean => {
    // by date, older months start collapsed; folders and projects start open
    const collapsedByDefault = label === ARCHIVED || (prefs.groupBy === 'date' && !phone && !RECENT.includes(label) && label !== 'Pinned')
    return searching || !(prefs.collapsed[label] ?? collapsedByDefault)
  }
  const toggle = (label: string): void => update({ ...prefs, collapsed: { ...prefs.collapsed, [label]: isOpen(label) } })

  const { pinnedChats, pinnedProjects, groups } = useMemo(() => {
    const f = filter.trim().toLowerCase()
    const match = (s: SessionMeta): boolean => !f || s.title.toLowerCase().includes(f) || s.cwd.toLowerCase().includes(f)
    const away = (s: SessionMeta): boolean => archiveOn && !!s.archived
    const pinnedChats = props.sessions.filter((s) => s.pinned && !away(s) && match(s))
    const pinnedProjects = props.projects.filter((p) => p.pinned && (!f || p.name.toLowerCase().includes(f)))
    // designs live on the Design page; they show here when pinned or found by searching
    const recent = props.sessions
      .filter((s) => !s.pinned && !away(s) && match(s) && !(prefs.hideProjectChats && s.projectId && !f) && !(s.design && !f))
      .sort((a, b) => b.updatedAt - a.updatedAt)
    const out: Group[] = []
    if (phone) {
      // one list, newest first, like the Claude app
      if (recent.length) out.push({ key: 'Recents', label: 'Recents', items: recent })
    } else if (prefs.groupBy === 'date') {
      for (const s of recent) {
        const g = groupLabel(s.updatedAt)
        const last = out[out.length - 1]
        if (last && last.key === g) last.items.push(s)
        else out.push({ key: g, label: g, items: [s] })
      }
    } else {
      // like Claude Code: a group per folder (chats in a project go under the project), busiest first
      const byKey = new Map<string, Group>()
      for (const s of recent) {
        const project = s.projectId ? props.projects.find((p) => p.id === s.projectId) : undefined
        const key = project ? 'project:' + project.id : 'folder:' + s.cwd.replace(/\\/g, '/').toLowerCase()
        let g = byKey.get(key)
        if (!g) {
          g = project
            ? { key, label: project.name, items: [], projectId: project.id, title: `Project “${project.name}”` }
            : { key, label: folderName(s.cwd), items: [], cwd: s.cwd, title: s.cwd }
          byKey.set(key, g)
          out.push(g)
        }
        g.items.push(s)
      }
    }
    // put away, folded at the bottom
    const archived = props.sessions.filter((s) => away(s) && match(s)).sort((a, b) => b.updatedAt - a.updatedAt)
    if (archived.length) out.push({ key: ARCHIVED, label: ARCHIVED, items: archived })
    return { pinnedChats, pinnedProjects, groups: out }
  }, [props.sessions, props.projects, filter, prefs.hideProjectChats, prefs.groupBy, phone, archiveOn])

  // chats found only inside their messages (title matches are already listed above)
  const shownIds = new Set([...pinnedChats.map((s) => s.id), ...groups.flatMap((g) => g.items.map((s) => s.id))])
  const messageHits = searching ? hits.filter((h) => !shownIds.has(h.sessionId)) : []

  // selecting chats: Ctrl/Cmd+click picks one, Shift+click a range, Esc stops
  const live = selected.filter((id) => props.sessions.some((s) => s.id === id))
  const selecting = selectMode || live.length > 0
  const clearSelection = (): void => {
    setSelected([])
    setSelectMode(false)
  }
  useEffect(() => {
    if (!selecting) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      setSelected([])
      setSelectMode(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selecting])
  const order = [...(isOpen('Pinned') ? pinnedChats : []), ...groups.filter((g) => isOpen(g.key)).flatMap((g) => g.items)].map((s) => s.id)
  const clickChat = (e: MouseEvent, id: string): void => {
    if (e.shiftKey && anchor.current) {
      const a = order.indexOf(anchor.current)
      const b = order.indexOf(id)
      if (a >= 0 && b >= 0) {
        const range = order.slice(Math.min(a, b), Math.max(a, b) + 1)
        setSelected((cur) => [...new Set([...cur, ...range])])
        return
      }
    }
    anchor.current = id
    if (e.ctrlKey || e.metaKey || selecting) setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
    else props.onSelect(id)
  }
  const allPinned = live.length > 0 && live.every((id) => props.sessions.find((s) => s.id === id)?.pinned)
  const anyInProject = live.some((id) => props.sessions.find((s) => s.id === id)?.projectId)
  const dropProps = (projectId: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!isChatDrag(e)) return
      e.preventDefault()
      setDropOn(projectId)
    },
    onDragLeave: () => setDropOn((d) => (d === projectId ? null : d)),
    onDrop: (e: DragEvent) => {
      const ids = droppedChats(e)
      setDropOn(null)
      if (ids?.length) props.onMoveChats(ids, projectId)
    }
  })

  const emailName = props.auth.email ? props.auth.email.split('@')[0] : 'You'
  const name = props.userName.trim() || emailName
  const saveName = (): void => {
    if (nameDraft === null || nameDone.current) return
    nameDone.current = true
    const v = nameDraft.trim()
    setNameDraft(null)
    if (v !== props.userName.trim()) props.onProfile({ userName: v })
  }
  const choosePicture = (): void => {
    pickAvatar().then(
      (img) => img && props.onProfile({ userAvatar: img }),
      (e) => props.onError(e instanceof Error ? e.message : String(e))
    )
  }

  // drag the right edge to resize
  const startResize = (e: MouseEvent): void => {
    e.preventDefault()
    const startX = e.clientX
    const startW = props.width
    let w = startW
    document.body.classList.add('resizing-sidebar')
    const move = (ev: globalThis.MouseEvent): void => {
      w = Math.round(Math.max(SIDEBAR_WIDTH.min, Math.min(SIDEBAR_WIDTH.max, window.innerWidth * 0.6, startW + ev.clientX - startX)))
      props.onResize(w, false)
    }
    const up = (): void => {
      document.body.classList.remove('resizing-sidebar')
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      props.onResize(w, true)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  const projectName = (id?: string): string | undefined => (id ? props.projects.find((p) => p.id === id)?.name : undefined)

  const chatItem = (s: SessionMeta) => {
    const rt = props.runtime[s.id]
    const busy = rt?.status === 'running' || rt?.status === 'starting'
    const pend = props.pending[s.id]
    const proj = projectName(s.projectId)
    const isSel = live.includes(s.id)
    const unread = props.marks.unread && !!s.unread && s.id !== props.activeId
    return (
      <div
        key={s.id}
        className={'session-item' + (unread ? ' unread' : '') + (s.id === props.activeId && !selecting ? ' active' : '') + (isSel ? ' selected' : '')}
        onClick={(e) => clickChat(e, s.id)}
        onMouseDown={(e) => e.shiftKey && e.preventDefault()}
        draggable={editing !== s.id}
        onDragStart={(e) => startChatDrag(e, isSel ? live : [s.id])}
        title={proj ? `${s.title}\nProject: ${proj}` : s.title}
      >
        {selecting ? (
          <span className={'select-box' + (isSel ? ' on' : '')}>{isSel ? '✓' : ''}</span>
        ) : (
          <span className={'item-dot' + (busy ? ' busy' : unread ? ' unread' : '')} aria-hidden />
        )}
        {editing === s.id ? (
          <input
            className="input rename"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={() => {
              if (draft.trim()) props.onRename(s.id, draft.trim())
              setEditing(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'Escape') setEditing(null)
            }}
          />
        ) : (
          <>
            <span className="session-title">{s.title}{s.attempt && <span className="muted"> · try {s.attempt.index}</span>}</span>
            {s.ownedBy && !pend ? (
              <span className="item-icon owner-tag" title={`${s.ownedBy}’s chat`} data-owner={s.ownedBy}>
                {s.ownedBy.slice(0, 1).toUpperCase()}
              </span>
            ) : s.shared && !pend ? (
              <span className="item-icon shared-tag" title={`Shared by ${s.shared.by}${s.shared.level === 'view' ? ' (read only)' : ''}`} data-shared={s.shared.level}>
                <Icon name={s.shared.level === 'view' ? 'eye' : 'comment'} size={14} />
              </span>
            ) : pend ? (
              <span className="badge warn">{pend}</span>
            ) : s.design ? (
              <span className="item-icon" title="Design">
                <Icon name="penTool" size={14} />
              </span>
            ) : s.artifactCount ? (
              <span className="item-icon" title={`${s.artifactCount} artifact${s.artifactCount === 1 ? '' : 's'}`}>
                <Icon name="file" size={14} />
              </span>
            ) : null}
            <div className="more" onClick={(e) => e.stopPropagation()}>
              <Menu
                title="Chat options"
                align="right"
                trigger={<span className="more-dots">⋯</span>}
                entries={s.ownedBy ? [
                  { section: `${s.ownedBy}’s chat (you’re a super admin)` },
                  { key: 'pin', label: s.pinned ? 'Unpin' : 'Pin', onSelect: () => props.onPin(s.id, !s.pinned) },
                  { key: 'export', label: 'Export as Markdown…', onSelect: () => props.onExportChat(s.id) },
                  'divider',
                  {
                    key: 'delete',
                    label: 'Delete',
                    danger: true,
                    onSelect: () => confirm(`Delete "${s.title}"? It's ${s.ownedBy}'s chat. This removes it for them too.`) && props.onDelete(s.id)
                  }
                ] : s.shared ? [
                  { section: `Shared by ${s.shared.by}` },
                  { key: 'export', label: 'Export as Markdown…', onSelect: () => props.onExportChat(s.id) }
                ] : [
                  { key: 'pin', label: s.pinned ? 'Unpin' : 'Pin', onSelect: () => props.onPin(s.id, !s.pinned) },
                  {
                    key: 'rename',
                    label: 'Rename',
                    onSelect: () => {
                      setDraft(s.title)
                      setEditing(s.id)
                    }
                  },
                  ...(archiveOn && !busy ? [{ key: 'archive', label: s.archived ? 'Take out of the archive' : 'Archive', onSelect: () => props.onArchive(s.id, !s.archived) }] : []),
                  ...(props.marks.unread && s.id !== props.activeId ? [{ key: 'unread', label: s.unread ? 'Mark as read' : 'Mark as unread', onSelect: () => props.onUnread(s.id, !s.unread) }] : []),
                  { key: 'export', label: 'Export as Markdown…', onSelect: () => props.onExportChat(s.id) },
                  ...(api.isWeb && webUser ? [{ key: 'share', label: 'Share…', onSelect: () => location.assign(`/chats/${encodeURIComponent(s.id)}/share`) }] : []),
                  ...(proj && s.projectId ? [{ key: 'proj', label: `Open project “${proj}”`, onSelect: () => props.onOpenProject(s.projectId!) }] : []),
                  'divider',
                  {
                    key: 'delete',
                    label: 'Delete',
                    danger: true,
                    onSelect: () => confirm(`Delete "${s.title}"? This removes it from Photon.`) && props.onDelete(s.id)
                  }
                ]}
              />
            </div>
          </>
        )}
      </div>
    )
  }

  const projectItem = (p: Project) => (
    <div
      key={p.id}
      className={'session-item project-item' + (p.id === props.activeProjectId ? ' active' : '') + (dropOn === p.id ? ' drop-target' : '')}
      onClick={() => props.onOpenProject(p.id)}
      title={p.description || p.name}
      {...dropProps(p.id)}
    >
      <span className="item-lead">
        <ProjectIcon project={p} size={phone ? 20 : 15} />
      </span>
      <span className="session-title">{p.name}</span>
      <div className="more" onClick={(e) => e.stopPropagation()}>
        <Menu
          title="Project options"
          align="right"
          trigger={<span className="more-dots">⋯</span>}
          entries={[
            { key: 'open', label: 'Open project', onSelect: () => props.onOpenProject(p.id) },
            { key: 'unpin', label: 'Unpin', onSelect: () => props.onPinProject(p.id, false) }
          ]}
        />
      </div>
    </div>
  )

  const viewMenu: MenuEntry[] = [
    { section: 'Group chats by' },
    { key: 'by-folder', label: 'Folder and project', checked: prefs.groupBy === 'folder', onSelect: () => update({ ...prefs, groupBy: 'folder' }) },
    { key: 'by-date', label: 'Date', checked: prefs.groupBy === 'date', onSelect: () => update({ ...prefs, groupBy: 'date' }) },
    'divider',
    { key: 'select', label: 'Select chats', hint: 'Ctrl+click', onSelect: () => setSelectMode(true) },
    { key: 'collapse', label: 'Collapse all groups', onSelect: () => update({ ...prefs, collapsed: { ...prefs.collapsed, ...Object.fromEntries(['Pinned', ...groups.map((g) => g.key)].map((l) => [l, true])) } }) },
    { key: 'expand', label: 'Expand all groups', onSelect: () => update({ ...prefs, collapsed: { ...prefs.collapsed, ...Object.fromEntries(['Pinned', ...groups.map((g) => g.key)].map((l) => [l, false])) } }) },
    'divider',
    {
      key: 'hide',
      label: 'Hide chats that are in projects',
      checked: prefs.hideProjectChats,
      onSelect: () => update({ ...prefs, hideProjectChats: !prefs.hideProjectChats })
    }
  ]
  const pinnedCount = pinnedChats.length + pinnedProjects.length

  return (
    <aside
      className={'sidebar' + (props.open ? '' : ' collapsed') + (props.overlay ? ' overlay' : '') + (phone ? ' ph-drawer' : '') + (phone && (searchOpen || searching) ? ' ph-searching' : '')}
      aria-hidden={!props.open}
      style={!props.overlay && props.open ? { width: props.width } : undefined}
    >
      {!props.overlay && props.open && (
        <div
          className="side-resizer"
          onMouseDown={startResize}
          onDoubleClick={() => props.onResize(SIDEBAR_WIDTH.default, true)}
          title="Drag to resize · double-click for the default width"
        />
      )}
      <div className="side-titlebar">
        <Menu
          className="no-drag"
          title="Menu"
          trigger={<Icon name="menu" size={18} />}
          entries={[
            { key: 'new', label: 'New chat', hint: 'Ctrl+N', onSelect: props.onNew },
            ...(can.projects ? [{ key: 'projects', label: 'Projects', onSelect: props.onProjects }] : []),
            { key: 'artifacts', label: 'Artifacts', onSelect: props.onArtifacts },
            ...(can.scheduled && webUser?.role !== 'guest' ? [{ key: 'schedules', label: 'Scheduled', onSelect: props.onSchedules }] : []),
            ...(can.design ? [{ key: 'design', label: 'Design', onSelect: props.onDesign }] : []),
            'divider',
            ...(can.export ? [{ key: 'export', label: 'Export all chats…', hint: 'Markdown + artifacts + projects, as a ZIP', onSelect: props.onExportAll }] : []),
            { key: 'import', label: 'Import an export or backup…', onSelect: props.onImport },
            'divider',
            { key: 'settings', label: 'Settings', hint: 'Ctrl+,', onSelect: props.onSettings },
            { key: 'sidebar', label: 'Hide sidebar', hint: 'Ctrl+B', onSelect: props.onCollapse }
          ]}
        />
        <button className="icon-btn no-drag" onClick={props.onCollapse} title="Hide sidebar (Ctrl+B)">
          <Icon name="sidebar" size={18} />
        </button>
        <button className="icon-btn no-drag nav-step" disabled={!props.canBack} onClick={props.onBack} title="Back">
          <Icon name="back" size={18} />
        </button>
        <button className="icon-btn no-drag nav-step" disabled={!props.canForward} onClick={props.onForward} title="Forward">
          <Icon name="forward" size={18} />
        </button>
      </div>

      {phone && <h1 className="ph-side-title">Photon</h1>}
      <div className="side-search">
        <Icon name="search" size={15} />
        <input ref={searchRef} placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} onBlur={() => !filter.trim() && setSearchOpen(false)} />
        {searching && (
          <button className="icon-btn" onClick={() => setFilter('')} title="Clear search">
            <Icon name="x" size={13} />
          </button>
        )}
      </div>
      <button className="side-new" onClick={props.onNew} title="New chat (Ctrl+N)">
        <span className="side-new-icon">
          <Icon name="plus" size={14} />
        </span>
        New
      </button>
      {can.projects && (
        <button className={'side-nav' + (props.projectsActive ? ' active' : '')} onClick={props.onProjects}>
          <Icon name="project" size={16} />
          Projects
        </button>
      )}
      <button className={'side-nav' + (props.artifactsActive ? ' active' : '')} onClick={props.onArtifacts}>
        <Icon name="shapes" size={16} />
        Artifacts
      </button>
      {can.scheduled && webUser?.role !== 'guest' && (
        <button className={'side-nav' + (props.schedulesActive ? ' active' : '')} onClick={props.onSchedules}>
          <Icon name="clock" size={16} />
          Scheduled
        </button>
      )}
      {can.design && (
        <button className={'side-nav' + (props.designActive ? ' active' : '')} onClick={props.onDesign}>
          <Icon name="penTool" size={16} />
          Design
        </button>
      )}
      {props.modItems?.map((m) => (
        <button key={m.key} className="side-nav mod-nav" onClick={m.onClick} title={m.title}>
          <Icon name={m.icon ?? 'sparkle'} size={16} />
          {m.label}
        </button>
      ))}

      <nav className="session-list">
        {pinnedCount > 0 && (
          <Section label="Pinned" open={isOpen('Pinned')} count={pinnedCount} onToggle={() => toggle('Pinned')}>
            {pinnedProjects.map(projectItem)}
            {pinnedChats.map(chatItem)}
          </Section>
        )}
        {groups.map((g, i) => {
          const all = searching || showAll[g.key] || g.items.length <= GROUP_PREVIEW
          return (
            <Section
              key={g.key}
              group={g.key}
              label={g.label}
              title={g.title}
              open={isOpen(g.key)}
              count={g.items.length}
              onToggle={() => toggle(g.key)}
              extra={
                <>
                  {(g.cwd || g.projectId) && (
                    <button
                      className="icon-btn group-add"
                      title={g.projectId ? `New chat in “${g.label}”` : `New chat in ${g.title}`}
                      onClick={() => props.onNewIn(g.projectId ? undefined : g.cwd, g.projectId)}
                    >
                      <Icon name="plus" size={15} />
                    </button>
                  )}
                  {i === 0 && <Menu className="group-menu" align="right" title="View options" trigger={<Icon name="sliders" size={14} />} entries={viewMenu} />}
                </>
              }
            >
              {(all ? g.items : g.items.slice(0, GROUP_PREVIEW)).map(chatItem)}
              {!searching && g.items.length > GROUP_PREVIEW && (
                <button className="link-btn group-more" onClick={() => setShowAll((x) => ({ ...x, [g.key]: !x[g.key] }))}>
                  {showAll[g.key] ? 'Show fewer' : `Show ${g.items.length - GROUP_PREVIEW} more`}
                </button>
              )}
            </Section>
          )
        })}
        {!groups.length && !pinnedCount && props.sessions.length > 0 && !searching && (
          <div className="group-row lone-view">
            <span className="grow" />
            <Menu className="group-menu" align="right" title="View options" trigger={<Icon name="sliders" size={14} />} entries={viewMenu} />
          </div>
        )}
        {searching && messageHits.length > 0 && (
          <Section label="In messages" open count={messageHits.length} onToggle={() => {}}>
            {messageHits.map((h) => (
              <div key={h.sessionId} className={'session-item search-hit' + (h.sessionId === props.activeId ? ' active' : '')} onClick={() => props.onOpenSearchHit(h.sessionId, filter.trim())}>
                <span className="hit-title">{h.title}</span>
                <span className="hit-snippet">{highlight(h.snippet, filter)}</span>
              </div>
            ))}
          </Section>
        )}
        {searching && !groups.length && !pinnedCount && !messageHits.length && <div className="muted small pad">No chats match “{filter.trim()}”.</div>}
        {!searching && !pinnedCount && !props.sessions.some((s) => !s.design) && <div className="muted small pad">No chats yet.</div>}
        {prefs.hideProjectChats && !searching && (
          <button className="link-btn side-hint" onClick={() => update({ ...prefs, hideProjectChats: false })}>
            Chats in projects are hidden · show them
          </button>
        )}
      </nav>

      {selecting && (
        <div className="bulk-bar">
          <span className="bulk-count">{live.length ? `${live.length} selected` : 'Click chats to select'}</span>
          <span className="grow" />
          <button className="icon-btn" title={allPinned ? 'Unpin' : 'Pin'} disabled={!live.length} onClick={() => props.onPinChats(live, !allPinned)}>
            <Icon name="pin" size={15} />
          </button>
          <Menu
            className="bulk-move"
            align="right"
            direction="up"
            title="Move to a project"
            trigger={<Icon name="project" size={15} />}
            entries={[
              { section: 'Move to project' },
              ...props.projects.map((p) => ({ key: p.id, label: p.name, disabled: !live.length, onSelect: () => props.onMoveChats(live, p.id) })),
              ...(props.projects.length ? [] : [{ key: 'none', label: 'No projects yet', disabled: true, onSelect: () => {} }]),
              ...(anyInProject ? (['divider', { key: 'out', label: 'Remove from project', onSelect: () => props.onMoveChats(live, undefined) }] as MenuEntry[]) : [])
            ]}
          />
          <button className="icon-btn" title="Export…" disabled={!live.length} onClick={() => props.onExportChats(live)}>
            <Icon name="download" size={15} />
          </button>
          <button
            className="icon-btn bulk-delete"
            title="Delete"
            disabled={!live.length}
            onClick={() => {
              if (!confirm(`Delete ${live.length} chat${live.length === 1 ? '' : 's'}? This removes them from Photon.`)) return
              props.onDeleteChats(live)
              clearSelection()
            }}
          >
            <Icon name="trash" size={15} />
          </button>
          <button className="icon-btn" title="Done (Esc)" onClick={clearSelection}>
            <Icon name="x" size={15} />
          </button>
        </div>
      )}

      {!!props.statusItems?.length && (
        <div className="side-status">
          {props.statusItems.map((it) =>
            it.onClick ? (
              <button key={it.key} className="status-item" title={it.title} onClick={it.onClick}>
                {it.text}
              </button>
            ) : (
              <span key={it.key} className="status-item" title={it.title}>
                {it.text}
              </span>
            )
          )}
        </div>
      )}
      <div className="side-account">
        {nameDraft !== null ? (
          <div className="account-edit">
            <Avatar name={nameDraft.trim() || emailName} image={props.userAvatar} />
            <input
              className="input account-name-input"
              aria-label="Your name"
              autoFocus
              maxLength={60}
              placeholder={emailName}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={saveName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveName()
                else if (e.key === 'Escape') {
                  e.stopPropagation()
                  nameDone.current = true
                  setNameDraft(null)
                }
              }}
            />
          </div>
        ) : (
          <Menu
            className="account-menu"
            direction="up"
            trigger={
              <>
                <Avatar name={name} image={props.userAvatar} />
                <span className="account-name" onDoubleClick={(e) => {
                  e.stopPropagation()
                  editName()
                }}>{name}</span>
                <AccountPlan auth={props.auth} consoleKey={props.consoleKey} />
                <Icon name="chevronDown" size={14} className="account-chev" />
              </>
            }
            entries={[
              { section: props.auth.email ?? 'Signed in' },
              // the name and picture are shared settings: only an admin changes them in the browser version
              ...(canManage(webUser)
                ? ([
                    { key: 'rename', label: 'Change name…', onSelect: editName },
                    { key: 'picture', label: props.userAvatar ? 'Change picture…' : 'Add profile picture…', onSelect: choosePicture },
                    ...(props.userAvatar ? [{ key: 'nopicture', label: 'Remove picture', onSelect: () => props.onProfile({ userAvatar: '' }) }] : []),
                    'divider'
                  ] as const)
                : []),
              { key: 'settings', label: 'Settings', onSelect: props.onSettings },
              ...(props.onPalette ? [{ key: 'palette', label: 'Command palette', onSelect: props.onPalette }] : []),
              ...(can.export ? [{ key: 'export', label: 'Export all chats…', onSelect: props.onExportAll }] : []),
              // a token from CLAUDE_CODE_OAUTH_TOKEN can't be signed out of here (Settings says how)
              // the browser version: this browser's own sign-in to Photon (not Claude's)
              ...(api.isWeb
                ? ([
                    'divider',
                    ...(webUser ? [{ section: `${webUser.name} · ${webUser.role}` }] : []),
                    { key: 'webaccount', label: 'Your account and sign-ins…', onSelect: () => location.assign('/account') },
                    ...(webUser?.role === 'admin'
                      ? [
                          { key: 'webadmin', label: 'Accounts and invite links…', onSelect: () => location.assign('/admin') },
                          { key: 'webfeatures', label: 'Who can use which features…', onSelect: () => location.assign('/admin/features') }
                        ]
                      : []),
                    ...(webUser?.superAdmin
                      ? [{ key: 'showall', label: 'Show everyone’s chats', hint: 'Super admin: open and do everything in every chat and project. Each use is logged.', checked: !!props.showAllChats, onSelect: () => props.onProfile({ showAllChats: !props.showAllChats }) }]
                      : []),
                    { key: 'weblogout', label: 'Sign out of this browser', onSelect: webSignOut }
                  ] as const)
                : []),
              // only an admin can sign the server out of Claude
              ...((props.auth.usingOAuthTokenEnv && !props.auth.apiKeyOnly) || !canManage(webUser) ? [] : (['divider', { key: 'signout', label: api.isWeb ? 'Sign out of Claude' : 'Sign out', onSelect: props.onSignOut }] as const))
            ]}
          />
        )}
        <button className="icon-btn account-settings" onClick={props.onSettings} title="Settings (Ctrl+,)">
          <Icon name="settings" size={18} />
        </button>
        {phone && (
          <>
            <button
              className="ph-search-pill"
              onClick={() => {
                setSearchOpen(true)
                setTimeout(() => searchRef.current?.focus(), 0)
              }}
            >
              <Icon name="search" size={17} />
              <span>Search</span>
            </button>
            <button className="ph-compose" onClick={props.onNew} title="New chat" aria-label="New chat">
              <Icon name="compose" size={20} />
            </button>
          </>
        )}
      </div>
    </aside>
  )
}
