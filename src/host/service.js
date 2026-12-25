import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { VibeStore, nowIso, randomId } from './store.js'
import { buildAskPrompt, buildGradePrompt, buildSelfTestPrompt, buildTopicPrompt } from './prompt.js'
import { LEARN_SYSTEM_PROMPT } from './prompt.js'
import {
  createHiddenAgent,
  extractFinalAssistantText,
  lastTurnEnd,
  makeAgentTools,
} from './agents.js'
import { parseAnswer, parseFirstObject, inspectAnswer } from '../shared/parse.js'
import { applyFsrsRating, newReviewCard } from '../shared/fsrs.js'
import { REMOTE_NAMESPACE } from './remote.js'

const DAY = 24 * 60 * 60 * 1000
const MAX_SETTLED_JOBS = 50
const MAX_JOB_TEXT = 2_000_000
const CHANGE_RING_SIZE = 256
const JOB_STREAM_COALESCE_MS = 60

function cleanString(value, limit) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : ''
}

function cleanModel(model) {
  if (!model || typeof model !== 'object') return null
  const provider = cleanString(model.provider, 120)
  const id = cleanString(model.model, 240)
  if (!provider || !id) return null
  const out = { provider, model: id }
  const effort = cleanString(model.reasoningEffort, 80)
  if (effort) out.reasoningEffort = effort
  return out
}

function cleanAnchor(anchor) {
  if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) return null
  const rawText = typeof anchor.text === 'string' ? anchor.text.trim() : ''
  const text = rawText.slice(0, 2000)
  if (!text) return null
  const out = { text }
  const qa = cleanString(anchor.qa, 80)
  if (qa) out.qa = qa
  const start = Number(anchor.start)
  const end = Number(anchor.end)
  if (Number.isFinite(start)) out.start = Math.max(0, Math.floor(start))
  if (Number.isFinite(end)) out.end = Math.max(out.start ?? 0, Math.floor(end))
  // The stored passage is capped at 2000 chars; keep the saved range consistent
  // with that cap so highlights do not fall back to the first duplicate match.
  if (rawText.length > text.length && out.start != null) out.end = out.start + text.length
  return out
}

function cleanRetell(retell) {
  if (!retell || typeof retell !== 'object' || Array.isArray(retell)) return null
  const qa = cleanString(retell.qa, 80)
  return qa ? { qa } : null
}

function cleanMarks(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const m of value.slice(0, 500)) {
    if (!m || typeof m !== 'object') continue
    const a = Number(m.start)
    const b = Number(m.end)
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue
    const start = Math.max(0, Math.floor(a))
    out.push({ start, end: Math.max(start, Math.floor(b)), text: String(m.text ?? '').slice(0, 4000) })
  }
  return out
}

function sleepOrAbort(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return }
    const timer = setTimeout(() => { cleanup(); resolve() }, ms)
    const onAbort = () => { cleanup(); resolve() }
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function publicJob(job) {
  return {
    id: job.id,
    type: job.type,
    topicId: job.topicId,
    status: job.status,
    text: job.text,
    statusKey: job.statusKey,
    result: job.result,
    error: job.error,
  }
}

function isCancelledError(error) {
  if (!error) return false
  if (error.name === 'AbortError') return true
  const code = error.code
  return code === 'cancelled' || code === 'ABORT_ERR' || error.message === 'cancelled'
}

export class VibeLearningService {
  constructor(ctx) {
    this.ctx = ctx
    this.typertRemote = Object.freeze({
      service: this,
      serviceKey: REMOTE_NAMESPACE,
      namespace: REMOTE_NAMESPACE,
    })
    this.store = new VibeStore()
    this.jobs = new Map()
    this.agentJobs = new Map()
    this.disposed = false
    this.prepareCounts = new Map()
    this.jobListeners = new Map()
    this.changeSeq = 0
    this.changeRing = []
    this.changeListeners = new Set()
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const job of this.jobs.values()) {
      if (job.status === 'running') this.cancelJobRecord(job)
    }
    for (const set of this.jobListeners.values()) {
      for (const fn of [...set]) { try { fn() } catch { /* best effort */ } }
    }
    this.jobListeners.clear()
    for (const fn of [...this.changeListeners]) { try { fn(null) } catch { /* best effort */ } }
    this.changeListeners.clear()
  }

  isPreparing(topicId) {
    return (this.prepareCounts.get(topicId) || 0) > 0
  }

  decorateTopic(topic) {
    if (!topic) return topic
    return { ...topic, preparing: this.isPreparing(topic.id), prepError: topic.prepError || '' }
  }

  /* ------------------------------------------------------------------ */
  /* change bus & stream invalidation                                    */
  /* ------------------------------------------------------------------ */

  publishChange(scope = 'home', topicId = undefined) {
    const event = {
      seq: ++this.changeSeq,
      scope: scope === 'topic' ? 'topic' : 'home',
      ...(topicId != null && topicId !== '' ? { topicId: String(topicId) } : {}),
      at: Date.now(),
    }
    this.changeRing.push(event)
    if (this.changeRing.length > CHANGE_RING_SIZE) {
      this.changeRing.splice(0, this.changeRing.length - CHANGE_RING_SIZE)
    }
    for (const listener of [...this.changeListeners]) {
      try { listener(event) } catch { /* stream consumer failed */ }
    }
  }

  // Invalidation-token stream over Typert mode: 'stream'. Tokens carry no business
  // payloads; the client re-reads via unary getTopic/home (coalesced and guarded).
  async *watchChanges(input = {}, signal) {
    const sinceRaw = input && input.since != null ? Number(input.since) : NaN
    const since = Number.isFinite(sinceRaw) ? Math.floor(sinceRaw) : null
    const queue = []
    let wake = null
    const push = (event) => {
      if (event) {
        queue.push(event)
        if (queue.length > 256) {
          queue.length = 0
          queue.push({ seq: this.changeSeq, scope: 'home', at: Date.now(), resync: true })
        }
      }
      if (wake) { const w = wake; wake = null; w() }
    }
    this.changeListeners.add(push)
    let aborted = !!signal?.aborted
    const onAbort = () => {
      aborted = true
      if (wake) { const w = wake; wake = null; w() }
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const baseSeq = this.changeSeq
      const oldest = this.changeRing[0]?.seq ?? baseSeq + 1
      const canReplay = since !== null && since <= baseSeq && since >= oldest - 1
      const replay = canReplay ? this.changeRing.filter((e) => e.seq > since) : []
      const replayedThrough = canReplay && replay.length ? replay[replay.length - 1].seq : baseSeq
      // Drop notifications already covered by snapshot/replay so nothing is delivered twice.
      const pending = queue.filter((e) => e.seq > replayedThrough)
      queue.length = 0
      queue.push(...pending)

      yield { type: 'hello', seq: baseSeq, reset: since === null || !canReplay }
      for (const event of replay) {
        if (aborted || this.disposed || signal?.aborted) return
        yield { type: 'change', ...event }
      }
      while (!aborted && !this.disposed && !signal?.aborted) {
        if (!queue.length) {
          await new Promise((resolve) => {
            wake = resolve
            if (aborted || this.disposed) { wake = null; resolve() }
          })
          continue
        }
        const batch = queue.splice(0, queue.length)
        for (const event of batch) {
          if (aborted || this.disposed || signal?.aborted) return
          yield { type: 'change', ...event }
        }
      }
    } finally {
      signal?.removeEventListener('abort', onAbort)
      this.changeListeners.delete(push)
    }
  }

  /* ------------------------------------------------------------------ */
  /* jobs: start, cancel, atomic commit                                  */
  /* ------------------------------------------------------------------ */

  wakeJob(job) {
    const set = this.jobListeners.get(job.id)
    if (!set) return
    for (const fn of [...set]) { try { fn() } catch { /* best effort */ } }
  }

  pruneJobs() {
    const settled = []
    for (const job of this.jobs.values()) if (job.status !== 'running') settled.push(job)
    if (settled.length <= MAX_SETTLED_JOBS) return
    settled.sort((a, b) => (b.finishedAt || b.updatedAt || 0) - (a.finishedAt || a.updatedAt || 0))
    for (const job of settled.slice(MAX_SETTLED_JOBS)) {
      this.jobs.delete(job.id)
      this.jobListeners.delete(job.id)
    }
  }

  startJob(type, topicId, runner, meta = {}) {
    const id = randomId('j')
    const controller = new AbortController()
    const job = {
      id,
      type,
      topicId,
      status: 'running',
      text: '',
      statusKey: '',
      result: null,
      error: null,
      cancelled: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      finishedAt: null,
      controller,
      ...(meta && typeof meta === 'object' ? meta : {}),
    }
    this.jobs.set(id, job)
    if (type === 'prepare') this.prepareCounts.set(topicId, (this.prepareCounts.get(topicId) || 0) + 1)
    this.pruneJobs()
    this.publishChange('topic', topicId)
    Promise.resolve()
      .then(() => {
        if (job.status !== 'running' || job.cancelled) throw new Error('cancelled')
        return runner(job)
      })
      .then((result) => {
        this.settleJob(job, 'done', { result: result ?? null })
      })
      .catch((error) => {
        const cancelled = job.cancelled || this.disposed || isCancelledError(error)
        this.settleJob(job, 'error', { error: cancelled ? 'cancelled' : (error?.message || String(error)) })
      })
    return id
  }

  // First terminal claim wins. Called synchronously; never throws.
  settleJob(job, status, { result = null, error = null } = {}) {
    if (!job || job.status !== 'running') return false
    job.status = status === 'done' ? 'done' : 'error'
    job.result = job.status === 'done' ? (result ?? null) : null
    job.error = job.status === 'done' ? null : (error || 'error')
    if (job.error === 'cancelled') job.cancelled = true
    job.finishedAt = Date.now()
    job.updatedAt = job.finishedAt
    job.cancel = null
    job.controller = null
    if (job.type === 'prepare') {
      const left = (this.prepareCounts.get(job.topicId) || 1) - 1
      if (left <= 0) this.prepareCounts.delete(job.topicId)
      else this.prepareCounts.set(job.topicId, left)
    }
    this.pruneJobs()
    this.wakeJob(job)
    this.publishChange('topic', job.topicId)
    return true
  }

  // Synchronous terminal claim + persistence. Because neither this method nor
  // saveFn contains an await, cancel can never interleave between claiming done
  // and saveTopic finishing. Returns true only when this runner won the commit.
  commitJobResult(job, saveFn) {
    if (!job || job.status !== 'running' || job.cancelled || this.disposed) return false
    const result = saveFn()
    return this.settleJob(job, 'done', { result: result ?? null })
  }

  cancelJobRecord(job) {
    if (!job || job.status !== 'running') return false
    job.cancelled = true
    const controller = job.controller
    this.settleJob(job, 'error', { error: 'cancelled' })
    try { controller?.abort(new Error('cancelled')) } catch { /* best effort */ }
    return true
  }

  onAssistantStream(agent, frame) {
    const jobId = this.agentJobs.get(agent?.id)
    if (!jobId) return
    const job = this.jobs.get(jobId)
    if (!job || job.status !== 'running') return
    if (frame.type === 'start') {
      job.text = ''
      job.statusKey = 'thinking'
    } else if (frame.type === 'chunk') {
      const chunk = frame.chunk
      if (chunk.type === 'text-delta') {
        if (job.text.length < MAX_JOB_TEXT) job.text += chunk.text || ''
        job.statusKey = 'writing'
      } else if (chunk.type === 'block-start' && chunk.blockType === 'tool-call') {
        job.statusKey = 'researching'
      } else if (chunk.type === 'tool-call-delta') {
        job.statusKey = 'researching'
      }
    }
    job.updatedAt = Date.now()
    this.wakeJob(job)
  }

  async runAgent(job, { topic, prompt, includeWrite = false, tools = true }) {
    if (job.cancelled || job.status !== 'running' || this.disposed || job.controller?.signal.aborted) {
      throw new Error('cancelled')
    }
    const controller = job.controller || new AbortController()
    const signal = controller.signal
    const selection = this.effectiveSelection(topic)
    if (!selection) throw new Error('No default DSH model is configured')
    const topicDir = this.store.topicDir(topic.id)
    const toolDefs = tools
      ? makeAgentTools({ ctx: this.ctx, store: this.store, topic, topicDir, includeWrite })
      : []
    let handle = null
    let onAbort = null
    let activeSignal = null
    try {
      handle = await createHiddenAgent({
        ctx: this.ctx,
        topic,
        topicDir,
        systemPrompt: LEARN_SYSTEM_PROMPT,
        tools: toolDefs,
        selection,
        signal,
      })
      this.agentJobs.set(handle.agent.id, job.id)
      job.agentId = handle.agent.id
      onAbort = () => {
        try { handle.agent.cancel({ kind: 'user' }) } catch { /* already idle */ }
      }
      signal.addEventListener('abort', onAbort, { once: true })
      activeSignal = signal

      // Re-check after async creation: a cancel arriving during createFromData must
      // never reach followup (the model must not be prompted after Stop).
      if (job.cancelled || job.status !== 'running' || signal.aborted || this.disposed) {
        try { handle.agent.cancel({ kind: 'user' }) } catch { /* best effort */ }
        throw new Error('cancelled')
      }

      // DSH's durable UserMessage requires a stable id and role. Passing a bare
      // `{ content, source }` object makes the model request lack `role: 'user'`
      // and every hidden-agent turn fails (or the message is rejected).
      handle.agent.followup({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: prompt }],
        source: { kind: 'user' },
      })
      await handle.agent.whenIdle()
      if (job.cancelled || signal.aborted || this.disposed) throw new Error('cancelled')
      const reason = lastTurnEnd(handle.agent)
      if (reason && reason.kind !== 'completed') {
        if (reason.kind === 'aborted' && (job.cancelled || signal.aborted)) throw new Error('cancelled')
        const detail = reason.kind === 'error' ? (reason.error?.message || reason.error?.code || 'model error') : reason.kind
        throw new Error('The learning agent ended with: ' + detail)
      }
      if (job.cancelled || signal.aborted) throw new Error('cancelled')
      const text = extractFinalAssistantText(handle.agent)
      return { text, sessionId: handle.agent.id, selection }
    } catch (error) {
      if (job.cancelled || signal.aborted || isCancelledError(error)) {
        const err = new Error('cancelled')
        err.code = 'cancelled'
        throw err
      }
      throw error
    } finally {
      if (activeSignal && onAbort) activeSignal.removeEventListener('abort', onAbort)
      if (handle) {
        this.agentJobs.delete(handle.agent.id)
        try { await handle.dispose() } catch { /* best effort */ }
      }
    }
  }

  effectiveSelection(topic) {
    const explicit = cleanModel(topic?.model)
    if (explicit) return explicit
    const current = this.ctx.get('agentDefaultModel')?.currentSelection?.()
    return cleanModel(current)
  }

  /* ------------------------------------------------------------------ */
  /* home, topic, settings                                               */
  /* ------------------------------------------------------------------ */

  async home() {
    const topics = this.store.listTopics()
    const summary = topics.map((topic) => {
      const qas = Array.isArray(topic.qas) ? topic.qas.slice().sort((a, b) => String(a.at || '').localeCompare(String(b.at || ''))) : []
      const retold = new Set(qas.filter((q) => q.retell && q.thread).map((q) => q.thread))
      const asked = qas.filter((q) => !retold.has(q.thread || ''))
      const last = asked[asked.length - 1]
      return {
        id: topic.id,
        title: topic.title || topic.id,
        scope: topic.scope || '',
        count: asked.length,
        last: last?.q || '',
        at: qas[qas.length - 1]?.at || topic.updatedAt || topic.createdAt || '',
        preparing: this.isPreparing(topic.id),
        prepError: topic.prepError || '',
      }
    })
    const models = []
    for (const topic of topics) {
      for (const qa of topic.qas || []) {
        (qa.blocks || []).forEach((block, index) => {
          if (block?.t === 'view' && block.kind === 'draw' && typeof block.svg === 'string' && block.kept) {
            models.push({
              topicId: topic.id,
              topicTitle: topic.title || topic.id,
              qaId: qa.id,
              thread: qa.thread || '',
              index,
              title: block.title || '',
              alt: block.alt || '',
              svg: block.svg,
              at: block.kept,
            })
          }
        })
      }
    }
    models.sort((a, b) => String(b.at).localeCompare(String(a.at)))
    const dueCount = this.countDue(topics)
    return {
      topics: summary,
      models,
      dueCount,
      pendingOpen: this.store.pendingOpen,
    }
  }

  countDue(topics = this.store.listTopics(), now = Date.now()) {
    let count = 0
    for (const topic of topics) {
      for (const item of Object.values(topic.reviewItems || {})) {
        if (item && item.active !== false && Number(item.dueAt) <= now) count++
      }
    }
    return count
  }

  getTopic({ topicId }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    topic.qas.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
    return { topic: this.decorateTopic(topic) }
  }

  createTopic({ q }) {
    const topic = this.store.createTopic(q)
    const defaults = this.store.loadSettings()
    topic.model = defaults.defaultModel ? { ...defaults.defaultModel } : null
    topic.permission = {
      mode: defaults.defaultPermission.mode,
      folders: [...defaults.defaultPermission.folders],
    }
    this.store.saveTopic(topic)
    this.startJob('prepare', topic.id, (job) => this.prepareTopicJob(job, topic, String(q).trim()))
    this.publishChange('home', topic.id)
    return { topicId: topic.id }
  }

  async prepareTopicJob(job, initialTopic, question) {
    // Settings can change while preparation is running; use the latest saved
    // model / permission selection for the actual runAgent call.
    const current = this.store.loadTopic(initialTopic.id) || initialTopic
    const prompt = buildTopicPrompt({ topic: current, question })
    let text = ''
    let error = ''
    try {
      const result = await this.runAgent(job, { topic: current, prompt, includeWrite: false })
      text = result.text
    } catch (e) {
      error = e?.message || String(e)
    }
    if (job.cancelled || job.status !== 'running' || this.disposed) {
      // Cancelled (by learner or unload): never write prepError:'cancelled' into user data.
      this.settleJob(job, 'error', { error: 'cancelled' })
      return {}
    }
    const out = text ? parseFirstObject(text) : null
    this.commitJobResult(job, () => {
      const topic = this.store.loadTopic(initialTopic.id)
      if (!topic) return {}
      if (out) {
        const title = cleanString(out.title, 40)
        if (title) topic.title = title
        const scope = cleanString(out.scope, 300)
        if (scope) topic.scope = scope
        const brief = cleanString(out.brief, 12000)
        if (brief) topic.brief = brief
        if (Array.isArray(out.starters)) {
          const starters = out.starters.map((x) => cleanString(x, 200)).filter(Boolean).slice(0, 4)
          if (starters.length) topic.starters = starters
        }
        if (Array.isArray(out.sources)) {
          topic.sources = out.sources.map((source) => {
            const url = cleanString(source?.url, 500)
            const localPath = cleanString(source?.path, 500)
            const note = cleanString(source?.note, 300)
            const item = {}
            if (/^https?:\/\//i.test(url)) item.url = url
            if (localPath && path.isAbsolute(localPath)) item.path = localPath
            if (note) item.note = note
            return item
          }).filter((x) => x.url || x.path).slice(0, 8)
        }
      }
      topic.preparing = false
      if (error) topic.prepError = error.slice(0, 400)
      else if (!out) topic.prepError = 'The topic preparation did not return valid JSON.'
      else topic.prepError = ''
      this.store.saveTopic(topic)
      return {}
    })
    return {}
  }

  deleteTopic({ topicId }) {
    for (const job of this.jobs.values()) {
      if (job.topicId === topicId && job.status === 'running') this.cancelJobRecord(job)
    }
    this.store.deleteTopic(topicId)
    this.publishChange('home', topicId)
    return { ok: true }
  }

  setTopicModel({ topicId, model }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    topic.model = cleanModel(model)
    this.store.saveTopic(topic)
    this.publishChange('topic', topicId)
    return { topic: this.decorateTopic(topic) }
  }

  setTopicPermission({ topicId, mode, folders }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    if (!['project', 'folders', 'computer'].includes(mode)) throw new Error('Invalid permission mode')
    const next = Array.isArray(folders) ? folders.map((f) => String(f || '').trim()).filter(Boolean).slice(0, 12) : []
    topic.permission = { mode, folders: mode === 'folders' ? next : [] }
    this.store.saveTopic(topic)
    this.publishChange('topic', topicId)
    return { topic: this.decorateTopic(topic) }
  }

  getSettings() {
    return this.store.loadSettings()
  }

  setSettings({ defaultModel = null, defaultPermission } = {}) {
    let model = null
    if (defaultModel != null) {
      model = cleanModel(defaultModel)
      if (!model) throw new Error('Invalid default model')
    }
    const mode = defaultPermission?.mode
    if (!['project', 'folders', 'computer'].includes(mode)) throw new Error('Invalid permission mode')
    const folders = Array.isArray(defaultPermission?.folders)
      ? defaultPermission.folders.map((f) => String(f || '').trim()).filter(Boolean).slice(0, 12)
      : []
    const saved = this.store.saveSettings({
      defaultModel: model,
      defaultPermission: { mode, folders: mode === 'folders' ? folders : [] },
    })
    this.publishChange('home')
    return saved
  }

  /* ------------------------------------------------------------------ */
  /* ask, self-test, job stream                                          */
  /* ------------------------------------------------------------------ */

  ask({ topicId, question, thread = '', anchor = null, retell = null, card = false }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    const q = cleanString(question, 8000)
    if (!q) throw new Error('Question is required')
    const cleanAn = cleanAnchor(anchor)
    const cleanRe = cleanRetell(retell)
    const threadStr = String(thread || '')
    const jobId = this.startJob('ask', topicId, async (job) => {
      const fresh = this.store.loadTopic(topicId)
      if (!fresh) throw new Error('Topic not found')
      const threadExisted = !!threadStr && fresh.qas.some((x) => (x.thread || '') === threadStr)
      const prompt = buildAskPrompt({ topic: fresh, question: q, thread: threadStr, anchor: cleanAn, retell: cleanRe, card: !!card })
      const { text, sessionId, selection } = await this.runAgent(job, { topic: fresh, prompt, includeWrite: true })
      if (job.cancelled || job.status !== 'running') throw new Error('cancelled')
      const parsed = parseAnswer(text)
      if (!parsed.blocks.length) {
        const first = inspectAnswer(text).dropped[0]
        throw new Error('The model returned no usable answer' + (first ? ': ' + first.reason : ''))
      }
      let out = null
      const committed = this.commitJobResult(job, () => {
        const saved = this.store.loadTopic(topicId)
        if (!saved) throw new Error('Topic not found')
        // A note (or the answer it quotes) can be deleted while the model is
        // running. Never resurrect a deleted note thread with a late answer.
        if (threadStr && threadExisted && !saved.qas.some((x) => (x.thread || '') === threadStr)) {
          throw new Error('cancelled')
        }
        if (cleanAn?.qa && !saved.qas.some((x) => x.id === cleanAn.qa)) throw new Error('cancelled')
        if (cleanRe?.qa && !saved.qas.some((x) => x.id === cleanRe.qa)) throw new Error('cancelled')
        const qa = {
          id: randomId('q'),
          at: nowIso(),
          q,
          blocks: parsed.blocks,
          model: selection,
          sessionId,
        }
        if (threadStr) {
          qa.thread = threadStr
          const onThread = saved.qas.filter((x) => (x.thread || '') === threadStr)
          // Only the first QA on a thread carries its anchor / retell tag, even if
          // follow-up asks also pass them for prompt context (keeps data model clean
          // and makes retries after failure/cancel write the missing tag).
          if (cleanAn && !onThread.some((x) => x.anchor)) qa.anchor = cleanAn
          if (cleanRe && !onThread.some((x) => x.retell)) qa.retell = cleanRe
        }
        saved.qas.push(qa)
        this.store.saveTopic(saved)
        out = { qaId: qa.id }
        return out
      })
      if (!committed) throw new Error('cancelled')
      return out || {}
    }, { thread: threadStr })
    return { jobId }
  }

  pollJob({ jobId }) {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error('Job not found')
    return publicJob(job)
  }

  cancelJob({ jobId }) {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error('Job not found')
    this.cancelJobRecord(job)
    this.publishChange('topic', job.topicId)
    return { ok: true }
  }

  // Incremental delta stream for one job. Emits:
  //  - { type: 'open', job }                 initial snapshot (also when job already settled)
  //  - { type: 'delta', delta, offset, reset, statusKey }   append delta (or replace text when reset)
  //  - { type: 'done'|'error', status, result, error, offset } terminal frame, then stream ends
  // Cancellation of the stream (dispose / abort / peer close) only unsubscribes; it
  // never cancels the underlying model job (use cancelJob for that).
  async *watchJob(input = {}, signal) {
    const jobId = String(input?.jobId ?? '')
    const job = this.jobs.get(jobId)
    if (!job) throw new Error('Job not found')

    let wake = null
    let aborted = !!signal?.aborted
    const notify = () => { if (wake) { const w = wake; wake = null; w() } }
    const onAbort = () => { aborted = true; notify() }
    const set = this.jobListeners.get(jobId) || new Set()
    set.add(notify)
    this.jobListeners.set(jobId, set)
    signal?.addEventListener('abort', onAbort, { once: true })

    let offset = 0
    let lastText = ''
    let lastStatusKey = ''
    try {
      const snapshot = publicJob(job)
      offset = snapshot.text.length
      lastText = snapshot.text
      lastStatusKey = snapshot.statusKey
      yield { type: 'open', job: snapshot }
      if (job.status !== 'running') {
        yield { type: job.status === 'done' ? 'done' : 'error', status: job.status, result: job.result, error: job.error, offset: job.text.length }
        return
      }

      while (!aborted && !this.disposed && !signal?.aborted) {
        if (job.text !== lastText || job.statusKey !== lastStatusKey) {
          const current = job.text
          const reset = current.length < offset || !current.startsWith(lastText)
          const delta = reset ? current : current.slice(offset)
          offset = current.length
          lastText = current
          lastStatusKey = job.statusKey
          if (delta || reset || job.statusKey) {
            yield { type: 'delta', delta, offset, reset, statusKey: lastStatusKey }
          }
        }
        if (job.status !== 'running') {
          yield { type: job.status === 'done' ? 'done' : 'error', status: job.status, result: job.result, error: job.error, offset: job.text.length }
          return
        }
        if (aborted || signal?.aborted) return
        await new Promise((resolve) => {
          let settled = false
          const finish = () => { if (!settled) { settled = true; resolve() } }
          const timer = setTimeout(finish, JOB_STREAM_COALESCE_MS)
          wake = () => { clearTimeout(timer); finish() }
          if (aborted || signal?.aborted) { clearTimeout(timer); wake = null; finish() }
        })
        wake = null
      }
    } finally {
      signal?.removeEventListener('abort', onAbort)
      const currentSet = this.jobListeners.get(jobId)
      if (currentSet) {
        currentSet.delete(notify)
        if (!currentSet.size && job.status !== 'running') this.jobListeners.delete(jobId)
      }
    }
  }

  updateQA({ topicId, qaId, patch }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    const qa = topic.qas.find((x) => x.id === qaId)
    if (!qa) throw new Error('Answer not found')
    if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
      if (Array.isArray(patch.marks)) qa.marks = cleanMarks(patch.marks)
      if (Array.isArray(patch.qmarks)) qa.qmarks = cleanMarks(patch.qmarks)
      if (typeof patch.color === 'string' || patch.color === null) {
        const color = cleanString(patch.color, 32)
        if (color) qa.color = color
        else delete qa.color
      }
      // Learners may only star/unstar existing draw blocks on retell pages; never
      // accept arbitrary SVG or text replacements from the patch payload.
      if (Array.isArray(patch.blocks) && Array.isArray(qa.blocks)) {
        qa.blocks = qa.blocks.map((block, index) => {
          if (!block || block.t !== 'view' || block.kind !== 'draw') return block
          const incoming = patch.blocks[index]
          const next = { ...block }
          if (incoming && typeof incoming === 'object' && incoming.kept) {
            next.kept = String(incoming.kept).slice(0, 40) || new Date().toISOString()
          } else {
            delete next.kept
          }
          return next
        })
      }
    }
    this.store.saveTopic(topic)
    this.publishChange('topic', topicId)
    return { qa }
  }

  deleteNote({ topicId, ids }) {
    const before = this.store.loadTopic(topicId)
    if (!before) throw new Error('Topic not found')
    const remove = new Set((Array.isArray(ids) ? ids : []).map(String))
    const affectedThreads = new Set(
      before.qas
        .filter((qa) => remove.has(qa.id) && typeof qa.thread === 'string' && qa.thread)
        .map((qa) => qa.thread),
    )
    if (affectedThreads.size) {
      for (const job of this.jobs.values()) {
        if (job.topicId === topicId && job.status === 'running' && job.type === 'ask' && affectedThreads.has(job.thread)) {
          this.cancelJobRecord(job)
        }
      }
    }
    const topic = this.store.deleteQas(topicId, ids)
    this.publishChange('topic', topicId)
    return { topic: this.decorateTopic(topic) }
  }

  listFiles({ topicId }) {
    if (!this.store.loadTopic(topicId)) throw new Error('Topic not found')
    return { files: this.store.listFiles(topicId) }
  }

  readFile({ topicId, name }) {
    if (!this.store.loadTopic(topicId)) throw new Error('Topic not found')
    return { file: this.store.readFile(topicId, name) }
  }

  generateSelfTest({ topicId, qaId }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    const qa = topic.qas.find((x) => x.id === qaId)
    if (!qa) throw new Error('Answer not found')
    const jobId = this.startJob('self-test', topicId, async (job) => {
      const fresh = this.store.loadTopic(topicId)
      if (!fresh) throw new Error('Topic not found')
      const target = fresh.qas.find((x) => x.id === qaId)
      if (!target) throw new Error('Answer not found')
      const { text } = await this.runAgent(job, {
        topic: fresh,
        prompt: buildSelfTestPrompt({ topic: fresh, qa: target }),
        includeWrite: false,
        tools: false,
      })
      if (job.cancelled || job.status !== 'running') throw new Error('cancelled')
      const obj = parseFirstObject(text)
      const questions = Array.isArray(obj?.questions) ? obj.questions : []
      const cleaned = []
      for (const raw of questions.slice(0, 4)) {
        if (!raw || typeof raw !== 'object') continue
        const kind = raw.kind === 'short' ? 'short' : raw.kind === 'choice' ? 'choice' : ''
        const prompt = cleanString(raw.prompt, 1200)
        const answer = cleanString(raw.answer, 1200)
        if (!kind || !prompt || !answer) continue
        const choices = kind === 'choice' && Array.isArray(raw.choices)
          ? raw.choices.map((c) => ({ id: cleanString(c?.id, 20), text: cleanString(c?.text, 500) })).filter((c) => c.id && c.text).slice(0, 4)
          : []
        if (kind === 'choice' && (choices.length < 2 || !choices.some((c) => c.id === answer))) continue
        cleaned.push({
          id: 'q' + (cleaned.length + 1),
          kind,
          prompt,
          ...(kind === 'choice' ? { choices } : {}),
          answer,
          explanation: cleanString(raw.explanation, 1200),
        })
      }
      if (cleaned.length < 2) throw new Error('The model did not return enough valid self-test questions')
      let out = null
      const committed = this.commitJobResult(job, () => {
        const fresh2 = this.store.loadTopic(topicId)
        if (!fresh2) throw new Error('Topic not found')
        const quiz = { id: randomId('z'), qaId, questions: cleaned, status: 'open', createdAt: nowIso() }
        fresh2.quizzes[quiz.id] = quiz
        this.store.saveTopic(fresh2)
        out = { quiz }
        return out
      })
      if (!committed) throw new Error('cancelled')
      return out || {}
    })
    return { jobId }
  }

  submitSelfTest({ topicId, quizId, answers }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    const quiz = topic.quizzes[quizId]
    if (!quiz) throw new Error('Self-test not found')
    const jobId = this.startJob('grade', topicId, async (job) => {
      const fresh = this.store.loadTopic(topicId)
      if (!fresh) throw new Error('Topic not found')
      const freshQuiz = fresh.quizzes[quizId]
      if (!freshQuiz) throw new Error('Self-test not found')
      const results = []
      const shortQuestions = []
      for (const q of freshQuiz.questions) {
        const learner = String(answers?.[q.id] ?? '')
        if (q.kind === 'choice') {
          const correct = learner === q.answer
          results.push({
            id: q.id,
            correct,
            feedback: q.explanation || '',
          })
        } else {
          shortQuestions.push({ q, learner })
        }
      }
      if (shortQuestions.length) {
        const gradeQuiz = { questions: shortQuestions.map(({ q }) => q) }
        const gradeAnswers = Object.fromEntries(shortQuestions.map(({ q, learner }) => [q.id, learner]))
        const { text } = await this.runAgent(job, {
          topic: fresh,
          prompt: buildGradePrompt({ quiz: gradeQuiz, answers: gradeAnswers }),
          includeWrite: false,
          tools: false,
        })
        if (job.cancelled || job.status !== 'running') throw new Error('cancelled')
        const obj = parseFirstObject(text)
        const graded = new Map((Array.isArray(obj?.results) ? obj.results : []).map((r) => [String(r?.id ?? ''), r]))
        // Do not silently grade short answers by string equality when the model
        // failed to return a usable grading object: fail the job so the learner
        // can retry instead of receiving a false wrong answer.
        for (const { q } of shortQuestions) {
          const r = graded.get(q.id)
          if (!r || typeof r.correct !== 'boolean') {
            throw new Error('The model did not return valid self-test grades')
          }
        }
        for (const { q, learner } of shortQuestions) {
          const r = graded.get(q.id)
          results.push({
            id: q.id,
            correct: r.correct,
            feedback: cleanString(r?.feedback, 800) || (q.explanation || ''),
          })
        }
      }
      let out = null
      const committed = this.commitJobResult(job, () => {
        const fresh2 = this.store.loadTopic(topicId)
        if (!fresh2) throw new Error('Topic not found')
        const freshQuiz2 = fresh2.quizzes[quizId]
        if (!freshQuiz2) throw new Error('Self-test not found')
        freshQuiz2.status = 'done'
        freshQuiz2.results = results
        freshQuiz2.answers = answers || {}
        freshQuiz2.gradedAt = nowIso()
        for (const q of freshQuiz2.questions) {
          const result = results.find((r) => r.id === q.id)
          if (!result?.correct) {
            const existing = Object.values(fresh2.reviewItems).find((it) => it && it.quizId === quizId && it.questionId === q.id)
            if (!existing) {
              const id = randomId('r')
              const now = Date.now()
              fresh2.reviewItems[id] = {
                id,
                topicId,
                kind: 'question',
                qaId: freshQuiz2.qaId,
                quizId,
                questionId: q.id,
                prompt: q.prompt,
                choices: q.choices || [],
                answer: q.answer,
                explanation: q.explanation || '',
                dueAt: now + DAY,
                interval: 1,
                ease: 2.3,
                fsrs: newReviewCard(now, now + DAY),
                active: true,
                createdAt: nowIso(),
                updatedAt: nowIso(),
              }
            }
          }
        }
        this.store.saveTopic(fresh2)
        out = { results, quiz: freshQuiz2 }
        return out
      })
      if (!committed) throw new Error('cancelled')
      return out || {}
    })
    return { jobId }
  }

  /* ------------------------------------------------------------------ */
  /* review (FSRS-6, 3-button UI)                                        */
  /* ------------------------------------------------------------------ */

  addToReview({ topicId, qaId }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    const qa = topic.qas.find((x) => x.id === qaId)
    if (!qa) throw new Error('Answer not found')
    const existing = Object.values(topic.reviewItems).find((it) => it && it.kind === 'answer' && it.qaId === qaId)
    if (existing) {
      if (existing.active === false) {
        existing.active = true
        existing.updatedAt = nowIso()
        this.store.saveTopic(topic)
        this.publishChange('topic', topicId)
        return { item: existing, created: false, reactivated: true }
      }
      return { item: existing, created: false }
    }
    const now = Date.now()
    const dueAt = now + DAY
    const item = {
      id: randomId('r'),
      topicId,
      kind: 'answer',
      qaId,
      prompt: qa.q,
      dueAt,
      interval: 1,
      ease: 2.3,
      fsrs: newReviewCard(now, dueAt),
      active: true,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }
    topic.reviewItems[item.id] = item
    this.store.saveTopic(topic)
    this.publishChange('topic', topicId)
    return { item, created: true }
  }

  setReviewActive({ itemId, active }) {
    if (typeof active !== 'boolean') throw new Error('Invalid active flag')
    for (const topic of this.store.listTopics()) {
      const item = topic.reviewItems?.[itemId]
      if (!item) continue
      item.active = active
      item.updatedAt = nowIso()
      this.store.saveTopic(topic)
      this.publishChange('home', topic.id)
      return { item, dueCount: this.countDue() }
    }
    throw new Error('Review item not found')
  }

  consumeOpen({ seq } = {}) {
    const consumed = this.store.consumeOpen(seq)
    if (consumed) this.publishChange('home')
    return { pendingOpen: consumed, current: this.store.pendingOpen }
  }

  listDue(input = {}) {
    const { limit = 5, paused = false } = input || {}
    const topics = this.store.listTopics()
    const pool = []
    const allActive = []
    const now = Date.now()
    let pausedCount = 0
    for (const topic of topics) {
      for (const item of Object.values(topic.reviewItems || {})) {
        if (!item) continue
        if (item.active === false) {
          pausedCount++
          if (paused) pool.push({ ...item, topicTitle: topic.title || topic.id })
          continue
        }
        if (Number(item.dueAt) <= now) {
          allActive.push(item)
          if (!paused) pool.push({ ...item, topicTitle: topic.title || topic.id })
        }
      }
    }
    pool.sort((a, b) => paused
      ? String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
      : Number(a.dueAt) - Number(b.dueAt))
    const max = Math.max(1, Math.min(50, Number(limit) || 5))
    const outItems = pool.slice(0, max)
    const qas = {}
    for (const item of outItems) {
      if (item.kind !== 'answer') continue
      const topic = topics.find((t) => t.id === item.topicId)
      const qa = topic?.qas.find((x) => x.id === item.qaId)
      if (qa) qas[item.qaId] = qa
    }
    return { items: outItems, qas, dueCount: allActive.length, pausedCount }
  }

  rateReview({ itemId, rating, expectedDueAt }) {
    if (!['again', 'hard', 'good'].includes(rating)) throw new Error('Invalid review rating')
    for (const topic of this.store.listTopics()) {
      const item = topic.reviewItems?.[itemId]
      if (!item) continue
      if (item.active === false) throw new Error('Review item is not active')
      // Optional idempotency guard: if the caller acted on an older dueAt snapshot,
      // this item was already rated; do not advance FSRS a second time.
      if (expectedDueAt != null && Number.isFinite(Number(expectedDueAt)) && Number(item.dueAt) !== Number(expectedDueAt)) {
        return { item, dueCount: this.countDue(), alreadyRated: true }
      }
      const now = Date.now()
      const updated = applyFsrsRating(item, rating, now)
      updated.ease = item.ease
      topic.reviewItems[itemId] = updated
      this.store.saveTopic(topic)
      this.publishChange('home', topic.id)
      return { item: updated, dueCount: this.countDue() }
    }
    throw new Error('Review item not found')
  }
}
