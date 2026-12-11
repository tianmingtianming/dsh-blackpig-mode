/**
 * blackpig-crash-reconcile — DSH 崩溃 / 进程被杀后「父子代理结算断层」检测（生产可用，2026-12-04）。
 *
 * ── 解决什么 ──────────────────────────────────────────────────────────────────
 * DSH 崩溃时，父侧的 `subagent-settled` 通知、子侧的 `subagent/end` / `agent/disposed`
 * 都是进程内事件，进程没了就永远发不出。磁盘上只留下两个痕迹：
 *   ① 子会话日志里有**没闭合的 turn**（`turn/start` 之后没有 `turn/end`）；
 *   ② 父会话日志里没有对应的 `subagent-settled`。
 * 原 `blackpig-watchdog` 的 A+B 结算对账靠 `subagent/end` 落「应收」账，**崩溃时那条事件
 * 也没有**，所以它覆盖不到这个场景；本模块专补这一段：从**宿主持久化的目录**反推
 * 「曾经派过哪些子代理」，再跟父日志的结算号、当前活注册表求差集。
 *
 * ── 差集定义 ──────────────────────────────────────────────────────────────────
 *   A = durable `subagentCatalog` 投影（`sessionQuery.observeSession(parentId)` 的
 *       `projections.values.subagentCatalog`，或直接读父会话日志里 `subagent/catalog`
 *       事件的 `childId`）——这是宿主的 `establishCatalogChild()` 只 append 到父会话
 *       的持久化事实，不依赖 agent 存活（机制出处见工作区 docs 的锚点提醒设计）。
 *   B = 父会话日志里 `user/message.source.kind === 'subagent-settled'` 的
 *       `source.senderSessionId` 集合。
 *   C = 当前活注册表里仍存在的子 agent 会话 id（`agents.list()` 的 id 集合）。
 *   差集 = A − B − C。子会话**没有闭合的 turn** ⇒ 报（崩溃留下的形态）。
 *   子会话**有闭合的 turn**：默认不报（闭合 ⇒ 该由 watchdog 的结算对账负责），
 *   但**闭合不等于结算**——见下节「闭合但最后一轮失败」那条例外。
 *
 * ── 闭合但最后一轮失败（2026-12-10 补的第二个漏报面）────────────────────────────
 * 宿主 `settlementState()` 在 `inbox.nextTurn/nextStep` 非空时返回 `'wait'`
 * （`dsh-subagent/lib/index.js:2112-2117`），而 `observeLocalFailure()` 会在**同一个
 * turn 的 `turn/end`** 上清掉 `failureAt`（同文件 `:1212-1221`）⇒ 那一轮之后永远等，
 * `finishDisposal()` 到不了 ⇒ `subagent/end` 永不发出。
 * 这种子会话的日志形状**恰好是「已闭合」**：`turn/start` 与 `turn/end` 一对齐全
 * （`turn/end` 的 `reason.kind` 是 `error` 一类），projcache 的 `openTurnStartSeq`
 * 为 null、`active` 不存在 —— 于是旧实现的两处「闭合 ⇒ 跳过」把它整个漏掉：
 *   · 第 2 层缓存判 `'closed'`（原 `:810`）；
 *   · 第 3 层全量读判 `unclosed <= 0`（原 `:897`）。
 * 现在的判据（**两处同一条**）：最后一轮 `kind !== 'completed'`
 * （缓存字段 `subagentTiming.val.lastTurnCompleted === false`；全量读取最后一条
 * `turn/end` 的 `data.reason.kind`）**且**父日志无该 child 的 `subagent-settled`
 * （第 1 层 A−B 已保证）**且** watchdog 的应收台账
 * （`$DSH_HOME/blackpig-settle-ledger/<sha256(parent)[0:16]>.json` 的 `items[].childId`）
 * **没有**这个 childId ⇒ 仍要报。台账里已有 ⇒ watchdog 已在管这件事，本模块不重复报。
 * 为什么用 `lastTurnCompleted === false` 而不是「只要不是 completed」：该字段缺省
 * （undefined）意味着这缓存里根本没有过闭合回合的样本，不能当成「失败」。
 *
 * ── 判定架构（三层，2026-12-04 改）─────────────────────────────────────────────
 * 旧实现是「每个候选都全量 `readFileSync` + 逐帧解压」，96 个候选 / 32.7 MB 子日志实测 1614 ms
 * （2026-12-04 实测，样本 96 个候选 / 32.7 MB，随样本变，用前现测），
 * 全程同步跑在宿主事件循环上（GUI 会假醒）。现在分三层，**只有兜底路径碰全量日志**：
 *
 *   第 1 层｜候选集收窄（原有逻辑，保留）
 *     差集 A − B − C − 已通知。91 个子会话的父会话实测只剩 6~7 个候选。
 *
 *   第 2 层｜主路径：读宿主 projcache（新增，性能关键）
 *     宿主在 `$DSH_HOME/storages/session_projcache/sessions/<childId>.json` 持久化了投影，
 *     两个字段直接回答「有没有未闭合回合」：
 *       · `record.rows.turnBoundary.val.openTurnStartSeq` —— 非 null = 回合开了没关；
 *       · `record.rows.subagentTiming.val.active`      —— 存在   = 还在跑。
 *     两者都空 / 不存在 ⇒ 判「已闭合」。闭合的**先看 `lastTurnCompleted`**：
 *     是 `false` 且台账无记录 ⇒ 报（见上一节）；否则计入「不应报」并跳过（**不读日志**）。
 *     任一非空 ⇒ 判「疑似未闭合」，交给第 3 层确认。
 *     文件不存在 / JSON 解析失败 / 投影行缺失 ⇒ 记一条 warn 并**回退第 3 层全量读**。
 *     路径由 `DSH_HOME` 或 `os.homedir()` 拼，绝不硬编码用户名（否则离线 HOME 跑不了）。
 *
 *   第 3 层｜确认与兜底
 *     · 阳性确认（默认）：只读日志**尾部 64 KB**，按 zstd 帧非行对齐的读法找最后一个
 *       turn 边界（见 `tailTurnBoundary()`）。最后一个边界是 `turn/end` ⇒ 已闭合
 *       （缓存滞后的假阳性，丢弃）；是 `turn/start` ⇒ 确认未闭合。
 *       尾部一个边界都没有时：整文件都在窗口里且一个边界都没有 ⇒ 已闭合（这文件没有回合）；
 *       否则 ⇒ 窗口内没有任何闭合痕迹 ⇒ 仍判未闭合（实测证据见下）。
 *     · 单文件超大：`size > MAX_CONFIRM_BYTES`（8 MB）⇒ 跳过尾部读，**直接采信缓存判定**，
 *       并记 warn 说明「未做尾部确认」。
 *     · 缓存缺失 / 解析失败 ⇒ 全量读，此时**保留原有三项上限**。
 *
 * ── 上限为什么这样分层（重要，别合回去）──────────────────────────────────────
 * 三道旧上限（子会话数 / 累计字节 / 单次耗时）存在的唯一理由是「同步全量读日志会占住
 * 事件循环」。三层架构之后：
 *   · **第 2 层读缓存不受任何上限约束** —— 它不读日志，91 份 projcache 实测 41 ms
 *     （2026-12-04 实测，样本 91 份 projcache / 99 份 43 ms，随样本变，用前现测），
 *     拿子会话数去闸它只会误杀正常会话，省不下任何实际时间；
 *   · **第 3 层尾部确认只受单文件 8 MB 上限** —— 每次最多读 64 KB，6 次实测 21 ms
 *     （2026-12-04 实测，样本 6 个候选，随样本变，用前现测）；
 *   · **只有全量兜底路径保留三项上限** —— 它才是真正会卡住宿主的那条路。
 * 判据：新上限 = 唯一会让同步 IO 变慢的那个量（单文件字节），不是「子会话个数」。
 *
 * ── 尾部判定的实测依据（2026-12-04，623 份真实日志对拍，会随使用变化，用前现测）───
 * · 全量解帧真相 vs 两字段缓存：TP=20 FP=0 FN=0 TN=603（2026-12-04 实测，样本 623 份，
 *   随样本变，用前现测；623 份是「既有缓存也有日志」的会话，另 6 份只有缓存无日志按缓存不可用处理）。
 * · 已闭合文件「最后一个 turn 边界距 EOF」：p95=100 B、p99=497 B、max=2776 B ⇒ 64 KB 窗口
 *   对「已闭合」是 508/508 全覆盖。
 * · **反例（必须记住）**：17 个未闭合文件里 **16 个的尾部 64 KB 连一个 turn 边界都没有**
 *   （turn/start 距 EOF 331 KB ~ 4.0 MB，中间全是 step/tool 事件）。所以
 *   「尾部找不到 turn/start ⇒ 已闭合」这条朴素规则会把 16/17 个真阳性判成假阳性
 *   （实测 FN=16）；必须反过来用「尾部没有闭合边界就当真」。
 *   只有 1 个未闭合文件的尾部里恰好有 turn/start。
 *
 * ── 动作 ──────────────────────────────────────────────────────────────────────
 * 差集非空 ⇒ 给父会话 `agent.followup()` 一条 `[CRASH-RECONCILE]` notice（user 角色，
 * `source.kind='blackpig-crash-reconcile'`、`source.form='notice'`），逐行列出子代理
 * id8、label、最后事件时间、未闭合 turn。followup 会唤醒 idle 的父会话（宿主契约，
 * 与 watchdog 同源）——不 wake 就没人会重新打开这个会话。**只补一次**：去重状态落
 * 到 `$DSH_HOME/blackpig-settle-crash-ledger/crash-reconcile-<sha256(parent)[0:16]>.json`
 * （可用 `DSH_BLACKPIG_CRASH_LEDGER_DIR` 改到离线工作区，绝不往生产 `~/.dsh` 写测试记录）。
 * **不能与 watchdog 共用目录**：watchdog 的 `sweepSettleRecords()` 会把没有非空 `items[]`
 * 的 `.json` 当坏记录删掉，本模块的 `notified[]` 会被静默清除（2026-12-03 实测踩到）。
 *
 * ── 触发时机 ──────────────────────────────────────────────────────────────────
 * profile 层 apply 时 + `agent/created` 时。只对**协调者**扫一次：判据是
 * `ctx.get('agentPresets').presetForSession(agent.session) === 'blackpigmodel'`
 * （与 `blackpig-ctx-reminder.mjs` / `blackpig-coverage-gate.mjs` 逐字同源），
 * 不扫子代理。每次扫描按 (sessionId) 去重，同一进程同一会话只扫一次；跨重启靠
 * 持久化去重文件保证「通知只补一次」。
 *
 * ── 失败安全 ──────────────────────────────────────────────────────────────────
 * 任何一步取不到（sessionQuery / subagents / agents 服务缺失、读日志抛错、缓存坏）都只
 * warn，不抛、不阻断会话；宁可漏报，绝不把正常结算的工人误列成「崩溃」。
 * 本模块是 profile 层插件，`tools/*` 瀑布监听一律 `return next()`（本模块不挂工具钩）。
 *
 * @module blackpig-mode/blackpig-crash-reconcile
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as zlibModule from 'node:zlib'
import { readCallerChildCatalog } from './compat.mjs'

export const name = 'blackpig-crash-reconcile'

/** 只读服务，全部走 ctx.get() 可选查询，缺了只降级。 */
export const inject = []

/** notice 正文开头标记（逐字要求，便于 grep 与模型识别）。 */
export const NOTICE_MARKER = '[CRASH-RECONCILE]'

/** notice 的 source.kind（宿主只认已注册的 kind，这里用模块名，与 msg-ack 同类做法）。 */
export const NOTICE_SOURCE_KIND = 'blackpig-crash-reconcile'

/** notice 的 source.form（逐字要求：user 角色消息用 notice）。 */
export const NOTICE_SOURCE_FORM = 'notice'

/**
 * 台账目录环境变量名。
 * **不能与 watchdog 共用 `DSH_BLACKPIG_SETTLE_LEDGER_DIR`**：watchdog 的
 * `sweepSettleRecords()` 会遍历目录里**所有 `.json`**，把没有非空 `items[]` 的文件
 * 当坏记录删掉 —— 本模块的去重文件用 `notified[]`，会在下次启动时被静默清除，
 * 表现为「去重失效、每次重启都补一条」（2026-12-03 实测踩到）。故用独立目录。
 */
export const LEDGER_DIR_ENV = 'DSH_BLACKPIG_CRASH_LEDGER_DIR'

/** 独立台账目录名（位于 $DSH_HOME 下）。 */
export const LEDGER_DIR_NAME = 'blackpig-settle-crash-ledger'

/** 单个会话的差集扫描最多列几条（防 notice 撑爆上下文）。 */
export const MAX_LISTED = 12

/** notice 正文上限。 */
export const NOTICE_MAX_CHARS = 2000

/**
 * ── 上限（分层：只有全量兜底路径用前三个）─────────────────────────────────────
 * 第 2 层（读 projcache）**不受任何上限约束**：它不读日志，91 份实测 41 ms
 * （2026-12-04 实测，样本 91 份 projcache / 99 份 43 ms，随样本变，用前现测）；
 * 拿子会话数去闸它只会误杀正常会话，省不下任何实际时间。
 * 第 3 层（尾部确认）**只受 `MAX_CONFIRM_BYTES` 单文件上限**：每次最多读
 * `TAIL_WINDOW_BYTES`，6 次实测 21 ms（2026-12-04 实测，样本 6 个候选，随样本变，用前现测）。
 * 只有第 3 层的**全量兜底**沿用原有三项上限 —— 它才是真正会让同步 IO 卡住宿主的那条路。
 *
 * 取值依据（2026-12-04 定，均为当时实测值，会随使用变化，用前现测）：
 *   · 子会话数：单父会话实测最大 276 个（2026-12-04，session-32c21947，145 MB 子日志）；
 *     这个数**不再闸主路径**，只闸「需要全量兜底」的候选个数，128 仍留余量；
 *   · 累计字节：同一会话实测 145.8 MB 子日志 → 64 MB 只允许兜底读一半，够用（缓存正常的
 *     情况下兜底候选是 0）；
 *   · 单次耗时：兜底全量读 84 子会话 / 26 MB 实测 359 ms（2026-12-04 复现）→ 2000 ms 留约
 *     5.5 倍余量。
 */
export const MAX_CHILD_SESSIONS = 128
export const MAX_TOTAL_BYTES = 64 * 1024 * 1024
export const MAX_SCAN_MS = 2000

/**
 * 尾部确认窗口（64 KB）。
 * 依据：已闭合文件「最后 turn 边界距 EOF」p99=497 B / max=2776 B（2026-12-04，508 份），
 * 64 KB 是它的 ~23 倍；再大只是白读。
 */
export const TAIL_WINDOW_BYTES = 64 * 1024

/**
 * 单文件「尾部确认」上限（8 MB）。
 * 超过就不做尾部确认、直接采信缓存（只 warn，不改判定方向）—— 控制单次同步 IO 的
 * 最坏耗时，不让一个超大日志把事件循环按住。
 */
export const MAX_CONFIRM_BYTES = 8 * 1024 * 1024

/** zstd 帧魔数（0x28 B5 2F FD）。 */
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** 超限说明的正文标记（逐字固定，便于 grep 台账 / 日志）。 */
export const SKIP_MARKER = '[CRASH-RECONCILE-SKIPPED]'

/** 缓存不可用说明的正文标记（逐字固定，便于 grep）。 */
export const CACHE_MISS_MARKER = '[CRASH-RECONCILE-CACHE-MISS]'

/** 进程内状态键（Symbol.for：同进程多次 apply 共享）。 */
const STATE_KEY = Symbol.for('dsh-blackpig-mode:crash-reconcile:v1')

function stateOf() {
  let bag = globalThis[STATE_KEY]
  if (!bag || !(bag.scanned instanceof Set)) {
    bag = { scanned: new Set(), warned: new Set(), lastScan: null }
    globalThis[STATE_KEY] = bag
  }
  return bag
}

function warnOnce(ctx, key, message) {
  const bag = stateOf()
  if (bag.warned.has(key)) return
  bag.warned.add(key)
  try { ctx?.logger?.warn?.('blackpig-crash-reconcile: ' + message) } catch { /* ignore */ }
}

/** 字节数人类可读（只用于说明文本，不参与判定）。 */
function mb(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

/** `$DSH_HOME`：env 优先，否则 `os.homedir()/.dsh`。绝不硬编码用户名。 */
function dshHome() {
  try {
    const h = process.env?.DSH_HOME
    if (typeof h === 'string' && h.trim() !== '') return path.resolve(h.trim())
  } catch { /* ignore */ }
  try { return path.join(os.homedir(), '.dsh') } catch { return undefined }
}

/**
 * 宿主 projcache 目录：`$DSH_HOME/storages/session_projcache/sessions`。
 * 一份 `<childId>.json` 一个会话，和 `$DSH_HOME/sessions/` 下的原始日志一一对应。
 */
export function projCacheDir() {
  const home = dshHome()
  if (home === undefined) return undefined
  return path.join(home, 'storages', 'session_projcache', 'sessions')
}

/**
 * 超限跳过：写一条 warn + 一条台账记录，**不抛错**。
 * 台账文件与去重台账同目录（env `DSH_BLACKPIG_CRASH_LEDGER_DIR` 可指向离线工作区），
 * 文件名 `crash-reconcile-skip-<hash>.json`，只保留最近一次（覆盖写）。
 * 写不进去也只 warn，绝不影响主流程。
 * @returns {string} 说明文本（同时进 warn 与台账，便于 grep）
 */
function recordSkip(ctx, parentId, info) {
  const limitChildren = Number.isFinite(info.limitChildren) ? info.limitChildren : MAX_CHILD_SESSIONS
  const limitBytes = Number.isFinite(info.limitBytes) ? info.limitBytes : MAX_TOTAL_BYTES
  const limitMs = Number.isFinite(info.limitMs) ? info.limitMs : MAX_SCAN_MS
  // 子会话数闸门在扫日志之前就跳了，字节数**没统计过**——写「未统计」而不是假的 0.0 MB。
  const bytesText = info.bytesKnown === false ? '未统计' : mb(info.totalBytes)
  const text = `${SKIP_MARKER} 因规模过大跳过（子会话 ${info.childCount} 个 / ${bytesText}，`
    + `超过阈值 ${limitChildren} 个 / ${mb(limitBytes)}；触发项=${info.reason}`
    + `${info.scope === 'fallback-fullread' ? '；范围=全量兜底路径（主路径读缓存不设上限）' : ''}）`
  warnOnce(ctx, 'skip:' + parentId, text)
  try {
    const dir = ledgerDir()
    if (dir !== undefined) {
      fs.mkdirSync(dir, { recursive: true })
      const hash = createHash('sha256').update(parentId, 'utf8').digest('hex').slice(0, 16)
      const tmp = path.join(dir, `crash-reconcile-skip-${hash}.json.${process.pid}.tmp`)
      fs.writeFileSync(tmp, JSON.stringify({
        parentId, skippedAt: new Date().toISOString(), reason: info.reason,
        scope: info.scope ?? 'whole-scan',
        childCount: info.childCount, totalBytes: info.bytesKnown === false ? null : info.totalBytes,
        bytesKnown: info.bytesKnown !== false,
        thresholds: { childSessions: limitChildren, totalBytes: limitBytes, elapsedMs: limitMs },
        message: text,
      }, null, 2), 'utf8')
      fs.renameSync(tmp, path.join(dir, `crash-reconcile-skip-${hash}.json`))
    }
  } catch { /* 台账写失败不影响跳过本身 */ }
  return text
}

function sessionIdOf(agent) {
  for (const read of [() => agent?.session?.id, () => agent?.session?.header?.id, () => agent?.id]) {
    try {
      const id = read()
      if (typeof id === 'string' && id !== '') return id
    } catch { /* ignore */ }
  }
  return undefined
}

/**
 * 是否协调者：只认 `agentPresets.presetForSession(agent.session) === 'blackpigmodel'`。
 * 缺服务时**不猜**（返回 false），绝不扫子代理或别的 preset。
 */
function isCoordinator(ctx, agent) {
  try {
    const presets = typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined
    if (presets !== undefined && typeof presets.presetForSession === 'function') {
      return presets.presetForSession(agent?.session) === 'blackpigmodel'
    }
  } catch { /* ignore */ }
  return false
}

/** 台账目录：env 覆盖优先，否则 `$DSH_HOME/blackpig-settle-crash-ledger`。 */
function ledgerDir() {
  try {
    const override = process.env?.[LEDGER_DIR_ENV]
    if (typeof override === 'string' && override.trim() !== '') return path.resolve(override.trim())
  } catch { /* ignore */ }
  const home = dshHome()
  return home === undefined ? undefined : path.join(home, LEDGER_DIR_NAME)
}

function ledgerPath(parentId) {
  const dir = ledgerDir()
  if (dir === undefined || typeof parentId !== 'string' || parentId === '') return undefined
  const hash = createHash('sha256').update(parentId, 'utf8').digest('hex').slice(0, 16)
  return path.join(dir, `crash-reconcile-${hash}.json`)
}

/** 读去重状态：返回已通知过的 childId 集合。 */
function readNotified(parentId) {
  const file = ledgerPath(parentId)
  if (file === undefined) return new Set()
  try {
    const raw = fs.readFileSync(file, 'utf8')
    const parsed = JSON.parse(raw)
    const ids = Array.isArray(parsed?.notified) ? parsed.notified : []
    return new Set(ids.filter((x) => typeof x === 'string'))
  } catch { return new Set() }
}

/** 写去重状态（原子替换）。返回 'ok' / 'fail'。 */
function writeNotified(parentId, ids) {
  const file = ledgerPath(parentId)
  if (file === undefined) return 'fail'
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ parentId, notified: [...ids], updatedAt: Date.now() }), 'utf8')
    fs.renameSync(tmp, file)
    return 'ok'
  } catch { return 'fail' }
}

/**
 * watchdog 的「应收」台账目录（**只读，本模块绝不写**）。
 * 与 `blackpig-watchdog.mjs` 的 `settleDir()` 同一份约定：env
 * `DSH_BLACKPIG_SETTLE_LEDGER_DIR` 覆盖优先，否则 `$DSH_HOME/blackpig-settle-ledger`。
 */
export const SETTLE_LEDGER_DIR_ENV = 'DSH_BLACKPIG_SETTLE_LEDGER_DIR'

/** watchdog 的台账目录名（与 `blackpig-watchdog.mjs` 的 `SETTLE_DIR_NAME` 同值）。 */
export const SETTLE_LEDGER_DIR_NAME = 'blackpig-settle-ledger'

function settleLedgerDir() {
  try {
    const override = process.env?.[SETTLE_LEDGER_DIR_ENV]
    if (typeof override === 'string' && override.trim() !== '') return path.resolve(override.trim())
  } catch { /* ignore */ }
  const home = dshHome()
  return home === undefined ? undefined : path.join(home, SETTLE_LEDGER_DIR_NAME)
}

/**
 * watchdog 的应收台账里**是否已经有这个 childId**（跨模块只读）。
 *
 * 用途：闭合 turn 的两处跳过（缓存层 / 全量层）都改成「最后一轮失败也要报」之后，
 * 必须排除「watchdog 已经替它对过账」的情形，否则同一件事报两条。
 * 读法照抄 watchdog 的 `settleRecordPath()`：文件名 = `sha256(parentId)` 前 16 位 + `.json`，
 * 内容 `{ parentId, items: [{ childId, ... }] }`。任何读失败都返回 false
 * （= 台账里没有 ⇒ 按「要报」处理，宁可多报一次也不漏）。
 */
export function settleLedgerHasChild(parentId, childId, opts = {}) {
  if (typeof parentId !== 'string' || parentId === '' || typeof childId !== 'string' || childId === '') return false
  const dir = typeof opts.dir === 'string' && opts.dir !== '' ? opts.dir : settleLedgerDir()
  if (dir === undefined) return false
  const hash = createHash('sha256').update(parentId, 'utf8').digest('hex').slice(0, 16)
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, `${hash}.json`), 'utf8'))
    if (typeof parsed?.parentId === 'string' && parsed.parentId !== parentId) return false
    const items = Array.isArray(parsed?.items) ? parsed.items : []
    return items.some((item) => item?.childId === childId)
  } catch { return false }
}

/**
 * A 集：durable 子会话目录。
 * 优先 `sessionQuery.observeSession(parentId)` 的 `subagentCatalog` 投影；
 * 退路：直接读父会话日志里 `subagent/catalog` 事件的 `data.childId`
 * （两种都是真实持久格式，投影本身就是这些事件的折叠）。
 * @returns {Promise<Array<{id:string,label?:string,createdAt?:number}>>}
 */
async function collectCatalog(ctx, parentId, subagents, signal) {
  const seen = new Set()
  const rows = []
  const push = (id, label, createdAt) => {
    if (typeof id !== 'string' || id === '' || seen.has(id)) return
    seen.add(id)
    rows.push({ id, ...(typeof label === 'string' && label !== '' ? { label } : {}),
      ...(Number.isFinite(createdAt) ? { createdAt } : {}) })
  }

  // 主路径：复用 compat.mjs 里已被实测的 durable 目录读法（投影 + listDescendants 退路）。
  // 它按父会话分区、不混孙代理、不依赖 agent 存活（机制出处见工作区 docs）。
  try {
    const durable = await readCallerChildCatalog(ctx, subagents, { session: { id: parentId }, id: parentId }, signal)
    if (durable?.searched === true && Array.isArray(durable.rows)) {
      for (const entry of durable.rows) push(entry?.id, entry?.label ?? entry?.name, entry?.createdAt)
      if (rows.length > 0) return rows
    }
  } catch { /* fall through */ }

  // 退路：直接读父日志事件（sessionQuery.readSession 是 async，见 watchdog 的改动 17 教训）。
  try {
    const query = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : undefined
    if (typeof query?.readSession !== 'function') return rows
    const read = await query.readSession(parentId)
    const events = Array.isArray(read?.events) ? read.events : (Array.isArray(read) ? read : [])
    for (const event of events) {
      if (event?.type !== 'subagent/catalog') continue
      const d = event?.data
      push(d?.childId ?? d?.id, d?.label ?? d?.name, d?.childCreatedAt ?? d?.createdAt)
    }
  } catch { /* ignore */ }
  return rows
}

/**
 * B 集：父日志里已结算的 senderSessionId 集合。
 * 与 watchdog 的 parentFactsOf 同源：`user/message`（回合内提交）与
 * `agent/inbox/spliced`（followup 先落 inbox，下一回合才变 user/message）都算。
 */
async function settledOf(ctx, parentId) {
  const settled = new Set()
  let query
  try { query = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : undefined } catch { query = undefined }
  if (typeof query?.readSession !== 'function') return settled
  try {
    const read = await query.readSession(parentId)
    const events = Array.isArray(read?.events) ? read.events : (Array.isArray(read) ? read : [])
    const harvest = (source) => {
      if (source?.kind !== 'subagent-settled') return
      const sender = source?.senderSessionId
      if (typeof sender === 'string' && sender !== '') settled.add(sender)
    }
    for (const event of events) {
      if (event?.type === 'user/message') {
        harvest(event?.data?.source)
      } else if (event?.type === 'agent/inbox/spliced') {
        for (const item of event?.data?.inserted ?? []) harvest(item?.source)
      }
    }
  } catch { /* ignore */ }
  return settled
}

/** C 集：当前活注册表里的子 agent 会话 id。取不到服务返回空集（安全方向：宁可多报也不误漏活人）。 */
function liveAgentIds(ctx) {
  const ids = new Set()
  try {
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    for (const agent of agents?.list?.() ?? []) {
      const id = sessionIdOf(agent)
      if (id !== undefined) ids.add(id)
    }
  } catch { /* ignore */ }
  return ids
}

// ─────────────────────────────────────────────────────────────────────────────
// 第 2 层：宿主 projcache（主路径，不读日志）
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 读一个子会话的 projcache，只回答「有没有未闭合回合」。
 *
 * 返回 `state`：
 *   · `'closed'`  —— 两个字段都空：已闭合，**不应报**，调用方直接跳过（不读日志）；
 *   · `'open'`    —— 任一非空：疑似未闭合，交第 3 层确认；
 *   · `'unknown'` —— 文件不存在 / JSON 坏 / 投影行缺失：交第 3 层全量兜底，调用方记 warn。
 *
 * ⚠️ `subagentTiming.val.active` **不存在**是「没在跑」的正常形状（实测 601/617 份都没有
 * 这个键），**不算字段缺失**；只有 `record.rows.subagentTiming` / `turnBoundary` 整行
 * 或它的 `val` 缺失才算缓存不可用。
 *
 * @param {string} childId
 * @param {{dir?:string, readFile?:typeof fs.readFileSync}} [opts] 测试钩子（生产不传）
 * @returns {{state:'closed'|'open'|'unknown', openTurnStartSeq:number|null, active:boolean, lastTurnCompleted:boolean|undefined, bytes:number, reason?:string, file?:string}}
 */
export function projCacheFactsOf(childId, opts = {}) {
  const dir = typeof opts.dir === 'string' && opts.dir !== '' ? opts.dir : projCacheDir()
  const result = { state: 'unknown', openTurnStartSeq: null, active: false, lastTurnCompleted: undefined, bytes: 0 }
  if (dir === undefined) return { ...result, reason: 'no-home' }
  if (typeof childId !== 'string' || childId === '') return { ...result, reason: 'no-child-id' }
  const file = path.join(dir, childId + '.json')
  result.file = file
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (error) {
    return { ...result, reason: 'unreadable:' + (error?.code ?? 'error') }
  }
  result.bytes = Buffer.byteLength(raw, 'utf8')
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ...result, reason: 'bad-json' }
  }
  const rows = parsed?.record?.rows
  if (rows === null || typeof rows !== 'object') return { ...result, reason: 'no-rows' }
  const boundaryRow = rows.turnBoundary
  const timingRow = rows.subagentTiming
  if (boundaryRow === null || typeof boundaryRow !== 'object' || boundaryRow.val === null
    || typeof boundaryRow.val !== 'object') {
    return { ...result, reason: 'no-turnBoundary' }
  }
  if (timingRow === null || typeof timingRow !== 'object' || timingRow.val === null
    || typeof timingRow.val !== 'object') {
    return { ...result, reason: 'no-subagentTiming' }
  }
  const openTurnStartSeq = boundaryRow.val.openTurnStartSeq
  const activeRaw = timingRow.val.active
  const active = activeRaw !== undefined && activeRaw !== null
  const open = openTurnStartSeq !== undefined && openTurnStartSeq !== null
  // `lastTurnCompleted`：宿主 `subagentTiming` 投影在每一条 `turn/end` 上写的一次性事实
  // （`0` = 最后一轮 kind≠completed）。**缺省 ≠ false**：没有过闭合回合的样本时它是
  // undefined，调用方必须按「不能判失败」处理（见文件头「闭合但最后一轮失败」）。
  const lastTurnCompleted = typeof timingRow.val.lastTurnCompleted === 'boolean'
    ? timingRow.val.lastTurnCompleted
    : undefined
  return {
    state: open || active ? 'open' : 'closed',
    openTurnStartSeq: open ? openTurnStartSeq : null,
    active,
    lastTurnCompleted,
    bytes: result.bytes,
    file,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 第 3 层：尾部确认（64 KB，按 zstd 帧非行对齐读法）与全量兜底
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 从 buf 的某个偏移起正向逐帧解码，直到文件末尾。
 * `buf` 可以是文件尾部的一个切片（此时 `absoluteStart` 是它在文件里的真实偏移）。
 *
 * 返回 `{ text, frames, reachedEof, startAbs, tornFirstLine }`：
 *   · `tornFirstLine` —— 起点不在文件开头，说明第一行可能是被切断的半行，调用方要丢掉；
 *   · `reachedEof`    —— 是否一直解到 buf 末尾（false ⇒ 帧链不完整，结论不可信）。
 *
 * 为什么要「从帧起点正向解码」：**zstd 帧不按行对齐**，一帧可以从半行开始，
 * 所以不能只把尾部切片当文本切行，必须找 magic 定帧起点再逐帧解。
 */
function decodeFramesFrom(buf, absoluteStart) {
  const offsets = []
  for (let i = buf.indexOf(ZSTD_MAGIC, 0); i !== -1; i = buf.indexOf(ZSTD_MAGIC, i + 1)) offsets.push(i)
  if (offsets.length === 0) return undefined
  const zlib = zlibModule
  let best
  for (const first of offsets) {
    let text = ''
    let frames = 0
    let k = offsets.indexOf(first)
    let reachedEof = false
    while (k < offsets.length) {
      let decoded = null
      let next = -1
      for (let j = k + 1; j <= offsets.length; j++) {
        const end = j < offsets.length ? offsets[j] : buf.length
        try { decoded = zlib.zstdDecompressSync(buf.subarray(offsets[k], end)); next = j; break } catch { /* 载荷里恰好出现魔数：试下一个更晚的边界 */ }
      }
      if (decoded === null) break
      text += decoded.toString('utf8')
      frames += 1
      if (next >= offsets.length) { reachedEof = true; break }
      k = next
    }
    const candidate = { text, frames, reachedEof, startAbs: absoluteStart + first, tornFirstLine: absoluteStart + first > 0 }
    // 优先「解到 EOF」的那条链；同样到 EOF 时取更长的（帧边界选错会解码出短内容）。
    if (best === undefined) best = candidate
    else if (candidate.reachedEof && (!best.reachedEof || candidate.text.length > best.text.length)) best = candidate
    else if (!best.reachedEof && candidate.text.length > best.text.length) best = candidate
    if (reachedEof && candidate.text.length > 0) return candidate
  }
  return best
}

/**
 * 尾部确认：只读最后 `windowBytes` 字节，找**最后一个 turn 边界**。
 *
 * 判定（顺序即优先级，别调换）：
 *   ① 尾部有 turn 边界 ⇒ 最后一个边界是 `turn/end` 就判「已闭合」（缓存滞后的假阳性，丢弃）；
 *      是 `turn/start` 就判「未闭合」；
 *   ② 尾部一个边界都没有，且**整个文件都在窗口里**（startAbs===0）⇒ 这文件没有回合 ⇒ 「已闭合」；
 *   ③ 尾部一个边界都没有，但窗口只是文件尾部 ⇒ 窗口里没有任何闭合痕迹 ⇒ 「未闭合」。
 *      ③ 是实测逼出来的：17 个未闭合文件里 16 个的最近 turn/start 距 EOF 有 331 KB~4 MB，
 *      64 KB 窗口里一个边界都照不到。按「找不到 turn/start 就判已闭合」会丢掉 16/17 真阳性。
 *
 * `state === 'skipped-too-large'`：文件超过 `maxBytes`，**没读**，调用方采信缓存。
 * `state === 'unknown'`：读不到 / 帧链不完整，调用方回退全量读。
 *
 * @returns {{state:'closed'|'unclosed'|'unknown'|'skipped-too-large', bytes:number, frames?:number, lastBoundary?:'start'|'end'|null, boundaryCount?:number, windowBytes?:number, reason?:string, file?:string}}
 */
export function tailTurnBoundaryOf(childId, opts = {}) {
  const maxBytes = Number.isFinite(opts.maxBytes) ? opts.maxBytes : MAX_CONFIRM_BYTES
  const windowBytes = Number.isFinite(opts.windowBytes) && opts.windowBytes > 0 ? opts.windowBytes : TAIL_WINDOW_BYTES
  const result = { state: 'unknown', bytes: 0 }
  const file = typeof opts.file === 'string' && opts.file !== '' ? opts.file : findSessionLog(childId)
  if (file === undefined) return { ...result, reason: 'no-log' }
  result.file = file
  let size
  try { size = fs.statSync(file).size } catch { return { ...result, reason: 'stat-failed' } }
  result.bytes = size
  if (Number.isFinite(maxBytes) && size > maxBytes) {
    // 单文件超大：不做尾部确认（同步读一个超大文件会按住事件循环），判定交给缓存。
    return { ...result, state: 'skipped-too-large', reason: 'single-bytes' }
  }
  const start = size > windowBytes ? size - windowBytes : 0
  let buf
  try {
    if (start === 0) {
      buf = fs.readFileSync(file)
    } else {
      // 只读尾部：open + read，不把整个文件读进内存。
      const fd = fs.openSync(file, 'r')
      try {
        buf = Buffer.allocUnsafe(size - start)
        const read = fs.readSync(fd, buf, 0, buf.length, start)
        if (read !== buf.length) buf = buf.subarray(0, read)
      } finally { fs.closeSync(fd) }
    }
  } catch { return { ...result, reason: 'read-failed' } }

  const chain = decodeFramesFrom(buf, start)
  if (chain === undefined || chain.reachedEof !== true) {
    return { ...result, reason: chain === undefined ? 'no-frame' : 'chain-incomplete' }
  }
  const lines = chain.text.split(/\r?\n/)
  // zstd 帧不按行对齐 ⇒ 从窗口中间起解时第一行是残行，必须丢掉（残行也解析不出 JSON，
  // 但显式丢弃更稳，且不影响「最后一个边界」的语义：残行永远在窗口最前面）。
  if (chain.tornFirstLine && lines.length > 0) lines.shift()
  let lastBoundary = null
  let boundaryCount = 0
  let lastEventAt = null
  for (const line of lines) {
    if (line === '') continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event?.type === 'turn/start') { lastBoundary = 'start'; boundaryCount += 1 }
    else if (event?.type === 'turn/end') { lastBoundary = 'end'; boundaryCount += 1 }
    // notice 里要报的「最后事件时间」只取自尾部窗口（够用：任何真实 turn 的最后事件
    // 都离 EOF 很近）。窗口里没有时间戳就留 null，由调用方写 'unknown'，与旧实现一致。
    const at = event?.time ?? event?.data?.at ?? event?.at
    if (typeof at === 'number' && Number.isFinite(at)) lastEventAt = new Date(at).toISOString()
  }
  const base = { bytes: size, frames: chain.frames, lastBoundary, boundaryCount,
    windowBytes: size - start, startAbs: chain.startAbs, lastEventAt: chain.lastEventAt }
  if (boundaryCount > 0) {
    return { ...result, ...base, state: lastBoundary === 'start' ? 'unclosed' : 'closed' }
  }
  // 没有边界：整文件都在窗口里 ⇒ 这文件根本没有回合 ⇒ 已闭合。
  if (chain.startAbs === 0) return { ...result, ...base, state: 'closed', reason: 'no-turn-at-all' }
  return { ...result, ...base, state: 'unclosed', reason: 'no-closing-boundary-in-tail' }
}

/** 在 `$DSH_HOME/sessions/<workspace>/<childId>/session.v4.jsonl.zstd` 里找子会话日志。 */
export function findSessionLog(childId) {
  const home = dshHome()
  if (home === undefined || typeof childId !== 'string' || childId === '') return undefined
  const sessionsRoot = path.join(home, 'sessions')
  let dirs
  try {
    dirs = fs.readdirSync(sessionsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory()).map((d) => path.join(sessionsRoot, d.name))
  } catch { return undefined }
  for (const dir of dirs) {
    const candidate = path.join(dir, childId, 'session.v4.jsonl.zstd')
    try { if (fs.statSync(candidate).isFile()) return candidate } catch { /* next */ }
  }
  return undefined
}

/**
 * 读原始磁盘日志（concatenated zstd frames → NDJSON lines）。
 * `sessionQuery.readSession()` 在冷读时会**内存合成** `turn/end {reason:'interrupted'}`
 * （背景事实：补写只在 resume 打开会话时发生），所以用它会把「未闭合 turn」洗掉 ——
 * 必须直接读盘上的 `session.v4.jsonl.zstd`。
 *
 * ⚠️ 本函数是**兜底路径**专用（主路径读缓存、确认路径只读 64 KB 尾部）。
 * 它同步（`readFileSync` + `zstdDecompressSync`），所以调用方必须先确认单文件大小与
 * 累计字节没超限；这里再兜一层：`maxBytes` 给了且实际文件更大 ⇒ 返回 `{ skipped }`。
 * 返回形状：成功 `{ events }`；读不到 `undefined`；超限 `{ skipped:'single-bytes', bytes }`。
 * @param {{maxBytes?:number}} [limits]
 */
function readRawSessionEvents(childId, limits = {}) {
  const file = findSessionLog(childId)
  if (file === undefined) return undefined
  try {
    // 兜底：调用方没拦住的超大单文件，这里也不硬读（同步读 = 卡住事件循环）。
    if (Number.isFinite(limits.maxBytes)) {
      let size = -1
      try { size = fs.statSync(file).size } catch { size = -1 }
      if (size > limits.maxBytes) return { skipped: 'single-bytes', bytes: size }
    }
    const buf = fs.readFileSync(file)
    // 2026-12-03 修复：旧实现从 off+4 到文件末尾逐个长度试解压，每失败一次抛一个
    // 带调用栈的 Error —— 等于每字节一次尝试、每次解压半帧。实测 50 KB 日志 2.5 秒、
    // 396 KB 日志约 20 秒，而真实会话日志是数 MB ⇒ 数小时；在带大量子会话的会话上
    // resume 时表现为永久卡死（宿主 480% CPU、内存涨到 ERR_MEMORY_ALLOCATION_FAILED）。
    // 现在先一趟扫出所有帧起点，再逐帧只解一次。
    const offsets = []
    for (let i = buf.indexOf(ZSTD_MAGIC, 0); i !== -1; i = buf.indexOf(ZSTD_MAGIC, i + 1)) offsets.push(i)
    if (offsets.length === 0 || offsets[0] !== 0) return undefined
    const zlib = zlibModule
    let text = ''
    let k = 0
    while (k < offsets.length) {
      let decoded = null
      let next = -1
      for (let j = k + 1; j <= offsets.length; j++) {
        const end = j < offsets.length ? offsets[j] : buf.length
        try {
          decoded = zlib.zstdDecompressSync(buf.subarray(offsets[k], end))
          next = j
          break
        } catch { /* 载荷里恰好出现魔数：试下一个更晚的边界 */ }
        if (j === offsets.length) break
      }
      if (decoded === null) return undefined
      text += decoded.toString('utf8')
      k = next
    }
    const events = []
    for (const line of text.split(/\r?\n/)) {
      if (line === '') continue
      try { events.push(JSON.parse(line)) } catch { /* torn tail */ }
    }
    return { events, bytes: buf.length }
  } catch { return undefined }
}

/** 全量兜底路径的 turn 统计（`turn/start` 数 > `turn/end` 数 = 未闭合）。 */
async function turnStateOf(ctx, childId, limits = {}) {
  // `lastTurnKind`：最后一条 `turn/end` 的 `data.reason.kind`（没闭合回合时为 undefined）。
  // 闭合但有失败 round 的判定要用它（见文件头「闭合但最后一轮失败」），两处读法都填。
  const result = { unclosed: 0, lastEventAt: null, lastTurnKind: undefined, unknown: true, bytes: 0, skipped: null }
  // ① 原始磁盘日志（不被冷读的合成闭包污染）。
  const raw = readRawSessionEvents(childId, limits)
  if (raw !== undefined && raw !== null && raw.skipped !== undefined) {
    // 兜底上限触发：当成 unknown（宁可漏报也不硬读），由调用方决定是否整体跳过。
    result.skipped = raw.skipped
    result.bytes = Number.isFinite(raw.bytes) ? raw.bytes : 0
    return result
  }
  if (raw !== undefined && Array.isArray(raw.events)) {
    result.bytes = Number.isFinite(raw.bytes) ? raw.bytes : 0
    let starts = 0, ends = 0, lastAt = null, lastKind
    for (const event of raw.events) {
      if (event?.type === 'turn/start') starts += 1
      else if (event?.type === 'turn/end') {
        ends += 1
        const kind = event?.data?.reason?.kind
        if (typeof kind === 'string' && kind !== '') lastKind = kind
      }
      const at = event?.time ?? event?.data?.at ?? event?.at
      if (typeof at === 'number' && Number.isFinite(at)) lastAt = new Date(at).toISOString()
    }
    result.unclosed = Math.max(0, starts - ends)
    result.lastEventAt = lastAt
    result.lastTurnKind = lastKind
    result.unknown = false
    return result
  }
  let query
  try { query = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : undefined } catch { query = undefined }
  if (typeof query?.readSession !== 'function') return result
  try {
    const read = await query.readSession(childId)
    const events = Array.isArray(read?.events) ? read.events : (Array.isArray(read) ? read : [])
    if (events.length === 0) return result
    let starts = 0
    let ends = 0
    let lastAt = null
    let lastKind
    for (const event of events) {
      if (event?.type === 'turn/start') starts += 1
      else if (event?.type === 'turn/end') {
        ends += 1
        const kind = event?.data?.reason?.kind
        if (typeof kind === 'string' && kind !== '') lastKind = kind
      }
      const at = event?.data?.at ?? event?.at ?? event?.data?.timestamp
      if (typeof at === 'number' && Number.isFinite(at)) lastAt = new Date(at).toISOString()
      else if (typeof at === 'string' && at !== '') lastAt = at
    }
    result.unclosed = Math.max(0, starts - ends)
    result.lastEventAt = lastAt
    result.lastTurnKind = lastKind
    result.unknown = false
    return result
  } catch { return result }
}

/** id8：UUID 取前 8 位；其它形状取完整 id（唯一性优先，与 watchdog noticeLabelOf 同源）。 */
const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function id8(id) {
  return UUID_LIKE.test(id) ? id.slice(0, 8) : id
}

/** 构造 followup 消息（user 角色，source.kind 用模块名，form:'notice'）。 */
function noticeMessage(text, messageId) {
  return { id: messageId, role: 'user', content: [{ type: 'text', text }],
    source: { kind: NOTICE_SOURCE_KIND, form: NOTICE_SOURCE_FORM } }
}

/**
 * 执行一次差集扫描 + 补通知。导出供离线探针直接驱动（端到端验证用）。
 *
 * 三层分工见文件头。循环里的顺序就是优先级：
 *   读缓存（不限次）→ 已闭合的看 `lastTurnCompleted`（`false` 且台账无记录 ⇒ 报；
 *   否则跳过）→ 疑似未闭合做 64 KB 尾部确认（只受单文件 8 MB 限）
 *   → 缓存不可用才走全量兜底（受三项旧上限）。
 *
 * @param {object} [opts] 生产不传；下列键只给离线验证用（与旧 maxChildren/maxBytes/maxMs 同源）
 *   · force / ledgerParentId / catalogParentId / messageId —— 原有
 *   · maxChildren / maxBytes / maxMs —— **只作用于全量兜底路径**
 *   · projCacheDir —— 换一个缓存目录（模拟缓存缺失）
 *   · confirmMaxBytes / tailWindowBytes —— 模拟单文件超大、缩小尾部窗口
 * @returns {Promise<{scanned:boolean, catalog:number, settled:number, live:number, diff:string[], notices:string[], why:string, stats?:object}>}
 */
export async function scanOnce(ctx, agent, opts = {}) {
  const parentId = sessionIdOf(agent)
  if (parentId === undefined) return { scanned: false, catalog: 0, settled: 0, live: 0, diff: [], notices: [], why: 'no-session-id' }
  // 去重落账的键：`opts.ledgerParentId` 优先。离线验证里「重启后同一父会话」通过
  // 外部保存的 sessionId 复现（宿主不自动加载每个会话），这里让账本键保持同一个。
  // 生产路径不传，键就是当前会话 id。
  const ledgerParentId = typeof opts.ledgerParentId === 'string' && opts.ledgerParentId !== ''
    ? opts.ledgerParentId : parentId
  if (!isCoordinator(ctx, agent)) return { scanned: false, catalog: 0, settled: 0, live: 0, diff: [], notices: [], why: 'not-coordinator' }
  const state = stateOf()
  if (!opts.force && state.scanned.has(parentId)) {
    return { scanned: false, catalog: 0, settled: 0, live: 0, diff: [], notices: [], why: 'already-scanned-this-process' }
  }
  state.scanned.add(parentId)

  const signal = opts.signal ?? new AbortController().signal
  let subagents
  try { subagents = typeof ctx.get === 'function' ? ctx.get('subagents') : undefined } catch { subagents = undefined }
  // `opts.catalogParentId`：离线仿真里「重启后复现同一父会话」用的 durable 目录来源 id。
  // 生产路径不传，用的就是当前父会话 id。
  const catalogParentId = typeof opts.catalogParentId === 'string' && opts.catalogParentId !== ''
    ? opts.catalogParentId : parentId
  const catalog = await collectCatalog(ctx, catalogParentId, subagents, signal)
  const settled = await settledOf(ctx, parentId)
  const live = liveAgentIds(ctx)
  const notified = readNotified(ledgerParentId)

  const startedAt = Date.now()
  const debug = {
    ledgerParentId, notifiedCount: notified.size, ledgerDir: ledgerDir(), catalog: catalog.length,
    projCacheDir: typeof opts.projCacheDir === 'string' && opts.projCacheDir !== '' ? opts.projCacheDir : projCacheDir(),
  }
  // ── 分层计数：每个候选最终落在哪一层，是「快不快、准不准」的唯一直接判据 ──
  const stats = {
    candidates: 0,     // 差集 A−B−C−notified，第 1 层剩下多少
    cacheClosed: 0,    // 第 2 层：两字段都空且最后一轮正常 ⇒ 已闭合，「不应报」，没读日志
    cacheClosedFailed: 0, // 第 2 层：闭合但最后一轮 kind≠completed 且台账无记录 ⇒ 报
    cacheOpen: 0,      // 第 2 层：疑似未闭合，交第 3 层确认
    cacheUnknown: 0,   // 第 2 层：缓存缺失/坏 ⇒ 回退全量
    tailConfirmed: 0,  // 第 3 层：尾部确认未闭合（真阳性）
    tailCleared: 0,    // 第 3 层：尾部证明已闭合（缓存滞后的假阳性，丢弃）
    tailSkipped: 0,    // 第 3 层：单文件超大，未做尾部确认，采信缓存
    tailUnknown: 0,    // 第 3 层：尾部读不可信 ⇒ 回退全量
    fullRead: 0,       // 第 3 层：真的走了全量兜底
    fullClosedFailed: 0, // 全量层：闭合但最后一轮 kind≠completed 且台账无记录 ⇒ 报
    fullUnknown: 0,    // 全量兜底也没读出来（宁可漏报）
  }

  // ── 第 1 层：候选集，并按缓存把候选分成「不必读日志 / 需确认 / 需兜底」──
  const needConfirm = []
  const needFull = []
  // 报出清单在第 1 层就可能追加（闭合但最后一轮失败），所以声明提到循环之前。
  const unclosed = []
  for (const row of catalog) {
    if (settled.has(row.id)) continue
    if (live.has(row.id)) continue
    if (notified.has(row.id)) continue
    stats.candidates += 1
    const facts = projCacheFactsOf(row.id, { dir: debug.projCacheDir })
    if (facts.state === 'closed') {
      // 闭合 ≠ 结算：最后一轮 kind≠completed 且 watchdog 台账没有它 ⇒ 仍要报
      // （宿主 settlementState 的 wait 死锁，见文件头「闭合但最后一轮失败」）。
      if (facts.lastTurnCompleted === false && !settleLedgerHasChild(parentId, row.id)) {
        stats.cacheClosedFailed += 1
        unclosed.push({
          id: row.id, label: row.label, unclosedTurns: 0, turnKind: 'not-completed',
          lastEventAt: null, via: 'cache-closed-failed-turn',
        })
        continue
      }
      stats.cacheClosed += 1
      continue
    }
    if (facts.state === 'open') { stats.cacheOpen += 1; needConfirm.push({ row, facts }); continue }
    stats.cacheUnknown += 1
    // 缓存不可用（文件没有 / JSON 坏 / 投影行缺失）：必须留痕，否则「主路径悄悄退化成
    // 全量读」会没人发现 —— 那正是本改要消灭的那条慢路径。
    warnOnce(ctx, 'cache-miss:' + row.id,
      `${CACHE_MISS_MARKER} 子会话 ${id8(row.id)} 的 projcache 不可用（${facts.reason}，`
      + `${facts.file ?? '无路径'}），回退全量读日志判未闭合 turn`)
    needFull.push({ row, facts })
  }
  debug.stats = stats

  // ── 全量兜底路径：**只有这里**沿用三项旧上限（子会话数 / 累计字节 / 单次耗时）──
  const maxChildren = Number.isFinite(opts.maxChildren) ? opts.maxChildren : MAX_CHILD_SESSIONS
  const maxBytes = Number.isFinite(opts.maxBytes) ? opts.maxBytes : MAX_TOTAL_BYTES
  const maxMs = Number.isFinite(opts.maxMs) ? opts.maxMs : MAX_SCAN_MS
  let skipInfo = null
  let fullReadList = needFull
  if (fullReadList.length > maxChildren) {
    // 需要全量兜底的候选太多：只跳这些，主路径（缓存 + 尾部确认）照常跑完。
    const message = recordSkip(ctx, parentId, {
      reason: 'child-sessions', scope: 'fallback-fullread',
      childCount: fullReadList.length, totalBytes: 0, bytesKnown: false, limitChildren: maxChildren,
    })
    skipInfo = { reason: 'child-sessions', message, skipped: fullReadList.length }
    stats.fullUnknown += fullReadList.length
    fullReadList = []
  }

  let totalBytes = 0

  // ── 第 3 层之 A：阳性确认（只读 64 KB 尾部，只受单文件 8 MB 限）──
  const confirmMaxBytes = Number.isFinite(opts.confirmMaxBytes) ? opts.confirmMaxBytes : MAX_CONFIRM_BYTES
  const tailWindowBytes = Number.isFinite(opts.tailWindowBytes) ? opts.tailWindowBytes : TAIL_WINDOW_BYTES
  for (const item of needConfirm) {
    const tail = tailTurnBoundaryOf(item.row.id, { maxBytes: confirmMaxBytes, windowBytes: tailWindowBytes })
    item.tail = tail
    if (tail.state === 'unclosed') {
      stats.tailConfirmed += 1
      unclosed.push({ id: item.row.id, label: item.row.label, unclosedTurns: 1, lastEventAt: tail.lastEventAt ?? null, via: 'cache+tail' })
      continue
    }
    if (tail.state === 'closed') { stats.tailCleared += 1; continue }
    if (tail.state === 'skipped-too-large') {
      // 单文件超大：跳过尾部读、**采信缓存判定**（缓存说开了没关 ⇒ 按未闭合算），并记 warn。
      stats.tailSkipped += 1
      warnOnce(ctx, 'tail-skip:' + item.row.id,
        `${'[CRASH-RECONCILE-TAIL-SKIP]'} 子会话 ${id8(item.row.id)} 日志 ${mb(tail.bytes)} 超过尾部确认上限 `
        + `${mb(confirmMaxBytes)}，未做尾部确认，采信 projcache 判定（openTurnStartSeq=`
        + `${item.facts.openTurnStartSeq ?? 'null'} / active=${item.facts.active}）`)
      unclosed.push({ id: item.row.id, label: item.row.label, unclosedTurns: 1, lastEventAt: null, via: 'cache-only' })
      continue
    }
    // unknown：尾部不可信 ⇒ 回退全量（占用兜底预算）。
    stats.tailUnknown += 1
    fullReadList = fullReadList.concat([{ row: item.row, facts: item.facts, tail }])
  }

  // ── 第 3 层之 B：全量兜底（三项旧上限在这里生效）──
  for (const item of fullReadList) {
    if (Date.now() - startedAt > maxMs) {
      if (skipInfo === null) {
        const message = recordSkip(ctx, parentId, {
          reason: 'timeout', scope: 'fallback-fullread', childCount: fullReadList.length, totalBytes, limitMs: maxMs,
        })
        skipInfo = { reason: 'timeout', message }
      }
      stats.fullUnknown += 1
      continue
    }
    stats.fullRead += 1
    const turn = await turnStateOf(ctx, item.row.id, { maxBytes: Math.max(0, maxBytes - totalBytes) })
    if (Number.isFinite(turn.bytes) && turn.bytes > 0) totalBytes += turn.bytes
    // 单文件越大越先撞累计上限：累计超限 ⇒ 不再继续兜底读（主路径结果照常保留）。
    if (totalBytes > maxBytes || turn.skipped === 'single-bytes') {
      if (skipInfo === null) {
        const message = recordSkip(ctx, parentId, {
          reason: 'total-bytes', scope: 'fallback-fullread', childCount: fullReadList.length,
          totalBytes: Math.max(totalBytes, Number(turn.bytes) || 0), limitBytes: maxBytes,
        })
        skipInfo = { reason: 'total-bytes', message }
      }
      stats.fullUnknown += 1
      continue
    }
    if (turn.unknown) { stats.fullUnknown += 1; continue }
    if (turn.unclosed <= 0) {
      // 闭合的最后一轮若是失败的（kind≠completed），宿主同样可能永远不结算
      // （同一个 wait 死锁）。判据与第 2 层逐字同源：最后一轮 kind≠completed +
      // 父日志无 subagent-settled（A−B 保证）+ watchdog 台账无记录。
      if (typeof turn.lastTurnKind === 'string' && turn.lastTurnKind !== 'completed'
        && !settleLedgerHasChild(parentId, item.row.id)) {
        stats.fullClosedFailed += 1
        unclosed.push({
          id: item.row.id, label: item.row.label, unclosedTurns: 0, turnKind: turn.lastTurnKind,
          lastEventAt: turn.lastEventAt ?? null, via: 'full-read-closed-failed-turn',
        })
      }
      continue // 闭合且正常 ⇒ watchdog SETTLE-MISSED 负责，不重复报
    }
    unclosed.push({ id: item.row.id, label: item.row.label, unclosedTurns: turn.unclosed,
      lastEventAt: turn.lastEventAt, via: 'full-read' })
  }

  debug.totalBytes = totalBytes
  debug.elapsedMs = Date.now() - startedAt
  debug.stats = stats

  const diff = []
  const lines = []
  for (const item of unclosed) {
    if (diff.length >= MAX_LISTED) break
    const label = item.label ?? id8(item.id)
    // 两种形态分别写清楚：`unclosedTurns>0` = 回合开了没关（崩溃痕迹）；
    // `unclosedTurns=0` = 回合闭合但最后一轮失败（宿主 wait 死锁，见文件头）。
    const turnText = item.unclosedTurns > 0
      ? `unclosedTurns=${item.unclosedTurns}`
      : `closedTurn=${item.turnKind ?? 'not-completed'} (last turn ended without settlement)`
    const line = `- ${id8(item.id)} label=${label} lastEvent=${item.lastEventAt ?? 'unknown'} ${turnText}`
    if ([...lines.join('\n'), line].join('\n').length > NOTICE_MAX_CHARS) break
    lines.push(line)
    diff.push(item.id)
  }
  debug.via = unclosed.slice(0, MAX_LISTED).map((x) => ({ id: x.id, via: x.via }))

  if (diff.length === 0) {
    const result = { scanned: true, catalog: catalog.length, settled: settled.size, live: live.size, diff: [], notices: [], why: 'no-diff', debug }
    if (skipInfo !== null) Object.assign(result, { skipped: true, skipReason: skipInfo.reason, message: skipInfo.message })
    stateOf().lastScan = result
    return result
  }

  const text = `${NOTICE_MARKER} after a DSH crash/kill, ${diff.length} subagent(s) were left unsettled (no subagent-settled in the parent log, no watchdog ledger entry), and their logs show an unclosed turn or a failed last turn:\n${lines.join('\n')}\nReview these and decide: re-dispatch / give up.`
  let delivered = false
  try {
    if (typeof agent.followup === 'function') {
      agent.followup(noticeMessage(text, opts.messageId ?? `bp-crash-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`))
      delivered = true
    }
  } catch {
    delivered = false
  }
  if (!delivered) {
    return { scanned: true, catalog: catalog.length, settled: settled.size, live: live.size, diff, notices: [], why: 'followup-declined', debug }
  }

  // 只在 followup 没抛时才记去重（followup 抛错 ⇒ 没送达 ⇒ 下次还要补）。
  for (const id of diff) notified.add(id)
  const writeResult = writeNotified(ledgerParentId, notified)
  const result = { scanned: true, catalog: catalog.length, settled: settled.size, live: live.size, diff, notices: [text], why: 'notified', debug: { ...debug, writeResult, writeFile: ledgerPath(ledgerParentId) } }
  if (skipInfo !== null) Object.assign(result, { skipped: true, skipReason: skipInfo.reason, message: skipInfo.message })
  stateOf().lastScan = result
  return result
}

/** 当前进程内扫描过的会话（排障用）。`lastScan` 是最近一次扫描的三层分层计数。 */
export function crashReconcileSnapshot() {
  const bag = stateOf()
  return { scanned: [...bag.scanned], warned: [...bag.warned], lastScan: bag.lastScan }
}

/**
 * profile 层挂载：apply 时给当前活着的协调者扫一次，之后每个 `agent/created` 扫一次。
 * 扫描是 async，但事件监听器不能 await —— 用 `void scanOnce(...).catch(...)`，
 * 异常只在 warn 里留痕，绝不冒泡到宿主。
 */
export function apply(ctx, config) {
  if (config?.enabled === false) return
  const fire = (agent) => {
    if (agent === undefined || agent === null) return
    if (!isCoordinator(ctx, agent)) return
    void scanOnce(ctx, agent).catch((error) => {
      warnOnce(ctx, 'scan-threw', `scan threw: ${error instanceof Error ? error.message : String(error)}`)
    })
  }
  try {
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    for (const agent of agents?.list?.() ?? []) fire(agent)
  } catch { /* ignore */ }
  try {
    ctx.on('agent/created', ({ agent }) => fire(agent))
  } catch (error) {
    warnOnce(ctx, 'subscribe-failed', `could not subscribe to agent/created: ${error instanceof Error ? error.message : String(error)}`)
  }
}
