A personal desktop app for Claude on Windows and Linux, powered by Claude Code and your own Claude Pro or Max subscription. See the [README](https://github.com/partham20/localclaude#readme) for everything it does.

## What's new in 1.19.0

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
| `photon-vscode-<version>.vsix` | The VS Code extension: `code --install-extension photon-vscode-<version>.vsix` |
| Source code (zip / tar.gz) | Build it yourself: `npm install`, then `npm run dist:win` or `npm run dist:linux` |

The installers aren't code-signed, so Windows SmartScreen may say "Windows protected your PC": choose **More info → Run anyway**.

On first launch, the setup screen asks how to sign in: your Claude subscription in the browser, a token from `claude setup-token` ([how](https://github.com/partham20/localclaude#sign-in-with-a-subscription-token-instead)), a Console API key, DeepSeek Harness, or OpenCode. Your chats are stored encrypted on that computer only.

Make it yours in **Settings → Appearance** (themes, colors, fonts, sizes, your own CSS), **Settings → Keyboard**, **Ctrl+K**, and **Settings → Mods** ([guide](https://github.com/partham20/localclaude/blob/main/MODS.md)).

**Personal use:** Photon signs in with your own Claude subscription. Anthropic allows that for personal projects; offering it to other people to sign in with needs Anthropic's approval.
