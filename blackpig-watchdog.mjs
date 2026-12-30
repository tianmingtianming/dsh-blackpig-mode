/**
 * blackpig-watchdog — 父侧看门狗：**四证判活 + 结算对账 + 上下文阈值提醒**（自控实现，零第三方依赖）。
 *
 * 三件事共用同一个 30 s tick，判据互斥、互不干扰：
 *   ① **卡死监控**：四证判活，只有四证全空才计时（`[WATCHDOG-STALLED]`）。
 *   ② **结算对账 A+B**：工人已死但父从未收到结算 ⇒ 补发（`[SETTLE-MISSED]`）。
 *   ③ **上下文阈值提醒**：工人上下文 `>= 65%` ⇒ 在父会话的 runtime-context
 *      snapshot（`blackpig-ctx-high`，order 1030）里列出当前高压工人；回落到
 *      `< 50%` 自动撤下。不再用永久 `followup` 消息发 `[CTX-HIGH]`。
 *
 * ── 它解决什么 ────────────────────────────────────────────────────────────────
 *
 * 黑猪模式里，大脑把活派给 worker（`blackpig_start_task`）后结束回合，等 worker 的
 * 完成通知。宿主没有任何子代理步数上限、空闲超时或看门狗：worker **静默卡死**
 * （反复改同一段、陷在构造里、工具永远不返回、模型调用永不结束）时，父会话什么
 * 都收不到，整个任务停在半空，界面上看不出异常。父侧必须自己计时，并在**确认
 * 真的没有活物**之后把它停掉 —— 停下会触发结算通知，卡死就从「静默」变成
 * 「可见」，大脑因此能在新回合里复查、换人。
 *
 * ── 为什么不能照抄 multitask 的 watchdog ──────────────────────────────────────
 *
 * `dsh-multitask/presets/multitask/subagent-watchdog.mjs` 只把 `tools/post-execute`
 * 当活动信号（`:506-514`），既不排除「工具在飞」也不排除「后台 job 在跑」，
 * 5 分钟一到就 `interrupt`（`:393-445`）。实测能稳定误杀 `job_output`：单次 wait
 * 默认 30 s、硬上限 10 min，期间**没有任何** `post-execute`，于是「一个正在等
 * 长命令的 worker」与「一个真卡死的 worker」在它的时间戳上长得一模一样。
 *
 * 本模块的判据与之相反：**只要有任何一条「它可能还在动」的证据，就刷新时间戳、
 * 绝不计时**。四条证据（任一为真即判活）：
 *
 *   ① `generating`   —— `agent/assistant-stream` 的 `start` 之后、`end` 之前。
 *                      那正是模型在生成（`dsh-agent-loop/src/agent.ts:486-503`
 *                      一拿到流就发 start，**不等首 token**）；长思考、长输出、
 *                      慢 TTFT 全都落在这段里，期间不会有任何工具事件。
 *   ② `openTools`   —— `tools/pre-execute` 已发、`tools/post-execute` 未到（同
 *                      `callId` 配对，`dsh-tools/src/events.ts:18/:41`）。一次长
 *                      `pwsh`、整树扫描、10 分钟的 `job_output` 都在飞。
 *   ③ running job   —— `ctx.jobs.list(childId)` 里有 `running` / `stopping`
 *                      （`dsh-jobs/src/index.ts:121`、`view.ts:19,80`）。worker
 *                      用 `job_*` 起后台命令后可以长时间**完全没有**工具事件。
 *   ④ 审批等待表     —— 若本进程有已注册的审批等待表（跨插件契约，见
 *                      `APPROVAL_WAIT_KEYS`），表里这个会话 `n > 0` 就算活着。
 *                      等审批时 worker 同样没有任何事件；不认这条就会**把它正
 *                      在等的那张卡静默丢弃**。表不存在时跳过这一条，不据此判死。
 *
 * `agent/status` 只有 `idle|running` 两态（`dsh-agent/src/runtime-types.ts:136`），
 * **不能细分**「在生成 / 在跑工具 / 在等审批」，所以它**不是判据**。本模块只用它
 * 做两件安全方向的事：`running` 时开始/继续监控，观察到 `idle` 就**暂停**监控
 * （回合已关的 worker 不可能是「卡住的回合」，停它没有意义）；缺这个事件时按
 * 「未知」照常按四证监控。
 *
 * ── 动作：唤而不杀（2026-11-27 用户裁定）──────────────────────────────────────
 *
 * 看门狗**不替协调者做决定**，也**从不**调用 `subagents.interrupt`：
 *
 *   · `interrupt` 只能杀，且 `aborted` 的结算正文宿主写死为 "was stopped before it
 *     finished."（`dsh-subagent/src/continuation-messages.ts:106-129`），插件改不了
 *     这句话 —— 父会话只会看到「被停」，看不到「为什么停、该不该重派」。
 *   · 正确的最小动作是**把卡死变成父会话里的一条消息**，让协调者自己决定继续等、
 *     追问还是放弃：
 *       `ctx.get('agents').get(parentId)` → `agent.followup(message)`。
 *     `followup` 的契约是 "Queue an ordinary follow-up turn and **wake the
 *     driver**"（`dsh-agent/src/runtime-types.ts:247-252`；实现
 *     `dsh-agent-loop/src/agent.ts:171-178, 235-257`，注释写明「idle 时的一次唤醒
 *     总会开一个回合边界」）。宿主自己就是这么唤父会话的：子代理结算
 *     （`dsh-subagent/src/manager.ts:675-687`）、job 完成
 *     （`dsh-tool-jobs/src/index.ts:398-401`）。
 *     ⚠️ 反例：`Session.append` / `agent.inject` **不唤醒** idle 会话
 *     （`runtime-types.ts:263-271` "without waking the driver"），只有 followup /
 *     steer 才唤 —— 所以这里只能用 followup。
 *
 *   节奏：**同一工人同一段静默期最多发 2 条 notice** ——
 *     第 1 条在 `lastEventAt + N1`（默认 10 min）；
 *     第 2 条在再静默 `2 × N1` 之后（合计 3 × N1）。
 *   期间只要监测到任何活动（四证任一为真，或任一事件把 `lastEventAt` 顶上去），
 *   计数立刻复位。notice 是 user 角色消息、**会占父会话上下文**，所以正文压到
 *   120 字以内，且不贴日志。
 *
 *   ⚠️ 不能反过来「给工人发提醒」：`send_message` 会 abort 对方当前回合
 *   （`dsh-multitask/presets/multitask/composition.mjs:324`），那本身就是打断。
 *   父会话取不到（`agents.get` 返回 `undefined`）时**只记日志、什么都不做** ——
 *   没有父会话就没有可唤醒的人。
 *
 * ── 结算对账（A+B）──────────────────────────────────────────────────────────
 *
 * 与上面「四证判活」是**互补的一对**，分工不许混：
 *   · 卡死监控管「工人还活着，但一直不出声」——证据是四证全空。
 *   · 本机制管「工人**已经死了**，父却一次都没收到结算」——证据是父日志里
 *     少了一条 `subagent-settled`。两者判据互斥，`watched.delete` 的语义因此
 *     **保持原样**（`agent/disposed` 只做释放，不在这里补通知）。
 *
 * 缺口从哪来（宿主明确的设计，不是 bug）：
 *   `dsh-subagent/src/manager.ts` 的 `notifySettlement()` 在
 *   `parent === undefined || parent.ctx.fiber.state !== FiberState.ACTIVE
 *    || rootOf(parent) !== activation.root` 时**直接 return、连 warn 都不打**；
 *   `dsh-subagent/README.md` 把这条写成「emits its notice after settlement
 *   **only if the creator is still online**」。实测 243 个直接子会话里 12 个
 *   落进这个缺口，其中 9 个距父的 `session/end-seed` 只差 7 秒（宿主重开那一刻
 *   父 fiber 已非 ACTIVE）。
 *
 * 两个方向都必须做，少一个就修不掉实测里那 12 例：
 *   **A（父仍在，只是通知漏发）**：`subagent/end` 在 `notifySettlement()` **之后**
 *     发出（`manager.ts:1108`，字段含 `parentSessionId` / `id` / `stopReason`），
 *     所以收到它就等于「宿主结算完了」。把这条记成「应收」，在 tick 里与父日志的
 *     `user/message.source.kind === 'subagent-settled'` 且 `senderSessionId` 相同的
 *     集合求**差集**；差集非空、且该 child 已不在 `agents` 注册表（确已死）⇒
 *     给父 `followup` 一条补发通知。**只补一次**。
 *   **B（重启 / 父已 dispose）**：「应收」落盘到
 *     `~/.dsh/blackpig-settle-ledger/`（一文件一记录，照抄
 *     `blackpig-file-guard.mjs` 的基线落盘做法）。父下次 `agent/created` 或 tick
 *     时读回，仍按上面同一套差集判据补发。**不靠 `globalThis` 内存**——重启即失
 *     正是要修的根因。
 *
 *   **C（A 的第二个入口：宿主永远不结算）**——2026-12-10 补的缺陷：
 *     宿主的结算判据 `settlementState()` 在 `inbox.nextTurn/nextStep` **非空**时
 *     返回 `'wait'`（`dsh-subagent/lib/index.js:2112-2117`），而
 *     `observeLocalFailure()` 会在**同一个 turn 的 `turn/end`** 上把 `failureAt`
 *     清掉（同文件 `:1212-1221`）⇒ 该回合之后活性判据一直 `wait`，
 *     `finishDisposal()` 永不到达 ⇒ `subagent/end` **永不发出** ⇒ A 的第一入口
 *     （`subagent/end` 订阅）永远收不到这条账，B 的台账里也没有它，
 *     `[SETTLE-MISSED]` / `[SETTLE-STUCK]` 全线漏报。
 *     所以补**第二个应收来源**：直接听子会话的 `session/event`，判据三条都成立才记账：
 *       ① `event.type === 'turn/end'`；② `event.data.reason.kind !== 'completed'`；
 *       ③ 该子会话收件箱**仍有没被领取的消息**（`nextStep + nextTurn > 0`）——
 *          这正是宿主 `wait` 的唯一前提；收件箱空时宿主照常结算，记账只会制造
 *          10 分钟后才响的 `[SETTLE-STUCK]` 假警报。
 *     读不到收件箱（服务缺失 / agent 已摘）时**按记账处理**：宁可多报，不能漏报。
 *     同一个 `childId` 幂等（`recordReceivable()` 的既有语义），与 `subagent/end`
 *     不会记成两笔；正常结算的工人会由 tick 的 ①「父日志已有 `subagent-settled`」清账。
 *
 * ── 上下文阈值提醒 ───────────────────────────────────────────────────────────
 *
 * 同一个 tick 里对**本会话派出、仍在跑**的工人查一次上下文占用，`pct >= 65` 就把
 * 它写进父会话的 runtime-context snapshot（`blackpig-ctx-high`，order 1030），
 * 回落 `< 50` 即撤下（宿主 compaction 线是 80%，
 * `dsh-compaction-basic/src/config.ts:20` `DEFAULT_THRESHOLD_RATIO = 0.8`，
 * 留 15 个点让协调者有时间收尾/交接）。
 *
 * 呈现方式与 `ctx-reminder` / `coverage-gate` / `msg-ack` 一致：快照由宿主整体替换，
 * 所以「同一工人反复升降」不会攒出多块文本，也不需要「只提醒一次」这类限流
 * （`state().ctxNotified` 只记「当前在快照里」，回落即删）。
 *
 * 取值三个坑（都已核实，别改回去）：
 *   ① `contextPressure` 单元标了 `summary: false`，**必须显式传 keys** 取
 *      （`snapshot(session, ['contextPressure'])`），默认摘要里没有它。
 *   ② `contextWindow` 缺失时**返回 null 并跳过**，不能当 0 算（那会把每个工人
 *      都算成 100%）。
 *   ③ **不用** `ctx.tokenMeter.contextPressure()`：它拿不到 `projectedTokens`，
 *      压缩后感知滞后。用 `snapshot` 的 `projectedTokens ?? pressureTokens`。
 *
 * ── 失败安全（本模块最重要的性质）────────────────────────────────────────────
 *
 *   ① **证据源取不到 ⇒ 这个孩子永久退出监控**，记一次 `SKIPPED_MARKER` 日志：
 *      `jobs` 服务缺失 / `list()` 抛错 / 返回形状不对、`agents` 服务缺失。
 *      **绝不**退化成「按时间判死」—— 那正是最危险的误报。
 *   ② 本模块自身任何异常都在 `catch` 里吞掉并放行（`tools/*` 是瀑布，必须
 *      `return next()` 把下游值原样交回）。看门狗是保险，不是单点故障。
 *   ③ `post-execute` 缺失（宿主 pipeline 失败会绕过它）⇒ 该 `openTool` 永久
 *      在飞 ⇒ **永不触发 notice**。这是安全方向，接受。
 *
 * ── 状态放哪 ──────────────────────────────────────────────────────────────────
 *
 * `globalThis[Symbol.for('dsh-blackpig-mode:watchdog:v1')]`，进程内、不落盘：
 *   `{ watched: Map<childSessionId, entry>, skipped: Map<childSessionId, reason>, active }`
 *   `entry = { createdAt, lastEventAt, openTools: Map<callId, at>, generating,
 *              running, notices, parentId }`
 * 用 `Symbol.for`：不进 JSON、不与别的插件撞名；同一进程里 preset 可能装载多次，
 * 「谁在卡着」是全局事实，分裂成几份就等于看门狗失明。已注销的会话在
 * `agent/disposed` 处清掉，另有 `MAX_WATCHED` / `MAX_SKIPPED` 上限兜底。
 *
 * @module blackpig-watchdog
 */

/** Cordis 插件名，用于 loader 诊断。 */
export const name = 'blackpig-watchdog'

/**
 * 不 `inject` 任何服务。
 *
 * `jobs` / `agents` / `sessionProjections` / `sessionQuery` 都在**调用期**才去取，
 * 且**允许取不到**：声明注入会把这一行绑在宿主服务的就绪时机上，服务缺席时整行
 * 不装载 —— 而本行「取不到就永久跳过这个孩子」的取向恰恰相反（与
 * `blackpig-file-guard.mjs:64-70` 同一条取舍）。
 */
export const inject = []

/**
 * 落盘用的三个 Node 内建模块。
 *
 * 本包在 profile 里**没有** `@deepseek-ai/*` 宿主包（它们都在 `app.asar` 里），
 * 所以这里只 import 内建模块 —— 与 `blackpig-file-guard.mjs:59-63` 同一条约束
 * （那里能 import `@deepseek-ai/dsh-fs` 是因为守卫本就换成名宿主面，本模块不需要）。
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { markReported } from './blackpig-missions.mjs'
import { bootSweep, RETAIN } from './blackpig-retention.mjs'
import {
  DEFAULT_QUESTION_SWEEP_MS,
  ensureQuestionTimeoutSweep,
  QUESTION_SWEEP_ENV,
  refreshPendingReminder,
  roundIdOfChild,
  settleQuestionWorker,
  stopQuestionTimeoutSweep,
  QUESTION_WORKER_EMPTY_REPORT,
  QUESTION_WORKER_FAILED,
  QUESTION_WORKER_READ_ERROR,
  QUESTION_WORKER_REPORTED,
  evaluateReportLimit,
  noteReportFormat,
} from './blackpig-task-list.mjs'
// 问题 worker 超时扫描的间隔常量与定时器**归 `blackpig-task-list.mjs` 所有**
// （`ensureQuestionTimeoutSweep` 是唯一 owner：扫的是它自己的状态）。本行按原名
// re-export，外部按名字读它们（排障脚本 / 文档）不受影响；`ctx-reminder` 的
// `setPendingReminder` 也只在 task-list 侧调（`refreshPendingReminder`）。
export { DEFAULT_QUESTION_SWEEP_MS, QUESTION_SWEEP_ENV }

/** 全局状态键。`Symbol.for` 让同进程多份副本/多次 apply 共享同一份事实。 */
const STATE_KEY = Symbol.for('dsh-blackpig-mode:watchdog:v1')

/** 父会话 runtime-context snapshot 的 name / order（区别于永久 followup 消息）。 */
const CTX_HIGH_CONTEXT_NAME = 'blackpig-ctx-high'
const CTX_HIGH_CONTEXT_ORDER = 1030
/** 当前处于高压状态的工人：`childId -> { pct, window, parentId }`。 */
const CTX_HIGH_KEY = Symbol.for('dsh-blackpig-mode:watchdog-ctx-high:v1')

// 批次 1（改动 23 / A-3）：`state()` 读不到时 tick 直接 return，完全无痕迹（看门狗“在跑”但什么都没检）。
// 模块级计数不进 `state()`（它本身就是读不到状态的情形）；`watchdogSnapshot()` 把它披露为 `stateUnavailable`。
const STATE_UNAVAILABLE = { count: 0, lastReason: '' }

/** 默认静默阈值 N1：10 分钟。长到不会误杀长工具/长生成/长命令，短到卡死不会拖整晚。 */
export const DEFAULT_SILENCE_MS = 600000

/** 环境变量名（覆盖 N1）。**优先级高于 config**：验证/排障要临时调短，而不该为此改包。 */
export const SILENCE_ENV = 'DSH_BLACKPIG_WATCHDOG_SILENCE_MS'

/** 默认巡检间隔：30 秒。 */
export const DEFAULT_TICK_MS = 30000

/** 环境变量名（覆盖 tick）。 */
export const TICK_ENV = 'DSH_BLACKPIG_WATCHDOG_TICK_MS'

// 上面 import 段 re-export 的 `DEFAULT_QUESTION_SWEEP_MS`（30 秒，与 msg-ack 的 sweep
// 同量级、独立于巡检 tick）与 `QUESTION_SWEEP_ENV`（`DSH_BLACKPIG_QUESTION_SWEEP_MS`，
// 验证时调短、不必改包）现在的**权威出处**在 `blackpig-task-list.mjs`。

/** 第 1 条 notice 的日志标记。 */
export const SILENT_MARKER = '[BLACKPIG-WATCHDOG-SILENT]'

/** 第 2 条 notice 的日志标记（第 1 条用 SILENT_MARKER）。 */
export const STALLED_MARKER = '[BLACKPIG-WATCHDOG-STALLED]'

/**
 * 发给父会话的 notice **正文开头**的标记（逐字要求，便于 grep 与模型识别）。
 * 与日志标记刻意不同：日志是给运维看的，notice 是给协调者看的。
 */
export const NOTICE_MARKER = '[WATCHDOG-STALLED]'

/** 每个工人每段静默期最多发几条 notice（第 1 条在 N1，第 2 条在再静默 2×N1 后）。 */
export const MAX_NOTICES_PER_STALL = 2

/** notice 正文字符上限：它是 user 角色消息，会占父会话上下文。 */
export const NOTICE_MAX_CHARS = 120

/** 这个孩子永久退出监控（证据源不可用），以及为什么。 */
export const SKIPPED_MARKER = '[BLACKPIG-WATCHDOG-SKIPPED]'

/**
 * 审批等待表的候选键（跨插件契约，本模块只**读**、从不写）。
 *
 * 值类型固定是 `Map<sessionId, { n: number, at: number }>`，判据
 * `entry !== undefined && entry.n > 0`（与 `dsh-multitask` 的 `approval-gate.mjs`
 * 写入方逐字一致）。表不存在 / 类型不对 / 抛错一律「不知道」，**不判死**。
 */
const APPROVAL_WAIT_KEYS = ['dsh-multitask:approval-wait:v1']

/** 黑猪自己的审批等待表键（留给将来的插件登记，同样只读）。 */
const APPROVAL_WAIT_SYMBOL = Symbol.for('dsh-blackpig-mode:watchdog:approval-wait:v1')

/** 在册上限（防长进程里只增不减；正常会话树远小于它）。 */
const MAX_WATCHED = 256

/** 「永久跳过」名单上限（只留最近 64 条，够解释现象即可）。 */
const MAX_SKIPPED = 64

// ── 结算对账（A+B）的常量 ────────────────────────────────────────────────────

/** 补发通知正文的开头标记（逐字要求，便于 grep 与模型识别）。 */
export const SETTLE_NOTICE_MARKER = '[SETTLE-MISSED]'

/** 结算台账目录名，落在 `os.homedir()/.dsh/` 下。 */
export const SETTLE_DIR_NAME = 'blackpig-settle-ledger'

/** 补发通知正文字符上限（user 角色消息，会占父会话上下文）。 */
export const SETTLE_NOTICE_MAX_CHARS = 200

/** 台账 TTL：24 小时。超期的「应收」不再补（父母早就不关心这件事了）。取值同 {@link RETAIN.settleLedger}。 */
export const SETTLE_TTL_MS = RETAIN.settleLedger.ttlMs

/** 台账文件上限（一文件一记录，超了按 `at` 最旧淘汰）。取值同 {@link RETAIN.settleLedger}。 */
export const SETTLE_MAX_FILES = RETAIN.settleLedger.maxFiles

/**
 * 「应收卡住」的报警阈值：**10 分钟**。
 *
 * 判据：某条 `state === 'receivable'`（宿主已结算、父还没收到、我们还没送出）且
 * `now - item.at > SETTLE_STUCK_MS` ⇒ 给协调者发一条 `[SETTLE-STUCK]`。
 *
 * 为什么是 10 分钟而不是 tick 的 30 秒：正常路径下「工人结束 → 父收到结算通知」是
 * 秒级；`receivable` 挂 10 分钟说明父会话唤不醒 / 补发一直被拒，再等下去只会静默。
 * 阈值必须**大于**一次正常重试往返（{@link SETTLE_RETRY_MIN_MS} 30 s × 几次），
 * 否则刚记上账就报警，等于噪音。取值同 {@link RETAIN.settleLedger.stuckMs}。
 */
export const SETTLE_STUCK_MS = RETAIN.settleLedger.stuckMs

/** `[SETTLE-STUCK]` 报警正文的标记（逐字要求，便于 grep 与模型识别）。 */
export const SETTLE_STUCK_MARKER = '[SETTLE-STUCK]'

/** `[SETTLE-STUCK]` 正文上限（与补发通知同量级：都是 user 角色消息，会占父会话上下文）。 */
export const SETTLE_STUCK_MAX_CHARS = 200

/** 每 N 次写台账惰性清理一次（不开独立定时器）。 */
const SETTLE_SWEEP_EVERY = 50

/** 进程内「应收」表上限（真实会话树的直接子会话远小于它）。 */
const MAX_SETTLE_RECEIVABLE = 1024

/**
 * 同一 (parent, child) 最多尝试投递几次。
 *
 * 为什么要有上限：「父一直唤不醒」是正常状态（父 fiber 非 ACTIVE 时 `followup`
 * 会**静默丢弃**，这正是我们要绕开的宿主行为）。没有上限就是每 30 秒一条 warn
 * 的无底洞；有上限才能「试够就放弃并留痕」（`gave-up`）。
 */
export const SETTLE_MAX_ATTEMPTS = 5

/** 两次投递尝试之间的最短间隔：30 秒（= 一个 tick），保证不会一秒内连发。 */
export const SETTLE_RETRY_MIN_MS = 30000

/**
 * 投递后的核对窗口：发完**不立刻认账**，等父日志里真的出现那条消息。
 *
 * 选「延迟核对」而不是「同步等待 2–5 秒」：tick 里同步 await 会卡住整轮巡检
 * （看门狗是同步 tick）。所以发送时只记 `state='sent'` + **父会话当前的 seq 上界**
 * （`sentAboveSeq`），下一次 tick 只认 `seq > sentAboveSeq` 的凭据 ⇒ 才算送达，
 * 才清账、才写 `settleSent`。
 *
 * 这个窗口现在只是**重试节流**（等太久仍无凭据就重发），**不再是「认账」的唯一
 * 时机**：判据是 seq 越界，与 tick 边界无关。
 */
export const SETTLE_VERIFY_WINDOW_MS = 120000

/** 父日志里「结算通知」的判据：`source.kind` 逐字取自 `dsh-subagent/src/continuation-messages.ts:30`。 */
const SETTLED_KIND = 'subagent-settled'

/**
 * 文案归一化：**宽松比对**用。
 *
 * 为什么必须宽松：凭据是从父会话日志里捞回来的文本，而日志里的文本可能被
 * 折叠 / 重排 / 插入不可见字符（实测父日志里的那条与 `settleBody()` 产出的
 * 原文逐字一致，但**不能把这个巧合当成契约** —— 一旦宿主改写了正文，按逐字
 * `startsWith()` 比对就会永远认不出已送达的消息，表现为「补发了但 credited=0」，
 * 也就是本次要修的那个 bug 的另一半）。
 *
 * 只做两类变换，都在**不削弱唯一性**的前提下：
 *   · 全角/半角空白（含 `\u3000`、`\u00a0`）压成单空格；
 *   · `[`、`]`、`：` 等全角标点的全角变体折成 ASCII（标记里就有方括号）。
 * 字母大小写也一并折（标记是大写常量，日志里可能被改写）。
 *
 * **唯一性靠 childId 前 8 位**：这个归一化不删字符、不模糊任何字母数字，
 * 所以「含 childId 前 8 位」这个判据仍然唯一（两个不同工人撞前 8 位的概率
 * 与原来一样，不因归一化而变大）。
 *
 * @param text - 任意正文。
 * @returns 归一化后的字符串（非字符串一律返回空串）。
 */
function normalizeForMatch(text) {
  if (typeof text !== 'string' || text === '') return ''
  return text
    // 各类空白（含全角、不换行、零宽）→ 单空格
    .replace(/[\s\u00a0\u3000\u200b\u200c\u200d\ufeff]+/g, ' ')
    // 全角标点 → ASCII（人写的中文正文里常见）
    .replace(/[\uff3b]/g, '[')
    .replace(/[\uff3d]/g, ']')
    .replace(/[\uff1a]/g, ':')
    .replace(/[\uff0f]/g, '/')
    .replace(/[\uff08]/g, '(')
    .replace(/[\uff09]/g, ')')
    .toLowerCase()
}

/** 宿主自造的工人 id 形状（`randomUUID()`）。 */
const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 通知正文里该写这个工人的哪个「标签」。
 *
 * 为什么不是无脑 `slice(0, 8)`：8 位前缀**只有在 id 是 UUID 时才按设计唯一**。
 * 非 UUID 形状的 id（验证里用的 `child-a2-<stamp>-0000`）前 8 位全是 `child-a2`，
 * 于是两条不同的账会互相认领对方的消息 —— A2 实测就卡在这里：消息明明进了父日志，
 * `credited` 却始终 0，还反复重发。
 *
 * 取舍：
 *   · UUID 形状 ⇒ 前 8 位（正文短，且这是与既有文案一致的写法）；
 *   · 其它形状 ⇒ **完整 id**（唯一性优先；正文上限 200 字符完全够）。
 *
 * 两种写法都天然满足「含 childId 前 8 位」这条要求。
 *
 * @param childId - 子会话 id。
 * @returns 正文里使用的标签。
 */
function noticeLabelOf(childId) {
  if (typeof childId !== 'string' || childId === '') return ''
  if (UUID_LIKE.test(childId)) return childId.slice(0, 8)
  return childId
}

/**
 * 一条正文是否就是这个工人的凭据（宽松匹配 + 唯一）。
 *
 * 匹配对象与正文写法同源（{@link noticeLabelOf}），所以「怎么写就怎么认」，
 * 不存在「写的是 8 位、认的是全长」这类不对称。
 * 宽松的部分只在空白与全角标点（{@link normalizeForMatch}），**不模糊任何
 * 字母数字**，唯一性不受影响。
 *
 * @param text - 父日志里的一段正文。
 * @param marker - `[SETTLE-MISSED]` / `[CTX-HIGH]`。
 * @param childId - 子会话 id。
 * @returns 命中返回 `true`。
 */
function isReceiptOf(text, marker, childId) {
  const body = normalizeForMatch(text)
  if (body === '') return false
  const normalizedMarker = normalizeForMatch(marker)
  if (normalizedMarker === '' || !body.includes(normalizedMarker)) return false
  const label = normalizeForMatch(noticeLabelOf(childId))
  if (label === '') return false
  return body.includes(label)
}

// ── 上下文阈值提醒的常量 ──────────────────────────────────────────────────────

/** 提醒标记（逐字要求）。 */
export const CTX_NOTICE_MARKER = '[CTX-HIGH]'

/** 触发阈值（百分点）。宿主 compaction 线 80%，留 15 个点余量。 */
export const CTX_THRESHOLD_PCT = 65

/** 复位阈值：回落至此以下才允许再次提醒（防在 65% 上下抖动刷屏）。 */
export const CTX_RESET_PCT = 50

/** snapshot 最多列几条高压工人；其余汇总成 `+N more`。 */
export const CTX_HIGH_MAX_LINES = 5

/** 进程内「当前高压工人」清单（parentId -> Map<childId, {pct, window, at}>）。 */
function ctxHighLive() {
  let current = globalThis[CTX_HIGH_KEY]
  if (!(current instanceof Map)) {
    current = new Map()
    globalThis[CTX_HIGH_KEY] = current
  }
  return current
}

/**
 * 渲染父会话当前的 `[CTX-HIGH]` snapshot 文本。
 * 按 parentId 取这一父会话下的高压工人，最多列 {@link CTX_HIGH_MAX_LINES} 条，
 * 其余用 `+N more`；全部恢复时返回空串表示撤下。
 */
function ctxHighSnapshotText(parentId) {
  const byParent = ctxHighLive()
  const rows = byParent.get(parentId)
  if (!(rows instanceof Map) || rows.size === 0) return ''
  const sorted = [...rows.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  const shown = sorted.slice(0, CTX_HIGH_MAX_LINES)
  const lines = shown.map(([childId, item]) =>
    `${CTX_NOTICE_MARKER} worker ${noticeLabelOf(childId)} context ${item.pct}% / window ${item.window}`)
  const extra = sorted.length - shown.length
  if (extra > 0) lines.push(`+${extra} more`)
  return lines.join('\n')
}

/** 更新一个工人的高压状态：`pct >=65` 记入，`pct <50` 撤下；返回是否变化。 */
function updateCtxHigh(parentId, childId, pct, window, at) {
  if (typeof parentId !== 'string' || parentId === '') return false
  const byParent = ctxHighLive()
  let rows = byParent.get(parentId)
  if (!(rows instanceof Map)) {
    rows = new Map()
    byParent.set(parentId, rows)
  }
  const previous = rows.get(childId)
  if (pct < CTX_RESET_PCT) {
    if (rows.delete(childId)) {
      if (rows.size === 0) byParent.delete(parentId)
      return true
    }
    return false
  }
  if (pct < CTX_THRESHOLD_PCT) return false
  if (previous !== undefined && previous.pct === pct && previous.window === window) return false
  rows.set(childId, { pct, window, at })
  return true
}

/**
 * 给一个（父）agent 装可撤回的 runtime-context snapshot。
 * 与 coverage-gate / ctx-reminder 同款写法：在 agent 自己的 scope 注册，
 * text() 读当前高压清单，返回空串即撤下；disposer 随 agent 销毁自动回收。
 */
function installCtxHighSnapshot(ctx, agent) {
  const scope = agent?.ctx
  if (scope === undefined || scope === null || typeof scope.inject !== 'function') return () => {}
  const fiber = scope.inject(['systemPrompt'], (agentScope) => {
    agentScope.systemPrompt.context({
      name: CTX_HIGH_CONTEXT_NAME,
      order: CTX_HIGH_CONTEXT_ORDER,
      required: true,
      interpolate: false,
      text: () => {
        // 请求时复查：切走 preset 后即使注销还没跑到也绝不再注入。
        if (!isBlackpigTreeAgent(ctx, agent)) return ''
        const id = sessionIdOf(agent)
        if (id === undefined) return ''
        return ctxHighSnapshotText(id)
      },
    })
  })
  return () => { try { fiber?.dispose?.() } catch { /* ignore */ } }
}

// Exported only for the offline probe: it drives the exact same in-process state
// that sweepContext() writes, without faking the host's runtime-context assembly.
export const __testCtxHighSnapshotText = ctxHighSnapshotText
export const __testUpdateCtxHigh = updateCtxHigh
// 2026-12-10：结算对账的两个入口导出给离线回放（与上面两条 `__test*` 同款；生产无调用方）。
export const __testReconcileParent = reconcileParent
export const __testHandleChildTurnEnd = handleChildTurnEnd

/** `contextPressure` 投影键（`dsh-token-meter/src/projection.ts` 的 `SessionProjectionMap` 成员）。 */
const CONTEXT_PRESSURE_KEY = 'contextPressure'

/**
 * 取（或建）进程内的看门狗状态。
 *
 * 形状不对就**整体重建**：半损坏的状态比空状态更危险（可能让某个孩子带着错的
 * `openTools` 永久活着，或让别处读到不存在的方法）。
 * 结算对账与上下文提醒的新表都挂在这里，**同样允许缺席**：老状态被本版读到时就地
 * 补齐字段，而不是整体丢弃（丢弃会连带清空仍在监控的 `watched`）。
 */
function state() {
  const bag = globalThis
  let current = bag[STATE_KEY]
  if (
    current === undefined ||
    current === null ||
    typeof current !== 'object' ||
    !(current.watched instanceof Map) ||
    !(current.skipped instanceof Map)
  ) {
    current = { watched: new Map(), skipped: new Map(), active: undefined }
    bag[STATE_KEY] = current
  }
  // 结算对账：「应收」= 宿主说结算了但父可能没收到；「已补」= 已补发过。
  if (!(current.settleReceivable instanceof Map)) current.settleReceivable = new Map()
  if (!(current.settleSent instanceof Set)) current.settleSent = new Set()
  current.settleWrites ??= { count: 0 }
  // 上下文提醒：已提醒过的工人（`pct` 回落到复位线以下才移除）。
  if (!(current.ctxNotified instanceof Map)) current.ctxNotified = new Map()
  current.ctxUnavailable ??= { noted: false }
  // **独立的「本会话派出过哪些工人」登记表**。
  //
  // 为什么不复用 `watched`：`watched` 会因为证据源（`jobs`）缺失而 `retire()` 整条
  // 移除 —— 那是卡死监控的正确取向（判不准就别计时），但上下文提醒根本不需要 jobs
  // 服务。把两件事绑在同一张表上，会让「jobs 不可用」顺带把上下文提醒也关掉。
  // 这张表只记身份（谁派了谁），不参与任何判活。
  if (!(current.spawned instanceof Map)) current.spawned = new Map()
  return current
}

/**
 * 代表一次运行期 warn（给拿不到 `instance.warn` 的模块级函数用）。
 *
 * 批次 1（改动 23 / B 级）：`probeJobs` / `readSettleRecords` / `parentFactsOf` 的 harvest
 * 都是模块级纯函数，原来只能“静默吞掉”。这里按「当前挂载实例的 logger」写，
 * 实例不存在就写 `console.warn`（不能因为没有 logger 而丢掉这条事实）；两条通道都抛错也不能反过来炸掉看门狗。
 * @param message - 要记的一行。
 */
function runtimeWarn(message) {
  try {
    const instance = state().active
    if (typeof instance?.warn === 'function') {
      instance.warn(message)
      return
    }
  } catch {
    // 状态都读不到 ⇒ 走 console。
  }
  try {
    console.warn('blackpig-watchdog: ' + message)
  } catch {
    // 连控制台都不能用 ⇒ 只能丢弃。
  }
}

/** 任意抛出值 → 一行文本（不让 `String()` 自己再炸）。 */
function messageOf(error) {
  try {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  } catch {
    return '<unrenderable thrown value>'
  }
}

/**
 * 读一个 agent 的会话 id（`agent.session.id`，兜 `agent.id`）。
 *
 * 两次读取各自兜错：`session` 可能已被拆掉、`id` 可能是 throwing getter
 * （与 `blackpig-file-guard.mjs:117-137` 同款写法）。取不到返回 `undefined`，
 * 调用方必须容忍「没有身份」。
 */
function sessionIdOf(agent) {
  try {
    let id
    try {
      id = agent?.session?.id
    } catch {
      id = undefined
    }
    if (id === undefined || id === null) {
      try {
        id = agent?.id
      } catch {
        id = undefined
      }
    }
    return typeof id === 'string' && id !== '' ? id : undefined
  } catch {
    return undefined
  }
}

/** 读一个 agent 的会话头（可能不存在 / 是 throwing getter）。 */
function headerOf(agent) {
  try {
    const header = agent?.session?.header
    return header !== undefined && header !== null && typeof header === 'object' ? header : undefined
  } catch {
    return undefined
  }
}

/**
 * 是不是被委派出来的子代理（与 `dsh-subagent` / `dsh-multitask` 的同名判据同形：
 * 三个信号任一成立）。父会话自己不满足，所以不会被本模块纳入在册。
 */
function isDelegatedChild(agent) {
  const header = headerOf(agent)
  if (header === undefined) return false
  if (header.origin === 'subagent') return true
  if (typeof header.parentSession === 'string' && header.parentSession !== '') return true
  if (typeof header.delegationDepth === 'number' && header.delegationDepth > 0) return true
  return false
}

/** 父会话 id（`header.parentSession`）。读不到 ⇒ `undefined` ⇒ 永不杀。 */
function parentIdOf(agent) {
  const header = headerOf(agent)
  const id = header?.parentSession
  return typeof id === 'string' && id !== '' ? id : undefined
}

/**
 * 读环境变量里的毫秒数。
 *
 * 解析失败一律回落（不因环境变量打错而抛）；`0` 与负数视为未设置 —— 允许 0 会让
 * 看门狗在第一个 tick 就把所有孩子判死，那是配置手滑，不该成为部署行为。
 */
function envMs(name, fallback) {
  let raw
  try {
    raw = process.env?.[name]
  } catch {
    raw = undefined
  }
  if (typeof raw !== 'string' || raw.trim() === '') return fallback
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.floor(parsed)
}

/**
 * 解析一个毫秒配置：**环境变量 > config > 默认值**。
 *
 * 顺序与 `blackpig-file-guard.mjs` 的 `resolveTtl()`（config 优先）**刻意相反**：
 * 包内 `cordis.patch.yml` 一旦写死 `silenceMs`，环境变量就永久失效，而验证与排障
 * 恰恰需要「不改包、只调短」；把环境变量放第一位是这个取舍的可验证形式。
 */
function resolveMs(configValue, envName, fallback) {
  const fromEnv = envMs(envName, undefined)
  if (fromEnv !== undefined) return fromEnv
  if (typeof configValue === 'number' && Number.isFinite(configValue) && configValue > 0) {
    return Math.floor(configValue)
  }
  return fallback
}

/** 秒数（一位小数），只用于文案。 */
function seconds(ms) {
  return Math.round(Math.max(0, ms) / 100) / 10
}

/**
 * 一条 job 的 owner 会话 id。
 *
 * 宿主对外投影是 `JobView.owner?: SessionId`（`dsh-jobs/src/view.ts:76`，普通字符串），
 * 而内部注册表按 `job.owner.id` 过滤（`dsh-jobs-local/src/index.ts:321-325`）。
 * 两种形态都认，认不出就当作「不是这个孩子的」（不参与判活）。
 */
function ownerIdOf(view) {
  try {
    const owner = view?.owner
    if (typeof owner === 'string' && owner !== '') return owner
    const nested = owner?.id
    return typeof nested === 'string' && nested !== '' ? nested : undefined
  } catch {
    return undefined
  }
}

/**
 * 证据 ③：这个孩子有没有在跑的后台 job。
 *
 * **三态**：`{ ok: true, running }` 表示查清了；`{ ok: false, why }` 表示查不了
 * （服务缺失 / 抛错 / 形状不对）。调用方对 `ok:false` 的唯一正确处置是**永久跳过
 * 这个孩子**，绝不能当成「没有 job」。
 *
 * 只认 `status === 'running' | 'stopping'`（`JobView.status` 的五态之一，见
 * `dsh-jobs/src/view.ts:19`）；`completed / killed / failed` 都是已结算。
 */
function probeJobs(ctx, childId) {
  const jobs = serviceNoInject(ctx, 'jobs')
  if (jobs === undefined || jobs === null || typeof jobs.list !== 'function') {
    return { ok: false, why: 'the jobs service is not available in this composition' }
  }
  let views
  try {
    // `list(caller)` 按 owner 过滤（`dsh-jobs-local/src/index.ts:321-325`）：返回这个
    // 孩子自己的 job + 无主 job。无主的不算「这个孩子在跑」，所以下面还要再筛 owner。
    views = jobs.list(childId)
  } catch (error) {
    return { ok: false, why: `jobs.list(${childId}) threw: ${messageOf(error)}` }
  }
  if (!Array.isArray(views)) {
    return { ok: false, why: `jobs.list(${childId}) returned ${typeof views} instead of an array` }
  }
  let running = 0
  let total = 0
  for (const view of views) {
    try {
      if (ownerIdOf(view) !== childId) continue
      total++
      if (view?.status === 'running' || view?.status === 'stopping') running++
    } catch (error) {
      // 单条投影读炸不影响其余条目；读不到的那条按「不是这个孩子的」处理。
      // 批次 1（改动 23 / B）：但不能“完全没声”—— 判活证据被吃掉一条就可能多发一条误报。留一行日志。
      runtimeWarn('jobs.list() item of child=' + childId + ' was unreadable and was skipped: ' + messageOf(error))
    }
  }
  return { ok: true, running, total }
}

/**
 * 证据 ④：这个孩子是不是正在等一张审批卡。
 *
 * 返回 `'waiting' | 'not-waiting' | 'unknown'`。`unknown`（表不存在 / 类型不对 /
 * 抛错）**不是**判死理由，只是这条证据缺席 —— 与另外三条独立。
 */
function probeApproval(childId) {
  const tables = []
  try {
    for (const key of APPROVAL_WAIT_KEYS) {
      const table = globalThis[key]
      if (table instanceof Map) tables.push(table)
    }
  } catch {
    return 'unknown'
  }
  try {
    const table = globalThis[APPROVAL_WAIT_SYMBOL]
    if (table instanceof Map) tables.push(table)
  } catch {
    // Symbol 键读不到就当没有这张表。
  }
  if (tables.length === 0) return 'unknown'
  for (const table of tables) {
    try {
      const entry = table.get(childId)
      if (entry !== undefined && entry !== null && typeof entry.n === 'number' && entry.n > 0) return 'waiting'
    } catch {
      return 'unknown'
    }
  }
  return 'not-waiting'
}

/**
 * 读一个宿主服务，**不经过 inject 检查**。
 *
 * 判据与 `blackpig-roster.mjs` 的 `serviceNoInject()` 完全一致（**这是正确读法**）：
 * `ctx.get(name)` 是「带 inject 检查的读法」—— 名字没写进本插件的 `inject` 就直接抛
 * `cannot get property "…" without inject`；`ctx.reflect.get(name, false)` 是宿主提供的
 * 「不需要 inject 的读法」，服务不存在时返回 `undefined`
 * （`@deepseek-ai/cordis` 的 `ReflectService.get(name, strict = true)`；`strict` 传 `false`
 * 才不要求提供方 fiber 处于 ACTIVE）。
 *
 * 本模块 `inject` 是空数组（见文件头 `export const inject = []`），所以**所有**服务读取
 * 都必须走这条路：否则每次读都在 `ctx.get()` 上抛异常、被 `catch` 吞成 `undefined`，
 * 表现为「服务明明存在却读不到」—— 上下文提醒实测踩到的就是这一条。
 *
 * 顺带保住部署弹性：`agents` / `sessionProjections` / `jobs` 都是可选增强，写进 `inject`
 * 会让整个看门狗在缺服务时起不来。
 *
 * @param ctx - 插件上下文。
 * @param serviceName - 服务名。
 * @returns 服务实例或 `undefined`（服务不存在 / 读抛错）。
 */
function serviceNoInject(ctx, serviceName) {
  try {
    const reflect = ctx.reflect
    if (reflect !== undefined && reflect !== null && typeof reflect.get === 'function') {
      const service = reflect.get(serviceName, false)
      if (service !== undefined && service !== null) return service
    }
  } catch {
    // reflect 不可用 / 读抛错 ⇒ 当没有这个服务。
  }
  return undefined
}

/** 读一个活的 agent（`agents` 是宿主面服务，`get(id)` 只读）。三态同 `probeJobs`。 */
function agentById(ctx, id) {
  const agents = serviceNoInject(ctx, 'agents')
  if (agents === undefined || agents === null || typeof agents.get !== 'function') {
    return { ok: false, why: 'the agents service is not available in this composition' }
  }
  try {
    return { ok: true, agent: agents.get(id) }
  } catch (error) {
    return { ok: false, why: `agents.get(${id}) threw: ${messageOf(error)}` }
  }
}

// ── 黑猪树守卫（2027-01 越界修复）────────────────────────────────────────────
// 本模块挂在 blackpigmodel preset 上，`{ global: true }` 监听会收到**别的树**的
// subagent/end 与 session/event。只处理「确证属于黑猪树」的会话：自身或沿
// header.parentSession 上溯的任一祖先 preset 是 blackpigmodel / blackpig-worker。
// 读不到 preset（含父会话已不在注册表）一律当「不是」⇒ 非黑猪树不写 settle-ledger、
// 不 followup、不进 watched/spawned。
const BLACKPIG_TREE_PRESET_IDS = new Set(['blackpigmodel', 'blackpig-worker'])

/** 读一个 agent 的 preset id（活绑定优先，读不到退 header.agentPreset）。 */
function treePresetOf(ctx, agent) {
  let presets
  try { presets = serviceNoInject(ctx, 'agentPresets') } catch { presets = undefined }
  if (presets === undefined || presets === null) {
    try { presets = agent?.ctx?.get?.('agentPresets') } catch { presets = undefined }
  }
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
  const agents = serviceNoInject(ctx, 'agents')
  let current = agent
  const seen = new Set()
  for (let depth = 0; depth < 64; depth += 1) {
    let id
    try { id = sessionIdOf(current) } catch { id = undefined }
    if (typeof id === 'string' && id !== '') {
      if (seen.has(id)) break
      seen.add(id)
    }
    if (BLACKPIG_TREE_PRESET_IDS.has(treePresetOf(ctx, current))) return true
    const parentId = parentIdOf(current)
    if (parentId === undefined) break
    let next
    try { next = agents?.get?.(parentId) } catch { next = undefined }
    if (next === undefined || next === null) break
    current = next
  }
  return false
}

/** 按父会话 id 判定黑猪树：父存活时看它（或它的祖先）的 preset；取不到父一律当不是。 */
function isBlackpigTreeParent(ctx, parentId) {
  if (typeof parentId !== 'string' || parentId === '') return false
  const resolved = agentById(ctx, parentId)
  if (resolved.ok !== true || resolved.agent === undefined || resolved.agent === null) return false
  return isBlackpigTreeAgent(ctx, resolved.agent)
}

/** 四证状态的一行摘要（写进第一级日志，便于事后复盘为什么没杀 / 为什么杀）。 */
function evidenceText(entry, jobs, approval) {
  const jobsText = jobs.ok === true ? (jobs.running > 0 ? `running:${jobs.running}` : 'none') : 'unavailable'
  return (
    `generating=${entry.generating === true} ` +
    `openTools=${entry.openTools.size} ` +
    `jobs=${jobsText} ` +
    `approval=${approval}`
  )
}

/** 在册条目（不存在就返回 `undefined`）。 */
function entryOf(childId) {
  return state().watched.get(childId)
}

/** 刷新时间戳（证据为真 / 收到事件时）。 */
function touch(entry, at) {
  entry.lastEventAt = at
}

/**
 * 把一个孩子从在册里摘掉，并记下原因（已停 / 已结束的不必再解释，只留痕）。
 *
 * @param childId - 子会话 id。
 * @param reason - 为什么不再监控（写进快照，供事后复盘）。
 * @param at - 摘除时刻。
 */
function drop(childId, reason, at) {
  const bag = state()
  bag.watched.delete(childId)
  bag.skipped.delete(childId)
  bag.skipped.set(childId, { reason, at })
  try {
    while (bag.skipped.size > MAX_SKIPPED) {
      const oldest = bag.skipped.keys().next()
      if (oldest.done === true) break
      bag.skipped.delete(oldest.value)
    }
  } catch {
    // 超上限清不掉只是内存里多一条。
  }
}

/**
 * 让一个孩子**永久**退出监控，并记一行原因。
 *
 * 这是失败安全的主通道：任何证据源不可用都走这里，而不是让计时继续跑。
 */
function retire(warn, childId, reason, at) {
  drop(childId, reason, at)
  warn(`${SKIPPED_MARKER} child=${childId} — ${reason}；该子会话不再参与监控（不按时间判死）`)
}

/**
 * 纳入一个刚出现的 agent。
 *
 * 只纳入**被委派的子会话**；重复的 `agent/created`（启动 / 恢复两条路径都可能发）
 * 只刷新时间戳。已被判定「永久跳过」的 id 不再重新纳入 —— 证据源不会因为一条
 * 创建事件就变得可用。
 */
function watch(ctx, warn, agent, at) {
  if (agent === undefined || agent === null) return
  if (!isDelegatedChild(agent)) return
  // 黑猪树守卫：非黑猪树的子会话不进 watched / spawned。
  if (!isBlackpigTreeAgent(ctx, agent)) return
  const childId = sessionIdOf(agent)
  if (childId === undefined) return

  const bag = state()
  // 无论卡死监控要不要这个孩子，**身份先登记**：上下文提醒只依赖「谁派了谁」，
  // 不依赖 jobs 证据源（见 `state()` 里 `spawned` 那段）。
  try {
    const parentId = parentIdOf(agent)
    if (parentId !== undefined) {
      if (!(bag.spawned instanceof Map)) bag.spawned = new Map()
      if (bag.spawned.size >= MAX_WATCHED && !bag.spawned.has(childId)) {
        const oldest = bag.spawned.keys().next()
        if (oldest.done !== true) bag.spawned.delete(oldest.value)
      }
      bag.spawned.set(childId, { parentId, at })
    }
  } catch {
    // 登记失败最多让这个工人少了上下文提醒，不影响卡死监控。
  }

  if (bag.skipped.has(childId)) return

  const existing = bag.watched.get(childId)
  if (existing !== undefined) {
    touch(existing, at)
    return
  }

  // 上限保护：超了就淘汰最早纳入的那条（并说明，不静默）。
  if (bag.watched.size >= MAX_WATCHED) {
    let oldestId
    let oldestAt = Infinity
    for (const [id, entry] of bag.watched) {
      if (entry.createdAt < oldestAt) {
        oldestAt = entry.createdAt
        oldestId = id
      }
    }
    if (oldestId !== undefined) {
      retire(warn, oldestId, `watched table exceeded ${MAX_WATCHED} entries; the oldest child was evicted`, at)
    }
  }

  bag.watched.set(childId, {
    createdAt: at,
    lastEventAt: at,
    openTools: new Map(),
    generating: false,
    // `undefined` = 还没看到 `agent/status`：按「未知」照常按四证监控。
    running: undefined,
    // 这段静默期已经发过几条 notice（0 / 1 / 2）；活动一恢复就归零。
    notices: 0,
    // 「父 agent 取不到」这条日志已经打过一次（防止每 30 s 刷屏）。
    noParentNoted: false,
    parentId: parentIdOf(agent),
  })
}

/**
 * 核心判定：只做判定，不做 I/O 之外的副作用。
 *
 * 返回 `{ skip: true, why }`（证据源不可用 ⇒ 永久跳过）、`{ alive: true, ... }`
 * （有活物证据 ⇒ 刷新时间戳）、或 `{ alive: false, ... }`（四证全空 ⇒ 可以计时）。
 */
function probe(ctx, childId, entry) {
  if (entry.running === false) {
    // 回合已关（观察到 `agent/status: idle`）：不可能是「卡住的回合」，不计时。
    return { paused: true, alive: false, jobs: { ok: true, running: 0 }, approval: 'unknown' }
  }

  const jobs = probeJobs(ctx, childId)
  if (jobs.ok !== true) return { skip: true, why: jobs.why }

  const approval = probeApproval(childId)

  const alive =
    entry.generating === true ||
    entry.openTools.size > 0 ||
    jobs.running > 0 ||
    approval === 'waiting'

  return { alive, jobs, approval }
}

/**
 * 发给父会话的 notice 正文。
 *
 * 四要素（缺一不可）：`[WATCHDOG-STALLED]` 标记、childSessionId（完整、可原样粘进
 * `blackpig_send_to_subagent` 的 `agent_id`）、静默秒数、四证全空的状态；再给协调者三个
 * **可执行**选项（继续等 / 追问 / 放弃）。
 *
 * 长度是硬约束：notice 是 user 角色消息，会占父会话的上下文 —— 正文封顶
 * `NOTICE_MAX_CHARS`。超了就先砍括号里的四证明细（保留「四证全空」这个结论），
 * 再砍选项里的括号说明，**绝不砍 id**（截断的 id 不可复原、不可执行）。
 *
 * @param childId - 子会话 id。
 * @param silentMs - 已静默毫秒数。
 * @returns 一条不超过 `NOTICE_MAX_CHARS` 个字符的正文。
 */
function noticeText(childId, silentMs) {
  const secs = Math.round(silentMs / 1000)
  const head = `${NOTICE_MARKER} worker ${childId} silent for ${secs}s`
  // 一级：四证明细 + 三个完整选项（常规 id 都能进这一档）。
  const full = `${head}: no activity (generation/tool/job/approval). Wait / follow up with blackpig_send_to_subagent / give up with blackpig_stop_subagent.`
  if (full.length <= NOTICE_MAX_CHARS) return full
  // 二级：砍掉四证明细，保留结论与三个完整选项（id 很长时用这一档）。
  const compact = `${head}: no activity. Wait / follow up with blackpig_send_to_subagent / give up with blackpig_stop_subagent.`
  if (compact.length <= NOTICE_MAX_CHARS) return compact
  // 三级：只剩标记 + id + 秒数 + 三个动作（仍然可执行，只是没了工具名）。
  // 到这一档说明 childSessionId 本身已经几十个字符，任何写法都塞不进 120 字。
  return `${NOTICE_MARKER} worker ${childId} silent for ${secs}s; no activity. Wait / follow up / give up.`
}

/**
 * 构造一条合法的 user 角色消息（不 import 宿主包）。
 *
 * 本包在 profile 里**没有** `@deepseek-ai/*` 宿主包（它们都在 app.asar 里，见
 * `blackpig-roster.mjs` 里那段「本部署里 `@deepseek-ai` 只装了 cosmokit /
 * schemastery」的实测记录），所以这里不 `import { createUserMessage }`：
 * 宿主那个工厂做的只是 `structuredClone` + `randomUUID()` 赋 `id` + `deepFreeze`
 * （`dsh-llm/src/message.ts` 的 `createMessage()`），运行时形状就是
 * `{ id, role: 'user', content, source }`。这里按同一形状手搓，`id` 自己生成。
 *
 * `source.kind` 用 `'blackpig-watchdog'` + `form: 'notice'`：与 crash-reconcile 同款，
 * 让宿主把提醒渲染成 notice 卡片；自己人仍按正文 `[SETTLE-MISSED]`/`[CTX-HIGH]` 标记认回执。
 *
 * @param text - 已压到上限内的正文。
 * @returns 一条可交给 `Agent.followup()` 的消息。
 */
function noticeMessage(text) {
  let id
  try {
    id = globalThis.crypto?.randomUUID?.()
  } catch {
    id = undefined
  }
  if (typeof id !== 'string' || id === '') {
    id = `bp-watchdog-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
  }
  return { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'blackpig-watchdog', form: 'notice' } }
}

/**
 * 把一条卡死 notice 送进父会话（**只唤，不杀**）。
 *
 * 失败分支一律「什么都不做 + 记一行」，绝不升级成停人：
 *   · 父会话 id 读不到 ⇒ 永久跳过这个孩子（没有可唤醒的对象，留着只会每轮空转）；
 *   · `agents` 服务缺失 / 抛错 ⇒ 永久跳过；
 *   · 父 agent 已不在（`get` 返回 `undefined`）⇒ 只记一次日志、**不退休**：
 *     父会话可能只是还没注册完，下一轮再看；
 *   · 父 agent 没有 `followup`（旧宿主）⇒ 永久跳过（这个部署唤不醒人）。
 */
function notifyParent(ctx, warn, childId, entry, silentMs, evidence, at) {
  if (entry.parentId === undefined) {
    retire(warn, childId, 'the parent session id is unknown, so no coordinator can be woken', at)
    return false
  }
  const resolved = agentById(ctx, entry.parentId)
  if (resolved.ok !== true) {
    retire(warn, childId, resolved.why, at)
    return false
  }
  const parent = resolved.agent
  if (parent === undefined || parent === null) {
    // 只记一次：父会话不在了这件事不会因为再等 30 秒而改变。
    if (entry.noParentNoted !== true) {
      entry.noParentNoted = true
      warn(
        `${SKIPPED_MARKER} child=${childId} silent=${seconds(silentMs)}s ${evidence} — ` +
          `父 agent parent=${entry.parentId} 取不到（agents.get 返回 undefined），本轮不唤醒；不杀`,
      )
    }
    return false
  }
  if (typeof parent.followup !== 'function') {
    retire(warn, childId, 'the parent agent exposes no followup(), so a stalled worker cannot be surfaced', at)
    return false
  }
  // 黑猪树守卫：非黑猪树的父会话绝不 followup（tick 通知入口）。
  if (!isBlackpigTreeAgent(ctx, parent)) {
    retire(warn, childId, 'the parent session is not part of a blackpig tree, so no notice is sent', at)
    return false
  }

  const text = noticeText(childId, silentMs)
  try {
    // 「Queue an ordinary follow-up turn and wake the driver」
    // （`dsh-agent/src/runtime-types.ts:247-252`）—— idle 的父会话会因此开一个新回合。
    parent.followup(noticeMessage(text))
  } catch (error) {
    // 送不进去不是致命错误：最坏是这条卡死仍然静默，而不是把插件弄坏。
    retire(warn, childId, `followup to parent ${entry.parentId} was declined: ${messageOf(error)}`, at)
    return false
  }
  return true
}

// ── 结算对账 A+B ────────────────────────────────────────────────────────────

/**
 * 解析台账目录：`os.homedir()/.dsh/blackpig-settle-ledger`。
 *
 * 与 `blackpig-file-guard.mjs` 的 `staleDir()` 同一条取舍：用 `os.homedir()`
 * 而不是硬编码用户名，且**有意不跟随 `DSH_HOME`** —— 台账是「这台机器上发生过
 * 什么」，跟随后离线验证会写进临时 HOME，真实路径永远空着。
 *
 * @returns 绝对目录路径；解析失败返回 `undefined`（调用方据此静默停用）。
 */
/**
 * 台账目录的环境变量覆盖（**只给验证与排障用**）。
 *
 * 默认恒为 `os.homedir()/.dsh/blackpig-settle-ledger`（与
 * `blackpig-file-guard.mjs` 的基线目录同口径，**有意不跟随 `DSH_HOME`**：台账是
 * 「这台机器上发生过什么」，跟随后离线验证会写进临时 HOME、真实路径永远空着）。
 * 离线验证必须能把台账指到工作区内，否则会往生产 `~/.dsh` 里塞测试记录 —— 那正是
 * 本变量存在的理由。生产不设它。
 */
export const SETTLE_DIR_ENV = 'DSH_BLACKPIG_SETTLE_LEDGER_DIR'

/** 解析台账目录：env 覆盖优先，否则 `os.homedir()/.dsh/blackpig-settle-ledger`。 */
function settleDir() {
  try {
    const override = process.env?.[SETTLE_DIR_ENV]
    if (typeof override === 'string' && override.trim() !== '') return path.resolve(override.trim())
  } catch {
    // 读环境变量失败就走默认路径。
  }
  try {
    return path.join(os.homedir(), '.dsh', SETTLE_DIR_NAME)
  } catch {
    return undefined
  }
}

/**
 * 一条「应收」记录的落盘位置。键 = `parentSessionId`，文件名 = 前 8 位 + hash。
 *
 * 一个父会话一个文件（而不是一条记录一个文件）：补发判据天然按父聚合，按父切分
 * 可以让一次读取就把这个父的全部待补项拿到，也避免了「同一父几十条记录」的目录膨胀。
 * 文件名带 hash 而不是裸 id：会话 id 可能含非法字符或超长。
 *
 * @param parentId - 父会话 id。
 * @returns `{ file, dir }`，不可用时 `undefined`。
 */
function settleRecordPath(parentId) {
  const dir = settleDir()
  if (dir === undefined) return undefined
  if (typeof parentId !== 'string' || parentId === '') return undefined
  const hash = createHash('sha256').update(parentId, 'utf8').digest('hex').slice(0, 16)
  return { file: path.join(dir, `${hash}.json`), dir }
}

/**
 * 读一个父会话的台账。
 *
 * 任何读取 / 解析失败都返回 `[]`（= 没有待补记录），绝不因为磁盘上的半截 JSON 而抛。
 *
 * 每条记录的形状（全部字段都可缺失，读时逐项兜底）：
 *   `{ childId, stopReason, at, attempts, state, lastAttemptAt, gaveUpAt, sentAboveSeq, stuckNotified }`
 *   `state` = `'receivable'`（还没发）| `'sent'`（发了，等父日志里 seq 越界的凭据）|
 *             `'gave-up'`（试够 SETTLE_MAX_ATTEMPTS 次仍未确证，停止重试，**清理时直接剔除**）
 *   `'pending'` 是旧版本写下的同义状态，读回时按 `'sent'` 处理（向后兼容）。
 *
 *   `sentAboveSeq` = 投递**之前**父会话日志的事件 seq 上界。下一轮只认
 *   `seq > sentAboveSeq` 的凭据 ⇒ 判据不依赖 tick 时序（本次修复的核心）。
 *
 * @param parentId - 父会话 id。
 * @returns 归一化后的记录数组。
 */
function readSettleRecords(parentId) {
  const record = settleRecordPath(parentId)
  if (record === undefined) return []
  try {
    const parsed = JSON.parse(fs.readFileSync(record.file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return []
    // 记录里的父 id 与当前不一致 ⇒ 视作没有记录（hash 撞车 / 文件被换）。
    if (typeof parsed.parentId === 'string' && parsed.parentId !== parentId) return []
    const items = Array.isArray(parsed.items) ? parsed.items : []
    return items
      .filter((item) => item !== null && typeof item === 'object')
      .map((item) => ({
        childId: typeof item.childId === 'string' ? item.childId : '',
        stopReason: typeof item.stopReason === 'string' ? item.stopReason : '',
        at: Number.isFinite(item.at) ? item.at : 0,
        attempts: Number.isFinite(item.attempts) && item.attempts >= 0 ? Math.floor(item.attempts) : 0,
        // 旧版写的是 'pending'：语义与新 'sent' 相同（发了、等凭据）。
        state: item.state === 'pending' ? 'sent' : (typeof item.state === 'string' ? item.state : 'receivable'),
        lastAttemptAt: Number.isFinite(item.lastAttemptAt) ? item.lastAttemptAt : 0,
        gaveUpAt: Number.isFinite(item.gaveUpAt) ? item.gaveUpAt : 0,
        sentAboveSeq: Number.isFinite(item.sentAboveSeq) ? item.sentAboveSeq : undefined,
        sentMessageId: typeof item.sentMessageId === 'string' && item.sentMessageId !== ''
          ? item.sentMessageId
          : undefined,
        // 「`[SETTLE-STUCK]` 已经报过这个工人」的标记，随条目落盘 ⇒ 跨 tick、跨重启都只报一次。
        stuckNotified: item.stuckNotified === true,
      }))
      .filter((item) => item.childId !== '')
  } catch (error) {
    // 批次 1（改动 23 / B）：台账读不到 ⇒ 空集是安全方向（不误认账），但必须可见，
    // 否则「一直不补发」在现场看起来与「没欠账」完全一样。
    runtimeWarn('reading the settlement ledger of parent=' + parentId + ' failed; treated as no records: ' + messageOf(error))
    return []
  }
}

/**
 * 写一个父会话的台账（原子替换：同目录临时文件 + rename，避免读到半截 JSON）。
 *
 * 空数组 = 删掉这个文件（没有待补项就不该留空壳，否则惰性清理要为空壳白跑一遍）。
 *
 * @returns `'ok'` / `'denied'`（沙箱挡住 `~/.dsh`）/ `'fail'`。调用方一律不阻断主流程。
 */
function writeSettleRecords(parentId, items) {
  const record = settleRecordPath(parentId)
  if (record === undefined) return 'fail'
  if (items.length === 0) {
    try {
      fs.unlinkSync(record.file)
    } catch {
      // 本来就不存在 / 删不掉都无害：下次写入会覆盖。
    }
    return 'ok'
  }
  const tmp = `${record.file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    fs.mkdirSync(record.dir, { recursive: true })
    const body = JSON.stringify({ parentId, items })
    fs.writeFileSync(tmp, body, 'utf8')
    fs.renameSync(tmp, record.file)
    return 'ok'
  } catch (error) {
    try {
      fs.unlinkSync(tmp)
    } catch {
      // 临时文件清不掉不影响主流程。
    }
    const code = error instanceof Error ? error.code : undefined
    return code === 'EPERM' || code === 'EACCES' || code === 'EROFS' ? 'denied' : 'fail'
  }
}

/**
 * 清理台账：**先剔除 `gave-up` 条目**，再删超 TTL 的整文件，文件数超上限时按 `at` 最旧淘汰。
 *
 * ── 为什么 `gave-up` 直接剔除（不等 24 h TTL）──────────────────────────────
 *
 * `gave-up` 的含义是「父会话已经不存在 / 唤不醒，补发**没有接收方**了」。这种条目
 * 不是欠条，是**已经无法履行**的记录：留着不会让任何人收到通知，只会让台账一直占位，
 * 让下一次巡检继续把它读回内存、再判一遍「还是没法发」。
 * 保留它当「便于排查」也没有意义 —— 原委已经落在会话日志里（三处 `warn` 都带
 * `[SETTLE-MISSED] child=… parent=… 标记 gave-up`），台账不是排查的入口。
 *
 * 对比 `receivable`：那是**真欠条**（父还活着、只是还没收到），必须留着重试，**不动**。
 *
 * 剔除后若整份 `items` 为空，`writeSettleRecords()` 的自有分支（`items.length === 0`
 * ⇒ `unlinkSync`）会把文件删掉 —— 这里不重复实现那份逻辑，调用它即可。
 *
 * 每 {@link SETTLE_SWEEP_EVERY} 次写跑一次，**并且在 `apply()` 之后立刻跑一次**
 * （{@link bootSweep}：惰性清理只在写入路径上，没有写入就永远不清）。任何失败只 warn。
 *
 * @returns `{ removed, dropped }`，读不到目录时 `undefined`。
 */
function sweepSettleRecords(warn) {
  const dir = settleDir()
  if (dir === undefined) return undefined
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return undefined // 目录还不存在：第一次使用，无需清理。
  }
  const now = Date.now()
  const kept = []
  let removed = 0
  let dropped = 0
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const file = path.join(dir, name)
    let newest = 0
    let ok = false
    let parsed
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      const items = Array.isArray(parsed?.items) ? parsed.items : []
      newest = items.reduce((max, item) => (
        Number.isFinite(item?.at) && item.at > max ? item.at : max
      ), 0)
      ok = items.length > 0
    } catch {
      ok = false // 坏记录一律按「过期」删掉。
    }
    if (!ok || now - newest > SETTLE_TTL_MS) {
      try {
        fs.unlinkSync(file)
        removed += 1
      } catch (error) {
        warn(`settle-sweep could not remove "${name}": ${messageOf(error)}`)
      }
      continue
    }
    // ── `gave-up` 剔除（本次新增的清理策略）──
    // 无接收方 ⇒ 不留。剔除后写回；写空时 `writeSettleRecords` 会删掉整个文件。
    const items = parsed.items
    const alive = items.filter((item) => item?.state !== 'gave-up')
    if (alive.length !== items.length) {
      const parentId = typeof parsed.parentId === 'string' ? parsed.parentId : ''
      dropped += items.length - alive.length
      if (parentId === '') {
        // 认不出父 ⇒ 不能安全重写（写错会把别人的账写成空）。退回按「坏记录」删。
        try {
          fs.unlinkSync(file)
          removed += 1
        } catch (error) {
          warn(`settle-sweep could not remove "${name}": ${messageOf(error)}`)
        }
        continue
      }
      const result = writeSettleRecords(parentId, alive)
      if (result !== 'ok') {
        warn(`settle-sweep could not drop gave-up items from "${name}" (${result}); keeping the file for the next sweep`)
        if (alive.length > 0) kept.push({ file, newest })
        continue
      }
      // 写回成功：`alive` 为空时文件已被删（不算 removed —— 那是 gave-up 剔除的结果）。
      if (alive.length > 0) kept.push({ file, newest })
      continue
    }
    kept.push({ file, newest })
  }
  if (kept.length > SETTLE_MAX_FILES) {
    kept.sort((a, b) => a.newest - b.newest)
    for (const entry of kept.slice(0, kept.length - SETTLE_MAX_FILES)) {
      try {
        fs.unlinkSync(entry.file)
        removed += 1
      } catch (error) {
        warn(`settle-sweep could not evict "${path.basename(entry.file)}": ${messageOf(error)}`)
      }
    }
  }
  return { removed, dropped }
}

/**
 * 记一条「应收」（宿主已结算，但父不一定收到）。
 *
 * 同时写进程内表与磁盘台账：内存表用于本进程立刻判差集，磁盘台账用于 B 部分
 * （重启后父的 fiber 早没了，只有磁盘记得这件事）。
 */
function recordReceivable(ctx, warn, parentId, childId, stopReason, at) {
  if (typeof parentId !== 'string' || parentId === '' || typeof childId !== 'string' || childId === '') return
  // 黑猪树守卫：非黑猪树的应收不记（内存表与磁盘 settle-ledger 都不写）。
  if (!isBlackpigTreeParent(ctx, parentId)) return
  let bag
  try {
    bag = state()
  } catch {
    return
  }
  const key = `${parentId}\n${childId}`
  if (bag.settleReceivable.size >= MAX_SETTLE_RECEIVABLE && !bag.settleReceivable.has(key)) {
    const oldest = bag.settleReceivable.keys().next()
    if (oldest.done !== true) bag.settleReceivable.delete(oldest.value)
  }
  const previous = bag.settleReceivable.get(key)
  bag.settleReceivable.set(key, {
    parentId,
    childId,
    stopReason,
    at,
    attempts: previous?.attempts ?? 0,
    state: previous?.state ?? 'receivable',
    lastAttemptAt: previous?.lastAttemptAt ?? 0,
  })
  // 已有记录（含上次进程补的）不再重写台账：防止「补过又记一遍」把已清空的账翻出来。
  if (previous !== undefined) return
  const existing = readSettleRecords(parentId).filter((item) => item.childId !== childId)
  existing.push({ childId, stopReason, at, attempts: 0, state: 'receivable' })
  const result = writeSettleRecords(parentId, existing)
  if (result === 'denied') {
    warn(
      `cannot persist the settlement ledger under "${settleDir()}": the sandbox denies the path. ` +
        'Part B (restart recovery) is degraded to in-process only for this session.',
    )
    return
  }
  if (result === 'fail') {
    warn('writing the settlement ledger failed; the in-process receivable is still tracked.')
    return
  }
  bag.settleWrites.count += 1
  if (bag.settleWrites.count % SETTLE_SWEEP_EVERY === 0) sweepSettleRecords(warn)
}

/**
 * 子会话收件箱里还有没有**没被领取**的消息（`inbox.nextStep + inbox.nextTurn`）。
 *
 * 为什么必须查：`turn/end` 以非 completed 结束时**并不必然**卡住宿主 —— 宿主只在
 * 收件箱非空时才 `wait`（`dsh-subagent/lib/index.js:2112-2117`），空的就照常结算、
 * 照常发 `subagent/end`。把「收件箱空」也记成应收，会给正常结算的工人留一条
 * 10 分钟后才响的 `[SETTLE-STUCK]` 假警报。
 *
 * 三态（与 `parentWakeability()` 同款口径）：
 *   `'pending'` —— 读到了，还有没被领取的消息（宿主 `wait` 的那条路）；
 *   `'empty'`   —— 读到了，收件箱空（宿主会正常结算，不用记账）；
 *   `'unknown'` —— 读不到（服务缺失 / agent 已不在注册表 / 形状不对）⇒ 调用方**记账**，
 *                  宁可多报也不漏报（漏报正是这次要修的缺陷）。
 *
 * @param ctx - 插件上下文。
 * @param childId - 子会话 id。
 * @returns `'pending' | 'empty' | 'unknown'`
 */
function inboxPendingOf(ctx, childId) {
  const resolved = agentById(ctx, childId)
  if (resolved.ok !== true) return 'unknown'
  const agent = resolved.agent
  if (agent === undefined || agent === null) return 'unknown'
  let inbox
  try {
    inbox = agent.inbox
  } catch {
    return 'unknown'
  }
  if (inbox === null || typeof inbox !== 'object') return 'unknown'
  let pending = 0
  for (const key of ['nextStep', 'nextTurn']) {
    const list = inbox[key]
    if (!Array.isArray(list)) return 'unknown'
    pending += list.length
  }
  return pending > 0 ? 'pending' : 'empty'
}

/**
 * 「应收」的第二个入口：子会话的 `turn/end` 以非 `completed` 结束（文件头 C 节）。
 *
 * 只做判定与记账，不碰投递 —— 投递仍由 tick 的 {@link reconcileParent} 统一负责
 * （谁死了、父能不能唤醒、有没有凭据，全在那一条路径上，不许在这里另开一份）。
 *
 * @param ctx - 插件上下文。
 * @param warn - 一次性的 warn。
 * @param session - `session/event` 的第一个参数（宿主 Session 对象，带 `header`）。
 * @param event - `session/event` 的第二个参数。
 * @param at - 记账时刻（`apply()` 里的 `clock()`；测试注入假时间）。
 */
function handleChildTurnEnd(ctx, warn, session, event, at) {
  if (event === null || typeof event !== 'object') return
  if (event.type !== 'turn/end') return
  const kind = typeof event?.data?.reason?.kind === 'string' ? event.data.reason.kind : ''
  if (kind === '' || kind === 'completed') return
  // 只认**子会话**：父会话自己的 turn/end 也走这条总线，`parentSession` 为空即排除。
  let header
  try {
    header = session?.header
  } catch {
    return
  }
  const parentId = typeof header?.parentSession === 'string' ? header.parentSession : ''
  if (parentId === '') return
  let childId
  try {
    childId = session?.id
  } catch {
    return
  }
  if (typeof childId !== 'string' || childId === '') return
  // 黑猪树守卫：非黑猪树的 child turn/end 不记问题、不记应收（不写台账）。
  if (!isBlackpigTreeParent(ctx, parentId)) return
  // 问题维度：`turn/end` 以非 completed 结束 ⇒ 该 worker 标 `failed` 并从 pending 移除。
  // 放在「收件箱」判断之前：宿主要不要重试是结算账的事，问题这边的失败已经是事实；
  // 失败/超时都只降级（不再拦 answered），但必须让协调者在提醒里看见。
  const failedSettlement = settleQuestionWorker(parentId, childId, QUESTION_WORKER_FAILED, { now: at, roundId: roundIdOfChild(childId) })
  if (failedSettlement.ok === true) pushPendingQuestionReminder(parentId, at, warn)
  // 宿主卡死的唯一前提：收件箱还有没被领取的消息（见 inboxPendingOf 注释）。
  if (inboxPendingOf(ctx, childId) === 'empty') return
  recordReceivable(ctx, warn, parentId, childId, kind, at)
  warn(
    `turn/end kind=${kind} on child=${childId} with unclaimed inbox messages: `
      + `recorded a receivable for parent=${parentId} (the host will keep waiting, so subagent/end may never fire)`,
  )
}

/**
 * 从会话事件里取最后一条 `assistant/message` 的全部 text 块（按原序拼接）。
 *
 * 与 `blackpig-roster.mjs` 的同名函数同形；那个函数没有导出，这里保留一份本地实现，
 * 避免为了一个旁路读把 roster 的导出面改大。
 *
 * @param events - `readSession()` 的事件数组。
 * @returns {{ text: string, found: boolean }}。
 */
function lastAssistantTextOf(events) {
  const list = Array.isArray(events) ? events : []
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const event = list[i]
    if (event?.type !== 'assistant/message') continue
    const content = event?.data?.message?.content
    const blocks = Array.isArray(content) ? content : []
    const texts = []
    for (const block of blocks) {
      if (block?.type === 'text' && typeof block.text === 'string') texts.push(block.text)
    }
    return { text: texts.join('\n'), found: true }
  }
  return { text: '', found: false }
}

/**
 * 旁路：子会话结算后，把它最后一条 assistant 产出记到 missions 台账的「报告已到」。
 *
 * **不 await、不抛**：调用方用 `void` 触发；任何失败只 warn。`aborted` / 报错 / 没回话
 * （最后一条 assistant 消息没有 text）都不写。读日志优先活 agent 的 `snapshotEvents()`，
 * 拿不到再冷读 `ctx.sessionQuery.readSession()`。
 *
 * @param ctx - 插件上下文。
 * @param warn - warn。
 * @param parentId - 父会话 id。
 * @param childId - 子会话 id。
 * @param stopReason - 宿主给的结算原因。
 * @param at - 报告到达时刻（ms）。
 * @returns `reported | failed | empty-report`（worker 结算状态）。
 *   只读失败（sessionQuery 异常）与「真无正文」分开：瞬时异常限次重试，仍失败则明确
 *   判 `failed`（可升级）并给出 read-failure 提示，**绝不**伪造 `empty-report`（终态）——
 *   否则一次读取抖动会把真报告永久判成空报告（2026-12-17 实测 R1）。
 */
const REPORT_READ_MAX_ATTEMPTS = 3
async function captureLastReport(ctx, warn, parentId, childId, stopReason, at, roundId) {
  if (typeof stopReason === 'string' && /abort|error|fail/i.test(stopReason)) return QUESTION_WORKER_FAILED
  let events
  const live = agentById(ctx, childId)
  if (live.ok) {
    try {
      events = live.agent?.session?.snapshotEvents?.()
    } catch {
      events = undefined
    }
  }
  let readFailure = null
  if (!Array.isArray(events)) {
    const query = serviceNoInject(ctx, 'sessionQuery')
    for (let attempt = 1; attempt <= REPORT_READ_MAX_ATTEMPTS; attempt += 1) {
      try {
        const read = await query?.readSession?.(childId)
        if (read !== null && read !== undefined && typeof read === 'object') events = read.events
        readFailure = null
        break
      } catch (error) {
        readFailure = error
        if (attempt < REPORT_READ_MAX_ATTEMPTS) {
          warn(`reading the last report of child=${String(childId).slice(0, 8)} failed (attempt ${attempt}/${REPORT_READ_MAX_ATTEMPTS}); retrying: ${messageOf(error)}`)
          await new Promise((resolve) => setTimeout(resolve, 25 * attempt))
        }
      }
    }
  }
  if (readFailure !== null) {
    // 持续读取失败：显式提示，判 failed（非终态、可被迟到真报告升级），不是 empty-report。
    warn(`capturing the last report of child=${String(childId).slice(0, 8)} failed after ${REPORT_READ_MAX_ATTEMPTS} attempts (READ FAILURE, NOT AN EMPTY REPORT): ${messageOf(readFailure)}`)
    // R1（agent-17）：读取本身失败既不是 worker 失败（会误导改派重跑）也不是
    // empty-report（终态、会掩盖真报告）。单独 read-error，可被迟到真报告升级。
    return QUESTION_WORKER_READ_ERROR
  }
  const last = lastAssistantTextOf(events)
  if (!last.found || last.text.trim() === '') return QUESTION_WORKER_EMPTY_REPORT
  const bytes = Buffer.byteLength(last.text, 'utf8')
  if (bytes <= 0) return QUESTION_WORKER_EMPTY_REPORT
  // 事后格式标注（不拦截、不改写）：记录这一轮最后报告的格式/证据状态，供静态行展示；
  // report_limit 超限只记账并标 over-limit，不再在报告投递后返工/发消息（1.2.29）。
  try {
    const limitVerdict = evaluateReportLimit({ childId, roundId, text: last.text })
    if (limitVerdict.status === 'over-limit') {
      noteReportFormat({
        childId, roundId, text: last.text, at,
        annotation: `report format: over-limit (lines ${limitVerdict.counts.lines}>${limitVerdict.limit.max_lines} / chars ${limitVerdict.counts.chars}>${limitVerdict.limit.max_chars})${String(limitVerdict.reason ?? '') === '' ? '' : ' — ' + limitVerdict.reason}`,
      })
    } else {
      noteReportFormat({ childId, roundId, text: last.text, at })
    }
  } catch { /* 旁路标注，失败不影响结算 */ }
  markReported({ callerSessionId: parentId, childId, at, bytes, roundId, warn })
  return QUESTION_WORKER_REPORTED
}

/**
 * 把 task-list 当前的待齐状态推给 ctx-reminder 快照（5 分钟同状态去重在那里做）。
 *
 * 失败安全：提醒只是辅助信息，任何异常只 warn，绝不影响结算 / 超时处理本身。
 *
 * @param sessionId - 协调者会话 id。
 * @param at - 时刻（ms）。
 * @param warn - warn 记录器。
 */
function pushPendingQuestionReminder(sessionId, at, warn) {
  // 实现已收进 task-list（`refreshPendingReminder`）：超时扫描的定时器与结算路径共用
  // 同一个重算入口 —— 同一状态 5 分钟的文案去重、失败只 warn 的口径不变。
  refreshPendingReminder(sessionId, at, warn)
}

/**
 * `subagent/end` 的问答结算：先判报告形态，再把结果写进该 child 所属问题。
 *
 * 顺序是判据：**报告文本决定状态**（`reported` / `empty-report` / `failed`），
 * 然后才结算；结算成功才推送待齐提醒（全部回来时 text 为 ''，快照随即撤下）。
 *
 * @param ctx - 插件上下文。
 * @param warn - warn。
 * @param parentId - 父会话 id（协调者）。
 * @param childId - 子会话 id。
 * @param stopReason - 宿主给的结算原因。
 * @param at - 结算时刻（ms）。
 */
async function settleQuestionFromReport(ctx, warn, parentId, childId, stopReason, at, roundId) {
  let status = QUESTION_WORKER_EMPTY_REPORT
  try {
    status = await captureLastReport(ctx, warn, parentId, childId, stopReason, at, roundId)
  } catch (error) {
    warn(`classifying the report of child=${String(childId).slice(0, 8)} failed: ${messageOf(error)}`)
  }
  const settled = settleQuestionWorker(parentId, childId, status, { now: at, roundId })
  if (settled.ok === true) pushPendingQuestionReminder(parentId, at, warn)
}

/**
 * 读父会话「已经收到了什么」。
 *
 * 两类事实，一次扫完：
 *   ① **宿主自己的结算**：`user/message.source.kind === 'subagent-settled'`
 *      且 `source.senderSessionId` 是子会话 id（判据逐字取自
 *      `dsh-subagent/src/continuation-messages.ts:169-173`）⇒ 这条账根本不用补。
 *   ② **本模块补发的那条**：`source.kind` 是 `'blackpig-watchdog'`（`noticeMessage()` 手搓的
 *      形状），仍靠正文标记认 —— `[SETTLE-MISSED] 工人 <前8位>`。**这是回执**：
 *      有了它才算「followup 真的进了父日志」，而不是「followup 没抛异常」。
 *
 * 读 `agent.session.snapshotEvents()`（活对象的完整日志）；拿不到就退回
 * `ctx.sessionQuery.readSession()`（B 部分：父刚 resume 时也只能这样拿到历史）。
 *
 * @returns `{ settled: Set<childId>, receipts: Set<string> }`（receipts 是正文文本集合）。
 */
// 批次 1（改动 17）：`ctx.sessionQuery.readSession()` 在宿主里是 **async**（下面 `:1348` 原来没 await，
// 拿到的是 Promise），所以这个函数必须是 async，上游五个函数一起改。
async function parentFactsOf(ctx, agent, parentId) {
  const settled = new Set()
  const receipts = new Set()
  // 每条凭据带上它的事件 `seq`。**这是为了不依赖 tick 边界的核心**：
  // 发送时记下父会话当时的 seq 上界，下一轮只认 `seq > 上界` 的那些事件，
  // 于是「这一轮 followup 与读父日志谁先谁后」不再影响结果（见 settleSeqOf）。
  const receiptSeqs = new Map()
  // **按消息 id 记录凭据**（`id → seq`）。为什么不用正文当键：通知正文是**固定格式**
  // 的（同一个工人、同一个 pct ⇒ 逐字相同），用正文当键会把两次不同的投递合成一条，
  // 序号也必然取错，于是「已送达」判不准、还会重复发。消息 id 是每次投递唯一的。
  const receiptIds = new Map()
  const harvest = (events) => {
    if (!Array.isArray(events)) return
    let maxSeq = -1
    for (const event of events) {
      try {
        const seq = Number.isFinite(event?.seq) ? event.seq : undefined
        if (seq !== undefined && seq > maxSeq) maxSeq = seq
        // **两种落地形态都算「进了父日志」**（实测踩到）：
        //   ① `user/message` —— `followup()` 在父回合中被消费后提交的事件；
        //   ② `agent/inbox/spliced` —— `followup()` 先落进父会话的 inbox
        //      （`data.inserted[]`），**要等父的下一个回合才变成 `user/message`**。
        // 只认 ① 会让「父刚被 resume、还没开新回合」的场景永远拿不到凭据：
        // 消息明明已经在父日志里，却判 credited=0、每过窗口再发一条（A2 卡在这里）。
        if (event?.type === 'agent/inbox/spliced') {
          const inserted = event?.data?.inserted
          if (Array.isArray(inserted)) {
            for (const item of inserted) {
              const parts = item?.content
              if (!Array.isArray(parts)) continue
              const hasMarker = parts.some((block) => (
                block?.type === 'text' && typeof block.text === 'string' &&
                (block.text.includes(SETTLE_NOTICE_MARKER) || block.text.includes(CTX_NOTICE_MARKER))
              ))
              if (hasMarker) {
                for (const block of parts) {
                  if (block?.type !== 'text' || typeof block.text !== 'string') continue
                  if (block.text.includes(SETTLE_NOTICE_MARKER) || block.text.includes(CTX_NOTICE_MARKER)) {
                    receipts.add(block.text)
                    if (seq !== undefined && !receiptSeqs.has(block.text)) receiptSeqs.set(block.text, seq)
                  }
                }
                const id = typeof item?.id === 'string' ? item.id : undefined
                if (id !== undefined && seq !== undefined && !receiptIds.has(id)) receiptIds.set(id, seq)
              }
              // 宿主自己的结算通知也是从 inbox 进来的，别漏掉它。
              const kind = item?.source?.kind
              if (kind === SETTLED_KIND) {
                const sender = item?.source?.senderSessionId
                if (typeof sender === 'string' && sender !== '') settled.add(sender)
              }
            }
          }
          continue
        }
        if (event?.type !== 'user/message') continue
        const data = event?.data
        const source = data?.source
        if (source?.kind === SETTLED_KIND) {
          const sender = source?.senderSessionId
          if (typeof sender === 'string' && sender !== '') settled.add(sender)
        }
        // 收集正文：本模块补发的两类通知都是 content: [{ type:'text', text }]。
        // **两个标记都要收**：只收 `[SETTLE-MISSED]` 会让 `[CTX-HIGH]` 的回执永远
        // 认不出来，于是上下文提醒每过窗口就重发一次（实测踩到）。
        const content = data?.content
        if (Array.isArray(content)) {
          let hasMarker = false
          for (const block of content) {
            if (block?.type !== 'text' || typeof block.text !== 'string') continue
            if (block.text.includes(SETTLE_NOTICE_MARKER) || block.text.includes(CTX_NOTICE_MARKER)) {
              hasMarker = true
              receipts.add(block.text)
              if (seq !== undefined && !receiptSeqs.has(block.text)) receiptSeqs.set(block.text, seq)
            }
          }
          if (hasMarker) {
            const id = typeof data?.id === 'string' ? data.id : undefined
            if (id !== undefined && seq !== undefined && !receiptIds.has(id)) receiptIds.set(id, seq)
          }
        }
      } catch (error) {
        // 单条事件形状不对只跳过它。
        // 批次 1（改动 23 / B）：但「形状不对」与「不是凭据」不同，跳过的事件会让认账宁可不认。
        runtimeWarn('one event of parent=' + parentId + ' could not be harvested: ' + messageOf(error))
      }
    }
    return maxSeq
  }
  try {
    const events = agent?.session?.snapshotEvents?.()
    if (Array.isArray(events)) {
      const maxSeq = harvest(events)
      // `upperSeq` = 父日志当前的事件 seq 上界（`-1` = 空日志）。
      // 调用方在**发送之后**立刻取一次，作为旧台账（无 id）的兜底判据。
      return { settled, receipts, receiptSeqs, receiptIds, upperSeq: maxSeq, source: 'live' }
    }
  } catch {
    // 活对象读不到就走冷读。
  }
  try {
    // 批次 1（改动 17）：必须 `await`。原来没 await，`read` 是个 Promise，下面的「不是 thenable」
    // 判断恰恰把**成功返回的冷读**当成「拿不到」丢掉 ⇒ 冷读路径从未真正生效。
    const read = await ctx.sessionQuery?.readSession?.(parentId)
    // 正确写法：拿到一个非空对象就读 `events`；不再反过来要求「不是 thenable」。
    if (read !== null && read !== undefined && typeof read === 'object') {
      const maxSeq = harvest(read.events)
      return { settled, receipts, receiptSeqs, receiptIds, upperSeq: maxSeq, source: 'cold' }
    }
  } catch {
    // 冷读也失败 ⇒ 空集 ⇒ 这一轮不认账（安全方向：不误标已送达）。
  }
  return { settled, receipts, receiptSeqs, receiptIds, upperSeq: undefined, source: 'none' }
}

/**
 * 父会话当前的事件 seq 上界（**发送前**取的那一个）。
 *
 * 为什么单独一个函数：它必须在 `followup()` **之前**调用，才能把「这条消息
 * 一定落在 seq 大于它的位置」钉死。取不到返回 `undefined`，调用方据此退回
 * 时间窗判据（宁可不认账，也不要误认账）。
 *
 * @returns 当前最大 `seq`；`-1` = 日志为空；`undefined` = 读不到。
 */
function parentSeqUpperBound(agent) {
  try {
    const events = agent?.session?.snapshotEvents?.()
    if (!Array.isArray(events)) return undefined
    let maxSeq = -1
    for (const event of events) {
      const seq = Number.isFinite(event?.seq) ? event.seq : undefined
      if (seq !== undefined && seq > maxSeq) maxSeq = seq
    }
    return maxSeq
  } catch {
    return undefined
  }
}

/**
 * 一条凭据是否算「本次投递的证据」。
 *
 * 判据两层，**都不依赖 tick 时序**：
 *   ① 文本宽松匹配（{@link isReceiptOf}）—— 唯一性由 childId 前 8 位保证；
 *   ② 若记了 `sentAboveSeq`（发送前的父日志 seq 上界），则要求这条凭据的
 *      `seq > sentAboveSeq` —— 它必然是**这次**投递写进去的，而不是上一轮
 *      已经认过账的那条。
 *
 * 第 ② 层是本次修复的核心。旧实现只看「父日志里有没有这条正文」：删了账
 * （父日志里那条是上一轮留下的）或没删（本轮刚写进去）都得靠「下一轮 tick
 * 读不读得到」这种时序巧合，实测就是 `credited=0`。有了 seq 上界，
 * **同一 tick 内发送后立刻读**也能凭空分辨新旧。
 *
 * 取不到 seq（老宿主 / 冷读）时退回只做文本匹配 —— 与旧行为一致，不会更糟。
 *
 * @returns `true` = 这条凭据证明本次投递已落地。
 */
/**
 * 一条凭据是否算「本次投递的证据」。
 *
 * **判据的主键是消息 id，不是正文、也不是时序。**
 *
 * 为什么：通知正文是**固定格式**（同一工人同一个 pct ⇒ 逐字相同），而父日志里
 * 同一个工人可能已经有上一条（甚至上几条）同文的通知。按正文匹配分不清「这条
 * 是我这次发的」还是「这条是上次留下的」，只能退回去猜 tick 先后、比 seq 上界 ——
 * 那正是本 bug 的来源（A4 实测因此重发两次、A2 在重启后判成未送达）。
 *
 * `noticeMessage()` 每次投递都会生成一个新的 `id`（宿主的 `createUserMessage()`
 * 同样如此），发送时把它记进 `sentMessageId`；下一轮只要在父日志（`user/message`
 * 或 `agent/inbox/spliced` 的 `inserted[]`）里找到**同 id** 的那条，就是铁证。
 * 这条判据不依赖任何时间窗口、tick 边界或事件顺序。
 *
 * 兼容与兜底：
 *   · 没有 `sentMessageId`（旧台账记录）⇒ 退回「正文宽松匹配 + seq 越过上界」，
 *     与上一版行为一致；
 *   · 有 id 但宿主改写了 id（理论可能）⇒ 同样退回上面那条兜底，不会误认。
 *
 * @returns `true` = 这条凭据证明本次投递已落地。
 */
function receiptProvesDelivery(facts, marker, childId, sentMessageId, sentAboveSeq) {
  // ① 首选：按消息 id 精确命中。
  if (typeof sentMessageId === 'string' && sentMessageId !== '') {
    if (facts.receiptIds?.has(sentMessageId)) return true
    // 有 id 但还没出现 ⇒ 就是没到，不退回正文匹配（否则会被旧同文通知骗成已送达）。
    return false
  }
  // ② 兜底（旧台账没记 id）：正文宽松匹配 + seq 越过发送上界。
  for (const text of facts.receipts) {
    if (!isReceiptOf(text, marker, childId)) continue
    if (!Number.isFinite(sentAboveSeq)) return true
    const seq = facts.receiptSeqs?.get(text)
    if (!Number.isFinite(seq)) continue
    if (seq > sentAboveSeq) return true
  }
  return false
}

/** child 是否已经不在 `agents` 注册表里（= 确认已死，可以补发）。 */
function isGone(ctx, childId) {
  const resolved = agentById(ctx, childId)
  // 服务不可用时不判死：宁可这一轮不补，也不要凭「查不到」就发一条可能与真相冲突的通知。
  if (resolved.ok !== true) return false
  return resolved.agent === undefined || resolved.agent === null
}

// ── [SETTLE-STUCK]：应收卡住的报警 ──────────────────────────────────────────

/**
 * `[SETTLE-STUCK]` 的正文（≤ {@link SETTLE_STUCK_MAX_CHARS}）。
 *
 * 逐字模板（任务要求的固定文案）：
 * `[SETTLE-STUCK] 工人 <id8> 已结束 10 分钟仍未送达结算通知（stopReason=<x>，已重试 <n> 次）。可选：忽略 / 检查父会话是否可唤醒。`
 *
 * 只给 childId 前 8 位（与 `[SETTLE-MISSED]` 同一口径：补发/报警都是「告诉你少了什么」）。
 * 分钟数是 {@link SETTLE_STUCK_MS} 的实际值（不写死「10」以外的东西）；阈值改了这里
 * 跟着动，不会出现「文案说 10 分钟、判据是别的数」。
 *
 * `stopReason` 过长时截到 32 字符 —— 上限 200 是硬约束（它是 user 角色消息，占父会话
 * 上下文），截的是最不唯一的那个字段，id8 与重试次数永远保留。
 *
 * @param childId - 子会话 id。
 * @param stopReason - 宿主给的终态原因。
 * @param attempts - 已重试次数。
 * @returns 一条不超过上限的正文。
 */
function settleStuckText(childId, stopReason, attempts) {
  const short = noticeLabelOf(childId)
  const minutes = Math.round(SETTLE_STUCK_MS / 60000)
  const reason = stopReason === '' ? 'unknown' : stopReason
  const full =
    `${SETTLE_STUCK_MARKER} worker ${short} finished ${minutes}m ago without a settlement notice ` +
    `(stopReason=${reason}, retries=${attempts}). Ignore / check whether the parent can be woken.`
  if (full.length <= SETTLE_STUCK_MAX_CHARS) return full
  const shortReason = reason.length > 32 ? `${reason.slice(0, 32)}…` : reason
  const tight =
    `${SETTLE_STUCK_MARKER} worker ${short} finished ${minutes}m ago without a settlement notice ` +
    `(stopReason=${shortReason}, retries=${attempts}). Ignore / check whether the parent can be woken.`
  return tight.length <= SETTLE_STUCK_MAX_CHARS ? tight : tight.slice(0, SETTLE_STUCK_MAX_CHARS)
}

/**
 * 给协调者发一条 `[SETTLE-STUCK]`。
 *
 * **每条只报一次**由调用方负责（`stuckNotified` 落在台账条目上）。这里只回答
 * 「有没有送进去」：`followup` 抛错 / 父没有 `followup` ⇒ `false`，调用方**不写标记**，
 * 下一次 tick 再试（报警没送到不算报过）。
 *
 * **发送成功也不清账**：沿用现有「延迟核对」语义 —— 下一轮 tick 读到父日志里有这条
 * 文本才算送达，届时由正常的认账路径清账。报警只是「告诉你一声」，不是补发。
 *
 * @returns `true` = `followup` 没抛（**不等于**父已收到）。
 */
function sendStuckNotice(warn, parent, parentId, childId, stopReason, attempts) {
  if (parent === undefined || parent === null) return false
  if (typeof parent.followup !== 'function') return false
  const text = settleStuckText(childId, stopReason, attempts)
  try {
    parent.followup(noticeMessage(text))
    return true
  } catch (error) {
    warn(`${SETTLE_STUCK_MARKER} child=${childId} parent=${parentId} — 报警被父会话拒绝，下一轮再试: ${messageOf(error)}`)
    return false
  }
}

/**
 * 补发通知正文。
 *
 * 四要素（缺一不可）：`[SETTLE-MISSED]` 标记、childId 前 8 位、stopReason、
 * 「该工人已结束但结算通知缺失」这句结论 + 三个可执行选项。
 *
 * 按要求**只给前 8 位**（完整 id 由父从自己的 `subagent/end` 记录或工人名册里找回，
 * 补发是「告诉你少了什么」，不是替代结算正文）。长度封顶
 * {@link SETTLE_NOTICE_MAX_CHARS}：先砍选项里的说明，绝不砍 id 与 stopReason。
 *
 * @param childId - 子会话 id。
 * @param stopReason - 宿主给的终态原因。
 * @returns 一条不超过上限的正文；格式固定，不含随机内容。
 */
function settleNoticeText(childId, stopReason) {
  const short = noticeLabelOf(childId)
  const reason = stopReason === '' ? 'unknown' : stopReason
  const full =
    `${SETTLE_NOTICE_MARKER} worker ${short} finished (stopReason=${reason}) but the settlement notice is missing. ` +
    'Re-dispatch / follow up with blackpig_send_to_subagent / give up.'
  if (full.length <= SETTLE_NOTICE_MAX_CHARS) return full
  return `${SETTLE_NOTICE_MARKER} worker ${short} finished (${reason}); settlement notice missing. Re-dispatch / follow up / give up.`
}

/** 文案的最短版本（仍保四要素），供极长 stopReason 兜底。 */
function settleNoticeTextShort(childId, stopReason) {
  const short = noticeLabelOf(childId)
  const reason = stopReason.slice(0, 24) === '' ? 'unknown' : stopReason.slice(0, 24)
  return `${SETTLE_NOTICE_MARKER} worker ${short} finished (${reason}); settlement notice missing. Re-dispatch / follow up / give up.`
}

/** 取一条能在上限内的补发正文。 */
function settleBody(childId, stopReason) {
  const body = settleNoticeText(childId, stopReason)
  if (body.length <= SETTLE_NOTICE_MAX_CHARS) return body
  const short = settleNoticeTextShort(childId, stopReason)
  return short.length <= SETTLE_NOTICE_MAX_CHARS ? short : short.slice(0, SETTLE_NOTICE_MAX_CHARS)
}

/**
 * 父是否**可唤醒**（投递前的前置条件）。
 *
 * 为什么必须查：`followup` 在父 fiber 非 ACTIVE 时会**静默丢弃**（这正是宿主
 * `manager.ts:1124-1125` 那个坑）。我们若「不抛就当成功」，就是把同一个 bug 原样
 * 复制进补发机制 —— 假送达 + 永不重试，比不补还糟（父以为补过了）。
 *
 * 三态：
 *   `'ready'`     注册表里有这个 agent，且 `fiber.state` 不是 UNLOADING/DISPOSED
 *                 ⇒ 可以投递（`followup` 会排队并唤醒 driver）；
 *   `'unreachable'` 注册表里没有 / 服务缺失 / fiber 已 UNLOADING·DISPOSED
 *                 ⇒ 本轮不投递，保留台账等下一轮（**不算失败，也不算已发**）；
 *   `'nowhere'`   父会话连 id 都没有 / 服务永久不可用 ⇒ 放弃（记 `gave-up`）。
 *
 * `fiber.state` 的取值来自 `cordis/src/fiber.ts:147-154`：
 * PENDING=0 / LOADING=1 / ACTIVE=2 / FAILED=3 / DISPOSED=4 / UNLOADING=5。
 *
 * @returns `{ verdict, agent, why }`。
 */
function parentWakeability(ctx, parentId) {
  if (typeof parentId !== 'string' || parentId === '') {
    return { verdict: 'nowhere', agent: undefined, why: 'the parent session id is empty' }
  }
  const resolved = agentById(ctx, parentId)
  if (resolved.ok !== true) {
    // 服务缺失是**部署事实**，不会因为再等 30 秒而改变 ⇒ 放弃并留痕（下次进程再说）。
    return { verdict: 'nowhere', agent: undefined, why: resolved.why }
  }
  const agent = resolved.agent
  if (agent === undefined || agent === null) {
    return { verdict: 'unreachable', agent: undefined, why: 'agents.get(parentId) returned undefined' }
  }
  if (typeof agent.followup !== 'function') {
    return { verdict: 'nowhere', agent: undefined, why: 'the parent agent exposes no followup()' }
  }
  let state
  try {
    state = agent?.ctx?.fiber?.state
  } catch {
    state = undefined
  }
  // 4=DISPOSED、5=UNLOADING：这两个状态下投递必被丢弃。
  if (state === 4 || state === 5) {
    return { verdict: 'unreachable', agent, why: `the parent fiber is ${state === 4 ? 'DISPOSED' : 'UNLOADING'}` }
  }
  return { verdict: 'ready', agent, why: '' }
}

/**
 * 对账 + 补发（A 与 B 共用这一条路径）。
 *
 * 每一步都遵守「**没有凭据就不认账**」：
 *   · 父日志已有该 child 的 `subagent-settled` ⇒ 这条账不用补，清掉；
 *   · 父日志已有我们补发的那条正文（`[SETTLE-MISSED] 工人 <前8位>`）⇒ **确证送达**，
 *     这时才写 `settleSent`、才清账；
 *   · 上一轮发过但父日志里还没有凭据（`state === 'sent'`）⇒ 不重发，等窗口；
 *     窗口过了仍无凭据 ⇒ 视为未送达，回到可重试状态；
 *   · 从未发过且父可唤醒且 child 已死 ⇒ 发送前取 seq 上界，发一条，
 *     记 `attempts += 1` / `state='sent'` / `sentAboveSeq`；
 *   · 父不可唤醒 ⇒ **不发、不认账、不清账**，等下一轮；
 *   · `attempts` 到 {@link SETTLE_MAX_ATTEMPTS} 仍无凭据 ⇒ `gave-up` + warn，停止重试。
 *
 * @param parentId - 父会话 id。
 * @param agent - 父 agent（活对象）；取不到时用 `agents.get` 再取一次。
 */
async function reconcileParent(ctx, warn, parentId, agent, now) {
  // 黑猪树守卫：父存活且不是黑猪树 ⇒ 不读账、不补发、不写台账。
  // 父 agent 缺失（重启后尚未 resume）不拦：B 部分重启恢复行为保持不变，且非黑猪树
  // 不会再产生新台账（recordReceivable 已过滤）。
  if (agent !== undefined && agent !== null && !isBlackpigTreeAgent(ctx, agent)) return
  let bag
  try {
    bag = state()
  } catch {
    return
  }
  // ── 收集这一轮要看的「应收」：内存表 + 磁盘台账（B 部分的核心）──
  const candidates = new Map()
  for (const [key, item] of bag.settleReceivable) {
    if (item.parentId === parentId) candidates.set(item.childId, item)
  }
  for (const item of readSettleRecords(parentId)) {
    if (now - item.at > SETTLE_TTL_MS) continue // 超期的不再补。
    if (!candidates.has(item.childId)) candidates.set(item.childId, { parentId, ...item })
  }
  if (candidates.size === 0) return

  const facts = await parentFactsOf(ctx, agent, parentId)   // 批次 1（改动 17）：冷读已变异步
  const wake = parentWakeability(ctx, parentId)

  const remaining = []
  let deliveredNow = 0
  let gaveUpNow = 0

  for (const [childId, item] of candidates) {
    const key = `${parentId}\n${childId}`

    // ① 宿主自己送达了 ⇒ 不需要补。
    if (facts.settled.has(childId)) {
      bag.settleReceivable.delete(key)
      bag.settleSent.delete(key)
      continue
    }

    // ② 我们自己补的那条已在父日志里（且落在本次投递的 seq 上界之后）⇒ 确证送达。
    //    **只有这里才写 settleSent。** 判据不依赖 tick 时序：见 receiptProvesDelivery。
    const proven = receiptProvesDelivery(facts, SETTLE_NOTICE_MARKER, childId, item.sentMessageId, item.sentAboveSeq)
    if (proven) {
      bag.settleSent.add(key)
      bag.settleReceivable.delete(key)
      continue
    }

    // ③ 上一轮发过、凭据还没出现：窗口内等，窗口外回到可重试。
    const attempts = Number.isFinite(item.attempts) ? item.attempts : 0

    // ②-b `[SETTLE-STUCK]`：**真欠条卡住太久** ⇒ 给协调者报警一次。
    //
    // 判据：`state === 'receivable'`（还没送达、也不是已放弃）且 `now - item.at` 超过
    // {@link SETTLE_STUCK_MS}（10 分钟）。放在 ② 之后：已经被证明送达的（或宿主自己
    // 结算了的）条目在 ① ② 就清掉了，不会误报。
    //
    // 只报一次：标记 `stuckNotified` 随条目落盘（`remaining` 展开时带上），跨 tick、
    // 跨重启都不会重复。**发送失败不写标记** —— 没送到不算报过，下一轮再试。
    // **发送成功也不清账**：沿用「延迟核对」语义，下一轮读到父日志有这条文本才认。
    if (
      item.state === 'receivable' &&
      item.stuckNotified !== true &&
      Number.isFinite(item.at) &&
      item.at > 0 &&
      now - item.at > SETTLE_STUCK_MS
    ) {
      const resolvedParent = agentById(ctx, parentId)
      const stuckParent = resolvedParent.ok === true ? resolvedParent.agent : undefined
      if (sendStuckNotice(warn, stuckParent, parentId, childId, item.stopReason, attempts)) {
        item.stuckNotified = true
        const memoryStuck = bag.settleReceivable.get(key)
        if (memoryStuck !== undefined) memoryStuck.stuckNotified = true
        warn(
          `${SETTLE_STUCK_MARKER} child=${childId} parent=${parentId} — receivable 已挂 ${Math.round((now - item.at) / 60000)} 分钟` +
            `（重试 ${attempts} 次），已报警一次（不再重复）`,
        )
      }
    }

    if (item.state === 'sent' || item.state === 'pending') {
      const waited = now - (item.lastAttemptAt || 0)
      if (waited < SETTLE_VERIFY_WINDOW_MS) {
        remaining.push({ ...item })
        continue
      }
      // 窗口过了仍无凭据 ⇒ 未送达。次数用完就放弃，否则回到可重试。
      if (attempts >= SETTLE_MAX_ATTEMPTS) {
        gaveUpNow += 1
        warn(
          `${SETTLE_NOTICE_MARKER} child=${childId} parent=${parentId} — ${attempts} 次投递均无父日志凭据，` +
            '标记 gave-up 并停止重试（台账保留，便于排查；不再每 tick 重试）',
        )
        remaining.push({ ...item, state: 'gave-up', gaveUpAt: now })
        continue
      }
      remaining.push({ ...item, state: 'receivable' })
      continue
    }
    if (item.state === 'gave-up') {
      remaining.push({ ...item })
      continue
    }

    // ④ 该补但还没补：先看父能不能唤醒。
    if (wake.verdict !== 'ready') {
      // 不投递、**不认账**、保留台账。下一轮再来（父可能 resume 回来）。
      // 但「一直唤不醒」也算尝试：每满 SETTLE_RETRY_MIN_MS 记一次，到上限就放弃并留痕，
      // 否则会变成每 30 秒一条 warn 的无底洞。
      const lastAt = item.lastAttemptAt || 0
      if (now - lastAt < SETTLE_RETRY_MIN_MS) {
        remaining.push({ ...item })
        continue
      }
      const nextAttempts = attempts + 1
      if (nextAttempts > SETTLE_MAX_ATTEMPTS) {
        gaveUpNow += 1
        warn(
          `${SETTLE_NOTICE_MARKER} child=${childId} parent=${parentId} — 父会话一直不可唤醒（${wake.why}），` +
            `已试 ${attempts} 次，标记 gave-up 并停止重试（台账保留，便于排查）`,
        )
        remaining.push({ ...item, state: 'gave-up', gaveUpAt: now, lastAttemptAt: now })
        continue
      }
      if (attempts === 0) {
        warn(
          `${SETTLE_NOTICE_MARKER} child=${childId} parent=${parentId} — 父会话暂不可唤醒（${wake.why}），` +
            '本轮不投递、不认账，保留台账下一轮重试',
        )
      }
      remaining.push({ ...item, attempts: nextAttempts, lastAttemptAt: now, state: 'receivable' })
      const memoryUnreachable = bag.settleReceivable.get(key)
      if (memoryUnreachable !== undefined) {
        memoryUnreachable.attempts = nextAttempts
        memoryUnreachable.lastAttemptAt = now
        memoryUnreachable.state = 'receivable'
      }
      continue
    }

    // ⑤ 工人还在注册表里 ⇒ 可能只是还没结算完，这一轮不动（也不算尝试）。
    if (!isGone(ctx, childId)) {
      remaining.push({ ...item })
      continue
    }

    // ⑥ 确证「已死 + 父没收到 + 父可唤醒」⇒ 投递。**记下这次投递的消息 id**，
    //    再记 `state='sent'`：下一轮只要父日志里出现**同 id** 的消息就是铁证，
    //    与 tick 边界、时间窗口、正文是否重复全部无关。
    const sentAboveSeq = parentSeqUpperBound(wake.agent)
    const sentMessage = sendSettleNotice(warn, wake.agent, parentId, childId, item.stopReason)
    const accepted = sentMessage !== undefined
    const nextAttempts = attempts + 1
    remaining.push({
      ...item,
      attempts: nextAttempts,
      state: accepted ? 'sent' : 'receivable',
      lastAttemptAt: now,
      sentAboveSeq: accepted ? sentAboveSeq : item.sentAboveSeq,
      sentMessageId: accepted ? sentMessage.id : item.sentMessageId,
    })
    // 内存表同步（下一轮从这里读）。
    const memory = bag.settleReceivable.get(key)
    if (memory !== undefined) {
      memory.attempts = nextAttempts
      memory.state = accepted ? 'sent' : 'receivable'
      memory.lastAttemptAt = now
      if (accepted) {
        memory.sentAboveSeq = sentAboveSeq
        memory.sentMessageId = sentMessage.id
      }
    }
    if (accepted) deliveredNow += 1
    if (!accepted && nextAttempts >= SETTLE_MAX_ATTEMPTS) {
      gaveUpNow += 1
      warn(
        `${SETTLE_NOTICE_MARKER} child=${childId} parent=${parentId} — followup 连续被拒 ${nextAttempts} 次，标记 gave-up`,
      )
      remaining[remaining.length - 1] = {
        ...remaining[remaining.length - 1],
        state: 'gave-up',
        gaveUpAt: now,
      }
    }
  }

  const writeResult = writeSettleRecords(parentId, remaining)
  if (writeResult === 'denied') {
    warn(`settle ledger is not writable under "${settleDir()}"; restart recovery is degraded for parent=${parentId}`)
  }
  if (deliveredNow > 0) {
    warn(
      `${SETTLE_NOTICE_MARKER} parent=${parentId} — 投递 ${deliveredNow} 条结算缺失通知，` +
        `待下一轮 tick 用父日志凭据确证（窗口 ${Math.round(SETTLE_VERIFY_WINDOW_MS / 1000)}s）`,
    )
  }
  if (gaveUpNow > 0) {
    warn(`${SETTLE_NOTICE_MARKER} parent=${parentId} — ${gaveUpNow} 条记录标记 gave-up（见上），台账保留`)
  }
}

/**
 * 把一条补发通知送进父会话（`followup` 唤醒）。
 *
 * **只报告「followup 有没有抛」**，不报告「父收没收到」—— 后者只有父日志能证明，
 * 由 {@link reconcileParent} 下一轮核对。这个名字刻意叫 `send*` 而不是 `deliver*`，
 * 免得下一处调用又把它当成「送达成功」。
 *
 * @returns 成功投递时返回那条消息（含它的 `id`，供下一轮精确认账）；被拒返回 `undefined`。
 */
function sendSettleNotice(warn, parent, parentId, childId, stopReason) {
  if (parent === undefined || parent === null) return undefined
  if (typeof parent.followup !== 'function') return undefined
  const message = noticeMessage(settleBody(childId, stopReason))
  try {
    parent.followup(message)
    return message
  } catch (error) {
    warn(`settlement notice for child=${childId} was declined by parent ${parentId}: ${messageOf(error)}`)
    return undefined
  }
}

// ── 上下文阈值提醒 ──────────────────────────────────────────────────────────

/**
 * 读一个工人的上下文占用。
 *
 * **必须显式传 keys**：`contextPressure` 声明了 `summary: false`
 * （`dsh-token-meter/src/projection.ts` 的 `SessionProjectionMap`），默认摘要里
 * 没有它。`pct === null` 表示「没有上下文窗口声明」，调用方跳过，**不当 0 算**。
 *
 * @returns `{ pct, window, tokens }` 或 `undefined`（读不到）。
 */
function contextUsageOf(ctx, agent) {
  // **必须走 `reflect.get(name, false)`**：`ctx.get()` 是 inject 门禁读法，本模块
  // `inject = []` ⇒ 每次都在这里抛 `cannot get property "sessionProjections" without inject`，
  // 被下面的 catch 吞成 `undefined`，于是 `ctxUnavailable=true`、`ctxHighKeys=0` ——
  // 而同一个注入点下 roster 的 `contextOccupancyOf()` 用 `serviceNoInject()` 读得到。
  const sessionProjections = serviceNoInject(ctx, 'sessionProjections')
  if (sessionProjections === undefined || sessionProjections === null) return { unavailable: true }
  if (typeof sessionProjections.getProjections !== 'function' && typeof sessionProjections.snapshot !== 'function') {
    return { unavailable: true }
  }
  const readProjections = typeof sessionProjections.getProjections === 'function'
    ? (target, keys) => sessionProjections.getProjections(target, keys)
    : (target, keys) => sessionProjections.snapshot(target, keys)
  const session = agent?.session
  if (session === undefined || session === null) return undefined
  let pressure
  try {
    const snapshot = readProjections(session, [CONTEXT_PRESSURE_KEY])
    pressure = snapshot?.values?.[CONTEXT_PRESSURE_KEY]
  } catch {
    return undefined
  }
  if (pressure === null || typeof pressure !== 'object') return undefined
  const window = typeof pressure.contextWindow === 'number' ? pressure.contextWindow : undefined
  if (!Number.isFinite(window) || window <= 0) return { pct: null } // ② 不能当 0 算
  const tokens = typeof pressure.projectedTokens === 'number'
    ? pressure.projectedTokens
    : (typeof pressure.pressureTokens === 'number' ? pressure.pressureTokens : undefined)
  if (!Number.isFinite(tokens)) return { pct: null }
  return { pct: Math.round((tokens / window) * 100), window, tokens }
}

/**
 * 从 `agents` 注册表补登记「本会话派出过的工人」。
 *
 * 为什么需要它：`spawned` 原本只由 `agent/created` → `watch()` 填。实测本插件挂在
 * preset 的 `plugins:` 里时，**子会话的 `agent/created` 不一定送到**（事件按 subagent
 * 树根做 scope 分发），于是 `spawned.size === 0`、`sweepContext` 的 targets 恒空，
 * `[CTX-HIGH]` 一条也发不出去（而 `sessionProjections` 服务本身是好的）。
 *
 * 判据与 `watch()` 完全一致：`isDelegatedChild(agent)` 为真且能读到
 * `header.parentSession` 才登记 —— 绝不把父会话自己、或读不到父 id 的会话塞进来。
 * 只登记身份（谁派了谁），不参与任何判活；已有的条目不覆盖（保留第一次的 `at`）。
 *
 * **不在这里比 `agent.createdAt`**：`header.createdAt` 只有毫秒精度，与
 * `spawned.at` 同毫秒时既可能相等也可能早 1 ms（实测踩到 `>=` 把真实工人滤掉），
 * 这套差值判据没有稳定的失败边界。归类改由 tick 的调用顺序保证：
 * `reconcileAll()` 先跑、`sweepContext()` 后跑（见 `tick()`），于是「活跃的工人
 * 这一轮已被重新登记 / `ctxNotified` 已有确认状态」这条更硬的判据就够用了。
 *
 * @param bag - 进程内状态。
 * @param now - 本次 tick 的时刻（只用于 `at`，不参与任何判据）。
 * @returns 本次新登记的条数（0 表示不需要补）。
 */
function harvestSpawnedFromAgents(ctx, bag, now) {
  const agents = serviceNoInject(ctx, 'agents')
  if (agents === undefined || agents === null || typeof agents.list !== 'function') return 0
  let added = 0
  try {
    for (const agent of agents.list()) {
      try {
        if (!isDelegatedChild(agent)) continue
        // 黑猪树守卫：只登记黑猪树的工人（非黑猪树不进 spawned）。
        if (!isBlackpigTreeAgent(ctx, agent)) continue
        const childId = sessionIdOf(agent)
        if (childId === undefined) continue
        if (bag.spawned.has(childId)) continue
        const parentId = parentIdOf(agent)
        if (parentId === undefined) continue
        if (bag.spawned.size >= MAX_WATCHED) break
        bag.spawned.set(childId, { parentId, at: now })
        added += 1
      } catch {
        // 单个 agent 读不出身份只跳过它。
      }
    }
  } catch {
    // 注册表读不到就沿用已有的 `spawned`（空表 ⇒ 这一轮不发提醒）。
  }
  return added
}

/**
 * 扫一遍本会话派出的工人，把 `pct >= 65` 的写进父会话的 runtime-context snapshot。
 *
 * `state().ctxNotified` 现在只表示「这个工人**当前**在快照里」，不再有限流含义：
 * `pct` 回落到 {@link CTX_RESET_PCT} 以下就删掉（快照随之撤下这一行），
 * 之后重新涨上去会再次写回 —— 这正是 snapshot 该有的语义。
 * 取不到 `sessionProjections` ⇒ 整个机制静默停用并 warn **一次**。
 */
async function sweepContext(ctx, warn, now) {
  let bag
  try {
    bag = state()
  } catch {
    return
  }
  // 只用「本会话派出过的工人」（`spawned`），**不用 `watched`**：后者会因为
  // jobs 证据源缺失而整条被 retire，那与上下文占用毫无关系。
  //
  // `spawned` 由 `agent/created` → `watch()` 登记。**但实测它可能整张表是空的**：
  // 本插件挂在 preset 的 `plugins:` 里（`cordis.patch.yml`），`agent/created` 的
  // 分发按 subagent 树根做 scope 过滤，子会话的创建事件不一定送到这里 ——
  // 实测 24 次 tick、`agents.list()` 有 2 个 agent，而 `spawned.size === 0`。
  // 所以这里**再补一条自举通道**：`agents.list()` 里凡是被委派的子会话
  // （`isDelegatedChild()`，与 `watch()` 同一判据）都就地登记。
  // 这不是猜：它只是把「事件没送到」换成「每轮主动看一次注册表」，
  // 与 `reconcileAll()` 已经在用的 `agents.list()` 同一条读法。
  harvestSpawnedFromAgents(ctx, bag, now)
  const targets = []
  for (const [childId, spawn] of bag.spawned) {
    if (spawn.parentId === undefined) continue
    // **不按「回合是否已关」过滤。**
    //
    // 旧实现里有一条 `watched.running === false ⇒ continue`（回合已关就不提醒）。
    // 那条判据是从**卡死监控**抄过来的，在上下文提醒这个语义下是错的：
    // ① 它让「刚回复完、正等下一次复用」的工人永远收不到提醒 —— 而「接近压缩线、
    //    建议换新工人接手」恰恰就在这种时刻最有用（实测 A4 就是这么漏的：
    //    工人读一个文件后回 OK、回合关闭，三个 tick 一条都没发）；
    // ② 上下文占用是**会话的累计事实**，不是「当前回合有没有在跑」。回合关掉的
    //    工人占用照样是 78%，父会话照样该知道。
    // 仍然只在「工人还在 `agents` 注册表里」时提醒（下面 `resolved.agent === undefined`
    // 就清登记退出），所以已结束的工人不会留在这里。
    targets.push([childId, spawn, bag.watched.get(childId)])
  }
  if (targets.length === 0) return

  for (const [childId, spawn, watchedEntry] of targets) {
    // `agents` 里已经没有这个工人 ⇒ 它结束了，清掉登记，不必再提醒。
    const resolved = agentById(ctx, childId)
    if (resolved.ok !== true) continue
    if (resolved.agent === undefined || resolved.agent === null) {
      bag.spawned.delete(childId)
      bag.ctxNotified.delete(childId)
      continue
    }
    let usage
    try {
      usage = contextUsageOf(ctx, resolved.agent)
    } catch (error) {
      // 批次 1（改动 19）：这里 `continue` 是对的（不能拿猜的数去提醒），但**必须留痕** ——
      // 两个真实事例上就是这里“一个字都不写”地把 `[CTX-HIGH]` 吞掉了。并计入 `bag.ctxUnread`。
      bag.ctxUnread = (Number.isFinite(bag.ctxUnread) ? bag.ctxUnread : 0) + 1
      warn(
        `[CTX-HIGH] child=${childId} context usage could not be read (reminder skipped this tick; ctxUnread=${bag.ctxUnread}): ${messageOf(error)}`,
      )
      continue
    }
    if (usage === undefined) continue
    if (usage.unavailable === true) {
      // 服务缺失：整个机制静默停用，只 warn 一次（不是每个工人一条）。
      if (bag.ctxUnavailable.noted !== true) {
        bag.ctxUnavailable.noted = true
        warn(
          'sessionProjections service is unavailable in this composition — the context-usage threshold reminder is disabled (the watchdog itself is unaffected).',
        )
      }
      return
    }
    if (usage.pct === null) continue // ③ 无窗口声明 ⇒ 跳过，不报错。

    // 65/50 滞回：复位线以下撤下快照并清 `.ctxNotified`；50–65 之间维持现状；
    // 65 以上把当前占用写进父会话的 runtime-context snapshot（不落永久消息）。
    if (usage.pct < CTX_RESET_PCT) {
      bag.ctxNotified.delete(childId) // 回落到复位线以下：允许下一次高压重新进入。
      updateCtxHigh(spawn.parentId, childId, usage.pct, usage.window, now)
      continue
    }
    if (usage.pct < CTX_THRESHOLD_PCT) continue

    const previous = bag.ctxNotified.get(childId)
    updateCtxHigh(spawn.parentId, childId, usage.pct, usage.window, now)
    bag.ctxNotified.set(childId, {
      at: now,
      pct: usage.pct,
      parentId: spawn.parentId,
      attempts: (Number.isFinite(previous?.attempts) ? previous.attempts : 0) + 1,
      state: 'snapshot',
      lastAttemptAt: now,
    })
  }
}


/**
 * 巡检一次（由 `setInterval` 调用；测试用导出的 `watchdogTick()` 直接驱动）。
 *
 * 两层 `try`：单条孩子出问题只跳过它这一个 tick；整轮出问题只记一行 —— 绝不让
 * 看门狗自己把宿主弄坏。
 *
 * 同一个 tick 里串三件事，各自的异常互不影响（也都不影响 `watched` 的分支）：
 *   ① 卡死判定（原有四证逻辑，`watched.delete` 语义未改）
 *   ② 结算对账 A+B（{@link reconcileAll}）
 *   ③ 上下文阈值提醒（{@link sweepContext}）
 */
async function tick(instance, now) {   // 批次 1（改动 17）：冷读变异步。导出的 `watchdogTick` 随之变成 Promise（破坏性变更）
  const { ctx, warn, silenceMs } = instance
  let bag
  try {
    bag = state()
  } catch (error) {
    // 批次 1（改动 23 / A-3）：原来这里 `return` 完全无痕迹——看门狗看上去在跑、实际一轮什么都没检。
    // 计数 + warn，并由 `watchdogSnapshot().stateUnavailable` 披露。
    STATE_UNAVAILABLE.count += 1
    STATE_UNAVAILABLE.lastReason = messageOf(error)
    warn(`watchdog state is unavailable, so this tick did nothing (stateUnavailable=${STATE_UNAVAILABLE.count}): ${STATE_UNAVAILABLE.lastReason}`)
    return
  }
  for (const [childId, entry] of [...bag.watched]) {
    try {
      const result = probe(ctx, childId, entry)

      if (result.skip === true) {
        retire(warn, childId, result.why, now)
        continue
      }
      if (result.paused === true) continue

      if (result.alive === true) {
        // 四证任一为真：只刷新时间戳，绝不计时；这一段的 notice 计数随之复位。
        entry.lastEventAt = now
        entry.notices = 0
        entry.noParentNoted = false
        continue
      }

      const silentMs = now - entry.lastEventAt
      if (silentMs <= silenceMs) {
        // 还没到 N1（通常是刚发生过活动）：同样复位，保证「活动一恢复就重新计数」。
        entry.notices = 0
        entry.noParentNoted = false
        continue
      }

      const evidence = evidenceText(entry, result.jobs, result.approval)

      // ── 第 1 条 notice：lastEventAt + N1 ──
      if (entry.notices === 0) {
        entry.notices = 1
        const sent = notifyParent(ctx, warn, childId, entry, silentMs, evidence, now)
        warn(
          `${SILENT_MARKER} child=${childId} silent=${seconds(silentMs)}s ${evidence} — ` +
            (sent
              ? `四证全空，已向父会话 parent=${entry.parentId} 发第 1 条 notice（最多 ${MAX_NOTICES_PER_STALL} 条，不杀）`
              : `四证全空，第 1 条 notice 未能送达（见上一行），不杀`),
        )
        continue
      }

      if (entry.notices >= MAX_NOTICES_PER_STALL) continue

      // ── 第 2 条 notice：第 1 条之后再静默 2 × N1（合计 3 × N1）──
      if (silentMs < silenceMs + 2 * silenceMs) continue

      entry.notices = 2
      const sent = notifyParent(ctx, warn, childId, entry, silentMs, evidence, now)
      warn(
        `${STALLED_MARKER} child=${childId} silent=${seconds(silentMs)}s ${evidence} — ` +
          (sent
            ? `仍四证全空，已发第 2 条（最后一条）notice；此后再不打扰（不杀）`
            : `第 2 条 notice 未能送达（见上一行），此后再不打扰（不杀）`),
      )
    } catch (error) {
      // 看门狗自己出错 ⇒ 这一轮放过这个孩子（安全方向：不杀）。
      warn(
        `inspecting child=${childId} threw; the child is left alone this tick. Underlying error: ${messageOf(error)}`,
      )
    }
  }

  // ② 结算对账（各自 try：对账炸了不能连带影响 ③，更不能影响上面已跑完的 ①）。
  try {
    await reconcileAll(ctx, warn, now)   // 批次 1（改动 17）：冷读已变异步，不 await 就会丢异常成 unhandled rejection
  } catch (error) {
    warn(`settlement reconciliation threw and was contained: ${messageOf(error)}`)
  }

  // ③ 上下文阈值提醒。
  try {
    await sweepContext(ctx, warn, now)   // 批次 1（改动 17）
  } catch (error) {
    warn(`context-usage sweep threw and was contained: ${messageOf(error)}`)
  }
}

/**
 * 对每个「有账」的父会话跑一次对账。
 *
 * 父的来源三处合并：内存「应收」表、本进程 `agents` 注册表、磁盘台账目录。
 * B 部分（重启）靠第三处：内存和注册表都没了，只有目录还在。
 */
async function reconcileAll(ctx, warn, now) {
  let bag
  try {
    bag = state()
  } catch {
    return
  }
  const parents = new Set()
  for (const item of bag.settleReceivable.values()) parents.add(item.parentId)
  // 磁盘上的父：目录名是 hash，父 id 只在文件内容里，所以按文件读一遍。
  for (const parentId of ledgerParentIds()) parents.add(parentId)
  // 本进程在册的父（`agent/created` 已经把待补记录读回内存的那种）。
  const agents = serviceNoInject(ctx, 'agents')
  if (agents !== undefined && agents !== null && typeof agents.list === 'function') {
    try {
      for (const agent of agents.list()) {
        const id = sessionIdOf(agent)
        if (id !== undefined) parents.add(id)
      }
    } catch {
      // 注册表读不到就只靠上面两处。
    }
  }

  for (const parentId of parents) {
    try {
      const resolved = agentById(ctx, parentId)
      const agent = resolved.ok === true ? resolved.agent : undefined
      await reconcileParent(ctx, warn, parentId, agent, now)   // 批次 1（改动 17）
    } catch (error) {
      warn(`reconciling parent=${parentId} threw; skipped this tick. Underlying error: ${messageOf(error)}`)
    }
  }
}

/**
 * 磁盘台账里出现过的父会话 id 列表。
 *
 * 文件名是 `sha256(parentId)[0:16]`，父 id 只在文件内容的 `parentId` 字段里，
 * 所以必须逐个读。读不到目录 ⇒ 空列表（还没写过台账，正常）。
 */
function ledgerParentIds() {
  const dir = settleDir()
  if (dir === undefined) return []
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  const parents = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
      const id = parsed?.parentId
      if (typeof id === 'string' && id !== '') parents.push(id)
    } catch {
      // 坏记录交给 sweep 处理。
    }
  }
  return parents
}

/**
 * @param ctx - preset scope 的插件上下文。
 * @param config - 该行的 `config`（只认 `{ enabled, silenceMs, tickMs, now }`；`now` 是离线单测用的时钟）。
 */
export function apply(ctx, config) {
  if (config?.enabled === false) return

  const warn = (message) => {
    try {
      ctx.logger?.warn?.(`blackpig-watchdog: ${message}`)
    } catch {
      // 日志通道不可用不能反过来炸掉会话。
    }
  }

  const silenceMs = resolveMs(config?.silenceMs, SILENCE_ENV, DEFAULT_SILENCE_MS)
  const tickMs = resolveMs(config?.tickMs, TICK_ENV, DEFAULT_TICK_MS)
  // 问题 worker 超时扫描：轻量、独立于巡检 tick（巡检可能被调得很慢，而超时判定
  // 需要按 deadline 及时降级，否则「超时只降级」会变成「超时后仍然堵着 answered」）。
  const questionSweepMs = resolveMs(config?.questionSweepMs, QUESTION_SWEEP_ENV, DEFAULT_QUESTION_SWEEP_MS)
  // 时钟：唯一允许注入的非业务依赖（离线单测靠它把「15 分钟」压成一瞬间）。生产恒为 Date.now。
  const clock = typeof config?.now === 'function' ? config.now : Date.now
  const instance = { ctx, warn, silenceMs, tickMs, clock, tickInFlight: false }   // `tickInFlight` = 防重入标记（批次 1）

  // 供 `watchdogTick()` / `watchdogSnapshot()` 使用（测试与人工排障的入口）。
  try {
    state().active = instance
  } catch {
    // 挂不上就只能靠定时器。
  }

  // ── 快照的安装 / 回收（与 coverage-gate / ctx-reminder / msg-ack 同款）──
  //
  // 为什么需要 `install()` 而不是直接在 `agent/created` 里装：`agent/created` 的
  // 分发按 subagent 树根做 scope 过滤，**本插件挂在 profile 层时也会漏**（本文件
  // `sweepContext()` 里那段注释实测过：24 次 tick、`agents.list()` 有 2 个 agent、
  // 而 `spawned.size === 0`）。只看创建事件会让「启动前就已存在的会话」永远没有
  // 快照位 —— 而它们恰恰是重启后第一批高压会话。所以 apply 末尾主动遍历
  // `agents.list()` 回填一次，`agent/created` 只当增量补充。
  //
  // `fibers` 按 agent 保存 disposer：`agent/disposed` 时调用并删除，
  // 否则 `systemPrompt.context` 的注册会留在已拆掉的 scope 上（同一 agent 反复
  // 创建/销毁会越积越多，快照文本也会重复渲染）。
  const fibers = new Map()
  // 快照位数量披露给 `watchdogSnapshot()`：这是「回填到底装没装上」的唯一直接判据
  // （离线验证里 `agent/created` 可能一条都不来，只有它能把回填这件事变成证据）。
  instance.ctxHighSlots = () => fibers.size
  const install = (agent) => {
    if (agent === undefined || agent === null || fibers.has(agent)) return
    // 黑猪树守卫：非黑猪树会话不装 [CTX-HIGH] 快照（零注入）。
    if (!isBlackpigTreeAgent(ctx, agent)) return
    let disposer
    try {
      disposer = installCtxHighSnapshot(ctx, agent)
    } catch (error) {
      warn(`installing the ctx-high snapshot failed: ${messageOf(error)}`)
      return
    }
    fibers.set(agent, disposer)
  }
  const uninstall = (agent) => {
    try {
      fibers.get(agent)?.()
    } catch {
      // 回收失败最多留一个空快照位，不能让 dispose 抛错。
    }
    fibers.delete(agent)
  }

  // 启动回填：**不依赖 `agent/created`**。`agents` 服务在 apply 时可能还没就绪，
  // 拿不到就跳过（`agent/created` 与 tick 都还会补），绝不因此让插件起不来。
  try {
    const agentsAtApply = serviceNoInject(ctx, 'agents')
    for (const agent of agentsAtApply?.list?.() ?? []) install(agent)
  } catch (error) {
    warn(`the startup ctx-high backfill failed: ${messageOf(error)}`)
  }

  // ── 纳入口 ①：会话创建 ──
  // `agent/created` 传的是 `{ agent, source }`（`dsh-agent/src/runtime-types.ts:291`），
  // 不是 agent 本身 —— 从对象上解构。
  //
  // 顺手做 B 部分的「父回来了」入口：父在 `agent/created` 时把它的待补台账读回来，
  // 下一轮 tick 立刻会对账（本进程刚重启、父刚 resume 时，这是唯一能拿回
  // `parentSessionId` 的时机）。
  try {
    ctx.on('agent/created', (payload) => {
      try {
        const agent = payload?.agent
        // 黑猪树守卫：非黑猪树会话不纳入监控、不回填 settle 台账。
        if (!isBlackpigTreeAgent(ctx, agent)) return
        watch(ctx, warn, agent, clock())
        // 父会话装 runtime-context snapshot（高占用工人清单；非父会话 text 恒空）。
        // 已装过的 agent 由 `install()` 里的 `fibers.has()` 去重（`agent/created`
        // 在启动 / 恢复两条路径上都可能发）。
        install(agent)
        const id = sessionIdOf(agent)
        if (id !== undefined) {
          const pending = readSettleRecords(id)
          if (pending.length > 0) {
            const at = clock()
            for (const item of pending) {
              if (at - item.at > SETTLE_TTL_MS) continue
              state().settleReceivable.set(`${id}\n${item.childId}`, {
                parentId: id,
                childId: item.childId,
                stopReason: item.stopReason,
                at: item.at,
              })
            }
            warn(
              `${SETTLE_NOTICE_MARKER} parent=${id} — 从台账读回 ${pending.length} 条待补结算记录（重启恢复），下一轮 tick 对账`,
            )
          }
        }
      } catch (error) {
        warn(`handling agent/created failed: ${messageOf(error)}`)
      }
    })
  } catch (error) {
    warn(`could not subscribe to agent/created: ${messageOf(error)}`)
  }

  // ── 「应收」入口：宿主结算完成 ──
  // `subagent/end` 在 `notifySettlement()` **之后**发（`dsh-subagent/src/manager.ts:1108`），
  // 字段含 `parentSessionId` / `id` / `stopReason`。到这里宿主的活已经干完了，剩下的
  // 只是「父到底收没收到」—— 那要靠 tick 里的差集判断，不能在这里假设失败。
  //
  // 用 `{ global: true }`：scope 过滤按 subagent 树根分发，而本行装在大脑 preset 的
  // 作用域上，不绕过过滤会漏掉别的树（`cordis/src/events.ts:113-115` 的 `global` 选项）。
  try {
    ctx.on('subagent/end', (info) => {
      try {
        const parentId = info?.parentSessionId
        const childId = info?.id
        if (typeof parentId !== 'string' || parentId === '') return
        if (typeof childId !== 'string' || childId === '') return
        // 黑猪树守卫：非黑猪树的 subagent/end 不写台账、不 followup。
        if (!isBlackpigTreeParent(ctx, parentId)) return
        const stopReason = typeof info?.stopReason === 'string' ? info.stopReason : ''
        const at = clock()
        recordReceivable(ctx, warn, parentId, childId, stopReason, at)
        // 旁路：不 await，失败只 warn；不动上面的结算台账写入。
        // 同一趟里按报告文本结算该 child 所属问题，并刷新待齐提醒（全部回来即撤下）。
        void settleQuestionFromReport(ctx, warn, parentId, childId, stopReason, at, typeof info?.runId === 'string' ? info.runId : undefined)
      } catch (error) {
        warn(`handling subagent/end failed: ${messageOf(error)}`)
      }
    }, { global: true })
  } catch (error) {
    warn(`could not subscribe to subagent/end: ${messageOf(error)}`)
  }

  // ── 「应收」入口 ②：子会话 turn 以非 completed 结束（文件头 C 节）──
  // `session/event` 是宿主会话追加事件的唯一发布通道（`dsh-session` 的 `commit()`/
  // `#appendEvents()` 都只发它）。本行装在**大脑 preset 的作用域**上，不写
  // `{ global: true }` 会被 scope 过滤挡掉（过滤按 `dsh-scope` 的 `scopeTarget()`
  // 走，与上面 `subagent/end` 同源）；profile 层才不需要那个选项（`blackpig-worklog.mjs`
  // 头注释实测过这一点：同一份监听在 profile 层收全量事件，塞进 preset 就残缺）。
  try {
    ctx.on('session/event', (session, event) => {
      try {
        handleChildTurnEnd(ctx, warn, session, event, clock())
      } catch (error) {
        warn(`handling a child turn/end failed: ${messageOf(error)}`)
      }
    }, { global: true })
  } catch (error) {
    warn(`could not subscribe to session/event: ${messageOf(error)}`)
  }

  // ── 证据 ①：模型在生成（start 之后、end 之前）──
  // `agent/assistant-stream` 是 emit，payload 是 `{ agent, frame }`
  // （`dsh-agent/src/runtime-types.ts:400`、帧型 `:155-188`）。`chunk` 只当活动，
  // 不改变 generating；未知帧型一律忽略（不猜）。
  try {
    ctx.on('agent/assistant-stream', (payload) => {
      try {
        const childId = sessionIdOf(payload?.agent)
        if (childId === undefined) return
        const entry = entryOf(childId)
        if (entry === undefined) return
        const type = payload?.frame?.type
        if (type === 'start') entry.generating = true
        else if (type === 'end') entry.generating = false
        else if (type !== 'chunk') return
        entry.lastEventAt = clock()
      } catch {
        // 刷新失败最多让一个活跃 worker 被多看一眼 —— 不该影响这次通知。
      }
    })
  } catch (error) {
    warn(`could not subscribe to agent/assistant-stream: ${messageOf(error)}`)
  }

  // ── 证据 ②：工具在飞（pre-execute 已发、post-execute 未到，同 callId）──
  // 两条都是**瀑布**：必须 `return next()` 把下游值原样交回。写成普通监听（返回
  // undefined）会让**每一次**工具调用拿到 undefined —— 表现为「工具全炸、动作却
  // 已经执行」（`dsh-multitask/.../subagent-watchdog.mjs:496-514` 的同款教训）。
  try {
    ctx.on('tools/pre-execute', (exec, next) => {
      try {
        const childId = sessionIdOf(exec?.agent)
        if (childId !== undefined) {
          const entry = entryOf(childId)
          if (entry !== undefined) {
            const callId = typeof exec?.callId === 'string' ? exec.callId : undefined
            if (callId !== undefined) entry.openTools.set(callId, clock())
            entry.lastEventAt = clock()
          }
        }
      } catch {
        // 记不上这一次调用最多让它被当成静默 —— 绝不让它影响调用本身。
      }
      return next()
    })
  } catch (error) {
    warn(`could not subscribe to tools/pre-execute: ${messageOf(error)}`)
  }

  try {
    ctx.on('tools/post-execute', (exec, _result, next) => {
      try {
        const childId = sessionIdOf(exec?.agent)
        if (childId !== undefined) {
          const entry = entryOf(childId)
          if (entry !== undefined) {
            const callId = typeof exec?.callId === 'string' ? exec.callId : undefined
            if (callId !== undefined) entry.openTools.delete(callId)
            entry.lastEventAt = clock()
          }
        }
      } catch {
        // 同上。
      }
      return next()
    })
  } catch (error) {
    warn(`could not subscribe to tools/post-execute: ${messageOf(error)}`)
  }

  // ── 回合门（不是判据，只用于暂停监控）──
  // `agent/status` 只有两态（`dsh-agent/src/runtime-types.ts:136`），无法细分在生成 /
  // 在跑工具 / 在等审批，所以**不参与**判活。它只做两件事：
  //   running → 这个孩子有开着的回合，开始/继续按四证监控；
  //   idle    → 回合已关，暂停监控并清掉这一回合的「在飞工具」记录。清掉是必要的：
  //             回合关掉意味着所有工具都已结算，留着一条漏掉的 post-execute 会让
  //             这个孩子**本进程内**再也不可能有卡死判定。
  try {
    ctx.on('agent/status', (payload) => {
      try {
        const childId = sessionIdOf(payload?.agent)
        if (childId === undefined) return
        const entry = entryOf(childId)
        if (entry === undefined) return
        const status = payload?.status
        if (status === 'running') {
          entry.running = true
          entry.lastEventAt = clock()
        } else if (status === 'idle') {
          entry.running = false
          entry.generating = false
          entry.openTools.clear()
          // 回合已关：这一段的 notice 计数与「父会话取不到」的记录都作废。
          entry.notices = 0
          entry.noParentNoted = false
        }
      } catch {
        // 状态读不到就当未知，继续按四证监控。
      }
    })
  } catch (error) {
    warn(`could not subscribe to agent/status: ${messageOf(error)}`)
  }

  // ── 释放：孩子走了就从在册里删掉 ──
  try {
    ctx.on('agent/disposed', (payload) => {
      try {
        const childId = sessionIdOf(payload?.agent)
        // 快照 disposer 必须先回收：这一步与「是不是工人」无关，父会话销毁时
        // 同样要把它的 `systemPrompt.context` 注册摘掉。
        uninstall(payload?.agent)
        if (childId === undefined) return
        state().watched.delete(childId)
        state().skipped.delete(childId)
        // 工人结束 ⇒ 从父会话快照撤下（即使还没等到下一次 tick 读到低占用）。
        const parentId = parentIdOf(payload?.agent)
        if (parentId !== undefined) {
          updateCtxHigh(parentId, childId, 0, 0, clock())
          state().ctxNotified.delete(childId)
        }
      } catch (error) {
        warn(`releasing a disposed child failed: ${messageOf(error)}`)
      }
    })
  } catch (error) {
    warn(`could not subscribe to agent/disposed: ${messageOf(error)}`)
  }

  // ── 切模式：立刻撤下该会话的 [CTX-HIGH] 快照（切回黑猪由 tick/agent/created 的 install 补装）──
  try {
    ctx.on('agent-preset/selected', (payload) => {
      try {
        const sid = typeof payload === 'string'
          ? payload
          : (typeof payload?.sessionId === 'string' ? payload.sessionId
            : (typeof payload?.id === 'string' ? payload.id
              : (typeof payload?.session?.id === 'string' ? payload.session.id : '')))
        if (sid === '') return
        for (const agent of [...fibers.keys()]) {
          let id
          try { id = sessionIdOf(agent) } catch { id = undefined }
          if (id === sid) { try { uninstall(agent) } catch { /* ignore */ } }
        }
      } catch { /* ignore */ }
    })
  } catch (error) {
    warn(`could not subscribe to agent-preset/selected: ${messageOf(error)}`)
  }

  // ── 计时 ──
  // `unref()` 是必须的：没有 unref 的 `setInterval` 会让进程无法退出（测试脚本会挂到超时）。
  let timer
  try {
    timer = setInterval(() => {
      // 批次 1（改动 17）：`tick` 已是 async，必须 `void ... .catch(...)`，否则抛出的错变成 unhandled rejection
      // （既不 warn，也可能把进程带走）。另外 **防重入**：上一轮还在跑就跳过本轮，
      // 否则慢对账（盘台账多时每个父都要 await 一次冷读）会堆出并行轮次。
      if (instance.tickInFlight === true) {
        warn('the previous watchdog tick is still running; this interval firing was skipped (no overlap)')
        return
      }
      instance.tickInFlight = true
      void tick(instance, clock())
        .catch((error) => {
          warn(`a watchdog tick threw and was contained: ${messageOf(error)}`)
        })
        .finally(() => {
          instance.tickInFlight = false
        })
    }, tickMs)
    timer?.unref?.()
  } catch (error) {
    warn(`starting the watchdog timer failed: ${messageOf(error)}`)
    timer = undefined
  }

  // ── 问题 worker 超时扫描：定时器**属于 task-list**，本行只交间隔与日志器 ──
  // 扫的是 task-list 自己的状态（`now > deadlineAt` 且仍 running ⇒ 标 `timeout`）。
  // 定时器现在活在 task-list 的进程内单槽里（`ensureQuestionTimeoutSweep` 幂等）：
  //   · 本行没装上 / `apply()` 中途抛错 / `ctx.effect` 清理没注册 ⇒ 扫描照旧存在
  //     （task-list 自己的 `apply()`、`registerQuestionWorker`、恢复路径都会 ensure，
  //     `answered` 闸门还会同步扫一遍）；
  //   · 本行装配成功 ⇒ 把 config/env 解析出的间隔与 ctx 日志器交给那个唯一 owner；
  //     间隔比现有的更短（验证时调小）会重建定时器。
  // 失败安全：建不起来只 warn，绝不抛（worker 登记与闸门仍会兜住超时降级）。
  try {
    ensureQuestionTimeoutSweep(questionSweepMs, { warn, owner: 'watchdog' })
  } catch (error) {
    warn(`starting the question timeout sweep timer failed: ${messageOf(error)}`)
  }

  // ── 启动时清理（补惰性清理的低频漏洞）──
  // 惰性清理只在 `writeSettleRecords` 计数到 50 的倍数时跑 ⇒ 一个刚重启、先没有
  // 结算事件的进程永远不清理。这里在激活后立刻扫一次台账（TTL 24 h + 剔除 `gave-up`
  // + 文件数上限）。一次性（`setImmediate`，**不是定时器**），失败只 warn。
  bootSweep('blackpig-watchdog', () => {
    const result = sweepSettleRecords(warn)
    if (result !== undefined && (result.removed > 0 || result.dropped > 0)) {
      warn(
        `boot sweep removed ${result.removed} stale ledger file(s), dropped ${result.dropped} gave-up item(s)`,
      )
    }
  }, warn)

  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    try {
      if (timer !== undefined) clearInterval(timer)
      // 只回收本行建的扫描定时器；task-list 那个 owner 的 timer 不归这里清。
      stopQuestionTimeoutSweep('watchdog')
    } catch {
      // 停不掉定时器不该让 dispose 抛错。
    }
    // 插件整体卸载：把所有 agent 的快照 disposer 一并回收（否则 HMR 重载会在
    // 同一个 scope 上叠出第二份 `blackpig-ctx-high`）。
    for (const agent of [...fibers.keys()]) uninstall(agent)
    try {
      const bag = state()
      if (bag.active === instance) bag.active = undefined
      bag.watched.clear()
      bag.skipped.clear()
    } catch {
      // 清不掉只是内存里多几条。
    }
  }

  // 0.3.0 的 cordis 不再发射 `dispose` 事件，只保留 ctx.effect 这一条清理通道；`stop` 幂等。
  try {
    ctx.effect(() => () => stop(), 'blackpig-watchdog teardown')
  } catch {
    // effect 不可用时不清理（进程退出即消失）。
  }
}

/**
 * 手动跑一次巡检（离线单测与人工排障入口；生产里只有 `setInterval` 调它）。
 *
 * @param now - 巡检时刻（默认 `Date.now()`；测试用假时间推进静默阈值）。
 * @returns 是否真的跑了一轮（没有已挂载实例时为 `false`）。
 */
// ⚠️ 批次 1（改动 17）**破坏性变更**：导出的这个 API 从「同步返回 boolean」变成「返回 `Promise<boolean>`」
// （冷读必须 await）。同步断言 `watchdogTick() === true` 的离线单测与调用方必须改成 `await`。
// 调用方审计：仓内除本文件外无导入（拓展点是 `watchdogSnapshot()` 与 `blackpig-watchdog.mjs` 导出表）。
// 防重入与定时器共用同一个标记：重入时不并行跑，直接返回 false。
export async function watchdogTick(now) {
  const bag = state()
  const instance = bag.active
  if (instance === undefined) return false
  if (instance.tickInFlight === true) return false
  const at = now === undefined ? instance.clock() : now
  instance.tickInFlight = true
  try {
    await tick(instance, at)
  } finally {
    instance.tickInFlight = false
  }
  return true
}

/**
 * 只读快照（诊断用）。返回深拷贝，调用方改不坏内部状态。
 *
 * @returns `{ watched, skipped, active, settle, ctxHigh, ctxUnavailable, ctxUnread, stateUnavailable }`
 *   · `ctxUnread`（批次 1 改动 19）：`[CTX-HIGH]` 判用量时读失败的次数（历史累计）；
 *   · `stateUnavailable`（改动 23 / A-3）：`state()` 读不到、整轮 tick 什么都没检的次数与最近原因。
 */
export function watchdogSnapshot() {
  try {
    const bag = state()
    const watched = {}
    for (const [childId, entry] of bag.watched) {
      watched[childId] = {
        createdAt: entry.createdAt,
        lastEventAt: entry.lastEventAt,
        silentMs: (bag.active === undefined ? Date.now() : bag.active.clock()) - entry.lastEventAt,
        generating: entry.generating === true,
        running: entry.running,
        notices: entry.notices,
        parentId: entry.parentId,
        openTools: [...entry.openTools.keys()],
      }
    }
    const skipped = {}
    for (const [childId, reason] of bag.skipped) skipped[childId] = { ...reason }
    // 结算对账的两张表（诊断「为谁欠着、补过几条」）。
    const settle = { receivable: {}, sent: [] }
    for (const [key, item] of bag.settleReceivable) {
      settle.receivable[key] = {
        parentId: item.parentId,
        childId: item.childId,
        stopReason: item.stopReason,
        at: item.at,
        // 这两个字段是「认账」判据的现场：`state='sent'` + `sentAboveSeq`。
        // 排查 `credited=0` 时先看这里，而不是去猜 tick 顺序。
        state: item.state,
        attempts: item.attempts,
        sentAboveSeq: item.sentAboveSeq,
      }
    }
    settle.sent = [...bag.settleSent]
    // 上下文高压清单：`state` 恒为 `'snapshot'` —— 这些工人**当前**出现在父会话的
    // runtime-context 快照里，不是「已经提醒过」（旧语义是永久 followup 消息，
    // 已随本版改成可撤回快照）。`ctxHighSnapshot` 是同一份事实渲染出来的正文。
    const ctxHigh = {}
    for (const [childId, item] of bag.ctxNotified) {
      ctxHigh[childId] = { at: item.at, pct: item.pct, parentId: item.parentId, state: 'snapshot' }
    }
    return {
      watched,
      skipped,
      settle,
      ctxHigh,
      // 当前 runtime-context snapshot 正文（按父会话分组）；离线判据可直接读它。
      ctxHighSnapshot: Object.fromEntries(
        [...ctxHighLive()].map(([parentId]) => [parentId, ctxHighSnapshotText(parentId)])
      ),
      ctxUnavailable: bag.ctxUnavailable?.noted === true,
      // 批次 1（改动 19）：`[CTX-HIGH]` 读失败次数。为 0 且回执上没有提醒 ⇒ 不是「读失败」而是「没超阈值」。
      ctxUnread: Number.isFinite(bag.ctxUnread) ? bag.ctxUnread : 0,
      // 批次 1（改动 23 / A-3）：看门狗本身“看不见”的次数（原来这种情形在快照里完全不存在）。
      stateUnavailable: { count: STATE_UNAVAILABLE.count, lastReason: STATE_UNAVAILABLE.lastReason },
      active: bag.active === undefined ? undefined : {
        silenceMs: bag.active.silenceMs,
        tickMs: bag.active.tickMs,
        // 已装快照位的 agent 数（启动回填 + `agent/created` 的结果，disposer 会减回去）。
        ctxHighSlots: typeof bag.active.ctxHighSlots === 'function' ? bag.active.ctxHighSlots() : undefined,
      },
    }
  } catch {
    return { watched: {}, skipped: {}, settle: { receivable: {}, sent: [] }, ctxHigh: {}, ctxHighSnapshot: {}, ctxUnavailable: false, ctxUnread: 0, stateUnavailable: { count: STATE_UNAVAILABLE.count, lastReason: STATE_UNAVAILABLE.lastReason }, active: undefined }
  }
}
