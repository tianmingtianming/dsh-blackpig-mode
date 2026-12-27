/**
 * blackpig-ctx-reminder — 给**协调者自己**的可撤回上下文提醒 (runtime-context snapshot).
 *
 * 2026-12-02 redesign:
 *   · 不再 `agent.inject()`（会永久重放）；改用 `ctx.systemPrompt.context()` 在 agent
 *     自己的 scope 注册快照，`source.kind='runtime-context'`, `form='snapshot'`。
 *     文本可变、返回 '' 即撤下，旧提示不累积。
 *   · 压缩线从**运行时配置**读（`ctx.configEditor.configuration()` 的
 *     `compaction-basic`，effective = `{...inherited, ...override}`，按
 *     provider/model 的 `modelPolicies` 覆盖），退 `ctx.settings.describe()`，
 *     最后才默认 0.8。**不 grep 源码文件**。
 *   · 只对 `blackpigmodel` preset 出 `[CONTEXT-STATE]`（agentPresets 判定，
 *     缺服务退 header，再退工具面；`selectedDefault` 不参与）。
 *   · 所有计数在 `Map<sessionId, ...>`，`agent/status=idle` 清理。
 *
 * @module blackpig-mode/blackpig-ctx-reminder
 */

import { gateTextFor, shouldSuppressInternalText, shouldBufferUserTurnText } from './blackpig-task-list.mjs'

/** Cordis 插件名（loader 诊断用）。 */
export const name = 'blackpig-ctx-reminder'

/** 只读服务，全部走 `ctx.get()` 可选查询，缺了只降级。 */
export const inject = []

/** 提醒快照里的标记（V5 判据）。 */
export const CTX_MARKER = '[CONTEXT-STATE]'
/** 提醒正文（英文，逐字要求）。 */
export const CTX_REMINDER_TEXT =
  '[CONTEXT-STATE] Context was just compacted / is nearly full — memory of earlier turns may be unreliable. '
  + 'Before relying on it, look it up with blackpig_query({search: "<keyword>"}).'
/** 注册的 context 名。 */
export const CTX_CONTEXT_NAME = 'blackpig:context-state'

/**
 * 待齐提醒的 context 名（与压缩提醒分两个快照：语义不同、去重口径也不同）。
 *
 * 文本由 `blackpig-watchdog` 在结算 / 超时后写入；这里只负责渲染与撤回，
 * 不自己判断「齐没齐」—— 唯一的状态来源是 task-list 条目里的 `workers` 数组。
 */
export const PENDING_CONTEXT_NAME = 'blackpig:pending-workers'

/**
 * 空闲收尾提醒的独立快照位（2026-12-25）：把 `[IDLE-CHECK]` 的待处理状态/下一步动作放在这里，
 * followup 只做短唤醒。文本由 task-list 在唤醒时刻写入、状态变化/不再空闲时清空。
 */
export const IDLE_CHECK_CONTEXT_NAME = 'blackpig:idle-check'

/** 进程内空闲收尾提醒状态：`{ bySession: Map<sessionId, text> }`。 */
const IDLE_CHECK_STATE_KEY = Symbol.for('dsh-blackpig-mode:idle-check-reminder:v1')

function idleCheckStateOf() {
  let bag = globalThis[IDLE_CHECK_STATE_KEY]
  if (!bag || typeof bag !== 'object' || !(bag.bySession instanceof Map)) {
    bag = { bySession: new Map() }
    globalThis[IDLE_CHECK_STATE_KEY] = bag
  }
  return bag
}

/** 写入/撤下 `[IDLE-CHECK]` 快照正文（空串 = 撤下）。 */
export function setIdleCheckReminder(sessionId, text) {
  if (typeof sessionId !== 'string' || sessionId === '') return ''
  const value = typeof text === 'string' ? text.trim() : ''
  const state = idleCheckStateOf()
  if (value === '') state.bySession.delete(sessionId)
  else state.bySession.set(sessionId, value)
  return value
}

/** 读 `[IDLE-CHECK]` 快照正文（没有返回 ''）。 */
export function idleCheckReminderOf(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return ''
  return idleCheckStateOf().bySession.get(sessionId) ?? ''
}

/** 清掉某会话的 `[IDLE-CHECK]` 快照。 */
export function clearIdleCheckReminder(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  idleCheckStateOf().bySession.delete(sessionId)
}

/** 同一状态最多每 5 分钟重新推送一次（需求原文：状态未变化时不重复注入）。 */
export const PENDING_MIN_INTERVAL_MS = 5 * 60 * 1000

/** 进程内待齐提醒状态：`{ bySession: Map<sessionId, { text, at }> }`。 */
const PENDING_STATE_KEY = Symbol.for('dsh-blackpig-mode:pending-reminder:v1')

/**
 * 去重用的规范化正文：把 running 明细里每个 `id8 时长` 的易变时长换成占位符。
 *
 * 展示文本仍保留真实耗时（`pendingReminderOf()` 返回原文本）；这里只用于
 * 「同一状态是否没变」的比较。否则 `3s → 4s` 就像新文本，5 分钟同文闸门永远命中不了，
 * 每轮 progress_update 都会产生一条新 runtime-context 快照。
 * 只抹掉「8 位 worker id 后面的时长」，不动 timeout 的已结算时长（它不随时间变）。
 */
function pendingReminderDedupeKey(text) {
  return String(text ?? '').replace(
    /\b([0-9a-f]{8})\s+\d+(?:h(?:\d+m)?|m(?:\d+s)?|s)\b/gi,
    '$1 #',
  )
}

/** 取（或建）待齐提醒状态。 */
function pendingStateOf() {
  let bag = globalThis[PENDING_STATE_KEY]
  if (!bag || !(bag.bySession instanceof Map)) {
    bag = { bySession: new Map() }
    globalThis[PENDING_STATE_KEY] = bag
  }
  return bag
}

/**
 * 写入一条待齐提醒（由 watchdog 在「回来一个但未齐」时调用）。
 *
 * 去重口径：把 running 明细里的易变耗时按 {@link pendingReminderDedupeKey} 抹平后
 * 正文相同且距上次写入不足 {@link PENDING_MIN_INTERVAL_MS} ⇒ 不重复注入；
 * 状态真的变化（worker 集合/状态/结算变了）⇒ 立即更新；空正文 ⇒ 撤下快照。
 * 展示用的 `text` 仍含原耗时，不改文案。
 *
 * @param sessionId - 协调者会话 id。
 * @param text - 提醒正文（多行）；空串表示撤下。
 * @param at - 时刻（ms，默认 `Date.now()`）。
 * @returns `{ changed: boolean, text: string }`。
 */
export function setPendingReminder(sessionId, text, at) {
  if (typeof sessionId !== 'string' || sessionId === '') return { changed: false, text: '' }
  const state = pendingStateOf()
  const now = typeof at === 'number' && Number.isFinite(at) ? at : Date.now()
  const value = typeof text === 'string' ? text.trim() : ''
  const existing = state.bySession.get(sessionId)
  if (value === '') {
    if (existing === undefined) return { changed: false, text: '' }
    state.bySession.delete(sessionId)
    try { console.log('blackpig-ctx-reminder: [PENDING] cleared') } catch { /* ignore */ }
    return { changed: true, text: '' }
  }
  if (existing !== undefined && now - existing.at < PENDING_MIN_INTERVAL_MS &&
    pendingReminderDedupeKey(existing.text) === pendingReminderDedupeKey(value)) {
    return { changed: false, text: value }
  }
  state.bySession.set(sessionId, { text: value, at: now })
  try { console.log(`blackpig-ctx-reminder: ${value}`) } catch { /* ignore */ }
  return { changed: true, text: value }
}

/**
 * 读一条待齐提醒（快照 `text()` 每步都会调用；没有就返回 ''）。
 *
 * @param sessionId - 协调者会话 id。
 * @returns 提醒正文或 ''。
 */
export function pendingReminderOf(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return ''
  return pendingStateOf().bySession.get(sessionId)?.text ?? ''
}

/**
 * 清掉某会话的待齐提醒（会话销毁时用；**不要**在 `agent/status=idle` 清 ——
 * 提醒必须在「协调者结束回合、孩子随后回来」的窗口里继续存在）。
 *
 * @param sessionId - 会话 id。
 */
export function clearPendingReminder(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  pendingStateOf().bySession.delete(sessionId)
  clearIdleCheckReminder(sessionId)
}

/** 提醒线 = 压缩线(%) − 本值。 */
export const CTX_LEAD_PCT = 15
/** 复位线再低本值（防在提醒线上下抖动）。 */
export const CTX_HYSTERESIS_PCT = 15
/** 读不到任何运行时配置时的安全默认比例。 */
export const CTX_FALLBACK_RATIO = 0.8

/**
 * 工具面兜底探测的**重试节流**（ms）。
 *
 * 为什么需要：冷启动时 `agentPresets` 服务与 session header 都还读不到，工具面也
 * 可能尚未组装完（`tools.getAll()` 返回空表）⇒ 探测得到 `false`。此前这个结果被
 * 一次写死缓存（装快照时探一次，之后永不重探）：哪怕工具面 200 ms 后就绪，快照里
 * 也再不会出 `[CONTEXT-STATE]`。现在 `false` 只是「还没确认」，按本间隔重新探测；
 * 一旦探到 `true` 就一直沿用（黑猪协调者的工具面不会「不再是黑猪」）。
 */
export const TOOL_SURFACE_RETRY_MS = 5000

/** `contextPressure` 标了 `summary: false`，必须显式传 keys。 */
const PRESSURE_KEY = 'contextPressure'
/** 压缩线配置 id。 */
const COMPACTION_ID = 'compaction-basic'

/** 进程内状态键。Shape: `{ bySession: Map<id, {...}>, fibers: Map, warned: Set, ratioCache }`. */
const STATE_KEY = Symbol.for('dsh-blackpig-mode:ctx-reminder:v2')

/** 取（或建）进程内状态。 */
function stateOf() {
  let bag = globalThis[STATE_KEY]
  if (!bag || !(bag.bySession instanceof Map) || !(bag.warned instanceof Set)) {
    bag = { bySession: new Map(), warned: new Set(), ratioCache: undefined }
    globalThis[STATE_KEY] = bag
  }
  return bag
}

/** 本会话的提醒记账。 */
function entryOf(id) {
  const bag = stateOf()
  let entry = bag.bySession.get(id)
  if (!entry || typeof entry !== 'object' || !(entry.compacted instanceof Set)) {
    entry = { active: false, atPct: false, compacted: new Set() }
    bag.bySession.set(id, entry)
  }
  return entry
}

/** 一次性 warn。 */
function warnOf(ctx) {
  const bag = stateOf()
  return (text) => {
    if (bag.warned.has(text)) return
    bag.warned.add(text)
    const line = `blackpig-ctx-reminder: ${text}`
    try { ctx?.logger?.warn?.(line) } catch { /* ignore */ }
    try { console.warn(line) } catch { /* ignore */ }
  }
}

/**
 * 运行时读 `compaction-basic` 的 effective thresholdRatio。
 *
 * ① `ctx.configEditor.configuration()` 找到 id == COMPACTION_ID 的条目，
 *    effective = `{...inherited, ...override}`，取 `thresholdRatio`；
 *    若 effective.modelPolicies 是数组，按当前 provider/model 覆盖；
 * ② 退 `ctx.settings.describe()` 里同名条目的值；
 * ③ 最后默认 CTX_FALLBACK_RATIO。
 *
 * 只读内存配置，不读源码文件。缓存首次结果（overlay 在运行期固定）。
 *
 * @param ctx - 插件上下文。
 * @param provider - 当前 provider（modelPolicies 匹配用）。
 * @param model - 当前 model id。
 * @returns `{ ratio, source }`。
 */
export function effectiveThresholdRatio(ctx, provider, model) {
  const bag = stateOf()
  const cacheKey = `${String(provider ?? '')}:${String(model ?? '')}`
  if (bag.ratioCache !== undefined && bag.ratioCache[cacheKey] !== undefined) return bag.ratioCache[cacheKey]
  const valid = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1
  const applyPolicies = (config, ratio) => {
    const policies = config?.modelPolicies
    if (!Array.isArray(policies)) return ratio
    for (const policy of policies) {
      if (policy?.provider !== provider || policy?.model !== model) continue
      if (valid(policy.thresholdRatio)) return policy.thresholdRatio
    }
    return ratio
  }
  let result
  try {
    const editor = typeof ctx.get === 'function' ? ctx.get('configEditor') : ctx.configEditor
    const rows = typeof editor?.configuration === 'function' ? editor.configuration() : []
    const row = rows.find((item) => item?.entry?.options?.id === COMPACTION_ID)
    if (row) {
      const effective = { ...(row.inherited ?? {}), ...(row.override ?? {}) }
      if (valid(effective.thresholdRatio)) {
        result = { ratio: applyPolicies(effective, effective.thresholdRatio), source: 'configEditor:compaction-basic' }
      }
    }
    // `configuration()` only reads profile patch files; a CLI `--patch` overlay
    // is composed into each active Loader entry's `fiber.effectiveConfig`.
    // Read that through the same configEditor service so runtime overlays count.
    try {
      const entries = typeof editor?.entries === 'function' ? editor.entries() : []
      for (const entry of entries) {
        const id = String(entry?.options?.id ?? '')
        const name = String(entry?.options?.name ?? '')
        if (id !== COMPACTION_ID && !name.includes('dsh-compaction-basic')) continue
        const live = entry?.fiber?.effectiveConfig
        if (valid(live?.thresholdRatio)) {
          result = { ratio: applyPolicies(live, live.thresholdRatio), source: `configEditor.entries:${id}` }
          break
        }
      }
    } catch { /* fall through */ }
  } catch { /* fall through */ }
  // `settings.describe()` reports the LIVE effective config of active entries
  // (`entry.fiber.effectiveConfig`), which includes a CLI `--patch` overlay that
  // `configEditor.configuration()` (profile patch files only) cannot see. Prefer
  // it whenever it exposes a threshold: that is the value the compaction plugin
  // actually runs with.
  try {
    const settings = typeof ctx.get === 'function' ? ctx.get('settings') : ctx.settings
    const rows = typeof settings?.describe === 'function' ? settings.describe() : []
    const row = rows.find((item) => {
      const ns = String(item?.ns ?? '')
      if (!ns.includes('compaction')) return false
      const value = item?.value
      return valid(value?.thresholdRatio) || Array.isArray(value?.modelPolicies)
    })
    const value = row?.value
    if (valid(value?.thresholdRatio)) {
      result = { ratio: applyPolicies(value, value.thresholdRatio), source: `settings.describe:${String(row?.ns)}` }
    }
  } catch { /* fall through */ }
  if (result === undefined) result = { ratio: CTX_FALLBACK_RATIO, source: 'fallback' }
  if (bag.ratioCache === undefined) bag.ratioCache = {}
  bag.ratioCache[cacheKey] = result
  bag.lastThreshold = result
  return result
}

/** 最近一次 effective threshold 读数（诊断用，进程内共享）。 */
export function lastThreshold() { return stateOf().lastThreshold ?? null }

/**
 * 两条线（百分点）。
 * @returns `{ ratio, reminderPct, resetPct, source }`。
 */
export function ctxLinesOf(ratio) {
  const resolved = typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 && ratio <= 1
    ? ratio
    : CTX_FALLBACK_RATIO
  const reminderPct = resolved * 100 - CTX_LEAD_PCT
  return { ratio: resolved, reminderPct, resetPct: reminderPct - CTX_HYSTERESIS_PCT }
}

/** 会话 id（`session.id ?? agent.id`）。 */
function sessionIdOfAgent(agent) {
  try {
    const id = agent?.session?.id
    if (typeof id === 'string' && id !== '') return id
  } catch { /* fall through */ }
  try {
    const id = agent?.id
    if (typeof id === 'string' && id !== '') return id
  } catch { /* fall through */ }
  return undefined
}

/** preset 判定：agentPresets → header → 工具面，selectedDefault 不参与。 */
function presetAllows(ctx, agent) {
  if (agent === undefined || agent === null) return false
  try {
    const presets = typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined
    if (presets !== undefined && typeof presets.presetForSession === 'function') {
      return presets.presetForSession(agent.session) === 'blackpigmodel'
    }
  } catch { /* fall through */ }
  try {
    const header = agent?.session?.header
    if (typeof header?.agentPreset === 'string') return header.agentPreset === 'blackpigmodel'
  } catch { /* fall through */ }
  return undefined
}

/**
 * 提醒是否允许：preset 能判定时以它为准；preset 读不到（undefined）才退回工具面。
 *
 * 2026-12-15 加的工具面兜底：纯冷启动时 agentPresets 服务 / session header 都读不到，
 * presetAllows(...) 返回 undefined，此时必须允许下面两处把 entry.active 置真。
 * 判据来源：isBlackpigToolSurface(ctx, agent) 在可见工具名里命中
 * blackpig_progress_update（公开的 tools.getAll 读；
 * 只有黑猪协调者工具面带它，子代理 / 普通会话面没有）。
 * 明确的 false 不兜底；工具面读不到时 isBlackpigToolSurface 自己 warn 并返回 false
 *（信息不足，保持不激活）。
 */
async function reminderAllowed(ctx, agent, probe) {
  const preset = presetAllows(ctx, agent)
  if (preset !== undefined) return preset === true
  // 工具面兜底：`probe` 是 `apply()` 里那份**带缓存 + 重试**的探测器（与快照
  // `text()` 读同一份结果）。二者必须共用一份：此前事件路径每次现探、快照路径读
  // 装快照时那一次探测的缓存，快照可能永远停在 `false` 而事件路径已经放行。
  if (typeof probe === 'function') return (await probe()) === true
  return await isBlackpigToolSurface(ctx, agent)
}

/** 当前占用百分比；读不到返回 undefined。 */
function pressurePctOf(ctx, session) {
  try {
    const projections = typeof ctx.get === 'function' ? ctx.get('sessionProjections') : undefined
    if (projections === undefined || typeof projections.snapshot !== 'function') return undefined
    const snapshot = projections.snapshot(session, [PRESSURE_KEY])
    const pressure = snapshot?.values?.[PRESSURE_KEY]
    const window = pressure?.contextWindow
    if (typeof window !== 'number' || !Number.isFinite(window) || window <= 0) return undefined
    const tokens = typeof pressure.projectedTokens === 'number' ? pressure.projectedTokens : pressure.pressureTokens
    if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens < 0) return undefined
    return Math.min(100, Math.round((tokens / window) * 100))
  } catch {
    return undefined
  }
}

/** 给 agent 装可撤回的 runtime-context 快照；返回 disposer。 */
function installSnapshot(ctx, agent, toolSurfaceOk) {
  const scope = agent?.ctx
  if (scope === undefined || scope === null || typeof scope.inject !== 'function') return () => {}
  const fiber = scope.inject(['systemPrompt'], (agentScope) => {
    agentScope.systemPrompt.context({
      name: CTX_CONTEXT_NAME,
      order: 1010,
      required: true,
      interpolate: false,
      text: () => {
        const preset = presetAllows(ctx, agent)
        const allowed = preset === true || (preset === undefined && toolSurfaceOk() === true)
        if (!allowed) return ''
        const id = sessionIdOfAgent(agent)
        if (id === undefined) return ''
        const entry = stateOf().bySession.get(id)
        return entry?.active === true ? CTX_REMINDER_TEXT : ''
      },
    })
    // 待齐提醒：独立快照位，order 紧挨压缩提醒之后。文本来自 watchdog 的写入，
    // 全部 worker 回来 / 出错撤下时 `setPendingReminder(id, '')` 会把这里变回 ''。
    agentScope.systemPrompt.context({
      name: PENDING_CONTEXT_NAME,
      order: 1011,
      required: true,
      interpolate: false,
      text: () => {
        const preset = presetAllows(ctx, agent)
        const allowed = preset === true || (preset === undefined && toolSurfaceOk() === true)
        if (!allowed) return ''
        const id = sessionIdOfAgent(agent)
        return id === undefined ? '' : pendingReminderOf(id)
      },
    })
    // 空闲收尾提醒：独立快照位；followup 只短唤醒，状态与下一步动作在这里可见。
    agentScope.systemPrompt.context({
      name: IDLE_CHECK_CONTEXT_NAME,
      order: 1012,
      required: true,
      interpolate: false,
      text: () => {
        const preset = presetAllows(ctx, agent)
        const allowed = preset === true || (preset === undefined && toolSurfaceOk() === true)
        if (!allowed) return ''
        const id = sessionIdOfAgent(agent)
        return id === undefined ? '' : idleCheckReminderOf(id)
      },
    })
    // Speech gate（2026-12-30）：模型可见、非聊天消息；内部回合列未完成 R + 规则，
    // 用户新消息回合用「新用户请求」文案（需求状态与回合标记都在 task-list 里）。
    agentScope.systemPrompt.context({
      name: 'blackpig:speech-gate',
      order: 1013,
      required: true,
      interpolate: false,
      text: () => {
        const preset = presetAllows(ctx, agent)
        const allowed = preset === true || (preset === undefined && toolSurfaceOk() === true)
        if (!allowed) return ''
        const id = sessionIdOfAgent(agent)
        return id === undefined ? '' : gateTextFor(id)
      },
    })
  })
  return () => { try { fiber?.dispose?.() } catch { /* ignore */ } }
}

/** 插件入口。 */
export function apply(ctx, config) {
  if (config?.ctxReminder === false) return
  const warn = warnOf(ctx)
  /**
   * agent → 工具面探测记账 `{ ok, at, pending }`。
   *   · `ok === true` ⇒ 永久沿用（不再探）；
   *   · `ok === false` ⇒ 未确认：可以按 {@link TOOL_SURFACE_RETRY_MS} 节流重探
   *     （冷启动探测失败 / 工具面尚未组装完 / 探测自身抛错都会落到这里）。
   * `at` 是上次**发起**探测的时刻，`pending` 是同一时刻的在飞 Promise（并发去重）。
   */
  const surface = new Map()
  const fibers = new Map()

  /**
   * 探测某个 agent 的工具面（节流 + 并发去重 + 失败只 warn 不抛）。
   *
   * @param agent - 宿主 Agent。
   * @param [minIntervalMs] - 最小重探间隔（0 = 立刻探）。
   * @returns `Promise<boolean>`：最终是否黑猪工具面。
   */
  const probeSurface = (agent, minIntervalMs = 0) => {
    const entry = surface.get(agent)
    if (entry === undefined) return Promise.resolve(false)
    if (entry.ok === true) return Promise.resolve(true)
    if (entry.pending !== undefined) return entry.pending
    const now = Date.now()
    if (minIntervalMs > 0 && entry.at > 0 && now - entry.at < minIntervalMs) return Promise.resolve(false)
    entry.at = now
    entry.pending = isBlackpigToolSurface(ctx, agent)
      .then((ok) => { entry.ok = ok === true; return entry.ok })
      .catch(() => false)
      .finally(() => { entry.pending = undefined })
    return entry.pending
  }

  /**
   * 快照 `text()` 用的同步读口：只读缓存，`false` 时顺手发起一次节流重探。
   * 绝不 await（渲染是同步的）；下一次渲染就能看到重探结果。
   */
  const surfaceOk = (agent) => {
    const entry = surface.get(agent)
    if (entry === undefined) return false
    if (entry.ok === true) return true
    void probeSurface(agent, TOOL_SURFACE_RETRY_MS)
    return false
  }

  const install = (agent) => {
    if (agent === undefined || agent === null || fibers.has(agent)) return
    surface.set(agent, { ok: false, at: 0, pending: undefined })
    fibers.set(agent, installSnapshot(ctx, agent, () => surfaceOk(agent)))
    if (presetAllows(ctx, agent) === undefined) {
      void probeSurface(agent)
    }
  }

  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
  for (const agent of agents?.list?.() ?? []) install(agent)
  try { ctx.on('agent/created', ({ agent }) => install(agent)) } catch { /* ignore */ }
  try {
    ctx.on('agent/disposed', ({ agent }) => {
      try { fibers.get(agent)?.() } catch { /* ignore */ }
      fibers.delete(agent); surface.delete(agent)
      try { clearPendingReminder(sessionIdOfAgent(agent)) } catch { /* ignore */ }
    })
  } catch { /* ignore */ }

  // ① 压缩成功 ⇒ 提醒（同一 compactionId 一次）。
  //    2026-12-15：preset 读不到时也走工具面兜底（reminderAllowed），故这里 await。
  try {
    ctx.on('session/event', async (session, event) => {
      try {
        if (event?.type !== 'compaction/summary') return
        const id = session?.id
        if (typeof id !== 'string' || id === '') return
        const agent = agents?.get?.(id)
        if (agent === undefined || !(await reminderAllowed(ctx, agent, () => probeSurface(agent)))) return
        const entry = entryOf(id)
        const compactionId = String(event?.data?.compactionId ?? event?.data?.seq ?? '')
        if (compactionId === '' || entry.compacted.has(compactionId)) return
        entry.active = true
        entry.compacted.add(compactionId)
        logLines(ctx, agent, warn)
      } catch (error) {
        warn('handling session/event threw: ' + (error instanceof Error ? error.message : String(error)))
      }
    })
  } catch (error) {
    warn('could not subscribe to session/event: ' + (error instanceof Error ? error.message : String(error)))
  }

  // ② 接近压缩线 ⇒ 提醒；回落复位线以下才允许再来一次。
  //    这里不注入消息，只翻转快照状态；但 agent/pre-step 是瀑布，必须 return next()。
  try {
    ctx.on('agent/pre-step', async (payload, next) => {
      try {
        const agent = payload?.agent
        // 2026-12-15：preset 读不到（undefined）时以工具面兜底判据为准（reminderAllowed）；
        // 含 blackpig_progress_update ⇒ 允许，明确 false 仍拒绝。
        if (agent !== undefined && await reminderAllowed(ctx, agent, () => probeSurface(agent))) {
          const id = sessionIdOfAgent(agent)
          const pct = pressurePctOf(ctx, agent.session)
          if (id !== undefined && pct !== undefined) {
            const modelSelection = payload?.modelSelection
            const provider = modelSelection?.provider ?? agent?.modelSelection?.provider
            const model = modelSelection?.model ?? modelSelection?.id ?? agent?.modelSelection?.id
            const threshold = effectiveThresholdRatio(ctx, provider, model)
            const lines = ctxLinesOf(threshold.ratio)
            const entry = entryOf(id)
            if (entry.loggedThreshold !== `${threshold.ratio}/${lines.reminderPct}`) {
              entry.loggedThreshold = `${threshold.ratio}/${lines.reminderPct}`
              logLines(ctx, agent, warn, { pct, lines, threshold })
            }
            if (pct < lines.resetPct) entry.atPct = false
            else if (pct >= lines.reminderPct && entry.atPct !== true) {
              entry.active = true
              entry.atPct = true
              logLines(ctx, agent, warn, { pct, lines, threshold })
            }
          }
        }
      } catch (error) {
        warn('agent/pre-step reminder threw: ' + (error instanceof Error ? error.message : String(error)))
      }
      return typeof next === 'function' ? await next() : undefined
    })
  } catch (error) {
    warn('could not subscribe to agent/pre-step: ' + (error instanceof Error ? error.message : String(error)))
  }

  // idle 清理会话记账（快照文本随 active=false 撤下）。
  try {
    ctx.on('agent/status', (payload) => {
      try {
        if (payload?.status !== 'idle') return
        const id = sessionIdOfAgent(payload?.agent)
        if (id === undefined) return
        stateOf().bySession.delete(id)
      } catch { /* ignore */ }
    })
  } catch { /* ignore */ }

  // ③ assistant 文本兜底丢弃：llm/stream 瀑布（宿主真实钩子）读 sessionId 判回合；
  //    仅对出现过人类消息的黑猪工具面会话生效；内部回合/用户回合工具后丢文本，
  //    用户回合首步按本 step 是否含 tool-call 缓冲判定，纯文本最终答复保留。
  try {
    ctx.on('llm/stream', (options, next) => {
      const inner = next()
      try {
        if (suppressInternalTextFor(options)) return dropAssistantTextChunks(inner)
        // 用户回合首步尚不知道本 step 会不会调工具：缓冲到判定，
        // 有 tool-call 则丢文本（Waiting/进度/确认句），纯文本最终答复原样放行。
        if (bufferUserTurnTextFor(options)) return dropAssistantTextOnToolCall(inner)
        return inner
      } catch { return inner }
    })
  } catch (error) {
    warn('could not subscribe to llm/stream: ' + (error instanceof Error ? error.message : String(error)))
  }
}

/** 黑猪工具面的普通 loop 请求才纳入文本阀门；purpose 非空 / 非黑猪工具面 / 无会话一律不碰。 */
function blackpigStreamSessionId(options) {
  if (options === null || typeof options !== 'object') return ''
  const sessionId = options.sessionId
  if (typeof sessionId !== 'string' || sessionId === '') return ''
  if (typeof options.purpose === 'string' && options.purpose !== '') return ''
  const tools = Array.isArray(options.tools) ? options.tools : []
  if (!tools.some((tool) => typeof tool?.name === 'string' && tool.name.startsWith('blackpig_'))) return ''
  return sessionId
}

/** 当前请求是否属于「internal / 用户回合工具后」必须无条件丢弃文本的 step。 */
export function suppressInternalTextFor(options) {
  try {
    const sessionId = blackpigStreamSessionId(options)
    return sessionId !== '' && shouldSuppressInternalText(sessionId)
  } catch { return false }
}

/** 当前请求是否属于「用户回合、本回合尚未 tool/call」：为本 step 文本做缓冲判定。 */
export function bufferUserTurnTextFor(options) {
  try {
    const sessionId = blackpigStreamSessionId(options)
    return sessionId !== '' && shouldBufferUserTurnText(sessionId)
  } catch { return false }
}

function isAssistantTextChunk(chunk) {
  return chunk?.type === 'text-delta' ||
    (chunk?.type === 'block-start' && chunk?.blockType === 'text') ||
    (chunk?.type === 'block-end' && chunk?.block?.type === 'text')
}

/** 流里是否出现工具调用（兼容 normalized tool-call-delta / blockType / block.type / 原始 tool_calls）。 */
export function isToolCallChunk(chunk) {
  if (chunk === null || typeof chunk !== 'object') return false
  for (const kind of [chunk.type, chunk.blockType, chunk.block?.type, chunk.delta?.type]) {
    if (typeof kind === 'string' && /tool[-_ ]?(call|use)/i.test(kind)) return true
  }
  if (Array.isArray(chunk.tool_calls) && chunk.tool_calls.length > 0) return true
  if (Array.isArray(chunk.delta?.tool_calls) && chunk.delta.tool_calls.length > 0) return true
  return chunk.toolCall !== undefined && chunk.toolCall !== null
}

/** 丢弃 assistant 文本（text block-start / text-delta / text block-end）；工具调用、reasoning、usage、finish 原样保留。 */
export function dropAssistantTextChunks(source) {
  return (async function* () {
    const iterable = source !== null && typeof source === 'object' && typeof source[Symbol.asyncIterator] === 'function' ? source : await source
    for await (const chunk of iterable) {
      if (isAssistantTextChunk(chunk)) continue
      yield chunk
    }
  })()
}

/**
 * 用户回合首步：先缓冲整个流，见到 tool-call 就丢本 step 全部文本块，非文本按原序吐出；
 * 流结束仍无 tool-call（纯文本最终答复）则完整原样放行。
 */
export function dropAssistantTextOnToolCall(source) {
  return (async function* () {
    const iterable = source !== null && typeof source === 'object' && typeof source[Symbol.asyncIterator] === 'function' ? source : await source
    const buffered = []
    let decided = false
    let dropText = false
    for await (const chunk of iterable) {
      if (!decided) {
        buffered.push(chunk)
        if (isToolCallChunk(chunk)) {
          decided = true
          dropText = true
          for (const pending of buffered) {
            if (!isAssistantTextChunk(pending)) yield pending
          }
          buffered.length = 0
        }
        continue
      }
      if (dropText && isAssistantTextChunk(chunk)) continue
      yield chunk
    }
    if (!decided) {
      for (const pending of buffered) yield pending
    }
  })()
}

/** 把有效压缩线 / 提醒线打到日志（V4 抓数字用）。 */
function logLines(ctx, agent, warn, details) {
  try {
    const threshold = details?.threshold
    const lines = details?.lines
    const pct = details?.pct
    const message = threshold
      ? `effective thresholdRatio=${threshold.ratio} (source=${threshold.source}) reminderPct=${lines.reminderPct} resetPct=${lines.resetPct} pct=${pct}`
      : 'context compaction reminder activated'
    ctx.logger?.info?.(`blackpig-ctx-reminder: ${message}`)
    console.log(`blackpig-ctx-reminder: ${message}`)
  } catch { /* ignore */ }
}

/**
 * 工具面兜底判定（缺 preset 服务 / header 时用）。
 *
 * ⚠️ 宿主 0.3.0-rc.2 的 ToolsService **已删除 `resolve()`**（方法表现存：`visible` /
 * `names` / `get` / `getAll` / `registered`…）。旧代码 `typeof tools.resolve !== 'function'`
 * ⇒ 直接 return false，于是 preset 服务与 header 都读不到时（冷恢复、服务未就绪）压缩提醒
 * **静默失效**。现在按 rc.2 存在的同级 API 逐路读（见 {@link toolNamesOf}）。
 *
 * @param ctx - 插件上下文。
 * @param agent - 宿主 Agent。
 * @returns 是否黑猪工具面（读不到 ⇒ false，并 warn 一次）。
 */
async function isBlackpigToolSurface(ctx, agent) {
  let tools
  try { tools = typeof ctx.get === 'function' ? ctx.get('tools') : undefined } catch { tools = undefined }
  if (tools === undefined || tools === null || typeof tools !== 'object') {
    warnNoToolSurface(ctx)
    return false
  }
  const names = toolNamesOf(tools, agent)
  if (names === undefined) {
    warnNoToolSurface(ctx)
    return false
  }
  return names.has('blackpig_progress_update')
}

/**
 * 一次性 warn：工具面读不到 ⇒ 本次跳过提醒判定（不许静默）。
 *
 * `warnOf()` 的去重表在 `stateOf().warned`（globalThis，HMR 重载也记得住），所以同一条
 * 文案每个进程只打一次。
 *
 * @param ctx - 插件上下文。
 */
function warnNoToolSurface(ctx) {
  warnOf(ctx)('could not read the tool surface (tools.getAll unavailable); skipping the context reminder check for this session')
}

/**
 * 一个 agent 的可见工具名集合（**能力探测**，rc.2 无 `tools.resolve()`）。
 *
 * 取数口径（2026-12-23，去 TS 私有名）：只读公开的 `tools.getAll(agent)` —— rc.5 里它返回
 * 该 scope **过完 restriction** 的可见工具定义数组（取 `.name`；`dsh-tools/src/index.ts:387-389`）。
 * `tools.visible()` / `tools.names()` 是 rc.5 源码里的 TS 私有方法（不对外承诺），已不再调用。
 *
 * 读不到就当否（`undefined` ⇒ 调用方 false）：这里是能力探测，不是 fail-open ——
 * 否则会给非黑猪会话注入黑猪提醒。`getAll` 会抛 `ToolRegistryUnavailableError`（根未就绪 /
 * 已卸载）⇒ 逐路 try 兜住并返回 `undefined`，**不当空集静默**。
 *
 * @param tools - `ctx.get('tools')` 服务。
 * @param agent - 宿主 Agent（也是合法的 ScopeKey）。
 * @returns 名字集合；读不到、或面是空的（组装未完成）⇒ `undefined`。
 */
function toolNamesOf(tools, agent) {
  try {
    const names = allNamesOf(tools, agent)
    if (names === undefined || names === null || names.size === 0) return undefined
    return names
  } catch {
    return undefined
  }
}

/**
 * 读 `tools.getAll(scope)` 的可见工具定义（原生根下每条可见工具），取 `.name`。
 *
 * @param tools - 工具服务。
 * @param agent - 宿主 Agent。
 * @returns `Set<string>`；没有这条 API、形状不对或集合为空时 `undefined`。
 */
function allNamesOf(tools, agent) {
  if (typeof tools?.getAll !== 'function') return undefined
  const definitions = tools.getAll(agent)
  if (!Array.isArray(definitions)) return undefined
  const names = new Set()
  for (const definition of definitions) {
    const name = definition?.name
    if (typeof name === 'string' && name !== '') names.add(name)
  }
  return names.size === 0 ? undefined : names
}
