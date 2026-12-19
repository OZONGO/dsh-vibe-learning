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
