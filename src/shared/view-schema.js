// The single source for answer `view` kinds and their hard validation.
//
// `parse.js` uses `viewIssue` as the runtime check; `test/view-schema.test.mjs`
// uses `VIEW_SCHEMA` to check that prompts/answer-spec.md still documents every
// kind with a parseable example, and that `fields` matches the architecture
// table. Add a kind here and in ViewBlock, then the sync test tells you
// whether the prompt and docs are still in sync.

const isSvg = (value) => typeof value === 'string' && /^\s*<svg[\s>]/i.test(value)

export const VIEW_SCHEMA = [
  {
    kind: 'draw',
    fields: 'svg；可选 title、alt、kept（ISO 时间）',
    check: (o) => (isSvg(o.svg) ? '' : 'svg must be a string starting with <svg'),
  },
  {
    kind: 'steps',
    fields: 'steps[]；可选 svg（分层写法）或每个 step 的 svg（每页一张图）、title、alt；steps[].say 或 md',
    check: (o) => {
      if (!Array.isArray(o.steps) || !o.steps.length) return 'steps must be a non-empty array'
      return isSvg(o.svg) || o.steps.some((step) => step && isSvg(step.svg))
        ? ''
        : 'steps needs an svg or at least one step svg starting with <svg'
    },
  },
  {
    kind: 'compare',
    fields: 'items[{ name }]、rows[{ aspect, values[] }]；可选 bottom、title',
    check: (o) => (Array.isArray(o.items) && o.items.length >= 2 && Array.isArray(o.rows)
      ? ''
      : 'compare needs items (2 or more) and a rows array'),
  },
  {
    kind: 'instance',
    fields: 'code + marks[{ line, note }]，或 rows[{ label, value }]；可选 title、lang',
    check: (o) => (typeof o.code === 'string' || Array.isArray(o.rows)
      ? ''
      : 'instance needs a code string or a rows array'),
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
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'view block is not an object'
  const entry = VIEW_SCHEMA.find((item) => item.kind === o.kind)
  if (!entry) return 'unknown view kind: ' + JSON.stringify(o.kind)
  return entry.check(o) || ''
}
