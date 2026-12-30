/**
 * blackpig-budget — 按 worker 统计「token 软预算」。
 *
 * 设计要点（按 2026-12-26 已批准契约实现）：
 *   · **额度只有一个：显式 `token_limit`**。派活时必须由调用方显式传入（正整数），
 *     本模块不提供任何默认额度；缺失 / 非法在副作用前拒绝（`normalizeBudget`）。
 *     `model_calls` / `tool_calls` / `step` 只是辅助展示数据，**不作为预算限制**。
 *   · **四类 token 分别计量**：`inputTokens` / `cacheReadTokens` / `cacheWriteTokens` /
 *     `outputTokens` 分别累加（保留作内部字段）；额度判断用的 `tokens` 是有效值
 *     `effective = input + cacheWrite + output + round(cacheRead × 0.02)`（缓存命中按 2% 折算）。
 *     拿不到 usage 的模型调用不会伪造数字，记入 `usageMissing` 标记（展示上明确标注）。
 *   · **worker checkpoint 与 100% 软停复查**：worker 在 20/40/60/80/100% 各刷新同一可撤回
 *     runtime-context 快照；100% 软停（`enforceStop`，每停一次只计一次）累计到单 worker 3 次
 *     或该会话树（同一协调者会话下的 worker 合计）10 次时，向协调者（`callerSessionId`）
 *     followup 发一条复查提醒并清零对应计数；每棵会话树独立计数（新会话从 0 开始）。
 *     绝不自动停止 / 截断 / 中断 / 降级任何调用（100% 仅拦下一次工具并提示纯文本汇报）。
 *   · **追加额度**：`blackpig_send_to_subagent` 的 `budget_add` 显式追加 `token_limit`
 *     （加到现有额度），**不清零已用计数**；写入成功才生效，成功后撤下旧提醒并重置
 *     worker checkpoint 与协调者唤醒标记（新额度下可再次超限唤醒一次）。
 *   · **不建新持久台账**：额度与计数只在进程内（`globalThis[Symbol.for(...)]`），
 *     key 是 childSessionId；重启即遗忘（不写 missions / worklog / 新文件）。
 *   · **计数来源**：profile 层监听 `session/event` —— `assistant/message` 记一次模型调用并
 *     从 `event.data.usage` 累加四类 token；`tool/call` 记一次工具调用；`agent/pre-step`
 *     记一次 step（仅辅助展示，宿主的 step 语义未核实）。
 *   · **deadlineMs 不在本模块处理**：本模块不提供也不补 `deadlineMs` 默认值；超时扫描归
 *     `blackpig-task-list.mjs` 所有。
 *
 * 本模块同时是纯叶子（导出的校验/状态/格式化函数可单测）和一个 profile 层插件（`apply`）。
 * 只依赖 Cordis 的公开事件与 `systemPrompt.context()`；不读写任何磁盘文件，不改宿主。
 */

import { noteCapabilityModelOutput, noteCapabilitySoftStop, noteCapabilityStepStart } from './blackpig-capabilities.mjs'

/** Cordis 插件名。 */
export const name = 'blackpig-budget'

/** 近限阈值（80%，仅用于状态展示 near-limit）。 */
export const BUDGET_WARN_RATIO = 0.8

/** 显式 `token_limit` 的上限（正整数的合法范围 1..BUDGET_TOKEN_LIMIT_MAX）。 */
export const BUDGET_TOKEN_LIMIT_MAX = 1000000000

/** 缓存命中折算率：cacheRead 按 2%（= 1/50）计入有效 token。 */
export const CACHE_READ_RATIO = 0.02

/** 同一 worker 累计达到该次数 100% 软停时，向协调者发一次复查提醒并清零计数。 */
export const OVER_LIMIT_WARN_COUNT = 3

/** 同一会话树内所有 worker 累计达到该次数 100% 软停时，发一次会话级复查提醒并清零该会话树计数。 */
export const OVER_LIMIT_TOTAL_WARN = 10

/** 100% 严格软停后，等待 DONE/NEED 汇报的兜底超时（ms）；超时无回报向协调者发一次 ALERT。 */
export const BUDGET_STOP_ALERT_MS = 60000

/** 非法预算参数的机器可读拒绝码。 */
export const BUDGET_INVALID = 'budget-invalid'

/** 单个状态的最大条目数（防止长期运行内存无限长）。 */
export const BUDGET_WORKERS_MAX = 256

/** worker runtime-context 快照名 / 顺序（与 shell 提示 1015 分开）。 */
export const BUDGET_CONTEXT_NAME = 'blackpig-budget'
export const BUDGET_CONTEXT_ORDER = 1017
/** 派活时一次性注入的预算契约快照名 / 顺序（只注入一次，不每 step 重复）。 */
export const BUDGET_CONTRACT_CONTEXT_NAME = 'blackpig-budget-contract'
export const BUDGET_CONTRACT_CONTEXT_ORDER = 1016

/** 进程内状态键（与其它模块一起用 Symbol.for，HMR 重载也不丢状态）。v2：token_limit 显式额度形状。 */
export const BUDGET_STATE_KEY = Symbol.for('dsh-blackpig-mode:budget:v2')

/** 取得进程内预算状态（形状不对就重建）。 */
function budgetState() {
  const bag = globalThis
  let state = bag[BUDGET_STATE_KEY]
  if (state === null || typeof state !== 'object' || !(state.workers instanceof Map)) {
    state = { workers: new Map(), overLimitBySession: new Map() }
    bag[BUDGET_STATE_KEY] = state
  }
  if (!(state.overLimitBySession instanceof Map)) state.overLimitBySession = new Map()
  // 1.2.26 迁移：删除 1.2.25 及之前的进程级 overLimitTotal（跨会话/跨 worker 串号），
  // 改按会话树分桶；旧全局值直接丢弃，新会话从 0 开始，旧字段不残留以避免崩溃。
  if ('overLimitTotal' in state) {
    try { delete state.overLimitTotal } catch { /* ignore */ }
  }
  return state
}

/**
 * 1.2.30：apply 实例注册的「按 childId 清 60s [BUDGET-ALERT] 定时器」清理器。
 * 追加/复用成功后由调用方显式调用；只清此刻已存在的定时器，之后新的 100% 软停会重新装。
 */
const STOP_ALERT_CLEARERS_KEY = Symbol.for('dsh-blackpig-mode:budget-stop-alert-clearers:v1')

function stopAlertClearers() {
  const bag = globalThis
  let set = bag[STOP_ALERT_CLEARERS_KEY]
  if (!(set instanceof Set)) {
    set = new Set()
    bag[STOP_ALERT_CLEARERS_KEY] = set
  }
  return set
}

/** 发送成功（追加/复用重置换新预算周期）后清掉该 worker 尚未到点的 60s 告警定时器。 */
export function clearStopAlertTimerFor(childSessionId) {
  if (typeof childSessionId !== 'string' || childSessionId === '') return false
  let cleared = false
  for (const clear of stopAlertClearers()) {
    try {
      if (clear(childSessionId) === true) cleared = true
    } catch { /* 清理器故障不影响调用方 */ }
  }
  return cleared
}

/** 1.2.26：会话树键 —— 该 worker 所属根/协调者会话 id（缺失时退回空串桶）。 */
function sessionTreeKeyOf(record) {
  return typeof record?.callerSessionId === 'string' && record.callerSessionId !== ''
    ? record.callerSessionId
    : ''
}

/** 1.2.26：该 worker 所属会话树的超限计数（新会话/无记录为 0）。 */
export function overLimitTotalOf(record) {
  if (record === undefined || record === null) return 0
  const value = budgetState().overLimitBySession.get(sessionTreeKeyOf(record))
  return Number.isInteger(value) && value > 0 ? value : 0
}

/** 内部：写入某会话树的超限计数（<=0 时删桶，避免空桶堆积）。 */
function setOverLimitTotalOf(record, value) {
  const bucket = budgetState().overLimitBySession
  const key = sessionTreeKeyOf(record)
  const count = Number.isInteger(value) && value > 0 ? value : 0
  if (count === 0) bucket.delete(key)
  else bucket.set(key, count)
  return count
}

/** 取一个 worker 的预算记录（不存在返回 undefined；调用方只读）。 */
export function budgetOf(childSessionId) {
  if (typeof childSessionId !== 'string' || childSessionId === '') return undefined
  try {
    return budgetState().workers.get(childSessionId)
  } catch {
    return undefined
  }
}

/** 记下 worker 的当前宿主轮次身份（`subagent/start.runId`；仅用于展示/排查，不参与计数）。 */
export function noteBudgetRound(childSessionId, roundId) {
  if (typeof childSessionId !== 'string' || childSessionId === '') return false
  if (typeof roundId !== 'string' || roundId === '') return false
  const record = budgetOf(childSessionId)
  if (record === undefined) return false
  record.roundId = roundId
  record.settled = false
  record.settledAt = 0
  record.workerMilestone = 0
  record.warned = false
  record.warnText = ''
  record.stopped = false
  record.stoppedAt = 0
  record.stopAlerted = false
  record.hardStopText = ''
  record.updatedAt = Date.now()
  return true
}

/** Mark a worker run as settled and withdraw its active budget reminders. */
export function settleWorkerBudget(childSessionId) {
  if (typeof childSessionId !== 'string' || childSessionId === '') return false
  const record = budgetOf(childSessionId)
  if (record === undefined) return false
  record.settled = true
  record.settledAt = Date.now()
  record.warnText = ''
  record.warnPending = false
  record.updatedAt = Date.now()
  return true
}

/** 拒绝文案（统一英文；点名 label 与非法细节）。 */
function rejectTokenLimit(label, detail) {
  return {
    ok: false,
    code: BUDGET_INVALID,
    message:
      `${label} must be an object with the single field token_limit: a positive integer from 1 to ${BUDGET_TOKEN_LIMIT_MAX}. ` +
      `${detail} Nothing was dispatched or sent.`,
  }
}

/** 校验一个 `{ token_limit }` 对象（只允许这一个字段；必须是正整数）。 */
function readTokenLimit(raw, label) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return rejectTokenLimit(label, `Received ${JSON.stringify(raw)}.`)
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'token_limit') {
      return rejectTokenLimit(label, `Unknown field ${JSON.stringify(key)}; only token_limit is allowed.`)
    }
  }
  const value = raw.token_limit
  if (value === undefined) return rejectTokenLimit(label, 'token_limit is missing; it has no default.')
  if (!Number.isInteger(value) || value < 1 || value > BUDGET_TOKEN_LIMIT_MAX) {
    return rejectTokenLimit(label, `token_limit received ${JSON.stringify(value)}.`)
  }
  return { ok: true, tokenLimit: value, present: true }
}

/**
 * 校验起步额度参数 `budget`（**必填，显式 token_limit，无默认**）。
 *
 * @param raw - 原始入参。
 * @returns `{ ok: true, tokenLimit, present: true }` 或 `{ ok: false, code, message }`。
 */
export function normalizeBudget(raw) {
  if (raw === undefined) {
    return rejectTokenLimit('budget', 'budget is required; token_limit is explicit and has no default.')
  }
  return readTokenLimit(raw, 'budget')
}

/**
 * 校验追加额度参数 `budget_add`（可选；缺省 = 不追加；给出时 `{ token_limit }` 必须是正整数）。
 *
 * @param raw - 原始入参。
 * @returns `{ ok: true, tokenAdd, present }` 或 `{ ok: false, code, message }`。
 */
export function normalizeBudgetAdd(raw) {
  if (raw === undefined) return { ok: true, tokenAdd: 0, present: false }
  const parsed = readTokenLimit(raw, 'budget_add')
  if (parsed.ok !== true) return parsed
  return { ok: true, tokenAdd: parsed.tokenLimit, present: true }
}

/** 内部：构造一条预算记录（不写状态）。tokenLimit 缺省为 0 = 未设置（绝不补默认值）。 */
function makeRecord({ childId, callerSessionId, task, roundId, tokenLimit }) {
  const now = Date.now()
  return {
    childId,
    callerSessionId: typeof callerSessionId === 'string' ? callerSessionId : '',
    task: typeof task === 'string' ? task : '',
    roundId: typeof roundId === 'string' ? roundId : '',
    tokenLimit: Number.isInteger(tokenLimit) && tokenLimit > 0 ? tokenLimit : 0,
    tokensInput: 0,
    tokensCacheRead: 0,
    tokensCacheWrite: 0,
    tokensOutput: 0,
    tokens: 0,
    usageCalls: 0,
    usageMissing: 0,
    modelUsed: 0,
    toolUsed: 0,
    stepUsed: 0,
    warned: false,
    warnPending: false,
    warnText: '',
    workerMilestone: 0,
    overLimitCount: 0,
    // 1.2.22：分段阈值（起步段 20..100% × 起步额度；追加段按旧上限 + N 分段）与 100% 严格软停状态。
    segmentBase: 0,
    segmentAdd: 0,
    milestonesHit: [],
    stopped: false,
    stoppedAt: 0,
    stopAlerted: false,
    contractDelivered: false,
    hardStopText: '',
    settled: false,
    settledAt: 0,
    createdAt: now,
    updatedAt: now,
  }
}

/** 供派活前预览用：未绑定 childId 的初始预算记录（用于追加英文 brief 提示）。 */
export function initialBudgetRecord({ tokenLimit } = {}) {
  return makeRecord({ childId: '', tokenLimit })
}

/**
 * 派活成功时建立（或重置）一个 worker 的预算记录。重置旧记录是「本次派活起步额度」的语义；
 * 续派额度请用 `addWorkerBudget()`，它不会清零已用计数。
 *
 * @returns 预算记录（childId 为空时 undefined）。
 */
export function beginWorkerBudget({ childId, callerSessionId, task, roundId, tokenLimit } = {}) {
  const id = typeof childId === 'string' ? childId : ''
  if (id === '') return undefined
  const bag = budgetState()
  const record = makeRecord({ childId: id, callerSessionId, task, roundId, tokenLimit })
  // 先删再加，保证 Map 的插入顺序就是最近使用顺序；超上限时淘汰最旧的。
  bag.workers.delete(id)
  bag.workers.set(id, record)
  while (bag.workers.size > BUDGET_WORKERS_MAX) {
    const oldest = bag.workers.keys().next().value
    if (oldest === undefined) break
    bag.workers.delete(oldest)
  }
  return record
}

/**
 * 显式追加 token 额度（不重置已用计数）。成功返回更新后的记录；worker 没有预算记录时
 * 返回 undefined（调用方决定是拒绝/降级还是重新建一条；正常派活链路一定有记录）。
 *
 * @param input - `{ childId, tokenAdd }`；`tokenAdd` 为正整数时加到现有 `tokenLimit`。
 */
export function addWorkerBudget({ childId, tokenAdd = 0 } = {}) {
  const record = budgetOf(childId)
  if (record === undefined) return undefined
  const add = Number.isInteger(tokenAdd) && tokenAdd > 0 ? tokenAdd : 0
  if (add === 0) return record
  const oldLimit = record.tokenLimit
  record.tokenLimit += add
  record.segmentBase = oldLimit > 0 ? oldLimit : 0
  record.segmentAdd = add
  // 新额度 = 旧额度 + 新增（已用 tokens 保留）。这是一段新的软预算阶段：worker 侧
  // checkpoint 去重状态与协调者唤醒标记归零；追加后若仍超限，下一次空闲检查可再次
  // 短唤醒协调者；若未超限则不唤醒。add=0/非法时不重置任何状态（记录原样返回）。
  record.warned = false
  record.warnPending = false
  record.warnText = ''
  record.workerMilestone = 0
  record.milestonesHit = []
  record.stopped = false
  record.stoppedAt = 0
  record.stopAlerted = false
  record.contractDelivered = false
  record.hardStopText = ''
  record.settled = false
  record.settledAt = 0
  record.updatedAt = Date.now()
  return record
}

/** 1.2.30：发送前预留预算状态的快照字段（失败回滚；不含 tokens 与超限计数）。 */
const BUDGET_RESERVE_SNAPSHOT_FIELDS = [
  'tokenLimit', 'segmentBase', 'segmentAdd', 'warned', 'warnPending', 'warnText',
  'workerMilestone', 'milestonesHit', 'stopped', 'stoppedAt', 'stopAlerted',
  'contractDelivered', 'hardStopText', 'settled', 'settledAt', 'updatedAt',
]

/** 1.2.30：发送前预留前拍快照（无记录返回 undefined）。 */
export function snapshotWorkerBudget(childSessionId) {
  const record = budgetOf(childSessionId)
  if (record === undefined) return undefined
  const snapshot = {}
  for (const key of BUDGET_RESERVE_SNAPSHOT_FIELDS) {
    snapshot[key] = key === 'milestonesHit'
      ? (Array.isArray(record[key]) ? [...record[key]] : [])
      : record[key]
  }
  return snapshot
}

/** 1.2.30：发送失败时把预留改过的字段回滚到快照（记录/快照缺失时无副作用）。 */
export function restoreWorkerBudget(childSessionId, snapshot) {
  const record = budgetOf(childSessionId)
  if (record === undefined || snapshot === undefined || snapshot === null || typeof snapshot !== 'object') return undefined
  for (const key of BUDGET_RESERVE_SNAPSHOT_FIELDS) {
    record[key] = key === 'milestonesHit'
      ? (Array.isArray(snapshot[key]) ? [...snapshot[key]] : [])
      : snapshot[key]
  }
  return record
}

/**
 * 复用旧 worker 开新任务：本次 `budget.token_limit` 视为全新预算周期，清零已用/计数/提醒状态。
 * 不改 `addWorkerBudget`（追加不清零）语义。
 */
export function resetWorkerBudget({ childId, tokenLimit } = {}) {
  const record = budgetOf(childId)
  if (record === undefined) return undefined
  record.tokenLimit = Number.isInteger(tokenLimit) && tokenLimit > 0 ? tokenLimit : 0
  record.tokensInput = 0
  record.tokensCacheRead = 0
  record.tokensCacheWrite = 0
  record.tokensOutput = 0
  record.tokens = 0
  record.usageCalls = 0
  record.usageMissing = 0
  record.modelUsed = 0
  record.toolUsed = 0
  record.stepUsed = 0
  record.warned = false
  record.warnPending = false
  record.warnText = ''
  record.workerMilestone = 0
  record.overLimitCount = 0
  record.segmentBase = 0
  record.segmentAdd = 0
  record.milestonesHit = []
  record.stopped = false
  record.stoppedAt = 0
  record.stopAlerted = false
  record.contractDelivered = false
  record.hardStopText = ''
  record.settled = false
  record.settledAt = 0
  record.updatedAt = Date.now()
  return record
}

/**
 * 从 usage 对象取四类 token（只认有限非负数；一个可识别字段都没有返回 undefined）。
 * `total` 是四类原始合计；`effective` 是算额度用的有效值（缓存命中按 2% 折算）。
 *
 * @returns `{ input, cacheRead, cacheWrite, output, total, effective }` 或 undefined。
 */
export function tokenPartsOfUsage(usage) {
  if (usage === null || typeof usage !== 'object' || Array.isArray(usage)) return undefined
  const parts = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0, effective: 0 }
  let any = false
  for (const [key, field] of [
    ['inputTokens', 'input'],
    ['cacheReadTokens', 'cacheRead'],
    ['cacheWriteTokens', 'cacheWrite'],
    ['outputTokens', 'output'],
  ]) {
    const value = usage[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      parts[field] = value
      parts.total += value
      any = true
    }
  }
  parts.effective = Math.round(parts.input + parts.cacheWrite + parts.output + parts.cacheRead * CACHE_READ_RATIO)
  return any ? parts : undefined
}

/** 从 usage 对象取有效 token（一个都没有返回 undefined）。 */
export function tokenSumOfUsage(usage) {
  const parts = tokenPartsOfUsage(usage)
  return parts === undefined ? undefined : parts.effective
}

/** 记一次模型调用（来自 worker 会话的 `assistant/message` 事件）。 */
export function noteBudgetModelCall(childSessionId, usage) {
  const record = budgetOf(childSessionId)
  if (record === undefined) return undefined
  record.modelUsed += 1
  const parts = tokenPartsOfUsage(usage)
  if (parts === undefined) {
    // usage 缺失：保留标记，不伪造 token 数字。
    record.usageMissing += 1
  } else {
    record.tokensInput += parts.input
    record.tokensCacheRead += parts.cacheRead
    record.tokensCacheWrite += parts.cacheWrite
    record.tokensOutput += parts.output
    record.tokens += parts.effective
    record.usageCalls += 1
  }
  record.updatedAt = Date.now()
  return record
}

/** 记一次工具调用（来自 worker 会话的 `tool/call` 事件）。仅辅助展示，不是预算限制。 */
export function noteBudgetToolCall(childSessionId) {
  const record = budgetOf(childSessionId)
  if (record === undefined) return undefined
  record.toolUsed += 1
  record.updatedAt = Date.now()
  return record
}

/**
 * 记一次 step（来自 `agent/pre-step`）。仅辅助展示，不是预算限制。
 * 宿主 step 计数单位尚未核实（设计记录 §6.1），所以这里只数观察到的 pre-step 次数。
 */
export function noteBudgetStep(childSessionId) {
  const record = budgetOf(childSessionId)
  if (record === undefined) return undefined
  record.stepUsed += 1
  record.updatedAt = Date.now()
  return record
}

/** 是否已经到达/越过 80% 阈值（只按 token 额度判断；辅助计数不参与）。 */
export function budgetThresholdReached(record) {
  if (record === undefined || record === null) return false
  const limit = record.tokenLimit
  if (!Number.isInteger(limit) || limit <= 0) return false
  const used = Number.isFinite(record.tokens) ? record.tokens : 0
  return used >= limit * BUDGET_WARN_RATIO
}

/** Worker-side 20% checkpoint bucket: 0, 20, 40, 60, 80 or 100 (limit/over). */
export function workerMilestoneOf(record) {
  if (record === undefined || record === null) return 0
  const limit = record.tokenLimit
  if (!Number.isInteger(limit) || limit <= 0) return 0
  const used = Number.isFinite(record.tokens) ? record.tokens : 0
  if (used >= limit) return 100
  return Math.min(80, Math.floor((used / limit) * 5) * 20)
}

/** 分段里程碑：以旧上限 L_old 为新段起点，新上限 L_new=L_old+N 的 20/40/60/80/100% 各一个。 */
export function budgetSegmentMilestones(oldLimit, add) {
  const base = Number.isInteger(oldLimit) && oldLimit > 0 ? oldLimit : 0
  const n = Number.isInteger(add) && add > 0 ? add : 0
  if (base === 0 || n === 0) return []
  return [20, 40, 60, 80, 100].map((pct) => base + Math.round((n * pct) / 100))
}

/** 起步段里程碑：初始上限 L 的 20/40/60/80/100%（按 L 的百分比）。 */
export function budgetInitialMilestones(limit) {
  const cap = Number.isInteger(limit) && limit > 0 ? limit : 0
  if (cap === 0) return []
  return [20, 40, 60, 80, 100].map((pct) => Math.round((cap * pct) / 100))
}

/** 当前生效的里程碑集合：起步段 20/40/60/80/100% × 起步额度；追加段按旧上限+N 分段。 */
export function budgetMilestonesOf(record) {
  if (record === undefined || record === null) return []
  const limit = record.tokenLimit
  if (!Number.isInteger(limit) || limit <= 0) return []
  const base = Number.isInteger(record.segmentBase) && record.segmentBase > 0 && record.segmentBase <= limit
    ? record.segmentBase
    : limit
  // 未追加（segmentAdd=0）：按初始上限的 20/40/60/80/100% 分段。
  // 追加后：按旧上限 L_old + N 的 20..100% 分段（已越过的旧段里程碑不重复提醒）。
  const add = Number.isInteger(record.segmentAdd) && record.segmentAdd > 0 ? record.segmentAdd : 0
  if (add === 0) return budgetInitialMilestones(limit)
  return budgetSegmentMilestones(base, add)
}

/** 当前已越过但尚未提醒过的里程碑（按阈值从小到大，每个只返回一次）。 */
export function budgetNewMilestones(record) {
  if (record === undefined || record === null) return []
  const used = Number.isFinite(record.tokens) ? record.tokens : 0
  const hit = Array.isArray(record.milestonesHit) ? record.milestonesHit : []
  return budgetMilestonesOf(record).filter((m) => used >= m && !hit.includes(m))
}

/** 是否达到/超过 token_limit（软判断；绝不触发自动停止）。 */
export function budgetOverLimit(record) {
  if (record === undefined || record === null) return false
  const limit = record.tokenLimit
  if (!Number.isInteger(limit) || limit <= 0) return false
  const used = Number.isFinite(record.tokens) ? record.tokens : 0
  return used >= limit
}

/**
 * 预算状态短语：`under-limit` / `near-limit` / `over-limit`。
 * 命中上限（>= 额度）算 over；达到 80% 但未到额度算 near。
 */
export function budgetStatusOf(record) {
  if (record === undefined || record === null) return 'under-limit'
  if (budgetOverLimit(record)) return 'over-limit'
  return budgetThresholdReached(record) ? 'near-limit' : 'under-limit'
}

function auxCount(record, key) {
  const value = record?.[key]
  return Number.isFinite(value) ? value : 0
}

function usageGapOf(record) {
  const missing = auxCount(record, 'usageMissing')
  return missing > 0 ? `; usage incomplete: ${missing} call${missing === 1 ? '' : 's'} missing` : ''
}

function budgetFiguresOf(record) {
  const used = Number.isFinite(record?.tokens) ? record.tokens : 0
  const limit = Number.isInteger(record?.tokenLimit) && record.tokenLimit > 0 ? record.tokenLimit : 0
  return {
    used,
    limit,
    text: `${used}/${limit > 0 ? String(limit) : '(unset)'} tokens${usageGapOf(record)}`,
  }
}

/** 回执 / `blackpig_query({detail})` / 任务清单静态行用的一行展示。 */
export function budgetDisplayLine(record) {
  if (record === undefined || record === null) return ''
  const figures = budgetFiguresOf(record)
  const balance = figures.limit > 0
    ? (figures.used > figures.limit
      ? `over by ${figures.used - figures.limit}`
      : `${Math.max(0, figures.limit - figures.used)} left`)
    : 'limit unset'
  return `budget: ${figures.text} (${balance}); status=${budgetStatusOf(record)} - soft guidance, not a hard cap`
}

/** 按 childId 取展示行（没有记录返回空串，不写 unknown、不编数字）。 */
export function budgetDisplayLineFor(childSessionId) {
  return budgetDisplayLine(budgetOf(childSessionId))
}

/**
 * 完整结构化预算快照（任务清单结构化输出与 UI 桥接用）。
 * 没有进程内记录返回 undefined：不伪造数字、不写 unknown。
 */
export function budgetSummaryOf(childSessionId) {
  const record = budgetOf(childSessionId)
  if (record === undefined) return undefined
  const limit = Number.isInteger(record.tokenLimit) && record.tokenLimit > 0 ? record.tokenLimit : 0
  const used = Number.isFinite(record.tokens) ? record.tokens : 0
  return {
    text: budgetDisplayLine(record),
    tokensUsed: used,
    tokenLimit: limit,
    tokensRemaining: Math.max(0, limit - used),
    status: budgetStatusOf(record),
    usageMissing: auxCount(record, 'usageMissing'),
  }
}

/**
 * 追加到 brief / message 末尾的英文短规划提示（原文不改，只在末尾以空行接一段；
 * `options.addedTokens > 0` 时注明本次追加的新余额）。
 */
export function budgetHintText(record, options = {}) {
  if (record === undefined || record === null) return ''
  const used = Number.isFinite(record.tokens) ? record.tokens : 0
  const limit = Number.isInteger(record.tokenLimit) && record.tokenLimit > 0 ? record.tokenLimit : 0
  const rem = Math.max(0, limit - used)
  const add = Number.isInteger(options.addedTokens) && options.addedTokens > 0 ? options.addedTokens : 0
  const granted = add > 0
    ? `\nBUDGET GRANTED: +${add} (limit ${limit}, ${rem} left). Finish only the agreed remaining items; ` +
      'no new scope; report before the limit.'
    : ''
  const figures = budgetFiguresOf(record)
  return (
    `[BUDGET] ${figures.text} (${rem} left). ` +
    `Soft cap; wrap up with results+gaps, or ask for more in your report (you cannot raise it yourself).${granted}`
  )
}

/**
 * 1.2.30：冷恢复成本提示（subtalk / roster 共用同一份英文）。
 * S = round(ctxPct/100 * ctxPctWindow)；有数字给具体值，否则退回纯文字句。
 * 四件事不丢：重读全历史 / 命中约 2% 或 1/37 / 未命中全价 / 新派更便宜且只在需要其上下文时复用。
 */
export function coldResumeHintText({ ctxPct, ctxPctWindow } = {}) {
  let S = 0
  if (typeof ctxPct === 'number' && Number.isFinite(ctxPct) && ctxPct >= 0 && ctxPct <= 100 &&
      typeof ctxPctWindow === 'number' && Number.isFinite(ctxPctWindow) && ctxPctWindow > 0) {
    S = Math.round((ctxPct / 100) * ctxPctWindow)
  }
  if (Number.isFinite(S) && S > 0) {
    const hit = Math.round(2000 + 0.02 * S)
    return `Cold resume re-reads its full history (~${S} tokens): ~${hit} on a cache hit, ~${S} on a miss. If its report is enough, start a new worker; reuse only if the task needs its context.`
  }
  return 'Cold resume re-reads its full history: ~2% on a cache hit, full price on a miss. If its report is enough, start a new worker; reuse only if the task needs its context.'
}

/** 派活时一次性注入的预算契约（每 worker 只在首次派活时注入一次，不每 step 重复）。 */
export function budgetContractText(record) {
  if (record === undefined || record === null) return ''
  const limit = Number.isInteger(record.tokenLimit) && record.tokenLimit > 0 ? record.tokenLimit : 0
  if (limit === 0) return ''
  return (
    `[BUDGET] ${limit} effective tokens (cached input ~1/50). ` +
    'Estimate the work before starting; if it will exceed this budget, do not wait for a 100% stop — report `NEED +n: reason` at the next checkpoint. ' +
    'Stay within the brief\'s scope; do not broaden the task or add unrequested work — if more scope is needed, say so first. ' +
    'Stop anytime if it is not enough; report `NEED +n: reason` (the brain will budget_add and continue the same q). ' +
    'Checkpoints at 20/40/60/80/100%; at 80% deliver what OUT requires — file: current usable version; conclusion: conclusions + evidence + open items — and stop expanding scope; ' +
    'at 100% tools are blocked — stop with DONE or NEED +n: reason.'
  )
}

/** 严格 100% 软停时拒绝后续工具调用的明确文案（不打断正在执行的那一次工具）。 */
export function budgetStopToolRefusal(record) {
  const figures = budgetFiguresOf(record)
  return `[BUDGET] 100%: ${figures.text} — exhausted. Stop; no more tools; reply DONE or NEED +n: reason.`
}

/** 严格 100% 软停时给 worker 的下一步提示（允许纯文本汇报，不再调工具）。 */
export function budgetStopStepText(record) {
  const figures = budgetFiguresOf(record)
  return `[BUDGET] 100%: ${figures.text} — stop; reply DONE or NEED +n: reason (no more tools).`
}

/** 100% 软停后 60 秒仍未汇报时的协调者兜底告警（每 worker 一次）。 */
export function budgetStopAlertText(record) {
  if (record === undefined || record === null) return ''
  const id8 = String(record.childId ?? '').slice(0, 8)
  const figures = budgetFiguresOf(record)
  return `[BUDGET-ALERT] ${id8} over limit ${figures.used}/${figures.limit}: 100% soft stop, no DONE/NEED report in 60s — review, add budget, or decide.`
}

/** 把预算提示以空行接在正文末尾（原文逐字不改；空提示时原样返回）。 */
export function appendBudgetHint(text, record, options = {}) {
  const base = typeof text === 'string' ? text : ''
  const hint = budgetHintText(record, options)
  return hint === '' ? base : base === '' ? hint : `${base}\n\n${hint}`
}

/** Worker checkpoint text (20% steps; numbers and text freeze at each threshold). */
export function budgetReminderText(record, milestone) {
  if (record === undefined || record === null) return ''
  const step = Number.isFinite(milestone) ? milestone : workerMilestoneOf(record)
  const limit = Number.isInteger(record.tokenLimit) && record.tokenLimit > 0 ? record.tokenLimit : 0
  const segBase = Number.isInteger(record.segmentBase) && record.segmentBase > 0 ? record.segmentBase : 0
  const segAdd = Number.isInteger(record.segmentAdd) && record.segmentAdd > 0 ? record.segmentAdd : 0
  // Milestones are absolute token counts (20/40/60/80/100% of the initial limit, or
  // old limit + N for a segment added by budget_add); convert to the percentage used
  // for wording and branching so absolute values >= 100 are never mistaken for 100%.
  const pct = segAdd > 0 && segBase > 0
    ? Math.round(((step - segBase) / segAdd) * 100)
    : (limit > 0 ? Math.round((step / limit) * 100) : step)
  if (pct < 20) return ''
  const figures = budgetFiguresOf(record)
  const rem = Math.max(0, figures.limit - figures.used)
  const over = Math.max(0, figures.used - figures.limit)
  const balance = over > 0 ? `over by ${over}` : `${rem} left`
  const checkLine = ' Stop anytime with `NEED +n: reason` if more budget is needed.'
  if (pct >= 100) {
    return (
      `[BUDGET] 100%: ${figures.text} (${balance}). Stop; no more tools; reply DONE or ` +
      `NEED +n: reason.`
    )
  }
  if (pct >= 80) {
    return (
      `[BUDGET] ${pct}% checkpoint: ${figures.text} (${rem} left). Last 20%; ` +
      `deliver what OUT requires now — file: current usable version; conclusion: conclusions + evidence + open items — ` +
      `stop expanding scope. Without budget_add you are hard-stopped at 100%; ` +
      `else stop and report NEED +n: reason.${checkLine}`
    )
  }
  return (
    `[BUDGET] ${pct}% checkpoint: ${figures.text} (${rem} left). Pace; ${checkLine.trim()}`
  )
}

/**
 * Followup text sent to the coordinator when one worker reaches 3 100% soft
 * stops or its session tree reaches 10 (1.2.23; per-session bucket since 1.2.26);
 * this is a review reminder tied to the 100% soft-stop path.
 */
export function coordinatorWakeText(record, overCount = (Number.isInteger(record?.overLimitCount) ? record.overLimitCount : 0), totalCount = overLimitTotalOf(record)) {
  if (record === undefined || record === null) return ''
  const figures = budgetFiguresOf(record)
  const id8 = String(record.childId ?? '').slice(0, 8)
  const base = `[BUDGET-WAKE] ${id8} over limit ${figures.used}/${figures.limit} — worker stopped at 100% soft stop (${overCount} stops). Before adding budget, review: was the budget too conservative, or is the task direction/brief unclear or too big? Read its last report for what remains. Do not top up in small amounts and do not wait for a NEED. Cold resume re-reads the full history (a miss bills full price); a small add may be eaten before its first tool call — grant used+context+margin, or start a new worker.`
  const sessionWide = totalCount >= OVER_LIMIT_TOTAL_WARN
    ? ` Session over-limit stops: ${totalCount} — this is a pattern, not a one-off. Before dispatching more, review your recent dispatches: budgets too low, briefs too broad or unclear, or too many workers at once?`
    : ''
  return base + sessionWide
}

/** 当前要注入给 worker 的提醒文本（未越过/已撤下时为空串）。 */
export function budgetReminderOf(childSessionId) {
  const record = budgetOf(childSessionId)
  return record !== undefined && record.warned === true && typeof record.warnText === 'string'
    ? record.warnText
    : ''
}

/** 校验/处理一个入站事件；返回是否真的更新了某个预算记录（导出以便离线单测）。 */
export function handleBudgetSessionEvent(session, event) {
  try {
    const sessionId = typeof session?.id === 'string' && session.id !== ''
      ? session.id
      : (typeof session?.header?.id === 'string' ? session.header.id : '')
    if (sessionId === '') return undefined
    if (budgetOf(sessionId) === undefined) return undefined
    const type = event?.type
    if (type === 'assistant/message') {
      return noteBudgetModelCall(sessionId, event?.data?.usage)
    }
    if (type === 'tool/call') {
      return noteBudgetToolCall(sessionId)
    }
    return undefined
  } catch {
    return undefined
  }
}

/** 会话 id 读法（与其它模块同口径；agent.session.id 优先，退回 agent.id）。 */
function sessionIdOfAgent(agent) {
  try {
    const id = agent?.session?.id
    if (typeof id === 'string' && id !== '') return id
  } catch { /* ignore */ }
  try {
    const id = agent?.id
    if (typeof id === 'string' && id !== '') return id
  } catch { /* ignore */ }
  return ''
}

/**
 * profile 层插件入口。
 *
 * 只订阅事件、不改变任何工具/会话语义：
 *   · `session/event`：给已有预算记录的 worker 统计 `assistant/message` / `tool/call`，
 *     刷新 worker checkpoint 快照，并在超限且协调者 idle 时短唤醒协调者；
 *   · `subagent/start`：记下本轮 runId（展示/排查用）；
 *   · `agent/pre-step` / `agent/created`：兜底安装 worker 提醒快照、补唤醒协调者，并记 step（辅助展示）；必须 `return next()`；
 *   · `agent/disposed`：释放本模块在 agent scope 上注册的快照回调。
 */
export function apply(ctx, config) {
  if (config?.enabled === false) return

  const warnInstallFailed = new Set()
  const snapshots = new WeakMap()
  const stopAlertTimers = new Map()

  const warn = (message) => {
    const line = `blackpig-budget: ${message}`
    try { ctx.logger?.warn?.(line) } catch { /* ignore */ }
    // 与 shell-guard 同款：ctx.logger 运行期常无 exporter，console 才是可见通道。
    try { console.warn(line) } catch { /* ignore */ }
  }

  const agentsService = () => {
    try { return ctx.get?.('agents') } catch { return undefined }
  }
  const liveAgentOf = (childId) => {
    try {
      const agents = agentsService()
      return agents !== undefined && agents !== null && typeof agents.get === 'function'
        ? agents.get(childId)
        : undefined
    } catch {
      return undefined
    }
  }

  /** Build a user-role notice message (custom kind + form 'notice' so the host renders it as a notice) for waking the coordinator. */
  const noticeMessage = (text) => {
    let id
    try {
      id = globalThis.crypto?.randomUUID?.()
    } catch {
      id = undefined
    }
    if (typeof id !== 'string' || id === '') {
      id = `bp-budget-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
    }
    return { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'blackpig-budget', form: 'notice' } }
  }

  const clearStopAlertTimer = (childId) => {
    const timer = stopAlertTimers.get(childId)
    if (timer !== undefined) {
      clearTimeout(timer)
      stopAlertTimers.delete(childId)
      return true
    }
    return false
  }
  stopAlertClearers().add(clearStopAlertTimer)

  /**
   * 100% 严格软停：不打断正在执行的那一次工具调用（tools/pre-execute 只拦下一次），
   * 同时用 agent.steer（next-step）给 worker 一条允许纯文本汇报的下一步提示；
   * 60 秒兜底：仍未汇报（DONE/NEED）且 worker 未结束 → 向协调者发一次 [BUDGET-ALERT]。
   */
  const enforceStop = (record) => {
    if (record === undefined || record === null || !budgetOverLimit(record) || record.stopped === true) return false
    record.stopped = true
    record.stoppedAt = Date.now()
    record.stopAlerted = false
    record.hardStopText = budgetStopStepText(record)
    // 1.2.23: count this first transition into 100% soft stop; 3 per worker / 10 process-wide
    // triggers one coordinator review reminder and clears the reached counter.
    noteOverLimitStop(record)
    try { noteCapabilitySoftStop(String(record.childId ?? '')) } catch { /* 能力账本旁路，失败不影响软停 */ }
    // Pre-step equivalent for the stop notice: the existing required worker
    // snapshot carries the stop text into the worker's next request. The
    // agent.steer below wakes a live worker; the snapshot covers the case
    // where the worker is between turns / briefly not reachable.
    record.warnText = record.hardStopText
    record.warned = true
    record.updatedAt = Date.now()
    const childId = String(record.childId ?? '')
    const agent = liveAgentOf(childId)
    try {
      if (agent !== undefined && agent !== null && typeof agent.steer === 'function') {
        agent.steer({ role: 'user', content: [{ type: 'text', text: record.hardStopText }], source: { kind: 'user' } })
      }
    } catch (error) {
      warn(`100% stop steer failed for worker ${childId.slice(0, 8)}: ` +
        (error instanceof Error ? error.message : String(error)))
    }
    if (childId !== '') {
      clearStopAlertTimer(childId)
      const timer = setTimeout(() => {
        stopAlertTimers.delete(childId)
        if (record.stopAlerted === true || record.settled === true) return
        record.stopAlerted = true
        const rootId = typeof record.callerSessionId === 'string' ? record.callerSessionId : ''
        const rootAgent = rootId === '' ? undefined : liveAgentOf(rootId)
        try {
          if (rootAgent !== undefined && rootAgent !== null && typeof rootAgent.followup === 'function') {
            rootAgent.followup(noticeMessage(budgetStopAlertText(record)))
            record.updatedAt = Date.now()
          }
        } catch (error) {
          warn(`100% stop alert failed for worker ${childId.slice(0, 8)}: ` +
            (error instanceof Error ? error.message : String(error)))
        }
      }, BUDGET_STOP_ALERT_MS)
      timer.unref?.()
      stopAlertTimers.set(childId, timer)
    }
    return true
  }

  /**
   * 报告开头判据：只认首行（trim 后）行首的 DONE / NEED ±n / CAN-FINISH。
   * 不扫原始 JSON、工具输出或报告正文任意位置（正文里出现这些词不算汇报）。
   */
  const STOP_REPORT_HEAD = /^(?:DONE|NEED\s*[+-]?\d|CAN-FINISH)\b/
  const stopReportHeadOf = (text) => {
    if (typeof text !== 'string' || text === '') return ''
    return text.split(/\r?\n/).map((line) => line.trim()).find((line) => line !== '') ?? ''
  }
  /** assistant/message 事件只取 message 的 text 块；turn/end 等无 message 的事件返回空串。 */
  const assistantTextOfEvent = (event) => {
    try {
      const content = event?.data?.message?.content
      if (!Array.isArray(content)) return ''
      const texts = []
      for (const block of content) {
        if (block?.type === 'text' && typeof block.text === 'string') texts.push(block.text)
      }
      return texts.join('\n')
    } catch { return '' }
  }

  /** worker 汇报文本首行是 DONE / NEED / CAN-FINISH ⇒ 视为已响应 100% 软停，撤掉 60s 兜底。 */
  const noteStopReport = (record, text) => {
    if (record === undefined || record === null || record.stopped !== true) return false
    if (!STOP_REPORT_HEAD.test(stopReportHeadOf(text))) return false
    clearStopAlertTimer(String(record.childId ?? ''))
    record.updatedAt = Date.now()
    return true
  }

  /**
   * 1.2.23: at 3 stops for one worker or 10 in its session tree (per-session
   * bucket since 1.2.26), send the coordinator one review reminder (reusing
   * coordinatorWakeText) and clear the reached count(s) only after the
   * followup was actually delivered. A missing or offline coordinator is
   * retried from retryForAgent and agent/status.
   */
  const deliverOverLimitReview = (record) => {
    if (record === undefined || record === null) return false
    const overCount = Number.isInteger(record.overLimitCount) ? record.overLimitCount : 0
    const totalCount = overLimitTotalOf(record)
    if (overCount < OVER_LIMIT_WARN_COUNT && totalCount < OVER_LIMIT_TOTAL_WARN) return false
    const rootId = typeof record.callerSessionId === 'string' ? record.callerSessionId : ''
    if (rootId === '') return false
    const agent = liveAgentOf(rootId)
    if (agent === undefined || agent === null || typeof agent.followup !== 'function') {
      warn(`over-limit review for worker ${String(record.childId ?? '').slice(0, 8)} not delivered: coordinator not live`)
      return false
    }
    try {
      agent.followup(noticeMessage(coordinatorWakeText(record, overCount, totalCount)))
      // 达到阈值发出复查提醒后清零对应计数；未达阈值的另一项保留继续累计。
      record.overLimitCount = overCount >= OVER_LIMIT_WARN_COUNT ? 0 : overCount
      setOverLimitTotalOf(record, totalCount >= OVER_LIMIT_TOTAL_WARN ? 0 : totalCount)
      record.updatedAt = Date.now()
      return true
    } catch (error) {
      warn(`over-limit review for worker ${String(record.childId ?? '').slice(0, 8)} failed: ` +
        (error instanceof Error ? error.message : String(error)))
      return false
    }
  }

  /**
   * 1.2.23: count one worker 100% soft stop. Called only from enforceStop, which
   * itself is one-shot per stop (`record.stopped === true` guard), so repeated
   * hooks / events for the same stop do not count twice. `budget_add` resets
   * `stopped`, so a later 100% stop counts as a new one. `overLimitCount` is
   * never reset by addWorkerBudget; the session-tree bucket accumulates across
   * the coordinator's workers until 10 or a delivered reminder (1.2.26).
   */
  const noteOverLimitStop = (record) => {
    if (record === undefined || record === null) return false
    try {
      const overCount = (Number.isInteger(record.overLimitCount) ? record.overLimitCount : 0) + 1
      const totalCount = overLimitTotalOf(record) + 1
      record.overLimitCount = overCount
      setOverLimitTotalOf(record, totalCount)
      record.updatedAt = Date.now()
      if (overCount < OVER_LIMIT_WARN_COUNT && totalCount < OVER_LIMIT_TOTAL_WARN) return false
      return deliverOverLimitReview(record)
    } catch {
      return false
    }
  }

  /**
   * 在 agent 自己的 scope 上注册一个可撤回快照；同一 agent 可有多个 key（worker + coordinator）。
   * 快照 text 每次读传入的回调；worker 文本冻结在越线那一刻，故不会每轮刷新 snapshot。
   */
  const installSnapshot = (agent, key, contextName, contextOrder, readText) => {
    try {
      if (agent === null || typeof agent !== 'object') return false
      let entries = snapshots.get(agent)
      if (!(entries instanceof Map)) {
        entries = new Map()
        snapshots.set(agent, entries)
      }
      if (entries.has(key)) return true
      const scope = agent.ctx
      if (scope === undefined || scope === null || typeof scope.inject !== 'function') return false
      const fiber = scope.inject(['systemPrompt'], (agentScope) => {
        agentScope.systemPrompt.context({
          name: contextName,
          order: contextOrder,
          required: true,
          interpolate: false,
          text: readText,
        })
      })
      entries.set(key, fiber)
      return true
    } catch (error) {
      if (!warnInstallFailed.has(key)) {
        warnInstallFailed.add(key)
        warn(`installing the ${key} snapshot failed: ` +
          (error instanceof Error ? error.message : String(error)))
      }
      return false
    }
  }

  const releaseSnapshot = (agent) => {
    const entries = snapshots.get(agent)
    if (!(entries instanceof Map)) return
    snapshots.delete(agent)
    for (const fiber of entries.values()) {
      try { fiber?.dispose?.() } catch { /* ignore */ }
    }
  }

  const installWorkerSnapshot = (agent, childId) =>
    installSnapshot(agent, `worker:${childId}`, BUDGET_CONTEXT_NAME, BUDGET_CONTEXT_ORDER,
      () => budgetReminderOf(childId))

  const recordsOfCoordinator = (rootId) => {
    const list = []
    if (typeof rootId !== 'string' || rootId === '') return list
    try {
      for (const record of budgetState().workers.values()) {
        if (record?.callerSessionId === rootId) list.push(record)
      }
    } catch { /* ignore */ }
    return list
  }

  /** Worker reached a new 20% checkpoint → refresh the one replaceable snapshot. */
  const tryInstallWarning = (agent, childId) => {
    const record = budgetOf(childId)
    if (record === undefined || record.settled === true) return false
    const fresh = budgetNewMilestones(record)
    if (fresh.length === 0) return false
    if (agent === undefined || agent === null) {
      record.warnPending = true
      return false
    }
    if (installWorkerSnapshot(agent, childId) !== true) return false
    const hit = Array.isArray(record.milestonesHit) ? record.milestonesHit : []
    for (const milestone of fresh) {
      hit.push(milestone)
      record.warnText = budgetReminderText(record, milestone)
      record.warned = true
      record.workerMilestone = milestone
    }
    record.milestonesHit = hit
    record.warnPending = false
    record.updatedAt = Date.now()
    if (budgetOverLimit(record)) enforceStop(record)
    return true
  }

  try {
    ctx.on('session/event', (session, event) => {
      try {
        const type = event?.type
        if (type !== 'assistant/message' && type !== 'tool/call' && type !== 'turn/end') return
        const record = handleBudgetSessionEvent(session, event)
        if (record === undefined) return
        const childId = typeof record.childId === 'string' ? record.childId : ''
        if (childId === '') return
        if (type === 'assistant/message') {
          try {
            const parts = tokenPartsOfUsage(event?.data?.usage)
            noteCapabilityModelOutput(childId, parts?.output ?? 0, Date.now())
          } catch { /* 速度旁路失败不影响预算 */ }
        }
        const agent = liveAgentOf(childId)
        // 先在 worker scope 上把（文本为空的）快照位装好：越过阈值时只需翻转文本，
        // 不用赌「当时能不能拿到 agent」；文本仍只在越过那一刻冻结，不会每轮变化。
        if (agent !== undefined && agent !== null) installWorkerSnapshot(agent, childId)
        if (type === 'turn/end') {
          noteStopReport(record, assistantTextOfEvent(event))
          if (record.stopped === true) {
            clearStopAlertTimer(childId)
            record.updatedAt = Date.now()
          }
          return
        }
        tryInstallWarning(agent, childId)
        if (budgetOverLimit(record)) {
          enforceStop(record)
          noteStopReport(record, assistantTextOfEvent(event))
        }
      } catch (error) {
        warn(`handling session/event failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  } catch (error) {
    warn(`could not subscribe to session/event: ${error instanceof Error ? error.message : String(error)}`)
  }

  // 1.2.22 严格 100% 软停：当前正在执行的那一次工具调用不打断；
  // tools/pre-execute 在下一次工具调用前拦截，要求停下汇报且不再给工具结果。
  try {
    ctx.on('tools/pre-execute', async (payload, next) => {
      try {
        const agent = payload?.agent
        const childId = sessionIdOfAgent(agent)
        const record = childId === '' ? undefined : budgetOf(childId)
        if (record !== undefined && budgetOverLimit(record)) {
          enforceStop(record)
          return {
            kind: 'deny',
            reason: budgetStopToolRefusal(record),
            message: budgetStopToolRefusal(record),
          }
        }
      } catch { /* 判定失败不拦工具 */ }
      return typeof next === 'function' ? await next() : undefined
    })
  } catch (error) {
    warn(`could not subscribe to tools/pre-execute: ${error instanceof Error ? error.message : String(error)}`)
  }

  try {
    ctx.on('subagent/start', (info) => {
      try {
        if (typeof info?.id === 'string' && typeof info?.runId === 'string') {
          noteBudgetRound(info.id, info.runId)
        }
      } catch { /* ignore */ }
    })
  } catch { /* 轮次只用于展示，订阅失败不影响计数 */ }

  try {
    ctx.on('subagent/end', (info) => {
      try {
        const childId = typeof info?.id === 'string' ? info.id : ''
        if (childId === '') return
        const record = budgetOf(childId)
        settleWorkerBudget(childId)
        if (record === undefined) return
        noteStopReport(record, String(info?.report ?? info?.text ?? ''))
        clearStopAlertTimer(childId)
      } catch { /* ignore */ }
    })
  } catch { /* ignore */ }

  /** 兜底：事件当时没拿到 agent（或根协调者还没出现）时，下一步前再试一次。 */
  const retryForAgent = (agent) => {
    const sessionId = sessionIdOfAgent(agent)
    if (sessionId === '') return
    const record = budgetOf(sessionId)
    if (record !== undefined) {
      installWorkerSnapshot(agent, sessionId)
      tryInstallWarning(agent, sessionId)
      if (budgetOverLimit(record)) enforceStop(record)
    }
    const coordinatorRecords = recordsOfCoordinator(sessionId)
    if (coordinatorRecords.length > 0) {
      for (const coordinatorRecord of coordinatorRecords) {
        deliverOverLimitReview(coordinatorRecord)
      }
    }
  }

  try {
    ctx.on('agent/pre-step', async (payload, next) => {
      try {
        const agent = payload?.agent
        const childId = sessionIdOfAgent(agent)
        if (childId !== '') {
          const record = budgetOf(childId)
          if (record !== undefined) {
            noteBudgetStep(childId)
            try { noteCapabilityStepStart(childId, Date.now()) } catch { /* 速度旁路 */ }
          }
          retryForAgent(agent)
        }
      } catch { /* ignore */ }
      return typeof next === 'function' ? await next() : undefined
    })
  } catch { /* 订阅失败不影响计数；提醒可能稍后由下次事件装上 */ }

  try {
    ctx.on('agent/created', (payload) => {
      try {
        const agent = payload?.agent
        const childId = sessionIdOfAgent(agent)
        if (childId === '') return
        retryForAgent(agent)
      } catch { /* ignore */ }
    })
  } catch { /* ignore */ }

  try {
    ctx.on('agent/disposed', (payload) => {
      try {
        releaseSnapshot(payload?.agent)
        const disposedId = sessionIdOfAgent(payload?.agent)
        if (disposedId !== '') {
          const record = budgetOf(disposedId)
          settleWorkerBudget(disposedId)
          if (record !== undefined) {
            noteStopReport(record, '')
            clearStopAlertTimer(disposedId)
          }
        }
      } catch { /* ignore */ }
    })
  } catch { /* ignore */ }

  try {
    ctx.on('agent/status', (payload) => {
      try {
        if (payload?.status !== 'idle') return
        const rootId = sessionIdOfAgent(payload?.agent)
        if (rootId === '') return
        const selfRecord = budgetOf(rootId)
        if (selfRecord !== undefined && budgetOverLimit(selfRecord)) enforceStop(selfRecord)
        if (selfRecord !== undefined) deliverOverLimitReview(selfRecord)
        for (const record of recordsOfCoordinator(rootId)) {
          if (budgetOverLimit(record)) enforceStop(record)
          deliverOverLimitReview(record)
        }
      } catch { /* ignore */ }
    })
  } catch { /* ignore */ }

}
