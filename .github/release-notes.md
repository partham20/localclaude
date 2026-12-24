Photon for Windows, macOS and Linux: your Photon account in its own window, with the same sign-in as the website, the phone app and VS Code. See the [README](https://github.com/partham20/localclaude#readme) for everything it does.

## What's new in 1.35.2

- **Photon for VS Code 0.7.0.** Rewind to before one of your messages: the chat, the files, or both. The chat's header counts what Claude changed and opens every file in one diff tab, and an edit can be seen on the whole file before you allow it. "Fix with Photon" is in the light bulb on errors and warnings, typing @ finds files, folders and changed files can be added with a right-click, and a chat can be saved as Markdown.
- The server is the same as in 1.35.0, so a server on 1.35.0 needs no update.

## In 1.35.1

- **Photon for VS Code 0.6.0.** Focus view (Ctrl+Alt+F) leaves only your messages and the replies. Ctrl+F finds in the chat, and keys go to the next message or chat. Under a reply you can bookmark it, fork the chat from there, or try again; select words to quote them. The model menu has the effort for each chat, and subagents and long commands show above the reply box, where you can move them to the background or stop them. Notifications and a suggested next message are there too, off until you switch them on.
- The server is the same as in 1.35.0, so a server on 1.35.0 needs no update.

## In 1.35.0

- **Photon for VS Code has a New Look** (extension 0.5.0). The Photon icon opens a list of your chats, with your own groups, search inside messages, and a mark on the ones that need you. The chat itself is new too: bubbles with file chips, steps folded into one line, edits as cards, and a meter for how full the chat's context is. Claude's questions and plans are cards you can answer, and messages waiting their turn can be edited, removed or sent at once. Everything can be switched off one by one, or all of it at once. Update the server too: groups, archive, unread marks and Send now need it.
- **Archive and unread marks, everywhere.** The browser and desktop sidebar shows a dot on chats that finished and that you haven't opened yet, and an **Archived** section at the bottom. Chats can archive themselves after 1, 2, 7 or 14 days without activity (off until you choose).
- **Settings → VS Code.** Your own switches for the extension, on every computer you use. Admins have the same ones in **Accounts → Features**, per role, person or device.
- **Better search in knowledge.** Project files, linked folders and the Obsidian vault are searched together and ranked as one, with full passages, code cut at sensible places, and Tamil and other Indian languages matched properly. Searching by meaning as well as by words is optional and off (Settings → Obsidian → Search by meaning).

## In 1.34.5

- **Signing in VS Code: log in and press Approve.** The approve page no longer asks for a second authenticator code (you already signed in with one), the button says **Approve**, and the browser no longer tries to open VS Code. VS Code (extension 0.4.7) asks your Photon every few seconds and signs itself in once you approve, or stops if you deny. Update the server too.

## In 1.34.4

- **Signing in from VS Code works again** (Photon for VS Code 0.4.6). After **Allow**, VS Code got the sign-in back but ignored it, because some VS Code builds put the window number in the link's path (`/auth%3FwindowId=1`). VS Code now reads the link in either shape, whether the browser opens it or you use **Paste the link**. This needs no server update.

## In 1.34.3

- **Signing in from VS Code finishes even if the browser doesn't open VS Code.** After you choose Allow, "Going back to VS Code" could sit there forever when the browser didn't hand the sign-in back (Chrome on Linux blocks that link unless it's clicked). VS Code now asks your Photon every few seconds whether you allowed it, so it signs in by itself. Update the server too. VS Code also offers **Paste the link** for the link behind "Open it now".
- **Photon for VS Code 0.4.5** is a regular release on the Marketplace, without the **Preview** label.

## In 1.34.2

- **Search in Settings.** The box at the top of Settings finds any setting by its name or what it does, in every section you can see (Ctrl/⌘+F jumps to it). Pick one, or press Enter for the best match, and its section opens with that setting scrolled into view and highlighted.
- **Photon for VS Code 0.4.4 on the Marketplace.** It's listed as **Photon by Quarks**, since the name "Photon" was taken there. Search that name in VS Code's Extensions view and VS Code keeps it up to date by itself.

## In 1.34.1

- **Chats from VS Code start on a server again.** VS Code sent its own folder (like `d:\dev\app` on Windows) as the chat's folder, which a Photon server doesn't have, so Claude Code failed to start ("native binary failed to launch"). The server now starts such a chat in its own folder for new chats, an older chat with a missing folder moves there by itself, and the VS Code extension 0.4.3 only sends a folder Photon can reach. On the desktop, a chat whose folder is gone says which folder is missing.

## In 1.34.0

- **Claude Opus 5.6.** Photon now comes with Claude Code 2.1.354, which knows Opus 5.6, so it shows in the model menu.
- **Settings → Claude.** Claude gets its own page like Gemini CLI, Codex and DeepSeek: which Claude Code runs your chats, with one click to update to a newer one from npm (so new Claude models show up without waiting for a Photon release) and one click back to the one Photon came with; the model new chats start with; effort; thinking on or off; web search on or off; and a fallback model for when the chosen one is overloaded. On your server, each person sets their own effort, thinking and web search, and admins can switch web search off per role, person or device.
- **The desktop app updates itself.** The Windows installer, the AppImage and the .deb now download a new version by themselves and ask you to restart (**Settings → General → Updates**: download then ask, just tell me, or off). Nothing installs until you click **Restart**. The portable zip and tar.gz and the Mac app tell you a new version is out. Install 1.34.0 by hand once; updates start from the next release.
- **Photon for VS Code 0.4.2.** Claude's replies use your theme's text colour, with **Reply text color** and **Accent color** settings to change them. Published as `quarks-stream.photon-vscode`.
- **Claude Code on Linux.** Photon picks the Claude Code build made for your computer's C library (glibc or musl) and skips one that can't run there.

## In 1.33.0

- **Signing in from VS Code no longer gets stuck.** If your Photon makes new devices wait for an admin's approval, the browser now carries on to **Allow** once they approve, instead of leaving VS Code on "Waiting for your browser". An account that can't sign apps in (a guest) is told why in VS Code. The same goes for the command line and the desktop app's sync.
- **Photon for VS Code 0.4.0.** **Cancel** while it waits for the browser; switch chats to Gemini CLI and Codex too (following what your account has on and what you hid); type **/** for the chat's slash commands and your skills, including your own. Install it once from this release's `.vsix`: from then on it checks for a newer one once a day and updates with one click (**Photon: Check for updates**). It's also ready for the VS Code Marketplace and Open VSX, so once it's listed there VS Code updates it by itself.

## In 1.32.0

- **Members see the plugins, skills and connectors.** In the browser version, members now find Settings → Skills, Plugins and Connectors too, with everything the admin set up, and their chats use the ones that are on. Only an admin changes them, and members never see a connector's command line, tokens or keys.
- **Your own skills, plugins and connectors.** When an admin allows it in **Admin → Features → Adding own skills, plugins and connectors** (off until then, per role, person or device; never for guests), each person gets a **Your own** part in those three sections. What you add is yours alone: nobody else sees it, only your own Claude Code chats use it, and connector tokens and keys stay encrypted and are never shown again. Skills and remote connectors work for everyone allowed; local-command connectors and plugins run a program, so they need **Separate Linux users** and then run as you, in your own folder.

## In 1.31.0

- **Your company's own model, with your own key.** If your company runs a model on its own server behind an API endpoint, an admin can add it in **Settings → Company model**: the server address (up to `/v1`), the API style (**OpenAI-compatible** by default, or **Anthropic-compatible**), the model names and, for an internal certificate, its certificate authority. Everyone then pastes their own API key there and presses **Check the connection**, and chats switch to it from the model menu (Harness → Company model), in the app and in VS Code. Your key is kept encrypted, used only for your own chats and never shown again, to you or to an admin. These chats run through OpenCode (download it in **Settings → OpenCode**), with the company server as the only provider, so files, commands and edits work as in other chats.
- **Off until an admin turns it on.** Admins can allow it per role, person or device in **Admin → Features** (guests are off). A chat shared with someone still runs on its owner's key, so only the owner can send in it.
- **The VS Code extension installs and opens everywhere.** One `.vsix` (0.3.0) now installs on VS Code 1.82 or newer, VSCodium, Cursor and Windsurf, and installed once on your computer it works in Remote-SSH, WSL and container windows too. Install it with **Extensions → ⋯ → Install from VSIX…**.

## In 1.30.0

- **Malayalam voices.** Our own speech server's Indic Parler now reads Malayalam sentences too, with a Malayalam voice (Anjali or Harish), so replies mixing English, Tamil and Malayalam work. Pick the voice in **Settings → General → Voice chat** under our speech server. Update the speech server from `tools/speech-server` to get it.
- **A voice for each language.** In the same place, English, Tamil and Malayalam can each be read by a different voice (this device, Photon's voice for English, Gemini or our own speech server), so each language uses the voice made for it. Each starts on "The same as above", so nothing changes until you pick, and admins can switch it off per role, person or device in **Admin → Features**.

## In 1.29.0

- **Natural English and Tamil voices from your own computer.** Admins can point Photon at a speech server on a PC with a graphics card: Kokoro reads English and Indic Parler reads Tamil, sentence by sentence, so mixed replies work. Set it up with `tools/speech-server/setup-windows.ps1` (see its README), then in **Settings → General → Voice chat** enter the **Speech server address** and press **Check the speech server**. People then pick **Our own speech server** under "Replies read by", with an English and a Tamil voice. The text goes to that computer only, and if it can't be reached, the device's own voice reads instead.
- **Read aloud uses your voice.** The Read aloud button under a reply now reads with the voice you picked for voice chat's replies.
- **Off until an admin turns it on.** Admins can allow it per role, person or device in **Admin → Features** (guests are off).

## In 1.28.0

- **Voice typing with a bigger Whisper on your own computer.** Admins can point Photon at a Whisper server on a PC with a graphics card (for example large-v3, which is much better with Tamil and English mixed). Set it up with `tools/whisper-server/setup-windows.ps1` (see its README), then in **Settings → General → Voice typing** enter the server's address and press **Check the server**. People then pick **Whisper on our own server**; the recording goes to that computer only, and if it can't be reached, Whisper on the device writes it out instead.
- **Off until an admin turns it on.** Admins can allow it per role, person or device in **Admin → Features**.

## In 1.27.0

- **Voice chat.** Talk with Claude hands-free and hear the reply, like the Claude app's voice mode. Switch it on in **Settings → General → Voice chat**, then press the waveform button beside an empty reply box: talk, pause, and your words are sent; the reply is read aloud a sentence at a time as it arrives. Talk over it to interrupt (best with headphones), tap the orb to stop it or send without waiting, and mute or end with the buttons or Esc. On a phone it fills the screen.
- **Pick the voice.** Replies are read by your device's own voice (the default: instant and free), by Photon's voice (Supertonic, a natural English voice run on your computer or server, downloaded once), or by Gemini (many languages, using the admin's Gemini key; the reply's text then goes to Google). Speed and how long a pause ends your turn are in the same place.
- **Off until you switch it on.** Admins can turn voice chat, and Gemini's voice, on or off per role, person or device in **Admin → Features**.

## In 1.26.0

- **One sign-in, on the desktop too.** After you install it, the desktop app opens straight on your Photon account's sign-in at chat.quarks.stream, exactly the page the website, the phone app and the VS Code extension use, and then shows the same app. There are no other choices on first launch any more: no Claude sign-in, token or API key on your computer. Your chats are kept on the server and show up on every device, you stay signed in after a restart, links to other sites open in your browser, and if the server can't be reached the window says so and opens by itself once it's back. Your devices list calls it **Photon app**. To use your own server, see "The desktop app" in the README.
- **Closing the window keeps Photon running in the tray.** Click the tray icon to open it again; its menu has Open, New chat and Quit. On a Mac it stays in the menu bar and the Dock.
- **Photon for macOS.** A .dmg and a .zip for Apple silicon (arm64) and Intel (x64). It isn't notarized by Apple yet, so the first time, right-click Photon in Applications and choose **Open** (or run `xattr -cr /Applications/Photon.app`).

## In 1.25.0

- **A phone layout like the Claude mobile app.** On a phone, an empty chat shows the Photon mark and a greeting by the time of day ("Up late, Partha?"), with just two round buttons at the top: the menu and temporary chat. The reply box is one pill with **+**, the mic and a round send button; **+** opens a sheet with attach, research, response style, model and permissions. Tabs along the bottom go to Chats, Projects, Design and Artifacts.
- **A new phone drawer.** The app's name at the top, your pinned projects in their colours, then Recents, and a dock with your picture (its menu has Settings and your account), Search and a new chat button.
- **Projects get an icon and a colour.** Pick from 22 icons and 10 colours when you create a project, or tap its icon later. They show in the sidebar, on the Projects page and at the top of the project.
- **A project's chats, by what needs you.** The project page groups chats into Waiting on you (a permission prompt), Working and Idle, each with a status mark, when it last changed and chips for its artifacts, and shows the project's artifacts in a row of cards. On a phone, the project's icon sits over its name at the top.
- **A greeting on the desktop too.** New chats greet you by name on every screen size. On a computer the browser version keeps the desktop app's layout.

## In 1.24.0

- **Every chat, on every device, live.** Your chats are kept on your server and show up on the website, the phone app, VS Code and the desktop app. A chat started on one shows up on the others within seconds, and a reply Claude is writing shows up as it streams in. The desktop app listens to the server instead of checking every few minutes, and sends a chat it's replying in every few seconds.
- **Sign in with your browser.** In the desktop app, Settings → Sync → **Sign in with your browser**: the server opens in your browser, you choose Allow, and the chats on this computer are uploaded once. No key to copy. The VS Code extension and the command line can sign in the same way (`/connect`, see the README).

## In 1.23.0

- **Each person's and device's share of your Claude plan, on your server.** Claude only tells you how much of the plan's 5-hour and weekly limits the whole account has used. Photon now splits that by what each person's and device's replies cost, for example "Laptop used 40% of the 62% spent this week". See it under Accounts → Usage → **Share of plan**, on your account page and in Settings → Usage.
- **Limits as a share of the plan.** Admins can cap a role, a person or a device at a % of the plan's 5-hour or weekly limit, next to the token and dollar limits.
- **Exact usage per reply.** Each reply now records its own fresh input, output, cache-write and cache-read tokens (subagents included) and its own cost. Before, a reply in a long chat counted the chat's running cost so far, so costs in Accounts → Usage were too high; replies from before this update keep the old figures.

## In 1.22.0

- **Usage by device, on your server.** See what each phone, computer and app key used: its name, browser, where it was used from (city and country, when Cloudflare says), when it was last used, and its messages, tokens and estimated cost. It's in Settings → Usage (**Where you use Photon**, for today, 7 or 30 days), on your account page, and for admins under Accounts → Usage → **By device**.
- **Limits per device.** Admins can give each device its own daily token, daily spending and monthly spending limits, or one default for every device. They count alongside the account's limits: a device warns at 80% and stops at 100%, while your other devices carry on.
- **Device places in the device lists**, and a way for a Cloudflare Worker in front of the server to pass the visitor's real address and place (`LOCALCLAUDE_PROXY_SECRET`, see the self-hosting guide).

## In 1.21.0

- **New chats start on Claude, Sonnet, medium effort, for everyone.** An install whose new chats ran on OpenCode or another harness moves to Claude Sonnet at medium effort once, the first time it starts signed in to Claude. Pick Opus (or another harness) from a chat's model menu whenever you like, and change the defaults in Settings. On your server, a person's own default model still applies to their Claude chats.

## In 1.20.1

- **The Claude app's look, on your phone and your desktop.** Round top-bar buttons with the chat's name on a pill, a **Code** row with **Copy** above every code block, inline code in a bordered chip, a round reply box, and roomier sidebar rows. On a phone the top bar floats over the chat and messages scroll under it. Your reply font, theme colour and chat width settings stay as you set them.
- **Two phone fixes.** The Copy button no longer covers the first line of code, and the top buttons on the empty home page sit at the top of the screen again.

## In 1.20.0

- **Gemini CLI and Codex as harnesses.** Any chat can now also run on Google's Gemini CLI (with a Gemini API key or Vertex AI) or on OpenAI's Codex (sign in with ChatGPT, or an OpenAI API key), switched from the model menu with the conversation carried over. Install each from **Settings → Gemini CLI** or **Settings → Codex**.
- **Tested engine versions, with an update check.** Photon installs Gemini CLI and Codex at the versions it was tested with and never updates them by itself. When a newer version is out it tells you in Settings and once at startup, with one click to update and one to go back.
- **Coding agent extras, each optional** (**Settings → Coding agent**): run the same ask two to four times in separate worktrees and keep the best, commit, push and open a pull request from a chat and fix its review comments, a **Review** button, an OS sandbox for Claude's commands on Linux, AGENTS.md support, follow-ups Claude schedules itself, and **comments on your running app** (open it beside the chat and click any part of it). The same page picks which harnesses show in your model menu.
- **Admin control.** On your server, admins can switch each extra and each harness off for a person or device.
- **More room between messages**, and after editing a message you can carry on from an earlier version.

## In 1.19.0

LocalClaude is now **Photon**, with a new logo. Everything since 1.10.0 is in this release:

- **Sync the desktop app with your server.** Make a sync key on your server's Account page and paste it, with the server's address, into **Settings → Sync**: your chats then show up in both places and stay in step.
- **A terminal under the chat.** **Ctrl+`** opens your own shell in the chat's folder, with tabs for more. In the browser version only admins get it, and each opening goes in the audit log.
- **Photon in VS Code and in a terminal.** A VS Code extension shows your Photon chats in a side panel, and the `photon` command chats, asks one-off questions from scripts and lists your chats. Both sign in with an app key from your server's Account page. The extension is attached below as `photon-vscode-<version>.vsix`; see the [README](https://github.com/partham20/localclaude#vs-code-and-the-command-line) for the command.
- **Rewind in DeepSeek and OpenCode chats**, the same way as in Claude Code chats: put the code back, go back in the conversation, or both.
- **Type while Claude works**, **temporary chats** that leave no trace, and earlier replies kept when you retry.
- **Scheduled tasks** (Scheduled in the sidebar) run a prompt by themselves once, hourly, daily or on days you pick. **Research mode** (the telescope button) runs many searches and ends with a cited report.
- **Voice typing** with Whisper on your own computer, or Gemini or Groq if the admin adds a key, and **read aloud** for any reply.
- **Command guard** (Settings → Safety): risky commands such as deleting outside the chat's folder, `sudo` or force-push stop and ask you, even in Full access. Photon also loads faster.
- **The browser version grew up:** accounts with roles and invite links, device approval and remote sign-out, usage per person and device with limits, an activity log, passkeys and backup codes, private and shared chats, a Server page with daily backups, a super admin switch, per-role feature choices, and an installable phone app with notifications.

## Downloads

| File | For |
|---|---|
| `Photon-Setup-<version>.exe` | Windows 10/11 (x64). Run it and follow the installer |
| `Photon-<version>.AppImage` | Any Linux desktop (x64, glibc). `chmod +x` it and run it; needs `libfuse2` |
| `localclaude_<version>_amd64.deb` | Debian and Ubuntu: `sudo apt install ./localclaude_<version>_amd64.deb` |
| `Photon-<version>-win-x64-portable.zip` | Windows, no install: extract it and run `Photon.exe` |
| `Photon-<version>-linux-x64-portable.tar.gz` | Linux, no install and no FUSE: extract it and run `./localclaude` |
| `photon-vscode-<version>.vsix` | The VS Code extension (1.82+, also VSCodium, Cursor, Windsurf): **Extensions → ⋯ → Install from VSIX…**, or `code --install-extension photon-vscode-<version>.vsix`. Don't double-click it on Windows (that opens Visual Studio's installer) |
| Source code (zip / tar.gz) | Build it yourself: `npm install`, then `npm run dist:win` or `npm run dist:linux` |

The installers aren't code-signed, so Windows SmartScreen may say "Windows protected your PC": choose **More info → Run anyway**.

On first launch, the setup screen asks how to sign in: your Claude subscription in the browser, a token from `claude setup-token` ([how](https://github.com/partham20/localclaude#sign-in-with-a-subscription-token-instead)), a Console API key, DeepSeek Harness, or OpenCode. Gemini CLI and Codex are added in Settings. Your chats are stored encrypted on that computer only.

Make it yours in **Settings → Appearance** (themes, colors, fonts, sizes, your own CSS), **Settings → Keyboard**, **Ctrl+K**, and **Settings → Mods** ([guide](https://github.com/partham20/localclaude/blob/main/MODS.md)).

**Personal use:** Photon signs in with your own Claude subscription. Anthropic allows that for personal projects; offering it to other people to sign in with needs Anthropic's approval.
