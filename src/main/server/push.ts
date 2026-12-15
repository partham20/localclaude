// Web Push for the browser version: "Claude finished" and "Claude needs you" on people's phones and
// computers, even with the page closed. Each person turns it on for each of their devices.
//
// Built on Node's crypto with no extra packages: VAPID (RFC 8292) signs who's sending, and the message is
// encrypted for the device (RFC 8291, aes128gcm), so the push service in between can't read it.
import { createECDH, createHmac, createCipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

export interface PushSubscriptionJSON {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

interface StoredSub extends PushSubscriptionJSON {
  userId: string
  /** "iPhone · Safari", from the browser that turned it on */
  device: string
  created: number
}

interface PushFile {
  version: 1
  vapid: { publicKey: string; privateJwk: Record<string, unknown> }
  subs: StoredSub[]
}

export interface PushMessage {
  title: string
  body: string
  /** where a tap goes, a path on this server */
  url: string
  /** a newer message with the same tag replaces the older one */
  tag: string
}

const b64u = (b: Buffer): string => b.toString('base64url')
const unb64u = (s: string): Buffer => Buffer.from(s, 'base64url')
const hmac = (key: Buffer, data: Buffer): Buffer => createHmac('sha256', key).update(data).digest()

/** Encrypt a message for one device (RFC 8291, one aes128gcm record). */
export function encryptPayload(plain: Buffer, p256dh: string, authSecret: string, salt = randomBytes(16)): Buffer {
  const uaPublic = unb64u(p256dh)
  const auth = unb64u(authSecret)
  if (uaPublic.length !== 65 || auth.length < 16) throw new Error('Not a valid push subscription')
  // a new key pair for every message
  const ecdh = createECDH('prime256v1')
  const asPublic = ecdh.generateKeys()
  const shared = ecdh.computeSecret(uaPublic)
  const prkKey = hmac(auth, shared)
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]))
  const prk = hmac(salt, ikm)
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'binary')).subarray(0, 16)
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'binary')).subarray(0, 12)
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  // the last (and only) record ends with 0x02 and no padding
  const body = Buffer.concat([cipher.update(Buffer.concat([plain, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])
  const header = Buffer.alloc(21)
  salt.copy(header, 0)
  header.writeUInt32BE(4096, 16)
  header.writeUInt8(asPublic.length, 20)
  return Buffer.concat([header, asPublic, body])
}

/** The VAPID Authorization header for one push service (RFC 8292). */
export function vapidHeader(endpoint: string, publicKey: string, privateKey: KeyObject, subject: string, now = Date.now()): string {
  const aud = new URL(endpoint).origin
  const head = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = b64u(Buffer.from(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })))
  const sig = sign('sha256', Buffer.from(`${head}.${claims}`), { key: privateKey, dsaEncoding: 'ieee-p1363' })
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${publicKey}`
}

/** A short name for the device, from its browser's user agent. */
export function deviceName(ua: string): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Device'
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'browser'
  return `${os} · ${br}`
}

export class PushStore {
  private data: PushFile
  private key: KeyObject
  /** for tests: replaces the network */
  send: (endpoint: string, init: { method: string; headers: Record<string, string>; body: Buffer }) => Promise<{ status: number }> = async (endpoint, init) => {
    const r = await fetch(endpoint, { ...init, body: new Uint8Array(init.body), signal: AbortSignal.timeout(15_000) })
    return { status: r.status }
  }

  constructor(
    private file: string,
    /** a mailto: or https: address push services can reach the server's admin at */
    private subject: () => string
  ) {
    this.data = this.read()
    this.key = createPrivateKey({ key: this.data.vapid.privateJwk as never, format: 'jwk' })
  }

  private read(): PushFile {
    try {
      if (existsSync(this.file)) {
        const d = JSON.parse(readFileSync(this.file, 'utf8')) as PushFile
        if (d?.vapid?.publicKey && d.vapid.privateJwk && Array.isArray(d.subs)) return d
      }
    } catch {
      /* a fresh file below; devices turn notifications on again */
    }
    // the server's own key pair, made once and kept: devices subscribed with its public half
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const jwk = privateKey.export({ format: 'jwk' }) as Record<string, unknown>
    const raw = createPublicKey(privateKey).export({ format: 'jwk' }) as { x: string; y: string }
    const publicKey = b64u(Buffer.concat([Buffer.from([4]), unb64u(raw.x), unb64u(raw.y)]))
    const d: PushFile = { version: 1, vapid: { publicKey, privateJwk: jwk }, subs: [] }
    this.data = d
    this.write()
    return d
  }

  private write(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.data, null, 1), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  get publicKey(): string {
    return this.data.vapid.publicKey
  }

  /** This device's notifications are on for this person (a device belongs to whoever turned it on last). */
  subscribe(userId: string, sub: PushSubscriptionJSON, device: string): void {
    if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || typeof sub.keys?.p256dh !== 'string' || typeof sub.keys?.auth !== 'string') {
      throw new Error('Not a valid push subscription')
    }
    if (!isPushService(sub.endpoint)) throw new Error('Not a known push service')
    if (unb64u(sub.keys.p256dh).length !== 65 || unb64u(sub.keys.auth).length < 16) throw new Error('Not a valid push subscription')
    this.data.subs = this.data.subs.filter((s) => s.endpoint !== sub.endpoint)
    // a person can't fill the file: their 20 newest devices
    const mine = this.data.subs.filter((s) => s.userId === userId)
    if (mine.length >= 20) {
      const drop = new Set(mine.slice(0, mine.length - 19).map((s) => s.endpoint))
      this.data.subs = this.data.subs.filter((s) => !drop.has(s.endpoint))
    }
    this.data.subs.push({ userId, endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, device: device.slice(0, 60), created: Date.now() })
    this.write()
  }

  unsubscribe(userId: string, endpoint: string): void {
    const before = this.data.subs.length
    this.data.subs = this.data.subs.filter((s) => !(s.endpoint === endpoint && s.userId === userId))
    if (this.data.subs.length !== before) this.write()
  }

  /** When an account is removed: its devices stop getting notifications. */
  forgetUser(userId: string): void {
    const before = this.data.subs.length
    this.data.subs = this.data.subs.filter((s) => s.userId !== userId)
    if (this.data.subs.length !== before) this.write()
  }

  devices(userId: string): { endpoint: string; device: string; created: number }[] {
    return this.data.subs.filter((s) => s.userId === userId).map(({ endpoint, device, created }) => ({ endpoint, device, created }))
  }

  isOn(userId: string, endpoint: string): boolean {
    return this.data.subs.some((s) => s.userId === userId && s.endpoint === endpoint)
  }

  /** Send a message to every device of these people. Devices the push service says are gone are forgotten. */
  async notify(userIds: Iterable<string>, msg: PushMessage): Promise<number> {
    const who = new Set(userIds)
    const subs = this.data.subs.filter((s) => who.has(s.userId))
    const body = Buffer.from(JSON.stringify(msg))
    let sent = 0
    const gone: string[] = []
    await Promise.all(
      subs.map(async (s) => {
        try {
          const r = await this.send(s.endpoint, {
            method: 'POST',
            headers: {
              TTL: '86400',
              Urgency: 'high',
              Topic: msg.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'lc',
              'Content-Encoding': 'aes128gcm',
              'Content-Type': 'application/octet-stream',
              Authorization: vapidHeader(s.endpoint, this.publicKey, this.key, this.subject())
            },
            body: encryptPayload(body, s.keys.p256dh, s.keys.auth)
          })
          if (r.status === 404 || r.status === 410) gone.push(s.endpoint)
          else if (r.status < 300) sent++
        } catch {
          /* the push service is unreachable for now; try again next time */
        }
      })
    )
    if (gone.length) {
      this.data.subs = this.data.subs.filter((s) => !gone.includes(s.endpoint))
      this.write()
    }
    return sent
  }
}

/**
 * Browsers' push services. The server POSTs to a subscription's endpoint, so only these are taken: anything else
 * would let someone make the server send requests into its own network.
 */
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com']

export function isPushService(endpoint: string): boolean {
  let u: URL
  try {
    u = new URL(endpoint)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return false
  const h = u.hostname.toLowerCase()
  return PUSH_HOSTS.some((d) => h === d || h.endsWith('.' + d))
}
