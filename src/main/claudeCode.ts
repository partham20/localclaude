// Settings → Claude: which Claude Code runs Claude chats. Photon ships with the one its Agent SDK bundles.
// A newer one (for a model that came out after this Photon, say) can be installed from npm into Photon's
// own folder with one click, and Photon can go back to the bundled one any time. Nothing is installed
// system-wide, and nothing is installed by itself.
import { app } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { compareVersions } from '../shared/cliEngines'
import { CLAUDE_SDK_PKG, claudeCodeVersionOf, cleanSdkVersion, type ClaudeCodeInstallEvent, type ClaudeCodeStatus } from '../shared/claudeCode'
import type { AppSettings } from '../shared/types'
import { bundledClaudeBinary, bundledSdkPackage, claudeBinaryFrom, sdkPackageFrom } from './claude'
import { onPath } from './deepseek'
import { log } from './log'

/** Where Photon installs a newer Claude Code: its own folder, next to the other engines. */
export function claudeCodeDir(): string {
  return join(app.getPath('userData'), 'engines', 'claude')
}

const installedRequire = (): NodeJS.Require => createRequire(join(claudeCodeDir(), 'package.json'))

/** The Claude Code Photon installed into its own folder: its version and binary, when it's there. */
export function installedClaudeCode(): { version: string; sdk?: string; bin: string } | undefined {
  try {
    if (!existsSync(join(claudeCodeDir(), 'node_modules'))) return undefined
    const req = installedRequire()
    const pkg = sdkPackageFrom(req)
    const version = claudeCodeVersionOf(pkg)
    const bin = claudeBinaryFrom(req)
    return version && bin ? { version, sdk: pkg?.version, bin } : undefined
  } catch {
    return undefined
  }
}

export function bundledClaudeCode(): { version?: string; sdk?: string; bin?: string } {
  const pkg = bundledSdkPackage()
  return { version: claudeCodeVersionOf(pkg), sdk: pkg?.version, bin: bundledClaudeBinary() }
}

/**
 * Which binary chats run: the installed one when it's chosen and newer than the bundled one. Once a Photon
 * update bundles a newer Claude Code than the one installed, the bundled one wins again by itself.
 */
export function chooseClaudeCode(s: Pick<AppSettings, 'claudeCodeSource'>): { using: 'bundled' | 'installed'; version?: string; bin?: string } {
  const bundled = bundledClaudeCode()
  if (s.claudeCodeSource === 'installed') {
    const inst = installedClaudeCode()
    if (inst && (!bundled.version || compareVersions(inst.version, bundled.version) > 0)) return { using: 'installed', version: inst.version, bin: inst.bin }
  }
  return { using: 'bundled', version: bundled.version, bin: bundled.bin }
}

const registry = (): string => (process.env.LOCALCLAUDE_NPM_REGISTRY || 'https://registry.npmjs.org').replace(/\/$/, '')
let latestCache: { cc?: string; sdk?: string; at: number } | undefined

/** The newest Agent SDK on npm and the Claude Code it carries (looked up at most every 6 hours unless forced). */
export async function latestClaudeCode(force = false): Promise<{ cc?: string; sdk?: string }> {
  if (!force && latestCache && Date.now() - latestCache.at < 6 * 3600_000) return latestCache
  let out: { cc?: string; sdk?: string } = {}
  try {
    const r = await fetch(`${registry()}/${CLAUDE_SDK_PKG.replace('/', '%2f')}/latest`, { signal: AbortSignal.timeout(15000) })
    if (r.ok) {
      const p = (await r.json()) as { version?: string; claudeCodeVersion?: string }
      out = { cc: claudeCodeVersionOf(p), sdk: p.version }
    }
  } catch {
    out = {}
  }
  latestCache = { ...out, at: Date.now() }
  return out
}

let installing = false

export async function claudeCodeStatus(s: AppSettings): Promise<ClaudeCodeStatus> {
  const bundled = bundledClaudeCode()
  const inst = installedClaudeCode()
  const now = chooseClaudeCode(s)
  const latest = s.engineUpdates !== 'off' ? await latestClaudeCode() : {}
  return {
    bundled: bundled.version,
    installed: inst?.version,
    using: now.using,
    version: now.version,
    latest: latest.cc,
    latestSdk: latest.sdk,
    updateAvailable: !!(latest.cc && now.version && compareVersions(latest.cc, now.version) > 0),
    canInstall: !!onPath('npm'),
    installing
  }
}

/** Install a Claude Code (the Agent SDK that carries it, with this computer's binary) into Photon's own folder with npm. */
export function installClaudeCode(version: string | undefined, onEvent: (ev: ClaudeCodeInstallEvent) => void): void {
  const v = cleanSdkVersion(version)
  if (!v) return onEvent({ type: 'done', ok: false, error: 'That isn’t a version npm knows.' })
  if (installing) return onEvent({ type: 'done', ok: false, error: 'Claude Code is installing. Try again when it’s done.' })
  installing = true
  const dir = claudeCodeDir()
  const win = process.platform === 'win32'
  // only the binary is used, so the SDK's own peers (its JavaScript side) are left out
  const args = ['install', '--prefix', dir, `${CLAUDE_SDK_PKG}@${v}`, '--legacy-peer-deps', '--no-audit', '--no-fund', '--loglevel=error']
  onEvent({ type: 'output', text: `npm ${args.join(' ')}\n` })
  let p: ReturnType<typeof spawn>
  try {
    p = spawn(win ? 'npm.cmd' : 'npm', args, { shell: win, windowsHide: true, env: process.env })
  } catch (err) {
    installing = false
    onEvent({ type: 'done', ok: false, error: err instanceof Error ? err.message : String(err) })
    return
  }
  let tail = ''
  const out = (d: Buffer): void => {
    const t = d.toString()
    tail = (tail + t).slice(-4000)
    onEvent({ type: 'output', text: t })
  }
  p.stdout?.on('data', out)
  p.stderr?.on('data', out)
  p.on('error', (err) => {
    installing = false
    onEvent({ type: 'done', ok: false, error: /ENOENT/.test(String(err)) ? 'npm wasn’t found. Install Node.js from nodejs.org, then try again.' : String(err) })
  })
  p.on('close', (code) => {
    if (!installing) return
    installing = false
    const inst = installedClaudeCode()
    const ok = code === 0 && !!inst
    latestCache = undefined
    log(ok ? 'info' : 'warn', `Claude Code install finished (${code}${inst ? ', ' + inst.version : ''})`)
    onEvent({
      type: 'done',
      ok,
      version: inst?.version,
      error: ok ? undefined : code === 0 ? 'npm finished, but this computer’s Claude Code binary isn’t there.' : `npm stopped with code ${code}. ${tail.trim().split('\n').slice(-3).join(' ')}`
    })
  })
}
