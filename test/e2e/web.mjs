// End-to-end test of server mode (the browser version): starts the built app with --server and a
// scripted Claude, then drives it in a real browser with Playwright: first-time setup with 2FA,
// a chat with a streamed reply, an artifact, a permission prompt, a file upload, accounts with roles
// (an invited member and guest, what each may do), sign-out, wrong-code lockout and sign-in again. Run with `npm run test:web` (after `npm run build`).
import { spawn } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const electron = require('electron')
let chromium
try {
  ;({ chromium } = require('playwright'))
} catch {
  ;({ chromium } = await import('playwright'))
}

const PORT = 8000 + Math.floor(Math.random() * 900)
const BASE = `http://127.0.0.1:${PORT}`
const SETUP = 'e2e-setup-code'
const PASSWORD = 'correct horse battery staple'
const USER = 'partha'
const work = mkdtempSync(join(tmpdir(), 'lc-web-'))
const workspace = join(work, 'workspace')
mkdirSync(join(workspace, 'project-a'), { recursive: true })
writeFileSync(join(workspace, 'project-a', 'main.c'), '')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- TOTP, as an authenticator app computes it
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
function totp(secret, offset = 0) {
  const step = Math.floor(Date.now() / 30000) + offset
  const c = Buffer.alloc(8)
  c.writeBigUInt64BE(BigInt(step))
  const h = createHmac('sha1', b32(secret)).update(c).digest()
  const o = h[h.length - 1] & 15
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0')
}

// ---- the server
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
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
  LOCALCLAUDE_METRICS_TOKEN: 'e2e-metrics-token',
  // a pretend newer release, so the update notice shows
  LOCALCLAUDE_UPDATE_URL: 'data:application/json,' + encodeURIComponent(JSON.stringify({ tag_name: 'v99.0.0', html_url: 'https://github.com/partham20/localclaude/releases/tag/v99.0.0' })),
  CLAUDE_CONFIG_DIR: join(work, 'claude-home'),
  LOCALCLAUDE_CLAUDE_CONFIG: join(work, 'claude-config.json'),
  LOCALCLAUDE_MODS_DIR: join(work, 'mods'),
  LOCALCLAUDE_OBSIDIAN_CONFIG: join(work, 'obsidian.json')
})
const server = spawn(electron, ['--no-sandbox', '--ozone-platform=headless', '--disable-gpu', resolve('.')], { env, stdio: ['ignore', 'pipe', 'pipe'] })
let serverLog = ''
server.stdout.on('data', (d) => (serverLog += d))
server.stderr.on('data', (d) => (serverLog += d))

let browser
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

try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(BASE + '/healthz')).ok) break
    } catch {}
    if (i > 100) throw new Error('server did not start:\n' + serverLog)
    await sleep(200)
  }
  // LOCALCLAUDE_CHROME: an installed Chrome/Chromium instead of Playwright's own download (CI uses the runner's Chrome)
  browser = await chromium.launch(process.env.LOCALCLAUDE_CHROME ? { executablePath: process.env.LOCALCLAUDE_CHROME } : {})
  const context = await browser.newContext({ acceptDownloads: true })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  let secret = ''
  /** a GET from inside the signed-in page (with its cookie) */
  const get = (path) =>
    page.evaluate(async (p) => {
      const r = await fetch(p, { redirect: 'manual' })
      return { status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() }
    }, path)


  await step('the API refuses calls without a session', async () => {
    const r = await fetch(BASE + '/api/invoke', { method: 'POST', headers: { 'x-localclaude': '1', 'content-type': 'application/json' }, body: '{"ch":"sessions:list","args":[]}' })
    if (r.status !== 401) throw new Error('expected 401, got ' + r.status)
  })

  await step('first visit goes to setup; a wrong setup code is refused', async () => {
    await page.goto(BASE + '/')
    if (!page.url().endsWith('/setup')) throw new Error('not on /setup: ' + page.url())
    await page.fill('#sc', 'wrong')
    await page.fill('#pw', PASSWORD)
    await page.fill('#pw2', PASSWORD)
    await page.click('button[type=submit]')
    await page.waitForSelector('.err:has-text("setup code is wrong")')
  })

  await step('a short password is refused', async () => {
    await page.fill('#sc', SETUP)
    await page.fill('#pw', 'short')
    await page.fill('#pw2', 'short')
    await page.evaluate(() => document.querySelectorAll('input').forEach((i) => i.removeAttribute('minlength')))
    await page.click('button[type=submit]')
    await page.waitForSelector('.err:has-text("12 characters")')
  })

  await step('setup shows a QR code; a wrong code is refused, the right one finishes setup', async () => {
    await page.fill('#sc', SETUP)
    await page.fill('#user', 'Partha')
    await page.fill('#name', 'Partha M')
    await page.fill('#pw', PASSWORD)
    await page.fill('#pw2', PASSWORD)
    await page.click('button[type=submit]')
    await page.waitForSelector('.qr svg')
    secret = (await page.textContent('.secret')).replace(/\s/g, '')
    await page.fill('#code', '000000' === totp(secret) ? '111111' : '000000')
    await page.click('button[type=submit]')
    await page.waitForSelector('.err:has-text("code is wrong")')
    await page.fill('#code', totp(secret))
    await page.click('button[type=submit]')
    await page.waitForSelector('.side-new', { timeout: 20000 })
  })

  await step('the app loads with its own security headers', async () => {
    const r = await get('/')
    if (r.status !== 200 || !r.body.includes('id="root"')) throw new Error('app page not served: ' + r.status)
    const csp = r.headers['content-security-policy'] ?? ''
    if (!csp.includes("frame-ancestors 'none'") || !csp.includes("script-src 'self'")) throw new Error('missing CSP: ' + csp)
    if (r.headers['x-frame-options'] !== 'DENY') throw new Error('missing X-Frame-Options')
  })

  const send = async (text, expect) => {
    await page.waitForSelector('.composer-input')
    await page.fill('.composer-input', text)
    await page.press('.composer-input', 'Enter')
    if (expect) await page.waitForFunction((e) => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes(e)) && !document.querySelector('.send.stop'), expect)
  }

  await step('a new chat gets a streamed reply', async () => {
    await page.click('.side-new')
    await send('hello from the browser', 'Echo: hello from the browser')
    await page.waitForSelector('.session-item')
  })

  await step('an artifact shows in a sandboxed frame served by the server', async () => {
    await send('make artifact please', 'I made a demo page')
    const frame = await page.waitForSelector('.artifact-panel .artifact-frame')
    const src = await frame.getAttribute('src')
    if (!src.startsWith('/proto/artifact/view/')) throw new Error('unexpected frame src ' + src)
    const r = await get(src)
    if (r.status !== 200) throw new Error('artifact not served: ' + r.status)
    if (!(r.headers['content-security-policy'] ?? '').includes('sandbox allow-scripts')) throw new Error('artifact page is not sandboxed')
    await page.click('.artifact-head button[title="Close"]')
  })

  await step('a permission prompt can be answered', async () => {
    await send('ask permission now')
    await page.waitForSelector('.perm-card')
    await page.click('.perm-card .btn:has-text("Allow once")')
    await page.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Permission granted')) && !document.querySelector('.send.stop'))
  })

  await step('the folder picker lists the workspace and returns a choice', async () => {
    const picked = page.evaluate(() => window.api.pickFolder('Choose a folder'))
    await page.waitForSelector('[role=dialog][aria-label="Choose a folder"]')
    await page.click('[role=dialog] button:has-text("project-a")')
    await page.waitForFunction(() => document.querySelector('[role=dialog] input')?.value.endsWith('/project-a'))
    await page.click('[role=dialog] button:has-text("Choose this folder")')
    const got = await picked
    if (got !== join(workspace, 'project-a')) throw new Error('picked ' + got)
  })

  await step('files picked in the browser are uploaded to the server', async () => {
    const local = join(work, 'notes.txt')
    writeFileSync(local, 'hello upload')
    const picked = page.evaluate(() => window.api.pickFiles())
    await page.waitForSelector('[role=dialog][aria-label="Attach files"]')
    const chooser = page.waitForEvent('filechooser')
    await page.click('[role=dialog] div:has-text("Click to choose files")')
    await (await chooser).setFiles(local)
    const paths = await picked
    if (paths.length !== 1 || !paths[0].endsWith('notes.txt') || !paths[0].startsWith(join(work, 'data'))) throw new Error('uploaded to ' + JSON.stringify(paths))
  })

  await step('a save goes to the browser as a download', async () => {
    const download = page.waitForEvent('download')
    const sid = await page.evaluate(async () => (await window.api.listSessions())[0].id)
    const arts = await page.evaluate(async (s) => window.api.listArtifacts(s), sid)
    await page.evaluate(async ([s, a]) => window.api.saveArtifact(s, a, 0), [sid, arts[0].id])
    const d = await download
    if (!d.suggestedFilename()) throw new Error('no file name')
  })


  // ---- accounts: invite a member and a guest, and check what each may do
  /** a call to the app's API from inside a page, as the browser version makes it */
  const call = async (p, ch, ...args) => {
    // the sign-in and admin pages' CSP allows no fetch; the app page's does
    if (new URL(p.url()).pathname !== '/') await p.goto(BASE + '/')
    return p.evaluate(
      async ([c, a]) => {
        const r = await fetch('/api/invoke', { method: 'POST', headers: { 'content-type': 'application/json', 'x-localclaude': '1' }, body: JSON.stringify({ ch: c, args: a }) })
        if (r.status !== 200) return { ok: false, status: r.status }
        return r.json()
      },
      [ch, args]
    )
  }
  /** open an invite link in a fresh browser and finish signing up */
  const signUp = async (link, username) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    p.setDefaultTimeout(15000)
    await p.goto(link)
    await p.fill('#user', username)
    await p.fill('#pw', PASSWORD + ' ' + username)
    await p.fill('#pw2', PASSWORD + ' ' + username)
    await p.click('button[type=submit]')
    await p.waitForSelector('.qr svg')
    const s = (await p.textContent('.secret')).replace(/\s/g, '')
    await p.fill('#code', totp(s))
    await p.click('button[type=submit]')
    await p.waitForSelector('.side-new', { timeout: 20000 })
    return { c, p, secret: s }
  }
  const invite = async (role, access = '0') => {
    await page.goto(BASE + '/admin')
    await page.check(`input[name=role][value=${role}]`)
    await page.selectOption('#access', access)
    await page.fill('#note', 'for the ' + role)
    await page.click('form[action="/admin/invite"] button[type=submit]')
    return page.inputValue('#new-link')
  }
  let member, guest, adminChat

  await step('the admin page lists the admin; an invite link is shown once', async () => {
    await page.goto(BASE + '/admin')
    await page.waitForSelector('tr[data-user="partha"]:has-text("Admin")')
    const link = await invite('member')
    if (!link.startsWith(BASE + '/invite/')) throw new Error('link: ' + link)
    await page.goto(BASE + '/admin')
    if (await page.$('#new-link')) throw new Error('the link should only be shown once')
    await page.waitForSelector('td:has-text("for the member")')
    member = await signUp(link, 'sam')
    const s = await call(member.p, 'web:session')
    if (s.value?.user?.role !== 'member' || s.value.user.username !== 'sam') throw new Error('member session: ' + JSON.stringify(s))
    // the link worked once
    const again = await browser.newContext()
    const p3 = await again.newPage()
    await p3.goto(link)
    await p3.waitForSelector('h1:has-text("doesn\'t work any more")')
    await again.close()
  })

  await step("a member has their own chats and can't change sign-ins, server settings or accounts", async () => {
    adminChat = (await call(page, 'sessions:list')).value[0].id
    const list = await call(member.p, 'sessions:list')
    if (list.value.some((x) => x.id === adminChat)) throw new Error("a member sees the admin's chat")
    const read = await call(member.p, 'sessions:history', adminChat)
    if (read.ok || !/belongs to someone else/.test(read.error)) throw new Error('read: ' + JSON.stringify(read))
    const set = await call(member.p, 'settings:set', { defaultCwd: '/' })
    if (set.ok || !/Only an admin/.test(set.error)) throw new Error('settings:set: ' + JSON.stringify(set))
    const key = await call(member.p, 'consoleKey:save', 'sk-ant-api03-x')
    if (key.ok) throw new Error('a member saved a key')
    await member.p.goto(BASE + '/admin')
    await member.p.waitForSelector('.err:has-text("Only an admin")')
    // Settings shows only the sections a member can use
    await member.p.goto(BASE + '/')
    await member.p.waitForSelector('.side-new')
    await member.p.keyboard.press('Control+,')
    await member.p.waitForSelector('.settings-modal .web-role-note')
    if (await member.p.$('.modal-nav .nav-item[data-tab="deepseek"]')) throw new Error('members should not see the DeepSeek section')
  })

  await step("the terminal is a shell on the server for admins only: a member can't open or see one", async () => {
    const t = await call(page, 'terminal:open', { cwd: workspace })
    if (!t.ok) throw new Error('terminal:open: ' + JSON.stringify(t))
    const id = t.value.id
    await call(page, 'terminal:write', id, 'echo photon-$((6*7))\r')
    let shown = ''
    for (let i = 0; i < 100 && !shown.includes('photon-42'); i++) {
      await sleep(100)
      shown = (await call(page, 'terminal:attach', id)).value?.buffer ?? ''
    }
    if (!shown.includes('photon-42')) throw new Error('terminal output: ' + JSON.stringify(shown.slice(-300)))
    const open = await call(member.p, 'terminal:open', {})
    if (open.ok || !/Only an admin/.test(open.error)) throw new Error('a member opened a terminal: ' + JSON.stringify(open))
    for (const [ch, ...a] of [['terminal:attach', id], ['terminal:write', id, 'whoami\r'], ['terminal:close', id]]) {
      const r = await call(member.p, ch, ...a)
      if (r.ok) throw new Error(`a member used the admin's terminal: ${ch}`)
    }
    const list = await call(member.p, 'terminal:list')
    if (list.ok) throw new Error('a member listed terminals')
    // the higher limit for typing is only for typing
    const status = await page.evaluate(async () => (await fetch('/api/invoke', { method: 'POST', headers: { 'content-type': 'application/json', 'x-localclaude': '1', 'x-localclaude-call': 'terminal:write' }, body: JSON.stringify({ ch: 'sessions:list', args: [] }) })).status)
    if (status !== 400) throw new Error('a call sent as typing should be refused: ' + status)
    // the panel: Ctrl+` shows the admin's shell, and typing reaches it
    await page.goto(BASE + '/')
    await page.waitForSelector('.side-new')
    await page.keyboard.press('Control+Backquote')
    await page.waitForFunction(() => (document.querySelector('.terminal-panel .xterm-rows')?.textContent ?? '').includes('photon-42'), null, { timeout: 15000 })
    await page.click('.terminal-panel .xterm')
    await page.keyboard.type('echo typed-$((2+3))')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => (document.querySelector('.terminal-panel .xterm-rows')?.textContent ?? '').includes('typed-5'), null, { timeout: 15000 })
    await page.click('.terminal-tab-close')
    await page.waitForFunction(() => !document.querySelector('.terminal-tab'))
    if ((await call(page, 'terminal:list')).value.length) throw new Error('closing the tab should stop the shell')
    await page.keyboard.press('Control+Backquote')
    await page.waitForFunction(() => !document.querySelector('.terminal-panel'))
  })

  await step('a guest only sees and uses their own chats', async () => {
    const link = await invite('guest', '7')
    guest = await signUp(link, 'priya')
    const before = await call(guest.p, 'sessions:list')
    if (before.value.length) throw new Error('a guest sees other chats: ' + JSON.stringify(before.value.map((x) => x.id)))
    await guest.p.click('.side-new')
    await guest.p.waitForSelector('.composer-input')
    await guest.p.fill('.composer-input', 'hello from the guest')
    await guest.p.press('.composer-input', 'Enter')
    await guest.p.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: hello from the guest')) && !document.querySelector('.send.stop'))
    const mine = await call(guest.p, 'sessions:list')
    if (mine.value.length !== 1) throw new Error('guest chats: ' + mine.value.length)
    for (const [ch, ...args] of [['sessions:history', adminChat], ['chat:send', { sessionId: adminChat, text: 'x', attachments: [] }], ['sessions:delete', adminChat], ['projects:create', { name: 'x' }], ['web:listDir', '/'], ['chat:setMode', mine.value[0].id, 'bypassPermissions']]) {
      const r = await call(guest.p, ch, ...args)
      if (r.ok) throw new Error(`a guest could call ${ch}`)
    }
    const img = await guest.p.evaluate(async (id) => (await fetch(`/proto/artifact/view/${id}/x/0`)).status, adminChat)
    if (img !== 404) throw new Error("a guest could open another chat's artifact: " + img)
    // chats are private from admins too
    const all = await call(page, 'sessions:list')
    if (all.value.some((x) => x.id === mine.value[0].id)) throw new Error("the admin sees the guest's chat")
    await page.goto(BASE + '/admin')
    await page.waitForSelector('tr[data-user="priya"]:has-text("Guest"):has-text("Ends in 7 days")')
  })

  await step('a chat is shared to read, then to chat in; a read-only link works until revoked; settings and memory are each person’s own', async () => {
    const sam = member.p
    await sam.goto(BASE + '/')
    await sam.click('.side-new')
    await sam.waitForSelector('.composer-input')
    await sam.fill('.composer-input', 'hello from sam')
    await sam.press('.composer-input', 'Enter')
    await sam.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: hello from sam')) && !document.querySelector('.send.stop'))
    const samChat = (await call(sam, 'sessions:list')).value[0].id
    if ((await call(page, 'sessions:list')).value.some((x) => x.id === samChat)) throw new Error("the admin sees sam's chat before it's shared")
    // the admin has the app open while sam shares: the chat appears in their list without a reload
    await page.goto(BASE + '/')
    await page.waitForSelector('.side-new')
    const adminId = (await call(page, 'web:session')).value.user.id
    await sam.goto(`${BASE}/chats/${encodeURIComponent(samChat)}/share`)
    await sam.waitForSelector('h1:has-text("Share")')
    await sam.selectOption('form:has(input[name=action][value=add]) select[name=user]', adminId)
    await sam.selectOption('form:has(input[name=action][value=add]) select[name=level]', 'view')
    await sam.click('form:has(input[name=action][value=add]) button')
    await sam.waitForSelector('.ok:has-text("Shared with")')
    await sam.waitForSelector('tr[data-share="partha"] option[value=view][selected]', { state: 'attached' })
    await page.waitForSelector('.session-item .shared-tag[data-shared=view]')
    await page.click('.session-item:has(.shared-tag)')
    await page.waitForSelector('.readonly-note:has-text("shared this chat with you to read")')
    await page.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: hello from sam')))
    if (await page.$('.composer-input')) throw new Error('a read-only chat has a message box')
    const refused = await call(page, 'chat:send', { sessionId: samChat, text: 'x', attachments: [] })
    if (refused.ok || !/read only/.test(refused.error)) throw new Error('send in a read-only chat: ' + JSON.stringify(refused))
    const del = await call(page, 'sessions:delete', samChat)
    if (del.ok) throw new Error('someone else deleted the chat')
    // now to chat in
    await sam.selectOption('tr[data-share="partha"] select[name=level]', 'chat')
    await sam.click('tr[data-share="partha"] button:has-text("Save")')
    await sam.waitForSelector('tr[data-share="partha"] option[value=chat][selected]', { state: 'attached' })
    const sent = await call(page, 'chat:send', { sessionId: samChat, text: 'hi from the admin', attachments: [] })
    if (!sent.ok) throw new Error('send in a shared chat: ' + JSON.stringify(sent))
    // a read-only link, for someone without an account
    await sam.selectOption('select[name=days]', '1')
    await sam.click('form:has(input[name=action][value=link]) button')
    const link = await sam.inputValue('#new-link')
    if (!link.startsWith(BASE + '/s/')) throw new Error('link: ' + link)
    const anon = await browser.newContext()
    const ap = await anon.newPage()
    const res = await ap.goto(link)
    if (res.headers()['x-robots-tag'] !== 'noindex, nofollow') throw new Error('a shared page should not be indexed')
    await ap.waitForSelector('.msg.user:has-text("hello from sam")')
    await ap.waitForSelector('.msg.assistant:has-text("Echo: hello from sam")')
    await ap.waitForSelector('p:has-text("read only")')
    if (await ap.$('textarea, form')) throw new Error('the read-only page has a form')
    await sam.goto(`${BASE}/chats/${encodeURIComponent(samChat)}/share`)
    await sam.waitForSelector('tr[data-link]:has-text("Opened 1 time")')
    await sam.click('tr[data-link] button:has-text("Revoke")')
    await sam.waitForSelector('.ok:has-text("Link revoked")')
    await ap.goto(link)
    await ap.waitForSelector('h1:has-text("doesn\'t work any more")')
    await anon.close()
    // only the chat's owner has the share page
    const notMine = await page.goto(`${BASE}/chats/${encodeURIComponent(samChat)}/share`)
    if (notMine.status() !== 404) throw new Error('share page for someone else: ' + notMine.status())
    // stop sharing: the chat leaves the admin's list
    await sam.click('tr[data-share="partha"] button:has-text("Stop sharing")')
    await sam.waitForSelector('.ok:has-text("no longer has this chat")')
    if ((await call(page, 'sessions:list')).value.some((x) => x.id === samChat)) throw new Error('still shared')
    // the activity log has it
    await page.goto(BASE + '/admin/activity')
    await page.waitForSelector('td:has-text("Made a read-only link")')
    await page.waitForSelector('td:has-text("Shared a chat")')
    // a member's theme and memory are their own
    const adminTheme = (await call(page, 'settings:get')).value.theme
    const theme = adminTheme === 'dark' ? 'light' : 'dark'
    const mineSet = await call(sam, 'settings:set', { theme })
    if (!mineSet.ok || mineSet.value.theme !== theme) throw new Error('a member’s own theme: ' + JSON.stringify(mineSet))
    if ((await call(page, 'settings:get')).value.theme !== adminTheme) throw new Error("a member changed the admin's theme")
    if ((await call(sam, 'settings:get')).value.theme !== theme) throw new Error('the theme was not kept')
    const mem = await call(sam, 'memory:add', null, 'Sam writes firmware in C')
    if (!mem.ok) throw new Error('memory:add: ' + JSON.stringify(mem))
    if (!(await call(sam, 'memory:global')).value.some((m) => m.text === 'Sam writes firmware in C')) throw new Error("sam's memory was not kept")
    if ((await call(page, 'memory:global')).value.some((m) => m.text === 'Sam writes firmware in C')) throw new Error("sam's memory reached the admin")
    await call(sam, 'settings:set', { theme: adminTheme })
  })

  await step('the owner is a super admin: with everyone’s chats on, they see and use every chat, and it’s logged', async () => {
    const sam = member.p
    await page.goto(BASE + '/admin')
    await page.waitForSelector('tr[data-user="partha"] .badge.super:has-text("Super admin · owner")')
    if (await page.$('tr[data-user="sam"] button:has-text("Make super admin")')) throw new Error('a member can be made a super admin')
    await sam.goto(BASE + '/')
    await sam.click('.side-new')
    await sam.waitForSelector('.composer-input')
    await sam.fill('.composer-input', 'private from sam')
    await sam.press('.composer-input', 'Enter')
    await sam.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: private from sam')) && !document.querySelector('.send.stop'))
    const chat = (await call(sam, 'sessions:list')).value.find((x) => x.title?.includes('private from sam'))?.id ?? (await call(sam, 'sessions:list')).value[0].id
    // off by default: an admin like any other
    if ((await call(page, 'sessions:list')).value.some((x) => x.id === chat)) throw new Error('listed before turning it on')
    const before = await call(page, 'chat:send', { sessionId: chat, text: 'x', attachments: [] })
    if (before.ok) throw new Error('a super admin used a chat with everyone’s chats off')
    await page.goto(BASE + '/')
    await page.click('.account-menu')
    await page.click('.menu-item:has-text("Show everyone’s chats")')
    await page.waitForSelector(`.session-item .owner-tag[data-owner="sam"]`)
    await page.click('.session-item:has(.owner-tag)')
    await page.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: private from sam')))
    await page.fill('.composer-input', 'hello from the super admin')
    await page.press('.composer-input', 'Enter')
    await page.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: hello from the super admin')) && !document.querySelector('.send.stop'))
    if (!(await call(page, 'projects:list')).ok) throw new Error('projects:list')
    await page.goto(BASE + '/admin/activity')
    await page.waitForSelector('td:has-text("Opened someone else’s chat as super admin")')
    // off again: back to their own chats
    await call(page, 'settings:set', { showAllChats: false })
    if ((await call(page, 'sessions:list')).value.some((x) => x.id === chat)) throw new Error('still listed after turning it off')
    // sam still owns it and sees the super admin's message
    await sam.reload()
    await sam.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('hello from the super admin')))
  })

  await step('turning an account off signs it out at once; there is always an admin', async () => {
    const id = (await call(page, 'web:session')).value.user.id
    await page.goto(BASE + '/admin')
    await page.click('tr[data-user="priya"] form:has(input[value=disable]) button')
    await page.waitForSelector('.ok:has-text("priya is turned off")')
    // their open page loses its live connection and goes to the sign-in page by itself
    await guest.p.waitForURL(/\/login$/, { timeout: 10000 })
    await guest.p.goto(BASE + '/')
    if (!guest.p.url().endsWith('/login')) throw new Error('the guest is still signed in: ' + guest.p.url())
    await page.selectOption('tr[data-user="partha"] select[name=role]', 'member')
    await page.click('tr[data-user="partha"] form:has(select) button')
    await page.waitForSelector('.err:has-text("at least one admin")')
    // remove the member, with a confirmation step
    await page.click('tr[data-user="sam"] a:has-text("Remove")')
    await page.click('button:has-text("Remove account")')
    await page.waitForSelector('.ok:has-text("sam was removed")')
    await member.p.waitForURL(/\/login$/, { timeout: 10000 })
    if ((await call(page, 'web:session')).value.user.id !== id) throw new Error('the admin lost their session')
    await member.c.close()
    await guest.c.close()
  })

  // ---- devices: approval, naming, signing one out, blocking
  let kim, k2
  await step('with the rule on, a new device waits for an admin; the invite device is let in', async () => {
    await page.goto(BASE + '/admin/devices')
    await page.check('input[name=approveNewDevices]')
    await page.selectOption('#idleHours', '24')
    await page.click('form[action="/admin/rules"] button[type=submit]')
    await page.waitForSelector('.ok:has-text("Sign-in rules saved")')
    if ((await page.inputValue('#idleHours')) !== '24') throw new Error('idle timeout not saved')
    kim = await signUp(await invite('member'), 'kim')
    k2 = await browser.newContext()
    const p = await k2.newPage()
    p.setDefaultTimeout(15000)
    await p.goto(BASE + '/login')
    await p.fill('#user', 'kim')
    await p.fill('#pw', PASSWORD + ' kim')
    await p.fill('#code', totp(kim.secret, 1))
    await p.click('button[type=submit]')
    await p.waitForURL(/\/pending$/)
    const api = await p.evaluate(async () => (await fetch('/api/invoke', { method: 'POST', headers: { 'x-localclaude': '1' }, body: '{"ch":"sessions:list","args":[]}' }).catch(() => ({ status: 0 }))).status)
    if (api === 200) throw new Error('a waiting device could call the API')
    await page.goto(BASE + '/admin')
    await page.waitForSelector('.tabs a:has-text("1 waiting")')
    await page.goto(BASE + '/admin/devices')
    await page.click('table.pending tr[data-owner="kim"] button:has-text("Approve")')
    await page.waitForSelector('.ok:has-text("is approved")')
    // the waiting page notices by itself
    await p.waitForSelector('.side-new', { timeout: 20000 })
    k2.page = p
    // an app (VS Code) asked to sign in from a new device: after the approval it carries on to its Allow page
    const k3 = await browser.newContext()
    const p3 = await k3.newPage()
    p3.setDefaultTimeout(15000)
    const ch = createHash('sha256').update(randomBytes(40).toString('base64url')).digest('base64url')
    await p3.goto(`${BASE}/connect?` + new URLSearchParams({ client: 'vscode', redirect_uri: 'vscode://quarks-stream.photon-vscode/auth', state: 'state-pending', code_challenge: ch, code_challenge_method: 'S256', name: 'Kim laptop' }))
    await p3.waitForURL(/\/login$/)
    // the next 30-second step, so the code is a fresh one
    const kStep = Math.floor(Date.now() / 30000)
    while (Math.floor(Date.now() / 30000) === kStep) await new Promise((ok) => setTimeout(ok, 250))
    await p3.fill('#user', 'kim')
    await p3.fill('#pw', PASSWORD + ' kim')
    await p3.fill('#code', totp(kim.secret, 1))
    await p3.click('button[type=submit]')
    await p3.waitForURL(/\/pending$/)
    await p3.waitForSelector('text=/carries on signing in Photon for VS Code/')
    await page.goto(BASE + '/admin/devices')
    await page.click('table.pending tr[data-owner="kim"] button:has-text("Approve")')
    await page.waitForSelector('.ok:has-text("is approved")')
    await p3.waitForSelector('h1:has-text("Allow Photon for VS Code?")', { timeout: 20000 })
    // named, so the later steps can tell kim's devices apart
    await p3.goto(BASE + '/account')
    await p3.fill('tr:has-text("(this one)") input[name=name]', 'Third browser')
    await p3.click('tr:has-text("(this one)") button:has-text("Rename")')
    await p3.waitForSelector('.ok:has-text("Device renamed")')
    await k3.close()
  })

  await step('people name their devices and sign one out; an admin can block one', async () => {
    const p = k2.page
    await p.goto(BASE + '/account')
    await p.fill('tr:has-text("(this one)") input[name=name]', 'Second browser')
    await p.click('tr:has-text("(this one)") button:has-text("Rename")')
    await p.waitForSelector('.ok:has-text("Device renamed")')
    await p.goto(BASE + '/')
    await p.waitForSelector('.side-new')
    await kim.p.goto(BASE + '/account')
    await kim.p.waitForSelector('tr:has-text("Second browser"):has-text("Online now")')
    await kim.p.click('tr:has-text("Second browser") button:has-text("Sign out")')
    await kim.p.waitForSelector('.ok:has-text("Second browser is signed out")')
    await p.waitForURL(/\/login$/, { timeout: 10000 })
    // block kim's first browser: it's signed out at once
    await kim.p.goto(BASE + '/')
    await kim.p.waitForSelector('.side-new')
    await page.goto(BASE + '/admin/devices')
    await page.click('tr[data-owner="kim"]:not(:has-text("Second browser")):not(:has-text("Third browser")) button:has-text("Block")')
    await page.waitForSelector('.ok:has-text("is blocked")')
    await kim.p.waitForURL(/\/login$/, { timeout: 10000 })
    await page.waitForSelector('tr[data-owner="kim"]:has-text("Blocked")')
    // and the rule goes off again
    await page.uncheck('input[name=approveNewDevices]')
    await page.click('form[action="/admin/rules"] button[type=submit]')
    await page.waitForSelector('.ok:has-text("Sign-in rules saved")')
    await page.click('form[action="/admin/signout-others"] button')
    await page.waitForSelector('.ok:has-text("other session")')
    await page.goto(BASE + '/')
    await page.waitForSelector('.side-new')
    await kim.c.close()
    await k2.close()
  })

  // ---- usage: counted per person, limits warn at 80% and stop at 100%, dashboard and CSV
  await step('usage is counted per person; a limit warns, then stops messages', async () => {
    const lee = await signUp(await invite('member'), 'lee')
    await page.goto(BASE + '/admin/usage')
    // each scripted reply is 12 + 6 tokens: one reply is 90% of a 20-token limit, two are over it
    const id = (await call(lee.p, 'web:session')).value.user.id
    await page.goto(BASE + '/admin/usage')
    await page.fill(`form:has(input[name=scope][value="user:${id}"]) input[name=dailyTokens]`, '20')
    await page.click(`form:has(input[name=scope][value="user:${id}"]) button:has-text("Save")`)
    await page.waitForSelector('.ok:has-text("Limits saved for lee")')
    const p = lee.p
    await p.goto(BASE + '/')
    await p.click('.side-new')
    const say = async (text) => {
      await p.waitForSelector('.composer-input')
      await p.fill('.composer-input', text)
      await p.press('.composer-input', 'Enter')
    }
    await say('first')
    await p.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: first')) && !document.querySelector('.send.stop'))
    await say('second')
    await p.waitForSelector('text=/used 90% of today’s token limit/')
    await p.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: second')) && !document.querySelector('.send.stop'))
    const sid = (await call(p, 'sessions:list')).value[0].id
    const r = await call(p, 'chat:send', { sessionId: sid, text: 'third', attachments: [] })
    if (r.ok || !/reached today’s token limit/.test(r.error)) throw new Error('over the limit: ' + JSON.stringify(r))
    // in the app: the message stays in the box and the reason shows above it
    await say('third from the box')
    await p.waitForSelector('.send-error:has-text("reached today’s token limit")')
    if ((await p.inputValue('.composer-input')) !== 'third from the box') throw new Error('the unsent message was lost')
    // their account page shows it
    await p.goto(BASE + '/account')
    await p.waitForSelector('.qbar:has-text("Tokens today"):has-text("36 of 20")')
    // the dashboard and the CSV
    await page.goto(BASE + '/admin/usage?days=7')
    await page.waitForSelector('tr[data-row="lee"]:has-text("36")')
    await page.waitForSelector('svg.chart rect.bar')
    const download = page.waitForEvent('download')
    await page.click('a:has-text("Download CSV")')
    const csv = readFileSync(await (await download).path(), 'utf8')
    const lines = csv.trim().split(/\r?\n/).filter((l) => l.includes(',lee,'))
    if (lines.length !== 4 || !lines.some((l) => l.startsWith('20') && l.includes(',turn,lee,') && l.includes(',12,6,'))) throw new Error('CSV:\n' + csv)
    await lee.c.close()
  })

  // ---- usage by device: each device's own limit, checked alongside its owner's
  await step('usage by device: a device limit warns, then stops that device; By device lists show it', async () => {
    const ann = await signUp(await invite('member'), 'ann')
    const p = ann.p
    const mine = (await call(p, 'web:usage')).value
    const dev = mine.devices.find((d) => d.current)
    if (!dev || dev.place !== 'This computer' || mine.manage !== '/account#by-device') throw new Error('web:usage: ' + JSON.stringify(mine))
    // the admin sets 20 tokens a day on that one device
    await page.goto(BASE + '/admin/usage')
    await page.waitForSelector(`li[data-device-usage="${dev.id}"]:has-text("ann")`)
    const form = `li[data-device-usage="${dev.id}"] form:has(input[name=scope][value="device:${dev.id}"])`
    await page.click(`li[data-device-usage="${dev.id}"] summary`)
    await page.fill(`${form} input[name=dailyTokens]`, '20')
    await page.click(`${form} button:has-text("Save")`)
    await page.waitForSelector('.ok:has-text("Limits saved for")')
    await p.goto(BASE + '/')
    await p.click('.side-new')
    const say = async (text) => {
      await p.waitForSelector('.composer-input')
      await p.fill('.composer-input', text)
      await p.press('.composer-input', 'Enter')
    }
    await say('first')
    await p.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: first')) && !document.querySelector('.send.stop'))
    await say('second')
    await p.waitForSelector('text=/used 90% of this device’s token limit for today/')
    await p.waitForFunction(() => [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: second')) && !document.querySelector('.send.stop'))
    const sid = (await call(p, 'sessions:list')).value[0].id
    const r = await call(p, 'chat:send', { sessionId: sid, text: 'third', attachments: [] })
    if (r.ok || !/This device has reached its token limit for today/.test(r.error)) throw new Error('over the device limit: ' + JSON.stringify(r))
    // Settings → Usage in the app lists the device with its limit
    const after = (await call(p, 'web:usage')).value.devices.find((d) => d.id === dev.id)
    if (after.today.tokens !== 36 || after.limits[0]?.limit !== 20) throw new Error('web:usage after: ' + JSON.stringify(after))
    // their account page: By device, with the bar
    await p.goto(BASE + '/account')
    await p.waitForSelector(`li[data-device-usage="${dev.id}"]:has-text("This computer") .qbar:has-text("36 of 20")`)
    // the dashboard: the device's row, then back to the default (none), and messages go again
    await page.goto(BASE + '/admin/usage?days=7')
    await page.waitForSelector(`li[data-device-usage="${dev.id}"]:has-text("36")`)
    await page.click(`${form} button:has-text("Use default")`)
    await page.waitForSelector('.ok:has-text("Limits saved for")')
    const again = await call(p, 'chat:send', { sessionId: sid, text: 'fourth', attachments: [] })
    if (!again.ok) throw new Error('after the device limit was lifted: ' + JSON.stringify(again))
    await ann.c.close()
  })

  // ---- activity: the audit log of sign-ins, admin actions and refused calls
  await step('the activity log records sign-ins, admin actions and refused calls; wrong sign-ins are told to the owner', async () => {
    await page.goto(BASE + '/admin/activity?days=1')
    await page.waitForSelector('text=/all as they were written/')
    for (const what of ['Set up Photon', 'Made an invite link', 'Joined with an invite link', 'Turned off an account', 'Removed an account', 'Blocked a device', 'Changed the sign-in rules', 'Signed out everyone else', 'Changed usage limits', 'Message refused: usage limit reached'])
      await page.waitForSelector(`table.activity td:has-text("${what}")`)
    // sam's refused settings change, marked as worth a look, with no setting values
    await page.waitForSelector('tr.bad:has-text("sam"):has-text("Refused: not allowed for their role"):has-text("settings:set")')
    if (await page.$('table.activity:has-text("sk-ant-api03")')) throw new Error('a refused call logged its arguments')
    // filters: worth a look only, and one person
    await page.selectOption('#kind', 'problems')
    await page.click('form.filters button')
    await page.waitForSelector('table.activity td:has-text("Message refused")')
    if (await page.$('table.activity td:has-text("Made an invite link")')) throw new Error('the problems filter shows everything')
    const leeId = await page.$eval('#who option:text-is("lee")', (o) => o.value)
    await page.goto(BASE + `/admin/activity?who=${leeId}&days=7`)
    const whos = await page.$$eval('table.activity tr:not(:first-child) td:nth-child(2)', (tds) => [...new Set(tds.map((t) => t.innerText.trim()))])
    if (!whos.length || whos.some((w) => w !== 'lee' && w !== 'partha')) throw new Error('filtered by lee: ' + whos)
    const download = page.waitForEvent('download')
    await page.click('a:has-text("Download CSV")')
    const csv = readFileSync(await (await download).path(), 'utf8')
    if (!/,admin,Changed usage limits,partha,lee,20 tokens a day,/.test(csv)) throw new Error('activity CSV:\n' + csv)
    // a wrong sign-in for ana's account: she's told after her next good one, and sees where from
    const ana = await signUp(await invite('member'), 'ana')
    await ana.c.close()
    const c = await browser.newContext()
    const p = await c.newPage()
    await p.goto(BASE + '/login')
    await p.fill('#user', 'ana')
    await p.fill('#pw', 'not the password')
    await p.fill('#code', '000000')
    await p.click('button[type=submit]')
    await p.waitForSelector('.err:has-text("wrong")')
    await p.fill('#user', 'ana')
    await p.fill('#pw', PASSWORD + ' ana')
    await p.fill('#code', totp(ana.secret, 1))
    await p.click('button[type=submit]')
    await p.waitForSelector('text=/1 wrong sign-in try for your account/')
    await p.goto(BASE + '/account')
    await p.waitForSelector('table.activity tr.bad:has-text("Wrong password or code")')
    await p.waitForSelector('table.activity td:has-text("Signed in")')
    // and the admin sees the attempt under ana's name
    await page.goto(BASE + '/admin/activity?kind=signin&days=1')
    await page.waitForSelector('tr.bad:has-text("ana"):has-text("Wrong password or code")')
    await c.close()
  })

  // ---- passkeys: added with the authenticator code, then sign-in with no password (a virtual authenticator)
  await step('the Server page shows health and the update; a server backup is made and downloads only with the authenticator code; /metrics needs its token', async () => {
    await page.goto(BASE + '/admin/server')
    await page.waitForSelector('h2:has-text("Health")')
    await page.waitForSelector('tr[data-row="update"]:has-text("99.0.0 is out")')
    await page.waitForSelector('.warn:has-text("Photon 99.0.0 is available")')
    await page.waitForSelector('tr[data-row="online"]:has-text("on ")')
    // the daily backup ran at start; one more by hand
    const before = (await page.$$('tr[data-backup]')).length
    await page.click('form:has(input[name=action][value=backup]) button')
    await page.waitForSelector('.ok:has-text("Backed up")')
    const rows = await page.$$('tr[data-backup]')
    if (rows.length !== before + 1) throw new Error(`backups: ${before} then ${rows.length}`)
    const name = await rows[0].getAttribute('data-backup')
    await page.fill(`tr[data-backup="${name}"] input[name=code]`, '000000')
    await page.click(`tr[data-backup="${name}"] button`)
    await page.waitForSelector('.err:has-text("code isn’t right")')
    // another admin downloads it with their code
    const adm = await signUp(await invite('admin'), 'olu')
    // admins are told about the release in the app (once, when they open it)
    await adm.p.waitForSelector('text=/Photon 99.0.0 is available/')
    await adm.p.goto(BASE + '/admin/server')
    await adm.p.fill(`tr[data-backup="${name}"] input[name=code]`, totp(adm.secret, 1))
    const dl = adm.p.waitForEvent('download')
    await adm.p.click(`tr[data-backup="${name}"] button`)
    const zip = readFileSync(await (await dl).path())
    if (zip.readUInt32LE(0) !== 0x04034b50 || !zip.includes('web/users.json') || !zip.includes('web/audit.jsonl')) throw new Error('not a server backup')
    await adm.c.close()
    // the owner makes another admin a super admin, and stops it
    await page.goto(BASE + '/admin')
    await page.click('tr[data-user="olu"] button:has-text("Make super admin")')
    await page.waitForSelector('tr[data-user="olu"] .badge.super')
    await page.click('tr[data-user="olu"] button:has-text("Remove super admin")')
    await page.waitForSelector('tr[data-user="olu"] button:has-text("Make super admin")')
    if (await page.$('tr[data-user="olu"] .badge.super')) throw new Error('still a super admin')
    await page.goto(BASE + '/admin/activity?days=1')
    await page.waitForSelector('td:has-text("Made a super admin")')
    await page.waitForSelector('td:has-text("Downloaded a server backup")')
    // metrics: off without the token
    const no = await fetch(BASE + '/metrics')
    if (no.status !== 401) throw new Error('metrics without a token: ' + no.status)
    const m = await fetch(BASE + '/metrics', { headers: { authorization: 'Bearer e2e-metrics-token' } })
    const text = await m.text()
    if (m.status !== 200 || !/^localclaude_up 1$/m.test(text) || !/^localclaude_users\{role="admin"\} 2$/m.test(text) || !/^localclaude_update_available 1$/m.test(text)) throw new Error('metrics:\n' + text)
  })

  await step('a passkey is added with the authenticator code, signs in without a password, and stops working once removed', async () => {
    // passkeys need a site name, and an IP address isn't one: this step uses localhost
    const LOCAL = `http://localhost:${PORT}`
    const link = (await invite('member')).replace(BASE, LOCAL)
    const pat = await signUp(link, 'pat')
    const p = pat.p
    const cdp = await pat.c.newCDPSession(p)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
    await p.goto(LOCAL + '/account')
    await p.fill('#pk-name', 'Test key')
    await p.fill('#pk-code', '000000' === totp(pat.secret, 1) ? '111111' : '000000')
    await p.click('#pk-add button')
    await p.waitForSelector('#pk-add-err:has-text("code is wrong")')
    await p.fill('#pk-code', totp(pat.secret, 1))
    await p.click('#pk-add button')
    await p.waitForSelector('.ok:has-text("Passkey added")')
    await p.waitForSelector('tr[data-passkey="Test key"]:has-text("not used yet")')
    // sign out, then back in with the passkey alone
    await p.click('form[action="/logout"] button')
    await p.waitForURL(/\/login$/)
    await p.click('#pk-signin')
    await p.waitForSelector('.side-new', { timeout: 20000 })
    await p.goto(LOCAL + '/account')
    await p.waitForSelector('tr[data-passkey="Test key"]:has-text("last used")')
    await p.waitForSelector('table.activity td:has-text("Signed in with a passkey")')
    await p.waitForSelector('table.activity td:has-text("Added a passkey")')
    // the admin sees how many each person has
    await page.goto(BASE + '/admin')
    await page.waitForSelector('tr[data-user="pat"]:has-text("1 passkey")')
    // removed: the device still offers it, but it no longer signs in
    await p.click('tr[data-passkey="Test key"] button:has-text("Remove")')
    await p.waitForSelector('.ok:has-text("Test key is removed")')
    await p.click('form[action="/logout"] button')
    await p.waitForURL(/\/login$/)
    await p.click('#pk-signin')
    await p.waitForSelector('#pk-err:has-text("isn’t for an account")')
    if (!p.url().endsWith('/login')) throw new Error('signed in with a removed passkey')
    await pat.c.close()
  })

  await step('lost phone: the authenticator is set up again from the account page with the password, no old code; the old app stops working, backup codes are new, other browsers are told', async () => {
    const lo = await signUp(await invite('member'), 'lo')
    // backup codes from before
    await lo.p.goto(BASE + '/account')
    await lo.p.fill('#bc-pw', PASSWORD + ' lo')
    await lo.p.fill('#bc-code', totp(lo.secret, 1))
    await lo.p.click('form[action="/account/backup-codes"] button')
    await lo.p.waitForSelector('#backup-codes ol.codes li')
    const oldCodes = await lo.p.$$eval('#backup-codes ol.codes code', (els) => els.map((e) => e.textContent))
    // a second browser of theirs (signed in with a backup code: the phone is gone), with the app open, hears about it
    const other = await browser.newContext()
    const op = await other.newPage()
    await op.goto(BASE + '/login')
    await op.fill('#user', 'lo')
    await op.fill('#pw', PASSWORD + ' lo')
    await op.fill('#code', oldCodes[0])
    await op.click('button[type=submit]')
    await op.waitForSelector('.side-new', { timeout: 20000 })
    // the password is needed: a wrong one is refused and logged
    await lo.p.fill('#ta-pw', 'not my password at all')
    await lo.p.click('#totp-reset button')
    await lo.p.waitForSelector('.err:has-text("That password is wrong")')
    await lo.p.fill('#ta-pw', PASSWORD + ' lo')
    await lo.p.click('#totp-reset button')
    await lo.p.waitForSelector('.qr svg')
    const fresh = (await lo.p.textContent('.secret')).replace(/\s/g, '')
    if (fresh === lo.secret) throw new Error('the same secret again')
    // a code from the old app doesn't finish it
    await lo.p.fill('#code', totp(lo.secret))
    await lo.p.click('button[type=submit]')
    await lo.p.waitForSelector('.err:has-text("That code is wrong")')
    await lo.p.fill('#code', totp(fresh))
    await lo.p.click('button[type=submit]')
    await lo.p.waitForSelector('.ok:has-text("Your new authenticator is set up")')
    await lo.p.waitForSelector('#backup-codes ol.codes li')
    const newCodes = await lo.p.$$eval('#backup-codes ol.codes code', (els) => els.map((e) => e.textContent))
    if (newCodes.length !== 10 || newCodes.some((c) => oldCodes.includes(c))) throw new Error('backup codes were not made again')
    // this browser stays signed in; the page can't be opened again
    const again = await lo.p.evaluate(async () => (await fetch('/account/totp', { redirect: 'manual' })).status)
    if (again !== 302 && again !== 303 && again !== 0) throw new Error('the QR page is still there: ' + again)
    await op.waitForSelector('text=/authenticator app was changed/i', { timeout: 10000 })
    await lo.p.goto(BASE + '/account')
    await lo.p.waitForSelector('table.activity td:has-text("Set up a new authenticator app")')
    await lo.p.waitForSelector('table.activity td:has-text("setting up the authenticator again")')
    // signing in: the old app's code and the old backup codes fail, the new app's code works
    const signIn = async (code) => {
      const c = await browser.newContext()
      const p = await c.newPage()
      await p.goto(BASE + '/login')
      await p.fill('#user', 'lo')
      await p.fill('#pw', PASSWORD + ' lo')
      await p.fill('#code', code)
      await p.click('button[type=submit]')
      return { c, p }
    }
    for (const code of [totp(lo.secret, 1), oldCodes[1]]) {
      const x = await signIn(code)
      await x.p.waitForSelector('text=The username, password or code is wrong.')
      await x.c.close()
    }
    const ok = await signIn(totp(fresh, 1))
    await ok.p.waitForSelector('.side-new', { timeout: 20000 })
    await ok.c.close()
    await other.close()
    await lo.c.close()
    // the admin sees it in the activity log
    await page.goto(BASE + '/admin/activity?days=1')
    await page.waitForSelector('td:has-text("Set up a new authenticator app")')
  })

  await step('the authenticator can be set up again with a passkey instead of the password; the passkey route needs a fresh challenge', async () => {
    const LOCAL = `http://localhost:${PORT}`
    const link = (await invite('member')).replace(BASE, LOCAL)
    const pk = await signUp(link, 'pk')
    const p = pk.p
    const cdp = await pk.c.newCDPSession(p)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
    await p.goto(LOCAL + '/account')
    // no passkey yet: only the password way
    if (await p.$('#totp-pk')) throw new Error('passkey button without a passkey')
    await p.fill('#pk-name', 'Phone key')
    await p.fill('#pk-code', totp(pk.secret, 1))
    await p.click('#pk-add button')
    await p.waitForSelector('.ok:has-text("Passkey added")')
    await p.click('#totp-pk')
    await p.waitForURL(/\/account\/totp$/)
    await p.waitForSelector('.qr svg')
    const fresh = (await p.textContent('.secret')).replace(/\s/g, '')
    await p.fill('#code', totp(fresh))
    await p.click('button[type=submit]')
    await p.waitForSelector('.ok:has-text("Your new authenticator is set up")')
    await p.goto(LOCAL + '/account')
    await p.waitForSelector('table.activity td:has-text("confirmed with a passkey")')
    // the passkey route can't be used without a fresh challenge, or by a script from elsewhere
    const r = await p.evaluate(async () => (await fetch('/account/totp/passkey', { method: 'POST', headers: { 'content-type': 'application/json', 'x-localclaude': '1' }, body: '{}' })).status)
    if (r !== 400) throw new Error('passkey confirm with no challenge: ' + r)
    await pk.c.close()
  })

  await step('as a phone app: icons and the service worker load before sign-in, the app works offline-aware, a notification link opens its chat', async () => {
    for (const f of ['/icon-192.png', '/icon-maskable-512.png', '/apple-touch-icon.png', '/badge-96.png']) {
      const r = await fetch(BASE + f)
      if (r.status !== 200 || r.headers.get('content-type') !== 'image/png') throw new Error(f + ': ' + r.status)
    }
    const man = await (await fetch(BASE + '/manifest.webmanifest')).json()
    if (!man.icons.some((i) => i.purpose === 'maskable') || man.display !== 'standalone') throw new Error('manifest: ' + JSON.stringify(man))
    const sw = await fetch(BASE + '/sw.js')
    if (sw.status !== 200 || !/javascript/.test(sw.headers.get('content-type')) || !(await sw.text()).includes('showNotification')) throw new Error('sw.js')
    const off = await fetch(BASE + '/offline.html')
    if (off.status !== 200 || !(await off.text()).includes('Can’t reach Photon')) throw new Error('offline.html')
    // the service worker takes over the app
    await page.goto(BASE + '/')
    await page.waitForSelector('.side-new')
    const scope = await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.scope))
    if (scope !== BASE + '/') throw new Error('service worker scope: ' + scope)
    // with the server out of reach, opening the app shows the offline screen (not the browser's error)
    await context.setOffline(true)
    await page.goto(BASE + '/').catch(() => {})
    await page.waitForSelector('h1:has-text("Can’t reach Photon")')
    if (!(await page.$('#retry'))) throw new Error('no Try again button')
    // back online, the screen opens the app by itself
    await context.setOffline(false)
    await page.waitForSelector('.side-new')
    // a notification's link opens that chat
    const list = (await call(page, 'sessions:list')).value
    const target = list[list.length - 1]
    if (list[0].title === target.title) throw new Error('pick chats with different titles')
    await page.goto(`${BASE}/?chat=${encodeURIComponent(target.id)}`)
    await page.waitForSelector(`.session-item.active:has-text(${JSON.stringify(target.title)})`, { state: 'attached' })
    if (new URL(page.url()).search) throw new Error('the address keeps the chat link: ' + page.url())
    // notifications on this device: the server's key, then this device on and off
    const key = await call(page, 'web:push', 'key')
    if (!key.ok || Buffer.from(key.value, 'base64url').length !== 65) throw new Error('push key: ' + JSON.stringify(key))
    const fake = { endpoint: 'https://fcm.googleapis.com/e2e', keys: { p256dh: key.value, auth: Buffer.from('0123456789abcdef').toString('base64url') } }
    if (!(await call(page, 'web:push', 'on', fake, 'Mozilla/5.0 (Linux; Android 15) Chrome/130')).ok) throw new Error('push on')
    if ((await call(page, 'web:push', 'state', fake.endpoint)).value !== true) throw new Error('push state')
    await call(page, 'web:push', 'off', fake.endpoint)
    if ((await call(page, 'web:push', 'state', fake.endpoint)).value !== false) throw new Error('push off')
    // the switch is in Settings
    await page.goto(BASE + '/')
    await page.waitForSelector('.side-new')
    await page.keyboard.press('Control+,')
    await page.waitForSelector('text=Notifications on this device')
    await page.keyboard.press('Escape')
  })

  await step('on a phone-sized screen, Settings is a full-screen list, then one section with a back button', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(BASE + '/')
    await page.waitForSelector('.app')
    if (await page.$('.sidebar.overlay:not(.collapsed)')) throw new Error('the sidebar should start closed on a phone')
    await page.keyboard.press('Control+,')
    await page.waitForSelector('.settings-modal.show-list')
    const box = await (await page.$('.settings-modal')).boundingBox()
    if (box.width < 389 || box.height < 843) throw new Error('Settings is not full screen: ' + JSON.stringify(box))
    await page.click('.modal-nav .nav-item[data-tab="account"]')
    await page.waitForSelector('.settings-modal.show-detail .sheet-title:has-text("Account")')
    await page.click('.sheet-back')
    await page.waitForSelector('.settings-modal.show-list')
    await page.click('.sheet-close >> nth=0')
    await page.waitForSelector('.settings-modal', { state: 'detached' })
    // the page fits the screen: nothing wider than the phone (it would open zoomed in)
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (wide > 0) throw new Error(`the page is ${wide}px wider than the phone`)
    // Settings from the open sidebar: the sidebar closes instead of staying over the page
    await page.click('.header-actions .icon-btn[title^="Show sidebar"]')
    await page.waitForSelector('.sidebar.overlay:not(.collapsed)')
    // phones: the drawer is laid out like the Claude app's: a dock with your picture (its menu has Settings), Search and new chat
    for (const sel of ['.ph-drawer .ph-side-title', '.ph-drawer .ph-search-pill', '.ph-drawer .ph-compose', '.ph-tabbar .ph-tab.on']) await page.waitForSelector(sel)
    await page.click('.ph-drawer .account-menu > .menu-trigger')
    await page.click('.menu-pop .menu-item:has-text("Settings")')
    await page.waitForSelector('.settings-modal')
    await page.waitForSelector('.sidebar.overlay.collapsed', { state: 'attached' })
    if (await page.$('.sidebar-backdrop')) throw new Error('the sidebar backdrop stayed over Settings')
    await page.click('.sheet-close >> nth=0')
    await page.waitForSelector('.settings-modal', { state: 'detached' })
    await page.setViewportSize({ width: 1280, height: 720 })
  })

  await step('backup codes: made on the account page with the code, then one signs in without the phone, once', async () => {
    const bo = await signUp(await invite('member'), 'bo')
    await bo.p.goto(BASE + '/account')
    await bo.p.fill('#bc-pw', PASSWORD + ' bo')
    await bo.p.fill('#bc-code', totp(bo.secret, 1))
    await bo.p.click('form[action="/account/backup-codes"] button')
    await bo.p.waitForSelector('#backup-codes ol.codes li')
    const codes = await bo.p.$$eval('#backup-codes ol.codes code', (els) => els.map((e) => e.textContent))
    if (codes.length !== 10) throw new Error('codes: ' + codes)
    await bo.c.close()
    const signIn = async (code) => {
      const c = await browser.newContext()
      const p = await c.newPage()
      await p.goto(BASE + '/login')
      await p.fill('#user', 'bo')
      await p.fill('#pw', PASSWORD + ' bo')
      await p.fill('#code', code)
      await p.click('button[type=submit]')
      return { c, p }
    }
    const one = await signIn(codes[0])
    await one.p.waitForSelector('.side-new', { timeout: 20000 })
    await one.p.waitForSelector('text=/signed in with a backup code. 9 left/i')
    await one.c.close()
    const two = await signIn(codes[0])
    await two.p.waitForSelector('text=The username, password or code is wrong.')
    await two.c.close()
    await page.goto(BASE + '/admin/activity?days=1')
    await page.waitForSelector('td:has-text("Signed in with a backup code")')
  })

  await step('desktop app sync: a key made with the code reaches only its owner’s chats, and changes name what they were made on', async () => {
    const sy = await signUp(await invite('member'), 'sy')
    await sy.p.goto(BASE + '/account')
    await sy.p.fill('#sk-name', 'Test laptop')
    await sy.p.fill('#sk-code', totp(sy.secret, 1))
    await sy.p.click('form[action="/account/sync-key"] button')
    await sy.p.waitForSelector('#sync-key code.secret')
    const key = (await sy.p.textContent('#sync-key code.secret')).trim()
    if (!/^lcs_/.test(key)) throw new Error('key: ' + key)
    const call = (method, path, body, k = key) =>
      fetch(BASE + path, { method, headers: { authorization: 'Bearer ' + k, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if ((await call('GET', '/sync/v1/heads', undefined, 'lcs_' + 'x'.repeat(43))).status !== 401) throw new Error('a wrong key got in')
    const hello = await (await call('GET', '/sync/v1/hello')).json()
    if (hello.user !== 'sy') throw new Error('hello: ' + JSON.stringify(hello))
    const id = '0a1b2c3d-sync-test-chat'
    const now = Date.now()
    const chat = {
      meta: { id, title: 'From the laptop', cwd: '/etc', additionalDirs: ['/root'], permissionMode: 'bypassPermissions', createdAt: now, updatedAt: now, model: 'default' },
      history: [{ id: 'u1', role: 'user', parts: [{ kind: 'text', text: 'hello from the desktop' }] }, { id: 'a1', role: 'assistant', parts: [{ kind: 'text', text: 'hi there' }] }],
      artifacts: [],
      images: {}
    }
    const put = await call('PUT', '/sync/v1/chats/' + id, { chat })
    if (put.status !== 200) throw new Error('put: ' + put.status + ' ' + (await put.text()))
    const head = (await put.json()).head
    // it shows in their own list, never with the folder or mode the desktop sent
    await sy.p.goto(BASE + '/')
    await sy.p.waitForSelector('.sidebar >> text=From the laptop', { timeout: 20000 })
    const metas = await sy.p.evaluate(async () => (await (await fetch('/api/invoke', { method: 'POST', headers: { 'x-localclaude': '1' }, body: '{"ch":"sessions:list","args":[]}' })).json()).value)
    const m = metas.find((x) => x.id === id)
    if (!m || m.cwd === '/etc' || m.permissionMode === 'bypassPermissions' || (m.additionalDirs ?? []).length) throw new Error('meta: ' + JSON.stringify(m))
    const heads = await (await call('GET', '/sync/v1/heads')).json()
    if (heads.heads.length !== 1 || heads.heads[0].fp !== head.fp) throw new Error('heads: ' + JSON.stringify(heads))
    // a change made on an older version waits; one made on this version goes in
    chat.meta.title = 'Renamed on the laptop'
    if ((await call('PUT', '/sync/v1/chats/' + id, { chat, base: 'old' })).status !== 409) throw new Error('an old base went in')
    if ((await call('PUT', '/sync/v1/chats/' + id, { chat, base: head.fp })).status !== 200) throw new Error('the right base was refused')
    await sy.p.waitForSelector('.sidebar >> text=Renamed on the laptop')
    const got = await (await call('GET', '/sync/v1/chats/' + id)).json()
    if (got.chat.history.length !== 2 || got.chat.meta.title !== 'Renamed on the laptop') throw new Error('get: ' + JSON.stringify(got.chat.meta))
    // someone else's chats are out of reach
    if ((await call('GET', '/sync/v1/chats/' + adminChat)).status !== 403) throw new Error("reached someone else's chat")
    // deleted here: the desktop hears it at its next sync
    await sy.p.evaluate(async (cid) => fetch('/api/invoke', { method: 'POST', headers: { 'x-localclaude': '1' }, body: JSON.stringify({ ch: 'sessions:delete', args: [cid] }) }), id)
    const after = await (await call('GET', '/sync/v1/heads')).json()
    if (after.heads.length || !after.deleted.some((t) => t.id === id)) throw new Error('after delete: ' + JSON.stringify(after))
    // revoked: the key stops working
    await sy.p.goto(BASE + '/account')
    await sy.p.click('form[action="/account/sync-key"] button:has-text("Revoke")')
    await sy.p.waitForSelector('text=/can no longer sync/')
    if ((await call('GET', '/sync/v1/heads')).status !== 401) throw new Error('a revoked key still works')
    await sy.c.close()
  })

  await step('browser sign-in for apps: signed out, sign in, Allow with the code, the app trades the code once for a key; its stream hears changed chats', async () => {
    const cn = await signUp(await invite('member'), 'cn')
    // the app's side: waits on this computer for the code
    const hits = []
    let onHit = () => {}
    const app = createServer((req, res) => {
      const u = new URL(req.url, 'http://x')
      res.end('ok')
      // only the hand-back counts: the browser also asks this little server for /favicon.ico
      if (u.pathname !== '/callback') return
      hits.push(u)
      onHit()
    })
    await new Promise((ok) => app.listen(0, '127.0.0.1', ok))
    const cb = `http://127.0.0.1:${app.address().port}/callback`
    const verifier = randomBytes(40).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const link = (client, redirect = cb) =>
      `${BASE}/connect?` + new URLSearchParams({ client, redirect_uri: redirect, state: 'state-' + client, code_challenge: challenge, code_challenge_method: 'S256', name: 'E2E desk' })
    const c2 = await browser.newContext()
    const p2 = await c2.newPage()
    p2.setDefaultTimeout(15000)
    // signed out: sign in first, then back to the approve page
    await p2.goto(link('desktop'))
    await p2.waitForURL(/\/login$/)
    await p2.fill('#user', 'cn')
    await p2.fill('#pw', PASSWORD + ' cn')
    await p2.fill('#code', totp(cn.secret, 1))
    await p2.click('button[type=submit]')
    await p2.waitForSelector('h1:has-text("Allow Photon desktop app?")')
    if (!(await p2.textContent('main')).includes('E2E desk')) throw new Error('the device name is missing')
    // signed in on an approved device: Approve is enough, no second authenticator code
    if (await p2.$('#code')) throw new Error('the approve page still asks for a code')
    const got = new Promise((ok) => (onHit = ok))
    await p2.click('button[value=allow]')
    await got
    const back = hits.at(-1)
    if (back.searchParams.get('state') !== 'state-desktop' || !/^lcc_/.test(back.searchParams.get('code') ?? '')) throw new Error('hand-back: ' + back)
    const trade = (code, v = verifier) => fetch(BASE + '/connect/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, code_verifier: v }) })
    const ok = await trade(back.searchParams.get('code'))
    if (ok.status !== 200) throw new Error('token: ' + ok.status + ' ' + (await ok.text()))
    const tok = await ok.json()
    if (!/^lcs_/.test(tok.key) || tok.kind !== 'sync' || tok.user !== 'cn') throw new Error('token: ' + JSON.stringify(tok))
    if ((await trade(back.searchParams.get('code'))).status !== 400) throw new Error('a code worked twice')
    const hello = await (await fetch(BASE + '/sync/v1/hello', { headers: { authorization: 'Bearer ' + tok.key } })).json()
    if (hello.user !== 'cn') throw new Error('hello: ' + JSON.stringify(hello))
    // listed on the Account page like a pasted key
    await cn.p.goto(BASE + '/account')
    await cn.p.waitForSelector('text=E2E desk (Desktop app)')
    // the stream: a chat started in the browser is heard within seconds
    const ctl = new AbortController()
    const stream = await fetch(BASE + '/sync/v1/events', { headers: { authorization: 'Bearer ' + tok.key }, signal: ctl.signal })
    if (stream.status !== 200) throw new Error('events: ' + stream.status)
    const reader = stream.body.getReader()
    const dec = new TextDecoder()
    let text = ''
    const made = await cn.p.evaluate(async () => (await (await fetch('/api/invoke', { method: 'POST', headers: { 'x-localclaude': '1' }, body: '{"ch":"sessions:create","args":[]}' })).json()).value)
    const until = Date.now() + 10000
    while (!text.includes('event: changed') || !text.includes(made.id)) {
      if (Date.now() > until) throw new Error('no change heard: ' + text)
      const { value, done } = await Promise.race([reader.read(), new Promise((ok) => setTimeout(() => ok({ value: undefined, done: false }), 500))])
      if (done) throw new Error('the stream ended')
      if (value) text += dec.decode(value, { stream: true })
    }
    ctl.abort()
    // someone else's chats are never heard about
    if (text.includes(adminChat)) throw new Error('heard about someone else’s chat')
    // VS Code (an editor link): Approve opens nothing; the editor asks for its code and gets it
    const poll = (state, v = verifier) => fetch(BASE + '/connect/poll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state, code_verifier: v }) })
    await p2.goto(link('vscode', 'vscode://quarks-stream.photon-vscode/auth'))
    await p2.waitForSelector('h1:has-text("Allow Photon for VS Code?")')
    if ((await poll('state-vscode')).status !== 202) throw new Error('a code before Approve')
    await p2.click('button[value=allow]')
    await p2.waitForSelector('h1:has-text("Approved")')
    if (await p2.$('meta[http-equiv=refresh]')) throw new Error('the browser was sent to vscode://')
    if ((await poll('state-vscode', 'w'.repeat(43))).status !== 202) throw new Error('a wrong verifier got the code')
    const polled = await poll('state-vscode')
    const pc = polled.status === 200 ? (await polled.json()).code : ''
    if (!/^lcc_/.test(pc)) throw new Error('poll: ' + polled.status)
    const vk = await trade(pc)
    if (vk.status !== 200 || !/^lca_/.test((await vk.json()).key)) throw new Error('the polled code wasn’t traded for an app key')
    // Deny, from an editor link: the editor hears it when it asks
    await p2.goto(link('vscode', 'vscode://quarks-stream.photon-vscode/auth'))
    await p2.waitForSelector('h1:has-text("Allow Photon for VS Code?")')
    await p2.click('button[value=deny]')
    await p2.waitForSelector('h1:has-text("Not allowed")')
    const deniedPoll = await poll('state-vscode')
    if (deniedPoll.status !== 200 || (await deniedPoll.json()).error !== 'access_denied') throw new Error('deny not heard by polling')
    // Deny: the app is told, and gets no code
    const denied = new Promise((ok) => (onHit = ok))
    await p2.goto(link('vscode'))
    await p2.waitForSelector('h1:has-text("Allow Photon for VS Code?")')
    await p2.click('button[value=deny]')
    await denied
    if (hits.at(-1).searchParams.get('error') !== 'access_denied' || hits.at(-1).searchParams.get('code')) throw new Error('deny: ' + hits.at(-1))
    await p2.waitForURL(/\/callback\?/)
    // a hand-back address Photon doesn’t trust
    await p2.goto(link('vscode', 'https://evil.example/cb'))
    await p2.waitForSelector('text=/doesn’t trust/')
    await c2.close()
    // a guest can't sign apps in: the app is told why, so it stops waiting
    const gu = await signUp(await invite('guest'), 'gu')
    const refusedBack = new Promise((ok) => (onHit = ok))
    await gu.p.goto(link('vscode'))
    await refusedBack
    if (hits.at(-1).searchParams.get('error') !== 'access_denied' || !/Guest/.test(hits.at(-1).searchParams.get('error_description') ?? '')) throw new Error('guest refusal: ' + hits.at(-1))
    await gu.c.close()
    await cn.c.close()
    app.close()
  })

  await step('an app key: VS Code and the command line use the account like the browser does, until it’s revoked', async () => {
    // the client the extension and the command line use, built from its source
    const { build } = await import('esbuild')
    const out = join(work, 'photon-client.mjs')
    await build({ entryPoints: [resolve('src/shared/photonClient.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' })
    const { connectPhoton } = await import(pathToFileURL(out).href)
    const ak = await signUp(await invite('member'), 'ak')
    await ak.p.goto(BASE + '/account')
    await ak.p.fill('#ak-name', 'VS Code test')
    await ak.p.fill('#ak-code', totp(ak.secret, 1))
    await ak.p.click('form[action="/account/app-key"] button')
    await ak.p.waitForSelector('#app-key code.secret')
    const key = (await ak.p.textContent('#app-key code.secret')).trim()
    if (!/^lca_/.test(key)) throw new Error('key: ' + key)
    const refused = async (p, re, what) => {
      const e = await p.then(() => null, (err) => err)
      if (!e || !re.test(e.message)) throw new Error(`${what}: ${e ? e.message : 'went through'}`)
    }
    await refused(connectPhoton({ server: BASE, key: 'lca_' + 'x'.repeat(43) }).hello(), /wrong or was revoked/, 'a wrong key')
    // a sync key isn't an app key
    await refused(connectPhoton({ server: BASE, key: 'lcs_' + 'x'.repeat(43) }).hello(), /wrong or was revoked/, 'a sync key')
    const client = connectPhoton({ server: BASE, key })
    const who = await client.hello()
    if (who.user.username !== 'ak') throw new Error('hello: ' + JSON.stringify(who))
    const events = []
    client.api.onEvent((e) => events.push(e))
    await sleep(500)
    const chat = await client.api.createSession()
    await client.api.send({ sessionId: chat.id, text: 'hello from vs code', attachments: [] })
    let replied = false
    for (let i = 0; i < 100 && !replied; i++) {
      await sleep(100)
      replied = (await client.api.history(chat.id)).some((m) => m.role === 'assistant' && m.parts.some((p) => p.kind === 'text' && p.text.includes('Echo: hello from vs code')))
    }
    if (!replied) throw new Error('no reply')
    for (let i = 0; i < 50 && !events.some((e) => e.type === 'turn-done' && e.sessionId === chat.id); i++) await sleep(100)
    if (!events.some((e) => e.type === 'text-delta' && e.sessionId === chat.id)) throw new Error('the reply didn’t stream: ' + JSON.stringify(events.map((e) => e.type)))
    // the chat is theirs: it's in their browser's list too
    const listed = await ak.p.evaluate(async () => (await (await fetch('/api/invoke', { method: 'POST', headers: { 'x-localclaude': '1' }, body: '{"ch":"sessions:list","args":[]}' })).json()).value)
    if (!listed.some((m) => m.id === chat.id)) throw new Error('the chat isn’t in their list')
    // with the same limits as their browser
    await refused(client.api.history(adminChat), /belongs to someone else/, "someone else's chat")
    await refused(client.api.setSettings({ defaultCwd: '/' }), /Only an admin/, 'server settings')
    // ---- what Photon in VS Code uses of the server
    const api = client.api
    const until = async (what, fn) => {
      for (let i = 0; i < 100; i++) {
        const v = await fn()
        if (v) return v
        await sleep(100)
      }
      throw new Error('timed out: ' + what)
    }
    const metaOf = async (id) => (await api.listSessions()).find((m) => m.id === id)
    // Claude finished there and nobody looked: unread, until a window says it was seen
    await until('unread', async () => (await metaOf(chat.id)).unread)
    await api.updateSession(chat.id, { unread: false })
    if ((await metaOf(chat.id)).unread) throw new Error('still unread')
    // groups are theirs alone, and an unknown shape doesn't get in
    const groups = await api.saveChatGroups([{ id: 'firmware', name: ' Firmware ' }, { id: '../x', name: 'no' }])
    if (JSON.stringify(groups) !== '[{"id":"firmware","name":"Firmware"}]') throw new Error('groups: ' + JSON.stringify(groups))
    if ((await get('/')).status !== 200) throw new Error('admin page')
    const adminGroups = await page.evaluate(async () => (await (await fetch('/api/invoke', { method: 'POST', headers: { 'x-localclaude': '1' }, body: '{"ch":"groups:list","args":[]}' })).json()).value)
    if (adminGroups.length) throw new Error('groups leaked: ' + JSON.stringify(adminGroups))
    await api.updateSession(chat.id, { group: 'firmware' })
    if ((await metaOf(chat.id)).group !== 'firmware') throw new Error('not in the group')
    // a question of Claude's: a window that opens later still finds it, and the answer goes back
    await api.send({ sessionId: chat.id, text: 'ask me something', attachments: [] })
    const q = await until('the question', async () => (await api.chatActivity()).permissions.find((x) => x.sessionId === chat.id))
    if (q.toolName !== 'AskUserQuestion' || q.input.questions.length !== 2) throw new Error('question: ' + JSON.stringify(q))
    await api.respond(chat.id, q.requestId, { behavior: 'allow', updatedInput: { ...q.input, answers: { [q.input.questions[0].question]: 'Start a new block', [q.input.questions[1].question]: 'Units, COV increments' } } })
    const said = (text) => until(text, async () => (await api.history(chat.id)).some((m) => m.parts.some((x) => x.kind === 'text' && x.text.includes(text))))
    await said('You said: Start a new block; Units, COV increments')
    await until('the card goes', () => events.some((e) => e.type === 'permission-cancel' && e.requestId === q.requestId))
    // effort for this chat
    await until('idle', async () => !(await api.isRunning(chat.id)))
    await api.setEffort(chat.id, 'high')
    await api.send({ sessionId: chat.id, text: 'what effort', attachments: [], suggest: true })
    await said('Effort: high')
    // suggestions: off for the message above unless the person's Photon lets them (it does)
    const st = await until('a suggestion', async () => {
      const x = await api.chatState(chat.id)
      return x.suggestion && x
    })
    if (st.suggestion !== 'Now run the tests' || st.context?.percentage !== 12 || !st.commands?.length) throw new Error('state: ' + JSON.stringify(st))
    // a long command moves to the background, and shows until it's stopped
    await api.send({ sessionId: chat.id, text: 'long build', attachments: [] })
    const task = await until('the task', async () => (await api.chatState(chat.id)).tasks.find((x) => x.status === 'running'))
    if (!(await api.runInBackground(chat.id, task.toolUseId))) throw new Error('not moved')
    await said('goes on in the background')
    await until('idle again', async () => !(await api.isRunning(chat.id)))
    if (!(await api.chatState(chat.id)).tasks.some((x) => x.id === task.id && x.background && x.status === 'running')) throw new Error('the background task isn’t listed')
    await api.stopTask(chat.id, task.id)
    await until('stopped', async () => (await api.chatState(chat.id)).tasks.some((x) => x.id === task.id && x.status === 'stopped'))
    // a waiting message sent now
    await api.send({ sessionId: chat.id, text: 'slow one', attachments: [] })
    await api.send({ sessionId: chat.id, text: 'wait here', attachments: [] })
    await api.send({ sessionId: chat.id, text: 'jump ahead', attachments: [] })
    const queue = await api.queued(chat.id)
    await api.sendNow(chat.id, queue.find((x) => x.text === 'jump ahead').id)
    await said('Echo: wait here')
    const order = (await api.history(chat.id)).filter((m) => m.role === 'user').map((m) => m.parts[0].text).slice(-3)
    if (order.join('|') !== 'slow one|jump ahead|wait here') throw new Error('order: ' + order)
    // a fork is theirs, and carries on by itself
    await until('idle for the fork', async () => !(await api.isRunning(chat.id)))
    const fork = await api.forkChat(chat.id)
    await api.send({ sessionId: fork.id, text: 'in the fork', attachments: [] })
    await until('the fork replies', async () => (await api.history(fork.id)).some((m) => m.parts.some((x) => x.kind === 'text' && x.text === 'Echo: in the fork')))
    if ((await api.history(chat.id)).some((m) => m.parts.some((x) => x.kind === 'text' && x.text.includes('in the fork')))) throw new Error('the original changed')
    // files of the chat's folder
    const files = await api.searchFiles(chat.id, 'main.c')
    if (files[0]?.path !== 'project-a/main.c') throw new Error('main.c not found: ' + JSON.stringify(files))
    // put away: at the bottom of the web's list too, and the admin can switch it off
    await api.updateSession(fork.id, { archived: true })
    await ak.p.goto(BASE + '/')
    await ak.p.waitForSelector('.side-section.closed[data-group="Archived"]')
    await ak.p.click('[data-group="Archived"] .group-label')
    await ak.p.waitForSelector('[data-group="Archived"] .session-item:has-text("(fork)")')
    await ak.p.evaluate(async () => fetch('/api/invoke', { method: 'POST', headers: { 'x-localclaude': '1' }, body: JSON.stringify({ ch: 'settings:set', args: [{ vscode: { archiveAfter: 7, features: { vsFork: false } } }] }) }))
    const mine = (await api.getSettings()).vscode
    if (mine?.archiveAfter !== 7 || mine.features.vsFork !== false) throw new Error('settings: ' + JSON.stringify(mine))
    if (process.env.LOCALCLAUDE_E2E_SHOTS) await ak.p.screenshot({ path: join(process.env.LOCALCLAUDE_E2E_SHOTS, 'web-archived.png') })
    // the photon command, built from its source, with the same key: it carries on that chat and lists it
    const cli = join(work, 'photon.mjs')
    await build({ entryPoints: [resolve('cli/src/photon.ts')], bundle: true, platform: 'node', format: 'esm', outfile: cli, logLevel: 'silent' })
    const photon = (...args) =>
      new Promise((ok, fail) => {
        const env = { ...process.env, PHOTON_SERVER: BASE, PHOTON_KEY: key, PHOTON_CONFIG: join(work, 'cli.json'), NO_COLOR: '1' }
        const child = spawn(process.execPath, [cli, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', (d) => (stdout += d))
        child.stderr.on('data', (d) => (stderr += d))
        const timer = setTimeout(() => child.kill(), 30000)
        child.on('error', fail)
        child.on('close', (code) => {
          clearTimeout(timer)
          ok({ code, stdout, stderr })
        })
      })
    const asked = await photon('--chat', chat.id, 'hello from the terminal')
    if (asked.code !== 0 || !asked.stdout.includes('Echo: hello from the terminal')) throw new Error('photon: ' + JSON.stringify(asked))
    const cliList = await photon('chats', '--json')
    if (!JSON.parse(cliList.stdout).some((c) => c.id === chat.id)) throw new Error('photon chats: ' + cliList.stdout)
    // revoked: out at once
    await ak.p.goto(BASE + '/account')
    await ak.p.click('form[action="/account/app-key"] button:has-text("Revoke")')
    await ak.p.waitForSelector('text=/VS Code test is signed out/')
    await refused(client.api.listSessions(), /wrong or was revoked/, 'a revoked key')
    client.close()
    await page.goto(BASE + '/admin/activity?days=1')
    await page.waitForSelector('td:has-text("Made an app key")')
    await ak.c.close()
  })

  await step('the account page lists this session; sign out works', async () => {
    await page.goto(BASE + '/account')
    await page.waitForSelector('td:has-text("(this one)")')
    await page.click('form[action="/logout"] button')
    await page.waitForURL(/\/login$/)
    const r = await page.request.post(BASE + '/api/invoke', { headers: { 'x-localclaude': '1', 'content-type': 'application/json' }, data: '{"ch":"sessions:list","args":[]}' })
    if (r.status() !== 401) throw new Error('still signed in after sign-out: ' + r.status())
  })

  await step('cross-site posts are refused', async () => {
    const r = await fetch(BASE + '/login', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 'password=x&code=123456' })
    if (r.status !== 403) throw new Error('expected 403, got ' + r.status)
  })

  await step('wrong codes lock sign-in for a while', async () => {
    const ctx2 = await browser.newContext()
    const p2 = await ctx2.newPage()
    for (let i = 0; i < 5; i++) {
      await p2.goto(BASE + '/login')
      await p2.fill('#user', USER)
      await p2.fill('#pw', PASSWORD)
      await p2.fill('#code', '123456' === totp(secret) ? '654321' : '123456')
      await p2.click('button[type=submit]')
    }
    await p2.goto(BASE + '/login')
    await p2.fill('#user', USER)
    await p2.fill('#pw', PASSWORD)
    await p2.fill('#code', totp(secret, 1))
    await p2.click('button[type=submit]')
    await p2.waitForSelector('.err:has-text("Too many wrong tries")')
    await ctx2.close()
  })

  await step('after a restart the data still opens, and a shared-computer sign-in uses a browser-session cookie', async () => {
    // all tests share one address, so check sign-in itself on a fresh server process
    server.kill('SIGTERM')
    await new Promise((r) => server.once('exit', r))
    const again = spawn(electron, ['--no-sandbox', '--ozone-platform=headless', '--disable-gpu', resolve('.')], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    again.stdout.on('data', (d) => (serverLog += d))
    again.stderr.on('data', (d) => (serverLog += d))
    globalThis.again = again
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(BASE + '/healthz')).ok) break
      } catch {}
      if (i > 100) throw new Error('server did not restart')
      await sleep(200)
    }
    await page.goto(BASE + '/login')
    if (await page.isVisible('#sc')) throw new Error('setup shown again after restart')
    // the next step's code: the one used for setup can't be used twice
    const code = totp(secret, 1)
    await page.fill('#user', USER)
    await page.fill('#pw', PASSWORD)
    await page.fill('#code', code)
    await page.check('input[name=shared]')
    await page.click('button[type=submit]')
    await page.waitForSelector('.session-item', { timeout: 20000 }).catch(async (e) => {
      throw new Error(e.message + '\nPage: ' + page.url() + '\n' + (await page.innerText('body')).slice(0, 500))
    })
    const cookies = await context.cookies()
    const c = cookies.find((x) => x.name === 'lc_session')
    if (!c || c.expires !== -1) throw new Error('a shared-computer sign-in should use a browser-session cookie')
    // Lax: an installed app opened from a phone's home screen must still get it (Strict isn't sent then)
    if (!c.httpOnly || c.sameSite !== 'Lax') throw new Error('cookie flags: ' + JSON.stringify(c))
    const dev = cookies.find((x) => x.name === 'lc_device')
    if (dev && (!dev.httpOnly || dev.sameSite !== 'Lax' || dev.expires === -1)) throw new Error('device cookie flags: ' + JSON.stringify(dev))
  })
  await step('too many sign-in requests from one address are slowed down', async () => {
    // the last step: the address stays limited for a minute
    const post = () => fetch(BASE + '/login', { method: 'POST', headers: { origin: BASE, 'content-type': 'application/x-www-form-urlencoded' }, body: 'username=ghost&password=x&code=000000' })
    let limited = null
    for (let i = 0; i < 70 && !limited; i++) {
      const r = await post()
      if (r.status === 429 && r.headers.get('retry-after')) limited = await r.text()
    }
    if (!limited) throw new Error('never limited')
    if (!/Too many (requests|wrong tries)/.test(limited)) throw new Error('429 page: ' + limited.slice(0, 300))
    const r = await fetch(BASE + '/login/passkey/options', { method: 'POST', headers: { origin: BASE, 'x-localclaude': '1' } })
    if (r.status !== 429) throw new Error('the passkey route should be limited too: ' + r.status)
  })
} catch {
  failed = true
} finally {
  await browser?.close().catch(() => {})
  server.kill('SIGTERM')
  globalThis.again?.kill('SIGTERM')
  await sleep(500)
  if (failed) console.log('\n--- server log ---\n' + serverLog.split('\n').filter((l) => !/dbus|Fontconfig|NODE_OPTION/.test(l)).slice(-60).join('\n'))
  rmSync(work, { recursive: true, force: true })
  console.log(failed ? '\n✗ server-mode tests failed' : '\n✓ server-mode tests passed')
  process.exit(failed ? 1 : 0)
}
