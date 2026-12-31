/**
 * blackpig-capabilities — 模型能力卡（纯本地账本）。
 *
 * 只做一件事：把「同一个模型身份（provider+model+effort）× 本次派活预算档」在
 * 最近 30 天内的**可核对事实**记下来，并在 blackpig_start_task 回执里附一行
 * `[cap]` 摘要。不设主观成功率、不接外部榜单、不注册查询工具、不进 runtime-context。
 *
 * 存储：`~/.dsh/blackpig-capabilities.json`（单文件跨会话；原子写 temp+rename；
 * 损坏同一律当空账本重建，绝不阻塞派活/结算）。只存计数/采样/聚合，不存 brief/
 * 报告原文。30 天滚动聚合，最多 64 个模型身份键，90 天后样本过期。
 *
 * 本模块是纯叶子（node:fs/os/path，无 Cordis/host 依赖），导出的函数可离线单测；
 * 所有读写都 try/catch，调用方不需要为它加 try（加了也无害）。
 *
 * 唯一键 = (childId, roundId || taskId)：同一轮重复结算只覆盖、不翻倍。
 */

import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** 账本文件名（位于 ~/.dsh 下）。 */
export const CAPABILITIES_FILE = 'blackpig-capabilities.json'
export const CAPABILITIES_VERSION = 1
/** 聚合窗口：30 天。 */
export const CAPABILITIES_WINDOW_DAYS = 30
/** 样本保留上限：90 天后过期删除。 */
export const CAPABILITIES_TTL_DAYS = 90
/** 最多保留 64 个模型身份键（provider/model/effort）。 */
export const CAPABILITIES_MAX_MODEL_KEYS = 64
/** 单文件样本硬上限（防异常增长）。 */
export const CAPABILITIES_MAX_SAMPLES = 4096
/** 进程内活跃派活记录上限。 */
export const CAPABILITIES_MAX_ACTIVE = 512
/** 单会话 [cap] 去重集合上限 / 会话数上限。 */
const CAPABILITIES_MAX_SESSIONS = 256

const DAY_MS = 24 * 60 * 60 * 1000

/** 预算档（按派活 token_limit 分）。 */
export const CAPABILITY_BUCKETS = Object.freeze(['small', 'mid', 'large'])

/** worker 结算状态 → 能力账本 outcome。 */
export const OUTCOME_BY_STATUS = Object.freeze({
  reported: 'delivered',
  'empty-report': 'empty-report',
  timeout: 'timeout',
  failed: 'failed',
  'read-error': 'read-error',
})

/** 五个 outcome 的固定顺序（渲染/自检都按它来）。 */
export const CAPABILITY_OUTCOMES = Object.freeze(['delivered', 'empty-report', 'timeout', 'failed', 'read-error'])

/** 结算状态映射为 outcome；未知返回 ''。 */
export function outcomeOfStatus(status) {
  if (typeof status !== 'string') return ''
  if (OUTCOME_BY_STATUS[status] !== undefined) return OUTCOME_BY_STATUS[status]
  if (CAPABILITY_OUTCOMES.includes(status)) return status
  return ''
}

/** 预算档：small <80000、mid 80000–160000、large >160000；非法额度返回 ''。 */
export function bucketOfTokenLimit(limit) {
  if (!Number.isInteger(limit) || limit <= 0) return ''
  if (limit < 80000) return 'small'
  if (limit <= 160000) return 'mid'
  return 'large'
}

/** 模型身份键（展示用字符串；不持久化成主键以外的结构）。 */
export function identityKeyOf({ provider, model, effort } = {}) {
  const p = typeof provider === 'string' ? provider : ''
  const m = typeof model === 'string' ? model : ''
  const e = typeof effort === 'string' ? effort : ''
  if (p === '' || m === '') return ''
  return p + '\u0000' + m + '\u0000' + e
}

/** 账本路径：`~/.dsh/blackpig-capabilities.json`（与 missions 同口径，用 homedir）。 */
export function capabilityFilePath() {
  try {
    return join(homedir(), '.dsh', CAPABILITIES_FILE)
  } catch {
    return ''
  }
}

/** 进程内活跃派活记录：`records: Map<key, record>` + `current: Map<childId, key>`。 */
const ACTIVE_KEY = Symbol.for('dsh-blackpig-mode:capabilities:active:v1')
function activeState() {
  const bag = globalThis
  let state = bag[ACTIVE_KEY]
  if (state === null || typeof state !== 'object' || !(state.records instanceof Map) || !(state.current instanceof Map)) {
    state = { records: new Map(), current: new Map() }
    bag[ACTIVE_KEY] = state
  }
  return state
}

/** 每个协调者会话已经附过 [cap] 的模型身份集合（进程内；会话结束清掉）。 */
const SEEN_KEY = Symbol.for('dsh-blackpig-mode:capabilities:seen:v1')
function seenState() {
  const bag = globalThis
  let state = bag[SEEN_KEY]
  if (state === null || typeof state !== 'object' || !(state.sessions instanceof Map)) {
    state = { sessions: new Map() }
    bag[SEEN_KEY] = state
  }
  return state
}

function currentRecordOf(childId) {
  if (typeof childId !== 'string' || childId === '') return undefined
  try {
    const state = activeState()
    const key = state.current.get(childId)
    if (typeof key !== 'string') return undefined
    return state.records.get(key)
  } catch {
    return undefined
  }
}

/** 清掉一个协调者会话的 [cap] 去重集合（agent/disposed 时调用）。 */
export function cleanupCapabilitySession(sessionId) {
  try {
    if (typeof sessionId !== 'string' || sessionId === '') return false
    return seenState().sessions.delete(sessionId)
  } catch {
    return false
  }
}

/** 清掉某个 child 的活跃派活记录（测试/收尾用；正常派活不调用）。 */
export function clearCapabilityDispatch(childId) {
  try {
    if (typeof childId !== 'string' || childId === '') return false
    const state = activeState()
    const key = state.current.get(childId)
    if (typeof key !== 'string') return false
    state.current.delete(childId)
    return state.records.delete(key)
  } catch {
    return false
  }
}

/**
 * 派活成功时记下身份与起步预算档（进程内；结算时才写账本）。
 * 同一 child 的新一轮会建立新 key，旧轮记录保留供迟到结算覆盖/升级。
 */
export function noteCapabilityDispatch({
  sessionId, childId, taskId, roundId, provider, model, effort, tokenLimit, dispatchedAt, deadlineMs,
} = {}) {
  try {
    const child = typeof childId === 'string' ? childId.trim() : ''
    if (child === '') return null
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') return null
    const bucket = bucketOfTokenLimit(tokenLimit)
    if (bucket === '') return null
    const round = typeof roundId === 'string' ? roundId : ''
    const task = typeof taskId === 'string' ? taskId : ''
    const key = child + '|' + (round !== '' ? round : task)
    const now = Date.now()
    const record = {
      key,
      childId: child,
      sessionId: typeof sessionId === 'string' ? sessionId : '',
      taskId: task,
      roundId: round,
      provider,
      model,
      effort: typeof effort === 'string' ? effort : '',
      bucket,
      budgetLimit: tokenLimit,
      deadlineMs: Number.isFinite(deadlineMs) && deadlineMs > 0 ? deadlineMs : 0,
      dispatchedAt: Number.isFinite(dispatchedAt) ? dispatchedAt : now,
      softStop: 0,
      budgetAdds: 0,
      speedOutputTokens: 0,
      speedMs: 0,
      lastStepAt: 0,
      updatedAt: now,
    }
    const state = activeState()
    state.records.delete(key)
    state.records.set(key, record)
    state.current.set(child, key)
    while (state.records.size > CAPABILITIES_MAX_ACTIVE) {
      const oldest = state.records.keys().next().value
      if (oldest === undefined) break
      state.records.delete(oldest)
    }
    return record
  } catch {
    return null
  }
}

/** 续派（send_to_subagent）改档/换模型后同步身份；不重置本轮计数。 */
export function noteCapabilityIdentityUpdate({ childId, provider, model, effort } = {}) {
  try {
    const record = currentRecordOf(childId)
    if (record === undefined) return false
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') return false
    record.provider = provider
    record.model = model
    record.effort = typeof effort === 'string' ? effort : ''
    record.updatedAt = Date.now()
    return true
  } catch {
    return false
  }
}

/** 100% 软停（budget enforceStop）发生时累加本轮 softstop 次数。 */
export function noteCapabilitySoftStop(childId) {
  try {
    const record = currentRecordOf(childId)
    if (record === undefined) return false
    record.softStop += 1
    record.updatedAt = Date.now()
    return true
  } catch {
    return false
  }
}

/** 成功的 budget_add 一次：累加本轮 budgetAdds。 */
export function noteCapabilityBudgetAdd(childId) {
  try {
    const record = currentRecordOf(childId)
    if (record === undefined) return false
    record.budgetAdds += 1
    record.updatedAt = Date.now()
    return true
  } catch {
    return false
  }
}

/** agent/pre-step 时刻（模型生成耗时的起点；近似含排队/TTFT）。 */
export function noteCapabilityStepStart(childId, at) {
  try {
    const record = currentRecordOf(childId)
    if (record === undefined) return false
    record.lastStepAt = Number.isFinite(at) ? at : Date.now()
    return true
  } catch {
    return false
  }
}

/**
 * 一次 assistant/message 到达时累加输出 token 与耗时（pre-step → message 到达）。
 * 耗时不可得（无 pre-step / 超 10 分钟 / 输出 0）时不计，不编造 TTFT。
 */
export function noteCapabilityModelOutput(childId, outputTokens, at) {
  try {
    const record = currentRecordOf(childId)
    if (record === undefined) return false
    const start = record.lastStepAt
    record.lastStepAt = 0
    const now = Number.isFinite(at) ? at : Date.now()
    const delta = now - start
    if (!Number.isFinite(outputTokens) || outputTokens <= 0) return false
    if (!Number.isFinite(start) || start <= 0 || delta <= 0 || delta > 10 * 60 * 1000) return false
    record.speedOutputTokens += outputTokens
    record.speedMs += delta
    record.updatedAt = now
    return true
  } catch {
    return false
  }
}

/** 报告格式标注 → `over-limit | incomplete | ok | none`。 */
export function reportFormatKindOf(annotation) {
  if (typeof annotation !== 'string' || annotation === '') return 'none'
  if (annotation.startsWith('report format: over-limit')) return 'over-limit'
  if (annotation.includes('incomplete')) return 'incomplete'
  if (annotation.startsWith('report format: ok')) return 'ok'
  return 'none'
}

// ── 账本读写（全部 try/catch；坏文件按空账本重建） ─────────────────────────────

function normalizeSample(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const provider = typeof raw.provider === 'string' ? raw.provider : ''
  const model = typeof raw.model === 'string' ? raw.model : ''
  if (provider === '' || model === '') return null
  if (typeof raw.key !== 'string' || raw.key === '') return null
  const outcome = typeof raw.outcome === 'string' && CAPABILITY_OUTCOMES.includes(raw.outcome) ? raw.outcome : ''
  if (outcome === '') return null
  if (!Number.isFinite(raw.at)) return null
  const num = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)
  // 旧样本缺 steps/calls/tokens.effective 时保留 null（渲染时省略对应项，不编造 0）。
  const maybeNum = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null)
  const tokens = raw.tokens !== null && typeof raw.tokens === 'object' ? raw.tokens : {}
  const speed = raw.speed !== null && typeof raw.speed === 'object' ? raw.speed : {}
  return {
    key: raw.key,
    at: raw.at,
    dispatchedAt: num(raw.dispatchedAt),
    provider,
    model,
    effort: typeof raw.effort === 'string' ? raw.effort : '',
    bucket: CAPABILITY_BUCKETS.includes(raw.bucket) ? raw.bucket : '',
    budgetLimit: num(raw.budgetLimit),
    // 旧账本样本没有 deadlineMs / elapsed：按 0 兼容，不报错、不丢样本。
    deadlineMs: num(raw.deadlineMs),
    elapsed: num(raw.elapsed),
    outcome,
    reportFormat: typeof raw.reportFormat === 'string' ? raw.reportFormat : 'none',
    softStop: num(raw.softStop),
    budgetAdds: num(raw.budgetAdds),
    steps: maybeNum(raw.steps),
    toolCalls: maybeNum(raw.toolCalls),
    modelCalls: maybeNum(raw.modelCalls),
    tokens: {
      input: num(tokens.input),
      cacheRead: num(tokens.cacheRead),
      cacheWrite: num(tokens.cacheWrite),
      output: num(tokens.output),
      effective: maybeNum(tokens.effective),
    },
    usageMissing: raw.usageMissing === true,
    speed: {
      outputTokens: num(speed.outputTokens),
      ms: num(speed.ms),
      tokPerSec: typeof speed.tokPerSec === 'number' && Number.isFinite(speed.tokPerSec) && speed.tokPerSec > 0
        ? speed.tokPerSec
        : null,
    },
  }
}

/** 读账本；缺文件/坏 JSON/形状不对都返回空账本（绝不抛）。 */
export function readCapabilityLedger(file) {
  const path = typeof file === 'string' && file !== '' ? file : capabilityFilePath()
  const empty = { version: CAPABILITIES_VERSION, samples: [] }
  if (path === '') return empty
  try {
    const text = readFileSync(path, 'utf8')
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.samples)) return empty
    const samples = []
    for (const raw of parsed.samples) {
      const sample = normalizeSample(raw)
      if (sample !== null) samples.push(sample)
    }
    return { version: CAPABILITIES_VERSION, samples }
  } catch {
    return empty
  }
}

function identityKeyOfSample(sample) {
  return sample.provider + '\u0000' + sample.model + '\u0000' + sample.effort
}

/** 滚动清理：90 天过期、最多 64 个模型身份键、样本硬上限。就地改并返回。 */
export function pruneCapabilityLedger(ledger, now = Date.now()) {
  const at = Number.isFinite(now) ? now : Date.now()
  const ttlCutoff = at - CAPABILITIES_TTL_DAYS * DAY_MS
  let samples = (Array.isArray(ledger?.samples) ? ledger.samples : []).filter(
    (sample) => Number.isFinite(sample?.at) && sample.at >= ttlCutoff,
  )
  const newestByKey = new Map()
  for (const sample of samples) {
    const identity = identityKeyOfSample(sample)
    const prev = newestByKey.get(identity)
    if (prev === undefined || sample.at > prev) newestByKey.set(identity, sample.at)
  }
  if (newestByKey.size > CAPABILITIES_MAX_MODEL_KEYS) {
    const kept = new Set([...newestByKey.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, CAPABILITIES_MAX_MODEL_KEYS)
      .map(([identity]) => identity))
    samples = samples.filter((sample) => kept.has(identityKeyOfSample(sample)))
  }
  if (samples.length > CAPABILITIES_MAX_SAMPLES) {
    samples = [...samples].sort((a, b) => b.at - a.at).slice(0, CAPABILITIES_MAX_SAMPLES)
  }
  ledger.samples = samples
  ledger.version = CAPABILITIES_VERSION
  return ledger
}

/** 原子写：同目录 temp + rename；目录自动建。失败抛给调用方（调用方会 catch）。 */
export function writeCapabilityLedger(ledger, file) {
  const path = typeof file === 'string' && file !== '' ? file : capabilityFilePath()
  if (path === '') return false
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`
  try {
    writeFileSync(temp, JSON.stringify({ version: CAPABILITIES_VERSION, samples: ledger.samples }), 'utf8')
    renameSync(temp, path)
    return true
  } catch (error) {
    try { unlinkSync(temp) } catch { /* ignore */ }
    throw error
  }
}

/**
 * 结算一个 worker：按唯一键 (childId, roundId||taskId) 覆盖写；找不到派活身份时不写。
 * 全程 try/catch；任何失败返回 `{ ok:false }`，绝不影响调用方结算。
 */
export function settleCapability({
  childId, roundId, taskId, outcome, reportFormat, at, stats, file, warn,
} = {}) {
  try {
    const child = typeof childId === 'string' ? childId.trim() : ''
    if (child === '') return { ok: false, reason: 'no-child' }
    const resolvedOutcome = outcomeOfStatus(outcome)
    if (resolvedOutcome === '') return { ok: false, reason: 'bad-outcome' }
    const state = activeState()
    const round = typeof roundId === 'string' ? roundId : ''
    const task = typeof taskId === 'string' ? taskId : ''
    let record
    const wantedKey = child + '|' + (round !== '' ? round : task)
    record = state.records.get(wantedKey)
    if (record === undefined) {
      const currentKey = state.current.get(child)
      if (typeof currentKey === 'string') {
        const candidate = state.records.get(currentKey)
        if (candidate !== undefined && (round === ''
          ? true
          : (candidate.roundId === '' || candidate.roundId === round))) record = candidate
      }
    }
    if (record === undefined) return { ok: false, reason: 'no-dispatch' }
    const now = Number.isFinite(at) ? at : Date.now()
    const safe = stats !== null && typeof stats === 'object' ? stats : {}
    const rawTokens = safe.tokens !== null && typeof safe.tokens === 'object' ? safe.tokens : {}
    const num = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)
    const speedMs = num(record.speedMs)
    const speedOutput = num(record.speedOutputTokens)
    const speed = speedMs > 0 && speedOutput > 0
      ? { outputTokens: speedOutput, ms: speedMs, tokPerSec: Math.round((speedOutput / (speedMs / 1000)) * 10) / 10 }
      : { outputTokens: speedOutput, ms: speedMs, tokPerSec: null }
    const dispatched = Number.isFinite(record.dispatchedAt) && record.dispatchedAt > 0 ? record.dispatchedAt : 0
    const elapsed = dispatched > 0 && now >= dispatched ? now - dispatched : 0
    const sample = {
      key: record.key,
      at: now,
      dispatchedAt: record.dispatchedAt,
      deadlineMs: num(record.deadlineMs),
      elapsed,
      provider: record.provider,
      model: record.model,
      effort: record.effort,
      bucket: record.bucket,
      budgetLimit: num(safe.budgetLimit) > 0 ? safe.budgetLimit : record.budgetLimit,
      outcome: resolvedOutcome,
      reportFormat: reportFormatKindOf(reportFormat),
      softStop: record.softStop,
      budgetAdds: record.budgetAdds,
      steps: num(safe.steps),
      toolCalls: num(safe.toolCalls),
      modelCalls: num(safe.modelCalls),
      tokens: {
        input: num(rawTokens.input),
        cacheRead: num(rawTokens.cacheRead),
        cacheWrite: num(rawTokens.cacheWrite),
        output: num(rawTokens.output),
        effective: num(rawTokens.effective),
      },
      usageMissing: safe.usageMissing === true,
      speed,
    }
    const ledger = pruneCapabilityLedger(readCapabilityLedger(file), now)
    const index = ledger.samples.findIndex((entry) => entry.key === sample.key)
    if (index >= 0) ledger.samples[index] = sample
    else ledger.samples.push(sample)
    pruneCapabilityLedger(ledger, now)
    writeCapabilityLedger(ledger, file)
    return { ok: true, key: sample.key, sample }
  } catch (error) {
    try { if (typeof warn === 'function') warn('[cap] ledger write failed: ' + (error instanceof Error ? error.message : String(error))) } catch { /* ignore */ }
    return { ok: false, reason: 'write-failed' }
  }
}

// ── 聚合与渲染 ────────────────────────────────────────────────────────────────

/** 中位数；空数组返回 null。 */
export function medianOf(values) {
  const list = Array.isArray(values) ? values.filter((value) => typeof value === 'number' && Number.isFinite(value)) : []
  if (list.length === 0) return null
  const sorted = [...list].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function callsOf(sample) {
  const tool = Number.isFinite(sample?.toolCalls) ? sample.toolCalls : null
  const model = Number.isFinite(sample?.modelCalls) ? sample.modelCalls : null
  if (tool === null && model === null) return null
  return (tool ?? 0) + (model ?? 0)
}

/**
 * 聚合一个 (identity, bucket) 组：只看 30 天内样本；steps/calls/tok 为
 * 「该组已交付样本」的绝对中位数（不与他模型横比）；eff/step = 已交付样本
 * sum(effective)/sum(steps)；burn = 已交付样本 sum(effective)/sum(budgetLimit)。
 * 旧样本缺字段 → 对应中位数为 null（渲染时省略）。
 */
export function capabilitySummaryOf(ledger, { provider, model, effort, bucket, priceScore, now = Date.now() } = {}) {
  try {
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') return null
    if (!CAPABILITY_BUCKETS.includes(bucket)) return null
    const at = Number.isFinite(now) ? now : Date.now()
    const windowStart = at - CAPABILITIES_WINDOW_DAYS * DAY_MS
    const effortKey = typeof effort === 'string' ? effort : ''
    const samples = (Array.isArray(ledger?.samples) ? ledger.samples : [])
      .filter((sample) => Number.isFinite(sample?.at) && sample.at >= windowStart)
    const group = samples.filter((sample) => sample.provider === provider
      && sample.model === model
      && (sample.effort ?? '') === effortKey
      && sample.bucket === bucket)
    if (group.length === 0) return null
    const counts = { 'delivered': 0, 'empty-report': 0, timeout: 0, failed: 0, 'read-error': 0 }
    for (const sample of group) {
      if (counts[sample.outcome] !== undefined) counts[sample.outcome] += 1
    }
    const n = group.length
    const groupDelivered = group.filter((sample) => sample.outcome === 'delivered')
    const stepsMedian = medianOf(groupDelivered.map((sample) => sample.steps))
    const callsMedian = medianOf(groupDelivered.map(callsOf))
    const tokMedian = medianOf(groupDelivered.map((sample) => sample.tokens?.effective))
    const price = priceScoreValueOf(priceScore)
    let effSum = 0
    let stepSum = 0
    let limitSum = 0
    for (const sample of groupDelivered) {
      effSum += Number.isFinite(sample.tokens?.effective) ? sample.tokens.effective : 0
      stepSum += Number.isFinite(sample.steps) ? sample.steps : 0
      limitSum += Number.isFinite(sample.budgetLimit) ? sample.budgetLimit : 0
    }
    let speedOutput = 0
    let speedMs = 0
    for (const sample of groupDelivered) {
      speedOutput += Number.isFinite(sample.speed?.outputTokens) ? sample.speed.outputTokens : 0
      speedMs += Number.isFinite(sample.speed?.ms) ? sample.speed.ms : 0
    }
    // 耗时：按 sample.at - sample.dispatchedAt 现算（失败样本也算，耗时是执行事实）；
    // 旧账本样本缺 deadlineMs 时常照算耗时，只是无法判定是否触线（deadlineMs=0 不计数）。
    const elapsedValues = []
    let deadlineHits = 0
    for (const sample of group) {
      const dispatchedAt = Number.isFinite(sample.dispatchedAt) && sample.dispatchedAt > 0 ? sample.dispatchedAt : 0
      let elapsedMs = null
      if (dispatchedAt > 0 && Number.isFinite(sample.at) && sample.at >= dispatchedAt) {
        elapsedMs = sample.at - dispatchedAt
      } else if (Number.isFinite(sample.elapsed) && sample.elapsed > 0) {
        elapsedMs = sample.elapsed
      }
      if (elapsedMs !== null) elapsedValues.push(elapsedMs)
      const deadlineMs = Number.isFinite(sample.deadlineMs) && sample.deadlineMs > 0 ? sample.deadlineMs : 0
      if (deadlineMs > 0 && elapsedMs !== null && elapsedMs >= deadlineMs) deadlineHits += 1
    }
    return {
      provider,
      model,
      effort: effortKey,
      bucket,
      n,
      counts,
      deliveredPct: Math.round((counts.delivered / n) * 100),
      softStop: group.reduce((sum, sample) => sum + (Number.isFinite(sample.softStop) ? sample.softStop : 0), 0),
      budgetAdds: group.reduce((sum, sample) => sum + (Number.isFinite(sample.budgetAdds) ? sample.budgetAdds : 0), 0),
      stepsMedian,
      callsMedian,
      tokMedian,
      priceScore: price,
      cost: costOf(tokMedian, price),
      effPerStep: stepSum > 0 ? effSum / stepSum : null,
      burn: limitSum > 0 ? effSum / limitSum : null,
      speed: speedMs > 0 && speedOutput > 0
        ? Math.round((speedOutput / (speedMs / 1000)) * 10) / 10
        : null,
      elapsedMedianMs: medianOf(elapsedValues),
      deadlineHits,
      usageMissing: groupDelivered.reduce((sum, sample) => sum + (sample.usageMissing === true ? 1 : 0), 0),
    }
  } catch {
    return null
  }
}

const isCount = (value) => typeof value === 'number' && Number.isInteger(value) && value >= 0

/** priceScore：用户填的 0–100 相对价格分（0=免费/无成本，100 最贵）；留空/非法 = 未知（null）。 */
function priceScoreValueOf(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : null
}

/** cost = (已交付样本 tok 有效中位数 / 1000) × priceScore，四舍五入整数；两者缺一不显示。 */
function costOf(tokMedian, priceScore) {
  if (typeof tokMedian !== 'number' || !Number.isFinite(tokMedian) || tokMedian < 0) return null
  if (typeof priceScore !== 'number' || !Number.isInteger(priceScore) || priceScore < 0 || priceScore > 100) return null
  return Math.round((tokMedian / 1000) * priceScore)
}

/** tok 绝对数渲染：<1000 显示整数；≥1000 用 k，保留一位小数（.0 省略）。 */
function formatTok(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return ''
  const rounded = Math.round(value)
  if (rounded < 1000) return String(rounded)
  const k = Math.round(rounded / 100) / 10
  return (Number.isInteger(k) ? String(k) : k.toFixed(1)) + 'k'
}

/**
 * 渲染前的严格自检 + 渲染：outcome 分项之和 == n、百分比/中位数合法、字段齐全。
 * 不满足返回 `{ ok:false, error }`，调用方不显示并写一条 warn。
 */
export function renderCapabilityLine(summary) {
  try {
    if (summary === null || typeof summary !== 'object') return { ok: false, error: 'summary missing' }
    const { provider, model, effort, bucket, n, counts, deliveredPct, softStop, budgetAdds } = summary
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') {
      return { ok: false, error: 'identity missing' }
    }
    if (typeof effort !== 'string') return { ok: false, error: 'effort missing' }
    if (!CAPABILITY_BUCKETS.includes(bucket)) return { ok: false, error: 'bucket invalid' }
    // n≥1 就显示（n<1 才隐藏）；卡片/行上自带 n= 让大脑自己判样本量。
    if (!isCount(n) || n < 1) return { ok: false, error: 'n<1' }
    if (counts === null || typeof counts !== 'object') return { ok: false, error: 'counts missing' }
    let countSum = 0
    for (const outcome of CAPABILITY_OUTCOMES) {
      if (!isCount(counts[outcome])) return { ok: false, error: 'outcome count invalid: ' + outcome }
      countSum += counts[outcome]
    }
    if (countSum !== n) return { ok: false, error: 'outcome counts sum != n' }
    if (!isCount(deliveredPct) || deliveredPct > 100 || deliveredPct !== Math.round((counts.delivered / n) * 100)) {
      return { ok: false, error: 'delivered percentage invalid' }
    }
    if (!isCount(softStop) || !isCount(budgetAdds)) return { ok: false, error: 'softstop/budgetAdds invalid' }
    const ratioOk = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0
    const hasDelivered = counts.delivered > 0
    if (hasDelivered) {
      for (const key of ['stepsMedian', 'callsMedian', 'tokMedian', 'effPerStep', 'burn']) {
        const value = summary[key]
        if (value !== null && value !== undefined && !ratioOk(value)) {
          return { ok: false, error: key + ' invalid' }
        }
      }
    } else {
      // 纯失败组（delivered=0）：steps/calls/eff-step/burn 算不出来，允许为 null 并显示 n/a。
      for (const key of ['stepsMedian', 'callsMedian', 'tokMedian', 'effPerStep', 'burn']) {
        const value = summary[key]
        if (value !== null && value !== undefined && !ratioOk(value)) {
          return { ok: false, error: key + ' invalid' }
        }
      }
    }
    if (summary.elapsedMedianMs !== undefined && summary.elapsedMedianMs !== null
      && !(typeof summary.elapsedMedianMs === 'number' && Number.isFinite(summary.elapsedMedianMs)
        && summary.elapsedMedianMs >= 0)) {
      return { ok: false, error: 'elapsed median invalid' }
    }
    if (summary.deadlineHits !== undefined && !isCount(summary.deadlineHits)) {
      return { ok: false, error: 'deadline hits invalid' }
    }
    if (summary.usageMissing !== undefined && !isCount(summary.usageMissing)) {
      return { ok: false, error: 'usageMissing invalid' }
    }
    if (summary.priceScore !== undefined && summary.priceScore !== null
      && !(Number.isInteger(summary.priceScore) && summary.priceScore >= 0 && summary.priceScore <= 100)) {
      return { ok: false, error: 'priceScore invalid' }
    }
    if (summary.cost !== undefined && summary.cost !== null && !isCount(summary.cost)) {
      return { ok: false, error: 'cost invalid' }
    }
    const speedText = typeof summary.speed === 'number' && Number.isFinite(summary.speed) && summary.speed > 0
      ? ` | speed=${summary.speed.toFixed(1)} tok/s`
      : ''
    const usageText = summary.usageMissing > 0 ? ` | usageMissing=${summary.usageMissing}` : ''
    const priceText = Number.isInteger(summary.priceScore) && summary.priceScore >= 0 && summary.priceScore <= 100
      ? ` | price=${summary.priceScore}`
      : ''
    let metricsText = ' | steps=n/a calls=n/a' + priceText + ' | eff/step=n/a | burn=n/a'
    if (hasDelivered) {
      const segments = []
      const stepCalls = []
      if (ratioOk(summary.stepsMedian)) stepCalls.push(`steps=${Math.round(summary.stepsMedian)}`)
      if (ratioOk(summary.callsMedian)) stepCalls.push(`calls=${Math.round(summary.callsMedian)}`)
      if (stepCalls.length > 0) segments.push(stepCalls.join(' '))
      const tokText = formatTok(summary.tokMedian)
      if (tokText !== '') segments.push(`tok=${tokText}`)
      if (priceText !== '') segments.push(priceText.slice(3))
      if (isCount(summary.cost)) segments.push(`cost=${summary.cost}`)
      if (ratioOk(summary.effPerStep)) segments.push(`eff/step=${Math.round(summary.effPerStep)}`)
      if (ratioOk(summary.burn)) segments.push(`burn=${Math.round(summary.burn * 100)}%`)
      metricsText = segments.length > 0 ? ' | ' + segments.join(' | ') : ''
    }
    // 极短耗时信息：dur=中位分钟 m、dl=触线（at>=dispatchedAt+deadlineMs）次数；"dur=…m dl=…" ≤15 字符。
    const durText = typeof summary.elapsedMedianMs === 'number' && Number.isFinite(summary.elapsedMedianMs)
      ? ` | dur=${Math.round(summary.elapsedMedianMs / 60000)}m dl=${isCount(summary.deadlineHits) ? summary.deadlineHits : 0}`
      : ''
    const line = `[cap] ${provider}/${model}/${effort === '' ? 'default' : effort} | bucket=${bucket} | n=${n}`
      + ` | delivered=${deliveredPct}% (empty-report=${counts['empty-report']} timeout=${counts.timeout}`
      + ` failed=${counts.failed} read-error=${counts['read-error']})`
      + ` | softstop=${softStop} | budgetAdds=${budgetAdds}`
      + metricsText + durText
      + speedText + usageText
      + ` | delivered=report received, not quality-verified`
    return { ok: true, line }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * 名册 Model pool 行尾的能力摘要（同一 provider/model 跨 effort 聚合）。
 * 预算档选择：只在该模型 30 天内样本数 ≥3 的 bucket 里挑「样本数最多」的档
 * （并列则挑最近仍有样本的档）；没有任何 ≥3 样本的档 → 返回 ''。
 * 输出 `[cap mid n=12 del=83% tok=42k price=20 cost=840 speed=120]`：带预算档、
 * tok（已交付样本 effective 中位数）、price（模型池 priceScore 0–100，0=免费/无成本）、
 * cost（= tok/1000 × price 四舍五入整数）与 speed（已交付样本 tok/s）；缺失项
 * 省略，del=0 时省略 tok/cost。不输出 burn（避免被横比）。整串 ≤90 字符；
 * 任何失败/读不到返回 ''。
 */
export function capabilityPoolTagOf(ledger, { provider, model, priceScore, now = Date.now() } = {}) {
  try {
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') return ''
    const at = Number.isFinite(now) ? now : Date.now()
    const windowStart = at - CAPABILITIES_WINDOW_DAYS * DAY_MS
    const samples = (Array.isArray(ledger?.samples) ? ledger.samples : [])
      .filter((sample) => Number.isFinite(sample?.at) && sample.at >= windowStart
        && sample.provider === provider && sample.model === model)
    const byBucket = new Map()
    for (const sample of samples) {
      if (!CAPABILITY_BUCKETS.includes(sample.bucket)) continue
      let entry = byBucket.get(sample.bucket)
      if (entry === undefined) {
        entry = { samples: [], latestAt: -Infinity }
        byBucket.set(sample.bucket, entry)
      }
      entry.samples.push(sample)
      if (sample.at > entry.latestAt) entry.latestAt = sample.at
    }
    const candidates = [...byBucket.values()].filter((entry) => entry.samples.length >= 3)
    if (candidates.length === 0) return ''
    candidates.sort((a, b) => (b.samples.length - a.samples.length) || (b.latestAt - a.latestAt))
    const group = candidates[0].samples
    const n = group.length
    const delivered = group.filter((sample) => sample.outcome === 'delivered')
    const deliveredPct = Math.round((delivered.length / n) * 100)
    const tokMedian = medianOf(delivered.map((sample) => sample.tokens?.effective))
    let speedOutput = 0
    let speedMs = 0
    for (const sample of delivered) {
      speedOutput += Number.isFinite(sample.speed?.outputTokens) ? sample.speed.outputTokens : 0
      speedMs += Number.isFinite(sample.speed?.ms) ? sample.speed.ms : 0
    }
    const tokText = tokMedian !== null && delivered.length > 0 ? ` tok=${formatTok(tokMedian)}` : ''
    const price = priceScoreValueOf(priceScore)
    const priceText = price !== null ? ` price=${price}` : ''
    const cost = delivered.length > 0 ? costOf(tokMedian, price) : null
    const costText = cost !== null ? ` cost=${cost}` : ''
    const speed = speedMs > 0 && speedOutput > 0
      ? Math.round((speedOutput / (speedMs / 1000)) * 10) / 10
      : null
    const speedText = speed !== null ? ` speed=${Math.round(speed)}` : ''
    const tag = `[cap ${group[0].bucket} n=${n} del=${deliveredPct}%${tokText}${priceText}${costText}${speedText}]`
    return tag.length <= 90 ? tag : ''
  } catch {
    return ''
  }
}

/**
 * blackpig_start_task 回执用：同一协调者会话内同一模型身份 × 预算档只附一次
 * （同身份不同预算档各显示一次，因为各档的事实分布不同）。
 * 任何异常/坏数据/无数据/自检失败都返回 ''；自检失败写一条 warn。
 */
export function capabilityLineFor({
  sessionId, provider, model, effort, bucket, priceScore, now = Date.now(), file, warn,
} = {}) {
  try {
    if (typeof sessionId !== 'string' || sessionId === '') return ''
    const identity = identityKeyOf({ provider, model, effort: typeof effort === 'string' ? effort : '' })
    if (identity === '') return ''
    const price = priceScoreValueOf(priceScore)
    const seenKey = identity + '\u0000' + (typeof bucket === 'string' ? bucket : '') + '\u0000' + (price === null ? '' : String(price))
    const seen = seenState()
    let set = seen.sessions.get(sessionId)
    if (set instanceof Set && set.has(seenKey)) return ''
    const ledger = readCapabilityLedger(file)
    const summary = capabilitySummaryOf(ledger, { provider, model, effort: typeof effort === 'string' ? effort : '', bucket, priceScore: price, now })
    if (summary === null) return ''
    const rendered = renderCapabilityLine(summary)
    if (rendered.ok !== true) {
      if (typeof warn === 'function') {
        try { warn(`[cap] line hidden by pre-display self-check: ${rendered.error}`) } catch { /* ignore */ }
      }
      return ''
    }
    if (!(set instanceof Set)) {
      set = new Set()
      seen.sessions.set(sessionId, set)
    }
    set.add(seenKey)
    while (seen.sessions.size > CAPABILITIES_MAX_SESSIONS) {
      const oldest = seen.sessions.keys().next().value
      if (oldest === undefined) break
      seen.sessions.delete(oldest)
    }
    return rendered.line
  } catch {
    return ''
  }
}
