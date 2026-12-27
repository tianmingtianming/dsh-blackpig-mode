/**
 * Shared backend policy for durable task identity and context occupancy.
 *
 * Policy (2026-12-19): a worker at or above 65% context is not proposed for new
 * work and cannot be bound to a new task by reuseId or direct send. Work already
 * bound to a task may finish, including supplements/corrections/close on that
 * same task. Occupancy is advisory when unreadable, never treated as 0.
 *
 * CLOSE is structured only (2026-12-20): the sole trigger is the boolean tool
 * argument `close: true` (see `parseCloseDirective(args)` in
 * blackpig-missions.mjs). Nothing in this module reads prose to decide that a
 * call is a close: a `task: <slug> CLOSE` line inside a brief or message is
 * prose like any other, and no longer parses as a durable task id either.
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

export function taskSlugFromText(text) {
  if (typeof text !== 'string' || text.trim() === '') return ''
  // No `<slug> CLOSE` alternative here: CLOSE is never read out of prose, and a
  // line that carries it is not a durable task id either.
  const direct = text.match(/(?:^|\n)[ \t]*task[ \t]*:[ \t]*([a-z][a-z0-9._-]{0,63})[ \t]*(?:\r?\n|$)/)
  if (direct) return normalizeTaskSlug(direct[1])
  const taskLine = text.match(/(?:^|\n)[ \t]*TASK[ \t]*:[ \t]*([^\n]+)/)
  if (!taskLine) return ''
  return normalizeTaskSlug(taskLine[1])
}

/** Stable explicit task is the `task` argument / lowercase `task:` line, not a natural-language TASK brief. */
export function explicitTaskSlug(rawTask, message) {
  if (typeof rawTask === 'string' && rawTask.trim() !== '') return normalizeTaskSlug(rawTask)
  if (typeof message === 'string') {
    const direct = message.match(/(?:^|\n)[ \t]*task[ \t]*:[ \t]*([a-z0-9._-]{1,64})[ \t]*(?:\r?\n|$)/)
    if (direct) return normalizeTaskSlug(direct[1])
  }
  return ''
}

/** Natural-language TASK: brief identity. Used only for same-task followups; never to create a new binding. */
export function briefTaskSlug(message) {
  if (typeof message !== 'string') return ''
  const line = message.match(/(?:^|\n)[ \t]*TASK[ \t]*:[ \t]*([a-z0-9._-]{1,64})/)
  return line ? normalizeTaskSlug(line[1]) : ''
}

/** A question can be explicitly bound to a task only by its registered `task` field. */
export function questionTaskMatches(sessionId, questionId, task) {
  const slug = normalizeTaskSlug(task)
  if (!sessionId || !questionId || !slug) return false
  const item = questionItemOf(sessionId, questionId)
  return String(item?.task ?? '') === slug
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
  const slug = normalizeTaskSlug(task)
  if (callerSessionId === '' || slug === '' || childId === '') return false
  const ledger = readMissions(callerSessionId)
  if (ledger.readable !== true) return false
  return ledger.items.some((item) => item.task === slug && item.childId === childId)
}

/** True when a durable missions row exists but belongs to a different task. */
export function childHasDifferentTask(callerSessionId, task, childId) {
  const slug = normalizeTaskSlug(task)
  if (callerSessionId === '' || slug === '' || childId === '') return false
  const ledger = readMissions(callerSessionId)
  if (ledger.readable !== true) return false
  return ledger.items.some((item) => item.childId === childId && item.task !== slug)
}

export function rejectionMessage({ code, action, worker, pct }) {
  const suffix = typeof pct === 'number' ? ` (ctx ${pct}%)` : ''
  return `${code}: worker ${String(worker).slice(0, 8)}${suffix} is at or above ${TASK_OCCUPANCY_MAX_PCT}% and cannot ${action}. It may finish work already bound to its task; use blackpig_start_task for a new worker.`
}
