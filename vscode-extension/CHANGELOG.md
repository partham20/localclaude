# Changelog

## 0.4.7

- Signing in is now: log in to your Photon in the browser and press **Approve**. VS Code signs itself in a few seconds later. No link to paste, no "Open VS Code?" prompt, and no second authenticator code (needs Photon 1.34.5 on the server). **Photon: Paste the sign-in link from the browser** stays in the Command Palette for an older server.

## 0.4.6

- Signing in with the browser works again. Some VS Code builds put the window number in the sign-in link's path (`/auth%3FwindowId=1?code=…`), and Photon ignored that link, so VS Code kept waiting. It's now read in either shape, from the browser and from **Paste the link**, and Photon no longer sends a link in that shape.

## 0.4.5

- A regular (stable) release on the Marketplace: it no longer shows the **Preview** label.
- Signing in with the browser finishes even when the browser doesn't open VS Code again (Chrome on Linux can block the link): VS Code asks your Photon every few seconds whether you allowed it (needs Photon 1.34.3 on the server). There's also **Paste the link** (**Photon: Paste the sign-in link from the browser**) for the link behind "Open it now".

## 0.4.4

- Listed on the Visual Studio Marketplace as **Photon by Quarks** (the name "Photon" was taken there). Nothing else changes: same extension ID `quarks-stream.photon-vscode`, same settings and commands.

## 0.4.3

- With Photon on a server, a chat no longer starts in a folder only your computer has (like `d:\dev\app`), which made Claude Code fail to start. It starts in Photon's own folder for new chats instead, unless **Folder** (`photon.folder`) names one on the server.

## 0.4.2

- Claude's replies use your theme's text colour, so they're easy to read in every theme.
- Two new settings: **Reply text color** (`photon.replyTextColor`) and **Accent color** (`photon.accentColor`: Photon's terracotta, `theme` for your theme's button colour, or any CSS colour). Changes apply to open chats at once.

## 0.4.1
- Published as **quarks-stream.photon-vscode** (Marketplace publisher "quarks-stream"). If 0.4.0 (photon-local) is
  installed, this version asks to remove it and reload; then sign in once more.

## 0.4.0
- Signing in no longer waits forever when your Photon makes new devices wait for an admin's approval:
  you carry on to Allow once they approve. An account that can't sign apps in (a guest) is told why.
  **Cancel** while it waits.
- Switch chats to Gemini CLI and Codex too, following what your account has on and what you hid.
- Type **/** for the chat's slash commands and your skills (the server's, and your own).
- Updates: looks for a newer version once a day (Photon: Check for updates), until it's installed from
  the Marketplace or Open VSX, which update it by themselves.

## 0.3.0
- Installs and opens on VS Code 1.82 and newer, VSCodium, Cursor and Windsurf, and in remote windows.

## 0.2.0
- Editor tab, full screen, browser sign-in and a reworked chat.
