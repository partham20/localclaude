// The browser version's own pages: first-time setup, sign-in and account. Plain HTML forms, no scripts.
import { FEATURE_GROUPS, FEATURES, GUARD_CHOICES, type FeatureKey, type GuardOverride } from '../../shared/features'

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
<title>${esc(title)} · Photon</title>
<style>
:root{--bg:#faf9f5;--card:#fff;--text:#2b2a27;--muted:#76746d;--accent:#c2603e;--border:rgba(0,0,0,.12);--err:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#151515;--card:#1d1d1d;--text:#e8e6df;--muted:#a19f97;--accent:#d97757;--border:rgba(255,255,255,.14);--err:#f28b82}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
input[type=radio],input[type=checkbox]{accent-color:var(--accent)}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:16px}
main{width:100%;max-width:400px;background:var(--card);border:1px solid var(--border);border-radius:16px;padding:28px;overflow-x:auto}
@media (max-width:480px){body{padding:10px}main{padding:20px 16px}}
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
.err:empty{display:none}
.or{display:flex;align-items:center;gap:10px;color:var(--muted);font-size:13px;margin:18px 0 -8px}
.or::before,.or::after{content:"";flex:1;border-top:1px solid var(--border)}
[hidden]{display:none!important}
.qr{display:flex;justify-content:center;margin:12px 0;background:#fff;border-radius:12px;padding:8px}
.qr svg{width:200px;height:200px}
.secret{font:13px ui-monospace,monospace;word-break:break-all;background:rgba(128,128,128,.12);padding:8px;border-radius:8px}
.mark{font-weight:700;color:var(--accent);margin-bottom:14px;font-size:14px;letter-spacing:.02em}
table{width:100%;font-size:13px;border-collapse:collapse;margin-top:8px}
td{padding:6px 4px;border-top:1px solid var(--border);vertical-align:top;overflow-wrap:anywhere}
a{color:var(--accent)}
main.wide{max-width:880px}
.narrow{max-width:440px}
h2{font-size:16px;margin:28px 0 6px}
select{padding:8px 10px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:inherit;font:inherit;font-size:14px}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.row form{margin:0}
.btn-sm{width:auto;margin:0;padding:6px 12px;font-size:13px;border-radius:8px}
.btn-danger{background:transparent;color:var(--err);border:1px solid var(--border)}
.badge{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;padding:2px 7px;border-radius:999px;background:rgba(128,128,128,.14);color:var(--muted)}
.badge.admin{background:rgba(194,96,62,.14);color:var(--accent)}ol.codes{columns:2;font-size:16px;margin:10px 0 0;padding-left:22px}ol.codes code{letter-spacing:.06em}.badge.super{background:var(--accent);color:#fff}
.badge.off{background:rgba(179,38,30,.12);color:var(--err)}
.badge.on{background:rgba(46,125,50,.14);color:#2e7d32}
.tabs{display:flex;gap:4px;overflow-x:auto;margin:4px 0 8px;border-bottom:1px solid var(--border)}
.tabs a{padding:8px 12px;text-decoration:none;color:var(--muted);font-weight:600;border-bottom:2px solid transparent;margin-bottom:-1px}
.tabs a[aria-current]{color:var(--text);border-bottom-color:var(--accent)}
input.small-input{width:150px;padding:6px 10px;font-size:14px;border-radius:8px}
button.primary{background:var(--accent);color:#fff}
table.pending{background:rgba(194,96,62,.06);border-radius:10px}
h3{font-size:14px;margin:18px 0 4px}
.small{font-size:13px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:12px 0}
.card{border:1px solid var(--border);border-radius:12px;padding:12px}
.card-label{font-size:12px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.card-num{font-size:26px;font-weight:700;margin:2px 0}
.chart{width:100%;height:auto;margin:8px 0;color:var(--accent)}
.chart .bar{fill:var(--accent)}
.chart .base{stroke:var(--border)}
.chart .axis{fill:var(--muted);font-size:10px}
.pills{display:flex;gap:6px}
.pills a{padding:5px 12px;border:1px solid var(--border);border-radius:999px;text-decoration:none;color:var(--muted);font-size:13px}
.pills a[aria-current]{background:var(--accent);border-color:var(--accent);color:#fff}
.bars{margin:8px 0}
.dlist{list-style:none;padding:0;margin:8px 0}
.dlist>li{border-top:1px solid var(--border);padding:12px 0}
.dlist>li:last-child{border-bottom:1px solid var(--border)}
.dhead{display:flex;gap:12px;justify-content:space-between;align-items:flex-start}
.dname{font-weight:600}
.dnums{text-align:right;white-space:nowrap;font-size:14px}
.dnums b{font-size:16px}
.share{height:4px;border-radius:2px;background:rgba(128,128,128,.14);overflow:hidden;margin-top:8px}
.share>span{display:block;height:100%;background:var(--accent);opacity:.55}
.dlist details{margin-top:6px;font-size:14px}
.dlist summary{cursor:pointer;color:var(--accent);font-size:13px}
.dlist .quota{margin-top:6px}
@media (max-width:520px){.dhead{flex-direction:column;gap:4px}.dnums{text-align:left}}
.qbar{margin:6px 0;font-size:13px}
.qrow{display:flex;justify-content:space-between;gap:8px}
@media (hover:none) and (pointer:coarse){select,input.small-input{font-size:16px}}
.track{height:6px;border-radius:3px;background:rgba(128,128,128,.18);overflow:hidden;margin-top:3px}
.fill{height:100%;background:var(--accent)}
.fill.near,.qrow .near{background:#d39e00;color:#9a7300}
.qrow .near{background:none}
.fill.over{background:var(--err)}
.qrow .over{color:var(--err);font-weight:600}
.grid4{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:4px 12px;align-items:end}
.grid4 input{padding:8px 10px;font-size:14px}
.muted{color:var(--muted)}
.ok{background:rgba(46,125,50,.1);border:1px solid rgba(46,125,50,.35);border-radius:12px;padding:12px;margin:12px 0}
.ok input{width:100%;margin-top:8px;font:13px ui-monospace,monospace;padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:inherit}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:4px 16px}
.radio{display:flex;gap:8px;align-items:flex-start;font-weight:400;font-size:14px;margin:8px 0;padding:10px;border:1px solid var(--border);border-radius:10px}
.radio input{margin-top:4px}
.radio small{display:block;color:var(--muted)}
input[type=text].plain{letter-spacing:normal}
tr.bad td:first-child{box-shadow:inset 3px 0 0 var(--err)}
.bad-label{color:var(--err);font-weight:600}
.warn{background:rgba(179,38,30,.08);border:1px solid rgba(179,38,30,.35);border-radius:12px;padding:12px;margin:12px 0}
.filters{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin:12px 0}
.filters label{margin:0 0 4px;font-size:12px}
.filters button{width:auto;margin:0;padding:8px 14px;font-size:14px}
.pager{display:flex;gap:12px;justify-content:space-between;align-items:center;margin:12px 0;font-size:14px}
td.when{white-space:nowrap;color:var(--muted)}
th{text-align:left;font-size:12px;color:var(--muted);font-weight:600;padding:6px 4px}
@media (max-width:520px){th{display:none}.row{margin-top:6px}}
@media (max-width:520px){body{align-items:flex-start;padding:max(24px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left))}main{background:transparent;border:0;padding:12px 0}h1{font-size:26px}input[type=password],input[type=text]{padding:13px 14px;border-radius:12px}button{padding:14px;border-radius:12px;font-size:16px}td{display:block;border-top:0;padding:2px 0}tr{display:block;border-top:1px solid var(--border);padding:8px 0}}
</style>
</head>
<body><main${wide ? ' class="wide"' : ''}><div class="mark">Photon</div>${body}</main></body>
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

/** "in 3 days", "in 5 hours", "2 days ago", "just now" */
export function relative(t: number, now = Date.now()): string {
  const diff = t - now
  const abs = Math.abs(diff)
  if (diff <= 0 && abs < 60_000) return 'just now'
  const unit = abs >= 86_400_000 ? ['day', 86_400_000] : abs >= 3_600_000 ? ['hour', 3_600_000] : ['minute', 60_000]
  const n = Math.max(1, Math.round(abs / (unit[1] as number)))
  const s = `${n} ${unit[0]}${n === 1 ? '' : 's'}`
  return diff >= 0 ? `in ${s}` : `${s} ago`
}

const codeField = (autofocus = false, backup = false): string =>
  `<label for="code">Authenticator code</label>
<input id="code" class="code" name="code" type="text" inputmode="numeric" pattern="${backup ? '[0-9 \\-]{6,12}' : '[0-9 ]{6,7}'}" maxlength="${backup ? 12 : 7}" autocomplete="one-time-code" required${autofocus ? ' autofocus' : ''}>${
    backup ? '\n<p class="muted small" style="margin-top:6px">Phone not with you? Type one of your backup codes here instead.</p>' : ''
  }`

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
${codeField(false, true)}
<label class="check"><input type="checkbox" id="shared" name="shared" value="1"> This is a shared or public computer (sign out after 30 minutes idle, or when the browser closes)</label>
${err(error)}
<button type="submit">Sign in</button>
</form>
<div id="passkey" hidden><div class="or">or</div><button type="button" class="secondary" id="pk-signin">Sign in with a passkey</button><div class="err" id="pk-err" role="alert"></div></div>
<script src="/auth.js" defer></script>
<p style="margin-top:18px;font-size:13px">Set up Photon before it had usernames? Yours is <b>admin</b>.</p>`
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
<p>This Photon has no account yet. Enter the setup code from the server's log, then choose your sign-in. You'll be its admin and can invite others afterwards.</p>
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
<p>${o.inviter ? esc(o.inviter) + ' invited you' : "You've been invited"} to this Photon with ${what}.${o.accessDays ? ` The account works for ${o.accessDays} day${o.accessDays === 1 ? '' : 's'}.` : ''}</p>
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

export function accountPage(o: {
  user: { username: string; name: string; role: RoleName; expiresAt?: number }
  devices: DeviceRow[]
  usage?: { today: UsageTotalsView; month: UsageTotalsView; bars: QuotaBar[]; devices: DeviceUsageRow[]; admin: boolean; plan?: PlanShareView }
  activity?: AuditRow[]
  passkeys?: PasskeyRow[]
  backup?: { left: number; madeAt?: number; fresh?: string[] }
  /** "Set up your authenticator again": offered to everyone; with a passkey too when they have one */
  authenticator?: { passkey: boolean }
  sync?: SyncSection
  apps?: SyncSection
  notice?: string
  error?: string
  now?: number
}): string {
  const now = o.now ?? Date.now()
  const u = o.user
  return page(
    'Account',
    `<h1>${esc(u.name)}</h1>
<p><b>${esc(u.username)}</b> · <span class="badge ${u.role === 'admin' ? 'admin' : ''}">${ROLE_LABEL[u.role]}</span>${u.expiresAt ? ` · works until ${when(u.expiresAt)}` : ''}</p>
${notice(o.notice)}
${u.role === 'admin' ? '<p><a href="/admin">Accounts and invite links</a></p>' : ''}
<h2>Your devices</h2>
<p>Browsers you've signed in from. Name them so you can tell them apart, and sign out any you don't use.</p>
${myDevices(o.devices, now)}
${o.passkeys ? myPasskeys(o.passkeys, now) : ''}
${o.authenticator ? myAuthenticator(o.authenticator) : ''}
${o.backup ? myBackupCodes(o.backup, now) : ''}
${o.sync ? mySyncKeys(o.sync, now) : ''}
${o.apps ? myAppKeys(o.apps, now) : ''}
${o.usage ? myUsage(o.usage, now) : ''}
${
  o.activity
    ? `<h2>Recent activity</h2>
<p>Sign-ins to your account and changes to it. If you see one that wasn't you, change your password and sign out the device.</p>
${activityTable(o.activity, false, now)}`
    : ''
}
<div class="narrow">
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
</div>
<p style="margin-top:20px"><a href="/">Back to Photon</a></p>`,
    true
  )
}

// ---------------------------------------------------------------- the authenticator app
function myAuthenticator(a: { passkey: boolean }): string {
  return `<h2>Authenticator app</h2>
<p>Lost your phone, or moved to a new one? Set up your authenticator again here without a code from the old one. Confirm it's you with your password${a.passkey ? ' or a passkey' : ''}, then scan a new QR code. The old app stops working, you get new backup codes, and your other browsers are told.</p>
<form method="post" action="/account/totp/start" class="narrow" id="totp-reset" autocomplete="off">
<label for="ta-pw">Password</label>
<input id="ta-pw" name="password" type="password" autocomplete="current-password" required>
<button type="submit" class="secondary">Set up authenticator again</button>
</form>
${a.passkey ? '<div id="totp-pk-box" class="narrow" hidden><div class="or">or</div><button type="button" class="secondary" id="totp-pk">Confirm with a passkey</button><div class="err" id="totp-pk-err" role="alert"></div></div>' : ''}`
}

/** The new authenticator's QR code, while signed in (the old one is lost or replaced). */
export function newTotpPage(qrSvg: string, secret: string, minutesLeft: number, error?: string): string {
  return page(
    'New authenticator',
    `<h1>Add your new authenticator</h1>
<p>Scan this with the authenticator app on your new phone, then type the code it shows. Until you do, your old authenticator keeps working.</p>
<div class="qr">${qrSvg}</div>
<p>Can't scan? Enter this key:</p>
<div class="secret">${esc(secret.replace(/(.{4})/g, '$1 ').trim())}</div>
<form method="post" action="/account/totp" autocomplete="off">
<label for="code">Code from the new app</label>
<input id="code" class="code" name="code" type="text" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required autofocus>
${err(error)}
<button type="submit">Use this authenticator</button>
</form>
<p class="muted small" style="margin-top:14px">This page works for ${minutesLeft} more minute${minutesLeft === 1 ? '' : 's'}. <a href="/account">Cancel</a></p>`
  )
}

// ---------------------------------------------------------------- backup codes
function myBackupCodes(b: { left: number; madeAt?: number; fresh?: string[] }, now: number): string {
  const fresh = b.fresh
    ? `<div class="ok" id="backup-codes"><b>Your new backup codes.</b> Save them now (screenshot, print, or your password manager); they won’t be shown again. Each works once, in place of the authenticator code.
<ol class="codes">${b.fresh.map((c) => `<li><code>${esc(c)}</code></li>`).join('')}</ol></div>`
    : ''
  const state = b.fresh
    ? ''
    : b.left
      ? `<p><b>${b.left} of 10 left</b>, made ${relative(b.madeAt ?? now, now)}.${b.left <= 3 ? ' Make new ones soon.' : ''}</p>`
      : '<p><b>You have no backup codes.</b> Make some while your phone is with you.</p>'
  return `<h2>Backup codes</h2>
<p>For when your authenticator phone isn’t with you: sign in with your password and one of these instead of the 6-digit code. Each works once. Making new ones ends the old ones.</p>
${fresh}${state}
<form method="post" action="/account/backup-codes" class="narrow" autocomplete="off">
<label for="bc-pw">Password</label>
<input id="bc-pw" name="password" type="password" autocomplete="current-password" required>
<label for="bc-code">Authenticator code</label>
<input id="bc-code" class="code" name="code" type="text" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required>
<button type="submit" class="secondary">${b.left ? 'Make new backup codes' : 'Make backup codes'}</button>
</form>`
}

// ---------------------------------------------------------------- desktop app sync
export interface SyncSection {
  keys: { id: string; name: string; createdAt: number; lastUsedAt?: number }[]
  /** a key just made: shown this once */
  fresh?: { key: string; name: string }
  /** this server's address, to paste in the desktop app */
  address?: string
}

function mySyncKeys(o: SyncSection, now: number): string {
  const fresh = o.fresh
    ? `<div class="ok" id="sync-key"><b>Sync key for ${esc(o.fresh.name)}.</b> In the desktop app, open Settings → Sync and paste it with this server's address${o.address ? ` (<code>${esc(o.address)}</code>)` : ''}. It won’t be shown again.
<p><code class="secret">${esc(o.fresh.key)}</code></p></div>`
    : ''
  const list = o.keys.length
    ? `<table class="passkeys">${o.keys
        .map(
          (k) => `<tr><td><b>${esc(k.name)}</b><br><small class="muted">Made ${relative(k.createdAt, now)} · ${k.lastUsedAt ? 'last synced ' + relative(k.lastUsedAt, now) : 'not used yet'}</small></td>
<td><form method="post" action="/account/sync-key">${hidden('id', k.id)}${hidden('action', 'revoke')}<button type="submit" class="btn-danger btn-sm">Revoke</button></form></td></tr>`
        )
        .join('')}</table>`
    : ''
  return `<h2 id="sync">Desktop app sync</h2>
<p>Keep your chats the same in the desktop app and here. Easiest: in the desktop app, open Settings → Sync and choose <b>Sign in with your browser</b>. Or make a key here and paste it there. A key can only reach your own chats, and only for syncing them.</p>
${fresh}${list}
<form method="post" action="/account/sync-key" class="narrow" autocomplete="off">
${hidden('action', 'create')}
<label for="sk-name">Name</label>
<input id="sk-name" name="name" type="text" class="plain" maxlength="60" placeholder="For example: Work laptop">
<label for="sk-code">Authenticator code</label>
<input id="sk-code" class="code" name="code" type="text" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required>
<button type="submit" class="secondary">Make a sync key</button>
</form>`
}

// ---------------------------------------------------------------- the VS Code extension and the command line
function myAppKeys(o: SyncSection, now: number): string {
  const fresh = o.fresh
    ? `<div class="ok" id="app-key"><b>App key for ${esc(o.fresh.name)}.</b> Paste it with this server's address${o.address ? ` (<code>${esc(o.address)}</code>)` : ''} when Photon for VS Code (<i>Photon: Sign in</i>) or the command line (<code>photon login</code>) asks. It won’t be shown again.
<p><code class="secret">${esc(o.fresh.key)}</code></p></div>`
    : ''
  const list = o.keys.length
    ? `<table class="passkeys">${o.keys
        .map(
          (k) => `<tr><td><b>${esc(k.name)}</b><br><small class="muted">Made ${relative(k.createdAt, now)} · ${k.lastUsedAt ? 'last used ' + relative(k.lastUsedAt, now) : 'not used yet'}</small></td>
<td><form method="post" action="/account/app-key">${hidden('id', k.id)}${hidden('action', 'revoke')}<button type="submit" class="btn-danger btn-sm">Revoke</button></form></td></tr>`
        )
        .join('')}</table>`
    : ''
  return `<h2 id="apps">Apps: VS Code and the command line</h2>
<p>Use Photon from VS Code or a terminal. Make a key for each place you use it. An app key works like you signed in here: your chats, with the same limits, so keep it secret and revoke any you don't use.</p>
${fresh}${list}
<form method="post" action="/account/app-key" class="narrow" autocomplete="off">
${hidden('action', 'create')}
<label for="ak-name">Name</label>
<input id="ak-name" name="name" type="text" class="plain" maxlength="60" placeholder="For example: VS Code on my laptop">
<label for="ak-code">Authenticator code</label>
<input id="ak-code" class="code" name="code" type="text" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required>
<button type="submit" class="secondary">Make an app key</button>
</form>`
}

// ---------------------------------------------------------------- passkeys
export interface PasskeyRow {
  id: string
  name: string
  createdAt: number
  lastUsedAt?: number
}

function myPasskeys(keys: PasskeyRow[], now: number): string {
  const list = keys.length
    ? `<table class="passkeys">${keys
        .map(
          (k) => `<tr data-passkey="${esc(k.name)}"><td><b>${esc(k.name)}</b><br><small class="muted">Added ${relative(k.createdAt, now)} · ${k.lastUsedAt ? 'last used ' + relative(k.lastUsedAt, now) : 'not used yet'}</small></td>
<td><div class="row">
<form method="post" action="/account/passkey" class="row">${hidden('id', k.id)}${hidden('action', 'rename')}<input type="text" name="name" class="plain small-input" maxlength="60" placeholder="New name" aria-label="New name for ${esc(k.name)}"><button type="submit" class="secondary btn-sm">Rename</button></form>
<form method="post" action="/account/passkey">${hidden('id', k.id)}${hidden('action', 'remove')}<button type="submit" class="btn-danger btn-sm">Remove</button></form>
</div></td></tr>`
        )
        .join('')}</table>`
    : ''
  return `<h2>Passkeys</h2>
<p>Sign in with your fingerprint, face or device PIN instead of a password and code. A passkey stays on your device (or in your password manager) and only works on this address.</p>
${list}
<form id="pk-add" class="narrow" autocomplete="off">
<label for="pk-name">Name</label>
<input id="pk-name" type="text" class="plain" maxlength="60" placeholder="For example: Work laptop">
<label for="pk-code">Authenticator code</label>
<input id="pk-code" class="code" type="text" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7" autocomplete="one-time-code" required>
<div class="err" id="pk-add-err" role="alert"></div>
<button type="submit" class="secondary">Add a passkey</button>
</form>
<p id="pk-unsupported" class="muted" hidden>This browser can't make passkeys.</p>
<noscript><p class="muted">Adding a passkey needs JavaScript.</p></noscript>
<script src="/auth.js" defer></script>`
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
  passkeys?: number
  isYou: boolean
  superAdmin?: boolean
  /** the first admin: always an admin and a super admin */
  owner?: boolean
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
  admin: 'Accounts, sign-ins and server settings, with their own chats and projects.',
  member: 'Their own chats, projects and memory, and chats shared with them. Can’t change sign-ins, keys, server settings or accounts.',
  guest: 'Only the chats they start and chats shared with them. No projects or memory.'
}

function status(u: AdminUserRow, now: number): string {
  if (u.disabled) return '<span class="badge off">Turned off</span>'
  if (u.expiresAt && u.expiresAt <= now) return '<span class="badge off">Expired</span>'
  if (u.expiresAt) return `<span class="muted">Ends ${relative(u.expiresAt, now)}</span>`
  return '<span class="muted">Active</span>'
}

export function adminPage(o: { users: AdminUserRow[]; invites: AdminInviteRow[]; pendingDevices?: number; viewerIsSuper?: boolean; newLink?: { url: string; label: string }; notice?: string; error?: string; now?: number }): string {
  const now = o.now ?? Date.now()
  const option = (r: RoleName, cur: RoleName): string => `<option value="${r}"${r === cur ? ' selected' : ''}>${ROLE_LABEL[r]}</option>`
  const users = o.users
    .map(
      (u) => `<tr data-user="${esc(u.username)}">
<td><b>${esc(u.name)}</b>${u.isYou ? ' <span class="muted">(you)</span>' : ''}<br><small class="muted">${esc(u.username)}</small></td>
<td><span class="badge ${u.role === 'admin' ? 'admin' : ''}">${ROLE_LABEL[u.role]}</span>${u.superAdmin ? ` <span class="badge super" title="Sees and can do everything in every chat and project">Super admin${u.owner ? ' · owner' : ''}</span>` : ''}<br>${status(u, now)}</td>
<td><small class="muted">${u.lastLoginAt ? 'signed in ' + relative(u.lastLoginAt, now) : 'never signed in'}<br>${u.sessions} browser${u.sessions === 1 ? '' : 's'}${u.passkeys ? ` · ${u.passkeys} passkey${u.passkeys === 1 ? '' : 's'}` : ''}</small></td>
<td><div class="row">
<form method="post" action="/admin/user" class="row"><input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="action" value="role">
<select name="role" aria-label="Role for ${esc(u.username)}">${option('admin', u.role)}${option('member', u.role)}${option('guest', u.role)}</select>
<button type="submit" class="secondary btn-sm">Save</button></form>
${
  u.isYou
    ? ''
    : `<form method="post" action="/admin/user"><input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="action" value="${u.disabled ? 'enable' : 'disable'}"><button type="submit" class="secondary btn-sm">${u.disabled ? 'Turn on' : 'Turn off'}</button></form>`
}
${u.sessions && !u.isYou ? `<form method="post" action="/admin/user"><input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="action" value="signout"><button type="submit" class="secondary btn-sm">Sign out</button></form>` : ''}
<form method="post" action="/admin/user"><input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="action" value="reset"><button type="submit" class="secondary btn-sm" title="A one-time link to choose a new password and authenticator">Reset link</button></form>
${
  o.viewerIsSuper && u.role === 'admin' && !u.owner
    ? `<form method="post" action="/admin/user"><input type="hidden" name="id" value="${esc(u.id)}"><input type="hidden" name="action" value="${u.superAdmin ? 'unsuper' : 'super'}"><button type="submit" class="secondary btn-sm">${u.superAdmin ? 'Remove super admin' : 'Make super admin'}</button></form>`
    : ''
}
${u.isYou || u.owner ? '' : `<a class="btn-sm" href="/admin/remove?id=${encodeURIComponent(u.id)}">Remove…</a>`}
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
${adminNav('people', o.pendingDevices ?? 0)}
<p>Everyone who can sign in to this Photon. Each person gets their own username, password and authenticator.</p>
<p class="muted small">Chats are private to whoever started them. A <b>super admin</b> can turn on <i>Show everyone’s chats</i> in their account menu. While it’s on, like sudo, they can open and do everything in every chat and project, and each time they use someone else’s chat it’s kept in Activity. With it off they’re an admin like any other. The first admin is the server’s owner and always a super admin; only super admins can make or change other super admins.</p>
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
<p style="margin-top:24px"><a href="/account">Your account</a> · <a href="/">Back to Photon</a></p>`,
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

// ---------------------------------------------------------------- devices
export interface DeviceRow {
  id: string
  name: string
  /** "Chrome on Windows" when the owner renamed it */
  detail: string
  ip: string
  /** "Chennai, India", "Tailscale", "Local network", or empty */
  place?: string
  firstSeen: number
  lastSeen: number
  status: 'approved' | 'pending' | 'blocked'
  sessions: number
  online: boolean
  current: boolean
  /** admin list: whose it is */
  owner?: string
}

function deviceStatus(d: DeviceRow, now: number): string {
  if (d.status === 'pending') return '<span class="badge admin">Waiting for approval</span>'
  if (d.status === 'blocked') return '<span class="badge off">Blocked</span>'
  if (d.online) return '<span class="badge on">Online now</span>'
  return `<span class="muted">${d.sessions ? 'Signed in' : 'Signed out'} · last used ${relative(d.lastSeen, now)}</span>`
}

const hidden = (name: string, value: string): string => `<input type="hidden" name="${name}" value="${esc(value)}">`

/** Your own devices, on the account page. */
function myDevices(devices: DeviceRow[], now: number): string {
  if (!devices.length) return '<p class="muted">No devices yet.</p>'
  return `<table class="devices">${devices
    .map(
      (d) => `<tr data-device="${esc(d.id)}"><td><b>${esc(d.name)}</b>${d.current ? ' <span class="muted">(this one)</span>' : ''}<br><small class="muted">${d.name === d.detail ? '' : esc(d.detail) + ' · '}${d.place ? esc(d.place) + ' · ' : ''}${esc(d.ip)}</small><br><small>${deviceStatus(d, now)}</small></td>
<td><div class="row">
<form method="post" action="/account/device" class="row">${hidden('id', d.id)}${hidden('action', 'rename')}<input type="text" name="name" class="plain small-input" maxlength="60" placeholder="Name it" aria-label="Name for ${esc(d.name)}" value="${esc(d.name === d.detail ? '' : d.name)}"><button type="submit" class="secondary btn-sm">Rename</button></form>
${d.sessions && !d.current ? `<form method="post" action="/account/device">${hidden('id', d.id)}${hidden('action', 'signout')}<button type="submit" class="secondary btn-sm">Sign out</button></form>` : ''}
</div></td></tr>`
    )
    .join('')}</table>`
}

export function pendingPage(o: { device: string; username: string; app?: string }): string {
  return page(
    'Waiting for approval',
    `<meta http-equiv="refresh" content="10">
<h1>Waiting for approval</h1>
<p>This Photon lets new devices in only after an admin approves them. An admin can see <b>${esc(o.device)}</b> (signed in as <b>${esc(o.username)}</b>) under Accounts, Devices.</p>
<p>This page checks again every 10 seconds and ${o.app ? `carries on signing in <b>${esc(o.app)}</b>` : 'opens Photon'} once you're approved.</p>
<form method="post" action="/logout"><button type="submit" class="secondary">Cancel and sign out</button></form>`
  )
}

const adminNavFull = (cur: 'people' | 'devices' | 'features' | 'usage' | 'activity' | 'server', pending: number): string =>
  `<nav class="tabs"><a href="/admin"${cur === 'people' ? ' aria-current="page"' : ''}>People</a><a href="/admin/devices"${cur === 'devices' ? ' aria-current="page"' : ''}>Devices${pending ? ` <span class="badge admin">${pending} waiting</span>` : ''}</a><a href="/admin/features"${cur === 'features' ? ' aria-current="page"' : ''}>Features</a><a href="/admin/usage"${cur === 'usage' ? ' aria-current="page"' : ''}>Usage</a><a href="/admin/activity"${cur === 'activity' ? ' aria-current="page"' : ''}>Activity</a><a href="/admin/server"${cur === 'server' ? ' aria-current="page"' : ''}>Server</a></nav>`
const adminNav = adminNavFull

export interface RulesView {
  approveNewDevices: boolean
  idleHours: number
  maxDays: number
  sharedIdleMinutes: number
  choices: { idleHours: number[]; maxDays: number[]; sharedIdleMinutes: number[] }
}

const hoursLabel = (h: number): string => (h % 24 === 0 ? `${h / 24} day${h === 24 ? '' : 's'}` : `${h} hour${h === 1 ? '' : 's'}`)
const minutesLabel = (m: number): string => (m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minutes`)

export function adminDevicesPage(o: { devices: DeviceRow[]; rules: RulesView; notice?: string; error?: string; now?: number }): string {
  const now = o.now ?? Date.now()
  const pending = o.devices.filter((d) => d.status === 'pending')
  const btn = (d: DeviceRow, action: string, label: string, cls = 'secondary'): string =>
    `<form method="post" action="/admin/device">${hidden('id', d.id)}${hidden('action', action)}<button type="submit" class="${cls} btn-sm">${label}</button></form>`
  const row = (d: DeviceRow): string => `<tr data-device="${esc(d.id)}" data-owner="${esc(d.owner ?? '')}">
<td><b>${esc(d.name)}</b>${d.current ? ' <span class="muted">(this one)</span>' : ''}${d.name === d.detail ? '' : `<br><small class="muted">${esc(d.detail)}</small>`}</td>
<td>${esc(d.owner ?? '')}</td>
<td><small>${d.place ? `${esc(d.place)}<br>` : ''}${esc(d.ip)}<br><span class="muted">first seen ${relative(d.firstSeen, now)}</span></small></td>
<td><small>${deviceStatus(d, now)}</small></td>
<td><div class="row">
${d.status === 'pending' ? btn(d, 'approve', 'Approve', 'primary') : ''}
${d.status === 'blocked' ? btn(d, 'unblock', 'Unblock') : d.current ? '' : btn(d, 'block', 'Block', 'btn-danger')}
${d.sessions && !d.current && d.status !== 'blocked' ? btn(d, 'signout', 'Sign out') : ''}
${d.current ? '' : btn(d, 'forget', 'Forget')}
</div></td></tr>`
  const sel = (name: string, values: number[], cur: number, label: (v: number) => string): string =>
    `<select id="${name}" name="${name}">${values.map((v) => `<option value="${v}"${v === cur ? ' selected' : ''}>${label(v)}</option>`).join('')}</select>`
  const r = o.rules
  return page(
    'Devices',
    `<h1>Accounts</h1>
${adminNav('devices', pending.length)}
${notice(o.notice)}${err(o.error)}
${
  pending.length
    ? `<h2>Waiting for approval</h2><p>These devices signed in with the right password and code, and wait for you before they can use Photon.</p><table class="pending">${pending.map(row).join('')}</table>`
    : ''
}
<h2>All devices</h2>
<p>Every browser someone has signed in from. <b>Sign out</b> ends its sessions; <b>Forget</b> also makes it count as a new device next time; <b>Block</b> stops it signing in again.</p>
<table><tr><th>Device</th><th>Person</th><th>Address</th><th>Status</th><th></th></tr>${o.devices.filter((d) => d.status !== 'pending').map(row).join('')}</table>
<form method="post" action="/admin/signout-others"><button type="submit" class="secondary">Sign out everyone except this browser</button></form>

<h2>Sign-in rules</h2>
<form method="post" action="/admin/rules" autocomplete="off">
<label class="check"><input type="checkbox" name="approveNewDevices" value="1"${r.approveNewDevices ? ' checked' : ''}> New devices need an admin's approval (admins' own devices are let in)</label>
<div class="grid">
<div><label for="idleHours">Sign out after unused for</label>${sel('idleHours', r.choices.idleHours, r.idleHours, hoursLabel)}</div>
<div><label for="maxDays">Sign out after at most</label>${sel('maxDays', r.choices.maxDays, r.maxDays, (v) => hoursLabel(v * 24))}</div>
<div><label for="sharedIdleMinutes">Shared computers: unused for</label>${sel('sharedIdleMinutes', r.choices.sharedIdleMinutes, r.sharedIdleMinutes, minutesLabel)}</div>
</div>
<button type="submit">Save rules</button>
</form>
<p style="margin-top:24px"><a href="/account">Your account</a> · <a href="/">Back to Photon</a></p>`,
    true
  )
}

// ---------------------------------------------------------------- usage
export interface UsageTotalsView {
  messages: number
  turns: number
  in: number
  out: number
  cost: number
}

export interface QuotaBar {
  label: string
  used: number
  limit: number
  unit: 'tokens' | 'usd' | 'pct'
}

const fmtPct = (n: number): string => (n > 0 && n < 1 ? n.toFixed(1) : String(Math.round(n))) + '%'

export const fmtTokens = (n: number): string => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k' : String(Math.round(n)))
export const fmtUsd = (n: number): string => (n === 0 ? '$0' : n < 0.01 ? '<$0.01' : Number.isInteger(n) ? '$' + n : '$' + n.toFixed(n < 10 ? 2 : n < 1000 ? 1 : 0))

function bars(list: QuotaBar[]): string {
  if (!list.length) return ''
  return `<div class="bars">${list
    .map((b) => {
      const pct = Math.min(100, Math.round((b.used / b.limit) * 100))
      const f = b.unit === 'usd' ? fmtUsd : b.unit === 'pct' ? fmtPct : fmtTokens
      return `<div class="qbar"><div class="qrow"><span>${esc(b.label)}</span><span class="${pct >= 100 ? 'over' : pct >= 80 ? 'near' : 'muted'}">${f(b.used)} of ${f(b.limit)} · ${pct}%</span></div><div class="track"><div class="fill${pct >= 100 ? ' over' : pct >= 80 ? ' near' : ''}" style="width:${pct}%"></div></div></div>`
    })
    .join('')}</div>`
}

function cards(t: UsageTotalsView, label: string): string {
  return `<div class="card"><div class="card-label">${esc(label)}</div><div class="card-num">${t.messages}</div><div class="muted small">messages · ${fmtTokens(t.in + t.out)} tokens · ${fmtUsd(t.cost)}</div></div>`
}

// ---------------------------------------------------------------- share of the Claude plan
export interface PlanShareCell {
  cost: number
  share: number
  planPct: number | null
}

export interface PlanShareRow {
  key: string
  label: string
  detail?: string
  current?: boolean
  by: { five_hour?: PlanShareCell; seven_day?: PlanShareCell }
}

export interface PlanShareView {
  /** false: the account's % used couldn't be read */
  available: boolean
  error?: string
  fetchedAt?: number
  subscription?: string | null
  windows: { key: 'five_hour' | 'seven_day'; label: string; utilization: number | null; resetsAt: number | null; total: number }[]
  /** admins: everyone who used the plan in either window */
  people?: PlanShareRow[]
  devices: PlanShareRow[]
  /** the account page: your own share */
  you?: PlanShareRow['by']
}

function untilText(t: number, now: number): string {
  const m = Math.max(0, Math.round((t - now) / 60_000))
  if (m < 60) return `${m} min`
  const h = Math.round(m / 60)
  return h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.round(h / 24)} days`
}

/** "40% of use · ≈25% of the plan" for one window. */
function shareCell(c: PlanShareCell | undefined): string {
  if (!c || !(c.share > 0)) return '<span class="muted">—</span>'
  const s = Math.round(c.share * 100)
  return `<b>${s}%</b> of use${c.planPct !== null ? `<br><small class="muted">≈${esc(fmtPct(c.planPct))} of the plan</small>` : ''}<div class="share" title="${s}% of what replies here cost in this window"><span style="width:${Math.min(100, s)}%"></span></div>`
}

/** One sentence: "This device used 40% of the 62% spent this week." */
function shareSentence(who: string, c: PlanShareCell | undefined, w: PlanShareView['windows'][number]): string {
  const when = w.key === 'five_hour' ? 'in the current 5 hours' : 'this week'
  if (!c || !(c.share > 0)) return `${who} haven’t used the plan ${when}.`
  return w.utilization !== null
    ? `${who} used <b>${Math.round(c.share * 100)}%</b> of the ${esc(fmtPct(w.utilization))} spent ${when} (about ${esc(fmtPct(c.planPct ?? 0))} of the plan).`
    : `${who} used <b>${Math.round(c.share * 100)}%</b> of what was spent here ${when}.`
}

/** "Share of the Claude plan": the account's 5-hour and weekly % used, and each person's and device's part of it. */
export function planShare(v: PlanShareView, o: { now: number; heading?: string; mine?: boolean }): string {
  const now = o.now
  const card = (w: PlanShareView['windows'][number]): string =>
    `<div class="card"><div class="card-label">${esc(w.label)}</div><div class="card-num">${w.utilization === null ? '—' : esc(fmtPct(w.utilization))}</div><div class="muted small">${w.utilization === null ? 'of the plan used: unknown' : 'of the plan used'}${w.resetsAt ? ` · resets in ${esc(untilText(w.resetsAt, now))}` : ''}<br>${fmtUsd(w.total)} here at API prices</div></div>`
  const table = (rows: PlanShareRow[], first: string): string =>
    rows.length
      ? `<table class="plan-share"><tr><th>${first}</th>${v.windows.map((w) => `<th>${esc(w.label)}</th>`).join('')}</tr>${rows
          .map(
            (r) =>
              `<tr data-plan-share="${esc(r.key || 'none')}"><td><b>${esc(r.label)}</b>${r.current ? ' <span class="muted small">(this one)</span>' : ''}${r.detail ? `<br><small class="muted">${esc(r.detail)}</small>` : ''}</td>${v.windows.map((w) => `<td>${shareCell(r.by[w.key])}</td>`).join('')}</tr>`
          )
          .join('')}</table>`
      : '<p class="muted">Nothing used the plan in these windows.</p>'
  const why = v.available
    ? ''
    : `<p class="warn small" role="status">Couldn’t read how much of the plan is used${v.error ? ` (${esc(v.error)})` : ''}, so only shares of the use here are shown. Claude reports it through a request it marks experimental.</p>`
  return `<h2 id="plan">${esc(o.heading ?? 'Share of the Claude plan')}</h2>
<p class="small muted" style="margin-top:0">Everyone here uses one Claude subscription. Claude only says how much of its limits the whole account has used; each share below is that part of what replies here cost at API prices, which follows the limits far better than token counts.</p>
${why}<div class="cards">${v.windows.map(card).join('')}</div>
${o.mine && v.you ? `<p>${v.windows.map((w) => shareSentence('You', v.you![w.key], w)).join('<br>')}</p>` : ''}
${v.people ? `<h3>By person</h3>${table(v.people, 'Person')}` : ''}
<h3>By device</h3>${table(v.devices, 'Device')}
<p class="muted small">The account’s % also counts Claude used outside Photon (claude.ai, Claude Code on your own computers), so “of the plan” figures are an upper estimate. Other engines (DeepSeek, OpenCode, Gemini, Codex) don’t use the plan and aren’t counted.</p>`
}

/** "Your usage" on the account page. */
export function myUsage(o: { today: UsageTotalsView; month: UsageTotalsView; bars: QuotaBar[]; devices?: DeviceUsageRow[]; admin?: boolean; plan?: PlanShareView }, now = Date.now()): string {
  return `<h2>Your usage</h2>
<div class="cards">${cards(o.today, 'Today')}${cards(o.month, 'This month')}</div>
${o.bars.length ? bars(o.bars) : '<p class="muted small">No limits are set for your account.</p>'}
${o.plan ? planShare(o.plan, { now, heading: 'Your share of the Claude plan', mine: true }) : ''}
${
  o.devices
    ? `<h3 id="by-device">By device</h3>
<p class="small muted" style="margin:0">What each of your devices used this month.${o.devices.some((d) => d.bars.length) ? ' Some have their own limits, on top of your account’s.' : ''}</p>
${deviceUsageList(o.devices, { period: 'this month', now, editLink: o.admin ? '/admin/usage#by-device' : undefined })}`
    : ''
}`
}

/** Inline SVG bar chart of tokens per day, no scripts. */
function dayChart(days: { day: number; tokens: number; cost: number; messages: number }[]): string {
  const W = 760
  const H = 160
  const max = Math.max(1, ...days.map((d) => d.tokens))
  const bw = W / days.length
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const label = (t: number): string => `${new Date(t).getUTCDate()} ${mon[new Date(t).getUTCMonth()]}`
  const step = Math.ceil(days.length / 8)
  const rects = days
    .map((d, i) => {
      const h = d.tokens ? Math.max(2, (d.tokens / max) * (H - 24)) : 0
      return `<g><title>${label(d.day)}: ${d.messages} messages, ${fmtTokens(d.tokens)} tokens, ${fmtUsd(d.cost)}</title>${h ? `<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - 18 - h).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="2" class="bar"/>` : `<rect x="${(i * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H - 18}" fill="transparent"/>`}${i % step === 0 ? `<text x="${(i === 0 ? 0 : i * bw + bw / 2).toFixed(1)}" y="${H - 4}" text-anchor="${i === 0 ? 'start' : 'middle'}" class="axis">${label(d.day)}</text>` : ''}</g>`
    })
    .join('')
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Tokens per day"><line x1="0" x2="${W}" y1="${H - 18}" y2="${H - 18}" class="base"/>${rects}<text x="0" y="10" class="axis">${fmtTokens(max)} tokens</text></svg>`
}

export interface UsageRow {
  key: string
  label: string
  detail?: string
  totals: UsageTotalsView
  bars?: QuotaBar[]
}

export interface QuotaForm {
  scope: string
  label: string
  quota: { dailyTokens?: number; dailyCost?: number; monthlyCost?: number; sessionPlanPct?: number; weeklyPlanPct?: number }
  inherited?: boolean
}

function quotaForm(f: QuotaForm): string {
  const v = (n?: number): string => (n ? String(n) : '')
  return `<form method="post" action="/admin/usage/quota" class="quota" autocomplete="off">${hidden('scope', f.scope)}
<div class="grid4">
<div><label>Tokens a day</label><input type="text" inputmode="numeric" name="dailyTokens" class="plain" placeholder="No limit" value="${v(f.quota.dailyTokens)}" aria-label="Tokens a day for ${esc(f.label)}"></div>
<div><label>$ a day</label><input type="text" inputmode="decimal" name="dailyCost" class="plain" placeholder="No limit" value="${v(f.quota.dailyCost)}" aria-label="Dollars a day for ${esc(f.label)}"></div>
<div><label>$ a month</label><input type="text" inputmode="decimal" name="monthlyCost" class="plain" placeholder="No limit" value="${v(f.quota.monthlyCost)}" aria-label="Dollars a month for ${esc(f.label)}"></div>
<div><label>% of plan, 5 hours</label><input type="text" inputmode="decimal" name="sessionPlanPct" class="plain" placeholder="No limit" value="${v(f.quota.sessionPlanPct)}" aria-label="Percent of the plan's 5-hour limit for ${esc(f.label)}"></div>
<div><label>% of plan, week</label><input type="text" inputmode="decimal" name="weeklyPlanPct" class="plain" placeholder="No limit" value="${v(f.quota.weeklyPlanPct)}" aria-label="Percent of the plan's weekly limit for ${esc(f.label)}"></div>
<div class="row" style="align-items:flex-end"><button type="submit" class="secondary btn-sm">Save</button>${(f.scope.startsWith('user:') || f.scope.startsWith('device:')) && !f.inherited ? `<button type="submit" name="inherit" value="1" class="secondary btn-sm">${f.scope.startsWith('device:') ? 'Use default' : 'Use role’s'}</button>` : ''}</div>
</div></form>`
}

/** One device on a "By device" list: who and where, its usage in the period, and its own limits. */
export interface DeviceUsageRow {
  /** device id, key:<app key id>, or '' (from before devices were counted) */
  key: string
  name: string
  /** "Chrome on Windows", "App key", … */
  detail: string
  place: string
  owner?: string
  lastSeen?: number
  current?: boolean
  online?: boolean
  status?: 'approved' | 'pending' | 'blocked'
  totals: UsageTotalsView
  today: UsageTotalsView
  /** this device's share of the period's tokens, 0 to 1 */
  share: number
  bars: QuotaBar[]
  /** admins: the device's limits form */
  quota?: QuotaForm
}

/** The "By device" list, as in Claude's settings: name and place, when it was last used, and what it used. */
export function deviceUsageList(rows: DeviceUsageRow[], o: { period: string; now: number; editLink?: string }): string {
  if (!rows.length) return '<p class="muted">No devices have been used in this period.</p>'
  return `<ul class="dlist">${rows
    .map((r) => {
      const where = [r.name === r.detail ? '' : r.detail, r.place, r.owner].filter((x): x is string => !!x).map(esc).join(' · ')
      const seen = r.status === 'pending' ? '<span class="badge admin">Waiting for approval</span>' : r.status === 'blocked' ? '<span class="badge off">Blocked</span>' : r.online ? '<span class="badge on">Online now</span>' : r.lastSeen ? `Last used ${esc(relative(r.lastSeen, o.now))}` : ''
      const t = r.totals
      return `<li data-device-usage="${esc(r.key || 'none')}"><div class="dhead"><div><div class="dname">${esc(r.name)}${r.current ? ' <span class="muted small">(this one)</span>' : ''}</div>${where ? `<div class="muted small">${where}</div>` : ''}<div class="muted small">${seen}</div></div>
<div class="dnums"><b>${fmtTokens(t.in + t.out)}</b> tokens<br><span class="muted small">${t.messages} message${t.messages === 1 ? '' : 's'} · ${fmtUsd(t.cost)} ${esc(o.period)}</span>${r.today.messages || r.today.in + r.today.out ? `<br><span class="muted small">today ${fmtTokens(r.today.in + r.today.out)} · ${fmtUsd(r.today.cost)}</span>` : ''}</div></div>
<div class="share" title="${Math.round(r.share * 100)}% of the estimated cost ${esc(o.period)}"><span style="width:${Math.round(Math.min(1, r.share) * 100)}%"></span></div>
${r.bars.length ? bars(r.bars) : ''}
${r.quota ? `<details${r.quota.inherited ? '' : ' open'}><summary>${r.quota.inherited ? (r.bars.length ? 'Limits for this device (uses the default for every device)' : 'Set limits for this device') : r.bars.length ? 'Limits for this device (own)' : 'No limits on this device (its own setting)'}</summary>${quotaForm(r.quota)}</details>` : ''}
</li>`
    })
    .join('')}</ul>${o.editLink ? `<p class="small"><a href="${esc(o.editLink)}">Set limits for each device</a></p>` : ''}`
}

export function adminUsagePage(o: {
  days: number
  pendingDevices: number
  totals: { today: UsageTotalsView; week: UsageTotalsView; range: UsageTotalsView }
  chart: { day: number; tokens: number; cost: number; messages: number }[]
  people: (UsageRow & { quota: QuotaForm })[]
  devices: DeviceUsageRow[]
  models: UsageRow[]
  roleQuotas: QuotaForm[]
  deviceDefault: QuotaForm
  plan?: PlanShareView
  now?: number
  rates: { engine: string; label: string; in: number; out: number }[]
  notice?: string
  error?: string
}): string {
  const table = (rows: UsageRow[], first: string): string =>
    rows.length
      ? `<table><tr><th>${first}</th><th>Messages</th><th>Tokens in</th><th>Tokens out</th><th>Est. cost</th></tr>${rows
          .map(
            (r) =>
              `<tr data-row="${esc(r.key)}"><td><b>${esc(r.label)}</b>${r.detail ? `<br><small class="muted">${esc(r.detail)}</small>` : ''}${r.bars ? bars(r.bars) : ''}</td><td>${r.totals.messages}</td><td>${fmtTokens(r.totals.in)}</td><td>${fmtTokens(r.totals.out)}</td><td>${fmtUsd(r.totals.cost)}</td></tr>`
          )
          .join('')}</table>`
      : '<p class="muted">Nothing yet in this period.</p>'
  const range = [7, 30, 90].map((d) => `<a href="/admin/usage?days=${d}"${d === o.days ? ' aria-current="page"' : ''}>${d} days</a>`).join('')
  return page(
    'Usage',
    `<h1>Accounts</h1>
${adminNavFull('usage', o.pendingDevices)}
${notice(o.notice)}${err(o.error)}
<div class="row" style="justify-content:space-between"><nav class="pills">${range}</nav><a href="/admin/usage.csv?days=${o.days}" download>Download CSV</a></div>
<div class="cards">${cards(o.totals.today, 'Today')}${cards(o.totals.week, 'Last 7 days')}${cards(o.totals.range, `Last ${o.days} days`)}</div>
${dayChart(o.chart)}
<p class="muted small">Costs are estimates: Claude Code reports what a reply would cost at API prices (on a subscription you don't pay that per reply), and DeepSeek and OpenCode use the rates below. Days are in UTC.</p>

<nav class="pills" aria-label="On this page" style="margin:14px 0 0">${o.plan ? '<a href="#plan">Share of plan</a>' : ''}<a href="#by-person">By person</a><a href="#by-device">By device</a><a href="#models">Models</a><a href="#limits">Limits</a></nav>
${o.plan ? planShare(o.plan, { now: o.now ?? Date.now() }) : ''}

<h2 id="by-person">By person</h2>
${table(o.people, 'Person')}

<h2 id="by-device">By device</h2>
<p class="small">Every browser and app key that's signed in or was used, most used first. A device can have its own limits, checked alongside its owner's: a message stops at whichever is reached first.</p>
${deviceUsageList(o.devices, { period: `in ${o.days} days`, now: o.now ?? Date.now() })}

<h2 id="models">Engines and models</h2>
${table(o.models, 'Model')}

<h2 id="limits">Limits</h2>
<p>A message is refused once someone reaches a limit, and they get a warning at 80%. Leave a box empty for no limit. Limits for a person replace their role's. A “% of plan” limit is their share of the plan’s 5-hour or weekly limit, worked out as under Share of the Claude plan; it isn’t checked while the plan’s % can’t be read.</p>
${o.roleQuotas.map((f) => `<h3>${esc(f.label)}</h3>${quotaForm(f)}`).join('')}
<h3 id="device-default">${esc(o.deviceDefault.label)}</h3>
<p class="small muted" style="margin:0">Applies to each device on its own, on top of its owner's limits. A device's own limits (under By device) replace this.</p>
${quotaForm(o.deviceDefault)}
${o.people.map((p) => `<h3>${esc(p.label)} <span class="muted small">${p.quota.inherited ? '(uses the role’s limits)' : '(own limits)'}</span></h3>${quotaForm(p.quota)}`).join('')}

<h2>Rates for cost estimates</h2>
<p>US dollars per million tokens, for engines that don't report a cost.</p>
<form method="post" action="/admin/usage/rates" autocomplete="off"><div class="grid4">
${o.rates
  .map(
    (r) =>
      `<div><label>${esc(r.label)} in</label><input type="text" inputmode="decimal" class="plain" name="${esc(r.engine)}_in" value="${r.in || ''}" placeholder="0"></div><div><label>${esc(r.label)} out</label><input type="text" inputmode="decimal" class="plain" name="${esc(r.engine)}_out" value="${r.out || ''}" placeholder="0"></div>`
  )
  .join('')}
</div><button type="submit" class="secondary">Save rates</button></form>
<p style="margin-top:24px"><a href="/account">Your account</a> · <a href="/">Back to Photon</a></p>`,
    true
  )
}

// ---------------------------------------------------------------- activity (audit log)
export interface AuditRow {
  t: number
  label: string
  bad: boolean
  who?: string
  target?: string
  detail?: string
  ip?: string
  device?: string
}

function activityTable(rows: AuditRow[], showWho: boolean, now: number): string {
  if (!rows.length) return '<p class="muted">Nothing in this period.</p>'
  return `<table class="activity"><tr><th>When</th>${showWho ? '<th>Who</th>' : ''}<th>What</th><th>Where</th></tr>${rows
    .map(
      (r) =>
        `<tr${r.bad ? ' class="bad"' : ''}><td class="when" title="${esc(when(r.t))}">${esc(relative(r.t, now))}<br><small>${esc(when(r.t))}</small></td>${showWho ? `<td><b>${esc(r.who ?? 'Nobody signed in')}</b></td>` : ''}<td><span${r.bad ? ' class="bad-label"' : ''}>${esc(r.label)}</span>${r.target ? `: <b>${esc(r.target)}</b>` : ''}${r.detail ? `<br><small class="muted">${esc(r.detail)}</small>` : ''}</td><td><small>${esc(r.ip ?? '')}${r.device ? `<br><span class="muted">${esc(r.device)}</span>` : ''}</small></td></tr>`
    )
    .join('')}</table>`
}

export function adminActivityPage(o: {
  rows: AuditRow[]
  total: number
  page: number
  pages: number
  filters: { who: string; kind: string; days: number }
  people: { id: string; username: string }[]
  kinds: { value: string; label: string }[]
  chain: { ok: true; count: number; since?: number } | { ok: false; count: number; at: number; t?: number }
  pendingDevices: number
  now?: number
}): string {
  const now = o.now ?? Date.now()
  const f = o.filters
  const qs = (page: number, csv = false): string => {
    const p = new URLSearchParams()
    if (f.who) p.set('who', f.who)
    if (f.kind) p.set('kind', f.kind)
    p.set('days', String(f.days))
    if (page > 1 && !csv) p.set('page', String(page))
    return `/admin/activity${csv ? '.csv' : ''}?${p.toString()}`
  }
  const opt = (value: string, label: string, cur: string): string => `<option value="${esc(value)}"${value === cur ? ' selected' : ''}>${esc(label)}</option>`
  const chain = o.chain.ok
    ? `<p class="muted small">${o.chain.count} entr${o.chain.count === 1 ? 'y' : 'ies'} kept${o.chain.since ? ` since ${esc(when(o.chain.since))}` : ''}, all as they were written. Entries are kept for 400 days.</p>`
    : `<div class="warn" role="alert"><b>The activity log was changed.</b> Entry ${o.chain.at + 1} of ${o.chain.count}${o.chain.t ? ` (around ${esc(when(o.chain.t))})` : ''} was edited, removed or cut off in the file on the server. A crash while writing can cut off the last entry; anything else means someone changed the file.</div>`
  return page(
    'Activity',
    `<h1>Accounts</h1>
${adminNavFull('activity', o.pendingDevices)}
${chain}
<form method="get" action="/admin/activity" class="filters">
<div><label for="who">Person</label><select id="who" name="who">${opt('', 'Everyone', f.who)}${o.people.map((p) => opt(p.id, p.username, f.who)).join('')}</select></div>
<div><label for="kind">What</label><select id="kind" name="kind">${opt('', 'Everything', f.kind)}${o.kinds.map((k) => opt(k.value, k.label, f.kind)).join('')}</select></div>
<div><label for="days">Period</label><select id="days" name="days">${[1, 7, 30, 90, 400].map((d) => opt(String(d), d === 1 ? 'Today' : d === 400 ? 'Everything kept' : `Last ${d} days`, String(f.days))).join('')}</select></div>
<button type="submit" class="secondary">Show</button>
<a href="${esc(qs(1, true))}" download style="margin-left:auto">Download CSV</a>
</form>
<p class="muted small">${o.total} entr${o.total === 1 ? 'y' : 'ies'}. Times are in UTC. Entries marked in red are worth a look: wrong passwords, refused sign-ins and calls, and limits reached.</p>
${activityTable(o.rows, true, now)}
${o.pages > 1 ? `<div class="pager">${o.page > 1 ? `<a href="${esc(qs(o.page - 1))}">Newer</a>` : '<span></span>'}<span class="muted">Page ${o.page} of ${o.pages}</span>${o.page < o.pages ? `<a href="${esc(qs(o.page + 1))}">Older</a>` : '<span></span>'}</div>` : ''}
<p style="margin-top:24px"><a href="/account">Your account</a> · <a href="/">Back to Photon</a></p>`,
    true
  )
}

// ---------------------------------------------------------------- sharing a chat
export interface ShareRow {
  userId: string
  username: string
  name: string
  level: 'view' | 'chat'
}

export interface LinkRow {
  id: string
  createdAt: number
  expiresAt?: number
  views: number
  lastViewedAt?: number
}

const LEVEL_LABEL = { view: 'Can read', chat: 'Can read and chat' } as const

export function sharePage(o: {
  chat: { id: string; title: string }
  people: ShareRow[]
  candidates: { id: string; username: string; name: string }[]
  links: LinkRow[]
  newLink?: string
  notice?: string
  error?: string
  now?: number
}): string {
  const now = o.now ?? Date.now()
  const action = `/chats/${encodeURIComponent(o.chat.id)}/share`
  const levelSelect = (cur: string, label: string): string =>
    `<select name="level" aria-label="${esc(label)}">${(['view', 'chat'] as const).map((l) => `<option value="${l}"${l === cur ? ' selected' : ''}>${LEVEL_LABEL[l]}</option>`).join('')}</select>`
  const people = o.people.length
    ? `<table class="people">${o.people
        .map(
          (p) => `<tr data-share="${esc(p.username)}"><td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.username)}</small></td>
<td><div class="row">
<form method="post" action="${action}" class="row">${hidden('action', 'level')}${hidden('user', p.userId)}${levelSelect(p.level, 'Access for ' + p.username)}<button type="submit" class="secondary btn-sm">Save</button></form>
<form method="post" action="${action}">${hidden('action', 'remove')}${hidden('user', p.userId)}<button type="submit" class="btn-danger btn-sm">Stop sharing</button></form>
</div></td></tr>`
        )
        .join('')}</table>`
    : '<p class="muted">Not shared with anyone yet.</p>'
  const links = o.links.length
    ? `<table class="links">${o.links
        .map(
          (l) => `<tr data-link="${esc(l.id)}"><td>Made ${relative(l.createdAt, now)} · ${l.expiresAt ? 'works until ' + esc(when(l.expiresAt)) : 'works until you revoke it'}<br><small class="muted">${l.views ? `Opened ${l.views} time${l.views === 1 ? '' : 's'}, last ${relative(l.lastViewedAt!, now)}` : 'Not opened yet'}</small></td>
<td><form method="post" action="${action}">${hidden('action', 'revoke')}${hidden('link', l.id)}<button type="submit" class="btn-danger btn-sm">Revoke</button></form></td></tr>`
        )
        .join('')}</table>`
    : ''
  return page(
    'Share',
    `<h1>Share “${esc(o.chat.title || 'Untitled chat')}”</h1>
<p>Chats are private: only you see this one unless you share it.</p>
${notice(o.notice)}${err(o.error)}
${o.newLink ? `<div class="ok" role="status">Here's the link. Copy it now: it isn't shown again.<input id="new-link" type="text" readonly value="${esc(o.newLink)}" aria-label="Read-only link"></div>` : ''}
<h2>People</h2>
<p>People with an account here. “Can read” shows them the chat; “Can read and chat” also lets them send messages in it, which run as yours.</p>
${people}
${
  o.candidates.length
    ? `<form method="post" action="${action}" class="row" style="margin-top:12px">${hidden('action', 'add')}<select name="user" aria-label="Person">${o.candidates
        .map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.username)})</option>`)
        .join('')}</select>${levelSelect('view', 'Access')}<button type="submit" class="secondary btn-sm">Share</button></form>`
    : '<p class="muted small">Everyone with an account here already has it.</p>'
}
<h2>Read-only link</h2>
<p>Anyone with the link can read the chat, without signing in. They don't see attached files, images or artifacts, and they can't send anything.</p>
${links}
<form method="post" action="${action}" class="row" style="margin-top:12px">${hidden('action', 'link')}<select name="days" aria-label="How long the link works"><option value="1">Works for 1 day</option><option value="7" selected>Works for 7 days</option><option value="30">Works for 30 days</option><option value="0">Works until revoked</option></select><button type="submit" class="secondary btn-sm">Make a link</button></form>
<p style="margin-top:24px"><a href="/">Back to Photon</a></p>`,
    true
  )
}

/** A small, safe subset of Markdown for shared chats: code, headings, lists, bold, italics, links. */
export function markdownHtml(md: string): string {
  const inline = (t: string): string =>
    esc(t)
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>')
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)"]+)\)/g, '<a href="$2" rel="noopener noreferrer nofollow" target="_blank">$1</a>')
  const out: string[] = []
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  let i = 0
  let para: string[] = []
  const flush = (): void => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`)
    para = []
  }
  while (i < lines.length) {
    const line = lines[i]
    const fence = /^```(\S*)/.exec(line)
    if (fence) {
      flush()
      const code: string[] = []
      i++
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++])
      i++
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`)
      continue
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line)
    if (h) {
      flush()
      out.push(`<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`)
      i++
      continue
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      flush()
      const ordered = /^\s*\d+\./.test(line)
      const items: string[] = []
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''))
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`)
      continue
    }
    if (!line.trim()) flush()
    else para.push(line)
    i++
  }
  flush()
  return out.join('\n')
}

export function sharedChatPage(o: { title: string; owner: string; updatedAt?: number; messages: { role: 'user' | 'assistant'; text: string; tools: string[] }[] }): string {
  const body = o.messages
    .map((m) =>
      m.role === 'user'
        ? `<div class="msg user">${markdownHtml(m.text)}</div>`
        : `<div class="msg assistant">${m.tools.length ? `<div class="tools muted small">${m.tools.map(esc).join(' · ')}</div>` : ''}${markdownHtml(m.text)}</div>`
    )
    .join('\n')
  return page(
    o.title || 'Shared chat',
    `<style>
.msg{margin:14px 0;line-height:1.6}
.msg.user{background:rgba(128,128,128,.1);border-radius:14px;padding:10px 14px;margin-left:15%}
.msg.assistant{font-family:"Source Serif 4",Georgia,serif;font-size:16px}
.msg pre{background:rgba(128,128,128,.12);padding:10px;border-radius:8px;overflow-x:auto;font-size:13px}
.msg code{font:13px ui-monospace,monospace}
.msg p{color:inherit;margin:0 0 10px}
.tools{margin-bottom:6px;font-family:system-ui,sans-serif}
@media (max-width:520px){.msg.user{margin-left:8%}}
</style>
<h1>${esc(o.title || 'Untitled chat')}</h1>
<p class="small">Shared by ${esc(o.owner)}${o.updatedAt ? ` · last message ${esc(when(o.updatedAt))}` : ''} · read only</p>
${body || '<p class="muted">This chat has no messages yet.</p>'}
<p class="muted small" style="margin-top:24px">Files, images and artifacts in the chat aren't shown here.</p>`,
    true
  )
}

// ---------------------------------------------------------------- the server: health, backups, updates
export interface HealthInfo {
  version: string
  update: { latest?: string; url?: string; checkedAt?: number; error?: string; off: boolean; available: boolean }
  uptimeSec: number
  memory: { rss: number; heap: number }
  disk?: { free: number; total: number }
  dataSize: number
  online: number
  devicesOnline: number
  signedIn: number
  chatsRunning: number
  failures24h: number
  chain: { ok: boolean; count: number }
  backups: { name: string; size: number; at: number }[]
  backupDir: string
  backupError?: string
  chatBackups?: { hasPassword: boolean; lastAt?: number; lastError?: string }
  metrics: boolean
}

const fmtBytes = (n: number): string => {
  if (n < 1024) return `${n} B`
  const u = ['KB', 'MB', 'GB', 'TB']
  let v = n
  let i = -1
  do {
    v /= 1024
    i++
  } while (v >= 1024 && i < u.length - 1)
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`
}

const fmtUptime = (s: number): string => {
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  return d ? `${d} day${d === 1 ? '' : 's'}, ${h} hour${h === 1 ? '' : 's'}` : h ? `${h} hour${h === 1 ? '' : 's'}, ${m} min` : `${Math.max(1, m)} min`
}

/** Separate Linux users (Admin → Server). */
export interface LinuxUsersView {
  /** the container can switch users */
  available: boolean
  why?: string
  on: boolean
  /** turned on, even if this server can't do it now */
  savedOn: boolean
  /** the Claude sign-in is a token or key, which reaches other Linux users */
  signInTravels: boolean
  usersDir: string
  people: { username: string; role: string; uid: number; folder: string; note?: string }[]
}

function linuxUsersSection(l: LinuxUsersView): string {
  const people = l.people.length
    ? `<table class="health">${l.people.map((p) => `<tr><td>${esc(p.username)}<br><small class="muted">${esc(p.role)} · uid ${p.uid}</small></td><td><code>${esc(p.folder)}</code>${p.note ? `<br><small class="muted">${esc(p.note)}</small>` : ''}</td></tr>`).join('')}</table>`
    : ''
  const state = l.on
    ? '<p><b>On.</b> Members and guests each work as their own Linux user, in their own folder. Admins work as the server, in every folder.</p>'
    : l.savedOn
      ? `<div class="warn" role="alert"><b>Turned on, but this server can’t switch users now:</b> ${esc(l.why ?? 'unknown')}. Chats run as the server until it can.</div>`
      : '<p><b>Off.</b> Everyone’s chats run as the server, which can open every folder.</p>'
  const button = l.on || l.savedOn
    ? `<form method="post" action="/admin/server" class="row">${hidden('action', 'linux-off')}<button type="submit" class="secondary btn-sm">Turn off</button></form>`
    : l.available
      ? `<form method="post" action="/admin/server" class="row">${hidden('action', 'linux-on')}<button type="submit" class="btn-sm"${l.signInTravels ? '' : ' disabled'}>Turn on</button></form>${l.signInTravels ? '' : '<p class="muted small">Claude is signed in through the browser here, and that sign-in stays with the server’s account. Sign in with a token from <code>claude setup-token</code> (Settings → Account) to turn this on.</p>'}`
      : `<p class="muted small">This server can’t switch users: ${esc(l.why ?? 'unknown')}</p><form method="post" action="/admin/server">${hidden('action', 'linux-check')}<button type="submit" class="secondary btn-sm">Check again</button></form>`
  return `<h2>Separate Linux users</h2>
<p>One Claude sign-in for everyone, but each member and guest gets a Linux user of their own and a folder in <code>${esc(l.usersDir)}</code> that only they and admins can open. Their Claude Code, harnesses and git run as them, so they can’t read each other’s files or the server’s.</p>
${state}${button}${people}`
}

export function adminServerPage(o: { info: HealthInfo; pendingDevices: number; linux?: LinuxUsersView; notice?: string; error?: string; now?: number }): string {
  const now = o.now ?? Date.now()
  const i = o.info
  const up = i.update
  const lowDisk = i.disk && i.disk.free < Math.min(2 * 1024 ** 3, i.disk.total * 0.05)
  const update = up.off
    ? '<span class="muted">Checking is turned off</span>'
    : up.available
      ? `<b>${esc(up.latest!)} is out</b>${up.url ? ` · <a href="${esc(up.url)}" target="_blank" rel="noopener noreferrer">What's new</a>` : ''}`
      : up.latest
        ? `Up to date <small class="muted">(checked ${relative(up.checkedAt!, now)})</small>`
        : up.error
          ? `<span class="muted">Couldn't check: ${esc(up.error)}</span>`
          : '<span class="muted">Not checked yet</span>'
  const row = (k: string, v: string, attr = ''): string => `<tr${attr}><td class="muted">${esc(k)}</td><td>${v}</td></tr>`
  const backups = i.backups.length
    ? `<table class="backups">${i.backups
        .map(
          (b) => `<tr data-backup="${esc(b.name)}"><td>${esc(when(b.at))}<br><small class="muted">${esc(b.name)} · ${fmtBytes(b.size)}</small></td>
<td><form method="post" action="/admin/server" class="row">${hidden('action', 'download')}${hidden('file', b.name)}<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="Code" aria-label="Authenticator code to download ${esc(b.name)}" required style="width:7em"><button type="submit" class="secondary btn-sm">Download</button></form></td></tr>`
        )
        .join('')}</table>`
    : '<p class="muted">No server backup yet.</p>'
  return page(
    'Server',
    `<h1>Accounts</h1>
${adminNavFull('server', o.pendingDevices)}
${notice(o.notice)}${err(o.error)}
${up.available ? `<div class="warn" role="status"><b>Photon ${esc(up.latest!)} is available.</b> This server runs ${esc(i.version)}. To update with Docker: <code>git pull</code>, then <code>docker compose up -d --build</code>. Back up first (below).</div>` : ''}
${lowDisk ? `<div class="warn" role="alert"><b>The disk is nearly full:</b> ${fmtBytes(i.disk!.free)} left. Chats and backups stop being saved when it runs out.</div>` : ''}
${i.chain.ok ? '' : '<div class="warn" role="alert"><b>The activity log was changed.</b> See <a href="/admin/activity">Activity</a>.</div>'}
<h2>Health</h2>
<table class="health">
${row('Version', esc(i.version))}
${row('Updates', update, ' data-row="update"')}
${row('Running for', esc(fmtUptime(i.uptimeSec)))}
${row('Memory', `${fmtBytes(i.memory.rss)} <small class="muted">(${fmtBytes(i.memory.heap)} in use by the app)</small>`)}
${row('Disk', i.disk ? `${fmtBytes(i.disk.free)} free of ${fmtBytes(i.disk.total)}` : '<span class="muted">Unknown</span>')}
${row('Data folder', fmtBytes(i.dataSize))}
${row('Online now', `${i.online} ${i.online === 1 ? 'person' : 'people'} on ${i.devicesOnline} device${i.devicesOnline === 1 ? '' : 's'} <small class="muted">· ${i.signedIn} signed-in browser${i.signedIn === 1 ? '' : 's'}</small>`, ' data-row="online"')}
${row('Chats working now', String(i.chatsRunning))}
${row('Wrong sign-ins, last 24 hours', i.failures24h ? `<a href="/admin/activity?kind=problems&amp;days=1">${i.failures24h}</a>` : '0')}
${row('Activity log', i.chain.ok ? `${i.chain.count} entries, unchanged` : '<b>changed</b>')}
</table>
<p class="muted small">For a monitor such as Uptime Kuma, <code>/healthz</code> answers <code>ok</code> without signing in.${i.metrics ? ' <code>/metrics</code> gives these numbers to Prometheus, with the token you set.' : ' Set <code>LOCALCLAUDE_METRICS_TOKEN</code> to have <code>/metrics</code> give these numbers to Prometheus.'}</p>
<h2>Server backups</h2>
<p>A copy of accounts, devices, shares, usage and the activity log, made every day and when you ask. The newest 14 are kept in <code>${esc(i.backupDir)}</code>. They hold password hashes and authenticator secrets, so downloading one needs your authenticator code.</p>
${i.backupError ? `<div class="err" role="alert">The last backup failed: ${esc(i.backupError)}</div>` : ''}
<form method="post" action="/admin/server">${hidden('action', 'backup')}<button type="submit" class="secondary btn-sm">Back up now</button></form>
${backups}
<p class="muted small">To restore: stop Photon, unzip the backup into the data folder (it fills <code>web/</code>), and start it again.</p>
${o.linux ? linuxUsersSection(o.linux) : ''}
<h2>Chats, projects and memory</h2>
<p>${
      i.chatBackups?.hasPassword
        ? `Password-protected backups are on${i.chatBackups.lastAt ? `; the last one was ${relative(i.chatBackups.lastAt, now)}` : ''}.${i.chatBackups.lastError ? ` <b>The last one failed: ${esc(i.chatBackups.lastError)}</b>` : ''}`
        : '<b>Not backed up.</b> Set a backup password in the app under Settings → Backups, and they are copied every day.'
    }</p>
<p style="margin-top:24px"><a href="/account">Your account</a> · <a href="/">Back to Photon</a></p>`,
    true
  )
}

// ---------------------------------------------------------------- features (who may use what)
export interface FeatureFormView {
  scope: string
  label: string
  kind: 'role' | 'person' | 'device'
  /** this layer's own choice: 'inherit' follows the layer below */
  values: Record<FeatureKey, 'inherit' | 'on' | 'off'>
  /** what the layer below gives (what "Default" means here) */
  defaults: Record<FeatureKey, boolean>
  guard: 'inherit' | GuardOverride
  guardDefault: GuardOverride
}

interface FeatureTarget {
  scope: string
  label: string
  own: boolean
  off: number
}

const guardLabel = (g: GuardOverride): string => GUARD_CHOICES.find((c) => c.value === g)?.label ?? g

export function adminFeaturesPage(o: {
  pendingDevices: number
  roles: FeatureTarget[]
  people: (FeatureTarget & { role: RoleName; devices: (FeatureTarget & { online: boolean })[] })[]
  form?: FeatureFormView
  notice?: string
  error?: string
}): string {
  const cur = o.form?.scope
  const link = (t: FeatureTarget): string =>
    `<a href="/admin/features?scope=${encodeURIComponent(t.scope)}"${t.scope === cur ? ' aria-current="page"' : ''}>${esc(t.label)}</a>${t.own ? ' <span class="badge admin">own choices</span>' : ''}${t.off ? ` <span class="badge off">${t.off} off</span>` : ''}`
  const below = o.form?.kind === 'device' ? 'the person' : o.form?.kind === 'person' ? 'their role' : 'the built-in default'
  const form = o.form
    ? `<h2 id="edit">${esc(o.form.label)}</h2>
<p>${o.form.kind === 'device' ? 'Choices for this browser only: they win over the person’s and their role’s.' : o.form.kind === 'person' ? 'Choices for this person on every device: they win over their role’s. A device can still have its own.' : 'Choices for everyone with this role, unless a person or device has their own.'} <b>Default</b> follows ${below}.</p>
<form method="post" action="/admin/features" autocomplete="off">${hidden('scope', o.form.scope)}
${FEATURE_GROUPS.map(
  (g) => `<h3>${esc(g.label)}</h3><table class="features">${FEATURES.filter((f) => f.group === g.id)
    .map((f) => {
      const v = o.form!.values[f.key]
      const def = o.form!.defaults[f.key] ? 'on' : 'off'
      return `<tr data-feature="${f.key}"><td><b>${esc(f.label)}</b><br><small class="muted">${esc(f.hint)}</small></td><td style="white-space:nowrap"><select name="f_${f.key}" aria-label="${esc(f.label)}">
<option value="inherit"${v === 'inherit' ? ' selected' : ''}>Default (${def})</option>
<option value="on"${v === 'on' ? ' selected' : ''}>On</option>
<option value="off"${v === 'off' ? ' selected' : ''}>Off</option></select></td></tr>`
    })
    .join('')}${
    g.id === 'safety'
      ? `<tr data-feature="guard"><td><b>Command guard</b><br><small class="muted">What happens to risky commands and file changes (Settings → Safety) in this person’s chats</small></td><td style="white-space:nowrap"><select name="guard" aria-label="Command guard">
<option value="inherit"${o.form!.guard === 'inherit' ? ' selected' : ''}>Default (${esc(guardLabel(o.form!.guardDefault).toLowerCase())})</option>
${GUARD_CHOICES.map((c) => `<option value="${c.value}"${o.form!.guard === c.value ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select></td></tr>`
      : ''
  }</table>`
).join('')}
<div class="row"><button type="submit" class="primary btn-sm">Save</button><button type="submit" name="action" value="reset" class="secondary btn-sm">Reset to default</button></div>
</form>
<p class="muted small">Tools inside a chat (connectors, Chrome, computer use, memory, artifacts) follow whoever sent its latest message, on the device they sent it from.</p>`
    : '<p class="muted">Pick a role, a person or a device to choose what they can use.</p>'
  return page(
    'Features',
    `<h1>Accounts</h1>
${adminNavFull('features', o.pendingDevices)}
${notice(o.notice)}${err(o.error)}
<p>Turn features on or off for a whole role, one person, or one of their devices. The server refuses what’s off, and the app hides it.</p>
<div class="feature-layout">
<div class="feature-targets">
<h3>Roles</h3>
<ul class="targets">${o.roles.map((r) => `<li>${link(r)}</li>`).join('')}</ul>
<h3>People and their devices</h3>
<ul class="targets">${o.people
      .map(
        (p) =>
          `<li>${link(p)} <span class="muted small">${ROLE_LABEL[p.role]}</span>${p.devices.length ? `<ul>${p.devices.map((d) => `<li>${link(d)}${d.online ? ' <span class="badge on">online</span>' : ''}</li>`).join('')}</ul>` : ''}</li>`
      )
      .join('')}</ul>
</div>
<div class="feature-form">${form}</div>
</div>
<style>.feature-layout{display:grid;grid-template-columns:minmax(200px,260px) 1fr;gap:24px;align-items:start}ul.targets{list-style:none;padding:0;margin:4px 0;font-size:14px}ul.targets ul{list-style:none;padding-left:16px;margin:2px 0}ul.targets li{margin:4px 0}ul.targets a[aria-current]{font-weight:700;color:var(--text)}table.features select{font-size:13px;padding:6px 8px}@media (max-width:720px){.feature-layout{grid-template-columns:1fr}}</style>
<p style="margin-top:24px"><a href="/account">Your account</a> · <a href="/">Back to Photon</a></p>`,
    true
  )
}

/** Browser sign-in for Photon's apps: which app on which device is asking, and Allow / Deny. */
export function connectPage(o: { app: string; device: string; to: string; username: string; name: string; kind: 'sync' | 'app'; form: Record<string, string>; error?: string }): string {
  const hidden = Object.entries(o.form)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join('')
  const what =
    o.kind === 'sync'
      ? 'It will keep your chats the same on that computer and here: your chats there are uploaded once, and new ones show up on every device.'
      : 'It will use your account like this browser does: your chats, sending messages and your settings.'
  return page(
    'Allow access',
    `<h1>Allow ${esc(o.app)}?</h1>
<p>${o.device ? `<b>${esc(o.device)}</b> is asking` : 'An app is asking'} to sign in as <b>${esc(o.name)}</b> (${esc(o.username)}). ${what}</p>
<p style="font-size:13px">Your sign-in goes back to <b>${esc(o.to)}</b>. Only allow this if you just asked for it. You can revoke it any time on your Account page.</p>
<form method="post" action="/connect">${hidden}
${err(o.error)}<button type="submit" name="decision" value="allow">Approve</button><button type="submit" name="decision" value="deny" class="secondary" formnovalidate>Deny</button></form>`
  )
}

/** After Approve or Deny. An app on this computer (127.0.0.1) or VS Code on the web hears it right away. An editor
 *  (vscode://…) signs itself in by asking Photon, so the browser doesn't open it (no "Open VS Code?" prompt);
 *  the link stays for an older extension that only takes the hand-back. */
export function connectDonePage(o: { to: string; href: string; allowed: boolean; app: string; auto: boolean }): string {
  return page(
    o.allowed ? 'Approved' : 'Not allowed',
    `${o.auto ? `<meta http-equiv="refresh" content="0;url=${esc(o.href)}">` : ''}
<h1>${o.allowed ? 'Approved' : 'Not allowed'}</h1>
<p>${o.allowed ? `${esc(o.app)} signs in by itself in a few seconds. You can close this tab and go back to ${esc(o.to)}.` : `${esc(o.app)} wasn’t given access.`}</p>
<p class="muted small"><a href="${esc(o.href)}">${o.allowed ? `Still waiting? Open ${esc(o.to)}` : 'Back to the app'}</a></p>`
  )
}

/** The app can't be signed in. With `href` (the app's hand-back address), the app hears why too, so it stops waiting. */
export function connectErrorPage(text: string, href?: string): string {
  return page(
    'Can’t sign in',
    `${href ? `<meta http-equiv="refresh" content="0;url=${esc(href)}">` : ''}<h1>Can’t sign in this app</h1>${err(text)}${
      href ? `<p style="margin-top:16px"><a href="${esc(href)}">Back to the app</a></p>` : '<p style="margin-top:16px">Start again from the app.</p>'
    }`
  )
}
