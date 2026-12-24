import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppSettings, AuthStatus, LockStatus, MemoryItem, ModInfo } from '../../../shared/types'
import { api } from '../api'
import { AppearancePanel, KeyboardPanel, ModsPanel } from './Customize'
import { Icon } from './Icon'
import { Avatar, pickAvatar } from './Avatar'
import { BackupsPanel } from './Backups'
import { SyncPanel } from './SyncPanel'
import { ConnectorsPanel, ServerConnectors } from './ConnectorsPanel'
import { PluginsPanel } from './PluginsPanel'
import { SkillsPanel } from './SkillsPanel'
import { OwnConnectors, OwnPlugins, OwnSkills, useOwnExtensions } from './OwnExtensions'
import { MemoryList } from './Memory'
import { ObsidianPanel } from './ObsidianPanel'
import { billsConsoleKey } from '../../../shared/billing'
import { ConsoleKeySettings, OAuthTokenSettings, SignOut } from './Billing'
import { ShortcutField, StylesEditor, UsagePanel, VoiceChatSettings, VoiceSettings } from './SettingsExtras'
import { useFeatures } from '../web/useFeatures'
import { DeepSeekPanel } from './DeepSeekSettings'
import { OpenCodePanel } from './OpenCodeSettings'
import { CliEnginePanel } from './CliEngineSettings'
import { ClaudePanel } from './ClaudeSettings'
import { CompanyPanel } from './CompanySettings'
import { SafetyPanel } from './SafetyPanel'
import { CodingAgentPanel } from './CodingAgentPanel'
import { VscodePanel } from './VscodePanel'
import { claudeModelMenu } from '../../../shared/models'
import { PHONE, useMedia } from '../useMedia'
import { canManage, useWebUser } from '../web/useWebUser'
import { DeviceSettings } from '../web/DeviceSettings'
import { DeviceUsage } from '../web/DeviceUsage'
import { AppUpdateSettings } from './AppUpdateSettings'
import { SETTINGS_INDEX, SETTINGS_SECTIONS, fold, searchSettings, visibleSettings, type SettingEntry } from '../settingsIndex'
import { SettingsResults, SettingsSearchBox, findSetting, showSetting } from './SettingsSearch'

/** Browser version, for members and guests: sections about the server's setup are the admin's. */
const MEMBER_TABS = new Set(['general', 'claude', 'appearance', 'keyboard', 'agent', 'vscode', 'skills', 'plugins', 'connectors', 'company', 'memory', 'usage', 'account', 'about'])
const GUEST_TABS = new Set(['general', 'claude', 'appearance', 'keyboard', 'agent', 'vscode', 'account', 'about'])
/** sections that hold (some of) each person's own settings in the browser version */
const PERSONAL_TABS = new Set(['general', 'claude', 'appearance', 'keyboard', 'agent', 'vscode', 'skills', 'plugins', 'connectors', 'company', 'memory'])

const TABS = SETTINGS_SECTIONS

export function SettingsDialog(props: {
  tab: string
  settings: AppSettings
  auth: AuthStatus
  onTab: (t: string) => void
  onChange: (p: Partial<AppSettings>) => Promise<void>
  onClose: () => void
  onLogout: () => Promise<void>
  /** DeepSeek-only: open the setup screen to sign in to Claude too */
  onSignInClaude: () => void
  /** the Console key was saved or removed: read the sign-in status again */
  onAuthChanged: () => Promise<void>
  globalMemory: MemoryItem[]
  onGlobalMemory: (items: MemoryItem[]) => void
  onExportAll: () => void
  onImport: () => void
  mods: ModInfo[]
  onReloadMods: () => Promise<void>
}) {
  const s = props.settings
  const consoleKey = billsConsoleKey(props.auth, s)
  const [lock, setLock] = useState<LockStatus | null>(null)
  const [models, setModels] = useState(() => claudeModelMenu([]))
  useEffect(() => {
    void api.listModels().then((m) => setModels(claudeModelMenu(m)))
  }, [])
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api.appInfo>> | null>(null)
  const [prompt, setPrompt] = useState(s.appendSystemPrompt)
  const [userName, setUserName] = useState(s.userName ?? '')
  const [pictureError, setPictureError] = useState('')
  // the name is saved when you leave the field, or when Settings closes while you're typing
  const saveName = (value: string): void => {
    if (value.trim() !== (s.userName ?? '')) void props.onChange({ userName: value.trim() })
  }
  const pendingName = useRef<string | null>(null)
  const onChangeSetting = useRef(props.onChange)
  onChangeSetting.current = props.onChange
  useEffect(
    () => () => {
      if (pendingName.current !== null) void onChangeSetting.current({ userName: pendingName.current.trim() })
    },
    []
  )

  useEffect(() => {
    void api.lockStatus().then(setLock)
    void api.appInfo().then(setInfo)
  }, [])

  // phones: a list of sections first, then one section full screen (like a phone's own Settings app).
  // Opening straight to a section (from a link or the palette) skips the list.
  const phone = useMedia(PHONE)
  const [listView, setListView] = useState(props.tab === 'general')

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props])

  // search: every section's settings by name and what they do; Ctrl/⌘+F goes to the box while Settings is open
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLElement>(null)
  const [found, setFound] = useState<{ tab: string; title: string; n: number } | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (phone) setListView(true)
        requestAnimationFrame(() => {
          searchRef.current?.focus()
          searchRef.current?.select()
        })
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [phone])

  const webUser = useWebUser()
  const admin = canManage(webUser)
  const can = useFeatures()
  const own = useOwnExtensions()
  // Sync is the desktop app's: the browser version is the server it syncs with
  const tabs = (admin ? TABS : TABS.filter(([k]) => (webUser?.role === 'guest' ? GUEST_TABS : MEMBER_TABS).has(k))).filter(([k]) => k !== 'sync' || !api.isWeb)
  const tabLabel = TABS.find(([k]) => k === props.tab)?.[1] ?? 'Settings'
  const searching = query.trim() !== ''
  const results = useMemo(
    () =>
      searchSettings(
        query,
        visibleSettings(SETTINGS_INDEX, { tabs: tabs.map(([k]) => k), features: can, web: api.isWeb, admin }),
        tabs.map(([k, l]) => [k, l])
      ),
    // the sections change only with the account, so compare them by name
    [query, tabs.map(([k]) => k).join(), can, admin]
  )
  const icons = useMemo(() => new Map(TABS.map(([k, , i]) => [k, i])), [])
  const openResult = (tab: string, entry?: SettingEntry): void => {
    props.onTab(tab)
    setQuery('')
    setListView(false)
    setFound(entry ? { tab, title: entry.title, n: Date.now() } : null)
    if (!entry) requestAnimationFrame(() => bodyRef.current?.scrollTo({ top: 0 }))
  }
  const pickFirst = (): void => {
    const g = results[0]
    if (!g) return
    // the section itself when that's what was typed (or nothing in it matches), else its best setting
    const wholeSection = g.sectionMatch && fold(g.label) === fold(query.trim())
    openResult(g.tab, wholeSection ? undefined : g.hits[0]?.entry)
  }
  const focusResults = (): void => {
    const root = phone ? document.querySelector('.settings-modal .modal-nav') : bodyRef.current
    root?.querySelector<HTMLButtonElement>('.settings-hit')?.focus()
  }
  // once the chosen section is open, find the setting on it (some sections fill in a moment later)
  useEffect(() => {
    if (!found || found.tab !== props.tab) return
    let tries = 0
    let timer = 0
    const look = (): void => {
      const el = bodyRef.current && findSetting(bodyRef.current, found.title)
      if (el) {
        showSetting(el)
        setFound(null)
      } else if (++tries < 20) timer = window.setTimeout(look, 100)
      else setFound(null)
    }
    timer = window.setTimeout(look, 30)
    return () => clearTimeout(timer)
  }, [found, props.tab])
  const searchResults = <SettingsResults query={query} groups={results} icons={icons} onOpen={openResult} />
  // a section this account can't see (e.g. opened from a link): show the first one it can
  const { onTab } = props
  useEffect(() => {
    if (webUser && !tabs.some(([k]) => k === props.tab)) onTab(tabs[0][0])
  }, [webUser, tabs, props.tab, onTab])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={'modal settings-modal' + (phone ? (listView ? ' show-list' : ' show-detail') : '')} role="dialog" aria-label="Settings">
        <nav className="modal-nav">
          <div className="modal-nav-head">
            <div className="modal-heading">Settings</div>
            {phone && (
              <button className="icon-btn sheet-close" onClick={props.onClose} aria-label="Close">
                <Icon name="x" size={18} />
              </button>
            )}
          </div>
          <SettingsSearchBox ref={searchRef} value={query} onChange={setQuery} onPickFirst={pickFirst} onDown={focusResults} />
          {searching && phone && searchResults}
          {(searching ? (phone ? [] : tabs.filter(([k]) => results.some((g) => g.tab === k))) : tabs).map(([k, label, icon]) => (
            <button
              key={k}
              className={'nav-item' + (props.tab === k && !phone && !searching ? ' active' : '')}
              onClick={() => {
                props.onTab(k)
                setListView(false)
                setQuery('')
              }}
              data-tab={k}
            >
              <Icon name={icon} size={phone ? 18 : 15} />
              <span className="nav-label">{label}</span>
              {phone && <Icon name="chevron" size={16} className="nav-chev" />}
            </button>
          ))}
        </nav>
        <section className="modal-body" ref={bodyRef}>
          {phone && (
            <div className="sheet-bar">
              <button className="sheet-back" onClick={() => setListView(true)} aria-label="Back to Settings">
                <Icon name="chevronLeft" size={20} />
                Settings
              </button>
              <span className="sheet-title">{tabLabel}</span>
              <button className="icon-btn sheet-close" onClick={props.onClose} aria-label="Close">
                <Icon name="x" size={18} />
              </button>
            </div>
          )}
          <button className="icon-btn close" onClick={props.onClose} aria-label="Close">
            ✕
          </button>
          {searching && !phone && searchResults}
          {!searching && !admin && webUser && (
            <div className="notice web-role-note">
              You’re signed in as {webUser.role === 'guest' ? 'a guest' : 'a member'}. Your name, picture, default model, appearance, shortcuts
              {webUser.role === 'guest' ? '' : own ? ', memory, and the skills, plugins and connectors you add yourself' : ' and memory'} are your own. Everything else is shared by everyone on
              this Photon, so only an admin can change it.
            </div>
          )}

          {/* members and guests change only their own settings; the rest is read-only (the server refuses changes anyway) */}
          <fieldset className="settings-fieldset" disabled={!admin && !PERSONAL_TABS.has(props.tab)} hidden={searching && !phone}>
          {props.tab === 'general' && (
            <>
              <h2>General</h2>
              <div className="field">
                <label>What should Claude call you?</label>
                <input
                  className="input"
                  name="userName"
                  placeholder={props.auth.email?.split('@')[0] ?? 'Your name'}
                  value={userName}
                  onChange={(e) => {
                    setUserName(e.target.value)
                    pendingName.current = e.target.value
                  }}
                  onBlur={(e) => {
                    pendingName.current = null
                    saveName(e.target.value)
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
                <p className="muted small">Shown at the bottom of the sidebar, and Claude knows it in your chats.</p>
              </div>
              <div className="field">
                <label>Profile picture</label>
                <div className="row gap profile-picture">
                  <Avatar name={userName.trim() || props.auth.email?.split('@')[0] || 'You'} image={s.userAvatar} size={44} />
                  <button
                    className="btn"
                    name="choosePicture"
                    onClick={() => {
                      setPictureError('')
                      pickAvatar().then(
                        (img) => img && void props.onChange({ userAvatar: img }),
                        (e) => setPictureError(e instanceof Error ? e.message : String(e))
                      )
                    }}
                  >
                    {s.userAvatar ? 'Change picture…' : 'Choose picture…'}
                  </button>
                  {s.userAvatar && (
                    <button className="btn ghost" name="removePicture" onClick={() => void props.onChange({ userAvatar: '' })}>
                      Remove
                    </button>
                  )}
                </div>
                {pictureError ? <div className="notice error small">{pictureError}</div> : <p className="muted small">Shown next to your name in the sidebar. It stays on this computer.</p>}
              </div>
              <fieldset className="settings-fieldset" disabled={!admin}>
              <div className="field">
                <label>Default working folder for new chats</label>
                <div className="row gap">
                  <input className="input grow mono" value={s.defaultCwd} readOnly />
                  <button
                    className="btn"
                    onClick={async () => {
                      const p = await api.pickFolder('Default working folder')
                      if (p) await props.onChange({ defaultCwd: p })
                    }}
                  >
                    Change
                  </button>
                </div>
              </div>
              </fieldset>
              <div className="field">
                <label>Default permission mode</label>
                <select
                  className="select"
                  value={s.defaultPermissionMode}
                  onChange={(e) => void props.onChange({ defaultPermissionMode: e.target.value as AppSettings['defaultPermissionMode'] })}
                >
                  <option value="default">Ask permissions</option>
                  <option value="acceptEdits">Auto-accept edits</option>
                  <option value="plan">Plan mode</option>
                  <option value="auto">Auto (a classifier approves actions)</option>
                  <option value="bypassPermissions">Full access (no prompts)</option>
                </select>
                <p className="muted small">
                  {s.commandGuard === 'off'
                    ? 'The command guard is off, so Full access really means no questions at all. '
                    : 'Risky commands still stop for you in every mode, Full access included. '}
                  <button type="button" className="link-btn" onClick={() => props.onTab('safety')}>
                    Safety settings
                  </button>
                </p>
              </div>
              <div className="field">
                <label>Default model</label>
                <select className="select" value={s.defaultModel} onChange={(e) => void props.onChange({ defaultModel: e.target.value })}>
                  {models.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.value ? m.displayName : 'Claude Code default'}
                    </option>
                  ))}
                  {s.defaultModel && !models.some((m) => m.value === s.defaultModel) && <option value={s.defaultModel}>{s.defaultModel}</option>}
                </select>
              </div>
              <div className="field">
                <label>Effort</label>
                <select className="select" value={s.effort} onChange={(e) => void props.onChange({ effort: e.target.value as AppSettings['effort'] })}>
                  <option value="">Model default</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="xhigh">Extra high</option>
                  <option value="max">Max</option>
                </select>
                <p className="muted small">
                  Thinking, web search, a fallback model and Claude Code’s version are in{' '}
                  <button type="button" className="link-btn" onClick={() => props.onTab('claude')}>
                    Settings → Claude
                  </button>
                  .
                </p>
              </div>
              <fieldset className="settings-fieldset" disabled={!admin}>
              <div className="field">
                <label>Look and feel</label>
                <p className="muted small">Themes, colors, fonts, sizes and your own CSS are in Appearance; shortcuts in Keyboard; and Mods can change anything else.</p>
                <div className="row gap">
                  <button className="btn" onClick={() => props.onTab('appearance')}>
                    <Icon name="palette" size={15} /> Appearance
                  </button>
                  <button className="btn ghost" onClick={() => props.onTab('keyboard')}>
                    <Icon name="keyboard" size={15} /> Keyboard
                  </button>
                  <button className="btn ghost" onClick={() => props.onTab('mods')}>
                    <Icon name="puzzle" size={15} /> Mods
                  </button>
                </div>
              </div>
              <div className="field">
                <label>Personal instructions</label>
                <p className="muted small">Added to every chat, like custom instructions in the Claude app.</p>
                <textarea
                  className="input"
                  rows={4}
                  value={prompt}
                  placeholder="e.g. Keep answers concise and show code in C where it makes sense."
                  onChange={(e) => setPrompt(e.target.value)}
                  onBlur={() => prompt !== s.appendSystemPrompt && void props.onChange({ appendSystemPrompt: prompt })}
                />
              </div>
              <StylesEditor settings={s} onChange={props.onChange} />
              {can.voice && <VoiceSettings settings={s} onChange={props.onChange} admin={admin} />}
              {can.voice && can.voiceChat && <VoiceChatSettings settings={s} onChange={props.onChange} admin={admin} />}
              {api.isWeb ? (
                <DeviceSettings />
              ) : (
                <label className="toggle">
                  <input type="checkbox" checked={s.notifications} onChange={(e) => void props.onChange({ notifications: e.target.checked })} />
                  <span>
                    <b>Notify me when Claude finishes or needs me</b>
                    <span className="muted small">A desktop notification while you’re in another window. Click it to jump to the chat.</span>
                  </span>
                </label>
              )}
              <label className="toggle">
                <input type="checkbox" checked={s.autoTitles} onChange={(e) => void props.onChange({ autoTitles: e.target.checked })} />
                <span>
                  <b>Name new chats automatically</b>
                  <span className="muted small">After the first reply, a short title is written for the chat (one small Haiku request on your plan).</span>
                </span>
              </label>
              <ShortcutField settings={s} onChange={props.onChange} />
              </fieldset>
              {/* the desktop app's own updates: each person's own choice on their computer */}
              {can.appUpdates && <AppUpdateSettings />}
            </>
          )}

          {props.tab === 'agent' && <CodingAgentPanel settings={s} onChange={props.onChange} />}
          {props.tab === 'vscode' && <VscodePanel settings={s} onChange={props.onChange} />}
          {props.tab === 'safety' && <SafetyPanel settings={s} onChange={props.onChange} />}
          {props.tab === 'appearance' && <AppearancePanel settings={s} onChange={props.onChange} />}
          {props.tab === 'keyboard' && <KeyboardPanel settings={s} onChange={props.onChange} />}
          {props.tab === 'mods' && <ModsPanel settings={s} onChange={props.onChange} mods={props.mods} onReload={props.onReloadMods} />}

          {props.tab === 'usage' && (
            <>
              <h2>Usage</h2>
              <UsagePanel consoleKey={consoleKey} />
              {api.isWeb && <DeviceUsage />}
            </>
          )}

          {props.tab === 'tools' && (
            <>
              <h2>Tools, browser & computer</h2>
              <label className="toggle">
                <input type="checkbox" checked={s.chromeIntegration} onChange={(e) => void props.onChange({ chromeIntegration: e.target.checked })} />
                <span>
                  <b>Use my Chrome browser</b>
                  <span className="muted small">
                    Lets Claude browse in your real Chrome with your sign-ins, through the Claude in Chrome extension (install it from the Chrome Web Store
                    and sign in with the same account).
                  </span>
                </span>
              </label>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={s.computerUse}
                  onChange={(e) => {
                    if (
                      e.target.checked &&
                      !confirm(
                        'Computer use lets Claude take screenshots of your screen and control your mouse and keyboard. Each action asks for permission unless the chat is in Full access mode. Turn it on?'
                      )
                    )
                      return
                    void props.onChange({ computerUse: e.target.checked })
                  }}
                />
                <span>
                  <b>Let Claude use this computer</b>
                  <span className="muted small">
                    Like computer use in the Claude app: Claude sees your primary screen and can click, scroll and type in any app. Built into Photon,
                    no extra install{info?.platform === 'linux' ? ' (Linux needs xdotool and an X11 session)' : ''}. Claude can't operate the Photon
                    window itself, so it can't approve its own permission prompts. Screenshots count toward your plan's usage.
                  </span>
                </span>
              </label>
              <label className="toggle">
                <input type="checkbox" checked={s.loadUserSettings} onChange={(e) => void props.onChange({ loadUserSettings: e.target.checked })} />
                <span>
                  <b>Load my Claude Code user settings</b>
                  <span className="muted small">
                    Your <code>~/.claude</code> CLAUDE.md, skills, slash commands, plugins, hooks and MCP servers.
                  </span>
                </span>
              </label>
              <label className="toggle">
                <input type="checkbox" checked={s.loadProjectSettings} onChange={(e) => void props.onChange({ loadProjectSettings: e.target.checked })} />
                <span>
                  <b>Load project settings</b>
                  <span className="muted small">
                    The working folder's <code>CLAUDE.md</code> and <code>.claude/</code> skills, commands and settings.
                  </span>
                </span>
              </label>
              <p className="muted small">
                Connectors (MCP servers), skills and plugins have their own pages. Changes apply to each chat the next time you send a message.
              </p>
            </>
          )}

          {props.tab === 'memory' && (
            <>
              <h2>Memory & data</h2>
              <fieldset className="settings-fieldset" disabled={!admin}>
              <label className="toggle">
                <input type="checkbox" checked={s.memory} onChange={(e) => void props.onChange({ memory: e.target.checked })} />
                <span>
                  <b>Let Claude remember things across chats</b>
                  <span className="muted small">
                    Claude saves useful facts, like your preferences or a project’s decisions, and sees them in later chats. Memory in a project stays in that
                    project. You can edit or delete anything below or on a project’s page. Stored encrypted on this machine.
                  </span>
                </span>
              </label>
              </fieldset>
              <div className="field">
                <label>
                  Memory across all chats{' '}
                  <span className="muted small">
                    {props.globalMemory.length} item{props.globalMemory.length === 1 ? '' : 's'}
                  </span>
                </label>
                <MemoryList
                  items={props.globalMemory}
                  projectId={null}
                  enabled={s.memory}
                  onEnable={() => void props.onChange({ memory: true })}
                  onChange={(items) => props.onGlobalMemory(items)}
                />
              </div>
              <fieldset className="settings-fieldset" disabled={!admin}>
              <label className="toggle">
                <input type="checkbox" checked={s.chatSearch} onChange={(e) => void props.onChange({ chatSearch: e.target.checked })} />
                <span>
                  <b>Let Claude search your past chats</b>
                  <span className="muted small">
                    When you mention an earlier conversation, Claude can look it up and read it. In a project it searches that project’s chats.
                    Everything stays on this machine.
                  </span>
                </span>
              </label>
              <label className="toggle">
                <input type="checkbox" checked={s.artifacts} onChange={(e) => void props.onChange({ artifacts: e.target.checked })} />
                <span>
                  <b>Artifacts</b>
                  <span className="muted small">Claude can make web pages, apps, diagrams and documents that open in a side panel, with version history.</span>
                </span>
              </label>
              <div className="field">
                <label>Export & import</label>
                <p className="muted small">
                  Export every chat as Markdown, with artifacts, project knowledge files, instructions and memory, in one ZIP. Include the backup to
                  import it again here or on another computer, since Photon’s own data only opens on this machine.
                </p>
                <div className="row gap">
                  <button className="btn" onClick={props.onExportAll}>
                    Export all chats…
                  </button>
                  <button className="btn ghost" onClick={props.onImport}>
                    Import an export or backup…
                  </button>
                </div>
                <p className="muted small">
                  Single chats and projects can be exported from their ⋯ menus too (Ctrl+Shift+E). For password-protected and automatic backups, see Backups.
                </p>
              </div>
              </fieldset>
            </>
          )}

          {props.tab === 'skills' && (
            <>
              <SkillsPanel settings={s} onChange={props.onChange} readOnly={!admin} />
              {own && <OwnSkills />}
            </>
          )}
          {props.tab === 'plugins' && (
            <>
              <PluginsPanel settings={admin ? s : undefined} readOnly={!admin} />
              {own && <OwnPlugins />}
            </>
          )}
          {props.tab === 'connectors' && (
            <>
              {admin ? <ConnectorsPanel settings={s} onChange={props.onChange} /> : <ServerConnectors settings={s} />}
              {own && <OwnConnectors />}
            </>
          )}
          {props.tab === 'obsidian' && <ObsidianPanel settings={s} onChange={props.onChange} />}
          {props.tab === 'backups' && <BackupsPanel settings={s} onChange={props.onChange} onRestore={props.onImport} />}
          {props.tab === 'sync' && !api.isWeb && <SyncPanel />}

          {props.tab === 'claude' && <ClaudePanel settings={s} onChange={props.onChange} />}
          {props.tab === 'deepseek' && <DeepSeekPanel settings={s} auth={props.auth} onChange={props.onChange} onAuthChanged={props.onAuthChanged} />}
          {props.tab === 'opencode' && <OpenCodePanel settings={s} onChange={props.onChange} onAuthChanged={props.onAuthChanged} />}
          {(props.tab === 'gemini' || props.tab === 'codex') && (
            <CliEnginePanel key={props.tab} engine={props.tab} settings={s} onChange={props.onChange} onAuthChanged={props.onAuthChanged} />
          )}
          {props.tab === 'company' && <CompanyPanel settings={s} onChange={props.onChange} admin={admin} />}
          {props.tab === 'account' && (
            <>
              <h2>Account & privacy</h2>
              <div className="field">
                <label>Claude account</label>
                <div className="kv">
                  <span>Email</span>
                  <span>{props.auth.email ?? '—'}</span>
                  <span>Plan</span>
                  <span>{props.auth.subscriptionType ?? 'Claude subscription'}</span>
                  <span>Sign-in</span>
                  <span>{signInLabel(props.auth, s)}</span>
                </div>
                {props.auth.usingApiKeyEnv && (
                  <p className="notice">
                    API-key or cloud-provider variables (like ANTHROPIC_API_KEY) are set in your environment. Photon ignores them so{' '}
                    {consoleKey ? 'only your subscription and LOCALCLAUDE_API_KEY are used.' : 'only your subscription is used.'}
                  </p>
                )}
                {!props.auth.loggedIn && (props.auth.deepseekKey || s.signInMethod === 'opencode') ? (
                  <>
                    <p className="muted small">
                      You’re using {s.signInMethod === 'opencode' ? 'OpenCode' : 'DeepSeek Harness'} only. Sign in to Claude to switch chats to Claude Code too.
                    </p>
                    <div className="row gap">
                      <button className="btn primary" onClick={props.onSignInClaude}>
                        Sign in to Claude…
                      </button>
                      {(s.signInMethod === 'deepseek' || s.signInMethod === 'opencode') && (
                        <button className="btn danger" onClick={() => void props.onLogout()}>
                          Sign out
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <SignOut auth={props.auth} onLogout={() => void props.onLogout()} />
                )}
              </div>
              {!props.auth.apiKeyOnly && (
                <OAuthTokenSettings
                  auth={props.auth}
                  onSave={async (t) => {
                    const r = await api.saveOAuthToken(t)
                    if (r.ok) await props.onAuthChanged()
                    return r
                  }}
                  onRemove={async () => {
                    await api.removeOAuthToken()
                    await props.onAuthChanged()
                  }}
                />
              )}
              <ConsoleKeySettings
                auth={props.auth}
                settings={s}
                onChange={(p) => void props.onChange(p)}
                onSaveKey={async (key) => {
                  const r = await api.saveConsoleKey(key)
                  if (r.ok) await props.onAuthChanged()
                  return r
                }}
                onRemoveKey={async () => {
                  await api.removeConsoleKey()
                  await props.onAuthChanged()
                }}
              />
              <div className="field">
                <label>This machine only</label>
                <p className="muted small">
                  Chats, settings and MCP config are stored encrypted on this PC with a key derived from this machine's ID
                  {lock?.encryptionBackend && lock.encryptionBackend !== 'none' ? ` plus your OS keychain (${lock.encryptionBackend})` : ''}. Copying the
                  data folder to another computer won't open. Nothing syncs to claude.ai, so your account on other devices can't see these chats.
                </p>
                <div className="kv">
                  <span>Machine</span>
                  <span className="mono">{lock?.machineIdShort}</span>
                  <span>Keychain</span>
                  <span>{lock?.encryptionBackend}</span>
                </div>
                {lock?.encryptionBackend === 'basic_text' && (
                  <p className="notice">
                    No desktop keyring was found, so only the machine-bound layer is active. Install gnome-keyring or KWallet for the extra layer.
                  </p>
                )}
              </div>
            </>
          )}

          {props.tab === 'about' && (
            <>
              <h2>About</h2>
              <div className="kv">
                <span>Photon</span>
                <span>{info?.version}</span>
                <span>Platform</span>
                <span>
                  {info?.platform} {info?.arch}
                </span>
                <span>Electron</span>
                <span>{info?.electron}</span>
                <span>Claude Code binary</span>
                <span className="mono small">{info?.claudeBinary ?? 'not found'}</span>
                <span>App data</span>
                <span className="mono small">
                  <a href="#" onClick={(e) => (e.preventDefault(), info && void api.openPath(info.userData))}>
                    {info?.userData}
                  </a>
                </span>
                <span>Log</span>
                <span className="mono small">
                  <a href="#" title="Show the log file (what happened, not what you wrote)" onClick={(e) => (e.preventDefault(), void api.revealLog())}>
                    {info?.logFile}
                  </a>
                </span>
              </div>
              <p className="muted small">
                Personal app built on the Claude Agent SDK, for your own use with your own Claude subscription.
              </p>
            </>
          )}
          </fieldset>
        </section>
      </div>
    </div>
  )
}

/** How you're signed in, in words. */
function signInLabel(auth: AuthStatus, s: AppSettings): string {
  if (!auth.loggedIn && s.signInMethod === 'opencode') return 'OpenCode only (not signed in to Claude)'
  if (!auth.loggedIn && auth.deepseekKey) return 'DeepSeek Harness only (not signed in to Claude)'
  if (auth.apiKeyOnly) return 'Console API key only'
  if (auth.usingOAuthTokenEnv) return 'Subscription token (CLAUDE_CODE_OAUTH_TOKEN)'
  if (auth.oauthTokenSaved) return 'Subscription token (saved in Photon)'
  if (auth.authMethod === 'claude.ai') return 'Claude subscription (browser sign-in)'
  return auth.authMethod ?? '—'
}
