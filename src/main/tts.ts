// Spoken replies for voice chat. "Photon's voice" is Supertonic, a small English text-to-speech model
// run on the CPU here (on the server, in the browser version) with transformers.js, downloaded once from
// Hugging Face into Photon's data folder. Gemini reads replies in many languages with the Gemini key the
// admin added for voice typing; only then does the reply's text leave this computer. The device's own
// voices need nothing from here. "Our own speech server" is a computer on the network that the admin set up
// (tools/speech-server: Kokoro for English, Indic Parler for Tamil), reached with an OpenAI-style
// /v1/audio/speech call; only then does the text go to that computer. When Supertonic, Gemini or the server can't speak, the answer says so and the app
// falls back to the device's voice, so a reply is never lost.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { log } from './log'
import {
  DEFAULT_GEMINI_TTS_MODEL,
  LOCAL_VOICES,
  MAX_SPEAK_CHARS,
  SERVER_MALAYALAM_VOICES,
  SERVER_TAMIL_VOICES,
  SERVER_VOICES,
  SUPERTONIC_MODEL,
  speechServerUrl,
  type ReplyVoice,
  type SpokenAudio,
  type TtsStatus
} from '../shared/voiceChat'

/** Supertonic as transformers.js loads it: text in, audio out. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Synth = (text: string, opts: Record<string, unknown>) => Promise<any>

/** Float samples (-1..1) at any rate as a 16-bit mono WAV file. */
export function wavFromFloat(samples: Float32Array, rate: number): Buffer {
  const pcm = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    pcm.writeInt16LE(Math.round(s < 0 ? s * 32768 : s * 32767), i * 2)
  }
  return wavFromPcm16(pcm, rate)
}

/** Headerless 16-bit little-endian mono PCM as a WAV file. */
export function wavFromPcm16(pcm: Buffer, rate: number): Buffer {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + pcm.length, 4)
  h.write('WAVE', 8)
  h.write('fmt ', 12)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20)
  h.writeUInt16LE(1, 22)
  h.writeUInt32LE(rate, 24)
  h.writeUInt32LE(rate * 2, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}

/** Download (first time) and load Supertonic on the CPU. */
async function loadSupertonic(onProgress: (file: string, loaded: number, total: number) => void, cacheDir: string): Promise<Synth> {
  mkdirSync(cacheDir, { recursive: true })
  const { pipeline, env } = await import('@huggingface/transformers')
  env.cacheDir = cacheDir
  env.allowLocalModels = false
  return (await pipeline('text-to-speech', SUPERTONIC_MODEL, {
    device: 'cpu',
    progress_callback: (e: { status?: string; file?: string; loaded?: number; total?: number }) => {
      if (e.status === 'progress' && e.file) onProgress(e.file, e.loaded ?? 0, e.total ?? 0)
    }
  })) as unknown as Synth
}

/** The audio in a Gemini reply: Interactions API steps, or generateContent's inline data. */
export function geminiAudio(json: unknown): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j = json as any
  if (Array.isArray(j?.steps)) {
    for (const s of [...j.steps].reverse()) {
      if (s?.type !== 'model_output' || !Array.isArray(s.content)) continue
      const a = [...s.content].reverse().find((c: { type?: string; data?: unknown }) => c?.type === 'audio' && typeof c.data === 'string')
      if (a) return a.data
    }
  }
  if (Array.isArray(j?.outputs)) {
    const a = j.outputs.find((c: { type?: string; data?: unknown }) => c?.type === 'audio' && typeof c.data === 'string')
    if (a) return a.data
  }
  const part = j?.candidates?.[0]?.content?.parts?.find((p: { inlineData?: { data?: unknown } }) => typeof p?.inlineData?.data === 'string')
  return part?.inlineData?.data ?? ''
}

/** Gemini sends a WAV file, or bare 16-bit PCM at 24 kHz; either way, a WAV file. */
export function asWav(b64: string, rate = 24_000): Buffer {
  const buf = Buffer.from(b64, 'base64')
  return buf.toString('ascii', 0, 4) === 'RIFF' ? buf : wavFromPcm16(buf, rate)
}

const CLOUD_TIMEOUT_MS = 30_000
/** a long Tamil sentence can take a while on a small card */
const SERVER_TIMEOUT_MS = 45_000

export class Tts {
  private synth: Synth | null = null
  private loading: Promise<Synth> | null = null
  private progress: Record<string, { loaded: number; total: number }> = {}
  private error: string | undefined
  private voices = new Map<string, Float32Array>()
  /** one at a time on the CPU, so several people talking don't swamp the computer */
  private chain: Promise<unknown> = Promise.resolve()

  constructor(
    private o: {
      cacheDir: string
      onStatus?: (s: TtsStatus) => void
      /** the admin's Gemini key (the one voice typing uses), if any */
      geminiKey?: () => string | undefined
      /** the admin's choice of Gemini speech model (empty for the default) */
      geminiModel?: () => string | undefined
      /** our own speech server's address, as the admin typed it (empty: none) */
      server?: () => string | undefined
      /** tests: stand in for the network and for loading Supertonic */
      fetch?: typeof fetch
      loader?: (onProgress: (file: string, loaded: number, total: number) => void, cacheDir: string) => Promise<Synth>
    }
  ) {}

  status(): TtsStatus {
    const parts = Object.values(this.progress)
    const total = parts.reduce((a, p) => a + p.total, 0)
    const done = parts.reduce((a, p) => a + p.loaded, 0)
    return {
      local: this.synth ? 'ready' : this.loading ? 'loading' : this.error ? 'error' : 'not-downloaded',
      progress: this.loading && total ? Math.min(1, done / total) : undefined,
      error: this.loading ? undefined : this.error,
      server: !!speechServerUrl(this.o.server?.())
    }
  }

  /**
   * Text to speech. `voice` is Supertonic's (F1, M1) or Gemini's (Kore…). Anything that can't be
   * spoken here comes back as "use the device's voice", with a note saying why.
   */
  async speak(text: string, provider: ReplyVoice, voice?: string, speed = 1, tamilVoice?: string, malayalamVoice?: string): Promise<SpokenAudio> {
    const t = typeof text === 'string' ? text.trim().slice(0, MAX_SPEAK_CHARS) : ''
    const sp = typeof speed === 'number' && speed >= 0.5 && speed <= 2 ? speed : 1
    if (!t || provider === 'device') return { audio: '', mime: '', via: 'device' }
    if (provider === 'gemini') {
      const key = this.o.geminiKey?.()
      if (!key) return { audio: '', mime: '', via: 'device', note: 'Gemini isn’t set up on this Photon, so your device’s voice reads replies.' }
      try {
        return { audio: (await this.gemini(key, t, voice)).toString('base64'), mime: 'audio/wav', via: 'gemini' }
      } catch (e) {
        log('warn', `[tts] Gemini: ${e instanceof Error ? e.message : String(e)}`)
        const why = e instanceof SpeakError ? e.reason : 'couldn’t be reached'
        return { audio: '', mime: '', via: 'device', note: `Gemini ${why}, so your device’s voice reads this.` }
      }
    }
    if (provider === 'server') {
      const url = speechServerUrl(this.o.server?.())
      if (!url) return { audio: '', mime: '', via: 'device', note: 'No speech server is set up on this Photon, so your device’s voice reads replies.' }
      try {
        return { audio: (await this.fromServer(url, t, voice, tamilVoice, sp, malayalamVoice)).toString('base64'), mime: 'audio/wav', via: 'server' }
      } catch (e) {
        log('warn', `[tts] speech server: ${e instanceof Error ? e.message : String(e)}`)
        const why = e instanceof SpeakError ? e.reason : 'couldn’t be reached'
        return { audio: '', mime: '', via: 'device', note: `The speech server ${why}, so your device’s voice reads this.` }
      }
    }
    try {
      const wav = await this.local(t, voice, sp)
      return { audio: wav.toString('base64'), mime: 'audio/wav', via: 'local' }
    } catch (e) {
      return { audio: '', mime: '', via: 'device', note: `Photon’s voice isn’t available (${e instanceof Error ? e.message : String(e)}), so your device’s voice reads this.` }
    }
  }

  /** Download (first time) and load Supertonic, if it isn't already. */
  prepare(): Promise<TtsStatus> {
    return this.load().then(
      () => this.status(),
      () => this.status()
    )
  }

  private load(): Promise<Synth> {
    if (this.synth) return Promise.resolve(this.synth)
    if (this.loading) return this.loading
    this.progress = {}
    this.error = undefined
    let last = 0
    const p = (async (): Promise<Synth> => {
      const s = await (this.o.loader ?? loadSupertonic)((file, loaded, total) => {
        this.progress[file] = { loaded, total }
        if (Date.now() - last > 500) {
          last = Date.now()
          this.o.onStatus?.(this.status())
        }
      }, this.o.cacheDir)
      this.synth = s
      log('info', '[tts] Supertonic ready')
      return s
    })()
    this.loading = p
    this.o.onStatus?.(this.status())
    p.then(
      () => {
        this.loading = null
        this.o.onStatus?.(this.status())
      },
      (e: unknown) => {
        this.loading = null
        this.error = `Couldn’t download or load Photon’s voice: ${e instanceof Error ? e.message : String(e)}`
        log('warn', `[tts] ${this.error}`)
        this.o.onStatus?.(this.status())
      }
    )
    return p
  }

  /** A Supertonic voice, downloaded once and kept beside the model. */
  private async voice(name: string): Promise<Float32Array> {
    const id = LOCAL_VOICES.some((v) => v.value === name) ? name : LOCAL_VOICES[0].value
    const have = this.voices.get(id)
    if (have) return have
    const dir = join(this.o.cacheDir, 'supertonic-voices')
    const file = join(dir, `${id}.bin`)
    let bytes: Buffer
    if (existsSync(file)) bytes = readFileSync(file)
    else {
      const res = await (this.o.fetch ?? fetch)(`https://huggingface.co/${SUPERTONIC_MODEL}/resolve/main/voices/${id}.bin`, { signal: AbortSignal.timeout(60_000) })
      if (!res.ok) throw new Error(`voice ${id}: HTTP ${res.status}`)
      bytes = Buffer.from(await res.arrayBuffer())
      mkdirSync(dir, { recursive: true })
      writeFileSync(file, bytes)
    }
    const v = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength - (bytes.byteLength % 4)))
    this.voices.set(id, v)
    return v
  }

  private local(text: string, voice: string | undefined, speed: number): Promise<Buffer> {
    const run = this.chain.then(async () => {
      const synth = await this.load().catch(() => {
        throw new Error(this.error ?? 'not available')
      })
      const out = await synth(text, { speaker_embeddings: await this.voice(voice ?? 'F1'), num_inference_steps: 5, speed })
      const one = Array.isArray(out) ? out[0] : out
      const audio: Float32Array | undefined = one?.audio ?? one?.data
      if (!audio?.length) throw new Error('no audio came back')
      return wavFromFloat(audio, Number(one.sampling_rate) || 44_100)
    })
    this.chain = run.catch(() => undefined)
    return run
  }

  /** Admin: whether our own speech server answers, how fast, and whether it has Tamil and Malayalam. */
  async checkServer(): Promise<{ ok: boolean; ms: number; tamil?: boolean; malayalam?: boolean; error?: string }> {
    const url = speechServerUrl(this.o.server?.())
    if (!url) return { ok: false, ms: 0, error: 'Set the server’s address first.' }
    const t0 = Date.now()
    try {
      const res = await (this.o.fetch ?? fetch)(new URL('/health', url), { signal: AbortSignal.timeout(10_000) })
      if (!res.ok) return { ok: false, ms: Date.now() - t0, error: `It answered HTTP ${res.status}.` }
      const h = (await res.json().catch(() => ({}))) as { tamil?: unknown; malayalam?: unknown }
      await this.fromServer(url, 'Hello.', undefined, undefined, 1)
      return { ok: true, ms: Date.now() - t0, tamil: h.tamil === true, malayalam: h.malayalam === true }
    } catch (e) {
      return { ok: false, ms: Date.now() - t0, error: e instanceof SpeakError ? `It ${e.reason}.` : `It couldn’t be reached (${e instanceof Error ? e.message : String(e)}).` }
    }
  }

  /** Our own speech server: OpenAI-style /v1/audio/speech, a WAV file back. */
  private async fromServer(url: string, text: string, voice: string | undefined, tamilVoice: string | undefined, speed: number, malayalamVoice?: string): Promise<Buffer> {
    const res = await (this.o.fetch ?? fetch)(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'photon',
        input: text,
        voice: SERVER_VOICES.some((v) => v.value === voice) ? voice : SERVER_VOICES[0].value,
        tamil_voice: SERVER_TAMIL_VOICES.some((v) => v.value === tamilVoice) ? tamilVoice : SERVER_TAMIL_VOICES[0].value,
        malayalam_voice: SERVER_MALAYALAM_VOICES.some((v) => v.value === malayalamVoice) ? malayalamVoice : SERVER_MALAYALAM_VOICES[0].value,
        speed,
        response_format: 'wav'
      }),
      signal: AbortSignal.timeout(SERVER_TIMEOUT_MS)
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new SpeakError(`HTTP ${res.status}: ${body.slice(0, 300)}`, res.status === 404 ? 'isn’t at that address (check it)' : 'had a problem')
    }
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') throw new SpeakError('not a WAV file', 'sent no audio')
    return buf
  }

  /** Gemini's speech model through the Interactions API. */
  private async gemini(key: string, text: string, voice?: string): Promise<Buffer> {
    const model = this.o.geminiModel?.()?.trim() || DEFAULT_GEMINI_TTS_MODEL
    const res = await (this.o.fetch ?? fetch)('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        model,
        input: [{ type: 'user_input', content: [{ type: 'text', text }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: voice && /^[A-Za-z][\w-]{1,40}$/.test(voice) ? voice : 'Kore' }] }
      }),
      signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS)
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new SpeakError(
        `HTTP ${res.status}: ${body.slice(0, 300)}`,
        res.status === 429 ? 'hit its limit for now' : res.status === 401 || res.status === 403 ? 'didn’t accept the key' : res.status === 400 || res.status === 404 ? 'turned the request down (check the model name)' : 'had a problem'
      )
    }
    const audio = geminiAudio(await res.json())
    if (!audio) throw new SpeakError('no audio in the reply', 'sent no audio')
    return asWav(audio)
  }
}

class SpeakError extends Error {
  constructor(
    message: string,
    readonly reason: string
  ) {
    super(message)
  }
}
