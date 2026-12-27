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
 *   · **结构化控制调用 `close: true`** —— 显式放弃（`close: true` + `task: "<slug>"`，
 *     两个派活工具都收）。**不从任何正文里猜 CLOSE**：brief / message 里写什么都
 *     不算关账（2026-12-20 改，见下方「结构化 CLOSE 控制」）。
 * 不新增关闭工具：工具面已经够长，参数上的一个布尔位零工具面成本。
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
 *   · 2026-12-26：可选的截止字段 `deadlineAt`（有限正数，绝对毫秒）与 `timeoutDisabled`（布尔）
 *     随条目一起落盘、一起读回；旧记录没有这两个字段仍按原样读，不补默认截止时刻。
 *     缺 `deadlineAt` 的旧 / 新记录由 task-list 恢复路径认作 timeout-disabled。
 *
 *   · 上限 **每会话 50 条**：超出时**先淘汰已回报 / 已关闭的记录**（`reportAt` 已写的；CLOSE
 *     掉的记录本来就不在表里），还超才按 `dispatchedAt` 最旧淘汰仍 open 的记录；两段都 warn
 *     一行并**逐个列出被淘汰的 slug**（`evictedSlugs`），`recordDispatch()` 把同一个清单交回
 *     调用方显示 —— 还 open 的记录**绝不静默丢弃**；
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
import { readWorklogOf } from './blackpig-worklog.mjs'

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
 * 可直接落盘的截止字段（2026-12-26）：只收有效值，不让 NaN / Infinity / 字符串 / null 进 JSON。
 *   · `deadlineAt`：有限正数（绝对毫秒）；
 *   · `timeoutDisabled`：布尔。
 * 两个字段各自可选、互不捏造；调用方没给就省略对应键。
 */
function deadlineFieldsOf(source) {
  if (source === null || typeof source !== 'object') return {}
  const at = source.deadlineAt
  const deadlineAt = typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : undefined
  return {
    ...deadlineAt === undefined ? {} : { deadlineAt },
    ...typeof source.timeoutDisabled === 'boolean' ? { timeoutDisabled: source.timeoutDisabled } : {},
  }
}

/**
 * 进程内一次性交接：task-list 在登记 worker 时先知道 `deadlineAt` / `timeoutDisabled`，
 * 而台账条目由 roster 随后的 `recordDispatch()` 写入。这里按 caller + childId 暂存这份截止字段，
 * 下一次同键 `recordDispatch()` 取用即删；不落盘、不跨进程、不建定时器。
 */
const MISSION_DEADLINE_HINTS_MAX = 256
const missionDeadlineHints = new Map()

function missionDeadlineHintKey(callerSessionId, childId) {
  return `${callerSessionId}\u0000${childId}`
}

/**
 * 记下某个 worker 的截止字段，供紧接着的 `recordDispatch()` 写进台账条目（可选接口）。
 * 同键后写覆盖先写；值全部非法时清掉旧提示并返回 false。失败安全：绝不抛。
 *
 * @param {object} input - `{ callerSessionId, childId, deadlineAt?, timeoutDisabled? }`。
 * @returns {boolean} 是否记下。
 */
export function rememberMissionWorkerDeadline({ callerSessionId, childId, deadlineAt, timeoutDisabled } = {}) {
  try {
    if (typeof callerSessionId !== 'string' || callerSessionId === '') return false
    if (typeof childId !== 'string' || childId === '') return false
    const key = missionDeadlineHintKey(callerSessionId, childId)
    missionDeadlineHints.delete(key)
    const fields = deadlineFieldsOf({ deadlineAt, timeoutDisabled })
    if (fields.deadlineAt === undefined && fields.timeoutDisabled === undefined) return false
    missionDeadlineHints.set(key, fields)
    if (missionDeadlineHints.size > MISSION_DEADLINE_HINTS_MAX) {
      missionDeadlineHints.delete(missionDeadlineHints.keys().next().value)
    }
    return true
  } catch {
    return false
  }
}

/** 取出并删掉一次性截止提示（没有 / 键非法返回 undefined）。 */
function takeMissionWorkerDeadline(callerSessionId, childId) {
  try {
    if (typeof callerSessionId !== 'string' || callerSessionId === '') return undefined
    if (typeof childId !== 'string' || childId === '') return undefined
    const key = missionDeadlineHintKey(callerSessionId, childId)
    const found = missionDeadlineHints.get(key)
    missionDeadlineHints.delete(key)
    return found
  } catch {
    return undefined
  }
}

/**
 * 一条记录归一化：只认形状正确的字段，坏值一律丢弃（不猜、不补默认值）。
 *
 * `state` 缺省按 `open` 读；已经写进台账的生命周期终态（`reported` / `failed` /
 * `timeout` / `empty-report` / `closed` / `dropped` 等）原样保留，供恢复路径识别并拒绝
 * 复活；旧记录没有 `state` 时仍按 `open` 兼容。`settledAt` 同样只保留有限正数。
 */
function normalizeItem(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const task = typeof raw.task === 'string' ? raw.task.trim() : ''
  if (task === '') return null
  const rawState = typeof raw.state === 'string' ? raw.state.trim() : ''
  return {
    task,
    childId: typeof raw.childId === 'string' ? raw.childId : '',
    brief: typeof raw.brief === 'string' ? raw.brief : '',
    dispatchedAt: Number.isFinite(raw.dispatchedAt) ? raw.dispatchedAt : 0,
    state: rawState === '' ? STATE_OPEN : rawState,
    ...Number.isFinite(raw.reportAt) && raw.reportAt > 0 ? { reportAt: raw.reportAt } : {},
    ...Number.isFinite(raw.reportBytes) && raw.reportBytes > 0 ? { reportBytes: raw.reportBytes } : {},
    ...Number.isFinite(raw.settledAt) && raw.settledAt > 0 ? { settledAt: raw.settledAt } : {},
    // 2026-12-11（C5）：这三个是「用量可见」批次的新字段。**读白名单与写白名单必须同时加**，
    // 否则写完读回就被这里静默丢掉（白名单是手写的，没有 schema 报错）。
    ...Number.isFinite(raw.ctxAtStart) && raw.ctxAtStart >= 0 && raw.ctxAtStart <= 100 ? { ctxAtStart: raw.ctxAtStart } : {},
    ...Number.isFinite(raw.ctxAtStartWindow) && raw.ctxAtStartWindow > 0 ? { ctxAtStartWindow: raw.ctxAtStartWindow } : {},
    ...typeof raw.ctxAtStartFrom === 'string' && raw.ctxAtStartFrom !== '' ? { ctxAtStartFrom: raw.ctxAtStartFrom } : {},
    ...typeof raw.roundId === 'string' && raw.roundId !== '' ? { roundId: raw.roundId } : {},
    // 2026-12-30（q55 / 1.2.17）：需求归属 parent 随任务台账持久化；旧记录没有此键时保持无 parent。
    ...typeof raw.parent === 'string' && raw.parent.trim() !== '' ? { parent: raw.parent.trim() } : {},
    // 2026-12-26：读白名单与写白名单同时认截止字段；旧记录没有这两键时一个也不补。
    ...deadlineFieldsOf(raw),
    ...typeof raw.note === 'string' && raw.note !== '' ? { note: raw.note } : {},
  }
}

/**
 * 读一个协调者的台账。
 *
 * 任何异常（目录不存在 / 半截 JSON / 读盘失败）都返回空 items —— 台账读不到时
 * 只表现为「这次回执没有未闭合清单」，绝不编一条出来。
 *
 * 批次 1（改动 23 / A-1）：`readable: false` 就是“读不到”的三态标记，但原来只有读而不说：
 *   ① 这里加 `warn`；② `recordDispatch()` 在 `!readable` 时**放弃写盘**（不能拿一份看不到的历史去覆盖）；
 *   ③ `unclosedBlock()` 在不可读时写 `UNCLOSED: (ledger unreadable — see log)` 而不是空串。
 *
 * @param callerSessionId - 协调者会话 id。
 * @param [warn] - 可选的一行 warn（不传就不记；读取者不应因为没给日志器而改结论）。
 * @returns {{ callerSessionId: string, items: Array<object>, readable: boolean }}
 */
export function readMissions(callerSessionId, warn) {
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
  } catch (error) {
    // 批次 1（改动 23 / A-1）：**首次派活就是要路路都不存在**（还没写过台账）。它不是「读不到」，
    // 是「空」—— 必须报 `readable: true`，否则下面 `recordDispatch()` 的「不可读就不写盘」会把**所有首次派活**都吞掉。
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') return { ...empty, readable: true }
    // 真正读不到（不记一行日志就不知道「台账存在但读不到」—— 现场看起来与「没打开的事」一样）。
    if (typeof warn === 'function') {
      warn(
        `reading the task ledger of caller=${String(callerSessionId).slice(0, 8)} failed; ` +
          'the unclosed list is unknown this turn (and nothing will be written over it): ' +
          (error instanceof Error ? error.message : String(error)),
      )
    }
    return empty
  }
}

/**
 * 一条记录是不是「已回报 / 已关闭」的：唯一落盘标记是 `reportAt`（报告已到）。
 *
 * 显式 CLOSE 掉的记录由 `closeMission()` 整条删掉、隐式关由重派同 slug 就地替换，
 * 两者都不会留在表里；所以**还在表里的**非 open 标记只有 `reportAt`。淘汰时它先走。
 */
function isReportedItem(item) {
  return item !== null && typeof item === 'object' && Number.isFinite(item.reportAt) && item.reportAt > 0
}

/**
 * 写一个协调者的台账（原子替换：同目录临时文件 + rename，避免读到半截 JSON）。
 *
 * 上限在这里强制，且**不静默丢还 open 的记录**：
 *   ① 超出 {@link MISSIONS_ITEMS_MAX} 时**先淘汰已回报的**（`reportAt` 已写）——
 *      它们已经交付过，最不该占着「还欠着」的 50 条额度；
 *   ② 还不够才淘汰仍 open 的最旧记录（按 `dispatchedAt` 升序，同刻按原次序稳定）；
 *   ③ 两段都把被淘汰的 slug 逐个放进返回值 `evictedSlugs`，并 warn 一行**点名**它们
 *      （`evictedReported` / `evictedOpen` 分开计数）；调用方把这份清单显示在回执里。
 * 空 items ⇒ 删掉文件（没有欠账就不该留空壳；否则下一次读到的是个空台账）。
 *
 * @param callerSessionId - 协调者会话 id。
 * @param items - 记录数组（本函数会原样写，调用方已归好序）。
 * @param warn - 只记日志的 warn。
 * @returns {{ evicted: number, evictedSlugs: string[], evictedReported: number, evictedOpen: number, written: number }}
 */
export function writeMissions(callerSessionId, items, warn) {
  const file = missionFile(callerSessionId)
  const nothing = { evicted: 0, evictedSlugs: [], evictedReported: 0, evictedOpen: 0, written: 0 }
  if (file === '') return nothing
  const list = items.filter((item) => item !== null && typeof item === 'object')
  let evicted = 0
  let evictedReported = 0
  let evictedOpen = 0
  const evictedSlugs = []
  if (list.length > MISSIONS_ITEMS_MAX) {
    const over = list.length - MISSIONS_ITEMS_MAX
    // 同刻记录按原次序（稳定排序，不抖）；已回报的排前、仍 open 的排后。
    const order = list.map((item, index) => ({ item, index, reported: isReportedItem(item) }))
    const oldest = (a, b) => a.item.dispatchedAt - b.item.dispatchedAt || a.index - b.index
    const reportedRows = order.filter((row) => row.reported).sort(oldest)
    const openRows = order.filter((row) => !row.reported).sort(oldest)
    const drop = new Map()
    for (const row of reportedRows) {
      if (drop.size >= over) break
      drop.set(row.index, row)
    }
    for (const row of openRows) {
      if (drop.size >= over) break
      drop.set(row.index, row)
    }
    // 淘汰明细按原表次序回列（稳定），并分开数已回报 / 仍 open。
    for (const [index, row] of [...drop].sort((a, b) => a[0] - b[0])) {
      if (row.reported) evictedReported += 1
      else evictedOpen += 1
      evictedSlugs.push(typeof row.item.task === 'string' ? row.item.task : '')
    }
    const kept = list.filter((_item, index) => !drop.has(index))
    evicted = drop.size
    list.length = 0
    list.push(...kept)
  }
  if (evicted > 0 && typeof warn === 'function') {
    warn(
      `the task ledger exceeded ${MISSIONS_ITEMS_MAX} entries; evicted ${evicted} ` +
        `(${evictedReported} reported, ${evictedOpen} still open/unreported): ${evictedSlugs.join(', ')} ` +
        `(caller=${String(callerSessionId).slice(0, 8)}; reported/closed entries are evicted first - ` +
        'open entries only when nothing reported was left, and their slugs are listed here instead of being dropped silently; ' +
        're-dispatch or `close: true` anything still owed)',
    )
  }
  try {
    if (list.length === 0) {
      fs.rmSync(file, { force: true })
      return { ...nothing, evicted, evictedSlugs, evictedReported, evictedOpen }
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
    return { ...nothing, evicted, evictedSlugs, evictedReported, evictedOpen }
  }
  return { ...nothing, evicted, evictedSlugs, evictedReported, evictedOpen, written: list.length }
}

// ── 2026-12-30 需求实体（R）台账：与 missions 台账同目录、同 sha256 命名，独立文件 ──
/** 需求状态合法枚举（唯一出处；task-list 从这里引）。 */
export const REQUIREMENT_STATUSES = Object.freeze(['open', 'working', 'done', 'blocked'])
/** 需求文本上限（字符）。 */
export const REQUIREMENT_TEXT_MAX = 300

/** 需求台账文件绝对路径（不可用时返回空串）。 */
export function requirementsFile(callerSessionId) {
  const dir = missionsDir()
  const name = missionFileName(callerSessionId)
  if (dir === '' || name === '') return ''
  return path.join(dir, name.replace(/\.json$/, '.requirements.json'))
}

/** 一条需求记录归一化；坏记录丢弃（不猜）。 */
function normalizeRequirement(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  const text = typeof raw.text === 'string' ? raw.text.trim() : ''
  if (!/^r\d+$/i.test(id) || text === '') return null
  const status = REQUIREMENT_STATUSES.includes(raw.status) ? raw.status : 'open'
  const children = Array.isArray(raw.children)
    ? [...new Set(raw.children.filter((child) => typeof child === 'string' && child !== ''))]
    : []
  return {
    id,
    text,
    status,
    children,
    ...typeof raw.note === 'string' && raw.note.trim() !== '' ? { note: raw.note.trim() } : {},
    ...Number.isFinite(raw.createdAt) && raw.createdAt > 0 ? { createdAt: raw.createdAt } : {},
    ...Number.isFinite(raw.updatedAt) && raw.updatedAt > 0 ? { updatedAt: raw.updatedAt } : {},
  }
}

/** 读一个协调者的需求台账；文件不存在按空表读（readable:true）。 */
export function readRequirements(callerSessionId, warn) {
  const empty = { callerSessionId, requirements: [], readable: false }
  const file = requirementsFile(callerSessionId)
  if (file === '') return empty
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return { ...empty, readable: true }
    if (typeof parsed.callerSessionId === 'string' && parsed.callerSessionId !== callerSessionId) return { ...empty, readable: true }
    const rows = Array.isArray(parsed.requirements) ? parsed.requirements : []
    return { callerSessionId, requirements: rows.map(normalizeRequirement).filter((row) => row !== null), readable: true }
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') return { ...empty, readable: true }
    if (typeof warn === 'function') {
      warn('reading the requirement ledger failed: ' + (error instanceof Error ? error.message : String(error)))
    }
    return empty
  }
}

/** 写一个协调者的需求台账（原子替换；空表删文件）。 */
export function writeRequirements(callerSessionId, requirements, warn) {
  const file = requirementsFile(callerSessionId)
  const nothing = { written: 0, ok: false }
  if (file === '') return nothing
  const list = (Array.isArray(requirements) ? requirements : []).map(normalizeRequirement).filter((row) => row !== null)
  try {
    if (list.length === 0) {
      fs.rmSync(file, { force: true })
      return { written: 0, ok: true }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ callerSessionId, requirements: list }), 'utf8')
    try {
      fs.renameSync(tmp, file)
    } catch (error) {
      try { fs.rmSync(tmp, { force: true }) } catch { /* ignore */ }
      throw error
    }
  } catch (error) {
    if (typeof warn === 'function') {
      warn('writing the requirement ledger failed: ' + (error instanceof Error ? error.message : String(error)))
    }
    return { ...nothing, written: 0 }
  }
  return { written: list.length, ok: true }
}

/**
 * 给一条已派出的 missions 记录补「报告已到」元数据（旁路，不改 `state`、不新增条目）。
 *
 * 只按 `childId` 找现有条目：找不到 / 台账读不到 / 写盘失败都静默返回 `false`，绝不抛
 * —— 它是看门狗的旁路证据，不能反过来影响结算流程。
 *
 * @param {object} input
 * @param {string} input.callerSessionId - 协调者会话 id。
 * @param {string} input.childId - 子会话 id。
 * @param {number} [input.at] - 报告到达时刻（ms）；非法时用当前时间。
 * @param {number} [input.bytes] - 最后一条 assistant 消息的 UTF-8 字节数。
 * @param {Function} [input.warn] - warn。
 * @returns {boolean} 是否真的写进了现有条目。
 */
export function markReported({ callerSessionId, childId, at, bytes, roundId, warn } = {}) {
  try {
    if (typeof callerSessionId !== 'string' || callerSessionId === '') return false
    if (typeof childId !== 'string' || childId === '') return false
    const round = typeof roundId === 'string' && roundId !== '' ? roundId : ''
    const current = readMissions(callerSessionId, warn)
    if (current.readable !== true) return false
    // A reused child may own several ledger entries (old/new slugs and old/new
    // rounds). An old report must never mark a later task: when the caller can
    // name the host round (subagent/end.runId), only that round is eligible.
    // 2026-12-17（agent-17）：没有 roundId 的旧调用**绝不能**把同 child 的所有
    // 任务一起写亮（那会把旧轮迟到报告串到新任务上）。没有轮次身份就只认
    // 「只有唯一一个候选项」的情况；同 child 有多个候选时拒绝写（false），
    // 由真正知道 roundId 的现代调用者写。无从判断比串账安全。
    const candidates = current.items.filter((item) => item.childId === childId)
    if (round === '' && candidates.length > 1) return false
    const matches = current.items
      .map((item, i) => ({ item, i }))
      .filter(({ item }) => item.childId === childId && (round === '' ? candidates.length === 1 : item.roundId === round))
    if (matches.length === 0) return false
    const next = current.items.map((item, i) => {
      if (!matches.some((m) => m.i === i)) return item
      const reportAt = Number.isFinite(at) && at > 0 ? at : Date.now()
      return {
        ...item,
        state: 'reported',
        reportAt,
        ...item.settledAt === undefined ? { settledAt: reportAt } : {},
        ...Number.isFinite(bytes) && bytes > 0 ? { reportBytes: bytes } : {},
      }
    })
    const result = writeMissions(callerSessionId, next, warn)
    return result.written > 0
  } catch {
    return false
  }
}

/**
 * 把一次 worker 生命周期结算写回派活台账（旁路，失败静默）。
 *
 * 台账的 `state` / `settledAt` / `reportAt` 是跨进程恢复的持久凭据：只在内存里标
 * `failed` / `timeout` 不足以阻止新进程把同一条未回报记录复活成 `running`。
 * 只接受状态机允许的迁移（open/running → 任意结算；timeout → 其它结算；failed /
 * read-error → reported），避免迟到的旧事件覆盖已终态记录。
 *
 * @param {object} input - `{ callerSessionId, childId, state, at?, roundId?, warn? }`。
 * @returns {boolean} 是否真的改写了现有条目。
 */
export function settleMissionWorker({ callerSessionId, childId, state, at, roundId, warn } = {}) {
  try {
    if (typeof callerSessionId !== 'string' || callerSessionId === '') return false
    if (typeof childId !== 'string' || childId === '') return false
    const nextState = typeof state === 'string' ? state.trim().toLowerCase() : ''
    if (nextState === '' || nextState === STATE_OPEN || nextState === 'running') return false
    const round = typeof roundId === 'string' && roundId !== '' ? roundId : ''
    const current = readMissions(callerSessionId, warn)
    if (current.readable !== true) return false
    const candidates = current.items.filter((item) => item.childId === childId)
    if (round === '' && candidates.length > 1) return false
    const allowed = (previous) => {
      const prev = previous === '' ? STATE_OPEN : previous
      if (prev === STATE_OPEN || prev === 'running') return true
      if (prev === 'timeout') return nextState !== 'timeout'
      if (prev === 'failed' || prev === 'read-error') return nextState === 'reported'
      return false
    }
    let changed = 0
    const next = current.items.map((item) => {
      if (item.childId !== childId) return item
      if (round !== '') {
        const itemRound = typeof item.roundId === 'string' ? item.roundId : ''
        const matchesRound = itemRound === round || (itemRound === '' && candidates.length === 1)
        if (!matchesRound) return item
      }
      if (!allowed(typeof item.state === 'string' ? item.state.trim().toLowerCase() : '')) return item
      changed += 1
      return {
        ...item,
        state: nextState,
        settledAt: Number.isFinite(at) && at > 0 ? at : Date.now(),
      }
    })
    if (changed === 0) return false
    const result = writeMissions(callerSessionId, next, warn)
    return result.written > 0
  } catch {
    return false
  }
}

/**
 * 2026-12-11（C2）：把子会话**第一次 `tool/call`** 时抓到的上下文占用写进现有派活条目。
 *
 * 语义：`ctxAtStart` = 那一刻 `contextPressure` 的百分比；`ctxAtStartWindow` = 当时的分母；
 * `ctxAtStartFrom` = 来源标记（当前只有 `'first-call'`）。**拿不到就不写**，绝不写 0。
 * 旁路：找不到条目 / 台账读不到 / 写盘失败都静默返回 false，不影响任何派发路径。
 *
 * @param {object} input
 * @param {string} input.callerSessionId - 协调者会话 id。
 * @param {string} input.childId - 子会话 id。
 * @param {number} input.pct - 0–100 的占用百分比。
 * @param {number} [input.window] - 当时的 contextWindow（分母）；非法则不写该字段。
 * @param {string} [input.from] - 来源标记，默认 `'first-call'`。
 * @param {Function} [input.warn] - warn。
 * @returns {boolean} 是否真的写进了现有条目。
 */
export function markCtxAtStart({ callerSessionId, childId, pct, window, from, at, roundId, warn } = {}) {
  try {
    if (typeof callerSessionId !== 'string' || callerSessionId === '') return false
    if (typeof childId !== 'string' || childId === '') return false
    if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0 || pct > 100) return false
    const round = typeof roundId === 'string' && roundId !== '' ? roundId : ''
    const current = readMissions(callerSessionId, warn)
    if (current.readable !== true) return false
    // 2026-12-17（agent-17）：无 roundId 的旧调用遇到多个同 child 候选时拒绝写，
    // 不把首轮起点写到别的任务上。
    const candidates = current.items.filter((item) => item.childId === childId)
    if (round === '' && candidates.length > 1) return false
    const matches = current.items
      .map((item, i) => ({ item, i }))
      .filter(({ item }) => item.childId === childId && (round === '' ? candidates.length === 1 : item.roundId === round))
    if (matches.length === 0) return false
    // 已经抓过就不覆盖（按本轮逐条判断）：起点必须是**这一轮第一次** tool/call
    // 那一刻的快照。旧轮已经填过 ctxAtStart，不能阻止新轮写入自己的起点。
    const targets = matches.filter(({ item }) => !Number.isFinite(item.ctxAtStart))
    if (targets.length === 0) return false
    const next = current.items.map((item, i) => {
      if (!targets.some((m) => m.i === i)) return item
      return {
        ...item,
        ctxAtStart: pct,
        ...Number.isFinite(window) && window > 0 ? { ctxAtStartWindow: window } : {},
        ctxAtStartFrom: typeof from === 'string' && from !== '' ? from : 'first-call',
      }
    })
    const result = writeMissions(callerSessionId, next, warn)
    return result.written > 0
  } catch {
    return false
  }
}

/** 时长 → `1h02m` / `4m12s` / `37s`（拿不到就是空串）。 */
export function formatTook(ms) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const sec = Math.round(ms / 1000)
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m${String(sec % 60).padStart(2, '0')}s`
  return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}m`
}

/** 字节 → `12.4 KB` / `980 B`（拿不到就是空串）。 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  return `${Math.round(bytes / 102.4) / 10} KB`
}

/**
 * 2026-12-11（C3）：一条台账记录的「用量可见」四行。
 *
 * 每个数字**自带括号注解**（防止大脑自己发明用法）；取不到的项整行省略，
 * 不写 `unknown`、不写 0。四行都由调用方原样拼进回执 / 清单，别改文案。
 *
 * @param item - 台账记录。
 * @param settled - `settledChildRecords()` 的 Map（可为 null）。
 * @param now - 当前毫秒。
 * @returns {string[]} 0–4 行。
 */
export function missionMetricsLines(item, settled, now) {
  const out = []
  try {
    // 注解目的（2026-12-11）：这些数告诉大脑「这项任务有多重、换个人重做要重付多少」，
    // 用来支撑「接着用同一个 worker 还是新开」的判断；它们不是选人排名，也不能跨任务横比。
    // 每个数字必须与它自己的括号注解同一行；取不到的项整行省略，不写 unknown、不写 0。
    const at = Number.isFinite(now) ? now : Date.now()
    const childId = typeof item?.childId === 'string' ? item.childId : ''
    const record = readWorklogOf(childId) ?? null
    // ① took：派活时刻 → 交付时刻（reportAt 优先，其次结算台账的 at；都没有 = 还没交付，省略）。
    const start = Number.isFinite(item?.dispatchedAt) && item.dispatchedAt > 0 ? item.dispatchedAt : NaN
    const settledRec = settled !== null && settled !== undefined && typeof settled.get === 'function'
      ? settled.get(childId)
      : undefined
    const end = Number.isFinite(item?.reportAt) && item.reportAt > 0
      ? item.reportAt
      : (Number.isFinite(settledRec?.at) && settledRec.at > 0 ? settledRec.at : NaN)
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      const took = formatTook(end - start)
      if (took !== '') out.push(`took ${took} (wall-clock from dispatch to delivery, incl. queueing and model latency; NOT task weight - use it to spot a stall and to size similar jobs)`)
    }
    // ② wrote：只算 write 类且拿到精确字节的那些（`bytesTotal` 是同一文件多次写的累加）。
    let wrote = 0
    let wroteKnown = false
    for (const it of Array.isArray(record?.items) ? record.items : []) {
      if (it?.kind !== 'write') continue
      if (typeof it.bytesTotal === 'number' && Number.isFinite(it.bytesTotal) && it.bytesTotal >= 0) {
        wrote += it.bytesTotal
        wroteKnown = true
      }
    }
    if (wroteKnown) out.push(`wrote ${formatBytes(wrote)} (exact bytes written; the more, the costlier to redo elsewhere)`)
    // ③ read：`sizeMax` 是文件大小上限，按不同路径求和（同一文件重复读不翻倍）。
    let readMax = 0
    let readKnown = false
    for (const it of Array.isArray(record?.items) ? record.items : []) {
      if (it?.kind !== 'read') continue
      if (typeof it.sizeMax === 'number' && Number.isFinite(it.sizeMax) && it.sizeMax >= 0) {
        readMax += it.sizeMax
        readKnown = true
      }
    }
    if (readKnown) out.push(`read <=${formatBytes(readMax)} (upper bound of bytes read - file size, not offset-limited reads, and shell-side IO not counted; the more read, the more a fresh worker would re-pay)`)
    // ④ ctx：起点（C2 抓的）→ 终点（worklog 的 dispose 快照）。
    //    · 任一端未知 ⇒ 整行省略（不写 unknown、不写 0）；
    //    · 两端都在但窗口不同 ⇒ 降级成「只并列两端」，不写点差、不许当涨幅；
    //    · 两端同窗口 ⇒ 写点差，并注明「只有①输入就是这次的②还有余量，复用才划算」。
    const from = Number.isFinite(item?.ctxAtStart) ? item.ctxAtStart : NaN
    const to = Number.isFinite(record?.ctxPct) ? record.ctxPct : NaN
    const wFrom = Number.isFinite(item?.ctxAtStartWindow) ? item.ctxAtStartWindow : NaN
    const wTo = Number.isFinite(record?.ctxPctWindow) ? record.ctxPctWindow : NaN
    if (Number.isFinite(from) && Number.isFinite(to)) {
      const a = Math.round(from)
      const b = Math.round(to)
      const sameWindow = Number.isFinite(wFrom) && Number.isFinite(wTo) && wFrom === wTo
      if (sameWindow) {
        const delta = b - a
        out.push(`ctx ${a}% -> ${b}% (this job took ${delta} points of its context - the more it loaded, the more a fresh worker would have to re-read. Reuse pays only when (a) it already holds this task's INPUT and (b) it still has headroom; do NOT compare across different tasks)`)
      } else {
        out.push(`ctx ${a}% -> ${b}% (two different windows - both ends only, no delta; do not compare across tasks)`)
      }
    }
  } catch {
    // 用量行是旁路：读盘失败就当没有，绝不影响结算与回执。
  }
  return out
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
 * @param {string} [input.note] - 可选备注（2026-12-11：`freshReason` 理由留痕，写进同一条记录，不另建台账）。
 * @param {string} [input.parent] - 所属需求 id（r<n>）；缺省沿用同 slug 旧记录的 parent。
 * @param {number} [input.now] - 派发时刻。
 * @param {number} [input.deadlineAt] - 可选的已存绝对截止时刻（有限正数毫秒）；非法值不写。
 * @param {boolean} [input.timeoutDisabled] - 可选的超时禁用标记；未显式给出时取 task-list 的时限提示。
 * @param {Function} [input.warn] - warn。
 * @returns {{ replaced: boolean, evicted: number, evictedSlugs: string[], evictedReported: number, evictedOpen: number, persisted?: boolean }}
 *   `persisted: false` = 台账读不到，这次放弃写盘；`evictedSlugs` = 这次因上限被淘汰的 slug
 *   （已回报 / 已关闭的排前；还 open 的也在里面，绝不静默丢弃）。
 */
export function recordDispatch({ callerSessionId, task, childId, brief, note, roundId, parent, now, deadlineAt, timeoutDisabled, warn }) {
  const slug = typeof task === 'string' ? task.trim() : ''
  const noEvict = { replaced: false, evicted: 0, evictedSlugs: [], evictedReported: 0, evictedOpen: 0 }
  if (callerSessionId === '' || slug === '') return noEvict
  const current = readMissions(callerSessionId, warn)
  // 批次 1（改动 23 / A-1）：读不到旧台账时**绝不写盘**——否则用一份只含本条的新表覆盖掉看不到的历史，
  // 那些欠账会永远消失（比少记一条更坏：它们本来就是“该让人看见”的东西）。
  if (current.readable !== true) {
    if (typeof warn === 'function') {
      warn(
        `task ledger is unreadable, so the dispatch of task=${slug} was NOT recorded ` +
          '(not overwriting past entries; readable=false)',
      )
    }
    return { ...noEvict, persisted: false }
  }
  const kept = current.items.filter((item) => item.task !== slug)
  const replaced = kept.length !== current.items.length
  // 需求归属：显式传入优先；本次调用没给（如复用/补证路径）则沿用同 slug 旧记录的 parent，不丢归属。
  const priorParent = current.items.find((item) => item.task === slug)?.parent
  const explicitParent = typeof parent === 'string' ? parent.trim() : ''
  const effectiveParent = explicitParent !== '' ? explicitParent : (typeof priorParent === 'string' ? priorParent.trim() : '')
  const dispatchedAt = Number.isFinite(now) ? now : Date.now()
  // 显式参数优先；没给（或给了非法值）就用 task-list 登记 worker 时留下的一次性提示。
  // 提示取用即删，不会把上一轮的截止时刻粘到下一次派活上。
  const hinted = takeMissionWorkerDeadline(callerSessionId, typeof childId === 'string' ? childId : '')
  const explicitDeadlineAt = typeof deadlineAt === 'number' && Number.isFinite(deadlineAt) && deadlineAt > 0 ? deadlineAt : undefined
  const persistedDeadline = deadlineFieldsOf({
    deadlineAt: explicitDeadlineAt ?? hinted?.deadlineAt,
    timeoutDisabled: typeof timeoutDisabled === 'boolean' ? timeoutDisabled : hinted?.timeoutDisabled,
  })
  kept.push({
    task: slug,
    childId: typeof childId === 'string' ? childId : '',
    brief: briefSnippet(brief),
    dispatchedAt,
    state: STATE_OPEN,
    ...effectiveParent === '' ? {} : { parent: effectiveParent },
    ...persistedDeadline,
    // Host residency/activation identity (subagent/start.runId), when known.
    // Used only to keep report/ctx metadata inside one real round; callers
    // without a round keep the legacy optional shape.
    ...typeof roundId === 'string' && roundId !== '' ? { roundId } : {},
    // 2026-12-11：`freshReason` 留痕走同一条记录（normalizeItem 已认 note 字段），不新建第二份台账。
    ...typeof note === 'string' && note.trim() !== '' ? { note: note.trim() } : {},
  })
  const result = writeMissions(callerSessionId, kept, warn)
  return {
    replaced,
    evicted: result.evicted,
    evictedSlugs: result.evictedSlugs,
    evictedReported: result.evictedReported,
    evictedOpen: result.evictedOpen,
    persisted: result.written > 0 || kept.length === 0,
  }
}

/**
 * 删掉某个 slug 的 open 记录（结构化显式 CLOSE：`close: true` + `task: "<slug>"`）。
 *
 * @param callerSessionId - 协调者会话 id。
 * @param task - slug。
 * @param warn - warn。
 * @returns {object|undefined} 被删掉的那条（没有记录时 `undefined`）。
 */
export function closeMission(callerSessionId, task, warn) {
  const slug = typeof task === 'string' ? task.trim() : ''
  if (callerSessionId === '' || slug === '') return undefined
  // 批次 1（改动 23 / A-1）：同样传 warn；且下面只在读得到时才改写。
  const current = readMissions(callerSessionId, warn)
  if (current.readable !== true) {
    if (typeof warn === 'function') warn(`task ledger is unreadable, so CLOSE of task=${slug} was NOT recorded (不覆盖历史)`)
    return undefined
  }
  const removed = current.items.find((item) => item.task === slug)
  if (removed === undefined) return undefined
  const kept = current.items.filter((item) => item.task !== slug)
  writeMissions(callerSessionId, kept, warn)
  return removed
}

/**
 * 真正 accepted 的 `blackpig_send_to_subagent` 会为同一 child 开新一轮：
 * 它挂在所有未结问题下（任务清单侧由 reactivateQuestionWorkersForChild 重开）。
 * 台账里同一 childId 的条目都属于这个 worker 的未结工作，统一改到新 runId，
 * 这样后续 markReported / markCtxAtStart 能把本轮元数据写到同轮全部条目，
 * 而上一轮迟到的报告（旧 runId）在台账侧找不到本轮条目、不会污染新任务。
 * 不是新轮（被拒的发送 / 手动重复 checking）不应调用。
 */
export function reactivateMissionRounds({ callerSessionId, childId, roundId, warn } = {}) {
  try {
    if (typeof callerSessionId !== 'string' || callerSessionId === '') return false
    if (typeof childId !== 'string' || childId === '') return false
    const round = typeof roundId === 'string' ? roundId : ''
    const current = readMissions(callerSessionId, warn)
    if (current.readable !== true) return false
    let changes = 0
    const next = current.items.map((item) => {
      if (item.childId !== childId) return item
      const needsRound = round !== '' && item.roundId !== round
      const needsReopen = item.state !== STATE_OPEN || item.settledAt !== undefined ||
        item.reportAt !== undefined || item.reportBytes !== undefined ||
        item.ctxAtStart !== undefined || item.ctxAtStartWindow !== undefined || item.ctxAtStartFrom !== undefined
      if (!needsRound && !needsReopen) return item
      changes += 1
      // A new round must start with empty report/context metadata: keeping the
      // previous round's reportAt (or ctxAtStart) would present the old report
      // as if it belonged to this new task.
      const {
        reportAt: _dropReportAt,
        reportBytes: _dropReportBytes,
        ctxAtStart: _dropCtxAtStart,
        ctxAtStartWindow: _dropCtxWindow,
        ctxAtStartFrom: _dropCtxFrom,
        settledAt: _dropSettledAt,
        state: _dropState,
        ...rest
      } = item
      return { ...rest, ...round === '' ? {} : { roundId: round }, state: STATE_OPEN }
    })
    if (changes === 0) return false
    const result = writeMissions(callerSessionId, next, warn)
    return result.written > 0
  } catch {
    return false
  }
}

// ── 结构化 CLOSE 控制（2026-12-20 改：**不再**从自由文本猜 CLOSE）──────────────

/**
 * 显式 CLOSE 控制的**唯一**触发：工具入参里那个布尔字段 `close: true`。
 *
 * 为什么改（判据，不是偏好）：旧实现用两条正则从 `task` 参数与 brief / message **正文**里
 * 「认」`<slug> CLOSE`。正文是自由文本 —— 一份 brief 里引用一行旧指令、一份复盘里写一句
 * `task: s1 CLOSE`、一句 `task: x close the gap`，都会**悄悄关掉台账或悄悄不派活**；
 * 而「这一次调用就是关账」是**结构化事实**，该由结构化参数说，不该由一句话猜。
 * 现在的口径：
 *   · 正文（`prompt` / `message`）**一眼都不看**，任何措辞都不构成 CLOSE；
 *   · 要关的 slug 仍取自 `task` 参数（调用方用 `normalizeTaskSlug()` 归一）；
 *   · `close: true` 时把 `<slug> CLOSE` 这种旧写法当 `<slug>`（已经显式声明是关账调用，
 *     这里只是把 slug 归一，不是猜意图）；
 *   · 没有 `close: true` 而 `task` 写成 `<slug> CLOSE` ⇒ 调用方用
 *     `looksLikeCloseTaskArg()` 拒成 `close-requires-flag`（不静默把它当成另一个 slug
 *     `t-a-close` 去派活）。
 *
 * @param args - 工具入参对象（`blackpig_subagent_preset` / `blackpig_send_to_subagent` 的 args）。
 * @returns {string} 要关的 slug（**未归一**；调用方归一）；不是 CLOSE 控制调用时返回空串。
 */
export function parseCloseDirective(args) {
  if (args === null || typeof args !== 'object' || args.close !== true) return ''
  const raw = typeof args.task === 'string' ? args.task.trim() : ''
  if (raw === '') return ''
  const legacy = /^([A-Za-z0-9._-]{1,64})\s+close$/i.exec(raw)
  return legacy === null ? raw : legacy[1]
}

/**
 * `task` 参数是否写成旧的口头 CLOSE 写法 `<slug> CLOSE`。
 *
 * 只用于「没带 `close: true` 时给一条明确的改法」（`close-requires-flag`），**不**用来
 * 推断 CLOSE。合法 slug 里不可能有空格，所以不会误伤真 slug。
 *
 * @param rawTask - 工具入参 `task`。
 * @returns {boolean}
 */
export function looksLikeCloseTaskArg(rawTask) {
  return typeof rawTask === 'string' && /^\s*[A-Za-z0-9._-]{1,64}\s+close\s*$/i.test(rawTask)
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
 * 读协调者结算台账里**已经结束**的子会话明细（stopReason / at，可选 reportAt / reportBytes）。
 *
 * 只服务「这个工人到底结束没有」这一个判断：`blackpig-watchdog` 在 `subagent/end`
 * 时写台账，所以台账里有它 = 宿主已结算（人已结束）；没有 = 我们**没看到**它结束，
 * 可能是还在跑、可能是记录被清理策略清掉、也可能进程重启过。
 *
 * @param callerSessionId - 协调者会话 id。
 * @returns {Map<string,{stopReason:string,at:number,reportAt?:number,reportBytes?:number}>|null}
 *   明细；读不到 / 目录不存在时 `null`（= 没有信息）。
 */
export function settledChildRecords(callerSessionId) {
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
  const records = new Map()
  for (const item of items) {
    if (item === null || typeof item !== 'object' || typeof item.childId !== 'string' || item.childId === '') continue
    const at = Number.isFinite(item.at) ? item.at : 0
    const found = records.get(item.childId)
    if (found !== undefined && found.at > at) continue
    const reportAt = Number.isFinite(item.reportAt) ? item.reportAt
      : Number.isFinite(item.lastReportAt) ? item.lastReportAt : undefined
    const reportBytes = Number.isFinite(item.reportBytes) && item.reportBytes >= 0 ? item.reportBytes
      : Number.isFinite(item.lastAssistantMessageBytes) && item.lastAssistantMessageBytes >= 0
        ? item.lastAssistantMessageBytes : undefined
    records.set(item.childId, {
      stopReason: typeof item.stopReason === 'string' ? item.stopReason : '',
      at,
      ...reportAt === undefined ? {} : { reportAt },
      ...reportBytes === undefined ? {} : { reportBytes },
    })
  }
  return records
}

export function settledChildIds(callerSessionId) {
  const records = settledChildRecords(callerSessionId)
  return records === null ? null : new Set(records.keys())
}

/** 兼容旧 Set 与新 Map；record 缺失时只敢说 worker died。 */
function settlementOf(settled, childId) {
  if (settled === null || settled === undefined) return { known: false, found: false }
  if (typeof settled.get === 'function') {
    const record = settled.get(childId)
    return { known: true, found: record !== undefined, record }
  }
  return { known: true, found: typeof settled.has === 'function' && settled.has(childId) }
}

/** 报告字节数 → KB；拿不到就空串，绝不写 0 KB。 */
function kbOf(bytes) {
  return Number.isFinite(bytes) && bytes >= 0 ? `${Math.round(bytes / 102.4) / 10} KB` : ''
}

/**
 * 一条未闭合记录的状态描述（2026-12-01 改动 15）。
 *
 * 口径优先级：活着 → `worker alive, still running`；已结算且有报告元数据 →
 * `reported <N> ago (<state>, <X> KB), unconfirmed`；已结算但拿不到报告元数据 →
 * `settled <N> ago (<state>), no report metadata, unconfirmed`；没看到结算 →
 * `no settlement`；只有旧 Set、没有结算明细 → `worker died`。
 *
 * ⚠️ 数据缺口：结算台账只有 stopReason/at，没有最后报告正文或字节数；worklog 也只有
 * 工具足迹，不能冒充报告。故只有记录本身带 reportAt/reportBytes（当前无写入方）时才写
 * `reported ... KB`；绝不把 worklog.updatedAt 当报告时间，也不写 0 KB。
 *
 * @param item - 台账记录。
 * @param ctx - 插件上下文（可为 null）。
 * @param settled - Map 明细或旧 Set（`null` = 没信息）。
 * @param now - 当前毫秒（可选；缺省 Date.now()）。
 * @returns {string} 状态短语；空串 = 不写状态。
 */
export function missionStatusOf(item, ctx, settled, now) {
  const at = Number.isFinite(now) ? now : Date.now()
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
        const hit = settlementOf(settled, childId)
        if (!hit.known) return ''
        if (!hit.found) return 'no settlement'
        const record = hit.record
        if (record === undefined) return 'worker died'
        const reason = typeof record.stopReason === 'string' && record.stopReason !== '' ? record.stopReason : 'unknown'
        const age = formatAgo(Number.isFinite(record.at) && record.at > 0 ? at - record.at : NaN)
        // 报告元数据优先取 missions 条目本身（`markReported` 写在这里）；没有才回落结算台账。
        const reportAt = Number.isFinite(item?.reportAt) && item.reportAt > 0 ? item.reportAt : record.reportAt
        const reportBytes = Number.isFinite(item?.reportBytes) && item.reportBytes > 0 ? item.reportBytes : record.reportBytes
        const reportAgo = formatAgo(Number.isFinite(reportAt) && reportAt > 0 ? at - reportAt : NaN)
        const kb = kbOf(reportBytes)
        if (reportAgo !== '') return `reported ${reportAgo} (${reason}${kb === '' ? '' : ', ' + kb}), unconfirmed`
        if (reason === 'completed') return `settled${age === '' ? '' : ' ' + age} (completed), no report metadata, unconfirmed`
        return `worker died (${reason}${age === '' ? '' : ', settled ' + age})`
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
 *   UNCLOSED: t-fix-parser (worker died, 3h ago) - re-dispatch or `close: true, task: "t-fix-parser"`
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
 * @param {Function} [options.warn] - 读台账失败时的一行 warn（批次 1 / A-1）。
 * @returns {string} 空串、多行文本（不含首尾空行），或 `UNCLOSED: (ledger unreadable — see log)`。
 */
export function unclosedBlock(callerSessionId, options = {}) {
  const { ctx, now, excludeTask = '', max = UNCLOSED_LINES_MAX, warn } = options
  const at = Number.isFinite(now) ? now : Date.now()
  const current = readMissions(callerSessionId, warn)
  // 批次 1（改动 23 / A-1）：读不到 ≠ “没有欠账”。原来这种情形与「没打开的事」在回执上完全一样（都是空串）。
  if (current.readable !== true) return 'UNCLOSED: (ledger unreadable — see log)'
  const open = current.items
    .filter((item) => item.task !== excludeTask)
    // 最老的排最前：挂得最久的债最该先看。
    .sort((a, b) => a.dispatchedAt - b.dispatchedAt)
  if (open.length === 0) return ''
  // 2026-12-01（改动 15）：取结算明细（stopReason/at），而不是只取 id 集合。
  const settled = settledChildRecords(callerSessionId)
  const lines = []
  for (const item of open.slice(0, max)) {
    const status = missionStatusOf(item, ctx, settled, at)
    // 改动 15：新状态自带 "reported/settled N ago"，不能再追加派发时刻的 ago。
    const ago = status.includes(' ago')
      ? ''
      : formatAgo(Number.isFinite(item.dispatchedAt) && item.dispatchedAt > 0 ? at - item.dispatchedAt : NaN)
    // 括号里只有「确定知道的那几样」，逗号拼接；两样都没有就写 `?`（不好看，但诚实）。
    const detail = [status, ago].filter((part) => part !== '').join(', ')
    lines.push(`UNCLOSED: ${item.task} (${detail === '' ? '?' : detail}) - re-dispatch or \`close: true, task: "${item.task}"\``)
    // 2026-12-11（C3）：用量行紧跟在它自己那条 UNCLOSED 下面（数字与括号注解同一行）。
    for (const metricLine of missionMetricsLines(item, settled, at)) lines.push('  ' + metricLine)
  }
  const hidden = open.length - Math.min(open.length, max)
  if (hidden > 0) lines.push(`+${hidden} more`)
  return lines.join('\n')
}
