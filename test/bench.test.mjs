import test from 'node:test'
import assert from 'node:assert/strict'
import { contentText } from '../scripts/bench-answers.mjs'

test('bench contentText accepts plain strings and OpenAI content-part arrays', () => {
  assert.equal(contentText('hello'), 'hello')
  assert.equal(contentText([{ type: 'text', text: '{"t":"text","md":"ok"}' }]), '{"t":"text","md":"ok"}')
  assert.equal(contentText([{ type: 'text', text: 'a' }, { type: 'image_url' }, { text: 'b' }]), 'ab')
  assert.equal(contentText(null), '')
  assert.equal(contentText(undefined), '')
})
