// Knowledge Claude can search instead of carrying it all in every message: project files too big
// to include in full, folders linked to a project, and your Obsidian vault. Files are split into
// passages and ranked with BM25 (and, when "search by meaning" is on, with a small multilingual
// embedding model too); linked folders are read live from disk (re-read when they change).
import { createSdkMcpServer, tool, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { safeFileName } from '../shared/format'
import { DOC_EXTENSIONS, extractFile } from './extract'
import type { Meaning } from './meaning'

export const KNOWLEDGE_TOOLS = ['mcp__knowledge__search_knowledge', 'mcp__knowledge__read_knowledge', 'mcp__knowledge__list_knowledge']
export const NOTE_TOOL = 'mcp__knowledge__save_note'

export interface KnowledgeDoc {
  /** what Claude and you see: a file name, or the path inside a folder or vault */
  name: string
  /** where it comes from, e.g. "project files" or "Obsidian vault Notes" */
  source: string
  text: string
  /** linked files: where they are on disk */
  path?: string
}

// ---------------------------------------------------------------- words and passages
const STOP = new Set(
  'a an and are as at be but by for from has have he her his i if in into is it its me my no not of on or our she so than that the their them then there these they this to too us was we were what when where which who why will with you your'.split(' ')
)
/** Scripts whose words carry long endings (Tamil கற்றுக்கொண்டேன்): a word also counts by its first syllables. */
const INDIC = /[\p{Script=Tamil}\p{Script=Malayalam}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Oriya}\p{Script=Sinhala}]/u
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
 * Lower-case words (any language, vowel signs included), minus very common English ones, with a light
 * plural fold. A long word in an Indian script also counts by its first three letters (graphemes), so
 * கற்றுக்கொள் finds கற்றுக்கொண்டேன்.
 */
export function tokenize(s: string): string[] {
  const out: string[] = []
  for (const w of s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []) {
    if (w.length < 2 || STOP.has(w)) continue
    if (INDIC.test(w)) {
      out.push(w)
      // (five letters take at least five code points)
      if (w.length >= 5) {
        let stem = ''
        let n = 0
        for (const g of graphemes.segment(w)) {
          if (n < 3) stem += g.segment
          if (++n >= 5) break
        }
        if (n >= 5) out.push(stem)
      }
      continue
    }
    out.push(w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)
  }
  return out
}

export interface Passage {
  start: number
  end: number
  /** the Markdown heading or PDF page it falls under */
  heading: string
}

const PASSAGE = 1200
/** how much a long paragraph's pieces share, so a sentence cut in two is whole in one of them */
const OVERLAP = 150

/** The last good place to cut `slice` past `min`: a sentence end, else a line end, else a space. */
function lastBreak(slice: string, min: number): number {
  for (const re of [/[.!?।॥。]["')\]]*\s/g, /\n/g, /\s/g]) {
    let cut = -1
    for (const m of slice.matchAll(re)) {
      const at = (m.index ?? 0) + m[0].length - 1
      if (at >= min) cut = at
    }
    if (cut > 0) return cut
  }
  return -1
}

/** A block longer than a passage, in pieces that end at sentences and overlap a little. */
function pieces(text: string, start: number, end: number): [number, number][] {
  const out: [number, number][] = []
  let s = start
  while (s < end) {
    let e = Math.min(end, s + PASSAGE)
    if (e < end) {
      const cut = lastBreak(text.slice(s, e), PASSAGE / 2)
      if (cut > 0) e = s + cut
    }
    out.push([s, e])
    if (e >= end) break
    let next = e - OVERLAP
    const ws = text.slice(next, e).search(/\s/)
    next = ws >= 0 ? next + ws + 1 : e
    while (next < end && /\s/.test(text[next])) next++
    s = next > s ? next : e
  }
  return out
}

/**
 * Split text into passages of up to 1200 characters on paragraph boundaries, remembering headings and
 * pages. A fenced code block stays together (its blank lines and `# comments` don't split it), and a
 * paragraph too long for one passage is cut at sentence ends, with a little overlap.
 */
export function passages(text: string): Passage[] {
  // blocks: paragraphs, with a heading line starting a new one
  const blocks: { start: number; end: number; heading?: string }[] = []
  let cur: { start: number; end: number; heading?: string } | null = null
  let fence: string | null = null
  for (let i = 0; i <= text.length; ) {
    let nl = text.indexOf('\n', i)
    if (nl < 0) nl = text.length
    const line = text.slice(i, nl)
    const trimmed = line.trim()
    const at = i + (line.length - line.trimStart().length)
    if (fence) {
      if (cur) cur.end = nl
      else cur = { start: at, end: nl }
      if (trimmed.startsWith(fence)) fence = null
    } else if (!trimmed) {
      if (cur) blocks.push(cur)
      cur = null
    } else {
      const h = /^#{1,6}\s+(.+)$/.exec(trimmed)?.[1] ?? /^\[Page \d+\]/.exec(trimmed)?.[0]
      if (h !== undefined) {
        if (cur) blocks.push(cur)
        cur = { start: at, end: nl, heading: h.trim() }
      } else if (!cur) cur = { start: at, end: nl }
      else cur.end = nl
      const f = /^(`{3,}|~{3,})/.exec(trimmed)
      if (f) fence = f[1]
    }
    i = nl + 1
  }
  if (cur) blocks.push(cur)

  const out: Passage[] = []
  let heading = ''
  let p: Passage | null = null
  for (const b of blocks) {
    // a new section, or a block too long for one passage, starts a new passage
    const long = b.end - b.start > PASSAGE
    if (p && (b.heading !== undefined || long || b.end - p.start > PASSAGE)) {
      out.push(p)
      p = null
    }
    if (b.heading !== undefined) heading = b.heading
    if (long) {
      for (const [s, e] of pieces(text, b.start, b.end)) out.push({ start: s, end: e, heading })
      continue
    }
    if (!p) p = { start: b.start, end: b.end, heading }
    else p.end = b.end
  }
  if (p) out.push(p)
  return out
}

// ---------------------------------------------------------------- the index
export interface Hit {
  doc: KnowledgeDoc
  passage: Passage
  score: number
}

/** The passages of a set of documents, with what BM25 needs to rank them. */
export class KnowledgeIndex {
  readonly docs: KnowledgeDoc[]
  private items: { doc: number; p: Passage; len: number }[] = []
  private postings = new Map<string, [number, number][]>()
  private nameTerms: Set<string>[] = []
  private totalLen = 0
  /** each passage's meaning (an embedding), when search by meaning is on and it has been worked out */
  readonly vectors: (Vec | undefined)[] = []

  constructor(docs: KnowledgeDoc[]) {
    this.docs = docs
    docs.forEach((d, di) => {
      this.nameTerms.push(new Set(tokenize(d.name.replace(/\.[^.]+$/, ''))))
      const ps = passages(d.text)
      // a file with no text still has a name to find it by
      if (!ps.length) ps.push({ start: 0, end: 0, heading: '' })
      for (const p of ps) {
        const idx = this.items.length
        const tf = new Map<string, number>()
        // the file's name counts as part of its first passage
        const words = tokenize(d.text.slice(p.start, p.end) + ' ' + p.heading + (p === ps[0] ? ' ' + d.name.replace(/\.[^./]+$/, '') : ''))
        for (const w of words) tf.set(w, (tf.get(w) ?? 0) + 1)
        for (const [w, n] of tf) {
          let list = this.postings.get(w)
          if (!list) this.postings.set(w, (list = []))
          list.push([idx, n])
        }
        this.items.push({ doc: di, p, len: words.length })
        this.totalLen += words.length
      }
    })
  }

  get size(): number {
    return this.items.length
  }

  /** A passage's text (with its file and heading), as search by meaning reads it. */
  passageText(i: number): string {
    const it = this.items[i]
    const d = this.docs[it.doc]
    const text = d.text.slice(it.p.start, it.p.end).trim()
    return `${d.name.replace(/\.[^./]+$/, '')}${it.p.heading ? ' › ' + it.p.heading : ''}\n${text}`
  }

  /** @internal how many passages hold a word */
  df(term: string): number {
    return this.postings.get(term)?.length ?? 0
  }
  /** @internal */
  get words(): number {
    return this.totalLen
  }
  /** @internal BM25 scores of this index's passages, with word weights shared across every index searched */
  bm25(terms: string[], idf: Map<string, number>, avg: number): Map<number, number> {
    const scores = new Map<number, number>()
    for (const t of terms) {
      const list = this.postings.get(t)
      const w = idf.get(t)
      if (!list || w === undefined) continue
      for (const [i, tf] of list) {
        const len = this.items[i].len
        const s = (w * (tf * 2.2)) / (tf + 1.2 * (0.25 + (0.75 * len) / avg))
        scores.set(i, (scores.get(i) ?? 0) + s + (this.nameTerms[this.items[i].doc].has(t) ? w * 0.5 : 0))
      }
    }
    return scores
  }
  /** @internal */
  hit(i: number, score: number): Hit {
    const it = this.items[i]
    return { doc: this.docs[it.doc], passage: it.p, score }
  }

  search(query: string, limit = 8): Hit[] {
    return searchIndexes([this], query, limit)
  }
}

/** A meaning (an embedding) as 8-bit numbers times one scale. */
export interface Vec {
  q: Int8Array
  s: number
}
/** One question's meaning (from the same model as the passages'), for search by meaning. */
export type QueryVector = Vec

const RRF = 60
/** Passages of every index whose meaning is at least this close to the question's count (cosine). */
const MIN_SIMILARITY = 0.75

/** Cosine similarity (the vectors are normalized). */
function dot(a: Vec, b: Vec): number {
  let s = 0
  const x = a.q
  const y = b.q
  for (let i = 0; i < x.length; i++) s += x[i] * y[i]
  return s * a.s * b.s
}

/**
 * The best passages across several indexes, ranked as one: BM25 with word weights from all of them
 * together (so a small project's scores aren't inflated next to a big vault's), and when the question's
 * meaning is given, the passages closest in meaning too, the two lists merged by rank (reciprocal rank
 * fusion). At most three passages from one file.
 */
export function searchIndexes(indexes: KnowledgeIndex[], query: string, limit = 8, meaning?: QueryVector | null): Hit[] {
  const phrases = [...query.matchAll(/"([^"]+)"/g)].map((m) => m[1].toLowerCase().trim()).filter(Boolean)
  const terms = [...new Set(tokenize(query))]
  const N = indexes.reduce((n, x) => n + x.size, 0)
  if (!N || (!terms.length && !meaning)) return []
  const avg = Math.max(1, indexes.reduce((n, x) => n + x.words, 0) / N)
  const idf = new Map<string, number>()
  for (const t of terms) {
    const df = indexes.reduce((n, x) => n + x.df(t), 0)
    if (df) idf.set(t, Math.log(1 + (N - df + 0.5) / (df + 0.5)))
  }
  const keyed = (x: number, i: number): string => `${x}:${i}`
  const words: { key: string; hit: Hit }[] = []
  indexes.forEach((index, x) => {
    for (const [i, score] of index.bm25(terms, idf, avg)) {
      const hit = index.hit(i, score)
      const text = phrases.length ? hit.doc.text.slice(hit.passage.start, hit.passage.end).toLowerCase() : ''
      hit.score += phrases.filter((p) => text.includes(p)).length * 5
      words.push({ key: keyed(x, i), hit })
    }
  })
  words.sort((a, b) => b.hit.score - a.hit.score)

  let ranked: Hit[]
  if (!meaning) ranked = words.map((w) => w.hit)
  else {
    const near: { key: string; hit: Hit; sim: number }[] = []
    indexes.forEach((index, x) => {
      index.vectors.forEach((v, i) => {
        if (!v) return
        const sim = dot(meaning, v)
        if (sim >= MIN_SIMILARITY) near.push({ key: keyed(x, i), hit: index.hit(i, 0), sim })
      })
    })
    near.sort((a, b) => b.sim - a.sim)
    // only passages close to the best one: a far-off question shouldn't fill the list with noise
    const best = near[0]?.sim ?? 0
    const fused = new Map<string, Hit>()
    const add = (list: { key: string; hit: Hit }[]): void =>
      list.slice(0, 50).forEach(({ key, hit }, r) => {
        const h = fused.get(key) ?? { ...hit, score: 0 }
        h.score += 1 / (RRF + r + 1)
        fused.set(key, h)
      })
    add(words)
    add(near.filter((n) => n.sim >= best - 0.1))
    ranked = [...fused.values()].sort((a, b) => b.score - a.score)
  }
  // at most three passages from one file, so one long file doesn't crowd out the rest
  const perDoc = new Map<KnowledgeDoc, number>()
  return ranked
    .filter((h) => {
      const n = (perDoc.get(h.doc) ?? 0) + 1
      perDoc.set(h.doc, n)
      return n <= 3
    })
    .slice(0, limit)
}

// ---------------------------------------------------------------- linked folders (read live)
export const FOLDER_EXTENSIONS = ['.md', '.markdown', '.txt', '.text', '.csv', '.org', '.rst', ...DOC_EXTENSIONS]
const MAX_FOLDER_FILES = 5000
const SKIP_DIRS = new Set(['node_modules', '.git', '.obsidian', '.trash', '.venv', '__pycache__'])

interface CachedFile {
  mtimeMs: number
  size: number
  text: string | null
}

/** Files under a folder that can be knowledge (hidden folders and dependencies skipped). */
export function listFolder(root: string, max = MAX_FOLDER_FILES): { files: string[]; more: boolean } {
  const files: string[] = []
  const walk = (dir: string): void => {
    let entries: import('node:fs').Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (files.length > max) return
      if (e.isDirectory()) {
        if (!e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) walk(join(dir, e.name))
      } else if (e.isFile() && FOLDER_EXTENSIONS.includes(extname(e.name).toLowerCase())) files.push(join(dir, e.name))
    }
  }
  walk(root)
  return { files: files.slice(0, max), more: files.length > max }
}

/** Text taken out of PDFs and Office files is kept here, so a restart doesn't read them all again. */
const TEXT_CACHE = 'knowledge-text.json'

/**
 * Keeps each source's index, rebuilding a folder's only when its files change. With a cache folder, the
 * text of PDFs and Office files is kept on disk between runs; with `meaning`, new indexes are handed to
 * search by meaning (which works out their passages' meaning in the background when it's on).
 */
export class KnowledgeService {
  private files = new Map<string, CachedFile>()
  private indexes = new Map<string, { sig: string; index: KnowledgeIndex; checkedAt: number; more: boolean }>()
  private diskText: Record<string, CachedFile> | null = null
  private saveTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private o: { cacheDir?: string; meaning?: Meaning } = {}) {}

  get meaning(): Meaning | undefined {
    return this.o.meaning
  }

  /** Every index built so far (for search by meaning, when it's switched on). */
  all(): KnowledgeIndex[] {
    return [...this.indexes.values()].map((e) => e.index)
  }

  /** The question's meaning, when search by meaning is on and ready (null otherwise: words alone). */
  async queryVector(query: string): Promise<QueryVector | null> {
    return this.o.meaning ? this.o.meaning.query(query) : null
  }

  private cachedText(path: string, st: { mtimeMs: number; size: number }): string | null | undefined {
    if (!this.o.cacheDir || !DOC_EXTENSIONS.includes(extname(path).toLowerCase())) return undefined
    if (!this.diskText) {
      try {
        this.diskText = JSON.parse(readFileSync(join(this.o.cacheDir, TEXT_CACHE), 'utf8')) as Record<string, CachedFile>
      } catch {
        this.diskText = {}
      }
    }
    const c = this.diskText[path]
    return c && c.mtimeMs === st.mtimeMs && c.size === st.size ? c.text : undefined
  }

  private rememberText(path: string, f: CachedFile): void {
    if (!this.o.cacheDir || !this.diskText || !DOC_EXTENSIONS.includes(extname(path).toLowerCase())) return
    this.diskText[path] = f
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.saveText()
    }, 2000)
    this.saveTimer.unref?.()
  }

  /** Write the text cache now (also on quit). */
  saveText(): void {
    if (!this.o.cacheDir || !this.diskText) return
    try {
      // only files still on disk
      const keep: Record<string, CachedFile> = {}
      for (const [p, f] of Object.entries(this.diskText)) if (this.files.has(p) || existsSync(p)) keep[p] = f
      this.diskText = keep
      mkdirSync(this.o.cacheDir, { recursive: true })
      const file = join(this.o.cacheDir, TEXT_CACHE)
      writeFileSync(file + '.tmp', JSON.stringify(keep))
      renameSync(file + '.tmp', file)
    } catch {
      /* a cache: it's fine to read the files again next time */
    }
  }

  /** A linked folder's notes and documents. */
  async folder(root: string, label: string): Promise<{ index: KnowledgeIndex; more: boolean }> {
    const key = 'folder:' + resolve(root)
    const cached = this.indexes.get(key)
    // don't re-scan on every search
    if (cached && Date.now() - cached.checkedAt < 15_000) return cached
    const { files, more } = listFolder(root)
    const parts: string[] = []
    const docs: KnowledgeDoc[] = []
    for (const path of files) {
      let st: import('node:fs').Stats
      try {
        st = statSync(path)
      } catch {
        continue
      }
      let f = this.files.get(path)
      if (!f || f.mtimeMs !== st.mtimeMs || f.size !== st.size) {
        let text = this.cachedText(path, st)
        if (text === undefined) {
          text = null
          try {
            text = await extractFile(path)
          } catch {
            /* unreadable files are left out */
          }
          f = { mtimeMs: st.mtimeMs, size: st.size, text }
          this.rememberText(path, f)
        } else f = { mtimeMs: st.mtimeMs, size: st.size, text }
        this.files.set(path, f)
      }
      parts.push(`${path}:${f.mtimeMs}:${f.size}`)
      if (f.text) docs.push({ name: relative(root, path).split(sep).join('/'), source: label, text: f.text, path })
    }
    const sig = parts.join('|')
    if (cached && cached.sig === sig) {
      cached.checkedAt = Date.now()
      return cached
    }
    const entry = { sig, index: new KnowledgeIndex(docs), checkedAt: Date.now(), more }
    if (cached) this.o.meaning?.detach(cached.index)
    this.indexes.set(key, entry)
    this.o.meaning?.attach(entry.index)
    return entry
  }

  /** A project's stored knowledge files. */
  project(id: string, version: number, files: { id: string; name: string }[], contents: () => Record<string, string>): KnowledgeIndex {
    const key = 'project:' + id
    const sig = String(version)
    const cached = this.indexes.get(key)
    if (cached && cached.sig === sig) return cached.index
    const text = contents()
    const index = new KnowledgeIndex(files.map((f) => ({ name: f.name, source: 'project files', text: text[f.id] ?? '' })))
    if (cached) this.o.meaning?.detach(cached.index)
    this.indexes.set(key, { sig, index, checkedAt: Date.now(), more: false })
    this.o.meaning?.attach(index)
    return index
  }

  /** Forget a folder's index (after Claude writes a note there, or when it's unlinked). */
  invalidate(root: string): void {
    const key = 'folder:' + resolve(root)
    const e = this.indexes.get(key)
    if (e) this.o.meaning?.detach(e.index)
    this.indexes.delete(key)
  }
}

// ---------------------------------------------------------------- the tools Claude uses
export interface NoteTarget {
  /** the vault folder */
  root: string
  /** Photon's folder inside it */
  folder: string
}

const fmtHit = (h: Hit, n: number): string => {
  const text = h.doc.text.slice(h.passage.start, h.passage.end).replace(/\s+/g, ' ').trim()
  const where = h.passage.heading ? ` › ${h.passage.heading}` : ''
  return `[${n}] ${h.doc.name}${where} (${h.doc.source}; chars ${h.passage.start}-${h.passage.end})\n${text}`
}

export function createKnowledgeServer(ctx: {
  /** the indexes this chat can search */
  indexes: () => Promise<KnowledgeIndex[]>
  /** what the sources are, for Claude's instructions */
  describe: string
  /** search by meaning (when it's on for this chat): the question's meaning, or null when it isn't ready */
  meaning?: (query: string) => Promise<QueryVector | null>
  /** a line about search by meaning still working through the passages, if it is */
  meaningNote?: () => string | undefined
  /** where save_note writes (when you let Claude write notes) */
  notes?: NoteTarget
  onNoteSaved?: (path: string) => void
}) {
  const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] })
  const fail = (text: string) => ({ ...ok(text), isError: true })
  const allDocs = async (): Promise<KnowledgeDoc[]> => (await ctx.indexes()).flatMap((i) => i.docs)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tools: SdkMcpToolDefinition<any>[] = [
    tool(
      'search_knowledge',
      `Search ${ctx.describe} for passages about something. Use a few distinctive words (or a "quoted phrase"). Returns the best passages with their file; read more of a file with read_knowledge.`,
      { query: z.string().min(1), limit: z.number().int().min(1).max(20).optional() },
      async (args) => {
        const indexes = await ctx.indexes()
        const meaning = ctx.meaning ? await ctx.meaning(args.query).catch(() => null) : null
        const hits = searchIndexes(indexes, args.query, args.limit ?? 8, meaning)
        const note = meaning ? ctx.meaningNote?.() : undefined
        if (!hits.length) return ok(`Nothing matches "${args.query}". Try other words, or list_knowledge to see what's there.`)
        return ok(hits.map((h, i) => fmtHit(h, i + 1)).join('\n\n') + (note ? `\n\n(${note})` : ''))
      },
      { alwaysLoad: true, searchHint: 'search notes documents files knowledge vault obsidian project', annotations: { title: 'Search knowledge', readOnlyHint: true } }
    ),
    tool(
      'read_knowledge',
      'Read a knowledge file (by the name search_knowledge or list_knowledge showed), from `offset` characters for up to `max_chars`.',
      { name: z.string(), offset: z.number().int().min(0).optional(), max_chars: z.number().int().min(500).max(100_000).optional() },
      async (args) => {
        const docs = await allDocs()
        const want = args.name.trim().toLowerCase()
        const doc =
          docs.find((d) => d.name.toLowerCase() === want) ??
          docs.find((d) => d.name.toLowerCase() === want + '.md') ??
          docs.find((d) => d.name.toLowerCase().endsWith('/' + want) || d.name.toLowerCase().endsWith('/' + want + '.md'))
        if (!doc) return fail(`No knowledge file named "${args.name}". Use list_knowledge to see the names.`)
        const from = Math.min(args.offset ?? 0, doc.text.length)
        const max = args.max_chars ?? 20_000
        const part = doc.text.slice(from, from + max)
        const rest = doc.text.length - from - part.length
        return ok(`${doc.name} (${doc.source}; chars ${from}-${from + part.length} of ${doc.text.length})\n\n${part}${rest > 0 ? `\n\n… ${rest} more characters: read on with offset ${from + part.length}` : ''}`)
      },
      { alwaysLoad: true, annotations: { title: 'Read knowledge', readOnlyHint: true } }
    ),
    tool(
      'list_knowledge',
      'List the knowledge files (optionally only those whose path contains `filter`).',
      { filter: z.string().optional() },
      async (args) => {
        const f = args.filter?.toLowerCase()
        const docs = (await allDocs()).filter((d) => !f || d.name.toLowerCase().includes(f))
        if (!docs.length) return ok('No knowledge files' + (f ? ` matching "${args.filter}"` : '') + '.')
        const shown = docs.slice(0, 300).map((d) => `- ${d.name} (${d.source}, ${d.text.length.toLocaleString()} chars)`)
        return ok(shown.join('\n') + (docs.length > 300 ? `\n… and ${docs.length - 300} more (use a filter)` : ''))
      },
      { alwaysLoad: true, annotations: { title: 'List knowledge', readOnlyHint: true } }
    )
  ]
  if (ctx.notes) {
    const notes = ctx.notes
    tools.push(
      tool(
        'save_note',
        `Save a Markdown note into the user's Obsidian vault (in ${notes.folder}/Notes). Use it when the user asks you to write something down, or to keep a summary, plan or reference for later. Use [[wikilinks]] to link other notes. Existing notes are only changed with append: true.`,
        { title: z.string().min(1).max(120), content: z.string().min(1), subfolder: z.string().optional().describe('folder inside Notes, e.g. "Recipes"'), append: z.boolean().optional() },
        async (args) => {
          const base = resolve(notes.root, notes.folder, 'Notes')
          const dir = resolve(base, ...(args.subfolder ?? '').split(/[\\/]+/).filter(Boolean).map((p) => safeFileName(p, 60)))
          if (dir !== base && !dir.startsWith(base + sep)) return fail('That folder is outside the notes folder.')
          const file = join(dir, safeFileName(args.title, 120) + '.md')
          const exists = existsSync(file)
          if (exists && !args.append) return fail(`A note called "${basename(file)}" already exists. Pass append: true to add to it, or pick another title.`)
          mkdirSync(dir, { recursive: true })
          const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
          const body = exists
            ? readFileSync(file, 'utf8').replace(/\s*$/, '') + `\n\n---\n_Added by Claude, ${stamp}_\n\n${args.content.trim()}\n`
            : `---\ncreated: ${stamp}\nsource: Photon\n---\n\n${args.content.trim()}\n`
          writeFileSync(file, body)
          ctx.onNoteSaved?.(file)
          return ok(`${exists ? 'Added to' : 'Saved'} ${relative(notes.root, file).split(sep).join('/')} in the vault.`)
        },
        { alwaysLoad: true, annotations: { title: 'Save note', readOnlyHint: false, destructiveHint: false } }
      )
    )
  }
  return createSdkMcpServer({
    name: 'knowledge',
    version: '1.0.0',
    instructions: `Search ${ctx.describe} with search_knowledge before answering questions they might cover, and say which file an answer comes from.`,
    tools
  })
}
