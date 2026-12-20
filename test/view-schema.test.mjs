import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEW_KINDS, VIEW_SCHEMA, viewIssue } from '../src/shared/view-schema.js'
import { inspectAnswer, parseAnswer, toBlocks } from '../src/shared/parse.js'
import { buildAskPrompt } from '../src/host/prompt.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const answerSpec = fs.readFileSync(path.join(root, 'prompts', 'answer-spec.md'), 'utf8')

test('answer-spec documents every view kind and keeps a parseable example for each', () => {
  const documented = new Set([...answerSpec.matchAll(/"kind"\s*:\s*"([^"]+)"/g)].map((m) => m[1]))
  assert.deepEqual([...documented].sort(), [...VIEW_KINDS].sort())

  const passed = new Set()
  for (const line of answerSpec.split(/\r?\n/).filter((l) => l.trim().startsWith('{'))) {
    const object = JSON.parse(line)
    if (object.t === 'view' && toBlocks([object], '').length) passed.add(object.kind)
  }
  for (const kind of VIEW_KINDS) assert.ok(passed.has(kind), `answer-spec should have a usable ${kind} example`)
  assert.equal(VIEW_SCHEMA.length, VIEW_KINDS.size)
})

test('VIEW_SCHEMA field descriptions match the architecture table', () => {
  const architecture = fs.readFileSync(path.join(root, 'docs', 'architecture.md'), 'utf8')
  for (const entry of VIEW_SCHEMA) {
    const line = architecture.split('\n').find((row) => row.startsWith('| `' + entry.kind + '` |'))
    assert.ok(line, `architecture table should have a row for ${entry.kind}`)
    const cells = line.split('|').map((cell) => cell.trim().replaceAll('`', '').replaceAll('*', ''))
    assert.equal(cells[2], entry.fields, `${entry.kind} fields should match VIEW_SCHEMA.fields`)
  }
})

test('buildAskPrompt carries the VIEW_SCHEMA field list', () => {
  const prompt = buildAskPrompt({
    topic: { title: 't', scope: '', learner: '', sources: [], qas: [] },
    question: 'q',
  })
  for (const entry of VIEW_SCHEMA) assert.ok(prompt.includes(entry.fields), `${entry.kind} fields should be in the prompt`)
})

test('viewIssue reports why a view block is rejected instead of silently dropping it', () => {
  assert.equal(viewIssue({ kind: 'draw', svg: '<svg viewBox="0 0 10 10"></svg>' }), '')
  assert.match(viewIssue({ kind: 'draw', svg: 'not svg' }), /svg/)
  assert.match(viewIssue({ kind: 'steps', steps: [] }), /non-empty/)
  assert.match(viewIssue({ kind: 'nope' }), /unknown view kind/)
  assert.match(viewIssue(null), /not an object/)
})

test('inspectAnswer counts blocks, dropped objects and prompt-rule violations', () => {
  const ok = inspectAnswer([
    '{"t":"text","md":"hello"}',
    '{"t":"view","kind":"draw","svg":"<svg viewBox=\\"0 0 10 10\\"></svg>"}',
  ].join('\n'))
  assert.equal(ok.blocks, 2)
  assert.equal(ok.views, 1)
  assert.deepEqual(ok.byKind, { draw: 1 })
  assert.equal(ok.dropped.length, 0)

  const bad = inspectAnswer([
    '{"t":"text","md":"hello"}',
    '{"t":"view","kind":"draw","svg":"nope"}',
    '{"t":"view","kind":"steps","steps":[{"say":"a"},{"say":"b"}],"svg":"<svg></svg>"}',
  ].join('\n'))
  assert.equal(bad.blocks, 2)
  assert.equal(bad.dropped.length, 1)
  assert.match(bad.dropped[0].reason, /draw/)
  assert.equal(bad.stepsOutOfRange, 1)

  const big = inspectAnswer('{"t":"view","kind":"draw","svg":"<svg>' + 'x'.repeat(13000) + '</svg>"}')
  assert.equal(big.svgOver12k, 1)
})

test('inspectAnswer agrees with parseAnswer on the raw-text fallback', () => {
  const text = '直接回答：这是一个纯文本回答。'
  const parsed = parseAnswer(text)
  const info = inspectAnswer(text)
  assert.equal(parsed.blocks.length, 1)
  assert.equal(info.blocks, parsed.blocks.length)
  assert.equal(info.rawFallback, true)
  assert.equal(info.dropped.length, 0)
})

test('inspectAnswer ignores stray JSON objects and still matches parseAnswer', () => {
  const text = [
    '{"t":"text","md":"JSON 里花括号要成对。"}',
    '例如 {"name":"Alice","age":30} 就是一个 JSON 对象。',
    '{"t":"view","kind":"draw","svg":"<svg viewBox=\\"0 0 10 10\\"></svg>"}',
  ].join('\n')
  const parsed = parseAnswer(text)
  const info = inspectAnswer(text)
  assert.equal(parsed.blocks.length, 2)
  assert.equal(info.blocks, parsed.blocks.length)
  assert.equal(info.dropped.length, 0)
  assert.equal(info.ignored, 1)
  assert.equal(info.views, 1)
})

test('inspectAnswer flags SVG and text contract problems', () => {
  const bad = inspectAnswer('{"t":"view","kind":"draw","svg":"<svg width=\\"100\\"><text>A & B</text></svg>"}')
  assert.equal(bad.svgMissingViewBox, 1)
  assert.equal(bad.svgWidthHeight, 1)
  assert.equal(bad.svgBadXml, 1)

  const banned = inspectAnswer('{"t":"view","kind":"draw","svg":"<svg viewBox=\\"0 0 10 10\\"><script>x</script></svg>"}')
  assert.equal(banned.svgBannedTags, 1)

  const text = inspectAnswer('{"t":"text","md":"一。二。三。四。五。"}')
  assert.equal(text.textSentences, 5)
})
