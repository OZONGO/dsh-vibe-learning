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

function blockIssue(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'block is not an object'
  if (o.t === 'text') return typeof o.md === 'string' && o.md.trim() ? '' : 'text block needs a non-empty md string'
  if (o.t === 'view') {
    const issue = viewIssue(o)
    return issue ? 'view "' + String(o.kind) + '": ' + issue : ''
  }
  if (o.t === 'saved') return typeof o.path === 'string' && o.path.trim() ? '' : 'saved block needs a path'
  return 'unknown block type: ' + JSON.stringify(o.t)
}

export function toBlocks(objs, raw = '') {
  const blocks = []
  for (const o of Array.isArray(objs) ? objs : []) {
    if (!o || typeof o !== 'object') continue
    if (o.t === 'text' && typeof o.md === 'string' && o.md.trim()) blocks.push({ t: 'text', md: o.md })
    else if (o.t === 'view' && !viewIssue(o)) blocks.push(o)
    else if (o.t === 'saved' && typeof o.path === 'string' && o.path.trim()) {
      blocks.push({ t: 'saved', path: String(o.path), note: String(o.note || '') })
    }
  }
  if (!blocks.length && typeof raw === 'string' && raw.trim()) blocks.push({ t: 'text', md: raw.trim() })
  return blocks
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

// Machine-readable diagnostics for an answer (the bench and service errors use
// it). Counting-only: it never changes what toBlocks accepts.
export function inspectAnswer(text) {
  const src = String(text ?? '')
  const { objs } = scan(src)
  const blocks = []
  const dropped = []
  for (let i = 0; i < objs.length; i++) {
    const reason = blockIssue(objs[i])
    if (reason) dropped.push({ index: i, reason })
    else blocks.push(objs[i])
  }
  const byKind = {}
  const stepsPages = []
  const svgSizes = []
  let textChars = 0
  for (const b of blocks) {
    if (b.t === 'text') textChars += b.md.length
    if (b.t !== 'view') continue
    byKind[b.kind] = (byKind[b.kind] || 0) + 1
    if (b.kind === 'steps') stepsPages.push(Array.isArray(b.steps) ? b.steps.length : 0)
    if (typeof b.svg === 'string') svgSizes.push(new TextEncoder().encode(b.svg).length)
    if (b.kind === 'steps' && Array.isArray(b.steps)) {
      for (const step of b.steps) {
        if (step && typeof step.svg === 'string') svgSizes.push(new TextEncoder().encode(step.svg).length)
      }
    }
  }
  return {
    chars: src.length,
    objects: objs.length,
    blocks: blocks.length,
    dropped,
    views: blocks.filter((b) => b.t === 'view').length,
    byKind,
    stepsPages,
    stepsOutOfRange: stepsPages.filter((n) => n < 3 || n > 7).length,
    svgSizes,
    svgOver12k: svgSizes.filter((n) => n > SVG_LIMIT_BYTES).length,
    textChars,
  }
}
