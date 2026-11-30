// Gemini CLI (Google, Apache-2.0) and Codex (OpenAI's Codex through its ACP adapter, Apache-2.0) as
// chat engines. Both speak ACP, like DeepSeek Harness and OpenCode. Photon installs each one with npm
// into its own folder, at a version it was tested with; a newer version is offered, never installed
// by itself. Shared by the main process and the window. Photon isn't made by, or affiliated with,
// Google or OpenAI.

export type CliEngineId = 'gemini' | 'codex'

export interface CliEngineInfo {
  id: CliEngineId
  label: string
  /** the npm package Photon installs */
  pkg: string
  /** the version Photon was tested with: what "Install" puts in */
  pinned: string
  /** its entry file inside the package folder (run on Photon's own Node) */
  entry: string
  /** its ACP mode: the arguments after the entry file */
  acpArgs: string[]
  /** commands on PATH that are the same thing, with their ACP arguments */
  commands: { cmd: string; args: string[] }[]
  /** the environment variables it reads keys from, first is the usual one */
  keys: { env: string; name: string; url: string }[]
  /** where its own sign-in is kept, under your home folder */
  loginFile: string
  /** how to sign in without a key, in a terminal */
  loginHint: string
  homepage: string
}

export const CLI_ENGINES: Record<CliEngineId, CliEngineInfo> = {
  gemini: {
    id: 'gemini',
    label: 'Gemini CLI',
    pkg: '@google/gemini-cli',
    pinned: '0.71.1',
    entry: 'bundle/gemini.js',
    acpArgs: ['--acp'],
    commands: [{ cmd: 'gemini', args: ['--acp'] }],
    keys: [
      { env: 'GEMINI_API_KEY', name: 'Gemini API key', url: 'https://aistudio.google.com/apikey' },
      { env: 'GOOGLE_API_KEY', name: 'Vertex AI key', url: 'https://console.cloud.google.com/apis/credentials' }
    ],
    loginFile: '.gemini/oauth_creds.json',
    loginHint: 'A Google sign-in for a business account (Gemini Code Assist) works too: run gemini in a terminal once and log in there. Personal Google AI plans moved to Antigravity, so use an API key with those.',
    homepage: 'https://github.com/google-gemini/gemini-cli'
  },
  codex: {
    id: 'codex',
    label: 'Codex',
    pkg: '@agentclientprotocol/codex-acp',
    pinned: '2.12.1',
    entry: 'dist/index.js',
    acpArgs: [],
    commands: [{ cmd: 'codex-acp', args: [] }],
    keys: [{ env: 'OPENAI_API_KEY', name: 'OpenAI API key', url: 'https://platform.openai.com/api-keys' }],
    loginFile: '.codex/auth.json',
    loginHint: 'Sign in with ChatGPT here, or run codex login in a terminal once.',
    homepage: 'https://github.com/openai/codex'
  }
}

export const CLI_ENGINE_IDS: CliEngineId[] = ['gemini', 'codex']
export const isCliEngine = (e: unknown): e is CliEngineId => e === 'gemini' || e === 'codex'

/** The models shown until a running chat lists its own. */
export const CLI_DEFAULT_MODELS: { value: string; displayName: string; description: string }[] = [{ value: '', displayName: 'Default', description: 'Its own default model' }]

/** 0.71.1 < 0.72.0; prereleases sort before their release. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string): [number[], string] => {
    const [core, pre = ''] = v.replace(/^v/, '').split('-', 2)
    return [core.split('.').map((x) => parseInt(x, 10) || 0), pre]
  }
  const [ca, pa] = parse(a)
  const [cb, pb] = parse(b)
  for (let i = 0; i < Math.max(ca.length, cb.length); i++) {
    const d = (ca[i] ?? 0) - (cb[i] ?? 0)
    if (d) return d < 0 ? -1 : 1
  }
  if (pa === pb) return 0
  if (!pa) return 1
  if (!pb) return -1
  return pa < pb ? -1 : 1
}

/** Whether it can run here, how it would be started, and whether a newer version is out. Never contains a key. */
export interface CliEngineStatus {
  engine: CliEngineId
  found: boolean
  /** installed by Photon, a command on PATH, your own command, or a test stand-in */
  via?: 'app' | 'path' | 'custom' | 'env'
  location?: string
  version?: string
  /** the version Photon was tested with */
  pinned: string
  /** the newest version on npm, when it was looked up (Settings → updates on) */
  latest?: string
  /** a newer version than the one installed by Photon is out */
  updateAvailable: boolean
  /** npm is there, so Photon can install it */
  canInstall: boolean
  installing: boolean
  /** the names of the keys it gets (saved in Photon, or set in the environment) */
  keys: string[]
  /** it has its own sign-in on this computer (Google or ChatGPT) */
  signedIn: boolean
}

export interface CliEngineInstallEvent {
  engine: CliEngineId
  type: 'output' | 'done'
  text?: string
  ok?: boolean
  error?: string
  version?: string
}
