// Settings search: every setting's name and what it does, by section, so the search box at the top of
// Settings can find one in any section without opening them all. A title is the setting's name exactly
// as its section shows it (the test checks that), so the dialog can scroll to it and flash it.
import { CODEX_FEATURES } from '../../shared/codex'
import { KEY_ACTIONS } from '../../shared/customize'
import type { FeatureKey, FeatureMap } from '../../shared/features'
import { VS_FEATURES } from '../../shared/vscode'

/** Settings' sections, in order: key, name and icon. */
export const SETTINGS_SECTIONS: [string, string, string][] = [
  ['general', 'General', 'settings'],
  ['safety', 'Safety', 'shield'],
  ['appearance', 'Appearance', 'palette'],
  ['keyboard', 'Keyboard', 'keyboard'],
  ['mods', 'Mods', 'puzzle'],
  ['agent', 'Coding agent', 'terminal'],
  ['vscode', 'VS Code', 'code'],
  ['tools', 'Tools & computer', 'monitor'],
  ['skills', 'Skills', 'sparkle'],
  ['plugins', 'Plugins', 'grid'],
  ['connectors', 'Connectors', 'plug'],
  ['memory', 'Memory & data', 'memory'],
  ['obsidian', 'Obsidian', 'file'],
  ['backups', 'Backups', 'upload'],
  ['sync', 'Sync', 'retry'],
  ['usage', 'Usage', 'sliders'],
  ['claude', 'Claude', 'sparkle'],
  ['deepseek', 'DeepSeek', 'terminal'],
  ['opencode', 'OpenCode', 'terminal'],
  ['gemini', 'Gemini CLI', 'terminal'],
  ['codex', 'Codex', 'terminal'],
  ['company', 'Company model', 'key'],
  ['account', 'Account & privacy', 'key'],
  ['about', 'About', 'question']
]

export interface SettingEntry {
  /** the section it's in (a key of Settings' sections) */
  tab: string
  /** its name, as the section shows it */
  title: string
  /** what it does, in a line */
  hint?: string
  /** other words people may search for */
  keywords?: string
  /** only where an admin lets this person use it */
  feature?: FeatureKey
  /** only in the desktop app, or only in the browser version */
  where?: 'desktop' | 'web'
  /** shown to admins only (members see the section without it) */
  admin?: boolean
}

const e = (tab: string, title: string, hint?: string, extra: Omit<SettingEntry, 'tab' | 'title' | 'hint'> = {}): SettingEntry => ({ tab, title, hint, ...extra })

const STATIC: SettingEntry[] = [
  // General
  e('general', 'What should Claude call you?', 'Your name, shown in the sidebar and known to Claude in your chats.', { keywords: 'name profile' }),
  e('general', 'Profile picture', 'Shown next to your name in the sidebar.', { keywords: 'avatar photo image' }),
  e('general', 'Default working folder for new chats', 'The folder a new chat starts in.', { keywords: 'directory cwd path' }),
  e('general', 'Default permission mode', 'Whether Claude asks before it edits files and runs commands.', { keywords: 'ask permissions full access auto plan' }),
  e('general', 'Default model', 'The model new chats start with.', { keywords: 'opus sonnet haiku fable' }),
  e('general', 'Effort', 'How hard Claude thinks in new chats.', { keywords: 'thinking reasoning' }),
  e('general', 'Look and feel', 'Shortcuts to Appearance, Keyboard and Mods.', { keywords: 'theme' }),
  e('general', 'Personal instructions', 'Added to every chat, like custom instructions in the Claude app.', { keywords: 'system prompt custom instructions' }),
  e('general', 'Response styles', 'How Claude writes its replies; pick one per chat.', { keywords: 'style concise formal tone' }),
  e('general', 'Voice typing', 'The mic button writes out what you say. Replies can be read aloud.', { keywords: 'microphone dictation speech to text whisper read aloud', feature: 'voice' }),
  e('general', 'Voice chat', 'Talk with Claude and hear the reply read aloud.', { keywords: 'speech talk tts voice reply speed', feature: 'voiceChat' }),
  e('general', 'Talk with Claude', 'Adds a voice button beside the reply box.', { keywords: 'voice chat conversation hands-free', feature: 'voiceChat' }),
  e('general', 'Interrupt by talking', 'Talk over a reply to stop it.', { keywords: 'voice chat barge in headphones', feature: 'voiceChat' }),
  e('general', 'Notify me when Claude finishes or needs me', 'A desktop notification while you’re in another window.', { keywords: 'notifications alerts', where: 'desktop' }),
  e('general', 'Notifications on this device', 'Alerts on this phone or browser when Claude finishes or needs you.', { keywords: 'push notify alerts', where: 'web' }),
  e('general', 'Install Photon', 'Opens in its own window from your home screen or app list.', { keywords: 'app pwa home screen', where: 'web' }),
  e('general', 'Name new chats automatically', 'After the first reply, a short title is written for the chat.', { keywords: 'titles auto title' }),
  e('general', 'Quick open shortcut', 'Brings Photon to the front with a new chat, from any app.', { keywords: 'global hotkey keyboard' }),
  e('general', 'Updates', 'Whether this desktop app updates itself.', { keywords: 'auto update upgrade version', feature: 'appUpdates', where: 'desktop' }),

  // Safety
  e('safety', 'When Claude tries something risky', 'Stop it, ask first, or only warn.', { keywords: 'command guard block dangerous' }),
  e('safety', 'What counts as risky', 'The commands and file changes the guard looks out for.', { keywords: 'command guard rules rm delete' }),
  e('safety', 'Never stop these', 'Commands and paths the guard always lets through.', { keywords: 'allow list allowlist exceptions' }),
  e('safety', 'Always stop these', 'Your own additions to what the guard stops.', { keywords: 'block list blocklist deny' }),

  // Appearance
  e('appearance', 'Mode', 'Light, dark or follow the system.', { keywords: 'dark mode light mode system theme' }),
  e('appearance', 'Theme', 'The color theme.', { keywords: 'colors palette' }),
  e('appearance', 'Accent color', 'The color of buttons, links and highlights.', { keywords: 'colour highlight' }),
  e('appearance', 'Fonts', 'The fonts for the interface, Claude’s replies and code.', { keywords: 'typeface font family serif sans mono' }),
  e('appearance', 'Sizes', 'Text size, zoom and corners.', { keywords: 'font size zoom scale bigger smaller corners radius' }),
  e('appearance', 'Layout', 'How roomy things are and how wide the chat is.', { keywords: 'density compact width spacing' }),
  e('appearance', 'Frosted glass', 'Translucent menus, dialogs and the reply box.', { keywords: 'blur transparency translucent' }),
  e('appearance', 'Glow', 'A soft wash of the accent color behind new chats.', { keywords: 'background gradient' }),
  e('appearance', 'Animations', 'Messages, menus and dialogs fade and slide in.', { keywords: 'motion reduce transitions' }),
  e('appearance', 'Your messages in bubbles', 'Off shows them as plain text with an accent bar.', { keywords: 'chat bubbles' }),
  e('appearance', 'Colors', 'Change any color of the theme.', { keywords: 'colour background text' }),
  e('appearance', 'Your own CSS', 'Added last, so it wins over themes and mods.', { keywords: 'custom css stylesheet' }),
  e('appearance', 'Share or reset', 'Copy your look, paste someone else’s, or go back to the default.', { keywords: 'export import reset appearance' }),

  // Keyboard and Mods
  e('keyboard', 'Keyboard shortcuts', 'Change the keys for any action.', { keywords: 'hotkeys keybindings keys' }),
  e('mods', 'Mods', 'Folders that change Photon’s look and add commands.', { keywords: 'plugins themes extensions css js' }),

  // Coding agent
  e('agent', 'Harnesses in the menu', 'The harnesses a chat can switch to from its model menu.', { keywords: 'engines deepseek opencode gemini codex company hide' }),

  // VS Code
  e('vscode', 'Archive old chats by themselves', 'Chats nobody used for some days fold away at the bottom of the list.', { keywords: 'vscode auto archive days clean up' }),

  // Tools & computer
  e('tools', 'Use my Chrome browser', 'Claude browses in your real Chrome through the Claude in Chrome extension.', { keywords: 'browser extension web' }),
  e('tools', 'Let Claude use this computer', 'Claude sees your screen and can click, scroll and type.', { keywords: 'computer use screenshots mouse keyboard control' }),
  e('tools', 'Load my Claude Code user settings', 'Your ~/.claude CLAUDE.md, skills, commands, plugins, hooks and MCP servers.', { keywords: 'claude.md hooks' }),
  e('tools', 'Load project settings', 'The working folder’s CLAUDE.md and .claude/ settings.', { keywords: 'claude.md project folder' }),

  // Skills, plugins, connectors
  e('skills', 'Skills', 'Folders of instructions Claude uses when they fit the task.', { keywords: 'skill.md' }),
  e('skills', 'Your own skills', 'Skills only you see and use.', { feature: 'ownExtensions', where: 'web' }),
  e('plugins', 'Installed', 'The plugins you’ve installed.', { keywords: 'plugins' }),
  e('plugins', 'Find plugins', 'From Claude Code’s plugin directory and your marketplaces.', { keywords: 'install plugin directory' }),
  e('plugins', 'Marketplaces', 'Where plugins come from.', { keywords: 'plugin marketplace add' }),
  e('plugins', 'Your own plugins', 'Plugins only you use.', { feature: 'ownExtensions', where: 'web' }),
  e('connectors', 'Popular connectors', 'Ready-made connectors to add in one click.', { keywords: 'mcp servers github notion slack' }),
  e('connectors', 'In Claude Code', 'Servers from Claude Code’s own settings.', { keywords: 'mcp import' }),
  e('connectors', 'Your own connectors', 'Connectors only you use.', { keywords: 'mcp', feature: 'ownExtensions', where: 'web' }),

  // Memory & data
  e('memory', 'Let Claude remember things across chats', 'Claude saves useful facts and sees them in later chats.', { keywords: 'memory remember', feature: 'memory' }),
  e('memory', 'Memory across all chats', 'Edit or delete what Claude remembers.', { keywords: 'memory items forget', feature: 'memory' }),
  e('memory', 'Let Claude search your past chats', 'Claude can look up an earlier conversation and read it.', { keywords: 'chat search history', feature: 'chatSearch' }),
  e('memory', 'Artifacts', 'Web pages, apps, diagrams and documents in a side panel.', { keywords: 'artifact side panel', feature: 'artifacts' }),
  e('memory', 'Export & import', 'Every chat as Markdown in one ZIP, and importing it again.', { keywords: 'download zip markdown backup', feature: 'export' }),

  // Obsidian
  e('obsidian', 'Use your Obsidian vault', 'Claude searches and writes notes in your vault.', { keywords: 'notes knowledge', feature: 'obsidian' }),
  e('obsidian', 'Link a vault', 'Pick the Obsidian vault to use.', { keywords: 'folder notes', feature: 'obsidian' }),
  e('obsidian', 'Claude can search and read your notes', 'Notes, PDFs and Office files in the vault.', { feature: 'obsidian' }),
  e('obsidian', 'Claude can write notes', 'Claude saves a note when you ask it to write something down.', { feature: 'obsidian' }),
  e('obsidian', 'Keep chats as notes', 'Each chat is saved in the vault.', { feature: 'obsidian' }),
  e('obsidian', 'Keep memory as a note', 'What Claude remembers, as a note in the vault.', { feature: 'obsidian' }),
  e('obsidian', 'Photon’s folder in the vault', 'Where Photon keeps its notes in the vault.', { feature: 'obsidian' }),
  e('obsidian', 'Also search knowledge by meaning', 'Find passages that mean the same in other words or languages.', { keywords: 'semantic embeddings rag vector tamil', feature: 'meaningSearch' }),

  // Backups
  e('backups', 'Back up automatically', 'A new backup every day or week while Photon is open.', { keywords: 'automatic schedule' }),
  e('backups', 'Folder', 'Where automatic backups go, like OneDrive, Dropbox or a USB drive.', { keywords: 'backup location' }),
  e('backups', 'How often', 'Every day or every week.', { keywords: 'backup frequency daily weekly' }),
  e('backups', 'Keep', 'How many backups to keep before the oldest are removed.', { keywords: 'backup retention' }),
  e('backups', 'Password', 'Protects your backups.', { keywords: 'backup encryption' }),

  // Sync
  e('sync', 'Server address', 'The Photon server to keep your chats in step with.', { keywords: 'sync url', where: 'desktop' }),
  e('sync', 'Sync key', 'From your Photon server, to connect this app.', { keywords: 'sync connect', where: 'desktop' }),

  // Usage
  e('usage', 'Usage', 'How much of your plan you’ve used.', { keywords: 'limits plan tokens cost quota' }),
  e('usage', 'Where you use Photon', 'Your devices and what each one used.', { keywords: 'devices usage', where: 'web' }),

  // Claude
  e('claude', 'Claude Code', 'The Claude Code version chats run on, with update and rollback.', { keywords: 'version update rollback cli' }),
  e('claude', 'Model for new Claude chats', 'The model Claude chats start with.', { keywords: 'opus sonnet haiku fable default model' }),
  e('claude', 'Effort', 'Higher effort thinks longer and uses your plan’s limits faster.', { keywords: 'reasoning' }),
  e('claude', 'Thinking', 'Off gives quicker, shorter answers.', { keywords: 'extended thinking reasoning' }),
  e('claude', 'Web search', 'Claude searching the web and reading web pages.', { keywords: 'internet browse fetch', feature: 'webSearch' }),
  e('claude', 'Fallback model', 'Used while the chosen model is overloaded.', { keywords: 'backup model overloaded' }),

  // Other harnesses
  e('deepseek', 'New chats use', 'Which harness new chats start on.', { keywords: 'harness engine default' }),
  e('deepseek', 'DeepSeek API key', 'Your key from the DeepSeek platform.', { keywords: 'deepseek key token' }),
  e('deepseek', 'Model for new DeepSeek chats', 'The DeepSeek model new chats start with.', { keywords: 'deepseek model' }),
  e('deepseek', 'Reasoning effort', 'How hard DeepSeek thinks.', { keywords: 'deepseek thinking effort' }),
  e('deepseek', 'How Photon starts dsh', 'Where Photon finds the DeepSeek Harness program.', { keywords: 'dsh path command' }),
  e('opencode', 'New chats use', 'Which harness new chats start on.', { keywords: 'harness engine default' }),
  e('opencode', 'Provider keys', 'Keys for the providers OpenCode uses.', { keywords: 'opencode api key openai openrouter' }),
  e('opencode', 'Model for new OpenCode chats', 'The OpenCode model new chats start with.', { keywords: 'opencode model' }),
  e('opencode', 'How Photon starts OpenCode', 'Where Photon finds the OpenCode program.', { keywords: 'opencode path command' }),
  ...(['gemini', 'codex'] as const).flatMap((t) => {
    const name = t === 'gemini' ? 'Gemini CLI' : 'Codex'
    return [
      e(t, 'Updates', `New versions of ${name}, with one click to update and one to go back.`, { keywords: `${name} version update rollback` }),
      e(t, 'New chats use', 'Which harness new chats start on.', { keywords: `${name} harness engine default` }),
      e(t, `Model for new ${name} chats`, `The ${name} model new chats start with.`, { keywords: `${name} model` }),
      e(t, `How Photon starts ${name}`, `Where Photon finds the ${name} program.`, { keywords: `${name} path command` })
    ]
  }),

  // Company model
  e('company', 'Switch the company model on', 'Shows it in the harness menu for everyone who may use it.', { keywords: 'company server enable', admin: true }),
  e('company', 'Server address', 'Your company’s model server.', { keywords: 'company url endpoint', admin: true }),
  e('company', 'API style', 'OpenAI-compatible or Anthropic.', { keywords: 'company openai anthropic', admin: true }),
  e('company', 'Models', 'The models on your company’s server.', { keywords: 'company model list', admin: true }),
  e('company', 'Name in menus', 'What the company model is called in menus.', { keywords: 'company label', admin: true }),
  e('company', 'Certificate authority (optional)', 'For a server with its own certificate.', { keywords: 'company ca tls ssl https cert', admin: true }),
  e('company', 'Your API key', 'The key your company gave you.', { keywords: 'company key token', feature: 'companyEngine' }),
  e('company', 'Model for new chats on it', 'The company model new chats start with.', { keywords: 'company model default', feature: 'companyEngine' }),

  // Account & privacy
  e('account', 'Claude account', 'Your email, plan and sign-in; sign out.', { keywords: 'email plan subscription sign out log out login' }),
  e('account', 'Subscription token', 'A token from claude setup-token that signs you in.', { keywords: 'oauth setup-token sign in' }),
  e('account', 'Console API key', 'Bill chats and designs to an Anthropic Console key instead of your subscription.', { keywords: 'api key billing anthropic console' }),
  e('account', 'Chats and designs use', 'Your subscription or your Console key.', { keywords: 'billing api key subscription' }),
  e('account', 'This machine only', 'Chats, settings and MCP config are stored encrypted on this computer.', { keywords: 'privacy encryption keychain machine id' }),

  // About
  e('about', 'About', 'Photon’s version, where its data and log are kept.', { keywords: 'version electron log app data folder' })
]

/** Every setting, with the per-feature switches and keyboard shortcuts that come from lists. */
export const SETTINGS_INDEX: SettingEntry[] = [
  ...STATIC,
  ...CODEX_FEATURES.map((f) => e('agent', f.label, f.hint, { keywords: 'codex coding', feature: f.key as FeatureKey })),
  ...VS_FEATURES.map((f) => e('vscode', f.label, f.hint, { keywords: 'vscode extension', feature: f.key as FeatureKey })),
  ...KEY_ACTIONS.map((a) => e('keyboard', a.label, 'Shortcut'))
]

/** What this person can see: their sections, what their admin lets them use, desktop or browser. */
export interface SearchScope {
  tabs: string[]
  features?: Partial<FeatureMap>
  web: boolean
  admin: boolean
}

export function visibleSettings(index: SettingEntry[], scope: SearchScope): SettingEntry[] {
  const tabs = new Set(scope.tabs)
  return index.filter(
    (s) =>
      tabs.has(s.tab) &&
      (!s.feature || scope.features?.[s.feature] !== false) &&
      (!s.where || (s.where === 'web') === scope.web) &&
      (!s.admin || scope.admin)
  )
}

/** lower case, no accents, curly apostrophes made straight, so “dont” and “don’t” both find it */
export function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘]/g, "'")
    .toLowerCase()
}

function words(query: string): string[] {
  return fold(query)
    .split(/[\s,]+/)
    .map((w) => w.trim())
    .filter(Boolean)
}

/** How well one word fits: the name first, then other words for it, then what it does, then its section. */
function wordScore(word: string, title: string, keywords: string, hint: string, section: string): number {
  const startsWord = (text: string): boolean => text.startsWith(word) || text.includes(' ' + word) || text.includes('-' + word)
  if (title.startsWith(word)) return 100
  if (startsWord(title)) return 80
  if (title.includes(word)) return 60
  if (startsWord(keywords)) return 50
  if (startsWord(section)) return 40
  if (keywords.includes(word)) return 35
  if (startsWord(hint)) return 30
  if (hint.includes(word)) return 15
  if (section.includes(word)) return 10
  return 0
}

export interface SettingHit {
  entry: SettingEntry
  score: number
}

export interface SectionHits {
  tab: string
  label: string
  /** the section's own name matched */
  sectionMatch: boolean
  hits: SettingHit[]
}

/**
 * Settings that match every word of the query, by section, best first. A section whose name matches
 * shows up even with no setting that does, so “appearance” opens Appearance.
 */
export function searchSettings(query: string, entries: SettingEntry[], sections: [string, string][]): SectionHits[] {
  const q = words(query)
  if (!q.length) return []
  const labelOf = new Map(sections.map(([k, l]) => [k, l]))
  const order = new Map(sections.map(([k], i) => [k, i]))
  const byTab = new Map<string, SectionHits>()
  const group = (tab: string): SectionHits => {
    let g = byTab.get(tab)
    if (!g) byTab.set(tab, (g = { tab, label: labelOf.get(tab) ?? tab, sectionMatch: false, hits: [] }))
    return g
  }
  for (const [tab, label] of sections) {
    const l = fold(label)
    if (q.every((w) => l.includes(w))) group(tab).sectionMatch = true
  }
  for (const entry of entries) {
    if (!labelOf.has(entry.tab)) continue
    const title = fold(entry.title)
    const keywords = fold(entry.keywords ?? '')
    const hint = fold(entry.hint ?? '')
    const section = fold(labelOf.get(entry.tab) ?? '')
    let score = 0
    for (const w of q) {
      const s = wordScore(w, title, keywords, hint, section)
      if (!s) {
        score = 0
        break
      }
      score += s
    }
    // a match only on the section's name is the section, not each setting in it
    if (score && q.every((w) => wordScore(w, title, keywords, hint, '') === 0)) continue
    if (score) group(entry.tab).hits.push({ entry, score: title === q.join(' ') ? score + 50 : score })
  }
  // a section named exactly what was typed comes first; any other match on a section's name is worth a good name match
  const whole = q.join(' ')
  const best = (g: SectionHits): number =>
    Math.max(g.sectionMatch ? (fold(g.label) === whole ? 1000 : 90 * q.length) : 0, ...g.hits.map((h) => h.score))
  const groups = [...byTab.values()]
  for (const g of groups) g.hits.sort((a, b) => b.score - a.score)
  return groups.sort((a, b) => best(b) - best(a) || (order.get(a.tab) ?? 0) - (order.get(b.tab) ?? 0))
}
