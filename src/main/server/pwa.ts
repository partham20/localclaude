// The browser version as an app on a phone or computer: its service worker and the screen shown offline.
// Both are served before sign-in (they hold nothing private), from the server's own origin.

/**
 * The service worker. It keeps the app's code (the hashed /assets files) so the app opens fast, shows a
 * friendly screen when the server can't be reached, and shows notifications sent with Web Push.
 * Pages and API calls always go to the server, so nothing private is kept on the device.
 */
export function serviceWorker(version: string): string {
  return `// LocalClaude ${version}
const CACHE = 'lc-${version.replace(/[^\w.-]/g, '')}'
const OFFLINE = '/offline.html'
const KEEP = [OFFLINE, '/offline.js', '/icon-192.png', '/badge-96.png']

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(KEEP)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (e) => {
  // a new version: the old one's files go
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (e) => {
  const r = e.request
  if (r.method !== 'GET') return
  const u = new URL(r.url)
  if (u.origin !== location.origin) return
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).catch(() => caches.match(OFFLINE)))
    return
  }
  if (u.pathname.startsWith('/assets/') || KEEP.includes(u.pathname)) {
    e.respondWith(
      caches.open(CACHE).then((c) =>
        c.match(r).then(
          (hit) =>
            hit ||
            fetch(r).then((res) => {
              if (res.ok && !res.redirected && res.type === 'basic') c.put(r, res.clone())
              return res
            })
        )
      )
    )
  }
})

// Safari has to show something for every push; other browsers may stay quiet while the app is in front
const apple = /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Firefox/.test(navigator.userAgent)

self.addEventListener('push', (e) => {
  let m = {}
  try {
    m = e.data ? e.data.json() : {}
  } catch {}
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      if (!apple && list.some((c) => c.focused && c.visibilityState === 'visible')) return
      return self.registration.showNotification(m.title || 'LocalClaude', {
        body: m.body || '',
        tag: m.tag || 'lc',
        renotify: true,
        icon: '/icon-192.png',
        badge: '/badge-96.png',
        data: { url: m.url || '/' }
      })
    })
  )
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = new URL((e.notification.data && e.notification.data.url) || '/', location.origin).href
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).origin === location.origin)
      if (open) {
        open.postMessage({ type: 'lc:open', url })
        return open.focus()
      }
      return self.clients.openWindow(url)
    })
  )
})
`
}

/** Shown when the app is opened (or reloaded) while the server can't be reached. */
export const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#faf9f5" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#262624" media="(prefers-color-scheme: dark)">
<title>LocalClaude is offline</title>
<style>
:root{--bg:#faf9f5;--fg:#141413;--muted:#6b6a65;--accent:#c96442;--card:#fff;--line:#e8e6dc}
@media (prefers-color-scheme:dark){:root{--bg:#262624;--fg:#f5f4ee;--muted:#a6a39a;--card:#30302e;--line:#3d3d3a}}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
main{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px 16px;text-align:center}
img{width:72px;height:72px;border-radius:18px;margin-bottom:20px}
h1{font-size:22px;margin:0 0 8px;font-weight:600}
p{margin:0 0 24px;color:var(--muted);max-width:340px}
button{font:inherit;font-weight:600;color:#fff;background:var(--accent);border:0;border-radius:10px;padding:12px 28px;min-height:44px;cursor:pointer}
small{display:block;margin-top:16px;color:var(--muted);font-size:13px}
</style>
</head>
<body>
<main>
<img src="/icon-192.png" alt="">
<h1>Can’t reach LocalClaude</h1>
<p>Your chats are kept on the server, and it can’t be reached right now. Check your connection, or that the server is running.</p>
<button type="button" id="retry">Try again</button>
<small id="note">It opens by itself once the server is back.</small>
</main>
<script src="/offline.js"></script>
</body>
</html>
`

/** The offline screen's one script (kept out of the page so it runs under a strict CSP). */
export const OFFLINE_JS = `(() => {
  const go = () => location.reload()
  document.getElementById('retry').addEventListener('click', go)
  window.addEventListener('online', go)
  // check now and then; open the app as soon as the server answers
  setInterval(() => {
    fetch('/healthz', { cache: 'no-store' }).then((r) => r.ok && go(), () => {})
  }, 10000)
})()
`
