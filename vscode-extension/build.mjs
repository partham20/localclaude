// Builds the extension (Node, for VS Code's extension host) and the chat panel (the browser, for its
// webview) into dist/. The shared code comes from Photon's own src/shared.
import { build, context } from 'esbuild'

const watch = process.argv.includes('--watch')
const production = process.argv.includes('--production')
const common = { bundle: true, sourcemap: !production, minify: production, logLevel: 'info' }
const targets = [
  { ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.js', platform: 'node', format: 'cjs', target: 'node18', external: ['vscode'] },
  // the pages: the New Look's chat and Chats list, and the earlier design
  ...[
    ['chat', 'chat'],
    ['list', 'list'],
    ['main', 'webview']
  ].map(([from, to]) => ({ ...common, entryPoints: [`src/webview/${from}.ts`], outfile: `dist/${to}.js`, platform: 'browser', format: 'iife', target: 'es2022' }))
]

if (watch) {
  for (const t of targets) await (await context(t)).watch()
} else {
  await Promise.all(targets.map((t) => build(t)))
}
