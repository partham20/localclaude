// The command line, read: a command, its words, and --flags (with values where they take one).

export interface Parsed {
  command: string
  words: string[]
  flags: Record<string, string | true>
}

/** flags that take a value (--chat abc, --chat=abc) */
const VALUED = new Set(['chat', 'folder', 'mode', 'model', 'engine', 'server', 'p', 'print'])
const SHORT: Record<string, string> = { c: 'chat', f: 'folder', m: 'model', h: 'help', v: 'version', y: 'yes', p: 'print' }
export const COMMANDS = ['chat', 'ask', 'chats', 'history', 'delete', 'models', 'login', 'logout', 'whoami', 'help', 'version'] as const

export function parseArgs(argv: string[]): Parsed {
  const words: string[] = []
  const flags: Record<string, string | true> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') {
      words.push(...argv.slice(i + 1))
      break
    }
    const long = /^--([a-z][a-z-]*)(?:=(.*))?$/i.exec(a)
    const short = /^-([a-z])$/i.exec(a)
    if (long || short) {
      const name = long ? long[1].toLowerCase() : (SHORT[short![1]] ?? short![1])
      if (long && long[2] !== undefined) flags[name] = long[2]
      else if (VALUED.has(name) && i + 1 < argv.length && !/^--?[a-z]/i.test(argv[i + 1])) flags[name] = argv[++i]
      else flags[name] = true
      continue
    }
    words.push(a)
  }
  // `photon -p "message"` is a one-off question, like `claude -p`
  const print = flags.print ?? flags.p
  if (print !== undefined) {
    delete flags.p
    delete flags.print
    return { command: 'ask', words: typeof print === 'string' ? [print, ...words] : words, flags }
  }
  if (flags.help) return { command: 'help', words, flags }
  if (flags.version) return { command: 'version', words, flags }
  const first = words[0]
  if (first && (COMMANDS as readonly string[]).includes(first)) return { command: first, words: words.slice(1), flags }
  if (first) return { command: 'unknown', words, flags }
  return { command: 'chat', words, flags }
}

export const MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'] as const
const MODE_WORDS: Record<string, (typeof MODES)[number]> = {
  default: 'default',
  ask: 'default',
  edits: 'acceptEdits',
  acceptedits: 'acceptEdits',
  'accept-edits': 'acceptEdits',
  plan: 'plan',
  auto: 'auto',
  bypass: 'bypassPermissions',
  bypasspermissions: 'bypassPermissions',
  yolo: 'bypassPermissions'
}

/** "edits" → acceptEdits; undefined when it isn't a mode */
export function readMode(word: string): (typeof MODES)[number] | undefined {
  return MODE_WORDS[word.trim().toLowerCase()]
}

export function readEngine(word: string): 'claude' | 'deepseek' | 'opencode' | undefined {
  const w = word.trim().toLowerCase()
  if (w === 'claude' || w === 'claude-code' || w === 'cc') return 'claude'
  if (w === 'deepseek' || w === 'dsh') return 'deepseek'
  if (w === 'opencode' || w === 'oc') return 'opencode'
  return undefined
}

/** A chat named on the command line: its number in `photon chats`, its id, or the start of either its id or its title. */
export function findChat<T extends { id: string; title: string }>(chats: T[], word: string): T | { error: string } {
  const w = word.trim()
  if (/^\d+$/.test(w) && Number(w) >= 1 && Number(w) <= chats.length) return chats[Number(w) - 1]
  const exact = chats.find((c) => c.id === w)
  if (exact) return exact
  const byId = chats.filter((c) => c.id.startsWith(w))
  if (byId.length === 1) return byId[0]
  const lw = w.toLowerCase()
  const byTitle = chats.filter((c) => c.title.toLowerCase().includes(lw))
  if (byTitle.length === 1 && !byId.length) return byTitle[0]
  if (byId.length > 1 || byTitle.length > 1) return { error: `“${w}” fits more than one chat. Use its number from \`photon chats\`.` }
  return { error: `No chat “${w}”. \`photon chats\` lists them.` }
}
