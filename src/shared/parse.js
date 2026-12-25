// Shared parser for Vibe Learning's JSON-lines answer protocol.
// This file runs in both the DSH Host (Node) and the bundled browser Client.

import { viewIssue } from './view-schema.js'

export { VIEW_KINDS, VIEW_SCHEMA, viewIssue } from './view-schema.js'

const isSvgString = (value) => typeof value === 'string' && /^\s*<svg[\s>]/i.test(value)
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const isScalar = (value) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

function tryParseObjectAt(src, start) {
  let depth = 0
  let inStr = false
  let escp = false
  for (let i = start; i < src.length; i++) {
    const ch = src[i]
    if (inStr) {
      if (escp) escp = false
      else if (ch === '\\') escp = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') { inStr = true; continue }
    if (ch === '{' || ch === '[') { depth++; continue }
    if (ch === '}' || ch === ']') {
      depth--
      if (depth === 0) {
        if (ch !== '}') return { ok: false }
        try {
          const value = JSON.parse(src.slice(start, i + 1))
          if (value && typeof value === 'object' && !Array.isArray(value)) return { ok: true, end: i + 1, value }
        } catch { /* not a JSON object; try the next brace */ }
        return { ok: false }
      }
      if (depth < 0) return { ok: false }
    }
  }
  return { unclosed: true }
}

const PROTOCOL_OBJECT_START = /^\{\s*"t"\s*:/

export function scan(text) {
  const src = String(text ?? '')
  const objs = []
  let tail = -1
  let i = 0
  while (i < src.length) {
    const start = src.indexOf('{', i)
    if (start < 0) break
    const found = tryParseObjectAt(src, start)
    if (found.ok) {
      objs.push(found.value)
      i = found.end
      tail = -1
      continue
    }
    if (found.unclosed && PROTOCOL_OBJECT_START.test(src.slice(start))) {
      tail = start
      break
    }
    // A stray brace in prose must not swallow valid JSONL objects that follow.
    i = start + 1
  }
  return { objs, tail }
}

// Best-effort completion of a JSON object that is still streaming.
export function repair(s) {
  const src = String(s ?? '')
  const stack = []
  const cuts = []
  let inStr = false
  let escp = false
  const closers = () => stack.slice().reverse().map((c) => (c === '{' ? '}' : ']')).join('')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inStr) {
      if (escp) escp = false
      else if (ch === '\\') escp = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === '{' || ch === '[') stack.push(ch)
    else if (ch === '}' || ch === ']') {
      stack.pop()
      cuts.push([i + 1, closers()])
    } else if (ch === ',') cuts.push([i, closers()])
  }
  const tries = [inStr ? src.slice(0, escp ? -1 : undefined).replace(/\\u[0-9a-fA-F]{0,3}$/, '') + '"' + closers() : src + closers()]
  for (let k = cuts.length - 1; k >= 0 && tries.length < 6; k--) tries.push(src.slice(0, cuts[k][0]) + cuts[k][1])
  for (const candidate of tries) {
    try {
      return JSON.parse(candidate)
    } catch {
      /* try the next candidate */
    }
  }
  return null
}

function viewBlockFrom(o) {
  const block = { t: 'view', kind: o.kind }
  if (o.kind === 'draw') {
    block.svg = o.svg
    if (typeof o.title === 'string' && o.title.trim()) block.title = o.title
    if (typeof o.alt === 'string' && o.alt.trim()) block.alt = o.alt
    // `kept` is written only by the learner clicking ★, never by the model.
    return block
  }
  if (o.kind === 'steps') {
    block.steps = o.steps.map((step) => {
      const clean = {}
      if (typeof step.say === 'string' && step.say) clean.say = step.say
      if (typeof step.md === 'string' && step.md) clean.md = step.md
      if (typeof step.svg === 'string' && step.svg) clean.svg = step.svg
      return clean
    })
    // StepsBlock switches to layered mode on `typeof block.svg === 'string'`.
    if (isSvgString(o.svg)) block.svg = o.svg
    if (typeof o.title === 'string' && o.title.trim()) block.title = o.title
    if (typeof o.alt === 'string' && o.alt.trim()) block.alt = o.alt
    return block
  }
  if (o.kind === 'compare') {
    block.items = o.items.map((it) => ({ name: String(it.name) }))
    block.rows = o.rows.map((r) => ({
      aspect: String(r.aspect),
      values: (Array.isArray(r.values) ? r.values : []).map((v) => (isScalar(v) ? String(v) : '')),
    }))
    if (typeof o.bottom === 'string' && o.bottom) block.bottom = o.bottom
    if (typeof o.title === 'string' && o.title.trim()) block.title = o.title
    return block
  }
  if (o.kind === 'instance') {
    if (typeof o.code === 'string' && o.code.trim()) {
      block.code = o.code
      if (typeof o.lang === 'string' && o.lang) block.lang = o.lang
      if (typeof o.title === 'string' && o.title.trim()) block.title = o.title
      if (Array.isArray(o.marks)) {
        const marks = o.marks
          .filter((m) => isObject(m) && Number.isInteger(m.line))
          .map((m) => ({ line: m.line, note: String(m.note ?? '') }))
        if (marks.length) block.marks = marks
      }
      return block
    }
    block.rows = o.rows.map((r) => ({ label: String(r.label), value: String(r.value) }))
    if (typeof o.title === 'string' && o.title.trim()) block.title = o.title
    return block
  }
  // formula
  block.tex = o.tex
  if (typeof o.title === 'string' && o.title.trim()) block.title = o.title
  if (typeof o.read === 'string' && o.read) block.read = o.read
  if (Array.isArray(o.parts)) {
    const parts = o.parts
      .filter((p) => isObject(p))
      .map((p) => ({ sym: String(p.sym ?? ''), means: String(p.means ?? '') }))
    if (parts.length) block.parts = parts
  }
  return block
}

// One block's clean whitelist copy, or null when toBlocks would skip it.
function blockFrom(o) {
  if (!isObject(o)) return null
  if (o.t === 'text' && typeof o.md === 'string' && o.md.trim()) return { t: 'text', md: o.md }
  if (o.t === 'view' && !viewIssue(o)) return viewBlockFrom(o)
  if (o.t === 'saved' && typeof o.path === 'string' && o.path.trim()) {
    return { t: 'saved', path: String(o.path), note: String(o.note || '') }
  }
  return null
}

export function toBlocks(objs, raw = '') {
  const blocks = []
  for (const o of Array.isArray(objs) ? objs : []) {
    const block = blockFrom(o)
    if (block) blocks.push(block)
  }
  if (!blocks.length && typeof raw === 'string' && raw.trim()) blocks.push({ t: 'text', md: raw.trim() })
  return blocks
}

// Only for an object that claims to be a block (has a `t`) but was not accepted.
function blockReason(o) {
  if (o.t === 'text') return 'text block needs a non-empty md string'
  if (o.t === 'view') {
    const issue = viewIssue(o)
    return issue ? 'view "' + String(o.kind) + '": ' + issue : ''
  }
  if (o.t === 'saved') return 'saved block needs a path'
  return 'unknown block type: ' + JSON.stringify(o.t)
}

// Unclosed protocol JSON such as `{"t":"view","kind":"draw","svg":"<svg` must not
// fall back to a raw text block and get saved as half a line of JSON source.
const PROTOCOL_FRAGMENT_RE = /\{\s*"t"(?:\s*:|(?=\s*$))/

function looksLikeProtocolFragment(src) {
  return src.includes('{') && PROTOCOL_FRAGMENT_RE.test(src)
}

function buildAnswerAnalysis(text) {
  const src = String(text ?? '')
  const { objs, tail } = scan(src)
  const blocks = []
  for (const o of objs) {
    const block = blockFrom(o)
    if (block) blocks.push(block)
  }
  if (objs.length > 0 && tail >= 0) {
    const repaired = repair(src.slice(tail))
    if (isObject(repaired) && repaired.t === 'text') {
      const extra = blockFrom(repaired)
      if (extra) blocks.push(extra)
    }
  }
  let rawFallback = false
  if (objs.length === 0 && !looksLikeProtocolFragment(src)) {
    const fallback = toBlocks([], src)
    if (fallback.length) {
      blocks.push(...fallback)
      rawFallback = true
    }
  }
  const dropped = []
  let ignored = 0
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i]
    if (blockFrom(o)) continue
    if (isObject(o) && o.t !== undefined) {
      dropped.push({ index: i, reason: blockReason(o) })
    } else {
      ignored++
    }
  }
  return { src, objs, blocks, rawFallback, dropped, ignored }
}

export function parseAnswer(text) {
  const { objs, blocks } = buildAnswerAnalysis(text)
  return { objects: objs, blocks }
}

export function parseFirstObject(text) {
  const { objs } = scan(text)
  return objs.length ? objs[0] : null
}

export function answerText(qa) {
  return (Array.isArray(qa?.blocks) ? qa.blocks : [])
    .map((b) => {
      if (!isObject(b)) return ''
      if (b.t === 'text') return typeof b.md === 'string' ? b.md : ''
      if (b.t !== 'view') return ''
      if (b.kind === 'steps') {
        const lines = []
        for (const x of Array.isArray(b.steps) ? b.steps : []) {
          if (!isObject(x)) continue
          if (typeof x.md === 'string' && x.md.trim()) lines.push(x.md)
          else if (typeof x.say === 'string' && x.say.trim()) lines.push(x.say)
        }
        return lines.join(' ')
      }
      if (b.kind === 'formula') {
        let out = typeof b.tex === 'string' ? b.tex : ''
        const parts = (Array.isArray(b.parts) ? b.parts : [])
          .filter((p) => isObject(p))
          .map((p) => String(p.sym ?? '') + ': ' + String(p.means ?? ''))
        if (out && parts.length) out += ' (' + parts.join(', ') + ')'
        if (out && typeof b.read === 'string' && b.read.trim()) out += ' — ' + b.read
        return out
      }
      if (b.kind === 'compare') {
        const names = (Array.isArray(b.items) ? b.items : [])
          .filter((it) => isObject(it) && it.name != null)
          .map((it) => String(it.name))
          .filter(Boolean)
        const rows = (Array.isArray(b.rows) ? b.rows : [])
          .filter((r) => isObject(r))
          .map((r) => String(r.aspect ?? '') + ': '
            + (Array.isArray(r.values) ? r.values : []).map((v) => String(v ?? '')).join(' / '))
        return [
          names.length ? names.join(' | ') : '',
          rows.join('; '),
          typeof b.bottom === 'string' ? b.bottom : '',
        ].filter(Boolean).join(' — ')
      }
      if (b.kind === 'instance') {
        if (typeof b.code === 'string' && b.code.trim()) {
          let out = b.code.slice(0, 1500)
          const notes = (Array.isArray(b.marks) ? b.marks : [])
            .filter((m) => isObject(m) && Number.isInteger(m.line))
            .map((m) => 'line ' + m.line + ': ' + String(m.note ?? ''))
          if (notes.length) out += ' [' + notes.join(', ') + ']'
          return out
        }
        return (Array.isArray(b.rows) ? b.rows : [])
          .filter((r) => isObject(r))
          .map((r) => String(r.label ?? '') + ': ' + String(r.value ?? ''))
          .join('; ')
      }
      // draw SVG markup is intentionally excluded from the text projection.
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

const SVG_LIMIT_BYTES = 12 * 1024

const BANNED_SVG_TAG = /<\/?(?:script|style|foreignObject|image|iframe|object|embed|audio|video|link|a)\b/i

// Only the five predefined XML entities (case-sensitive) and numeric character
// references are legal in SVG XML; HTML entities like &nbsp; are not.
const BAD_ENTITY = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)/

// A small well-formedness check (no DOM in the Node bench). It covers the
// common faults of model-written SVG: unbalanced tags, an unclosed quote, a
// bare & or non-XML entity, and non-whitespace or extra elements outside root.
function wellFormedSvg(source) {
  if (typeof source !== 'string') return false
  const stack = []
  let rootSeen = false
  let rootClosed = false
  let i = 0
  while (i < source.length) {
    const lt = source.indexOf('<', i)
    const textEnd = lt < 0 ? source.length : lt
    if (stack.length === 0 && /\S/.test(source.slice(i, textEnd))) return false
    if (lt < 0) {
      i = source.length
      break
    }
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4)
      if (end < 0) return false
      i = end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', lt)) {
      if (!stack.length) return false
      const end = source.indexOf(']]>', lt + 9)
      if (end < 0) return false
      i = end + 3
      continue
    }
    let quote = ''
    let gt = -1
    for (let j = lt + 1; j < source.length; j++) {
      const c = source[j]
      if (quote) { if (c === quote) quote = '' } else if (c === '"' || c === "'") quote = c
      else if (c === '>') { gt = j; break }
    }
    if (gt < 0) return false
    const inner = source.slice(lt + 1, gt).trim()
    i = gt + 1
    if (!inner) return false
    if (inner[0] === '?' || inner[0] === '!') continue
    const closing = inner[0] === '/'
    const m = /^\/?\s*([A-Za-z_][\w:.-]*)/.exec(inner)
    if (!m) return false
    const name = m[1]
    if (closing) {
      if (inner.slice(m[0].length).trim() !== '') return false
      if (stack.pop() !== name) return false
      if (!stack.length) rootClosed = true
    } else {
      if (!rootSeen) {
        if (name !== 'svg') return false
        rootSeen = true
      } else if (rootClosed || !stack.length) {
        return false
      }
      const selfClosing = /\/\s*$/.test(inner)
      const body = selfClosing ? inner.replace(/\/\s*$/, '') : inner
      if (!validStartTagAttrs(body.slice(m[0].length))) return false
      if (selfClosing) {
        if (!stack.length) rootClosed = true
      } else {
        stack.push(name)
      }
    }
  }
  if (!rootSeen || stack.length) return false
  if (BAD_ENTITY.test(source)) return false
  return hasValidXmlCharRefs(source)
}

function validStartTagAttrs(rest) {
  let i = 0
  while (i < rest.length) {
    const ws = /^\s+/.exec(rest.slice(i))
    if (!ws) return false
    i += ws[0].length
    if (i >= rest.length) break
    const m = /^([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(rest.slice(i))
    if (!m) return false
    const value = m[2] ?? m[3]
    if (value.includes('<')) return false
    i += m[0].length
  }
  return true
}

function hasValidXmlCharRefs(source) {
  const numeric = /&#(?:x([0-9a-fA-F]+)|(\d+));/g
  let m
  while ((m = numeric.exec(source))) {
    const cp = m[1] ? parseInt(m[1], 16) : parseInt(m[2], 10)
    const ok = cp === 0x9 || cp === 0xa || cp === 0xd
      || (cp >= 0x20 && cp <= 0xd7ff)
      || (cp >= 0xe000 && cp <= 0xfffd)
      || (cp >= 0x10000 && cp <= 0x10ffff)
    if (!ok) return false
  }
  return true
}

function sentenceCount(text) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return 0
  return t.split(/[。！？!?]+|(?<=[.!?])\s+/).filter((part) => part.trim()).length
}

// Machine-readable diagnostics for an answer (the bench and service errors use
// it). Counting-only: it never changes what toBlocks accepts.
export function inspectAnswer(text) {
  const { src, objs, blocks, rawFallback, dropped, ignored } = buildAnswerAnalysis(text)
  const byKind = {}
  const stepsPages = []
  const svgSizes = []
  const svgTexts = []
  let textChars = 0
  let textSentences = 0
  for (const b of blocks) {
    if (b.t === 'text') {
      textChars += b.md.length
      textSentences += sentenceCount(b.md)
    }
    if (b.t !== 'view') continue
    byKind[b.kind] = (byKind[b.kind] || 0) + 1
    if (b.kind === 'steps') stepsPages.push(Array.isArray(b.steps) ? b.steps.length : 0)
    if (typeof b.svg === 'string') {
      svgSizes.push(new TextEncoder().encode(b.svg).length)
      svgTexts.push(b.svg)
    }
    if (b.kind === 'steps' && Array.isArray(b.steps)) {
      for (const step of b.steps) {
        if (step && typeof step.svg === 'string') {
          svgSizes.push(new TextEncoder().encode(step.svg).length)
          svgTexts.push(step.svg)
        }
      }
    }
  }
  return {
    chars: src.length,
    objects: objs.length,
    blocks: blocks.length,
    rawFallback,
    ignored,
    dropped,
    views: blocks.filter((b) => b.t === 'view').length,
    byKind,
    stepsPages,
    stepsOutOfRange: stepsPages.filter((n) => n < 3 || n > 7).length,
    svgSizes,
    svgOver12k: svgSizes.filter((n) => n > SVG_LIMIT_BYTES).length,
    svgBadXml: svgTexts.filter((s) => !wellFormedSvg(s)).length,
    svgMissingViewBox: svgTexts.filter((s) => !/<svg\b[^>]*\bviewBox\s*=/i.test(s)).length,
    svgWidthHeight: svgTexts.filter((s) => /<svg\b[^>]*\swidth\s*=/i.test(s) || /<svg\b[^>]*\sheight\s*=/i.test(s)).length,
    svgBannedTags: svgTexts.filter((s) => BANNED_SVG_TAG.test(s)).length,
    textChars,
    textSentences,
    viewsOver2: Math.max(0, blocks.filter((b) => b.t === 'view').length - 2),
  }
}
