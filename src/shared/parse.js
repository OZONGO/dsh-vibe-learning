// Shared parser for Vibe Learning's JSON-lines answer protocol.
// This file runs in both the DSH Host (Node) and the bundled browser Client.

import { viewIssue } from './view-schema.js'

export { VIEW_KINDS, VIEW_SCHEMA, viewIssue } from './view-schema.js'

export function scan(text) {
  const objs = []
  let depth = 0
  let start = -1
  let inStr = false
  let escp = false
  const src = String(text ?? '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inStr) {
      if (escp) escp = false
      else if (ch === '\\') escp = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') {
      if (depth > 0) inStr = true
      continue
    }
    if (ch === '{') {
      if (depth === 0) start = i
      depth++
    } else if (ch === '}' && depth > 0) {
      depth--
      if (depth === 0) {
        try {
          const value = JSON.parse(src.slice(start, i + 1))
          if (value && typeof value === 'object' && !Array.isArray(value)) objs.push(value)
        } catch {
          /* ignore malformed object */
        }
        start = -1
      }
    }
  }
  return { objs, tail: depth > 0 ? start : -1 }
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

// One block's accepted form, or null when toBlocks would skip it.
function blockFrom(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  if (o.t === 'text' && typeof o.md === 'string' && o.md.trim()) return { t: 'text', md: o.md }
  if (o.t === 'view' && !viewIssue(o)) return o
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

export function parseAnswer(text) {
  const { objs } = scan(text)
  return { objects: objs, blocks: toBlocks(objs, objs.length ? '' : String(text ?? '')) }
}

export function parseFirstObject(text) {
  const { objs } = scan(text)
  return objs.length ? objs[0] : null
}

export function answerText(qa) {
  return (Array.isArray(qa?.blocks) ? qa.blocks : [])
    .map((b) => {
      if (!b) return ''
      if (b.t === 'text') return b.md
      if (b.t === 'view' && b.kind === 'steps') {
        return (Array.isArray(b.steps) ? b.steps : []).map((x) => x && (x.md || x.say)).filter(Boolean).join(' ')
      }
      return ''
    })
    .filter(Boolean)
    .join(' ')
}

const SVG_LIMIT_BYTES = 12 * 1024

const BANNED_SVG_TAG = /<\/?(?:script|style|foreignObject|image|iframe|object|embed|audio|video|link|a)\b/i

// A small well-formedness check (no DOM in the Node bench). It covers the
// common faults of model-written SVG: unbalanced tags, an unclosed quote, a
// bare & and text outside a root element.
function wellFormedSvg(source) {
  if (typeof source !== 'string' || !/^\s*<svg[\s>]/i.test(source)) return false
  const stack = []
  let i = 0
  while (i < source.length) {
    const lt = source.indexOf('<', i)
    if (lt < 0) break
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4)
      if (end < 0) return false
      i = end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', lt)) {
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
    const name = m[1].toLowerCase()
    if (closing) {
      if (stack.pop() !== name) return false
    } else if (!/\/\s*$/.test(inner)) {
      stack.push(name)
    }
  }
  if (stack.length) return false
  return !/&(?!(?:[a-zA-Z]+|#\d+|#x[\da-fA-F]+);)/.test(source)
}

function sentenceCount(text) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return 0
  return t.split(/[。！？!?]+|(?<=[.!?])\s+/).filter((part) => part.trim()).length
}

// Machine-readable diagnostics for an answer (the bench and service errors use
// it). Counting-only: it never changes what toBlocks accepts.
export function inspectAnswer(text) {
  const src = String(text ?? '')
  const { objs } = scan(src)
  const blocks = toBlocks(objs, objs.length ? '' : src)
  const dropped = []
  let ignored = 0
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i]
    if (blockFrom(o)) continue
    if (o && typeof o === 'object' && !Array.isArray(o) && o.t !== undefined) {
      dropped.push({ index: i, reason: blockReason(o) })
    } else {
      ignored++
    }
  }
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
    rawFallback: objs.length === 0 && blocks.length > 0,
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
