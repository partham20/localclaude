// Sign-in for the browser version: accounts (username, password + authenticator code) with roles,
// invite links, sessions in cookies, and limits on failed attempts. Everything lives in the server's
// data folder; 2FA secrets are encrypted with the server secret, and session and invite tokens are
// only kept as hashes.
import type { Jwk } from './webauthn'
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { verifyTotp } from './totp'
import { type Role, ROLES } from './roles'
import { describeAgent } from './devices'

export type { Role } from './roles'

export interface WebUser {
  id: string
  /** what they type to sign in: lowercase letters, digits, . _ - */
  username: string
  /** shown in lists */
  name: string
  role: Role
  /** scrypt$N$r$p$salt$hash (base64) */
  password: string
  /** 2FA secret, AES-256-GCM with a key from the server secret: iv.tag.data (base64) */
  totp: string
  totpLastStep: number
  createdAt: number
  /** sessions older than this end (a password change or reset signs out everywhere) */
  passwordChangedAt: number
  lastLoginAt?: number
  /** sign-in refused and sessions ended until an admin turns it back on */
  disabled?: boolean
  /** the account stops working at this time (guests invited for a few days) */
  expiresAt?: number
  /** the admin who invited them */
  invitedBy?: string
  /** an admin who also sees and can do everything in every chat and project (the server's owner always is) */
  superAdmin?: boolean
  /** one-time codes for signing in without the authenticator (HMACs of the unused ones, never the codes) */
  backupCodes?: string[]
  backupCodesAt?: number
}

export interface Invite {
  id: string
  /** sha256 of the token in the link */
  hash: string
  role: Role
  createdBy: string
  createdAt: number
  /** the link stops working */
  expiresAt: number
  maxUses: number
  uses: number
  /** accounts made from this link stop working this many days after they're made */
  accessDays?: number
  note?: string
  /** a reset link for this user (new password and authenticator) instead of a new account */
  resetUserId?: string
}

/** A browser someone signed in from, remembered with a long-lived cookie. */
export interface WebDevice {
  id: string
  /** sha256 of the device cookie */
  hash: string
  userId: string
  /** what its owner called it; otherwise it's named after the browser */
  name?: string
  agent: string
  ip: string
  /** where it was last used from, when the proxy in front says ("Chennai, India") */
  place?: string
  firstSeen: number
  lastSeen: number
  /** pending: waiting for an admin (when new devices need approval); blocked: sign-in refused */
  status: 'approved' | 'pending' | 'blocked'
}

/** Sign-in rules an admin sets. */
export interface AuthSettings {
  /** new browsers wait for an admin before they can use the app (admins' own are let in) */
  approveNewDevices: boolean
  /** a session ends after this long unused */
  idleHours: number
  /** and after this long in any case */
  maxDays: number
  /** sessions on a shared computer end after this long unused */
  sharedIdleMinutes: number
}

export const DEFAULT_SETTINGS: AuthSettings = { approveNewDevices: false, idleHours: 7 * 24, maxDays: 30, sharedIdleMinutes: 30 }
export const SETTING_CHOICES = {
  idleHours: [1, 8, 24, 72, 7 * 24, 30 * 24],
  maxDays: [1, 7, 30, 90],
  sharedIdleMinutes: [10, 30, 60, 240]
}

/** A passkey someone added: signing in with it replaces the password and authenticator code. */
export interface Passkey {
  /** the credential id (base64url) the browser sends back */
  id: string
  userId: string
  name: string
  alg: number
  jwk: Jwk
  signCount: number
  createdAt: number
  lastUsedAt?: number
}

interface UsersFile {
  version: 2
  users: WebUser[]
  invites: Invite[]
  devices?: WebDevice[]
  passkeys?: Passkey[]
  settings?: Partial<AuthSettings>
  /** the account that owns what was there before accounts (chats, projects, memory): the first admin */
  primaryUserId?: string
}

/** The single account file from before accounts had usernames (v1.9–1.10). */
interface LegacyAccountFile {
  version: 1
  password: string
  totp: string
  totpLastStep: number
  createdAt: number
  passwordChangedAt: number
}

export interface WebSession {
  id: string
  userId: string
  /** the browser it's on (sessions from before devices existed have none) */
  deviceId?: string
  created: number
  lastSeen: number
  /** "This is a shared computer": short idle timeout, cookie ends with the browser */
  shared: boolean
  ip: string
  agent: string
}

/** What the rest of the server sees of a user (no secrets). */
export interface PublicUser {
  id: string
  username: string
  name: string
  role: Role
  createdAt: number
  lastLoginAt?: number
  disabled: boolean
  expiresAt?: number
  invitedBy?: string
  superAdmin: boolean
}

export type SignInResult = {
  ok: true
  user: WebUser
  /** when they last signed in before this */
  previousLoginAt?: number
  /** signed in with a backup code instead of the authenticator: how many are left */
  backupCodesLeft?: number
} | { ok: false; reason: 'wrong' | 'disabled' | 'expired' }

const SCRYPT = { N: 1 << 15, r: 8, p: 1 }
const scryptOpts = { ...SCRYPT, maxmem: 128 * SCRYPT.N * SCRYPT.r * 2 }

export function hashPassword(pw: string): string {
  const salt = randomBytes(16)
  const h = scryptSync(pw.normalize('NFKC'), salt, 32, scryptOpts)
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${h.toString('base64')}`
}

export function checkPassword(pw: string, stored: string): boolean {
  const [kind, n, r, p, salt, hash] = stored.split('$')
  if (kind !== 'scrypt') return false
  const N = Number(n)
  const want = Buffer.from(hash, 'base64')
  const got = scryptSync(pw.normalize('NFKC'), Buffer.from(salt, 'base64'), want.length, { N, r: Number(r), p: Number(p), maxmem: 128 * N * Number(r) * 2 })
  return timingSafeEqual(got, want)
}

/** Rules for a new password. Returns a problem, or null when it's fine. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 12) return 'Use at least 12 characters.'
  if (pw.length > 256) return 'That password is too long.'
  if (/^(.)\1+$/.test(pw)) return 'Pick something less repetitive.'
  return null
}

/** Usernames are case-insensitive: stored lowercase, without spaces around them. */
export function cleanUsername(raw: string): string {
  return raw.normalize('NFKC').trim().toLowerCase()
}

export function usernameProblem(username: string): string | null {
  if (username.length < 2) return 'Use at least 2 characters for the username.'
  if (username.length > 32) return 'Use at most 32 characters for the username.'
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(username)) return 'Usernames can use letters, digits, dots, dashes and underscores, and start with a letter or digit.'
  return null
}

export function cleanName(raw: string, fallback: string): string {
  // no control characters; long names would break the lists
  return raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60) || fallback
}

/** shared-computer sessions end after 12 hours whatever the settings say */
const SHARED_MAX_MS = 12 * 3600_000
/** devices nobody has signed in from for this long are forgotten */
const DEVICE_FORGET_MS = 180 * 24 * 3600_000
const MAX_DEVICES_PER_USER = 100
/** at most this many links at a time, so a stolen admin session can't fill the disk */
const MAX_INVITES = 50

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
const newId = (): string => randomBytes(8).toString('hex')
/** checked against when a username doesn't exist, so a wrong username takes as long as a wrong password */
const DUMMY_HASH = hashPassword(randomBytes(16).toString('hex'))

export function publicUser(u: WebUser): PublicUser {
  return { id: u.id, username: u.username, name: u.name, role: u.role, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt, disabled: !!u.disabled, expiresAt: u.expiresAt, invitedBy: u.invitedBy, superAdmin: u.role === 'admin' && !!u.superAdmin }
}

export class WebAuth {
  private data: UsersFile = { version: 2, users: [], invites: [] }
  private usersFile: string
  /** sessions by the hash of their token */
  private sessions = new Map<string, WebSession>()
  private key: Buffer
  private failures = new Map<string, { count: number; until: number; first: number }>()
  private globalFails: number[] = []
  /** wrong tries per username (whether or not it's an account), from any address */
  private nameFails = new Map<string, number[]>()
  private saveTimer: NodeJS.Timeout | null = null
  /** told when sessions end, so open event streams can be closed */
  onSessionsEnded: (hashes: string[]) => void = () => {}

  /**
   * @param dir the server's web folder (users.json, sessions.json; account.json from older versions is moved over)
   */
  constructor(
    private dir: string,
    secret: string
  ) {
    this.key = createHash('sha256').update('localclaude-web-auth:' + secret).digest()
    mkdirSync(dir, { recursive: true })
    this.usersFile = join(dir, 'users.json')
    if (existsSync(this.usersFile)) this.data = JSON.parse(readFileSync(this.usersFile, 'utf8')) as UsersFile
    else this.migrateLegacy()
    const sessionsFile = this.sessionsFile
    if (existsSync(sessionsFile)) {
      try {
        const list = JSON.parse(readFileSync(sessionsFile, 'utf8')) as [string, WebSession][]
        const admin = this.data.users.find((u) => u.role === 'admin')
        for (const [h, s] of list) {
          // sessions from before accounts belong to the one account there was
          if (!s.userId && admin) s.userId = admin.id
          if (s.userId) this.sessions.set(h, s)
        }
        this.prune()
      } catch {
        /* start with no sessions */
      }
    }
  }

  private get sessionsFile(): string {
    return join(this.dir, 'sessions.json')
  }

  /** v1.9/1.10 had one account with no username: it becomes the admin "admin". */
  private migrateLegacy(): void {
    const legacy = join(this.dir, 'account.json')
    if (!existsSync(legacy)) return
    const a = JSON.parse(readFileSync(legacy, 'utf8')) as LegacyAccountFile
    this.data.users.push({
      id: newId(),
      username: 'admin',
      name: 'Admin',
      role: 'admin',
      password: a.password,
      totp: a.totp,
      totpLastStep: a.totpLastStep,
      createdAt: a.createdAt,
      passwordChangedAt: a.passwordChangedAt
    })
    this.write()
    // kept, renamed, in case someone needs to go back to an older version
    renameSync(legacy, legacy + '.v1-backup')
  }

  get hasAccount(): boolean {
    return this.data.users.length > 0
  }

  // ---------------------------------------------------------------- secrets
  private seal(text: string): string {
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', this.key, iv)
    const data = Buffer.concat([c.update(text, 'utf8'), c.final()])
    return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.')
  }

  private open(sealed: string): string {
    const [iv, tag, data] = sealed.split('.').map((s) => Buffer.from(s, 'base64'))
    const d = createDecipheriv('aes-256-gcm', this.key, iv)
    d.setAuthTag(tag)
    return Buffer.concat([d.update(data), d.final()]).toString('utf8')
  }

  private write(): void {
    mkdirSync(dirname(this.usersFile), { recursive: true })
    const tmp = this.usersFile + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 })
    renameSync(tmp, this.usersFile)
  }

  // ---------------------------------------------------------------- users
  listUsers(): PublicUser[] {
    return this.data.users.map(publicUser).sort((a, b) => a.createdAt - b.createdAt)
  }

  getUser(id: string): WebUser | undefined {
    return this.data.users.find((u) => u.id === id)
  }

  findByUsername(username: string): WebUser | undefined {
    const n = cleanUsername(username)
    return this.data.users.find((u) => u.username === n)
  }

  /** A new account. The first one is always an admin. Throws with a message people can read. */
  createUser(input: { username: string; name?: string; role: Role; password: string; totpSecret: string; step: number; invitedBy?: string; expiresAt?: number }): WebUser {
    const username = cleanUsername(input.username)
    const problem = usernameProblem(username) ?? passwordProblem(input.password)
    if (problem) throw new Error(problem)
    if (this.findByUsername(username)) throw new Error('That username is taken. Pick another one.')
    if (!ROLES.includes(input.role)) throw new Error('Unknown role')
    const now = Date.now()
    const user: WebUser = {
      id: newId(),
      username,
      name: cleanName(input.name ?? '', username),
      role: this.hasAccount ? input.role : 'admin',
      password: hashPassword(input.password),
      totp: this.seal(input.totpSecret),
      totpLastStep: input.step,
      createdAt: now,
      passwordChangedAt: now,
      // every way to make an account signs you in straight away
      lastLoginAt: now,
      invitedBy: input.invitedBy,
      expiresAt: input.expiresAt
    }
    this.data.users.push(user)
    this.write()
    return user
  }

  /** Username, password and current authenticator code. A code works once. */
  signIn(username: string, password: string, code: string, now = Date.now()): SignInResult {
    const u = this.findByUsername(username)
    // same work whether or not the username exists
    const pwOk = checkPassword(password, u?.password ?? DUMMY_HASH) && !!u
    if (!u) return { ok: false, reason: 'wrong' }
    let secret: string
    try {
      secret = this.open(u.totp)
    } catch {
      // the server secret changed: the 2FA secret can't be read, so nobody can sign in
      return { ok: false, reason: 'wrong' }
    }
    const step = verifyTotp(secret, code, u.totpLastStep, now)
    // no authenticator at hand: one of their backup codes, once
    const backup = step === null && pwOk && this.useBackupCode(u, code)
    if (!pwOk || (step === null && !backup)) return { ok: false, reason: 'wrong' }
    if (step !== null) u.totpLastStep = step
    // only someone with the right password and code learns the account is off
    if (u.disabled) {
      this.write()
      return { ok: false, reason: 'disabled' }
    }
    if (u.expiresAt && u.expiresAt <= now) {
      this.write()
      return { ok: false, reason: 'expired' }
    }
    const previousLoginAt = u.lastLoginAt
    u.lastLoginAt = now
    this.write()
    return backup ? { ok: true, user: u, previousLoginAt, backupCodesLeft: u.backupCodes?.length ?? 0 } : { ok: true, user: u, previousLoginAt }
  }

  // ---------------------------------------------------------------- backup codes
  private backupHash(code: string): string {
    return createHmac('sha256', this.key).update('backup-code:' + code).digest('base64url')
  }

  /** A backup code (10 digits; spaces and dashes don't matter) is used up, if it's one of theirs. */
  private useBackupCode(u: WebUser, code: string): boolean {
    const c = code.replace(/[\s-]/g, '')
    if (!/^\d{10}$/.test(c) || !u.backupCodes?.length) return false
    const h = this.backupHash(c)
    const i = u.backupCodes.findIndex((x) => x.length === h.length && timingSafeEqual(Buffer.from(x), Buffer.from(h)))
    if (i < 0) return false
    u.backupCodes.splice(i, 1)
    return true
  }

  /**
   * Ten new one-time backup codes (the old ones stop working), with the password and authenticator code.
   * They're shown once; only their HMACs are kept.
   */
  makeBackupCodes(userId: string, password: string, code: string): string[] | string {
    const u = this.getUser(userId)
    if (!u || !this.reverify(u, password, code)) return 'The password or code is wrong.'
    return this.newBackupCodes(u.id)
  }

  /** New backup codes without asking (from the server itself, where having the files is the proof). */
  newBackupCodes(userId: string): string[] {
    const u = this.getUser(userId)
    if (!u) throw new Error('That account no longer exists.')
    const codes: string[] = []
    while (codes.length < 10) {
      const n = randomBytes(5).readUIntBE(0, 5) % 10_000_000_000
      const c = String(n).padStart(10, '0')
      if (!codes.includes(c)) codes.push(c)
    }
    u.backupCodes = codes.map((c) => this.backupHash(c))
    u.backupCodesAt = Date.now()
    this.write()
    return codes.map((c) => `${c.slice(0, 5)} ${c.slice(5)}`)
  }

  backupCodesLeft(userId: string): { left: number; madeAt?: number } {
    const u = this.getUser(userId)
    return { left: u?.backupCodes?.length ?? 0, madeAt: u?.backupCodes?.length ? u.backupCodesAt : undefined }
  }

  /** Current password and code for this user (for changes that need them again). */
  private reverify(u: WebUser, password: string, code: string): boolean {
    if (!checkPassword(password, u.password)) return false
    let secret: string
    try {
      secret = this.open(u.totp)
    } catch {
      return false
    }
    const step = verifyTotp(secret, code, u.totpLastStep)
    if (step === null) return false
    u.totpLastStep = step
    return true
  }

  /** The password alone (to set the authenticator up again when the old one is lost). */
  checkPasswordOf(userId: string, password: string): boolean {
    const u = this.getUser(userId)
    // same work whether or not the account exists
    const ok = checkPassword(password, u?.password ?? DUMMY_HASH)
    return ok && !!u
  }

  /**
   * A new authenticator in place of the old one (lost or replaced phone). The caller has checked the
   * password or a passkey and a code from the new app; the old app's codes stop working at once.
   */
  replaceTotp(userId: string, secret: string, step: number): void {
    const u = this.getUser(userId)
    if (!u) throw new Error('That account no longer exists.')
    u.totp = this.seal(secret)
    u.totpLastStep = step
    this.write()
  }

  /** A passkey just proved who someone is while signed in: note its use. */
  notePasskeyUse(id: string, signCount: number, now = Date.now()): void {
    const k = this.findPasskey(id)
    if (!k) return
    k.signCount = signCount
    k.lastUsedAt = now
    this.write()
  }

  changePassword(userId: string, current: string, code: string, next: string): string | null {
    const u = this.getUser(userId)
    if (!u || !this.reverify(u, current, code)) return 'The current password or code is wrong.'
    const problem = passwordProblem(next)
    if (problem) return problem
    u.password = hashPassword(next)
    u.passwordChangedAt = Date.now()
    this.write()
    this.endUserSessions(u.id)
    return null
  }

  setName(userId: string, name: string): void {
    const u = this.getUser(userId)
    if (!u) return
    u.name = cleanName(name, u.username)
    this.write()
  }

  private admins(): WebUser[] {
    return this.data.users.filter((u) => u.role === 'admin' && !u.disabled)
  }

  /** An admin changes someone's role, name, expiry or turns them off. Returns a problem or null. */
  updateUser(actorId: string, id: string, patch: { role?: Role; disabled?: boolean; name?: string; expiresAt?: number | null }): string | null {
    const actor = this.getUser(actorId)
    const u = this.getUser(id)
    if (!actor || actor.role !== 'admin') return 'Only an admin can change accounts.'
    if (!u) return 'That account no longer exists.'
    if (patch.role !== undefined && !ROLES.includes(patch.role)) return 'Unknown role'
    if (this.isSuper(u.id) && !this.isSuper(actor.id)) return 'Only a super admin can change a super admin’s account.'
    const losesAdmin = u.role === 'admin' && !u.disabled && ((patch.role !== undefined && patch.role !== 'admin') || patch.disabled === true)
    if (losesAdmin && this.admins().length <= 1) return 'There has to be at least one admin who can sign in. Make someone else an admin first.'
    if (patch.role !== undefined) u.role = patch.role
    if (u.role !== 'admin') u.superAdmin = undefined
    if (patch.name !== undefined) u.name = cleanName(patch.name, u.username)
    if (patch.expiresAt !== undefined) u.expiresAt = patch.expiresAt ?? undefined
    if (patch.disabled !== undefined) u.disabled = patch.disabled || undefined
    this.write()
    // turned off or downgraded: their open sessions end now (they sign in again with the new role)
    if (patch.disabled || patch.role !== undefined) this.endUserSessions(u.id)
    return null
  }

  deleteUser(actorId: string, id: string): string | null {
    const actor = this.getUser(actorId)
    const u = this.getUser(id)
    if (!actor || actor.role !== 'admin') return 'Only an admin can remove accounts.'
    if (!u) return 'That account no longer exists.'
    if (u.id === actor.id) return "You can't remove your own account. Another admin can."
    if (u.id === this.primaryId) return 'The server’s owner (the first admin) can’t be removed.'
    if (this.isSuper(u.id) && !this.isSuper(actor.id)) return 'Only a super admin can remove a super admin.'
    if (u.role === 'admin' && !u.disabled && this.admins().length <= 1) return 'There has to be at least one admin.'
    this.data.users = this.data.users.filter((x) => x.id !== id)
    this.data.invites = this.data.invites.filter((i) => i.resetUserId !== id)
    this.data.devices = this.devices.filter((d) => d.userId !== id)
    this.data.passkeys = this.passkeys.filter((k) => k.userId !== id)
    this.write()
    this.endUserSessions(id)
    return null
  }

  // ---------------------------------------------------------------- invite and reset links
  /** Links that still work, newest first. */
  listInvites(now = Date.now()): Invite[] {
    this.pruneInvites(now)
    return [...this.data.invites].sort((a, b) => b.createdAt - a.createdAt)
  }

  private pruneInvites(now = Date.now()): void {
    const before = this.data.invites.length
    this.data.invites = this.data.invites.filter((i) => i.expiresAt > now && i.uses < i.maxUses)
    if (this.data.invites.length !== before) this.write()
  }

  /** A link that lets someone make an account with this role. Returns the token for the link (shown once). */
  createInvite(actorId: string, o: { role: Role; ttlMs: number; maxUses?: number; accessDays?: number; note?: string }): { invite: Invite; token: string } {
    const actor = this.getUser(actorId)
    if (!actor || actor.role !== 'admin') throw new Error('Only an admin can invite people.')
    if (!ROLES.includes(o.role)) throw new Error('Unknown role')
    this.pruneInvites()
    if (this.data.invites.length >= MAX_INVITES) throw new Error(`There are already ${MAX_INVITES} open links. Revoke some first.`)
    const token = randomBytes(24).toString('base64url')
    const now = Date.now()
    const invite: Invite = {
      id: newId(),
      hash: sha(token),
      role: o.role,
      createdBy: actor.id,
      createdAt: now,
      expiresAt: now + Math.max(5 * 60_000, Math.min(30 * 24 * 3600_000, o.ttlMs)),
      maxUses: Math.max(1, Math.min(100, Math.floor(o.maxUses ?? 1))),
      uses: 0,
      accessDays: o.accessDays && o.accessDays > 0 ? Math.min(365, Math.floor(o.accessDays)) : undefined,
      note: o.note ? cleanName(o.note, '').slice(0, 80) || undefined : undefined
    }
    this.data.invites.push(invite)
    this.write()
    return { invite, token }
  }

  /** A one-time link for a user who lost their password or phone: they choose new ones. */
  createResetLink(actorId: string, userId: string): { invite: Invite; token: string } {
    const actor = this.getUser(actorId)
    const u = this.getUser(userId)
    if (!actor || actor.role !== 'admin') throw new Error('Only an admin can reset accounts.')
    if (!u) throw new Error('That account no longer exists.')
    if (this.isSuper(u.id) && !this.isSuper(actor.id) && u.id !== actor.id) throw new Error('Only a super admin can reset a super admin.')
    // one reset link per user at a time
    this.data.invites = this.data.invites.filter((i) => i.resetUserId !== userId)
    const token = randomBytes(24).toString('base64url')
    const now = Date.now()
    const invite: Invite = { id: newId(), hash: sha(token), role: u.role, createdBy: actor.id, createdAt: now, expiresAt: now + 24 * 3600_000, maxUses: 1, uses: 0, resetUserId: u.id }
    this.data.invites.push(invite)
    this.write()
    return { invite, token }
  }

  revokeInvite(id: string): void {
    this.data.invites = this.data.invites.filter((i) => i.id !== id)
    this.write()
  }

  /** The link behind a token, if it still works. */
  findInvite(token: string | undefined, now = Date.now()): Invite | null {
    if (!token || token.length > 100) return null
    const h = sha(token)
    const i = this.data.invites.find((x) => x.hash === h)
    if (!i || i.expiresAt <= now || i.uses >= i.maxUses) return null
    if (i.resetUserId && !this.getUser(i.resetUserId)) return null
    return i
  }

  /** Make the account an invite link is for (or reset the user a reset link is for). */
  redeemInvite(token: string, input: { username: string; name?: string; password: string; totpSecret: string; step: number }): WebUser {
    const i = this.findInvite(token)
    if (!i) throw new Error('This link has expired or was already used. Ask for a new one.')
    let user: WebUser
    if (i.resetUserId) {
      const u = this.getUser(i.resetUserId)!
      const problem = passwordProblem(input.password)
      if (problem) throw new Error(problem)
      u.password = hashPassword(input.password)
      u.totp = this.seal(input.totpSecret)
      u.totpLastStep = input.step
      u.passwordChangedAt = Date.now()
      user = u
      // a reset is for a lost password or phone: passkeys on that phone go too, and old backup codes
      this.data.passkeys = this.passkeys.filter((k) => k.userId !== u.id)
      u.backupCodes = undefined
      u.backupCodesAt = undefined
      this.endUserSessions(u.id)
    } else {
      const expiresAt = i.accessDays ? Date.now() + i.accessDays * 24 * 3600_000 : undefined
      user = this.createUser({ ...input, role: i.role, invitedBy: i.createdBy, expiresAt })
    }
    i.uses++
    user.lastLoginAt = Date.now()
    this.pruneInvites()
    this.write()
    return user
  }

  // ---------------------------------------------------------------- sign-in rules
  get settings(): AuthSettings {
    return { ...DEFAULT_SETTINGS, ...this.data.settings }
  }

  /** Only values from SETTING_CHOICES are taken. Returns a problem or null. */
  updateSettings(actorId: string, patch: Partial<AuthSettings>): string | null {
    if (this.getUser(actorId)?.role !== 'admin') return 'Only an admin can change sign-in rules.'
    const next = this.settings
    if (patch.approveNewDevices !== undefined) next.approveNewDevices = !!patch.approveNewDevices
    for (const k of ['idleHours', 'maxDays', 'sharedIdleMinutes'] as const) {
      const v = patch[k]
      if (v === undefined) continue
      if (!SETTING_CHOICES[k].includes(v)) return 'That value isn’t one of the choices.'
      next[k] = v
    }
    if (next.idleHours > next.maxDays * 24) return 'Signed-in browsers can’t stay idle longer than the longest a sign-in lasts.'
    this.data.settings = next
    this.write()
    // tighter limits apply to sessions that are already open
    this.prune()
    this.persist()
    return null
  }

  private limits(s: WebSession): { idleMs: number; maxMs: number } {
    const st = this.settings
    return s.shared ? { idleMs: st.sharedIdleMinutes * 60_000, maxMs: Math.min(SHARED_MAX_MS, st.maxDays * 86_400_000) } : { idleMs: st.idleHours * 3600_000, maxMs: st.maxDays * 86_400_000 }
  }

  // ---------------------------------------------------------------- devices
  private get devices(): WebDevice[] {
    return (this.data.devices ??= [])
  }

  getDevice(id: string | undefined): WebDevice | undefined {
    return id ? this.devices.find((d) => d.id === id) : undefined
  }

  listDevices(userId?: string): WebDevice[] {
    const now = Date.now()
    const before = this.devices.length
    this.data.devices = this.devices.filter((d) => now - d.lastSeen < DEVICE_FORGET_MS || d.status === 'blocked')
    if (this.devices.length !== before) this.write()
    return this.devices.filter((d) => !userId || d.userId === userId).sort((a, b) => b.lastSeen - a.lastSeen)
  }

  /** "Chrome on Windows", or the name its owner gave it. */
  deviceName(d: WebDevice): string {
    return d.name || describeAgent(d.agent).label
  }

  /**
   * The device a browser signs in from: the one its cookie names (if it belongs to this user), or a new one.
   * `trusted` (just made the account with an invite) skips approval. Returns a new cookie token when the device is new.
   */
  deviceFor(userId: string, cookie: string | undefined, agent: string, ip: string, trusted = false): { device: WebDevice; token?: string } {
    const now = Date.now()
    const hash = cookie && cookie.length <= 100 ? sha(cookie) : ''
    const known = hash ? this.devices.find((d) => d.hash === hash && d.userId === userId) : undefined
    if (known) {
      Object.assign(known, { lastSeen: now, ip, agent: agent.slice(0, 300) })
      this.write()
      return { device: known }
    }
    const user = this.getUser(userId)
    const token = randomBytes(24).toString('base64url')
    const needsApproval = this.settings.approveNewDevices && !trusted && user?.role !== 'admin'
    const device: WebDevice = { id: newId(), hash: sha(token), userId, agent: agent.slice(0, 300), ip, firstSeen: now, lastSeen: now, status: needsApproval ? 'pending' : 'approved' }
    this.devices.push(device)
    // keep each person's list bounded: the longest-unused go first
    const mine = this.devices.filter((d) => d.userId === userId && d.status !== 'blocked').sort((a, b) => a.lastSeen - b.lastSeen)
    for (const d of mine.slice(0, Math.max(0, mine.length - MAX_DEVICES_PER_USER))) this.forgetDevice(d.id)
    this.write()
    return { device, token }
  }

  renameDevice(userId: string, id: string, name: string): string | null {
    const d = this.getDevice(id)
    const actor = this.getUser(userId)
    if (!d || !actor || (d.userId !== userId && actor.role !== 'admin')) return 'That device no longer exists.'
    d.name = cleanName(name, '') || undefined
    this.write()
    return null
  }

  /** Remember where a device is being used from (only written when it changes). */
  notePlace(id: string, place: string): void {
    const d = this.getDevice(id)
    if (!d || !place || d.place === place) return
    d.place = place.slice(0, 80)
    this.write()
  }

  /** An admin lets a waiting device in, or blocks a device (its sessions end and it can't sign in again). */
  setDeviceStatus(actorId: string, id: string, status: 'approved' | 'blocked'): string | null {
    if (this.getUser(actorId)?.role !== 'admin') return 'Only an admin can approve or block devices.'
    const d = this.getDevice(id)
    if (!d) return 'That device no longer exists.'
    d.status = status
    this.write()
    if (status === 'blocked') this.endDeviceSessions(id)
    return null
  }

  /** Forget a device: its sessions end, and signing in from it again counts as a new device. */
  forgetDevice(id: string): void {
    this.endDeviceSessions(id)
    this.data.devices = this.devices.filter((d) => d.id !== id)
    this.write()
  }

  private sessionsOnDevice(id: string): string[] {
    const out: string[] = []
    for (const [h, s] of this.sessions) if (s.deviceId === id) out.push(h)
    return out
  }

  endDeviceSessions(id: string): void {
    const ended = this.sessionsOnDevice(id)
    for (const h of ended) this.sessions.delete(h)
    if (ended.length) {
      this.persist()
      this.onSessionsEnded(ended)
    }
  }

  /** Everyone's sessions but one (an admin's "sign out everyone else"). */
  endAllSessionsExcept(keepHash: string, keepUser?: (userId: string) => boolean): number {
    const ended = [...this.sessions.entries()].filter(([h, s]) => h !== keepHash && !keepUser?.(s.userId)).map(([h]) => h)
    for (const h of ended) this.sessions.delete(h)
    if (ended.length) {
      this.persist()
      this.onSessionsEnded(ended)
    }
    return ended.length
  }

  // ---------------------------------------------------------------- failed attempts
  /** Seconds to wait before another try from this address (or from anywhere), or 0. */
  lockedFor(ip: string, now = Date.now()): number {
    this.globalFails = this.globalFails.filter((t) => now - t < 3600_000)
    // many failures from everywhere: someone is guessing from many addresses
    if (this.globalFails.length >= 30) return Math.ceil((this.globalFails[this.globalFails.length - 30] + 3600_000 - now) / 1000)
    const f = this.failures.get(ip)
    return f && f.until > now ? Math.ceil((f.until - now) / 1000) : 0
  }

  /**
   * A wrong try from this address. A miss on a share or invite link (opts.global false) counts for that address only:
   * a plain GET costs nothing, so it must not let anyone lock every sign-in on the server.
   */
  recordFailure(ip: string, now = Date.now(), opts: { global?: boolean } = {}): void {
    if (opts.global !== false) this.globalFails.push(now)
    const f = this.failures.get(ip) ?? { count: 0, until: 0, first: now }
    if (now - f.first > 3600_000) Object.assign(f, { count: 0, first: now })
    f.count++
    // 5 wrong tries: wait 15 minutes, doubling after that (at most a day)
    if (f.count >= 5) f.until = now + Math.min(24 * 3600_000, 15 * 60_000 * 2 ** (f.count - 5))
    this.failures.set(ip, f)
  }

  clearFailures(ip: string): void {
    this.failures.delete(ip)
  }

  /** Seconds a username must wait: 10 wrong tries in 15 minutes, from any addresses, lock it for 15 minutes. */
  nameLockedFor(username: string, now = Date.now()): number {
    const list = (this.nameFails.get(cleanUsername(username)) ?? []).filter((t) => now - t < 15 * 60_000)
    return list.length >= 10 ? Math.ceil((list[list.length - 10] + 15 * 60_000 - now) / 1000) : 0
  }

  recordNameFailure(username: string, now = Date.now()): void {
    const name = cleanUsername(username).slice(0, 32)
    if (!name) return
    const list = (this.nameFails.get(name) ?? []).filter((t) => now - t < 15 * 60_000)
    list.push(now)
    this.nameFails.set(name, list)
    if (this.nameFails.size > 5000) for (const [k, v] of this.nameFails) if (!v.some((t) => now - t < 15 * 60_000)) this.nameFails.delete(k)
  }

  clearNameFailures(username: string): void {
    this.nameFails.delete(cleanUsername(username))
  }

  /** The main admin: owner of the chats, projects and memory from before accounts existed. */
  get primaryId(): string {
    const p = this.data.primaryUserId ? this.getUser(this.data.primaryUserId) : undefined
    if (p) {
      if (!p.superAdmin && p.role === 'admin') {
        p.superAdmin = true
        this.write()
      }
      return p.id
    }
    const first = this.data.users.find((u) => u.role === 'admin') ?? this.data.users[0]
    if (first) {
      this.data.primaryUserId = first.id
      if (first.role === 'admin') first.superAdmin = true
      this.write()
    }
    return first?.id ?? ''
  }

  // ---------------------------------------------------------------- super admins
  /** An admin who sees and can do everything (the server's owner always is). Turned-off accounts aren't. */
  isSuper(userId: string): boolean {
    const u = this.getUser(userId)
    if (!u || u.role !== 'admin' || u.disabled) return false
    return !!u.superAdmin || u.id === this.primaryId
  }

  /**
   * Who may make or stop super admins: a super admin, or any admin when no super admin can sign in
   * (say the owner stepped down), so the server is never left without one for good.
   */
  maySetSuper(actorId: string): boolean {
    if (this.isSuper(actorId)) return true
    const a = this.getUser(actorId)
    return !!a && a.role === 'admin' && !a.disabled && !this.admins().some((x) => this.isSuper(x.id))
  }

  /** Make an admin a super admin, or stop. The owner stays one while they're an admin. */
  setSuper(actorId: string, userId: string, on: boolean): string | null {
    if (!this.maySetSuper(actorId)) return 'Only a super admin can do that.'
    const u = this.getUser(userId)
    if (!u) return 'That account no longer exists.'
    if (on && u.role !== 'admin') return 'Make them an admin first.'
    if (!on && u.id === this.primaryId) return 'The server’s owner (the first admin) is always a super admin.'
    u.superAdmin = on || undefined
    this.write()
    return null
  }


  // ---------------------------------------------------------------- passkeys
  private get passkeys(): Passkey[] {
    return (this.data.passkeys ??= [])
  }

  listPasskeys(userId: string): Passkey[] {
    return this.passkeys.filter((k) => k.userId === userId)
  }

  findPasskey(id: string): Passkey | undefined {
    return this.passkeys.find((k) => k.id === id)
  }

  addPasskey(userId: string, k: { id: string; alg: number; jwk: Jwk; signCount: number; name: string }): Passkey | string {
    if (!this.getUser(userId)) return 'That account no longer exists.'
    if (this.findPasskey(k.id)) return 'That passkey is already added.'
    if (this.listPasskeys(userId).length >= 20) return 'You have 20 passkeys already. Remove one first.'
    const pk: Passkey = { id: k.id, userId, name: k.name.trim().slice(0, 60) || 'Passkey', alg: k.alg, jwk: k.jwk, signCount: k.signCount, createdAt: Date.now() }
    this.passkeys.push(pk)
    this.write()
    return pk
  }

  renamePasskey(userId: string, id: string, name: string): void {
    const k = this.findPasskey(id)
    if (!k || k.userId !== userId || !name.trim()) return
    k.name = name.trim().slice(0, 60)
    this.write()
  }

  removePasskey(userId: string, id: string): boolean {
    const before = this.passkeys.length
    this.data.passkeys = this.passkeys.filter((k) => !(k.id === id && k.userId === userId))
    if (this.passkeys.length === before) return false
    this.write()
    return true
  }

  /** After a passkey's signature checked out: the same account rules as a password sign-in. */
  signInWithPasskey(id: string, signCount: number, now = Date.now()): SignInResult {
    const k = this.findPasskey(id)
    const u = k ? this.getUser(k.userId) : undefined
    if (!k || !u) return { ok: false, reason: 'wrong' }
    k.signCount = signCount
    k.lastUsedAt = now
    if (u.disabled) {
      this.write()
      return { ok: false, reason: 'disabled' }
    }
    if (u.expiresAt && u.expiresAt <= now) {
      this.write()
      return { ok: false, reason: 'expired' }
    }
    const previousLoginAt = u.lastLoginAt
    u.lastLoginAt = now
    this.write()
    return { ok: true, user: u, previousLoginAt }
  }

  /** The authenticator code alone (to add a passkey while signed in). */
  verifyCode(userId: string, code: string): boolean {
    const u = this.getUser(userId)
    if (!u) return false
    let secret: string
    try {
      secret = this.open(u.totp)
    } catch {
      return false
    }
    const step = verifyTotp(secret, code, u.totpLastStep)
    if (step === null) return false
    u.totpLastStep = step
    this.write()
    return true
  }

  // ---------------------------------------------------------------- sessions
  createSession(userId: string, shared: boolean, ip: string, agent: string, deviceId?: string): string {
    const token = randomBytes(32).toString('base64url')
    const now = Date.now()
    this.sessions.set(sha(token), { id: newId().slice(0, 12), userId, deviceId, created: now, lastSeen: now, shared, ip, agent: agent.slice(0, 200) })
    this.persist()
    return token
  }

  /** The session and user for a cookie token, if both are still good (and marks the session as used). */
  check(token: string | undefined, now = Date.now()): { session: WebSession; user: WebUser; hash: string; device?: WebDevice; pending: boolean } | null {
    if (!token || token.length > 100) return null
    const h = sha(token)
    const s = this.sessions.get(h)
    if (!s) return null
    const u = this.getUser(s.userId)
    const lim = this.limits(s)
    const device = this.getDevice(s.deviceId)
    if (
      !u ||
      u.disabled ||
      (u.expiresAt && u.expiresAt <= now) ||
      now - s.lastSeen > lim.idleMs ||
      now - s.created > lim.maxMs ||
      s.created < u.passwordChangedAt ||
      (s.deviceId && (!device || device.status === 'blocked'))
    ) {
      this.sessions.delete(h)
      this.persist()
      this.onSessionsEnded([h])
      return null
    }
    if (now - s.lastSeen > 60_000) {
      s.lastSeen = now
      this.persist()
      if (device && now - device.lastSeen > 60_000) {
        device.lastSeen = now
        device.ip = s.ip
        this.write()
      }
    }
    return { session: s, user: u, hash: h, device, pending: device?.status === 'pending' }
  }

  /** A session from before devices existed gets the device it's on. */
  attachDevice(s: WebSession, deviceId: string): void {
    s.deviceId = deviceId
    this.persist()
  }

  endSession(token: string | undefined): void {
    if (!token) return
    const h = sha(token)
    if (this.sessions.delete(h)) {
      this.persist()
      this.onSessionsEnded([h])
    }
  }

  /** Every session of one user. */
  endUserSessions(userId: string): void {
    const ended: string[] = []
    for (const [h, s] of this.sessions) if (s.userId === userId) ended.push(h)
    for (const h of ended) this.sessions.delete(h)
    if (ended.length) {
      this.persist()
      this.onSessionsEnded(ended)
    }
  }

  /** Sessions of one user, or everyone's. */
  listSessions(userId?: string): WebSession[] {
    this.prune()
    return [...this.sessions.values()].filter((s) => !userId || s.userId === userId).sort((a, b) => b.lastSeen - a.lastSeen)
  }

  sessionMaxAge(shared: boolean): number | null {
    return shared ? null : this.settings.maxDays * 86_400
  }

  private prune(now = Date.now()): void {
    for (const [h, s] of this.sessions) {
      const lim = this.limits(s)
      if (now - s.lastSeen > lim.idleMs || now - s.created > lim.maxMs || !this.getUser(s.userId)) this.sessions.delete(h)
    }
  }

  /** Write the sessions now (tests, and before the process exits). */
  flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    const tmp = this.sessionsFile + '.tmp'
    writeFileSync(tmp, JSON.stringify([...this.sessions]), { mode: 0o600 })
    renameSync(tmp, this.sessionsFile)
  }

  private persist(): void {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => this.flush(), 200)
  }
}
