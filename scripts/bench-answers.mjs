#!/usr/bin/env node
// Answer-quality bench for dsh-vibe-learning.
//
// Runs a fixed set of questions through the real `buildAskPrompt` (and
// `LEARN_SYSTEM_PROMPT`), then checks the answers with the same parser the
// plugin uses: parse-clean, usable blocks, a view block, the expected kind,
// steps page count, svg size.
//
//   node scripts/bench-answers.mjs --model <id> --base-url <url>
//   node scripts/bench-answers.mjs --answers <dir>      # re-check saved answers, no network
//
// Options: --key-env BENCH_API_KEY  --only id,id  --out <dir>
//          --concurrency 2  --max-tokens 6000  --temperature 0.2
//
// The API key is read from the named env var at run time and never written.
// Output goes to bench-out/ (gitignored): report.md, report.json, answers/.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { buildAskPrompt, LEARN_SYSTEM_PROMPT } from '../src/host/prompt.js'
import { inspectAnswer } from '../src/shared/parse.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const promptsPath = path.join(root, 'bench', 'prompts.json')
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

export function loadPrompts() {
  return JSON.parse(fs.readFileSync(promptsPath, 'utf8'))
}

function topicForPrompt(p) {
  const t = p.topic || {}
  const topic = {
    id: 'bench-' + p.id,
    title: t.title || String(p.question || '').slice(0, 24),
    scope: t.scope || '',
    learner: t.learner || '',
    brief: t.brief || '',
    sources: t.sources || [],
    qas: [],
  }
  if (p.mode === 'retell' && p.sourceQa) {
    topic.qas.push({
      id: 'q-bench-src',
      at: '2026-01-01T00:00:00.000Z',
      q: p.sourceQa.q || p.question,
      blocks: p.sourceQa.blocks || [{ t: 'text', md: p.sourceQa.md || '' }],
    })
  }
  return topic
}

/** The exact user prompt the plugin would build for this bench question. */
export function buildPromptFor(p) {
  return buildAskPrompt({
    topic: topicForPrompt(p),
    question: p.question,
    thread: '',
    anchor: null,
    retell: p.mode === 'retell' ? { qa: 'q-bench-src' } : null,
    card: !!p.card,
  })
}

/** Deterministic contract checks on one answer. `expected` is a hint from prompts.json, not a hard requirement. */
export function gradeAnswer(text, expected = '', opts = {}) {
  const info = inspectAnswer(text)
  const issues = []
  if (!info.blocks) issues.push('no usable blocks')
  if (info.blocks && !info.views) issues.push('no view block')
  if (info.dropped.length) issues.push(`dropped ${info.dropped.length} object(s): ${info.dropped[0].reason}`)
  if (info.stepsOutOfRange) issues.push('steps page count out of 3-7')
  if (info.svgOver12k) issues.push('svg over 12KB')
  if (info.svgBadXml) issues.push(`${info.svgBadXml} svg not well-formed`)
  if (info.svgMissingViewBox) issues.push(`${info.svgMissingViewBox} svg missing viewBox`)
  if (info.svgWidthHeight) issues.push(`${info.svgWidthHeight} svg sets width/height`)
  if (info.svgBannedTags) issues.push(`${info.svgBannedTags} svg has a forbidden tag`)
  if (info.textSentences > 4) issues.push(`text has ${info.textSentences} sentences (>4)`)
  if (info.viewsOver2) issues.push('more than 2 view blocks')
  if (opts.minDraw && (info.byKind.draw || 0) < opts.minDraw) issues.push(`needs at least ${opts.minDraw} draw blocks`)
  return { info, issues, kindMatch: !expected || (info.byKind[expected] || 0) > 0 }
}

async function askModel({ baseUrl, apiKey, model, promptText, maxTokens, temperature, timeoutMs }) {
  const endpoint = /\/chat\/completions\/?$/.test(baseUrl) ? baseUrl : baseUrl.replace(/\/$/, '') + '/chat/completions'
  const body = {
    model,
    messages: [
      { role: 'system', content: LEARN_SYSTEM_PROMPT },
      { role: 'user', content: promptText },
    ],
    max_tokens: maxTokens,
    ...(Number.isFinite(temperature) ? { temperature } : {}),
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(json).slice(0, 300)}`)
  return { text: contentText(json.choices?.[0]?.message?.content), usage: json.usage ?? null }
}

/** Accept both plain string content and OpenAI-style content parts. */
export function contentText(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .filter((part) => part && typeof part === 'object' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('')
  }
  return ''
}

async function pool(items, size, fn) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
    }
  }))
  return results
}

function stampNow() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
}

function summarize(entries) {
  const done = entries.filter((e) => e.grade)
  const n = done.length
  return {
    prompts: entries.length,
    answered: n,
    skipped: entries.filter((e) => e.skipped).length,
    failed: entries.filter((e) => e.error).length,
    parseClean: done.filter((e) => e.grade.info.blocks > 0 && e.grade.info.dropped.length === 0).length,
    withView: done.filter((e) => e.grade.info.views > 0).length,
    kindMatched: done.filter((e) => e.grade.kindMatch).length,
    specClean: done.filter((e) => e.grade.issues.length === 0).length,
    avgChars: n ? Math.round(done.reduce((s, e) => s + e.grade.info.chars, 0) / n) : 0,
  }
}

function reportMarkdown(entries, summary) {
  const cell = (v) => String(v ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ')
  const lines = [
    '# Vibe Learning answer bench',
    '',
    `${new Date().toISOString()} — ${summary.answered}/${summary.prompts} answered, ${summary.failed} failed, ${summary.skipped} skipped. parseClean ${summary.parseClean}; withView ${summary.withView}; kindMatched ${summary.kindMatched}; specClean ${summary.specClean}; avgChars ${summary.avgChars}.`,
    '',
    '| id | expect | chars | blocks | view kinds | dropped | issues |',
    '| --- | --- | ---: | ---: | --- | ---: | --- |',
  ]
  for (const e of entries) {
    if (!e.grade) { lines.push(`| ${e.id} | ${e.expect || ''} | | | | | ${cell(e.skipped || e.error || '')} |`); continue }
    const g = e.grade.info
    const kinds = Object.entries(g.byKind).map(([k, v]) => `${k} ${v}`).join(', ')
    lines.push(`| ${e.id} | ${e.expect || ''} | ${g.chars} | ${g.blocks} | ${cell(kinds)} | ${g.dropped.length} | ${cell(e.grade.issues.join('; '))} |`)
  }
  lines.push('')
  return lines.join('\n')
}

async function main() {
  const { values: opt } = parseArgs({
    options: {
      model: { type: 'string' },
      'base-url': { type: 'string' },
      'key-env': { type: 'string', default: 'BENCH_API_KEY' },
      answers: { type: 'string' },
      only: { type: 'string' },
      out: { type: 'string' },
      concurrency: { type: 'string', default: '2' },
      'max-tokens': { type: 'string', default: '6000' },
      temperature: { type: 'string' },
      timeout: { type: 'string', default: '600000' },
    },
  })
  const offline = !!opt.answers
  if (!offline && (!opt.model || !opt['base-url'])) {
    console.error('Pass --model and --base-url (or --answers <dir> for a run without a model).')
    process.exit(1)
  }
  const apiKey = offline ? '' : (process.env[opt['key-env']] || '')
  if (!offline && !apiKey) {
    console.error(`Set ${opt['key-env']} to the API key (or pick another variable with --key-env).`)
    process.exit(1)
  }

  let prompts = loadPrompts()
  if (opt.only) prompts = prompts.filter((p) => opt.only.split(',').includes(p.id))
  if (!prompts.length) { console.error('No prompts selected.'); process.exit(1) }

  const label = offline ? 'recheck' : String(opt.model).replace(/[^\w.-]+/g, '_')
  const out = path.resolve(opt.out || path.join(root, 'bench-out', `${label}-${stampNow()}`))
  fs.mkdirSync(path.join(out, 'answers'), { recursive: true })

  const entries = await pool(prompts, Math.max(1, Number(opt.concurrency) || 2), async (p) => {
    const entry = { id: p.id, expect: p.expect || '', promptChars: buildPromptFor(p).length }
    try {
      let text
      if (offline) {
        const file = path.join(path.resolve(opt.answers), `${p.id}.txt`)
        if (!fs.existsSync(file)) return { ...entry, skipped: 'no saved answer' }
        text = fs.readFileSync(file, 'utf8')
      } else {
        const started = Date.now()
        const reply = await askModel({
          baseUrl: opt['base-url'],
          apiKey,
          model: opt.model,
          promptText: buildPromptFor(p),
          maxTokens: Number(opt['max-tokens']),
          temperature: opt.temperature == null ? NaN : Number(opt.temperature),
          timeoutMs: Number(opt.timeout),
        })
        text = reply.text
        Object.assign(entry, { ms: Date.now() - started, usage: reply.usage })
        fs.writeFileSync(path.join(out, 'answers', `${p.id}.json`), JSON.stringify(reply, null, 2))
      }
      fs.writeFileSync(path.join(out, 'answers', `${p.id}.txt`), text)
      entry.grade = gradeAnswer(text, entry.expect, { minDraw: p.minDraw || 0 })
    } catch (err) {
      entry.error = err instanceof Error ? err.message : String(err)
    }
    return entry
  })

  const summary = summarize(entries)
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ summary, entries }, null, 2))
  fs.writeFileSync(path.join(out, 'report.md'), reportMarkdown(entries, summary))
  console.log(JSON.stringify(summary, null, 2))
  console.log('Report: ' + path.join(out, 'report.md'))
  if (summary.failed > 0) process.exitCode = 1
}

if (isMain) await main()
