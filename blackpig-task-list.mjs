/**
 * blackpig-task-list — 协调者的问题清单：两个工具 + 进程内状态表 + 闸门的记分接口。
 *
 * 为什么单独一个模块（而不是塞进 `blackpig-roster.mjs` 的 `apply()`）：
 *   · 清单的**写入方**（这里注册的 `blackpig_new_task_list` / `blackpig_progress_update`）
 *     与**读取方**（`blackpig-coverage-gate.mjs` 的 `agent/pre-step` 闸门）必须看见同一张表；
 *     两个模块分文件挂载（一个在 preset 的 `plugins` 里，一个在 profile 层 `- insert:`），
 *     靠 `globalThis[Symbol.for(...)]` 交换状态，不靠谁 import 谁，HMR 重载任一模块都不丢数据。
 *   · roster 已经 3,291 行；再往里塞两套工具 schema + 合并语义 + 状态表，只会让那个文件更难读。
 *   · 它俩的**工具面归属**不同：清单工具属于协调者（preset 层），闸门监听属于 profile 层
 *     （必须收得到所有会话的 `tool/call` 才能判断「本回合调没调过」）。
 *
 * 状态形状（`TASK_LIST_KEY`）：
 *   { sessions: Map<sessionId, { items: TaskItem[], turn: number }> }
 *
 * `TaskItem = { id, text, status, note, updatedAt }`，`status ∈ answered | checking | needs_user | dropped | open`。
 * 按 `sessionId` 分桶；不进磁盘、不跨进程。工具与闸门都不在「读不到状态」时抛错 —— 读不到按空表处理。
 *
 * @module blackpig-model/blackpig-task-list
 */

import { readMissions, missionMetricsLines, settledChildRecords } from './blackpig-missions.mjs'

/** 问题清单表的进程内键（与 `DISPATCH_CLAIMS_KEY` 同型：`Symbol.for` 不进 JSON、不与别家撞键）。 */
export const TASK_LIST_KEY = Symbol.for('dsh-blackpig-mode:task-list:v1')

/** 新建清单的工具名 —— 单一权威来源（`cordis.patch.yml` / `guard-v10.mjs` / 闸门都从这里取）。 */
export const NEW_TASK_LIST_TOOL = 'blackpig_new_task_list'

/** 更新清单项的工具名 —— 单一权威来源。 */
export const PROGRESS_UPDATE_TOOL = 'blackpig_progress_update'

/** 两个工具名的合集：`blackpig-coverage-gate.mjs` 用它判断「本回合是否已整理清单」。 */
export const TASK_LIST_TOOLS = Object.freeze([NEW_TASK_LIST_TOOL, PROGRESS_UPDATE_TOOL])

/** `updates[].status` 的合法枚举。`open` 只由新建清单写入，不接受模型手填。 */
export const TASK_STATUSES = Object.freeze(['answered', 'checking', 'needs_user', 'dropped'])

/** 新建清单一次最多几项（防止把整段对话原文倒成清单）。 */
export const TASK_LIST_MAX_ITEMS = 40

/** 单条 `id` / `text` / `note` 的字符上限（按码点截断前先拒绝，超出给结构化错误）。 */
export const TASK_TEXT_MAX = 300

/**
 * 工具输出契约。
 *
 * ⚠️ 宿主**强制**要求 `output: { schema, render }`；缺了 `ctx.tools.register()` 抛 TypeError，
 * 而本模块的 catch 会把它吞成一条 warn —— 工具静默注册不上（roster 第一版踩过）。
 * `required` 只放 `ok` / `message` 两个：闸门与回执都只依赖这两个字段。
 */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', description: 'False when the call was refused; `reason` says why.' },
    message: { type: 'string', description: 'The receipt: what was recorded and what to do next, or the exact refusal.' },
    reason: { type: 'string', description: 'Machine-readable refusal code, present only when ok is false.' },
    sessionId: { type: 'string', description: 'The session whose list was read or written.' },
    items: {
      type: 'array',
      description: 'The full list after this call, in insertion order.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          text: { type: 'string' },
          status: { type: 'string' },
          note: { type: 'string' },
          worker: { type: 'string', description: 'The childSessionId this item is waiting on.' },
        },
        required: ['id', 'text', 'status'],
      },
    },
    counts: {
      type: 'object',
      description: 'One count per status; only non-zero entries are present.',
    },
    kept: {
      type: 'array',
      items: { type: 'string' },
      description: 'Present ONLY when items were kept because the new call omitted them.',
    },
  },
  required: ['ok', 'message'],
}

/**
 * 渲染回执：正文 = `message`；有清单时追加一行紧凑清单，有保留项时追加一行说明。
 *
 * 只追加、不 JSON 倒全量 —— 两个工具每次都被调用（闸门逼着），回执必须便宜。
 */
function render(_args, value) {
  const lines = taskListReceiptLines(value)
  return [{ type: 'text', text: lines.filter((line) => line !== '').join('\n') }]
}

/**
 * 回执正文的行（渲染的纯逻辑，导出给离线单测直接调；`render()` 只是包成协议要求的形状）。
 *
 * 带 worker 的行，报告状态只在「台账里这条 childId 还在」时出现：
 *   · 在、且 `reportAt > 0` ⇒ `已报告`；
 *   · 在、但没有 `reportAt` ⇒ `报告未到`；
 *   · 不在（条目已被 CLOSE 删掉）或台账读不到 ⇒ 只印 `worker <id8>`，**不印任何报告字样**。
 *
 * @param value - 工具输出值（`message` / `reason` / `kept` / `items` / `sessionId`）。
 * @returns {string[]} 行数组（含可能的空串，调用方负责过滤）。
 */
export function taskListReceiptLines(value) {
  const lines = [String(value?.message ?? '')]
  if (typeof value?.reason === 'string' && value.reason !== '') lines.push('reason: ' + value.reason)
  const kept = Array.isArray(value?.kept) ? value.kept.map((item) => String(item)) : []
  if (kept.length > 0) lines.push(`kept (not dropped by this call): ${kept.join(', ')}`)
  const items = Array.isArray(value?.items) ? value.items : []
  if (items.length > 0) {
    const workerState = missionsOfWorkers(value?.sessionId)
    lines.push(items.map((item) => {
      const line = `${String(item?.id)} [${String(item?.status)}] ${String(item?.text ?? '')}`
      const worker = typeof item?.worker === 'string' ? item.worker : ''
      if (worker === '') return line
      const id8 = worker.slice(0, 8)
      // 条目结案（CLOSE）会把它从台账里删掉，此后 worker 只剩一个历史 id；
      // 此时再印「报告未到」是误导（那件事已经结束了，不是还没来）。
      // 只有「台账可读且该 childId 仍在」才显示报告状态；读不到同样按「不知道」处理，宁可不印。
      if (!workerState.readable || !workerState.byChild.has(worker)) return `${line} worker ${id8}`
      const entry = workerState.byChild.get(worker)
      const reported = Number.isFinite(entry?.reportAt) && entry.reportAt > 0
      // 2026-12-11（C3）：用量行跟在条目下面 —— 数字与括号注解必须同一行，取不到就整行不出现。
      const metricLines = missionMetricsLines(entry, workerState.settled, Date.now())
      return [
        `${line} worker ${id8} ${reported ? 'reported' : 'no report yet'}`,
        ...metricLines.map((m) => '  ' + m),
      ].join('\n')
    }).join('\n'))
  }
  return lines
}

/**
 * 取（或建）进程内的问题清单表。
 *
 * 形状固定 `{ sessions: Map }`；形状不对就重建 —— 半损坏的状态比空状态危险
 * （一个坏桶会让闸门永远认为「已有清单」或永远认为「没有」）。与 `dispatchClaimsState()` 同写法。
 *
 * @returns {{ sessions: Map<string, { items: TaskItem[], turn: number }> }}
 */
export function taskListState() {
  const bag = globalThis
  let current = bag[TASK_LIST_KEY]
  if (
    current === undefined ||
    current === null ||
    typeof current !== 'object' ||
    !(current.sessions instanceof Map)
  ) {
    current = { sessions: new Map() }
    bag[TASK_LIST_KEY] = current
  }
  return current
}

/**
 * 读一个会话的清单桶（不存在时返回 `undefined`，**不建空桶** —— 读操作不该制造状态）。
 *
 * @param sessionId - 会话 id。
 * @returns 桶或 undefined。
 */
export function taskListOf(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  const bucket = taskListState().sessions.get(sessionId)
  if (bucket === undefined || bucket === null || typeof bucket !== 'object' || !Array.isArray(bucket.items)) return undefined
  return bucket
}

/**
 * 取（或建）一个会话的清单桶；`turn` 由调用方在**内容真的变了**之后再决定是否写回。
 *
 * 闸门判断「本回合是否已整理清单」用的是「表里有未丢弃的项，且桶的 `turn` 等于当前回合」。
 * 一次没改变任何项的空调用不该把上一回合的 `turn` 刷成本回合（那等于白送闸门通过），
 * 所以这里不再无条件写 `turn`：`applyNewItems` / `applyUpdates` 在内容有变动时自己写。
 *
 * @param sessionId - 会话 id。
 * @param turn - 当前回合号（此参数保留给调用方语义；这里不写）。
 * @returns 桶。
 */
function ensureBucket(sessionId, turn) {
  const state = taskListState()
  let bucket = state.sessions.get(sessionId)
  if (bucket === undefined || bucket === null || typeof bucket !== 'object' || !Array.isArray(bucket.items)) {
    bucket = { items: [], turn: 0 }
    state.sessions.set(sessionId, bucket)
  }
  if (bucket.turn === undefined || !Number.isFinite(bucket.turn)) bucket.turn = 0
  return bucket
}

/**
 * 内容变动后写回回合号（拿不到回合号时不动，不伪造 0）。
 *
 * @param bucket - 桶。
 * @param turn - 回合号。
 */
function stampTurn(bucket, turn) {
  if (typeof turn === 'number' && Number.isFinite(turn)) bucket.turn = turn
}

/**
 * 当前回合是否已「整理过清单」——给 `blackpig-coverage-gate.mjs` 的判据。
 *
 * 三条件全真才算：
 *   ① 该会话有桶；② 桶里有**未丢弃**的项；③ 桶的 `turn` 等于当前回合。
 * 只新建过一个空清单、或清单是上一回合的，都不算 —— 闸门的目的是「这一轮的问题清单」。
 *
 * @param sessionId - 会话 id。
 * @param turn - 当前回合号。
 * @returns 是否已整理。
 */
export function taskListUpdatedThisTurn(sessionId, turn) {
  const bucket = taskListOf(sessionId)
  if (bucket === undefined) return false
  if (typeof turn === 'number' && bucket.turn !== turn) return false
  return bucket.items.some((item) => item?.status !== 'dropped')
}

/**
 * 把一条失败回执写成 `ok: false`（与 roster 的 `failure()` 同取向：`reason` 机器可读、`stop` 由调用方定）。
 *
 * @param reason - 机器可读码。
 * @param message - 给模型看的原话（必须能改变下一步动作）。
 * @param extra - 附加字段。
 * @returns 回执对象。
 */
function refuse(reason, message, extra = {}) {
  return { ok: false, reason, message, ...extra }
}

/**
 * 读 agent 的会话 id（`session.id`，兜 `agent.id`），逐次兜错。
 *
 * @param agent - 宿主 agent。
 * @returns 会话 id 或 undefined。
 */
function sessionIdOfAgent(agent) {
  try {
    const id = agent?.session?.id
    if (typeof id === 'string' && id !== '') return id
  } catch {
    // session.id 读不出，继续试 agent.id。
  }
  try {
    const id = agent?.id
    if (typeof id === 'string' && id !== '') return id
  } catch {
    // 同上。
  }
  return undefined
}

/**
 * 读当前回合号。`ToolExecution` 本身**不带** turn（`dsh-tools/src/contracts.ts:175-203` 只有
 * callId / name / arguments / agent / signal），所以这里用会话日志的 `seq` 现推：
 * 从尾部往回找最近一条 `tool/call` 的 turn —— 本调用与同批调用在同一轮同一（或相邻）turn，
 * 足以支撑「本回合的清单」这一判据；**不伪造 0**：读不出时返回 `undefined`，
 * 工具按「未知回合」记 `turn: 0`（闸门仍会认，只少一层「跨回合过期」保护）。
 *
 * @param exec - 工具执行上下文。
 * @returns 回合号或 undefined。
 */
function currentTurnOf(exec) {
  try {
    const session = exec?.agent?.session
    const seq = session?.seq
    if (typeof seq !== 'number' || seq <= 0) return undefined
    for (let i = seq - 1; i >= 0 && i >= seq - 400; i -= 1) {
      const event = session.eventAt?.(i)
      if (event?.type !== 'tool/call') continue
      const turn = event?.data?.turn
      if (typeof turn === 'number' && Number.isFinite(turn)) return turn
    }
  } catch {
    // 日志读不出：按未知回合处理。
  }
  return undefined
}

/**
 * 形状校验：`items` 必须是 1..N 项 `{ id, text }` 字符串对象，id 在这一批里不重复。
 *
 * @param raw - 模型给的 `items`。
 * @returns `{ ok: true, items }` 或 `{ ok: false, reason, message }`。
 */
export function validateNewItems(raw) {
  if (!Array.isArray(raw)) {
    return { ok: false, reason: 'items-required', message: `items must be a non-empty array of { id, text }: got ${typeof raw}.` }
  }
  if (raw.length === 0) {
    return { ok: false, reason: 'items-required', message: 'items must hold at least one { id, text } entry.' }
  }
  if (raw.length > TASK_LIST_MAX_ITEMS) {
    return {
      ok: false, reason: 'items-too-many',
      message: `items holds ${raw.length} entries; the cap is ${TASK_LIST_MAX_ITEMS}. Merge the rest into one entry per open question.`,
    }
  }
  const seen = new Set()
  const items = []
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i]
    if (entry === null || typeof entry !== 'object') {
      return { ok: false, reason: 'items-invalid', message: `items[${i}] is ${typeof entry}; every entry must be { id, text }.` }
    }
    const id = typeof entry.id === 'string' ? entry.id.trim() : ''
    const text = typeof entry.text === 'string' ? entry.text.trim() : ''
    if (id === '') return { ok: false, reason: 'items-invalid', message: `items[${i}].id must be a non-empty string.` }
    if (text === '') return { ok: false, reason: 'items-invalid', message: `items[${i}].text must be a non-empty string.` }
    if (id.length > 64) return { ok: false, reason: 'items-invalid', message: `items[${i}].id is ${id.length} chars; the cap is 64.` }
    if (text.length > TASK_TEXT_MAX) {
      return { ok: false, reason: 'items-invalid', message: `items[${i}].text is ${text.length} chars; the cap is ${TASK_TEXT_MAX}. Shorten it to the question itself.` }
    }
    if (seen.has(id)) return { ok: false, reason: 'items-invalid', message: `items[${i}].id repeats "${id}" inside this call.` }
    seen.add(id)
    items.push({ id, text })
  }
  return { ok: true, items }
}

/**
 * 形状校验：`updates` 必须是 1..N 项 `{ id, status, note? }`。
 *
 * @param raw - 模型给的 `updates`。
 * @returns `{ ok: true, updates }` 或 `{ ok: false, reason, message }`。
 */
export function validateUpdates(raw) {
  if (!Array.isArray(raw)) {
    return { ok: false, reason: 'updates-required', message: `updates must be a non-empty array of { id, status, note? }: got ${typeof raw}.` }
  }
  if (raw.length === 0) return { ok: false, reason: 'updates-required', message: 'updates must hold at least one entry.' }
  const updates = []
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i]
    if (entry === null || typeof entry !== 'object') {
      return { ok: false, reason: 'updates-invalid', message: `updates[${i}] is ${typeof entry}; every entry must be { id, status, note? }.` }
    }
    const id = typeof entry.id === 'string' ? entry.id.trim() : ''
    if (id === '') return { ok: false, reason: 'updates-invalid', message: `updates[${i}].id must be a non-empty string.` }
    if (!TASK_STATUSES.includes(entry.status)) {
      return {
        ok: false, reason: 'updates-invalid',
        message: `updates[${i}].status must be one of ${TASK_STATUSES.join(' | ')}: got ${JSON.stringify(entry.status)}.`,
      }
    }
    const note = typeof entry.note === 'string' ? entry.note.trim() : ''
    if (note.length > TASK_TEXT_MAX) {
      return { ok: false, reason: 'updates-invalid', message: `updates[${i}].note is ${note.length} chars; the cap is ${TASK_TEXT_MAX}.` }
    }
    const childSessionId = typeof entry.childSessionId === 'string' ? entry.childSessionId.trim() : ''
    if (entry.status === 'checking' && childSessionId === '') {
      return {
        ok: false,
        reason: 'checking-needs-worker',
        message: 'marking a task in progress requires a childSessionId from a dispatch receipt, and that id must be in this conversation\'s dispatch ledger; without a worker the entry is not a dispatch.',
      }
    }
    if (entry.status === 'answered' && note === '') {
      return {
        ok: false,
        reason: 'answered-needs-basis',
        message: 'marking a task answered requires a basis (which worker / which file and line / which command output).',
      }
    }
    updates.push({
      id,
      status: entry.status,
      ...note === '' ? {} : { note },
      ...childSessionId === '' ? {} : { childSessionId },
    })
  }
  return { ok: true, updates }
}

/**
 * 合并语义（`blackpig_new_task_list` 不许减少已有项）：
 *   · 同名 id 覆盖（text 用新值，status 保留旧值 —— 重建清单不该把已答的项打回 open）；
 *   · 新 id 追加到末尾；
 *   · 旧清单里有、本次没给的项**原样保留**，并把它们的 id 列进 `kept`。
 *
 * @param existing - 旧项数组。
 * @param incoming - 已校验的新项数组。
 * @returns `{ items, kept, added, updated }`。
 */
export function mergeItems(existing, incoming) {
  const items = existing.map((item) => ({ ...item }))
  const index = new Map(items.map((item, at) => [item.id, at]))
  const added = []
  const updated = []
  for (const entry of incoming) {
    const at = index.get(entry.id)
    if (at === undefined) {
      items.push({ id: entry.id, text: entry.text, status: 'open', updatedAt: Date.now() })
      index.set(entry.id, items.length - 1)
      added.push(entry.id)
    } else {
      items[at] = { ...items[at], text: entry.text, updatedAt: Date.now() }
      updated.push(entry.id)
    }
  }
  const incomingIds = new Set(incoming.map((entry) => entry.id))
  const kept = existing.filter((item) => !incomingIds.has(item.id)).map((item) => item.id)
  return { items, kept, added, updated }
}

/**
 * 本会话 missions 台账里「还挂着」的 worker（渲染层用）。
 *
 * 清单先标 `checking`、报告稍后才由看门狗写进台账；渲染时现取，才能从「报告未到」翻成「已报告」。
 *
 * 返回值刻意区分两件事：
 *   · `readable=false` —— 台账读不到（或会话 id 为空）：**不知道**，不是「没有 worker」；
 *   · `byChild` 里没有某个 childId —— 那条已被 `task: <slug> CLOSE` 从台账删掉（结案了）。
 * 两种情况渲染层都**不印报告状态**：`reportAt` 缺失只能是「报告未到」，可条目已不在台账里时
 * 这句话本身就是误导（活已经结了，不是还没交报告）。
 *
 * 值 `0` = 条目在台账里、但还没有 `reportAt` ⇒ 渲染成「报告未到」。
 *
 * @param sessionId - 协调者会话 id。
 * @returns {{ readable: boolean, byChild: Map<string, number> }} childId → reportAt(ms；未报告为 0)。
 */
function missionsOfWorkers(sessionId) {
  const byChild = new Map()
  if (typeof sessionId !== 'string' || sessionId === '') return { readable: false, byChild }
  try {
    const ledger = readMissions(sessionId)
    if (ledger.readable !== true) return { readable: false, byChild }
    for (const entry of ledger.items) {
      if (typeof entry?.childId !== 'string' || entry.childId === '') continue
      byChild.set(entry.childId, entry)
    }
    // 结算明细（stopReason/at）只服务 C3 的 took：拿不到就是 null，用量行自动省略。
    return { readable: true, byChild, settled: settledChildRecords(sessionId) }
  } catch {
    // 显示层不因台账读失败而报错：读不到就当「不知道」，一律不印报告状态。
    return { readable: false, byChild }
  }
}

/**
 * 把内部清单项投影成**工具输出形状**（只留 `OUTPUT_SCHEMA.properties.items.properties` 里的键）。
 *
 * 为什么必须投影：内部 `TaskItem` 带 `updatedAt`（记账用，闸门不读），而 `items[]` 的 schema 是
 * `additionalProperties: false` —— 直接把内部对象吐给宿主会被 strict schema 拒掉
 * （2026-12-02：宿主报「返回值多了 updatedAt 字段，无法更新任务状态」，两个工具连报三次）。
 * `updatedAt` 对外无价值，故按契约裁剪返回值，不改 schema。
 *
 * `worker` 只在任务项真的带过 `childSessionId` 时出现（存字符串 childId）；旧条目没有这个键，
 * 投影时自然不带。`reportAt` 不进输出项 —— 渲染时按 `sessionId` 现读 missions 台账。
 *
 * @param items - 内部清单项。
 * @returns 只含 `id` / `text` / `status`（有 `note` 时再加 `note`、有 worker 时再加 `worker`）的新对象。
 */
function toOutputItems(items) {
  if (!Array.isArray(items)) return []
  return items.map((item) => ({
    id: String(item?.id ?? ''),
    text: String(item?.text ?? ''),
    status: String(item?.status ?? 'open'),
    ...typeof item?.note === 'string' && item.note !== '' ? { note: item.note } : {},
    ...typeof item?.worker === 'string' && item.worker !== '' ? { worker: item.worker } : {},
  }))
}

/**
 * 按状态计数（只保留非零项）。
 *
 * @param items - 清单项。
 * @returns `{ open?: n, answered?: n, ... }`。
 */
function countsOf(items) {
  const counts = {}
  for (const item of items) {
    const key = String(item?.status ?? 'open')
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}

/** 一次只警告一次的记录器（与 roster 的 `warnOnceFactory` 同型）。 */
function warnOnceFactory(ctx) {
  const seen = new Set()
  return (message) => {
    if (seen.has(message)) return
    seen.add(message)
    try {
      ctx.logger?.warn?.(`blackpig-task-list: ${message}`)
    } catch {
      // 日志通道不可用不能反过来炸掉会话。
    }
  }
}

/** 工具描述 —— 两份都要写清「什么时候用哪一个」，闸门文案只给一句 fallback。 */
const NEW_TOOL_DESCRIPTION =
  'Open or extend this turn\'s task list: one entry per question you must answer, so the user can see what you think ' +
  'you were asked. Call it before answering whenever the user brings a NEW request. ' +
  'Entries are `{ id, text }` with a stable short id (e.g. `q1`, `q2`) and the question in your own words. ' +
  'This call never removes entries: ids you omit are kept, same-id entries are overwritten (their status is kept). ' +
  'The receipt lists `kept` ids when that happened, so re-send a dropped entry\'s id with `blackpig_progress_update` ' +
  'and `status: "dropped"` instead of relying on omission. Status starts at `open`; move it with `blackpig_progress_update`.'

const UPDATE_TOOL_DESCRIPTION =
  'Move entries of this turn\'s task list to a new status: `answered` (you have the answer), `checking` (a worker is ' +
  'verifying), `needs_user` (blocked on the user), `dropped` (no longer asked). Call it before answering when this ' +
  'turn CONTINUES work already listed. `id` must be an id from `blackpig_new_task_list` or a previous receipt; ' +
  'an unknown id is refused and the receipt names the ids that exist. Use `note` for the one-line why (optional). ' +
  'A `checking` update must carry `childSessionId` from the dispatch receipt.'

/**
 * 注册两个清单工具。
 *
 * @param ctx - 插件上下文（需要 `tools` 服务）。
 * @param options - `{ warn }` 记录器。
 */
export function registerTaskListTools(ctx, warn = () => {}) {
  try {
    ctx.tools.register({
      name: NEW_TASK_LIST_TOOL,
      description: NEW_TOOL_DESCRIPTION,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: TASK_LIST_MAX_ITEMS,
            description: 'At least one `{ id, text }`: the questions you understand this turn to be about.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', description: 'Stable short id, e.g. `q1`. Reuse an existing id to overwrite it.' },
                text: { type: 'string', description: 'The question in one line.' },
              },
              required: ['id', 'text'],
            },
          },
        },
        required: ['items'],
      },
      output: {
        schema: OUTPUT_SCHEMA,
        render: (renderArgs, renderValue) => render(renderArgs, renderValue),
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        try {
          const validated = validateNewItems(args?.items)
          if (!validated.ok) return refuse(validated.reason, validated.message)
          return applyNewItems(sessionIdOfAgent(exec?.agent), validated.items, currentTurnOf(exec))
        } catch (error) {
          return refuse('tool-failed', `${NEW_TASK_LIST_TOOL} failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    })
  } catch (error) {
    warn(`registering "${NEW_TASK_LIST_TOOL}" failed: ${error instanceof Error ? error.message : String(error)} — the task-list gate stays inert`)
  }

  try {
    ctx.tools.register({
      name: PROGRESS_UPDATE_TOOL,
      description: UPDATE_TOOL_DESCRIPTION,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          updates: {
            type: 'array',
            minItems: 1,
            description: 'At least one `{ id, status, note? }`.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', description: 'An id already in this turn\'s list.' },
                status: {
                  type: 'string',
                  enum: [...TASK_STATUSES],
                  description: 'answered | checking | needs_user | dropped.',
                },
                note: { type: 'string', description: 'Optional one-line reason.' },
                childSessionId: {
                  type: 'string',
                  description: 'The childSessionId from the dispatch receipt; required when status is checking.',
                },
              },
              required: ['id', 'status'],
            },
          },
        },
        required: ['updates'],
      },
      output: {
        schema: OUTPUT_SCHEMA,
        render: (renderArgs, renderValue) => render(renderArgs, renderValue),
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        try {
          const validated = validateUpdates(args?.updates)
          if (!validated.ok) return refuse(validated.reason, validated.message)
          return applyUpdates(sessionIdOfAgent(exec?.agent), validated.updates, currentTurnOf(exec))
        } catch (error) {
          return refuse('tool-failed', `${PROGRESS_UPDATE_TOOL} failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    })
  } catch (error) {
    warn(`registering "${PROGRESS_UPDATE_TOOL}" failed: ${error instanceof Error ? error.message : String(error)} — only the new-list tool is available`)
  }
}

/**
 * 新建/扩展清单的纯逻辑（与工具体分离，便于离线单点断言）。
 *
 * @param sessionId - 会话 id。
 * @param items - 已校验的新项。
 * @param turn - 回合号（undefined 时桶保留原来的 turn，不改成 0）。
 * @returns 回执对象。
 */
export function applyNewItems(sessionId, items, turn) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return refuse('no-session', 'This tool needs a calling Agent (exec.agent was undefined), so no list can be stored.')
  }
  const existing = taskListOf(sessionId)?.items ?? []
  const merged = mergeItems(existing, items)
  const bucket = ensureBucket(sessionId, turn)
  bucket.items = merged.items
  // 闸门判据只在「时间」或「回合」推进时写回 turn —— 同回合的纯合并不该刷新 turn 冒充「本回合已整理」。
  const gateSatisfiedBefore = bucket.turn === turn && merged.items.some((item) => item?.status !== 'dropped')
  const itemsChanged = merged.added.length > 0 || merged.updated.length > 0
  if (!gateSatisfiedBefore && itemsChanged) stampTurn(bucket, turn)
  const parts = []
  parts.push(`${merged.items.length} item(s) in this turn's list (${merged.added.length} new, ${merged.updated.length} overwritten).`)
  if (merged.kept.length > 0) {
    parts.push(`Kept ${merged.kept.length} existing item(s) this call did not mention: omission never removes entries.`)
  }
  parts.push('Move them with blackpig_progress_update before you answer.')
  return {
    ok: true,
    message: parts.join(' '),
    sessionId,
    items: toOutputItems(bucket.items),
    counts: countsOf(bucket.items),
    ...merged.kept.length === 0 ? {} : { kept: merged.kept },
  }
}

/** 插件名（Cordis 诊断用）。 */
export const name = 'blackpig-task-list'

/** 只需要工具注册服务。 */
export const inject = ['tools']

/**
 * 插件入口：注册两个清单工具。
 *
 * 失败安全：登记失败只 warn（闸门那边会因为「工具不在面上」而保持惰性，绝不因这里抛错拖垮会话）。
 *
 * @param ctx - 插件上下文。
 */
export function apply(ctx) {
  const warn = warnOnceFactory(ctx)
  registerTaskListTools(ctx, warn)
}

/**
 * 更新清单项的纯逻辑。
 *
 * @param sessionId - 会话 id。
 * @param updates - 已校验的更新。
 * @param turn - 回合号。
 * @returns 回执对象。
 */
export function applyUpdates(sessionId, updates, turn) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return refuse('no-session', 'This tool needs a calling Agent (exec.agent was undefined), so no list can be stored.')
  }
  const existing = taskListOf(sessionId)
  if (existing === undefined || existing.items.length === 0) {
    return refuse(
      'no-list',
      'This session has no task list yet. Call blackpig_new_task_list first with one { id, text } per question, then update it.',
    )
  }
  const known = new Set(existing.items.map((item) => item.id))
  const unknown = updates.filter((entry) => !known.has(entry.id)).map((entry) => entry.id)
  if (unknown.length > 0) {
    return refuse(
      'unknown-id',
      `Unknown id(s) ${unknown.join(', ')}. Existing ids: ${[...known].join(', ')}. ` +
        'Re-send with those ids, or add a new one with blackpig_new_task_list.',
      { items: toOutputItems(existing.items) },
    )
  }
  for (const entry of updates) {
    const childSessionId = typeof entry?.childSessionId === 'string' ? entry.childSessionId.trim() : ''
    if (entry?.status === 'checking' && childSessionId === '') {
      return refuse(
        'checking-needs-worker',
        'marking a task in progress requires a childSessionId from a dispatch receipt, and that id must be in this conversation\'s dispatch ledger; without a worker the entry is not a dispatch.',
      )
    }
    if (entry?.status === 'answered' && (typeof entry?.note !== 'string' || entry.note.trim() === '')) {
      return refuse('answered-needs-basis', 'marking a task answered requires a basis (which worker / which file and line / which command output).')
    }
  }
  const workerIds = [...new Set(updates
    .map((entry) => typeof entry?.childSessionId === 'string' ? entry.childSessionId.trim() : '')
    .filter((id) => id !== ''))]
  let ledgerItems = new Map()
  if (workerIds.length > 0) {
    let ledger
    try {
      ledger = readMissions(sessionId)
    } catch {
      ledger = undefined
    }
    if (ledger === undefined || ledger.readable !== true) {
      return refuse(
        'checking-needs-worker',
        'this conversation\'s dispatch ledger is missing or unreadable, so the childSessionId cannot be verified; refused fail-closed (checking-needs-worker).',
      )
    }
    ledgerItems = new Map(
      ledger.items
        .filter((item) => typeof item?.childId === 'string' && item.childId !== '')
        .map((item) => [item.childId, item]),
    )
    const missing = workerIds.filter((id) => !ledgerItems.has(id))
    if (missing.length > 0) {
      return refuse(
        'checking-needs-worker',
        `childSessionId ${missing.join(', ')} is not in this conversation's dispatch ledger, i.e. no real worker (checking-needs-worker).`,
      )
    }
  }
  const bucket = ensureBucket(sessionId, turn)
  const at = new Map(bucket.items.map((item, index) => [item.id, index]))
  let movedCount = 0
  for (const entry of updates) {
    const index = at.get(entry.id)
    if (index === undefined) continue
    if (bucket.items[index]?.status !== entry.status) movedCount += 1
    const childSessionId = typeof entry?.childSessionId === 'string' ? entry.childSessionId.trim() : ''
    bucket.items[index] = {
      ...bucket.items[index],
      status: entry.status,
      ...entry.note === undefined ? {} : { note: entry.note },
      ...childSessionId === '' ? {} : { worker: childSessionId },
      updatedAt: Date.now(),
    }
  }
  // 只有状态真的变了才推进回合号（原样重发同一条状态不算「本回合整理过清单」）。
  if (movedCount > 0) stampTurn(bucket, turn)
  const moved = updates.map((entry) => `${entry.id}=${entry.status}`).join(', ')
  return {
    ok: true,
    message: `Updated ${updates.length} item(s): ${moved}. ${bucket.items.length} item(s) in this turn's list.`,
    sessionId,
    items: toOutputItems(bucket.items),
    counts: countsOf(bucket.items),
  }
}
