// Settings → Gemini CLI and Settings → Codex: installing each one (at the version Photon was tested
// with, with a one-click update when a newer one is out), its keys, its sign-in, and its model for new
// chats. Keys go straight to the main process (encrypted vault) and only their names come back.
import { useEffect, useRef, useState } from 'react'
import { CLI_DEFAULT_MODELS, CLI_ENGINES, compareVersions, type CliEngineId, type CliEngineStatus } from '../../../shared/cliEngines'
import { engineSetUp } from '../engines'
import { ENGINES } from '../../../shared/deepseek'
import type { AppSettings } from '../../../shared/types'
import { api } from '../api'
import { Icon } from './Icon'

const VIA: Record<NonNullable<CliEngineStatus['via']>, string> = {
  app: 'installed by Photon',
  path: 'the command on your PATH',
  custom: 'your own command',
  env: 'a test stand-in'
}

/** Whether it's here, which version, and the buttons that install or update it. */
export function CliEngineInstall({ engine, onChanged }: { engine: CliEngineId; onChanged?: () => void }) {
  const info = CLI_ENGINES[engine]
  const [st, setSt] = useState<CliEngineStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [output, setOutput] = useState('')
  const [result, setResult] = useState<{ ok: boolean; error?: string; version?: string } | null>(null)
  const refresh = (): void => void api.engineStatus(engine).then(setSt)
  const outRef = useRef<HTMLPreElement>(null)
  useEffect(refresh, [engine])
  useEffect(
    () =>
      api.onEngineInstall((e) => {
        if (e.engine !== engine) return
        if (e.type === 'output') setOutput((o) => (o + (e.text ?? '')).slice(-6000))
        else {
          setBusy(false)
          setResult({ ok: !!e.ok, error: e.error, version: e.version })
          refresh()
          onChanged?.()
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine]
  )
  useEffect(() => {
    if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight
  }, [output])
  if (!st) return null
  const install = (version?: string): void => {
    setBusy(true)
    setResult(null)
    setOutput('')
    void api.installEngine(engine, version)
  }
  const working = busy || st.installing
  const older = st.via === 'app' && st.version && compareVersions(st.version, st.pinned) < 0
  return (
    <div className="engine-install" data-engine={engine}>
      {st.found ? (
        <p className="muted small engine-found">
          <Icon name="check" size={14} /> {info.label}
          {st.version ? ` ${st.version}` : ''} is ready ({VIA[st.via ?? 'app']}).
          {st.via === 'app' && st.version === st.pinned ? ' This is the version Photon was tested with.' : ''}
        </p>
      ) : (
        <p className="muted small">
          {info.label} isn’t on this computer yet. Photon installs version {st.pinned}, the one it was tested with, from npm into its own folder and runs it
          on its own Node. Nothing is installed system-wide.
          {!st.canInstall && ' It needs npm: install Node.js from nodejs.org first.'}
        </p>
      )}
      {st.updateAvailable && st.latest && (
        <div className="engine-update" role="status">
          <span className="grow">
            {info.label} {st.latest} is out. Photon was tested with {st.pinned}; newer versions usually work, and you can go back any time.
          </span>
          <button type="button" className="btn small primary engine-update-btn" disabled={working} onClick={() => install(st.latest)}>
            Update to {st.latest}
          </button>
        </div>
      )}
      <div className="row gap">
        {(!st.found || st.via !== 'app') && (
          <button type="button" className={'btn engine-install-btn' + (st.found ? '' : ' primary')} disabled={working || !st.canInstall} onClick={() => install()}>
            {working ? 'Installing…' : st.found ? `Install ${info.label} ${st.pinned} into Photon` : `Install ${info.label}`}
          </button>
        )}
        {st.via === 'app' && st.version !== st.pinned && (
          <button type="button" className="btn engine-pinned-btn" disabled={working} onClick={() => install()}>
            {working ? 'Installing…' : older ? `Update to ${st.pinned}` : `Go back to ${st.pinned} (tested)`}
          </button>
        )}
      </div>
      {output && (
        <pre ref={outRef} className="login-log">
          {output}
        </pre>
      )}
      {result?.ok && <p className="muted small engine-installed">{info.label} {result.version} installed. Chats on it use it from their next message.</p>}
      {result && !result.ok && <p className="danger-text small engine-error">{result.error}</p>}
    </div>
  )
}

function EngineKeys({ engine, onAuthChanged }: { engine: CliEngineId; onAuthChanged: () => Promise<void> }) {
  const info = CLI_ENGINES[engine]
  const [st, setSt] = useState<CliEngineStatus | null>(null)
  const [env, setEnv] = useState(info.keys[0].env)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [signIn, setSignIn] = useState<'' | 'busy' | 'done'>('')
  const refresh = (): void => void api.engineStatus(engine).then(setSt)
  useEffect(refresh, [engine])
  if (!st) return null
  const key = info.keys.find((k) => k.env === env) ?? info.keys[0]
  const save = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const r = await api.saveEngineKey(engine, env, draft)
      if (r.ok) {
        setDraft('')
        refresh()
        await onAuthChanged()
      } else setError(r.error ?? 'Couldn’t save it.')
    } finally {
      setBusy(false)
    }
  }
  const chatgpt = async (): Promise<void> => {
    setSignIn('busy')
    setError('')
    const r = await api.signInEngine(engine)
    setSignIn(r.ok ? 'done' : '')
    if (!r.ok) setError(r.error ?? 'Codex couldn’t sign in.')
    refresh()
  }
  return (
    <div className="engine-keys">
      {st.signedIn && (
        <p className="muted small engine-signed-in">
          <Icon name="check" size={14} /> {engine === 'codex' ? 'Codex is signed in to ChatGPT on this computer.' : 'Gemini CLI has a Google sign-in on this computer.'}
        </p>
      )}
      {engine === 'codex' && !api.isWeb && (
        <div className="row gap">
          <button type="button" className="btn engine-signin" disabled={signIn === 'busy' || !st.found} onClick={() => void chatgpt()}>
            {signIn === 'busy' ? 'Finish signing in in your browser…' : st.signedIn ? 'Sign in with ChatGPT again' : 'Sign in with ChatGPT'}
          </button>
          {signIn === 'done' && <span className="muted small">Signed in.</span>}
        </div>
      )}
      {st.keys.length > 0 && (
        <ul className="opencode-key-list">
          {st.keys.map((k) => (
            <li key={k} className="row gap engine-key">
              <span className="grow">
                {info.keys.find((x) => x.env === k)?.name ?? k} <span className="muted small mono">{k}</span>
              </span>
              <button
                type="button"
                className="btn small danger"
                onClick={async () => {
                  await api.removeEngineKey(engine, k)
                  refresh()
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="engine-key-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (draft.trim() && !busy) void save()
        }}
      >
        <div className="row gap">
          {info.keys.length > 1 && (
            <select className="select" value={env} onChange={(e) => setEnv(e.target.value)}>
              {info.keys.map((k) => (
                <option key={k.env} value={k.env}>
                  {k.name}
                </option>
              ))}
            </select>
          )}
          <input
            className="input grow mono engine-key-input"
            type="password"
            placeholder={`Paste your ${key.name}`}
            autoComplete="off"
            spellCheck={false}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" className="btn" disabled={!draft.trim() || busy}>
            Save key
          </button>
        </div>
      </form>
      <p className="muted small">
        Get one at{' '}
        <a href="#" onClick={(e) => (e.preventDefault(), void api.openExternal(key.url))}>
          {key.url.replace(/^https:\/\//, '').replace(/\/.*$/, '')}
        </a>
        . {info.label} gets it as <code>{key.env}</code>. {info.loginHint}
      </p>
      {error && <p className="danger-text small engine-key-error">{error}</p>}
    </div>
  )
}

export function CliEnginePanel(props: { engine: CliEngineId; settings: AppSettings; onChange: (p: Partial<AppSettings>) => Promise<void>; onAuthChanged: () => Promise<void> }) {
  const { engine } = props
  const s = props.settings
  const info = CLI_ENGINES[engine]
  const modelKey = engine === 'gemini' ? 'geminiModel' : 'codexModel'
  const commandKey = engine === 'gemini' ? 'geminiCommand' : 'codexCommand'
  const [models, setModels] = useState(CLI_DEFAULT_MODELS)
  const [command, setCommand] = useState(s[commandKey] ?? '')
  const [installKey, setInstallKey] = useState(0)
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    setCommand(s[commandKey] ?? '')
    void api.engineModels(engine).then((m) => setModels(m.length ? [CLI_DEFAULT_MODELS[0], ...m] : CLI_DEFAULT_MODELS))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine])
  const link = (url: string, text: string) => (
    <a href="#" onClick={(e) => (e.preventDefault(), void api.openExternal(url))}>
      {text}
    </a>
  )
  const model = s[modelKey] ?? ''
  return (
    <>
      <h2>{info.label}</h2>
      <p className="muted">
        {engine === 'gemini' ? (
          <>
            Run chats on Google’s {link(info.homepage, 'Gemini CLI')} instead of Claude Code, with Gemini models and your Gemini API key (or Vertex AI, or a business Google
            sign-in made in a terminal).
          </>
        ) : (
          <>
            Run chats on OpenAI’s {link(info.homepage, 'Codex')} instead of Claude Code, with your ChatGPT plan or an OpenAI API key.
          </>
        )}{' '}
        Each chat can switch harness from its model menu, and your earlier messages go along. Your connectors, project instructions and skills go along too.
      </p>

      <div className="field">
        <label>{info.label}</label>
        <CliEngineInstall key={installKey} engine={engine} />
      </div>

      <div className="field">
        <label>Updates</label>
        <label className="row gap check">
          <input
            type="checkbox"
            className="engine-updates"
            checked={s.engineUpdates !== 'off'}
            onChange={(e) => void props.onChange({ engineUpdates: e.target.checked ? 'notify' : 'off' }).then(() => setInstallKey((k) => k + 1))}
          />
          <span>Tell me when a newer version of Gemini CLI or Codex is out</span>
        </label>
        <p className="muted small">
          Photon installs the versions it was tested with and never updates them by itself. With this on, it looks on npm now and then and offers the newer version
          here, with one click to update and one to go back.{' '}
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault()
              setChecking(true)
              void api.checkEngineUpdates().then(() => {
                setChecking(false)
                setInstallKey((k) => k + 1)
              })
            }}
          >
            {checking ? 'Checking…' : 'Check now'}
          </a>
        </p>
      </div>

      <div className="field">
        <label>{engine === 'codex' ? 'Sign-in and keys' : 'Keys'}</label>
        <p className="muted small">Keys are stored encrypted on this machine, never in exports or backups, and handed to {info.label} when a chat starts.</p>
        <EngineKeys engine={engine} onAuthChanged={props.onAuthChanged} />
      </div>

      <div className="field">
        <label>Model for new {info.label} chats</label>
        <select className="select engine-model" value={model} onChange={(e) => void props.onChange({ [modelKey]: e.target.value } as Partial<AppSettings>)}>
          {!models.some((m) => m.value === model) && <option value={model}>{model}</option>}
          {models.map((m) => (
            <option key={m.value} value={m.value}>
              {m.displayName}
            </option>
          ))}
        </select>
        <p className="muted small">The list fills in once a {info.label} chat has started.</p>
      </div>

      <div className="field">
        <label>New chats use</label>
        <div className="segmented engine-default" role="radiogroup" aria-label="New chats use">
          {ENGINES.filter((e) => engineSetUp(e.value, s) || s.defaultEngine === e.value).map((e) => (
            <button
              key={e.value}
              role="radio"
              aria-checked={s.defaultEngine === e.value}
              className={'seg' + (s.defaultEngine === e.value ? ' on' : '')}
              data-engine={e.value}
              onClick={() => void props.onChange({ defaultEngine: e.value })}
            >
              {e.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <label>How Photon starts {info.label}</label>
        <input
          className="input mono"
          placeholder="Automatic"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onBlur={() => {
            if (command.trim() !== (s[commandKey] ?? '')) void props.onChange({ [commandKey]: command.trim() } as Partial<AppSettings>).then(() => setInstallKey((k) => k + 1))
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <p className="muted small">
          Leave empty to find it: Photon’s own install, then <code>{info.commands[0].cmd}</code> on your PATH. Or give a command, or the path to its{' '}
          <code>{info.entry}</code>.{' '}
          {engine === 'gemini'
            ? '“Ask permissions” asks before edits and commands; “Auto-accept edits” lets edits through; Plan mode is read-only; Full access is Gemini CLI’s YOLO mode.'
            : '“Ask permissions” is Codex’s read-only mode (it asks before edits); “Auto-accept edits” lets it change the workspace; Auto is its auto review; Full access gives it the whole computer and the internet.'}
        </p>
      </div>

      <p className="muted small engine-credit">
        {info.label} is released under the Apache License 2.0. Photon runs it unmodified; it isn’t made by, or affiliated with,{' '}
        {engine === 'gemini' ? 'Google' : 'OpenAI'}.
      </p>
    </>
  )
}
