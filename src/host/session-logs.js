import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { TOPIC_ID_PATTERN } from './store.js'

const MAX_HEADER_FILE = 64 * 1024 * 1024

function isDirectChildDir(candidate, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate))
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false
  return !rel.includes('/') && !rel.includes('\\') && TOPIC_ID_PATTERN.test(rel)
}

/**
 * Pure predicate: is this persisted Session header one of Vibe Learning's
 * fire-and-forget hidden tutor agents (cwd = <topicsRoot>/<topicId>, no parent,
 * origin 'subagent')? Anything else on the machine never matches.
 */
export function isLearningHiddenSessionHeader(header, topicsRoot) {
  if (!header || typeof header !== 'object' || Array.isArray(header)) return false
  if (header.origin !== 'subagent') return false
  if (header.parentSession) return false
  if (typeof header.cwd !== 'string' || !header.cwd.trim() || typeof topicsRoot !== 'string' || !topicsRoot) return false
  return isDirectChildDir(header.cwd, topicsRoot)
}

function readFirstLine(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.allocUnsafe(64 * 1024)
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    return buf.toString('utf8', 0, n).split(/\r?\n/, 1)[0]
  } finally {
    fs.closeSync(fd)
  }
}

function readSessionHeader(file, lstat) {
  try {
    if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > MAX_HEADER_FILE || lstat.size === 0) return null
    let text
    if (file.endsWith('.zstd')) {
      // DSH session JSONL is a multi-frame zstd stream whose first frame is the header line.
      text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8')
    } else if (/\.jsonl$/i.test(file)) {
      text = readFirstLine(file)
    } else {
      return null
    }
    const firstLine = text.split(/\r?\n/, 1)[0]
    const header = JSON.parse(firstLine)
    return header && typeof header === 'object' && header.type === 'session' ? header : null
  } catch {
    return null
  }
}

/**
 * Scan <DSH_HOME>/sessions for stored sessions belonging to this plugin's hidden
 * subagents. Read-only: never creates, modifies or deletes anything.
 */
export function findLegacyLearningSessions({ sessionsRoot, topicsRoot }) {
  const result = { sessionsRoot, topicsRoot, matched: [], scanned: 0, unreadable: 0 }
  let slugEntries = []
  try {
    slugEntries = fs.readdirSync(sessionsRoot, { withFileTypes: true })
  } catch {
    return result
  }
  for (const slug of slugEntries) {
    if (!slug.isDirectory() || slug.isSymbolicLink()) continue
    const slugDir = path.join(sessionsRoot, slug.name)
    let sessionDirs = []
    try {
      sessionDirs = fs.readdirSync(slugDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of sessionDirs) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const sessionDir = path.join(slugDir, entry.name)
      result.scanned++
      let files = []
      try {
        files = fs.readdirSync(sessionDir, { withFileTypes: true })
      } catch {
        result.unreadable++
        continue
      }
      // Only inspect directories whose entire contents are session log files; never
      // touch directories carrying sidecar files or nested subdirectories.
      const onlyLogFiles = files.length > 0 && files.every((f) => f.isFile() && !f.isSymbolicLink() && /^(session(\.v\d+)?\.jsonl|[^\s/\\]+\.jsonl)(\.zstd)?$/.test(f.name))
      if (!onlyLogFiles) {
        result.unreadable++
        continue
      }
      const logFile = files.map((f) => path.join(sessionDir, f.name)).find((p) => /\.jsonl(\.zstd)?$/i.test(p) && !p.endsWith('.tmp'))
      const targetFile = logFile || path.join(sessionDir, files[0].name)
      const header = readSessionHeader(targetFile, fs.lstatSync(targetFile))
      if (!header) {
        result.unreadable++
        continue
      }
      if (isLearningHiddenSessionHeader(header, topicsRoot)) {
        const bytes = files.reduce((sum, f) => {
          try { return sum + fs.lstatSync(path.join(sessionDir, f.name)).size } catch { return sum }
        }, 0)
        result.matched.push({ dir: sessionDir, slugDir, files: files.map((f) => path.join(sessionDir, f.name)), bytes, header: { id: header.id, cwd: header.cwd, createdAt: header.createdAt } })
      }
    }
  }
  return result
}

/**
 * Preview (apply=false, default) or remove legacy persisted hidden-session logs
 * after the user explicitly opted in. Each path is re-verified right before unlink.
 */
export function cleanLegacyLearningSessions({ sessionsRoot, topicsRoot, apply = false }) {
  const found = findLegacyLearningSessions({ sessionsRoot, topicsRoot })
  const summary = {
    apply: !!apply,
    sessionsRoot,
    topicsRoot,
    scanned: found.scanned,
    matchedCount: found.matched.length,
    matchedBytes: found.matched.reduce((sum, m) => sum + m.bytes, 0),
    deletedSessions: 0,
    freedBytes: 0,
    errors: [],
    sampleCwds: [...new Set(found.matched.map((m) => m.header.cwd))].slice(0, 5),
  }
  if (!apply) return summary

  const sessionsReal = (() => {
    try { return fs.realpathSync(sessionsRoot) } catch { return null }
  })()
  if (!sessionsReal) return summary

  for (const item of found.matched) {
    // Re-check every target right before deleting; never follow symlinks out of sessionsRoot.
    const dirReal = (() => {
      try { return fs.realpathSync(item.dir) } catch { return null }
    })()
    const rel = dirReal ? path.relative(sessionsReal, dirReal) : ''
    const directGrandchild = rel && !rel.startsWith('..') && !path.isAbsolute(rel) && rel.split(path.sep).length === 2
    if (!directGrandchild || !isDirectChildDir(item.header.cwd, topicsRoot)) {
      summary.errors.push({ path: item.dir, error: 'safety re-check failed; skipped' })
      continue
    }
    try {
      let removedAny = false
      let bytes = 0
      for (const file of item.files) {
        const st = fs.lstatSync(file)
        if (st.isSymbolicLink() || !st.isFile()) throw new Error('refusing non-regular log file')
        fs.unlinkSync(file)
        removedAny = true
        bytes += st.size
      }
      fs.rmdirSync(item.dir)
      try {
        if (fs.readdirSync(item.slugDir).length === 0) fs.rmdirSync(item.slugDir)
      } catch { /* empty parent cleanup is best effort */ }
      summary.deletedSessions++
      if (removedAny) summary.freedBytes += bytes
    } catch (error) {
      summary.errors.push({ path: item.dir, error: error?.message || String(error) })
    }
  }
  return summary
}
