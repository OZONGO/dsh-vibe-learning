import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { dshPath } from '@deepseek-ai/dsh-home-paths'

const DEFAULT_LEARNER = 'No particular background was given. Teach from first principles, use real terminology, and explain each term in plain language.'
const ID = /^[a-zA-Z0-9_-]{1,80}$/
const MAX_FILE = 512 * 1024
const MAX_FILES = 300

function nowIso() {
  return new Date().toISOString()
}

function readJson(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

const sleepSyncArray = new Int32Array(new SharedArrayBuffer(4))

function sleepSync(ms) {
  try {
    Atomics.wait(sleepSyncArray, 0, 0, ms)
  } catch {
    // Fallback for environments forbidding Atomics.wait on main thread.
    const until = Date.now() + ms
    while (Date.now() < until) { /* bounded busy wait */ }
  }
}

function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmp, text, 'utf8')
    const delays = [0, 15, 40, 100]
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(tmp, file)
        return
      } catch (error) {
        const code = error && error.code
        if (attempt >= delays.length - 1 || !['EPERM', 'EBUSY', 'EACCES'].includes(code)) throw error
        sleepSync(delays[attempt + 1])
      }
    }
  } finally {
    try { fs.rmSync(tmp, { force: true }) } catch { /* already renamed */ }
  }
}

function writeJsonAtomic(file, value) {
  writeTextAtomic(file, JSON.stringify(value, null, 2) + '\n')
}

function isPathInside(child, base) {
  const rel = path.relative(base, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function randomId(prefix = '') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

function cleanName(name) {
  const raw = String(name ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
  const parts = raw.split('/').filter((part) => part && part !== '.' && part !== '..' && !part.startsWith('.'))
  return parts.join('/')
}

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

function isValidWriteSegment(segment) {
  if (!segment) return false
  if (/[<>:"|?*\u0000-\u001f]/.test(segment)) return false
  if (/[. ]$/.test(segment)) return false
  if (WINDOWS_RESERVED.test(segment)) return false
  return true
}

export function isValidWriteName(name) {
  const raw = String(name ?? '').replace(/\\/g, '/')
  if (!raw || raw.split('/').some((part) => part === '..' || part === '.')) return false
  const clean = cleanName(name)
  if (!clean) return false
  return clean.split('/').every(isValidWriteSegment)
}

export class VibeStore {
  constructor() {
    this.root = dshPath('data', 'vibe-learning')
    this.topicsDir = path.join(this.root, 'topics')
    this.deletedDir = path.join(this.root, '_deleted')
    this.pendingOpen = null
    this.openSeq = 0
    fs.mkdirSync(this.topicsDir, { recursive: true })
  }

  topicDir(id) {
    if (!ID.test(String(id ?? ''))) throw new Error('Invalid topic id')
    return path.join(this.topicsDir, id)
  }

  filesDir(id) {
    return path.join(this.topicDir(id), 'files')
  }

  topicFile(id) {
    return path.join(this.topicDir(id), 'topic.json')
  }

  loadTopic(id) {
    if (!ID.test(String(id ?? ''))) return null
    const topic = readJson(this.topicFile(id))
    if (!topic || typeof topic !== 'object') return null
    if (!Array.isArray(topic.qas)) topic.qas = []
    if (!Array.isArray(topic.sources)) topic.sources = []
    if (!Array.isArray(topic.starters)) topic.starters = []
    if (!topic.permission || typeof topic.permission !== 'object') topic.permission = { mode: 'project', folders: [] }
    if (!Array.isArray(topic.permission.folders)) topic.permission.folders = []
    if (!topic.reviewItems || typeof topic.reviewItems !== 'object') topic.reviewItems = {}
    if (!topic.quizzes || typeof topic.quizzes !== 'object') topic.quizzes = {}
    // Active preparation lives in the running service's job table, never trusted from disk
    // (a hard-killed process must not leave "preparing" stuck on true forever).
    topic.preparing = false
    return topic
  }

  saveTopic(topic) {
    if (!topic || !ID.test(String(topic.id ?? ''))) throw new Error('Invalid topic')
    topic.updatedAt = nowIso()
    writeJsonAtomic(this.topicFile(topic.id), topic)
    return topic
  }

  listTopics() {
    let names = []
    try {
      names = fs.readdirSync(this.topicsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    } catch {
      return []
    }
    const topics = []
    for (const name of names) {
      if (!ID.test(name)) continue
      const topic = this.loadTopic(name)
      if (topic) topics.push(topic)
    }
    topics.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
    return topics
  }

  learner() {
    const p = readJson(path.join(this.root, 'profile.json'))
    return typeof p?.learner === 'string' && p.learner.trim() ? p.learner.trim() : DEFAULT_LEARNER
  }

  settingsFile() {
    return path.join(this.root, 'settings.json')
  }

  loadSettings() {
    const raw = readJson(this.settingsFile())
    const settings = { defaultModel: null, defaultPermission: { mode: 'project', folders: [] } }
    if (raw && typeof raw === 'object') {
      if (raw.defaultModel && typeof raw.defaultModel === 'object') settings.defaultModel = raw.defaultModel
      const permission = raw.defaultPermission
      if (permission && typeof permission === 'object' && ['project', 'folders', 'computer'].includes(permission.mode)) {
        settings.defaultPermission = {
          mode: permission.mode,
          folders: permission.mode === 'folders' && Array.isArray(permission.folders) ? permission.folders.map(String) : [],
        }
      }
    }
    return settings
  }

  saveSettings(settings) {
    writeJsonAtomic(this.settingsFile(), settings)
    return settings
  }

  createTopic(question) {
    const q = String(question ?? '').trim()
    if (!q || q.length > 4000) throw new Error('Question must be between 1 and 4000 characters')
    let id
    do id = randomId('t') ; while (fs.existsSync(this.topicDir(id)))
    const plain = q.replace(/\s+/g, ' ')
    const topic = {
      schema: 1,
      id,
      title: plain.length > 24 ? plain.slice(0, 24) + '…' : plain,
      scope: '',
      learner: this.learner(),
      sources: [],
      brief: '',
      starters: [],
      createdAt: nowIso(),
      updatedAt: nowIso(),
      preparing: false,
      prepError: '',
      model: null,
      permission: { mode: 'project', folders: [] },
      qas: [],
      quizzes: {},
      reviewItems: {},
    }
    fs.mkdirSync(this.filesDir(id), { recursive: true })
    this.saveTopic(topic)
    return topic
  }

  deleteTopic(id) {
    const dir = this.topicDir(id)
    if (!fs.existsSync(this.topicFile(id))) throw new Error('Topic not found')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    fs.mkdirSync(this.deletedDir, { recursive: true })
    let target = path.join(this.deletedDir, `${stamp}-${id}`)
    if (fs.existsSync(target)) target = path.join(this.deletedDir, `${stamp}-${id}-${randomBytes(3).toString('hex')}`)
    fs.renameSync(dir, target)
    return target
  }

  deleteQas(id, ids) {
    const topic = this.loadTopic(id)
    if (!topic) throw new Error('Topic not found')
    const remove = new Set((Array.isArray(ids) ? ids : []).map(String))
    if (!remove.size) return topic
    const gone = topic.qas.filter((qa) => remove.has(qa.id))
    topic.qas = topic.qas.filter((qa) => !remove.has(qa.id))
    // Review items sourced from removed answers are kept but suspended.
    for (const item of Object.values(topic.reviewItems)) {
      if (item && item.qaId && remove.has(item.qaId)) item.active = false
    }
    for (const [quizId, quiz] of Object.entries(topic.quizzes)) {
      if (quiz && remove.has(quiz.qaId)) delete topic.quizzes[quizId]
    }
    fs.mkdirSync(this.deletedDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    writeJsonAtomic(path.join(this.deletedDir, `${stamp}-${id}-${randomBytes(3).toString('hex')}-notes.json`), { topicId: id, at: nowIso(), qas: gone })
    return this.saveTopic(topic)
  }

  listFiles(id) {
    const base = this.filesDir(id)
    const out = []
    const walk = (dir, rel) => {
      let entries = []
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.') || out.length >= MAX_FILES) continue
        const r = rel ? `${rel}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(path.join(dir, entry.name), r)
        else if (entry.isFile()) {
          const st = fs.statSync(path.join(dir, entry.name))
          out.push({ name: r, size: st.size, mtime: st.mtimeMs })
        }
      }
    }
    walk(base, '')
    return out.sort((a, b) => b.mtime - a.mtime)
  }

  resolveFile(id, name) {
    const base = this.filesDir(id)
    const raw = String(name ?? '').replace(/\\/g, '/')
    if (raw.split('/').some((part) => part === '..' || part === '.')) return null
    const clean = cleanName(name)
    if (!clean) return null
    const file = path.resolve(base, clean)
    return file.startsWith(base + path.sep) ? file : null
  }

  readFile(id, name) {
    const file = this.resolveFile(id, name)
    if (!file || !fs.existsSync(file)) throw new Error('File not found')
    const baseReal = fs.realpathSync(this.filesDir(id))
    const fileReal = fs.realpathSync(file)
    if (!isPathInside(fileReal, baseReal)) throw new Error('File not found')
    const st = fs.statSync(fileReal)
    if (!st.isFile()) throw new Error('Not a file')
    if (st.size > MAX_FILE) throw new Error('File is too large')
    return { name: cleanName(name), text: fs.readFileSync(fileReal, 'utf8'), mtime: st.mtimeMs }
  }

  writeFile(id, name, content) {
    if (!isValidWriteName(name)) throw new Error('Invalid file name')
    const clean = cleanName(name)
    if (!clean) throw new Error('Invalid file name')
    const file = this.resolveFile(id, clean)
    if (!file) throw new Error('Invalid file name')
    const text = String(content ?? '')
    if (Buffer.byteLength(text, 'utf8') > MAX_FILE) throw new Error('File is too large')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const baseReal = fs.realpathSync(this.filesDir(id))
    const dirReal = fs.realpathSync(path.dirname(file))
    if (!isPathInside(dirReal, baseReal)) throw new Error('Invalid file name')
    writeTextAtomic(file, text)
    return { name: clean, size: Buffer.byteLength(text, 'utf8'), mtime: fs.statSync(file).mtimeMs }
  }

  requestOpen(topicId, ask = '') {
    this.pendingOpen = {
      topicId,
      ...(ask ? { ask: String(ask) } : {}),
      at: Date.now(),
      // Independent monotonic counter: consuming pendingOpen clears the object,
      // so deriving seq from it would reset to 1 and break the next /learn.
      seq: ++this.openSeq,
    }
  }

  consumeOpen(seq) {
    if (!this.pendingOpen) return null
    if (seq != null && Number(seq) !== this.pendingOpen.seq) return null
    const current = this.pendingOpen
    this.pendingOpen = null
    return current
  }
}

export { ID as TOPIC_ID_PATTERN, MAX_FILE, MAX_FILES, nowIso, randomId, readJson, writeJsonAtomic, writeTextAtomic, cleanName }
