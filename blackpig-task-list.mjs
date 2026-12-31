/**
 * blackpig-task-list — 协调者的问题清单：两个工具 + 进程内状态表 + 闸门的记分接口。
 *
 * 为什么单独一个模块（而不是塞进 `blackpig-roster.mjs` 的 `apply()`）：
 *   · 清单的**写入方**（这里注册的 `blackpig_start_task` / `blackpig_progress_update`）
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
 * `TaskItem = { id, text, status, note, updatedAt, workers }`，`status ∈ answered | checking | needs_user | dropped | open`。
 * `workers` 是**数组**（一条问题可以被多个 worker 同时做）：每一项
 * `{ childSessionId, status, startedAt, deadlineAt, settledAt?, settledReason? }`，
 * `status ∈ running | reported | failed | empty-report | timeout`。
 * 按 `sessionId` 分桶；不进磁盘、不跨进程。工具与闸门都不在「读不到状态」时抛错 —— 读不到按空表处理。
 *
 * @module blackpig-model/blackpig-task-list
 */

import { createHash } from 'node:crypto'
import { MISSIONS_ITEMS_MAX, REQUIREMENT_STATUSES, REQUIREMENT_TEXT_MAX, closeMission, readMissions, readRequirements, missionMetricsLines, reactivateMissionRounds, rememberMissionWorkerDeadline, settleMissionWorker, settledChildRecords, writeRequirements } from './blackpig-missions.mjs'
// 待齐提醒的写入口（与 watchdog 同一个纯函数 / 同一份 globalThis 状态）：
// `answered` / `dropped` 之后必须立刻重算，否则「0 running, 1 timeout」会留在快照里。
import { clearIdleCheckReminder, setIdleCheckReminder, setPendingReminder } from './blackpig-ctx-reminder.mjs'
import { BUDGET_TOKEN_LIMIT_MAX, budgetDisplayLineFor, budgetOf, budgetSummaryOf } from './blackpig-budget.mjs'
import { outcomeOfStatus, settleCapability } from './blackpig-capabilities.mjs'
// 首次派活的安全 helper（内部按 tools.indices 选最小模式 / delegate）；模型不可见。
// 另复用 roster 的 brief 三段 / INPUT 路径判据（两处工具共用同一份判据）。
import {
  briefGaps,
  briefRefusal,
  hasInputSectionWithContent,
  inputPathsOf,
  startTaskThroughRoster,
} from './blackpig-roster.mjs'

/**
 * 事后报告格式标注（2026-12-25）：captureLastReport 结算时算一次，静态展示，不拦截、不改写报告。
 *
 * 判据只看结构（RESULT/EVIDENCE/FILES 三节是否齐全）与 EVIDENCE 是否至少含一种可核验形式：
 * path:line、命令/退出码/输出标记、哈希、精确计数。多种形态并列接受；中文、HTML、围栏代码块与
 * 行内代码里的示例 path:line 不参与路径证据判定（不把样例路径当真实证据），其余形态照常识别；
 * 拿不准的一律只标 `unverified`，不判失败、不改原报告。
 */
const REPORT_FORMAT_KEY = Symbol.for('dsh-blackpig-mode:report-format:v1')
const REPORT_SECTION_NAMES = ['RESULT', 'EVIDENCE', 'FILES']
const REPORT_FORMAT_MAX = 256

/** 进程内报告格式标注：`{ byChild: Map<childId, { roundId, annotation, at }> }`。 */
function reportFormatStateOf() {
  const bag = globalThis[REPORT_FORMAT_KEY]
  if (!bag || typeof bag !== 'object' || !(bag.byChild instanceof Map)) {
    const fresh = { byChild: new Map() }
    globalThis[REPORT_FORMAT_KEY] = fresh
    return fresh
  }
  return bag
}

/** 一行是否是三节标题之一（忽略 Markdown 粗体/标题符与中英文冒号；围栏代码内不算）。 */
const REPORT_HEADING_RE = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?(RESULT|EVIDENCE|FILES)(?:\*\*|__)?\s*(?:[:：\-–—]\s*(.*)|\s*$)/i

/**
 * 拆出三节标题：只识别 fenced code 块之外的三节标题；内容行原样返回（保留围栏内文本供
 * 命令输出/哈希/计数等证据形态识别，path:line 的代码样例由 hasVerifiableEvidence 跳过）。
 *
 * @param {string} text - 报告原文。
 * @returns {{ sections: Map<string, string[]>, found: Set<string> }}。
 */
function splitReportSections(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const content = new Map(REPORT_SECTION_NAMES.map((name) => [name, []]))
  const found = new Set()
  let current = ''
  let inFence = false
  for (const raw of lines) {
    const line = String(raw)
    const fence = /^\s*(?:```|~~~)/.test(line)
    if (fence) {
      inFence = !inFence
      if (current !== '') content.get(current).push(line)
      continue
    }
    if (!inFence) {
      const match = REPORT_HEADING_RE.exec(line)
      if (match) {
        current = match[1].toUpperCase()
        found.add(current)
        const rest = typeof match[2] === 'string' ? match[2].trim() : ''
        if (rest !== '') content.get(current).push(rest)
        continue
      }
    }
    if (current !== '') content.get(current).push(line)
  }
  return { sections: content, found }
}

/** 去掉一行里的 Markdown 行内代码片段（`...`，支持成对的多反引号）；路径证据只看代码外文本。 */
function stripInlineCode(line) {
  let out = ''
  let i = 0
  while (i < line.length) {
    if (line[i] !== '`') {
      out += line[i]
      i += 1
      continue
    }
    let run = 1
    while (line[i + run] === '`') run += 1
    const close = line.indexOf('`'.repeat(run), i + run)
    if (close === -1) {
      out += line.slice(i)
      break
    }
    out += ' '
    i = close + run
  }
  return out
}

/** 一行是不是 `path:line`（接受相对/绝对路径、带斜杠或文件扩展名；排除 URL 端口、时刻）。 */
function looksLikePathLine(line) {
  const pathRe = /(?:[A-Za-z]:[\\/][^\s|`"'()\[\]{}<>,;]+|[^\s|`"'()\[\]{}<>,;]*[\\/][^\s|`"'()\[\]{}<>,;]*|[^\s|`"'()\[\]{}<>,;]*\.[A-Za-z][A-Za-z0-9_-]*):\d+(?:[-–]\d+)?/g
  let match
  while ((match = pathRe.exec(line)) !== null) {
    const token = match[0]
    if (token.includes('://')) continue
    // 只接受 path:line 被空白/引号/竖线等边界包住的形态；URL 已排除。
    if (/\.[A-Za-z][A-Za-z0-9_-]*:\d+/.test(token) ||
        /[\\/][^:]*:\d+/.test(token) ||
        /^[A-Za-z]:\\/.test(token)) return true
  }
  return false
}

/** EVIDENCE 内容里是否有可核验形式（多形态接受；宁可不命中，不把普通文字误判成证据）。 */
function hasVerifiableEvidence(parts) {
  const source = Array.isArray(parts) ? parts : []
  const text = source.join('\n')
  if (text.trim() === '') return false
  // path:line 只认围栏代码块与行内代码之外的文本；命令输出/哈希/计数等仍按原文识别，
  // 避免把 EVIDENCE 里展示的代码样例路径误报成真实证据。
  let inFenceCode = false
  const outsideCode = []
  for (const raw of source) {
    const line = String(raw)
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFenceCode = !inFenceCode
      continue
    }
    if (inFenceCode) continue
    outsideCode.push(stripInlineCode(line))
  }
  if (outsideCode.some(looksLikePathLine)) return true
  if (/\b[0-9a-fA-F]{32,128}\b/.test(text)) return true
  // 命令 / 输出 / 退出码：shell 提示行、exit status、明确的 output/command 标注、测试汇总。
  if (/(?:^|\n)\s*(?:\$|>|PS [^>\n]*>)\s+\S/.test(text)) return true
  if (/\bexit(?:\s*code)?\s*[:=]?\s*\d+\b/i.test(text)) return true
  if (/\b(?:stdout|stderr|output|command)\s*[:=]\s*\S/i.test(text)) return true
  if (/(?:^|\n)\s*(?:node|npm|pnpm|pwsh|powershell|git|gh|rg|grep|Select-String|Get-Content|Test-Path|python|python3|curl|cmd)\b[^\n]*/i.test(text)) return true
  if (/\b(?:PASS|FAIL|OK|WARN)\b[^\n]{0,30}\b\d+\b/i.test(text)) return true
  if (/\b\d+\s*\/\s*\d+\s+(?:PASS|passed|FAIL|failed|checks?|tests?)\b/i.test(text)) return true
  // 精确计数 / 字节数（带单位或 key=value），以及带单位的字节。
  if (/\b\d+\s+(?:files?|bytes?|lines?|checks?|tests?|entries?|items?|rows?|paths?|models?|tools?|calls?)\b/i.test(text)) return true
  if (/\b\d+\s*(?:B|KB|MB|GB)\b/.test(text)) return true
  if (/\b(?:count|total|bytes?|rows?|items?|entries?|lines?)\s*[:=]\s*\d+\b/i.test(text)) return true
  return false
}

/**
 * 分析一份报告文本；不读盘、不抛错。
 *
 * @param {string} text - worker 最后一份 assistant 正文。
 * @returns {{ sectionsOk: boolean, missing: string[], evidenceOk: boolean, annotation: string }}。
 */
export function analyzeReportFormat(text) {
  let sectionsOk = false
  let missing = REPORT_SECTION_NAMES.slice()
  let evidenceOk = false
  try {
    const { sections, found } = splitReportSections(text)
    missing = REPORT_SECTION_NAMES.filter((name) => !found.has(name))
    sectionsOk = missing.length === 0
    evidenceOk = hasVerifiableEvidence(sections.get('EVIDENCE') ?? [])
  } catch {
    // 分析失败只当不完整的静态标注，绝不影响报告本身。
    evidenceOk = false
    sectionsOk = false
    missing = REPORT_SECTION_NAMES.slice()
  }
  const annotation = sectionsOk && evidenceOk
    ? 'report format: ok (RESULT/EVIDENCE/FILES; evidence=verifiable)'
    : sectionsOk
      ? 'report format: ok; evidence=unverified'
      : `report format: incomplete (missing ${missing.join(', ')}); evidence=${evidenceOk ? 'verifiable' : 'unverified'}`
  return { sectionsOk, missing, evidenceOk, annotation }
}

/** 从报告正文得到静态标注（空正文返回空串，不伪造一个标注）。 */
export function reportFormatLine(text) {
  if (typeof text !== 'string' || text.trim() === '') return ''
  return analyzeReportFormat(text).annotation
}

/**
 * 报告结算时记下格式标注（由 watchdog 的 captureLastReport 调用；进程内，不落盘、不改报告）。
 *
 * @param {{ childId?: string, roundId?: string, text?: string, at?: number }} input
 * @returns {string} 标注文本（拿不到 childId 时返回 ''）。
 */
export function noteReportFormat({ childId, roundId, text, at, annotation: annotationOverride } = {}) {
  try {
    if (typeof childId !== 'string' || childId === '') return ''
    const annotation = typeof annotationOverride === 'string' && annotationOverride !== '' ? annotationOverride : reportFormatLine(text)
    if (annotation === '') return ''
    const state = reportFormatStateOf()
    state.byChild.delete(childId)
    state.byChild.set(childId, {
      roundId: typeof roundId === 'string' ? roundId : '',
      annotation,
      at: Number.isFinite(at) ? at : Date.now(),
    })
    while (state.byChild.size > REPORT_FORMAT_MAX) {
      const oldest = state.byChild.keys().next().value
      if (oldest === undefined) break
      state.byChild.delete(oldest)
    }
    return annotation
  } catch {
    return ''
  }
}

/** 取某个 worker 当前轮的静态格式标注；roundId 不一致（旧报告）时返回空串。 */
export function reportFormatOf(childId, roundId) {
  try {
    if (typeof childId !== 'string' || childId === '') return ''
    const record = reportFormatStateOf().byChild.get(childId)
    if (record === undefined) return ''
    if (typeof roundId === 'string' && roundId !== '' && record.roundId !== '' && record.roundId !== roundId) return ''
    return typeof record.annotation === 'string' ? record.annotation : ''
  } catch {
    return ''
  }
}

/** 清掉一个 worker 的格式标注（新一轮/清理）。 */
export function clearReportFormat(childId) {
  try {
    if (typeof childId === 'string' && childId !== '') reportFormatStateOf().byChild.delete(childId)
  } catch { /* ignore */ }
}

/**
 * 模型能力卡旁路：把一次 worker 结算写成账本样本（唯一键 childId+roundId/taskId 覆盖写）。
 * 任何异常都吞掉：能力账本失败绝不能影响结算主流程。
 */
function recordCapabilityOutcome({ childId, status, roundId, taskId, at, warn } = {}) {
  try {
    const outcome = outcomeOfStatus(status)
    if (outcome === '') return
    const record = budgetOf(childId)
    const tokens = record === undefined
      ? { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, effective: 0 }
      : {
          input: Number.isFinite(record.tokensInput) ? record.tokensInput : 0,
          cacheRead: Number.isFinite(record.tokensCacheRead) ? record.tokensCacheRead : 0,
          cacheWrite: Number.isFinite(record.tokensCacheWrite) ? record.tokensCacheWrite : 0,
          output: Number.isFinite(record.tokensOutput) ? record.tokensOutput : 0,
          effective: Number.isFinite(record.tokens) ? record.tokens : 0,
        }
    settleCapability({
      childId,
      roundId: typeof roundId === 'string' ? roundId : '',
      taskId: typeof taskId === 'string' ? taskId : '',
      outcome,
      reportFormat: outcome === 'delivered' ? reportFormatOf(childId, typeof roundId === 'string' ? roundId : '') : '',
      at: Number.isFinite(at) ? at : Date.now(),
      warn,
      stats: {
        budgetLimit: record === undefined ? 0 : (Number.isInteger(record.tokenLimit) ? record.tokenLimit : 0),
        steps: record === undefined ? 0 : (Number.isFinite(record.stepUsed) ? record.stepUsed : 0),
        toolCalls: record === undefined ? 0 : (Number.isFinite(record.toolUsed) ? record.toolUsed : 0),
        modelCalls: record === undefined ? 0 : (Number.isFinite(record.modelUsed) ? record.modelUsed : 0),
        usageMissing: record === undefined || record.usageMissing > 0 || record.usageCalls === 0,
        tokens,
      },
    })
  } catch { /* 旁路失败不影响结算 */ }
}

/** 问题清单表的进程内键（与 `DISPATCH_CLAIMS_KEY` 同型：`Symbol.for` 不进 JSON、不与别家撞键）。 */
export const TASK_LIST_KEY = Symbol.for('dsh-blackpig-mode:task-list:v1')

/** 新建清单的工具名 —— 单一权威来源（`cordis.patch.yml` / `guard-v10.mjs` / 闸门都从这里取）。 */
export const NEW_TASK_LIST_TOOL = 'blackpig_start_task'

/** 更新清单项的工具名 —— 单一权威来源。 */
export const PROGRESS_UPDATE_TOOL = 'blackpig_progress_update'

/** 两个工具名的合集：`blackpig-coverage-gate.mjs` 用它判断「本回合是否已整理清单」。 */
export const TASK_LIST_TOOLS = Object.freeze([NEW_TASK_LIST_TOOL, PROGRESS_UPDATE_TOOL])

/** `updates[].status` 的合法枚举。`open` 只由新建清单写入，不接受模型手填。 */
export const TASK_STATUSES = Object.freeze(['answered', 'checking', 'needs_user', 'deferred', 'open', 'dropped'])

/** 新建清单一次最多几项（防止把整段对话原文倒成清单）。 */
export const TASK_LIST_MAX_ITEMS = 40

/** 单条 `id` / `text` / `note` 的字符上限（按码点截断前先拒绝，超出给结构化错误）。 */
export const TASK_TEXT_MAX = 300

/**
 * 没有已存 `deadlineAt` 的 worker 的显式超时状态（2026-12-26）。
 *
 * `deadlineMs` 只有新 `blackpig_start_task` 显式派发路径要求显式值、无默认；恢复 /
 * 旧 worker 迁移不得静默补 10 分钟。缺失截止时刻的旧 worker 保留 `running`（闸门与
 * 提醒仍看得见它），但显式标 `timeoutDisabled: true`：超时扫描跳过，永不自动标 timeout，
 * 只提醒、不停止 worker。
 */
export const QUESTION_WORKER_TIMEOUT_DISABLED = 'timeout-disabled'

/** `deadlineMs` 的下限：低于 60 秒按 60 秒算（一次像样的活至少需要这么久）。 */
export const QUESTION_WORKER_MIN_DEADLINE_MS = 60 * 1000

/** worker 生命周期状态：`running` 会硬闸住「answered」，其余都是已结算（只降级，不阻断）。 */
export const QUESTION_WORKER_RUNNING = 'running'
export const QUESTION_WORKER_REPORTED = 'reported'
export const QUESTION_WORKER_FAILED = 'failed'
export const QUESTION_WORKER_EMPTY_REPORT = 'empty-report'
export const QUESTION_WORKER_TIMEOUT = 'timeout'
/** 报告读取本身失败（R1）：既不是 worker 失败，也不是空报告；不得冒充二者。 */
export const QUESTION_WORKER_READ_ERROR = 'read-error'

/** 重启/刷新时发现内存里标 running、宿主已不活的 worker 的提示标记。 */
export const STALE_RUNNING_MARKER = '[STALE-RUNNING]'

/**
 * 问题 worker 超时扫描的默认间隔（30 秒）与环境变量名。
 *
 * **权威出处在这里**（`blackpig-watchdog.mjs` 按原名 re-export，外部排障脚本 / 文档
 * 仍按这两个名字读）。定时器归 task-list 所有，因为扫的是 task-list 自己的状态：
 * 看门狗没装上、它的 `apply()` 中途失败、`ctx.effect` 清理没注册，都不能让「过期 worker
 * 只降级」这件事消失（此前只有看门狗一个 timer，它不在就没任何扫描）。
 * 环境变量优先于 config（与看门狗 `resolveMs` 同一口径：验证时要调短、不改包）。
 */
export const DEFAULT_QUESTION_SWEEP_MS = 30000
export const QUESTION_SWEEP_ENV = 'DSH_BLACKPIG_QUESTION_SWEEP_MS'

// ── 2026-12-28 report_limit（用户批准）：协调者每次派活给出的报告上限 ─────────────
/** worker 任务文本里自动追加的一行（逐字）。 */
export function reportLimitLine(limit) {
  return `REPORT LIMIT: ≤ ${limit.max_lines} lines, ≤ ${limit.max_chars} chars. Lead RESULT; one line/item; evidence = key numbers/file:line only; no raw logs/dumps; details yours.`
}
/** 校验 `{ max_lines, max_chars }` 均为正整数。 */
export function parseReportLimit(raw) {
  if (raw === undefined || raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: '`report_limit` required: `{ max_lines, max_chars }` positive integers; nothing done.' }
  }
  const maxLines = raw.max_lines
  const maxChars = raw.max_chars
  if (!Number.isInteger(maxLines) || maxLines < 1 || !Number.isInteger(maxChars) || maxChars < 1) {
    return { ok: false, message: '`report_limit` invalid: max_lines/max_chars must be positive integers; nothing done.' }
  }
  return { ok: true, value: { max_lines: maxLines, max_chars: maxChars } }
}
/** 任务→报告上限台账（进程内，按 callerSessionId + task）。 */
function reportLimitsState() {
  const key = 'dsh-blackpig-mode:report-limits:v1'
  let state = globalThis[key]
  if (!(state instanceof Map)) { state = new Map(); globalThis[key] = state }
  return state
}
export function setTaskReportLimit(callerSessionId, task, limit) {
  if (typeof callerSessionId !== 'string' || callerSessionId === '' || typeof task !== 'string' || task === '' || !limit) return
  reportLimitsState().set(callerSessionId + '\n' + task, limit)
}
export function taskReportLimitOf(callerSessionId, task) {
  if (typeof callerSessionId !== 'string' || callerSessionId === '' || typeof task !== 'string' || task === '') return undefined
  return reportLimitsState().get(callerSessionId + '\n' + task)
}
/** 统计最终报告的行数（按 \n 切分）与字符数（UTF-16 code units 长度）。 */
export function reportLimitCounts(text) {
  const body = typeof text === 'string' ? text : ''
  return { lines: body === '' ? 0 : body.split(/\r?\n/).length, chars: body.length }
}
/** childSessionId → report_limit 台账（进程内；派活/追问时绑定）。 */
function childReportLimitsState() {
  const key = 'dsh-blackpig-mode:child-report-limits:v1'
  let state = globalThis[key]
  if (!(state instanceof Map)) { state = new Map(); globalThis[key] = state }
  return state
}
export function setChildReportLimit(childId, limit) {
  if (typeof childId !== 'string' || childId === '' || !limit) return
  childReportLimitsState().set(childId, { max_lines: limit.max_lines, max_chars: limit.max_chars })
}
export function childReportLimitOf(childId) {
  if (typeof childId !== 'string' || childId === '') return undefined
  return childReportLimitsState().get(childId)
}
/**
 * report_limit 超限判定：未超/无上限照常；超限只记账并标记 over-limit（附理由照透），
 * 不再在报告投递后返工或自动重发消息。不硬删、不截断；旧 attempts 进程内表忽略即可。
 * @returns `{ status: 'none' | 'ok' | 'over-limit', counts?, limit?, marker?, reason? }`
 */
export function evaluateReportLimit({ childId, roundId, text } = {}) {
  const limit = childReportLimitOf(childId)
  if (limit === undefined) return { status: 'none' }
  const counts = reportLimitCounts(text)
  const over = counts.lines > limit.max_lines || counts.chars > limit.max_chars
  if (!over) return { status: 'ok', counts, limit }
  const body = typeof text === 'string' ? text : ''
  const reason = body.split(/\r?\n/).map((line) => line.trim())
    .find((line) => line !== '' && /\b(over limit|reason|because|necessarily)\b/i.test(line)) ?? ''
  return { status: 'over-limit', counts, limit, marker: 'over-limit', reason: reason.slice(0, 200) }
}

/** 提醒行前缀（英文；机器可读，逐字不改）。 */
export const PENDING_MARKER = '[PENDING]'

/** 待齐提醒的抬头：证据没回来之前不许作答（英文，面向大脑）。 */
export const PENDING_REMINDER_HEADER =
  'Investigation is NOT back: do not answer, conclude, guess, or forecast while any worker is running. Speak only when the user must act; else wait.'

/** 待齐提醒的落款：让协调者自己判手里的证据够不够开口。 */
export const PENDING_REMINDER_FOOTER =
  'Judge whether your evidence is enough to speak; if not, say it is still being checked.'

/** 任何「还在跑」的 worker 都让 answered 被拒：错误码（单一权威来源，roster/测试都取自这里）。 */
export const QUESTION_WORKERS_PENDING = 'question-workers-pending'

/** `open` 条目连续几轮没有被任何 worker 关联就提醒（默认 3 轮）。 */
export const OPEN_STALE_TURNS = 3

/** 「open 超时未派活」提醒行的前缀（英文；机器可读，逐字不改）。 */
export const STALE_OPEN_MARKER = '[STALE-OPEN]'

/**
 * 「报告齐了但没人接手」的独立提醒前缀（2026-12-17）。
 * 与 `[PENDING]`（证据没回来、不许作答）和 `[STALE-OPEN]`（open 无人派活）三者互不混用：
 * 报告已经回来了，缺的是协调者的 answered/dropped 决定，不是「还在等证据」。
 */
export const REPORT_WAITING_MARKER = '[REPORT-WAITING]'

/**
 * 同一条 `open` 条目最多提醒几次（M2，2026-12-15）。
 *
 * 长期 `open` 无上限会一直刷；按**不同回合**计数，超过本值后 `staleOpenLine()` 一律返回 ''。
 */
export const STALE_OPEN_MAX_REMINDERS = 3

/** 「声称已派」硬闸的错误码：`open` 直接跳 `answered`，且这条从来没派过 worker。 */
export const ANSWERED_WITHOUT_DISPATCH = 'answered-without-dispatch'

/**
 * 宿主激活轮次表：childId → 该孩子当前/最近一次 `subagent/start.runId`。
 * runId 在宿主里是**每次激活（含冷恢复）唯一**的 UUID（dsh-subagent/lib/index.js
 * `runInfo` 注释：shared by one residency epoch's start/end pair）。只放内存、
 * 用 Symbol.for 让同进程的 task-list / roster / watchdog 共用；重启后由事件重建。
 * 没有收到过 start 事件（单测 / 老宿主）就没有条目，所有按轮匹配退化为不按轮过滤。
 */
const ROUND_IDS_KEY = Symbol.for('dsh-blackpig-mode:round-ids:v1')
function roundIdsState() {
  const bag = globalThis
  let current = bag[ROUND_IDS_KEY]
  if (!(current instanceof Map)) {
    current = new Map()
    bag[ROUND_IDS_KEY] = current
  }
  return current
}

/** 记下某个 child 最近的宿主轮次身份（由 subagent/start 事件调用）。 */
export function noteChildRound(childSessionId, runId) {
  if (typeof childSessionId !== 'string' || childSessionId === '') return
  if (typeof runId !== 'string' || runId === '') return
  try {
    const map = roundIdsState()
    map.set(childSessionId, runId)
    if (map.size > MAX_ROUND_IDS) map.delete(map.keys().next().value)
  } catch {
    // 轮次身份只是加强判据；记不下来不阻断派活。
  }
}

/** 取 child 当前的宿主轮次身份；没有则 undefined（老单测路径）。 */
export function roundIdOfChild(childSessionId) {
  if (typeof childSessionId !== 'string' || childSessionId === '') return undefined
  try {
    const value = roundIdsState().get(childSessionId)
    return typeof value === 'string' && value !== '' ? value : undefined
  } catch {
    return undefined
  }
}

const MAX_ROUND_IDS = 1024

/** 「声称已派」硬闸的文案（英文，面向大脑；逐字不改）。 */
const ANSWERED_WITHOUT_DISPATCH_MESSAGE =
  'Do not mark a task answered when no worker was ever dispatched for it. Either dispatch a worker for it, or drop it — claiming work that was never handed out is how "I sent it" becomes false.'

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
          task: { type: 'string', description: 'System-assigned task id q<n>; the single task identity shared by the ledger, reuse and follow-up checks.' },
          status: { type: 'string' },
          note: { type: 'string' },
          workers: {
            type: 'array',
            description: 'Every worker dispatched for this task, in dispatch order (one childSessionId per entry).',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                childSessionId: { type: 'string' },
                status: { type: 'string', description: 'running | reported | failed | empty-report | timeout.' },
                startedAt: { type: 'number', description: 'Dispatch time (ms since epoch).' },
                deadlineAt: { type: 'number', description: 'Stored absolute deadline (ms since epoch); after this instant the scanner marks the worker timeout. Absent on a timeout-disabled worker.' },
                timeoutDisabled: { type: 'boolean', description: 'True when the worker has no stored deadlineAt: timeout scanning is disabled for it (no automatic timeout mark); it is still shown as running and never stopped.' },
                settledAt: { type: 'number', description: 'Settlement time (ms since epoch); absent while running.' },
                budget: {
                  type: 'object',
                  description: 'Per-worker soft token budget (in-process record only; absent when no record exists).',
                  additionalProperties: false,
                  properties: {
                    text: { type: 'string', description: 'One-line budget summary: total, limit, remaining/over, and status.' },
                    tokensUsed: { type: 'integer', description: 'Total tokens used (input + cacheRead + cacheWrite + output).' },
                    tokenLimit: { type: 'integer', description: 'Explicit token_limit (0 when unset).' },
                    tokensRemaining: { type: 'integer', description: 'Remaining tokens, floored at 0.' },
                    status: { type: 'string', enum: ['under-limit', 'near-limit', 'over-limit'], description: 'Soft status; never an automatic stop.' },
                    usageMissing: { type: 'integer', description: 'Model calls that carried no usable usage.' },
                  },
                  required: ['text', 'tokensUsed', 'tokenLimit', 'tokensRemaining', 'status', 'usageMissing'],
                },
              },
              required: ['childSessionId', 'status'],
            },
          },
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
    requirement: {
      type: 'object',
      description: 'Present on blackpig_requirement receipts: the created/updated requirement `r<n>` (progress computed live).',
      additionalProperties: false,
      properties: {
        id: { type: 'string' },
        text: { type: 'string' },
        status: { type: 'string', enum: [...REQUIREMENT_STATUSES] },
        progress: { type: 'string', description: '`<terminal>/<total>` child tasks of this requirement (terminal = answered + dropped).' },
        note: { type: 'string' },
        lastActivityAt: { type: 'number', description: 'Last activity time (ms since epoch) for panel ordering.' },
      },
      required: ['id', 'text', 'status', 'progress'],
    },
    requirements: {
      type: 'array',
      description: 'Present on blackpig_requirement receipts: every requirement of the session after this call, in insertion order.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          text: { type: 'string' },
          status: { type: 'string', enum: [...REQUIREMENT_STATUSES] },
          progress: { type: 'string' },
          note: { type: 'string' },
          lastActivityAt: { type: 'number', description: 'Last activity time (ms since epoch) for panel ordering.' },
        },
        required: ['id', 'text', 'status', 'progress'],
      },
    },
    childSessionId: { type: 'string', description: 'Durable child session id, present only on a successful dispatch.' },
    template: { type: 'string', description: 'Present on blackpig_start_task validation failures: a minimal call JSON to copy and fill in.' },
    stop: { type: 'boolean', description: 'True when the caller must not retry this call.' },
    nextAction: { type: 'string', description: 'What to do instead, when a refusal is recoverable.' },
    degraded: {
      type: 'array',
      items: { type: 'string' },
      description: 'Present ONLY when something degraded; absence means nothing degraded.',
    },
    evidence: {
      type: 'object',
      description: 'Provenance of the delegation claim; `level: mount-only` means the child was started but the runtime mount was not independently observed.',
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
 * 带 worker 的行，报告状态取自**该问题下这个 worker 自己的 `status`**（`reported` ⇒ `reported`，
 * 其余 ⇒ `no report yet`）；不再读 missions 台账的 `reportAt`——同一 childSessionId 会被复用，
 * 按 childId 读 `reportAt` 会把前一个问题的报告错挂到后一个问题。
 * 台账这里仍用来判断该 childId 是否还在（条目已被 CLOSE 删掉或台账读不到时只印
 * `worker <id8>`，**不印任何报告字样**）和提供该 child 的用量行。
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
      // 一条问题可以有多个 worker（`workers` 是数组）；旧形状的 `worker` 字符串只做兼容读取。
      const workers = Array.isArray(item?.workers) ? item.workers : []
      if (workers.length === 0) return line
      return workers.map((worker) => {
        const workerId = typeof worker?.childSessionId === 'string' ? worker.childSessionId : ''
        if (workerId === '') return line
        const id8 = workerId.slice(0, 8)
        const workerStatus = typeof worker?.status === 'string' ? worker.status : QUESTION_WORKER_RUNNING
        const budgetLine = budgetDisplayLineFor(workerId)
        const formatLine = reportFormatOf(workerId, roundIdOfChild(workerId))
        // 条目结案（CLOSE）会把它从台账里删掉，此后 worker 只剩一个历史 id；
        // 此时再印「报告未到」是误导（那件事已经结束了，不是还没来）。
        // 只有「台账可读且该 childId 仍在」才显示报告状态；读不到同样按「不知道」处理，宁可不印。
        if (!workerState.readable || !workerState.byChild.has(workerId)) {
          return [
            `${line} worker ${id8} [${workerStatus}]`,
            ...(budgetLine === '' ? [] : ['  ' + budgetLine]),
            ...(formatLine === '' ? [] : ['  ' + formatLine]),
          ].join('\n')
        }
        const entry = workerState.byChild.get(workerId)
        // 2026-12-16：报告是否到达只看该问题下这个 worker 自己的结算状态，不再按 childId
        // 读 missions.reportAt（复用同一 worker 时那可能是上一个问题的旧报告）。
        const reported = workerStatus === QUESTION_WORKER_REPORTED
        // 本次派活的时间线用该 worker 自己的 startedAt/settledAt；台账的 reportAt 可能属于
        // 上一次复用，绝不能拿来算 took（也不跨问题借 reportAt）。
        const metricEntry = { ...entry, childId: workerId }
        if (Number.isFinite(worker?.startedAt)) metricEntry.dispatchedAt = worker.startedAt
        if (reported && Number.isFinite(worker?.settledAt)) metricEntry.reportAt = worker.settledAt
        else delete metricEntry.reportAt
        // 2026-12-11（C3）：用量行跟在条目下面 —— 数字与括号注解必须同一行，取不到就整行不出现。
        const metricLines = missionMetricsLines(metricEntry, null, Date.now())
        return [
          `${line} worker ${id8} [${workerStatus}] ${reported ? 'reported' : 'no report yet'}`,
          ...metricLines.map((m) => '  ' + m),
          ...(budgetLine === '' ? [] : ['  ' + budgetLine]),
          ...(formatLine === '' ? [] : ['  ' + formatLine]),
        ].join('\n')
      }).join('\n')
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

/** 回合计数表最多记多少个会话（超出淘汰最早记的，防止进程内无限增长）。 */
const MAX_TURN_SESSIONS = 256

/** 会话桶（问题清单）最多记多少个会话。超出时先淘汰没有 running worker 的旧桶。 */
const MAX_TASK_SESSIONS = 256

/** 这个桶里是否还有 running worker（有则尽量不淘汰）。 */
function bucketHasRunningWorker(bucket) {
  try {
    if (bucket === null || typeof bucket !== 'object' || !Array.isArray(bucket.items)) return false
    return bucket.items.some((item) =>
      Array.isArray(item?.workers) &&
      item.workers.some((worker) => worker?.status === QUESTION_WORKER_RUNNING))
  } catch {
    return false
  }
}

/**
 * 会话桶超过上限时淘汰旧桶（当前会话绝不删）。
 *
 * 两轮：① 先淘汰**没有 running worker**的最旧桶（插入顺序最前 = 最早见到）；
 * ② 仍超限（旧桶全在跑）才退到淘汰最旧的其余桶；当前会话始终保留。
 * 这样有活动 worker 的桶不会被一个新会话随手踢掉，同时 size 仍有界。
 */
function evictTaskSessions(keepSessionId) {
  const sessions = taskListState().sessions
  if (sessions.size <= MAX_TASK_SESSIONS) return
  const candidates = []
  for (const [sessionId, bucket] of sessions) {
    if (sessionId === keepSessionId) continue
    candidates.push([sessionId, bucket])
  }
  for (const [sessionId, bucket] of candidates) {
    if (sessions.size <= MAX_TASK_SESSIONS) return
    if (!bucketHasRunningWorker(bucket)) sessions.delete(sessionId)
  }
  for (const [sessionId] of candidates) {
    if (sessions.size <= MAX_TASK_SESSIONS) return
    sessions.delete(sessionId)
  }
}

/**
 * 从插件上下文取宿主 `agents` 服务（只读；与 roster 的 `liveAgentOf` 同一服务）。
 * 失败安全：任何读取抛错都返回 `undefined`，调用方按「live 不可得」保守处理。
 *
 * @param ctx - 插件上下文。
 * @returns `{ get(id) }` 或 `undefined`。
 */
export function agentsServiceOf(ctx) {
  try {
    const service = ctx?.reflect?.get?.('agents', false)
    if (service !== undefined && service !== null) return service
  } catch {
    // reflect 不可用 / 读抛错 ⇒ 试 ctx.get。
  }
  try {
    const service = typeof ctx?.get === 'function' ? ctx.get('agents') : undefined
    if (service !== undefined && service !== null) return service
  } catch {
    // 不可用 ⇒ undefined。
  }
  return undefined
}

/**
 * 查一个 worker 在宿主里的实时状态（与 roster `workerStateOf` / `blackpig_query` 同一来源：
 * `agent.status` 优先，落到 `agent.fiber.state`；`activity` 语义同 roster 的 running/inactive）。
 *
 * @param agentsService - 宿主 `agents` 服务（`{ get(id) }`）。
 * @param childSessionId - worker 的 childSessionId。
 * @returns `{ status: 'running' | 'idle' | 'unknown', present: boolean, reason: string }`
 *   `present === false && reason === 'absent'` 表示服务可用但查不到该 agent（重启后已不在）；
 *   `agents-unavailable` / `lookup-threw` / `state-unavailable` 一律保守按 unknown。
 */
export function liveWorkerStateOf(agentsService, childSessionId) {
  const get = agentsService !== null && typeof agentsService === 'object' && typeof agentsService.get === 'function'
    ? agentsService.get.bind(agentsService)
    : null
  if (get === null) return { status: 'unknown', present: false, reason: 'agents-unavailable' }
  const childId = typeof childSessionId === 'string' ? childSessionId.trim() : ''
  if (childId === '') return { status: 'unknown', present: false, reason: 'no-child' }
  let live
  try {
    live = get(childId)
  } catch {
    return { status: 'unknown', present: false, reason: 'lookup-threw' }
  }
  if (live === undefined || live === null) return { status: 'unknown', present: false, reason: 'absent' }
  let state = ''
  try {
    const status = live.status
    if (status === 'idle' || status === 'running') state = status
  } catch {
    state = ''
  }
  if (state === '') {
    try {
      const activity = live?.activity
      if (activity === 'running') state = 'running'
      else if (activity === 'inactive') state = 'idle'
    } catch {
      state = ''
    }
  }
  if (state === '') {
    try {
      const fiberState = live?.fiber?.state
      const text = typeof fiberState === 'string' ? fiberState : String(fiberState ?? '')
      // cordis 的 FiberState 是数字枚举；只有明确的 active 语义才认 running。
      if (text === '1' || /active|running/i.test(text)) state = 'running'
      else if (text === '0' || /pending|idle/i.test(text)) state = 'idle'
    } catch {
      state = ''
    }
  }
  if (state === '') return { status: 'unknown', present: true, reason: 'state-unavailable' }
  return { status: state, present: true, reason: 'ok' }
}

/** live 查询是否明确说明 worker 已不在运行（idle 或宿主查无此 agent）。 */
function liveWorkerIsGone(state) {
  return state?.status === 'idle' || state?.reason === 'absent'
}

/** 往条目 note 追加一行稳定提示（同文去重；空 note 直接写）。 */
function appendItemNote(item, note) {
  if (item === null || typeof item !== 'object' || note === '') return
  const existing = typeof item.note === 'string' ? item.note.trim() : ''
  if (existing.includes(note)) return
  item.note = existing === '' ? note : `${existing}; ${note}`
}

/**
 * 对内存清单里 `status === 'running'` 的 worker 查宿主 live 状态，把「已非 running 且没有
 * report」的条目自动降级为 `failed`（`settledReason: 'stale-running'`，条目 note 带
 * `[STALE-RUNNING]`），不必人工 dropped/answered。与 `blackpig_query` 同一个 `agents` 数据源。
 *
 * 保守规则：`agents` 服务不可得 / `get()` 抛错 / live 状态读不出 ⇒ **一律不动**（仍 running，
 * answered 闸门继续拦住，绝不误放行）。
 *
 * @param sessionId - 协调者会话 id。
 * @param options - `{ agents?, now?, turn?, warn? }`。
 * @returns `{ ok, changed, checked, downgraded?, reason? }`。
 */
export function reconcileLiveWorkers(sessionId, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return { ok: false, changed: 0, checked: 0, reason: 'no-session' }
  }
  const bucket = taskListOf(sessionId)
  if (bucket === undefined) return { ok: false, changed: 0, checked: 0, reason: 'no-list' }
  const agents = options?.agents
  if (agents === undefined || agents === null || typeof agents.get !== 'function') {
    return { ok: true, changed: 0, checked: 0, reason: 'agents-unavailable' }
  }
  const now = typeof options?.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const downgraded = []
  let checked = 0
  for (const item of bucket.items) {
    if (item === null || typeof item !== 'object') continue
    const workers = ensureWorkersOf(item, now)
    for (const worker of workers) {
      if (worker?.status !== QUESTION_WORKER_RUNNING) continue
      const childId = typeof worker.childSessionId === 'string' ? worker.childSessionId.trim() : ''
      if (childId === '') continue
      checked += 1
      const state = liveWorkerStateOf(agents, childId)
      if (!liveWorkerIsGone(state)) continue
      worker.status = QUESTION_WORKER_FAILED
      worker.settledAt = now
      worker.settledReason = 'stale-running'
      item.updatedAt = now
      const id8 = childId.slice(0, 8)
      appendItemNote(item, state.status === 'idle'
        ? `${STALE_RUNNING_MARKER} worker ${id8} is idle with no report; marked failed (crashed/no report).`
        : `${STALE_RUNNING_MARKER} worker ${id8} is no longer live with no report; marked failed (crashed/no report).`)
      downgraded.push({ itemId: String(item.id), childSessionId: childId })
      try {
        settleMissionWorker({
          callerSessionId: sessionId,
          childId,
          state: QUESTION_WORKER_FAILED,
          at: now,
          ...typeof options?.warn === 'function' ? { warn: options.warn } : {},
        })
      } catch {
        // 台账是旁路：写失败不改内存降级结论。
      }
    }
  }
  if (downgraded.length > 0) {
    try {
      setPendingReminder(sessionId, pendingReminderText(sessionId, now, options?.turn), now)
    } catch {
      // 提醒只是辅助信息。
    }
    if (typeof options?.warn === 'function') {
      try {
        options.warn(
          `marked ${downgraded.length} stale running worker(s) failed (no live agent and no report): ` +
            downgraded.map((entry) => `${entry.itemId}:${entry.childSessionId.slice(0, 8)}`).join(', '),
        )
      } catch {
        // 日志失败不影响降级。
      }
    }
  }
  return { ok: true, changed: downgraded.length, checked, downgraded }
}

/**
 * 重启后的**最小**清单恢复：只从本会话已有的派活台账（`~/.dsh/blackpig-missions/`，
 * 磁盘上那份、不新建任何文件）重建「还在飞的 worker」这一条联系，别的什么都不持久化。
 *
 * 为什么不是把整张清单落盘：清单是本回合的产物（模块头：不进磁盘、不跨进程；闸门
 * `taskListUpdatedThisTurn` 也按「本回合整理过没有」判）。`answered`/`dropped`、
 * `note`、`request`、`firstSeenTurn` 这些字段没有耐久来源，重建不出来，
 * 也不该猜。唯一会静默丢掉的危险事实是「这个问题名下还有一个没回来的 worker」——
 * 它决定 `answered` 硬闸（未齐不许标完成），而那份事实在台账里有。
 *
 * 恢复判据（全部满足才建条，宁可不恢复也不复活死账）：
 *   · 本会话**还没有**内存桶（已有桶绝不覆盖：恢复只发生一次，之后完全按内存态走）；
 *   · 台账可读（`readable === true`；读不到 / 不存在 ⇒ 什么都不做，保持 `no-list`）；
 *   · 台账条目有非空 `childId` 与正 `dispatchedAt`，且仍是未结算的活动记录：`state`
 *     缺省 / `open` / `running`，没有 `reportAt`，也没有 `settledAt`；`reported` /
 *     `failed` / `timeout` / `empty-report` / `closed` / `dropped` 等终态一律不恢复；
 *   · 台账条目自带已存的 `deadlineAt`（有限正数）时，它必须还没到（已过期的不复活成
 *     `running`：那就是超时降级，不是恢复）；**缺失 / 非法的 `deadlineAt` 不补默认 10 分钟**，
 *     该 worker 以显式 `timeoutDisabled: true`（`timeout-disabled`）恢复：扫描不自动标
 *     timeout，但 running 提醒与 `answered` 闸门仍看得见它。
 *
 * 重建出的条目：`{ id: <task slug>, text: <brief 摘录或 slug>, status: 'checking', task,
 * updatedAt: dispatchedAt, workers: [{ childSessionId, status: 'running', startedAt, deadlineAt? | timeoutDisabled: true }] }`。
 * **刻意不带 `roundId`**：旧宿主的 runId 属于上一次驻留，重启后宿主会发新的 runId；带上旧
 * 轮次会让带 `roundId` 的 `settleQuestionWorker` 把这条真人报告当成旧轮迟到而拒掉。
 * 条目状态取 `checking`（派活成功时本来就是自动 checking；台账记不了后来的人工状态）。
 *
 * 有界：只处理这一个会话的一份台账文件，最多保留最新的 {@link TASK_LIST_MAX_ITEMS} 条。
 * 只读、不写盘、不改回合号（`turn: 0` ⇒ 闸门仍要求本回合自己调一次清单工具）。
 *
 * @param sessionId - 协调者会话 id。
 * 恢复时的 live 核对（2026-12-31）：传入 `options.agents`（宿主 `agents` 服务，与
 * `blackpig_query` 同源）时逐条查 worker；live 明确 idle 或宿主查无此 agent（重启后
 * 已不在）⇒ worker 直接恢复成 `failed`（`settledReason: 'stale-running'`）并带
 * `[STALE-RUNNING]` 备注（crashed/no report），不再以 `running` 恢复、不产生
 * `[PENDING]` running、不阻断 `answered`；live 为 running 或无法取得状态 / 查错 / 未传
 * `agents` ⇒ 保持 `running`（保守，绝不误放行 answered）。
 *
 * @param [options] - `{ now?, warn?, agents? }`。
 * @returns 新建的桶；没有可恢复项（或已有桶 / 台账不可读）时返回 `undefined`。
 */
export function recoverTaskListFromLedger(sessionId, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  if (taskListOf(sessionId) !== undefined) return undefined
  const now = typeof options?.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  let ledger
  try {
    ledger = readMissions(sessionId)
  } catch {
    return undefined
  }
  if (ledger?.readable !== true || !Array.isArray(ledger.items)) return undefined
  const rows = []
  let timeoutDisabledCount = 0
  let staleCount = 0
  const liveAgents = options?.agents
  const canCheckLive = liveAgents !== undefined && liveAgents !== null && typeof liveAgents.get === 'function'
  const recoverableStates = new Set(['open', 'running'])
  for (const row of ledger.items) {
    if (row === null || typeof row !== 'object') continue
    const slug = typeof row.task === 'string' ? row.task.trim() : ''
    const childId = typeof row.childId === 'string' ? row.childId.trim() : ''
    if (slug === '' || childId === '') continue
    const state = typeof row.state === 'string' && row.state.trim() !== '' ? row.state.trim().toLowerCase() : 'open'
    if (!recoverableStates.has(state)) continue
    if (Number.isFinite(row.reportAt) && row.reportAt > 0) continue
    if (Number.isFinite(row.settledAt) && row.settledAt > 0) continue
    const dispatchedAt = Number.isFinite(row.dispatchedAt) && row.dispatchedAt > 0 ? row.dispatchedAt : 0
    if (dispatchedAt <= 0) continue
    // 只认已存的绝对截止时刻；没有就不猜、不补默认 10 分钟（缺失 ⇒ 显式 timeout-disabled）。
    // 记录里存过 timeoutDisabled:true 且没有可用 deadlineAt 时同样落成 timeout-disabled；
    // 两者同时出现时以有效 deadlineAt 为准（与 ensureWorkersOf 的清标记口径一致）。
    const deadlineAt = typeof row.deadlineAt === 'number' && Number.isFinite(row.deadlineAt) && row.deadlineAt > 0 ? row.deadlineAt : undefined
    if (deadlineAt !== undefined && now > deadlineAt) continue
    if (deadlineAt === undefined) timeoutDisabledCount += 1
    rows.push({
      slug,
      childId,
      dispatchedAt,
      deadlineAt,
      brief: typeof row.brief === 'string' ? row.brief.trim() : '',
      // q55：恢复需求归属；旧台账无 parent 时为空，保持无 parent（容忍）。
      parent: typeof row.parent === 'string' ? row.parent.trim() : '',
    })
  }
  if (rows.length === 0) return undefined
  const kept = rows.length > TASK_LIST_MAX_ITEMS ? rows.slice(rows.length - TASK_LIST_MAX_ITEMS) : rows
  const seenSlugs = new Set()
  const items = []
  for (const row of kept) {
    if (seenSlugs.has(row.slug)) continue
    seenSlugs.add(row.slug)
    let workerStatus = QUESTION_WORKER_RUNNING
    let staleNote = ''
    if (canCheckLive) {
      const state = liveWorkerStateOf(liveAgents, row.childId)
      if (liveWorkerIsGone(state)) {
        workerStatus = QUESTION_WORKER_FAILED
        staleCount += 1
        const id8 = row.childId.slice(0, 8)
        staleNote = state.status === 'idle'
          ? `${STALE_RUNNING_MARKER} recovered worker ${id8} is idle after restart; marked failed (crashed/no report).`
          : `${STALE_RUNNING_MARKER} recovered worker ${id8} is no longer live after restart; marked failed (crashed/no report).`
      }
    }
    items.push({
      id: row.slug,
      text: row.brief === '' ? row.slug : row.brief,
      status: 'checking',
      task: row.slug,
      ...row.parent === '' ? {} : { parent: row.parent },
      updatedAt: row.dispatchedAt,
      ...staleNote === '' ? {} : { note: staleNote },
      workers: [{
        childSessionId: row.childId,
        status: workerStatus,
        startedAt: row.dispatchedAt,
        ...workerStatus === QUESTION_WORKER_RUNNING
          ? (row.deadlineAt === undefined ? { timeoutDisabled: true } : { deadlineAt: row.deadlineAt })
          : {
            settledAt: now,
            settledReason: 'stale-running',
            ...row.deadlineAt === undefined ? {} : { deadlineAt: row.deadlineAt },
          },
      }],
    })
  }
  const bucket = { items, turn: 0 }
  try {
    taskListState().sessions.set(sessionId, bucket)
    evictTaskSessions(sessionId)
  } catch {
    return undefined
  }
  armQuestionTimeoutSweep()
  if (typeof options?.warn === 'function') {
    try {
      options.warn(
        `recovered ${items.length} in-flight item(s) from the dispatch ledger after a restart: ` +
          items.map((item) => String(item.id)).join(', ') +
          (timeoutDisabledCount > 0
            ? ` (${timeoutDisabledCount} without a stored deadlineAt: timeout-disabled; no default deadline invented)`
            : '') +
          (staleCount > 0
            ? ` (${staleCount} no longer live: kept as failed, crashed/no report)`
            : ''),
      )
    } catch {
      // 日志失败不影响恢复本身。
    }
  }
  return bucket
}

/**
 * 记一个会话「见过的最大回合号」。
 *
 * 唯一入口是 `session/event` 的 `turn/start`（也在两个工具写入时顺手记一次）：
 * 回合号来自宿主事件 `data.turn`，与 `blackpig-coverage-gate.mjs` 读 `tool/call`
 * 的 `data.turn` 同一个来源。**只增不减**：乱序 / 重放事件不会把计数打回去。
 *
 * @param sessionId - 会话 id。
 * @param turn - 回合号（非有限数直接忽略）。
 */
export function noteSessionTurn(sessionId, turn) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  if (typeof turn !== 'number' || !Number.isFinite(turn)) return
  const state = taskListState()
  if (!(state.turns instanceof Map)) state.turns = new Map()
  const current = state.turns.get(sessionId)
  if (typeof current === 'number' && current >= turn) return
  state.turns.set(sessionId, turn)
  if (state.turns.size > MAX_TURN_SESSIONS) state.turns.delete(state.turns.keys().next().value)
}

/**
 * 读一个会话见过的最大回合号（没见过返回 undefined，**不伪造 0**）。
 *
 * @param sessionId - 会话 id。
 * @returns 回合号或 undefined。
 */
export function turnOfSession(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  const state = taskListState()
  if (!(state.turns instanceof Map)) return undefined
  const turn = state.turns.get(sessionId)
  return typeof turn === 'number' && Number.isFinite(turn) ? turn : undefined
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
    evictTaskSessions(sessionId)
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
 * 把毫秒时长写成便于扫读的短文本：`45s` / `1m40s` / `6m12s` / `1h2m`。
 *
 * 用于回执里的「已跑多久」与提醒里的 running 明细：**必须带时长**，否则协调者
 * 只能看到「还在跑」却无法判断是刚派出还是卡了十分钟。
 *
 * @param ms - 毫秒（可为负 / 非数，按 0 处理）。
 * @returns 短文本。
 */
export function formatWorkerElapsed(ms) {
  const total = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes < 60) return seconds === 0 ? `${minutes}m` : `${minutes}m${seconds}s`
  const hours = Math.floor(minutes / 60)
  const restMinutes = minutes % 60
  return restMinutes === 0 ? `${hours}h` : `${hours}h${restMinutes}m`
}

/**
 * 超时条目的时长口径：按分钟（`12m`），不足一分钟才给秒（`45s`）。
 * 与 {@link formatWorkerElapsed} 分开是因为需求里的提醒原文形如
 * `1 timeout (12m)` —— 分钟粒度足够，且比 `12m3s` 短。
 *
 * @param ms - 毫秒。
 * @returns 短文本。
 */
export function formatTimeoutElapsed(ms) {
  const total = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0
  if (total < 60) return `${total}s`
  return `${Math.floor(total / 60)}m`
}

/**
 * 取（或建）条目的 worker 数组；顺手迁移旧的单值 `worker` 字段。
 *
 * 旧形状 `worker: <childSessionId>`（`checking` 时代留下的）迁移成一条
 * `running`：它当前确实被当成「在做」的东西，`startedAt` 取条目最后更新时间
 * 或当下（旧数据没有派活时刻）。旧数据从没存过 `deadlineAt`，**不猜、不补默认 10 分钟**：
 * 该 worker 显式标 `timeoutDisabled: true`（`timeout-disabled`），扫描跳过，
 * 只保留 running 闸与提醒。
 *
 * @param item - 清单条目。
 * @param now - 当前时刻（ms）。
 * @returns worker 数组（与 `item.workers` 同一引用）。
 */
function ensureWorkersOf(item, now) {
  if (!Array.isArray(item.workers)) item.workers = []
  if (typeof item.worker === 'string' && item.worker !== '') {
    const childSessionId = item.worker
    if (!item.workers.some((entry) => entry?.childSessionId === childSessionId)) {
      const startedAt = Number.isFinite(item.updatedAt) && item.updatedAt > 0 ? item.updatedAt : now
      item.workers.push({
        childSessionId,
        status: QUESTION_WORKER_RUNNING,
        startedAt,
        timeoutDisabled: true,
      })
    }
    delete item.worker
  }
  // 旧内存态 / 外部写入的 worker 若没有可用 deadlineAt，也显式标 timeout-disabled；
  // 有已存 deadlineAt 的 worker 清掉旧标记（显式截止时刻优先）。
  for (const worker of item.workers) {
    if (worker === null || typeof worker !== 'object') continue
    if (storedDeadlineAtOf(worker) === undefined) worker.timeoutDisabled = true
    else if (worker.timeoutDisabled === true) delete worker.timeoutDisabled
  }
  return item.workers
}

/**
 * 取一个问题的条目（不建任何状态）。
 *
 * @param sessionId - 会话 id。
 * @param questionId - 清单条目 id（如 `q3`）。
 * @returns 条目或 undefined。
 */
export function questionItemOf(sessionId, questionId) {
  if (typeof questionId !== 'string' || questionId === '') return undefined
  const bucket = taskListOf(sessionId)
  if (bucket === undefined) return undefined
  return bucket.items.find((item) => item?.id === questionId)
}

/**
 * 当前清单里所有条目 id（拒绝回执用；读不到返回空数组）。
 *
 * @param sessionId - 会话 id。
 * @returns id 数组。
 */
export function questionIdsOf(sessionId) {
  const bucket = taskListOf(sessionId)
  if (bucket === undefined) return []
  return bucket.items.map((item) => String(item?.id ?? '')).filter((id) => id !== '')
}

/**
 * 取一个会话里「最值得被继承」的问题 id（worker 派孙代理、自己又没有清单时用）。
 *
 * 判据：
 *   · 条目**带 workers**（没派过活的问题不是「当前所在的问题」，继承它没有意义）；
 *   · 排除 `dropped` / `answered`（已结案的问题不该再接新 worker）；
 *   · 优先还有 `running` worker 的条目（说明这件事正在做）；
 *   · 同组里取 `updatedAt` 最新的那一条（"最近"）。
 *
 * 返回 `undefined` 表示没有可继承项 —— 调用方必须**允许派活、只是不登记**，
 * 绝不能因为找不到父问题而拒绝（那是把生产者挡在门外）。
 *
 * @param sessionId - 父会话 id（沿 parentSessionId 找到的某一层）。
 * @returns 问题 id 或 undefined。
 */
export function inheritableQuestionOf(sessionId) {
  const bucket = taskListOf(sessionId)
  if (bucket === undefined) return undefined
  const candidates = bucket.items.filter((item) => {
    if (item === null || typeof item !== 'object') return false
    if (item.status === 'dropped' || item.status === 'answered') return false
    return Array.isArray(item.workers) && item.workers.length > 0
  })
  if (candidates.length === 0) return undefined
  const running = candidates.filter((item) => item.workers.some((worker) => worker?.status === QUESTION_WORKER_RUNNING))
  const pool = running.length > 0 ? running : candidates
  let best = pool[0]
  for (const item of pool) {
    const at = typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : 0
    const bestAt = typeof best.updatedAt === 'number' && Number.isFinite(best.updatedAt) ? best.updatedAt : 0
    if (at > bestAt) best = item
  }
  return String(best.id)
}

/**
 * 规范化 `deadlineMs`：必须是显式正数（无默认，不回退 10 分钟），低于 60 秒按 60 秒。
 *
 * @param raw - 调用方传入的 `deadlineMs`。
 * @returns 生效的毫秒数；缺失 / 非正 / 非有限数返回 `null`（调用方显式拒绝或保留原值）。
 */
export function resolveQuestionDeadlineMs(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null
  return Math.max(QUESTION_WORKER_MIN_DEADLINE_MS, Math.trunc(raw))
}

/**
 * worker 上已存的绝对截止时刻（有限正数）；缺失 / 非法一律 `undefined`，绝不补默认。
 *
 * @param worker - 清单条目下的 worker 记录。
 * @returns 毫秒时间戳或 `undefined`。
 */
function storedDeadlineAtOf(worker) {
  const at = worker?.deadlineAt
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : undefined
}

/**
 * worker 是否处于显式 `timeout-disabled`：超时扫描不碰它，只保留 running 提醒与闸门。
 * 旧内存态里没有 `timeoutDisabled` 标记、也没有可用 `deadlineAt` 的 worker 同样按此处理。
 *
 * @param worker - 清单条目下的 worker 记录。
 * @returns 是否禁用自动超时标记。
 */
export function isQuestionWorkerTimeoutDisabled(worker) {
  if (worker === null || typeof worker !== 'object') return false
  return worker.timeoutDisabled === true || storedDeadlineAtOf(worker) === undefined
}

/**
 * 派活成功后把 childSessionId 登记到问题条目下（**数组**，一条问题可挂多个 worker）。
 *
 * 同一条 childSessionId 再次登记（reuseId 冷恢复）不会新增第二条：把它的
 * `startedAt` 刷新为本次，状态回到 `running`，旧的结算时间清掉。截止时刻只在本次
 * 显式给出时才刷新（`deadlineAt` 绝对时刻，或 `deadlineMs` 配合 `now` 换算）；
 * 没有新显式值时保留已存 `deadlineAt` / `timeoutDisabled`，不补默认。
 * 新登记必须带显式截止值：`deadlineAt`（有限正数绝对毫秒）优先，否则
 * `now + resolveQuestionDeadlineMs(deadlineMs)`；两者都没有返回 `deadline-required`。
 *
 * @param sessionId - 协调者会话 id。
 * @param questionId - 清单条目 id。
 * @param childSessionId - 宿主返回的子会话 id。
 * @param options - `{ deadlineMs?, deadlineAt?, now?, roundId? }`。
 * @returns `{ ok: true, questionId, item, workers, running, line }` 或 `{ ok: false, reason, message }`。
 */
export function registerQuestionWorker(sessionId, questionId, childSessionId, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return { ok: false, reason: 'no-session', message: 'the calling session id is unknown, so the worker cannot be registered against a task.' }
  }
  const childId = typeof childSessionId === 'string' ? childSessionId.trim() : ''
  if (childId === '') {
    return { ok: false, reason: 'no-child', message: 'the dispatch returned no childSessionId, so nothing can be registered.' }
  }
  const item = questionItemOf(sessionId, questionId)
  if (item === undefined) {
    return {
      ok: false,
      reason: 'question-unknown',
      message: `Unknown task id ${JSON.stringify(questionId)}: it is not in this session's task list.`,
    }
  }
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  // 显式绝对截止时刻（roster 按派发时刻算好后传入）优先；非法值视同未给，不猜。
  const explicitDeadlineAt = storedDeadlineAtOf({ deadlineAt: options.deadlineAt })
  const resolvedDeadlineMs = resolveQuestionDeadlineMs(options.deadlineMs)
  const requestedDeadlineAt = explicitDeadlineAt !== undefined
    ? explicitDeadlineAt
    : (resolvedDeadlineMs === null ? null : now + resolvedDeadlineMs)
  const roundId = typeof options.roundId === 'string' && options.roundId !== '' ? options.roundId : ''
  const existingWorkers = Array.isArray(item.workers) ? item.workers : []
  const hasExisting = existingWorkers.some((worker) => worker?.childSessionId === childId)
  // 新 worker 必须有显式截止值（无默认）；已挂在该问题下的 worker 复用 / 续跑时
  // 没有新显式值就保留旧值，不因缺参拒绝也不补默认。
  if (!hasExisting && requestedDeadlineAt === null) {
    return {
      ok: false,
      reason: 'deadline-required',
      message: 'deadlineMs is required (a positive number of milliseconds) and has no default; nothing was registered.',
    }
  }
  const workers = ensureWorkersOf(item, now)
  let entry = workers.find((worker) => worker?.childSessionId === childId)
  if (entry === undefined) {
    entry = {
      childSessionId: childId, status: QUESTION_WORKER_RUNNING, startedAt: now, deadlineAt: requestedDeadlineAt,
      ...roundId === '' ? {} : { roundId },
    }
    workers.push(entry)
  } else {
    entry.status = QUESTION_WORKER_RUNNING
    entry.startedAt = now
    // 只有本次显式给出的截止值才刷新；没有新值保留已存 deadlineAt / timeoutDisabled。
    if (requestedDeadlineAt !== null) {
      entry.deadlineAt = requestedDeadlineAt
      delete entry.timeoutDisabled
    }
    if (roundId !== '') entry.roundId = roundId
    delete entry.settledAt
    delete entry.settledReason
  }
  // 2026-12-26：worker 的截止字段要随派活台账落盘，重启恢复才读得到。
  // register 先于 roster 的 recordDispatch 执行；这里把刚算出的字段交给它写进同一条台账
  // （显式 deadlineAt 由 roster 同时直接传给 recordDispatch，两处同一数值；这里保留
  // 进程内一次性交接以兼容其它调用方）。没有有效 deadlineAt 的 worker 只留
  // timeoutDisabled:true；台账写失败不影响登记本身。
  rememberMissionWorkerDeadline({
    callerSessionId: sessionId,
    childId,
    deadlineAt: storedDeadlineAtOf(entry),
    ...storedDeadlineAtOf(entry) === undefined ? { timeoutDisabled: true } : {},
  })
  // 1.2.39：register 是同一 worker 的再次开工，不清累计 total（只有 reported / 唤醒成功清账）；
  // consecutive 保持原语义，不在这里清。
  item.updatedAt = now
  const running = workers.filter((worker) => worker?.status === QUESTION_WORKER_RUNNING).length
  // 新 worker 有新 deadline ⇒ 没有定时器就建一个（不依赖看门狗是否装上）。
  armQuestionTimeoutSweep()
  return {
    ok: true,
    questionId: String(item.id),
    item,
    workers,
    running,
    line: `${PENDING_MARKER} ${String(item.id)}: ${running} running - do not answer/conclude before it reports.`,
  }
}

/**
 * 一次真正 accepted 的 `blackpig_send_to_subagent` 投递会把同一个 child 续跑：
 * 把它在**未结（`open` / `checking`）任务**下挂着的 worker 重新登记为 `running`。
 *
 * 这是**新一轮开工**，不是用迟到片段改写上一轮结算。`answered` / `dropped` 是终态，
 * 绝不因一次 send 被复活（send 只跟进 `openTasksOfWorker` 解析出的那一条未结任务；
 * 没有未结任务时发送在进入这里之前就被拒 `task-not-active`）。`options.taskId`
 * 给出时只重开这一条（调用方传自己解析出的唯一未结任务），未给出时遍历全部
 * `open` / `checking` 条目。
 * 与 `registerQuestionWorker` 同口径，刷新 `startedAt`、清 settledAt / settledReason；
 * running 的 worker 也重新计时（新的 accepted 消息是新的工作）。`deadlineMs` 只有显式
 * 传入时才刷新 `deadlineAt = now + deadlineMs`；未传时保留已存 `deadlineAt`（不补默认），
 * 缺失则保持 / 标 `timeoutDisabled: true`（`timeout-disabled`）。
 * 没有挂该 child 的问题时是纯 no-op；只改进程内清单并立即重算待齐提醒。
 *
 * @param sessionId - 协调者会话 id（清单所有者）。
 * @param childSessionId - 刚被 accepted 投递给的 child 会话 id。
 * @param options - `{ now?, deadlineMs?, taskId? }`。
 * @returns `{ ok, matched, questionIds, text, reason? }`；找不到清单 / 未挂任何问题不算错。
 */
export function reactivateQuestionWorkersForChild(sessionId, childSessionId, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return { ok: false, reason: 'no-session', matched: 0, questionIds: [], text: '' }
  }
  const childId = typeof childSessionId === 'string' ? childSessionId.trim() : ''
  if (childId === '') return { ok: false, reason: 'no-child', matched: 0, questionIds: [], text: '' }
  const bucket = taskListOf(sessionId)
  if (bucket === undefined) return { ok: true, matched: 0, questionIds: [], text: '' }
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const deadlineMs = resolveQuestionDeadlineMs(options.deadlineMs)
  const taskId = typeof options.taskId === 'string' ? options.taskId.trim() : ''
  const roundId = typeof options.roundId === 'string' && options.roundId !== ''
    ? options.roundId
    : (roundIdOfChild(childId) ?? '')
  let matched = 0
  const questionIds = []
  for (const item of bucket.items) {
    if (item === null || typeof item !== 'object') continue
    // 只有未结条目可以续派；answered/dropped 是终态，send 绝不复活它们。
    if (item.status !== 'open' && item.status !== 'checking') continue
    if (taskId !== '' && String(item.id) !== taskId) continue
    const workers = ensureWorkersOf(item, now)
    let touched = false
    for (const worker of workers) {
      if (worker?.childSessionId !== childId) continue
      matched += 1
      touched = true
      worker.status = QUESTION_WORKER_RUNNING
      worker.startedAt = now
      if (deadlineMs !== null) {
        worker.deadlineAt = now + deadlineMs
        delete worker.timeoutDisabled
      } else if (storedDeadlineAtOf(worker) === undefined) {
        worker.timeoutDisabled = true
      }
      if (roundId !== '') worker.roundId = roundId
      delete worker.settledAt
      delete worker.settledReason
    }
    if (touched) {
      item.updatedAt = now
      const id = String(item.id)
      if (!questionIds.includes(id)) questionIds.push(id)
    }
  }
  if (matched > 0) {
    // 新派活 / accepted 续跑把 worker 重新变成 running：台账也必须回到未结算的 open，
    // 否则进程在续跑期间重启时，恢复路径会拿上一轮的 failed/timeout 终态拒绝恢复。
    try {
      reactivateMissionRounds({
        callerSessionId: sessionId,
        childId,
        roundId,
        ...typeof options?.warn === 'function' ? { warn: options.warn } : {},
      })
    } catch {
      // 台账侧重开失败不阻断内存里的重登记。
    }
  }
  if (matched === 0) return { ok: true, matched: 0, questionIds: [], text: '' }
  // 1.2.39：accepted 续跑同样不清累计 total；仅 reported / [TIMEOUT-WAKE] 成功清账。
  // accepted 续跑只在有已存或显式 deadline 时才刷新 ⇒ 同样顺手 ensure 定时器
  // （timeout-disabled 没有截止时刻，扫描会跳过，幂等）。
  armQuestionTimeoutSweep()
  let text = ''
  try {
    text = pendingReminderText(sessionId, now)
    setPendingReminder(sessionId, text, now)
  } catch {
    // 提醒只是辅助信息：写不进去不影响这次重登记。
  }
  return { ok: true, matched, questionIds, text }
}

/**
 * 登记失败时的**旁路记账**（M1，2026-12-15）：派活已经成功，只是台账没写进去。
 *
 * 只写 `item.lastDispatch`，**不碰** `workers`：台账坏了不该再造一条可能永远 `running`
 * 的幽灵 worker（那会让 `answered` 被永久硬闸住）。`itemHasWorker()` 认这个字段，
 * 所以 `staleOpenLine()` 与 `answered-without-dispatch` 都不会再把「派了」判成「没派」。
 *
 * 返回 `ok:false` 表示连旁路都没写成（会话 id 缺失 / 条目不存在）——调用方只 warn，
 * 绝不能因为这里失败去阻断已经成功的派活。
 *
 * @param sessionId - 协调者会话 id（清单所有者）。
 * @param questionId - 清单条目 id。
 * @param childSessionId - 宿主返回的子会话 id（派活成功的凭据）。
 * @param options - `{ now?, reason? }`；`reason` 是登记失败的原因码，留档用。
 * @returns `{ ok: true, questionId, item }` 或 `{ ok: false, reason }`。
 */
export function noteDispatchWithoutLedger(sessionId, questionId, childSessionId, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') return { ok: false, reason: 'no-session' }
  const childId = typeof childSessionId === 'string' ? childSessionId.trim() : ''
  if (childId === '') return { ok: false, reason: 'no-child' }
  const item = questionItemOf(sessionId, questionId)
  if (item === undefined) return { ok: false, reason: 'question-unknown' }
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const reason = typeof options.reason === 'string' && options.reason !== '' ? options.reason : ''
  item.lastDispatch = {
    childSessionId: childId,
    at: now,
    registerFailed: true,
    ...reason === '' ? {} : { reason },
  }
  item.updatedAt = now
  return { ok: true, questionId: String(item.id), item }
}

/**
 * 结算一个 worker（看门狗 / 超时扫描调用）。
 *
 * 同一个 childSessionId 可能同时登记在多个问题下（q1/q5 共用、q2/q7 复用），所以这里
 * 遍历所有命中项、逐一结算，不再命中第一个就 break。
 *
 * 状态机：`running` 的首次结算生效；`timeout` 只是「还没回来」的降级标记，之后真实到达的
 * 报告 / 失败 / 空报告可以把 timeout 升级成 reported / failed / empty-report（超时不是终局）。
 * `failed` 之后若真实报告到达，也允许 failed → reported（用户 2026-12-16 裁定：非 completed
 * 的 turn/end 可能只是暂时失败，closing report 才是最终事实）；`reported` 不再被覆盖，
 * `empty-report` 保持终态不做升级（已经结算为「没有报告」，不能靠后来片段把「空」改写成有报告）。
 * 例外是**显式的新一轮**：一次真正 accepted 的 `blackpig_send_to_subagent` 会经
 * {@link reactivateQuestionWorkersForChild} 把该 child 的已结算条目重置为 `running`；
 * 那是新派活，不是迟到片段改写旧结算，之后仍按本状态机从 running 重新结算。
 * 其余已终态不重复结算（幂等，避免 turn/end 与 subagent/end 双入口重复结算同一状态）。
 *
 * @param sessionId - 协调者会话 id。
 * @param childSessionId - 子会话 id。
 * @param status - `reported | failed | empty-report | timeout`。
 * @param options - `{ now? }`。
 * @returns `{ ok: true, questionId, questionIds, item, items, settled, text }` 或
 *   `{ ok: false, reason, questionId?, questionIds?, status? }`。
 *   `questionIds` = 本次被更新状态的全部问题 id；`text` = 重算后的待齐提醒正文（可能为空串）。
 */
export function settleQuestionWorker(sessionId, childSessionId, status, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') return { ok: false, reason: 'no-session' }
  const childId = typeof childSessionId === 'string' ? childSessionId.trim() : ''
  if (childId === '') return { ok: false, reason: 'no-child' }
  const allowed = new Set([QUESTION_WORKER_REPORTED, QUESTION_WORKER_FAILED, QUESTION_WORKER_EMPTY_REPORT, QUESTION_WORKER_TIMEOUT, QUESTION_WORKER_READ_ERROR])
  if (!allowed.has(status)) return { ok: false, reason: 'bad-status' }
  const ledgerRoundFromOptions = typeof options.roundId === 'string' && options.roundId !== '' ? options.roundId : ''
  const markLedger = (round) => {
    try {
      settleMissionWorker({
        callerSessionId: sessionId,
        childId,
        state: status,
        at: typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : undefined,
        roundId: round,
        ...typeof options.warn === 'function' ? { warn: options.warn } : {},
      })
    } catch {
      // 台账是旁路：写失败不能把已经发生的结算改成失败。
    }
  }
  const bucket = taskListOf(sessionId)
  if (bucket === undefined) {
    // 内存里没有桶（重启后清单尚未恢复）也要把结算事实落进台账，避免后续恢复复活它。
    markLedger(ledgerRoundFromOptions)
    return { ok: false, reason: 'no-list' }
  }
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const roundId = typeof options.roundId === 'string' && options.roundId !== '' ? options.roundId : ''
  const matches = []
  for (const item of bucket.items) {
    const workers = ensureWorkersOf(item, now)
    for (const entry of workers) {
      if (entry?.childSessionId !== childId) continue
      // 带宿主 runId 的结算只落在该轮登记出来的 worker 上；旧轮迟到不能把
      // 新一轮（同 childId）的 running 结算掉。没有 roundId 的老条目兼容。
      if (roundId !== '' && typeof entry?.roundId === 'string' && entry.roundId !== '' && entry.roundId !== roundId) continue
      matches.push({ item, entry })
    }
  }
  if (matches.length === 0) {
    markLedger(ledgerRoundFromOptions)
    return { ok: false, reason: 'worker-unknown' }
  }
  const settled = []
  for (const match of matches) {
    const current = match.entry.status
    const canSettle = current === QUESTION_WORKER_RUNNING ||
      (current === QUESTION_WORKER_TIMEOUT && status !== QUESTION_WORKER_TIMEOUT) ||
      (current === QUESTION_WORKER_FAILED && status === QUESTION_WORKER_REPORTED) ||
      (current === QUESTION_WORKER_READ_ERROR && status === QUESTION_WORKER_REPORTED)
    if (!canSettle) continue
    match.entry.status = status
    match.entry.settledAt = now
    match.item.updatedAt = now
    settled.push(match)
  }
  if (settled.length === 0) {
    return {
      ok: false,
      reason: 'already-settled',
      questionId: String(matches[0].item.id),
      questionIds: [...new Set(matches.map((match) => String(match.item.id)))],
      status: matches[0].entry.status,
    }
  }
  if (status === QUESTION_WORKER_REPORTED) {
    clearTimeoutTotal(sessionId, childId)
    clearTimeoutConsecutive(sessionId, childId)
  } else if (status !== QUESTION_WORKER_TIMEOUT) {
    clearTimeoutConsecutive(sessionId, childId)
  }
  const ledgerRound = ledgerRoundFromOptions ||
    (typeof settled[0].entry.roundId === 'string' && settled[0].entry.roundId !== '' ? settled[0].entry.roundId : '')
  markLedger(ledgerRound)
  const questionIds = [...new Set(settled.map((match) => String(match.item.id)))]
  try {
    recordCapabilityOutcome({
      childId,
      status,
      roundId: ledgerRound,
      taskId: questionIds[0],
      at: now,
      ...(typeof options.warn === 'function' ? { warn: options.warn } : {}),
    })
  } catch { /* 旁路失败不影响结算 */ }
  return {
    ok: true,
    questionId: questionIds[0],
    questionIds,
    item: settled[0].item,
    items: settled.map((match) => match.item),
    settled: settled.length,
    text: pendingReminderText(sessionId, now),
  }
}

/**
 * 条目上是否**曾经**有过 worker（历史上派过就算，结算/超时不算「没派」）。
 *
 * 判据（任一为真）：`workers` 数组非空、旧的单值 `worker` 非空、旧的 `childSessionId` 非空、
 * `lastDispatch.childSessionId` 非空（登记失败的旁路留痕）。
 * 只看「现在是否 running」是不够的 —— 派过一轮又失败的问题仍然不是「没派活」。
 *
 * @param item - 清单条目。
 * @returns 是否派过 worker。
 */
export function itemHasWorker(item) {
  if (item === null || typeof item !== 'object') return false
  if (Array.isArray(item.workers) && item.workers.length > 0) return true
  if (typeof item.worker === 'string' && item.worker !== '') return true
  if (typeof item.childSessionId === 'string' && item.childSessionId !== '') return true
  // M1（2026-12-15）：派活成功但登记失败时，roster 走旁路把 childSessionId 写进
  // `lastDispatch` —— 那也是一次**真的**派活，不能因为台账写失败就判「没派过」。
  const last = item.lastDispatch
  if (last !== null && typeof last === 'object' &&
    typeof last.childSessionId === 'string' && last.childSessionId !== '') return true
  return false
}

/**
 * 条目上是否**还有** worker 在跑（M3 用；旧单值 `worker` 也当 running）。
 *
 * @param item - 清单条目。
 * @returns 是否仍有 running worker。
 */
function workerRunningOn(item) {
  if (item === null || typeof item !== 'object') return false
  if (typeof item.worker === 'string' && item.worker !== '') return true
  return Array.isArray(item.workers) && item.workers.some((worker) => worker?.status === QUESTION_WORKER_RUNNING)
}

/**
 * 一条「`open` 条目超时未派活」提醒行；不该提醒时返回 ''。
 *
 * 判据：`status === 'open'` 且从未派过 worker，且从首次出现到现在的回合数
 * `turns - firstSeenTurn >= OPEN_STALE_TURNS`。条目首次被看到时记 `firstSeenTurn`
 * （创建时由 `applyNewItems` 写；老状态缺字段时在这里补记、当轮不提醒）。
 *
 * M3（2026-12-15）：调用方传 `{ busy: true }`（本会话还有 worker 在跑）时一律不提醒 ——
 * 大脑正忙，`open` 条目排队等前置是正常调度，不是遗忘。
 *
 * M2（2026-12-15）：回合数每轮都变，把它写进正文会让 ctx-reminder 的「正文逐字相同」
 * 5 分钟去重永不命中。改法：`elapsed` 只写进**第一次**出现的正文，之后正文固定；并按
 * **不同回合**计数，同一条最多提醒 {@link STALE_OPEN_MAX_REMINDERS} 次，超过后静默。
 *
 * 停止条件由状态本身给出：标成 `checking` / `answered` / `dropped` 后
 * `status !== 'open'`，这一行立刻消失（`applyUpdates` 会立即重算快照）。
 *
 * @param item - 清单条目。
 * @param turns - 当前会话回合号（undefined 表示未知，按「不提醒」处理）。
 * @param options - `{ busy? }`：`busy === true` 表示本会话还有 worker 在跑。
 * @returns 一行文本或 ''。
 */
export function staleOpenLine(item, turns, options = {}) {
  if (item === null || typeof item !== 'object') return ''
  if (item.status !== 'open') return ''
  if (itemHasWorker(item)) return ''
  // M3：判据放在计数之前 —— 忙的那几轮不消耗提醒配额。
  if (options?.busy === true) return ''
  if (typeof turns !== 'number' || !Number.isFinite(turns)) return ''
  const seen = item.firstSeenTurn
  if (typeof seen !== 'number' || !Number.isFinite(seen)) {
    item.firstSeenTurn = turns
    return ''
  }
  const elapsed = Math.floor(turns - seen)
  if (elapsed < OPEN_STALE_TURNS) return ''
  // M2：同一回合只计一次（turn/start 与 watchdog 在同一回合里都会调到这里）。
  const counted = typeof item.staleRemindCount === 'number' && Number.isFinite(item.staleRemindCount) ? item.staleRemindCount : 0
  const lastTurn = typeof item.staleRemindTurn === 'number' && Number.isFinite(item.staleRemindTurn) ? item.staleRemindTurn : null
  let count = counted
  if (lastTurn !== turns) {
    count = counted + 1
    item.staleRemindCount = count
    item.staleRemindTurn = turns
  }
  if (count > STALE_OPEN_MAX_REMINDERS) return ''
  // 去重键固定为 `[STALE-OPEN] <id>`：第二次起正文逐字不变，ctx-reminder 的
  // `existing.text === value` 去重才可能命中（`elapsed` 只在第一次出现时写）。
  const head = count <= 1
    ? `${STALE_OPEN_MARKER} ${String(item.id)} open ${elapsed} turns with no worker. `
    : `${STALE_OPEN_MARKER} ${String(item.id)} still open with no worker. `
  return head +
    'You said you would handle it — dispatch a worker or drop it with `blackpig_progress_update`; never report an open item as done.'
}

/**
 * 一个条目的待齐提醒行；没有「需要让协调者知道」的状态时返回 ''。
 *
 * 格式（英文、机器可读）：
 *   `[PENDING] q1: 2 running (a1b2c3d4 6m12s, e5f6a7b8 1m40s)`（全部在跑也没回来）
 *   `[PENDING] q1: 2 running (a1b2c3d4 6m12s, e5f6a7b8 1m40s), 1 failed`
 *   `[PENDING] q2: 1 running (a1b2c3d4 12s), 1 timeout (12m)`
 *   `[PENDING] q3: 0 running, 1 timeout (12m)`（该问题唯一的 worker 超时了）
 *
 * 判定：
 *   · 只要还有 running ⇒ 出提醒（**全部在跑也出**：这正是协调者最需要知道「还没回来」的时段，
 *     行里只有 running 明细、不带 settled 部分）；
 *   · 没有 running，但有 failed / empty-report / timeout ⇒ 也出提醒（这些不是「回来了」，
 *     而是「确实没回来」；超时标记必须让协调者看见）；
 *   · 没有 running 且 settled 全是 reported ⇒ '' —— 需求明确「全部回来时不发任何提醒」。
 *   · 该条目名下还没有任何 worker ⇒ ''。
 *
 * @param item - 清单条目。
 * @param now - 当前时刻（ms）。
 * @returns 一行文本或 ''。
 */
export function questionWorkerLine(item, now) {
  if (item === undefined || item === null) return ''
  // `dropped` = 不再问；`answered` = 协调者已经带着（可能的）超时/失败结论回答了。
  // 两种都不该继续提醒 —— 否则答完之后快照里还挂着一行旧的 pending。
  if (item.status === 'dropped' || item.status === 'answered') return ''
  const workers = Array.isArray(item.workers) ? item.workers : []
  if (workers.length === 0) return ''
  const running = workers.filter((worker) => worker?.status === QUESTION_WORKER_RUNNING)
  const settled = workers.filter((worker) => worker?.status !== QUESTION_WORKER_RUNNING)
  const at = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
  const counts = new Map()
  for (const worker of settled) counts.set(worker.status, (counts.get(worker.status) ?? 0) + 1)
  const failed = counts.get(QUESTION_WORKER_FAILED) ?? 0
  const emptyReport = counts.get(QUESTION_WORKER_EMPTY_REPORT) ?? 0
  const readError = counts.get(QUESTION_WORKER_READ_ERROR) ?? 0
  const timeouts = counts.get(QUESTION_WORKER_TIMEOUT) ?? 0
  if (running.length === 0 && failed === 0 && emptyReport === 0 && readError === 0 && timeouts === 0) return ''
  const parts = []
  if (running.length > 0) {
    parts.push(
      `${running.length} running (` +
        running.map((worker) => `${String(worker.childSessionId).slice(0, 8)} ${formatWorkerElapsed(at - worker.startedAt)}`).join(', ') +
        ')',
    )
  } else {
    parts.push('0 running')
  }
  const timeoutDisabledRunning = running.filter((worker) => isQuestionWorkerTimeoutDisabled(worker)).length
  if (timeoutDisabledRunning > 0) {
    parts.push(`${timeoutDisabledRunning} timeout-disabled (no deadline; still running, not stopped)`)
  }
  if (failed > 0) parts.push(`${failed} failed`)
  if (emptyReport > 0) parts.push(`${emptyReport} empty-report`)
  if (readError > 0) parts.push(`${readError} read-error (report unreadable; not failed/empty)`)
  if (timeouts > 0) {
    const durations = settled
      .filter((worker) => worker.status === QUESTION_WORKER_TIMEOUT)
      .map((worker) => formatTimeoutElapsed((worker.settledAt ?? at) - worker.startedAt))
    // 2026-12-21：timeout 只是清单侧的降级标记，**不是**「worker 已停下」——
    // 旧文案只写 `1 timeout (12m)`（配合 `0 running`）会被读成「工人没了、可以按失败作答」。
    parts.push(`${timeouts} timeout (${durations.join(', ')}) (deadline passed; still running, not stopped)`)
  }
  return `${PENDING_MARKER} ${String(item.id)}: ${parts.join(', ')}`
}

/**
 * `[REPORT-WAITING]` 之后的共同下一步文案（英文，面向大脑）。
 *
 * 2026-12-17 集成补遗（agent-17）：报告回来以后**不是**只有 answered / drop 两条路。
 * 协调者可以续派（给回来报告的同一个 worker 发 follow-up，或者派新 worker）去实现
 * 或独立验收，也可以带原因 `needs_user`、带具名依赖 `deferred`，或者结案/drop。
 * 「报告已回、缺的是下一步决定」必须和「没回来」的 PENDING 抬头分开说。
 */
export const REPORT_WAITING_NEXT =
  'The report is in hand. Next: dispatch implementation/acceptance work (follow up via `blackpig_send_to_subagent` or start a new worker), ' +
  'mark answered, set needs_user, set deferred with the named dependency, or drop it. ' +
  'Never answer from a partial report.'

/**
 * `checking` 条目下全部 worker 已 reported、却仍无人接手结算时的提醒行。
 *
 * 与 {@link questionWorkerLine} 互补：后者在「全部 reported」时返回 ''（见 :832 的注释），
 * 于是 checking + 全 reported 这类「报告齐了但没人 mark answered/dropped」的状态完全不可见；
 * 本函数只补这一格。它**不受 busy 抑制**——别的题忙不代表这条已结算的题可以被遗忘。
 * 稳定文案（无耗时等易变量）：dedupe 由 ctx-reminder 的同文比较负责。
 *
 * @returns 一行文本或 ''。
 */
export function checkingReportedLine(item) {
  if (item === null || typeof item !== 'object' || item.status !== 'checking') return ''
  const workers = Array.isArray(item.workers) ? item.workers : []
  if (workers.length === 0) return ''
  if (!workers.every((worker) => worker?.status === QUESTION_WORKER_REPORTED)) return ''
  return `${REPORT_WAITING_MARKER} ${String(item.id)}: all ${workers.length} reported; still checking. ${REPORT_WAITING_NEXT}`
}

/**
 * `open` 条目下已有 worker 全部 reported、却仍无人接手时的独立提醒行。
 *
 * 与 {@link checkingReportedLine} 对称：checking+全 reported 和 open+全 reported 都要提醒，
 * 且两者都不能混进 `[PENDING]`（「证据没回」）抬头 —— 报告已经回来了，缺的是接手决定。
 * 稳定文案、无耗时等易变量，便于 ctx-reminder 同文去重。
 */
export function openReportedLine(item) {
  if (item === null || typeof item !== 'object' || item.status !== 'open') return ''
  const workers = Array.isArray(item.workers) ? item.workers : []
  if (workers.length === 0) return ''
  if (!workers.every((worker) => worker?.status === QUESTION_WORKER_REPORTED)) return ''
  return `${REPORT_WAITING_MARKER} ${String(item.id)}: all ${workers.length} reported; still open. ${REPORT_WAITING_NEXT}`
}

/**
 * 整会话的待齐提醒正文（每个「还没回来」的问题一行，外面包 HEADER / FOOTER；没有就返回 ''）。
 *
 * ctx-reminder 把它渲染成 runtime-context 快照；watchdog 在每次结算 / 超时后
 * 重新算一遍并交给 `setPendingReminder()` 做 5 分钟去重。
 *
 * @param sessionId - 协调者会话 id。
 * @param now - 当前时刻（ms）。
 * @param turn - 当前回合号（可选；缺省时读 `turnOfSession()`，读不到就不出 stale 行）。
 * @returns 多行文本或 ''。
 */
export function pendingReminderText(sessionId, now, turn) {
  const bucket = taskListOf(sessionId)
  if (bucket === undefined) return ''
  const at = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
  const turns = typeof turn === 'number' && Number.isFinite(turn) ? turn : turnOfSession(sessionId)
  const lines = []
  const stale = []
  const reportWaiting = []
  // M3（2026-12-15）：会话里还有 worker 在跑 ⇒ 不出 [STALE-OPEN]。
  // `open` 条目在排队等前置，是正常调度，不是「忘了派活」。
  const busy = bucket.items.some((item) => workerRunningOn(item))
  for (const item of bucket.items) {
    const line = questionWorkerLine(item, at)
    if (line !== '') lines.push(line)
    const staleLine = staleOpenLine(item, turns, { busy })
    if (staleLine !== '') stale.push(staleLine)
    // open + 全 reported 与 checking + 全 reported：独立提醒，不混进 [PENDING] 抬头，
    // 也不受 busy 抑制（报告已回、缺的是接手决定；见 openReportedLine/checkingReportedLine）。
    const orLine = openReportedLine(item)
    if (orLine !== '') reportWaiting.push(orLine)
    const crLine = checkingReportedLine(item)
    if (crLine !== '') reportWaiting.push(crLine)
  }
  const blocks = []
  if (lines.length > 0) blocks.push([PENDING_REMINDER_HEADER, ...lines, PENDING_REMINDER_FOOTER].join('\n'))
  if (stale.length > 0) blocks.push(stale.join('\n'))
  if (reportWaiting.length > 0) blocks.push(reportWaiting.join('\n'))
  return blocks.join('\n')
}

/**
 * 超时扫描：`now > deadlineAt` 且仍 `running` 的 worker 一律标 `timeout`。
 *
 * 「只降级，不阻断回答」—— `timeout` 不是 `running`，所以 `answered` 硬闸
 * （{@link QUESTION_WORKERS_PENDING}）不会再被它拦住；协调者可以带着
 * 「1 timeout (12m)」的回答继续走。扫描本身只改内存状态，推送提醒由调用方做。
 *
 * 失败与重入：整轮扫描有**重入闸**（同一时刻只跑一轮，重入直接返回 `[]`）；每个会话桶、
 * 每个条目各自兜错（一条坏记录 / 一个坏桶不能挡住后面那些还等着的 worker）。判定逻辑
 * 与改前逐字一致，只是外面多了一层隔离。
 *
 * @param now - 当前时刻（ms）。
 * @returns 命中数组 `{ sessionId, questionId, childSessionId, elapsedMs }`。
 */
export function sweepQuestionTimeouts(now) {
  const at = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
  const slot = questionSweepState()
  if (slot.sweeping === true) return []
  slot.sweeping = true
  const hits = []
  try {
    for (const [sessionId, bucket] of taskListState().sessions) {
      try {
        if (bucket === null || typeof bucket !== 'object' || !Array.isArray(bucket.items)) continue
        for (const item of bucket.items) {
          try {
            if (item === null || typeof item !== 'object') continue
            const workers = ensureWorkersOf(item, at)
            let changed = false
            for (const worker of workers) {
              if (worker?.status !== QUESTION_WORKER_RUNNING) continue
              // 显式 timeout-disabled / 没有已存 deadlineAt 的 worker 不参与自动超时标记；
              // 它们仍是 running：提醒与 answered 闸门照旧，只提醒、不停止。
              if (isQuestionWorkerTimeoutDisabled(worker)) continue
              if (at <= worker.deadlineAt) continue
              worker.status = QUESTION_WORKER_TIMEOUT
              worker.settledAt = at
              try {
                noteQuestionTimeoutCount(sessionId, item.id, worker.childSessionId, at)
              } catch { /* 超时计数旁路失败不影响超时标记 */ }
              changed = true
              try {
                recordCapabilityOutcome({
                  childId: String(worker.childSessionId ?? ''),
                  status: QUESTION_WORKER_TIMEOUT,
                  roundId: typeof worker.roundId === 'string' ? worker.roundId : '',
                  taskId: String(item.id),
                  at,
                })
              } catch { /* 旁路失败不影响超时标记 */ }
              try {
                settleMissionWorker({
                  callerSessionId: sessionId,
                  childId: String(worker.childSessionId ?? ''),
                  state: QUESTION_WORKER_TIMEOUT,
                  at,
                  roundId: typeof worker.roundId === 'string' ? worker.roundId : undefined,
                })
              } catch {
                // 超时标记先落在内存；台账旁路失败不阻断扫描。
              }
              hits.push({
                sessionId,
                questionId: String(item.id),
                childSessionId: String(worker.childSessionId ?? ''),
                elapsedMs: Math.max(0, at - (Number.isFinite(worker.startedAt) ? worker.startedAt : at)),
              })
            }
            if (changed) item.updatedAt = at
          } catch {
            // 一条坏条目不能挡住同一桶里剩下的 worker。
          }
        }
      } catch {
        // 一个坏桶不能挡住后面的会话。
      }
    }
  } finally {
    slot.sweeping = false
  }
  return hits
}

/** 超时通知正文（一行；`[TIMEOUT]` 开头，含 q 号、worker id8、未停止提示）。 */
export function timeoutNoticeText(hit) {
  const q = String(hit?.questionId ?? '').trim()
  const child = String(hit?.childSessionId ?? '')
  const id8 = child.slice(0, 8)
  return `[TIMEOUT] ${q} worker ${id8} deadline passed; NOT stopped, status timeout. Read its last report and diagnose: brief scope too large, deadline too short, or worker stuck; continue/re-scope/update via blackpig_progress_update; do not assume failure. Check with blackpig_query({near:"*"}).`
}

// ── 1.2.39：超时计数与阈值唤醒（进程内；跨重启从 0；按 caller/协调者会话树隔离）──────
/** 计数状态键：`{ workers: Map<sessionId + "\n" + childId, {total, consecutive, sessionId, childId, questionId}>, trees: Map<sessionId, total> }`。 */
export const TIMEOUT_COUNTS_KEY = Symbol.for('dsh-blackpig-mode:timeout-counts:v1')
export const TIMEOUT_WAKE_WORKER_CONSECUTIVE = 2
export const TIMEOUT_WAKE_WORKER_TOTAL = 3
export const TIMEOUT_WAKE_TREE_TOTAL = 10

/** 取（或建）超时计数状态。 */
function timeoutCountsState() {
  const bag = globalThis
  let state = bag[TIMEOUT_COUNTS_KEY]
  if (state === null || typeof state !== 'object' || !(state.workers instanceof Map) || !(state.trees instanceof Map)) {
    state = { workers: new Map(), trees: new Map() }
    bag[TIMEOUT_COUNTS_KEY] = state
  }
  if (!(state.workers instanceof Map)) state.workers = new Map()
  if (!(state.trees instanceof Map)) state.trees = new Map()
  return state
}

function timeoutCountOf(value) {
  return Number.isInteger(value) && value > 0 ? value : 0
}

/** running→timeout 转换处递增一次：per-worker total/consecutive 与 per-tree total（按 caller 会话树隔离）。 */
function timeoutWorkerKey(sessionId, childSessionId) {
  return `${sessionId}\n${childSessionId}`
}

function noteQuestionTimeoutCount(sessionId, questionId, childSessionId, at) {
  const childId = typeof childSessionId === 'string' ? childSessionId.trim() : ''
  if (typeof sessionId !== 'string' || sessionId === '' || childId === '') return
  const state = timeoutCountsState()
  const key = timeoutWorkerKey(sessionId, childId)
  let record = state.workers.get(key)
  if (record === null || typeof record !== 'object') {
    record = { total: 0, consecutive: 0 }
    state.workers.set(key, record)
  }
  record.sessionId = sessionId
  record.childId = childId
  record.questionId = String(questionId ?? '')
  record.total = timeoutCountOf(record.total) + 1
  record.consecutive = timeoutCountOf(record.consecutive) + 1
  record.updatedAt = typeof at === 'number' && Number.isFinite(at) ? at : Date.now()
  state.trees.set(sessionId, timeoutCountOf(state.trees.get(sessionId)) + 1)
}

/** 零计数条目（reported 清账 / 唤醒成功清账后）从 Map 删除，避免 workers 无界增长。 */
function pruneTimeoutWorkerIfIdle(state, key) {
  const record = state.workers.get(key)
  if (record !== null && typeof record === 'object' &&
      timeoutCountOf(record.total) === 0 && timeoutCountOf(record.consecutive) === 0) {
    state.workers.delete(key)
  }
}

/** 成功上报：清该 worker 的累计 total（consecutive 另按汇报/非超时结算清）。 */
function clearTimeoutTotal(sessionId, childSessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  const childId = typeof childSessionId === 'string' ? childSessionId.trim() : ''
  if (childId === '') return
  const state = timeoutCountsState()
  const key = timeoutWorkerKey(sessionId, childId)
  const record = state.workers.get(key)
  if (record !== null && typeof record === 'object') {
    record.total = 0
    pruneTimeoutWorkerIfIdle(state, key)
  }
}

/** 成功汇报 / 非超时结算：清该 worker 的 consecutive。 */
function clearTimeoutConsecutive(sessionId, childSessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  const childId = typeof childSessionId === 'string' ? childSessionId.trim() : ''
  if (childId === '') return
  const state = timeoutCountsState()
  const key = timeoutWorkerKey(sessionId, childId)
  const record = state.workers.get(key)
  if (record !== null && typeof record === 'object') {
    record.consecutive = 0
    pruneTimeoutWorkerIfIdle(state, key)
  }
}

/** [TIMEOUT-WAKE] 文案；worker 仍为 timeout，绝不 interrupt。 */
export function timeoutWakeText({ questionId, childSessionId, total, consecutive, treeTotal, treeHit } = {}) {
  const q = String(questionId ?? '').trim()
  const id8 = String(childSessionId ?? '').slice(0, 8)
  const workerTotal = timeoutCountOf(total)
  const workerConsecutive = timeoutCountOf(consecutive)
  const tree = timeoutCountOf(treeTotal)
  const treePart = treeHit === true
    ? ` Session timeouts: ${tree} — this is a pattern, not a one-off; review brief scope/deadlines before dispatching more.`
    : ''
  return `[TIMEOUT-WAKE] ${q} worker ${id8}: ${workerTotal} timeout(s) total, ${workerConsecutive} consecutive — check its last report / brief boundary and time estimate; tighten/split/extend; NOT stopped. Check with blackpig_query({near:"*"}).${treePart}`
}

/** 阈值 episode：用同一 followupOf 发 [TIMEOUT-WAKE]；followup 成功才清零对应桶，失败下轮重试。 */
function deliverTimeoutWakes(slot, warn) {
  if (typeof slot?.followupOf !== 'function') return 0
  const state = timeoutCountsState()
  let delivered = 0
  const wokenTrees = new Set()
  for (const record of state.workers.values()) {
    if (record === null || typeof record !== 'object') continue
    const sessionId = typeof record.sessionId === 'string' ? record.sessionId : ''
    const childId = typeof record.childId === 'string' ? record.childId : ''
    if (sessionId === '' || childId === '') continue
    const total = timeoutCountOf(record.total)
    const consecutive = timeoutCountOf(record.consecutive)
    const workerHit = consecutive >= TIMEOUT_WAKE_WORKER_CONSECUTIVE || total >= TIMEOUT_WAKE_WORKER_TOTAL
    const treeTotal = timeoutCountOf(state.trees.get(sessionId))
    const treeHit = treeTotal >= TIMEOUT_WAKE_TREE_TOTAL && !wokenTrees.has(sessionId)
    if (!workerHit && !treeHit) continue
    const text = timeoutWakeText({
      questionId: record.questionId,
      childSessionId: childId,
      total,
      consecutive,
      treeTotal,
      treeHit,
    })
    let sent = false
    try {
      sent = slot.followupOf(sessionId, text) === true
    } catch {
      sent = false
    }
    if (!sent) continue
    if (workerHit) {
      record.total = 0
      record.consecutive = 0
      state.workers.delete(timeoutWorkerKey(sessionId, childId))
    }
    if (treeHit) {
      state.trees.delete(sessionId)
      wokenTrees.add(sessionId)
    }
    delivered += 1
    if (typeof warn === 'function') {
      warn(`question worker timeout wake delivered: ${record.questionId} worker ${String(childId).slice(0, 8)}`)
    }
  }
  return delivered
}

/** 超时通知已送达去重表（key = session + q + child，同一 q/worker 只通知一次）。 */
function timeoutNotifiedState() {
  const key = 'dsh-blackpig-mode:timeout-notified:v1'
  const bag = globalThis
  let set = bag[key]
  if (!(set instanceof Set)) { set = new Set(); bag[key] = set }
  return set
}

/** 安装超时通知发送器（apply 里注入；发送器成功送达返回 true）。 */
export function setTimeoutNotifier(fn) {
  const slot = questionSweepState()
  slot.followupOf = typeof fn === 'function' ? fn : undefined
}

// ── 问题 worker 超时扫描的定时器：**唯一所有者是 task-list** ─────────────────
//
// 以前这个 timer 只建在 `blackpig-watchdog.mjs` 的 `apply()` 里，三条失效路径都会让
// 「超时只降级」静默消失：看门狗那一行没装 / `setInterval` 抛错 / `ctx.effect` 清理没
// 注册上（HMR 重载会叠出第二个 timer，旧 timer 却还活着）。扫的是 task-list 自己的
// 状态，所以 timer 也归 task-list：存在**进程内单槽**里（`Symbol.for`，与清单状态同进程
// 共享、HMR 重装不丢）；谁先 `ensure` 谁建，之后所有调用都只是「交间隔 / 交日志器」。
// 看门狗装配成功与否都不影响：worker 登记、闸门、恢复路径都会各自 `ensure` 一次，
// 闸门还会**同步**扫一遍（不依赖任何 timer）。
//
// 槽的形状固定 `{ timer, intervalMs, owner, warn, sweeping }`，坏形状直接重建。

/** 定时器单槽的进程内键（与清单状态分开存：`taskListState()` 的形状保持 `{ sessions }` 不变）。 */
const QUESTION_SWEEP_KEY = Symbol.for('dsh-blackpig-mode:question-timeout-sweep:v1')

/** 取（或建）定时器单槽。 */
function questionSweepState() {
  const bag = globalThis
  let slot = bag[QUESTION_SWEEP_KEY]
  if (slot === undefined || slot === null || typeof slot !== 'object') {
    slot = { timer: undefined, intervalMs: 0, owner: '', warn: undefined, sweeping: false }
    bag[QUESTION_SWEEP_KEY] = slot
  }
  if (slot.sweeping !== true) slot.sweeping = false
  return slot
}

/** 没有注入日志器时的兜底（只写 console，绝不抛）。 */
function defaultQuestionSweepWarn(message) {
  try {
    console.warn(`blackpig-task-list: ${message}`)
  } catch {
    // 日志通道不可用不能反过来炸掉会话。
  }
}

/**
 * 解析扫描间隔：**环境变量 > 传入的 config 值 > 默认 30 s**（与看门狗 `resolveMs` 同口径）。
 *
 * 解析失败 / `0` / 负数一律回落（不允许「0 间隔」这种手滑变成忙等）。
 *
 * @param configured - 已解析的 config 值（可选）。
 * @returns 毫秒。
 */
export function resolveQuestionSweepIntervalMs(configured) {
  try {
    const raw = process.env?.[QUESTION_SWEEP_ENV]
    if (typeof raw === 'string' && raw.trim() !== '') {
      const parsed = Number(raw)
      if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed)
    }
  } catch {
    // 环境变量读不到就退配置 / 默认。
  }
  if (typeof configured === 'number' && Number.isFinite(configured) && configured > 0) return Math.floor(configured)
  return DEFAULT_QUESTION_SWEEP_MS
}

/**
 * 待齐提醒重算（超时扫描 / 看门狗结算两条路径共用）。
 *
 * 失败安全：提醒只是辅助信息，任何异常只 warn。
 *
 * @param sessionId - 协调者会话 id。
 * @param at - 时刻（ms）。
 * @param [warn] - 日志器（默认 console）。
 */
export function refreshPendingReminder(sessionId, at, warn = defaultQuestionSweepWarn) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  try {
    const text = pendingReminderText(sessionId, at)
    const result = setPendingReminder(sessionId, text, at)
    if (result?.changed === true && typeof warn === 'function') {
      warn(text === ''
        ? `question pending reminder cleared for ${sessionId}`
        : `question pending reminder updated for ${sessionId}: ${text}`)
    }
  } catch (error) {
    if (typeof warn === 'function') {
      try {
        warn(`updating the question pending reminder failed: ${error instanceof Error ? error.message : String(error)}`)
      } catch {
        // 连 warn 都炸：提醒是旁路，放弃。
      }
    }
  }
}

/**
 * 一轮定时扫描：扫 + 重算命中会话的待齐提醒 + 逐条 warn。
 *
 * 文案刻意写明「worker 没有被停」：`timeout` 只是清单侧的降级标记，宿主上的 worker
 * 可能还在跑；把它说成「已停下 / 已结束」会让协调者拿超时当「确认失败」去作答。
 */
export function runQuestionTimeoutSweep() {
  const slot = questionSweepState()
  const warn = typeof slot.warn === 'function' ? slot.warn : defaultQuestionSweepWarn
  try {
    const at = Date.now()
    const hits = sweepQuestionTimeouts(at)
    if (hits.length > 0) {
      const sessions = new Set(hits.map((hit) => hit.sessionId))
      for (const sessionId of sessions) refreshPendingReminder(sessionId, at, warn)
      const notified = timeoutNotifiedState()
      for (const hit of hits) {
        // 同一 q / worker 只通知协调者一次；失败不记账，下一轮扫描再试。
        const key = `${hit.sessionId}\n${hit.questionId}\n${hit.childSessionId}`
        if (notified.has(key)) continue
        let sent = false
        try {
          if (typeof slot.followupOf === 'function') sent = slot.followupOf(hit.sessionId, timeoutNoticeText(hit)) === true
        } catch {
          sent = false
        }
        if (sent) {
          notified.add(key)
          warn(`question worker timeout notice delivered: ${hit.questionId} worker ${String(hit.childSessionId).slice(0, 8)}`)
        }
      }
      for (const hit of hits) {
        warn(
          `question worker timeout: ${hit.questionId} child=${String(hit.childSessionId).slice(0, 8)} `
            + `after ${Math.round(hit.elapsedMs / 1000)}s — marked timeout in the task list (does not block answering; `
            + 'the worker was NOT stopped and may still be running)',
        )
      }
    }
    // 阈值 episode 的唤醒不依赖本轮是否有新命中：followup 失败后下轮继续重试。
    deliverTimeoutWakes(slot, warn)
    return hits
  } catch (error) {
    try {
      warn(`the question timeout sweep threw and was contained: ${error instanceof Error ? error.message : String(error)}`)
    } catch {
      // 旁路维护，放弃。
    }
    return []
  }
}

/**
 * 确保「问题 worker 超时扫描」定时器存在（幂等；**同进程只有一个**）。
 *
 * 规则：
 *   · 槽里已经有 timer，且新间隔**不更短** ⇒ 沿用（谁先建谁拥有；只更新日志器）；
 *   · 新间隔更短（例如验证时把看门狗的 `questionSweepMs` 调小）⇒ 清掉重建，owner 换成调用方；
 *   · `setInterval` 抛错 / 返回怪东西 ⇒ 只 warn 并返回 `false`（不抛）：worker 登记与
 *     `answered` 闸门各自还会 `ensure` 一次，闸门还会同步 `sweepQuestionTimeouts`。
 *
 * @param [intervalMs] - 期望间隔（ms；缺省按 {@link resolveQuestionSweepIntervalMs} 解析）。
 * @param [options] - `{ warn?, owner? }`：`warn` 覆盖槽里的日志器；`owner` 记录归属。
 * @returns 定时器是否可用。
 */
export function ensureQuestionTimeoutSweep(intervalMs, options = {}) {
  const slot = questionSweepState()
  if (typeof options?.warn === 'function') slot.warn = options.warn
  const warn = typeof slot.warn === 'function' ? slot.warn : defaultQuestionSweepWarn
  const want = resolveQuestionSweepIntervalMs(intervalMs)
  const owner = typeof options?.owner === 'string' && options.owner !== '' ? options.owner : 'task-list'
  try {
    if (slot.timer !== undefined) {
      if (!(want < slot.intervalMs)) return true
      try { clearInterval(slot.timer) } catch { /* 旧 timer 停不掉就让它自然过期 */ }
      slot.timer = undefined
      slot.intervalMs = 0
      slot.owner = ''
    }
    const timer = setInterval(() => { runQuestionTimeoutSweep() }, want)
    try { timer?.unref?.() } catch { /* unref 失败只影响进程退出，不影响扫描 */ }
    if (timer === undefined || timer === null) throw new Error('setInterval returned no handle')
    slot.timer = timer
    slot.intervalMs = want
    slot.owner = owner
    return true
  } catch (error) {
    slot.timer = undefined
    slot.intervalMs = 0
    slot.owner = ''
    try {
      warn(`starting the question timeout sweep timer failed: ${error instanceof Error ? error.message : String(error)}`)
    } catch {
      // 日志失败不再抛。
    }
    return false
  }
}

/**
 * 回收扫描定时器。**只回收自己建的那一个**：`owner` 对不上就是 no-op（看门狗卸载时
 * 不能把 task-list 建的 timer 清掉）。`owner` 缺省 = 无条件回收（测试 / 人工排障）。
 *
 * @param [owner] - 归属名（`'task-list'` / `'watchdog'`）。
 * @returns 是否真的清了。
 */
export function stopQuestionTimeoutSweep(owner) {
  const slot = questionSweepState()
  if (slot.timer === undefined) return false
  if (typeof owner === 'string' && owner !== '' && slot.owner !== owner) return false
  try { clearInterval(slot.timer) } catch { /* 停不掉不该让 dispose 抛错 */ }
  slot.timer = undefined
  slot.intervalMs = 0
  slot.owner = ''
  return true
}

/** 建 worker 的地方顺手 `ensure` 一次：看门狗没装 / 装配失败也照样有周期扫描。 */
function armQuestionTimeoutSweep() {
  try {
    ensureQuestionTimeoutSweep()
  } catch {
    // 定时器只是提前扫；闸门处还会同步扫一遍。
  }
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
export function sessionIdOfAgent(agent) {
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

/** Non-human request prefixes: injected reminders, notices and worker/system messages must never bind as an originating request. */
const NON_HUMAN_REQUEST_PREFIXES = [
  '[IDLE-CHECK]', '[WATCHDOG-STALLED]', '[SETTLE-MISSED]', '[SETTLE-STUCK]',
  '[PENDING]', '[REPORT-WAITING]', '[STALE-OPEN]', '[TASK-LIST-STATE]',
  '[MSG-STATE]', '[CRASH-RECONCILE]', '[CTX-HIGH]', '[CONTEXT-STATE]',
  '[BUDGET-ALERT]', '[BUDGET-WAKE]', '[MSG-ACK-WAKE]',
]

/**
 * Extract the human-authored text from one host `user/message` event.
 * Returns '' for worker reports (source.kind !== 'user'), notices, system-reminders and injected reminders.
 */
export function humanMessageTextOf(ev) {
  if (ev?.type !== 'user/message') return ''
  const data = ev?.data ?? {}
  if (data.form === 'notice') return ''
  const kind = data?.source?.kind
  if (typeof kind === 'string' && kind !== 'user') return ''
  let text = ''
  const content = data.content
  if (typeof content === 'string') text = content
  else if (Array.isArray(content)) {
    text = content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
  }
  text = text.trim()
  if (text === '') return ''
  if (text.startsWith('<system-reminder>')) return ''
  if (NON_HUMAN_REQUEST_PREFIXES.some((prefix) => text.startsWith(prefix))) return ''
  return text
}

function eventsOfAgent(agent) {
  try {
    const snap = agent?.session?.snapshotEvents?.()
    if (Array.isArray(snap)) return snap
  } catch { /* fall through */ }
  try {
    const session = agent?.session
    const seq = session?.seq
    if (typeof seq === 'number' && seq > 0 && typeof session?.eventAt === 'function') {
      const out = []
      for (let i = Math.max(0, seq - 800); i < seq; i += 1) {
        const ev = session.eventAt(i)
        if (ev) out.push(ev)
      }
      return out
    }
  } catch { /* ignore */ }
  return []
}

/** Latest real human request in the calling agent's event log ('' when unknown). */
export function latestHumanRequestOf(exec) {
  const events = eventsOfAgent(exec?.agent)
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const text = humanMessageTextOf(events[i])
    if (text !== '') return text
  }
  return ''
}

/** Legacy fallback: map an old task item's firstSeenTurn to the human message of that turn; unknown -> '' (never guess). */
export function legacyRequestForTurn(events, turn) {
  if (!Array.isArray(events) || typeof turn !== 'number' || !Number.isFinite(turn)) return ''
  let currentTurn
  let found = ''
  for (const ev of events) {
    if (ev?.type === 'turn/start' && typeof ev?.data?.turn === 'number') currentTurn = ev.data.turn
    const evTurn = typeof ev?.data?.turn === 'number' ? ev.data.turn : currentTurn
    if (evTurn !== turn) continue
    const text = humanMessageTextOf(ev)
    if (text !== '') found = text
  }
  return found
}

/**
 * 下一个自动任务编号 `q<n>`：只取**本会话**内存清单 + 本会话 missions 台账已有 `q<n>` 的最大值 +1。
 *
 * 跨会话互不影响，本会话从 `q1` 起；重启后内存桶为空，本会话台账里的 task 续号避免重号。
 *
 * @param sessionId - 调用方会话 id。
 * @returns 形如 `q31` 的新任务 id。
 */
export function nextQuestionId(sessionId) {
  let max = 0
  const consider = (raw) => {
    const m = /^q(\d+)$/i.exec(String(raw ?? '').trim())
    if (m === null) return
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  if (typeof sessionId === 'string' && sessionId !== '') {
    const bucket = taskListOf(sessionId)
    for (const item of Array.isArray(bucket?.items) ? bucket.items : []) {
      consider(item?.id)
      consider(item?.task)
    }
    try {
      const ledger = readMissions(sessionId)
      for (const row of Array.isArray(ledger?.items) ? ledger.items : []) {
        consider(row?.task)
        consider(row?.id)
        consider(row?.question)
        consider(row?.questionId)
      }
    } catch {
      // 台账读不到时按内存里已知的最大值续号。
    }
  }
  return `q${max + 1}`
}

// ── 2026-12-30 需求实体（R）：用户需求是任务与工作流的根 ─────────────────────
/** 需求工具名（对外可见的唯一入口）。 */
export const REQUIREMENT_TOOL = 'blackpig_requirement'
/** 进程内需求表键。 */
export const REQUIREMENT_STATE_KEY = Symbol.for('dsh-blackpig-mode:requirements:v1')
export { REQUIREMENT_STATUSES, REQUIREMENT_TEXT_MAX }

/** 取（或建）进程内需求表 `{ bySession: Map, loaded: Set }`。 */
function requirementState() {
  const bag = globalThis
  let current = bag[REQUIREMENT_STATE_KEY]
  if (current === undefined || current === null || typeof current !== 'object' || !(current.bySession instanceof Map) || !(current.loaded instanceof Set)) {
    current = { bySession: new Map(), loaded: new Set() }
    bag[REQUIREMENT_STATE_KEY] = current
  }
  return current
}

/** 读一个会话的全部需求；首次读从台账恢复（空表也缓存）。 */
export function requirementsOf(sessionId, warn) {
  if (typeof sessionId !== 'string' || sessionId === '') return []
  const state = requirementState()
  if (!state.loaded.has(sessionId)) {
    state.loaded.add(sessionId)
    let rows = []
    try {
      const ledger = readRequirements(sessionId, warn)
      if (ledger?.readable === true && Array.isArray(ledger.requirements)) rows = ledger.requirements
    } catch { rows = [] }
    if (!state.bySession.has(sessionId)) state.bySession.set(sessionId, rows)
  }
  const rows = state.bySession.get(sessionId)
  return Array.isArray(rows) ? rows : []
}

/**
 * 下一个需求编号 `r<n>`：只取**本会话**内存需求表 + 本会话需求台账已有 id 的最大值 +1。
 *
 * 跨会话互不影响，本会话从 `r1` 起；重启后内存清空也从本会话台账续号，不回退不撞号。
 */
export function nextRequirementId(sessionId) {
  let max = 0
  const consider = (raw) => {
    const m = /^r(\d+)$/i.exec(String(raw ?? '').trim())
    if (m === null) return
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  if (typeof sessionId === 'string' && sessionId !== '') {
    for (const row of requirementsOf(sessionId)) consider(row?.id)
    try {
      const ledger = readRequirements(sessionId)
      for (const row of Array.isArray(ledger?.requirements) ? ledger.requirements : []) consider(row?.id)
    } catch { /* 台账读不到按内存最大值续号 */ }
  }
  return `r${max + 1}`
}

/** 写需求表：内存 + 台账（台账失败只 warn，不炸调用）。 */
function saveRequirements(sessionId, rows, warn) {
  const state = requirementState()
  state.loaded.add(sessionId)
  state.bySession.set(sessionId, rows)
  try { writeRequirements(sessionId, rows, warn) } catch { /* writeRequirements 自己兜错 */ }
}

/** 一个需求的进度：子任务按 task-list 里 `parent == r` 的项现算（分母含 dropped，分子 = 终态 answered + dropped）。 */
export function requirementProgressOf(row, sessionId) {
  const bucket = taskListOf(sessionId)
  const items = Array.isArray(bucket?.items) ? bucket.items : []
  const childTasks = items.filter((item) => item !== null && typeof item === 'object' && String(item.parent ?? '') === String(row?.id ?? ''))
  const terminal = childTasks.filter((item) => item.status === 'answered' || item.status === 'dropped').length
  return { answered: terminal, total: childTasks.length, text: `${terminal}/${childTasks.length}` }
}

/** 需求 → 输出形状（面板/回执共用；进度现算）。 */
export function requirementOutputOf(row, sessionId) {
  const progress = requirementProgressOf(row, sessionId)
  const bucket = taskListOf(sessionId)
  const children = Array.isArray(bucket?.items)
    ? bucket.items.filter((item) => item !== null && typeof item === 'object' && String(item.parent ?? '') === String(row?.id ?? ''))
    : []
  const latestChildAt = children.reduce((max, item) => Math.max(max, Number.isFinite(item?.updatedAt) ? item.updatedAt : 0), 0)
  const rowAt = Number.isFinite(row?.lastActivityAt) ? row.lastActivityAt : (Number.isFinite(row?.updatedAt) ? row.updatedAt : 0)
  const lastActivityAt = Math.max(rowAt, latestChildAt)
  return {
    id: String(row?.id ?? ''),
    text: String(row?.text ?? ''),
    status: String(row?.status ?? 'open'),
    progress: progress.text,
    lastActivityAt,
    ...typeof row?.note === 'string' && row.note !== '' ? { note: row.note } : {},
  }
}

/** 记录一次需求/任务/writer 活动时间戳（面板活跃度排序用；纯内存、零副作用于存储）。 */
export function noteRequirementActivity(sessionId, requirementId, at = Date.now()) {
  if (typeof sessionId !== 'string' || sessionId === '') return false
  const rows = requirementsOf(sessionId)
  const index = rows.findIndex((row) => String(row?.id ?? '').toLowerCase() === String(requirementId ?? '').toLowerCase())
  if (index === -1) return false
  rows[index].lastActivityAt = at
  return true
}

/** 新建需求 `r<n>`（回执 `Requirement r<n> created.`）；非法输入零副作用。 */
export function createRequirement(sessionId, text, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return refuse('no-session', 'This tool needs a calling Agent (exec.agent was undefined), so no requirement can be stored.')
  }
  const body = typeof text === 'string' ? text.trim() : ''
  if (body === '') return refuse('requirement-text-required', '`text` is required: restate the user request in one line. Nothing was created.')
  if (body.length > REQUIREMENT_TEXT_MAX) {
    return refuse('requirement-text-too-long', `text is ${body.length} chars; the cap is ${REQUIREMENT_TEXT_MAX}. Shorten it to the request itself. Nothing was created.`)
  }
  const id = nextRequirementId(sessionId)
  const now = Date.now()
  const row = { id, text: body, status: 'open', children: [], createdAt: now, updatedAt: now }
  const rows = [...requirementsOf(sessionId, options?.warn), row]
  saveRequirements(sessionId, rows, options?.warn)
  return {
    ok: true,
    message: `Requirement ${id} created.`,
    sessionId,
    requirement: requirementOutputOf(row, sessionId),
    requirements: rows.map((entry) => requirementOutputOf(entry, sessionId)),
  }
}

/** 改需求状态（`{ id, status, note? }`）；无效 id/非法 status 零副作用。 */
export function updateRequirementStatus(sessionId, args, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return refuse('no-session', 'This tool needs a calling Agent (exec.agent was undefined), so no requirement can be stored.')
  }
  const id = typeof args?.id === 'string' ? args.id.trim() : ''
  const status = typeof args?.status === 'string' ? args.status.trim() : ''
  const note = typeof args?.note === 'string' ? args.note.trim() : ''
  if (id === '') return refuse('requirement-id-required', '`id` (r<n>) is required when changing status. Nothing was changed.')
  if (!REQUIREMENT_STATUSES.includes(status)) {
    return refuse('requirement-status-invalid', `status must be one of ${REQUIREMENT_STATUSES.join(' | ')}: got ${JSON.stringify(status)}. Nothing was changed.`)
  }
  const rows = requirementsOf(sessionId, options?.warn)
  const index = rows.findIndex((row) => String(row?.id ?? '').toLowerCase() === id.toLowerCase())
  if (index === -1) {
    const known = rows.map((row) => row.id).join(', ')
    return refuse('requirement-unknown-id', `Unknown requirement ${JSON.stringify(id)}. Existing: ${known === '' ? 'none' : known}. Nothing was changed.`)
  }
  const updated = { ...rows[index], status, updatedAt: Date.now(), ...note === '' ? {} : { note } }
  const next = [...rows.slice(0, index), updated, ...rows.slice(index + 1)]
  saveRequirements(sessionId, next, options?.warn)
  return {
    ok: true,
    message: `Requirement ${updated.id} is now ${status}.`,
    sessionId,
    requirement: requirementOutputOf(updated, sessionId),
    requirements: next.map((entry) => requirementOutputOf(entry, sessionId)),
  }
}

/** 把任务挂到需求下（幂等；写 R.children + 台账）。 */
export function attachRequirementChild(sessionId, requirementId, taskId, options = {}) {
  if (typeof requirementId !== 'string' || requirementId === '' || typeof taskId !== 'string' || taskId === '') return false
  const rows = requirementsOf(sessionId, options?.warn)
  const index = rows.findIndex((row) => row.id === requirementId)
  if (index === -1) return false
  const current = Array.isArray(rows[index].children) ? rows[index].children : []
  if (current.includes(taskId)) return true
  const updated = { ...rows[index], children: [...current, taskId], updatedAt: Date.now() }
  saveRequirements(sessionId, [...rows.slice(0, index), updated, ...rows.slice(index + 1)], options?.warn)
  return true
}

// ── 用户回合标记：新用户消息 → 该回合的 [GATE] 用「用户请求」文案 ──
const USER_TURN_KEY = Symbol.for('dsh-blackpig-mode:user-turn:v1')
function userTurnState() {
  const bag = globalThis
  let current = bag[USER_TURN_KEY]
  if (current === undefined || current === null || typeof current !== 'object' || !(current.bySession instanceof Map)) {
    current = { bySession: new Map(), toolUsed: new Set() }
    bag[USER_TURN_KEY] = current
  }
  if (!(current.toolUsed instanceof Set)) current.toolUsed = new Set()
  return current
}
/** 记下「本回合由用户新消息触发」。 */
export function markUserRequest(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  const state = userTurnState()
  state.bySession.set(sessionId, true)
  state.toolUsed.delete(sessionId)
}
/** 回合结束清掉标记（下一个内部回合用内部 [GATE]）。 */
export function clearUserRequest(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  const state = userTurnState()
  state.bySession.delete(sessionId)
  state.toolUsed.delete(sessionId)
}
/** 本回合是不是用户新消息触发的。 */
export function isUserTurn(sessionId) {
  return typeof sessionId === 'string' && sessionId !== '' && userTurnState().bySession.has(sessionId)
}
/** 用户回合里已经发生过工具调用（任意工具，含 start_task / blackpig_*）。 */
export function markTurnToolUsed(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return
  const state = userTurnState()
  if (state.bySession.has(sessionId)) state.toolUsed.add(sessionId)
}
/** 本回合是否已调用过工具。 */
export function userTurnToolUsed(sessionId) {
  return typeof sessionId === 'string' && sessionId !== '' && userTurnState().toolUsed.has(sessionId)
}
/**
 * [GATE] 文本（模型可见、非聊天消息；ctx-reminder 的 systemPrompt.context 调用）。
 * 内部回合列未完成 R + Speech gate 规则；用户回合用「新用户请求」文案并区分同/新需求。
 * 用户回合一旦已发生工具调用（同回合后续 step），切回内部禁言文案。
 */
export function gateTextFor(sessionId, options = {}) {
  const open = requirementsOf(sessionId).filter((row) => row.status === 'open' || row.status === 'working')
  const summarize = (row) => `${row.id} "${row.text}" ${row.status} (${requirementProgressOf(row, sessionId).text} subtasks settled)`
  const userTurn = options?.userTurn === true || isUserTurn(sessionId)
  const toolUsed = options?.turnToolsUsed === true || userTurnToolUsed(sessionId)
  if (userTurn && toolUsed !== true) {
    if (open.length === 0) {
      return '[GATE] New user request: call blackpig_requirement({ text }) first; start_task is refused without an open requirement. Waiting for subagents or relaying progress is unnecessary — 0 text is fine; call tools and speak only when the result is ready.'
    }
    return `[GATE] New user request: ${open.map(summarize).join(', ')} — reuse it if the same; else call blackpig_requirement({ text }) first. Waiting for subagents is unnecessary — 0 text is fine; call tools and speak only when the result is ready.`
  }
  if (open.length === 0) {
  return '[GATE] No open requirement: Internal turn: create one with blackpig_requirement({ text }).'
  }
  return `[GATE] Active requirements: ${open.map(summarize).join(', ')}. Internal turn.`
}

/**
 * 这个 child 还挂在哪些未结条目下（`open` / `checking`）。
 *
 * 复用开新任务前的闸：该 worker 上一件事还没结，就拒 `worker-has-open-task`。
 *
 * @param sessionId - 协调者会话 id（清单所有者）。
 * @param childSessionId - 待复用的 worker。
 * @returns 未结条目的 id 数组（空数组 = 没有未结条目）。
 */
export function openTasksOfWorker(sessionId, childSessionId) {
  const bucket = taskListOf(sessionId)
  const childId = typeof childSessionId === 'string' ? childSessionId.trim() : ''
  if (bucket === undefined || childId === '') return []
  const found = []
  for (const item of bucket.items) {
    if (item === null || typeof item !== 'object') continue
    if (item.status !== 'open' && item.status !== 'checking') continue
    const workers = Array.isArray(item.workers) ? item.workers : []
    if (workers.some((worker) => worker?.childSessionId === childId)) found.push(String(item.id))
  }
  return found
}

/**
 * 形状校验：`items` 必须恰好 1 项 `{ text }`；`id`/`task` 由系统分配为 `q<n>`，不接受手填。
 *
 * @param raw - 模型给的 `items`。
 * @returns `{ ok: true, items }` 或 `{ ok: false, reason, message }`。
 */
export function validateNewItems(raw) {
  if (!Array.isArray(raw)) {
    return { ok: false, reason: 'items-required', message: '`items` is required: exactly one entry `{ "text": "<one-line task>" }`. The system assigns its id `q<n>`. Nothing was created or dispatched.' }
  }
  if (raw.length === 0) {
    return { ok: false, reason: 'items-required', message: '`items` must hold exactly one `{ "text": "<one-line task>" }` entry. The system assigns its id `q<n>`. Nothing was created or dispatched.' }
  }
  if (raw.length !== 1) {
    return {
      ok: false, reason: 'items-invalid',
      message: `items must hold exactly one { text } entry (got ${raw.length}); one start_task call dispatches one task. Use one call per task. Nothing was created or dispatched.`,
    }
  }
  const entry = raw[0]
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    return { ok: false, reason: 'items-invalid', message: `items[0] is ${typeof entry}; every entry must be { text } and nothing else. Nothing was created or dispatched.` }
  }
  const extra = Object.keys(entry).filter((key) => key !== 'text')
  if (extra.length > 0) {
    return {
      ok: false, reason: 'items-invalid',
      message: `items[0] carries unsupported field(s) ${extra.join(', ')}: pass only { text }; the id q<n> is assigned by the system. Nothing was created or dispatched.`,
    }
  }
  const text = typeof entry.text === 'string' ? entry.text.trim() : ''
  if (text === '') {
    return { ok: false, reason: 'items-invalid', message: 'items[0].text must be a non-empty one-line task. Nothing was created or dispatched.' }
  }
  if (text.length > TASK_TEXT_MAX) {
    return {
      ok: false, reason: 'items-invalid',
      message: `items[0].text is ${text.length} chars; the cap is ${TASK_TEXT_MAX}. Shorten it to the task itself. Nothing was created or dispatched.`,
    }
  }
  return { ok: true, items: [{ text }] }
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
    // 2026-12-17（agent-17）：`deferred` 是**明确暂缓**的唯一合法写法 —— 必须有
    // note 点名在等的事实/依赖；没有 note 的「暂缓」会变成又一个口头说等，所以拒绝。
    if (entry.status === 'deferred' && note === '') {
      return {
        ok: false,
        reason: 'deferred-needs-note',
        message: 'Marking a task deferred requires a note naming what it waits on (a file, a person, a command, a decision). Without one it is just a prose promise, not a wait.',
      }
    }
    updates.push({
      id,
      status: entry.status,
      ...note === '' ? {} : { note },
    })
  }
  return { ok: true, updates }
}

/**
 * 合并语义（`blackpig_start_task` 不许减少已有项）：
 *   · 同名 id 覆盖（text 用新值，status 保留旧值 —— 重建清单不该把已答的项打回 open）；
 *   · 新 id 追加到末尾；
 *   · 旧清单里有、本次没给的项**原样保留**，并把它们的 id 列进 `kept`。
 *
 * @param existing - 旧项数组。
 * @param incoming - 已校验的新项数组。
 * @returns `{ items, kept, added, updated }`。
 */
export function mergeItems(existing, incoming, options = {}) {
  const items = existing.map((item) => ({ ...item }))
  const index = new Map(items.map((item, at) => [item.id, at]))
  const added = []
  const updated = []
  const originRequest = typeof options?.request === 'string' ? options.request.trim() : ''
  for (const entry of incoming) {
    const at = index.get(entry.id)
    if (at === undefined) {
      items.push({
        id: entry.id,
        text: entry.text,
        status: 'open',
        ...typeof entry.task === 'string' && entry.task !== '' ? { task: entry.task } : {},
        ...originRequest === '' ? {} : { request: originRequest },
        updatedAt: Date.now(),
      })
      index.set(entry.id, items.length - 1)
      added.push(entry.id)
    } else {
      items[at] = {
        ...items[at],
        text: entry.text,
        ...typeof entry.task === 'string' && entry.task !== '' ? { task: entry.task } : {},
        updatedAt: Date.now(),
      }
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
 * @returns 只含 `id` / `text` / `status`（有 `note` 时再加 `note`、有 worker 时再加 `workers`）的新对象。
 */
function toOutputItems(items) {
  if (!Array.isArray(items)) return []
  return items.map((item) => ({
    id: String(item?.id ?? ''),
    text: String(item?.text ?? ''),
    status: String(item?.status ?? 'open'),
    ...typeof item?.task === 'string' && item.task !== '' ? { task: item.task } : {},
    ...typeof item?.note === 'string' && item.note !== '' ? { note: item.note } : {},
    ...Array.isArray(item?.workers) && item.workers.length > 0
      ? {
        workers: item.workers.map((worker) => ({
          childSessionId: String(worker?.childSessionId ?? ''),
          status: String(worker?.status ?? QUESTION_WORKER_RUNNING),
          ...Number.isFinite(worker?.startedAt) ? { startedAt: worker.startedAt } : {},
          ...Number.isFinite(worker?.deadlineAt) ? { deadlineAt: worker.deadlineAt } : {},
          ...isQuestionWorkerTimeoutDisabled(worker) ? { timeoutDisabled: true } : {},
          ...Number.isFinite(worker?.settledAt) ? { settledAt: worker.settledAt } : {},
          ...(() => {
            const budget = budgetSummaryOf(String(worker?.childSessionId ?? ''))
            return budget === undefined ? {} : { budget }
          })(),
        })),
      }
      : {},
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

/**
 * 不按文案去重的日志器（给超时扫描 / 恢复这类「每次都是不同事实」的行用）。
 *
 * 优先 `ctx.logger.warn`，拿不到才退 `console.warn` —— 两个都写会在日志里出现双份。
 *
 * @param ctx - 插件上下文。
 * @returns `(message: string) => void`。
 */
function listWarn(ctx) {
  return (message) => {
    const line = `blackpig-task-list: ${message}`
    let logged = false
    try {
      if (typeof ctx?.logger?.warn === 'function') {
        ctx.logger.warn(line)
        logged = true
      }
    } catch {
      logged = false
    }
    if (!logged) {
      try { console.warn(line) } catch { /* 日志通道不可用不能反过来炸掉会话。 */ }
    }
  }
}

const UPDATE_TOOL_DESCRIPTION =
  'Move a task-list entry to a new status with `updates: [{ id: "q<n>", status, note? }]`. ' +
  'Statuses: `answered` (answer ready), `checking` (worker verifying; set automatically on dispatch — do not set by hand), ' +
  '`needs_user` (blocked on user), `deferred` (paused on a named external dependency; `note` required), ' +
  '`open` (reset a deferred/needs_user/answered entry to pending), `dropped` (no longer asked). ' +
  'Call before answering when this turn CONTINUES listed work. `id` is the system-assigned task id `q<n>`; ' +
  'unknown ids are refused. `note` is optional except for `deferred`. ' +
  '`answered` is refused (`question-workers-pending`) while a registered worker is running on that task; ' +
  'settled failed/empty-report/timeout workers do not block. A never-dispatched `open` entry cannot become `answered` ' +
  '(`answered-without-dispatch`): dispatch a worker or drop it.'

/** 首次任务派活工具（`blackpig_start_task`）的模型可见说明。 */
const START_TOOL_DESCRIPTION =
  'Start ONE new worker for ONE new task (one call per task); for follow-ups on an existing open task use `blackpig_send_to_subagent`. ' +
  'Required every call: `items` (exactly one `{ text }`; the system assigns and returns `q<n>`), `brief`, `requirement` (open/working `r<n>`), `report_limit`, `budget.token_limit`, `deadlineMs`, `model_index`. ' +
  'Plus exactly one of: `tools` (non-empty indices/names; new worker — the plugin picks the minimal mode; never pass a preset/mode code) or `reuse_worker` (existing idle/finished childSessionId or unique id8; omit `tools`/`skills` — the worker keeps its frozen mode). ' +
  '`reuse_worker` accepts only a valid worker id (full UUID or 8-char id8); bad values/sentinels → `reuse-worker-invalid`. ' +
  'New dispatch: pass `tools`, omit `reuse_worker`. Reuse: pass only `reuse_worker`, omit `tools`/`skills`. Non-compliant: both `tools` and `reuse_worker` (`dispatch-choice-conflict`); an empty or all-zero `reuse_worker` such as ""/"00000000"/"00000000-0000-0000-0000-000000000000" (`reuse-worker-invalid`). ' +
  '`reasoning_effort` is required when the chosen model exposes several efforts and must stay within its `ceiling=`; there are no defaults for model, budget, deadline, report_limit, or effort. ' +
  'Validation collects every missing/invalid field at once, returns a copyable `template`, and creates nothing. ' +
  'A receipt without `childSessionId` means nothing was dispatched.'

/** 最小可复制的 start_task 调用（按当前调用情况选新派 / 复用形态）。 */
export const START_TASK_TEMPLATE_NEW =
  '{"items":[{"text":"<one-line task>"}],"brief":"TASK: <what to do>\\nINPUT: <absolute path per line, or none>\\nOUT: <deliverable + evidence>","requirement":"r1","tools":{"indices":[1]},"report_limit":{"max_lines":20,"max_chars":2000},"budget":{"token_limit":50000},"deadlineMs":600000,"model_index":1,"reasoning_effort":"<effort id>"}'
export const START_TASK_TEMPLATE_REUSE =
  '{"items":[{"text":"<one-line task>"}],"brief":"TASK: <what to do>\\nINPUT: <absolute path per line, or none>\\nOUT: <deliverable + evidence>","requirement":"r1","reuse_worker":"<childSessionId>","report_limit":{"max_lines":20,"max_chars":2000},"budget":{"token_limit":50000},"deadlineMs":600000,"model_index":1}'

/** 一个 tools/skills 选择对象是否有非空条目。 */
function hasSelection(part) {
  if (!part || typeof part !== 'object') return false
  return ['indices', 'names'].some((key) => Array.isArray(part[key]) && part[key].some((raw) => (
    typeof raw === 'string' ? raw.trim() !== '' : raw !== undefined && raw !== null
  )))
}

/** Worker id 形态：完整 childSessionId（UUID）或其 8 位 id8 前缀（均为小写十六进制，与宿主 randomUUID/回执 id8 一致）；拒绝全零值。 */
const WORKER_ID_RE = /^(?!00000000$)(?!00000000-0000-0000-0000-000000000000$)(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8})$/

/** 是否是合法 worker id（`reuse_worker` 只接受这两种形态）。 */
export function isValidWorkerId(raw) {
  return typeof raw === 'string' && WORKER_ID_RE.test(raw.trim())
}

/**
 * 一次收集 `blackpig_start_task` 的全部缺失 / 非法项（纯校验，零副作用）。
 *
 * @param args - 工具入参。
 * @param sessionId - 调用方会话 id。
 * @param [warn] - 需求台账读取日志器。
 * @returns `{ ok, issues: [{ code, message }], template, values? }`。
 */
export function validateStartTaskArgs(args, sessionId, warn = () => {}) {
  const issues = []
  const add = (code, message) => issues.push({ code, message })
  const reuseGiven = args?.reuse_worker !== undefined
  const reuseRaw = typeof args?.reuse_worker === 'string' ? args.reuse_worker.trim() : ''
  const reuseValid = reuseGiven && isValidWorkerId(reuseRaw)
  const reuse = reuseValid ? reuseRaw : ''
  let template = reuseValid ? START_TASK_TEMPLATE_REUSE : START_TASK_TEMPLATE_NEW
  if (typeof sessionId !== 'string' || sessionId === '') {
    add('no-session', 'This tool needs a calling Agent (exec.agent was undefined), so nothing can be stored or dispatched.')
  }
  const itemsCheck = validateNewItems(args?.items)
  if (itemsCheck.ok !== true) add(itemsCheck.reason, itemsCheck.message)
  const brief = typeof args?.brief === 'string' ? args.brief : ''
  if (brief.trim() === '') {
    add('brief-not-structured',
      '`brief` is required: see the `blackpig_start_task` `brief` field schema for the three sections (`TASK:` what to do / `INPUT:` / `OUT:`). Nothing was created or dispatched.')
  } else {
    const missing = briefGaps(brief)
    if (missing.length > 0) {
      const refusal = briefRefusal(missing)
      add(refusal.code, '' + refusal.message + ' Nothing was created or dispatched.')
    } else if (hasInputSectionWithContent(brief) && inputPathsOf(brief).length === 0) {
      add('input-paths-unparseable',
        'INPUT has no parsable absolute path: put one absolute path per line (Windows `C:\\dir\\file.md`; POSIX `/dir/file.md`), or write `none`. Nothing was created or dispatched.')
    }
  }
  const requirementArg = typeof args?.requirement === 'string' ? args.requirement.trim() : ''
  const requirementRows = (typeof sessionId === 'string' && sessionId !== '') ? requirementsOf(sessionId, warn) : []
  let requirementRow
  if (requirementArg === '') {
    const openIds = requirementRows.filter((row) => row.status === 'open' || row.status === 'working').map((row) => row.id)
    add('requirement-required',
      `\`requirement\` (r<n>) is required: pass the open requirement this task belongs to${openIds.length > 0 ? ` (open: ${openIds.join(', ')})` : ' — none is open yet, create one with blackpig_requirement({ text }) first'}. Nothing was created or dispatched.`)
  } else {
    requirementRow = requirementRows.find((row) => String(row?.id ?? '').toLowerCase() === requirementArg.toLowerCase())
    if (requirementRow === undefined) {
      const known = requirementRows.map((row) => row.id).join(', ')
      add('requirement-unknown',
        `Unknown requirement ${JSON.stringify(requirementArg)}. Existing: ${known === '' ? 'none' : known}. Create one with blackpig_requirement({ text }) first. Nothing was created or dispatched.`)
    } else if (requirementRow.status === 'done' || requirementRow.status === 'blocked') {
      add('requirement-closed',
        `Requirement ${requirementRow.id} is ${requirementRow.status}: pass an open/working r<n>, or create a new one with blackpig_requirement({ text }). Nothing was created or dispatched.`)
    }
  }
  const reportLimitCheck = parseReportLimit(args?.report_limit)
  if (reportLimitCheck.ok !== true) add('report-limit-invalid', reportLimitCheck.message)
  const budget = args?.budget
  const tokenLimit = budget !== null && typeof budget === 'object' ? budget.token_limit : undefined
  if (budget === undefined || budget === null || typeof budget !== 'object' ||
      !Number.isInteger(tokenLimit) || tokenLimit < 1 || tokenLimit > BUDGET_TOKEN_LIMIT_MAX) {
    add('budget-invalid',
      `\`budget\` is required: { token_limit } positive integer 1..${BUDGET_TOKEN_LIMIT_MAX} (no default). Nothing was created or dispatched.`)
  }
  const deadlineMs = args?.deadlineMs
  if (typeof deadlineMs !== 'number' || !Number.isFinite(deadlineMs) || deadlineMs < 1) {
    add('deadline-required', '`deadlineMs` is required: a positive number of milliseconds (no default; below 60000 becomes 60000). Nothing was created or dispatched.')
  }
  const modelIndex = args?.model_index
  if (!Number.isInteger(modelIndex) || modelIndex < 1) {
    add('model-index-required', '`model_index` is required: a 1-based integer from the Model pool in the roster (no default). Nothing was created or dispatched.')
  }
  if (args?.reasoning_effort !== undefined && (typeof args.reasoning_effort !== 'string' || args.reasoning_effort.trim() === '')) {
    add('reasoning-effort-invalid', '`reasoning_effort` must be a non-empty effort id from the model\'s `efforts=` list, or omitted for a single/no-effort model. Nothing was created or dispatched.')
  }
  const hasToolsSel = hasSelection(args?.tools)
  const hasToolsField = args?.tools !== undefined
  const hasSkillsField = args?.skills !== undefined
  if (reuseGiven && !reuseValid) {
    add('reuse-worker-invalid',
      '`reuse_worker` must be an existing worker id: the full childSessionId (UUID) or its 8-char id8 prefix. ' +
      'For a NEW worker omit `reuse_worker` and pass `tools`; pass `reuse_worker` only to reuse a valid worker id. ' +
      'Sentinels such as "no"/"false"/"none"/"yes"/"0"/"null"/"undefined"/"new" and empty/all-zero ids such as "00000000" are refused. Nothing was created or dispatched.')
  }
  if (reuseGiven && (hasToolsField || hasSkillsField)) {
    const keepTools = hasToolsField
    template = keepTools ? START_TASK_TEMPLATE_NEW : START_TASK_TEMPLATE_REUSE
    add('dispatch-choice-conflict',
      keepTools
        ? 'Pass either `reuse_worker` or `tools`/`skills`, not both: delete `reuse_worker` to keep `tools` (new worker); with `reuse_worker` omit `tools`/`skills` (the reused worker keeps its frozen mode). Nothing was created or dispatched.'
        : 'Pass either `reuse_worker` or `tools`/`skills`, not both: delete `tools`/`skills` to keep `reuse_worker` (the reused worker keeps its frozen mode). Nothing was created or dispatched.')
  } else if (!reuseGiven && !hasToolsSel) {
    add('tool-selection-required',
      '`tools` is required for a new worker: pass non-empty `tools.indices` from the numbered roster (or pass `reuse_worker` to reuse an idle/finished worker). `skills` is optional. Nothing was created or dispatched.')
  }
  if (issues.length > 0) return { ok: false, issues, template }
  return {
    ok: true,
    issues: [],
    template,
    values: {
      item: itemsCheck.items[0],
      brief,
      requirementRow,
      reportLimit: reportLimitCheck.value,
      reuse,
    },
  }
}

/**
 * 失败回滚：撤销 `blackpig_start_task` 在派发前建出的任务条目、需求子项与报告上限。
 * 只回滚本次建出的登记，不碰 worker（失败的派发路径不新建 worker）。
 *
 * @param sessionId - 调用方会话 id。
 * @param taskId - 本次创建的 `q<n>`。
 * @param requirementId - 本次挂接的 `r<n>`。
 * @returns 被回滚的 taskId。
 */
export function rollbackNewTask(sessionId, taskId, requirementId = '') {
  const task = typeof taskId === 'string' ? taskId : ''
  if (typeof sessionId !== 'string' || sessionId === '' || task === '') return task
  try {
    const bucket = taskListOf(sessionId)
    if (bucket !== undefined && Array.isArray(bucket.items)) {
      const index = bucket.items.findIndex((item) => String(item?.id ?? '') === task)
      if (index !== -1) bucket.items.splice(index, 1)
    }
    clearIdleCheckReminder(sessionId)
  } catch { /* 回滚失败不掩盖原始派发错误 */ }
  try {
    reportLimitsState().delete(sessionId + '\n' + task)
  } catch { /* ignore */ }
  try {
    const rows = requirementsOf(sessionId)
    const rid = typeof requirementId === 'string' ? requirementId : ''
    const index = rows.findIndex((row) => String(row?.id ?? '') === rid)
    if (index !== -1 && Array.isArray(rows[index].children) && rows[index].children.includes(task)) {
      const updated = {
        ...rows[index],
        children: rows[index].children.filter((id) => id !== task),
        updatedAt: Date.now(),
      }
      saveRequirements(sessionId, [...rows.slice(0, index), updated, ...rows.slice(index + 1)])
    }
  } catch { /* ignore */ }
  return task
}

/** Normalize task text for duplicate detection (case/whitespace-insensitive). */
function normalizeTaskText(text) {
  return String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Whether two task texts are the same or near-identical (equality, containment, or bigram overlap >= 0.6). */
function similarTaskText(a, b) {
  const x = normalizeTaskText(a)
  const y = normalizeTaskText(b)
  if (x === '' || y === '') return false
  if (x === y) return true
  if (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))) return true
  if (x.length < 2 || y.length < 2) return false
  const grams = (s) => {
    const set = new Set()
    for (let i = 0; i + 1 < s.length; i += 1) set.add(s.slice(i, i + 2))
    return set
  }
  const gx = grams(x)
  const gy = grams(y)
  let hit = 0
  for (const g of gx) if (gy.has(g)) hit += 1
  return (hit * 2) / (gx.size + gy.size) >= 0.6
}

/**
 * Reminder lines for blackpig_start_task: same/near-identical text, or a recently
 * budget-dropped task, under the same requirement. Never refuses the call.
 */
function startTaskReuseReminders(priorItems, requirementId, text) {
  const lines = []
  const now = Date.now()
  const recentMs = 60 * 60 * 1000
  for (const item of priorItems) {
    if (item === null || typeof item !== 'object') continue
    const id = typeof item.id === 'string' ? item.id : ''
    if (id === '') continue
    if (similarTaskText(item.text, text)) {
      lines.push(`[NOTE] task ${id} under ${requirementId} already has the same/near-identical text — prefer reuse_worker (or continue that worker) instead of duplicating it.`)
      continue
    }
    if (item.status !== 'dropped') continue
    const updatedAt = Number.isFinite(item.updatedAt) ? item.updatedAt : 0
    if (updatedAt > 0 && now - updatedAt > recentMs) continue
    const noteText = String(item.note ?? '')
    const workers = Array.isArray(item.workers) ? item.workers : []
    const budgetDrop = /budget|over.?limit|100%|token/i.test(noteText) ||
      workers.some((w) => w?.budget?.status === 'over-limit')
    if (!budgetDrop) continue
    lines.push(`[NOTE] task ${id} under ${requirementId} was recently dropped for budget — reuse its worker (reuse_worker) or give enough budget; do not redo finished work.`)
  }
  return lines
}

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
      description: START_TOOL_DESCRIPTION,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 1,
            description: 'REQUIRED: exactly one `{ text }` entry (one-line task). The system assigns its id `q<n>` and shows it on the panel; the receipt returns that id. Do not pass id/task.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                text: { type: 'string', description: 'The task in one line.' },
              },
              required: ['text'],
            },
          },
          tools: {
            type: 'object',
            additionalProperties: false,
            description: 'For a new worker: non-empty numbered tools needed (indices from the roster). New dispatch: pass `tools` and omit `reuse_worker`. With `reuse_worker`: omit `tools`/`skills`; passing both is refused `dispatch-choice-conflict`.',
            properties: {
              indices: { type: 'array', items: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'string', pattern: '^[sS]?[0-9]+$' }] } },
              names: { type: 'array', items: { type: 'string' } },
            },
          },
          skills: {
            type: 'object',
            additionalProperties: false,
            description: 'Optional numbered skills for a new worker; empty indices/names do not count. With `reuse_worker`: omit.',
            properties: {
              indices: { type: 'array', items: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'string', pattern: '^[sS]?[0-9]+$' }] } },
              names: { type: 'array', items: { type: 'string' } },
            },
          },
          brief: {
            type: 'string',
            description: 'REQUIRED self-contained brief with three sections: `TASK:` what to do; `INPUT:` one absolute path per line, or `none` — the worker reads them, not you; `OUT:` pick one before dispatch — action only (≤3 lines), conclusion only (≤report_limit.max_lines lines + evidence), or relay (write to a temp area it owns; report only the path + ≤5-line summary); precise and verifiable, ask for no more. On the last hop, have the temp files sent to the Recycle Bin and report whether recycled; formal artifacts go to the formal directory. If the findings should outlive the worker, have it write the full report to a file and cite the path in OUT; remove the file when the task ends. The worker cannot see this conversation. Missing sections → `brief-not-structured`; unparsable INPUT → `input-paths-unparseable`; both errors include a copyable template.',
          },
          report_limit: {
            type: 'object',
            additionalProperties: false,
            required: ['max_lines', 'max_chars'],
            description: 'REQUIRED: `{ max_lines, max_chars }` positive integers (no default); set it per task — e.g. relay 5–10 lines/600–1000 chars (example only); the worker gets a REPORT LIMIT line in its task text.',
            properties: {
              max_lines: { type: 'integer', minimum: 1 },
              max_chars: { type: 'integer', minimum: 1 },
            },
          },
          budget: {
            type: 'object',
            additionalProperties: false,
            required: ['token_limit'],
            description: 'REQUIRED: `{ token_limit }` positive integer (no default); soft limit: at 100% the next tool call is blocked (never interrupts/truncates; alert after 60s).',
            properties: {
              token_limit: { type: 'integer', minimum: 1, maximum: BUDGET_TOKEN_LIMIT_MAX },
            },
          },
          deadlineMs: {
            type: 'number',
            minimum: 1,
            description: 'REQUIRED: positive ms deadline (no default); values below 60000 become 60000. Timeout marks `timeout`, notifies once, and never stops the worker.',
          },
          reasoning_effort: {
            type: 'string',
            description: 'Conditional: REQUIRED when the selected model exposes several efforts; omit only for single/no-effort models. Must not exceed the user\'s per-model `ceiling=`; never auto-raised.',
          },
          requirement: {
            type: 'string',
            description: 'REQUIRED: the open/working requirement `r<n>` this task belongs to (pass it explicitly; there is no auto-pick). Missing → refused `requirement-required` with the open ids listed; unknown → `requirement-unknown`; done/blocked → `requirement-closed`. Create one with `blackpig_requirement({ text })`.',
          },
          model_index: {
            type: 'integer',
            minimum: 1,
            description: 'REQUIRED: 1-based index in the Model pool shown in the roster (no default); invalid/missing is refused before side effects.',
          },
          reuse_worker: {
            type: 'string',
            // 与 isValidWorkerId 的 trim 口径一致：两侧空白允许（处理层会 trim），全零 id 仍拒。
            pattern: '^\\s*(?!00000000\\s*$)(?!00000000-0000-0000-0000-000000000000\\s*$)(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8})\\s*$',
            description: 'Alternative to `tools`: reuse an idle/finished worker (childSessionId or unique id8 prefix) for this new task. New dispatch: pass `tools`, omit `reuse_worker`. Reuse: pass only `reuse_worker`, omit `tools`/`skills`. Non-compliant: both `tools` and `reuse_worker` (refused `dispatch-choice-conflict`); empty or all-zero `reuse_worker` such as ""/"00000000"/"00000000-0000-0000-0000-000000000000" (refused `reuse-worker-invalid`). A live running worker is refused with `worker-busy`, a worker with an unfinished task with `worker-has-open-task`; both have zero side effects. The reused worker keeps its frozen mode. Accepts ONLY a valid worker id: the full childSessionId (UUID) or its 8-char id8 prefix; for a NEW worker omit `reuse_worker` and pass `tools`; sentinels such as "no"/"false"/"none"/"yes"/"0"/"null"/"undefined"/"new" are refused with `reuse-worker-invalid` and zero side effects.',
          },
        },
        required: ['items', 'brief', 'requirement', 'report_limit', 'budget', 'deadlineMs', 'model_index'],
        oneOf: [{ required: ['tools'] }, { required: ['reuse_worker'] }],
      },
      output: {
        schema: OUTPUT_SCHEMA,
        render: (renderArgs, renderValue) => render(renderArgs, renderValue),
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        const sessionId = sessionIdOfAgent(exec?.agent)
        // 一次收集全部缺失 / 非法项；校验失败直接抛出（宿主收成 isError=true），此时零副作用。
        const check = validateStartTaskArgs(args, sessionId, warn)
        if (check.ok !== true) {
          const detail = check.issues.map((issue) => `- [${issue.code}] ${issue.message}`).join('\n')
          throw new Error(
            `${check.issues[0].code}: Nothing was created or dispatched. Fix every item below and resend:\n${detail}\n` +
              `Template (copy, fill every field): ${check.template}`,
          )
        }
        const { item, brief, requirementRow, reportLimit, reuse } = check.values
        const priorItems = (taskListOf(sessionId)?.items ?? [])
          .filter((candidate) => candidate !== null && typeof candidate === 'object' && candidate.parent === requirementRow.id)
        // 系统分配唯一任务编号 q<n>（会话内自增）；它是条目 id、台账 task 键、后续 send 绑定的唯一身份。
        const taskId = nextQuestionId(sessionId)
        let listReceipt
        let dispatch
        try {
          const itemsToApply = [{ id: taskId, task: taskId, text: item.text }]
          const originRequest = latestHumanRequestOf(exec)
          listReceipt = applyNewItems(sessionId, itemsToApply, currentTurnOf(exec), { request: originRequest, warn, agents: agentsServiceOf(ctx) })
          // 归属：R.children + 任务项 parent 字段（面板现算子任务列表用 parent）。
          try {
            const bucketAfter = taskListOf(sessionId)
            const taskItem = Array.isArray(bucketAfter?.items)
              ? bucketAfter.items.find((candidate) => String(candidate?.id ?? '') === taskId)
              : undefined
            if (taskItem !== undefined && taskItem !== null) taskItem.parent = requirementRow.id
            attachRequirementChild(sessionId, requirementRow.id, taskId, { warn })
          } catch { /* 归属写失败不影响派活 */ }
          setTaskReportLimit(sessionId, taskId, reportLimit)
          dispatch = await startTaskThroughRoster({
            tools: args?.tools,
            skills: args?.skills,
            brief: `${brief}\n\n${reportLimitLine(reportLimit)}`,
            task: taskId,
            question: taskId,
            deadlineMs: args?.deadlineMs,
            budget: args?.budget,
            reasoning_effort: args?.reasoning_effort,
            model_index: args?.model_index,
            reuse_worker: reuse,
            // q55：需求归属随派活台账持久化（重启后恢复 parent，不丢归属）。
            requirement: requirementRow.id,
          }, exec)
        } catch (error) {
          // 建条目之后才抛的错：先撤销 q / R.children / report limit，再把错误抛给宿主（isError=true）。
          rollbackNewTask(sessionId, taskId, requirementRow.id)
          throw error instanceof Error ? error : new Error(String(error))
        }
        if (dispatch === null || typeof dispatch !== 'object' || dispatch.ok !== true) {
          // 后期派发失败（如 reuse-mode-unknown / worker-busy / reuse-send-failed）：q 不留痕，按校验失败风格抛出。
          rollbackNewTask(sessionId, taskId, requirementRow.id)
          const reason = typeof dispatch?.reason === 'string' && dispatch.reason !== '' ? dispatch.reason : 'dispatch-failed'
          const message = typeof dispatch?.message === 'string' && dispatch.message !== '' ? dispatch.message : 'Nothing was dispatched.'
          const nextAction = typeof dispatch?.nextAction === 'string' && dispatch.nextAction !== '' ? `\nNext: ${dispatch.nextAction}` : ''
          throw new Error(`${reason}: ${message}${nextAction}`)
        }
        const dispatchOut = { ...dispatch }
        if (typeof dispatchOut.childSessionId === 'string' && dispatchOut.childSessionId !== '') {
          setChildReportLimit(dispatchOut.childSessionId, reportLimit)
        }
        delete dispatchOut.presetId
        delete dispatchOut.control
        const lines = []
        if (listReceipt?.message !== undefined) lines.push(String(listReceipt.message))
        lines.push(`Task ${taskId} created.`)
        if (dispatchOut.message !== undefined) lines.push(String(dispatchOut.message))
        if (dispatchOut.ok === true && listReceipt?.ok !== false) {
          for (const reminder of startTaskReuseReminders(priorItems, requirementRow.id, item.text)) lines.push(reminder)
        }
        return {
          ...(listReceipt ?? {}),
          ...dispatchOut,
          ok: dispatchOut.ok === true && listReceipt?.ok !== false,
          message: lines.join('\n'),
          ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId } : {}),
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
            description: 'One or more `{ id, status, note? }`.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', description: 'The task id `q<n>` (not an agent_id/childSessionId).' },
                status: {
                  type: 'string',
                  enum: [...TASK_STATUSES],
                  description: TASK_STATUSES.join(' | ') + '.',
                },
                note: { type: 'string', description: 'One-line reason; required for `deferred`, optional for other statuses.' },
              },
              required: ['id', 'status'],
            },
          },
          detail: {
            type: 'boolean',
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
          return applyUpdates(sessionIdOfAgent(exec?.agent), validated.updates, currentTurnOf(exec), { detail: args?.detail === true, warn, agents: agentsServiceOf(ctx) })
        } catch (error) {
          return refuse('tool-failed', `${PROGRESS_UPDATE_TOOL} failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    })
  } catch (error) {
    warn(`registering "${PROGRESS_UPDATE_TOOL}" failed: ${error instanceof Error ? error.message : String(error)} — only the new-list tool is available`)
  }

  try {
    ctx.tools.register({
      name: REQUIREMENT_TOOL,
      description:
        'Restate a user requirement as the root of the work. Two mutually exclusive forms — do not mix them. ' +
        'CREATE: `{ "text": "<one line>" }` (text only; do not pass id/status) creates `r<n>` with status `open`, e.g. ' +
        '`blackpig_requirement({"text":"Refactor the parser"})` → `Requirement r5 created.` ' +
        'UPDATE: `{ "id": "r<n>", "status": "open|working|done|blocked", "note": "<optional>" }` (`status` required, `note` optional), e.g. ' +
        '`blackpig_requirement({"id":"r5","status":"working"})` → `Requirement r5 is now working.` ' +
        'To finish: `blackpig_requirement({"id":"r5","status":"done"})` → `Requirement r5 is now done.` ' +
        'Mixing `text` with `id`/`status` is refused (`requirement-mode-conflict`): create with `{ text }`, update with `{ id, status }`. ' +
        'Errors list all problems at once with a template and change nothing. ' +
        'Every `blackpig_start_task` needs an open/working `requirement` r<n>.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        oneOf: [
          { required: ['text'] },
          { required: ['id', 'status'] },
        ],
        properties: {
          text: { type: 'string', description: 'New requirement in one line; creates `r<n>` with status `open`.' },
          id: { type: 'string', description: 'Existing requirement id `r<n>` to update (e.g. `r3`).' },
          status: { type: 'string', enum: [...REQUIREMENT_STATUSES], description: 'New status for `id`: open | working | done | blocked.' },
          note: { type: 'string', description: 'Optional one-line note stored with the status change.' },
        },
        required: [],
      },
      output: {
        schema: OUTPUT_SCHEMA,
        render: (renderArgs, renderValue) => render(renderArgs, renderValue),
      },
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        try {
          const sessionId = sessionIdOfAgent(exec?.agent)
          const id = typeof args?.id === 'string' ? args.id.trim() : ''
          const text = typeof args?.text === 'string' ? args.text.trim() : ''
          const status = typeof args?.status === 'string' ? args.status.trim() : ''
          const note = typeof args?.note === 'string' ? args.note : ''
          const templateCreate = '{"text":"<one-line requirement>"}'
          const templateUpdate = '{"id":"r1","status":"working","note":"<optional>"}'
          if (text !== '' && (id !== '' || status !== '' || note.trim() !== '')) {
            return refuse(
              'requirement-mode-conflict',
              `Do not mix create and update: CREATE uses { "text": "<one line>" } only (no id/status/note); ` +
                `UPDATE uses { "id": "r<n>", "status": "open|working|done|blocked", "note"? }. Nothing was created or changed. ` +
                `Template — create: ${templateCreate} ; update: ${templateUpdate}`,
              { template: templateCreate },
            )
          }
          if (id !== '' || status !== '' || note.trim() !== '') {
            const missing = []
            if (id === '') missing.push('id (r<n>)')
            if (status === '') missing.push('status (open|working|done|blocked)')
            if (missing.length > 0) {
              return refuse(
                'requirement-id-required',
                `Update form requires ${missing.join(' and ')}. Nothing was changed. ` +
                  `Update: ${templateUpdate} ; create: ${templateCreate}`,
                { template: templateUpdate },
              )
            }
            return updateRequirementStatus(sessionId, { id, status, note }, { warn })
          }
          if (text === '') {
            return refuse(
              'requirement-text-required',
              `Pass { "text": "<one line>" } to create a requirement r<n>, or { "id": "r<n>", "status": "..." } to update one. ` +
                `Nothing was created. Template — create: ${templateCreate}`,
              { template: templateCreate },
            )
          }
          return createRequirement(sessionId, text, { warn })
        } catch (error) {
          return refuse('tool-failed', `${REQUIREMENT_TOOL} failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    })
  } catch (error) {
    warn(`registering "${REQUIREMENT_TOOL}" failed: ${error instanceof Error ? error.message : String(error)} — requirement tracking stays inert`)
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
export function applyNewItems(sessionId, items, turn, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return refuse('no-session', 'This tool needs a calling Agent (exec.agent was undefined), so no list can be stored.')
  }
  // 重启后的最小恢复：本会话还没有内存桶时，先从磁盘台账把「还在飞的 worker」接回来。
  // 已有桶一律不动（恢复只发生一次）；没有可恢复项时不建桶，行为与改前完全一致。
  let bucketBefore = taskListOf(sessionId)
  if (bucketBefore === undefined) {
    try {
      bucketBefore = recoverTaskListFromLedger(sessionId, { warn: options?.warn, agents: options?.agents })
    } catch {
      bucketBefore = undefined
    }
  }
  // 刷新路径同样核对 live：已不活的 running worker 自动降级，避免清单继续显示 running。
  if (bucketBefore !== undefined) {
    try { reconcileLiveWorkers(sessionId, { agents: options?.agents, turn, warn: options?.warn }) } catch { /* live 不可得时不动 */ }
  }
  const existing = bucketBefore?.items ?? []
  const merged = mergeItems(existing, items, options)
  const bucket = ensureBucket(sessionId, turn)
  bucket.items = merged.items
  // 清单已经变化：旧的 [IDLE-CHECK] 快照不再代表现状，立即撤下（新的会在下一轮再判）。
  clearIdleCheckReminder(sessionId)
  // 首次出现回合：`open` 超时判据的起点（老状态缺这个字段时，`staleOpenLine` 会补记）。
  const seenTurn = typeof turn === 'number' && Number.isFinite(turn) ? turn : turnOfSession(sessionId)
  if (typeof turn === 'number' && Number.isFinite(turn)) noteSessionTurn(sessionId, turn)
  for (const item of bucket.items) {
    if (item === null || typeof item !== 'object') continue
    if (item.firstSeenTurn === undefined && typeof seenTurn === 'number' && Number.isFinite(seenTurn)) {
      item.firstSeenTurn = seenTurn
    }
  }
  // 闸门判据只在「时间」或「回合」推进时写回 turn —— 同回合的纯合并不该刷新 turn 冒充「本回合已整理」。
  const gateSatisfiedBefore = bucket.turn === turn && merged.items.some((item) => item?.status !== 'dropped')
  const itemsChanged = merged.added.length > 0 || merged.updated.length > 0
  if (!gateSatisfiedBefore && itemsChanged) stampTurn(bucket, turn)
  // item5（2026-12-17 agent-17）：默认只回「本次新增 / 改写的变化 + 仍未完成 + 异常」。
  // 全部已完项不再每轮倒一遍；需要完整清单（含哪些 kept）显式传 detail:true 才给。
  const detail = options?.detail === true
  const changedIds = new Set([...merged.added, ...merged.updated])
  const visible = detail ? bucket.items : bucket.items.filter((it) => changedIds.has(String(it.id)) || itemUnfinished(it))
  const hiddenCompleted = bucket.items.length - visible.length
  const parts = []
  parts.push(`${merged.items.length} item(s) in this turn's list (${merged.added.length} new, ${merged.updated.length} overwritten).`)
  if (detail && merged.kept.length > 0) {
    parts.push(`Kept ${merged.kept.length} existing item(s) this call did not mention: omission never removes entries.`)
  }
  if (!detail && merged.kept.length > 0) parts.push(`${merged.kept.length} existing item(s) omitted from this call are kept.`)
  if (hiddenCompleted > 0) parts.push(`${hiddenCompleted} already completed item(s) unchanged: pass detail:true for the full list.`)
  return {
    ok: true,
    message: parts.join(' '),
    sessionId,
    items: toOutputItems(visible),
    counts: countsOf(bucket.items),
    ...detail && merged.kept.length > 0 ? { kept: merged.kept } : {},
  }
}

/** 插件名（Cordis 诊断用）。 */
export const name = 'blackpig-task-list'

/**
 * 订阅回合开始：每个新回合重算一次待齐 / 超时未派活提醒。
 *
 * 为什么必须挂在回合上：`[STALE-OPEN]` 的那个条目**没有任何 worker**，
 * 看门狗的结算 / 超时路径永远不会为它调用 `pendingReminderText` —— 闹钟只能由
 * 「回合推进」来敲。这里只写快照、不注入消息；写入口与待齐提醒同一个
 * `setPendingReminder()`，同一文本 5 分钟内不重复注入（复用 `PENDING_MIN_INTERVAL_MS`）。
 *
 * @param ctx - 插件上下文。
 * @param warn - 记录器。
 */
// item2（2026-12-17 agent-17 重做）：正常 completed 后仍「任务未结、且没有任何真实等待对象」时，
// 发**一次**限定 followup 把协调者叫回来；按未决状态签名去重（不是每回合都发）。
// 无进展 ⇒ 签名不变 ⇒ 下一轮 completed 不再发（不自激循环）。
// 真实等待对象（running worker / 在跑 job / 等审批 / 待领收件箱 / 活跃或暂停 goal）
// 与明确的暂缓（deferred）或等用户（needs_user）都不唤。
// `idleWakeState: Map<sessionId, { sig, at, turn }>`。
const idleWakeState = new Map()
export const IDLE_CHECK_MARKER = '[IDLE-CHECK]'
/** 短唤醒正文（状态与下一步动作放在 `blackpig:idle-check` runtime-context 快照里，不留在永久 followup）。 */
export const IDLE_CHECK_WAKE_TEXT =
  `${IDLE_CHECK_MARKER} Unfinished items remain; no real waiting object exists. ` +
  'See blackpig:idle-check; act this turn.'
/** sessionId -> 最近一个正常 completed 的回合号（等待 status 回落 idle 后判）。 */
const pendingIdleCheck = new Map()
/** 哪些条目算「未结」：不是 answered / dropped。 */
function itemUnfinished(item) {
  return item !== null && typeof item === 'object' && item.status !== 'answered' && item.status !== 'dropped'
}
/** 明确让「不必自唤」的条目状态（暂缓 / 等用户）。`open` 不再算：没人派的未结题正该叫回。 */
function itemExplicitlyWaiting(item) {
  return item?.status === 'needs_user' || item?.status === 'deferred'
}
/** 一个会话当前有没有真实在跑的等待对象（不把 `open` 当等待对象）。 */
function waitingObjectsOf(ctx, sessionId, agent) {
  const found = []
  // ① 本会话的 worker 还在跑。
  const bucket = taskListOf(sessionId)
  if (bucket !== undefined) {
    for (const item of bucket.items) {
      if (workerRunningOn(item)) found.push(`worker-running:${String(item.id)}`)
    }
  }
  // ①-b 真实运行态兜底：cold-resume（send_to_subagent 恢复为 running）后，任务清单里
  // 缓存的 worker.status 可能仍是 finished；宿主 agents 注册表里该子会话已经在跑
  // （blackpig_query({near:"*"}) 也以它为准）。以注册表真实状态算等待对象，避免误发
  // [IDLE-CHECK]；注册表读不到时只要有未结 worker 条目就按 unknown 不唤（同 ③④⑤ 原则）。
  let liveAgents
  try {
    liveAgents = ctx?.reflect?.get?.('agents', false)
    if (liveAgents === undefined || liveAgents === null) liveAgents = typeof ctx?.get === 'function' ? ctx.get('agents') : undefined
  } catch {
    liveAgents = undefined
  }
  const itemsWithWorkers = (bucket?.items ?? []).filter((item) => itemUnfinished(item) && (
    (Array.isArray(item.workers) && item.workers.length > 0)
    || (typeof item.worker === 'string' && item.worker !== '')
  ))
  if (liveAgents !== undefined && liveAgents !== null && typeof liveAgents.get === 'function') {
    for (const item of itemsWithWorkers) {
      for (const worker of Array.isArray(item.workers) ? item.workers : []) {
        const childId = typeof worker?.childSessionId === 'string' ? worker.childSessionId : ''
        if (childId === '') continue
        let live
        try { live = liveAgents.get(childId) } catch { continue }
        if (live === undefined || live === null) continue
        const liveStatus = typeof live.status === 'string' ? live.status : ''
        const fiberState = typeof live?.fiber?.state === 'string' ? live.fiber.state : ''
        if (liveStatus === 'running' || fiberState === 'running') {
          found.push(`worker-live-running:${String(item.id)}:${childId.slice(0, 8)}`)
        }
      }
    }
  } else if (itemsWithWorkers.length > 0) {
    found.push('workers-unknown')
  }
  // ①-c 树内任意 live running worker 都算真实等待对象（不只本会话未结条目绑定的）：
  // send 后续派活会重新拉起挂在 answered/dropped 任务名下的 worker，它在宿主里 running
  // 就说明树里还有活干，此时不能发 [IDLE-CHECK]。沿 session.header.parentSession 上溯。
  if (liveAgents !== undefined && liveAgents !== null && typeof liveAgents.get === 'function') {
    try {
      const all = typeof liveAgents.list === 'function' ? liveAgents.list() : []
      for (const live of Array.isArray(all) ? all : []) {
        if (live === null || typeof live !== 'object') continue
        const liveStatus = typeof live.status === 'string' ? live.status : ''
        const fiberState = typeof live?.fiber?.state === 'string' ? live.fiber.state : ''
        if (liveStatus !== 'running' && fiberState !== 'running') continue
        let node = live
        for (let depth = 0; depth < 32 && node !== null && typeof node === 'object'; depth += 1) {
          const header = node?.session?.header ?? {}
          const parentId = typeof header.parentSession === 'string' ? header.parentSession : ''
          if (parentId === '') break
          if (parentId === sessionId) {
            found.push(`worker-tree-running:${String(live.id ?? header.id ?? '?').slice(0, 8)}`)
            break
          }
          let parentAgent
          try { parentAgent = liveAgents.get(parentId) } catch { parentAgent = undefined }
          if (parentAgent === undefined || parentAgent === null) break
          node = parentAgent
        }
      }
    } catch {
      found.push('workers-unknown')
    }
  }
  // ② 收件箱里还有没被领取的消息：宿主自己会唤醒，不需要再发一条。
  try {
    const inbox = agent?.inbox
    if (inbox !== undefined && inbox !== null) {
      const pending = (Array.isArray(inbox.nextStep) ? inbox.nextStep.length : 0) + (Array.isArray(inbox.nextTurn) ? inbox.nextTurn.length : 0)
      if (pending > 0 || inbox.hasPending === true) found.push(`inbox-pending:${pending}`)
    }
  } catch {
    found.push('inbox-unknown')
  }
  // ③ 在跑的后台 job（与 watchdog 同一判据：owner === 本会话，status running/stopping）。
  try {
    const jobs = ctx?.reflect?.get?.('jobs', false)
    if (jobs !== undefined && jobs !== null && typeof jobs.list === 'function') {
      const views = jobs.list(sessionId)
      if (Array.isArray(views)) {
        for (const view of views) {
          const owner = typeof view?.owner === 'string' ? view.owner : view?.owner?.id
          if (owner !== sessionId) continue
          if (view?.status === 'running' || view?.status === 'stopping') found.push(`job-running:${String(view?.id ?? view?.jobId ?? '?').slice(0, 8)}`)
        }
      } else {
        found.push('jobs-unknown')
      }
    }
  } catch {
    found.push('jobs-unknown')
  }
  // ④ 等一张审批卡（watchdog 同款表）。
  try {
    for (const key of ['dsh-multitask:approval-wait:v1']) {
      const table = globalThis[key]
      if (table instanceof Map) {
        const entry = table.get(sessionId)
        if (entry !== null && typeof entry === 'object' && typeof entry.n === 'number' && entry.n > 0) found.push('approval-waiting')
      }
    }
  } catch {
    // 审批表**存在但读失败了**：这跟「没有审批表」不同，不能当作没人等审批。
    // 2026-12-17 集成补遗（agent-17）：读失败如果是审批在飞，放行就会多唤一条
    // IDLE-CHECK，和真实审批唤醒打架。和 jobs/goals/inbox 的读失败一样按
    // 「有未知等待对象」处理：这一轮不唤，等读取恢复后自然再判。
    found.push('approval-unknown')
  }
  // ⑤ 当前 goal 的 phase：active（自动 round driver 会续）或 paused/blocked（用户暂停 / 卡住）都不唤。
  try {
    const goals = ctx?.reflect?.get?.('goals', false)
    if (goals !== undefined && goals !== null && typeof goals.get === 'function') {
      const goal = goals.get(agent)
      if (goal !== undefined && goal !== null) {
        if (goal.phase === 'active' || goal.activation === 'armed') found.push(`goal-active:${String(goal.id ?? '')}`)
        else if (goal.phase === 'paused' || goal.phase === 'blocked') found.push(`goal-${goal.phase}`)
      }
    }
  } catch {
    found.push('goal-unknown')
  }
  return found
}
/**
 * 未决状态签名：只取「哪些题 / 什么状态 / worker 什么状态 / 暂缓在等什么」这些
 * 离散事实，不含时间戳与耗时；状态不变 ⇒ 签名相同 ⇒ 同一个去重键。
 */
export function idleWakeSignature(sessionId, items) {
  const rows = []
  for (const item of Array.isArray(items) ? items : []) {
    if (!itemUnfinished(item)) continue
    const workers = (Array.isArray(item.workers) ? item.workers : []).map((w) => `${String(w?.childSessionId ?? '').slice(0, 8)}:${String(w?.status ?? '')}:${String(w?.roundId ?? '')}`).join('|')
    rows.push(`${String(item.id)}:${String(item.status)}:${workers}:${String(item.note ?? '')}`)
  }
  rows.sort()
  return createHash('sha256').update(sessionId + '\n' + rows.join('\n'), 'utf8').digest('hex').slice(0, 16)
}
function installStaleOpenScan(ctx, warn) {
  try {
    ctx.on('session/event', (session, event) => {
      try {
        const sessionId = session?.id
        if (typeof sessionId !== 'string' || sessionId === '') return
        // 用户新消息：该回合的 [GATE] 用「用户请求」文案；turn/end 清掉。
        if (event?.type === 'user/message') {
          try { if (humanMessageTextOf(event) !== '') markUserRequest(sessionId) } catch { /* ignore */ }
          return
        }
        // 用户回合里一旦发生工具调用，同回合后续 step 的 [GATE] 切回内部禁言文案；turn/end 清。
        if (event?.type === 'tool/call') {
          try { markTurnToolUsed(sessionId) } catch { /* ignore */ }
          return
        }
        if (event?.type === 'turn/start') {
          const turn = event?.data?.turn
          if (typeof turn !== 'number' || !Number.isFinite(turn)) return
          noteSessionTurn(sessionId, turn)
          const at = Date.now()
          setPendingReminder(sessionId, pendingReminderText(sessionId, at, turn), at)
          return
        }
        if (event?.type === 'turn/end') {
          clearUserRequest(sessionId)
          // 只有协调者 turn 正常 completed 才考虑；error 的 turn 不是「说等但没派活」。
          if (event?.data?.reason?.kind !== 'completed') return
          const turn = typeof event?.data?.turn === 'number' ? event.data.turn : turnOfSession(sessionId)
          if (typeof turn !== 'number') return
          // 实测（2026-12-17 本机 dsh-agent-loop）：`turn/end` 是同步 append 在
          // turn() 的 finally 里，此刻 agent.status 还是 running —— 紧接着 kick()
          // 才 setPhase(idle)。同步查 agent.status === 'idle' 永远不成立。
          // 故记下「这一轮正常结束了」，等 status 真回落 idle（下一 tick）再判。
          pendingIdleCheck.set(sessionId, turn)
          for (const delay of [0, 50, 300]) {
            const timer = setTimeout(() => { try { attemptIdleWake(ctx, warn, sessionId) } catch { /* warn 已记 */ } }, delay)
            timer.unref?.()
          }
        }
      } catch (error) {
        warn(`stale-open scan failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  } catch (error) {
    warn(`could not subscribe to session/event: ${error instanceof Error ? error.message : String(error)}`)
  }
  // 用户回合时序修复（q47）：agent/pre-step 早于 user/message 事件，首步渲染 [GATE] 时
  // markUserRequest 还没被调用。pre-step 的 messages 是本步输入；最后一条是真实用户消息
  // ⇒ 直接记用户回合标记（同回合后续步沿用，turn/end 清）。session/event 的 user/message
  // 标记保留：pre-step 形状拿不到时由它兜底，Map.set 幂等不重复。
  try {
    ctx.on('agent/pre-step', async (payload, next) => {
      try {
        const messages = Array.isArray(payload?.messages) ? payload.messages : []
        const last = messages.length > 0 ? messages[messages.length - 1] : undefined
        const sessionId = payload?.agent?.session?.id
        if (
          typeof sessionId === 'string' && sessionId !== ''
          && last !== null && typeof last === 'object' && last.role === 'user'
          && humanMessageTextOf({ type: 'user/message', data: last }) !== ''
        ) markUserRequest(sessionId)
      } catch { /* 判定失败不拦 pre-step */ }
      return typeof next === 'function' ? await next() : undefined
    })
  } catch (error) {
    warn(`could not subscribe to agent/pre-step: ${error instanceof Error ? error.message : String(error)}`)
  }
  // status 回落 idle 是最确定的「会话真的闲着」信号；turn/end 之后的定时重试是
  // 兜底（preset 作用域里 agent/status 是否分发取决于宿主，实测见探针）。
  try {
    ctx.on('agent/status', (payload) => {
      try {
        if (payload?.status !== 'idle') return
        const sid = payload?.agent?.session?.id ?? payload?.agent?.id
        if (typeof sid === 'string' && pendingIdleCheck.has(sid)) attemptIdleWake(ctx, warn, sid)
      } catch { /* 只读观察 */ }
    })
  } catch (error) {
    warn(`could not subscribe to agent/status: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * 空闲收尾判定（在 status === 'idle' 时调用）。幂等：同一未决签名只发一次 followup。
 * 返回 `{ woken }` 仅用于诊断。
 */
function attemptIdleWake(ctx, warn, sessionId) {
  const turn = pendingIdleCheck.get(sessionId)
  // 没挂起就只按 status idle（由 agent/status 触发）继续。
  const bucket = taskListOf(sessionId)
  if (bucket === undefined) { idleWakeState.delete(sessionId); clearIdleCheckReminder(sessionId); return false }
  const items = Array.isArray(bucket.items) ? bucket.items : []
  if (!items.some(itemUnfinished)) { idleWakeState.delete(sessionId); clearIdleCheckReminder(sessionId); return false }
  if (items.some(itemExplicitlyWaiting)) { clearIdleCheckReminder(sessionId); return false }
  const agent = (() => { try { return ctx?.reflect?.get?.('agents', false)?.get?.(sessionId) } catch { return undefined } })()
  if (agent === null || agent === undefined || typeof agent.followup !== 'function') return false
  if (agent.status !== 'idle') return false   // 还在跑：留给 agent/status=idle 或下一次定时重试
  const sig = idleWakeSignature(sessionId, items)
  // 去重先于「等待对象」检查：我们刚投递的 followup 会暂时在 inbox 里（自己唤醒
  // 自己），若把它当成真实等待对象并删掉签名，下一轮就会再发 → 自激循环。
  // 同一未决签名只发一次。
  if (idleWakeState.get(sessionId)?.sig === sig) return false
  const waiting = waitingObjectsOf(ctx, sessionId, agent)
  if (waiting.length > 0) { clearIdleCheckReminder(sessionId); return false }
  const at = Date.now()
  idleWakeState.set(sessionId, { sig, at, turn: turn ?? turnOfSession(sessionId) })
  const pending = items.filter(itemUnfinished).map((it) => `${String(it.id)} [${String(it.status)}]`).join(', ')
  try {
    setIdleCheckReminder(sessionId,
      `${IDLE_CHECK_MARKER} Unfinished: ${pending}. No waiters. Next: dispatch, mark answered, ` +
      'needs_user with reason, deferred with a named dependency, or drop. Once per state.')
      agent.followup({
        id: `bp-idle-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
        role: 'user',
        content: [{ type: 'text', text: IDLE_CHECK_WAKE_TEXT }],
        source: { kind: 'blackpig-idle-check', form: 'notice' },
      })
  } catch (error) {
    idleWakeState.delete(sessionId)
    clearIdleCheckReminder(sessionId)
    warn(`idle-check followup failed: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
  return true
}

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
  installStaleOpenScan(ctx, warn)
  // 超时通知：首次命中时用宿主 followup 唤醒协调者（去重在扫描侧；状态仍是 timeout、worker 不停止）。
  setTimeoutNotifier((sessionId, text) => {
    let agent
    try { agent = ctx?.reflect?.get?.('agents', false)?.get?.(sessionId) } catch { agent = undefined }
    if (agent === undefined || agent === null) {
      try { agent = ctx?.get?.('agents')?.get?.(sessionId) } catch { agent = undefined }
    }
    if (agent === undefined || agent === null || typeof agent.followup !== 'function') return false
    try {
      agent.followup({
        id: `bp-timeout-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
        role: 'user',
        content: [{ type: 'text', text }],
        source: { kind: 'blackpig-timeout', form: 'notice' },
      })
      return true
    } catch {
      return false
    }
  })
  // ── 问题 worker 超时扫描定时器：task-list 是唯一所有者 ──
  // 放在这里是为了「进程一起来就有周期扫描」，而**不**依赖看门狗那一行是否装上 /
  // 是否 apply 成功 / `ctx.effect` 是否注册成功。`ensure` 幂等（全局单槽），所以
  // 看门狗、worker 登记、恢复路径再调用都不会叠出第二个 timer。
  try {
    ensureQuestionTimeoutSweep(undefined, { warn: listWarn(ctx), owner: 'task-list' })
  } catch (error) {
    warn(`starting the question timeout sweep timer failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  try {
    ctx.effect(() => () => { stopQuestionTimeoutSweep('task-list') }, 'blackpig-task-list timeout sweep')
  } catch {
    // effect 不可用不清理：timer 已 unref，进程退出即消失；HMR 重装也不会叠第二个（单槽）。
  }
  // 轮次身份：宿主每次激活（新建 / 冷恢复）都发一对 start/end，带唯一 runId；
  // 只记内存供 roster/watchdog 匹配「这次报告属于哪一轮」。
  try {
    ctx.on('subagent/start', (info) => {
      try {
        const childId = typeof info?.id === 'string' ? info.id : ''
        const runId = typeof info?.runId === 'string' ? info.runId : ''
        if (childId !== '' && runId !== '') noteChildRound(childId, runId)
      } catch {
        // 记轮次失败不影响宿主事件本身。
      }
    }, { global: true })
  } catch (error) {
    warn(`could not subscribe to subagent/start: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * 更新清单项的纯逻辑。
 *
 * @param sessionId - 会话 id。
 * @param updates - 已校验的更新。
 * @param turn - 回合号。
 * @returns 回执对象。
 */
export function applyUpdates(sessionId, updates, turn, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return refuse('no-session', 'This tool needs a calling Agent (exec.agent was undefined), so no list can be stored.')
  }
  // 重启后的最小恢复（与 applyNewItems 同一个函数、同一套判据）：没有桶才恢复，
  // 没有可恢复项就照旧拒 `no-list`。
  let existing = taskListOf(sessionId)
  if (existing === undefined) {
    try {
      existing = recoverTaskListFromLedger(sessionId, { warn: options?.warn, agents: options?.agents })
    } catch {
      existing = undefined
    }
  }
  // progress_update 入口先核对 live（与 blackpig_query 同一 agents 源）：stale running 降级为
  // failed，去掉 [PENDING] running；live 不可得时不动。必须在 answered 硬闸之前做。
  if (existing !== undefined) {
    try { reconcileLiveWorkers(sessionId, { agents: options?.agents, turn, warn: options?.warn }) } catch { /* live 不可得时不动 */ }
  }
  if (existing === undefined || existing.items.length === 0) {
    return refuse(
      'no-list',
      'This session has no task list yet. Call blackpig_start_task first: it creates one task with `{ text }` and assigns its `q<n>` id, then update it with blackpig_progress_update.',
    )
  }
  if (typeof turn === 'number' && Number.isFinite(turn)) noteSessionTurn(sessionId, turn)
  const known = new Set(existing.items.map((item) => item.id))
  const unknown = updates.filter((entry) => !known.has(entry.id)).map((entry) => entry.id)
  if (unknown.length > 0) {
    return refuse(
      'unknown-id',
      `Unknown id(s) ${unknown.join(', ')}. Existing ids: ${[...known].join(', ')}. ` +
        'Re-send with those ids, or add a new one with blackpig_start_task.',
      { items: toOutputItems(existing.items) },
    )
  }
  for (const entry of updates) {
    // 「说了做、其实没派」：`open` 直接跳 `answered`，而这条从来没注册过 worker。
    // 判据看**历史**（`workers` 数组留痕），不是「现在有没有 running」。
    // M1（2026-12-15）：登记失败时 roster 把 childSessionId 写进 `lastDispatch`，
    // 那也算留痕（`itemHasWorker` 统一认）—— 否则台账写失败一次就把 `answered` 永久拒掉。
    if (entry?.status === 'answered') {
      const target = existing.items.find((candidate) => candidate?.id === entry.id)
      if (target !== undefined && target.status === 'open' && !itemHasWorker(target)) {
        return refuse(ANSWERED_WITHOUT_DISPATCH, ANSWERED_WITHOUT_DISPATCH_MESSAGE)
      }
    }
  }
  // ── 未齐不许标完成（硬闸）────────────────────────────────────────────────
  // 只拦 `answered`：问题名下还有 `running` 的 child 时，答案不可能已经齐了。
  // `failed` / `empty-report` / `timeout` 都是**已结算**状态，不拦（超时只降级）。
  // 文案必须逐个列出「还差谁 + 各自已跑多久」，否则协调者只能看到一句「卡住」。
  {
    const now = Date.now()
    // 闸门处**同步**扫一遍：定时器从未建起来 / 被清掉 / 刚重启时，过期 worker 也必须按
    // 「只降级」的既定语义处理（否则一条早就过 deadline 的 worker 会永久堵住 answered）。
    try { sweepQuestionTimeouts(now) } catch { /* sweep 自己已逐桶兜错 */ }
    const blocked = []
    for (const entry of updates) {
      if (entry?.status !== 'answered') continue
      const item = existing.items.find((candidate) => candidate?.id === entry.id)
      if (item === undefined) continue
      const workers = ensureWorkersOf(item, now)
      const running = workers.filter((worker) => worker?.status === QUESTION_WORKER_RUNNING)
      if (running.length > 0) {
        blocked.push({
          id: String(entry.id),
          running: running.map((worker) => `${String(worker.childSessionId).slice(0, 8)} ${formatWorkerElapsed(now - worker.startedAt)}`),
        })
      }
    }
    if (blocked.length > 0) {
      const detail = blocked
        .map((entry) => `task ${entry.id} still has ${entry.running.length} running worker(s): ${entry.running.join(', ')}`)
        .join('; ')
      return refuse(
        QUESTION_WORKERS_PENDING,
        `Cannot mark ${blocked.map((entry) => entry.id).join(', ')} answered yet: ${detail}. ` +
          'Wait until every worker on it settles (reported / failed / empty-report / timeout) before answering ' +
          '(question-workers-pending). ' +
          'This investigation has NOT come back. Do not answer, do not conclude, do not guess, and do not present a partial conclusion; if you are not certain, do not answer.',
        { items: toOutputItems(existing.items) },
      )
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
      // 失败闭合不变（仍然拒 checking-needs-worker）；只把「这条其实在本会话清单里登记过、
      // 台账里却查不到」的情况显式记一行：台账到 50 条上限的淘汰、或显式 CLOSE，都会走到
      // 这里，否则现场看起来只是「假 child」，看不出是台账丢账了。
      if (typeof options?.warn === 'function') {
        const knownToTaskList = new Set()
        for (const item of existing.items) {
          for (const worker of Array.isArray(item?.workers) ? item.workers : []) {
            if (typeof worker?.childSessionId === 'string' && worker.childSessionId !== '') knownToTaskList.add(worker.childSessionId)
          }
        }
        const lost = missing.filter((id) => knownToTaskList.has(id))
        if (lost.length > 0) {
          options.warn(
            `the dispatch ledger no longer lists child(ren) ${lost.map((id) => String(id).slice(0, 8)).join(', ')} that this session's ` +
              `task list has registered workers for (evicted at the ${MISSIONS_ITEMS_MAX}-entry ledger cap, or CLOSEd); ` +
              'checking stays refused fail-closed (checking-needs-worker)',
          )
        }
      }
      return refuse(
        'checking-needs-worker',
        `childSessionId ${missing.join(', ')} is not in this conversation's dispatch ledger, i.e. no real worker (checking-needs-worker).`,
      )
    }
  }
  const bucket = ensureBucket(sessionId, turn)
  clearIdleCheckReminder(sessionId)
  const at = new Map(bucket.items.map((item, index) => [item.id, index]))
  const mutatedAt = Date.now()
  let movedCount = 0
  for (const entry of updates) {
    const index = at.get(entry.id)
    if (index === undefined) continue
    if (bucket.items[index]?.status !== entry.status) movedCount += 1
    const childSessionId = typeof entry?.childSessionId === 'string' ? entry.childSessionId.trim() : ''
    const item = bucket.items[index]
    // `checking` 仍可带 childSessionId（旧入口）：把它登记成一个 running worker，
    // 这样「answered 硬闸」对两条派活路径看到的是同一张 worker 表。该入口没有显式
    // deadlineMs，**不再补默认 10 分钟**：显式标 timeout-disabled，只保留 running 闸与提醒。
    if (childSessionId !== '') {
      const workers = ensureWorkersOf(item, mutatedAt)
      let worker = workers.find((candidate) => candidate?.childSessionId === childSessionId)
      if (worker === undefined) {
        worker = {
          childSessionId,
          status: QUESTION_WORKER_RUNNING,
          startedAt: mutatedAt,
          timeoutDisabled: true,
          ...roundIdOfChild(childSessionId) === undefined ? {} : { roundId: roundIdOfChild(childSessionId) },
        }
        workers.push(worker)
        armQuestionTimeoutSweep()
      }
      // 手动重复 checking 只保证「条目在册」：已存在的 worker 一律不改状态、
      // 不刷新 startedAt/deadlineAt、不删 settledAt。只有真实派活/真正 accepted
      // 的续跑才开新轮（registerQuestionWorker / reactivateQuestionWorkersForChild）。
    }
    bucket.items[index] = {
      ...item,
      status: entry.status,
      ...entry.note === undefined ? {} : { note: entry.note },
      updatedAt: mutatedAt,
    }
  }
  // answered / dropped 是终态：收束关联 mission 台账条目（按条目的 durable task slug）。
  for (const entry of updates) {
    if (entry?.status !== 'answered' && entry?.status !== 'dropped') continue
    const item = bucket.items.find((candidate) => candidate?.id === entry.id)
    const slug = typeof item?.task === 'string' ? item.task.trim() : ''
    if (slug === '') continue
    try {
      closeMission(sessionId, slug, typeof options?.warn === 'function' ? options.warn : undefined)
    } catch {
      // 台账收束失败不阻断状态更新：状态已写入清单。
    }
  }
  // 只有状态真的变了才推进回合号（原样重发同一条状态不算「本回合整理过清单」）。
  if (movedCount > 0) stampTurn(bucket, turn)
  // 问题维度：回答 / 丢弃后立刻重算待齐提醒 —— `answered` 的条目要从快照里撤下，
  // 否则一条「0 running, 1 timeout (1m)」会在回答之后继续挂着（没有下一次结算来清它）。
  // `checking` 也要立刻重算：条目一离开 `open`，`[STALE-OPEN]` 那一行就必须消失。
  if (updates.some((entry) => entry?.status === 'answered' || entry?.status === 'dropped' || entry?.status === 'checking' ||
    entry?.status === 'deferred' || entry?.status === 'open')) {
    try {
      setPendingReminder(sessionId, pendingReminderText(sessionId, mutatedAt, turn), mutatedAt)
    } catch {
      // 提醒只是辅助信息：写不进去不影响这次状态更新。
    }
  }
  const moved = updates.map((entry) => `${entry.id}=${entry.status}`).join(', ')
  // item5（2026-12-17 agent-17）：默认只回变化 / 未完成 / 异常；完整清单要 detail:true。
  const detail = options?.detail === true
  const changedIds = new Set(updates.map((entry) => String(entry.id)))
  const visible = detail ? bucket.items : bucket.items.filter((it) => changedIds.has(String(it.id)) || itemUnfinished(it))
  const hiddenCompleted = bucket.items.length - visible.length
  return {
    ok: true,
    message: `Updated ${updates.length} item(s): ${moved}. ${bucket.items.length} item(s) in this turn's list.` +
      (hiddenCompleted > 0 ? ` ${hiddenCompleted} already completed item(s) unchanged: pass detail:true for the full list.` : ''),
    sessionId,
    items: toOutputItems(visible),
    counts: countsOf(bucket.items),
  }
}
