// Pure, DOM-free text repairs for model-written SVG. `sanitizeSvg` calls these
// before DOMParser: models follow the prompt examples and emit
// `<svg viewBox="…">` without xmlns, and occasionally repeat an attribute name.

const SVG_NS = 'http://www.w3.org/2000/svg'

// Index of the `>` that closes the start tag beginning at `lt`, ignoring any
// quoted attribute values that contain a `>`.
function startTagEnd(source, lt) {
  let quote = ''
  for (let i = lt + 1; i < source.length; i++) {
    const c = source[i]
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") {
      quote = c
    } else if (c === '>') {
      return i
    }
  }
  return -1
}

// DOMParser(..., 'image/svg+xml') gives every element namespaceURI === null when
// the root has no xmlns declaration. sanitizeSvg's namespace guard would then
// remove every child. Declare the SVG namespace on the root when it is missing.
export function svgWithNamespace(source) {
  const raw = String(source ?? '')
  const lt = raw.indexOf('<')
  if (lt < 0) return raw
  const gt = startTagEnd(raw, lt)
  if (gt < 0) return raw
  const open = raw.slice(lt, gt + 1)
  if (!/^<svg\b/i.test(open)) return raw
  if (/\sxmlns\s*=/i.test(open)) return raw
  const injected = open.replace(/^<svg\b/i, `<svg xmlns="${SVG_NS}"`)
  return raw.slice(0, lt) + injected + raw.slice(gt + 1)
}

// XML forbids a repeated attribute name; models occasionally emit
// `<g data-step="2-2" data-step="2">`. Drop later duplicates (the first wins,
// as in HTML) so one typo does not hide the whole figure.
export function dedupeSvgAttrs(source) {
  const raw = String(source ?? '')
  let out = ''
  let i = 0
  while (i < raw.length) {
    const lt = raw.indexOf('<', i)
    if (lt < 0) {
      out += raw.slice(i)
      break
    }
    out += raw.slice(i, lt)
    if (raw.startsWith('<!--', lt)) {
      const end = raw.indexOf('-->', lt + 4)
      const stop = end < 0 ? raw.length : end + 3
      out += raw.slice(lt, stop)
      i = stop
      continue
    }
    if (raw.startsWith('<![CDATA[', lt)) {
      const end = raw.indexOf(']]>', lt + 9)
      const stop = end < 0 ? raw.length : end + 3
      out += raw.slice(lt, stop)
      i = stop
      continue
    }
    const gt = startTagEnd(raw, lt)
    if (gt < 0) {
      out += raw.slice(lt)
      break
    }
    const tag = raw.slice(lt, gt + 1)
    i = gt + 1
    if (/^<\s*[!?/]/.test(tag)) {
      out += tag
      continue
    }
    const seen = new Set()
    const attrRe = /\s([^\s=/>]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/g
    let result = ''
    let last = 0
    let m
    while ((m = attrRe.exec(tag))) {
      result += tag.slice(last, m.index)
      const name = m[1].toLowerCase()
      if (!seen.has(name)) {
        seen.add(name)
        result += m[0]
      }
      last = m.index + m[0].length
    }
    result += tag.slice(last)
    out += result
  }
  return out
}

// Models occasionally write a CSS declaration with stray quotes inside a
// style attribute (`style="...;stroke="var(--ink)"`) or a bare & in text.
// Fold those back into valid XML so one typo does not hide the whole figure.
export function repairSvgSource(source) {
  // XML only defines these five named entities; unknown ones (e.g. &nbsp;) make the
  // XML parser fail, so escape them as literal text instead of losing the figure.
  let out = String(source ?? '').replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)/g, '&amp;')
  for (let i = 0; i < 5; i++) {
    const next = out.replace(/(style="[^"<>]*?)="([^"<>]*?)"([^<>]*?>)/g, (m, before, value, rest) => before + ':' + value + '"' + rest)
    if (next === out) break
    out = next
  }
  return dedupeSvgAttrs(out)
}
