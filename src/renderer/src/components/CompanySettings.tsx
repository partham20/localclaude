// Settings → Company model: your company's own model server. An admin sets the address, the API style,
// the models and (for an internal certificate) its certificate authority; everyone pastes their own
// API key, which goes straight to the main process (encrypted store) and is never shown again, to
// them or to the admin.
import { useEffect, useState } from 'react'
import { COMPANY_STYLES, companyBaseUrl, companyModelMenu, companyModels, companySettings, type CompanyCheck, type CompanyEndpoint, type CompanyStatus } from '../../../shared/company'
import type { AppSettings } from '../../../shared/types'
import { api } from '../api'
import { useFeatures } from '../web/useFeatures'

type OnChange = (p: Partial<AppSettings>) => Promise<void>

export function CompanyPanel(props: { settings: AppSettings; onChange: OnChange; admin: boolean }) {
  const can = useFeatures()
  const [status, setStatus] = useState<CompanyStatus | null>(null)
  const refresh = (): void => void api.companyStatus().then(setStatus, () => {})
  const c = companySettings(props.settings)
  useEffect(refresh, [c.on, c.baseUrl, c.models, c.style])
  const blocked = can.companyEngine === false
  return (
    <>
      <h2>Company model</h2>
      <p className="muted small">
        A model your company runs on its own server, used with your own API key. Chats switch to it from their model menu (Harness → Company model), and
        work like other coding chats: Photon runs them through OpenCode, with the company server as the only provider.
      </p>
      {props.admin && <AdminSetup c={c} onChange={props.onChange} />}
      {!props.admin && !status?.ready && <p className="muted small company-off">Your admin hasn’t switched the company model on yet.</p>}
      {blocked ? (
        <p className="muted small">The company model is switched off for you by your admin.</p>
      ) : (
        (status?.ready || props.admin) && <YourKey status={status} onChanged={refresh} />
      )}
      {status?.ready && !status.opencode && (
        <p className="muted small danger-text">
          OpenCode isn’t on {api.isWeb ? 'the server' : 'this computer'} yet. {props.admin ? 'Download it in Settings → OpenCode.' : 'Ask your admin to download it in Settings → OpenCode.'}
        </p>
      )}
      {status?.ready && (
        <div className="field">
          <label>Model for new chats on it</label>
          <select
            className="select company-model"
            disabled={!props.admin}
            value={props.settings.companyModel ?? ''}
            onChange={(e) => void props.onChange({ companyModel: e.target.value })}
          >
            <option value="">{status.models[0] ? `${status.models[0]} (the first listed)` : 'The first listed'}</option>
            {companyModelMenu(c).map((m) => (
              <option key={m.value} value={m.value}>
                {m.displayName}
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  )
}

/** Admin: where the server is, how it speaks, which models, and an extra certificate authority. */
function AdminSetup({ c, onChange }: { c: CompanyEndpoint; onChange: OnChange }) {
  const save = (patch: Partial<CompanyEndpoint>): Promise<void> => onChange({ companyEndpoint: { ...c, ...patch } })
  const [baseUrl, setBaseUrl] = useState(c.baseUrl)
  const [name, setName] = useState(c.name)
  const [models, setModels] = useState(c.models)
  const [ca, setCa] = useState(c.caCert)
  useEffect(() => {
    setBaseUrl(c.baseUrl)
    setName(c.name)
    setModels(c.models)
    setCa(c.caCert)
  }, [c.baseUrl, c.name, c.models, c.caCert])
  const url = companyBaseUrl(baseUrl)
  const list = companyModels({ models })
  return (
    <>
      <label className="toggle">
        <input type="checkbox" className="company-on" checked={c.on} onChange={(e) => void save({ on: e.target.checked })} />
        <span>
          <b>Switch the company model on</b>
          <span className="muted small">
            Off until you switch it on. Then it shows in the harness menu for everyone who may use it (Admin → Features → Company model, for each role, person and
            device), once they add their own key below.
          </span>
        </span>
      </label>
      <div className="field">
        <label>Server address</label>
        <input
          className="input mono company-url"
          placeholder="https://ai.example.internal/v1"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          onBlur={() => baseUrl.trim() !== c.baseUrl && void save({ baseUrl: baseUrl.trim() })}
        />
        <p className="muted small">
          {baseUrl.trim() && !url ? 'That isn’t a web address.' : url ? `Photon will use ${url}.` : 'The address up to /v1, as the company gave it.'}
        </p>
      </div>
      <div className="field">
        <label>API style</label>
        <div className="segmented company-style" role="radiogroup" aria-label="API style">
          {COMPANY_STYLES.map((st) => (
            <button key={st.value} role="radio" aria-checked={c.style === st.value} className={'seg' + (c.style === st.value ? ' on' : '')} onClick={() => void save({ style: st.value })}>
              {st.label}
            </button>
          ))}
        </div>
        <p className="muted small">{COMPANY_STYLES.find((st) => st.value === c.style)?.hint}. If chats fail with “not found”, try the other one.</p>
      </div>
      <div className="field">
        <label>Models</label>
        <textarea
          className="input mono company-models"
          rows={3}
          placeholder={'qwen3-coder\nqwen3-32b'}
          value={models}
          onChange={(e) => setModels(e.target.value)}
          onBlur={() => models !== c.models && void save({ models })}
        />
        <p className="muted small">
          {list.length ? `${list.length} model${list.length === 1 ? '' : 's'}: ${list.join(', ')}. The first is the default.` : 'The model names as the server knows them, one per line. The first is the default.'}
        </p>
      </div>
      <div className="field">
        <label>Name in menus</label>
        <input className="input" placeholder="Company model" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() !== c.name && void save({ name: name.trim() })} />
      </div>
      <div className="field">
        <label>Certificate authority (optional)</label>
        <textarea
          className="input mono company-ca"
          rows={3}
          placeholder="-----BEGIN CERTIFICATE-----"
          value={ca}
          onChange={(e) => setCa(e.target.value)}
          onBlur={() => ca.trim() !== c.caCert && void save({ caCert: ca.trim() })}
        />
        <p className="muted small">
          {ca.trim() && !ca.includes('-----BEGIN CERTIFICATE-----')
            ? 'Paste the certificate in PEM form, starting with -----BEGIN CERTIFICATE-----.'
            : 'For a server with an internal or self-signed certificate: paste the certificate (PEM) that signed it, and Photon trusts it for these chats, along with the usual ones. Checks stay on.'}
        </p>
      </div>
    </>
  )
}

/** Your own API key: saved encrypted, never shown again. */
function YourKey({ status, onChanged }: { status: CompanyStatus | null; onChanged: () => void }) {
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [check, setCheck] = useState<CompanyCheck | 'checking' | null>(null)
  const saved = !!status?.keySaved
  const save = (): void =>
    void api.saveCompanyKey(key).then((r) => {
      if (!r.ok) return setError(r.error ?? 'Couldn’t save the key.')
      setKey('')
      setError(null)
      setCheck(null)
      onChanged()
    })
  return (
    <div className="field">
      <label>Your API key</label>
      <p className="muted small">
        The key your company gave you. It’s kept encrypted {api.isWeb ? 'on the server' : 'on this computer'}, used only for your own chats on the company model,
        and never shown again{api.isWeb ? ', to you or to an admin' : ''}. It isn’t in exports or backups.
      </p>
      <div className="row gap">
        <input
          className="input company-key"
          type="password"
          autoComplete="off"
          placeholder={saved ? 'Saved (type a new one to replace it)' : 'Paste your key'}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && key.trim() && save()}
        />
        <button className="btn small-btn" disabled={!key.trim()} onClick={save}>
          Save
        </button>
        {saved && (
          <button className="btn small-btn" onClick={() => void api.removeCompanyKey().then(() => (setCheck(null), onChanged()))}>
            Remove
          </button>
        )}
      </div>
      {error && <span className="small danger-text">{error}</span>}
      {status?.ready && (
        <div className="row gap">
          <button
            className="btn small-btn company-check"
            disabled={check === 'checking'}
            onClick={() => {
              setCheck('checking')
              void api.checkCompany().then(setCheck, (e: unknown) => setCheck({ ok: false, ms: 0, text: e instanceof Error ? e.message : String(e) }))
            }}
          >
            Check the connection
          </button>
          {check === 'checking' && <span className="muted small">Checking…</span>}
          {check && check !== 'checking' && <span className={check.ok ? 'small' : 'small danger-text'}>{check.text}</span>}
        </div>
      )}
    </div>
  )
}
