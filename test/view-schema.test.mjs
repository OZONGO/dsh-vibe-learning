import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { VIEW_KINDS, VIEW_SCHEMA, viewIssue } from '../src/shared/view-schema.js'
import { answerText, inspectAnswer, parseAnswer, toBlocks } from '../src/shared/parse.js'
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

test('toBlocks and parseAnswer strip model-written kept and unknown keys with whitelist copies', () => {
  const rawDraw = JSON.parse('{"t":"view","kind":"draw","svg":"<svg viewBox=\\"0 0 10 10\\"></svg>","title":"t","alt":"a","kept":true,"extra":42,"__proto__":{"polluted":true}}')
  for (const kept of [true, '2026-01-01T00:00:00.000Z']) {
    const obj = { ...rawDraw, kept }
    const viaToBlocks = toBlocks([obj], '')
    const viaParse = parseAnswer(JSON.stringify(obj)).blocks
    assert.equal(viaToBlocks.length, 1)
    assert.equal(viaParse.length, 1)
    for (const block of [viaToBlocks[0], viaParse[0]]) {
      assert.notEqual(block, obj)
      assert.deepEqual(Object.keys(block).sort(), ['alt', 'kind', 'svg', 't', 'title'])
      assert.ok(!('kept' in block))
      assert.ok(!('extra' in block))
      assert.equal(Object.getPrototypeOf(block), Object.prototype)
    }
    assert.equal(({}).polluted, undefined)
    assert.equal(inspectAnswer(JSON.stringify(obj)).dropped.length, 0)
  }

  const others = toBlocks([
    { t: 'view', kind: 'steps', svg: '<svg></svg>', title: 'st', kept: true, extra: 1, steps: [{ say: 's', md: 'm', svg: '<svg></svg>', evil: 1 }] },
    { t: 'view', kind: 'compare', items: [{ name: 'A', x: 1 }, { name: 'B' }], rows: [{ aspect: 'r', values: [1, true, null], extra: 1 }], bottom: 'b', extra: 2 },
    { t: 'view', kind: 'instance', code: 'let a = 1', lang: 'js', marks: [{ line: 1, note: 'n', extra: 1 }, { line: '2', note: 'bad' }, null], extra: 3 },
    { t: 'view', kind: 'instance', rows: [{ label: 1, value: true, extra: 1 }], extra: 4 },
    { t: 'view', kind: 'formula', tex: 'E=mc^2', parts: [{ sym: 'E', means: '能量', extra: 1 }, null], extra: 5 },
  ], '')
  assert.equal(others.length, 5)
  assert.deepEqual(Object.keys(others[0]).sort(), ['kind', 'steps', 'svg', 't', 'title'])
  assert.deepEqual(others[0].steps, [{ say: 's', md: 'm', svg: '<svg></svg>' }])
  assert.deepEqual(Object.keys(others[1]).sort(), ['bottom', 'items', 'kind', 'rows', 't'])
  assert.deepEqual(others[1].rows, [{ aspect: 'r', values: ['1', 'true', ''] }])
  assert.deepEqual(Object.keys(others[2]).sort(), ['code', 'kind', 'lang', 'marks', 't'])
  assert.deepEqual(others[2].marks, [{ line: 1, note: 'n' }])
  assert.deepEqual(others[3], { t: 'view', kind: 'instance', rows: [{ label: '1', value: 'true' }] })
  assert.deepEqual(others[4].parts, [{ sym: 'E', means: '能量' }])
  assert.equal(others[4].tex, 'E=mc^2')
  assert.equal(JSON.stringify(others).includes('extra'), false)
})

test('viewIssue rejects malformed compare, instance and steps items with reasons', () => {
  assert.match(viewIssue({ kind: 'compare', items: [null, 'x'], rows: [] }), /compare needs items/)
  assert.match(viewIssue({ kind: 'compare', items: [{ name: 'A' }, { name: 'B' }], rows: [{ aspect: 'r' }] }), /rows/)
  assert.match(viewIssue({ kind: 'compare', items: [{ name: 'A' }, {}], rows: [] }), /compare needs items/)
  assert.match(viewIssue({ kind: 'instance', code: '   ' }), /instance needs/)
  assert.match(viewIssue({ kind: 'instance', code: '   ', rows: [] }), /instance needs/)
  assert.match(viewIssue({ kind: 'steps', steps: [{ svg: '<svg></svg>' }, { say: 'b' }] }), /every step svg/)
  assert.match(viewIssue({ kind: 'steps', steps: [null] }), /steps items must be objects/)

  assert.equal(toBlocks([{ t: 'view', kind: 'instance', code: '   ' }], '').length, 0)
  assert.equal(toBlocks([{ t: 'view', kind: 'steps', steps: [null] }], '').length, 0)
  assert.equal(toBlocks([{ t: 'view', kind: 'steps', steps: [{ svg: '<svg></svg>' }, { say: 'b' }] }], '').length, 0)
  assert.equal(viewIssue({ kind: 'steps', steps: [{ svg: '<svg></svg>' }, { svg: '<svg></svg>', say: 'b' }] }), '')
})

test('answerText projects text, steps, formula, compare and instance without SVG source', () => {
  const qa = {
    blocks: [
      { t: 'text', md: '先看原理。' },
      { t: 'view', kind: 'draw', title: '图', alt: '示意图', svg: '<svg><text>SECRET_SVG_MARKER</text></svg>' },
      { t: 'view', kind: 'steps', svg: '<svg><path d="M0 0"/></svg>', steps: [{ say: '第一步' }, { md: '第二步', say: '备用' }, { md: '   ', say: '第三步' }] },
      { t: 'view', kind: 'formula', tex: 'E = mc^2', parts: [{ sym: 'E', means: '能量' }], read: '能量等于质量乘光速平方' },
      { t: 'view', kind: 'compare', items: [{ name: '内存' }, { name: '硬盘' }], rows: [{ aspect: '断电后', values: ['丢失', '保留'] }], bottom: '断电后差别明显' },
      { t: 'view', kind: 'instance', code: 'const port = 3000\nconsole.log(port)', marks: [{ line: 1, note: '定义端口' }] },
      { t: 'view', kind: 'instance', rows: [{ label: '端口', value: 3000 }] },
    ],
  }
  const out = answerText(qa)
  assert.ok(out.includes('先看原理。'))
  assert.ok(out.includes('第一步') && out.includes('第二步') && out.includes('第三步'))
  assert.ok(out.includes('E = mc^2'))
  assert.ok(out.includes('能量等于质量乘光速平方'))
  assert.ok(out.includes('E: 能量'))
  assert.ok(out.includes('丢失') && out.includes('保留') && out.includes('断电后') && out.includes('内存'))
  assert.ok(out.includes('const port = 3000'))
  assert.ok(out.includes('line 1: 定义端口'))
  assert.ok(out.includes('端口: 3000'))
  assert.ok(!out.includes('<svg'))
  assert.ok(!out.includes('SECRET_SVG_MARKER'))
  assert.ok(!out.includes('alt'))

  const longCode = 'x'.repeat(2000)
  const longOut = answerText({ blocks: [{ t: 'view', kind: 'instance', code: longCode }] })
  assert.equal(longOut, 'x'.repeat(1500))
})

test('parseAnswer and inspectAnswer agree on raw fallback, truncated protocol JSON and text salvage', () => {
  for (const plain of ['直接回答：这是一个纯文本回答。', '## 普通 Markdown\n用 {x} 表示占位符，不是协议。']) {
    const parsed = parseAnswer(plain)
    const info = inspectAnswer(plain)
    assert.equal(parsed.blocks.length, 1)
    assert.equal(parsed.blocks[0].t, 'text')
    assert.equal(info.blocks, parsed.blocks.length)
    assert.equal(info.rawFallback, true)
  }

  for (const truncated of [
    '{"t":"view","kind":"draw","svg":"<svg',
    '{"t":"view","kind":"steps","steps":[{"say":"a"}',
    '{"t":"text","md":"半截话',
  ]) {
    const parsed = parseAnswer(truncated)
    const info = inspectAnswer(truncated)
    assert.deepEqual(parsed.blocks, [])
    assert.equal(info.blocks, 0)
    assert.equal(info.blocks, parsed.blocks.length)
    assert.equal(info.rawFallback, false)
  }

  const mixed = [
    '{"t":"view","kind":"draw","svg":"<svg viewBox=\\"0 0 10 10\\"></svg>"}',
    '{"t":"view","kind":"draw","svg":"<svg',
  ].join('\n')
  const mixedParsed = parseAnswer(mixed)
  const mixedInfo = inspectAnswer(mixed)
  assert.equal(mixedParsed.blocks.length, 1)
  assert.equal(mixedInfo.blocks, 1)
  assert.equal(mixedInfo.rawFallback, false)
  assert.equal(mixedInfo.svgBadXml, 0)

  const salvage = [
    '{"t":"view","kind":"draw","svg":"<svg viewBox=\\"0 0 10 10\\"></svg>"}',
    '{"t":"text","md":"最后一句规律"',
  ].join('\n')
  const salvaged = parseAnswer(salvage)
  const salvageInfo = inspectAnswer(salvage)
  assert.equal(salvaged.blocks.length, 2)
  assert.equal(salvaged.blocks[1].t, 'text')
  assert.ok(salvaged.blocks[1].md.includes('最后一句规律'))
  assert.equal(salvageInfo.blocks, salvaged.blocks.length)
  assert.equal(salvageInfo.dropped.length, 0)
  assert.equal(salvageInfo.ignored, 0)
  assert.equal(salvageInfo.rawFallback, false)
})

test('inspectAnswer checks strict XML entities and content outside the SVG root', () => {
  const badXml = (svg) => inspectAnswer(JSON.stringify({ t: 'view', kind: 'draw', svg })).svgBadXml

  assert.equal(badXml('<svg viewBox="0 0 10 10"><text>A &amp; B &#38; &#x1F600; &lt; &gt; &quot; &apos;</text></svg>'), 0)
  assert.equal(badXml('<svg viewBox="0 0 10 10"><text>A&nbsp;B</text></svg>'), 1)
  assert.equal(badXml('<svg viewBox="0 0 10 10"><text>A &rarr; B</text></svg>'), 1)
  assert.equal(badXml('<svg viewBox="0 0 10 10"><text>A &amp; B &AMP; &LT;</text></svg>'), 1)
  assert.equal(badXml('<svg viewBox="0 0 10 10"></svg>trailing text'), 1)
  assert.equal(badXml('<svg viewBox="0 0 10 10"></svg><svg viewBox="0 0 10 10"></svg>'), 1)
  assert.equal(badXml('<svg viewBox="0 0 10 10"><text>hi</text></svg>\n<!-- 尾部注释 -->\n'), 0)
  assert.equal(badXml('<svg viewBox="0 0 10 10"><!-- 内部注释 --><text>ok</text></svg>'), 0)
})

test('parseAnswer resynchronizes after a stray prose brace and keeps following JSONL blocks', () => {
  const text = '举个例子，写法是 {key: value（未闭合）\n{"t":"text","md":"真正答案"}\n{"t":"view","kind":"formula","tex":"E=mc^2"}'
  const parsed = parseAnswer(text)
  assert.equal(parsed.blocks.length, 2)
  assert.equal(parsed.blocks[0].md, '真正答案')
  assert.equal(parsed.blocks[1].kind, 'formula')
  const info = inspectAnswer(text)
  assert.equal(info.blocks, 2)
  assert.equal(info.rawFallback, false)
})

test('plain Markdown with a JSON-like example is not mistaken for a truncated protocol block', () => {
  const text = '可以这样配置：\n{"steps": [1, 2, ...]} （省略号不是合法 JSON）\n{ 说明文字'
  const parsed = parseAnswer(text)
  assert.equal(parsed.blocks.length, 1)
  assert.equal(parsed.blocks[0].t, 'text')
  assert.ok(parsed.blocks[0].md.includes('可以这样配置'))
  const info = inspectAnswer(text)
  assert.equal(info.rawFallback, true)
})

test('wellFormedSvg rejects unquoted attributes, mismatched tag case, and invalid XML character references', () => {
  const badXml = (svg) => inspectAnswer(JSON.stringify({ t: 'view', kind: 'draw', svg })).svgBadXml
  assert.equal(badXml('<svg viewBox="0 0 10 10"><G><path d="M0 0"/></g></svg>'), 1)
  assert.equal(badXml('<svg viewBox="0 0 10 10"><path fill=red d="M0 0"/></svg>'), 1)
  assert.equal(badXml('<svg viewBox="0 0 10 10"><text>&#0;</text></svg>'), 1)
  assert.equal(badXml('<svg viewBox="0 0 10 10"><text>&#x110000;</text></svg>'), 1)
  assert.equal(badXml('<svg viewBox="0 0 10 10"><text>&#9; &#xA; &#xD; &#x1F600;</text></svg>'), 0)
})
