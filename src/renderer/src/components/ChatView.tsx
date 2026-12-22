import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { fenced } from '../../../shared/format'
import { AppPreviewPanel } from './AppPreviewPanel'
import { FIX_REVIEW_PROMPT, PULL_REQUEST_PROMPT, REVIEW_PROMPT, codexOn } from '../../../shared/codex'
import { isArtifactTool, parsedInput, type ToolPart } from '../../../shared/steps'
import type { AppSettings, Artifact, Attachment, ChatMessage, GitStatus, ImageRef, PermissionModeUI, PermissionRequest, Project, RateLimitInfo, RemoteState, SessionMeta } from '../../../shared/types'
import type { SessionRuntime } from '../App'
import { api } from '../api'
import { PHONE, useMedia } from '../useMedia'
import { allStyles } from '../../../shared/styles'
import { designKind } from '../../../shared/design'
import { claudeModelMenu } from '../../../shared/models'
import { DEEPSEEK_EFFORTS, DEEPSEEK_MODELS, ENGINES, deepseekModelLabel, engineLabel } from '../../../shared/deepseek'
import { OPENCODE_MODELS, opencodeModelLabel, opencodeProvider } from '../../../shared/opencode'
import type { Engine } from '../../../shared/types'
import { CLI_DEFAULT_MODELS, isCliEngine } from '../../../shared/cliEngines'
import { companyModelMenu, companySettings } from '../../../shared/company'
import { engineInMenu } from '../engines'
import { ArtifactPanel, type PanelState } from './ArtifactPanel'
import { ChoiceDialog } from './ChoiceDialog'
import type { PendingFrame } from './DesignCanvas'
import { DesignCanvas, RemoteDialog } from '../lazy'
import { streamingFields } from '../../../shared/partialJson'
import { useFeatures } from '../web/useFeatures'
import { viewVersions } from '../../../shared/versions'
import { changedFiles, FilesPanel } from './FilesPanel'
import { FindBar } from './FindBar'
import { SessionBillingTag } from './Billing'
import { Icon } from './Icon'
import { ImagesContext, Lightbox } from './Images'
import { Menu, type MenuEntry } from './Menu'
import { Turn, UserMessage, type TranscriptMode } from './MessageView'
import { PermissionDialog } from './PermissionDialog'
import { PromptDialog } from './PromptDialog'
import { RewindDialog } from './RewindDialog'
import { Spark } from './Spark'
import { greeting } from '../greeting'
import { ContextRing, McpButton, Working } from './StatusWidgets'
import { TaskBar, type Todo } from './TaskBar'
import { useVoiceTyping, voiceSupported } from '../voice'
import { voiceProviderFor } from '../../../shared/voice'
import { PAUSES, languageVoices, replyVoiceFor, replyVoiceName, voiceChatSettings } from '../../../shared/voiceChat'
import { VoiceChatEngine, voiceChatSupported, type EarPhase } from '../voiceChat'
import { VoiceChat } from './VoiceChat'

type Segment = { kind: 'user'; message: ChatMessage } | { kind: 'turn'; key: string; messages: ChatMessage[] }

export const MODES: { value: PermissionModeUI; label: string; short: string; hint: string }[] = [
  { value: 'default', label: 'Ask permissions', short: 'Ask', hint: 'Claude asks before editing files or running commands' },
  { value: 'acceptEdits', label: 'Auto-accept edits', short: 'Edits', hint: 'File edits go through; commands still ask' },
  { value: 'plan', label: 'Plan mode', short: 'Plan', hint: 'Claude researches and proposes a plan without changing anything' },
  { value: 'auto', label: 'Auto', short: 'Auto', hint: 'A safety classifier approves or blocks each action for you' },
  { value: 'bypassPermissions', label: 'Full access', short: 'Full access', hint: 'No prompts, except risky commands the command guard stops (Settings → Safety).' }
]
/** Shift+Tab cycles these, like Claude Code. Full access is only reachable from the menu. */
const CYCLE: PermissionModeUI[] = ['default', 'acceptEdits', 'plan', 'auto']
const SAFE_CYCLE: PermissionModeUI[] = ['default', 'acceptEdits', 'plan']

export { MODEL_ALIASES } from '../../../shared/models'
export const EFFORTS: { value: AppSettings['effort']; label: string }[] = [
  { value: '', label: 'Default' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' }
]

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** claude-opus-5-5 → Opus 5.5 */
export function prettyModel(id: string | undefined): string {
  if (!id) return 'Default'
  const m = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$|\[)/i.exec(id)
  if (m) return `${cap(m[1])} ${m[2]}${m[3] ? '.' + m[3] : ''}`
  return cap(id)
}

function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p
}

export function fileToAttachment(f: File): Promise<Attachment | null> {
  return new Promise((resolve) => {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type) || f.size > 5 * 1024 * 1024) return resolve(null)
    const r = new FileReader()
    r.onload = () => {
      const s = String(r.result)
      resolve({ kind: 'image', mediaType: f.type, base64: s.slice(s.indexOf(',') + 1), name: f.name || 'pasted-image' })
    }
    r.onerror = () => resolve(null)
    r.readAsDataURL(f)
  })
}

function resetLabel(ts?: number): string {
  if (!ts) return ''
  const ms = ts * (ts < 1e12 ? 1000 : 1)
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

export function ChatView(props: {
  meta: SessionMeta
  history: ChatMessage[]
  runtime: SessionRuntime
  permission: PermissionRequest | null
  settings: AppSettings
  rateLimit: RateLimitInfo | null
  /** chats and designs are expected to bill LOCALCLAUDE_API_KEY */
  consoleKey: boolean
  transcript: TranscriptMode
  headerLeft: ReactNode
  artifacts: Artifact[]
  lastArtifact: { id: string; at: number } | null
  project?: Project
  projects: Project[]
  onOpenProject: (id: string) => void
  onMoveToProject: (projectId: string | undefined) => void
  /** the chat's project changed (a folder was added to it from this chat) */
  onProjectChanged: (p: Project) => void
  /** Remote Control, to show whether it's on */
  remote: RemoteState
  onTranscript: (m: TranscriptMode) => void
  onPermissionDone: (requestId: string) => void
  onMeta: (m: SessionMeta) => void
  onOpenSettings: (tab: string) => void
  onSettings: (patch: Partial<AppSettings>) => Promise<void>
  onRename: (title: string) => void
  onPin: (pinned: boolean) => void
  onDelete: () => void
  onExport: () => void
  /** start this (empty) chat over as a temporary chat, or as a normal one */
  onTemporary: (on: boolean) => void
  /** open the find bar (Ctrl+F, or from a search result) */
  findRequest?: { query: string; n: number } | null
  /** the find request was picked up (so it doesn't reopen in the next chat) */
  onFindHandled?: () => void
  /** a design: back to the Design page */
  onOpenDesigns: () => void
  /** a design: build it in code, in a new chat */
  onHandoff: (artifactId: string, version: number) => void
  /** the other tries at this chat's ask, this one included, in order (Settings → Coding agent) */
  attempts?: SessionMeta[]
  /** send the first message as several tries, each in its own worktree */
  onAttempts?: (text: string, attachments: Attachment[], n: number) => Promise<void>
  onOpenChat?: (id: string) => void
  /** keep this try: the others' chats and worktrees go */
  onKeepAttempt?: () => Promise<void>
}) {
  const { meta, history, runtime } = props
  /** a design (from the Design page) shows its canvas beside the chat instead of the artifact panel */
  const design = meta.design
  const [designShown, setDesignShown] = useState<PanelState>({ id: null, version: null })
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [models, setModels] = useState(() => claudeModelMenu([]))
  const [cmdIndex, setCmdIndex] = useState(0)
  const [dragOver, setDragOver] = useState(false)
  const [rewind, setRewind] = useState<{ messageId: string | null } | null>(null)
  const [escHint, setEscHint] = useState(false)
  const [atBottom, setAtBottom] = useState(true)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [panel, setPanel] = useState<PanelState | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [find, setFind] = useState<{ query: string; n: number } | null>(null)
  const [lightbox, setLightbox] = useState<{ images: ImageRef[]; index: number } | null>(null)
  /** the "Files changed" side panel (the artifact panel and it take turns) */
  const [filesOpen, setFilesOpen] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [git, setGit] = useState<GitStatus | null>(null)
  const [askWorktree, setAskWorktree] = useState(false)
  const [remoteOpen, setRemoteOpen] = useState(false)
  const remoteOn = props.remote.status !== 'off' && props.remote.status !== 'error'
  const images = useMemo(() => ({ sessionId: meta.id, open: (list: ImageRef[], index: number) => setLightbox({ images: list, index }) }), [meta.id])
  useEffect(() => {
    if (!props.findRequest) return
    setFind(props.findRequest)
    props.onFindHandled?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.findRequest])
  const styleId = meta.style ?? props.settings.defaultStyle
  const currentStyle = !styleId || styleId === 'default' ? undefined : allStyles(props.settings.customStyles).find((s) => s.id === styleId)
  const [choice, setChoice] = useState<{ title: string; body: string; resolve: (v: 'undo' | 'keep' | null) => void } | null>(null)
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 8000)
    return () => clearTimeout(t)
  }, [notice])

  /**
   * Retry and Edit: go back to just before one of your messages and send it (or a new version) again.
   * If Claude changed files after that point, you choose whether to undo those changes too.
   */
  const branchFrom = async (messageId: string, text: string): Promise<void> => {
    const msg = history.find((m) => m.id === messageId)
    if (busy || !msg?.forkAt || (!text.trim() && !msg.imageRefs?.length)) return
    let code = false
    if (msg.uuid) {
      const p = await api.rewindPreview(meta.id, messageId)
      const files = p.canRewind ? (p.filesChanged?.length ?? 0) : 0
      if (files > 0) {
        const pick = await new Promise<'undo' | 'keep' | null>((resolve) =>
          setChoice({
            title: 'Undo the file changes too?',
            body: `${meta.engine ? engineLabel(meta.engine) : 'Claude'} changed ${files} file${files === 1 ? '' : 's'} after this message. Undo them before asking again, or keep them as they are?`,
            resolve
          })
        )
        setChoice(null)
        if (!pick) return
        code = pick === 'undo'
      }
    }
    // the replies this replaces stay as earlier versions (1 / 2) when that's on
    const r = await api.rewind(meta.id, { messageId, code, conversation: true, keep: can.retryVariants })
    if (!r.ok) return setNotice(r.error ?? 'Couldn’t go back to that message.')
    stick.current = true
    setShownVersion({})
    await api.send({ sessionId: meta.id, text: text.trim(), attachments: [], reuseImages: msg.imageRefs, research: (msg.research && can.research) || undefined })
  }
  // Open the side panel on an artifact as soon as Claude creates or updates it.
  useEffect(() => {
    // (only fresh changes: reopening an old chat shouldn't pop the panel open)
    if (props.lastArtifact && Date.now() - props.lastArtifact.at < 10_000) {
      if (design) return setDesignShown({ id: props.lastArtifact.id, version: null })
      setPanel({ id: props.lastArtifact.id, version: null })
      setFilesOpen(false)
    }
  }, [props.lastArtifact])
  const openArtifact = (id: string): void => (design ? setDesignShown({ id, version: null }) : setPanel({ id, version: null }))
  const fixArtifact = (title: string, error: string): void => {
    stick.current = true
    void api.send({
      sessionId: meta.id,
      text: `The “${title}” artifact shows this error when it runs:\n\n${fenced(error, 'text')}\n\nPlease fix it.`,
      attachments: []
    })
  }
  const artifactInfo = (id: string) => {
    const a = props.artifacts.find((x) => x.id === id)
    return a && { title: a.title, type: a.type, versions: a.versions.length }
  }
  const listRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const stick = useRef(true)
  const lastEsc = useRef(0)

  const busy = runtime.status !== 'idle'
  // what an admin lets this person use here (browser version; everything on the desktop)
  const can = useFeatures()
  const queue = runtime.queue ?? []
  // type your next message while Claude works: it's sent when the reply finishes (not in designs)
  const canQueue = can.queue && !design
  // research mode: many searches, then a cited report (stays on in this chat until turned off)
  const [research, setResearch] = useState(false)
  // several tries at the first message, each in its own worktree
  const [tries, setTries] = useState(1)
  const researchOn = research && can.research && !design
  // after Stop, waiting messages come back to the box you type in
  useEffect(() => {
    const onReturned = (e: Event): void => {
      const d = (e as CustomEvent<{ sessionId: string; texts: string[] }>).detail
      if (d.sessionId === meta.id) setText((cur) => [cur, ...d.texts].filter((x) => x.trim()).join('\n\n'))
    }
    window.addEventListener('lc:queue-returned', onReturned)
    return () => window.removeEventListener('lc:queue-returned', onReturned)
  }, [meta.id])
  const started = !!meta.sdkSessionId || history.length > 0
  const triesOn = !!props.onAttempts && !started && !!git && !design && !meta.temporary && !meta.attempt && codexOn(props.settings, 'attempts', can)
  const otherTries = (props.attempts ?? []).filter((a) => a.id !== meta.id)
  const files = useMemo(() => changedFiles(history), [history])
  // the branch and changes of the chat's folder, checked again after each reply and when you come back to the window
  const refreshGit = useCallback(() => void api.gitStatus(meta.cwd).then(setGit), [meta.cwd])
  useEffect(() => {
    if (!busy) refreshGit()
  }, [busy, refreshGit])
  useEffect(() => {
    window.addEventListener('focus', refreshGit)
    return () => window.removeEventListener('focus', refreshGit)
  }, [refreshGit])

  const deepseek = meta.engine === 'deepseek'
  const opencode = meta.engine === 'opencode'
  const company = meta.engine === 'company'
  // the company model's menu: the models the admin listed (Settings → Company model)
  const coModels = companyModelMenu(companySettings(props.settings))
  const [dsModels, setDsModels] = useState(DEEPSEEK_MODELS)
  const [ocModels, setOcModels] = useState(OPENCODE_MODELS)
  // Gemini CLI or Codex: the models a running chat listed
  const cli = isCliEngine(meta.engine) ? meta.engine : null
  const [cliModels, setCliModels] = useState(CLI_DEFAULT_MODELS)
  useEffect(() => {
    void api.listModels().then((m) => {
      setModels(claudeModelMenu(m))
    })
    void api.deepseekModels().then((m) => {
      if (m.length) setDsModels([DEEPSEEK_MODELS[0], ...m])
    })
    void api.opencodeModels().then((m) => {
      if (m.length) setOcModels([OPENCODE_MODELS[0], ...m.map((x) => ({ ...x, displayName: x.displayName.replace(/^[^/]*\//, '') }))])
    })
    if (cli) void api.engineModels(cli).then((m) => setCliModels(m.length ? [CLI_DEFAULT_MODELS[0], ...m] : CLI_DEFAULT_MODELS))
  }, [runtime.init, cli])

  useEffect(() => {
    taRef.current?.focus()
  }, [meta.id])

  // ---- autoscroll while the user is at the bottom
  useLayoutEffect(() => {
    const el = listRef.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [history, props.permission, busy])

  const scrollToBottom = (): void => {
    stick.current = true
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }

  // ---- earlier versions kept on retry: which one you're looking at (the latest unless you pick one)
  const [shownVersion, setShownVersion] = useState<Record<string, number>>({})
  const { display, versions, olderShown } = useMemo(() => viewVersions(history, shownVersion), [history, shownVersion])
  /**
   * Carry on from the earlier version on screen: it becomes the chat again (Claude picks up where that
   * version ended) and the latest is kept as a version. False when it couldn't, with the reason shown.
   */
  const continueShown = async (): Promise<boolean> => {
    const v = [...versions.values()].find((x) => x.index < x.count - 1)
    if (!v || busy) return !v
    const r = await api.continueVersion(meta.id, v.live, v.index)
    if (!r.ok) {
      setNotice(r.error ?? 'Couldn’t carry on from that version.')
      return false
    }
    stick.current = true
    setShownVersion({})
    return true
  }

  // ---- subagent messages are shown inside their Agent step
  const { top, byParent } = useMemo(() => {
    const byParent = new Map<string, ChatMessage[]>()
    const top: ChatMessage[] = []
    for (const m of display) {
      if (m.parentToolUseId) {
        const arr = byParent.get(m.parentToolUseId) ?? []
        arr.push(m)
        byParent.set(m.parentToolUseId, arr)
      } else top.push(m)
    }
    return { top, byParent }
  }, [display])
  const childrenOf = (id: string): ChatMessage[] => byParent.get(id) ?? []

  // ---- your messages, and Claude's turn after each one
  const segments = useMemo(() => {
    const segs: Segment[] = []
    for (const m of top) {
      if (m.role === 'user') segs.push({ kind: 'user', message: m })
      else {
        const last = segs[segs.length - 1]
        if (last?.kind === 'turn') last.messages.push(m)
        else segs.push({ kind: 'turn', key: m.id, messages: [m] })
      }
    }
    return segs
  }, [top])

  // ---- slash commands (with descriptions once Claude Code has reported them)
  const commands = useMemo(() => {
    if (runtime.commands?.length) return runtime.commands
    return (runtime.init?.slashCommands ?? []).map((name) => ({ name, description: '', argumentHint: '' }))
  }, [runtime.commands, runtime.init])
  const cmdMatches = useMemo(() => {
    const m = /^\/(\S*)$/.exec(text)
    if (!m) return []
    const q = m[1].toLowerCase()
    const starts = commands.filter((c) => c.name.toLowerCase().startsWith(q))
    const contains = q ? commands.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q)) : []
    return [...starts, ...contains].slice(0, 10)
  }, [text, commands])

  const send = async (): Promise<void> => {
    const t = text.trim()
    // Claude Code can't run /remote-control here; Photon runs it for you instead
    if (/^\/remote-control\b/i.test(t)) {
      setText('')
      setRemoteOpen(true)
      return
    }
    // while Claude works, the message waits its turn (when typing ahead is on)
    if ((!t && !attachments.length) || (busy && !canQueue)) return
    // a slash command waits for an idle chat: Claude Code runs it at once
    if (busy && t.startsWith('/')) return setSendError('Commands run when Claude has finished. Stop it, or send this afterwards.')
    // looking at an earlier version: the message carries on from that one (Claude.ai's edit branches)
    if (olderShown && !busy && !(await continueShown())) return
    stick.current = true
    setShownVersion({})
    const sent = attachments
    setText('')
    setAttachments([])
    setSendError(null)
    if (taRef.current) taRef.current.style.height = 'auto'
    try {
      if (triesOn && tries > 1 && !t.startsWith('/')) await props.onAttempts!(t, sent, tries)
      else await api.send({ sessionId: meta.id, text: t, attachments: sent, research: (researchOn && !t.startsWith('/')) || undefined })
    } catch (e) {
      // not sent (e.g. a usage limit in the browser version): give the message back and say why
      setText((cur) => cur || t)
      setAttachments((cur) => (cur.length ? cur : sent))
      setSendError(e instanceof Error ? e.message : String(e))
    }
  }
  /** Send one of Photon's own prompts (Review, Open pull request…) as your message. */
  const sendPrompt = async (prompt: string): Promise<void> => {
    if (busy) return
    if (olderShown && !(await continueShown())) return
    stick.current = true
    setSendError(null)
    try {
      await api.send({ sessionId: meta.id, text: prompt, attachments: [] })
    } catch (e) {
      setSendError(e instanceof Error ? e.message : String(e))
    }
  }
  const [sendError, setSendError] = useState<string | null>(null)
  // voice typing: what you say lands in the reply box, for you to check before sending
  const voice = useVoiceTyping((said) => {
    setText((cur) => (cur.trim() ? cur.replace(/\s*$/, ' ') + said : said))
    taRef.current?.focus()
  }, props.settings.voiceLanguage, voiceProviderFor(props.settings.voiceProvider, can))
  useEffect(() => {
    if (voice.error) {
      setSendError(voice.error)
      voice.clearError()
    }
  }, [voice.error])

  // ---- voice chat: talk, and hear the reply (Settings → Voice chat; an admin can turn it off)
  const vcSettings = voiceChatSettings(props.settings.voiceChat)
  const vcOn = can.voice && can.voiceChat && vcSettings.on && !design && meta.shared?.level !== 'view' && voiceChatSupported()
  const [vc, setVc] = useState<VoiceChatEngine | null>(null)
  const [vcPhase, setVcPhase] = useState<EarPhase>('starting')
  const [vcSaid, setVcSaid] = useState({ text: '', n: 0 })
  const [vcSpeaking, setVcSpeaking] = useState('')
  const [vcNote, setVcNote] = useState<string | null>(null)
  // what you said while a reply was still coming: sent once the chat has stopped
  const vcPending = useRef<string | null>(null)
  const busyRef = useRef(busy)
  busyRef.current = busy
  // your latest message, and everything the engine has written back to it so far
  const vcReply = useMemo(() => {
    let i = top.length - 1
    while (i >= 0 && top[i].role !== 'user') i--
    const key = i >= 0 ? top[i].id : ''
    const text = top
      .slice(i + 1)
      .filter((m) => m.role === 'assistant')
      .flatMap((m) => m.parts.flatMap((p) => (p.kind === 'text' && p.text.trim() ? [p.text.trim()] : [])))
      .join('\n\n')
    return { key, text }
  }, [top])
  const vcSend = async (t: string): Promise<void> => {
    if (olderShown && !(await continueShown())) return
    stick.current = true
    setShownVersion({})
    try {
      await api.send({ sessionId: meta.id, text: t, attachments: [] })
    } catch (e) {
      setVcNote(e instanceof Error ? e.message : String(e))
    }
  }
  const vcSendRef = useRef(vcSend)
  vcSendRef.current = vcSend
  /** Start voice chat: called straight from the button, so the browser lets the mic and sound start. */
  const startVoiceChat = (): void => {
    if (vc || !vcOn) return
    if (voice.state === 'recording') voice.stop(true)
    const s = voiceChatSettings(props.settings.voiceChat)
    const reply = replyVoiceFor(s.reply, can, true)
    const engine = new VoiceChatEngine(
      {
        language: props.settings.voiceLanguage,
        stt: voiceProviderFor(props.settings.voiceProvider, can),
        reply,
        deviceVoice: s.deviceVoice,
        ...replyVoiceName(reply, s),
        voices: languageVoices(s, reply, can, true),
        namesFor: (r) => replyVoiceName(r, s),
        speed: s.speed,
        silenceMs: PAUSES.find((p) => p.value === s.pause)?.ms ?? 1200,
        bargeIn: s.bargeIn,
        localAllowed: true
      },
      {
        phase: setVcPhase,
        speaking: setVcSpeaking,
        note: setVcNote,
        said: (t) => {
          setVcSaid((cur) => ({ text: t, n: cur.n + 1 }))
          if (busyRef.current) {
            // talking over the engine: stop it, and send what you said when it has stopped
            vcPending.current = vcPending.current ? vcPending.current + ' ' + t : t
            void api.interrupt(meta.id)
          } else void vcSendRef.current(t)
        }
      }
    )
    setVcPhase('starting')
    setVcSaid({ text: '', n: 0 })
    setVcSpeaking('')
    setVcNote(null)
    vcPending.current = null
    setVc(engine)
    void engine.start()
  }
  const endVoiceChat = useCallback((): void => {
    setVc((cur) => {
      cur?.stop()
      return null
    })
    vcPending.current = null
  }, [])
  useEffect(() => {
    if (!busy && vc && vcPending.current) {
      const t = vcPending.current
      vcPending.current = null
      void vcSend(t)
    }
  }, [busy, vc])
  // a different chat, voice chat switched off, or leaving the chat: it ends
  useEffect(() => endVoiceChat, [meta.id, endVoiceChat])
  useEffect(() => {
    if (!vcOn) endVoiceChat()
  }, [vcOn, endVoiceChat])

  const addPaths = async (paths: string[]): Promise<void> => {
    const imgs = await api.readImages(paths)
    const imgNames = new Set(imgs.map((i) => i.name))
    const others = paths.filter((p) => !imgNames.has(p.split(/[\\/]/).pop() ?? ''))
    if (imgs.length) setAttachments((a) => [...a, ...imgs])
    if (others.length) setText((t) => (t ? t + ' ' : '') + others.map((p) => (p.includes(' ') ? `@"${p}"` : `@${p}`)).join(' ') + ' ')
    taRef.current?.focus()
  }

  const changeFolder = async (): Promise<void> => {
    const p = await api.pickFolder('Choose the folder Claude works in')
    if (p) props.onMeta(await api.updateSession(meta.id, { cwd: p }))
  }
  const addDir = async (): Promise<void> => {
    const p = await api.pickFolder('Give Claude access to another folder')
    if (p && !meta.additionalDirs.includes(p) && p !== meta.cwd) await api.setDirs(meta.id, [...meta.additionalDirs, p])
  }
  const addProjectDir = async (): Promise<void> => {
    if (!props.project) return
    const next = await api.addProjectDir(props.project.id)
    if (next) props.onProjectChanged(next)
  }
  // folders this chat gets from its project (besides its own)
  const projectDirs = props.project
    ? [props.project.cwd, ...(props.project.dirs ?? [])].filter((d): d is string => !!d && d !== meta.cwd && !meta.additionalDirs.includes(d))
    : []

  const setMode = (v: PermissionModeUI): void => {
    if (v === 'bypassPermissions' && !confirm('Full access lets Claude edit, delete and run anything on this machine without asking. Continue?')) return
    void api.setMode(meta.id, v)
  }

  const canRewind = top.some((m) => m.role === 'user' && (m.uuid || m.forkAt))
  // a design: the artifact Claude is writing right now, which the canvas shows as it's written
  const writing = useMemo((): ToolPart | null => {
    if (!design || !busy) return null
    for (let i = top.length - 1; i >= 0 && top[i].role !== 'user'; i--)
      for (let j = top[i].parts.length - 1; j >= 0; j--) {
        const p = top[i].parts[j]
        if (p.kind === 'tool' && isArtifactTool(p.name)) return p.done ? null : p
      }
    return null
  }, [top, busy, design])
  // a design: frames that subagents are writing at the same time (placeholders until each is saved)
  const pendingFrames = useMemo((): PendingFrame[] => {
    if (!design || !busy) return []
    let out: PendingFrame[] = []
    for (let i = top.length - 1; i >= 0 && top[i].role !== 'user'; i--) {
      const mine: PendingFrame[] = []
      for (const p of top[i].parts) {
        if (p.kind !== 'tool' || (p.name !== 'Agent' && p.name !== 'Task') || p.done) continue
        const input = parsedInput(p)
        const f = Object.keys(input).length ? null : streamingFields(p.inputJsonPartial ?? '')
        const type = String(input.subagent_type ?? (f?.subagent_type?.done ? f.subagent_type.value : ''))
        if (type && type !== 'design-screen') continue
        if ((byParent.get(p.toolUseId) ?? []).some((m) => m.parts.some((q) => q.kind === 'tool' && isArtifactTool(q.name)))) continue
        mine.push({ key: p.toolUseId, title: String(input.description ?? f?.description?.value ?? '') || 'Frame' })
      }
      out = [...mine, ...out]
    }
    return out
  }, [top, byParent, busy, design])
  // Claude's task list for the reply it's working on
  const liveTodos = useMemo((): Todo[] | null => {
    if (!busy) return null
    for (let i = top.length - 1; i >= 0 && top[i].role !== 'user'; i--)
      for (let j = top[i].parts.length - 1; j >= 0; j--) {
        const p = top[i].parts[j]
        if (p.kind !== 'tool' || p.name !== 'TodoWrite') continue
        const todos = parsedInput(p).todos
        if (Array.isArray(todos) && todos.length) return todos as Todo[]
      }
    return null
  }, [top, busy])
  const gitMenu: MenuEntry[] = git
    ? [
        { section: `${git.worktree ? 'Worktree' : 'Branch'} · ${git.branch}` },
        ...(git.changed
          ? git.files.slice(0, 8).map((f) => ({ key: 'gf:' + f.path, label: f.path, hint: f.status, onSelect: () => void api.openPath(git.root + '/' + f.path.replace(/^.* -> /, '')) }))
          : [{ key: 'clean', label: 'No uncommitted changes', disabled: true, onSelect: () => {} }]),
        ...(git.changed > 8 ? [{ key: 'more', label: `… and ${git.changed - 8} more`, disabled: true, onSelect: () => {} }] : []),
        'divider',
        ...(codexOn(props.settings, 'codeReview', can)
          ? [{ key: 'review', label: 'Review changes', hint: 'Claude looks for bugs', disabled: busy || !!design, onSelect: () => void sendPrompt(REVIEW_PROMPT) }]
          : []),
        ...(codexOn(props.settings, 'pullRequests', can)
          ? [
              { key: 'pr', label: 'Open pull request', hint: 'Commit and push', disabled: busy || !!design, onSelect: () => void sendPrompt(PULL_REQUEST_PROMPT) },
              { key: 'prfix', label: 'Fix review comments', disabled: busy || !!design, onSelect: () => void sendPrompt(FIX_REVIEW_PROMPT) }
            ]
          : []),
        'divider',
        { key: 'copy', label: 'Copy branch name', onSelect: () => void navigator.clipboard.writeText(git.branch) },
        { key: 'wt', label: 'New git worktree…', hint: started ? 'New chats only' : 'Own branch', disabled: started || busy, onSelect: () => setAskWorktree(true) },
        { key: 'refresh', label: 'Refresh', onSelect: refreshGit }
      ]
    : []
  const mode = MODES.find((m) => m.value === meta.permissionMode) ?? MODES[0]
  const rl = props.rateLimit
  const modelLabel = cli
    ? (() => {
        const v = meta.model || runtime.init?.model || ''
        return cliModels.find((m) => m.value === v && v)?.displayName ?? (v || 'Default')
      })()
    : deepseek
    ? deepseekModelLabel(meta.model || runtime.init?.model || '', dsModels)
    : opencode
      ? opencodeModelLabel(meta.model || runtime.init?.model || '', ocModels)
      : company
      ? (coModels.find((m) => m.value === (meta.model || runtime.init?.model))?.displayName ?? coModels[0]?.displayName ?? 'Company model')
      : meta.model
      ? (models.find((m) => m.value === meta.model)?.displayName ?? prettyModel(meta.model))
      : prettyModel(runtime.init?.model)
  const effortLabel = deepseek
    ? DEEPSEEK_EFFORTS.find((e) => e.value === props.settings.deepseekEffort && e.value)?.label
    : opencode || company || cli === 'gemini'
      ? undefined
      : EFFORTS.find((e) => e.value === props.settings.effort && e.value)?.label

  const designMenu: MenuEntry[] = [
    { key: 'rename', label: 'Rename', onSelect: () => setRenaming(meta.title) },
    {
      key: 'details',
      label: props.transcript === 'verbose' ? 'Hide details' : 'Show all details',
      hint: 'Ctrl+O',
      onSelect: () => props.onTranscript(props.transcript === 'verbose' ? 'normal' : 'verbose')
    },
    { key: 'pin', label: meta.pinned ? 'Unpin' : 'Pin', onSelect: () => props.onPin(!meta.pinned) },
    { key: 'rewind', label: 'Rewind…', hint: 'Esc Esc', disabled: !canRewind || busy, onSelect: () => setRewind({ messageId: null }) },
    ...(can.export ? [{ key: 'export', label: 'Export chat…', hint: 'Markdown · Ctrl+Shift+E', onSelect: props.onExport }] : []),
    'divider',
    { key: 'all', label: 'All designs', onSelect: props.onOpenDesigns },
    ...(design?.matchStyle ? [{ key: 'open', label: `Matching ${baseName(meta.cwd)}`, title: meta.cwd, hint: 'Open folder', onSelect: () => void api.openPath(meta.cwd) }] : []),
    'divider',
    { key: 'delete', label: 'Delete design', danger: true, onSelect: () => confirm(`Delete "${meta.title}"? This removes the design and its chat from Photon.`) && props.onDelete() }
  ]
  const phone = useMedia(PHONE)
  const titleMenu: MenuEntry[] = [
    { key: 'rename', label: 'Rename', onSelect: () => setRenaming(meta.title) },
    {
      key: 'details',
      label: props.transcript === 'verbose' ? 'Hide details' : 'Show all details',
      hint: 'Ctrl+O',
      onSelect: () => props.onTranscript(props.transcript === 'verbose' ? 'normal' : 'verbose')
    },
    { key: 'pin', label: meta.pinned ? 'Unpin' : 'Pin', onSelect: () => props.onPin(!meta.pinned) },
    { key: 'rewind', label: 'Rewind…', hint: 'Esc Esc', disabled: !canRewind || busy, onSelect: () => setRewind({ messageId: null }) },
    ...(can.export ? [{ key: 'export', label: 'Export…', hint: 'Markdown · Ctrl+Shift+E', onSelect: props.onExport }] : []),
    ...(can.obsidian && props.settings.obsidianEnabled && props.settings.obsidianVault
      ? [{ key: 'obsidian', label: 'Open in Obsidian', hint: 'Saves it as a note', disabled: !top.length, onSelect: () => void api.openChatInObsidian(meta.id) }]
      : []),
    // phones have no room for these top-bar buttons, so they live in this menu instead
    ...(phone && !design
      ? [
          { key: 'remote', label: 'Remote Control…', hint: props.remote.status === 'connected' ? 'On' : undefined, onSelect: () => setRemoteOpen(true) },
          ...(can.chrome ? [{
            key: 'chrome',
            label: props.settings.chromeIntegration ? 'Turn off Chrome browser' : 'Let Claude use Chrome',
            onSelect: () => void props.onSettings({ chromeIntegration: !props.settings.chromeIntegration })
          }] : [])
        ]
      : []),
    'divider',
    { section: 'Working folder' },
    { key: 'open', label: baseName(meta.cwd), title: meta.cwd, hint: started ? 'Open' : 'Change', onSelect: () => (started ? void api.openPath(meta.cwd) : void changeFolder()) },
    ...projectDirs.map((d) => ({ key: 'pdir:' + d, label: baseName(d), title: d, hint: `From the project · Open`, onSelect: () => void api.openPath(d) })),
    ...meta.additionalDirs.map((d) => ({ key: 'dir:' + d, label: baseName(d), title: d, hint: 'This chat only · Remove', onSelect: () => void api.setDirs(meta.id, meta.additionalDirs.filter((x) => x !== d)) })),
    ...(props.project
      ? [{ key: 'add-proj', label: `Add a folder to “${props.project.name}”…`, hint: 'Every chat in the project', onSelect: () => void addProjectDir() }]
      : []),
    { key: 'add', label: props.project ? 'Add a folder to this chat only…' : 'Add a folder…', onSelect: () => void addDir() },
    ...(git && !started ? [{ key: 'worktree', label: 'Work in a new git worktree…', onSelect: () => setAskWorktree(true) }] : []),
    ...(can.projects
      ? ([
          'divider',
          { section: 'Project' },
          ...(props.project ? [{ key: 'proj-open', label: props.project.name, hint: 'Open project', onSelect: () => props.onOpenProject(props.project!.id) }] : []),
          ...props.projects
            .filter((p) => p.id !== meta.projectId)
            .slice(0, 8)
            .map((p) => ({ key: 'mv:' + p.id, label: 'Move to ' + p.name, onSelect: () => props.onMoveToProject(p.id) })),
          ...(props.project ? [{ key: 'proj-remove', label: 'Remove from project', onSelect: () => props.onMoveToProject(undefined) }] : []),
          ...(props.projects.length === 0 ? [{ key: 'proj-none', label: 'No projects yet', disabled: true, onSelect: () => {} }] : [])
        ] as MenuEntry[])
      : []),
    'divider',
    { key: 'delete', label: 'Delete chat', danger: true, onSelect: () => confirm(`Delete "${meta.title}"? This removes it from Photon.`) && props.onDelete() }
  ]

  // the harness this chat runs on: switchable any time it isn't busy (earlier messages go along as context)
  const switchEngine = (engine: Engine): void =>
    void api.setEngine(meta.id, engine).then(props.onMeta, (e: unknown) => alert(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e)))
  const engineEntries: MenuEntry[] = design
    ? []
    : [
        { section: 'Harness' },
        ...ENGINES.filter((e) => engineInMenu(e.value, can, props.settings, meta.engine ?? 'claude')).map((e) => ({
          key: 'engine:' + e.value,
          label: e.label,
          hint: started && (meta.engine ?? 'claude') !== e.value ? 'Switch · keeps the chat' : e.hint,
          checked: (meta.engine ?? 'claude') === e.value,
          disabled: busy,
          onSelect: () => switchEngine(e.value)
        })),
        'divider'
      ]
  // OpenCode lists every model of every provider you've connected: grouped by provider, free ones first
  const ocEntries = (): MenuEntry[] => {
    const current = meta.model || runtime.init?.model || ''
    const out: MenuEntry[] = [{ key: 'm:', label: 'Default', hint: 'OpenCode’s default model', checked: !meta.model, onSelect: () => void api.setModel(meta.id, '') }]
    const groups = new Map<string, typeof ocModels>()
    for (const m of ocModels.slice(1)) {
      const p = opencodeProvider(m.value) || 'other'
      groups.set(p, [...(groups.get(p) ?? []), m])
    }
    const order = [...groups.keys()].sort((a, b) => (a === 'opencode' ? -1 : b === 'opencode' ? 1 : a.localeCompare(b)))
    for (const p of order) {
      out.push({ section: p === 'opencode' ? 'OpenCode Zen' : p })
      for (const m of groups.get(p)!)
        out.push({ key: 'm:' + m.value, label: m.displayName, hint: m.description || undefined, checked: !!meta.model && current === m.value, onSelect: () => void api.setModel(meta.id, m.value) })
    }
    if (ocModels.length <= 1) out.push({ section: 'Send a message to see the models of the providers you’ve connected (Settings → OpenCode)' })
    return out
  }
  const cliEntries = (): MenuEntry[] => {
    const current = meta.model || runtime.init?.model || ''
    const out: MenuEntry[] = cliModels.map((m) => ({
      key: 'm:' + m.value,
      label: m.displayName,
      hint: (!m.value && !meta.model && current ? `Its own default, now ${cliModels.find((x) => x.value === current)?.displayName ?? current}` : m.description) || undefined,
      checked: m.value ? !!meta.model && current === m.value : !meta.model,
      onSelect: () => void api.setModel(meta.id, m.value)
    }))
    if (cliModels.length <= 1) out.push({ section: 'Send a message to see its models' })
    if (cli === 'codex')
      out.push(
        'divider',
        { section: 'Reasoning' },
        ...EFFORTS.map((e) => ({ key: 'e:' + e.value, label: e.label, checked: props.settings.effort === e.value, onSelect: () => void props.onSettings({ effort: e.value }) }))
      )
    return out
  }
  const modelMenu: MenuEntry[] = cli
    ? [...engineEntries, { section: 'Model' }, ...cliEntries()]
    : opencode
    ? [...engineEntries, { section: 'Model' }, ...ocEntries()]
    : company
    ? [
        ...engineEntries,
        { section: 'Model' },
        ...coModels.map((m, i) => ({
          key: 'm:' + m.value,
          label: m.displayName,
          hint: m.description,
          checked: meta.model ? meta.model === m.value : i === 0,
          onSelect: () => void api.setModel(meta.id, m.value)
        }))
      ]
    : deepseek
    ? [
        ...engineEntries,
        { section: 'Model' },
        ...dsModels.map((m) => ({ key: 'm:' + m.value, label: m.displayName, hint: m.description, checked: meta.model === m.value, onSelect: () => void api.setModel(meta.id, m.value) })),
        'divider',
        { section: 'Reasoning' },
        ...DEEPSEEK_EFFORTS.map((e) => ({ key: 'e:' + e.value, label: e.label, checked: props.settings.deepseekEffort === e.value, onSelect: () => void props.onSettings({ deepseekEffort: e.value }) }))
      ]
    : [
        ...engineEntries,
        { section: 'Model' },
        ...models.map((m) => ({ key: 'm:' + m.value, label: m.displayName, hint: m.description, checked: meta.model === m.value, onSelect: () => void api.setModel(meta.id, m.value) })),
        'divider',
        { section: 'Effort' },
        ...EFFORTS.map((e) => ({ key: 'e:' + e.value, label: e.label, checked: props.settings.effort === e.value, onSelect: () => void props.onSettings({ effort: e.value }) })),
        'divider',
        ...(can.webSearch && !design
          ? [
              {
                key: 'web-search',
                label: 'Web search',
                hint: props.settings.webSearch === false ? 'Off: no searching or reading web pages' : 'Claude can search and read the web',
                checked: props.settings.webSearch !== false,
                onSelect: () => void props.onSettings({ webSearch: props.settings.webSearch === false })
              }
            ]
          : []),
        { key: 'claude-settings', label: 'More Claude options…', hint: 'Thinking, fallback model, Claude Code version', onSelect: () => props.onOpenSettings('claude') }
      ]

  const attach = async (): Promise<void> => {
    const paths = await api.pickFiles()
    if (paths.length) void addPaths(paths)
  }
  const micButton = can.voice && voiceSupported() && (
    <button
      className={'icon-btn mic-btn' + (voice.state !== 'idle' ? ' on ' + voice.state : '')}
      title={voice.state === 'recording' ? 'Stop and write it out' : voice.state === 'transcribing' ? 'Writing out what you said…' : 'Voice typing: talk, then click again'}
      aria-pressed={voice.state === 'recording'}
      disabled={voice.state === 'transcribing'}
      onClick={() => (voice.state === 'recording' ? voice.stop() : void voice.start())}
    >
      <Icon name={voice.state === 'recording' ? 'stop' : 'mic'} size={phone ? 20 : 17} />
      {voice.state === 'recording' && <span className="small">{Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, '0')}</span>}
      {voice.state === 'transcribing' && <span className="small">Writing…</span>}
    </button>
  )

  const modeMenu: MenuEntry[] = MODES.filter((m) => can.fullAccess || (m.value !== 'auto' && m.value !== 'bypassPermissions')).map((m) => ({
    key: m.value,
    label: m.label,
    hint: m.hint,
    checked: meta.permissionMode === m.value,
    danger: m.value === 'bypassPermissions',
    onSelect: () => setMode(m.value)
  }))

  // Phones: the + in the reply box holds what sits under it on a computer (attach, research, style, model, mode).
  const plusMenu: MenuEntry[] = [
    { key: 'attach', label: 'Attach files or photos', onSelect: () => void attach() },
    ...(can.research && !design ? [{ key: 'research', label: 'Research', hint: 'Many searches, then a cited report', checked: researchOn, onSelect: () => setResearch((r) => !r) }] : []),
    ...(triesOn ? [1, 2, 3, 4].map((n) => ({ key: 'tries' + n, label: n === 1 ? 'One try' : `${n} tries at once`, checked: tries === n, onSelect: () => setTries(n) })) : []),
    'divider',
    { section: 'Response style' },
    { key: 'style-default', label: 'Normal', checked: !currentStyle, onSelect: () => void api.setStyle(meta.id, 'default') },
    ...allStyles(props.settings.customStyles).map((st) => ({ key: 'style-' + st.id, label: st.name, checked: currentStyle?.id === st.id, onSelect: () => void api.setStyle(meta.id, st.id) })),
    'divider',
    ...modelMenu,
    'divider',
    { section: 'Permissions' },
    ...modeMenu
  ]

  return (
    // Like the Claude app: the top bar spans the window, and the artifact panel opens below it, beside the chat.
    <div className={'chat-shell' + (started ? '' : ' empty')}>
      <header className="titlebar">
        {props.headerLeft}
        {design ? (
          <>
            <button className="link-btn crumb no-drag" onClick={props.onOpenDesigns} title="All designs">
              Design
            </button>
            <span className="muted crumb-sep">/</span>
          </>
        ) : props.project && (
          <>
            <button className="link-btn crumb no-drag" onClick={() => props.onOpenProject(props.project!.id)} title={`Open project “${props.project.name}”`}>
              {props.project.name}
            </button>
            <span className="muted crumb-sep">/</span>
          </>
        )}
        {renaming !== null ? (
          <input
            className="input title-edit no-drag"
            autoFocus
            value={renaming}
            onChange={(e) => setRenaming(e.target.value)}
            onBlur={() => {
              if (renaming.trim() && renaming.trim() !== meta.title) props.onRename(renaming.trim())
              setRenaming(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'Escape') setRenaming(null)
            }}
          />
        ) : (
          <Menu
            className="no-drag title-menu"
            title={meta.title}
            trigger={
              <>
                <span className="chat-title">{meta.title}</span>
                {design && <span className="design-kind-tag">{designKind(design.kind).label}</span>}
                <span className="env" title={`Runs on this computer in ${meta.cwd}`}>
                  <Icon name="laptop" size={16} />
                  <span className={'env-dot' + (runtime.init ? ' on' : '')} />
                </span>
                <Icon name="chevronDown" size={15} className="muted" />
              </>
            }
            entries={design ? designMenu : titleMenu}
          />
        )}
        <div className="grow" />
        {!design && <div className="title-actions no-drag">
          {meta.temporary && started ? (
            <span className="temporary-tag" title="This chat isn’t kept, and is deleted when you leave it">
              <Icon name="eyeOff" size={14} /> Temporary
            </span>
          ) : (
            !started &&
            (can.temporaryChat || meta.temporary) &&
            meta.shared === undefined && (
              <button
                className={'icon-btn temporary-btn' + (meta.temporary ? ' on' : '')}
                onClick={() => props.onTemporary(!meta.temporary)}
                title={meta.temporary ? 'Temporary chat is on (click for a normal chat)' : 'Temporary chat: not kept, no memory'}
              >
                <Icon name="eyeOff" size={18} />
              </button>
            )
          )}
          <button
            className={'icon-btn remote-btn phone-hide' + (remoteOn ? ' on' : '')}
            onClick={() => setRemoteOpen(true)}
            title={
              props.remote.status === 'connected'
                ? 'Remote Control is on: work from your phone (click for the link)'
                : 'Remote Control: keep working from your phone or claude.ai/code'
            }
          >
            <Icon name="phone" size={18} />
            {props.remote.status === 'connected' && <span className="remote-dot" />}
          </button>
          <button
            className={'icon-btn phone-hide' + (props.settings.chromeIntegration ? ' on' : '')}
            onClick={() => void props.onSettings({ chromeIntegration: !props.settings.chromeIntegration })}
            title={props.settings.chromeIntegration ? 'Chrome browser is on (click to turn off)' : 'Let Claude use your Chrome browser'}
          >
            <Icon name="globe" size={18} />
          </button>
          {!api.isWeb && !design && codexOn(props.settings, 'appPreview', can) && (
            <button
              className={'icon-btn' + (previewOpen ? ' on' : '')}
              onClick={() => {
                setPreviewOpen(!previewOpen)
                setFilesOpen(false)
                setPanel(null)
              }}
              title="Your running app: open your dev server here and comment on any part of it"
            >
              <Icon name="eye" size={18} />
            </button>
          )}
          {files.length > 0 && (
            <button
              className={'icon-btn files-btn' + (filesOpen ? ' on' : '')}
              onClick={() => {
                setFilesOpen(!filesOpen)
                setPreviewOpen(false)
                setPanel(null)
              }}
              title={`Files changed (${files.length})`}
            >
              <Icon name="edit" size={18} />
              <span className="count-badge">{files.length}</span>
            </button>
          )}
          <button
            className={'icon-btn' + (panel ? ' on' : '')}
            onClick={() => {
              setPanel(panel ? null : { id: null, version: null })
              setFilesOpen(false)
            }}
            title={props.artifacts.length ? `Artifacts (${props.artifacts.length})` : 'Artifacts'}
          >
            <Icon name="file" size={18} />
          </button>
          {git && (
            <Menu
              className="git-menu"
              align="right"
              title={`${git.branch}${git.changed ? ` · ${git.changed} changed file${git.changed === 1 ? '' : 's'}` : ''}`}
              trigger={
                <>
                  <Icon name="branch" size={15} />
                  <span className="pill-label">{git.branch}</span>
                  {git.changed > 0 && <span className="git-count">{git.changed}</span>}
                </>
              }
              entries={gitMenu}
            />
          )}
          <button className="pill-btn" onClick={() => void api.openPath(meta.cwd)} title={`Open ${meta.cwd}`}>
            <Icon name="folder" size={15} />
            <span className="pill-label">{baseName(meta.cwd)}</span>
          </button>
        </div>}
        <div className="wco-space" />
      </header>

      <div className={'chat-row' + (design ? ' design-row' : '')}>
        <div
          className={'chat' + (dragOver ? ' drag' : '')}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            void api.filePaths(Array.from(e.dataTransfer.files)).then((paths) => {
              if (paths.length) void addPaths(paths)
            })
          }}
        >
          {find && (
            <FindBar
              container={listRef}
              initial={find.query}
              refreshKey={history}
              focusKey={find.n}
              onClose={() => {
                setFind(null)
                taRef.current?.focus()
              }}
            />
          )}
          {meta.attempt && otherTries.length > 0 && (
            <div className="tries-bar" role="toolbar" aria-label="Tries at this ask">
              <span className="muted small">Tries</span>
              {(props.attempts ?? []).map((a) => (
                <button
                  key={a.id}
                  className={'tries-chip' + (a.id === meta.id ? ' on' : '')}
                  aria-current={a.id === meta.id || undefined}
                  title={a.cwd}
                  onClick={() => a.id !== meta.id && props.onOpenChat?.(a.id)}
                >
                  {a.attempt?.index ?? '?'}
                </button>
              ))}
              <span className="grow" />
              {props.onKeepAttempt && (
                <button className="btn ghost small" disabled={busy} onClick={() =>
                    confirm(
                      `Keep try ${meta.attempt?.index}? The other ${otherTries.length === 1 ? 'try' : `${otherTries.length} tries`} and their worktrees are deleted. Their branches stay, with anything they committed.`
                    ) && void props.onKeepAttempt!().catch((e) => setSendError(e instanceof Error ? e.message : String(e)))
                  } title="Delete the other tries’ chats and worktrees">
                  Keep this one
                </button>
              )}
            </div>
          )}
          <ImagesContext.Provider value={images}>
            <div
              className="messages"
              ref={listRef}
              onScroll={(e) => {
                const el = e.currentTarget
                const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
                stick.current = bottom
                if (bottom !== atBottom) setAtBottom(bottom)
              }}
            >
              <div className="messages-inner">
                {top.length === 0 &&
                  (design ? (
                    <div className="chat-empty">
                      <Spark size={40} className="welcome-spark" />
                      <h2>What should we design?</h2>
                      <p className="muted small">{designKind(design.kind).hint}. Describe it, and Claude builds it on the canvas.</p>
                    </div>
                  ) : (
                    <div className="chat-empty">
                      <Spark size={phone ? 52 : 40} className="welcome-spark" />
                      <h2 className="greeting">{greeting(props.settings.userName ?? '')}</h2>
                      <p className="muted small phone-hide">
                        Working in <code>{baseName(meta.cwd)}</code> · <code>/</code> commands · <code>@</code> files · <code>Shift+Tab</code> modes
                        {props.settings.computerUse ? ' · computer use on' : ''}
                      </p>
                    </div>
                  ))}
                {segments.map((seg, i) => {
                  if (seg.kind === 'user') {
                    const v = versions.get(seg.message.id)
                    return (
                      <UserMessage
                        key={seg.message.id}
                        message={seg.message}
                        onRewind={busy || olderShown ? undefined : (id) => setRewind({ messageId: id })}
                        onEdit={busy || olderShown ? undefined : (id, text) => void branchFrom(id, text)}
                        version={v && { index: v.index, count: v.count, onPick: (n) => setShownVersion((cur) => ({ ...cur, [v.live]: n })) }}
                      />
                    )
                  }
                  const isLast = i === segments.length - 1
                  const prev = segments[i - 1]
                  const retryFrom = isLast && !busy && !olderShown && prev?.kind === 'user' && prev.message.forkAt ? prev.message : undefined
                  return (
                    <Turn
                      key={seg.key}
                      messages={seg.messages}
                      childrenOf={childrenOf}
                      live={busy && isLast}
                      mode={props.transcript}
                      artifactInfo={artifactInfo}
                      onOpenArtifact={openArtifact}
                      onRetry={retryFrom ? () => void branchFrom(retryFrom.id, retryFrom.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('')) : undefined}
                      footer={busy && isLast && !props.permission ? <Working key={runtime.turnStartedAt ?? 0} since={runtime.turnStartedAt} starting={runtime.status === 'starting'} /> : undefined}
                    />
                  )
                })}
                {busy && !props.permission && segments[segments.length - 1]?.kind !== 'turn' && (
                  <div className="turn">
                    <Working key={runtime.turnStartedAt ?? 0} since={runtime.turnStartedAt} starting={runtime.status === 'starting'} />
                  </div>
                )}
              </div>
            </div>
          </ImagesContext.Provider>
          {lightbox && <Lightbox sessionId={meta.id} images={lightbox.images} index={lightbox.index} onClose={() => setLightbox(null)} />}

          <div className="composer-wrap">
            {sendError && (
              <div className="send-error" role="alert">
                <span>{sendError}</span>
                <button className="icon-btn" onClick={() => setSendError(null)} aria-label="Dismiss">
                  <Icon name="x" size={14} />
                </button>
              </div>
            )}
            {!atBottom && (
              <button className="to-bottom" onClick={scrollToBottom} title="Scroll to bottom">
                <Icon name="arrowDown" size={16} />
              </button>
            )}
            {props.permission && (
              <div className="perm-dock">
                <PermissionDialog key={props.permission.requestId} req={props.permission} onDone={props.onPermissionDone} />
              </div>
            )}
            {notice && (
              <div className="notice error chat-notice" role="alert" onClick={() => setNotice(null)}>
                {notice}
              </div>
            )}
            {liveTodos && <TaskBar todos={liveTodos} />}
            {olderShown && (
              <div className="version-note" role="note">
                <span>You’re looking at an earlier version. A message you send now carries on from here.</span>
                {!busy && (
                  <button className="link-btn" onClick={() => void continueShown()}>
                    Continue from here
                  </button>
                )}
                <button className="link-btn" onClick={() => setShownVersion({})}>
                  Show latest
                </button>
              </div>
            )}
            {meta.temporary && !top.length && (
              <div className="temporary-note" role="note">
                <Icon name="eyeOff" size={15} /> Temporary chat: it isn’t kept in your chats, doesn’t use or change memory, and is deleted when you leave it.
              </div>
            )}
            {queue.length > 0 && (
              <div className="queued" aria-label="Messages waiting">
                {queue.map((q) => (
                  <div key={q.id} className="queued-item">
                    <Icon name="enter" size={13} className="muted" />
                    <span className="queued-text">{q.text.trim() || (q.images ? `${q.images} image${q.images === 1 ? '' : 's'}` : '')}</span>
                    {q.images > 0 && q.text.trim() && <span className="muted small">+{q.images} image{q.images === 1 ? '' : 's'}</span>}
                    <span className="muted small">sends next</span>
                    <button className="icon-btn" title="Don’t send this" onClick={() => void api.unqueue(meta.id, q.id)}>
                      <Icon name="x" size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {meta.shared?.level === 'view' ? (
              <div className="readonly-note" role="note">
                <Icon name="eye" size={15} /> {meta.shared.by} shared this chat with you to read. Only they can send messages in it.
              </div>
            ) : vc ? (
              <VoiceChat
                engine={vc}
                phase={vcPhase}
                who={meta.engine ? engineLabel(meta.engine) : 'Claude'}
                busy={busy}
                reply={vcReply}
                said={vcSaid}
                speaking={vcSpeaking}
                note={vcNote}
                full={phone}
                onClose={endVoiceChat}
              />
            ) : (
            <>
            <div className={'composer mode-' + meta.permissionMode}>
              {cmdMatches.length > 0 && (
                <div className="cmd-popup">
                  {cmdMatches.map((c, i) => (
                    <button
                      key={c.name}
                      className={'cmd' + (i === cmdIndex % cmdMatches.length ? ' active' : '')}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        setText('/' + c.name + ' ')
                      }}
                    >
                      <span className="cmd-name">
                        /{c.name}
                        {c.argumentHint && <span className="muted"> {c.argumentHint}</span>}
                      </span>
                      <span className="cmd-desc">
                        {runtime.init?.skills.includes(c.name) && <span className="tag">skill</span>}
                        {c.description}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {attachments.length > 0 && (
                <div className="attachments">
                  {attachments.map((a, i) => (
                    <div key={i} className="thumb">
                      <img src={`data:${a.mediaType};base64,${a.base64}`} alt={a.name} />
                      <button className="chip-x" onClick={() => setAttachments((x) => x.filter((_, j) => j !== i))}>
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="prompt-row">
                {phone && (
                  <Menu className="ph-plus" direction="up" title="Add and options" trigger={<Icon name="plus" size={20} />} entries={plusMenu} />
                )}
                <textarea
                  ref={taRef}
                  className="composer-input"
                  placeholder={
                    busy ? (phone ? 'Working… (tap ■ to stop)' : canQueue ? 'Claude is working… type your next message (Esc to stop)' : 'Claude is working… (Esc to stop)') : phone && !design ? (top.length ? 'Reply to Photon' : 'Ask Photon') : design ? (top.length ? 'Describe a change' : designKind(design.kind).placeholder) : top.length ? 'Reply' : 'How can I help you today?'
                  }
                  value={text}
                  rows={1}
                  onChange={(e) => {
                    setText(e.target.value)
                    setCmdIndex(0)
                    const el = e.target
                    el.style.height = 'auto'
                    el.style.height = Math.min(el.scrollHeight, 260) + 'px'
                  }}
                  onPaste={async (e) => {
                    const files = Array.from(e.clipboardData.files)
                    if (!files.length) return
                    e.preventDefault()
                    const atts = (await Promise.all(files.map(fileToAttachment))).filter(Boolean) as Attachment[]
                    setAttachments((a) => [...a, ...atts])
                  }}
                  onKeyDown={(e) => {
                    if (cmdMatches.length) {
                      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault()
                        setCmdIndex((i) => i + (e.key === 'ArrowDown' ? 1 : cmdMatches.length - 1))
                        return
                      }
                      if (e.key === 'Tab' && !e.shiftKey) {
                        e.preventDefault()
                        setText('/' + cmdMatches[cmdIndex % cmdMatches.length].name + ' ')
                        return
                      }
                    }
                    if (e.key === 'Tab' && e.shiftKey) {
                      e.preventDefault()
                      const cycle = can.fullAccess ? CYCLE : SAFE_CYCLE
                      const i = cycle.indexOf(meta.permissionMode)
                      setMode(cycle[(i + 1) % cycle.length])
                      return
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      if (busy) return void api.interrupt(meta.id)
                      const now = Date.now()
                      if (now - lastEsc.current < 600 && !text && canRewind) {
                        lastEsc.current = 0
                        setEscHint(false)
                        setRewind({ messageId: null })
                      } else {
                        lastEsc.current = now
                        if (text) setText('')
                        else if (canRewind) {
                          setEscHint(true)
                          setTimeout(() => setEscHint(false), 1200)
                        }
                      }
                    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      const pick = cmdMatches[cmdIndex % (cmdMatches.length || 1)]
                      if (pick && '/' + pick.name !== text.trim()) {
                        setText('/' + pick.name + ' ')
                        return
                      }
                      void send()
                    }
                  }}
                />
                {phone && micButton}
                {busy && canQueue && (text.trim() || attachments.length > 0) && (
                  <button className="send queue" onClick={() => void send()} title="Send when Claude finishes (Enter)">
                    <Icon name="enter" size={18} />
                  </button>
                )}
                {busy ? (
                  <button className="send stop" onClick={() => void api.interrupt(meta.id)} title="Stop (Esc)">
                    <Icon name="stop" size={14} />
                  </button>
                ) : vcOn && !text.trim() && !attachments.length ? (
                  // an empty box: start voice chat, like the Claude app's voice button
                  <button className="send voice-start" onClick={startVoiceChat} title="Voice chat: talk, and hear the reply">
                    <Icon name="waveform" size={18} />
                  </button>
                ) : (
                  <button className="send" disabled={!text.trim() && !attachments.length} onClick={() => void send()} title="Send (Enter)">
                    <Icon name={phone ? 'arrowUp' : 'enter'} size={phone ? 20 : 18} />
                  </button>
                )}
              </div>
            </div>

            <div className="composer-below">
              <button className="icon-btn" title="Attach files or images" onClick={() => void attach()}>
                <Icon name="plus" size={18} />
              </button>
              {!phone && micButton}
              {triesOn && (
                <Menu
                  className={'below-menu tries-menu' + (tries > 1 ? ' on' : '')}
                  direction="up"
                  title="Several tries at once: each runs in its own git worktree, and you keep the best"
                  trigger={
                    <>
                      <Icon name="branch" size={15} />
                      {tries > 1 && <span className="style-name">{tries} tries</span>}
                    </>
                  }
                  entries={[
                    { section: 'Tries at this ask' },
                    ...[1, 2, 3, 4].map((n) => ({
                      key: 'tries' + n,
                      label: n === 1 ? 'One try' : `${n} tries at once`,
                      hint: n === 1 ? 'In this folder' : 'Each in its own worktree',
                      checked: tries === n,
                      onSelect: () => setTries(n)
                    }))
                  ]}
                />
              )}
              {can.research && !design && (
                <button
                  className={'icon-btn research-btn' + (researchOn ? ' on' : '')}
                  title={researchOn ? 'Research mode is on: Claude searches many sources and ends with a cited report. Click to turn off.' : 'Research mode: many searches, then a cited report'}
                  aria-pressed={researchOn}
                  onClick={() => setResearch((r) => !r)}
                >
                  <Icon name="telescope" size={17} />
                  {researchOn && <span className="small">Research</span>}
                </button>
              )}
              <Menu
                className={'below-menu style-menu' + (styleId && styleId !== 'default' ? ' on' : '')}
                direction="up"
                title="Response style"
                trigger={
                  <>
                    <Icon name="edit" size={15} />
                    {currentStyle && <span className="style-name">{currentStyle.name}</span>}
                  </>
                }
                entries={[
                  { section: 'Response style' },
                  { key: 'default', label: 'Normal', hint: 'Claude Code’s usual style', checked: !currentStyle, onSelect: () => void api.setStyle(meta.id, 'default') },
                  ...allStyles(props.settings.customStyles).map((st) => ({
                    key: st.id,
                    label: st.name,
                    hint: st.description,
                    checked: currentStyle?.id === st.id,
                    onSelect: () => void api.setStyle(meta.id, st.id)
                  })),
                  'divider',
                  { key: 'manage', label: 'Create & edit styles…', onSelect: () => props.onOpenSettings('general') }
                ]}
              />
              {runtime.init && <McpButton sessionId={meta.id} servers={runtime.mcp} onOpenSettings={() => props.onOpenSettings('connectors')} />}
              <SessionBillingTag apiKeySource={runtime.init?.apiKeySource} expectKey={props.consoleKey} />
              <div className="grow" />
              <span className="disclaimer">
                {escHint ? 'Press Esc again to rewind' : deepseek ? 'DeepSeek is AI and can make mistakes.' : cli === 'gemini' ? 'Gemini is AI and can make mistakes.' : opencode || cli ? 'AI can make mistakes.' : 'Claude is AI and can make mistakes.'}
              </span>
              <div className="grow" />
              <ContextRing usage={runtime.context} />
              <Menu
                className="below-menu"
                align="right"
                direction="up"
                title={design ? 'Model and effort' : 'Harness, model and effort'}
                searchOver={opencode ? 25 : undefined}
                trigger={
                  <>
                    {(deepseek || opencode || cli) && (
                      <span className="engine-tag" title={`This chat runs on ${engineLabel(meta.engine)}`}>
                        {ENGINES.find((e) => e.value === meta.engine)?.short}
                      </span>
                    )}
                    <span className="model-name">{modelLabel}</span>
                    {effortLabel && <span className="muted">{effortLabel}</span>}
                  </>
                }
                entries={modelMenu}
                footer={
                  rl ? (
                    <span className={rl.status === 'allowed' ? 'muted' : rl.status === 'rejected' ? 'danger-text' : 'warn-text'}>
                      {/* while chats bill the API key, say these are your plan's limits, not API spend */}
                      {props.consoleKey ? 'Subscription ' + (rl.rateLimitType ?? 'usage').replace(/_/g, ' ') : cap((rl.rateLimitType ?? 'usage').replace(/_/g, ' '))}
                      {rl.utilization !== undefined && `: ${Math.round(rl.utilization * (rl.utilization <= 1 ? 100 : 1))}% used`}
                      {rl.resetsAt && ` · resets ${resetLabel(rl.resetsAt)}`}
                    </span>
                  ) : undefined
                }
              />
              <Menu
                className={'below-menu mode-' + meta.permissionMode}
                align="right"
                direction="up"
                title={mode.hint + ' (Shift+Tab to cycle)'}
                trigger={<span>{mode.short}</span>}
                entries={modeMenu}
              />
            </div>
            </>
            )}
          </div>

          {choice && (
            <ChoiceDialog
              title={choice.title}
              body={choice.body}
              choices={[
                { value: 'keep', label: 'Keep changes' },
                { value: 'undo', label: 'Undo changes', primary: true }
              ]}
              onChoose={(v) => choice.resolve(v)}
            />
          )}
          {remoteOpen && (
            <Suspense fallback={null}>
              <RemoteDialog cwd={meta.cwd} state={props.remote} settings={props.settings} onSettings={props.onSettings} onClose={() => setRemoteOpen(false)} />
            </Suspense>
          )}
          {askWorktree && (
            <PromptDialog
              title="Work in a new git worktree"
              body={`Claude gets its own branch in a new folder next to ${baseName(git?.root ?? meta.cwd)}, so your checkout isn’t touched. This chat then works there.`}
              placeholder="Branch name, like fix-login"
              initial={'claude/' + meta.id.replace(/[^a-z0-9]/gi, '').slice(0, 6).toLowerCase()}
              submitLabel="Create worktree"
              onCancel={() => setAskWorktree(false)}
              onSubmit={async (name) => {
                props.onMeta(await api.createWorktree(meta.id, name))
                setAskWorktree(false)
                return null
              }}
            />
          )}
          {rewind && (
            <RewindDialog
              sessionId={meta.id}
              history={history}
              messageId={rewind.messageId}
              onClose={() => {
                setRewind(null)
                taRef.current?.focus()
              }}
              onRestored={(t) => {
                setRewind(null)
                if (t !== undefined) setText(t)
                taRef.current?.focus()
              }}
            />
          )}
        </div>
        {design && (
          <Suspense fallback={null}>
          <DesignCanvas
            sessionId={meta.id}
            design={design}
            artifacts={props.artifacts}
            state={designShown}
            onState={setDesignShown}
            busy={busy}
            writing={writing}
            pending={pendingFrames}
            onSend={(text) => {
              stick.current = true
              void api.send({ sessionId: meta.id, text, attachments: [] })
            }}
            onFix={fixArtifact}
            onHandoff={props.onHandoff}
          />
          </Suspense>
        )}
        {panel && !design && (
          <ArtifactPanel sessionId={meta.id} artifacts={props.artifacts} state={panel} onState={setPanel} onClose={() => setPanel(null)} busy={busy} onFix={fixArtifact} />
        )}
        {previewOpen && !filesOpen && !panel && !design && !api.isWeb && (
          <AppPreviewPanel
            chatId={meta.id}
            onClose={() => setPreviewOpen(false)}
            onNote={(n) => {
              setText((cur) => (cur.trim() ? cur.replace(/\s*$/, '\n\n') + n : n))
              taRef.current?.focus()
            }}
          />
        )}
        {filesOpen && !panel && !design && (
          <FilesPanel files={files} cwd={meta.cwd} canUndo={canRewind && !busy} onUndo={() => setRewind({ messageId: null })}
            onClose={() => setFilesOpen(false)}
            onReview={codexOn(props.settings, 'codeReview', can) && !busy && !design ? () => void sendPrompt(REVIEW_PROMPT) : undefined}
          />
        )}
      </div>
    </div>
  )
}

