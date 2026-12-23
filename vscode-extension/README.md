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

- **Where it opens.** The Photon side bar, an editor tab beside your code (**Ctrl+Alt+K**, or the Photon
  button at the top right of the editor), or full screen (**Photon: Open full screen**, or ⤢ in the panel:
  the tab fills the window and the side bars hide; press it again to put things back). Settings → Photon →
  Open In picks where Ctrl+Alt+K goes. Each copy can show a different chat.
- **Chats** are your Photon's own, the same ones you see in the browser, the app and on your phone. The
  title at the top opens your chat history: search, switch, rename or delete. **New chat** starts one in the
  folder open in VS Code (best with VS Code connected to the server over Remote-SSH) or in Settings →
  Photon → Folder.
- **The reply box.** Enter sends, Shift+Enter is a new line, Esc stops Claude. The model and mode are under
  it; **Shift+Tab** cycles Ask first, Auto-edit, Plan and Auto. The model menu also switches the chat's
  harness: Claude Code, DeepSeek, OpenCode, Gemini CLI, Codex or your company's model, whichever your
  account has on (Admin → Features) and you haven't hidden.
- **/** at the start of the reply box lists the chat's slash commands and your skills: the server's, and
  your own if you may add them. **+** adds files, the file chip adds the open
  file (or the selection), you can paste screenshots, and drag files in with Shift held.
- **Replies** stream in with Markdown, highlighted code (with Copy), tool steps you can open, to-do lists
  and edits as diffs; **Diff** opens an edit in VS Code's diff editor, and file names open the file.
- **Permission questions** show above the reply box: press **1**, **2** or **3**. To say no with a reason,
  type it first, then press 3.
- **Ctrl+Alt+P** (⌘⌥P) puts the selection, with its file and lines, in the reply box. In the explorer,
  right-click a file → **Add this file to the message**.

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
