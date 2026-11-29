// Compression for the browser version: the app's code and the bigger answers (a long chat's history)
// go over the network gzip- or Brotli-compressed when the browser accepts it, which makes them
// several times smaller on a phone. The app's own files are compressed once and kept in memory.
import { readFile, stat } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'

const br = promisify(brotliCompress)
const gz = promisify(gzip)

/** answers smaller than this aren't worth compressing */
export const MIN_COMPRESS = 1024

export type Encoding = 'br' | 'gzip' | null

/** The best encoding the browser takes ("br" over "gzip"), or null. */
export function pickEncoding(req: Pick<IncomingMessage, 'headers'>): Encoding {
  const accept = String(req.headers['accept-encoding'] ?? '').toLowerCase()
  const takes = (name: string): boolean => accept.split(',').some((part) => {
    const [token, ...params] = part.trim().split(';')
    if (token.trim() !== name && token.trim() !== '*') return false
    const q = params.map((p) => /^\s*q=([\d.]+)/.exec(p)?.[1]).find(Boolean)
    return q === undefined || Number(q) > 0
  })
  if (takes('br')) return 'br'
  if (takes('gzip')) return 'gzip'
  return null
}

/** Text that compresses well: code, styles, pages, data. Images and fonts are already compressed. */
export function compressible(contentType: string): boolean {
  return /^(text\/|application\/(javascript|json|manifest\+json|xml)|image\/svg\+xml)/.test(contentType)
}

/** Compress one answer. Brotli at a middle setting: much smaller than gzip, and quick enough per request. */
export async function compress(body: Buffer, enc: Exclude<Encoding, null>, forCache = false): Promise<Buffer> {
  if (enc === 'br') return br(body, { params: { [constants.BROTLI_PARAM_QUALITY]: forCache ? 9 : 5, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } })
  return gz(body, { level: forCache ? 9 : 6 })
}

type Cached = { mtimeMs: number; size: number; raw: Buffer; br?: Promise<Buffer>; gzip?: Promise<Buffer> }

/** The app's own files (out/renderer), each compressed once per encoding and kept until it changes on disk. */
export class StaticCache {
  private files = new Map<string, Cached>()

  async get(file: string, enc: Encoding): Promise<{ body: Buffer; encoding: Encoding }> {
    const st = await stat(file)
    let c = this.files.get(file)
    if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size) {
      c = { mtimeMs: st.mtimeMs, size: st.size, raw: await readFile(file) }
      this.files.set(file, c)
    }
    if (!enc || c.raw.length < MIN_COMPRESS) return { body: c.raw, encoding: null }
    const slot = enc === 'br' ? 'br' : 'gzip'
    c[slot] ??= compress(c.raw, enc, true)
    try {
      return { body: await c[slot]!, encoding: enc }
    } catch {
      c[slot] = undefined
      return { body: c.raw, encoding: null }
    }
  }
}
