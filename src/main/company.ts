// The company model as a chat engine: OpenCode (see opencode.ts) with the company's server as its one
// provider. OpenCode speaks both OpenAI's /v1/chat/completions and Anthropic's /v1/messages, streams,
// and calls tools, so these chats work like other OpenCode chats: files, commands, edits.
//
// Whose key: the chat's owner's (the browser version), or yours (the desktop app). Each person's key
// stays in the encrypted store, reaches only the OpenCode process of their own chats, and is never
// sent to any window, the admin's included.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { tmpdir } from 'node:os'
import { rootCertificates } from 'node:tls'
import { join } from 'node:path'
import {
  COMPANY_PROVIDER,
  companyBaseUrl,
  companyModelName,
  companyModelValue,
  companyModels,
  companyName,
  companyReady,
  companySettings,
  type CompanyCheck,
  type CompanyEndpoint,
  type CompanyStatus
} from '../shared/company'
import type { AgentEvent, AppSettings, SessionMeta } from '../shared/types'
import { AcpSession, type AcpDeps, type AcpEngine } from './acpEngine'
import { findOpenCode, opencodeConfig, opencodeEngine } from './opencode'
import type { SecureStore } from './store'

// ---------------------------------------------------------------- whose key
let ownerOf: ((chatId: string) => string | null) | null = null

/** Browser version: who a chat belongs to, so it runs on their own key. The desktop app has one key (''). */
export function setCompanyKeyOwner(fn: ((chatId: string) => string | null) | null): void {
  ownerOf = fn
}

export const companyKeyOwner = (chatId: string): string => ownerOf?.(chatId) ?? ''

// ---------------------------------------------------------------- what OpenCode gets
/** OpenCode's AI SDK package for each style (both ship inside OpenCode, so nothing is downloaded). */
const NPM: Record<CompanyEndpoint['style'], string> = { openai: '@ai-sdk/openai-compatible', anthropic: '@ai-sdk/anthropic' }

/**
 * The config Photon hands OpenCode for a chat on the company model: the company server as the only
 * provider, its models, and the person's own key. On top of the usual OpenCode chat config.
 */
export function companyOpenCodeConfig(c: CompanyEndpoint, key: string, meta: Pick<SessionMeta, 'permissionMode' | 'model'>): Record<string, unknown> {
  const baseURL = companyBaseUrl(c.baseUrl)
  const models = companyModels(c)
  if (!baseURL || !models.length) throw new Error('The company model isn’t set up yet. An admin sets its address and models in Settings → Company model.')
  const picked = companyModelName(meta.model || '')
  const model = models.includes(picked) ? picked : models[0]
  const options: Record<string, unknown> = { baseURL, apiKey: key }
  // Anthropic's SDK sends the key as x-api-key; gateways in front of company servers often want a bearer token
  if (c.style === 'anthropic') options.headers = { Authorization: `Bearer ${key}` }
  return {
    ...opencodeConfig(meta),
    model: companyModelValue(model),
    small_model: companyModelValue(model),
    // only the company's server: no other provider, and no key of anyone else's
    enabled_providers: [COMPANY_PROVIDER],
    provider: {
      [COMPANY_PROVIDER]: {
        npm: NPM[c.style],
        name: companyName(c),
        options,
        models: Object.fromEntries(models.map((m) => [m, { name: m }]))
      }
    }
  }
}

/**
 * The extra certificate authority, as a file Node and Bun read (NODE_EXTRA_CA_CERTS), together with any
 * the server already trusted that way. Certificates are public, so it can sit in the temp folder where
 * a person's own Linux user can read it. Undefined without one.
 */
export function companyCaFile(pem: string, existing = process.env.NODE_EXTRA_CA_CERTS): string | undefined {
  if (!pem.includes('-----BEGIN CERTIFICATE-----')) return undefined
  let all = pem.trim() + '\n'
  if (existing && existsSync(existing)) {
    try {
      all = readFileSync(existing, 'utf8').trim() + '\n' + all
    } catch {
      /* unreadable: ours alone */
    }
  }
  const file = join(tmpdir(), `photon-company-ca-${createHash('sha256').update(all).digest('hex').slice(0, 16)}.pem`)
  if (!existsSync(file)) writeFileSync(file, all, { mode: 0o644 })
  return file
}

const fingerprint = (key: string | undefined): string => (key ? createHash('sha256').update(key).digest('hex').slice(0, 12) : '')

function friendly(text: string): string {
  if (/401|403|unauthori[sz]ed|forbidden|invalid.{0,10}(api.?)?key|authentication/i.test(text))
    return 'The company server didn’t accept your API key. Check it in Settings → Company model.\n\n' + text
  if (/self.signed|unable to verify|certificate|CERT_|UNABLE_TO_GET_ISSUER/i.test(text))
    return 'The company server’s certificate isn’t trusted here. An admin can add its certificate authority in Settings → Company model.\n\n' + text
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|fetch failed|getaddrinfo/i.test(text))
    return 'Photon couldn’t reach the company server. Check its address in Settings → Company model, and that this computer can reach it.\n\n' + text
  if (/404|not found/i.test(text)) return 'The company server doesn’t know that address or model. Check the address (up to /v1), the API style and the model names in Settings → Company model.\n\n' + text
  if (/ENOENT|EACCES|not recognized|command not found|is not a valid Win32/i.test(text))
    return 'OpenCode, which runs company model chats, couldn’t be started. Download it in Settings → OpenCode.\n\n' + text
  return text
}

export const companyEngine: AcpEngine = {
  ...opencodeEngine,
  engine: 'company',
  label: 'Company model',
  idPrefix: 'co-',
  tag: 'company',
  launch({ settings, meta, store }) {
    const c = companySettings(settings)
    if (!companyReady(c)) throw new Error('The company model isn’t switched on. An admin sets it up in Settings → Company model.')
    const key = store.getCompanyKey(companyKeyOwner(meta.id))
    if (!key) throw new Error(`Add your own API key for ${companyName(c)} in Settings → Company model, then send your message again.`)
    const l = findOpenCode(settings)
    if (!l) throw new Error('Company model chats run through OpenCode, which isn’t here yet. Download it in Settings → OpenCode (about 120 MB), then send your message again.')
    const env: Record<string, string | undefined> = { ...process.env }
    // nobody else's provider keys: only the company server, with this person's own key
    for (const name of Object.keys(env)) if (/_API_KEY$|^HF_TOKEN$|^GITHUB_TOKEN$|^AI_GATEWAY_API_KEY$/.test(name)) delete env[name]
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify(companyOpenCodeConfig(c, key, meta))
    env.OPENCODE_DISABLE_AUTOUPDATE = '1'
    env.OPENCODE_DISABLE_CLAUDE_CODE_SKILLS = '1'
    // OpenCode's own models list (models.dev) isn't needed, and an office network may not reach it
    env.OPENCODE_DISABLE_MODELS_FETCH = '1'
    const ca = companyCaFile(c.caCert)
    if (ca) env.NODE_EXTRA_CA_CERTS = ca
    if (l.asNode) env.ELECTRON_RUN_AS_NODE = '1'
    else delete env.ELECTRON_RUN_AS_NODE
    return {
      bin: l.bin,
      args: [...l.args, 'acp'],
      env,
      shell: process.platform === 'win32' && !l.asNode && /\.(cmd|bat)$/i.test(l.bin),
      version: l.version,
      describe: `${companyName(c)}, ${c.style}, ${meta.permissionMode}`
    }
  },
  // a new key, address, style, model list or certificate starts OpenCode again before the next message
  restartKey: (meta, settings) => {
    const c = companySettings(settings)
    return JSON.stringify([opencodeEngine.restartKey(meta, settings), c.baseUrl, c.style, c.models, c.caCert.length, fingerprint(storeRef?.getCompanyKey(companyKeyOwner(meta.id)))])
  },
  friendly
}

// the restart key needs the key's fingerprint; the store is set when the first chat on it opens
let storeRef: SecureStore | null = null

/** One chat on the company model. */
export class CompanySession extends AcpSession {
  constructor(meta: SessionMeta, store: SecureStore, emit: (e: AgentEvent) => void, settings: () => AppSettings, deps: AcpDeps) {
    storeRef = store
    super(companyEngine, meta, store, emit, settings, deps)
  }
}

// ---------------------------------------------------------------- Settings → Company model
export function companyStatus(store: SecureStore, s: AppSettings, owner: string): CompanyStatus {
  const c = companySettings(s)
  return {
    ready: companyReady(c),
    name: companyName(c),
    style: c.style,
    models: companyModels(c),
    keySaved: !!store.getCompanyKey(owner),
    opencode: !!findOpenCode(s)
  }
}

/**
 * "Check the connection": asks the server for its models with the person's key (a GET that costs
 * nothing), with the extra certificate authority if there is one. Says what came back, in words.
 */
export function checkCompany(c: CompanyEndpoint, key: string | undefined, timeoutMs = 10_000): Promise<CompanyCheck> {
  const base = companyBaseUrl(c.baseUrl)
  if (!base) return Promise.resolve({ ok: false, ms: 0, text: 'Set the server’s address first.' })
  const url = new URL(base + '/models')
  const headers: Record<string, string> = { accept: 'application/json' }
  if (key) {
    headers.authorization = `Bearer ${key}`
    if (c.style === 'anthropic') {
      headers['x-api-key'] = key
      headers['anthropic-version'] = '2023-06-01'
    }
  }
  const ca = c.caCert.includes('-----BEGIN CERTIFICATE-----') ? c.caCert : undefined
  const started = Date.now()
  return new Promise((resolve) => {
    const done = (ok: boolean, text: string): void => resolve({ ok, ms: Date.now() - started, text })
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, { method: 'GET', headers, timeout: timeoutMs, ...(ca && url.protocol === 'https:' ? { ca: [ca, ...defaultCas()] } : {}) }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (d: string) => {
        if (body.length < 64_000) body += d
      })
      res.on('end', () => {
        const code = res.statusCode ?? 0
        if (code === 401 || code === 403) return done(false, `The server answered ${code}: it didn’t accept ${key ? 'your key' : 'a request without a key'}.`)
        if (code >= 200 && code < 300) {
          let ids: string[] = []
          try {
            const j = JSON.parse(body) as { data?: { id?: unknown }[]; models?: { id?: unknown; name?: unknown }[] }
            ids = (j.data ?? j.models ?? []).map((m) => String((m as { id?: unknown }).id ?? (m as { name?: unknown }).name ?? '')).filter(Boolean)
          } catch {
            /* not a list: still reached */
          }
          const listed = companyModels(c)
          const missing = ids.length ? listed.filter((m) => !ids.includes(m)) : []
          return done(true, ids.length ? `Connected. The server has ${ids.length} model${ids.length === 1 ? '' : 's'}${missing.length ? `; it doesn’t list ${missing.join(', ')}` : ''}.` : 'Connected.')
        }
        // some servers don't list models; reaching them is what this checks
        if (code === 404 || code === 405) return done(true, `Reached the server (it doesn’t list models at ${url.pathname}, which is fine).`)
        done(false, `The server answered ${code}.`)
      })
    })
    req.on('timeout', () => req.destroy(new Error('No answer in 10 seconds.')))
    req.on('error', (e) => {
      const why = friendly(e.message)
      done(false, why === e.message ? e.message : `${why.split('\n\n')[0]} (${e.message})`)
    })
    req.end()
  })
}

/** Node's own trusted authorities, so adding one doesn't drop the rest. */
const defaultCas = (): string[] => [...rootCertificates]
