// Updating the desktop app from inside it: see shared/appUpdate.ts for what each kind of install does.
// The installer, AppImage and .deb use electron-updater with this repo's GitHub Releases (latest.yml and
// latest-linux.yml, written by electron-builder); the others only ask GitHub which release is newest.
// Nothing installs until you choose Restart.
import { app, net, Notification, shell } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { cleanUpdateMode, RELEASES_PAGE, updatePlan, type AppUpdateMode, type AppUpdateStatus, type UpdateEnv, type UpdatePlan } from '../shared/appUpdate'
import { RELEASES_URL, UpdateCheck, isNewer } from './server/ops'
import { log } from './log'
import { focusAccountWindow } from './accountWindow'

/** first look a little after start, then every six hours */
const FIRST_CHECK_MS = 30_000
const CHECK_EVERY_MS = 6 * 60 * 60_000

/** What this copy is: read once at start. */
export function updateEnv(o: { server: boolean; test: boolean }): UpdateEnv {
  const exeDir = dirname(process.execPath)
  let packageType: string | undefined
  try {
    const f = join(process.resourcesPath ?? '', 'package-type')
    if (process.platform === 'linux' && existsSync(f)) packageType = readFileSync(f, 'utf8')
  } catch {
    /* not there */
  }
  return {
    platform: process.platform,
    packaged: app.isPackaged,
    server: o.server,
    test: o.test,
    execPath: process.execPath,
    appImage: process.env.APPIMAGE || undefined,
    hasUninstaller: process.platform === 'win32' && existsSync(join(exeDir, 'Uninstall Photon.exe')),
    packageType
  }
}

/** The bits of electron-updater's AppUpdater we use. */
interface Updater {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowPrerelease: boolean
  allowDowngrade: boolean
  logger: unknown
  on(event: string, fn: (...args: never[]) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export interface AppUpdatesOptions {
  env: UpdateEnv
  getMode: () => AppUpdateMode
  setMode: (m: AppUpdateMode) => void
  getAllowed?: () => boolean
  setAllowed?: (on: boolean) => void
  onStatus?: (s: AppUpdateStatus) => void
  /** a notification was clicked */
  focus?: () => void
}

export class AppUpdates {
  private st: Omit<AppUpdateStatus, 'mode' | 'allowed' | 'supported' | 'how' | 'kind' | 'why' | 'current' | 'releaseUrl'> = { state: 'idle' }
  private updater: Updater | null = null
  private loading: Promise<Updater | null> | null = null
  private timer: NodeJS.Timeout | null = null
  private told = ''
  private notifyCheck: UpdateCheck
  private subs = new Set<(s: AppUpdateStatus) => void>()

  constructor(private o: AppUpdatesOptions) {
    this.notifyCheck = new UpdateCheck(app.getVersion(), RELEASES_URL, ((url: string, init?: RequestInit) => net.fetch(url, init)) as typeof fetch)
  }

  /** hear every change (the account app's window and tray) */
  subscribe(cb: (s: AppUpdateStatus) => void): () => void {
    this.subs.add(cb)
    return () => this.subs.delete(cb)
  }

  private emit(): void {
    const s = this.status()
    this.o.onStatus?.(s)
    for (const cb of this.subs) cb(s)
  }

  plan(): UpdatePlan {
    return updatePlan(this.o.env, this.o.getMode(), this.o.getAllowed?.() ?? true)
  }

  status(): AppUpdateStatus {
    const p = this.plan()
    return {
      ...this.st,
      state: p.how === 'none' ? 'off' : this.st.state,
      mode: this.o.getMode(),
      allowed: this.o.getAllowed?.() ?? true,
      supported: updatePlan(this.o.env, 'auto', true).how !== 'none',
      how: p.how,
      kind: p.kind,
      why: p.why,
      current: app.getVersion(),
      releaseUrl: RELEASES_PAGE
    }
  }

  /** Start looking now and then (does nothing where updating is off). */
  start(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.plan().how === 'none') return
    const run = (): void => {
      void this.check().finally(() => {
        this.timer = setTimeout(run, CHECK_EVERY_MS)
        this.timer.unref?.()
      })
    }
    this.timer = setTimeout(run, FIRST_CHECK_MS)
    this.timer.unref?.()
  }

  async check(): Promise<AppUpdateStatus> {
    const p = this.plan()
    if (p.how === 'none') return this.status()
    // already downloading or downloaded: nothing new to look for
    if (this.st.state === 'downloading' || this.st.state === 'ready' || this.st.state === 'checking') return this.status()
    this.set({ state: 'checking', error: undefined })
    try {
      if (p.how === 'notify') {
        const r = await this.notifyCheck.check()
        if (r.error) throw new Error(r.error)
        const newer = !!r.latest && isNewer(r.latest, app.getVersion())
        log('info', `update: the newest release is ${r.latest} (this copy only hears of updates)`)
        this.set({ state: newer ? 'available' : 'latest', latest: r.latest, checkedAt: Date.now() })
        if (newer) this.tell('available')
        return this.status()
      }
      const u = await this.load()
      if (!u) throw new Error('This copy of Photon can’t update itself.')
      u.autoDownload = p.autoDownload
      const r = await u.checkForUpdates()
      // electron-updater answers null when it can't run here
      if (r == null) throw new Error('This copy of Photon can’t update itself.')
      // (its events set the state; this only covers an answer that came without one)
      if (this.status().state === 'checking') this.set({ state: 'latest', checkedAt: Date.now() })
    } catch (e) {
      this.set({ state: 'error', error: short(e), checkedAt: Date.now() })
    }
    return this.status()
  }

  /** 'notify' on a copy that can update itself: download what's out. */
  async download(): Promise<AppUpdateStatus> {
    const p = this.plan()
    if (p.how !== 'self' || this.st.state !== 'available') return this.status()
    const u = await this.load()
    if (!u) return this.status()
    this.set({ state: 'downloading', percent: 0 })
    u.downloadUpdate().catch((e: unknown) => this.set({ state: 'error', error: short(e) }))
    return this.status()
  }

  /** Only on your click: restart into the downloaded version. */
  restart(): void {
    if (this.plan().how !== 'self' || this.st.state !== 'ready' || !this.updater) return
    log('info', `update: restarting into ${this.st.latest}`)
    // silent: the installer doesn't show its pages again; then Photon opens by itself
    this.updater.quitAndInstall(true, true)
  }

  setMode(m: AppUpdateMode): AppUpdateStatus {
    this.o.setMode(cleanUpdateMode(m))
    if (this.updater) this.updater.autoDownload = this.plan().autoDownload
    this.afterChange()
    return this.status()
  }

  setAllowed(on: boolean): AppUpdateStatus {
    if (!this.o.setAllowed || (this.o.getAllowed?.() ?? true) === on) return this.status()
    this.o.setAllowed(on)
    this.afterChange()
    return this.status()
  }

  openReleasePage(): void {
    void shell.openExternal(RELEASES_PAGE)
  }

  private afterChange(): void {
    const p = this.plan()
    if (p.how === 'none') {
      if (this.timer) clearTimeout(this.timer)
      this.timer = null
    } else if (!this.timer) this.start()
    this.emit()
  }

  private set(patch: Partial<typeof this.st>): void {
    this.st = { ...this.st, ...patch }
    this.emit()
  }

  /** a desktop notification, once for each version */
  private tell(what: 'available' | 'ready'): void {
    const v = this.st.latest ?? ''
    const key = `${what}:${v}`
    if (this.told === key || this.o.env.test || !Notification.isSupported()) return
    this.told = key
    const n = new Notification(
      what === 'ready'
        ? { title: `Photon ${v} is ready`, body: 'Restart Photon to finish updating. Settings → General has the Restart button.' }
        : { title: `Photon ${v} is out`, body: this.plan().how === 'self' ? 'Settings → General can download it.' : 'Download it from the release page (Settings → General has the link).' }
    )
    n.on('click', () => this.o.focus?.())
    n.show()
  }

  private load(): Promise<Updater | null> {
    if (this.updater) return Promise.resolve(this.updater)
    this.loading ??= (async () => {
      const kind = this.plan().kind
      try {
        const m = (await import('electron-updater')) as unknown as Record<string, unknown> & { default?: Record<string, unknown> }
        const lib = (m.default ?? m) as Record<string, new () => Updater>
        const Cls = kind === 'nsis' ? lib.NsisUpdater : kind === 'appimage' ? lib.AppImageUpdater : kind === 'deb' ? lib.DebUpdater : null
        if (!Cls) return null
        const u = new Cls()
        // never install by itself when Photon quits: only on your click on Restart
        u.autoInstallOnAppQuit = false
        u.allowPrerelease = false
        u.allowDowngrade = false
        u.autoDownload = this.plan().autoDownload
        u.logger = {
          info: (m: unknown) => log('info', `update: ${String(m)}`),
          warn: (m: unknown) => log('warn', `update: ${String(m)}`),
          error: (m: unknown) => log('error', `update: ${String(m)}`),
          debug: () => {}
        }
        u.on('update-available', (info: { version?: string }) => {
          this.set({ state: u.autoDownload ? 'downloading' : 'available', latest: info.version, percent: 0, checkedAt: Date.now() })
          if (!u.autoDownload) this.tell('available')
        })
        u.on('update-not-available', (info: { version?: string }) => this.set({ state: 'latest', latest: info.version, checkedAt: Date.now() }))
        u.on('download-progress', (p: { percent?: number }) => this.set({ state: 'downloading', percent: p.percent ?? 0 }))
        u.on('update-downloaded', (info: { version?: string }) => {
          this.set({ state: 'ready', latest: info.version ?? this.st.latest, percent: 100 })
          this.tell('ready')
        })
        u.on('error', (e: unknown) => this.set({ state: 'error', error: short(e) }))
        this.updater = u
        return u
      } catch (e) {
        log('warn', 'update: could not load electron-updater:', short(e))
        return null
      } finally {
        this.loading = null
      }
    })()
    return this.loading
  }
}

function short(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  // electron-updater puts whole HTTP answers in its errors
  return m.split('\n')[0].slice(0, 200)
}

/**
 * The account app (the installed desktop app, a window onto your Photon server) has no settings of its own on
 * this computer, so its update choice lives in app-updates.json in the data folder. The page sets it through
 * the account window's preload; the admin's choice (Admin → Features) comes the same way.
 */
export function accountUpdates(o: { test: boolean; userData: string }): AppUpdates {
  const file = join(o.userData, 'app-updates.json')
  let saved: { mode?: AppUpdateMode; allowed?: boolean } = {}
  try {
    if (existsSync(file)) saved = JSON.parse(readFileSync(file, 'utf8')) as typeof saved
  } catch {
    saved = {}
  }
  const save = (): void => {
    try {
      writeFileSync(file, JSON.stringify(saved))
    } catch (e) {
      log('warn', 'update: could not save the update choice:', short(e))
    }
  }
  return new AppUpdates({
    env: updateEnv({ server: false, test: o.test }),
    getMode: () => cleanUpdateMode(saved.mode),
    setMode: (m) => {
      saved = { ...saved, mode: m }
      save()
    },
    getAllowed: () => saved.allowed !== false,
    setAllowed: (on) => {
      saved = { ...saved, allowed: on }
      save()
    },
    focus: () => focusAccountWindow()
  })
}
