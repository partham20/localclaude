// Voice chat: a hands-free, back-and-forth spoken conversation (like the Claude app's voice mode).
// You talk, Photon hears when you've finished, writes it out with voice typing's service, sends it,
// and reads the reply aloud as it arrives; talk over it to interrupt. Off until each person switches
// it on in Settings → Voice chat, and an admin can turn it off per role, person or device.

/** Who reads replies aloud. */
export type ReplyVoice = 'device' | 'local' | 'gemini' | 'server'

export const REPLY_VOICES: { value: ReplyVoice; label: string; hint: string }[] = [
  { value: 'device', label: 'This device’s voice', hint: 'Instant and free, from your phone’s or computer’s own voices. Quality depends on the device.' },
  {
    value: 'local',
    label: 'Photon’s voice (Supertonic)',
    hint: 'A natural English voice that runs on this computer (on the server, in the browser version). Downloaded once from Hugging Face on first use.'
  },
  { value: 'gemini', label: 'Gemini (Google)', hint: 'Natural voices in many languages, Tamil and Hindi included. The reply’s text is sent to Google. Uses the Gemini key from voice typing.' },
  {
    value: 'server',
    label: 'Our own speech server',
    hint: 'Natural voices from the computer the admin set up: Kokoro for English, Indic Parler for Tamil and Malayalam. Replies go to that computer only.'
  }
]

/** Kokoro's English voices on our own speech server (tools/speech-server; Kokoro-82M's VOICES.md). */
export const SERVER_VOICES: { value: string; label: string }[] = [
  { value: 'af_heart', label: 'Heart (American, female)' },
  { value: 'af_bella', label: 'Bella (American, female)' },
  { value: 'af_nicole', label: 'Nicole (American, female, soft)' },
  { value: 'am_michael', label: 'Michael (American, male)' },
  { value: 'am_fenrir', label: 'Fenrir (American, male)' },
  { value: 'bf_emma', label: 'Emma (British, female)' },
  { value: 'bm_george', label: 'George (British, male)' },
  { value: 'bm_fable', label: 'Fable (British, male)' }
]
/** Indic Parler-TTS's Tamil speakers there (when the admin set it up with Tamil). */
export const SERVER_TAMIL_VOICES: { value: string; label: string }[] = [
  { value: 'Jaya', label: 'Jaya (female)' },
  { value: 'Kavitha', label: 'Kavitha (female)' }
]

/** Indic Parler-TTS's recommended Malayalam speakers (its model card). */
export const SERVER_MALAYALAM_VOICES: { value: string; label: string }[] = [
  { value: 'Anjali', label: 'Anjali (female)' },
  { value: 'Harish', label: 'Harish (male)' }
]

// ---- a voice for each language

/** The languages a reply's sentences are told apart by (from their letters). */
export type SpeechLang = 'en' | 'ta' | 'ml'
export const SPEECH_LANGS: { value: SpeechLang; label: string; device: string }[] = [
  { value: 'en', label: 'English', device: '' },
  { value: 'ta', label: 'Tamil', device: 'ta-IN' },
  { value: 'ml', label: 'Malayalam', device: 'ml-IN' }
]
/** Which voices can read each language ('' is "the same as above"). Supertonic is English only. */
export function voicesForLanguage(lang: SpeechLang): ReplyVoice[] {
  return lang === 'en' ? ['device', 'local', 'gemini', 'server'] : ['device', 'gemini', 'server']
}

const TAMIL_LETTERS = /[\u0B80-\u0BFF]/
const MALAYALAM_LETTERS = /[\u0D00-\u0D7F]/
/** A sentence's language from its letters: Tamil or Malayalam if it has any, otherwise English. */
export function scriptLanguage(text: string): SpeechLang {
  return TAMIL_LETTERS.test(text) ? 'ta' : MALAYALAM_LETTERS.test(text) ? 'ml' : 'en'
}

/** The reply voice for each language: the picked one where you may use it, otherwise the main one. */
export function languageVoices(
  s: Required<VoiceChatSettings>,
  main: ReplyVoice,
  can: { voiceChatGemini?: boolean; voiceChatServer?: boolean; voiceChatByLanguage?: boolean },
  hasGeminiKey: boolean,
  hasServer = true
): Record<SpeechLang, ReplyVoice> {
  const out = { en: main, ta: main, ml: main }
  if (!can.voiceChatByLanguage) return out
  for (const { value: l } of SPEECH_LANGS) {
    const picked = s.byLanguage[l]
    if (!picked || !voicesForLanguage(l).includes(picked)) continue
    const v = replyVoiceFor(picked, can, hasGeminiKey, hasServer)
    // a voice you may not use falls back to the main one, not straight to the device's
    if (v === picked) out[l] = v
  }
  return out
}

/** One part of a piece of a reply, and who reads it. `lang` is set when the part is one language. */
export interface SpeechPart {
  text: string
  reply: ReplyVoice
  lang?: SpeechLang
}

/**
 * A piece of a reply split by who reads each sentence. With one voice for everything it stays whole
 * (the speech server splits it itself); otherwise each run of sentences in one language goes to that
 * language's voice, and runs that share a voice stay together.
 */
export function speechParts(text: string, voices: Record<SpeechLang, ReplyVoice>): SpeechPart[] {
  if (!text.trim()) return []
  if (voices.en === voices.ta && voices.en === voices.ml) return [{ text, reply: voices.en }]
  const out: SpeechPart[] = []
  for (const m of text.matchAll(/[^.!?।\n]+[.!?।]*\s*|\n+/g)) {
    const s = m[0]
    if (!s.trim()) {
      if (out.length) out[out.length - 1].text += s
      continue
    }
    const lang = scriptLanguage(s)
    const reply = voices[lang]
    const last = out[out.length - 1]
    if (last && last.reply === reply) {
      last.text += s
      if (last.lang !== lang) last.lang = undefined
    } else out.push({ text: s, reply, lang })
  }
  return out.map((p) => ({ ...p, text: p.text.trim() })).filter((p) => p.text)
}

/**
 * Where to send text on our own speech server, from what the admin typed: a bare address like
 * http://inblrpc0025:8179 gets the OpenAI-style path (/v1/audio/speech); a full path is kept.
 * Undefined if it isn't an http(s) address.
 */
export function speechServerUrl(raw: string | undefined): string | undefined {
  const t = (raw ?? '').trim()
  if (!t) return undefined
  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `http://${t}`)
  } catch {
    return undefined
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname || u.username || u.password) return undefined
  const path = u.pathname.replace(/\/+$/, '')
  u.pathname = !path ? '/v1/audio/speech' : /\/v1$/.test(path) ? `${path}/audio/speech` : path
  u.hash = ''
  u.search = ''
  return u.toString()
}

/** Supertonic's voices (from its model card). */
export const LOCAL_VOICES: { value: string; label: string }[] = [
  { value: 'F1', label: 'Female' },
  { value: 'M1', label: 'Male' }
]

/** A few of Gemini's prebuilt voices, with Google's own one-word styles. */
export const GEMINI_VOICES: { value: string; label: string }[] = [
  { value: 'Kore', label: 'Kore (firm)' },
  { value: 'Puck', label: 'Puck (upbeat)' },
  { value: 'Charon', label: 'Charon (informative)' },
  { value: 'Aoede', label: 'Aoede (breezy)' },
  { value: 'Leda', label: 'Leda (youthful)' },
  { value: 'Achird', label: 'Achird (friendly)' },
  { value: 'Sulafat', label: 'Sulafat (warm)' },
  { value: 'Iapetus', label: 'Iapetus (clear)' }
]

/** Models used unless the admin picks others (Google's and Hugging Face's pages, Dec 2026). */
export const DEFAULT_GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts'
export const SUPERTONIC_MODEL = 'onnx-community/Supertonic-TTS-ONNX'

/** How long a pause means you've finished talking. */
export type PauseLength = 'short' | 'normal' | 'long'
export const PAUSES: { value: PauseLength; label: string; ms: number }[] = [
  { value: 'short', label: 'Short (0.7 s)', ms: 700 },
  { value: 'normal', label: 'Normal (1.2 s)', ms: 1200 },
  { value: 'long', label: 'Long (2 s): for thinking out loud', ms: 2000 }
]

export const SPEEDS: { value: number; label: string }[] = [
  { value: 0.85, label: 'Slower' },
  { value: 1, label: 'Normal' },
  { value: 1.15, label: 'Faster' },
  { value: 1.3, label: 'Fastest' }
]

/** Each person's own voice chat settings (personal in the browser version). */
export interface VoiceChatSettings {
  /** voice chat is off until you switch it on */
  on?: boolean
  reply?: ReplyVoice
  /** the device voice's voiceURI ('' picks one for your language) */
  deviceVoice?: string
  localVoice?: string
  geminiVoice?: string
  /** our own speech server's English, Tamil and Malayalam voices */
  serverVoice?: string
  serverTamilVoice?: string
  serverMalayalamVoice?: string
  /** a different reply voice for a language (missing: the same as `reply`) */
  byLanguage?: Partial<Record<SpeechLang, ReplyVoice>>
  speed?: number
  pause?: PauseLength
  /** talking while a reply is read stops it and sends what you say */
  bargeIn?: boolean
}

export const VOICE_CHAT_DEFAULTS: Required<VoiceChatSettings> = {
  on: false,
  reply: 'device',
  deviceVoice: '',
  localVoice: 'F1',
  geminiVoice: 'Kore',
  serverVoice: 'af_heart',
  serverTamilVoice: 'Jaya',
  serverMalayalamVoice: 'Anjali',
  byLanguage: {},
  speed: 1,
  pause: 'normal',
  bargeIn: true
}

export function voiceChatSettings(v: VoiceChatSettings | undefined): Required<VoiceChatSettings> {
  const s = { ...VOICE_CHAT_DEFAULTS }
  if (!v || typeof v !== 'object') return s
  if (typeof v.on === 'boolean') s.on = v.on
  if (REPLY_VOICES.some((r) => r.value === v.reply)) s.reply = v.reply as ReplyVoice
  if (typeof v.deviceVoice === 'string') s.deviceVoice = v.deviceVoice.slice(0, 300)
  if (LOCAL_VOICES.some((r) => r.value === v.localVoice)) s.localVoice = v.localVoice as string
  if (typeof v.geminiVoice === 'string' && /^[A-Za-z][\w-]{1,40}$/.test(v.geminiVoice)) s.geminiVoice = v.geminiVoice
  if (SERVER_VOICES.some((r) => r.value === v.serverVoice)) s.serverVoice = v.serverVoice as string
  if (SERVER_TAMIL_VOICES.some((r) => r.value === v.serverTamilVoice)) s.serverTamilVoice = v.serverTamilVoice as string
  if (SERVER_MALAYALAM_VOICES.some((r) => r.value === v.serverMalayalamVoice)) s.serverMalayalamVoice = v.serverMalayalamVoice as string
  if (v.byLanguage && typeof v.byLanguage === 'object') {
    const by: Partial<Record<SpeechLang, ReplyVoice>> = {}
    for (const { value: l } of SPEECH_LANGS) {
      const r = (v.byLanguage as Record<string, unknown>)[l]
      if (typeof r === 'string' && voicesForLanguage(l).includes(r as ReplyVoice)) by[l] = r as ReplyVoice
    }
    s.byLanguage = by
  }
  if (typeof v.speed === 'number' && v.speed >= 0.5 && v.speed <= 2) s.speed = v.speed
  if (PAUSES.some((p) => p.value === v.pause)) s.pause = v.pause as PauseLength
  if (typeof v.bargeIn === 'boolean') s.bargeIn = v.bargeIn
  return s
}

/** Only the known fields, for saving (the server keeps nothing else). */
export function cleanVoiceChat(v: unknown): VoiceChatSettings {
  const s = voiceChatSettings(v as VoiceChatSettings)
  const out: VoiceChatSettings = {}
  for (const k of Object.keys(VOICE_CHAT_DEFAULTS) as (keyof VoiceChatSettings)[]) if (v && typeof v === 'object' && k in v) (out as Record<string, unknown>)[k] = s[k]
  return out
}

/** The voice that will read replies: the one you picked if you may use it, otherwise the device's. */
export function replyVoiceFor(picked: ReplyVoice, can: { voiceChatGemini?: boolean; voiceChatServer?: boolean }, hasGeminiKey: boolean, hasServer = true): ReplyVoice {
  if (picked === 'gemini') return can.voiceChatGemini && hasGeminiKey ? 'gemini' : 'device'
  if (picked === 'server') return can.voiceChatServer && hasServer ? 'server' : 'device'
  return picked
}

/** The voice name sent for a reply voice (the speech server also gets the Tamil and Malayalam ones). */
export function replyVoiceName(reply: ReplyVoice, s: Required<VoiceChatSettings>): { voice?: string; tamilVoice?: string; malayalamVoice?: string } {
  if (reply === 'gemini') return { voice: s.geminiVoice }
  if (reply === 'server') return { voice: s.serverVoice, tamilVoice: s.serverTamilVoice, malayalamVoice: s.serverMalayalamVoice }
  if (reply === 'local') return { voice: s.localVoice }
  return {}
}

/** What came back from the computer or server: audio to play, or "use the device's voice" (with why). */
export interface SpokenAudio {
  /** base64 of the file; empty when the device should read it */
  audio: string
  mime: string
  via: ReplyVoice
  note?: string
}

/** Whether Photon's own voice is downloaded on this computer (the server, in the browser version). */
export interface TtsStatus {
  local: 'not-downloaded' | 'loading' | 'ready' | 'error'
  /** while downloading: 0..1 */
  progress?: number
  error?: string
  /** an address for our own speech server is set (admin) */
  server?: boolean
}

/** The longest piece of text sent to be spoken at once. */
export const MAX_SPEAK_CHARS = 4000

// ---- reading a reply aloud as it arrives

/**
 * The next pieces of a reply that are ready to read aloud, from `from` on: whole sentences (or
 * paragraphs), never the inside of a code block. With `final` the rest goes too. Returns the pieces
 * and where reading got to.
 */
export function nextSpeakable(text: string, from: number, final: boolean): { pieces: string[]; upTo: number } {
  const pieces: string[] = []
  if (from >= text.length) return { pieces, upTo: Math.max(from, text.length) }
  let start = from
  let fences = (text.slice(0, from).match(/```/g) ?? []).length
  let i = from
  while (i < text.length) {
    if (text.startsWith('```', i)) {
      fences++
      i += 3
      // a whole code block is one piece (read as "code block")
      if (fences % 2 === 0) {
        const nl = text.indexOf('\n', i)
        const end = nl === -1 ? text.length : nl + 1
        if (nl === -1 && !final) break
        pieces.push(text.slice(start, end))
        start = i = end
      }
      continue
    }
    const ch = text[i]
    if (fences % 2 === 0) {
      const next = text[i + 1]
      const endsSentence = /[.!?।。！？]/.test(ch) && next !== undefined && /\s/.test(next) && !isAbbreviation(text, i)
      const endsLine = ch === '\n' && (next === '\n' || next === undefined || /^\s*([-*+]|\d+\.)\s/.test(text.slice(i + 1, i + 6)) || text[i - 1] === ':')
      if ((endsSentence || endsLine) && text.slice(start, i + 1).trim().length >= 2) {
        // short sentences ride along with the next one, so the voice doesn't stop and start
        if (text.slice(start, i + 1).trim().length >= 24 || endsLine) {
          pieces.push(text.slice(start, i + 1))
          start = i + 1
        }
      }
    }
    i++
  }
  if (final && start < text.length) {
    pieces.push(text.slice(start))
    start = text.length
  }
  return { pieces: pieces.filter((p) => p.trim()), upTo: start }
}

/** "e.g." or "Mr." or "3.5": a full stop that doesn't end the sentence. */
function isAbbreviation(text: string, i: number): boolean {
  if (text[i] !== '.') return false
  const before = text.slice(Math.max(0, i - 5), i)
  return /(\b(e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|St|No)|\b[A-Za-z])$/.test(before)
}

// ---- hearing when you start and stop talking

export interface VadOptions {
  sampleRate: number
  /** this long below the threshold ends what you said */
  silenceMs: number
  /** this much speech starts listening (longer while a reply is read, so its echo doesn't) */
  startMs?: number
  /** kept from just before you started, so the first word isn't cut */
  preRollMs?: number
  /** the longest one go can be */
  maxMs?: number
}

export type VadEvent = { type: 'start' } | { type: 'end'; samples: Float32Array } | null

/**
 * Voice activity: follows the room's noise level and calls it speech when the sound is well above
 * it for a moment, and the end when it has been quiet for `silenceMs`. Feed it the microphone in
 * frames. `loud` (while a reply is read) asks for louder, longer speech, so the reply's own sound
 * coming back through the mic doesn't count.
 */
export class Vad {
  private floor = 0.004
  private speaking = false
  private run = 0
  private quiet = 0
  private pre: Float32Array[] = []
  private preLen = 0
  private got: Float32Array[] = []
  private gotLen = 0
  /** loudness of the last frame, 0..1, for the on-screen orb */
  level = 0

  constructor(private o: VadOptions) {}

  get active(): boolean {
    return this.speaking
  }

  /** The level that counts as speech right now. */
  threshold(loud = false): number {
    return Math.max(0.012, this.floor * 3) * (loud ? 2.2 : 1)
  }

  push(frame: Float32Array, loud = false): VadEvent {
    let sum = 0
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i]
    const rms = Math.sqrt(sum / (frame.length || 1))
    this.level = Math.min(1, rms * 12)
    const ms = (frame.length / this.o.sampleRate) * 1000
    const th = this.threshold(loud)
    const copy = Float32Array.from(frame)
    if (!this.speaking) {
      // the room's level, followed slowly (and only from quiet frames)
      if (rms < th) this.floor = this.floor * 0.97 + Math.max(rms, 0.001) * 0.03
      this.pre.push(copy)
      this.preLen += copy.length
      const keep = ((this.o.preRollMs ?? 300) / 1000) * this.o.sampleRate + copy.length
      while (this.preLen - this.pre[0].length > keep) this.preLen -= this.pre.shift()!.length
      this.run = rms > th ? this.run + ms : Math.max(0, this.run - ms / 2)
      if (this.run >= (this.o.startMs ?? 180) * (loud ? 1.8 : 1)) {
        this.speaking = true
        this.quiet = 0
        this.got = this.pre
        this.gotLen = this.preLen
        this.pre = []
        this.preLen = 0
        return { type: 'start' }
      }
      return null
    }
    this.got.push(copy)
    this.gotLen += copy.length
    this.quiet = rms < th * 0.6 ? this.quiet + ms : 0
    const tooLong = (this.gotLen / this.o.sampleRate) * 1000 >= (this.o.maxMs ?? 120_000)
    if (this.quiet >= this.o.silenceMs || tooLong) return this.finish()
    return null
  }

  /** End now (you tapped "done"), with what was heard so far. */
  finish(): VadEvent {
    if (!this.speaking) return null
    const out = new Float32Array(this.gotLen)
    let at = 0
    for (const f of this.got) {
      out.set(f, at)
      at += f.length
    }
    this.reset()
    return { type: 'end', samples: out }
  }

  /** Forget what's being heard (muted, or a reply started). */
  reset(): void {
    this.speaking = false
    this.run = 0
    this.quiet = 0
    this.got = []
    this.gotLen = 0
    this.pre = []
    this.preLen = 0
  }

  set silenceMs(ms: number) {
    this.o.silenceMs = ms
  }
}

/** Audio from the microphone's rate to 16 kHz for speech to text (averaging, so it doesn't alias). */
export function resampleTo16k(input: Float32Array, rate: number): Float32Array {
  if (rate === 16_000) return input
  const ratio = rate / 16_000
  const n = Math.floor(input.length / ratio)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio)
    const b = Math.min(input.length, Math.max(a + 1, Math.floor((i + 1) * ratio)))
    let s = 0
    for (let j = a; j < b; j++) s += input[j]
    out[i] = s / (b - a)
  }
  return out
}

/**
 * Whether what was "heard" while a reply was being read is just the reply coming back through the
 * microphone (speakers, no headphones): most of its words are in what was being read.
 */
export function isEcho(heard: string, spoken: string): boolean {
  const words = (s: string): string[] => s.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}']+/gu) ?? []
  const h = words(heard)
  if (!h.length) return true
  const said = new Set(words(spoken))
  if (!said.size) return false
  const hits = h.filter((w) => said.has(w)).length
  return h.length >= 2 ? hits / h.length >= 0.7 : said.has(h[0])
}

/** A device voice, as the browser lists it. */
export interface DeviceVoice {
  name: string
  lang: string
  voiceURI: string
  localService?: boolean
  default?: boolean
}

/** The device voice to use: the one you picked, or the best-sounding one for your language. */
export function pickDeviceVoice<V extends DeviceVoice>(voices: V[], lang: string, wanted?: string): V | undefined {
  if (wanted) {
    const v = voices.find((x) => x.voiceURI === wanted || x.name === wanted)
    if (v) return v
  }
  const l = (lang || 'en').toLowerCase()
  const base = l.split(/[-_]/)[0]
  const score = (v: V): number => {
    const vl = v.lang.toLowerCase().replace('_', '-')
    let s = 0
    if (vl === l) s += 40
    else if (vl.split('-')[0] === base) s += 30
    else return -1
    // the newer, natural-sounding ones
    if (/natural|neural|premium|enhanced|siri/i.test(v.name)) s += 20
    if (/google/i.test(v.name)) s += 10
    if (v.default) s += 5
    if (/compact|espeak/i.test(v.name)) s -= 15
    return s
  }
  return voices
    .map((v) => [v, score(v)] as const)
    .filter(([, s]) => s >= 0)
    .sort((a, b) => b[1] - a[1])[0]?.[0]
}
