import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const esbuild = require(path.join(root, '.tools', 'node_modules', 'esbuild'))

const check = process.argv.includes('--check')
const entry = path.join(root, 'src', 'client', 'index.jsx')
const outfile = path.join(root, 'lib', 'client.js')

const result = await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  write: !check,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  outfile,
  external: ['react'],
  jsxFactory: 'h',
  jsxFragment: 'React.Fragment',
  minify: false,
  legalComments: 'none',
  logLevel: 'silent',
})

if (result.errors.length) {
  for (const error of result.errors) console.error(error)
  process.exit(1)
}
if (check) {
  const current = fs.existsSync(outfile) ? fs.readFileSync(outfile, 'utf8') : ''
  const built = result.outputFiles?.find((f) => f.path.endsWith('client.js'))?.text ?? ''
  if (!built || current !== built) {
    console.error('lib/client.js is out of date; run npm run build')
    process.exit(1)
  }
  console.log('client bundle is up to date')
} else {
  console.log('built', path.relative(root, outfile))
}
