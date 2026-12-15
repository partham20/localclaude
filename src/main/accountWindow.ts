// The desktop app as installed: a window onto your Photon account (https://chat.quarks.stream by default).
// It signs in exactly like the website, the phone app and the VS Code extension do, on the server's own
// sign-in page, and then shows the same app, with chats running on the server and synced everywhere.
// There is no other first-run choice: no Claude sign-in, token or API key on this computer.
//
// The old self-contained desktop app (Claude Code on this computer) is still here for development and
// tests: start with --local or LOCALCLAUDE_LOCAL=1.
import { app, BrowserWindow, Menu, nativeImage, nativeTheme, Notification, screen, session, shell, Tray, type Session } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { attachContextMenu } from './contextMenu'
import { fitToScreens, loadWindowState, trackWindowState } from './windowState'

export const DEFAULT_ACCOUNT_URL = 'https://chat.quarks.stream'

/** "chat.example.com/" or "https://chat.example.com/x" → "https://chat.example.com"; http only for this computer. */
export function accountOrigin(v: string | undefined): string | null {
  const t = v?.trim()
  if (!t) return null
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`)
    const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null
    if (u.username || u.password) return null
    return u.origin
  } catch {
    return null
  }
}

/**
 * Which server the app signs in to, or null for the local app. Order: --local / LOCALCLAUDE_LOCAL=1 (local),
 * LOCALCLAUDE_ACCOUNT_URL, account.json's "server" in the data folder (for your own server), then the default.
 * End-to-end tests run the local app unless they name a server.
 */
export function accountUrl(o: { argv: string[]; env: NodeJS.ProcessEnv; userData: string }): string | null {
  if (o.argv.includes('--local') || o.env.LOCALCLAUDE_LOCAL === '1') return null
  const fromEnv = accountOrigin(o.env.LOCALCLAUDE_ACCOUNT_URL)
  if (fromEnv) return fromEnv
  if (o.env.LOCALCLAUDE_TEST_MODE || o.env.LOCALCLAUDE_FAKE_AGENT) return null
  const file = join(o.userData, 'account.json')
  if (existsSync(file)) {
    try {
      const v = JSON.parse(readFileSync(file, 'utf8')) as { server?: string }
      const fromFile = accountOrigin(v.server)
      if (fromFile) return fromFile
    } catch {
      /* fall back to the default */
    }
  }
  return DEFAULT_ACCOUNT_URL
}

/** Shown when the server can't be reached; tries again by itself. */
export function offlinePage(origin: string, reason: string): string {
  const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const host = esc(new URL(origin).host)
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="15;url=${esc(origin)}/"><title>Photon</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:15px system-ui,sans-serif;background:#faf9f5;color:#2b2a27}
@media (prefers-color-scheme:dark){body{background:#1e1e1c;color:#e8e6df}.muted{color:#a19f97}}
.card{max-width:420px;padding:24px;text-align:center}h1{font-size:20px;font-weight:600;margin:0 0 8px}.muted{color:#6f6d66;margin:0 0 20px}
a.btn{display:inline-block;padding:10px 18px;border-radius:10px;background:#c96442;color:#fff;text-decoration:none;font-weight:500}</style></head>
<body><div class="card"><h1>Can’t reach ${host}</h1><p class="muted">${esc(reason)} Photon tries again in a few seconds.</p><a class="btn" href="${esc(origin)}/">Try again</a></div></body></html>`
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
}

/** Requests the page may make of this computer, and only from your server. */
const ALLOWED_PERMISSIONS = new Set(['media', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'pointerLock'])

function lockDown(ses: Session, origin: string): void {
  ses.setPermissionRequestHandler((wc, permission, done, details) => {
    let from = ''
    try {
      from = new URL(details.requestingUrl || wc.getURL()).origin
    } catch {
      /* not a URL */
    }
    done(from === origin && ALLOWED_PERMISSIONS.has(permission))
  })
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => requestingOrigin === origin && ALLOWED_PERMISSIONS.has(permission))
  // Name the app in your devices list ("Photon app on Windows"), not "Chrome".
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|localclaude|Photon)\/\S+/gi, '') + ` PhotonDesktop/${app.getVersion()}`)
}

let win: BrowserWindow | null = null
let tray: Tray | null = null
/** Quit was chosen (tray menu, Ctrl+Q, the OS): the window really closes then. */
let quitting = false

/**
 * The tray (Windows, Linux) or menu bar (macOS) icon: Photon keeps running there when you close its window,
 * so notifications and live chats carry on. Click it to bring the window back; Quit is in its menu.
 */
function makeTray(origin: string, iconPath: string | undefined): void {
  if (tray) return
  try {
    const big = iconPath && existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty()
    const icon = big.isEmpty() ? big : big.resize({ width: process.platform === 'darwin' ? 18 : 32, height: process.platform === 'darwin' ? 18 : 32, quality: 'best' })
    tray = new Tray(icon)
  } catch {
    tray = null
    return
  }
  tray.setToolTip('Photon')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Photon', click: () => focusAccountWindow() },
      {
        label: 'New chat',
        click: () => {
          focusAccountWindow()
          void win?.webContents.loadURL(origin + '/?new=1')
        }
      },
      { type: 'separator' },
      { label: 'Quit Photon', click: () => app.quit() }
    ])
  )
  // Windows and Linux: a click opens the window (macOS opens the menu, as menu bar icons do)
  if (process.platform !== 'darwin') tray.on('click', () => focusAccountWindow())
}

/** Tell people once that closing the window leaves Photon running in the tray. */
function toldAboutTray(): boolean {
  const flag = join(app.getPath('userData'), 'tray-told')
  if (existsSync(flag)) return true
  try {
    writeFileSync(flag, String(Date.now()))
  } catch {
    /* not worth failing over */
  }
  return false
}

export function focusAccountWindow(): void {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/** Opens the account window. Links to other sites open in your browser; the window never leaves your server. */
export function openAccountWindow(origin: string, o: { testMode?: boolean; iconPath?: string } = {}): BrowserWindow {
  const ses = session.fromPartition('persist:photon-account')
  app.on('before-quit', () => (quitting = true))
  // macOS: clicking the Dock icon brings the window back
  app.on('activate', () => focusAccountWindow())
  lockDown(ses, origin)
  // stay signed in: write the sign-in cookie to disk before the app closes
  app.once('before-quit', () => void ses.cookies.flushStore())
  const stateFile = join(app.getPath('userData'), 'window-state.json')
  const state = fitToScreens(
    loadWindowState(stateFile),
    screen.getAllDisplays().map((d) => d.workArea)
  )
  win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 360,
    minHeight: 480,
    title: 'Photon',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1c' : '#faf9f5',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      session: ses,
      // a web page from your server: no Node, no preload, sandboxed
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: true,
      offscreen: !!o.testMode
    }
  })
  const w = win
  w.once('ready-to-show', () => {
    if (o.testMode) return
    if (state.maximized) w.maximize()
    w.show()
  })
  trackWindowState(w, stateFile)
  attachContextMenu(w, false)
  makeTray(origin, o.iconPath)
  // Windows shutting down or signing out: let the window close
  w.on('session-end', () => (quitting = true))
  // Closing the window hides it to the tray; Photon keeps running until you choose Quit.
  w.on('close', (e) => {
    if (quitting || !tray) return
    e.preventDefault()
    w.hide()
    if (!o.testMode && !toldAboutTray()) {
      if (process.platform === 'win32') tray.displayBalloon({ title: 'Photon is still running', content: 'Click the Photon icon to open it again, or right-click it to quit.', iconType: 'info' })
      else if (Notification.isSupported()) new Notification({ title: 'Photon is still running', body: process.platform === 'darwin' ? 'Open it again from the Dock or the menu bar.' : 'Open it again from its icon in the system tray.' }).show()
    }
  })
  w.on('focus', () => w.flashFrame(false))

  const ours = (url: string): boolean => {
    try {
      return new URL(url).origin === origin
    } catch {
      return false
    }
  }
  const outside = (url: string): void => {
    if (/^https?:\/\//.test(url) || url.startsWith('mailto:')) void shell.openExternal(url)
  }
  const wc = w.webContents
  wc.setWindowOpenHandler(({ url }) => {
    // the server's own pages (a shared chat, an artifact) open in another Photon window; anything else in your browser
    if (ours(url))
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          webPreferences: {
            session: ses,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        }
      }
    outside(url)
    return { action: 'deny' }
  })
  wc.on('did-create-window', (child) => {
    child.webContents.setWindowOpenHandler(({ url }) => (outside(url), { action: 'deny' }))
    child.webContents.on('will-navigate', (e, url) => {
      if (!ours(url)) (e.preventDefault(), outside(url))
    })
  })
  wc.on('will-navigate', (e, url) => {
    if (ours(url)) return
    e.preventDefault()
    outside(url)
  })
  wc.on('will-redirect', (e, url) => {
    if (!ours(url)) (e.preventDefault(), outside(url))
  })
  wc.on('did-fail-load', (_e, code, description, url, mainFrame) => {
    // -3 is a load that was replaced by another one, not a failure
    if (!mainFrame || code === -3 || !ours(url)) return
    void wc.loadURL(
      offlinePage(
        origin,
        description.includes('INTERNET') || description.includes('NAME_NOT_RESOLVED')
          ? 'This computer seems to be offline.'
          : `The server didn’t answer (${description}).`
      )
    )
  })
  void w.loadURL(origin + '/')
  return w
}
