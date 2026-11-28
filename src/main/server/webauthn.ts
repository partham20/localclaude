// Passkeys (WebAuthn) for the browser version, checked on the server with Node's crypto alone: a small
// CBOR reader, the authenticator data layout, COSE keys turned into JWKs, and ES256 / RS256 / EdDSA
// signatures. Attestation isn't asked for ("none"), so any passkey a browser offers is accepted; what
// matters is that later sign-ins are signed by the same key.
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'

/** A public key as JSON (what's stored for each passkey). */
export interface Jwk {
  kty: string
  crv?: string
  x?: string
  y?: string
  n?: string
  e?: string
}

const loadKey = (jwk: Jwk): KeyObject => createPublicKey({ key: { ...jwk }, format: 'jwk' })

// ---------------------------------------------------------------- CBOR (what WebAuthn uses of it)
export function cborDecode(buf: Uint8Array): unknown {
  const b = Buffer.from(buf)
  let pos = 0
  const need = (n: number): void => {
    if (pos + n > b.length) throw new Error('CBOR: data ends early')
  }
  const length = (info: number): number => {
    if (info < 24) return info
    if (info === 24) return need(1), b[pos++]
    if (info === 25) {
      need(2)
      const v = b.readUInt16BE(pos)
      pos += 2
      return v
    }
    if (info === 26) {
      need(4)
      const v = b.readUInt32BE(pos)
      pos += 4
      return v
    }
    if (info === 27) {
      need(8)
      const v = b.readBigUInt64BE(pos)
      pos += 8
      if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('CBOR: number too large')
      return Number(v)
    }
    throw new Error('CBOR: indefinite lengths are not used by WebAuthn')
  }
  const item = (depth: number): unknown => {
    if (depth > 16) throw new Error('CBOR: nested too deep')
    need(1)
    const first = b[pos++]
    const major = first >> 5
    const info = first & 31
    switch (major) {
      case 0:
        return length(info)
      case 1:
        return -1 - length(info)
      case 2: {
        const n = length(info)
        need(n)
        const v = b.subarray(pos, pos + n)
        pos += n
        return v
      }
      case 3: {
        const n = length(info)
        need(n)
        const v = b.toString('utf8', pos, pos + n)
        pos += n
        return v
      }
      case 4: {
        const n = length(info)
        if (n > 1000) throw new Error('CBOR: array too long')
        return Array.from({ length: n }, () => item(depth + 1))
      }
      case 5: {
        const n = length(info)
        if (n > 1000) throw new Error('CBOR: map too long')
        const m = new Map<unknown, unknown>()
        for (let i = 0; i < n; i++) {
          const k = item(depth + 1)
          m.set(k, item(depth + 1))
        }
        return m
      }
      case 7:
        if (info === 20) return false
        if (info === 21) return true
        if (info === 22) return null
        throw new Error('CBOR: unsupported simple value')
      default:
        throw new Error('CBOR: unsupported type')
    }
  }
  const v = item(0)
  cborDecode.lastLength = pos
  return v
}
/** how many bytes the last decode read (the credential public key sits inside authenticator data) */
cborDecode.lastLength = 0

// ---------------------------------------------------------------- authenticator data
export interface AuthData {
  rpIdHash: Buffer
  userPresent: boolean
  userVerified: boolean
  signCount: number
  credentialId?: Buffer
  publicKey?: Map<unknown, unknown>
}

export function parseAuthData(raw: Buffer): AuthData {
  if (raw.length < 37) throw new Error('Authenticator data is too short')
  const flags = raw[32]
  const out: AuthData = { rpIdHash: raw.subarray(0, 32), userPresent: !!(flags & 0x01), userVerified: !!(flags & 0x04), signCount: raw.readUInt32BE(33) }
  if (flags & 0x40) {
    // attested credential data: aaguid (16), id length (2), id, COSE key
    if (raw.length < 55) throw new Error('Authenticator data is too short')
    const idLen = raw.readUInt16BE(53)
    if (raw.length < 55 + idLen + 1) throw new Error('Authenticator data is too short')
    out.credentialId = raw.subarray(55, 55 + idLen)
    const key = cborDecode(raw.subarray(55 + idLen))
    if (!(key instanceof Map)) throw new Error('The passkey’s public key is not readable')
    out.publicKey = key
  }
  return out
}

// ---------------------------------------------------------------- COSE keys
const b64u = (b: Uint8Array): string => Buffer.from(b).toString('base64url')

/** A COSE public key as a JWK, plus its algorithm. Only the algorithms browsers use. */
export function coseToJwk(key: Map<unknown, unknown>): { alg: number; jwk: Jwk } {
  const kty = key.get(1)
  const alg = key.get(3) as number
  const bytes = (k: number): Buffer => {
    const v = key.get(k)
    if (!(v instanceof Uint8Array)) throw new Error('The passkey’s public key is incomplete')
    return Buffer.from(v)
  }
  if (kty === 2 && alg === -7 && key.get(-1) === 1) return { alg, jwk: { kty: 'EC', crv: 'P-256', x: b64u(bytes(-2)), y: b64u(bytes(-3)) } }
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: 'RSA', n: b64u(bytes(-1)), e: b64u(bytes(-2)) } }
  if (kty === 1 && alg === -8 && key.get(-1) === 6) return { alg, jwk: { kty: 'OKP', crv: 'Ed25519', x: b64u(bytes(-2)) } }
  throw new Error('This passkey uses a kind of key LocalClaude doesn’t support')
}

export function verifySignature(alg: number, jwk: Jwk, data: Buffer, sig: Buffer): boolean {
  try {
    const key = loadKey(jwk)
    // ES256 signatures come DER-encoded, which is Node's default for EC keys
    return verify(alg === -8 ? null : 'sha256', data, key, sig)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------- the two ceremonies
export const PASSKEY_ALGS = [-7, -8, -257]

interface ClientData {
  type: string
  challenge: string
  origin: string
  crossOrigin?: boolean
}

function clientData(raw: Buffer, type: string, challenge: string, origin: string): void {
  let c: ClientData
  try {
    c = JSON.parse(raw.toString('utf8')) as ClientData
  } catch {
    throw new Error('The browser’s reply is not readable')
  }
  if (c.type !== type) throw new Error('The browser’s reply is for something else')
  if (c.challenge !== challenge) throw new Error('This passkey request has expired. Try again.')
  if (c.origin !== origin) throw new Error(`The passkey was used on another address (${String(c.origin).slice(0, 100)})`)
  if (c.crossOrigin) throw new Error('Passkeys can’t be used from inside another site')
}

const sha256 = (b: Uint8Array | string): Buffer => createHash('sha256').update(b).digest()

export interface NewPasskey {
  credentialId: string
  alg: number
  jwk: Jwk
  signCount: number
}

/** Check a new passkey (navigator.credentials.create's answer). */
export function verifyRegistration(o: { clientDataJSON: string; attestationObject: string; challenge: string; origin: string; rpId: string }): NewPasskey {
  clientData(Buffer.from(o.clientDataJSON, 'base64url'), 'webauthn.create', o.challenge, o.origin)
  const att = cborDecode(Buffer.from(o.attestationObject, 'base64url'))
  if (!(att instanceof Map) || !(att.get('authData') instanceof Uint8Array)) throw new Error('The passkey’s data is not readable')
  const auth = parseAuthData(Buffer.from(att.get('authData') as Uint8Array))
  if (!auth.rpIdHash.equals(sha256(o.rpId))) throw new Error('The passkey was made for another address')
  if (!auth.userPresent || !auth.userVerified) throw new Error('The passkey didn’t check it was you (PIN, fingerprint or face)')
  if (!auth.credentialId?.length || !auth.publicKey) throw new Error('The passkey’s data is incomplete')
  const { alg, jwk } = coseToJwk(auth.publicKey)
  // the key must load
  loadKey(jwk)
  return { credentialId: b64u(auth.credentialId), alg, jwk, signCount: auth.signCount }
}

/** Check a sign-in with a passkey (navigator.credentials.get's answer) against the stored key. Returns the new sign count. */
export function verifyAssertion(o: {
  clientDataJSON: string
  authenticatorData: string
  signature: string
  challenge: string
  origin: string
  rpId: string
  key: { alg: number; jwk: Jwk; signCount: number }
}): number {
  const cd = Buffer.from(o.clientDataJSON, 'base64url')
  clientData(cd, 'webauthn.get', o.challenge, o.origin)
  const raw = Buffer.from(o.authenticatorData, 'base64url')
  const auth = parseAuthData(raw)
  if (!auth.rpIdHash.equals(sha256(o.rpId))) throw new Error('The passkey was made for another address')
  if (!auth.userPresent || !auth.userVerified) throw new Error('The passkey didn’t check it was you (PIN, fingerprint or face)')
  if (!verifySignature(o.key.alg, o.key.jwk, Buffer.concat([raw, sha256(cd)]), Buffer.from(o.signature, 'base64url'))) throw new Error('That passkey isn’t right')
  // a counter that goes back means the passkey was copied (passkeys that sync always send 0)
  if ((auth.signCount || o.key.signCount) && auth.signCount <= o.key.signCount) throw new Error('This passkey looks copied. Remove it and add it again.')
  return auth.signCount
}

/** The site a passkey belongs to: the address without its port. */
export function rpIdFor(host: string): string {
  return host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase()
}
