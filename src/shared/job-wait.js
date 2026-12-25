// Client-side job waiting shared by the browser bundle and Node tests.
// watchJob is preferred; polling is the compatibility / recovery fallback.

export const JOB_WAIT_TIMEOUT = 15 * 60 * 1000
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function unwrap(response) {
  if (response === undefined || response === null) throw new Error('The learning service returned no response')
  if (response.ok === false) throw new Error(response.error?.message || 'The learning service refused the request')
  return response.value
}

const TIMEOUT = Symbol('job-wait-timeout')

export async function waitForJob(api, jobId, onTick, options = {}) {
  const timeoutMs = options.timeoutMs ?? JOB_WAIT_TIMEOUT
  const pollIntervalMs = options.pollIntervalMs ?? 380
  const maxPollFailures = options.maxPollFailures ?? 5
  let timer = null
  let expired = false
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => { expired = true; resolve(TIMEOUT) }, Math.max(0, timeoutMs))
  })
  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = null } }
  const timedOut = async () => {
    try { await api().cancelJob({ jobId }) } catch { /* job may already be gone */ }
    const err = new Error('Timed out waiting for the model')
    err.code = 'timeout'
    return err
  }
  const race = async (promise) => {
    const value = await Promise.race([promise, timeoutPromise])
    if (value === TIMEOUT || expired) throw await timedOut()
    return value
  }
  const terminal = (status, result, error) => {
    if (status === 'done') return result
    const err = new Error(error || 'cancelled')
    err.code = error || 'error'
    throw err
  }
  let text = ''
  let statusKey = 'thinking'
  let outcome = null
  let handle = null
  try {
    if (typeof api()?.watchJob === 'function') {
      try {
        handle = api().watchJob({ jobId })
        const iterator = typeof handle?.[Symbol.asyncIterator] === 'function' ? handle[Symbol.asyncIterator]() : handle
        for (;;) {
          const step = await race(iterator.next())
          if (step.done) break
          const frame = step.value
          if (!frame || typeof frame !== 'object') continue
          if (frame.type === 'open' && frame.job) {
            text = frame.job.text || ''
            statusKey = frame.job.statusKey || statusKey
            if (onTick) onTick(frame.job)
            if (frame.job.status !== 'running') {
              outcome = { status: frame.job.status, result: frame.job.result, error: frame.job.error }
              break
            }
          } else if (frame.type === 'delta') {
            if (frame.reset) text = frame.delta || ''
            else text = (text || '') + (frame.delta || '')
            statusKey = frame.statusKey || statusKey
            if (onTick) onTick({ id: jobId, status: 'running', text, statusKey, result: null, error: null })
          } else if (frame.type === 'done') {
            outcome = { status: 'done', result: frame.result, error: null }
            break
          } else if (frame.type === 'error') {
            outcome = { status: 'error', result: null, error: frame.error }
            break
          }
        }
      } catch (e) {
        if (e && e.code === 'timeout') throw e
        // Stream failure (carrier lost / host without stream support): polling
        // below resolves the job's real state instead of guessing from the error.
      } finally {
        try { handle?.dispose?.() } catch { /* ignore */ }
        handle = null
      }
    }
    if (outcome) return terminal(outcome.status, outcome.result, outcome.error)
    let failures = 0
    for (;;) {
      let job
      try {
        job = unwrap(await race(api().pollJob({ jobId })))
        failures = 0
      } catch (e) {
        if (e && e.code === 'timeout') throw e
        failures++
        if (failures >= maxPollFailures) {
          try { await api().cancelJob({ jobId }) } catch { /* best effort */ }
          throw e
        }
        await race(sleep(pollIntervalMs))
        continue
      }
      text = job.text || text
      statusKey = job.statusKey || statusKey
      if (onTick) onTick(job)
      if (job.status !== 'running') return terminal(job.status, job.result, job.error)
      await race(sleep(pollIntervalMs))
    }
  } finally {
    clearTimer()
  }
}
