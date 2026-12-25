import test from 'node:test'
import assert from 'node:assert/strict'
import { locateMark, trimRange, mergeMarks } from '../src/shared/marks.js'

test('locateMark falls back to the occurrence nearest to the original offset', () => {
  const full = 'abc hello abc hello abc'
  const first = full.indexOf('hello')
  const second = full.indexOf('hello', first + 1)
  assert.deepEqual(locateMark(full, { start: second, end: second + 5, text: 'hello' }), [second, second + 5])
  // Stale offsets after an edit still resolve to the nearest duplicate.
  assert.deepEqual(locateMark(full, { start: second + 1, end: second + 6, text: 'hello' }), [second, second + 5])
  assert.equal(locateMark(full, { start: 0, end: 1, text: 'missing' }), null)
})

test('trimRange strips surrounding whitespace', () => {
  assert.deepEqual(trimRange('  ab  cd  ', 0, 10), [2, 8])
})

test('mergeMarks merges overlapping marks using located offsets', () => {
  const full = 'abcdefghij'
  const marks = [
    { start: 1, end: 4, text: 'bcd' },
    { start: 7, end: 9, text: 'hi' },
  ]
  const merged = mergeMarks(marks, full, 3, 6)
  assert.deepEqual(merged.marks, [
    { start: 1, end: 6, text: 'bcdef' },
    { start: 7, end: 9, text: 'hi' },
  ])
  const stale = mergeMarks([{ start: 20, end: 23, text: 'bcd' }], full, 3, 5)
  assert.deepEqual(stale.marks, [{ start: 1, end: 5, text: 'bcde' }])
})
