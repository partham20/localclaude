// Voice typing in the reply box: record the microphone, turn it into 16 kHz mono audio here, and let
// Whisper (on this computer, or the home server) write it out. Read-aloud uses the voice you picked for
// voice chat's replies (Photon's voice, Gemini or our own speech server, where you may use it), and the
// browser's own voices otherwise.
import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_VOICE_SECONDS, VOICE_RATE, pcm16, speakableText, type VoiceProvider } from '../../shared/voice'
import { SPEECH_LANGS, languageVoices, nextSpeakable, replyVoiceFor, replyVoiceName, speechParts, voiceChatSettings, type ReplyVoice } from '../../shared/voiceChat'
import { api } from './api'
import { features } from './web/useFeatures'

function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** A recording, decoded and resampled to 16 kHz mono by the browser. */
async function toPcm(blob: Blob): Promise<string> {
  const ctx = new OfflineAudioContext(1, VOICE_RATE, VOICE_RATE)
  const audio = await ctx.decodeAudioData(await blob.arrayBuffer())
  const n = audio.length
  const mono = new Float32Array(n)
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const d = audio.getChannelData(c)
    for (let i = 0; i < n; i++) mono[i] += d[i] / audio.numberOfChannels
  }
  return base64(pcm16(mono.subarray(0, MAX_VOICE_SECONDS * VOICE_RATE)))
}

export const voiceSupported = (): boolean => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'

export type VoiceState = 'idle' | 'recording' | 'transcribing'

/** The mic button's state and actions. `onText` gets what was said; `notice` says why another service wrote it out. */
export function useVoiceTyping(onText: (text: string) => void, language?: string, provider: VoiceProvider = 'local') {
  const [state, setState] = useState<VoiceState>('idle')
  const [error, setError] = useState<string | null>(null)
  const [seconds, setSeconds] = useState(0)
  const rec = useRef<{ mr: MediaRecorder; stream: MediaStream; timer: number; started: number } | null>(null)
  const cancelled = useRef(false)
  // a tap while the mic permission is still being asked, and leaving before it answers, must not leave the mic on
  const starting = useRef(false)
  const alive = useRef(true)
  const textRef = useRef(onText)
  textRef.current = onText

  const cleanup = (): void => {
    const r = rec.current
    if (!r) return
    clearInterval(r.timer)
    r.stream.getTracks().forEach((t) => t.stop())
    rec.current = null
  }

  const stop = useCallback((cancel = false): void => {
    cancelled.current = cancel
    const r = rec.current
    if (r && r.mr.state !== 'inactive') r.mr.stop()
  }, [])

  const start = useCallback(async (): Promise<void> => {
    if (rec.current || starting.current) return
    setError(null)
    if (!voiceSupported()) return setError(window.isSecureContext ? 'This browser can’t record audio.' : 'The microphone needs a secure (https) address.')
    let stream: MediaStream
    starting.current = true
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
    } catch {
      return setError('Microphone access was blocked. Allow it for this site and try again.')
    } finally {
      starting.current = false
    }
    if (!alive.current) return stream.getTracks().forEach((t) => t.stop())
    // start loading the model while you talk (the first time, it downloads); a cloud service needs none
    if (provider === 'local') void api.prepareVoice().catch(() => {})
    const chunks: Blob[] = []
    const mr = new MediaRecorder(stream)
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    mr.onstop = async () => {
      cleanup()
      if (cancelled.current || !chunks.length) return setState('idle')
      setState('transcribing')
      try {
        const { text, note } = await api.transcribe(await toPcm(new Blob(chunks, { type: mr.mimeType })), language, provider)
        if (text) textRef.current(text)
        if (note) setError(note)
        else if (!text) setError('I didn’t catch anything. Try again a little closer to the mic.')
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setState('idle')
      }
    }
    cancelled.current = false
    const started = Date.now()
    const timer = window.setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000)
      setSeconds(s)
      if (s >= MAX_VOICE_SECONDS) stop()
    }, 250)
    rec.current = { mr, stream, timer, started }
    setSeconds(0)
    mr.start(1000)
    setState('recording')
  }, [language, provider, stop])

  // leaving the chat stops the mic
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      cancelled.current = true
      const r = rec.current
      if (r && r.mr.state !== 'inactive') r.mr.stop()
      cleanup()
    }
  }, [])

  return { state, error, seconds, start, stop, clearError: () => setError(null) }
}

// ---- read-aloud
let speaking: string | null = null
const listeners = new Set<(id: string | null) => void>()
const tell = (id: string | null): void => {
  speaking = id
  listeners.forEach((l) => l(id))
}
export const readAloudSupported = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window

/** what's playing now, so a second press (or another reply) stops it */
let reading = 0
let playing: HTMLAudioElement | null = null

function stopReading(): void {
  reading++
  window.speechSynthesis?.cancel()
  if (playing) {
    playing.onended = playing.onerror = null
    playing.pause()
    playing = null
  }
}

function onDevice(text: string, lang: string | undefined, rate = 1): Promise<void> {
  return new Promise((done) => {
    if (!('speechSynthesis' in window)) return done()
    const u = new SpeechSynthesisUtterance(text)
    if (lang && lang !== 'auto') u.lang = lang
    u.rate = rate
    u.onend = u.onerror = () => done()
    window.speechSynthesis.speak(u)
  })
}

function play(b64: string, mime: string): Promise<void> {
  return new Promise((done) => {
    const a = new Audio(`data:${mime};base64,${b64}`)
    playing = a
    a.onended = a.onerror = () => done()
    a.play().catch(() => done())
  })
}

/**
 * Read with the voice picked for voice chat's replies, sentence by sentence (the next one is fetched
 * while this one plays). False when that's the device's voice, so the caller reads it as before.
 */
async function withPickedVoice(token: number, markdown: string, lang: string | undefined): Promise<boolean> {
  const can = features()
  if (!can.voiceChat) return false
  const s = voiceChatSettings((await api.getSettings().catch(() => undefined))?.voiceChat)
  const reply = replyVoiceFor(s.reply, can, true)
  const voices = languageVoices(s, reply, can, true)
  if (Object.values(voices).every((v) => v === 'device') || token !== reading) return false
  // each piece split by the voice for its language (one part when it's one voice for all)
  const parts = nextSpeakable(speakableText(markdown), 0, true).pieces.flatMap((p) => speechParts(p, voices))
  const say = (r: ReplyVoice, t: string): ReturnType<typeof api.speak> => {
    if (r === 'device') return Promise.resolve({ audio: '', mime: '', via: 'device' as const })
    const names = replyVoiceName(r, s)
    return api.speak(t, r, names.voice, s.speed, names.tamilVoice, names.malayalamVoice).catch(() => ({ audio: '', mime: '', via: 'device' as const }))
  }
  let next = parts.length ? say(parts[0].reply, parts[0].text) : null
  for (let i = 0; i < parts.length && next && token === reading; i++) {
    const r = await next
    next = i + 1 < parts.length ? say(parts[i + 1].reply, parts[i + 1].text) : null
    if (token !== reading) break
    if (r.audio) await play(r.audio, r.mime)
    else await onDevice(parts[i].text, SPEECH_LANGS.find((l) => l.value === parts[i].lang)?.device || lang, s.speed)
  }
  return true
}

/** Read a reply aloud (again: stop). One at a time. */
export function toggleReadAloud(id: string, markdown: string, lang?: string): void {
  const again = speaking === id
  stopReading()
  if (again) return tell(null)
  const token = reading
  tell(id)
  const end = (): void => {
    if (token === reading && speaking === id) tell(null)
  }
  void withPickedVoice(token, markdown, lang)
    .catch(() => false)
    .then((done) => (done || token !== reading ? undefined : onDevice(speakableText(markdown), lang)))
    .then(end)
}
export function useSpeaking(): string | null {
  const [id, setId] = useState(speaking)
  useEffect(() => {
    listeners.add(setId)
    return () => void listeners.delete(setId)
  }, [])
  return id
}
