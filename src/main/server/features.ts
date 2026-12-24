// Which features each role, person and device may use (Admin → Features). A device's choice wins over
// its person's, a person's over their role's, and a role's over the built-in default (everything on,
// except what guests can't use anyway). The server checks every call with featureOfCall below, and each
// chat runs with the tools that are on for whoever sent its latest message (settingsOverlay).
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { FEATURE_KEYS, allOn, engineFeature, featureLabel, type FeatureAccess, type FeatureKey, type FeatureMap, type GuardOverride } from '../../shared/features'
import type { AppSettings } from '../../shared/types'
import { CODEX_FEATURES } from '../../shared/codex'
import type { Role } from './roles'

export { engineFeature }

/** One layer's choices: a feature left out (or a guard of undefined) follows the layer below. */
export interface FeatureRule {
  features?: Partial<FeatureMap>
  guard?: GuardOverride
}

interface PolicyFile {
  roles: Partial<Record<Role, FeatureRule>>
  users: Record<string, FeatureRule>
  devices: Record<string, FeatureRule>
}

export type FeatureSource = 'built-in' | 'role' | 'person' | 'device'

/** Where each value comes from, for the admin page. */
export interface FeatureExplained {
  features: Record<FeatureKey, { on: boolean; from: FeatureSource }>
  guard: { value: GuardOverride; from: FeatureSource }
}

/**
 * What's off for a role unless an admin turns it on: what guests can't use, and new features that start off
 * for everyone (each person's own skills, plugins and connectors).
 */
export const ROLE_DEFAULTS: Record<Role, Partial<FeatureMap>> = {
  // people's own skills, plugins and connectors: off until an admin turns them on for a role, person or device
  // search by meaning: admins only, until an admin turns it on for others
  admin: { ownExtensions: false },
  member: { ownExtensions: false, meaningSearch: false },
  guest: { ownExtensions: false, vsMentions: false, meaningSearch: false, projects: false, memory: false, export: false, sharing: false, fullAccess: false, terminal: false, scheduled: false, design: false, voiceGemini: false, voiceGroq: false, voiceServer: false, voiceChatGemini: false, voiceChatServer: false, companyEngine: false, followUps: false, pullRequests: false, attempts: false }
}

const GUARDS = new Set(['', 'ask', 'block', 'off'])

function cleanRule(r: unknown): FeatureRule {
  const out: FeatureRule = {}
  if (!r || typeof r !== 'object') return out
  const x = r as { features?: Record<string, unknown>; guard?: unknown }
  if (x.features && typeof x.features === 'object') {
    const f: Partial<FeatureMap> = {}
    for (const k of FEATURE_KEYS) if (typeof x.features[k] === 'boolean') f[k] = x.features[k] as boolean
    if (Object.keys(f).length) out.features = f
  }
  if (typeof x.guard === 'string' && GUARDS.has(x.guard)) out.guard = x.guard as GuardOverride
  return out
}

const isEmpty = (r: FeatureRule): boolean => !r.features && r.guard === undefined

export class FeaturePolicy {
  private data: PolicyFile = { roles: {}, users: {}, devices: {} }

  constructor(private file: string) {
    if (!existsSync(file)) return
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<PolicyFile>
      for (const role of ['admin', 'member', 'guest'] as Role[]) {
        const r = cleanRule(raw.roles?.[role])
        if (!isEmpty(r)) this.data.roles[role] = r
      }
      for (const [id, r] of Object.entries(raw.users ?? {})) {
        const c = cleanRule(r)
        if (!isEmpty(c)) this.data.users[id] = c
      }
      for (const [id, r] of Object.entries(raw.devices ?? {})) {
        const c = cleanRule(r)
        if (!isEmpty(c)) this.data.devices[id] = c
      }
    } catch {
      // a damaged file: everything follows the defaults until an admin saves again
    }
  }

  /** One layer as saved (empty when it follows the one below). */
  rule(scope: { role?: Role; userId?: string; deviceId?: string }): FeatureRule {
    if (scope.deviceId) return this.data.devices[scope.deviceId] ?? {}
    if (scope.userId) return this.data.users[scope.userId] ?? {}
    if (scope.role) return this.data.roles[scope.role] ?? {}
    return {}
  }

  /** Replace one layer (an empty rule removes it, so it follows the layer below again). */
  setRule(scope: { role?: Role; userId?: string; deviceId?: string }, rule: FeatureRule): void {
    const r = cleanRule(rule)
    const put = <K extends string>(map: Partial<Record<K, FeatureRule>>, key: K): void => {
      if (isEmpty(r)) delete map[key]
      else map[key] = r
    }
    if (scope.deviceId) put(this.data.devices, scope.deviceId)
    else if (scope.userId) put(this.data.users, scope.userId)
    else if (scope.role) put(this.data.roles, scope.role)
    this.save()
  }

  forgetUser(userId: string): void {
    if (!this.data.users[userId]) return
    delete this.data.users[userId]
    this.save()
  }

  forgetDevice(deviceId: string): void {
    if (!this.data.devices[deviceId]) return
    delete this.data.devices[deviceId]
    this.save()
  }

  /** Every value with where it comes from. `skipRole` leaves out the role's own layer (what "Default" means for it). */
  explain(role: Role, userId?: string, deviceId?: string, skipRole = false): FeatureExplained {
    const base = allOn()
    const features = {} as FeatureExplained['features']
    for (const k of FEATURE_KEYS) features[k] = { on: base[k], from: 'built-in' }
    let guard: FeatureExplained['guard'] = { value: '', from: 'built-in' }
    const layers: [FeatureSource, FeatureRule | undefined][] = [
      ['built-in', { features: ROLE_DEFAULTS[role] }],
      ['role', skipRole ? undefined : this.data.roles[role]],
      ['person', userId ? this.data.users[userId] : undefined],
      ['device', deviceId ? this.data.devices[deviceId] : undefined]
    ]
    for (const [from, rule] of layers) {
      if (!rule) continue
      for (const [k, v] of Object.entries(rule.features ?? {})) if (typeof v === 'boolean') features[k as FeatureKey] = { on: v, from }
      if (rule.guard !== undefined) guard = { value: rule.guard, from }
    }
    return { features, guard }
  }

  /** What's on for this person on this device. */
  resolve(role: Role, userId?: string, deviceId?: string): FeatureAccess {
    const e = this.explain(role, userId, deviceId)
    return { features: Object.fromEntries(FEATURE_KEYS.map((k) => [k, e.features[k].on])) as FeatureMap, guard: e.guard.value }
  }

  /** Who has a rule of their own (for the overview on the admin page). */
  get layers(): PolicyFile {
    return this.data
  }

  private save(): void {
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.data, null, 1), { mode: 0o600 })
    renameSync(tmp, this.file)
  }
}

const UNATTENDED = new Set(['bypassPermissions', 'auto'])

/** Calls that belong to a feature as a whole. */
const BY_CHANNEL: Record<string, FeatureKey> = {
  'export:run': 'export',
  'voice:speak': 'voiceChat',
  'voice:prepareTts': 'voiceChat',
  'git:removeAttempt': 'attempts',
  'design:export': 'design',
  'design:exportAll': 'design',
  'design:handoff': 'design',
  'mcp:toggle': 'connectors',
  'mcp:reconnect': 'connectors',
  'obsidian:open': 'obsidian',
  'obsidian:openChat': 'obsidian',
  'memory:add': 'memory',
  'memory:edit': 'memory',
  'memory:remove': 'memory',
  'memory:clear': 'memory',
  'company:saveKey': 'companyEngine',
  'company:check': 'companyEngine',
  'groups:save': 'vsGroups',
  'chat:sendNow': 'vsSendNow',
  'chat:setEffort': 'vsEffort',
  'chat:fork': 'vsFork',
  'chat:background': 'vsBackground',
  'chat:stopTask': 'vsBackground',
  'files:search': 'vsMentions'
}

/** Prefixes of calls that belong to a feature (any call that starts with them). */
const BY_PREFIX: [string, FeatureKey][] = [
  ['voice:', 'voice'],
  ['schedules:', 'scheduled'],
  ['terminal:', 'terminal'],
  ['own:', 'ownExtensions'],
  // the desktop app's own updates (they never run in server mode; the account app asks its own window)
  ['update:', 'appUpdates']
]

/** Project calls that only read: answered with nothing when projects are off, instead of refused. */
const PROJECT_READS = new Set(['projects:list'])

/**
 * The feature a call needs, if any. `running` says whether the chat a message goes to is busy
 * (sending to a busy chat queues the message, which is its own feature).
 */
export function featureOfCall(ch: string, args: unknown[], running = false): FeatureKey | null {
  if (BY_CHANNEL[ch]) return BY_CHANNEL[ch]
  for (const [p, k] of BY_PREFIX) if (ch.startsWith(p)) return k
  if (ch.startsWith('projects:') && !PROJECT_READS.has(ch)) return 'projects'
  switch (ch) {
    case 'sessions:create': {
      const opts = (args[3] ?? {}) as { temporary?: unknown }
      if (opts.temporary) return 'temporaryChat'
      if (args[2]) return 'design'
      if (typeof args[1] === 'string' && args[1]) return 'projects'
      return null
    }
    case 'sessions:update': {
      const patch = (args[1] ?? {}) as Record<string, unknown>
      if (patch.attempt) return 'attempts'
      // (taking a chat out of a group or the archive, or marking it read, always works)
      if (patch.group) return 'vsGroups'
      if (patch.archived) return 'vsArchive'
      if (patch.unread) return 'vsUnread'
      return typeof patch.projectId === 'string' && patch.projectId ? 'projects' : null
    }
    case 'chat:send': {
      const p = (args[0] ?? {}) as { research?: unknown }
      if (p.research) return 'research'
      return running ? 'queue' : null
    }
    case 'chat:setEngine':
      return engineFeature(args[1])
    case 'chat:setMode':
      return UNATTENDED.has(String(args[1])) ? 'fullAccess' : null
    case 'chat:respond': {
      const d = (args[2] ?? {}) as { switchMode?: unknown }
      return UNATTENDED.has(String(d.switchMode)) ? 'fullAccess' : null
    }
    case 'settings:set': {
      const patch = (args[0] ?? {}) as Partial<AppSettings>
      return UNATTENDED.has(String(patch.defaultPermissionMode)) ? 'fullAccess' : null
    }
  }
  return null
}

/**
 * Arguments made to fit what someone may use, for calls that still work without the feature:
 * a retry or edit with "keep earlier replies" off simply doesn't keep them.
 */
export function featureArgs(ch: string, args: unknown[], access: FeatureAccess): unknown[] {
  // a cloud speech service only when it's on for this person and device; otherwise Whisper here
  // (always named, so the server's own default never picks a service for someone)
  if (ch === 'voice:transcribe') {
    const p = args[2]
    const ok = (p === 'gemini' && access.features.voiceGemini) || (p === 'groq' && access.features.voiceGroq) || (p === 'server' && access.features.voiceServer)
    return [args[0], args[1], ok ? p : 'local', ...args.slice(3)]
  }
  // replies read by Gemini or our own speech server only where that's on for this person and device;
  // otherwise the device's voice
  if (ch === 'voice:speak') {
    const p = args[1]
    const ok = p === 'local' || (p === 'gemini' && access.features.voiceChatGemini) || (p === 'server' && access.features.voiceChatServer)
    return [args[0], ok ? p : 'device', ...args.slice(2)]
  }
  // suggested next messages cost a little of the plan: only where they're on
  if (ch === 'chat:send' && !access.features.vsSuggest) {
    const p = args[0] as { suggest?: unknown } | undefined
    if (p && typeof p === 'object' && p.suggest) return [{ ...p, suggest: false }, ...args.slice(1)]
  }
  if (ch === 'chat:rewind' && !access.features.retryVariants) {
    const req = args[1] as { keep?: unknown } | undefined
    if (req && typeof req === 'object' && req.keep) return [args[0], { ...req, keep: false }, ...args.slice(2)]
  }
  return args
}

/** The message when a call needs a feature that's off. */
export function featureOffText(key: FeatureKey, byDevice: boolean): string {
  return `${featureLabel(key)} is turned off ${byDevice ? 'on this device' : 'for your account'}. Ask the admin of this Photon to turn it on.`
}

/** Results for calls that only read, when their feature is off: empty instead of an error. */
export function emptyWhenOff(ch: string, access: FeatureAccess): { value: unknown } | undefined {
  if (ch === 'projects:list' && !access.features.projects) return { value: [] }
  if (ch === 'memory:global' && !access.features.memory) return { value: [] }
  // the company model's menu is empty for whoever may not use it
  if (ch === 'company:models' && !access.features.companyEngine) return { value: [] }
  return undefined
}

/**
 * The settings a chat runs with for someone, on top of the server's: tools that are off for them are
 * off in the chat, and the command guard follows their override.
 */
export function settingsOverlay(access: FeatureAccess): Partial<AppSettings> {
  const f = access.features
  const o: Partial<AppSettings> = {}
  if (!f.artifacts) o.artifacts = false
  if (!f.memory) o.memory = false
  if (!f.chatSearch) o.chatSearch = false
  if (!f.webSearch) o.webSearch = false
  if (!f.chrome) o.chromeIntegration = false
  if (!f.computerUse) o.computerUse = false
  if (!f.obsidian) o.obsidianEnabled = false
  if (!f.meaningSearch) o.knowledgeMeaning = false
  if (!f.connectors) o.mcpServers = {}
  if (access.guard) o.commandGuard = access.guard
  // coding-agent extras that are off for them: off whatever their own setting says
  const codexOff = CODEX_FEATURES.filter((c) => !f[c.key]).map((c) => [c.key, false])
  if (codexOff.length) o.codex = Object.fromEntries(codexOff)
  return o
}

/** A short key for what a chat's settings depend on, so a chat restarts when it changes. */
export function accessKey(access: FeatureAccess): string {
  return FEATURE_KEYS.map((k) => (access.features[k] ? '1' : '0')).join('') + '|' + access.guard
}

export function isUnattended(mode: unknown): boolean {
  return UNATTENDED.has(String(mode))
}
