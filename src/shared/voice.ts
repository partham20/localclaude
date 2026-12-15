// Voice typing (Whisper, run locally) and read-aloud.

export type VoiceModel = 'tiny' | 'base' | 'small'

/** Whisper sizes Photon offers (quantized ONNX models from Hugging Face's onnx-community). */
export const VOICE_MODELS: { value: VoiceModel; label: string; size: string }[] = [
  { value: 'tiny', label: 'Tiny: fastest, least accurate', size: 'about 40 MB' },
  { value: 'base', label: 'Base: a good balance', size: 'about 80 MB' },
  { value: 'small', label: 'Small: most accurate, slower', size: 'about 250 MB' }
]

/** Who writes out what you said: Whisper here, or a cloud speech service (the recording leaves this computer). */
export type VoiceProvider = 'local' | 'gemini' | 'groq' | 'server'
export const VOICE_PROVIDERS: { value: VoiceProvider; label: string; hint: string }[] = [
  { value: 'local', label: 'Whisper on this computer', hint: 'Private: the recording never leaves Photon.' },
  { value: 'gemini', label: 'Gemini (Google)', hint: 'Good with mixed languages. The recording is sent to Google. Free with daily limits.' },
  { value: 'groq', label: 'Groq (Whisper large)', hint: 'Fast and accurate. The recording is sent to Groq. Free with daily limits.' },
  { value: 'server', label: 'Whisper on our own server', hint: 'A bigger Whisper (like large-v3) on a computer the admin set up. The recording goes to that computer only.' }
]
/** Models used unless the admin picks others (their docs, Nov 2026). */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash'
export const DEFAULT_GROQ_MODEL = 'whisper-large-v3'
/** The model name sent to your own Whisper server (whisper.cpp ignores it; speaches and others use it). */
export const DEFAULT_SERVER_MODEL = 'large-v3'

/**
 * Where to send recordings on your own Whisper server, from what the admin typed: a bare address like
 * http://inblrpc0025:8178 gets the OpenAI-style path (/v1/audio/transcriptions), which whisper.cpp's
 * server (with --inference-path), speaches and faster-whisper-server all take; a full path is kept.
 * Undefined if it isn't an http(s) address.
 */
export function voiceServerUrl(raw: string | undefined): string | undefined {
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
  u.pathname = !path ? '/v1/audio/transcriptions' : /\/v1$/.test(path) ? `${path}/audio/transcriptions` : path
  u.hash = ''
  return u.toString()
}

/** What came back: the text, who wrote it out, and why it wasn't who you picked. */
export interface Transcript {
  text: string
  via: VoiceProvider
  note?: string
}

/** Sample rate Whisper takes, and the longest recording the app sends. */
export const VOICE_RATE = 16_000
export const MAX_VOICE_SECONDS = 120

export interface VoiceStatus {
  model: VoiceModel
  /** download size of that model, roughly */
  size: string
  state: 'not-downloaded' | 'loading' | 'ready' | 'error'
  /** while downloading: 0..1 */
  progress?: number
  error?: string
  /** which cloud services have a key on this computer (the keys themselves never leave it) */
  keys?: { gemini: boolean; groq: boolean; /** an address for our own Whisper server is set */ server?: boolean; /** and a key for it */ serverKey?: boolean }
}

/** Markdown to something pleasant to hear: no code blocks, links read as their text, no symbols. */
export function speakableText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' (code block) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/^\s*\|?[-:| ]+\|[-:| ]*$/gm, '')
    .replace(/\|/g, ', ')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/[ \t]+/g, ' ')
    .replace(/^ +| +$/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

/** Float samples (-1..1) as little-endian 16-bit PCM bytes, the form the app sends. */
export function pcm16(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2)
  const view = new DataView(out.buffer)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(i * 2, s < 0 ? s * 32768 : s * 32767, true)
  }
  return out
}

/** The service you picked, if you're allowed it (the server checks too); otherwise Whisper here. */
export function voiceProviderFor(picked: VoiceProvider | undefined, can: { voiceGemini?: boolean; voiceGroq?: boolean; voiceServer?: boolean }): VoiceProvider {
  if (picked === 'gemini' && can.voiceGemini) return 'gemini'
  if (picked === 'groq' && can.voiceGroq) return 'groq'
  if (picked === 'server' && can.voiceServer) return 'server'
  return 'local'
}
