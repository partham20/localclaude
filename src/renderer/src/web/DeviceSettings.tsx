// Browser version, Settings → General: notifications on this phone or computer, and installing the app.
import { useEffect, useState } from 'react'
import { webInvoke } from './client'

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

// Chrome and Edge offer to install once the page qualifies; kept so the button can ask later
let installPrompt: InstallPrompt | null = null
const installListeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    installPrompt = e as InstallPrompt
    installListeners.forEach((f) => f())
  })
  window.addEventListener('appinstalled', () => {
    installPrompt = null
    installListeners.forEach((f) => f())
  })
}

const standalone = (): boolean => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
const ios = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const pushSupported = (): boolean => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function keyBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4)
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration('/')
  return (await reg?.pushManager.getSubscription()) ?? null
}

export function DeviceSettings() {
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [canInstall, setCanInstall] = useState(!!installPrompt)
  const supported = pushSupported()
  const needsHomeScreen = ios() && !standalone()

  useEffect(() => {
    const f = (): void => setCanInstall(!!installPrompt)
    installListeners.add(f)
    return () => void installListeners.delete(f)
  }, [])

  useEffect(() => {
    if (!supported) return
    void currentSubscription()
      .then((sub) => (sub ? webInvoke<boolean>('web:push', 'state', sub.endpoint) : false))
      .then((v) => setOn(!!v && Notification.permission === 'granted'))
      .catch(() => {})
  }, [supported])

  const turnOn = async (): Promise<void> => {
    const perm = await Notification.requestPermission()
    if (perm !== 'granted') {
      setNote(perm === 'denied' ? 'Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.' : 'Notifications weren’t allowed.')
      return
    }
    const reg = (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/sw.js', { scope: '/' }))
    await navigator.serviceWorker.ready
    const key = await webInvoke<string>('web:push', 'key')
    let sub = await reg.pushManager.getSubscription()
    // made for another server key (say the server's data was replaced): start over
    if (sub && sub.options.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))) !== btoa(String.fromCharCode(...keyBytes(key)))) {
      await sub.unsubscribe()
      sub = null
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) as BufferSource })
    await webInvoke('web:push', 'on', sub.toJSON(), navigator.userAgent)
    setOn(true)
    setNote('On. You’ll get a notification here when Claude finishes or needs you.')
  }

  const turnOff = async (): Promise<void> => {
    const sub = await currentSubscription()
    if (sub) {
      await webInvoke('web:push', 'off', sub.endpoint)
      await sub.unsubscribe().catch(() => {})
    }
    setOn(false)
    setNote('')
  }

  const toggle = (want: boolean): void => {
    setBusy(true)
    setNote('')
    void (want ? turnOn() : turnOff())
      .catch((e: Error) => setNote(`That didn’t work: ${e.message}`))
      .finally(() => setBusy(false))
  }

  const test = (): void => {
    void webInvoke<number>('web:push', 'test')
      .then((n) => setNote(n ? 'Sent. It should show in a few seconds (with the app in the background).' : 'The push service didn’t take it. Turn notifications off and on again.'))
      .catch((e: Error) => setNote(e.message))
  }

  return (
    <div className="device-settings">
      <label className="toggle">
        <input type="checkbox" checked={on} disabled={busy || !supported || needsHomeScreen} onChange={(e) => toggle(e.target.checked)} />
        <span>
          <b>Notifications on this device</b>
          <span className="muted small">
            {needsHomeScreen
              ? 'On iPhone and iPad, add LocalClaude to your Home Screen first (Share, then Add to Home Screen), open it from there, and turn this on.'
              : !supported
                ? 'This browser can’t show notifications from websites.'
                : 'When Claude finishes or needs you, even with LocalClaude closed. Only the chat’s name is sent, never what was said. Each of your devices is turned on separately.'}
          </span>
        </span>
      </label>
      {on && (
        <button type="button" className="btn device-test" onClick={test}>
          Send a test notification
        </button>
      )}
      {note && <p className="muted small device-note" role="status">{note}</p>}
      {canInstall && !standalone() && (
        <div className="device-install">
          <span>
            <b>Install LocalClaude</b>
            <span className="muted small">Opens in its own window from your home screen or app list, like any other app.</span>
          </span>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              const p = installPrompt
              if (!p) return
              void p.prompt().then(() => p.userChoice).finally(() => setCanInstall(false))
              installPrompt = null
            }}
          >
            Install app
          </button>
        </div>
      )}
    </div>
  )
}
