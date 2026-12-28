/**
 * Shared backend policy for durable task identity and context occupancy.
 *
 * Policy (2026-12-19): a worker at or above 65% context is not proposed for new
 * work and cannot be bound to a new task by reuse_worker or direct send. Work already
 * bound to a task may finish, including supplements/corrections/close on that
 * same task. Occupancy is advisory when unreadable, never treated as 0.
 *
 * Task identity is the single system-assigned `q<n>` id (2026-12-30 redesign).
 * A brief's `TASK:` line is free prose only; it never defines or matches a task id.
 */
import { readMissions } from './blackpig-missions.mjs'
import { questionItemOf } from './blackpig-task-list.mjs'

export const TASK_OCCUPANCY_MAX_PCT = 65

export function normalizeTaskSlug(raw) {
  if (typeof raw !== 'string') return ''
  return raw
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
    .slice(0, 64)
}

/** A task can be bound to a question only by the single `q<n>` id they share. */
export function questionTaskMatches(sessionId, questionId, task) {
  if (!sessionId || !questionId || !task) return false
  const q = String(questionId).trim().toLowerCase()
  const t = String(task).trim().toLowerCase()
  if (q === '' || q !== t) return false
  return questionItemOf(sessionId, q) !== undefined
}

export function occupancyDecision(occupancy) {
  if (!occupancy || occupancy.skip === true || typeof occupancy.percent !== 'number') {
    return { state: 'unknown', percent: null, eligible: true, reason: 'occupancy-unknown' }
  }
  const percent = occupancy.percent
  const eligible = percent < TASK_OCCUPANCY_MAX_PCT
  return {
    state: eligible ? 'below' : 'high',
    percent,
    eligible,
    reason: eligible ? 'occupancy-below-65' : 'occupancy-at-or-above-65',
  }
}

export function isTaskBoundToChild(callerSessionId, task, childId) {
  const q = String(task ?? '').trim().toLowerCase()
  if (callerSessionId === '' || q === '' || childId === '') return false
  const ledger = readMissions(callerSessionId)
  if (ledger.readable !== true) return false
  return ledger.items.some((item) => String(item.task ?? '').toLowerCase() === q && item.childId === childId)
}

/** True when a durable missions row exists but belongs to a different task. */
export function childHasDifferentTask(callerSessionId, task, childId) {
  const q = String(task ?? '').trim().toLowerCase()
  if (callerSessionId === '' || q === '' || childId === '') return false
  const ledger = readMissions(callerSessionId)
  if (ledger.readable !== true) return false
  return ledger.items.some((item) => item.childId === childId && String(item.task ?? '').toLowerCase() !== q)
}

export function rejectionMessage({ code, action, worker, pct }) {
  const suffix = typeof pct === 'number' ? ` (ctx ${pct}%)` : ''
  return `${code}: worker ${String(worker).slice(0, 8)}${suffix} is at or above ${TASK_OCCUPANCY_MAX_PCT}% and cannot ${action}. It may finish work already bound to its task; use blackpig_start_task for a new worker.`
}
