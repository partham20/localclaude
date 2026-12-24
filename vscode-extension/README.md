# Photon for VS Code

Your Photon's chats in a side panel: Claude Code, DeepSeek Harness and OpenCode chats that run on your own
self-hosted Photon, without the desktop app.

## Set up

1. Install: search **Photon by Quarks** in the Extensions view once it's on the Marketplace (Open VSX for VSCodium,
   Cursor and Windsurf); VS Code then keeps it up to date. Until then, or offline: open **Extensions → ⋯ → Install from VSIX…** and pick `photon-vscode-<version>.vsix`
   (or drag it onto the Extensions view, or run `code --install-extension photon-vscode-<version>.vsix`).
   Not by double-clicking it on Windows: that opens Visual Studio's installer, which fails. Needs VS Code 1.82
   or newer; VSCodium, Cursor and Windsurf work too. One install on your computer covers Remote-SSH, WSL and
   container windows: Photon runs on your computer and opens the remote folder's files there.
2. Click the Photon mark in the activity bar, then **Sign in with your browser**. Your Photon opens in the
   browser: sign in there if you aren't already (password and authenticator, or a passkey), allow VS Code,
   and you're sent straight back. VS Code keeps the app key it gets in its secret storage. If your Photon
   lets new devices in only after an admin approves them, the browser waits on "Waiting for approval" and
   carries on to the Allow page once they do (VS Code waits up to 30 minutes; **Cancel** stops it). If the
   browser asks to open VS Code, allow it. Guest accounts can't sign apps in: VS Code says so.
3. No browser handy, or an older Photon? **Photon: Sign in with an app key**: on your Photon open
   **Account → Apps**, make a key (it starts with `lca_`) and paste it.

**Photon: Sign out** forgets the key here; revoke it on the Account page to stop it everywhere.

**Updates.** A copy installed from a .vsix looks at Photon's latest GitHub release once a day and offers
the newer one: **Update** downloads and installs it, then reload. **Photon: Check for updates** looks now;
Settings → Photon → Check For Updates turns it off.

## Use

- **Your chats** are behind the Photon icon: the same ones as in the browser, the app and on your phone. A blue
  dot means a chat needs you, a ring that Claude is working, and an orange dot that it finished and you haven't
  looked yet. Search looks in titles and in the messages. **All**, **Active** and **Needs you** narrow the list.
  Right-click a chat (or ⋯) to rename, pin, archive, mark as unread, delete or move it to a group; **New group**
  is at the top, and you can drag chats onto a group.
- **Where chats open.** Beside your code (**Ctrl+Alt+K**, the Photon button at the top right of the editor, or a
  click in the list; Ctrl-click opens a second tab). Settings → Photon → **Open In** changes that: an editor
  tab, the side bar, or the full window. **New chat** starts one in the folder open in VS Code when Photon can
  reach it (VS Code connected to the server over Remote-SSH, say), or in Settings → Photon → Folder.
- **The reply box.** Enter sends, Shift+Enter is a new line, Esc stops Claude. **Shift+Tab** cycles Ask first,
  Auto-edit, Plan and Auto. The model menu has the effort for this chat too, and switches the chat's harness:
  Claude Code, DeepSeek, OpenCode, Gemini CLI, Codex or your company's model, whichever your account has on
  (Admin → Features) and you haven't hidden. The ring shows how full the chat's context is; click it to compact the chat.
- **Files and code.** The dashed chip adds the open file, or what's selected in it. **+** picks files, you can
  drag them in with Shift held, paste screenshots, or press **Ctrl+Alt+P** (⌘⌥P) in the editor to add the
  selection. When your Photon runs on another machine, a file from this computer goes along with its text.
  Right-click a folder in the Explorer or a file in Source Control to add those.
- **@** finds a file or folder by name while you type.
- **/** at the start lists the chat's slash commands and your skills.
- **While Claude works** you can keep typing: messages wait above the reply box, where you can edit, remove or
  send them at once. Stop gives them back to you.
- **Replies.** Steps fold into one line that opens; edits are cards with **Open diff** for VS Code's diff editor;
  file names open the file. **Focus view** (**Ctrl+Alt+F**) hides all of that and leaves the words. Under a reply:
  copy, bookmark, fork the chat from there, and try again on the last one. Select words to quote them.
- **What Claude changed.** The header counts the lines and files; press it to review them all in one tab. **Open
  diff** on a question shows an edit on the whole file before you allow it.
- **Rewind.** The arrow beside one of your messages goes back to before it: the chat, the files, or both.
- **Fix with Photon** is in the light bulb on errors and warnings. It fills the reply box, and you send it.
- **Export.** ⋯ → **Export as Markdown** saves the chat as a file.
- **Moving around.** **Ctrl+F** finds in the chat. **Ctrl+Alt+↑/↓** go to your previous or next message,
  **Ctrl+Alt+[/]** to the previous or next chat in the list. (⌘ instead of Ctrl on a Mac.)
- **Background work.** Subagents and long commands show above the reply box: move one to the background so the
  reply goes on, or stop it.
- **When Claude asks.** Questions, plans and commands to allow show above the reply box. Press the number of an
  answer, or type your own.

## Switches

Every part of the New Look can be switched off:

1. **An admin** does it in Photon under Accounts → Features, per role, person or device. That always wins.
2. **This VS Code:** Settings → Photon → **Features**. **New Look** there brings back the design before 0.5.
3. **You, on every computer:** Photon's own Settings → VS Code. Auto-archive is there too.

Three start off: notifications when Claude finishes or needs you in a chat you aren't looking at, a suggested
next message (Tab takes it; it uses a little of the plan after each reply), and auto-archive.

Groups, archive, unread marks, Send now, fork, effort, background work, suggestions and @ need Photon 1.35.0 or newer on the server; with an older one they
stay hidden and the rest works.

The panel follows your VS Code theme (light, dark and high contrast) with Photon's terracotta accent. It
only reaches chats: no settings, accounts or sign-ins. Everything else follows your account on the server
(its role, features and limits), as in the browser.

## Build

```sh
npm install
npm run typecheck
npm run build      # dist/extension.js and dist/webview.js
npm run package    # photon-vscode-<version>.vsix
npm run smoke      # starts it against a stand-in VS Code (Node 18, a remote folder)
cd .. && npm run test:vscode   # and with its pages in a browser, against a real Photon server
```

It shares its client with the app: `src/shared/photonClient.ts` (address checks, app-key calls, the event
stream) and `src/shared/reducer.ts` (turning events into the chat).

## Publishing

Every Photon release builds `photon-vscode-<version>.vsix` and attaches it to the GitHub release. When the
release is published, `.github/workflows/vscode-publish.yml` sends that same file to the Visual Studio
Marketplace and Open VSX, skipping a version that's already there. The Marketplace needs no stored token: it
uses Trusted Publishing (`vsce publish --oidc`). Set it up once at marketplace.visualstudio.com/manage →
publisher `quarks-stream` → Trusted Publishing, with two policies (Repository owner `partham20`, Repository
`localclaude`, no Environment): Workflow `release.yml` (normal releases call the publish workflow from there)
and Workflow `vscode-publish.yml` (manual runs). Open VSX still uses the secret `OVSX_PAT` and is skipped
without it. Bump `version` here for the stores to see an update. The Marketplace
publisher must be the one in `publisher` (`quarks-stream`).
