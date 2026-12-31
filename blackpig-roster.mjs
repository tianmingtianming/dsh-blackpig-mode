/**
 * blackpig-roster — 给大脑一张「代理名册」+ 跨模式派活工具。
 *
 * 起因：实测大量会话日志，协调者**从未**传过 `agent_preset`，于是全部落到
 * `agentPreset: "standard"`。而部署里装的专用模式（任何需要特殊工具面的模式）
 * 与 standard 都不同，活派给 standard 就干不了，白烧一轮且不报错。
 * 根因不是模型懒，是「不传也能成功」。所以本模块把「用哪个模式」变成必填参数。
 *
 * 名册完全 live：从活注册表派生（`agentPresets.acquireScope` + `tools.view` + `skills.list`）。
 * 不读任何基准文件；接口缺失时明确报 `live roster unavailable`，不编造模式、不猜能力。
 *
 * 派活（`delegate`）仍然走**活校验**：`registry.list()` 确认目标模式真实存在且没坏。
 *
 * ── 1.1.0（2026-11-25）：工具面改为**实测值** ──────────────────────────────
 * `tools.view(key).visible` 是该 scope 下**已注册**的工具集，不等于模型实际下发的工具表
 * （executor 类模式如 ptc 只把 `run_code` 下发，注册面里却是整套被代理的工具）。现在三级取数：
 *   ① ptc 特判 —— 挂载了 `@deepseek-ai/dsh-tool-executor-ptc` 的模式固定 `['run_code']`（不实测、不缓存）；
 *   ② 缓存命中 —— `~/.dsh/profiles/desktop/preset-tools-cache.json` 里该 preset 的最近实测值；
 *   ③ 当场实测 —— 派一个极短子代理跑完，再读它子会话的 `request/header.tools`（= 模型看到的真表）。
 * 实测拿不到时退回注册面并标 `~reg`，绝不把注册面伪装成实测值。
 *
 * ── 2026-11-24：可续 worker 复用硬判据 ──────────────────────────────────────
 * 当调用方存在 `mode === 'continuable'` 的直接子会话时，`delegate` 要求**显式二选一**：
 *   · `reuseId` —— 冷恢复既有 worker（走 compat.callSendMessage，不新建子会话）；
 *   · `fresh: true` —— 明确新开。
 * 两者都不传 → 结构化拒绝 `reusable-worker-exists`，只在被拒时附带 ≤3 个候选，
 * 正常路径零新增 token。名册来自 durable catalog 投影（compat.readCallerChildCatalog），
 * 不进每轮上下文、不判断 desc 相似（避开 I7：上下文重叠 ≠ 任务相似；I3 验证新实例例外）。
 *
 * @module blackpig-model/blackpig-roster
 */

import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import {
  callSendMessage,
  callerSessionIdsOf,
  descriptorOfEvents,
  latestTurnEndOf,
  latestTurnStartOf,
  providerAvailabilityGateOf,
  readCallerChildCatalog,
  readChildEvents,
  resolveTargetId,
  resumeProviderGate,
  TURN_END_ERROR,
  TURN_END_WATCH_MS,
  turnEndAfterSend,
} from './compat.mjs'
import { closeMission, formatAgo, looksLikeCloseTaskArg, markCtxAtStart, missionMetricsLines, MISSIONS_ITEMS_MAX, parseCloseDirective, readMissions, recordDispatch, unclosedBlock } from './blackpig-missions.mjs'
import {
  appendBudgetHint,
  beginWorkerBudget,
  BUDGET_TOKEN_LIMIT_MAX,
  budgetDisplayLine,
  budgetDisplayLineFor,
  budgetContractText,
  clearStopAlertTimerFor,
  coldResumeHintText,
  initialBudgetRecord,
  normalizeBudget,
  resetWorkerBudget,
} from './blackpig-budget.mjs'
import {
  bucketOfTokenLimit,
  capabilityLineFor,
  capabilityPoolTagOf,
  cleanupCapabilitySession,
  noteCapabilityDispatch,
  readCapabilityLedger,
} from './blackpig-capabilities.mjs'
// 批次 2（改动 11）：`blackpig_query` 的 `near` 模式直接读记账员的记录。
// 这里 import 的是**叶子式**函数（`readWorklogOf` / `WORKLOG_TTL_MS` / `WORKLOG_ITEMS_MAX`，
// 以及改动 14 的 `recordCtxPct` 写入口），不调用它的 `apply()` —— 本模块自己仍从
// `readWorklogOf()` 的本地副本读（见该函数注释，preset 层不要跨层挂载 profile 层的监听器；
// 那条纪律针对的是 `apply()`，不是这几个纯函数）。
import { absolutePath, readWorklogOf as readWorklogRecord, recordCtxPct, WORKLOG_ITEMS_MAX, WORKLOG_TTL_MS } from './blackpig-worklog.mjs'
// 问题维度（2026-12-13）：派活必须登记到清单条目；未齐时 progress_update 的硬闸读同一张表。
// 这里只 import 纯函数，不调用 task-list 的 `apply()`（工具仍在 preset 层注册）。
import {
  applyUpdates,
  inheritableQuestionOf,
  noteDispatchWithoutLedger,
  openTasksOfWorker,
  questionIdsOf,
  questionItemOf,
  QUESTION_WORKER_RUNNING,
  roundIdOfChild,
  registerQuestionWorker,
  reportFormatLine,
  resolveQuestionDeadlineMs,
} from './blackpig-task-list.mjs'
// 工具优先匹配（提案，2026-12-18）：纯函数模块，无 ctx/fs/host 依赖。
import { matchModes } from './tool-first-match.mjs'
import {
  isTaskBoundToChild,
  occupancyDecision,
  rejectionMessage,
} from './blackpig-task-occupancy.mjs'
import {
  bindDispatchSelection,
  effectiveNewDelegateSelection,
  readCallerEffortCeiling,
  readRootModelPool,
  releaseDispatchSelection,
} from './blackpig-subagent-model.mjs'
// 用户选定的「子代理思考强度上限」判据（纯叶子模块，见该文件头）。preset 层 import
// profile 层的 pure function 是既有方向（subagent-model / worklog / task-list 都这样），
// 反方向（profile import 本模块）不许。
import { judgeEffortCeiling } from './blackpig-effort-ceiling.mjs'

/**
 * 台账到上限时被淘汰的 slug 的**回执行**（`recordDispatch()` 的 `evictedSlugs`）。
 *
 * 口径（2026-12-21）：到 `MISSIONS_ITEMS_MAX` 条时先淘汰已回报 / 已关闭的记录，还超才动
 * 仍 open 的最旧记录；**还 open 的记录绝不静默丢弃** —— 被淘汰的 slug 逐个点名在回执里
 * （`evictedReported` / `evictedOpen` 分开计数），让协调者能重派还欠的活。
 * 没有淘汰（正常派活）时返回空串，回执逐字不变。
 *
 * @param recorded - `recordDispatch()` 的返回值。
 * @returns {string} 空串，或一行以 `\nLEDGER:` 开头（含被淘汰 slug 与计数）。
 */
function ledgerEvictedLine(recorded) {
  const slugs = Array.isArray(recorded?.evictedSlugs)
    ? recorded.evictedSlugs.filter((slug) => typeof slug === 'string' && slug !== '')
    : []
  if (slugs.length === 0) return ''
  const reported = Number.isFinite(recorded?.evictedReported) ? recorded.evictedReported : 0
  const open = Number.isFinite(recorded?.evictedOpen) ? recorded.evictedOpen : 0
  return (
    `\nLEDGER: evicted ${slugs.length} task-ledger entr${slugs.length === 1 ? 'y' : 'ies'} at the ${MISSIONS_ITEMS_MAX}-entry cap: ` +
    `${slugs.join(', ')} (${reported} reported, ${open} still open/unreported; reported/closed entries are evicted first, ` +
    'open ones only when nothing reported was left and they are listed here - nothing was dropped silently). ' +
    'Re-dispatch anything still owed.'
  )
}

/**
 * 改动 9：预设短码 —— `sha256(String(presetId))` 的前 8 位小写十六进制。
 *
 * 确定性：同一个真实 preset id 在任意进程、任意时刻都得到同一个短码；不引入随机数。
 * 输入必须是**真实 preset id**（如 `standard`），不是已经带 `mode-` 的标签。
 * 返回值只有 8 位十六进制，完整对外标识 = `mode-` + 这个返回值。
 *
 * @param presetId - 真实 preset id。
 * @returns 8 位小写十六进制短码。
 */
function shortCodeOf(presetId) {
  return createHash('sha256').update(String(presetId), 'utf8').digest('hex').slice(0, 8)
}

/**
 * 改动 9：带 `mode-` 前缀的完整对外标识。
 * 与 `shortCodeOf()` 同源，供回执文案统一输出短码体系。
 */
function shortCode(presetId) {
  return 'mode-' + shortCodeOf(presetId)
}


/** Cordis 插件名，用于 loader 诊断。 */
export const name = 'blackpig-roster'

/**
 * 首次派活的安全入口：`blackpig_start_task`（由 `blackpig-task-list` 注册）内部调用。
 *
 * 本模块不再注册旧派活工具：模型只看到 `blackpig_start_task`，最小模式选择全部在内部完成，
 * 不回传给模型；没有 match 门禁、grant 或 fingerprint。
 */
let startTaskDispatcher = null

/** 安装当前 apply 的 start_task 派发器（HMR 重新 apply 时覆盖）。 */
export function installStartTaskDispatcher(fn) {
  if (typeof fn === 'function') startTaskDispatcher = fn
}

/**
 * 安全 helper：`blackpig_start_task` 的派活执行入口。
 * 内部读 live 名册、按 tools.indices 当场选最小覆盖模式、调用现有 `delegate`。
 * 不向模型暴露 preset。
 */
export async function startTaskThroughRoster(args, exec) {
  if (typeof startTaskDispatcher !== 'function') {
    return {
      ok: false,
      reason: 'roster-unavailable',
      stop: false,
      message: '`blackpig_start_task` cannot dispatch right now: the roster dispatcher is unavailable. Nothing was dispatched.',
    }
  }
  return startTaskDispatcher(args, exec)
}

/**
 * 只读查询工具名（批次 2，改动 11）—— **单一权威来源**。
 *
 * `guard-v10.mjs` 的 `DEFAULT_KEEP` 与 `cordis.patch.yml` 的
 * `keep` 必须含这个名字，否则工具注册成功也会被执行层拒绝（模型连看都看不到）。
 *
 * 为什么单独一个工具，而不塞进别的工具的参数：读了就写、写了就读的混用，是这一轮
 * 改造要消灭的东西（见本文件顶部那批只读查询函数的注释）。
 */
export const QUERY_TOOL_NAME = 'blackpig_query'

/** 需要的能力：工具注册 + 代理服务（派活）+ 预设注册表（读名册）。
 *
 *  ⚠️ `sessionProjections` **不进 inject**：cordis 的 `inject` 是「必需依赖」，
 *  列进去而宿主没有那个服务时整个插件起不来 —— 为了一个可选的提示行付这个代价
 *  不值。读它走 `ctx.reflect.get(name, false)`（「不需要 inject 的读法」，缺了返回
 *  `undefined`），见 `projectionsServiceOf()`。
 */
export const inject = ['tools', 'subagents', 'agentPresets']

/**
 * 「没有调用者」的统一拒绝文案。
 *
 * 2026-11-02（审计 R2 自查）：派活路径曾各写一遍这句话，一字不差。抽成常量有两个
 * 好处：改文案只改一处；用 `NO_CALLER_MESSAGE` 这个名字 grep 得到**全部**「必须有
 * caller」的前置点，以后新增路径时不会漏（漏了就是一次白烧的 startActivation）。
 */
const NO_CALLER_MESSAGE = 'This tool requires a calling Agent (exec.agent was undefined).'

/**
 * 工具输出契约。
 *
 * ⚠️ 宿主**强制**要求 `output: { schema, render }`，缺了 `ctx.tools.register()`
 * 会抛 TypeError，而本模块的 catch 会把它吞成一条 warn —— 工具静默注册不上。
 * 第一版就漏了这个字段，静态检查全绿但工具永远不可见（验证员 2026-10-31 抓到）。
 */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', description: 'False when the call was refused; `reason` says why.' },
    presetId: { type: 'string', description: 'The preset actually requested, present when known.' },
    childSessionId: { type: 'string', description: 'Durable child session id, present only on a successful delegation.' },
    message: { type: 'string', description: 'The roster, the declaration, the confirmation, or the exact refusal.' },
    reason: { type: 'string', description: 'Machine-readable refusal code, present only when ok is false.' },
    stop: { type: 'boolean', description: 'True when the caller must not retry this call.' },
    nextAction: { type: 'string', description: 'What to do instead, when a refusal is recoverable.' },
    degraded: {
      type: 'array',
      items: { type: 'string' },
      description: 'Present ONLY when something degraded; absence means nothing degraded.',
    },
    evidence: {
      type: 'object',
      description: 'Provenance of the delegation claim. `level: mount-only` means: the preset was requested and the child was started, but the runtime mount was NOT independently observed — do not read this as proof the mode ran.',
    },
  },
  required: ['ok', 'message'],
}

/**
 * 渲染回执：以 `message` 为主体，只**追加**调用方必须看见的结构化信息。
 *
 * ⚠️ 2026-11-07 修（R11，BUG-2）：原来只渲染 `message`，把 `nextAction` / `stop` /
 * `degraded` / `reason` 全部丢掉。工具 description 却向模型承诺「`stop: true` 意味着
 * 不要重试」，而 `unknown-preset` 拒绝后**唯一可执行的路**（`nextAction` 里的候选 id）
 * 根本不可见。现在按固定顺序追加：reason → next → stop → degraded。只输出这几个必要
 * 字段，不把整个回执对象 JSON 倒出来（token 预算）；没有这些字段时输出与改前逐字节一致。
 *
 * ⚠️ 2026-11-15：名册字节硬顶**整体移除**（`ROSTER_HARD_CAP_BYTES` / `config.rosterMaxBytes`
 * / 码点安全截断全删）。`degraded` 列表因此**永远完整**输出 —— 名册不设任何字节上限。
 * 理由：模式数量天然有限（本部署 8 个，极端部署也就几十个），4,000 B 上限是为一个不存在的
 * 「几十上百模式」场景设防，代价却是把真实名册砍掉一半、模型看不到被丢的模式。
 */

function render(_args, value) {
  const message = String(value?.message ?? '')
  const extra = []
  if (typeof value?.reason === 'string' && value.reason !== '') extra.push('reason: ' + value.reason)
  if (typeof value?.nextAction === 'string' && value.nextAction !== '') extra.push('next: ' + value.nextAction)
  if (value?.stop === true) extra.push('stop: do not retry')
  const body = extra.length === 0 ? message : message === '' ? extra.join('\n') : message + '\n' + extra.join('\n')
  const degraded = Array.isArray(value?.degraded) ? value.degraded.map((item) => String(item)) : []
  if (degraded.length === 0) return [{ type: 'text', text: body }]
  // 无硬顶 → 完整列表原样追加（与改前「完整列表装得下」那条分支逐字节一致）。
  const degradedLine = 'degraded: ' + degraded.join(', ')
  return [{ type: 'text', text: body === '' ? degradedLine : body + '\n' + degradedLine }]
}

/**
 * 一次只警告一次的记录器。
 *
 * @param ctx - 插件上下文。
 * @returns 记录函数。
 */
function warnOnceFactory(ctx) {
  const seen = new Set()
  return (message) => {
    if (seen.has(message)) return
    seen.add(message)
    try {
      ctx.logger?.warn?.(`blackpig-roster: ${message}`)
    } catch {
      // 日志通道不可用不能反过来炸掉会话。
    }
  }
}

/**
 * 基准文件名与查找顺序。
/**
 * 当前工作目录 —— 技能枚举必须带 cwd，否则会漏掉项目级技能。
 *
 * ⚠️ 宿主 0.3.0-rc.2 的 `workingDirectory.ensure(agent, signal?)` **必须带 agent**
 * （`dsh-working-directory/src/index.ts` 的 `ensure()` 第一句就读 `agent.session`）。
 * 空参调用必抛 `TypeError`，被下面的 catch 吞掉 ⇒ 退回 `process.cwd()`（**插件宿主**的 cwd），
 * 多工作区 / 多会话下**静默漏掉项目级技能**。所以调用方必须把 `exec.agent` 传进来；
 * 真拿不到 agent 时**明确 warn** 再退回 process.cwd()。
 *
 * @param ctx - 插件上下文。
 * @param agent - 调用方 agent（`blackpig_query` 的 `exec.agent`）。
 * @param signal - 可选 AbortSignal，透传给 `ensure()`。
 * @returns 非空字符串 cwd（取不到时退回 process.cwd()）。
 */
async function currentCwd(ctx, agent, signal) {
  let wd
  try {
    wd = typeof ctx?.get === 'function' ? ctx.get('workingDirectory') : undefined
  } catch {
    wd = undefined
  }
  if (wd !== undefined && wd !== null && typeof wd.ensure === 'function') {
    if (agent === undefined || agent === null) {
      warnCwdFallback(ctx, 'the calling agent is unavailable, so workingDirectory.ensure(agent) was not called')
    } else {
      try {
        const current = await wd.ensure(agent, signal)
        if (typeof current === 'string' && current.trim() !== '') return current
        if (current !== null && typeof current === 'object' && typeof current.cwd === 'string' && current.cwd.trim() !== '') {
          return current.cwd
        }
        warnCwdFallback(ctx, 'workingDirectory.ensure(agent) returned no usable directory')
      } catch (error) {
        warnCwdFallback(ctx, 'workingDirectory.ensure(agent) threw: ' + (error instanceof Error ? error.message : String(error)))
      }
    }
  } else {
    warnCwdFallback(ctx, 'the workingDirectory service is unavailable')
  }
  try {
    return process.cwd()
  } catch {
    return '.'
  }
}

/** 进程内已 warn 过的 cwd 兜底原因（同一条每个进程只打一次）。 */
const cwdFallbackWarned = new Set()

/**
 * cwd 退回 `process.cwd()` 时必须留一行日志 —— 静默退回会让「技能表少了项目级条目」查不出来。
 *
 * @param ctx - 插件上下文。
 * @param reason - 退回原因（英文，进日志）。
 */
function warnCwdFallback(ctx, reason) {
  if (cwdFallbackWarned.has(reason)) return
  cwdFallbackWarned.add(reason)
  const line = `blackpig-roster: ${reason}; skills will be enumerated from process.cwd() instead of the session directory`
  try { ctx?.logger?.warn?.(line) } catch { /* ignore */ }
  try { console.warn(line) } catch { /* ignore */ }
}

/**
 * 实测工具表缓存文件的**默认**位置（只在没配 `config.toolsCachePath` 时用）。
 *
 * ⚠️ 历史（2026-11-25 修，1.1.0 内部修订）：这里曾写死 `~/.dsh/profiles/desktop/...`。
 * 两个错：① `~` 由 `fsio.ts` 的 `expandHomePrefix()` → `os.homedir()` 展开，而 `homedir()`
 * **只看 USERPROFILE，与 `DSH_HOME` 无关**（`dsh-home-paths` 的 `resolveDshHome` 才读
 * `DSH_HOME`）⇒ 隔离实例（临时 DSH_HOME）会把缓存写进生产 profile，多 HOME 互踩；
 * ② `profiles/desktop` 是**本机**的 profile 名，别的部署未必叫这个。
 *
 * 现在：路径优先取 `config.toolsCachePath`（`cordis.patch.yml` 可配）；没配时**退化为
 * 「本次进程的 DSH_HOME + 本 profile 目录」**（见 `toolsCachePathOf()`），绝不写死机器路径。
 * 为什么不用 `resolveDshHome()` / `dshHomePath()`：这两个是 `@deepseek-ai/dsh-home-paths`
 * 的**裸模块导出**，不是 `ctx` 服务（本部署里 `@deepseek-ai` 只装了 `cosmokit` /
 * `schemastery`，宿主包在 app.asar 里，import 必 `ERR_MODULE_NOT_FOUND`）。
 */
const DEFAULT_TOOLS_CACHE_RELATIVE = join('profiles', 'desktop', 'preset-tools-cache.json')

/** 缓存文件结构版本；结构一变就 bump，读到旧版本按空缓存处理。 */
const TOOLS_CACHE_VERSION = 1

/** ptc 执行器插件名：挂载了它的模式，模型只直接看得见 `run_code`。 */
const PTC_EXECUTOR_PLUGINS = ['@deepseek-ai/dsh-tool-registry-ptc', '@deepseek-ai/dsh-tool-executor-ptc']

/** ptc 模式暴露给模型的唯一工具。 */
const PTC_TOOL = 'run_code'

/** 当场实测时派给子代理的那一句：唯一的目的是让子会话发一次请求、留下 `request/header`。 */
const PROBE_PROMPT = 'reply OK'

/**
 * 从事件流里取最后一个请求头（`request/header`）—— 本包内的等价折叠实现。
 *
 * ⚠️ 为什么**不** `import { foldRequestHeader } from '@deepseek-ai/dsh-session'`：
 * 该裸包在本部署的两个解析根下都 `ERR_MODULE_NOT_FOUND`（实测 2026-11-25）——
 * profile 的 `node_modules\@deepseek-ai` 只有 `cosmokit` / `schemastery`，宿主包在
 * `resources\app.asar` 里。ESM 静态 import 在模块装载期解析，解析失败会让整个
 * `blackpig-roster` 起不来、工具与 `delegate` 一起静默消失（`inject` 也救不回来）。
 * `compat.mjs` 的「不深引宿主内部模块」纪律同理。所以这里自己折叠：
 * 遍历 events，取**最后一条** `request/header` 的 `data.header`。
 *
 * @param events - `sessionQuery.readSession()` 返回的事件数组（裸事件 `{ type, data }`）。
 * @returns 最后一个请求头，没有则 `undefined`。
 */
function foldLastRequestHeader(events) {
  if (!Array.isArray(events)) return undefined
  let last
  for (const item of events) {
    if (item === null || typeof item !== 'object') continue
    const type = item.type ?? item.value?.type
    if (type !== 'request/header') continue
    const header = item.data?.header ?? item.value?.data?.header ?? item.value?.header
    if (header !== undefined && header !== null) last = header
  }
  return last
}

/**
 * 读某子会话**真实下发**的工具表（模型可直接调用的那批）。
 *
 * 数据链：`sessionQuery.readSession(childId)` → `foldRequestHeader(events)` → `header.tools`。
 * 与 `tools.view(key).visible` 的区别：后者是该 scope 的**注册**面，executor 模式（ptc）
 * 注册一堆、只下发 `run_code`。想回答「这个模式真正能用什么」只能读请求头。
 *
 * 批次 1（改动 23 / A-2）：三态返回。原来一律 `catch { return null }`，「没有请求头」
 * 与「读失败 / 报错」不可分，调用方不能告诉人为什么只有 `~reg`。
 *
 * @param ctx - 插件上下文。
 * @param childId - 子会话 id。
 * @returns `{ tools: string[] | null, why: string }`：
 *   · `tools` 非空 → 真实下发面；
 *   · `tools === null` → 没有请求头（会话还没发过请求、还在跑）或服务缺失，`why` 写清楚；
 *   · `why` 以 `threw:` 开头 → 读取抛错（调用方必须 warn，且**不得写入缓存**）。
 */
async function readRealTools(ctx, childId) {
  if (typeof childId !== 'string' || childId.trim() === '') return { tools: null, why: 'no childId' }
  try {
    const sessionQuery = typeof ctx?.get === 'function' ? ctx.get('sessionQuery') : undefined
    if (typeof sessionQuery?.readSession !== 'function') return { tools: null, why: 'sessionQuery unavailable' }
    const session = await sessionQuery.readSession(childId)
    const header = foldLastRequestHeader(session?.events)
    // 新建会话还没发过请求 → 没有请求头 → 拿不到真实工具表（绝不是「零个工具」）。
    if (header === undefined || header === null) return { tools: null, why: 'no request header yet' }
    const tools = Array.isArray(header.tools) ? header.tools : []
    const names = tools
      .map((entry) => (typeof entry === 'string' ? entry : typeof entry?.name === 'string' ? entry.name : ''))
      .filter((entry) => entry !== '')
    return { tools: names, why: names.length === 0 ? 'empty tool list in header' : 'ok' }
  } catch (error) {
    return { tools: null, why: 'threw:' + (error instanceof Error ? error.message : String(error)) }
  }
}

/**
 * 某 preset 是否由 ptc 执行器决定工具面（`run_code` 单工具，注册面不可信）。
 *
 * @param pluginNames - `agentPresets.plugins(id)` 回的插件名数组（读不到时为 `null`）。
 * @returns 是否按执行器口径处理。
 */
function isPtcexecutor(pluginNames) {
  // 0.3.0 把执行器改名为 @deepseek-ai/dsh-tool-registry-ptc；旧名保留兼容。
  // pluginNames 也可能是 readDocument() 的 YAML 原文（字符串），一并按子串判定。
  if (typeof pluginNames === 'string') return PTC_EXECUTOR_PLUGINS.some((name) => pluginNames.includes(name))
  return Array.isArray(pluginNames) && pluginNames.some((name) => PTC_EXECUTOR_PLUGINS.includes(name))
}

/**
 * 0.3.0：`agentPresets.plugins(id)` 已移除。改用 `compositionInventory()` 的 rows
 * （读 moduleName），读不到再退回 `readDocument(id)` 的 YAML 原文（交给 isPtcexecutor 做子串判定）。
 *
 * @param presets - agentPresets 服务。
 * @param id - preset id。
 * @returns 插件 moduleName 数组 | YAML 原文 | null。
 */
async function presetModuleNames(presets, id) {
  try {
    if (typeof presets?.compositionInventory === 'function') {
      const inventory = await presets.compositionInventory()
      if (Array.isArray(inventory)) {
        const row = inventory.find((entry) => entry?.id === id)
        if (Array.isArray(row?.rows)) {
          const names = row.rows.map((entry) => entry?.moduleName).filter((name) => typeof name === 'string')
          if (names.length > 0) return names
        }
      }
    }
    if (typeof presets?.readDocument === 'function') {
      const doc = await presets.readDocument(id)
      if (typeof doc?.content === 'string') return doc.content
    }
  } catch {
    // 读不到只影响 ptc 执行器判定，不影响名册其余字段。
  }
  return null
}

/**
 * 缓存文件的绝对路径。
 *
 * 取法（按优先级，2026-11-25 实证，不写死任何机器路径）：
 *   1. `config.toolsCachePath` —— 部署方显式配置（`cordis.patch.yml` 可改），相对路径按 cwd 解析；
 *   2. `${DSH_HOME}/profiles/desktop/preset-tools-cache.json` —— 读**本次进程**的 `DSH_HOME`
 *      （与 `dsh-home-paths` 的 `resolveDshHome` 同一条环境变量，宿主自己也是这么定位 home 的），
 *      未设置时退回 `homedir()/.dsh`（与 `defaultDshHome()` 同口径）。
 * 不写 `~`：`fs.readText`/`resolve` 会经 `expandHomePrefix()` → `os.homedir()` 展开，
 * 而 `homedir()` 只看 USERPROFILE、与 `DSH_HOME` 无关 ⇒ 隔离实例会踩到生产 profile。
 *
 * @param ctx - 插件上下文。
 * @param config - 模块配置（`toolsCachePath` 可选）。
 * @returns 绝对路径；任何异常都退回默认推导（不抛）。
 */
function toolsCachePathOf(ctx, config) {
  try {
    const configured = typeof config?.toolsCachePath === 'string' ? config.toolsCachePath.trim() : ''
    if (configured !== '') {
      if (/[\\/]/.test(configured) || configured.startsWith('/')) return configured
      return join(currentProcessCwd(), configured)
    }
    const env = process.env
    const dshHome = typeof env?.DSH_HOME === 'string' && env.DSH_HOME.trim() !== '' ? env.DSH_HOME.trim() : join(homedir(), '.dsh')
    return join(dshHome, DEFAULT_TOOLS_CACHE_RELATIVE)
  } catch {
    try {
      return join(homedir(), '.dsh', DEFAULT_TOOLS_CACHE_RELATIVE)
    } catch {
      return DEFAULT_TOOLS_CACHE_RELATIVE
    }
  }
}

/** `process.cwd()` 的兜底版本（cwd 被删时会抛）。 */
function currentProcessCwd() {
  try {
    return process.cwd()
  } catch {
    return '.'
  }
}

/**
 * 读缓存文件。返回内容与**那一次读到的版本令牌**（`fs.stat()` 的 `FsInfo.version`）。
 *
 * 宿主契约（`dsh-fs/src/types.ts`）：`FsInfo.version` 就是 `replaceIfVersion` 要的那个
 * 不透明令牌；`stat()` 是 `fs` 上的公开方法，不需要额外 import。
 * 版本令牌只能来自 `stat()`，**不许自己造**（`MUST NOT interpret this token`）。
 *
 * @param ctx - 插件上下文。
 * @param path - 缓存文件绝对路径。
 * @returns `Promise<{ presets, version }>`；任何失败都回 `{ presets: {}, version: undefined }`（不抛）。
 */
async function readToolsCache(ctx, path) {
  const empty = { presets: {}, version: undefined }
  try {
    const fs = typeof ctx?.get === 'function' ? ctx.get('fs') : undefined
    if (typeof fs?.resolve !== 'function' || typeof fs?.readText !== 'function') return empty
    const target = await fs.resolve(path)
    let version
    try {
      const info = typeof fs.stat === 'function' ? await fs.stat(target) : undefined
      version = info !== undefined && info !== null ? info.version : undefined
    } catch {
      version = undefined
    }
    const text = await fs.readText(target)
    const parsed = JSON.parse(String(text))
    if (parsed === null || typeof parsed !== 'object') return empty
    if (parsed.version !== TOOLS_CACHE_VERSION) return empty
    const presets = parsed.presets
    if (presets === null || typeof presets !== 'object' || Array.isArray(presets)) return empty
    return { presets, version }
  } catch {
    return empty
  }
}

/**
 * 写缓存文件（整体替换 + 乐观并发）。
 *
 * 写入意图按 `stat()` 的结果分三支（`dsh-fs/src/types.ts:117-125` 的定义）：
 *   · 文件存在且 `FsInfo.version` 可用 → `{ kind: 'replaceIfVersion', version }`；
 *   · 文件不存在（或 stat 读不到）→ `{ kind: 'createIfAbsent' }`；
 *   · create 撞上「已存在」→ 重来一次，这次落到上面两支之一。
 * 任何写入失败（含版本冲突 `FS_STALE_VERSION`）只 warn 一次，绝不影响当前这次 `list: true`：
 * 缓存是 best-effort，丢一次更新只是下次多实测一遍。
 *
 * @param ctx - 插件上下文。
 * @param path - 缓存文件绝对路径。
 * @param mutate - 收当前 presets 对象、就地修改。
 * @param warn - `warnOnceFactory(ctx)` 的记录函数。
 * @returns `Promise<void>`。
 */
async function writeToolsCache(ctx, path, mutate, warn) {
  const attempt = async () => {
    const fs = typeof ctx?.get === 'function' ? ctx.get('fs') : undefined
    if (typeof fs?.resolve !== 'function' || typeof fs?.writeText !== 'function') return
    const target = await fs.resolve(path)
    const current = await readToolsCache(ctx, path)
    if (current.version === undefined && typeof fs.stat === 'function') {
      // 缓存文件还不存在（或 stat 不可用）→ 交给 createIfAbsent；已存在时它抛 FS_NOT_OBSERVED。
      const presets = current.presets
      mutate(presets)
      const body = JSON.stringify({ version: TOOLS_CACHE_VERSION, presets }, null, 2) + '\n'
      try {
        await fs.writeText(target, body, { kind: 'createIfAbsent' })
        return 'created'
      } catch {
        // 并发方刚创建了它 → 重读拿版本，再走一次带版本的替换。
        const retry = await readToolsCache(ctx, path)
        const nextPresets = retry.presets
        mutate(nextPresets)
        const nextBody = JSON.stringify({ version: TOOLS_CACHE_VERSION, presets: nextPresets }, null, 2) + '\n'
        if (retry.version === undefined) throw new Error('cache exists but fs.stat() gave no version token')
        await fs.writeText(target, nextBody, { kind: 'replaceIfVersion', version: retry.version })
        return 'replaced'
      }
    }
    const presets = current.presets
    mutate(presets)
    const body = JSON.stringify({ version: TOOLS_CACHE_VERSION, presets }, null, 2) + '\n'
    if (current.version === undefined) {
      // stat 不可用（老宿主）：不带意图做无条件覆盖 —— 宁可这次覆盖，也不要写入失败。
      await fs.writeText(target, body)
      return 'overwrote'
    }
    await fs.writeText(target, body, { kind: 'replaceIfVersion', version: current.version })
    return 'replaced'
  }
  try {
    await attempt()
  } catch (error) {
    warn('preset tool cache write failed (best-effort, the roster is unaffected): ' + (error instanceof Error ? error.message : String(error)))
  }
}

/**
 * 等一次 `startActivation()` 的子会话真正跑完。
 *
 * ⚠️ 2026-11-25 新增（BUG1 根因）：宿主的 `activation.result` 是
 * `Promise.withResolvers()` 的 **resolver 对象**（`{ promise, resolve, reject }`），
 * **不是 thenable** —— `await` 它会在 0ms 返回（实测 elapsed=0），子会话根本没跑，
 * 于是请求头还没写出就读，`readRealTools()` 一律 null ⇒ 9 个模式全员 `~reg`。
 * 宿主真正暴露的等待入口是 `activation.result.promise`（`dsh-subagent/lib/index.js:2211`）。
 *
 * 三种形态都吃下，避免宿主换实现时静默退回「不等」：
 *   · thenable（直接可 await）→ await 它；
 *   · `{ promise }`（当前宿主）→ await `.promise`；
 *   · 两者都没有 → 立即返回（拿不到等待入口，本函数不制造假等待）。
 *
 * @param activation - `subagents.startActivation()` 的返回值。
 * @returns `Promise<void>`，子会话结束（或拿不到等待入口）时 resolve。
 */
async function awaitActivation(activation) {
  const result = activation?.result
  if (result === undefined || result === null) return
  const awaited = typeof result.then === 'function' ? result : result.promise
  if (awaited !== undefined && awaited !== null && typeof awaited.then === 'function') await awaited
}

/**
 * 用「注册面」给请求头实测值**收窄**（只删不加），并判断样本是否可信。
 *
 * ⚠️ 2026-12-13 实测教训（`mode-342f6ca1` 第一次修完之后列出的区间比真会话多 4 项）：
 * 探针子会话的请求头里带着 `list_agents` / `wait_agent` / `read_image` / `apply_patch`，
 * 而一个真的 blackpig-worker 会话请求头里**没有**这几项（`request/header` 实测 14 项）。
 * 所以「请求头 = 模型能用的全部工具」这个前提对**探针**并不严格成立。
 *
 * 注册面在这一层上不会谎报：它只会少（restriction 挂上去之后就只剩 0 项），不会多。
 * 因此唯一安全的用法是**交集**：
 *   · 注册面非空 ⇒ 请求头名 ∩ 注册面名（只删，绝不把注册面里的名字加进来 ——
 *     那会把被 deny 的工具当成「这个模式能用」）；
 *   · 注册面为空（合法空集）⇒ 请求头名原样保留，样本可信。
 *
 * 交集结果为空说明两个来源互相矛盾（请求头里有、注册面里一个都没有），**整个样本丢弃**
 * （返回 `null`），让调用方改用缓存或其它来源，而不是拿一个矛盾的结果去写名册。
 *
 * @param capture - `{ childId, tools }`：一个请求头样本。
 * @param registeredNames - 该 preset scope 的注册面（可能为空数组）。
 * @returns 收窄后的样本；样本不可信时返回 `null`。
 */
function narrowWithRegistered(capture, registeredNames) {
  if (capture === null || capture === undefined) return null
  const tools = Array.isArray(capture.tools) ? capture.tools : []
  if (tools.length === 0) return null
  if (!Array.isArray(registeredNames) || registeredNames.length === 0) return capture
  const allowed = new Set(registeredNames.map((name) => String(name)))
  const kept = tools.filter((name) => allowed.has(String(name)))
  if (kept.length === 0) return null
  return { ...capture, tools: kept }
}

/**
 * 从**活注册表**实时派生每个已安装模式的工具清单与技能清单。
 *
 * 每个模式通过 `agentPresets.acquireScope(id)` 拿到该 preset 的 ScopeKey，
 * 再用 `tools.view(key).visible.keys()` 取「已应用 restriction 的可见工具名」
 * （不用 definitions()/schemas()：前者多一次数组分配，后者深拷贝）；
 * 技能用 `skills.list({ cwd, scope: key })`。
 *
 * 1.1.0 起工具有三个来源（`source` 字段），行上的 `tools` 就是模型实际能直接调用的那批：
 *   · `executor`  —— ptc 执行器：固定 `['run_code']`，不实测、不缓存；
 *   · `captured`  —— 实测值（本次派出子代理读请求头，或缓存里的最近实测）；
 *   · `registered` —— 注册面回退（实测失败），渲染时标 `~reg`。
 *
 * @param ctx - 插件上下文。
 * @param selfId - 本模式自己的 preset id（名册不列自己）。
 * @param options - `{ capture, parent, cachePath, config }`：`capture` 允许当场派子代理实测
 *   （只有 `list: true` 传 true）；`parent` 是探针子会话的父 agent（取不到时跳过实测，
 *   走注册面回退）；`cachePath` / `config` 决定缓存文件位置。
 * @returns 行数组；接口缺失（老宿主）时返回 null（调用方改报 live roster unavailable）。
 *   单模式失败**不拖垮整体**：该行回填 `live:false` 与错误原因。
 */
async function collectLive(ctx, selfId, options = {}) {
  const capture = options.capture === true
  // 探针的 parent 必须用**调用方 agent**（`ctx.get('agent')` 在 `list: true` 的调用栈里
  // 是取不到的，实测 2026-11-25）—— 取不到时不派探针，直接走注册面回退。
  const parent = options.parent ?? null
  const get = (name) => {
    try {
      return typeof ctx?.get === 'function' ? ctx.get(name) : undefined
    } catch {
      return undefined
    }
  }
  const presets = get('agentPresets')
  const tools = get('tools')
  // 0.3.0-rc.5：工具面读取走公开的 `tools.getAll(scope)`（`tools.view` 早已移除；
  // `tools.visible()` / `tools.names()` 是 TS 私有方法，不自造依赖）。
  if (typeof presets?.acquireScope !== 'function' || typeof tools?.getAll !== 'function') return null

  const skills = get('skills')
  // B1（2026-12-15）：`ensure(agent, signal?)` 必须带调用方 agent —— 空参在 rc.2 上必抛
  // TypeError，退回 process.cwd()（插件宿主）后 skills.list 会漏掉项目级技能。
  const cwd = await currentCwd(ctx, parent, options.signal)
  let rows
  try {
    rows = await presets.list()
  } catch {
    return null
  }
  if (!Array.isArray(rows)) return null

  const warn = warnOnceFactory(ctx)
  const cachePath = options.cachePath ?? toolsCachePathOf(ctx, options.config)
  const cacheResult = await readToolsCache(ctx, cachePath)
  const cache = cacheResult.presets
  // 本轮新实测到的面（下面的 refresh 回调里登记）：同一轮里渲染用的是**这份**，
  // 不是上面那份早先读出来的 `cache` —— 否则刚写进文件的实测值这一轮看不到。
  const freshCapture = new Map()
  const cachedOf = (id) => {
    const fresh = freshCapture.get(id)
    if (fresh !== undefined) return fresh
    const entry = cache?.[id]
    return entry !== null && typeof entry === 'object' ? entry : undefined
  }

  /**
   * 找一个 preset 已结束、且比缓存新的子会话，回看它的请求头。
   *
   * 目的：把「上一次实测/派活」的子会话当成免费样本，避免每次 `list: true` 都新派一个探针。
   *
   * @returns `Promise<{ childId, tools } | null>`。
   */
  const latestChildCapture = async (presetId, cached) => {
    const subagents = get('subagents')
    if (typeof subagents?.listDescendants !== 'function') return null
    // ⚠️ 2026-11-25 修：宿主签名是 `listDescendants(rootSessionId, signal)`
    // （dsh-subagent/lib/types/list-children.js），**必须传根会话 id**。
    // 原来无参调用 ⇒ 每次都抛 SUBAGENT_CONTROL_SESSION_STORE_UNAVAILABLE，被下面 catch 吞掉，
    // 「免费回看」这条路径等于不存在（不影响 liveCapture 兜底，但白丢唯一免派探针的机会）。
    const rootId = typeof parent?.id === 'string' && parent.id !== '' ? parent.id : null
    if (rootId === null) return null
    try {
      const listed = await subagents.listDescendants(rootId)
      if (!Array.isArray(listed)) return null
      const candidates = listed
        .filter((row) => row !== null && typeof row === 'object')
        .filter((row) => (row.agentPreset ?? row.presetId) === presetId)
        .filter((row) => typeof row.id === 'string' && row.id !== '')
        .filter((row) => row.mode !== 'running' && row.activity !== 'running')
        .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      for (const row of candidates) {
        const createdAt = Number(row.createdAt)
        if (Number.isFinite(createdAt) && createdAt > 0 && Number(cached?.capturedAt) >= createdAt) continue
        const real = await readRealTools(ctx, row.id)
        // 批次 1（A-2）：抛错必须留一行日志，否则「拿不到工具表」与「读失败」在现场难以区分。
        if (real.why.startsWith('threw:')) warn('reading the real tool table of a finished child failed: ' + real.why)
        if (real.tools !== null && real.tools.length > 0) return { childId: row.id, tools: real.tools }
      }
      return null
    } catch {
      return null
    }
  }

  /**
   * 当场实测：派一个极短子代理、**等它跑完**，再读它的请求头。
   *
   * @returns `Promise<{ childId, tools } | null>`。
   */
  const liveCapture = async (presetId, parent) => {
    const subagents = get('subagents')
    if (typeof subagents?.startActivation !== 'function') return null
    try {
      const request = {
        prompt: [{ type: 'text', text: PROBE_PROMPT }],
        parent,
        agentPreset: presetId,
      }
      try {
        const maxDepth = subagents.resolveMaxDepth?.()
        if (Number.isInteger(maxDepth) && maxDepth >= 0) request.maxDepth = maxDepth
      } catch {
        // 解析不了就不带，让服务用默认值。
      }
      const activation = await subagents.startActivation({
        provider: 'spawn',
        label: `probe ${presetId} tools`,
        request,
        ...request,
        // ⚠️ 2026-11-25 修（BUG1 真因）：这里原来漏了 `signal`。宿主
        // `SubagentActivationSpec.signal` 是**必填**，`manager.trackStartup()` 第一句就是
        // `signal.throwIfAborted()`（dsh-subagent/lib/manager.js:642）⇒ undefined 直接
        // TypeError，被本函数 catch 吞成 warn，9 个模式全部退回注册面并标 `~reg`。
        // delegate 路径（本文件 :1311）一直传 `signal: exec?.signal`，所以派活正常、只有探针挂。
        signal: options.signal,
        delivery: 'parent',
      })
      const childId = typeof activation?.childId === 'string' && activation.childId !== '' ? activation.childId : null
      if (childId === null) return null
      // 必须等它跑完：请求头只在子会话真的发出过一次请求之后才存在。
      //
      // ⚠️ 2026-11-25 修（BUG1，1.1.0 原地覆盖）：原来写的是 `await activation.result`，
      // 那**不会等**任何东西。宿主 `subagents.startActivation()` 回的 `activation.result`
      // 是 `Promise.withResolvers()` 的 **resolver 对象**（`{ promise, resolve, reject }`），
      // 不是 thenable —— `await` 一个普通对象在 0ms 内就返回（实测 elapsed=0）。
      // 后果：子会话刚创建、还没发出过任何请求，`readRealTools()` 读到的是「没有请求头」
      // → 返回 null → 每个模式都退回注册面并标 `~reg`（9 个模式全员 `~reg` 的真因）。
      // 宿主真正暴露的等待入口是 `activation.result.promise`（`dsh-subagent/lib/index.js:2211`）。
      try {
        await awaitActivation(activation)
      } catch {
        // 子会话失败也让下面的读取试一次：失败前可能已经记下请求头。
      }
      const real = await readRealTools(ctx, childId)
      // 批次 1（A-2）：抛错时 warn；且保证只在真拿到工具表时才返回（调用方只在非 null 时写缓存）。
      if (real.why.startsWith('threw:')) warn('capturing the real tool table of "' + presetId + '" failed: ' + real.why)
      if (real.tools === null || real.tools.length === 0) return null
      return { childId, tools: real.tools }
    } catch (error) {
      warn(`capturing the real tool table of "${presetId}" failed: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  const out = []
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue
    if (row.id === selfId) continue
    // broken 模式不许消失：仍出一行，写 — [unknown]。
    if (row.broken !== undefined) {
      out.push({
        id: row.id,
        tools: [],
        skills: [],
        live: false,
        broken: String(row.broken),
        error: 'broken: ' + String(row.broken),
      })
      continue
    }
    let lease
    try {
      lease = await presets.acquireScope(row.id)
      // 注册面：`acquireScope(id)` 拿到的 scope key 下的**已注册**工具名。
      //
      // ⚠️ 2026-12-13 修 `mode-342f6ca1: — [unknown]` 的两半，这里说的是第二半（第一半在 renderRows）：
      //
      //   ① 注册面可能是**合法空集**。`dsh-bp-worker-restrict` 在 `agent/created` 里对
      //      「整个 registry」挂 deny，之后 `tools.getAll(lease.key)` 就只剩 0 项 ——
      //      实测同一时刻该 preset 真会话的请求头里是 14 项。所以空注册面既不是
      //      「取数失败」，也不能拿来当这一行的结论。
      //   ② 原来的写法把这个 0 直接塞进 `names`，于是 `toolNames.length === 0` 这个
      //      兜底分支又把 `names` 拷回去 ⇒ 行拿到空工具面 ⇒ 渲染层写成 `— [unknown]`，
      //      等于「实测失败」与「实测成功但空」被揉成同一个结果。
      //
      // 现在：先做三级取数（②缓存 ③请求头实测），**只有一条都没拿到**时才知道真的没有；
      // 到那一步还没拿到就报 `live:false`（真·取数失败，保持 `[unknown]` 的含义不变）。
      // 注册面只在「请求头确实拿到了」时用来补漏（本地工具没进请求头的那些）。
      // 2026-12-23（rc.5）：`tools.visible()` 是 TS 私有名，改用公开的
      // `tools.getAll(lease.key)` 取 `.name`。这里的 key 是 **preset scope key**，
      // 宿主在根未就绪/已卸载时会抛 `ToolRegistryUnavailableError` ⇒ try/catch 当
      // 「注册面不可用」（空列表）并留 warning，绝不中断这一行的取数。
      let registeredNames = []
      try {
        const registered = tools.getAll(lease.key)
        if (Array.isArray(registered)) {
          registeredNames = registered
            .map((definition) => definition?.name)
            .filter((name) => typeof name === 'string' && name !== '')
        } else {
          warn('tools.getAll(scope) returned no tool list for a preset scope; the registered surface is treated as empty')
        }
      } catch (error) {
        warn(
          'reading the registered tool surface (tools.getAll) failed for a preset scope: ' +
            (error instanceof Error ? error.message : String(error)),
        )
      }
      const names = registeredNames
      let skillNames = []
      try {
        if (skills !== undefined && skills !== null && typeof skills.list === 'function') {
          const listed = await skills.list({ cwd, scope: lease.key })
          if (Array.isArray(listed)) {
            skillNames = listed.map((entry) => String(entry?.name ?? '')).filter((entry) => entry !== '')
          }
        }
      } catch {
        // 技能枚举失败不影响工具名册。
      }

      // ── 工具面三级取数 ────────────────────────────────────────────────
      const cached = cachedOf(row.id)
      let presetPlugins = null
      try {
        presetPlugins = await presetModuleNames(presets, row.id)
      } catch {
        presetPlugins = null
      }
      let toolNames
      let source
      // ② Passive refresh — `delegate` records the child it spawned (`recordChildCapture`),
      // but writing `childId` alone never changed the visible table. Consume that child
      // *before* the cache-hit branch: if it finished after `capturedAt`, its request
      // header is a free, newer sample and must win over a stale cache entry.
      // Executor modes stay out of the cache entirely, as before.
      let refreshed = null
      if (capture === true && !isPtcexecutor(presetPlugins) && row.id !== 'ptc') {
        refreshed = await latestChildCapture(row.id, cached)
        if (refreshed !== null) refreshed = narrowWithRegistered(refreshed, registeredNames)
        if (refreshed === null) {
          // `listDescendants` rows carry no preset id (rc.5 keys: mode/label/id/name/
          // kind/parentId/depth/path/activity/hasChildren), so the preset scan above
          // cannot associate a `delegate` child with this row. Fall back to the exact
          // child id `recordChildCapture` already wrote.
          const recordedId = typeof cached?.childId === 'string' ? cached.childId.trim() : ''
          if (recordedId !== '') {
            const real = await readRealTools(ctx, recordedId)
            // 批次 1（A-2）：同上，抛错要可见。
            if (real.why.startsWith('threw:')) warn('reading the recorded child tool table failed: ' + real.why)
            if (real.tools !== null && real.tools.length > 0) refreshed = { childId: recordedId, tools: real.tools }
          }
        }
      }
      if (refreshed !== null) {
        toolNames = refreshed.tools
        source = 'captured'
        freshCapture.set(row.id, { tools: refreshed.tools, capturedAt: Date.now(), childId: refreshed.childId })
        await writeToolsCache(ctx, cachePath, (presetsOut) => {
          presetsOut[row.id] = { tools: refreshed.tools, capturedAt: Date.now(), childId: refreshed.childId }
        }, warn)
      } else if (isPtcexecutor(presetPlugins) || row.id === 'ptc') {
        // ① 执行器：注册面是整套被代理的工具，下发面只有 run_code。不实测、不缓存。
        toolNames = [PTC_TOOL]
        source = 'executor'
      } else if (Array.isArray(cached?.tools) && cached.tools.length > 0) {
        // ② 缓存命中。
        toolNames = cached.tools.map((entry) => String(entry))
        source = 'captured'
      } else {
        toolNames = []
        source = 'registered'
        if (capture) {
          // ③ 缓存未命中：先回看已结束的子会话（免费），再当场实测（派探针、等它跑完）。
          const foundCandidate = (await latestChildCapture(row.id, cached)) ?? (parent === null ? null : await liveCapture(row.id, parent))
          const found = foundCandidate === null ? null : narrowWithRegistered(foundCandidate, registeredNames)
          if (found !== null) {
            toolNames = found.tools
            source = 'captured'
            freshCapture.set(row.id, { tools: found.tools, capturedAt: Date.now(), childId: found.childId })
            await writeToolsCache(ctx, cachePath, (presetsOut) => {
              presetsOut[row.id] = { tools: found.tools, capturedAt: Date.now(), childId: found.childId }
            }, warn)
          }
        }
      }
      if (toolNames.length === 0) {
        // 三级取数全落空。**不许**再拿注册面顶上（它可能是上面说的合法空集），
        // 也不许把注册面并进来 —— 那是**未经 deny 过滤**的面，会把被禁止的工具
        // 当成「这个模式能用」写进名册。此时行不 live ⇒ 名册写 `— [unknown]`。
        source = 'registered'
      }
      if (toolNames.length === 0) {
        out.push({
          id: row.id,
          tools: [],
          skills: skillNames,
          live: false,
          error: 'no tool surface: the preset scope registered nothing and no request header could be read',
        })
        continue
      }
      out.push({ id: row.id, tools: toolNames, skills: skillNames, live: true, source })
    } catch (error) {
      out.push({
        id: row.id,
        tools: [],
        skills: [],
        live: false,
        error: error instanceof Error ? error.message : String(error),
      })
    } finally {
      // 必须释放：generation.users 不归零时该 preset 永不卸载。
      try {
        await lease?.[Symbol.asyncDispose]?.()
      } catch {
        // dispose 失败不改变名册结论。
      }
    }
  }
  return out
}


// 批三（改动 7）：这三个工具不在黑猪工具面上（guard 摘掉 / PTC 硬拒），所以它们的说明只能写在名册的全局索引里：
// 它们是模型最容易拿来「自己造工具」的三条路 —— 注记只解释黄线，不改编号、不改模式行。
const TOOL_INDEX_NOTES = new Map([
  ['pwsh', 'builds anything; prefer a mode listing the job\'s tools'],
  ['run_code', 'builds anything via code; prefer a mode that already lists this job\'s tools'],
  ['web_fetch', 'fetches one URL as text; cannot click, log in, or render; use browser tools if needed'],
])

/** 三位补零编号。 */
const num3 = (n) => String(n).padStart(3, '0')

/** 把一组序号压缩成连续区间字符串：`[001-064]` 或碎段 `[012] [034]`。 */
function compressRuns(nums) {
  if (!Array.isArray(nums) || nums.length === 0) return '[]'
  const sorted = nums.slice().sort((a, b) => a - b)
  const ranges = []
  let start = sorted[0], prev = sorted[0]
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) prev = sorted[i]
    else { ranges.push([start, prev]); start = prev = sorted[i] }
  }
  ranges.push([start, prev])
  return ranges.map(([a, b]) => a === b ? `[${num3(a)}]` : `[${num3(a)}-${num3(b)}]`).join(' ')
}

/**
 * 渲染全局编号表：按序号升序、`[NNN] 工具名` 逗号平铺、每行约 100 字符折行、绝不截断。
 *
 * 2026-11-24 索引命名空间折叠：`mcp__<server>__<tool>` 的**连续同 server 组**折成
 * 组头 `mcp__<server>__: ` + 组内 `[NNN] <tool>,`（去掉每项重复的 server 前缀）。
 * 编号本身不变（仍是首现发号）；单工具 server 不折叠（折叠不省字节）。
 *
 * @param numbering - 编号 Map（renderRows 现场计算）。
 * @returns 编号表文本（不含首尾空行）。
 */
function renderNumberedTable(numbering) {
  if (numbering.size === 0) return '  (empty)'
  const entries = [...numbering.entries()].sort((a, b) => a[1] - b[1])
  const MCP = /^mcp__([A-Za-z0-9_.-]+)__(.+)$/
  const lines = []
  let line = ''

  const pushPiece = (piece) => {
    if (line === '') {
      line = piece
      return
    }
    if (line.length + piece.length > 100) {
      lines.push(line.replace(/,\s*$/, ','))
      line = piece
      return
    }
    line += piece
  }
  // 批三（改动 7）：索引项 + 注记。整名 / mcp__ 折叠组内的短名都按完整工具名查表；
  // 表里没有就原样输出（不伪造、不缩短）。注记接在工具名后，仍受上面的 100 字符折行约束。
  const pieceOf = (label, fullName) => {
    const note = TOOL_INDEX_NOTES.get(fullName)
    const head = '[' + label + '] ' + fullName
    return note === undefined ? head + ', ' : head + ' — ' + note + ', '
  }
  const flush = () => {
    if (line.trim() !== '') lines.push(line.replace(/,\s*$/, ','))
    line = ''
  }

  let i = 0
  while (i < entries.length) {
    const [name, n] = entries[i]
    const match = MCP.exec(name)
    if (match === null) {
      pushPiece(pieceOf(num3(n), name))
      i += 1
      continue
    }
    const server = match[1]
    // 收集「连续同 server」的整段。
    const items = []
    let j = i
    while (j < entries.length) {
      const next = MCP.exec(entries[j][0])
      if (next === null || next[1] !== server) break
      items.push({ tool: next[2], n: entries[j][1] })
      j += 1
    }
    if (items.length < 2) {
      pushPiece(pieceOf(num3(n), name))
      i += 1
      continue
    }
    // 组：flush 当前普通行 → 组头 → 组内工具（续行缩进两格）→ flush。
    flush()
    line = `mcp__${server}__: `
    for (const item of items) pushPiece(pieceOf(num3(item.n), `mcp__${server}__${item.tool}`))
    flush()
    i = j
  }
  flush()
  return lines.join('\n')
}

/** 技能编号显示：01–99 补零两位，≥100 用 `s100` 形式。 */
const skillLabel = (n) => (n < 100 ? String(n).padStart(2, '0') : String(n))

/**
 * 把技能编号压成 `s[01-07]` / `s[02,04-07]`：连续段合并、散号单列，与工具区间同一套规则。
 *
 * @param nums - 该模式的技能编号数组。
 * @returns `s[…]` 文本。
 */
function compressSkillRuns(nums) {
  if (!Array.isArray(nums) || nums.length === 0) return 's[]'
  const sorted = [...nums].sort((a, b) => a - b)
  const ranges = []
  let start = sorted[0]
  let prev = sorted[0]
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i]
      continue
    }
    ranges.push([start, prev])
    start = sorted[i]
    prev = sorted[i]
  }
  ranges.push([start, prev])
  const body = ranges.map(([a, b]) => (a === b ? skillLabel(a) : `${skillLabel(a)}-${skillLabel(b)}`)).join(',')
  return `s[${body}]`
}

/**
 * 渲染技能索引：按编号升序、`[sNN] 名字` 逗号平铺、每行约 100 字符折行，绝不截断。
 *
 * @param numbering - 技能编号 Map。
 * @returns 技能索引文本（不含首尾空行）。
 */
function renderSkillTable(numbering) {
  const entries = [...numbering.entries()].sort((a, b) => a[1] - b[1])
  const lines = []
  let line = ''
  for (let i = 0; i < entries.length; i++) {
    const [name, n] = entries[i]
    const piece = `[s${skillLabel(n)}] ${name}` + (i < entries.length - 1 ? ', ' : '')
    if (line.length + piece.length > 100 && line !== '') {
      lines.push(line.replace(/,\s*$/, ','))
      line = piece
    } else {
      line += piece
    }
  }
  if (line !== '') lines.push(line.replace(/,\s*$/, ','))
  return lines.join('\n')
}

/**
 * ptc 行的说明文案（1.1.0 新增，2026-11-25 定稿）。
 *
 * ⚠️ 编号**不在这里**：`run_code` 与其他工具一样按首现发号，说明行里的编号从
 * `numbering` 取。改文案时必须避开 verify.ps1 的 persona 禁词（见该脚本末尾的断言表）。
 */
const PTC_EXPLANATION = [
  'Programmatic Tool Calling. Use it for bulk or repetitive work that',
  'would flood your context: you write a TypeScript program that calls tools via a',
  'generated SDK, so loops and batching run inside the program and only the final',
  'return value reaches you — intermediate results never enter the context window.',
  'Only run_code is directly callable.',
]

/**
 * 渲染名册（2026-11-24：完全 live 派生，不再读任何静态文件）。
 *
 * 输出形状：
 *
 *     Tool roster (A numbering: first-seen order across presets; a needed mode not in the roster: ask the user, never guess an id)
 *     Global tool index (N tools):
 *     [001] tool_a, [002] tool_b, …
 *
 *     - standard: [001-064]
 *     - minimal: [003-005] [015-032]
 *     skills: 12 installed — a, b, c; x only in modeA, modeB
 *
 * 规则：
 *   · 编号按 rows 顺序（registry 顺序）× 每个模式自己的工具顺序首现分配，绝不截断。
 *   · 每模式只用编号区间表达：不写 `(N tools)`、不写 suitable / notSuitable。
 *   · 取不到的模式行写 `— [unknown]`。
 *   · `source === 'registered'`（实测失败、退回注册面）的行在编号后标 ` ~reg`：
 *     那些编号是「注册了」而不是「模型真能直接调」，不许伪装成实测值。
 *   · ptc 这类挂了执行器的行，另出一段说明（编号取 `numbering`，不硬编码）。
 *   · 技能只在 live 行里聚合；`only in …` 只列「不是所有 live 模式都有」的技能。
 *   · **不设字节上限**（`ROSTER_HARD_CAP_BYTES` 已整体移除，别加回来）。
 *
 * @param rows - `[{ id, tools, skills?, live, source? }]`，顺序即 registry 顺序。
 * @returns `{ text, degraded }`。
 */
/**
 * 名册里的 Model pool 段（首回合注入与 blackpig_query({refresh:true}) 共用同一渲染源）：
 * 逐条输出 1-based 序号 + provider/model + 用户备注 + 该模型可用 efforts。
 * 池读不到 ⇒ 空段；单模型 efforts 读不到 ⇒ 省略它的 efforts（不编造）。
 * 行尾另附本地能力账本摘要 `[cap mid n=.. del=..% tok=.. speed=..]`：仅池内模型、且该模型有
 * ≥3 样本的预算档才输出（档取样本数最多且 n≥3 的 bucket，见 capabilityPoolTagOf）；
 * 账本读失败一律省略，不影响模型池本身。不在 GATE/pending-workers/budget 重复此摘要。
 */
export async function modelPoolRosterLines(ctx, sessionId, signal) {
  const pool = await readRootModelPool(ctx, sessionId)
  if (!Array.isArray(pool) || pool.length === 0) return []
  const lines = ['Model pool (for model_index):']
  let capLedger = null
  try { capLedger = readCapabilityLedger() } catch { capLedger = null }
  for (let i = 0; i < pool.length; i++) {
    const entry = pool[i] ?? {}
    let efforts = ''
    try {
      const catalog = await modelEffortCatalogOf(ctx, entry.provider, entry.model, signal)
      if (catalog.ok === true && Array.isArray(catalog.efforts) && catalog.efforts.length > 0) {
        const ids = catalog.efforts.map((effort) => effort.id)
        const def = typeof catalog.defaultEffort === 'string' && catalog.defaultEffort !== ''
          ? `; default=${catalog.defaultEffort}`
          : ''
        efforts = ` [efforts: ${ids.join('|')}${def}]`
      }
    } catch { /* omit efforts when the catalog cannot be read */ }
    const note = typeof entry.note === 'string' && entry.note !== '' ? ` — ${entry.note}` : ''
    let capTag = ''
    try {
      if (capLedger !== null) capTag = capabilityPoolTagOf(capLedger, { provider: entry.provider, model: entry.model, priceScore: entry.priceScore })
    } catch { capTag = '' }
    const capSuffix = capTag === '' ? '' : ` ${capTag}`
    lines.push(`${i + 1}. ${entry.provider}/${entry.model}${note}${efforts}${capSuffix}`)
  }
  return lines
}

function renderRows(rows) {
  const degraded = []
  if (!Array.isArray(rows) || rows.length === 0) {
    return { text: 'No preset entry is visible.', degraded: ['roster-empty'] }
  }

  // A 规则编号：rows 顺序 × 每个模式的工具顺序，首现发号。
  const numbering = new Map()
  for (const row of rows) {
    for (const raw of Array.isArray(row?.tools) ? row.tools : []) {
      const name = String(raw)
      if (!numbering.has(name)) numbering.set(name, numbering.size + 1)
    }
  }

  const lines = [
    'Tool roster (A numbering: first-seen order across presets; an unlisted needed mode: ask the user, never guess).',
    // 工具优先（用户要求）：初始名册只列全局工具编号 + 必要功能说明 + 可选技能索引，
    // 绝不出现任何模式行。选模式由 blackpig_query({match}) 依据所需编号程序化完成。
    '',
    `Global tool index (${numbering.size} tools):`,
    renderNumberedTable(numbering),
    '',
  ]

  // 技能编号：rows 顺序 × 每模式技能顺序（skills.list() 返回序），首现发号。
  const skillRows = rows.filter((row) => row?.live === true && Array.isArray(row.skills))
  const skillNumber = new Map()
  for (const row of skillRows) {
    for (const raw of row.skills) {
      const name = String(raw)
      if (!skillNumber.has(name)) skillNumber.set(name, skillNumber.size + 1)
    }
  }
  if (skillNumber.size > 0) {
    lines.push(`Skill index (${skillNumber.size}):`)
    lines.push(renderSkillTable(skillNumber))
    lines.push('')
  }

  // 工具优先（用户要求）：**不输出任何 mode 行**。模式由 blackpig_query({match})
  // 依据结构化快照程序化选择；展示文本只给全局编号表 + 技能索引 + 工具注记。
  // 编号分配逻辑（A 规则）保持原样，仅渲染面不再逐行暴露模式短码/区间。

  return { text: lines.join('\n'), degraded }
}

/**
/**
 * 可用模式 id 列表：排除非对象行、空 id、自己、以及 broken 行。
 *
 * `knownIds()` 与 `presetUnusable()` 原来各写一份逐字相同的 filter+map 链，抽成这一份。
 *
 * @param rows - `registry.list()` 的返回值。
 * @param selfId - 本模式自己的 id（列出自己没有意义）。
 * @returns `string[]`。
 */
function usableIds(rows, selfId) {
  return rows
    .filter((row) => row !== null && typeof row === 'object')
    .filter((row) => typeof row.id === 'string' && row.id !== '' && row.id !== selfId)
    .filter((row) => !(typeof row.broken === 'string' && row.broken !== ''))
    .map((row) => row.id)
}

/**
 * 把本部署的递归预算写进 `request`（`delegate()` 用它带上深度，深度本身由宿主裁决）。
 *
 * 判据（与上游 tool-subagent 同形）：只透传整数且 `>= 0` —— 0 是宿主「禁止再派」的硬顶，
 * 必须照传（旧 `> 0` 判据会把 0 当无值过滤掉，等于绕过调用方设定的递归硬顶）；
 * NaN / -1 / Infinity / 非数字不写进 request（宿主的 maxDepth=NaN 会被序列化成 null）；
 * undefined 不传，保持宿主默认。解析失败同样不带，让服务用默认值。
 *
 * @param request - 即将交给 `startActivation` 的请求对象（原地赋值）。
 * @param subagents - 带 `resolveMaxDepth()` 的服务。
 */
function applyMaxDepth(request, subagents) {
  try {
    const maxDepth = subagents.resolveMaxDepth?.()
    if (Number.isInteger(maxDepth) && maxDepth >= 0) request.maxDepth = maxDepth
  } catch {
    // 解析不了就不带，让服务用默认值。
  }
}

// ── 批二①：brief 三段校验 ─────────────────────────────────────────────────────
//
// 为什么在工具入参处拦：`blackpig_start_task` 的 description 自己就写着「worker 看不到
// 本对话」，但模型仍会把「见上」「接着做」这种 brief 派出去 —— worker 拿一句无法执行
// 的话空烧一整轮，而大脑那边只看到「已派活」。三行标签的成本远低于一次白烧。
//
// 判据**故意宽**（宁漏不误杀）：正文里出现 TASK / INPUT / OUT 三个词（大小写不限，
// `TASK:` / `**TASK**` / `TASK<换行>` / `- TASK` / `## TASK` / `TASK：` 全部命中）
// 就算结构在。任何形状检查（必须独占一行、必须带冒号、必须按顺序）都会误杀真实
// brief —— 那是比漏拦更坏的错。

/** 三段标签的判据表：`[标签名, 宽松正则]`。 */
const BRIEF_LABELS = [
  ['TASK', /\bTASKS?\b/i],
  ['INPUT', /\bINPUTS?\b/i],
  ['OUT', /\bOUT(?:PUT)?S?\b/i],
]

/**
 * 缺哪几段。
 *
 * 纯函数、不读 ctx：`blackpig_start_task`（prompt）与 `blackpig_send_to_subagent`（message）
 * 共用这一份判据，两处各写一个正则必然会漂。
 *
 * @param text - 要派出去的正文。
 * @returns {string[]} 缺的标签名（`[]` = 三段齐全）。
 */
export function briefGaps(text) {
  if (typeof text !== 'string') return BRIEF_LABELS.map(([label]) => label)
  return BRIEF_LABELS.filter(([, pattern]) => !pattern.test(text)).map(([label]) => label)
}

// ── 按 INPUT 路径相关性的复用闸（2026-12-06）─────────────────────────────────
//
// `briefGaps()` 故意宽（只查三个标签词在不在，不约束 INPUT 格式）—— 这里**不改它**，
// 只在旁边加一条机器可解析的 INPUT 路径抽取：把 INPUT/INPUTS 段里写出来的绝对路径
// 解析出来，供 `relatedWorkersOf()` 与 worklog 的路径历史做**方向敏感**的相关性判定
// （`recordHitsInput()`，2026-12-06 从双向前缀匹配改过来）。
// 段里有内容却一条合法绝对路径都抽不到 ⇒ 调用方给出结构化拒 `input-paths-unparseable`
// （worker 看不到本对话，含糊的「见上」派出去就是白烧一轮）；空 INPUT 段（只有标签、
// 没内容）或整段没写路径 ⇒ 返回 `[]`，视为空集、放行、走旧闸 —— 不误伤描述类 brief。

/** INPUT 标签行：`^\s*(?:[-*#]+\s*)?INPUTS?\s*[:：]?`（大小写不敏感）。 */
const BRIEF_INPUT_LABEL_RE = /^\s*(?:[-*#]+\s*)?INPUTS?\s*[:：]?/i
/** 下一个 TASK / OUT 标签行（INPUT 段到此为止）。 */
const BRIEF_SECTION_END_RE = /^\s*(?:[-*#]+\s*)?(?:TASKS?|OUT(?:PUT)?S?)\s*[:：]?/i
/**
 * 一条行里出现的绝对路径：`X:\...` 或 `/...`，可带引号 / 反引号包裹，行内可多条。
 * 只认绝对路径（相对路径在 brief 里没有可信 cwd，猜比不记糟）。
 */
const BRIEF_ABS_PATH_RE = /(?:`([^`]+)`|"([^"]+)"|'([^']+)'|([^\s`"',;]+))/g

/**
 * 从 brief 的 INPUT 段抽取绝对路径（规范化 + 小写去重）。
 *
 * @param brief - 完整未截断的 brief 原文。
 * @returns {string[]} 绝对路径数组（小写、去重）；解析不到返回 `[]`。
 */
export function inputPathsOf(brief) {
  if (typeof brief !== 'string' || brief === '') return []
  const lines = brief.split(/\r?\n/)
  const inSection = []
  let collecting = false
  for (const line of lines) {
    if (BRIEF_INPUT_LABEL_RE.test(line)) {
      collecting = true
      // 标签行冒号后面若还有内容，也算段内（INPUT: C:\a\file.md 这种一行写法）。
      inSection.push(line.replace(BRIEF_INPUT_LABEL_RE, ''))
      continue
    }
    if (collecting && BRIEF_SECTION_END_RE.test(line)) break
    if (collecting) inSection.push(line)
  }
  if (inSection.length === 0) return []
  const seen = new Set()
  const out = []
  for (const text of inSection) {
    BRIEF_ABS_PATH_RE.lastIndex = 0
    for (const match of text.matchAll(BRIEF_ABS_PATH_RE)) {
      const raw = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? '').trim()
      if (raw === '') continue
      if (!/^[A-Za-z]:[\\/]|^\//.test(raw)) continue
      const normalized = absolutePath(raw, '')
      if (normalized === '') continue
      const key = normalized.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(key)
    }
  }
  return out
}

/** INPUT 段里表示「没有输入文件」的占位词（视为空集，放行）。 */
const BRIEF_INPUT_NONE_RE = /^\s*(?:none|no\s*input|n\/?a|无(?:输入)?|没有|不涉及|-+)\s*[。.!！]?\s*$/i
/**
 * INPUT 段是否有实质内容（非空、且不是「无输入」占位词）。
 *
 * 与 `inputPathsOf()` 配套：段为空 / 只写 `none` / `无` 之类占位词 ⇒ false（空集放行）；
 * 段里有实质内容却解析不出绝对路径 ⇒ true，调用方出 `input-paths-unparseable`。
 * 「纯描述类 brief」由空 INPUT 段 / none 占位词放行，不在这里开口子。
 *
 * @param brief - 完整 brief 原文。
 * @returns {boolean}
 */
export function hasInputSectionWithContent(brief) {
  if (typeof brief !== 'string' || brief === '') return false
  const content = []
  let collecting = false
  for (const line of brief.split(/\r?\n/)) {
    if (BRIEF_INPUT_LABEL_RE.test(line)) {
      collecting = true
      const rest = line.replace(BRIEF_INPUT_LABEL_RE, '').trim()
      if (rest !== '') content.push(rest)
      continue
    }
    if (collecting && BRIEF_SECTION_END_RE.test(line)) break
    if (collecting && line.trim() !== '') content.push(line.trim())
  }
  if (content.length === 0) return false
  // 全是「无输入」占位词 ⇒ 没有路径意图，放行。
  if (content.every((line) => BRIEF_INPUT_NONE_RE.test(line))) return false
  // INPUT 段有实质内容就算「有路径意图」：一条绝对路径都抽不到 ⇒ input-paths-unparseable。
  // 「纯描述类 brief」由空 INPUT 段 / none 占位词放行，不在这里开口子。
  return true
}

/**
 * 三段校验的拒绝文案 + **可执行**修法（两处调用点共用，避免文案漂移）。
 *
 * @param missing - `briefGaps()` 的返回值。
 * @returns {{ code: string, message: string, nextAction: string }}
 */
export function briefRefusal(missing) {
  const list = Array.isArray(missing) && missing.length > 0 ? missing.join('、') : 'TASK、INPUT、OUT'
  return {
    code: 'brief-not-structured',
    message:
      `your brief is missing ${list}. The worker cannot see this conversation; add three lines:` +
      '`TASK:` what to do / `INPUT:` one absolute path per line (or `none`) / ' +
      '`OUT:` pick one — action only (≤3 lines), conclusion only (≤report_limit.max_lines lines + evidence), or relay (write to a temp area it owns; report only the path + ≤5-line summary). ' +
      '`report_limit` is required; the worker receives a REPORT LIMIT line in its task text.',
    nextAction:
      `add the missing ${list} section(s) to the same brief (one per line), then resend this exact call:` +
      '`TASK: <what this job must do>` / `INPUT: <absolute file paths to read, one per line, or none>` / ' +
      '`OUT: pick one — action only (≤3 lines) / conclusion only (≤report_limit.max_lines lines + evidence) / relay (temp area it owns; report only the path + ≤5-line summary)`, ' +
      'with `report_limit: { max_lines, max_chars }` (the worker gets a REPORT LIMIT line).',
  }
}

// ── bp-schedule：reasoning_effort 的共享判据（两个派活工具共用）──
// report_mode 已按契约删除：首次派活与 blackpig_send_to_subagent 都不再暴露该参数。

/**
 * 宽松取可选服务：`ctx.get(name)` 对未 inject 的服务会抛错，compat 里同样的
 * 做法是优先 `ctx.reflect.get(name, false)`。取不到一律回 undefined（调用方据此
 * 给出可读拒绝，不静默放行）。
 *
 * @param ctx - 插件上下文。
 * @param serviceName - 服务名。
 * @returns 服务实例或 undefined。
 */
export function looseServiceOf(ctx, serviceName) {
  try {
    const reflect = ctx?.reflect
    if (reflect !== undefined && reflect !== null && typeof reflect.get === 'function') {
      const service = reflect.get(serviceName, false)
      if (service !== undefined && service !== null) return service
    }
  } catch {
    // 反射读失败 ⇒ 再试 ctx.get。
  }
  try {
    const service = typeof ctx?.get === 'function' ? ctx.get(serviceName) : undefined
    if (service !== undefined && service !== null) return service
  } catch {
    // 未 inject 的服务会抛错 ⇒ 当它不可用。
  }
  return undefined
}

/**
 * 读「实际模型」可选的 reasoning 档位（宿主 rc4：`llm.resolveModelInfo`）。
 *
 * 三态必须分清：
 *   · `ok:true, efforts:[]`  ⇒ 模型明确没有 reasoning 档位（省略 effort）；
 *   · `ok:true, efforts:[..]` ⇒ 档位列表（多档必须显式选真实 id）；
 *   · `ok:false`              ⇒ **目录读不到**（服务缺失 / 解析抛错 / 回读非对象），
 *     绝不冒充「无档」。
 *
 * @param ctx - 插件上下文。
 * @param provider - 实际 provider（opaque，不归一）。
 * @param model - 实际 model（opaque，不归一）。
 * @param signal - 取消信号。
 * @returns `Promise<{ok:true, efforts:Array<{id:string,name?:string}>, defaultEffort?:string} | {ok:false, code:string, message:string}>`。
 */
export async function modelEffortCatalogOf(ctx, provider, model, signal) {
  if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') {
    return {
      ok: false,
      code: 'model-unknown',
      message: 'the actual provider/model is unknown, so reasoning_effort cannot be validated. Nothing was dispatched or sent.',
    }
  }
  const llm = looseServiceOf(ctx, 'llm')
  if (llm === undefined || typeof llm.resolveModelInfo !== 'function') {
    return {
      ok: false,
      code: 'effort-catalog-unavailable',
      message:
        `could not read model info for ${provider}/${model}: the llm.resolveModelInfo service is unavailable. ` +
        'This is a lookup failure, NOT proof that the model has no reasoning efforts; retry when the model catalog is readable. ' +
        'Nothing was dispatched or sent.',
    }
  }
  let info
  try {
    info = await llm.resolveModelInfo(provider, model, signal)
  } catch (error) {
    return {
      ok: false,
      code: 'effort-catalog-unavailable',
      message:
        `could not resolve model info for ${provider}/${model}: ` +
        (error instanceof Error ? error.message : String(error)) +
        '. This is a lookup failure, NOT proof that the model has no reasoning efforts; retry when the model catalog is readable. ' +
        'Nothing was dispatched or sent.',
    }
  }
  if (info === null || typeof info !== 'object') {
    return {
      ok: false,
      code: 'effort-catalog-unavailable',
      message:
        `the model-info lookup for ${provider}/${model} returned no usable metadata (lookup failure, not proof of zero efforts). ` +
        'Nothing was dispatched or sent.',
    }
  }
  const reasoning = info.reasoning
  if (reasoning === undefined || reasoning === null) return { ok: true, efforts: [], defaultEffort: undefined }
  const rawEfforts = Array.isArray(reasoning.efforts) ? reasoning.efforts : []
  const efforts = []
  const seen = new Set()
  for (const item of rawEfforts) {
    if (item === null || typeof item !== 'object') continue
    if (typeof item.id !== 'string' || item.id === '' || seen.has(item.id)) continue
    seen.add(item.id)
    efforts.push({ id: item.id, ...(typeof item.name === 'string' && item.name !== '' ? { name: item.name } : {}) })
  }
  const defaultEffort = typeof reasoning.defaultEffort === 'string' && reasoning.defaultEffort !== ''
    ? reasoning.defaultEffort
    : undefined
  return { ok: true, efforts, defaultEffort }
}

/**
 * 按档位数判一次 reasoning_effort 选择。
 *
 * 规则：多档 ⇒ 必须给真实 id（不自动、不静默降档）；单档 ⇒ 可省略（省略=该档）；
 * 无档 ⇒ 必须省略；错误里列出可选值（真实 id，opaque 逐字比较）。
 *
 * @param catalog - `modelEffortCatalogOf()` 的成功结果。
 * @param rawEffort - 原始参数（未给 = undefined / null）。
 * @returns `{ok:true, effort:string|undefined} | {ok:false, code:string, message:string}`。
 */
export function judgeEffortChoice(catalog, rawEffort) {
  const efforts = Array.isArray(catalog?.efforts) ? catalog.efforts : []
  const ids = efforts.map((effort) => effort.id)
  const listed = ids.length > 0 ? ids.join(', ') : '(none)'
  const provided = rawEffort !== undefined && rawEffort !== null && rawEffort !== ''
  if (provided && typeof rawEffort !== 'string') {
    return {
      ok: false,
      code: 'reasoning-effort-invalid',
      message: `reasoning_effort must be a string effort id; allowed values: ${listed}. Nothing was dispatched or sent.`,
    }
  }
  const value = provided ? rawEffort : ''
  if (ids.length === 0) {
    if (value !== '') {
      return {
        ok: false,
        code: 'reasoning-effort-not-supported',
        message:
          `this model exposes no reasoning efforts; omit reasoning_effort (received ${JSON.stringify(value)}). ` +
          'Nothing was dispatched or sent.',
      }
    }
    return { ok: true, effort: undefined }
  }
  if (ids.length === 1) {
    if (value === '') return { ok: true, effort: undefined }
    if (value !== ids[0]) {
      return {
        ok: false,
        code: 'reasoning-effort-invalid',
        message:
          `reasoning_effort ${JSON.stringify(value)} is not a real effort id of this model; allowed values: ${listed}. ` +
          'Nothing was dispatched or sent.',
      }
    }
    return { ok: true, effort: ids[0] }
  }
  if (value === '') {
    return {
      ok: false,
      code: 'reasoning-effort-required',
      message:
        `this model exposes several reasoning efforts: pass reasoning_effort explicitly with one real id ` +
        `(no automatic default, no silent downgrade). Allowed values: ${listed}. Nothing was dispatched or sent.`,
    }
  }
  if (!ids.includes(value)) {
    return {
      ok: false,
      code: 'reasoning-effort-invalid',
      message:
        `reasoning_effort ${JSON.stringify(value)} is not a real effort id of this model; allowed values: ${listed}. ` +
        'Nothing was dispatched or sent.',
    }
  }
  return { ok: true, effort: value }
}

/**
 * 请求的档位与当前是否同档（同档且空闲 ⇒ 免切换）。
 *   · 未请求（undefined）⇒ true；
 *   · 无档模型 ⇒ false（判据已挡）；
 *   · 单档模型 ⇒ 请求值就是那一档 ⇒ true；
 *   · 多档 ⇒ 与「当前显式档 ?? 模型默认档」比较。
 */
export function effortIsSame(catalog, currentEffort, requested) {
  if (requested === undefined) return true
  const efforts = Array.isArray(catalog?.efforts) ? catalog.efforts : []
  if (efforts.length === 0) return false
  if (efforts.length === 1) return requested === efforts[0].id
  const effective = typeof currentEffort === 'string' && currentEffort !== ''
    ? currentEffort
    : (typeof catalog?.defaultEffort === 'string' ? catalog.defaultEffort : undefined)
  return requested === effective
}

/**
 * 一个选择当前实际生效的档位（显式档优先，否则模型默认档）。
 * @returns 档位 id 或 undefined（无档 / 模型无默认档）。
 */
export function effectiveEffortOf(selection, catalog) {
  if (typeof selection?.reasoningEffort === 'string' && selection.reasoningEffort !== '') return selection.reasoningEffort
  if (typeof catalog?.defaultEffort === 'string' && catalog.defaultEffort !== '') return catalog.defaultEffort
  return undefined
}

/** 一个选择对象的安全归一（只认 provider/model 非空字符串 + 可选非空 effort）。 */
function effortSelectionOf(value) {
  if (value === null || typeof value !== 'object') return null
  const provider = typeof value.provider === 'string' ? value.provider : ''
  const model = typeof value.model === 'string' ? value.model : ''
  if (provider === '' || model === '') return null
  return {
    provider,
    model,
    ...(typeof value.reasoningEffort === 'string' && value.reasoningEffort !== ''
      ? { reasoningEffort: value.reasoningEffort }
      : {}),
  }
}

/**
 * 读一个既有 worker 本身的状态与模型（只读，不唤醒、不改任何东西）。
 *   · 活 agent：`ctx.agents.get(childId)` 的 `model.current()`、`status`、`inbox.nextTurn` / `inbox.nextStep`；
 *   · 冷会话：`sessionQuery.observeSession(childId)` 的 `projections.values.modelSelection.next ?? lastUsed`
 *     与 `inbox['next-turn']` / `inbox['next-step']`。
 * 两路都读不到 ⇒ `ok:false`（未知状态不猜）。
 *
 * @returns `{ok:true, source:'live-agent'|'cold-observation', selection:object|null, running:boolean, pending:boolean}`
 *          或 `{ok:false, code:'model-state-unknown', message:string}`。
 */
export async function inspectChildModel(ctx, childId, signal) {
  if (typeof childId !== 'string' || childId === '') {
    return { ok: false, code: 'model-state-unknown', message: 'the target worker id is empty; nothing was sent.' }
  }
  const agents = looseServiceOf(ctx, 'agents')
  let live
  try {
    live = typeof agents?.get === 'function' ? agents.get(childId) : undefined
  } catch {
    live = undefined
  }
  if (live !== undefined && live !== null) {
    let status
    try { status = live.status } catch { status = undefined }
    if (status !== 'running' && status !== 'idle') {
      return {
        ok: false,
        code: 'model-state-unknown',
        message: `the live worker ${childId} did not report a readable status, so its busy/idle state is unknown. Nothing was sent.`,
      }
    }
    let raw
    try { raw = typeof live.model?.current === 'function' ? live.model.current() : undefined; } catch { raw = undefined; }
    // bp-schedule 修（队列）：inbox 读不到 / 抛错 / 不完整 ⇒ 未知（不是「空队列」）。
    // 旧实现把读取失败塌成 nextTurn=0/nextStep=0，会把「可能有排队输入」判成空闲，
    // 进而允许调档或真实派活。现在 fail closed：未知 ⇒ 不调档、不真实派活、不发送。
    let nextTurn
    let nextStep
    try {
      const inbox = live.inbox
      if (inbox === null || typeof inbox !== 'object'
        || !Array.isArray(inbox.nextTurn) || !Array.isArray(inbox.nextStep)) {
        return {
          ok: false,
          code: 'model-state-unknown',
          message:
            `the live worker ${childId} exposes no readable inbox queues (nextTurn/nextStep), so pending input is unknown. ` +
            'Nothing was switched, sent or dispatched.',
        }
      }
      nextTurn = inbox.nextTurn.length
      nextStep = inbox.nextStep.length
    } catch (error) {
      return {
        ok: false,
        code: 'model-state-unknown',
        message:
          `reading the inbox of live worker ${childId} failed (` +
          (error instanceof Error ? error.message : String(error)) +
          '), so pending input is unknown. Nothing was switched, sent or dispatched.',
      }
    }
    return {
      ok: true,
      source: 'live-agent',
      selection: effortSelectionOf(raw),
      running: status === 'running',
      pending: nextTurn + nextStep > 0,
    }
  }
  const query = looseServiceOf(ctx, 'sessionQuery')
  if (query === undefined || typeof query.observeSession !== 'function') {
    return {
      ok: false,
      code: 'model-state-unknown',
      message:
        `worker ${childId} is not live and sessionQuery.observeSession is unavailable, so its model, status and ` +
        'pending input are unknown. Nothing was sent.',
    }
  }
  let lease
  try {
    lease = await query.observeSession(childId, {
      projectionMode: 'all',
      ...(signal === undefined ? {} : { signal }),
    })
  } catch (error) {
    return {
      ok: false,
      code: 'model-state-unknown',
      message:
        `worker ${childId} could not be observed: ` + (error instanceof Error ? error.message : String(error)) +
        '; its model, status and pending input are unknown. Nothing was sent.',
    }
  }
  try {
    const values = lease?.projections?.values
    const selectionState = values?.modelSelection
    if (selectionState === null || typeof selectionState !== 'object') {
      return {
        ok: false,
        code: 'model-state-unknown',
        message:
          `the cold observation of worker ${childId} carried no modelSelection projection, so its model and pending ` +
          'state are unknown. Nothing was switched, sent or dispatched.',
      }
    }
    const inbox = values?.inbox
    if (inbox === null || typeof inbox !== 'object'
      || !Array.isArray(inbox['next-turn']) || !Array.isArray(inbox['next-step'])) {
      return {
        ok: false,
        code: 'model-state-unknown',
        message:
          `the cold observation of worker ${childId} carried no complete inbox projection (next-turn/next-step), so ` +
          'pending input is unknown. Nothing was switched, sent or dispatched.',
      }
    }
    const selection = effortSelectionOf(selectionState.next ?? selectionState.lastUsed)
    const nextTurn = inbox['next-turn'].length
    const nextStep = inbox['next-step'].length
    return {
      ok: true,
      source: 'cold-observation',
      selection,
      running: false,
      pending: nextTurn + nextStep > 0,
    }
  } finally {
    try { lease?.[Symbol.dispose]?.() } catch { /* release only */ }
  }
}

// ── bp-schedule 修（队列）：按完整 childId 的跨入口互斥（inspect → select → send）──
//
// 同一个 child 会被两条入口并存地操作：`blackpig_start_task` 的 reuseId 分支
// 与 `blackpig_send_to_subagent`。两入口都做「读最新状态 → 需要时 selectModel →
// send」，并发时后到者可能按旧状态选档（对同一 worker 错档）。这里用一张进程内、
// 以**完整 childId** 为键的占位表（Symbol.for 让两个模块实例共享同一张表），在
// 任何选档/状态读取之前同步占用；非阻塞：已被占用 ⇒ 明确冲突、不排队不暗排；
// 所有退出（return / throw / 取消）都由调用方 finally 释放。
const CHILD_EFFORT_LOCKS_KEY = Symbol.for('dsh-blackpig-mode:child-effort-locks:v1')
const CHILD_EFFORT_LOCK_STALE_MS = 15 * 60 * 1000

function childEffortLocks() {
  let locks = globalThis[CHILD_EFFORT_LOCKS_KEY]
  if (!(locks instanceof Map)) {
    locks = new Map()
    globalThis[CHILD_EFFORT_LOCKS_KEY] = locks
  }
  return locks
}

/**
 * 试占一个 child 的选档/发送临界区。同步、原子（单线程）；不等待。
 *
 * @param childId - 完整 childSessionId（不接受前缀）。
 * @returns 释放函数；已被占用（或 id 不合法）返回 null。
 */
export function acquireChildEffortLock(childId) {
  if (typeof childId !== 'string' || childId === '') return null
  const locks = childEffortLocks()
  const now = Date.now()
  // 兜底：极少数情况下调用方没走到 finally（进程级中断等），陈旧占位不会永久堵死。
  for (const [id, at] of locks) {
    if (typeof at !== 'number' || now - at > CHILD_EFFORT_LOCK_STALE_MS) locks.delete(id)
  }
  if (locks.has(childId)) return null
  locks.set(childId, now)
  let released = false
  return () => {
    if (released) return
    released = true
    if (locks.get(childId) === now) locks.delete(childId)
  }
}

/**
 * 一行给模型看的短描述：`model <provider>/<model>; efforts=...; current=...`。
 * 不读、不输出任何消息正文。目录读不到 ⇒ 空串（调用方不印假信息）。
 */
export async function describeEffortBrief(ctx, selection, signal) {
  const chosen = effortSelectionOf(selection)
  if (chosen === null) return ''
  const catalog = await modelEffortCatalogOf(ctx, chosen.provider, chosen.model, signal)
  if (catalog.ok !== true) return ''
  const ids = catalog.efforts.map((effort) => effort.id)
  const head = `model ${chosen.provider}/${chosen.model}`
  if (ids.length === 0) return `${head}; efforts=none (omit reasoning_effort)`
  const current = typeof chosen.reasoningEffort === 'string' && chosen.reasoningEffort !== ''
    ? chosen.reasoningEffort
    : catalog.defaultEffort
  return `${head}; efforts=${ids.join('|')}; current=${typeof current === 'string' && current !== '' ? current : 'default'}`
}

/**
 * 调用方「下一次新派」实际会用到的模型与档位（根覆盖优先，否则正常继承）。
 * 只用于 match / 候选回执里的简短提示；读不到 ⇒ 空串。
 */
export async function describeCallerEffortBrief(ctx, sender, signal) {
  if (sender === null || sender === undefined) return ''
  let callerSessionId = ''
  try { callerSessionId = callerSessionIdsOf(sender)[0] ?? '' } catch { callerSessionId = '' }
  let isRoot = true
  try { isRoot = callerIsRoot(sender) } catch { isRoot = true }
  const effective = await effectiveNewDelegateSelection(ctx, { parent: sender, callerSessionId, callerIsRoot: isRoot })
  if (effective.ok !== true) return ''
  const brief = await describeEffortBrief(ctx, effective.selection, signal)
  if (brief === '') return ''
  // 用户选定的「子代理思考强度上限」（没有就不印）：一行提醒，省得模型先撞
  // `effort-ceiling-exceeded`。上限的来源与判据只在 `blackpig-effort-ceiling.mjs`。
  try {
    const ceiling = await readCallerEffortCeiling(ctx, { agent: sender, sessionId: callerSessionId, signal })
    if (ceiling.ceiling !== null) {
      return `${brief}; ceiling=${ceiling.ceiling.effort} (the user's cap for child reasoning strength - do not pass an effort above it)`
    }
  } catch {
    // 读不到上限 ⇒ 只印原来的提示（上限判定自己会在派活那一刻再读一次）。
  }
  return brief
}

/**
 * 一个既有 worker 的模型与档位短描述（候选 / near 查询用）。
 * 默认只读活 agent（零额外冷读）；`allowCold: true` 时冷会话才走一次观察。
 */
export async function describeWorkerEffortBrief(ctx, childId, signal, options = {}) {
  const agents = looseServiceOf(ctx, 'agents')
  let live
  try { live = typeof agents?.get === 'function' ? agents.get(childId) : undefined; } catch { live = undefined; }
  if (live !== undefined && live !== null) {
    let raw
    try { raw = typeof live.model?.current === 'function' ? live.model.current() : undefined; } catch { raw = undefined; }
    const selection = effortSelectionOf(raw)
    if (selection === null) return ''
    return describeEffortBrief(ctx, selection, signal)
  }
  if (options.allowCold !== true) return ''
  const state = await inspectChildModel(ctx, childId, signal)
  if (state.ok !== true || state.selection === null) return ''
  return describeEffortBrief(ctx, state.selection, signal)
}

// ── 批二②：`task` 标签 + 派发去重 ─────────────────────────────────────────────
//
// 「同一件事派两个工人」在黑猪里是最贵的一种重复：两份并行工作、两倍 token，
// 而汇报都写着完成。判据用**调用方给的标签**（`task`），不是语义相似度 ——
// 相似度判据（desc / prompt 像不像）已在 2026-11-24 的复核里被否掉
// （I7：上下文重叠 ≠ 任务相似），这里不重开那个口子。
//
// 状态放 `globalThis[Symbol.for(...)]`：进程内、不进磁盘。用 globalThis 是因为同一
// 进程里 preset scope 可能 apply 多次（HMR），而「这个 slug 现在归谁」是全局事实；
// 用 `Symbol.for` 是因为它不进 JSON、也不会和别的插件撞键。

/** 派活去重表的进程内键。 */
export const DISPATCH_CLAIMS_KEY = Symbol.for('dsh-blackpig-mode:dispatch-claims:v1')

/** 去重记录 TTL 兜底（默认 1 小时）：`agent/disposed` 漏了也不会永久占住一个 slug。 */
export const DEFAULT_DISPATCH_TTL_MS = 3600000

/** 需求原文用 `DASH_DISPATCH_TTL_MS` 指这个常量，保留同名导出以便对表。 */
export const DASH_DISPATCH_TTL_MS = DEFAULT_DISPATCH_TTL_MS

/** TTL 覆盖用的环境变量名（验证时调短）。 */
export const DISPATCH_TTL_ENV = 'DSH_BLACKPIG_DISPATCH_TTL_MS'

/** 归一化后的 `task` 标签长度上限。 */
export const TASK_SLUG_MAX = 64

/**
 * 取（或建）进程内的派活去重表。
 *
 * 形状固定 `{ claims: Map<key, { childSessionId, at, done }> }`；别处留下形状不对的
 * 同名属性就重建 —— 半损坏的状态比空状态更危险（可能让某个 slug 永远判成「有主」）。
 *
 * @returns {{ claims: Map<string, { childSessionId: string, at: number, done: boolean }> }}
 */
function dispatchClaimsState() {
  const bag = globalThis
  let current = bag[DISPATCH_CLAIMS_KEY]
  if (
    current === undefined ||
    current === null ||
    typeof current !== 'object' ||
    !(current.claims instanceof Map)
  ) {
    current = { claims: new Map() }
    bag[DISPATCH_CLAIMS_KEY] = current
  }
  return current
}

/**
 * 把 `task` 归一化成 tag 化 slug。
 *
 * 顺序固定：小写 → 空白换 `-` → 只留 `[a-z0-9._-]` → 去首尾 `-` → 截到 64。
 * 先换空白再过滤，`fix parser bug` 才得到 `fix-parser-bug` 而不是 `fixparserbug`。
 * 归一化后为空（全非法字符 / 只有空白的中文标签）由调用方拒 `task-invalid`。
 *
 * @param raw - 调用方给的 `task`。
 * @returns {string} slug；非法则为空串。
 */
/**
 * 派活成功后自动把清单条目置 checking（item6）。只在真实成功回执后调用：
 * 台账已登记（item3）、worker 仍 running 时才置；已结算 worker 绝不复活。
 * 失败/被拒路径不调用本函数；重复调用幂等（applyUpdates 对 running 条目是同状态重写）。
 */
function autoCheckingOnDispatch(ownerSessionId, questionId, childId, warn = () => {}) {
  if (ownerSessionId === '' || questionId === '') return
  try {
    const item = questionItemOf(ownerSessionId, questionId)
    const worker = Array.isArray(item?.workers)
      ? item.workers.find((w) => w?.childSessionId === childId)
      : undefined
    if (worker === undefined || worker.status !== QUESTION_WORKER_RUNNING) return
    applyUpdates(ownerSessionId, [{ id: questionId, status: 'checking', childSessionId: childId }], 0)
  } catch (error) {
    warn('auto-marking the item checking after dispatch failed; the dispatch itself succeeded. Underlying error: ' +
      (error instanceof Error ? error.message : String(error)))
  }
}

export function normalizeTaskSlug(raw) {
  if (typeof raw !== 'string') return ''
  return raw
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
    .slice(0, TASK_SLUG_MAX)
}

/**
 * 读一个 agent 的会话 id（`session.id`，兜 `agent.id`），全程兜错。
 *
 * 两次读取各自兜错：disposed 时 `session` 可能已被拆掉，`id` 也可能是 throwing getter。
 * 与 `subtalk.mjs` 的 `agentScopeKeyOf()` 同一口径（子会话里两者一般同名）。
 *
 * @param agent - 宿主 agent 对象。
 * @returns {string|undefined}
 */
function sessionIdOfAgent(agent) {
  try {
    const sessionId = agent?.session?.id
    if (typeof sessionId === 'string' && sessionId !== '') return sessionId
  } catch {
    // 读 session.id 抛错，继续试 agent.id。
  }
  try {
    const agentId = agent?.id
    if (typeof agentId === 'string' && agentId !== '') return agentId
  } catch {
    // 连 agent.id 都读不出：调用方按「没有身份」处理。
  }
  return undefined
}

/**
 * 读调用方的会话头（读不到返回 undefined；不抛）。
 *
 * @param agent - 宿主 agent 对象。
 * @returns 会话头对象或 undefined。
 */
function callerHeaderOf(agent) {
  try {
    const header = agent?.session?.header
    return header !== null && typeof header === 'object' ? header : undefined
  } catch {
    return undefined
  }
}

/**
 * 调用方是不是**根会话（协调者）**。
 *
 * 判据按可靠性排序：
 *   ① `header.delegationDepth` 是数字 ⇒ 只有 `0` 是 root（这是宿主持久化的权威字段）；
 *   ② 有 `parentSession` / `parentId` ⇒ 不是 root；
 *   ③ `header.origin === 'subagent'` ⇒ 不是 root；
 *   ④ 头读不到 / 没有任何子会话标记 ⇒ **按 root 处理（fail closed）**：
 *      宁可让一个身份不明的调用方补 `question`，也不要让协调者绕过硬闸。
 *
 * @param agent - 宿主 agent 对象。
 * @returns 是否 root。
 */
function callerIsRoot(agent) {
  const header = callerHeaderOf(agent)
  if (header === undefined) return true
  if (typeof header.delegationDepth === 'number' && Number.isFinite(header.delegationDepth)) {
    return header.delegationDepth === 0
  }
  const parent = header.parentSession ?? header.parentId
  if (typeof parent === 'string' && parent !== '') return false
  if (header.origin === 'subagent') return false
  return true
}

/**
 * 调用方的直接父会话 id（`parentSession` 优先，旧字段 `parentId` 兜底）。
 *
 * @param agent - 宿主 agent 对象。
 * @returns 父会话 id 或 ''。
 */
function immediateParentOf(agent) {
  const header = callerHeaderOf(agent)
  if (header === undefined) return ''
  const parent = header.parentSession ?? header.parentId
  return typeof parent === 'string' ? parent : ''
}

/**
 * 三态存活判定：`alive` / `dead` / `unknown`（与 `blackpig-file-guard` 的同名判据同取向）。
 *
 * `unknown`（agents 服务取不到 / 读抛错）**不据此释放** —— 服务未就绪就把整张表清掉，
 * 正好会让去重在最需要它的窗口里失效。
 *
 * @param ctx - 插件上下文。
 * @param id - childSessionId。
 * @returns {'alive'|'dead'|'unknown'}
 */
function livenessOf(ctx, id) {
  let agents
  try {
    agents = ctx.get?.('agents')
  } catch {
    return 'unknown'
  }
  if (agents === undefined || agents === null || typeof agents.get !== 'function') return 'unknown'
  let live
  try {
    live = agents.get(id)
  } catch {
    return 'unknown'
  }
  return live === undefined || live === null ? 'dead' : 'alive'
}

/**
 * 解析去重 TTL：config 优先，其次环境变量，最后默认值。非法值一律回落（配置打错不抛）。
 *
 * @param config - `apply()` 收到的配置。
 * @returns {number} 毫秒。
 */
export function resolveDispatchTtl(config) {
  const fromConfig = config?.ttlMs
  if (Number.isInteger(fromConfig) && fromConfig > 0) return fromConfig
  let raw
  try {
    raw = process.env?.[DISPATCH_TTL_ENV]
  } catch {
    raw = undefined
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed)
  }
  return DEFAULT_DISPATCH_TTL_MS
}

/**
 * 每次判定前 prune：**过期且确认已不在活注册表**才释放。
 *
 * 为什么活着就不清（哪怕已超 TTL）：TTL 是「disposed 事件漏了」的兜底，不是占用上限。
 * 一个还活着的工人占着 slug 正是这个机制要的效果 —— 清掉它等于允许再派一个同样的活。
 *
 * @param stateBag - `dispatchClaimsState()`。
 * @param ctx - 插件上下文。
 * @param ttlMs - 本次判定的 TTL。
 * @param now - 本次判定的时刻。
 */
function pruneDispatchClaims(stateBag, ctx, ttlMs, now) {
  for (const [key, claim] of [...stateBag.claims]) {
    const at = typeof claim?.at === 'number' ? claim.at : 0
    if (now - at < ttlMs) continue
    if (livenessOf(ctx, claim?.childSessionId) === 'alive') continue
    stateBag.claims.delete(key)
  }
}

/**
 * 释放某个 childSessionId 名下的**全部**去重记录（`agent/disposed` 用）。
 *
 * @param stateBag - `dispatchClaimsState()`。
 * @param childSessionId - 被释放的子会话 id。
 * @returns {number} 释放条数。
 */
function releaseDispatchClaimsOf(stateBag, childSessionId) {
  let released = 0
  for (const [key, claim] of [...stateBag.claims]) {
    if (claim?.childSessionId === childSessionId) {
      stateBag.claims.delete(key)
      released += 1
    }
  }
  return released
}

// ── 派发路径台账已整段删除（批次 2，改动 13）────────────────────────────────
//
// 原来这里维护 `DISPATCH_PATHS_KEY` / `DISPATCH_PATHS_MAX_PER_SESSION` /
// `DISPATCH_PATH_PREFIX_MAX` / `DISPATCH_PATH_MIN_SEGMENTS`、`dispatchPathsState()`、
// `extractPathPrefixes()`、`prefixIsRelated()`、`pruneDispatchPaths()`、
// `releaseDispatchPathsOf()`、`overlapReminderFor()`、`rememberDispatchPaths()` 与
// `abbreviatePrefixForReceipt()`，唯一产出是回执里那行 `Overlap: worker …`。
//
// 为什么整段删：实测 120 次派活里它出现 16 次（13.3%），**改变模型行为 0 次**
// （16 次里有 0 次改用复用），却每次都要花字节和注意力。现在要看「谁碰过这条路径」
// 就去调 `blackpig_query({near: "<path>"})` —— 那里的名单更全、还带 ctx / label / status。
// 连带的 `abbreviatePrefixForReceipt()`（`Overlap:` 行的唯一使用者）一并删除；
// `agent/disposed` 里的 `releaseDispatchPathsOf(dispatchPathsState(), id)` 那行也删了。

// ── 复用台账 + 复用判定的诊断 ──────────────────────────────────────────────
//
// 批次 2（改动 13）：回执里的 `Overlap:` 与 `Reuse candidate:` 两行**已整段删除** ——
// 前者 16/120 次出现、改变行为 0 次；后者真实回执里 0 次触发。现在想「谁碰过这条路径」
// 或「某个 worker 最后说了什么」，走只读工具 `blackpig_query`（near / near:"*" / detail）。
// 下面留下的只有：派发台账（谁派的 / 什么活，供 `agent/disposed` 释放）。
//
// 复用省的是**时间**：实测 `blackpig_start_task` 回执到子会话第一次 write/edit 中位
// 108.6 秒，而把同一个工人唤醒继续干省掉这段「重新认路」。**文案不许写「省 X 秒」**
// —— 那是估算，不是实测于这一次。也不许写「省 token」（复用上下文更大，等效更贵）。
//
// ── 数据源：记账员（`blackpig-worklog.mjs`）─────────────────────────────────
// 上一版靠 `fs/observed`，只覆盖 `read` / `read_image`（约 1/3 调用）；shell 读、
// `grep` / `glob` 全不发事件。现在改读记账员落盘的
// `~/.dsh/blackpig-worklog/<sha256(childId)[0:16]>.json` —— 那是从子会话
// `session/event` 的 `tool/call` 直接采的，覆盖面接近全部（脚本内部读的文件仍是天花板）。
// 进程内只留一张 `childId → { callerSessionId, task, at }` 的派发台账（记「谁派的」），
// 路径本身一律从磁盘读 —— 重启后老工人的记录仍在，推荐不会因为重启就瞎掉。
//
// 台账落盘的上限（每工人 50 条 / 目录 2000 文件 / TTL 48h）在记账员那一侧，本模块只管读。

/** 派发台账的进程内键：`Map<childSessionId, { callerSessionId, task, at }>`。 */
export const DISPATCH_CALLERS_KEY = Symbol.for('dsh-blackpig-mode:dispatch-tasks:v1')

/** 记账目录名：与 `blackpig-worklog.mjs` 的 `WORKLOG_DIR_NAME` 逐字一致（两边不 import）。 */
const WORKLOG_DIR = join(homedir(), '.dsh', 'blackpig-worklog')

/**
 * 读一个工人的记账文件（`<sha256(childId)[0:16]>.json`）。
 *
 * **为什么在这里再写一份读逻辑，而不是 import `blackpig-worklog.mjs`**：那个模块挂在
 * **profile 层**，本模块挂在 preset 层；两者同名导出（都叫 `name` / `apply` / `inject`），
 * 一旦互相 import 就可能被 loader 当成同一模块重复挂载，把 profile 层的监听器装进
 * preset scope（那会让它只收到预设自己的事件 —— 恰是本模块要避免的）。
 * 所以这里只重复**一条只读的哈希+读文件**，两份都写死在注释里指向同一个文件名规则。
 *
 * @param childId - 子会话 id。
 * @returns {{ childId: string, task: string, items: Array<{ kind: string, path: string, at: number }>, updatedAt: number, ctxPct?: number } | null}
 */
function readWorklogOf(childId) {
  if (typeof childId !== 'string' || childId === '') return null
  try {
    const token = createHash('sha256').update(childId, 'utf8').digest('hex').slice(0, 16)
    const parsed = JSON.parse(readFileSync(join(WORKLOG_DIR, token + '.json'), 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return null
    if (typeof parsed.childId !== 'string' || parsed.childId === '') return null
    if (!Array.isArray(parsed.items)) parsed.items = []
    return parsed
  } catch {
    // 文件不存在 / 半截 JSON / 读盘失败 ⇒ 当没有记录（不推荐）。
    return null
  }
}

/**
 * 改动 11 的二级 ctx 来源：worklog 里由 `agent/disposed` 存下的最终 `ctxPct`。
 *
 * 只接受有限且落在 0–100 的数字；字段缺失 / 类型不对一律返回 `undefined`。
 * **未知不能折成 0**（否则会被当成「很空/合格」），所以这里绝不 `?? 0`。
 *
 * @param childId - 子会话 id。
 * @param record - 已读到的记录（调用方已有就复用；省略则现读）。
 * @returns {number | undefined}
 */
function worklogCtxPctOf(childId, record) {
  const known = record !== undefined ? record : (readWorklogOf(childId) ?? readWorklogRecord(childId))
  const pct = known?.ctxPct
  return typeof pct === 'number' && Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct : undefined
}

/**
 * 取（或建）进程内的派发台账。
 *
 * 形状固定为 `Map<childSessionId, { callerSessionId, task, at }>`；形状不对就重建 ——
 * 半损坏的状态比空状态更危险（与派发去重表同一取向）。这个 `Symbol.for` 键同时被
 * `blackpig-worklog.mjs` 读（它只取 `.task`），所以**两边形状必须一致**。
 *
 * @returns {Map<string, { callerSessionId: string, task: string, at: number }>}
 */
function dispatchCallersState() {
  const bag = globalThis
  let current = bag[DISPATCH_CALLERS_KEY]
  if (!(current instanceof Map)) {
    current = new Map()
    bag[DISPATCH_CALLERS_KEY] = current
  }
  return current
}

/**
 * 释放某个 childSessionId 的派发台账条目（`agent/disposed` 用）。
 *
 * 只清进程内这张表；记账员落盘的路径记录**不清** —— 它按自己的 48h TTL 走，
 * 重启后老工人的路径仍在（那正是复用推荐需要的）。
 *
 * @param childSessionId - 被释放的子会话 id。
 * @returns {boolean} 是否真的删掉了。
 */
function releaseDispatchCallerOf(childSessionId) {
  try {
    return dispatchCallersState().delete(childSessionId)
  } catch {
    return false
  }
}

/**
 * 读一个服务，**不经过 inject 检查**。
 *
 * `ctx.get(name)` 是「带 inject 检查的读法」：名字没写进本插件的 `inject` 就直接抛
 * `cannot get property "…" without inject`。`ctx.reflect.get(name, false)` 是宿主
 * 提供的「不需要 inject 的读法」，服务不存在时返回 `undefined`。
 *
 * 为什么本模块需要它：`agents`（判存活 / 取状态 / 取 session）与 `sessionProjections`
 * （读上下文占用）都只服务于**可选**的推荐行；把它们写进 `inject` 会让整个工具在
 * 缺服务时起不来 —— 为一行提示付这个代价不值。
 *
 * @param ctx - 插件上下文。
 * @param serviceName - 服务名。
 * @returns 服务实例或 `undefined`。
 */
// ── 黑猪树守卫（2027-01 越界修复）────────────────────────────────────────────
// 本模块挂在 blackpigmodel preset 上，`{ global: true }` 监听会收到别的树的会话。
// 只处理「确证属于黑猪树」的会话：自身或沿 header.parentSession 上溯的任一祖先
// preset 是 blackpigmodel / blackpig-worker；读不到 preset 一律当不是。
const BLACKPIG_TREE_PRESET_IDS = new Set(['blackpigmodel', 'blackpig-worker'])

// 已提交的切模式记录：session/event 里的 agent-preset/selected 是宿主投影的推进源。
// 投影服务不可用（或还没初始化）时它比 header.agentPreset 新 —— header 只是创建元数据。
const COMMITTED_PRESET_BY_SESSION = new Map()
const COMMITTED_PRESET_MAX = 4096

/** 记录一次已提交的 agent-preset/selected（读树判定时优先于 header）。 */
function noteCommittedPreset(sessionId, presetId) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  if (typeof presetId !== 'string' || presetId === '') return
  COMMITTED_PRESET_BY_SESSION.delete(sessionId)
  COMMITTED_PRESET_BY_SESSION.set(sessionId, presetId)
  if (COMMITTED_PRESET_BY_SESSION.size > COMMITTED_PRESET_MAX) {
    const oldest = COMMITTED_PRESET_BY_SESSION.keys().next().value
    if (oldest !== undefined) COMMITTED_PRESET_BY_SESSION.delete(oldest)
  }
}

/** 读一个 agent 的 preset id（agentPresets 活绑定优先，读不到退 header.agentPreset）。 */
function treePresetOfAgent(ctx, agent) {
  let presets
  try { presets = ctx?.get?.('agentPresets') } catch { presets = undefined }
  if (presets === undefined || presets === null) {
    try { presets = serviceNoInject(ctx, 'agentPresets') } catch { presets = undefined }
  }
  if (presets !== undefined && presets !== null) {
    // 投影服务可用时它最权威：读到非黑猪 id 也直接返回，绝不回落 header（header 是创建元数据）。
    try {
      if (typeof presets.presetForSession === 'function') {
        const id = presets.presetForSession(agent?.session)
        if (typeof id === 'string' && id !== '') return id
      }
    } catch { /* 投影未初始化/读失败：继续看已提交事件 */ }
  }
  // 已提交的切换记录优先于 composedPreset 与 header：只有无 committed 记录时才用 header。
  try {
    const sid = sessionIdOfAgent(agent)
    if (typeof sid === 'string' && sid !== '') {
      const committed = COMMITTED_PRESET_BY_SESSION.get(sid)
      if (typeof committed === 'string' && committed !== '') return committed
    }
  } catch { /* 读不到 */ }
  if (presets !== undefined && presets !== null) {
    try {
      if (typeof presets.composedPreset === 'function') {
        const id = presets.composedPreset(agent?.ctx)
        if (typeof id === 'string' && id !== '') return id
      }
    } catch { /* 无 composed 读数 */ }
  }
  try {
    const id = agent?.session?.header?.agentPreset
    if (typeof id === 'string' && id !== '') return id
  } catch { /* 读不到 */ }
  return undefined
}

/** 该 agent 是否在黑猪树内（自身或任一祖先 preset ∈ 黑猪）。 */
function isBlackpigTreeAgent(ctx, agent, selfPreset = undefined) {
  if (agent === undefined || agent === null || typeof agent !== 'object') return false
  const agents = serviceNoInject(ctx, 'agents')
  let current = agent
  const seen = new Set()
  for (let depth = 0; depth < 64; depth += 1) {
    let id
    try { id = sessionIdOfAgent(current) } catch { id = undefined }
    if (typeof id === 'string' && id !== '') {
      if (seen.has(id)) break
      seen.add(id)
    }
    const presetOfThis = depth === 0 && typeof selfPreset === 'string' && selfPreset !== ''
      ? selfPreset
      : treePresetOfAgent(ctx, current)
    if (BLACKPIG_TREE_PRESET_IDS.has(presetOfThis)) return true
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

/**
 * 读 `sessionProjections` 服务（**可选依赖**，不写在 `inject` 里）。
 *
 * @param ctx - 插件上下文。
 * @returns 服务实例或 `undefined`。
 */
function projectionsServiceOf(ctx) {
  return serviceNoInject(ctx, 'sessionProjections')
}

/**
 * 取一个仍存活的工人（不存在 ⇒ `undefined`）。
 *
 * `agents` 服务缺失时返回 `undefined`（当不活着）—— 宁可不推荐，也不推荐一个已经
 * 不在的工人。
 *
 * @param ctx - 插件上下文。
 * @param childSessionId - 候选 worker 的会话 id。
 * @returns 活着的 agent 或 `undefined`。
 */
function liveAgentOf(ctx, childSessionId) {
  try {
    const agents = serviceNoInject(ctx, 'agents')
    if (agents === undefined || typeof agents.get !== 'function') return undefined
    const live = agents.get(childSessionId)
    return live === undefined || live === null ? undefined : live
  } catch {
    return undefined
  }
}

/**
 * 读一个 worker 的上下文占用（诊断型返回：分清「不知道怎么算」与「算出来了」）。
 *
 * 三种结果，调用方据此决定：
 *   · `{ skip: true, reason }` —— **跳过这条候选**（不算通过也不算否决）：取不到
 *     `sessionProjections` / 取不到 worker 的 session / `contextWindow` 缺失或非法；
 *   · `{ skip: false, percent: undefined }` —— 有 `contextWindow` 但还没有用量样本
 *     （例如工人刚派出、还没发出第一次请求）：**仍可推荐，但回执省略占用那句**；
 *   · `{ skip: false, percent: number }` —— 算出来了，`projectedTokens`（含本轮
 *     surface 变化，回答「下一次请求」）优先，缺了退 `pressureTokens`。
 *
 * 任何异常都退化成 `{ skip: true }`（宁可不推荐，也不拿猜的数去劝人复用）。
 *
 * ⚠️ 批次 1（改动 18 / S1-19）契约：**未知 ≠ 0 ≠ 合格**。
 *   `percent === undefined` 只意味着「有窗口但还没用量样本」，它**不是 0%（不能当成『很空』）**，
 *   也**不是合格**（不能当成『已验过低于阈值』）；展示时只能写 `ctx unknown`。
 *   所以判断只能是**三态穷举**：`skip` / `percent === undefined` / `typeof percent === 'number'`。
 *
 * ⚠️ 2026-12-10 补：分子为 0 而 `surfaceTokens > 0` 时**不能报 0%**。
 *   宿主 `contextPressure` 视图的 `projectedTokens = max(0, pressureTokens + surfaceTokens -
 *   sampledSurfaceTokens)`（`dsh-token-meter` 的 `contextPressureProjectionDefinition`），
 *   压缩后 / 尚未回报 usage 时会被钳成 0，而真实 surface 明明还有几万 token
 *   （实测 `c8c12361` 那一份：pressureTokens=0、surfaceTokens=76565、sampled=76565
 *   ⇒ 旧算法显示 `0%`）。现在的口径：分子为 0 且有 surface ⇒ 按 surface 算百分比；
 *   连 surface 都读不到 ⇒ `percent: undefined`（显示 `unknown`）。**绝不显示 0%**。
 *
 * @param ctx - 插件上下文。
 * @param childSessionId - 候选 worker 的会话 id。
 * @returns {{ skip: boolean, percent?: number, window?: number, reason?: string }}
 */
function contextOccupancyOfSession(ctx, session) {
  try {
    const projections = projectionsServiceOf(ctx)
    if (projections === undefined || typeof projections.snapshot !== 'function') {
      return { skip: true, reason: 'sessionProjections unavailable' }
    }
    if (session === undefined || session === null) return { skip: true, reason: 'candidate session unavailable' }
    // `contextPressure` 标了 `summary: false`，**必须显式传 keys**，默认摘要里没有它。
    const snapshot = projections.snapshot(session, ['contextPressure'])
    const pressure = snapshot?.values?.contextPressure
    if (pressure === null || typeof pressure !== 'object') return { skip: true, reason: 'no contextPressure projection' }
    const window = pressure.contextWindow
    // `contextWindow` 缺失 ⇒ 按任务书**跳过这条候选**（既不算通过也不算否决）。
    if (typeof window !== 'number' || !Number.isFinite(window) || window <= 0) {
      return { skip: true, reason: 'contextWindow missing' }
    }
    // `surfaceTokens`：会话当前 surface 的真实 token 量（视图恒有，缺失/非法按未知处理）。
    const surfaceTokens = typeof pressure.surfaceTokens === 'number'
      && Number.isFinite(pressure.surfaceTokens) && pressure.surfaceTokens > 0
      ? pressure.surfaceTokens
      : undefined
    let tokens = typeof pressure.projectedTokens === 'number'
      ? pressure.projectedTokens
      : (typeof pressure.pressureTokens === 'number' ? pressure.pressureTokens : undefined)
    if (tokens === undefined || !Number.isFinite(tokens) || tokens < 0) return { skip: false, window, percent: undefined }
    if (tokens === 0) {
      // 0 token 的分子 = 没有可用样本 / 被钳到 0；有 surface 就按 surface 算，没 surface 就报未知。
      if (surfaceTokens === undefined) return { skip: false, window, percent: undefined }
      tokens = surfaceTokens
    }
    return { skip: false, window, percent: Math.min(100, Math.round((tokens / window) * 100)) }
  } catch (error) {
    return { skip: true, reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * 改动 14：直接对**给定 session** 算占用，不经过 `agents.get(id)` 存活查找。
 *
 * `agent/disposed` 时 agent 已从注册表摘掉，活投影按 id 查不到；但 payload.agent.session
 * 在 dispose 之后、detach 之前仍可读，所以监听器必须用这一入口。
 */
function contextOccupancyOf(ctx, childSessionId) {
  const agent = liveAgentOf(ctx, childSessionId)
  const session = agent?.session
  if (session === undefined || session === null) return { skip: true, reason: 'candidate session unavailable' }
  return contextOccupancyOfSession(ctx, session)
}

// 2026-12-10：上下文占比的唯一算法导出给离线回放（与 `blackpig-watchdog.mjs` 的 `__test*` 同款；
// 生产无调用方，只为「0% 假读数」这条修复留一个可复跑的判据）。
export const __testContextOccupancyOfSession = contextOccupancyOfSession

/**
 * 改动 11：`blackpig_query` 报 ctx 的三级优先级的**前两级**。
 *
 * ① 活投影（`contextPressure`）→ ② worklog 的 `ctxPct`（改动 14 存下的 dispose 快照）。
 * 都没有时原样返回「未知」形态（`skip` 或 `percent: undefined`），供 detail 再走
 * ③ `readSession()` 日志现算；list 不读日志，因此保持 `unknown`。
 *
 * @param ctx - 插件上下文。
 * @param childId - worker 的会话 id。
 * @param record - 调用方已读到的 worklog 记录（可选，避免重复读盘）。
 * @returns {{ skip: boolean, percent?: number, window?: number, reason?: string }}
 */
function ctxOccupancyForQuery(ctx, childId, record) {
  const live = contextOccupancyOf(ctx, childId)
  if (live?.skip !== true && typeof live.percent === 'number') return live
  const stored = worklogCtxPctOf(childId, record)
  if (stored !== undefined) return { skip: false, percent: stored }
  return live
}

// 2026-12-01：删除包内 0 引用的 abbreviatePathForReceipt，避免保留死代码。
// ── 批次 2（改动 11）：`blackpig_query` —— 纯只读查询 ─────────────────────────
//
// 四个模式靠**参数**区分（不靠子命令字符串），判定顺序写死：detail → search → near → 空对象。
//   · `{}`                       → 模式名册（与 `blackpig_start_task({list:true})` 同一份渲染）
//   · `{near: "<绝对路径>"}`      → worker 名单，按 worklog 里的路径过滤（精确相同 / 目录前缀）
//   · `{near: "*"}`              → 全量名单（**不显示任何路径**）
//   · `{detail: "<id>"}`         → 该 worker 最后一份 `assistant/message` 的全部 text 块 + ctx
//   · `{search: "<关键词>"}`      → 搜**自己**的会话记录（走宿主 `sessionQuery.filterEvents`）
//
// 为什么必须是一个独立工具、而不是某个写工具的隐藏参数：读了就写、写了就读的那种混用，
// 会让「只想看一眼」的调用走成「发消息 / 打断 / 新开 worker」。这里**没有**
// `targetOf` / `describeTarget` / `shouldInterrupt` / `requestInterrupt` 任何一行 ——
// 结构上不可能打断任何人。

/** `near` 缺参时的拒错原文（逐字，改动 11 写死；别改文案，模型靠它学会怎么给路径）。 */
export const QUERY_NEAR_REQUIRED_MESSAGE =
  'near must be an absolute path or "*"; omit near (or pass an empty string) for the global tool/skill index. ' +
  'Nothing was listed.'

/** 名单里「上下文占用」的过滤阈值：与复用门槛同一个数（`ctx >= 65%` 不列）。 */
const QUERY_CTX_MAX_PCT = 65

/**
 * 2026-12-19: one occupancy decision for all new-task paths.
 * Unknown occupancy is not a hard blocker; a known value >=65 is.
 */
function newTaskOccupancyOf(ctx, childId) {
  return occupancyDecision(ctxOccupancyForQuery(ctx, childId))
}

/** `detail` 返回正文的上限（UTF-8 字节）：超了做「开头 + 结尾」的结构化截断。 */
const QUERY_DETAIL_MAX_BYTES = 64 * 1024

/** 1.2.27: repeated `detail` reads for the same worker/query within this window reuse the last empty result. */
const QUERY_DETAIL_COOLDOWN_MS = 30 * 1000
const queryDetailCache = new Map()

/** Remember an empty detail result for the cooldown; a non-empty report clears the entry. */
function rememberQueryDetail(key, message, empty) {
  if (!empty) {
    queryDetailCache.delete(key)
    return
  }
  const now = Date.now()
  for (const [cachedKey, entry] of queryDetailCache) {
    if (now - entry.at >= QUERY_DETAIL_COOLDOWN_MS) queryDetailCache.delete(cachedKey)
  }
  queryDetailCache.set(key, { at: now, empty: true, message })
  while (queryDetailCache.size > 200) queryDetailCache.delete(queryDetailCache.keys().next().value)
}

/** 截断时保留的开头 / 结尾字节数（结论通常落在最后一段，所以两边都要留）。 */
const QUERY_DETAIL_KEEP_HEAD = 32 * 1024
const QUERY_DETAIL_KEEP_TAIL = 4 * 1024

/** `search` 的命中条数上限。 */
const QUERY_SEARCH_MAX_HITS = 10

/** `search` 每条命中的片段半径（前后各 40 字符）。 */
const QUERY_SEARCH_SNIPPET_RADIUS = 40

/** 路径历史多久没更新算「过期」（与记账员的 TTL 同一个数，改动 11 写死）。 */
const QUERY_PATH_TTL_MS = WORKLOG_TTL_MS

const QUERY_EXPIRED_SUFFIX = ' (path history expired)'

/** 字符串的 UTF-8 字节数（拿不到 TextEncoder 时退回「按码点估」，绝不抛）。 */
function utf8Bytes(text) {
  const value = typeof text === 'string' ? text : String(text ?? '')
  try {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(value).length
  } catch {
    // 落到下面的估算。
  }
  let bytes = 0
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

/**
 * 按字节截断到 `maxBytes` 以内（只在码点边界切，**绝不切出半个字符**）。
 *
 * @param text - 原文。
 * @param maxBytes - 字节上限。
 * @returns 截断后的文本。
 */
function utf8Slice(text, maxBytes) {
  const value = typeof text === 'string' ? text : String(text ?? '')
  if (utf8Bytes(value) <= maxBytes) return value
  let bytes = 0
  let out = ''
  for (const ch of value) {
    const size = utf8Bytes(ch)
    if (bytes + size > maxBytes) break
    bytes += size
    out += ch
  }
  return out
}

/**
 * 按字节预算取原文的**结尾**（尽量从码点边界开始）。
 *
 * @param text - 原文。
 * @param maxBytes - 字节上限。
 * @returns 末尾至多 maxBytes 字节的文本。
 */
function utf8SliceTail(text, maxBytes) {
  const value = typeof text === 'string' ? text : String(text ?? '')
  if (utf8Bytes(value) <= maxBytes) return value
  const chars = Array.from(value)
  let bytes = 0
  let out = ''
  for (let i = chars.length - 1; i >= 0; i--) {
    const size = utf8Bytes(chars[i])
    if (bytes + size > maxBytes) break
    bytes += size
    out = chars[i] + out
  }
  return out
}

/**
 * 64 KB 硬顶 + 「开头 32 KB + 结尾 4 KB」结构化截断（提示里必须给出全长与省略量）。
 *
 * @param text - 正文。
 * @returns 可能被截断的正文。
 */
function clampDetailText(text) {
  const value = typeof text === 'string' ? text : String(text ?? '')
  const total = utf8Bytes(value)
  if (total <= QUERY_DETAIL_MAX_BYTES) return value
  const head = utf8Slice(value, QUERY_DETAIL_KEEP_HEAD)
  const tail = utf8SliceTail(value, QUERY_DETAIL_KEEP_TAIL)
  const omitted = total - utf8Bytes(head) - utf8Bytes(tail)
  return (
    `${head}\n…[truncated: kept first ${QUERY_DETAIL_KEEP_HEAD} B and last ${QUERY_DETAIL_KEEP_TAIL} B of ` +
    `${total} B total; ${omitted} B omitted]…\n${tail}`
  )
}

/** 上下文占用的展示口径：已知写百分比，未知只写 `unknown`（**未知 ≠ 0**）。 */
function describeCtx(occupancy) {
  if (occupancy === undefined || occupancy === null || occupancy.skip === true) return 'unknown'
  if (typeof occupancy.percent === 'number') return `${occupancy.percent}%`
  return 'unknown'
}

/** 路径规范化：`/` → `\`、去尾部分隔符、小写（`\` 与 `/` 等价、大小写不敏感）。 */
function normalizeQueryPath(value) {
  return String(value ?? '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

/**
 * 一条记录形态的路径是否**像一个具体的文件**（以扩展名判断）。
 *
 * 记账员只记 `grep` / `glob` 的 `path` 与「`pattern` 本身是路径」两种情况：搜单个文件时
 * `path` 以扩展名结尾（`x.md` / `a.tar.gz`）；glob 一整个目录时 `path` 是目录（`X\` → `X`）。
 * 这里就是两者的区分点：**没有扩展名 = 当目录看**。
 *
 * @param pathText - 已规范化的路径（小写）。
 * @returns {boolean}
 */
function looksLikeFilePath(pathText) {
  const base = pathText.slice(pathText.lastIndexOf('\\') + 1)
  return /\.[^.\s]+$/u.test(base)
}

/**
 * 两条路径是否相关（精确相同，或 recorded 是 query 的**子路径**；`\` 与 `/` 等价、大小写不敏感）。
 *
 * **方向敏感**（2026-12-06 修误报）：只有当 `recorded` 就是 `query`、或落在 `query` 之内时才算
 * 相关；`recorded` 是 `query` 的**祖先目录**不算 —— worker 只搜过上级目录（如
 * `...\default-workspace [search]`）不等于碰过这个具体文件。旧实现是双向前缀匹配，正是这条
 * 误报的来源（真实回执 2026-12-06：没人碰过的 INPUT 被 6 个只搜过祖先目录的 worker 顶住）。
 *
 * 注意：`query` 是文件、`recorded` 是它所在目录时这里返回 false；那条「搜过这个目录」的弱信号
 * 由 `queryDirSearchHits()` 单独处理，不进「相关候选」。
 *
 * @param queryPath - INPUT 路径（闸）/ `near` 路径（`blackpig_query`）。
 * @param recorded - worklog 里记下的一条路径。
 * @returns {boolean}
 */
function queryPathsRelated(queryPath, recorded) {
  const left = normalizeQueryPath(queryPath)
  const right = normalizeQueryPath(recorded)
  if (left === '' || right === '') return false
  if (left === right) return true
  return right.startsWith(left + '\\')
}

/**
 * 一条 worklog 条目是否算「碰过这条 INPUT 路径」（闸与 `blackpig_query({near})` **共用本判定**，
 * 否则两处口径会不一致、被当成互相矛盾）。
 *
 * 规则（2026-12-06 用户定，方向敏感 + 按 kind 区分）：
 *   · `read` / `shell-read` / `write` / `shell-write`：`queryPathsRelated()` 成立即算；
 *   · `search`：**额外要求 recorded 是具体文件** —— `grep` 了某个文件算（精确相等，或 query 是
 *     目录而 recorded 是它下面的文件）；`glob` 一整个目录不算（目录形态的记录，即便恰好等于
 *     query 也不作为「确实在这条路径上做过事」的证据）。
 *
 * @param queryPath - INPUT 路径（闸）/ `near` 路径（`blackpig_query`）。
 * @param item - worklog 条目（`{ kind, path }`）。
 * @returns {boolean}
 */
function recordHitsInput(queryPath, item) {
  if (item === null || typeof item !== 'object') return false
  const recorded = normalizeQueryPath(item.path)
  if (recorded === '') return false
  if (typeof item.kind !== 'string' || item.kind === '') return false
  if (!queryPathsRelated(queryPath, recorded)) return false
  if (item.kind === 'search') return looksLikeFilePath(recorded)
  return true
}

/**
 * INPUT 是文件时，`search` 记录恰好是它所在目录（或更上的某个祖先目录）—— 「搜过这个目录」
 * ≠「碰过这个文件」，不进相关候选；但这是**弱**信号（目录里可能真有它），回执里单独一行
 * 说明，不参与强制选择。用 `queryPathsRelated(file, dir)` 表达「dir 是 file 的祖先目录」。
 *
 * @param queryPath - INPUT 路径。
 * @param item - worklog 条目。
 * @returns {boolean}
 */
function queryDirSearchHits(queryPath, item) {
  if (item === null || typeof item !== 'object') return false
  if (item.kind !== 'search') return false
  const left = normalizeQueryPath(queryPath)
  const right = normalizeQueryPath(item.path)
  if (left === '' || right === '') return false
  if (!looksLikeFilePath(left)) return false
  return queryPathsRelated(right, left)
}

/** 会话 id 前 8 位（与派活回执里的 id8 口径一致）。 */
function id8Of(id) {
  return typeof id === 'string' && id !== '' ? id.slice(0, 8) : '-'
}

/** worker 状态：**只用** running / idle 两个词（宿主注释：activity 不编码终态）。 */
function queryStatusOf(row, ctx, childId) {
  const activity = row?.activity
  if (activity === 'running') return 'running'
  if (activity === 'inactive') return 'idle'
  const state = workerStateOf(liveAgentOf(ctx, childId))
  return state === '' ? 'unknown' : state
}

/**
 * 枚举调用方树里的全部子会话行（`subagents.listDescendants()`，无信号参数）。
 *
 * 只读：失败返回 `{ rows: [], why }`，绝不抛。
 *
 * @param ctx - 插件上下文。
 * @param sender - 调用方 agent。
 * @returns `Promise<{ rows: object[], why: string }>`。
 */
async function queryDescendantRows(ctx, sender) {
  try {
    const sub = serviceNoInject(ctx, 'subagents')
    if (sub === undefined) return { rows: [], why: 'subagents service unavailable' }
    if (typeof sub.listDescendants !== 'function') {
      return { rows: [], why: 'subagents.listDescendants() unavailable' }
    }
    // 2026-12-01 根因：真实 dsh-subagent 的 rootOf(agent) 返回 agent-like 对象
    // （compat.mjs 的退路本身就读 `rootOf(sender)?.id`），不是字符串 id。
    // 旧代码把返回值直接当 string 判空，于是真实调用必然走到 `rootOf() returned no id`，
    // near:* / near:<path> 两条分支都拿不到 descendants。这里统一兼容 string / id /
    // sessionId / session.id；若 rootOf 缺失、抛错或没给出 id，再退回当前 agent 自身
    // （协调者通常就是 root，至少能查到它自己的子树），最后才诚实报告查不到。
    const sessionIdOf = (value) => {
      if (typeof value === 'string') return value === '' ? '' : value
      if (value === null || typeof value !== 'object') return ''
      for (const candidate of [value.id, value.sessionId, value.session?.id]) {
        if (typeof candidate === 'string' && candidate !== '') return candidate
      }
      return ''
    }
    let rootId = ''
    if (typeof sub.rootOf === 'function') {
      try {
        rootId = sessionIdOf(sub.rootOf(sender))
      } catch {
        rootId = ''
      }
    }
    if (rootId === '') rootId = sessionIdOf(sender)
    if (rootId === '') return { rows: [], why: 'rootOf() returned no id and the caller has no session id' }
    const entries = await sub.listDescendants(rootId)
    const rows = []
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (entry?.kind !== 'child') continue
      if (typeof entry.id !== 'string' || entry.id === '') continue
      rows.push(entry)
    }
    return { rows, why: 'ok' }
  } catch (error) {
    return { rows: [], why: 'listDescendants threw: ' + (error instanceof Error ? error.message : String(error)) }
  }
}

/**
 * `near` 模式的名单：worklog 里碰过这条路径的 worker（`near: "*"` = 全量、不带路径）。
 *
 * 过期标注（改动 11 写死）：路径记录可能来自**过期快照**（worklog TTL 48h，或
 * `pushItem()` 的 50 条上限把最旧的那条挤掉了），此时该行追加 `(path history expired)`——
 * 表示「这条路径曾经碰过，但记录已过期，可能已经不准」。**不因此隐藏该行**。
 *
 * @param ctx - 插件上下文。
 * @param sender - 调用方 agent。
 * @param near - `"*"` 或绝对路径。
 * @returns `Promise<{ lines: string[] }>`。
 */
async function queryWorkerList(ctx, sender, near) {
  const listed = await queryDescendantRows(ctx, sender)
  if (listed.rows.length === 0) {
    // 2026-12-01：空名单不是错误。区分「查成功但确实没有 worker」与「宿主接口没查成」，
    // 并明确给出原因；旧文案把两种都写成 No worker is listed，像故障又不给线索。
    const why = listed.why === 'ok'
      ? 'the tree query succeeded and no descendant worker session is recorded yet'
      : 'the tree query did not complete: ' + listed.why
    return { lines: [`No worker is currently recorded for this tree (${why}).`] }
  }
  const now = Date.now()
  const wildcard = near === '*'
  /** @type {Array<{ row: object, status: string, pct: string, expired: boolean, hitKinds: string }>} */
  const kept = []
  let matchedByPath = 0
  /**
   * 「只搜过它所在上游目录」的行：不进命中集合，但在名单末尾单列一行（弱信号，说清楚计数）。
   * 必须声明在循环之外 —— 它要在循环结束后拼进 `lines`（2026-12-06 首次 E2E 实测过声明在循环内
   * 的写法：`ReferenceError: dirSearchNotes is not defined`）。
   */
  const dirSearchNotes = []
  for (const row of listed.rows) {
    const childId = row.id
    // 先读本模块那份只读副本（与「谁派的」台账同一套口径、不跨层 import 的 apply），
    // 读不到（文件不存在 / 半截 JSON）再退到记账员模块导出的叶子函数 —— 两份实现同一个
    // 文件名规则，退过去只是多一次机会，不会把「没有记录」变成「有记录」。
    const record = readWorklogOf(childId) ?? readWorklogRecord(childId)
    const items = Array.isArray(record?.items) ? record.items : []
    const updatedAt = typeof record?.updatedAt === 'number' ? record.updatedAt : 0
    const recordExpired = record !== null && now - updatedAt > QUERY_PATH_TTL_MS
    // `pushItem()` 的上限淘汰：命中「在最旧那一头」就没有证据 —— 同一份记录里条数已满时，
    // 我们无法区分「从没碰过」与「碰过但被 50 条上限挤掉」，所以按「路径历史可能过期」处理。
    const historySaturated = items.length >= WORKLOG_ITEMS_MAX
    let expired = recordExpired || historySaturated
    // 命中分类计数（2026-12-06）：按 worker 汇总 hits 的 kind；弱命中（write / shell-write）
    // 统一归到 `write`，强命中保留原 kind（read / shell-read / search）。
    let hitKinds = ''
    // 与闸**同一个判定**（`recordHitsInput()`）：方向敏感 + search 要具体文件。旧写法是
    // `queryPathsRelated()` 的双向匹配，「搜过祖先目录」的 worker 会被列成碰过该路径。
    if (!wildcard) {
      const hits = items.filter((item) => recordHitsInput(near, item))
      // `search` 命中的是上游目录（glob 了一整个目录）：不算碰过这个文件，只留一条计数。
      const dirOnly = items.filter((item) => queryDirSearchHits(near, item))
      if (hits.length === 0 && dirOnly.length > 0) {
        dirSearchNotes.push(`- ${id8Of(childId)}: searched its parent directory ${dirOnly[0].path} (search only) ` +
          '— not counted as having touched it')
      }
      if (hits.length === 0) continue
      matchedByPath += 1
      // 命中来自过期快照 ⇒ 照样列出，但打上「可能不准」的标。
      expired = expired || hits.some((item) => typeof item?.at === 'number' && now - item.at > QUERY_PATH_TTL_MS)
      const counts = new Map()
      for (const hit of hits) {
        const raw = typeof hit?.kind === 'string' && hit.kind !== '' ? hit.kind : 'unknown'
        const kind = raw === 'shell-write' ? 'write' : raw
        counts.set(kind, (counts.get(kind) ?? 0) + 1)
      }
      hitKinds = [...counts.entries()].map(([kind, n]) => `${kind} x${n}`).join(', ')
    }
    // 改动 11：活投影 → worklog 的 dispose 快照；都没有才是 unknown（不按 0 处理）。
    const occupancy = ctxOccupancyForQuery(ctx, childId, record)
    const pct = describeCtx(occupancy)
    // 过滤规则（改动 11 写死）：已知且 >= 65% 不列；未知照样列（读不到 ≠ 不合格）。
    if (typeof occupancy?.percent === 'number' && occupancy.percent >= QUERY_CTX_MAX_PCT) continue
    // bp-schedule：带出该 worker 的模型与当前档位（活 agent 免费读；路径筛选的冷会话才观察一次）。
    let effortBrief = ''
    try { effortBrief = await describeWorkerEffortBrief(ctx, childId, undefined, { allowCold: !wildcard }) } catch { effortBrief = '' }
    kept.push({ row, status: queryStatusOf(row, ctx, childId), pct, expired, hitKinds, effortBrief })
  }
  // 排序（改动 11 写死）：`status === 'running'` 在前，其余保持 `listDescendants()` 的稳定
  // pre-order（比较函数只区分 running / 非 running，同段内由 `Array#sort` 的稳定性保序）。
  const ordered = [...kept].sort((a, b) => (a.status === 'running' ? 0 : 1) - (b.status === 'running' ? 0 : 1))
  const lines = []
  if (wildcard) {
    lines.push(`Workers in this tree (${ordered.length} of ${listed.rows.length}): full roster, no path detail.`)
  } else {
    lines.push(
      `Workers whose recorded work touched ${near} (${ordered.length} of ${listed.rows.length}` +
        (matchedByPath !== ordered.length ? `, ${matchedByPath - ordered.length} hidden at ctx >= ${QUERY_CTX_MAX_PCT}%` : '') +
        '):',
    )
  }
  if (ordered.length === 0) {
    lines.push(
      wildcard
        ? `- none (every listed worker is at ctx >= ${QUERY_CTX_MAX_PCT}% or unreadable)`
        : `- none. No worker in this tree has a worklog record for that path — a fresh dispatch is the honest option.`,
    )
    // 「只搜过它所在目录」是弱信号，单独列，不算碰过这个文件（与闸同一口径）。
    for (const note of dirSearchNotes) lines.push(note)
    return { lines }
  }
  for (const item of ordered) {
    const label = typeof item.row?.label === 'string' && item.row.label.trim() !== '' ? item.row.label.trim() : '-'
    const name = typeof item.row?.name === 'string' && item.row.name !== '' ? `name=${item.row.name}` : 'name=-'
    lines.push(
      `- ${name} id8=${id8Of(item.row.id)} label=${label} status=${item.status} ctx=${item.pct}` +
        (item.hitKinds !== '' ? ` hits: ${item.hitKinds}` : '') +
        (item.effortBrief !== '' ? ` ${item.effortBrief}` : '') +
        (item.expired ? QUERY_EXPIRED_SUFFIX : ''),
    )
  }
  for (const note of dirSearchNotes) lines.push(note)
  return { lines }
}

/**
 * 从会话事件里取「最后一个 `assistant/message` 的全部 text 块」（按原序拼接）。
 *
 * 只取**最后一份**：协调者问的是「这个 worker 最后说什么」，多回合全倒出来既没意义
 * 又体积不可控。非 text 块跳过但**报出数量**，避免「看起来是全文其实缺了一半」。
 *
 * @param events - `readSession()` 的事件数组。
 * @returns `{ text: string, skipped: number, found: boolean }`。
 */
function lastAssistantTextOf(events) {
  const list = Array.isArray(events) ? events : []
  for (let i = list.length - 1; i >= 0; i--) {
    const event = list[i]
    if (event?.type !== 'assistant/message') continue
    const content = event?.data?.message?.content
    const blocks = Array.isArray(content) ? content : []
    const texts = []
    let skipped = 0
    for (const block of blocks) {
      if (block?.type === 'text' && typeof block.text === 'string') texts.push(block.text)
      else skipped += 1
    }
    return { text: texts.join('\n'), skipped, found: true }
  }
  return { text: '', skipped: 0, found: false }
}

/**
 * 日志现算上下文占用（`detail` 的兜底）：最后一个 `assistant/message` 的 usage 分子、
 * 最后一个 `request/context` 的 contextWindow 分母。
 *
 * 公式写死为 `inputTokens + cacheReadTokens + cacheWriteTokens`（**不能用 totalTokens**：
 * 含 output 会把占比算高）。拿不到就返回 `unknown`，绝不显示 0%。
 *
 * @param events - `readSession()` 的事件数组。
 * @returns {number | undefined} 百分比（四舍五入，封顶 100）或 undefined。
 */
function occupancyFromLog(events) {
  const list = Array.isArray(events) ? events : []
  let usage
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]?.type !== 'assistant/message') continue
    usage = list[i]?.data?.usage
    if (usage !== null && typeof usage === 'object') break
    usage = undefined
  }
  let window
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]?.type !== 'request/context') continue
    const candidate = list[i]?.data?.contextWindow
    if (typeof candidate === 'number') {
      window = candidate
      break
    }
  }
  if (usage === undefined || typeof window !== 'number' || !Number.isFinite(window) || window <= 0) return undefined
  const compact = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)
  const tokens = compact(usage.inputTokens) + compact(usage.cacheReadTokens) + compact(usage.cacheWriteTokens)
  if (!Number.isFinite(tokens) || tokens <= 0) return undefined
  return Math.min(100, Math.round((tokens / window) * 100))
}

/**
 * `detail` 模式：某个 worker 最后一份报告全文（64 KB 顶）+ ctx。
 *
 * ctx 两级（改动 11 写死）：
 *   ① `contextPressure` 投影 —— **活的** worker 才读得到（`contextOccupancyOf()` 同一套算���）；
 *   ② 投影拿不到 → `readSession()` 现算：分子取最后一个 `assistant/message` 的
 *      `inputTokens + cacheReadTokens + cacheWriteTokens`，分母取最后一个
 *      `request/context` 的 `contextWindow`；
 *   ③ 两级都拿不到 → 写 `ctx: unknown (…)`，**绝不显示 0%**（读不到 ≠ 很低）。
 *
 * @param ctx - 插件上下文。
 * @param id - worker 的会话 id（允许唯一前缀，与 `resolveTargetId()` 同一份解析）。
 * @param signal - 取消信号。
 * @returns `Promise<{ ok: boolean, message: string, reason?: string, nextAction?: string }>`。
 */
async function queryWorkerDetail(ctx, id, sender, signal) {
  // ⚠️ 读法用 `serviceNoInject()`（`ctx.reflect.get(name, false)`）：`ctx.get()` 在本插件的
  // `inject = ['tools','subagents','agentPresets']` 之外会抛 `cannot get property … without inject`，
  // 而 `sessionQuery` 是**可选**依赖（不写进 inject，否则缺它整个工具起不来）。
  const sessionQuery = serviceNoInject(ctx, 'sessionQuery')
  if (sessionQuery === undefined || sessionQuery === null || typeof sessionQuery.readSession !== 'function') {
    return {
      ok: false,
      reason: 'session-store-unavailable',
      message: 'The session store is unavailable in this composition, so no report can be read.',
      nextAction: 'nothing to retry: report to the user that the session store is missing',
    }
  }
  // 解析目标：先按「我看得见的子会话」收敛（防止拿别人的 id 去读），再允许唯一前缀。
  let childId = ''
  try {
    const sub = serviceNoInject(ctx, 'subagents')
    const readable = new Set((await queryDescendantRows(ctx, sender)).rows.map((row) => row.id))
    if (readable.size > 0) {
      const resolved = await resolveTargetId(ctx, id, {
        sub,
        sender,
        signal,
        isKnownId: async (candidate) => readable.has(candidate),
        logger: ctx.logger,
      })
      childId = typeof resolved?.id === 'string' ? resolved.id : ''
    }
  } catch (error) {
    return {
      ok: false,
      reason: 'detail-id-unresolved',
      message: `detail ${JSON.stringify(id)} could not be resolved to a worker in your tree: ` +
        (error instanceof Error ? error.message : String(error)),
      nextAction: 'call blackpig_query with near:"<path>" and copy the full id8/full id from that list',
    }
  }
  if (childId === '') {
    return {
      ok: false,
      reason: 'detail-id-unresolved',
      message: `detail ${JSON.stringify(id)} is not a worker in your tree. Nothing was read.`,
      nextAction: 'call blackpig_query with near:"*" to see ids, then pass detail: "<full id>"',
    }
  }
  const detailCacheKey = `${sessionIdOfAgent(sender)}\u0000${childId}`
  const cachedDetail = queryDetailCache.get(detailCacheKey)
  if (cachedDetail !== undefined && cachedDetail.empty === true && Date.now() - cachedDetail.at < QUERY_DETAIL_COOLDOWN_MS) {
    return {
      ok: true,
      message: cachedDetail.message +
        '\n(just checked: the same worker and detail were read under 30s ago and the last report had no text — no new content; try again later or use another method.)',
    }
  }
  let session
  try {
    session = await sessionQuery.readSession(childId)
  } catch (error) {
    return {
      ok: false,
      reason: 'detail-read-failed',
      message: `Reading the session of ${childId} failed: ` + (error instanceof Error ? error.message : String(error)),
      nextAction: 'the session log is unreadable; do not retry — ask the worker to re-report via blackpig_send_to_subagent',
    }
  }
  const events = Array.isArray(session?.events) ? session.events : []
  const last = lastAssistantTextOf(events)
  // 改动（2026-12-05）：detail 在「最后一份报告」之外再给一行「上次结束」——
  // 协调者常在 worker 早就报错结束后才来查，旧输出只回一份旧报告 + ctx，看不出
  // 「这个 worker 上一轮其实是 NO_ADAPTER / QUOTA」。
  //
  // 取该子会话**最后一条** `turn/end`（与闸② 的 `latestTurnEndOf()` 同一份读法，
  // 判据只有一处）：`kind` 写 completed / error 等原值，`code` 只在 error 且有
  // 错误码时写字面量，否则留空。没有 turn/end（从未跑过 / 还没结束）→ 写 no turn/end yet。
  const lastEnd = latestTurnEndOf(events)
  const lastTurnLine = (() => {
    if (lastEnd === undefined) return 'last turn: (no turn/end in this log yet)'
    // 时间口径与宿主日志里的 `time` 一致（epoch 毫秒）→ ISO 便于人读，附相对现在多久。
    const when = lastEnd.time > 0 ? new Date(lastEnd.time).toISOString() : 'unknown time'
    const codePart = lastEnd.code === '' ? '' : `, code=${lastEnd.code}`
    return `last turn: turn=${lastEnd.turn}, ended ${when}, kind=${lastEnd.kind}${codePart}`
  })()
  // ctx 三级（改动 11）：① 活投影 → ② worklog 的 agent/disposed 快照 ctxPct →
  // ③ readSession() 日志现算。每级都可能返回「未知」，未知只写 unknown，绝不当 0%。
  const occupancy = ctxOccupancyForQuery(ctx, childId)
  let ctxText = describeCtx(occupancy)
  const budgetLine = budgetDisplayLineFor(childId)
  const notes = []
  if (ctxText === 'unknown') {
    const computed = occupancyFromLog(events)
    if (typeof computed === 'number') ctxText = `${computed}% (computed from its log)`
    else ctxText = 'unknown (worker ended; no usage/contextWindow in its log)'
  }
  if (!last.found) {
    const message = `${childId} — no assistant reply yet (the worker has not produced an assistant message). ctx: ${ctxText}\n${lastTurnLine}` +
      (budgetLine === '' ? '' : `\n${budgetLine}`)
    rememberQueryDetail(detailCacheKey, message, true)
    return {
      ok: true,
      message,
    }
  }
  if (last.skipped > 0) notes.push(`(skipped ${last.skipped} non-text block(s) in that last message)`)
  const emptyReport = last.text.trim() === ''
  const body = emptyReport ? '(that last message contains no text block)' : last.text
  const formatLine = last.text.trim() === '' ? '' : reportFormatLine(last.text)
  // 2026-12-11（C3）：台账里这条活的用量（took / wrote / read / ctx）。取不到的项不出现。
  let metricLines = []
  try {
    const callerId = sessionIdOfAgent(sender)
    if (typeof callerId === 'string' && callerId !== '') {
      const ledger = readMissions(callerId)
      if (ledger.readable === true) {
        const entry = ledger.items.find((row) => row?.childId === childId)
        if (entry !== undefined) metricLines = missionMetricsLines(entry, null, Date.now())
      }
    }
  } catch {
    // 用量行是旁路：台账读不到就只少这几行。
  }
  const lines = [
    `Last report of ${childId}:`,
    clampDetailText(body),
    `ctx: ${ctxText}`,
    lastTurnLine,
    ...metricLines,
    ...(budgetLine === '' ? [] : [budgetLine]),
    ...(formatLine === '' ? [] : [formatLine]),
  ]
  if (notes.length > 0) lines.push(notes.join(' '))
  const message = lines.join('\n')
  rememberQueryDetail(detailCacheKey, message, emptyReport)
  return { ok: true, message }
}

/**
 * `search` 模式：搜**自己**的会话记录（不自写扫描器，走宿主 `sessionQuery.filterEvents`）。
 *
 * `selfSeq` = 本次 `tool/call` 的 seq（宿主给 `exec` 的是 `callId`，落到日志上就是一个
 * `tool/call` 事件；这里在 `agent.session.log` 上**只读**扫一遍取它的 `seq`），上界截到
 * `selfSeq - 1` —— 否则下一次搜同一个关键词会命中**上一次的输入参数与回执**，看起来
 * 「有结果」其实只是自己搜过。这是本模式唯一必须自己处理的坑。
 *
 * @param ctx - 插件上下文。
 * @param sender - 调用方 agent。
 * @param q - 关键词（非空字符串）。
 * @param callId - 本次工具调用的 id（来自 `exec.callId`）。
 * @returns `Promise<{ ok: boolean, message: string, reason?: string }>`。
 */
async function queryOwnSessionLog(ctx, sender, q, callId) {
  const sessionId = callerSessionIdsOf(sender)[0] ?? ''
  if (sessionId === '') {
    return { ok: false, reason: 'no-caller', message: 'This tool requires a calling Agent to search its own log (exec.agent was undefined).' }
  }
  // 同 `queryWorkerDetail()`：`sessionQuery` 是可选依赖，只能走不依赖 inject 的读法。
  const sessionQuery = serviceNoInject(ctx, 'sessionQuery')
  if (sessionQuery === undefined || sessionQuery === null || typeof sessionQuery.filterEvents !== 'function') {
    return { ok: false, reason: 'session-store-unavailable', message: 'The session store is unavailable in this composition, so nothing can be searched.' }
  }
  // selfSeq：本次 tool/call 事件的 seq。
  let selfSeq = null
  if (typeof callId === 'string' && callId !== '') {
    try {
      // DSH 0.4.0 removed the public `session.log`; read a snapshot through the
      // supported read API, keeping the old field as a fallback for older hosts.
      const session = sender?.session
      let log
      if (typeof session?.readEvents === 'function') log = await session.readEvents()
      else if (typeof session?.snapshotEvents === 'function') log = session.snapshotEvents()
      else log = session?.log
      if (Array.isArray(log)) {
        for (let i = log.length - 1; i >= 0; i--) {
          const event = log[i]
          if (event?.type !== 'tool/call' || event?.data?.callId !== callId) continue
          if (typeof event.seq === 'number' && Number.isFinite(event.seq)) selfSeq = event.seq
          break
        }
      }
    } catch {
      selfSeq = null
    }
  }
  const filters = [{ kind: 'text', text: q }]
  // ⚠️ 查不到 selfSeq 时**不加 seq 上界**（宁可多命中几条，也不要因为读不到 seq 而搜不到东西）；
  // 这一情况会在回执里如实写出来，避免「结果里有自己上一次的回执」被当成证据。
  if (selfSeq !== null) filters.push({ kind: 'seq', from: 0, to: selfSeq - 1 })
  let docs
  try {
    docs = await sessionQuery.filterEvents(sessionId, filters)
  } catch (error) {
    return {
      ok: false,
      reason: 'search-failed',
      message: 'Searching this session failed: ' + (error instanceof Error ? error.message : String(error)),
    }
  }
  const list = Array.isArray(docs) ? docs : []
  if (list.length === 0) {
    return {
      ok: true,
      message:
        `No hit for ${JSON.stringify(q)} in this conversation` +
        (selfSeq === null ? ' (selfSeq unknown: could not prove this call is excluded)' : '') +
        '. Nothing was found — that is a fact, not an error.',
    }
  }
  const lines = [`${list.length} hit(s) for ${JSON.stringify(q)} in this conversation (oldest first):`]
  for (const doc of list.slice(0, QUERY_SEARCH_MAX_HITS)) {
    const text = typeof doc?.text === 'string' ? doc.text : ''
    // 命中片段：关键词两侧各 40 字符（大小写不敏感定位；找不到就取开头）。
    let at = text.toLowerCase().indexOf(String(q).toLowerCase())
    if (at < 0) at = 0
    const from = Math.max(0, at - QUERY_SEARCH_SNIPPET_RADIUS)
    const to = Math.min(text.length, at + String(q).length + QUERY_SEARCH_SNIPPET_RADIUS)
    const snippet = (from > 0 ? '…' : '') + text.slice(from, to).replace(/\s+/g, ' ').trim() + (to < text.length ? '…' : '')
    const time = typeof doc?.time === 'number' ? new Date(doc.time).toISOString() : '?'
    lines.push(`- seq=${doc?.seq ?? '?'} type=${doc?.type ?? '?'} at=${time}: ${snippet}`)
  }
  if (list.length > QUERY_SEARCH_MAX_HITS) lines.push(`+${list.length - QUERY_SEARCH_MAX_HITS} more (narrow the keyword)`)
  if (selfSeq === null) lines.push('(note: selfSeq unknown — this result may include this very call)')
  return { ok: true, message: lines.join('\n') }
}


/**
 * 取 worker 的实时状态（`idle` / `running`）；拿不到返回空串（**不编**）。
 *
 * 两条来源，按可信度：`agent.status`（宿主 `agent/status` 的镜像）、`agent.fiber.state`。
 *
 * @param agent - `liveAgentOf()` 的返回。
 * @returns {'idle' | 'running' | ''}
 */
function workerStateOf(agent) {
  try {
    const status = agent?.status
    if (status === 'idle' || status === 'running') return status
  } catch {
    // 落到 fiber。
  }
  try {
    const state = agent?.fiber?.state
    const text = typeof state === 'string' ? state : String(state ?? '')
    // cordis 的 FiberState 是数字枚举；只有明确的 active 语义才认 running。
    if (text === '1' || /active|running/i.test(text)) return 'running'
    if (text === '0' || /pending|idle/i.test(text)) return 'idle'
  } catch {
    // 拿不到就空串。
  }
  return ''
}

/**
 * 「复用候选」正向推荐已删除（批次 2，改动 13）：原来本函数生成回执里的
 * `Reuse candidate: <id8> …` 行（外加批次 1 的 `Reuse? … ctx unknown` 三态）。
 *
 * 为什么删：「给候选」这条路在真实回执里 **0 次触发**，而且它把完整 childSessionId /
 * 真实 mode 名直接塞回模型面前，跳过了「想一想哪个 worker 干过这件事」这一步。
 * 想知道谁碰过某个路径 → `blackpig_query({near})`；想看某个 worker 最后说了什么 →
 * `blackpig_query({detail})`。`reuseId` / `fresh` 的硬判据（reusable-worker-exists）不变。
 *
 * ⚠️ `rememberReuseCandidate()` **保留**：它是派发台账 `DISPATCH_CALLERS_KEY` 的写入方
 * （「谁派的 / 什么活」），台账在 `agent/disposed` 时还要释放，删了会变成只读死表。
 * 它现在不返回任何文案（只记账）。
 */
function rememberReuseCandidate(_ctx, callerSessionId, childSessionId, task) {
  // 批次 2（改动 13）：不再算推荐，只记台账。
  if (callerSessionId === '') return
  dispatchCallersState().set(childSessionId, { callerSessionId, task, at: Date.now() })
}

/**
 * 只读快照（诊断 / 离线单测用）。返回深拷贝，调用方改不坏内部状态。
 *
 * @returns {Record<string, { childSessionId: string, at: number, done: boolean }>}
 */
export function dispatchClaimsSnapshot() {
  try {
    const out = {}
    for (const [key, claim] of dispatchClaimsState().claims) out[key] = { ...claim }
    return out
  } catch {
    return {}
  }
}

/**
 * `duplicate-task` 的拒绝文案：说清是谁在做、做了多久、两条可执行出路。
 *
 * @param claim - 已有的去重记录。
 * @param slug - 归一化后的 task 标签。
 * @param now - 判定时刻。
 * @returns {string}
 */
function duplicateTaskMessage(claim, slug, now) {
  const id = typeof claim?.childSessionId === 'string' ? claim.childSessionId : '<unknown>'
  const at = typeof claim?.at === 'number' ? claim.at : now
  const seconds = Math.round(Math.max(0, now - at) / 100) / 10
  return (
    `\`task=${slug}\` is already running on worker ${id.slice(0, 8)} (${seconds}s).` +
    `to add requirements use \`blackpig_send_to_subagent(agent_id=${id})\`;` +
    'for a genuinely different job, use a different task label.'
  )
}

/**
 * 读一个可复用 worker 的模式（preset id）。
 *
 * 三种来源，按「便宜且可信」排序：
 *   ① 可复用行自带的模式字段（有的宿主版本在投影行上带 `preset` / `agentPreset`）；
 *   ② 活 agent 的会话头 `session.header.agentPreset`（worker 还活着时最可靠）；
 *   ③ 已落盘会话头 `sessionQuery.observeSession(id).header.agentPreset`（冷 worker 用）。
 *
 * ⚠️ 绝不把可复用行上的 `mode` 当模式用：那个字段是**生命周期**
 * （`continuable` / `one-shot` / `external`），与 preset 无关 —— 拿它比对会把
 * 每一次复用都误拒成 `reuse-mode-mismatch`。
 *
 * 全取不到 → `undefined`：调用方**跳过校验并 warn**，宁可漏拦也不误拒。
 *
 * @param ctx - 插件上下文。
 * @param rows - `reusableChildrenOf()` 的行（已含 `mode === 'continuable'`）。
 * @param id - 解析出的 worker id。
 * @param signal - 取消信号。
 * @returns {Promise<string|undefined>}
 */
async function reuseModeOf(ctx, rows, id, signal) {
  const row = Array.isArray(rows) ? rows.find((item) => item?.id === id) : undefined
  for (const field of ['preset', 'agentPreset', 'presetId']) {
    const value = row?.[field]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  let agents
  try {
    agents = ctx.get?.('agents')
  } catch {
    agents = undefined
  }
  if (agents !== undefined && agents !== null && typeof agents.get === 'function') {
    try {
      const preset = agents.get(id)?.session?.header?.agentPreset
      if (typeof preset === 'string' && preset.trim() !== '') return preset.trim()
    } catch {
      // 读不到就换下一个来源。
    }
  }
  let query
  try {
    query = ctx.get?.('sessionQuery')
  } catch {
    query = undefined
  }
  if (query !== undefined && query !== null && typeof query.observeSession === 'function') {
    let observation
    try {
      observation = await query.observeSession(id, { signal, projectionMode: 'none' })
      const preset = observation?.header?.agentPreset
      if (typeof preset === 'string' && preset.trim() !== '') return preset.trim()
    } finally {
      // lease 必须释放，否则会把冷读的 Session 钉在观察缓存里（容量 5）。
      try {
        observation?.[Symbol.dispose]?.call?.(observation)
      } catch {
        // 释放失败不影响判定结论。
      }
    }
  }
  return undefined
}

// ── 名册「只投一次」判定的纯函数（2027-01-01）────────────────────────────────
// 「当前上下文有没有名册」只看**当前可见面**：取法与宿主 dsh-agent-instructions 的
// `visibleBaselineSource()` 同源 —— `agent.session.surface.nodes` + `eventAt(seq)`，
// 压缩/替换后从 surface 摘掉的旧消息不算（否则丢了名册也判成「还在」）。
// 名册的 runtime-context 快照带 `source.kind='runtime-context'` + `sections`，
// 其 section 名固定 `blackpig-roster-index`；工具结果/其它消息按文本兜底扫描。
const ROSTER_INDEX_SECTION_NAME = 'blackpig-roster-index'

/** 名册文本哈希（与「上次已投」逐次比较；渲染结果变一个字符就算变化）。 */
function rosterIndexHashOf(text) {
  return createHash('sha1').update(text).digest('hex')
}

/** 在任意消息数据里找连续文本（工具结果、runtime-context 正文都走这里）。 */
function rosterTextInValue(value, text, depth = 0) {
  if (typeof value === 'string') return value.includes(text)
  if (value === null || typeof value !== 'object' || depth >= 10) return false
  if (Array.isArray(value)) {
    for (const item of value) if (rosterTextInValue(item, text, depth + 1)) return true
    return false
  }
  for (const item of Object.values(value)) {
    if (rosterTextInValue(item, text, depth + 1)) return true
  }
  return false
}

/**
 * 该会话**当前可见**的消息/surface 文本里是否确实包含这份名册。
 * 读不到 surface/eventAt 一律当「没有」（宁可重投，绝不误判为已投）。
 * 按 surface 顺序扫描全部节点：只要名册节点还在 surface 上（未被压缩/替换移走），
 * 模型就仍然看得见它。runtime-context 的 CLEARED 空快照只说明「当前快照为空」，
 * 不代表历史名册节点被移走，因此不得据此把 visible 判成 false（否则每步重投）。
 */
function rosterTextVisibleInSession(agent, text) {
  if (typeof text !== 'string' || text === '') return false
  const session = agent?.session
  const nodes = session?.surface?.nodes
  if (nodes === undefined || nodes === null || typeof session?.eventAt !== 'function') return false
  let visible = false
  let checked = 0
  for (const seq of nodes) {
    if (checked++ >= 4000) break
    let event
    try { event = session.eventAt(seq) } catch { continue }
    if (event === null || typeof event !== 'object') continue
    if (event.type === 'user/message') {
      const source = event.data?.source
      if (source?.kind === 'runtime-context' && Array.isArray(source.sections)) {
        for (const section of source.sections) {
          if (section?.name === ROSTER_INDEX_SECTION_NAME && section?.text === text) {
            visible = true
            break
          }
        }
      }
    }
    if (rosterTextInValue(event.data, text)) visible = true
  }
  return visible
}

/**
 * 名册投递判定（纯函数，apply 与探针共用）。
 * - 没有当前渲染文本 ⇒ none（返回空串，不更新状态）；
 * - 哈希与上次已投一致且当前可见面确实有当前名册 ⇒ skip（返回空串，不更新状态）；
 * - 首投 / 哈希变化 / 上下文里没有当前名册 ⇒ full（返回全文并更新记录）。
 * @param agent - 目标 agent（读 `agent.session`）。
 * @param currentText - 当前渲染出的名册全文。
 * @param deliveredRecord - 该会话上次已投记录 `{ hash, text }`。
 * @returns `{ decision: 'none'|'skip'|'full', record: { hash, text }|null }`。
 */
function rosterIndexDeliveryOf(agent, currentText, deliveredRecord) {
  if (typeof currentText !== 'string' || currentText === '') {
    return { decision: 'none', record: deliveredRecord ?? null }
  }
  const hash = rosterIndexHashOf(currentText)
  const previous = deliveredRecord !== null && typeof deliveredRecord === 'object' ? deliveredRecord : null
  if (previous !== null && previous.hash === hash) {
    if (rosterTextVisibleInSession(agent, currentText)) return { decision: 'skip', record: previous }
    return { decision: 'full', record: { hash, text: currentText } }
  }
  return { decision: 'full', record: { hash, text: currentText } }
}

/** `blackpig_query({})` 的 “already in context” 判定核心：确实有**当前**名册才回提示。 */
function rosterIndexVisibleForQuery(agent, currentText) {
  return typeof currentText === 'string' && currentText !== '' && rosterTextVisibleInSession(agent, currentText)
}

export const __testRosterIndexDeliveryOf = rosterIndexDeliveryOf
export const __testRosterIndexVisibleForQuery = rosterIndexVisibleForQuery
export const __testIsBlackpigTreeAgent = isBlackpigTreeAgent
export const __testTreePresetOfAgent = treePresetOfAgent
export const __testNoteCommittedPreset = noteCommittedPreset

/**
 * 装载本模块。
 *
 * @param ctx - preset scope 的插件上下文。
 * @param config - `{ enabled, selfPresetId, disabledPresets, toolsCachePath, ttlMs? }`。
 * @returns void。
 */
export function apply(ctx, config) {
  if (config?.enabled === false) return

  const warn = warnOnceFactory(ctx)
  // 工具面缓存的绝对路径：优先 `config.toolsCachePath`，否则按本次进程的 DSH_HOME 推导。
  // 见 toolsCachePathOf()：**不写 `~`**（homedir() 与 DSH_HOME 无关，隔离实例会踩生产 profile）。
  const cachePath = toolsCachePathOf(ctx, config)
  // ⚠️ 2026-11-07 修（R10，#5）：只判空串不 trim，配置写成 ' blackpigmodel ' 时 selfId 与
  // 名册里的 id 不相等 —— 名册把自己列出来、knownIds 不排除自己、presetUnusable 的
  // self-preset 闸也失效。guard-v10 的 normalizePresetId() 是 trim 后判空的，
  // 这里改成同一口径；正常无空格配置的取值逐字节不变。
  const configuredSelfId = typeof config?.selfPresetId === 'string' ? config.selfPresetId.trim() : ''
  const selfId = configuredSelfId !== '' ? configuredSelfId : 'blackpigmodel'

  /**
   * 彻底禁用的 preset id（`config.disabledPresets`）。
   *
   * 与基准文件里的 `hidden: true` **不是一回事**：
   *   · `hidden: true` 只让名册不显示它，`delegate` 仍能派（「我知道它，但别让大脑误选」）；
   *   · `disabledPresets` 是**派活的硬闸**，`delegate` 会回 `preset-disabled`（「这个部署不许用它」）。
   *
   * 只收非空字符串，其余丢弃并 warn 一次 —— 配置错误不该让整个工具坏掉。
   */
  const disabledPresets = (() => {
    const raw = config?.disabledPresets
    const picked = new Set()
    if (raw === undefined || raw === null) return picked
    if (!Array.isArray(raw)) {
      warn('config.disabledPresets must be an array of preset ids; it is ignored (got ' + typeof raw + ')')
      return picked
    }
    for (const item of raw) {
      if (typeof item !== 'string') {
        warn('config.disabledPresets contains a non-string entry; it is ignored (got ' + typeof item + ')')
        continue
      }
      const id = item.trim()
      if (id === '') continue
      picked.add(id)
    }
    return picked
  })()

  // ── 复用台账：路径本身已由 `blackpig-worklog.mjs` 落盘，这里只要一张「谁派的」台账 ──
  //
  // 不再订阅 `fs/observed`：那个事件只覆盖 `read` / `read_image`（约 1/3 调用），
  // shell 读与 `grep` / `glob` 全不发 —— 于是「读过」只是下界。
  // 现在路径来自记账员（profile 层监听子会话 `session/event` 的 `tool/call`），
  // 本模块只在派活成功时记一条 `childId → { callerSessionId, task, at }`。两个模块经
  // `Symbol.for('dsh-blackpig-mode:dispatch-tasks:v1')` 交换这一份只读元数据（不互相 import：
  // 一个在 preset 层、一个在 profile 层）。
  //
  // 批次 2（改动 13）：回执里的推荐行已删 —— 台账现在只服务 `agent/disposed` 的释放。
  // `config.reuseHint: false` 仍只关这张台账的写入（台账只服务 `agent/disposed` 的释放）；
  // 记账员的落盘由它自己的 `worklog: false` 单独控制 —— 两者独立。
  const reuseEnabled = config?.reuseHint !== false

  // ── 批二②：派活去重表的释放路径 ────────────────────────────────────────────
  // 子会话结束 = 那个 slug 可以再派。`agent/disposed` 是 emit（不是 serial），监听器
  // 抛错只被宿主 warn 掉、不会传染；这里仍整体包 try —— disposed 时 `session` 可能
  // 已被拆掉，我们的读路径必须容忍读不到（读不到就什么都不做）。
  // 注：`blackpig-file-guard.mjs` 也监听同一事件，但它管的是**它自己的**文件占用表；
  // 去重表是另一份状态（globalThis 上的另一个 Symbol），不能被它清掉，所以要自己注册。
  try {
    ctx.on('agent/disposed', (payload) => {
      try {
        const id = sessionIdOfAgent(payload?.agent)
        if (id === undefined) return
        // 改动 14：dispose 后注册表已摘掉这个 agent，但 payload.agent.session 在 detach 前仍可读。
        // 此刻抓 contextPressure 并把最终 ctxPct 存进 worklog；读不到/percent undefined 就跳过，
        // 绝不写 0（未知 ≠ 0），否则 query 会把已结束 worker 误报成「很空」。
        try {
          const occupancy = contextOccupancyOfSession(ctx, payload?.agent?.session)
          // 黑猪树守卫：非黑猪树 worker 不写 ~/.dsh/blackpig-worklog（派发台账里的 childId 仍算黑猪）。
          const worklogOwner = isBlackpigTreeAgent(ctx, payload?.agent) || dispatchCallersState().has(id)
          if (worklogOwner && occupancy?.skip !== true && typeof occupancy.percent === 'number') {
            // 改动 14：百分比连同分母（contextWindow）与抓取时刻一起落盘 —— 只有百分比
            // 无法复算 400/1000 还是 400/10000；窗口缺失时 recordCtxPct 只写百分比。
            recordCtxPct(id, occupancy.percent, Date.now(), occupancy.window)
          }
        } catch (error) {
          warn(
            'capturing ctxPct at agent/disposed failed; the worklog keeps no ctx snapshot. ' +
              'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
          )
        }
        releaseDispatchClaimsOf(dispatchClaimsState(), id)
        releaseDispatchCallerOf(id)
        cleanupCapabilitySession(id)
      } catch (error) {
        warn(
          'releasing dispatch claims of a disposed agent threw — a stale claim may outlive the session. ' +
            'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
        )
      }
    })
  } catch (error) {
    warn(`could not subscribe to agent/disposed: ${error instanceof Error ? error.message : String(error)}`)
  }

  // ── 2026-12-11（C2）：fresh 起点 —— 子会话「第一次 tool/call」抓一次 ctx ───────────
  // fresh 派出去的新 worker 在派活那一刻**会话还不存在**，所以拿不到起点；退一步，在它
  // 第一次真的动手时抓一次，写进派活台账的 `ctxAtStart`（来源标记 `first-call`）。
  // 拿不到投影就不写、不抛、只 warn 一次 —— 实验项，宁可没有也绝不编数字。
  // 只按 childId 记会跨轮串：同一个 child 被 reuse / accepted send 开新轮后，
  // 它这一轮第一次 tool/call 本应抓新起点，却被上一轮的标记挡住、
  // markCtxAtStart 又只写首条。按 (child, 宿主 runId) 记，runId 缺失时退回 child。
  const ctxStartSeen = new Set()
  try {
    ctx.on('session/event', (session, event) => {
      try {
        if (event === null || typeof event !== 'object') return
        if (event.type === 'agent-preset/selected') {
          // 切模式事件：记已提交选择，并立刻注销该会话的名册索引（切回黑猪由 pre-step 重装）。
          const sid = typeof session?.id === 'string' && session.id !== ''
            ? session.id
            : (typeof session?.header?.id === 'string' ? session.header.id : '')
          const selected = typeof event.data?.agentPreset === 'string' ? event.data.agentPreset : ''
          if (sid !== '' && selected !== '') noteCommittedPreset(sid, selected)
          if (sid !== '') {
            const record = rosterIndexDisposers.get('sid:' + sid)
            if (record !== undefined && record.agent !== undefined && record.agent !== null) {
              const stillBlackpig = selected !== ''
                ? isBlackpigTreeAgent(ctx, record.agent, selected)
                : isBlackpigTreeAgent(ctx, record.agent)
              if (!stillBlackpig) disposeRosterIndex(record.agent)
            } else if (selected !== '' && BLACKPIG_TREE_PRESET_IDS.has(selected)) {
              // 从非黑猪切回黑猪：立刻重装（投影可能还没推进，pre-step 也会再兜一次）。
              let live
              try { live = serviceNoInject(ctx, 'agents')?.get?.(sid) } catch { live = undefined }
              if (live !== undefined && live !== null) installRosterIndex(live)
            }
          }
          return
        }
        if (event.type !== 'tool/call') return
        const header = session?.header
        const isSub = header?.origin === 'subagent'
          || (typeof header?.parentSession === 'string' && header.parentSession !== '')
          || (typeof header?.delegationDepth === 'number' && header.delegationDepth > 0)
        if (!isSub) return
        const sessionId = typeof session?.id === 'string' && session.id !== ''
          ? session.id
          : (typeof header?.id === 'string' ? header.id : '')
        if (sessionId === '') return
        // 黑猪树守卫：只处理黑猪 roster 派发台账登记过的 child（外来会话零处理）。
        if (!dispatchCallersState().has(sessionId)) return
        const roundKey = `${sessionId}\u0000${roundIdOfChild(sessionId) ?? ''}`
        if (ctxStartSeen.has(roundKey)) return
        const caller = dispatchCallersState().get(sessionId)?.callerSessionId
        if (typeof caller !== 'string' || caller === '') return
        ctxStartSeen.add(roundKey)
        const occupancy = contextOccupancyOfSession(ctx, session)
        if (occupancy?.skip === true || typeof occupancy.percent !== 'number') {
          warn(
            `[ctxAtStart] first tool/call of child=${sessionId.slice(0, 8)} had no readable contextPressure ` +
              `(${occupancy?.reason ?? 'percent undefined'}); nothing written — ctx growth falls back to reuse-only.`,
          )
          return
        }
        markCtxAtStart({ callerSessionId: caller, childId: sessionId, pct: occupancy.percent, window: occupancy.window, from: 'first-call', roundId: roundIdOfChild(sessionId), warn })
      } catch (error) {
        warn('capturing ctxAtStart on the first tool/call threw; the tool call itself is unaffected. ' + (error instanceof Error ? error.message : String(error)))
      }
    },
    // `{ global: true }` 是必需的：本模块挂在 preset 层（带 preset 标签），不加就收不到
    // **别的 preset** 派出的子会话事件（记账员挂在 profile 层才是零差异）。这一点与
    // `blackpig-worklog.mjs` 的注释互为镜像，别照抄那边的「不需要」。
    { global: true })
  } catch (error) {
    warn(`could not subscribe to session/event for ctxAtStart: ${error instanceof Error ? error.message : String(error)}`)
  }

  /**
   * 取服务。Cordis 的服务查找沿父链上溯，preset 内的 scope 也能取到宿主平面那一份。
   *
   * @param serviceName - 服务名。
   * @returns 服务实例或 undefined。
   */
  const serviceOf = (serviceName) => {
    try {
      const service = ctx.get?.(serviceName)
      if (service !== undefined && service !== null) return service
    } catch {
      // 取不到不是致命错误，调用方会给出可读的拒绝。
    }
    return undefined
  }

  /**
   * 模式名册的**唯一**渲染入口（批次 2，改动 11）。
   *
   * `blackpig_start_task({list: true})` 与 `blackpig_query({})` 都走这里 —— 两份名册
   * 各写一遍渲染必然漂。`{list:true}` 保留为**转发**（兼容旧调用与 guard 的 `list` 粘滞
   * 豁免判断 `exec.arguments.list === true`），实现只有这一份。
   *
   * @param exec - 工具执行上下文（取探针 parent / signal）。
   * @returns `Promise<object>` 工具回执。
   */
  const renderRosterReceipt = async (exec) => {
    // 1.1.0：允许当场实测（派探针、**等它跑完**再读请求头），不设超时。
    const live = await collectLive(ctx, selfId, { capture: true, parent: exec?.agent ?? null, signal: exec?.signal, cachePath, config })
    if (live === null) {
      return {
        ok: true,
        message: 'live roster unavailable: tools.getAll is missing (0.3.0 tool surface API)',
        degraded: ['live-roster-unavailable'],
      }
    }
    const rendered = renderRows(live)
    let sessionId = ''
    try { sessionId = callerSessionIdsOf(exec?.agent ?? null)[0] ?? '' } catch { sessionId = '' }
    const poolLines = sessionId === '' ? [] : await modelPoolRosterLines(ctx, sessionId, exec?.signal)
    const message = poolLines.length === 0 ? rendered.text : `${rendered.text}\n\n${poolLines.join('\n')}`
    return {
      ok: true,
      message,
      ...rendered.degraded.length === 0 ? {} : { degraded: rendered.degraded },
    }
  }

  // ── 2026-12-28 首回合编号名册注入（常驻；文本 == blackpig_query() 无参返回）──────
  // 宿主 PromptContext.text 只接受 string | ((ctx) => string)（不能 async，见
  // dsh-system-prompt/src/index.ts:120），且 context 文本在 assemble 里同步求值；
  // 因此真正的首回合保证放在异步 `system-prompt/assemble` 瀑布里：先 await 名册渲染，
  // 再改写已解析的 context 文本（名称已按 required:true 注册，抑制态仍被宿主保留）。
  // 预热（apply 延后一拍 + agent/created）只作缓存兜底。
  const rosterIndexCache = new Map()
  const rosterIndexWarm = new Map()
  const rosterIndexInstalled = new WeakSet()
  const rosterIndexSessions = new Set()
  // key → { agent, dispose }：scope.inject 的 disposer + 它安装的 agent。切模式时按 key 注销。
  const rosterIndexDisposers = new Map()
  // 每会话「上次已投」记录：{ hash, text }。与缓存（当前渲染）分开，空串返回不写这里。
  const rosterIndexDelivered = new Map()
  let sharedRosterIndexText = ''
  let sharedWarm = null
  // 缓存 key 用会话 id 而不是 agent 对象：注册闭包里的 agent 与 pre-step 的 payload.agent
  // 可能是不同对象，按对象 key 会永远命中不了。
  const rosterIndexKeyOf = (agent) => {
    const sid = agent?.session?.id ?? agent?.session?.header?.id ?? agent?.id
    return typeof sid === 'string' && sid !== '' ? 'sid:' + sid : agent
  }
  const storeRosterIndexText = (agent, text) => {
    if (typeof text !== 'string' || text === '') return false
    rosterIndexCache.set(rosterIndexKeyOf(agent), text)
    if (sharedRosterIndexText === '') sharedRosterIndexText = text
    return true
  }
  const renderRosterTextNow = (exec) => renderRosterReceipt(exec).then((receipt) => {
    const text = receipt && typeof receipt.message === 'string' ? receipt.message : ''
    return text
  }).catch((error) => {
    warn(`rendering the roster index failed: ${error instanceof Error ? error.message : String(error)}`)
    return ''
  })
  const renderRosterIndexFor = (key, exec, agentForKey = null) => {
    const existing = rosterIndexWarm.get(key)
    if (existing !== undefined) return existing
    const pending = renderRosterReceipt(exec).then((receipt) => {
      const text = receipt && typeof receipt.message === 'string' ? receipt.message : ''
      if (text !== '') {
        if (key === null) sharedRosterIndexText = text
        else {
          rosterIndexCache.set(key, text)
          if (agentForKey !== null) storeRosterIndexText(agentForKey, text)
        }
      }
      return text
    }).catch((error) => {
      warn(`prewarming the roster index failed: ${error instanceof Error ? error.message : String(error)}`)
      return ''
    }).finally(() => { rosterIndexWarm.delete(key) })
    rosterIndexWarm.set(key, pending)
    return pending
  }
  /**
   * 注销一个 agent 的名册索引并清掉它的全部状态（缓存/投递记录/预热/会话登记/安装标记）。
   * agent 可以是安装时的对象，也可以是同一会话的另一个对象（按 session id 归并）。
   */
  const disposeRosterIndex = (agent) => {
    if (agent === undefined || agent === null) return
    const key = String(rosterIndexKeyOf(agent))
    const record = rosterIndexDisposers.get(key)
    if (record !== undefined) {
      rosterIndexDisposers.delete(key)
      try { record.dispose?.() } catch { /* 注销失败不影响清状态 */ }
    }
    rosterIndexCache.delete(key)
    rosterIndexDelivered.delete(key)
    rosterIndexWarm.delete(key)
    rosterIndexSessions.delete(key)
    try {
      if (record?.agent !== undefined && record?.agent !== null) rosterIndexInstalled.delete(record.agent)
    } catch { /* ignore */ }
    try { rosterIndexInstalled.delete(agent) } catch { /* ignore */ }
  }
  const installRosterIndex = (agent) => {
    if (agent === undefined || agent === null) return
    // 黑猪树守卫：非黑猪树会话不安装 / 不预热名册索引（零注入）。
    if (!isBlackpigTreeAgent(ctx, agent)) return
    const scope = agent?.ctx
    if (scope === undefined || scope === null || typeof scope.inject !== 'function') return
    if (rosterIndexInstalled.has(agent)) return
    const keyOfAgent = String(rosterIndexKeyOf(agent))
    const existing = rosterIndexDisposers.get(keyOfAgent)
    if (existing !== undefined) {
      // 同一会话已安装（pre-step 的 payload.agent 可能是另一个对象）：沿用旧注册，不重装。
      try { rosterIndexInstalled.add(existing.agent) } catch { /* ignore */ }
      try { rosterIndexInstalled.add(agent) } catch { /* ignore */ }
      return
    }
    rosterIndexSessions.add(keyOfAgent)
    const fiber = scope.inject(['systemPrompt'], (agentScope) => {
      agentScope.systemPrompt.context({
        name: 'blackpig-roster-index',
        order: 1000,
        required: true,
        interpolate: false,
        text: () => {
          // 请求时复查（不只安装时判一次）：切走 preset 后即使注销还没跑到也绝不再注入。
          if (!isBlackpigTreeAgent(ctx, agent)) return ''
          const key = rosterIndexKeyOf(agent)
          const cached = rosterIndexCache.get(key) || rosterIndexCache.get(agent) || sharedRosterIndexText
          if (cached === '') {
            warn(`roster index text requested before it was ready (key=${String(key)})`)
            void renderRosterIndexFor(key, { agent })
            return ''
          }
          const delivery = rosterIndexDeliveryOf(agent, cached, rosterIndexDelivered.get(key))
          if (delivery.decision === 'skip') return ''
          if (delivery.decision === 'full') rosterIndexDelivered.set(key, delivery.record)
          return cached
        },
      })
    })
    rosterIndexDisposers.set(keyOfAgent, {
      agent,
      dispose: () => { try { fiber?.dispose?.() } catch { /* ignore */ } },
    })
    rosterIndexInstalled.add(agent)
    void renderRosterIndexFor(rosterIndexKeyOf(agent), { agent }, agent)
  }
  // 绑载即预热：延后一拍，避免在插件 apply 内同步等待服务；结果只作缓存兜底。
  if (sharedWarm === null) {
    const timer = setTimeout(() => { sharedWarm = renderRosterIndexFor(null, { agent: null }) }, 0)
    timer.unref?.()
  }
  try {
    const agentsService = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    for (const agent of agentsService?.list?.() ?? []) installRosterIndex(agent)
    ctx.on('agent/created', ({ agent }) => installRosterIndex(agent))
    ctx.on('agent/disposed', ({ agent }) => {
      disposeRosterIndex(agent)
      const key = rosterIndexKeyOf(agent)
      rosterIndexCache.delete(key)
      rosterIndexDelivered.delete(key)
      rosterIndexWarm.delete(key)
      rosterIndexSessions.delete(String(key))
    })
  } catch (error) {
    warn(`could not install the first-turn roster index: ${error instanceof Error ? error.message : String(error)}`)
  }
  // 宿主 PromptContext.text 只能同步（dsh-system-prompt/src/index.ts:120），首回合 assemble
  // （dsh-agent-loop/src/agent.ts:301）求值时缓存可能尚未就绪；assemble 之后、请求构造
  // （:466）之前是 agent/pre-step（:303-316），紧接 :438-442 的 refreshContext 会按当前
  // provider 快照重算 context.text，:441-464 再把重算后的 runtime-context 投影进首请求。
  // 所以 pre-step 只负责 await 渲染写缓存，不再追加额外 user 消息——否则会与刷新后的
  // runtime-context 各带一份名册（验收实测请求#1/#2 各多出一条 3829 字符副本）。
  try {
    ctx.on('agent/pre-step', async (payload, next) => {
      const agent = payload?.agent
      // 黑猪树守卫：非黑猪树会话不渲染 / 不写名册缓存。
      if (!isBlackpigTreeAgent(ctx, agent)) {
        // 守卫失败：注销并清状态，切模式立即失效（不等 agent/disposed）。
        disposeRosterIndex(agent)
        return typeof next === 'function' ? next() : undefined
      }
      // 黑猪树（含从别的模式切回来）确保已安装；已安装时幂等。
      installRosterIndex(agent)
      const key = agent === undefined || agent === null ? '' : String(rosterIndexKeyOf(agent))
      const presetOfAgent = agent?.session?.header?.agentPreset
      const isCoordinator = agent !== undefined && agent !== null
        && (rosterIndexInstalled.has(agent) || rosterIndexSessions.has(key) || (typeof presetOfAgent === 'string' && presetOfAgent === selfId))
      if (isCoordinator) {
        try {
          const text = await Promise.race([
            renderRosterTextNow({ agent, signal: payload?.signal }),
            new Promise((resolve) => { const t = setTimeout(() => resolve(''), 4000); t.unref?.() }),
          ])
          const stored = storeRosterIndexText(agent, text)
          warn(`roster index agent/pre-step warm key=${key} chars=${text.length} stored=${stored}`)
        } catch (error) {
          warn(`prewarming the roster index at agent/pre-step failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      return typeof next === 'function' ? next() : undefined
    }, { global: true })
  } catch (error) {
    warn(`could not subscribe to agent/pre-step for the roster index: ${error instanceof Error ? error.message : String(error)}`)
  }
  /** 无参查询在「协调者已注入名册」时返回的短提示（逐字；不附工具/技能表）。
   *  机制注：宿主 runtime-context 快照按内容去重（相同内容只保留一份，首次/内容变化/上下文里
   *  没有时才注入），并非每回合重发，所以措辞不带 "each turn"。 */
  const ROSTER_ALREADY_IN_CONTEXT_MESSAGE =
    'Roster already in context; refresh:true for a fresh index.'
  /** 该调用者可见上下文里是否确实已有**当前**名册（只对已注册且缓存非空的协调者生效）。 */
  const rosterIndexInjectedFor = (exec) => {
    const sender = exec?.agent ?? null
    if (sender === null || sender === undefined) return false
    const key = rosterIndexKeyOf(sender)
    if (!rosterIndexInstalled.has(sender) && !rosterIndexSessions.has(String(key))) return false
    const cached = rosterIndexCache.get(key) || rosterIndexCache.get(sender) || sharedRosterIndexText
    return rosterIndexVisibleForQuery(sender, cached)
  }

  /**
   * 工具优先：从与 renderRows 同源的 live 行构造**结构化**快照（不解析展示文本）。
   * - 全局工具编号：rows 顺序 × 每模式 tools 顺序，首现发号（与 renderRows 同规则）。
   * - 全局技能编号：同上，但技能带真实 modelInvocable 元数据（不可调用 = 不能加载）。
   * - 每模式 skills 记录 {name, modelInvocable}：worker 的 tool-skill 被 disabled ⇒ hasSkillTool=false。
   * - 可选模式：非 self、非 broken、非 disabled、工具面可信（live:true）且非空。
   */
  const buildMatchSnapshot = async (exec) => {
    const live = await collectLive(ctx, selfId, { capture: false, parent: exec?.agent ?? null, signal: exec?.signal, cachePath, config })
    if (live === null) return null
    const registry = serviceOf('agentPresets')
    const listed = registry && typeof registry.list === 'function' ? await safeList(registry) : { ok: false, rows: [] }
    const registryRows = listed.ok ? listed.rows : []
    const toolNumber = new Map()
    for (const row of live) {
      for (const raw of Array.isArray(row?.tools) ? row.tools : []) {
        const name = String(raw)
        if (!toolNumber.has(name)) toolNumber.set(name, toolNumber.size + 1)
      }
    }
    const toolIndex = [...toolNumber.entries()].map(([name, index]) => ({ index, name }))
    const skillNumber = new Map()
    for (const row of live) {
      if (row?.live !== true || !Array.isArray(row.skills)) continue
      for (const raw of row.skills) {
        const name = typeof raw === 'string' ? raw : String(raw?.name ?? '')
        if (name === '' || skillNumber.has(name)) continue
        skillNumber.set(name, skillNumber.size + 1)
      }
    }
    const skillIndex = [...skillNumber.entries()].map(([name, index]) => ({ index, name }))
    const modes = []
    for (const row of live) {
      if (row === null || typeof row !== 'object') continue
      const short = 'mode-' + shortCodeOf(row.id)
      const regRow = registryRows.find((r) => r && r.id === row.id)
      const broken = regRow && typeof regRow.broken === 'string' && regRow.broken !== ''
      const selectable = row.live === true && row.id !== selfId && !disabledPresets.has(row.id) && !broken
      const reason = row.id === selfId ? 'self-preset'
        : disabledPresets.has(row.id) ? 'preset-disabled'
          : broken ? 'preset-broken'
            : row.live !== true ? 'unknown-tool-surface' : undefined
      const skills = (Array.isArray(row.skills) ? row.skills : [])
        .map((s) => (typeof s === 'string'
          ? { name: s, modelInvocable: true }
          : s && typeof s === 'object'
            ? { name: String(s.name ?? ''), modelInvocable: s.modelInvocable === true }
            : null))
        .filter((s) => s && s.name !== '')
      // 真实 skill 工具可调用性：只用该模式**实测工具面**里有没有 `skill` 这个工具名。
      // 这是运行时事实（worker 的 tool-skill 被 disabled ⇒ 其工具面无 skill），
      // 不硬编码任何 preset id / 插件模块名，也不靠 skills.list 的声明。
      const haveTools = Array.isArray(row.tools) ? row.tools.map(String) : []
      const hasSkillTool = haveTools.includes('skill')
      modes.push({
        short,
        tools: haveTools,
        skills,
        hasSkillTool,
        selectable,
        ...(reason ? { reason } : {}),
      })
    }
    return { toolIndex, skillIndex, modes }
  }

  // ── 批次 2（改动 11）：`blackpig_query` 的四个模式都在同一条判定链上 ──────────
  //
  // 这里把「取哪一份名单 / 哪一份报告」的判定集中写一次：工具体（下面的 register）与
  // 名册转发共用同一个函数，避免两条路径各自解释「什么算命中」。
  //
  // 判定顺序写死：`detail` → `search` → `near` → 空对象（模式名册）。
  /**
   * `blackpig_query` 的判定链（纯只读）。
   *
   * @param args - 工具参数。
   * @param exec - 工具执行上下文。
   * @returns `Promise<object>` 工具回执。
   */
  const queryAnswer = async (args, exec) => {
    const sender = exec?.agent ?? null
    const detail = typeof args?.detail === 'string' ? args.detail.trim() : ''
    const search = typeof args?.search === 'string' ? args.search.trim() : ''
    const nearRaw = args?.near
    const nearBlank = nearRaw === undefined || nearRaw === null || (typeof nearRaw === 'string' && nearRaw.trim() === '')
    const ignored = []
    if (detail !== '') {
      if (search !== '') ignored.push('search')
      if (!nearBlank) ignored.push('near')
    } else if (search !== '') {
      if (!nearBlank) ignored.push('near')
    }
    const note = ignored.length === 0 ? '' : `\n(ignored: ${ignored.join(', ')} — precedence is detail → search → near → roster)`
    if (detail !== '') {
      const out = await queryWorkerDetail(ctx, detail, sender, exec?.signal)
      return { ...out, message: out.message + note }
    }
    if (search !== '') {
      const out = await queryOwnSessionLog(ctx, sender, search, exec?.callId)
      return { ...out, message: out.message + note }
    }
    // 判定顺序的最后两档：`near` → 空对象（模式名册）。
    //   · 省略 / null / 空字符串 / 全空白字符串 ⇒ 等价无参，回模式名册；
    //   · 非空相对路径、非字符串、或其它无法当绝对路径/`*` 的值 ⇒ 拒绝，回同一句拒错原文。
    if (nearBlank) {
      const wantsRefresh = args?.refresh === true
      const roster = await renderRosterReceipt(exec)
      const currentText = String(roster?.message ?? '')
      const sender = exec?.agent ?? null
      if (sender !== null && sender !== undefined && currentText !== '') {
        try { storeRosterIndexText(sender, currentText) } catch { /* 刷新缓存失败不影响本次返回 */ }
      }
      if (!wantsRefresh && rosterIndexInjectedFor(exec)) {
        if (sender !== null && sender !== undefined && currentText !== '') {
          try { rosterIndexDelivered.set(rosterIndexKeyOf(sender), { hash: rosterIndexHashOf(currentText), text: currentText }) } catch { /* 状态记录失败不影响已投提示 */ }
        }
        return { ok: true, message: ROSTER_ALREADY_IN_CONTEXT_MESSAGE + note }
      }
      if (sender !== null && sender !== undefined && currentText !== '') {
        try { rosterIndexDelivered.set(rosterIndexKeyOf(sender), { hash: rosterIndexHashOf(currentText), text: currentText }) } catch { /* 状态记录失败不影响本次返回 */ }
      }
      return { ...roster, message: currentText + note }
    }
    const near = typeof nearRaw === 'string' ? nearRaw.trim() : ''
    if (near === '' || (near !== '*' && !/^[A-Za-z]:[\\/]|^\//.test(near))) {
      return { ok: false, reason: 'near-required', stop: false, message: QUERY_NEAR_REQUIRED_MESSAGE }
    }
    const listed = await queryWorkerList(ctx, sender, near)
    return { ok: true, message: listed.lines.join('\n') + note }
  }

  /** 工具优先匹配回执文案（失败 / 最接近模式回退 / 完整覆盖；机器可读码一字不改）。 */
  function formatMatchReceipt(result, sessionId) {
    if (result.ok !== true) {
      const misses = (result.rejected || [])
        .filter((r) => Array.isArray(r.missingTools) && r.missingTools.length > 0)
        .map((r) => `${r.short}: ${r.missingTools.join(', ')}`)
        .slice(0, 6)
      const unknownTools = [
        ...(Array.isArray(result.unknownToolIndices) ? result.unknownToolIndices.map((v) => `index ${v}`) : []),
        ...(Array.isArray(result.unknownToolNames) ? result.unknownToolNames.map((v) => `name ${JSON.stringify(v)}`) : []),
      ]
      const unknownSkills = [
        ...(Array.isArray(result.unknownSkillIndices) ? result.unknownSkillIndices.map((v) => `index ${v}`) : []),
        ...(Array.isArray(result.unknownSkillNames) ? result.unknownSkillNames.map((v) => `name ${JSON.stringify(v)}`) : []),
      ]
      return [
        `No mode covers this request (${result.reason}).`,
        unknownTools.length ? `Unknown tools: ${unknownTools.join(', ')} - not in the current roster.` : '',
        unknownSkills.length ? `Unknown skills: ${unknownSkills.join(', ')} - not in the current roster.` : '',
        unknownTools.length || unknownSkills.length
          ? 'Unknown names/indices are never guessed: pick a listed entry.'
          : '',
        misses.length ? 'Missing tools per mode (not covered): ' + misses.join('; ') : '',
        result.nextAction || '',
        'No mode was recommended; do NOT pick a mode from memory.',
      ].filter(Boolean).join('\n')
    }
    if (result.closest === true) {
      const missingTools = Array.isArray(result.missingTools) ? result.missingTools : []
      const missingSkills = Array.isArray(result.missingSkills) ? result.missingSkills : []
      const extraTools = Array.isArray(result.extraTools) ? result.extraTools : []
      const selected = Array.isArray(result.matched) && result.matched[0] ? result.matched[0].short : 'unknown'
      const lines = [
        `Closest mode selected — missing requested tools: ${missingTools.length > 0 ? missingTools.join(', ') : '(none)'}`,
      ]
      if (missingSkills.length > 0) lines.push(`Missing requested skills: ${missingSkills.join(', ')}`)
      if (extraTools.length > 0) {
        lines.push(`extra: ${extraTools.slice(0, 8).join(', ')}${extraTools.length > 8 ? ` (+${extraTools.length - 8} more)` : ''}`)
      }
      lines.push(`Selected mode: ${selected} (covers ${result.coveredTools}/${result.requestedToolCount} requested tools).`)
      return lines.join('\n')
    }
    return 'Mode matched.'
  }

  /** 统一失败回执：`stop:true` 表示别重试，`nextAction` 给可恢复的替代路径。 */

  /**
   * 把「这个 preset 跑在哪个子会话里」记进工具面缓存。
   *
   * 只写 `childId`（+ 时间），**不覆盖已有的 `tools`**：下次 `list: true` 可以回看该子会话，
   * 它若已结束且比缓存新就顺手刷新工具表，省掉再派一个探针。写缓存失败只 warn，不影响派活回执。
   *
   * @param presetId - 派活目标 preset。
   * @param childId - 子会话 id。
   * @returns `Promise<void>`。
   */
  const recordChildCapture = async (presetId, childId) => {
    await writeToolsCache(ctx, cachePath, (presets) => {
      const previous = presets[presetId] !== null && typeof presets[presetId] === 'object' ? presets[presetId] : {}
      presets[presetId] = {
        tools: Array.isArray(previous.tools) ? previous.tools : [],
        capturedAt: typeof previous.capturedAt === 'number' ? previous.capturedAt : 0,
        childId,
      }
    }, warn)
  }

  const failure = (reason, message, options = {}) => ({
    ok: false,
    reason,
    message,
    stop: options.stop === true,
    ...options.nextAction === undefined ? {} : { nextAction: options.nextAction },
    ...options.presetId === undefined ? {} : { presetId: options.presetId },
    evidence: {
      // 2026-11-02：`inAllowed` 已删除。它是白名单时代的字段，恒为 true 后
      // 变成一个永远说不成任何话的字段（"没有被名单拦住"在名单不存在时无意义）。
      broken: options.broken ?? null,
      presetId: options.presetId ?? null,
      childSessionId: null,
      // 只声明**真的验证过什么**。没回读子会话事件，就不要用 mounted / presetEventSeen
      // 这种"看起来验过"的字段 —— 它们恒为初始值，会误导调用方。
      //
      // 2026-11-07 修（R9，#6）：OUTPUT_SCHEMA 没有为 level 定义枚举，只定义了
      // mount-only 的含义（preset 被请求**且子会话已启动**）。failure() 的
      // childSessionId 恒为 null，所以这里不能再用 mount-only 冒充「已挂载」。
      // 不造 schema 外的枚举值：level: null = 没有层级声明，mounted: false = 明确未挂载。
      level: null,
      mounted: false,
    },
    ...options.degraded === undefined ? {} : { degraded: options.degraded },
  })

  /**
   * 取调用方（sender）自己的 durable 子会话目录里的**可续** worker（mode === 'continuable'）。
   *
   * 数据源 = compat.readCallerChildCatalog()：主路径 sessionQuery.subagentCatalog 投影，
   * 退路 subagents.listDescendants()。这是**客观名册**，只在此刻的调用里读取，不进
   * 每轮上下文、不缓存进模型上下文。读不到（searched:false）时返回 null —— 与
   * 「名册为空」区分：读不到时不施加硬判据（宁可漏拦，不可把查询故障变成拒活）。
   *
   * @param sender - 调用方 agent。
   * @param signal - 取消信号。
   * @returns {Promise<Array|null>} 可续 worker 行数组（可能空）；null = 目录读不到。
   */
  const reusableChildrenOf = async (sender, signal) => {
    let sub
    try {
      sub = ctx.get?.('subagents')
    } catch {
      sub = undefined
    }
    const catalog = await readCallerChildCatalog(ctx, sub, sender, signal)
    if (catalog.searched !== true) return null
    const rows = catalog.rows.filter((row) => row?.mode === 'continuable')
    // New-task candidates only: workers at/above the occupancy cutoff are not
    // recommended or forced into reuseId/fresh choice. Already-bound work is
    // handled by explicit reuse/send validation below, not by hiding it here.
    const out = []
    for (const row of rows) {
      const decision = newTaskOccupancyOf(ctx, row?.id)
      if (decision.eligible) out.push(row)
    }
    return out
  }

  /**
   * 按 INPUT 路径相关性筛可续 worker（2026-12-06「按 INPUT 路径相关性的复用闸」）。
   *
   * 对每个可续 worker 读它的 worklog 本地只读副本（`readWorklogOf()`），对每条 INPUT
   * 路径用 `recordHitsInput()` 判定（**与 `blackpig_query({near})` 同一个判据**：方向敏感
   * ——recorded 必须是 query 本身或 query 的子路径，祖先目录不算；`search` 还要求 recorded
   * 形似具体文件）。保留命中项的 `kind`。TTL 过期 / 50 条饱和的命中打 `expired` 标（照旧
   * 列出、只提示「可能不准」）。分类：
   *   · 强（读过 / 找过）：`read` / `shell-read` / `search`；
   *   · 弱（写过，未必读过原文）：`write` / `shell-write`。
   *
   * 另外收集 `dirSearched`：INPUT 是文件、worker 只 `search` 过它所在目录（没搜到文件本身）
   * —— 这是「可能相关但证据不足」，**不进相关候选、不参与强制选择**，只在回执里单列一行，
   * 免得「搜过祖先目录」又被算成碰过该文件（2026-12-06 的真实误报）。
   *
   * 失败安全：单条读不到 / 解析失败一律当「没碰过」，绝不让记账故障变成拒活。
   *
   * @param reusable - `reusableChildrenOf()` 的可续 worker 行数组。
   * @param inputPaths - `inputPathsOf()` 的绝对路径数组（已规范化 / 小写）。
   * @returns {Array<{ id: string, hits: Array<{ path: string, kind: string }>, expired: boolean, dirSearched: string[] }>}
   */
  const relatedWorkersOf = (reusable, inputPaths) => {
    const out = []
    if (!Array.isArray(reusable) || !Array.isArray(inputPaths) || inputPaths.length === 0) return out
    const now = Date.now()
    for (const row of reusable) {
      const childId = typeof row?.id === 'string' ? row.id : ''
      if (childId === '') continue
      const record = readWorklogOf(childId) ?? readWorklogRecord(childId)
      const items = Array.isArray(record?.items) ? record.items : []
      if (items.length === 0) continue
      const updatedAt = typeof record?.updatedAt === 'number' ? record.updatedAt : 0
      const recordExpired = record !== null && now - updatedAt > QUERY_PATH_TTL_MS
      const historySaturated = items.length >= WORKLOG_ITEMS_MAX
      const hits = []
      let expired = recordExpired || historySaturated
      for (const item of items) {
        if (typeof item?.path !== 'string') continue
        if (typeof item?.kind !== 'string' || item.kind === '') continue
        if (!inputPaths.some((inputPath) => recordHitsInput(inputPath, item))) continue
        hits.push({ path: item.path, kind: item.kind })
        if (typeof item.at === 'number' && now - item.at > QUERY_PATH_TTL_MS) expired = true
      }
      // 只搜过 INPUT 所在目录（search + 目录形态）且没进 hits：弱信号，单列不硬拦。
      const dirSearched = items
        .filter((item) => inputPaths.some((inputPath) => queryDirSearchHits(inputPath, item)))
        .map((item) => item.path)
      if (hits.length === 0 && dirSearched.length === 0) continue
      out.push({ id: childId, hits, expired, dirSearched })
    }
    return out
  }

  // 批次 2（改动 12/13）：`renderReuseCandidates()` 已删除 —— 拒绝回执不再给候选，只给数量
  // 并指路 `blackpig_query({near})`。留着这个函数会让下一个人以为「候选还能给、只是当前关掉了」。

  /**
   * 读任意一个会话 id 的父会话（活 agent 优先，冷会话退 `sessionQuery.observeSession`）。
   *
   * 只服务「worker 不传 question 时沿 parentSessionId 往上找」这一条路径；正常协调者
   * 派活完全不调用它（零成本）。任何失败返回 '' —— 继承链断掉时按「找不到」处理，
   * 仍然允许派活（绝不因为查父会话失败而拒活）。
   *
   * @param sessionId - 要查父会话的会话 id。
   * @param signal - 取消信号。
   * @returns 父会话 id 或 ''。
   */
  const parentSessionIdOf = async (sessionId, signal) => {
    if (typeof sessionId !== 'string' || sessionId === '') return ''
    try {
      const live = serviceNoInject(ctx, 'agents')?.get?.(sessionId)
      const header = live?.session?.header
      const parent = header?.parentSession ?? header?.parentId
      if (typeof parent === 'string' && parent !== '') return parent
    } catch {
      // 活 agent 读不到，继续冷读。
    }
    let query
    try {
      query = serviceNoInject(ctx, 'sessionQuery')
    } catch {
      query = undefined
    }
    if (query === undefined || query === null || typeof query.observeSession !== 'function') return ''
    let observation
    try {
      observation = await query.observeSession(sessionId, { signal, projectionMode: 'none' })
      const header = observation?.header
      const parent = header?.parentSession ?? header?.parentId
      return typeof parent === 'string' ? parent : ''
    } catch {
      return ''
    } finally {
      // 与 reuseModeOf() 同款：lease 必须释放，否则冷会话会被钉在观察缓存里。
      try {
        observation?.[Symbol.dispose]?.call?.(observation)
      } catch {
        // 释放失败不影响继承结论。
      }
    }
  }

  /**
   * 非 root 调用方不传 `question` 时，沿 `parentSessionId` 往上找最近的可继承问题。
   *
   * 从**直接父会话**开始（调用方自己的清单即便存在也不算「父会话当前所在的问题」），
   * 最多 8 跳，防环。找到就返回问题 id 与其**归属会话 id**（登记必须写进归属会话的
   * 清单，而不是调用方自己的空清单）。
   *
   * 找不到 ⇒ `undefined`：调用方必须允许派活、只是不登记。
   *
   * @param caller - 调用方 agent。
   * @param signal - 取消信号。
   * @returns `{ sessionId, questionId }` 或 undefined。
   */
  const inheritedQuestionOfCaller = async (caller, signal) => {
    let cursor = immediateParentOf(caller)
    const visited = new Set()
    for (let hop = 0; hop < 8; hop += 1) {
      if (typeof cursor !== 'string' || cursor === '' || visited.has(cursor)) break
      visited.add(cursor)
      const questionId = inheritableQuestionOf(cursor)
      if (questionId !== undefined) return { sessionId: cursor, questionId }
      cursor = await parentSessionIdOf(cursor, signal)
    }
    return undefined
  }

  /**
   * 派活给某个模式。
   *
   * @param args - 工具参数。
   * @param exec - 执行上下文（含 `agent` / `signal`）。
   * @returns 回执对象。
   */
  const delegate = async (args, exec) => {
    // 改动 9：presetIdRaw 是模型实际传入的串，专供面向模型的回执；
    // presetId 在通过必填检查后会被解析成真实 id，之后所有内部逻辑只用真实 id。
    const presetIdRaw = typeof args?.preset === 'string' ? args.preset.trim() : ''
    let presetId = presetIdRaw

    // `close` / `report_mode` 已按契约从模型可见参数中删除：台账由
    // `blackpig_progress_update` 结项，补证走普通 `blackpig_send_to_subagent`。

    // No match gate / grant / fingerprint: the coordinator dispatches directly with
    // tools.indices and `blackpig_start_task` picks the minimal mode on the spot.

    // ★ 必填：把「忘传」从静默降级变成可见失败。
    if (presetId === '') {
      const known = await knownIds()
      // 2026-12-01：subagent_preset 的 list 入口已删，preset-required 改为指向 blackpig_query。
      return failure('preset-required', 'A `preset` id is required. Call `blackpig_query` with no arguments to see the mode roster.', {
        stop: true,
        // 2026-11-07 修（R9，#5）：读失败必须与「真空名册」给出不同回执。
        // 2026-12-01（改动 10）：错误回执不列预设名 —— 名册只能从 blackpig_query 读，
        // 否则模型会拿错误回执里的列表去猜 id，绕过名册的能力区间。
        nextAction: known.ok
          ? (known.ids.length === 0 ? 'no mode is available; report to the user' : 'call blackpig_query with no arguments to see the mode roster')
          : `the agent-preset registry could not be read (${known.error}); this is a registry read failure, NOT "no mode is available" — report it to the user`,
        degraded: known.ok
          ? (known.ids.length === 0 ? ['no-usable-mode'] : undefined)
          : ['registry-unreadable'],
      })
    }

    // 改动 9：短码 → 真实 id。必须在两道 self-preset 闸之前、且只解析一次。
    // 解析失败时明确区分「这个 mode-xxxxxxxx 不存在」与笼统的 unknown-preset。
    const presetResolution = await resolvePresetRef(presetIdRaw)
    if (presetResolution.ok !== true) {
      return failure(presetResolution.code, presetResolution.message, {
        stop: false,
        presetId: presetIdRaw,
        nextAction: 'call blackpig_query with no arguments to get the current roster; pass its mode-xxxxxxxx label as `preset`',
        degraded: [presetResolution.code],
      })
    }
    const resolvedPresetId = presetResolution.id
    presetId = resolvedPresetId

    const prompt = typeof args?.prompt === 'string' ? args.prompt : ''
    if (prompt.trim() === '') {
      return failure('prompt-required', 'A non-empty `prompt` is required: the worker does not see this conversation.', { stop: true })
    }

    // ── 批二①：brief 三段校验（TASK / INPUT / OUT 三段缺一即拒）──────────────
    // 放在「有没有 prompt」之后、其余一切之前：这是纯入参检查，不读服务、不起会话，
    // 拒掉一次不合格 brief 的成本是一个回执，放过去的成本是 worker 空烧一整轮。
    const gaps = briefGaps(prompt)
    if (gaps.length > 0) {
      const refusal = briefRefusal(gaps)
      return failure(refusal.code, refusal.message, {
        stop: false,
        nextAction: refusal.nextAction,
        degraded: ['brief-not-structured'],
      })
    }

    // ── 按 INPUT 路径相关性的复用闸①：INPUT 段格式强制（2026-12-06）───────────
    // 只在「INPUT 段存在且有内容、但一条合法绝对路径都抽不到」时拒（worker 看不到本
    // 对话，含糊路径派出去白烧一轮）；空 INPUT 段 / 整段没写路径 ⇒ inputPaths=[]，
    // 空集放行、走旧闸，不误伤描述类 brief。CLOSE 分支在 prompt 之前已短路，不受影响。
    const inputPaths = inputPathsOf(prompt)
    if (inputPaths.length === 0 && hasInputSectionWithContent(prompt)) {
      return failure(
        'input-paths-unparseable',
        'INPUT has no parsable absolute path: put one absolute path per line (Windows `C:\\dir\\file.md`; POSIX `/dir/file.md`), or write `none`.',
        {
          stop: false,
          nextAction: 'put one absolute path per line in the INPUT section (Windows: C:\\dir\\file.md; POSIX: /dir/file.md), or write `none`, then resend this exact call.',
          degraded: ['input-paths-unparseable'],
        },
      )
    }

    // ── 批二②：`task` 必填 + 归一化 ────────────────────────────────────────────
    // `task` 是**调用方**给这件事起的唯一标签，同一件事必须用同一个标签 —— 去重键就
    // 建立在它上面。归一化不合法（空 / 全非法字符）时明确拒绝，而不是猜一个标签。
    const taskSlug = normalizeTaskSlug(args?.task)
    if (taskSlug === '') {
      return failure(
        'task-invalid',
        `\`task\` invalid (received ${JSON.stringify(args?.task ?? null)}, empty after normalization): ` +
          `lowercase [a-z0-9._-], spaces→\`-\`, <=${TASK_SLUG_MAX} chars` +
          ', e.g. `fix-parser`; one label per job, every time.',
        {
          stop: false,
          presetId,
          nextAction: 'pass a stable `task` label ([a-z0-9._-] <=64, e.g. `fix-parser`), then resend.',
          degraded: ['task-invalid'],
        },
      )
    }

    // q55：需求归属（r<n>）由 blackpig_start_task 传入，写进 missions 条目供重启恢复。
    const requirementParent = typeof args?.requirement === 'string' ? args.requirement.trim() : ''

    const parent = exec?.agent
    if (parent === undefined || parent === null) {
      return failure('no-caller', NO_CALLER_MESSAGE, { stop: true })
    }

    // ── 问题维度①：派活必须登记到一个已存在的清单条目（root），或继承父问题（worker）──
    // 位置：CLOSE 分支之后（关账不派活、不需要 question）、真正派发之前（拒一次
    // 不合格的 question 只花一个回执，放过去则是「worker 跑完却不知道回答哪条」）。
    //
    // 身份分开：
    //   · root（协调者，delegationDepth === 0）必须带任务 id `q<n>`（由 blackpig_start_task 内部传入）；
    //   · 非 root（worker 派孙代理）**允许不传**：沿 parentSessionId 往上找最近的、
    //     带 workers 条目的问题并继承。找不到 ⇒ 不登记、但仍派活（绝不拒活）。
    //     worker 就算显式传了 question，也只能在自己会话的清单里校验（通常没有 ⇒
    //     `dispatch-task-unknown`），这是有意的：worker 没有清单工具，正常路径是「不传」。
    const callerSessionId = callerSessionIdsOf(parent)[0] ?? ''
    const questionRaw = typeof args?.question === 'string' ? args.question.trim() : ''
    let questionId = questionRaw
    let questionOwnerSessionId = callerSessionId
    let inheritedQuestion = false
    if (questionId === '') {
      if (callerIsRoot(parent)) {
        return failure(
          'task-id-required',
          'No task id `q<n>` was supplied for this dispatch. Call `blackpig_start_task`: it creates the `q<n>` task and passes it internally.',
          { stop: true },
        )
      }
      const inherited = await inheritedQuestionOfCaller(parent, exec?.signal)
      if (inherited !== undefined) {
        questionId = inherited.questionId
        questionOwnerSessionId = inherited.sessionId
        inheritedQuestion = true
      }
    }
    if (questionId !== '' && inheritedQuestion !== true && callerSessionId !== '') {
      const questionItem = questionItemOf(callerSessionId, questionId)
      if (questionItem === undefined) {
        const known = questionIdsOf(callerSessionId)
        return failure(
          'dispatch-task-unknown',
          `Unknown task id ${JSON.stringify(questionId)}: it is not in this session's task list` +
            (known.length > 0 ? ` (existing ids: ${known.join(', ')})` : ' (the list is empty)') +
            '. Call `blackpig_start_task` to create the task (it assigns `q<n>`).',
          {
            stop: false,
            nextAction: 'call blackpig_start_task; it creates the task and its q<n> id',
            degraded: ['dispatch-task-unknown'],
          },
        )
      }
    }

    // ── soft budget：起步 token 额度（显式必填、无默认）──
    // 位置：与 report_mode 同层 —— 任何服务调用 / 起会话 / 写台账之前；缺失/非法零副作用。
    const budgetChoice = normalizeBudget(args?.budget)
    if (budgetChoice.ok !== true) {
      return failure('budget-invalid', budgetChoice.message, {
        stop: false,
        presetId,
        degraded: ['budget-invalid'],
        nextAction:
          `pass \`budget\`: \`{ token_limit: 1..${BUDGET_TOKEN_LIMIT_MAX} }\`; ` +
          'explicit, no default',
      })
    }
    const budgetPreview = initialBudgetRecord({ tokenLimit: budgetChoice.tokenLimit })

    // ── deadlineMs：模型显式输入，无默认（不允许回退 10 分钟）──
    const deadlineMs = args?.deadlineMs
    if (typeof deadlineMs !== 'number' || !Number.isFinite(deadlineMs) || deadlineMs <= 0) {
      return failure(
        'deadline-required',
        'deadlineMs is required (positive ms, no default). Nothing was dispatched.',
        { stop: false, presetId, degraded: ['deadline-required'], nextAction: 'pass `deadlineMs` (positive milliseconds) and resend' },
      )
    }
    // 2026-12-26：截止时长只在派发时刻换算一次，绝对 deadlineAt 同时交给
    // registerQuestionWorker 与 recordDispatch —— 内存 worker、任务台账、恢复读回是同一个数。
    // 与 task-list 共用 resolveQuestionDeadlineMs（取整、60000 下限），不另设默认值。
    const resolvedDeadlineMs = resolveQuestionDeadlineMs(deadlineMs)

    // ── 2026-11-24：可续 worker 复用硬判据（客观名册，二选一）──────────────────
    // 名册来自 durable catalog 投影，不进每轮上下文。只在检测到**存在可续 worker**时
    // 才要求显式选择；没有可续 worker 时保持原行为，零 friction。绝不判断 desc 相似
    // （I7：上下文重叠 ≠ 任务相似；I3：验证必须独立——新实例正好用来独立核对）。
    const reusable = await reusableChildrenOf(parent, exec?.signal)
    /**
     * 「只搜过 INPUT 上级目录」的弱信号文案（null = 没有）。
     *
     * 在 `if (reusable...)` 块内赋值、在该块之后的新建成功回执里使用，所以必须声明在外层 ——
     * 声明在块内会让新建路径抛 `dirSearchHint is not defined`（2026-12-06 首次 E2E 实测）。
     */
    let dirSearchHint = null
    /**
     * 2026-12-11（离线 reusegate 批次）：两条**软**行为 —— 只加回执提示与理由留痕，
     * 绝不改任何拒绝语义（`reusable-worker-exists` / `reuse-choice-conflict` /
     * `reuse-path-unrelated` 逐字保持原样）。
     *   · `reuseMissedHint`：传了 `fresh: true` 且**确有** worker 碰过本次 INPUT 时，成功回执追一行；
     *   · `freshNeedsReason` / `freshReasonEcho`：同一条件下没给理由 → `degraded:['fresh-needs-reason']`，
     *     给了 → 写进现有派活台账（missions）并回显。
     * 只认真命中：`related` 已把「只搜过上级目录」的 dirSearchedOnly 排除在外。
     */
    let reuseMissedHint = null
    let freshNeedsReason = false
    let freshReasonEcho = ''
    if (reusable !== null && reusable.length > 0) {
      const reuseId = typeof args?.reuseId === 'string' ? args.reuseId.trim() : ''
      // reuse_worker from blackpig_start_task: this is a new task on a reused worker.
      const reuseNewTask = args?.reuseNewTask === true
      const fresh = args?.fresh === true
      const hasReuse = reuseId !== ''
      const hasFresh = fresh

      // ── 按 INPUT 路径相关性的复用闸②（2026-12-06）───────────────────────────
      // 一闸两分支：
      //   · inputPaths.length === 0（无 INPUT 路径）⇒ 完全维持旧行为：有可续 worker
      //     就照旧二选一硬拒；
      //   · inputPaths.length > 0 ⇒ 先按 worklog 路径历史筛出 related。related 为空 ⇒
      //     **不强迫二选一**，允许直接新建（等同 fresh 默认放行）；related 非空且既无
      //     reuseId 也无 fresh ⇒ 仍拒，但文案写明「共 N 可续，其中 M 碰过 INPUT 路径」
      //     并列出候选 id8 + 命中路径 + kind（本次用户明确要推送候选）。
      // 必须在下面的二选一硬拒**之前**算，否则 stop:true 直接返回，路径信号永远用不上。
      const touched = inputPaths.length > 0 ? relatedWorkersOf(reusable, inputPaths) : []
      // 只有**真命中**（hits 非空）才算「碰过 INPUT 路径」；只搜过所在目录 = 弱信号，不硬拦。
      const related = touched.filter((item) => item.hits.length > 0)
      const dirSearchedOnly = touched.filter((item) => item.hits.length === 0)
      // 只有「有 INPUT 路径且确实有 worker 碰过」才强制二选一；否则新建默认放行。
      const forceReuseChoice = inputPaths.length === 0 || related.length > 0

      if (forceReuseChoice && !hasReuse && !hasFresh) {
        if (inputPaths.length === 0) {
          // 旧闸原文逐字保留：无 INPUT 路径 ⇒ 完全维持现有行为。
          return failure(
            'reusable-worker-exists',
            `${reusable.length} reusable worker(s) exist. Check which one, if any, did related work ` +
              'via blackpig_query({near:"<path>"}); pass `reuse_worker` to reuse one, or omit `reuse_worker` and pass `tools` to start a new worker.',
            { stop: true, degraded: ['reuse-choice-required'] },
          )
        }
        // related.length > 0：写明分类并列出候选（id8 + 命中路径 + kind），指路 blackpig_query。
        const STRONG_KINDS = new Set(['read', 'shell-read', 'search'])
        const relatedWithEffort = await Promise.all(related.map(async (item) => {
          const brief = await describeWorkerEffortBrief(ctx, item.id, exec?.signal, { allowCold: false })
          return { item, brief }
        }))
        const lines = relatedWithEffort.map(({ item, brief }) => {
          const hitText = item.hits
            .map((hit) => `${hit.path} [${STRONG_KINDS.has(hit.kind) ? hit.kind : hit.kind + ' (produced this file, may not have read it)'}]`)
            .join(', ')
          return `  - ${id8Of(item.id)}: ${hitText}${item.expired ? ' (path history expired)' : ''}` +
            (brief === '' ? '' : ` | ${brief}`)
        })
        const strongCount = related.filter((item) => item.hits.some((hit) => STRONG_KINDS.has(hit.kind))).length
        const weakOnlyCount = related.length - strongCount
        return failure(
          'reusable-worker-exists',
          `${reusable.length} reusable worker(s) exist, ${related.length} touched this brief's INPUT` +
            ` (${strongCount} read/searched, ${weakOnlyCount} only wrote).` +
            '\ncandidates (id8 + hit path + kind):\n' + lines.join('\n') + '\n' +
            'if none fit, omit `reuse_worker` and pass `tools` for a new worker; to check who did this job use `blackpig_query({near:"<path>"})`.',
          { stop: true, degraded: ['reuse-choice-required'] },
        )
      }
      // related.length === 0 且传了 neither ⇒ 不硬拒，直接落到下面的新建逻辑（等同 fresh）。
      // 两者都传 → 同样拒绝（不猜用户意图）。
      if (hasReuse && hasFresh) {
        return failure(
          'reuse-choice-conflict',
          'Pass either `reuse_worker` or `tools`, not both.',
          { stop: true },
        )
      }

      // 传了 reuseId 但其 worker 不在 related 集合 ⇒ 只加软提示，不硬拒。
      // related 为空（没有任何 worker 碰过 INPUT 路径）也算不在集合里，照样提示。
      let reusePathUnrelated = false
      if (inputPaths.length > 0 && hasReuse) {
        const relatedIds = new Set(related.map((item) => item.id))
        // 用 reuseId 前缀匹配（完整 id 或唯一前缀命中 related 中的任一个）。
        const matched = [...relatedIds].some((id) => id === reuseId || id.startsWith(reuseId))
        if (!matched) reusePathUnrelated = true
      }
      // 「只搜过 INPUT 所在目录」的弱信号：不放行也不拦截的依据，只作为一行提示随回执带出，
      // 让大脑知道「这些 worker 搜过该目录、但没搜到文件本身」，而不是当成碰过该文件。
      dirSearchHint = dirSearchedOnly.length === 0
        ? null
        : `${dirSearchedOnly.length} more reusable worker(s) only saw a parent directory of this INPUT in a directory-level search` +
          ` (e.g. ${dirSearchedOnly[0].dirSearched[0]}); the file itself does not count. If you suspect it did search it, re-check with blackpig_query({near:"<path>"}).`

      // ── 2026-12-11（离线 reusegate）：`fresh: true` + 确有 worker 碰过 INPUT 时的软提示 ──
      // 为什么英文：回执与宿主其它工具输出都是英文，中英混排会让大脑分不清哪句是系统话。
      // 只影响**成功回执文案**与 `degraded` 标注，不改变任何拒绝分支；`fresh` 仍然是合法选择。
      const freshReasonRaw = typeof args?.freshReason === 'string' ? args.freshReason.trim() : ''
      const freshReasonText = freshReasonRaw.slice(0, 40)
      if (freshReasonText !== '') {
        freshReasonEcho = freshReasonRaw.length > 40
          ? `${freshReasonText} (original ${freshReasonRaw.length} chars, truncated to 40)`
          : freshReasonText
      }
      if (hasFresh && related.length > 0) {
        reuseMissedHint = related.map((item) => {
          const counts = new Map()
          for (const hit of item.hits) {
            const kind = hit.kind === 'shell-write' ? 'write' : hit.kind
            counts.set(kind, (counts.get(kind) ?? 0) + 1)
          }
          const summary = [...counts.entries()].map(([kind, n]) => `${kind} x${n}`).join(', ')
          return `[REUSE-MISSED?] ${id8Of(item.id)} touched this brief's INPUT (${summary})` +
            ' - if it is still the same job, prefer `reuse_worker`; directory-only or parent-dir searches do not count.'
        }).join('\n')
        // 有理由就留痕（不降级）；没给理由照常派活，但标出来让人看见这次绕过了复用。
        freshNeedsReason = freshReasonText === ''
      }

      if (hasReuse) {
        // 冷恢复：解析 reuseId（完整 id 直通 / 唯一前缀命中），再走 compat.callSendMessage
        // 把 brief 投递进既有 worker 的新一轮——绝不新建子会话。
        const sub = serviceOf('subagents')
        if (sub === undefined || typeof sub.sendMessage !== 'function') {
          return failure('subagents-unavailable', 'The subagents service is unavailable, so no worker can be resumed.', { stop: true })
        }
        const knownIds = new Set(reusable.map((row) => row.id))
        let resolved
        try {
          resolved = await resolveTargetId(ctx, reuseId, {
            sub,
            sender: parent,
            signal: exec?.signal,
            isKnownId: async (candidate) => knownIds.has(candidate),
            logger: ctx.logger,
          })
        } catch (error) {
          return failure(
            'reuse-id-unresolved',
            `reuse_worker ${JSON.stringify(reuseId)} could not be resolved to one of your reusable workers: ` +
              (error instanceof Error ? error.message : String(error)),
            { stop: true, degraded: ['reuse-id-unresolved'] },
          )
        }
        // 解析结果必须仍是可续 worker 之一（防止名字解析到别的子会话）。
        if (!knownIds.has(resolved.id)) {
          return failure(
            'reuse-id-unresolved',
            `reuse_worker resolved to ${resolved.id}, which is not a reusable worker of this conversation.`,
            { stop: true },
          )
        }
        // Reused target must be idle/finished: a live running worker is refused
        // before any side effect (zero messages, zero budget/model changes).
        if (reuseNewTask) {
          let reuseState = null
          try {
            reuseState = await inspectChildModel(ctx, resolved.id, exec?.signal)
          } catch {
            reuseState = null
          }
          if (reuseState?.ok === true && reuseState.running === true) {
            return failure(
              'worker-busy',
              `worker ${resolved.id} is running; a reused worker must be idle or finished before it can take a new task. No message was sent and the worker was not woken.`,
              { stop: false, presetId, degraded: ['worker-busy'] },
            )
          }
        }
        // 目标 worker 上一件事还没结（open/checking）⇒ 拒 worker-has-open-task，零副作用。
        if (reuseNewTask && callerSessionId !== '') {
          const openTaskIds = openTasksOfWorker(callerSessionId, resolved.id)
          if (openTaskIds.length > 0) {
            return failure(
              'worker-has-open-task',
              `worker ${resolved.id} still has unfinished task(s) ${openTaskIds.join(', ')}: ` +
                'to continue that task use `blackpig_send_to_subagent`; to start a new task, finish or drop the old one with ' +
                '`blackpig_progress_update` first, then reuse this worker with `reuse_worker`. No message was sent and the worker was not woken.',
              { stop: false, presetId, degraded: ['worker-has-open-task'] },
            )
          }
        }

        // 2026-12-19: explicit reuseId is allowed only for work already bound to
        // this child, or for a worker below the occupancy cutoff. A high-ctx
        // worker cannot start a new task just because the caller passed an id.
        const boundTask = isTaskBoundToChild(callerSessionId, taskSlug, resolved.id)
        if (!boundTask) {
          const decision = newTaskOccupancyOf(ctx, resolved.id)
          if (!decision.eligible) {
            return failure(
              'reuse-task-occupancy-blocked',
              rejectionMessage({ code: 'reuse-task-occupancy-blocked', action: 'start a new task', worker: resolved.id, pct: decision.percent }),
              { stop: false, presetId, degraded: ['reuse-task-occupancy-blocked'] },
            )
          }
        }

        // ── 批二③：`reuseId` 的模式必须与本次 `preset` 一致 ──────────────────
        // 复用**不能改模式**：`blackpig_send_to_subagent` 只在既有 worker 里加一轮，它的 preset
        // 是会话头里冻住的。模式不符时悄悄按旧模式跑，是「看起来派给了 B、其实还是 A」。
        // 取不到 worker 的模式 → **跳过校验并 warn**（宁可漏拦，不可误拒）。
        // reuse_worker 开新任务时旧 worker 的模式已冻结：调用方无法改模式，按旧模式复用，不强判一致。
        if (!reuseNewTask) {
        try {
          const workerMode = await reuseModeOf(ctx, reusable, resolved.id, exec?.signal)
          if (workerMode === undefined) {
            warn(
              `cannot determine the preset of reusable worker ${resolved.id} ` +
                '(no preset field on the catalog row, no live agent, no readable session header); ' +
                'skipping the reuse-mode check for this call',
            )
          } else if (workerMode !== presetId) {
            // 改动 9：回执两侧都只暴露短码。workerMode 是读回来的真实 id；
            // 调用方即使传真实 id（向后兼容），也映射成同一个短码，不把真名打回模型。
            const requestedModeLabel = presetIdRaw.startsWith('mode-') ? presetIdRaw : shortCode(presetId)
            const workerModeLabel = shortCode(workerMode)
            return failure(
              'reuse-mode-mismatch',
              `worker ${resolved.id} is ${workerModeLabel}; you passed ${requestedModeLabel}.` +
                '`blackpig_send_to_subagent` cannot change mode: either pass `reuse_worker` for ' +
                `a ${workerModeLabel} worker, or start a new ${requestedModeLabel} worker with \`tools\` (omit \`reuse_worker\`).`,
              {
                stop: false,
                presetId: presetIdRaw,
                nextAction:
                  `pick one: (1) pass \`reuse_worker\` with a ${workerModeLabel} worker;` +
                  `(2) omit \`reuse_worker\` and pass \`tools\` to start a new ${requestedModeLabel} worker.`,
                degraded: ['reuse-mode-mismatch'],
              },
            )
          }
        } catch (error) {
          // 失败安全：校验器自己炸了，绝不能堵死一次合法的复用。
          warn(
            'the reuse-mode check threw; allowing the resume. Underlying error: ' +
              (error instanceof Error ? error.message : String(error)),
          )
        }
        }
        // ── 闸①（2026-12-05）：复用前查 provider 可用性 ─────────────────────────
        // 冷恢复由宿主用子会话里**冻结的** `subagent/descriptor.agentProvider` 物化
        // （dsh-subagent/lib/index.js:2270-2294 `restoreTarget()`），provider 在当前宿主
        // 消失后（插件升级 / 路由改名 / 凭据删除）**每一次复用**都必死于子会话第一个
        // 请求（`NO_ADAPTER`），而消息已经投递成功 ⇒ 回执 `ok:true` 看着像派活了。
        //
        // 判据取向：**只有「明确查到该 provider 没有 adapter」才拦**。取不到 descriptor
        // （老 worker 没这字段）、llm 服务取不到、listProviders 抛错 —— 全部放行。
        // 位置：所有其它闸（模式一致 / 入参）之后、`callSendMessage` **之前**，因为拦的
        // 目的是「别发」：发了才会白开一轮。
        //
        // ⚠️ 这里**只读一次**子会话事件，闸② 的基线也从同一次读里取 —— 冷会话的读取是
        // 一次 zstd 解码（实测 ~30 ms），两个闸各读一遍是白花 30 ms 在正常路径上。
        let resumeSnapshot = null
        try {
          resumeSnapshot = await readChildEvents(ctx, resolved.id, exec?.signal)
        } catch {
          resumeSnapshot = null
        }
        const resumeDescriptor = resumeSnapshot === null ? { found: false } : descriptorOfEvents(resumeSnapshot.events)
        let providerGate = { ok: true }
        try {
          // descriptor 已读过就复用；只有「读失败」时才让闸自己再试一次（它内部会再读）。
          providerGate = resumeSnapshot === null
            ? await resumeProviderGate(ctx, resolved.id, exec?.signal)
            : providerAvailabilityGateOf(ctx, resumeDescriptor)
        } catch (error) {
          // 闸自己炸了 = 查不了 = 放行（宁可让它试，也不因自身故障误伤正常复用）。
          warn(
            'the reuse-provider check threw; allowing the resume. Underlying error: ' +
              (error instanceof Error ? error.message : String(error)),
          )
          providerGate = { ok: true }
        }
        if (providerGate.ok === false) {
          const providerLabel = typeof providerGate.provider === 'string' ? providerGate.provider : '<unknown>'
          const modelLabel = typeof providerGate.model === 'string' && providerGate.model !== ''
            ? providerGate.model
            : '<unknown>'
          const registered = Array.isArray(providerGate.registered) && providerGate.registered.length > 0
            ? providerGate.registered.join(', ')
            : '(none)'
          return failure(
            'reuse-provider-unavailable',
            `the provider "${providerLabel}" / model "${modelLabel}" frozen on worker ${resolved.id} ` +
              'has no registered adapter in this host (currently registered providers: ' +
              registered +
              '). Cold-resume would use it, so this turn would end in `NO_ADAPTER`; **no message was sent** and ' +
              'the worker was not woken.' +
              'suggested action: **omit `reuse_worker` and pass `tools` to start a new worker** (it inherits your current provider);' +
              "to keep this worker's context, first switch it to a currently available provider (reselect the model in its own session), then reuse it.",
            {
              stop: false,
              presetId,
              nextAction: 'omit `reuse_worker` and pass `tools` for a new worker; or reselect a registered provider in the original worker\'s session, then reuse it with `reuse_worker`.',
              degraded: ['reuse-provider-unavailable'],
            },
          )
        }

        // ── bp-schedule：reasoning_effort（reuseId 也是真实派活：先校验，再切档，再发送）──
        // 目标模型只取这个 worker 自己：活的 `model.current()` / 冷恢复投影
        // `modelSelection.next ?? lastUsed`；忙碌/排队看它自己的 status 与 inbox。
        // 状态读不到 ⇒ 不猜（model-state-unknown）；忙碌或排队 ⇒ 拒绝调档。
        // 跨入口互斥（完整 childId）：先占位、再读最新状态；冲突 ⇒ 明确拒绝，不排队、
        // 不改档、不发消息、不唤醒。任何 return / throw / 取消都在 finally 释放。
        const releaseEffortLock = acquireChildEffortLock(resolved.id)
        if (releaseEffortLock === null) {
          return failure(
            'effort-lock-conflict',
            `another dispatch or send is already selecting the model or delivering a message for worker ${resolved.id}; ` +
              'nothing was switched, sent or woken. Retry after that call returns.',
            { stop: false, presetId, degraded: ['effort-lock-conflict'] },
          )
        }
        try {
        let reuseSwitched = false
        const reuseTargetState = await inspectChildModel(ctx, resolved.id, exec?.signal)
        if (reuseTargetState.ok !== true) {
          return failure('model-state-unknown', `${reuseTargetState.message} No message was sent; the worker was not woken.`, {
            stop: false, presetId, degraded: ['model-state-unknown'],
          })
        }
        if (reuseTargetState.selection === null) {
          return failure(
            'model-unknown',
            `the actual model of worker ${resolved.id} could not be read (no recorded or inherited provider/model), ` +
              'so reasoning_effort cannot be validated. No message was sent; the worker was not woken.',
            { stop: false, presetId, degraded: ['model-unknown'] },
          )
        }
        const reuseCatalog = await modelEffortCatalogOf(ctx, reuseTargetState.selection.provider, reuseTargetState.selection.model, exec?.signal)
        if (reuseCatalog.ok !== true) {
          return failure(reuseCatalog.code, reuseCatalog.message, { stop: false, presetId, degraded: [reuseCatalog.code] })
        }
        const reuseChoice = judgeEffortChoice(reuseCatalog, args?.reasoning_effort)
        if (reuseChoice.ok !== true) {
          return failure(reuseChoice.code, reuseChoice.message, { stop: false, presetId, degraded: [reuseChoice.code] })
        }
        // ── 用户选定的子代理思考强度上限（硬顶）：复用也是一次调档，同样不许越 ──
        // 位置：judgeEffortChoice 之后、`effortIsSame` / `selectModel` **之前** ——
        // 越顶的请求必须在任何选档副作用（宿主 selectModel）之前被拒。
        // 没选上限（`ceiling: null`）⇒ 判定回 `none`，行为与改前逐字一致。
        const reuseCeilingState = await readCallerEffortCeiling(ctx, {
          agent: parent,
          sessionId: callerSessionId,
          signal: exec?.signal,
        })
        const reuseCeiling = judgeEffortCeiling({
          ceiling: reuseCeilingState.ceiling,
          target: reuseTargetState.selection,
          targetCatalog: reuseCatalog,
          requested: reuseChoice.effort,
        })
        if (reuseCeiling.ok !== true) {
          return failure(reuseCeiling.code, reuseCeiling.message, {
            stop: false,
            presetId,
            nextAction: reuseCeiling.nextAction,
            degraded: [reuseCeiling.code],
          })
        }
        const reuseEffortBefore = effectiveEffortOf(reuseTargetState.selection, reuseCatalog)
        if (!effortIsSame(reuseCatalog, reuseTargetState.selection.reasoningEffort, reuseChoice.effort)) {
          if (reuseTargetState.running || reuseTargetState.pending) {
            return failure(
              'busy-cannot-switch-effort',
              `worker ${resolved.id} is ${reuseTargetState.running ? 'running' : 'queued with pending input'}, so its ` +
                `reasoning effort cannot be changed now (current: ${reuseEffortBefore ?? 'unspecified'}; requested: ${reuseChoice.effort}). ` +
                'No message was sent and the worker was not woken; wait until it is idle, or use the current effort.',
              { stop: false, presetId, degraded: ['busy-cannot-switch-effort'] },
            )
          }
          if (typeof sub.selectModel !== 'function') {
            return failure(
              'model-switch-unavailable',
              'the host subagents.selectModel API is unavailable, so the requested reasoning_effort cannot be applied. ' +
                'No message was sent and the worker was not woken.',
              { stop: false, presetId, degraded: ['model-switch-unavailable'] },
            )
          }
          try {
            await sub.selectModel(
              resolved.id,
              {
                provider: reuseTargetState.selection.provider,
                model: reuseTargetState.selection.model,
                reasoningEffort: reuseChoice.effort,
              },
              { kind: 'ancestor', agent: parent },
              exec?.signal,
            )
          } catch (error) {
            return failure(
              'model-switch-failed',
              `selecting reasoning_effort=${JSON.stringify(reuseChoice.effort)} for worker ${resolved.id} failed: ` +
                (error instanceof Error ? error.message : String(error)) +
                '. No message was sent; the worker was not woken.',
              { stop: false, presetId, degraded: ['model-switch-failed'] },
            )
          }
          reuseSwitched = true
        }

        // ── 闸②（2026-12-05）的基线：发送**之前**记下这个 worker 已结束到第几轮 ────
        // 只看「同一轮内」的 turn/end，所以必须拿发送前的基线；读不到就按 0 处理
        // （0 = 任何带轮次的 turn/end 都算本轮，宁可多抓也不漏抓迟到的失败）。
        let baselineTurnEnd = 0
        let baselineTurnStart = 0
        if (resumeSnapshot !== null) {
          const endBefore = latestTurnEndOf(resumeSnapshot.events)
          if (endBefore !== undefined) baselineTurnEnd = endBefore.turn
          baselineTurnStart = latestTurnStartOf(resumeSnapshot.events)
        }
        try {
          const sent = await callSendMessage(ctx, {
            target: reuseId,
            resolvedId: resolved.id,
            resolvedBy: resolved.how,
            resolutionNote: resolved.note,
            message: prompt,
            sender: parent,
            signal: exec?.signal,
            sub,
            logger: ctx.logger,
          })
          if (sent?.ok === false || typeof sent?.messageId !== 'string' || sent.messageId === '') {
            const unconfirmed = 'The worker was resolved but the resume message could not be confirmed: ' +
              (sent?.message ?? 'no message id from host')
            if (reuseSwitched) {
              return failure(
                'effort-applied-send-failed',
                `reasoning_effort=${JSON.stringify(reuseChoice.effort)} already set for worker ${resolved.id}; ` +
                  `message NOT delivered: ${sent?.message ?? 'no message id from host'}. ` +
                  'Do not blind-resend; re-send only the message if needed.',
                { stop: false, presetId, degraded: ['effort-applied-send-unconfirmed'] },
              )
            }
            return failure(
              'reuse-send-failed',
              unconfirmed,
              { stop: false, presetId, degraded: ['reuse-send-unconfirmed'] },
            )
          }
          // 复用派活已确认投递 ⇒ 这是一次新的起步额度（与 send 的 budget_add 追加不同：重置）。
          let reuseBudgetLine = ''
          try {
            // 复用开新任务 = 全新预算周期：按本次 token_limit 清零已用/计数/提醒。
            let budgetRecord = resetWorkerBudget({ childId: resolved.id, tokenLimit: budgetChoice.tokenLimit })
            if (budgetRecord === undefined) {
              budgetRecord = beginWorkerBudget({
                childId: resolved.id,
                callerSessionId,
                task: taskSlug,
                roundId: roundIdOfChild(resolved.id),
                tokenLimit: budgetChoice.tokenLimit,
              })
            } else {
              budgetRecord.callerSessionId = callerSessionId
              budgetRecord.task = taskSlug
              budgetRecord.roundId = roundIdOfChild(resolved.id)
            }
            reuseBudgetLine = budgetDisplayLine(budgetRecord)
            try { clearStopAlertTimerFor(resolved.id) } catch { /* 清旧告警定时器失败不影响回执 */ }
          } catch (error) {
            warn(
              'starting the soft-budget record for a reused worker failed; the resume itself succeeded. ' +
                'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
            )
          }
          // 闸②：投递已成功 —— 但「进收件箱」不等于「跑起来了」。短时窗内若本轮
          // 就以 error 结束（限流 / 排队超时 / 凭据失效 / 配额），必须把 ok 翻成 false
          // 并带回子会话自己的错误码，否则协调者会以为这一轮真的在干活。
          //
          // ⚠️ 单独 try：闸② 自己炸了绝不能落进外层 catch 被报成 `reuse-send-failed`
          // —— 那会把一次**已经成功投递**的复用说成发送失败，是更坏的错报。
          let watched = { state: 'none' }
          try {
            watched = await turnEndAfterSend(ctx, {
              childId: resolved.id,
              baselineTurnEnd,
              baselineTurnStart,
              windowMs: TURN_END_WATCH_MS,
              signal: exec?.signal,
            })
          } catch (error) {
            warn(
              'the post-reuse turn watchdog threw; keeping the admission receipt. Underlying error: ' +
                (error instanceof Error ? error.message : String(error)),
            )
          }
          if (watched.state === TURN_END_ERROR) {
            const end = watched.turnEnd ?? {}
            const codeLabel = typeof end.code === 'string' && end.code !== '' ? end.code : 'NO_CODE'
            const messageLabel = typeof end.message === 'string' && end.message !== '' ? end.message : '(no message)'
            return failure(
              'reuse-turn-failed',
              `target worker ${resolved.id} ended with an error within ${watched.waitedMs} ms: ` +
                `${codeLabel} ${messageLabel}；` +
                `messageId=${sent.messageId} only proves the message reached the inbox, not that a turn ran.` +
                "omit `reuse_worker` and pass `tools` to start a new worker instead (or fix that provider's quota / credentials) and dispatch again.",
              {
                stop: false,
                presetId,
                nextAction: 'omit `reuse_worker` and pass `tools` to dispatch a new worker; or fix that provider\'s credentials / quota first, then reuse it with `reuse_worker`.',
                degraded: ['reuse-turn-errored'],
              },
            )
          }
          // 2026-12-11（C1）：回执加一行 ctx。取数顺序（2026-12-11 修正）：
          //   ① **worklog 顶层 `ctxPct` / `ctxPctAt`** —— 它上次结算时的占用；冷恢复的目标多半已 dispose，
          //      这条既拿得到、又正好是「它上次结算时的占用」，比活值更贴切；
          //   ② 活值 `contextOccupancyOfSession` —— 只有目标还活着才有（插件作用域常常拿不到 agents 服务）。
          // 两路都取不到 → **整行省略**（不写 unknown、不写 0%）。fresh 分支天然没有这一行。
          let reuseCtxLine = ''
          // 1.2.30：冷恢复成本提示（与 subtalk 共用同一份英文；有占用/窗口时给具体数字）。
          let reuseColdNote = coldResumeHintText()
          try {
            const storedRecord = (() => {
              try { return readWorklogRecord(resolved.id) } catch { return null }
            })()
            const storedPct = typeof storedRecord?.ctxPct === 'number' && Number.isFinite(storedRecord.ctxPct)
              && storedRecord.ctxPct >= 0 && storedRecord.ctxPct <= 100 ? storedRecord.ctxPct : undefined
            const storedAt = typeof storedRecord?.ctxPctAt === 'number' && storedRecord.ctxPctAt > 0 ? storedRecord.ctxPctAt : undefined
            reuseColdNote = coldResumeHintText({ ctxPct: storedPct, ctxPctWindow: storedRecord?.ctxPctWindow })
            if (typeof storedPct === 'number') {
              const pct = Math.round(storedPct)
              // 时点只用来让人判断「这条数据有多旧」；`ctxPctAt` 缺失就只印百分比。
              const ageText = storedAt === undefined ? '' : ' as of ' + formatAgo(Date.now() - storedAt)
              // 注解目的：数字 = 这项任务的分量 / 换人重做的代价，不是选人排名。
              reuseCtxLine = '\nctx ' + pct + '%' + ageText +
                ' (context ' + pct + '% used at its last settlement; >=65% is not offered for reuse - the emptier, the more worth reusing)'
            }
          } catch {
            // 读记录失败不算错：下面还有活值兜底。
          }
          if (reuseCtxLine === '') {
            try {
              let live = liveAgentOf(ctx, resolved.id)
              if (live === undefined || live === null) {
                try { live = ctx.get('agents')?.get?.(resolved.id) } catch { live = undefined }
              }
              const liveSession = live?.session
              const occ = (liveSession === undefined || liveSession === null)
                ? null
                : contextOccupancyOfSession(ctx, liveSession)
              if (occ?.skip !== true && typeof occ.percent === 'number') {
                const pct = Math.round(occ.percent)
                reuseCtxLine = '\nctx ' + pct + '% (context ' + pct + '% used now; >=65% is not offered for reuse - the emptier, the more worth reusing)'
              }
            } catch {
              // 占用只是可选信息：读不到就不印，绝不影响这次复用。
            }
          }
          // 问题维度②：复用也是一次派活 —— 把该 child 登记到问题下（同一 child 不重复）。
          // `questionId === ''` = 非 root 没继承到父问题：允许复用，只是不登记。
          let reusePendingLine = ''
          // 复用也是新一轮：显式 deadlineMs 以本次派发时刻为基准刷新截止；两处共用同一时刻与同一 deadlineAt。
          const reuseDispatchedAt = Date.now()
          const reuseDeadlineAt = reuseDispatchedAt + resolvedDeadlineMs
          if (questionId !== '') {
            try {
              const registered = registerQuestionWorker(questionOwnerSessionId, questionId, resolved.id, { deadlineMs, deadlineAt: reuseDeadlineAt, now: reuseDispatchedAt, roundId: roundIdOfChild(resolved.id) })
              if (registered.ok === true) reusePendingLine = registered.line
              else warn(`registering the reused worker against question ${questionId} failed: ${registered.reason}`)
            } catch (error) {
              warn(
                'registering the reused worker against the question threw; the resume itself succeeded. ' +
                  'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
              )
            }
          }
          // item3：reuse 也是真实派活 —— 写 missions 台账（checking-needs-worker 的判据）。
          // 台账到上限时的淘汰明细（`evictedSlugs`）绝不静默丢：接住后写进回执。
          let reuseEvictedLine = ''
          if (callerSessionId !== '') {
            try {
              const reuseRecorded = recordDispatch({
                callerSessionId, task: taskSlug, childId: resolved.id, brief: prompt, now: reuseDispatchedAt,
                deadlineAt: reuseDeadlineAt,
                roundId: roundIdOfChild(resolved.id), warn,
                parent: requirementParent,
                note: reuseCtxLine === '' ? undefined : 'cold resume',
              })
              reuseEvictedLine = ledgerEvictedLine(reuseRecorded)
            } catch (error) {
              warn('recording reuse dispatch in task ledger failed; resume itself succeeded. Underlying error: ' +
                (error instanceof Error ? error.message : String(error)))
            }
          }
          // item6：真实成功回执后才自动置 checking；reuse 台账已登记，不会撞 checking-needs-worker。
          autoCheckingOnDispatch(questionOwnerSessionId, questionId, resolved.id, warn)
          const reuseEffortNow = reuseSwitched ? reuseChoice.effort : reuseEffortBefore
          let reuseCapLine = ''
          try {
            const reuseEffortCap = reuseEffortNow
              ?? (reuseCatalog.efforts.length === 1 ? reuseCatalog.efforts[0]?.id : undefined)
            noteCapabilityDispatch({
              sessionId: callerSessionId,
              childId: resolved.id,
              taskId: taskSlug,
              roundId: roundIdOfChild(resolved.id),
              provider: reuseTargetState.selection.provider,
              model: reuseTargetState.selection.model,
              effort: reuseEffortCap ?? '',
              tokenLimit: budgetChoice.tokenLimit,
              dispatchedAt: reuseDispatchedAt,
              deadlineMs: resolvedDeadlineMs,
            })
            let reusePriceScore
            try {
              const reusePool = await readRootModelPool(ctx, callerSessionId)
              if (Array.isArray(reusePool)) {
                const reusePoolEntry = reusePool.find(entry => entry.provider === reuseTargetState.selection.provider && entry.model === reuseTargetState.selection.model)
                if (reusePoolEntry !== undefined && Number.isInteger(reusePoolEntry.priceScore)) reusePriceScore = reusePoolEntry.priceScore
              }
            } catch { /* omit price/cost when the pool cannot be read */ }
            reuseCapLine = capabilityLineFor({
              sessionId: callerSessionId,
              provider: reuseTargetState.selection.provider,
              model: reuseTargetState.selection.model,
              effort: reuseEffortCap ?? '',
              bucket: bucketOfTokenLimit(budgetChoice.tokenLimit),
              ...(reusePriceScore !== undefined ? { priceScore: reusePriceScore } : {}),
              warn,
            })
          } catch { reuseCapLine = '' }
          const reuseEffortLine =
            `reasoning_effort=${reuseEffortNow ?? 'unspecified'} ` +
            `(${reuseSwitched ? 'switched from ' + (reuseEffortBefore ?? 'model default') + ' via host selectModel before send' : 'unchanged'})`
          return {
            ok: true,
            presetId,
            childSessionId: resolved.id,
            message:
              `Reused existing ${presetId} worker ${resolved.id} (cold resume; no new worker started). ` +
              `The brief was delivered to its next turn; messageId=${sent.messageId}. ` +
              'Continue with `blackpig_send_to_subagent` using this childSessionId.' +
              '\n' + reuseColdNote +
              // 软提示：复用的 worker 不在 INPUT 路径相关集合里 —— 不硬拒，只提醒。
              (reusePathUnrelated ? ' note: this worker\'s worklog has not touched this brief\'s INPUT (reuse-path-unrelated).' : '') +
              reuseCtxLine +
              // 问题维度的回执：立刻告诉大脑这件事还没齐（同一次派活的直接摘要）。
              (reusePendingLine === '' ? '' : '\n' + reusePendingLine) +
              // 台账到上限的淘汰明细（异常才出现；正常派活为空串）。
              reuseEvictedLine +
              (reuseBudgetLine === '' ? '' : '\n' + reuseBudgetLine) +
              (reuseCapLine === '' ? '' : '\n' + reuseCapLine) +
              '\n' + reuseEffortLine,
            evidence: { broken: null, presetId, childSessionId: resolved.id, level: 'resumed' },
            ...(reusePathUnrelated ? { degraded: ['reuse-path-unrelated'] } : {}),
          }
        } catch (error) {
          if (reuseSwitched) {
            return failure(
              'effort-applied-send-failed',
                `reasoning_effort=${JSON.stringify(reuseChoice.effort)} already set for worker ${resolved.id}; ` +
                  `resuming it failed: ${error instanceof Error ? error.message : String(error)}. ` +
                  'Do not blind-resend; re-send only the message if needed.',
              { stop: false, presetId, degraded: ['effort-applied-send-unconfirmed'] },
            )
          }
          return failure(
            'reuse-send-failed',
            `Resuming worker ${resolved.id} failed: ${error instanceof Error ? error.message : String(error)}`,
            { stop: false, presetId },
          )
        }
        } finally {
          releaseEffortLock()
        }
      }
      // hasFresh → 落到下面的新建逻辑。
    }

    // ── 递归闸：**由宿主 maxDepth 决定，本模块不硬编码**（2026-11-02 通用化）──
    //
    // 旧实现直接拒绝「任何子会话」，那是一道与本模块无关的硬编码规则：
    //   · 委派深度是宿主的策略（设置面板里可改），本模块不该替它拿主意；
    //   · 旧闸与宿主检查**重复**，而且宿主那层才是权威。真超深度时
    //     `startActivation` 会抛 `subagent depth N exceeds maxDepth M`，本模块
    //     把那条错误原样带回给调用方即可（见下方 catch）。
    //   · 更要紧的是：旧闸让**队友**（depth 1）完全用不了按模式派活的能力，
    //     只能走宿主的 `subagent`（固定 standard），等于能力被砍掉一半。
    //
    // 现在的规则：**放行所有调用者，深度由宿主裁决**。改面板即改行为，代码不动。
    //
    // ⚠️⚠️ 但有一条**必须写在这里的后果**（2026-11-02 审计 R1 抓到的 P2）：
    //
    //   宿主 `maxDepth` 的**默认值是 1**（`z.number().default(1).volatile()`，
    //   见 `@deepseek-ai/dsh-subagent` 的 Config）。本项目 YAML 显式写成 2。
    //   因此：
    //
    //   · 面板 maxDepth = 1  → 队友（depth 1）派出的子会话 depth = 2 > 1
    //                          → 宿主抛 `subagent depth 2 exceeds maxDepth 1`
    //                          → **队友完全不能派代理**（不只是不能派队友，是连代理都派不了）
    //   · 面板 maxDepth = 2  → 队友能派一代代理（本项目当前值）
    //   · 面板 maxDepth ≥ 3  → 代理还能继续往下派
    //
    //   即：**「队友能派代理」这个能力依赖 maxDepth ≥ 2**。这不是 bug（深度本就该由
    //   面板决定），但如果把面板调到 1，就会与「队友可以派代理」的角色定义冲突 ——
    //   改面板的人必须知道这件事。代码不做本地兜底（兜底=绕过面板，那正是旧闸的错）。
    //
    // 兜底：如果调用方确实是子会话，这里只**读一次**深度用于日志/回执（不拦），
    // 便于排查「为什么被拒」时能对上号。

    // 改动 9：闸①比较的是已解析的真实 id（resolvedPresetId），不是模型传入的短码串。
    if (resolvedPresetId === selfId) {
      return failure(
        'self-preset',
        `"${presetIdRaw}" is this mode itself. Dispatching to it would create a sub-coordinator that cannot dispatch.`,
        { stop: true, presetId: presetIdRaw },
      )
    }

    // ── 2026-11-02 通用化：白名单/黑名单全部删除 ──
    //
    // 原设计有两层人工边界（`allowedPresets` / `deniedPresets`），都已删除：
    //   · 白名单让「装新模式」必须回来改黑猪配置，模式不可通用；
    //   · 黑名单是白名单的补丁，同样是替运维记「哪些模式可以派」。
    // 现在：名册只展示 live 里的模式；没显示的模式仍可派（delegate 走活校验）。
    //
    // ⚠️ 2026-11-02（第二轮复核 P2-2）：存在性校验抽成了 `presetUnusable()`，
    //    统一处理「不存在 / broken / self」三道前置，任何派活路径都先过它。
    const unusable = await presetUnusable(presetId)
    if (unusable !== undefined) return unusable

    // ── 批二②：同一调用方 + 同一 `task`，只许一个工人在做 ──────────────────────
    // 走到这里 = 本次会**新建**子会话：`reuseId` 路径已在上面 return（复用同一个工人
    // 继续干活是合法的，不登记也不判重 —— 所以有 claim 的 worker 被 reuse 也不报错）。
    // 位置在 `presetUnusable()` 之后：模式本身不可用时先报那个，别拿「重复」盖住
    // 「这个模式根本派不了」。
    //
    // 失败安全：去重是省钱的保险，不是派活的前置条件 —— 任何内部异常都必须放行。
    // 只有「确定有活的重复」才拒（错误地拒死一次活的代价，远高于漏拦一次重复）。
    let dispatchKey = ''
    if (callerSessionId !== '') {
      try {
        const now = Date.now()
        const claims = dispatchClaimsState()
        pruneDispatchClaims(claims, ctx, resolveDispatchTtl(config), now)
        dispatchKey = `${callerSessionId}::${taskSlug}`
        const existing = claims.claims.get(dispatchKey)
        if (existing !== undefined) {
          return failure('duplicate-task', duplicateTaskMessage(existing, taskSlug, now), {
            stop: false,
            presetId,
            nextAction:
              `to add requirements to the same worker use \`blackpig_send_to_subagent(agent_id=${existing.childSessionId})\`;` +
              'for a genuinely different job, use a different `task` label.',
            degraded: ['dispatch-deduped'],
          })
        }
      } catch (error) {
        dispatchKey = ''
        warn(
          'the dispatch-dedup check threw; allowing the dispatch. Underlying error: ' +
            (error instanceof Error ? error.message : String(error)),
        )
      }
    }

    // ── 模型池：每次 start_task 从本会话已选模型池里选一个（序号 = 本会话看到的池顺序，1-based）──
    // 缺池 / 缺序号 / 越界都在任何副作用（绑定 / 起会话）之前拒绝。
    const modelPool = await readRootModelPool(ctx, callerSessionId)
    if (!Array.isArray(modelPool) || modelPool.length === 0) {
      return failure(
        'model-pool-empty',
        'the session model pool is empty/unreadable; no model can be chosen. Nothing was dispatched.',
        { stop: false, presetId, degraded: ['model-pool-empty'], nextAction: 'ask the user to select at least one model in the Black Pig subagent panel, then dispatch again' },
      )
    }
    const modelIndex = args?.model_index
    if (!Number.isInteger(modelIndex) || modelIndex < 1 || modelIndex > modelPool.length) {
      return failure(
        'model-index-invalid',
        `model_index must be 1..${modelPool.length} (1 = first in the session pool); got ${JSON.stringify(modelIndex ?? null)}. Nothing was dispatched.`,
        { stop: false, presetId, degraded: ['model-index-invalid'], nextAction: `pick one model from the selected pool and pass model_index (1..${modelPool.length})` },
      )
    }
    const poolSelection = modelPool[modelIndex - 1]
    const newDispatchEffective = {
      ok: true,
      source: 'pool',
      selection: { provider: poolSelection.provider, model: poolSelection.model },
    }
    const newDispatchCatalog = await modelEffortCatalogOf(
      ctx,
      newDispatchEffective.selection.provider,
      newDispatchEffective.selection.model,
      exec?.signal,
    )
    if (newDispatchCatalog.ok !== true) {
      return failure(newDispatchCatalog.code, newDispatchCatalog.message, {
        stop: false, presetId, degraded: [newDispatchCatalog.code],
      })
    }
    const newDispatchChoice = judgeEffortChoice(newDispatchCatalog, args?.reasoning_effort)
    if (newDispatchChoice.ok !== true) {
      return failure(newDispatchChoice.code, newDispatchChoice.message, {
        stop: false, presetId, degraded: [newDispatchChoice.code],
      })
    }
    // ── 用户选定的子代理思考强度上限（硬顶）：新派同样不许越 ────────────────────
    // 位置：judgeEffortChoice 之后、`randomUUID()` / `bindDispatchSelection()` **之前** ——
    // 越顶的请求必须在任何副作用（进程内绑定表、起子会话）之前被拒。
    // 上限来自用户面板的选择（`overrides.json` 里根会话那条覆盖的 reasoningEffort）；
    // 没选上限 ⇒ `judgeEffortCeiling` 回 `none`，行为与改前逐字一致。
    const newDispatchCeilingState = await readCallerEffortCeiling(ctx, {
      agent: parent,
      sessionId: callerSessionId,
      signal: exec?.signal,
      provider: newDispatchEffective.selection.provider,
      model: newDispatchEffective.selection.model,
    })
    const newDispatchCeiling = judgeEffortCeiling({
      ceiling: newDispatchCeilingState.ceiling,
      target: newDispatchEffective.selection,
      targetCatalog: newDispatchCatalog,
      requested: newDispatchChoice.effort,
    })
    if (newDispatchCeiling.ok !== true) {
      return failure(newDispatchCeiling.code, newDispatchCeiling.message, {
        stop: false,
        presetId,
        nextAction: newDispatchCeiling.nextAction,
        degraded: [newDispatchCeiling.code],
      })
    }
    // 选中的模型（+ 显式档位）经官方 start `agentOptions` 生效，并以「保留的 childId」
    // 做一次性 per-dispatch 绑定，让根下拉覆盖不能盖掉这次选择。
    const boundSelection = {
      provider: newDispatchEffective.selection.provider,
      model: newDispatchEffective.selection.model,
      ...(newDispatchChoice.effort !== undefined ? { reasoningEffort: newDispatchChoice.effort } : {}),
    }
    const reservedChildId = randomUUID()
    if (!bindDispatchSelection(reservedChildId, boundSelection)) {
      return failure(
        'model-switch-unavailable',
        'the model choice for this dispatch could not be bound to a fresh child id; no worker was dispatched.',
        { stop: false, presetId, degraded: ['model-switch-unavailable'] },
      )
    }
    const dispatchAgentOptions = boundSelection

    const subagents = serviceOf('subagents')
    if (subagents === undefined || typeof subagents.startActivation !== 'function') {
      return failure('subagents-unavailable', 'The subagent service is unavailable, so no mode can be dispatched to.', { stop: true, presetId })
    }

    // 1.2.22：预算契约在首次派活的 brief 末尾一次性加入（普通 user 消息，
    // 只进历史一次；不再用 systemPrompt.context，宿主会每 step 重投 required
    // runtime-context 导致同一 worker 反复看到契约）。续派只带 GRANTED 行。
    const contractNote = budgetContractText(budgetPreview)
    const deliveredPrompt = contractNote === '' ? prompt : `${prompt}\n\n${contractNote}`
    const request = {
      prompt: [{ type: 'text', text: deliveredPrompt }],
      parent,
      agentPreset: presetId,
    }
    applyMaxDepth(request, subagents)

    try {
      let activation
      try {
        activation = await subagents.startActivation({
          provider: 'spawn',
          // ⚠️ 2026-11-07 修（R16b，BUG-C）：原来只判空串、不 trim，`description: "   "` 会把
          // 一串空白当成 label（名册/回执里出现一个看不见的标签）。同文件 :1375/:1394/:1800 与
          // file-info 的 parsePaths 都是 trim 后判空的口径，这里对齐：空白走默认 label。
          // 非空 description 仍**原样**返回（不 trim —— 标签里的空格是调用方内容）。
          label:
            typeof args?.description === 'string' && args.description.trim() !== '' ? args.description : `delegate to ${presetId}`,
          request,
          ...request,
          // bp-schedule：显式档位经官方 start `agentOptions` 设完整选择（首个 preStep 前生效），
          // 预留 childId 让一次性绑定能精确对上这个子会话（防并发串档）。
          ...(reservedChildId === ''
            ? {}
            : { childId: reservedChildId, agentOptions: dispatchAgentOptions }),
          signal: exec?.signal,
          delivery: 'parent',
        })
      } finally {
        if (reservedChildId !== '') releaseDispatchSelection(reservedChildId)
      }
      // 2026-11-07 修（R9，#3）：空串不是 child id。只采信非空字符串，
      // 否则走已有的 no-child-id 失败分支，不能回 ok:true 带一个空 id。
      const childSessionId = typeof activation?.childId === 'string' && activation.childId !== '' ? activation.childId : null
      if (childSessionId === null) {
        return failure('no-child-id', `Dispatching to "${presetId}" returned no subagent id.`, { stop: false, presetId })
      }
      let dispatchBudgetLine = ''
      try {
        const budgetRecord = beginWorkerBudget({
          childId: childSessionId,
          callerSessionId,
          task: taskSlug,
          roundId: roundIdOfChild(childSessionId),
          tokenLimit: budgetChoice.tokenLimit,
        })
        dispatchBudgetLine = budgetDisplayLine(budgetRecord)
      } catch (error) {
        warn(
          'starting the soft-budget record for a dispatched worker failed; the dispatch itself succeeded. ' +
            'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
        )
      }
      // 1.1.0：把这个 preset 的子会话 id 记进工具面缓存（只记 childId，不覆盖已有 tools）。
      // 下一次 `list: true` 就能回看该子会话拿实测工具表，不必再派探针。写失败只 warn。
      await recordChildCapture(presetId, childSessionId)
      // ── 问题维度②：派活成功才登记 ────────────────────────────────────────
      // 位置在拿到 childSessionId 之后：派失败 / 没拿到 id 时，问题条目不该留下
      // 一个永远 running 的幽灵 worker（那会让 answered 被永久硬闸住）。
      // `questionId === ''` = 非 root 没继承到父问题：允许派活，只是不登记。
      // 登记失败不回滚派活（worker 已经在跑）：走 `lastDispatch` 旁路留痕，回执里仍不会出现 [PENDING] 行。
      let questionPendingLine = ''
      // 派发时刻只取一次：登记到问题下的 worker 与 missions 台账写同一个 deadlineAt / dispatchedAt。
      const dispatchNow = Date.now()
      const dispatchDeadlineAt = dispatchNow + resolvedDeadlineMs
      let newCapLine = ''
      try {
        const newEffortCap = newDispatchChoice.effort !== undefined
          ? newDispatchChoice.effort
          : (newDispatchCatalog.efforts.length === 1 ? (newDispatchCatalog.efforts[0]?.id ?? '') : '')
        noteCapabilityDispatch({
          sessionId: callerSessionId,
          childId: childSessionId,
          taskId: taskSlug,
          roundId: roundIdOfChild(childSessionId),
          provider: newDispatchEffective.selection.provider,
          model: newDispatchEffective.selection.model,
          effort: newEffortCap,
          tokenLimit: budgetChoice.tokenLimit,
          dispatchedAt: dispatchNow,
          deadlineMs: resolvedDeadlineMs,
        })
        newCapLine = capabilityLineFor({
          sessionId: callerSessionId,
          provider: newDispatchEffective.selection.provider,
          model: newDispatchEffective.selection.model,
          effort: newEffortCap,
          bucket: bucketOfTokenLimit(budgetChoice.tokenLimit),
          ...(Number.isInteger(poolSelection.priceScore) ? { priceScore: poolSelection.priceScore } : {}),
          warn,
        })
      } catch { newCapLine = '' }
      if (questionId !== '') {
        let registerFailed = ''
        try {
          const registered = registerQuestionWorker(questionOwnerSessionId, questionId, childSessionId, { deadlineMs, deadlineAt: dispatchDeadlineAt, now: dispatchNow, roundId: roundIdOfChild(childSessionId) })
          if (registered.ok === true) questionPendingLine = registered.line
          else registerFailed = String(registered.reason ?? 'unknown')
        } catch (error) {
          registerFailed = 'threw'
          warn(
            'registering the dispatched worker against the question threw; the dispatch itself succeeded. ' +
              'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
          )
        }
        // M1（2026-12-15）：登记失败 ≠ 没派活。台账写不进去时走**旁路**把 childSessionId
        // 记到条目上（`item.lastDispatch`），否则 `workers`/`worker`/`childSessionId` 三处
        // 都没有留痕 ⇒ `itemHasWorker()` 永假 ⇒ 3 轮后被误报 [STALE-OPEN]，标 answered
        // 还会被 `answered-without-dispatch` 误拒（理由「你没派过活」）。
        // 这里**绝不阻断派活**（worker 已经在跑，回滚也救不回来），旁路失败同样只 warn。
        if (registerFailed !== '') {
          let bypassed = false
          try {
            const noted = noteDispatchWithoutLedger(questionOwnerSessionId, questionId, childSessionId, { reason: registerFailed })
            bypassed = noted.ok === true
          } catch (error) {
            warn(
              'recording the failed-registration dispatch on the entry threw; the dispatch itself succeeded. ' +
                'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
            )
          }
          warn(
            `registering the dispatched worker against question ${questionId} failed (${registerFailed}); the dispatch itself succeeded. ` +
              (bypassed
                ? 'the childSessionId is recorded on the entry via lastDispatch, so it still counts as dispatched.'
                : 'the fallback record on the entry could not be written, so [STALE-OPEN] may fire for it.'),
          )
        }
      }
      // 批二②：**派发成功后**才登记去重记录 —— 失败 / 无 childId 不该占住 slug，
      // 否则一次失败的派活会把这件事永久锁死。登记失败只 warn（去重是尽力而为）。
      if (dispatchKey !== '') {
        try {
          dispatchClaimsState().claims.set(dispatchKey, {
            childSessionId,
            at: Date.now(),
            done: false,
          })
        } catch (error) {
          warn(
            'recording the dispatch claim failed; duplicate detection is best-effort for this call. ' +
              'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
          )
        }
      }
      // ── 派发台账（只记账，回执不再加任何推荐行）─────────────────────────────
      // 批次 2（改动 13）：`Overlap:` 行与 `Reuse candidate:` 行已删除；这里只留台账写入
      // （`DISPATCH_CALLERS_KEY`，`agent/disposed` 时要释放），异常一律 catch，不影响派发。
      if (reuseEnabled) {
        try {
          rememberReuseCandidate(ctx, callerSessionId, childSessionId, taskSlug)
        } catch (error) {
          warn(
            'recording the dispatch caller entry threw; the dispatch itself succeeded. ' +
              'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
          )
        }
      }
      // ── 批次三②③：落账（隐式关旧记录）+ 列未闭合清单 ────────────────────────
      // 顺序固定：**先落新记录，再算清单**，并且把刚派出的 slug 排除掉 —— 否则这一次
      // 的派活会以「自己也欠着账」的形式出现在自己的回执里（噪声，不是欠账）。
      // 落账放在台账写入之后：台账可能抛错，而记账必须无论如何都执行到；
      // 两段各自 try，互不影响，也都不影响这次派发成功这件事。
      let unclosed = ''
      // 台账到上限时被淘汰的 slug（已回报/已关闭先淘汰；还 open 的绝不静默丢弃）。
      let ledgerEvicted = ''
      if (callerSessionId !== '') {
        try {
          const recorded = recordDispatch({
            callerSessionId, task: taskSlug, childId: childSessionId, brief: prompt, now: dispatchNow,
            deadlineAt: dispatchDeadlineAt,
            roundId: roundIdOfChild(childSessionId), warn,
            parent: requirementParent,
            // 2026-12-11：把「为什么必须新开」写进**现有**派活台账（missions）的 note 字段，不新建第二份。
            ...(freshReasonEcho === '' ? {} : { note: 'freshReason: ' + freshReasonEcho }),
          })
          ledgerEvicted = ledgerEvictedLine(recorded)
        } catch (error) {
          warn(
            'recording the task ledger entry failed; the dispatch itself succeeded. ' +
              'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
          )
        }
        try {
          // 批次 1（改动 23 / A-1）：传 warn，否则台账读失败时连一行日志都不会有。
          unclosed = unclosedBlock(callerSessionId, { ctx, now: Date.now(), excludeTask: taskSlug, warn })
        } catch (error) {
          warn(
            'rendering the unclosed-task list threw; the dispatch itself succeeded. ' +
              'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
          )
        }
      }
      // item6：新 worker 真实登记 + 台账已落 → 自动置 checking（已结算不复活、失败路径不走这里）。
      autoCheckingOnDispatch(questionOwnerSessionId, questionId, childSessionId, warn)
      return {
        ok: true,
        presetId,
        childSessionId,
        message:
          `Started a "${presetId}" worker: ${childSessionId}. Keep this childSessionId. ` +
          'Continuable subagent in this tree, not a team member; `blackpig_query` with `near:\'*\'` shows who is running (`running` = working). ' +
          'Then end your turn (its completion notice will wake you) or do independent work ' +
          'on different files (you cannot edit those files yourself; stay quiet).' +
          // item5：默认回执只给变化/待办/异常；诊断 hints 与 unclosed 明细走 detail:true 按需查询。
          // 复用关联提示属异常（worker 碰过 INPUT 却没复用）⇒ 始终保留；其余默认静默。
          (reuseMissedHint === null ? '' : '\n' + reuseMissedHint) +
          (args?.detail === true && freshReasonEcho !== '' ? '\nfreshReason: ' + freshReasonEcho : '') +
          (args?.detail === true && dirSearchHint !== null ? '\n' + dirSearchHint : '') +
          // 问题维度：`[PENDING]` 是待办，始终保留。
          (questionPendingLine === '' ? '' : '\n' + questionPendingLine) +
          // 台账到上限的淘汰明细（异常才出现；正常派活为空串）。
          ledgerEvicted +
          (args?.detail === true && unclosed !== '' ? '\n' + unclosed : '') +
          (dispatchBudgetLine === '' ? '' : '\n' + dispatchBudgetLine) +
          (newCapLine === '' ? '' : '\n' + newCapLine) +
          '\nreasoning_effort=' +
          (newDispatchChoice.effort !== undefined
            ? newDispatchChoice.effort + ' (set via start agentOptions before the first step)'
            : (newDispatchCatalog.efforts.length === 0
              ? 'n/a (this model exposes no reasoning efforts)'
              : 'auto (single effort)')),
        evidence: {
          broken: null,
          presetId,
          childSessionId,
          level: 'mount-only',
        },
        // 2026-12-11：只在「确有 worker 碰过 INPUT 且没给 freshReason」时标降级；
        // 这是**标注**，不是拒绝 —— 派活已经成功（childSessionId 就在上面）。
        ...(freshNeedsReason ? { degraded: ['fresh-needs-reason'] } : {}),
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      warn(`dispatching to agent preset "${presetId}" failed: ${message}`)
      return failure('start-failed', `Dispatching to "${presetId}" failed: ${message}`, { stop: false, presetId })
    }
  }

  /**
   * `blackpig_start_task` 的安全派发实现：模型只给 tools.indices + brief 等
   * 模型可见参数；本函数内部读 live 名册、当场选最小覆盖模式，再调用现有 `delegate`。
   * 没有 match 门禁 / grant / fingerprint；`reuse_worker` 时 tools/skills 可省略且被忽略，
   * 用旧 worker 冻结的模式作为 preset。
   */
  const startTaskSafe = async (args, exec) => {
    const sender = exec?.agent ?? null
    const task = typeof args?.task === 'string' ? args.task.trim() : ''
    const reuseWorker = typeof args?.reuse_worker === 'string' ? args.reuse_worker.trim() : ''
    const toolsSel = args?.tools
    const skillsSel = args?.skills
    const hasEntries = (part) => {
      if (!part || typeof part !== 'object') return false
      return ['indices', 'names'].some((key) => Array.isArray(part[key]) && part[key].some((raw) => (
        typeof raw === 'string' ? raw.trim() !== '' : raw !== undefined && raw !== null
      )))
    }
    let presetLabel = ''
    let closestNote = ''
    if (reuseWorker !== '') {
      // 复用：旧 worker 的工具面已冻结 —— 不要求、也不看 tools/skills。
      const reusable = await reusableChildrenOf(sender, exec?.signal)
      const rows = Array.isArray(reusable) ? reusable : []
      const candidates = rows.filter((row) => {
        const id = typeof row?.id === 'string' ? row.id : ''
        return id !== '' && (id === reuseWorker || id.startsWith(reuseWorker))
      })
      const mode = candidates.length === 1
        ? await reuseModeOf(ctx, rows, candidates[0].id, exec?.signal)
        : undefined
      if (mode === undefined) {
        return {
          ok: false,
          reason: 'reuse-mode-unknown',
          stop: false,
          message: `cannot read the frozen mode of reusable worker ${JSON.stringify(reuseWorker)}; nothing was dispatched.`,
          nextAction: 'call blackpig_query({near:"*"}) to list workers; pass the full childSessionId as reuse_worker, or start a new worker with tools.indices',
        }
      }
      presetLabel = shortCode(mode)
    } else {
      if (!hasEntries(toolsSel)) {
        return {
          ok: false,
          reason: 'tool-selection-required',
          stop: false,
          message: 'Pass non-empty `tools.indices` from the numbered roster plus a structured `brief`; nothing was dispatched.',
          nextAction: 'use the numbered index already in context (call blackpig_query() if it is missing), then resend with tools.indices and the brief (or reuse_worker)',
        }
      }
      const need = { tools: toolsSel, ...(skillsSel === undefined ? {} : { skills: skillsSel }), task }
      const snapshot = await buildMatchSnapshot(exec)
      if (snapshot === null) {
        return { ok: false, reason: 'live-roster-unavailable', stop: false, message: 'live roster unavailable; nothing was dispatched.' }
      }
      const result = matchModes(snapshot, need)
      if (result.ok !== true) {
        return {
          ok: false,
          reason: result.reason,
          stop: false,
          message: formatMatchReceipt(result, ''),
          ...(typeof result.nextAction === 'string' ? { nextAction: result.nextAction } : {}),
        }
      }
      presetLabel = result.matched[0].short
      if (result.closest === true) closestNote = formatMatchReceipt(result, '')
    }
    const dispatched = await delegate({
      preset: presetLabel,
      prompt: args?.brief,
      description: args?.description,
      task: args?.task,
      question: args?.question,
      deadlineMs: args?.deadlineMs,
      budget: args?.budget,
      reasoning_effort: args?.reasoning_effort,
      model_index: args?.model_index,
      reuse_worker: args?.reuse_worker,
      requirement: args?.requirement,
      ...(reuseWorker === ''
        ? {
            fresh: true,
            freshReason: 'new worker via blackpig_start_task; follow-ups reuse via blackpig_send_to_subagent',
          }
        : { reuseId: reuseWorker, reuseNewTask: true }),
    }, exec)
    if (closestNote !== '' && dispatched !== null && typeof dispatched === 'object' && typeof dispatched.message === 'string') {
      return { ...dispatched, message: dispatched.message + '\n' + closestNote }
    }
    return dispatched
  }
  installStartTaskDispatcher(startTaskSafe)

  /**
   * 读名册。成功返回 { ok: true, rows }；失败返回 { ok: false, rows: [], error }（不抛）。
   *
   * ⚠️ 2026-11-07 修（R8，#1）：原来失败直接 `return []`，把「注册表读取失败」伪装成
   * 「一个预设都没有」—— 调用方随后把一个真实存在的 preset 报成 `unknown-preset`，且 0 条 warn。
   * 现在失败必须带回原因，让调用方能区分「列表为空」与「列表读取失败」。
   */
  const safeList = async (registry) => {
    try {
      const rows = await registry.list()
      if (!Array.isArray(rows)) {
        return { ok: false, rows: [], error: 'registry.list() returned a non-array value' }
      }
      return { ok: true, rows, error: null }
    } catch (error) {
      return { ok: false, rows: [], error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** 当前可派活的 id 列表（排除自己、排除 broken；2026-11-02 起不再有任何名单过滤）。 */
  const knownIds = async () => {
    const registry = serviceOf('agentPresets')
    // 2026-11-07 修（R9，#5）：返回结构带 ok，不再把「读失败」塌成 []。
    // 读失败与「真空名册」对调用方必须是两种状态。
    if (registry === undefined) return { ok: false, ids: [], error: 'the agent-preset registry is unavailable' }
    const listed = await safeList(registry)
    if (!listed.ok) {
      // 读不到 ≠ 不存在：必须响，否则上层会把故障当成「没有可用模式」。
      warn('reading the agent-preset registry failed: ' + listed.error + ' — this is NOT the same as "no preset exists"')
      return { ok: false, ids: [], error: listed.error }
    }
    return {
      ok: true,
      ids: usableIds(listed.rows, selfId),
      error: null,
    }
  }

  /**
   * 改动 9：把模型传入的 `preset` 引用解析为真实 preset id。
   *
   * · `mode-xxxxxxxx` → 在**注册表全部已知 preset** 里按短码匹配（包含自己；
   *   不能用 knownIds()，它排除自己，会让 self-preset 闸永远收不到自己的短码）。
   * · 其他串 → 原样返回，向后兼容真实 id。
   * · 短码不存在/格式不对/注册表读失败 → 返回带明确 code/message 的失败对象，
   *   由 delegate 在 self 闸之前直接回执，不落到笼统的 unknown-preset。
   *
   * @param ref - 模型传入的 preset 串（已 trim）。
   * @returns `Promise<{ok:true,id:string}|{ok:false,code:string,message:string}>`。
   */
  const resolvePresetRef = async (ref) => {
    const raw = typeof ref === 'string' ? ref.trim() : ''
    // 向后兼容：非 mode- 前缀一律当作真实 id，原样返回。
    if (!raw.startsWith('mode-')) return { ok: true, id: raw }

    const code = raw.slice('mode-'.length)
    if (!/^[0-9a-f]{8}$/.test(code)) {
      return {
        ok: false,
        code: 'unknown-mode-short-code',
        message: `Invalid mode id "${raw}" (expected \`mode-\` + 8 lowercase hex). Call blackpig_query for the current roster.`,
      }
    }

    const registry = serviceOf('agentPresets')
    if (registry === undefined || typeof registry.list !== 'function') {
      return {
        ok: false,
        code: 'registry-unavailable',
        message: `Preset registry unavailable; cannot resolve "${raw}".`,
      }
    }
    const listed = await safeList(registry)
    if (!listed.ok) {
      return {
        ok: false,
        code: 'registry-unreadable',
        message: `Preset registry unreadable; cannot check "${raw}" (a read failure, not proof it is missing): ${listed.error}`,
      }
    }

    const hits = listed.rows
      .filter((row) => row !== null && typeof row === 'object')
      .filter((row) => typeof row.id === 'string' && row.id !== '' && shortCodeOf(row.id) === code)
      .map((row) => row.id)
    if (hits.length === 0) {
      return {
        ok: false,
        code: 'unknown-mode-short-code',
        message: `Mode "${raw}" is not in the current roster; pass a mode-xxxxxxxx label from blackpig_query.`,
      }
    }
    if (hits.length > 1) {
      // 1/2^32 概率的碰撞：不静默合并，也不猜一个。
      return {
        ok: false,
        code: 'ambiguous-mode-short-code',
        message: `Mode "${raw}" matches multiple presets; pass the real preset id.`,
      }
    }
    return { ok: true, id: hits[0] }
  }

  /**
   * 「这个 preset 能不能用」的统一前置 —— `delegate` 唯一的存在性/可用性闸。
   *
   * ⚠️ 2026-11-02 新增（第二轮复核抓到的 P2-2）：原来 `delegate()` 把 self → registry
   * → known/broken 三道前置散在函数体里，别的路径复用不到。抽成一个函数后，任何新增
   * 派活路径都先过它：不存在 / broken / self 在**起会话之前**就给出结构化回执，
   * 不白建子会话。
   *
   * @param presetId - 已 trim 过的 preset id。
   * @returns `undefined`（可用）或一个结构化 failure（`{ ok:false, ... }`）。
   */
  const presetUnusable = async (presetId) => {
    // 改动 9：进入本函数的 presetId 已由 resolvePresetRef() 解析成真实 id；
    // 闸②再显式命名一次，确保比较的是真实 id 而不是 model-visible 短码串。
    const resolvedPresetId = presetId
    if (resolvedPresetId === selfId) {
      return failure(
        'self-preset',
        `"${presetId}" is this mode itself; delegate from a parent or use a different mode.`,
        { stop: true, presetId },
      )
    }
    // 部署级硬闸：`config.disabledPresets` 里的 id 一律不许派。
    if (disabledPresets.has(presetId)) {
      return failure(
        'preset-disabled',
        `"${presetId}" is disabled in this deployment (config.disabledPresets of blackpig-roster).`,
        { stop: true, presetId, nextAction: 'pick a mode that is not disabled' },
      )
    }
    const registry = serviceOf('agentPresets')
    if (registry === undefined || typeof registry.list !== 'function') {
      return failure('registry-unavailable', 'The agent-preset registry is unavailable, so no mode can be selected.', { stop: true, presetId })
    }
    // ⚠️ 2026-11-07 修（R8，#1）：只读一次注册表，并且**先分清**「读失败」与「读到了但没这个 id」。
    const listed = await safeList(registry)
    if (!listed.ok) {
      warn('reading the agent-preset registry failed while checking "' + presetId + '": ' + listed.error + ' — this is NOT the same as "unknown preset"')
      return failure(
        'registry-unreadable',
        `The agent-preset registry could not be read, so "${presetId}" cannot be checked for existence. ` +
          `This is a registry read failure, not proof that the preset does not exist: ${listed.error}`,
        { stop: true, presetId },
      )
    }
    const rows = listed.rows
    const known = usableIds(rows, selfId)
    if (known.includes(presetId)) return undefined
    const brokenRow = rows.find((row) => row?.id === presetId)
    if (brokenRow !== undefined && typeof brokenRow.broken === 'string' && brokenRow.broken !== '') {
      return failure(
        'preset-broken',
        `"${presetId}" exists but cannot compose a session: ${brokenRow.broken}`,
        {
          stop: false,
          nextAction: 'choose another mode from the roster',
          presetId,
          broken: brokenRow.broken,
        },
      )
    }
    return failure(
        'unknown-preset',
        `Unknown agent preset "${presetId}".`,
        {
          stop: false,
          // 2026-12-01（改动 10）：同 preset-required，不把全部可用名字塞进错误回执。
          nextAction: known.length === 0 ? 'no usable mode; report to the user' : 'call blackpig_query with no arguments to see the mode roster',
          presetId,
        },
      )
  }

  // 旧派活工具的注册 / schema / 执行入口已移除；首次派活唯一入口是
  // `blackpig_start_task`（blackpig-task-list 注册，经 startTaskThroughRoster 调用本模块 delegate）。

  // ── 批次 2（改动 11）：注册纯只读的 `blackpig_query` ───────────────────────
  try {
    ctx.tools.register({
      name: QUERY_TOOL_NAME,
      description:
        'Read-only. ' +
        'No arguments/`{}`: returns a one-line hint when the tool/skill index is already in context, otherwise the full global tool/skill index (injected at first turn; may capture and write the tools cache). ' +
        '`refresh:true` always returns the full index. ' +
        '`near: <absolute path>` finds workers touching it; `near:"*"` lists all workers currently running / known (unlisted workers remain addressable by their full `childSessionId` in `blackpig_send_to_subagent`/`start_task`). ' +
        '`detail: <id>` returns a worker\'s LAST report (over 64 KB: first 32 KB + last 4 KB, marked `[truncated: ...]`) and ctx; never re-dispatch to re-read. ' +
        '`search: <keyword>` searches your own history, not files. ' +
        'Precedence: detail → search → near → tool index.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          refresh: {
            type: 'boolean',
            description: 'true: force the full tool/skill index even when already in context (use after roster changes or context loss). Default false.',
          },
          near: {
            type: 'string',
            description:
              'Absolute path; bidirectional prefix matching (a file matches workers recording its parent directory). ' +
              '`*` lists running/known workers. Optional; empty falls back to the roster response; relative/non-string is refused.',
          },
          detail: {
            type: 'string',
            description:
              'Worker childSessionId. A DIRECT child also resolves by id8 or unambiguous prefix; grandchildren require the full id. Returns its last assistant message and ctx.',
          },
          search: {
            type: 'string',
            description:
              'Full-text keyword in your own history (seq/type/time/snippet, at most 10 hits).',
          },
        },
        required: [],
      },
      output: {
        schema: OUTPUT_SCHEMA,
        render: (renderArgs, renderValue) => render(renderArgs, renderValue),
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        return queryAnswer(args, exec)
      },
    })
  } catch (error) {
    warn(`registering "${QUERY_TOOL_NAME}" failed: ${error instanceof Error ? error.message : String(error)} — the read-only look-up is unavailable`)
  }
}
