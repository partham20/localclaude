// Voice chat's screen: it takes the reply box's place on a computer, and the whole screen on a phone
// (like the Claude app's voice mode). An orb that moves with your voice and the reply's, what's
// happening in words, the last thing you said or the sentence being read, and buttons to mute the
// mic and to end. Replies are read as they arrive, a sentence at a time.
import { useEffect, useRef, useState } from 'react'
import { nextSpeakable } from '../../../shared/voiceChat'
import type { EarPhase, VoiceChatEngine } from '../voiceChat'
import { Icon } from './Icon'

export function VoiceChat(props: {
  engine: VoiceChatEngine
  phase: EarPhase
  /** whoever answers: Claude, DeepSeek… */
  who: string
  /** the chat is working on a reply */
  busy: boolean
  /** your latest message's id, and the reply to it so far */
  reply: { key: string; text: string }
  /** what you said last (n counts, so saying the same thing twice still counts), and the latest note */
  said: { text: string; n: number }
  speaking: string
  note: string | null
  full: boolean
  onClose: () => void
}) {
  const { engine, phase, busy, reply } = props
  const [muted, setMuted] = useState(false)
  const orb = useRef<HTMLButtonElement>(null)
  // the reply to read: only ones that start after voice chat opened (not the one already on screen)
  const seenKey = useRef(reply.key)
  const readKey = useRef<string | null>(null)
  const upTo = useRef(0)

  useEffect(() => {
    if (reply.key !== seenKey.current) {
      seenKey.current = reply.key
      readKey.current = reply.key
      upTo.current = 0
    }
    if (readKey.current !== reply.key) return
    if (reply.text.length < upTo.current) upTo.current = 0
    const next = nextSpeakable(reply.text, upTo.current, !busy)
    upTo.current = next.upTo
    next.pieces.forEach((p) => engine.say(p))
    if (!busy) readKey.current = null
  }, [reply.key, reply.text, busy, engine])

  // you talked: the rest of the current reply isn't read
  useEffect(() => {
    if (props.said.n) readKey.current = null
  }, [props.said.n])

  // the orb follows the sound, without re-rendering
  useEffect(() => {
    let raf = 0
    const tick = (): void => {
      orb.current?.style.setProperty('--lvl', engine.level().toFixed(3))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine])

  // Esc ends voice chat
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        props.onClose()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [props.onClose])

  const shown: { state: string; label: string; hint: string } =
    phase === 'error'
      ? { state: 'error', label: 'Voice chat couldn’t start', hint: '' }
      : phase === 'starting'
        ? { state: 'starting', label: 'Starting…', hint: '' }
        : muted
          ? { state: 'muted', label: 'Mic off', hint: 'Turn the mic on to talk' }
          : phase === 'hearing'
            ? { state: 'hearing', label: 'Listening…', hint: 'Pause when you’re done, or tap to send now' }
            : phase === 'transcribing'
              ? { state: 'thinking', label: 'Writing out what you said…', hint: '' }
              : phase === 'speaking'
                ? { state: 'speaking', label: `${props.who} is speaking`, hint: 'Talk to interrupt, or tap to stop' }
                : busy
                  ? { state: 'thinking', label: `${props.who} is thinking…`, hint: 'Talk to interrupt' }
                  : { state: 'listening', label: 'Go ahead, I’m listening', hint: 'Talk any time' }

  const tapOrb = (): void => {
    if (phase === 'hearing') engine.doneTalking()
    else if (phase === 'speaking') engine.hush()
    else if (muted) toggleMute()
  }
  const toggleMute = (): void => {
    const m = !muted
    engine.setMuted(m)
    setMuted(m)
  }
  const caption = phase === 'speaking' && props.speaking ? props.speaking : props.said.text

  return (
    <div className={'voice-chat state-' + shown.state + (props.full ? ' full' : '')} role="region" aria-label="Voice chat">
      <div className="vc-body">
        <button ref={orb} className="vc-orb" onClick={tapOrb} title={shown.hint || shown.label} aria-label={shown.label}>
          <span className="vc-orb-ring" />
          <span className="vc-orb-core" />
        </button>
        <div className="vc-text" aria-live="polite">
          <div className="vc-status">{shown.label}</div>
          {caption && (
            <div className={'vc-caption' + (phase === 'speaking' ? ' claude' : ' you')}>
              {phase === 'speaking' ? '' : <span className="vc-who">You: </span>}
              {caption}
            </div>
          )}
          {shown.hint && !caption && <div className="vc-hint">{shown.hint}</div>}
          {props.note && <div className="vc-note">{props.note}</div>}
        </div>
      </div>
      <div className="vc-actions">
        <button className={'vc-btn' + (muted ? ' on' : '')} onClick={toggleMute} title={muted ? 'Turn the mic on' : 'Mute the mic'} aria-pressed={muted} disabled={phase === 'error'}>
          <Icon name={muted ? 'micOff' : 'mic'} size={20} />
        </button>
        <button className="vc-btn end" onClick={props.onClose} title="End voice chat (Esc)">
          <Icon name="x" size={20} />
        </button>
      </div>
    </div>
  )
}
