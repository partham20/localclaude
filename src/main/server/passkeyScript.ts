// The one script the sign-in and account pages load (/auth.js): passkeys need the browser's WebAuthn
// API, which plain forms can't reach. Everything else on those pages works without it.
export const PASSKEY_SCRIPT = String.raw`(() => {
  'use strict'
  const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0))
  const post = async (url, body) => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-localclaude': '1' }, body: JSON.stringify(body) })
    let j = null
    try { j = await r.json() } catch {}
    if (!r.ok || !j || j.error) throw new Error((j && j.error) || 'Something went wrong (' + r.status + '). Try again.')
    return j
  }
  const supported = !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext)
  const cancelled = (e) => e && (e.name === 'NotAllowedError' || e.name === 'AbortError')

  // sign in with a passkey
  const box = document.getElementById('passkey')
  if (box && supported) {
    box.hidden = false
    const err = document.getElementById('pk-err')
    const btn = document.getElementById('pk-signin')
    btn.addEventListener('click', async () => {
      err.textContent = ''
      btn.disabled = true
      try {
        const o = await post('/login/passkey/options', {})
        const cred = await navigator.credentials.get({ publicKey: { challenge: bytes(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: 'required', allowCredentials: [] } })
        if (!cred) return
        const r = cred.response
        const shared = document.getElementById('shared')
        const j = await post('/login/passkey', { id: cred.id, clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature), shared: !!(shared && shared.checked) })
        location.href = j.redirect
      } catch (e) {
        err.textContent = cancelled(e) ? 'No passkey was used.' : e.message
      } finally {
        btn.disabled = false
      }
    })
  }

  // add a passkey (account page)
  const add = document.getElementById('pk-add')
  if (add && !supported) {
    add.hidden = true
    const n = document.getElementById('pk-unsupported')
    if (n) n.hidden = false
  } else if (add) {
    add.addEventListener('submit', async (ev) => {
      ev.preventDefault()
      const err = document.getElementById('pk-add-err')
      const btn = add.querySelector('button')
      err.textContent = ''
      btn.disabled = true
      try {
        const o = await post('/account/passkey/options', { code: document.getElementById('pk-code').value })
        const cred = await navigator.credentials.create({
          publicKey: {
            challenge: bytes(o.challenge),
            rp: o.rp,
            user: { id: bytes(o.user.id), name: o.user.name, displayName: o.user.displayName },
            pubKeyCredParams: o.algs.map((alg) => ({ type: 'public-key', alg })),
            timeout: o.timeout,
            attestation: 'none',
            authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
            excludeCredentials: o.exclude.map((id) => ({ type: 'public-key', id: bytes(id) }))
          }
        })
        const r = cred.response
        await post('/account/passkey/register', { clientDataJSON: b64u(r.clientDataJSON), attestationObject: b64u(r.attestationObject), name: document.getElementById('pk-name').value })
        location.href = '/account?passkey=added'
      } catch (e) {
        err.textContent = e && e.name === 'InvalidStateError' ? 'This device already has a passkey for your account.' : cancelled(e) ? 'No passkey was made.' : e.message
      } finally {
        btn.disabled = false
      }
    })
  }

  // set up the authenticator again, confirmed with a passkey instead of the password (account page)
  const again = document.getElementById('totp-pk-box')
  if (again && supported) {
    again.hidden = false
    const err = document.getElementById('totp-pk-err')
    const btn = document.getElementById('totp-pk')
    btn.addEventListener('click', async () => {
      err.textContent = ''
      btn.disabled = true
      try {
        const o = await post('/account/totp/passkey/options', {})
        const cred = await navigator.credentials.get({ publicKey: { challenge: bytes(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: 'required', allowCredentials: o.allow.map((id) => ({ type: 'public-key', id: bytes(id) })) } })
        if (!cred) return
        const r = cred.response
        const j = await post('/account/totp/passkey', { id: cred.id, clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature) })
        location.href = j.redirect
      } catch (e) {
        err.textContent = cancelled(e) ? 'No passkey was used.' : e.message
      } finally {
        btn.disabled = false
      }
    })
  }
})()
`
