import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'

const SENSITIVE_SEGMENTS = new Set([
  '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker',
  'credentials', 'secrets', 'tokens', 'auth', 'cookies',
])

function norm(value) {
  return path.resolve(String(value ?? '')).replace(/[\\/]+$/, '')
}

export function isInside(file, parent) {
  const f = norm(file)
  const p = norm(parent)
  if (process.platform === 'win32') {
    return f.toLowerCase() === p.toLowerCase() || f.toLowerCase().startsWith(p.toLowerCase() + path.sep)
  }
  return f === p || f.startsWith(p + path.sep)
}

function looksSensitive(file) {
  const base = path.basename(file).toLowerCase()
  if (base === '.env' || base.startsWith('.env.')) return true
  if (/^(id_rsa|id_ed25519|id_ecdsa|id_dsa)(\.|$)/.test(base)) return true
  if (/\.(pem|key|p12|pfx|jks|keystore)$/i.test(base)) return true
  if (/(credential|secret|token|cookie|auth)/i.test(base)) return true
  return false
}

function isDshSecret(file) {
  const home = norm(resolveDshHome())
  const f = norm(file)
  if (!isInside(f, home)) return false
  const rel = path.relative(home, f).replace(/\\/g, '/')
  const base = path.basename(f).toLowerCase()
  if (base === '.env' || base.startsWith('.env.')) return true
  if (base === '.credentials.yaml' || base === '.credentials.yml') return true
  if (/^profiles\/[^/]+\/\.env(\.|$)/i.test(rel)) return true
  if (/^(credentials|secrets|tokens|auth)(\/|\.|$)/i.test(rel)) return true
  return false
}

function expandHome(p) {
  if (p === '~') return os.homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2))
  return p
}

export function allowedRoots(topic, topicDir) {
  const permission = topic?.permission ?? {}
  const roots = [topicDir]
  if (permission.mode === 'folders') {
    for (const folder of Array.isArray(permission.folders) ? permission.folders : []) {
      if (typeof folder === 'string' && folder.trim()) roots.push(path.resolve(expandHome(folder.trim())))
    }
  }
  return roots
}

export function readAllowed(topic, topicDir, candidate) {
  const file = path.resolve(expandHome(String(candidate ?? '').trim()))
  if (!file) throw new Error('A file path is required')
  if (isDshSecret(file)) throw new Error('Reading DSH credentials or secrets is not allowed')
  const mode = topic?.permission?.mode === 'computer' ? 'computer' : topic?.permission?.mode === 'folders' ? 'folders' : 'project'
  if (mode !== 'computer') {
    const roots = allowedRoots(topic, topicDir)
    if (!roots.some((root) => isInside(file, root))) throw new Error('This path is outside the topic permission scope')
  } else {
    const parts = file.split(/[\\/]+/).map((part) => part.toLowerCase())
    if (parts.some((part) => SENSITIVE_SEGMENTS.has(part))) throw new Error('Reading credentials or key material is not allowed')
    if (looksSensitive(file)) throw new Error('Reading credentials or key material is not allowed')
  }
  let st
  try {
    st = fs.statSync(file)
  } catch {
    throw new Error('File not found')
  }
  if (!st.isFile()) throw new Error('Not a file')
  if (st.size > 512 * 1024) throw new Error('File is too large to read')
  const buf = fs.readFileSync(file)
  if (buf.includes(0)) throw new Error('Binary files are not supported')
  return buf.toString('utf8')
}

export function isWritableFile(topicDir, candidate) {
  const base = path.resolve(topicDir, 'files')
  const file = path.resolve(base, String(candidate ?? ''))
  return isInside(file, base) && file !== base
}

export function displayPath(file) {
  const home = os.homedir()
  const f = String(file ?? '')
  return f.toLowerCase().startsWith(home.toLowerCase()) ? '~' + f.slice(home.length) : f
}
