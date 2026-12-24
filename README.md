# Photon

[![CI](https://github.com/partham20/localclaude/actions/workflows/ci.yml/badge.svg)](https://github.com/partham20/localclaude/actions/workflows/ci.yml)

Photon (formerly LocalClaude) is a personal desktop app for Claude on **Windows, macOS and Linux**, powered by **Claude Code** through the official Claude Agent SDK, running on **your Claude subscription** (Pro / Max), a subscription token, or a Console API key if you'd rather pay as you go.

Everything runs and is stored **on this machine only**. Chats, settings and MCP config are encrypted with a key bound to this computer's machine ID, so copying the data folder to another PC won't open it, and nothing syncs to claude.ai.

## What it can do

| Feature | Notes |
|---|---|
| Chat with streaming replies | Markdown, tables, code with copy button, collapsible thinking |
| Message actions | Copy a message or reply, edit a message and send it again, retry the last reply (you choose whether to undo file changes first). The replies a retry or edit replaces are kept: switch between them with **‹ 1 / 2 ›** under your message (new messages continue from the latest) |
| Type while Claude works | Send your next message while Claude is still replying: it waits above the reply box (with × to take it back) and goes as soon as the reply finishes. **Stop** puts waiting messages back in the box |
| Temporary chat | In a new, empty chat, the eye button makes it temporary: it doesn't show in your chats, doesn't use or change memory, chat search or Obsidian notes, and is deleted (with Claude Code's transcript of it) when you leave it |
| Voice typing | The mic button under the reply box: talk, click again, and what you said is written into the box for you to check before sending. By default Whisper turns speech into text on your own computer (the server, in the browser version). The admin can also add a Gemini or Groq API key so people can pick one of those (better with mixed languages; the recording then goes to Google or Groq, and Whisper takes over if the free limit runs out). Or point Photon at your own Whisper server, like large-v3 on a computer with an NVIDIA card ([tools/whisper-server](tools/whisper-server) sets one up on Windows); the recording goes to that computer only. The Whisper model downloads once from Hugging Face the first time anyone uses the mic (Base is about 80 MB; pick Tiny or Small in **Settings → General → Voice typing**). Recordings can be up to 2 minutes |
| Read aloud | The speaker button under each reply reads it out with your device's own voices (code blocks are skipped); click again to stop |
| Voice chat | A hands-free spoken conversation, like the Claude app's voice mode. Switch it on in **Settings → General → Voice chat**, then press the waveform button beside an empty reply box: talk, pause, and your words are written out (the same way as voice typing) and sent; the reply is read aloud a sentence at a time as it arrives. Talk over it to interrupt (best with headphones), tap the orb to stop it or to send without waiting, mute the mic or end with the buttons or Esc. On a phone it fills the screen. Replies are read by your device's own voice (default, instant and free), by Photon's voice (Supertonic, a natural English voice run on your computer or server, downloaded once, a few hundred MB), by Gemini (many languages, using the Gemini key the admin added for voice typing; each reply's text then goes to Google), or by your own speech server (natural English and Tamil voices, Kokoro and Indic Parler, on a computer with an NVIDIA card; [tools/speech-server](tools/speech-server) sets one up on Windows, and the text goes to that computer only). The voice you pick also reads a reply when you press its Read aloud button. Pick the voice, speed and how long a pause ends your turn in the same place. An admin can turn voice chat, Gemini's voice and the speech server on or off per role, person or device in **Admin → Features** |
| Research mode | The telescope button under the reply box: Claude plans sub-questions, runs many web searches, reads the best pages in full and ends with a report with numbered citations and a Sources list, saved as a Markdown artifact. Stays on in that chat until you click it again |
| Scheduled tasks | **Scheduled** in the sidebar: a prompt Claude runs by itself once, every hour, every day, on weekdays or on days you pick, in your time zone, each run in a new chat (in a folder or project you choose, optionally in research mode) with the usual "finished" notification. **Run now**, switch off, edit or delete any time. Photon has to be running; a run missed by more than 12 hours is skipped |
| Search | The sidebar search covers chat titles and the text inside messages; **Ctrl+F** finds words in the open chat. Claude can also look up and read your earlier chats when you mention them |
| Images | Images you attach show as thumbnails in the chat, and so do screenshots tools return (computer use, image files Claude reads). Click for full size, copy or save; editing or retrying a message sends its images again |
| Claude Code-style transcript | `● Update(file)` tool rows with `⎿` summaries, numbered diffs for every edit, Normal/Verbose view (Ctrl+O), animated working status |
| Checkpoints & rewind | Hover a message → Rewind (or Esc Esc): restore the code, the conversation, or both to before that message |
| Artifacts | Claude makes web pages, React apps, SVG, Mermaid diagrams, documents and code in a side panel with Preview/Code, version history, copy, download and open in your browser. When a preview hits an error, **Fix with Claude** sends it to Claude. The Artifacts page lists every artifact from every chat. Stored encrypted with the chat; previews run in a sandboxed frame (React/Mermaid load their libraries from public CDNs) |
| Design | Like Claude Design: on the Design page, pick a prototype, slide deck, wireframe, one-pager or anything else, describe it (add screenshots for reference), and Claude designs it on a board beside the chat. Every screen, slide or board is a frame, in rows by section; drag a box to select frames (Shift+click adds, Ctrl+A selects all), pan with the wheel, Space+drag or the hand tool, zoom with Ctrl+wheel or a pinch. A frame builds up live while Claude writes it; for three or more, Claude writes a design system first and then all the screens at the same time, one subagent each. Open a frame to use it (at its own size, or desktop, tablet and mobile), step through them or **Present**, and switch between versions. Turn on **Comment** and click any part of a frame to tell Claude what to change there. Export a frame as PNG (at 2×), PDF or HTML, or every frame as one PDF (a deck, a page per slide). **Match a codebase's style** has Claude read a folder's colors, fonts and components first; **Build it in code** starts a chat in your project's folder that builds the design there. A design leaves out your MCP servers, Chrome and computer use, so it starts quickly |
| DeepSeek Harness | A second harness: chats can run on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) with DeepSeek models instead of Claude Code, in the same chat window with the same tool cards and permission prompts. Switch any chat from its model menu or with Ctrl+K → *Switch harness*, even mid-conversation (the earlier messages go along). See [DeepSeek Harness](#deepseek-harness) |
| OpenCode | A third harness: chats can run on [OpenCode](https://github.com/anomalyco/opencode), the open-source coding agent, with 75+ providers (OpenAI, Gemini, OpenRouter, Groq, xAI, Mistral, DeepSeek, Bedrock, Azure, GitHub Copilot…), local models, or OpenCode Zen's free models with no account. Downloaded on first use. See [OpenCode](#opencode) |
| Gemini CLI and Codex | Two more harnesses: chats can run on Google's [Gemini CLI](https://github.com/google-gemini/gemini-cli) (Gemini models, with a Gemini API key or Vertex AI) or OpenAI's [Codex](https://github.com/openai/codex) (with your ChatGPT plan or an OpenAI API key). Photon installs the version it was tested with and tells you when a newer one is out. See [Gemini CLI and Codex](#gemini-cli-and-codex) |
| Coding agent extras | Codex-style extras, each on or off in **Settings → Coding agent** (an admin can switch one off for you): several tries at once in separate worktrees, commit, push and open a pull request from a chat, a review button, an OS sandbox for Claude's commands, AGENTS.md, follow-ups Claude schedules itself, and comments on your running app. The same page picks which harnesses show in the model menu |
| Projects | Group chats with shared instructions, knowledge, memory and a working folder. Knowledge files can be PDFs, Word, PowerPoint and Excel files, notes, code or data; when there's too much to send with every message Claude searches it instead. Link a folder (like part of your Obsidian vault) and it stays in sync. The project page shows how much of Claude's context it uses and shows its artifacts in a row of cards and its chats grouped by what needs you (Waiting on you, Working, Idle). Each project has its own icon and colour |
| Obsidian | Link your vault (found automatically) and it becomes Photon's knowledge store: Claude searches and reads your notes in any chat, saves notes when you ask, and your chats (with images) and memory are kept as notes. One switch in Settings → Obsidian turns it all off without unlinking. Optional search by meaning (off by default) adds a small multilingual model so searches also find passages that say the same thing in other words or languages |
| Files changed | A side panel lists every file Claude edited in the chat with its diffs, open it (or in VS Code), and undo the changes |
| Terminal | **Ctrl+`** (⌘` on a Mac) opens a terminal under the chat, in the chat's folder: your own shell (PowerShell on Windows), with tabs for more. Hiding the panel keeps the shells running and their output; a tab's ✕ stops it. In the browser version it's a shell on the server, so only admins get it (each sees only their own), and opening one goes in the audit log |
| Tasks, git and worktrees | Claude's task list shows above the reply box while it works. The header shows the folder's git branch and uncommitted changes; a new chat can work in its own git worktree on a new branch |
| Memory | Claude remembers useful facts across chats, per project or globally, and you can view, edit or delete them (project page, Settings → Memory & data). Encrypted like everything else |
| Pinning & sidebar | Drag the sidebar's edge to resize it. Chats are grouped by folder and project like Claude Code (with "+" to start a chat there), or by date; groups collapse. Pin chats and projects; chats with artifacts show a file icon. Select several chats (Ctrl/Shift+click) to pin, move, export or delete them, or drag chats onto a project |
| Export & import | Export a chat as Markdown, or selected chats / a project / everything as a ZIP of Markdown chats, images, artifacts, knowledge files, instructions, memory and a context summary. Import an export back, here or on another computer (Ctrl+Shift+E to export) |
| Sync with your server | The desktop app and your own Photon server (the browser version) keep the same chats: they copy both ways every few minutes and shortly after each reply, deletes follow, and a chat changed on both sides keeps both versions. See [Sync the desktop app with your server](#sync-the-desktop-app-with-your-server) |
| Backups | Password-protected backups of everything, by hand or automatically every day or week to a folder you choose (keeping the latest few). They open on any computer with your password |
| Computer use | Optional: Claude sees your screen and uses the mouse and keyboard, like computer use in the Claude app (see below) |
| Remote Control | Keep working from your phone: the phone button in the top bar (or typing `/remote-control`) starts Claude Code's Remote Control for the chat's folder. Use it from the Code tab of the Claude mobile app or claude.ai/code; Photon shows the link and a QR code, and asks Claude Code's questions (turning it on, trusting the folder) in the app |
| Search in Settings | The box at the top of Settings finds any setting by its name or what it does, in every section you can see (Ctrl/⌘+F jumps to it). Pick one, or press Enter for the best match, and its section opens with that setting scrolled into view and highlighted |
| Context meter | Ring in the composer shows how full the context window is, with a per-category breakdown |
| Full Claude Code toolset | Read/edit/create files, run shell commands, search the web, fetch pages, subagents, to-do lists |
| Permission prompts | Allow once / Always allow / Deny with a note, like the Claude app |
| 4 permission modes | Ask permissions · Auto-accept edits · Plan mode (approve the plan card) · Full access |
| Command guard | Risky commands (deleting outside the chat's folder, sudo, wiping disks, force-push, `curl … \| sh`…) stop and ask you, even in Full access. Settings → Safety: Ask me, Block, or Off for full control (see below) |
| Claude's questions | AskUserQuestion shows as clickable option cards |
| Working folders | Pick a folder per chat, add extra folders anytime |
| Attachments | Images (paste, drag-drop, 📎) go to Claude; other files are attached as `@path` mentions |
| Slash commands & skills | Type `/` for your commands and skills (from `~/.claude` and the project's `.claude/`) |
| Skills | Settings → Skills lists your skills, the default folder's and plugins'. Switch any off for Photon chats, write or edit one, or add one from a folder or a `.zip` / `.skill` file |
| Plugins | Settings → Plugins: browse Claude Code's plugin directory and any marketplace you add (GitHub repo, git URL or folder), install, switch on and off, update and uninstall, all through Claude Code's own `claude plugin` commands |
| Your own skills, plugins and connectors | Browser version: members see and use the server's skills, plugins and connectors (read-only). With **Admin → Features → Adding own skills, plugins and connectors** on (off by default), each person also adds their own, which only they see and only their own chats use; tokens stay encrypted per person, and local-command connectors and plugins need Separate Linux users. See [self-hosting](docs/self-hosting.md#your-own-skills-plugins-and-connectors) |
| Connectors | Settings → Connectors: popular connectors (Notion, Linear, Sentry, Atlassian, GitHub, Context7 and more) in one click, **Sign in** in the browser for servers that use OAuth (tokens kept encrypted and refreshed), and copy servers Claude Code already has |
| Browser | Toggle "Use my Chrome browser" (Claude in Chrome extension), or add the Playwright connector |
| MCP panel | Click "MCP n/m" in the status line for live server status, on/off switches and reconnect |
| MCP servers | Add, edit, test and switch off servers in Settings → Connectors (or edit them as JSON); your `~/.claude.json` servers load too |
| Chat history | Searchable sidebar, rename, delete, resume any chat later |
| Model & effort | Opus / Sonnet / Haiku (or whatever your plan lists), effort level |
| Usage | Status line shows your plan's 5-hour window usage and reset time; Settings → Usage shows every limit (labelled as subscription usage while chats bill a Console key) |
| Response styles | Concise, Explanatory, Formal and more, per chat or as the default, plus your own |
| Notifications & titles | A notification when Claude finishes or needs you while the app is in the background; new chats get a short AI-written title |
| Quick access | A global shortcut (Ctrl+Alt+Space by default) brings Photon forward with a new chat; the window remembers its size and place; right-click menus for copy, paste, spelling and links |
| Personal instructions | Settings → General: what Claude should call you (also shown in the sidebar), and instructions added to every chat |
| One sign-in | The installed desktop app opens on your Photon account's sign-in (chat.quarks.stream), the same one the website, the phone app and the VS Code extension use, and then shows the same app, with chats on the server. No other first-run choices (see [The desktop app](#the-desktop-app)) |
| Make it yours | **Settings → Appearance:** light/dark/system, 9 themes, any accent, every single color, interface/reply/code fonts (or any installed font), zoom, reply size, chat width, density, corners, frosted glass, glow, animations, message style and your own CSS; copy your look to another computer. **Settings → Keyboard:** rebind every shortcut. See [MODS.md](MODS.md) |
| Command palette | **Ctrl+K**: every action, settings page, theme and chat in one search, plus commands mods add |
| Mods | Folders of CSS, themes and scripts in your mods folder, switched on in **Settings → Mods**. Scripts can add commands, shortcuts, sidebar buttons and status items, react to chats, and change settings. The example mod shows how; [MODS.md](MODS.md) is the guide |

## Requirements

- **Node.js 22+** and npm (only to build it)
- A **Claude Pro or Max** subscription (or a Console API key)
- Windows 10/11 x64, macOS 12+ (Apple silicon or Intel), or a Linux desktop (glibc, x64). The Mac build isn't notarized: open it the first time with right-click → **Open**

Claude Code itself is bundled; `npm install` downloads the right native binary for your OS.

## The desktop app

Installed, Photon opens straight on the sign-in of your Photon account at **https://chat.quarks.stream**: the server's own page, exactly as the website, the phone app and the VS Code extension show it (username and password, then your authenticator code or a passkey). After that the window is the same app as the website, your chats are kept on the server and show up on every device, and you stay signed in until you sign out. There's nothing else to choose on first launch: no Claude sign-in, token or API key on the computer.

- Closing the window hides Photon to the system tray (the menu bar on a Mac); click the icon to bring it back, or choose **Quit** from its menu.
- Links to other sites open in your browser; the window only ever shows your server.
- If the server can't be reached, the window says so and opens by itself once it's back.
- Your own server instead: put `{"server": "https://chat.example.com"}` in `account.json` in Photon's data folder (`%APPDATA%\LocalClaude` on Windows, `~/.config/LocalClaude` on Linux), or set `LOCALCLAUDE_ACCOUNT_URL`.
- The server lists the computer as **Photon app on Windows** (or Linux) in your devices.

The self-contained app described below (Claude Code running on your computer, with your own sign-in) is still there for development and testing: start it with `--local` or `LOCALCLAUDE_LOCAL=1`.

## Run it

```bash
npm install
LOCALCLAUDE_LOCAL=1 npm run dev
```

`npm run dev` without `LOCALCLAUDE_LOCAL=1` opens the account sign-in instead. In the local app, a setup screen asks how to sign in on first launch:

- **Claude subscription** (recommended): a browser opens to the Claude sign-in page; approve it (if the page shows a code, paste it into the app). If you already use `claude` in a terminal, you're already signed in; the login is shared, so choose *check again*.
- **Auth token**: paste a token from `claude setup-token` (details below). Good for a computer that can't open a browser.
- **Console API key**: paste a key from the Anthropic Console. Everything then bills that key; no subscription needed (Remote Control and plan usage need one, so they're off).

Tokens and keys are kept in Photon's encrypted store (AES-256 with a machine-bound key, plus Electron safeStorage: Windows DPAPI, the macOS Keychain, or the Linux Secret Service), never sent back to the window, and left out of exports and backups. Then pick a theme and an accent; everything else is in Settings → Appearance.

## Sign in with a subscription token instead

If you'd rather not sign in through the browser on a machine (or it can't open one), you can give Photon a long-lived token for your Claude Pro or Max subscription. Photon passes `CLAUDE_CODE_OAUTH_TOKEN` through to every Claude Code process it starts, so when it's set the app skips the sign-in screen and uses your subscription, the same as a normal sign-in.

**1. Get a token.** On any machine where Claude Code is installed and you're logged in, run:

```bash
claude setup-token
```

It opens the browser once to confirm, then prints a token that starts with `sk-ant-oat01-`. Copy it. It's a password for your subscription: don't share it, commit it, or paste it into chats.

**2. Give it to Photon.** The easy way: choose **Auth token** on the setup screen (or Settings → Account & privacy → Subscription token) and paste it. It's stored encrypted and **Sign out** removes it.

Or set it as an environment variable on the machine that runs Photon (it wins over a pasted token):

**Windows** (Command Prompt or PowerShell):

```bat
setx CLAUDE_CODE_OAUTH_TOKEN "sk-ant-oat01-..."
```

Then quit Photon completely and start it again. `setx` only affects programs started after it runs, so an open Photon (or the terminal you ran it in) won't see the token until it's restarted. To remove it later: `reg delete HKCU\Environment /v CLAUDE_CODE_OAUTH_TOKEN /f`, then restart the app.

**Linux:** add this line to `~/.bashrc` (or `~/.zshrc` if you use zsh):

```bash
export CLAUDE_CODE_OAUTH_TOKEN="sk-ant-oat01-..."
```

Then run `source ~/.bashrc` (or open a new terminal) and start Photon from that terminal. Apps started from your desktop's menu or dock don't read `~/.bashrc`; to use one of those, put the same line in `~/.profile` too and log out and back in. To remove the token, delete the line(s) and do the same.

**macOS:** same as Linux, using `~/.zshrc` (the default shell).

**How you'll know it worked:** the app opens straight to a new chat, and **Settings → Account & privacy** shows *Sign-in: Subscription token (CLAUDE_CODE_OAUTH_TOKEN)*. The sidebar and Settings have no **Sign out** while the token is set, because signing out can't remove an environment variable; remove the variable and restart instead.

**Good to know:**

- The token is for **your own personal use** with your own subscription. Don't give it to other people or build it into a copy you share.
- One token can work on several of your own devices. Creating **one token per device** is better, though: if a laptop is lost or you stop using it, you can revoke just that one (in your Claude account settings) without signing out everywhere else.
- Usage counts against your plan's limits exactly like a normal sign-in. A Console API key you've added in Settings still takes over chats and designs if you chose that, as described below.

## Portable versions (no install)

Each release also has builds you can run without installing anything:

| File | How to run it |
|---|---|
| `Photon-<version>-win-x64-portable.zip` | Windows 10/11 x64. Right-click → **Extract All**, open the folder, run `Photon.exe`. Keep the whole folder together; move it anywhere, including a USB drive |
| `Photon-<version>-linux-x64-portable.tar.gz` | Any x64 Linux desktop (glibc). `tar xzf Photon-*-linux-x64-portable.tar.gz`, then run `./localclaude` inside the folder. Needs no FUSE, unlike the AppImage |
| `Photon-<version>.AppImage` | Also portable: `chmod +x` it and run it. Needs `libfuse2` (`sudo apt install libfuse2t64` on Ubuntu 24.04) |

Notes:

- **Your chats aren't in the portable folder.** They're kept in the normal app-data folder (`%APPDATA%\LocalClaude` on Windows, `~/.config/LocalClaude` on Linux), shared with the installed version, and encrypted to this computer. Copying the portable folder to another PC gives you the app, not your chats; use a backup or export to move those.
- **Windows SmartScreen** may warn because the builds aren't code-signed: choose **More info → Run anyway**.
- **Linux, if the tar.gz or AppImage closes straight away with a message about `chrome-sandbox`** (common on Ubuntu 24.04 and later, which restricts the sandbox Chromium uses), run this once in the extracted folder: `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.
- Sign in as usual, or set a [subscription token](#sign-in-with-a-subscription-token-instead) first.

To build them yourself (on the OS you're targeting): `npm run dist:portable:win` or `npm run dist:portable:linux`. They land in `release/`.

## Self-host it (use it from any browser)

Server mode runs Photon on a machine you own, such as an always-on Linux box, and serves it to a browser
over HTTPS. You can then chat from a guest PC without signing in to Claude there. It has its own sign-in
(password plus an authenticator code), runs in Docker, and is published through a Cloudflare Tunnel, so no
ports are opened. Setup takes about ten minutes: see **[docs/self-hosting.md](docs/self-hosting.md)**.

```sh
cp .env.example .env   # add LOCALCLAUDE_SECRET and your tunnel token
docker compose up -d --build
```

### Sync the desktop app with your server

Every chat is kept on your server and shows up everywhere you use Photon: the website, the phone app, VS Code and the
desktop app. A chat started on one shows up on the others within seconds, and a reply Claude is writing shows up as it
streams in.

1. In the desktop app, open **Settings → Sync**, type your server's address and choose **Sign in with your browser**.
2. Your browser opens the server. Sign in there if you aren't already, type your authenticator code and choose **Allow**.

That's it: the chats already on this computer are uploaded once, and from then on both sides stay the same. The desktop
app listens to the server, so a change there (on the website, your phone or VS Code) reaches it within a second or two,
and it sends a chat Claude is replying in on this computer every few seconds while the reply streams in. If the server
can't be reached it catches up every few minutes. You can still make a key by hand instead: **Account** →
**Desktop app sync** on the server, then **Use a sync key instead** in Settings → Sync.

Only your own chats sync (not ones shared with you, not temporary ones), with their messages, artifacts and images.
Each side keeps them encrypted as before; they travel between the two over HTTPS with the key, which only reaches
your chats and only for syncing. A chat's folder, extra folders and permission mode stay as each side has them: a
chat from the desktop runs in the server's default folder there, and asks before Claude acts unless your own default
mode says otherwise. When a chat's messages came from the other side, Claude gets the earlier messages as context
with your next one (as with imported chats); rewind starts again from there. A chat both sides changed at once keeps
both versions. Revoke a key on the Account page and **Disconnect** in Settings → Sync to stop.

#### Browser sign-in for apps (`/connect`)

The desktop app, the VS Code extension and the command line sign in the same way, with no key to copy (OAuth-style,
with PKCE):

1. The app opens `GET /connect?client=desktop|vscode|cli&redirect_uri=…&state=…&code_challenge=…&code_challenge_method=S256&name=…`
   in the browser. `redirect_uri` may be `http://127.0.0.1:<port>/…` or `http://localhost:<port>/…` (an app on the same
   computer), `vscode://`, `vscode-insiders://`, `vscodium://`, `cursor://`, `windsurf://`, `https://vscode.dev`,
   `https://insiders.vscode.dev`, `https://*.github.dev`, or the server's own address. Anything else is refused.
2. The person signs in if needed, sees which app on which device is asking, types their authenticator code and chooses
   **Allow** (or **Deny**). The browser goes back to `redirect_uri?code=…&state=…` (or `?error=access_denied&state=…`).
   The code works once, for 5 minutes.
3. The app trades it: `POST /connect/token` with `{"code": "…", "code_verifier": "…"}` → `{"key", "kind", "user", "name"}`.
   `client=desktop` gets a sync key (`lcs_…`), the others an app key (`lca_…`). Keys are listed and revoked on the
   Account page like the ones made there.

The desktop app also listens on `GET /sync/v1/events` (with its sync key): a server-sent event `changed` with the ids
of the chats that changed, at most every 1.5 seconds.

## Build an installer

Build on the OS you're targeting:

```bash
# Windows → release/Photon-Setup-<version>.exe and the portable .zip
npm run dist:win

# Linux → release/Photon-<version>.AppImage, the .deb and the portable .tar.gz
npm run dist:linux
```

The installer is about 250 MB because it carries the native Claude Code binary.

Pushing a version tag (`git tag v1.2.3 && git push origin v1.2.3`) builds all of them, portable versions included, on GitHub and puts them, with the source code, in a draft release for that tag. Pull requests that change the packaging also build the portable versions; download them from the run's **Artifacts** on the Actions tab. Or skip the tag: on the Actions tab, **Release → Run workflow** builds a branch or commit and makes the release for the version in its `package.json`, creating the tag for you (tick **publish** to publish it straight away instead of leaving a draft).

## Computer use

Turn it on in **Settings → Tools & computer → Let Claude use this computer**. Claude then gets a `computer` tool that works like computer use in the Claude app: it takes screenshots of your primary display and can click, drag, scroll, type and press keys in any app.

- **Built in, no extra install.** Screenshots come from Electron; input goes through Windows' own `SendInput` API (via a small PowerShell helper) or `xdotool` on Linux (X11 only; Wayland isn't supported).
- **Permission prompts apply.** In "Ask permissions" mode every action asks first. Choose "Always allow" only if you're comfortable with that.
- **Claude can't operate Photon itself.** Clicks on the Photon window and keystrokes while it's focused are refused, so Claude can't approve its own permission prompts. Minimize Photon or move it to another monitor while Claude works.
- **Primary display only.** Each screenshot is scaled to fit 1280×800 and costs about the same as any image you attach.

Anthropic's built-in computer use in the Claude Code CLI is macOS-only, and **Cowork** is a feature of the Claude desktop app with no SDK access, so neither can be used here directly. This tool is Photon's own implementation of the same idea.

## Command guard (Settings → Safety)

Photon checks every command and file change Claude Code is about to make, in every permission mode, and stops the risky ones. It runs as a Claude Code `PreToolUse` hook, so Full access doesn't skip it.

- **Ask me** (the default): a risky call shows an amber card with the reason. *Allow once*, *Allow for this chat* (that kind of command won't ask again in this chat), or *Deny* with a note for Claude. Claude Code doesn't ask a second time about a call you allowed here. No answer within about 10 minutes counts as no.
- **Block**: risky calls never run; Claude is told why and asks you to do it yourself.
- **Off (full control)**: nothing is checked. With Full access, Claude can do anything on this machine without asking, as before.

What it catches, each switchable on its own: recursive deletes outside the chat's folders (or of the folder itself, your home or `/`), edits to files outside the chat's folders, SSH/GPG keys and shell start-up files and Claude Code's own `settings.json`, `sudo`/`doas`/`su`, disk tools (`mkfs`, `dd of=/dev/…`, `wipefs`, `diskpart`…), shutdown and reboot, writes into system folders, `curl … | sh`-style scripts, `git push --force`/`reset --hard`/`clean -f`, removing system packages, `chmod 777`, and fork bombs. Two lists of your own sit under them: commands or paths that never stop, and ones that always stop (plain text, or `/regex/`). Everyday work (`rm -rf node_modules`, `npm install`, `git push --force-with-lease`, writing in the chat's folder or the temp folder) goes straight through.

It covers Claude Code chats. DeepSeek Harness and OpenCode chats use their own sandboxes (see below), and Remote Control sessions are Claude Code's own.

## How "subscription only" is enforced

Photon removes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL` and the Bedrock/Vertex/Foundry switches from the environment of every Claude Code process it starts. It keeps `CLAUDE_CODE_OAUTH_TOKEN`, since that's a subscription token ([above](#sign-in-with-a-subscription-token-instead)). Requests go through your Claude.ai login or that token, with one exception: if you add a Console API key (below), chats and designs bill that key instead.

Each chat's status line shows what Claude Code itself reports it is using (its `apiKeySource`). On the subscription, as expected, it shows nothing. With the Console key it shows "API key". If the report disagrees with what the app expects (an API key when chats should use the subscription, or the subscription when they should use the key), it shows a ⚠ warning there instead.

### Optional: use a Console API key for chats

Add a Console API key in **Settings → Account & privacy → Console API key** to bill chat and design sessions to it. Titles, usage checks, sign-in and remote control stay on your subscription, so you still need to be signed in. `ANTHROPIC_API_KEY` is still ignored.

The app checks the key with Anthropic before saving it (listing models, which costs nothing; a rejected key isn't saved, and if Anthropic can't be reached it's saved anyway). It's kept in the same encrypted, machine-bound store as your chats, is never sent back to the window or written to the log, and isn't included in exports or backups. **Remove saved key** deletes it.

You can also set `LOCALCLAUDE_API_KEY` when you start the app. It wins over a saved key while it's set:

```bash
LOCALCLAUDE_API_KEY=sk-ant-... npm run dev
```

While a key is in use, the sidebar shows "API key" instead of your plan, Settings → Account says what uses which, and Settings → Usage labels your plan's limits as subscription usage (API spend isn't shown in the app; check the Console). Settings → Account → "Chats and designs use" switches chats and designs back to your subscription without removing the key, and back again. Chats restart on the new source: idle ones straight away, busy ones when their turn ends. Without a key, only the field to add one appears.

Never commit the key. Check the Console after a small test message to confirm which balance was charged.

Anthropic currently lets the Agent SDK use your subscription's normal usage limits for personal projects like this. They announced, then paused, a plan to move SDK usage to a separate monthly credit; if that returns, this app would draw from that credit instead. Don't distribute builds for other people to sign in with; that needs Anthropic's approval.

## DeepSeek Harness

Photon can run a chat on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`), DeepSeek's open-source coding agent, instead of Claude Code. You can use it with no Claude account at all (pick **DeepSeek Harness** on the setup screen), or next to your subscription and switch per chat.

1. **Get dsh.** In **Settings → DeepSeek**, click **Install DeepSeek Harness**: it goes into Photon's own folder (about 1 GB; it needs `npm` from Node.js to download). Or install it yourself with `npm i -g @deepseek-ai/dsh`. Photon finds its own copy, then npm's global folder, then a `dsh` command on your PATH, or you can give the command in Settings.
2. **Add your DeepSeek API key** (from [platform.deepseek.com](https://platform.deepseek.com/api_keys)) on the setup screen or in Settings → DeepSeek. It's kept in the encrypted vault like the Console key and passed to dsh as `DEEPSEEK_API_KEY`. A `DEEPSEEK_API_KEY` in your environment wins over the saved one.
3. **Pick where new chats go**: *New chats use* in Settings → DeepSeek, or Ctrl+K → *Switch harness: new chats use…*. Each chat's model menu has a **Harness** section to switch that chat.

How it works: each open DeepSeek chat starts `dsh --profile acp` and talks to it over the [Agent Client Protocol](https://agentclientprotocol.com). dsh needs Node 24.9+, which Electron already ships, so when Photon can find dsh's files it runs dsh on its own runtime and you don't need a newer Node. dsh's sessions are resumed when the chat reopens.

- **Billing:** DeepSeek chats bill your DeepSeek account, never your Claude plan.
- **Models and reasoning:** the model menu lists dsh's own models (V4 Flash, V4 Pro…) and its reasoning levels (Off, Low, High, Max).
- **Permissions:** dsh runs tools in its own sandbox. *Ask permissions*, *Auto-accept edits* and *Auto* keep writes inside the chat's folder and ask before stepping outside it; *Plan mode* is read-only; *Full access* lifts the sandbox.
- **Your MCP servers** (stdio and HTTP, with the token of a connector you signed in to) are passed to dsh too, and so are the MCP servers of enabled plugins. Your name, custom instructions, the project's instructions and the list of your skills that are on (what each is for and where its `SKILL.md` is) go with the first message, so DeepSeek reads a skill when a task matches it. Plugins' slash commands, agents and hooks are Claude Code features and stay in Claude Code chats.
- **Switching harness** keeps the chat. The new harness gets the earlier messages as context with your next message; rewind points from before the switch go away.
- **Rewind works in DeepSeek chats too:** Photon keeps each file as it was before a turn's edit tools change it, so Esc Esc can put the code back, go back in the conversation, or both. Going back in the conversation starts DeepSeek Harness on a new session with the earlier messages as context.
- **Not available in DeepSeek chats yet:** images, artifacts, memory and chat search (those are Photon tools built for Claude Code). Designs always use Claude Code.

## OpenCode

Photon can run a chat on [OpenCode](https://github.com/anomalyco/opencode), the open-source coding agent, instead of Claude Code. You can use it with no Claude account at all (pick **OpenCode** on the setup screen), or next to your subscription and switch per chat.

1. **Get OpenCode.** On the setup screen or in **Settings → OpenCode**, click **Download OpenCode**. Photon fetches OpenCode's official build for your computer (`@opencode/cli-windows-x64`, `-linux-x64`…) from the npm registry, about 120 MB, checks it against the registry's sha512 checksum, and keeps it in its own folder. Nothing is installed system-wide, and the installers don't get bigger. **Update OpenCode** in the same place fetches the newest version. If you installed OpenCode yourself, Photon finds it too (`~/.opencode/bin`, then `opencode` on your PATH), or give its path in Settings.
2. **Pick models.** It starts with OpenCode Zen's free models. Add keys for OpenAI, Gemini, Anthropic, OpenRouter, xAI, Groq, Mistral, Together, Fireworks, Moonshot, Z.AI, Qwen, Ollama Cloud, Hugging Face, Vercel AI Gateway, GitHub Copilot or OpenCode Zen in **Settings → OpenCode → Provider keys** (or any other provider by the variable name it reads). Keys are kept in the encrypted vault and handed to OpenCode as environment variables when a chat starts; your DeepSeek key is passed on too. Accounts you connected with `opencode auth login`, and your own `opencode.json` (local models through Ollama or LM Studio, custom providers), work as well.
3. **Pick where new chats go**: *New chats use* in Settings → OpenCode, or Ctrl+K → *Switch harness: new chats use OpenCode*. Each chat's model menu has a **Harness** section to switch that chat, and lists OpenCode's models grouped by provider, with a filter box.

How it works: each open OpenCode chat starts `opencode acp` and talks to it over the [Agent Client Protocol](https://agentclientprotocol.com), like DeepSeek chats. OpenCode's sessions are resumed when the chat reopens. Photon turns OpenCode's self-updates and session sharing off (it updates OpenCode itself).

- **Billing:** each provider bills its own account; the free models cost nothing. Never your Claude plan.
- **Permissions:** *Ask permissions* asks before commands, file edits, web fetches and work outside the chat's folder; *Auto-accept edits* lets edits through; *Plan mode* switches to OpenCode's read-only **plan** agent (otherwise it's the **build** agent); *Full access* allows everything.
- **Tools** show as the usual cards: OpenCode's shell, read, write, edit, glob, grep, web fetch and search, todo list, subagents and skills look like Claude Code's. Images you attach are sent to models that can see them.
- **Your MCP servers** (stdio and HTTP), plugins' MCP servers, your name, instructions and skills reach OpenCode the same way they reach DeepSeek chats.
- **Rewind works in OpenCode chats too**, the same way as in DeepSeek chats.
- **Not available in OpenCode chats yet:** artifacts, memory and chat search. Designs always use Claude Code.

OpenCode is © 2025 opencode and released under the MIT License. Photon downloads and runs OpenCode's own builds unmodified; it isn't made by, or affiliated with, the OpenCode team.

## Gemini CLI and Codex

Photon can also run a chat on Google's [Gemini CLI](https://github.com/google-gemini/gemini-cli) or on OpenAI's [Codex](https://github.com/openai/codex) (through its ACP adapter, [codex-acp](https://github.com/agentclientprotocol/codex-acp)), next to your Claude subscription. Switch any chat from its model menu; your earlier messages go along.

1. **Install it.** In **Settings → Gemini CLI** or **Settings → Codex**, click **Install**. Photon installs the npm package (`@google/gemini-cli` or `@agentclientprotocol/codex-acp`) at the version it was tested with into its own folder and runs it on its own Node; it needs `npm` from Node.js. Nothing is installed system-wide. A `gemini` or `codex-acp` command on your PATH is found too, or give your own command in Settings.
2. **Sign in.** Gemini CLI: paste a Gemini API key (or a Vertex AI key). A business Google account (Gemini Code Assist) can log in instead by running `gemini` in a terminal once; Google moved personal AI Pro and Ultra sign-ins to its Antigravity CLI, so use an API key with those. Codex: **Sign in with ChatGPT** (it opens your browser; uses your ChatGPT plan), paste an OpenAI API key, or run `codex login` once. Keys are kept in the encrypted vault and handed over as environment variables when a chat starts; a key in your environment wins. A ChatGPT sign-in is always used before an API key.
3. **Pick models.** The model menu lists the engine's own models once a chat has started, and Codex also shows its reasoning levels. Settings has a default model and *New chats use* for each.

**Updates:** Photon never updates Gemini CLI or Codex by itself. With **Tell me when a newer version is out** on (the default), it looks on npm now and then and offers the newer version in Settings and once when Photon starts, with one click to update and one to go back to the tested version. On a server, only admins can install, update, sign in or change this setting.

How it works: each open chat starts `gemini --acp` or `codex-acp` and talks to it over the [Agent Client Protocol](https://agentclientprotocol.com), like DeepSeek Harness and OpenCode chats. Gemini CLI's sessions are reloaded and Codex's are resumed when the chat reopens.

- **Billing:** Gemini CLI bills your Google account or key; Codex uses your ChatGPT plan's Codex usage or bills your OpenAI key. Never your Claude plan.
- **Permissions:** Photon's modes map to each engine's own: Gemini CLI's default, auto-edit, plan and yolo modes; Codex's read-only, workspace-write, agent and full-access modes. Commands and edits that the engine asks about show as the usual Allow / Always allow / Deny cards.
- **Tools** show as the usual cards (shell, read, edit, write, search, web search and fetch, to-do list). Images you attach are sent along. Your MCP servers, name, instructions, project instructions and skills reach them the same way they reach OpenCode chats, and rewind works the same way.
- **Admins** can switch Gemini CLI or Codex off for a user or device (server features *Gemini CLI* and *Codex*). Anyone can hide a harness from their own model menu in **Settings → Coding agent**.
- **Not available in these chats yet:** artifacts, memory and chat search. Designs always use Claude Code.

Gemini CLI and codex-acp are released under the Apache License 2.0. Photon installs and runs them unmodified from npm; it isn't made by, or affiliated with, Google or OpenAI.

## How "this machine only" works

- **Storage:** `vault/` in the app-data folder (Settings → About shows it). Every file is AES-256-GCM encrypted with a key derived (scrypt) from the OS machine ID (Windows `MachineGuid`, Linux `/etc/machine-id`). On top of that, Electron safeStorage adds Windows DPAPI or the Linux keyring.
- **Another PC:** the data refuses to open and shows a lock screen. The only option there is to erase it and start fresh.
- **Your Claude account elsewhere:** these chats never reach claude.ai, so the Claude app on other devices can't see them. Claude Code's own cloud Artifact tool and its auto-memory files are turned off in Photon's sessions; artifacts and memory stay in Photon's encrypted storage.
- **Backups and exports are the way out:** a backup is encrypted with your password and opens on any computer with Photon. An export is plain Markdown (and JSON for the backup inside it), not encrypted, so treat the file like the chats themselves. Importing either on another computer is how you move your data; imported chats whose Claude Code transcript isn't there send their earlier messages to Claude as context on the next turn.
- **Obsidian:** notes Photon writes into your vault (chats, memory, notes Claude saves) are ordinary Markdown files there, not encrypted, so that Obsidian can read them. They're only written when you turn those options on.
- **Remote Control:** sessions you use from your phone run on this computer, but they go through claude.ai to reach your phone, like Remote Control in Claude Code. Your Photon chats aren't shared. Trusting a folder for it sets the same flag in `~/.claude.json` that Claude Code's trust prompt sets.
- **Claude Code transcripts:** Claude Code also keeps its own plain-text session transcripts under `~/.claude/projects`, which is how chats resume. They're on this machine only, but they are not encrypted.
- **Reinstalling the OS** changes the machine ID. The app then treats the PC as a new machine, so old chats are lost by design.

## Tips

- **Ctrl+K** command palette · **Ctrl+Shift+,** appearance · **Ctrl+Shift+L** light/dark · every shortcut can be changed in Settings → Keyboard
- **Ctrl+N** new chat · **Ctrl+,** settings · **Enter** send · **Shift+Enter** newline · **Esc** stop
- Like Claude Code: **Shift+Tab** cycles Ask → Auto-accept edits → Plan · **Esc Esc** opens rewind · **Ctrl+O** toggles Verbose · `/` lists commands with descriptions
- Rewind restores files Claude (or another harness) changed with its edit tools. Changes made by shell commands (e.g. `rm`, `git`) aren't tracked, same as in Claude Code.
- The working folder is fixed once a chat starts, because Claude Code ties the transcript to it. Use "＋ folder" to give access to more folders.
- **Full access** mode can't be used if you run the app as root on Linux; Claude Code refuses that for safety.
- **Windows:** if Claude's shell commands fail, install [Git for Windows](https://git-scm.com/download/win). Claude Code uses Git Bash for its Bash tool.
- **Linux:** no keyring (no gnome-keyring or KWallet) means only the machine-bound encryption layer is active. Settings → Account shows which layers are active.
- **Ctrl+F** finds in the chat · **Ctrl+click** / **Shift+click** selects chats in the sidebar · **Ctrl+Alt+Space** (anywhere) opens a new chat
- **Logs:** Settings → About shows the log file (what happened, not what you wrote). `LOCALCLAUDE_DEBUG=1 npm run dev` also prints Claude Code's stderr.

## VS Code and the command line

**Photon for VS Code** puts your Photon's chats in VS Code, without the desktop app: a list of your chats behind its
icon, and each chat beside your code, in the side bar or full screen. It talks to your self-hosted Photon (above), so the chats, their
folders and Claude all live on your server, and what you can do follows your account there (role, features,
limits) just as in the browser.

1. Install the extension from the release's `photon-vscode-<version>.vsix`: in VS Code open **Extensions**, then
   **⋯ → Install from VSIX…** and pick the file (or drag it onto the Extensions view), or run
   `code --install-extension photon-vscode-<version>.vsix`. Don't double-click the `.vsix` on Windows: that opens
   Visual Studio's installer, which can't install VS Code extensions. It needs VS Code 1.82 or newer, and also
   works in VSCodium, Cursor and Windsurf (`codium`/`cursor`/`windsurf --install-extension …`). Install it once on
   your own computer: it runs there in every Remote-SSH, WSL and container window too. (Or build it with
   `cd vscode-extension && npm install && npm run package`.)
2. Click the Photon mark in the activity bar and **Sign in with your browser**: sign in on your Photon, allow VS
   Code, and you're sent back. (Or **Photon: Sign in with an app key**, with a key from **Account → Apps**.)

New chats start in the folder open in VS Code, which is a folder on your server, so it fits best with VS Code
connected to that machine (for example over Remote-SSH); or set **Settings → Photon → Folder**. **Ctrl+Alt+K**
opens Photon, **Ctrl+Alt+P** (⌘⌥P) asks about the selection, and Shift+Tab switches modes. Replies stream with
code, diffs and to-dos, and permission questions are answered with 1, 2 or 3. See
[vscode-extension/README.md](vscode-extension/README.md).

An app key can do what you can do in your account, so keep it like a password: it's stored in VS Code's secret
storage, never in settings. Revoking it on the Account page signs that app out at once, and every app key's use
shows in your activity log.

### The `photon` command

`photon` is the same thing in a terminal: chat with Claude on your Photon, ask one-off questions from scripts,
list and read your chats. It uses an app key too (make one more, for example *Laptop terminal*).

```sh
npm run build:cli && npm install -g ./cli    # from this repository; needs Node 20 or later
photon login https://chat.example.com        # paste the app key when asked
photon                                       # a chat: type, and Claude's reply streams in
photon "why does the build fail?"            # ask once (also: photon -p "…", or pipe text in)
git diff | photon "review this"
photon chats                                 # then: photon --chat 2, photon history 2
```

In a chat, Claude's tool calls show one per line with a short result, and permission questions are asked
right there (**y**es, **a**lways, **n**o). Asked from a script with nobody there to answer, they're refused; pick
what Claude may do with `--mode` (ask, edits, plan, auto, bypass) instead. `--engine deepseek` or `opencode`
and `--model` work as in the app, and `/mode`, `/model`, `/new`, `/open 3` and `/stop` work inside a chat.
New chats run in `--folder` on the server, else its default folder (or the folder you're in, when the server is
this computer). The key is kept in `~/.config/photon/cli.json` (`%APPDATA%\Photon\cli.json` on Windows), readable
only by you; `PHOTON_SERVER` and `PHOTON_KEY` win over it, for scripts. `photon logout` forgets it there.

## Tests

```bash
npm test           # unit tests (LOCALCLAUDE_E2E=1 also sends one real message through Claude Code)
npm run test:e2e   # builds the app and clicks through it with a scripted Claude
npm run test:web   # server mode in a real browser (needs Playwright): setup with 2FA, chat, uploads, lockout
```

`test:e2e` runs three suites: the app signed in; the setup screen, Appearance, Keyboard, the command palette and the example mod (signed out, `node test/e2e/launch.mjs --setup` runs just that one); and DeepSeek Harness with a scripted dsh that speaks ACP (`--deepseek`).

`node test/packaged-smoke.mjs release/win-unpacked/Photon.exe` (or `release/linux-unpacked/localclaude`) launches a packaged build with a throwaway profile and checks its window comes up. The Portable builds and Release workflows run it, so nothing is released unless the packaged app starts.

The end-to-end tests run the real app (main process, preload and UI) with a stand-in for Claude Code that speaks the same protocol, in a throwaway profile, so they need no account or network. Set `LOCALCLAUDE_E2E_SHOTS=folder` to save screenshots. CI runs them on Windows and Linux.

## Project layout

```
src/main/agent.ts       Agent SDK sessions → UI events, permissions, interrupt, resume; switching a chat's harness
src/main/guard.ts       the command guard's checks (Settings → Safety); rule list in src/shared/guard.ts
src/main/deepseek.ts    DeepSeek Harness chats: finding/installing dsh, ACP over stdio → UI events
src/main/claude.ts      bundled binary lookup, subscription-only env, sign-in (browser, token, key)
src/main/mods.ts        the mods folder: reading mod.json, CSS and themes, serving scripts (lcmod://)
src/main/computer.ts    computer-use MCP tool (screenshots, mouse, keyboard)
src/main/store.ts       encrypted, machine-bound storage
src/main/index.ts       window + IPC
src/main/artifacts.ts   artifact tool and preview pages
src/main/design.ts      Claude's instructions for designs, comment mode on the canvas
src/main/designExport.ts  designs as PDF and PNG (a hidden, sandboxed window)
src/main/memory.ts      memory tool
src/main/chatSearch.ts  full-text chat search (sidebar and Claude's tool)
src/main/images.ts      images kept with chats, thumbnails
src/main/extract.ts     text from PDF, Word, PowerPoint and Excel files
src/main/knowledge.ts   searchable knowledge (BM25, Tamil/Indic-aware) and its tools
src/main/meaning.ts     optional search by meaning (multilingual-e5-small, background indexing)
src/main/obsidian.ts    vault detection, chats and memory as notes
src/main/backup.ts      password-protected and automatic backups
src/main/exporter.ts    Markdown/ZIP exports and import
src/main/git.ts         branch, changes and worktrees
src/main/mcpCheck.ts    testing MCP servers from Settings
src/main/fakeAgent.ts   the scripted Claude used by the end-to-end tests (test/e2e/fake-dsh.mjs is the scripted dsh)
src/main/server/        server mode: HTTP + server-sent events, sign-in with 2FA, desktop stand-ins
src/main/chatSync.ts    chat sync: a chat as it travels, writing one from the other side, one sync pass (rules in src/shared/sync.ts)
src/main/syncController.ts  the desktop's side of sync: the server over HTTPS, when to sync, Settings → Sync
src/preload/            safe bridge (contextIsolation + sandbox)
src/shared/api.ts       the renderer's API, over IPC (desktop) or HTTP (browser version)
src/renderer/src/web/   the browser version's client: calls, events, folder/file pickers
src/shared/             types + the chat reducer used by both processes
src/shared/customize.ts themes, colors, keyboard shortcuts, mod manifests
src/renderer/src/mods/  runs mods in the window and gives their scripts the API
src/renderer/           React UI (styles/ holds the stylesheets, in cascade order)
test/                   unit tests; test/e2e/ end-to-end tests
```
