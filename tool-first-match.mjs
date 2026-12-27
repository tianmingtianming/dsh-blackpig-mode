/**
 * tool-first-match — pure, dependency-free selection + grant logic for
 * tool-first delegation in dsh-blackpig-mode.
 *
 * PROPOSED NEW FILE. Not installed, not deployed. No ctx / fs / host services.
 *
 * The brain first asks blackpig_query({match}) for the numbered tools a job
 * needs. This module resolves those against one structured roster snapshot and
 * returns EVERY minimal fully-covering mode. When NO single selectable mode
 * covers the whole request it falls back to the closest mode: the one covering
 * the most requested tools (ties: fewer total tools, then stable short code),
 * and reports exactly which requested tools are still missing. Zero coverage
 * of every requested item is still refused as `no-mode-covers`.
 */
'use strict'

import { createHash } from 'node:crypto'

const UNKNOWN = '— [unknown]'
const DEFAULT_GRANT_TTL_MS = 15 * 60 * 1000

function norm(v) {
  return typeof v === 'string' ? v.trim().toLowerCase() : ''
}
function uniq(list) {
  const seen = new Set()
  const out = []
  for (const v of list) {
    if (!seen.has(v)) { seen.add(v); out.push(v) }
  }
  return out
}

/**
 * Parse one index value. Integers, numeric strings and the roster's `sNN`
 * skill labels all resolve to the same positive integer (`"s01"` -> 1).
 */
function parseIndex(raw) {
  const value = typeof raw === 'string' ? raw.trim().replace(/^s/i, '') : raw
  return Number(value)
}

/** Canonical indices: integers only, sorted, deduplicated. */
function canonicalIndices(list) {
  const out = []
  for (const raw of Array.isArray(list) ? list : []) {
    const idx = parseIndex(raw)
    if (Number.isInteger(idx) && idx > 0) out.push(idx)
  }
  return [...new Set(out)].sort((a, b) => a - b)
}

/** Canonical names: trimmed lowercase, sorted, deduplicated. */
function canonicalNames(list) {
  const out = []
  for (const raw of Array.isArray(list) ? list : []) {
    const n = norm(raw)
    if (n !== '') out.push(n)
  }
  return [...new Set(out)].sort()
}

/**
 * Canonical, order-independent representation of a need for grant binding.
 * Key order is fixed (tools then skills, indices then names), indices are
 * sorted numeric (so 1 and "s01" are equal), names are lowercased, empty
 * entries are dropped, and `task` is ignored here (grant.task binds the task).
 */
export function canonicalNeed(need) {
  const src = need && typeof need === 'object' ? need : {}
  const canon = {}
  for (const key of ['tools', 'skills']) {
    const part = src[key] && typeof src[key] === 'object' ? src[key] : {}
    const indices = canonicalIndices(part.indices)
    const names = canonicalNames(part.names)
    if (indices.length > 0 || names.length > 0) canon[key] = { indices, names }
  }
  return JSON.stringify(canon)
}

/** Build index->name maps from a STRUCTURED snapshot (never from rendered text). */
function indexMap(rows, isSkill) {
  const map = new Map()
  if (!Array.isArray(rows)) return map
  rows.forEach((row, pos) => {
    if (!row || typeof row !== 'object') return
    const name = norm(row.name)
    if (name === '') return
    const raw = row.index
    const idx = parseIndex(raw)
    map.set(Number.isInteger(idx) && idx > 0 ? idx : pos + 1, name)
  })
  return map
}

/**
 * Resolve need to canonical names. Accepts numeric indices AND literal names
 * (a worker reports a missing tool by name; the brain re-matches with toolNames).
 */
function resolveNeed(need, index) {
  const names = []
  const unknown = []
  const unknownNames = []
  const byName = new Map()
  for (const [idx, name] of index) {
    if (!byName.has(name)) byName.set(name, idx)
  }
  for (const raw of Array.isArray(need?.indices) ? need.indices : []) {
    const idx = parseIndex(raw)
    if (Number.isInteger(idx) && idx > 0 && index.has(idx)) names.push(index.get(idx))
    else unknown.push(String(raw))
  }
  for (const raw of Array.isArray(need?.names) ? need.names : []) {
    const n = norm(raw)
    if (n !== '' && byName.has(n)) names.push(n)
    else unknownNames.push(String(raw))
  }
  return { names: uniq(names), unknown: uniq(unknown), unknownNames: uniq(unknownNames) }
}

/** Stable fingerprint of the exact structured snapshot used for a match. */
export function rosterFingerprint(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return ''
  const canonical = {
    toolIndex: (snapshot.toolIndex || []).map((r) => `${r && r.index}:${norm(r && r.name)}`),
    skillIndex: (snapshot.skillIndex || []).map((r) => `${r && r.index}:${norm(r && r.name)}`),
    modes: (snapshot.modes || []).map((m) => ({
      short: String(m && m.short),
      tools: (m && m.tools ? m.tools : []).map(norm).sort(),
      skills: (m && m.skills ? m.skills : []).map((s) => `${norm(s && s.name)}:${s && s.modelInvocable === true ? '1' : '0'}`).sort(),
      hasSkillTool: !!(m && m.hasSkillTool),
      selectable: !!(m && m.selectable),
    })),
  }
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex').slice(0, 16)
}

/**
 * matchModes(snapshot, need)
 *   snapshot: { toolIndex:[{index,name}], skillIndex:[{index,name}],
 *     modes:[{short, tools:string[], skills:[{name,modelInvocable}],
 *             hasSkillTool:boolean, selectable:boolean, reason?:string}] }
 *   need: { tools:{indices?:number[], names?:string[]},
 *           skills?:{indices?:number[], names?:string[]} }
 * Returns structured result; never throws.
 */
export function matchModes(snapshot, need) {
  const fp = rosterFingerprint(snapshot)
  if (!snapshot || typeof snapshot !== 'object' || !need || typeof need !== 'object') {
    return { ok: false, reason: 'empty-input', fingerprint: fp }
  }
  const toolIndex = indexMap(snapshot.toolIndex, false)
  const skillIndex = indexMap(snapshot.skillIndex, true)
  const tools = resolveNeed(need.tools, toolIndex)
  const skills = resolveNeed(need.skills, skillIndex)

  if (tools.names.length === 0 && skills.names.length === 0 &&
      tools.unknown.length === 0 && skills.unknown.length === 0 &&
      tools.unknownNames.length === 0 && skills.unknownNames.length === 0) {
    return {
      ok: false, reason: 'no-tool-or-skill-selected', fingerprint: fp,
      nextAction: 'call blackpig_query with no arguments or {} to get the current tool/skill index, then resend `match` with the tools/skills you need',
    }
  }
  if (tools.unknown.length > 0 || skills.unknown.length > 0 ||
      tools.unknownNames.length > 0 || skills.unknownNames.length > 0) {
    return {
      ok: false, reason: 'unknown-index', fingerprint: fp,
      unknownToolIndices: tools.unknown, unknownSkillIndices: skills.unknown,
      unknownToolNames: tools.unknownNames, unknownSkillNames: skills.unknownNames,
      nextAction: 'call blackpig_query with no arguments to get the current numbered index, then resend valid indices or exact names',
    }
  }

  const candidates = []
  const rejected = []
  const partial = []
  for (const mode of snapshot.modes || []) {
    if (!mode || typeof mode !== 'object') continue
    const short = String(mode.short || '')
    if (mode.selectable !== true) { rejected.push({ short, reason: mode.reason || 'not-selectable' }); continue }
    const have = new Set((mode.tools || []).map(norm).filter((n) => n !== '' && n !== UNKNOWN))
    if (have.size === 0) { rejected.push({ short, reason: 'unknown-tool-surface' }); continue }

    const coveredTools = tools.names.filter((n) => have.has(n)).length
    const missingTools = tools.names.filter((n) => !have.has(n))
    const missingSkills = []
    let coveredSkills = 0
    for (const want of skills.names) {
      const entry = (mode.skills || []).find((s) => norm(s && s.name) === want)
      const loadable = entry && entry.modelInvocable === true && mode.hasSkillTool === true
      if (loadable) coveredSkills += 1
      else missingSkills.push(want)
    }
    const wanted = new Set(tools.names)
    const extraTools = [...have].filter((n) => !wanted.has(n))
    if (missingTools.length === 0 && missingSkills.length === 0) {
      candidates.push({ short, toolCount: have.size })
    } else {
      rejected.push({ short, reason: 'missing', missingTools, missingSkills })
      partial.push({
        short, toolCount: have.size,
        coveredTools, coveredSkills,
        missingTools, missingSkills, extraTools,
      })
    }
  }

  if (candidates.length === 0) {
    // No single mode covers the whole request. Pick the closest selectable
    // mode by highest tool coverage; ties prefer fewer total tools, then the
    // stable short code. If even one requested item is covered nowhere, keep
    // the explicit `no-mode-covers` refusal.
    const ranked = partial.slice().sort((a, b) =>
      (b.coveredTools - a.coveredTools)
      || (b.coveredSkills - a.coveredSkills)
      || (a.toolCount - b.toolCount)
      || (a.short < b.short ? -1 : a.short > b.short ? 1 : 0))
    const best = ranked[0]
    const anyCovered = tools.names.length > 0
      ? !!best && best.coveredTools > 0
      : skills.names.length > 0 && !!best && best.coveredSkills > 0
    if (!anyCovered) {
      return {
        ok: false, reason: 'no-mode-covers', fingerprint: fp,
        neededTools: tools.names, neededSkills: skills.names, rejected,
        nextAction: 'no selectable mode covers any requested item: these tools are not in the same mode; split the task or dispatch them one tool per mode, drop non-essential tools, or ask the user for a mode that covers the missing items',
      }
    }
    return {
      ok: true, fingerprint: fp, neededTools: tools.names, neededSkills: skills.names,
      minToolCount: best.toolCount,
      matched: [{ short: best.short, toolCount: best.toolCount }],
      tied: false,
      closest: true,
      coveredTools: best.coveredTools, coveredSkills: best.coveredSkills,
      requestedToolCount: tools.names.length, requestedSkillCount: skills.names.length,
      missingTools: best.missingTools, missingSkills: best.missingSkills,
      extraTools: best.extraTools,
    }
  }
  const min = Math.min(...candidates.map((c) => c.toolCount))
  const matched = candidates.filter((c) => c.toolCount === min).map((c) => ({ short: c.short, toolCount: c.toolCount }))
  return {
    ok: true, fingerprint: fp, neededTools: tools.names, neededSkills: skills.names,
    minToolCount: min, matched, tied: matched.length > 1,
  }
}

/** Create a dispatch grant bound to session + task + need + roster snapshot. */
export function createGrant({ sessionId, task, need, fingerprint, matched, now = Date.now(), ttlMs = DEFAULT_GRANT_TTL_MS, bootId = '' }) {
  if (!sessionId || !task || !fingerprint || !Array.isArray(matched) || matched.length === 0) return null
  return {
    sessionId, task,
    need: canonicalNeed(need),
    fingerprint, matched: matched.slice(),
    issuedAt: now, ttlMs, bootId,
  }
}

/**
 * verifyGrant — every rejection is explicit; no silent fall-through, no default.
 * When `bootId` differs (host restart) the grant is invalid.
 */
export function verifyGrant(grant, { sessionId, task, need, fingerprint, preset, bootId = '', now = Date.now() }) {
  if (!grant) return { ok: false, reason: 'match-required', nextAction: 'call blackpig_query({match:{tools:{indices:[...]},task:"<slug>"}}) first, then dispatch with matchFingerprint' }
  if (grant.sessionId !== sessionId) return { ok: false, reason: 'match-session-mismatch' }
  if (grant.task !== task) return { ok: false, reason: 'match-task-mismatch', nextAction: 're-match for this task' }
  if (grant.need !== canonicalNeed(need)) return { ok: false, reason: 'match-need-changed', nextAction: 're-match with the current tool indices' }
  if (grant.bootId !== bootId) return { ok: false, reason: 'match-expired-restart', nextAction: 're-match after restart' }
  if (now - grant.issuedAt > grant.ttlMs) return { ok: false, reason: 'match-expired', nextAction: 're-match against the current roster' }
  if (grant.fingerprint !== fingerprint) return { ok: false, reason: 'match-roster-changed', nextAction: 're-match against the current roster' }
  if (!grant.matched.includes(preset)) return { ok: false, reason: 'match-preset-not-minimal', nextAction: 'pick one of the mode-xxxxxxxx codes returned by the match' }
  return { ok: true }
}
