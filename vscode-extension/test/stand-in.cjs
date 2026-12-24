// A stand-in for VS Code: enough of its API to run the built extension for real, with each of its pages
// (webviews) in a browser tab. The extension talks to a real Photon server; nothing in it is replaced.
// Used by test/e2e/vscode.mjs.
const fs = require('node:fs')
const Module = require('node:module')
const os = require('node:os')
const path = require('node:path')

const FONT = '"Segoe WPC", "Segoe UI", Inter, "DejaVu Sans", sans-serif'
/** what VS Code hands its webviews, from its own Dark Modern, Light Modern and high-contrast themes */
const THEMES = {
  dark: {
    body: 'vscode-dark',
    vars: { 'editor-background': '#1f1f1f', 'editor-foreground': '#cccccc', foreground: '#cccccc', 'sideBar-background': '#181818', 'sideBarSectionHeader-foreground': '#cccccc', descriptionForeground: '#9d9d9d', 'input-background': '#313131', 'input-foreground': '#cccccc', 'input-border': '#3c3c3c', 'input-placeholderForeground': '#989898', 'widget-border': '#313131', 'panel-border': '#2b2b2b', 'editorWidget-background': '#202020', 'list-hoverBackground': '#2a2d2e', 'list-inactiveSelectionBackground': '#37373d', 'textLink-foreground': '#4daafc', focusBorder: '#0078d4', 'button-background': '#0078d4', 'button-foreground': '#ffffff', 'button-secondaryBackground': '#313131', 'button-secondaryForeground': '#cccccc', 'button-secondaryHoverBackground': '#3c3c3c', 'menu-background': '#1f1f1f', 'menu-foreground': '#cccccc', 'menu-border': '#454545', 'menu-selectionBackground': '#0078d4', 'menu-selectionForeground': '#ffffff', errorForeground: '#f85149', 'diffEditor-insertedLineBackground': '#9bb95533', 'diffEditor-removedLineBackground': '#ff000033', 'textCodeBlock-background': '#2b2b2b', 'charts-blue': '#3794ff', 'scrollbarSlider-background': '#79797966', 'gitDecoration-addedResourceForeground': '#81b88b', 'gitDecoration-deletedResourceForeground': '#c74e39', 'toolbar-hoverBackground': '#5a5d5e50' }
  },
  light: {
    body: 'vscode-light',
    vars: { 'editor-background': '#ffffff', 'editor-foreground': '#3b3b3b', foreground: '#3b3b3b', 'sideBar-background': '#f8f8f8', 'sideBarSectionHeader-foreground': '#3b3b3b', descriptionForeground: '#717171', 'input-background': '#ffffff', 'input-foreground': '#3b3b3b', 'input-border': '#cecece', 'input-placeholderForeground': '#767676', 'widget-border': '#e5e5e5', 'panel-border': '#e5e5e5', 'editorWidget-background': '#f8f8f8', 'list-hoverBackground': '#f2f2f2', 'list-inactiveSelectionBackground': '#e4e6f1', 'textLink-foreground': '#005fb8', focusBorder: '#005fb8', 'button-background': '#005fb8', 'button-foreground': '#ffffff', 'button-secondaryBackground': '#e5e5e5', 'button-secondaryForeground': '#3b3b3b', 'button-secondaryHoverBackground': '#cccccc', 'menu-background': '#ffffff', 'menu-foreground': '#3b3b3b', 'menu-border': '#cecece', 'menu-selectionBackground': '#005fb8', 'menu-selectionForeground': '#ffffff', errorForeground: '#f85149', 'diffEditor-insertedLineBackground': '#9bb95533', 'diffEditor-removedLineBackground': '#ff000033', 'textCodeBlock-background': '#f8f8f8', 'charts-blue': '#1a85ff', 'scrollbarSlider-background': '#64646466', 'gitDecoration-addedResourceForeground': '#587c0c', 'gitDecoration-deletedResourceForeground': '#ad0707', 'toolbar-hoverBackground': '#b8b8b850' }
  },
  contrast: {
    body: 'vscode-high-contrast',
    vars: { 'editor-background': '#000000', 'editor-foreground': '#ffffff', foreground: '#ffffff', 'sideBar-background': '#000000', descriptionForeground: '#ffffffb3', 'input-background': '#000000', 'input-foreground': '#ffffff', 'input-border': '#6fc3df', 'input-placeholderForeground': '#ffffffb3', contrastBorder: '#6fc3df', 'widget-border': '#6fc3df', 'panel-border': '#6fc3df', 'editorWidget-background': '#0c141f', 'textLink-foreground': '#21a6ff', focusBorder: '#f38518', 'button-foreground': '#ffffff', 'menu-background': '#000000', 'menu-foreground': '#ffffff', 'menu-border': '#6fc3df', errorForeground: '#f48771', 'textCodeBlock-background': '#000000', 'charts-blue': '#3794ff' }
  }
}

class Uri {
  constructor(scheme, authority, p, query = '', fragment = '') {
    Object.assign(this, { scheme, authority, path: p, query, fragment, fsPath: p })
  }
  static file(p) {
    return new Uri('file', '', p)
  }
  static parse(s) {
    const u = new URL(s)
    return new Uri(u.protocol.slice(0, -1), u.host, decodeURIComponent(u.pathname), u.search.slice(1), u.hash.slice(1))
  }
  static from(o) {
    return new Uri(o.scheme, o.authority ?? '', o.path ?? '', o.query, o.fragment)
  }
  static joinPath(u, ...ps) {
    return u.with({ path: path.posix.join(u.path, ...ps) })
  }
  with(o) {
    return new Uri(o.scheme ?? this.scheme, o.authority ?? this.authority, o.path ?? this.path, o.query ?? this.query, o.fragment ?? this.fragment)
  }
  toString() {
    return `${this.scheme}://${this.authority}${this.path}${this.query ? '?' + this.query : ''}`
  }
}

class Emitter {
  constructor() {
    this.fns = new Set()
    this.event = (f) => (this.fns.add(f), { dispose: () => this.fns.delete(f) })
  }
  fire(v) {
    for (const f of [...this.fns]) f(v)
  }
}

/** Starts the extension in `ext` (its folder, built). `browser` is Playwright's. */
exports.start = async function start({ ext, context, config = {}, key, folder, theme = 'dark' }) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ext, 'package.json'), 'utf8'))
  const ORIGIN = 'https://webview.test'
  const vs = { pages: new Map(), tabs: [], said: [], ran: [], contexts: {}, opened: [], diffs: [], badge: undefined, theme, config: { ...config }, errors: [] }
  const providers = {}
  const views = {}
  const commands = new Map()
  const events = { config: new Emitter(), editor: new Emitter(), selection: new Emitter(), window: new Emitter() }
  const contentProviders = {}
  const noop = () => ({ dispose() {} })
  let n = 0

  /** one webview, in its own browser tab */
  async function webview(size) {
    const id = ++n
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    await page.setViewportSize(size)
    let html = ''
    const got = new Emitter()
    let last = Promise.resolve()
    page.on('pageerror', (e) => vs.errors.push(`${e.message}\n${e.stack}`))
    page.on('console', (m) => m.type() === 'error' && vs.errors.push(m.text()))
    await page.route(ORIGIN + '/**', (route) => {
      const p = new URL(route.request().url()).pathname
      if (p === `/page/${id}`) return route.fulfill({ contentType: 'text/html', body: html })
      if (p === '/favicon.ico') return route.fulfill({ status: 204 })
      const type = p.endsWith('.css') ? 'text/css' : p.endsWith('.js') ? 'text/javascript' : 'image/svg+xml'
      return route.fulfill({ contentType: type, body: fs.readFileSync(path.join(ext, p.replace('/ext/', ''))) })
    })
    await page.exposeFunction('__fromPage', (m) => got.fire(m))
    await page.addInitScript(
      ({ themes, font }) => {
        window.acquireVsCodeApi = () => ({
          postMessage: (m) => void window.__fromPage(JSON.parse(JSON.stringify(m))),
          getState: () => JSON.parse(sessionStorage.getItem('state') ?? 'null') ?? undefined,
          setState: (s) => sessionStorage.setItem('state', JSON.stringify(s))
        })
        window.__theme = (name) => {
          const t = themes[name]
          const root = document.documentElement
          for (const x of Object.values(themes)) for (const k of Object.keys(x.vars)) root.style.removeProperty('--vscode-' + k)
          for (const [k, v] of Object.entries(t.vars)) root.style.setProperty('--vscode-' + k, v)
          root.style.setProperty('--vscode-font-family', font)
          root.style.setProperty('--vscode-font-size', '13px')
          root.style.setProperty('--vscode-editor-font-family', '"DejaVu Sans Mono", monospace')
          root.style.setProperty('--vscode-editor-font-size', '12.5px')
          document.body?.classList.remove(...Object.values(themes).map((x) => x.body))
          document.body?.classList.add(t.body)
        }
      },
      { themes: THEMES, font: FONT }
    )
    const w = {
      options: {},
      cspSource: ORIGIN,
      asWebviewUri: (u) => `${ORIGIN}/ext/${path.relative(ext, u.path)}`,
      onDidReceiveMessage: got.event,
      // in order, and after the page is there
      postMessage: (m) => ((last = last.then(() => page.evaluate((x) => window.dispatchEvent(new MessageEvent('message', { data: x })), m)).catch(() => {})), Promise.resolve(true)),
      get html() {
        return html
      },
      set html(h) {
        html = h
        last = last
          .then(() => page.goto(`${ORIGIN}/page/${id}`))
          .then(() => page.evaluate((t) => window.__theme(t), vs.theme))
          .catch((e) => vs.errors.push(String(e)))
      }
    }
    return { page, webview: w, settled: () => last }
  }

  const document = (file, text, languageId = 'c') => ({ uri: Uri.file(file), languageId, getText: (r) => (r ? text.split('\n').slice(r.start.line, r.end.line + 1).join('\n') : text) })
  /** open a file in the "editor", with lines selected (1-based) or none */
  vs.edit = (file, text, from, to) => {
    const selection = { isEmpty: !from, start: { line: (from ?? 1) - 1 }, end: { line: (to ?? from ?? 1) - 1 } }
    api.window.activeTextEditor = { document: document(file, text), selection }
    events.editor.fire(api.window.activeTextEditor)
  }

  const spare = []
  for (let i = 0; i < 4; i++) spare.push(await webview({ width: 1040, height: 900 }))
  const setting = (k) => (k in vs.config ? vs.config[k] : pkg.contributes.configuration.properties['photon.' + k]?.default)
  const api = {
    Uri,
    Range: class {
      constructor(a, b, c, d) {
        Object.assign(this, { start: { line: a, character: b }, end: { line: c, character: d } })
      }
      union(o) {
        return new api.Range(Math.min(this.start.line, o.start.line), 0, Math.max(this.end.line, o.end.line), 0)
      }
    },
    CodeActionKind: { QuickFix: 'quickfix' },
    CodeAction: class {
      constructor(title, kind) {
        Object.assign(this, { title, kind })
      }
    },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    languages: { registerCodeActionsProvider: (_s, p) => ((vs.fixes = p), noop()) },
    FileType: { Unknown: 0, File: 1, Directory: 2 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    ViewColumn: { Active: -1, Beside: -2, One: 1 },
    ConfigurationTarget: { Global: 1 },
    UIKind: { Desktop: 1, Web: 2 },
    env: { uiKind: 1, uriScheme: 'vscode', appName: 'Visual Studio Code', asExternalUri: async (u) => u, openExternal: async (u) => (vs.opened.push(String(u)), true) },
    window: {
      state: { focused: true },
      activeTextEditor: undefined,
      visibleTextEditors: [],
      createStatusBarItem: () => ({ show() {}, dispose() {} }),
      registerWebviewViewProvider: (id, p) => ((providers[id] = p), noop()),
      registerWebviewPanelSerializer: noop,
      registerUriHandler: noop,
      onDidChangeActiveTextEditor: events.editor.event,
      onDidChangeTextEditorSelection: events.selection.event,
      onDidChangeWindowState: events.window.event,
      showInformationMessage: async (m, ...buttons) => {
        vs.said.push(m)
        return vs.press && buttons.includes(vs.press) ? vs.press : undefined
      },
      showWarningMessage: async (m) => void vs.said.push(m),
      showErrorMessage: async (m) => void vs.said.push(m),
      showOpenDialog: async () => vs.pick,
      showSaveDialog: async (o) => (vs.saveAs ? Uri.file(vs.saveAs) : void vs.opened.push(o)),
      showQuickPick: async (items) => (vs.offered = items)[0],
      showTextDocument: async (u, o) => void vs.opened.push({ path: u.path, line: o?.selection?.start.line }),
      createWebviewPanel: (_id, title) => {
        const s = spare.shift()
        if (!s) throw new Error('no browser tab left for another webview')
        const view = new Emitter()
        const gone = new Emitter()
        const panel = {
          webview: s.webview,
          title,
          visible: true,
          active: true,
          reveal: () => {
            for (const t of vs.tabs) t.panel.visible = t.panel.active = t.panel === panel
            view.fire({ webviewPanel: panel })
          },
          onDidChangeViewState: view.event,
          onDidDispose: gone.event,
          dispose: () => {
            vs.tabs = vs.tabs.filter((t) => t.panel !== panel)
            gone.fire()
          }
        }
        for (const t of vs.tabs) t.panel.visible = t.panel.active = false
        vs.tabs.push({ panel, page: s.page })
        return panel
      }
    },
    workspace: {
      workspaceFolders: folder ? [{ uri: Uri.file(folder) }] : undefined,
      getConfiguration: () => ({
        get: setting,
        inspect: (k) => ({ globalValue: vs.config[k] }),
        update: async (k, v) => vs.set(k, v)
      }),
      onDidChangeConfiguration: events.config.event,
      registerTextDocumentContentProvider: (scheme, p) => ((contentProviders[scheme] = p), noop()),
      findFiles: async (glob) => {
        const part = new RegExp(/\*\*\/\*(.*)\*$/.exec(glob)[1])
        return fs.readdirSync(folder, { recursive: true }).filter((f) => part.test(path.basename(f)) && fs.statSync(path.join(folder, f)).isFile()).map((f) => Uri.file(path.join(folder, f)))
      },
      openTextDocument: async (u) => {
        const lines = fs.readFileSync(u.path, 'utf8').split('\n')
        return { uri: u, languageId: 'c', lineCount: lines.length, lineAt: (i) => ({ text: lines[i] }), getText: (r) => lines.slice(r.start.line, r.end.line + 1).join('\n') }
      },
      fs: {
        writeFile: async (u, b) => fs.writeFileSync(u.path, b),
        readDirectory: async (u) => fs.readdirSync(u.path, { withFileTypes: true }).map((e) => [e.name, e.isDirectory() ? 2 : 1]),
        stat: async (u) => {
          const s = fs.statSync(u.path)
          return { type: s.isDirectory() ? 2 : 1, size: s.size }
        },
        readFile: async (u) => new Uint8Array(fs.readFileSync(u.path))
      }
    },
    commands: {
      registerCommand: (id, f) => (commands.set(id, f), noop()),
      getCommands: async () => [...commands.keys()],
      executeCommand: async (id, ...args) => {
        vs.ran.push([id, ...args])
        if (id === 'setContext') return void (vs.contexts[args[0]] = args[1])
        const read = (u) => (u.scheme === 'file' ? fs.readFileSync(u.path, 'utf8') : contentProviders['photon-diff'].provideTextDocumentContent(u))
        if (id === 'vscode.diff') return void vs.diffs.push({ before: read(args[0]), after: read(args[1]), title: args[2] })
        if (id === 'vscode.changes') {
          if (vs.old) throw new Error("command 'vscode.changes' not found")
          return void (vs.changes = { title: args[0], files: args[1].map(([u, a, b]) => ({ path: u.path, before: read(a), after: read(b) })) })
        }
        const focus = /^(photon\.\w+)\.focus$/.exec(id)
        if (focus) return void (await vs.view(focus[1]))
        return commands.get(id)?.(...args)
      }
    }
  }
  vs.set = (k, v) => {
    if (v === undefined) delete vs.config[k]
    else vs.config[k] = v
    events.config.fire({ affectsConfiguration: (x) => x === 'photon.' + k })
  }
  /** as if a minute had passed: Date.now jumps for the extension's own clock */
  let jumps = 0
  vs.stale = () => {
    const real = Date.now
    const to = real() + 62_000 * ++jumps
    Date.now = () => to
    setTimeout(() => (Date.now = real), 50)
  }
  vs.focus = (on) => ((api.window.state.focused = on), events.window.fire({ focused: on }))
  vs.run = (id, ...args) => api.commands.executeCommand(id, ...args)
  /** show one of Photon's views in the side bar */
  vs.view = async (id) => {
    if (views[id]) return views[id].page
    const s = await webview({ width: 300, height: 900 })
    const view = { webview: s.webview, onDidDispose: noop, show() {}, badge: undefined }
    views[id] = { view, page: s.page }
    providers[id].resolveWebviewView(view)
    await s.settled()
    return s.page
  }
  vs.badge = (id) => views[id]?.view.badge?.value ?? 0
  vs.setTheme = async (name) => {
    vs.theme = name
    for (const p of [...vs.tabs.map((t) => t.page), ...Object.values(views).map((v) => v.page)]) await p.evaluate((t) => window.__theme(t), name)
  }

  const resolve = Module._resolveFilename
  Module._resolveFilename = function (req, ...rest) {
    return req === 'vscode' ? 'vscode' : resolve.call(this, req, ...rest)
  }
  require.cache.vscode = { id: 'vscode', filename: 'vscode', loaded: true, exports: api }
  const file = path.join(ext, 'dist', 'extension.js')
  delete require.cache[file]
  const memory = new Map()
  const ctx = {
    subscriptions: [],
    secrets: { get: async () => vs.key, store: async (_k, v) => void (vs.key = v), delete: async () => void (vs.key = undefined) },
    extensionUri: Uri.file(ext),
    extension: { id: `${pkg.publisher}.${pkg.name}`, packageJSON: pkg },
    globalState: { get: (k) => memory.get(k), update: async (k, v) => void memory.set(k, v) }
  }
  vs.key = key
  require(file).activate(ctx)
  vs.stop = () => ctx.subscriptions.forEach((s) => s.dispose?.())
  vs.os = os.hostname()
  return vs
}
