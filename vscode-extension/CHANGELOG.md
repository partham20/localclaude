# Changelog

## 0.7.0

- **Rewind.** Point at one of your messages and press the arrow beside it: go back to before it in the chat, put the files Claude changed since then back, or both. Your message returns to the reply box.
- **Review all changes.** The chat's header counts the lines and files Claude changed (+38 −12, 3 files). Press it to see every file in one diff tab (VS Code 1.86 or newer; an older one asks which file).
- **See an edit before you allow it.** **Open diff** on the question shows the whole file with the edit made.
- **Fix with Photon** in the light bulb on an error or a warning puts the problem and the code around it in the reply box.
- **Type @** to find a file or folder of the chat's folder. Before a chat has started, or when your Photon runs on another machine, the files open in this window are there too.
- **Add a folder** from the Explorer, or a changed file from Source Control (right-click).
- **Export a chat** as Markdown, under ⋯.
- Files and diffs open in the column next to the chat instead of a third one, and the number on the Photon icon goes away once nothing needs you.

Finding files on the server with @ needs Photon 1.35.0 there.

## 0.6.0

- **Focus view** (**Ctrl+Alt+F**, or ⋯ in the chat) hides the steps, edits and to-dos, so only your messages and Claude's replies show.
- **Find in the chat** with **Ctrl+F**. **Ctrl+Alt+↑** and **↓** go from one of your messages to the next, **Ctrl+Alt+[** and **]** to the chat before or after in your list.
- **Under a reply:** copy, bookmark (your bookmarks are under ⋯), fork, and **Try again** on the last one. Try again takes your message back and sends it once more; if Claude had changed files, you choose whether to undo that first.
- **Fork a chat** from any reply, or whole: a copy to carry on in, while the first one stays as it is.
- **Quote:** select words in a reply and press **Quote** to answer them.
- **Effort** per chat, in the model menu.
- **Background work.** Subagents and long commands show above the reply box with what they're doing. Move a long command to the background so the reply goes on, or stop it.
- **Off until you switch them on** (Settings → Photon → **Features**, or Settings → VS Code in Photon): **Notifications** when Claude finishes or needs you in a chat you aren't looking at, and a **suggested next message** you can take with Tab.

Fork, effort, background work and suggestions need Photon 1.35.0 on the server.

## 0.5.0

**New Look.** The Photon icon now opens a list of your chats, and a chat opens beside your code in a new panel.

- **Chats list.** Every chat with what it's doing: needs you, working, or done and not opened yet. Search titles and messages, show only what's active or needs you, make your own groups and drag chats between them, pin, rename, archive and delete (right-click, or ⋯). A thin bar shows how much of the plan's 5 hours is used. Groups, archive and unread marks need Photon 1.35.0 on the server; they're the same on your phone and in the browser.
- **The chat.** Your messages are bubbles with their files and code as chips, and the current one stays at the top while you scroll its reply. Claude's steps fold into one line ("Read 4 files, ran 2 commands"), and edits are cards you can open as a diff.
- **Claude's questions** are cards now: pick an answer, or type your own. Before, they only showed Yes and No. **Plans** can be approved, or sent back with what to change.
- **Waiting messages** show above the reply box: edit, remove, or send one now. Press Stop and what was still waiting comes back to the reply box, where it used to get lost.
- **Context meter**, with a button to compact the chat, and a **chat width** setting.
- **Files your Photon can't reach** (it runs on a server, and the file is on this computer) go along with their text, so Claude can read them.
- **Your choice.** Go back to the earlier design with Settings → Photon → **New Look**, or switch single features off in **Features**. The same switches are in Photon under Settings → VS Code, for all your computers, and on the admin page.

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
