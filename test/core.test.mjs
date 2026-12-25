import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-test-'))
process.env.DSH_HOME = tmp

const { VibeStore } = await import('../src/host/store.js')
const { VibeLearningService } = await import('../src/host/service.js')
const { parseAnswer, scan, toBlocks } = await import('../src/shared/parse.js')
const { readAllowed, isWritableFile } = await import('../src/host/permissions.js')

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

function mockCtx() {
  return {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) }
      return undefined
    },
    web: {},
  }
}

test('JSON-lines parser tolerates surrounding text and returns allowed view kinds', () => {
  const text = '{"t":"text","md":"hello"}\n{"t":"view","kind":"draw","title":"a","alt":"b","svg":"<svg viewBox=\\"0 0 10 10\\"></svg>"}\n{"t":"view","kind":"tree","root":{"name":"legacy"}}'
  const parsed = parseAnswer(text)
  assert.equal(parsed.blocks.length, 2)
  assert.equal(parsed.blocks[0].t, 'text')
  assert.equal(parsed.blocks[1].kind, 'draw')
  assert.deepEqual(scan('x {"a":1} y').objs, [{ a: 1 }])
  assert.equal(toBlocks([{ t: 'view', kind: 'unknown' }], 'fallback')[0].md, 'fallback')
})

test('store creates, saves, reads files and soft-deletes a topic', () => {
  const store = new VibeStore()
  const topic = store.createTopic('What is compound interest?')
  assert.equal(store.loadTopic(topic.id).id, topic.id)
  store.writeFile(topic.id, 'notes/quick.md', '# Quick\n')
  const files = store.listFiles(topic.id)
  assert.equal(files.length, 1)
  assert.equal(files[0].name, 'notes/quick.md')
  assert.match(store.readFile(topic.id, 'notes/quick.md').text, /Quick/)
  assert.throws(() => store.writeFile(topic.id, '../outside.md', 'x'))
  store.deleteTopic(topic.id)
  assert.equal(store.loadTopic(topic.id), null)
  assert.ok(fs.existsSync(store.deletedDir))
})

test('permission boundary blocks outside paths and secret-looking files in computer mode', () => {
  const store = new VibeStore()
  const topic = store.createTopic('test')
  const dir = store.topicDir(topic.id)
  const inside = path.join(dir, 'inside.txt')
  fs.writeFileSync(inside, 'inside')
  assert.equal(readAllowed(topic, dir, inside), 'inside')
  const outside = path.join(tmp, 'outside.txt')
  fs.writeFileSync(outside, 'outside')
  assert.throws(() => readAllowed(topic, dir, outside))
  topic.permission = { mode: 'folders', folders: [tmp] }
  assert.equal(readAllowed(topic, dir, outside), 'outside')
  topic.permission = { mode: 'computer', folders: [] }
  const secret = path.join(tmp, '.env')
  fs.writeFileSync(secret, 'SECRET=1')
  assert.throws(() => readAllowed(topic, dir, secret))
})

test('ask saves a parsed QA; review lifecycle schedules due items', async () => {
  const ctx = mockCtx()
  const service = new VibeLearningService(ctx)
  service.runAgent = async (job) => {
    job.text = '{"t":"text","md":"An answer."}'
    return { text: job.text, sessionId: 's', selection: { provider: 'p', model: 'm' } }
  }
  const { topicId } = service.createTopic({ q: 'What is a bond?' })
  // Avoid the background preparation job racing this test's stub.
  for (const job of service.jobs.values()) if (job.topicId === topicId) job.cancel = () => {}
  const { jobId } = service.ask({ topicId, question: 'What is a bond?' })
  const out = await waitForJob(service, jobId)
  const topic = service.getTopic({ topicId }).topic
  assert.equal(topic.qas.length, 1)
  assert.equal(topic.qas[0].id, out.qaId)
  assert.equal(topic.qas[0].blocks[0].md, 'An answer.')

  const added = service.addToReview({ topicId, qaId: out.qaId })
  assert.equal(added.created, true)
  assert.equal(service.addToReview({ topicId, qaId: out.qaId }).created, false)
  const fresh = service.getTopic({ topicId }).topic
  fresh.reviewItems[added.item.id].dueAt = Date.now() - 1
  service.store.saveTopic(fresh)
  const due = service.listDue({ limit: 5 })
  assert.equal(due.items.length, 1)
  assert.equal(due.items[0].kind, 'answer')
  const rated = service.rateReview({ itemId: added.item.id, rating: 'good' })
  assert.ok(rated.item.dueAt > Date.now())
})

test('self-test generation and grading create review items only for wrong answers', async () => {
  const ctx = mockCtx()
  const service = new VibeLearningService(ctx)
  let mode = 'ask'
  service.runAgent = async (job) => {
    job.text = mode === 'ask'
      ? '{"t":"text","md":"Because it follows."}'
      : mode === 'generate'
        ? JSON.stringify({
            questions: [
              { id: 'q1', kind: 'choice', prompt: 'Pick A', choices: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], answer: 'a', explanation: 'A is right.' },
              { id: 'q2', kind: 'short', prompt: 'Explain', answer: 'Because.', explanation: 'Because it follows.' },
            ],
          })
        : JSON.stringify({ results: [{ id: 'q2', correct: true, feedback: 'Yes.' }] })
    return { text: job.text, sessionId: 's', selection: { provider: 'p', model: 'm' } }
  }
  const { topicId } = service.createTopic({ q: 'Why?' })
  for (const job of service.jobs.values()) if (job.topicId === topicId) job.cancel = () => {}
  const a = service.ask({ topicId, question: 'Why?' })
  const qa = await waitForJob(service, a.jobId)

  mode = 'generate'
  const gen = service.generateSelfTest({ topicId, qaId: qa.qaId })
  const generated = await waitForJob(service, gen.jobId)
  assert.equal(generated.quiz.questions.length, 2)
  mode = 'grade'
  const graded = service.submitSelfTest({ topicId, quizId: generated.quiz.id, answers: { q1: 'b', q2: 'Because.' } })
  const result = await waitForJob(service, graded.jobId)
  assert.equal(result.results.find((r) => r.id === 'q1').correct, false)
  assert.equal(result.results.find((r) => r.id === 'q2').correct, true)
  const fresh = service.getTopic({ topicId }).topic
  const items = Object.values(fresh.reviewItems)
  assert.equal(items.length, 1)
  assert.equal(items[0].kind, 'question')
  assert.equal(items[0].questionId, 'q1')
})

test('ask reports the reason an invalid view block was dropped', async () => {
  const service = new VibeLearningService(mockCtx())
  service.runAgent = async (job) => {
    job.text = '{"t":"view","kind":"draw","svg":"not svg"}'
    return { text: job.text, sessionId: 's', selection: { provider: 'p', model: 'm' } }
  }
  const { topicId } = service.createTopic({ q: 'Why?' })
  for (const job of service.jobs.values()) if (job.topicId === topicId) job.cancel = () => {}
  const { jobId } = service.ask({ topicId, question: 'Why?' })
  await assert.rejects(waitForJob(service, jobId), /The model returned no usable answer: view "draw": svg must be/)
  service.dispose()
})

test('home default settings apply to newly created topics', () => {
  const service = new VibeLearningService(mockCtx())
  service.runAgent = async (job) => {
    job.text = '{"t":"text","md":"ok"}'
    return { text: job.text, sessionId: 's', selection: { provider: 'p', model: 'm' } }
  }
  service.setSettings({
    defaultModel: { provider: 'magpie', model: 'x', reasoningEffort: 'high' },
    defaultPermission: { mode: 'computer', folders: [] },
  })
  assert.deepEqual(service.getSettings().defaultModel, { provider: 'magpie', model: 'x', reasoningEffort: 'high' })
  const first = service.createTopic({ q: 'defaults one' })
  const one = service.getTopic({ topicId: first.topicId }).topic
  assert.deepEqual(one.model, { provider: 'magpie', model: 'x', reasoningEffort: 'high' })
  assert.equal(one.permission.mode, 'computer')

  service.setSettings({ defaultModel: null, defaultPermission: { mode: 'project', folders: [] } })
  const second = service.createTopic({ q: 'defaults two' })
  const two = service.getTopic({ topicId: second.topicId }).topic
  assert.equal(two.model, null)
  assert.equal(two.permission.mode, 'project')
  service.dispose()
})

test('writeFile rejects Windows-invalid names and control characters with a clear error', () => {
  const store = new VibeStore()
  const topic = store.createTopic('invalid file names')
  for (const name of ['HTTP:原理.md', 'a<b.md', 'foo.', 'foo ', 'CON', 'nul.txt', 'a\u0001b.md']) {
    assert.throws(() => store.writeFile(topic.id, name, 'x'), /Invalid file name/, name)
    assert.equal(isWritableFile(store.topicDir(topic.id), name), false, name)
  }
  store.writeFile(topic.id, 'notes/quick.md', '# Quick\n')
  assert.equal(store.readFile(topic.id, 'notes/quick.md').text, '# Quick\n')
})

test('short-answer grading fails the job instead of falling back to exact string comparison', async () => {
  const service = new VibeLearningService(mockCtx())
  let mode = 'ask'
  service.runAgent = async (job) => {
    job.text = mode === 'ask'
      ? '{"t":"text","md":"Because."}'
      : mode === 'generate'
        ? JSON.stringify({
            questions: [
              { id: 'q1', kind: 'choice', prompt: 'Pick A', choices: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], answer: 'a', explanation: 'A is right.' },
              { id: 'q2', kind: 'short', prompt: 'Explain', answer: 'Because.', explanation: 'Because it follows.' },
            ],
          })
        : 'not a grading JSON object'
    return { text: job.text, sessionId: 's', selection: { provider: 'p', model: 'm' } }
  }
  const { topicId } = service.createTopic({ q: 'Why?' })
  for (const job of service.jobs.values()) if (job.topicId === topicId) job.cancel = () => {}
  const qa = await waitForJob(service, service.ask({ topicId, question: 'Why?' }).jobId)
  mode = 'generate'
  const generated = await waitForJob(service, service.generateSelfTest({ topicId, qaId: qa.qaId }).jobId)
  mode = 'grade'
  const { jobId } = service.submitSelfTest({ topicId, quizId: generated.quiz.id, answers: { q1: 'a', q2: 'Because.' } })
  await assert.rejects(waitForJob(service, jobId), /valid self-test grades/)
  const topic = service.getTopic({ topicId }).topic
  assert.equal(topic.quizzes[generated.quiz.id].status, 'open')
  assert.equal(Object.values(topic.reviewItems).length, 0)
  service.dispose()
})

test('cleanup', () => {
  fs.rmSync(tmp, { recursive: true, force: true })
})
