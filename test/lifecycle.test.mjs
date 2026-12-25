import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-life-'))
process.env.DSH_HOME = tmp

const { VibeStore } = await import('../src/host/store.js')
const { VibeLearningService } = await import('../src/host/service.js')
const { createHiddenAgent } = await import('../src/host/agents.js')
const { cleanLegacyLearningSessions, findLegacyLearningSessions, isLearningHiddenSessionHeader } = await import('../src/host/session-logs.js')
const { ALL_REMOTE_METHODS, REMOTE_DESCRIPTORS } = await import('../src/host/remote.js')
const { readAllowed } = await import('../src/host/permissions.js')

function waitForJob(service, jobId) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = () => {
      const job = service.pollJob({ jobId })
      if (job.status === 'done') return resolve(job.result)
      if (job.status === 'error') return reject(new Error(job.error))
      if (Date.now() - started > 5000) return reject(new Error('timeout'))
      setTimeout(tick, 10)
    }
    tick()
  })
}

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))

function mockCtx(extra = {}) {
  return {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) }
      return undefined
    },
    web: {},
    ...extra,
  }
}

function stubCtxForMemoryAgent() {
  return mockCtx({
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) }
      if (name === 'sessionData') {
        return { getState() { return undefined }, getStates() { return { asOfSeq: 0, states: {}, meta: {} } } }
      }
      return undefined
    },
  })
}

test('cancelJob claims the terminal state synchronously; a late runner result cannot overwrite or persist', async () => {
  const service = new VibeLearningService(mockCtx())
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let saved = false
  const jobId = service.startJob('ask', 't-none', async (job) => {
    await gate
    const committed = service.commitJobResult(job, () => { saved = true; return { qaId: 'q1' } })
    assert.equal(committed, false)
    return { qaId: 'q1' }
  })
  service.cancelJob({ jobId })
  const afterCancel = service.pollJob({ jobId })
  assert.equal(afterCancel.status, 'error')
  assert.equal(afterCancel.error, 'cancelled')
  release()
  await tick(20)
  const after = service.pollJob({ jobId })
  assert.equal(after.status, 'error')
  assert.equal(after.error, 'cancelled')
  assert.equal(after.result, null)
  assert.equal(saved, false, 'cancelled job must never persist')
  service.dispose()
})

test('a done job cannot be flipped to cancelled later', async () => {
  const service = new VibeLearningService(mockCtx())
  const jobId = service.startJob('ask', 't-none', async () => ({ qaId: 'q1' }))
  const out = await waitForJob(service, jobId)
  assert.deepEqual(out, { qaId: 'q1' })
  service.cancelJob({ jobId })
  assert.equal(service.pollJob({ jobId }).status, 'done')
  service.dispose()
})

test('cancel during hidden-agent creation aborts creation, never calls followup, and saves nothing', async () => {
  let releaseCreate
  const createGate = new Promise((resolve) => { releaseCreate = resolve })
  let captured = null
  let followupCalled = false
  let disposed = false
  let cancelled = false
  const handle = {
    agent: {
      id: 'agent-1',
      followup() { followupCalled = true },
      async whenIdle() {},
      cancel() { cancelled = true },
      session: { snapshotEvents: () => [] },
    },
    async dispose() { disposed = true },
  }
  const ctx = stubCtxForMemoryAgent()
  ctx.agents = {
    async createFromData(data, options) {
      captured = { data, options }
      await createGate
      return handle
    },
    async create() { throw new Error('persisted create must not be used when createFromData is available') },
  }
  const store = new VibeStore()
  const topic = store.createTopic('why?')
  const service = new VibeLearningService(ctx)
  const { jobId } = service.ask({ topicId: topic.id, question: 'why?' })
  for (let i = 0; i < 60 && !captured; i++) await tick(2)
  assert.ok(captured, 'createFromData should have been called')
  assert.equal(captured.data.header.origin, 'subagent')
  assert.equal(captured.data.header.cwd, store.topicDir(topic.id))
  assert.equal(captured.options.mode, 'create')
  assert.ok(captured.options.signal instanceof AbortSignal)

  service.cancelJob({ jobId })
  releaseCreate()
  await tick(25)
  assert.equal(followupCalled, false, 'a cancelled job must never prompt the model')
  assert.equal(disposed, true, 'the created handle must be disposed')
  assert.equal(cancelled, true)
  assert.equal(service.pollJob({ jobId }).status, 'error')
  assert.equal(service.pollJob({ jobId }).error, 'cancelled')
  assert.equal(service.getTopic({ topicId: topic.id }).topic.qas.length, 0)
  service.dispose()
})

test('createHiddenAgent prefers in-memory ArraySessionData and forwards the abort signal; falls back when unavailable', async () => {
  let captured = null
  const ctx = stubCtxForMemoryAgent()
  ctx.agents = {
    async createFromData(data, options) {
      captured = { data, options }
      options.setup({ systemPrompt: { section() {}, suppressRuntimeContext() {} }, tools: { register() {}, restrict() {} } })
      return { agent: { id: data.header.id }, dispose: async () => {} }
    },
  }
  const ac = new AbortController()
  await createHiddenAgent({ ctx, topic: { id: 't' }, topicDir: 'D:/topic', systemPrompt: 'SYS', tools: [], selection: { provider: 'p', model: 'm' }, signal: ac.signal })
  assert.ok(captured)
  assert.equal(captured.data.header.origin, 'subagent')
  assert.equal(captured.data.header.cwd, 'D:/topic')
  assert.equal(captured.options.signal, ac.signal)
  assert.equal(typeof captured.data.append, 'function')
  assert.equal(typeof captured.data.flush, 'function')

  let fallback = null
  const ctx2 = {
    get() { return undefined },
    agents: {
      async create(options) {
        fallback = options
        const agentCtx = {
          systemPrompt: { section() {}, suppressRuntimeContext() {} },
          tools: { registered: [], restrict(rule) { this.restricted = rule }, register(t) { this.registered.push(t) } },
        }
        options.setup(agentCtx)
        return { agent: { id: options.sessionId }, dispose: async () => {} }
      },
    },
  }
  await createHiddenAgent({ ctx: ctx2, topic: { id: 't' }, topicDir: 'D:/topic', systemPrompt: 'SYS', tools: [], selection: { provider: 'p', model: 'm' } })
  assert.equal(fallback.meta.origin, 'subagent')
  assert.equal(fallback.meta.cwd, 'D:/topic')
  assert.ok(fallback.sessionId)
})

test('first note question includes the selected passage and source answer; anchor is saved once per thread', async () => {
  const service = new VibeLearningService(mockCtx())
  const prompts = []
  service.runAgent = async (job, { prompt }) => {
    prompts.push(prompt)
    job.text = '{"t":"text","md":"An answer."}'
    return { text: job.text, sessionId: 's', selection: { provider: 'p', model: 'm' } }
  }
  const { topicId } = service.createTopic({ q: 'What is a bond?' })
  for (const job of service.jobs.values()) if (job.topicId === topicId) job.cancel = () => {}
  const root = await waitForJob(service, service.ask({ topicId, question: 'What is a bond?' }).jobId)

  const thread = 'note-thread-1'
  const anchor = { qa: root.qaId, start: 0, end: 8, text: 'An answer.' }
  const note = await waitForJob(service, service.ask({ topicId, question: 'Why?', thread, anchor, card: true }).jobId)
  const prompt = prompts[prompts.length - 1]
  assert.ok(prompt.includes('【The passage this question is about】'), 'prompt should carry the selected passage section')
  assert.ok(prompt.includes('An answer.'), 'prompt should carry the selected text')
  assert.ok(prompt.includes('What is a bond?'), 'prompt should carry the source question')
  assert.ok(prompt.includes('[card]'), 'prompt should carry the card marker')
  const noteQa = service.getTopic({ topicId }).topic.qas.find((q) => q.id === note.qaId)
  assert.equal(noteQa.thread, thread)
  assert.equal(noteQa.anchor.qa, root.qaId)
  assert.equal(noteQa.anchor.text, 'An answer.')

  const follow = await waitForJob(service, service.ask({ topicId, question: 'And?', thread, anchor }).jobId)
  const followQa = service.getTopic({ topicId }).topic.qas.find((q) => q.id === follow.qaId)
  assert.equal(followQa.anchor, undefined, 'only the first QA of a thread carries its anchor')

  // Retell marker + first-question retell tag
  const retellThread = 'retell-thread-1'
  const retell = await waitForJob(service, service.ask({ topicId, question: 'It is a loan.', thread: retellThread, retell: { qa: root.qaId } }).jobId)
  assert.ok(prompts[prompts.length - 1].includes('[retell]'))
  const retellQa = service.getTopic({ topicId }).topic.qas.find((q) => q.id === retell.qaId)
  assert.equal(retellQa.retell.qa, root.qaId)
  service.dispose()
})

test('watchJob streams incremental deltas and a terminal frame; closing the stream does not cancel the job', async () => {
  const service = new VibeLearningService(mockCtx())
  const store = new VibeStore()
  const topic = store.createTopic('stream')
  let step1 = null
  let step2 = null
  const jobId = service.startJob('ask', topic.id, async (job) => {
    await new Promise((resolve) => { step1 = resolve })
    job.text = 'abc'
    job.statusKey = 'writing'
    service.wakeJob(job)
    await new Promise((resolve) => { step2 = resolve })
    job.text = 'abcdef'
    service.wakeJob(job)
    return { qaId: 'q1' }
  })
  for (let i = 0; i < 60 && !step1; i++) await tick(2)
  const ac = new AbortController()
  const stream = service.watchJob({ jobId }, ac.signal)
  const open = await stream.next()
  assert.equal(open.value.type, 'open')
  assert.equal(open.value.job.status, 'running')

  step1()
  const delta = await stream.next()
  assert.equal(delta.value.type, 'delta')
  assert.equal(delta.value.delta, 'abc')
  assert.equal(delta.value.offset, 3)

  ac.abort()
  const ended = await stream.next()
  assert.equal(ended.done, true)
  assert.equal(service.jobs.get(jobId).status, 'running', 'closing the watch stream must not cancel the job')

  step2()
  const result = await waitForJob(service, jobId)
  assert.deepEqual(result, { qaId: 'q1' })
  assert.equal(service.jobs.get(jobId).status, 'done')

  // Cancelling a running job delivers an error terminal frame with error 'cancelled'.
  let step3 = null
  const jobId2 = service.startJob('ask', topic.id, async (job) => {
    await new Promise((resolve) => { step3 = resolve })
    return { qaId: 'q2' }
  })
  for (let i = 0; i < 60 && !step3; i++) await tick(2)
  const stream2 = service.watchJob({ jobId: jobId2 }, new AbortController().signal)
  assert.equal((await stream2.next()).value.type, 'open')
  service.cancelJob({ jobId: jobId2 })
  const terminal = await stream2.next()
  assert.equal(terminal.value.type, 'error')
  assert.equal(terminal.value.error, 'cancelled')
  const after = await stream2.next()
  assert.equal(after.done, true)
  step3()
  service.dispose()
})

test('watchChanges emits invalidation tokens and replays changes after since', async () => {
  const service = new VibeLearningService(mockCtx())
  const ac = new AbortController()
  const stream = service.watchChanges({}, ac.signal)
  const hello = await stream.next()
  assert.equal(hello.value.type, 'hello')
  assert.equal(hello.value.reset, true)
  const seq = hello.value.seq
  service.publishChange('topic', 't-1')
  const change = await stream.next()
  assert.equal(change.value.type, 'change')
  assert.equal(change.value.scope, 'topic')
  assert.equal(change.value.topicId, 't-1')
  ac.abort()
  await stream.next()

  const ac2 = new AbortController()
  const replayed = service.watchChanges({ since: seq }, ac2.signal)
  const h2 = await replayed.next()
  assert.equal(h2.value.reset, false)
  const c2 = await replayed.next()
  assert.equal(c2.value.type, 'change')
  assert.equal(c2.value.topicId, 't-1')
  ac2.abort()
  await replayed.next()
  service.dispose()
})

test('rateReview drives the FSRS card, is idempotent via expectedDueAt, and active pause hides/resumes items', async () => {
  const service = new VibeLearningService(mockCtx())
  service.runAgent = async (job) => {
    job.text = '{"t":"text","md":"ok"}'
    return { text: job.text, sessionId: 's', selection: { provider: 'p', model: 'm' } }
  }
  const { topicId } = service.createTopic({ q: 'why' })
  for (const job of service.jobs.values()) if (job.topicId === topicId) job.cancel = () => {}
  const a = await waitForJob(service, service.ask({ topicId, question: 'why' }).jobId)
  const added = service.addToReview({ topicId, qaId: a.qaId })
  assert.ok(added.item.fsrs && added.item.fsrs.state === 0)
  const topic = service.getTopic({ topicId }).topic
  topic.reviewItems[added.item.id].dueAt = Date.now() - 1
  service.store.saveTopic(topic)

  const due = service.listDue({ limit: 5 })
  assert.equal(due.dueCount, 1)
  assert.equal(due.items.length, 1)
  const oldDue = due.items[0].dueAt
  const rated = service.rateReview({ itemId: added.item.id, rating: 'good', expectedDueAt: oldDue })
  assert.equal(rated.item.lastRating, 'good')
  assert.equal(rated.item.dueAt, rated.item.fsrs.due)
  assert.ok(rated.item.fsrs.state >= 1)
  assert.equal(rated.dueCount, 0)

  const snapshot = JSON.stringify(rated.item)
  const dup = service.rateReview({ itemId: added.item.id, rating: 'again', expectedDueAt: oldDue })
  assert.equal(dup.alreadyRated, true)
  assert.equal(JSON.stringify(dup.item), snapshot, 'stale duplicate rating must not advance FSRS again')

  const paused = service.setReviewActive({ itemId: added.item.id, active: false })
  assert.equal(paused.item.active, false)
  assert.equal(service.listDue({ limit: 5 }).dueCount, 0)
  const pausedList = service.listDue({ limit: 5, paused: true })
  assert.equal(pausedList.pausedCount, 1)
  assert.equal(pausedList.items.length, 1)

  const again = service.addToReview({ topicId, qaId: a.qaId })
  assert.equal(again.created, false)
  assert.equal(again.item.active, true)
  service.dispose()
})

test('consumeOpen clears pendingOpen once', async () => {
  const service = new VibeLearningService(mockCtx())
  service.store.requestOpen(null)
  assert.equal((await service.home()).pendingOpen.seq, 1)
  const first = service.consumeOpen({ seq: 1 })
  assert.equal(first.pendingOpen.seq, 1)
  assert.equal((await service.home()).pendingOpen, null)
  assert.equal(service.consumeOpen({ seq: 1 }).pendingOpen, null)
  service.dispose()
})

test('updateQA only toggles kept on existing draw blocks and never accepts patch SVG', async () => {
  const service = new VibeLearningService(mockCtx())
  service.runAgent = async (job) => {
    job.text = '{"t":"view","kind":"draw","title":"d","alt":"a","svg":"<svg viewBox=\\"0 0 10 10\\"><rect/></svg>"}'
    return { text: job.text, sessionId: 's', selection: { provider: 'p', model: 'm' } }
  }
  const { topicId } = service.createTopic({ q: 'why' })
  for (const job of service.jobs.values()) if (job.topicId === topicId) job.cancel = () => {}
  const a = await waitForJob(service, service.ask({ topicId, question: 'why' }).jobId)
  const before = service.getTopic({ topicId }).topic.qas.find((q) => q.id === a.qaId).blocks[0]
  assert.equal(before.kept, undefined)

  const evil = { ...before, svg: '<svg onload="alert(1)"></svg>', kept: '2026-01-01T00:00:00.000Z' }
  const out = service.updateQA({ topicId, qaId: a.qaId, patch: { blocks: [evil] } })
  assert.equal(out.qa.blocks[0].svg, before.svg, 'patch cannot replace SVG')
  assert.equal(out.qa.blocks[0].kept, '2026-01-01T00:00:00.000Z')

  const off = service.updateQA({ topicId, qaId: a.qaId, patch: { blocks: [{ ...before }] } })
  assert.equal(off.qa.blocks[0].kept, undefined)
  service.dispose()
})

test('preparing is derived from live jobs, never trusted from disk, and cancel does not write prepError', async () => {
  const service = new VibeLearningService(mockCtx())
  let release
  const gate = new Promise((resolve) => { release = resolve })
  service.runAgent = async () => {
    await gate
    return { text: '{}', sessionId: 's', selection: { provider: 'p', model: 'm' } }
  }
  const { topicId } = service.createTopic({ q: 'why' })
  assert.equal(service.getTopic({ topicId }).topic.preparing, true)
  assert.equal(service.store.loadTopic(topicId).preparing, false, 'preparing must not be persisted')

  // Simulate a hard-killed process whose topic.json still said preparing: true.
  const raw = service.store.loadTopic(topicId)
  raw.preparing = true
  service.store.saveTopic(raw)
  assert.equal(service.store.loadTopic(topicId).preparing, false, 'loadTopic self-heals stale preparing')

  const job = [...service.jobs.values()].find((j) => j.topicId === topicId && j.type === 'prepare')
  service.cancelJob({ jobId: job.id })
  release()
  await tick(25)
  assert.equal(service.getTopic({ topicId }).topic.preparing, false)
  assert.equal(service.getTopic({ topicId }).topic.prepError, '')
  service.dispose()
})

test('legacy hidden-session scanner matches only subagent logs under a topic cwd; dry-run deletes nothing', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-logs-'))
  const sessionsRoot = path.join(base, 'sessions')
  const topicsRoot = path.join(base, 'data', 'vibe-learning', 'topics')
  const topicDir = path.join(topicsRoot, 't123abc')
  fs.mkdirSync(topicDir, { recursive: true })
  const write = (slug, id, header) => {
    const dir = path.join(sessionsRoot, slug, id)
    fs.mkdirSync(dir, { recursive: true })
    const line = JSON.stringify({ type: 'session', version: 4, id, createdAt: 1700000000000, isSeeded: false, ...header }) + '\n'
      + JSON.stringify({ type: 'user/message', seq: 0, time: 1, data: {} }) + '\n'
    fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(line, 'utf8')))
    return dir
  }
  const hidden = write('slug-a', 'sess-hidden', { origin: 'subagent', cwd: topicDir })
  const withParent = write('slug-a', 'sess-parent', { origin: 'subagent', cwd: topicDir, parentSession: 'main-1' })
  const outside = write('slug-b', 'sess-outside', { origin: 'subagent', cwd: path.join(base, 'elsewhere') })
  const side = write('slug-b', 'sess-side', { origin: 'side', cwd: topicDir })
  const main = write('slug-c', 'sess-main', { cwd: topicDir })

  assert.equal(isLearningHiddenSessionHeader({ origin: 'subagent', cwd: topicDir }, topicsRoot), true)
  assert.equal(isLearningHiddenSessionHeader({ origin: 'subagent', cwd: topicsRoot }, topicsRoot), false)
  assert.equal(isLearningHiddenSessionHeader({ origin: 'subagent', cwd: path.join(topicsRoot, '..', 'x') }, topicsRoot), false)
  assert.equal(isLearningHiddenSessionHeader({ origin: 'subagent', cwd: path.join(topicsRoot, 'bad id!') }, topicsRoot), false)

  const found = await findLegacyLearningSessions({ sessionsRoot, topicsRoot })
  assert.equal(found.matched.length, 1)
  assert.equal(found.matched[0].header.id, 'sess-hidden')

  const dry = await cleanLegacyLearningSessions({ sessionsRoot, topicsRoot, apply: false })
  assert.equal(dry.deletedSessions, 0)
  assert.ok(fs.existsSync(hidden))

  const applied = await cleanLegacyLearningSessions({ sessionsRoot, topicsRoot, apply: true })
  assert.equal(applied.deletedSessions, 1)
  assert.equal(fs.existsSync(hidden), false)
  for (const keep of [withParent, outside, side, main]) assert.ok(fs.existsSync(keep), 'non-matching session must remain: ' + keep)
  assert.ok(fs.existsSync(path.join(sessionsRoot, 'slug-a')), 'slug dir holding other sessions remains')
  fs.rmSync(base, { recursive: true, force: true })
})

test('legacy session cleanup only deletes verified session log files and leaves sidecars alone', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-logs-safe-'))
  const sessionsRoot = path.join(base, 'sessions')
  const topicsRoot = path.join(base, 'data', 'vibe-learning', 'topics')
  const topicDir = path.join(topicsRoot, 't123abc')
  fs.mkdirSync(topicDir, { recursive: true })
  const header = (id) => JSON.stringify({ type: 'session', version: 4, id, createdAt: 1700000000000, isSeeded: false, origin: 'subagent', cwd: topicDir }) + '\n'
  const writeZ = (slug, id, name, text) => {
    const dir = path.join(sessionsRoot, slug, id)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, name), zlib.zstdCompressSync(Buffer.from(text, 'utf8')))
    return dir
  }
  const sidecarAfter = writeZ('slug-a', 's-after', 'session.v4.jsonl.zstd', header('s-after') + '{"x":1}\n')
  fs.writeFileSync(path.join(sidecarAfter, 'z-export.jsonl'), 'USER_EXPORT_DATA\n')
  const sidecarBefore = writeZ('slug-b', 's-before', 'session.v4.jsonl.zstd', header('s-before') + '{"x":1}\n')
  fs.writeFileSync(path.join(sidecarBefore, 'a.jsonl'), '{"note":"user data"}\n')
  const mixed = path.join(sessionsRoot, 'slug-c', 's-mixed')
  fs.mkdirSync(mixed, { recursive: true })
  fs.writeFileSync(path.join(mixed, 'session.v3.jsonl'), JSON.stringify({ type: 'session', id: 'other', origin: 'side', cwd: topicDir }) + '\n')
  fs.writeFileSync(path.join(mixed, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(header('s-mixed') + '{"x":1}\n', 'utf8')))
  const big = path.join(sessionsRoot, 'slug-d', 's-big')
  fs.mkdirSync(big, { recursive: true })
  fs.writeFileSync(path.join(big, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(header('s-big') + '{"chunk":"' + 'x'.repeat(1024 * 1024) + '"}\n', 'utf8')))

  const found = await findLegacyLearningSessions({ sessionsRoot, topicsRoot })
  assert.deepEqual(found.matched.map((m) => m.header.id).sort(), ['s-big', 's-mixed'])
  assert.ok(found.matched.find((m) => m.header.id === 's-mixed').files.every((f) => f.endsWith('session.v4.jsonl.zstd')))

  const dry = await cleanLegacyLearningSessions({ sessionsRoot, topicsRoot, apply: false })
  assert.equal(dry.deletedSessions, 0)
  const applied = await cleanLegacyLearningSessions({ sessionsRoot, topicsRoot, apply: true })
  assert.equal(applied.deletedSessions, 2)
  assert.ok(fs.existsSync(path.join(sidecarAfter, 'session.v4.jsonl.zstd')))
  assert.ok(fs.existsSync(path.join(sidecarAfter, 'z-export.jsonl')))
  assert.ok(fs.existsSync(path.join(sidecarBefore, 'session.v4.jsonl.zstd')))
  assert.ok(fs.existsSync(path.join(sidecarBefore, 'a.jsonl')))
  assert.equal(fs.existsSync(path.join(mixed, 'session.v4.jsonl.zstd')), false)
  assert.ok(fs.existsSync(path.join(mixed, 'session.v3.jsonl')), 'unmatched session log must stay')
  assert.ok(fs.existsSync(mixed), 'directory with remaining files must stay')
  assert.equal(fs.existsSync(big), false)
  fs.rmSync(base, { recursive: true, force: true })
})

test('remote descriptors are a single source for host and client and declare the two stream methods', () => {
  assert.equal(REMOTE_DESCRIPTORS.length, ALL_REMOTE_METHODS.length)
  const streams = REMOTE_DESCRIPTORS.filter((d) => d.mode === 'stream').map((d) => d.method).sort()
  assert.deepEqual(streams, ['watchChanges', 'watchJob'])
  for (const d of REMOTE_DESCRIPTORS) {
    assert.equal(d.namespace, 'vibeLearning')
    assert.equal(d.parameters.length, 1)
    assert.equal(d.parameters[0].codec.mode, 'strict')
    assert.equal(typeof d.result.create, 'function')
  }
  for (const d of REMOTE_DESCRIPTORS.filter((x) => x.mode === 'stream')) {
    assert.deepEqual(d.cancellation, { parameter: 'signal' })
  }
})

test('readAllowed refuses a symlink inside an allowed folder that points outside the allowed roots', () => {
  const store = new VibeStore()
  const topic = store.createTopic('symlink')
  const dir = store.topicDir(topic.id)
  const outsideFile = path.join(tmp, 'outside-secret.txt')
  fs.writeFileSync(outsideFile, 'SECRET')
  const link = path.join(dir, 'link.txt')
  try {
    fs.symlinkSync(outsideFile, link, 'file')
  } catch {
    return // symlink privilege not available on this host
  }
  topic.permission = { mode: 'project', folders: [] }
  assert.throws(() => readAllowed(topic, dir, link), /outside the topic permission scope/)

  const folder = path.join(tmp, 'allowed-folder')
  fs.mkdirSync(folder, { recursive: true })
  const innerLink = path.join(folder, 'escape.txt')
  fs.symlinkSync(outsideFile, innerLink, 'file')
  topic.permission = { mode: 'folders', folders: [folder] }
  assert.throws(() => readAllowed(topic, dir, innerLink), /outside the topic permission scope/)
  fs.rmSync(folder, { recursive: true, force: true })
  fs.rmSync(outsideFile, { force: true })
})

test('hidden agent followup sends a valid UserMessage with id and role', async () => {
  let captured = null
  let disposed = false
  const ctx = stubCtxForMemoryAgent()
  const events = [
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '{"t":"text","md":"ok"}' }] } } },
  ]
  ctx.agents = {
    async createFromData(data) {
      return {
        agent: {
          id: data.header.id,
          followup(message) { captured = message },
          async whenIdle() {},
          cancel() {},
          session: { snapshotEvents: () => events },
        },
        async dispose() { disposed = true },
      }
    },
  }
  const store = new VibeStore()
  const topic = store.createTopic('followup message')
  const service = new VibeLearningService(ctx)
  const { jobId } = service.ask({ topicId: topic.id, question: 'why?' })
  await waitForJob(service, jobId)
  assert.ok(captured, 'followup should have been called')
  assert.equal(typeof captured.id, 'string')
  assert.ok(captured.id.length > 0)
  assert.equal(captured.role, 'user')
  assert.deepEqual(captured.content, [{ type: 'text', text: captured.content[0].text }])
  assert.ok(captured.content[0].text.includes('why?'))
  assert.deepEqual(captured.source, { kind: 'user' })
  assert.equal(service.getTopic({ topicId: topic.id }).topic.qas.length, 1)
  assert.equal(disposed, true)
  service.dispose()
})

test('deleting a note cancels its in-flight ask and a late answer cannot resurrect it', async () => {
  const service = new VibeLearningService(mockCtx())
  const store = new VibeStore()
  const topic = store.createTopic('root question')
  const rootQa = { id: 'qroot', at: new Date().toISOString(), q: 'root question', blocks: [{ t: 'text', md: 'root answer passage' }] }
  const noteQa = {
    id: 'qnote1', at: new Date(Date.now() + 1).toISOString(), q: 'note first q', thread: 'th1',
    anchor: { qa: 'qroot', start: 0, end: 12, text: 'root answer' }, blocks: [{ t: 'text', md: 'note answer' }],
  }
  topic.qas.push(rootQa, noteQa)
  store.saveTopic(topic)
  let releaseRun
  service.runAgent = () => new Promise((resolve) => { releaseRun = resolve })
  const { jobId } = service.ask({ topicId: topic.id, question: 'follow during generation', thread: 'th1', anchor: noteQa.anchor, card: true })
  await tick(15)
  service.deleteNote({ topicId: topic.id, ids: ['qnote1'] })
  assert.equal(service.pollJob({ jobId }).status, 'error')
  assert.equal(service.pollJob({ jobId }).error, 'cancelled')
  releaseRun({ text: '{"t":"text","md":"late answer"}', sessionId: 'sess1', selection: { provider: 'p', model: 'm' } })
  await tick(30)
  assert.equal(store.loadTopic(topic.id).qas.filter((q) => q.thread === 'th1').length, 0)
  assert.equal(service.pollJob({ jobId }).status, 'error')

  // Even if a job was not cancelled (e.g. lost thread metadata), the synchronous
  // commit guard must refuse to write a QA into a deleted thread.
  let release2
  service.runAgent = () => new Promise((resolve) => { release2 = resolve })
  const second = service.ask({ topicId: topic.id, question: 'second late', thread: 'th1', anchor: noteQa.anchor, card: true })
  await tick(15)
  service.jobs.get(second.jobId).thread = ''
  service.deleteNote({ topicId: topic.id, ids: ['qroot'] })
  release2({ text: '{"t":"text","md":"late again"}', sessionId: 'sess2', selection: { provider: 'p', model: 'm' } })
  await tick(30)
  assert.equal(service.pollJob({ jobId: second.jobId }).status, 'error')
  assert.equal(service.pollJob({ jobId: second.jobId }).error, 'cancelled')
  assert.equal(store.loadTopic(topic.id).qas.filter((q) => q.thread === 'th1').length, 0)
  service.dispose()
})

test('pendingOpen sequence keeps increasing after consumeOpen', () => {
  const store = new VibeStore()
  store.requestOpen(null)
  assert.equal(store.pendingOpen.seq, 1)
  assert.equal(store.consumeOpen(1).seq, 1)
  store.requestOpen('t2', 'second')
  assert.equal(store.pendingOpen.seq, 2)
  store.consumeOpen(2)
  store.requestOpen('t3', 'third')
  assert.equal(store.pendingOpen.seq, 3)
})

test('watchJob sends reset when job.text is replaced by longer text', async () => {
  const service = new VibeLearningService(mockCtx())
  const store = new VibeStore()
  const topic = store.createTopic('stream reset')
  let release1
  let release2
  const jobId = service.startJob('ask', topic.id, async (job) => {
    await new Promise((resolve) => { release1 = resolve })
    job.text = 'ab'
    job.statusKey = 'writing'
    service.wakeJob(job)
    await new Promise((resolve) => { release2 = resolve })
    job.text = '0123456789'
    service.wakeJob(job)
    return { qaId: 'q1' }
  })
  for (let i = 0; i < 60 && !release1; i++) await tick(2)
  const ac = new AbortController()
  const stream = service.watchJob({ jobId }, ac.signal)
  assert.equal((await stream.next()).value.type, 'open')
  release1()
  const d1 = await stream.next()
  assert.equal(d1.value.type, 'delta')
  assert.equal(d1.value.delta, 'ab')
  assert.equal(d1.value.reset, false)
  release2()
  const d2 = await stream.next()
  assert.equal(d2.value.type, 'delta')
  assert.equal(d2.value.reset, true)
  assert.equal(d2.value.delta, '0123456789')
  ac.abort()
  service.dispose()
})

test('readAllowed blocks DSH credentials reached through a junction alias of DSH_HOME', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-perm-'))
  const realHome = path.join(base, 'real-dsh-home')
  const aliasHome = path.join(base, 'alias-dsh-home')
  const allowed = path.join(base, 'allowed')
  const topicDir = path.join(base, 'topic')
  fs.mkdirSync(path.join(realHome, 'sub'), { recursive: true })
  fs.mkdirSync(allowed, { recursive: true })
  fs.mkdirSync(topicDir, { recursive: true })
  const type = process.platform === 'win32' ? 'junction' : 'dir'
  try {
    fs.symlinkSync(realHome, aliasHome, type)
    fs.symlinkSync(path.join(realHome, 'sub'), path.join(allowed, 'sub-junc'), type)
  } catch {
    fs.rmSync(base, { recursive: true, force: true })
    return // symlink / junction not available on this host
  }
  try {
    fs.writeFileSync(path.join(realHome, 'sub', '.credentials.yaml'), 'TOKEN=secret')
    const old = process.env.DSH_HOME
    process.env.DSH_HOME = aliasHome
    try {
      const topic = { permission: { mode: 'folders', folders: [allowed] } }
      assert.throws(() => readAllowed(topic, topicDir, path.join(allowed, 'sub-junc', '.credentials.yaml')), /credentials or secrets/)
      assert.throws(() => readAllowed(topic, topicDir, path.join(realHome, 'sub', '.credentials.yaml')), /credentials or secrets/)
    } finally {
      process.env.DSH_HOME = old
    }
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('cleanup', () => {
  fs.rmSync(tmp, { recursive: true, force: true })
})
