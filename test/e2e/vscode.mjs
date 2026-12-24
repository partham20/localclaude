// End-to-end test of Photon for VS Code: the built extension, run against a stand-in for VS Code's API
// (vscode-extension/test/stand-in.cjs) with its pages in a real browser, talking to the built Photon in
// server mode with a scripted Claude. Run after `npm run build`: node test/e2e/vscode.mjs
// With LOCALCLAUDE_E2E_SHOTS=<folder> it takes screenshots there instead, in light, dark and high contrast.
import { execFileSync, spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// The steps are in two parts, each with a Photon of its own, side by side: together they'd send more
// messages in a minute than Photon takes from one person.
const SHOTS = process.env.LOCALCLAUDE_E2E_SHOTS
const PART = process.env.LOCALCLAUDE_E2E_PART
if (!SHOTS && !PART) {
  execFileSync(process.execPath, ['build.mjs'], { cwd: resolve('vscode-extension'), stdio: 'ignore' })
  const run = (part) =>
    new Promise((done) => {
      const p = spawn(process.execPath, [process.argv[1]], { env: { ...process.env, LOCALCLAUDE_E2E_PART: part }, stdio: ['ignore', 'pipe', 'inherit'] })
      let out = ''
      p.stdout.on('data', (d) => (out += d))
      p.on('close', (code) => (console.log(`Part ${part}\n${out}`), done(code)))
    })
  process.exit((await Promise.all(['1', '2'].map(run))).some((c) => c !== 0) ? 1 : 0)
}
const require = createRequire(import.meta.url)
const electron = require('electron')
let chromium
try {
  ;({ chromium } = require('playwright'))
} catch {
  ;({ chromium } = await import('playwright'))
}
const ext = resolve('vscode-extension')
if (!PART) execFileSync(process.execPath, ['build.mjs'], { cwd: ext, stdio: 'ignore' })
const { start } = require(join(ext, 'test', 'stand-in.cjs'))

const PORT = 8000 + Math.floor(Math.random() * 450) + (PART === '2' ? 450 : 0)
const BASE = `http://127.0.0.1:${PORT}`
const PASSWORD = 'correct horse battery staple'
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const work = mkdtempSync(join(tmpdir(), 'lc-vsc-'))
const workspace = join(work, 'workspace')
const firmware = join(workspace, 'firmware')
mkdirSync(firmware, { recursive: true })
writeFileSync(join(firmware, 'main.c'), 'int main(void) {\n  return 0;\n}\n')
mkdirSync(join(work, 'claude-home', 'skills', 'flash-check'), { recursive: true })
writeFileSync(join(work, 'claude-home', 'skills', 'flash-check', 'SKILL.md'), '---\nname: flash-check\ndescription: Check the flash layout before a release\n---\nCheck it.\n')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function totp(secret) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const c of secret) bits += A.indexOf(c).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  return (offset = 0) => {
    const c = Buffer.alloc(8)
    c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset))
    const h = createHmac('sha1', key).update(c).digest()
    return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0')
  }
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.DISPLAY
Object.assign(env, {
  LOCALCLAUDE_SERVER: '1',
  LOCALCLAUDE_PORT: String(PORT),
  LOCALCLAUDE_DATA: join(work, 'data'),
  LOCALCLAUDE_SECRET: 'e2e-secret-0123456789abcdef',
  LOCALCLAUDE_SETUP_CODE: 'e2e-setup-code',
  LOCALCLAUDE_WORKSPACE: workspace,
  LOCALCLAUDE_FAKE_AGENT: '1',
  LOCALCLAUDE_TEST_MODE: '1',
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
let vs
let failed = false
let n = 0
async function step(name, fn) {
  n++
  const t = performance.now()
  try {
    await fn()
    if (vs?.errors.length) throw new Error('the page reported: ' + vs.errors.splice(0).join('\n'))
    console.log(`✓ ${n}. ${name} (${Math.round(performance.now() - t)} ms)`)
  } catch (e) {
    console.log(`✗ ${n}. ${name}\n  ${e.stack ?? e}`)
    if (chat) console.log('the chat said: ' + (await chat.locator('#banners, .turn:last-child').allInnerTexts().catch(() => [])).join(' | ').slice(0, 600))
    if (SHOTS && vs) for (const [i, p] of [...vs.tabs.map((x) => x.page), list].filter(Boolean).entries()) await p.screenshot({ path: join(SHOTS, `failed-${i}.png`) }).catch(() => {})
    throw e
  }
}
const ok = (v, what) => {
  if (!v) throw new Error(what)
}
const until = async (fn, what) => {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return
    await sleep(100)
  }
  throw new Error('never: ' + what)
}

/** the chat you're in, and the list */
let chat
let list
const say = async (text) => {
  await chat.fill('#input', text)
  await chat.press('#input', 'Enter')
}
const replied = (text) => chat.waitForFunction((x) => document.querySelector('.turn:last-child')?.innerText.includes(x) && !document.querySelector('.working'), text)
const row = (title) => list.locator('.row', { has: list.locator('.r-title', { hasText: title }) })
const menu = (page, label) => page.click(`.menu .m-item:has-text("${label}")`)

try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(BASE + '/healthz')).ok) break
    } catch {}
    if (i > 100) throw new Error('server did not start:\n' + serverLog)
    await sleep(200)
  }
  browser = await chromium.launch(process.env.LOCALCLAUDE_CHROME ? { executablePath: process.env.LOCALCLAUDE_CHROME } : {})
  const context = await browser.newContext({ deviceScaleFactor: 2 })
  context.setDefaultTimeout(15000)
  let key = ''
  let web

  await step('an account with an app key', async () => {
    web = await (await browser.newContext()).newPage()
    web.setDefaultTimeout(15000)
    await web.goto(BASE + '/')
    await web.fill('#sc', 'e2e-setup-code')
    await web.fill('#user', 'partha')
    await web.fill('#name', 'Partha')
    await web.fill('#pw', PASSWORD)
    await web.fill('#pw2', PASSWORD)
    await web.click('button[type=submit]')
    const code = totp((await web.textContent('.secret')).replace(/\s/g, ''))
    await web.fill('#code', code())
    await web.click('button[type=submit]')
    await web.waitForSelector('.side-new', { timeout: 20000 })
    await web.goto(BASE + '/account')
    await web.fill('#ak-name', 'VS Code')
    await web.fill('#ak-code', code(1))
    await web.click('form[action="/account/app-key"] button')
    key = (await web.textContent('#app-key code.secret')).trim()
  })

  await step('signed out, the list and the chat ask you to sign in', async () => {
    vs = await start({ ext, context, config: { server: BASE }, folder: firmware })
    list = await vs.view('photon.chats')
    await list.waitForSelector('button:has-text("Sign in with your browser")')
    ok(vs.contexts['photon.oldLook'] === false, 'the New Look’s views are on')
    vs.stop()
  })

  await step('signed in, a chat opens in a tab and gets its reply', async () => {
    vs = await start({ ext, context, config: { server: BASE }, key, folder: firmware })
    list = await vs.view('photon.chats')
    await list.waitForSelector('text=No chats yet.')
    await list.waitForFunction(() => !document.querySelector('.banner'))
    ok(vs.contexts['photon.groups'] === true, 'New group shows')
    await vs.run('photon.open')
    chat = vs.tabs[0].page
    await chat.waitForSelector('h1')
    await say('hello from VS Code')
    await replied('Echo: hello from VS Code')
    ok((await chat.locator('.bubble').innerText()) === 'hello from VS Code', 'the bubble holds the message')
    await until(() => vs.tabs[0].panel.title !== 'Photon' && vs.tabs[0].panel.title !== 'New chat', 'the tab takes the chat’s title')
    await list.waitForSelector('.row.current')
    ok(await chat.locator('.tools [data-copyturn]').count(), 'Copy under the reply')
  })

  if (SHOTS) {
    // only the pictures: with the rest, it would be more messages in a minute than Photon takes
    await step('screenshots', async () => {
      // a list as it might look on a working day
      await web.goto(BASE + '/')
      await web.waitForSelector('.side-new')
      await web.evaluate(async (cwd) => {
        const groups = [{ id: 'g-fw', name: 'Firmware' }, { id: 'g-zeno', name: 'Zeno' }]
        for (const s of await window.api.listSessions()) await window.api.deleteSession(s.id)
        await window.api.saveChatGroups(groups)
        const make = async (title, group, text) => {
          const s = await window.api.createSession(cwd)
          await window.api.updateSession(s.id, { title, group })
          if (text) await window.api.send({ sessionId: s.id, text, attachments: [] })
        }
        await make('Release notes draft', '')
        await make('Rename the build script', '')
        await make('Closures in the VM', 'g-zeno')
        await make('Parser error messages', 'g-zeno')
        await make('Flash wear counter', 'g-fw', 'check the wear counter')
        await new Promise((r) => setTimeout(r, 1200))
        await make('CAN FD bootloader retry', 'g-fw', 'ask permission')
      }, firmware)
      vs.focus(true)
      await until(async () => (await list.locator('.sec-head:has-text("Zeno")').count()) === 1, 'what changed elsewhere shows when you’re back')
      await vs.run('photon.newChat')
      await chat.waitForSelector('h1')
      await list.mouse.move(150, 700)
      await until(async () => (await list.locator('.row').count()) === 6, 'and what was deleted there is gone')
      await shots('start')
      vs.edit(join(firmware, 'bacnet_objects.c'), 'x\n'.repeat(200), 88, 140)
      await chat.click('#ctx')
      await say('Add the analog-input objects for phase B and C, and check the units match phase A.')
      await replied('The tests pass')
      await chat.click('#title')
      await chat.fill('.t-rename', 'BACnet object table')
      await chat.press('.t-rename', 'Enter')
      await list.locator('.row.current').click({ button: 'right' })
      await menu(list, 'Firmware')
      await list.mouse.move(150, 700)
      await chat.mouse.move(500, 300)
      await chat.locator('#log').evaluate((l) => (l.scrollTop = 0))
      await shots('chat')
      await say('ask me something')
      await chat.click('.ask-opt:has-text("Continue after phase B")')
      await shots('question')
      await chat.click('.ask button:has-text("Skip")')
      await replied('skipped')
      vs.set('features', { vsSuggest: true })
      await chat.press('#input', 'Control+f')
      await chat.fill('.findbar input', 'phase')
      await chat.press('.findbar input', 'Enter')
      await shots('find')
      await chat.press('.findbar input', 'Escape')
      await vs.run('photon.focusView')
      await say('long build')
      await chat.click('.task button:has-text("Run in background")')
      await replied('in the background.')
      await chat.click('.turn:last-child [data-mark]')
      await chat.click('#model')
      await shots('focus')
      await chat.press('.menu', 'Escape')
      await vs.run('photon.focusView')
      await chat.setViewportSize({ width: 420, height: 900 })
      await shots('narrow')
      await chat.setViewportSize({ width: 1040, height: 900 })
    })
  } else if (PART === '1') {
    await step('steps fold into one line, and an edit is a card that opens as a diff', async () => {
      vs.edit(join(firmware, 'main.c'), 'int main(void) {\n  return 0;\n}\n', 2, 3)
      await chat.waitForSelector('#ctx:has-text("main.c, 2 lines")')
      await chat.click('#ctx')
      await chat.waitForSelector('#refs .ref:has-text("main.c:2-3")')
      ok(await chat.locator('#ctx').isHidden(), 'what was added isn’t offered again')
      await say('Add the analog-input objects for phase B and C, and check the units match phase A.')
      await replied('The tests pass')
      const last = chat.locator('.turn:last-child')
      await last.locator('.bubble .ref:has-text("main.c:2-3")').waitFor()
      ok(!(await last.locator('.bubble').innerText()).includes('```'), 'the code is a chip, not text')
      const steps = last.locator('.steps').first()
      ok(/Read 4 files, ran 2 commands/.test(await steps.innerText()), 'steps: ' + (await steps.innerText()))
      await steps.locator('summary').first().click()
      await until(async () => (await last.locator('.step-list > *').count()) === 6, 'six steps inside')
      await last.locator('.step-list > details').nth(4).locator('summary').click()
      await last.locator('.step-list pre:has-text("UNITS_VOLTS")').waitFor()
      await steps.locator('summary').first().click()
      const card = last.locator('.card.edit')
      ok(/\+18 −1/.test(await card.innerText()), 'counts: ' + (await card.innerText()).slice(0, 80))
      ok((await card.locator('tr').count()) === 12, 'only the first lines show')
      await card.locator('.card-more').click()
      await until(async () => (await card.locator('tr').count()) === 21, 'then all of them')
      await card.locator('.card-more').click()
      await card.locator('button:has-text("Open diff")').click()
      await until(() => vs.diffs.length === 1, 'the diff opens')
      ok(/MILLIVOLTS/.test(vs.diffs[0].before) && !/MILLIVOLTS/.test(vs.diffs[0].after), 'before and after')
      await last.locator('code.path').click()
      await until(() => vs.said.some((x) => /isn’t on this computer/.test(x)), 'a file that isn’t here says so')
      ok((await chat.locator('#meter').innerText()) === '12%', 'the context meter')
    })

    await step('Claude’s questions: pick, type your own, go back, submit', async () => {
      await say('ask me something')
      await chat.waitForSelector('.ask:has-text("Which object numbers should phase C use?")')
      await until(async () => /Needs you: answer a question/.test(await list.locator('.row.current').innerText()), 'the list says so')
      ok(vs.badge('photon.chats') === 1, 'the badge counts it')
      await chat.waitForSelector('.working:has-text("Waiting for your answer")')
      ok(await chat.locator('.ask .primary').isDisabled(), 'Next waits for an answer')
      await chat.click('.ask-opt:has-text("Continue after phase B")')
      await chat.fill('.ask-own', 'Start at 400')
      ok(!(await chat.locator('.ask-opt.on').count()), 'your own answer replaces the pick')
      await chat.press('.ask-own', 'Enter')
      await chat.waitForSelector('.ask:has-text("What else should I check?")')
      await chat.click('.ask button:has-text("Back")')
      ok((await chat.inputValue('.ask-own')) === 'Start at 400', 'the answer is kept')
      await chat.click('.ask-opt:has-text("Continue after phase B")')
      await chat.click('.ask button:has-text("Next")')
      await chat.click('.ask-opt:has-text("Units")')
      await chat.click('.ask-opt:has-text("COV increments")')
      await chat.click('.ask button:has-text("Submit")')
      await replied('You said: Continue after phase B; Units, COV increments')
      await chat.waitForSelector('.card.asked:has-text("Which object numbers should phase C use?")')
      ok(!(await chat.locator('.ask').count()), 'the card is gone')
    })

    await step('a plan: ask for a change, then approve it', async () => {
      await say('make a plan')
      await chat.waitForSelector('.ask.plan li:has-text("Add the phase C objects")')
      await chat.fill('.ask .ask-own', 'Also update the docs')
      await chat.click('.ask button:has-text("Send the change")')
      await replied('Changing the plan: Also update the docs')
      await say('make a plan')
      await chat.click('.ask button:has-text("Approve and edit")')
      await replied('Plan approved.')
      await chat.waitForSelector('#mode:has-text("Auto-edit")')
      await chat.waitForSelector('.card.planned:has-text("Approved")')
    })

    await step('a command to allow: 1 says yes', async () => {
      await say('ask permission')
      await chat.waitForSelector('.perm pre:has-text("echo hi")')
      await until(async () => /Needs you: allow a command/.test(await list.locator('.row.current').innerText()), 'the list says so')
      await chat.press('#input', '1')
      await replied('Permission granted')
      await say('ask permission')
      await chat.waitForSelector('.perm')
      await chat.fill('#input', 'use printf')
      await chat.click('.perm .ask-opt:has-text("No, and")')
      await replied('Permission denied.')
      ok((await chat.inputValue('#input')) === '', 'the reason went along')
    })

    await step('messages wait their turn: edit, send now, remove, and Stop gives them back', async () => {
      await say('slow one')
      await chat.waitForSelector('.working')
      await say('first in line')
      await say('second in line')
      await chat.waitForSelector('.waits:has-text("Next: first in line")')
      await chat.waitForSelector('.waits:has-text("Then: second in line")')
      await chat.click('.waits:has-text("second") button:has-text("Edit")')
      await until(async () => (await chat.inputValue('#input')) === 'second in line' && (await chat.locator('.waits').count()) === 1, 'it’s back in the box')
      await chat.click('.waits button:has-text("Send now")')
      await replied('Echo: first in line')
      ok((await chat.inputValue('#input')) === 'second in line', 'what you were writing stays')
      await chat.fill('#input', '')
      await say('slow two')
      await chat.waitForSelector('.working')
      await say('third in line')
      await say('@/work/a.c then the fourth')
      await chat.waitForSelector('.waits:has-text("fourth")')
      await chat.click('.waits:has-text("fourth") button:has-text("Remove")')
      await until(async () => (await chat.locator('.waits').count()) === 1, 'removed')
      await chat.press('#input', 'Escape')
      await until(async () => (await chat.inputValue('#input')) === 'third in line', 'Stop gives the waiting message back')
      ok(!(await chat.locator('.waits').count()), 'nothing waits any more')
      await chat.fill('#input', '')
    })

    await step('a second chat: unread until you look, found by its messages, grouped, archived', async () => {
      await vs.run('photon.newChat')
      await chat.waitForSelector('h1')
      await say('slow walrus counting')
      await chat.waitForSelector('.working')
      // you go and look at the first chat meanwhile
      await row('hello from').click()
      await chat.waitForFunction(() => document.querySelector('.turn .bubble')?.textContent === 'hello from VS Code')
      ok(vs.tabs.length === 1, 'the same tab is used again')
      await list.waitForSelector('.row.unread:has-text("Done, not opened yet")', { timeout: 15000 })
      await list.click('.f:has-text("Needs you")')
      ok((await list.locator('.row').count()) === 1, 'the filter shows only that one')
      await row('slow walrus').click()
      await until(async () => !(await list.locator('.row.unread').count()), 'opened, it’s read')
      await list.waitForSelector('text=Nothing needs you.')
      await list.click('.f:has-text("All")')
      await list.fill('#q', 'MILLIVOLTS'.toLowerCase().slice(0, 10))
      await until(async () => (await list.locator('.row').count()) === 1 && /millivolts/.test(await list.locator('.row').innerText()), 'found by what was said')
      await list.click('#clear')
      // groups
      await vs.run('photon.newGroup')
      await list.waitForSelector('#group-name')
      await list.fill('#group-name', 'Firmware')
      await list.press('#group-name', 'Enter')
      await list.waitForSelector('.sec-head:has-text("Firmware")')
      await row('hello from').click({ button: 'right' })
      await menu(list, 'Firmware')
      const firmwareSec = list.locator('.sec', { has: list.locator('.sec-name', { hasText: 'Firmware' }) })
      await until(async () => (await firmwareSec.locator('.row').count()) === 1, 'the chat moved')
      await row('slow walrus').dragTo(firmwareSec.locator('.sec-head'))
      await until(async () => (await firmwareSec.locator('.row').count()) === 2, 'dragging works too')
      await firmwareSec.locator('.sec-head').click()
      ok((await firmwareSec.locator('.row').count()) === 0, 'folded')
      await firmwareSec.locator('.sec-head').click()
      // archive and rename
      await row('slow walrus').click({ button: 'right' })
      await menu(list, 'Archive')
      await until(async () => (await firmwareSec.locator('.row').count()) === 1, 'archived')
      ok(!(await row('slow walrus').count()), 'the archive starts folded')
      await list.click('.sec-head:has-text("Archived")')
      await row('slow walrus').click({ button: 'right' })
      await menu(list, 'Bring back')
      await until(async () => (await firmwareSec.locator('.row').count()) === 2, 'back in its group')
      await row('slow walrus').click({ button: 'right' })
      await menu(list, 'Rename')
      await list.fill('#rename', 'Flash wear counter')
      await list.press('#rename', 'Enter')
      await until(async () => (await chat.locator('#title').innerText()) === 'Flash wear counter', 'the open chat takes the name')
      // the server has it all: another device sees the same
      await web.goto(BASE + '/')
      await web.waitForSelector('.session-item:has-text("Flash wear counter")')
    })

    await step('delete asks first', async () => {
      await vs.run('photon.newChat')
      await say('throw me away')
      await replied('Echo: throw me away')
      await row('throw me').click({ button: 'right' })
      await menu(list, 'Delete')
      await list.click('.ask-del button:has-text("Keep")')
      await row('throw me').click({ button: 'right' })
      await menu(list, 'Delete')
      await list.click('.ask-del button:has-text("Delete")')
      await until(async () => !(await row('throw me').count()), 'gone')
    })

    await step('the menus: context, width, moving to the side bar', async () => {
      await row('hello from').click()
      await chat.waitForSelector('.turn')
      await chat.click('#meter')
      await chat.waitForSelector('.menu:has-text("tokens used")')
      await menu(chat, 'Compact')
      await chat.waitForSelector('.u-text.cmdline:has-text("/compact")')
      await chat.waitForFunction(() => !document.querySelector('.working'))
      await chat.click('[data-act="more"]')
      await menu(chat, 'Wide')
      await until(() => chat.evaluate(() => document.body.dataset.width === 'wide'), 'wider')
      ok(vs.config.chatWidth === 'wide', 'and kept in the settings')
      vs.set('chatWidth', undefined)
      await chat.click('#title')
      await chat.fill('.t-rename', 'BACnet object table')
      await chat.press('.t-rename', 'Enter')
      await row('BACnet object table').waitFor()
      await chat.press('#input', '/')
      await chat.waitForSelector('.menu .m-item:has-text("/flash-check")')
      await chat.press('#input', 'Escape')
      ok(await chat.locator('.menu').isHidden(), 'Esc closes the menu')
      await chat.type('#input', 'fla')
      await chat.press('#input', 'Tab')
      ok((await chat.inputValue('#input')) === '/flash-check ', 'Tab takes the command')
      await chat.fill('#input', '')
    })

    await step('switches: in VS Code, and in Photon’s own settings', async () => {
      vs.set('features', { vsContext: false, vsGroups: false })
      await until(() => chat.locator('#meter').isHidden(), 'no meter')
      await until(async () => !(await list.locator('.sec-head:has-text("Firmware")').count()), 'no groups')
      ok(vs.contexts['photon.groups'] === false, 'New group is gone')
      vs.set('features', undefined)
      await until(() => chat.locator('#meter').isVisible(), 'back')
      // off for you everywhere (Settings → VS Code on your Photon)
      await web.evaluate(async () => {
        await window.api.setSettings({ vscode: { features: { vsGroups: false, vsNewLook: true } } })
      })
      vs.stale()
      vs.focus(false)
      vs.focus(true)
      await until(async () => !(await list.locator('.sec-head:has-text("Firmware")').count()), 'coming back to VS Code picks it up')
      await web.evaluate(() => window.api.setSettings({ vscode: { features: {} } }))
      vs.stale()
      vs.focus(true)
      await list.waitForSelector('.sec-head:has-text("Firmware")')
    })

    await step('the design before still works, and takes Claude’s questions now', async () => {
      vs.set('newLook', false)
      chat = vs.tabs[0].page
      await chat.waitForSelector('.shell:not(.look) .composer')
      ok(vs.contexts['photon.oldLook'] === true, 'the views change with it')
      await chat.waitForSelector('.b.user')
      await say('ask me something')
      await chat.click('.ask-opt:has-text("Start a new block")')
      await chat.click('.ask button:has-text("Next")')
      await chat.click('.ask-opt:has-text("Units")')
      await chat.click('.ask button:has-text("Submit")')
      await chat.waitForSelector('text=You said: Start a new block; Units')
      vs.set('newLook', true)
      await chat.waitForSelector('.shell.look .turn')
      vs.set('newLook', undefined)
    })

    await step('an older Photon: what it doesn’t know stays hidden, the rest works', async () => {
      vs.stop()
      for (const t of [...vs.tabs]) await t.page.close()
      await list.close()
      const real = globalThis.fetch
      const refused = []
      const NEW = /^(sessions:activity|chat:(state|sendNow|setEffort|fork|background|stopTask)|groups:|files:search)/
      globalThis.fetch = async (url, o) => {
        const r = await real(url, o)
        if (String(url).endsWith('/client/v1/hello')) {
          const j = await r.json()
          j.version = '1.34.5'
          for (const k of Object.keys(j.features.features)) if (/^vs[A-Z]/.test(k)) delete j.features.features[k]
          return new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        const ch = /"ch":"([^"]+)"/.exec(String(o?.body ?? ''))?.[1]
        if (ch && NEW.test(ch)) refused.push(ch)
        return r
      }
      vs = await start({ ext, context, config: { server: BASE, newLook: true }, key, folder: firmware })
      list = await vs.view('photon.chats')
      await list.waitForSelector('.row')
      ok(!(await list.locator('.sec-head:has-text("Firmware")').count()), 'no groups')
      await vs.run('photon.open')
      chat = vs.tabs[0].page
      await chat.waitForSelector('h1')
      await say('slow old server')
      await chat.waitForSelector('.working')
      await say('waits here too')
      await chat.waitForSelector('.waits:has-text("waits here too")')
      ok(!(await chat.locator('.waits button:has-text("Send now")').count()), 'no Send now')
      await replied('Echo: waits here too')
      globalThis.fetch = real
      ok(!refused.length, 'it was asked for ' + refused.join(', '))
    })
  } else {
    await step('three chats, one in a group', async () => {
      await say('Add the analog-input objects for phase B and C, and check the units match phase A.')
      await replied('The tests pass')
      await say('and phase C?')
      await replied('Echo: and phase C?')
      await chat.click('#title')
      await chat.fill('.t-rename', 'BACnet object table')
      await chat.press('.t-rename', 'Enter')
      await web.goto(BASE + '/')
      await web.waitForSelector('.side-new')
      await web.evaluate(async (cwd) => {
        await window.api.saveChatGroups([{ id: 'g-fw', name: 'Firmware' }])
        for (const [title, group] of [['Flash wear counter', 'g-fw'], ['Release notes', '']]) {
          const s = await window.api.createSession(cwd)
          await window.api.updateSession(s.id, { title, group })
        }
      }, firmware)
      vs.focus(true)
      await list.waitForSelector('.sec-head:has-text("Firmware")')
      await row('BACnet object table').waitFor()
    })

    await step('find, focus view, and from one message or chat to the next', async () => {
      const top = (i) => chat.locator('.turn').nth(i).evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector('#log').getBoundingClientRect().top))
      await chat.press('#input', 'Control+f')
      await chat.fill('.findbar input', 'phase')
      await until(async () => /^\d+ of \d+$/.test(await chat.locator('.f-count').innerText()), 'it counts them')
      const [first, all] = (await chat.locator('.f-count').innerText()).split(' of ').map(Number)
      ok(all >= 5, 'found ' + all)
      await chat.press('.findbar input', 'Enter')
      ok((await chat.locator('.f-count').innerText()) === `${(first % all) + 1} of ${all}`, 'Enter goes to the next one')
      ok((await chat.evaluate(() => CSS.highlights.get('found').size)) === all, 'they’re marked')
      // over a word in bold
      await chat.fill('.findbar input', 'had millivolts. I made')
      await until(async () => (await chat.locator('.f-count').innerText()) === '1 of 1', 'across bold words')
      await chat.fill('.findbar input', 'no such words')
      await chat.waitForSelector('.findbar.none:has-text("No results")')
      await chat.press('.findbar input', 'Escape')
      ok(!(await chat.locator('.findbar').count()) && !(await chat.evaluate(() => CSS.highlights.has('found'))), 'Esc closes it')
      ok(await chat.evaluate(() => document.activeElement?.id === 'input'), 'and you can type again')
      // your messages, in a window short enough to scroll
      await chat.setViewportSize({ width: 1040, height: 460 })
      await sleep(200) // the resize keeps you at the end first
      await chat.locator('#log').evaluate((l) => (l.scrollTop = 0))
      await vs.run('photon.nextPrompt')
      await until(async () => Math.abs(await top(1)) < 3, 'the second message is at the top')
      await vs.run('photon.nextPrompt')
      await until(() => chat.locator('#log').evaluate((l) => l.scrollHeight - l.scrollTop - l.clientHeight < 3), 'then the third, as far as the end lets it')
      await vs.run('photon.previousPrompt')
      await until(async () => Math.abs(await top(1)) < 3, 'and back')
      // only words
      ok(await chat.locator('.steps').first().isVisible(), 'steps show')
      await vs.run('photon.focusView')
      await until(async () => !(await chat.locator('.steps').first().isVisible()) && !(await chat.locator('.card.edit').first().isVisible()), 'steps and edits are hidden')
      ok(await chat.locator('.r').first().isVisible(), 'the replies stay')
      await chat.click('#focusing')
      await until(() => chat.locator('.steps').first().isVisible(), 'back again')
      // chats, in the list’s order
      const order = await list.locator('.row .r-title').allInnerTexts()
      const here = order.indexOf('BACnet object table')
      const by = here < order.length - 1 ? 1 : -1
      await vs.run(by > 0 ? 'photon.nextChat' : 'photon.previousChat')
      await until(async () => (await chat.locator('#title').innerText()) === order[here + by], 'the chat beside it in the list')
      await vs.run(by > 0 ? 'photon.previousChat' : 'photon.nextChat')
      await until(async () => (await chat.locator('#title').innerText()) === 'BACnet object table', 'and back')
      await chat.waitForSelector('.turn')
    })

    await step('under a reply: bookmark, quote, fork, try again', async () => {
      const second = chat.locator('.turn').nth(1)
      await second.hover()
      await second.locator('[data-mark]').click()
      await second.locator('[data-mark].marked').waitFor()
      await chat.click('[data-act="more"]')
      ok(/Bookmarks[\s\S]*Phase A uses volts and amps/i.test(await chat.locator('.menu').innerText()), 'it’s in the menu')
      await menu(chat, 'Phase A uses')
      await until(async () => Math.abs(await second.evaluate((el) => el.getBoundingClientRect().top - document.querySelector('#log').getBoundingClientRect().top)) < 3, 'and goes there')
      await second.locator('.r b').first().dblclick()
      await chat.click('.quote')
      ok((await chat.inputValue('#input')) === '> millivolts\n\n', 'quoted: ' + (await chat.inputValue('#input')))
      await chat.fill('#input', '')
      await chat.setViewportSize({ width: 1040, height: 900 })
      const before = await chat.locator('.turn').count()
      await chat.locator('.turn').nth(0).hover()
      await chat.locator('.turn').nth(0).locator('[data-fork]').click()
      await until(async () => (await chat.locator('#title').innerText()) === 'BACnet object table (fork)', 'the copy opens')
      await until(async () => (await chat.locator('.turn').count()) === 1, 'up to that reply')
      await list.waitForSelector('.row.current:has-text("(fork)")')
      await say('on from here')
      await replied('Echo: on from here')
      await say('slow to fail')
      await chat.waitForSelector('.working')
      await chat.press('#input', 'Escape')
      await chat.click('.turn:last-child [data-again]:has-text("Try again")')
      await replied('Echo: slow to fail')
      ok((await chat.locator('.turn').count()) === 3, 'the message isn’t there twice')
      await row('BACnet object table').filter({ hasNotText: '(fork)' }).click()
      await until(async () => (await chat.locator('.turn').count()) === before, 'the first chat is as it was')
      ok(await second.locator('[data-mark].marked').count(), 'with its bookmark')
    })

    await step('effort, a suggested message, background work and notifications', async () => {
      vs.set('features', { vsSuggest: true, vsNotify: true })
      await chat.click('#model')
      ok(/Effort[\s\S]*Low[\s\S]*Medium[\s\S]*High/i.test(await chat.locator('.menu').innerText()), 'efforts: ' + (await chat.locator('.menu').innerText()))
      await menu(chat, 'High')
      await until(async () => /· High$/.test(await chat.locator('#model').innerText()), 'it shows')
      await say('what effort')
      await replied('Effort: high')
      await chat.waitForFunction(() => document.querySelector('#input').placeholder === 'Now run the tests')
      await chat.press('#input', 'Tab')
      ok((await chat.inputValue('#input')) === 'Now run the tests', 'Tab takes it')
      await chat.fill('#input', '')
      await say('long build')
      await chat.waitForSelector('.task:has-text("Running: Build the firmware")')
      await chat.click('.task button:has-text("Run in background")')
      await replied('The build goes on in the background.')
      await chat.waitForSelector('.task:has-text("In the background: Build the firmware")')
      await chat.click('.task button:has-text("Stop")')
      await until(async () => !(await chat.locator('.task').count()), 'stopped')
      ok(!vs.said.some((x) => /BACnet object table” is done/.test(x)), 'nothing about the chat you’re looking at')
      // away from the chat, it tells you
      await say('slow while you’re elsewhere')
      await chat.waitForSelector('.working')
      await row('Flash wear counter').click()
      await until(async () => (await chat.locator('#title').innerText()) === 'Flash wear counter', 'another chat')
      vs.press = 'Open'
      await until(() => vs.said.some((x) => x === 'Photon: “BACnet object table” is done.'), 'it says so')
      await until(async () => (await chat.locator('#title').innerText()) === 'BACnet object table', 'and Open goes there')
      vs.press = undefined
      vs.set('features', undefined)
    })

    await step('an edit to allow opens on the whole file, and all changes open in one tab', async () => {
      ok(/^\+18\s*−1\s*1 file$/.test((await chat.locator('#changed').innerText()).trim()), 'the header counts: ' + (await chat.locator('#changed').innerText()))
      await say('ask to edit main.c')
      await chat.waitForSelector('.perm:has-text("Make this edit to main.c?")')
      await chat.click('.perm button:has-text("Open diff")')
      await until(() => vs.diffs.length === 1, 'a diff')
      ok(vs.diffs[0].before === 'int main(void) {\n  return 0;\n}\n' && vs.diffs[0].after === 'int main(void) {\n  return run();\n}\n', 'of the whole file: ' + JSON.stringify(vs.diffs[0]))
      await chat.press('#input', '1')
      await replied('Edited main.c.')
      await until(async () => /^\+19\s*−2\s*2 files$/.test((await chat.locator('#changed').innerText()).trim()), 'both files count')
      await chat.click('#changed')
      await until(() => vs.changes?.files.length === 2, 'one tab with both')
      ok(vs.changes.files.some((f) => /main\.c$/.test(f.path) && /return run/.test(f.after)), 'with what changed')
      vs.old = true
      vs.diffs.length = 0
      await chat.click('#changed')
      await until(() => vs.diffs.length === 1 && vs.offered?.length === 2, 'an older VS Code asks which one')
      vs.old = false
    })

    await step('typing @ finds files, there and here', async () => {
      mkdirSync(join(firmware, 'src', 'drivers'), { recursive: true })
      writeFileSync(join(firmware, 'src', 'drivers', 'can_fd.c'), 'void can_fd(void);\n')
      await chat.fill('#input', 'look at ')
      await chat.press('#input', 'End')
      await chat.type('#input', '@can_')
      await chat.waitForSelector('.menu .m-item:has-text("src/drivers/can_fd.c")')
      await chat.press('#input', 'Enter')
      ok((await chat.inputValue('#input')) === 'look at @src/drivers/can_fd.c ', 'it’s in the sentence: ' + (await chat.inputValue('#input')))
      await chat.type('#input', 'and fix it')
      await chat.press('#input', 'Enter')
      await replied('Echo: look at @src/drivers/can_fd.c and fix it')
      // before there’s a chat: the files open here
      await vs.run('photon.newChat')
      await chat.waitForSelector('h1')
      await chat.type('#input', '@main')
      await chat.waitForSelector('.menu:has-text("In this window") .m-item:has-text("main.c")')
      await chat.press('#input', 'Tab')
      await chat.waitForSelector('#refs .ref:has-text("main.c")')
      ok((await chat.inputValue('#input')) === '', 'as a chip')
      await chat.press('#input', 'Backspace')
      // an address isn’t a file
      await chat.type('#input', 'me@example')
      await sleep(400)
      ok(!(await chat.locator('.menu').isVisible()), 'no menu inside a word')
      await chat.fill('#input', '')
    })

    await step('Fix with Photon, and folders', async () => {
      const uri = { scheme: 'file', path: join(firmware, 'main.c'), fsPath: join(firmware, 'main.c') }
      const at = { start: { line: 1, character: 2 }, end: { line: 1, character: 8 }, union: (o) => o }
      const problem = { range: at, message: 'implicit declaration of ‘run’', source: 'gcc', severity: 0 }
      ok(!vs.fixes.provideCodeActions({ uri }, at, { diagnostics: [{ ...problem, severity: 3 }] }).length, 'not on hints')
      const [fix] = vs.fixes.provideCodeActions({ uri }, at, { diagnostics: [problem] })
      ok(fix?.title === 'Fix with Photon', 'in the light bulb')
      await vs.run(fix.command.command, ...fix.command.arguments)
      await chat.waitForSelector('#refs .ref:has-text("main.c:1-4")')
      ok(/^Fix this problem:\n- Line 2: implicit declaration of ‘run’ \(gcc\)$/.test(await chat.inputValue('#input')), 'what’s wrong: ' + (await chat.inputValue('#input')))
      await vs.run('photon.addFolder', { scheme: 'file', path: join(firmware, 'src'), fsPath: join(firmware, 'src') })
      await chat.waitForSelector('#refs .ref:has-text("src")')
      vs.set('features', { vsEditorActions: false })
      ok(!vs.fixes.provideCodeActions({ uri }, at, { diagnostics: [problem] }).length, 'off means off')
      vs.set('features', undefined)
      await chat.fill('#input', '')
      await chat.press('#input', 'Backspace')
      await chat.press('#input', 'Backspace')
    })

    await step('export, then rewind to before a message', async () => {
      await row('BACnet object table').filter({ hasNotText: '(fork)' }).click()
      await until(async () => (await chat.locator('#title').innerText()) === 'BACnet object table' && (await chat.locator('.turn').count()) > 3, 'the long chat')
      vs.saveAs = join(work, 'chat.md')
      await chat.click('[data-act="more"]')
      await menu(chat, 'Export as Markdown')
      await until(() => existsSync(vs.saveAs), 'the file')
      const md = readFileSync(vs.saveAs, 'utf8')
      ok(/^# BACnet object table\n\n## You, /.test(md) && /\*Read 4 files, ran 2 commands\*/.test(md) && /had \*\*millivolts\*\*/.test(md), 'words and steps: ' + md.slice(0, 400))
      const second = chat.locator('.turn').nth(1)
      await second.hover()
      await second.locator('[data-rewind]').click()
      await menu(chat, 'Only the files')
      await until(() => vs.said.some((x) => /file.* put back to before “Add the analog-input/.test(x)), 'the files')
      const all = await chat.locator('.turn').count()
      await second.hover()
      await second.locator('[data-rewind]').click()
      await menu(chat, 'Only the chat')
      await until(async () => (await chat.locator('.turn').count()) === 1, `back from ${all} to 1`)
      ok(/^Add the analog-input objects/.test(await chat.inputValue('#input')), 'your message is in the reply box')
      ok(await chat.locator('#changed').isHidden(), 'no changes any more')
    })
  }
} catch (e) {
  if (!n) console.log(e)
  failed = true
} finally {
  vs?.stop?.()
  await browser?.close().catch(() => {})
  server.kill('SIGTERM')
  await sleep(300)
  if (failed) console.log('\n--- server log ---\n' + serverLog.split('\n').filter((l) => !/dbus|Fontconfig|NODE_OPTION/.test(l)).slice(-30).join('\n'))
  rmSync(work, { recursive: true, force: true })
  console.log(failed ? '\n✗ VS Code tests failed' : '\n✓ VS Code tests passed')
  process.exit(failed ? 1 : 0)
}

/** the list and the chat in each theme, side by side as VS Code shows them */
async function shots(name) {
  for (const theme of ['dark', 'light', 'contrast']) {
    await vs.setTheme(theme)
    await sleep(250)
    const [a, b] = [await list.screenshot(), await chat.screenshot()]
    const page = await list.context().newPage()
    const size = [list.viewportSize(), chat.viewportSize()]
    await page.setViewportSize({ width: size[0].width + 1 + size[1].width, height: size[1].height })
    const line = theme === 'light' ? '#e5e5e5' : theme === 'dark' ? '#2b2b2b' : '#6fc3df'
    await page.setContent(`<body style="margin:0;display:flex;background:${line};gap:1px">${[a, b].map((x, i) => `<img style="width:${size[i].width}px" src="data:image/png;base64,${x.toString('base64')}">`).join('')}</body>`)
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) })
    await page.close()
  }
  await vs.setTheme('dark')
}
