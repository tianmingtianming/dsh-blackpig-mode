/**
 * blackpig-budget — 按 worker 统计「软预算」：模型调用次数 / 工具调用次数（token 可见则顺带记录）。
 *
 * 设计要点（2026-12-25）：
 *   · **软引导，不是硬上限**：本模块绝不停止、截断、中断或降级任何调用；
 *     只在越过粗阈值（默认 80%）时给运行中的 worker 一条**一次**的可撤回 runtime-context 提醒。
 *   · **不建新持久台账**：额度与计数只在进程内（`globalThis[Symbol.for(...)]`），
 *     key 是 childSessionId；重启即遗忘（不把它写进 missions / worklog / 新文件）。
 *   · **计数来源**：profile 层监听 `session/event` —— `assistant/message` 记一次模型调用并
 *     从 `event.data.usage` 累加 input/cacheRead/cacheWrite/output token；
 *     `tool/call` 记一次工具调用。拿不到 usage 就只记调用次数，token 不造假。
 *   · **提醒注入**：阈值首次越过时，在该 worker 自己的 agent scope 上注册一个同名
 *     runtime-context 快照（`name: blackpig-budget`，text 在越过时冻结，不随每次事件变化，
 *     所以不产生 snapshot churn，也不每轮报数）。`agent/pre-step` 只是安装失败后的兜底重试；
 *     任何瀑布监听都 `return next()`。无可用注入通道时只 warn，不假装投递。
 *   · **追加额度**：`blackpig_send_to_subagent` 的 `budget_add` 是**追加**到现有上限，
 *     不清零已用计数；写入成功才生效；追加成功会清掉旧提醒文本（一条新额度提示随消息
 *     正文下发给 worker），并允许新额度下越过阈值时再提醒一次。
 *
 * 本模块同时是纯叶子（导出的校验/状态/格式化函数可单测）和一个 profile 层插件（`apply`）。
 * 只依赖 Cordis 的公开事件与 `systemPrompt.context()`；不读写任何磁盘文件，不改宿主。
 */

/** Cordis 插件名。 */
export const name = 'blackpig-budget'

/** 默认起步额度（保守固定值；不按 task_type / 历史统计估算）。 */
export const DEFAULT_BUDGET_MODEL_CALLS = 8
export const DEFAULT_BUDGET_TOOL_CALLS = 24

/** 临界阈值（粗阈值 80%）。 */
export const BUDGET_WARN_RATIO = 0.8

/** 参数上限（每次传入的单个上限上限值；非法值在副作用前拒绝）。 */
export const BUDGET_LIMIT_MAX = 10000

/** 非法预算参数的机器可读拒绝码。 */
export const BUDGET_INVALID = 'budget-invalid'

/** 单个状态的最大条目数（防止长期运行内存无限长）。 */
export const BUDGET_WORKERS_MAX = 256

/** worker runtime-context 快照名 / 顺序（与 shell 提示 1015 分开）。 */
export const BUDGET_CONTEXT_NAME = 'blackpig-budget'
export const BUDGET_CONTEXT_ORDER = 1017

/** 进程内状态键（与其它模块一起用 Symbol.for，HMR 重载也不丢状态）。 */
export const BUDGET_STATE_KEY = Symbol.for('dsh-blackpig-mode:budget:v1')

/** 取得进程内预算状态（形状不对就重建）。 */
function budgetState() {
  const bag = globalThis
  let state = bag[BUDGET_STATE_KEY]
  if (state === null || typeof state !== 'object' || !(state.workers instanceof Map)) {
    state = { workers: new Map() }
    bag[BUDGET_STATE_KEY] = state
  }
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
  record.updatedAt = Date.now()
  return true
}

/**
 * 校验一个预算对象（`budget` / `budget_add`）。
 *
 * @param raw - 原始入参。
 * @param label - `budget` 或 `budget_add`（错误文案里点名）。
 * @param initial - true = 未给的字段落到默认额度；false = 未给的字段不追加。
 * @returns `{ ok: true, modelCalls, toolCalls }` 或 `{ ok: false, code, message }`。
 */
function parseBudgetObject(raw, label, initial) {
  const defaults = initial
    ? { modelCalls: DEFAULT_BUDGET_MODEL_CALLS, toolCalls: DEFAULT_BUDGET_TOOL_CALLS }
    : { modelCalls: 0, toolCalls: 0 }
  if (raw === undefined) {
    return { ok: true, ...defaults, present: false }
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      code: BUDGET_INVALID,
      message:
        `${label} must be an object with only optional positive integer fields model_calls and tool_calls ` +
        `(1..${BUDGET_LIMIT_MAX}); received ${JSON.stringify(raw)}. Nothing was dispatched or sent.`,
    }
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'model_calls' && key !== 'tool_calls') {
      return {
        ok: false,
        code: BUDGET_INVALID,
        message:
          `${label} has an unknown field ${JSON.stringify(key)}; only model_calls and tool_calls are allowed. ` +
          'Nothing was dispatched or sent.',
      }
    }
  }
  const readLimit = (field, fallback) => {
    const value = raw[field]
    if (value === undefined) return { ok: true, value: fallback }
    if (!Number.isInteger(value) || value < 1 || value > BUDGET_LIMIT_MAX) {
      return {
        ok: false,
        code: BUDGET_INVALID,
        message:
          `${label}.${field} must be an integer from 1 to ${BUDGET_LIMIT_MAX}; received ${JSON.stringify(value)}. ` +
          'Nothing was dispatched or sent.',
      }
    }
    return { ok: true, value }
  }
  const model = readLimit('model_calls', defaults.modelCalls)
  if (model.ok !== true) return model
  const tool = readLimit('tool_calls', defaults.toolCalls)
  if (tool.ok !== true) return tool
  return { ok: true, modelCalls: model.value, toolCalls: tool.value, present: true }
}

/** 校验起步预算参数 `budget`（缺省用固定默认额度）。 */
export function normalizeBudget(raw) {
  return parseBudgetObject(raw, 'budget', true)
}

/** 校验追加预算参数 `budget_add`（缺省 = 不追加；显式给的字段必须是正整数）。 */
export function normalizeBudgetAdd(raw) {
  return parseBudgetObject(raw, 'budget_add', false)
}

/** 内部：构造一条预算记录（不写状态）。 */
function makeRecord({ childId, callerSessionId, task, roundId, modelCalls, toolCalls }) {
  const now = Date.now()
  return {
    childId,
    callerSessionId: typeof callerSessionId === 'string' ? callerSessionId : '',
    task: typeof task === 'string' ? task : '',
    roundId: typeof roundId === 'string' ? roundId : '',
    modelLimit: Number.isInteger(modelCalls) && modelCalls > 0 ? modelCalls : DEFAULT_BUDGET_MODEL_CALLS,
    toolLimit: Number.isInteger(toolCalls) && toolCalls > 0 ? toolCalls : DEFAULT_BUDGET_TOOL_CALLS,
    modelUsed: 0,
    toolUsed: 0,
    tokens: 0,
    usageCalls: 0,
    warned: false,
    warnPending: false,
    warnText: '',
    createdAt: now,
    updatedAt: now,
  }
}

/** 供派活前预览用：未绑定 childId 的初始预算记录（用于追加英文 brief 提示）。 */
export function initialBudgetRecord({ modelCalls, toolCalls } = {}) {
  return makeRecord({ childId: '', modelCalls, toolCalls })
}

/**
 * 派活成功时建立（或重置）一个 worker 的预算记录。重置旧记录是「本次派活起步额度」的语义；
 * 返工/续派请用 `addWorkerBudget()`，它不会清零已用计数。
 *
 * @returns 预算记录。
 */
export function beginWorkerBudget({ childId, callerSessionId, task, roundId, modelCalls, toolCalls } = {}) {
  const id = typeof childId === 'string' ? childId : ''
  if (id === '') return undefined
  const bag = budgetState()
  const record = makeRecord({ childId: id, callerSessionId, task, roundId, modelCalls, toolCalls })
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
 * 追加预算（不重置已用计数）。成功返回更新后的记录；worker 没有预算记录时返回 undefined
 * （调用方决定是拒绝/降级还是重新建一条；正常派活链路一定有记录）。
 */
export function addWorkerBudget({ childId, modelAdd = 0, toolAdd = 0 } = {}) {
  const record = budgetOf(childId)
  if (record === undefined) return undefined
  const addM = Number.isInteger(modelAdd) && modelAdd > 0 ? modelAdd : 0
  const addT = Number.isInteger(toolAdd) && toolAdd > 0 ? toolAdd : 0
  if (addM === 0 && addT === 0) return record
  record.modelLimit += addM
  record.toolLimit += addT
  // 新额度是一段新的软预算：旧提醒文本撤下（追加后的新余额随 brief 正文下发），
  // 允许新额度下再次越过阈值时给一次新提醒。已用计数绝不清零。
  record.warned = false
  record.warnPending = false
  record.warnText = ''
  record.updatedAt = Date.now()
  return record
}

/** 从 usage 对象取可累加的 token（只认有限非负数；一个都没有返回 undefined）。 */
export function tokenSumOfUsage(usage) {
  if (usage === null || typeof usage !== 'object' || Array.isArray(usage)) return undefined
  let total = 0
  let any = false
  for (const key of ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens']) {
    const value = usage[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      total += value
      any = true
    }
  }
  return any ? total : undefined
}

/** 记一次模型调用（来自 worker 会话的 `assistant/message` 事件）。 */
export function noteBudgetModelCall(childSessionId, usage) {
  const record = budgetOf(childSessionId)
  if (record === undefined) return undefined
  record.modelUsed += 1
  const tokens = tokenSumOfUsage(usage)
  if (tokens !== undefined) {
    record.tokens += tokens
    record.usageCalls += 1
  }
  record.updatedAt = Date.now()
  return record
}

/** 记一次工具调用（来自 worker 会话的 `tool/call` 事件）。 */
export function noteBudgetToolCall(childSessionId) {
  const record = budgetOf(childSessionId)
  if (record === undefined) return undefined
  record.toolUsed += 1
  record.updatedAt = Date.now()
  return record
}

/** 是否已经到达/越过粗阈值（BUDGET_WARN_RATIO，默认 80%；模型调用或工具调用任一命中即可）。 */
export function budgetThresholdReached(record) {
  if (record === undefined || record === null) return false
  if (record.modelLimit <= 0 || record.toolLimit <= 0) return false
  return record.modelUsed >= record.modelLimit * BUDGET_WARN_RATIO
    || record.toolUsed >= record.toolLimit * BUDGET_WARN_RATIO
}

/**
 * 预算状态短语：`under-limit` / `near-limit` / `over-limit`。
 * 命中上限（>= 额度）算 over；达到 80% 但未到额度算 near。
 */
export function budgetStatusOf(record) {
  if (record === undefined || record === null) return 'under-limit'
  if (record.modelUsed >= record.modelLimit || record.toolUsed >= record.toolLimit) return 'over-limit'
  return budgetThresholdReached(record) ? 'near-limit' : 'under-limit'
}

function tokenDisplayOf(record) {
  if (!Number.isFinite(record.usageCalls) || record.usageCalls <= 0) return ''
  const from = record.modelUsed > 0 ? `${record.usageCalls}/${record.modelUsed}` : String(record.usageCalls)
  return `, tokens ${record.tokens} (usage from ${from} model calls)`
}

/** 回执 / `blackpig_query({detail})` / 任务清单静态行用的一行展示。 */
export function budgetDisplayLine(record) {
  if (record === undefined || record === null) return ''
  return (
    `budget: used ${record.modelUsed}/${record.modelLimit} model calls, ` +
    `${record.toolUsed}/${record.toolLimit} tool calls${tokenDisplayOf(record)}, ` +
    `status=${budgetStatusOf(record)} - soft guidance, not a hard cap`
  )
}

/** 按 childId 取展示行（没有记录返回空串，不写 unknown、不编数字）。 */
export function budgetDisplayLineFor(childSessionId) {
  return budgetDisplayLine(budgetOf(childSessionId))
}

/**
 * 追加到 brief / message 末尾的英文短规划提示（沿用 withReportMode 的风格：原文不改，只在末尾
 * 以空行接一段；`addedModel` / `addedTool` > 0 时注明本次追加的新余额）。
 */
export function budgetHintText(record, options = {}) {
  if (record === undefined || record === null) return ''
  const remM = Math.max(0, record.modelLimit - record.modelUsed)
  const remT = Math.max(0, record.toolLimit - record.toolUsed)
  const addM = Number.isInteger(options.addedModel) && options.addedModel > 0 ? options.addedModel : 0
  const addT = Number.isInteger(options.addedTool) && options.addedTool > 0 ? options.addedTool : 0
  const added = addM > 0 || addT > 0
    ? ` Additional budget just granted: +${addM} model calls and +${addT} tool calls.`
    : ''
  return (
    `[BUDGET] Soft budget: used ${record.modelUsed}/${record.modelLimit} model calls (${remM} left) and ` +
    `${record.toolUsed}/${record.toolLimit} tool calls (${remT} left). ` +
    'This is soft guidance, not a hard cap. Near or over the soft target, wrap up: finish with what you have, ' +
    'hand over concrete results and state any remaining gap; if you need more, ask for an additional budget ' +
    `in your report - you cannot raise it yourself.${added}`
  )
}

/** 把预算提示以空行接在正文末尾（原文逐字不改；空提示时原样返回）。 */
export function appendBudgetHint(text, record, options = {}) {
  const base = typeof text === 'string' ? text : ''
  const hint = budgetHintText(record, options)
  return hint === '' ? base : base === '' ? hint : `${base}\n\n${hint}`
}

/** 临界提醒正文（冻结在越过阈值那一刻；包含已用 / 剩余 / 收尾要求）。 */
export function budgetReminderText(record) {
  if (record === undefined || record === null) return ''
  const remM = Math.max(0, record.modelLimit - record.modelUsed)
  const remT = Math.max(0, record.toolLimit - record.toolUsed)
  return (
    `[BUDGET] Soft budget warning: used ${record.modelUsed}/${record.modelLimit} model calls (${remM} left) and ` +
    `${record.toolUsed}/${record.toolLimit} tool calls (${remT} left)${tokenDisplayOf(record)}. ` +
    'This is soft guidance, not a hard cap. Wrap up now: finish with what you already have, hand over concrete ' +
    'results and state any remaining gap; if you need more, ask for an additional budget in your report - ' +
    'you cannot raise it yourself.'
  )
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
 *   · `session/event`：给已有预算记录的 worker 统计 `assistant/message` / `tool/call`；
 *   · `subagent/start`：记下本轮 runId（展示/排查用）；
 *   · `agent/pre-step` / `agent/created`：阈值已到但上次没能注入快照时的兜底安装（必须 `return next()`）；
 *   · `agent/disposed`：释放本模块在 agent scope 上注册的快照回调。
 */
export function apply(ctx, config) {
  if (config?.enabled === false) return

  const warnInstallFailed = new Set()
  const snapshots = new WeakMap()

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

  /**
   * 在 worker 自己的 scope 上注册一个可撤回快照；text 每次读 `budgetReminderOf(childId)`。
   * 冻结的 warnText 不会随事件变化，故不会每轮刷新 snapshot。
   */
  const installSnapshot = (agent, childId) => {
    try {
      if (agent === null || typeof agent !== 'object') return false
      if (snapshots.get(agent)?.childId === childId) return true
      const scope = agent.ctx
      if (scope === undefined || scope === null || typeof scope.inject !== 'function') return false
      const fiber = scope.inject(['systemPrompt'], (agentScope) => {
        agentScope.systemPrompt.context({
          name: BUDGET_CONTEXT_NAME,
          order: BUDGET_CONTEXT_ORDER,
          interpolate: false,
          text: () => budgetReminderOf(childId),
        })
      })
      snapshots.set(agent, { childId, fiber })
      return true
    } catch (error) {
      if (!warnInstallFailed.has(childId)) {
        warnInstallFailed.add(childId)
        warn(`installing the budget reminder snapshot for ${String(childId).slice(0, 8)} failed: ` +
          (error instanceof Error ? error.message : String(error)))
      }
      return false
    }
  }

  const releaseSnapshot = (agent) => {
    const entry = snapshots.get(agent)
    if (entry === undefined) return
    snapshots.delete(agent)
    try { entry.fiber?.dispose?.() } catch { /* ignore */ }
  }

  /** 到达阈值且尚未提醒过 → 安装一次快照并冻结文本。 */
  const tryInstallWarning = (agent, childId) => {
    const record = budgetOf(childId)
    if (record === undefined || record.warned === true) return false
    if (!budgetThresholdReached(record)) return false
    if (record.warnPending !== true) {
      record.warnPending = true
      record.updatedAt = Date.now()
    }
    if (agent === undefined || agent === null) return false
    if (installSnapshot(agent, childId) !== true) return false
    record.warnText = budgetReminderText(record)
    record.warned = true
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
        if (agent !== undefined && agent !== null) installSnapshot(agent, childId)
        tryInstallWarning(agent, childId)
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

  // 兜底：阈值已到但事件当时没拿到 agent（或注入失败）时，下一步前再试一次。
  try {
    ctx.on('agent/pre-step', async (payload, next) => {
      try {
        const agent = payload?.agent
        const childId = sessionIdOfAgent(agent)
        if (childId !== '') {
          const record = budgetOf(childId)
          if (record !== undefined) {
            installSnapshot(agent, childId)
            if (record.warned !== true && budgetThresholdReached(record)) tryInstallWarning(agent, childId)
          }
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
        const record = budgetOf(childId)
        if (record !== undefined) {
          installSnapshot(agent, childId)
          if (record.warned !== true && budgetThresholdReached(record)) tryInstallWarning(agent, childId)
        }
      } catch { /* ignore */ }
    })
  } catch { /* ignore */ }

  try {
    ctx.on('agent/disposed', (payload) => {
      try { releaseSnapshot(payload?.agent) } catch { /* ignore */ }
    })
  } catch { /* ignore */ }

}
