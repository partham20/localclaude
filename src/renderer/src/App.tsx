import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { applyEvent } from '../../shared/reducer'
import type {
  AgentEvent,
  Artifact,
  ExportScope,
  ImportResult,
  MemoryItem,
  AppSettings,
  Attachment,
  AuthStatus,
  ChatMessage,
  ContextUsage,
  DesignInfo,
  InitInfo,
  NewChatOptions,
  LockStatus,
  McpStatus,
  PermissionRequest,
  Project,
  QueuedMessage,
  RateLimitInfo,
  RemoteState,
  SessionMeta,
  SlashCommandInfo,
  TurnStats
} from '../../shared/types'
import { api } from './api'
import { allThemes, useAppearance } from './appearance'
import { applyFonts } from './fonts'
import { modHost, useModHost } from './mods/host'
import { CommandPalette, type PaletteItem } from './components/CommandPalette'
import { KEY_ACTIONS, comboFromEvent, normalizeAppearance, resolveBindings, LIMITS } from '../../shared/customize'
import type { ModInfo } from '../../shared/types'
import { ChatView } from './components/ChatView'
import { ArtifactsView, DesignsView, ExportDialog, ProjectView, ProjectsView, SchedulesView, SettingsDialog, SetupScreen, TerminalPanel } from './lazy'
import { useFeatures } from './web/useFeatures'
import { vsOn } from '../../shared/vscode'
import { updateBridge, useAppUpdate } from './appUpdate'
import { greeting } from './greeting'
import { PHONE, useMedia } from './useMedia'
import { canManage, useWebUser } from './web/useWebUser'
import { LockScreen } from './components/LockScreen'
import { PasswordDialog } from './components/PasswordDialog'
import type { TranscriptMode } from './components/MessageView'
import { SIDEBAR_WIDTH, Sidebar } from './components/Sidebar'
import { Icon } from './components/Icon'
import { Spark } from './components/Spark'
import { billsConsoleKey } from '../../shared/billing'
import { ENGINES, engineLabel } from '../../shared/deepseek'
import { CLI_ENGINES } from '../../shared/cliEngines'
import { engineSetUp } from './engines'

export interface SessionRuntime {
  status: 'idle' | 'running' | 'starting'
  init?: InitInfo
  lastStats?: TurnStats
  context?: ContextUsage
  commands?: SlashCommandInfo[]
  mcp?: McpStatus[]
  /** when the current turn started (for the working timer) */
  turnStartedAt?: number
  /** messages waiting for the current reply to finish */
  queue?: QueuedMessage[]
}

const NARROW = '(max-width: 900px)'

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* per-viewer convenience only */
  }
}

/** Sidebar open/closed. Wide windows remember it; narrow windows start closed and open as an overlay. */
function useSidebar(): { open: boolean; narrow: boolean; toggle: () => void; close: () => void } {
  const mq = useMemo(() => window.matchMedia(NARROW), [])
  const [narrow, setNarrow] = useState(mq.matches)
  const [open, setOpen] = useState(() => !mq.matches && readPref('sidebar') !== 'closed')
  useEffect(() => {
    const onChange = (e: MediaQueryListEvent): void => {
      setNarrow(e.matches)
      setOpen(!e.matches && readPref('sidebar') !== 'closed')
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [mq])
  const toggle = useCallback(() => {
    setOpen((o) => {
      if (!narrow) writePref('sidebar', o ? 'closed' : 'open')
      return !o
    })
  }, [narrow])
  const close = useCallback(() => {
    if (narrow) setOpen(false)
  }, [narrow])
  return { open, narrow, toggle, close }
}

function loadTranscriptMode(): TranscriptMode {
  try {
    return localStorage.getItem('transcript') === 'verbose' ? 'verbose' : 'normal'
  } catch {
    return 'normal'
  }
}

const isMac = navigator.platform.toLowerCase().includes('mac')

export default function App() {
  const [lock, setLock] = useState<LockStatus | null>(null)
  const [auth, setAuth] = useState<AuthStatus | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [sessions, setSessions] = useState<SessionMeta[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [histories, setHistories] = useState<Record<string, ChatMessage[]>>({})
  const [runtime, setRuntime] = useState<Record<string, SessionRuntime>>({})
  const [permissions, setPermissions] = useState<PermissionRequest[]>([])
  const [rateLimit, setRateLimit] = useState<RateLimitInfo | null>(null)
  const [settingsOpen, setSettingsOpen] = useState<false | string>(false)
  /** chats and designs bill LOCALCLAUDE_API_KEY (false without it, so nothing changes) */
  const consoleKey = !!auth && billsConsoleKey(auth, settings)
  const [transcript, setTranscriptState] = useState<TranscriptMode>(loadTranscriptMode)
  const sidebar = useSidebar()
  const [sideWidth, setSideWidth] = useState(() => {
    const w = Number(readPref('sidebarWidth'))
    return w >= SIDEBAR_WIDTH.min && w <= SIDEBAR_WIDTH.max ? w : SIDEBAR_WIDTH.default
  })
  const [page, setPage] = useState<{ kind: 'chat' } | { kind: 'projects' } | { kind: 'artifacts' } | { kind: 'designs' } | { kind: 'schedules' } | { kind: 'project'; id: string }>({ kind: 'chat' })
  const [projects, setProjects] = useState<Project[]>([])
  const [artifacts, setArtifacts] = useState<Record<string, Artifact[]>>({})
  /** the artifact Claude touched most recently, so the chat can open it in the side panel */
  const [lastArtifact, setLastArtifact] = useState<{ sessionId: string; id: string; at: number } | null>(null)
  const [globalMemory, setGlobalMemory] = useState<MemoryItem[]>([])
  // Remote Control (one server at a time, for any chat's folder)
  const [remote, setRemote] = useState<RemoteState>({ status: 'off', log: [] })
  useEffect(() => {
    void api.remoteState().then(setRemote)
    return api.onRemote(setRemote)
  }, [])
  const [exportReq, setExportReq] = useState<{ scope: ExportScope; sessionId?: string; sessionIds?: string[]; projectId?: string } | null>(null)
  const [toast, setToast] = useState<{ text: string; error?: boolean; action?: { label: string; run: () => void } } | null>(null)
  /** ask the open chat to show its find bar */
  const [findRequest, setFindRequest] = useState<{ query: string; n: number } | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast.action ? 20000 : toast.error ? 9000 : 6000)
    return () => clearTimeout(t)
  }, [toast])
  const loaded = useRef(new Set<string>())
  // back/forward through chats you opened, like the Claude app
  const nav = useRef<{ stack: string[]; i: number }>({ stack: [], i: -1 })
  const [, bumpNav] = useState(0)
  const openChat = useCallback((id: string | null) => {
    setActiveId(id)
    setPage({ kind: 'chat' })
    if (!id) return
    const n = nav.current
    if (n.stack[n.i] === id) return
    n.stack = [...n.stack.slice(0, n.i + 1), id]
    n.i = n.stack.length - 1
    bumpNav((x) => x + 1)
  }, [])
  const stepNav = useCallback((d: -1 | 1) => {
    const n = nav.current
    const i = n.i + d
    if (i < 0 || i >= n.stack.length) return
    n.i = i
    setActiveId(n.stack[i])
    setPage({ kind: 'chat' })
    bumpNav((x) => x + 1)
  }, [])

  const setTranscript = useCallback((m: TranscriptMode) => {
    setTranscriptState(m)
    writePref('transcript', m)
  }, [])

  // ---- mods: their CSS and themes, and their scripts while they're switched on
  const [mods, setMods] = useState<ModInfo[]>([])
  const modSnap = useModHost()
  const reloadMods = useCallback(async () => {
    const list = await api.listMods()
    setMods(list)
    await modHost.sync(list, settingsRef.current?.mods ?? {}, true)
  }, [])
  const settingsRef = useRef<AppSettings | null>(null)
  settingsRef.current = settings
  const modsKey = JSON.stringify(settings?.mods ?? {})
  useEffect(() => {
    if (!settings) return
    void modHost.sync(mods, settings.mods ?? {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mods, modsKey, !!settings])

  useAppearance(settings, modSnap.themes, (dark) => modHost.emit('theme-changed', { dark }))
  useEffect(() => {
    if (settings) applyFonts(settings)
  }, [settings?.replyFont, settings?.uiFont, settings?.appearance?.monoFont, settings?.appearance?.customUiFont, settings?.appearance?.customReplyFont])
  const [paletteOpen, setPaletteOpen] = useState(false)
  /** the look-picking step after signing in on the setup screen */
  const [onboarding, setOnboarding] = useState(false)
  // On a phone or narrow window the sidebar slides over the page. Anything that takes over the screen
  // (Settings, the command palette, an export, another page) closes it, however it was opened.
  const closeSidebar = sidebar.close
  useEffect(() => {
    if (settingsOpen || paletteOpen || exportReq) closeSidebar()
  }, [settingsOpen, paletteOpen, exportReq, closeSidebar])
  useEffect(() => {
    closeSidebar()
  }, [page, closeSidebar])
  // signed in to Claude, or set up with DeepSeek Harness only (a DeepSeek key, no Claude sign-in)
  const ready = !!auth && (auth.loggedIn || (settings?.signInMethod === 'deepseek' && !!auth.deepseekKey) || (settings?.signInMethod === 'opencode' && !!auth.opencodeReady))

  // how you sign in lives in settings too (signInMethod, defaultEngine), so read both
  const refreshAuth = useCallback(async () => {
    const [a, st] = await Promise.all([api.authStatus(), api.getSettings()])
    setSettings(st)
    setAuth(a)
  }, [])

  // ---- boot: lock → settings/sessions → auth
  const boot = useCallback(async () => {
    const l = await api.lockStatus()
    setLock(l)
    if (!l.ok) return
    const [s, list, projs, memory] = await Promise.all([api.getSettings(), api.listSessions(), api.listProjects(), api.globalMemory()])
    setSettings(s)
    setSessions(list)
    setProjects(projs)
    setGlobalMemory(memory)
    // temporary chats left open somewhere else don't come back here
    const first = list.find((x) => !x.temporary && !x.archived) ?? list.find((x) => !x.temporary)
    if (first) setActiveId((cur) => cur ?? first.id)
    if (first && nav.current.i < 0) nav.current = { stack: [first.id], i: 0 }
    void refreshAuth()
    void api.listMods().then(setMods)
    // what was already going on before this window opened: busy chats, and questions waiting for you
    void api
      .chatActivity()
      .then((a) => {
        setRuntime((r) => ({ ...Object.fromEntries(a.running.map((id) => [id, { status: 'running' as const }])), ...r }))
        setPermissions((p) => [...a.permissions.filter((x) => !p.some((y) => y.requestId === x.requestId)), ...p])
      })
      .catch(() => undefined)
  }, [refreshAuth])

  useEffect(() => {
    void boot()
  }, [boot])

  // browser version: a chat was shared with this person (or stopped being), so their chat list changed
  useEffect(() => {
    if (!api.isWeb) return
    const onRefresh = (): void => {
      void api.listSessions().then((list) => {
        setSessions(list)
        setActiveId((cur) => (cur && !list.some((s) => s.id === cur) ? (list[0]?.id ?? null) : cur))
      })
      void api.listProjects().then(setProjects)
    }
    window.addEventListener('lc:refresh', onRefresh)
    return () => window.removeEventListener('lc:refresh', onRefresh)
  }, [])

  // ---- live agent events
  useEffect(() => {
    return api.onEvent((e: AgentEvent) => {
      switch (e.type) {
        case 'status':
          setRuntime((r) => {
            const cur = r[e.sessionId]
            const wasIdle = !cur || cur.status === 'idle'
            const turnStartedAt = e.status === 'idle' ? undefined : wasIdle ? Date.now() : cur.turnStartedAt
            return { ...r, [e.sessionId]: { ...cur, status: e.status, turnStartedAt } }
          })
          return
        case 'context':
          setRuntime((r) => ({ ...r, [e.sessionId]: { ...(r[e.sessionId] ?? { status: 'idle' }), context: e.usage } }))
          return
        case 'commands':
          setRuntime((r) => ({ ...r, [e.sessionId]: { ...(r[e.sessionId] ?? { status: 'idle' }), commands: e.commands } }))
          return
        case 'queue':
          setRuntime((r) => ({ ...r, [e.sessionId]: { ...(r[e.sessionId] ?? { status: 'idle' }), queue: e.items } }))
          // after Stop, the messages that were waiting go back to the box you type in
          if (e.returned?.length) window.dispatchEvent(new CustomEvent('lc:queue-returned', { detail: { sessionId: e.sessionId, texts: e.returned } }))
          return
        case 'mcp-status':
          setRuntime((r) => ({ ...r, [e.sessionId]: { ...(r[e.sessionId] ?? { status: 'idle' }), mcp: e.servers } }))
          return
        case 'init':
          setRuntime((r) => ({ ...r, [e.sessionId]: { ...r[e.sessionId], status: r[e.sessionId]?.status ?? 'running', init: e.info } }))
          return
        case 'meta':
          setSessions((list) => {
            const i = list.findIndex((s) => s.id === e.meta.id)
            const next = i >= 0 ? list.map((s) => (s.id === e.meta.id ? e.meta : s)) : [e.meta, ...list]
            return next.sort((a, b) => b.updatedAt - a.updatedAt)
          })
          return
        case 'permission':
          setPermissions((p) => (p.some((x) => x.requestId === e.request.requestId) ? p : [...p, e.request]))
          return
        case 'permission-cancel':
          setPermissions((p) => p.filter((x) => x.requestId !== e.requestId))
          return
        case 'rate-limit':
          setRateLimit(e.info)
          return
        case 'sdk-session':
          return
        case 'artifact':
          setArtifacts((all) => {
            const list = all[e.sessionId] ?? []
            const i = list.findIndex((a) => a.id === e.artifact.id)
            return { ...all, [e.sessionId]: i >= 0 ? list.map((a) => (a.id === e.artifact.id ? e.artifact : a)) : [...list, e.artifact] }
          })
          setLastArtifact({ sessionId: e.sessionId, id: e.artifact.id, at: Date.now() })
          return
        case 'synced':
          // a chat changed or was deleted on your other side (chat sync)
          if (e.removed) {
            loaded.current.delete(e.sessionId)
            setSessions((list) => {
              const next = list.filter((x) => x.id !== e.sessionId)
              setActiveId((cur) => (cur === e.sessionId ? (next[0]?.id ?? null) : cur))
              return next
            })
            setHistories(({ [e.sessionId]: _gone, ...rest }) => rest)
            setPermissions((p) => p.filter((x) => x.sessionId !== e.sessionId))
          } else setArtifacts((all) => (all[e.sessionId] ? { ...all, [e.sessionId]: e.artifacts } : all))
          return
        case 'project':
          setProjects((list) => list.map((p) => (p.id === e.project.id ? e.project : p)))
          return
        case 'global-memory':
          setGlobalMemory(e.items)
          return
        case 'account':
          setAuth((a) => (a ? { ...a, email: e.email ?? a.email, subscriptionType: e.subscriptionType ?? a.subscriptionType } : a))
          return
        default:
          break
      }
      if ('sessionId' in e) {
        if (e.type === 'turn-done') {
          setRuntime((r) => ({ ...r, [e.sessionId]: { ...r[e.sessionId], status: 'idle', lastStats: e.stats } }))
          modHost.emit('turn-done', { sessionId: e.sessionId, stats: e.stats })
        }
        setHistories((h) => (h[e.sessionId] ? { ...h, [e.sessionId]: applyEvent(h[e.sessionId], e) } : h))
      }
    })
  }, [])

  // ---- load history when a chat is opened
  useEffect(() => {
    if (!activeId || loaded.current.has(activeId)) return
    loaded.current.add(activeId)
    void Promise.all([api.history(activeId), api.isRunning(activeId), api.listArtifacts(activeId), api.queued(activeId).catch(() => [])]).then(([h, running, arts, queue]) => {
      setHistories((cur) => ({ ...cur, [activeId]: cur[activeId] ?? h }))
      setArtifacts((cur) => ({ ...cur, [activeId]: cur[activeId] ?? arts }))
      if (running) setRuntime((r) => ({ ...r, [activeId]: { ...r[activeId], status: 'running' } }))
      if (queue.length) setRuntime((r) => ({ ...r, [activeId]: { ...(r[activeId] ?? { status: 'idle' }), queue } }))
    }).catch(() => {
      // a dropped connection or a chat deleted elsewhere: let opening it again try again
      loaded.current.delete(activeId)
      setToast({ text: 'Couldn’t load this chat. Open it again to retry.', error: true })
    })
  }, [activeId])

  /** Show a chat that was just made (it has no history yet). */
  const adoptChat = useCallback(
    (meta: SessionMeta) => {
      loaded.current.add(meta.id)
      setHistories((h) => ({ ...h, [meta.id]: [] }))
      setSessions((list) => [meta, ...list.filter((s) => s.id !== meta.id)])
      openChat(meta.id)
      return meta
    },
    [openChat]
  )
  const newChat = useCallback(
    async (cwd?: string, projectId?: string, design?: DesignInfo, opts?: NewChatOptions) => adoptChat(await api.createSession(cwd, projectId, design, opts)),
    [adoptChat]
  )

  // chats in lists: temporary ones never show there
  const listedSessions = useMemo(() => sessions.filter((x) => !x.temporary), [sessions])

  // A temporary chat is deleted as soon as you leave it (and the app deletes any left over when it starts).
  const lastActive = useRef<string | null>(null)
  const sessionsRef = useRef<SessionMeta[]>([])
  sessionsRef.current = sessions
  useEffect(() => {
    const prev = lastActive.current
    lastActive.current = activeId
    if (!prev || prev === activeId || !sessionsRef.current.find((s) => s.id === prev)?.temporary) return
    void api.deleteSession(prev).catch(() => undefined)
    loaded.current.delete(prev)
    setSessions((list) => list.filter((s) => s.id !== prev))
    nav.current.stack = nav.current.stack.filter((x) => x !== prev)
    nav.current.i = Math.min(nav.current.i, nav.current.stack.length - 1)
  }, [activeId])
  // Claude finished in the chat you're looking at: it's read (the mark goes on your other devices too)
  useEffect(() => {
    const look = (): void => {
      const m = sessions.find((s) => s.id === activeId)
      if (!m?.unread || m.shared || page.kind !== 'chat' || document.visibilityState !== 'visible' || !document.hasFocus()) return
      void api.updateSession(m.id, { unread: false }).catch(() => undefined)
    }
    look()
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [sessions, activeId, page])
  /** Turn an empty chat into a temporary one, or back. */
  const switchTemporary = useCallback(
    async (from: SessionMeta, on: boolean) => {
      if (histories[from.id]?.length) return
      const next = await newChat(from.cwd, on ? undefined : from.projectId, undefined, on ? { temporary: true } : undefined)
      // the empty chat it replaces isn't needed (a temporary one goes when you leave it)
      if (!from.temporary) {
        void api.deleteSession(from.id).catch(() => undefined)
        setSessions((list) => list.filter((s) => s.id !== from.id))
        nav.current.stack = nav.current.stack.filter((x) => x !== from.id)
        nav.current.i = nav.current.stack.indexOf(next.id)
      }
    },
    [histories, newChat]
  )

  /** Build a design in code: a new chat in your project's folder, which reads the design's file. */
  const handoffDesign = useCallback(
    async (sessionId: string, artifactId: string, version: number) => {
      const folder = await api.pickFolder('Folder of the project to build the design in')
      if (!folder) return
      try {
        const { meta, path } = await api.designHandoff(sessionId, artifactId, version, folder)
        adoptChat(meta)
        const file = path.includes(' ') ? `@"${path}"` : `@${path}`
        await api.send({
          sessionId: meta.id,
          text:
            `Build this design in this project: ${file} (a single HTML file I made in Photon's Design space).\n\n` +
            `Match its layout, colors, typography, spacing and content closely, but write it the way this project does things, with its framework, components and conventions, instead of pasting the HTML in. Look at how the project is organized first.`,
          attachments: []
        })
      } catch (e) {
        setToast({ text: e instanceof Error ? e.message : String(e), error: true })
      }
    },
    [adoptChat]
  )

  const deleteChat = useCallback(
    async (id: string) => {
      await api.deleteSession(id)
      loaded.current.delete(id)
      setSessions((list) => {
        const next = list.filter((s) => s.id !== id)
        if (activeId === id) setActiveId(next[0]?.id ?? null)
        nav.current.stack = nav.current.stack.filter((x) => x !== id)
        nav.current.i = Math.min(nav.current.i, nav.current.stack.length - 1)
        return next
      })
      setPermissions((p) => p.filter((x) => x.sessionId !== id))
    },
    [activeId]
  )

  /** Send the first message as `n` tries at once: this chat and n - 1 more, each in its own git worktree. */
  const startAttempts = useCallback(async (from: SessionMeta, text: string, attachments: Attachment[], n: number) => {
    const group = Math.random().toString(36).slice(2, 8)
    const chats: SessionMeta[] = [from]
    try {
      for (let i = 2; i <= n; i++) {
        const c = await api.createSession(from.cwd, from.projectId)
        if (c.model !== from.model) await api.setModel(c.id, from.model)
        if (c.permissionMode !== from.permissionMode) await api.setMode(c.id, from.permissionMode)
        chats.push({ ...c, model: from.model, permissionMode: from.permissionMode })
      }
      const ready: SessionMeta[] = []
      for (const [i, c] of chats.entries()) {
        await api.createWorktree(c.id, `try-${group}-${i + 1}`)
        ready.push(await api.updateSession(c.id, { attempt: { group, index: i + 1, of: n } }))
      }
      for (const c of ready) loaded.current.add(c.id)
      setHistories((h) => ({ ...h, ...Object.fromEntries(ready.filter((c) => c.id !== from.id).map((c) => [c.id, []])) }))
      setSessions((list) => [...ready.filter((c) => !list.some((s) => s.id === c.id)), ...list.map((s) => ready.find((c) => c.id === s.id) ?? s)])
      for (const c of ready) await api.send({ sessionId: c.id, text, attachments })
    } catch (e) {
      // nothing sent: the extra chats go again, and the first one stays as it was
      const extra = new Set(chats.slice(1).map((c) => c.id))
      for (const id of extra) await api.deleteSession(id).catch(() => undefined)
      for (const id of extra) loaded.current.delete(id)
      setSessions((list) => list.filter((s) => !extra.has(s.id)))
      setHistories((h) => Object.fromEntries(Object.entries(h).filter(([id]) => !extra.has(id))))
      throw e
    }
  }, [])

  /** Keep one try: the other tries' chats and worktrees are deleted (their branches stay). */
  const keepAttempt = useCallback(
    async (keep: SessionMeta) => {
      const others = sessions.filter((s) => s.attempt && s.attempt.group === keep.attempt?.group && s.id !== keep.id)
      for (const o of others) {
        await api.removeAttemptWorktree(o.id).catch(() => undefined)
        await api.deleteSession(o.id)
        loaded.current.delete(o.id)
      }
      const gone = new Set(others.map((o) => o.id))
      setSessions((list) => list.filter((s) => !gone.has(s.id)))
      nav.current.stack = nav.current.stack.filter((x) => !gone.has(x))
      nav.current.i = Math.min(nav.current.i, nav.current.stack.length - 1)
      setToast({ text: `Kept try ${keep.attempt?.index}. ${others.length === 1 ? 'The other try was' : `${others.length} other tries were`} deleted.` })
    },
    [sessions]
  )

  const renameChat = useCallback(async (id: string, title: string) => {
    const meta = await api.updateSession(id, { title })
    setSessions((list) => list.map((s) => (s.id === id ? meta : s)))
  }, [])

  /** put a chat away or bring it back, or mark it read or unread (VS Code shows the same) */
  const markChat = useCallback(async (id: string, patch: { archived?: boolean; unread?: boolean }) => {
    const meta = await api.updateSession(id, patch)
    setSessions((list) => list.map((s) => (s.id === id ? meta : s)))
  }, [])

  const pinChat = useCallback(async (id: string, pinned: boolean) => {
    const meta = await api.updateSession(id, { pinned })
    setSessions((list) => list.map((s) => (s.id === id ? meta : s)))
  }, [])

  const upsertProject = useCallback((p: Project) => {
    setProjects((list) => (list.some((x) => x.id === p.id) ? list.map((x) => (x.id === p.id ? p : x)) : [p, ...list]))
  }, [])

  const moveChat = useCallback(async (id: string, projectId: string | undefined) => {
    const meta = await api.updateSession(id, { projectId })
    setSessions((list) => list.map((s) => (s.id === id ? meta : s)))
  }, [])

  const pinProject = useCallback(
    async (id: string, pinned: boolean) => upsertProject(await api.updateProject(id, { pinned })),
    [upsertProject]
  )

  // several chats at once: from selecting them in the sidebar, or dragging them onto a project
  const moveChats = useCallback(
    async (ids: string[], projectId: string | undefined) => {
      for (const id of ids) await moveChat(id, projectId)
      const to = projects.find((p) => p.id === projectId)?.name
      setToast({ text: `${to ? 'Moved' : 'Removed'} ${ids.length} chat${ids.length === 1 ? '' : 's'} ${to ? `to “${to}”` : 'from their project'}.` })
    },
    [moveChat, projects]
  )
  const pinChats = useCallback(
    async (ids: string[], pinned: boolean) => {
      for (const id of ids) await pinChat(id, pinned)
    },
    [pinChat]
  )
  const deleteChats = useCallback(
    async (ids: string[]) => {
      for (const id of ids) {
        await api.deleteSession(id)
        loaded.current.delete(id)
      }
      const gone = new Set(ids)
      setSessions((list) => {
        const next = list.filter((s) => !gone.has(s.id))
        if (activeId && gone.has(activeId)) setActiveId(next[0]?.id ?? null)
        nav.current.stack = nav.current.stack.filter((x) => !gone.has(x))
        nav.current.i = Math.min(nav.current.i, nav.current.stack.length - 1)
        return next
      })
      setPermissions((p) => p.filter((x) => !gone.has(x.sessionId)))
      setToast({ text: `Deleted ${ids.length} chat${ids.length === 1 ? '' : 's'}.` })
    },
    [activeId]
  )

  const projectDeleted = useCallback((id: string) => {
    setProjects((list) => list.filter((p) => p.id !== id))
    setSessions((list) => list.map((s) => (s.projectId === id ? { ...s, projectId: undefined } : s)))
  }, [])

  /** Open a chat with one of its artifacts showing in the side panel. */
  const openArtifact = useCallback(
    (sessionId: string, artifactId: string) => {
      setLastArtifact({ sessionId, id: artifactId, at: Date.now() })
      openChat(sessionId)
    },
    [openChat]
  )

  /** a password-protected backup was picked: ask for its password */
  const [restoreAsk, setRestoreAsk] = useState(false)
  const imported = useCallback(async (r: ImportResult) => {
    const [list, projs, memory] = await Promise.all([api.listSessions(), api.listProjects(), api.globalMemory()])
    setSessions(list)
    setProjects(projs)
    setGlobalMemory(memory)
    const parts = [`${r.chats} chat${r.chats === 1 ? '' : 's'}`, `${r.projects} project${r.projects === 1 ? '' : 's'}`, `${r.artifacts} artifact${r.artifacts === 1 ? '' : 's'}`]
    if (r.memory) parts.push(`${r.memory} memor${r.memory === 1 ? 'y' : 'ies'}`)
    setToast({
      text:
        `Imported ${parts.join(', ')}.` +
        (r.skipped ? ` Skipped ${r.skipped} already here.` : '') +
        (r.withoutTranscript ? ` ${r.withoutTranscript} chat${r.withoutTranscript === 1 ? '' : 's'} will send ${r.withoutTranscript === 1 ? 'its' : 'their'} earlier messages to Claude as context.` : '')
    })
  }, [])
  const runImport = useCallback(async () => {
    const r = await api.importData()
    if (r.canceled) return
    if (r.needsPassword) return setRestoreAsk(true)
    if (!r.ok) return setToast({ text: r.error ?? 'Import failed.', error: true })
    await imported(r)
  }, [imported])
  const cancelRestore = useCallback(() => {
    setRestoreAsk(false)
    void api.cancelImport()
  }, [])

  const signOut = useCallback(async () => {
    await api.logout()
    setSettingsOpen(false)
    await refreshAuth()
  }, [refreshAuth])

  // Chats restart when what they bill changes (the choice, or a key saved or removed). Until each idle
  // one starts again (and reports what it really uses), forget its old report, so it doesn't show a
  // stale warning. Busy ones keep theirs: they still bill the old source until their turn ends.
  const forgetIdleKeySources = useCallback(
    () =>
      setRuntime((r) =>
        Object.fromEntries(Object.entries(r).map(([id, rt]) => [id, rt.status === 'idle' && rt.init ? { ...rt, init: { ...rt.init, apiKeySource: '' } } : rt]))
      ),
    []
  )
  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      setSettings(await api.setSettings(patch))
      if ('chatBilling' in patch) forgetIdleKeySources()
    },
    [forgetIdleKeySources]
  )

  // a notification was clicked / the global shortcut was pressed
  useEffect(() => api.onOpenSession((id) => openChat(id)), [openChat])
  useEffect(() => api.onNewChat(() => void newChat()), [newChat])

  // ---- what each action does (keyboard shortcuts, the command palette and mods all use these)
  const cycleTheme = useCallback(() => {
    if (!settings) return
    const themes = allThemes(modSnap.themes)
    const a = normalizeAppearance(settings.appearance)
    const i = themes.findIndex((t) => t.id === a.preset)
    const next = themes[(i + 1) % themes.length]
    void updateSettings({ appearance: { ...a, preset: next.id } })
    setToast({ text: `Theme: ${next.name}` })
  }, [settings, modSnap.themes, updateSettings])
  const zoomBy = useCallback(
    (d: number) => {
      if (!settings) return
      const a = normalizeAppearance(settings.appearance)
      const zoom = d === 0 ? 1 : Math.round(Math.min(LIMITS.zoom.max, Math.max(LIMITS.zoom.min, a.zoom + d)) * 100) / 100
      void updateSettings({ appearance: { ...a, zoom } })
    },
    [settings, updateSettings]
  )
  // the integrated terminal: on the desktop, or for an admin in the browser version (a shell on the server)
  const can = useFeatures()
  const webUser = useWebUser()
  const phone = useMedia(PHONE)
  const terminalAllowed = can.terminal && canManage(webUser)
  // a newer Gemini CLI or Codex than the one Photon installed: offered once a session, one click to update
  const offeredUpdates = useRef(false)
  useEffect(() => {
    if (offeredUpdates.current || !settings || settings.engineUpdates === 'off' || !canManage(webUser)) return
    offeredUpdates.current = true
    const t = setTimeout(() => {
      void api.engineUpdates().then(async (list) => {
        const u = list[0]
        if (!u) {
          // Claude Code itself: a newer one knows newer Claude models
          const cc = await api.claudeCodeStatus().catch(() => null)
          if (!cc?.updateAvailable || !cc.latest || !cc.canInstall) return
          setToast({
            text: `Claude Code ${cc.latest} is out (chats use ${cc.version ?? 'an older one'}). New Claude models show up once Claude Code knows them.`,
            action: {
              label: 'Update',
              run: () => {
                const off = api.onClaudeCodeInstall((e) => {
                  if (e.type !== 'done') return
                  off()
                  setToast(e.ok ? { text: `Claude Code ${e.version} installed. Settings → Claude can go back to the one Photon came with.` } : { text: e.error ?? 'Claude Code couldn’t be updated.', error: true })
                })
                setToast({ text: 'Updating Claude Code…' })
                void api.installClaudeCode(cc.latestSdk)
              }
            }
          })
          return
        }
        const label = CLI_ENGINES[u.engine].label
        setToast({
          text: `${label} ${u.latest} is out (you have ${u.version}).${list.length > 1 ? ` ${CLI_ENGINES[list[1].engine].label} has an update too, in Settings.` : ''}`,
          action: {
            label: 'Update',
            run: () => {
              const off = api.onEngineInstall((e) => {
                if (e.engine !== u.engine || e.type !== 'done') return
                off()
                setToast(e.ok ? { text: `${label} ${e.version} installed. Settings → ${label} can go back to the tested version.` } : { text: e.error ?? `${label} couldn’t be updated.`, error: true })
              })
              setToast({ text: `Updating ${label}…` })
              void api.installEngine(u.engine, u.latest)
            }
          }
        })
      })
    }, 8000)
    return () => clearTimeout(t)
  }, [settings, webUser])
  // the desktop app itself: a new version downloaded and waiting for a restart (or out, where this copy can't
  // update itself). Said once for each version; Settings → General → Updates keeps the buttons.
  const appUpdate = useAppUpdate()
  const toldUpdate = useRef('')
  useEffect(() => {
    const b = updateBridge()
    if (!b || !appUpdate || !can.appUpdates || appUpdate.how === 'none') return
    const key = `${appUpdate.state}:${appUpdate.latest}`
    if (toldUpdate.current === key) return
    if (appUpdate.state === 'ready') {
      toldUpdate.current = key
      setToast({ text: `Photon ${appUpdate.latest} is ready.`, action: { label: 'Restart to update', run: () => void b.restart() } })
    } else if (appUpdate.state === 'available') {
      toldUpdate.current = key
      setToast(
        appUpdate.how === 'self'
          ? { text: `Photon ${appUpdate.latest} is out.`, action: { label: 'Download', run: () => void b.download() } }
          : { text: `Photon ${appUpdate.latest} is out.`, action: { label: 'Open the download page', run: () => void b.openReleasePage() } }
      )
    }
  }, [appUpdate, can.appUpdates])
  // the installed app: what the admin allows this person and device (Admin → Features) reaches its updater
  useEffect(() => {
    if (api.isWeb) void updateBridge()?.setAllowed?.(can.appUpdates).catch(() => {})
  }, [can.appUpdates])
  const [terminalOpen, setTerminalOpen] = useState(() => {
    try {
      return localStorage.getItem('photon.terminal.open') === '1'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('photon.terminal.open', terminalOpen ? '1' : '0')
    } catch {
      /* no storage */
    }
  }, [terminalOpen])
  const actions = useMemo<Record<string, () => void>>(
    () => ({
      commandPalette: () => setPaletteOpen((o) => !o),
      newChat: () => void newChat(),
      settings: () => setSettingsOpen('general'),
      appearance: () => setSettingsOpen('appearance'),
      toggleSidebar: () => sidebar.toggle(),
      toggleTranscript: () => setTranscript(transcript === 'verbose' ? 'normal' : 'verbose'),
      toggleTerminal: () => {
        if (terminalAllowed) setTerminalOpen((o) => !o)
      },
      find: () => {
        if (page.kind === 'chat' && activeId) setFindRequest({ query: window.getSelection()?.toString().trim().slice(0, 100) ?? '', n: Date.now() })
      },
      export: () => {
        // export what's on screen: the chat, the project, or everything
        if (page.kind === 'project') setExportReq({ scope: 'project', projectId: page.id })
        else if (page.kind === 'chat' && activeId) setExportReq({ scope: 'chat', sessionId: activeId })
        else setExportReq({ scope: 'all' })
      },
      back: () => stepNav(-1),
      forward: () => stepNav(1),
      toggleTheme: () => {
        const dark = document.documentElement.dataset.theme === 'dark'
        void updateSettings({ theme: dark ? 'light' : 'dark' })
      },
      nextTheme: cycleTheme,
      zoomIn: () => zoomBy(LIMITS.zoom.step),
      zoomOut: () => zoomBy(-LIMITS.zoom.step),
      zoomReset: () => zoomBy(0),
      projects: () => setPage({ kind: 'projects' }),
      artifacts: () => setPage({ kind: 'artifacts' }),
      design: () => setPage({ kind: 'designs' }),
      reloadMods: () => void reloadMods().then(() => setToast({ text: 'Mods reloaded.' }))
    }),
    [newChat, sidebar, setTranscript, transcript, page, activeId, stepNav, updateSettings, cycleTheme, zoomBy, reloadMods, terminalAllowed]
  )

  // keyboard shortcuts: yours from Settings → Keyboard, then the ones mods' commands ask for
  const bindings = useMemo(() => resolveBindings(settings?.keybindings), [settings?.keybindings])
  // in the terminal, keys belong to the shell, except the panel's own shortcut (and, on a Mac, Photon's ⌘ shortcuts)
  const passTerminalKey = useCallback(
    (e: KeyboardEvent): boolean => {
      const c = comboFromEvent(e, isMac)
      if (!c) return false
      if (c === bindings.toggleTerminal) return true
      return isMac && e.metaKey && Object.values(bindings).includes(c)
    },
    [bindings]
  )
  useEffect(() => {
    const byCombo = new Map<string, () => unknown>()
    for (const act of KEY_ACTIONS) {
      const c = bindings[act.id]
      if (c && !byCombo.has(c)) byCombo.set(c, actions[act.id])
    }
    for (const cmd of modSnap.commands) if (cmd.shortcut && !byCombo.has(cmd.shortcut)) byCombo.set(cmd.shortcut, cmd.run)
    const onKey = (e: KeyboardEvent): void => {
      if (!lock?.ok || !ready || onboarding) return
      const fn = byCombo.get(comboFromEvent(e, isMac))
      if (!fn) return
      e.preventDefault()
      void Promise.resolve(fn()).catch((err) => setToast({ text: String(err instanceof Error ? err.message : err), error: true }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [bindings, actions, modSnap.commands, lock?.ok, ready, onboarding])

  // ---- what mods can reach
  const activeRef = useRef<SessionMeta | null>(null)
  activeRef.current = sessions.find((s) => s.id === activeId) ?? null
  useEffect(() => {
    modHost.bridge = {
      newChat: () => newChat(),
      openSettings: (tab) => setSettingsOpen(tab || 'general'),
      open: (kind) => setPage({ kind }),
      send: async (text) => {
        const id = activeRef.current?.id ?? (await newChat()).id
        await api.send({ sessionId: id, text, attachments: [] })
      },
      activeChat: () => (activeRef.current ? { id: activeRef.current.id, title: activeRef.current.title, cwd: activeRef.current.cwd } : null),
      settings: () => settingsRef.current!,
      setAppearance: (patch) => updateSettings({ appearance: { ...normalizeAppearance(settingsRef.current?.appearance), ...patch } }),
      setTheme: (theme) => updateSettings({ theme }),
      toast: (text, error) => setToast({ text, error })
    }
  }, [newChat, updateSettings])
  useEffect(() => {
    if (activeId) modHost.emit('chat-opened', { id: activeId })
  }, [activeId])

  // ---- the command palette: actions, chats, themes, settings pages, and mods' commands
  const paletteItems = useMemo<PaletteItem[]>(() => {
    if (!paletteOpen) return []
    const icons: Record<string, string> = {
      newChat: 'compose',
      settings: 'settings',
      appearance: 'palette',
      toggleSidebar: 'sidebar',
      toggleTranscript: 'list',
      toggleTerminal: 'terminal',
      find: 'search',
      export: 'download',
      back: 'back',
      forward: 'forward',
      toggleTheme: 'moon',
      nextTheme: 'palette',
      zoomIn: 'plus',
      zoomOut: 'expand',
      zoomReset: 'retry',
      projects: 'project',
      artifacts: 'shapes',
      design: 'penTool',
      reloadMods: 'puzzle'
    }
    const items: PaletteItem[] = KEY_ACTIONS.filter((a) => a.id !== 'commandPalette').map((a) => ({
      id: `app:${a.id}`,
      title: a.label,
      run: actions[a.id],
      shortcut: bindings[a.id] || undefined,
      icon: icons[a.id],
      group: 'Photon'
    }))
    const tabs: [string, string, string][] = [
      ['appearance', 'Appearance', 'palette'],
      ['keyboard', 'Keyboard shortcuts', 'keyboard'],
      ['mods', 'Mods', 'puzzle'],
      ['tools', 'Tools & computer', 'monitor'],
      ['skills', 'Skills', 'sparkle'],
      ['plugins', 'Plugins', 'grid'],
      ['connectors', 'Connectors (MCP servers)', 'plug'],
      ['memory', 'Memory & data', 'memory'],
      ['account', 'Account & sign-in', 'key'],
      ['usage', 'Usage', 'sliders']
    ]
    tabs.push(['claude', 'Claude: model, effort, thinking, Claude Code version', 'sparkle'])
    tabs.push(['deepseek', 'DeepSeek Harness', 'terminal'])
    tabs.push(['opencode', 'OpenCode', 'terminal'])
    tabs.push(['gemini', 'Gemini CLI', 'terminal'])
    tabs.push(['codex', 'Codex', 'terminal'])
    tabs.push(['company', 'Company model', 'key'])
    for (const [tab, label, icon] of tabs) items.push({ id: `settings:${tab}`, title: `Settings: ${label}`, run: () => setSettingsOpen(tab), icon, group: 'Settings' })
    // switch harness: the chat you're in, and what new chats use
    const current = sessions.find((x) => x.id === activeId)
    if (current && !current.design) {
      for (const to of ENGINES.map((e) => e.value).filter((v) => v !== (current.engine ?? 'claude') && (!settings || engineSetUp(v, settings))))
        items.push({
          id: 'engine:switch:' + to,
          title: `Switch harness: move this chat to ${engineLabel(to)}`,
          keywords: 'engine deepseek claude dsh opencode gemini codex openai google model provider',
          run: () =>
            void api.setEngine(current.id, to).then(
              (m) => setSessions((list) => list.map((x) => (x.id === m.id ? m : x))),
              (e: unknown) => setToast({ text: String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), error: true })
            ),
          icon: 'terminal',
          group: 'Chat'
        })
    }
    if (settings) {
      for (const next of ENGINES.map((e) => e.value).filter((v) => v !== settings.defaultEngine && engineSetUp(v, settings)))
        items.push({
          id: 'engine:default:' + next,
          title: `Switch harness: new chats use ${engineLabel(next)}`,
          keywords: 'engine deepseek claude dsh opencode gemini codex default',
          run: () => void updateSettings({ defaultEngine: next }),
          icon: 'terminal',
          group: 'Settings'
        })
    }
    const a = settings ? normalizeAppearance(settings.appearance) : null
    for (const t of allThemes(modSnap.themes))
      items.push({
        id: `theme:${t.id}`,
        title: `Theme: ${t.name}${a?.preset === t.id ? ' (current)' : ''}`,
        keywords: t.description,
        run: () => a && void updateSettings({ appearance: { ...a, preset: t.id } }),
        icon: 'palette',
        group: t.source ? t.source.replace(/^script:/, '') : 'Themes'
      })
    for (const m of ['system', 'light', 'dark'] as const)
      items.push({ id: `mode:${m}`, title: `Mode: ${m === 'system' ? 'Match system' : m === 'light' ? 'Light' : 'Dark'}`, run: () => void updateSettings({ theme: m }), icon: m === 'dark' ? 'moon' : m === 'light' ? 'sun' : 'monitor', group: 'Themes' })
    for (const c of modSnap.commands) items.push({ ...c, icon: 'puzzle' })
    for (const s of sessions.slice(0, 200)) items.push({ id: `chat:${s.id}`, title: s.title || 'New chat', run: () => openChat(s.id), icon: s.design ? 'penTool' : 'chat', group: 'Chat' })
    for (const p of projects) items.push({ id: `project:${p.id}`, title: p.name, run: () => setPage({ kind: 'project', id: p.id }), icon: 'project', group: 'Project' })
    return items
  }, [paletteOpen, actions, bindings, settings, modSnap.themes, modSnap.commands, sessions, projects, openChat, updateSettings, activeId])

  if (!lock) return <div className="splash">Opening…</div>
  if (!lock.ok)
    return (
      <LockScreen
        lock={lock}
        onReset={async () => {
          await api.resetData()
          loaded.current.clear()
          setHistories({})
          setActiveId(null)
          await boot()
        }}
      />
    )
  if (!settings || !auth)
    return (
      <div className="splash">
        <Spark size={36} animate className="working-spark" />
        <span>Checking your Claude sign-in…</span>
      </div>
    )
  if (!ready || onboarding)
    return (
      <Suspense fallback={<div className="splash">Opening…</div>}>
      <SetupScreen
        auth={auth}
        settings={settings}
        canSkip={ready}
        onAuthChanged={async () => {
          setOnboarding(true)
          await refreshAuth()
        }}
        onChange={updateSettings}
        onFinish={() => setOnboarding(false)}
      />
      </Suspense>
    )

  const active = sessions.find((s) => s.id === activeId) ?? null
  const pendingBySession: Record<string, number> = {}
  for (const p of permissions) pendingBySession[p.sessionId] = (pendingBySession[p.sessionId] ?? 0) + 1

  const canBack = nav.current.i > 0
  const canForward = nav.current.i < nav.current.stack.length - 1
  // Shown in the chat's top bar while the sidebar is hidden.
  const headerLeft = !sidebar.open && (
    <div className="header-actions no-drag">
      <button className="icon-btn" onClick={sidebar.toggle} title="Show sidebar (Ctrl+B)">
        <Icon name={phone ? 'menu' : 'sidebar'} size={phone ? 20 : 18} />
      </button>
      <button className="icon-btn nav-step" disabled={!canBack} onClick={() => stepNav(-1)} title="Back (Alt+←)">
        <Icon name="back" size={18} />
      </button>
      <button className="icon-btn nav-step" disabled={!canForward} onClick={() => stepNav(1)} title="Forward (Alt+→)">
        <Icon name="forward" size={18} />
      </button>
      <button className="icon-btn phone-hide" onClick={() => void newChat()} title="New chat (Ctrl+N)">
        <Icon name="compose" size={17} />
      </button>
    </div>
  )

  // Phones: tabs along the bottom, like the Claude app (chats, projects, design or scheduled, artifacts).
  const chatStarted = page.kind === 'chat' && !!active && (histories[active.id] ?? []).length > 0
  const tabs = phone
    ? [
        { key: 'chat', label: 'Chats', icon: 'chat', on: page.kind === 'chat', go: () => (chatStarted ? void newChat() : setPage({ kind: 'chat' })) },
        ...(can.projects ? [{ key: 'projects', label: 'Projects', icon: 'project', on: page.kind === 'projects' || page.kind === 'project', go: () => setPage({ kind: 'projects' }) }] : []),
        ...(can.design
          ? [{ key: 'designs', label: 'Design', icon: 'penTool', on: page.kind === 'designs', go: () => setPage({ kind: 'designs' }) }]
          : can.scheduled && webUser?.role !== 'guest'
            ? [{ key: 'schedules', label: 'Scheduled', icon: 'clock', on: page.kind === 'schedules', go: () => setPage({ kind: 'schedules' }) }]
            : []),
        { key: 'artifacts', label: 'Artifacts', icon: 'stack', on: page.kind === 'artifacts', go: () => setPage({ kind: 'artifacts' }) }
      ]
    : []
  const tabBar = tabs.length > 1 && (
    <nav className="ph-tabbar" aria-label="Sections">
      {tabs.map((t) => (
        <button key={t.key} className={'ph-tab' + (t.on ? ' on' : '')} aria-current={t.on ? 'page' : undefined} aria-label={t.label} title={t.label} onClick={t.go}>
          <Icon name={t.icon} size={21} />
        </button>
      ))}
    </nav>
  )

  return (
    <div className={'app' + (sidebar.narrow ? ' narrow' : '')}>
      {sidebar.open && sidebar.narrow && <div className="sidebar-backdrop" onClick={sidebar.toggle} />}
      <Sidebar
        open={sidebar.open}
        overlay={sidebar.narrow}
        onCollapse={sidebar.toggle}
        sessions={listedSessions}
        projects={projects}
        activeId={page.kind === 'chat' ? activeId : null}
        activeProjectId={page.kind === 'project' ? page.id : null}
        runtime={runtime}
        pending={pendingBySession}
        auth={auth}
        consoleKey={consoleKey}
        canBack={canBack}
        canForward={canForward}
        onBack={() => stepNav(-1)}
        onForward={() => stepNav(1)}
        onPin={(id, p) => void pinChat(id, p)}
        marks={{ archive: vsOn('vsArchive', { can, mine: settings.vscode }), unread: vsOn('vsUnread', { can, mine: settings.vscode }) }}
        onArchive={(id, archived) => void markChat(id, { archived }).catch((e) => setToast({ text: e instanceof Error ? e.message : String(e), error: true }))}
        onUnread={(id, unread) => void markChat(id, { unread }).catch((e) => setToast({ text: e instanceof Error ? e.message : String(e), error: true }))}
        onExportChat={(id) => setExportReq({ scope: 'chat', sessionId: id })}
        onOpenSearchHit={(id, query) => {
          openChat(id)
          setFindRequest({ query, n: Date.now() })
          sidebar.close()
        }}
        onOpenProject={(id) => {
          setPage({ kind: 'project', id })
          sidebar.close()
        }}
        onPinProject={(id, p) => void pinProject(id, p)}
        onExportAll={() => setExportReq({ scope: 'all' })}
        onImport={() => {
          sidebar.close()
          void runImport()
        }}
        projectsActive={page.kind === 'projects'}
        onProjects={() => {
          setPage({ kind: 'projects' })
          sidebar.close()
        }}
        artifactsActive={page.kind === 'artifacts'}
        onArtifacts={() => {
          setPage({ kind: 'artifacts' })
          sidebar.close()
        }}
        schedulesActive={page.kind === 'schedules'}
        onSchedules={() => {
          setPage({ kind: 'schedules' })
          sidebar.close()
        }}
        designActive={page.kind === 'designs' || (page.kind === 'chat' && !!active?.design)}
        onDesign={() => {
          setPage({ kind: 'designs' })
          sidebar.close()
        }}
        onSignOut={() => void signOut()}
        onSelect={(id) => {
          openChat(id)
          sidebar.close()
        }}
        onNew={() => {
          void newChat()
          sidebar.close()
        }}
        onNewIn={(cwd, projectId) => {
          void newChat(cwd, projectId)
          sidebar.close()
        }}
        width={sideWidth}
        onResize={(w, done) => {
          setSideWidth(w)
          if (done) writePref('sidebarWidth', String(w))
        }}
        userName={settings.userName ?? ''}
        userAvatar={settings.userAvatar ?? ''}
        showAllChats={!!settings.showAllChats}
        onProfile={(patch) =>
          void updateSettings(patch).then(() => {
            // a super admin switched between their own chats and everyone's
            if ('showAllChats' in patch) window.dispatchEvent(new CustomEvent('lc:refresh'))
          })
        }
        onError={(text) => setToast({ text, error: true })}
        onDelete={(id) => void deleteChat(id)}
        onDeleteChats={(ids) => void deleteChats(ids)}
        onPinChats={(ids, p) => void pinChats(ids, p)}
        onMoveChats={(ids, pid) => void moveChats(ids, pid)}
        onExportChats={(ids) => setExportReq({ scope: 'chats', sessionIds: ids })}
        onRename={(id, t) => void renameChat(id, t)}
        onSettings={() => {
          sidebar.close()
          setSettingsOpen('general')
        }}
        onPalette={() => {
          sidebar.close()
          setPaletteOpen(true)
        }}
        modItems={modSnap.sidebar.map((m) => ({
          key: `${m.modId}:${m.id}`,
          label: m.label,
          icon: m.icon,
          title: m.title,
          onClick: () => {
            sidebar.close()
            void Promise.resolve(m.onClick()).catch((e) => setToast({ text: String(e), error: true }))
          }
        }))}
        statusItems={modSnap.status.map((m) => ({
          key: `${m.modId}:${m.id}`,
          text: m.text,
          title: m.title,
          onClick: m.onClick ? () => void Promise.resolve(m.onClick!()).catch((e) => setToast({ text: String(e), error: true })) : undefined
        }))}
      />
      <main className="main">
        <Suspense fallback={null}>
        {page.kind === 'artifacts' ? (
          <ArtifactsView headerLeft={headerLeft} projects={projects} onOpen={openArtifact} />
        ) : page.kind === 'schedules' ? (
          <SchedulesView headerLeft={headerLeft} projects={projects} settings={settings} onOpenChat={openChat} />
        ) : page.kind === 'designs' ? (
          <DesignsView
            headerLeft={headerLeft}
            sessions={listedSessions}
            onOpen={openChat}
            onCreate={async (d) => {
              const meta = await newChat(d.cwd, undefined, d.design)
              if (d.model !== meta.model) await api.setModel(meta.id, d.model)
              if (d.permissionMode !== meta.permissionMode) await api.setMode(meta.id, d.permissionMode)
              await api.send({ sessionId: meta.id, text: d.text, attachments: d.attachments })
            }}
            onPin={(id, p) => void pinChat(id, p)}
            onDelete={(id) => void deleteChat(id)}
            settings={settings}
            onSettings={updateSettings}
          />
        ) : page.kind === 'projects' ? (
          <ProjectsView
            projects={projects}
            sessions={listedSessions}
            headerLeft={headerLeft}
            onOpen={(id) => setPage({ kind: 'project', id })}
            onCreated={(p) => {
              upsertProject(p)
              setPage({ kind: 'project', id: p.id })
            }}
            onPin={(id, p) => void pinProject(id, p)}
            onExport={(id) => setExportReq({ scope: 'project', projectId: id })}
            onDeleted={projectDeleted}
            onDropChats={(pid, ids) => void moveChats(ids, pid)}
          />
        ) : page.kind === 'project' && projects.some((p) => p.id === page.id) ? (
          <ProjectView
            key={page.id}
            project={projects.find((p) => p.id === page.id)!}
            sessions={listedSessions}
            headerLeft={headerLeft}
            defaultCwd={settings.defaultCwd}
            memoryEnabled={settings.memory}
            onEnableMemory={() => void updateSettings({ memory: true })}
            onBack={() => setPage({ kind: 'projects' })}
            onChanged={upsertProject}
            onDeleted={() => {
              projectDeleted(page.id)
              setPage({ kind: 'projects' })
            }}
            onOpenChat={openChat}
            onOpenArtifact={openArtifact}
            onExport={() => setExportReq({ scope: 'project', projectId: page.id })}
            onPin={(p) => void pinProject(page.id, p)}
            runtime={runtime}
            pending={pendingBySession}
            onStartChat={(text) =>
              void newChat(undefined, page.id).then((meta) => api.send({ sessionId: meta.id, text, attachments: [] }))
            }
          />
        ) : active ? (
          <ChatView
            key={active.id}
            meta={active}
            history={histories[active.id] ?? []}
            runtime={runtime[active.id] ?? { status: 'idle' }}
            permission={permissions.find((p) => p.sessionId === active.id) ?? null}
            settings={settings}
            rateLimit={rateLimit}
            consoleKey={consoleKey}
            transcript={transcript}
            onTranscript={setTranscript}
            onPermissionDone={(rid) => setPermissions((p) => p.filter((x) => x.requestId !== rid))}
            onMeta={(m) => setSessions((list) => list.map((s) => (s.id === m.id ? m : s)))}
            onOpenSettings={(tab) => setSettingsOpen(tab)}
            headerLeft={headerLeft}
            artifacts={artifacts[active.id] ?? []}
            lastArtifact={lastArtifact?.sessionId === active.id ? lastArtifact : null}
            project={projects.find((p) => p.id === active.projectId)}
            projects={projects}
            onOpenProject={(id) => setPage({ kind: 'project', id })}
            onMoveToProject={(pid) => void moveChat(active.id, pid)}
            onProjectChanged={upsertProject}
            remote={remote}
            onSettings={updateSettings}
            onRename={(t) => void renameChat(active.id, t)}
            onPin={(p) => void pinChat(active.id, p)}
            onDelete={() => {
              void deleteChat(active.id)
              if (active.design) setPage({ kind: 'designs' })
            }}
            onExport={() => setExportReq({ scope: 'chat', sessionId: active.id })}
            onTemporary={(on) => void switchTemporary(active, on)}
            findRequest={findRequest}
            onFindHandled={() => setFindRequest(null)}
            onOpenDesigns={() => setPage({ kind: 'designs' })}
            onHandoff={(artifactId, version) => void handoffDesign(active.id, artifactId, version)}
            attempts={active.attempt ? sessions.filter((s) => s.attempt?.group === active.attempt!.group).sort((a, b) => a.attempt!.index - b.attempt!.index) : undefined}
            onAttempts={(text, attachments, n) => startAttempts(active, text, attachments, n)}
            onOpenChat={openChat}
            onKeepAttempt={() => keepAttempt(active)}
          />
        ) : (
          <>
            {/* the top bar sits at the top of the page, not inside the centred welcome (which is positioned for its backdrop) */}
            <div className="titlebar floating">{headerLeft}</div>
            <div className="empty-main">
              <Spark size={44} className="welcome-spark" />
              <h1>{phone ? greeting(settings.userName ?? '') : 'What should we work on?'}</h1>
              <p>Claude can read and edit your files, run commands, browse and use your tools — all on this machine.</p>
              <button className="btn primary" onClick={() => void newChat()}>
                Start a new chat
              </button>
            </div>
          </>
        )}
        </Suspense>
        {tabBar}
        {terminalAllowed && terminalOpen && (
          <Suspense fallback={null}>
            <TerminalPanel cwd={active?.cwd ?? settings.defaultCwd} onClose={() => setTerminalOpen(false)} passKey={passTerminalKey} />
          </Suspense>
        )}
      </main>
      <Suspense fallback={null}>
      {settingsOpen && (
        <SettingsDialog
          tab={settingsOpen}
          settings={settings}
          auth={auth}
          onTab={setSettingsOpen}
          onChange={updateSettings}
          onClose={() => setSettingsOpen(false)}
          onLogout={signOut}
          onSignInClaude={() => {
            setSettingsOpen(false)
            setOnboarding(true)
          }}
          onAuthChanged={async () => {
            forgetIdleKeySources()
            await refreshAuth()
          }}
          globalMemory={globalMemory}
          onGlobalMemory={setGlobalMemory}
          onExportAll={() => setExportReq({ scope: 'all' })}
          onImport={() => void runImport()}
          mods={mods}
          onReloadMods={reloadMods}
        />
      )}
      {paletteOpen && <CommandPalette items={paletteItems} onClose={() => setPaletteOpen(false)} />}
      {exportReq && (
        <ExportDialog
          scope={exportReq.scope}
          sessionId={exportReq.sessionId}
          sessionIds={exportReq.sessionIds}
          projectId={exportReq.projectId}
          sessions={listedSessions}
          projects={projects}
          onClose={() => setExportReq(null)}
        />
      )}
      </Suspense>
      {restoreAsk && (
        <PasswordDialog
          title="Restore a backup"
          body="Enter the password this backup was made with. Chats, projects and memory that are already here are skipped."
          submitLabel="Restore"
          onCancel={cancelRestore}
          onSubmit={async (password) => {
            const r = await api.importWithPassword(password)
            if (!r.ok) return r.error ?? 'Couldn’t restore this backup.'
            setRestoreAsk(false)
            await imported(r)
            return null
          }}
        />
      )}
      {toast && (
        <div className={'toast' + (toast.error ? ' error' : '') + (toast.action ? ' with-action' : '')} role="status" onClick={() => setToast(null)}>
          {toast.text}
          {toast.action && (
            <button
              type="button"
              className="toast-action"
              onClick={(e) => {
                e.stopPropagation()
                toast.action!.run()
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
