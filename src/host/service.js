import path from 'node:path'
import { VibeStore, nowIso, randomId } from './store.js'
import { buildAskPrompt, buildGradePrompt, buildSelfTestPrompt, buildTopicPrompt, pageQAs } from './prompt.js'
import { LEARN_SYSTEM_PROMPT } from './prompt.js'
import {
  createHiddenAgent,
  extractFinalAssistantText,
  lastTurnEnd,
  makeAgentTools,
} from './agents.js'
import { parseAnswer, parseFirstObject, answerText, inspectAnswer } from '../shared/parse.js'
import { REMOTE_NAMESPACE } from './remote.js'

const DAY = 24 * 60 * 60 * 1000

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
  }

  dispose() {
    this.disposed = true
    for (const job of this.jobs.values()) {
      try { job.cancel?.() } catch { /* best effort */ }
      if (job.status === 'running') {
        job.status = 'error'
        job.error = 'cancelled'
      }
    }
  }

  effectiveSelection(topic) {
    const explicit = cleanModel(topic?.model)
    if (explicit) return explicit
    const current = this.ctx.get('agentDefaultModel')?.currentSelection?.()
    return cleanModel(current)
  }

  startJob(type, topicId, runner) {
    const id = randomId('j')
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
    }
    this.jobs.set(id, job)
    Promise.resolve()
      .then(() => runner(job))
      .then((result) => {
        if (job.status !== 'running') return
        job.status = 'done'
        job.result = result ?? null
        job.updatedAt = Date.now()
      })
      .catch((error) => {
        if (job.status !== 'running') return
        job.status = 'error'
        job.error = job.cancelled ? 'cancelled' : (error?.message || String(error))
        job.updatedAt = Date.now()
      })
    return id
  }

  onAssistantStream(agent, frame) {
    const jobId = this.agentJobs.get(agent.id)
    if (!jobId) return
    const job = this.jobs.get(jobId)
    if (!job || job.status !== 'running') return
    if (frame.type === 'start') {
      job.text = ''
      job.statusKey = 'thinking'
    } else if (frame.type === 'chunk') {
      const chunk = frame.chunk
      if (chunk.type === 'text-delta') {
        job.text += chunk.text || ''
        job.statusKey = 'writing'
      } else if (chunk.type === 'block-start' && chunk.blockType === 'tool-call') {
        job.statusKey = 'researching'
      } else if (chunk.type === 'tool-call-delta') {
        job.statusKey = 'researching'
      }
    }
    job.updatedAt = Date.now()
  }

  async runAgent(job, { topic, prompt, includeWrite = false, tools = true }) {
    const selection = this.effectiveSelection(topic)
    if (!selection) throw new Error('No default DSH model is configured')
    const topicDir = this.store.topicDir(topic.id)
    const toolDefs = tools
      ? makeAgentTools({ ctx: this.ctx, store: this.store, topic, topicDir, includeWrite })
      : []
    const handle = await createHiddenAgent({
      ctx: this.ctx,
      topic,
      topicDir,
      systemPrompt: LEARN_SYSTEM_PROMPT,
      tools: toolDefs,
      selection,
    })
    this.agentJobs.set(handle.agent.id, job.id)
    job.agentId = handle.agent.id
    job.cancel = () => {
      job.cancelled = true
      try { handle.agent.cancel({ kind: 'user' }) } catch { /* already idle */ }
    }
    try {
      handle.agent.followup({
        content: [{ type: 'text', text: prompt }],
        source: { kind: 'user' },
      })
      await handle.agent.whenIdle()
      const reason = lastTurnEnd(handle.agent)
      if (reason && reason.kind !== 'completed') {
        if (reason.kind === 'aborted' && job.cancelled) throw new Error('cancelled')
        const detail = reason.kind === 'error' ? (reason.error?.message || reason.error?.code || 'model error') : reason.kind
        throw new Error('The learning agent ended with: ' + detail)
      }
      const text = extractFinalAssistantText(handle.agent)
      return { text, sessionId: handle.agent.id, selection }
    } finally {
      this.agentJobs.delete(handle.agent.id)
      try { await handle.dispose() } catch { /* best effort */ }
    }
  }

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
        preparing: !!topic.preparing,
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
    return { topic }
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
    return { topicId: topic.id }
  }

  async prepareTopicJob(job, initialTopic, question) {
    const prompt = buildTopicPrompt({ topic: initialTopic, question })
    let text = ''
    let error = ''
    try {
      const result = await this.runAgent(job, { topic: initialTopic, prompt, includeWrite: false })
      text = result.text
    } catch (e) {
      error = e?.message || String(e)
    }
    const topic = this.store.loadTopic(initialTopic.id)
    if (!topic) return {}
    const out = text ? parseFirstObject(text) : null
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
    this.store.saveTopic(topic)
    return {}
  }

  deleteTopic({ topicId }) {
    for (const job of this.jobs.values()) {
      if (job.topicId === topicId && job.status === 'running') job.cancel?.()
    }
    this.store.deleteTopic(topicId)
    return { ok: true }
  }

  setTopicModel({ topicId, model }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    topic.model = cleanModel(model)
    this.store.saveTopic(topic)
    return { topic }
  }

  setTopicPermission({ topicId, mode, folders }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    if (!['project', 'folders', 'computer'].includes(mode)) throw new Error('Invalid permission mode')
    const next = Array.isArray(folders) ? folders.map((f) => String(f || '').trim()).filter(Boolean).slice(0, 12) : []
    topic.permission = { mode, folders: mode === 'folders' ? next : [] }
    this.store.saveTopic(topic)
    return { topic }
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
    return this.store.saveSettings({
      defaultModel: model,
      defaultPermission: { mode, folders: mode === 'folders' ? folders : [] },
    })
  }

  ask({ topicId, question, thread = '', anchor = null, retell = null, card = false }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    const q = cleanString(question, 8000)
    if (!q) throw new Error('Question is required')
    const jobId = this.startJob('ask', topicId, async (job) => {
      const fresh = this.store.loadTopic(topicId)
      if (!fresh) throw new Error('Topic not found')
      const prompt = buildAskPrompt({ topic: fresh, question: q, thread: String(thread || ''), anchor, retell, card: !!card })
      const { text, sessionId, selection } = await this.runAgent(job, { topic: fresh, prompt, includeWrite: true })
      const parsed = parseAnswer(text)
      if (!parsed.blocks.length) {
        const first = inspectAnswer(text).dropped[0]
        throw new Error('The model returned no usable answer' + (first ? ': ' + first.reason : ''))
      }
      const saved = this.store.loadTopic(topicId)
      if (!saved) throw new Error('Topic not found')
      const qa = {
        id: randomId('q'),
        at: nowIso(),
        q,
        blocks: parsed.blocks,
        model: selection,
        sessionId,
      }
      if (thread) qa.thread = String(thread)
      if (anchor) qa.anchor = anchor
      if (retell) qa.retell = retell
      saved.qas.push(qa)
      this.store.saveTopic(saved)
      return { qaId: qa.id }
    })
    return { jobId }
  }

  pollJob({ jobId }) {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error('Job not found')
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

  cancelJob({ jobId }) {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error('Job not found')
    job.cancelled = true
    job.cancel?.()
    return { ok: true }
  }

  updateQA({ topicId, qaId, patch }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    const qa = topic.qas.find((x) => x.id === qaId)
    if (!qa) throw new Error('Answer not found')
    if (patch && typeof patch === 'object') {
      if (Array.isArray(patch.marks)) qa.marks = patch.marks
      if (Array.isArray(patch.qmarks)) qa.qmarks = patch.qmarks
      if (typeof patch.color === 'string' || patch.color === null) {
        if (patch.color) qa.color = patch.color
        else delete qa.color
      }
      if (Array.isArray(patch.blocks)) qa.blocks = patch.blocks
    }
    this.store.saveTopic(topic)
    return { qa }
  }

  deleteNote({ topicId, ids }) {
    const topic = this.store.deleteQas(topicId, ids)
    return { topic }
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
        if (kind === 'choice' && (!choices.length || !choices.some((c) => c.id === answer))) continue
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
      const fresh2 = this.store.loadTopic(topicId)
      if (!fresh2) throw new Error('Topic not found')
      const quiz = { id: randomId('z'), qaId, questions: cleaned, status: 'open', createdAt: nowIso() }
      fresh2.quizzes[quiz.id] = quiz
      this.store.saveTopic(fresh2)
      return { quiz }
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
            feedback: correct ? (q.explanation || 'Correct.') : 'The correct choice is different. ' + (q.explanation || ''),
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
        const obj = parseFirstObject(text)
        const graded = new Map((Array.isArray(obj?.results) ? obj.results : []).map((r) => [String(r?.id ?? ''), r]))
        for (const { q, learner } of shortQuestions) {
          const r = graded.get(q.id)
          const correct = r ? r.correct === true : learner.trim().toLowerCase() === q.answer.trim().toLowerCase()
          results.push({
            id: q.id,
            correct,
            feedback: cleanString(r?.feedback, 800) || (correct ? (q.explanation || 'Correct.') : 'Compare your answer with: ' + q.answer),
          })
        }
      }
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
              dueAt: Date.now() + DAY,
              interval: 1,
              ease: 2.3,
              active: true,
              createdAt: nowIso(),
              updatedAt: nowIso(),
            }
          }
        }
      }
      this.store.saveTopic(fresh2)
      return { results, quiz: freshQuiz2 }
    })
    return { jobId }
  }

  addToReview({ topicId, qaId }) {
    const topic = this.store.loadTopic(topicId)
    if (!topic) throw new Error('Topic not found')
    const qa = topic.qas.find((x) => x.id === qaId)
    if (!qa) throw new Error('Answer not found')
    const existing = Object.values(topic.reviewItems).find((it) => it && it.kind === 'answer' && it.qaId === qaId)
    if (existing) return { item: existing, created: false }
    const item = {
      id: randomId('r'),
      topicId,
      kind: 'answer',
      qaId,
      prompt: qa.q,
      dueAt: Date.now() + DAY,
      interval: 1,
      ease: 2.3,
      active: true,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }
    topic.reviewItems[item.id] = item
    this.store.saveTopic(topic)
    return { item, created: true }
  }

  listDue({ limit = 5 }) {
    const topics = this.store.listTopics()
    const items = []
    const qas = {}
    const now = Date.now()
    for (const topic of topics) {
      for (const item of Object.values(topic.reviewItems || {})) {
        if (!item || item.active === false || Number(item.dueAt) > now) continue
        items.push({ ...item, topicTitle: topic.title || topic.id })
        if (item.kind === 'answer') {
          const qa = topic.qas.find((x) => x.id === item.qaId)
          if (qa) qas[item.qaId] = qa
        }
      }
    }
    items.sort((a, b) => Number(a.dueAt) - Number(b.dueAt))
    const max = Math.max(1, Math.min(20, Number(limit) || 5))
    return { items: items.slice(0, max), qas, dueCount: items.length }
  }

  rateReview({ itemId, rating }) {
    if (!['again', 'hard', 'good'].includes(rating)) throw new Error('Invalid review rating')
    for (const topic of this.store.listTopics()) {
      const item = topic.reviewItems?.[itemId]
      if (!item) continue
      let interval = Math.max(1, Number(item.interval) || 1)
      let ease = Math.max(1.3, Number(item.ease) || 2.3)
      if (rating === 'again') {
        interval = 1
        ease = Math.max(1.3, ease - 0.2)
      } else if (rating === 'hard') {
        interval = Math.max(1, Math.round(interval * 1.5))
        ease = Math.max(1.3, ease - 0.05)
      } else {
        interval = Math.min(60, Math.max(3, Math.round(interval * ease)))
        ease = Math.min(3, ease + 0.05)
      }
      item.interval = interval
      item.ease = ease
      item.dueAt = Date.now() + interval * DAY
      item.lastRating = rating
      item.lastReviewedAt = nowIso()
      item.updatedAt = nowIso()
      this.store.saveTopic(topic)
      return { item, dueCount: this.countDue() }
    }
    throw new Error('Review item not found')
  }
}
