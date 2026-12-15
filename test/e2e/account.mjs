// End-to-end test of the desktop app as installed: it opens on your Photon server's own sign-in (here a
// server-mode Photon on this computer), with no Claude sign-in or other first-run choices, signs in like
// the website, chats, keeps other sites out of its window, stays signed in after a restart, and shows a
// "can't reach" page when the server is down. Run with `npm run test:account` (after `npm run build`).
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const electronPath = require('electron')
const { _electron: electron } = require('playwright')

const PORT = 8000 + Math.floor(Math.random() * 900)
const BASE = `http://127.0.0.1:${PORT}`
const SETUP = 'e2e-setup-code'
const PASSWORD = 'correct horse battery staple'
const work = mkdtempSync(join(tmpdir(), 'lc-account-'))
const workspace = join(work, 'workspace')
mkdirSync(workspace, { recursive: true })
const desktopData = join(work, 'desktop')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function b32(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0, val = 0
  const out = []
  for (const c of s.replace(/\s/g, '')) {
    val = (val << 5) | A.indexOf(c)
    bits += 5
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}
function totp(secret) {
  const c = Buffer.alloc(8)
  c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const h = createHmac('sha1', b32(secret)).update(c).digest()
  const o = h[h.length - 1] & 15
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0')
}

const base = { ...process.env }
delete base.ELECTRON_RUN_AS_NODE
const linuxFlags = process.platform === 'linux' ? ['--no-sandbox'] : []

let server = null
let serverLog = ''
async function startServer() {
  const env = { ...base }
  delete env.DISPLAY
  Object.assign(env, {
    LOCALCLAUDE_SERVER: '1',
    LOCALCLAUDE_PORT: String(PORT),
    LOCALCLAUDE_DATA: join(work, 'data'),
    LOCALCLAUDE_SECRET: 'e2e-secret-0123456789abcdef',
    LOCALCLAUDE_SETUP_CODE: SETUP,
    LOCALCLAUDE_WORKSPACE: workspace,
    LOCALCLAUDE_FAKE_AGENT: '1',
    LOCALCLAUDE_TEST_MODE: '1',
    LOCALCLAUDE_UPDATE_CHECK: '0',
    CLAUDE_CONFIG_DIR: join(work, 'claude-home'),
    LOCALCLAUDE_CLAUDE_CONFIG: join(work, 'claude-config.json'),
    LOCALCLAUDE_MODS_DIR: join(work, 'mods')
  })
  server = spawn(electronPath, ['--no-sandbox', '--ozone-platform=headless', '--disable-gpu', resolve('.')], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  server.stdout.on('data', (d) => (serverLog += d))
  server.stderr.on('data', (d) => (serverLog += d))
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(BASE + '/healthz')).ok) return
    } catch {}
    if (i > 150) throw new Error('server did not start:\n' + serverLog)
    await sleep(200)
  }
}
async function stopServer() {
  if (!server) return
  const s = server
  server = null
  s.kill('SIGKILL')
  await new Promise((r) => (s.exitCode !== null ? r() : s.once('exit', r)))
}

/** The desktop app as people get it: pointed at the server, with its own data folder. */
async function launchDesktop() {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [...linuxFlags, resolve('.')],
    env: { ...base, LOCALCLAUDE_USER_DATA: desktopData, LOCALCLAUDE_ACCOUNT_URL: BASE }
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  return { app, page }
}

/** Quit as people do (the tray's Quit): closing windows only hides them to the tray now. */
async function quitDesktop(d) {
  if (!d) return
  const proc = d.app.process()
  const gone = proc.exitCode !== null ? Promise.resolve() : new Promise((r) => proc.once('exit', r))
  await d.app.evaluate(({ app }) => setTimeout(() => app.quit(), 0)).catch(() => {})
  const t = await Promise.race([gone.then(() => 'quit'), sleep(15000).then(() => 'stuck')])
  if (t === 'stuck') {
    proc.kill('SIGKILL')
    throw new Error('the desktop app did not quit')
  }
}

let failed = false
let n = 0
async function step(name, fn) {
  n++
  const t = Date.now()
  try {
    await fn()
    console.log(`✓ ${n}. ${name} (${Date.now() - t} ms)`)
  } catch (e) {
    console.log(`✗ ${n}. ${name}\n  ${e.stack ?? e}`)
    failed = true
    throw e
  }
}

let desktop = null
try {
  await startServer()
  desktop = await launchDesktop()
  let { page } = desktop

  await step('first launch shows the server’s own sign-in, not the old setup choices', async () => {
    await page.waitForURL((u) => u.origin === BASE && u.pathname === '/setup')
    if (await page.$('.setup-card, .method-list')) throw new Error('the old first-run setup screen showed')
    const hasApi = await page.evaluate(() => 'api' in window)
    if (hasApi) throw new Error('the server’s page got the desktop preload')
  })

  await step('it signs in like the website and the app opens', async () => {
    await page.fill('#sc', SETUP)
    await page.fill('#user', 'Partha')
    await page.fill('#name', 'Partha M')
    await page.fill('#pw', PASSWORD)
    await page.fill('#pw2', PASSWORD)
    await page.click('button[type=submit]')
    await page.waitForSelector('.qr svg')
    const secret = (await page.textContent('.secret')).replace(/\s/g, '')
    await page.fill('#code', totp(secret))
    await page.click('button[type=submit]')
    await page.waitForSelector('.side-new', { timeout: 30000 })
  })

  await step('a chat runs on the server', async () => {
    await page.click('.side-new')
    await page.fill('.composer-input', 'hello from the desktop app')
    await page.press('.composer-input', 'Enter')
    await page.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: hello from the desktop app')))
  })

  await step('the server lists this computer as the Photon app', async () => {
    const ua = await page.evaluate(() => navigator.userAgent)
    if (!ua.includes('PhotonDesktop/') || /Electron\//.test(ua)) throw new Error('user agent: ' + ua)
  })

  await step('other sites never open inside the window', async () => {
    const before = desktop.app.windows().length
    await page.evaluate(() => {
      window.open('https://example.com/popup')
      const a = document.createElement('a')
      a.href = 'https://example.com/elsewhere'
      document.body.appendChild(a)
      a.click()
    })
    await sleep(800)
    if (new URL(page.url()).origin !== BASE) throw new Error('the window left the server: ' + page.url())
    if (desktop.app.windows().length !== before) throw new Error('a window opened for another site')
  })

  await step('closing the window hides it to the tray; Photon keeps running', async () => {
    const r = await desktop.app.evaluate(async ({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      w.show()
      w.close()
      await new Promise((ok) => setTimeout(ok, 300))
      return { left: BrowserWindow.getAllWindows().length, visible: w.isDestroyed() ? null : w.isVisible() }
    })
    if (r.left !== 1 || r.visible !== false) throw new Error('the window did not hide to the tray: ' + JSON.stringify(r))
    if (!(await page.$('.side-new'))) throw new Error('the app stopped')
  })

  await step('after a restart it is still signed in', async () => {
    await quitDesktop(desktop)
    desktop = await launchDesktop()
    page = desktop.page
    await page.waitForSelector('.side-new', { timeout: 30000 })
    await page.waitForSelector('.session-item')
  })

  await step('with the server down it says so, and opens by itself once it is back', async () => {
    await stopServer()
    await page.reload().catch(() => {})
    await page.waitForFunction(() => document.body?.innerText.includes('Can’t reach'), null, { timeout: 20000 })
    await startServer()
    await page.waitForSelector('.side-new', { timeout: 40000 })
  })

  await step('a first launch while the server is down says so too, then shows the sign-in', async () => {
    await quitDesktop(desktop)
    await stopServer()
    rmSync(desktopData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    desktop = await launchDesktop()
    page = desktop.page
    await page.waitForFunction(() => document.body?.innerText.includes('Can’t reach 127.0.0.1'), null, { timeout: 20000 })
    await startServer()
    await page.click('a.btn')
    await page.waitForURL((u) => u.origin === BASE && u.pathname === '/login')
  })
} catch {
  failed = true
} finally {
  await quitDesktop(desktop).catch(() => {})
  await stopServer()
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
if (failed) {
  console.log('--- server log ---\n' + serverLog.slice(-3000))
  process.exit(1)
}
console.log('✓ the desktop app signs in to your account')
// the links opened in "your browser" (xdg-open) can outlive the app and hold this process open
process.exit(0)
