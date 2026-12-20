import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEW_KINDS, VIEW_SCHEMA, viewIssue } from '../src/shared/view-schema.js'
import { inspectAnswer, toBlocks } from '../src/shared/parse.js'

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
