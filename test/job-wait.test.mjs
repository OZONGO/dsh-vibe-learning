import test from 'node:test'
import assert from 'node:assert/strict'
import { waitForJob } from '../src/shared/job-wait.js'

function hangingStream(openOnce = true) {
  let disposed = false
  const handle = {
    dispose() { disposed = true },
    [Symbol.asyncIterator]() {
      let first = true
      return {
        next() {
          if (openOnce && first) {
            first = false
            return Promise.resolve({ done: false, value: { type: 'open', job: { id: 'j', status: 'running', text: '', statusKey: 'thinking' } } })
          }
          return new Promise(() => {})
        },
        return() { disposed = true; return Promise.resolve({ done: true }) },
      }
    },
    get disposed() { return disposed },
  }
  return handle
}

test('waitForJob has a hard timeout even when watchJob is silent, and cancels the host job', async () => {
  let cancelled = 0
  const stream = hangingStream()
  const api = () => ({
    watchJob() { return stream },
    async cancelJob() { cancelled++ },
  })
  await assert.rejects(
    waitForJob(api, 'j', null, { timeoutMs: 40 }),
    (err) => err.code === 'timeout',
  )
  assert.equal(cancelled, 1)
  assert.equal(stream.disposed, true)
})

test('waitForJob tolerates a transient poll failure after the stream breaks', async () => {
  let polls = 0
  const api = () => ({
    watchJob() {
      return {
        dispose() {},
        [Symbol.asyncIterator]() {
          return { next() { return Promise.reject(new Error('carrier lost')) } }
        },
      }
    },
    async pollJob() {
      polls++
      if (polls === 1) throw new Error('temporary gateway failure')
      return { ok: true, value: { id: 'j', status: 'done', result: { qaId: 'q1' }, error: null, text: '', statusKey: '' } }
    },
    async cancelJob() {},
  })
  const out = await waitForJob(api, 'j', null, { pollIntervalMs: 5, maxPollFailures: 5 })
  assert.deepEqual(out, { qaId: 'q1' })
  assert.equal(polls, 2)
})

test('waitForJob cancels the host job after repeated polling failures', async () => {
  let cancelled = 0
  let polls = 0
  const api = () => ({
    async pollJob() { polls++; throw new Error('offline') },
    async cancelJob() { cancelled++ },
  })
  await assert.rejects(
    waitForJob(api, 'j', null, { pollIntervalMs: 2, maxPollFailures: 3, timeoutMs: 500 }),
    /offline/,
  )
  assert.equal(polls, 3)
  assert.equal(cancelled, 1)
})

test('waitForJob accumulates stream deltas and handles reset/done frames', async () => {
  const frames = [
    { type: 'open', job: { id: 'j', status: 'running', text: '', statusKey: 'thinking' } },
    { type: 'delta', delta: 'ab', reset: false, statusKey: 'writing' },
    { type: 'delta', delta: '0123', reset: true, statusKey: 'writing' },
    { type: 'done', status: 'done', result: { qaId: 'q1' }, error: null },
  ]
  let i = 0
  const api = () => ({
    watchJob() {
      return {
        dispose() {},
        [Symbol.asyncIterator]() {
          return { next() { return Promise.resolve(i < frames.length ? { done: false, value: frames[i++] } : { done: true }) } }
        },
      }
    },
  })
  const seen = []
  const out = await waitForJob(api, 'j', (job) => seen.push(job.text))
  assert.deepEqual(out, { qaId: 'q1' })
  assert.equal(seen[seen.length - 1], '0123')
})
