// Starts the built extension against a stand-in for VS Code's API, the way an older VS Code or a remote
// server would run it (Node 18: no global Web Crypto), opens the side bar's panel, and checks the page.
// Run after `npm run build`: node test/smoke.cjs
const assert = require('node:assert')
const Module = require('node:module')
const fs = require('node:fs')
const path = require('node:path')
const pkg = require('../package.json')

// what an install checks: the API types can't be newer than the oldest VS Code it claims to run on
const min = pkg.engines.vscode.replace(/^\^/, '')
assert.ok(!(pkg.devDependencies['@types/vscode'] > min), `@types/vscode ${pkg.devDependencies['@types/vscode']} is newer than engines.vscode ${min}`)
assert.deepStrictEqual(pkg.extensionKind, ['ui', 'workspace'], 'runs on this computer first, so one install works in every remote window')

// Node 18, as in VS Code 1.82–1.89 and older remote servers
delete globalThis.crypto

const noop = () => ({ dispose() {} })
const anything = new Proxy(function () {}, { get: (_t, p) => (p === 'then' ? undefined : anything), apply: () => anything })
const uri = (p, scheme = 'file') => ({ scheme, fsPath: p, path: p, toString: () => `${scheme}://${p}`, with: (o) => uri(o.path ?? p, o.scheme ?? scheme) })
const providers = {}
const registered = []
const vscode = {
  Uri: { file: (p) => uri(p), joinPath: (u, ...ps) => uri(path.posix.join(u.path, ...ps), u.scheme), parse: (s) => ({ scheme: s.split(':')[0], authority: '', toString: () => s }), from: (o) => o },
  StatusBarAlignment: { Left: 1, Right: 2 },
  ViewColumn: { Active: -1, Beside: -2 },
  ConfigurationTarget: { Global: 1 },
  Range: class {},
  window: { createStatusBarItem: () => ({ show() {}, dispose() {} }), registerWebviewViewProvider: (id, p) => ((providers[id] = p), noop()), registerWebviewPanelSerializer: noop, registerUriHandler: noop, onDidChangeActiveTextEditor: noop, onDidChangeTextEditorSelection: noop, onDidChangeWindowState: noop, state: { focused: true }, activeTextEditor: undefined },
  workspace: { getConfiguration: () => ({ get: () => undefined, update: async () => {} }), workspaceFolders: [{ uri: uri('/home/me/project', 'vscode-remote') }], registerTextDocumentContentProvider: noop, onDidChangeConfiguration: noop, fs: anything },
  commands: { registerCommand: (id) => (registered.push(id), noop()), executeCommand: async () => {}, getCommands: async () => [] },
  languages: { registerCodeActionsProvider: noop },
  CodeActionKind: { QuickFix: 'quickfix' },
  UIKind: { Desktop: 1, Web: 2 },
  env: { uiKind: 1, uriScheme: 'vscode', appName: 'Visual Studio Code', asExternalUri: async (u) => u, openExternal: async () => true }
}
const resolve = Module._resolveFilename
Module._resolveFilename = function (req, ...rest) {
  return req === 'vscode' ? 'vscode' : resolve.call(this, req, ...rest)
}
require.cache.vscode = { id: 'vscode', filename: 'vscode', loaded: true, exports: vscode }

const ext = require('../dist/extension.js')
const ctx = { subscriptions: [], secrets: { get: async () => undefined, store: async () => {}, delete: async () => {} }, extensionUri: uri('/ext'), extension: { id: `${pkg.publisher}.${pkg.name}`, packageJSON: pkg }, globalState: { get: () => undefined, update: async () => {} } }
ext.activate(ctx)

const declared = pkg.contributes.commands.map((c) => c.command)
for (const c of declared) assert.ok(registered.includes(c), `command ${c} is declared but not registered`)
for (const v of pkg.contributes.views.photon) assert.ok(providers[v.id], `the view ${v.id} has a provider`)

/** opens one of Photon's views and gives back what was posted to its page */
function open(id, script, css) {
  const posted = []
  let onMessage
  const webview = { options: {}, html: '', cspSource: 'vscode-webview:', asWebviewUri: (u) => 'vscode-webview://x' + u.path, onDidReceiveMessage: (f) => ((onMessage = f), noop()), postMessage: async (m) => (posted.push(m), true) }
  providers[id].resolveWebviewView({ webview, onDidDispose: noop })
  assert.match(webview.html, new RegExp(`<script nonce="[0-9a-f]{32}" src="vscode-webview://x/ext/dist/${script}\\.js">`), `${id} loads ${script}.js`)
  for (const f of [`dist/${script}.js`, ...css.map((c) => `media/${c}`)]) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), `${f} is there`)
  for (const c of css) assert.ok(webview.html.includes(`/ext/media/${c}"`), `${id} loads ${c}`)
  assert.ok(webview.options.enableScripts, 'scripts are on')
  onMessage({ type: 'ready' })
  return posted
}
// an edit Photon wants to make, on the file as it is
const { withEdit } = ext
assert.strictEqual(withEdit('a\r\nb\r\n', { old_string: 'b\n', new_string: '$& c\n' }), 'a\r\n$& c\r\n', 'line ends and $ stay')
assert.strictEqual(withEdit('x x', { edits: [{ old_string: 'x', new_string: 'y', replace_all: true }, { old_string: 'y y', new_string: 'z' }] }), 'z', 'edits one after another')
assert.strictEqual(withEdit('x', { old_string: 'not there', new_string: '' }), null, 'an edit that doesn’t fit')

// the New Look is on unless you switch it off
const chat = open('photon.chat', 'chat', ['webview.css', 'ask.css', 'look.css'])
const list = open('photon.chats', 'list', ['webview.css', 'ask.css', 'look.css'])

// the switches in Settings → Photon are the ones Photon knows
const shared = fs.readFileSync(path.join(__dirname, '../../src/shared/vscode.ts'), 'utf8')
const known = [...shared.matchAll(/\{ key: '(\w+)', label: '([^']+)'.*?default: (true|false)/g)].filter((m) => m[1] !== 'vsNewLook')
const inSettings = pkg.contributes.configuration.properties['photon.features'].properties
assert.deepStrictEqual(Object.keys(inSettings), known.map((m) => m[1]), 'photon.features lists every switch')
const starts = pkg.contributes.configuration.properties['photon.features'].default
for (const [, key, , on] of known) assert.deepStrictEqual([String(inSettings[key].default), String(starts[key])], [on, on], `${key} starts as it does in Photon`)

setTimeout(() => {
  const state = chat.find((m) => m.type === 'state')
  assert.ok(state, 'the page gets its state')
  assert.strictEqual(state.folder, '/home/me/project', 'a remote folder keeps its own path')
  assert.strictEqual(state.on.vsNewLook, true, 'the New Look is on')
  assert.strictEqual(state.on.vsGroups, false, 'what needs a newer Photon is off until one answers')
  assert.ok(list.some((m) => m.type === 'current'), 'the list hears which chat is open')
  console.log(`Photon for VS Code ${pkg.version}: activates, ${registered.length} commands, chat and Chats list open (no global crypto, remote folder)`)
}, 50)
