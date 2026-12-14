/**
 * blackpig-coverage-gate — 「清单硬闸」(revocable runtime-context snapshot).
 *
 * 2026-12-02 redesign. The old design used `agent/pre-step` -> `{kind:'enter', messages}`
 * to append a permanent user message; it could not be withdrawn and its per-turn
 * counter was useless when every prompt is a new turn. This version uses only
 * `ctx.systemPrompt.context()` (registered on each agent's own scope) so the
 * hint is a *runtime-context snapshot* (`source.kind='runtime-context'`,
 * `form:'snapshot'`) that the loop supersedes/replaces: return '' to withdraw it.
 * No user message is ever spliced into the session by this module.
 *
 * Guards:
 *   · Only the `blackpigmodel` preset (via `ctx.get('agentPresets').presetForSession`),
 *     with header + tool-surface fallbacks. 工具面走 rc.2 存在的同级 API
 *     （`tools.visible` / `tools.names` / `tools.getAll`）—— `tools.resolve()` 在 rc.2 已删除。
 *   · All state is `Map<sessionId, ...>`; `agent/status=idle` clears the session.
 *   · One current state per session (snapshot supersession enforces the cap).
 *
 * @module blackpig-model/blackpig-coverage-gate
 */

import { PROGRESS_UPDATE_TOOL, TASK_LIST_TOOLS, taskListUpdatedThisTurn } from './blackpig-task-list.mjs'

/** Per-session snapshot cap: at most one state marker is ever current. */
export const MAX_INJECTIONS_PER_TURN = 1

/** Marker required by V1: present when this turn's task list is missing. */
export const GATE_MARKER = '[TASK-LIST-STATE]'
/** Snapshot text when the coordinator has not assembled this turn's list. */
export const GATE_MESSAGE =
  '[TASK-LIST-STATE] missing: this turn\'s task list has not been assembled. '
  + 'Call blackpig_new_task_list (new request) or blackpig_progress_update (continuing) before answering.'
/** Snapshot text after the list is assembled (empty text means no contribution at all). */
export const GATE_DONE_TEXT = ''
/** Registered context name (unique per agent scope). */
export const GATE_CONTEXT_NAME = 'blackpig:task-list-state'
/** Legacy source.kind kept as a constant for older evidence readers; snapshots use 'runtime-context'. */
export const GATE_SOURCE_KIND = 'runtime-context'

/** Cap on remembered sessions (evict oldest on overflow). */
const MAX_SESSIONS = 256

/**
 * Shared state key. Shape:
 * `{ sessions: Map<sessionId, { missing: boolean, seen: number }>, warned?: Set<string> }`.
 * `warned` 只给「工具面读不到」的一次性 warn 去重（可选字段，形状不对才重建）。
 */
const STATE_KEY = Symbol.for('dsh-blackpig-mode:coverage-gate:v2')

/**
 * 取（或建）进程内闸门状态（形状不对就重建，和 roster 同写法）。
 * @returns {{ sessions: Map<string, { missing: boolean, seen: number }> }}
 */
export function gateState() {
  const bag = globalThis
  let current = bag[STATE_KEY]
  if (current === undefined || current === null || typeof current !== 'object' || !(current.sessions instanceof Map)) {
    current = { sessions: new Map() }
    bag[STATE_KEY] = current
  }
  return current
}

/**
 * 读 agent 的会话 id（`session.id ?? agent.id`）。
 * @param agent - 宿主 agent。
 * @returns 会话 id 或 undefined。
 */
export function sessionIdOfAgent(agent) {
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

/**
 * 取（或建）某会话的快照状态。
 * @param sessionId - 会话 id。
 * @returns `{ missing, seen }`。
 */
function entryOf(sessionId) {
  const sessions = gateState().sessions
  let entry = sessions.get(sessionId)
  if (entry === undefined || entry === null || typeof entry !== 'object' || typeof entry.missing !== 'boolean') {
    entry = { missing: true, seen: 0 }
    sessions.set(sessionId, entry)
  }
  if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value)
  return entry
}

/** 清掉一个会话的全部快照状态（`agent/status → idle`）。 */
export function clearSession(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  gateState().sessions.delete(sessionId)
}

/**
 * 同步 preset 判定（快照 text 回调里用）：
 *   ① ctx.get('agentPresets').presetForSession(agent.session) === 'blackpigmodel'；
 *   ② 缺服务时退 session header 的 agentPreset。
 * `selectedDefault` 不参与判定。
 *
 * @param ctx - 插件上下文。
 * @param agent - 宿主 Agent。
 * @returns 是否黑猪 preset（服务/头都缺时返回 undefined = 未知，交给工具面兜底）。
 */
export function presetAllows(ctx, agent) {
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
 * 完整判定（注册时用，含工具面兜底）：
 * preset 优先，缺服务再退「这个 agent 的可见工具面里有没有 `blackpig_progress_update`」。
 *
 * @param ctx - 插件上下文。
 * @param agent - 宿主 Agent。
 * @returns 是否黑猪协调者。
 */
export async function isBlackpigCoordinator(ctx, agent) {
  const preset = presetAllows(ctx, agent)
  if (preset === true || preset === false) return preset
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
  return names.has(PROGRESS_UPDATE_TOOL)
}

/**
 * 一次性 warn：工具面读不到 ⇒ 本次跳过覆盖检查（不许静默）。
 *
 * 「每个进程一次」靠 `gateState().warned`（挂在 globalThis 上，HMR 重载也记得住）。
 *
 * @param ctx - 插件上下文。
 */
function warnNoToolSurface(ctx) {
  const message = 'could not read the tool surface (tools.visible / tools.names / tools.getAll all unavailable); skipping the coverage check for this session'
  const state = gateState()
  if (!(state.warned instanceof Set)) state.warned = new Set()
  if (state.warned.has(message)) return
  state.warned.add(message)
  const line = `blackpig-coverage-gate: ${message}`
  try { ctx?.logger?.warn?.(line) } catch { /* ignore */ }
  try { console.warn(line) } catch { /* ignore */ }
}

/**
 * 一个 agent 的可见工具名集合（**能力探测**，宿主 0.3.0-rc.2 已无 `tools.resolve()`）。
 *
 * ⚠️ 为什么不能再读 `resolve()`：rc.2 的 ToolsService 方法表里**没有**它（现存
 * `visible` / `names` / `get` / `getAll` / `registered`…）。旧代码 `typeof tools.resolve
 * !== 'function'` ⇒ 直接 return false，于是 preset 服务与 header 都读不到时（冷恢复、
 * 服务未就绪）覆盖闸**静默失效**：不报错、也不再出 [TASK-LIST-STATE] 提示。
 *
 * 取数顺序（逐路 try，第一个能给出**非空**名字集合的一路说了算）：
 *   ① `tools.visible(agent)` —— 已按 restriction 过滤的可见面（Map，key 是工具名），最贴近
 *      「这个 agent 真能不能调到」，所以排第一；
 *   ② `tools.names(agent)` —— `{ known, restrictable }`，取并集；**不反映 restriction**，
 *      只在前一条读不到时兜底（宁可漏提示，也不要给非黑猪会话注入黑猪提示）；
 *   ③ `tools.getAll(agent)` —— 可见工具定义数组（取 `.name`），最后一条。
 *
 * 与 `blackpig-file-guard.mjs` 的 `toolSurfaceHas()` 不同：那边是**三态**（读不到 ⇒
 * `undefined`，由调用方按「判不出来」处理）；这里是能力探测，读不到就当否（`false`），
 * 但调用方必须 warn 一次（见 {@link warnNoToolSurface}），不许静默。
 *
 * @param tools - `ctx.get('tools')` 服务。
 * @param agent - 宿主 Agent（也是合法的 ScopeKey：`selectRoot()` 的注释写明 scope 可为 Agent）。
 * @returns 名字集合；三路全读不到、或读到的面是空的（组装未完成）⇒ `undefined`。
 */
function toolNamesOf(tools, agent) {
  for (const read of [visibleNamesOf, knownNamesOf, allNamesOf]) {
    let names
    try { names = read(tools, agent) } catch { continue }
    if (names === undefined || names === null || names.size === 0) continue
    return names
  }
  return undefined
}

/**
 * 读 `tools.visible(scope)` 的工具名集合（已按 restriction 过滤的可见面，Map）。
 *
 * @param tools - 工具服务。
 * @param agent - 宿主 Agent。
 * @returns `Set<string>`；没有这条 API 或形状不对时 `undefined`。
 */
function visibleNamesOf(tools, agent) {
  if (typeof tools?.visible !== 'function') return undefined
  const visible = tools.visible(agent)
  if (visible === undefined || visible === null || typeof visible.keys !== 'function') return undefined
  const names = new Set()
  for (const name of visible.keys()) if (typeof name === 'string' && name !== '') names.add(name)
  return names
}

/**
 * 读 `tools.names(scope)` 的 `known`（+ `restrictable`）并集（不反映 restriction，只作兜底）。
 *
 * @param tools - 工具服务。
 * @param agent - 宿主 Agent。
 * @returns `Set<string>`；没有这条 API、形状不对或集合为空时 `undefined`。
 */
function knownNamesOf(tools, agent) {
  if (typeof tools?.names !== 'function') return undefined
  const view = tools.names(agent)
  if (view === undefined || view === null) return undefined
  const names = new Set()
  for (const raw of [view.known, view.restrictable]) {
    if (raw === undefined || raw === null || typeof raw[Symbol.iterator] !== 'function') continue
    for (const name of raw) if (typeof name === 'string' && name !== '') names.add(name)
  }
  return names.size === 0 ? undefined : names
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

/**
 * 给一个 agent 装上可撤回的 runtime-context 快照。
 *
 * 在 agent 自己的 scope 注册，text 回调闭包捕获 agent，读该会话的状态表。
 * 返回空字符串即「撤下」（loop 的 RuntimeContextProjection 以新快照替换旧的）。
 * `toolSurfaceOk` 是 preset 服务与 header 都缺时的异步工具面兜底结果（缓存布尔）。
 *
 * @param ctx - 插件上下文。
 * @param agent - 宿主 Agent。
 * @param toolSurfaceOk - 工具面兜底判定函数。
 * @returns disposer（注册于 agent.ctx，agent 销毁时自动回收）。
 */
function installSnapshot(ctx, agent, toolSurfaceOk) {
  const scope = agent?.ctx
  if (scope === undefined || scope === null || typeof scope.inject !== 'function') return () => {}
  const fiber = scope.inject(['systemPrompt'], (agentScope) => {
    agentScope.systemPrompt.context({
      name: GATE_CONTEXT_NAME,
      order: 1000,
      interpolate: false,
      text: () => {
        const preset = presetAllows(ctx, agent)
        const allowed = preset === true || (preset === undefined && toolSurfaceOk() === true)
        if (!allowed) return ''
        const id = sessionIdOfAgent(agent)
        if (id === undefined) return ''
        const state = gateState().sessions.get(id)
        return state?.missing === true ? GATE_MESSAGE : GATE_DONE_TEXT
      },
    })
  })
  return () => { try { fiber?.dispose?.() } catch { /* ignore */ } }
}

/** Cordis 插件名。 */
export const name = 'blackpig-coverage-gate'

/** 需要 systemPrompt 服务（agent.ctx.inject 里用）。 */
export const inject = []

/**
 * 插件入口。
 *
 * @param ctx - 插件上下文（profile 层）。
 * @param config - `{ enabled?: boolean }`。
 */
export function apply(ctx, config) {
  if (config?.enabled === false) return
  const warn = (message) => {
    try { ctx.logger?.warn?.(`blackpig-coverage-gate: ${message}`) } catch { /* ignore */ }
  }
  const fibers = new Map()

  // 给所有 agent 装上快照；text 回调同步查 preset，只有黑猪会话才出标记。
  const surface = new Map()
  const install = (agent) => {
    if (agent === undefined || agent === null || fibers.has(agent)) return
    const id = sessionIdOfAgent(agent)
    if (id !== undefined) entryOf(id).missing = true
    surface.set(agent, false)
    fibers.set(agent, installSnapshot(ctx, agent, () => surface.get(agent) === true))
    // preset 服务与 header 都缺时，异步走工具面兜底。
    if (presetAllows(ctx, agent) === undefined) {
      void isBlackpigCoordinator(ctx, agent).then((ok) => { surface.set(agent, ok) }).catch(() => {})
    }
  }
  try {
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    for (const agent of agents?.list?.() ?? []) install(agent)
    ctx.on('agent/created', ({ agent }) => install(agent))
    ctx.on('agent/disposed', ({ agent }) => {
      try { fibers.get(agent)?.() } catch { /* ignore */ }
      fibers.delete(agent)
      surface.delete(agent)
    })
  } catch (error) {
    warn(`could not install runtime-context snapshot: ${error instanceof Error ? error.message : String(error)}`)
    return
  }

  // 工具调用事实：session/event 的 tool/call（只记真正落盘的调用）。
  try {
    ctx.on('session/event', (session, event) => {
      try {
        if (event?.type !== 'tool/call') return
        const toolName = event?.data?.name
        if (typeof toolName !== 'string' || !TASK_LIST_TOOLS.includes(toolName)) return
        const sessionId = session?.id
        if (typeof sessionId !== 'string' || sessionId === '') return
        const state = gateState().sessions.get(sessionId)
        if (state !== undefined) state.missing = false
      } catch { /* ignore */ }
    })
  } catch (error) {
    warn(`could not subscribe to session/event: ${error instanceof Error ? error.message : String(error)}`)
  }

  // 本回合任务表由 task-list 模块写入时也算「已整理」（两模块可能 HMR 重载）。
  // 在快照回调里直接读表：`taskListUpdatedThisTurn` 需要 turn，这里只认「有未丢弃项」。
  try {
    ctx.on('session/event', (session, event) => {
      try {
        if (event?.type !== 'tool/call') return
        const sessionId = session?.id
        if (typeof sessionId !== 'string') return
        const turn = event?.data?.turn
        if (taskListUpdatedThisTurn(sessionId, typeof turn === 'number' ? turn : 0)) {
          const state = gateState().sessions.get(sessionId)
          if (state !== undefined) state.missing = false
        }
      } catch { /* ignore */ }
    })
  } catch { /* ignore */ }

  // idle 清理：撤下快照（清状态让 text 返回 ''），下一回合重建。
  try {
    ctx.on('agent/status', (payload) => {
      try {
        if (payload?.status !== 'idle') return
        const id = sessionIdOfAgent(payload?.agent)
        if (id === undefined) return
        const state = gateState().sessions.get(id)
        if (state !== undefined) state.missing = true
      } catch { /* ignore */ }
    })
  } catch (error) {
    warn(`could not subscribe to agent/status: ${error instanceof Error ? error.message : String(error)}`)
  }
}
