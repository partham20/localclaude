// Types shared between the Electron main process, preload and renderer.
import type { CodexSettings } from './codex'
import { DEFAULT_APPEARANCE, type Appearance } from './customize'
import type { GuardMode } from './guard'
import type { FeatureAccess } from './features'
import type { ChatGroup, VscodeSettings } from './vscode'
export type { Appearance, ModInfo, ThemePreset } from './customize'

/** auto = Claude Code's classifier approves or denies each action */
/** one entry in a model menu */
export interface ModelOption {
  value: string
  displayName: string
  description: string
  /** Claude: the effort levels it has (left out when it isn't known, empty when it has none) */
  efforts?: Effort[]
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export type PermissionModeUI = 'default' | 'acceptEdits' | 'plan' | 'auto' | 'bypassPermissions'

export interface McpServerEntry {
  /** stdio */
  type?: 'stdio' | 'http' | 'sse'
  command?: string
  args?: string[]
  env?: Record<string, string>
  /** http / sse */
  url?: string
  headers?: Record<string, string>
  enabled?: boolean
}

/** What "Test" found when connecting to an MCP server. */
export interface McpTestResult {
  ok: boolean
  /** the tools it offers */
  tools?: string[]
  /** the name the server gives itself */
  server?: string
  ms?: number
  error?: string
  /** the server wants you to sign in (OAuth) */
  needsAuth?: boolean
}

export interface AppSettings {
  /** coding-agent extras (Settings → Coding agent); left out means each one's default */
  codex?: CodexSettings
  /** Photon in VS Code: each person's own switches (Settings → VS Code) */
  vscode?: VscodeSettings
  /** your own groups in VS Code's Chats list, in their order */
  chatGroups?: ChatGroup[]
  defaultCwd: string
  /** Claude model new chats start with ('' = Claude Code's default for the plan). Photon's default is Sonnet. */
  defaultModel: string
  defaultPermissionMode: PermissionModeUI
  /** Claude's effort ('' = the model's default). Photon's default is medium. */
  effort: '' | Effort
  /** Claude's extended thinking: 'adaptive' = Claude decides when and how much to think (the default), 'off' = no thinking */
  claudeThinking?: 'adaptive' | 'off'
  /** Claude: model(s) to switch to while the chosen one is overloaded ('' = none), e.g. "sonnet" */
  claudeFallbackModel?: string
  /** Claude: which Claude Code runs chats ('bundled' = the one that came with Photon; 'installed' = a newer one Photon installed, see main/claudeCode.ts) */
  claudeCodeSource?: 'bundled' | 'installed'
  /** Claude may search and read the web (WebSearch and WebFetch); off = it works only from the chat and your files */
  webSearch?: boolean
  /**
   * Which of Photon's one-time default changes this install has had (see upgradeDefaults in shared/defaults.ts).
   * Left out of DEFAULT_SETTINGS on purpose, so a saved settings file without it reads as "none yet".
   */
  defaultsVersion?: number
  /** Pass --chrome so Claude can drive your real Chrome via the Claude in Chrome extension */
  chromeIntegration: boolean
  /** Built-in computer-use tool: screenshots + mouse/keyboard on the primary display */
  computerUse: boolean
  /** voice typing: the Whisper size run here (in server mode, on the server, for everyone) */
  voiceModel?: 'tiny' | 'base' | 'small'
  /** voice typing: the language you speak ('auto' or a code like 'en', 'ta', 'hi') */
  voiceLanguage?: string
  /** voice typing: who writes out what you said (cloud services only where the admin allows them) */
  voiceProvider?: 'local' | 'gemini' | 'groq' | 'server'
  /** voice typing: the cloud models (admin; empty for the defaults) */
  voiceGeminiModel?: string
  voiceGroqModel?: string
  /** voice typing: your own Whisper server, e.g. http://inblrpc0025:8178 (admin; empty: none) */
  voiceServerUrl?: string
  /** voice typing: the model name sent to that server (admin; empty for large-v3) */
  voiceServerModel?: string
  /** voice chat: each person's own switch and voice (off until they switch it on) */
  voiceChat?: import('./voiceChat').VoiceChatSettings
  /** voice chat: Gemini's speech model for spoken replies (admin; empty for the default) */
  ttsGeminiModel?: string
  /** voice chat and read-aloud: our own speech server, e.g. http://inblrpc0025:8179 (admin; empty: none) */
  ttsServerUrl?: string
  /** Claude can create artifacts (pages, apps, diagrams, documents) shown in a side panel */
  artifacts: boolean
  /** Claude keeps a memory of useful facts across chats (per project, and global) */
  memory: boolean
  /** Claude can search and read your earlier chats */
  chatSearch: boolean
  /** Load ~/.claude (user) + project settings: CLAUDE.md, skills, slash commands, plugins, hooks */
  loadUserSettings: boolean
  loadProjectSettings: boolean
  mcpServers: Record<string, McpServerEntry>
  /** skills switched off in Photon (Settings → Skills), by the name Claude Code knows them by */
  disabledSkills: string[]
  theme: 'system' | 'light' | 'dark'
  /** font for Claude's replies */
  replyFont: 'source-serif' | 'newsreader' | 'lora' | 'times' | 'georgia' | 'cambria' | 'sans'
  /** font for your messages, the reply box and the rest of the interface */
  uiFont: 'dm-sans' | 'inter' | 'geist' | 'system'
  /** themes, colors, fonts, sizes, layout and your own CSS (Settings → Appearance) */
  appearance: Appearance
  /** your keyboard shortcuts, by action id; actions left out keep their default ('' = none) */
  keybindings: Record<string, string>
  /** mods switched on, by id (Settings → Mods) */
  mods: Record<string, boolean>
  /** how you chose to sign in on the setup screen ('' = Claude Code's own sign-in, as before) */
  signInMethod: '' | 'subscription' | 'token' | 'apiKey' | 'deepseek' | 'opencode'
  /** the harness new chats run on: Claude Code, DeepSeek Harness (dsh) or OpenCode. Each chat can switch. */
  defaultEngine: Engine
  /** DeepSeek Harness: model for new chats ('' = its default), as dsh names it, e.g. ["deepseek-official","deepseek-v4-pro"] */
  deepseekModel: string
  /** DeepSeek Harness reasoning effort ('' = its default) */
  deepseekEffort: '' | 'off' | 'low' | 'high' | 'max'
  /** how to start dsh: '' finds it (installed by Photon, npm global, or dsh on PATH); else a command or a path to its lib/bin.js */
  deepseekCommand: string
  /** OpenCode: model for new chats ('' = its default), as OpenCode names it: provider/model, e.g. openai/gpt-5.5 */
  opencodeModel: string
  /** how to start OpenCode: '' finds it (downloaded by Photon, ~/.opencode/bin, or opencode on PATH); else the path to an opencode binary */
  opencodeCommand: string
  /** Gemini CLI: model for new chats ('' = its default), e.g. gemini-2.5-pro */
  geminiModel: string
  /** how to start Gemini CLI: '' finds it (installed by Photon, or gemini on PATH); else a command or the path to its bundle/gemini.js */
  geminiCommand: string
  /** Codex: model for new chats ('' = its default), e.g. gpt-6.2-sol */
  codexModel: string
  /** how to start Codex: '' finds it (installed by Photon, or codex-acp on PATH); else a command or the path to its dist/index.js */
  codexCommand: string
  /** the company model: your company's own model server (admin; off until switched on, see shared/company.ts) */
  companyEndpoint?: import('./company').CompanyEndpoint
  /** the company model: model for new chats, as company/<model> ('' = the first one the admin listed) */
  companyModel?: string
  /** Gemini CLI and Codex: look on npm for versions newer than the installed one, and offer them ('off' = stay on what's installed) */
  engineUpdates: 'notify' | 'off'
  /**
   * The desktop app itself (Windows installer, Linux AppImage and .deb): 'auto' downloads a new version in the
   * background and asks before restarting into it, 'notify' only says one is out, 'off' never looks (see shared/appUpdate.ts)
   */
  appUpdates: import('./appUpdate').AppUpdateMode
  /** harnesses you don't want in the harness menu (your own choice; an admin can switch them off too) */
  hiddenEngines: Engine[]
  /** desktop notification when Claude finishes or needs you while Photon isn't focused */
  notifications: boolean
  /** name new chats with a short AI-written title after the first reply (one small Haiku request) */
  autoTitles: boolean
  /**
   * What chats and designs bill when there's a Console key (LOCALCLAUDE_API_KEY, or saved in
   * Settings): that key, or your subscription. Ignored (always the subscription) without a key.
   */
  chatBilling: 'apiKey' | 'subscription'
  /** style for chats that haven't picked one ('' = Claude Code's normal style) */
  defaultStyle: string
  /** your own response styles, alongside the built-in ones */
  customStyles: ResponseStyle[]
  /** global shortcut that brings Photon forward with a new chat ('' = off) */
  quickShortcut: string
  /** write a password-protected backup to backupDir on a schedule (the password is kept apart, in the vault) */
  autoBackup: boolean
  backupDir: string
  backupEvery: 'daily' | 'weekly'
  /** how many automatic backups to keep in the folder */
  backupKeep: number
  /** browser version, super admins: list everyone's chats and projects, not only their own */
  showAllChats?: boolean
  /** use the Obsidian vault at all: off stops searching, writing and syncing, but keeps the link and choices */
  obsidianEnabled: boolean
  /** your Obsidian vault (its folder), '' when none is linked */
  obsidianVault: string
  /** Claude can search and read the vault's notes in every chat */
  obsidianSearch: boolean
  /** Claude can save notes into the vault (in obsidianFolder/Notes) */
  obsidianWrite: boolean
  /** keep each chat as a note in the vault (obsidianFolder/Chats) */
  obsidianSyncChats: boolean
  /** keep what Claude remembers as a note (obsidianFolder/Memory.md) */
  obsidianSyncMemory: boolean
  /** Photon's folder inside the vault */
  obsidianFolder: string
  /**
   * search knowledge (project files, linked folders, the vault) by meaning as well as by words: a small
   * multilingual model on this computer works out each passage's meaning in the background (off: nothing
   * is downloaded or loaded)
   */
  knowledgeMeaning?: boolean
  /** what Claude calls you (shown in the sidebar too); '' = the name from your email */
  userName: string
  /** your profile picture in the sidebar: a small data: URL ('' = your initial) */
  userAvatar: string
  /** Remote Control: how sessions started from your phone run, and their permission mode ('' = ask) */
  remoteSpawn: RemoteSpawn
  remotePermissionMode: string
  /** Extra instructions appended to Claude Code's system prompt */
  appendSystemPrompt: string
  /**
   * The command guard (Settings → Safety): risky commands and file changes stop for you in every
   * permission mode, Full access included. 'off' = full control, nothing is checked.
   */
  commandGuard: GuardMode
  /** guard checks switched off, by rule id (absent = on) */
  guardRules: Record<string, boolean>
  /** your own list of commands or paths that never stop (one per line, /…/ for a regular expression) */
  guardAllow: string
  /** your own list of commands or paths that always stop */
  guardBlock: string
}

/** The agent harness a chat runs on. */
export type Engine = 'claude' | 'deepseek' | 'opencode' | 'gemini' | 'codex' | 'company'

export interface SessionMeta {
  id: string // SDK session id (UUID) once known, else a local temp id
  sdkSessionId?: string
  /** the harness this chat runs on (undefined = Claude Code); sdkSessionId is then that harness's session */
  engine?: Engine
  /** switched from the other engine and not answered there yet: the earlier messages go along as context once */
  switchedFrom?: Engine
  /** rewound in a DeepSeek Harness or OpenCode chat and not answered since: the earlier messages go along as context once */
  rewound?: boolean
  title: string
  cwd: string
  additionalDirs: string[]
  model: string
  permissionMode: PermissionModeUI
  pinned?: boolean
  /** the group of yours it's in (VS Code's Chats list; not a project, so its instructions stay the same) */
  group?: string
  /** put away: folded at the bottom of the chat list until you open it from there or send in it */
  archived?: boolean
  /** Claude finished here and you haven't looked at it since, on any device */
  unread?: boolean
  /** Claude: how hard it thinks in this chat (left out: your setting) */
  effort?: Effort
  /** a copy of another chat: Claude Code branches off that chat's session at the next start, leaving it as it was */
  fork?: boolean
  /** chat belongs to this project (instructions + knowledge are added to every turn) */
  projectId?: string
  /** how many artifacts this chat has (shown as an icon in the sidebar) */
  artifactCount?: number
  /** restored from an export without its Claude Code transcript: the old messages are sent as context on the next turn */
  imported?: boolean
  /** response style for this chat (undefined = the default style, 'default' = Claude Code's normal style) */
  style?: string
  /** where the title came from: the first message ('auto'), Claude ('ai') or you ('user') */
  titleSource?: 'auto' | 'ai' | 'user'
  /** a design from the Design page: Claude builds it on a canvas beside the chat */
  design?: DesignInfo
  /** browser version: someone else's chat, shared with you (to read, or to read and chat in) */
  shared?: { by: string; level: 'view' | 'chat' }
  /** browser version, for a super admin: whose chat this is, when it isn't theirs */
  ownedBy?: string
  createdAt: number
  updatedAt: number
  /** UUID of the last transcript entry of the latest finished turn (rewind fork point) */
  tip?: string
  /** Pending conversation rewind: resume the transcript only up to this entry */
  resumeAt?: string
  /** a temporary chat: kept out of the chat list, chat search and memory, and deleted when you leave it */
  temporary?: boolean
  /** one of several tries at the same ask, each in its own git worktree (Settings → Coding agent) */
  attempt?: AttemptInfo
  /** Claude Code's running token and cost totals per model at the last reply, so the next reply's own share can be worked out */
  usageBase?: { models: Record<string, { in: number; out: number; cr: number; cw: number; cost: number }> }
}

export interface AttemptInfo {
  /** the same for every try of one ask */
  group: string
  /** 1 to `of` */
  index: number
  of: number
}

/** Options for a new chat. */
export interface NewChatOptions {
  /** not saved: no chat list, no memory, no chat search, deleted when you leave it */
  temporary?: boolean
}

/** One hunk of a unified diff, as Claude Code reports it for Edit/Write */
export interface DiffHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

/** An image kept with a chat (what you attached, or what a tool returned such as a screenshot).
 * The bytes are stored encrypted next to the chat and shown through lcimg://. */
export interface ImageRef {
  id: string
  mediaType: string
  width?: number
  height?: number
}

export type ContentPart =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  | {
      kind: 'tool'
      toolUseId: string
      name: string
      input: unknown
      inputJsonPartial?: string
      result?: string
      isError?: boolean
      /** structured diff from Claude Code (Edit/Write) */
      patch?: DiffHunk[]
      /** images the tool returned (screenshots, image files Claude read) */
      images?: ImageRef[]
      done: boolean
    }

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system' | 'error'
  parts: ContentPart[]
  /** set for messages produced inside a subagent (Agent/Task tool) */
  parentToolUseId?: string | null
  /** user messages: how many images were attached */
  images?: number
  /** user messages: the attached images (chats from before images were kept only have the count) */
  imageRefs?: ImageRef[]
  ts: number
  /** user messages: the UUID sent to Claude Code (file checkpoint id) */
  uuid?: string
  /** user messages: transcript entry this message followed (conversation rewind point) */
  forkAt?: string
  /** user messages: the earlier versions of this exchange (from this message to the end of the chat
   *  as it was), kept when you retried or edited it; oldest first */
  earlier?: ChatMessage[][]
  /** user messages that start an earlier version: where that version's conversation ended, so you can carry on from it */
  branch?: ChatBranch
  /** user messages: sent in research mode */
  research?: boolean
}

/** A message waiting to be sent when Claude finishes the current reply. */
export interface QueuedMessage {
  id: string
  text: string
  images: number
}

/** What a chat is doing now, for a window that just opened it. */
export interface ChatState {
  running: boolean
  queued: QueuedMessage[]
  /** how full its context was when Claude Code last said */
  context?: ContextUsage
  commands?: SlashCommandInfo[]
  tasks: TaskInfo[]
  /** a likely next message, when suggestions are on */
  suggestion?: string
}

/** Every chat that's busy or waits for you, for a window that just opened. */
export interface ChatActivity {
  running: string[]
  permissions: PermissionRequest[]
}

/** A subagent or shell command Claude Code runs beside (or inside) the reply. */
export interface TaskInfo {
  id: string
  /** the tool call that started it */
  toolUseId?: string
  kind: 'agent' | 'command' | 'other'
  /** what it was asked to do, in a few words */
  description: string
  /** the kind of subagent */
  agent?: string
  /** what it's doing now */
  now?: string
  background: boolean
  status: 'running' | 'completed' | 'failed' | 'stopped'
  startedAt: number
  endedAt?: number
  toolUses?: number
  tokens?: number
}

export interface SlashCommandInfo {
  name: string
  description: string
  argumentHint: string
}

export interface ContextUsage {
  percentage: number
  totalTokens: number
  maxTokens: number
  categories: { name: string; tokens: number; color: string; kind: string }[]
}

export interface McpStatus {
  name: string
  status: 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled'
  error?: string
  toolCount?: number
}

export interface RewindPreview {
  canRewind: boolean
  error?: string
  filesChanged?: string[]
  insertions?: number
  deletions?: number
}

/** Where an earlier version's conversation ended in Claude Code's transcript. */
export interface ChatBranch {
  /** the Claude Code session the version lived in */
  session?: string
  /** the last transcript entry of that version */
  at?: string
}

export interface RewindRequest {
  messageId: string
  code: boolean
  conversation: boolean
  /** keep the replies this rewind removes, so the next message shows them as an earlier version */
  keep?: boolean
}

export interface TurnStats {
  /** Claude Code's running total for the chat's process, not this reply's */
  costUsd: number
  /** this reply's input tokens, cache reads and writes included */
  inputTokens: number
  outputTokens: number
  durationMs: number
  numTurns: number
  /** this reply alone: input tokens not from the cache, cache reads, cache writes, and its estimated cost (USD) */
  freshInputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  turnCostUsd?: number
  /** false when only the main loop's tokens could be counted (subagents left out) */
  exact?: boolean
}

/** Subscription usage window info reported by Claude Code */
export interface RateLimitInfo {
  status: 'allowed' | 'allowed_warning' | 'rejected'
  resetsAt?: number
  rateLimitType?: string
  utilization?: number
}

export interface InitInfo {
  model: string
  cwd: string
  tools: string[]
  slashCommands: string[]
  skills: string[]
  mcpServers: { name: string; status: string }[]
  /** what Claude Code bills ('none' = the claude.ai login); '' while the chat restarts after a billing change */
  apiKeySource: string
  claudeCodeVersion: string
  permissionMode: string
}

export interface PermissionRequest {
  requestId: string
  sessionId: string
  toolName: string
  input: Record<string, unknown>
  title?: string
  displayName?: string
  decisionReason?: string
  blockedPath?: string
  hasSuggestions: boolean
  /** asked by Photon's command guard (Settings → Safety), not by Claude Code */
  guard?: { rule: string; label: string }
}

export type PermissionDecision =
  | { behavior: 'allow'; always?: boolean; updatedInput?: Record<string, unknown> }
  | { behavior: 'deny'; message?: string }

/** Events pushed from main -> renderer */
export type AgentEvent =
  | { type: 'status'; sessionId: string; status: 'idle' | 'running' | 'starting' }
  | { type: 'init'; sessionId: string; info: InitInfo }
  | { type: 'sdk-session'; sessionId: string; sdkSessionId: string }
  | { type: 'message-start'; sessionId: string; message: ChatMessage }
  | { type: 'text-delta'; sessionId: string; messageId: string; partIndex: number; text: string }
  | { type: 'thinking-delta'; sessionId: string; messageId: string; partIndex: number; text: string }
  | { type: 'tool-start'; sessionId: string; messageId: string; partIndex: number; toolUseId: string; name: string }
  | { type: 'tool-input-delta'; sessionId: string; messageId: string; partIndex: number; json: string }
  | { type: 'message-final'; sessionId: string; message: ChatMessage }
  | { type: 'tool-result'; sessionId: string; toolUseId: string; result: string; isError: boolean; patch?: DiffHunk[]; images?: ImageRef[] }
  | { type: 'turn-done'; sessionId: string; stats: TurnStats; isError: boolean; errorText?: string }
  | { type: 'error'; sessionId: string; text: string }
  | { type: 'rate-limit'; sessionId: string; info: RateLimitInfo }
  | { type: 'permission'; request: PermissionRequest }
  | { type: 'permission-cancel'; requestId: string }
  | { type: 'meta'; meta: SessionMeta }
  | { type: 'account'; email?: string; subscriptionType?: string }
  | { type: 'context'; sessionId: string; usage: ContextUsage }
  | { type: 'commands'; sessionId: string; commands: SlashCommandInfo[] }
  | { type: 'mcp-status'; sessionId: string; servers: McpStatus[] }
  | { type: 'history-reset'; sessionId: string; history: ChatMessage[] }
  /** the messages waiting for the current reply to finish; `returned` are given back after Stop */
  | { type: 'queue'; sessionId: string; items: QueuedMessage[]; returned?: string[] }
  | { type: 'artifact'; sessionId: string; artifact: Artifact }
  /** the chat's subagents and background commands (all of them, each time one changes) */
  | { type: 'tasks'; sessionId: string; tasks: TaskInfo[] }
  /** a likely next message ('' = none any more) */
  | { type: 'suggestion'; sessionId: string; text: string }
  /** chat sync brought a newer version of this chat (its artifacts are these), or removed it */
  | { type: 'synced'; sessionId: string; artifacts: Artifact[]; removed?: boolean }
  | { type: 'project'; project: Project }
  | { type: 'global-memory'; items: MemoryItem[]; /** the chat whose memory tool changed it (browser version: only its owner hears) */ sessionId?: string }

export interface AuthStatus {
  loggedIn: boolean
  authMethod?: string
  apiProvider?: string
  usingApiKeyEnv: boolean
  /** There's a Console key (LOCALCLAUDE_API_KEY, or one saved in Settings), so chats and designs can bill it. Never the key itself. */
  usingConsoleKey: boolean
  /** where the key in use comes from: the environment variable wins over a saved one */
  consoleKeySource?: 'env' | 'saved'
  /** a key is saved in Settings (it may be unused while LOCALCLAUDE_API_KEY is set) */
  consoleKeySaved?: boolean
  /** CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) is set, so that token signs in. Never the token itself. */
  usingOAuthTokenEnv?: boolean
  /** a subscription token is saved in Photon (used unless CLAUDE_CODE_OAUTH_TOKEN is set). Never the token itself. */
  oauthTokenSaved?: boolean
  /** signed in with a Console API key only (no Claude subscription): everything bills the key */
  apiKeyOnly?: boolean
  /** a DeepSeek API key is saved in Photon, or DEEPSEEK_API_KEY is set. Never the key itself. */
  deepseekKey?: 'saved' | 'env'
  /** OpenCode is set up as the way in (the setup screen's OpenCode choice): it can be used without a Claude sign-in */
  opencodeReady?: boolean
  email?: string
  subscriptionType?: string
  error?: string
}

export interface LockStatus {
  ok: boolean
  reason?: string
  encryptionBackend: string
  machineIdShort: string
}

export interface Attachment {
  kind: 'image'
  mediaType: string
  base64: string
  name: string
}

export interface SendPayload {
  sessionId: string
  text: string
  attachments: Attachment[]
  /** images already saved with this chat to send again (editing or retrying a message) */
  reuseImages?: ImageRef[]
  /** research mode: Claude searches widely and writes a cited report */
  research?: boolean
  /** ask Claude Code for a likely next message after the reply (left out: as it is now) */
  suggest?: boolean
}

/** A file or folder that matches what you typed after "@" (its path inside the chat's folder). */
export interface FileMatch {
  path: string
  dir?: boolean
}

export interface LoginEvent {
  type: 'output' | 'exit'
  text?: string
  code?: number | null
  url?: string
}

export const DEFAULT_SETTINGS: AppSettings = {
  defaultCwd: '',
  defaultModel: 'sonnet',
  defaultPermissionMode: 'default',
  effort: 'medium',
  chromeIntegration: false,
  computerUse: false,
  artifacts: true,
  memory: true,
  chatSearch: true,
  loadUserSettings: true,
  loadProjectSettings: true,
  mcpServers: {},
  disabledSkills: [],
  theme: 'system',
  replyFont: 'source-serif',
  uiFont: 'dm-sans',
  notifications: true,
  autoTitles: true,
  chatBilling: 'apiKey',
  defaultStyle: '',
  customStyles: [],
  quickShortcut: 'CommandOrControl+Alt+Space',
  autoBackup: false,
  backupDir: '',
  backupEvery: 'daily',
  backupKeep: 7,
  obsidianEnabled: true,
  obsidianVault: '',
  obsidianSearch: true,
  obsidianWrite: false,
  obsidianSyncChats: false,
  obsidianSyncMemory: false,
  obsidianFolder: 'LocalClaude',
  knowledgeMeaning: false,
  userName: '',
  userAvatar: '',
  remoteSpawn: 'same-dir',
  remotePermissionMode: '',
  appendSystemPrompt: '',
  commandGuard: 'ask',
  guardRules: {},
  guardAllow: '',
  guardBlock: '',
  defaultEngine: 'claude',
  deepseekModel: '',
  deepseekEffort: '',
  deepseekCommand: '',
  opencodeModel: '',
  opencodeCommand: '',
  geminiModel: '',
  geminiCommand: '',
  codexModel: '',
  codexCommand: '',
  engineUpdates: 'notify',
  appUpdates: 'auto',
  hiddenEngines: [],
  appearance: DEFAULT_APPEARANCE,
  keybindings: {},
  mods: {},
  signInMethod: ''
}

// ---------------------------------------------------------------- artifacts
export type ArtifactType = 'html' | 'react' | 'svg' | 'markdown' | 'code' | 'mermaid'

export interface ArtifactVersion {
  content: string
  ts: number
}

/** A standalone piece of content Claude made in a chat, kept with every version. */
export interface Artifact {
  id: string
  sessionId: string
  title: string
  type: ArtifactType
  /** for type "code" */
  language?: string
  versions: ArtifactVersion[]
  /** in a design: where the frame sits on the canvas and its size */
  frame?: ArtifactFrame
  createdAt: number
  updatedAt: number
}

export interface ArtifactFrame {
  /** frames with the same section sit in one row under its heading */
  section?: string
  width?: number
  height?: number
}

// ---------------------------------------------------------------- design
/** What a design is; it picks Claude's instructions and how the canvas shows it. */
export type DesignKind = 'prototype' | 'slides' | 'wireframe' | 'onepager' | 'other'

export interface DesignInfo {
  kind: DesignKind
  /** match the look of the code in the working folder (its design system) */
  matchStyle?: boolean
}

export interface DesignExportResult {
  ok: boolean
  canceled?: boolean
  error?: string
  path?: string
}

// ---------------------------------------------------------------- projects
export interface ProjectFile {
  id: string
  name: string
  size: number
  addedAt: number
}

/** A group of chats sharing instructions, knowledge files and a working folder. */
export interface Project {
  id: string
  name: string
  description: string
  instructions: string
  /** the project's main folder: new chats in it start here (falls back to the default) */
  cwd?: string
  /** more folders every chat in the project can work in */
  dirs?: string[]
  files: ProjectFile[]
  /** folders linked as knowledge: read live from disk, and Claude searches them */
  folders?: string[]
  /** facts Claude (or you) saved for this project */
  memory?: MemoryItem[]
  pinned?: boolean
  /** its icon and colour (keys from shared/projectLook.ts) */
  icon?: string
  color?: string
  createdAt: number
  updatedAt: number
}

// ---------------------------------------------------------------- memory
/** Something worth remembering in later chats, e.g. a preference or a project decision. */
export interface MemoryItem {
  id: string
  text: string
  /** who saved it */
  source: 'claude' | 'you'
  createdAt: number
  updatedAt?: number
  /** chat it came from, when Claude saved it */
  sessionId?: string
}

/** An artifact from one of a project's chats (for the project page). */
export interface ProjectArtifactRef {
  sessionId: string
  chatTitle: string
  projectId?: string
  id: string
  title: string
  type: ArtifactType
  versions: number
  updatedAt: number
}

/** Approximate tokens a project adds to every chat in it. */
export interface ProjectContextUsage {
  instructions: number
  knowledge: number
  memory: number
  total: number
  /** the knowledge files are too large to send in full, so Claude searches them instead */
  searched: boolean
}

// ---------------------------------------------------------------- export / import
export type ExportScope = 'chat' | 'chats' | 'project' | 'all'

export interface ExportOptions {
  /** what to include of Claude's tool use: nothing, one summary line per group, or every step with inputs and output */
  tools: 'none' | 'summary' | 'full'
  thinking: boolean
  artifacts: 'latest' | 'all' | 'none'
  /** project instructions, knowledge files and memory */
  knowledge: boolean
  /** add localclaude-backup.json so the export can be imported back into Photon */
  backup: boolean
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = { tools: 'summary', thinking: false, artifacts: 'latest', knowledge: true, backup: true }

export interface ExportRequest {
  scope: ExportScope
  sessionId?: string
  /** scope 'chats': the chats you selected */
  sessionIds?: string[]
  projectId?: string
  options: ExportOptions
}

export interface ExportResult {
  ok: boolean
  canceled?: boolean
  error?: string
  path?: string
  chats: number
  artifacts: number
  files: number
}

export interface ImportResult {
  ok: boolean
  canceled?: boolean
  error?: string
  /** the file is a password-protected backup: ask for the password and call importWithPassword */
  needsPassword?: boolean
  chats: number
  projects: number
  artifacts: number
  memory: number
  skipped: number
  /** chats whose Claude Code transcript isn't on this machine: they continue with the old messages as context */
  withoutTranscript: number
}

// ---------------------------------------------------------------- Remote Control
/** How the Remote Control server handles new sessions from your phone: in its folder, each in a new git worktree, or just one. */
export type RemoteSpawn = 'same-dir' | 'worktree' | 'session'

export interface RemoteState {
  status: 'off' | 'starting' | 'consent' | 'untrusted' | 'connecting' | 'connected' | 'error'
  cwd?: string
  name?: string
  spawn?: RemoteSpawn
  /** claude.ai/code link to the session */
  url?: string
  /** "folder · branch", from the status line */
  where?: string
  error?: string
  /** a session ended with an error (the server keeps running) */
  problem?: string
  /** what the server printed, each line once */
  log: string[]
  startedAt?: number
}

// ---------------------------------------------------------------- git
export interface GitStatus {
  branch: string
  /** the repository's top folder */
  root: string
  /** files with changes (staged, unstaged or new) */
  changed: number
  /** paths relative to the repository's top folder, with git's two-letter status */
  files: { status: string; path: string }[]
  /** the folder is a linked worktree (not the main checkout) */
  worktree: boolean
}

// ---------------------------------------------------------------- Obsidian
export interface ObsidianVault {
  path: string
  name: string
  /** open in Obsidian right now */
  open?: boolean
}

export interface VaultStatus {
  linked: boolean
  /** linked, but switched off in settings */
  off?: boolean
  name?: string
  /** the folder is gone (moved, or a drive that isn't connected) */
  missing?: boolean
  files?: number
  passages?: number
  /** more files than are indexed */
  more?: boolean
  /** search by meaning (for all knowledge, not only the vault) */
  meaning?: MeaningStatus
}

/** Search by meaning: how far it has got, and what it costs (Settings → Obsidian). */
export interface MeaningStatus {
  /** off: switched off; loading: downloading (first time) or loading the model; indexing: working through passages */
  state: 'off' | 'loading' | 'indexing' | 'ready' | 'error'
  /** passages whose meaning is known, of all passages in the knowledge searched so far */
  done: number
  total: number
  /** download progress, 0–1 */
  progress?: number
  /** passages a second while indexing (one CPU thread) */
  perSecond?: number
  /** the model's files on disk, in MB */
  modelMB?: number
  /** what loading the model added to Photon's memory, and Photon's memory now, in MB */
  modelMemoryMB?: number
  memoryMB?: number
  /** the meanings kept on disk, in MB */
  storeMB?: number
  error?: string
}

// ---------------------------------------------------------------- backups
export interface BackupStatus {
  /** a password is saved for automatic backups */
  hasPassword: boolean
  lastAt?: number
  lastFile?: string
  lastSize?: number
  lastError?: string
  /** where automatic backups go when no folder is chosen */
  defaultDir: string
  running: boolean
}

export interface BackupResult {
  ok: boolean
  canceled?: boolean
  error?: string
  path?: string
  size?: number
}

// ---------------------------------------------------------------- styles & usage
/** A way of responding (tone, length, format), added to Claude's instructions. */
export interface ResponseStyle {
  id: string
  name: string
  description: string
  prompt: string
}

/** One plan rate-limit window, e.g. the 5-hour session or the weekly limit. */
export interface UsageWindow {
  key: string
  label: string
  /** percent used, 0-100 */
  utilization: number | null
  /** ISO time the window resets */
  resetsAt: string | null
}

/** Your Claude plan's usage limits, as Claude Code reports them. */
export interface PlanUsage {
  available: boolean
  subscription: string | null
  windows: UsageWindow[]
  extra: { enabled: boolean; utilization: number | null; used: number | null; limit: number | null; currency: string | null } | null
  fetchedAt: number
  error?: string
}

/** A chat that matches a search, with a bit of context around the match. */
export interface ChatSearchHit {
  sessionId: string
  title: string
  projectId?: string
  updatedAt: number
  snippet: string
  matches: number
}

/** Browser version: the signed-in Photon account (not the Claude account). */
export interface WebUserInfo {
  id: string
  username: string
  name: string
  role: 'admin' | 'member' | 'guest'
  /** sees and can do everything in every chat and project */
  superAdmin?: boolean
  createdAt: number
  lastLoginAt?: number
  disabled: boolean
  expiresAt?: number
}

export interface WebSessionInfo {
  user: WebUserInfo
  version: string
  /** what an admin lets this person use on this device (Admin → Features) */
  features?: FeatureAccess
}
