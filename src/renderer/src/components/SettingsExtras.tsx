import { useEffect, useState } from 'react'
import { BUILTIN_STYLES } from '../../../shared/styles'
import type { AppSettings, PlanUsage, ResponseStyle } from '../../../shared/types'
import { api } from '../api'
import { UsageIntro } from './Billing'
import { Icon } from './Icon'
import { DEFAULT_GEMINI_MODEL, DEFAULT_GROQ_MODEL, DEFAULT_SERVER_MODEL, VOICE_MODELS, VOICE_PROVIDERS, voiceProviderFor, type VoiceProvider, type VoiceStatus } from '../../../shared/voice'
import { useFeatures } from '../web/useFeatures'
import {
  DEFAULT_GEMINI_TTS_MODEL,
  GEMINI_VOICES,
  LOCAL_VOICES,
  PAUSES,
  REPLY_VOICES,
  SERVER_MALAYALAM_VOICES,
  SERVER_TAMIL_VOICES,
  SPEECH_LANGS,
  SERVER_VOICES,
  SPEEDS,
  pickDeviceVoice,
  replyVoiceFor,
  replyVoiceName,
  voiceChatSettings,
  voicesForLanguage,
  type PauseLength,
  type ReplyVoice,
  type TtsStatus,
  type VoiceChatSettings as VoiceChatSettingsT
} from '../../../shared/voiceChat'

type OnChange = (p: Partial<AppSettings>) => Promise<void>

const VOICE_LANGUAGES: [string, string][] = [
  ['auto', 'Detect it'],
  ['en', 'English'],
  ['ta', 'Tamil'],
  ['hi', 'Hindi'],
  ['te', 'Telugu'],
  ['kn', 'Kannada'],
  ['ml', 'Malayalam'],
  ['mr', 'Marathi'],
  ['bn', 'Bengali'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['ja', 'Japanese'],
  ['zh', 'Chinese']
]

/** Voice typing: which language you speak, who writes it out, and (admin, or the desktop app) the model and the cloud keys. */
export function VoiceSettings({ settings, onChange, admin }: { settings: AppSettings; onChange: OnChange; admin: boolean }) {
  const [status, setStatus] = useState<VoiceStatus | null>(null)
  const can = useFeatures()
  useEffect(() => {
    void api.voiceStatus().then(setStatus, () => {})
    return api.onVoiceStatus(setStatus)
  }, [settings.voiceModel])
  const state = !status
    ? ''
    : status.state === 'ready'
      ? 'Downloaded and ready.'
      : status.state === 'loading'
        ? `Downloading… ${status.progress !== undefined ? Math.round(status.progress * 100) + '%' : ''}`
        : status.state === 'error'
          ? status.error ?? 'Couldn’t load it.'
          : `Not downloaded yet (${status.size}). It downloads the first time anyone uses the mic.`
  const where = api.isWeb ? 'the Photon server' : 'this computer'
  // the services you may pick: Whisper always; a cloud one where it's allowed and has a key
  const offered = VOICE_PROVIDERS.filter(
    (p) =>
      p.value === 'local' ||
      (p.value === 'gemini' ? can.voiceGemini && status?.keys?.gemini : p.value === 'groq' ? can.voiceGroq && status?.keys?.groq : can.voiceServer && status?.keys?.server)
  )
  const picked = voiceProviderFor(settings.voiceProvider, can)
  const current = offered.find((p) => p.value === picked) ?? offered[0]
  return (
    <div className="field">
      <label>Voice typing</label>
      <p className="muted small">
        The mic button under the reply box writes out what you say, for you to check before sending. Replies have a Read aloud button that uses your
        device’s own voices.
      </p>
      {offered.length > 1 && (
        <div className="row gap">
          <span className="small">Written out by</span>
          <select className="select" value={current.value} onChange={(e) => void onChange({ voiceProvider: e.target.value as VoiceProvider })}>
            {offered.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <span className="muted small">
        {current.value === 'local'
          ? `Whisper on ${where} writes it out. The recording never leaves ${where}.`
          : `${current.hint} If it fails or the free limit is used up, Whisper on ${where} writes it out instead.`}
      </span>
      <div className="row gap">
        <span className="small">I speak</span>
        <select className="select" value={settings.voiceLanguage || 'auto'} onChange={(e) => void onChange({ voiceLanguage: e.target.value })}>
          {VOICE_LANGUAGES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      {admin && (
        <div className="row gap">
          <span className="small">Whisper model</span>
          <select className="select" value={settings.voiceModel ?? 'base'} onChange={(e) => void onChange({ voiceModel: e.target.value as AppSettings['voiceModel'] })}>
            {VOICE_MODELS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label} ({m.size})
              </option>
            ))}
          </select>
          {status && status.state !== 'ready' && status.state !== 'loading' && (
            <button className="btn small-btn" onClick={() => void api.prepareVoice().then(setStatus)}>
              Download now
            </button>
          )}
        </div>
      )}
      {admin && state && <span className="muted small">{state} Models come from Hugging Face (onnx-community) and are kept in Photon’s data folder.</span>}
      {admin && (
        <>
          <p className="muted small">
            Cloud speech services (optional). Add a key to let people pick Gemini or Groq, which handle mixed languages well. The key stays on {where} and
            is never sent to the app. Only recordings from people who pick that service go to it. Turn them on or off for each person or device under
            Features.
          </p>
          <VoiceKey provider="gemini" label="Gemini API key" hint="From Google AI Studio" has={!!status?.keys?.gemini} onStatus={setStatus} />
          <ModelField label="Gemini model" value={settings.voiceGeminiModel} placeholder={DEFAULT_GEMINI_MODEL} onSave={(v) => onChange({ voiceGeminiModel: v })} />
          <VoiceKey provider="groq" label="Groq API key" hint="From the Groq console" has={!!status?.keys?.groq} onStatus={setStatus} />
          <ModelField label="Groq model" value={settings.voiceGroqModel} placeholder={DEFAULT_GROQ_MODEL} onSave={(v) => onChange({ voiceGroqModel: v })} />
          <VoiceServerSettings settings={settings} onChange={onChange} has={!!status?.keys?.server} hasKey={!!status?.keys?.serverKey} onStatus={setStatus} />
        </>
      )}
    </div>
  )
}

/** Admin: our own Whisper server (say large-v3 on a computer with a graphics card), off until an address is set. */
function VoiceServerSettings({ settings, onChange, has, hasKey, onStatus }: { settings: AppSettings; onChange: OnChange; has: boolean; hasKey: boolean; onStatus: (s: VoiceStatus) => void }) {
  const [check, setCheck] = useState<{ ok: boolean; ms: number; error?: string } | 'checking' | null>(null)
  return (
    <>
      <p className="muted small">
        Our own Whisper server (optional). Point Photon at a computer running a bigger Whisper, like large-v3 on an NVIDIA graphics card, with an
        OpenAI-style endpoint (whisper.cpp’s server, speaches or faster-whisper-server). Only recordings from people who pick it go there, and Whisper
        here takes over if it’s down. Setup for Windows: tools/whisper-server in Photon’s repository.
      </p>
      <ModelField label="Server address" value={settings.voiceServerUrl} placeholder="http://inblrpc0025:8178" onSave={(v) => onChange({ voiceServerUrl: v }).then(() => api.voiceStatus().then(onStatus))} />
      <ModelField label="Server model" value={settings.voiceServerModel} placeholder={DEFAULT_SERVER_MODEL} onSave={(v) => onChange({ voiceServerModel: v })} />
      <VoiceKey provider="server" label="Server key" hint="Only if your server asks for one" has={hasKey} onStatus={onStatus} />
      {has && (
        <div className="row gap">
          <button className="btn small-btn" disabled={check === 'checking'} onClick={() => {
            setCheck('checking')
            void api.checkVoiceServer().then(setCheck, (e: unknown) => setCheck({ ok: false, ms: 0, error: e instanceof Error ? e.message : String(e) }))
          }}>
            Check the server
          </button>
          {check === 'checking' && <span className="muted small">Checking…</span>}
          {check && check !== 'checking' && (
            <span className={check.ok ? 'small' : 'small danger-text'}>{check.ok ? `It answered in ${(check.ms / 1000).toFixed(1)} s.` : check.error}</span>
          )}
        </div>
      )}
    </>
  )
}

/** An API key box that saves to the server and never shows the key again. */
function VoiceKey({ provider, label, hint, has, onStatus }: { provider: 'gemini' | 'groq' | 'server'; label: string; hint: string; has: boolean; onStatus: (s: VoiceStatus) => void }) {
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const run = (p: Promise<VoiceStatus>): void =>
    void p.then(
      (s) => {
        onStatus(s)
        setKey('')
        setError(null)
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e))
    )
  return (
    <div className="row gap">
      <span className="small">{label}</span>
      <input
        className="input"
        type="password"
        autoComplete="off"
        placeholder={has ? 'Saved (type a new one to replace it)' : hint}
        value={key}
        onChange={(e) => setKey(e.target.value)}
      />
      <button className="btn small-btn" disabled={!key.trim()} onClick={() => run(api.saveVoiceKey(provider, key))}>
        Save
      </button>
      {has && (
        <button className="btn small-btn" onClick={() => run(api.removeVoiceKey(provider))}>
          Remove
        </button>
      )}
      {error && <span className="small danger-text">{error}</span>}
    </div>
  )
}

/** A model name, saved when you leave the box (empty: the default). */
function ModelField({ label, value, placeholder, onSave }: { label: string; value?: string; placeholder: string; onSave: (v: string) => Promise<void> }) {
  const [v, setV] = useState(value ?? '')
  useEffect(() => setV(value ?? ''), [value])
  return (
    <div className="row gap">
      <span className="small">{label}</span>
      <input className="input" placeholder={placeholder} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== (value ?? '') && void onSave(v.trim())} />
    </div>
  )
}

/** Default style for new chats, plus your own styles. */
export function StylesEditor({ settings, onChange }: { settings: AppSettings; onChange: OnChange }) {
  const [editing, setEditing] = useState<ResponseStyle | null>(null)
  const custom = settings.customStyles
  const save = async (st: ResponseStyle): Promise<void> => {
    const exists = custom.some((c) => c.id === st.id)
    await onChange({ customStyles: exists ? custom.map((c) => (c.id === st.id ? st : c)) : [...custom, st] })
    setEditing(null)
  }
  return (
    <div className="field">
      <label>Response styles</label>
      <p className="muted small">How Claude writes its replies. Pick a style per chat from the pen button under the reply box.</p>
      <div className="row gap">
        <span className="small">Default for chats</span>
        <select className="select" value={settings.defaultStyle || 'default'} onChange={(e) => void onChange({ defaultStyle: e.target.value === 'default' ? '' : e.target.value })}>
          <option value="default">Normal (Claude Code)</option>
          {[...BUILTIN_STYLES, ...custom].map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      {custom.length > 0 && (
        <ul className="style-list">
          {custom.map((s) => (
            <li key={s.id}>
              <span className="grow">
                <b>{s.name}</b> <span className="muted small">{s.description}</span>
              </span>
              <button className="icon-btn" title="Edit" onClick={() => setEditing(s)}>
                <Icon name="edit" size={14} />
              </button>
              <button
                className="icon-btn"
                title="Delete"
                onClick={() =>
                  confirm(`Delete the style "${s.name}"?`) &&
                  void onChange({ customStyles: custom.filter((c) => c.id !== s.id), defaultStyle: settings.defaultStyle === s.id ? '' : settings.defaultStyle })
                }
              >
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <div className="style-form">
          <input className="input" placeholder="Name, e.g. “Bullet points”" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
          <input
            className="input"
            placeholder="Short description (optional)"
            value={editing.description}
            onChange={(e) => setEditing({ ...editing, description: e.target.value })}
          />
          <textarea
            className="input"
            rows={4}
            placeholder="How should Claude write? e.g. “Answer in bullet points, no more than 5, plain words.”"
            value={editing.prompt}
            onChange={(e) => setEditing({ ...editing, prompt: e.target.value })}
          />
          <div className="row gap end">
            <button className="btn ghost" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button className="btn primary" disabled={!editing.name.trim() || !editing.prompt.trim()} onClick={() => void save({ ...editing, name: editing.name.trim(), prompt: editing.prompt.trim() })}>
              Save style
            </button>
          </div>
        </div>
      ) : (
        <button className="btn" onClick={() => setEditing({ id: 'custom-' + Date.now().toString(36), name: '', description: '', prompt: '' })}>
          <Icon name="plus" size={14} /> New style
        </button>
      )}
    </div>
  )
}

const SHORTCUTS = [
  { value: 'CommandOrControl+Alt+Space', label: 'Ctrl+Alt+Space' },
  { value: 'CommandOrControl+Shift+Space', label: 'Ctrl+Shift+Space' },
  { value: 'CommandOrControl+Alt+C', label: 'Ctrl+Alt+C' },
  { value: 'CommandOrControl+Shift+L', label: 'Ctrl+Shift+L' },
  { value: '', label: 'Off' }
]

/** The global shortcut that brings Photon forward with a new chat. */
export function ShortcutField({ settings, onChange }: { settings: AppSettings; onChange: OnChange }) {
  const [status, setStatus] = useState<{ accelerator: string; ok: boolean } | null>(null)
  useEffect(() => {
    void api.shortcutStatus().then(setStatus)
  }, [settings.quickShortcut])
  return (
    <div className="field">
      <label>Quick open shortcut</label>
      <p className="muted small">Works from any app: brings Photon to the front with a new chat.</p>
      <select className="select" value={settings.quickShortcut} onChange={(e) => void onChange({ quickShortcut: e.target.value })}>
        {SHORTCUTS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      {status && status.accelerator && !status.ok && <div className="notice small">Another app is already using this shortcut. Pick a different one.</div>}
    </div>
  )
}

function until(iso: string | null): string {
  if (!iso) return ''
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ''
  const mins = Math.max(0, Math.round((t - Date.now()) / 60000))
  const rel = mins < 60 ? `${mins} min` : mins < 48 * 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${Math.round(mins / 1440)} days`
  const abs = new Date(t).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
  return `Resets in ${rel} (${abs})`
}

/** Your plan's usage limits, like the Claude app's Usage page. */
export function UsagePanel({ consoleKey = false }: { consoleKey?: boolean }) {
  const [usage, setUsage] = useState<PlanUsage | null>(null)
  const [loading, setLoading] = useState(false)
  const load = async (): Promise<void> => {
    setLoading(true)
    setUsage(await api.usage())
    setLoading(false)
  }
  useEffect(() => {
    void load()
  }, [])
  return (
    <div className="usage">
      <div className="row gap">
        <p className="muted small grow">
          <UsageIntro subscription={usage?.subscription} consoleKey={consoleKey} />
        </p>
        <button className="btn ghost" disabled={loading} onClick={() => void load()}>
          {loading ? 'Checking…' : 'Refresh'}
        </button>
      </div>
      {!usage && <div className="muted small">Checking your usage…</div>}
      {usage && !usage.available && (
        <div className="notice small">{usage.error ? `Couldn’t read usage: ${usage.error}` : 'Usage limits aren’t available for this sign-in.'}</div>
      )}
      {usage?.windows.map((w) => {
        const pct = Math.max(0, Math.min(100, w.utilization ?? 0))
        return (
          <div key={w.key} className="usage-row">
            <div className="row">
              <span className="grow">{w.label}</span>
              <span className={'small' + (pct >= 90 ? ' danger-text' : pct >= 70 ? ' warn-text' : ' muted')}>{w.utilization === null ? '—' : `${Math.round(pct)}% used`}</span>
            </div>
            <div className="usage-bar">
              <span className={pct >= 90 ? 'danger' : pct >= 70 ? 'warn' : ''} style={{ width: `${pct}%` }} />
            </div>
            <div className="muted small">{until(w.resetsAt)}</div>
          </div>
        )
      })}
      {usage?.extra && (
        <div className="usage-row">
          <div className="row">
            <span className="grow">Extra usage</span>
            <span className="muted small">{usage.extra.enabled ? 'On' : 'Off'}</span>
          </div>
          {usage.extra.enabled && usage.extra.limit !== null && (
            <div className="muted small">
              {usage.extra.used ?? 0} of {usage.extra.limit} {usage.extra.currency ?? ''} used this month
            </div>
          )}
        </div>
      )}
      {usage && <div className="muted small">Updated {new Date(usage.fetchedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</div>}
    </div>
  )
}

const SAMPLE = 'Hi! This is how I’ll sound when I read replies in voice chat.'

/** Admin: our own speech server (natural English, Tamil and Malayalam voices on a GPU computer), off until an address is set. */
function SpeechServerSettings({ settings, onChange, has, onStatus }: { settings: AppSettings; onChange: OnChange; has: boolean; onStatus: (s: TtsStatus) => void }) {
  const [check, setCheck] = useState<{ ok: boolean; ms: number; tamil?: boolean; malayalam?: boolean; error?: string } | 'checking' | null>(null)
  return (
    <>
      <p className="muted small">
        Our own speech server (optional). Point Photon at a computer that reads text in natural voices, like Kokoro (English) and Indic Parler (Tamil, Malayalam)
        on an NVIDIA graphics card, with an OpenAI-style endpoint. Only replies of people who pick it go there, and their device’s voice takes over if
        it’s down. Setup for Windows: tools/speech-server in Photon’s repository.
      </p>
      <ModelField label="Speech server address" value={settings.ttsServerUrl} placeholder="http://inblrpc0025:8179" onSave={(v) => onChange({ ttsServerUrl: v }).then(() => api.ttsStatus().then(onStatus))} />
      {has && (
        <div className="row gap">
          <button
            className="btn small-btn"
            disabled={check === 'checking'}
            onClick={() => {
              setCheck('checking')
              void api.checkSpeechServer().then(setCheck, (e: unknown) => setCheck({ ok: false, ms: 0, error: e instanceof Error ? e.message : String(e) }))
            }}
          >
            Check the speech server
          </button>
          {check === 'checking' && <span className="muted small">Checking…</span>}
          {check && check !== 'checking' && (
            <span className={check.ok ? 'small' : 'small danger-text'}>
              {check.ok
                ? `It spoke in ${(check.ms / 1000).toFixed(1)} s. Tamil and Malayalam: ${check.tamil ? (check.malayalam === false ? 'Tamil only (update the server for Malayalam)' : 'yes') : 'no (English only)'}.`
                : check.error}
            </span>
          )}
        </div>
      )}
    </>
  )
}

/**
 * Voice chat: on or off for you, who reads the replies and in which voice, how fast, how long a pause
 * ends your turn, and whether talking interrupts. An admin also picks Gemini's speech model.
 */
export function VoiceChatSettings({ settings, onChange, admin }: { settings: AppSettings; onChange: OnChange; admin: boolean }) {
  const can = useFeatures()
  const vc = voiceChatSettings(settings.voiceChat)
  const set = (p: Partial<VoiceChatSettingsT>): void => void onChange({ voiceChat: { ...vc, ...p } })
  const [keys, setKeys] = useState<{ gemini?: boolean }>({})
  const [tts, setTts] = useState<TtsStatus | null>(null)
  const [deviceVoices, setDeviceVoices] = useState<SpeechSynthesisVoice[]>([])
  const [trying, setTrying] = useState(false)
  const [tryNote, setTryNote] = useState<string | null>(null)
  useEffect(() => {
    void api.voiceStatus().then((s) => setKeys(s.keys ?? {}), () => {})
    void api.ttsStatus().then(setTts, () => {})
    const off = api.onTtsStatus(setTts)
    const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null
    const load = (): void => setDeviceVoices(synth?.getVoices() ?? [])
    load()
    synth?.addEventListener('voiceschanged', load)
    return () => {
      off()
      synth?.removeEventListener('voiceschanged', load)
    }
  }, [])
  const offered = REPLY_VOICES.filter(
    (r) => (r.value !== 'gemini' || (can.voiceChatGemini && keys.gemini)) && (r.value !== 'server' || (can.voiceChatServer && tts?.server))
  )
  const reply = replyVoiceFor(vc.reply, can, !!keys.gemini, !!tts?.server)
  /** a voice reads some replies: the main one, or one picked for a language */
  const uses = (r: ReplyVoice): boolean => reply === r || (!!can.voiceChatByLanguage && offered.some((o) => o.value === r) && Object.values(vc.byLanguage).includes(r))
  const where = api.isWeb ? 'the Photon server' : 'this computer'
  const localState = !tts
    ? ''
    : tts.local === 'ready'
      ? 'Downloaded and ready.'
      : tts.local === 'loading'
        ? `Downloading… ${tts.progress !== undefined ? Math.round(tts.progress * 100) + '%' : ''}`
        : tts.local === 'error'
          ? (tts.error ?? 'Couldn’t load it.')
          : `Not downloaded yet (a few hundred MB). It downloads to ${where} the first time it reads a reply.`
  const lang = settings.voiceLanguage && settings.voiceLanguage !== 'auto' ? settings.voiceLanguage : navigator.language
  const listed = deviceVoices.filter((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()))
  const voicesShown = listed.length ? listed : deviceVoices

  const tryIt = async (): Promise<void> => {
    setTrying(true)
    setTryNote(null)
    try {
      if (reply === 'device') {
        const synth = window.speechSynthesis
        synth.cancel()
        const u = new SpeechSynthesisUtterance(SAMPLE)
        const v = pickDeviceVoice(synth.getVoices(), lang, vc.deviceVoice)
        if (v) u.voice = v
        u.rate = vc.speed
        u.onend = u.onerror = () => setTrying(false)
        synth.speak(u)
        return
      }
      const names = replyVoiceName(reply, vc)
      const r = await api.speak(SAMPLE, reply, names.voice, vc.speed, names.tamilVoice, names.malayalamVoice)
      if (r.note) setTryNote(r.note)
      if (!r.audio) return setTrying(false)
      const a = new Audio(`data:${r.mime};base64,${r.audio}`)
      a.onended = a.onerror = () => setTrying(false)
      await a.play()
    } catch (e) {
      setTryNote(e instanceof Error ? e.message : String(e))
      setTrying(false)
    }
  }

  return (
    <div className="field">
      <label>Voice chat</label>
      <label className="toggle">
        <input type="checkbox" checked={vc.on} onChange={(e) => set({ on: e.target.checked })} />
        <span>
          <b>Talk with Claude</b>
          <span className="muted small">
            Adds a voice button beside the reply box. Talk, pause, and the reply is read aloud; talk again any time. On a phone it fills the screen. What
            you say is written out the same way as voice typing.
          </span>
        </span>
      </label>
      <div className="row gap">
        <span className="small">Replies read by</span>
        <select className="select" value={reply} onChange={(e) => set({ reply: e.target.value as ReplyVoice })}>
          {offered.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      <span className="muted small">{REPLY_VOICES.find((r) => r.value === reply)?.hint}</span>
      {reply === 'device' && voicesShown.length > 0 && (
        <div className="row gap">
          <span className="small">Voice</span>
          <select className="select" value={vc.deviceVoice} onChange={(e) => set({ deviceVoice: e.target.value })}>
            <option value="">The best one for my language</option>
            {voicesShown.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name} ({v.lang})
              </option>
            ))}
          </select>
        </div>
      )}
      {uses('local') && (
        <>
          <div className="row gap">
            <span className="small">Voice</span>
            <select className="select" value={vc.localVoice} onChange={(e) => set({ localVoice: e.target.value })}>
              {LOCAL_VOICES.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
            {tts && tts.local !== 'ready' && tts.local !== 'loading' && (
              <button className="btn small-btn" onClick={() => void api.prepareTts().then(setTts)}>
                Download now
              </button>
            )}
          </div>
          {localState && <span className="muted small">{localState} English only. Replies never leave {where}.</span>}
        </>
      )}
      {uses('gemini') && (
        <>
          <div className="row gap">
            <span className="small">Voice</span>
            <select className="select" value={vc.geminiVoice} onChange={(e) => set({ geminiVoice: e.target.value })}>
              {GEMINI_VOICES.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <span className="muted small">Each reply’s text goes to Google to be read. If Gemini can’t, your device’s voice reads it.</span>
        </>
      )}
      {uses('server') && (
        <>
          <div className="row gap">
            <span className="small">English voice</span>
            <select className="select" value={vc.serverVoice} onChange={(e) => set({ serverVoice: e.target.value })}>
              {SERVER_VOICES.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <div className="row gap">
            <span className="small">Tamil voice</span>
            <select className="select" value={vc.serverTamilVoice} onChange={(e) => set({ serverTamilVoice: e.target.value })}>
              {SERVER_TAMIL_VOICES.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <div className="row gap">
            <span className="small">Malayalam voice</span>
            <select className="select" value={vc.serverMalayalamVoice} onChange={(e) => set({ serverMalayalamVoice: e.target.value })}>
              {SERVER_MALAYALAM_VOICES.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <span className="muted small">
            Each sentence is read by the voice for its script, so mixed Tamil, Malayalam and English replies work. If the server can’t, your device’s voice
            reads it.
          </span>
        </>
      )}
      {can.voiceChatByLanguage && (
        <>
          <span className="small">Voice for each language</span>
          {SPEECH_LANGS.map(({ value: l, label }) => (
            <div className="row gap" key={l}>
              <span className="small">{label}</span>
              <select
                className="select"
                value={vc.byLanguage[l] && offered.some((r) => r.value === vc.byLanguage[l]) ? vc.byLanguage[l] : ''}
                onChange={(e) => {
                  const by = { ...vc.byLanguage }
                  if (e.target.value) by[l] = e.target.value as ReplyVoice
                  else delete by[l]
                  set({ byLanguage: by })
                }}
              >
                <option value="">The same as above</option>
                {offered
                  .filter((r) => voicesForLanguage(l).includes(r.value))
                  .map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
              </select>
            </div>
          ))}
          <span className="muted small">
            Optional: a reply’s English, Tamil and Malayalam sentences can each go to the voice made for that language, like Indic Parler on our speech
            server for Malayalam. Each one uses its own voice settings above.
          </span>
        </>
      )}
      <div className="row gap">
        <span className="small">Speed</span>
        <select className="select" value={String(vc.speed)} onChange={(e) => set({ speed: Number(e.target.value) })}>
          {SPEEDS.map((v) => (
            <option key={v.value} value={String(v.value)}>
              {v.label}
            </option>
          ))}
        </select>
        <button className="btn small-btn" disabled={trying} onClick={() => void tryIt()}>
          <Icon name="volume" size={14} /> {trying ? 'Playing…' : 'Try the voice'}
        </button>
      </div>
      {tryNote && <span className="muted small">{tryNote}</span>}
      <span className="muted small">This voice also reads a reply when you press its Read aloud button.</span>
      {vc.on && (
        <>
          <div className="row gap">
            <span className="small">I’m done talking after a pause of</span>
            <select className="select" value={vc.pause} onChange={(e) => set({ pause: e.target.value as PauseLength })}>
              {PAUSES.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <label className="toggle">
            <input type="checkbox" checked={vc.bargeIn} onChange={(e) => set({ bargeIn: e.target.checked })} />
            <span>
              <b>Interrupt by talking</b>
              <span className="muted small">
                Talk over a reply to stop it. Works best with headphones; switch it off if the reply keeps stopping itself on loudspeaker (you can
                still tap to stop it).
              </span>
            </span>
          </label>
        </>
      )}
      {admin && (
        <>
          <ModelField label="Gemini speech model" value={settings.ttsGeminiModel} placeholder={DEFAULT_GEMINI_TTS_MODEL} onSave={(v) => onChange({ ttsGeminiModel: v })} />
          <SpeechServerSettings settings={settings} onChange={onChange} has={!!tts?.server} onStatus={setTts} />
        </>
      )}
    </div>
  )
}
