// Server mode: the app without a window, served to a browser. The same handlers the desktop window
// calls over IPC answer HTTP requests here, and events go out as server-sent events. Every route but
// the sign-in pages needs a signed-in session (username, password + authenticator code, see auth.ts),
// and every call is checked against the caller's role (see roles.ts).
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statfsSync, statSync, unlinkSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { basename, extname, join, normalize, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import qrcode from 'qrcode-generator'
import { decodeWire, encodeWire } from '../../shared/wire'
import { log } from '../log'
import { cleanUsername, passwordProblem, publicUser, SETTING_CHOICES, usernameProblem, WebAuth, type WebUser } from './auth'
import { ChatOwners } from './owners'
import { AuditLog, auditCsv, CATEGORY_LABEL, describe, describeCall, type AuditCategory, type AuditEntry, type AuditTarget } from './audit'
import { dayStart, emptyTotals, limitFromForm, monthStart, toCsv, UsageLog, type Quota, type UsageEvent } from './usage'
import { describeAgent, placeFromHeaders, placeOfIp } from './devices'
import type { WebDeviceUsage, WebPlanShare, WebUsagePeriod } from '../../shared/webUsage'
import { PLAN_LABEL, PLAN_WINDOWS, PlanMeter, shares, type PlanWindowKey, type Share } from './planShare'
import { PASSKEY_SCRIPT } from './passkeyScript'
import { deviceName, PushStore, type PushSubscriptionJSON } from './push'
import { OFFLINE_HTML, OFFLINE_JS, serviceWorker } from './pwa'
import { LIMITS, RateLimiter } from './ratelimit'
import { PASSKEY_ALGS, rpIdFor, verifyAssertion, verifyRegistration } from './webauthn'
import { MIN_COMPRESS, StaticCache, compress, compressible, pickEncoding } from './compress'
import { newTotpPage, adminFeaturesPage, type FeatureFormView, sharePage, sharedChatPage, type LinkRow, type ShareRow, accountPage, adminActivityPage, type AuditRow, adminDevicesPage, adminPage, adminUsagePage, type QuotaForm, type UsageRow, type DeviceUsageRow, type PlanShareView, type PlanShareRow, invitePage, pendingPage, type DeviceRow, linkGonePage, loginPage, removeUserPage, setupPage, setupTotpPage, type AdminInviteRow, adminServerPage, type HealthInfo, type LinuxUsersView, connectPage, connectDonePage, connectErrorPage } from './pages'
import { ServerBackups, UpdateCheck, RELEASES_URL, folderSize, metricsText, type Metric } from './ops'
import { chatIdOf, checkCall, filterResult, GUEST_QUIET, guestArgs, isAdminOnly, isUnattendedMode, maySee, ROLES, type Role, type Scope } from './roles'
import { Workspaces, type ChatAccess, type ShareLevel } from './workspaces'
import { accessKey, emptyWhenOff, engineFeature, FeaturePolicy, featureArgs, featureOfCall, featureOffText, isUnattended, settingsOverlay, type FeatureRule } from './features'
import { FEATURE_KEYS, type FeatureAccess, type FeatureKey, type GuardOverride } from '../../shared/features'
import { addMemory, editMemory, removeMemory, setMemory } from '../memory'
import type { PersonalContext } from '../agent'
import type { AgentEvent, AppSettings, McpServerEntry, MemoryItem, PlanUsage, Project } from '../../shared/types'
import { newTotpSecret, otpauthUrl, verifyTotp } from './totp'
import { cleanVoiceChat } from '../../shared/voiceChat'
import { archiveDays, cleanGroups, cleanVscode } from '../../shared/vscode'
import { SyncKeys, SyncTombstones } from './sync'
import { clientKind, clientLabel, ConnectCodes, destination, handBack, isEditorLink, keyName, parseAsk, type ConnectAsk } from './connect'
import { CODEX_FEATURES } from '../../shared/codex'
import { validChatId, type ChatSyncSide } from '../chatSync'
import type { SyncChat } from '../../shared/sync'
import { LinuxUsers, outsideProblem, ownFolderArgs, serverFolderArgs } from './linuxUsers'
import { insideDir, setRunAsResolver } from '../runAs'
import { OwnExtensions, type OwnOptions, type OwnPlace } from './own'
import { publicConnector } from '../../shared/ownExtensions'

export type Handler = (...args: unknown[]) => unknown
export type ProtocolHandler = (req: Request) => Response | Promise<Response>

/** The app's own (encrypted) store, for what each person keeps for themselves. */
export interface PersonalStore {
  getGlobalMemory(): MemoryItem[]
  setGlobalMemory(items: MemoryItem[]): void
  getUserMemory(userId: string): MemoryItem[]
  setUserMemory(userId: string, items: MemoryItem[]): void
  getUserSettings(userId: string): Partial<AppSettings>
  setUserSettings(userId: string, patch: Partial<AppSettings>): Partial<AppSettings>
  forgetUser(userId: string): void
  /** each person's own connectors (Settings → Connectors → Your own), kept encrypted */
  getOwnConnectors?(userId: string): Record<string, McpServerEntry>
  setOwnConnectors?(userId: string, servers: Record<string, McpServerEntry>): void
  getProject(id: string): Project | undefined
  upsertProject(p: Project): void
}

/** Settings each person keeps for themselves; the rest are the server's and only an admin changes them. */
export const PERSONAL_SETTINGS = new Set<keyof AppSettings>(['theme', 'replyFont', 'uiFont', 'appearance', 'keybindings', 'userName', 'userAvatar', 'defaultModel', 'defaultPermissionMode', 'showAllChats', 'voiceLanguage', 'voiceProvider', 'voiceChat', 'codex', 'hiddenEngines', 'effort', 'claudeThinking', 'webSearch', 'vscode', 'chatGroups'])

/** Settings with others on top, the coding-agent switches merged one by one (an admin's off wins). */
function cleanCodex(v: unknown): AppSettings['codex'] {
  const out: Record<string, boolean> = {}
  if (v && typeof v === 'object') for (const c of CODEX_FEATURES) if (typeof (v as Record<string, unknown>)[c.key] === 'boolean') out[c.key] = (v as Record<string, boolean>)[c.key]
  return out
}

function withCodex(base: Partial<AppSettings>, top: Partial<AppSettings>): Partial<AppSettings> {
  const out = { ...base, ...top }
  if (base.codex || top.codex) out.codex = { ...base.codex, ...top.codex }
  return out
}

export interface WebServerOptions {
  /** each person's memory and settings (left out in tests that don't need them) */
  personal?: PersonalStore
  handlers: Map<string, Handler>
  protocols: Record<string, ProtocolHandler>
  rendererDir: string
  dataDir: string
  secret: string
  port: number
  host: string
  /** trust Cloudflare / reverse-proxy headers for the visitor's address */
  trustProxy: boolean
  /** a proxy that sends this (x-photon-proxy-secret) is believed about the visitor's address and place */
  proxySecret?: string
  /** cookies without the Secure flag (only for plain-http testing on a LAN) */
  insecureCookies: boolean
  version: string
  /** a token for /metrics (Prometheus); /metrics is off without one */
  metricsToken?: string
  /** false turns off the daily check for a newer release */
  updateCheck?: boolean
  /** where to ask for the newest release (tests point it elsewhere) */
  updateUrl?: string
  /** the address people open (LOCALCLAUDE_PUBLIC_URL), when a proxy in front changes the Host header */
  publicUrl?: string
  /** chat sync with the desktop app (/sync/v1/…, signed in with a sync key from the Account page) */
  sync?: { side: ChatSyncSide; settings(): AppSettings }
  /** whether the Claude sign-in reaches processes started as another Linux user (a token or a key, not a browser sign-in) */
  signInTravels?: () => boolean
  /** separate Linux users were turned on or off: chats restart under their new user */
  onLinuxUsersChange?: () => void
  /** the server's settings as they are now (for the names of its connectors) */
  serverSettings?: () => AppSettings
  /** `claude plugin` run as someone, for their own plugins (left out in tests) */
  ownPlugins?: OwnOptions['plugins']
}

/** What track() reads from the app's chat events. */
interface TrackedEvent {
  type?: string
  sessionId?: string
  info?: { model?: string; rateLimitType?: string; utilization?: number; resetsAt?: number }
  stats?: { costUsd?: number; inputTokens?: number; outputTokens?: number; turnCostUsd?: number; cacheReadTokens?: number; cacheWriteTokens?: number }
}

interface CallContext {
  clientId?: string
  downloads: string[]
  /** who made the call (every call over HTTP has one) */
  user?: WebUser
  /** the browser they made it from */
  deviceId?: string
}

interface Client {
  res: ServerResponse
  userId: string
  role: Role
  /** the session's token hash, so ending the session closes the stream */
  session: string
  /** for "online now" in device lists */
  deviceId?: string
}

/** A sign-up waiting for its authenticator code: first-time setup, or an invite or reset link. */
interface PendingSignup {
  password: string
  username: string
  name: string
  secret: string
  expires: number
  /** the invite or reset link's token (none for first-time setup) */
  invite?: string
}

const ctx = new AsyncLocalStorage<CallContext>()
/** terminal calls from a browser, and how many arguments each takes (the server adds who is asking) */
const TERMINAL_CALLS: Record<string, number> = { 'terminal:open': 1, 'terminal:list': 0, 'terminal:attach': 1, 'terminal:write': 2, 'terminal:resize': 3, 'terminal:close': 1 }
/** the company model's calls, and how many arguments each takes (the server adds whose key) */
const COMPANY_CALLS: Record<string, number> = { 'company:status': 0, 'company:models': 0, 'company:saveKey': 1, 'company:removeKey': 0, 'company:check': 0 }
/** the parts of a chat the server looks at */
type SessionMetaLite = { id: string; engine?: string; model?: string; permissionMode?: string }

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp'
}

const APP_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"
// the sign-in and account pages run one script of the server's own (/auth.js, for passkeys) and nothing inline
/** the home-screen icons and app manifest, which browsers and phones fetch without the session cookie */
const PUBLIC_FILES = new Set(['/manifest.webmanifest', '/icon.png', '/icon-192.png', '/icon-maskable-192.png', '/icon-maskable-512.png', '/apple-touch-icon.png', '/apple-touch-icon-precomposed.png', '/badge-96.png'])
const PAGE_CSP = "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src data: 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

const COOKIE = 'lc_session'
const SETUP_COOKIE = 'lc_setup'
/** names the browser across sign-ins (a device), so it can be listed, approved or blocked */
const DEVICE_COOKIE = 'lc_device'
const DEVICE_COOKIE_AGE = 400 * 86_400
/** a passkey sign-in in progress (its challenge) */
const PASSKEY_COOKIE = 'lc_pk'
/** where to go after signing in (an app's approve page), for a few minutes */
const NEXT_COOKIE = 'lc_next'
/** how long an app's sign-in waits through signing in (and an admin approving a new device) */
const NEXT_COOKIE_AGE = 30 * 60
const MAX_UPLOAD = 512 * 1024 * 1024

export class WebServer {
  readonly auth: WebAuth
  readonly owners: ChatOwners
  readonly usage: UsageLog
  /** the Claude plan's 5-hour and weekly % used, for each person's and device's share of it */
  readonly plan: PlanMeter
  readonly auditLog: AuditLog
  readonly workspaces: Workspaces
  /** which features each role, person and device may use (Admin → Features) */
  readonly features: FeaturePolicy
  /** open permission prompts: request id -> chat, so a cancel only reaches who saw the prompt */
  private permChat = new Map<string, string>()
  /** wrong sign-ins for someone's account since they last signed in: told on their next page */
  private signinAlerts = new Map<string, number>()
  /** signed in with a backup code: how many are left, told once the app opens */
  private backupNotices = new Map<string, number>()
  readonly backups: ServerBackups
  /** keys the desktop app syncs chats with */
  readonly syncKeys: SyncKeys
  /** keys for the VS Code extension and the command line (Account → Apps) */
  readonly appKeys: SyncKeys
  /** chats deleted here, so synced desktops delete them too */
  readonly syncDeleted: SyncTombstones
  /** notifications on people's phones and computers (Web Push) */
  readonly push: PushStore
  /** the public address people last used, for push services to know who's sending */
  private lastOrigin = ''
  readonly updates: UpdateCheck
  private startedAt = Date.now()
  /** admins told about this release already (once per server run) */
  private updateTold = new Set<string>()
  /** passkey challenges waiting for the browser's answer: sign-ins by cookie, new passkeys by session */
  private pkChallenges = new Map<string, { challenge: string; expires: number; origin: string; rpId: string; userId?: string }>()
  private limits = {
    signIn: new RateLimiter(LIMITS.signIn.max, LIMITS.signIn.windowMs),
    api: new RateLimiter(LIMITS.api.max, LIMITS.api.windowMs),
    messages: new RateLimiter(LIMITS.messages.max, LIMITS.messages.windowMs),
    uploads: new RateLimiter(LIMITS.uploads.max, LIMITS.uploads.windowMs),
    sync: new RateLimiter(LIMITS.api.max, LIMITS.api.windowMs),
    /** apps trading a sign-in code for a key, per address */
    connect: new RateLimiter(LIMITS.signIn.max, LIMITS.signIn.windowMs),
    /** apps asking every few seconds whether their browser sign-in was allowed, per address */
    connectPoll: new RateLimiter(180, 60_000),
    typing: new RateLimiter(LIMITS.typing.max, LIMITS.typing.windowMs)
  }
  /** who sent the last message in each chat, so its reply's tokens count for them */
  private lastSender = new Map<string, { userId: string; deviceId?: string; engine: string; model: string }>()
  /** the model each chat runs on, as its engine reports it */
  private chatModel = new Map<string, string>()
  /** quota warnings already shown today: user + limit + day */
  private warned = new Set<string>()
  private clients = new Map<string, Client>()
  /** desktop apps listening for changes to their owner's chats (/sync/v1/events) */
  private syncListeners = new Map<string, { userId: string; keyId: string; res: ServerResponse; ids: Set<string>; timer: NodeJS.Timeout | null; last: number }>()
  /** browser sign-in for the desktop app, VS Code and the command line: codes waiting to be traded for a key */
  private connectCodes = new ConnectCodes()
  private picks = new Map<string, { resolve: (paths: string[] | null) => void; clientId?: string; userId?: string }>()
  private downloads = new Map<string, { path: string; name: string; expires: number; userId?: string }>()
  private pendingSetup = new Map<string, PendingSignup>()
  /** "Set up authenticator again": the new secret, per session, after the password or a passkey checked out */
  private totpResets = new Map<string, { secret: string; expires: number; via: 'password' | 'passkey'; tries: number }>()
  private setupCode: string
  private uploadsDir: string
  readonly downloadsDir: string
  private indexHtml: string | null = null
  /** separate Linux users for everyone but admins (Admin → Server) */
  readonly linux: LinuxUsers
  /** people whose projects were copied into their folder in this run */
  private linuxCopied = new Set<string>()
  /** each person's own skills, plugins and connectors (Admin → Features) */
  readonly own: OwnExtensions

  constructor(private o: WebServerOptions) {
    this.auth = new WebAuth(join(o.dataDir, 'web'), o.secret)
    this.owners = new ChatOwners(join(o.dataDir, 'web', 'owners.json'))
    this.usage = new UsageLog(join(o.dataDir, 'web', 'usage.jsonl'))
    const readPlan = o.handlers.get('usage:get')
    this.plan = new PlanMeter(readPlan ? () => Promise.resolve(readPlan() as Promise<PlanUsage>) : undefined)
    this.usage.planWindow = (k) => this.plan.windows().find((w) => w.key === k)
    this.auditLog = new AuditLog(join(o.dataDir, 'web', 'audit.jsonl'), o.secret)
    this.workspaces = new Workspaces(join(o.dataDir, 'web', 'shares.json'))
    this.features = new FeaturePolicy(join(o.dataDir, 'web', 'features.json'))
    this.syncKeys = new SyncKeys(join(o.dataDir, 'web', 'sync-keys.json'))
    this.appKeys = new SyncKeys(join(o.dataDir, 'web', 'app-keys.json'), 'lca_', 'app')
    this.syncDeleted = new SyncTombstones(join(o.dataDir, 'web', 'sync-deleted.json'))
    this.backups = new ServerBackups(join(o.dataDir, 'web'), join(o.dataDir, 'backups', 'server'))
    this.push = new PushStore(join(o.dataDir, 'web', 'push.json'), () => {
      const contact = process.env.LOCALCLAUDE_PUSH_CONTACT
      if (contact && /^(mailto:|https:\/\/)/.test(contact)) return contact
      return this.lastOrigin.startsWith('https://') ? this.lastOrigin : 'mailto:admin@localclaude.invalid'
    })
    this.updates = new UpdateCheck(o.version, o.updateUrl || RELEASES_URL)
    if (!this.auditLog.startCheck.ok) log('warn', `web: the audit log was changed or cut off at entry ${this.auditLog.startCheck.at + 1}`)
    // a session that ends (sign-out, removed account, role change) loses its live updates at once
    this.auth.onSessionsEnded = (hashes) => {
      const ended = new Set(hashes)
      for (const [id, c] of this.clients)
        if (ended.has(c.session)) {
          this.clients.delete(id)
          c.res.end()
        }
    }
    this.uploadsDir = join(o.dataDir, 'web', 'uploads')
    this.downloadsDir = join(o.dataDir, 'web', 'downloads')
    rmSync(this.downloadsDir, { recursive: true, force: true })
    mkdirSync(this.uploadsDir, { recursive: true })
    mkdirSync(this.downloadsDir, { recursive: true })
    this.linux = new LinuxUsers(join(o.dataDir, 'web', 'linux-users.json'), { workspace: workspaceDir(), dataDir: o.dataDir })
    this.linux.onChange = () => o.onLinuxUsersChange?.()
    const ownStore = new Map<string, Record<string, McpServerEntry>>()
    this.own = new OwnExtensions({
      dataDir: o.dataDir,
      // kept in the encrypted store; only in memory when there's none (tests)
      store: {
        getOwnConnectors: (id) => (o.personal?.getOwnConnectors ? o.personal.getOwnConnectors(id) : { ...(ownStore.get(id) ?? {}) }),
        setOwnConnectors: (id, servers) => (o.personal?.setOwnConnectors ? o.personal.setOwnConnectors(id, servers) : void ownStore.set(id, servers))
      },
      serverConnectors: () => Object.keys(o.serverSettings?.().mcpServers ?? {}),
      plugins: o.ownPlugins
    })
    // a chat's Claude Code, harness and git run as its owner's Linux user, while that's on
    setRunAsResolver({ forChat: (id) => this.linux.forUser(this.auth.getUser(this.chatOwner(id))), forPath: (p) => this.linux.forPath(p) })
    this.setupCode = process.env.LOCALCLAUDE_SETUP_CODE || randomBytes(9).toString('base64url')
    this.registerChannels()
    this.recoverIfAsked()
    this.backupCodesIfAsked()
  }

  // ---------------------------------------------------------------- events to browsers
  broadcast(channel: string, payload: unknown): void {
    if (channel === 'agent:event') {
      this.track(payload as TrackedEvent)
      this.tellSyncListeners(payload as { sessionId?: string; meta?: { id?: string } })
    }
    const e = (channel === 'agent:event' ? payload : null) as { type?: string; requestId?: string; request?: { requestId: string; sessionId: string }; meta?: { id: string } } | null
    if (e?.type === 'permission' && e.request) this.permChat.set(e.request.requestId, e.request.sessionId)
    // a cancelled prompt goes to whoever could see the prompt
    const routed = e?.type === 'permission-cancel' && e.requestId ? { type: 'cancel-for', sessionId: this.permChat.get(e.requestId) } : payload
    if (e?.type === 'permission-cancel' && e.requestId) this.permChat.delete(e.requestId)
    const data = `data: ${encodeWire({ ch: channel, payload })}\n\n`
    // a terminal's output: only the admin who opened it
    if (channel === 'terminal:event') {
      const owner = (payload as { owner?: string } | null)?.owner
      for (const c of this.clients.values()) if (owner && c.userId === owner && c.role === 'admin') c.res.write(data)
      return
    }
    // a scheduled task changed: only its owner hears
    if (channel === 'schedules:changed') {
      const owner = (payload as { owner?: string } | null)?.owner
      for (const c of this.clients.values()) if (c.userId === owner) c.res.write(data)
      return
    }
    for (const c of this.clients.values()) {
      // everyone only hears about their own chats and projects, and the chats shared with them
      const scope = this.scope(c.userId, c.role)
      if (!maySee(channel, routed, scope, c.role)) continue
      // a shared chat's updates say it's shared, as its place in the list does
      if (e?.type === 'meta' && e.meta && this.chatOwner(e.meta.id) !== c.userId) c.res.write(`data: ${encodeWire({ ch: channel, payload: { ...e, meta: this.annotate(e.meta, c.userId) } })}\n\n`)
      else c.res.write(data)
    }
  }

  /**
   * To the browser tab that made the current call. When that tab isn't known (no stream yet, or a stale id after a
   * reconnect), to the caller's own tabs only: downloads and pickers must never reach someone else.
   */
  toCaller(channel: string, payload: unknown): void {
    const store = ctx.getStore()
    const data = `data: ${encodeWire({ ch: channel, payload })}\n\n`
    const c = store?.clientId ? this.clients.get(store.clientId) : undefined
    if (c) return void c.res.write(data)
    const userId = store?.user?.id
    if (!userId) return
    for (const t of this.clients.values()) if (t.userId === userId) t.res.write(data)
  }

  /** Count a finished reply for whoever sent the message; remember each chat's model. */
  private track(e: TrackedEvent): void {
    if (!e?.sessionId) return
    if (e.type === 'init' && e.info?.model) this.chatModel.set(e.sessionId, e.info.model)
    // Claude Code's note on the plan's limits, sent with replies: keeps the plan's % current between reads
    if (e.type === 'rate-limit') return this.plan.note(e.info)
    if (e.type !== 'turn-done' || !e.stats) return
    const sender = this.lastSender.get(e.sessionId)
    const userId = sender?.userId ?? this.owners.owner(e.sessionId)
    if (!userId) return
    const engine = sender?.engine ?? 'claude'
    const inTok = Math.max(0, Number(e.stats.inputTokens) || 0)
    const outTok = Math.max(0, Number(e.stats.outputTokens) || 0)
    const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
    // this reply's own cost; costUsd is Claude Code's running total for the chat (other engines report per reply)
    const reported = num(e.stats.turnCostUsd) ?? Math.max(0, Number(e.stats.costUsd) || 0)
    const cr = num(e.stats.cacheReadTokens)
    const cw = num(e.stats.cacheWriteTokens)
    this.usage.add({
      t: Date.now(),
      kind: 'turn',
      userId,
      deviceId: sender?.deviceId,
      chatId: e.sessionId,
      engine,
      model: this.chatModel.get(e.sessionId) || sender?.model || 'default',
      in: inTok,
      out: outTok,
      ...(cr !== undefined ? { cr } : {}),
      ...(cw !== undefined ? { cw } : {}),
      cost: this.usage.cost(engine, reported, inTok, outTok)
    })
  }

  /** Whether any limit is set as a share of the Claude plan. */
  private hasPlanLimits(): boolean {
    const st = this.usage.settings
    return [...Object.values(st.roles), ...Object.values(st.users), st.deviceDefault, ...Object.values(st.devices)].some((q) => !!(q?.sessionPlanPct || q?.weeklyPlanPct))
  }

  /**
   * Each person's (admins) and device's share of the Claude plan's 5-hour and weekly windows: their part
   * of what replies here cost in the window, and that part of the account's % used. With `userId`, only
   * that person's devices (their share is still of everyone's use, since everyone shares the plan).
   */
  private planView(o: { userId?: string; currentDevice?: string }): PlanShareView {
    const now = Date.now()
    const status = this.plan.status()
    const wins = this.plan.windows(now)
    const per = Object.fromEntries(
      wins.map((w) => {
        const ev = this.usage.since(w.start)
        return [w.key, { total: shares(ev, () => '', w.utilization).total, people: shares(ev, (e) => e.userId, w.utilization).by, devices: shares(ev, (e) => e.deviceId ?? '', w.utilization).by }]
      })
    ) as Record<PlanWindowKey, { total: number; people: Map<string, Share>; devices: Map<string, Share> }>
    const row = (key: string, label: string, detail: string | undefined, pick: 'people' | 'devices', current?: boolean): PlanShareRow => ({
      key,
      label,
      detail,
      current,
      by: Object.fromEntries(PLAN_WINDOWS.map((k) => [k, per[k][pick].get(key)])) as PlanShareRow['by']
    })
    const used = (r: PlanShareRow): number => PLAN_WINDOWS.reduce((n, k) => n + (r.by[k]?.cost ?? 0), 0)
    const people = o.userId ? undefined : this.auth.listUsers().map((u) => row(u.id, u.name, u.username, 'people')).filter((r) => used(r) > 0)
    const deviceKeys = new Set<string>()
    for (const k of PLAN_WINDOWS) for (const d of per[k].devices.keys()) deviceKeys.add(d)
    const mine = o.userId ? new Set(this.usage.since(Math.min(...wins.map((w) => w.start)), o.userId).map((e) => e.deviceId ?? '')) : undefined
    const devices = [...deviceKeys]
      .filter((k) => !mine || mine.has(k))
      .map((k) => {
        const owner = k && !k.startsWith('key:') ? this.auth.getDevice(k)?.userId : k.startsWith('key:') ? this.appKeys.byId(k.slice(4))?.userId : undefined
        const ownerName = !o.userId && owner ? this.auth.getUser(owner)?.username : undefined
        return row(k, k ? this.deviceLabel(k) : 'Before devices were counted', ownerName, 'devices', k === o.currentDevice)
      })
    const byWeek = (a: PlanShareRow, b: PlanShareRow): number => (b.by.seven_day?.cost ?? 0) - (a.by.seven_day?.cost ?? 0) || (b.by.five_hour?.cost ?? 0) - (a.by.five_hour?.cost ?? 0)
    return {
      ...status,
      windows: wins.map((w) => ({ key: w.key, label: PLAN_LABEL[w.key], utilization: w.utilization, resetsAt: w.resetsAt, total: per[w.key].total })),
      people: people?.sort(byWeek),
      devices: devices.sort(byWeek),
      you: o.userId ? row(o.userId, 'You', undefined, 'people').by : undefined
    }
  }

  /** Before a message is sent: refuse it over a limit, warn once a day near one, and count it. */
  private async beforeSend(user: WebUser, deviceId: string, args: unknown[]): Promise<string | null> {
    const chatId = (args[0] as { sessionId?: string } | undefined)?.sessionId
    if (typeof chatId !== 'string') return null
    // limits set as a share of the plan need the plan's % used: read it again if it's old
    if (this.hasPlanLimits()) await this.plan.fresh(4000)
    const q = this.usage.check(user.id, user.role, Date.now(), deviceId)
    if (q.state === 'blocked') {
      const dev = q.device ? this.deviceLabel(deviceId) : ''
      log('info', `web: ${user.username} reached ${q.what}${dev ? ` (${dev})` : ''}`)
      this.record('limit.reached', { user, deviceId, detail: q.what + (dev ? ` (${dev})` : ''), dedupe: `limit|${user.id}|${q.device ? deviceId : ''}|${q.what}` })
      const later = q.what.includes('5-hour')
        ? 'once the plan’s 5-hour window resets'
        : q.what.includes('weekly')
          ? 'once the plan’s weekly limit resets'
          : q.what.includes('month')
            ? 'next month (months start on the 1st, UTC)'
            : 'tomorrow (days start at midnight UTC)'
      return q.device
        ? `This device has reached ${q.what.replace('this device’s', 'its')}. Use another device, ask an admin to raise it, or try again ${later}.`
        : `You've reached ${q.what}. Ask an admin to raise it, or try again ${later}.`
    }
    if (q.state === 'warn') {
      const key = `${user.id}|${q.device ? deviceId : ''}|${q.what}|${dayStart(Date.now())}`
      if (!this.warned.has(key)) {
        this.warned.add(key)
        this.toCaller('web:notice', { text: `You've used ${Math.floor(q.pct * 100)}% of ${q.what}.`, link: { href: '/account#by-device', label: 'See usage' } })
      }
    }
    const metas = (await this.o.handlers.get('sessions:list')?.()) as { id: string; engine?: string; model?: string; permissionMode?: string }[] | undefined
    const meta = metas?.find((m) => m.id === chatId)
    // a chat left in Full access or Auto by someone else, or from before the admin turned it off: it asks again
    if (meta && isUnattended(meta.permissionMode) && !this.accessFor(user, deviceId).features.fullAccess) {
      await this.o.handlers.get('chat:setMode')?.(chatId, 'default')
      this.toCaller('web:notice', { text: 'Full access and Auto are turned off for you, so this chat now asks before Claude acts.' })
    }
    const engine = meta?.engine || 'claude'
    const model = this.chatModel.get(chatId) || meta?.model || 'default'
    this.lastSender.set(chatId, { userId: user.id, deviceId, engine, model })
    this.usage.add({ t: Date.now(), kind: 'message', userId: user.id, deviceId, chatId, engine, model, in: 0, out: 0, cost: 0 })
    return null
  }

  /** To admins' open pages only. */
  private toAdmins(channel: string, payload: unknown): void {
    const data = `data: ${encodeWire({ ch: channel, payload })}\n\n`
    for (const c of this.clients.values()) if (c.role === 'admin') c.res.write(data)
  }

  private firstAdminId(): string {
    return this.auth.listUsers().find((u) => u.role === 'admin')?.id ?? ''
  }

  /** Add to the audit log: what, who, from where, and to whom or what. */
  private record(
    a: string,
    o: { req?: IncomingMessage; user?: { id: string; username: string }; byName?: string; deviceId?: string; target?: AuditTarget; detail?: string; dedupe?: string } = {}
  ): void {
    const d = o.deviceId && !o.deviceId.startsWith('key:') ? this.auth.getDevice(o.deviceId) : undefined
    // a call from the VS Code extension or the command line names its app key
    const app = o.deviceId?.startsWith('key:') ? this.appKeys.byId(o.deviceId.slice(4)) : undefined
    try {
      this.auditLog.add(
        { t: Date.now(), a, by: o.user?.id, byName: o.user?.username ?? o.byName, target: o.target, ip: o.req ? this.ip(o.req) : undefined, deviceId: o.deviceId, device: d ? this.auth.deviceName(d) : app ? `${app.name} (app key)` : undefined, detail: o.detail },
        o.dedupe
      )
    } catch (e) {
      log('error', 'web: could not write the audit log:', e)
    }
  }

  private userTarget(u: { id: string; username: string }): AuditTarget {
    return { kind: 'user', id: u.id, name: u.username }
  }

  private deviceTarget(d: { id: string; userId: string } & Parameters<WebAuth['deviceName']>[0]): AuditTarget {
    return { kind: 'device', id: d.id, name: `${this.auth.deviceName(d)} (${this.auth.getUser(d.userId)?.username ?? '?'})` }
  }

  /** Who a chat belongs to: whoever started it; chats from before accounts belong to the main admin. */
  chatOwner(chatId: string): string {
    return this.owners.owner(chatId) ?? this.auth.primaryId
  }

  projectOwner(projectId: string): string {
    return this.workspaces.projectOwner(projectId) ?? this.auth.primaryId
  }

  /** What someone may do with a chat (a super admin with everyone's chats on may do everything with every chat). */
  access(userId: string, chatId: string): ChatAccess | null {
    if (this.chatOwner(chatId) === userId || this.seesAll(userId)) return 'owner'
    return this.workspaces.sharedLevel(chatId, userId) ?? null
  }

  /**
   * A super admin who has "Show everyone's chats" on. Like sudo, their powers over other people's chats and
   * projects only apply while it's on; with it off they're an admin like any other.
   */
  private seesAll(userId: string): boolean {
    return this.auth.isSuper(userId) && !!this.o.personal?.getUserSettings(userId).showAllChats
  }

  private scope(userId: string, role: Role): Scope {
    if (this.seesAll(userId)) return { chat: () => 'owner', project: () => true }
    return {
      chat: (id) => this.access(userId, id),
      project: (id) => role !== 'guest' && this.projectOwner(id) === userId
    }
  }

  /** A chat as someone it's shared with sees it: who shared it, and whether they can send in it. */
  private annotate<T extends { id: string }>(full: T, userId: string): T & { shared?: { by: string; level: ShareLevel }; ownedBy?: string } {
    if (this.chatOwner(full.id) === userId) return full
    // the owner's own groups, archive and unread marks are theirs alone
    const meta: T = { ...full, group: undefined, archived: undefined, unread: undefined }
    const owner = this.auth.getUser(this.chatOwner(meta.id))
    const name = owner?.name || owner?.username || 'someone'
    // a super admin looking at someone else's chat: whose it is (they can do everything with it)
    if (this.seesAll(userId)) return { ...meta, ownedBy: name }
    const level = this.workspaces.sharedLevel(meta.id, userId)
    return level ? { ...meta, shared: { by: name, level } } : meta
  }

  /** Someone's own global memory: the main admin keeps the shared one from before accounts. */
  private memoryOf(userId: string): { get(): MemoryItem[]; set(items: MemoryItem[]): void } {
    const p = this.o.personal!
    return userId === this.auth.primaryId
      ? { get: () => p.getGlobalMemory(), set: (items) => p.setGlobalMemory(items) }
      : { get: () => p.getUserMemory(userId), set: (items) => p.setUserMemory(userId, items) }
  }

  /** What a chat runs with for its owner: their memory, name and settings, and the chats they may search. */
  personalFor(chatId: string): PersonalContext | null {
    if (!this.o.personal || !this.auth.hasAccount) return null
    const userId = this.chatOwner(chatId)
    const user = this.auth.getUser(userId)
    if (!user) return null
    const own = this.o.personal.getUserSettings(userId)
    // tools follow whoever sent the latest message, on the device they sent it from
    const sender = this.lastSender.get(chatId)
    const by = (sender && this.auth.getUser(sender.userId)) || user
    const access = this.accessFor(by, sender?.userId === by.id ? sender.deviceId : undefined)
    // their own skills, plugins and connectors: only in their own chat, only when they sent the message
    // (someone a chat is shared with never runs them), and only while it's on for them and that device
    const mine = by.id === userId && user.role !== 'guest' && access.features.ownExtensions ? this.ownPlace(user) : null
    return {
      memory: this.memoryOf(userId),
      settings: withCodex({ userName: user.name, ...own }, settingsOverlay(access)),
      // their own effort, thinking and web search change how Claude Code starts, so an idle chat restarts for them
      accessKey: accessKey(access) + `|${own.effort ?? ''},${own.claudeThinking ?? ''},${own.webSearch ?? ''}` + (mine ? `|own${this.own.version(userId)}` : ''),
      own: mine ? this.own.forChat(mine, access.features.connectors) : undefined,
      strictMcp: !access.features.connectors,
      canSee: (id) => {
        const sc = this.scope(userId, user.role)
        return sc.listedChat ? sc.listedChat(id) : !!sc.chat(id)
      }
    }
  }

  /** Why someone's scheduled task can't run now (their account, Admin → Features or a limit), or null. */
  scheduleBlocked(userId: string, deviceId?: string, research = false): string | null {
    const user = this.auth.getUser(userId)
    if (!user || user.disabled) return 'Its owner’s account is turned off or removed.'
    if (user.expiresAt && user.expiresAt < Date.now()) return 'Its owner’s account has expired.'
    if (user.role === 'guest') return 'Guest accounts can’t run scheduled tasks.'
    const access = this.accessFor(user, deviceId)
    if (!access.features.scheduled) return featureOffText('scheduled', this.offByDevice(user, deviceId, 'scheduled'))
    if (research && !access.features.research) return featureOffText('research', this.offByDevice(user, deviceId, 'research'))
    const q = this.usage.check(user.id, user.role, Date.now(), deviceId)
    if (q.state === 'blocked') return q.device ? `The device it was set up on has reached ${q.what.replace('this device’s', 'its')}.` : `Its owner has reached ${q.what}.`
    return null
  }

  /**
   * A chat started for someone without a call of theirs (a scheduled task): it's theirs, starts with
   * their own model and permission mode, and runs with what they may use on the device they set it up from.
   */
  async adoptChat(chatId: string, userId: string, deviceId?: string): Promise<void> {
    const user = this.auth.getUser(userId)
    if (!user) return
    this.owners.set(chatId, userId)
    this.tellSyncListeners({ sessionId: chatId })
    const metas = (await this.o.handlers.get('sessions:list')?.()) as SessionMetaLite[] | undefined
    const meta = metas?.find((m) => m.id === chatId)
    if (meta) await this.applyOwnDefaults(meta, user, deviceId)
    this.lastSender.set(chatId, { userId, deviceId, engine: meta?.engine || 'claude', model: meta?.model || 'default' })
    this.usage.add({ t: Date.now(), kind: 'message', userId, deviceId, chatId, engine: meta?.engine || 'claude', model: meta?.model || 'default', in: 0, out: 0, cost: 0 })
  }

  /** A new chat takes the person's own model and permission mode, when they've picked them (and may use it). */
  private async applyOwnDefaults(meta: SessionMetaLite, user: WebUser, deviceId?: string): Promise<void> {
    const own = this.o.personal?.getUserSettings(user.id) ?? {}
    // a Claude model of their own, on a Claude chat; an empty pick ("Claude Code default") keeps the server's default (Sonnet)
    const claudeChat = !meta.engine || meta.engine === 'claude'
    if (claudeChat && own.defaultModel && own.defaultModel !== meta.model) {
      await this.o.handlers.get('chat:setModel')?.(meta.id, own.defaultModel)
      meta.model = own.defaultModel
    }
    let mode = own.defaultPermissionMode ?? meta.permissionMode
    if ((user.role === 'guest' || !this.accessFor(user, deviceId).features.fullAccess) && isUnattendedMode(mode)) mode = 'default'
    if (mode && mode !== meta.permissionMode) {
      await this.o.handlers.get('chat:setMode')?.(meta.id, mode)
      meta.permissionMode = mode
    }
  }

  /** After how many days without activity someone's chat archives itself (their Settings → VS Code; 0: never). */
  archiveDaysFor(chatId: string): number {
    const user = this.auth.getUser(this.chatOwner(chatId))
    if (!user || !this.o.personal) return 0
    return archiveDays(this.o.personal.getUserSettings(user.id).vscode, this.accessFor(user).features)
  }

  /** What's on for someone on a device (Admin → Features). */
  accessFor(user: Pick<WebUser, 'id' | 'role'>, deviceId?: string): FeatureAccess {
    return this.features.resolve(user.role, user.id, deviceId)
  }

  /** Whether a feature is off because of the device (not the person or their role). */
  private offByDevice(user: WebUser, deviceId: string | undefined, key: FeatureKey): boolean {
    return !!deviceId && this.features.explain(user.role, user.id, deviceId).features[key].from === 'device'
  }

  /** Every open page hears what's on for it now, after an admin changes the features. */
  private pushFeatures(): void {
    for (const c of this.clients.values()) {
      const u = this.auth.getUser(c.userId)
      if (u) c.res.write(`data: ${encodeWire({ ch: 'web:features', payload: this.accessFor(u, c.deviceId) })}\n\n`)
    }
  }

  /** The settings someone sees: the server's, with their own on top. */
  private settingsFor(user: WebUser, base: AppSettings): AppSettings {
    const home = this.linux.isolated(user) ? this.linux.forUser(user)?.home : undefined
    if (home) base = { ...base, defaultCwd: home }
    // the server's connectors, for anyone but an admin: their names and kinds, never their commands, tokens or keys
    if (user.role !== 'admin') base = { ...base, mcpServers: Object.fromEntries(Object.entries(base.mcpServers ?? {}).map(([k, v]) => [k, publicConnector(v)])) }
    if (!this.o.personal) return base
    return withCodex({ ...base, userName: user.name }, this.o.personal.getUserSettings(user.id)) as AppSettings
  }

  /** Where someone's own things live: with a Linux user of their own, in their home and run as them. */
  private ownPlace(user: WebUser): OwnPlace | null {
    if (!this.linux.isolated(user)) return { userId: user.id, runAs: null }
    const r = this.linux.forUser(user)
    return r ? { userId: user.id, runAs: r } : null
  }

  /** Someone's own skills, plugins and connectors (the feature itself is checked before this, like any other). */
  private async ownCall(user: WebUser, ch: string, args: unknown[]): Promise<{ value: unknown } | { error: string }> {
    if (user.role === 'guest') return { error: 'Guest accounts can’t add skills, plugins or connectors of their own.' }
    const p = this.ownPlace(user)
    if (!p) return { error: 'Your folder on this server couldn’t be set up. Ask an admin to look at Admin → Server.' }
    switch (ch) {
      case 'own:state':
        return { value: await this.own.state(p) }
      case 'own:readSkill': {
        const r = this.own.readSkill(p, args[0])
        return 'error' in r ? r : { value: r }
      }
      case 'own:saveSkill':
        return { value: this.own.saveSkill(p, args[0]) }
      case 'own:deleteSkill':
        return { value: this.own.deleteSkill(p, args[0]) }
      case 'own:saveConnector':
        return { value: this.own.saveConnector(p, args[0], args[1], args[2]) }
      case 'own:removeConnector':
        return { value: this.own.removeConnector(p, args[0]) }
      case 'own:toggleConnector':
        return { value: this.own.toggleConnector(p, args[0], args[1]) }
      case 'own:availablePlugins':
        return { value: await this.own.availablePlugins(p) }
      case 'own:pluginAction':
        return { value: await this.own.pluginAction(p, args[0]) }
    }
    return { error: `Unknown call ${ch}` }
  }

  /**
   * Calls about what each person keeps for themselves (settings, their own memory), answered here.
   * Returns undefined for calls the app answers.
   */
  private async personalCall(user: WebUser, ch: string, args: unknown[], deviceId?: string): Promise<{ value: unknown; serverChange?: boolean } | { error: string } | undefined> {
    // the terminal is a shell on the server: admins only, and each terminal only for whoever opened it
    if (ch.startsWith('terminal:')) {
      const n = TERMINAL_CALLS[ch]
      const fn = this.o.handlers.get(ch)
      if (n === undefined || !fn) return { error: `Unknown call ${ch}` }
      if (user.role !== 'admin') return { error: 'Only an admin can use the terminal on this Photon.' }
      const a = args.slice(0, n)
      while (a.length < n) a.push(undefined)
      return { value: await fn(...a, user.id) }
    }
    // the company model: each person's own key, so the server says whose (a browser never names one)
    if (ch.startsWith('company:')) {
      const n = COMPANY_CALLS[ch]
      const fn = this.o.handlers.get(ch)
      if (n === undefined || !fn) return { error: `Unknown call ${ch}` }
      const a = args.slice(0, n)
      while (a.length < n) a.push(undefined)
      return { value: await fn(...a, user.id) }
    }
    // their own skills, plugins and connectors: only theirs, whoever's they name
    if (ch.startsWith('own:')) return this.ownCall(user, ch, args)
    if (ch === 'web:usage') {
      await this.plan.fresh()
      return { value: this.myDeviceUsage(user, deviceId) }
    }
    const p = this.o.personal
    if (!p) return undefined
    if (ch === 'web:push') return { value: await this.pushCall(user, String(args[0]), args[1], args[2]) }
    if (ch === 'settings:get') return { value: this.settingsFor(user, (await this.o.handlers.get('settings:get')!()) as AppSettings) }
    if (ch === 'settings:set') {
      const patch = { ...((args[0] ?? {}) as Partial<AppSettings>) }
      const mine: Partial<AppSettings> = {}
      for (const k of Object.keys(patch) as (keyof AppSettings)[])
        if (PERSONAL_SETTINGS.has(k)) {
          ;(mine as Record<string, unknown>)[k] = patch[k]
          delete patch[k]
        }
      if (user.role === 'guest' && isUnattendedMode(mine.defaultPermissionMode)) delete mine.defaultPermissionMode
      // only the known switches, as true or false
      if ('codex' in mine) mine.codex = cleanCodex(mine.codex)
      if ('vscode' in mine) mine.vscode = cleanVscode(mine.vscode)
      if ('chatGroups' in mine) mine.chatGroups = cleanGroups(mine.chatGroups)
      if ('voiceChat' in mine) mine.voiceChat = cleanVoiceChat(mine.voiceChat)
      // Claude's effort, thinking and web search: only the values Photon knows
      if ('effort' in mine && !['', 'low', 'medium', 'high', 'xhigh', 'max'].includes(String(mine.effort))) delete mine.effort
      if ('claudeThinking' in mine && mine.claudeThinking !== 'adaptive' && mine.claudeThinking !== 'off') delete mine.claudeThinking
      if ('webSearch' in mine && typeof mine.webSearch !== 'boolean') delete mine.webSearch
      if (typeof mine.userName === 'string') {
        mine.userName = mine.userName.trim().slice(0, 60)
        if (mine.userName) this.auth.setName(user.id, mine.userName)
      }
      if (Object.keys(patch).length && user.role !== 'admin') {
        if (!Object.keys(mine).length) return { error: 'Only an admin can change this. Ask the admin of this Photon.' }
        // the person's own part still saves
      }
      if (Object.keys(mine).length) p.setUserSettings(user.id, mine)
      const base = Object.keys(patch).length && user.role === 'admin' ? await this.o.handlers.get('settings:set')!(patch) : await this.o.handlers.get('settings:get')!()
      return { value: this.settingsFor(user, base as AppSettings), serverChange: !!Object.keys(patch).length && user.role === 'admin' }
    }
    // each person's own groups of chats (VS Code's Chats list)
    if (ch === 'groups:list') return { value: cleanGroups(p.getUserSettings(user.id).chatGroups) }
    if (ch === 'groups:save') {
      const groups = cleanGroups(args[0])
      p.setUserSettings(user.id, { chatGroups: groups })
      return { value: groups }
    }
    // scheduled tasks are each person's own: the server says whose (and from which device)
    if (ch.startsWith('schedules:')) {
      if (user.role === 'guest') return { error: 'Guest accounts can’t schedule tasks.' }
      const fn = this.o.handlers.get(ch)
      if (!fn) return undefined
      if (ch === 'schedules:list') return { value: await fn(user.id) }
      if (ch === 'schedules:save') {
        const input = (args[0] ?? {}) as { projectId?: unknown; research?: unknown }
        if (input.research && !this.accessFor(user, deviceId).features.research) return { error: featureOffText('research', this.offByDevice(user, deviceId, 'research')) }
        // only a project of theirs
        if (typeof input.projectId === 'string' && input.projectId && !this.scope(user.id, user.role).project(input.projectId)) return { error: 'That project belongs to someone else.' }
        return { value: await fn(args[0], { owner: user.id, deviceId }) }
      }
      if (ch === 'schedules:runNow') {
        const why = this.scheduleBlocked(user.id, deviceId)
        if (why) return { error: why }
      }
      return { value: await fn(args[0], user.id) }
    }
    if (ch === 'memory:global') return { value: user.role === 'guest' ? [] : this.memoryOf(user.id).get() }
    if (ch.startsWith('memory:') && (args[0] === null || args[0] === undefined)) {
      if (user.role === 'guest') return { error: 'Guest accounts can only use their own chats.' }
      const mem = this.memoryOf(user.id)
      const store = { getGlobalMemory: mem.get, setGlobalMemory: mem.set, getProject: (id: string) => p.getProject(id), upsertProject: (x: Project) => p.upsertProject(x) }
      if (ch === 'memory:add') addMemory(store, undefined, String(args[1] ?? ''), 'you')
      else if (ch === 'memory:edit') editMemory(store, undefined, String(args[1] ?? ''), String(args[2] ?? ''))
      else if (ch === 'memory:remove') removeMemory(store, undefined, String(args[1] ?? ''))
      else if (ch === 'memory:clear') setMemory(store, undefined, [])
      else return undefined
      return { value: { items: mem.get() } }
    }
    return undefined
  }

  // ---------------------------------------------------------------- running the server
  /** Write a server backup now (by someone, or on schedule). */
  private backupNow(by?: WebUser, req?: IncomingMessage, deviceId?: string): { name: string } | null {
    try {
      const b = this.backups.run()
      log('info', `web: server backup written (${b.name}, ${Math.round(b.size / 1024)} KB)`)
      if (by) this.record('backup.server', { req, user: by, deviceId, target: { kind: 'server', name: b.name } })
      return b
    } catch (e) {
      log('error', 'web: server backup failed:', e)
      this.record('backup.failed', { req, user: by, byName: by ? undefined : 'Photon', deviceId, detail: (e as Error).message, dedupe: 'backup.failed' })
      return null
    }
  }

  private async checkUpdate(): Promise<void> {
    const before = this.updates.state.latest
    const st = await this.updates.check()
    if (st.error) log('warn', `web: couldn't check for a newer release: ${st.error}`)
    else if (this.updates.available && st.latest !== before) {
      log('info', `web: Photon ${st.latest} is available (this server runs ${this.o.version})`)
      this.updateTold.clear()
      for (const c of this.clients.values())
        if (c.role === 'admin') {
          this.updateTold.add(c.userId)
          c.res.write(`data: ${encodeWire({ ch: 'web:notice', payload: { text: `Photon ${st.latest} is available. This server runs ${this.o.version}.`, link: { href: '/admin/server', label: 'How to update' } } })}\n\n`)
        }
    }
  }

  private async health(): Promise<HealthInfo> {
    const mem = process.memoryUsage()
    let disk: HealthInfo['disk']
    try {
      const st = statfsSync(this.o.dataDir)
      disk = { free: st.bavail * st.bsize, total: st.blocks * st.bsize }
    } catch {
      disk = undefined
    }
    const ids = ((await this.o.handlers.get('sessions:list')?.()) ?? []) as { id: string }[]
    const running = this.o.handlers.get('sessions:running')
    let chatsRunning = 0
    if (running) for (const m of ids) if (await running(m.id)) chatsRunning++
    const online = new Set([...this.clients.values()].map((c) => c.userId))
    const devices = new Set([...this.clients.values()].map((c) => c.deviceId ?? c.session))
    const chain = this.auditLog.verify()
    const chatBackups = (await this.o.handlers.get('backup:status')?.()) as HealthInfo['chatBackups'] | undefined
    return {
      version: this.o.version,
      update: { ...this.updates.state, off: this.o.updateCheck === false, available: this.updates.available },
      uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
      memory: { rss: mem.rss, heap: mem.heapUsed },
      disk,
      dataSize: folderSize(this.o.dataDir),
      online: online.size,
      devicesOnline: devices.size,
      signedIn: this.auth.listSessions().length,
      chatsRunning,
      failures24h: this.auditLog.query({ from: Date.now() - 86_400_000, cat: 'problems' }).filter((e) => e.a.startsWith('signin.')).length,
      chain: { ok: chain.ok, count: chain.count },
      backups: this.backups.list(),
      backupDir: this.backups.dir,
      backupError: this.backups.lastError,
      chatBackups: chatBackups ? { hasPassword: !!chatBackups.hasPassword, lastAt: chatBackups.lastAt, lastError: chatBackups.lastError } : undefined,
      metrics: !!this.o.metricsToken
    }
  }

  private async serverHtml(extra: { notice?: string; error?: string } = {}): Promise<string> {
    return adminServerPage({ info: await this.health(), pendingDevices: this.auth.listDevices().filter((d) => d.status === 'pending').length, linux: this.linuxView(), ...extra })
  }

  /** Separate Linux users, for Admin → Server. */
  private linuxView(): LinuxUsersView {
    const a = this.linux.availability()
    const people = this.linux.people().flatMap((p) => {
      const u = this.auth.getUser(p.userId)
      return u ? [{ username: u.username, role: u.role, uid: p.uid, folder: p.folder, note: p.note }] : []
    })
    return { available: a.ok, why: a.why, on: this.linux.on, savedOn: this.linux.savedOn, signInTravels: this.o.signInTravels?.() ?? false, usersDir: this.linux.usersDir, people }
  }

  /** Turn separate Linux users on: everyone but admins gets their own user and folder, with their projects copied in. */
  private async linuxOn(): Promise<string | null> {
    if (!(this.o.signInTravels?.() ?? false))
      return 'Claude is signed in through the browser on this server, and that sign-in can’t be shared with other Linux users. Sign in with a token from `claude setup-token` (Settings → Account) first.'
    const problem = this.linux.setEnabled(true)
    if (problem) return problem
    await this.linuxMoveProjects()
    return null
  }

  /** Copy the folders of everyone's projects into their own folder (the originals stay). */
  private async linuxMoveProjects(only?: string): Promise<void> {
    const projects = ((await this.o.handlers.get('projects:list')?.()) as { id: string; cwd?: string; dirs?: string[] }[] | undefined) ?? []
    const update = this.o.handlers.get('projects:update')
    for (const pu of this.auth.listUsers()) {
      if (only && pu.id !== only) continue
      const u = this.auth.getUser(pu.id)
      if (!u || !this.linux.isolated(u)) continue
      const theirs = projects.filter((p) => this.workspaces.projectOwner(p.id) === u.id)
      try {
        await this.linux.moveProjects(u, theirs, async (id, patch) => update?.(id, patch))
      } catch (e) {
        log('error', `separate Linux users: copying ${u.username}'s projects failed:`, e)
      }
    }
  }

  /** Numbers for Prometheus, behind a bearer token (off without one). */
  private async metrics(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const token = this.o.metricsToken
    if (!token) return send(res, 404, 'text/plain', 'Not found')
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
    const a = createHash('sha256').update(given).digest()
    const b = createHash('sha256').update(token).digest()
    if (!timingSafeEqual(a, b)) {
      res.setHeader('www-authenticate', 'Bearer')
      return send(res, 401, 'text/plain', 'Unauthorized')
    }
    const h = await this.health()
    const users = this.auth.listUsers()
    const today = this.usage.since(Date.now() - 86_400_000)
    const g = (name: string, help: string, value: number | { labels: Record<string, string>; value: number }[]): Metric => ({ name, help, type: 'gauge', values: typeof value === 'number' ? [{ value }] : value })
    const body = metricsText([
      g('localclaude_up', 'The server is running.', 1),
      g('localclaude_info', 'Version of this server.', [{ labels: { version: h.version }, value: 1 }]),
      g('localclaude_uptime_seconds', 'Seconds since the server started.', h.uptimeSec),
      g('localclaude_resident_memory_bytes', 'Memory the server process uses.', h.memory.rss),
      g('localclaude_disk_free_bytes', 'Free space where the data folder is.', h.disk?.free ?? 0),
      g('localclaude_data_bytes', 'Size of the data folder.', h.dataSize),
      g('localclaude_users', 'Accounts by role (turned-off accounts left out).', (['admin', 'member', 'guest'] as const).map((role) => ({ labels: { role }, value: users.filter((u) => u.role === role && !u.disabled).length }))),
      g('localclaude_people_online', 'People with the app open now.', h.online),
      g('localclaude_signed_in_browsers', 'Browser sessions that are signed in.', h.signedIn),
      g('localclaude_chats_running', 'Chats where Claude is working now.', h.chatsRunning),
      g('localclaude_signin_failures_24h', 'Wrong or refused sign-ins in the last 24 hours.', h.failures24h),
      g('localclaude_tokens_24h', 'Tokens used in the last 24 hours.', today.reduce((n, e) => n + (e.in ?? 0) + (e.out ?? 0), 0)),
      g('localclaude_audit_log_ok', '1 while the activity log is unchanged.', h.chain.ok ? 1 : 0),
      g('localclaude_server_backup_last_timestamp_seconds', 'When the newest server backup was made.', h.backups[0] ? Math.floor(h.backups[0].at / 1000) : 0),
      g('localclaude_update_available', '1 when a newer release is out.', h.update.available ? 1 : 0)
    ])
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store' })
    res.end(body)
  }

  // ---------------------------------------------------------------- sharing
  private async chatMeta(id: string): Promise<{ id: string; title: string; updatedAt?: number } | undefined> {
    const metas = (await this.o.handlers.get('sessions:list')?.()) as { id: string; title: string; updatedAt?: number }[] | undefined
    return metas?.find((m) => m.id === id)
  }

  private async shareHtml(user: WebUser, chat: { id: string; title: string }, extra: { newLink?: string; notice?: string; error?: string } = {}): Promise<string> {
    const people: ShareRow[] = this.workspaces
      .people(chat.id)
      .map((p) => ({ ...p, u: this.auth.getUser(p.userId) }))
      .filter((p) => p.u)
      .map((p) => ({ userId: p.userId, username: p.u!.username, name: p.u!.name, level: p.level }))
    const taken = new Set([user.id, ...people.map((p) => p.userId)])
    const candidates = this.auth
      .listUsers()
      .filter((u) => !taken.has(u.id) && !u.disabled)
      .map((u) => ({ id: u.id, username: u.username, name: u.name }))
    const links: LinkRow[] = this.workspaces.links(chat.id).map((l) => ({ id: l.id, createdAt: l.createdAt, expiresAt: l.expiresAt, views: l.views, lastViewedAt: l.lastViewedAt }))
    return sharePage({ chat, people, candidates, links, ...extra })
  }

  private async shareRoute(req: IncomingMessage, res: ServerResponse, user: WebUser, deviceId: string, chatId: string): Promise<void> {
    const chat = await this.chatMeta(chatId)
    if (!chat || this.access(user.id, chatId) !== 'owner') return html(res, 404, this.accountHtml(user, deviceId, undefined, 'Only the person who started a chat can share it.'))
    if (!this.accessFor(user, deviceId).features.sharing) return html(res, 403, this.accountHtml(user, deviceId, undefined, featureOffText('sharing', this.offByDevice(user, deviceId, 'sharing'))))
    if (req.method === 'GET') return html(res, 200, await this.shareHtml(user, chat))
    if (req.method !== 'POST') return send(res, 405, 'text/plain', 'Method not allowed')
    if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const f = await readForm(req)
    const target = { kind: 'chat' as const, id: chat.id, name: chat.title || 'Untitled chat' }
    const level: ShareLevel | undefined = f.level === 'view' || f.level === 'chat' ? f.level : undefined
    const person = f.user ? this.auth.getUser(f.user) : undefined
    switch (f.action) {
      case 'add':
      case 'level': {
        if (!person || person.id === user.id || !level) return html(res, 400, await this.shareHtml(user, chat, { error: 'Pick someone to share with.' }))
        this.workspaces.share(chat.id, person.id, level)
        this.record('chat.shared', { req, user, deviceId, target, detail: `with ${person.username}: ${level === 'view' ? 'can read' : 'can read and chat'}` })
        this.toUser(person.id, 'web:notice', { text: `${user.name} shared “${chat.title || 'a chat'}” with you.` })
        this.refreshLists(person.id)
        return html(res, 200, await this.shareHtml(user, chat, { notice: `Shared with ${person.name}.` }))
      }
      case 'remove': {
        if (!person) return html(res, 400, await this.shareHtml(user, chat, { error: 'That person no longer has it.' }))
        this.workspaces.share(chat.id, person.id, null)
        this.record('chat.unshared', { req, user, deviceId, target, detail: `with ${person.username}` })
        this.refreshLists(person.id)
        return html(res, 200, await this.shareHtml(user, chat, { notice: `${person.name} no longer has this chat.` }))
      }
      case 'link': {
        try {
          const { token, link } = this.workspaces.createLink(chat.id, user.id, Number(f.days))
          this.record('link.created', { req, user, deviceId, target, detail: link.expiresAt ? `works until ${new Date(link.expiresAt).toISOString().slice(0, 10)}` : 'works until revoked' })
          return html(res, 200, await this.shareHtml(user, chat, { newLink: `${this.origin(req)}/s/${token}` }))
        } catch (e) {
          return html(res, 400, await this.shareHtml(user, chat, { error: (e as Error).message }))
        }
      }
      case 'revoke':
        if (this.workspaces.revokeLink(chat.id, f.link ?? '')) this.record('link.revoked', { req, user, deviceId, target })
        return html(res, 200, await this.shareHtml(user, chat, { notice: 'Link revoked. It no longer works.' }))
      default:
        return redirect(res, `/chats/${encodeURIComponent(chat.id)}/share`)
    }
  }

  /** A chat opened by its read-only link. */
  private async sharedChat(req: IncomingMessage, res: ServerResponse, token: string): Promise<void> {
    const ip = this.ip(req)
    if (this.auth.lockedFor(ip)) return html(res, 429, linkGonePage())
    const found = this.workspaces.openLink(token)
    const chat = found ? await this.chatMeta(found.chatId) : undefined
    if (!found || !chat) {
      this.auth.recordFailure(ip, undefined, { global: false })
      return html(res, 404, linkGonePage())
    }
    const history = ((await this.o.handlers.get('sessions:history')?.(chat.id)) ?? []) as { role: string; parts: { kind: string; text?: string; name?: string }[]; parentToolUseId?: string | null }[]
    const messages = history
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.parentToolUseId)
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        text: m.parts
          .filter((x) => x.kind === 'text')
          .map((x) => x.text ?? '')
          .join('\n\n'),
        tools: m.parts.filter((x) => x.kind === 'tool').map((x) => `Used ${x.name ?? 'a tool'}`)
      }))
      .filter((m) => m.text.trim() || m.tools.length)
    const owner = this.auth.getUser(this.chatOwner(chat.id))
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.setHeader('Cache-Control', 'no-store')
    return html(res, 200, sharedChatPage({ title: chat.title, owner: owner?.name || 'someone', updatedAt: chat.updatedAt, messages }))
  }

  /** To one person's open pages. */
  private toUser(userId: string, channel: string, payload: unknown): void {
    const data = `data: ${encodeWire({ ch: channel, payload })}\n\n`
    for (const c of this.clients.values()) if (c.userId === userId) c.res.write(data)
  }

  /** Ask someone's open pages to load their chat list again (a chat was shared with them, or stopped being). */
  private refreshLists(userId: string): void {
    this.toUser(userId, 'web:refresh', { what: 'sessions' })
  }

  /** Exports only reach what the person may see; everything at once is for admins. */
  private exportProblem(user: WebUser, args: unknown[], scope: Scope): string | null {
    const r = (args[0] ?? {}) as { scope?: string; sessionId?: string; sessionIds?: unknown; projectId?: string }
    if (r.scope === 'all') return user.role === 'admin' ? null : 'Only an admin can export everything. Export your chats or a project instead.'
    if (r.scope === 'project') return typeof r.projectId === 'string' && scope.project(r.projectId) ? null : 'That project belongs to someone else.'
    const ids = r.scope === 'chats' ? (Array.isArray(r.sessionIds) ? r.sessionIds : []) : [r.sessionId]
    return ids.length && ids.every((id) => typeof id === 'string' && !!scope.chat(id)) ? null : 'That chat belongs to someone else.'
  }

  // ---------------------------------------------------------------- desktop stand-ins
  /** Ask the browser to pick a folder (on the server) or files (uploaded from the visitor's computer). */
  pick(kind: 'folder' | 'files', opts: { title?: string; multi?: boolean; start?: string }): Promise<string[] | null> {
    if (!this.clients.size) return Promise.resolve(null)
    const id = randomBytes(8).toString('hex')
    const clientId = ctx.getStore()?.clientId
    const userId = ctx.getStore()?.user?.id
    return new Promise((res) => {
      const timer = setTimeout(() => this.finishPick(id, null), 15 * 60_000)
      this.picks.set(id, {
        resolve: (p) => {
          clearTimeout(timer)
          res(p)
        },
        clientId,
        userId
      })
      this.toCaller('web:pick', { id, kind, ...opts })
    })
  }

  private finishPick(id: string, paths: string[] | null, by?: string): void {
    const p = this.picks.get(id)
    if (!p) return
    // only the person the picker was shown to may answer it
    if (by !== undefined && p.userId && p.userId !== by) return
    this.picks.delete(id)
    p.resolve(paths)
  }

  /** A place to save a file the browser will then download (stands in for a save dialog). */
  saveTarget(defaultName: string): string {
    const name = basename(defaultName || 'download').replace(/[\\/:*?"<>|]/g, '_') || 'download'
    const dir = join(this.downloadsDir, randomBytes(8).toString('hex'))
    mkdirSync(dir, { recursive: true })
    const path = join(dir, name)
    ctx.getStore()?.downloads.push(path)
    return path
  }

  /** Offer a file on the server to the browser as a download. */
  offerDownload(path: string): void {
    if (!existsSync(path) || !statSync(path).isFile()) return
    const token = randomBytes(18).toString('base64url')
    this.downloads.set(token, { path, name: basename(path), expires: Date.now() + 3600_000, userId: ctx.getStore()?.user?.id })
    this.toCaller('web:download', { url: `/api/download/${token}`, name: basename(path) })
  }

  notice(text: string): void {
    this.toCaller('web:notice', { text })
  }

  open(url: string): void {
    this.toCaller('web:open', { url })
  }

  private registerChannels(): void {
    const h = this.o.handlers
    h.set('web:pickResult', (id, paths) => this.finishPick(String(id), Array.isArray(paths) ? paths.map(String) : null, ctx.getStore()?.user?.id ?? ''))
    h.set('web:session', () => {
      const c = ctx.getStore()
      return c?.user ? { user: publicUser(c.user), version: this.o.version, features: this.accessFor(c.user, c.deviceId) } : null
    })
    // answered for each person in personalCall; registered so the call is known
    h.set('web:push', () => null)
    h.set('web:usage', () => null)
    // someone with their own Linux user starts in their own folder, and can't go up from it
    const homeOf = (): string | undefined => {
      const u = ctx.getStore()?.user
      return u && this.linux.isolated(u) ? this.linux.forUser(u)?.home : undefined
    }
    h.set('web:listDir', (p) => {
      const home = homeOf()
      const out = listDir(typeof p === 'string' && p ? p : home || workspaceDir())
      if (home && resolve(out.path) === resolve(home)) out.parent = null
      return out
    })
    h.set('web:mkdir', (parent, name) => {
      const n = String(name)
      if (!n || /[\\/]/.test(n) || n === '.' || n === '..') throw new Error('Not a valid folder name')
      const dir = join(resolve(String(parent || homeOf() || workspaceDir())), n)
      mkdirSync(dir, { recursive: true })
      return dir
    })
  }

  // ---------------------------------------------------------------- HTTP
  start(): Promise<void> {
    const server = createServer((req, res) => {
      this.route(req, res).catch((e) => {
        log('error', 'web request failed:', e)
        if (!res.headersSent) send(res, 500, 'text/plain; charset=utf-8', 'Something went wrong')
        else res.end()
      })
    })
    server.requestTimeout = 0
    server.headersTimeout = 30_000
    setInterval(() => {
      for (const c of this.clients.values()) c.res.write(': keep-alive\n\n')
      const now = Date.now()
      for (const [t, d] of this.downloads) if (d.expires < now) this.downloads.delete(t)
      for (const [t, s] of this.pendingSetup) if (s.expires < now) this.pendingSetup.delete(t)
      for (const [t, c] of this.pkChallenges) if (c.expires < now) this.pkChallenges.delete(t)
      for (const [t, r] of this.totpResets) if (r.expires < now) this.totpResets.delete(t)
    }, 25_000).unref()
    // once an hour: the daily server backup and the daily check for a newer release
    const hourly = (): void => {
      if (this.auth.hasAccount && this.backups.due()) this.backupNow()
      if (this.o.updateCheck !== false && (!this.updates.state.checkedAt || Date.now() - this.updates.state.checkedAt >= 86_400_000)) void this.checkUpdate()
    }
    setTimeout(hourly, 5_000).unref()
    setInterval(hourly, 3_600_000).unref()
    return new Promise((ok, fail) => {
      server.once('error', fail)
      server.listen(this.o.port, this.o.host, () => {
        log('info', `web: listening on http://${this.o.host}:${this.o.port}`)
        if (!this.auth.hasAccount) {
          // one line, so `grep "setup code"` finds the code itself
          const banner = `Photon has no account yet. Open it in a browser and use this setup code: ${this.setupCode}`
          console.log(banner)
          log('info', 'web: waiting for first-time setup (setup code printed to the console)')
        }
        ok()
      })
    })
  }

  private ip(req: IncomingMessage): string {
    if (this.fromOwnProxy(req)) {
      const v = req.headers['x-photon-ip']
      if (typeof v === 'string' && /^[0-9a-f:.]{2,45}$/i.test(v.trim())) return v.trim()
    }
    if (this.o.trustProxy) {
      const cf = req.headers['cf-connecting-ip']
      if (typeof cf === 'string' && cf) return cf
      const xff = req.headers['x-forwarded-for']
      if (typeof xff === 'string' && xff) return xff.split(',')[0].trim()
    }
    return req.socket.remoteAddress ?? 'unknown'
  }

  /** The request came through our own Worker (it sent the shared proxy secret). */
  private fromOwnProxy(req: IncomingMessage): boolean {
    const v = req.headers['x-photon-proxy-secret']
    if (!this.o.proxySecret || typeof v !== 'string' || v.length !== this.o.proxySecret.length) return false
    return timingSafeEqual(Buffer.from(v), Buffer.from(this.o.proxySecret))
  }

  /** Where a request came from, when the proxy in front says ("Chennai, India"). */
  private place(req: IncomingMessage): string {
    return placeFromHeaders(req.headers, { trustProxy: this.o.trustProxy, proxySecret: this.fromOwnProxy(req) ? this.o.proxySecret : undefined })
  }

  private cookie(name: string, value: string, maxAge: number | null): string {
    // The sign-in and device cookies are Lax, not Strict: a phone opening the installed app from its home
    // screen (and Safari opening a home-screen app at all) counts as arriving from another site, and
    // Strict cookies aren't sent then, so the app showed the sign-in page every time it was opened.
    // Lax still keeps them off cross-site posts, fetches and frames; every form post and API call also
    // has to pass sameOrigin() (and API calls the x-localclaude header), and GET pages change nothing.
    const sameSite = name === COOKIE || name === DEVICE_COOKIE ? 'Lax' : 'Strict'
    const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', `SameSite=${sameSite}`]
    if (!this.o.insecureCookies) parts.push('Secure')
    if (maxAge !== null) parts.push(`Max-Age=${maxAge}`)
    return parts.join('; ')
  }

  /** Form posts and API calls must come from this site (on top of SameSite cookies). */
  private sameOrigin(req: IncomingMessage): boolean {
    const site = req.headers['sec-fetch-site']
    if (site !== undefined && site !== 'same-origin') return false
    const origin = req.headers.origin
    if (!origin || origin === 'null') return site === 'same-origin' || site === undefined
    try {
      return new URL(origin).host === req.headers.host || (!!this.o.publicUrl && new URL(origin).origin === this.o.publicUrl)
    } catch {
      return false
    }
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname
    const method = req.method ?? 'GET'
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    if (!this.o.insecureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000')

    if (path === '/healthz') return send(res, 200, 'text/plain', 'ok')
    if (path === '/metrics') return this.metrics(req, res)
    if (path === '/robots.txt') return send(res, 200, 'text/plain', 'User-agent: *\nDisallow: /\n')
    // the home-screen icon and app manifest, which browsers fetch without the session cookie
    if (PUBLIC_FILES.has(path)) return this.static(req, res, path)
    if (path === '/sw.js') {
      res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-cache', 'service-worker-allowed': '/' })
      return void res.end(serviceWorker(this.o.version))
    }
    if (path === '/offline.html') {
      res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache', 'content-security-policy': PAGE_CSP, 'x-frame-options': 'DENY' })
      return void res.end(OFFLINE_HTML)
    }
    if (path === '/offline.js') {
      res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-cache' })
      return void res.end(OFFLINE_JS)
    }
    if (path === '/auth.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' })
      return void res.end(PASSKEY_SCRIPT)
    }
    // sign-in, setup and invite posts: so many a minute from one address
    if (method === 'POST' && (path === '/login' || path.startsWith('/login/') || path.startsWith('/setup') || path.startsWith('/invite/'))) {
      const wait = this.limits.signIn.hit(this.ip(req))
      if (wait) {
        this.record('rate.limited', { req, detail: 'sign-in pages', dedupe: `rate|signin|${this.ip(req)}` })
        const text = `Too many requests from this address. Wait ${wait} seconds and try again.`
        res.setHeader('Retry-After', String(wait))
        return path.startsWith('/login/') ? json(res, 429, { error: text }) : html(res, 429, loginPage(text))
      }
    }

    // ---- chat sync with the desktop app (a sync key, not a session cookie)
    if (path.startsWith('/sync/')) return this.syncRoute(req, res, path, method, url)
    // ---- browser sign-in for apps: the app trades its one-time code for a key (no cookie: the code is the proof)
    if (path === '/connect/token') return this.connectToken(req, res, method)
    if (path === '/connect/poll') return this.connectPoll(req, res, method)
    // ---- the VS Code extension and the command line (an app key, not a session cookie)
    if (path.startsWith('/client/v1/')) return this.clientRoute(req, res, path, method)

    const cookies = parseCookies(req.headers.cookie)
    const token = cookies[COOKIE]

    // ---- first-time setup
    if (!this.auth.hasAccount) {
      if (path === '/setup' && method === 'POST') return this.setupPost(req, res)
      if (path === '/setup/totp' && method === 'POST') return this.signupTotpPost(req, res, cookies[SETUP_COOKIE], '/setup/totp')
      if (path === '/setup' || path === '/setup/totp') return html(res, 200, setupPage())
      if (path.startsWith('/api/')) return send(res, 401, 'application/json', '{"error":"setup"}')
      return redirect(res, '/setup')
    }

    // ---- invite and reset links (no session needed: the link is the key)
    const inv = /^\/invite\/([A-Za-z0-9_-]{1,100})(\/totp)?$/.exec(path)
    if (inv) {
      if (method === 'POST' && inv[2]) return this.signupTotpPost(req, res, cookies[SETUP_COOKIE], path)
      if (method === 'POST') return this.invitePost(req, res, inv[1])
      return this.inviteGet(req, res, inv[1])
    }

    // ---- read-only links to a chat (no account needed: the link is the key)
    const shared = /^\/s\/([A-Za-z0-9_-]{1,100})$/.exec(path)
    if (shared && method === 'GET') return this.sharedChat(req, res, shared[1])

    // ---- sign-in
    if (path === '/login' && method === 'POST') return this.loginPost(req, res)
    if (path === '/login/passkey/options' && method === 'POST') return this.passkeyOptions(req, res)
    if (path === '/login/passkey' && method === 'POST') return this.passkeyLogin(req, res, cookies[PASSKEY_COOKIE])
    if (path === '/login') return this.auth.check(token) ? redirect(res, '/') : html(res, 200, loginPage())
    if (path === '/logout' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const out = this.auth.check(token)
      if (out) this.record('signout', { req, user: out.user, deviceId: out.session.deviceId })
      this.auth.endSession(token)
      res.setHeader('Set-Cookie', this.cookie(COOKIE, '', 0))
      return redirect(res, '/login')
    }

    const signed = this.auth.check(token)
    if (!signed) {
      if (path.startsWith('/api/') || path.startsWith('/proto/')) return send(res, 401, 'application/json', '{"error":"signed out"}')
      // an app asking to sign in: back to its approve page after signing in
      if (path === '/connect' && method === 'GET' && url.search.length < 3000) res.setHeader('Set-Cookie', this.cookie(NEXT_COOKIE, encodeURIComponent(path + url.search), NEXT_COOKIE_AGE))
      return redirect(res, '/login')
    }
    const { session, user } = signed
    // sessions from before devices existed: this browser becomes a device now
    if (!session.deviceId) {
      const d = this.auth.deviceFor(user.id, cookies[DEVICE_COOKIE], String(req.headers['user-agent'] ?? ''), this.ip(req), true)
      this.auth.attachDevice(session, d.device.id)
      if (d.token) res.setHeader('Set-Cookie', this.cookie(DEVICE_COOKIE, d.token, DEVICE_COOKIE_AGE))
    }
    const deviceId = session.deviceId!
    this.auth.notePlace(deviceId, this.place(req))

    // ---- a new device waiting for an admin: only the waiting page
    if (signed.pending) {
      if (path === '/pending') return html(res, 200, pendingPage({ device: signed.device ? this.auth.deviceName(signed.device) : 'This browser', username: user.username, app: this.waitingApp(cookies) }))
      if (path.startsWith('/api/') || path.startsWith('/proto/')) return send(res, 403, 'application/json', '{"error":"pending"}')
      return redirect(res, '/pending')
    }
    // approved now: an app that asked to sign in (VS Code, the command line) carries on where it was
    if (path === '/pending') {
      const next = this.waitingConnect(cookies)
      if (next) res.setHeader('Set-Cookie', this.cookie(NEXT_COOKIE, '', 0))
      return redirect(res, next ?? '/')
    }

    // ---- signed in
    if (path === '/connect') return this.connectRoute(req, res, method, url, user, deviceId)
    if (path === '/api/session') return json(res, 200, { ok: true, shared: session.shared, version: this.o.version, user: publicUser(user) })
    if (path === '/logout-all' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      this.record('signout.all', { req, user, deviceId })
      this.auth.endUserSessions(user.id)
      res.setHeader('Set-Cookie', this.cookie(COOKIE, '', 0))
      return redirect(res, '/login')
    }
    if (path === '/account' && method === 'GET') await this.plan.fresh()
    if (path === '/account' && method === 'GET') return html(res, 200, this.accountHtml(user, deviceId, url.searchParams.get('passkey') === 'added' ? 'Passkey added. Next time you can use “Sign in with a passkey”.' : undefined))
    if (path === '/account/passkey/options' && method === 'POST') return this.passkeyRegisterOptions(req, res, user, signed.hash)
    if (path === '/account/passkey/register' && method === 'POST') return this.passkeyRegister(req, res, user, deviceId, signed.hash)
    if (path === '/account/passkey' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const f = await readForm(req)
      const k = this.auth.findPasskey(f.id ?? '')
      if (!k || k.userId !== user.id) return html(res, 404, this.accountHtml(user, deviceId, undefined, 'That passkey no longer exists.'))
      if (f.action === 'rename' && (f.name ?? '').trim()) {
        this.auth.renamePasskey(user.id, k.id, f.name!)
        this.record('passkey.renamed', { req, user, deviceId, detail: `${k.name} → ${(f.name ?? '').trim().slice(0, 60)}` })
        return html(res, 200, this.accountHtml(user, deviceId, 'Passkey renamed.'))
      }
      if (f.action === 'remove') {
        this.auth.removePasskey(user.id, k.id)
        this.record('passkey.removed', { req, user, deviceId, detail: k.name })
        return html(res, 200, this.accountHtml(user, deviceId, `${k.name} is removed. Also delete it from your device or password manager.`))
      }
      return redirect(res, '/account')
    }
    if (path.startsWith('/account/totp')) {
      const done = await this.totpResetRoute(req, res, path, method, user, deviceId, signed.hash)
      if (done !== false) return
    }
    if (path === '/account/backup-codes' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const f = await readForm(req)
      const ip = this.ip(req)
      const wait = this.auth.lockedFor(ip)
      if (wait) return html(res, 429, this.accountHtml(user, deviceId, undefined, `Too many tries. Wait ${Math.ceil(wait / 60)} minutes.`))
      const out = this.auth.makeBackupCodes(user.id, f.password ?? '', f.code ?? '')
      if (typeof out === 'string') {
        this.auth.recordFailure(ip)
        this.record('password.wrong', { req, user, deviceId, detail: 'making backup codes' })
        return html(res, 400, this.accountHtml(user, deviceId, undefined, out))
      }
      this.record('backup.made', { req, user, deviceId })
      res.setHeader('Cache-Control', 'no-store')
      return html(res, 200, this.accountHtml(user, deviceId, undefined, undefined, out))
    }
    if (path === '/account/sync-key' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const f = await readForm(req)
      if (f.action === 'revoke') {
        const row = this.syncKeys.revoke(user.id, f.id ?? '')
        if (!row) return html(res, 404, this.accountHtml(user, deviceId, undefined, 'That sync key no longer exists.'))
        this.dropSyncListeners(user.id, row.id)
        this.record('sync.key.revoked', { req, user, deviceId, detail: row.name })
        return html(res, 200, this.accountHtml(user, deviceId, `${row.name} can no longer sync. Disconnect it in its Settings → Sync too.`))
      }
      if (!this.o.sync) return html(res, 400, this.accountHtml(user, deviceId, undefined, 'Sync is off on this server.'))
      if (user.role === 'guest') return html(res, 403, this.accountHtml(user, deviceId, undefined, 'Guest accounts can’t sync chats.'))
      const ip = this.ip(req)
      const wait = this.auth.lockedFor(ip)
      if (wait) return html(res, 429, this.accountHtml(user, deviceId, undefined, `Too many tries. Wait ${Math.ceil(wait / 60)} minutes.`))
      if (!this.auth.verifyCode(user.id, (f.code ?? '').replace(/\s/g, ''))) {
        this.auth.recordFailure(ip)
        this.record('password.wrong', { req, user, deviceId, detail: 'making a sync key' })
        return html(res, 400, this.accountHtml(user, deviceId, undefined, 'That authenticator code isn’t right. Try the current one.'))
      }
      let made: { key: string; row: { name: string } }
      try {
        made = this.syncKeys.create(user.id, f.name ?? '')
      } catch (e) {
        return html(res, 400, this.accountHtml(user, deviceId, undefined, (e as Error).message))
      }
      this.record('sync.key.created', { req, user, deviceId, detail: made.row.name })
      res.setHeader('Cache-Control', 'no-store')
      return html(res, 200, this.accountHtml(user, deviceId, undefined, undefined, undefined, { key: made.key, name: made.row.name }))
    }
    if (path === '/account/app-key' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const f = await readForm(req)
      if (f.action === 'revoke') {
        const row = this.appKeys.revoke(user.id, f.id ?? '')
        if (!row) return html(res, 404, this.accountHtml(user, deviceId, undefined, 'That app key no longer exists.'))
        this.dropKeyClients(user.id, row.id)
        this.record('app.key.revoked', { req, user, deviceId, detail: row.name })
        return html(res, 200, this.accountHtml(user, deviceId, `${row.name} is signed out.`))
      }
      if (user.role === 'guest') return html(res, 403, this.accountHtml(user, deviceId, undefined, 'Guest accounts can’t use apps.'))
      const ip = this.ip(req)
      const wait = this.auth.lockedFor(ip)
      if (wait) return html(res, 429, this.accountHtml(user, deviceId, undefined, `Too many tries. Wait ${Math.ceil(wait / 60)} minutes.`))
      if (!this.auth.verifyCode(user.id, (f.code ?? '').replace(/\s/g, ''))) {
        this.auth.recordFailure(ip)
        this.record('password.wrong', { req, user, deviceId, detail: 'making an app key' })
        return html(res, 400, this.accountHtml(user, deviceId, undefined, 'That authenticator code isn’t right. Try the current one.'))
      }
      let made: { key: string; row: { name: string } }
      try {
        made = this.appKeys.create(user.id, f.name ?? '')
      } catch (e) {
        return html(res, 400, this.accountHtml(user, deviceId, undefined, (e as Error).message))
      }
      this.record('app.key.created', { req, user, deviceId, detail: made.row.name })
      res.setHeader('Cache-Control', 'no-store')
      return html(res, 200, this.accountHtml(user, deviceId, undefined, undefined, undefined, undefined, { key: made.key, name: made.row.name }))
    }
    if (path === '/account/device' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const f = await readForm(req)
      const d = this.auth.getDevice(f.id)
      if (!d || d.userId !== user.id) return html(res, 404, this.accountHtml(user, deviceId, undefined, 'That device no longer exists.'))
      if (f.action === 'rename') {
        const before = this.auth.deviceName(d)
        this.auth.renameDevice(user.id, d.id, f.name ?? '')
        this.record('device.renamed', { req, user, deviceId, target: this.deviceTarget(d), detail: `was ${before}` })
        return html(res, 200, this.accountHtml(user, deviceId, 'Device renamed.'))
      }
      if (f.action === 'signout' && d.id !== deviceId) {
        this.auth.endDeviceSessions(d.id)
        this.record('device.signout', { req, user, deviceId, target: this.deviceTarget(d) })
        log('info', `web: ${user.username} signed out ${this.auth.deviceName(d)}`)
        return html(res, 200, this.accountHtml(user, deviceId, `${this.auth.deviceName(d)} is signed out.`))
      }
      return redirect(res, '/account')
    }
    if (path === '/account/name' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const f = await readForm(req)
      this.auth.setName(user.id, f.name ?? '')
      this.record('name.changed', { req, user, deviceId })
      return html(res, 200, this.accountHtml(user, deviceId, 'Name saved.'))
    }
    if (path === '/account/password' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const f = await readForm(req)
      const ip = this.ip(req)
      const wait = this.auth.lockedFor(ip)
      if (wait) return html(res, 429, this.accountHtml(user, deviceId, undefined, `Too many tries. Wait ${Math.ceil(wait / 60)} minutes.`))
      const problem = this.auth.changePassword(user.id, f.current ?? '', f.code ?? '', f.password ?? '')
      if (problem) {
        if (problem.startsWith('The current')) {
          this.auth.recordFailure(ip)
          this.record('password.wrong', { req, user, deviceId })
        }
        return html(res, 400, this.accountHtml(user, deviceId, undefined, problem))
      }
      this.record('password.changed', { req, user, deviceId })
      // every session of this user ended with the change; keep this browser signed in
      const fresh = this.auth.createSession(user.id, session.shared, ip, String(req.headers['user-agent'] ?? ''), deviceId)
      res.setHeader('Set-Cookie', this.cookie(COOKIE, fresh, this.auth.sessionMaxAge(session.shared)))
      return html(res, 200, this.accountHtml(user, deviceId, 'Password changed. Your other browsers are signed out.'))
    }

    // ---- sharing a chat (its owner only)
    const share = /^\/chats\/([^/]{1,200})\/share$/.exec(path)
    if (share) return this.shareRoute(req, res, user, deviceId, decodeURIComponent(share[1]))

    // ---- admin: accounts and invite links
    if (path === '/admin' || path.startsWith('/admin/')) {
      if (user.role !== 'admin') return html(res, 403, this.accountHtml(user, deviceId, undefined, 'Only an admin can manage accounts.'))
      return this.admin(req, res, url, user, deviceId, signed.hash)
    }

    if (path.startsWith('/api/')) {
      if (method === 'POST' && (req.headers['x-localclaude'] !== '1' || !this.sameOrigin(req))) return send(res, 403, 'text/plain', 'Forbidden')
      if (path === '/api/events' && method === 'GET') return this.events(req, res, user, signed.hash, deviceId)
      if (method === 'POST' && (path === '/api/invoke' || path === '/api/upload')) {
        // keys typed into a terminal come one call each: they have their own (higher) limit
        const typing = path === '/api/invoke' && req.headers['x-localclaude-call'] === 'terminal:write'
        const wait = (path === '/api/upload' ? this.limits.uploads : typing ? this.limits.typing : this.limits.api).hit(user.id)
        if (wait) {
          this.record('rate.limited', { req, user, deviceId, detail: path === '/api/upload' ? 'uploads' : 'API calls', dedupe: `rate|${path}|${user.id}` })
          res.setHeader('Retry-After', String(wait))
          return path === '/api/upload' ? send(res, 429, 'text/plain', 'Too many uploads') : json(res, 200, { ok: false, error: `Too many requests. Wait ${wait} seconds.` })
        }
      }
      if (path === '/api/invoke' && method === 'POST') return this.invoke(req, res, user, deviceId)
      if (path === '/api/upload' && method === 'POST') return this.upload(req, res, url)
      if (path.startsWith('/api/download/') && method === 'GET') return this.download(res, path.slice('/api/download/'.length), user)
      return send(res, 404, 'text/plain', 'Not found')
    }

    if (path.startsWith('/proto/')) return this.proto(req, res, url, user)
    return this.static(req, res, path)
  }

  private accountHtml(
    user: WebUser,
    currentDevice: string,
    notice?: string,
    error?: string,
    freshBackupCodes?: string[],
    freshSyncKey?: { key: string; name: string },
    freshAppKey?: { key: string; name: string }
  ): string {
    const now = Date.now()
    const usage = {
      today: this.usage.totals(this.usage.since(dayStart(now), user.id)),
      month: this.usage.totals(this.usage.since(monthStart(now), user.id)),
      bars: this.usage.progress(user.id, user.role, now),
      devices: this.deviceUsageRows(monthStart(now), { userId: user.id, currentDevice }),
      admin: user.role === 'admin',
      plan: this.planView({ userId: user.id, currentDevice })
    }
    return accountPage({ user, devices: this.deviceRows(user.id, currentDevice), usage, activity: this.auditRows(this.auditLog.forUser(user.id)), passkeys: this.auth.listPasskeys(user.id), authenticator: { passkey: this.auth.listPasskeys(user.id).length > 0 }, backup: { ...this.auth.backupCodesLeft(user.id), fresh: freshBackupCodes }, sync: this.o.sync && user.role !== 'guest' ? { keys: this.syncKeys.list(user.id), fresh: freshSyncKey, address: this.o.publicUrl || this.lastOrigin } : undefined, apps: user.role !== 'guest' ? { keys: this.appKeys.list(user.id), fresh: freshAppKey, address: this.o.publicUrl || this.lastOrigin } : undefined, notice, error })
  }

  private auditRows(entries: AuditEntry[]): AuditRow[] {
    return entries.map((e) => {
      const d = describe(e)
      return { t: e.t, label: d.label, bad: d.bad, who: e.byName, target: e.target?.name, detail: e.detail, ip: e.ip, device: e.device }
    })
  }

  /** The Activity page's filters, from its address. */
  private activityQuery(url: URL): { who: string; kind: string; days: number; page: number; from: number; userId?: string; cat?: AuditCategory | 'problems' } {
    const who = this.auth.getUser(url.searchParams.get('who') ?? '') ? url.searchParams.get('who')! : ''
    const kind = url.searchParams.get('kind') ?? ''
    const cat = kind === 'problems' || Object.hasOwn(CATEGORY_LABEL, kind) ? (kind as AuditCategory | 'problems') : undefined
    const days = [1, 7, 30, 90, 400].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 7
    const page = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1))
    return { who, kind: cat ? kind : '', days, page, from: dayStart(Date.now()) - (days - 1) * 86_400_000, userId: who || undefined, cat }
  }

  private activityHtml(url: URL): string {
    const q = this.activityQuery(url)
    const all = this.auditLog.query({ from: q.from, userId: q.userId, cat: q.cat })
    const PER = 100
    const pages = Math.max(1, Math.ceil(all.length / PER))
    const page = Math.min(q.page, pages)
    return adminActivityPage({
      rows: this.auditRows(all.slice((page - 1) * PER, page * PER)),
      total: all.length,
      page,
      pages,
      filters: { who: q.who, kind: q.kind, days: q.days },
      people: this.auth.listUsers().map((u) => ({ id: u.id, username: u.username })),
      kinds: [{ value: 'problems', label: 'Worth a look' }, ...Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label }))],
      chain: this.auditLog.verify(),
      pendingDevices: this.auth.listDevices().filter((d) => d.status === 'pending').length
    })
  }

  /** Devices for a list: one person's, or everyone's (with whose they are). */
  private deviceRows(userId: string | undefined, currentDevice: string): DeviceRow[] {
    const online = new Set([...this.clients.values()].map((c) => c.deviceId))
    const sessions = new Map<string, number>()
    for (const s of this.auth.listSessions(userId)) if (s.deviceId) sessions.set(s.deviceId, (sessions.get(s.deviceId) ?? 0) + 1)
    return this.auth.listDevices(userId).map((d) => ({
      id: d.id,
      name: this.auth.deviceName(d),
      detail: describeAgent(d.agent).label,
      ip: d.ip,
      place: d.place || placeOfIp(d.ip),
      firstSeen: d.firstSeen,
      lastSeen: d.lastSeen,
      status: d.status,
      sessions: sessions.get(d.id) ?? 0,
      online: online.has(d.id) && (sessions.get(d.id) ?? 0) > 0,
      current: d.id === currentDevice,
      owner: userId ? undefined : (this.auth.getUser(d.userId)?.username ?? '?')
    }))
  }

  /** A device's name for messages and the activity log: its own name, or its app key's. */
  private deviceLabel(id: string | undefined): string {
    if (!id) return 'Unknown device'
    if (id.startsWith('key:')) {
      const k = this.appKeys.byId(id.slice(4))
      return k ? `${k.name} (app key)` : 'A removed app key'
    }
    const d = this.auth.getDevice(id)
    return d ? this.auth.deviceName(d) : 'A forgotten device'
  }

  /**
   * The "By device" rows: every device (of one person, or everyone's) with what it used since `from`,
   * plus app keys and forgotten devices that used something. Most used first, then most recently seen.
   */
  private deviceUsageRows(from: number, o: { userId?: string; currentDevice?: string; forms?: boolean }): DeviceUsageRow[] {
    const now = Date.now()
    const events = this.usage.since(from, o.userId)
    const byDevice = this.usage.groupBy(events, (e) => e.deviceId ?? '')
    const todayBy = this.usage.groupBy(
      events.filter((e) => e.t >= dayStart(now)),
      (e) => e.deviceId ?? ''
    )
    const all = this.usage.totals(events)
    const allTokens = all.in + all.out
    // a device's share is of the estimated cost (cache reads are most tokens but cost a tenth as much); tokens when nothing has a cost
    const shareOf = (t: { in: number; out: number; cost: number }): number => (all.cost > 0 ? t.cost / all.cost : allTokens ? (t.in + t.out) / allTokens : 0)
    const online = new Set([...this.clients.values()].map((c) => c.deviceId))
    const rows: DeviceUsageRow[] = []
    const seen = new Set<string>()
    const form = (key: string, label: string): QuotaForm | undefined => {
      if (!o.forms) return undefined
      const own = this.usage.settings.devices[key]
      return { scope: 'device:' + key, label, quota: own ?? this.usage.settings.deviceDefault ?? {}, inherited: !own }
    }
    const add = (r: Omit<DeviceUsageRow, 'totals' | 'today' | 'share' | 'bars' | 'quota'>): void => {
      seen.add(r.key)
      const totals = byDevice.get(r.key) ?? emptyTotals()
      rows.push({
        ...r,
        totals,
        today: todayBy.get(r.key) ?? emptyTotals(),
        share: shareOf(totals),
        bars: r.key ? this.usage.deviceProgress(r.key, now) : [],
        quota: r.key ? form(r.key, r.name) : undefined
      })
    }
    for (const d of this.auth.listDevices(o.userId))
      add({
        key: d.id,
        name: this.auth.deviceName(d),
        detail: describeAgent(d.agent).label,
        place: d.place || placeOfIp(d.ip),
        owner: o.userId ? undefined : this.auth.getUser(d.userId)?.username,
        lastSeen: d.lastSeen,
        current: d.id === o.currentDevice,
        online: online.has(d.id),
        status: d.status
      })
    const keyOwners = o.userId ? [o.userId] : this.auth.listUsers().map((u) => u.id)
    for (const uid of keyOwners)
      for (const k of this.appKeys.list(uid))
        if (byDevice.has('key:' + k.id) || this.usage.settings.devices['key:' + k.id])
          add({ key: 'key:' + k.id, name: k.name, detail: 'App key', place: '', owner: o.userId ? undefined : this.auth.getUser(uid)?.username, lastSeen: k.lastUsedAt })
    for (const [key] of byDevice)
      if (!seen.has(key))
        add({ key, name: key ? (key.startsWith('key:') ? 'A removed app key' : 'A forgotten device') : 'Before devices were counted', detail: '', place: '', owner: o.userId ? undefined : this.ownerOfEvents(events, key) })
    const tok = (r: DeviceUsageRow): number => r.totals.in + r.totals.out
    return rows.sort((a, b) => tok(b) - tok(a) || b.totals.messages - a.totals.messages || (b.lastSeen ?? 0) - (a.lastSeen ?? 0))
  }

  /** Settings → Usage in the browser version: what each of your devices used today, in 7 and in 30 days. */
  private myDeviceUsage(user: WebUser, deviceId?: string): WebDeviceUsage {
    const now = Date.now()
    const periods = { today: dayStart(now), week: dayStart(now) - 6 * 86_400_000, month: dayStart(now) - 29 * 86_400_000 }
    const rows = Object.fromEntries(Object.entries(periods).map(([k, from]) => [k, new Map(this.deviceUsageRows(from, { userId: user.id, currentDevice: deviceId }).map((r) => [r.key, r]))])) as Record<keyof typeof periods, Map<string, DeviceUsageRow>>
    const t = (r?: DeviceUsageRow): WebUsagePeriod => ({ messages: r?.totals.messages ?? 0, tokens: (r?.totals.in ?? 0) + (r?.totals.out ?? 0), cost: r?.totals.cost ?? 0, share: r?.share ?? 0 })
    return {
      account: this.usage.progress(user.id, user.role, now),
      devices: [...rows.month.values()].map((r) => ({
        id: r.key,
        name: r.name,
        detail: r.detail,
        place: r.place,
        lastSeen: r.lastSeen,
        current: !!r.current,
        online: !!r.online,
        today: t(rows.today.get(r.key)),
        week: t(rows.week.get(r.key)),
        month: t(r),
        limits: r.bars
      })),
      manage: user.role === 'admin' ? '/admin/usage#by-device' : '/account#by-device',
      plan: this.webPlan(user, deviceId)
    }
  }

  /** Settings → Usage: your and each of your devices' share of the Claude plan. */
  private webPlan(user: WebUser, deviceId?: string): WebPlanShare {
    const v = this.planView({ userId: user.id, currentDevice: deviceId })
    return {
      available: v.available,
      error: v.error,
      windows: v.windows.map((w) => ({
        key: w.key,
        label: w.label,
        utilization: w.utilization,
        resetsAt: w.resetsAt,
        you: v.you?.[w.key] ?? null,
        devices: v.devices.map((d) => ({ id: d.key, share: d.by[w.key] ?? null }))
      }))
    }
  }

  private ownerOfEvents(events: UsageEvent[], deviceKey: string): string | undefined {
    const e = events.find((x) => (x.deviceId ?? '') === deviceKey)
    return e ? this.auth.getUser(e.userId)?.username : undefined
  }

  // ---------------------------------------------------------------- admin pages
  /** A person's notification calls: the server's key, this device on or off, and a test. */
  private async pushCall(user: WebUser, action: string, a: unknown, b: unknown): Promise<unknown> {
    switch (action) {
      case 'key':
        return this.push.publicKey
      case 'state':
        return typeof a === 'string' && this.push.isOn(user.id, a)
      case 'on':
        this.push.subscribe(user.id, a as PushSubscriptionJSON, deviceName(String(b ?? '')))
        return true
      case 'off':
        if (typeof a === 'string') this.push.unsubscribe(user.id, a)
        return false
      case 'test':
        return this.push.notify([user.id], { title: 'Photon', body: 'Notifications are on for this device.', url: '/', tag: 'test' })
      default:
        throw new Error('Unknown notification call')
    }
  }

  /**
   * Claude finished, or needs someone: a notification on the devices of whoever started the chat and anyone
   * it's shared with to chat in. Only the chat's title and what's needed go out, never what was said.
   */
  notifyPush(e: AgentEvent, chatTitle?: string): void {
    if (e.type !== 'turn-done' && e.type !== 'permission') return
    const chatId = e.type === 'permission' ? e.request.sessionId : e.sessionId
    const who = new Set([this.chatOwner(chatId), ...this.workspaces.people(chatId).filter((p) => p.level === 'chat').map((p) => p.userId)])
    const title = chatTitle || 'Photon'
    let body: string
    if (e.type === 'turn-done') body = e.isError ? 'Claude stopped with an error.' : 'Claude finished.'
    else {
      const r = e.request
      body = r.toolName === 'AskUserQuestion' ? 'Claude has a question for you.' : r.toolName === 'ExitPlanMode' ? 'Claude has a plan for you to review.' : `Claude needs your OK to use ${r.displayName ?? r.toolName}.`
    }
    void this.push.notify(who, { title, body, url: `/?chat=${encodeURIComponent(chatId)}`, tag: `chat-${chatId.slice(0, 24)}` }).catch((err) => log('warn', 'push:', String(err)))
  }

  private origin(req: IncomingMessage): string {
    if (this.o.publicUrl) return this.o.publicUrl
    const host = req.headers.host ?? 'localhost'
    const fwd = this.o.trustProxy ? String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() : ''
    // behind a tunnel or proxy the public address is https; plain http only on this machine or with insecure cookies
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)
    const proto = fwd === 'http' || fwd === 'https' ? fwd : local || this.o.insecureCookies ? 'http' : 'https'
    return `${proto}://${host}`
  }

  private adminHtml(user: WebUser, extra: { newLink?: { url: string; label: string }; notice?: string; error?: string } = {}): string {
    const counts = new Map<string, number>()
    for (const s of this.auth.listSessions()) counts.set(s.userId, (counts.get(s.userId) ?? 0) + 1)
    const nameOf = (id: string): string => this.auth.getUser(id)?.username ?? 'a removed account'
    const invites: AdminInviteRow[] = this.auth.listInvites().map((i) => ({
      id: i.id,
      role: i.role,
      note: i.note,
      createdBy: nameOf(i.createdBy),
      createdAt: i.createdAt,
      expiresAt: i.expiresAt,
      uses: i.uses,
      maxUses: i.maxUses,
      accessDays: i.accessDays,
      resetFor: i.resetUserId ? nameOf(i.resetUserId) : undefined
    }))
    return adminPage({
      pendingDevices: this.auth.listDevices().filter((d) => d.status === 'pending').length,
      users: this.auth.listUsers().map((u) => ({ ...u, sessions: counts.get(u.id) ?? 0, passkeys: this.auth.listPasskeys(u.id).length, isYou: u.id === user.id, superAdmin: this.auth.isSuper(u.id), owner: u.id === this.auth.primaryId })),
      viewerIsSuper: this.auth.maySetSuper(user.id),
      invites,
      ...extra
    })
  }

  /** A layer on the Features page: every person of a role, one person, or one of their devices. */
  private featureScope(raw: string): { key: { role?: Role; userId?: string; deviceId?: string }; label: string; target: AuditTarget; role: Role; userId?: string; deviceId?: string } | null {
    const role = /^role:(admin|member|guest)$/.exec(raw)?.[1] as Role | undefined
    if (role) return { key: { role }, label: `every ${role}`, target: { kind: 'server', name: `every ${role}` }, role }
    if (raw.startsWith('user:')) {
      const u = this.auth.getUser(raw.slice(5))
      return u ? { key: { userId: u.id }, label: u.username, target: this.userTarget(u), role: u.role, userId: u.id } : null
    }
    if (raw.startsWith('device:')) {
      const d = this.auth.getDevice(raw.slice(7))
      const u = d && this.auth.getUser(d.userId)
      return d && u ? { key: { deviceId: d.id }, label: `${this.auth.deviceName(d)} (${u.username})`, target: this.deviceTarget(d), role: u.role, userId: u.id, deviceId: d.id } : null
    }
    return null
  }

  private featuresHtml(scopeRaw: string, extra: { notice?: string; error?: string } = {}): string {
    const devices = this.auth.listDevices()
    const online = new Set([...this.clients.values()].map((c) => c.deviceId))
    const layers = this.features.layers
    const offCount = (role: Role, userId?: string, deviceId?: string): number => {
      const a = this.features.resolve(role, userId, deviceId)
      return FEATURE_KEYS.filter((k) => !a.features[k]).length
    }
    const people = this.auth.listUsers().map((u) => ({
      scope: `user:${u.id}`,
      label: u.name && u.name !== u.username ? `${u.name} (${u.username})` : u.username,
      role: u.role,
      own: !!layers.users[u.id],
      off: offCount(u.role, u.id),
      devices: devices
        .filter((d) => d.userId === u.id && d.status !== 'blocked')
        .map((d) => ({ scope: `device:${d.id}`, label: this.auth.deviceName(d), own: !!layers.devices[d.id], off: offCount(u.role, u.id, d.id), online: online.has(d.id) }))
    }))
    const roles = ROLES.map((r) => ({ scope: `role:${r}`, label: `Every ${r}`, own: !!layers.roles[r], off: offCount(r) }))
    const sc = this.featureScope(scopeRaw)
    let form: FeatureFormView | undefined
    if (sc) {
      const mine = this.features.rule(sc.key)
      // what it would be without this layer: what "Default" means on the form
      const below = sc.deviceId ? this.features.explain(sc.role, sc.userId) : sc.userId ? this.features.explain(sc.role) : this.features.explain(sc.role, undefined, undefined, true)
      form = {
        scope: scopeRaw,
        label: sc.deviceId ? `${sc.label}` : sc.userId ? sc.label : `Every ${sc.role}`,
        kind: sc.deviceId ? 'device' : sc.userId ? 'person' : 'role',
        values: Object.fromEntries(FEATURE_KEYS.map((k) => [k, mine.features?.[k] === undefined ? 'inherit' : mine.features[k] ? 'on' : 'off'])) as FeatureFormView['values'],
        defaults: Object.fromEntries(FEATURE_KEYS.map((k) => [k, below.features[k].on])) as FeatureFormView['defaults'],
        guard: mine.guard === undefined ? 'inherit' : mine.guard,
        guardDefault: below.guard.value
      }
    }
    return adminFeaturesPage({ pendingDevices: devices.filter((d) => d.status === 'pending').length, roles, people, form, ...extra })
  }

  private devicesHtml(user: WebUser, currentDevice: string, extra: { notice?: string; error?: string } = {}): string {
    return adminDevicesPage({ devices: this.deviceRows(undefined, currentDevice), rules: { ...this.auth.settings, choices: SETTING_CHOICES }, ...extra })
  }

  private usageHtml(days: number, extra: { notice?: string; error?: string } = {}, currentDevice?: string): string {
    const now = Date.now()
    const from = dayStart(now) - (days - 1) * 86_400_000
    const events = this.usage.since(from)
    const users = this.auth.listUsers()
    const byDay = this.usage.groupBy(events, (e) => String(dayStart(e.t)))
    const chart = Array.from({ length: days }, (_, i) => {
      const day = from + i * 86_400_000
      const t = byDay.get(String(day))
      return { day, tokens: t ? t.in + t.out : 0, cost: t?.cost ?? 0, messages: t?.messages ?? 0 }
    })
    const byUser = this.usage.groupBy(events, (e) => e.userId)
    const people = users
      .map((u) => {
        const own = this.usage.settings.users[u.id]
        const quota: QuotaForm = { scope: 'user:' + u.id, label: u.name, quota: own ?? this.usage.quotaFor(u.id, u.role), inherited: !own }
        return { key: u.username, label: u.name, detail: `${u.username} · ${u.role}`, totals: byUser.get(u.id) ?? this.usage.totals([]), bars: this.usage.progress(u.id, u.role, now), quota }
      })
      .sort((a, b) => b.totals.in + b.totals.out - (a.totals.in + a.totals.out) || b.totals.messages - a.totals.messages)
    const engineLabel: Record<string, string> = { claude: 'Claude Code', deepseek: 'DeepSeek', opencode: 'OpenCode', gemini: 'Gemini CLI', codex: 'Codex' }
    const models: UsageRow[] = [...this.usage.groupBy(events, (e) => `${e.engine}\u0000${e.model}`)]
      .map(([k, t]) => {
        const [engine, model] = k.split('\u0000')
        return { key: k, label: model, detail: engineLabel[engine] ?? engine, totals: t }
      })
      .sort((a, b) => b.totals.in + b.totals.out - (a.totals.in + a.totals.out))
    const roleQuotas: QuotaForm[] = (['member', 'guest', 'admin'] as const).map((r) => ({ scope: 'role:' + r, label: `Every ${r} (default)`, quota: this.usage.settings.roles[r] ?? {} }))
    const rates = (['deepseek', 'opencode', 'gemini', 'codex'] as const).map((e) => ({ engine: e, label: engineLabel[e], in: this.usage.settings.rates[e]?.in ?? 0, out: this.usage.settings.rates[e]?.out ?? 0 }))
    return adminUsagePage({
      days,
      pendingDevices: this.auth.listDevices().filter((d) => d.status === 'pending').length,
      totals: {
        today: this.usage.totals(this.usage.since(dayStart(now))),
        week: this.usage.totals(this.usage.since(dayStart(now) - 6 * 86_400_000)),
        range: this.usage.totals(events)
      },
      chart,
      people,
      devices: this.deviceUsageRows(from, { currentDevice, forms: true }),
      models,
      roleQuotas,
      deviceDefault: { scope: 'devices', label: 'Every device (default)', quota: this.usage.settings.deviceDefault ?? {} },
      plan: this.planView({ currentDevice }),
      rates,
      ...extra
    })
  }

  private async admin(req: IncomingMessage, res: ServerResponse, url: URL, user: WebUser, currentDevice: string, sessionHash: string): Promise<void> {
    const path = url.pathname
    if (req.method === 'GET') {
      if (path === '/admin') return html(res, 200, this.adminHtml(user))
      if (path === '/admin/devices') return html(res, 200, this.devicesHtml(user, currentDevice))
      const days = [7, 30, 90].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30
      if (path === '/admin/usage') await this.plan.fresh()
      if (path === '/admin/usage') return html(res, 200, this.usageHtml(days, {}, currentDevice))
      if (path === '/admin/activity') return html(res, 200, this.activityHtml(url))
      if (path === '/admin/server') return html(res, 200, await this.serverHtml())
      if (path === '/admin/features') return html(res, 200, this.featuresHtml(url.searchParams.get('scope') ?? ''))
      if (path === '/admin/activity.csv') {
        const q = this.activityQuery(url)
        res.writeHead(200, {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="localclaude-activity-${new Date().toISOString().slice(0, 10)}-${q.days}d.csv"`,
          'cache-control': 'no-store'
        })
        return void res.end(auditCsv(this.auditLog.query({ from: q.from, userId: q.userId, cat: q.cat })))
      }
      if (path === '/admin/usage.csv') {
        const devices = new Map(this.auth.listDevices().map((d) => [d.id, d]))
        const csv = toCsv(this.usage.since(dayStart(Date.now()) - (days - 1) * 86_400_000), {
          user: (id) => this.auth.getUser(id)?.username ?? 'removed',
          device: (id) => {
            const d = id ? devices.get(id) : undefined
            return d ? this.auth.deviceName(d) : ''
          }
        })
        res.writeHead(200, {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="localclaude-usage-${new Date().toISOString().slice(0, 10)}-${days}d.csv"`,
          'cache-control': 'no-store'
        })
        return void res.end(csv)
      }
      if (path === '/admin/remove') {
        const u = this.auth.getUser(url.searchParams.get('id') ?? '')
        return u ? html(res, 200, removeUserPage(u)) : redirect(res, '/admin')
      }
      return redirect(res, '/admin')
    }
    if (req.method !== 'POST') return send(res, 405, 'text/plain', 'Method not allowed')
    if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const f = await readForm(req)
    if (path === '/admin/server') {
      if (f.action === 'backup') {
        const b = this.backupNow(user, req, currentDevice)
        return b ? html(res, 200, await this.serverHtml({ notice: `Backed up: ${b.name}.` })) : html(res, 500, await this.serverHtml({ error: `The backup failed: ${this.backups.lastError}` }))
      }
      if (f.action === 'check') {
        await this.checkUpdate()
        return redirect(res, '/admin/server')
      }
      if (f.action === 'linux-on' || f.action === 'linux-off') {
        const problem = f.action === 'linux-on' ? await this.linuxOn() : this.linux.setEnabled(false)
        if (problem) return html(res, 400, await this.serverHtml({ error: problem }))
        this.record('server.changed', { req, user, deviceId: currentDevice, target: { kind: 'server', name: `Separate Linux users ${f.action === 'linux-on' ? 'on' : 'off'}` } })
        return html(res, 200, await this.serverHtml({ notice: f.action === 'linux-on' ? 'Separate Linux users are on. Chats that aren’t working restart as their owner.' : 'Separate Linux users are off. Chats run as the server again.' }))
      }
      if (f.action === 'linux-check') {
        this.linux.availability(true)
        return redirect(res, '/admin/server')
      }
      if (f.action === 'download') {
        const file = this.backups.path(f.file ?? '')
        if (!file) return html(res, 404, await this.serverHtml({ error: 'That backup is no longer there.' }))
        if (!this.auth.verifyCode(user.id, String(f.code ?? ''))) {
          this.record('signin.wrong', { req, user, deviceId: currentDevice, detail: 'wrong authenticator code to download a server backup' })
          return html(res, 400, await this.serverHtml({ error: 'That code isn’t right. Use the current code from your authenticator app.' }))
        }
        this.record('backup.downloaded', { req, user, deviceId: currentDevice, target: { kind: 'server', name: f.file! } })
        res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="localclaude-${f.file}"`, 'cache-control': 'no-store', 'content-length': statSync(file).size })
        return void createReadStream(file).pipe(res)
      }
      return redirect(res, '/admin/server')
    }
    if (path === '/admin/features') {
      const scope = this.featureScope(f.scope ?? '')
      if (!scope) return html(res, 400, this.featuresHtml('', { error: 'That person or device no longer exists.' }))
      const rule: FeatureRule = { features: {} }
      for (const k of FEATURE_KEYS) {
        const v = f[`f_${k}`]
        if (v === 'on') rule.features![k] = true
        else if (v === 'off') rule.features![k] = false
      }
      if (f.guard !== undefined && f.guard !== 'inherit') rule.guard = f.guard as GuardOverride
      if (f.action === 'reset') {
        rule.features = undefined
        rule.guard = undefined
      }
      this.features.setRule(scope.key, rule)
      const off = FEATURE_KEYS.filter((k) => rule.features?.[k] === false).length
      const on = FEATURE_KEYS.filter((k) => rule.features?.[k] === true).length
      const detail = f.action === 'reset' ? 'follows the defaults again' : [off ? `${off} off` : '', on ? `${on} on` : '', rule.guard !== undefined ? `command guard: ${rule.guard || 'as in Settings'}` : ''].filter(Boolean).join(', ') || 'follows the defaults'
      log('info', `web: ${user.username} changed the features for ${scope.label}: ${detail}`)
      this.record('features.changed', { req, user, deviceId: currentDevice, target: scope.target, detail })
      this.pushFeatures()
      return html(res, 200, this.featuresHtml(f.scope ?? '', { notice: `Saved for ${scope.label}. It applies at once, and chats pick it up with their next message.` }))
    }
    if (path === '/admin/invite') {
      const role = ROLES.includes(f.role as Role) ? (f.role as Role) : 'member'
      const ttl = { '1h': 3600_000, '1d': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 }[f.ttl ?? '7d'] ?? 7 * 86_400_000
      try {
        const { token } = this.auth.createInvite(user.id, { role, ttlMs: ttl, maxUses: Number(f.uses) || 1, accessDays: Number(f.access) || undefined, note: f.note })
        log('info', `web: ${user.username} made an invite link (${role})`)
        this.record('invite.created', { req, user, deviceId: currentDevice, detail: [`for a ${role}`, `works for ${({ '1h': '1 hour', '1d': '1 day', '7d': '7 days', '30d': '30 days' } as Record<string, string>)[f.ttl ?? '7d'] ?? '7 days'}`, `${Number(f.uses) || 1} use${Number(f.uses) > 1 ? 's' : ''}`, Number(f.access) ? `account lasts ${Number(f.access)} days` : '', f.note ? `note: ${f.note}` : ''].filter(Boolean).join(', ') })
        return html(res, 200, this.adminHtml(user, { newLink: { url: `${this.origin(req)}/invite/${token}`, label: `Invite link for a ${role}` } }))
      } catch (e) {
        return html(res, 400, this.adminHtml(user, { error: (e as Error).message }))
      }
    }
    if (path === '/admin/device') {
      const d = this.auth.getDevice(f.id)
      if (!d) return html(res, 404, this.devicesHtml(user, currentDevice, { error: 'That device no longer exists.' }))
      const name = `${this.auth.deviceName(d)} (${this.auth.getUser(d.userId)?.username ?? '?'})`
      if (d.id === currentDevice && f.action !== 'approve') return html(res, 400, this.devicesHtml(user, currentDevice, { error: 'That’s the browser you’re using. Use Sign out instead.' }))
      // as on the user page: only a super admin can sign out, block or forget a super admin's browsers
      if (f.action !== 'approve' && this.auth.isSuper(d.userId) && !this.auth.isSuper(user.id)) return html(res, 403, this.devicesHtml(user, currentDevice, { error: 'Only a super admin can change a super admin’s devices.' }))
      let problem: string | null = null
      let done = ''
      switch (f.action) {
        case 'approve':
          problem = this.auth.setDeviceStatus(user.id, d.id, 'approved')
          done = `${name} is approved.`
          break
        case 'unblock':
          problem = this.auth.setDeviceStatus(user.id, d.id, 'approved')
          done = `${name} is unblocked.`
          break
        case 'block':
          problem = this.auth.setDeviceStatus(user.id, d.id, 'blocked')
          done = `${name} is blocked and signed out.`
          break
        case 'signout':
          this.auth.endDeviceSessions(d.id)
          done = `${name} is signed out.`
          break
        case 'forget':
          this.auth.forgetDevice(d.id)
          this.features.forgetDevice(d.id)
          this.usage.forgetDevice(d.id)
          done = `${name} is forgotten and signed out.`
          break
        default:
          problem = 'Unknown action'
      }
      if (problem) return html(res, 400, this.devicesHtml(user, currentDevice, { error: problem }))
      const act = ({ approve: 'device.approved', unblock: 'device.unblocked', block: 'device.blocked', signout: 'device.signout', forget: 'device.forgotten' } as Record<string, string>)[f.action ?? '']
      if (act) this.record(act, { req, user, deviceId: currentDevice, target: { kind: 'device', id: d.id, name } })
      log('info', `web: ${user.username}: ${done}`)
      return html(res, 200, this.devicesHtml(user, currentDevice, { notice: done }))
    }
    if (path === '/admin/rules') {
      const num = (v: string | undefined): number | undefined => (v === undefined ? undefined : Number(v))
      const problem = this.auth.updateSettings(user.id, {
        approveNewDevices: f.approveNewDevices === '1',
        idleHours: num(f.idleHours),
        maxDays: num(f.maxDays),
        sharedIdleMinutes: num(f.sharedIdleMinutes)
      })
      if (problem) return html(res, 400, this.devicesHtml(user, currentDevice, { error: problem }))
      log('info', `web: ${user.username} changed the sign-in rules: ${JSON.stringify(this.auth.settings)}`)
      const r = this.auth.settings
      this.record('rules.changed', { req, user, deviceId: currentDevice, detail: `approve new devices: ${r.approveNewDevices ? 'on' : 'off'}, idle ${r.idleHours} h, at most ${r.maxDays} days, shared computers ${r.sharedIdleMinutes} min` })
      return html(res, 200, this.devicesHtml(user, currentDevice, { notice: 'Sign-in rules saved.' }))
    }
    if (path === '/admin/signout-others') {
      // a super admin's sessions are ended only by a super admin
      const n = this.auth.endAllSessionsExcept(sessionHash, this.auth.isSuper(user.id) ? undefined : (id) => this.auth.isSuper(id))
      log('info', `web: ${user.username} signed out everyone else (${n} sessions)`)
      this.record('signout.others', { req, user, deviceId: currentDevice, detail: `${n} session${n === 1 ? '' : 's'}` })
      return html(res, 200, this.devicesHtml(user, currentDevice, { notice: `Signed out ${n} other session${n === 1 ? '' : 's'}.` }))
    }
    if (path === '/admin/usage/quota') {
      const scope = f.scope ?? ''
      const pctOf = (v: string | undefined): number | undefined => {
        const n = limitFromForm(String(v ?? '').replace('%', ''))
        return n === undefined ? undefined : Math.min(100, n)
      }
      const q: Quota = { dailyTokens: limitFromForm(f.dailyTokens), dailyCost: limitFromForm(f.dailyCost), monthlyCost: limitFromForm(f.monthlyCost), sessionPlanPct: pctOf(f.sessionPlanPct), weeklyPlanPct: pctOf(f.weeklyPlanPct) }
      for (const k of Object.keys(q) as (keyof Quota)[]) if (q[k] === undefined) delete q[k]
      const role = /^role:(admin|member|guest)$/.exec(scope)?.[1] as Role | undefined
      const target = scope.startsWith('user:') ? this.auth.getUser(scope.slice(5)) : undefined
      const devKey = scope.startsWith('device:') ? scope.slice(7) : undefined
      const device = devKey && !devKey.startsWith('key:') ? this.auth.getDevice(devKey) : undefined
      const appKey = devKey?.startsWith('key:') ? this.appKeys.byId(devKey.slice(4)) : undefined
      const inherit = f.inherit === '1'
      const lim = inherit
        ? devKey
          ? 'uses the default for every device'
          : 'uses the role’s limits'
        : [
            q.dailyTokens ? `${q.dailyTokens} tokens a day` : '',
            q.dailyCost ? `$${q.dailyCost} a day` : '',
            q.monthlyCost ? `$${q.monthlyCost} a month` : '',
            q.sessionPlanPct ? `${q.sessionPlanPct}% of the plan’s 5-hour limit` : '',
            q.weeklyPlanPct ? `${q.weeklyPlanPct}% of the plan’s weekly limit` : ''
          ]
            .filter(Boolean)
            .join(', ') || 'no limits'
      let who: string
      let auditTarget: AuditTarget
      if (role) {
        this.usage.settings.roles[role] = q
        who = `every ${role}`
        auditTarget = { kind: 'server', name: who }
      } else if (target) {
        if (inherit) delete this.usage.settings.users[target.id]
        else this.usage.settings.users[target.id] = q
        who = target.username
        auditTarget = this.userTarget(target)
      } else if (scope === 'devices') {
        this.usage.settings.deviceDefault = q
        who = 'every device'
        auditTarget = { kind: 'server', name: who }
      } else if (devKey && (device || appKey)) {
        if (inherit) delete this.usage.settings.devices[devKey]
        else this.usage.settings.devices[devKey] = q
        who = this.deviceLabel(devKey)
        auditTarget = { kind: 'device', id: devKey, name: who }
      } else return html(res, 400, this.usageHtml(30, { error: 'Unknown limit' }, currentDevice))
      this.usage.saveSettings()
      log('info', `web: ${user.username} set limits for ${who}: ${JSON.stringify(inherit ? 'default' : q)}`)
      this.record('limits.changed', { req, user, deviceId: currentDevice, target: auditTarget, detail: lim })
      return html(res, 200, this.usageHtml(30, { notice: `Limits saved for ${who}.` }, currentDevice))
    }
    if (path === '/admin/usage/rates') {
      for (const e of ['deepseek', 'opencode', 'gemini', 'codex']) {
        const r = { in: limitFromForm(f[`${e}_in`]) ?? 0, out: limitFromForm(f[`${e}_out`]) ?? 0 }
        if (r.in || r.out) this.usage.settings.rates[e] = r
        else delete this.usage.settings.rates[e]
      }
      this.usage.saveSettings()
      const rates = Object.entries(this.usage.settings.rates).map(([e, r]) => `${e} $${r.in} in / $${r.out} out`)
      this.record('rates.changed', { req, user, deviceId: currentDevice, detail: rates.join(', ') || 'none' })
      return html(res, 200, this.usageHtml(30, { notice: 'Rates saved. They apply to replies from now on.' }, currentDevice))
    }
    if (path === '/admin/invite/revoke') {
      const gone = this.auth.listInvites().find((i) => i.id === f.id)
      this.auth.revokeInvite(f.id ?? '')
      if (gone) this.record('invite.revoked', { req, user, deviceId: currentDevice, target: { kind: 'invite', id: gone.id, name: gone.resetUserId ? `reset link for ${this.auth.getUser(gone.resetUserId)?.username ?? '?'}` : `invite for a ${gone.role}${gone.note ? ` (${gone.note})` : ''}` } })
      return html(res, 200, this.adminHtml(user, { notice: 'Link revoked. It no longer works.' }))
    }
    if (path === '/admin/user') {
      const target = this.auth.getUser(f.id ?? '')
      if (!target) return html(res, 404, this.adminHtml(user, { error: 'That account no longer exists.' }))
      const beforeRole = target.role
      let problem: string | null = null
      let done = ''
      switch (f.action) {
        case 'role': {
          const role = f.role as Role
          if (!ROLES.includes(role)) problem = 'Unknown role'
          else if (role === target.role) done = `${target.username} is already a ${role}.`
          else {
            problem = this.auth.updateUser(user.id, target.id, { role })
            done = `${target.username} is now a ${role}. Their browsers were signed out so the change takes effect.`
            // an app-key stream keeps the role it opened with: close it so it reconnects with the new one
            if (!problem) {
              this.dropKeyClients(target.id)
              this.dropSyncListeners(target.id)
            }
          }
          break
        }
        case 'disable':
          problem = target.id === user.id ? "You can't turn off your own account." : this.auth.updateUser(user.id, target.id, { disabled: true })
          done = `${target.username} is turned off and signed out everywhere.`
          // app-key streams (VS Code, the command line) and desktop sync aren't sessions: close them too
          if (!problem) {
            this.dropKeyClients(target.id)
            this.dropSyncListeners(target.id)
          }
          break
        case 'enable':
          problem = this.auth.updateUser(user.id, target.id, { disabled: false })
          done = `${target.username} can sign in again.`
          break
        case 'reset': {
          try {
            const { token } = this.auth.createResetLink(user.id, target.id)
            log('info', `web: ${user.username} made a reset link for ${target.username}`)
            this.record('user.reset', { req, user, deviceId: currentDevice, target: this.userTarget(target) })
            return html(res, 200, this.adminHtml(user, { newLink: { url: `${this.origin(req)}/invite/${token}`, label: `Reset link for ${target.username} (works once, for 24 hours)` } }))
          } catch (e) {
            problem = (e as Error).message
          }
          break
        }
        case 'signout':
          if (this.auth.isSuper(target.id) && !this.auth.isSuper(user.id)) problem = 'Only a super admin can sign out a super admin.'
          else this.auth.endUserSessions(target.id)
          done = `${target.username} is signed out everywhere.`
          break
        case 'super':
        case 'unsuper':
          problem = this.auth.setSuper(user.id, target.id, f.action === 'super')
          done = f.action === 'super' ? `${target.username} is now a super admin: they can open and do everything in every chat and project.` : `${target.username} is no longer a super admin.`
          if (!problem) this.refreshLists(target.id)
          break
        case 'remove':
          problem = this.auth.deleteUser(user.id, target.id)
          if (!problem) {
            // their chats and projects go to the main admin; what they kept for themselves goes
            this.owners.forgetUser(target.id)
            this.workspaces.forgetUser(target.id, this.auth.primaryId)
            this.usage.forgetUser(target.id)
            this.o.personal?.forgetUser(target.id)
            this.push.forgetUser(target.id)
            this.features.forgetUser(target.id)
            this.own.forget(target.id)
            this.syncKeys.forgetUser(target.id)
            this.dropSyncListeners(target.id)
            this.appKeys.forgetUser(target.id)
            this.dropKeyClients(target.id)
            this.syncDeleted.forgetUser(target.id)
            void this.o.handlers.get('terminal:closeFor')?.(target.id)
          }
          done = `${target.username} was removed.`
          break
        default:
          problem = 'Unknown action'
      }
      if (problem) return html(res, 400, this.adminHtml(user, { error: problem }))
      const act = ({ disable: 'user.off', enable: 'user.on', signout: 'user.signout', remove: 'user.removed', super: 'user.super', unsuper: 'user.unsuper' } as Record<string, string>)[f.action ?? ''] ?? (f.action === 'role' && f.role !== beforeRole ? 'user.role' : undefined)
      if (act) this.record(act, { req, user, deviceId: currentDevice, target: this.userTarget(target), detail: act === 'user.role' ? `${beforeRole} → ${f.role}` : undefined })
      log('info', `web: ${user.username}: ${done}`)
      return html(res, 200, this.adminHtml(user, { notice: done }))
    }
    return redirect(res, '/admin')
  }

  // ---------------------------------------------------------------- setup, invites & sign-in
  /** Check a new account's username and passwords; start the authenticator step. */
  private beginSignup(req: IncomingMessage, res: ServerResponse, f: Record<string, string | undefined>, fixedUsername: string | undefined, invite: string | undefined, again: (error: string) => string, totpAction: string): void {
    const username = fixedUsername ?? cleanUsername(f.username ?? '')
    const problem =
      (fixedUsername ? null : usernameProblem(username)) ??
      (!fixedUsername && this.auth.findByUsername(username) ? 'That username is taken. Pick another one.' : null) ??
      ((f.password ?? '') !== (f.password2 ?? '') ? 'The passwords are different.' : null) ??
      passwordProblem(f.password ?? '')
    if (problem) return html(res, 400, again(problem))
    const t = randomBytes(24).toString('base64url')
    const secret = newTotpSecret()
    this.pendingSetup.set(t, { password: f.password!, username, name: f.name ?? '', secret, expires: Date.now() + 15 * 60_000, invite })
    res.setHeader('Set-Cookie', this.cookie(SETUP_COOKIE, t, 15 * 60))
    return html(res, 200, setupTotpPage(qrSvg(secret, req.headers.host ?? 'Photon', username), secret, undefined, totpAction))
  }

  private async setupPost(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const ip = this.ip(req)
    const wait = this.auth.lockedFor(ip)
    if (wait) return html(res, 429, setupPage(`Too many tries. Wait ${Math.ceil(wait / 60)} minutes.`))
    const f = await readForm(req)
    const again = (e: string): string => setupPage(e, { username: f.username, name: f.name })
    if (!safeEqual(f.setupCode ?? '', this.setupCode)) {
      this.auth.recordFailure(ip)
      return html(res, 400, again('That setup code is wrong. It is printed in the server log when Photon starts.'))
    }
    return this.beginSignup(req, res, f, undefined, undefined, again, '/setup/totp')
  }

  private inviteGet(req: IncomingMessage, res: ServerResponse, token: string): void {
    const i = this.auth.findInvite(token)
    if (!i) {
      this.auth.recordFailure(this.ip(req), undefined, { global: false })
      return html(res, 404, linkGonePage())
    }
    const reset = i.resetUserId ? this.auth.getUser(i.resetUserId) : undefined
    return html(res, 200, invitePage({ action: `/invite/${token}`, role: i.role, inviter: this.auth.getUser(i.createdBy)?.name, accessDays: i.accessDays, resetFor: reset?.username }))
  }

  private async invitePost(req: IncomingMessage, res: ServerResponse, token: string): Promise<void> {
    if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const ip = this.ip(req)
    const wait = this.auth.lockedFor(ip)
    if (wait) return html(res, 429, linkGonePage())
    const i = this.auth.findInvite(token)
    if (!i) {
      this.auth.recordFailure(ip, undefined, { global: false })
      return html(res, 404, linkGonePage())
    }
    const f = await readForm(req)
    const reset = i.resetUserId ? this.auth.getUser(i.resetUserId) : undefined
    const again = (e: string): string =>
      invitePage({ action: `/invite/${token}`, role: i.role, inviter: this.auth.getUser(i.createdBy)?.name, accessDays: i.accessDays, resetFor: reset?.username, error: e, username: f.username, name: f.name })
    return this.beginSignup(req, res, f, reset?.username, token, again, `/invite/${token}/totp`)
  }

  /** The authenticator step of first-time setup, an invite or a reset: the account is made here. */
  private async signupTotpPost(req: IncomingMessage, res: ServerResponse, t: string | undefined, action: string): Promise<void> {
    if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const pending = t ? this.pendingSetup.get(t) : undefined
    const startOver = pending?.invite ? `/invite/${pending.invite}` : '/setup'
    if (!pending || pending.expires < Date.now() || (pending.invite ? action !== `/invite/${pending.invite}/totp` : action !== '/setup/totp'))
      return html(res, 400, pending?.invite || action.startsWith('/invite/') ? linkGonePage() : setupPage('Setup timed out. Start again.'))
    const f = await readForm(req)
    const step = verifyTotp(pending.secret, f.code ?? '')
    const qr = (): string => qrSvg(pending.secret, req.headers.host ?? 'Photon', pending.username)
    if (step === null) return html(res, 400, setupTotpPage(qr(), pending.secret, 'That code is wrong. Check the time on your phone and try the newest code.', action))
    let user: WebUser
    const isReset = !!(pending.invite && this.auth.findInvite(pending.invite)?.resetUserId)
    try {
      if (pending.invite) user = this.auth.redeemInvite(pending.invite, { username: pending.username, name: pending.name, password: pending.password, totpSecret: pending.secret, step })
      else {
        if (this.auth.hasAccount) return redirect(res, '/login')
        user = this.auth.createUser({ username: pending.username, name: pending.name, role: 'admin', password: pending.password, totpSecret: pending.secret, step })
      }
    } catch (e) {
      this.pendingSetup.delete(t!)
      log('warn', 'web: sign-up failed:', (e as Error).message)
      return redirect(res, startOver)
    }
    this.pendingSetup.delete(t!)
    log('info', `web: account ready for ${user.username} (${user.role})`)
    const agent = String(req.headers['user-agent'] ?? '')
    // the admin's link (or setup code) vouches for this browser
    const d = this.auth.deviceFor(user.id, parseCookies(req.headers.cookie)[DEVICE_COOKIE], agent, this.ip(req), true)
    if (d.device.status === 'pending') this.auth.setDeviceStatus(this.firstAdminId(), d.device.id, 'approved')
    const token = this.auth.createSession(user.id, false, this.ip(req), agent, d.device.id)
    this.record(isReset ? 'account.reset' : pending.invite ? 'account.created' : 'setup', { req, user, deviceId: d.device.id, detail: isReset ? undefined : `as ${user.role}` })
    res.setHeader('Set-Cookie', [this.cookie(SETUP_COOKIE, '', 0), this.cookie(COOKIE, token, this.auth.sessionMaxAge(false)), ...(d.token ? [this.cookie(DEVICE_COOKIE, d.token, DEVICE_COOKIE_AGE)] : [])])
    return redirect(res, '/')
  }

  private async loginPost(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const ip = this.ip(req)
    const f = await readForm(req)
    const username = (f.username ?? '').slice(0, 64)
    // too many wrong tries from this address, or for this username from anywhere (the same answer
    // whether or not the username is an account)
    const wait = Math.max(this.auth.lockedFor(ip), this.auth.nameLockedFor(username))
    if (wait) {
      log('warn', `web: sign-in refused, locked (${ip})`)
      const known = this.auth.findByUsername(cleanUsername(username))
      this.record('signin.locked', { req, user: known, byName: known ? undefined : '(unknown username)', detail: this.auth.lockedFor(ip) ? 'this address' : 'this username', dedupe: `locked|${ip}|${known?.id ?? ''}` })
      return html(res, 429, loginPage(`Too many wrong tries. Wait ${wait > 90 ? Math.ceil(wait / 60) + ' minutes' : wait + ' seconds'} and try again.`, username))
    }
    const r = this.auth.signIn(username, f.password ?? '', f.code ?? '')
    if (!r.ok) {
      // a name that isn't an account isn't kept: people sometimes type a password there
      const known = this.auth.findByUsername(cleanUsername(username))
      if (r.reason === 'wrong') {
        this.auth.recordFailure(ip)
        this.auth.recordNameFailure(username)
        this.record('signin.wrong', { req, user: known, byName: known ? undefined : '(unknown username)', deviceId: this.knownDevice(req, known?.id) })
        log('warn', `web: failed sign-in from ${ip}`)
        return html(res, 401, loginPage('The username, password or code is wrong.', username))
      }
      log('warn', `web: sign-in refused for ${cleanUsername(username)} (${r.reason})`)
      this.record(r.reason === 'disabled' ? 'signin.off' : 'signin.expired', { req, user: known, deviceId: this.knownDevice(req, known?.id) })
      return html(res, 403, loginPage(refusedText(r.reason), username))
    }
    this.auth.clearNameFailures(username)
    const done = this.finishSignIn(req, res, r.user, f.shared === '1', r.previousLoginAt, r.backupCodesLeft !== undefined ? 'signin.backup' : 'signin.ok', r.backupCodesLeft)
    if ('error' in done) return html(res, 403, loginPage(done.error, username))
    return redirect(res, done.redirect)
  }

  /** After the password and code, or a passkey: the device, the session and its cookies. */
  private finishSignIn(req: IncomingMessage, res: ServerResponse, user: WebUser, shared: boolean, previousLoginAt: number | undefined, action: 'signin.ok' | 'signin.passkey' | 'signin.backup', backupLeft?: number): { redirect: string } | { error: string } {
    if (backupLeft !== undefined) {
      // told once the app opens, with a nudge to make more when they run low
      this.backupNotices.set(user.id, backupLeft)
    }
    const ip = this.ip(req)
    this.auth.clearFailures(ip)
    const agent = String(req.headers['user-agent'] ?? '')
    const d = this.auth.deviceFor(user.id, parseCookies(req.headers.cookie)[DEVICE_COOKIE], agent, ip)
    if (d.device.status === 'blocked') {
      log('warn', `web: sign-in refused for ${user.username}, blocked device (${ip})`)
      this.record('signin.blocked', { req, user, deviceId: d.device.id })
      return { error: 'This device is blocked. Ask an admin to unblock it.' }
    }
    // wrong tries for this account since its last good sign-in: told once the app opens
    const failed = this.auditLog.failuresSince(user.id, previousLoginAt ?? 0)
    if (failed) this.signinAlerts.set(user.id, failed)
    const token = this.auth.createSession(user.id, shared, ip, agent, d.device.id)
    const name = this.auth.deviceName(d.device)
    this.record(d.device.status === 'pending' ? 'device.waiting' : action, { req, user, deviceId: d.device.id, detail: [backupLeft !== undefined ? `${backupLeft} backup codes left` : '', action === 'signin.passkey' && d.device.status === 'pending' ? 'with a passkey' : '', shared ? 'shared computer' : ''].filter(Boolean).join(', ') || undefined })
    log('info', `web: ${user.username} signed in${action === 'signin.passkey' ? ' with a passkey' : ''} from ${ip} on ${name}${shared ? ' (shared computer)' : ''}${d.device.status === 'pending' ? ', waiting for approval' : ''}`)
    const cookies = [this.cookie(COOKIE, token, this.auth.sessionMaxAge(shared))]
    if (d.token) cookies.push(this.cookie(DEVICE_COOKIE, d.token, DEVICE_COOKIE_AGE))
    if (action === 'signin.passkey') cookies.push(this.cookie(PASSKEY_COOKIE, '', 0))
    res.setHeader('Set-Cookie', cookies)
    if (d.device.status === 'pending') {
      this.toAdmins('web:notice', { text: `${user.name} (${user.username}) is waiting for approval on ${name}.`, link: { href: '/admin/devices', label: 'Review' } })
      return { redirect: '/pending' }
    }
    // an app's approve page they were on before signing in
    const next = this.waitingConnect(parseCookies(req.headers.cookie))
    if (next) {
      cookies.push(this.cookie(NEXT_COOKIE, '', 0))
      res.setHeader('Set-Cookie', cookies)
      return { redirect: next }
    }
    return { redirect: '/' }
  }

  // ---------------------------------------------------------------- passkeys
  /** Posts from the sign-in and account pages' script: same site, with the header a form can't send. */
  private scriptPost(req: IncomingMessage): boolean {
    return req.headers['x-localclaude'] === '1' && this.sameOrigin(req)
  }

  private async readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    try {
      const v = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8')) as unknown
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }

  private newChallenge(req: IncomingMessage, key: string, userId?: string): { challenge: string; rpId: string } {
    const challenge = randomBytes(32).toString('base64url')
    // behind a proxy that changes the Host header (a Worker in front of a tunnel), the public address
    const rpId = rpIdFor(this.o.publicUrl ? new URL(this.o.publicUrl).host : (req.headers.host ?? 'localhost'))
    this.pkChallenges.set(key, { challenge, expires: Date.now() + 5 * 60_000, origin: this.origin(req), rpId, userId })
    return { challenge, rpId }
  }

  /** Start a passkey sign-in: a challenge, remembered by a short cookie. */
  private passkeyOptions(req: IncomingMessage, res: ServerResponse): void {
    if (!this.scriptPost(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const wait = this.auth.lockedFor(this.ip(req))
    if (wait) return json(res, 429, { error: `Too many wrong tries. Wait ${wait > 90 ? Math.ceil(wait / 60) + ' minutes' : wait + ' seconds'} and try again.` })
    const id = randomBytes(18).toString('base64url')
    const { challenge, rpId } = this.newChallenge(req, 'login:' + id)
    res.setHeader('Set-Cookie', this.cookie(PASSKEY_COOKIE, id, 5 * 60))
    return json(res, 200, { challenge, rpId, timeout: 120_000 })
  }

  private async passkeyLogin(req: IncomingMessage, res: ServerResponse, cookie: string | undefined): Promise<void> {
    if (!this.scriptPost(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const ip = this.ip(req)
    const body = await this.readJson(req)
    const c = cookie ? this.pkChallenges.get('login:' + cookie) : undefined
    if (cookie) this.pkChallenges.delete('login:' + cookie)
    if (!c || c.expires < Date.now()) return json(res, 400, { error: 'This passkey request has expired. Try again.' })
    const wait = this.auth.lockedFor(ip)
    if (wait) return json(res, 429, { error: `Too many wrong tries. Wait ${wait > 90 ? Math.ceil(wait / 60) + ' minutes' : wait + ' seconds'} and try again.` })
    const str = (k: string): string => (typeof body[k] === 'string' ? (body[k] as string).slice(0, 16_384) : '')
    const key = this.auth.findPasskey(str('id'))
    const owner = key ? this.auth.getUser(key.userId) : undefined
    const fail = (why: string): void => {
      this.auth.recordFailure(ip)
      this.record('signin.passkey-bad', { req, user: owner, byName: owner ? undefined : '(unknown passkey)', detail: why, deviceId: this.knownDevice(req, owner?.id) })
      log('warn', `web: passkey sign-in refused from ${ip}: ${why}`)
    }
    if (!key || !owner) {
      fail('not a passkey of any account')
      return json(res, 401, { error: 'That passkey isn’t for an account on this Photon. It may have been removed.' })
    }
    let count: number
    try {
      count = verifyAssertion({ clientDataJSON: str('clientDataJSON'), authenticatorData: str('authenticatorData'), signature: str('signature'), challenge: c.challenge, origin: c.origin, rpId: c.rpId, key })
    } catch (e) {
      fail((e as Error).message)
      return json(res, 401, { error: (e as Error).message })
    }
    const r = this.auth.signInWithPasskey(key.id, count)
    if (!r.ok) {
      this.record(r.reason === 'disabled' ? 'signin.off' : 'signin.expired', { req, user: owner, detail: 'with a passkey' })
      return json(res, 403, { error: refusedText(r.reason) })
    }
    const done = this.finishSignIn(req, res, r.user, body.shared === true, r.previousLoginAt, 'signin.passkey')
    return 'error' in done ? json(res, 403, { error: done.error }) : json(res, 200, done)
  }

  /** Start adding a passkey: needs the authenticator code, so a borrowed open browser can't add one. */
  private async passkeyRegisterOptions(req: IncomingMessage, res: ServerResponse, user: WebUser, session: string): Promise<void> {
    if (!this.scriptPost(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const ip = this.ip(req)
    const wait = this.auth.lockedFor(ip)
    if (wait) return json(res, 429, { error: `Too many wrong tries. Wait ${Math.ceil(wait / 60)} minutes.` })
    const body = await this.readJson(req)
    if (!this.auth.verifyCode(user.id, String(body.code ?? ''))) {
      this.auth.recordFailure(ip)
      return json(res, 400, { error: 'That authenticator code is wrong. Try the newest one.' })
    }
    const { challenge, rpId } = this.newChallenge(req, 'add:' + session, user.id)
    return json(res, 200, {
      challenge,
      rp: { name: 'Photon', id: rpId },
      user: { id: Buffer.from(user.id).toString('base64url'), name: user.username, displayName: user.name },
      algs: PASSKEY_ALGS,
      timeout: 300_000,
      exclude: this.auth.listPasskeys(user.id).map((k) => k.id)
    })
  }

  private async passkeyRegister(req: IncomingMessage, res: ServerResponse, user: WebUser, deviceId: string, session: string): Promise<void> {
    if (!this.scriptPost(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const body = await this.readJson(req)
    const c = this.pkChallenges.get('add:' + session)
    this.pkChallenges.delete('add:' + session)
    if (!c || c.expires < Date.now() || c.userId !== user.id) return json(res, 400, { error: 'This request has expired. Enter a new code and try again.' })
    let k
    try {
      k = verifyRegistration({ clientDataJSON: String(body.clientDataJSON ?? ''), attestationObject: String(body.attestationObject ?? ''), challenge: c.challenge, origin: c.origin, rpId: c.rpId })
    } catch (e) {
      return json(res, 400, { error: (e as Error).message })
    }
    const d = this.auth.getDevice(deviceId)
    const name = String(body.name ?? '').trim() || (d ? this.auth.deviceName(d) : 'Passkey')
    const added = this.auth.addPasskey(user.id, { id: k.credentialId, alg: k.alg, jwk: k.jwk, signCount: k.signCount, name })
    if (typeof added === 'string') return json(res, 400, { error: added })
    this.record('passkey.added', { req, user, deviceId, detail: added.name })
    log('info', `web: ${user.username} added a passkey (${added.name})`)
    return json(res, 200, { ok: true })
  }

  // ---------------------------------------------------------------- set up the authenticator again
  /**
   * A signed-in person whose authenticator phone is lost (or replaced) sets up a new one without a code
   * from the old one. In its place: the password (or one of their passkeys) right now, so an unattended
   * open browser isn't enough; then a code from the new app before anything changes. Afterwards the old
   * app's codes stop working, the backup codes are made again, it's in the activity log, and their other
   * browsers and phones are told. Returns false for paths it doesn't handle.
   */
  private async totpResetRoute(req: IncomingMessage, res: ServerResponse, path: string, method: string, user: WebUser, deviceId: string, session: string): Promise<void | false> {
    const TTL = 10 * 60_000
    const ip = this.ip(req)
    const begin = (via: 'password' | 'passkey'): void => {
      this.totpResets.set(session, { secret: newTotpSecret(), expires: Date.now() + TTL, via, tries: 0 })
    }
    const qrPage = (status: number, error?: string): void => {
      const r = this.totpResets.get(session)!
      res.setHeader('Cache-Control', 'no-store')
      return html(res, status, newTotpPage(qrSvg(r.secret, req.headers.host ?? 'Photon', user.username), r.secret, Math.max(1, Math.ceil((r.expires - Date.now()) / 60_000)), error))
    }
    const live = (): boolean => {
      const r = this.totpResets.get(session)
      if (r && r.expires >= Date.now()) return true
      this.totpResets.delete(session)
      return false
    }

    // step 1, with the password
    if (path === '/account/totp/start' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const f = await readForm(req)
      const wait = this.auth.lockedFor(ip)
      if (wait) return html(res, 429, this.accountHtml(user, deviceId, undefined, `Too many tries. Wait ${Math.ceil(wait / 60)} minutes.`))
      if (!this.auth.checkPasswordOf(user.id, f.password ?? '')) {
        this.auth.recordFailure(ip)
        this.record('password.wrong', { req, user, deviceId, detail: 'setting up the authenticator again' })
        return html(res, 400, this.accountHtml(user, deviceId, undefined, 'That password is wrong.'))
      }
      begin('password')
      return qrPage(200)
    }
    // step 1, with a passkey (from the account page's script)
    if (path === '/account/totp/passkey/options' && method === 'POST') {
      if (!this.scriptPost(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const allow = this.auth.listPasskeys(user.id).map((k) => k.id)
      if (!allow.length) return json(res, 400, { error: 'You have no passkeys. Use your password.' })
      const { challenge, rpId } = this.newChallenge(req, 'totp:' + session, user.id)
      return json(res, 200, { challenge, rpId, timeout: 300_000, allow })
    }
    if (path === '/account/totp/passkey' && method === 'POST') {
      if (!this.scriptPost(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const wait = this.auth.lockedFor(ip)
      if (wait) return json(res, 429, { error: `Too many tries. Wait ${Math.ceil(wait / 60)} minutes.` })
      const body = await this.readJson(req)
      const c = this.pkChallenges.get('totp:' + session)
      this.pkChallenges.delete('totp:' + session)
      if (!c || c.expires < Date.now() || c.userId !== user.id) return json(res, 400, { error: 'This request has expired. Try again.' })
      const str = (k: string): string => (typeof body[k] === 'string' ? (body[k] as string).slice(0, 16_384) : '')
      const key = this.auth.findPasskey(str('id'))
      if (!key || key.userId !== user.id) {
        this.auth.recordFailure(ip)
        return json(res, 401, { error: 'That passkey isn’t one of yours on this Photon.' })
      }
      let count: number
      try {
        count = verifyAssertion({ clientDataJSON: str('clientDataJSON'), authenticatorData: str('authenticatorData'), signature: str('signature'), challenge: c.challenge, origin: c.origin, rpId: c.rpId, key })
      } catch (e) {
        this.auth.recordFailure(ip)
        return json(res, 401, { error: (e as Error).message })
      }
      this.auth.notePasskeyUse(key.id, count)
      begin('passkey')
      return json(res, 200, { redirect: '/account/totp' })
    }
    // step 2: the QR code, then a code from the new app
    if (path === '/account/totp' && method === 'GET') {
      if (!live()) return redirect(res, '/account')
      return qrPage(200)
    }
    if (path === '/account/totp' && method === 'POST') {
      if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
      const f = await readForm(req)
      if (!live()) return html(res, 400, this.accountHtml(user, deviceId, undefined, 'That took too long. Start setting up the authenticator again.'))
      const r = this.totpResets.get(session)!
      const step = verifyTotp(r.secret, f.code ?? '')
      if (step === null) {
        // a few typos are fine; after that, start again (and confirm it's you again)
        if (++r.tries >= 5) {
          this.totpResets.delete(session)
          return html(res, 400, this.accountHtml(user, deviceId, undefined, 'Too many wrong codes. Start setting up the authenticator again.'))
        }
        return qrPage(400, 'That code is wrong. Check the time on your phone and try the newest code.')
      }
      this.totpResets.delete(session)
      this.auth.replaceTotp(user.id, r.secret, step)
      const codes = this.auth.newBackupCodes(user.id)
      const d = this.auth.getDevice(deviceId)
      const where = d ? this.auth.deviceName(d) : 'a browser'
      this.record('totp.changed', { req, user, deviceId, detail: `confirmed with ${r.via === 'passkey' ? 'a passkey' : 'the password'}; new backup codes made` })
      log('info', `web: ${user.username} set up a new authenticator (confirmed with ${r.via})`)
      // their other open pages and phones hear about it
      const notice = `data: ${encodeWire({ ch: 'web:notice', payload: { text: `Your authenticator app was changed from ${where}. If this wasn’t you, change your password and sign out everywhere.`, link: { href: '/account', label: 'Account' } } })}\n\n`
      for (const c of this.clients.values()) if (c.userId === user.id && c.session !== session) c.res.write(notice)
      void this.push
        .notify([user.id], { title: 'Photon: authenticator changed', body: `Your authenticator app was changed from ${where}. Not you? Change your password.`, url: '/account', tag: 'security-totp' })
        .catch((err) => log('warn', 'push:', String(err)))
      res.setHeader('Cache-Control', 'no-store')
      return html(res, 200, this.accountHtml(user, deviceId, 'Your new authenticator is set up. The old one no longer works.', undefined, codes))
    }
    return false
  }

  /**
   * Locked out (lost password or phone, and no other admin)? Put a username in data/web/recover and
   * restart: a one-time reset link for that account is printed in the log.
   */
  /**
   * Phone not at hand and signed out? Put a username in data/web/backup-codes and restart: ten new
   * one-time backup codes for that account are printed in the log (the old ones stop working).
   */
  private backupCodesIfAsked(): void {
    const f = join(this.o.dataDir, 'web', 'backup-codes')
    if (!existsSync(f)) return
    try {
      const name = readFileSync(f, 'utf8').trim()
      unlinkSync(f)
      const u = name ? this.auth.findByUsername(name) : this.auth.getUser(this.auth.primaryId)
      if (!u) return void console.log(`Photon backup codes: there is no account "${name}".`)
      const codes = this.auth.newBackupCodes(u.id)
      this.record('backup.made', { target: this.userTarget(u), detail: 'from the backup-codes file on the server' })
      console.log(`Photon backup codes for ${u.username} (each works once, in place of the authenticator code): ${codes.join(', ')}`)
    } catch (e) {
      console.error('Photon backup codes failed:', e)
    }
  }

  private recoverIfAsked(): void {
    const f = join(this.o.dataDir, 'web', 'recover')
    if (!existsSync(f)) return
    try {
      const name = readFileSync(f, 'utf8').trim()
      unlinkSync(f)
      const u = name ? this.auth.findByUsername(name) : this.auth.listUsers().find((x) => x.role === 'admin')
      if (!u) return void console.log(`Photon recovery: there is no account "${name}".`)
      // made as a super admin when there is one (only a super admin may reset a super admin's account)
      const admins = this.auth.listUsers().filter((x) => x.role === 'admin')
      const firstAdmin = admins.find((x) => this.auth.isSuper(x.id)) ?? admins.find((x) => x.id === u.id) ?? admins[0]
      const { token } = this.auth.createResetLink(firstAdmin.id, u.id)
      if (u.disabled) this.auth.updateUser(firstAdmin.id, u.id, { disabled: false })
      this.record('recover', { target: this.userTarget(u), detail: 'from the recover file' })
      console.log(`Photon recovery: reset link for ${u.username} (works once, for 24 hours): /invite/${token}  (open it on your Photon address)`)
    } catch (e) {
      console.error('Photon recovery failed:', e)
    }
  }

  // ---------------------------------------------------------------- API
  private events(req: IncomingMessage, res: ServerResponse, user: WebUser, session: string, deviceId: string): void {
    const id = randomBytes(8).toString('hex')
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no'
    })
    res.write(`retry: 3000\n\ndata: ${encodeWire({ ch: 'web:hello', payload: { clientId: id } })}\n\n`)
    this.clients.set(id, { res, userId: user.id, role: user.role, session, deviceId })
    const failed = this.signinAlerts.get(user.id)
    if (failed) {
      this.signinAlerts.delete(user.id)
      res.write(`data: ${encodeWire({ ch: 'web:notice', payload: { text: `${failed} wrong sign-in ${failed === 1 ? 'try' : 'tries'} for your account since you last signed in.`, link: { href: '/account', label: 'See where from' } } })}\n\n`)
    }
    const left = this.backupNotices.get(user.id)
    if (left !== undefined) {
      this.backupNotices.delete(user.id)
      const text = left ? `You signed in with a backup code. ${left} left.` : 'You signed in with your last backup code. Make new ones now.'
      res.write(`data: ${encodeWire({ ch: 'web:notice', payload: { text, link: { href: '/account#backup-codes', label: 'Backup codes' } } })}\n\n`)
    }
    if (user.role === 'admin' && this.updates.available && !this.updateTold.has(user.id)) {
      this.updateTold.add(user.id)
      res.write(`data: ${encodeWire({ ch: 'web:notice', payload: { text: `Photon ${this.updates.state.latest} is available. This server runs ${this.o.version}.`, link: { href: '/admin/server', label: 'How to update' } } })}\n\n`)
    }
    req.on('close', () => {
      this.clients.delete(id)
      // a pick this tab was answering won't be answered now
      for (const [pid, p] of this.picks) if (p.clientId === id) this.finishPick(pid, null)
    })
  }

  /**
   * The VS Code extension and the command line. They sign in with an app key (Account → Apps) and then
   * use the account as the browser does: the same calls, checks, features and limits, and the same
   * events, as their own "device" (named by the key in the audit log). A guest can't have one.
   */
  private async clientRoute(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<void> {
    const given = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
    const key = given ? this.appKeys.find(given) : undefined
    const user = key ? this.auth.getUser(key.userId) : undefined
    if (!key || !user) {
      const wait = this.limits.signIn.hit(this.ip(req))
      this.record('app.refused', { req, detail: given ? 'a wrong or revoked app key' : 'no app key', dedupe: `app|${this.ip(req)}` })
      if (wait) res.setHeader('Retry-After', String(wait))
      return json(res, wait ? 429 : 401, { ok: false, error: 'This app key is wrong or was revoked. Make a new one on your Photon’s Account page.' })
    }
    if (user.disabled || (user.expiresAt && user.expiresAt < Date.now()) || user.role === 'guest') {
      this.record('app.refused', { req, user, detail: 'account turned off, expired or a guest', dedupe: `app|${user.id}` })
      return json(res, 403, { ok: false, error: 'This account can’t use apps.' })
    }
    const deviceId = `key:${key.id}`
    if (path === '/client/v1/hello' && method === 'GET') {
      this.lastOrigin = this.origin(req)
      return json(res, 200, { ok: true, user: publicUser(user), version: this.o.version, features: this.accessFor(user, deviceId) })
    }
    if (path === '/client/v1/events' && method === 'GET') return this.events(req, res, user, deviceId, deviceId)
    if (path === '/client/v1/invoke' && method === 'POST') {
      const typing = req.headers['x-localclaude-call'] === 'terminal:write'
      const wait = (typing ? this.limits.typing : this.limits.api).hit(user.id)
      if (wait) {
        this.record('rate.limited', { req, user, deviceId, detail: 'API calls', dedupe: `rate|client|${user.id}` })
        res.setHeader('Retry-After', String(wait))
        return json(res, 200, { ok: false, error: `Too many requests. Wait ${wait} seconds.` })
      }
      return this.invoke(req, res, user, deviceId)
    }
    return json(res, 404, { ok: false, error: 'Not found' })
  }

  /** An app key was revoked (or its account removed): its open event streams end now. */
  private dropKeyClients(userId: string, keyId?: string): void {
    for (const [id, c] of this.clients) {
      if (c.userId !== userId || !c.deviceId?.startsWith('key:')) continue
      if (keyId && c.deviceId !== `key:${keyId}`) continue
      c.res.end()
      this.clients.delete(id)
    }
  }

  // ---------------------------------------------------------------- browser sign-in for apps
  /**
   * /connect: an app (the desktop app, VS Code, the command line) asks to sign in as this person. GET shows
   * which app and where its sign-in goes; POST with the authenticator code and Allow hands a one-time code
   * back to the app, which trades it at /connect/token (with its PKCE verifier) for a key.
   */
  private async connectRoute(req: IncomingMessage, res: ServerResponse, method: string, url: URL, user: WebUser, deviceId: string): Promise<void> {
    const serverOrigin = this.origin(req)
    if (method === 'GET') {
      const ask = parseAsk(url.searchParams, serverOrigin)
      if (typeof ask === 'string') return html(res, 400, connectErrorPage(ask))
      const refused = this.connectRefused(user, ask)
      if (refused) return html(res, 403, connectErrorPage(refused, handBack(ask, { error: 'access_denied', error_description: refused })))
      return html(res, 200, this.connectHtml(ask, user))
    }
    if (method !== 'POST') return send(res, 405, 'text/plain', 'Method not allowed')
    if (!this.sameOrigin(req)) return send(res, 403, 'text/plain', 'Forbidden')
    const f = await readForm(req)
    const ask = parseAsk(new URLSearchParams(Object.entries(f).filter((kv): kv is [string, string] => typeof kv[1] === 'string')), serverOrigin)
    if (typeof ask === 'string') return html(res, 400, connectErrorPage(ask))
    const app = clientLabel(ask.client)
    if (f.decision !== 'allow') {
      log('info', `web: ${user.username} denied ${app}`)
      this.connectCodes.deny(ask)
      return html(res, 200, connectDonePage({ to: destination(ask.redirectUri), href: handBack(ask, { error: 'access_denied' }), allowed: false, app, auto: !isEditorLink(ask.redirectUri) }))
    }
    const refused = this.connectRefused(user, ask)
    if (refused) return html(res, 403, connectErrorPage(refused, handBack(ask, { error: 'access_denied', error_description: refused })))
    // Signed in here (password and code, or a passkey) on an approved device: Approve is enough, no second code
    const code = this.connectCodes.issue(ask, user.id)
    log('info', `web: ${user.username} allowed ${app}${ask.name ? ` on ${ask.name}` : ''}`)
    return html(res, 200, connectDonePage({ to: destination(ask.redirectUri), href: handBack(ask, { code }), allowed: true, app, auto: !isEditorLink(ask.redirectUri) }))
  }

  private connectHtml(ask: ConnectAsk, user: WebUser, error?: string): string {
    const form = { client: ask.client, redirect_uri: ask.redirectUri, state: ask.state, code_challenge: ask.challenge, code_challenge_method: 'S256', name: ask.name }
    return connectPage({ app: clientLabel(ask.client), device: ask.name, to: destination(ask.redirectUri), username: user.username, name: user.name, kind: clientKind(ask.client), form, error })
  }

  /** Why this person can't sign this app in, if they can't. */
  private connectRefused(user: WebUser, ask: ConnectAsk): string | null {
    if (user.role === 'guest') return 'Guest accounts can’t sign in apps.'
    if (clientKind(ask.client) === 'sync' && !this.o.sync) return 'Chat sync is off on this server.'
    return null
  }

  /** The app sign-in this browser started before signing in (/connect?…), if one is waiting. */
  private waitingConnect(cookies: Record<string, string>): string | null {
    const next = safeDecode(cookies[NEXT_COOKIE] ?? '')
    return /^\/connect\?[^\\]*$/.test(next) ? next : null
  }

  /** Which app is waiting for this sign-in, for the approval page. */
  private waitingApp(cookies: Record<string, string>): string | undefined {
    const next = this.waitingConnect(cookies)
    if (!next) return undefined
    const ask = parseAsk(new URL(next, 'http://x').searchParams)
    return typeof ask === 'string' ? undefined : clientLabel(ask.client)
  }

  /**
   * POST /connect/poll {state, code_verifier}: the app's one-time code once the person approves it (200), an
   * error once they deny it (200), or 202 while they haven't. So an editor signs itself in after Approve.
   */
  private async connectPoll(req: IncomingMessage, res: ServerResponse, method: string): Promise<void> {
    if (method !== 'POST') return json(res, 405, { error: 'Method not allowed' })
    const wait = this.limits.connectPoll.hit(this.ip(req))
    if (wait) {
      res.setHeader('Retry-After', String(wait))
      return json(res, 429, { error: `Too many requests. Wait ${wait} seconds.` })
    }
    const body = await this.readJson(req)
    const state = String(body.state ?? '')
    const verifier = String(body.code_verifier ?? '')
    const code = this.connectCodes.claim(state, verifier)
    if (code) return json(res, 200, { code })
    if (this.connectCodes.wasDenied(state, verifier)) return json(res, 200, { error: 'access_denied' })
    return json(res, 202, { pending: true })
  }

  /** POST /connect/token {code, code_verifier}: the key, once. */
  private async connectToken(req: IncomingMessage, res: ServerResponse, method: string): Promise<void> {
    if (method !== 'POST') return json(res, 405, { error: 'Method not allowed' })
    const ip = this.ip(req)
    const wait = this.limits.connect.hit(ip)
    if (wait) {
      res.setHeader('Retry-After', String(wait))
      return json(res, 429, { error: `Too many requests. Wait ${wait} seconds.` })
    }
    const body = await this.readJson(req)
    const got = this.connectCodes.redeem(String(body.code ?? ''), String(body.code_verifier ?? ''))
    const user = got ? this.auth.getUser(got.userId) : undefined
    if (!got || !user) {
      this.record('app.refused', { req, detail: 'a wrong or used sign-in code', dedupe: `connect|${ip}` })
      return json(res, 400, { error: 'invalid_grant', error_description: 'This sign-in code is wrong, used or expired. Sign in again.' })
    }
    const refused = user.disabled || (user.expiresAt && user.expiresAt < Date.now()) ? 'This account is turned off.' : this.connectRefused(user, got.ask)
    if (refused) return json(res, 403, { error: 'access_denied', error_description: refused })
    const kind = clientKind(got.ask.client)
    let made: { key: string; row: { name: string } }
    try {
      made = (kind === 'sync' ? this.syncKeys : this.appKeys).create(user.id, keyName(got.ask))
    } catch (e) {
      return json(res, 400, { error: 'too_many_keys', error_description: (e as Error).message })
    }
    this.record(kind === 'sync' ? 'sync.key.created' : 'app.key.created', { req, user, detail: `${made.row.name}, by browser sign-in` })
    return json(res, 200, { key: made.key, kind, user: user.username, name: user.name, version: this.o.version })
  }

  // ---------------------------------------------------------------- live sync
  /** A chat changed: desktop apps syncing its owner's chats hear which (at most every second or so). */
  private tellSyncListeners(e: { sessionId?: string; meta?: { id?: string } } | null, ownerIs?: string): void {
    if (!this.syncListeners.size || !e) return
    const id = e.sessionId ?? e.meta?.id
    if (typeof id !== 'string') return
    const owner = ownerIs ?? this.chatOwner(id)
    if (!owner) return
    for (const l of this.syncListeners.values()) {
      if (l.userId !== owner) continue
      l.ids.add(id)
      if (l.timer) continue
      const flush = (): void => {
        l.timer = null
        if (!l.ids.size) return
        l.last = Date.now()
        l.res.write(`event: changed\ndata: ${JSON.stringify({ ids: [...l.ids].slice(0, 200) })}\n\n`)
        l.ids.clear()
      }
      const gap = SYNC_NOTIFY_MS - (Date.now() - l.last)
      if (gap <= 0) flush()
      else l.timer = setTimeout(flush, gap)
    }
  }

  /** GET /sync/v1/events: a desktop app listens for changes to its owner's chats, to sync them at once. */
  private syncEvents(req: IncomingMessage, res: ServerResponse, user: WebUser, keyId: string): void {
    const id = randomBytes(8).toString('hex')
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    res.write(`retry: 5000\nevent: hello\ndata: ${JSON.stringify({ user: user.username })}\n\n`)
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000)
    ping.unref()
    this.syncListeners.set(id, { userId: user.id, keyId, res, ids: new Set(), timer: null, last: 0 })
    req.on('close', () => {
      clearInterval(ping)
      const l = this.syncListeners.get(id)
      if (l?.timer) clearTimeout(l.timer)
      this.syncListeners.delete(id)
    })
  }

  /** A sync key was revoked (or its account removed): its listeners stop now. */
  private dropSyncListeners(userId: string, keyId?: string): void {
    for (const [id, l] of this.syncListeners) {
      if (l.userId !== userId || (keyId && l.keyId !== keyId)) continue
      if (l.timer) clearTimeout(l.timer)
      l.res.end()
      this.syncListeners.delete(id)
    }
  }

  /**
   * Chat sync with the desktop app. The desktop signs in with a sync key (Account → Desktop app sync) and
   * sees only its owner's own chats: the list with fingerprints, one chat at a time, and changes that
   * name the version they were made on, so nothing is overwritten that it hasn't seen.
   */
  private async syncRoute(req: IncomingMessage, res: ServerResponse, path: string, method: string, url: URL): Promise<void> {
    const sync = this.o.sync
    if (!sync) return json(res, 404, { error: 'Chat sync is off on this server.' })
    const given = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
    const key = given ? this.syncKeys.find(given) : undefined
    const user = key ? this.auth.getUser(key.userId) : undefined
    if (!key || !user) {
      const wait = this.limits.signIn.hit(this.ip(req))
      this.record('sync.refused', { req, detail: given ? 'a wrong or revoked sync key' : 'no sync key', dedupe: `sync|${this.ip(req)}` })
      if (wait) res.setHeader('Retry-After', String(wait))
      return json(res, wait ? 429 : 401, { error: 'This sync key is wrong or was revoked. Make a new one on the server’s Account page.' })
    }
    if (user.disabled || (user.expiresAt && user.expiresAt < Date.now()) || user.role === 'guest') {
      this.record('sync.refused', { req, user, detail: 'account turned off, expired or a guest', dedupe: `sync|${user.id}` })
      return json(res, 403, { error: 'This account can’t sync chats.' })
    }
    if (path === '/sync/v1/events' && method === 'GET') return this.syncEvents(req, res, user, key.id)
    const wait = this.limits.sync.hit(user.id)
    if (wait) {
      res.setHeader('Retry-After', String(wait))
      return json(res, 429, { error: `Too many sync requests. Wait ${wait} seconds.` })
    }
    const side = sync.side
    const mine = (id: string): boolean => this.chatOwner(id) === user.id
    try {
      if (path === '/sync/v1/hello' && method === 'GET') return json(res, 200, { user: user.username, name: user.name, version: this.o.version })
      if (path === '/sync/v1/heads' && method === 'GET') return json(res, 200, { heads: side.heads(mine), deleted: this.syncDeleted.list(user.id) })
      const m = /^\/sync\/v1\/chats\/([^/]+)$/.exec(path)
      if (!m) return json(res, 404, { error: 'Not found' })
      const id = decodeURIComponent(m[1])
      if (!validChatId(id)) return json(res, 400, { error: 'Bad chat id' })
      const exists = side.exists(id)
      if (exists && !mine(id)) return json(res, 403, { error: 'That chat isn’t yours.' })
      if (method === 'GET') {
        const chat = exists ? side.read(id) : null
        return chat ? json(res, 200, { chat, fp: side.fingerprint(id) }) : json(res, 404, { error: 'No such chat' })
      }
      if (method === 'DELETE') {
        if (!exists) return json(res, 200, { ok: true })
        if (side.isBusy(id) || side.fingerprint(id) !== url.searchParams.get('base')) return json(res, 409, { conflict: true })
        const title = (await this.chatTitle(id)) || 'Untitled chat'
        side.remove(id)
        this.owners.forget(id)
        this.workspaces.forgetChat(id)
        // the person's other synced computers delete it too
        this.syncDeleted.add(id, user.id)
        this.record('chat.deleted', { req, user, target: { kind: 'chat', id, name: title }, detail: 'deleted on a synced desktop' })
        return json(res, 200, { ok: true })
      }
      if (method === 'PUT') {
        const body = decodeWire((await readBody(req, 256 * 1024 * 1024)).toString('utf8')) as { chat?: SyncChat; base?: string }
        const chat = body?.chat
        if (!chat || typeof chat !== 'object' || !chat.meta || typeof chat.meta !== 'object' || !Array.isArray(chat.history)) return json(res, 400, { error: 'Bad chat' })
        if (exists && (side.isBusy(id) || !body.base || side.fingerprint(id) !== body.base)) return json(res, 409, { conflict: true })
        const settings = sync.settings()
        const own = this.o.personal?.getUserSettings(user.id) ?? {}
        let permissionMode = own.defaultPermissionMode ?? settings.defaultPermissionMode
        if (!this.accessFor(user).features.fullAccess && isUnattendedMode(permissionMode)) permissionMode = 'default'
        // a new chat is theirs before it's written, so its updates reach them
        if (!exists) this.owners.set(id, user.id)
        const head = side.write({ ...chat, meta: { ...chat.meta, id } }, { cwd: settings.defaultCwd, permissionMode, mayUseProject: (p) => this.projectOwner(p) === user.id })
        this.syncDeleted.clear(id)
        return json(res, 200, { head })
      }
      return json(res, 405, { error: 'Method not allowed' })
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e)
      if (/replying/i.test(text)) return json(res, 409, { conflict: true })
      log('warn', `web: sync for ${user.username} failed: ${text}`)
      return json(res, 500, { error: text })
    }
  }

  private async invoke(req: IncomingMessage, res: ServerResponse, user: WebUser, deviceId: string): Promise<void> {
    this.lastOrigin = this.origin(req)
    const body = await readBody(req, 64 * 1024 * 1024)
    let ch = ''
    let args: unknown[] = []
    try {
      const msg = decodeWire(body.toString('utf8')) as { ch: string; args: unknown[] }
      ch = String(msg.ch)
      args = Array.isArray(msg.args) ? msg.args : []
    } catch {
      return send(res, 400, 'text/plain', 'Bad request')
    }
    // the typing limit is only for typing
    if (req.headers['x-localclaude-call'] === 'terminal:write' && ch !== 'terminal:write') return send(res, 400, 'text/plain', 'Bad request')
    const fn = this.o.handlers.get(ch)
    if (!fn) return json(res, 404, { ok: false, error: `Unknown call ${ch}` })
    const scope = this.scope(user.id, user.role)
    if (user.role === 'guest' && Object.hasOwn(GUEST_QUIET, ch)) return json(res, 200, { ok: true, value: GUEST_QUIET[ch] })
    // features an admin switched off for this person or device (Admin → Features)
    const access = this.accessFor(user, deviceId)
    const empty = emptyWhenOff(ch, access)
    if (empty) return this.sendWire(req, res, encodeWire({ ok: true, value: empty.value }))
    const need = featureOfCall(ch, args, ch === 'chat:send' ? await this.chatRunning(chatIdOf(ch, args)) : false)
    if (need && !access.features[need]) {
      const why = featureOffText(need, this.offByDevice(user, deviceId, need))
      log('warn', `web: refused ${ch} for ${user.username}: ${need} is off`)
      this.record('call.refused', { req, user, deviceId, detail: `${ch}: ${why}`, dedupe: `feature|${user.id}|${need}` })
      return json(res, 200, { ok: false, error: why })
    }
    // a chat on a harness that's off for this person (an admin switched it off after the chat moved there)
    if (ch === 'chat:send') {
      const off = await this.engineOff(chatIdOf(ch, args), access)
      if (off) {
        const why = featureOffText(off, this.offByDevice(user, deviceId, off))
        this.record('call.refused', { req, user, deviceId, detail: `${ch}: ${why}`, dedupe: `feature|${user.id}|${off}` })
        return json(res, 200, { ok: false, error: why })
      }
      // a company model chat runs on its owner's own key: someone it's shared with can read it, not send on that key
      const chat = chatIdOf(ch, args)
      if (typeof chat === 'string' && this.chatOwner(chat) !== user.id && (await this.engineOf(chat)) === 'company') {
        return json(res, 200, { ok: false, error: 'This chat runs on the company model with its owner’s own API key, so only they can send in it. Start a chat of your own to use your key.' })
      }
    }
    args = featureArgs(ch, args, access)
    // a folder only the caller's own computer has (a VS Code window's d:\dev\app) can't be a chat's folder here:
    // the chat starts in this server's folder for new chats instead (or the person's own folder, just below)
    args = serverFolderArgs(ch, args)
    // someone with a Linux user of their own works in their own folder (Admin → Server → Separate Linux users)
    const mine = this.linux.isolated(user) ? this.linux.forUser(user) : undefined
    if (mine === null) return json(res, 200, { ok: false, error: 'Your folder on this server couldn’t be set up. Ask an admin to look at Admin → Server.' })
    if (mine) {
      if (!this.linuxCopied.has(user.id)) {
        this.linuxCopied.add(user.id)
        void this.linuxMoveProjects(user.id)
      }
      if (ch === 'git:status' && typeof args[0] === 'string' && !insideDir(args[0], mine.home)) return this.sendWire(req, res, encodeWire({ ok: true, value: null }))
      args = ownFolderArgs(ch, args, mine.home)
      const outside = outsideProblem(ch, args, [mine.home, this.uploadsDir])
      if (outside) {
        log('warn', `web: refused ${ch} for ${user.username}: outside their folder`)
        this.record('call.refused', { req, user, deviceId, detail: `${ch}: ${outside}`, dedupe: `outside|${user.id}|${ch}` })
        return json(res, 200, { ok: false, error: outside })
      }
    }
    // what each person keeps for themselves is answered here, before the role rules for the server's own
    const own = await this.personalCall(user, ch, args, deviceId).catch((e: Error) => ({ error: e.message }))
    if (own) {
      if ('error' in own) {
        log('warn', `web: refused ${ch} for ${user.username} (${user.role})`)
        this.record('call.refused', { req, user, deviceId, detail: `${ch}: ${own.error}`, dedupe: `refused|${user.id}|${ch}` })
      }
      if (ch === 'terminal:open' && !('error' in own)) this.record('terminal.opened', { req, user, deviceId, detail: (own.value as { cwd?: string } | undefined)?.cwd })
      if ('serverChange' in own && own.serverChange) this.record('server.changed', { req, user, deviceId, target: { kind: 'server', name: describeCall(ch, args) }, dedupe: `set|${user.id}|${describeCall(ch, args)}` })
      return this.sendWire(req, res, encodeWire('error' in own ? { ok: false, error: own.error } : { ok: true, value: own.value }))
    }
    const refused = checkCall(user.role, ch, args, scope) ?? (ch === 'export:run' ? this.exportProblem(user, args, scope) : null) ?? this.guestFileProblem(user, ch, args)
    if (refused) {
      log('warn', `web: refused ${ch} for ${user.username} (${user.role})`)
      this.record('call.refused', { req, user, deviceId, detail: `${ch}: ${refused}`, dedupe: `refused|${user.id}|${ch}` })
      return json(res, 200, { ok: false, error: refused })
    }
    if (user.role === 'guest') args = guestArgs(ch, args)
    if (mine) args = ownFolderArgs(ch, args, mine.home)
    // a super admin in someone else's chat (not shared with them): kept in the activity log
    const otherChat = chatIdOf(ch, args)
    if (otherChat && this.seesAll(user.id) && this.chatOwner(otherChat) !== user.id && !this.workspaces.sharedLevel(otherChat, user.id)) {
      const owner = this.auth.getUser(this.chatOwner(otherChat))
      this.record('super.chat', { req, user, deviceId, target: { kind: 'chat', id: otherChat, name: (await this.chatTitle(otherChat)) ?? 'a chat' }, detail: `${owner?.username ?? 'someone'}'s chat: ${describeCall(ch, args)}`, dedupe: `super|${user.id}|${otherChat}|${ch}` })
    }
    const clientId = typeof req.headers['x-localclaude-client'] === 'string' ? req.headers['x-localclaude-client'] : undefined
    const call: CallContext = { clientId, downloads: [], user, deviceId }
    if (ch === 'chat:send') {
      const wait = this.limits.messages.hit(user.id)
      if (wait) {
        this.record('rate.limited', { req, user, deviceId, detail: 'messages', dedupe: `rate|send|${user.id}` })
        return json(res, 200, { ok: false, error: `That's a lot of messages in a minute. Wait ${wait} seconds and send it again.` })
      }
      const over = await ctx.run(call, () => this.beforeSend(user, deviceId, args))
      if (over) return json(res, 200, { ok: false, error: over })
    }
    let out: { ok: boolean; value?: unknown; error?: string }
    const chatTitle = ch === 'sessions:delete' ? await this.chatTitle(args[0]) : undefined
    try {
      let value = await ctx.run(call, () => fn(...args))
      value = await this.afterCall(user, ch, args, value, deviceId)
      value = filterResult(user.role, ch, value, scope)
      if (ch === 'sessions:list' && Array.isArray(value)) value = value.map((m: { id: string }) => this.annotate(m, user.id))
      out = { ok: true, value }
      if (isAdminOnly(ch)) {
        const what = describeCall(ch, args)
        // a settings change made by dragging or typing comes in many calls: one entry per 10 minutes
        this.record('server.changed', { req, user, deviceId, target: { kind: 'server', name: what }, dedupe: ch === 'settings:set' ? `set|${user.id}|${what}` : undefined })
      }
      if (ch === 'sessions:delete' && typeof args[0] === 'string') this.record('chat.deleted', { req, user, deviceId, target: { kind: 'chat', id: args[0], name: chatTitle || 'Untitled chat' } })
    } catch (e) {
      out = { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
    // files the call saved through a stand-in save dialog go to the browser
    ctx.run(call, () => {
      for (const p of call.downloads) this.offerDownload(p)
    })
    await this.sendWire(req, res, encodeWire(out))
  }

  /** The harness a chat runs on ('claude' when it can't tell). */
  private async engineOf(id: string): Promise<string> {
    try {
      const metas = (await this.o.handlers.get('sessions:list')?.()) as { id: string; engine?: string }[] | undefined
      return metas?.find((m) => m.id === id)?.engine || 'claude'
    } catch {
      return 'claude'
    }
  }

  /** The feature a chat's harness needs, when it's off for this person. */
  private async engineOff(id: unknown, access: FeatureAccess): Promise<FeatureKey | null> {
    if (typeof id !== 'string') return null
    try {
      const metas = (await this.o.handlers.get('sessions:list')?.()) as { id: string; engine?: string }[] | undefined
      const need = engineFeature(metas?.find((m) => m.id === id)?.engine)
      return need && !access.features[need] ? need : null
    } catch {
      return null
    }
  }

  private async chatRunning(id: unknown): Promise<boolean> {
    if (typeof id !== 'string') return false
    try {
      if (await this.o.handlers.get('sessions:running')?.(id)) return true
      // messages already waiting: this one waits too
      const waiting = (await this.o.handlers.get('chat:queued')?.(id)) as unknown[] | undefined
      return !!waiting?.length
    } catch {
      return false
    }
  }

  private async chatTitle(id: unknown): Promise<string | undefined> {
    if (typeof id !== 'string') return undefined
    try {
      const metas = (await this.o.handlers.get('sessions:list')?.()) as { id: string; title?: string }[] | undefined
      return metas?.find((m) => m.id === id)?.title
    } catch {
      return undefined
    }
  }

  /** The device a sign-in attempt came from, when the browser is already one of this account's. */
  private knownDevice(req: IncomingMessage, userId: string | undefined): string | undefined {
    if (!userId) return undefined
    const token = parseCookies(req.headers.cookie)[DEVICE_COOKIE]
    if (!token) return undefined
    const hash = createHash('sha256').update(token).digest('hex')
    return this.auth.listDevices(userId).find((d) => d.hash === hash)?.id
  }

  /** Guests may only read images they uploaded themselves (attachments). */
  private guestFileProblem(user: WebUser, ch: string, args: unknown[]): string | null {
    if (user.role !== 'guest' || ch !== 'files:readImages') return null
    const paths = Array.isArray(args[0]) ? args[0] : []
    const inside = (p: unknown): boolean => typeof p === 'string' && resolve(p).startsWith(this.uploadsDir + sep)
    return paths.every(inside) ? null : 'Guest accounts can only attach files from their own computer.'
  }

  /** Keep track of who started which chat; guests' new chats always ask before Claude acts. */
  private async afterCall(user: WebUser, ch: string, args: unknown[], value: unknown, deviceId?: string): Promise<unknown> {
    if (ch === 'sessions:create' && value && typeof value === 'object') {
      const meta = value as SessionMetaLite
      if (typeof meta.id === 'string') {
        this.owners.set(meta.id, user.id)
        // new chats start with the person's own model and permission mode, when they've picked them
        await this.applyOwnDefaults(meta, user, deviceId)
        // their synced desktops get it now (it had no owner when it was made)
        this.tellSyncListeners({ sessionId: meta.id })
      }
    }
    // a copy of a chat is its maker's, like a new one
    if (ch === 'chat:fork' && value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string') {
      this.owners.set((value as { id: string }).id, user.id)
      this.tellSyncListeners({ sessionId: (value as { id: string }).id })
    }
    if (ch === 'sessions:delete' && typeof args[0] === 'string') {
      // synced desktops delete it too
      if (this.o.sync) this.syncDeleted.add(args[0], this.chatOwner(args[0]))
      this.tellSyncListeners({ sessionId: args[0] }, this.chatOwner(args[0]))
      this.owners.forget(args[0])
      this.workspaces.forgetChat(args[0])
    }
    if (ch === 'projects:create' && value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string') this.workspaces.setProjectOwner((value as { id: string }).id, user.id)
    if (ch === 'projects:delete' && typeof args[0] === 'string') this.workspaces.forgetProject(args[0])
    // a harness Photon just installed is for everyone to run, when people have their own Linux users
    if (this.linux.on && (ch === 'engines:install' || ch === 'claudeCode:install' || ch === 'opencode:download' || ch === 'deepseek:install')) this.linux.openHarnesses()
    return value
  }

  private async upload(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const len = Number(req.headers['content-length'] ?? 0)
    if (len > MAX_UPLOAD) return send(res, 413, 'text/plain', 'File too large')
    const name = basename(url.searchParams.get('name') || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 200) || 'file'
    const dir = join(this.uploadsDir, new Date().toISOString().slice(0, 10), randomBytes(6).toString('hex'))
    mkdirSync(dir, { recursive: true })
    const path = join(dir, name)
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_UPLOAD) req.destroy(new Error('too large'))
    })
    try {
      await pipeline(req, createWriteStream(path))
    } catch {
      rmSync(dir, { recursive: true, force: true })
      return send(res, 413, 'text/plain', 'Upload failed')
    }
    return json(res, 200, { path })
  }

  private download(res: ServerResponse, token: string, user: WebUser): void {
    const d = this.downloads.get(token)
    // a download is only for the person it was made for
    if (!d || d.expires < Date.now() || (d.userId && d.userId !== user.id) || !existsSync(d.path)) return send(res, 404, 'text/plain', 'This download has expired')
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': statSync(d.path).size,
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(d.name)}`,
      'cache-control': 'no-store'
    })
    createReadStream(d.path).pipe(res)
  }

  /** artifact://, lcimg:// and lcmod:// from the desktop app, as /proto/<scheme>/… */
  private async proto(req: IncomingMessage, res: ServerResponse, url: URL, user: WebUser): Promise<void> {
    const m = /^\/proto\/(artifact|lcimg|lcmod)\/(.*)$/.exec(url.pathname)
    const handler = m ? this.o.protocols[m[1]] : undefined
    if (!m || !handler) return send(res, 404, 'text/plain', 'Not found')
    if (m[1] !== 'lcmod') {
      // artifact://<host>/<chat>/… and lcimg://<host>/<chat>/…: only chats they may see (drafts have no chat)
      // the host is compared as sent: the handler reads it undecoded, so %64raft must not pass as draft
      const rawHost = m[2].split('/')[0]
      const chat = decodeURIComponent(m[2].split('/')[1] ?? '')
      if (!(m[1] === 'artifact' && rawHost === 'draft') && !(chat && this.scope(user.id, user.role).chat(chat))) return send(res, 404, 'text/plain', 'Not found')
    }
    const r = await handler(new Request(`${m[1]}://${m[2]}${url.search}`, { method: req.method }))
    const headers: Record<string, string> = {}
    r.headers.forEach((v, k) => (headers[k] = v))
    if (m[1] === 'artifact') {
      // the page runs with an opaque origin even if opened on its own, so it can't reach the app
      headers['content-security-policy'] = (headers['content-security-policy'] ?? "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'") + "; sandbox allow-scripts allow-popups allow-forms allow-modals; frame-ancestors 'self'"
    } else headers['x-frame-options'] = 'DENY'
    delete headers['access-control-allow-origin']
    res.writeHead(r.status, headers)
    res.end(Buffer.from(await r.arrayBuffer()))
  }

  private staticCache = new StaticCache()

  private async static(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const dir = this.o.rendererDir
    if (path === '/' || path === '/index.html') {
      if (!this.indexHtml) {
        // the desktop page's CSP names the app:// schemes; the browser version uses its own (sent as a header)
        this.indexHtml = readFileSync(join(dir, 'index.html'), 'utf8').replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>/i, '')
      }
      res.writeHead(200, { 'content-type': MIME['.html'], 'content-security-policy': APP_CSP, 'x-frame-options': 'DENY', 'cache-control': 'no-store' })
      return void res.end(this.indexHtml)
    }
    const file = normalize(join(dir, decodeURIComponent(path)))
    if (!file.startsWith(dir + sep) || !existsSync(file) || !statSync(file).isFile()) return send(res, 404, 'text/plain', 'Not found')
    const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'
    const headers: Record<string, string | number> = {
      'content-type': type,
      'cache-control': path.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache'
    }
    if (!compressible(type)) {
      res.writeHead(200, headers)
      return void createReadStream(file).pipe(res)
    }
    // the app's code and styles: compressed once, then served from memory to every device
    const { body, encoding } = await this.staticCache.get(file, pickEncoding(req))
    headers['vary'] = 'Accept-Encoding'
    headers['content-length'] = body.length
    if (encoding) headers['content-encoding'] = encoding
    res.writeHead(200, headers)
    res.end(req.method === 'HEAD' ? undefined : body)
  }

  /** An /api/invoke answer, compressed when it's big and the browser takes it (a long chat's history). */
  private async sendWire(req: IncomingMessage, res: ServerResponse, text: string): Promise<void> {
    const headers: Record<string, string | number> = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', vary: 'Accept-Encoding' }
    const enc = pickEncoding(req)
    let body: Buffer = Buffer.from(text)
    if (enc && body.length >= MIN_COMPRESS) {
      try {
        body = await compress(body, enc)
        headers['content-encoding'] = enc
      } catch {
        body = Buffer.from(text)
      }
    }
    headers['content-length'] = body.length
    res.writeHead(200, headers)
    res.end(body)
  }
}

function refusedText(reason: 'wrong' | 'disabled' | 'expired'): string {
  return reason === 'disabled' ? 'This account is turned off. Ask an admin to turn it back on.' : reason === 'expired' ? 'This guest account has expired. Ask an admin for a new invite.' : 'That didn’t work.'
}

// ---------------------------------------------------------------- helpers
export function workspaceDir(): string {
  return process.env.LOCALCLAUDE_WORKSPACE || process.env.HOME || '/'
}

function listDir(p: string): { path: string; parent: string | null; dirs: string[] } {
  const path = resolve(p)
  const dirs = readdirSync(path, { withFileTypes: true })
    .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !d.name.startsWith('.'))
    .filter((d) => {
      try {
        return d.isDirectory() || statSync(join(path, d.name)).isDirectory()
      } catch {
        return false
      }
    })
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b))
  const parent = resolve(path, '..')
  return { path, parent: parent === path ? null : parent, dirs }
}

function qrSvg(secret: string, host: string, username: string): string {
  const q = qrcode(0, 'M')
  q.addData(otpauthUrl(secret, `${username}@${host.replace(/:\d+$/, '')}`, 'Photon'))
  q.make()
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
}

function safeEqual(a: string, b: string): boolean {
  const h = (s: string): Buffer => createHash('sha256').update(s).digest()
  return timingSafeEqual(h(a.trim()), h(b))
}

/** A desktop app hears about changed chats at most this often (a reply streaming in is many changes). */
const SYNC_NOTIFY_MS = 1500

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v)
  } catch {
    return ''
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) {
        req.destroy()
        fail(new Error('Request too large'))
      } else chunks.push(c)
    })
    req.on('end', () => ok(Buffer.concat(chunks)))
    req.on('error', fail)
  })
}

async function readForm(req: IncomingMessage): Promise<Record<string, string | undefined>> {
  const body = await readBody(req, 64 * 1024)
  return Object.fromEntries(new URLSearchParams(body.toString('utf8')))
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
  res.end(body)
}

function json(res: ServerResponse, status: number, value: unknown): void {
  send(res, status, 'application/json; charset=utf-8', encodeWire(value))
}

function html(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'content-type': MIME['.html'], 'content-security-policy': PAGE_CSP, 'x-frame-options': 'DENY', 'cache-control': 'no-store' })
  res.end(body)
}

function redirect(res: ServerResponse, to: string): void {
  res.writeHead(303, { location: to, 'cache-control': 'no-store' })
  res.end()
}
