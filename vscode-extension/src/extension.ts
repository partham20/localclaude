// Photon for VS Code: your Photon's chats in VS Code, without the desktop app. It signs in to your
// Photon server with an app key (the server's Account page → Apps), and new chats start in the folder
// you have open (the server's own folder, so it fits best with VS Code connected to that machine, e.g.
// over Remote-SSH, or with the folder set in Settings → Photon).
//
// The chat can live in three places, each its own copy of the same page: the Photon side bar, an
// editor tab (beside your code or in the same group), and a tab maximized to fill the window.
import { createHash, randomBytes } from 'node:crypto'
import * as os from 'node:os'
import * as vscode from 'vscode'
import { checkForUpdate, startUpdateChecks } from './update'
import { cleanHandBack, readHandBack } from './authLink'
import { cleanVscode, VS_KEYS, vsOn, type VscodeSettings, type VsKey } from '../../src/shared/vscode'
import { connectPhoton, isAppKey, normalizeServer, type PhotonClient, type PhotonHello } from '../../src/shared/photonClient'

const KEY_SECRET = 'photon.appKey'
const PANEL = 'photon.panel'
const DIFF_SCHEME = 'photon-diff'
/** files on this computer, or on the remote one VS Code is connected to */
const FILE_SCHEMES = new Set(['file', 'vscode-remote'])
/** a file's path as its own machine writes it: C:\… on Windows, and /home/… on a Linux remote even
 *  when VS Code (and Photon) run on Windows */
const pathOf = (u?: vscode.Uri): string => (!u ? '' : u.scheme === 'file' ? u.fsPath : u.path)

/** Photon runs on this computer (so a folder here is a folder there too). */
export function serverIsHere(server: string): boolean {
  try {
    const host = new URL(server).hostname.replace(/^\[|\]$/g, '').toLowerCase()
    return host === 'localhost' || host === '::1' || host.startsWith('127.') || host === os.hostname().toLowerCase()
  } catch {
    return false
  }
}

// node:crypto, not the global `crypto`: older VS Code (and its remote servers) run extensions on Node 18,
// which has no global Web Crypto, so the panel failed to open there.
const random = (bytes: number): string => randomBytes(bytes).toString('base64url')

/** Where Photon's server hands a browser sign-in back to (src/main/server/connect.ts): an editor's own
 *  link (vscode://…), or VS Code on the web. Elsewhere the extension asks for an app key instead. */
const APP_SCHEMES = new Set(['vscode', 'vscode-insiders', 'vscodium', 'cursor', 'windsurf', 'code-oss', 'positron', 'trae', 'kiro'])
const WEB_EDITOR_HOSTS = [/^vscode\.dev$/, /^insiders\.vscode\.dev$/, /^[a-z0-9-]+\.github\.dev$/]
const canHandBack = (u: vscode.Uri): boolean =>
  u.scheme === 'https'
    ? WEB_EDITOR_HOSTS.some((r) => r.test(u.authority.replace(/:\d+$/, '')))
    : // in a browser (code-server and the like) an app link can't reach the editor
      vscode.env.uiKind !== vscode.UIKind.Web && APP_SCHEMES.has(u.scheme)

/** What the panel may ask of the server: chats only (no settings, accounts or sign-ins). */
const CALLS = new Set([
  'listSessions',
  'createSession',
  'deleteSession',
  'updateSession',
  'history',
  'isRunning',
  'send',
  'interrupt',
  'queued',
  'unqueue',
  'respond',
  'setMode',
  'setModel',
  'setEngine',
  'listModels',
  'deepseekModels',
  'opencodeModels',
  'companyModels',
  'engineModels',
  'listSkills',
  'getSettings',
  // the New Look's (the last ones need Photon 1.35.0 or newer)
  'searchChats',
  'usage',
  'chatActivity',
  'chatState',
  'chatGroups',
  'saveChatGroups',
  'sendNow',
  'setEffort',
  'forkChat',
  'runInBackground',
  'stopTask',
  // going back to before a message (Try again)
  'rewindPreview',
  'rewind',
  // typing @
  'searchFiles'
])

/** a file Claude changed: the lines around its edits, before and after */
interface Changed {
  path: string
  before: string
  after: string
}

/** The whole file with Claude's edit made, when the edit fits the file as it is here. */
export function withEdit(text: string, input: unknown): string | null {
  const i = (input ?? {}) as Record<string, unknown>
  if (typeof i.content === 'string') return i.content
  const crlf = text.includes('\r\n')
  let out = crlf ? text.replace(/\r\n/g, '\n') : text
  for (const e of (Array.isArray(i.edits) ? i.edits : [i]) as Record<string, unknown>[]) {
    const [from, to] = [e?.old_string ?? e?.oldString, e?.new_string ?? e?.newString]
    if (typeof from !== 'string' || typeof to !== 'string' || !from || !out.includes(from)) return null
    // a function, so "$&" in the new text stays as it is
    out = e.replace_all ? out.split(from).join(to) : out.replace(from, () => to)
  }
  return crlf ? out.replace(/\n/g, '\r\n') : out
}

/** a reply marked in a chat (see webview/bridge.ts), kept on this computer */
interface Bookmark {
  key: string
  text: string
}
const BOOKMARKS = 'photon.bookmarks'

/** what the server says happens, as far as notifications need it */
type ServerEvent =
  | { type: 'status'; sessionId: string; status: string }
  | { type: 'permission'; request: { requestId: string; sessionId: string; toolName: string } }
  | { type: 'permission-cancel'; requestId: string }
  | { type: 'turn-done'; sessionId: string; isError?: boolean }
  | { type: 'synced'; sessionId: string; removed?: boolean }

type Where = 'sidebar' | 'tab' | 'beside' | 'full'

/** A file or a selection for a message (see webview/message.ts, which turns it into text). */
interface Ref {
  path: string
  lines?: [number, number]
  code?: string
  lang?: string
}
/** how long a file may be to go along whole, when your Photon can't open it itself */
const MAX_FILE = 200_000

type FromView =
  | { type: 'ready' }
  | { type: 'focus' }
  | { type: 'call'; id: number; method: string; args: unknown[] }
  | { type: 'signIn' }
  | { type: 'signInKey' }
  | { type: 'cancelSignIn' }
  | { type: 'signOut' }
  | { type: 'openFile'; path: string; line?: number; cwd?: string }
  | { type: 'openDiff'; path: string; before: string; after: string }
  | { type: 'openServer' }
  | { type: 'openIn'; where: Where; chatId: string | null }
  | { type: 'toggleMaximize' }
  | { type: 'title'; title: string }
  | { type: 'pickFiles' }
  | { type: 'addActiveFile' }
  // the New Look's
  | { type: 'chat'; chatId: string | null; title: string }
  | { type: 'open'; chatId: string; fresh?: boolean }
  | { type: 'showChats' }
  | { type: 'badge'; count: number }
  | { type: 'width'; width: string }
  | { type: 'settings' }
  | { type: 'addDropped'; list: string[] }
  | { type: 'say'; text: string }
  | { type: 'review'; title: string; files: Changed[] }
  | { type: 'openProposed'; path: string; cwd?: string; before: string; after: string; input: unknown }
  | { type: 'export'; title: string; text: string }
  | { type: 'findFiles'; id: number; query: string; chat: boolean }
  | { type: 'addPath'; path: string }
  | { type: 'bookmarks'; chatId: string }
  | { type: 'bookmark'; chatId: string; list: Bookmark[] }

/** One copy of the chat page: the side bar's, or an editor tab's. */
interface Host {
  kind: 'sidebar' | 'tab' | 'list'
  /** the chat it shows (New Look) */
  chatId: string | null
  webview: vscode.Webview
  panel?: vscode.WebviewPanel
  view?: vscode.WebviewView
  ready: boolean
  /** files and selections for the reply box, waiting for the page to listen */
  pending: Ref[]
  /** commands for the page (new chat, history), waiting for it to listen */
  queued: unknown[]
}

/** Before/after text for VS Code's diff editor (an edit Claude made, opened from the chat). */
class DiffDocs implements vscode.TextDocumentContentProvider {
  private docs = new Map<string, string>()
  private n = 0
  put(text: string, name: string): vscode.Uri {
    const id = `${++this.n}`
    this.docs.set(id, text)
    if (this.docs.size > 100) this.docs.delete(this.docs.keys().next().value as string)
    return vscode.Uri.from({ scheme: DIFF_SCHEME, path: '/' + name, query: id })
  }
  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.docs.get(uri.query) ?? ''
  }
}

class Photon implements vscode.WebviewPanelSerializer, vscode.UriHandler {
  private hosts = new Set<Host>()
  private sidebar?: Host
  private list?: Host
  /** the copy you used last: commands such as New chat go to it */
  private last?: Host
  private client?: PhotonClient
  private hello?: PhotonHello
  private connected = false
  private error = ''
  private stopEvents?: () => void
  private maximized = false
  private signingIn = false
  private waitingAuth?: { state: string; done: (q: URLSearchParams) => void; cancel: () => void }

  /** the New Look, or the design before it (Settings → Photon → New Look, your Photon's settings, or the admin) */
  private look: boolean
  /** your own switches, from Photon's Settings → VS Code */
  private mine: VscodeSettings = {}
  private mineAt = 0

  constructor(
    private ctx: vscode.ExtensionContext,
    private diffs: DiffDocs
  ) {
    // until your Photon has answered: as it was last time
    this.look = this.here().vsNewLook ?? ctx.globalState.get<boolean>('photon.look') ?? true
    this.viewsFollowLook()
  }

  /** this VS Code's own switches (Settings → Photon), only the ones you set */
  private here(): Partial<Record<VsKey, boolean>> {
    const c = vscode.workspace.getConfiguration('photon')
    const out: Partial<Record<VsKey, boolean>> = {}
    // not get(): it fills in the starting values, and what you didn't set here follows your Photon
    const f = c.inspect?.<Record<string, unknown>>('features')
    const set: Record<string, unknown> = { ...f?.globalValue, ...f?.workspaceValue, ...f?.workspaceFolderValue }
    for (const k of VS_KEYS) if (typeof set[k] === 'boolean') out[k] = set[k] as boolean
    const i = c.inspect?.<boolean>('newLook')
    const look = i?.workspaceFolderValue ?? i?.workspaceValue ?? i?.globalValue
    if (typeof look === 'boolean') out.vsNewLook = look
    return out
  }

  /** every switch as it stands here */
  switches(): Record<VsKey, boolean> {
    const o = { can: this.hello?.features?.features, mine: this.mine, here: this.here() }
    return Object.fromEntries(VS_KEYS.map((k) => [k, vsOn(k, o)])) as Record<VsKey, boolean>
  }

  /** which of Photon's views VS Code shows (see "when" in package.json) */
  private viewsFollowLook(): void {
    void vscode.commands.executeCommand('setContext', 'photon.oldLook', !this.look)
    const on = this.switches()
    void vscode.commands.executeCommand('setContext', 'photon.groups', this.look && on.vsGroups)
    void vscode.commands.executeCommand('setContext', 'photon.focusView', this.look && on.vsFocusView)
    void vscode.commands.executeCommand('setContext', 'photon.moveAround', this.look && on.vsMoveAround)
    void vscode.commands.executeCommand('setContext', 'photon.editorActions', this.look && on.vsEditorActions)
  }

  /** a switch may have changed: tell the pages, and change design if it was that one */
  switchesChanged(): void {
    const look = this.switches().vsNewLook
    // signed out, the last answer holds: only this VS Code's own setting can change it
    if ((this.client || this.here().vsNewLook !== undefined) && look !== this.look) {
      this.look = look
      void this.ctx.globalState.update('photon.look', look)
      for (const h of this.hosts) this.draw(h, h.chatId)
    }
    this.viewsFollowLook()
    this.sendState()
  }

  /** your switches again, when you come back to VS Code: you may have changed them on your Photon */
  async refreshMine(force = false): Promise<void> {
    if (!this.client || (!force && Date.now() - this.mineAt < 60_000)) return
    this.mineAt = Date.now()
    const s = await this.client.api.getSettings().catch(() => null)
    if (!s) return
    const next = cleanVscode(s.vscode)
    if (JSON.stringify(next) === JSON.stringify(this.mine)) return
    this.mine = next
    this.switchesChanged()
  }

  /** your Photon can open the files here: it runs on this computer, or VS Code is connected to its machine */
  private reaches(uri: vscode.Uri): boolean {
    return uri.scheme !== 'file' || serverIsHere(this.server())
  }

  /**
   * Where new chats start: Settings → Photon → Folder, else the open folder when Photon can reach it (a Remote-SSH
   * window on Photon's machine, or Photon on this computer). A folder only this computer has (d:\dev\app with Photon on a
   * server) is left out, so Photon starts the chat in its own folder instead of failing to start Claude Code.
   */
  folder(): string {
    const set = vscode.workspace.getConfiguration('photon').get<string>('folder')?.trim()
    if (set) return set
    const uri = vscode.workspace.workspaceFolders?.[0]?.uri
    if (!uri) return ''
    return uri.scheme !== 'file' || serverIsHere(this.server()) ? pathOf(uri) : ''
  }

  server(): string {
    return vscode.workspace.getConfiguration('photon').get<string>('server')?.trim() ?? ''
  }

  async connect(): Promise<void> {
    this.client?.close()
    this.stopEvents?.()
    this.client = undefined
    this.hello = undefined
    this.error = ''
    const key = await this.ctx.secrets.get(KEY_SECRET)
    const server = this.server()
    if (!key || !server) return this.sendState()
    try {
      const client = connectPhoton({
        server,
        key,
        onConnection: (on, err) => {
          this.connected = on
          this.error = err ?? ''
          this.sendState()
        }
      })
      this.hello = await client.hello()
      this.client = client
      this.mine = {}
      await this.refreshMine(true)
      const stops = [
        client.api.onEvent((e) => {
          this.broadcast({ type: 'event', e })
          this.watch(e as unknown as ServerEvent)
        }),
        // an admin changed what you can use
        client.api.onFeatures((f) => {
          if (this.hello) this.hello.features = f
          this.switchesChanged()
        })
      ]
      this.stopEvents = () => stops.forEach((stop) => stop())
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
    }
    this.switchesChanged()
  }

  private async askServer(step: string): Promise<string | undefined> {
    const server = await vscode.window.showInputBox({
      title: `Photon: Sign in${step}`,
      prompt: 'Your Photon’s address',
      placeHolder: 'https://chat.example.com',
      value: this.server() || 'https://chat.quarks.stream',
      ignoreFocusOut: true,
      validateInput: (v) => {
        try {
          normalizeServer(v)
          return undefined
        } catch (e) {
          return (e as Error).message
        }
      }
    })
    return server ? normalizeServer(server) : undefined
  }

  /** keep a key that works: check it, then save the address and the key */
  private async keep(address: string, key: string): Promise<boolean> {
    try {
      const who = await connectPhoton({ server: address, key }).hello()
      await vscode.workspace.getConfiguration('photon').update('server', address, vscode.ConfigurationTarget.Global)
      await this.ctx.secrets.store(KEY_SECRET, key.trim())
      void vscode.window.showInformationMessage(`Photon: signed in as ${who.user.name || who.user.username}.`)
    } catch (e) {
      void vscode.window.showErrorMessage(`Photon: ${(e as Error).message}`)
      return false
    }
    await this.connect()
    return true
  }

  /** Sign in with the browser: your Photon asks you to sign in there (if you aren't) and to allow
   *  VS Code, then sends you back here with a one-time code, which becomes an app key (PKCE). */
  async signIn(): Promise<void> {
    const address = await this.askServer('')
    if (!address) return
    const verifier = random(48)
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const state = random(24)
    const external = await vscode.env.asExternalUri(vscode.Uri.parse(`${vscode.env.uriScheme}://${this.ctx.extension.id}/auth`))
    // some VS Code builds put the window (?windowId=1) in the path, which then came back as /auth%3FwindowId=1
    const back = external.with(cleanHandBack(external.path, external.query))
    if (!canHandBack(back)) {
      // e.g. code-server or an editor Photon doesn't know: the browser can't send the sign-in back here
      void vscode.window.showInformationMessage(`Photon: ${vscode.env.appName} can’t take a browser sign-in, so use an app key (Account → Apps on your Photon).`)
      return this.signInWithKey(address)
    }
    const u = new URL(address + '/connect')
    u.searchParams.set('client', 'vscode')
    u.searchParams.set('redirect_uri', back.toString(true))
    u.searchParams.set('state', state)
    u.searchParams.set('code_challenge', challenge)
    u.searchParams.set('code_challenge_method', 'S256')
    u.searchParams.set('name', `${vscode.env.appName} on ${os.hostname()}`.slice(0, 60))
    this.waitingAuth?.cancel()
    const got = new Promise<URLSearchParams | null>((ok) => {
      // long enough for an admin to approve a new device on the way
      const timer = setTimeout(() => ok(null), 30 * 60_000)
      this.waitingAuth = {
        state,
        done: (q) => {
          clearTimeout(timer)
          ok(q)
        },
        cancel: () => {
          clearTimeout(timer)
          ok(null)
        }
      }
    })
    void vscode.env.openExternal(vscode.Uri.parse(u.toString(), true))
    this.error = ''
    this.signingIn = true
    this.sendState()
    // The browser may not open VS Code again (Chrome on Linux blocks a vscode:// link it wasn't clicked to
    // open, and some systems have no handler for it), so ask Photon for the code too, every few seconds.
    void this.pollForCode(address, state, verifier)
    void vscode.window.showInformationMessage('Photon: log in to your Photon in the browser and press Approve. VS Code signs in by itself.', 'Cancel').then((pick) => {
      if (pick === 'Cancel') this.waitingAuth?.cancel()
    })
    const q = await got
    this.waitingAuth = undefined
    this.signingIn = false
    this.sendState()
    if (!q) return
    if (q.get('error')) {
      // your Photon says why when it refused (a guest account, say); a plain Deny says nothing more
      const why = q.get('error_description')
      if (why) this.error = why
      this.sendState()
      void vscode.window.showWarningMessage(why ? `Photon: ${why}` : q.get('error') === 'access_denied' ? 'Photon: sign-in was cancelled in the browser.' : `Photon: ${q.get('error')}`)
      return
    }
    try {
      const r = await fetch(address + '/connect/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: q.get('code'), code_verifier: verifier })
      })
      const body = (await r.json().catch(() => ({}))) as { key?: string; error?: string }
      if (!r.ok || !body.key) throw new Error(body.error || `Your Photon said ${r.status}.`)
      await this.keep(address, body.key)
    } catch (e) {
      void vscode.window.showErrorMessage(`Photon: couldn’t finish signing in. ${(e as Error).message}`)
    }
  }

  /** While a browser sign-in waits: ask Photon whether it was allowed. Stops when the sign-in ends or Photon
   *  is older than this (no /connect/poll), when the link the browser opens is the only way back. */
  private async pollForCode(address: string, state: string, verifier: string): Promise<void> {
    const waiting = () => this.waitingAuth?.state === state
    while (waiting()) {
      await new Promise((r) => setTimeout(r, 2500))
      if (!waiting()) return
      try {
        const r = await fetch(address + '/connect/poll', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ state, code_verifier: verifier })
        })
        if (r.status === 404 || r.status === 405) return
        if (r.status !== 200) continue
        const body = (await r.json().catch(() => ({}))) as { code?: string; error?: string }
        if (!waiting()) return
        if (body.code) this.waitingAuth!.done(new URLSearchParams({ code: body.code, state }))
        else if (body.error) this.waitingAuth!.done(new URLSearchParams({ error: body.error, state }))
        else continue
        return
      } catch {
        // offline for a moment: try again
      }
    }
  }

  /** The browser couldn't open VS Code: paste the link from its "Open it now" (right-click → Copy link). */
  async pasteSignInLink(): Promise<void> {
    const text = await vscode.window.showInputBox({
      title: 'Photon: Paste the sign-in link',
      prompt: 'In the browser, right-click “Open it now” and copy the link, then paste it here',
      placeHolder: `${vscode.env.uriScheme}://${this.ctx.extension.id}/auth?code=…`,
      ignoreFocusOut: true
    })
    if (!text) return
    const q = readHandBack(text)
    if (!q) {
      void vscode.window.showWarningMessage('Photon: that isn’t a sign-in link. Copy the link behind “Open it now”.')
      return
    }
    this.finishBrowserSignIn(q)
  }

  /** the browser sent us back (vscode://quarks-stream.photon-vscode/auth?code=…&state=…, or with the window
   *  in the path: /auth%3FwindowId=1?code=…) */
  handleUri(uri: vscode.Uri): void {
    const q = readHandBack(`${uri.path}?${uri.query}`)
    if (q) this.finishBrowserSignIn(q)
  }

  private finishBrowserSignIn(q: URLSearchParams): void {
    if (!this.waitingAuth || q.get('state') !== this.waitingAuth.state) {
      void vscode.window.showWarningMessage('Photon: that sign-in link is old or wasn’t started here. Run Photon: Sign in again.')
      return
    }
    this.waitingAuth.done(q)
  }

  /** the older way, and a fallback: paste an app key made on the Account page */
  async signInWithKey(server?: string): Promise<void> {
    const address = server ?? (await this.askServer(' with an app key (1 of 2)'))
    if (!address) return
    const key = await vscode.window.showInputBox({
      title: 'Photon: Sign in with an app key',
      prompt: `An app key: on ${address.replace(/^https?:\/\//, '')}, open Account → Apps and make one`,
      placeHolder: 'lca_…',
      password: true,
      ignoreFocusOut: true,
      validateInput: (v) => (isAppKey(v) ? undefined : 'An app key starts with lca_ (Account → Apps on your Photon).')
    })
    if (key) await this.keep(address, key)
  }

  async signOut(): Promise<void> {
    await this.ctx.secrets.delete(KEY_SECRET)
    await this.connect()
    void vscode.window.showInformationMessage('Photon: signed out here. Revoke the key on your Photon’s Account page if you won’t use it again.')
  }

  // ---- the page, in the side bar or a tab

  private html(webview: vscode.Webview, kind: Host['kind'], chatId: string | null): string {
    const file = (...path: string[]): string => String(webview.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, ...path)))
    const nonce = randomBytes(16).toString('hex')
    const look = kind === 'list' || this.look
    const css = ['webview.css', 'ask.css', ...(look ? ['look.css'] : [])].map((f) => `<link rel="stylesheet" href="${file('media', f)}">`).join('')
    const js = file('dist', kind === 'list' ? 'list.js' : look ? 'chat.js' : 'webview.js')
    const boot = JSON.stringify({ host: kind, chatId, colors: colors(), width: width() }).replace(/</g, '\\u003c')
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data: blob:;">
<meta name="viewport" content="width=device-width, initial-scale=1">${css}</head>
<body data-host="${kind}" data-width="${width()}"><div id="app"></div><script nonce="${nonce}">window.${look ? 'PHOTON_PAGE' : 'PHOTON_BOOT'}=${boot}</script><script nonce="${nonce}" src="${js}"></script></body></html>`
  }

  /** (re)load a page, in the design that's on */
  private draw(host: Host, chatId: string | null): void {
    host.ready = false
    host.webview.html = this.html(host.webview, host.kind, chatId)
  }

  private attach(host: Host, chatId: string | null): void {
    const media = vscode.Uri.joinPath(this.ctx.extensionUri, 'media')
    const dist = vscode.Uri.joinPath(this.ctx.extensionUri, 'dist')
    host.webview.options = { enableScripts: true, localResourceRoots: [media, dist] }
    this.draw(host, chatId)
    host.webview.onDidReceiveMessage((m: FromView) => void this.fromView(host, m))
    this.hosts.add(host)
  }

  /** the chat in the side bar, or the New Look's Chats list there */
  view(kind: 'sidebar' | 'list'): vscode.WebviewViewProvider {
    return {
      resolveWebviewView: (view) => {
        const host: Host = { kind, chatId: null, webview: view.webview, view, ready: false, pending: [], queued: [] }
        this[kind] = host
        this.attach(host, null)
        view.onDidDispose(() => {
          this.hosts.delete(host)
          if (this[kind] === host) this[kind] = undefined
          if (this.last === host) this.last = undefined
        })
      }
    }
  }

  /** a chat in an editor tab: in the active group, beside it, or filling the window */
  openTab(where: 'tab' | 'beside' | 'full', chatId: string | null = null): Host {
    const column = where === 'beside' ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active
    const panel = vscode.window.createWebviewPanel(PANEL, 'Photon', { viewColumn: column, preserveFocus: false }, { retainContextWhenHidden: true })
    const host = this.adopt(panel, chatId)
    if (where === 'full') void this.maximize(true)
    return host
  }

  private adopt(panel: vscode.WebviewPanel, chatId: string | null): Host {
    panel.iconPath = vscode.Uri.joinPath(this.ctx.extensionUri, 'media', 'photon-tab.svg')
    const host: Host = { kind: 'tab', chatId, webview: panel.webview, panel, ready: false, pending: [], queued: [] }
    this.attach(host, chatId)
    this.last = host
    panel.onDidChangeViewState((e) => {
      if (e.webviewPanel.active) this.use(host)
    })
    panel.onDidDispose(() => {
      this.hosts.delete(host)
      if (this.last === host) this.last = undefined
    })
    return host
  }

  /** the copy you're in now; the Chats list marks its chat */
  private use(host: Host): void {
    if (host.kind === 'list') return
    this.last = host
    if (this.list?.ready) this.post(this.list, { type: 'current', chatId: host.chatId })
  }

  /** a chat picked in the Chats list: the tab it's in already, else the one you used last, else a new one */
  async openChat(chatId: string | null, fresh = false): Promise<void> {
    const at = [...this.hosts].find((h) => h.kind !== 'list' && h.chatId === chatId && chatId !== null)
    if (at && !fresh) {
      if (at.panel) at.panel.reveal(undefined, false)
      else at.view?.show?.(false)
      this.use(at)
      return this.send(at, { type: 'focusInput' })
    }
    if (fresh) return void this.openTab(this.last?.panel?.visible ? 'tab' : this.where() === 'sidebar' ? 'beside' : (this.where() as 'tab'), chatId)
    const h = await this.target(chatId)
    if (h.chatId !== chatId || chatId === null) {
      h.chatId = chatId
      this.send(h, { type: chatId ? 'openChat' : 'newChat', chatId })
    }
    this.use(h)
  }

  private where(): Where {
    return vscode.workspace.getConfiguration('photon').get<Where>('openIn') ?? 'beside'
  }

  /** the chat in the side bar (under the Chats list, in the New Look, where it only shows once it's asked for) */
  private async showSideChat(): Promise<Host> {
    await vscode.commands.executeCommand('setContext', 'photon.sideChat', true)
    await vscode.commands.executeCommand('photon.chat.focus')
    for (let i = 0; i < 20 && !this.sidebar; i++) await new Promise((r) => setTimeout(r, 50))
    return this.sidebar ?? this.openTab('beside')
  }

  /** VS Code restoring a Photon tab after a reload */
  async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
    const chatId = (state as { chatId?: string } | undefined)?.chatId ?? null
    this.adopt(panel, chatId)
  }

  /** fill the window with the editor area (and hide the side bars), or put it back */
  async maximize(on = !this.maximized): Promise<void> {
    const all = new Set(await vscode.commands.getCommands(true))
    if (on) {
      if (all.has('workbench.action.maximizeEditorHideSidebar')) await vscode.commands.executeCommand('workbench.action.maximizeEditorHideSidebar')
      else if (all.has('workbench.action.toggleMaximizeEditorGroup')) await vscode.commands.executeCommand('workbench.action.toggleMaximizeEditorGroup')
    } else {
      if (all.has('workbench.action.toggleMaximizeEditorGroup')) await vscode.commands.executeCommand('workbench.action.toggleMaximizeEditorGroup')
      else await vscode.commands.executeCommand('workbench.action.evenEditorWidths')
      if (all.has('workbench.action.focusSideBar')) await vscode.commands.executeCommand('workbench.action.focusSideBar')
    }
    this.maximized = on
    this.broadcast({ type: 'maximized', on })
  }

  /** the copy commands go to: the one you used last, else where Settings → Photon → Open In says */
  async target(chatId: string | null = null): Promise<Host> {
    if (this.last && this.hosts.has(this.last) && this.last.panel?.visible) {
      this.last.panel.reveal(undefined, false)
      return this.last
    }
    const where = this.where()
    if (where === 'sidebar') return this.showSideChat()
    const tab = this.last?.panel && this.hosts.has(this.last) ? this.last : [...this.hosts].find((h) => h.kind === 'tab')
    if (!tab?.panel) return this.openTab(where, chatId)
    tab.panel.reveal(undefined, false)
    return tab
  }

  async open(): Promise<void> {
    const h = await this.target()
    this.send(h, { type: 'focusInput' })
  }

  private post(host: Host, msg: unknown): void {
    void host.webview.postMessage(msg)
  }

  /** Settings → Photon → reply text and accent colours changed: every open page takes them at once. */
  colorsChanged(): void {
    this.broadcast({ type: 'colors', colors: colors() })
  }

  private broadcast(msg: unknown): void {
    for (const h of this.hosts) if (h.ready) this.post(h, msg)
  }

  /** a command for one copy of the page, kept until it listens */
  private send(host: Host, msg: unknown): void {
    if (host.ready) this.post(host, msg)
    else host.queued.push(msg)
  }

  private stateMsg(): unknown {
    return {
      type: 'state',
      server: this.server(),
      signedIn: !!this.client,
      user: this.hello?.user ? this.hello.user.name || this.hello.user.username : undefined,
      connected: this.connected,
      on: this.switches(),
      // the switches came with the calls behind them
      modern: this.hello?.features?.features?.vsNewLook !== undefined,
      focused: vscode.window.state?.focused ?? true,
      width: width(),
      error: this.error,
      folder: this.folder(),
      otherEngines: this.hello?.features?.features?.otherEngines !== false,
      can: this.hello?.features?.features ?? {},
      maximized: this.maximized,
      signingIn: this.signingIn
    }
  }

  windowFocused(on: boolean): void {
    this.broadcast({ type: 'focused', on })
    if (on) void this.refreshMine()
  }

  private sendState(): void {
    this.broadcast(this.stateMsg())
  }

  // ---- notifications: Claude finished, or needs you, in a chat you aren't looking at
  private atWork = new Set<string>()
  private finished = new Map<string, ReturnType<typeof setTimeout>>()
  /** you stopped these yourself */
  private stopped = new Set<string>()
  private badly = new Set<string>()

  private watch(e: ServerEvent): void {
    if (e.type === 'status') {
      const id = e.sessionId
      clearTimeout(this.finished.get(id))
      this.finished.delete(id)
      if (e.status !== 'idle') return void this.atWork.add(id)
      if (!this.atWork.delete(id)) return
      // you saw it end, even if you move on a moment later
      if (this.looking(id)) return void (this.badly.delete(id), this.stopped.delete(id))
      // a waiting message may start the next reply at once
      this.finished.set(
        id,
        setTimeout(() => {
          this.finished.delete(id)
          const bad = this.badly.delete(id)
          if (!this.stopped.delete(id)) void this.notify(id, bad ? 'stopped with an error.' : 'is done.')
        }, 700)
      )
    } else if (e.type === 'turn-done') {
      if (e.isError) this.badly.add(e.sessionId)
      else this.badly.delete(e.sessionId)
    } else if (e.type === 'permission') {
      const { sessionId, toolName } = e.request
      const what =
        toolName === 'AskUserQuestion'
          ? 'has a question for you.'
          : toolName === 'ExitPlanMode'
            ? 'has a plan for you to look at.'
            : /^(Edit|MultiEdit|Write|NotebookEdit)/.test(toolName)
              ? 'needs you: allow an edit.'
              : /^(Bash|PowerShell)/.test(toolName)
                ? 'needs you: allow a command.'
                : 'needs you.'
      void this.notify(sessionId, what)
    }
  }

  /** you have this chat in front of you */
  private looking(chatId: string): boolean {
    if (vscode.window.state?.focused === false) return false
    return [...this.hosts].some((h) => h.kind !== 'list' && h.chatId === chatId && (h.panel ? h.panel.visible : h.view?.visible !== false))
  }

  private async notify(chatId: string, what: string): Promise<void> {
    if (!this.look || !this.switches().vsNotify || this.looking(chatId)) return
    const all = await this.client?.api.listSessions().catch(() => [])
    const m = all?.find((s) => s.id === chatId)
    // other people's chats, and ones that aren't in the list
    if (!m || m.shared || m.ownedBy || m.design || m.temporary) return
    const pick = await vscode.window.showInformationMessage(`Photon: “${m.title || 'New chat'}” ${what}`, 'Open')
    if (pick === 'Open') void this.openChat(chatId)
  }

  // ---- bookmarks
  private bookmarks(): Record<string, Bookmark[]> {
    return this.ctx.globalState.get<Record<string, Bookmark[]>>(BOOKMARKS) ?? {}
  }

  private async keepBookmarks(chatId: string, list: Bookmark[], from: Host): Promise<void> {
    const all = this.bookmarks()
    delete all[chatId]
    // the chats marked last are at the end; a few hundred are kept
    const next = Object.fromEntries([...Object.entries(all), ...(list.length ? [[chatId, list.slice(-50)] as const] : [])].slice(-300))
    await this.ctx.globalState.update(BOOKMARKS, next)
    for (const h of this.hosts) if (h !== from && h.ready && h.chatId === chatId) this.post(h, { type: 'bookmarks', chatId, list })
  }

  /** a command for the chat you're in */
  async inChat(msg: { type: 'focusView' | 'find' | 'moveChat' | 'movePrompt'; by?: number }): Promise<void> {
    if (!this.look) return
    const shown = this.last && this.hosts.has(this.last) && (this.last.panel?.visible || this.last.view?.visible)
    this.send(shown ? this.last! : await this.target(), msg)
  }

  private editorTimer?: ReturnType<typeof setTimeout>
  /** what's open in the editor, for the "add this file" chip under the reply box (at most every 150 ms) */
  editorContext(): void {
    clearTimeout(this.editorTimer)
    this.editorTimer = setTimeout(() => this.sendEditor(), 150)
  }

  private lastEditor?: vscode.TextEditor
  /** the editor you're in, or the one still showing beside the chat while you type here */
  private editor(): vscode.TextEditor | undefined {
    const ed = vscode.window.activeTextEditor
    if (ed && FILE_SCHEMES.has(ed.document.uri.scheme)) return (this.lastEditor = ed)
    const shown = vscode.window.visibleTextEditors?.filter((e) => FILE_SCHEMES.has(e.document.uri.scheme)) ?? []
    return shown.find((e) => e.document === this.lastEditor?.document) ?? shown[0]
  }

  private sendEditor(): void {
    const ed = this.editor()
    if (!ed || !FILE_SCHEMES.has(ed.document.uri.scheme)) return this.broadcast({ type: 'editor', file: null })
    const sel = ed.selection
    this.broadcast({
      type: 'editor',
      file: pathOf(ed.document.uri),
      lines: sel.isEmpty ? null : [sel.start.line + 1, sel.end.line + 1]
    })
  }

  /** put files or a selection in the reply box (from a command), once the page is open and listening */
  async insert(refs: Ref[]): Promise<void> {
    if (!refs.length) return
    const h = await this.target()
    h.pending.push(...refs)
    this.flush(h)
  }

  private flush(h: Host): void {
    if (!h.ready) return
    for (const m of h.queued.splice(0)) this.post(h, m)
    if (h.pending.length) this.addRefs(h, h.pending.splice(0))
  }

  private addRefs(h: Host, refs: Ref[]): void {
    if (!refs.length) return
    if (this.look) return this.post(h, { type: 'addRefs', refs })
    // the design before: they're text in the reply box
    const withLines = (r: Ref): string => `@${r.path}${r.lines ? `:${r.lines[0]}-${r.lines[1]}` : ''}`
    const plain = refs.filter((r) => !r.lines || r.code === undefined)
    if (plain.length) this.post(h, { type: 'insert', text: plain.map((r) => '@' + r.path).join(' ') + ' ', inline: true })
    for (const r of refs)
      if (r.lines && r.code !== undefined) {
        const fence = r.code.includes('```') ? '````' : '```'
        this.post(h, { type: 'insert', text: `${withLines(r)}\n${fence}${r.lang ?? ''}\n${r.code}\n${fence}\n` })
      }
  }

  async command(type: 'newChat' | 'history'): Promise<void> {
    if (this.look && type === 'history') return this.showChats()
    if (this.look && type === 'newChat') return this.openChat(null)
    this.send(await this.target(), { type })
  }

  async newGroup(): Promise<void> {
    await vscode.commands.executeCommand('photon.chats.focus')
    if (this.list) this.send(this.list, { type: 'newGroup' })
  }

  /** the Chats list, ready to search */
  private async showChats(): Promise<void> {
    await vscode.commands.executeCommand('photon.chats.focus')
    if (this.list) this.send(this.list, { type: 'search' })
  }

  /** the open file, or what's selected in it */
  private activeRef(): Ref | null {
    const ed = this.editor()
    if (!ed) return null
    const path = pathOf(ed.document.uri)
    const lang = ed.document.languageId
    const sel = ed.selection
    if (!sel.isEmpty) return { path, lang, lines: [sel.start.line + 1, sel.end.line + 1], code: ed.document.getText(sel) }
    if (this.reaches(ed.document.uri)) return { path }
    const code = ed.document.getText()
    return code.length <= MAX_FILE ? { path, lang, code } : { path }
  }

  /** a file, with its text when your Photon is on another machine and couldn't open it */
  private async fileRef(uri: vscode.Uri): Promise<Ref> {
    const path = pathOf(uri)
    if (this.reaches(uri)) {
      const dir = await Promise.resolve(vscode.workspace.fs.stat(uri)).then((s) => !!(s.type & vscode.FileType.Directory), () => false)
      return { path: dir ? path.replace(/[\\/]*$/, '/') : path }
    }
    try {
      const stat = await vscode.workspace.fs.stat(uri)
      if (stat.type & vscode.FileType.Directory) return { path: path.replace(/[\\/]*$/, '/'), code: await this.tree(uri), lang: 'text' }
      if (stat.size > MAX_FILE) return { path }
      const code = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri))
      return code.includes('\0') ? { path } : { path, code, lang: /\.(\w+)$/.exec(path)?.[1] }
    } catch {
      return { path }
    }
  }

  /** what's in a folder your Photon can't look into: the names, two levels deep */
  private async tree(uri: vscode.Uri, deep = 2, indent = ''): Promise<string> {
    const lines: string[] = []
    const all = (await vscode.workspace.fs.readDirectory(uri)).filter(([n]) => n !== '.git' && n !== 'node_modules').sort(([a, x], [b, y]) => (y & 2) - (x & 2) || a.localeCompare(b))
    for (const [name, type] of all.slice(0, 100)) {
      const dir = !!(type & vscode.FileType.Directory)
      lines.push(`${indent}${name}${dir ? '/' : ''}`)
      if (dir && deep > 1) {
        const inside = await this.tree(vscode.Uri.joinPath(uri, name), deep - 1, indent + '  ').catch(() => '')
        if (inside) lines.push(inside)
      }
    }
    if (all.length > 100) lines.push(`${indent}… and ${all.length - 100} more`)
    return lines.join('\n')
  }

  /** "Fix with Photon" on an error or a warning: the code around it and what's wrong, in the reply box */
  async fix(uri: vscode.Uri, range: vscode.Range, problems: { line: number; message: string; source?: string }[]): Promise<void> {
    const doc = await vscode.workspace.openTextDocument(uri)
    const from = Math.max(0, range.start.line - 10)
    const to = Math.min(doc.lineCount - 1, range.end.line + 10)
    const ref: Ref = { path: pathOf(uri), lang: doc.languageId, lines: [from + 1, to + 1], code: doc.getText(new vscode.Range(from, 0, to, doc.lineAt(to).text.length)) }
    const said = problems.slice(0, 10).map((p) => `- Line ${p.line}: ${p.message.replace(/\s+/g, ' ').slice(0, 500)}${p.source ? ` (${p.source})` : ''}`)
    const h = await this.target()
    this.send(h, { type: 'insert', text: `Fix ${problems.length === 1 ? 'this problem' : 'these problems'}:\n${said.join('\n')}` })
    h.pending.push(ref)
    this.flush(h)
  }

  /** files of the folder open here, for typing @: when the chat's own folder is another machine's, or there's no chat yet */
  private async findHere(query: string, chat: boolean): Promise<Ref[]> {
    if (!this.switches().vsMentions && chat) return []
    const root = vscode.workspace.workspaceFolders?.[0]?.uri
    // Photon has the same files: it finds them itself, and knows what git ignores
    if (!root || (chat && this.reaches(root))) return []
    const letters = query.split(/[\\/]/).pop()!.replace(/[^\w.\- ]/g, '')
    // both cases: these patterns tell them apart on Linux
    const glob = letters.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`)
    const uris = await vscode.workspace.findFiles(`**/*${glob}*`, '**/{node_modules,.git,dist,build,out,target}/**', 60)
    const q = query.toLowerCase()
    return uris
      .map((u) => ({ path: pathOf(u), name: pathOf(u).split(/[\\/]/).pop()!.toLowerCase() }))
      .sort((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)) || a.path.length - b.path.length)
      .map(({ path }) => ({ path }))
  }

  /** every changed file in one tab, or one at a time where VS Code is too old for that */
  private async review(host: Host, title: string, files: Changed[]): Promise<void> {
    const list = files.slice(0, 200).map((f) => {
      const name = f.path.split(/[\\/]/).pop() || 'file'
      return { f, name, before: this.diffs.put(f.before, name), after: this.diffs.put(f.after, name) }
    })
    if (list.length > 1) {
      try {
        // this one opens where you are, so go to the column beside the chat first
        if (host.panel) {
          const chatFirst = (host.panel.viewColumn ?? 1) === 1
          await vscode.commands.executeCommand(!chatFirst ? 'workbench.action.focusFirstEditorGroup' : (vscode.window.tabGroups?.all.length ?? 1) > 1 ? 'workbench.action.focusSecondEditorGroup' : 'workbench.action.newGroupRight')
        }
        await vscode.commands.executeCommand('vscode.changes', `Changes in ${title}`, list.map((x) => [vscode.Uri.from({ scheme: DIFF_SCHEME, path: x.f.path.replace(/\\/g, '/').replace(/^(?!\/)/, '/') }), x.before, x.after]))
        return
      } catch {
        // VS Code before 1.86
      }
    }
    const one = list.length === 1 ? list[0] : await vscode.window.showQuickPick(list.map((x) => ({ label: x.name, description: x.f.path, x })), { title: `Changes in ${title}`, placeHolder: 'Pick a file to see what changed' }).then((p) => p?.x)
    if (one) await this.diff(host, one.before, one.after, `${one.name} (Photon’s edits)`)
  }

  /** where files and diffs open: next to the chat, in your own column when the chat has one to itself */
  private besideChat(host: Host): vscode.ViewColumn | undefined {
    if (!host.panel) return undefined
    return (host.panel.viewColumn ?? 1) > 1 ? vscode.ViewColumn.One : vscode.ViewColumn.Beside
  }

  private diff(host: Host, before: vscode.Uri, after: vscode.Uri, title: string): Thenable<unknown> {
    return vscode.commands.executeCommand('vscode.diff', before, after, title, { preview: true, viewColumn: this.besideChat(host) })
  }

  async addFiles(uris: vscode.Uri[]): Promise<void> {
    await this.insert(await Promise.all(uris.slice(0, 50).map((u) => this.fileRef(u))))
  }

  askAboutSelection(): void {
    const r = this.activeRef()
    if (r) void this.insert([r])
  }

  /** a path on the machine the open folder is on: this computer, or the remote one (SSH, WSL, a
   *  container), since Photon may run here while the folder is there */
  private uriFor(path: string): vscode.Uri {
    const base = vscode.workspace.workspaceFolders?.[0]?.uri
    if (!base || base.scheme === 'file') return vscode.Uri.file(path)
    const p = path.replace(/\\/g, '/')
    return base.with({ path: p.startsWith('/') ? p : '/' + p, query: '', fragment: '' })
  }

  private async resolvePath(path: string, cwd?: string): Promise<vscode.Uri | undefined> {
    const tries: vscode.Uri[] = []
    if (/^([a-zA-Z]:)?[\\/]/.test(path)) tries.push(this.uriFor(path))
    else {
      if (cwd) tries.push(vscode.Uri.joinPath(this.uriFor(cwd), path))
      for (const f of vscode.workspace.workspaceFolders ?? []) tries.push(vscode.Uri.joinPath(f.uri, path))
    }
    for (const u of tries) {
      try {
        await vscode.workspace.fs.stat(u)
        return u
      } catch {
        // try the next
      }
    }
    return undefined
  }

  private async fromView(host: Host, m: FromView): Promise<void> {
    switch (m.type) {
      case 'ready':
        host.ready = true
        this.post(host, this.stateMsg())
        if (host.kind === 'list') this.post(host, { type: 'current', chatId: this.last?.chatId ?? null })
        this.flush(host)
        this.editorContext()
        return
      case 'focus':
        return this.use(host)
      case 'chat': {
        host.chatId = m.chatId
        if (host.panel) host.panel.title = m.title || 'Photon'
        if (!this.last || this.last === host) this.use(host)
        return
      }
      case 'open':
        return this.openChat(m.chatId, m.fresh)
      case 'showChats':
        return this.showChats()
      case 'badge':
        // 0, not undefined: VS Code leaves the old number there otherwise
        if (host.view && (m.count || host.view.badge)) host.view.badge = { value: m.count, tooltip: m.count ? `${m.count} ${m.count === 1 ? 'chat needs' : 'chats need'} you` : '' }
        return
      case 'bookmarks':
        return this.post(host, { type: 'bookmarks', chatId: m.chatId, list: this.bookmarks()[m.chatId] ?? [] })
      case 'bookmark':
        return this.keepBookmarks(m.chatId, m.list, host)
      case 'width':
        await vscode.workspace.getConfiguration('photon').update('chatWidth', m.width, vscode.ConfigurationTarget.Global)
        return
      case 'settings':
        await vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${this.ctx.extension.id}`)
        return
      case 'signIn':
        return this.signIn()
      case 'signInKey':
        return this.signInWithKey()
      case 'cancelSignIn':
        this.waitingAuth?.cancel()
        return
      case 'signOut':
        return this.signOut()
      case 'openServer':
        if (this.server()) void vscode.env.openExternal(vscode.Uri.parse(normalizeServer(this.server()) + '/account#apps'))
        return
      case 'title':
        if (host.panel) host.panel.title = m.title || 'Photon'
        return
      case 'openIn':
        if (m.where === 'sidebar') {
          const side = await this.showSideChat()
          this.send(side, { type: 'openChat', chatId: m.chatId })
          this.use(side)
          host.panel?.dispose()
          return
        }
        this.openTab(m.where, m.chatId)
        return
      case 'toggleMaximize':
        return this.maximize()
      case 'pickFiles': {
        const picked = await vscode.window.showOpenDialog({ canSelectMany: true, defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri, openLabel: 'Add to message' })
        if (picked?.length) this.addRefs(host, await Promise.all(picked.slice(0, 50).map((u) => this.fileRef(u))))
        return
      }
      case 'addActiveFile': {
        const r = this.activeRef()
        if (r) this.addRefs(host, [r])
        return
      }
      case 'addDropped': {
        // what VS Code hands over is an address (file:///…, vscode-remote://…); anything else is a plain path
        const all = m.list.map((s) => (/^[a-z][\w+.-]+:\/\//i.test(s) ? vscode.Uri.parse(s) : null))
        const refs = await Promise.all(all.map(async (u, i) => (u ? (FILE_SCHEMES.has(u.scheme) ? this.fileRef(u) : null) : { path: m.list[i] })))
        this.addRefs(host, refs.filter((r): r is Ref => !!r))
        return
      }
      case 'openFile': {
        // a file Claude worked on, if it's one this window can open
        const uri = await this.resolvePath(m.path, m.cwd)
        if (!uri) {
          void vscode.window.showWarningMessage(`Photon: ${m.path} isn’t on this computer.`)
          return
        }
        const line = Math.max(0, (m.line ?? 1) - 1)
        void vscode.window.showTextDocument(uri, { selection: new vscode.Range(line, 0, line, 0), preview: true, viewColumn: this.besideChat(host) })
        return
      }
      case 'openDiff': {
        const name = m.path.split(/[\\/]/).pop() || 'file'
        const before = this.diffs.put(m.before, name)
        const after = this.diffs.put(m.after, name)
        void this.diff(host, before, after, `${name} (Photon’s edit)`)
        return
      }
      case 'openProposed': {
        // the whole file with the edit made when it's here, else the lines around it
        const name = m.path.split(/[\\/]/).pop() || 'file'
        const uri = await this.resolvePath(m.path, m.cwd)
        const now = uri ? new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)) : null
        const then = now === null ? null : withEdit(now, m.input)
        const [a, b] = uri && now !== null && then !== null ? [uri, this.diffs.put(then, name)] : [this.diffs.put(m.before, name), this.diffs.put(m.after, name)]
        void this.diff(host, a, b, `${name} (Photon wants to change this)`)
        return
      }
      case 'review':
        return this.review(host, m.title, m.files)
      case 'say':
        void vscode.window.showInformationMessage(`Photon: ${m.text}`)
        return
      case 'export': {
        const name = m.title.replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80) || 'Chat'
        const folder = vscode.workspace.workspaceFolders?.[0]?.uri
        const to = await vscode.window.showSaveDialog({ defaultUri: folder ? vscode.Uri.joinPath(folder, `${name}.md`) : vscode.Uri.file(`${name}.md`), filters: { Markdown: ['md'] }, saveLabel: 'Export' })
        if (!to) return
        try {
          await vscode.workspace.fs.writeFile(to, new TextEncoder().encode(m.text))
          await vscode.window.showTextDocument(to, { preview: true, viewColumn: this.besideChat(host) })
        } catch (e) {
          void vscode.window.showErrorMessage(`Photon: couldn’t save the chat. ${(e as Error).message}`)
        }
        return
      }
      case 'findFiles':
        return this.post(host, { type: 'found', id: m.id, list: await this.findHere(m.query, m.chat).catch(() => []) })
      case 'addPath':
        return this.addRefs(host, [await this.fileRef(this.uriFor(m.path))])
      case 'call': {
        const api = this.client?.api as unknown as Record<string, (...a: unknown[]) => Promise<unknown>> | undefined
        try {
          if (!api) throw new Error('Not signed in to Photon.')
          if (!CALLS.has(m.method)) throw new Error(`Photon for VS Code can’t do ${m.method}.`)
          if (m.method === 'interrupt') {
            // no "is done" for a chat you just stopped
            const id = String(m.args[0])
            this.stopped.add(id)
            setTimeout(() => this.stopped.delete(id), 10_000)
          }
          const value = await api[m.method](...(Array.isArray(m.args) ? m.args : []))
          // the server doesn't announce a copy of a chat; the other pages want to know
          if (m.method === 'forkChat') this.broadcast({ type: 'event', e: { type: 'meta', meta: value } })
          this.post(host, { type: 'result', id: m.id, ok: true, value })
        } catch (e) {
          this.post(host, { type: 'result', id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) })
        }
      }
    }
  }

  dispose(): void {
    this.client?.close()
    this.stopEvents?.()
  }
}

/** "Fix with Photon" in the light bulb on an error or a warning. */
class Fixes implements vscode.CodeActionProvider {
  constructor(private photon: Photon) {}
  provideCodeActions(doc: vscode.TextDocument, _range: vscode.Range, ctx: vscode.CodeActionContext): vscode.CodeAction[] {
    // errors and warnings, not hints
    const list = ctx.diagnostics.filter((d) => d.severity <= vscode.DiagnosticSeverity.Warning)
    if (!list.length || !this.photon.switches().vsEditorActions) return []
    const a = new vscode.CodeAction('Fix with Photon', vscode.CodeActionKind.QuickFix)
    a.diagnostics = list
    const range = list.map((d) => d.range).reduce((x, y) => x.union(y))
    a.command = { command: 'photon.fix', title: a.title, arguments: [doc.uri, range, list.map((d) => ({ line: d.range.start.line + 1, message: d.message, source: d.source }))] }
    return [a]
  }
}

export function activate(ctx: vscode.ExtensionContext): void {
  // the copy from before the Marketplace publisher became "quarks-stream" (0.4.0 and older) registers the same
  // commands, so this one waits until it's gone
  if (ctx.extension.id !== OLD_ID && vscode.extensions?.getExtension(OLD_ID)) {
    void replaceOldCopy()
    return
  }
  const diffs = new DiffDocs()
  const photon = new Photon(ctx, diffs)
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100)
  status.text = '$(comment-discussion) Photon'
  status.tooltip = 'Open Photon (Ctrl+Alt+K)'
  status.command = 'photon.open'
  status.show()
  ctx.subscriptions.push(
    status,
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, diffs),
    vscode.window.registerWebviewViewProvider('photon.chat', photon.view('sidebar'), { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.window.registerWebviewViewProvider('photon.chats', photon.view('list'), { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.window.registerWebviewPanelSerializer(PANEL, photon),
    vscode.window.registerUriHandler(photon),
    vscode.commands.registerCommand('photon.signInWithKey', () => photon.signInWithKey()),
    vscode.commands.registerCommand('photon.open', () => photon.open()),
    vscode.commands.registerCommand('photon.openInTab', () => void photon.openTab('tab')),
    vscode.commands.registerCommand('photon.openBeside', () => void photon.openTab('beside')),
    vscode.commands.registerCommand('photon.openFullScreen', () => void photon.openTab('full')),
    vscode.commands.registerCommand('photon.toggleMaximize', () => photon.maximize()),
    vscode.commands.registerCommand('photon.signIn', () => photon.signIn()),
    vscode.commands.registerCommand('photon.pasteSignInLink', () => photon.pasteSignInLink()),
    vscode.commands.registerCommand('photon.signOut', () => photon.signOut()),
    vscode.commands.registerCommand('photon.checkForUpdates', () => checkForUpdate(ctx, true)),
    startUpdateChecks(ctx),
    vscode.commands.registerCommand('photon.newChat', () => photon.command('newChat')),
    vscode.commands.registerCommand('photon.newGroup', () => photon.newGroup()),
    vscode.commands.registerCommand('photon.focusView', () => photon.inChat({ type: 'focusView' })),
    vscode.commands.registerCommand('photon.findInChat', () => photon.inChat({ type: 'find' })),
    vscode.commands.registerCommand('photon.nextChat', () => photon.inChat({ type: 'moveChat', by: 1 })),
    vscode.commands.registerCommand('photon.previousChat', () => photon.inChat({ type: 'moveChat', by: -1 })),
    vscode.commands.registerCommand('photon.nextPrompt', () => photon.inChat({ type: 'movePrompt', by: 1 })),
    vscode.commands.registerCommand('photon.previousPrompt', () => photon.inChat({ type: 'movePrompt', by: -1 })),
    vscode.commands.registerCommand('photon.history', () => photon.command('history')),
    vscode.commands.registerCommand('photon.askAboutSelection', () => photon.askAboutSelection()),
    vscode.commands.registerCommand('photon.addFile', (uri?: vscode.Uri, all?: vscode.Uri[]) => {
      const file = uri ?? vscode.window.activeTextEditor?.document.uri
      if (file) void photon.addFiles(all?.length ? all : [file])
    }),
    vscode.commands.registerCommand('photon.addFolder', (uri?: vscode.Uri) => {
      const folder = uri ?? vscode.workspace.workspaceFolders?.[0]?.uri
      if (folder) void photon.addFiles([folder])
    }),
    // from Source Control: each changed file you picked
    vscode.commands.registerCommand('photon.addChange', (...picked: { resourceUri?: vscode.Uri }[]) => {
      const uris = picked.flatMap((r) => (r?.resourceUri ? [r.resourceUri] : []))
      if (uris.length) void photon.addFiles(uris)
    }),
    vscode.commands.registerCommand('photon.fix', (uri?: vscode.Uri, range?: vscode.Range, problems?: Parameters<Photon['fix']>[2]) => (uri && range && problems ? photon.fix(uri, range, problems) : undefined)),
    vscode.languages.registerCodeActionsProvider([{ scheme: 'file' }, { scheme: 'vscode-remote' }], new Fixes(photon), { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.window.onDidChangeActiveTextEditor(() => photon.editorContext()),
    vscode.window.onDidChangeTextEditorSelection(() => photon.editorContext()),
    vscode.window.onDidChangeWindowState((w) => {
      photon.windowFocused(w.focused)
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (['photon.newLook', 'photon.features', 'photon.chatWidth'].some((k) => e.affectsConfiguration(k))) photon.switchesChanged()
      if (e.affectsConfiguration('photon.server') || e.affectsConfiguration('photon.folder')) void photon.connect()
      if (e.affectsConfiguration('photon.replyTextColor') || e.affectsConfiguration('photon.accentColor')) photon.colorsChanged()
    }),
    { dispose: () => photon.dispose() }
  )
  void photon.connect()
}

const OLD_ID = 'photon-local.photon-vscode'

async function replaceOldCopy(): Promise<void> {
  const pick = await vscode.window.showInformationMessage(
    'Photon for VS Code was updated, and the older copy is still installed. Remove it and reload to finish (you sign in again once).',
    'Remove and reload'
  )
  if (pick !== 'Remove and reload') return
  try {
    await vscode.commands.executeCommand('workbench.extensions.uninstallExtension', OLD_ID)
    await vscode.commands.executeCommand('workbench.action.reloadWindow')
  } catch (e) {
    void vscode.window.showErrorMessage(`Photon: couldn’t remove the older copy. Uninstall “Photon” by photon-local in the Extensions view. ${(e as Error).message}`)
  }
}

export function deactivate(): void {}

/** The colours set in Settings → Photon ('' = the theme's text colour, Photon's own accent). */
export function colors(): { reply: string; accent: string } {
  const c = vscode.workspace.getConfiguration('photon')
  return { reply: (c.get<string>('replyTextColor') ?? '').trim().slice(0, 60), accent: (c.get<string>('accentColor') ?? '').trim().slice(0, 60) }
}

const WIDTHS = ['narrow', 'medium', 'wide', 'full']
/** How wide the chat is in a tab (Settings → Photon → Chat Width). */
function width(): string {
  const w = vscode.workspace.getConfiguration('photon').get<string>('chatWidth') ?? ''
  return WIDTHS.includes(w) ? w : 'medium'
}
