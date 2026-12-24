// The single source for answer `view` kinds and their hard validation.
//
// `parse.js` uses `viewIssue` as the runtime check; `test/view-schema.test.mjs`
// uses `VIEW_SCHEMA` to check that prompts/answer-spec.md still documents every
// kind with a parseable example, and that `fields` matches the architecture
// table. Add a kind here and in ViewBlock, then the sync test tells you
// whether the prompt and docs are still in sync.

const isSvg = (value) => typeof value === 'string' && /^\s*<svg[\s>]/i.test(value)
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const isPrimitive = (value) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

export const VIEW_SCHEMA = [
  {
    kind: 'draw',
    fields: 'svg；可选 title、alt',
    check: (o) => (isSvg(o.svg) ? '' : 'svg must be a string starting with <svg'),
  },
  {
    kind: 'steps',
    fields: 'steps[]；可选 svg（分层写法）或每个 step 的 svg（每页一张图）、title、alt；steps[].say 或 md',
    check: (o) => {
      if (!Array.isArray(o.steps) || !o.steps.length) return 'steps must be a non-empty array'
      if (!o.steps.every(isObject)) return 'steps items must be objects'
      return isSvg(o.svg) || o.steps.every((step) => isSvg(step.svg))
        ? ''
        : 'steps needs an svg or every step svg starting with <svg'
    },
  },
  {
    kind: 'compare',
    fields: 'items[{ name }]、rows[{ aspect, values[] }]；可选 bottom、title',
    check: (o) => {
      const itemsOk = Array.isArray(o.items) && o.items.length >= 2
        && o.items.every((it) => isObject(it) && typeof it.name === 'string' && !!it.name.trim())
      const rowsOk = Array.isArray(o.rows)
        && o.rows.every((r) => isObject(r) && typeof r.aspect === 'string' && Array.isArray(r.values))
      return itemsOk && rowsOk ? '' : 'compare needs items (2 or more with names) and rows with aspect and values[]'
    },
  },
  {
    kind: 'instance',
    fields: 'code + marks[{ line, note }]，或 rows[{ label, value }]；可选 title、lang',
    check: (o) => {
      const codeOk = typeof o.code === 'string' && o.code.trim().length > 0
      const rowsOk = Array.isArray(o.rows) && o.rows.length > 0
        && o.rows.every((r) => isObject(r)
          && (typeof r.label === 'string' || typeof r.label === 'number')
          && isPrimitive(r.value))
      return codeOk || rowsOk ? '' : 'instance needs a non-empty code string or a non-empty rows array'
    },
  },
  {
    kind: 'formula',
    fields: 'tex；可选 parts[{ sym, means }]、read、title',
    check: (o) => (typeof o.tex === 'string' && o.tex.trim().length > 0
      ? ''
      : 'formula needs a non-empty tex string'),
  },
]

export const VIEW_KINDS = new Set(VIEW_SCHEMA.map((entry) => entry.kind))

/** '' when the view block passes its kind's check; otherwise a one-line reason. */
export function viewIssue(o) {
  if (!isObject(o)) return 'view block is not an object'
  const entry = VIEW_SCHEMA.find((item) => item.kind === o.kind)
  if (!entry) return 'unknown view kind: ' + JSON.stringify(o.kind)
  return entry.check(o) || ''
}
