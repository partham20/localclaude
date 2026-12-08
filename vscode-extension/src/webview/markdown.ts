// A small Markdown renderer for Claude's replies: code blocks (with a light syntax highlighter and a
// copy button), inline code, headings, lists, quotes, tables, bold, italics and links. Everything is
// escaped first; links only open http(s) addresses, and file paths in `code` open in the editor.
import { icons } from './icons'

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const KEYWORDS = new Set(
  (
    'abstract as async await break case catch class const continue debugger def default del delete do elif else enum export extends ' +
    'false final finally fn for from func function go if impl implements import in instanceof interface is lambda let loop match mod ' +
    'module mut namespace new nil None not null or and package pass private protected pub public raise readonly return self static ' +
    'struct super switch this throw throws trait true True False try type typedef typeof union unsafe use using var void volatile where ' +
    'while with yield #include #define #ifdef #ifndef #endif #if #else #pragma int char float double long short unsigned signed bool ' +
    'uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t size_t string number boolean undefined any never unknown echo local'
  ).split(' ')
)
const HASH_COMMENTS = /^(py|python|sh|bash|shell|zsh|rb|ruby|yaml|yml|toml|r|perl|pl|ps1|powershell|make|makefile|dockerfile|conf|ini)$/i
const PLAIN = /^(text|txt|plain|md|markdown|log|output)$/i

const HASH_RE = /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?\b|\b0x[\da-f]+\b)|([A-Za-z_$][\w$]*)/gi
const C_RE = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?[uUlLfF]*\b|\b0x[\da-fA-F]+[uUlL]*\b)|(#?[A-Za-z_$][\w$]*)/g

/** Light highlighting for code blocks: comments, strings, numbers, keywords, calls and types. */
export function highlight(code: string, lang: string): string {
  if (/^(diff|patch)$/i.test(lang))
    return code
      .split('\n')
      .map((l) => `<span class="${l.startsWith('+') ? 'tok-add' : l.startsWith('-') ? 'tok-del' : l.startsWith('@@') ? 'tok-hunk' : ''}">${esc(l)}</span>`)
      .join('\n')
  if (PLAIN.test(lang)) return esc(code)
  const re = new RegExp(HASH_COMMENTS.test(lang) ? HASH_RE : C_RE)
  let out = ''
  let last = 0
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (!m[0]) {
      re.lastIndex++
      continue
    }
    out += esc(code.slice(last, m.index))
    last = re.lastIndex
    const [all, comment, str, num, word] = m
    if (comment) out += `<span class="tok-c">${esc(all)}</span>`
    else if (str) out += `<span class="tok-s">${esc(all)}</span>`
    else if (num) out += `<span class="tok-n">${esc(all)}</span>`
    else if (word && KEYWORDS.has(word)) out += `<span class="tok-k">${esc(all)}</span>`
    else if (word && code[re.lastIndex] === '(') out += `<span class="tok-f">${esc(all)}</span>`
    else if (word && /^[A-Z][a-z]/.test(word)) out += `<span class="tok-t">${esc(all)}</span>`
    else out += esc(all)
  }
  return out + esc(code.slice(last))
}

/** A code block as the panel shows it: a header with its language and a copy button. */
export function codeBlock(code: string, lang: string): string {
  return `<div class="codeblock"><div class="code-head"><span>${esc(lang || 'code')}</span><button class="ghost copy" data-copy title="Copy">${icons.copy}<span>Copy</span></button></div><pre class="code"><code>${highlight(code, lang)}</code></pre></div>`
}

/** `src/app.ts:12`: something that looks like a file, to open in the editor */
const PATHLIKE = /^(?:[a-zA-Z]:)?[\w@./\\-]*[\w-]\.[a-zA-Z]\w{0,9}(?::(\d+)(?:-\d+)?)?$/

function inlineCode(c: string): string {
  const p = PATHLIKE.exec(c)
  if (p && !/^\d/.test(c) && !/^v?\d+\.\d+/.test(c))
    return `<code class="path" data-open="${esc(c.replace(/:\d+(-\d+)?$/, ''))}"${p[1] ? ` data-line="${p[1]}"` : ''} title="Open in the editor">${esc(c)}</code>`
  return `<code>${esc(c)}</code>`
}

function inline(text: string): string {
  // inline code first, so nothing inside it is touched
  const code: string[] = []
  let s = text.replace(/`([^`\n]+)`/g, (_m, c: string) => {
    code.push(inlineCode(c))
    return `\u0000${code.length - 1}\u0000`
  })
  s = esc(s)
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, href: string) => `<a href="${href}">${label}</a>`)
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?'"])/g, '$1<a href="$2">$2</a>')
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/__([^_\n]+)__/g, '<b>$1</b>')
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>').replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<i>$2</i>')
  s = s.replace(/~~([^~\n]+)~~/g, '<s>$1</s>')
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => code[Number(i)])
}

export function markdown(src: string): string {
  const lines = src.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const fence = /^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(line)
    if (fence) {
      const close = fence[2]
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(close)) body.push(lines[i++])
      i++
      out.push(codeBlock(body.join('\n'), fence[3]))
      continue
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) {
      const n = Math.min(h[1].length + 2, 6)
      out.push(`<h${n}>${inline(h[2])}</h${n}>`)
      i++
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>')
      i++
      continue
    }
    if (/^\s*>/.test(line)) {
      const q: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''))
      out.push(`<blockquote>${markdown(q.join('\n'))}</blockquote>`)
      continue
    }
    const li = /^(\s*)([-*+]|\d+[.)])\s+/.exec(line)
    if (li) {
      const ordered = /\d/.test(li[2])
      const start = ordered ? parseInt(li[2], 10) : 1
      const items: string[] = []
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i])
        if (m) items.push(m[3])
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) items[items.length - 1] += ' ' + lines[i].trim()
        else break
        i++
      }
      const tag = ordered ? 'ol' : 'ul'
      const task = (t: string): string => t.replace(/^\[( |x|X)\]\s+/, (_m, x: string) => `<span class="task${x.trim() ? ' done' : ''}"></span>`)
      out.push(`<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${items.map((t) => `<li>${task(inline(t))}</li>`).join('')}</${tag}>`)
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
      const cells = (l: string): string[] => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
      const head = cells(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]))
      out.push(
        `<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`
      )
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !/^(\s*)(`{3,}|~{3,}|#{1,6}\s|>|([-*+]|\d+[.)])\s)/.test(lines[i])) para.push(lines[i++])
    if (!para.length) para.push(lines[i++])
    out.push(`<p>${para.map(inline).join('<br>')}</p>`)
  }
  return out.join('\n')
}

export { esc }
