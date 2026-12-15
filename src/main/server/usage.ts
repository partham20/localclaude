// Usage in the browser version: who sent how many messages, how many tokens the replies took, an
// estimated cost, and on which engine and model, per person and per device. Kept as one JSON line per
// event in the server's data folder (web/usage.jsonl); quotas are checked against it before a message
// is sent. A device can have its own limits too, checked alongside its owner's: whichever is reached first
// stops the message.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Role } from './roles'
import { onPlan, type PlanWindow, type PlanWindowKey } from './planShare'

export interface UsageEvent {
  /** when */
  t: number
  /** message: someone sent a message; turn: a reply finished (with its tokens and cost) */
  kind: 'message' | 'turn'
  userId: string
  deviceId?: string
  chatId: string
  engine: string
  model: string
  /** input tokens, cache reads and writes included */
  in: number
  out: number
  /** of `in`: tokens read from the cache, and written to it (left out of events from before 1.23) */
  cr?: number
  cw?: number
  /** US dollars at API prices, estimated (Claude Code's own figure for this reply) */
  cost: number
}

/** Limits for one person (or a role's default). Unset = no limit. */
export interface Quota {
  dailyTokens?: number
  dailyCost?: number
  monthlyCost?: number
  /** at most this % of the Claude plan's 5-hour limit (their share of everyone's use here × the account's % used) */
  sessionPlanPct?: number
  /** at most this % of the Claude plan's weekly limit */
  weeklyPlanPct?: number
}

export interface UsageSettings {
  /** per role: everyone with that role gets these unless they have their own */
  roles: Partial<Record<Role, Quota>>
  /** per user id: replaces the role's limits */
  users: Record<string, Quota>
  /** every device (browser or app key) gets these unless it has its own */
  deviceDefault: Quota
  /** per device id (or key:<app key id>): replaces the device default */
  devices: Record<string, Quota>
  /** USD per million tokens, for engines that don't report a cost (DeepSeek, OpenCode) */
  rates: Record<string, { in: number; out: number }>
}

export interface Totals {
  messages: number
  turns: number
  in: number
  out: number
  cost: number
}

export const emptyTotals = (): Totals => ({ messages: 0, turns: 0, in: 0, out: 0, cost: 0 })

const KEEP_MS = 400 * 86_400_000
const DAY = 86_400_000

/** Midnight UTC of the day `t` is in (days and months are counted in UTC on the server). */
export const dayStart = (t: number): number => Math.floor(t / DAY) * DAY
export const monthStart = (t: number): number => {
  const d = new Date(t)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
}

export type QuotaCheck =
  | { state: 'ok' }
  | { state: 'warn'; what: string; pct: number; device?: boolean }
  | { state: 'blocked'; what: string; device?: boolean }

export interface QuotaBar {
  label: string
  used: number
  limit: number
  unit: 'tokens' | 'usd' | 'pct'
}

const defaults = (): UsageSettings => ({ roles: {}, users: {}, deviceDefault: {}, devices: {}, rates: {} })

export class UsageLog {
  private events: UsageEvent[] = []
  private settingsFile: string
  settings: UsageSettings = defaults()
  /** the Claude plan's 5-hour and weekly windows, for limits set as a share of the plan */
  planWindow?: (key: PlanWindowKey) => PlanWindow | undefined

  constructor(private file: string) {
    this.settingsFile = file.replace(/\.jsonl$/, '') + '-settings.json'
    if (existsSync(this.settingsFile)) {
      try {
        this.settings = { ...defaults(), ...JSON.parse(readFileSync(this.settingsFile, 'utf8')) }
      } catch {
        /* defaults */
      }
    }
    if (existsSync(file)) {
      const cutoff = Date.now() - KEEP_MS
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!line) continue
        try {
          const e = JSON.parse(line) as UsageEvent
          if (e.t >= cutoff) this.events.push(e)
        } catch {
          /* a line cut off by a crash */
        }
      }
      // drop what's too old from the file too, now and then
      if (this.events.length && this.events[0].t > cutoff && readFileSync(file, 'utf8').split('\n').length > this.events.length * 1.2 + 100) this.rewrite()
    }
  }

  private rewrite(): void {
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, this.events.map((e) => JSON.stringify(e)).join('\n') + (this.events.length ? '\n' : ''), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  saveSettings(): void {
    const tmp = this.settingsFile + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.settings, null, 2), { mode: 0o600 })
    renameSync(tmp, this.settingsFile)
  }

  add(e: UsageEvent): void {
    this.events.push(e)
    appendFileSync(this.file, JSON.stringify(e) + '\n', { mode: 0o600 })
  }

  /** The estimated cost of a reply: what the engine reported, or the admin's rate for it. */
  cost(engine: string, reported: number, inTok: number, outTok: number): number {
    if (reported > 0) return reported
    const r = this.settings.rates[engine]
    return r ? (inTok * r.in + outTok * r.out) / 1e6 : 0
  }

  /** Events since `from` (optionally only one person's). */
  since(from: number, userId?: string): UsageEvent[] {
    return this.events.filter((e) => e.t >= from && (!userId || e.userId === userId))
  }

  totals(events: UsageEvent[]): Totals {
    const t = emptyTotals()
    for (const e of events) add(t, e)
    return t
  }

  /** Totals per key (user, device, engine/model, day). */
  groupBy(events: UsageEvent[], key: (e: UsageEvent) => string): Map<string, Totals> {
    const out = new Map<string, Totals>()
    for (const e of events) {
      const k = key(e)
      let t = out.get(k)
      if (!t) out.set(k, (t = emptyTotals()))
      add(t, e)
    }
    return out
  }

  /** The limits that apply to someone: their own, else their role's. */
  quotaFor(userId: string, role: Role): Quota {
    return this.settings.users[userId] ?? this.settings.roles[role] ?? {}
  }

  /** The limits on a device: its own, else the default for every device. */
  quotaForDevice(deviceId: string): Quota {
    return this.settings.devices[deviceId] ?? this.settings.deviceDefault ?? {}
  }

  /** Events on one device since `from`. */
  onDevice(from: number, deviceId: string): UsageEvent[] {
    return this.events.filter((e) => e.t >= from && e.deviceId === deviceId)
  }

  /** How much of each limit in `q` the events picked by `pick` have used. */
  private used(q: Quota, pick: (from: number) => UsageEvent[], now: number, device: boolean): (QuotaBar & { what: string })[] {
    const out: (QuotaBar & { what: string })[] = []
    const today = q.dailyTokens || q.dailyCost ? this.totals(pick(dayStart(now))) : emptyTotals()
    const own = device ? 'this device’s' : ''
    if (q.dailyTokens) out.push({ label: 'Tokens today', what: device ? `${own} token limit for today` : 'today’s token limit', used: today.in + today.out, limit: q.dailyTokens, unit: 'tokens' })
    if (q.dailyCost) out.push({ label: 'Spent today', what: device ? `${own} spending limit for today` : 'today’s spending limit', used: today.cost, limit: q.dailyCost, unit: 'usd' })
    if (q.monthlyCost) out.push({ label: 'Spent this month', what: device ? `${own} spending limit for this month` : 'this month’s spending limit', used: this.totals(pick(monthStart(now))).cost, limit: q.monthlyCost, unit: 'usd' })
    const plan = (key: PlanWindowKey, limit: number | undefined, label: string, what: string): void => {
      const w = limit ? this.planWindow?.(key) : undefined
      if (!limit || !w || w.utilization === null) return
      out.push({ label, what: device ? `${own} share of ${what}` : `the share of ${what}`, used: this.planPct(pick(w.start), w), limit, unit: 'pct' })
    }
    plan('five_hour', q.sessionPlanPct, 'Plan, 5-hour limit', 'the Claude plan’s 5-hour limit')
    plan('seven_day', q.weeklyPlanPct, 'Plan, weekly limit', 'the Claude plan’s weekly limit')
    return out
  }

  /** Estimated % of the plan's window that `mine` (replies in it) used: their share of everyone's cost × the account's %. */
  planPct(mine: UsageEvent[], w: PlanWindow): number {
    let all = 0
    for (const e of this.since(w.start)) if (onPlan(e)) all += e.cost
    let own = 0
    for (const e of mine) if (onPlan(e)) own += e.cost
    return all > 0 && w.utilization !== null ? (own / all) * w.utilization : 0
  }

  /**
   * Before a message: over a limit (blocked), close to one (warn at 80%), or fine. With a device, its
   * own limits count too; the account's are checked first.
   */
  check(userId: string, role: Role, now = Date.now(), deviceId?: string): QuotaCheck {
    const all = [
      ...this.used(this.quotaFor(userId, role), (from) => this.since(from, userId), now, false).map((b) => ({ ...b, device: false })),
      ...(deviceId ? this.used(this.quotaForDevice(deviceId), (from) => this.onDevice(from, deviceId), now, true).map((b) => ({ ...b, device: true })) : [])
    ]
    let warn: QuotaCheck = { state: 'ok' }
    for (const b of all) {
      if (!(b.limit > 0)) continue
      const pct = b.used / b.limit
      if (pct >= 1) return b.device ? { state: 'blocked', what: b.what, device: true } : { state: 'blocked', what: b.what }
      if (pct >= 0.8 && (warn.state !== 'warn' || pct > warn.pct)) warn = b.device ? { state: 'warn', what: b.what, pct, device: true } : { state: 'warn', what: b.what, pct }
    }
    return warn
  }

  /** How much of each limit someone has used (for their account page and the dashboard). */
  progress(userId: string, role: Role, now = Date.now()): QuotaBar[] {
    return this.used(this.quotaFor(userId, role), (from) => this.since(from, userId), now, false).map(({ what: _w, ...b }) => b)
  }

  /** How much of each of a device's own limits it has used. */
  deviceProgress(deviceId: string, now = Date.now()): QuotaBar[] {
    return this.used(this.quotaForDevice(deviceId), (from) => this.onDevice(from, deviceId), now, true).map(({ what: _w, ...b }) => b)
  }

  forgetDevice(deviceId: string): void {
    if (!(deviceId in this.settings.devices)) return
    delete this.settings.devices[deviceId]
    this.saveSettings()
  }

  forgetUser(userId: string): void {
    delete this.settings.users[userId]
    this.saveSettings()
  }
}

function add(t: Totals, e: UsageEvent): void {
  if (e.kind === 'message') t.messages++
  else {
    t.turns++
    t.in += e.in
    t.out += e.out
    t.cost += e.cost
  }
}

/** A number from a form field: blank or 0 means no limit. */
export function limitFromForm(v: string | undefined): number | undefined {
  const n = Number(String(v ?? '').replace(/[,\s$]/g, ''))
  return Number.isFinite(n) && n > 0 ? n : undefined
}

/** A spreadsheet cell: quoted when needed, and never read as a formula. */
export function csvCell(s: string): string {
  const formula = /^[=+\-@\t\r]/.test(s)
  return /[",\n\r]/.test(s) || formula ? '"' + (formula ? "'" : '') + s.replace(/"/g, '""') + '"' : s
}

/** One row per event, for a spreadsheet. */
export function toCsv(events: UsageEvent[], names: { user: (id: string) => string; device: (id?: string) => string }): string {
  const q = csvCell
  const rows = ['time_utc,kind,user,device,chat,engine,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,estimated_cost_usd']
  for (const e of events)
    rows.push([new Date(e.t).toISOString(), e.kind, q(names.user(e.userId)), q(names.device(e.deviceId)), q(e.chatId), q(e.engine), q(e.model), e.in, e.out, e.cr ?? '', e.cw ?? '', e.cost.toFixed(6)].join(','))
  return rows.join('\r\n') + '\r\n'
}
