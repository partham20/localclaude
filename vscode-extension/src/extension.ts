// Photon for VS Code: your Photon's chats in a side panel, without the desktop app. It signs in to
// your Photon server with an app key (the server's Account page → Apps), and new chats start in the
// folder you have open (the server's own folder, so it fits best with VS Code connected to that
// machine, e.g. over Remote-SSH, or with the folder set in Settings → Photon).
import * as vscode from 'vscode'
import { connectPhoton, isAppKey, normalizeServer, type PhotonClient, type PhotonHello } from '../../src/shared/photonClient'

const KEY_SECRET = 'photon.appKey'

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
  'opencodeModels'
])

type FromView =
  | { type: 'ready' }
  | { type: 'call'; id: number; method: string; args: unknown[] }
  | { type: 'signIn' }
  | { type: 'signOut' }
  | { type: 'openFile'; path: string; line?: number }
  | { type: 'openServer' }

class Photon implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView
  private client?: PhotonClient
  private hello?: PhotonHello
  private connected = false
  private error = ''
  private stopEvents?: () => void
  /** text for the reply box, waiting for the panel to open */
  private pending: string[] = []
  private ready = false

  constructor(private ctx: vscode.ExtensionContext) {}

  /** where new chats start: Settings → Photon → Folder, else the open folder */
  folder(): string {
    const set = vscode.workspace.getConfiguration('photon').get<string>('folder')?.trim()
    return set || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ''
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
          if (err) this.error = err
          this.sendState()
        }
      })
      this.hello = await client.hello()
      this.client = client
      this.stopEvents = client.api.onEvent((e) => this.post({ type: 'event', e }))
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
    }
    this.sendState()
  }

  async signIn(): Promise<void> {
    const server = await vscode.window.showInputBox({
      title: 'Photon: Sign in (1 of 2)',
      prompt: 'Your Photon’s address',
      placeHolder: 'https://chat.example.com',
      value: this.server(),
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
    if (!server) return
    const key = await vscode.window.showInputBox({
      title: 'Photon: Sign in (2 of 2)',
      prompt: 'An app key: on your Photon, open Account → Apps and make one',
      placeHolder: 'lca_…',
      password: true,
      ignoreFocusOut: true,
      validateInput: (v) => (isAppKey(v) ? undefined : 'An app key starts with lca_ (Account → Apps on your Photon).')
    })
    if (!key) return
    const address = normalizeServer(server)
    // check it before keeping it
    try {
      const who = await connectPhoton({ server: address, key }).hello()
      await vscode.workspace.getConfiguration('photon').update('server', address, vscode.ConfigurationTarget.Global)
      await this.ctx.secrets.store(KEY_SECRET, key.trim())
      void vscode.window.showInformationMessage(`Photon: signed in as ${who.user.name || who.user.username}.`)
    } catch (e) {
      void vscode.window.showErrorMessage(`Photon: ${(e as Error).message}`)
      return
    }
    await this.connect()
  }

  async signOut(): Promise<void> {
    await this.ctx.secrets.delete(KEY_SECRET)
    await this.connect()
    void vscode.window.showInformationMessage('Photon: signed out here. Revoke the key on your Photon’s Account page if you won’t use it again.')
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view
    this.ready = false
    const media = vscode.Uri.joinPath(this.ctx.extensionUri, 'media')
    const dist = vscode.Uri.joinPath(this.ctx.extensionUri, 'dist')
    view.webview.options = { enableScripts: true, localResourceRoots: [media, dist] }
    const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
    const css = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'webview.css'))
    const js = view.webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js'))
    view.webview.html = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${view.webview.cspSource}; script-src 'nonce-${nonce}'; img-src ${view.webview.cspSource} data:;">
<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${css}"></head>
<body><div id="app"></div><script nonce="${nonce}" src="${js}"></script></body></html>`
    view.webview.onDidReceiveMessage((m: FromView) => void this.fromView(m))
    view.onDidDispose(() => {
      this.view = undefined
      this.ready = false
    })
  }

  private post(msg: unknown): void {
    if (this.view) void this.view.webview.postMessage(msg)
  }

  private sendState(): void {
    this.post({
      type: 'state',
      server: this.server(),
      signedIn: !!this.client,
      user: this.hello?.user ? this.hello.user.name || this.hello.user.username : undefined,
      connected: this.connected,
      error: this.error,
      folder: this.folder()
    })
  }

  /** text to put in the reply box (from a command): sent once the panel is open and listening */
  insert(text: string): void {
    this.pending.push(text)
    void vscode.commands.executeCommand('photon.chat.focus').then(() => this.flush())
  }

  private flush(): void {
    if (!this.view || !this.ready) return
    for (const t of this.pending.splice(0)) this.post({ type: 'insert', text: t })
  }

  newChat(): void {
    void vscode.commands.executeCommand('photon.chat.focus').then(() => this.post({ type: 'newChat' }))
  }

  private async fromView(m: FromView): Promise<void> {
    if (m.type === 'ready') {
      this.ready = true
      this.sendState()
      return this.flush()
    }
    if (m.type === 'signIn') return this.signIn()
    if (m.type === 'signOut') return this.signOut()
    if (m.type === 'openServer') {
      if (this.server()) void vscode.env.openExternal(vscode.Uri.parse(normalizeServer(this.server()) + '/account#apps'))
      return
    }
    if (m.type === 'openFile') {
      // a file Claude worked on, if it's one this window can open
      const uri = vscode.Uri.file(m.path)
      try {
        await vscode.workspace.fs.stat(uri)
      } catch {
        void vscode.window.showWarningMessage(`Photon: ${m.path} isn’t on this computer.`)
        return
      }
      const line = Math.max(0, (m.line ?? 1) - 1)
      void vscode.window.showTextDocument(uri, { selection: new vscode.Range(line, 0, line, 0), preview: true })
      return
    }
    if (m.type === 'call') {
      const api = this.client?.api as unknown as Record<string, (...a: unknown[]) => Promise<unknown>> | undefined
      try {
        if (!api) throw new Error('Not signed in to Photon.')
        if (!CALLS.has(m.method)) throw new Error(`Photon for VS Code can’t do ${m.method}.`)
        const value = await api[m.method](...(Array.isArray(m.args) ? m.args : []))
        this.post({ type: 'result', id: m.id, ok: true, value })
      } catch (e) {
        this.post({ type: 'result', id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) })
      }
    }
  }

  dispose(): void {
    this.client?.close()
    this.stopEvents?.()
  }
}

export function activate(ctx: vscode.ExtensionContext): void {
  const photon = new Photon(ctx)
  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider('photon.chat', photon, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand('photon.signIn', () => photon.signIn()),
    vscode.commands.registerCommand('photon.signOut', () => photon.signOut()),
    vscode.commands.registerCommand('photon.newChat', () => photon.newChat()),
    vscode.commands.registerCommand('photon.askAboutSelection', () => {
      const ed = vscode.window.activeTextEditor
      if (!ed) return
      const sel = ed.selection
      const path = ed.document.uri.fsPath
      const text = ed.document.getText(sel.isEmpty ? undefined : sel)
      const where = sel.isEmpty ? path : `${path}:${sel.start.line + 1}-${sel.end.line + 1}`
      const fence = text.includes('```') ? '````' : '```'
      photon.insert(sel.isEmpty ? `${path}\n` : `${where}\n${fence}${ed.document.languageId}\n${text}\n${fence}\n`)
    }),
    vscode.commands.registerCommand('photon.addFile', (uri?: vscode.Uri) => {
      const path = uri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath
      if (path) photon.insert(path + ' ')
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('photon.server')) void photon.connect()
      else if (e.affectsConfiguration('photon.folder')) void photon.connect()
    }),
    { dispose: () => photon.dispose() }
  )
  void photon.connect()
}

export function deactivate(): void {}
