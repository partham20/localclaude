// End-to-end steps, run in order against one app instance (see run.mjs). Each step drives the real UI.
import { join } from 'node:path'
import { startOAuthMcp } from './fake-oauth-mcp.mjs'
import { makeDocx, makePdf, makeZip, mcpServerScript } from './files.mjs'

const lastTurnId = "(__t.qa('.turn').at(-1)?.dataset.turn ?? '')"
/** Click a frame on the design board (a press and release without moving, which picks it). */
const selectFrame = (sel) => `(() => {
  const f = __t.q(${JSON.stringify(sel)}); const r = f.getBoundingClientRect(); const at = { clientX: r.left + 4, clientY: r.top + 4 }
  f.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ...at })); window.dispatchEvent(new MouseEvent('mouseup', at)); return true
})()`
const homeLabel = "__t.qa('.board-label').find((l) => l.textContent.includes('Home'))"

export const steps = [
  {
    name: 'boots with no chats',
    run: async ({ waitFor, page }) => {
      await waitFor('sidebar', "!!__t.q('.side-new')")
      if (await page("__t.qa('.session-item').length")) throw new Error('expected no chats')
    }
  },
  {
    name: 'search in Settings finds a setting in any section and opens it there',
    run: async (c) => {
      const input = "__t.q('.settings-search input')"
      const type = (q) => c.page(`(() => { const i = ${input}; i.focus(); __t.setValue(i, ${JSON.stringify(q)}); return true })()`)
      const hits = "__t.qa('.settings-results .settings-hit-title').map((e) => e.textContent)"
      await c.openSettings('General')
      await type('dark mode')
      await c.waitFor('Mode in Appearance, with the sections narrowed to the ones that match', `${hits}[0] === 'Mode' && __t.q('.modal-body > fieldset').hidden && __t.qa('.modal-nav .nav-item').some((b) => b.dataset.tab === 'appearance') && !__t.qa('.modal-nav .nav-item').some((b) => b.dataset.tab === 'backups')`)
      await c.shot('settings-search')
      await c.page("__t.click(__t.q('.settings-results .settings-hit:not(.settings-hit-section)'))")
      await c.waitFor('Appearance open at Mode, flashed', "!!__t.q('.nav-item.active[data-tab=\"appearance\"]') && __t.text('.settings-found label').trim() === 'Mode' && " + input + ".value === '' && !__t.q('.modal-body > fieldset').hidden")
      // Ctrl+F goes to the box; nothing found says so; Esc clears the box first and leaves Settings open
      await c.page("__t.key(window, 'f', { ctrlKey: true })")
      await c.waitFor('the search box has the focus', `document.activeElement === ${input}`)
      await type('zzqx')
      await c.waitFor('nothing found', "__t.text('.settings-none').includes('No settings match “zzqx”')")
      await c.page(`__t.key(${input}, 'Escape')`)
      await c.waitFor('cleared, Settings still open', `${input}.value === '' && !!__t.q('.modal-backdrop')`)
      // Enter opens the best match, here in another section
      await type('back up automatically')
      await c.waitFor('the backup switch found', `${hits}[0] === 'Back up automatically'`)
      await c.page(`__t.key(${input}, 'Enter')`)
      await c.waitFor('Backups open at it', "!!__t.q('.nav-item.active[data-tab=\"backups\"]') && __t.text('.settings-found').includes('Back up automatically')")
      // a section's name opens the section
      await type('usage')
      await c.waitFor('Usage first', "__t.q('.settings-results .settings-hit-section')?.dataset.tab === 'usage'")
      await c.closeModal()
    }
  },
  {
    name: 'new chat gets a streamed reply',
    run: async (c) => {
      await c.page("__t.click(__t.q('.side-new'))")
      await c.send('hello there', 'Echo: hello there')
    }
  },
  {
    // Normally run without LOCALCLAUDE_API_KEY (nothing new shows). To check the key's labels:
    // LOCALCLAUDE_API_KEY=sk-test npm run test:e2e "says what chats bill" (the fake Claude bills nothing)
    name: 'says what chats bill',
    run: async (c) => {
      const key = !!process.env.LOCALCLAUDE_API_KEY
      await c.waitFor('plan label', `__t.text('.account-plan') === ${JSON.stringify(key ? '· API key' : '· Max')}`)
      // the chat's own report from Claude Code: nothing for the subscription, "API key" (no warning) for the key
      await c.waitFor('chat billing', key ? "__t.text('.billing-tag') === 'API key' && !__t.q('.billing-tag.mismatch')" : "!__t.q('.billing-tag')")
      await c.openSettings('Account')
      await c.waitFor('account page', "__t.text('.modal').includes('Claude account')")
      const note = 'Chats and designs use your Console API key. Titles, usage checks, sign-in and remote control use your subscription.'
      await c.waitFor('console key note', key ? `__t.text('.console-key-note') === ${JSON.stringify(note)}` : "!!__t.q('.console-key-input') && !__t.q('.console-key select') && !__t.q('.console-key-note')")
      if (key) {
        await c.shot('console-key-settings')
        // switch chats to the subscription and back
        await c.page("(() => { const s = __t.q('.console-key select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'subscription'); s.dispatchEvent(new Event('change', { bubbles: true })); return true })()")
        await c.waitFor('plan again', "__t.text('.account-plan') === '· Max' && __t.text('.console-key-note').includes('use your subscription')")
        await c.page("(() => { const s = __t.q('.console-key select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'apiKey'); s.dispatchEvent(new Event('change', { bubbles: true })); return true })()")
        await c.waitFor('API key again', "__t.text('.account-plan') === '· API key'")
      }
      await c.closeModal()
    }
  },
  {
    name: 'add and remove a Console API key in Settings',
    run: async (c) => {
      if (process.env.LOCALCLAUDE_API_KEY) return // the variable wins; this step is for the key typed into Settings
      const KEY = 'sk-ant-api03-e2e-only-not-a-real-key-000000000000'
      await c.openSettings('Account')
      await c.waitFor('key field', "!!__t.q('.console-key-input')")
      await c.page(`__t.setValue(__t.q('.console-key-input'), ${JSON.stringify('  ' + KEY + ' ')})`)
      await c.page("__t.q('.console-key form').requestSubmit(); true")
      await c.waitFor('key saved', "__t.text('.account-plan') === '· API key' && !!__t.q('.console-key select') && __t.text('.console-key-status').includes('saved')")
      await c.waitFor('note', "__t.text('.console-key-note').startsWith('Chats and designs use your Console API key.')")
      if (await c.page(`document.body.innerHTML.includes(${JSON.stringify(KEY)})`)) throw new Error('the key is in the page')
      // stored encrypted: the vault file doesn't hold it as text
      const vault = c.read(join(c.work, 'profile', 'vault', 'vault.bin'))
      if (vault.includes(Buffer.from(KEY)) || vault.includes(Buffer.from('e2e-only'))) throw new Error('the key is saved in plain text')
      await c.shot('console-key-saved')
      await c.closeModal()
      // the next message restarts the chat with the key: Claude Code reports it, no warning
      await c.send('hello with a key', 'Echo: hello with a key')
      await c.waitFor('chat bills the key', "__t.text('.billing-tag') === 'API key' && !__t.q('.billing-tag.mismatch')")
      // remove it: back to the plan and the subscription
      await c.openSettings('Account')
      await c.page("__t.click(__t.q('.console-key-remove'))")
      await c.waitFor('key removed', "__t.text('.account-plan') === '· Max' && !!__t.q('.console-key-input') && !__t.q('.console-key select')")
      await c.closeModal()
      await c.send('hello again', 'Echo: hello again')
      await c.waitFor('chat on the subscription', "!__t.q('.billing-tag')")
    }
  },
  {
    name: 'chat gets an AI title',
    run: (c) => c.waitFor('AI title', "__t.qa('.session-title').some((e) => e.textContent.startsWith('Chat about hello'))")
  },
  {
    name: 'edit a message and resend it',
    run: async (c) => {
      const before = await c.page("__t.q('.msg-user').dataset.msg")
      await c.page(`__t.click(__t.q('.msg-user .msg-actions button[title="Edit and resend"]'))`)
      await c.waitFor('editor', "!!__t.q('.edit-input')")
      await c.page("__t.setValue(__t.q('.edit-input'), 'hello again')")
      await c.page("__t.click(__t.byText('.bubble.editing .btn', 'Send'))")
      await c.waitFor('new reply', `__t.q('.msg-user')?.dataset.msg !== ${JSON.stringify(before)} && __t.qa('.turn').some((t) => t.innerText.includes('Echo: hello again')) && !__t.q('.send.stop')`, 15000)
      if ((await c.page("__t.qa('.msg-user').length")) !== 1) throw new Error('expected one message after editing')
      if (await c.page("document.querySelector('.messages').innerText.includes('Echo: hello there')")) throw new Error('the old reply is still shown')
    }
  },
  {
    name: 'retry the last reply',
    run: async (c) => {
      const before = await c.page(lastTurnId)
      await c.page(`__t.click(__t.q('.turn-actions button[title^="Retry"]'))`)
      await c.waitFor('a new reply', `${lastTurnId} !== ${JSON.stringify(before)} && __t.qa('.turn').at(-1).innerText.includes('Echo: hello again') && !__t.q('.send.stop')`, 15000)
      if ((await c.page("__t.qa('.turn').length")) !== 1) throw new Error('retry should replace the reply, not add one')
    }
  },
  {
    name: 'artifact opens in the side panel',
    run: async (c) => {
      await c.send('make artifact please', 'I made a demo page')
      await c.waitFor('artifact card', "!!__t.q('.artifact-chip')")
      await c.waitFor('panel with a preview', "!!__t.q('.artifact-panel .artifact-frame')")
      await c.shot("artifact-panel")
      await c.waitFor('artifact icon in the sidebar', "!!__t.q('.session-item .item-icon')")
      await c.page(`__t.click(__t.q('.artifact-head button[title="Close"]'))`)
      await c.waitFor('panel closed', "!__t.q('.artifact-panel')")
    }
  },
  {
    name: 'memory is saved and shown in settings',
    run: async (c) => {
      await c.send('remember my favorite color is teal', 'Noted.')
      await c.openSettings('Memory & data')
      await c.waitFor('memory item', "__t.text('.memory-list').includes('my favorite color is teal')")
      await c.closeModal()
    }
  },
  {
    name: 'permission prompt: allow once',
    run: async (c) => {
      await c.send('ask permission now')
      await c.waitFor('permission card', "!!__t.q('.perm-card')")
      await c.page("__t.click(__t.byText('.perm-card .btn', 'Allow once'))")
      await c.waitFor('command ran', "__t.qa('.turn').some((t) => t.innerText.includes('Permission granted')) && !__t.q('.send.stop')", 15000)
    }
  },
  {
    name: 'pick a response style',
    run: async (c) => {
      await c.page("__t.click(__t.q('.style-menu .menu-trigger'))")
      await c.menuItem('Concise')
      await c.waitFor('style shown', "__t.text('.style-menu .style-name') === 'Concise'")
      await c.shot("style-chosen")
    }
  },
  {
    name: 'usage page shows plan limits',
    run: async (c) => {
      await c.openSettings('Usage')
      await c.waitFor('usage rows', "__t.text('.usage').includes('Current session (5-hour limit)') && __t.text('.usage').includes('37% used')")
      await c.shot("usage")
      await c.closeModal()
    }
  },
  {
    name: 'file edit shows a diff card',
    run: async (c) => {
      await c.send('edit file please', 'Edited app.ts')
      await c.waitFor('file card', "__t.text('.file-card').includes('app.ts')")
    }
  },
  {
    name: 'the Files changed panel lists what Claude edited',
    run: async (c) => {
      await c.waitFor('files button', "__t.q('.files-btn .count-badge')?.textContent === '1'")
      await c.page("__t.click(__t.q('.files-btn'))")
      await c.waitFor('panel', "__t.text('.files-panel').includes('app.ts') && __t.text('.files-panel .artifact-head').includes('+1')")
      await c.page("__t.click(__t.q('.files-panel .file-card-head'))")
      await c.waitFor('the diff', "!!__t.q('.files-panel .diff-line.add') && !!__t.q('.files-panel .diff-line.del')")
      await c.page("__t.click(__t.byText('.files-panel .btn', 'Open in VS Code'))")
      await c.until('opened in the editor', () => c.opened.includes('vscode://file/C:/demo/app.ts'))
      await c.shot('files-changed')
      await c.page(`__t.click(__t.q('.files-panel .artifact-head button[title="Close"]'))`)
      await c.waitFor('closed', "!__t.q('.files-panel')")
    }
  },
  {
    name: 'stop a running reply',
    run: async (c) => {
      await c.page("__t.setValue(__t.q('.composer-input'), 'slow please'); __t.key(__t.q('.composer-input'), 'Enter')")
      await c.waitFor('working', "!!__t.q('.send.stop')")
      await c.page("__t.click(__t.q('.send.stop'))")
      await c.waitFor('stopped', "__t.qa('.sys-note').some((n) => n.textContent.includes('Stopped')) && !__t.q('.send.stop')")
      await c.shot("chat-after-stop")
    }
  },
  {
    name: 'Esc Esc opens rewind',
    run: async (c) => {
      await c.page("__t.key(__t.q('.composer-input'), 'Escape'); __t.key(__t.q('.composer-input'), 'Escape')")
      await c.waitFor('rewind dialog', "!!__t.q('.rewind-card')")
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('closed', "!__t.q('.rewind-card')")
    }
  },
  {
    name: 'export the chat as Markdown',
    run: async (c) => {
      const out = c.file('chat.md')
      c.answers.push(out)
      await c.page("__t.key(window, 'E', { ctrlKey: true, shiftKey: true })")
      await c.waitFor('export dialog', "!!__t.q('.export-dialog')")
      await c.page("__t.click(__t.byText('.export-dialog .btn', 'Export Markdown'))")
      await c.waitFor('exported', "__t.text('.export-dialog').includes('Exported')")
      const md = c.read(out).toString()
      if (!md.includes('## Claude') || !md.includes('Echo: hello again') || !md.includes('Demo page')) throw new Error('chat.md is missing content')
      await c.page("__t.click(__t.byText('.export-dialog .btn', 'Done'))")
    }
  },
  {
    name: 'export everything as a ZIP and import it back',
    run: async (c) => {
      const zip = c.file('all.zip')
      c.answers.push(zip)
      await c.page("__t.key(window, 'E', { ctrlKey: true, shiftKey: true })")
      await c.waitFor('export dialog', "!!__t.q('.export-dialog')")
      await c.page("__t.click(__t.byText('.export-scopes .option', 'Everything'))")
      await c.page("__t.click(__t.byText('.export-dialog .btn', 'Export ZIP'))")
      await c.waitFor('exported', "__t.text('.export-dialog').includes('Exported')")
      if (c.read(zip).subarray(0, 2).toString() !== 'PK') throw new Error('not a ZIP file')
      await c.page("__t.click(__t.byText('.export-dialog .btn', 'Done'))")
      c.answers.push(zip)
      await c.page("__t.click(__t.q('.side-titlebar .menu-trigger'))")
      await c.menuItem('Import an export or backup')
      await c.waitFor('import result', "__t.text('.toast').includes('Skipped')")
    }
  },
  {
    name: 'create a project and chat in it',
    run: async (c) => {
      await c.page("__t.click(__t.byText('.side-nav', 'Projects'))")
      await c.waitFor('projects page', "!!__t.byText('.page-head .btn', 'New project')")
      await c.page("__t.click(__t.byText('.page-head .btn', 'New project'))")
      await c.page("__t.setValue(__t.q('.project-form input'), 'E2E project')")
      await c.page("__t.click(__t.byText('.project-form .btn', 'Create project'))")
      await c.waitFor('project page', "__t.text('.project-title-row h1') === 'E2E project'")
      await c.page("__t.setValue(__t.q('.project-composer .composer-input'), 'hello project'); __t.key(__t.q('.project-composer .composer-input'), 'Enter')")
      await c.waitFor('chat in the project', "__t.text('.titlebar .crumb').includes('E2E project') && __t.qa('.turn').some((t) => t.innerText.includes('Echo: hello project'))", 15000)
    }
  },
  {
    name: 'pin a chat and collapse a group',
    run: async (c) => {
      await c.page("__t.click(__t.q('.session-item .more .menu-trigger'))")
      await c.menuItem('Pin')
      await c.waitFor('pinned section', "!!__t.byText('.side-section .group-label', 'Pinned')")
      await c.page("__t.click(__t.q('.side-section[data-group] .group-label'))")
      await c.waitFor('group collapsed', "__t.q('.side-section[data-group]').classList.contains('closed')")
      await c.page("__t.click(__t.q('.side-section[data-group] .group-label'))")
      await c.waitFor('group open', "!__t.q('.side-section[data-group]').classList.contains('closed')")
    }
  },
  {
    name: 'search inside messages from the sidebar',
    run: async (c) => {
      await c.page("__t.setValue(__t.q('.side-search input'), 'teal')")
      await c.waitFor('message hits', "!!__t.byText('.side-section .group-label', 'In messages') && !!__t.q('.search-hit .hit-snippet mark')")
      await c.shot('search-hits')
      await c.page("__t.click(__t.q('.search-hit'))")
      await c.waitFor('find bar with matches', "__t.q('.find-input')?.value === 'teal' && /^\\d+\\/\\d+$/.test(__t.text('.find-count'))")
      await c.waitFor('chat opened', "__t.qa('.turn').some((t) => t.innerText.includes('Noted.'))")
      await c.shot('find-in-chat')
      await c.page("__t.key(__t.q('.find-input'), 'Escape')")
      await c.waitFor('find bar closed', "!__t.q('.find-bar')")
      await c.page("__t.setValue(__t.q('.side-search input'), '')")
      await c.waitFor('chat list back', "!__t.q('.search-hit') && __t.qa('.session-item').length >= 2")
    }
  },
  {
    name: 'Ctrl+` opens a terminal under the chat; it keeps running while hidden; closing a tab stops it',
    run: async (c) => {
      const rows = "(__t.q('.terminal-panel .xterm-rows')?.textContent ?? '').replace(/\\u00a0/g, ' ')"
      await c.page("__t.key(window, '`', { ctrlKey: true, code: 'Backquote' })")
      await c.waitFor('terminal panel', "!!__t.q('.terminal-panel .xterm-rows') && __t.qa('.terminal-tab').length === 1", 20000)
      const [t] = await c.page('window.api.terminalList()')
      if (!t || t.exitCode !== undefined) throw new Error('no running shell: ' + JSON.stringify(t))
      // what the shell prints shows in the panel (the line typed, and its output)
      await c.page(`window.api.terminalWrite(${JSON.stringify(t.id)}, 'echo photon-ok\\r').then(() => true)`)
      await c.waitFor('shell output', `(${rows}.match(/photon-ok/g) || []).length >= 2`, 20000)
      // hidden, the shell keeps running; shown again, its output is drawn again
      await c.page("__t.key(window, '`', { ctrlKey: true, code: 'Backquote' })")
      await c.waitFor('panel hidden', "!__t.q('.terminal-panel')")
      if ((await c.page('window.api.terminalList()')).length !== 1) throw new Error('hiding the panel should keep the shell')
      await c.page("__t.key(window, '`', { ctrlKey: true, code: 'Backquote' })")
      await c.waitFor('output drawn again', `(${rows}.match(/photon-ok/g) || []).length >= 2`, 20000)
      // the tab's ✕ stops the shell
      await c.page("__t.click(__t.q('.terminal-tab-close'))")
      await c.waitFor('tab closed', "!__t.q('.terminal-tab')")
      if ((await c.page('window.api.terminalList()')).length) throw new Error('closing the tab should stop the shell')
      await c.page("__t.click(__t.q('.terminal-hide'))")
      await c.waitFor('panel hidden again', "!__t.q('.terminal-panel')")
    }
  },
  {
    name: 'Ctrl+F finds text in the open chat',
    run: async (c) => {
      await c.page("__t.key(window, 'f', { ctrlKey: true })")
      await c.waitFor('find bar', "!!__t.q('.find-bar') && document.activeElement === __t.q('.find-input')")
      await c.page("__t.setValue(__t.q('.find-input'), 'not-in-this-chat')")
      await c.waitFor('no results', "__t.text('.find-count') === 'No results'")
      await c.page("__t.setValue(__t.q('.find-input'), 'please')")
      await c.waitFor('several matches', "/^1\\/[2-9]/.test(__t.text('.find-count'))")
      await c.page("__t.key(__t.q('.find-input'), 'Enter')")
      await c.waitFor('next match', "__t.text('.find-count').startsWith('2/')")
      await c.page("__t.key(__t.q('.find-input'), 'Enter', { shiftKey: true })")
      await c.waitFor('previous match', "__t.text('.find-count').startsWith('1/')")
      await c.page("__t.key(__t.q('.find-input'), 'Escape')")
      await c.waitFor('closed', "!__t.q('.find-bar')")
      // switching chats doesn't bring it back
      await c.page("__t.click(__t.qa('.session-item').find((e) => !e.classList.contains('active')))")
      await c.sleep(300)
      if (await c.page("!!__t.q('.find-bar')")) throw new Error('find bar reopened in another chat')
    }
  },
  {
    name: 'Claude searches earlier chats',
    run: async (c) => {
      await c.page("__t.click(__t.q('.side-new'))")
      await c.send('search my chats for teal', 'Found: [')
      const reply = await c.page("__t.qa('.turn').at(-1).innerText")
      if (!reply.includes('Chat about hello')) throw new Error('expected the chat that mentions teal, got: ' + reply)
      if (!reply.includes('Looked through past chats')) throw new Error('the step summary should say what Claude did, got: ' + reply)
      await c.shot('claude-searched-chats')
    }
  },
  {
    name: 'paste an image: Claude gets it and it shows in the chat',
    run: async (c) => {
      await c.page("__t.click(__t.q('.side-new'))")
      await c.waitFor('empty chat', "!__t.q('.msg-user') && !!__t.q('.composer-input')")
      await c.page(`(async () => {
        const cv = document.createElement('canvas'); cv.width = 320; cv.height = 200
        const g = cv.getContext('2d'); g.fillStyle = '#d97757'; g.fillRect(0, 0, 320, 200); g.fillStyle = '#fff'; g.fillRect(40, 40, 120, 80)
        const blob = await new Promise((r) => cv.toBlob(r, 'image/png'))
        const dt = new DataTransfer(); dt.items.add(new File([blob], 'square.png', { type: 'image/png' }))
        __t.q('.composer-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
        return true
      })()`)
      await c.waitFor('attachment preview', "!!__t.q('.attachments img')")
      await c.send('what is in this picture', 'Echo: what is in this picture (with 1 image)')
      await c.waitFor('thumbnail loaded', "(() => { const i = __t.q('.msg-user .user-images img'); return !!i && i.complete && i.naturalWidth === 320 })()")
      if (await c.page("!!__t.q('.attachments img')")) throw new Error('the composer should be empty after sending')
    }
  },
  {
    name: 'open an image full size and close it with Esc',
    run: async (c) => {
      await c.page("__t.click(__t.q('.msg-user .user-images .thumb'))")
      await c.waitFor('viewer', "(() => { const i = __t.q('.lightbox-img'); return !!i && i.complete && i.naturalWidth === 320 })()")
      if (!(await c.page("__t.text('.lightbox-bar').includes('320 × 200')"))) throw new Error('the viewer should show the size')
      await c.shot('lightbox')
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('viewer closed', "!__t.q('.lightbox')")
      await c.sleep(200)
      if (await c.page("!!__t.q('.rewind-card')")) throw new Error('Esc should only close the viewer')
    }
  },
  {
    name: 'editing a message sends its image again',
    run: async (c) => {
      await c.page(`__t.click(__t.q('.msg-user .msg-actions button[title="Edit and resend"]'))`)
      await c.waitFor('editor', "!!__t.q('.edit-input') && __t.text('.bubble.editing').includes('The images are sent again')")
      await c.page("__t.setValue(__t.q('.edit-input'), 'describe it again')")
      await c.page("__t.click(__t.byText('.bubble.editing .btn', 'Send'))")
      await c.waitFor('reply about the image', "__t.qa('.turn').some((t) => t.innerText.includes('Echo: describe it again (with 1 image)')) && !__t.q('.send.stop')", 15000)
      await c.waitFor('thumbnail still there', "(() => { const i = __t.q('.msg-user .user-images img'); return !!i && i.complete && i.naturalWidth === 320 })()")
    }
  },
  {
    name: 'a computer-use screenshot shows under the steps',
    run: async (c) => {
      await c.send('take a screenshot', 'Here is your screen.')
      await c.waitFor('screenshot preview', "(() => { const i = __t.q('.turn .screen-preview img'); return !!i && i.complete && i.naturalWidth > 0 })()")
      const w = await c.page("__t.q('.turn .screen-preview img').naturalWidth")
      if (w !== 480) throw new Error('expected the 480px thumbnail, got ' + w)
      await c.shot('screenshot-step')
      await c.page("__t.click(__t.q('.turn .screen-preview .thumb'))")
      await c.waitFor('full size in the viewer', "(() => { const i = __t.q('.lightbox-img'); return !!i && i.complete && i.naturalWidth === 640 })()")
      await c.page("__t.click(__t.q('.lightbox'))")
      await c.waitFor('closed by clicking outside', "!__t.q('.lightbox')")
    }
  },
  {
    name: 'back up everything with a password',
    run: async (c) => {
      const file = c.file('everything.lcbackup')
      await c.openSettings('Backups')
      await c.waitFor('backups tab', "__t.text('.modal-body h2') === 'Backups'")
      await c.page("__t.click(__t.byText('.modal-body .btn', 'Back up now…'))")
      await c.waitFor('password dialog', "!!__t.q('.password-dialog')")
      await c.page("(() => { const [a, b] = __t.qa('.password-dialog input'); __t.setValue(a, 'correct horse'); __t.setValue(b, 'correct horsf'); return true })()")
      await c.page("__t.click(__t.byText('.password-dialog .btn', 'Choose where to save'))")
      await c.waitFor('mismatch caught', "__t.text('.password-dialog').includes('don’t match')")
      await c.page("__t.setValue(__t.qa('.password-dialog input')[1], 'correct horse')")
      c.answers.push(file)
      await c.page("__t.click(__t.byText('.password-dialog .btn', 'Choose where to save'))")
      await c.waitFor('saved', "!__t.q('.password-dialog') && __t.text('.backup-note').includes('Saved the backup')", 20000)
      if (c.read(file).subarray(0, 6).toString() !== 'LCBK1\n') throw new Error('not an encrypted backup')
      if (c.read(file).includes('hello again')) throw new Error('chat text is readable in the backup')
    }
  },
  {
    name: 'restore a backup with its password',
    run: async (c) => {
      c.answers.push(c.file('everything.lcbackup'))
      await c.page("__t.click(__t.byText('.modal-body .btn', 'Restore from a backup…'))")
      await c.waitFor('password asked', "__t.text('.password-dialog').includes('Restore a backup')")
      await c.page("__t.setValue(__t.q('.password-dialog input'), 'wrong password')")
      await c.page("__t.click(__t.byText('.password-dialog .btn', 'Restore'))")
      await c.waitFor('wrong password', "__t.text('.password-dialog').includes('Wrong password')", 20000)
      await c.page("__t.setValue(__t.q('.password-dialog input'), 'correct horse')")
      await c.page("__t.click(__t.byText('.password-dialog .btn', 'Restore'))")
      await c.waitFor('restored', "!__t.q('.password-dialog') && __t.text('.toast').includes('already here')", 20000)
    }
  },
  {
    name: 'automatic backups go to a folder',
    run: async (c) => {
      const dir = c.file('auto-backups')
      c.mkdir(dir)
      await c.page("__t.click(__t.byText('.modal-body .toggle', 'Back up automatically').querySelector('input'))")
      await c.waitFor('asks for a password', "__t.text('.password-dialog').includes('Set a backup password')")
      await c.page("(() => { const [a, b] = __t.qa('.password-dialog input'); __t.setValue(a, 'battery staple'); __t.setValue(b, 'battery staple'); return true })()")
      await c.page("__t.click(__t.byText('.password-dialog .btn', 'Save password'))")
      await c.waitFor('password saved', "!__t.q('.password-dialog') && __t.text('.backup-auto').includes('Saved, encrypted')")
      c.answers.push(dir)
      await c.page("__t.click(__t.byText('.backup-auto .btn', 'Change'))")
      await c.waitFor('folder chosen', `__t.q('.backup-auto input').value === ${JSON.stringify(dir)}`)
      await c.page("__t.click(__t.byText('.backup-auto .btn', 'Back up to folder now'))")
      await c.waitFor('backed up', "__t.text('.backup-last').startsWith('Today')", 20000)
      const files = c.list(dir)
      if (files.length !== 1 || !/^Photon backup .*\.lcbackup$/.test(files[0])) throw new Error('expected one backup in the folder, got ' + files.join(', '))
      await c.shot('backups')
      await c.closeModal()
    }
  },
  {
    name: 'project knowledge: PDF and Word files, and a linked folder Claude searches',
    run: async (c) => {
      const pdf = c.file('report.pdf')
      c.write(pdf, makePdf(['Quarterly revenue grew 12 percent', 'Page two mentions the giraffe budget']))
      const docx = c.file('launch.docx')
      c.write(docx, makeDocx(['Launch on Friday', 'Invite the okapi team']))
      const folder = c.file('field-notes')
      c.mkdir(folder)
      c.write(join(folder, 'trip.md'), '# Trip\n\nWe saw a zebra crossing the road.')
      await c.page("__t.click(__t.byText('.side-nav', 'Projects'))")
      await c.waitFor('project list', "!!__t.byText('.project-card', 'E2E project')")
      await c.page("__t.click(__t.byText('.project-card', 'E2E project'))")
      await c.waitFor('project page', "__t.text('.project-title-row h1') === 'E2E project'")
      c.answers.push([pdf, docx])
      await c.page("__t.click(__t.byText('.side-card-head .link-btn', 'Add files'))")
      await c.waitFor('files added', "__t.text('.knowledge-list').includes('report.pdf') && __t.text('.knowledge-list').includes('launch.docx')", 20000)
      c.answers.push(folder)
      await c.page("__t.click(__t.byText('.side-card-head .link-btn', 'Link folder'))")
      await c.waitFor('folder linked', "__t.text('.linked-folders').includes('field-notes')")
      await c.shot('project-knowledge')
      await c.page("__t.click(__t.q('.project-chat'))")
      await c.waitFor('project chat', "__t.text('.titlebar .crumb').includes('E2E project')")
      await c.send('search knowledge for giraffe', 'Knowledge: [1] report.pdf › [Page 2]')
      await c.send('search knowledge for zebra', 'Knowledge: [1] trip.md › Trip (folder field-notes')
      await c.send('search knowledge for okapi', 'Knowledge: [1] launch.docx (project files')
    }
  },
  {
    name: 'link an Obsidian vault and search its notes',
    run: async (c) => {
      const vault = c.file('Brain')
      c.mkdir(join(vault, '.obsidian'))
      c.mkdir(join(vault, 'Daily'))
      c.write(join(vault, 'Daily', '2026-10-01.md'), 'Bought a red bicycle today.')
      c.write(join(vault, 'Ideas.md'), 'A solar kettle, see [[Daily/2026-10-01]].')
      c.write(join(vault, '.obsidian', 'workspace.md'), 'bicycle settings that are not notes')
      c.write(c.file('obsidian.json'), JSON.stringify({ vaults: { abc: { path: vault, ts: Date.now(), open: true } } }))
      await c.openSettings('Obsidian')
      await c.waitFor('vault found', "__t.text('.vault-list').includes('Brain')")
      await c.page("__t.click(__t.byText('.vault-option', 'Brain'))")
      await c.waitFor('vault linked and read', "__t.text('.vault-status').includes('2 notes and documents searchable')", 20000)
      for (const label of ['Claude can write notes', 'Keep chats as notes', 'Keep memory as a note'])
        await c.page(`__t.click(__t.byText('.modal-body .toggle', ${JSON.stringify(label)}).querySelector('input'))`)
      await c.waitFor('options on', "__t.qa('.modal-body .toggle input').filter((i) => i.checked).length === 5")
      await c.shot('obsidian')
      await c.closeModal()
      await c.page("__t.click(__t.q('.side-new'))")
      await c.send('search knowledge for bicycle', 'Knowledge: [1] Daily/2026-10-01.md (Obsidian vault Brain')
    }
  },
  {
    name: 'Claude writes a note; chats and memory become notes in the vault',
    run: async (c) => {
      const vault = c.file('Brain')
      await c.send('save a note titled Kettle plans', 'Note: Saved LocalClaude/Notes/Kettle plans.md in the vault.')
      if (!c.read(join(vault, 'LocalClaude', 'Notes', 'Kettle plans.md')).toString().includes('Plans for Kettle plans. See [[Ideas]].')) throw new Error('the note is missing its text')
      const chats = join(vault, 'LocalClaude', 'Chats')
      const chatNote = () => c.list(chats).find((f) => f.endsWith('.md') && c.read(join(chats, f)).toString().includes('Kettle plans'))
      await c.until('the chat saved as a note', () => !!chatNote())
      if (!/^---\ntitle: /.test(c.read(join(chats, chatNote())).toString())) throw new Error('the chat note has no properties')
      await c.send('remember I like solar kettles', 'Noted.')
      const memory = join(vault, 'LocalClaude', 'Memory.md')
      await c.until('memory saved as a note', () => c.read(memory).toString().includes('- I like solar kettles'))
      await c.page("__t.click(__t.q('.title-menu .menu-trigger'))")
      await c.menuItem('Open in Obsidian')
      await c.until('opened in Obsidian', () => c.opened.some((u) => u.startsWith('obsidian://open?path=') && decodeURIComponent(u).endsWith('.md')))
    }
  },
  {
    name: 'switching Obsidian off stops using the vault, and back on again',
    run: async (c) => {
      const toggle = "__t.byText('.modal-body .toggle', 'Use your Obsidian vault').querySelector('input')"
      await c.openSettings('Obsidian')
      await c.page(`__t.click(${toggle})`)
      await c.waitFor('switched off', "__t.q('.obsidian-options').disabled && __t.text('.vault-status').includes('Switched off')")
      await c.shot('obsidian-off')
      await c.closeModal()
      const chats = join(c.file('Brain'), 'LocalClaude', 'Chats')
      const before = c.list(chats).length
      await c.page("__t.click(__t.q('.side-new'))")
      await c.send('search knowledge for bicycle', 'Knowledge: No knowledge server')
      await c.sleep(2500)
      if (c.list(chats).length !== before) throw new Error('a chat was saved to the vault while Obsidian was off')
      await c.page("__t.click(__t.q('.title-menu .menu-trigger'))")
      await c.waitFor('chat menu', "!!__t.q('.menu-item')")
      if (await c.page("!!__t.byText('.menu-item', 'Open in Obsidian')")) throw new Error('Open in Obsidian should be hidden while it is off')
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('menu closed', "!__t.q('.menu-item')")
      await c.openSettings('Obsidian')
      await c.page(`__t.click(${toggle})`)
      await c.waitFor('back on', "!__t.q('.obsidian-options').disabled && __t.text('.vault-status').includes('searchable')", 20000)
      await c.closeModal()
      await c.send('search knowledge for kettle', 'Knowledge: [1]')
      await c.until('saved to the vault again', () => c.list(chats).length > before)
    }
  },
  {
    name: 'Claude’s task list shows above the reply box while it works',
    run: async (c) => {
      await c.page("__t.setValue(__t.q('.composer-input'), 'plan tasks please'); __t.key(__t.q('.composer-input'), 'Enter')")
      await c.waitFor('task bar', "__t.text('.task-bar').includes('Writing tests') && __t.text('.task-bar').includes('1/3')")
      await c.page("__t.click(__t.q('.task-bar-head'))")
      await c.waitFor('every task', "__t.qa('.task-bar .todo').length === 3")
      await c.shot('task-bar')
      await c.waitFor('done', "__t.qa('.turn').some((t) => t.innerText.includes('Tasks planned.')) && !__t.q('.send.stop')", 15000)
      if (await c.page("!!__t.q('.task-bar')")) throw new Error('the task bar should go away when Claude is done')
    }
  },
  {
    name: 'git branch in the header, and a new chat in its own worktree',
    run: async (c) => {
      const repo = c.file('repo')
      c.mkdir(repo)
      c.git(repo, ['init', '-b', 'main'])
      c.git(repo, ['config', 'user.email', 'e2e@example.com'])
      c.git(repo, ['config', 'user.name', 'E2E'])
      c.write(join(repo, 'a.txt'), 'one')
      c.git(repo, ['add', '.'])
      c.git(repo, ['commit', '-m', 'first'])
      c.write(join(repo, 'b.txt'), 'not committed yet')
      await c.page("__t.click(__t.q('.side-new'))")
      await c.waitFor('new chat', "!__t.q('.msg-user') && !!__t.q('.composer-input')")
      c.answers.push(repo)
      await c.page("__t.click(__t.q('.title-menu .menu-trigger'))")
      await c.menuItem('Change')
      await c.waitFor('branch shown', "__t.text('.git-menu .menu-trigger').includes('main') && __t.text('.git-count') === '1'")
      await c.page("__t.click(__t.q('.git-menu .menu-trigger'))")
      await c.waitFor('changed file listed', "!!__t.byText('.menu-item', 'b.txt')")
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('menu closed', "!__t.q('.menu-item')")
      await c.page("__t.click(__t.q('.title-menu .menu-trigger'))")
      await c.menuItem('Work in a new git worktree')
      await c.waitFor('worktree dialog', "!!__t.q('.prompt-dialog input')")
      await c.page("__t.setValue(__t.q('.prompt-dialog input'), 'feature/e2e test')")
      await c.page("__t.click(__t.byText('.prompt-dialog .btn', 'Create worktree'))")
      await c.waitFor('on the new branch', "!__t.q('.prompt-dialog') && __t.text('.git-menu .menu-trigger').includes('feature/e2e-test')", 30000)
      if (!c.exists(join(c.file('repo-worktrees'), 'feature-e2e-test', 'a.txt'))) throw new Error('the worktree folder is missing')
      await c.send('hello worktree', 'Echo: hello worktree')
      await c.shot('git-worktree')
    }
  },
  {
    name: 'Coding agent: Review, several tries at once, keep one, and comment on your running app',
    run: async (c) => {
      const repo = c.file('repo')
      // the Review button sends Claude a review that edits nothing
      await c.page("__t.click(__t.q('.git-menu .menu-trigger'))")
      await c.menuItem('Review changes')
      await c.waitFor('review sent', "[...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: Review the changes in this folder')) && !__t.q('.send.stop')", 15000)
      // two tries at once: two chats, each in its own worktree
      await c.page("__t.click(__t.q('.side-new'))")
      await c.waitFor('new chat', "!__t.q('.msg-user') && !!__t.q('.composer-input')")
      c.answers.push(repo)
      await c.page("__t.click(__t.q('.title-menu .menu-trigger'))")
      await c.menuItem('Change')
      await c.waitFor('tries menu', "!!__t.q('.tries-menu .menu-trigger')")
      await c.page("__t.click(__t.q('.tries-menu .menu-trigger'))")
      await c.menuItem('2 tries at once')
      await c.waitFor('two tries picked', "__t.text('.tries-menu .menu-trigger').includes('2 tries')")
      await c.send('hello tries', 'Echo: hello tries')
      await c.waitFor('tries bar', "__t.qa('.tries-chip').length === 2 && __t.qa('.session-title').filter((s) => /· try [12]$/.test(s.textContent)).length === 2", 30000)
      const wts = c.list(c.file('repo-worktrees')).filter((n) => /^try-[a-z0-9]+-[12]$/.test(n))
      if (wts.length !== 2) throw new Error('expected two try worktrees, found ' + wts.join(', '))
      await c.page("__t.click(__t.qa('.tries-chip')[1])")
      await c.waitFor('try 2 open', "__t.q('.tries-chip.on')?.textContent === '2' && [...document.querySelectorAll('.turn')].some((t) => t.innerText.includes('Echo: hello tries'))", 15000)
      await c.shot('several-tries')
      await c.page('window.confirm = () => true; true')
      await c.page("__t.click(__t.byText('.tries-bar .btn', 'Keep this one'))")
      await c.waitFor('other try gone', "!__t.q('.tries-bar') && __t.qa('.session-title').filter((s) => /· try [12]$/.test(s.textContent)).length === 1", 30000)
      const left = c.list(c.file('repo-worktrees')).filter((n) => /^try-[a-z0-9]+-[12]$/.test(n))
      if (left.length !== 1 || !left[0].endsWith('-2')) throw new Error('expected only try 2’s worktree, found ' + left.join(', '))
      // your running app beside the chat: pick its Save button and the note goes into your message
      const { createServer } = await import('node:http')
      const server = createServer((_q, r) => r.end('<!doctype html><html><body><h1>My app</h1><button id="save">Save</button></body></html>'))
      await new Promise((done) => server.listen(0, '127.0.0.1', done))
      const port = server.address().port
      try {
        await c.page(`__t.click(__t.q('button[title^="Your running app"]'))`)
        await c.waitFor('preview panel', "!!__t.q('.preview-panel .preview-url input')")
        await c.page(`(() => { const i = __t.q('.preview-url input'); __t.setValue(i, '127.0.0.1:${port}'); i.form.requestSubmit(); return true })()`)
        await c.waitFor('app loaded', `__t.q('webview')?.getURL?.() === 'http://127.0.0.1:${port}/' && __t.q('webview').executeJavaScript("document.readyState === 'complete' && !!document.getElementById('save')")`, 15000)
        await c.page("__t.click(__t.byText('.preview-panel .btn', 'Comment'))")
        await c.waitFor('picking', "__t.text('.preview-panel .btn.primary') === 'Click something…'")
        await c.page("__t.q('webview').executeJavaScript(\"document.getElementById('save').click(); true\")")
        await c.waitFor('note box', "!!__t.q('.preview-note textarea')")
        await c.page("__t.setValue(__t.q('.preview-note textarea'), 'Make it green')")
        await c.page("__t.click(__t.byText('.preview-note .btn', 'Add to message'))")
        await c.waitFor('note in the message', `__t.q('.composer-input').value === ${JSON.stringify(`On my running app at http://127.0.0.1:${port}/, the <button> “Save” (\`#save\`): Make it green`)}`)
        await c.shot('app-preview')
        await c.page("__t.setValue(__t.q('.composer-input'), '')")
        await c.page(`__t.click(__t.q('button[title^="Your running app"]'))`)
      } finally {
        server.close()
      }
    }
  },
  {
    name: 'MCP servers: add one with the form, test it, switch it off',
    run: async (c) => {
      const script = c.file('weather-mcp.mjs')
      c.write(script, mcpServerScript())
      await c.openSettings('Connectors')
      await c.page("__t.click(__t.byText('.mcp-manager .btn', 'Add a server'))")
      await c.waitFor('form', "!!__t.q('.mcp-form')")
      await c.page(`__t.setValue(__t.q('.mcp-form input[name="name"]'), 'weather')`)
      await c.page(`__t.setValue(__t.q('.mcp-form input[name="command"]'), 'node')`)
      await c.page(`__t.setValue(__t.q('.mcp-form textarea[name="args"]'), ${JSON.stringify(script)})`)
      await c.page("__t.click(__t.byText('.mcp-form .btn', 'Test'))")
      await c.waitFor('connected', "__t.text('.mcp-form .mcp-test').includes('Connected to e2e-weather · 2 tools')", 30000)
      await c.page("__t.click(__t.byText('.mcp-form .btn', 'Save'))")
      await c.waitFor('listed', "!!__t.byText('.mcp-server', 'weather') && !__t.q('.mcp-form')")
      await c.page(`__t.click(__t.byText('.mcp-server', 'weather').querySelector('button[title^="Test"]'))`)
      await c.waitFor('tested from the list', "__t.text('.mcp-list').includes('get_forecast, get_alerts')", 30000)
      await c.shot('mcp-manager')
      await c.page("__t.click(__t.byText('.mcp-server', 'weather').querySelector('.mcp-switch input'))")
      await c.waitFor('switched off', "__t.byText('.mcp-server', 'weather').classList.contains('off')")
      await c.page("__t.click(__t.byText('.mcp-manager .link-btn', 'Edit as JSON'))")
      await c.waitFor('JSON shows it off', "__t.q('.mcp-manager textarea.code').value.includes('\"enabled\": false')")
      await c.page("__t.click(__t.byText('.mcp-manager .link-btn', 'Back to the list'))")
      await c.page("__t.click(__t.byText('.mcp-manager .btn', 'Add a server'))")
      await c.page(`__t.setValue(__t.q('.mcp-form input[name="name"]'), 'memory')`)
      await c.page(`__t.setValue(__t.q('.mcp-form input[name="command"]'), 'node')`)
      await c.page("__t.click(__t.byText('.mcp-form .btn', 'Save'))")
      await c.waitFor('a name Photon uses is refused', "__t.text('.mcp-form').includes('used by Photon itself')")
      await c.page("__t.click(__t.byText('.mcp-form .btn', 'Cancel'))")
      await c.closeModal()
    }
  },
  {
    name: 'Connectors: sign in to a server that wants OAuth, sign out, a popular connector, copy one from Claude Code',
    run: async (c) => {
      const oauth = await startOAuthMcp()
      try {
        await c.page('window.confirm = () => true; true')
        await c.openSettings('Connectors')
        await c.page("__t.click(__t.byText('.mcp-manager .btn', 'Add a server'))")
        await c.page(`(() => { const t = __t.q('.mcp-form select[name="type"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(t, 'http'); t.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
        await c.page(`__t.setValue(__t.q('.mcp-form input[name="name"]'), 'secure')`)
        await c.page(`__t.setValue(__t.q('.mcp-form input[name="url"]'), ${JSON.stringify(oauth.url)})`)
        await c.page("__t.click(__t.byText('.mcp-form .btn', 'Save'))")
        await c.waitFor('listed', "!!__t.q('.mcp-server .mcp-server-name') && __t.byText('.mcp-server', 'secure') && !__t.q('.mcp-form')")
        const row = "__t.qa('.mcp-manager .mcp-server').find((r) => r.querySelector('.mcp-server-name')?.textContent === 'secure')"
        await c.page(`__t.click(${row}.querySelector('button[title^="Test"]'))`)
        await c.waitFor('it wants you to sign in', `${row}.innerText.includes('wants you to sign in') && ${row}.querySelector('button[name=signIn]').classList.contains('primary')`, 30000)
        // Sign in: the browser opens the server's sign-in page, which sends you back to Photon
        const before = c.opened.length
        await c.page(`__t.click(${row}.querySelector('button[name=signIn]'))`)
        await c.until('the sign-in page opened', () => c.opened.slice(before).some((u) => u.startsWith(oauth.base + '/authorize')), 20000)
        const authUrl = c.opened.slice(before).find((u) => u.startsWith(oauth.base + '/authorize'))
        const back = await fetch(authUrl)
        if (!(await back.text()).includes('Signed in')) throw new Error('the redirect back to Photon did not sign in')
        await c.waitFor('signed in', `!!${row}.querySelector('button[name=signOut]') && __t.text('.connectors-note').includes('Signed in')`, 20000)
        if (oauth.state.registered !== 1 || oauth.state.tokens !== 1) throw new Error(`registered ${oauth.state.registered}, tokens ${oauth.state.tokens}`)
        // the token reaches the server: Test connects now
        await c.page(`__t.click(${row}.querySelector('button[title^="Test"]'))`)
        await c.waitFor('connected with the token', `${row}.innerText.includes('Connected to e2e-secure · 1 tool')`, 30000)
        if (oauth.state.lastAuthorization !== 'Bearer access-1') throw new Error('no token sent: ' + oauth.state.lastAuthorization)
        await c.shot('connectors-signed-in')
        await c.page(`__t.click(${row}.querySelector('button[name=signOut]'))`)
        await c.waitFor('signed out', `!!${row}.querySelector('button[name=signIn]')`)
        // a popular connector that needs no sign-in: one click
        await c.page(`__t.click(__t.q('.connector-card[data-connector="context7"] .btn'))`)
        await c.waitFor('added', `__t.qa('.mcp-manager .mcp-server-name').some((n) => n.textContent === 'context7') && __t.text('.connector-card[data-connector="context7"] .btn') === 'Added'`)
        await c.closeModal()
        // a server Claude Code has: copied, so DeepSeek chats get it too
        c.write(c.file('claude-config.json'), JSON.stringify({ mcpServers: { 'cc-weather': { command: 'node', args: ['weather.mjs'] } }, projects: {} }))
        await c.openSettings('Connectors')
        await c.waitFor('listed from Claude Code', `!!__t.q('[data-claude-server="cc-weather"]')`)
        await c.page(`__t.click(__t.q('[data-claude-server="cc-weather"] .btn'))`)
        await c.waitFor('copied', `__t.qa('.mcp-manager .mcp-server-name').some((n) => n.textContent === 'cc-weather') && __t.text('[data-claude-server="cc-weather"] .btn') === 'Copied'`)
        // leave chats without servers that aren't there
        await c.page(`window.api.getSettings().then((s) => { const m = { ...s.mcpServers }; delete m['cc-weather']; delete m.context7; delete m.secure; return window.api.setSettings({ mcpServers: m }) }).then(() => true)`)
        await c.closeModal()
      } finally {
        await oauth.close()
      }
    }
  },
  {
    name: 'Skills: create one, edit it, switch it off, add one from a .zip, delete',
    run: async (c) => {
      const skills = c.file('claude-home/skills')
      await c.page('window.confirm = () => true; true')
      await c.openSettings('Skills')
      await c.waitFor('skills listed', "!!__t.q('.skills-panel') && !__t.text('.skills-panel').includes('Looking for skills')")
      await c.page("__t.click(__t.q('button[name=newSkill]'))")
      await c.page(`__t.setValue(__t.q('input[name=skillName]'), 'Release Notes')`)
      await c.page(`__t.setValue(__t.q('textarea[name=skillDescription]'), 'Write release notes from the git log.')`)
      await c.page(`__t.setValue(__t.q('textarea[name=skillBody]'), '# Release notes\\n\\nGroup changes by feature.')`)
      await c.page("__t.click(__t.q('button[name=saveSkill]'))")
      await c.waitFor('created', `!!__t.q('[data-skill="release-notes"]') && !__t.q('.skill-form')`)
      await c.until('written to the skills folder', () => c.read(c.file('claude-home/skills/release-notes/SKILL.md')).toString().includes('description: "Write release notes from the git log."'))
      await c.page(`__t.click(__t.byText('[data-skill="release-notes"] .btn', 'Edit'))`)
      await c.waitFor('the editor has it', `__t.q('textarea[name=skillBody]')?.value.includes('Group changes by feature.')`)
      await c.page(`__t.setValue(__t.q('textarea[name=skillDescription]'), 'Write release notes. Use for changelogs.')`)
      await c.page("__t.click(__t.q('button[name=saveSkill]'))")
      await c.waitFor('saved', `__t.text('[data-skill="release-notes"]').includes('Use for changelogs.') && !__t.q('.skill-form')`)
      await c.page(`__t.click(__t.q('[data-skill="release-notes"] .mcp-switch input'))`)
      await c.waitFor('switched off', `__t.q('[data-skill="release-notes"]').classList.contains('off')`)
      const s = await c.page('window.api.getSettings()')
      if (JSON.stringify(s.disabledSkills) !== '["release-notes"]') throw new Error('disabledSkills: ' + JSON.stringify(s.disabledSkills))
      // from a .zip, with the skill in a folder inside it
      const zip = c.file('pdf-tools.zip')
      c.write(zip, makeZip([
        { name: 'pdf-tools/SKILL.md', data: '---\nname: pdf-tools\ndescription: >\n  Fill in and merge PDFs.\n  Use for any PDF.\n---\nUse scripts/merge.py.' },
        { name: 'pdf-tools/scripts/merge.py', data: 'print("merge")' }
      ]))
      c.answers.push(zip)
      await c.page("__t.click(__t.q('button[name=importSkill]'))")
      await c.waitFor('added from the zip', `__t.text('[data-skill="pdf-tools"]').includes('Fill in and merge PDFs. Use for any PDF.')`)
      await c.until('its files too', () => c.exists(c.file('claude-home/skills/pdf-tools/scripts/merge.py')))
      await c.shot('skills')
      await c.page(`__t.click(__t.byText('[data-skill="release-notes"] .btn', 'Delete'))`)
      await c.waitFor('deleted', `!__t.q('[data-skill="release-notes"]')`)
      await c.until('gone from the folder', () => !c.exists(c.file('claude-home/skills/release-notes')))
      if (!c.exists(skills)) throw new Error('the skills folder went too')
      await c.closeModal()
    }
  },
  {
    name: 'Plugins: add a marketplace, find and install a plugin, its skill shows up, switch it off, uninstall',
    run: async (c) => {
      // a marketplace in a folder, with one plugin that has a skill and an MCP server
      const m = c.file('market')
      c.mkdir(c.file('market/.claude-plugin'))
      c.mkdir(c.file('market/plugins/hello/.claude-plugin'))
      c.mkdir(c.file('market/plugins/hello/skills/greet'))
      c.write(c.file('market/.claude-plugin/marketplace.json'), JSON.stringify({ name: 'e2e-market', owner: { name: 'E2E' }, plugins: [{ name: 'hello', source: './plugins/hello', description: 'Says hello', version: '1.0.0' }] }))
      c.write(c.file('market/plugins/hello/.claude-plugin/plugin.json'), JSON.stringify({ name: 'hello', version: '1.0.0', description: 'Says hello' }))
      c.write(c.file('market/plugins/hello/skills/greet/SKILL.md'), '---\nname: greet\ndescription: Greet the user warmly\n---\nSay hello.\n')
      c.write(c.file('market/plugins/hello/.mcp.json'), JSON.stringify({ mcpServers: { hi: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hi.js'] } } }))
      await c.page('window.confirm = () => true; true')
      await c.openSettings('Plugins')
      await c.waitFor('nothing installed', "__t.text('.plugins-panel').includes('No plugins yet')", 60000)
      await c.page(`__t.setValue(__t.q('input[name=marketplaceSource]'), ${JSON.stringify(m)})`)
      await c.page("__t.click(__t.q('button[name=addMarketplace]'))")
      await c.waitFor('marketplace added', `!!__t.q('[data-marketplace="e2e-market"]')`, 60000)
      await c.page("__t.click(__t.q('button[name=browsePlugins]'))")
      await c.waitFor('plugins listed', "!!__t.q('input[name=pluginSearch]')", 120000)
      await c.page(`__t.setValue(__t.q('input[name=pluginSearch]'), 'says hello')`)
      await c.waitFor('found', `!!__t.q('[data-available="hello@e2e-market"]')`)
      await c.page(`__t.click(__t.q('[data-available="hello@e2e-market"] .btn'))`)
      await c.waitFor('installed', `__t.text('[data-plugin="hello@e2e-market"]').includes('1 skill · 1 MCP server') && __t.text('[data-available="hello@e2e-market"] .btn') === 'Installed'`, 90000)
      await c.shot('plugins')
      await c.page(`__t.click(__t.q('.nav-item[data-tab="skills"]'))`)
      await c.waitFor('its skill on the Skills page', `__t.text('[data-skill="hello:greet"]').includes('Greet the user warmly')`)
      await c.page(`__t.click(__t.q('.nav-item[data-tab="plugins"]'))`)
      await c.waitFor('plugins again', `!!__t.q('[data-plugin="hello@e2e-market"]')`, 60000)
      await c.page(`__t.click(__t.q('[data-plugin="hello@e2e-market"] .mcp-switch input'))`)
      await c.waitFor('switched off', `__t.q('[data-plugin="hello@e2e-market"]')?.classList.contains('off')`, 60000)
      await c.page(`__t.click(__t.byText('[data-plugin="hello@e2e-market"] .btn', 'Uninstall'))`)
      await c.waitFor('uninstalled', `!__t.q('[data-plugin="hello@e2e-market"]') && __t.text('.plugins-panel').includes('No plugins yet')`, 60000)
      await c.closeModal()
    }
  },
  {
    name: 'an artifact that errors: Fix with Claude, and open it in the browser',
    run: async (c) => {
      await c.page("__t.click(__t.q('.side-new'))")
      // wait for the new chat itself: typing into the previous chat's box just before it's replaced loses the message
      await c.waitFor('the new chat', "__t.qa('.turn').length === 0 && !!__t.q('.chat-empty h2.greeting')")
      await c.send('make broken artifact', 'I made a page (it has a bug).')
      await c.waitFor('the error', "__t.text('.artifact-error').includes('boom from the page')", 15000)
      await c.shot('artifact-error')
      await c.page(`__t.click(__t.q('.artifact-head button[title="Open in your browser"]'))`)
      await c.until('opened in the browser', () => c.opened.some((u) => u.startsWith('file:') && decodeURIComponent(u).endsWith('Broken page.html')))
      await c.page("__t.click(__t.byText('.artifact-error .btn', 'Fix with Claude'))")
      await c.waitFor('asked Claude', "__t.qa('.msg-user').some((m) => m.innerText.includes('Broken page') && m.innerText.includes('boom from the page')) && !__t.q('.send.stop')", 15000)
      await c.waitFor('error bar gone', "!__t.q('.artifact-error')")
    }
  },
  {
    name: 'the Artifacts page lists every artifact',
    run: async (c) => {
      await c.page("__t.click(__t.byText('.side-nav', 'Artifacts'))")
      await c.waitFor('gallery', "__t.text('.page-head h1') === 'Artifacts' && __t.qa('.artifact-tile').length === 2")
      await c.page("__t.click(__t.byText('.kind-chip', 'Apps'))")
      await c.waitFor('no apps', "__t.qa('.artifact-tile').length === 0 && __t.text('.page-inner').includes('No artifacts match')")
      await c.page("__t.click(__t.byText('.kind-chip', 'Web pages'))")
      await c.page("__t.setValue(__t.q('.page-search input'), 'demo')")
      await c.waitFor('one match', "__t.qa('.artifact-tile').length === 1 && __t.text('.artifact-tile').includes('Demo page')")
      await c.shot('artifacts-page')
      await c.page("__t.click(__t.q('.artifact-tile'))")
      await c.waitFor('opened in its chat', "__t.text('.artifact-panel .artifact-title') === 'Demo page'")
    }
  },
  {
    name: 'select several chats: pin, move to a project, export, delete',
    run: async (c) => {
      for (const t of ['throwaway one', 'throwaway two']) {
        await c.page("__t.click(__t.q('.side-new'))")
        // wait for the new chat itself, as above: the previous chat's box can still be there for a moment
        await c.waitFor('the new chat', "__t.qa('.turn').length === 0 && !!__t.q('.chat-empty h2.greeting')")
        await c.send(t, 'Echo: ' + t)
      }
      await c.waitFor('titled', "__t.qa('.session-title').filter((e) => e.textContent.startsWith('Chat about throwaway')).length === 2")
      const ctrlClick = (t) => `(() => { __t.qa('.session-item').find((e) => e.textContent.includes(${JSON.stringify(t)})).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); return true })()`
      await c.page(ctrlClick('Chat about throwaway one'))
      await c.page(ctrlClick('Chat about throwaway two'))
      await c.waitFor('two selected', "__t.text('.bulk-count') === '2 selected' && __t.qa('.session-item.selected').length === 2")
      await c.shot('bulk-select')
      await c.page(`__t.click(__t.q('.bulk-bar button[title="Pin"]'))`)
      await c.waitFor('pinned', "__t.qa('.side-section').some((s) => s.textContent.includes('Pinned') && s.textContent.includes('throwaway one') && s.textContent.includes('throwaway two'))")
      await c.page("__t.click(__t.q('.bulk-move .menu-trigger'))")
      await c.menuItem('E2E project')
      await c.waitFor('moved', "__t.text('.toast').includes('Moved 2 chats to “E2E project”')")
      const zip = c.file('two-chats.zip')
      c.answers.push(zip)
      await c.page(`__t.click(__t.q('.bulk-bar button[title="Export…"]'))`)
      await c.waitFor('export dialog', "__t.text('.export-dialog').includes('Selected chats')")
      await c.page("__t.click(__t.byText('.export-dialog .btn', 'Export ZIP'))")
      await c.waitFor('exported', "__t.text('.export-dialog').includes('Exported')")
      if (c.read(zip).subarray(0, 2).toString() !== 'PK') throw new Error('not a ZIP file')
      await c.page("__t.click(__t.byText('.export-dialog .btn', 'Done'))")
      await c.page('window.confirm = () => true; true')
      await c.page("__t.click(__t.q('.bulk-delete'))")
      await c.waitFor('deleted', "!__t.qa('.session-title').some((e) => e.textContent.includes('throwaway')) && !__t.q('.bulk-bar')")
    }
  },
  {
    name: 'drag a chat onto a project',
    run: async (c) => {
      await c.page("__t.click(__t.q('.side-new'))")
      await c.send('drag me please', 'Echo: drag me please')
      await c.waitFor('titled', "__t.qa('.session-title').some((e) => e.textContent.includes('Chat about drag me'))")
      await c.page("__t.click(__t.byText('.side-nav', 'Projects'))")
      await c.waitFor('project cards', "!!__t.byText('.project-card', 'E2E project')")
      await c.page(`(() => {
        const item = __t.qa('.session-item').find((e) => e.textContent.includes('Chat about drag me'))
        const card = __t.byText('.project-card', 'E2E project')
        const dt = new DataTransfer()
        item.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }))
        card.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
        card.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
        return true
      })()`)
      await c.waitFor('moved', "__t.text('.toast').includes('Moved 1 chat to “E2E project”')")
      await c.waitFor('the project has it', "__t.byText('.project-card', 'E2E project').textContent.includes('2 chats')")
    }
  },
  {
    name: 'project folders: from the project page and from a chat, and new projects from a folder',
    run: async (c) => {
      const [main, docs, assets, lab] = ['doraemon-app', 'doraemon-docs', 'doraemon-assets', 'gadget-lab'].map((n) => c.file(n))
      for (const d of [main, docs, assets, lab]) c.mkdir(d)
      await c.page("__t.click(__t.byText('.project-card', 'E2E project'))")
      await c.waitFor('project page', "__t.text('.project-title-row h1') === 'E2E project'")
      c.answers.push(main)
      await c.page("__t.click(__t.byText('.folders-card .link-btn', 'Add folder'))")
      await c.waitFor('the main folder', "__t.text('.project-dirs').includes('doraemon-app') && __t.text('.project-dirs').includes('main')")
      c.answers.push(docs)
      await c.page("__t.click(__t.byText('.folders-card .link-btn', 'Add folder'))")
      await c.waitFor('a second folder', "__t.qa('.project-dirs li').length === 2")
      await c.shot('project-folders')
      await c.page("__t.click(__t.q('.project-chat'))")
      await c.waitFor('a chat in the project', "__t.text('.titlebar .crumb').includes('E2E project')")
      await c.page("__t.click(__t.q('.title-menu .menu-trigger'))")
      await c.waitFor('the project’s folders in its menu', "!!__t.byText('.menu-item', 'doraemon-app') && __t.byText('.menu-item', 'doraemon-docs').textContent.includes('From the project')")
      if (await c.page("__t.qa('.menu-pop > *').some((e) => getComputedStyle(e).flexShrink !== '0')")) throw new Error('menu rows can still be squeezed')
      await c.shot('chat-folder-menu')
      c.answers.push(assets)
      await c.menuItem('Add a folder to “E2E project”')
      await c.page("__t.click(__t.q('.title-menu .menu-trigger'))")
      await c.waitFor('added for the whole project', "!!__t.byText('.menu-item', 'doraemon-assets')")
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('menu closed', "!__t.q('.menu-item')")
      await c.page("__t.click(__t.byText('.side-nav', 'Projects'))")
      await c.page("__t.click(__t.byText('.page-head .btn', 'New project'))")
      c.answers.push(lab)
      await c.page("__t.click(__t.byText('.project-form .btn', 'Choose'))")
      await c.waitFor('named after the folder', "__t.q('.project-form input').value === 'gadget-lab'")
      await c.page("__t.click(__t.byText('.project-form .btn', 'Create project'))")
      await c.waitFor('created with its folder', "__t.text('.project-title-row h1') === 'gadget-lab' && __t.text('.project-dirs').includes('gadget-lab')")
    }
  },
  {
    name: 'the sidebar: drag to resize, chats by folder with +, your name at the bottom',
    run: async (c) => {
      const width = "Math.round(__t.q('.sidebar').getBoundingClientRect().width)"
      const before = await c.page(width)
      await c.page(`(() => {
        const r = __t.q('.side-resizer')
        const x = r.getBoundingClientRect().left + 2
        r.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: x, clientY: 300 }))
        window.dispatchEvent(new MouseEvent('mousemove', { clientX: x + 120, clientY: 300 }))
        window.dispatchEvent(new MouseEvent('mouseup', { clientX: x + 120, clientY: 300 }))
        return true
      })()`)
      await c.waitFor('wider', `${width} === ${before + 120}`)
      if ((await c.page("localStorage.getItem('sidebarWidth')")) !== String(before + 120)) throw new Error('the width should be remembered')
      await c.shot('sidebar-wide')
      await c.page("__t.q('.side-resizer').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true")
      await c.waitFor('back to the default width', `${width} === 272`)
      // chats are grouped by folder or project; "+" starts a new chat there
      await c.page(`__t.click(__t.q('.side-section[data-group*="feature-e2e-test"] .group-add'))`)
      await c.waitFor('a new chat in that folder', "__t.text('.titlebar .pill-btn .pill-label') === 'feature-e2e-test' && !__t.q('.msg-user')")
      await c.page(`__t.click(__t.q('.side-section[data-group^="project:"] .group-add'))`)
      await c.waitFor('a new chat in the project, in its main folder', "__t.text('.titlebar .crumb').includes('E2E project') && __t.text('.titlebar .pill-btn .pill-label') === 'doraemon-app'")
      await c.page("__t.click(__t.q('.group-menu .menu-trigger'))")
      await c.menuItem('Date')
      await c.waitFor('grouped by date', "!!__t.byText('.group-row .group-label', 'Today')")
      await c.page("__t.click(__t.q('.group-menu .menu-trigger'))")
      await c.menuItem('Folder and project')
      await c.waitFor('grouped by folder again', "!__t.byText('.group-row .group-label', 'Today') && !!__t.q(`.side-section[data-group^='folder:']`)")
      // your name and plan at the bottom
      await c.openSettings('General')
      // typed, then Settings closed straight away with Esc: still saved
      await c.page(`(() => { const i = __t.q('input[name="userName"]'); i.focus(); __t.setValue(i, 'Paartha'); return true })()`)
      await c.closeModal()
      await c.waitFor('your name in the sidebar', "__t.text('.account-name') === 'Paartha' && __t.text('.side-account .avatar').trim() === 'P' && __t.text('.account-plan').includes('Max')")
      // or change it right there: account menu → Change name…, Enter saves, Esc cancels
      await c.page("__t.click(__t.q('.account-menu .menu-trigger'))")
      await c.menuItem('Change name…')
      await c.waitFor('the name field in the sidebar', "document.activeElement === __t.q('.account-name-input') && __t.q('.account-name-input').value === 'Paartha'")
      await c.page("(() => { const i = __t.q('.account-name-input'); __t.setValue(i, 'Partha M'); __t.key(i, 'Enter'); return true })()")
      await c.waitFor('the new name', "__t.text('.account-name') === 'Partha M' && !__t.q('.account-name-input')")
      await c.page("__t.click(__t.q('.account-menu .menu-trigger'))")
      await c.menuItem('Change name…')
      await c.page("(() => { const i = __t.q('.account-name-input'); __t.setValue(i, 'Nope'); __t.key(i, 'Escape'); return true })()")
      await c.waitFor('Esc keeps the old name', "__t.text('.account-name') === 'Partha M' && !__t.q('.account-name-input')")
      // a profile picture: the file chooser is answered with a 300×200 PNG, which comes back as a square
      await c.page(`(() => {
        const cv = document.createElement('canvas'); cv.width = 300; cv.height = 200
        const g = cv.getContext('2d'); g.fillStyle = '#e44'; g.fillRect(0, 0, 300, 200)
        window.__pickFile = cv.toDataURL('image/png')
        if (!window.__clickPatched) {
          window.__clickPatched = true
          const click = HTMLInputElement.prototype.click
          HTMLInputElement.prototype.click = function () {
            if (this.type !== 'file' || !window.__pickFile) return click.call(this)
            // (not fetch(): the page's CSP doesn't allow fetching data: URLs)
            const [head, b64] = window.__pickFile.split(',')
            const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))
            const dt = new DataTransfer(); dt.items.add(new File([bytes], 'me.png', { type: head.slice(5, head.indexOf(';')) }))
            this.files = dt.files; this.dispatchEvent(new Event('change'))
          }
        }
        return true
      })()`)
      await c.page("__t.click(__t.q('.account-menu .menu-trigger'))")
      await c.menuItem('Add profile picture…')
      await c.waitFor('your picture in the sidebar', "(() => { const i = __t.q('.side-account img.avatar'); return !!i && i.complete && i.naturalWidth === 160 && i.naturalHeight === 160 && i.src.startsWith('data:image/') })()")
      await c.shot('sidebar-picture')
      await c.openSettings('General')
      await c.waitFor('the picture in Settings', "!!__t.q('.profile-picture img.avatar') && !!__t.q('button[name=removePicture]')")
      await c.page("window.__pickFile = 'data:text/plain;base64,aGVsbG8='")
      await c.page("__t.click(__t.q('button[name=choosePicture]'))")
      await c.waitFor('a file that isn’t a picture is refused', "__t.text('.modal .notice.error').includes('isn’t a picture') && !!__t.q('.profile-picture img.avatar')")
      await c.page("__t.click(__t.q('button[name=removePicture]'))")
      await c.waitFor('picture removed', "!__t.q('.profile-picture img.avatar') && !__t.q('.side-account img.avatar') && __t.text('.side-account .avatar').trim() === 'P'")
      await c.page(`(() => { const i = __t.q('input[name="userName"]'); i.focus(); __t.setValue(i, 'Paartha'); return true })()`)
      await c.closeModal()
      await c.waitFor('name from Settings again', "__t.text('.account-name') === 'Paartha'")
      await c.page("window.__pickFile = null")
      await c.shot('sidebar')
    }
  },
  {
    name: 'Remote Control: /remote-control opens it; trust, turn on, link and QR code, stop',
    run: async (c) => {
      const folder = c.file('remote-work')
      c.mkdir(folder)
      c.write(c.file('claude-config.json'), JSON.stringify({ numStartups: 3, projects: {} }))
      await c.page("__t.click(__t.q('.side-new'))")
      // the chat before was in a project: the new one is open once the project's name is gone from the top bar
      await c.waitFor('the new chat', "!__t.q('.titlebar .crumb') && !__t.q('.msg-user')")
      c.answers.push(folder)
      await c.page("__t.click(__t.q('.title-menu .menu-trigger'))")
      await c.menuItem('Change')
      await c.waitFor('working in that folder', "__t.text('.titlebar .pill-btn .pill-label') === 'remote-work'")
      await c.page("__t.setValue(__t.q('.composer-input'), '/remote-control'); __t.key(__t.q('.composer-input'), 'Enter')")
      await c.waitFor('the Remote Control panel', "!!__t.q('.remote-dialog') && __t.q('.remote-dialog input').value.endsWith('remote-work')")
      if (await c.page("!!__t.q('.msg-user')")) throw new Error('/remote-control should not go to Claude')
      await c.page("__t.click(__t.byText('.remote-dialog .btn', 'Start Remote Control'))")
      await c.waitFor('asks to trust the folder', "__t.text('.remote-dialog').includes('Trust this folder in Claude Code?')", 15000)
      await c.page("__t.click(__t.byText('.remote-dialog .btn', 'Trust and start'))")
      await c.waitFor('asks to turn it on', "__t.text('.remote-dialog').includes('Turn on Remote Control?')", 15000)
      const cfg = JSON.parse(c.read(c.file('claude-config.json')).toString())
      if (cfg.numStartups !== 3 || !Object.entries(cfg.projects).some(([k, v]) => k.endsWith('/remote-work') && v.hasTrustDialogAccepted)) throw new Error('the folder should be trusted, other settings kept')
      await c.page("__t.click(__t.byText('.remote-dialog .btn', 'Turn on'))")
      await c.waitFor('connected, with the link and a QR code', "__t.text('.remote-dialog').includes('Connected · remote-work · main') && __t.text('.remote-url') === 'https://claude.ai/code/session_e2eFake01' && !!__t.q('.remote-qr svg')", 15000)
      await c.shot('remote-control')
      await c.page("__t.click(__t.byText('.remote-dialog .btn', 'Open in browser'))")
      await c.until('the link opened', () => c.opened.includes('https://claude.ai/code/session_e2eFake01'))
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('the phone button shows it is on', "!__t.q('.remote-dialog') && !!__t.q('.remote-btn .remote-dot')")
      await c.page("__t.click(__t.q('.remote-btn'))")
      await c.page("__t.click(__t.byText('.remote-dialog .btn', 'Stop Remote Control'))")
      await c.waitFor('stopped', "__t.text('.remote-pill') === 'Off' && !__t.q('.remote-btn .remote-dot')")
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('closed', "!__t.q('.remote-dialog')")
    }
  },
  {
    name: 'Design: describe a prototype and Claude builds it on the canvas',
    run: async (c) => {
      await c.page("__t.click(__t.byText('.side-nav', 'Design'))")
      await c.waitFor('the Design page', "__t.text('.page-head h1') === 'Design' && !!__t.q('.design-start') && !__t.q('.design-card')")
      await c.page("__t.click(__t.byText('.design-kind', 'Slide deck'))")
      await c.waitFor('slide deck picked', "__t.q('.design-kind.on')?.innerText.includes('Slide deck') && __t.text('.design-start .btn.primary').includes('slide deck')")
      await c.page("__t.click(__t.byText('.design-kind', 'Prototype'))")
      await c.page("__t.setValue(__t.q('.design-prompt'), 'Design a bakery landing page')")
      // the model, effort and permission mode the design's chat starts with
      await c.page("__t.click(__t.q('.design-model .menu-trigger'))")
      await c.menuItem('Fake model')
      await c.page("__t.click(__t.q('.design-model .menu-trigger'))")
      await c.menuItem('Low')
      await c.page("__t.click(__t.q('.design-mode .menu-trigger'))")
      await c.menuItem('Auto-accept edits')
      await c.waitFor('the choices shown', "__t.text('.design-model .model-name') === 'Fake model' && __t.text('.design-model .menu-trigger').includes('Low') && __t.text('.design-mode .menu-trigger') === 'Edits'")
      await c.shot('design-start')
      await c.page("__t.click(__t.byText('.design-start .btn.primary', 'Create'))")
      await c.waitFor('the design opens beside its chat', "__t.text('.titlebar .crumb') === 'Design' && !!__t.q('.chat-row.design-row .design-canvas') && __t.text('.design-kind-tag') === 'Prototype'")
      await c.waitFor('its chat uses them', "__t.text('.composer-below .model-name') === 'Fake model' && __t.text('.composer-below').includes('Low') && __t.text('.below-menu.mode-acceptEdits .menu-trigger') === 'Edits'")
      // effort is an app-wide setting: back to the default (medium) for the steps after this one
      await c.page("__t.click(__t.byText('.composer-below .below-menu .menu-trigger', 'Fake model'))")
      await c.waitFor('the effort list', "__t.qa('.menu-item').some((e) => e.innerText.trim().startsWith('Medium'))")
      await c.page("__t.click(__t.qa('.menu-item').filter((e) => e.innerText.trim().startsWith('Medium')).pop())")
      await c.waitFor('effort back to the default', "__t.text('.composer-below .model-name') === 'Fake model' && __t.text('.composer-below').includes('Medium') && !__t.text('.composer-below').includes('Low')")
      // the page builds up on the canvas while Claude is still writing it (scripts wait for the finished page)
      await c.waitFor('writing, with its name', "__t.text('.design-writing').startsWith('Writing Bakery landing page') && __t.text('.design-name') === 'Bakery landing page'")
      await c.waitForFrame('the page so far', "!!document.getElementById('hero') && document.querySelectorAll('.loaf').length < 6 && !document.body.dataset.ready", 10000, 'artifact://draft')
      await c.shot('design-writing')
      if (!(await c.page("__t.qa('.artifact-chip').some((e) => e.innerText.includes('Bakery landing page') && e.innerText.includes('Writing'))"))) throw new Error('the card in the chat should say it is being written')
      await c.waitFor('Claude replied', "__t.qa('.turn').some((t) => t.innerText.includes('I designed a landing page')) && !__t.q('.send.stop')", 15000)
      await c.waitFor('the finished design on the board', "!__t.q('.design-draft') && !__t.q('.design-writing') && __t.qa('.board-frame').length === 1 && __t.q('.board-frame iframe')?.style.width === '1440px' && __t.text('.board-label').includes('Bakery landing page')")
      await c.waitForFrame('the page, its script run', "document.getElementById('hero')?.textContent === 'Fresh bread daily' && document.querySelectorAll('.loaf').length === 6 && document.body.dataset.ready === 'yes'")
      if (!(await c.page("__t.q('.side-nav.active')?.innerText.includes('Design')"))) throw new Error('the sidebar should show Design as open')
      if (await c.page("__t.qa('.session-item').some((e) => e.innerText.toLowerCase().includes('bakery'))")) throw new Error('designs belong on the Design page, not in the chat list')
      await c.shot('design-canvas')
    }
  },
  {
    name: 'Design: open the frame, mobile size, and a comment on one element becomes a new version',
    run: async (c) => {
      await c.page(`__t.click(__t.q('.board-label button[title="Open"]'))`)
      await c.waitFor('the frame open', "!!__t.q('.design-back') && __t.text('.design-toolbar .design-name') === 'Bakery landing page' && !!__t.q('.design-frame iframe')")
      await c.page(`__t.click(__t.q('.design-viewports button[title^="Mobile"]'))`)
      await c.waitFor('a phone-sized frame', "!!__t.q('.design-frame.device') && __t.q('.design-frame iframe').style.width === '390px'")
      await c.page("__t.click(__t.q('.design-comment-btn'))")
      await c.waitFor('comment mode', "!!__t.q('.design-comment-btn.on') && !!__t.q('.design-hint')")
      // clicking the headline inside the design picks it instead of reaching the page
      await c.waitForFrame('comment mode in the page', "document.documentElement.style.cursor === 'crosshair'")
      await c.frame("document.getElementById('hero').click(); true")
      await c.waitFor('the comment box', "!!__t.q('.design-comment') && __t.text('.design-comment-target').includes('Fresh bread daily')")
      await c.page("__t.setValue(__t.q('.design-comment textarea'), 'Make the headline warmer')")
      await c.shot('design-comment')
      await c.page("__t.key(__t.q('.design-comment textarea'), 'Enter')")
      await c.waitFor('sent with the element', "!__t.q('.design-comment') && __t.qa('.msg-user').some((m) => m.innerText.includes('#hero') && m.innerText.includes('Make the headline warmer'))")
      await c.waitFor('version 2 on the canvas', "__t.text('.design-toolbar .version-menu').includes('v2') && !__t.q('.send.stop')", 15000)
      if (!(await c.page("__t.qa('.artifact-chip').some((e) => e.innerText.includes('Updated · version 2'))"))) throw new Error('the update card should say which version it made')
      await c.waitForFrame('the new headline', "document.getElementById('hero')?.textContent === 'Warm bread, every morning'")
      // earlier versions stay one click away
      await c.page("__t.click(__t.q('.design-toolbar .version-menu .menu-trigger'))")
      await c.menuItem('Version 1')
      await c.waitForFrame('version 1 again', "document.getElementById('hero')?.textContent === 'Fresh bread daily'")
      await c.page("__t.click(__t.q('.design-comment-btn'))")
      await c.waitFor('comment mode off', "!__t.q('.design-comment-btn.on') && !__t.q('.design-hint')")
    }
  },
  {
    name: 'Design: export as PDF and PNG',
    run: async (c) => {
      const pdf = c.file('bakery.pdf')
      c.answers.push(pdf)
      await c.page("__t.click(__t.q('.design-export .menu-trigger'))")
      await c.menuItem('PDF')
      await c.until('the PDF', () => c.exists(pdf) && c.read(pdf).subarray(0, 5).toString() === '%PDF-', 30000)
      await c.waitFor('saved notice', "__t.text('.design-notice').includes('bakery.pdf')")
      const png = c.file('bakery.png')
      c.answers.push(png)
      await c.page("__t.click(__t.q('.design-export .menu-trigger'))")
      await c.menuItem('PNG image')
      await c.until('the PNG', () => c.exists(png) && c.read(png).subarray(1, 4).toString() === 'PNG', 30000)
      if (process.env.LOCALCLAUDE_E2E_SHOTS) c.write(join(process.env.LOCALCLAUDE_E2E_SHOTS, 'design-export.png'), c.read(png))
      // the phone's width, and the whole page (at least the phone's screen), at twice the pixels
      const [width, height] = [c.read(png).readUInt32BE(16), c.read(png).readUInt32BE(20)]
      if (width !== 780 || height < 1688) throw new Error(`the PNG should be 780 wide and at least 1688 tall, not ${width}×${height}`)
    }
  },
  {
    name: 'Design: the Design page lists it, and it can be built in code',
    run: async (c) => {
      await c.page("__t.click(__t.byText('.titlebar .crumb', 'Design'))")
      await c.waitFor('listed with a preview', "__t.qa('.design-card').length === 1 && !!__t.q('.design-card .design-thumb iframe')")
      // the card's ⋯ menu shows in full: the card doesn't cut it off
      await c.page("__t.click(__t.q('.design-card .card-menu .menu-trigger'))")
      await c.waitFor(
        'the whole card menu on screen',
        // no box around it cuts it off (a scroll wouldn't show it: you can't scroll inside a card)
        `(() => {
          const last = __t.qa('.design-card .menu-item').at(-1)
          if (!last || !last.textContent.includes('Delete')) return false
          const r = last.getBoundingClientRect()
          for (let el = last.parentElement; el && !el.classList.contains('page-scroll'); el = el.parentElement) {
            const cs = getComputedStyle(el)
            if (el.classList.contains('menu-pop') || (cs.overflowX === 'visible' && cs.overflowY === 'visible')) continue
            const b = el.getBoundingClientRect()
            if (r.bottom > b.bottom + 0.5 || r.top < b.top - 0.5 || r.right > b.right + 0.5 || r.left < b.left - 0.5) return false
          }
          return true
        })()`
      )
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('menu closed', "!__t.q('.design-card .menu-item')")
      await c.shot('design-page')
      await c.page("__t.click(__t.q('.design-card'))")
      await c.waitFor('open again, on the board', "!!__t.q('.design-board .board-frame iframe')")
      await c.page(selectFrame('.board-frame'))
      await c.waitFor('the frame selected', "!!__t.q('.board-frame.selected') && __t.text('.design-toolbar .design-name') === 'Bakery landing page'")
      const proj = c.file('bakery-site')
      c.mkdir(proj)
      c.answers.push(proj)
      await c.page("__t.click(__t.q('.design-export .menu-trigger'))")
      await c.menuItem('Build it in code')
      await c.waitFor(
        'a new chat in that folder, asked to build it',
        "!__t.q('.design-canvas') && __t.text('.titlebar .pill-btn .pill-label') === 'bakery-site' && __t.qa('.msg-user').some((m) => m.innerText.includes('Build this design in this project') && m.innerText.includes('localclaude-handoff'))",
        15000
      )
      await c.waitFor('in the chat list', "__t.qa('.session-item').some((e) => e.classList.contains('active') && e.innerText.includes('Build this design'))")
    }
  },
  {
    name: 'Design: several frames written at once, a board to pan and zoom, open and present them, a PDF of all',
    run: async (c) => {
      await c.page("__t.click(__t.byText('.side-nav', 'Design'))")
      await c.waitFor('the Design page', "!!__t.q('.design-start')")
      await c.page("__t.setValue(__t.q('.design-prompt'), 'Design a travel app with a home screen and trip details')")
      await c.page("__t.click(__t.byText('.design-start .btn.primary', 'Create'))")
      // the design system builds up live, then both screens are written at the same time
      await c.waitFor('the design system being written', "!!__t.q('.board-frame .design-draft') && __t.qa('.board-section').some((s) => s.textContent === 'Design system')")
      await c.waitFor('both screens being designed at once', "__t.qa('.board-frame.pending').length === 2 && __t.text('.design-writing').includes('Designing 2 frames at once')", 10000)
      await c.shot('design-parallel')
      await c.waitFor('Claude replied', "__t.qa('.turn').some((t) => t.innerText.includes('two screens')) && !__t.q('.send.stop')", 15000)
      await c.waitFor('three frames in two sections', "__t.qa('.board-frame').length === 3 && !__t.q('.board-frame.pending') && __t.qa('.board-section').map((s) => s.textContent).join('|') === 'Design system|Mockups'")
      await c.waitFor('phone-sized screens', `__t.q('.board-frame[data-frame="home"] iframe')?.style.width === '390px' && __t.q('.board-frame[data-frame="trip"]').style.height === '844px'`)
      await c.waitForFrame('the home screen', "document.getElementById('home-title')?.textContent === 'Home'", 10000, '/home/')
      await c.shot('design-board')
      // Ctrl+scroll zooms; "Zoom to fit" brings it back
      const zoom = "__t.text('.design-zoom .menu-trigger')"
      const fitted = await c.page(zoom)
      await c.page("__t.q('.design-board').dispatchEvent(new WheelEvent('wheel', { deltaY: -200, ctrlKey: true, clientX: 700, clientY: 400, bubbles: true, cancelable: true })); true")
      await c.waitFor('zoomed in', `${zoom} !== ${JSON.stringify(fitted)}`)
      await c.page("__t.click(__t.q('.design-zoom .menu-trigger'))")
      await c.menuItem('Zoom to fit')
      await c.waitFor('fitted again', `${zoom} === ${JSON.stringify(fitted)}`)
      // open a frame at its own size, step to the next, back to the board
      await c.page(`__t.click(${homeLabel}.querySelector('button[title="Open"]'))`)
      await c.waitFor('Home open', "__t.text('.design-toolbar .design-name') === 'Home' && __t.text('.design-count').replace(/\\s/g, '') === '2/3' && !!__t.q('.design-frame.device')")
      await c.page("__t.key(window, 'ArrowRight')")
      await c.waitFor('the next frame', "__t.text('.design-toolbar .design-name') === 'Trip details'")
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('back to the board', "!!__t.q('.design-board') && !__t.q('.design-back')")
      await c.page("__t.click(__t.q('.design-present'))")
      await c.waitFor('presenting', "!!__t.q('.design-canvas.presenting') && !!__t.q('.design-frame')")
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('stopped presenting', "!__t.q('.design-canvas.presenting') && !!__t.q('.design-board')")
      // every frame as one PDF, a page per frame
      const pdf = c.file('travel.pdf')
      c.answers.push(pdf)
      await c.page("__t.click(__t.q('.design-export .menu-trigger'))")
      await c.menuItem('All frames as PDF')
      await c.until('the PDF', () => c.exists(pdf) && c.read(pdf).subarray(0, 5).toString() === '%PDF-', 30000)
      const pages = (c.read(pdf).toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length
      if (pages !== 3) throw new Error(`the PDF should have 3 pages, not ${pages}`)
      // a frame's PNG is exactly its size, at twice the pixels
      const png = c.file('home.png')
      c.answers.push(png)
      await c.page(`__t.click(${homeLabel}.querySelector('button[title="Download as PNG"]'))`)
      await c.until('the PNG', () => c.exists(png) && c.read(png).subarray(1, 4).toString() === 'PNG', 30000)
      const [w, h] = [c.read(png).readUInt32BE(16), c.read(png).readUInt32BE(20)]
      if (w !== 780 || h !== 1688) throw new Error(`the Home PNG should be 780×1688, not ${w}×${h}`)
    }
  },
  {
    name: 'Design board: drag a box to select frames, Ctrl+A, Space to pan, export only the selection',
    run: async (c) => {
      const rect = (key) => `(() => { const r = __t.q('.board-frame[data-frame="${key}"]').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })()`
      const home = await c.page(rect('home'))
      const trip = await c.page(rect('trip'))
      const drag = (from, to, down = {}) =>
        c.page(`(() => {
          const a = ${JSON.stringify(from)}, b = ${JSON.stringify(to)}
          const el = document.elementFromPoint(a.x, a.y)
          el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: a.x, clientY: a.y, ...${JSON.stringify(down)} }))
          window.dispatchEvent(new MouseEvent('mousemove', { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 }))
          window.dispatchEvent(new MouseEvent('mousemove', { clientX: b.x, clientY: b.y }))
          window.dispatchEvent(new MouseEvent('mouseup', { clientX: b.x, clientY: b.y }))
          return true
        })()`)
      const selected = "__t.qa('.board-frame.selected').length"
      // a box over both screens (not the design system above them) selects exactly those two
      await drag({ x: Math.min(home.l, trip.l) - 12, y: Math.min(home.t, trip.t) - 6 }, { x: Math.max(home.r, trip.r) + 12, y: Math.max(home.b, trip.b) + 12 })
      await c.waitFor('two frames selected', `${selected} === 2 && __t.text('.design-toolbar .design-name') === '2 frames selected' && !__t.q('.board-marquee')`)
      await c.shot('design-select')
      // Ctrl+C puts the two frames on the clipboard in the format a claude.ai Design canvas pastes
      const clip = await c.page(`(() => {
        const dt = new DataTransfer()
        const ev = new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })
        window.dispatchEvent(ev)
        return { html: dt.getData('text/html'), text: dt.getData('text/plain'), prevented: ev.defaultPrevented }
      })()`)
      const m = /^<span data-appifact-object="([A-Za-z0-9+/=]+)">([^<]*)<\/span>$/.exec(clip.html)
      if (!clip.prevented || !m) throw new Error('the copy should put a data-appifact-object span on the clipboard: ' + clip.html.slice(0, 120))
      const obj = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'))
      const boards = obj.data.artboards
      if (obj.appifact !== 1 || obj.kind !== 'design-artboards' || obj.data.v !== 1 || !obj.data.stamp || boards.length !== 2) throw new Error('wrong clipboard object: ' + JSON.stringify(obj).slice(0, 200))
      const b = boards.find((x) => x.title === 'Home')
      if (!b || b.w !== 390 || b.h !== 844 || b.stem !== 'home' || b.dx !== 0 || b.dy !== 0) throw new Error('the Home frame should be 390×844 at 0,0: ' + JSON.stringify({ ...b, src: '' }))
      const t = boards.find((x) => x.title === 'Trip details')
      if (!t || t.dx <= 390) throw new Error('Trip details should sit to the right of Home: dx=' + t?.dx)
      for (const need of ['<script src="./support.js"></script>', '<x-dc>', '<helmet>', 'data-dc-script', '"$preview":{"width":390,"height":844}', 'id="home-title"', 'width: 390px; height: 844px'])
        if (!b.src.includes(need)) throw new Error(`the artboard source is missing ${need}:\n${b.src}`)
      if (clip.text !== 'Home, Trip details' && clip.text !== 'Trip details, Home') throw new Error('plain-text copy should list the frames: ' + clip.text)
      await c.waitFor('copied notice', "__t.text('.design-notice').startsWith('Copied 2 frames. In claude.ai Design')")
      // export just those two: a 2-page PDF
      const pdf = c.file('selected.pdf')
      c.answers.push(pdf)
      await c.page("__t.click(__t.q('.design-export .menu-trigger'))")
      await c.menuItem('2 selected frames as PDF')
      await c.until('the PDF', () => c.exists(pdf) && c.read(pdf).subarray(0, 5).toString() === '%PDF-', 30000)
      const pages = (c.read(pdf).toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length
      if (pages !== 2) throw new Error(`the PDF should have 2 pages, not ${pages}`)
      // Ctrl+A selects all, Esc clears
      await c.page("__t.key(window, 'a', { ctrlKey: true })")
      await c.waitFor('all selected', `${selected} === 3 && __t.text('.design-toolbar .design-name') === '3 frames selected'`)
      await c.page("__t.key(window, 'Escape')")
      await c.waitFor('none selected', `${selected} === 0`)
      // a click on one frame selects it, a click on the empty board clears it
      await c.page(selectFrame('.board-frame[data-frame="home"]'))
      await c.waitFor('Home selected', `${selected} === 1 && __t.text('.design-toolbar .design-name') === 'Home'`)
      // holding Space, dragging moves the board and selects nothing
      const before = await c.page(rect('home'))
      await c.page("__t.key(window, ' ')")
      await c.waitFor('hand cursor', "!!__t.q('.design-board.hand')")
      await drag({ x: home.l - 12, y: home.t - 6 }, { x: home.l + 48, y: home.t + 34 })
      await c.page("window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true })); true")
      const after = await c.page(rect('home'))
      if (Math.round(after.l - before.l) !== 60 || Math.round(after.t - before.t) !== 40) throw new Error(`the board should move by 60×40, moved ${after.l - before.l}×${after.t - before.t}`)
      await c.waitFor('Space let go', "!__t.q('.design-board.hand')")
      // the hand tool does the same without a key
      await c.page("__t.click(__t.q('.design-tools button[title^=\"Hand\"]'))")
      await c.waitFor('hand tool on', "!!__t.q('.design-board.hand')")
      await c.page("__t.click(__t.q('.design-tools button[title^=\"Select\"]'))")
      await c.waitFor('select tool back', "!__t.q('.design-board.hand')")
    }
  }
]
