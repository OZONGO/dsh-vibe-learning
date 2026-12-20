// The single source for answer `view` kinds and their hard validation.
//
// `parse.js` uses `viewIssue` as the runtime check; `test/answer-spec-sync.test.mjs`
// uses `VIEW_SCHEMA` to check that prompts/answer-spec.md still documents every
// kind with a parseable example. Add a kind here and in ViewBlock, then the
// answer-spec sync test tells you whether the prompt is still in sync.

const isSvg = (value) => typeof value === 'string' && /^\s*<svg[\s>]/i.test(value)

export const VIEW_SCHEMA = [
  {
    kind: 'draw',
    check: (o) => (isSvg(o.svg) ? '' : 'svg must be a string starting with <svg'),
  },
  {
    kind: 'steps',
    check: (o) => {
      if (!Array.isArray(o.steps) || !o.steps.length) return 'steps must be a non-empty array'
      return isSvg(o.svg) || o.steps.some((step) => step && isSvg(step.svg))
        ? ''
        : 'steps needs an svg or at least one step svg starting with <svg'
    },
  },
  {
    kind: 'compare',
    check: (o) => (Array.isArray(o.items) && o.items.length >= 2 && Array.isArray(o.rows)
      ? ''
      : 'compare needs items (2 or more) and a rows array'),
  },
  {
    kind: 'instance',
    check: (o) => (typeof o.code === 'string' || Array.isArray(o.rows)
      ? ''
      : 'instance needs a code string or a rows array'),
  },
  {
    kind: 'formula',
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
