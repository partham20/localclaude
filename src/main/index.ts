import { app, BrowserWindow, clipboard, ClipboardItem, dialog, globalShortcut, ipcMain, nativeImage, nativeTheme, Notification, protocol, screen, shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { artifactExt, safeFileName } from '../shared/format'
import type { ChatPatch } from '../shared/api'
import { archiveDays, cleanGroups, cleanVscode } from '../shared/vscode'
import {
  DEFAULT_EXPORT_OPTIONS,
  type AgentEvent,
  type AppSettings,
  type Attachment,
  type BackupResult,
  type BackupStatus,
  type ExportRequest,
  type ExportResult,
  type GitStatus,
  type ImportResult,
  type McpServerEntry,
  type MemoryItem,
  type PermissionDecision,
  type PermissionModeUI,
  type Project,
  type ProjectArtifactRef,
  type RemoteSpawn,
  type RewindRequest,
  type SendPayload,
  type SessionMeta,
  type VaultStatus,
  type DesignExportResult,
  type DesignInfo,
  type NewChatOptions
} from '../shared/types'
import { SessionManager } from './agent'
import { Scheduler } from './schedules'
import { Voice } from './voice'
import { Tts } from './tts'
import type { ReplyVoice } from '../shared/voiceChat'
import type { VoiceProvider } from '../shared/voice'
import type { ScheduleInput } from '../shared/schedules'
import { renderArtifactPage } from './artifacts'
import { DRAFT_PAGE, withDesignBridge } from './design'
import { exportDesign, exportFramesPdf } from './designExport'
import { BACKUP_EXT, MIN_PASSWORD, backupDue, backupFileName, createBackup, decryptBackup, isEncryptedBackup, writeBackupTo } from './backup'
import {
  authStatus,
  cancelLogin,
  checkConsoleKey,
  cleanConsoleKey,
  cleanOAuthToken,
  logout,
  resolveClaudeBinary,
  sendLoginInput,
  setApiKeyOnly,
  setFakeSignedIn,
  setSavedConsoleKey,
  setClaudeBinaryOverride,
  setSavedOAuthToken,
  signInTravels,
  startLogin,
  subscriptionEnv
} from './claude'
import { normalizeAppearance } from '../shared/customize'
import { upgradeDefaults } from '../shared/defaults'
import { createExampleMod, listMods, openModsFolder, serveModFile } from './mods'
import { stopComputerHelper } from './computer'
import { attachContextMenu } from './contextMenu'
import { createWorktree, removeAttemptWorktree, gitStatus } from './git'
import { codexOn, isLocalUrl } from '../shared/codex'
import { testMcpServer } from './mcpCheck'
import { IMAGE_EXT, sniffImageType, thumbnail } from './images'
import { KnowledgeService } from './knowledge'
import { Meaning } from './meaning'
import { fakeRemoteCommand } from './fakeRemote'
import { RemoteControl } from './remoteControl'
import { captureMainProcess, log, logFile } from './log'
import { VaultSync, activeVault, detectVaults, obsidianUri } from './obsidian'
import { notificationFor } from './notify'
import { generateTitle } from './titles'
import { fitToScreens, loadWindowState, trackWindowState } from './windowState'
import { buildChatsExport, buildFullExport, buildProjectExport, chatMarkdown, importBackup, projectContext, readBackup } from './exporter'
import { addMemory, editMemory, getMemory, removeMemory, setMemory } from './memory'
import {
  addProjectDir,
  addProjectFiles,
  addProjectFolder,
  createProject,
  removeProjectDir,
  removeProjectFile,
  removeProjectFolder,
  setProjectMainDir,
  updateProject
} from './projects'
import { SecureStore } from './store'
import { checkDeepSeekKey, cleanDeepSeekKey, deepseekKeySource, deepseekStatus, installDsh } from './deepseek'
import { cleanOpenCodeKey, downloadOpenCode, findOpenCode, opencodeStatus } from './opencode'
import { chooseClaudeCode, claudeCodeStatus, installClaudeCode, latestClaudeCode } from './claudeCode'
import { cliStatus, installCli, latestVersion, signInCodex } from './cliEngines'
import { CLI_ENGINES, CLI_ENGINE_IDS, isCliEngine } from '../shared/cliEngines'
import { cleanCompany, cleanCompanyKey, companyModelMenu, companyReady, companySettings } from '../shared/company'
import { checkCompany, companyStatus, setCompanyKeyOwner } from './company'
import type { Engine } from '../shared/types'
import { createZip } from './zip'
import { availablePlugins, claudeCodeMcpServers, claudeDir, deleteSkill, importSkill, listSkills, pluginAction, pluginState, readSkillFile, saveSkill } from './extensions'
import { cancelMcpSignIn, mcpAuthInfo, refreshMcpTokens, signInMcp, signOutMcp, withMcpAuth } from './mcpAuth'
import type { PluginAction, SkillDraft } from '../shared/extensions'
import { isAvatarImage } from '../shared/avatar'
import { WebServer, type Handler, type ProtocolHandler } from './server'
import { installDesktopStandIns } from './server/desktop'
import { serverConfig } from './server/config'
import { TerminalManager } from './terminals'
import { ChatSyncSide } from './chatSync'
import { SyncController } from './syncController'
import { cancelBrowserSignIn, signInWithBrowser } from './connectBrowser'
import { transcriptExists as claudeTranscriptExists } from './transcripts'
import { accountUrl, focusAccountWindow, openAccountWindow } from './accountWindow'
import { AppUpdates, accountUpdates, updateEnv } from './appUpdate'
import { cleanUpdateMode, type AppUpdateMode } from '../shared/appUpdate'

// Artifact previews load from artifact://view/<chat>/<artifact>/<version> in a sandboxed frame;
// chat images from lcimg://chat/<chat>/<image> (decrypted on request).
protocol.registerSchemesAsPrivileged([
  { scheme: 'artifact', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'lcimg', privileges: { standard: true, secure: true } },
  // mod scripts (and what they import), only for mods that are switched on
  { scheme: 'lcmod', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
])

const __dirname = fileURLToPath(new URL('.', import.meta.url))

app.setName('Photon')
// The app was called LocalClaude, and its data folder keeps that name so existing installs find their chats.
app.setPath('userData', join(app.getPath('appData'), 'LocalClaude'))
/** Server mode: no window; the app is served to a browser (see src/main/server). */
const SERVER = serverConfig()
if (SERVER) process.env.LOCALCLAUDE_MACHINE_ID = SERVER.machineId
if (SERVER) app.disableHardwareAcceleration()
// A separate data folder, e.g. for a test profile (must happen before the store reads the path).
if (process.env.LOCALCLAUDE_USER_DATA) app.setPath('userData', process.env.LOCALCLAUDE_USER_DATA)
if (!app.requestSingleInstanceLock()) app.quit()
// Windows groups notifications by this id; it matches the installer's appId.
if (process.platform === 'win32') app.setAppUserModelId('com.parthasarathym.localclaude')
/** End-to-end tests: hidden window, no global shortcut, no notifications. */
const TEST_MODE = !!process.env.LOCALCLAUDE_TEST_MODE
/**
 * The desktop app signs in to your Photon account, like the website, phone and VS Code (see accountWindow.ts),
 * and runs nothing else on this computer. Null: the local app (--local, development and tests).
 */
const ACCOUNT = SERVER ? null : accountUrl({ argv: process.argv, env: process.env, userData: app.getPath('userData') })
captureMainProcess()

let win: BrowserWindow | null = null
const store = new SecureStore()
/** updating the app itself (Settings → General); never in server mode, development or tests */
let appUpdates: AppUpdates | null = null
let manager: SessionManager
let web: WebServer | null = null
/** chat sync with your server (desktop only) */
let chatSync: SyncController | null = null
/** scheduled tasks: a new chat with a prompt at set times */
const scheduler = new Scheduler({
  load: () => store.getSchedules(),
  save: (list) => store.setSchedules(list),
  blocked: (s) => (s.owner && web ? web.scheduleBlocked(s.owner, s.deviceId, !!s.research) : null),
  run: async (s) => {
    // a follow-up, or a task that carries on in the same chat: send it there while that chat is still here
    const same = s.chatId ?? (s.sameChat ? s.lastChatId : undefined)
    if (same && store.getSession(same)) {
      manager.send({ sessionId: same, text: s.prompt, attachments: [], research: s.research || undefined })
      return same
    }
    if (s.chatId) throw new Error('The chat for this follow-up was deleted.')
    const meta = manager.create(s.cwd, s.projectId)
    manager.updateMeta(meta.id, { title: s.title })
    // the browser version: the chat is its owner's, with their settings
    if (s.owner && web) await web.adoptChat(meta.id, s.owner, s.deviceId)
    manager.send({ sessionId: meta.id, text: s.prompt, attachments: [], research: s.research || undefined })
    return meta.id
  },
  onChange: (s) => send('schedules:changed', s.owner ? { id: s.id, owner: s.owner } : { id: s.id })
})
// voice typing: Whisper on this computer (the server, in server mode), downloaded on first use, or
// Gemini or Groq with a key the admin added (the keys stay here and are never sent to the app)
const voice = new Voice({
  cacheDir: join(app.getPath('userData'), 'models'),
  model: () => store.getSettings().voiceModel ?? 'base',
  onStatus: (s) => send('voice:status', s),
  keys: (p) => store.getVoiceKey(p),
  models: () => ({ gemini: store.getSettings().voiceGeminiModel, groq: store.getSettings().voiceGroqModel }),
  // the admin's own Whisper server (e.g. large-v3 on a GPU computer), if they set one
  server: () => ({ url: store.getSettings().voiceServerUrl, model: store.getSettings().voiceServerModel, key: store.getVoiceKey('server') })
})
// voice chat's spoken replies: Supertonic on this computer (downloaded on first use) or Gemini with the
// same key as voice typing; the device's own voices are the app's business
const tts = new Tts({
  cacheDir: join(app.getPath('userData'), 'models'),
  onStatus: (s) => send('voice:ttsStatus', s),
  geminiKey: () => store.getVoiceKey('gemini'),
  geminiModel: () => store.getSettings().ttsGeminiModel,
  // our own speech server (Kokoro and Indic Parler on a GPU computer), if the admin set one
  server: () => store.getSettings().ttsServerUrl
})
// the integrated terminal: shells in the chat's folder (on the server, in server mode)
const terminals = new TerminalManager((e) => send('terminal:event', e))
/** Every IPC handler, so server mode can answer the same calls over HTTP. */
const handlers = new Map<string, Handler>()
/** artifact://, lcimg:// and lcmod:// handlers, also served over HTTP in server mode. */
const protocols: Record<string, ProtocolHandler> = {}

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  web?.broadcast(channel, payload)
}

function serveProtocol(scheme: string, fn: ProtocolHandler): void {
  protocols[scheme] = fn
  protocol.handle(scheme, fn)
}

const TITLE_BAR_HEIGHT = 44

function titleBarColors(dark: boolean): { color: string; symbolColor: string; height: number } {
  return dark ? { color: '#1a1a19', symbolColor: '#d9d7cf', height: TITLE_BAR_HEIGHT } : { color: '#f5f4ee', symbolColor: '#3d3c38', height: TITLE_BAR_HEIGHT }
}

const windowStateFile = (): string => join(app.getPath('userData'), 'window-state.json')

function createWindow(): void {
  const state = fitToScreens(
    loadWindowState(windowStateFile()),
    screen.getAllDisplays().map((d) => d.workArea)
  )
  win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 760,
    minHeight: 520,
    title: 'Photon',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1c' : '#faf9f5',
    autoHideMenuBar: true,
    // Frameless like the Claude app: the page draws its own top bar; Windows/Linux keep native window buttons.
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarColors(nativeTheme.shouldUseDarkColors),
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // the app preview (Settings → Coding agent): your dev server, in a <webview> checked below
      webviewTag: true,
      // tests render without showing a window (and can still take screenshots)
      offscreen: TEST_MODE
    }
  })
  win.once('ready-to-show', () => {
    if (TEST_MODE) return
    if (state.maximized) win?.maximize()
    win?.show()
  })
  trackWindowState(win, windowStateFile())
  attachContextMenu(win, !!process.env.ELECTRON_RENDERER_URL)
  win.on('focus', () => win?.flashFrame(false))

  // Never navigate the app window away; open links in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (isAppPage(url)) return
    // anything else (a link, a dropped file, http://localhost.evil.com) never loads in the app window: it has window.api
    e.preventDefault()
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
  })

  // The app preview shows only addresses on this computer, with no Node and no preload; links elsewhere
  // open in your browser, and it can't open windows.
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    delete prefs.preload
    prefs.nodeIntegration = false
    prefs.nodeIntegrationInSubFrames = false
    prefs.contextIsolation = true
    prefs.sandbox = true
    if (!isLocalUrl(params.src ?? '') || !codexOn(store.getSettings(), 'appPreview')) e.preventDefault()
  })
  win.webContents.on('did-attach-webview', (_e, wc) => {
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    wc.on('will-navigate', (e, url) => {
      if (isLocalUrl(url)) return
      e.preventDefault()
      if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    })
    wc.on('will-redirect', (e, url) => {
      if (!isLocalUrl(url)) e.preventDefault()
    })
  })

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

/** Register an IPC handler that refuses to run while the app data is locked to another machine. */
function handle(channel: string, fn: (...args: never[]) => unknown, allowLocked = false): void {
  const run = (...args: unknown[]): unknown => {
    if (!allowLocked && !store.lock.ok) throw new Error('App is locked: data belongs to another machine')
    return (fn as (...a: unknown[]) => unknown)(...args)
  }
  handlers.set(channel, run)
  ipcMain.handle(channel, (_e, ...args) => run(...args))
}

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp'
}

function registerIpc(): void {
  // ---- app / lock
  handle('app:lockStatus', () => store.lock, true)
  handle(
    'app:resetData',
    () => {
      manager?.shutdownAll()
      setSavedConsoleKey(undefined)
      setSavedOAuthToken(undefined)
      setApiKeyOnly(false)
      return store.reset()
    },
    true
  )
  handle(
    'app:info',
    () => ({
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      claudeBinary: resolveClaudeBinary() ?? null,
      userData: app.getPath('userData'),
      logFile: logFile()
    }),
    true
  )
  handle('log:reveal', () => shell.showItemInFolder(logFile()), true)
  handle('log:renderer', (message: string) => log('error', `[window] ${String(message).slice(0, 4000)}`), true)

  // ---- auth (your Claude subscription, via Claude Code's own login)
  handle('auth:status', async () => ({ ...(await authStatus()), deepseekKey: deepseekKeySource(store), opencodeReady: !!findOpenCode(store.getSettings()) }))

  // ---- DeepSeek Harness: its API key (encrypted vault, never sent back), finding and installing dsh
  const saveDeepSeekKey = async (raw: string): Promise<{ ok: boolean; error?: string; warning?: string }> => {
    const c = cleanDeepSeekKey(raw)
    if ('error' in c) return { ok: false, error: c.error }
    const check = process.env.LOCALCLAUDE_FAKE_AGENT || process.env.LOCALCLAUDE_DSH ? { ok: true as const } : await checkDeepSeekKey(c.key)
    if (!check.ok) return check
    store.setDeepSeekKey(c.key)
    manager.restartAllSoon()
    log('info', 'DeepSeek API key saved')
    return { ok: true, warning: 'warning' in check ? check.warning : undefined }
  }
  handle('deepseek:status', () => deepseekStatus(store, store.getSettings()))
  handle('deepseek:saveKey', (raw: string) => saveDeepSeekKey(raw))
  handle('deepseek:removeKey', () => {
    store.setDeepSeekKey(undefined)
    if (store.getSettings().signInMethod === 'deepseek') store.setSettings({ signInMethod: '' })
    manager.restartAllSoon()
    log('info', 'DeepSeek API key removed')
    return { ok: true }
  })
  handle('deepseek:install', () => installDsh((e) => send('deepseek:install', e)))
  handle('deepseek:models', () => manager.deepseekModels)
  // ---- OpenCode: finding and downloading it, and the provider keys it gets (encrypted vault, never sent back)
  handle('opencode:status', () => opencodeStatus(store, store.getSettings()))
  handle('opencode:download', () => void downloadOpenCode((e) => send('opencode:download', e)))
  handle('opencode:models', () => manager.opencodeModels)
  handle('opencode:saveKey', (env: string, raw: string) => {
    const c = cleanOpenCodeKey(env, raw)
    if ('error' in c) return { ok: false, error: c.error }
    store.setOpenCodeKey(c.env, c.key)
    log('info', `OpenCode key saved (${c.env})`)
    // idle OpenCode chats start again with it, so its models show up
    manager.restartIdle()
    return { ok: true }
  })
  handle('opencode:removeKey', (env: string) => {
    store.setOpenCodeKey(env, undefined)
    log('info', `OpenCode key removed (${env})`)
    manager.restartIdle()
    return { ok: true }
  })
  // ---- the company model: the admin's setup is in Settings; each person's own key (encrypted vault, never sent back).
  // In the browser version the server adds whose key it is as the last argument (see server/index.ts).
  const keyOwner = (owner: unknown): string => (typeof owner === 'string' ? owner : '')
  handle('company:status', (owner?: string) => companyStatus(store, store.getSettings(), keyOwner(owner)))
  handle('company:models', () => {
    const c = companySettings(store.getSettings())
    return companyReady(c) ? companyModelMenu(c) : []
  })
  handle('company:saveKey', (raw: string, owner?: string) => {
    const c = cleanCompanyKey(raw)
    if ('error' in c) return { ok: false, error: c.error }
    store.setCompanyKey(keyOwner(owner), c.key)
    log('info', 'company model key saved')
    // their idle chats on it start again with the new key
    manager.restartIdle()
    return { ok: true }
  })
  handle('company:removeKey', (owner?: string) => {
    store.setCompanyKey(keyOwner(owner), undefined)
    log('info', 'company model key removed')
    manager.restartIdle()
    return { ok: true }
  })
  handle('company:check', (owner?: string) => checkCompany(companySettings(store.getSettings()), store.getCompanyKey(keyOwner(owner))))
  // ---- Gemini CLI and Codex: installing them (at Photon's tested version, or a newer one you pick), their keys, Codex's ChatGPT sign-in
  const cliEngine = (e: unknown): 'gemini' | 'codex' => {
    if (!isCliEngine(e)) throw new Error('Unknown engine')
    return e
  }
  handle('engines:status', (e: unknown) => cliStatus(cliEngine(e), store, store.getSettings()))
  handle('engines:install', (e: unknown, version?: string) => {
    const id = cliEngine(e)
    installCli(id, typeof version === 'string' ? version : undefined, (ev) => {
      send('engines:install', ev)
      // chats on it start the new version with their next message
      if (ev.type === 'done' && ev.ok) manager.restartIdle()
    })
  })
  handle('engines:models', (e: unknown) => manager.cliModels[cliEngine(e)])
  // ---- Claude Code: the bundled one, or a newer one Photon installed (one click each way)
  handle('claudeCode:status', () => claudeCodeStatus(store.getSettings()))
  handle('claudeCode:install', (version?: string) => {
    installClaudeCode(typeof version === 'string' ? version : undefined, (ev) => {
      send('claudeCode:install', ev)
      if (ev.type === 'done' && ev.ok) {
        store.setSettings({ claudeCodeSource: 'installed' })
        // chats start the new one with their next message
        manager.restartIdle()
      }
    })
  })
  handle('claudeCode:checkNow', async () => {
    await latestClaudeCode(true)
    return { ok: true }
  })
  // the engines with a newer version out than the one Photon installed (for the one-click update prompt)
  handle('engines:updates', async () => {
    const s = store.getSettings()
    if (s.engineUpdates === 'off') return []
    const out: { engine: 'gemini' | 'codex'; version: string; latest: string }[] = []
    for (const id of CLI_ENGINE_IDS) {
      const st = await cliStatus(id, store, s)
      if (st.updateAvailable && st.version && st.latest) out.push({ engine: id, version: st.version, latest: st.latest })
    }
    return out
  })
  handle('engines:checkNow', async () => {
    for (const id of CLI_ENGINE_IDS) await latestVersion(id, true)
    return { ok: true }
  })
  handle('engines:saveKey', (e: unknown, env: string, raw: string) => {
    const id = cliEngine(e)
    if (!CLI_ENGINES[id].keys.some((k) => k.env === env)) return { ok: false, error: `${CLI_ENGINES[id].label} doesn’t read ${env}.` }
    const c = cleanOpenCodeKey(env, raw)
    if ('error' in c) return { ok: false, error: c.error }
    store.setOpenCodeKey(c.env, c.key)
    log('info', `${CLI_ENGINES[id].label} key saved (${c.env})`)
    manager.restartIdle()
    return { ok: true }
  })
  handle('engines:removeKey', (e: unknown, env: string) => {
    const id = cliEngine(e)
    if (!CLI_ENGINES[id].keys.some((k) => k.env === env)) return { ok: false }
    store.setOpenCodeKey(env, undefined)
    log('info', `${CLI_ENGINES[id].label} key removed (${env})`)
    manager.restartIdle()
    return { ok: true }
  })
  handle('engines:signIn', async (e: unknown) => {
    if (cliEngine(e) !== 'codex') return { ok: false, error: 'Sign in to Gemini CLI by running gemini in a terminal once.' }
    const r = await signInCodex(store.getSettings())
    if (r.ok) manager.restartIdle()
    return r
  })
  // The setup screen's OpenCode choice: no Claude sign-in needed, new chats run on OpenCode.
  handle('auth:useOpenCode', () => {
    if (!findOpenCode(store.getSettings())) return { ok: false, error: 'Download OpenCode first.' }
    store.setSettings({ signInMethod: 'opencode', defaultEngine: 'opencode' })
    log('info', 'Using OpenCode without a Claude sign-in')
    return { ok: true }
  })
  // The setup screen's DeepSeek choice: no Claude sign-in needed, new chats run on DeepSeek Harness.
  handle('auth:useDeepSeek', async (raw: string) => {
    const r = await saveDeepSeekKey(raw)
    if (r.ok) store.setSettings({ signInMethod: 'deepseek', defaultEngine: 'deepseek' })
    return r
  })
  // A Console API key typed into Settings: checked, kept in the encrypted vault, never sent back.
  handle('consoleKey:save', async (raw: string) => {
    const c = cleanConsoleKey(raw)
    if ('error' in c) return { ok: false, error: c.error }
    const check = process.env.LOCALCLAUDE_FAKE_AGENT ? { ok: true as const } : await checkConsoleKey(c.key)
    if (!check.ok) return check
    store.setConsoleKey(c.key)
    setSavedConsoleKey(c.key)
    manager.restartAllSoon()
    log('info', 'Console API key saved in Settings')
    return { ok: true, warning: 'warning' in check ? check.warning : undefined }
  })
  handle('consoleKey:remove', () => {
    store.setConsoleKey(undefined)
    setSavedConsoleKey(undefined)
    if (store.getSettings().signInMethod === 'apiKey') {
      store.setSettings({ signInMethod: '' })
      setApiKeyOnly(false)
    }
    manager.restartAllSoon()
    log('info', 'Console API key removed from Settings')
    return { ok: true }
  })
  // A subscription token (from `claude setup-token`) pasted on the setup screen or in Settings:
  // kept in the encrypted vault, never sent back, and checked by asking Claude Code who it signs in as.
  handle('oauthToken:save', async (raw: string) => {
    const c = cleanOAuthToken(raw)
    if ('error' in c) return { ok: false, error: c.error }
    const before = store.getOAuthToken()
    store.setOAuthToken(c.token)
    setSavedOAuthToken(c.token)
    const st = await authStatus()
    if (!st.loggedIn) {
      store.setOAuthToken(before)
      setSavedOAuthToken(before)
      return { ok: false, error: 'Claude Code didn’t accept this token. Make a new one with claude setup-token and paste it again.' }
    }
    store.setSettings({ signInMethod: 'token' })
    manager.restartAllSoon()
    log('info', 'subscription token saved')
    return { ok: true }
  })
  handle('oauthToken:remove', () => {
    store.setOAuthToken(undefined)
    setSavedOAuthToken(undefined)
    if (store.getSettings().signInMethod === 'token') store.setSettings({ signInMethod: '' })
    manager.restartAllSoon()
    log('info', 'subscription token removed')
    return { ok: true }
  })
  // The setup screen's third choice: no subscription, everything bills a Console key.
  handle('auth:useApiKey', async (raw: string) => {
    const c = cleanConsoleKey(raw)
    if ('error' in c) return { ok: false, error: c.error }
    const check = process.env.LOCALCLAUDE_FAKE_AGENT ? { ok: true as const } : await checkConsoleKey(c.key)
    if (!check.ok) return check
    store.setConsoleKey(c.key)
    setSavedConsoleKey(c.key)
    store.setSettings({ signInMethod: 'apiKey', chatBilling: 'apiKey' })
    setApiKeyOnly(true)
    manager.restartAllSoon()
    log('info', 'signed in with a Console API key only')
    return { ok: true, warning: 'warning' in check ? check.warning : undefined }
  })
  handle('auth:login', () => {
    startLogin((e) => send('login:event', e))
  })
  handle('auth:loginInput', (text: string) => sendLoginInput(text))
  handle('auth:cancelLogin', () => cancelLogin())
  // Sign out of whatever signs you in: the Console key (key-only), a saved token, or Claude Code's login.
  handle('auth:logout', async () => {
    manager.shutdownAll()
    const method = store.getSettings().signInMethod
    if (method === 'deepseek') {
      store.setDeepSeekKey(undefined)
      store.setSettings({ defaultEngine: 'claude' })
    } else if (method === 'opencode') {
      store.setSettings({ defaultEngine: 'claude' })
    } else if (method === 'apiKey') {
      store.setConsoleKey(undefined)
      setSavedConsoleKey(undefined)
      setApiKeyOnly(false)
    } else if (store.getOAuthToken()) {
      store.setOAuthToken(undefined)
      setSavedOAuthToken(undefined)
    } else await logout()
    if (process.env.LOCALCLAUDE_FAKE_AGENT) setFakeSignedIn(false)
    store.setSettings({ signInMethod: '' })
  })

  // ---- mods
  handle('mods:list', () => listMods())
  handle('mods:openFolder', () => openModsFolder())
  handle('mods:createExample', () => createExampleMod())

  // ---- settings
  handle('settings:get', () => store.getSettings())
  handle('settings:set', (patch: Partial<AppSettings>) => {
    // how you sign in changes only through the sign-in handlers above
    patch = { ...patch }
    delete patch.signInMethod
    // the one-time default changes are Photon's own bookkeeping
    delete patch.defaultsVersion
    if (patch.appearance) patch.appearance = normalizeAppearance(patch.appearance)
    if ('companyEndpoint' in patch) patch.companyEndpoint = cleanCompany(patch.companyEndpoint)
    if ('vscode' in patch) patch.vscode = cleanVscode(patch.vscode)
    if ('chatGroups' in patch) patch.chatGroups = cleanGroups(patch.chatGroups)
    if ('userAvatar' in patch && patch.userAvatar !== '' && !isAvatarImage(patch.userAvatar)) delete patch.userAvatar
    if (typeof patch.userName === 'string') patch.userName = patch.userName.trim().slice(0, 60)
    if ('appUpdates' in patch) patch.appUpdates = cleanUpdateMode(patch.appUpdates)
    const before = store.getSettings()
    const s = store.setSettings(patch)
    nativeTheme.themeSource = s.theme
    if (s.quickShortcut !== before.quickShortcut) applyQuickShortcut(s.quickShortcut)
    if (s.appUpdates !== before.appUpdates) appUpdates?.setMode(s.appUpdates)
    // a newly linked (or switched on) vault starts indexing in the background, so the first search is quick
    if (activeVault(s) && (s.obsidianVault !== before.obsidianVault || !before.obsidianEnabled)) warmVault()
    if (s.obsidianSyncMemory && (!before.obsidianSyncMemory || !before.obsidianEnabled)) vaultSync.memoryChanged()
    // search by meaning switched on (load the model, work through what's indexed) or off (let it go)
    if (!!s.knowledgeMeaning !== !!before.knowledgeMeaning) {
      meaning.changed()
      if (s.knowledgeMeaning) warmVault()
    }
    // Only settings that change how Claude Code runs need idle chats to restart.
    if (Object.keys(patch).some((k) => !UI_ONLY_SETTINGS.has(k as keyof AppSettings))) manager.restartIdle()
    // what chats bill (Console key or subscription) must reach busy chats too, after their turn
    if (s.chatBilling !== before.chatBilling) manager.restartAllSoon()
    return s
  })
  handle('shortcut:status', () => shortcutStatus)

  // ---- updating the app itself (Settings → General): the installer, AppImage and .deb; others only hear of it
  const updates = (): AppUpdates => {
    if (!appUpdates) throw new Error('Updating the app isn’t available here.')
    return appUpdates
  }
  handle('update:status', () => updates().status(), true)
  handle('update:check', () => updates().check())
  handle('update:download', () => updates().download())
  handle('update:restart', () => updates().restart())
  handle('update:setMode', (m: AppUpdateMode) => updates().setMode(m))
  handle('update:openReleasePage', () => updates().openReleasePage())
  handle('usage:get', () => manager.usage())
  handle('search:chats', (query: string) => manager.searchChats(query))

  // ---- sessions
  handle('sessions:list', () => store.listSessions())
  handle('sessions:create', (cwd?: string, projectId?: string, design?: DesignInfo, opts?: NewChatOptions) => manager.create(cwd, projectId, design, opts))
  handle('sessions:delete', (id: string) => {
    const temporary = store.getSession(id)?.temporary
    manager.delete(id)
    if (!temporary) chatSync?.deleted(id)
  })
  handle('sessions:update', (id: string, patch: ChatPatch) => manager.updateMeta(id, patch))
  handle('sessions:activity', () => manager.activity())
  // your own groups in VS Code's Chats list (in the browser version, each person's own)
  handle('groups:list', () => cleanGroups(store.getSettings().chatGroups))
  handle('groups:save', (groups: unknown) => {
    const clean = cleanGroups(groups)
    store.setSettings({ chatGroups: clean })
    return clean
  })

  // ---- artifacts
  handle('artifacts:list', (sessionId: string) => store.loadArtifacts(sessionId))
  handle('artifacts:save', async (sessionId: string, artifactId: string, version: number) => {
    const a = store.loadArtifacts(sessionId).find((x) => x.id === artifactId)
    const v = a?.versions[version]
    if (!a || !v) return false
    const ext = artifactExt(a)
    const r = await dialog.showSaveDialog(win!, { title: 'Save artifact', defaultPath: safeFileName(a.title) + '.' + ext })
    if (r.canceled || !r.filePath) return false
    writeFileSync(r.filePath, v.content)
    return true
  })

  // ---- projects
  const projectChanged = (p: Project): Project => {
    // instructions and knowledge are part of the system prompt: idle chats restart to pick them up
    manager.restartIdle()
    return p
  }
  handle('projects:list', () => store.listProjects())
  handle('projects:create', (input: { name: string; description?: string; cwd?: string; icon?: string; color?: string }) => createProject(store, input))
  handle('projects:update', (id: string, patch: Partial<Pick<Project, 'name' | 'description' | 'instructions' | 'cwd' | 'pinned' | 'icon' | 'color'>>) => {
    const p = updateProject(store, id, patch)
    return Object.keys(patch).every((k) => k === 'pinned' || k === 'icon' || k === 'color') ? p : projectChanged(p)
  })
  // Artifacts from every chat (or a project's chats), newest first.
  const artifactRefs = (projectId?: string): ProjectArtifactRef[] =>
    store
      .listSessions()
      .filter((s) => s.artifactCount && (!projectId || s.projectId === projectId))
      .flatMap((s) =>
        store
          .loadArtifacts(s.id)
          .map((a) => ({ sessionId: s.id, chatTitle: s.title, projectId: s.projectId, id: a.id, title: a.title, type: a.type, versions: a.versions.length, updatedAt: a.updatedAt }))
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
  handle('projects:artifacts', (id: string) => artifactRefs(id))
  handle('artifacts:all', () => artifactRefs())
  handle('voice:status', () => voice.status())
  handle('voice:prepare', () => voice.prepare())
  handle('voice:speak', (text: unknown, provider: unknown, voiceName: unknown, speed: unknown, tamilVoice: unknown, malayalamVoice: unknown) =>
    tts.speak(
      String(text ?? ''),
      (provider === 'local' || provider === 'gemini' || provider === 'server' ? provider : 'device') as ReplyVoice,
      typeof voiceName === 'string' ? voiceName : undefined,
      typeof speed === 'number' ? speed : 1,
      typeof tamilVoice === 'string' ? tamilVoice : undefined,
      typeof malayalamVoice === 'string' ? malayalamVoice : undefined
    )
  )
  handle('voice:checkSpeechServer', () => tts.checkServer())
  handle('voice:ttsStatus', () => tts.status())
  handle('voice:prepareTts', () => tts.prepare())
  handle('voice:transcribe', (pcm: string, language?: string, provider?: VoiceProvider) =>
    voice.transcribe(pcm, language ?? store.getSettings().voiceLanguage, provider ?? store.getSettings().voiceProvider ?? 'local')
  )
  // the admin's cloud speech keys: saved here, never read back by the app
  handle('voice:saveKey', (provider: unknown, raw: unknown) => {
    if (provider !== 'gemini' && provider !== 'groq' && provider !== 'server') throw new Error('Unknown speech service.')
    const key = typeof raw === 'string' ? raw.trim() : ''
    if (!key || key.length > 500 || /\s/.test(key)) throw new Error('That doesn’t look like an API key.')
    store.setVoiceKey(provider, key)
    send('voice:status', voice.status())
    return voice.status()
  })
  handle('voice:checkServer', () => voice.checkServer())
  handle('voice:removeKey', (provider: unknown) => {
    if (provider !== 'gemini' && provider !== 'groq' && provider !== 'server') throw new Error('Unknown speech service.')
    store.setVoiceKey(provider, undefined)
    send('voice:status', voice.status())
    return voice.status()
  })
  // A page you can open in your browser (React apps and diagrams load their libraries from the web).
  handle('artifacts:openInBrowser', (sessionId: string, artifactId: string, version?: number) => {
    const a = store.loadArtifacts(sessionId).find((x) => x.id === artifactId)
    const v = a?.versions[version ?? a.versions.length - 1]
    if (!a || !v) return false
    const dir = join(app.getPath('temp'), 'localclaude-artifacts')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${safeFileName(a.title)}.html`)
    writeFileSync(file, renderArtifactPage(a.type, v.content))
    void shell.openExternal(pathToFileURL(file).href)
    return true
  })

  // ---- design
  handle('design:export', async (sessionId: string, artifactId: string, version: number, format: 'pdf' | 'png', width: number, height?: number, exact?: boolean): Promise<DesignExportResult> => {
    const a = store.loadArtifacts(sessionId).find((x) => x.id === artifactId)
    const v = a?.versions[version]
    if (!a || !v) return { ok: false, error: 'Design not found.' }
    const r = await dialog.showSaveDialog(win!, {
      title: format === 'pdf' ? 'Export as PDF' : 'Export as PNG',
      defaultPath: join(app.getPath('downloads'), `${safeFileName(a.title)}.${format}`),
      filters: [format === 'pdf' ? { name: 'PDF', extensions: ['pdf'] } : { name: 'PNG image', extensions: ['png'] }]
    })
    if (r.canceled || !r.filePath) return { ok: false, canceled: true }
    try {
      const slides = store.getSession(sessionId)?.design?.kind === 'slides'
      writeFileSync(r.filePath, await exportDesign(renderArtifactPage(a.type, v.content), { format, width: Math.round(width) || 1440, height: Math.round(height ?? 0), slides, exact }))
      return { ok: true, path: r.filePath }
    } catch (e) {
      log('warn', 'design export failed:', e)
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
  // Every frame of a design (a deck's slides, a set of screens) as one PDF, a page per frame.
  handle('design:exportAll', async (sessionId: string, items: { artifactId: string; version: number; width: number; height: number }[]): Promise<DesignExportResult> => {
    const all = store.loadArtifacts(sessionId)
    const pages = items.flatMap((it) => {
      const a = all.find((x) => x.id === it.artifactId)
      const v = a?.versions[it.version]
      return a && v ? [{ html: renderArtifactPage(a.type, v.content), width: Math.round(it.width), height: Math.round(it.height) }] : []
    })
    if (!pages.length) return { ok: false, error: 'There are no frames to export yet.' }
    const r = await dialog.showSaveDialog(win!, {
      title: 'Export all frames as PDF',
      defaultPath: join(app.getPath('downloads'), `${safeFileName(store.getSession(sessionId)?.title ?? 'Design')}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (r.canceled || !r.filePath) return { ok: false, canceled: true }
    try {
      writeFileSync(r.filePath, await exportFramesPdf(pages))
      return { ok: true, path: r.filePath }
    } catch (e) {
      log('warn', 'design export failed:', e)
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
  // Build a design in code: a new chat in the project's folder that can read the design's file.
  handle('design:handoff', (sessionId: string, artifactId: string, version: number, folder: string) => {
    const a = store.loadArtifacts(sessionId).find((x) => x.id === artifactId)
    const v = a?.versions[version]
    if (!a || !v) throw new Error('Design not found.')
    const dir = join(app.getPath('temp'), 'localclaude-handoff')
    mkdirSync(dir, { recursive: true })
    const path = join(dir, `${safeFileName(a.title)}.${artifactExt(a)}`)
    writeFileSync(path, v.content)
    const meta = { ...manager.create(folder), additionalDirs: [dir] }
    store.upsertSession(meta)
    return { meta, path }
  })
  handle('projects:context', (id: string) => {
    const p = store.getProject(id)
    return p ? projectContext(p, store.loadProjectFiles(id)) : null
  })

  // ---- memory (global when projectId is null)
  const memoryState = (projectId: string | null): { items: MemoryItem[]; project?: Project } => {
    // memory is part of the system prompt: idle chats restart to pick up your edits
    manager.restartIdle()
    vaultSync.memoryChanged()
    const project = projectId ? store.getProject(projectId) : undefined
    return { items: getMemory(store, projectId ?? undefined), project }
  }
  handle('memory:global', () => store.getGlobalMemory())
  handle('memory:add', (projectId: string | null, text: string) => {
    addMemory(store, projectId ?? undefined, text, 'you')
    return memoryState(projectId)
  })
  handle('memory:edit', (projectId: string | null, id: string, text: string) => {
    editMemory(store, projectId ?? undefined, id, text)
    return memoryState(projectId)
  })
  handle('memory:remove', (projectId: string | null, id: string) => {
    removeMemory(store, projectId ?? undefined, id)
    return memoryState(projectId)
  })
  handle('memory:clear', (projectId: string | null) => {
    setMemory(store, projectId ?? undefined, [])
    return memoryState(projectId)
  })

  // ---- export / import
  handle('export:run', async (req: ExportRequest): Promise<ExportResult> => {
    const opts = { ...DEFAULT_EXPORT_OPTIONS, ...req.options }
    const none = { chats: 0, artifacts: 0, files: 0 }
    try {
      manager.flushAll()
      if (req.scope === 'chat') {
        const meta = req.sessionId ? store.getSession(req.sessionId) : undefined
        if (!meta) return { ok: false, error: 'Chat not found', ...none }
        const artifacts = opts.artifacts === 'none' ? [] : store.loadArtifacts(meta.id)
        const project = meta.projectId ? store.getProject(meta.projectId) : undefined
        const r = await dialog.showSaveDialog(win!, {
          title: 'Export chat',
          defaultPath: safeFileName(meta.title) + '.md',
          filters: [{ name: 'Markdown', extensions: ['md'] }]
        })
        if (r.canceled || !r.filePath) return { ok: false, canceled: true, ...none }
        writeFileSync(r.filePath, chatMarkdown(meta, store.loadHistory(meta.id), opts, { project, artifacts }))
        return { ok: true, path: r.filePath, chats: 1, artifacts: artifacts.length, files: 0 }
      }
      const project = req.scope === 'project' && req.projectId ? store.getProject(req.projectId) : undefined
      if (req.scope === 'project' && !project) return { ok: false, error: 'Project not found', ...none }
      const some = req.scope === 'chats' ? (req.sessionIds ?? []) : null
      if (some && !some.length) return { ok: false, error: 'No chats selected', ...none }
      const built = some ? buildChatsExport(store, some, opts) : project ? buildProjectExport(store, project, opts) : buildFullExport(store, opts)
      const r = await dialog.showSaveDialog(win!, {
        title: some ? 'Export chats' : project ? 'Export project' : 'Export everything',
        defaultPath: built.name + '.zip',
        filters: [{ name: 'ZIP archive', extensions: ['zip'] }]
      })
      if (r.canceled || !r.filePath) return { ok: false, canceled: true, ...none }
      writeFileSync(r.filePath, createZip(built.entries))
      return { ok: true, path: r.filePath, ...built.stats }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), ...none }
    }
  })
  handle('export:reveal', (p: string) => shell.showItemInFolder(p))
  const emptyImport = { chats: 0, projects: 0, artifacts: 0, memory: 0, skipped: 0, withoutTranscript: 0 }
  handle('import:run', async (): Promise<ImportResult> => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Import a Photon export or backup',
      properties: ['openFile'],
      filters: [{ name: 'Photon export or backup', extensions: ['zip', 'json', BACKUP_EXT] }]
    })
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true, ...emptyImport }
    try {
      const buf = readFileSync(r.filePaths[0])
      // a password-protected backup: the window asks for the password, then calls import:withPassword
      if (isEncryptedBackup(buf)) {
        pendingImport = r.filePaths[0]
        return { ok: false, needsPassword: true, ...emptyImport }
      }
      const { backup, images } = readBackup(buf)
      return importBackup(store, backup, undefined, images)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), ...emptyImport }
    }
  })
  handle('import:withPassword', async (password: string): Promise<ImportResult> => {
    if (!pendingImport) return { ok: false, error: 'Choose the backup file again.', ...emptyImport }
    try {
      const { backup, images } = readBackup(await decryptBackup(readFileSync(pendingImport), password))
      pendingImport = null
      return importBackup(store, backup, undefined, images)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), ...emptyImport }
    }
  })
  handle('import:cancel', () => {
    pendingImport = null
  })

  // ---- backups
  handle('backup:status', () => backupStatus())
  // chat sync with your server: the desktop app only (the browser version is the server)
  if (!SERVER) {
    handle('sync:status', () => chatSync?.status() ?? { configured: false, running: false })
    handle('sync:connect', (url: string, key: string) => chatSync!.connect(String(url ?? ''), String(key ?? '')))
    handle('sync:signIn', (url: string) => chatSync!.signIn(String(url ?? ''), (u) => signInWithBrowser(u, { open: (href) => shell.openExternal(href) })))
    handle('sync:cancelSignIn', () => cancelBrowserSignIn())
    handle('sync:disconnect', () => chatSync!.disconnect())
    handle('sync:now', () => chatSync!.run())
  }
  // the browser version's server adds who is asking as the last argument (WebServer.personalCall)
  handle('terminal:open', (opts: { cwd?: string; cols?: number; rows?: number } | undefined, owner?: string) => terminals.open(opts ?? {}, owner))
  handle('terminal:list', (owner?: string) => terminals.list(owner))
  handle('terminal:attach', (id: string, owner?: string) => terminals.attach(id, owner))
  handle('terminal:write', (id: string, data: string, owner?: string) => terminals.write(id, data, owner))
  handle('terminal:resize', (id: string, cols: number, rows: number, owner?: string) => terminals.resize(id, cols, rows, owner))
  handle('terminal:close', (id: string, owner?: string) => terminals.close(id, owner))
  // the server's own: an account was removed (never reachable from a browser)
  handle('terminal:closeFor', (owner: string) => terminals.closeFor(String(owner)))
  handle('backup:setPassword', (password: string | null) => {
    if (password !== null && password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters.`)
    store.setBackupState({ password: password ?? undefined })
    return backupStatus()
  })
  handle('backup:runNow', () => runAutoBackup())
  handle('backup:saveAs', async (password: string): Promise<BackupResult> => {
    if (!password || password.length < MIN_PASSWORD) return { ok: false, error: `Use at least ${MIN_PASSWORD} characters.` }
    const r = await dialog.showSaveDialog(win!, {
      title: 'Save a backup',
      defaultPath: join(store.getSettings().backupDir || app.getPath('documents'), backupFileName()),
      filters: [{ name: 'Photon backup', extensions: [BACKUP_EXT] }]
    })
    if (r.canceled || !r.filePath) return { ok: false, canceled: true }
    try {
      const data = await createBackup(store, password)
      writeFileSync(r.filePath, data)
      return { ok: true, path: r.filePath, size: data.length }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
  handle('projects:delete', (id: string) => {
    store.deleteProject(id)
    manager.restartIdle()
  })
  handle('projects:addFiles', async (id: string, paths: string[]) => {
    const r = await addProjectFiles(store, id, paths)
    projectChanged(r.project)
    return r
  })
  handle('projects:addKnowledgePaths', async (id: string, paths: string[]) => {
    const folders = paths.filter(isDir)
    let project = store.getProject(id)!
    for (const f of folders) project = addProjectFolder(store, id, f)
    const files = paths.filter((p) => !folders.includes(p))
    const r = files.length ? await addProjectFiles(store, id, files) : { project, skipped: [] as string[] }
    projectChanged(r.project)
    return r
  })
  handle('projects:addFolder', async (id: string) => {
    const r = await dialog.showOpenDialog(win!, { title: 'Link a folder as knowledge', properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    return projectChanged(addProjectFolder(store, id, r.filePaths[0]))
  })
  // folders Claude works in, for every chat in the project
  const pickProjectDir = async (title: string): Promise<string | null> => {
    const r = await dialog.showOpenDialog(win!, { title, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  }
  const isDir = (p: string): boolean => {
    try {
      return statSync(p).isDirectory()
    } catch {
      return false
    }
  }
  handle('projects:addDir', async (id: string, folder?: string) => {
    const path = folder ?? (await pickProjectDir('Add a folder to this project'))
    if (!path) return null
    if (!isDir(path)) throw new Error('Only folders can be added here.')
    return projectChanged(addProjectDir(store, id, path))
  })
  handle('projects:removeDir', (id: string, folder: string) => projectChanged(removeProjectDir(store, id, folder)))
  handle('projects:setMainDir', async (id: string) => {
    const path = await pickProjectDir('Main folder for this project')
    return path ? projectChanged(setProjectMainDir(store, id, path)) : null
  })
  handle('projects:removeFolder', (id: string, folder: string) => {
    knowledge.invalidate(folder)
    return projectChanged(removeProjectFolder(store, id, folder))
  })

  // ---- Obsidian
  handle('obsidian:vaults', () => detectVaults())
  handle('obsidian:status', async (): Promise<VaultStatus> => {
    const { obsidianVault: v, obsidianEnabled } = store.getSettings()
    const m = { meaning: meaning.status() }
    if (!v) return { linked: false, ...m }
    if (!obsidianEnabled) return { linked: true, name: basename(v), off: true, ...m }
    if (!existsSync(v)) return { linked: true, name: basename(v), missing: true, ...m }
    const { index, more } = await knowledge.folder(v, `Obsidian vault ${basename(v)}`)
    return { linked: true, name: basename(v), files: index.docs.length, passages: index.size, more, meaning: meaning.status() }
  })
  handle('obsidian:open', (path?: string) => {
    const target = path || store.getSettings().obsidianVault
    if (target) void shell.openExternal(obsidianUri(target))
  })
  handle('obsidian:openChat', (sessionId: string) => {
    const file = vaultSync.notePath(sessionId) ?? vaultSync.writeChat(sessionId)
    if (file) void shell.openExternal(obsidianUri(file))
    return !!file
  })
  handle('obsidian:saveAll', () => {
    let n = 0
    for (const s of store.listSessions()) if (vaultSync.writeChat(s.id)) n++
    if (store.getSettings().obsidianSyncMemory) vaultSync.writeMemory()
    return n
  })
  handle('projects:removeFile', (id: string, fileId: string) => projectChanged(removeProjectFile(store, id, fileId)))
  handle('image:copy', async (sessionId: string, id: string) => {
    const data = store.loadImage(sessionId, id)
    if (!data) return false
    // the clipboard takes PNG; other types are converted (GIF/WebP only if Chromium can decode them)
    let png: Buffer | null = sniffImageType(data) === 'image/png' ? data : null
    if (!png) {
      const img = nativeImage.createFromBuffer(data)
      png = img.isEmpty() ? null : img.toPNG()
    }
    if (!png) return false
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
    return true
  })
  handle('image:save', async (sessionId: string, id: string): Promise<{ ok: boolean; path?: string }> => {
    const data = store.loadImage(sessionId, id)
    if (!data) return { ok: false }
    const ext = IMAGE_EXT[sniffImageType(data) ?? ''] ?? 'png'
    const r = await dialog.showSaveDialog(win!, {
      title: 'Save image',
      defaultPath: join(app.getPath('downloads'), `image-${id.slice(0, 8)}.${ext}`),
      filters: [{ name: 'Image', extensions: [ext] }]
    })
    if (r.canceled || !r.filePath) return { ok: false }
    writeFileSync(r.filePath, data)
    return { ok: true, path: r.filePath }
  })
  handle('sessions:history', (id: string) => manager.history(id))
  handle('sessions:running', (id: string) => manager.isRunning(id))

  // ---- chat
  handle('chat:send', (p: SendPayload) => manager.send(p))
  handle('chat:interrupt', (id: string) => manager.interrupt(id))
  handle('chat:state', (id: string) => manager.state(id))
  handle('chat:sendNow', (id: string, queuedId: string) => manager.sendNow(id, queuedId))
  handle('chat:setEffort', (id: string, effort: unknown) => manager.setEffort(id, effort))
  handle('chat:fork', (id: string, messageId?: string) => manager.fork(id, messageId || undefined))
  handle('chat:background', (id: string, toolUseId?: string) => manager.background(id, toolUseId))
  handle('chat:stopTask', (id: string, taskId: string) => manager.stopTask(id, taskId))
  handle('files:search', (id: string, query: string) => manager.searchFiles(id, query))
  handle('chat:queued', (id: string) => manager.queued(id))
  // scheduled tasks (the browser version passes whose they are)
  handle('schedules:list', (owner?: string) => scheduler.list(owner))
  handle('schedules:save', (input: ScheduleInput, who?: { owner: string; deviceId?: string }) => scheduler.save(input, who))
  handle('schedules:delete', (id: string, owner?: string) => scheduler.remove(id, owner))
  handle('schedules:runNow', (id: string, owner?: string) => scheduler.runNow(id, owner))
  handle('chat:unqueue', (id: string, queuedId: string) => manager.unqueue(id, queuedId))
  handle('chat:respond', (sessionId: string, requestId: string, d: PermissionDecision & { switchMode?: PermissionModeUI }) =>
    manager.respond(sessionId, requestId, d)
  )
  handle('chat:setMode', (id: string, mode: PermissionModeUI) => manager.setMode(id, mode))
  handle('chat:setModel', (id: string, model: string) => manager.setModel(id, model))
  handle('chat:setDirs', (id: string, dirs: string[]) => manager.setDirs(id, dirs))
  handle('models:list', () => manager.models)
  handle('chat:setEngine', (id: string, engine: Engine) => manager.setEngine(id, engine))
  handle('chat:setStyle', (id: string, style: string) => manager.setStyle(id, style))
  handle('chat:rewindPreview', (id: string, messageId: string) => manager.rewindPreview(id, messageId))
  handle('chat:rewind', (id: string, req: RewindRequest) => manager.rewind(id, req))
  handle('chat:continueVersion', (id: string, messageId: string, index: number) => manager.continueVersion(id, messageId, index))
  handle('mcp:test', (entry: McpServerEntry) => testMcpServer(withMcpAuth(store, entry), { cwd: store.getSettings().defaultCwd || undefined }))
  // ---- connectors: sign in to remote MCP servers, and the servers in Claude Code's own config
  handle('mcp:signIn', async (url: string) => {
    if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return { ok: false, error: 'That server has no web address.' }
    const r = await signInMcp(store, url)
    if (r.ok) manager.restartIdle()
    return r
  })
  handle('mcp:cancelSignIn', () => cancelMcpSignIn())
  handle('mcp:signOut', (url: string) => {
    signOutMcp(store, url)
    manager.restartIdle()
  })
  handle('mcp:auth', () => mcpAuthInfo(store))
  handle('mcp:claudeCode', () => claudeCodeMcpServers(store.getSettings()))
  // ---- skills
  handle('skills:list', () => listSkills(store.getSettings()))
  handle('skills:read', (dir: string) => readSkillFile(dir))
  handle('skills:save', (d: SkillDraft) => {
    const r = saveSkill(d, store.getSettings())
    if (r.ok) manager.restartIdle()
    return r
  })
  handle('skills:delete', async (dir: string) => {
    const r = await deleteSkill(dir, store.getSettings())
    if (r.ok) manager.restartIdle()
    return r
  })
  handle('skills:import', async (from: string | null, replace?: boolean) => {
    if (!from) {
      const pick = await dialog.showOpenDialog(win!, {
        title: 'Add a skill: a folder with a SKILL.md, or a .zip or .skill file',
        properties: ['openFile', 'openDirectory'],
        filters: [{ name: 'Skill', extensions: ['zip', 'skill', 'md'] }]
      })
      if (pick.canceled || !pick.filePaths[0]) return null
      from = pick.filePaths[0]
    }
    // a SKILL.md picked on its own: its folder is the skill
    if (/SKILL\.md$/i.test(from)) from = dirname(from)
    const r = importSkill(from, !!replace)
    if (r.ok) manager.restartIdle()
    return { ...r, from }
  })
  handle('skills:reveal', () => {
    const dir = join(claudeDir(), 'skills')
    mkdirSync(dir, { recursive: true })
    return shell.openPath(dir)
  })
  // ---- plugins (through Claude Code's own `claude plugin` commands)
  handle('plugins:state', () => pluginState())
  handle('plugins:available', () => availablePlugins())
  handle('plugins:action', async (a: PluginAction) => {
    const r = await pluginAction(a)
    if (r.ok) manager.restartIdle()
    return r
  })
  // ---- each person's own skills, plugins and connectors: the browser version's server answers these for whoever
  // is signed in (src/main/server/own.ts); the desktop app has no accounts, so its own are simply yours
  for (const ch of ['own:state', 'own:readSkill', 'own:saveSkill', 'own:deleteSkill', 'own:saveConnector', 'own:removeConnector', 'own:toggleConnector', 'own:availablePlugins', 'own:pluginAction'])
    handle(ch, () => {
      throw new Error('Only in the browser version.')
    })
  handle('mcp:toggle', (id: string, name: string, enabled: boolean) => manager.toggleMcp(id, name, enabled))
  handle('mcp:reconnect', (id: string, name: string) => manager.reconnectMcp(id, name))
  handle('mcp:refresh', (id: string) => manager.refreshMcp(id))

  // ---- dialogs & shell
  handle('dialog:pickFolder', async (title?: string) => {
    const r = await dialog.showOpenDialog(win!, { title: title ?? 'Choose a folder', properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  handle('dialog:pickFiles', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Attach files', properties: ['openFile', 'multiSelections'] })
    return r.canceled ? [] : r.filePaths
  })
  handle('files:readImages', (paths: string[]) => {
    const out: Attachment[] = []
    for (const p of paths) {
      const mt = IMAGE_TYPES[extname(p).toLowerCase()]
      if (!mt) continue
      if (statSync(p).size > 5 * 1024 * 1024) continue // API image limit
      out.push({ kind: 'image', mediaType: mt, base64: readFileSync(p).toString('base64'), name: basename(p) })
    }
    return out
  })
  handle('shell:openPath', (p: string) => shell.openPath(p))
  // The page tells us its theme so the native window buttons match the top bar.
  handle(
    'window:theme',
    (dark: boolean, colors?: { color?: string; symbolColor?: string }) => {
      try {
        const c = titleBarColors(dark)
        const ok = (v?: string): v is string => typeof v === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(v)
        win?.setTitleBarOverlay({ ...c, ...(ok(colors?.color) ? { color: colors.color } : {}), ...(ok(colors?.symbolColor) ? { symbolColor: colors.symbolColor } : {}) })
      } catch {
        /* not supported on this platform */
      }
    },
    true
  )
  // ---- Remote Control (work from your phone while Claude runs here)
  handle('remote:state', () => remote.state)
  handle('remote:start', (opts: { cwd: string; name?: string; spawn: RemoteSpawn; permissionMode?: string }) => {
    log('info', `remote control: starting (${opts.spawn})`)
    return remote.start(opts)
  })
  handle('remote:stop', () => {
    log('info', 'remote control: stopped')
    remote.stop()
  })
  handle('remote:consent', (yes: boolean) => remote.consent(yes))
  handle('remote:trust', () => {
    log('info', 'remote control: trusted a folder in Claude Code')
    return remote.trustAndRetry()
  })

  // ---- git and files Claude changed
  handle('git:status', (cwd: string): Promise<GitStatus | null> => gitStatus(cwd))
  handle('git:worktree', async (sessionId: string, name: string) => {
    const meta = store.getSession(sessionId)
    if (!meta) throw new Error('Unknown chat')
    if (meta.sdkSessionId) throw new Error('This chat has already started; start a new chat to use a new worktree.')
    const { path } = await createWorktree(meta.cwd, name)
    return manager.updateMeta(sessionId, { cwd: path })
  })
  handle('git:removeAttempt', async (sessionId: string) => {
    const meta = store.getSession(sessionId)
    if (!meta?.attempt) throw new Error('Not one of several tries.')
    await removeAttemptWorktree(meta.cwd)
  })
  handle('files:openInEditor', (path: string) => shell.openExternal('vscode://file/' + path.replace(/\\/g, '/')))
  handle('shell:openExternal', (url: string) => {
    if (/^https?:\/\//.test(url)) return shell.openExternal(url)
    return undefined
  })
}

/**
 * Serves artifact previews. Each page gets its own permissive CSP (it runs in a sandboxed frame with no access to the app).
 * The design canvas asks for ?design=1, which adds comment mode to the page.
 */
function serveArtifacts(): void {
  const headers = { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'" }
  serveProtocol('artifact', (req) => {
    const url = new URL(req.url)
    // a design while Claude is still writing it (the canvas sends the HTML so far)
    if (url.host === 'draft') return new Response(DRAFT_PAGE, { headers })
    const [sessionId, artifactId, version] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const a = store.lock.ok ? store.loadArtifacts(sessionId ?? '').find((x) => x.id === artifactId) : undefined
    const v = a?.versions[Number(version)] ?? a?.versions[a.versions.length - 1]
    if (!a || !v) return new Response('Artifact not found', { status: 404 })
    const page = renderArtifactPage(a.type, v.content)
    return new Response(url.searchParams.has('design') ? withDesignBridge(page) : page, { headers })
  })
}

/** Serves chat images (?w=480 for a smaller copy). Ids are random, so other pages can't guess them. */
function serveImages(): void {
  serveProtocol('lcimg', (req) => {
    const url = new URL(req.url)
    const [sessionId, imageId] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const data = store.lock.ok && sessionId && imageId ? store.loadImage(sessionId, imageId) : null
    if (!data) return new Response('Image not found', { status: 404 })
    const w = Math.min(2000, Math.max(0, Number(url.searchParams.get('w')) || 0))
    const body = w ? thumbnail(data, w, `${sessionId}/${imageId}`) : data
    return new Response(new Uint8Array(body), {
      headers: { 'content-type': sniffImageType(body) ?? 'application/octet-stream', 'cache-control': 'private, max-age=31536000, immutable' }
    })
  })
}

// ---- backups: password-protected copies of everything, on demand or on a schedule
let pendingImport: string | null = null
let backupRunning = false
const defaultBackupDir = (): string => (SERVER ? join(SERVER.dataDir, 'backups') : join(app.getPath('documents'), 'LocalClaude backups'))

function backupStatus(): BackupStatus {
  const st = store.getBackupState()
  return { hasPassword: !!st.password, lastAt: st.lastAt, lastFile: st.lastFile, lastSize: st.lastSize, lastError: st.lastError, defaultDir: defaultBackupDir(), running: backupRunning }
}

/** Write a backup to the backup folder with the saved password (on schedule, or "Back up now"). */
async function runAutoBackup(): Promise<BackupResult> {
  const s = store.getSettings()
  const password = store.getBackupState().password
  if (!password) return { ok: false, error: 'Set a backup password first.' }
  if (backupRunning) return { ok: false, error: 'A backup is already running.' }
  backupRunning = true
  try {
    const r = await writeBackupTo(store, s.backupDir || defaultBackupDir(), password, s.backupKeep)
    store.setBackupState({ lastAt: Date.now(), lastFile: r.path, lastSize: r.size, lastError: undefined })
    log('info', `backup written (${Math.round(r.size / 1024)} KB)`)
    return { ok: true, ...r }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    log('error', 'automatic backup failed:', e)
    store.setBackupState({ lastError: error })
    return { ok: false, error }
  } finally {
    backupRunning = false
  }
}

function scheduleBackups(): void {
  const tick = (): void => {
    if (!store.lock.ok) return
    const s = store.getSettings()
    const st = store.getBackupState()
    if (s.autoBackup && st.password && backupDue(st.lastAt, s.backupEvery)) void runAutoBackup()
  }
  // a minute after start (not to slow it down), then every half hour
  setTimeout(tick, 60_000)
  setInterval(tick, 30 * 60_000)
}

// ---- Remote Control: one Claude Code server at a time, stopped when Photon quits
const remote = new RemoteControl(
  (s) => {
    send('remote:changed', s)
    if (s.status === 'error') log('warn', 'remote control:', s.error ?? '')
  },
  () => {
    if (process.env.LOCALCLAUDE_FAKE_AGENT) return fakeRemoteCommand()
    const bin = resolveClaudeBinary()
    return bin ? { bin, args: [], env: subscriptionEnv() } : null
  }
)

// ---- knowledge: searchable project files, linked folders and the Obsidian vault
// search by meaning (off unless switched on): its model and the passages' meanings live in models/
const meaning = new Meaning({
  cacheDir: join(app.getPath('userData'), 'models'),
  enabled: () => store.lock.ok && !!store.getSettings().knowledgeMeaning
})
// the text of PDFs and Office files is kept between runs, so a restart doesn't read them all again
const knowledge = new KnowledgeService({ cacheDir: join(app.getPath('userData'), 'knowledge-cache'), meaning })
let vaultSync: VaultSync

function warmVault(): void {
  const v = activeVault(store.getSettings())
  if (v) void knowledge.folder(v, `Obsidian vault ${basename(v)}`).catch(() => {})
}

/** Chats and memory follow into the vault as notes (when those options are on). */
function syncToVault(e: AgentEvent): void {
  if (e.type === 'turn-done') vaultSync.chatChanged(e.sessionId)
  else if (e.type === 'meta') vaultSync.chatChanged(e.meta.id)
  else if (e.type === 'global-memory' || e.type === 'project') vaultSync.memoryChanged()
}

/** Settings that only change the UI; changing them doesn't restart idle chats. */
const UI_ONLY_SETTINGS = new Set<keyof AppSettings>([
  'userAvatar',
  'appUpdates',
  // read at each search, so chats needn't restart
  'knowledgeMeaning',
  // DeepSeek Harness: new chats' engine and model, and effort, which is applied before each prompt
  'defaultEngine',
  'deepseekModel',
  'deepseekEffort',
  'opencodeModel',
  'theme',
  'replyFont',
  'uiFont',
  'notifications',
  'autoTitles',
  'quickShortcut',
  'defaultCwd',
  'defaultModel',
  'defaultPermissionMode',
  'autoBackup',
  'backupDir',
  'backupEvery',
  'backupKeep',
  'obsidianSyncChats',
  'obsidianSyncMemory',
  'remoteSpawn',
  'remotePermissionMode',
  'appearance',
  'keybindings',
  'mods',
  'vscode',
  'chatGroups',
  'signInMethod'
])

function bringToFront(): void {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// ---- notifications: when Claude finishes or needs you while Photon isn't in front
function notify(e: AgentEvent): void {
  if (e.type !== 'turn-done' && e.type !== 'permission') return
  // the browser version: on people's phones and computers, with Web Push
  if (web) web.notifyPush(e, store.getSession(e.type === 'permission' ? e.request.sessionId : e.sessionId)?.title)
  if (TEST_MODE || !store.lock.ok || !store.getSettings().notifications || !win || win.isDestroyed() || win.isFocused() || !Notification.isSupported()) return
  const sessionId = e.type === 'permission' ? e.request.sessionId : e.sessionId
  const meta = store.getSession(sessionId)
  const last = [...manager.history(sessionId)].reverse().find((m) => m.role === 'assistant' && !m.parentToolUseId && m.parts.some((p) => p.kind === 'text' && p.text.trim()))
  const n = notificationFor(e, { chatTitle: meta?.title, lastReply: last?.parts.map((p) => (p.kind === 'text' ? p.text : '')).join(' ') })
  if (!n) return
  const toast = new Notification({ title: n.title, body: n.body })
  toast.on('click', () => {
    bringToFront()
    send('app:open-session', n.sessionId)
  })
  toast.show()
  win.flashFrame(true)
}

// ---- global shortcut: bring Photon forward with a new chat
let shortcutStatus: { accelerator: string; ok: boolean } = { accelerator: '', ok: true }
function applyQuickShortcut(accelerator: string): void {
  globalShortcut.unregisterAll()
  shortcutStatus = { accelerator, ok: true }
  if (!accelerator || TEST_MODE) return
  try {
    shortcutStatus.ok = globalShortcut.register(accelerator, () => {
      bringToFront()
      send('app:new-chat', null)
    })
  } catch {
    shortcutStatus.ok = false
  }
}

app.whenReady().then(() => {
  log('info', `Photon ${app.getVersion()} starting (Electron ${process.versions.electron}, ${process.platform} ${process.arch})`)
  if (ACCOUNT) {
    log('info', `account app: ${ACCOUNT}`)
    const updates = accountUpdates({ test: TEST_MODE, userData: app.getPath('userData') })
    openAccountWindow(ACCOUNT, {
      testMode: TEST_MODE,
      iconPath: join(__dirname, '../renderer/icon.png'),
      preload: join(__dirname, '../preload/account.cjs'),
      updates
    })
    updates.start()
    return
  }
  store.open()
  if (!store.lock.ok) log('warn', 'data locked:', store.lock.reason ?? '')
  else {
    setSavedConsoleKey(store.getConsoleKey())
    setSavedOAuthToken(store.getOAuthToken())
    // Settings → Claude: a newer Claude Code Photon installed, when it's chosen (read each time a chat starts)
    setClaudeBinaryOverride(() => {
      const c = chooseClaudeCode(store.getSettings())
      return c.using === 'installed' ? c.bin : undefined
    })
    setApiKeyOnly(store.getSettings().signInMethod === 'apiKey')
    // once Claude can run here: new chats for everyone default to Claude, Sonnet, medium effort (once per install)
    if (upgradeDefaults(store.getSettings(), true))
      void authStatus()
        .then((st) => {
          const patch = upgradeDefaults(store.getSettings(), st.loggedIn)
          if (!patch) return
          const was = store.getSettings()
          store.setSettings(patch)
          log('info', `new chats now default to Claude, Sonnet, medium effort (were ${was.defaultEngine}, ${was.defaultModel || 'default model'}, ${was.effort || 'default'} effort)`)
        })
        .catch((e) => log('warn', 'checking the default harness:', String(e)))
  }
  if (store.lock.ok) nativeTheme.themeSource = store.getSettings().theme
  // connectors you signed in to: refresh tokens before they run out, so chats keep working
  if (store.lock.ok) {
    const refresh = (): void => void refreshMcpTokens(store).catch((e) => log('warn', 'connector token refresh:', String(e)))
    refresh()
    setInterval(refresh, 5 * 60_000).unref()
  }
  manager = new SessionManager(
    store,
    (e: AgentEvent) => {
      send('agent:event', e)
      notify(e)
      syncToVault(e)
      if (e.type === 'turn-done') chatSync?.later()
      // a reply streaming in: your other devices see it as it comes (every few seconds)
      else if (chatSync && (e.type === 'text-delta' || e.type === 'message-start' || e.type === 'message-final' || e.type === 'tool-result')) chatSync.live()
      if (e.type === 'error') log('warn', `chat ${e.sessionId.slice(0, 8)}: ${e.text.slice(0, 500)}`)
    },
    {
      knowledge,
      // the browser version: a follow-up belongs to whoever the chat belongs to
      followUps: {
        schedule: (chatId, f) => scheduler.followUp(chatId, f, web ? { owner: web.chatOwner(chatId) } : undefined),
        list: (chatId) => scheduler.followUps(chatId)
      },
      titleFor: (user, reply) => (store.getSettings().autoTitles ? generateTitle(user, reply) : Promise.resolve(null)),
      // the test stand-in for Claude Code doesn't write transcripts
      transcriptExists: process.env.LOCALCLAUDE_FAKE_AGENT ? () => true : undefined
    }
  )
  // once an hour: chats put themselves away after the days their owner chose (Settings → VS Code)
  const archive = (): void => {
    if (!store.lock.ok) return
    try {
      const put = manager.archiveOld((id) => (SERVER ? (web?.archiveDaysFor(id) ?? 0) : archiveDays(store.getSettings().vscode)))
      if (put.length) log('info', `${put.length} chat${put.length === 1 ? '' : 's'} archived after days without activity`)
    } catch (e) {
      log('warn', 'archiving old chats:', String(e))
    }
  }
  setTimeout(archive, 60_000).unref()
  setInterval(archive, 60 * 60_000).unref()
  // notes are written from what's in memory, which is newer than what's saved
  vaultSync = new VaultSync(
    {
      getSession: (id) => store.getSession(id),
      loadHistory: (id) => manager.history(id),
      loadArtifacts: (id) => store.loadArtifacts(id),
      loadImage: (sid, id) => store.loadImage(sid, id),
      getProject: (id) => store.getProject(id),
      listProjects: () => store.listProjects(),
      getGlobalMemory: () => store.getGlobalMemory(),
      getNotePath: (id) => store.getNotePath(id),
      setNotePath: (id, rel) => store.setNotePath(id, rel)
    },
    () => store.getSettings()
  )
  if (store.lock.ok) warmVault()
  const syncSide = new ChatSyncSide(store, manager, process.env.LOCALCLAUDE_FAKE_AGENT ? () => true : (sdk, cwd) => claudeTranscriptExists(sdk, cwd))
  if (!SERVER && store.lock.ok) {
    chatSync = new SyncController({
      side: syncSide,
      get: () => store.getSyncState(),
      set: (patch) => store.setSyncState(patch),
      clear: () => store.clearSyncState(),
      status: (st) => send('sync:status', st)
    })
    if (chatSync.status().configured && !TEST_MODE) chatSync.start()
  }
  appUpdates = new AppUpdates({
    env: updateEnv({ server: !!SERVER, test: TEST_MODE || !!process.env.LOCALCLAUDE_FAKE_AGENT }),
    getMode: () => (store.lock.ok ? cleanUpdateMode(store.getSettings().appUpdates) : 'off'),
    setMode: (m) => {
      if (store.lock.ok && store.getSettings().appUpdates !== m) store.setSettings({ appUpdates: m })
    },
    onStatus: (st) => send('update:status', st),
    focus: () => bringToFront()
  })
  registerIpc()
  serveArtifacts()
  serveImages()
  serveProtocol('lcmod', (req) => serveModFile(req.url, (id) => store.lock.ok && !!store.getSettings().mods?.[id]))
  if (SERVER) {
    web = new WebServer({
      ...SERVER,
      handlers,
      protocols,
      personal: store,
      signInTravels,
      onLinuxUsersChange: () => manager.restartAllSoon(),
      serverSettings: () => store.getSettings(),
      ownPlugins: { state: (as) => pluginState(as), available: (as) => availablePlugins(as), action: (a, as) => pluginAction(a, as) },
      rendererDir: join(__dirname, '../renderer'),
      version: app.getVersion(),
      sync: store.lock.ok ? { side: syncSide, settings: () => store.getSettings() } : undefined
    })
    // each chat runs with its owner's memory, name and settings
    const server = web
    manager.setPersonal((id) => server.personalFor(id))
    // company model chats run on their owner's own key
    setCompanyKeyOwner((id) => server.chatOwner(id))
    installDesktopStandIns(web, SERVER.dataDir)
    web.start().catch((e) => {
      log('error', 'web: could not start the server:', e)
      console.error(e)
      app.exit(1)
    })
  } else {
    createWindow()
    if (store.lock.ok) applyQuickShortcut(store.getSettings().quickShortcut)
  }
  if (!TEST_MODE) scheduleBackups()
  scheduler.start()
  appUpdates.start()
})

app.on('second-instance', () => (ACCOUNT ? focusAccountWindow() : bringToFront()))
// server mode has no windows; it runs until stopped
if (SERVER) process.on('SIGTERM', () => app.quit())

app.on('before-quit', () => {
  remote.stop()
  knowledge.saveText()
  chatSync?.stop()
  manager?.shutdownAll()
  terminals.closeAll()
  scheduler.stop()
  stopComputerHelper()
})
app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => {
  // (the account app's window hides to the tray instead of closing, so this means Quit: see accountWindow.ts)
  if (!SERVER) app.quit()
})

/** The app's own page: the dev server's origin, or the built index.html (any query or hash). */
function isAppPage(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  const dev = process.env.ELECTRON_RENDERER_URL
  if (dev) {
    try {
      return u.origin === new URL(dev).origin
    } catch {
      return false
    }
  }
  return u.protocol === 'file:' && decodeURIComponent(u.pathname) === decodeURIComponent(pathToFileURL(join(__dirname, '../renderer/index.html')).pathname)
}
