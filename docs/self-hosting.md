# Self-hosting Photon (browser version)

Server mode runs Photon on a machine you own and serves it to a browser, so you can use it
from any computer (a guest PC, a work laptop, a phone) without signing in to Claude there. Your
Claude sign-in, chats, projects and keys stay on your server.

It is the same app: the main process runs under Electron with no window (`--server`), and the
React UI talks to it over HTTPS instead of IPC. Nearly everything works the same way. See
[What's different from the desktop app](#whats-different-from-the-desktop-app).

```
browser ──HTTPS──▶ Cloudflare ──tunnel──▶ cloudflared ──▶ localclaude (Docker, port 8080, not published)
```

## How it stays private

- **Its own sign-in.** Everyone has their own username, a password (12+ characters, stored as a scrypt
  hash) and a code from an authenticator app (TOTP). The page has no "sign up": the first account (an
  admin) is created during first-time setup, which needs a setup code printed in the server's log, and
  everyone else joins through an invite link an admin makes. See [Accounts and roles](#accounts-and-roles).
- **Passkeys.** Anyone can add a passkey on their account page (it needs their authenticator code
  once) and then sign in with their fingerprint, face or device PIN instead of a password and code.
  See [Passkeys](#passkeys).
- **Lockouts.** After 5 wrong tries from one address, that address waits 15 minutes, and the wait
  doubles after that. After 10 wrong tries for one username within 15 minutes, from any addresses,
  that username waits 15 minutes (the same for names that aren't accounts, so nobody learns which
  are). After 30 wrong tries from anywhere within an hour, sign-in pauses for everyone for up to an
  hour.
- **Request limits.** One address can make 60 sign-in, setup or invite requests a minute. Each person
  can make 600 calls, send 20 messages and upload 120 files a minute. Past that, requests are refused
  for a moment with the time to wait, and the Activity log notes it.
- **Sessions** use `HttpOnly; Secure; SameSite=Lax` cookies and last up to 30 days (7 days idle) by
  default (Lax so the app installed on a phone's home screen stays signed in; every form post and API call
  is also checked to come from this site); an admin can shorten both under **Accounts → Devices → Sign-in rules**.
  Ticking **"This is a shared computer"** when you sign in makes the cookie end when the browser
  closes, after 30 idle minutes, or after 12 hours. The account page has **Sign out everywhere**, and
  changing your password signs out every other browser.
- **No open ports.** With the Cloudflare Tunnel, the app isn't reachable on your network or your public IP.
  Only the tunnel can reach it.
- **Locked-down container.** It runs as your user (not root), with all Linux capabilities dropped and
  `no-new-privileges`. Claude can only work in `./workspace` and Photon's own data folder.
- **Encrypted data.** The app's data (chats, keys, your Claude token) and the 2FA secret are encrypted
  with a key derived from `LOCALCLAUDE_SECRET`. That key lives in `.env`, not in the data folder.
- **Artifacts are sandboxed.** Pages Claude makes run with an opaque origin and a CSP `sandbox`, so
  they can't call the app or read your session.

Claude can run commands inside the container. Keep the default permission mode ("ask"), and don't
mount folders into `./workspace` that you wouldn't want Claude to change.

## What you need

- A Linux machine that's always on, with Docker and the Compose plugin (`docker compose version`).
  Either x64 or arm64 works.
- About 2 GB of free RAM and 3 GB of disk (more if you install the DeepSeek Harness).
- A domain on Cloudflare (here: **quarks.stream**, bought through Cloudflare, so its DNS is already there).

## Setup on your Linux machine

### 1. Get the code

```sh
git clone https://github.com/partham20/localclaude.git
cd localclaude
```

### 2. Create the Cloudflare Tunnel

1. Open the [Cloudflare dashboard](https://dash.cloudflare.com), then go to **Zero Trust**, then
   **Networks**, then **Tunnels**. Click **Create a tunnel** and choose **Cloudflared**.
2. Name it `localclaude` and save it.
3. Under **Install and run a connector**, pick **Docker**. Copy the long token from the command it
   shows (the part after `--token`). You don't need to run that command.
4. Under **Public hostnames**, add one:
   - **Subdomain:** `chat` (or leave it empty to use `quarks.stream` itself)
   - **Domain:** `quarks.stream`
   - **Service:** type `HTTP`, URL `localclaude:8080`
5. Save. Cloudflare creates the DNS record and handles HTTPS.

### 3. Fill in `.env`

```sh
cp .env.example .env
openssl rand -base64 32      # paste this as LOCALCLAUDE_SECRET
id -u; id -g                 # paste these as LC_UID and LC_GID
nano .env                    # also paste the tunnel token as CLOUDFLARE_TUNNEL_TOKEN
chmod 600 .env
```

Keep a copy of `LOCALCLAUDE_SECRET` somewhere safe, such as a password manager. Without it, the
data in `./data` can't be opened.

### 4. Start it

```sh
mkdir -p data workspace
docker compose up -d --build
docker compose logs localclaude | grep "setup code"
```

The first build takes a few minutes. The last command prints the one-time **setup code**.
`docker compose ps` should show the app as `healthy`. The log has some `dbus` errors (`Failed to connect to the bus`):
Electron prints them because the container has no desktop, and you can ignore them.

### 5. Create your account

1. Open `https://chat.quarks.stream`.
2. Enter the setup code, then choose a username (it suggests `admin`) and a password.
3. Scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator,
   1Password, Aegis…), then type the 6-digit code to finish.

### 6. Sign in to Claude (once, on the server)

Photon's setup screen appears next. The easiest way for a server is an **auth token**:

1. On any computer with Claude Code, run `claude setup-token` and sign in with your Claude account.
2. Copy the token it prints (it starts with `sk-ant-oat01-`).
3. In Photon, choose **Auth token** and paste it.

A Console API key, DeepSeek or OpenCode work the same way as on the desktop.

### 7. (Optional) A second lock with Cloudflare Access

To make Cloudflare ask for a one-time email code before anyone even reaches the sign-in page:

1. In Zero Trust, go to **Access**, then **Applications**, then **Add an application**, and choose **Self-hosted**.
2. Set **Application domain** to `chat.quarks.stream`.
3. Add a policy: **Allow**, **Include**, **Emails**, and enter your own email.

## Using it from a guest PC

1. Open a private/incognito window and go to `https://chat.quarks.stream`.
2. Sign in with your username, password and authenticator code, and tick **This is a shared computer**.
3. When you're done, choose **Sign out of this browser** in the account menu (bottom left), or just
   close the private window.

**Your account and sign-ins…** in the same menu shows where you're signed in and has **Sign out everywhere**.
**Sign out of Claude** in that menu signs the *server* out of your Claude account, which you usually don't want.

## Day to day

| Task | Command |
| --- | --- |
| Update to the latest version | `git pull && docker compose up -d --build` |
| See the logs | `docker compose logs -f localclaude` |
| Stop / start | `docker compose stop` / `docker compose start` |
| Back up | copy `./data` (and keep `.env` somewhere safe) |
| Someone forgot their password or lost their phone | An admin opens **Accounts and invite links…** and clicks **Reset link** next to them. The link works once, for 24 hours. |
| You're the only admin and can't sign in | `docker compose exec localclaude sh -c 'echo admin > /data/web/recover' && docker compose restart localclaude && docker compose logs localclaude \| grep "reset link"` (use your username instead of `admin`). Open the printed `/invite/…` path on your address. Chats and settings are kept. |
| Your authenticator phone isn't with you | Sign in with your password and a **backup code** instead of the 6-digit code. Make 10 under **Account → Backup codes** while you have the phone (each works once; making new ones ends the old ones). Signed out with none saved? `docker compose exec localclaude sh -c 'echo YOUR_USERNAME > /data/web/backup-codes' && docker compose restart localclaude && docker compose logs localclaude \| grep "backup codes"` prints 10 new ones. Each use is in the activity log. |
| Lost or replaced your authenticator phone, but still signed in somewhere | **Account → Authenticator app → Set up authenticator again**. Confirm with your password (or a passkey), scan the new QR code and type a code from the new app. No code from the old phone is needed. The old app stops working, you get 10 new backup codes, it's in the activity log, and your other browsers and phones are told. Signed out everywhere? Sign in with a backup code first, then do this. |

Files you add from the browser (attachments, imports) are uploaded to `./data/web/uploads`.
Files the app "saves" are downloaded to your browser.

## Accounts and roles

Each person (or each device, if you like) gets their own sign-in. The admin manages them under
**Accounts and invite links…** in the account menu (bottom left), or at `/admin`.

| Role | Can do |
| --- | --- |
| **Admin** | Everything: Claude/DeepSeek/OpenCode sign-ins and keys, Settings, mods, plugins, skills, connectors, backups, import, Remote Control, and accounts. |
| **Member** | Uses the app fully, with their own chats, projects and memory, and the plugins, skills and connectors the admin set up (Settings shows them, without their commands, tokens or keys). Can't change sign-ins, keys, server settings, the server's plugins, skills or connectors, or accounts. |
| **Guest** | Their own chats and the chats shared with them. No projects or memory, and their chats always ask before Claude acts (no *Full access* or *Auto* mode). |

- **Invite links.** Pick a role, how long the link works (1 hour to 30 days), how many times it can be used,
  and optionally how long the account lasts (for a visitor: 1, 7 or 30 days, then it stops working by
  itself). The link is shown once; only its hash is stored. Open links are listed and can be revoked.
- **Turn off, change role, remove.** Each of these signs that person out at once, including pages they
  have open. There is always at least one admin who can sign in, and you can't remove yourself.
- **Upgrading from 1.10 or earlier:** your existing account becomes the admin with username **admin**,
  and browsers that were signed in stay signed in. The old `account.json` is kept as `account.json.v1-backup`.
- Chats started from the browser remember who started them. Chats from before, and chats started in
  the desktop app on the same data, belong to the first admin.

### Super admins

The first admin is the server's **owner** and always a **super admin**. A super admin can make other
admins super admins too (**Make super admin** on the Accounts page), or stop them. Plain admins can't
change, sign out, reset or remove a super admin, and the owner's account can't be removed.

Super admin powers work like `sudo`: they're off until you turn on **Show everyone's chats** in the
account menu. While it's on, everyone's chats and projects show in your sidebar with the owner's
initial, and you can open, send in, pin, export or delete any of them. Every time you use someone
else's chat it's kept in the activity log (*Opened someone else's chat as super admin*). Turn it off
and you're back to your own chats, like any other admin. If the owner steps down and no super admin is
left, any admin can make one.

### Private chats and sharing

Each person sees only their own chats and projects, admins included (a super admin can look at
everyone's, see above). To show someone a chat, open its
**⋯** menu in the sidebar and choose **Share…**:

- **With people who have an account:** pick the person and **Can read** or **Can read and chat**.
  They're told, and the chat appears in their list at once with an icon. *Can read* shows the chat with
  a note instead of the message box. *Can read and chat* lets them send messages too; those run as the
  owner's chat (same folder, permissions and memory). Only the owner can rename, delete, rewind or
  change the chat's folder or mode. Change the level or **Stop sharing** any time.
- **Read-only link:** for someone without an account. It works for 1, 7 or 30 days, or until you
  revoke it, and is shown once (only its hash is kept). The page shows the messages without files,
  images or artifacts, isn't indexed by search engines, and counts how often it was opened. Up to 10
  links per chat.

Sharing, unsharing, and making or revoking a link are in the activity log. Deleting a chat or removing
an account ends its shares.

**Each person's own settings:** name, picture, default model and permission mode, theme, fonts,
appearance and keyboard shortcuts. **Memory across all chats** is also each person's own, and Claude's
chat search only finds the chats that person can see. The rest of Settings is the server's, for admins.

### Devices

Each browser someone signs in from is a **device**, remembered with a long-lived cookie and named after
the browser ("Chrome on Windows", "Safari on iPhone"). People see their own under **Your account and
sign-ins…**, can rename them, and can sign out any device but the one they're using. Admins see
everyone's under **Accounts → Devices**, with who it belongs to, its address, when it was last used and
whether it's online now, and can:

- **Approve** a waiting device (see below), **Sign out** a device, **Forget** it (signed out, and it counts
  as new next time), or **Block** it (signed out, and signing in from it is refused until unblocked).
- **Sign out everyone except this browser**, and **Sign out** one person everywhere from the People tab.
- Set the **sign-in rules**: how long an unused sign-in lasts (1 hour to 30 days), the most any sign-in
  lasts (1 to 90 days), and how long an unused shared-computer sign-in lasts (10 minutes to 4 hours).
  Shorter limits apply to sessions that are already open.
- Turn on **New devices need an admin's approval**. Someone who signs in from a new browser then
  sees a waiting page until an admin approves it, and admins with Photon open get a notice.
  Admins' own devices, and the browser someone uses to accept an invite or reset link, are let in.

### Features

**Accounts → Features** chooses what each role, person and device can use, one switch per feature:
voice typing and read-aloud, typing while Claude works, scheduled tasks, keeping earlier replies on
retry, research mode, temporary chats, projects, memory, artifacts, chat search, Design, DeepSeek and
OpenCode, export, sharing, connectors, adding own skills, plugins and connectors, Chrome, computer use,
Obsidian and Full access. It also picks the
**command guard** mode (Ask, Block or Off) for that role, person or device.

- Pick a role, a person or one of their devices on the left. Each switch is **Default** (follow the
  level above), **On** or **Off**. The closest choice wins: a device's choice beats its owner's, which
  beats the role's. Guests start with projects, memory, export, sharing, scheduled tasks, Design and
  Full access off; **Adding own skills, plugins and connectors** starts off for everyone; everything
  else starts on.
- The server enforces it, not just the screen: a switched-off feature's buttons disappear, and any call
  for it is refused with "… is turned off on this device" (or "for your account") and noted in the
  activity log. Open browsers update at once, and chats pick up the new tools and settings with their
  next message.
- Choices are kept in `./data/web/features.json`. **Reset to default** clears a role's, person's or
  device's choices; forgetting a device or removing a person clears theirs too.

### Voice typing

The mic button records in the browser and sends the audio (16 kHz mono) to the server, where Whisper
writes it out on the CPU; only text goes back. By default nothing is sent to a speech service.

- The model downloads once from Hugging Face (onnx-community, quantized) the first time anyone uses the
  mic, into `./data/app/models`: Tiny about 40 MB, Base about 80 MB (the default), Small about 250 MB. The
  admin picks the size in **Settings → General → Voice typing**, which also has **Download now**.
  Everyone picks the language they speak there.
- One recording is written out at a time, so several people talking at once queue up. On a typical
  home-server CPU, Base takes a few seconds for a short message; Small is noticeably slower.
- Browsers only allow the microphone on an `https://` address (or `localhost`), which the Cloudflare
  tunnel gives you.
- **Gemini or Groq (optional).** For better results with mixed languages (Tamil and English in one
  sentence, say), the admin can paste a Gemini API key (from Google AI Studio) or a Groq API key (from the
  Groq console) in **Settings → General → Voice typing**. The keys are kept in the server's encrypted
  vault and never sent to the app. Each person then picks who writes out their speech in the same place.
  Only then does their recording leave the server, going to Google or Groq. Defaults: `gemini-3.8-flash`
  (Interactions API) and `whisper-large-v3` on Groq (`whisper-large-v3-turbo` is faster); the admin can
  change either. Both have free tiers with daily limits, which change, so check them in AI Studio or
  the Groq console. When a service fails, the key is rejected or the free limit is used up, Whisper on the
  server writes it out instead and the app says why.
- Turn **Voice typing with Gemini** and **Voice typing with Groq** on or off per role, person or device
  under **Features**. Guests start with both off.
- **Read aloud** runs entirely in each device's browser with its own voices.
- The Docker image keeps only the server's own ONNX Runtime (no GPU add-ons); voice typing adds about 90 MB to it (ONNX Runtime, transformers.js and sharp).

### Scheduled tasks

Everyone except guests can set up **Scheduled** tasks (sidebar): a prompt the server runs by itself at
set times, in that person's time zone. Each run is a new chat that belongs to them, uses their own
settings, and sends them the usual push notification when it's done.

- The server runs them, so the person's browser can be closed. A run missed by more than 12 hours
  (the server was down) is skipped and noted on the task.
- Before each run the server checks **Features** again for that person and the device they set the
  task up from. If scheduled tasks (or research mode, for a research task) are off, the run is skipped
  and the reason shows on the task.
- Tasks are kept in the vault with the rest of the server's data (and in its backups); each person can
  have up to 50.

### Usage and limits

**Accounts → Usage** shows who used Photon over the last 7, 30 or 90 days: messages, tokens in
and out, and an estimated cost, per person, per device and per engine and model, with a chart per day.
**Download CSV** gives one row per message and reply for a spreadsheet. Everyone sees their own
usage on their account page.

- **Limits:** tokens a day, dollars a day, dollars a month, and a share of the plan (below). Set defaults for each role, and give
  someone their own limits (which replace the role's). At 80% of a limit the person gets a notice; at
  100% their messages are refused with the reason (their text stays in the box) until the next day or
  month (UTC).
- **Costs are estimates.** Claude Code reports what a reply would cost at API prices, even on a
  subscription. DeepSeek and OpenCode don't report a cost, so set their rates (dollars per million
  tokens) on the Usage page.
- **Each reply's own tokens and cost.** Claude Code reports running totals for a chat, so Photon keeps
  the change since the chat's last reply: fresh input, output, cache writes and cache reads (the CSV
  has a column for each), subagents included.
- **Share of the Claude plan.** Everyone on the server uses one subscription, and Claude only says how
  much of its 5-hour and weekly limits the whole account has used (what `/usage` shows in Claude Code).
  Photon splits that by what each person's and device's replies cost at API prices in the window: for
  example "Laptop used 40% of the 62% spent this week". It's on Accounts → Usage (**Share of plan**),
  the account page and Settings → Usage. The account's % comes from a request Claude Code marks
  experimental: when it can't be read, shares are still shown without it. It also counts Claude used
  outside Photon, so "of the plan" figures are an upper estimate.
- **Limits as a share of the plan:** "% of plan, 5 hours" and "% of plan, week" stop someone (or a
  device) once their estimated part of the plan's limit reaches it. They aren't checked while the
  plan's % can't be read.
- Usage is kept in `./data/web/usage.jsonl` for 400 days.

### Passkeys

On **Your account → Passkeys**, give the passkey a name, enter your authenticator code and choose
**Add a passkey**: the browser asks for your fingerprint, face, PIN or password manager. After that,
**Sign in with a passkey** on the sign-in page signs you in without a password or code. The passkey
checks it's you, so it counts as both.

- A passkey belongs to the address it was made on (`localclaude.example.com`), so it doesn't work on
  another address for the same server. Passkeys don't work on a plain IP address: use a name.
- Remove one from the account page if a device is lost. A reset link removes all of that account's
  passkeys, since it's for a lost password or phone.
- New devices still need an admin's approval when that rule is on, and blocked devices stay blocked.
- Admins see how many passkeys each person has under **Accounts → People**.

### Activity log

**Accounts → Activity** lists who did what, when, and from which address and device:

- **Sign-ins:** good ones, wrong passwords or codes, and sign-ins refused because of too many tries,
  a turned-off or expired account, or a blocked device. A wrong sign-in for a username that isn't an
  account is shown as "(unknown username)": what was typed isn't kept, since people sometimes type a
  password there.
- **Accounts and devices:** joining with an invite, resets, password and name changes, new devices
  waiting for approval, renaming, signing out, approving, blocking and forgetting devices.
- **Admin actions:** invite and reset links, role changes, turning accounts off and on, removing them,
  sign-in rules, limits and rates.
- **Server settings:** every change only an admin can make (Settings, sign-ins and keys, skills,
  plugins, connectors, backups, import, Remote Control). Which setting changed is shown, never its
  value, so keys don't end up in the log.
- **Chats deleted and shared**, read-only links made and revoked, and **refused** calls and messages (a role that isn't allowed, a limit reached).
  The same refusal is kept once per 10 minutes.

Filter by person, kind (or **Worth a look**: wrong passwords, refusals and limits) and period, and
**Download CSV**. Everyone's account page shows their own recent sign-ins and changes, and after a
good sign-in people are told how many wrong tries there were for their account since the last one.

The log is `./data/web/audit.jsonl`, kept for 400 days. Each entry carries a hash keyed with the
server secret and chained to the entry before it, so if an entry in the file is edited or removed the
Activity page says so and where. That catches changes to the file; someone who controls the whole
server (and so the secret) could still rewrite it, so copy the file elsewhere if you need a record
that can't be changed.

Every role that can chat can ask Claude to read files or run commands in the container (Claude asks
first unless the chat allows it). Only give accounts to people you'd trust with that, or turn on
separate Linux users (below).

### Your own skills, plugins and connectors

Members always see the server's skills, plugins and connectors in Settings and use them in their chats,
but only an admin changes them. To let people add their own without making them admin, turn on
**Adding own skills, plugins and connectors** in **Accounts → Features** for a role, a person or one of
their devices (it's off until you do, and guests never get it). Then Settings → Skills, Plugins and
Connectors each get a **Your own** part:

- Only that person sees what they add, and only **their own Claude Code chats** use it, and only when
  they send the message: someone a chat is shared with never runs its owner's connectors.
- **Skills** are written into a small plugin folder of theirs and loaded as `my-skills:<name>`.
- **Connectors** are kept encrypted per person. Tokens and keys go in once and are never sent back to
  any browser. The server's connector sign-ins never reach someone's own connector, and a name the
  server uses stays the server's.
- **A local-command connector or a plugin runs a program**, so it needs **Separate Linux users** (below):
  it then runs as that person, in their own folder, away from the server's data. Without it, people can
  add skills and remote (HTTP or SSE) connectors only.
- Removing a person removes their own connectors and skills from the server's data folder.

### Separate Linux users

Off by default. With it on, everyone still uses the server's one Claude sign-in, but each member and
guest gets a Linux user of their own in the container and a folder, `./workspace/users/<username>`.
Their chats' Claude Code, the other harnesses and git run as that user, so they can only open their
own folder: not each other's, not the server's data, not the rest of `./workspace`. Admins keep
running as the server and can open every folder, and so can you on the host (the folders give your
`LC_GID` group read and write).

To turn it on:

1. Sign Claude in with an **auth token** (step 6) or a Console key. A browser sign-in stays in the
   server's own files and renews itself there, so it can't be shared with other users.
2. Add two lines to `.env`, so the container starts as root just long enough to set up the helper
   that switches users (Photon itself still runs as `LC_UID`):

   ```
   LC_START_AS=0:0
   LC_NO_NEW_PRIVILEGES=false
   ```

3. Update and restart: `git pull && docker compose up -d --build`.
4. In Photon, **Accounts → Server → Separate Linux users → Turn on**.

When it turns on, chats that aren't working restart as their owner (busy ones after their reply).
Each person's projects in `./workspace` are copied into their folder (the originals stay), and their
chats move there on their next message, with Claude's memory of the chat copied too. The list on
the Server page shows each person's folder and what was copied.

Good to know:

- The disk under `./workspace` must support ACLs (ext4, xfs, btrfs and ZFS do). The Server page
  says so when it can't.
- People's users have uids 50000 to 59999 in the container. On the host their files show those
  numbers as owners, with your group in the ACL (`getfacl` shows it).
- Everyone's Claude Code gets the shared token or key in its environment, so someone determined can
  read it from their own processes. Give accounts only to people you'd trust with the token.
- Skills, connectors and the other harnesses' own sign-ins (OpenCode, Gemini, Codex) are the server's
  and don't reach people's users. Harnesses Photon installed are readable by everyone.
- People can see that other processes are running (`ps`), but not their files.
- Turning it off runs everything as the server again. Chats that moved keep working, and Claude gets
  the earlier messages again as context where its own memory of the chat stayed with the person's user.
- Without the two `.env` lines, nothing changes: the container runs unprivileged as before.

## A company model server, with each person's own key

If your company runs its own model behind an API endpoint and gives each approved person their own key,
Photon can use it as a harness. Off until an admin switches it on.

1. Admin, in **Settings → Company model**: switch it on, set the server address (up to `/v1`), pick the API
   style (**OpenAI-compatible** `/v1/chat/completions`, the default, or **Anthropic-compatible** `/v1/messages`),
   and list the model names, the first being the default. For a server with an internal or self-signed
   certificate, paste its certificate authority (PEM); certificate checks stay on.
2. Download OpenCode in **Settings → OpenCode**: company model chats run through it, with the company
   server as its only provider (files, commands and edits work as in other OpenCode chats).
3. Each person, in **Settings → Company model**: paste their own key and press **Check the connection**.
   The key is kept encrypted in the server's store, used only for that person's own chats, and never sent
   back to any browser, theirs or an admin's. It isn't in exports or backups.
4. Chats switch to it from the model menu (Harness → Company model). A chat shared with someone else still
   runs on its owner's key, so only the owner can send in it.

**Admin → Features → Company model** turns it on or off for each role, person and device (off for guests).

## Keeping it running

**Accounts → Server** (admins) shows how the server is doing: version, whether a newer release is out,
how long it has run, memory, free disk space, the data folder's size, who's online, chats Claude is
working on, wrong sign-ins in the last day, and whether the activity log is unchanged. It warns when
the disk is nearly full.

- **Update notice.** Once a day the server asks GitHub for the newest release (the request carries
  nothing about your server). When one is out, admins see it on the Server page and once in the app.
  To update: back up, `git pull`, then `docker compose up -d --build`. `LOCALCLAUDE_UPDATE_CHECK=0`
  turns the check off.
- **Server backups.** Every day, and when you press **Back up now**, the accounts, devices, shares,
  usage and activity log (`data/web/`) are copied to a ZIP in `data/backups/server/`; the newest 14
  are kept. They contain password hashes and the (encrypted) authenticator secrets, so downloading one
  from the page asks for your authenticator code, and the download is in the activity log. To restore:
  stop Photon, unzip into `./data` (it fills `web/`), start it again. The same
  `LOCALCLAUDE_SECRET` is needed.
- **Chats, projects and memory** are backed up separately, encrypted with a password you choose, under
  Settings → Backups (into `data/backups/` by default). The Server page says if that isn't set up.
  Copy `./data/backups` to another machine now and then: a backup on the same disk doesn't survive
  the disk.
- **Monitoring.** `/healthz` answers `ok` without signing in, for Uptime Kuma or a Docker health
  check. Set `LOCALCLAUDE_METRICS_TOKEN` and `/metrics` gives Prometheus the same numbers
  (`localclaude_up`, `localclaude_users{role}`, `localclaude_people_online`, `localclaude_chats_running`,
  `localclaude_disk_free_bytes`, `localclaude_signin_failures_24h`, `localclaude_tokens_24h`,
  `localclaude_server_backup_last_timestamp_seconds`, `localclaude_update_available`, …).

## On a phone or tablet

The browser version adapts to the screen it's on. On a phone the sidebar slides in from the left,
menus open as sheets from the bottom, Settings goes full screen (a list of sections, then one section
with a back button), artifacts open full screen, and everything respects the notch and home bar.
Tablets keep the desktop layout with a slide-over sidebar in portrait, and touch screens always
show the buttons that a mouse would reveal on hover.

To use it like an app, add it to your home screen: **Share → Add to Home Screen** in Safari on
iPhone/iPad, or **Install app** in Settings → General (or **⋮ → Install app**) in Chrome and Edge on
Android and computers. It then opens in its own window without the browser's address bar, with a
proper icon and a **New chat** shortcut on a long press.

- **Notifications.** Turn on **Notifications on this device** in Settings → General, on each phone or
  computer you want them on, and you're told when Claude finishes or needs your OK, even with the app
  closed. A tap opens that chat. Only the chat's name and what's needed are sent, never what was said,
  and the message is encrypted for your device so the push service in between can't read it. On
  iPhone and iPad this needs iOS 16.4 or newer and the app added to the Home Screen first. They go to
  whoever started the chat and anyone it's shared with to chat in.
- **Offline.** If the server can't be reached, the app shows a *Can't reach Photon* screen and
  opens by itself once it's back. The app's code is kept on the device so it opens quickly; your chats
  stay on the server only.

## What's different from the desktop app

- **File dialogs** become a folder browser for the server's folders (start in `/workspace`). File
  pickers upload from the computer you're on, and saves download to it. Dragging files into a chat
  uploads them.
- **"Open in folder", "Open in VS Code" and Obsidian links** can't open desktop apps. Files are offered
  as downloads instead, and folders show their path on the server.
- **Computer use is off.** There's no screen to control. The **global shortcut** isn't available
  either. Notifications come through the browser instead (see *On a phone or tablet*).
- **Claude subscription sign-in through the browser** opens Claude's page in a new tab. If it can't
  return to the server, use the auth token method above.
- **Remote Control, MCP servers, plugins, skills, projects, artifacts, designs, backups and the other
  engines** work as on the desktop, running on the server.

## Settings (environment variables)

| Variable | Default | What it does |
| --- | --- | --- |
| `LOCALCLAUDE_SECRET` | (required in Docker) | Encrypts the data and 2FA secret. 16+ characters. `LOCALCLAUDE_SECRET_FILE` can point to a file instead. |
| `LOCALCLAUDE_DATA` | `/data` | Where everything is kept. |
| `LOCALCLAUDE_WORKSPACE` | `/workspace` | The folder Claude starts in, and where the folder browser opens. |
| `LOCALCLAUDE_PORT` / `LOCALCLAUDE_HOST` | `8080` / `0.0.0.0` in Docker | Where it listens. Outside Docker the host defaults to `127.0.0.1`. |
| `LOCALCLAUDE_TRUST_PROXY` | `1` in compose | Use Cloudflare's `CF-Connecting-IP` (or `X-Forwarded-For`) as the visitor's address for lockouts, and Cloudflare's visitor location headers (`CF-IPCountry`, and `CF-IPCity`/`CF-Region` when *Add visitor location headers* is on) as each device's place. Only set it behind a proxy. |
| `LOCALCLAUDE_PROXY_SECRET` | unset | 16+ characters shared with a Cloudflare Worker in front of the server. A request carrying it in `x-photon-proxy-secret` is believed about the visitor's address (`x-photon-ip`) and place (`x-photon-city`, `x-photon-region`, `x-photon-country`, URL-encoded). See *Usage by device* below. |
| `LOCALCLAUDE_SETUP_CODE` | random | Fixes the first-time setup code instead of a random one. |
| `LOCALCLAUDE_INSECURE_COOKIES` | off | Cookies without `Secure`, only for testing over plain HTTP on a LAN (not localhost, which works anyway). |
| `LOCALCLAUDE_METRICS_TOKEN` | unset | Turns on `/metrics` for Prometheus, answered only with `Authorization: Bearer <token>`. |
| `LOCALCLAUDE_UPDATE_CHECK` | `1` | `0` stops the daily check for a newer release on GitHub. |
| `LOCALCLAUDE_PUBLIC_URL` | unset | The address you open, like `https://chat.example.com`. Set it when something in front (a Cloudflare Worker, a reverse proxy) changes the `Host` header, otherwise passkeys fail with *"The relying party ID is not a registrable domain suffix…"* and invite links show the internal address. |
| `LOCALCLAUDE_PUSH_CONTACT` | the server's address | A `mailto:` or `https:` address push services (Apple, Google, Mozilla) can reach you at about notifications. |

## Without Docker

On a Linux machine with Electron's libraries installed (the same packages as in the `Dockerfile`):

```sh
npm ci && npm run build
LOCALCLAUDE_SECRET=... npx electron --no-sandbox --ozone-platform=headless --disable-gpu . --server
```

It listens on `http://127.0.0.1:8080`. Put a tunnel or a reverse proxy with HTTPS in front of it. Never
expose it over plain HTTP.

## Usage by device

Settings → Usage, your account page and Accounts → Usage list each device with what it used and where it was used from. Admins can set limits per device (or a default for every device) under Accounts → Usage → By device; they're checked alongside the account's own limits.

The place comes from the proxy in front. Behind Cloudflare with `LOCALCLAUDE_TRUST_PROXY=1`, the country always shows, and the city too once *Rules → Managed Transforms → Add visitor location headers* is on. Addresses that say where on their own show as *This computer*, *Local network* or *Tailscale*.

When a Cloudflare Worker forwards to the server (for example through Tailscale Funnel), Cloudflare's headers don't reach it. Have the Worker send them, with a shared secret:

```js
// in the Worker's fetch(), before forwarding
headers.set('x-photon-proxy-secret', env.PHOTON_PROXY_SECRET)
headers.set('x-photon-ip', req.headers.get('cf-connecting-ip') ?? '')
headers.set('x-photon-city', encodeURIComponent(req.cf?.city ?? ''))
headers.set('x-photon-region', encodeURIComponent(req.cf?.region ?? ''))
headers.set('x-photon-country', req.cf?.country ?? '')
```

Then set the same value as `LOCALCLAUDE_PROXY_SECRET` in the server's `.env` (`openssl rand -base64 32`) and as the Worker secret `PHOTON_PROXY_SECRET`. Sign-in lockouts then also see each visitor's own address instead of the Worker's.
