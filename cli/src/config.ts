// Where the command line keeps your Photon's address and app key: a file only you can read
// (~/.config/photon/cli.json, or %APPDATA%\Photon\cli.json on Windows). PHOTON_SERVER and PHOTON_KEY
// win over it, for scripts.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export interface CliConfig {
  server?: string
  key?: string
}

export function configPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir()): string {
  if (env.PHOTON_CONFIG) return env.PHOTON_CONFIG
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Photon', 'cli.json')
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'photon', 'cli.json')
}

export function loadConfig(file: string, env: NodeJS.ProcessEnv = process.env): CliConfig & { from: 'env' | 'file' | 'none' } {
  let saved: CliConfig = {}
  try {
    if (existsSync(file)) saved = JSON.parse(readFileSync(file, 'utf8')) as CliConfig
  } catch {
    /* unreadable: as if signed out */
  }
  const server = env.PHOTON_SERVER?.trim() || saved.server
  const key = env.PHOTON_KEY?.trim() || saved.key
  const from = env.PHOTON_KEY?.trim() ? 'env' : saved.key ? 'file' : 'none'
  return { server, key, from }
}

export function saveConfig(file: string, c: CliConfig): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, JSON.stringify({ server: c.server, key: c.key }, null, 2) + '\n', { mode: 0o600 })
  try {
    chmodSync(file, 0o600)
  } catch {
    /* Windows: the folder is the user's own */
  }
}

export function forgetConfig(file: string): boolean {
  if (!existsSync(file)) return false
  rmSync(file, { force: true })
  return true
}
