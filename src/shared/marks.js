// Pure text-offset helpers for learner marks and note anchors.

export function plainText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

function nearestIndexOf(full, needle, target) {
  if (!needle) return -1
  let best = -1
  let bestDistance = Infinity
  let from = 0
  for (;;) {
    const idx = full.indexOf(needle, from)
    if (idx < 0) break
    const distance = Math.abs(idx - target)
    if (distance < bestDistance) { best = idx; bestDistance = distance }
    from = idx + 1
  }
  return best
}

export function locateMark(full, mark) {
  if (!mark) return null
  const text = String(full ?? '')
  let a = Number(mark.start)
  let b = Number(mark.end)
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < a) return null
  if (plainText(text.slice(a, b)) !== plainText(mark.text)) {
    const needle = String(mark.text ?? '')
    a = nearestIndexOf(text, needle, Number.isFinite(a) ? a : 0)
    if (a < 0) return null
    b = a + needle.length
  }
  return [a, b]
}

export function trimRange(full, start, end) {
  let a = Math.min(start, end)
  let b = Math.max(start, end)
  while (a < b && /\s/.test(full[a])) a++
  while (b > a && /\s/.test(full[b - 1])) b--
  return [a, b]
}

// Merge a new selection into existing marks, using located offsets so stale
// character indices after a text edit do not split/duplicate a mark.
export function mergeMarks(marks, full, start, end) {
  let a = start
  let b = end
  const keep = []
  for (const mark of Array.isArray(marks) ? marks : []) {
    const loc = locateMark(full, mark)
    if (!loc) { keep.push(mark); continue }
    if (loc[1] < a || loc[0] > b) keep.push(mark)
    else { a = Math.min(a, loc[0]); b = Math.max(b, loc[1]) }
  }
  const next = keep.concat([{ start: a, end: b, text: full.slice(a, b) }]).sort((x, y) => x.start - y.start)
  return { start: a, end: b, marks: next }
}
