/**
 * blackpig-worklog — 记账员：记下每个工人**真的碰过**哪些文件。
 *
 * ── 为什么要有它（2026-11-29）──────────────────────────────────────────────
 * 上一版的复用推荐靠 `fs/observed`，只覆盖 `read` / `read_image`（约 1/3 的调用），
 * `pwsh` 里的 shell 读、`grep` / `glob` 全都不发事件 ⇒「读过」只是下界，推荐经常点不中。
 * 现在改为**从子会话事件流里取**：`session/event` 的 `tool/call` 带 `name` +
 * `arguments`（完整、不截断，含换行的 `pwsh` 命令也在），这才是「工人真实碰过什么」的
 * 一手来源。
 *
 * ── 为什么必须挂 profile 层（关键，别挪进 preset）────────────────────────────
 * `ctx.on('session/event')` 在 **profile 层（无 preset scope 标签）** 能收到子会话的
 * **全部**事件；实测 75 条事件里 10 条 `tool/call`，read/glob/grep/pwsh/write 全在。
 * 加不加 `{global: true}` **零差异**（profile 层本无标签）—— 那个选项的真实作用是
 * 穿透 preset 标签，所以本模块挂在 profile 层时不需要它，也不该依赖它。
 * 反过来，一旦塞进 preset 的 `plugins`，监听器就带上了 preset 标签，收不到别的
 * preset 派出的子会话事件 ⇒ 记账残缺。**挂载点见 `cordis.patch.yml` 里并列的第二条
 * `- insert:`。**
 *
 * ── 采什么（口径）─────────────────────────────────────────────────────────
 * 只处理 `event.type === 'tool/call'`，只记**子会话**（`session.header.origin ===
 * 'subagent'`，或 `parentSession` / `delegationDepth` 非空）—— 协调者自己的调用
 * 一条都不记（它读的是自己的上下文，不是工人的地盘）。
 *
 * 路径来源，按可信度分三档，**宁可漏、不许误报**：
 *   ① `read` / `read_image` / `write` / `edit` —— `arguments.file_path`，相对路径用
 *      `path.resolve(session.header.cwd, file_path)` 补绝对（实测 10 条 read 里有
 *      2 条是相对路径，`session.header.cwd` 在监听器内可达）；
 *   ② `grep` / `glob` —— `arguments.path`；没有 `path` 时，只在 `pattern` 本身
 *      **是路径而非通配符**（含分隔符、无 `*?[{`）时采信；否则不记；
 *   ③ `pwsh` / `bash` —— **只认显式路径**：`Get-Content X`、`Get-Content -Path X`、
 *      `Select-String -Path X`、`cat X`、`Out-File X`、`Set-Content X`、`> X`。
 *      在脚本里跑 `python x.py` / `node y.js` 一律**不猜、不记**（这是已知天花板：
 *      脚本内部读了什么，命令行上根本看不出来）。
 *
 * 记录里**只留 `name` 与路径**，不存 `arguments` 原文（避免把 brief / 命令正文写盘）。
 * 实测口径：2000 次调用 ≈ 137–225 KB。
 *
 * ── 落盘与三个上限 ────────────────────────────────────────────────────────
 * 目录 `os.homedir()/.dsh/blackpig-worklog/`（用 `os.homedir()` 解析，**不硬编码
 * 用户名、也不跟 `DSH_HOME`**：这是「这台机器上这个用户」的工人足迹，跟 profile 无关），
 * 一工人一文件 `<sha256(childId)[0:16]>.json`（一文件一记录，不是共享大 JSON ——
 * 否则每次记一条都要读整份再写回，等于把并发写冲突搬进记账员自己的存储）。
 *   · 每工人封顶 **50** 条路径（超出丢最旧的）；
 *   · 目录内最多 **2000** 个文件（超出按 `updatedAt` 最旧淘汰）；
 *   · **TTL 48 小时**未更新的记录惰性清理（**不开独立定时器**：挂在写入路径上，
 *     每小时最多扫一次）；**另外进程启动后立刻扫一次**（{@link bootSweep}）——
 *     惰性清理只在写入路径上，没有工具调用就永远不清理。
 *   · 三个数字与守卫 / 台账的同名参数收敛在 `blackpig-retention.mjs` 的 `RETAIN`。
 *   · 可选 `ctxPct`：worker 在 `agent/disposed` 那一刻由 `contextPressure` 算出的**最终**
 *     上下文占用百分比（0–100）。字段缺失 = 当时读不到投影 = **未知**，绝不当 0。
 *
 * ── 失败安全 ─────────────────────────────────────────────────────────────
 * 任何异常 catch + `warn` 后忽略 —— 这是给推荐用的旁路数据，**绝不影响宿主运行**，
 * 也不影响被记录的那次工具调用本身。`worklog: false` 可整体关闭。
 *
 * @module blackpig-mode/blackpig-worklog
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { bootSweep, RETAIN } from './blackpig-retention.mjs'

/** Cordis 插件名（loader 诊断用）。 */
export const name = 'blackpig-worklog'

/** 不依赖任何服务：只监听事件、只写自己的目录。缺服务时本来就无功能可降级。 */
export const inject = []

/** 记账目录名，落在 `os.homedir()/.dsh/` 下。 */
export const WORKLOG_DIR_NAME = 'blackpig-worklog'

/** 每个工人最多保留多少条路径（超出丢最旧的）。 */
export const WORKLOG_ITEMS_MAX = 50

/**
 * 目录内最多保留多少个记录文件（超出按 `updatedAt` 最旧淘汰）。
 *
 * 取值来自 {@link RETAIN.worklog}（`blackpig-retention.mjs` 是三处留存参数的**唯一
 * 出处**）；名字保留是因为 `verify.ps1` 与排障脚本按名字读它。
 */
export const WORKLOG_FILES_MAX = RETAIN.worklog.maxFiles

/** 记录多久没更新就算过期（48 小时）。取值同 {@link RETAIN.worklog}（不写第二遍数字）。 */
export const WORKLOG_TTL_MS = RETAIN.worklog.ttlMs

/** 惰性清理的最小间隔：一小时最多扫一次目录（不额外开定时器）。 */
export const WORKLOG_SWEEP_INTERVAL_MS = 60 * 60 * 1000

/**
 * 派发台账的跨模块键：`Map<childSessionId, { task, at }>`。
 *
 * `blackpig-roster.mjs` 派活成功时写一条，本模块读它把 `task` 标签补进记录 ——
 * 两个模块一个在 preset 层、一个在 profile 层，互相 import 会把挂载关系搞乱，
 * 所以只经 `globalThis` 上的一个 `Symbol.for` 交换这一份只读元数据。
 */
export const DISPATCH_TASK_KEY = Symbol.for('dsh-blackpig-mode:dispatch-tasks:v1')

/** 记账目录的进程内键：放过一次「已经 warn 过」的标记，避免每次调用刷屏。 */
const WARNED_KEY = Symbol.for('dsh-blackpig-mode:worklog:warned:v1')

/** `read` / `read_image` 这类「读文件」的工具名 → 记录种类。 */
const READ_TOOLS = new Set(['read', 'read_image'])

/** `write` / `edit` 这类「写文件」的工具名 → 记录种类。 */
const WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch'])

/** 路径字段的候选名（不同工具 / 不同宿主版本的字段名有出入，按序取第一个非空）。 */
const PATH_FIELDS = ['file_path', 'filePath', 'path', 'target', 'filename']

/** 看起来像通配符的字符：出现这些就不把 `pattern` 当路径。 */
const GLOB_CHARS = /[*?[\]{}]/

/** 一条 `pwsh` 命令里的显式「读文件」写法（保守集：只认列出的 cmdlet）。 */
const SHELL_READ_RES = [
  /\bGet-Content\b[^|;&\n]*?(?:-Path\s+|\s)(?:"([^"]+)"|'([^']+)'|([^\s"'|;&<>]+))/gi,
  /\bSelect-String\b[^|;&\n]*?-Path\s+(?:"([^"]+)"|'([^']+)'|([^\s"'|;&<>]+))/gi,
  /\bcat\s+(?:"([^"]+)"|'([^']+)'|([^\s"'|;&<>]+))/gi,
]

/** 一条 `pwsh` 命令里的显式「写文件」写法（保守集）。 */
const SHELL_WRITE_RES = [
  /\bOut-File\b[^|;&\n]*?(?:-FilePath\s+|-Path\s+|\s)(?:"([^"]+)"|'([^']+)'|([^\s"'|;&<>]+))/gi,
  /\bSet-Content\b[^|;&\n]*?(?:-Path\s+|\s)(?:"([^"]+)"|'([^']+)'|([^\s"'|;&<>]+))/gi,
  /(?:^|[\s;&|])>{1,2}\s*(?:"([^"]+)"|'([^']+)'|([^\s"'|;&<>]+))/g,
]

/**
 * 取一次 warn 用的 logger，并且**同样的消息只 warn 一次**（每次工具调用都刷一条
 * 会让宿主日志不可读）。
 *
 * @param ctx - 插件上下文。
 * @returns {(message: string) => void}
 */
function warnOnceFactory(ctx) {
  const bag = globalThis
  if (!(bag[WARNED_KEY] instanceof Set)) bag[WARNED_KEY] = new Set()
  const seen = bag[WARNED_KEY]
  return (message) => {
    const text = `blackpig-worklog: ${message}`
    try {
      if (seen.has(message)) return
      seen.add(message)
    } catch {
      // Set 坏了也照常 warn 一次，不因此静默。
    }
    try {
      console.warn(text)
    } catch {
      // console 不可用就放弃（不能让记账把宿主搞崩）。
    }
    try {
      ctx?.logger?.warn?.(text)
    } catch {
      // logger 抛错同样吞掉。
    }
  }
}

/**
 * 解析记账目录：`os.homedir()/.dsh/blackpig-worklog`。
 *
 * 与 `blackpig-file-guard.mjs` 的 `staleDir()` 同一条取舍：用 `os.homedir()` 而不是
 * `DSH_HOME` —— 工人足迹属于「这台机器的这个用户」，不属于某个 profile。
 *
 * @returns {string}
 */
export function worklogDir() {
  return path.join(homedir(), '.dsh', WORKLOG_DIR_NAME)
}

/**
 * 一个 childSessionId 对应的记录文件名（`sha256(id)[0:16].json`）。
 *
 * 用哈希而不是原 id：会话 id 里可能有大小写 / 长度不一，Windows 文件名也不适合直接吃；
 * 16 位十六进制（64 bit）在「一台机器几千个工人」的量级上碰撞概率可忽略。
 *
 * @param childId - 子会话 id。
 * @returns {string} 文件名；id 为空时返回空串（调用方据此放弃）。
 */
export function worklogFileName(childId) {
  if (typeof childId !== 'string' || childId === '') return ''
  try {
    return createHash('sha256').update(childId, 'utf8').digest('hex').slice(0, 16) + '.json'
  } catch {
    return ''
  }
}

/**
 * 取（或建）跨模块的派发标签表。
 *
 * @returns {Map<string, { task: string, at: number }>}
 */
function dispatchTaskState() {
  const bag = globalThis
  let current = bag[DISPATCH_TASK_KEY]
  if (!(current instanceof Map)) {
    current = new Map()
    bag[DISPATCH_TASK_KEY] = current
  }
  return current
}

/**
 * 这条事件所属的会话是不是**子会话**（工人），而不是协调者自己。
 *
 * 判据与 guard-v10 / subtalk 的 `isDelegatedChild` 同口径（四信号）：`origin === 'subagent'`、
 * `delegationDepth > 0`、`isSeeded` 取反排除、兜底的 `parentSession` 非空。
 * fork / 种子会话（`isSeeded: true` 且有 parentSession）的 parentSession 只是历史来源，
 * 它是新的一条根、不是被委派的工人 —— 不能把 fork 根的 read/write 记成工人足迹。
 * 三条都读不到就当**不是**子会话 —— 宁可少记，绝不把协调者的调用记成工人的。
 *
 * @param session - `session/event` 的第一个参数。
 * @returns {boolean}
 */
function isSubagentSession(session) {
  try {
    const header = session?.header
    if (header === undefined || header === null) return false
    if (header.origin === 'subagent') return true
    if (typeof header.delegationDepth === 'number' && header.delegationDepth > 0) return true
    // fork / 种子根会话：parentSession 只是历史来源，不是被委派的工具面。
    if (header.isSeeded === true) return false
    if (typeof header.parentSession === 'string' && header.parentSession !== '') return true
  } catch {
    // header 读抛错 ⇒ 当不是子会话（不记）。
  }
  return false
}

// ── 黑猪树守卫（2027-01 越界修复）────────────────────────────────────────────
// 本模块挂在 profile 层，`session/event` 会收到**所有** preset 的子会话事件。
// 只记「确证属于黑猪树」的工人：① 在派发台账里（黑猪 roster 派过的 childId 白名单）；
// ② 或沿 session.header.parentSession 上溯，自身/任一祖先的 preset 是
// blackpigmodel / blackpig-worker。两者都不成立（含读不到）⇒ 不写 ~/.dsh/blackpig-worklog。
const BLACKPIG_PRESET_IDS = new Set(['blackpigmodel', 'blackpig-worker'])

/** 不用 inject 的服务读取（profile 层用 ctx.get，退 ctx.reflect.get）。 */
function guardServiceOf(ctx, name) {
  try {
    const service = ctx?.get?.(name)
    if (service !== undefined && service !== null) return service
  } catch { /* 换 reflect */ }
  try {
    const service = ctx?.reflect?.get?.(name, false)
    if (service !== undefined && service !== null) return service
  } catch { /* 读不到 */ }
  return undefined
}

/** 读一个会话（session/agent 形状均可）的 preset id。 */
function guardPresetOfSession(ctx, session) {
  try {
    const presets = guardServiceOf(ctx, 'agentPresets')
    if (presets !== undefined && typeof presets.presetForSession === 'function') {
      const id = presets.presetForSession(session)
      if (typeof id === 'string' && id !== '') return id
    }
  } catch { /* header 兜底 */ }
  try {
    const id = session?.header?.agentPreset
    if (typeof id === 'string' && id !== '') return id
  } catch { /* 读不到 */ }
  return undefined
}

/**
 * 这条子会话事件是否属于黑猪树。
 * @param ctx - 插件上下文。
 * @param session - `session/event` 的第一个参数。
 * @param childId - 已取出的子会话 id。
 * @returns {boolean} 只有确证黑猪树才为 true。
 */
function isBlackpigTreeSession(ctx, session, childId) {
  // ① childId 白名单：黑猪 roster 派发时写入的派发台账（含任务名），agent/disposed 才释放。
  try {
    if (dispatchTaskState().has(childId)) return true
  } catch { /* 继续走 preset 判据 */ }
  // ② preset 判据：子会话自己或沿 parentSession 上溯的任一祖先。
  const agents = guardServiceOf(ctx, 'agents')
  let current = session
  const seen = new Set()
  for (let depth = 0; depth < 64; depth += 1) {
    let id = ''
    try {
      const raw = current?.id ?? current?.header?.id
      id = typeof raw === 'string' ? raw : ''
    } catch { id = '' }
    if (id !== '') {
      if (seen.has(id)) break
      seen.add(id)
    }
    if (BLACKPIG_PRESET_IDS.has(guardPresetOfSession(ctx, current))) return true
    let parentId = ''
    try {
      const p = current?.header?.parentSession
      parentId = typeof p === 'string' ? p : ''
    } catch { parentId = '' }
    if (parentId === '') break
    let parent
    try { parent = agents?.get?.(parentId) } catch { parent = undefined }
    if (parent === undefined || parent === null) break
    current = parent?.session ?? parent
  }
  return false
}

/**
 * 取会话 id（`session.id`，兜 `session.header.id`）。
 *
 * @param session - `session/event` 的第一个参数。
 * @returns {string} 空串表示拿不到。
 */
function sessionIdOf(session) {
  try {
    const id = session?.id
    if (typeof id === 'string' && id !== '') return id
  } catch {
    // 落到 header 再试一次。
  }
  try {
    const id = session?.header?.id
    if (typeof id === 'string' && id !== '') return id
  } catch {
    // 两次都拿不到 ⇒ 空串。
  }
  return ''
}

/**
 * 取会话的工作目录（相对路径补全用）。
 *
 * @param session - `session/event` 的第一个参数。
 * @returns {string} 空串表示拿不到（此时相对路径一律丢弃，不猜）。
 */
function cwdOf(session) {
  try {
    const cwd = session?.header?.cwd
    if (typeof cwd === 'string' && cwd !== '') return cwd
  } catch {
    // 读不到就空串。
  }
  return ''
}

/**
 * 把工具参数里的路径补成绝对路径。
 *
 * 绝对路径原样规范；相对路径只有在**知道 cwd** 时才 resolve（不知道就不记 —— 猜出来的
 * 绝对路径比没有更糟）。`resolve` 在 Windows 上产出 `\` 分隔，与包内其余路径口径一致。
 *
 * @param raw - 参数里的原始路径。
 * @param cwd - 会话 cwd（可能为空串）。
 * @returns {string} 绝对路径；无法确定时为空串。
 */
export function absolutePath(raw, cwd) {
  if (typeof raw !== 'string') return ''
  let text = raw.trim()
  if (text === '') return ''
  // 去掉包裹引号（pwsh 里常见 `"C:\a b\c.md"`）。
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim()
  }
  if (text === '' || text === '-' || text.startsWith('$') || text.startsWith('-')) return ''
  try {
    if (path.isAbsolute(text)) return path.normalize(text)
    if (cwd === '') return ''
    return path.resolve(cwd, text)
  } catch {
    return ''
  }
}

/**
 * 从工具参数对象里取第一个非空的路径字段。
 *
 * `arguments` 在事件里是**字符串**（原始 JSON），解析失败就整条放弃 —— 记错比不记更糟。
 *
 * @param args - 已解析的参数对象。
 * @returns {string} 原始路径；没有则空串。
 */
function firstPathField(args) {
  if (args === null || typeof args !== 'object') return ''
  for (const field of PATH_FIELDS) {
    const value = args[field]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return ''
}

/**
 * 把一条 `pwsh` / `bash` 命令里**显式写出**的文件路径抽出来。
 *
 * **保守集**：只认 `Get-Content` / `Select-String -Path` / `cat`（读）与 `Out-File` /
 * `Set-Content` / `> X`（写）。跑脚本（`python x.py`、`node y.js`）不猜 —— 脚本内部
 * 读了什么命令行上看不出来，这是已知天花板，宁可漏。
 *
 * 同一条命令里同一个路径只记一次（取第一次出现的种类）。
 *
 * @param command - `arguments.command` 原文（可能含换行，不截断）。
 * @returns {Array<{ kind: string, path: string }>} 原始路径（未 resolve）。
 */
export function shellPathMatches(command) {
  const found = []
  if (typeof command !== 'string' || command === '') return found
  const seen = new Set()
  const take = (match, kind) => {
    const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim()
    if (raw === '') return
    // 变量 / 开关 / 纯数字都不是路径。
    if (raw.startsWith('$') || raw.startsWith('-') || /^\d+$/.test(raw)) return
    // 至少要像一个文件名：含分隔符，或形如 `name.ext`。
    if (!/[\\/]/.test(raw) && !/^[\w.\-]+\.[A-Za-z0-9]{1,8}$/.test(raw)) return
    const key = raw.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    found.push({ kind, path: raw })
  }
  try {
    for (const re of SHELL_READ_RES) {
      re.lastIndex = 0
      for (const match of command.matchAll(re)) take(match, 'shell-read')
    }
    for (const re of SHELL_WRITE_RES) {
      re.lastIndex = 0
      for (const match of command.matchAll(re)) take(match, 'shell-write')
    }
  } catch {
    // 正则异常 ⇒ 当没有路径（不猜）。
  }
  return found
}

/**
 * 从 `pattern` 里取路径 —— 只在它**本身就是路径**（含分隔符、不含通配符）时采信。
 *
 * @param pattern - `grep` / `glob` 的 `pattern` 参数。
 * @returns {string} 原始路径；不像路径则空串。
 */
function pathFromPattern(pattern) {
  if (typeof pattern !== 'string' || pattern === '') return ''
  if (GLOB_CHARS.test(pattern)) return ''
  if (!/[\\/]/.test(pattern)) return ''
  return pattern
}

/**
 * 从一次 `tool/call` 抽出要记的条目。
 *
 * @param toolName - 事件里的 `data.name`。
 * @param rawArgs - 事件里的 `data.arguments`（JSON 字符串）。
 * @param cwd - 会话 cwd。
 * @returns {Array<{ kind: string, path: string, at: number }>} 空数组表示这次调用没有可信路径。
 */
export function itemsOfToolCall(toolName, rawArgs, cwd) {
  const out = []
  if (typeof toolName !== 'string' || toolName === '') return out
  let args
  try {
    args = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs
  } catch {
    return out
  }
  if (args === null || typeof args !== 'object') return out
  const at = Date.now()
  const push = (kind, raw, extra) => {
    const resolved = absolutePath(raw, cwd)
    if (resolved === '') return
    out.push(extra === undefined ? { kind, path: resolved, at } : { kind, path: resolved, at, ...extra })
  }

  if (READ_TOOLS.has(toolName)) {
    const path0 = firstPathField(args)
    // 2026-12-11（C4）：read 只能给「文件有多大」这个上限 —— read 可带 offset 续读，
    // 文件大小 ≠ 实际读入量，所以字段名是 `sizeMax` 而不是 `bytes`。stat 失败就不带。
    let sizeMax
    try {
      const resolved = absolutePath(path0, cwd)
      if (resolved !== '') {
        const st = fs.statSync(resolved)
        if (st.isFile() && Number.isFinite(st.size) && st.size >= 0) sizeMax = st.size
      }
    } catch {
      // 文件不存在 / 无权限 ⇒ 不写上限（未知，不当 0）。
    }
    push('read', path0, sizeMax === undefined ? undefined : { sizeMax })
  } else if (WRITE_TOOLS.has(toolName)) {
    // 2026-12-11（C4）：write 的正文就在 `arguments.content`（`:382` 已解析成对象），
    // 可以精确算字节；edit / apply_patch 的参数不是整篇正文，故只对 string 型 content 记。
    const content = typeof args?.content === 'string' ? args.content : undefined
    push('write', firstPathField(args), content === undefined ? undefined : { bytes: Buffer.byteLength(content, 'utf8') })
  } else if (toolName === 'grep' || toolName === 'glob') {
    // 有 `path` 就信 `path`；否则看 `pattern` 本身是不是路径（是通配符就不记）。
    const explicit = firstPathField(args)
    push('search', explicit !== '' ? explicit : pathFromPattern(args.pattern))
  } else if (toolName === 'pwsh' || toolName === 'bash') {
    const command = typeof args.command === 'string' ? args.command : ''
    for (const hit of shellPathMatches(command)) push(hit.kind, hit.path)
  }
  return out
}

/**
 * 把一条新条目并进记录（同 `kind` + 同路径只挪到末尾，不重复占位），并压到上限内。
 *
 * @param record - 记录对象（会被就地修改）。
 * @param item - 新条目。
 */
function pushItem(record, item) {
  if (!Array.isArray(record.items)) record.items = []
  const key = `${item.kind}\u0000${String(item.path).toLowerCase()}`
  const prev = record.items.find((old) => `${old?.kind}\u0000${String(old?.path).toLowerCase()}` === key)
  // 2026-12-11（C4）合并口径：去重键保持 `kind\0path`（判据层只读 kind/path，不能动）。
  //   · write：每次写的字节是真的新增，累加进 `bytesTotal`（同一文件改两次 = 两次都算）；
  //   · read：`sizeMax` 是「这个文件多大」的上限，同一文件重复读不该翻倍 ⇒ 只保留最新值；
  //   · 其余（search / shell-*）：不带字节，行为与改动前逐字一致。
  if (item.kind === 'write' && typeof item.bytes === 'number') {
    item.bytesTotal = (typeof prev?.bytesTotal === 'number' ? prev.bytesTotal : 0) + item.bytes
  }
  const kept = record.items.filter((old) => `${old?.kind}\u0000${String(old?.path).toLowerCase()}` !== key)
  kept.push(item)
  while (kept.length > WORKLOG_ITEMS_MAX) kept.shift()
  record.items = kept
}

/**
 * 读一份记录（不存在 / 损坏 / 形状不对 ⇒ `null`）。
 *
 * @param file - 记录文件完整路径。
 * @returns {object | null}
 */
export function readWorklogFile(file) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object') return null
    if (typeof parsed.childId !== 'string' || parsed.childId === '') return null
    if (!Array.isArray(parsed.items)) parsed.items = []
    return parsed
  } catch {
    return null
  }
}

/**
 * 读一个工人的记录（按 childId 定位文件）。
 *
 * 给 `blackpig-roster.mjs` 的复用推荐用；任何异常都返回 `null`（当没有记录）。
 *
 * 记录形状：`{ childId, task, items, updatedAt, ctxPct?, ctxPctWindow?, ctxPctAt? }`。`ctxPct` 是
 * `agent/disposed` 时抓到的最终上下文占用百分比；缺失表示未知（不是 0）。
 * `ctxPctWindow` / `ctxPctAt` 是同一时刻的分母与抓取时间戳（改动 14：只有百分比、
 * 没有分母就无法复算 400/1000 还是 400/10000，所以三个键一起落盘）。
 *
 * @param childId - 子会话 id。
 * @returns {object | null}
 */
export function readWorklogOf(childId) {
  const fileName = worklogFileName(childId)
  if (fileName === '') return null
  return readWorklogFile(path.join(worklogDir(), fileName))
}

/**
 * 原子写一份记录：先写临时文件再 `rename`（同卷 rename 在 Windows 上覆盖）。
 *
 * 为什么要原子：`blackpig-roster.mjs` 在派活时同步读这些文件，写到一半被读到会得到
 * 半截 JSON；先写 tmp 再换名，读到的永远是上一份完整记录或这一份完整记录。
 *
 * @param file - 目标文件。
 * @param record - 记录对象。
 */
function writeWorklogFile(file, record) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(record), 'utf8')
  try {
    fs.renameSync(tmp, file)
  } catch (error) {
    try {
      fs.unlinkSync(tmp)
    } catch {
      // tmp 删不掉也只是留个残渣，下次 sweep 会按 mtime 清掉。
    }
    throw error
  }
}

/**
 * 改动 14 的写入口：把 `agent/disposed` 时刻抓到的最终 ctx 百分比并进该 worker 的记录。
 *
 * 语义：`ctxPct` = 那一刻 `contextPressure` 的 `projectedTokens`（优先）或
 * `pressureTokens` 除以 `contextWindow`，四舍五入并封顶 100。它**不是**历史平均值，
 * 也不是下一次请求的预测值。读不到投影时调用方必须跳过本函数；这里再做一次
 * 非数字 / 越界拒绝，保证「未知」永远不会被落成 0。
 *
 * 只更新这一个字段与 `updatedAt`，保留已有 `task` / `items`，不新增路径条目。
 * 文件不存在时创建一个空 items 的记录（否则 worker 从未碰过文件就没有存档可写）。
 *
 * @param childId - 子会话 id。
 * @param ctxPct - 0–100 的有限数字；非法值返回 false。
 * @param now - 捕获时刻（毫秒）；非有限数字时用当前时间。
 * @param window - 当时的 `contextWindow`（token 分母）；非正/非法时只写百分比，不补 0。
 * @returns {boolean} 是否真的写入。
 */
export function recordCtxPct(childId, ctxPct, now = Date.now(), window) {
  if (typeof childId !== 'string' || childId === '') return false
  if (typeof ctxPct !== 'number' || !Number.isFinite(ctxPct) || ctxPct < 0 || ctxPct > 100) return false
  const fileName = worklogFileName(childId)
  if (fileName === '') return false
  const stamp = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
  const dir = worklogDir()
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, fileName)
  const existing = readWorklogFile(file)
  const record = existing !== null && existing.childId === childId
    ? existing
    : { childId, task: '', items: [], updatedAt: stamp }
  if (typeof record.task !== 'string') record.task = ''
  if (record.task === '') {
    const known = dispatchTaskState().get(childId)
    if (typeof known?.task === 'string' && known.task !== '') record.task = known.task
  }
  // 这是 agent/disposed 的最终快照；缺失时调用方不写，读侧也不把缺失解释成 0%。
  record.ctxPct = ctxPct
  // 改动 14：分母与抓取时刻一起落盘，读侧才能复算占用率。窗口非法就删掉旧键，
  // 绝不用 0 冒充「未知」（0 会被读成「窗口无穷大 / 占用 0%」）。
  if (typeof window === 'number' && Number.isFinite(window) && window > 0) {
    record.ctxPctWindow = window
  } else {
    delete record.ctxPctWindow
  }
  record.ctxPctAt = stamp
  record.updatedAt = stamp
  writeWorklogFile(file, record)
  return true
}

/**
 * 惰性清理：删掉 48 小时没更新的记录；再把文件数压到 2000 以内（按 `updatedAt` 最旧淘汰）。
 *
 * 只扫**本模块自己的目录**，只删 `*.json`。一小时最多跑一次（调用方按
 * {@link WORKLOG_SWEEP_INTERVAL_MS} 拦）。**不开定时器**。
 *
 * @param dir - 记账目录。
 * @param now - 本次判定时刻。
 * @param warn - 一次性的 warn。
 * @returns {{ removedStale: number, removedOverflow: number }} 计数（诊断用）。
 */
export function sweepWorklogDir(dir, now, warn) {
  const out = { removedStale: 0, removedOverflow: 0 }
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return out
  }
  const alive = []
  for (const fileName of names) {
    if (!fileName.endsWith('.json')) continue
    const file = path.join(dir, fileName)
    let stat
    try {
      stat = fs.statSync(file)
    } catch {
      continue
    }
    if (!stat.isFile()) continue
    let updatedAt = stat.mtimeMs
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (typeof parsed?.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)) updatedAt = parsed.updatedAt
    } catch {
      // 损坏的记录按 mtime 判老：坏文件本身就该被清掉。
    }
    if (now - updatedAt > WORKLOG_TTL_MS) {
      try {
        fs.unlinkSync(file)
        out.removedStale += 1
      } catch (error) {
        warn?.('pruning a stale worklog record failed: ' + (error instanceof Error ? error.message : String(error)))
      }
      continue
    }
    alive.push({ file, updatedAt })
  }
  if (alive.length <= WORKLOG_FILES_MAX) return out
  alive.sort((a, b) => a.updatedAt - b.updatedAt)
  const overflow = alive.length - WORKLOG_FILES_MAX
  for (let index = 0; index < overflow; index++) {
    try {
      fs.unlinkSync(alive[index].file)
      out.removedOverflow += 1
    } catch (error) {
      warn?.('pruning an overflow worklog record failed: ' + (error instanceof Error ? error.message : String(error)))
    }
  }
  return out
}

/**
 * 处理一条 `session/event`：只认子会话的 `tool/call`，只写自己的目录。
 *
 * 失败安全：整个函数体被 `apply()` 里的 try/catch 包住，且这里每一步再各自兜一层 ——
 * 记账失败绝不能影响那次工具调用，也绝不能影响宿主。
 *
 * @param session - `session/event` 的第一个参数。
 * @param event - `session/event` 的第二个参数。
 * @param warn - 一次性的 warn。
 * @param state - `{ dir: string, lastSweepAt: number }`（模块内的可变小状态）。
 */
function handleSessionEvent(ctx, session, event, warn, state) {
  if (event === null || typeof event !== 'object') return
  if (event.type !== 'tool/call') return
  if (!isSubagentSession(session)) return
  const childId = sessionIdOf(session)
  if (childId === '') return
  // 黑猪树守卫：非黑猪子代理不写 ~/.dsh/blackpig-worklog（零写盘）。
  if (!isBlackpigTreeSession(ctx, session, childId)) return
  const fileName = worklogFileName(childId)
  if (fileName === '') return
  const data = event.data
  if (data === null || typeof data !== 'object') return
  const items = itemsOfToolCall(data.name, data.arguments, cwdOf(session))
  if (items.length === 0) return

  if (!fs.existsSync(state.dir)) fs.mkdirSync(state.dir, { recursive: true })
  const file = path.join(state.dir, fileName)
  const now = Date.now()
  const existing = readWorklogFile(file)
  const record = existing !== null && existing.childId === childId
    ? existing
    // `ctxPct` 只由 recordCtxPct() 在 agent/disposed 时补；缺字段就是未知，不能写成 0。
    : { childId, task: '', items: [], updatedAt: now }
  // `task` 只为「这活叫什么」服务，取不到就留空串（不编）。
  if (typeof record.task !== 'string') record.task = ''
  if (record.task === '') {
    const known = dispatchTaskState().get(childId)
    if (typeof known?.task === 'string' && known.task !== '') record.task = known.task
  }
  for (const item of items) pushItem(record, item)
  record.updatedAt = now
  writeWorklogFile(file, record)

  // 惰性清理：挂在写入路径上，一小时最多一次。
  if (now - state.lastSweepAt >= WORKLOG_SWEEP_INTERVAL_MS) {
    state.lastSweepAt = now
    try {
      sweepWorklogDir(state.dir, now, warn)
    } catch (error) {
      warn('the worklog sweep threw: ' + (error instanceof Error ? error.message : String(error)))
    }
  }
}

/**
 * 挂载：订阅 `session/event`（**不加 `{ global: true }`**，profile 层不需要）。
 *
 * @param ctx - 插件上下文。
 * @param config - 插件配置；`worklog: false` 整体关闭。
 */
export function apply(ctx, config) {
  const warn = warnOnceFactory(ctx)
  if (config?.worklog === false) {
    // 明确关掉时不做任何订阅：连监听器都不挂。
    return
  }
  /** @type {{ dir: string, lastSweepAt: number }} */
  const state = { dir: worklogDir(), lastSweepAt: 0 }
  try {
    ctx.on('session/event', (session, event) => {
      try {
        handleSessionEvent(ctx, session, event, warn, state)
      } catch (error) {
        warn(
          'the worklog recorder threw; the tool call is unaffected. Underlying error: ' +
            (error instanceof Error ? error.message : String(error)),
        )
      }
    })
  } catch (error) {
    warn(`could not subscribe to session/event — the worklog is unavailable: ${error instanceof Error ? error.message : String(error)}`)
  }
  // ── 启动时清理（补惰性清理的低频漏洞）──
  // 惰性清理挂在写入路径上（一小时最多一次）⇒ **没有工具调用就永远不清理**。
  // 进程一起来先扫一次：49 小时前的记录不等下一次写就会被删掉。
  // 一次性（`setImmediate`，不是定时器），失败只 warn。
  bootSweep('blackpig-worklog', () => {
    const dir = worklogDir()
    const result = sweepWorklogDir(dir, Date.now(), warn)
    // 下一次惰性清理从此刻重新计时：刚扫过就不必再扫。
    state.lastSweepAt = Date.now()
    if (result.removedStale > 0 || result.removedOverflow > 0) {
      warn(`boot sweep removed ${result.removedStale} stale / ${result.removedOverflow} overflow worklog record(s)`)
    }
  }, warn)
}
