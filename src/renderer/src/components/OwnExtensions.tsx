// Browser version: your own skills, connectors and plugins, under the server's in Settings → Skills, Connectors
// and Plugins. Only you see them and only your own chats use them. An admin turns this on for a role, person or
// device (Admin → Features); the server answers every call for whoever is signed in.
import { useEffect, useState } from 'react'
import { skillNameError } from '../../../shared/extensions'
import { OWN_SECRET, OWN_SKILLS_PLUGIN, type OwnSkillDraft, type OwnState } from '../../../shared/ownExtensions'
import type { McpServerEntry } from '../../../shared/types'
import { api } from '../api'
import { KIND_LABEL, ServerForm, summary, toDraft, type Draft, type Kind } from './McpManager'
import { PluginsPanel } from './PluginsPanel'
import { useFeatures } from '../web/useFeatures'
import { useWebUser } from '../web/useWebUser'

/** Whether this person may have their own: the browser version, not a guest, and on for them and this device. */
export function useOwnExtensions(): boolean {
  const user = useWebUser()
  const can = useFeatures()
  return api.isWeb && !!user && user.role !== 'guest' && can.ownExtensions !== false
}

function useOwnState(): [OwnState | null, string | null, () => Promise<void>] {
  const [state, setState] = useState<OwnState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = async (): Promise<void> => {
    try {
      setState(await api.ownState())
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  useEffect(() => void reload(), [])
  return [state, error, reload]
}

// ---------------------------------------------------------------- skills
function OwnSkillForm({ draft, onDone, onCancel }: { draft: OwnSkillDraft; onDone: () => void; onCancel: () => void }) {
  const [d, setD] = useState(draft)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  return (
    <div className="mcp-form skill-form">
      <div className="field">
        <label>Name</label>
        <input className="input mono" name="ownSkillName" placeholder="weekly-report" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value.toLowerCase().replace(/\s+/g, '-') })} />
      </div>
      <div className="field">
        <label>
          What it’s for <span className="muted small">Claude reads this to decide when to use the skill</span>
        </label>
        <textarea className="input" name="ownSkillDescription" rows={2} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
      </div>
      <div className="field">
        <label>
          Instructions <span className="muted small">Markdown: what Claude should do when it uses the skill</span>
        </label>
        <textarea className="input code" name="ownSkillBody" rows={10} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} spellCheck={false} />
      </div>
      {error && <div className="danger-text small">{error}</div>}
      <div className="row gap end">
        <button className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button
          className="btn primary"
          name="saveOwnSkill"
          disabled={saving}
          onClick={async () => {
            const bad = skillNameError(d.name.trim())
            if (bad) return setError(bad)
            setSaving(true)
            const r = await api.ownSaveSkill(d).catch((e: Error) => ({ ok: false as const, error: e.message }))
            setSaving(false)
            if (r.ok) onDone()
            else setError(r.error)
          }}
        >
          {draft.original ? 'Save' : 'Create skill'}
        </button>
      </div>
    </div>
  )
}

export function OwnSkills() {
  const [state, error, reload] = useOwnState()
  const [draft, setDraft] = useState<OwnSkillDraft | null>(null)
  const [note, setNote] = useState<string | null>(null)
  return (
    <div className="field own-skills" data-own="skills">
      <label>Your own skills</label>
      <p className="muted small">
        Only you see these, and only your own Claude Code chats use them (Claude knows them as <code>{OWN_SKILLS_PLUGIN}:name</code>). They start working in each chat the next time you send a
        message.
      </p>
      {error && <div className="danger-text small">{error}</div>}
      {note && <div className="danger-text small">{note}</div>}
      {draft && (
        <OwnSkillForm
          key={draft.original ?? 'new'}
          draft={draft}
          onCancel={() => setDraft(null)}
          onDone={() => {
            setDraft(null)
            void reload()
          }}
        />
      )}
      {state && state.skills.length > 0 && (
        <div className="mcp-list">
          {state.skills.map((s) => (
            <div key={s.name} className="mcp-server skill-row" data-own-skill={s.name}>
              <div className="mcp-server-main">
                <span className="mcp-server-name mono">{s.name}</span>
                <span className="mcp-summary muted small" title={s.description}>
                  {s.description}
                </span>
                <button
                  className="btn ghost small"
                  onClick={async () => {
                    setNote(null)
                    const d = await api.ownReadSkill(s.name).catch((e: Error) => setNote(e.message))
                    if (d) setDraft(d)
                  }}
                >
                  Edit
                </button>
                <button
                  className="btn ghost small danger-text"
                  onClick={async () => {
                    if (!confirm(`Delete your “${s.name}” skill?`)) return
                    const r = await api.ownDeleteSkill(s.name)
                    setNote(r.ok ? null : (r.error ?? 'Couldn’t delete it.'))
                    void reload()
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!draft && (
        <div className="row gap">
          <button className="btn" name="newOwnSkill" onClick={() => setDraft({ name: '', description: '', body: '' })}>
            ＋ New skill of your own
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- connectors
export function OwnConnectors() {
  const [state, error, reload] = useOwnState()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const kinds: Kind[] = state?.isolated ? ['stdio', 'http', 'sse'] : ['http', 'sse']
  const servers = state?.connectors ?? {}
  return (
    <div className="field own-connectors" data-own="connectors">
      <label>Your own connectors</label>
      <p className="muted small">
        Only you see these, and only your own Claude Code chats use them. Tokens and keys you type are kept encrypted on the server and never shown again: leave <code>{OWN_SECRET}</code> as it is to keep one.
        {state && !state.isolated && ' You can add remote (HTTP) connectors; a local command needs a Linux user of your own on this server, which an admin turns on in Admin → Server.'}
      </p>
      {error && <div className="danger-text small">{error}</div>}
      {Object.keys(servers).length > 0 && (
        <div className="mcp-list">
          {Object.entries(servers).map(([name, e]) => {
            const on = e.enabled !== false
            return (
              <div key={name} className={'mcp-server' + (on ? '' : ' off')} data-own-connector={name}>
                <div className="mcp-server-main">
                  <label className="mcp-switch" title={on ? 'On (click to switch off)' : 'Off (click to switch on)'}>
                    <input type="checkbox" checked={on} onChange={() => void api.ownToggleConnector(name, !on).then(reload)} />
                  </label>
                  <span className="mcp-server-name mono">{name}</span>
                  <span className="mcp-kind muted small">{KIND_LABEL[e.type ?? 'stdio']}</span>
                  <span className="mcp-summary muted small mono" title={summary(e)}>
                    {summary(e)}
                  </span>
                  <button
                    className="btn ghost small"
                    onClick={() => {
                      setSaveError(null)
                      setDraft(toDraft(name, e))
                    }}
                  >
                    Edit
                  </button>
                  <button
                    className="btn ghost small danger-text"
                    onClick={() => confirm(`Remove your “${name}” connector?`) && void api.ownRemoveConnector(name).then(reload)}
                  >
                    Remove
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
      {draft ? (
        <ServerForm
          key={draft.original ?? 'new'}
          draft={draft}
          existing={servers}
          kinds={kinds}
          taken={state?.taken}
          noTest
          error={saveError}
          onCancel={() => setDraft(null)}
          onSave={async (name: string, entry: McpServerEntry) => {
            const r = await api.ownSaveConnector(name, entry, draft.original ?? undefined).catch((e: Error) => ({ ok: false as const, error: e.message }))
            if (!r.ok) return setSaveError(r.error)
            setDraft(null)
            setSaveError(null)
            void reload()
          }}
        />
      ) : (
        state && (
          <div className="row gap mcp-add">
            <button
              className="btn"
              name="addOwnConnector"
              onClick={() => {
                setSaveError(null)
                setDraft(toDraft(null, { type: kinds[0] }))
              }}
            >
              ＋ Add a connector of your own
            </button>
          </div>
        )
      )}
    </div>
  )
}

// ---------------------------------------------------------------- plugins
export function OwnPlugins() {
  const [state, error] = useOwnState()
  if (error) return <div className="danger-text small">{error}</div>
  if (!state) return <p className="muted small">Loading your own plugins…</p>
  if (!state.isolated || !state.plugins)
    return (
      <div className="field" data-own="plugins">
        <label>Your own plugins</label>
        <p className="muted small">
          Plugins can run programs on the server, so yours need a Linux user of your own here. An admin turns that on in Admin → Server → Separate Linux users. Until then you can add your own skills
          and remote connectors.
        </p>
      </div>
    )
  return (
    <div data-own="plugins">
      <PluginsPanel
        heading="Your own plugins"
        initial={state.plugins}
        intro={<p className="muted small">Only you see these, and only your own Claude Code chats use them. They install into your own Claude folder on this server and run as your own Linux user.</p>}
        ops={{ state: () => api.ownState().then((s) => s.plugins ?? { installed: [], marketplaces: [] }), available: () => api.ownAvailablePlugins(), action: (a) => api.ownPluginAction(a) }}
      />
    </div>
  )
}
