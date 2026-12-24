// The renderer's API to the main process. Built over a transport so the same API works in the
// Electron window (preload, IPC) and in a browser (the self-hosted server mode).
import type { AppUpdateMode, AppUpdateStatus } from './appUpdate'
import type { CompanyCheck, CompanyStatus } from './company'
import type { Schedule, ScheduleInput } from './schedules'
import type { SyncStatus } from './sync'
import type { TerminalEvent, TerminalInfo } from './terminal'
import type { ChatGroup } from './vscode'
import type { Transcript, VoiceProvider, VoiceStatus } from './voice'
import type { ReplyVoice, SpokenAudio, TtsStatus } from './voiceChat'
import type {
  WebSessionInfo,
  NewChatOptions,
  QueuedMessage,
  AgentEvent,
  AppSettings,
  Attachment,
  AuthStatus,
  BackupResult,
  BackupStatus,
  ChatMessage,
  DesignExportResult,
  DesignInfo,
  LockStatus,
  McpServerEntry,
  McpTestResult,
  LoginEvent,
  PermissionDecision,
  PermissionModeUI,
  Artifact,
  ChatSearchHit,
  ExportRequest,
  ExportResult,
  GitStatus,
  ImportResult,
  MemoryItem,
  ModInfo,
  ObsidianVault,
  PlanUsage,
  Project,
  ProjectArtifactRef,
  ProjectContextUsage,
  RemoteSpawn,
  RemoteState,
  RewindPreview,
  RewindRequest,
  SendPayload,
  ChatActivity,
  ChatState,
  Effort,
  FileMatch,
  ModelOption,
  SessionMeta,
  VaultStatus,
  Engine
} from './types'
import type { DeepSeekInstallEvent, DeepSeekStatus } from './deepseek'
import type { FeatureAccess } from './features'
import type { OpenCodeDownloadEvent, OpenCodeStatus } from './opencode'
import type { CliEngineId, CliEngineInstallEvent, CliEngineStatus } from './cliEngines'
import type { ClaudeCodeInstallEvent, ClaudeCodeStatus } from './claudeCode'
import type { OwnSkillDraft, OwnState } from './ownExtensions'
import type { AvailablePlugin, ClaudeCodeMcpServer, McpAuthInfo, PluginAction, PluginActionResult, PluginState, SkillDraft, SkillInfo } from './extensions'

/** Memory after a change, plus the updated project when it was project memory. */
type MemoryState = { items: MemoryItem[]; project?: Project }

/** What can be changed about a chat. */
export type ChatPatch = Partial<Pick<SessionMeta, 'title' | 'cwd' | 'pinned' | 'projectId' | 'attempt' | 'group' | 'archived' | 'unread'>>

/** How the app reaches its backend: Electron IPC on the desktop, HTTP + server-sent events in the browser version. */
export interface ApiTransport {
  inv: <T>(channel: string, ...args: unknown[]) => Promise<T>
  on: <T>(channel: string, cb: (payload: T) => void) => () => void
  pathForFile: (f: File) => string
  filePaths: (files: File[]) => Promise<string[]>
  setZoom: (factor: number) => void
  platform: string
  web: boolean
}

/** The app's API, the same in both versions. */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function makeApi(t: ApiTransport) {
  const { inv, on } = t
  return {
    lockStatus: () => inv<LockStatus>('app:lockStatus'),
    resetData: () => inv<LockStatus>('app:resetData'),
    appInfo: () =>
      inv<{ version: string; platform: string; arch: string; electron: string; claudeBinary: string | null; userData: string; logFile: string }>('app:info'),

    authStatus: () => inv<AuthStatus>('auth:status'),
    login: () => inv<void>('auth:login'),
    loginInput: (text: string) => inv<void>('auth:loginInput', text),
    cancelLogin: () => inv<void>('auth:cancelLogin'),
    logout: () => inv<void>('auth:logout'),
    /** save a Console API key (checked in the main process; it's never sent back) */
    saveConsoleKey: (key: string) => inv<{ ok: boolean; error?: string; warning?: string }>('consoleKey:save', key),
    removeConsoleKey: () => inv<{ ok: boolean }>('consoleKey:remove'),
    saveOAuthToken: (token: string) => inv<{ ok: boolean; error?: string }>('oauthToken:save', token),
    removeOAuthToken: () => inv<{ ok: boolean }>('oauthToken:remove'),
    useApiKey: (key: string) => inv<{ ok: boolean; error?: string; warning?: string }>('auth:useApiKey', key),
    useDeepSeek: (key: string) => inv<{ ok: boolean; error?: string; warning?: string }>('auth:useDeepSeek', key),
    deepseekStatus: () => inv<DeepSeekStatus>('deepseek:status'),
    saveDeepSeekKey: (key: string) => inv<{ ok: boolean; error?: string; warning?: string }>('deepseek:saveKey', key),
    removeDeepSeekKey: () => inv<{ ok: boolean }>('deepseek:removeKey'),
    installDeepSeek: () => inv<void>('deepseek:install'),
    onDeepSeekInstall: (cb: (e: DeepSeekInstallEvent) => void) => on<DeepSeekInstallEvent>('deepseek:install', cb),
    deepseekModels: () => inv<{ value: string; displayName: string; description: string }[]>('deepseek:models'),
    useOpenCode: () => inv<{ ok: boolean; error?: string }>('auth:useOpenCode'),
    opencodeStatus: () => inv<OpenCodeStatus>('opencode:status'),
    downloadOpenCode: () => inv<void>('opencode:download'),
    onOpenCodeDownload: (cb: (e: OpenCodeDownloadEvent) => void) => on<OpenCodeDownloadEvent>('opencode:download', cb),
    opencodeModels: () => inv<{ value: string; displayName: string; description: string }[]>('opencode:models'),
    saveOpenCodeKey: (env: string, key: string) => inv<{ ok: boolean; error?: string }>('opencode:saveKey', env, key),
    removeOpenCodeKey: (env: string) => inv<{ ok: boolean }>('opencode:removeKey', env),
    companyStatus: () => inv<CompanyStatus>('company:status'),
    companyModels: () => inv<{ value: string; displayName: string; description: string }[]>('company:models'),
    saveCompanyKey: (key: string) => inv<{ ok: boolean; error?: string }>('company:saveKey', key),
    removeCompanyKey: () => inv<{ ok: boolean }>('company:removeKey'),
    checkCompany: () => inv<CompanyCheck>('company:check'),
    claudeCodeStatus: () => inv<ClaudeCodeStatus>('claudeCode:status'),
    installClaudeCode: (version?: string) => inv<void>('claudeCode:install', version),
    onClaudeCodeInstall: (cb: (e: ClaudeCodeInstallEvent) => void) => on<ClaudeCodeInstallEvent>('claudeCode:install', cb),
    checkClaudeCode: () => inv<{ ok: boolean }>('claudeCode:checkNow'),
    engineStatus: (engine: CliEngineId) => inv<CliEngineStatus>('engines:status', engine),
    installEngine: (engine: CliEngineId, version?: string) => inv<void>('engines:install', engine, version),
    onEngineInstall: (cb: (e: CliEngineInstallEvent) => void) => on<CliEngineInstallEvent>('engines:install', cb),
    engineModels: (engine: CliEngineId) => inv<{ value: string; displayName: string; description: string }[]>('engines:models', engine),
    engineUpdates: () => inv<{ engine: CliEngineId; version: string; latest: string }[]>('engines:updates'),
    checkEngineUpdates: () => inv<{ ok: boolean }>('engines:checkNow'),
    saveEngineKey: (engine: CliEngineId, env: string, key: string) => inv<{ ok: boolean; error?: string }>('engines:saveKey', engine, env, key),
    removeEngineKey: (engine: CliEngineId, env: string) => inv<{ ok: boolean }>('engines:removeKey', engine, env),
    signInEngine: (engine: CliEngineId) => inv<{ ok: boolean; error?: string }>('engines:signIn', engine),
    /** the desktop app's own updates (Settings → General); the account app has these on window.photonDesktop */
    updateStatus: () => inv<AppUpdateStatus>('update:status'),
    checkForUpdates: () => inv<AppUpdateStatus>('update:check'),
    downloadUpdate: () => inv<AppUpdateStatus>('update:download'),
    restartToUpdate: () => inv<void>('update:restart'),
    setUpdateMode: (mode: AppUpdateMode) => inv<AppUpdateStatus>('update:setMode', mode),
    openReleasePage: () => inv<void>('update:openReleasePage'),
    onUpdateStatus: (cb: (s: AppUpdateStatus) => void) => on<AppUpdateStatus>('update:status', cb),
    onLogin: (cb: (e: LoginEvent) => void) => on<LoginEvent>('login:event', cb),

    getSettings: () => inv<AppSettings>('settings:get'),
    setSettings: (patch: Partial<AppSettings>) => inv<AppSettings>('settings:set', patch),

    listSessions: () => inv<SessionMeta[]>('sessions:list'),
    createSession: (cwd?: string, projectId?: string, design?: DesignInfo, opts?: NewChatOptions) => inv<SessionMeta>('sessions:create', cwd, projectId, design, opts),
    deleteSession: (id: string) => inv<void>('sessions:delete', id),
    updateSession: (id: string, patch: ChatPatch) => inv<SessionMeta>('sessions:update', id, patch),
    history: (id: string) => inv<ChatMessage[]>('sessions:history', id),
    isRunning: (id: string) => inv<boolean>('sessions:running', id),

    /** chats that are busy, and every question waiting for you */
    chatActivity: () => inv<ChatActivity>('sessions:activity'),
    /** what one chat is doing now: running, waiting messages, context, tasks */
    chatState: (id: string) => inv<ChatState>('chat:state', id),
    /** your own groups in VS Code's Chats list */
    chatGroups: () => inv<ChatGroup[]>('groups:list'),
    saveChatGroups: (groups: ChatGroup[]) => inv<ChatGroup[]>('groups:save', groups),

    send: (p: SendPayload) => inv<void>('chat:send', p),
    interrupt: (id: string) => inv<void>('chat:interrupt', id),
    /** messages waiting for the current reply to finish */
    queued: (id: string) => inv<QueuedMessage[]>('chat:queued', id),
    unqueue: (id: string, queuedId: string) => inv<void>('chat:unqueue', id, queuedId),
    /** stop the reply and send this waiting message now (the others keep waiting) */
    sendNow: (id: string, queuedId: string) => inv<void>('chat:sendNow', id, queuedId),
    /** how hard Claude thinks in this chat ('' = your setting) */
    setEffort: (id: string, effort: '' | Effort) => inv<void>('chat:setEffort', id, effort),
    /** a copy of the chat to carry on in: all of it, or up to just before one of your messages */
    forkChat: (id: string, messageId?: string) => inv<SessionMeta>('chat:fork', id, messageId),
    /** move the running command or subagent to the background (all of them without a tool call id) */
    runInBackground: (id: string, toolUseId?: string) => inv<boolean>('chat:background', id, toolUseId),
    stopTask: (id: string, taskId: string) => inv<void>('chat:stopTask', id, taskId),
    /** files and folders in the chat's folder that match */
    searchFiles: (id: string, query: string) => inv<FileMatch[]>('files:search', id, query),
    respond: (sessionId: string, requestId: string, d: PermissionDecision & { switchMode?: PermissionModeUI }) =>
      inv<void>('chat:respond', sessionId, requestId, d),
    setMode: (id: string, mode: PermissionModeUI) => inv<void>('chat:setMode', id, mode),
    setModel: (id: string, model: string) => inv<void>('chat:setModel', id, model),
    setEngine: (id: string, engine: Engine) => inv<SessionMeta>('chat:setEngine', id, engine),
    setDirs: (id: string, dirs: string[]) => inv<void>('chat:setDirs', id, dirs),
    listModels: () => inv<ModelOption[]>('models:list'),
    rewindPreview: (id: string, messageId: string) => inv<RewindPreview>('chat:rewindPreview', id, messageId),
    rewind: (id: string, req: RewindRequest) =>
      inv<{ ok: boolean; error?: string; text?: string; filesChanged?: number }>('chat:rewind', id, req),
    /** carry on from an earlier version of one of your messages (the one shown with the 1 / 2 switcher) */
    continueVersion: (id: string, messageId: string, index: number) => inv<{ ok: boolean; error?: string }>('chat:continueVersion', id, messageId, index),
    toggleMcp: (id: string, name: string, enabled: boolean) => inv<void>('mcp:toggle', id, name, enabled),
    reconnectMcp: (id: string, name: string) => inv<void>('mcp:reconnect', id, name),
    refreshMcp: (id: string) => inv<void>('mcp:refresh', id),
    onEvent: (cb: (e: AgentEvent) => void) => on<AgentEvent>('agent:event', cb),

    pickFolder: (title?: string) => inv<string | null>('dialog:pickFolder', title),
    pickFiles: () => inv<string[]>('dialog:pickFiles'),
    readImages: (paths: string[]) => inv<Attachment[]>('files:readImages', paths),
    /** Absolute path of a file dropped or pasted into the window */
    pathForFile: t.pathForFile,
    /** Server paths for dropped files (uploaded first in the browser version) */
    filePaths: t.filePaths,
    openPath: (p: string) => inv<string>('shell:openPath', p),
    openExternal: (url: string) => inv<void>('shell:openExternal', url),
    revealLog: () => inv<void>('log:reveal'),
    logError: (message: string) => inv<void>('log:renderer', message),
    gitStatus: (cwd: string) => inv<GitStatus | null>('git:status', cwd),
    remoteState: () => inv<RemoteState>('remote:state'),
    remoteStart: (opts: { cwd: string; name?: string; spawn: RemoteSpawn; permissionMode?: string }) => inv<RemoteState>('remote:start', opts),
    remoteStop: () => inv<void>('remote:stop'),
    remoteConsent: (yes: boolean) => inv<void>('remote:consent', yes),
    remoteTrust: () => inv<RemoteState>('remote:trust'),
    onRemote: (cb: (s: RemoteState) => void) => on<RemoteState>('remote:changed', cb),
    testMcpServer: (entry: McpServerEntry) => inv<McpTestResult>('mcp:test', entry),
    signInMcp: (url: string) => inv<{ ok: boolean; error?: string }>('mcp:signIn', url),
    cancelMcpSignIn: () => inv<void>('mcp:cancelSignIn'),
    signOutMcp: (url: string) => inv<void>('mcp:signOut', url),
    mcpAuth: () => inv<McpAuthInfo[]>('mcp:auth'),
    claudeCodeMcpServers: () => inv<ClaudeCodeMcpServer[]>('mcp:claudeCode'),
    listSkills: () => inv<SkillInfo[]>('skills:list'),
    readSkill: (dir: string) => inv<SkillDraft>('skills:read', dir),
    saveSkill: (d: SkillDraft) => inv<{ ok: true; dir: string } | { ok: false; error: string }>('skills:save', d),
    deleteSkill: (dir: string) => inv<{ ok: boolean; error?: string }>('skills:delete', dir),
    /** from: a folder or .zip/.skill file; null asks with a file dialog (null back if you cancel) */
    importSkill: (from: string | null, replace?: boolean) =>
      inv<({ ok: true; name: string } | { ok: false; error: string; exists?: string }) & { from: string } | null>('skills:import', from, replace),
    revealSkills: () => inv<string>('skills:reveal'),
    pluginState: () => inv<PluginState>('plugins:state'),
    availablePlugins: () => inv<{ plugins: AvailablePlugin[]; error?: string }>('plugins:available'),
    pluginAction: (a: PluginAction) => inv<PluginActionResult>('plugins:action', a),
    // browser version: your own skills, plugins and connectors (only you see them; only your chats use them)
    ownState: () => inv<OwnState>('own:state'),
    ownReadSkill: (name: string) => inv<OwnSkillDraft>('own:readSkill', name),
    ownSaveSkill: (d: OwnSkillDraft) => inv<{ ok: true } | { ok: false; error: string }>('own:saveSkill', d),
    ownDeleteSkill: (name: string) => inv<{ ok: boolean; error?: string }>('own:deleteSkill', name),
    ownSaveConnector: (name: string, entry: McpServerEntry, original?: string) => inv<{ ok: true } | { ok: false; error: string }>('own:saveConnector', name, entry, original),
    ownRemoveConnector: (name: string) => inv<{ ok: boolean }>('own:removeConnector', name),
    ownToggleConnector: (name: string, enabled: boolean) => inv<{ ok: boolean }>('own:toggleConnector', name, enabled),
    ownAvailablePlugins: () => inv<{ plugins: AvailablePlugin[]; error?: string }>('own:availablePlugins'),
    ownPluginAction: (a: PluginAction) => inv<PluginActionResult>('own:pluginAction', a),
    createWorktree: (sessionId: string, name: string) => inv<SessionMeta>('git:worktree', sessionId, name),
    /** remove the worktree a try ran in (its branch stays) */
    removeAttemptWorktree: (sessionId: string) => inv<void>('git:removeAttempt', sessionId),
    openInEditor: (path: string) => inv<void>('files:openInEditor', path),
    setWindowTheme: (dark: boolean, colors?: { color?: string; symbolColor?: string }) => inv<void>('window:theme', dark, colors),
    /** whole-window zoom (Settings → Appearance) */
    setZoom: (factor: number) => t.setZoom(Math.min(1.4, Math.max(0.8, Number(factor) || 1))),
    listMods: () => inv<ModInfo[]>('mods:list'),
    openModsFolder: () => inv<string>('mods:openFolder'),
    createExampleMod: () => inv<string>('mods:createExample'),

    listArtifacts: (sessionId: string) => inv<Artifact[]>('artifacts:list', sessionId),
    saveArtifact: (sessionId: string, artifactId: string, version: number) => inv<boolean>('artifacts:save', sessionId, artifactId, version),

    listProjects: () => inv<Project[]>('projects:list'),
    createProject: (input: { name: string; description?: string; cwd?: string; icon?: string; color?: string }) => inv<Project>('projects:create', input),
    addProjectDir: (id: string, folder?: string) => inv<Project | null>('projects:addDir', id, folder),
    removeProjectDir: (id: string, folder: string) => inv<Project>('projects:removeDir', id, folder),
    setProjectMainDir: (id: string) => inv<Project | null>('projects:setMainDir', id),
    updateProject: (id: string, patch: Partial<Pick<Project, 'name' | 'description' | 'instructions' | 'cwd' | 'pinned' | 'icon' | 'color'>>) =>
      inv<Project>('projects:update', id, patch),
    deleteProject: (id: string) => inv<void>('projects:delete', id),
    addProjectFiles: (id: string, paths: string[]) => inv<{ project: Project; skipped: string[] }>('projects:addFiles', id, paths),
    addProjectFolder: (id: string) => inv<Project | null>('projects:addFolder', id),
    addKnowledgePaths: (id: string, paths: string[]) => inv<{ project: Project; skipped: string[] }>('projects:addKnowledgePaths', id, paths),
    removeProjectFolder: (id: string, folder: string) => inv<Project>('projects:removeFolder', id, folder),
    obsidianVaults: () => inv<ObsidianVault[]>('obsidian:vaults'),
    obsidianStatus: () => inv<VaultStatus>('obsidian:status'),
    openInObsidian: (path?: string) => inv<void>('obsidian:open', path),
    openChatInObsidian: (sessionId: string) => inv<boolean>('obsidian:openChat', sessionId),
    saveAllToVault: () => inv<number>('obsidian:saveAll'),
    removeProjectFile: (id: string, fileId: string) => inv<Project>('projects:removeFile', id, fileId),
    projectArtifacts: (id: string) => inv<ProjectArtifactRef[]>('projects:artifacts', id),
    allArtifacts: () => inv<ProjectArtifactRef[]>('artifacts:all'),
    openArtifactInBrowser: (sessionId: string, artifactId: string, version?: number) => inv<boolean>('artifacts:openInBrowser', sessionId, artifactId, version),
    /** one frame as PDF or PNG: exactly width × height when `exact` (a fixed-size frame), else the whole page */
    exportDesign: (sessionId: string, artifactId: string, version: number, format: 'pdf' | 'png', width: number, height?: number, exact?: boolean) =>
      inv<DesignExportResult>('design:export', sessionId, artifactId, version, format, width, height, exact),
    /** every frame as one PDF, a page per frame */
    exportDesignAll: (sessionId: string, items: { artifactId: string; version: number; width: number; height: number }[]) =>
      inv<DesignExportResult>('design:exportAll', sessionId, items),
    /** a new chat in this folder that can read the design, to build it in code */
    designHandoff: (sessionId: string, artifactId: string, version: number, folder: string) =>
      inv<{ meta: SessionMeta; path: string }>('design:handoff', sessionId, artifactId, version, folder),
    projectContext: (id: string) => inv<ProjectContextUsage | null>('projects:context', id),

    /** Scheduled tasks (in the browser version, each person's own) */
    schedules: () => inv<Schedule[]>('schedules:list'),
    saveSchedule: (input: ScheduleInput) => inv<Schedule>('schedules:save', input),
    deleteSchedule: (id: string) => inv<void>('schedules:delete', id),
    runSchedule: (id: string) => inv<string>('schedules:runNow', id),
    /** Voice typing: Whisper runs on this computer (the server, in the browser version), or Gemini, Groq or our own Whisper server where allowed */
    voiceStatus: () => inv<VoiceStatus>('voice:status'),
    prepareVoice: () => inv<VoiceStatus>('voice:prepare'),
    /** 16 kHz mono 16-bit PCM, base64 → text (and who wrote it out) */
    transcribe: (pcm: string, language?: string, provider?: VoiceProvider) => inv<Transcript>('voice:transcribe', pcm, language, provider),
    /** admin: a Gemini or Groq API key for voice typing (kept on the server, never read back) */
    saveVoiceKey: (provider: 'gemini' | 'groq' | 'server', key: string) => inv<VoiceStatus>('voice:saveKey', provider, key),
    removeVoiceKey: (provider: 'gemini' | 'groq' | 'server') => inv<VoiceStatus>('voice:removeKey', provider),
    /** admin: send a moment of silence to your own Whisper server, to see that it answers */
    checkVoiceServer: () => inv<{ ok: boolean; ms: number; error?: string }>('voice:checkServer'),
    onVoiceStatus: (cb: (s: VoiceStatus) => void) => on<VoiceStatus>('voice:status', cb),
    /** Voice chat: a reply read aloud by Photon's own voice or Gemini (or "use the device's voice", with why) */
    speak: (text: string, provider: ReplyVoice, voice?: string, speed?: number, tamilVoice?: string, malayalamVoice?: string) =>
      inv<SpokenAudio>('voice:speak', text, provider, voice, speed, tamilVoice, malayalamVoice),
    /** admin: see that our own speech server answers (and whether it has Tamil) */
    checkSpeechServer: () => inv<{ ok: boolean; ms: number; tamil?: boolean; malayalam?: boolean; error?: string }>('voice:checkSpeechServer'),
    ttsStatus: () => inv<TtsStatus>('voice:ttsStatus'),
    prepareTts: () => inv<TtsStatus>('voice:prepareTts'),
    onTtsStatus: (cb: (s: TtsStatus) => void) => on<TtsStatus>('voice:ttsStatus', cb),
    /** a scheduled task changed or ran */
    onSchedulesChanged: (cb: () => void) => on<unknown>('schedules:changed', () => cb()),

    /** Memory: projectId null = global memory */
    globalMemory: () => inv<MemoryItem[]>('memory:global'),
    addMemory: (projectId: string | null, text: string) => inv<MemoryState>('memory:add', projectId, text),
    editMemory: (projectId: string | null, id: string, text: string) => inv<MemoryState>('memory:edit', projectId, id, text),
    removeMemory: (projectId: string | null, id: string) => inv<MemoryState>('memory:remove', projectId, id),
    clearMemory: (projectId: string | null) => inv<MemoryState>('memory:clear', projectId),

    usage: () => inv<PlanUsage>('usage:get'),
    searchChats: (query: string) => inv<ChatSearchHit[]>('search:chats', query),
    copyImage: (sessionId: string, id: string) => inv<boolean>('image:copy', sessionId, id),
    saveImage: (sessionId: string, id: string) => inv<{ ok: boolean; path?: string }>('image:save', sessionId, id),
    setStyle: (id: string, style: string) => inv<void>('chat:setStyle', id, style),
    shortcutStatus: () => inv<{ accelerator: string; ok: boolean }>('shortcut:status'),
    /** a notification was clicked: show that chat */
    onOpenSession: (cb: (sessionId: string) => void) => on<string>('app:open-session', cb),
    /** the global shortcut was pressed */
    onNewChat: (cb: () => void) => on<null>('app:new-chat', () => cb()),

    exportData: (req: ExportRequest) => inv<ExportResult>('export:run', req),
    revealFile: (path: string) => inv<void>('export:reveal', path),
    importData: () => inv<ImportResult>('import:run'),
    importWithPassword: (password: string) => inv<ImportResult>('import:withPassword', password),
    cancelImport: () => inv<void>('import:cancel'),
    backupStatus: () => inv<BackupStatus>('backup:status'),
    setBackupPassword: (password: string | null) => inv<BackupStatus>('backup:setPassword', password),
    backupNow: () => inv<BackupResult>('backup:runNow'),
    backupSaveAs: (password: string) => inv<BackupResult>('backup:saveAs', password),
    /** desktop app: chat sync with your server (Settings → Sync) */
    syncStatus: () => inv<SyncStatus>('sync:status'),
    syncConnect: (url: string, key: string) => inv<SyncStatus>('sync:connect', url, key),
    /** sign in on the server's page in your browser (no key to copy) */
    syncSignIn: (url: string) => inv<SyncStatus>('sync:signIn', url),
    syncCancelSignIn: () => inv<void>('sync:cancelSignIn'),
    syncDisconnect: () => inv<SyncStatus>('sync:disconnect'),
    syncNow: () => inv<SyncStatus>('sync:now'),
    onSyncStatus: (cb: (s: SyncStatus) => void) => on<SyncStatus>('sync:status', cb),
    // ---- the integrated terminal (browser version: admins only, on the server)
    terminalOpen: (opts: { cwd?: string; cols?: number; rows?: number }) => inv<TerminalInfo>('terminal:open', opts),
    terminalList: () => inv<TerminalInfo[]>('terminal:list'),
    terminalAttach: (id: string) => inv<{ info: TerminalInfo; buffer: string; end: number }>('terminal:attach', id),
    terminalWrite: (id: string, data: string) => inv<void>('terminal:write', id, data),
    terminalResize: (id: string, cols: number, rows: number) => inv<void>('terminal:resize', id, cols, rows),
    terminalClose: (id: string) => inv<void>('terminal:close', id),
    onTerminal: (cb: (e: TerminalEvent) => void) => on<TerminalEvent>('terminal:event', cb),
    /** browser version only: who is signed in to Photon here, and their role */
    webSession: () => inv<WebSessionInfo | null>('web:session'),
    /** browser version: an admin changed what this person may use here (Admin → Features) */
    onFeatures: (cb: (a: FeatureAccess) => void) => on<FeatureAccess>('web:features', cb),
    platform: t.platform,
    /** true in the browser version (served by server mode) */
    isWeb: t.web
  }
}

export type Api = ReturnType<typeof makeApi>


