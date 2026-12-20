import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const bundle = fs.readFileSync(path.join(root, 'lib', 'client.js'), 'utf8')

test('client bundle registers under the package name DSH uses as its module id', () => {
  let registration
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { registration = value } } },
    console,
    setTimeout,
    clearTimeout,
  }
  vm.createContext(sandbox)
  vm.runInContext(bundle, sandbox, { filename: 'lib/client.js' })
  assert.ok(registration, 'client bundle must call window.__ModuleLoader__.load')
  assert.equal(registration.id, pkg.name)
  assert.equal(typeof registration.factory, 'function')
})

test('READMEs use the dynamic npm version badge', () => {
  for (const name of ['README.md', 'README.en.md']) {
    const text = fs.readFileSync(path.join(root, name), 'utf8')
    assert.ok(
      text.includes(`https://img.shields.io/npm/v/${pkg.name}.svg`),
      `${name} should use the dynamic npm version badge for ${pkg.name}`
    )
  }
})

test('dictionaries keep matching keys and localize every color label', async () => {
  const { zh, en } = await import('../src/client/dictionary.js')
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const key of ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'gray']) {
    const id = `topic.color.${key}`
    assert.ok(id in zh, `zh dictionary should contain ${id}`)
    assert.ok(id in en, `en dictionary should contain ${id}`)
    assert.match(zh[id], /[\u4e00-\u9fff]/, `${id} should be Chinese in zh`)
  }
})

test('home starter pool has 100 distinct questions in both languages', async () => {
  const { zh, en } = await import('../src/client/dictionary.js')
  const keys = Object.keys(zh).filter((key) => /^home\.starter\.\d+$/.test(key))
  assert.equal(keys.length, 100)
  for (let i = 0; i < 100; i++) {
    assert.ok(`home.starter.${i}` in zh, `zh dictionary should contain home.starter.${i}`)
    assert.ok(`home.starter.${i}` in en, `en dictionary should contain home.starter.${i}`)
  }
  assert.equal(new Set(keys.map((key) => zh[key])).size, 100)
  assert.equal(new Set(keys.map((key) => en[key])).size, 100)
  for (const key of keys) {
    assert.ok(zh[key].trim(), `${key} should not be empty in zh`)
    assert.ok(en[key].trim(), `${key} should not be empty in en`)
  }
})

test('pickStarters draws three distinct indexes from the whole pool', async () => {
  const { STARTER_COUNT, STARTER_PICK, pickStarters } = await import('../src/shared/starters.js')
  assert.equal(STARTER_COUNT, 100)
  assert.equal(STARTER_PICK, 3)
  for (let n = 0; n < 300; n++) {
    const picked = pickStarters()
    assert.equal(picked.length, 3)
    assert.equal(new Set(picked).size, 3)
    for (const i of picked) assert.ok(Number.isInteger(i) && i >= 0 && i < STARTER_COUNT)
  }
  assert.deepEqual(pickStarters(5, 3, () => 0), [0, 1, 2])
})
