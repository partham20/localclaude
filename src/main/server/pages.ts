// The browser version's own pages: first-time setup, sign-in and account. Plain HTML forms, no scripts.

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function page(title: string, body: string, wide = false): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#faf9f5" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#151515" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/icon.png">
<link rel="apple-touch-icon" href="/icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)} · LocalClaude</title>
<style>
:root{--bg:#faf9f5;--card:#fff;--text:#2b2a27;--muted:#76746d;--accent:#c2603e;--border:rgba(0,0,0,.12);--err:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#151515;--card:#1d1d1d;--text:#e8e6df;--muted:#a19f97;--accent:#d97757;--border:rgba(255,255,255,.14);--err:#f28b82}}
*{box-sizing:border-box}
input[type=radio],input[type=checkbox]{accent-color:var(--accent)}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:16px}
main{width:100%;max-width:400px;background:var(--card);border:1px solid var(--border);border-radius:16px;padding:28px}
h1{font-size:20px;margin:0 0 4px}
p{margin:0 0 16px;color:var(--muted)}
label{display:block;font-size:13px;font-weight:600;margin:14px 0 6px}
input[type=password],input[type=text]{width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:transparent;color:inherit;font:inherit;font-size:16px}
input:focus{outline:2px solid var(--accent);outline-offset:1px}
.code{letter-spacing:.3em;font-variant-numeric:tabular-nums;font-size:18px}
.check{display:flex;gap:8px;align-items:flex-start;font-weight:400;font-size:14px;margin-top:16px}
.check input{margin-top:4px}
button{width:100%;margin-top:20px;padding:11px;border:0;border-radius:10px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
button.secondary{background:transparent;color:var(--text);border:1px solid var(--border)}
.err{color:var(--err);font-size:14px;margin:12px 0 0}
.qr{display:flex;justify-content:center;margin:12px 0;background:#fff;border-radius:12px;padding:8px}
.qr svg{width:200px;height:200px}
.secret{font:13px ui-monospace,monospace;word-break:break-all;background:rgba(128,128,128,.12);padding:8px;border-radius:8px}
.mark{font-weight:700;color:var(--accent);margin-bottom:14px;font-size:14px;letter-spacing:.02em}
table{width:100%;font-size:13px;border-collapse:collapse;margin-top:8px}
td{padding:6px 4px;border-top:1px solid var(--border);vertical-align:top}
a{color:var(--accent)}
main.wide{max-width:880px}
h2{font-size:16px;margin:28px 0 6px}
select{padding:8px 10px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:inherit;font:inherit;font-size:14px}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.row form{margin:0}
.btn-sm{width:auto;margin:0;padding:6px 12px;font-size:13px;border-radius:8px}
.btn-danger{background:transparent;color:var(--err);border:1px solid var(--border)}
.badge{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;padding:2px 7px;border-radius:999px;background:rgba(128,128,128,.14);color:var(--muted)}
.badge.admin{background:rgba(194,96,62,.14);color:var(--accent)}
.badge.off{background:rgba(179,38,30,.12);color:var(--err)}
.muted{color:var(--muted)}
.ok{background:rgba(46,125,50,.1);border:1px solid rgba(46,125,50,.35);border-radius:12px;padding:12px;margin:12px 0}
.ok input{width:100%;margin-top:8px;font:13px ui-monospace,monospace;padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:inherit}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:4px 16px}
.radio{display:flex;gap:8px;align-items:flex-start;font-weight:400;font-size:14px;margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:10px}
.radio input{margin-top:4px}
.radio small{display:block;color:var(--muted)}
input[type=text].plain{letter-spacing:normal}
th{text-align:left;font-size:12px;color:var(--muted);font-weight:600;padding:6px 4px}
@media (max-width:520px){th{display:none}.row{margin-top:6px}}
@media (max-width:520px){body{align-items:flex-start;padding:max(24px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left))}main{background:transparent;border:0;padding:12px 0}h1{font-size:26px}input[type=password],input[type=text]{padding:13px 14px;border-radius:12px}button{padding:14px;border-radius:12px;font-size:16px}td{display:block;border-top:0;padding:2px 0}tr{display:block;border-top:1px solid var(--border);padding:8px 0}}
</style>
</head>
<body><main${wide ? ' class="wide"' : ''}><div class="mark">LocalClaude</div>${body}</main></body>
</html>`
}

const err = (e?: string): string => (e ? `<div class="err" role="alert">${esc(e)}</div>` : '')
const notice = (n?: string): string => (n ? `<div class="ok" role="status">${esc(n)}</div>` : '')

export type RoleName = 'admin' | 'member' | 'guest'
const ROLE_LABEL: Record<RoleName, string> = { admin: 'Admin', member: 'Member', guest: 'Guest' }

/** "28 Nov 2026, 14:05 UTC": the server can't know the visitor's time zone without a script. */
export function when(t: number): string {
  const d = new Date(t)
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]
  return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`
}

/** "in 3 days", "in 5 hours", "2 days ago" */
export function relative(t: number, now = Date.now()): string {
  const diff = t - now
  const abs = Math.abs(diff)
  const unit = abs >= 86_400_000 ? ['day', 86_400_000] : abs >= 3_600_000 ? ['hour', 3_600_000] : ['minute', 60_000]
  const n = Math.max(1, Math.round(abs / (unit[1] as number)))
  const s = `${n} ${unit[0]}${n === 1 ? '' : 's'}`
  return diff >= 0 ? `in ${s}` : `${s} ago`
}

const codeField = (autofocus = false): string =>
  `<label for="code">Authenticator code</label>
<input id="code" class="code" name="code" type="text" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required${autofocus ? ' autofocus' : ''}>`

export function loginPage(error?: string, username = ''): string {
  return page(
    'Sign in',
    `<h1>Sign in</h1>
<p>Enter your username, password and the 6-digit code from your authenticator app.</p>
<form method="post" action="/login" autocomplete="on">
<label for="user">Username</label>
<input id="user" name="username" type="text" class="plain" autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(username)}" required${username ? '' : ' autofocus'}>
<label for="pw">Password</label>
<input id="pw" name="password" type="password" autocomplete="current-password" required${username ? ' autofocus' : ''}>
${codeField()}
<label class="check"><input type="checkbox" name="shared" value="1"> This is a shared or public computer (sign out after 30 minutes idle, or when the browser closes)</label>
${err(error)}
<button type="submit">Sign in</button>
</form>
<p style="margin-top:18px;font-size:13px">Set up LocalClaude before it had usernames? Yours is <b>admin</b>.</p>`
  )
}

const newAccountFields = (username = '', name = '', fixedUser?: string): string =>
  (fixedUser
    ? `<label>Username</label><div class="secret">${esc(fixedUser)}</div>`
    : `<label for="user">Username</label>
<input id="user" name="username" type="text" class="plain" autocomplete="username" autocapitalize="none" spellcheck="false" minlength="2" maxlength="32" pattern="[A-Za-z0-9][A-Za-z0-9._\\-]*" value="${esc(username)}" required>
<label for="name">Your name <span class="muted">(optional, shown to admins)</span></label>
<input id="name" name="name" type="text" class="plain" autocomplete="name" maxlength="60" value="${esc(name)}">`) +
  `
<label for="pw">New password (12+ characters)</label>
<input id="pw" name="password" type="password" autocomplete="new-password" minlength="12" required>
<label for="pw2">Repeat password</label>
<input id="pw2" name="password2" type="password" autocomplete="new-password" minlength="12" required>`

export function setupPage(error?: string, v: { username?: string; name?: string } = {}): string {
  return page(
    'Set up',
    `<h1>Set up your account</h1>
<p>This LocalClaude has no account yet. Enter the setup code from the server's log, then choose your sign-in. You'll be its admin and can invite others afterwards.</p>
<form method="post" action="/setup" autocomplete="off">
<label for="sc">Setup code</label>
<input id="sc" name="setupCode" type="text" required autofocus>
${newAccountFields(v.username ?? 'admin', v.name)}
${err(error)}
<button type="submit">Continue</button>
</form>`
  )
}

export function setupTotpPage(qrSvg: string, secret: string, error?: string, action = '/setup/totp'): string {
  return page(
    'Set up 2FA',
    `<h1>Add your authenticator</h1>
<p>Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Aegis…), then type the code it shows.</p>
<div class="qr">${qrSvg}</div>
<p>Can't scan? Enter this key:</p>
<div class="secret">${esc(secret.replace(/(.{4})/g, '$1 ').trim())}</div>
<form method="post" action="${esc(action)}" autocomplete="off">
<label for="code">Code from the app</label>
<input id="code" class="code" name="code" type="text" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required autofocus>
${err(error)}
<button type="submit">Finish setup</button>
</form>`
  )
}

/** Someone opened an invite link (or a reset link, when `resetFor` is the account's username). */
export function invitePage(o: { action: string; role: RoleName; inviter?: string; accessDays?: number; resetFor?: string; error?: string; username?: string; name?: string }): string {
  if (o.resetFor)
    return page(
      'Reset sign-in',
      `<h1>Choose a new sign-in</h1>
<p>An admin made this link so you can choose a new password and add your authenticator again. It works once. Every browser signed in to this account is signed out.</p>
<form method="post" action="${esc(o.action)}" autocomplete="off">
${newAccountFields('', '', o.resetFor)}
${err(o.error)}
<button type="submit">Continue</button>
</form>`
    )
  const what =
    o.role === 'admin'
      ? 'an <b>admin</b> account: you can use everything and manage other accounts'
      : o.role === 'member'
        ? 'a <b>member</b> account: you can use all chats, projects and memory'
        : 'a <b>guest</b> account: you can start your own chats'
  return page(
    'Create your account',
    `<h1>You're invited</h1>
<p>${o.inviter ? esc(o.inviter) + ' invited you' : "You've been invited"} to this LocalClaude with ${what}.${o.accessDays ? ` The account works for ${o.accessDays} day${o.accessDays === 1 ? '' : 's'}.` : ''}</p>
<p>You'll need an authenticator app on your phone for the next step.</p>
<form method="post" action="${esc(o.action)}" autocomplete="off">
${newAccountFields(o.username, o.name)}
${err(o.error)}
<button type="submit">Continue</button>
</form>`
  )
}

export function linkGonePage(): string {
  return page(
    'Link expired',
    `<h1>This link doesn't work any more</h1>
<p>It has expired, was already used, or was revoked. Ask the person who sent it for a new one.</p>
<p><a href="/login">Go to sign in</a></p>`
  )
}

export interface AccountSession {
  id: string
  created: number
  lastSeen: number
  shared: boolean
  ip: string
  agent: string
  current: boolean
}

export function accountPage(o: { user: { username: string; name: string; role: RoleName; expiresAt?: number }; sessions: AccountSession[]; notice?: string; error?: string }): string {
  const rows = o.sessions
    .map(
      (s) =>
        `<tr><td>${esc(s.agent.slice(0, 70) || 'Unknown browser')}${s.current ? ' <b>(this one)</b>' : ''}${s.shared ? ' · shared' : ''}<br><small>${esc(s.ip)}</small></td><td><small>last used<br>${when(s.lastSeen)}</small></td></tr>`
    )
    .join('')
  const u = o.user
  return page(
    'Account',
    `<h1>${esc(u.name)}</h1>
<p><b>${esc(u.username)}</b> · <span class="badge ${u.role === 'admin' ? 'admin' : ''}">${ROLE_LABEL[u.role]}</span>${u.expiresAt ? ` · works until ${when(u.expiresAt)}` : ''}</p>
${notice(o.notice)}
${u.role === 'admin' ? '<p><a href="/admin">Accounts and invite links</a></p>' : ''}
<h2>Where you're signed in</h2>
<table>${rows}</table>
<form method="post" action="/logout-all"><button type="submit" class="secondary">Sign out everywhere</button></form>
<form method="post" action="/logout"><button type="submit" class="secondary">Sign out</button></form>
<h2>Your name</h2>
<form method="post" action="/account/name" autocomplete="off">
<input name="name" type="text" class="plain" maxlength="60" value="${esc(u.name)}" aria-label="Your name" required>
<button type="submit" class="secondary">Save name</button>
</form>
<h2>Change password</h2>
<form method="post" action="/account/password" autocomplete="off">
<input type="text" name="username" value="${esc(u.username)}" autocomplete="username" hidden>
<label for="cur">Current password</label>
<input id="cur" name="current" type="password" autocomplete="current-password" required>
<label for="np">New password (12+ characters)</label>
<input id="np" name="password" type="password" autocomplete="new-password" minlength="12" required>
${codeField()}
${err(o.error)}
<button type="submit">Change password</button>
</form>
<p style="margin-top:20px"><a href="/">Back to LocalClaude</a></p>`
  )
}

// ---------------------------------------------------------------- admin: accounts and invite links
export interface AdminUserRow {
  id: string
  username: string
  name: string
  role: RoleName
  createdAt: number
  lastLoginAt?: number
  disabled: boolean
  expiresAt?: number
  sessions: number
  isYou: boolean
}

export interface AdminInviteRow {
  id: string
  role: RoleName
  note?: string
  createdBy: string
  createdAt: number
  expiresAt: number
  uses: number
  maxUses: number
  accessDays?: number
  resetFor?: string
}

const ROLE_SUMMARY: Record<RoleName, string> = {
  admin: 'Everything, including accounts, sign-ins and server settings.',
  member: 'All chats, projects and memory. Can’t change sign-ins, keys, settings or accounts.',
  guest: 'Only the chats they start. Can’t see anything else or change settings.'
}

function status(u: AdminUserRow, now: number): string {
  if (u.disabled) return '<span class="badge off">Turned off</span>'
  if (u.expiresAt && u.expiresAt <= now) return '<span class="badge off">Expired</span>'
  if (u.expiresAt) return `<span class="muted">Ends ${relative(u.expiresAt, now)}</span>`
  return '<span class="muted">Active</span>'
}

export function adminPage(o: { users: AdminUserRow[]; invites: AdminInviteRow[]; newLink?: { url: string; label: string }; notice?: string; error?: string; now?: number }): string {
  const now = o.now ?? Date.now()
  const option = (r: RoleName, cur: RoleName): string => `<option value="${r}"${r === cur ? ' selected' : ''}>${ROLE_LABEL[r]}</option>`
  const users = o.users
    .map(
      (u) => `<tr data-user="${esc(u.username)}">
<td><b>${esc(u.name)}</b>${u.isYou ? ' <span class="muted">(you)</span>' : ''}<br><small class="muted">${esc(u.username)}</small></td>
<td><span class="badge ${u.role === 'admin' ? 'admin' : ''}">${ROLE_LABEL[u.role]}</span><br>${status(u, now)}</td>
<td><small class="muted">${u.lastLoginAt ? 'signed in ' + relative(u.lastLoginAt, now) : 'never signed in'}<br>${u.sessions} browser${u.sessions === 1 ? '' : 's'}</small></td>
<td><div class="row">
<form method="post" action="/admin/user" class="row"><input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="action" value="role">
<select name="role" aria-label="Role for ${esc(u.username)}">${option('admin', u.role)}${option('member', u.role)}${option('guest', u.role)}</select>
<button type="submit" class="secondary btn-sm">Save</button></form>
${
  u.isYou
    ? ''
    : `<form method="post" action="/admin/user"><input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="action" value="${u.disabled ? 'enable' : 'disable'}"><button type="submit" class="secondary btn-sm">${u.disabled ? 'Turn on' : 'Turn off'}</button></form>`
}
<form method="post" action="/admin/user"><input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="action" value="reset"><button type="submit" class="secondary btn-sm" title="A one-time link to choose a new password and authenticator">Reset link</button></form>
${u.isYou ? '' : `<a class="btn-sm" href="/admin/remove?id=${encodeURIComponent(u.id)}">Remove…</a>`}
</div></td></tr>`
    )
    .join('')
  const invites = o.invites.length
    ? `<table><tr><th>Link</th><th>Role</th><th>Used</th><th>Stops working</th><th></th></tr>${o.invites
        .map(
          (i) => `<tr><td>${i.resetFor ? `Reset for <b>${esc(i.resetFor)}</b>` : esc(i.note || 'Invite')}<br><small class="muted">made by ${esc(i.createdBy)} ${relative(i.createdAt, now)}</small></td>
<td><span class="badge">${ROLE_LABEL[i.role]}</span>${i.accessDays ? `<br><small class="muted">account lasts ${i.accessDays} day${i.accessDays === 1 ? '' : 's'}</small>` : ''}</td>
<td><small>${i.uses} of ${i.maxUses}</small></td>
<td><small>${relative(i.expiresAt, now)}</small></td>
<td><form method="post" action="/admin/invite/revoke"><input type="hidden" name="id" value="${esc(i.id)}"><button type="submit" class="btn-danger btn-sm">Revoke</button></form></td></tr>`
        )
        .join('')}</table>`
    : '<p class="muted">No open links.</p>'
  const radio = (r: RoleName, checked: boolean): string =>
    `<label class="radio"><input type="radio" name="role" value="${r}"${checked ? ' checked' : ''}><span><b>${ROLE_LABEL[r]}</b><small>${ROLE_SUMMARY[r]}</small></span></label>`
  return page(
    'Accounts',
    `<h1>Accounts</h1>
<p>Everyone who can sign in to this LocalClaude. Each person gets their own username, password and authenticator.</p>
${notice(o.notice)}${err(o.error)}
${
  o.newLink
    ? `<div class="ok" role="status"><b>${esc(o.newLink.label)}</b><br><small>Copy it now and send it to them. It's only shown once.</small><input type="text" readonly value="${esc(o.newLink.url)}" aria-label="Link" id="new-link"></div>`
    : ''
}
<table class="users"><tr><th>Person</th><th>Role</th><th>Activity</th><th></th></tr>${users}</table>

<h2>Invite someone</h2>
<p>Make a link they open to choose a username, password and authenticator.</p>
<form method="post" action="/admin/invite" autocomplete="off">
${radio('member', true)}${radio('guest', false)}${radio('admin', false)}
<div class="grid">
<div><label for="ttl">Link works for</label><select id="ttl" name="ttl"><option value="1h">1 hour</option><option value="1d">1 day</option><option value="7d" selected>7 days</option><option value="30d">30 days</option></select></div>
<div><label for="uses">Can be used</label><select id="uses" name="uses"><option value="1" selected>Once</option><option value="5">5 times</option><option value="25">25 times</option></select></div>
<div><label for="access">Account lasts</label><select id="access" name="access"><option value="0" selected>Until removed</option><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option></select></div>
</div>
<label for="note">Note <span class="muted">(who it's for, only you see it)</span></label>
<input id="note" name="note" type="text" class="plain" maxlength="80" placeholder="e.g. Laptop at work, or Priya">
<button type="submit">Create link</button>
</form>
<p class="muted" style="margin-top:12px;font-size:13px">Anyone who can chat can ask Claude to read files or run commands on this server (Claude asks first unless a chat allows it). Only invite people you trust with that.</p>

<h2>Open links</h2>
${invites}
<p style="margin-top:24px"><a href="/account">Your account</a> · <a href="/">Back to LocalClaude</a></p>`,
    true
  )
}

export function removeUserPage(u: { id: string; username: string; name: string }): string {
  return page(
    'Remove account',
    `<h1>Remove ${esc(u.name)}?</h1>
<p><b>${esc(u.username)}</b> is signed out everywhere and can't sign in again. Chats they started stay, and move to the shared space that admins and members see.</p>
<form method="post" action="/admin/user"><input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="action" value="remove">
<button type="submit" style="background:var(--err)">Remove account</button></form>
<form method="get" action="/admin"><button type="submit" class="secondary">Cancel</button></form>`
  )
}
