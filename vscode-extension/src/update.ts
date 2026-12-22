// Updates for a copy installed from a .vsix. Once Photon for VS Code is on the Marketplace (or Open VSX),
// VS Code updates it by itself; until then, this looks at Photon's latest GitHub release once a day and
// offers its newer .vsix: one click downloads and installs it, and a reload starts it.
// Off with Settings → Photon → Check For Updates.
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import * as vscode from 'vscode'

const RELEASES = 'https://api.github.com/repos/partham20/localclaude/releases/latest'
const DAY = 24 * 60 * 60_000
const LAST_CHECK = 'photon.updateCheckedAt'
const SKIPPED = 'photon.updateSkipped'
const VSIX = /^photon-vscode-(\d+\.\d+\.\d+)\.vsix$/

interface Release {
  html_url?: string
  assets?: { name: string; browser_download_url: string; size: number }[]
}

/** a > b for plain x.y.z versions */
export function newer(a: string, b: string): boolean {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** The .vsix in the latest release, if it's newer than this copy. */
async function latest(current: string): Promise<{ version: string; url: string; page?: string } | null> {
  const r = await fetch(RELEASES, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'photon-vscode' }, signal: AbortSignal.timeout(15_000) })
  if (!r.ok) return null
  const rel = (await r.json()) as Release
  for (const a of rel.assets ?? []) {
    const m = VSIX.exec(a.name)
    // only GitHub's own download address for an asset of that release
    if (m && newer(m[1], current) && /^https:\/\/github\.com\/partham20\/localclaude\/releases\/download\//.test(a.browser_download_url))
      return { version: m[1], url: a.browser_download_url, page: rel.html_url }
  }
  return null
}

async function install(ctx: vscode.ExtensionContext, version: string, url: string): Promise<void> {
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Photon: updating to ${version}…` }, async () => {
    const r = await fetch(url, { signal: AbortSignal.timeout(120_000) })
    if (!r.ok) throw new Error(`the download said ${r.status}`)
    const file = join(tmpdir(), `photon-vscode-${version}.vsix`)
    await writeFile(file, Buffer.from(await r.arrayBuffer()))
    await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file))
  })
  await ctx.globalState.update(SKIPPED, undefined)
  const pick = await vscode.window.showInformationMessage(`Photon for VS Code ${version} is installed. Reload to start it.`, 'Reload')
  if (pick === 'Reload') await vscode.commands.executeCommand('workbench.action.reloadWindow')
}

/** Look now (`asked`: from the command, so it also says when there's nothing new), or once a day. */
export async function checkForUpdate(ctx: vscode.ExtensionContext, asked = false): Promise<void> {
  const current = String((ctx.extension.packageJSON as { version?: string }).version ?? '0.0.0')
  if (!asked) {
    if (!vscode.workspace.getConfiguration('photon').get<boolean>('checkForUpdates', true)) return
    if (Date.now() - (ctx.globalState.get<number>(LAST_CHECK) ?? 0) < DAY) return
  }
  await ctx.globalState.update(LAST_CHECK, Date.now())
  let found: Awaited<ReturnType<typeof latest>>
  try {
    found = await latest(current)
  } catch (e) {
    if (asked) void vscode.window.showWarningMessage(`Photon: couldn’t check for updates. ${(e as Error).message}`)
    return
  }
  if (!found) {
    if (asked) void vscode.window.showInformationMessage(`Photon for VS Code ${current} is the latest.`)
    return
  }
  if (!asked && ctx.globalState.get<string>(SKIPPED) === found.version) return
  const pick = await vscode.window.showInformationMessage(`Photon for VS Code ${found.version} is out (you have ${current}).`, 'Update', 'What’s new', 'Skip this version')
  if (pick === 'What’s new' && found.page) return void vscode.env.openExternal(vscode.Uri.parse(found.page))
  if (pick === 'Skip this version') return void ctx.globalState.update(SKIPPED, found.version)
  if (pick !== 'Update') return
  try {
    await install(ctx, found.version, found.url)
  } catch (e) {
    const again = await vscode.window.showErrorMessage(`Photon: couldn’t install ${found.version}. ${(e as Error).message}`, 'Open the release')
    if (again && found.page) void vscode.env.openExternal(vscode.Uri.parse(found.page))
  }
}

/** The daily look, a little after VS Code starts (not in the browser, which can't install a .vsix). */
export function startUpdateChecks(ctx: vscode.ExtensionContext): vscode.Disposable {
  if (vscode.env.uiKind === vscode.UIKind.Web) return { dispose() {} }
  const run = (): void => void checkForUpdate(ctx).catch(() => undefined)
  const first = setTimeout(run, 60_000)
  const daily = setInterval(run, DAY)
  first.unref?.()
  daily.unref?.()
  return { dispose: () => (clearTimeout(first), clearInterval(daily)) }
}
