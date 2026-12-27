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
 *   · **worker checkpoint 与超限唤醒协调者**：worker 在 20/40/60/80/100% 各刷新同一可撤回
 *     runtime-context 快照；根协调者（`callerSessionId`）不再常驻预算快照，只在 worker
 *     达到/超过额度且协调者 idle 时用 followup 短唤醒一次（每个 worker 每预算周期一次），
 *     要求先做 BUDGET CHECK 再决定追加或收尾。**绝不自动停止 / 截断 / 中断 / 降级任何调用**。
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

/** Cordis 插件名。 */
export const name = 'blackpig-budget'

/** 近限阈值（80%，仅用于状态展示 near-limit）。 */
export const BUDGET_WARN_RATIO = 0.8

/** 显式 `token_limit` 的上限（正整数的合法范围 1..BUDGET_TOKEN_LIMIT_MAX）。 */
export const BUDGET_TOKEN_LIMIT_MAX = 1000000000

/** 缓存命中折算率：cacheRead 按 2%（= 1/50）计入有效 token。 */
export const CACHE_READ_RATIO = 0.02

/** 同一 worker 累计被超限唤醒达到该次数时，唤醒文本追加一句反思提醒。 */
export const OVER_LIMIT_WARN_COUNT = 3

/** 本进程内所有 worker 累计超限唤醒达到该次数时，唤醒文本追加一次全局反思提醒。 */
export const OVER_LIMIT_TOTAL_WARN = 10

/** 发出 BUDGET CHECK 后等待回复的时长；超时仍未收到回复则向协调者报警一次。 */
export const BUDGET_CHECK_TIMEOUT_MS = 180000

/** 自动 BUDGET CHECK 的重试上限（每次异步重发都重新检查超限与 worker 在线）。 */
export const BUDGET_CHECK_MAX_ATTEMPTS = 3

/** 非法预算参数的机器可读拒绝码。 */
export const BUDGET_INVALID = 'budget-invalid'

/** 单个状态的最大条目数（防止长期运行内存无限长）。 */
export const BUDGET_WORKERS_MAX = 256

/** worker runtime-context 快照名 / 顺序（与 shell 提示 1015 分开）。 */
export const BUDGET_CONTEXT_NAME = 'blackpig-budget'
export const BUDGET_CONTEXT_ORDER = 1017

/** 进程内状态键（与其它模块一起用 Symbol.for，HMR 重载也不丢状态）。v2：token_limit 显式额度形状。 */
export const BUDGET_STATE_KEY = Symbol.for('dsh-blackpig-mode:budget:v2')

/** 取得进程内预算状态（形状不对就重建）。 */
function budgetState() {
  const bag = globalThis
  let state = bag[BUDGET_STATE_KEY]
  if (state === null || typeof state !== 'object' || !(state.workers instanceof Map)) {
    state = { workers: new Map(), overLimitTotal: 0 }
    bag[BUDGET_STATE_KEY] = state
  }
  if (!Number.isInteger(state.overLimitTotal)) state.overLimitTotal = 0
  return state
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
  record.reminderAttempts = 0
  record.reminderSent = false
  record.reminderError = ''
  record.budgetCheckPending = false
  record.budgetAlerted = false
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
    coordWoken: false,
    overLimitCount: 0,
    reminderAttempts: 0,
    reminderSent: false,
    reminderError: '',
    budgetCheckPending: false,
    budgetAlerted: false,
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
  record.tokenLimit += add
  // 新额度 = 旧额度 + 新增（已用 tokens 保留）。这是一段新的软预算阶段：worker 侧
  // checkpoint 去重状态与协调者唤醒标记归零；追加后若仍超限，下一次空闲检查可再次
  // 短唤醒协调者；若未超限则不唤醒。add=0/非法时不重置任何状态（记录原样返回）。
  record.warned = false
  record.warnPending = false
  record.warnText = ''
  record.workerMilestone = 0
  record.coordWoken = false
  record.reminderAttempts = 0
  record.reminderSent = false
  record.reminderError = ''
  record.budgetCheckPending = false
  record.budgetAlerted = false
  record.settled = false
  record.settledAt = 0
  record.updatedAt = Date.now()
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
  record.coordWoken = false
  record.overLimitCount = 0
  record.reminderAttempts = 0
  record.reminderSent = false
  record.reminderError = ''
  record.budgetCheckPending = false
  record.budgetAlerted = false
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
      'no new scope; deliver the final report before the limit.'
    : ''
  const figures = budgetFiguresOf(record)
  return (
    `[BUDGET] Soft budget ${figures.text} (${rem} left). ` +
    'Soft guidance, not a hard cap: near or over the limit, wrap up with concrete results and remaining gaps; ' +
    `ask for more in your report - you cannot raise it yourself.${granted}`
  )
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
  if (step < 20) return ''
  const figures = budgetFiguresOf(record)
  const rem = Math.max(0, figures.limit - figures.used)
  const over = Math.max(0, figures.used - figures.limit)
  const balance = over > 0 ? `over by ${over}` : `${rem} left`
  const checkLine = ' Over your limit you will be auto-asked for a BUDGET CHECK: answer DONE / CAN-FINISH yes|no / NEED +n / WHY / CUT.'
  if (step >= 100) {
    return (
      `[BUDGET] 100% checkpoint: ${figures.text} (${balance}). Soft limit; wrap up now with results and ` +
      `remaining gaps, or ask for more.${checkLine}`
    )
  }
  if (step >= 80) {
    return (
      `[BUDGET] ${step}% checkpoint: ${figures.text} (${rem} left). Soft limit; wrap up soon with results and ` +
      `remaining gaps, or ask for more.${checkLine}`
    )
  }
  return (
    `[BUDGET] ${step}% checkpoint: ${figures.text} (${rem} left). Soft limit; pace the work; ` +
    `ask for more in your report if needed.${checkLine}`
  )
}

/** Worker-side forced BUDGET CHECK text (sent when the worker is over limit and live). */
export function autoBudgetCheckText(record) {
  if (record === undefined || record === null) return ''
  const figures = budgetFiguresOf(record)
  const over = Math.max(0, figures.used - figures.limit)
  const overNote = over > 0 ? ` (over ${over})` : ''
  return `[BUDGET CHECK] Over limit ${figures.used}/${figures.limit}${overNote}.`
    + ' Reply now (≤6 lines): DONE / CAN-FINISH yes|no / NEED +n / WHY / CUT.'
}

/** Coordinator-side alert when a sent BUDGET CHECK never got a reply. */
export function budgetAlertText(record) {
  if (record === undefined || record === null) return ''
  const figures = budgetFiguresOf(record)
  const id8 = String(record.childId ?? '').slice(0, 8)
  return `[BUDGET-ALERT] ${id8} over limit ${figures.used}/${figures.limit}: no BUDGET CHECK reply — review, ask, or decide.`
}

/** Followup text sent once per worker when it reaches/overruns its soft limit. */
export function coordinatorWakeText(record, overCount = (Number.isInteger(record?.overLimitCount) ? record.overLimitCount : 0), totalCount = budgetState().overLimitTotal, check = null) {
  if (record === undefined || record === null) return ''
  const figures = budgetFiguresOf(record)
  const id8 = String(record.childId ?? '').slice(0, 8)
  const verdict = check === null
    ? 'Ask for a BUDGET CHECK before adding budget.'
    : `auto BUDGET CHECK failed (${String(check.reason ?? 'send failed')}) — ask it yourself.`
  const base = `[BUDGET-WAKE] ${id8} over limit ${figures.used}/${figures.limit}: ${verdict}`
  const repeated = overCount >= OVER_LIMIT_WARN_COUNT
    ? ` Over-limit ×${overCount} — reconsider budget estimate or split the brief.`
    : ''
  const sessionWide = totalCount >= OVER_LIMIT_TOTAL_WARN
    ? ` Session over-limit wakes: ${totalCount} — reconsider dispatch strategy/budget.`
    : ''
  return base + repeated + sessionWide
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
  const budgetCheckTimers = new Map()
  const pendingCheck = new Map()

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

  /** Build a normal user-role followup message for waking the coordinator. */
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
    return { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
  }

  /** worker 在线时强制发一次 BUDGET CHECK（每预算周期至多一次；失败记录原因，不吞）。 */
  const ensureAutoBudgetCheck = (record, allowAttempt = true) => {
    if (record === undefined || record === null || !budgetOverLimit(record)) return false
    if (record.reminderSent === true) return true
    const childId = typeof record.childId === 'string' ? record.childId : ''
    if (allowAttempt !== true) {
      if (record.reminderError === '') {
        record.reminderError = 'worker settled before BUDGET CHECK could be sent'
        warn(`budget check not sent to worker ${childId.slice(0, 8)}: worker already settled`)
      }
      return false
    }
    const attempts = Number.isInteger(record.reminderAttempts) ? record.reminderAttempts : 0
    if (attempts >= BUDGET_CHECK_MAX_ATTEMPTS) return false
    const agent = childId === '' ? undefined : liveAgentOf(childId)
    if (agent === undefined || agent === null || typeof agent.followup !== 'function') {
      record.reminderError = 'worker not live'
      warn(`budget check not sent to worker ${childId.slice(0, 8)}: worker not live`)
      return false
    }
    record.reminderAttempts = attempts + 1
    record.updatedAt = Date.now()
    try {
      agent.followup(noticeMessage(autoBudgetCheckText(record)))
      record.reminderSent = true
      record.reminderError = ''
      record.budgetCheckPending = true
      record.budgetAlerted = false
      record.updatedAt = Date.now()
      const timer = setTimeout(() => { budgetAlert(record, 'timeout') }, BUDGET_CHECK_TIMEOUT_MS)
      timer.unref?.()
      budgetCheckTimers.set(childId, timer)
      return true
    } catch (error) {
      record.reminderError = error instanceof Error ? error.message : String(error)
      warn(`budget check send failed for worker ${childId.slice(0, 8)}: ${record.reminderError}`)
      return false
    }
  }

  /** 把自动 BUDGET CHECK 延迟到当前事件回调之外（避免与宿主 session append 发布重入）。 */
  const scheduleCheckAndWake = (record) => {
    if (record === undefined || record === null) return
    const childId = typeof record.childId === 'string' ? record.childId : ''
    if (childId === '' || pendingCheck.has(childId)) {
      wakeCoordinatorIfIdle(record)
      return
    }
    const timer = setTimeout(() => {
      pendingCheck.delete(childId)
      try {
        ensureAutoBudgetCheck(record)
        wakeCoordinatorIfIdle(record)
      } catch (error) {
        warn(`deferred budget check failed for worker ${childId.slice(0, 8)}: ` +
          (error instanceof Error ? error.message : String(error)))
      }
    }, 0)
    timer.unref?.()
    pendingCheck.set(childId, timer)
  }

  /** worker 会话里出现带 DONE/CAN-FINISH/NEED 的回复 ⇒ 视为已回 BUDGET CHECK，撤销 pending 与超时报警。 */
  const noteBudgetCheckReply = (record, event) => {
    if (record === undefined || record === null || record.budgetCheckPending !== true) return false
    let text = ''
    try { text = JSON.stringify(event?.data ?? {}) } catch { text = '' }
    if (!/CAN-FINISH|NEED\s*[+-]?\d|DONE\b/.test(text)) return false
    clearCheckTimer(record.childId)
    record.budgetCheckPending = false
    record.updatedAt = Date.now()
    return true
  }

  /** 向协调者报警一次（仅在 BUDGET CHECK 待回复且尚未报警时；失败不循环）。 */
  const budgetAlert = (record, why) => {
    if (record === undefined || record === null) return false
    if (record.budgetAlerted === true || record.budgetCheckPending !== true) return false
    clearCheckTimer(record.childId)
    record.budgetCheckPending = false
    record.budgetAlerted = true
    record.updatedAt = Date.now()
    const rootId = typeof record.callerSessionId === 'string' ? record.callerSessionId : ''
    const agent = rootId === '' ? undefined : liveAgentOf(rootId)
    const id8 = String(record.childId ?? '').slice(0, 8)
    if (agent === undefined || agent === null || typeof agent.followup !== 'function') {
      warn(`budget alert for worker ${id8} not delivered (${why}): coordinator not live`)
      return false
    }
    try {
      agent.followup(noticeMessage(budgetAlertText(record)))
      return true
    } catch (error) {
      warn(`budget alert for worker ${id8} failed (${why}): ` +
        (error instanceof Error ? error.message : String(error)))
      return false
    }
  }

  const clearCheckTimer = (childId) => {
    const timer = budgetCheckTimers.get(childId)
    if (timer !== undefined) {
      clearTimeout(timer)
      budgetCheckTimers.delete(childId)
    }
  }

  /**
   * Wake an idle coordinator once per worker per budget cycle when usage
   * reaches/overruns the soft limit — INCLUDING a worker that already
   * settled (short-lived worker path): `coordWoken` alone dedupes the cycle.
   * An offline or busy coordinator is retried when it appears or returns to
   * idle; `budget_add` resets `coordWoken` so a later overrun wakes again.
   * A successfully auto-sent BUDGET CHECK needs NO coordinator wake: the
   * worker's reply carries the verdict, and a missing reply is handled by
   * the timeout `[BUDGET-ALERT]`. Only a failed send or a pending send
   * (scheduled check still in flight) changes the wake decision here.
   * When the check could not be sent because the worker is gone
   * (`worker not live` / settled), the coordinator is NOT woken at all —
   * the worker's report is already on its way; only internal state records it.
   */
  const wakeCoordinatorIfIdle = (record) => {
    if (record === undefined || record === null) return false
    if (record.coordWoken === true || !budgetOverLimit(record)) return false
    if (record.reminderSent === true) return false
    const pendingId = typeof record.childId === 'string' ? record.childId : ''
    if (pendingId !== '' && pendingCheck.has(pendingId)) return false
    const failReason = String(record.reminderError ?? '')
    if (failReason === '' || failReason === 'worker not live' || failReason.startsWith('worker settled')) return false
    const rootId = typeof record.callerSessionId === 'string' ? record.callerSessionId : ''
    if (rootId === '') return false
    const agent = liveAgentOf(rootId)
    if (agent === undefined || agent === null || typeof agent.followup !== 'function') return false
    try {
      const state = agent?.ctx?.fiber?.state
      if (state === 4 || state === 5) return false
    } catch { /* ignore */ }
    let status
    try { status = agent.status } catch { return false }
    if (status !== 'idle') return false
    try {
      const overCount = (Number.isInteger(record.overLimitCount) ? record.overLimitCount : 0) + 1
      const totalCount = budgetState().overLimitTotal + 1
      const check = {
        sent: record.reminderSent === true,
        reason: String(record.reminderError ?? '') || 'worker not live',
      }
      agent.followup(noticeMessage(coordinatorWakeText(record, overCount, totalCount, check)))
      // 达到阈值发出反思提醒后清零重新计数：单 worker 与全局各自按整轮阈值循环。
      record.overLimitCount = overCount >= OVER_LIMIT_WARN_COUNT ? 0 : overCount
      budgetState().overLimitTotal = totalCount >= OVER_LIMIT_TOTAL_WARN ? 0 : totalCount
    } catch (error) {
      warn(`budget wakeup failed for worker ${String(record.childId ?? '').slice(0, 8)}: ` +
        (error instanceof Error ? error.message : String(error)))
      return false
    }
    record.coordWoken = true
    record.updatedAt = Date.now()
    return true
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
    const milestone = workerMilestoneOf(record)
    if (milestone < 20) return false
    if (record.warned === true && record.workerMilestone === milestone) return false
    if (record.warnPending !== true) {
      record.warnPending = true
      record.updatedAt = Date.now()
    }
    if (agent === undefined || agent === null) return false
    if (installWorkerSnapshot(agent, childId) !== true) return false
    record.warnText = budgetReminderText(record, milestone)
    record.warned = true
    record.workerMilestone = milestone
    record.warnPending = false
    record.updatedAt = Date.now()
    return true
  }

  try {
    ctx.on('session/event', (session, event) => {
      try {
        const type = event?.type
        if (type !== 'assistant/message' && type !== 'tool/call') return
        const record = handleBudgetSessionEvent(session, event)
        if (record === undefined) return
        const childId = typeof record.childId === 'string' ? record.childId : ''
        if (childId === '') return
        const agent = liveAgentOf(childId)
        // 先在 worker scope 上把（文本为空的）快照位装好：越过阈值时只需翻转文本，
        // 不用赌「当时能不能拿到 agent」；文本仍只在越过那一刻冻结，不会每轮变化。
        if (agent !== undefined && agent !== null) installWorkerSnapshot(agent, childId)
        tryInstallWarning(agent, childId)
        noteBudgetCheckReply(record, event)
        scheduleCheckAndWake(record)
      } catch (error) {
        warn(`handling session/event failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  } catch (error) {
    warn(`could not subscribe to session/event: ${error instanceof Error ? error.message : String(error)}`)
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
        ensureAutoBudgetCheck(record, false)
        wakeCoordinatorIfIdle(record)
        if (record.budgetCheckPending === true && record.budgetAlerted !== true) {
          let evidenceText = ''
          try { evidenceText = JSON.stringify(info ?? {}) } catch { evidenceText = '' }
          if (/CAN-FINISH|NEED|DONE/.test(evidenceText)) {
            clearCheckTimer(childId)
            record.budgetCheckPending = false
            record.updatedAt = Date.now()
          } else {
            budgetAlert(record, 'settled without BUDGET CHECK reply')
          }
        }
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
      scheduleCheckAndWake(record)
    }
    const coordinatorRecords = recordsOfCoordinator(sessionId)
    if (coordinatorRecords.length > 0) {
      for (const coordinatorRecord of coordinatorRecords) wakeCoordinatorIfIdle(coordinatorRecord)
    }
  }

  try {
    ctx.on('agent/pre-step', async (payload, next) => {
      try {
        const agent = payload?.agent
        const childId = sessionIdOfAgent(agent)
        if (childId !== '') {
          const record = budgetOf(childId)
          if (record !== undefined) noteBudgetStep(childId)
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
        if (sessionIdOfAgent(agent) !== '') retryForAgent(agent)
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
            ensureAutoBudgetCheck(record, false)
            wakeCoordinatorIfIdle(record)
            if (record.budgetCheckPending === true && record.budgetAlerted !== true) {
              budgetAlert(record, 'worker disposed without BUDGET CHECK reply')
            }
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
        if (selfRecord !== undefined) scheduleCheckAndWake(selfRecord)
        for (const record of recordsOfCoordinator(rootId)) wakeCoordinatorIfIdle(record)
      } catch { /* ignore */ }
    })
  } catch { /* ignore */ }

}
