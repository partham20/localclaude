// Browser version, Settings → Usage: "Where you use Photon", by device. Each browser you've signed in
// from (and each app key), where it is, when it was last used, what it used, and its own limits.
import { useEffect, useState } from 'react'
import type { WebDeviceUsage, WebUsageLimit } from '../../../shared/webUsage'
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

function LimitBars({ limits }: { limits: WebUsageLimit[] }) {
  return (
    <>
      {limits.map((l) => {
        const pct = Math.min(100, Math.round((l.used / l.limit) * 100))
        const f = l.unit === 'usd' ? usd : tokens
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
                <div className="device-share" title={`${Math.round(u.share * 100)}% of your tokens`}>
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
