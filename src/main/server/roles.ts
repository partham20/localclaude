// What each role may do in the browser version. The server checks every call against this before it
// reaches the app, so hiding a button is never the only thing standing in the way.
//
//  admin   everything, including accounts, invite links, sign-ins and keys, and server settings.
//  member  uses the app fully (all chats, projects, memory) but can't change how the server is set up.
//  guest   chats only: sees and uses only the chats they started, can't change anything else.

export type Role = 'admin' | 'member' | 'guest'
export const ROLES: Role[] = ['admin', 'member', 'guest']

export const ROLE_INFO: Record<Role, { label: string; summary: string }> = {
  admin: { label: 'Admin', summary: 'Everything, including accounts, invite links, sign-ins and server settings.' },
  member: {
    label: 'Member',
    summary: 'All chats, projects and memory, and uses the plugins, skills and connectors an admin set up. Can’t change sign-ins, keys, settings, mods, the server’s plugins, skills or connectors, backups or accounts.'
  },
  guest: { label: 'Guest', summary: 'Only the chats they start. Can’t see other chats, projects or memory, or change anything.' }
}

/** Calls that change how the server is set up: admins only. */
const ADMIN_ONLY = new Set([
  'voice:saveKey',
  'voice:removeKey',
  'voice:checkServer',
  'voice:checkSpeechServer',
  'app:resetData',
  'log:reveal',
  // Claude, DeepSeek and OpenCode sign-ins and keys
  'auth:login',
  'auth:loginInput',
  'auth:cancelLogin',
  'auth:logout',
  'auth:useApiKey',
  'auth:useOpenCode',
  'auth:useDeepSeek',
  'consoleKey:save',
  'consoleKey:remove',
  'oauthToken:save',
  'oauthToken:remove',
  'deepseek:saveKey',
  'deepseek:removeKey',
  'deepseek:install',
  'opencode:download',
  'opencode:saveKey',
  'opencode:removeKey',
  'engines:install',
  'engines:saveKey',
  'engines:removeKey',
  'engines:signIn',
  'engines:checkNow',
  'claudeCode:install',
  'claudeCode:checkNow',
  // the app's own updates (nothing to update in server mode, but never anyone's to start)
  'update:check',
  'update:download',
  'update:restart',
  'update:setMode',
  'update:openReleasePage',
  // settings are shared by everyone (and some name programs the server runs)
  'settings:set',
  'mods:openFolder',
  'mods:createExample',
  'plugins:action',
  'skills:save',
  'skills:delete',
  'skills:import',
  'skills:reveal',
  // connectors: testing one runs its command on the server
  'mcp:test',
  // Claude Code's own connector settings on the server, tokens and all (for copying them into Photon)
  'mcp:claudeCode',
  'mcp:signIn',
  'mcp:cancelSignIn',
  'mcp:signOut',
  // backups and import replace or copy all the data
  'import:run',
  'import:withPassword',
  'import:cancel',
  'backup:setPassword',
  'backup:runNow',
  'backup:saveAs',
  'obsidian:saveAll',
  'remote:start',
  'remote:stop',
  'remote:consent',
  'remote:trust'
])

/** Everything a guest may call. Anything not listed is refused. */
const GUEST_ALLOWED = new Set([
  'voice:status',
  'voice:prepare',
  'voice:transcribe',
  'voice:speak',
  'voice:ttsStatus',
  'voice:prepareTts',
  'app:lockStatus',
  'app:info',
  'log:renderer',
  'auth:status',
  'deepseek:status',
  'deepseek:models',
  'opencode:status',
  'opencode:models',
  'company:status',
  'company:models',
  'engines:status',
  'engines:models',
  'claudeCode:status',
  'models:list',
  'mods:list',
  'settings:get',
  'shortcut:status',
  'sessions:list',
  'sessions:create',
  'sessions:delete',
  'sessions:update',
  'sessions:history',
  'sessions:running',
  'search:chats',
  'chat:send',
  'sessions:activity',
  'groups:list',
  'groups:save',
  'chat:state',
  'chat:sendNow',
  'chat:setEffort',
  'chat:fork',
  'chat:background',
  'chat:stopTask',
  'chat:interrupt',
  'chat:queued',
  'chat:unqueue',
  'chat:respond',
  'chat:setMode',
  'chat:setModel',
  'chat:setEngine',
  'chat:setStyle',
  'chat:rewindPreview',
  'chat:rewind',
  'chat:continueVersion',
  'artifacts:list',
  'artifacts:save',
  'artifacts:all',
  'artifacts:openInBrowser',
  'design:export',
  'design:exportAll',
  'image:copy',
  'image:save',
  'dialog:pickFiles',
  'files:readImages',
  'projects:list',
  'memory:global',
  'shell:openExternal',
  'remote:state',
  'window:theme',
  'web:pickResult',
  'web:session',
  'web:push',
  'web:usage'
])

/** Calls a guest's page makes on its own that would tell them about the server: answered with nothing. */
export const GUEST_QUIET: Record<string, unknown> = {
  'git:status': null
}

/** Calls whose first argument is a chat id (chat:send carries it in its payload). */
const CHAT_SCOPED = new Set([
  'sessions:delete',
  'sessions:update',
  'sessions:history',
  'sessions:running',
  'chat:state',
  'chat:sendNow',
  'chat:setEffort',
  'chat:fork',
  'chat:background',
  'chat:stopTask',
  'files:search',
  'chat:interrupt',
  'chat:queued',
  'chat:unqueue',
  'chat:respond',
  'chat:setMode',
  'chat:setModel',
  'chat:setEngine',
  'chat:setDirs',
  'chat:setStyle',
  'chat:rewindPreview',
  'chat:rewind',
  'chat:continueVersion',
  'artifacts:list',
  'artifacts:save',
  'artifacts:openInBrowser',
  'design:export',
  'design:exportAll',
  'design:handoff',
  'image:copy',
  'image:save',
  'mcp:toggle',
  'mcp:reconnect',
  'mcp:refresh',
  'git:worktree',
  'git:removeAttempt',
  'obsidian:openChat'
])

/** What a guest may change about a chat of theirs. */
const GUEST_PATCH = new Set(['title', 'pinned', 'group', 'archived', 'unread'])

/** Permission modes that let Claude act without asking: not for guests. */
const UNATTENDED_MODES = new Set(['bypassPermissions', 'auto'])

/** Calls on a chat only the person who started it may make. */
const OWNER_ONLY = new Set(['sessions:delete', 'sessions:update', 'chat:fork', 'chat:setDirs', 'chat:setMode', 'chat:rewind', 'chat:continueVersion', 'git:worktree', 'git:removeAttempt', 'obsidian:openChat'])

/** Calls that only read a chat: fine for a chat shared to read. */
const READ_ONLY = new Set([
  'sessions:history',
  'sessions:running',
  'chat:state',
  'chat:queued',
  'chat:rewindPreview',
  'artifacts:list',
  'artifacts:save',
  'artifacts:openInBrowser',
  'design:export',
  'design:exportAll',
  'image:copy',
  'image:save'
])

/** Calls whose first argument is a project id. */
const PROJECT_SCOPED = new Set([
  'projects:update',
  'projects:artifacts',
  'projects:context',
  'projects:delete',
  'projects:addFiles',
  'projects:addKnowledgePaths',
  'projects:addFolder',
  'projects:addDir',
  'projects:removeDir',
  'projects:setMainDir',
  'projects:removeFolder',
  'projects:removeFile',
  // memory calls take a project id, or null for the person's own memory
  'memory:add',
  'memory:edit',
  'memory:remove',
  'memory:clear'
])

/** What the caller may do with chats and projects: theirs, or shared with them. */
export interface Scope {
  chat: (chatId: string) => 'owner' | 'view' | 'chat' | null
  project: (projectId: string) => boolean
  /**
   * What shows in their lists and live updates, when that's less than what they may open: a super admin
   * may open every chat, but only sees everyone's in the sidebar with "Show everyone's chats" on.
   */
  listedChat?: (chatId: string) => boolean
  listedProject?: (projectId: string) => boolean
}

const listedChat = (scope: Scope) => scope.listedChat ?? ((id: string) => !!scope.chat(id))
const listedProject = (scope: Scope) => scope.listedProject ?? scope.project

export function chatIdOf(ch: string, args: unknown[]): string | undefined {
  if (ch === 'chat:send') {
    const p = args[0] as { sessionId?: unknown } | undefined
    return typeof p?.sessionId === 'string' ? p.sessionId : undefined
  }
  if (CHAT_SCOPED.has(ch)) return typeof args[0] === 'string' ? args[0] : undefined
  return undefined
}

/** The project a call is about, if any. */
export function projectIdOf(ch: string, args: unknown[]): string | undefined {
  if (PROJECT_SCOPED.has(ch)) return typeof args[0] === 'string' ? args[0] : undefined
  if (ch === 'sessions:create') return typeof args[1] === 'string' && args[1] ? args[1] : undefined
  return undefined
}

/**
 * Whether this role may make this call. Everyone, admins too, only reaches their own chats and
 * projects and the chats shared with them. Returns a message to show when it may not, or null.
 */
export function checkCall(role: Role, ch: string, args: unknown[], scope: Scope): string | null {
  if (ch.startsWith('admin:') && role !== 'admin') return 'Only an admin can do that.'
  if (CHAT_SCOPED.has(ch) || ch === 'chat:send') {
    const id = chatIdOf(ch, args)
    const access = id ? scope.chat(id) : null
    if (!access) return 'That chat belongs to someone else.'
    if (access !== 'owner' && OWNER_ONLY.has(ch)) return 'Only the person who started this chat can do that.'
    if (access === 'view' && !READ_ONLY.has(ch)) return 'This chat was shared with you to read only.'
  }
  const project = projectIdOf(ch, args)
  if (project && !scope.project(project)) return 'That project belongs to someone else.'
  if (role === 'admin') return null
  if (role === 'member') return ADMIN_ONLY.has(ch) ? 'Only an admin can change this. Ask the admin of this Photon.' : null
  // guest
  if (!GUEST_ALLOWED.has(ch)) return 'Guest accounts can only use their own chats.'
  if (ch === 'chat:setMode' && UNATTENDED_MODES.has(String(args[1]))) return 'Guest accounts can’t let Claude work without asking.'
  if (ch === 'chat:respond') {
    const d = args[2] as { switchMode?: unknown } | undefined
    if (d && UNATTENDED_MODES.has(String(d.switchMode))) return 'Guest accounts can’t let Claude work without asking.'
  }
  if (ch === 'sessions:update') {
    const patch = (args[1] ?? {}) as Record<string, unknown>
    if (Object.keys(patch).some((k) => !GUEST_PATCH.has(k))) return 'Guest accounts can only rename, pin, group or archive their chats.'
  }
  return null
}

/** Guests' arguments, made safe: new chats start in the default folder, outside any project (they may be temporary). */
export function guestArgs(ch: string, args: unknown[]): unknown[] {
  if (ch === 'sessions:create') return (args[3] as { temporary?: unknown } | undefined)?.temporary ? [undefined, undefined, undefined, { temporary: true }] : []
  return args
}

/** Results trimmed to what the caller may see: their own and shared chats, their own projects. */
export function filterResult(role: Role, ch: string, value: unknown, scope: Scope): unknown {
  const keep = (list: unknown, key: 'id' | 'sessionId', ok: (id: string) => boolean): unknown =>
    Array.isArray(list) ? list.filter((x) => x && typeof x === 'object' && ok(String((x as Record<string, unknown>)[key]))) : list
  switch (ch) {
    case 'sessions:list':
      return keep(value, 'id', listedChat(scope))
    case 'sessions:activity': {
      // (also after the call: only chats they see are busy or asking)
      const v = (value ?? {}) as { running?: unknown; permissions?: unknown }
      const running = Array.isArray(v.running) ? v.running.filter((id) => typeof id === 'string' && listedChat(scope)(id)) : []
      return { running, permissions: keep(v.permissions ?? [], 'sessionId', listedChat(scope)) }
    }
    case 'search:chats':
    case 'artifacts:all':
      return keep(value, 'sessionId', listedChat(scope))
    case 'projects:list':
      return role === 'guest' ? [] : keep(value, 'id', listedProject(scope))
    default:
      return value
  }
}

/** Events a browser gets: only about the chats and projects it may see. */
export function maySee(ch: string, payload: unknown, scope: Scope, role: Role): boolean {
  if (ch.startsWith('web:') || ch === 'voice:status' || ch === 'voice:ttsStatus') return true
  // a notification click opens a chat: only for those who can see it
  if (ch === 'app:open-session') return typeof payload === 'string' && listedChat(scope)(payload)
  // the app's own news (sign-in, downloads, remote access): not for guests
  if (ch !== 'agent:event') return role !== 'guest'
  const e = (payload ?? {}) as { type?: string; sessionId?: unknown; request?: { sessionId?: unknown }; meta?: { id?: unknown }; project?: { id?: unknown } }
  switch (e.type) {
    case 'account':
      return true
    case 'permission':
      return typeof e.request?.sessionId === 'string' && listedChat(scope)(e.request.sessionId)
    case 'meta':
      return typeof e.meta?.id === 'string' && listedChat(scope)(e.meta.id)
    case 'project':
      return typeof e.project?.id === 'string' && listedProject(scope)(e.project.id)
    case 'global-memory':
      // someone's own memory: only they hear about it
      return typeof e.sessionId === 'string' && scope.chat(e.sessionId) === 'owner'
    default:
      return typeof e.sessionId === 'string' && listedChat(scope)(e.sessionId)
  }
}

/** Calls only an admin may make (they change how the server is set up, so the audit log records them). */
export function isAdminOnly(ch: string): boolean {
  return ADMIN_ONLY.has(ch)
}

export function isUnattendedMode(mode: unknown): boolean {
  return UNATTENDED_MODES.has(String(mode))
}
