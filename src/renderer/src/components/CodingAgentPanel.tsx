import type { AppSettings } from '../../../shared/types'
import { CODEX_FEATURES, codexOn } from '../../../shared/codex'
import { useFeatures } from '../web/useFeatures'
import { ENGINES } from '../../../shared/deepseek'
import { engineAllowed, engineSetUp } from '../engines'

/** Settings → Coding agent: switch each of the Codex-style extras on or off for yourself. */
export function CodingAgentPanel(props: { settings: AppSettings; onChange: (p: Partial<AppSettings>) => Promise<void> }) {
  const can = useFeatures()
  const s = props.settings
  return (
    <>
      <h2>Coding agent</h2>
      <p className="muted small">Extras for coding work, like the ones Codex has. Each is yours to switch on or off; an admin can switch one off for you.</p>
      {CODEX_FEATURES.map((f) => {
        const blocked = can[f.key] === false
        return (
          <label key={f.key} className="toggle">
            <input
              type="checkbox"
              disabled={blocked}
              checked={codexOn(s, f.key, can)}
              onChange={(e) => void props.onChange({ codex: { ...s.codex, [f.key]: e.target.checked } })}
            />
            <span>
              <b>{f.label}</b>
              <span className="muted small">
                {f.hint}
                {blocked ? '. Switched off by your admin.' : ''}
              </span>
            </span>
          </label>
        )
      })}
      <h3>Harnesses in the menu</h3>
      <p className="muted small">The harnesses a chat can switch to from its model menu. Hiding one doesn’t change chats already on it.</p>
      {ENGINES.filter((e) => e.value !== 'claude' && engineSetUp(e.value, s)).map((e) => {
        const blocked = !engineAllowed(e.value, can)
        const hidden = (s.hiddenEngines ?? []).includes(e.value)
        return (
          <label key={e.value} className="toggle">
            <input
              type="checkbox"
              className={'engine-shown engine-shown-' + e.value}
              disabled={blocked}
              checked={!blocked && !hidden}
              onChange={(ev) => {
                const rest = (s.hiddenEngines ?? []).filter((x) => x !== e.value)
                void props.onChange({ hiddenEngines: ev.target.checked ? rest : [...rest, e.value] })
              }}
            />
            <span>
              <b>{e.label}</b>
              <span className="muted small">
                {e.hint}
                {blocked ? '. Switched off by your admin.' : ''}
              </span>
            </span>
          </label>
        )
      })}
    </>
  )
}
