// Voice typing: speech to text with Whisper, run on this computer (or the home server), never a cloud
// service. The model is downloaded once from Hugging Face on first use and kept in LocalClaude's data
// folder. The app records the microphone and sends 16 kHz mono audio; only text comes back.
import { mkdirSync } from 'node:fs'
import { log } from './log'
import type { VoiceModel, VoiceStatus } from '../shared/voice'
import { VOICE_MODELS, MAX_VOICE_SECONDS, VOICE_RATE } from '../shared/voice'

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
      error: this.loading ? undefined : this.error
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

  /** Speech to text. `pcm`: base64 16-bit 16 kHz mono, as the app records it. */
  transcribe(pcm: string, language?: string): Promise<string> {
    if (typeof pcm !== 'string' || !pcm) return Promise.reject(new Error('No audio.'))
    // base64 of 16-bit samples: 4 characters per 3 bytes
    if ((pcm.length * 3) / 4 / 2 > (MAX_VOICE_SECONDS + 5) * VOICE_RATE) return Promise.reject(new Error(`Recordings can be up to ${MAX_VOICE_SECONDS / 60} minutes.`))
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

/** Whisper's text, tidied: no leading space, no "[BLANK_AUDIO]" or "(music)" markers. */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[(BLANK_AUDIO|MUSIC|NOISE|SILENCE)\]/gi, '')
    .replace(/^\s*[([](music|silence|applause|inaudible)[)\]]\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}
