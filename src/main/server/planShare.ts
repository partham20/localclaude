// Each person's and device's share of the Claude plan everyone here signs in with.
//
// Claude only reports how much of the plan's 5-hour and weekly limits the whole account has used (the
// figure /usage shows in Claude Code). Photon knows what each reply cost at API prices and who sent it,
// so someone's share of a window is their cost in it over everyone's, and their part of the plan is
// that share of the account's % used. Cost, not raw tokens, because cache reads are most of the tokens
// but cost a tenth as much: cost follows the plan's limits much more closely.
//
// The account figure comes from Claude Code's own usage request, which its SDK marks experimental, so
// it can be missing: shares are still shown then, just without the plan's %.
import type { PlanUsage } from '../../shared/types'
import type { UsageEvent } from './usage'

export type PlanWindowKey = 'five_hour' | 'seven_day'
export const PLAN_WINDOWS: PlanWindowKey[] = ['five_hour', 'seven_day']
const SPAN: Record<PlanWindowKey, number> = { five_hour: 5 * 3_600_000, seven_day: 7 * 86_400_000 }
export const PLAN_LABEL: Record<PlanWindowKey, string> = { five_hour: '5-hour limit', seven_day: 'Weekly limit' }

export interface PlanWindow {
  key: PlanWindowKey
  /** percent of the account's limit used, 0-100; null when Claude didn't say */
  utilization: number | null
  /** when the window resets (ms), if known */
  resetsAt: number | null
  /** where the window began: its reset time less its length, or that length ago */
  start: number
}

/** A reply that counts against the Claude plan: Claude Code's, not another engine's. */
export const onPlan = (e: UsageEvent): boolean => e.kind === 'turn' && e.engine === 'claude'

/** The unit a share is counted in: the reply's estimated cost at API prices. */
const weight = (e: UsageEvent): number => (e.cost > 0 ? e.cost : 0)

export interface Share {
  /** estimated cost in the window, USD */
  cost: number
  /** of everyone's cost here in the window, 0 to 1 */
  share: number
  /** estimated percent of the plan's limit, when the account's % is known */
  planPct: number | null
}

/** Each key's share of the window: `events` should be every reply on the plan in it. */
export function shares(events: UsageEvent[], key: (e: UsageEvent) => string, utilization: number | null): { total: number; by: Map<string, Share> } {
  let total = 0
  const cost = new Map<string, number>()
  for (const e of events) {
    if (!onPlan(e)) continue
    const w = weight(e)
    total += w
    const k = key(e)
    cost.set(k, (cost.get(k) ?? 0) + w)
  }
  const by = new Map<string, Share>()
  for (const [k, c] of cost) {
    const share = total > 0 ? c / total : 0
    by.set(k, { cost: c, share, planPct: utilization === null ? null : share * utilization })
  }
  return { total, by }
}

/** A percentage from either scale: Claude Code's usage request says 0-100, its rate-limit events 0-1. */
export function pct(v: unknown, fraction: boolean): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  return Math.max(0, fraction ? v * 100 : v)
}

/**
 * The account's 5-hour and weekly % used: read from Claude Code at most every few minutes, when a page
 * needs it, and kept up to date between reads by the rate-limit notes Claude Code sends with replies.
 */
export class PlanMeter {
  private last?: PlanUsage
  private lastOk = 0
  private lastTry = 0
  private reading?: Promise<void>
  private notes = new Map<PlanWindowKey, { utilization: number | null; resetsAt: number | null; at: number }>()

  constructor(
    private read: (() => Promise<PlanUsage>) | undefined,
    private maxAge = 3 * 60_000,
    private retryAfter = 60_000
  ) {}

  /** Read the account's usage again if what we have is old; wait at most `wait` ms for it. */
  async fresh(wait = 6000, now = Date.now()): Promise<void> {
    if (!this.read) return
    if (now - this.lastOk < this.maxAge || (now - this.lastTry < this.retryAfter && !this.reading)) return
    if (!this.reading) {
      this.lastTry = now
      this.reading = this.read()
        .then((u) => {
          this.last = u
          if (u.available) {
            this.lastOk = Date.now()
            this.notes.clear()
          }
        })
        .catch((e: unknown) => {
          this.last = { available: false, subscription: null, windows: [], extra: null, fetchedAt: Date.now(), error: e instanceof Error ? e.message : String(e) }
        })
        .finally(() => (this.reading = undefined))
    }
    await Promise.race([this.reading, new Promise((r) => setTimeout(r, wait))])
  }

  /** A rate-limit note from a reply: { rateLimitType, utilization (0-1), resetsAt (seconds) }. */
  note(info: { rateLimitType?: string; utilization?: number; resetsAt?: number } | undefined, now = Date.now()): void {
    const k = info?.rateLimitType
    if (k !== 'five_hour' && k !== 'seven_day') return
    const u = pct(info?.utilization, (info?.utilization ?? 0) <= 1)
    if (u === null) return
    const r = typeof info?.resetsAt === 'number' && info.resetsAt > 0 ? (info.resetsAt < 1e12 ? info.resetsAt * 1000 : info.resetsAt) : null
    this.notes.set(k, { utilization: u, resetsAt: r, at: now })
  }

  /** Whether the account's % could be read, and why not. */
  status(): { available: boolean; error?: string; fetchedAt?: number; subscription?: string | null } {
    const noted = this.notes.size > 0
    if (this.last?.available) return { available: true, fetchedAt: this.last.fetchedAt, subscription: this.last.subscription }
    if (noted) return { available: true, fetchedAt: Math.max(...[...this.notes.values()].map((n) => n.at)) }
    return { available: false, error: this.last?.error ?? (this.last ? 'Claude didn’t report the plan’s limits' : undefined), fetchedAt: this.last?.fetchedAt }
  }

  /** The 5-hour and weekly windows as last known (a window rolls over once its reset time passes). */
  windows(now = Date.now()): PlanWindow[] {
    return PLAN_WINDOWS.map((key) => {
      const w = this.last?.available ? this.last.windows.find((x) => x.key === key) : undefined
      const n = this.notes.get(key)
      const fromRead = w ? { utilization: pct(w.utilization, false), resetsAt: w.resetsAt ? Date.parse(w.resetsAt) || null : null, at: this.last!.fetchedAt } : undefined
      const best = n && (!fromRead || n.at > fromRead.at) ? n : fromRead
      let utilization = best?.utilization ?? null
      let resetsAt = best?.resetsAt ?? null
      // the window it described is over: a new one has started, with nothing used yet
      if (resetsAt && resetsAt <= now) {
        utilization = utilization === null ? null : 0
        resetsAt = null
      }
      return { key, utilization, resetsAt, start: resetsAt ? resetsAt - SPAN[key] : now - SPAN[key] }
    })
  }
}
