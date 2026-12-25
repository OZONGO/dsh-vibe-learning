import test from 'node:test'
import assert from 'node:assert/strict'
import { nextChangeCursor, changeFrameNeedsTopicRefresh } from '../src/shared/change-stream.js'

test('hello with replay must not advance the cursor before change frames arrive', () => {
  let since = 5
  since = nextChangeCursor(since, { type: 'hello', seq: 10, reset: false })
  assert.equal(since, 5)
  since = nextChangeCursor(since, { type: 'change', seq: 6, scope: 'topic', topicId: 't' })
  assert.equal(since, 6)
  // A disconnect here reconnects with since=6 and replays 7..10.
  since = nextChangeCursor(since, { type: 'hello', seq: 10, reset: false })
  assert.equal(since, 6)
  for (const seq of [7, 8, 9, 10]) since = nextChangeCursor(since, { type: 'change', seq, scope: 'home' })
  assert.equal(since, 10)
})

test('hello with reset advances the cursor and requires a topic refresh', () => {
  const hello = { type: 'hello', seq: 42, reset: true }
  assert.equal(nextChangeCursor(3, hello), 42)
  assert.equal(changeFrameNeedsTopicRefresh(hello), true)
  assert.equal(changeFrameNeedsTopicRefresh({ type: 'hello', seq: 42, reset: false }), false)
  assert.equal(changeFrameNeedsTopicRefresh({ type: 'change', seq: 43, scope: 'topic' }), false)
})
