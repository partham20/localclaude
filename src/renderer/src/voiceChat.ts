// Voice chat's ears and mouth. The microphone stays open; a voice-activity detector (shared/voiceChat)
// hears when you start and stop talking, what you said is written out by voice typing's service, and
// replies are read aloud piece by piece: by the device's own voice, or as audio from Photon's voice,
// Gemini or our own speech server (played through the same audio context, so the browser's echo cancelling knows about it).
// Talking over a reply stops it; if what was "heard" turns out to be the reply's own echo, it carries on.
import { pcm16, speakableText, type VoiceProvider } from '../../shared/voice'
import { SPEECH_LANGS, Vad, isEcho, pickDeviceVoice, resampleTo16k, speechParts, type ReplyVoice, type SpeechLang } from '../../shared/voiceChat'
import { api } from './api'

export type EarPhase = 'starting' | 'listening' | 'hearing' | 'transcribing' | 'speaking' | 'error'

export interface VoiceChatOptions {
  /** the language you speak ('auto' or a code), for writing it out and for the device voice */
  language?: string
  stt: VoiceProvider
  reply: ReplyVoice
  /** the device voice's voiceURI, Photon's voice (F1, M1) or Gemini's (Kore…) */
  deviceVoice?: string
  voice?: string
  /** the speech server's Tamil and Malayalam voices (Jaya…, Anjali…) */
  tamilVoice?: string
  malayalamVoice?: string
  /** a different reply voice for some languages (shared/voiceChat languageVoices), and its voice names */
  voices?: Record<SpeechLang, ReplyVoice>
  namesFor?: (r: ReplyVoice) => { voice?: string; tamilVoice?: string; malayalamVoice?: string }
  speed: number
  silenceMs: number
  bargeIn: boolean
  /** may Photon's own voice stand in when the device has no voices? */
  localAllowed: boolean
}

export interface VoiceChatEvents {
  phase: (p: EarPhase) => void
  /** you finished talking: what you said */
  said: (text: string) => void
  /** the piece being read aloud now ('' when nothing is) */
  speaking: (text: string) => void
  /** something worth showing: a fallback, an error */
  note: (text: string) => void
}

function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function bytesOf(b64: string): ArrayBuffer {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out.buffer
}

export const voiceChatSupported = (): boolean =>
  typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof (window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) === 'function'

interface Piece {
  text: string
  /** who reads it, and its language when that's known (for the device's voice) */
  reply: ReplyVoice
  lang?: SpeechLang
  /** audio from the computer or server, fetched as soon as the piece is queued */
  audio?: Promise<{ buf: AudioBuffer | null; note?: string }>
}

export class VoiceChatEngine {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private proc: ScriptProcessorNode | null = null
  private vad: Vad | null = null
  private analyser: AnalyserNode | null = null
  private phase: EarPhase = 'starting'
  private muted = false
  private stopped = false
  private queue: Piece[] = []
  /** what's playing now, and how to stop it */
  private playing: { piece: Piece; stop: () => void } | null = null
  /** you started talking over a reply: it's held until we know whether you really did */
  private held = false
  private noted = new Set<string>()
  private deviceVoices: SpeechSynthesisVoice[] = []
  private reply: ReplyVoice
  /** the device has no voices: Photon's voice reads what it would have */
  private noDevice = false

  constructor(
    private o: VoiceChatOptions,
    private on: VoiceChatEvents
  ) {
    this.reply = o.reply
  }

  /** Call from the click that opens voice chat (phones only allow sound that starts from a tap). */
  async start(): Promise<void> {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    this.ctx = new AC()
    void this.ctx.resume()
    if ('speechSynthesis' in window) {
      // unlocks the device voice on iPhone, which only speaks after a tap
      const u = new SpeechSynthesisUtterance('')
      u.volume = 0
      window.speechSynthesis.speak(u)
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch {
      this.fail(window.isSecureContext ? 'Microphone access was blocked. Allow it for this site and try again.' : 'The microphone needs a secure (https) address.')
      return
    }
    if (this.stopped) return this.release()
    const ctx = this.ctx
    const src = ctx.createMediaStreamSource(this.stream)
    this.vad = new Vad({ sampleRate: ctx.sampleRate, silenceMs: this.o.silenceMs })
    // ScriptProcessor works everywhere (Safari included) and needs no separate module file
    const proc = ctx.createScriptProcessor(2048, 1, 1)
    proc.onaudioprocess = (e) => this.frame(e.inputBuffer.getChannelData(0))
    const sink = ctx.createGain()
    sink.gain.value = 0
    src.connect(proc)
    proc.connect(sink)
    sink.connect(ctx.destination)
    this.proc = proc
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 512
    this.analyser.connect(ctx.destination)
    const all = [this.reply, ...Object.values(this.o.voices ?? {})]
    if (all.includes('device')) await this.checkDeviceVoices()
    // the first time, Photon's voice downloads: start now, while you talk
    if (all.includes('local')) void api.prepareTts().catch(() => {})
    if (this.o.stt === 'local') void api.prepareVoice().catch(() => {})
    this.set('listening')
  }

  stop(): void {
    this.stopped = true
    this.queue = []
    this.playing?.stop()
    this.playing = null
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    this.release()
  }

  private release(): void {
    this.proc?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close().catch(() => {})
    this.proc = null
    this.stream = null
  }

  get isMuted(): boolean {
    return this.muted
  }

  setMuted(m: boolean): void {
    this.muted = m
    if (m) {
      this.vad?.reset()
      if (this.phase === 'hearing') this.set(this.busySpeaking() ? 'speaking' : 'listening')
      if (this.held) this.resume()
    }
  }

  /** How loud it is right now, 0..1: your voice while listening, the reply's while it's read. */
  level(): number {
    if (this.phase === 'speaking' && this.analyser && this.playing && this.playing.piece.reply !== 'device') {
      const d = new Uint8Array(this.analyser.fftSize)
      this.analyser.getByteTimeDomainData(d)
      let s = 0
      for (const v of d) s += ((v - 128) / 128) ** 2
      return Math.min(1, Math.sqrt(s / d.length) * 5)
    }
    if (this.phase === 'speaking') return 0.35 + 0.25 * Math.sin(Date.now() / 140)
    return this.muted ? 0 : (this.vad?.level ?? 0)
  }

  /** You tapped while talking: send what you've said now, without waiting for the pause. */
  doneTalking(): void {
    const e = this.vad?.finish()
    if (e?.type === 'end') void this.heard(e.samples)
  }

  /** Stop reading this reply (and what's queued of it). */
  hush(): void {
    this.queue = []
    this.held = false
    this.playing?.stop()
    this.playing = null
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    this.on.speaking('')
    if (this.phase === 'speaking') this.set('listening')
  }

  /** Read this piece of the reply aloud after the ones before it. */
  say(markdown: string): void {
    const text = speakableText(markdown)
    if (!text || this.stopped) return
    const parts = this.o.voices ? speechParts(text, this.o.voices) : [{ text, reply: this.o.reply }]
    for (const part of parts) {
      // the main voice is what it became (Photon's, on a device with no voices)
      const reply = part.reply === this.o.reply ? this.reply : part.reply === 'device' && this.noDevice ? 'local' : part.reply
      const piece: Piece = { text: part.text, reply, lang: part.lang }
      if (reply !== 'device') piece.audio = this.fetchAudio(part.text, reply)
      this.queue.push(piece)
    }
    this.pump()
  }

  /** Whether anything is being read or waits to be. */
  busySpeaking(): boolean {
    return !!this.playing || this.queue.length > 0 || this.held
  }

  // ---- hearing

  private frame(input: Float32Array): void {
    if (!this.vad || this.stopped || this.muted || this.phase === 'transcribing' || this.phase === 'starting' || this.phase === 'error') return
    const speaking = this.busySpeaking() && !this.held
    if (speaking && !this.o.bargeIn) return
    const e = this.vad.push(input, speaking)
    if (e?.type === 'start') {
      // talking over the reply: hold it while we find out whether that was you or its echo
      if (speaking) this.holdSpeech()
      this.set('hearing')
    } else if (e?.type === 'end') void this.heard(e.samples)
  }

  private async heard(samples: Float32Array): Promise<void> {
    const rate = this.ctx?.sampleRate ?? 48_000
    const interrupted = this.held
    const spoken = this.queue[0]?.text ?? ''
    if (samples.length < rate * 0.3) return this.afterNothing(interrupted)
    this.set('transcribing')
    let text = ''
    try {
      const pcm = base64(pcm16(resampleTo16k(samples, rate)))
      const t = await api.transcribe(pcm, this.o.language, this.o.stt)
      text = t.text.trim()
      if (t.note) this.note(t.note)
    } catch (e) {
      this.note(e instanceof Error ? e.message : String(e))
    }
    if (this.stopped) return
    if (!text || (interrupted && isEcho(text, spoken))) return this.afterNothing(interrupted)
    // what's left of the reply goes: you've moved on
    this.hush()
    this.set('listening')
    this.on.said(text)
  }

  private afterNothing(interrupted: boolean): void {
    this.set(this.busySpeaking() ? 'speaking' : 'listening')
    if (interrupted) this.resume()
    else this.pump()
  }

  // ---- speaking

  private holdSpeech(): void {
    this.held = true
    this.playing?.stop()
    this.playing = null
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  }

  /** Carry on reading from the piece that was interrupted. */
  private resume(): void {
    this.held = false
    this.pump()
  }

  private pump(): void {
    // not over you while you're talking
    if (this.playing || this.held || this.stopped || this.phase === 'hearing' || this.phase === 'transcribing') return
    const piece = this.queue[0]
    if (!piece) {
      this.on.speaking('')
      if (this.phase === 'speaking') this.set('listening')
      return
    }
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      if (this.playing?.piece !== piece) return
      this.playing = null
      this.queue.shift()
      this.pump()
    }
    const stopFns: (() => void)[] = []
    const stop = (): void => {
      done = true
      stopFns.forEach((f) => f())
    }
    this.playing = { piece, stop }
    if (this.phase === 'listening') this.set('speaking')
    this.on.speaking(piece.text)
    if (!piece.audio) return this.speakOnDevice(piece, finish, stopFns)
    void piece.audio.then(({ buf, note }) => {
      if (done) return
      if (note) this.note(note)
      if (!buf || !this.ctx) return this.speakOnDevice(piece, finish, stopFns)
      const src = this.ctx.createBufferSource()
      src.buffer = buf
      src.connect(this.analyser ?? this.ctx.destination)
      src.onended = finish
      stopFns.push(() => {
        src.onended = null
        try {
          src.stop()
        } catch {
          /* not started */
        }
      })
      src.start()
    })
  }

  private speakOnDevice(piece: Piece, finish: () => void, stopFns: (() => void)[]): void {
    if (!('speechSynthesis' in window) || !this.deviceVoiceOk()) return finish()
    const u = new SpeechSynthesisUtterance(piece.text)
    // a Tamil or Malayalam part gets a voice for its language, not the one picked for yours
    const forLang = SPEECH_LANGS.find((l) => l.value === piece.lang)?.device
    const lang = forLang || (this.o.language && this.o.language !== 'auto' ? this.o.language : navigator.language)
    const v = pickDeviceVoice(this.deviceVoices.length ? this.deviceVoices : window.speechSynthesis.getVoices(), lang, forLang ? undefined : this.o.deviceVoice)
    if (v) {
      u.voice = v
      u.lang = v.lang
    } else if (lang) u.lang = lang
    u.rate = this.o.speed
    u.onend = u.onerror = () => finish()
    stopFns.push(() => {
      u.onend = u.onerror = null
      window.speechSynthesis.cancel()
    })
    window.speechSynthesis.speak(u)
  }

  private deviceVoiceOk(): boolean {
    return this.deviceVoices.length > 0 || window.speechSynthesis.getVoices().length > 0
  }

  /** Some computers (Linux, mostly) have no voices of their own: Photon's voice reads instead. */
  private async checkDeviceVoices(): Promise<void> {
    if (!('speechSynthesis' in window)) return this.noDeviceVoice()
    const synth = window.speechSynthesis
    this.deviceVoices = synth.getVoices()
    if (!this.deviceVoices.length) {
      await new Promise<void>((r) => {
        const t = setTimeout(r, 1500)
        synth.addEventListener?.(
          'voiceschanged',
          () => {
            clearTimeout(t)
            r()
          },
          { once: true }
        )
      })
      this.deviceVoices = synth.getVoices()
    }
    if (!this.deviceVoices.length) this.noDeviceVoice()
  }

  private noDeviceVoice(): void {
    if (this.o.localAllowed) {
      if (this.reply === 'device') this.reply = 'local'
      this.noDevice = true
      this.note('This device has no voices of its own, so Photon’s voice reads replies. The first time, it downloads once.')
      void api.prepareTts().catch(() => {})
    } else this.note('This device has no voices for reading replies aloud, so replies are shown only.')
  }

  private fetchAudio(text: string, reply: ReplyVoice): Promise<{ buf: AudioBuffer | null; note?: string }> {
    const n = reply === this.o.reply ? this.o : (this.o.namesFor?.(reply) ?? {})
    return api.speak(text, reply, n.voice, this.o.speed, n.tamilVoice, n.malayalamVoice).then(
      async (r) => {
        if (!r.audio || !this.ctx) return { buf: null, note: r.note }
        try {
          return { buf: await this.ctx.decodeAudioData(bytesOf(r.audio)), note: r.note }
        } catch {
          return { buf: null, note: 'That audio couldn’t be played, so your device’s voice reads it.' }
        }
      },
      (e: unknown) => ({ buf: null, note: e instanceof Error ? e.message : String(e) })
    )
  }

  // ----

  private set(p: EarPhase): void {
    if (this.phase === p) return
    this.phase = p
    this.on.phase(p)
  }

  private note(text: string): void {
    // each note once, so a fallback doesn't repeat for every sentence
    if (this.noted.has(text)) return
    this.noted.add(text)
    this.on.note(text)
  }

  private fail(text: string): void {
    this.set('error')
    this.on.note(text)
  }
}
