// Voice typing (Whisper, run locally) and read-aloud.

export type VoiceModel = 'tiny' | 'base' | 'small'

/** Whisper sizes LocalClaude offers (quantized ONNX models from Hugging Face's onnx-community). */
export const VOICE_MODELS: { value: VoiceModel; label: string; size: string }[] = [
  { value: 'tiny', label: 'Tiny: fastest, least accurate', size: 'about 40 MB' },
  { value: 'base', label: 'Base: a good balance', size: 'about 80 MB' },
  { value: 'small', label: 'Small: most accurate, slower', size: 'about 250 MB' }
]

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
