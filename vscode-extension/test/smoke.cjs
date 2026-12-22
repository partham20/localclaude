// Starts the built extension against a stand-in for VS Code's API, the way an older VS Code or a remote
// server would run it (Node 18: no global Web Crypto), opens the side bar's panel, and checks the page.
// Run after `npm run build`: node test/smoke.cjs
const assert = require('node:assert')
const Module = require('node:module')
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
let provider
const registered = []
const vscode = {
  Uri: { file: (p) => uri(p), joinPath: (u, ...ps) => uri(path.posix.join(u.path, ...ps), u.scheme), parse: (s) => ({ scheme: s.split(':')[0], authority: '', toString: () => s }), from: (o) => o },
  StatusBarAlignment: { Left: 1, Right: 2 },
  ViewColumn: { Active: -1, Beside: -2 },
  ConfigurationTarget: { Global: 1 },
  Range: class {},
  window: { createStatusBarItem: () => ({ show() {}, dispose() {} }), registerWebviewViewProvider: (id, p) => ((provider = p), noop()), registerWebviewPanelSerializer: noop, registerUriHandler: noop, onDidChangeActiveTextEditor: noop, onDidChangeTextEditorSelection: noop, activeTextEditor: undefined },
  workspace: { getConfiguration: () => ({ get: () => undefined, update: async () => {} }), workspaceFolders: [{ uri: uri('/home/me/project', 'vscode-remote') }], registerTextDocumentContentProvider: noop, onDidChangeConfiguration: noop, fs: anything },
  commands: { registerCommand: (id) => (registered.push(id), noop()), executeCommand: async () => {}, getCommands: async () => [] },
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
assert.ok(provider, 'the side bar view has a provider')

const posted = []
let onMessage
const webview = { options: {}, html: '', cspSource: 'vscode-webview:', asWebviewUri: (u) => 'vscode-webview://x' + u.path, onDidReceiveMessage: (f) => ((onMessage = f), noop()), postMessage: async (m) => (posted.push(m), true) }
provider.resolveWebviewView({ webview, onDidDispose: noop })
assert.match(webview.html, /<script nonce="[0-9a-f]{32}" src="vscode-webview:\/\/x\/ext\/dist\/webview\.js">/, 'the page loads its script')
assert.ok(webview.options.enableScripts, 'scripts are on')

onMessage({ type: 'ready' })
setTimeout(() => {
  const state = posted.find((m) => m.type === 'state')
  assert.ok(state, 'the page gets its state')
  assert.strictEqual(state.folder, '/home/me/project', 'a remote folder keeps its own path')
  console.log(`Photon for VS Code ${pkg.version}: activates, ${registered.length} commands, panel opens (no global crypto, remote folder)`)
}, 50)
