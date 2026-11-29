// The command guard's checks (see src/shared/guard.ts for what each one is and how Settings → Safety
// turns them on and off). Pure functions: given a tool call and where the chat works, say whether it
// should stop for you. Used by the PreToolUse hook in agent.ts, which runs in every permission mode.
import { posix, win32 } from 'node:path'
import { GUARD_RULES, guardPatterns, type GuardMode } from '../shared/guard'

export interface GuardHit {
  /** a GUARD_RULES id, or 'custom' for your own list */
  rule: string
  /** one plain sentence for the approval card and for Claude */
  reason: string
}

export interface GuardContext {
  /** the chat's folder */
  cwd: string
  /** the chat's added folders and its project's folders */
  dirs: string[]
  home: string
  /** the temp folder: scratch files there never stop */
  tmp: string
  platform: NodeJS.Platform
}

export interface GuardConfig {
  commandGuard: GuardMode
  /** checks switched off, by rule id (absent = on) */
  guardRules: Record<string, boolean>
  /** your own list: commands or paths that never stop */
  guardAllow: string
  /** your own list: commands or paths that always stop */
  guardBlock: string
}

const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
const FILE_TOOLS: Record<string, string> = { Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path' }

/** Split a command line into its commands (on ; && || | & and new lines), leaving quoted text alone. */
export function splitCommands(cmd: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote = ''
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    if (quote) {
      cur += c
      if (c === quote) quote = ''
      else if (c === '\\' && quote === '"' && i + 1 < cmd.length) cur += cmd[++i]
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      cur += c
    } else if (c === ';' || c === '\n' || c === '|' || c === '&') {
      // 2>&1 and >&2 are redirections, not a new command
      if (c === '&' && (cmd[i - 1] === '>' || cmd[i + 1] === '>')) {
        cur += c
        continue
      }
      if (cur.trim()) out.push(cur.trim())
      cur = ''
    } else cur += c
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** Words of one command, quotes removed. */
export function words(cmd: string): string[] {
  const out: string[] = []
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(cmd))) out.push(m[1] ?? m[2] ?? m[3])
  return out
}

/** Skip wrappers like sudo, env, nice and time to get to the command that really runs. */
function commandStart(w: string[]): number {
  let i = 0
  const wrappers = new Set(['sudo', 'doas', 'env', 'nice', 'nohup', 'time', 'command', 'exec', 'stdbuf', 'ionice', 'xargs', 'builtin'])
  while (i < w.length) {
    const word = w[i]
    if (wrappers.has(word) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) i++
    else if (i > 0 && wrappers.has(w[i - 1] ?? '') && word.startsWith('-')) i++
    else break
  }
  return i
}

function pathApi(ctx: GuardContext): typeof posix {
  return ctx.platform === 'win32' ? (win32 as unknown as typeof posix) : posix
}

/** Turn a path from a command or a tool into an absolute one; null when it hides behind a variable we can't read. */
export function resolvePath(raw: string, ctx: GuardContext): string | null {
  const p = pathApi(ctx)
  let s = raw.trim()
  s = s.replace(/^~(?=$|[\\/])/, ctx.home)
  s = s.replace(/^(\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%|\$env:HOME)(?=$|[\\/])/i, ctx.home)
  if (/[$%]/.test(s)) return null
  // Git Bash on Windows: /c/Users/... is C:\Users\...
  if (ctx.platform === 'win32' && /^\/[a-zA-Z](\/|$)/.test(s)) s = `${s[1]}:${s.slice(2) || '\\'}`
  // the part before a wildcard is what gets emptied
  const wild = s.search(/[*?[]/)
  if (wild >= 0) s = s.slice(0, wild) || '.'
  return p.resolve(ctx.cwd, s)
}

/** Is `child` the folder `parent` or inside it? */
export function inside(child: string, parent: string, ctx: GuardContext): boolean {
  const p = pathApi(ctx)
  const norm = (x: string): string => (ctx.platform === 'win32' ? p.resolve(x).toLowerCase() : p.resolve(x))
  const rel = p.relative(norm(parent), norm(child))
  return rel === '' || (!rel.startsWith('..') && !p.isAbsolute(rel))
}

function allowedRoots(ctx: GuardContext): string[] {
  return [ctx.cwd, ...ctx.dirs, ctx.tmp].filter(Boolean)
}

/** Why deleting this folder (recursively) is risky, or null when it's inside the chat's folders. */
function riskyDeleteTarget(raw: string, ctx: GuardContext, searchOnly = false): string | null {
  const abs = resolvePath(raw, ctx)
  if (abs === null) return `It deletes ${raw}, a path LocalClaude can’t work out before it runs.`
  const p = pathApi(ctx)
  if (p.parse(abs).root === abs || abs === p.parse(abs).root.replace(/[\\/]$/, '')) return `It deletes everything on ${abs}.`
  if (inside(ctx.home, abs, ctx)) return `It deletes your home folder (${abs}).`
  // find . -delete only deletes what matches inside the folder, so searching the chat's folder is fine
  if (!searchOnly) for (const root of [ctx.cwd, ...ctx.dirs]) if (inside(root, abs, ctx)) return `It deletes the chat’s own folder (${abs}).`
  if (!allowedRoots(ctx).some((r) => inside(abs, r, ctx))) return `It deletes ${abs}, outside the chat’s folders.`
  return null
}

/** Recursive deletes: rm -r, find -delete, Remove-Item -Recurse, rd /s, del /s. */
function recursiveDelete(cmd: string, ctx: GuardContext): string | null {
  const w = words(cmd)
  const i = commandStart(w)
  const name = (w[i] ?? '').replace(/\.exe$/i, '').toLowerCase()
  const args = w.slice(i + 1)
  if (name === 'rm' || name === 'rmdir' && args.some((a) => /^-[a-z]*[rR]|^--recursive$/.test(a))) {
    const recursive = args.some((a) => /^-[a-zA-Z]*[rR]|^--recursive$/.test(a)) || name === 'rmdir'
    if (!recursive) return null
    let flags = true
    for (const a of args) {
      if (flags && a === '--') {
        flags = false
        continue
      }
      if (flags && a.startsWith('-')) continue
      const why = riskyDeleteTarget(a, ctx)
      if (why) return why
    }
    return null
  }
  if (name === 'find' && args.some((a) => a === '-delete' || a === '-exec' || a === '-execdir') && (args.includes('-delete') || /\brm\b/.test(args.join(' ')))) {
    const roots = args.filter((a, k) => !a.startsWith('-') && !args.slice(0, k).some((b) => b.startsWith('-')))
    for (const r of roots.length ? roots : ['.']) {
      const why = riskyDeleteTarget(r, ctx, true)
      if (why) return why
    }
    return null
  }
  const psRemove = new Set(['remove-item', 'ri', 'rm', 'del', 'erase', 'rd', 'rmdir'])
  if (psRemove.has(name)) {
    const recurse = args.some((a) => /^-r(ecurse)?$/i.test(a) || /^\/s$/i.test(a))
    if (!recurse) return null
    for (let k = 0; k < args.length; k++) {
      const a = args[k]
      if (/^-(path|literalpath)$/i.test(a)) continue
      if (a.startsWith('-') || /^\/[a-z]$/i.test(a)) continue
      const why = riskyDeleteTarget(a, { ...ctx, platform: ctx.platform === 'win32' ? 'win32' : ctx.platform })
      if (why) return why
    }
  }
  return null
}

type ShellCheck = { rule: string; test: (cmd: string, all: string, ctx: GuardContext) => string | null }

const re = (rx: RegExp, reason: string) => (cmd: string): string | null => (rx.test(cmd) ? reason : null)

const SHELL_CHECKS: ShellCheck[] = [
  { rule: 'recursive-delete', test: (cmd, _all, ctx) => recursiveDelete(cmd, ctx) },
  {
    rule: 'admin',
    test: (cmd) =>
      /^(sudo|doas|pkexec|su|runas)(\s|$)/i.test(cmd) || /\bStart-Process\b.*-Verb\s+RunAs\b/i.test(cmd) ? 'It runs as administrator (root).' : null
  },
  {
    rule: 'disk',
    test: (cmd) =>
      /(^|\s|sudo\s+)(mkfs(\.\w+)?|fdisk|sfdisk|cfdisk|gdisk|parted|wipefs|shred|diskpart|blkdiscard)(\s|$)/i.test(cmd) ||
      /\bdd\b[^\n]*\bof=\/dev\//.test(cmd) ||
      />\s*\/dev\/(sd|nvme|hd|vd|mmcblk|disk)/.test(cmd) ||
      /\b(Format-Volume|Clear-Disk|Initialize-Disk)\b/i.test(cmd) ||
      /^format\s+[a-z]:/i.test(cmd)
        ? 'It can format or wipe a disk.'
        : null
  },
  {
    rule: 'power',
    test: (cmd) =>
      /^(sudo\s+)?(shutdown|reboot|poweroff|halt)(\s|$)/i.test(cmd) ||
      /\bsystemctl\s+(poweroff|reboot|halt|suspend|hibernate|kexec|soft-reboot)\b/.test(cmd) ||
      /^(sudo\s+)?init\s+[06]\b/.test(cmd) ||
      /\b(Stop-Computer|Restart-Computer)\b/i.test(cmd)
        ? 'It shuts down or restarts this computer.'
        : null
  },
  {
    rule: 'system-files',
    test: (cmd) => {
      const sys = /^["']?(\/(etc|boot|usr|bin|sbin|lib|lib64|opt|var\/lib)(\/|$)|[a-z]:\\(windows|program files( \(x86\))?)(\\|$))/i
      if (/(>{1,2}|\btee\s+(-a\s+)?)\s*["']?(\/(etc|boot|usr|bin|sbin|lib|lib64)\/|[a-z]:\\(windows|program files)\\)/i.test(cmd)) return 'It writes into a system folder.'
      const w = words(cmd)
      const i = commandStart(w)
      const name = (w[i] ?? '').toLowerCase()
      const args = w.slice(i + 1).filter((a) => !a.startsWith('-'))
      if (['cp', 'mv', 'ln', 'install', 'rsync', 'copy-item', 'move-item'].includes(name) && args.length > 1 && sys.test(args[args.length - 1])) return 'It writes into a system folder.'
      if (['chmod', 'chown', 'chgrp', 'touch', 'mkdir', 'truncate', 'set-content', 'add-content', 'new-item', 'out-file'].includes(name) && args.some((a) => sys.test(a))) return 'It changes a system folder.'
      if (name === 'sed' && w.slice(i + 1).some((a) => /^-[a-z]*i/.test(a)) && args.some((a) => sys.test(a))) return 'It edits a system file.'
      return null
    }
  },
  {
    rule: 'remote-script',
    test: (_cmd, all) =>
      /\b(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n]*\|\s*(sudo\s+)?((ba|z|fi|k|da)?sh|python3?|node|perl|ruby|iex|Invoke-Expression)\b/i.test(all) ||
      /\b(ba|z)?sh\s+(-c\s+)?["']?\$\(\s*(curl|wget)\b/.test(all) ||
      /<\(\s*(curl|wget)\b/.test(all) ||
      /\b(iex|Invoke-Expression)\b\s*\(?\s*(\(|&)?\s*(irm|iwr|Invoke-RestMethod|Invoke-WebRequest|New-Object\s+Net\.WebClient)/i.test(all)
        ? 'It downloads a script and runs it straight away.'
        : null
  },
  {
    rule: 'git-history',
    test: (cmd) => {
      const git = /\bgit(\s+-[cC]\s+\S+|\s+--\S+)*\s+/.source
      if (new RegExp(git + /push\b[^\n]*(\s--force(?!-with-lease|-if-includes)\b|\s-f\b|\s-[a-zA-Z]*f[a-zA-Z]*\b|\s--mirror\b|\s--delete\b|\s\+\S)/.source).test(cmd)) return 'It force-pushes or deletes on the remote, which can lose others’ work.'
      if (new RegExp(git + /reset\b[^\n]*--hard\b/.source).test(cmd)) return 'It throws away uncommitted changes (git reset --hard).'
      if (new RegExp(git + /clean\b[^\n]*\s-[a-zA-Z]*f/.source).test(cmd)) return 'It deletes untracked files (git clean -f).'
      if (new RegExp(git + /branch\b[^\n]*\s(-D\b|--delete\s+--force\b)/.source).test(cmd)) return 'It deletes a branch even if it isn’t merged.'
      if (new RegExp(git + /(checkout|restore)\b[^\n]*\s(--\s+)?\.$/.source).test(cmd)) return 'It throws away uncommitted changes in every file.'
      if (new RegExp(git + /(filter-branch|filter-repo|reflog\s+expire|stash\s+clear|update-ref\s+-d)\b/.source).test(cmd)) return 'It rewrites or deletes git history.'
      return null
    }
  },
  {
    rule: 'packages',
    test: (cmd) =>
      /^(sudo\s+)?(pacman|yay|paru)\s+(-R|--remove)/.test(cmd) ||
      /^(sudo\s+)?(apt|apt-get|aptitude)\s+(-\S+\s+)*(remove|purge|autoremove)\b/.test(cmd) ||
      /^(sudo\s+)?(dnf|yum|zypper)\s+(remove|erase|autoremove)\b/.test(cmd) ||
      /^(sudo\s+)?(snap\s+remove|flatpak\s+(uninstall|remove)|brew\s+(uninstall|remove)|winget\s+uninstall|choco\s+uninstall|scoop\s+uninstall)\b/i.test(cmd) ||
      /^npm\s+(uninstall|rm|remove|un|r)\s+(.*\s)?(-g|--global)\b/.test(cmd)
        ? 'It removes software installed on this computer.'
        : null
  },
  {
    rule: 'wide-permissions',
    test: (cmd) =>
      /\bchmod\s+(-\S+\s+)*(0?777|a\+rwx|o\+w)\b/.test(cmd) ||
      /\b(chmod|chown|chgrp)\s+(-\S*R\S*|--recursive)\b[^\n]*\s(\/|~|\$HOME)(\/)?(\s|$)/.test(cmd) ||
      /\bicacls\b[^\n]*\/grant\s+(\*S-1-1-0|Everyone)/i.test(cmd)
        ? 'It opens up who can read or change files.'
        : null
  },
  {
    rule: 'fork-bomb',
    test: (_cmd, all) =>
      /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(all) || /\bkill\s+(-9|-KILL|-SIGKILL|-s\s+KILL)\s+-1\b/.test(all) || /\bkillall5\b/.test(all)
        ? 'It can freeze the computer or kill every program.'
        : null
  },
  {
    rule: 'sensitive-files',
    test: (cmd, _all, ctx) => {
      if (/(^|[\s"'/~])\.(ssh|gnupg)(\/|\s|$)|\bid_(rsa|ed25519|ecdsa|dsa)\b|\.aws\/credentials\b/.test(cmd)) return 'It reaches into your SSH or GPG keys or cloud credentials.'
      if (/\bcrontab\s+-r\b/.test(cmd)) return 'It deletes all your scheduled jobs (crontab -r).'
      const rc = /(^|[\s"'/~])\.(bashrc|bash_profile|zshrc|zprofile|profile|config\/fish\/config\.fish)\b/
      if (rc.test(cmd) && (/(>{1,2}|\btee\b|\bsed\s+-[a-z]*i|\bmv\b|\bcp\b|\brm\b|\bln\b)/.test(cmd))) return 'It changes a shell start-up file, which runs every time you open a terminal.'
      if (/\.claude\/settings(\.local)?\.json/.test(cmd) && /(>{1,2}|\btee\b|\bsed\s+-[a-z]*i|\bmv\b|\bcp\b|\brm\b|\bjq\b)/.test(cmd)) return 'It changes Claude Code’s own settings (permissions and hooks).'
      void ctx
      return null
    }
  }
]

/** Files whose change should always stop: keys, shell start-up files, Claude Code's own settings. */
function sensitiveFile(abs: string, ctx: GuardContext): string | null {
  const p = pathApi(ctx)
  const h = (x: string): string => p.join(ctx.home, x)
  for (const dir of ['.ssh', '.gnupg', '.aws']) if (inside(abs, h(dir), ctx)) return `It changes ${abs}, where your keys or credentials are kept.`
  const rc = ['.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.profile', p.join('.config', 'fish', 'config.fish')]
  if (rc.some((f) => abs === h(f))) return `It changes ${abs}, which runs every time you open a terminal.`
  if (/[\\/]\.claude[\\/]settings(\.local)?\.json$/i.test(abs)) return `It changes ${abs}, Claude Code’s own permissions and hooks.`
  return null
}

/** Should this tool call stop for you? null = let it through (to the chat's normal permission mode). */
export function checkToolUse(toolName: string, input: Record<string, unknown>, ctx: GuardContext, cfg: GuardConfig): GuardHit | null {
  if (cfg.commandGuard === 'off') return null
  const on = (rule: string): boolean => cfg.guardRules?.[rule] !== false

  if (SHELL_TOOLS.has(toolName) && typeof input.command === 'string') {
    const all = input.command
    if (guardPatterns(cfg.guardAllow ?? '').some((m) => m(all))) return null
    if (guardPatterns(cfg.guardBlock ?? '').some((m) => m(all))) return { rule: 'custom', reason: 'It matches your own list of commands to stop.' }
    for (const cmd of splitCommands(all)) {
      for (const c of SHELL_CHECKS) {
        if (!on(c.rule)) continue
        const why = c.test(cmd, all, ctx)
        if (why) return { rule: c.rule, reason: why }
      }
    }
    return null
  }

  const key = FILE_TOOLS[toolName]
  if (key && typeof input[key] === 'string') {
    const raw = input[key] as string
    if (guardPatterns(cfg.guardAllow ?? '').some((m) => m(raw))) return null
    if (guardPatterns(cfg.guardBlock ?? '').some((m) => m(raw))) return { rule: 'custom', reason: 'It matches your own list of paths to stop.' }
    const abs = resolvePath(raw, ctx)
    if (abs === null) return null
    if (on('sensitive-files')) {
      const why = sensitiveFile(abs, ctx)
      if (why) return { rule: 'sensitive-files', reason: why }
    }
    const sys = /^(\/(etc|boot|usr|bin|sbin|lib|lib64)(\/|$)|[a-z]:\\(windows|program files( \(x86\))?)(\\|$))/i
    if (on('system-files') && sys.test(abs)) return { rule: 'system-files', reason: `It changes ${abs}, a system file.` }
    if (on('outside-folder') && !allowedRoots(ctx).some((r) => inside(abs, r, ctx))) return { rule: 'outside-folder', reason: `It changes ${abs}, outside the chat’s folders.` }
  }
  return null
}

/** The rule's short name, for the approval card's title. */
export function ruleLabel(rule: string): string {
  return rule === 'custom' ? 'On your own list' : (GUARD_RULES.find((r) => r.id === rule)?.label ?? rule)
}
