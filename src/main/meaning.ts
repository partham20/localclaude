// Search by meaning (optional, off unless switched on): a small multilingual embedding model
// (multilingual-e5-small, quantized: about 120 MB, Tamil, Malayalam, Hindi and ~100 other languages)
// works out each knowledge passage's meaning in the background, a few passages at a time on one CPU
// thread with pauses in between, and keeps it on disk so each passage is only done once. Nothing is
// downloaded or loaded while it's off.
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { MeaningStatus } from '../shared/types'
import type { KnowledgeIndex, Vec } from './knowledge'

export type { MeaningStatus }

export const MEANING_MODEL = 'Xenova/multilingual-e5-small'
export const MEANING_DIMS = 384
const STORE_FILE = 'meaning-e5-small.bin'
const HASH_BYTES = 16
const RECORD = HASH_BYTES + 4 + MEANING_DIMS

export type Embed = (texts: string[], kind: 'query' | 'passage') => Promise<Float32Array[]>
export interface LoadedModel {
  embed: Embed
  dispose?: () => Promise<unknown> | void
}
export type MeaningLoader = (onProgress: (file: string, loaded: number, total: number) => void) => Promise<LoadedModel>


/** Download (first time, from Hugging Face) and load the model, on one CPU thread. */
export function e5Loader(cacheDir: string, threads = 1): MeaningLoader {
  return async (onProgress) => {
    mkdirSync(cacheDir, { recursive: true })
    const { pipeline, env } = await import('@huggingface/transformers')
    env.cacheDir = cacheDir
    env.allowLocalModels = false
    const options = {
      dtype: 'q8',
      device: 'cpu',
      // one thread: indexing stays in the background and leaves the rest of the computer alone
      session_options: { intraOpNumThreads: threads, interOpNumThreads: 1 },
      progress_callback: (e: { status?: string; file?: string; loaded?: number; total?: number }) => {
        if (e.status === 'progress' && e.file) onProgress(e.file, e.loaded ?? 0, e.total ?? 0)
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const extractor = (await pipeline('feature-extraction', MEANING_MODEL, options as any)) as unknown as {
      (texts: string[], o: { pooling: 'mean'; normalize: boolean }): Promise<{ data: Float32Array; dims: number[] }>
      dispose?: () => Promise<unknown>
    }
    return {
      // e5 wants "query: " and "passage: " in front; long passages are cut at 512 tokens by the tokenizer
      embed: async (texts, kind) => {
        const out = await extractor(
          texts.map((t) => `${kind}: ${t}`),
          { pooling: 'mean', normalize: true }
        )
        const d = out.dims[out.dims.length - 1]
        return texts.map((_, i) => out.data.slice(i * d, (i + 1) * d))
      },
      dispose: () => extractor.dispose?.()
    }
  }
}

/** A vector as 8-bit numbers and one scale (a quarter of the memory of 32-bit floats, nearly the same ranking). */
export function quantize(v: Float32Array): Vec {
  let max = 0
  for (const x of v) max = Math.max(max, Math.abs(x))
  const s = max / 127 || 1
  const q = new Int8Array(v.length)
  for (let i = 0; i < v.length; i++) q[i] = Math.round(v[i] / s)
  return { q, s }
}

const hashOf = (text: string): string => createHash('sha1').update(text).digest('hex').slice(0, HASH_BYTES * 2)
const mb = (bytes: number): number => Math.round((bytes / 1024 / 1024) * 10) / 10
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function folderBytes(dir: string): number {
  let n = 0
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      n += e.isDirectory() ? folderBytes(p) : statSync(p).size
    }
  } catch {
    /* not there yet */
  }
  return n
}

export class Meaning {
  private store = new Map<string, Vec>()
  private storeLoaded = false
  private model: LoadedModel | null = null
  private loading: Promise<LoadedModel> | null = null
  private error: string | undefined
  private progress: Record<string, { loaded: number; total: number }> = {}
  private attached = new Set<KnowledgeIndex>()
  private hashes = new WeakMap<KnowledgeIndex, string[]>()
  private cursor = new WeakMap<KnowledgeIndex, number>()
  private running = false
  private chain: Promise<unknown> = Promise.resolve()
  private embedded = 0
  private embedMs = 0
  private memBefore = 0
  private memAfter = 0
  private lastStatus = 0

  constructor(
    private o: {
      /** where the meanings are kept (and, with the default loader, the model) */
      cacheDir: string
      enabled: () => boolean
      loader?: MeaningLoader
      /** passages per step, and the pause after each step */
      batch?: number
      pauseMs?: number
      onStatus?: (s: MeaningStatus) => void
    }
  ) {}

  private get loader(): MeaningLoader {
    return this.o.loader ?? e5Loader(this.o.cacheDir)
  }

  status(): MeaningStatus {
    let done = 0
    let total = 0
    for (const index of this.attached) {
      total += index.size
      for (const v of index.vectors) if (v) done++
    }
    if (!this.o.enabled()) return { state: 'off', done: 0, total }
    const parts = Object.values(this.progress)
    const bytes = parts.reduce((a, p) => a + p.total, 0)
    const got = parts.reduce((a, p) => a + p.loaded, 0)
    const state: MeaningStatus['state'] = this.error ? 'error' : !this.model ? 'loading' : done < total ? 'indexing' : 'ready'
    return {
      state,
      done,
      total,
      progress: this.loading && bytes ? Math.min(1, got / bytes) : undefined,
      perSecond: this.embedMs ? Math.round((this.embedded / this.embedMs) * 1000 * 10) / 10 : undefined,
      modelMB: this.model && !this.o.loader ? mb(folderBytes(join(this.o.cacheDir, ...MEANING_MODEL.split('/')))) : undefined,
      modelMemoryMB: this.model ? mb(Math.max(0, this.memAfter - this.memBefore)) : undefined,
      memoryMB: mb(process.memoryUsage().rss),
      storeMB: mb(this.store.size * RECORD),
      error: this.error
    }
  }

  private emit(force = false): void {
    const now = Date.now()
    if (!force && now - this.lastStatus < 1000) return
    this.lastStatus = now
    this.o.onStatus?.(this.status())
  }

  /** A newly built index: fill in the meanings already known, and work out the rest (when it's on). */
  attach(index: KnowledgeIndex): void {
    this.attached.add(index)
    if (!this.o.enabled()) return
    this.fill(index)
    void this.kick()
  }

  /** An index that's been replaced or dropped. */
  detach(index: KnowledgeIndex): void {
    this.attached.delete(index)
  }

  /** Switched on or off. Off: the model is let go and the meanings leave memory (they stay on disk). */
  changed(): void {
    if (this.o.enabled()) {
      this.error = undefined
      for (const index of this.attached) this.fill(index)
      void this.kick()
    } else {
      const m = this.model
      this.model = null
      this.loading = null
      void Promise.resolve(m?.dispose?.()).catch(() => {})
      this.store.clear()
      this.storeLoaded = false
      for (const index of this.attached) {
        index.vectors.length = 0
        this.cursor.delete(index)
      }
    }
    this.emit(true)
  }

  /** Forget every meaning, on disk too (another model, or to start over). */
  clear(): void {
    this.store.clear()
    for (const index of this.attached) {
      index.vectors.length = 0
      this.cursor.delete(index)
    }
    rmSync(join(this.o.cacheDir, STORE_FILE), { force: true })
    if (this.o.enabled()) void this.kick()
  }

  /** The question's meaning, when the model is ready (null otherwise: search goes by words alone, it never waits). */
  async query(text: string): Promise<Vec | null> {
    if (!this.o.enabled()) return null
    if (!this.model) {
      void this.load().catch(() => {})
      return null
    }
    const embed = this.model.embed
    const [v] = await this.run(() => embed([text], 'query'))
    return v ? quantize(v) : null
  }

  private run<T>(f: () => Promise<T>): Promise<T> {
    const next = this.chain.then(f, f)
    this.chain = next.catch(() => {})
    return next
  }

  private load(): Promise<LoadedModel> {
    if (this.model) return Promise.resolve(this.model)
    if (this.loading) return this.loading
    this.progress = {}
    this.error = undefined
    this.memBefore = process.memoryUsage().rss
    const loading = this.loader((file, loaded, total) => {
      this.progress[file] = { loaded, total }
      this.emit()
    })
    this.loading = loading
    loading.then(
      (m) => {
        if (this.loading !== loading) return void Promise.resolve(m.dispose?.()).catch(() => {})
        this.model = m
        this.loading = null
        this.memAfter = process.memoryUsage().rss
        this.emit(true)
      },
      (e: unknown) => {
        if (this.loading !== loading) return
        this.loading = null
        this.error = e instanceof Error ? e.message : String(e)
        this.emit(true)
      }
    )
    return loading
  }

  private loadStore(): void {
    if (this.storeLoaded) return
    this.storeLoaded = true
    const file = join(this.o.cacheDir, STORE_FILE)
    if (!existsSync(file)) return
    try {
      const buf = readFileSync(file)
      for (let at = 0; at + RECORD <= buf.length; at += RECORD) {
        const hash = buf.subarray(at, at + HASH_BYTES).toString('hex')
        const s = buf.readFloatLE(at + HASH_BYTES)
        const q = new Int8Array(MEANING_DIMS)
        q.set(new Int8Array(buf.buffer, buf.byteOffset + at + HASH_BYTES + 4, MEANING_DIMS))
        this.store.set(hash, { q, s })
      }
    } catch {
      /* worked out again */
    }
  }

  private save(items: [string, Vec][]): void {
    try {
      mkdirSync(this.o.cacheDir, { recursive: true })
      const buf = Buffer.alloc(items.length * RECORD)
      items.forEach(([hash, v], k) => {
        const at = k * RECORD
        buf.write(hash, at, HASH_BYTES, 'hex')
        buf.writeFloatLE(v.s, at + HASH_BYTES)
        Buffer.from(v.q.buffer, v.q.byteOffset, v.q.length).copy(buf, at + HASH_BYTES + 4)
      })
      appendFileSync(join(this.o.cacheDir, STORE_FILE), buf)
    } catch {
      /* kept in memory; worked out again next run */
    }
  }

  private hashList(index: KnowledgeIndex): string[] {
    let h = this.hashes.get(index)
    if (!h) {
      h = Array.from({ length: index.size }, (_, i) => hashOf(index.passageText(i)))
      this.hashes.set(index, h)
    }
    return h
  }

  private fill(index: KnowledgeIndex): void {
    this.loadStore()
    const hashes = this.hashList(index)
    hashes.forEach((h, i) => {
      const v = this.store.get(h)
      if (v) index.vectors[i] = v
    })
  }

  /** The next few passages with no meaning yet. */
  private nextBatch(n: number): { index: KnowledgeIndex; i: number; hash: string }[] {
    const out: { index: KnowledgeIndex; i: number; hash: string }[] = []
    for (const index of this.attached) {
      const hashes = this.hashList(index)
      let c = this.cursor.get(index) ?? 0
      while (c < index.size && out.length < n) {
        if (!index.vectors[c]) {
          const known = this.store.get(hashes[c])
          if (known) index.vectors[c] = known
          else out.push({ index, i: c, hash: hashes[c] })
        }
        c++
      }
      this.cursor.set(index, c)
      if (out.length >= n) break
    }
    return out
  }

  private async kick(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      const model = await this.load()
      const batch = this.o.batch ?? 8
      while (this.o.enabled() && this.model === model) {
        const items = this.nextBatch(batch)
        if (!items.length) break
        const t = Date.now()
        const vecs = await this.run(() => model.embed(items.map((x) => x.index.passageText(x.i)), 'passage'))
        this.embedMs += Date.now() - t
        this.embedded += items.length
        if (this.model !== model) break
        const saved: [string, Vec][] = []
        items.forEach((x, k) => {
          const v = quantize(vecs[k])
          this.store.set(x.hash, v)
          x.index.vectors[x.i] = v
          saved.push([x.hash, v])
        })
        this.save(saved)
        this.emit()
        await sleep(this.o.pauseMs ?? 50)
      }
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
    } finally {
      this.running = false
      this.emit(true)
    }
  }
}
