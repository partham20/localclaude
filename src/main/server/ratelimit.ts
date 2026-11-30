// Request limits for the browser version: so many requests per key (an address, or a person and what
// they're doing) in a sliding window. Kept in memory: a restart starts the counts again.

export class RateLimiter {
  private hits = new Map<string, number[]>()

  constructor(
    readonly max: number,
    readonly windowMs: number
  ) {}

  /** Count a request. Returns 0 when it may go ahead, or the seconds to wait. */
  hit(key: string, now = Date.now()): number {
    const from = now - this.windowMs
    let list = this.hits.get(key)
    if (list) {
      let i = 0
      while (i < list.length && list[i] <= from) i++
      if (i) list = list.slice(i)
    } else list = []
    if (list.length >= this.max) {
      this.hits.set(key, list)
      return Math.max(1, Math.ceil((list[0] + this.windowMs - now) / 1000))
    }
    list.push(now)
    this.hits.set(key, list)
    if (this.hits.size > 10_000) this.sweep(now)
    return 0
  }

  private sweep(now: number): void {
    for (const [k, v] of this.hits) if (!v.length || v[v.length - 1] <= now - this.windowMs) this.hits.delete(k)
  }
}

/** The limits the server uses. Generous for people, tight enough to slow a script down. */
export const LIMITS = {
  /** sign-in, setup, invite and passkey requests before signing in, per address */
  signIn: { max: 60, windowMs: 60_000 },
  /** API calls per person */
  api: { max: 600, windowMs: 60_000 },
  /** keys typed into a terminal, per person */
  typing: { max: 6000, windowMs: 60_000 },
  /** messages per person */
  messages: { max: 20, windowMs: 60_000 },
  /** file uploads per person */
  uploads: { max: 120, windowMs: 60_000 }
}
