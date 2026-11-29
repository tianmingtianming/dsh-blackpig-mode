/**
 * blackpig-missions — 任务台账：**派出去但没确认完成**的活一直挂着，每次派活列给协调者看。
 *
 * ── 为什么要有它（2026-11-29，批次三）────────────────────────────────────────
 * 「工人结算了」不等于「活干完了」。实测里最常见的两种漏账：
 *   ① 工人正常结算（stopReason=completed）但**零输出 / 半成品** —— 宿主的结算通知照发，
 *      协调者看到「已完成」就不再看第二眼，那件活从此消失；
 *   ② 工人被 dispose / 卡住 → 结算通知可能压根没到（那由看门狗的 `[SETTLE-MISSED]` 管），
 *      但「这件事还没人做完」这条事实没有任何地方记着。
 * 结算对账（`blackpig-watchdog`）解决的是 ② 的**通知缺失**，它一旦把通知补上就结账；
 * 本模块解决的是 ① 与「补上通知之后仍然没人确认」：**只有显式关闭才算完成**。
 *
 * ── 谁能关（两条，且只有两条）───────────────────────────────────────────────
 *   · **重派同一 `task` 标签** —— 隐式关掉旧的那条（同一件事有人接手了）；
 *   · **`task: <slug> CLOSE`** —— 显式放弃（写在 brief 里，或直接写进 `task` 参数）。
 * 不新增关闭工具：工具面已经够长，brief 内的约定式零成本。
 * **不按时间自动删**：卡住的记录正是最该看的，按时间清理等于把最该看的先扔掉。
 *
 * ── 落盘 ──────────────────────────────────────────────────────────────────
 * `os.homedir()/.dsh/blackpig-missions/<sha256(callerSessionId)[0:16]>.json`
 *   （用 `os.homedir()`，**不跟 `DSH_HOME`**：台账是「这台机器的这个协调者派过什么」，
 *    与 profile 无关；也与 `blackpig-worklog` / `blackpig-settle-ledger` 同一取舍。）
 * 一协调者一文件（不是一记录一文件）：判据天然按 caller 聚合，一次读就把它的全部欠账
 * 拿到；反过来若一记录一文件，列出「最近 3 条」要先扫全目录。
 * 记录形状（字段只留这些，**不加没人消费的字段**）：
 *
 *   {"callerSessionId":"…","items":[
 *     {"task":"t-fix-parser","childId":"…","brief":"<前 80 字>",
 *      "dispatchedAt":1793263653900,"state":"open","note":"<可选>"}]}
 *
 *   · 上限 **每会话 50 条**：超出按 `dispatchedAt` 最旧淘汰，并 warn 一行；
 *   · **不自动过期**：没有 TTL 字段、没有定时器（这是与 worklog / settle-ledger 的关键差别）。
 *   · 文件数不设上限：一个协调者一个文件，文件数 = 会话数，天然有限；这里**不引入**
 *     第四个清理策略（用户裁定：卡住的记录只在重派 / 显式 CLOSE 时消失）。
 *
 * ── 纯叶子模块（别给它加 apply()）────────────────────────────────────────────
 * 没有 `apply()`、没有事件订阅，只被 `blackpig-roster.mjs`（preset 层）import。
 * 理由与 `blackpig-retention.mjs` 相同：一旦它也成了有 `apply()` 的插件，preset 去
 * import 一个 profile 层插件会把挂载层级反转，将来谁挪动它就整套起不来。
 *
 * ── 失败安全 ───────────────────────────────────────────────────────────────
 * 台账是旁路记录：任何异常都由调用方 catch + warn 后忽略，**绝不影响派活本身**，
 * 也绝不影响回执里的其它内容。
 *
 * @module blackpig-mode/blackpig-missions
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

/** 台账目录名，落在 `os.homedir()/.dsh/` 下。 */
export const MISSIONS_DIR_NAME = 'blackpig-missions'

/** 每个协调者最多挂多少条（超出按 `dispatchedAt` 最旧淘汰）。 */
export const MISSIONS_ITEMS_MAX = 50

/** 回执里最多列几条未闭合项（多的写 `+N more`）。 */
export const UNCLOSED_LINES_MAX = 3

/** 记录里 brief 只留前多少字（避免把整份 brief 写盘）。 */
export const BRIEF_SNIPPET_MAX = 80

/** 唯一合法的 `state`。旧版本若写过别的值，读回时按 open 处理（宁可多列，不可漏账）。 */
export const STATE_OPEN = 'open'

/** 结算台账目录名（只为判「这个工人到底结束没有」，本模块不写它）。 */
export const SETTLE_DIR_NAME = 'blackpig-settle-ledger'

/**
 * 结算台账目录的环境变量覆盖（与 `blackpig-watchdog.mjs` 的同名常量逐字一致）。
 *
 * 只读别人的台账；这里复制一份常量而不是 import 看门狗模块 —— 看门狗有 `apply()`
 * 且挂在 preset 的 plugins 里，preset 层的 roster 再去 import 它会把挂载关系搞乱。
 */
export const SETTLE_DIR_ENV = 'DSH_BLACKPIG_SETTLE_LEDGER_DIR'

/** 时间差 → `3h ago` / `12m ago` / `40s ago` / `2d ago`（拿不到就是空串）。 */
export function formatAgo(ms) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const sec = Math.floor(ms / 1000)
  if (sec < 60) return `${sec}s ago`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hour = Math.floor(min / 60)
  if (hour < 48) return `${hour}h ago`
  return `${Math.floor(hour / 24)}d ago`
}

/** 台账目录：`os.homedir()/.dsh/blackpig-missions`（解析失败返回空串）。 */
export function missionsDir() {
  try {
    return path.join(homedir(), '.dsh', MISSIONS_DIR_NAME)
  } catch {
    return ''
  }
}

/**
 * 一个协调者的台账文件名（`sha256(id)[0:16].json`）。
 *
 * 用哈希而不是原 id：会话 id 可能含非法字符或超长；16 位十六进制（64 bit）在
 * 「一台机器几千个会话」的量级上碰撞概率可忽略。
 *
 * @param callerSessionId - 协调者会话 id。
 * @returns {string} 文件名；id 为空时返回空串（调用方据此放弃）。
 */
export function missionFileName(callerSessionId) {
  if (typeof callerSessionId !== 'string' || callerSessionId === '') return ''
  try {
    return createHash('sha256').update(callerSessionId, 'utf8').digest('hex').slice(0, 16) + '.json'
  } catch {
    return ''
  }
}

/** 台账文件的绝对路径（不可用时返回空串）。 */
export function missionFile(callerSessionId) {
  const dir = missionsDir()
  const name = missionFileName(callerSessionId)
  if (dir === '' || name === '') return ''
  return path.join(dir, name)
}

/**
 * 一条记录归一化：只认形状正确的字段，坏值一律丢弃（不猜、不补默认值）。
 *
 * `state` 只有 `open` 一个合法值；旧版本 / 手改文件里出现别的值也按 `open` 处理 ——
 * 台账的失败方向必须是「多列一条」，不是「悄悄漏掉一条」。
 */
function normalizeItem(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const task = typeof raw.task === 'string' ? raw.task.trim() : ''
  if (task === '') return null
  return {
    task,
    childId: typeof raw.childId === 'string' ? raw.childId : '',
    brief: typeof raw.brief === 'string' ? raw.brief : '',
    dispatchedAt: Number.isFinite(raw.dispatchedAt) ? raw.dispatchedAt : 0,
    state: STATE_OPEN,
    ...typeof raw.note === 'string' && raw.note !== '' ? { note: raw.note } : {},
  }
}

/**
 * 读一个协调者的台账。
 *
 * 任何异常（目录不存在 / 半截 JSON / 读盘失败）都返回空 items —— 台账读不到时
 * 只表现为「这次回执没有未闭合清单」，绝不编一条出来。
 *
 * @param callerSessionId - 协调者会话 id。
 * @returns {{ callerSessionId: string, items: Array<object>, readable: boolean }}
 */
export function readMissions(callerSessionId) {
  const empty = { callerSessionId, items: [], readable: false }
  const file = missionFile(callerSessionId)
  if (file === '') return empty
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return { ...empty, readable: true }
    // 文件里的 callerSessionId 与当前不一致 ⇒ 视作空（hash 撞车 / 文件被换）。
    if (typeof parsed.callerSessionId === 'string' && parsed.callerSessionId !== callerSessionId) {
      return { ...empty, readable: true }
    }
    const items = Array.isArray(parsed.items) ? parsed.items : []
    return {
      callerSessionId,
      items: items.map(normalizeItem).filter((item) => item !== null),
      readable: true,
    }
  } catch {
    return empty
  }
}

/**
 * 写一个协调者的台账（原子替换：同目录临时文件 + rename，避免读到半截 JSON）。
 *
 * 上限在这里强制：超出 {@link MISSIONS_ITEMS_MAX} 时按 `dispatchedAt` **最旧**淘汰，
 * 并且只 warn 一行（这是「记录多到爆」的信号，不是每次派活都该出现的噪声）。
 * 空 items ⇒ 删掉文件（没有欠账就不该留空壳；否则下一次读到的是个空台账）。
 *
 * @param callerSessionId - 协调者会话 id。
 * @param items - 记录数组（本函数会原样写，调用方已归好序）。
 * @param warn - 只记日志的 warn。
 * @returns {{ evicted: number, written: number }}
 */
export function writeMissions(callerSessionId, items, warn) {
  const file = missionFile(callerSessionId)
  if (file === '') return { evicted: 0, written: 0 }
  const list = items.filter((item) => item !== null && typeof item === 'object')
  let evicted = 0
  if (list.length > MISSIONS_ITEMS_MAX) {
    // 按 dispatchedAt 升序淘汰最旧的；同刻记录按原次序（稳定排序，不抖）。
    const order = list.map((item, index) => ({ item, index }))
    order.sort((a, b) => a.item.dispatchedAt - b.item.dispatchedAt || a.index - b.index)
    const drop = new Set(order.slice(0, list.length - MISSIONS_ITEMS_MAX).map((row) => row.index))
    const kept = list.filter((_item, index) => !drop.has(index))
    evicted = drop.size
    list.length = 0
    list.push(...kept)
  }
  if (evicted > 0 && typeof warn === 'function') {
    warn(
      `任务台账超过 ${MISSIONS_ITEMS_MAX} 条，淘汰了最旧的 ${evicted} 条` +
        `（caller=${String(callerSessionId).slice(0, 8)}，未闭合项多说明有活派出去一直没关）`,
    )
  }
  try {
    if (list.length === 0) {
      fs.rmSync(file, { force: true })
      return { evicted, written: 0 }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ callerSessionId, items: list }), 'utf8')
    try {
      fs.renameSync(tmp, file)
    } catch (error) {
      try {
        fs.rmSync(tmp, { force: true })
      } catch {
        // 临时文件残留不影响判定（下次写会覆盖同名 pid 的 tmp）。
      }
      throw error
    }
  } catch (error) {
    if (typeof warn === 'function') {
      warn(
        'writing the task ledger failed; the dispatch itself is unaffected: ' +
          (error instanceof Error ? error.message : String(error)),
      )
    }
    return { evicted, written: 0 }
  }
  return { evicted, written: list.length }
}

/** brief 摘录：压成一行 + 截到 80 字（记录不该把整份 brief 抄进盘）。 */
export function briefSnippet(text) {
  if (typeof text !== 'string') return ''
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= BRIEF_SNIPPET_MAX ? flat : flat.slice(0, BRIEF_SNIPPET_MAX)
}

/**
 * 派发成功后落一条 open 记录；同一 slug 的旧 open 记录**就地替换**（隐式关，closedBy=replace）。
 *
 * 替换而不是「标记 done」：台账只服务「还有什么没关」这一个问题，被接手的旧记录
 * 留着只会让清单变长、又没人消费「它曾经被替换过」这个事实（所以也不加那个字段）。
 *
 * @param {object} input
 * @param {string} input.callerSessionId - 协调者会话 id。
 * @param {string} input.task - 归一化后的 slug。
 * @param {string} input.childId - 新派出的子会话 id。
 * @param {string} input.brief - 本次 brief 原文（只留前 80 字）。
 * @param {number} [input.now] - 派发时刻。
 * @param {Function} [input.warn] - warn。
 * @returns {{ replaced: boolean, evicted: number }}
 */
export function recordDispatch({ callerSessionId, task, childId, brief, now, warn }) {
  const slug = typeof task === 'string' ? task.trim() : ''
  if (callerSessionId === '' || slug === '') return { replaced: false, evicted: 0 }
  const current = readMissions(callerSessionId)
  const kept = current.items.filter((item) => item.task !== slug)
  const replaced = kept.length !== current.items.length
  kept.push({
    task: slug,
    childId: typeof childId === 'string' ? childId : '',
    brief: briefSnippet(brief),
    dispatchedAt: Number.isFinite(now) ? now : Date.now(),
    state: STATE_OPEN,
  })
  const result = writeMissions(callerSessionId, kept, warn)
  return { replaced, evicted: result.evicted }
}

/**
 * 删掉某个 slug 的 open 记录（显式 `task: <slug> CLOSE`）。
 *
 * @param callerSessionId - 协调者会话 id。
 * @param task - slug。
 * @param warn - warn。
 * @returns {object|undefined} 被删掉的那条（没有记录时 `undefined`）。
 */
export function closeMission(callerSessionId, task, warn) {
  const slug = typeof task === 'string' ? task.trim() : ''
  if (callerSessionId === '' || slug === '') return undefined
  const current = readMissions(callerSessionId)
  const removed = current.items.find((item) => item.task === slug)
  if (removed === undefined) return undefined
  const kept = current.items.filter((item) => item.task !== slug)
  writeMissions(callerSessionId, kept, warn)
  return removed
}

// ── CLOSE 指令解析 ──────────────────────────────────────────────────────────

/** `task` 参数直接写成 `<slug> CLOSE`（例：`task: "t-a CLOSE"`）。 */
const CLOSE_IN_ARG_RE = /^\s*([A-Za-z0-9._-]+)\s+close\s*$/i

/**
 * brief 里的独立指令行：`task: <slug> CLOSE`。
 *
 * 三条约束，缺一不可（否则正常 brief 里的 `TASK: … close the gap` 会被误判成关账）：
 *   · 必须从**行首**开始（`TASK:` 段落在行首，但后面得跟 slug + 独立词 CLOSE）；
 *   · slug 只许 `[a-z0-9._-]`（与 `normalizeTaskSlug` 同一字符集）；
 *   · `CLOSE` 必须是行内最后一个词（允许尾随 `.` / `,` / `;`）。
 */
const CLOSE_IN_BRIEF_RE = /(?:^|[\r\n])[ \t]*task[ \t]*:[ \t]*([a-z0-9._-]{1,64})[ \t]+close\b[ \t]*[.,;]?[ \t]*(?=$|[\r\n])/i

/**
 * 解析「这一调用是不是一次 CLOSE」。
 *
 * `task` 参数优先（更不可能误判），其次看 brief。CLOSE 是**不派活**的调用，
 * 所以它在 `delegate()` 里排在 preset / brief 结构校验之前 —— 一条 CLOSE 指令
 * 既不需要 preset 也不需要 TASK/INPUT/OUT 三段。
 *
 * @param rawTask - 工具入参 `task`。
 * @param prompt - 工具入参 `prompt`（brief 原文）。
 * @returns {string} 要关的 slug；不是 CLOSE 调用时返回空串。
 */
export function parseCloseDirective(rawTask, prompt) {
  if (typeof rawTask === 'string') {
    const hit = CLOSE_IN_ARG_RE.exec(rawTask)
    if (hit !== null) return hit[1].toLowerCase()
  }
  if (typeof prompt === 'string' && prompt !== '') {
    const hit = CLOSE_IN_BRIEF_RE.exec(prompt)
    if (hit !== null) return hit[1].toLowerCase()
  }
  return ''
}

// ── 未闭合项的状态（只写拿得准的，拿不准就只写时间）────────────────────────

/** 取 `agents` 服务（`ctx.reflect.get(name,false)`：不要求写进 inject）。 */
function agentsOf(ctx) {
  try {
    const reflect = ctx?.reflect
    if (reflect !== undefined && reflect !== null && typeof reflect.get === 'function') {
      const service = reflect.get('agents', false)
      if (service !== undefined && service !== null) return service
    }
  } catch {
    // 读不到 ⇒ 当没有这个服务。
  }
  return undefined
}

/** 结算台账目录：env 覆盖优先，否则 `os.homedir()/.dsh/blackpig-settle-ledger`。 */
function settleDir() {
  try {
    const override = process.env?.[SETTLE_DIR_ENV]
    if (typeof override === 'string' && override.trim() !== '') return path.resolve(override.trim())
  } catch {
    // env 读不到就走默认。
  }
  try {
    return path.join(homedir(), '.dsh', SETTLE_DIR_NAME)
  } catch {
    return ''
  }
}

/**
 * 读协调者结算台账里**已经结束**的子会话 id 集合。
 *
 * 只服务「这个工人到底结束没有」这一个判断：`blackpig-watchdog` 在 `subagent/end`
 * 时写台账，所以台账里有它 = 宿主已结算（人已结束）；没有 = 我们**没看到**它结束，
 * 可能是还在跑、可能是记录被清理策略清掉、也可能进程重启过。
 *
 * @param callerSessionId - 协调者会话 id。
 * @returns {Set<string>|null} 集合；读不到 / 目录不存在时 `null`（= 没有信息）。
 */
export function settledChildIds(callerSessionId) {
  const dir = settleDir()
  if (dir === '' || typeof callerSessionId !== 'string' || callerSessionId === '') return null
  let token
  try {
    token = createHash('sha256').update(callerSessionId, 'utf8').digest('hex').slice(0, 16)
  } catch {
    return null
  }
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(path.join(dir, token + '.json'), 'utf8'))
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object') return null
  if (typeof parsed.parentId === 'string' && parsed.parentId !== callerSessionId) return null
  const items = Array.isArray(parsed.items) ? parsed.items : []
  const ids = new Set()
  for (const item of items) {
    if (item !== null && typeof item === 'object' && typeof item.childId === 'string' && item.childId !== '') {
      ids.add(item.childId)
    }
  }
  return ids
}

/**
 * 一条未闭合记录的状态描述。
 *
 * **宁可少说，不许编**（三条分支，自上而下）：
 *   ① `agents.get(childId)` 还在 ⇒ `worker alive, still running`（还列出来，但标 running：
 *      「刚派出去还没回」不是欠账，`+N more` 也不会因此变短）；
 *   ② 不在活注册表、但结算台账里有它 ⇒ `worker died`（宿主已结算 = 这个人结束了）；
 *   ③ 不在活注册表、也读不到结算台账 ⇒ `no settlement`（**没看到**它结束 —— 不写成 died）；
 *   ④ 结算台账都读不到 ⇒ 什么都不写，只留时间（拿不准就只写 `Nh ago`）。
 *
 * @param item - 台账记录。
 * @param ctx - 插件上下文（可为 null）。
 * @param settled - {@link settledChildIds} 的结果（`null` = 没信息）。
 * @returns {string} 状态短语；空串 = 不写状态。
 */
export function missionStatusOf(item, ctx, settled) {
  const childId = typeof item?.childId === 'string' ? item.childId : ''
  if (childId !== '') {
    const agents = agentsOf(ctx)
    if (agents !== undefined && typeof agents.get === 'function') {
      let live
      let known = true
      try {
        live = agents.get(childId)
      } catch {
        known = false
      }
      if (known) {
        if (live !== undefined && live !== null) return 'worker alive, still running'
        return settled === null ? '' : settled.has(childId) ? 'worker died' : 'no settlement'
      }
    }
  }
  return ''
}

/**
 * 渲染回执末尾的未闭合清单（**正常态零输出**：返回空串）。
 *
 * 每行的形状（用户裁定的口径）：
 *
 *   UNCLOSED: t-fix-parser (worker died, 3h ago) — 重派或 `task: t-fix-parser CLOSE`
 *
 * 最多 {@link UNCLOSED_LINES_MAX} 行，多的写 `+N more`。「刚刚派出去的这一件」不列
 * （回执上半句已经在确认它了，再列一遍只是噪声）。
 *
 * @param callerSessionId - 协调者会话 id。
 * @param {object} [options]
 * @param {object} [options.ctx] - 插件上下文（判存活）。
 * @param {number} [options.now] - 当前时刻。
 * @param {string} [options.excludeTask] - 本次刚派出的 slug（不列）。
 * @param {number} [options.max] - 最多几行。
 * @returns {string} 空串，或多行文本（不含首尾空行）。
 */
export function unclosedBlock(callerSessionId, options = {}) {
  const { ctx, now, excludeTask = '', max = UNCLOSED_LINES_MAX } = options
  const at = Number.isFinite(now) ? now : Date.now()
  const current = readMissions(callerSessionId)
  const open = current.items
    .filter((item) => item.task !== excludeTask)
    // 最老的排最前：挂得最久的债最该先看。
    .sort((a, b) => a.dispatchedAt - b.dispatchedAt)
  if (open.length === 0) return ''
  const settled = settledChildIds(callerSessionId)
  const lines = []
  for (const item of open.slice(0, max)) {
    const status = missionStatusOf(item, ctx, settled)
    const ago = formatAgo(Number.isFinite(item.dispatchedAt) && item.dispatchedAt > 0 ? at - item.dispatchedAt : NaN)
    // 括号里只有「确定知道的那几样」，逗号拼接；两样都没有就写 `?`（不好看，但诚实）。
    const detail = [status, ago].filter((part) => part !== '').join(', ')
    lines.push(`UNCLOSED: ${item.task} (${detail === '' ? '?' : detail}) — 重派或 \`task: ${item.task} CLOSE\``)
  }
  const hidden = open.length - Math.min(open.length, max)
  if (hidden > 0) lines.push(`+${hidden} more`)
  return lines.join('\n')
}
