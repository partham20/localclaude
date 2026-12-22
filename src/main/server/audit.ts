// The browser version's audit log: who signed in (or failed to), who changed an account, a device, a
// limit or a server setting, and which calls were refused. One JSON line per entry in the server's data
// folder (web/audit.jsonl), kept for 400 days.
//
// Each entry carries a keyed hash of itself and of the entry before it, so an entry edited or removed
// in the file shows up as a break in the chain on the Activity page. It catches someone editing the file;
// it can't stop someone who controls the whole server (and so has the key) from rewriting all of it.
import { createHash, createHmac } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { csvCell } from './usage'

export type AuditCategory = 'signin' | 'account' | 'device' | 'admin' | 'server' | 'chat' | 'refused'

export const CATEGORY_LABEL: Record<AuditCategory, string> = {
  signin: 'Sign-ins',
  account: 'Account changes',
  device: 'Devices',
  admin: 'Admin actions',
  server: 'Server settings',
  chat: 'Chats',
  refused: 'Refused'
}

/** Everything the log records. `bad` marks what an admin may want to look into. */
export const ACTIONS: Record<string, { label: string; cat: AuditCategory; bad?: boolean }> = {
  'signin.ok': { label: 'Signed in', cat: 'signin' },
  'signin.wrong': { label: 'Wrong password or code', cat: 'signin', bad: true },
  'signin.locked': { label: 'Sign-in refused: too many wrong tries', cat: 'signin', bad: true },
  'signin.off': { label: 'Sign-in refused: account turned off', cat: 'signin', bad: true },
  'signin.expired': { label: 'Sign-in refused: account expired', cat: 'signin', bad: true },
  'signin.blocked': { label: 'Sign-in refused: blocked device', cat: 'signin', bad: true },
  'signin.passkey': { label: 'Signed in with a passkey', cat: 'signin' },
  'signin.backup': { label: 'Signed in with a backup code', cat: 'signin', bad: true },
  'backup.made': { label: 'Made new backup codes', cat: 'account' },
  'signin.passkey-bad': { label: 'Passkey sign-in refused', cat: 'signin', bad: true },
  signout: { label: 'Signed out', cat: 'signin' },
  'signout.all': { label: 'Signed out everywhere', cat: 'signin' },
  setup: { label: 'Set up Photon', cat: 'account' },
  'account.created': { label: 'Joined with an invite link', cat: 'account' },
  'account.reset': { label: 'Reset password and authenticator', cat: 'account' },
  'password.changed': { label: 'Changed password', cat: 'account' },
  'totp.changed': { label: 'Set up a new authenticator app', cat: 'account', bad: true },
  'password.wrong': { label: 'Wrong current password', cat: 'account', bad: true },
  'name.changed': { label: 'Changed name', cat: 'account' },
  'passkey.added': { label: 'Added a passkey', cat: 'account' },
  'passkey.renamed': { label: 'Renamed a passkey', cat: 'account' },
  'passkey.removed': { label: 'Removed a passkey', cat: 'account' },
  recover: { label: 'Recovery reset link made on the server', cat: 'account', bad: true },
  'device.waiting': { label: 'New device waiting for approval', cat: 'device' },
  'device.renamed': { label: 'Renamed a device', cat: 'device' },
  'device.signout': { label: 'Signed out a device', cat: 'device' },
  'sync.key.created': { label: 'Made a sync key for the desktop app', cat: 'device' },
  'sync.key.revoked': { label: 'Revoked a sync key', cat: 'device' },
  'app.key.created': { label: 'Made an app key (VS Code or the command line)', cat: 'device' },
  'app.key.revoked': { label: 'Revoked an app key', cat: 'device' },
  'app.refused': { label: 'App sign-in refused', cat: 'device', bad: true },
  'sync.refused': { label: 'Chat sync refused', cat: 'device', bad: true },
  'terminal.opened': { label: 'Opened a terminal on the server', cat: 'server' },
  'device.approved': { label: 'Approved a device', cat: 'device' },
  'device.blocked': { label: 'Blocked a device', cat: 'device' },
  'device.unblocked': { label: 'Unblocked a device', cat: 'device' },
  'device.forgotten': { label: 'Forgot a device', cat: 'device' },
  'invite.created': { label: 'Made an invite link', cat: 'admin' },
  'invite.revoked': { label: 'Revoked an invite link', cat: 'admin' },
  'user.role': { label: 'Changed a role', cat: 'admin' },
  'user.off': { label: 'Turned off an account', cat: 'admin' },
  'user.on': { label: 'Turned on an account', cat: 'admin' },
  'user.reset': { label: 'Made a reset link', cat: 'admin' },
  'user.signout': { label: 'Signed out an account everywhere', cat: 'admin' },
  'user.removed': { label: 'Removed an account', cat: 'admin' },
  'rules.changed': { label: 'Changed the sign-in rules', cat: 'admin' },
  'signout.others': { label: 'Signed out everyone else', cat: 'admin' },
  'limits.changed': { label: 'Changed usage limits', cat: 'admin' },
  'features.changed': { label: 'Changed which features someone can use', cat: 'admin' },
  'rates.changed': { label: 'Changed cost rates', cat: 'admin' },
  'server.changed': { label: 'Changed a server setting', cat: 'server' },
  'chat.deleted': { label: 'Deleted a chat', cat: 'chat' },
  'chat.shared': { label: 'Shared a chat', cat: 'chat' },
  'chat.unshared': { label: 'Stopped sharing a chat', cat: 'chat' },
  'link.created': { label: 'Made a read-only link', cat: 'chat' },
  'link.revoked': { label: 'Revoked a read-only link', cat: 'chat' },
  'super.chat': { label: 'Opened someone else’s chat as super admin', cat: 'chat' },
  'user.super': { label: 'Made a super admin', cat: 'admin' },
  'user.unsuper': { label: 'Stopped being a super admin', cat: 'admin' },
  'backup.server': { label: 'Backed up the server', cat: 'server' },
  'backup.downloaded': { label: 'Downloaded a server backup', cat: 'server' },
  'backup.failed': { label: 'A server backup failed', cat: 'server', bad: true },
  'limit.reached': { label: 'Message refused: usage limit reached', cat: 'refused', bad: true },
  'call.refused': { label: 'Refused: not allowed for their role', cat: 'refused', bad: true },
  'rate.limited': { label: 'Slowed down: too many requests', cat: 'refused', bad: true }
}

/** What an admin-only call changes, in words (the call's arguments are never logged: they can hold keys). */
const CHANNEL_LABEL: Record<string, string> = {
  'app:resetData': 'Erased all data',
  'log:reveal': 'Opened the log folder',
  'auth:login': 'Started signing in to Claude',
  'auth:loginInput': 'Signed in to Claude (code entered)',
  'auth:cancelLogin': 'Cancelled signing in to Claude',
  'auth:logout': 'Signed out of Claude',
  'auth:useApiKey': 'Switched to a Console API key',
  'auth:useOpenCode': 'Switched to OpenCode',
  'auth:useDeepSeek': 'Switched to DeepSeek',
  'consoleKey:save': 'Saved a Console API key',
  'consoleKey:remove': 'Removed the Console API key',
  'oauthToken:save': 'Saved a Claude sign-in token',
  'oauthToken:remove': 'Removed the Claude sign-in token',
  'deepseek:saveKey': 'Saved a DeepSeek key',
  'deepseek:removeKey': 'Removed the DeepSeek key',
  'deepseek:install': 'Installed DeepSeek',
  'opencode:download': 'Downloaded OpenCode',
  'opencode:saveKey': 'Saved an OpenCode key',
  'opencode:removeKey': 'Removed an OpenCode key',
  'engines:install': 'Installed or updated an engine',
  'claudeCode:install': 'Installed or updated Claude Code',
  'engines:saveKey': 'Saved an engine key',
  'engines:removeKey': 'Removed an engine key',
  'engines:signIn': 'Signed Codex in with ChatGPT',
  'settings:set': 'Settings',
  'mods:openFolder': 'Opened the mods folder',
  'mods:createExample': 'Added the example mod',
  'plugins:action': 'Changed plugins',
  'skills:save': 'Saved a skill',
  'skills:delete': 'Deleted a skill',
  'skills:import': 'Imported skills',
  'skills:reveal': 'Opened the skills folder',
  'mcp:test': 'Tested a connector',
  'mcp:signIn': 'Signed in to a connector',
  'mcp:cancelSignIn': 'Cancelled a connector sign-in',
  'mcp:signOut': 'Signed out of a connector',
  'import:run': 'Imported data',
  'import:withPassword': 'Imported a backup',
  'import:cancel': 'Cancelled importing data',
  'backup:setPassword': 'Changed the backup password',
  'backup:runNow': 'Made a backup',
  'backup:saveAs': 'Saved a backup copy',
  'obsidian:saveAll': 'Saved all chats to Obsidian',
  'remote:start': 'Started Remote Control',
  'remote:stop': 'Stopped Remote Control',
  'remote:consent': 'Answered Remote Control consent',
  'remote:trust': 'Trusted a folder for Remote Control'
}

export function describeCall(ch: string, args: unknown[]): string {
  const label = CHANNEL_LABEL[ch] ?? ch
  if (ch === 'settings:set') {
    const keys = Object.keys((args[0] ?? {}) as object).filter((k) => /^[A-Za-z0-9_]{1,40}$/.test(k))
    return keys.length ? `${label}: ${keys.slice(0, 8).join(', ')}${keys.length > 8 ? '…' : ''}` : label
  }
  return label
}

export interface AuditTarget {
  kind: 'user' | 'device' | 'invite' | 'chat' | 'server'
  id?: string
  /** a name at the time: accounts and devices can be removed later */
  name: string
}

export interface AuditEntry {
  t: number
  /** what happened (a key of ACTIONS) */
  a: string
  /** who did it, and their username at the time */
  by?: string
  byName?: string
  target?: AuditTarget
  ip?: string
  deviceId?: string
  device?: string
  detail?: string
  /** chain: the previous entry's hash, and this entry's */
  p: string
  h: string
}

export type NewAuditEntry = Omit<AuditEntry, 'p' | 'h'>

export type ChainCheck = { ok: true; count: number; since?: number } | { ok: false; count: number; at: number; t?: number }

const KEEP_MS = 400 * 86_400_000
const MAX_IN_MEMORY = 200_000
const GENESIS = 'start'

export interface AuditQuery {
  from?: number
  to?: number
  /** entries by this person, or done to their account */
  userId?: string
  cat?: AuditCategory | 'problems'
}

export class AuditLog {
  private entries: AuditEntry[] = []
  private key: Buffer
  private last = GENESIS
  /** repeated entries (the same refused call, say) are kept once per 10 minutes */
  private recent = new Map<string, number>()
  /** set when the file was found broken at start */
  readonly startCheck: ChainCheck

  constructor(
    private file: string,
    secret: string
  ) {
    this.key = createHash('sha256').update('localclaude-audit:' + secret).digest()
    if (existsSync(file)) {
      const cutoff = Date.now() - KEEP_MS
      let lines = 0
      const text = readFileSync(file, 'utf8')
      // a line cut off by a crash: start the next entry on a line of its own
      if (text && !text.endsWith('\n')) appendFileSync(file, '\n')
      for (const line of text.split('\n')) {
        if (!line) continue
        lines++
        try {
          const e = JSON.parse(line) as AuditEntry
          if (typeof e.t === 'number' && e.t >= cutoff) this.entries.push(e)
        } catch {
          /* a line cut off by a crash shows as a break in the chain below */
          this.entries.push({ t: this.entries.at(-1)?.t ?? 0, a: 'broken', p: '', h: '' })
        }
      }
      if (this.entries.length > MAX_IN_MEMORY) this.entries = this.entries.slice(-MAX_IN_MEMORY)
      this.last = this.entries.at(-1)?.h || GENESIS
      // drop what's too old from the file too, now and then (the first kept entry then starts the chain)
      if (lines > this.entries.length * 1.2 + 100) this.rewrite()
    }
    this.startCheck = this.verify()
  }

  private mac(prev: string, body: NewAuditEntry): string {
    return createHmac('sha256', this.key)
      .update(prev + '\n' + JSON.stringify(body))
      .digest('base64url')
      .slice(0, 32)
  }

  private rewrite(): void {
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, this.entries.map((e) => JSON.stringify(e)).join('\n') + (this.entries.length ? '\n' : ''), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  /** Record something. `dedupe` names a repeat that's kept once per 10 minutes. Returns false when skipped. */
  add(e: NewAuditEntry, dedupe?: string): boolean {
    if (!ACTIONS[e.a]) throw new Error(`Unknown audit action ${e.a}`)
    if (dedupe) {
      const seen = this.recent.get(dedupe)
      if (seen && e.t - seen < 10 * 60_000) return false
      this.recent.set(dedupe, e.t)
      if (this.recent.size > 5000) for (const [k, v] of this.recent) if (e.t - v >= 10 * 60_000) this.recent.delete(k)
    }
    // keep the key order fixed: the hash is over this object's JSON
    const body: NewAuditEntry = { t: e.t, a: e.a, by: e.by, byName: e.byName, target: e.target, ip: e.ip, deviceId: e.deviceId, device: e.device, detail: e.detail?.slice(0, 300) }
    const entry: AuditEntry = { ...body, p: this.last, h: this.mac(this.last, body) }
    this.last = entry.h
    this.entries.push(entry)
    if (this.entries.length > MAX_IN_MEMORY) this.entries.shift()
    appendFileSync(this.file, JSON.stringify(entry) + '\n', { mode: 0o600 })
    return true
  }

  /** Whether every entry is as it was written and none in between is missing. */
  verify(): ChainCheck {
    let prev: string | undefined
    for (let i = 0; i < this.entries.length; i++) {
      const { p, h, ...body } = this.entries[i]
      // the oldest kept entry starts the chain (older ones are dropped after 400 days)
      if ((prev !== undefined && p !== prev) || !h || this.mac(p, body) !== h) return { ok: false, count: this.entries.length, at: i, t: this.entries[i].t || undefined }
      prev = h
    }
    return { ok: true, count: this.entries.length, since: this.entries[0]?.t }
  }

  /** Newest first. */
  query(q: AuditQuery = {}): AuditEntry[] {
    const out: AuditEntry[] = []
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]
      if (q.from !== undefined && e.t < q.from) break
      if (q.to !== undefined && e.t >= q.to) continue
      if (q.userId && e.by !== q.userId && !(e.target?.kind === 'user' && e.target.id === q.userId)) continue
      const info = ACTIONS[e.a]
      if (q.cat === 'problems' ? !info?.bad : q.cat && info?.cat !== q.cat) continue
      out.push(e)
    }
    return out
  }

  /** Someone's own recent sign-ins and account changes, for their account page. */
  forUser(userId: string, limit = 12): AuditEntry[] {
    return this.query({ userId })
      .filter((e) => ['signin', 'account', 'device'].includes(ACTIONS[e.a]?.cat ?? ''))
      .slice(0, limit)
  }

  /** Wrong passwords or codes for this account since a time (shown after the next good sign-in). */
  failuresSince(userId: string, since: number): number {
    return this.query({ from: since, userId }).filter((e) => (e.a === 'signin.wrong' || e.a === 'signin.passkey-bad') && e.by === userId).length
  }
}

/** The words for an entry: "Changed a role · partha · member → admin". */
export function describe(e: AuditEntry): { label: string; cat: AuditCategory; bad: boolean } {
  const info = ACTIONS[e.a] ?? { label: e.a, cat: 'server' as AuditCategory }
  return { label: info.label, cat: info.cat, bad: !!info.bad }
}

/** One row per entry, for a spreadsheet. */
export function auditCsv(entries: AuditEntry[]): string {
  const rows = ['time_utc,category,action,who,target,detail,ip,device']
  for (const e of entries) {
    const d = describe(e)
    rows.push([new Date(e.t).toISOString(), d.cat, csvCell(d.label), csvCell(e.byName ?? ''), csvCell(e.target?.name ?? ''), csvCell(e.detail ?? ''), csvCell(e.ip ?? ''), csvCell(e.device ?? '')].join(','))
  }
  return rows.join('\r\n') + '\r\n'
}
