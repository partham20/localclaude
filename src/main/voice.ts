// Voice typing: speech to text. By default Whisper runs on this computer (or the home server): the model
// is downloaded once from Hugging Face on first use and kept in Photon's data folder. Where the admin
// has added a key and allowed it, Gemini or Groq can write it out instead; only then does the recording
// leave this computer, and if the service fails (free limit used up, key rejected, offline) Whisper here
// takes over. The admin can also point Photon at their own Whisper server (say large-v3 on a computer with
// a graphics card): the recording goes to that computer only, and Whisper here takes over if it's down. The app records the microphone and sends 16 kHz mono audio; only text comes back.
import { mkdirSync } from 'node:fs'
import { log } from './log'
import type { Transcript, VoiceModel, VoiceProvider, VoiceStatus } from '../shared/voice'
import { VOICE_MODELS, MAX_VOICE_SECONDS, VOICE_RATE, DEFAULT_GEMINI_MODEL, DEFAULT_GROQ_MODEL, DEFAULT_SERVER_MODEL, voiceServerUrl } from '../shared/voice'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Asr = (audio: Float32Array, opts: Record<string, unknown>) => Promise<any>

/** Decode what the app sent: little-endian 16-bit PCM, base64, 16 kHz mono. */
export function pcmFromBase64(b64: string): Float32Array {
  const buf = Buffer.from(b64, 'base64')
  const n = Math.floor(buf.length / 2)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(i * 2) / 32768
  return out
}

/** Whisper's language code for a setting like 'en' or 'auto' (undefined: let Whisper detect it). */
export function whisperLanguage(lang: string | undefined): string | undefined {
  const l = (lang ?? '').trim().toLowerCase()
  return !l || l === 'auto' ? undefined : l.split(/[-_]/)[0]
}

/** Download (first time, from Hugging Face) and load a quantized Whisper model on the CPU. */
async function loadWhisper(model: VoiceModel, onProgress: (file: string, loaded: number, total: number) => void, cacheDir: string): Promise<Asr> {
  mkdirSync(cacheDir, { recursive: true })
  const { pipeline, env } = await import('@huggingface/transformers')
  env.cacheDir = cacheDir
  env.allowLocalModels = false
  return (await pipeline('automatic-speech-recognition', `onnx-community/whisper-${model}`, {
    dtype: 'q8',
    device: 'cpu',
    progress_callback: (e: { status?: string; file?: string; loaded?: number; total?: number }) => {
      if (e.status === 'progress' && e.file) onProgress(e.file, e.loaded ?? 0, e.total ?? 0)
    }
  })) as unknown as Asr
}

export class Voice {
  private loaded: { model: VoiceModel; asr: Asr } | null = null
  private loading: Promise<Asr> | null = null
  private loadingModel: VoiceModel | null = null
  private progress: Record<string, { loaded: number; total: number }> = {}
  private error: string | undefined
  /** one transcription at a time, so a few people talking at once don't swamp the computer */
  private chain: Promise<unknown> = Promise.resolve()

  constructor(
    private o: {
      cacheDir: string
      model: () => VoiceModel
      onStatus?: (s: VoiceStatus) => void
      /** the admin's key for a cloud speech service, if any */
      keys?: (provider: 'gemini' | 'groq') => string | undefined
      /** the admin's choice of cloud models (empty for the defaults) */
      models?: () => { gemini?: string; groq?: string }
      /** the admin's own Whisper server: its address, model name and key (key optional) */
      server?: () => { url?: string; model?: string; key?: string }
      /** tests: stands in for the network */
      fetch?: typeof fetch
      /** tests: stands in for downloading and loading Whisper */
      loader?: (model: VoiceModel, onProgress: (file: string, loaded: number, total: number) => void, cacheDir: string) => Promise<Asr>
    }
  ) {}

  status(): VoiceStatus {
    const model = this.o.model()
    const parts = Object.values(this.progress)
    const total = parts.reduce((a, p) => a + p.total, 0)
    const done = parts.reduce((a, p) => a + p.loaded, 0)
    return {
      model,
      size: VOICE_MODELS.find((m) => m.value === model)?.size ?? '',
      state: this.loaded?.model === model ? 'ready' : this.loading ? 'loading' : this.error ? 'error' : 'not-downloaded',
      progress: this.loading && total ? Math.min(1, done / total) : undefined,
      error: this.loading ? undefined : this.error,
      keys: { gemini: !!this.o.keys?.('gemini'), groq: !!this.o.keys?.('groq'), server: !!voiceServerUrl(this.o.server?.()?.url), serverKey: !!this.o.server?.()?.key }
    }
  }

  /** Download (first time) and load the model, if it isn't already. */
  prepare(): Promise<VoiceStatus> {
    return this.load().then(
      () => this.status(),
      () => this.status()
    )
  }

  private load(): Promise<Asr> {
    const model = this.o.model()
    if (this.loaded?.model === model) return Promise.resolve(this.loaded.asr)
    if (this.loading && this.loadingModel === model) return this.loading
    this.loadingModel = model
    this.progress = {}
    this.error = undefined
    let last = 0
    const onProgress = (file: string, loaded: number, total: number): void => {
      this.progress[file] = { loaded, total }
      const now = Date.now()
      if (now - last > 500) {
        last = now
        this.o.onStatus?.(this.status())
      }
    }
    const p = (async (): Promise<Asr> => {
      const asr = await (this.o.loader ?? loadWhisper)(model, onProgress, this.o.cacheDir)
      this.loaded = { model, asr }
      log('info', `[voice] Whisper ${model} ready`)
      return asr
    })()
    this.loading = p
    this.o.onStatus?.(this.status())
    p.then(
      () => {
        if (this.loading === p) this.loading = null
        this.o.onStatus?.(this.status())
      },
      (e: unknown) => {
        if (this.loading === p) this.loading = null
        this.error = `Couldn’t download or load the speech model: ${e instanceof Error ? e.message : String(e)}`
        log('warn', `[voice] ${this.error}`)
        this.o.onStatus?.(this.status())
      }
    )
    return p
  }

  /**
   * Speech to text. `pcm`: base64 16-bit 16 kHz mono, as the app records it. `provider`: who writes it
   * out; a cloud service is used only if it has a key, and Whisper here takes over if it fails.
   */
  async transcribe(pcm: string, language?: string, provider: VoiceProvider = 'local'): Promise<Transcript> {
    if (typeof pcm !== 'string' || !pcm) throw new Error('No audio.')
    // base64 of 16-bit samples: 4 characters per 3 bytes
    if ((pcm.length * 3) / 4 / 2 > (MAX_VOICE_SECONDS + 5) * VOICE_RATE) throw new Error(`Recordings can be up to ${MAX_VOICE_SECONDS / 60} minutes.`)
    let note: string | undefined
    if (provider === 'server') {
      const s = this.o.server?.() ?? {}
      const url = voiceServerUrl(s.url)
      if (!url) note = 'Our Whisper server isn’t set up, so Whisper here wrote this out.'
      else {
        const audio = Buffer.from(pcm, 'base64')
        if (audio.length < (VOICE_RATE / 4) * 2) return { text: '', via: 'server' }
        try {
          const text = await openaiTranscribe(this.o.fetch ?? fetch, url, s.key?.trim() || undefined, s.model?.trim() || DEFAULT_SERVER_MODEL, audio, whisperLanguage(language))
          return { text: cleanTranscript(text), via: 'server' }
        } catch (e) {
          const why = e instanceof CloudError ? e.reason : 'couldn’t be reached'
          log('warn', `[voice] own server: ${e instanceof Error ? e.message : String(e)}`)
          note = `Our Whisper server ${why}, so Whisper here wrote this out.`
        }
      }
    } else if (provider === 'gemini' || provider === 'groq') {
      const key = this.o.keys?.(provider)
      const name = provider === 'gemini' ? 'Gemini' : 'Groq'
      if (!key) note = `${name} isn’t set up on this computer, so Whisper here wrote this out.`
      else {
        const audio = Buffer.from(pcm, 'base64')
        if (audio.length < (VOICE_RATE / 4) * 2) return { text: '', via: provider }
        try {
          const models = this.o.models?.() ?? {}
          const f = this.o.fetch ?? fetch
          const text =
            provider === 'groq'
              ? await openaiTranscribe(f, GROQ_URL, key, models.groq?.trim() || DEFAULT_GROQ_MODEL, audio, whisperLanguage(language))
              : await geminiTranscribe(f, key, models.gemini?.trim() || DEFAULT_GEMINI_MODEL, audio, language)
          return { text: cleanTranscript(text), via: provider }
        } catch (e) {
          const why = e instanceof CloudError ? e.reason : 'couldn’t be reached'
          log('warn', `[voice] ${name}: ${e instanceof Error ? e.message : String(e)}`)
          note = `${name} ${why}, so Whisper here wrote this out.`
        }
      }
    }
    return { text: await this.local(pcm, language), via: 'local', ...(note ? { note } : {}) }
  }

  /** Admin: a moment of silence to our own Whisper server, to see that it answers (and how fast). */
  async checkServer(): Promise<{ ok: boolean; ms: number; error?: string }> {
    const s = this.o.server?.() ?? {}
    const url = voiceServerUrl(s.url)
    if (!url) return { ok: false, ms: 0, error: 'Type the server’s address first, like http://inblrpc0025:8178.' }
    const start = Date.now()
    try {
      await openaiTranscribe(this.o.fetch ?? fetch, url, s.key?.trim() || undefined, s.model?.trim() || DEFAULT_SERVER_MODEL, Buffer.alloc(VOICE_RATE * 2), 'en', 30_000)
      return { ok: true, ms: Date.now() - start }
    } catch (e) {
      const why = e instanceof CloudError ? `It ${e.reason} (${e.message.slice(0, 120)}).` : `It couldn’t be reached: ${e instanceof Error ? e.message : String(e)}.`
      return { ok: false, ms: Date.now() - start, error: why }
    }
  }

  /** Whisper on this computer, one recording at a time. */
  private local(pcm: string, language?: string): Promise<string> {
    const run = this.chain.then(async () => {
      const asr = await this.load().catch(() => {
        throw new Error(this.error ?? 'The speech model isn’t available.')
      })
      const audio = pcmFromBase64(pcm)
      if (audio.length < VOICE_RATE / 4) return ''
      const lang = whisperLanguage(language)
      const out = await asr(audio, { task: 'transcribe', chunk_length_s: 30, stride_length_s: 5, ...(lang ? { language: lang } : {}) })
      const text = (Array.isArray(out) ? out.map((o) => o.text).join(' ') : out?.text) ?? ''
      return cleanTranscript(String(text))
    })
    this.chain = run.catch(() => undefined)
    return run
  }
}

/** A speech service said no; `reason` finishes "Gemini …, so Whisper here wrote this out." */
class CloudError extends Error {
  constructor(
    message: string,
    readonly reason: string
  ) {
    super(message)
  }
}

function cloudError(status: number, body: string): CloudError {
  const reason =
    status === 429
      ? 'hit its free limit for now'
      : status === 401 || status === 403
        ? 'didn’t accept the key'
        : status === 400 || status === 404
          ? 'turned the request down (check the model name)'
          : 'had a problem'
  return new CloudError(`HTTP ${status}: ${body.slice(0, 300)}`, reason)
}

/** 16 kHz mono 16-bit PCM in a WAV file, which both services take. */
export function wavFile(pcm: Buffer): Buffer {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + pcm.length, 4)
  h.write('WAVE', 8)
  h.write('fmt ', 12)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20) // PCM
  h.writeUInt16LE(1, 22) // mono
  h.writeUInt32LE(VOICE_RATE, 24)
  h.writeUInt32LE(VOICE_RATE * 2, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}

const CLOUD_TIMEOUT_MS = 60_000

const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'

/** An OpenAI-style transcription endpoint: Groq (Whisper large), or our own Whisper server (key optional). */
async function openaiTranscribe(f: typeof fetch, url: string, key: string | undefined, model: string, pcm: Buffer, language?: string, timeout = CLOUD_TIMEOUT_MS): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(wavFile(pcm))], { type: 'audio/wav' }), 'speech.wav')
  form.append('model', model)
  form.append('response_format', 'json')
  form.append('temperature', '0')
  if (language) form.append('language', language)
  const res = await f(url, {
    method: 'POST',
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    body: form,
    signal: AbortSignal.timeout(timeout)
  })
  if (!res.ok) throw cloudError(res.status, await res.text().catch(() => ''))
  const json = (await res.json()) as { text?: unknown }
  return typeof json.text === 'string' ? json.text : ''
}

/** What we ask Gemini for: the words as spoken, mixed languages kept as they are. */
export function geminiPrompt(language?: string): string {
  const l = (language ?? '').trim()
  return [
    'Transcribe this recording exactly as spoken.',
    'The speaker may mix languages (for example Tamil, Hindi and English in one sentence): write each word in the language and script it was spoken in, and do not translate.',
    'Leave out filler sounds like "um" and "uh". Add normal punctuation.',
    l && l !== 'auto' ? `The main language is likely "${l}".` : '',
    'Reply with only the transcript and nothing else. If nothing is said, reply with nothing.'
  ]
    .filter(Boolean)
    .join(' ')
}

/** The text in a Gemini reply: Interactions API steps, older outputs, or generateContent candidates. */
export function geminiText(json: unknown): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j = json as any
  const texts = (items: unknown): string[] =>
    Array.isArray(items) ? items.filter((c) => c && typeof c === 'object' && typeof c.text === 'string' && (!c.type || c.type === 'text')).map((c) => c.text as string) : []
  if (Array.isArray(j?.steps)) {
    const out = j.steps.filter((s: { type?: string }) => s?.type === 'model_output').flatMap((s: { content?: unknown }) => texts(s.content))
    if (out.length) return out.join('')
  }
  if (Array.isArray(j?.outputs)) {
    const out = texts(j.outputs)
    if (out.length) return out.join('')
  }
  return texts(j?.candidates?.[0]?.content?.parts).join('')
}

/** Gemini's Interactions API with the recording inline. */
async function geminiTranscribe(f: typeof fetch, key: string, model: string, pcm: Buffer, language?: string): Promise<string> {
  const res = await f('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      model,
      input: [
        { type: 'text', text: geminiPrompt(language) },
        { type: 'audio', data: wavFile(pcm).toString('base64'), mime_type: 'audio/wav' }
      ]
    }),
    signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS)
  })
  if (!res.ok) throw cloudError(res.status, await res.text().catch(() => ''))
  return geminiText(await res.json())
}

/** Whisper's text, tidied: no leading space, no "[BLANK_AUDIO]" or "(music)" markers. */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[(BLANK_AUDIO|MUSIC|NOISE|SILENCE)\]/gi, '')
    .replace(/^\s*[([](music|silence|applause|inaudible)[)\]]\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}
