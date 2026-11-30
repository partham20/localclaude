# Photon for VS Code

Your Photon's chats in a side panel: Claude Code, DeepSeek Harness and OpenCode chats that run on your own
self-hosted Photon, without the desktop app.

## Set up

1. On your Photon server, open **Account → Apps: VS Code and the command line**, name a key, type your
   authenticator code and **Make an app key** (it starts with `lca_` and is shown once).
2. Install: `code --install-extension photon-vscode-0.1.0.vsix`.
3. Run **Photon: Sign in** (command palette) and paste your server's address and the key.

The key is kept in VS Code's secret storage. **Photon: Sign out** forgets it here; revoke it on the Account page
to stop it everywhere.

## Use

- The **Photon** icon in the activity bar opens the chat panel: pick a chat or start one with **+**.
- New chats start in the folder open in VS Code, which should be a folder on your server (VS Code over
  Remote-SSH to that machine fits best), or in **Settings → Photon → Folder**.
- **Ctrl+Alt+P** (⌘⌥P) puts the selection, with its file and lines, in the reply box. In the explorer,
  right-click a file → **Add this file to the message**.
- Tool calls show as rows you can open; a file Claude worked on opens in the editor when this window has it.
  Permission requests show as **Allow / Always allow / Deny**. Mode and model are under the reply box.

The panel only reaches chats: no settings, accounts or sign-ins. Everything else follows your account on the
server (its role, features and limits), as in the browser.

## Build

```sh
npm install
npm run typecheck
npm run build      # dist/extension.js and dist/webview.js
npm run package    # photon-vscode-0.1.0.vsix
```

It shares its client with the app: `src/shared/photonClient.ts` (address checks, app-key calls, the event
stream) and `src/shared/reducer.ts` (turning events into the chat).
