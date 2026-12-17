import fs from 'node:fs'
import path from 'node:path'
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
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, file)
}

function randomId(prefix = '') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

function cleanName(name) {
  const raw = String(name ?? '').replace(/\\/g, '/').replace(/^\/+/, '')
  const parts = raw.split('/').filter((part) => part && part !== '.' && part !== '..' && !part.startsWith('.'))
  return parts.join('/')
}

export class VibeStore {
  constructor() {
    this.root = dshPath('data', 'vibe-learning')
    this.topicsDir = path.join(this.root, 'topics')
    this.deletedDir = path.join(this.root, '_deleted')
    this.pendingOpen = null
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
      preparing: true,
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
    const target = path.join(this.deletedDir, `${stamp}-${id}`)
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
    fs.mkdirSync(this.deletedDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    writeJsonAtomic(path.join(this.deletedDir, `${stamp}-${id}-notes.json`), { topicId: id, at: nowIso(), qas: gone })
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
    const st = fs.statSync(file)
    if (!st.isFile()) throw new Error('Not a file')
    if (st.size > MAX_FILE) throw new Error('File is too large')
    return { name: cleanName(name), text: fs.readFileSync(file, 'utf8'), mtime: st.mtimeMs }
  }

  writeFile(id, name, content) {
    const raw = String(name ?? '').replace(/\\/g, '/')
    if (raw.split('/').some((part) => part === '..' || part === '.')) throw new Error('Invalid file name')
    const clean = cleanName(name)
    if (!clean) throw new Error('Invalid file name')
    const file = this.resolveFile(id, clean)
    if (!file) throw new Error('Invalid file name')
    const text = String(content ?? '')
    if (Buffer.byteLength(text, 'utf8') > MAX_FILE) throw new Error('File is too large')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text, 'utf8')
    return { name: clean, size: Buffer.byteLength(text, 'utf8'), mtime: fs.statSync(file).mtimeMs }
  }

  requestOpen(topicId, ask = '') {
    this.pendingOpen = {
      topicId,
      ...(ask ? { ask: String(ask) } : {}),
      at: Date.now(),
      seq: (this.pendingOpen?.seq ?? 0) + 1,
    }
  }

  consumeOpen(seq) {
    if (!this.pendingOpen) return null
    if (seq != null && this.pendingOpen.seq === seq) return null
    return this.pendingOpen
  }
}

export { ID as TOPIC_ID_PATTERN, MAX_FILE, MAX_FILES, nowIso, randomId, readJson, writeJsonAtomic, cleanName }
