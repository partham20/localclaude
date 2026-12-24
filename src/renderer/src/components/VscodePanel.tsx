import type { AppSettings } from '../../../shared/types'
import { ARCHIVE_DAYS, VS_FEATURES, type ArchiveDays, type VsKey } from '../../../shared/vscode'
import { useFeatures } from '../web/useFeatures'

/** Settings → VS Code: what Photon in VS Code shows and does for you, on every computer. */
export function VscodePanel(props: { settings: AppSettings; onChange: (p: Partial<AppSettings>) => Promise<void> }) {
  const can = useFeatures()
  const mine = props.settings.vscode ?? {}
  const set = (key: VsKey, on: boolean): void => void props.onChange({ vscode: { ...mine, features: { ...mine.features, [key]: on } } })
  const archiveOff = can.vsArchive === false || mine.features?.vsArchive === false
  return (
    <>
      <h2>VS Code</h2>
      <p className="muted small">
        What Photon in VS Code shows and does for you, on every computer you sign in on. One VS Code can differ from this in its own settings (Settings → Photon → Features), and an admin can switch one off for you. Some need a newer Photon
        extension.
      </p>
      <label className="field">
        <span>Archive old chats by themselves</span>
        <select className="input" disabled={archiveOff} value={archiveOff ? 0 : (mine.archiveAfter ?? 0)} onChange={(e) => void props.onChange({ vscode: { ...mine, archiveAfter: Number(e.target.value) as ArchiveDays } })}>
          {ARCHIVE_DAYS.map((d) => (
            <option key={d} value={d}>
              {d === 0 ? 'Never' : d === 1 ? 'After a day without activity' : `After ${d} days without activity`}
            </option>
          ))}
        </select>
        <span className="muted small">Pinned chats stay. An archived chat is kept: find it at the bottom of the chat list, here and in VS Code, and sending in it brings it back.</span>
      </label>
      {VS_FEATURES.map((f) => {
        const blocked = can[f.key] === false
        return (
          <label key={f.key} className="toggle">
            <input type="checkbox" disabled={blocked} checked={!blocked && (mine.features?.[f.key] ?? f.default)} onChange={(e) => set(f.key, e.target.checked)} />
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
