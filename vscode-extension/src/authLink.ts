// The sign-in link the browser hands back to VS Code: vscode://quarks-stream.photon-vscode/auth?code=…&state=…
//
// VS Code's asExternalUri adds its window (windowId=1) to that address, and some VS Code builds put it in the
// path (/auth?windowId=1) instead of the query, so the link comes back as …/auth%3FwindowId=1?code=…&state=….
// Read either shape, as VS Code delivers it or as someone pastes it, without caring where the "?" went.

/** The address to give Photon for handing the sign-in back: its path without any "?" in it. */
export function cleanHandBack(path: string, query: string): { path: string; query: string } {
  const i = path.indexOf('?')
  if (i < 0) return { path, query }
  return { path: path.slice(0, i), query: [path.slice(i + 1), query].filter(Boolean).join('&') }
}

/**
 * The answer in a hand-back link (code, state, or error and error_description), or null when the text isn't a
 * sign-in link. Takes a whole link (pasted) or VS Code's already-decoded path and query joined with "?".
 */
export function readHandBack(text: string): URLSearchParams | null {
  let s = text.trim()
  if (!s) return null
  // an encoded "?", "&" or "=" (the browser or VS Code encoded the window part): decode those three only
  s = s.replace(/%3F/gi, '?').replace(/%26/gi, '&').replace(/%3D/gi, '=')
  const q = s.indexOf('?')
  if (q < 0) return null
  const before = s.slice(0, q).replace(/\/+$/, '')
  if (!/(^|\/)auth$/.test(before)) return null
  const all = new URLSearchParams(s.slice(q + 1).replace(/\?/g, '&').replace(/#.*$/, ''))
  const out = new URLSearchParams()
  for (const k of ['code', 'state', 'error', 'error_description']) {
    const v = all.get(k)
    if (v) out.set(k, v)
  }
  return out.get('state') && (out.get('code') || out.get('error')) ? out : null
}
