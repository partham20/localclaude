// What one reply used: tokens (fresh input, output, cache writes, cache reads) and its estimated cost.
// Claude Code's result message carries running totals for the whole process (total_cost_usd and
// modelUsage, which include subagents), so a reply's own share is the change since the last result.
// Its `usage` field is per reply but only for the main agent loop: it is the fallback when there is no
// earlier total to subtract (a chat resumed from before totals were kept, after /clear, or a rewind).

/** Running totals for one model, as Claude Code last reported them. */
export interface ModelTotals {
  in: number
  out: number
  cr: number
  cw: number
  cost: number
}

/** The last running totals seen in a chat, kept with the chat so a restart can continue from them. */
export interface UsageBase {
  models: Record<string, ModelTotals>
}

export interface TurnUsage {
  /** input tokens not served from the cache */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** US dollars at API prices, estimated */
  cost: number
  /** false: worked out from the main loop's tokens alone (subagents in this reply aren't counted) */
  exact: boolean
}

interface RawUsage {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}
interface RawModelUsage {
  inputTokens?: number
  outputTokens?: number
  cacheReadInputTokens?: number
  cacheCreationInputTokens?: number
  costUSD?: number
}

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

/**
 * Relative price of each kind of token against fresh input, the same for every current Claude model:
 * output 5x, a 5-minute cache write 1.25x, a cache read 0.1x.
 */
export const WEIGHT = { in: 1, out: 5, cw: 1.25, cr: 0.1 } as const
export const weighted = (t: { in: number; out: number; cr: number; cw: number }): number => t.in * WEIGHT.in + t.out * WEIGHT.out + t.cw * WEIGHT.cw + t.cr * WEIGHT.cr

function totals(modelUsage: Record<string, RawModelUsage> | undefined): Record<string, ModelTotals> {
  const out: Record<string, ModelTotals> = {}
  for (const [model, m] of Object.entries(modelUsage ?? {}))
    out[model] = { in: n(m?.inputTokens), out: n(m?.outputTokens), cr: n(m?.cacheReadInputTokens), cw: n(m?.cacheCreationInputTokens), cost: n(m?.costUSD) }
  return out
}

const EPS = 1e-9

/**
 * This reply's usage from a result message, and the totals to keep for the next one. `base` is the last
 * totals seen in this chat's Claude Code process (empty for a brand-new chat), or undefined when unknown.
 */
export function turnUsage(r: { usage?: RawUsage; modelUsage?: Record<string, RawModelUsage> }, base: UsageBase | undefined): { turn: TurnUsage; base: UsageBase } {
  const cur = totals(r.modelUsage)
  const curModels = Object.keys(cur)
  // a crash or start-up error can carry zeroed totals: keep the old ones for next time
  if (!curModels.length) return { turn: fromMainLoop(r.usage, cur, base), base: base ?? { models: {} } }
  const prev = base?.models
  const wentBack = !!prev && Object.entries(prev).some(([m, p]) => {
    const c = cur[m]
    return !c || c.in < p.in || c.out < p.out || c.cr < p.cr || c.cw < p.cw || c.cost < p.cost - EPS
  })
  if (!prev || wentBack) return { turn: fromMainLoop(r.usage, cur, base), base: { models: cur } }
  const turn: TurnUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, exact: true }
  for (const m of curModels) {
    const c = cur[m]
    const p = prev[m] ?? { in: 0, out: 0, cr: 0, cw: 0, cost: 0 }
    turn.input += c.in - p.in
    turn.output += c.out - p.out
    turn.cacheRead += c.cr - p.cr
    turn.cacheWrite += c.cw - p.cw
    turn.cost += Math.max(0, c.cost - p.cost)
  }
  return { turn, base: { models: cur } }
}

/** The main loop's own tokens for this reply, priced at the rate its model's running totals imply. */
function fromMainLoop(u: RawUsage | undefined, cur: Record<string, ModelTotals>, base: UsageBase | undefined): TurnUsage {
  const t = { in: n(u?.input_tokens), out: n(u?.output_tokens), cr: n(u?.cache_read_input_tokens), cw: n(u?.cache_creation_input_tokens) }
  // the model that cost the most is the chat's main one; its dollars per weighted token give the price
  const ref = [...Object.values(cur), ...Object.values(base?.models ?? {})].filter((m) => m.cost > 0 && weighted(m) > 0).sort((a, b) => b.cost - a.cost)[0]
  const rate = ref ? ref.cost / weighted(ref) : 0
  return { input: t.in, output: t.out, cacheRead: t.cr, cacheWrite: t.cw, cost: weighted(t) * rate, exact: false }
}
