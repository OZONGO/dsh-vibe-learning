#!/usr/bin/env node
// Preview or clean legacy hidden-tutor session logs written by v0.2.0 / v0.2.1
// (and by fallback mode on hosts without createFromData). Dry-run by default.
//
// Usage:
//   node scripts/clean-legacy-sessions.mjs                      # preview only, deletes nothing
//   node scripts/clean-legacy-sessions.mjs --apply              # delete matching legacy logs (close DSH first!)
//   node scripts/clean-legacy-sessions.mjs --dsh-home <dir>     # override DSH_HOME for inspection/tests

import path from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { cleanLegacyLearningSessions } from '../src/host/session-logs.js'

function argValue(flag) {
  const i = process.argv.indexOf(flag)
  if (i !== -1 && process.argv[i + 1]) return path.resolve(process.argv[i + 1])
  const prefix = flag + '='
  const inline = process.argv.find((a) => a.startsWith(prefix))
  return inline ? path.resolve(inline.slice(prefix.length)) : null
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  process.stdout.write([
    'Usage: node scripts/clean-legacy-sessions.mjs [--apply] [--dsh-home <dir>]',
    '',
    'Default is dry-run (prints what would be deleted, modifies nothing).',
    'Only sessions with origin="subagent", no parentSession, and cwd equal to',
    '<DSH_HOME>/data/vibe-learning/topics/<topicId> are matched.',
    'Close DeepSeek Harness before running with --apply.',
    '',
  ].join('\n'))
  process.exit(0)
}

const explicitHome = argValue('--dsh-home')
const dshHome = explicitHome || (process.env.DSH_HOME ? path.resolve(process.env.DSH_HOME) : resolveDshHome())
const sessionsRoot = path.join(dshHome, 'sessions')
const topicsRoot = path.join(dshHome, 'data', 'vibe-learning', 'topics')
const apply = process.argv.includes('--apply')

const summary = await cleanLegacyLearningSessions({ sessionsRoot, topicsRoot, apply })
const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(2) + ' MB'

process.stdout.write(`DSH_HOME: ${dshHome}\n`)
process.stdout.write(`Scanned session directories: ${summary.scanned}\n`)
process.stdout.write(`Matched Vibe Learning hidden-tutor sessions: ${summary.matchedCount} (${mb(summary.matchedBytes)})\n`)

if (!apply) {
  process.stdout.write('Mode: DRY RUN — nothing was deleted.\n')
  if (summary.matchedCount) {
    process.stdout.write('To delete these legacy logs permanently: close DeepSeek Harness completely, then run with --apply.\n')
  }
} else {
  process.stdout.write(`Deleted sessions: ${summary.deletedSessions}; freed ${mb(summary.freedBytes)}\n`)
  if (summary.errors.length) {
    for (const e of summary.errors) process.stderr.write(`Skipped ${e.path}: ${e.error}\n`)
    process.stdout.write('Some files were skipped (likely still locked by a running DSH process). Close DSH and retry.\n')
    process.exitCode = 1
  }
}
