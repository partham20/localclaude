import { useState } from 'react'
import type { AppSettings } from '../../../shared/types'
import { GUARD_RULES, badGuardPatterns, type GuardMode } from '../../../shared/guard'

const MODES: { value: GuardMode; label: string; hint: string }[] = [
  { value: 'ask', label: 'Ask me', hint: 'Risky commands stop and wait for you, even in Full access. Everything else runs as the chat’s permission mode says.' },
  { value: 'block', label: 'Block', hint: 'Risky commands never run. Claude is told why and asks you to do it yourself.' },
  { value: 'off', label: 'Off (full control)', hint: 'Nothing is checked. With Full access, Claude can run anything on this machine without asking.' }
]

/** Settings → Safety: the command guard. */
export function SafetyPanel({ settings: s, onChange }: { settings: AppSettings; onChange: (p: Partial<AppSettings>) => Promise<void> }) {
  const [allow, setAllow] = useState(s.guardAllow ?? '')
  const [block, setBlock] = useState(s.guardBlock ?? '')
  const mode = s.commandGuard ?? 'ask'
  const off = mode === 'off'
  const rules = s.guardRules ?? {}
  const badAllow = badGuardPatterns(allow)
  const badBlock = badGuardPatterns(block)
  return (
    <>
      <h2>Safety</h2>
      <p className="muted small">
        LocalClaude’s command guard looks at every command and file change Claude Code is about to make, in every permission mode, and stops the risky ones.
        It works in Claude Code chats; DeepSeek and OpenCode chats use their own sandbox.
      </p>
      <div className="field">
        <label>When Claude tries something risky</label>
        <div className="guard-modes" role="radiogroup" aria-label="Command guard">
          {MODES.map((m) => (
            <label key={m.value} className={'guard-mode' + (mode === m.value ? ' on' : '') + (m.value === 'off' ? ' danger' : '')}>
              <input
                type="radio"
                name="commandGuard"
                value={m.value}
                checked={mode === m.value}
                onChange={() => {
                  if (m.value === 'off' && !confirm('Turn the command guard off? Nothing will be checked, so in Full access Claude can delete, wipe or change anything on this machine without asking.')) return
                  void onChange({ commandGuard: m.value })
                }}
              />
              <span>
                <b>{m.label}</b>
                <span className="muted small">{m.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      <fieldset className="settings-fieldset" disabled={off}>
        <div className="field">
          <label>What counts as risky</label>
          {GUARD_RULES.map((r) => (
            <label className="toggle" key={r.id}>
              <input
                type="checkbox"
                name={`guard-${r.id}`}
                checked={rules[r.id] !== false}
                onChange={(e) => {
                  const next = { ...rules }
                  if (e.target.checked) delete next[r.id]
                  else next[r.id] = false
                  void onChange({ guardRules: next })
                }}
              />
              <span>
                <b>{r.label}</b>
                <span className="muted small mono-hint">{r.hint}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="field">
          <label>Never stop these</label>
          <p className="muted small">One per line. Plain text matches anywhere in the command or file path; write /…/ for a regular expression. Lines starting with # are notes.</p>
          <textarea
            className="input mono"
            name="guardAllow"
            rows={3}
            value={allow}
            placeholder={'git push --force-with-lease\n/^rm -rf \\/home\\/me\\/scratch\\//'}
            onChange={(e) => setAllow(e.target.value)}
            onBlur={() => allow !== (s.guardAllow ?? '') && void onChange({ guardAllow: allow })}
          />
          {badAllow.length > 0 && <div className="notice error small">Not a valid regular expression, so it’s matched as plain text: {badAllow.join(', ')}</div>}
        </div>
        <div className="field">
          <label>Always stop these</label>
          <p className="muted small">Your own additions, in the same format. They stop even when every check above is off.</p>
          <textarea
            className="input mono"
            name="guardBlock"
            rows={3}
            value={block}
            placeholder={'docker system prune\nkubectl delete'}
            onChange={(e) => setBlock(e.target.value)}
            onBlur={() => block !== (s.guardBlock ?? '') && void onChange({ guardBlock: block })}
          />
          {badBlock.length > 0 && <div className="notice error small">Not a valid regular expression, so it’s matched as plain text: {badBlock.join(', ')}</div>}
        </div>
      </fieldset>
    </>
  )
}
