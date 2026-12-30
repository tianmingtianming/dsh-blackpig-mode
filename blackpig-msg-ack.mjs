/**
 * blackpig-msg-ack — 「消息已读回执 + 超时告警」(revocable runtime-context snapshot).
 *
 * 解决的问题：`blackpig_send_to_subagent` / 宿主的 `send_message` 只回一个
 * `messageId` = **宿主收件箱接纳**，它不证明目标读过、更不证明目标会响应。
 * 协调者因此会「发完就当对方知道了」。本模块把这个差距摆到发送方自己的上下文里：
 *
 *   · 登记「已发出、未确认」的消息（`recordSent`，由发送入口在拿到 messageId 后调用）；
 *   · 监听宿主事件 `agent/inbox/claimed` / `agent/inbox/discarded`，按 `message.id`
 *     匹配登记项 ⇒ `claimed` / `discarded`；
 *   · 每 `sweepMs` 扫一次：超过 `timeoutMs` 仍未 claimed ⇒ `timeout`，**每条只告警一次**；
 *   · 超时那一刻**把发送方叫醒**（2026-12-04 新增）：发送方常常就是自己——协调者发完
 *     消息就闲置了，光有快照它永远看不到（快照不唤醒 driver）。所以超时分支在标记
 *     `timeout` 之后，用 `agent.followup(noticeMessage(...))` 发一条 `[MSG-ACK-WAKE]`
 *     纯唤醒消息。**同一 messageId 只唤醒一次**（`record.warnedAt` 已置位就不再发）；
 *     发送方此刻 `status !== 'idle'` 或有未决审批 ⇒ 跳过（下一步组装自然带快照，再发只是打断）；
 *     `fiber.state` 为 DISPOSED(4) / UNLOADING(5) ⇒ 投递必被丢弃，同样跳过。全程 try/catch，
 *     唤醒失败绝不影响 sweep。
 *   · 为**发送方 agent** 注册一个可撤回的 runtime-context snapshot
 *     （`source.kind='runtime-context'`、`source.form='snapshot'`），`text()` 返回当前
 *     未确认清单；全部确认完 ⇒ 返回 `''`，宿主自动撤下。普通 `inject`/`followup`
 *     会永久落盘，这里一律不用。
 *   · 清理：claimed / discarded / timeout 之后再过 `retainMs` 移除登记项；
 *     `agent/status=idle` **不清**（发送方可能跨轮一直在等）；每桶上限 `maxPerSender`，
 *     超出丢最旧并 warn 一次。
 *
 * 和 `blackpig-coverage-gate.mjs` / `blackpig-ctx-reminder.mjs` 同一套挂法：
 * `agent.ctx.inject(['systemPrompt'], agentScope => agentScope.systemPrompt.context({...}))`。
 *
 * @module blackpig-mode/blackpig-msg-ack
 */

/** Cordis 插件名（loader 诊断 / 环境清单里看得见）。 */
export const name = 'blackpig-msg-ack'

/** 只读服务，全部 `ctx.get()` 可选查询，缺了只降级。 */
export const inject = []

/** 快照文本的标记（V1–V3 判据）。 */
export const MSG_ACK_MARKER = '[MSG-STATE]'

/** 注册的 context 名（快照在出站请求里的身份之一）。 */
export const MSG_ACK_CONTEXT_NAME = 'blackpig-msg-ack'

/** 默认参数（都可由 config 覆盖；验证时把 timeoutMs 调小即可测超时）。 */
export const DEFAULT_TIMEOUT_MS = 180_000
export const DEFAULT_RETAIN_MS = 300_000
export const DEFAULT_SWEEP_MS = 30_000
export const DEFAULT_MAX_PER_SENDER = 20
export const DEFAULT_MAX_LISTED = 5

/**
 * 配置项全部由 apply(ctx, config) 直接读取（与 gate / ctx-reminder 同写法）。
 * 刻意**不导出 `Config` schema**：本模块既被 profile 层加载，又被 preset 层的
 * `subtalk.mjs` 以普通 import 复用；一旦导出 Cordis 会按 Standard Schema 校验，
 * 在 preset 子上下文里加载会与 profile 配置冲突，导致 `blackpig-subtalk ... never started`。
 */
/**
 * 进程内状态键。形状不对就重建（与 gate / ctx-reminder 同写法）。
 * Shape: `{ bySender: Map<senderId, Map<messageId, Record>>, warned: Set<string>, seq: number }`。
 */
export const MSG_ACK_KEY = Symbol.for('dsh-blackpig-mode:msg-ack:v1')

/** 登记项状态：pending = 已发出未确认；timeout = 超时未认领（仍可被迟到 claimed / discarded 确认）；claimed / discarded = 终态。 */
const PENDING = 'pending'

/**
 * 取（或建）进程内状态。
 * @returns {{ bySender: Map<string, Map<string, object>>, warned: Set<string>, seq: number }}
 */
export function msgAckState() {
  const bag = globalThis
  let current = bag[MSG_ACK_KEY]
  if (current === undefined || current === null || typeof current !== 'object'
    || !(current.bySender instanceof Map) || !(current.warned instanceof Set)) {
    current = { bySender: new Map(), warned: new Set(), seq: 0 }
    bag[MSG_ACK_KEY] = current
  }
  return current
}

/** 正向整数配置，非法就回落默认。 */
function positive(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

/** 会话 id（`session.id ?? agent.id`），与 gate / ctx-reminder 同口径。 */
export function sessionIdOf(agent) {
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

// ── 黑猪树守卫（2027-01 越界修复）────────────────────────────────────────────
// 本模块挂在 profile 层，会收到**所有**会话的 agent/inbox/*。只有确证在黑猪树内
// （自身或沿 parentSession 上溯的任一祖先 preset 是 blackpigmodel / blackpig-worker）
// 的会话才登记 / 安装快照 / 输出 [MSG-STATE]；读不到 preset 一律当「不是」，所以
// 非黑猪会话零登记、零注入。全进程 sweep 只改内部状态，不向任何会话注入。
const BLACKPIG_PRESET_IDS = new Set(['blackpigmodel', 'blackpig-worker'])

/** 读 agent 的 preset id（agentPresets 活绑定优先，读不到退 header.agentPreset）。 */
function guardPresetOf(ctx, agent) {
  let presets
  try { presets = agent?.ctx?.get?.('agentPresets') ?? ctx?.get?.('agentPresets') } catch { presets = undefined }
  if (presets !== undefined && presets !== null) {
    try {
      if (typeof presets.presetForSession === 'function') {
        const id = presets.presetForSession(agent?.session)
        if (typeof id === 'string' && id !== '') return id
      }
    } catch { /* header 兜底 */ }
    try {
      if (typeof presets.composedPreset === 'function') {
        const id = presets.composedPreset(agent?.ctx)
        if (typeof id === 'string' && id !== '') return id
      }
    } catch { /* header 兜底 */ }
  }
  try {
    const id = agent?.session?.header?.agentPreset
    if (typeof id === 'string' && id !== '') return id
  } catch { /* 读不到 */ }
  return undefined
}

/** 该 agent 是否在黑猪树内（自身或任一祖先 preset ∈ 黑猪）。 */
function isBlackpigTreeAgent(ctx, agent) {
  if (agent === undefined || agent === null || typeof agent !== 'object') return false
  let agents
  try { agents = ctx?.get?.('agents') } catch { agents = undefined }
  let current = agent
  const seen = new Set()
  for (let depth = 0; depth < 64; depth += 1) {
    let id
    try { id = current?.session?.id ?? current?.id } catch { id = undefined }
    if (typeof id === 'string' && id !== '') {
      if (seen.has(id)) break
      seen.add(id)
    }
    if (BLACKPIG_PRESET_IDS.has(guardPresetOf(ctx, current))) return true
    let parentId
    try {
      const p = current?.session?.header?.parentSession
      parentId = typeof p === 'string' && p !== '' ? p : undefined
    } catch { parentId = undefined }
    if (parentId === undefined) break
    let next
    try { next = agents?.get?.(parentId) } catch { next = undefined }
    if (next === undefined || next === null) break
    current = next
  }
  return false
}

/**
 * 登记一条「已发出、未确认」的消息。发送成功后调，**永不抛错**（不能因为记账失败
 * 把一次成功的发送变成工具异常）。
 *
 * 幂等：桶以 **完整 messageId** 为键，同一 id 再登记**更新既有记录、绝不追加**。
 * 更新只动 `targetId`（后一次投递若给了更具体的目标就记下来），**不动 `at` / `status` /
 * `seq`** —— 重置 `at` 会把 3 分钟超时时钟往后推，那等于改语义，不允许。
 *
 * @param {{ messageId: string, targetId?: string, senderId: string, at?: number }} input
 * @returns {boolean} 是否真的登记了一条新记录（重复 messageId 返回 false）。
 */
export function recordSent(input) {
  try {
    const messageId = typeof input?.messageId === 'string' ? input.messageId : ''
    const senderId = typeof input?.senderId === 'string' ? input.senderId : ''
    if (messageId === '' || senderId === '') return false
    const state = msgAckState()
    let bucket = state.bySender.get(senderId)
    if (!(bucket instanceof Map)) {
      bucket = new Map()
      state.bySender.set(senderId, bucket)
    }
    const targetId = typeof input?.targetId === 'string' ? input.targetId : ''
    // 跨桶也幂等：消息 id 在整个宿主里全局唯一（`locate()` 就是按这个前提扫所有桶的）。
    // 同一条消息若被两条路径推断出不同的 senderId，不能因此被登记两次。
    for (const other of state.bySender.values()) {
      if (other === bucket) continue
      if (other instanceof Map && other.has(messageId)) return false
    }
    const existing = bucket.get(messageId)
    if (existing !== undefined) {
      // 重复登记：更新而非追加。绝不重置 at/status，超时判定与终态都不变。
      if (targetId !== '' && typeof existing.targetId === 'string' && existing.targetId === '') {
        existing.targetId = targetId
      }
      return false
    }
    state.seq += 1
    bucket.set(messageId, {
      messageId,
      targetId,
      senderId,
      at: typeof input?.at === 'number' && Number.isFinite(input.at) ? input.at : Date.now(),
      status: PENDING,
      claimedAt: undefined,
      discardedAt: undefined,
      timedOutAt: undefined,
      warnedAt: undefined,
      // `warnedAt` = 快照标记时间；`wakeSentAt` = 唤醒**真的发出去过**的时间。
      // 两者分开：状态词只要标记就够，而唤醒要能分辨「标记了但没发出去」（可补发）。
      wakeSentAt: undefined,
      wakeTries: 0,
      wakeSkipLogged: undefined,
      seq: state.seq,
    })
    return true
  } catch {
    return false
  }
}

/** 取 id 的前 `width` 个字符（`width` 超过长度时取全长）。 */
function prefixOf(id, width) {
  const text = String(id ?? '')
  return text.length > width ? text.slice(0, width) : text
}

/**
 * 唤醒消息的标记。**正文里必须有它**：探针/巡检靠 `includes(WAKE_MARKER)` 判
 * 「这条 followup 是不是 msg-ack 发的」，不靠中文措辞（措辞会改）。
 */
export const MSG_ACK_WAKE_MARKER = '[MSG-ACK-WAKE]'

/**
 * 唤醒文案的固定骨架（字节恒定，只插一个短 id）。
 *
 * 为什么**不把超时时长写进来**：`timeoutMs` 可配，写死「3 分钟」会在配置变化时
 * 变成假话；也不写「已过 N 秒」—— 那是连续量。这里只写**配置的实际分钟数**，
 * 由调用方传 `timeoutMs` 算出来，且只在配置变化时才变。
 *
 * 四要素（缺一不可）：
 *   ① 哪条消息（短 id）；② 已超阈值未被认领；③ 这是提示不是失败、**别重发**；
 *   ④ 要确认就查 `blackpig_query({near:"*"})`。
 *
 * 最后一句「本消息只负责唤醒，不代表当前状态」是必须的：followup 进历史后
 * **永久留在上下文里**（README §5 坑 21），状态结论一律由快照承担，快照能撤下，
 * 这句话撤不下，所以它不能陈述状态。
 */
export function wakeTextOf(label, timeoutMs) {
  const minutes = Math.max(1, Math.round((Number(timeoutMs) || DEFAULT_TIMEOUT_MS) / 60_000))
  return `${MSG_ACK_WAKE_MARKER} message ${label} unclaimed >${minutes} min.`
    + 'Hint, not a failure; **do not resend**; state: runtime-context snapshot or blackpig_query({near:"*"}).'
    + ''
}

/**
 * 造一条合法的 user 角色消息（与 `blackpig-file-guard` 的 `noticeMessage()` 同形状，
 * 不 import 宿主包）。`id` 必须存在：宿主用它在收件箱里定位与去重。
 */
function noticeMessage(text) {
  let id
  try {
    id = globalThis.crypto?.randomUUID?.()
  } catch {
    id = undefined
  }
  if (typeof id !== 'string' || id === '') {
    id = `bp-msg-ack-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
  }
  return { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'blackpig-msg-ack', form: 'notice' } }
}

/**
 * 判断发送方**此刻能否被唤醒**（学 watchdog 的 `parentWakeability()`）。
 *
 * 为什么必须查：`followup` 在 fiber 非 ACTIVE 时会**静默丢弃**，而空闲会话被叫醒
 * 恰恰是这里唯一的目的；「不抛错就当成功」＝假送达。另外发送方正在跑的时候发唤醒
 * 是纯打断 —— 它下一步组装时快照自然就在。
 *
 * `fiber.state` 取值（`cordis/src/fiber.ts:147-154`）：
 * PENDING=0 / LOADING=1 / ACTIVE=2 / FAILED=3 / DISPOSED=4 / UNLOADING=5。
 *
 * @returns {{ verdict: 'ready'|'busy'|'unreachable', agent?: object, why: string }}
 */
export function wakeability(agents, senderId) {
  if (typeof senderId !== 'string' || senderId === '') {
    return { verdict: 'unreachable', why: 'sender id is empty' }
  }
  let agent
  try {
    if (agents === undefined || agents === null || typeof agents.get !== 'function') {
      return { verdict: 'unreachable', why: "the agents service is missing or exposes no get()" }
    }
    agent = agents.get(senderId)
  } catch (error) {
    return { verdict: 'unreachable', why: `agents.get() threw: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (agent === undefined || agent === null) {
    return { verdict: 'unreachable', why: 'agents.get(senderId) returned undefined' }
  }
  if (typeof agent.followup !== 'function') {
    return { verdict: 'unreachable', why: 'the agent exposes no followup()' }
  }
  let state
  try {
    state = agent?.ctx?.fiber?.state
  } catch {
    state = undefined
  }
  if (state === 4 || state === 5) {
    return { verdict: 'unreachable', agent, why: `fiber is ${state === 4 ? 'DISPOSED' : 'UNLOADING'}` }
  }
  // 读不到 status 时按**在跑**处理：宁可少发一条唤醒（快照仍在），也不要打断。
  let status
  try {
    status = agent.status
  } catch {
    return { verdict: 'busy', agent, why: 'agent.status is unreadable; treated as running' }
  }
  if (status !== 'idle') {
    return { verdict: 'busy', agent, why: `agent.status is ${String(status)}` }
  }
  return { verdict: 'ready', agent, why: '' }
}

/**
 * 给清单里的每个 id 算一个「在本次清单内唯一」的短标签。
 *
 * 默认仍是前 8 位（文案不变）；只有两个**不同**的 id 前 8 位撞车时才一起加长：
 * 先试 `前8..后4`（如 `33333333..3331`），仍撞车就加长尾部，最后退化成全长 id。
 * 不加这一步的话，共享前缀的不同 id 会在快照里渲染成多行**看起来一模一样**的
 * 文本 —— 读的人会以为「同一条消息登记了多次」，其实是不同的消息
 * （`33333333-...-1/-2/-3` 就是这种）。标签只影响显示，幂等判定永远只用完整 id。
 */
function uniqueLabels(ids) {
  const groups = new Map()
  for (const id of ids) {
    const label = prefixOf(id, 8)
    const group = groups.get(label)
    if (group === undefined) groups.set(label, [id])
    else group.push(id)
  }
  const labels = new Map()
  for (const [base, group] of groups) {
    if (group.length === 1) {
      labels.set(group[0], base)
      continue
    }
    // 前 8 位撞车：这几个 id 一起改用「前8..后N」，N 从小往大试到唯一为止。
    for (let tail = 4; ; tail += 1) {
      const byLabel = new Map()
      for (const id of group) {
        const text = String(id)
        const suffix = tail * 2 >= text.length ? text : text.slice(text.length - tail)
        const label = tail * 2 >= text.length ? text : `${base}..${suffix}`
        const bucket = byLabel.get(label)
        if (bucket === undefined) byLabel.set(label, [id])
        else bucket.push(id)
      }
      const allUnique = [...byLabel.values()].every((bucket) => bucket.length === 1)
      if (allUnique) {
        for (const [label, bucket] of byLabel) labels.set(bucket[0], label)
        break
      }
    }
  }
  return labels
}

/**
 * 为一个发送方算快照文本（纯函数，便于单测/探针直接调用）。
 *
 * **文本必须在状态不变时逐字节相同**（2026-12-04 改，两轮）：宿主用
 * `deepEqualJson(上一条 sections, 本条 sections)` 去重，任何一个字节变了就发一条新快照并
 * 永久留在历史里（实测基线：212 个 turn 请求 → 207 次新增，快照累积到 284,514 字符，其中
 * 96% 由本模块驱动）。
 *
 * 所以这里**只放离散量**，一个字都不随时间或条数漂移：
 *   · 短 id（撞名才加长，`uniqueLabels`）——只随「消息集合」变；
 *   · 状态（未认领 / 未认领（超时告警））——只随「状态迁移」变；
 *   · 溢出条目只给**固定一句话**，不写 N —— N 会随桶长度抖动。
 *   **不放时间**：秒数每个请求 +1 ⇒ 每个请求一条新快照；连「刚刚 / 超过 1 分钟」这种档位
 *   也不放 —— 对读的人做的是同一件事，唯一有行动意义的是超时那条线，而超时由
 *   `（超时告警）` 这个**状态词**表达，不需要时长。若将来有人想加回「多久了」，先想清楚
 *   那等于每次跨档都新增一条快照。
 *
 * · `pending`（未超时）→ `[MSG-STATE] aa4ba466 未认领`
 * · `timeout`（超时，只告警一次）→ `[MSG-STATE] aa4ba466 未认领（超时告警）`
 * · `claimed` / `discarded` → **不进快照**（终态无需行动；全部确认完 ⇒ 返回 `''`）
 * · 没有任何需要行动的条目 → `''`（撤下快照）
 *
 * @param {Map<string, object>} bucket - 某发送方的登记表。
 * @param {number} now - 当前时间（ms）。**只用于判定，不参与文本**（保留参数是为了调用
 *   方/单测的签名稳定，以及将来若要按时间过滤也还在同一个入口）。
 * @param {{ maxListed?: number, timeoutMs?: number, retainMs?: number }} opts
 * @returns {string}
 */
export function renderSenderText(bucket, now, opts = {}) {
  if (!(bucket instanceof Map) || bucket.size === 0) return ''
  const maxListed = positive(opts.maxListed, DEFAULT_MAX_LISTED)
  // `opts.timeoutMs` / `opts.retainMs` / `now` 刻意**不参与文本**：它们都是会连续变化的量，
  // 一旦进文本，宿主就每个请求新增一条快照（见上面的注释）。参数保留只是为了签名稳定
  // （probe / 单测 / `senderIsSettled` 都按这个形状调用）。
  // 双保险：桶键已经是完整 messageId（recordSent 幂等），这里再按 id 收一遍。
  // 任何来源（旧版本遗留在 globalThis 上的状态、手工塞进桶的条目、未来新增的写入路径）
  // 只要撞上同一个 id，就只保留**最先登记**的那条，绝不渲染成两行。
  // 按 id 而非按渲染后的文本去重：前缀相同的不同消息是不同消息，允许各占一行。
  const seen = new Map()
  for (const record of bucket.values()) {
    const id = typeof record?.messageId === 'string' ? record.messageId : ''
    if (id === '') continue
    if (seen.has(id)) continue
    seen.set(id, record)
  }
  const records = [...seen.values()]
  if (records.length === 0) return ''
  const labels = uniqueLabels(records.map((r) => r.messageId))
  const rows = []
  for (const record of records) {
    if (record.status === PENDING) {
      rows.push({
        seq: record.seq,
        state: 'pending',
        text: `${MSG_ACK_MARKER} ${labels.get(record.messageId)} unclaimed`,
      })
      continue
    }
    if (record.status === 'timeout') {
      rows.push({
        seq: record.seq,
        state: 'timeout',
        text: `${MSG_ACK_MARKER} ${labels.get(record.messageId)} unclaimed (overdue alert)`,
      })
      continue
    }
    // claimed / discarded：终态，**不进快照**（2026-12-03 裁定）。模型对「目标已认领」
    // 不需要任何行动；把终态也列出来会让 V1 的判据变成「等满 retainMs 才空」。确认 =
    // 无事可做 ⇒ 该条直接从快照里消失，全部确认完 ⇒ 整块返回 ''（宿主撤下）。
    // 登记项本身仍留在表里，直到 sweep 在 retainMs 之后删除（上限与审计用）。
    continue
  }
  if (rows.length === 0) return ''
  // 超时（需要行动）排在前面，其次按登记顺序。
  rows.sort((a, b) => (a.state === 'timeout' ? 0 : 1) - (b.state === 'timeout' ? 0 : 1) || a.seq - b.seq)
  const listed = rows.slice(0, maxListed).map((r) => r.text)
  // 溢出条目：只给**固定一句话**，既不写 N 也不写 maxListed（2026-12-04 改，两轮）。
  // N = rows.length - maxListed 会随桶长度抖动 ⇒ 每变一次就新增一条快照；写成
  // `前 5 条` 也一样（maxListed 可配）。这一行不带 [MSG-STATE] 前缀：它不是某条消息的状态，
  // 带上会被探针/正则当成一条消息计数。
  if (rows.length > maxListed) listed.push(' (more unclaimed)')
  // 一块文本、`\n` 分隔：快照只会「整体替换」，永远不会累积成 1/2/3 块。
  // legend 也必须是**固定字节**：旧版把 `alert after ${timeoutMs/1000}s` 写进来，虽然只在
  // 配置变化时才变，但它把「阈值」这件会变的事钉进了文案；现在阈值只由状态词体现。
  // 措辞上**刻意不写「超时告警」四个字**（行内才有那个词）：探针与巡检脚本都以
  // `text.includes('超时告警')` 判「这一条是不是告警」，legend 里带同一个词会让每一次
  // 请求都被判成告警（2026-12-04 实测踩到）。
  const legend = rows.some((r) => r.state === 'pending' || r.state === 'timeout')
    ? `\n${MSG_ACK_MARKER} legend: unclaimed = target has not started; "alert" = overdue; others need no action.`
    : ''
  return listed.join('\n') + legend
}

/**
 * 某一发送方当前是否「全部确认完」（快照可以撤下）。
 * @param {Map<string, object>} bucket
 * @param {number} now
 * @param {{ maxListed?: number, timeoutMs?: number, retainMs?: number }} opts
 * @returns {boolean}
 */
export function senderIsSettled(bucket, now, opts = {}) {
  return renderSenderText(bucket, now, opts).includes(MSG_ACK_MARKER) === false
}

/**
 * 把一条宿主事件载荷映射成「这是哪条消息、哪个发送方」。
 *
 * 三种来源：
 *   ① `agent/inbox/claimed` / `agent/inbox/discarded`：`payload.message`，`payload.turn`（claimed 才有）；
 *   ② `agent/inbox/inserted`：`payload.message`（只在有 `source.senderSessionId` 时才有归属，
 *      宿主自己的 `send_message` 会带，普通用户 prompt 不带 ⇒ 记成 NULL_SENDER）；
 *   ③ `session/event` 的 `agent/inbox/spliced`：`data.inserted[]` / 被移出的 `inserted` 项，
 *      每个消息带 `source.senderSessionId` —— 这是**宿主所有投递路径**（工具、prompt、修复）
 *      都必经的持久事实，用于在 recordSent 没被调用（例如宿主原生 `send_message`）时反推。
 *
 * @param {string} type - 事件名。
 * @param {object} payload - 事件载荷。
 * @returns {{ kind: 'claimed'|'discarded'|'inserted', messages: Array<{ id: string, senderId: string|undefined }> }}
 */
export function classifyInboxEvent(type, payload) {
  const one = (message) => ({
    id: typeof message?.id === 'string' ? message.id : '',
    senderId: typeof message?.source?.senderSessionId === 'string' ? message.source.senderSessionId : undefined,
  })
  const kind = type === 'agent/inbox/claimed' ? 'claimed'
    : type === 'agent/inbox/discarded' ? 'discarded'
      : type === 'agent/inbox/inserted' ? 'inserted'
        : null
  if (kind === null) return { kind: null, messages: [] }
  const messages = []
  const direct = one(payload?.message)
  if (direct.id !== '') messages.push(direct)
  for (const item of Array.isArray(payload?.messages) ? payload.messages : []) {
    const mapped = one(item)
    if (mapped.id !== '') messages.push(mapped)
  }
  return { kind, messages }
}

/** 在全局登记表里按 messageId 找记录（跨发送方；消息 id 全局唯一）。 */
function locate(state, messageId) {
  for (const bucket of state.bySender.values()) {
    const record = bucket.get(messageId)
    if (record !== undefined) return { bucket, record }
  }
  return undefined
}

/**
 * 插件入口。
 * @param ctx - profile 层插件上下文。
 * @param {object} config - `{ enabled?, timeoutMs?, sweepMs?, retainMs?, maxPerSender?, maxListed?, trackInserted? }`
 */
export function apply(ctx, config) {
  if (config?.enabled === false) return
  const timeoutMs = positive(config?.timeoutMs, DEFAULT_TIMEOUT_MS)
  const sweepMs = positive(config?.sweepMs, DEFAULT_SWEEP_MS)
  const retainMs = positive(config?.retainMs, DEFAULT_RETAIN_MS)
  const maxPerSender = positive(config?.maxPerSender, DEFAULT_MAX_PER_SENDER)
  const maxListed = positive(config?.maxListed, DEFAULT_MAX_LISTED)
  /** 宿主原生投递（没有 recordSent）也用 inserted 事件补登记 sender = message.source.senderSessionId。 */
  const trackInserted = config?.trackInserted !== false
  const renderOpts = { timeoutMs, retainMs, maxListed }
  const state = msgAckState()

  const warnOn = (key, message) => {
    if (state.warned.has(key)) return
    state.warned.add(key)
    const line = `blackpig-msg-ack: ${message}`
    try { ctx.logger?.warn?.(line) } catch { /* ignore */ }
    try { console.warn(line) } catch { /* ignore */ }
  }
  // 进程级诊断窗口：探针/维护者看得到每一次状态迁移，且不依赖 ctx.logger。
  const trace = (message) => {
    try { ctx.logger?.info?.(`blackpig-msg-ack: ${message}`) } catch { /* ignore */ }
    try { console.log(`blackpig-msg-ack: ${message}`) } catch { /* ignore */ }
  }

  /**
   * 标记一条消息的终态；已终态就不重复标（claimed 之后再来 discarded 不改写)。
   * 2026-12-16：`timeout` 不是最终态 —— 迟到的真实 claimed / discarded 仍能确认它
   * （否则过期告警会永久留在快照里）。已 claimed/discarded 的不再被任何后续事件改写。
   */
  const mark = (record, status, now) => {
    const lateConfirm = record.status === 'timeout' && (status === 'claimed' || status === 'discarded')
    if (record.status !== PENDING && !lateConfirm) return false
    record.status = status
    if (status === 'claimed') record.claimedAt = now
    else if (status === 'discarded') record.discardedAt = now
    else if (status === 'timeout') record.timedOutAt = now
    trace(`message ${record.messageId} (sender ${record.senderId} -> ${record.targetId || '?'}) -> ${status}`)
    return true
  }

  // ① 宿主事件：被回合认领 / 被丢弃 / 进箱（反推未调用 recordSent 的投递）。
  try {
    ctx.on('agent/inbox/claimed', (payload) => {
      try {
        const now = Date.now()
        const { messages } = classifyInboxEvent('agent/inbox/claimed', payload)
        for (const message of messages) {
          const found = locate(state, message.id)
          if (found !== undefined) mark(found.record, 'claimed', now)
          else trace(`claimed unknown message ${message.id} (turn ${payload?.turn ?? '?'}) — not registered`)
        }
      } catch (error) {
        warnOn('claimed-threw', `agent/inbox/claimed handler threw: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
    ctx.on('agent/inbox/discarded', (payload) => {
      try {
        const now = Date.now()
        const { messages } = classifyInboxEvent('agent/inbox/discarded', payload)
        for (const message of messages) {
          const found = locate(state, message.id)
          if (found !== undefined) mark(found.record, 'discarded', now)
        }
      } catch (error) {
        warnOn('discarded-threw', `agent/inbox/discarded handler threw: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
    if (trackInserted) {
      ctx.on('agent/inbox/inserted', (payload) => {
        try {
          // 黑猪树守卫：非黑猪会话投进箱的消息不登记（零登记）。
          if (!isBlackpigTreeAgent(ctx, payload?.agent)) return
          const { messages } = classifyInboxEvent('agent/inbox/inserted', payload)
          for (const message of messages) {
            if (locate(state, message.id) !== undefined) continue
            // 没登记过、也没有来源会话（= 不是 agent 间投递）⇒ 不记，避免把用户 prompt 当消息。
            if (message.senderId === undefined) continue
            recordSent({ messageId: message.id, targetId: sessionIdOf(payload?.agent) ?? '', senderId: message.senderId })
            trace(`inserted ${message.id} inferred sender=${message.senderId} (no recordSent seen)`)
          }
        } catch (error) {
          warnOn('inserted-threw', `agent/inbox/inserted handler threw: ${error instanceof Error ? error.message : String(error)}`)
        }
      })
    }
  } catch (error) {
    warnOn('inbox-subscribe', `could not subscribe to agent/inbox/*: ${error instanceof Error ? error.message : String(error)}`)
  }

  // ② 定时扫描：超时 → 只告警一次 + 唤醒发送方一次；终态后 retainMs 移除；每桶上限 maxPerSender。
  const agentsOf = () => {
    try { return typeof ctx.get === 'function' ? ctx.get('agents') : undefined } catch { return undefined }
  }
  /**
   * 超时那一刻的「唤醒」处理。
   *
   * 2026-12-27（1.2.16）：不再向协调者 followup 注入 `[MSG-ACK-WAKE]` 提示。
   * 未认领/超时状态仍由 runtime-context 快照、面板与 trace 展示（内部记录即可）；
   * 这里只把 `wakeSentAt` 记一次，避免每轮 sweep 重复扫描，且不产生任何发给
   * 协调者的 user 消息。判重仍只看 `wakeSentAt`。
   */
  const wakeSender = (record, now) => {
    if (typeof record.wakeSentAt === 'number') return 'already'
    record.wakeSentAt = now
    record.wakeTries = (Number.isFinite(record.wakeTries) ? record.wakeTries : 0) + 1
    record.wakeSkipLogged = undefined
    trace(`wake suppressed ${record.messageId} (sender ${record.senderId}) — no coordinator followup`)
    return 'suppressed'
  }

  const sweep = () => {
    const now = Date.now()
    try {
      for (const [senderId, bucket] of state.bySender) {
        for (const [messageId, record] of bucket) {
          if (record.status === PENDING) {
            if (now - record.at > timeoutMs) {
              record.status = 'timeout'
              record.timedOutAt = now
              record.warnedAt = now
              trace(`message ${messageId} (sender ${senderId} -> ${record.targetId || '?'}) -> timeout after ${Math.round((now - record.at) / 1000)}s (alerted once)`)
              // 标记之后再唤醒：先落状态，唤醒即便抛错，快照也已经变成「未认领（超时告警）」。
              try {
                wakeSender(record, now)
              } catch (error) {
                trace(`wake threw for ${messageId}: ${error instanceof Error ? error.message : String(error)}`)
              }
            }
            continue
          }
          // 已超时但上一轮没发出去（发送方当时 busy / 不在注册表）：**补发一次**。
          // 只看 wakeSentAt：发过的绝不重发（V2）。状态已经是 timeout 的条目不再改状态。
          if (record.status === 'timeout' && typeof record.wakeSentAt !== 'number') {
            try {
              wakeSender(record, now)
            } catch (error) {
              trace(`wake retry threw for ${messageId}: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
          const settledAt = record.claimedAt ?? record.discardedAt ?? record.timedOutAt
          if (typeof settledAt === 'number' && now - settledAt > retainMs) bucket.delete(messageId)
        }
        if (bucket.size > maxPerSender) {
          // 先丢最早终态，再丢最早的 pending，直到回到上限。
          const rows = [...bucket.values()]
          rows.sort((a, b) => (a.status === PENDING ? 1 : 0) - (b.status === PENDING ? 1 : 0) || a.seq - b.seq)
          const drop = rows.slice(0, bucket.size - maxPerSender)
          for (const record of drop) bucket.delete(record.messageId)
          warnOn(`cap:${senderId}`, `sender ${senderId} exceeded maxPerSender=${maxPerSender}; dropped ${drop.length} oldest entr${drop.length === 1 ? 'y' : 'ies'} (${drop.map((r) => r.messageId).join(', ')})`)
        }
        if (bucket.size === 0) state.bySender.delete(senderId)
      }
    } catch (error) {
      warnOn('sweep-threw', `sweep threw: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const timer = setInterval(sweep, sweepMs)
  try { timer.unref?.() } catch { /* ignore */ }
  // 0.3.0 的 cordis 不再发射 `dispose` 事件：改用 ctx.effect 清理定时器。
  try {
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => () => { try { clearInterval(timer) } catch { /* ignore */ } }, 'blackpig-msg-ack sweep timer')
    }
  } catch { /* ignore */ }

  // ③ 给每个 agent 装可撤回快照（只有「作为发送方有未确认消息」时才出文本）。
  const fibers = new Map()
  const BLACKPIG_TREE_IDS = new Set(['blackpigmodel', 'blackpig-worker'])
  const install = (agent) => {
    if (agent === undefined || agent === null || fibers.has(agent)) return
    // 黑猪树守卫：只有黑猪树内会话才装 [MSG-STATE] 快照（非黑猪零注入）。
    if (!isBlackpigTreeAgent(ctx, agent)) return
    const scope = agent?.ctx
    if (scope === undefined || scope === null || typeof scope.inject !== 'function') return
    const senderId = sessionIdOf(agent)
    if (senderId === undefined) return
    const fiber = scope.inject(['systemPrompt'], (agentScope) => {
      agentScope.systemPrompt.context({
        name: MSG_ACK_CONTEXT_NAME,
        order: 1020,
        required: true,
        interpolate: false,
        text: () => {
          if (!isBlackpigTreeAgent(ctx, agent)) return ''
          const bucket = state.bySender.get(senderId)
          if (!(bucket instanceof Map)) return ''
          return renderSenderText(bucket, Date.now(), renderOpts)
        },
      })
    })
    fibers.set(agent, () => { try { fiber?.dispose?.() } catch { /* ignore */ } })
  }
  try {
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    for (const agent of agents?.list?.() ?? []) install(agent)
    ctx.on('agent/created', ({ agent }) => install(agent))
    ctx.on('agent/disposed', ({ agent }) => {
      try { fibers.get(agent)?.() } catch { /* ignore */ }
      fibers.delete(agent)
    })
    // 切模式事件：立刻撤下该会话的 [MSG-STATE] 快照（text() 本身已复查黑猪树）。
    ctx.on('agent-preset/selected', (payload) => {
      try {
        const selected = typeof payload === 'string'
          ? ''
          : (typeof payload?.agentPreset === 'string' ? payload.agentPreset
            : (typeof payload?.data?.agentPreset === 'string' ? payload.data.agentPreset : ''))
        const shouldDispose = selected === '' || !BLACKPIG_TREE_IDS.has(selected)
        const sid = typeof payload === 'string'
          ? payload
          : (typeof payload?.sessionId === 'string' ? payload.sessionId
            : (typeof payload?.id === 'string' ? payload.id
              : (typeof payload?.session?.id === 'string' ? payload.session.id : '')))
        if (sid === '') return
        for (const agent of [...fibers.keys()]) {
          let id
          try { id = sessionIdOf(agent) } catch { id = undefined }
          if (id === sid && shouldDispose) {
            try { fibers.get(agent)?.() } catch { /* ignore */ }
            fibers.delete(agent)
          }
        }
        // 切回黑猪：下一次安装入口可能不再来（无 pre-step），这里补装。
        if (selected !== '' && BLACKPIG_TREE_IDS.has(selected)) {
          try {
            const live = typeof ctx.get === 'function' ? ctx.get('agents')?.get?.(sid) : undefined
            if (live !== undefined && live !== null) install(live)
          } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
    })
  } catch (error) {
    warnOn('snapshot-install', `could not install runtime-context snapshot: ${error instanceof Error ? error.message : String(error)}`)
  }

  // ④ `agent/status=idle` **刻意不清**：发送方可能跨轮等子代理，清掉就等于把未确认的消息弄丢。
  //    这里只记一条 debug，便于和 gate（idle 清状态）区分开。
  try {
    ctx.on('agent/status', (payload) => {
      if (payload?.status !== 'idle') return
      const id = sessionIdOf(payload?.agent)
      const bucket = id === undefined ? undefined : state.bySender.get(id)
      if (bucket instanceof Map && bucket.size > 0) trace(`sender ${id} went idle with ${bucket.size} tracked message(s) — kept (no idle clearing)`)
    })
  } catch { /* ignore */ }
}
