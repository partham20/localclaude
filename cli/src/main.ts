// photon: your Photon's chats in a terminal. It signs in to your Photon server with an app key (the
// server's Account page → Apps) and talks to it the way the app's window does, so what you can do
// follows your account there.
import { createInterface, type Interface } from 'node:readline'
import { connectPhoton, isAppKey, normalizeServer, type PhotonClient } from '../../src/shared/photonClient'
import type { AgentEvent, ChatMessage, PermissionDecision, PermissionRequest, SessionMeta } from '../../src/shared/types'
import { findChat, parseArgs, readEngine, readMode, MODES, type Parsed } from './args'
import { configPath, forgetConfig, loadConfig, saveConfig } from './config'
import { ansiStyle, describePermission, Renderer, transcript, type Style } from './render'

export const VERSION = '0.1.0'

export interface Io {
  out(s: string): void
  err(s: string): void
  env: NodeJS.ProcessEnv
  cwd: string
  /** stdin and stdout are a terminal (questions can be asked) */
  interactive: boolean
  color: boolean
  /** what was piped in, if anything */
  readStdin(): Promise<string>
  /** a question, answered on one line (hidden: not echoed) */
  question(q: string, hidden?: boolean): Promise<string>
  /** Ctrl+C: called with a handler, returns the way to stop listening */
  onInterrupt(cb: () => void): () => void
  /** for tests */
  fetch?: typeof fetch
}

const HELP = `photon: your Photon's chats in a terminal

  photon                         chat (a new chat, or --chat to carry one on)
  photon "question"              ask once and print the reply (also photon -p "…", or pipe text in)
  photon chats                   your chats, newest first
  photon history <chat>          a chat's messages
  photon delete <chat>           delete a chat (asks first)
  photon models                  the models you can pick
  photon login [address]         sign in with an app key (your Photon's Account → Apps)
  photon whoami | logout

  <chat> is its number in \`photon chats\`, its id, or a word from its title.
  --chat <chat>      carry on that chat          --folder <dir>   where a new chat runs (on the server)
  --mode <mode>      ask, edits, plan, auto, bypass
  --model <model>    --engine claude|deepseek|opencode
  --json             machine-readable (chats, history)

  In a chat: /new /chats /open <chat> /history /mode <mode> /model <model> /engine <engine> /stop /quit
  PHOTON_SERVER and PHOTON_KEY, when set, win over \`photon login\`.
`

class Fail extends Error {}

const isLocal = (server: string): boolean => /^http:\/\/(localhost|127\.|\[::1\])/.test(server)

function ago(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

/** the chats a person would pick from: their own and shared ones, newest first (no designs or temporary chats) */
function pickable(list: SessionMeta[]): SessionMeta[] {
  return list.filter((s) => !s.design && !s.temporary).sort((a, b) => b.updatedAt - a.updatedAt)
}

interface Conn {
  client: PhotonClient
  server: string
  /** resolves once the event stream is up (so nothing said after this is missed) */
  live: Promise<void>
}

function connect(io: Io): Conn {
  const cfg = loadConfig(configPath(io.env), io.env)
  if (!cfg.key || !cfg.server) throw new Fail('Not signed in. Run `photon login` (or set PHOTON_SERVER and PHOTON_KEY).')
  let up: () => void = () => {}
  let down: (e: Error) => void = () => {}
  const live = new Promise<void>((ok, fail) => {
    up = ok
    down = fail
  })
  let lastError = ''
  const timer = setTimeout(() => down(new Fail(`Couldn't reach your Photon at ${cfg.server}${lastError ? `: ${lastError}` : ''}.`)), 20_000)
  timer.unref?.()
  const client = connectPhoton({
    server: cfg.server,
    key: cfg.key,
    fetch: io.fetch,
    onConnection: (on, err) => {
      if (err) lastError = err
      if (on) {
        clearTimeout(timer)
        up()
      } else if (err && /revoked|wrong|401|403|disabled|expired/i.test(err)) {
        clearTimeout(timer)
        down(new Fail(err))
      }
    }
  })
  live.catch(() => {})
  return { client, server: normalizeServer(cfg.server), live }
}

async function respondTo(io: Io, conn: Conn, p: PermissionRequest, style: Style, ask?: (q: string) => Promise<string>): Promise<void> {
  const what = describePermission(p)
  let d: PermissionDecision
  if (!ask) {
    io.err(style.red(`✗ Claude asked to ${what}. Not allowed: nobody is here to say yes. Run it in a chat, or pick a mode with --mode.\n`))
    d = { behavior: 'deny', message: 'Not allowed: the command line was run with nobody there to answer.' }
  } else {
    const a = (await ask(`${style.accent('?')} Allow ${style.bold(what)}? ${style.dim('[y]es / [a]lways / [N]o')} `)).trim().toLowerCase()
    d = a === 'y' || a === 'yes' ? { behavior: 'allow' } : a === 'a' || a === 'always' ? { behavior: 'allow', always: true } : { behavior: 'deny', message: 'The user said no.' }
  }
  await conn.client.api.respond(p.sessionId, p.requestId, d)
}

/** Send one message and draw the reply until the turn is over. */
async function turn(io: Io, conn: Conn, chat: SessionMeta, text: string, style: Style, ask?: (q: string) => Promise<string>): Promise<boolean> {
  const render = new Renderer(chat.id, io.out, style)
  let finish: (failed: boolean) => void = () => {}
  const done = new Promise<boolean>((ok) => (finish = ok))
  let answering = Promise.resolve()
  const stop = conn.client.api.onEvent((e: AgentEvent) => {
    if (e.type === 'permission') {
      if (e.request.sessionId !== chat.id) return
      answering = answering.then(() => respondTo(io, conn, e.request, style, ask).catch((err: Error) => io.err(style.red(`✗ ${err.message}\n`))))
      return
    }
    const r = render.event(e)
    if (r?.done) finish(r.failed)
  })
  const unInterrupt = io.onInterrupt(() => {
    io.err(style.dim('\n(stopping…)\n'))
    void conn.client.api.interrupt(chat.id).catch(() => {})
  })
  try {
    await conn.live
    await conn.client.api.send({ sessionId: chat.id, text, attachments: [] })
    const failed = await done
    await answering
    return !failed
  } finally {
    stop()
    unInterrupt()
  }
}

async function setUp(conn: Conn, chat: SessionMeta, flags: Parsed['flags']): Promise<SessionMeta> {
  const api = conn.client.api
  if (typeof flags.engine === 'string') {
    const engine = readEngine(flags.engine)
    if (!engine) throw new Fail(`--engine is claude, deepseek or opencode.`)
    if ((chat.engine ?? 'claude') !== engine) chat = await api.setEngine(chat.id, engine)
  }
  if (typeof flags.mode === 'string') {
    const mode = readMode(flags.mode)
    if (!mode) throw new Fail(`--mode is one of: ask, edits, plan, auto, bypass.`)
    await api.setMode(chat.id, mode)
    chat = { ...chat, permissionMode: mode }
  }
  if (typeof flags.model === 'string') {
    await api.setModel(chat.id, flags.model)
    chat = { ...chat, model: flags.model }
  }
  return chat
}

async function openOrCreate(io: Io, conn: Conn, flags: Parsed['flags']): Promise<SessionMeta> {
  const api = conn.client.api
  let chat: SessionMeta
  if (typeof flags.chat === 'string') {
    const found = findChat(pickable(await api.listSessions()), flags.chat)
    if ('error' in found) throw new Fail(found.error)
    chat = found
  } else {
    const folder = typeof flags.folder === 'string' ? flags.folder : isLocal(conn.server) ? io.cwd : undefined
    chat = await api.createSession(folder)
  }
  return setUp(conn, chat, flags)
}

async function cmdAsk(io: Io, p: Parsed, style: Style): Promise<number> {
  let text = p.words.join(' ').trim()
  const piped = io.interactive ? '' : (await io.readStdin()).trim()
  if (piped) text = text ? `${text}\n\n${piped}` : piped
  if (!text) throw new Fail('Nothing to ask. `photon "your question"`, or pipe text in.')
  const conn = connect(io)
  try {
    const chat = await openOrCreate(io, conn, p.flags)
    io.err(style.dim(`chat ${chat.id.slice(0, 8)} · carry on with: photon --chat ${chat.id.slice(0, 8)}\n`))
    const ok = await turn(io, conn, chat, text, style, io.interactive ? (q) => io.question(q) : undefined)
    return ok ? 0 : 1
  } finally {
    conn.client.close()
  }
}

async function cmdChats(io: Io, p: Parsed, style: Style): Promise<number> {
  const conn = connect(io)
  try {
    const list = pickable(await conn.client.api.listSessions())
    if (p.flags.json) {
      io.out(JSON.stringify(list.map((c) => ({ id: c.id, title: c.title, engine: c.engine ?? 'claude', folder: c.cwd, mode: c.permissionMode, model: c.model, updatedAt: c.updatedAt, shared: c.shared })), null, 2) + '\n')
      return 0
    }
    if (!list.length) io.out('No chats yet. `photon` starts one.\n')
    list.forEach((c, i) => {
      const extra = [c.engine && c.engine !== 'claude' ? c.engine : '', c.shared ? `shared by ${c.shared.by}` : '', ago(c.updatedAt)].filter(Boolean).join(' · ')
      io.out(`${style.dim(String(i + 1).padStart(3))}  ${c.title || 'New chat'}  ${style.dim(extra)}  ${style.dim(c.id.slice(0, 8))}\n`)
    })
    return 0
  } finally {
    conn.client.close()
  }
}

async function cmdHistory(io: Io, p: Parsed, style: Style): Promise<number> {
  if (!p.words[0]) throw new Fail('Which chat? `photon history <chat>` (its number in `photon chats`).')
  const conn = connect(io)
  try {
    const found = findChat(pickable(await conn.client.api.listSessions()), p.words[0])
    if ('error' in found) throw new Fail(found.error)
    const history = await conn.client.api.history(found.id)
    io.out(p.flags.json ? JSON.stringify(history, null, 2) + '\n' : `${style.bold(found.title)}\n\n${transcript(history, style)}`)
    return 0
  } finally {
    conn.client.close()
  }
}

async function cmdDelete(io: Io, p: Parsed, style: Style): Promise<number> {
  if (!p.words[0]) throw new Fail('Which chat? `photon delete <chat>`.')
  const conn = connect(io)
  try {
    const found = findChat(pickable(await conn.client.api.listSessions()), p.words[0])
    if ('error' in found) throw new Fail(found.error)
    if (!p.flags.yes) {
      if (!io.interactive) throw new Fail('Add --yes to delete without being asked.')
      const a = (await io.question(`Delete “${found.title}”? It can't be undone. ${style.dim('[y/N]')} `)).trim().toLowerCase()
      if (a !== 'y' && a !== 'yes') {
        io.out('Kept it.\n')
        return 0
      }
    }
    await conn.client.api.deleteSession(found.id)
    io.out(`Deleted “${found.title}”.\n`)
    return 0
  } finally {
    conn.client.close()
  }
}

async function cmdModels(io: Io, p: Parsed): Promise<number> {
  const conn = connect(io)
  try {
    const engine = typeof p.flags.engine === 'string' ? readEngine(p.flags.engine) : 'claude'
    const api = conn.client.api
    const list = engine === 'deepseek' ? await api.deepseekModels() : engine === 'opencode' ? await api.opencodeModels() : await api.listModels()
    for (const m of list as { value: string; displayName?: string }[]) io.out(`${m.value}${m.displayName && m.displayName !== m.value ? `  (${m.displayName})` : ''}\n`)
    return 0
  } finally {
    conn.client.close()
  }
}

async function cmdLogin(io: Io, p: Parsed, style: Style): Promise<number> {
  const file = configPath(io.env)
  let server = typeof p.flags.server === 'string' ? p.flags.server : (p.words[0] ?? '')
  if (!server) {
    if (!io.interactive) throw new Fail('`photon login https://your-photon` with the key piped in.')
    server = await io.question('Your Photon’s address: ')
  }
  server = normalizeServer(server)
  let key = ''
  if (io.interactive) key = await io.question('App key (your Photon → Account → Apps): ', true)
  else key = (await io.readStdin()).trim()
  key = key.trim()
  if (!isAppKey(key)) throw new Fail('That isn’t an app key: they start with lca_ (your Photon → Account → Apps: VS Code and the command line).')
  const who = await connectPhoton({ server, key, fetch: io.fetch }).hello()
  saveConfig(file, { server, key })
  io.out(`Signed in to ${server} as ${style.bold(who.user.name || who.user.username)}. The key is kept in ${file} (only you can read it).\n`)
  return 0
}

async function cmdWhoami(io: Io): Promise<number> {
  const cfg = loadConfig(configPath(io.env), io.env)
  if (!cfg.key || !cfg.server) throw new Fail('Not signed in. Run `photon login`.')
  const who = await connectPhoton({ server: cfg.server, key: cfg.key, fetch: io.fetch }).hello()
  io.out(`${who.user.name || who.user.username} (${who.user.username}, ${who.user.role}) on ${normalizeServer(cfg.server)}, Photon ${who.version}${cfg.from === 'env' ? ', key from PHOTON_KEY' : ''}\n`)
  return 0
}

function cmdLogout(io: Io): number {
  const file = configPath(io.env)
  io.out(forgetConfig(file) ? 'Signed out here. Revoke the key on your Photon’s Account page if you won’t use it again.\n' : 'Not signed in here.\n')
  return 0
}

/** The interactive chat. */
async function cmdChat(io: Io, p: Parsed, style: Style): Promise<number> {
  if (!io.interactive) return cmdAsk(io, p, style)
  if (p.words.length) return cmdAsk(io, p, style)
  const conn = connect(io)
  const api = conn.client.api
  const who = await conn.client.hello()
  let chat: SessionMeta | undefined
  let flags = { ...p.flags }
  if (typeof flags.chat === 'string') chat = await openOrCreate(io, conn, flags)
  io.out(`${style.accent('✻')} ${style.bold('Photon')} ${style.dim(`· ${who.user.name || who.user.username} on ${conn.server} · /help for commands`)}\n`)
  const showRecent = async (c: SessionMeta): Promise<void> => {
    const h: ChatMessage[] = await api.history(c.id)
    io.out(`${style.bold(c.title || 'New chat')} ${style.dim(`(${c.engine ?? 'claude'} · ${c.permissionMode} · ${c.cwd})`)}\n`)
    const recent = h.filter((m) => !m.parentToolUseId).slice(-6)
    if (recent.length) io.out(transcript(recent, style))
  }
  if (chat) await showRecent(chat)
  const ensure = async (): Promise<SessionMeta> => {
    if (!chat) {
      const { chat: _picked, ...rest } = flags
      chat = await openOrCreate(io, conn, rest)
    }
    return chat
  }
  try {
    for (;;) {
      let line: string
      try {
        line = (await io.question(`${style.accent('›')} `)).trim()
      } catch {
        break // Ctrl+D or Ctrl+C at the prompt
      }
      if (!line) continue
      if (line.startsWith('/')) {
        const [cmd, ...rest] = line.slice(1).split(/\s+/)
        const arg = rest.join(' ')
        try {
          if (cmd === 'quit' || cmd === 'exit' || cmd === 'q') break
          if (cmd === 'help') io.out(HELP)
          else if (cmd === 'new' || cmd === 'clear') {
            chat = undefined
            io.out(style.dim('A new chat starts with your next message.\n'))
          } else if (cmd === 'chats') await cmdChats({ ...io }, { command: 'chats', words: [], flags: {} }, style)
          else if (cmd === 'open' || cmd === 'resume') {
            const found = findChat(pickable(await api.listSessions()), arg)
            if ('error' in found) throw new Fail(found.error)
            chat = found
            await showRecent(chat)
          } else if (cmd === 'history') {
            if (chat) io.out(transcript(await api.history(chat.id), style))
          } else if (cmd === 'mode') {
            const mode = readMode(arg)
            if (!mode) io.out(`Modes: ${MODES.join(', ')} (or ask, edits, bypass).${chat ? ` This chat: ${chat.permissionMode}.` : ''}\n`)
            else {
              flags = { ...flags, mode }
              if (chat) chat = await setUp(conn, chat, { mode })
              io.out(style.dim(`Mode: ${mode}\n`))
            }
          } else if (cmd === 'model') {
            if (!arg) io.out(`This chat: ${chat?.model || 'the default model'}. \`photon models\` lists them.\n`)
            else {
              flags = { ...flags, model: arg }
              if (chat) chat = await setUp(conn, chat, { model: arg })
              io.out(style.dim(`Model: ${arg}\n`))
            }
          } else if (cmd === 'engine') {
            if (!readEngine(arg)) io.out('Engines: claude, deepseek, opencode.\n')
            else {
              flags = { ...flags, engine: arg }
              if (chat) chat = await setUp(conn, chat, { engine: arg })
              io.out(style.dim(`Engine: ${readEngine(arg)}\n`))
            }
          } else if (cmd === 'stop') {
            if (chat) await api.interrupt(chat.id)
          } else io.out(`No /${cmd}. /help lists them; to send a slash command to Claude, type it with a space first.\n`)
        } catch (e) {
          io.err(style.red(`✗ ${(e as Error).message}\n`))
        }
        continue
      }
      try {
        const c = await ensure()
        await turn(io, conn, c, line, style, (q) => io.question(q))
        chat = { ...c, ...((await api.listSessions()).find((s) => s.id === c.id) ?? {}) }
      } catch (e) {
        io.err(style.red(`✗ ${(e as Error).message}\n`))
      }
    }
  } finally {
    conn.client.close()
  }
  return 0
}

export async function run(argv: string[], io: Io): Promise<number> {
  const p = parseArgs(argv)
  const style = ansiStyle(io.color)
  try {
    switch (p.command) {
      case 'help':
        io.out(HELP)
        return 0
      case 'version':
        io.out(`photon ${VERSION}\n`)
        return 0
      case 'login':
        return await cmdLogin(io, p, style)
      case 'logout':
        return cmdLogout(io)
      case 'whoami':
        return await cmdWhoami(io)
      case 'chats':
        return await cmdChats(io, p, style)
      case 'history':
        return await cmdHistory(io, p, style)
      case 'delete':
        return await cmdDelete(io, p, style)
      case 'models':
        return await cmdModels(io, p)
      case 'ask':
        return await cmdAsk(io, p, style)
      case 'unknown':
        // `photon fix the failing test` asks it, like `claude "…"`
        return await cmdAsk(io, { ...p, command: 'ask' }, style)
      default:
        return await cmdChat(io, p, style)
    }
  } catch (e) {
    io.err(style.red(`✗ ${e instanceof Error ? e.message : String(e)}\n`))
    return 1
  }
}

/** the real terminal */
export function processIo(): Io {
  let rl: Interface | undefined
  const interactive = !!process.stdin.isTTY && !!process.stdout.isTTY
  const handlers = new Set<() => void>()
  const lineReader = (): Interface => {
    if (rl) return rl
    rl = createInterface({ input: process.stdin, output: process.stdout, terminal: interactive })
    rl.on('SIGINT', () => {
      if (handlers.size) for (const h of handlers) h()
      else {
        process.stdout.write('\n')
        process.exit(130)
      }
    })
    return rl
  }
  return {
    out: (s) => void process.stdout.write(s),
    err: (s) => void process.stderr.write(s),
    env: process.env,
    cwd: process.cwd(),
    interactive,
    color: !!process.stdout.isTTY && !process.env.NO_COLOR,
    readStdin: async () => {
      if (process.stdin.isTTY) return ''
      const chunks: Buffer[] = []
      for await (const c of process.stdin) chunks.push(c as Buffer)
      return Buffer.concat(chunks).toString('utf8')
    },
    question: (q, hidden) =>
      new Promise((ok, fail) => {
        const r = lineReader()
        const onClose = (): void => fail(new Error('closed'))
        r.once('close', onClose)
        const write = (r as unknown as { _writeToOutput?: (s: string) => void })._writeToOutput
        if (hidden) (r as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => void process.stdout.write(s.includes(q) ? q : '')
        r.question(q, (a) => {
          r.off('close', onClose)
          if (hidden) {
            ;(r as unknown as { _writeToOutput?: (s: string) => void })._writeToOutput = write
            process.stdout.write('\n')
          }
          ok(a)
        })
      }),
    onInterrupt: (cb) => {
      if (interactive) lineReader()
      const sig = (): void => cb()
      handlers.add(cb)
      if (!interactive) process.on('SIGINT', sig)
      return () => {
        handlers.delete(cb)
        process.off('SIGINT', sig)
      }
    }
  }
}
