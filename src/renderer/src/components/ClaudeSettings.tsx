// Settings → Claude: Claude Code itself (the version Photon came with, or a newer one, one click each way),
// and how Claude chats run: the model new chats start with, effort, thinking, web search and a fallback model.
import { useEffect, useRef, useState } from 'react'
import type { ClaudeCodeStatus } from '../../../shared/claudeCode'
import { claudeModelMenu } from '../../../shared/models'
import type { AppSettings } from '../../../shared/types'
import { api } from '../api'
import { useFeatures } from '../web/useFeatures'
import { canManage, useWebUser } from '../web/useWebUser'
import { Icon } from './Icon'

const EFFORT_CHOICES: { value: AppSettings['effort']; label: string }[] = [
  { value: '', label: 'Model default' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' }
]

/** Which Claude Code runs chats, and the buttons that install a newer one or go back. */
export function ClaudeCodeVersion({ admin, onChange }: { admin: boolean; onChange: (p: Partial<AppSettings>) => Promise<void> }) {
  const [st, setSt] = useState<ClaudeCodeStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const [output, setOutput] = useState('')
  const [result, setResult] = useState<{ ok: boolean; error?: string; version?: string } | null>(null)
  const outRef = useRef<HTMLPreElement>(null)
  const refresh = (): void => void api.claudeCodeStatus().then(setSt)
  useEffect(refresh, [])
  useEffect(
    () =>
      api.onClaudeCodeInstall((e) => {
        if (e.type === 'output') setOutput((o) => (o + (e.text ?? '')).slice(-6000))
        else {
          setBusy(false)
          setResult({ ok: !!e.ok, error: e.error, version: e.version })
          refresh()
        }
      }),
    []
  )
  useEffect(() => {
    if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight
  }, [output])
  if (!st) return null
  const working = busy || st.installing
  const install = (version?: string): void => {
    setBusy(true)
    setResult(null)
    setOutput('')
    void api.installClaudeCode(version)
  }
  const use = async (source: 'bundled' | 'installed'): Promise<void> => {
    await onChange({ claudeCodeSource: source })
    setResult(null)
    refresh()
  }
  const installedNewer = !!(st.installed && st.using === 'bundled' && st.bundled && st.installed !== st.bundled)
  return (
    <div className="engine-install claude-code-version">
      <p className="muted small engine-found">
        <Icon name="check" size={14} /> Claude Code {st.version ?? ''} runs Claude chats (
        {st.using === 'installed' ? 'a newer one Photon installed' : 'the one that came with Photon, which it was tested with'}).
      </p>
      {admin && st.updateAvailable && st.latest && (
        <div className="engine-update" role="status">
          <span className="grow">
            Claude Code {st.latest} is out. New Claude models show up once Claude Code knows them. Newer versions usually work, and you can go back any time.
          </span>
          <button type="button" className="btn small primary claude-code-update" disabled={working || !st.canInstall} onClick={() => install(st.latestSdk)}>
            {working ? 'Installing…' : `Update to ${st.latest}`}
          </button>
        </div>
      )}
      {admin && (
        <div className="row gap">
          {st.using === 'installed' && st.bundled && (
            <button type="button" className="btn claude-code-bundled" disabled={working} onClick={() => void use('bundled')}>
              Go back to {st.bundled} (came with Photon)
            </button>
          )}
          {installedNewer && st.bundled && (
            <button type="button" className="btn claude-code-installed" disabled={working} onClick={() => void use('installed')}>
              Use {st.installed} again
            </button>
          )}
          <a
            href="#"
            className="small"
            onClick={(e) => {
              e.preventDefault()
              setChecking(true)
              void api.checkClaudeCode().then(() => {
                setChecking(false)
                refresh()
              })
            }}
          >
            {checking ? 'Checking…' : 'Check for a newer Claude Code'}
          </a>
        </div>
      )}
      {admin && !st.canInstall && <p className="muted small">Installing a newer one needs npm: install Node.js from nodejs.org first.</p>}
      {output && (
        <pre ref={outRef} className="login-log">
          {output}
        </pre>
      )}
      {result?.ok && <p className="muted small engine-installed">Claude Code {result.version} installed. Chats use it from their next message.</p>}
      {result && !result.ok && <p className="danger-text small engine-error">{result.error}</p>}
    </div>
  )
}

export function ClaudePanel(props: { settings: AppSettings; onChange: (p: Partial<AppSettings>) => Promise<void> }) {
  const s = props.settings
  const admin = canManage(useWebUser())
  const can = useFeatures()
  const [models, setModels] = useState(() => claudeModelMenu([]))
  useEffect(() => {
    void api.listModels().then((m) => setModels(claudeModelMenu(m)))
  }, [])
  const [fallback, setFallback] = useState(s.claudeFallbackModel ?? '')
  const thinking = s.claudeThinking ?? 'adaptive'
  return (
    <>
      <h2>Claude</h2>
      <p className="muted">How Claude chats run: Claude Code itself, the model new chats start with, and how hard Claude thinks. Each chat can still change its model and effort from its model menu.</p>

      <fieldset className="settings-fieldset" disabled={!admin}>
        <div className="field">
          <label>Claude Code</label>
          <ClaudeCodeVersion admin={admin} onChange={props.onChange} />
          {admin && (
            <label className="row gap check">
              <input type="checkbox" checked={s.engineUpdates !== 'off'} onChange={(e) => void props.onChange({ engineUpdates: e.target.checked ? 'notify' : 'off' })} />
              <span>Look for newer versions of Claude Code, Gemini CLI and Codex</span>
            </label>
          )}
          <p className="muted small">Photon never updates Claude Code by itself. A newer one goes into Photon’s own folder, and a Photon update that brings a newer one takes over again.</p>
        </div>
      </fieldset>

      <div className="field">
        <label>Model for new Claude chats</label>
        <select className="select claude-default-model" value={s.defaultModel} onChange={(e) => void props.onChange({ defaultModel: e.target.value })}>
          {models.map((m) => (
            <option key={m.value} value={m.value}>
              {m.value ? m.displayName : 'Claude Code default'}
            </option>
          ))}
          {s.defaultModel && !models.some((m) => m.value === s.defaultModel) && <option value={s.defaultModel}>{s.defaultModel}</option>}
        </select>
        <p className="muted small">The list is the one Claude Code reports for your plan, so it grows when Claude Code knows a new model.</p>
      </div>

      <div className="field">
        <label>Effort</label>
        <select className="select claude-effort" value={s.effort} onChange={(e) => void props.onChange({ effort: e.target.value as AppSettings['effort'] })}>
          {EFFORT_CHOICES.map((e) => (
            <option key={e.value} value={e.value}>
              {e.label}
            </option>
          ))}
        </select>
        <p className="muted small">Higher effort thinks longer and uses your plan’s limits faster.</p>
      </div>

      <div className="field">
        <label>Thinking</label>
        <div className="segmented claude-thinking" role="radiogroup" aria-label="Thinking">
          {(
            [
              ['adaptive', 'On (Claude decides how much)'],
              ['off', 'Off']
            ] as const
          ).map(([v, label]) => (
            <button key={v} role="radio" aria-checked={thinking === v} className={'seg' + (thinking === v ? ' on' : '')} onClick={() => void props.onChange({ claudeThinking: v })}>
              {label}
            </button>
          ))}
        </div>
        <p className="muted small">Off gives quicker, shorter answers. Chats pick it up with their next message.</p>
      </div>

      {can.webSearch && (
        <div className="field">
          <label>Web search</label>
          <label className="row gap check">
            <input type="checkbox" className="claude-web-search" checked={s.webSearch !== false} onChange={(e) => void props.onChange({ webSearch: e.target.checked })} />
            <span>Let Claude search the web and read web pages</span>
          </label>
          <p className="muted small">Off: Claude answers from the chat, your files and its other tools only. The + menu in the reply box switches it too.</p>
        </div>
      )}

      <fieldset className="settings-fieldset" disabled={!admin}>
        <div className="field">
          <label>Fallback model</label>
          <input
            className="input mono claude-fallback"
            placeholder="None"
            list="claude-fallback-models"
            value={fallback}
            onChange={(e) => setFallback(e.target.value)}
            onBlur={() => fallback.trim() !== (s.claudeFallbackModel ?? '') && void props.onChange({ claudeFallbackModel: fallback.trim() })}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
          <datalist id="claude-fallback-models">
            {models
              .filter((m) => m.value)
              .map((m) => (
                <option key={m.value} value={m.value}>
                  {m.displayName}
                </option>
              ))}
          </datalist>
          <p className="muted small">Used while the chosen model is overloaded, for everyone on this Photon. For example: sonnet.</p>
        </div>
      </fieldset>
    </>
  )
}
