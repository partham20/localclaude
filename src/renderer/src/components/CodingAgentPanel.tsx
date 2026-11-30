import type { AppSettings } from '../../../shared/types'
import { CODEX_FEATURES, codexOn } from '../../../shared/codex'
import { useFeatures } from '../web/useFeatures'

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
    </>
  )
}
