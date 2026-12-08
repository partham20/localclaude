// Browser version, Settings → Usage: "Where you use Photon", by device. Each browser you've signed in
// from (and each app key), where it is, when it was last used, what it used, and its own limits.
import { useEffect, useState } from 'react'
import type { WebDeviceUsage, WebPlanShare, WebShare, WebUsageLimit } from '../../../shared/webUsage'
import { webInvoke } from './client'

type Period = 'today' | 'week' | 'month'
const PERIODS: [Period, string][] = [
  ['today', 'Today'],
  ['week', '7 days'],
  ['month', '30 days']
]

const tokens = (n: number): string => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k' : String(Math.round(n)))
const usd = (n: number): string => (n === 0 ? '$0' : n < 0.01 ? '<$0.01' : Number.isInteger(n) ? '$' + n : '$' + n.toFixed(n < 10 ? 2 : n < 1000 ? 1 : 0))

function ago(t: number | undefined): string {
  if (!t) return ''
  const s = Math.max(0, (Date.now() - t) / 1000)
  if (s < 90) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`
  if (s < 86_400 * 1.5) return `${Math.round(s / 3600)} hour${Math.round(s / 3600) === 1 ? '' : 's'} ago`
  return `${Math.round(s / 86_400)} days ago`
}

const pctText = (n: number): string => (n > 0 && n < 1 ? n.toFixed(1) : String(Math.round(n))) + '%'

function until(t: number): string {
  const m = Math.max(0, Math.round((t - Date.now()) / 60_000))
  if (m < 60) return `${m} min`
  const h = Math.round(m / 60)
  return h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.round(h / 24)} days`
}

/** "Laptop used 40% of the 62% spent this week (about 25% of the plan)." */
function shareLine(who: string, s: WebShare | null, utilization: number | null, when: string): string {
  if (!s || !(s.share > 0)) return `${who}: nothing ${when}`
  const p = Math.round(s.share * 100)
  return utilization !== null && s.planPct !== null
    ? `${who} used ${p}% of the ${pctText(utilization)} spent ${when} (about ${pctText(s.planPct)} of the plan)`
    : `${who} used ${p}% of what was spent here ${when}`
}

/** Your and your devices' share of the Claude plan everyone here signs in with. */
function PlanShare({ plan, names }: { plan: WebPlanShare; names: Map<string, string> }) {
  return (
    <div className="plan-share" aria-label="Share of the Claude plan">
      <h4>Share of the Claude plan</h4>
      {!plan.available && <div className="muted small">Couldn’t read how much of the plan is used{plan.error ? ` (${plan.error})` : ''}, so only shares of the use here are shown.</div>}
      {plan.windows.map((w) => {
        const when = w.key === 'five_hour' ? 'in the current 5 hours' : 'this week'
        const util = w.utilization === null ? null : Math.max(0, Math.min(100, w.utilization))
        return (
          <div key={w.key} className="plan-window" data-plan-window={w.key}>
            <div className="row">
              <span className="grow small">{w.label}</span>
              <span className="small muted">
                {util === null ? 'unknown' : `${pctText(util)} used`}
                {w.resetsAt ? ` · resets in ${until(w.resetsAt)}` : ''}
              </span>
            </div>
            {util !== null && (
              <div className="usage-bar">
                <span className={util >= 90 ? 'danger' : util >= 70 ? 'warn' : ''} style={{ width: `${util}%` }} />
              </div>
            )}
            <div className="small">{shareLine('You', w.you, w.utilization, when)}.</div>
            {w.devices
              .filter((d) => d.share && d.share.share > 0)
              .map((d) => (
                <div key={d.id || 'none'} className="muted small">
                  {shareLine(names.get(d.id) ?? 'A device', d.share, w.utilization, when)}.
                </div>
              ))}
          </div>
        )
      })}
      <div className="muted small">Shares are of what replies here cost at API prices. The plan’s % also counts Claude used outside Photon, so “of the plan” is an upper estimate.</div>
    </div>
  )
}

function LimitBars({ limits }: { limits: WebUsageLimit[] }) {
  return (
    <>
      {limits.map((l) => {
        const pct = Math.min(100, Math.round((l.used / l.limit) * 100))
        const f = l.unit === 'usd' ? usd : l.unit === 'pct' ? pctText : tokens
        return (
          <div key={l.label} className="device-limit">
            <div className="row">
              <span className="grow small">{l.label}</span>
              <span className={'small' + (pct >= 100 ? ' danger-text' : pct >= 80 ? ' warn-text' : ' muted')}>
                {f(l.used)} of {f(l.limit)} · {pct}%
              </span>
            </div>
            <div className="usage-bar">
              <span className={pct >= 100 ? 'danger' : pct >= 80 ? 'warn' : ''} style={{ width: `${pct}%` }} />
            </div>
          </div>
        )
      })}
    </>
  )
}

export function DeviceUsage() {
  const [data, setData] = useState<WebDeviceUsage | null>(null)
  const [error, setError] = useState('')
  const [period, setPeriod] = useState<Period>('month')

  useEffect(() => {
    webInvoke<WebDeviceUsage>('web:usage')
      .then(setData)
      .catch((e: Error) => setError(e.message))
  }, [])

  return (
    <section className="device-usage" aria-label="Where you use Photon">
      <h3>Where you use Photon</h3>
      <div className="segmented" role="radiogroup" aria-label="Period">
        {PERIODS.map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={period === k} className={'seg' + (period === k ? ' on' : '')} onClick={() => setPeriod(k)}>
            {label}
          </button>
        ))}
      </div>
      {error && <div className="notice small">Couldn’t read usage by device: {error}</div>}
      {!data && !error && <div className="muted small">Checking your devices…</div>}
      {data && !data.devices.length && <div className="muted small">No devices yet.</div>}
      {data?.plan && <PlanShare plan={data.plan} names={new Map(data.devices.map((d) => [d.id, d.name]))} />}
      {data && (
        <ul className="device-list">
          {data.devices.map((d) => {
            const u = d[period]
            const where = [d.name === d.detail ? '' : d.detail, d.place].filter(Boolean).join(' · ')
            return (
              <li key={d.id || 'none'} data-device-usage={d.id || 'none'}>
                <div className="row device-head">
                  <div className="grow">
                    <div className="device-name">
                      {d.name}
                      {d.current && <span className="muted small"> (this one)</span>}
                    </div>
                    {where && <div className="muted small">{where}</div>}
                    <div className="muted small">{d.online ? <span className="online-dot">Online now</span> : d.lastSeen ? `Last used ${ago(d.lastSeen)}` : ''}</div>
                  </div>
                  <div className="device-nums">
                    <div>
                      <b>{tokens(u.tokens)}</b> <span className="muted small">tokens</span>
                    </div>
                    <div className="muted small">
                      {u.messages} message{u.messages === 1 ? '' : 's'} · {usd(u.cost)}
                    </div>
                  </div>
                </div>
                <div className="device-share" title={`${Math.round(u.share * 100)}% of your use (by estimated cost)`}>
                  <span style={{ width: `${Math.round(Math.min(1, u.share) * 100)}%` }} />
                </div>
                {d.limits.length > 0 && <LimitBars limits={d.limits} />}
              </li>
            )
          })}
        </ul>
      )}
      {data && (
        <p className="muted small">
          Tokens and costs are what Photon counted on each device; costs are estimates at API prices. Days are in UTC.{' '}
          <a href={data.manage}>{data.manage.startsWith('/admin') ? 'Set limits for each device' : 'More on your account page'}</a>
        </p>
      )}
    </section>
  )
}
