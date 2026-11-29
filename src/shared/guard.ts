// The command guard: a check LocalClaude runs before every tool call in Claude Code chats, whatever
// the chat's permission mode, so risky commands still stop for you in "Full access" too.
// Settings → Safety picks what it does ("Ask me", "Block", or "Off: full control") and which checks run.

/** ask = LocalClaude asks you first, block = Claude is told no, off = nothing is checked (full control) */
export type GuardMode = 'ask' | 'block' | 'off'

export interface GuardRuleInfo {
  id: string
  label: string
  /** what it catches, in a few words, with an example */
  hint: string
}

/** Every check the guard knows, in the order Settings → Safety lists them. All are on unless you switch one off. */
export const GUARD_RULES: GuardRuleInfo[] = [
  { id: 'recursive-delete', label: 'Deleting folders outside the chat’s folder', hint: 'rm -rf ~/…, rm -rf /, Remove-Item -Recurse C:\\…, or deleting the chat’s folder itself' },
  { id: 'outside-folder', label: 'Editing files outside the chat’s folders', hint: 'Write or Edit on a file that isn’t in the chat’s folder, its added folders or the temp folder' },
  { id: 'sensitive-files', label: 'Touching keys, shell start-up files and Claude’s own settings', hint: '~/.ssh, ~/.gnupg, ~/.bashrc, ~/.zshrc, ~/.claude/settings.json, crontab -r' },
  { id: 'admin', label: 'Running as administrator', hint: 'sudo, doas, pkexec, su, Start-Process -Verb RunAs' },
  { id: 'disk', label: 'Formatting or wiping disks', hint: 'mkfs, dd of=/dev/…, fdisk, parted, wipefs, shred, diskpart, Format-Volume' },
  { id: 'power', label: 'Shutting down or restarting the computer', hint: 'shutdown, reboot, poweroff, systemctl reboot, Stop-Computer' },
  { id: 'system-files', label: 'Changing system folders', hint: 'writing into /etc, /boot, /usr, /bin, C:\\Windows, C:\\Program Files' },
  { id: 'remote-script', label: 'Running a script straight from the internet', hint: 'curl … | sh, wget … | bash, irm … | iex' },
  { id: 'git-history', label: 'Rewriting or throwing away git work', hint: 'git push --force, git reset --hard, git clean -f, git branch -D' },
  { id: 'packages', label: 'Removing system packages', hint: 'pacman -R, apt remove/purge, dnf remove, winget uninstall' },
  { id: 'wide-permissions', label: 'Opening up file permissions', hint: 'chmod -R 777, chmod 777 on a folder, chown -R on a system folder' },
  { id: 'fork-bomb', label: 'Fork bombs and killing every process', hint: ':(){ :|:& };:, kill -9 -1' }
]

/** Your own lists are one entry per line: plain text matches anywhere in the command, /…/ is a regular expression. */
export function guardPatterns(text: string): ((cmd: string) => boolean)[] {
  const out: ((cmd: string) => boolean)[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const re = /^\/(.+)\/([a-z]*)$/.exec(line)
    if (re) {
      try {
        const rx = new RegExp(re[1], re[2].replace(/[gy]/g, ''))
        out.push((cmd) => rx.test(cmd))
        continue
      } catch {
        // not a valid expression: match it as plain text
      }
    }
    const lower = line.toLowerCase()
    out.push((cmd) => cmd.toLowerCase().includes(lower))
  }
  return out
}

/** The entries in your own list that aren't valid regular expressions (shown under the field). */
export function badGuardPatterns(text: string): string[] {
  const bad: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const re = /^\/(.+)\/([a-z]*)$/.exec(raw.trim())
    if (!re) continue
    try {
      new RegExp(re[1], re[2])
    } catch {
      bad.push(raw.trim())
    }
  }
  return bad
}
