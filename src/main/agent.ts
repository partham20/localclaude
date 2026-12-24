// Runs Claude Code sessions through the Agent SDK and translates its message
// stream into UI events. One long-lived streaming query per open chat.
import type { HookInput, HookJSONOutput, Options, PermissionResult, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { skillOverrides } from './extensions'
import { withMcpAuth } from './mcpAuth'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename } from 'node:path'
import { applyEvent, toolResultToText } from '../shared/reducer'
import type {
  AgentEvent,
  AppSettings,
  Artifact,
  ChatMessage,
  ChatSearchHit,
  ContentPart,
  DesignInfo,
  DiffHunk,
  ImageRef,
  McpServerEntry,
  McpStatus,
  MemoryItem,
  ModelOption,
  PlanUsage,
  Project,
  ResponseStyle,
  PermissionDecision,
  PermissionModeUI,
  RewindPreview,
  RewindRequest,
  ChatBranch,
  AttemptInfo,
  SendPayload,
  SessionMeta,
  Engine,
  NewChatOptions,
  QueuedMessage,
  ChatActivity,
  ChatState,
  Effort,
  FileMatch,
  PermissionRequest
} from '../shared/types'
import { agentEnv, resolveClaudeBinary } from './claude'
import { ARTIFACT_TOOLS, createArtifactServer } from './artifacts'
import { CHAT_TOOLS, ChatIndex, createChatsServer } from './chatSearch'
import { createComputerServer } from './computer'
import { SCREEN_AGENT, designPrompt } from './design'
import { referencedImages, resultImages, storeImage } from './images'
import { KNOWLEDGE_TOOLS, NOTE_TOOL, createKnowledgeServer, type KnowledgeIndex, type KnowledgeService } from './knowledge'
import { activeVault } from './obsidian'
import { query } from './sdk'
import { importedContext } from './exporter'
import { PROJECT_KNOWLEDGE_LIMIT_CHARS } from './limits'
import { removeTranscript, transcriptExists } from './transcripts'
import { copyTranscriptToPerson, homePathFor, insideDir, personTranscriptExists, removePersonTranscript, runAsForChat, spawnAs, type RunAs } from './runAs'
import { fetchUsage } from './usage'
import { turnUsage, type UsageBase } from './turnUsage'
import { resolveStyle } from '../shared/styles'
import { researchPrompt } from '../shared/research'
import { log } from './log'
import { TaskList } from './tasks'
import { searchFiles } from './fileSearch'
import { isGroupId } from '../shared/vscode'
import { MEMORY_TOOLS, createMemoryServer, memoryPrompt } from './memory'
import type { SecureStore } from './store'
import { DeepSeekSession } from './deepseek'
import { OpenCodeSession } from './opencode'
import { CompanySession } from './company'
import { CliEngineSession } from './cliEngines'
import type { CliEngineId } from '../shared/cliEngines'
import { engineLabel } from '../shared/deepseek'
import { continueEarlier, keepEarlier } from './earlier'
import { codexOn } from '../shared/codex'
import { FOLLOWUP_TOOLS, createFollowupServer } from './followups'
import type { FollowUp } from './schedules'
import type { Schedule } from '../shared/schedules'
export { keepEarlier, MAX_EARLIER } from './earlier'
import type { ChatPatch } from '../shared/api'
import { checkToolUse, ruleLabel, type GuardContext, type GuardHit } from './guard'

/** forkAt value for a chat's first message: rewinding there starts a fresh transcript. */
const FORK_START = 'start'
/**
 * How long the command guard waits for your answer. Claude Code lets a tool call through when a hook
 * runs out of time, so the guard says no itself a little before that.
 */
const GUARD_HOOK_TIMEOUT_S = 10 * 60
const GUARD_ANSWER_MS = (GUARD_HOOK_TIMEOUT_S - 30) * 1000

/** Titles a chat has until its first message names it. */
const NEW_TITLES = new Set(['New chat', 'New design'])
/** Settings → Claude → Web search off: the tools Claude Code reaches the web with */
const WEB_TOOLS = ['WebSearch', 'WebFetch']
export const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** Push-based async iterable used as the streaming prompt for query(). */
class AsyncQueue<T> implements AsyncIterable<T> {
  private items: T[] = []
  private waiters: ((r: IteratorResult<T>) => void)[] = []
  private closed = false
  push(item: T): void {
    const w = this.waiters.shift()
    if (w) w({ value: item, done: false })
    else this.items.push(item)
  }
  close(): void {
    this.closed = true
    for (const w of this.waiters.splice(0)) w({ value: undefined as never, done: true })
  }
  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift() as T, done: false })
        if (this.closed) return Promise.resolve({ value: undefined as never, done: true })
        return new Promise((r) => this.waiters.push(r))
      }
    }
  }
}

interface PendingPermission {
  resolve: (r: PermissionResult) => void
  toolName: string
  input: Record<string, unknown>
  suggestions?: unknown[]
  /** a command guard question: your answer goes here instead of to Claude Code */
  guard?: (d: PermissionDecision) => void
}

type Emit = (e: AgentEvent) => void

/** Things a session needs from outside, swappable in tests. */
/** Browser version: whose chat this is, so it gets that person's memory, name and chats. */
export interface PersonalContext {
  /** their own global memory, in place of the shared one */
  memory: { get(): MemoryItem[]; set(items: MemoryItem[]): void }
  /** their own settings over the shared ones (name, default model…) */
  settings: Partial<AppSettings>
  /** chats Claude may search and read for them */
  canSee: (chatId: string) => boolean
  /** what the chat's settings depend on (the features on for whoever sends): a change restarts Claude Code before the next message */
  accessKey?: string
  /** connectors are off: leave out the MCP servers from Claude Code's own settings and plugins too */
  strictMcp?: boolean
  /**
   * the chat owner's own connectors and skills (Admin → Features → their own skills, plugins and connectors),
   * only when they sent the message: never with the server's connector sign-ins
   */
  own?: { mcpServers: Record<string, McpServerEntry>; plugins: { type: 'local'; path: string }[] }
}

export interface SessionDeps {
  /** whether Claude Code still has a session's transcript (it deletes them after 30 days by default) */
  transcriptExists: (sdkSessionId: string, cwd: string) => boolean
  /** a short title for a new chat from its first exchange, or null */
  titleFor?: (firstUser: string, firstReply: string) => Promise<string | null>
  /** full-text index of all chats (for Claude's chat search tool) */
  chatIndex?: ChatIndex
  /** searchable knowledge: big project files, linked folders, the Obsidian vault */
  knowledge?: KnowledgeService
  /** browser version: the person a chat belongs to (null: the shared, single-user setup) */
  personal?: (sessionId: string) => PersonalContext | null
  /** follow-ups Claude schedules in a chat (Settings → Coding agent → Follow-ups) */
  followUps?: { schedule: (chatId: string, f: FollowUp) => Schedule; list: (chatId: string) => Schedule[] }
}

class AgentSession {
  history: ChatMessage[]
  private q?: Query
  private queue?: AsyncQueue<SDKUserMessage>
  private abort?: AbortController
  running = false
  /** the history last saved by flush() */
  private flushed?: ChatMessage[]
  private interrupted = false
  private startedWithBypass = false
  private restartAfterTurn = false
  /** the features the running Claude Code process was started with (browser version) */
  private startedKey?: string
  /** scope (parent tool id or 'main') -> streaming chat message id */
  private streaming = new Map<string, string>()
  private pending = new Map<string, PendingPermission>()
  /** tool calls the command guard asked about and you allowed: Claude Code doesn't ask about them again */
  private guardApproved = new Set<string>()
  /** guard checks you allowed for the rest of this chat ("Allow for this chat") */
  private guardAllowedRules = new Set<string>()
  private saveTimer?: NodeJS.Timeout
  private disposed = false
  /** UUID of the latest top-level transcript entry seen in this turn */
  private lastEntry?: string
  /** whether this turn showed anything (assistant text, tools or command output) */
  private turnHadOutput = false
  private titleAttempts = 0
  /** Claude Code's running usage totals at the last reply of this process (undefined: not known) */
  private usageBase?: UsageBase
  /** subagents and background commands of this chat's Claude Code */
  readonly tasks = new TaskList()
  /** the running process gives a likely next message after each reply */
  private suggesting = false
  /** earlier versions removed by a retry or edit: the next message you send keeps them */
  private keptEarlier?: ChatMessage[][]

  constructor(
    public meta: SessionMeta,
    private store: SecureStore,
    private emitRaw: Emit,
    private settings: () => AppSettings,
    private onModels: (models: ModelOption[]) => void,
    private deps: SessionDeps
  ) {
    this.history = store.loadHistory(meta.id)
    // images left behind by rewinds and edits
    if (this.history.length) store.pruneImages(meta.id, new Set(referencedImages(this.history).map((r) => r.id)))
  }

  private emit(e: AgentEvent): void {
    this.history = applyEvent(this.history, e)
    this.emitRaw(e)
    if (e.type === 'turn-done' || e.type === 'message-final' || e.type === 'message-start' || e.type === 'error') this.scheduleSave()
  }

  private scheduleSave(): void {
    if (this.disposed) return
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      // done: flush() has nothing waiting now (chat sync calls it often)
      this.saveTimer = undefined
      this.flushed = this.history
      this.store.saveHistory(this.meta.id, this.history)
    }, 400)
  }

  /** The manager let go of this chat (deleted, switched harness, replaced by sync): late writes would bring it back. */
  dispose(): void {
    this.disposed = true
    this.shutdown()
  }

  private touchMeta(patch: Partial<SessionMeta>): void {
    if (this.disposed) return
    this.meta = { ...this.meta, ...patch, updatedAt: Date.now() }
    this.store.upsertSession(this.meta)
    this.emitRaw({ type: 'meta', meta: this.meta })
  }

  private setStatus(status: 'idle' | 'running' | 'starting'): void {
    this.running = status !== 'idle'
    this.emitRaw({ type: 'status', sessionId: this.meta.id, status })
  }

  // ---------------------------------------------------------------- lifecycle
  /**
   * The knowledge tools, when there's something to search: project files too big to send in full,
   * folders linked to the project, or the Obsidian vault (and its notes folder, if Claude may write).
   */
  private knowledgeSetup(project: Project | undefined): { server: ReturnType<typeof createKnowledgeServer>; tools: string[]; vault?: VaultPrompt } | null {
    const k = this.deps.knowledge
    if (!k) return null
    const s = this.settings()
    // switched off in settings: the vault isn't searched or written to
    const vault = activeVault(s) ?? ''
    const searchVault = !!vault && s.obsidianSearch
    const notes = vault && s.obsidianWrite ? { root: vault, folder: s.obsidianFolder || 'LocalClaude' } : undefined
    const folders = (project?.folders ?? []).filter((f) => existsSync(f))
    const bigProject = !!project && projectKnowledgeChars(project, this.store) > PROJECT_KNOWLEDGE_LIMIT
    if (!bigProject && !folders.length && !searchVault && !notes) return null
    const what = [project?.files.length ? 'the project files' : '', folders.length ? 'the linked folders' : '', searchVault ? 'the Obsidian vault' : ''].filter(Boolean)
    const server = createKnowledgeServer({
      describe: what.length ? `the user's knowledge (${what.join(', ')})` : "the user's notes",
      indexes: async () => {
        const out: KnowledgeIndex[] = []
        if (project?.files.length) out.push(k.project(project.id, project.updatedAt, project.files, () => this.store.loadProjectFiles(project.id)))
        for (const f of folders) out.push((await k.folder(f, `folder ${basename(f)}`)).index)
        if (searchVault) out.push((await k.folder(vault, `Obsidian vault ${basename(vault)}`)).index)
        return out
      },
      notes,
      onNoteSaved: () => k.invalidate(vault),
      // search by meaning, when it's on here and for whoever is chatting (read at each search)
      meaning: k.meaning ? (q) => (this.settings().knowledgeMeaning ? k.queryVector(q) : Promise.resolve(null)) : undefined,
      meaningNote: () => {
        const m = k.meaning?.status()
        return m && m.state === 'indexing' && m.total ? `search by meaning has read ${Math.floor((m.done / m.total) * 100)}% of the passages so far` : undefined
      }
    })
    return {
      server,
      tools: [...KNOWLEDGE_TOOLS, ...(notes ? [NOTE_TOOL] : [])],
      vault: vault && (searchVault || notes) ? { name: basename(vault), search: searchVault, notesFolder: notes ? `${notes.folder}/Notes` : undefined } : undefined
    }
  }

  private buildOptions(): Options {
    const s = this.settings()
    const sources: ('user' | 'project' | 'local')[] = []
    if (s.loadUserSettings) sources.push('user')
    if (s.loadProjectSettings) sources.push('project', 'local')

    // A design only needs Photon's own tools: your MCP servers, Chrome and computer use stay out,
    // so it starts quickly and Claude goes straight to the design.
    const design = !!this.meta.design
    const mcpServers: Options['mcpServers'] = {}
    for (const [name, raw] of Object.entries(design ? {} : s.mcpServers)) {
      if (raw.enabled === false) continue
      // a connector you signed in to gets its token as a header
      const cfg = withMcpAuth(this.store, raw)
      if (cfg.type === 'http' || cfg.type === 'sse') {
        mcpServers[name] = { type: cfg.type, url: cfg.url ?? '', headers: cfg.headers }
      } else if (cfg.command) {
        mcpServers[name] = { type: 'stdio', command: cfg.command, args: cfg.args ?? [], env: cfg.env }
      }
    }
    const personal = this.deps.personal?.(this.meta.id) ?? null
    // the owner's own connectors, after the server's (a name the server uses stays the server's)
    if (!design)
      for (const [name, cfg] of Object.entries(personal?.own?.mcpServers ?? {})) {
        if (cfg.enabled === false || mcpServers[name] || s.mcpServers[name]) continue
        if (cfg.type === 'http' || cfg.type === 'sse') mcpServers[name] = { type: cfg.type, url: cfg.url ?? '', headers: cfg.headers }
        // a program of theirs only runs as their own Linux user
        else if (cfg.command && runAsForChat(this.meta.id)) mcpServers[name] = { type: 'stdio', command: cfg.command, args: cfg.args ?? [], env: cfg.env }
      }
    // A fresh in-process server per query: an MCP server instance serves one connection.
    if (s.computerUse && !design && !process.env.LOCALCLAUDE_SERVER) mcpServers['computer-use'] = createComputerServer()
    const project = this.meta.projectId ? this.store.getProject(this.meta.projectId) : undefined
    // a design is an artifact, so designs have the tool even when artifacts are off for chats
    const artifacts = s.artifacts || design
    if (artifacts)
      mcpServers['artifacts'] = createArtifactServer({
        sessionId: this.meta.id,
        store: this.store,
        onChange: (artifact, count) => {
          this.emitRaw({ type: 'artifact', sessionId: this.meta.id, artifact })
          if (count !== this.meta.artifactCount) this.touchMeta({ artifactCount: count })
        }
      })
    const globalMemory = (): MemoryItem[] => (personal ? personal.memory.get() : this.store.getGlobalMemory())
    if (s.memory)
      mcpServers['memory'] = createMemoryServer({
        // someone's own chat remembers into their own memory
        store: personal
          ? { getGlobalMemory: () => personal.memory.get(), setGlobalMemory: (items) => personal.memory.set(items), getProject: (id) => this.store.getProject(id), upsertProject: (p) => this.store.upsertProject(p) }
          : this.store,
        sessionId: this.meta.id,
        projectId: project?.id,
        onChange: (projectId) => {
          const p = projectId ? this.store.getProject(projectId) : undefined
          if (p) this.emitRaw({ type: 'project', project: p })
          else this.emitRaw({ type: 'global-memory', items: globalMemory(), sessionId: this.meta.id })
        }
      })
    if (s.chatSearch && this.deps.chatIndex)
      mcpServers['chats'] = createChatsServer({ index: this.deps.chatIndex, store: this.store, sessionId: this.meta.id, projectId: project?.id, canSee: personal?.canSee })
    // Claude schedules its own follow-ups in this chat: a scheduled task you can see and cancel
    const followUps = this.deps.followUps && codexOn(s, 'followUps') && !design && !this.meta.temporary
    if (followUps) {
      const f = this.deps.followUps!
      mcpServers['followups'] = createFollowupServer({ schedule: (x) => f.schedule(this.meta.id, x), list: () => f.list(this.meta.id) })
    }
    // These only read or write Photon's own storage, so they never need a prompt.
    const autoAllowed = [...(artifacts ? ARTIFACT_TOOLS : []), ...(s.memory ? MEMORY_TOOLS : []), ...(s.chatSearch && this.deps.chatIndex ? CHAT_TOOLS : []), ...(followUps ? FOLLOWUP_TOOLS : [])]
    const kb = this.knowledgeSetup(project)
    if (kb) {
      mcpServers['knowledge'] = kb.server
      autoAllowed.push(...kb.tools)
    }

    // the project's folders are open to every chat in it, also chats that started before it had them
    const projectDirs = project ? [project.cwd, ...(project.dirs ?? [])].filter((d): d is string => !!d) : []
    // separate Linux users: Claude Code runs as the chat's person, who can only reach their own folder
    const runAs = runAsForChat(this.meta.id)
    const dirs = [...new Set([...this.meta.additionalDirs, ...projectDirs])].filter((d) => d !== this.meta.cwd && (runAs ? insideDir(d, runAs.home) : existsSync(d)))

    this.abort = new AbortController()
    this.startedWithBypass = this.meta.permissionMode === 'bypassPermissions'
    return {
      cwd: this.meta.cwd,
      additionalDirectories: dirs,
      model: this.meta.model || s.defaultModel || undefined,
      permissionMode: this.meta.permissionMode,
      // Only passed when you pick "Full access" (Claude Code refuses this flag when running as root).
      allowDangerouslySkipPermissions: this.meta.permissionMode === 'bypassPermissions' || undefined,
      includePartialMessages: true,
      forwardSubagentText: true,
      canUseTool: (toolName, input, opts) => this.canUseTool(toolName, input, opts),
      // The command guard runs before every tool call in every permission mode (Full access too).
      // It reads Settings → Safety on each call, so switching it off or on applies at once.
      hooks: {
        PreToolUse: [{ hooks: [(input, toolUseID, o) => this.guardHook(input, toolUseID, o.signal)], timeout: GUARD_HOOK_TIMEOUT_S }]
      },
      // A design's frames are written by subagents at the same time. They run in the foreground,
      // so the turn lasts until every frame is done (Claude Code would otherwise end the turn and
      // let them finish in the background).
      env: design
        ? { ...agentEnv(s.chatBilling !== 'subscription'), CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: '8' }
        : agentEnv(s.chatBilling !== 'subscription'),
      agents: design ? { 'design-screen': SCREEN_AGENT } : undefined,
      pathToClaudeCodeExecutable: resolveClaudeBinary(),
      spawnClaudeCodeProcess: runAs ? (o) => spawnAs(runAs, o.command, o.args, { cwd: o.cwd, env: o.env, signal: o.signal }) : undefined,
      settingSources: sources,
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        append: systemAppend(
          [
            s.userName?.trim() ? `The user's name is ${s.userName.trim()}.` : '',
            s.appendSystemPrompt,
            codexOn(s, 'agentsMd') && !design ? agentsMdPrompt(this.meta.cwd) : ''
          ]
            .filter(Boolean)
            .join('\n\n'),
          project,
          this.store,
          s.memory ? { global: globalMemory() } : null,
          resolveStyle(this.meta.style, s.defaultStyle, s.customStyles),
          kb?.vault,
          this.meta.design ? designPrompt(this.meta.design, this.meta.cwd) : undefined
        )
      },
      allowedTools: autoAllowed.length ? autoAllowed : undefined,
      // Photon keeps memory and artifacts itself, encrypted on this machine. Claude Code's own
      // auto-memory files and its Artifact tool (which publishes pages to claude.ai) stay off here.
      settings: { autoMemoryEnabled: false, enableArtifact: false, ...(skillOverrides(s) && !design ? { skillOverrides: skillOverrides(s) } : {}) },
      mcpServers,
      // the owner's own skills (a small plugin folder of theirs)
      plugins: !design && personal?.own?.plugins.length ? personal.own.plugins : undefined,
      // designs leave out the MCP servers from your Claude Code settings and plugins too
      strictMcpConfig: design || personal?.strictMcp || undefined,
      extraArgs: s.chromeIntegration && !design ? { chrome: null } : undefined,
      // Settings → Coding agent → Sandbox: shell commands run in the OS sandbox (Seatbelt on macOS,
      // bubblewrap on Linux). Where it can't run, Claude Code carries on without it rather than failing.
      sandbox: codexOn(s, 'sandbox') && !design ? { enabled: true, failIfUnavailable: false } : undefined,
      // this chat's own effort, else your setting
      effort: this.meta.effort || s.effort || undefined,
      promptSuggestions: this.suggesting || undefined,
      // Settings → Claude: thinking off, and a model to fall back on while the chosen one is overloaded
      thinking: s.claudeThinking === 'off' ? { type: 'disabled' } : undefined,
      fallbackModel: s.claudeFallbackModel?.trim() || undefined,
      // web search off: Claude works only from the chat, its files and its tools
      disallowedTools: s.webSearch === false ? WEB_TOOLS : undefined,
      resume: this.meta.sdkSessionId,
      resumeSessionAt: this.meta.sdkSessionId ? this.meta.resumeAt : undefined,
      // a copy of another chat branches off that chat's session, which stays as it is
      forkSession: (this.meta.sdkSessionId && this.meta.fork) || undefined,
      // Back up files before Claude edits them so any user message can be rewound to.
      enableFileCheckpointing: true,
      abortController: this.abort,
      // Claude Code only writes here when something is off: keep it in the log
      stderr: (d) => {
        log('warn', `[claude code] ${d.trim()}`)
        if (process.env.LOCALCLAUDE_DEBUG) console.error('[claude]', d)
      }
    }
  }

  /** Start the Claude Code process. `quiet` starts it for a control request (rewind) without showing "Starting…". */
  private ensureStarted(quiet = false): void {
    if (this.q) return
    this.moveToPersonsFolder()
    this.checkFolder()
    this.startedKey = this.deps.personal?.(this.meta.id)?.accessKey
    this.queue = new AsyncQueue<SDKUserMessage>()
    this.streaming.clear()
    if (!quiet) this.setStatus('starting')
    // A new chat starts its running totals at zero; a resumed one continues from what its transcript
    // saved, which is what we kept at its last reply (unless a rewind moves it back to an earlier point).
    this.usageBase = !this.meta.sdkSessionId ? { models: {} } : this.meta.resumeAt || this.meta.fork ? undefined : this.meta.usageBase
    const q = query({ prompt: this.queue, options: this.buildOptions() })
    this.q = q
    void this.consume(q)
  }

  private async consume(q: Query): Promise<void> {
    try {
      for await (const msg of q) this.handle(msg)
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err)
      // An error result was already shown when its result message arrived; the SDK then throws the same error.
      if (!/abort/i.test(text) && !/returned an error result/i.test(text)) this.emit({ type: 'error', sessionId: this.meta.id, text: friendlyError(text) })
    } finally {
      if (this.q === q) {
        this.q = undefined
        this.queue = undefined
        this.cancelAllPermissions()
        this.endTasks()
        if (this.running) this.emit({ type: 'turn-done', sessionId: this.meta.id, stats: zeroStats(), isError: false })
        this.setStatus('idle')
      }
    }
  }

  /** Write any history still waiting for its debounced save. */
  flush(): void {
    // while a reply streams in, what's in memory is newer than what's saved (its text so far): chat sync
    // reads the saved chat, so it's saved now too (only when it changed since)
    if (!this.saveTimer && !(this.running && this.history !== this.flushed)) return
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    this.flushed = this.history
    this.store.saveHistory(this.meta.id, this.history)
  }

  /** Stop the Claude Code process for this chat (it resumes on the next message). */
  shutdown(): void {
    // consume()'s finally won't see its query any more, so the turn ends here: otherwise the chat stays "running"
    const wasRunning = this.running
    this.queue?.close()
    this.abort?.abort()
    this.q = undefined
    this.queue = undefined
    this.cancelAllPermissions()
    this.endTasks()
    if (wasRunning) {
      this.emit({ type: 'turn-done', sessionId: this.meta.id, stats: zeroStats(), isError: false })
      this.setStatus('idle')
    }
    if (this.saveTimer && !this.disposed) {
      clearTimeout(this.saveTimer)
      this.store.saveHistory(this.meta.id, this.history)
    }
  }

  /** The process is gone, and its subagents and background commands with it. */
  private endTasks(): void {
    if (this.tasks.stopAll() && !this.disposed) this.emitRaw({ type: 'tasks', sessionId: this.meta.id, tasks: this.tasks.list() })
  }

  /** Whether Claude Code still has a transcript of this chat (in its person's own folder with separate Linux users). */
  private hasTranscript(sdkSessionId: string): boolean {
    const r = runAsForChat(this.meta.id)
    return r ? personTranscriptExists(r, sdkSessionId, this.meta.cwd) : this.deps.transcriptExists(sdkSessionId, this.meta.cwd)
  }

  /**
   * Separate Linux users: a chat from before works in a folder its person can't reach. It moves into
   * their own folder (where a folder of theirs was copied, or their home), and Claude Code's transcript
   * of it is copied into their own Claude folder so it carries on where it was.
   */
  /**
   * Claude Code starts in the chat's folder, so it has to be on this computer. A folder from another one (a VS Code
   * window's d:\dev\app sent to a server) would only fail with "native binary failed to launch". On a server the
   * chat moves to the server's own folder for new chats; elsewhere you're told which folder is missing.
   */
  private checkFolder(): void {
    const cwd = this.meta.cwd
    if (!cwd || existsSync(cwd)) return
    const fallback = this.settings().defaultCwd
    if (process.env.LOCALCLAUDE_SERVER && fallback && existsSync(fallback)) {
      log('info', `chat ${this.meta.id}: folder ${cwd} isn't on this server, using ${fallback}`)
      this.touchMeta({ cwd: fallback, additionalDirs: this.meta.additionalDirs.filter((d) => existsSync(d)) })
      return
    }
    throw new Error(missingFolderText(cwd))
  }

  private moveToPersonsFolder(r: RunAs | null = runAsForChat(this.meta.id)): void {
    if (!r) return
    const dirs = this.meta.additionalDirs.map((d) => homePathFor(r, d)).filter((d) => insideDir(d, r.home))
    if (insideDir(this.meta.cwd, r.home) && dirs.length === this.meta.additionalDirs.length) return
    const from = this.meta.cwd
    const to = insideDir(from, r.home) ? from : homePathFor(r, from)
    if (to !== from && this.meta.sdkSessionId) {
      const copied = copyTranscriptToPerson(r, this.meta.sdkSessionId, from, to)
      log('info', `separate Linux users: chat ${this.meta.id} moves from ${from} to ${to}${copied ? '' : ' (no transcript to copy)'}`)
    }
    this.touchMeta({ cwd: to, additionalDirs: [...new Set(dirs)] })
  }

  /**
   * Claude Code deleted this chat's transcript (it keeps them 30 days by default), so it can't resume.
   * Continue the chat the way imported chats do: its earlier messages go to Claude as context once.
   */
  private recoverMissingTranscript(): void {
    const hadMessages = this.history.some((m) => m.role === 'user')
    // file checkpoints went with the transcript, so rewind can't reach these messages any more
    this.history = this.history.map((m) => (m.role === 'user' && (m.uuid || m.forkAt) ? { ...m, uuid: undefined, forkAt: undefined } : m))
    this.touchMeta({ sdkSessionId: undefined, tip: undefined, resumeAt: undefined, fork: undefined, imported: hadMessages || undefined })
    this.emitRaw({ type: 'history-reset', sessionId: this.meta.id, history: this.history })
    this.emit({
      type: 'message-start',
      sessionId: this.meta.id,
      message: {
        id: 'sys-' + randomUUID(),
        role: 'system',
        parts: [{ kind: 'text', text: 'Claude Code had cleaned up this chat’s saved session (it keeps them 30 days by default), so your earlier messages are sent to Claude as context.' }],
        ts: Date.now()
      }
    })
  }

  // ---------------------------------------------------------------- input
  send(p: SendPayload): void {
    // an admin changed what this person may use, or someone else sends now: start again with their tools
    if (this.q && !this.running && this.deps.personal?.(this.meta.id)?.accessKey !== this.startedKey) this.shutdown()
    // suggestions are chosen when Claude Code starts
    if (p.suggest !== undefined && p.suggest !== this.suggesting) {
      this.suggesting = p.suggest
      if (this.q && !this.running && !this.tasks.list().some((t) => t.status === 'running')) this.shutdown()
    }
    if (!this.q) this.moveToPersonsFolder()
    if (!this.q && this.meta.sdkSessionId && !this.hasTranscript(this.meta.sdkSessionId)) this.recoverMissingTranscript()
    const content: SDKUserMessage['message']['content'] = []
    const images: ImageRef[] = []
    const addImage = (ref: ImageRef, base64: string): void => {
      images.push(ref)
      content.push({ type: 'image', source: { type: 'base64', media_type: ref.mediaType as 'image/png', data: base64 } })
    }
    // an edited or retried message sends its images again
    for (const r of p.reuseImages ?? []) {
      const data = this.store.loadImage(this.meta.id, r.id)
      if (data) addImage(r, data.toString('base64'))
    }
    for (const a of p.attachments) {
      const ref = storeImage(this.store, this.meta.id, Buffer.from(a.base64, 'base64'))
      if (ref) addImage(ref, a.base64)
    }
    // research mode: Claude gets the research instructions with your words; the chat shows your words
    if (p.text.trim()) content.push({ type: 'text', text: p.research ? researchPrompt(p.text, this.settings().artifacts) : p.text })
    if (!content.length) return
    // A chat restored from an export has no Claude Code transcript here: send the earlier messages as context once.
    if (this.meta.imported && !this.meta.sdkSessionId && this.history.length) content.unshift({ type: 'text', text: importedContext(this.meta, this.history) })

    const uuid = randomUUID()
    const userMsg: ChatMessage = {
      id: 'u-' + uuid,
      role: 'user',
      parts: [{ kind: 'text', text: p.text }],
      images: images.length || undefined,
      imageRefs: images.length ? images : undefined,
      ts: Date.now(),
      uuid,
      // Unknown for chats that predate rewind support: conversation rewind is then unavailable for this message.
      forkAt: this.meta.tip ?? (this.meta.sdkSessionId ? undefined : FORK_START),
      earlier: this.keptEarlier,
      research: p.research || undefined
    }
    this.keptEarlier = undefined
    this.emit({ type: 'message-start', sessionId: this.meta.id, message: userMsg })
    if (NEW_TITLES.has(this.meta.title) && p.text.trim()) {
      this.touchMeta({ title: p.text.trim().replace(/\s+/g, ' ').slice(0, 60) })
    } else this.touchMeta({})

    this.ensureStarted()
    this.setStatus('running')
    this.queue!.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, uuid: uuid as `${string}-${string}-${string}-${string}-${string}` })
  }

  async interrupt(): Promise<void> {
    if (!this.running) return
    this.interrupted = true
    this.cancelAllPermissions()
    try {
      await this.q?.interrupt()
    } catch {
      /* ignore */
    }
  }

  async setPermissionMode(mode: PermissionModeUI): Promise<void> {
    this.touchMeta({ permissionMode: mode })
    if (this.q && (mode === 'bypassPermissions') !== this.startedWithBypass) {
      // Full access is a start-up flag: restart the Claude Code process (the chat resumes).
      if (this.running) this.restartAfterTurn = true
      else this.shutdown()
      return
    }
    try {
      await this.q?.setPermissionMode(mode)
    } catch {
      /* applied on next start */
    }
  }

  async setModel(model: string): Promise<void> {
    this.touchMeta({ model })
    try {
      await this.q?.setModel(model || undefined)
    } catch {
      /* applied on next start */
    }
  }

  /** How hard Claude thinks in this chat ('' = your setting). Applies at once, also while it's replying. */
  async setEffort(effort: '' | Effort): Promise<void> {
    this.touchMeta({ effort: effort || undefined })
    try {
      await this.q?.applyFlagSettings({ effortLevel: effort || this.settings().effort || null })
    } catch {
      // not taken live: a restart picks it up
      this.restartSoon()
    }
  }

  /** Move what's running in the foreground to the background, so the reply goes on (one tool call, or all). */
  async background(toolUseId?: string): Promise<boolean> {
    if (!this.q || !this.running) return false
    return this.q.backgroundTasks(toolUseId)
  }

  async stopTask(taskId: string): Promise<void> {
    if (this.tasks.list().some((t) => t.id === taskId && t.status === 'running')) await this.q?.stopTask(taskId)
  }

  setAdditionalDirs(dirs: string[]): void {
    this.touchMeta({ additionalDirs: dirs })
    // Directories are a start-up option: restart; the conversation resumes on next send.
    if (this.q && !this.running) this.shutdown()
  }

  /** Restart so changed settings (MCP servers, Chrome, effort…) apply. */
  restartIfIdle(): void {
    if (this.q && !this.running) this.shutdown()
  }

  /** Restart now if idle, or when the current turn ends, so a change that must reach every chat (what it bills) applies. */
  restartSoon(): void {
    if (!this.q) return
    if (this.running) this.restartAfterTurn = true
    else this.shutdown()
  }

  /** Change this chat's response style (part of the system prompt, so Claude Code restarts when idle). */
  setStyle(style: string): void {
    this.touchMeta({ style })
    if (!this.q) return
    if (this.running) this.restartAfterTurn = true
    else this.shutdown()
  }

  /** After the first exchange, swap the first-message title for a short AI-written one (the Claude app does this). */
  private maybeNameChat(): void {
    if (this.meta.titleSource !== 'auto' || !this.deps.titleFor || this.titleAttempts >= 2) return
    const firstUser = this.history.find((m) => m.role === 'user')
    const firstReply = this.history.find((m) => m.role === 'assistant' && !m.parentToolUseId && m.parts.some((p) => p.kind === 'text' && p.text.trim()))
    const userText = firstUser?.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('').trim() ?? ''
    if (!userText || userText.startsWith('/') || !firstReply) return
    this.titleAttempts++
    const replyText = firstReply.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('')
    void this.deps
      .titleFor(userText, replyText)
      .then((title) => {
        // you may have renamed it meanwhile
        if (title && this.meta.titleSource === 'auto') this.touchMeta({ title, titleSource: 'ai' })
      })
      .catch(() => {})
  }

  hasProcess(): boolean {
    return !!this.q
  }

  /** Plan usage, read through this chat's running Claude Code process. */
  usageRaw(): ReturnType<Query['usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET']> {
    return this.q!.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })
  }

  // ---------------------------------------------------------------- context, commands, MCP
  private refreshContext(): void {
    this.q
      ?.getContextUsage()
      .then((u) =>
        this.emitRaw({
          type: 'context',
          sessionId: this.meta.id,
          usage: {
            percentage: u.percentage,
            totalTokens: u.totalTokens,
            maxTokens: u.maxTokens,
            categories: u.categories.map((c) => ({ name: c.name, tokens: c.tokens, color: c.color, kind: c.kind }))
          }
        })
      )
      .catch(() => {})
  }

  private refreshCommands(): void {
    this.q
      ?.supportedCommands()
      .then((cmds) => this.emitCommands(cmds))
      .catch(() => {})
  }

  private emitCommands(cmds: { name: string; description: string; argumentHint: string }[]): void {
    this.emitRaw({
      type: 'commands',
      sessionId: this.meta.id,
      commands: cmds.map((c) => ({ name: c.name, description: c.description ?? '', argumentHint: c.argumentHint ?? '' }))
    })
  }

  refreshMcp(): void {
    this.q
      ?.mcpServerStatus()
      .then((list) =>
        this.emitRaw({
          type: 'mcp-status',
          sessionId: this.meta.id,
          servers: list.map(
            (m): McpStatus => ({
              name: m.name,
              status: m.status,
              error: m.error,
              toolCount: (m as { tools?: unknown[] }).tools?.length
            })
          )
        })
      )
      .catch(() => {})
  }

  async toggleMcp(name: string, enabled: boolean): Promise<void> {
    await this.q?.toggleMcpServer(name, enabled)
    this.refreshMcp()
  }

  async reconnectMcp(name: string): Promise<void> {
    try {
      await this.q?.reconnectMcpServer(name)
    } finally {
      this.refreshMcp()
    }
  }

  // ---------------------------------------------------------------- rewind
  private userMessage(messageId: string): { idx: number; msg: ChatMessage } | undefined {
    const idx = this.history.findIndex((m) => m.id === messageId && m.role === 'user')
    return idx >= 0 ? { idx, msg: this.history[idx] } : undefined
  }

  /** What restoring files to before this message would change (nothing is modified). */
  async rewindPreview(messageId: string): Promise<RewindPreview> {
    const found = this.userMessage(messageId)
    if (!found?.msg.uuid) return { canRewind: false, error: 'This message was sent before checkpoints were turned on.' }
    if (this.running) return { canRewind: false, error: 'Wait for Claude to finish, or stop it first.' }
    try {
      this.ensureStarted(true)
      const r = await this.q!.rewindFiles(found.msg.uuid, { dryRun: true })
      return { canRewind: r.canRewind, error: r.error, filesChanged: r.filesChanged, insertions: r.insertions, deletions: r.deletions }
    } catch (e) {
      return { canRewind: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  /**
   * Rewind to just before a user message: restore files Claude changed since then,
   * drop the conversation from that message on, or both. Returns the message text
   * so the composer can offer it again, like Claude Code's /rewind.
   */
  async rewind(req: RewindRequest): Promise<{ ok: boolean; error?: string; text?: string; filesChanged?: number }> {
    const found = this.userMessage(req.messageId)
    if (!found) return { ok: false, error: 'Message not found.' }
    if (this.running) return { ok: false, error: 'Wait for Claude to finish, or stop it first.' }
    const { idx, msg } = found
    const text = msg.parts.map((p) => (p.kind === 'text' ? p.text : '')).join('')
    let filesChanged: number | undefined

    if (req.code) {
      if (!msg.uuid) return { ok: false, error: 'This message was sent before checkpoints were turned on.' }
      try {
        this.ensureStarted(true)
        // A real rewind doesn't list the files it restored, so count them with a dry run first.
        const preview = await this.q!.rewindFiles(msg.uuid, { dryRun: true })
        const r = await this.q!.rewindFiles(msg.uuid)
        if (!r.canRewind) return { ok: false, error: r.error ?? 'There are no file changes to restore.' }
        filesChanged = r.filesChanged?.length || preview.filesChanged?.length || 0
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }

    if (req.conversation) {
      if (!msg.forkAt) return { ok: false, error: 'This chat started before conversation rewind was available, so only code can be restored.' }
      this.shutdown()
      // retry and edit keep what they replace, as earlier versions of the next message
      this.keptEarlier = req.keep ? keepEarlier(this.history.slice(idx), this.branchHere()) : undefined
      this.history = this.history.slice(0, idx)
      this.store.saveHistory(this.meta.id, this.history)
      if (msg.forkAt === FORK_START) this.touchMeta({ sdkSessionId: undefined, resumeAt: undefined, tip: undefined })
      else this.touchMeta({ resumeAt: msg.forkAt, tip: msg.forkAt })
      this.emitRaw({ type: 'history-reset', sessionId: this.meta.id, history: this.history })
    } else if (req.code) {
      this.emit({
        type: 'message-start',
        sessionId: this.meta.id,
        message: {
          id: 'sys-' + randomUUID(),
          role: 'system',
          parts: [{ kind: 'text', text: `Restored ${filesChanged} file${filesChanged === 1 ? '' : 's'} to before "${text.trim().slice(0, 60)}"` }],
          ts: Date.now()
        }
      })
      this.scheduleSave()
    }
    return { ok: true, text, filesChanged }
  }

  /** Where the conversation is now in Claude Code's transcript (a version kept on edit can carry on from here). */
  private branchHere(): ChatBranch | undefined {
    return this.meta.sdkSessionId && this.meta.tip ? { session: this.meta.sdkSessionId, at: this.meta.tip } : undefined
  }

  /**
   * Carry on from an earlier version of one of your messages (kept when you edited or retried it): that
   * version becomes the chat again, Claude Code resumes from where it ended, and what it replaces is kept
   * as a version. Files aren't changed. A version from before this was possible goes to Claude as context.
   */
  continueVersion(messageId: string, index: number): { ok: boolean; error?: string } {
    if (this.running) return { ok: false, error: 'Wait for Claude to finish, or stop it first.' }
    const r = continueEarlier(this.history, messageId, index, this.branchHere())
    if (!r) return { ok: false, error: 'That version isn’t there any more.' }
    this.shutdown()
    this.keptEarlier = undefined
    this.history = r.history
    if (r.branch?.session && r.branch.at && this.hasTranscript(r.branch.session)) {
      this.touchMeta({ sdkSessionId: r.branch.session, resumeAt: r.branch.at, tip: r.branch.at, imported: undefined })
    } else {
      // nowhere to resume from: the messages go to Claude as context once, and can't be rewound into
      this.history = this.history.map((m) => (m.role === 'user' && (m.uuid || m.forkAt) ? { ...m, uuid: undefined, forkAt: undefined } : m))
      this.touchMeta({ sdkSessionId: undefined, resumeAt: undefined, tip: undefined, imported: this.history.some((m) => m.role === 'user') || undefined })
    }
    this.store.saveHistory(this.meta.id, this.history)
    this.emitRaw({ type: 'history-reset', sessionId: this.meta.id, history: this.history })
    return { ok: true }
  }

  // ---------------------------------------------------------------- command guard
  private guardContext(cwd: string): GuardContext {
    const project = this.meta.projectId ? this.store.getProject(this.meta.projectId) : undefined
    const projectDirs = project ? [project.cwd, ...(project.dirs ?? [])].filter((d): d is string => !!d) : []
    return { cwd: cwd || this.meta.cwd, dirs: [this.meta.cwd, ...this.meta.additionalDirs, ...projectDirs], home: homedir(), tmp: tmpdir(), platform: process.platform }
  }

  /** PreToolUse hook: stop risky tool calls (Settings → Safety). Never throws: anything unexpected says no. */
  private async guardHook(input: HookInput, toolUseID: string | undefined, signal: AbortSignal): Promise<HookJSONOutput> {
    if (input.hook_event_name !== 'PreToolUse') return {}
    const deny = (reason: string): HookJSONOutput => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } })
    try {
      const s = this.settings()
      if (s.commandGuard === 'off') return {}
      const toolInput = (input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {}) as Record<string, unknown>
      const hit = checkToolUse(input.tool_name, toolInput, this.guardContext(input.cwd), s)
      if (!hit || this.guardAllowedRules.has(hit.rule)) return {}
      log('info', `[guard] ${s.commandGuard === 'block' ? 'blocked' : 'asking about'} ${input.tool_name} (${hit.rule})`)
      if (s.commandGuard === 'block')
        return deny(`Photon's command guard blocked this: ${hit.reason} The user can allow it in Settings → Safety. Don't try to get around the block another way; tell the user what you wanted to do.`)
      const answer = await this.askGuard(input.tool_name, toolInput, hit, signal)
      if (answer.behavior === 'allow') {
        // Claude Code still applies the chat's own mode (plan mode, deny rules); it just won't ask you twice
        this.guardApproved.add(toolUseID ?? input.tool_use_id)
        if (answer.always) this.guardAllowedRules.add(hit.rule)
        return {}
      }
      return deny(answer.message?.trim() || `The user said no (Photon's command guard: ${hit.reason}).`)
    } catch (e) {
      log('warn', `[guard] ${e instanceof Error ? e.message : String(e)}`)
      return deny('Photon’s command guard couldn’t check this tool call, so it was stopped.')
    }
  }

  /** Ask you about a tool call the guard stopped, with the same card as Claude Code's own questions. */
  private askGuard(toolName: string, input: Record<string, unknown>, hit: GuardHit, signal: AbortSignal): Promise<PermissionDecision> {
    const requestId = randomUUID()
    return new Promise<PermissionDecision>((resolve) => {
      const finish = (d: PermissionDecision): void => {
        clearTimeout(timer)
        if (this.pending.delete(requestId)) this.emitRaw({ type: 'permission-cancel', requestId })
        resolve(d)
      }
      const timer = setTimeout(() => finish({ behavior: 'deny', message: 'The user didn’t answer Photon’s command guard in time, so this was stopped.' }), GUARD_ANSWER_MS)
      signal.addEventListener('abort', () => finish({ behavior: 'deny', message: 'Cancelled' }))
      this.pending.set(requestId, {
        toolName,
        input,
        guard: (d) => {
          clearTimeout(timer)
          resolve(d)
        },
        resolve: (r) => {
          // cancelled with the rest (stop, shutdown)
          clearTimeout(timer)
          resolve(r.behavior === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: r.message })
        }
      })
      this.emitRaw({
        type: 'permission',
        request: {
          requestId,
          sessionId: this.meta.id,
          toolName,
          input,
          title: `Risky: ${ruleLabel(hit.rule).replace(/^./, (c) => c.toLowerCase())}`,
          decisionReason: hit.reason,
          hasSuggestions: true,
          guard: { rule: hit.rule, label: ruleLabel(hit.rule) }
        }
      })
    })
  }

  // ---------------------------------------------------------------- permissions
  private canUseTool(
    toolName: string,
    input: Record<string, unknown>,
    opts: { signal: AbortSignal; suggestions?: unknown[]; title?: string; displayName?: string; decisionReason?: string; blockedPath?: string; toolUseID?: string }
  ): Promise<PermissionResult> {
    // you already allowed this exact call when the command guard asked
    if (opts.toolUseID && this.guardApproved.delete(opts.toolUseID)) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    const requestId = randomUUID()
    return new Promise<PermissionResult>((resolve) => {
      this.pending.set(requestId, { resolve, toolName, input, suggestions: opts.suggestions })
      opts.signal.addEventListener('abort', () => {
        if (this.pending.delete(requestId)) {
          this.emitRaw({ type: 'permission-cancel', requestId })
          resolve({ behavior: 'deny', message: 'Cancelled' })
        }
      })
      this.emitRaw({
        type: 'permission',
        request: {
          requestId,
          sessionId: this.meta.id,
          toolName,
          input,
          title: opts.title,
          displayName: opts.displayName,
          decisionReason: opts.decisionReason,
          blockedPath: opts.blockedPath,
          hasSuggestions: !!opts.suggestions?.length
        }
      })
    })
  }

  respondPermission(requestId: string, d: PermissionDecision & { switchMode?: PermissionModeUI }): void {
    const p = this.pending.get(requestId)
    if (!p) return
    this.pending.delete(requestId)
    if (p.guard) return p.guard(d)
    if (d.behavior === 'allow') {
      const res: PermissionResult = { behavior: 'allow', updatedInput: d.updatedInput ?? p.input }
      if (d.always && p.suggestions?.length) res.updatedPermissions = p.suggestions as never
      p.resolve(res)
      if (d.switchMode) void this.setPermissionMode(d.switchMode)
    } else {
      p.resolve({ behavior: 'deny', message: d.message?.trim() || 'The user denied this action.' })
    }
  }

  private cancelAllPermissions(): void {
    for (const [id, p] of this.pending) {
      p.resolve({ behavior: 'deny', message: 'Cancelled', interrupt: true })
      this.emitRaw({ type: 'permission-cancel', requestId: id })
    }
    this.pending.clear()
    this.guardApproved.clear()
  }

  // ---------------------------------------------------------------- SDK stream → UI events
  private handle(msg: SDKMessage): void {
    const sid = this.meta.id
    switch (msg.type) {
      case 'system': {
        if (msg.subtype === 'init') {
          if (msg.session_id && msg.session_id !== this.meta.sdkSessionId) {
            this.touchMeta({ sdkSessionId: msg.session_id, fork: undefined })
            this.emitRaw({ type: 'sdk-session', sessionId: sid, sdkSessionId: msg.session_id })
          }
          // A pending conversation rewind is applied by this start; later starts resume normally.
          if (this.meta.resumeAt) this.touchMeta({ resumeAt: undefined })
          // An imported chat now has its own transcript, which includes the context we sent.
          if (this.meta.imported || this.meta.switchedFrom) this.touchMeta({ imported: undefined, switchedFrom: undefined })
          this.emitRaw({
            type: 'init',
            sessionId: sid,
            info: {
              model: msg.model,
              cwd: msg.cwd,
              tools: msg.tools,
              slashCommands: msg.slash_commands,
              skills: msg.skills ?? [],
              mcpServers: msg.mcp_servers.map((m) => ({ name: m.name, status: m.status })),
              apiKeySource: String(msg.apiKeySource),
              claudeCodeVersion: msg.claude_code_version,
              permissionMode: msg.permissionMode
            }
          })
          if (this.running) this.setStatus('running')
          this.q
            ?.accountInfo()
            .then((a) => this.emitRaw({ type: 'account', email: a.email, subscriptionType: a.subscriptionType }))
            .catch(() => {})
          this.q
            ?.supportedModels()
            .then((m) => this.onModels(m.map((x) => ({ value: x.value, displayName: x.displayName, description: x.description, efforts: x.supportedEffortLevels ?? (x.supportsEffort === false ? [] : undefined) }))))
            .catch(() => {})
          this.refreshCommands()
          this.refreshMcp()
          this.refreshContext()
        } else if (msg.subtype === 'commands_changed') {
          this.emitCommands(msg.commands)
        } else if (msg.subtype === 'local_command_output') {
          // Output of built-in slash commands such as /model, /usage, /context
          this.turnHadOutput = true
          this.emit({
            type: 'message-start',
            sessionId: sid,
            message: { id: 'cmd-' + (msg.uuid ?? randomUUID()), role: 'assistant', parts: [{ kind: 'text', text: msg.content }], ts: Date.now() }
          })
        } else if (msg.subtype === 'compact_boundary') {
          this.emit({
            type: 'message-start',
            sessionId: sid,
            message: { id: 'sys-' + randomUUID(), role: 'system', parts: [{ kind: 'text', text: 'Conversation compacted to save context.' }], ts: Date.now() }
          })
        } else if (this.tasks.take(msg as unknown as Record<string, unknown>)) this.emitRaw({ type: 'tasks', sessionId: sid, tasks: this.tasks.list() })
        return
      }

      case 'stream_event': {
        const scope = msg.parent_tool_use_id ?? 'main'
        const ev = msg.event as { type: string; index?: number; message?: { id: string }; content_block?: Record<string, unknown>; delta?: Record<string, unknown> }
        if (ev.type === 'message_start' && ev.message) {
          // Claude carries on by itself when a background command or subagent ends: that's a reply too
          if (scope === 'main' && !this.running && this.q) this.setStatus('running')
          const id = 'a-' + ev.message.id
          this.streaming.set(scope, id)
          this.emit({
            type: 'message-start',
            sessionId: sid,
            message: { id, role: 'assistant', parts: [], parentToolUseId: msg.parent_tool_use_id, ts: Date.now() }
          })
          return
        }
        const messageId = this.streaming.get(scope)
        if (!messageId || ev.index === undefined) return
        if (ev.type === 'content_block_start' && ev.content_block) {
          const b = ev.content_block
          if (b.type === 'tool_use' || b.type === 'server_tool_use' || b.type === 'mcp_tool_use') {
            this.emit({ type: 'tool-start', sessionId: sid, messageId, partIndex: ev.index, toolUseId: String(b.id), name: String(b.name) })
          } else if (b.type === 'thinking') {
            this.emit({ type: 'thinking-delta', sessionId: sid, messageId, partIndex: ev.index, text: '' })
          } else if (b.type === 'text') {
            this.emit({ type: 'text-delta', sessionId: sid, messageId, partIndex: ev.index, text: '' })
          }
        } else if (ev.type === 'content_block_delta' && ev.delta) {
          const d = ev.delta
          if (d.type === 'text_delta') this.emit({ type: 'text-delta', sessionId: sid, messageId, partIndex: ev.index, text: String(d.text) })
          else if (d.type === 'thinking_delta')
            this.emit({ type: 'thinking-delta', sessionId: sid, messageId, partIndex: ev.index, text: String(d.thinking) })
          else if (d.type === 'input_json_delta')
            this.emit({ type: 'tool-input-delta', sessionId: sid, messageId, partIndex: ev.index, json: String(d.partial_json) })
        }
        return
      }

      case 'assistant': {
        if (!msg.parent_tool_use_id && msg.uuid) this.lastEntry = msg.uuid
        this.turnHadOutput = true
        const apiId = (msg.message as { id?: string }).id
        const id = apiId ? 'a-' + apiId : 'a-' + randomUUID()
        const existing = this.history.find((m) => m.id === id)
        const parts: ContentPart[] = existing ? existing.parts.filter((p) => !(p.kind === 'text' && !p.text)) : []
        for (const b of (msg.message.content ?? []) as unknown as Record<string, unknown>[]) {
          if (b.type === 'text') {
            const t = String(b.text ?? '')
            if (t && !parts.some((p) => p.kind === 'text' && (p.text === t || p.text.startsWith(t) || t.startsWith(p.text)))) parts.push({ kind: 'text', text: t })
            else {
              // replace streamed text with the final authoritative text
              const i = parts.findIndex((p) => p.kind === 'text' && (t.startsWith(p.text) || p.text.startsWith(t)))
              if (i >= 0) parts[i] = { kind: 'text', text: t.length >= (parts[i] as { text: string }).text.length ? t : (parts[i] as { text: string }).text }
            }
          } else if (b.type === 'thinking') {
            const t = String(b.thinking ?? '')
            const i = parts.findIndex((p) => p.kind === 'thinking')
            if (i >= 0) {
              if (t.length > (parts[i] as { text: string }).text.length) parts[i] = { kind: 'thinking', text: t }
            } else if (t) parts.push({ kind: 'thinking', text: t })
          } else if (b.type === 'tool_use' || b.type === 'server_tool_use' || b.type === 'mcp_tool_use') {
            const i = parts.findIndex((p) => p.kind === 'tool' && p.toolUseId === b.id)
            const tp: ContentPart = { kind: 'tool', toolUseId: String(b.id), name: String(b.name), input: b.input ?? {}, done: false }
            if (i >= 0) parts[i] = { ...(parts[i] as object), ...tp, inputJsonPartial: undefined } as ContentPart
            else parts.push(tp)
          }
        }
        const err = (msg as { error?: string }).error
        this.emit({
          type: 'message-final',
          sessionId: sid,
          message: { id, role: 'assistant', parts, parentToolUseId: msg.parent_tool_use_id, ts: existing?.ts ?? Date.now() }
        })
        if (err) this.emit({ type: 'error', sessionId: sid, text: friendlyError(err) })
        return
      }

      case 'user': {
        const uuid = (msg as { uuid?: string }).uuid
        const replay = !!(msg as { isReplay?: boolean }).isReplay
        if (!msg.parent_tool_use_id && uuid && !replay) this.lastEntry = uuid
        const content = msg.message.content
        if (!Array.isArray(content)) return
        const patch = structuredPatch(msg.tool_use_result)
        for (const b of content as unknown as Record<string, unknown>[]) {
          if (b.type === 'tool_result') {
            // screenshots and image files Claude read are kept with the chat
            const images = replay ? [] : resultImages(b.content).flatMap((d) => storeImage(this.store, sid, d) ?? [])
            this.emit({
              type: 'tool-result',
              sessionId: sid,
              toolUseId: String(b.tool_use_id),
              result: toolResultToText(b.content),
              isError: !!b.is_error,
              patch,
              images: images.length ? images : undefined
            })
          }
        }
        return
      }

      case 'result': {
        const isError = msg.is_error || msg.subtype !== 'success'
        let errorText: string | undefined
        if (msg.subtype !== 'success') errorText = (msg as { errors?: string[] }).errors?.join('\n') || msg.subtype
        else if (msg.is_error) errorText = msg.result
        if (errorText && /No conversation found with session ID/i.test(errorText)) {
          // The transcript vanished after this chat checked for it: recover so the next message works.
          this.recoverMissingTranscript()
          errorText = 'Claude Code had already cleaned up this chat’s saved session. Send your message again: your earlier messages will be included as context.'
        }
        if (this.interrupted) {
          this.interrupted = false
          errorText = undefined
          this.emit({
            type: 'message-start',
            sessionId: sid,
            message: { id: 'sys-' + randomUUID(), role: 'system', parts: [{ kind: 'text', text: 'Stopped.' }], ts: Date.now() }
          })
        } else if (errorText) this.emit({ type: 'error', sessionId: sid, text: friendlyError(errorText) })
        else if (!this.turnHadOutput && msg.subtype === 'success' && msg.result?.trim()) {
          // Some slash commands answer only through the result text.
          this.emit({
            type: 'message-start',
            sessionId: sid,
            message: { id: 'res-' + randomUUID(), role: 'assistant', parts: [{ kind: 'text', text: msg.result }], ts: Date.now() }
          })
        }
        this.turnHadOutput = false
        // Claude Code reports running totals: this reply's own share is the change since the last one
        const { turn, base } = turnUsage(msg, this.usageBase)
        this.usageBase = base
        this.emit({
          type: 'turn-done',
          sessionId: sid,
          isError,
          errorText,
          stats: {
            costUsd: msg.total_cost_usd,
            inputTokens: turn.input + turn.cacheRead + turn.cacheWrite,
            outputTokens: turn.output,
            durationMs: msg.duration_ms,
            numTurns: msg.num_turns,
            freshInputTokens: turn.input,
            cacheReadTokens: turn.cacheRead,
            cacheWriteTokens: turn.cacheWrite,
            turnCostUsd: turn.cost,
            exact: turn.exact
          }
        })
        this.streaming.clear()
        this.setStatus('idle')
        this.touchMeta({ ...(this.lastEntry ? { tip: this.lastEntry } : {}), usageBase: base })
        this.refreshContext()
        this.refreshMcp()
        if (!isError) this.maybeNameChat()
        if (this.restartAfterTurn) {
          this.restartAfterTurn = false
          this.shutdown()
        }
        return
      }

      case 'rate_limit_event': {
        const i = msg.rate_limit_info
        this.emitRaw({
          type: 'rate-limit',
          sessionId: sid,
          info: { status: i.status, resetsAt: i.resetsAt, rateLimitType: i.rateLimitType, utilization: i.utilization }
        })
        return
      }

      case 'prompt_suggestion': {
        const suggestion = msg.suggestion?.trim()
        if (suggestion && this.suggesting && !this.running) this.emitRaw({ type: 'suggestion', sessionId: sid, text: suggestion.slice(0, 1000) })
        return
      }

      default:
        return
    }
  }
}

export const PROJECT_KNOWLEDGE_LIMIT = PROJECT_KNOWLEDGE_LIMIT_CHARS

/** Personal instructions, then the project's instructions and knowledge files, then memory (when on). */
/** How many characters of knowledge a project's files hold. */
function projectKnowledgeChars(project: Project, store: Pick<SecureStore, 'loadProjectFiles'>): number {
  if (!project.files.length) return 0
  const contents = store.loadProjectFiles(project.id)
  return project.files.reduce((n, f) => n + (contents[f.id]?.length ?? 0), 0)
}

/** The linked Obsidian vault, as Claude's instructions describe it. */
export interface VaultPrompt {
  name: string
  search: boolean
  /** where save_note writes, when Claude may write notes */
  notesFolder?: string
}

/** A temporary chat nobody has written in for this long is deleted (one left open in a closed browser). */
export const TEMPORARY_IDLE_MS = 12 * 60 * 60_000

/** Several tries at one ask: at most this many. */
export const MAX_ATTEMPTS = 4

/** An attempt's info as it can be stored, or undefined when it isn't one. */
export function cleanAttempt(v: unknown): AttemptInfo | undefined {
  const a = v as Partial<AttemptInfo> | null | undefined
  if (!a || typeof a.group !== 'string' || !/^[a-z0-9]{1,16}$/.test(a.group)) return undefined
  const of = Number(a.of)
  const index = Number(a.index)
  if (!Number.isInteger(of) || !Number.isInteger(index) || of < 2 || of > MAX_ATTEMPTS || index < 1 || index > of) return undefined
  return { group: a.group, index, of }
}

/** The most of a folder's AGENTS.md that goes into the system prompt. */
export const AGENTS_MD_LIMIT = 20_000

/**
 * A folder's AGENTS.md (the instructions file Codex and other agents read), for Claude Code, which only
 * reads CLAUDE.md. Left out when there is none, or when CLAUDE.md already imports it (`@AGENTS.md`).
 */
export function agentsMdPrompt(cwd: string): string {
  try {
    const file = `${cwd}/AGENTS.md`
    if (!cwd || !existsSync(file)) return ''
    for (const name of ['CLAUDE.md', '.claude/CLAUDE.md']) {
      const claude = `${cwd}/${name}`
      if (existsSync(claude) && /@\.?\/?AGENTS\.md\b/.test(readFileSync(claude, 'utf8'))) return ''
    }
    let text = readFileSync(file, 'utf8').trim()
    if (!text) return ''
    if (text.length > AGENTS_MD_LIMIT) text = `${text.slice(0, AGENTS_MD_LIMIT)}\n[… cut: AGENTS.md is longer than ${AGENTS_MD_LIMIT} characters]`
    return `This folder has an AGENTS.md, the instructions file other coding agents read. Follow it as you would CLAUDE.md:\n<agents_md>\n${text}\n</agents_md>`
  } catch {
    return ''
  }
}

export function systemAppend(
  personal: string,
  project: Project | undefined,
  store: Pick<SecureStore, 'loadProjectFiles'>,
  memory: { global: MemoryItem[] } | null = null,
  style?: ResponseStyle,
  vault?: VaultPrompt,
  /** a design's instructions (see designPrompt) */
  design?: string
): string | undefined {
  const parts: string[] = []
  if (personal?.trim()) parts.push(personal.trim())
  if (project) {
    const lines = [`<project name="${project.name}">`]
    if (project.description.trim()) lines.push(`<description>${project.description.trim()}</description>`)
    if (project.instructions.trim()) lines.push(`<instructions>\n${project.instructions.trim()}\n</instructions>`)
    if (project.files.length) {
      const contents = store.loadProjectFiles(project.id)
      const total = project.files.reduce((n, f) => n + (contents[f.id]?.length ?? 0), 0)
      if (total <= PROJECT_KNOWLEDGE_LIMIT) {
        lines.push('<knowledge>')
        for (const f of project.files) lines.push(`<file name="${f.name}">\n${contents[f.id] ?? ''}\n</file>`)
        lines.push('</knowledge>')
      } else {
        // too much to carry in every message: list the files and let Claude search them
        lines.push(`<knowledge_files count="${project.files.length}">`)
        for (const f of project.files.slice(0, 200)) lines.push(`- ${f.name} (${(contents[f.id]?.length ?? 0).toLocaleString()} characters)`)
        if (project.files.length > 200) lines.push(`- … and ${project.files.length - 200} more`)
        lines.push('</knowledge_files>')
        lines.push('These knowledge files are too large to include here. Use search_knowledge to find what you need in them and read_knowledge to read a file.')
      }
    }
    if (project.folders?.length) {
      lines.push(`<linked_folders>\n${project.folders.map((f) => `- ${f}`).join('\n')}\n</linked_folders>`)
      lines.push('The notes and documents in these folders are also knowledge for this project: search them with search_knowledge.')
    }
    lines.push('</project>')
    parts.push("This chat is part of the user's project below. Follow its instructions and use its knowledge files when relevant.\n" + lines.join('\n'))
  }
  if (memory) parts.push(memoryPrompt(memory.global, project ? { name: project.name, items: project.memory ?? [] } : undefined))
  if (vault) {
    const v = [`The user's Obsidian vault "${vault.name}" is linked to Photon.`]
    if (vault.search) v.push('When their notes might help, search them with search_knowledge and read a note with read_knowledge; say which note you used.')
    if (vault.notesFolder) v.push(`When they ask you to write something down or keep it for later, save it as a note with save_note (it goes in ${vault.notesFolder}). Use [[wikilinks]] to connect notes.`)
    parts.push(`<obsidian>\n${v.join(' ')}\n</obsidian>`)
  }
  if (style) parts.push(`<response_style name="${style.name}">\nThe user chose this style for your replies:\n${style.prompt.trim()}\n</response_style>`)
  if (design) parts.push(design)
  return parts.length ? parts.join('\n\n') : undefined
}

/** The unified-diff hunks Claude Code attaches to Edit/Write results, if any. */
function structuredPatch(result: unknown): DiffHunk[] | undefined {
  const p = (result as { structuredPatch?: unknown } | undefined)?.structuredPatch
  if (!Array.isArray(p) || !p.length) return undefined
  return p.filter((h) => h && Array.isArray(h.lines)) as DiffHunk[]
}

function zeroStats() {
  return { costUsd: 0, inputTokens: 0, outputTokens: 0, durationMs: 0, numTurns: 0 }
}

/** What to say when a chat's folder isn't on the computer that runs Claude Code. */
export function missingFolderText(cwd: string): string {
  const foreign = process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(cwd)
  return foreign
    ? `This chat's folder, ${cwd}, is on your own computer, not on the one running Photon. Pick a folder on Photon's computer for it, or leave the folder empty so Photon uses its own.`
    : `This chat's folder, ${cwd}, isn't on this computer any more. Pick another folder for it.`
}

function friendlyError(text: string): string {
  if (/authentication_failed|not logged in|invalid api key|please run \/login|oauth/i.test(text)) {
    return `${text}\n\nYou're not signed in to your Claude subscription. Open Settings → Account and sign in.`
  }
  if (/cannot be used with root\/sudo/i.test(text)) {
    return `${text}\n\nFull access mode doesn't work when the app runs as root. Switch the mode to "Ask permissions" or "Auto-accept edits", or run the app as your normal user.`
  }
  if (/rate_limit|usage limit/i.test(text)) return `${text}\n\nYou've hit your plan's usage limit. It resets automatically.`
  return text
}

/** The model new chats on an engine start with (Settings). */
export function engineModel(st: AppSettings, engine: Engine): string {
  switch (engine) {
    case 'deepseek':
      return st.deepseekModel
    case 'opencode':
      return st.opencodeModel
    case 'gemini':
      return st.geminiModel ?? ''
    case 'codex':
      return st.codexModel ?? ''
    case 'company':
      return st.companyModel ?? ''
    default:
      return st.defaultModel
  }
}

export class SessionManager {
  private sessions = new Map<string, AgentSession | DeepSeekSession | OpenCodeSession | CliEngineSession | CompanySession>()
  private reportedModels: ModelOption[] = []
  /** Claude Code's model menu: from this run, else the one remembered from an earlier run */
  get models(): ModelOption[] {
    if (this.reportedModels.length) return this.reportedModels
    try {
      return this.store.getClaudeModels()
    } catch {
      return []
    }
  }
  /** DeepSeek Harness's models, as the last dsh session listed them */
  deepseekModels: { value: string; displayName: string; description: string }[] = []
  /** OpenCode's models (from the providers you've connected), as the last OpenCode session listed them */
  opencodeModels: { value: string; displayName: string; description: string }[] = []
  /** Gemini CLI's and Codex's models, from a running chat */
  cliModels: Record<CliEngineId, { value: string; displayName: string; description: string }[]> = { gemini: [], codex: [] }
  private deps: SessionDeps
  /** full-text search over every chat */
  readonly index: ChatIndex
  private emit: Emit
  /** messages sent while Claude was still replying: they go one by one as each reply finishes */
  private waiting = new Map<string, { id: string; payload: SendPayload }[]>()
  /** chats stopped while messages waited: those messages go back to you instead of being sent */
  private stopped = new Set<string>()
  /** questions waiting for an answer, by request id (a window that opens later asks for them) */
  private asking = new Map<string, PermissionRequest>()
  /** what each chat last said about its context, commands and next message, for windows that open later */
  private live = new Map<string, Pick<ChatState, 'context' | 'commands' | 'suggestion'>>()

  constructor(
    private store: SecureStore,
    emit: Emit,
    deps: Partial<SessionDeps> = {}
  ) {
    this.emit = (e) => {
      this.remember(e)
      emit(e)
      // a reply finished: send the next waiting message once the chat has saved where it got to
      if (e.type === 'status' && e.status === 'idle' && this.waiting.get(e.sessionId)?.length) setTimeout(() => this.next(e.sessionId), 0)
    }
    this.index = new ChatIndex(store, (id) => this.sessions.get(id)?.history)
    // temporary chats don't outlive the app (or the server) that made them
    try {
      for (const m of store.listSessions()) if (m.temporary) this.forgetTemporary(m)
    } catch {
      /* store locked: cleaned up next time */
    }
    // one left open in a browser that went away: gone after half a day without a message
    setInterval(() => {
      try {
        for (const m of this.store.listSessions())
          if (m.temporary && !this.isRunning(m.id) && Date.now() - m.updatedAt > TEMPORARY_IDLE_MS) this.delete(m.id)
      } catch {
        /* store locked */
      }
    }, 60 * 60_000).unref()
    this.deps = { transcriptExists: deps.transcriptExists ?? transcriptExists, titleFor: deps.titleFor, chatIndex: this.index, knowledge: deps.knowledge, personal: deps.personal }
  }

  private remember(e: AgentEvent): void {
    if (e.type === 'permission') this.asking.set(e.request.requestId, e.request)
    else if (e.type === 'permission-cancel') this.asking.delete(e.requestId)
    else if (e.type === 'context') this.live.set(e.sessionId, { ...this.live.get(e.sessionId), context: e.usage })
    else if (e.type === 'commands') this.live.set(e.sessionId, { ...this.live.get(e.sessionId), commands: e.commands })
    else if (e.type === 'suggestion') this.live.set(e.sessionId, { ...this.live.get(e.sessionId), suggestion: e.text || undefined })
    // Claude finished here: it's unread until someone looks at it (their window says so)
    else if (e.type === 'turn-done') this.markUnread(e.sessionId)
  }

  private markUnread(id: string): void {
    const s = this.sessions.get(id)
    if (!s || s.meta.unread || s.meta.temporary || s.meta.design) return
    this.setMeta(s, { unread: true })
  }

  /** Chats that are busy, and every question waiting for an answer. */
  activity(): ChatActivity {
    return { running: [...this.sessions].filter(([, s]) => s.running).map(([id]) => id), permissions: [...this.asking.values()] }
  }

  state(id: string): ChatState {
    const s = this.get(id)
    return { running: s.running, queued: this.queued(id), tasks: s instanceof AgentSession ? s.tasks.list() : [], ...this.live.get(id) }
  }

  /** Browser version: chats get their owner's memory, settings and chat search. */
  setPersonal(fn: (sessionId: string) => PersonalContext | null): void {
    this.deps.personal = fn
  }

  /** The settings a chat runs with: the shared ones, with its owner's own on top. */
  private settingsFor(id: string): () => AppSettings {
    return () => {
      const base = this.store.getSettings()
      const own = this.deps.personal?.(id)?.settings
      const merged = own ? { ...base, ...own, ...(own.codex ? { codex: { ...base.codex, ...own.codex } } : {}) } : base
      // a temporary chat neither reads nor writes memory, other chats or notes
      const temporary = (this.sessions.get(id)?.meta ?? this.store.getSession(id))?.temporary
      return temporary ? { ...merged, memory: false, chatSearch: false, obsidianWrite: false } : merged
    }
  }

  searchChats(query: string): ChatSearchHit[] {
    return this.index.search(query, { limit: 40 })
  }

  private get(id: string): AgentSession | DeepSeekSession | OpenCodeSession | CliEngineSession | CompanySession {
    let s = this.sessions.get(id)
    if (!s) {
      const meta = this.store.getSession(id)
      if (!meta) throw new Error('Unknown session ' + id)
      if (meta.engine === 'deepseek') {
        const ds = new DeepSeekSession(meta, this.store, this.emit, this.settingsFor(id), {
          titleFor: this.deps.titleFor,
          onModels: (m) => (this.deepseekModels = m)
        })
        this.sessions.set(id, ds)
        return ds
      }
      if (meta.engine === 'gemini' || meta.engine === 'codex') {
        const engine = meta.engine
        const cs = new CliEngineSession(engine, meta, this.store, this.emit, this.settingsFor(id), {
          titleFor: this.deps.titleFor,
          onModels: (m) => (this.cliModels[engine] = m)
        })
        this.sessions.set(id, cs)
        return cs
      }
      if (meta.engine === 'company') {
        const co = new CompanySession(meta, this.store, this.emit, this.settingsFor(id), {
          titleFor: this.deps.titleFor,
          // the model menu comes from the admin's list (Settings → Company model)
          onModels: () => {}
        })
        this.sessions.set(id, co)
        return co
      }
      if (meta.engine === 'opencode') {
        const oc = new OpenCodeSession(meta, this.store, this.emit, this.settingsFor(id), {
          titleFor: this.deps.titleFor,
          onModels: (m) => (this.opencodeModels = m)
        })
        this.sessions.set(id, oc)
        return oc
      }
      s = new AgentSession(
        meta,
        this.store,
        this.emit,
        this.settingsFor(id),
        (m) => {
          this.reportedModels = m
          try {
            this.store.setClaudeModels(m)
          } catch {
            /* store locked: remembered next time */
          }
          this.emit({ type: 'status', sessionId: id, status: s!.running ? 'running' : 'idle' })
        },
        this.deps
      )
      this.sessions.set(id, s)
    }
    return s
  }

  /**
   * Move a chat to the other harness. Before its first message that's all; later, the chat's
   * messages stay where they are and go to the new harness as context with your next message.
   */
  setEngine(id: string, engine: Engine): SessionMeta {
    const s = this.get(id)
    const from: Engine = s.meta.engine ?? 'claude'
    if (from === engine || s.meta.design) return s.meta
    if (s.running) throw new Error('Wait for the reply to finish, or stop it, before switching.')
    s.flush()
    s.dispose()
    this.sessions.delete(id)
    const st = this.store.getSettings()
    const started = !!s.meta.sdkSessionId || s.history.some((m) => m.role === 'user')
    // rewinding into the other harness's turns isn't possible, so earlier messages lose their rewind points
    if (started) this.store.saveHistory(id, s.history.map((m) => (m.role === 'user' && (m.uuid || m.forkAt) ? { ...m, uuid: undefined, forkAt: undefined } : m)))
    this.store.deleteCheckpoints(id)
    const meta: SessionMeta = {
      ...s.meta,
      engine: engine === 'claude' ? undefined : engine,
      sdkSessionId: undefined,
      tip: undefined,
      resumeAt: undefined,
      imported: started || undefined,
      switchedFrom: started ? from : undefined,
      model: engineModel(st, engine),
      updatedAt: Date.now()
    }
    this.store.upsertSession(meta)
    const next = this.get(id)
    if (started) {
      this.emit({ type: 'history-reset', sessionId: id, history: next.history })
      const label = engineLabel(engine)
      const msg: ChatMessage = { id: 'sys-' + randomUUID(), role: 'system', parts: [{ kind: 'text', text: `Switched to ${label}. Your earlier messages go along as context with your next message.` }], ts: Date.now() }
      next.history = [...next.history, msg]
      this.store.saveHistory(id, next.history)
      this.emit({ type: 'message-start', sessionId: id, message: msg })
    }
    this.emit({ type: 'meta', meta })
    this.emit({ type: 'status', sessionId: id, status: 'idle' })
    return meta
  }

  /** Plan usage: through a running chat if there is one, else a short-lived Claude Code process. */
  usage(): Promise<PlanUsage> {
    const live = [...this.sessions.values()].find((s) => s.hasProcess())
    return fetchUsage(live ? () => live.usageRaw() : undefined)
  }
  setStyle(id: string, style: string): void {
    this.get(id).setStyle(style)
  }

  create(cwd?: string, projectId?: string, design?: DesignInfo, opts?: NewChatOptions): SessionMeta {
    const st = this.store.getSettings()
    // a temporary chat stays on its own: no project (its instructions and memory) and no design
    const temporary = !!opts?.temporary && !design
    if (temporary) projectId = undefined
    const project = projectId ? this.store.getProject(projectId) : undefined
    const meta: SessionMeta = {
      id: randomUUID(),
      title: design ? 'New design' : 'New chat',
      design: design && { kind: design.kind, matchStyle: design.matchStyle || undefined },
      projectId: project?.id,
      cwd: cwd || project?.cwd || st.defaultCwd,
      additionalDirs: [],
      engine: !design && st.defaultEngine !== 'claude' ? st.defaultEngine : undefined,
      model: design ? st.defaultModel : engineModel(st, st.defaultEngine),
      permissionMode: st.defaultPermissionMode,
      titleSource: 'auto',
      temporary: temporary || undefined,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    this.store.upsertSession(meta)
    return meta
  }

  history(id: string): ChatMessage[] {
    return this.get(id).history
  }
  isRunning(id: string): boolean {
    return this.sessions.get(id)?.running ?? false
  }
  send(p: SendPayload): void {
    const s = this.get(p.sessionId)
    const waiting = this.waiting.get(p.sessionId) ?? []
    // Claude is still replying: the message waits its turn (and keeps its place behind earlier ones)
    if (s.running || waiting.length) {
      this.waiting.set(p.sessionId, [...waiting, { id: randomUUID(), payload: p }])
      this.emitQueue(p.sessionId)
      return
    }
    this.begin(s, p)
  }
  /** A message goes to Claude: the chat comes out of the archive, and an old suggestion goes. */
  private begin(s: ReturnType<SessionManager['get']>, p: SendPayload): void {
    if (s.meta.archived) s.meta = { ...s.meta, archived: undefined }
    if (this.live.get(p.sessionId)?.suggestion) this.emit({ type: 'suggestion', sessionId: p.sessionId, text: '' })
    s.send(p)
  }
  /** Stop the reply and send this waiting message next; the others keep waiting behind it. */
  async sendNow(id: string, queuedId: string): Promise<void> {
    const waiting = this.waiting.get(id) ?? []
    const pick = waiting.find((w) => w.id === queuedId)
    if (!pick) return
    this.waiting.set(id, [pick, ...waiting.filter((w) => w !== pick)])
    this.stopped.delete(id)
    this.emitQueue(id)
    const s = this.get(id)
    if (s.running) await s.interrupt()
    else this.next(id)
  }
  /** the messages waiting in a chat */
  queued(id: string): QueuedMessage[] {
    return (this.waiting.get(id) ?? []).map(({ id, payload }) => ({ id, text: payload.text, images: payload.attachments.length + (payload.reuseImages?.length ?? 0) }))
  }
  /** take a waiting message back out */
  unqueue(id: string, queuedId: string): void {
    const waiting = this.waiting.get(id)
    if (!waiting?.some((w) => w.id === queuedId)) return
    this.waiting.set(id, waiting.filter((w) => w.id !== queuedId))
    this.emitQueue(id)
  }
  private emitQueue(id: string, returned?: string[]): void {
    this.emit({ type: 'queue', sessionId: id, items: this.queued(id), returned })
  }
  /** The reply finished: send the next waiting message, or give them all back after Stop. */
  private next(id: string): void {
    const s = this.sessions.get(id)
    const waiting = this.waiting.get(id) ?? []
    if (!s || s.running || !waiting.length) return
    if (this.stopped.delete(id)) {
      this.waiting.delete(id)
      return this.emitQueue(id, waiting.map((w) => w.payload.text).filter((t) => t.trim()))
    }
    const [first, ...rest] = waiting
    this.waiting.set(id, rest)
    this.emitQueue(id)
    try {
      this.begin(s, first.payload)
    } catch (err) {
      this.emit({ type: 'error', sessionId: id, text: err instanceof Error ? err.message : String(err) })
    }
  }
  interrupt(id: string): Promise<void> {
    const s = this.get(id)
    if (this.waiting.get(id)?.length) {
      // Stop: the waiting messages go back to you rather than starting a new reply
      if (s.running) this.stopped.add(id)
      else {
        const texts = this.waiting.get(id)!.map((w) => w.payload.text).filter((t) => t.trim())
        this.waiting.delete(id)
        this.emitQueue(id, texts)
      }
    }
    return s.interrupt()
  }
  respond(sessionId: string, requestId: string, d: PermissionDecision & { switchMode?: PermissionModeUI }): void {
    this.get(sessionId).respondPermission(requestId, d)
    // answered: other windows showing the question take it down
    if (this.asking.has(requestId)) this.emit({ type: 'permission-cancel', requestId })
  }
  setMode(id: string, mode: PermissionModeUI): Promise<void> {
    return this.get(id).setPermissionMode(mode)
  }
  setModel(id: string, model: string): Promise<void> {
    return this.get(id).setModel(model)
  }
  async setEffort(id: string, effort: unknown): Promise<void> {
    const s = this.get(id)
    const e = EFFORTS.includes(effort as Effort) ? (effort as Effort) : ''
    if (s instanceof AgentSession) return s.setEffort(e)
    // the other harnesses have settings of their own; kept for when the chat goes back to Claude
    this.setMeta(s, { effort: e || undefined })
  }
  background(id: string, toolUseId?: string): Promise<boolean> {
    const s = this.get(id)
    return s instanceof AgentSession ? s.background(toolUseId || undefined) : Promise.resolve(false)
  }
  async stopTask(id: string, taskId: string): Promise<void> {
    const s = this.get(id)
    if (s instanceof AgentSession) await s.stopTask(String(taskId))
  }
  searchFiles(id: string, query: string): Promise<FileMatch[]> {
    return searchFiles(this.get(id).meta.cwd, query)
  }
  setDirs(id: string, dirs: string[]): void {
    this.get(id).setAdditionalDirs(dirs)
  }
  /** Change a chat's details and tell every window (it doesn't count as activity). */
  private setMeta(s: ReturnType<SessionManager['get']>, patch: Partial<SessionMeta>): SessionMeta {
    s.meta = { ...s.meta, ...patch }
    this.store.upsertSession(s.meta)
    this.emit({ type: 'meta', meta: s.meta })
    return s.meta
  }

  /**
   * A copy of a chat to carry on in, leaving the chat as it is: all of it, or up to just before one of your
   * messages. A Claude chat branches off the same Claude Code session at its next message; where there's no
   * session to branch from, the copied messages go along as context, as in a restored chat.
   */
  fork(id: string, messageId?: string): SessionMeta {
    const s = this.get(id)
    if (s.meta.temporary || s.meta.design) throw new Error('This kind of chat can’t be forked.')
    if (s.running) throw new Error('Wait for the reply to finish, or stop it, before forking.')
    s.flush()
    let history = s.history
    let at: string | undefined
    let fromStart = false
    if (messageId) {
      const i = history.findIndex((m) => m.id === messageId && m.role === 'user')
      if (i < 0) throw new Error('That message isn’t in this chat any more.')
      at = history[i].forkAt
      fromStart = at === FORK_START
      history = history.slice(0, i)
    }
    // a pending rewind of the original moves where its session goes on from
    // (without a message: where it is now, so what you add to the original later stays out of the copy)
    const resumeAt = messageId ? at : (s.meta.resumeAt ?? s.meta.tip)
    const native = s instanceof AgentSession && !!s.meta.sdkSessionId && !s.meta.imported && !fromStart && (!messageId || !!at)
    const started = history.some((m) => m.role === 'user')
    const now = Date.now()
    const { tip: _t, usageBase: _u, attempt: _a, shared: _s, ownedBy: _o, unread: _n, archived: _r, pinned: _p, switchedFrom: _w, rewound: _x, ...keep } = s.meta
    const meta: SessionMeta = {
      ...keep,
      id: randomUUID(),
      title: `${s.meta.title.replace(/ \(fork(?: \d+)?\)$/, '')} (fork)`.slice(0, 200),
      titleSource: 'user',
      sdkSessionId: native ? s.meta.sdkSessionId : undefined,
      resumeAt: native ? resumeAt : undefined,
      fork: native || undefined,
      imported: (!native && started) || undefined,
      createdAt: now,
      updatedAt: now
    }
    // rewind points belong to the original's session
    const copied = history.map((m) => (m.role === 'user' && (m.uuid || m.forkAt || m.earlier) ? { ...m, uuid: undefined, forkAt: undefined, earlier: undefined } : m))
    for (const ref of referencedImages(copied)) {
      const data = this.store.loadImage(id, ref.id)
      if (data) this.store.saveImage(meta.id, ref.id, data)
    }
    const artifacts = messageId ? [] : this.store.loadArtifacts(id).map((a) => ({ ...a, sessionId: meta.id }))
    if (artifacts.length) this.store.saveArtifacts(meta.id, artifacts)
    meta.artifactCount = artifacts.length || undefined
    this.store.saveHistory(meta.id, copied)
    this.store.upsertSession(meta)
    return meta
  }

  /** Put away chats nobody touched for longer than their owner's setting (0 days: never). */
  archiveOld(daysFor: (id: string) => number, now = Date.now()): string[] {
    const out: string[] = []
    for (const m of this.store.listSessions()) {
      if (m.archived || m.pinned || m.temporary || m.design || this.isRunning(m.id) || this.waiting.get(m.id)?.length) continue
      const days = daysFor(m.id)
      if (!days || now - m.updatedAt < days * 86_400_000) continue
      const s = this.sessions.get(m.id)
      if (s) this.setMeta(s, { archived: true })
      else {
        const meta = { ...m, archived: true }
        this.store.upsertSession(meta)
        this.emit({ type: 'meta', meta })
      }
      out.push(m.id)
    }
    return out
  }
  rewindPreview(id: string, messageId: string): Promise<RewindPreview> {
    return this.get(id).rewindPreview(messageId)
  }
  rewind(id: string, req: RewindRequest): ReturnType<AgentSession['rewind']> {
    return this.get(id).rewind(req)
  }
  continueVersion(id: string, messageId: string, index: number): { ok: boolean; error?: string } {
    return this.get(id).continueVersion(messageId, index)
  }
  toggleMcp(id: string, name: string, enabled: boolean): Promise<void> {
    return this.get(id).toggleMcp(name, enabled)
  }
  reconnectMcp(id: string, name: string): Promise<void> {
    return this.get(id).reconnectMcp(name)
  }
  refreshMcp(id: string): void {
    this.sessions.get(id)?.refreshMcp()
  }
  updateMeta(id: string, patch: ChatPatch): SessionMeta {
    const s = this.get(id)
    patch = { ...patch }
    // The working folder can only change before the first message (the transcript is tied to it).
    if (patch.cwd && s.meta.sdkSessionId) delete patch.cwd
    // a temporary chat stays out of projects
    if (s.meta.temporary) delete patch.projectId
    // a try's place among several tries at one ask
    if ('attempt' in patch) patch.attempt = cleanAttempt(patch.attempt)
    if ('group' in patch) patch.group = isGroupId(patch.group) ? patch.group : undefined
    if ('archived' in patch) patch.archived = patch.archived === true || undefined
    if ('unread' in patch) patch.unread = patch.unread === true || undefined
    this.setMeta(s, { ...patch, ...(patch.title ? { titleSource: 'user' as const } : {}) })
    // Moving a chat in or out of a project changes its instructions: restart Claude Code when idle.
    if ('projectId' in patch) s.restartIfIdle()
    return s.meta
  }
  /** A temporary chat leaves nothing behind: its messages, and Claude Code's transcript of it. */
  private forgetTemporary(meta: SessionMeta): void {
    this.store.deleteSession(meta.id)
    if (!meta.sdkSessionId || meta.engine) return
    const r = runAsForChat(meta.id)
    if (r) removePersonTranscript(r, meta.sdkSessionId)
    else removeTranscript(meta.sdkSessionId, meta.cwd)
  }
  delete(id: string): void {
    const meta = this.sessions.get(id)?.meta ?? this.store.getSession(id)
    // let go of it first, so nothing it still says brings it back
    const s = this.sessions.get(id)
    this.sessions.delete(id)
    s?.dispose()
    this.waiting.delete(id)
    this.stopped.delete(id)
    this.live.delete(id)
    if (meta?.temporary) this.forgetTemporary(meta)
    this.store.deleteSession(id)
    this.index.forget(id)
  }
  /** Chat sync: save an open chat's messages now, so what's saved is what's on screen. */
  flushOne(id: string): void {
    this.sessions.get(id)?.flush()
  }
  /**
   * Chat sync: a newer version of a chat came from your other computer or your server. An open (idle) chat
   * stops its harness and starts again from the new messages with your next message.
   */
  applySynced(meta: SessionMeta, history: ChatMessage[], artifacts: Artifact[]): void {
    const s = this.sessions.get(meta.id)
    if (s?.running || this.waiting.get(meta.id)?.length) throw new Error('Claude is replying in this chat')
    if (s) {
      this.sessions.delete(meta.id)
      s.dispose()
    }
    this.store.saveHistory(meta.id, history)
    this.store.saveArtifacts(meta.id, artifacts)
    this.store.upsertSession(meta)
    this.index.forget(meta.id)
    this.emit({ type: 'meta', meta })
    this.emit({ type: 'history-reset', sessionId: meta.id, history })
    this.emit({ type: 'synced', sessionId: meta.id, artifacts })
  }
  /** Chat sync: the chat was deleted on your other computer or your server. */
  deleteSynced(id: string): void {
    if (this.isRunning(id)) throw new Error('Claude is replying in this chat')
    // windows hear first (in the browser version, only those who could see it)
    this.emit({ type: 'synced', sessionId: id, artifacts: [], removed: true })
    this.delete(id)
  }
  /** Save every open chat's history now (before exporting). */
  flushAll(): void {
    for (const s of this.sessions.values()) s.flush()
  }
  restartIdle(): void {
    for (const s of this.sessions.values()) s.restartIfIdle()
  }
  /** Every chat restarts: idle ones now, busy ones after their turn. */
  restartAllSoon(): void {
    for (const s of this.sessions.values()) s.restartSoon()
  }
  shutdownAll(): void {
    for (const s of this.sessions.values()) s.shutdown()
  }
}
