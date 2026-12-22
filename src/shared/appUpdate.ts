// Updating the desktop app from inside it (Settings → General → Updates). The Windows installer, the Linux
// AppImage and the .deb download a new version from GitHub Releases in the background and ask before they
// restart into it. Copies that can't replace themselves (the portable .zip and .tar.gz, and the Mac app,
// which isn't signed) only say that a new version is out, with a link to the release page.
// Never in server mode (the Docker image updates by its image), in development, or in tests.

/** auto: check and download by itself, then ask to restart; notify: only say a new version is out; off: never look */
export type AppUpdateMode = 'auto' | 'notify' | 'off'

export const APP_UPDATE_MODES: { value: AppUpdateMode; label: string }[] = [
  { value: 'auto', label: 'Download updates by themselves, then ask to restart' },
  { value: 'notify', label: 'Tell me about updates, but don’t download them' },
  { value: 'off', label: 'Off' }
]

export const RELEASES_PAGE = 'https://github.com/partham20/localclaude/releases'

export function cleanUpdateMode(v: unknown): AppUpdateMode {
  return v === 'notify' || v === 'off' ? v : 'auto'
}

/** How this copy of Photon was installed. */
export type InstallKind = 'nsis' | 'appimage' | 'deb' | 'portable' | 'mac' | 'unknown'

export interface UpdateEnv {
  platform: string
  /** a built app (not `npm run dev`) */
  packaged: boolean
  /** server mode (--server, the Docker image) */
  server: boolean
  /** end-to-end tests or the test stand-in for Claude */
  test: boolean
  /** process.execPath */
  execPath: string
  /** the APPIMAGE variable the AppImage runtime sets */
  appImage?: string
  /** Windows: the installer's "Uninstall Photon.exe" sits next to Photon.exe */
  hasUninstaller?: boolean
  /** Linux: resources/package-type, written by electron-builder for the .deb */
  packageType?: string
}

export function installKind(e: UpdateEnv): InstallKind {
  if (e.platform === 'win32') return e.hasUninstaller ? 'nsis' : 'portable'
  if (e.platform === 'darwin') return 'mac'
  if (e.platform === 'linux') {
    if (e.appImage) return 'appimage'
    // the portable .tar.gz can carry the same package-type file, so the .deb is also told by where it lives
    if (e.packageType?.trim() === 'deb' && e.execPath.startsWith('/opt/')) return 'deb'
    return 'portable'
  }
  return 'unknown'
}

/**
 * What updating does here: self (download, then restart into it), notify (say it's out, link to the page)
 * or none (with why). autoDownload: download without asking (only for self, in 'auto').
 */
export interface UpdatePlan {
  how: 'self' | 'notify' | 'none'
  autoDownload: boolean
  kind: InstallKind
  why?: string
}

export function updatePlan(env: UpdateEnv, mode: AppUpdateMode, allowed = true): UpdatePlan {
  const kind = installKind(env)
  const none = (why: string): UpdatePlan => ({ how: 'none', autoDownload: false, kind, why })
  if (env.server) return none('The server updates with its Docker image, not from here.')
  if (env.test) return none('Off in tests.')
  if (!env.packaged) return none('Off while developing: only built apps update.')
  if (!allowed) return none('Your admin turned off updating the app.')
  if (mode === 'off') return none('Off. Turn it on to hear about new versions.')
  if (kind === 'nsis' || kind === 'appimage' || kind === 'deb') return { how: 'self', autoDownload: mode === 'auto', kind }
  return { how: 'notify', autoDownload: false, kind }
}

export type AppUpdateState = 'off' | 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error'

export interface AppUpdateStatus {
  mode: AppUpdateMode
  /** false: the admin turned it off for this person or device (Admin → Features) */
  allowed: boolean
  /** this app can update, or hear of updates, at all (not in development, tests or server mode) */
  supported: boolean
  how: UpdatePlan['how']
  kind: InstallKind
  /** why updating is off here (how: 'none') */
  why?: string
  state: AppUpdateState
  current: string
  /** the newest version on GitHub, once known */
  latest?: string
  /** downloading: 0 to 100 */
  percent?: number
  error?: string
  checkedAt?: number
  releaseUrl: string
}

/** One short line for Settings. */
export function updateLine(s: AppUpdateStatus): string {
  if (s.how === 'none') return s.why ?? 'Off.'
  switch (s.state) {
    case 'checking':
      return 'Checking for updates…'
    case 'latest':
      return `You have the newest version (${s.current}).`
    case 'available':
      return s.how === 'self' ? `Photon ${s.latest} is out. Download it to update.` : `Photon ${s.latest} is out. This copy can’t update itself: download it from the release page.`
    case 'downloading':
      return `Downloading Photon ${s.latest}… ${Math.round(s.percent ?? 0)}%`
    case 'ready':
      return `Photon ${s.latest} is ready. Restart to update.`
    case 'error':
      return `Couldn’t check for updates: ${s.error ?? 'unknown error'}`
    default:
      return s.how === 'self' ? 'New versions download by themselves and wait for you to restart.' : 'You’ll hear when a new version is out.'
  }
}

/** What the desktop app's update bridge looks like to the page (the local app's preload, or the account app's). */
export interface AppUpdateBridge {
  status: () => Promise<AppUpdateStatus>
  check: () => Promise<AppUpdateStatus>
  download: () => Promise<AppUpdateStatus>
  restart: () => Promise<void>
  setMode: (mode: AppUpdateMode) => Promise<AppUpdateStatus>
  /** the account app: what the admin allows this person and device (Admin → Features) */
  setAllowed?: (allowed: boolean) => Promise<AppUpdateStatus>
  openReleasePage: () => Promise<void>
  onStatus: (cb: (s: AppUpdateStatus) => void) => () => void
}
