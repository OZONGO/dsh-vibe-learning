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

test('README version badges match the package version', () => {
  for (const name of ['README.md', 'README.en.md']) {
    const text = fs.readFileSync(path.join(root, name), 'utf8')
    assert.ok(text.includes(`badge/version-${pkg.version}-`), `${name} should show version ${pkg.version}`)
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
