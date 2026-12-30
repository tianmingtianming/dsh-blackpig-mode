/**
 * blackpig-file-guard — 「同一个文件只许一个工人写」的写冲突守卫（自控实现，零第三方依赖）。
 *
 * ── 它解决什么 ────────────────────────────────────────────────────────────────
 *
 * 黑猪模式里，大脑把活拆开派给多个 worker（`blackpig_start_task` / `blackpig_send_to_subagent`）。
 * 两个 worker 被派到**同一个文件**时，宿主默认行为是「后写者无条件覆盖」：
 * `dsh-tool-fs` 的 write 调 `ctx.waterfall('fs/write-intent', target, exec, () => void 0)`，
 * 没有策略时返回 `undefined`，`dsh-fs` 的注释写明 "omission allows unconditional
 * overwrite"。两人各写一遍，先写的那份**静默消失**，而且两边都回报成功 ——
 * 大脑拿到两份「已完成」的回报，却只剩一份内容。这是黑猪模式下最容易发生、
 * 又最难在日常汇报里看出来的损坏。
 *
 * 本模块把「一个文件的写权归第一个开工的 worker」变成机制：第二个 worker 的
 * write / edit / apply_patch 在该文件仍被别人持有时被**拒绝**，错误文本告诉它
 * 该去找谁、怎么继续。
 *
 * ── 为什么挂在 `fs/write-intent` 上 ────────────────────────────────────────────
 *
 * 那是宿主为「写前意图」预留的唯一 waterfall（`dsh-fs/src/index.ts:58-95`），
 * write（`dsh-tool-fs/src/write.ts:121`）、edit（`edit.ts:133`）、apply_patch
 * （`patch/plan.ts:80-92`）三条路径都在真正落盘**之前**经过它。挂在这里能一次性
 * 覆盖全部三条，且不需要碰宿主任一字节。
 *
 * ── 两条硬规矩（照抄 workspace-changes 的范式）──────────────────────────────────
 *
 * ① **判定通过时必须 `return await next()` 的原值**。`undefined` 是宿主语义里的
 *    「无条件覆盖」；我们**绝不**自己合成 `{kind:'createIfAbsent'}` 之类的 intent ——
 *    那等于给每一次写入凭空加一层 CAS，会改变所有写入的语义（并发写同一文件会
 *    突然开始报 FS_STALE_VERSION），远超本模块该管的范围。守卫只做两件事：
 *    抛 `FsError`，或把下游原值原样交回。
 *
 * ② **先判定，再 `await next()`**。与 `workspace-changes`（`{prepend:true}` +
 *    `await next()` + 原样 return）的区别只在判定时机：`waterfall` 是链式的，
 *    不调 `next()` 即截断（`cordis/src/events.ts:246-261`）；我们要在**别的监听者
 *    跑之前**把冲突拦下来，因为 `workspace-changes` 的 `capture()` 会在 next() 之后
 *    访问文件内容。拦截时 `next()` 一次都不调 —— 这是**刻意的截断**，也是 cordis
 *    允许的唯一截断方式（每层 `next()` 至多一次，调两次直接抛错）。
 *
 * ── 状态放哪 ──────────────────────────────────────────────────────────────────
 *
 * `globalThis[Symbol.for('dsh-blackpig-mode:file-claims:v1')]`，进程内、不进磁盘。
 * 用 `globalThis` 而不是模块级变量：同一个进程里 preset scope 可能 apply 多次
 * （HMR / 多个 profile 共用进程），而「这个文件现在归谁」是**全局事实**，
 * 分裂成几份互相看不见的副本就等于守卫失效。用 `Symbol.for` 而不是普通属性名：
 * 不进 JSON、不会和其他插件的键撞名。
 *
 * ── 失败取向：守卫是保险，不是单点故障 ─────────────────────────────────────────
 *
 * `fs-observation-policy` 关闭时 `fs/write-intent` 上只有 `workspace-changes` 一个
 * 监听者；本模块一旦抛错就是**最后一次拦截机会**。所以任何内部异常（取 sessionId
 * 失败、agents 服务形状不符、Map 被外部改坏）都必须**放行**：`catch` 之后照常
 * `await next()` 并把下游原值交回，同时 `ctx.logger.warn` 记一行。守卫自己做错，
 * 代价只能是「这一次没拦住」，绝不能变成「这一次谁都不许写」。
 *
 * @module blackpig-file-guard
 */

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FsError } from '@deepseek-ai/dsh-fs'
import { bootSweep, RETAIN } from './blackpig-retention.mjs'
import { classifyReadShellCommand, READ_COMMAND_TOOL_NAMES } from './blackpig-read-command.mjs'

/** Cordis 插件名，用于 loader 诊断。 */
export const name = 'blackpig-file-guard'

/**
 * 不 `inject` 任何服务。
 *
 * `agents` / `subagents` 只是**可选**信息源（用来判死活、认兄弟 worker）：取不到
 * 就退化成「不知道」，绝不能因为服务没就绪而让整行 waiting —— 那会让守卫在
 * 恰好最需要它的启动阶段缺席。与 `fs-observation-policy` 一样不 inject。
 */

/** 全局状态键。`Symbol.for` 让多个副本/多个 apply 共享同一份事实。 */
const STATE_KEY = Symbol.for('dsh-blackpig-mode:file-claims:v1')

/** 错误码：被别的 worker 持有。 */
export const FS_CLAIMED_BY_PEER = 'FS_CLAIMED_BY_PEER'

/** 默认占用 TTL：10 分钟。可用环境变量覆盖（验证时要调短，见 config.ttlMs 注释）。 */
export const DEFAULT_TTL_MS = 600000

/** 环境变量名（TTL 覆盖）。 */
export const TTL_ENV = 'DSH_BLACKPIG_FILE_CLAIM_TTL_MS'

/** `gone` 表最多留几条（只供文案用，防止无限增长）。 */
const GONE_CAP = 16

// ══════════════════════════════════════════════════════════════════════════════
// 写前版本比对（stale-write guard）
// ══════════════════════════════════════════════════════════════════════════════
//
// ── 它解决什么 ────────────────────────────────────────────────────────────────
//
// 上面的 claim 守卫只管「此刻有没有别人占着」，看不见「手里拿的是不是旧版本」。
// 实测里 87.5% 的写坏是**陈旧读改写**：A 读到 v1，6–7 分钟后才写（中位 388 s），
// 这期间 B 已经改过文件，A 的整文件覆盖把 B 的改动静默抹掉。每个写者都先读过
// （write-only = 0），所以问题不是「没读就写」，而是「读旧了还照写」。
//
// 本机制记录**每个文件上一次被本机制放行后的样子**（指纹），写前现取当前指纹
// 与它比：不一致 ⇒ 拒 `FS_STALE_WRITE_BASELINE`；没有记录 ⇒ 保守拒一次
// `FS_STALE_NO_BASELINE`，让调用方先 `read`。
//
// ── 实现选型：α 记基线 + β 落盘存储 + γ 写时取指纹（三者各取所长）─────────────
//
// ① **α（监听 `fs/observed`）是唯一能拿到「读的时候是什么版本」的入口**。
//    该事件由宿主在 read 成功后 emit（`dsh-tool-fs/src/read.ts:161`，带 read 前
//    stat 的 `info.version`），也在每次成功写入后 emit（`mutation-result.ts:19`
//    带写后的新 version）。所以读写两个方向的基线都能在**同一个**事件里拿到：
//    读 ⇒ 基线 = 「你读到的那一版」，写 ⇒ 基线 = 「你刚写出来的那一版」。
//    它的契约是 `emit` 且「listeners must be synchronous recorders: throws fail
//    the tool call and returned promises are not awaited」—— 所以记录函数**必须
//    是同步的、且绝不抛**（整个函数体包 try/catch），否则会把「守卫坏了」升级成
//    「读不了文件」。同步写一个 ~90 B 的小 JSON，实测开销在微秒级。
// ② **β（落盘 sidecar）解决「重启即失」**。宿主自己的 `fs-observation-policy`
//    用内存 WeakMap（`lib/index.js` 的 `observed`），重启归零 —— 正是本任务要
//    避开的坑。基线必须落盘。
// ③ **γ（写时 `ctx.fs.stat` 现取 version）解决「写前一刻的真实状态」**。
//    基线是过去时，写前必须现取当前指纹与之比。`version`（`FsVersion`）是**不透明** token：
//    rc.5 `dsh-fs/src/types.ts` 明写 consumers MUST NOT interpret it，所以本守卫只做整串
//    相等比较、绝不拆段解读（无公开 mtime 字段；2026-12-23 核实）。
// ④ **基线自身不能再是共享大文件**：每次写都读整份 JSON 再写回，等于把我们要修
//    的同一类并发写冲突搬进守卫自己的存储。所以一文件一记录，各写各的。
// ⑤ **逃生口不需要额外状态**：read 成功就会通过 ① 把基线刷新到当前版本，所以
//    「被拒 → 重读 → 重试」自然放行，不需要 60 s 计时器那种会漂移的判据。
//
// ── 基线放哪 ──────────────────────────────────────────────────────────────────
//
// `os.homedir()/.dsh/blackpig-stale-guard/<sha256(路径)[0:16]>.json`。
// 与 `~/.dsh/profiles/desktop/preset-tools-cache.json` 同一层次 —— `~/.dsh/` 底下，
// **永不写进任何工作区**（工作区是用户的项目目录，守卫的簿记不该污染它；而且
// 一个文件被多个工作区读写时，按工作区分桶会让基线互相看不见）。
//
// ── 指纹的可靠性 ──────────────────────────────────────────────────────────────
//
// 指纹用宿主 `ctx.fs.stat` 返回的 `FsVersion` 整串比较（不拆段、不解读）：它是宿主给
// stale guard 用的同一枚 token，内部包含什么由后端决定（rc.5 `dsh-fs/src/types.ts`：
// "consumers MUST NOT interpret this token"），跟它保持一致即可。内容哈希另有一层
// `FS_STALE_OLD_VERSION_WRITE` 兜底（见下），不靠拆指纹。

/** 错误码：文件自上次读写后已被改过（陈旧基线）。 */
export const FS_STALE_WRITE_BASELINE = 'FS_STALE_WRITE_BASELINE'

/** 错误码：本机制没有该文件的基线（首次写 / 重启后首次写）。 */
export const FS_STALE_NO_BASELINE = 'FS_STALE_NO_BASELINE'

/**
 * 错误码：要写的整份内容是**这个文件的历史版本**（读旧了、把旧版本写回去）。
 *
 * 与 `FS_STALE_WRITE_BASELINE` 互补：那个看「写者手里的基线 vs 磁盘当前指纹」，
 * 指纹闸过了（写者刚重读过、基线就是当前版本）也可能是把旧内容抄回来 ——
 * 典型形态是 A 读到 v1、B 改出 v2、A 重读 v2 之后**又贴回 v1**。
 * 指纹闸对此完全失明（基线 = 当前 v2），本码按内容哈希历史识别。
 */
export const FS_STALE_OLD_VERSION_WRITE = 'FS_STALE_OLD_VERSION_WRITE'

/**
 * TTL 基准值：默认 120 秒，可用环境变量覆盖（下限 30 秒）。
 *
 * 2026-12-14：树级 shell 锁已由 `blackpig_scope` 的**目录锁**替代（该实现已删除）；本值
 * 现在用于目录锁 claim 的回收 / 心跳 TTL。声明票的兜底 TTL 另见 {@link SCOPE_DECL_TTL_MS}
 * （1 小时，不再复用本值），因此常量名与数值都保留不动。
 * 历史：2026-12-13 一个卡在 running 的 worker 曾把全进程 shell 锁住 200+ 秒，是当时引入
 * TTL 逃生口的直接原因；逃生口现在由 `acquireScopeDirs` 承担。
 */
export const DEFAULT_SHELL_CLAIM_TTL_MS = 120000

/** 环境变量名（shell claim TTL 覆盖；验证时调短用）。 */
export const SHELL_CLAIM_TTL_ENV = 'DSH_BLACKPIG_SHELL_CLAIM_TTL_MS'

/** TTL 下限：再短就会把正常的慢命令当成卡死，等于把互斥关掉。 */
export const SHELL_CLAIM_TTL_MIN_MS = 30000

/**
 * 解析 shell claim TTL：环境变量优先，非法 / 缺失回落默认，低于下限抬到下限。
 *
 * 在 **apply 时**解析一次（不是每次判定都读环境变量）：TTL 是进程级策略，不该在
 * 运行中途因为有人改了环境变量而漂移；验证时设好变量再启动宿主即可。
 *
 * @returns 毫秒数（≥ {@link SHELL_CLAIM_TTL_MIN_MS}）。
 */
export function resolveShellClaimTtlMs() {
  let raw
  try {
    raw = process.env?.[SHELL_CLAIM_TTL_ENV]
  } catch {
    raw = undefined
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(SHELL_CLAIM_TTL_MIN_MS, Math.floor(parsed))
    }
  }
  return DEFAULT_SHELL_CLAIM_TTL_MS
}

/**
 * 持有者的回合状态里，哪些算「已经结束、可以释放」。
 *
 * 只认 `'idle'` 会把 `finished` / `ended` / `disposed` 全当成 running —— 那三种恰恰
 * 是**更确定**的结束态（会话已经收工甚至已经销毁），把它们当 running 会让一条
 * claim 挂在死人身上直到 TTL 兜底。所以四种一律可释放。
 */
const SHELL_TURN_ENDED_STATES = new Set(['idle', 'finished', 'ended', 'disposed'])

// ══════════════════════════════════════════════════════════════════════════════
// blackpig_scope —— 路径级声明闸 + 文件/目录锁（2026-12-14 目录锁；2026-12-15 文件粒度）
// ══════════════════════════════════════════════════════════════════════════════
//
// ── 它解决什么 ────────────────────────────────────────────────────────────────
//
// 树级锁（会话树内串行，2026-12-14 已删除）挡得够宽，但一刀切 ——
// 两个 worker 各改各的项目也要排队。而模型其实**知道**自己要写哪个目录：让它先声明，
// 插件只做纯内存的校验与记账，「同一棵树内串行」就换成「声明目录重叠才串行」。
//
// ── 两道闸 + 一张票 ───────────────────────────────────────────────────────────
//
//   ① 声明闸（**默认拒绝 + 豁免表**）：工具名不在 `SCOPE_EXEMPT` 里 ⇒ 必须有**一条
//      有效声明票**，否则抛 `scope-required`。刻意不用「写类工具白名单」：宿主将来
//      新增工具时，白名单漏登记会静默放行，而默认拒绝会让它先撞一次 `scope-required`
//      —— 漏登记的方向反过来了。
//   ② 路径锁：票里的文件 / 目录目标**一次性全占**（任一条冲突 ⇒ 整单失败、一条都不登记，避免
//      半占造成「A 拿 d1 等 d2、B 拿 d2 等 d1」），命令结束（`tools/post-execute`
//      回来）立即释放；心跳按**命令**续期，不按回合。
//
// ── 可见性：只在黑猪会话树内 ──────────────────────────────────────────────────
//
// 非黑猪树在 `tools/pre-execute` 最前面短路 `return next()`，一点开销都不加给别的
// 会话；`agent/created` 里对**确证非黑猪**（verdict === 'no'）的代理
// `tools.restrict({ deny })` 掉本工具，让它的工具面干净。判不出来（'unknown'）时
// 既不摘工具、也不加闸 —— 两个方向都按「绝不动别人的会话」取向，见 {@link treeVerdictOf}。

/** 声明工具名。 */
export const SCOPE_TOOL_NAME = 'blackpig_scope'

/** 机器码：这次调用没有声明票（也用于「dirs / readOnly 都没给」）。 */
export const SCOPE_REQUIRED = 'scope-required'

/** 机器码：声明与已占目录冲突（也用于 `dirs` 与 `readOnly` 同时给出的互斥冲突）。 */
export const SCOPE_CONFLICT = 'scope-conflict'

/** 机器码：声明太宽（**宽于**会话 cwd ——即 cwd 的严格祖先——或只到盘符根）。 */
export const SCOPE_TOO_WIDE = 'scope-too-wide'

/** 机器码：声明不合法（非绝对路径）。 */
export const SCOPE_INVALID = 'scope-invalid'

/** 机器码：声明条数超过上限（`scope-invalid` 的细分码，便于断言）。 */
export const SCOPE_TOO_MANY = 'scope-too-many'

/** 机器码：声明 `readOnly` 却写了文件（只报警，不惩罚、不拒后续调用）。 */
export const SCOPE_READONLY_VIOLATED = 'scope-readonly-violated'

/**
 * 机器码：本回合有多张可写票、且本次调用的目标无法从参数确定（如 pwsh），
 * 无法安全决定该扣哪张票 —— 拒绝并要求收窄 / 拆分，绝不静默按 FIFO 锁老票目标。
 */
export const SCOPE_AMBIGUOUS = 'scope-ambiguous'

/** 违规报警的机器可读前缀（`tools/post-execute` 追加进返回内容的那一行）。 */
export const READONLY_VIOLATION_TAG = '[READONLY-VIOLATED]'

/**
 * 豁免表：不用声明的工具（判据见下：这次调用不会改磁盘上的文件）。
 *
 * 与「默认拒绝」配套：不在这里的名字一律要求声明（见文件头 ①）。
 *
 * 判据（2026-12-14 批次 2.5 收紧表述）：**这次调用不会改磁盘上的文件**。
 * 只读查询、状态回读、纯控制（发消息 / 唤醒 / 结束 job / 问用户）都算；
 * 「会派生一个将来写文件的代理」（subagent / workflow / remote_create_session）不算 ——
 * 那些仍要声明，声明的是它将要落的目录。
 */
const SCOPE_EXEMPT = new Set([
  'read', 'grep', 'glob', 'read_image', 'skill',
  'job_list', 'job_output', 'list_agents', 'web_fetch', 'blackpig_scope',
  // 2026-12-14 批次 2.5：只读查询 / 状态回读。
  'blackpig_file_info', 'blackpig_query',
  'list_mcp_resources', 'read_mcp_resource', 'list_mcp_resource_templates',
  'load_workspace_dependencies', 'working_directory', 'get_goal', 'web_search',
  'remote_list_hosts', 'remote_get_operation', 'remote_list_presets',
  'remote_list_sessions', 'remote_list_workspaces', 'remote_read_session',
  'remote_wait_sessions',
// 2026-12-14 批次 2.5：不落盘的状态 / 控制（内部状态不算写文件）。
  'blackpig_progress_update', 'blackpig_start_task',
  'blackpig_send_to_subagent', 'blackpig_stop_subagent',
  'send_message', 'wait_agent', 'ask_user_question', 'present',
  'job_kill', 'remote_interrupt_session', 'remote_select_preset', 'remote_send_message',
  // 2026-12-18 q20：已核只读工具（只免手动 scope 票；工具自身的沙箱/权限/审批完全不变）。
  // video_probe / video_locate 不在此列：本地路径 / 无下载无缓存写的证据不足，保留原流程。
  'cordis_inspect', 'list_subagent_models', 'schedule_list', 'schedule_view',
  'video_help', 'video_danmaku',
])

/** 一次声明最多几个锁目标（paths + dirs 合计；与工具 schema 的 `maxItems` 同源）。 */
const SCOPE_DIRS_MAX = 64

/** `note` 长度上限（只回显、不参与判定）。 */
const SCOPE_NOTE_MAX = 120

/** 黑猪 preset id（与名册 / 守卫同源，不写死别处）。 */
const BLACKPIG_PRESET_ID = 'blackpigmodel'

/** 黑猪树根的**工具面标记**：根会话工具面含这个工具 ⇒ 是黑猪树。 */
const BLACKPIG_MARK_TOOL = 'blackpig_progress_update'

/**
 * 声明票兜底 TTL：**1 小时**（仅防「回合结束」信号丢失时票变永久）。
 *
 * 主边界是回合结束（当前 turn 改变 / agent 状态 ended）；本值是最后一道逃生口。
 * 测试可用环境变量 {@link SCOPE_DECL_TTL_ENV} 临时调小；生产不设，恒为 1 小时。
 */
const SCOPE_DECL_TTL_MS = 60 * 60 * 1000

/** 声明票兜底 TTL 的环境变量（**仅测试注入**；生产不设，默认用 1 小时）。 */
const SCOPE_DECL_TTL_ENV = 'DSH_BLACKPIG_SCOPE_DECL_TTL_MS'

/** `uses` 的合法范围（工具 schema 的 minimum / maximum 与此同源）。 */
const SCOPE_USES_MIN = 1
const SCOPE_USES_MAX = 50

/** 解析声明票兜底 TTL：环境变量优先（仅测试调小），非法 / 缺失回落 1 小时。 */
function resolveScopeDeclTtlMs() {
  let raw
  try {
    raw = process.env?.[SCOPE_DECL_TTL_ENV]
  } catch {
    raw = undefined
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed)
  }
  return SCOPE_DECL_TTL_MS
}

/** 基线目录名（位于 `~/.dsh/` 下）。 */
const STALE_DIR_NAME = 'blackpig-stale-guard'

/** 基线文件数上限；超出后按 `at` 最旧淘汰。取值同 {@link RETAIN.staleGuard}。 */
const STALE_MAX_FILES = RETAIN.staleGuard.maxFiles

/** 基线 TTL：24 小时。取值同 {@link RETAIN.staleGuard}（数字只写在 `RETAIN` 一处）。 */
const STALE_TTL_MS = RETAIN.staleGuard.ttlMs

/** 每 N 次写做一次惰性清理（不开独立定时器）。 */
const STALE_SWEEP_EVERY = 50

/**
 * 基线记录的最短刷新间隔：基线已经是当前指纹、且 `at` 比这还新时，**不再重写文件**。
 *
 * 热路径（读完连着写十几次）每次都重写 sidecar 是白花两次 syscall；`at` 的用途只有
 * 「24h TTL 从现在算」和文案里的「几秒前」，10 分钟的粒度对两者都够。
 */
const STALE_REFRESH_MS = 10 * 60 * 1000

/**
 * 每个（会话, 文件）记录里保留多少个历史内容哈希
 * （`OLD_VERSION_HISTORY_MAX = 64`，2026-12-06 用户拍板从 3 → 32 → 64）。
 *
 * 只用来识别「写回旧版本」。64 是为了覆盖更长的读改写链：一次折返（A 读 v1 →
 * B 改 v2 → A 重读又贴回 v1）只需 2，但连续多轮编辑后仍可能把较早的一版整份
 * 抄回来；64 个版本能覆盖「文件最近被改过几十次」的窗口（T7 的 35 版链已实测
 * 能抓到第 1 版）。每个哈希 64 B，64 条约 4 KB，代价可以接受。
 */
const OLD_VERSION_HISTORY_MAX = 64

/** `diskContentHash` 的默认上限：4 MiB。超过就不读，宁可少一层识别也不拖慢热路径。 */
const STALE_HASH_MAX_BYTES = 4 * 1024 * 1024

/**
 * 基线目录是否已确认存在（进程内缓存）。
 *
 * `mkdirSync(..., { recursive: true })` 每次写都要走一遍路径解析 + 一次 syscall；
 * 目录一旦建成就不再需要它。失败（沙箱拒写）时保持 false，让 `writeStaleRecord`
 * 继续走完整路径 —— 这样「后来变可写了」也能自愈。
 */
let staleDirReady = false

/**
 * 基线记录的**读缓存**（`file -> { path, fingerprint, at }`）。
 *
 * 这不是「内存里的基线」—— 磁盘上的 sidecar 仍是唯一权威，重启后第一条记录必从
 * 磁盘读回（{@link readStaleRecord} 在缓存空时走 `readFileSync`）。缓存只省掉同一次
 * 写入里 `write → 下一次 check` 之间的重复 `readFileSync + JSON.parse`
 * （实测这是热路径上第二贵的 syscall，仅次于 stat）。
 *
 * 键里已含 sessionId，两个宿主实例同写一个会话的文件不成立；即便撞上，也不过是
 * 多一次「读旧了」的保守拒绝，方向安全。
 */
const staleCache = new Map()
/** 缓存条数上限（与磁盘上限同量级；超出直接整体丢弃，让它重新从磁盘读）。 */
const STALE_CACHE_CAP = 2048

// ── 基线为什么按「会话 + 文件」记录，而不是只按文件 ──────────────────────────
//
// 只按文件记会让机制在最典型的场景里**自己把自己弄瞎**：
//   A 读 v1（基线 v1）→ B 读 v1 → B 写 v2（写成功后宿主 emit `fs/observed` v2，
//   全局基线被顶成 v2）→ A 写：当前 v2 == 基线 v2 ⇒ 放行 ⇒ B 的改动被静默抹掉。
// 这正是我们要修的那一类写坏。基线必须回答的是「**这个写者**上次看到的是哪一版」，
// 那是会话级事实，不是文件级事实。所以键 = `会话 id + 换行 + 归一化绝对路径`。

/**
 * 解析基线目录：`os.homedir()/.dsh/blackpig-stale-guard`。
 *
 * 用 `os.homedir()` 而不是硬编码用户名（机器/账户会变）。**有意不跟随 `DSH_HOME`**：
 * 基线是「这台机器这个用户看过的版本」，跟随后离线验证会写进临时 HOME，真实路径
 * 就永远空着，装机后第一次写全部误判成「无基线」。
 *
 * @returns 绝对目录路径；解析失败返回 `undefined`（调用方据此静默停用）。
 */
function staleDir() {
  try {
    return path.join(os.homedir(), '.dsh', STALE_DIR_NAME)
  } catch {
    return undefined
  }
}

/**
 * 归一化换行：`\r\n` → `\n`，孤立的 `\r` 原样保留。
 *
 * 为什么只动 CRLF：Windows 上 `write` 工具拿到的 `content` 与 `readFileSync`
 * 读回的文本在换行上可能不一致（调用方传 LF、文件以 CRLF 落盘，或反之）。
 * 只比字节会把「同一份内容」误判成两个版本；只把 CRLF 折叠成 LF 是最小、可逆
 * 的归一化。孤立 `\r`（旧 Mac 换行）很少见，动了反而可能掩盖真实差异。
 *
 * @param text - 任意文本（非字符串原样返回）。
 * @returns 归一化后的文本。
 */
function normalizeCrlf(text) {
  return typeof text === 'string' ? text.replace(/\r\n/g, '\n') : text
}

/**
 * 内容哈希：`sha256(归一化后的 UTF-8 文本)`，hex 小写。
 *
 * 与指纹（宿主的 `FsVersion` 不透明 token）正交：指纹回答「文件被碰过没有」，
 * 内容哈希回答「这份内容是不是以前出现过的那一版」。两者都用 `node:crypto`，
 * 不新增依赖。
 *
 * @param text - 文本内容。
 * @returns 64 位 hex；非字符串返回 `undefined`。
 */
function contentHash(text) {
  if (typeof text !== 'string') return undefined
  try {
    return createHash('sha256').update(normalizeCrlf(text), 'utf8').digest('hex')
  } catch {
    return undefined
  }
}

/**
 * 磁盘内容哈希（读文件 → {@link contentHash}）。
 *
 * 用于「读 / edit / apply_patch」的 `fs/observed`：这些路径拿不到「写者手里的
 * 完整新内容」（`edit` 只有 oldText/newText，apply_patch 只有 diff），只能读回
 * 磁盘上刚刚落盘的结果。超过 `maxBytes` 直接返回 `undefined`（不读大文件），
 * 任何异常也返回 `undefined` —— 调用方据此**跳过历史更新**，绝不因此抛错。
 *
 * @param target - 宿主 target（取 `targetKey`，兜 `displayPath`）或直接给路径。
 * @param maxBytes - 上限，默认 {@link STALE_HASH_MAX_BYTES}。
 * @returns 64 位 hex；失败 / 超限返回 `undefined`。
 */
function diskContentHash(target, maxBytes = STALE_HASH_MAX_BYTES) {
  try {
    const file = typeof target === 'string'
      ? target
      : (target?.targetKey ?? target?.displayPath)
    if (typeof file !== 'string' || file === '') return undefined
    const info = fs.statSync(file)
    if (!info.isFile()) return undefined
    const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : STALE_HASH_MAX_BYTES
    if (info.size > limit) return undefined
    return contentHash(fs.readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * 一个（会话, target）对应的基线记录位置。
 *
 * 键 = `<sessionId>\n<绝对路径小写 + 正斜杠归一化>`（Windows 大小写不敏感、反斜杠
 * 别名多）；文件名 = `sha256(key)` 前 16 位 + `.json`。用 hash 而不是把路径塞进
 * 文件名：路径可能带非法字符、可能超长（Windows 260 上限），会话 id 也带 `-`。
 *
 * 拿不到 sessionId 的调用（非 agent 上下文）退到 `@global` 桶 —— 宁可少一层
 * 归属，也不能因为它们就完全不记基线。
 *
 * @param target - 宿主解析出的 target（`targetKey` 是 realpath，可直接当绝对路径）。
 * @param actor - 工具执行上下文（取 `actor.agent.session.id`）。
 * @returns `{ key, dir, file, session }`，`file` 是完整路径；不可用时 `undefined`。
 */
function staleRecordPath(target, actor) {
  const dir = staleDir()
  if (dir === undefined) return undefined
  const raw = typeof target?.targetKey === 'string' && target.targetKey !== ''
    ? target.targetKey
    : target?.displayPath
  if (typeof raw !== 'string' || raw === '') return undefined
  const normalized = raw.replace(/\\/g, '/').toLowerCase()
  const session = sessionIdOf(actor) ?? '@global'
  const key = `${session}\n${normalized}`
  const hash = createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 16)
  return { key, dir, file: path.join(dir, `${hash}.json`), session, normalized }
}

/**
 * 读一条基线记录。
 *
 * 任何读取/解析失败都返回 `undefined`（= 没有基线），由调用方按「无基线」处理；
 * 绝不因为磁盘上的半截 JSON 而抛。
 *
 * @param record - {@link staleRecordPath} 的返回值。
 * @returns `{ path, fingerprint, at, history, latestHash }`，或 `undefined`。
 */
function readStaleRecord(record) {
  const cached = staleCache.get(record.file)
  if (cached !== undefined) return cached
  try {
    const text = fs.readFileSync(record.file, 'utf8')
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object') return undefined
    if (typeof parsed.fingerprint !== 'string' || parsed.fingerprint === '') return undefined
    // 记录里的路径与当前 target 不一致 ⇒ 视作没有基线（hash 撞车 / 文件被换）。
    if (typeof parsed.path === 'string' && parsed.path !== '' &&
        parsed.path.replace(/\\/g, '/').toLowerCase() !== record.normalized) return undefined
    const value = {
      path: typeof parsed.path === 'string' ? parsed.path : record.normalized,
      fingerprint: parsed.fingerprint,
      at: Number.isFinite(parsed.at) ? parsed.at : 0,
      // 旧记录（本次升级前写的）没有这两个字段 ⇒ 按「空历史 / 没有最新哈希」处理，
      // 既不误判成旧版本，也不因为读到旧格式就整条丢弃。
      history: Array.isArray(parsed.history)
        ? parsed.history.filter((h) => typeof h === 'string' && h !== '').slice(-OLD_VERSION_HISTORY_MAX)
        : [],
      latestHash: typeof parsed.latestHash === 'string' && parsed.latestHash !== ''
        ? parsed.latestHash
        : undefined,
    }
    if (staleCache.size >= STALE_CACHE_CAP) staleCache.clear()
    staleCache.set(record.file, value)
    return value
  } catch {
    return undefined
  }
}

/**
 * 写一条基线记录（`fs/observed` 记录 / 写入前的确认）。
 *
 * 原子性：先写同目录临时文件再 `rename`，避免读到半截 JSON。
 *
 * `extra` 是 {@link readStaleRecord} 的版本历史字段（`history` / `latestHash`）。
 * **刷新路径不传 `extra`** —— 那种情况下旧值必须原样保留，不能把历史写丢。
 *
 * @param record - {@link staleRecordPath} 的返回值。
 * @param fingerprint - 要落盘的版本指纹。
 * @param extra - `{ history?, latestHash? }`；缺省时沿用缓存 / 磁盘上的旧值。
 * @returns `'ok'`；`'denied'`（权限类失败：沙箱把 `~/.dsh` 挡在外面）；
 *   `'fail'`（其他失败）。调用方按「失败不阻断写入」处理。
 */
function writeStaleRecord(record, fingerprint, extra) {
  const tmp = `${record.file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    if (!staleDirReady) {
      fs.mkdirSync(record.dir, { recursive: true })
      staleDirReady = true
    }
    // 刷新路径（指纹一致、只是 at 太旧）不传 extra：从缓存 / 磁盘读回旧值，
    // 否则一次刷新就会把 history 清空，旧版本检测随之失效。
    const previous = readStaleRecord(record)
    const history = Array.isArray(extra?.history)
      ? extra.history.filter((h) => typeof h === 'string' && h !== '').slice(-OLD_VERSION_HISTORY_MAX)
      : (previous?.history ?? [])
    const latestHash = typeof extra?.latestHash === 'string' && extra.latestHash !== ''
      ? extra.latestHash
      : previous?.latestHash
    const at = Date.now()
    const body = JSON.stringify({
      path: record.normalized,
      fingerprint,
      at,
      history,
      latestHash: latestHash ?? null,
    })
    fs.writeFileSync(tmp, body, 'utf8')
    fs.renameSync(tmp, record.file)
    // 磁盘已落盘 ⇒ 同步缓存，下一次 check 不必再读回来。
    if (staleCache.size >= STALE_CACHE_CAP) staleCache.clear()
    staleCache.set(record.file, { path: record.normalized, fingerprint, at, history, latestHash })
    return 'ok'
  } catch (error) {
    // 建目录失败时把标志退回去，下一次仍走完整路径（沙箱权限后来放开能自愈）。
    staleDirReady = false
    try {
      fs.unlinkSync(tmp)
    } catch {
      // 临时文件清不掉也不影响主流程。
    }
    // 诊断：把真实原因留在计数器里，否则「写不进去」只能靠猜。
    const code = error instanceof Error ? error.code : undefined
    try {
      const stats = state().stale
      stats.lastError = `writeStaleRecord: ${code ?? ''} ${error instanceof Error ? error.message : String(error)}`
    } catch {
      // 计数器也拿不到就放弃诊断。
    }
    lastPersistErrorCode = typeof code === 'string' && code !== '' ? code : 'UNKNOWN'
    const denied = code === 'EPERM' || code === 'EACCES' || code === 'EROFS'
    return denied ? 'denied' : 'fail'
  }
}

// ── 降级提醒：基线写不进去时「响一声」（2026-11-29 新增）──────────────────────
//
// 只写一行 warn 的降级等于静音 —— 没人会去翻 `ctx.logger`。所以同一会话内
// **连续 3 次**写基线失败时，给协调者（本会话 `header.parentSession` 那个 agent）
// 发**一条** followup，把「写前版本比对已经失效」这件事推到它眼前。
//
// 三条硬约束（缺一条就会变成噪音或隐患）：
//   ① **每个会话只发一次**：发过就记 `notified`，后续失败不再发（哪怕又失败 30 次）。
//   ② **恢复可写后清标记**：写入成功即清零，允许下次再触发一次（机制自愈，不残留
//      「永久静音」状态）。已发过提醒的会话，每 {@link STALE_RECOVERY_PROBE_MS}
//      才再试一次写 —— 既探测恢复，又不为每条观察付一次注定失败的 syscall。
//   ③ **任何异常一律忽略**：取 `agents` 失败、`followup` 抛错、甚至 key 读不到，
//      都只让这次提醒消失，**绝不影响写入**（本模块第一原则）。
const STALE_DEGRADED_MARKER = '[STALE-GUARD-OFF]'

/** 连续失败几次才响一声。 */
const STALE_DEGRADED_THRESHOLD = 3

/**
 * 「写前比对已降级」这条**当前状态**的注册名 / 顺序（runtime-context snapshot）。
 *
 * 与 watchdog 的 `blackpig-ctx-high`（order 1030）同族；1040 紧随其后，
 * 让「守卫自身失效」这条比「工人高压」更靠后、更贴近当前状态块尾部。
 */
const STALE_GUARD_CONTEXT_NAME = 'blackpig-stale-guard'
const STALE_GUARD_CONTEXT_ORDER = 1040

/** 已响过之后，隔多久再试一次写以探测「恢复可写」。 */
const STALE_RECOVERY_PROBE_MS = (() => {
  // 环境变量覆盖（**只给验证与排障用**，与 TTL_ENV 同一取舍）：默认 60 s。
  try {
    const raw = process.env?.['DSH_BLACKPIG_STALE_PROBE_MS']
    const parsed = Number(raw)
    if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed)
    }
  } catch {
    // 读环境变量失败就用默认值。
  }
  return 60 * 1000
})()

/** 最近一次写基线的错误码（只用于文案；并发下取到别人的码也无害）。 */
let lastPersistErrorCode = 'UNKNOWN'

/** `sessionId -> { failures, notified, lastAttemptAt }`（只放内存，重启归零）。 */
const staleDegraded = new Map()

/** 取（或建）一个会话的降级记账。 */
function staleDegradedEntry(session) {
  const key = typeof session === 'string' && session !== '' ? session : '@global'
  let entry = staleDegraded.get(key)
  if (entry === undefined) {
    // 上限同基线缓存量级；溢出直接整体丢弃（丢掉的是计数，不是判定）。
    if (staleDegraded.size >= STALE_CACHE_CAP) staleDegraded.clear()
    entry = { failures: 0, notified: false, lastAttemptAt: 0 }
    staleDegraded.set(key, entry)
  }
  return entry
}

/**
 * 这次还要不要试写基线？
 *
 * 没响过提醒 ⇒ 要（要攒够 3 次失败才发）；响过 ⇒ 每 {@link STALE_RECOVERY_PROBE_MS}
 * 试一次，用来发现「环境又变可写了」并把标记清掉。
 */
function staleRetryDue(record) {
  try {
    const entry = staleDegradedEntry(record?.session)
    if (entry.notified !== true) return true
    return Date.now() - entry.lastAttemptAt >= STALE_RECOVERY_PROBE_MS
  } catch {
    return false
  }
}

/** `[STALE-GUARD-OFF]` 文案（固定模板，≤220 字符；不含时间戳/随机量）。 */
function staleDegradedMessage(code) {
  return (
    `${STALE_DEGRADED_MARKER} baseline check degraded: baseline file not writable` +
    ` (${code}, ${STALE_DEGRADED_THRESHOLD} times); no write is version-checked now. ` +
    'Optional: fix permission on ~\\.dsh\\blackpig-stale-guard\\, or ignore.'
  )
}

/**
 * 当前是否处于「写前比对已降级」状态（**判定用**，不含文案细节）。
 *
 * 这是**机器级**事实，不是某会话的事实：基线目录 `~/.dsh/blackpig-stale-guard`
 * 写不进去，所有会话的写前比对一起失效。所以判据只看进程级两个标志：
 *   · `stats.persistDenied` —— 某次基线写入被拒（`EPERM/EACCES/EROFS`）后置位；
 *   · `stats.degraded` —— 连续失败够阈值、已决定报出来时置位（见 `noteStaleOutcome`）。
 *
 * ⚠️ 刻意**不**按会话看 `staleDegraded` 的 `notified`：那条标记是「这个会话报过没有」，
 * 它由**该会话自己**的下一次成功写入清除。若拿它当状态判据，「A 会话降级、B 会话随后
 * 写成功（环境已恢复）」时快照会被 A 的旧标记永久钉住 —— 环境明明好了却撤不下来。
 * 环境恢复是机器级事件，判据也必须是机器级的。
 *
 * 为什么**可以**用进程级判据、不会误报：本模块的 apply 只发生在黑猪 preset 的 scope 里，
 * 快照也只装在该 scope 的 agent 上；别的 preset 的会话根本不会被装上这段文本。
 *
 * @returns 是否处于降级态。
 */
function staleIsDegraded() {
  try {
    const stats = state().stale
    return stats.persistDenied === true || stats.degraded === true
  } catch {
    return false
  }
}

/**
 * 渲染当前的 `[STALE-GUARD-OFF]` snapshot 文本。
 * 未降级 ⇒ 空串（宿主据此撤下旧快照）；降级 ⇒ {@link staleDegradedMessage} 的同一份文案。
 *
 * @returns 快照正文（可能是空串）。
 */
function staleSnapshotText() {
  if (!staleIsDegraded()) return ''
  return staleDegradedMessage(lastPersistErrorCode)
}

/**
 * 给一个 agent 装「写前比对已降级」的可撤回 runtime-context snapshot。
 *
 * 与 `blackpig-coverage-gate` / `blackpig-watchdog` 的 `installCtxHighSnapshot` 同款：
 * 在 agent 自己的 scope 注册，`text()` 每次组装现读当前状态，返回空串即撤下。
 * 只对**协调者**有意义 —— 降级是「基线写不进去」，而基线按会话记录，所以
 * 这里读的就是**该 agent 自己的**会话，不需要再去 `agents.get(parent)`。
 *
 * @param ctx - 插件上下文。
 * @param agent - 宿主 Agent。
 * @returns disposer（注册于 agent.ctx，agent 销毁时自动回收）。
 */
function installStaleSnapshot(ctx, agent) {
  const scope = agent?.ctx
  if (scope === undefined || scope === null || typeof scope.inject !== 'function') return () => {}
  const fiber = scope.inject(['systemPrompt'], (agentScope) => {
    agentScope.systemPrompt.context({
      name: STALE_GUARD_CONTEXT_NAME,
      order: STALE_GUARD_CONTEXT_ORDER,
      required: true,
      interpolate: false,
      text: () => {
        // 降级是机器级事实（`~/.dsh` 写不进去 ⇒ 所有会话一起失效），所以不看是哪个
        // 会话 —— 只要本 scope 装了快照，读的就是同一份状态。
        return staleSnapshotText()
      },
    })
  })
  return () => { try { fiber?.dispose?.() } catch { /* ignore */ } }
}

/** 造一条合法的 user 角色消息（与 watchdog 的 `noticeMessage()` 同形状，不 import 宿主包）。 */
function noticeMessage(text) {
  let id
  try {
    id = globalThis.crypto?.randomUUID?.()
  } catch {
    id = undefined
  }
  if (typeof id !== 'string' || id === '') {
    id = `bp-stale-guard-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
  }
  return { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'blackpig-file-guard', form: 'notice' } }
}

/**
 * 唤醒文案：**只说「去看快照」**，不重复快照正文、也不带 `[STALE-GUARD-OFF]` 标记。
 *
 * 两条理由：
 *   ① 同一事实两处文案必然漂移；
 *   ② followup 写进会话历史后**永久留在上下文里**（README 坑 21），恢复可写后这条
 *      旧文案撤不下来 —— 那正是本次要修的病。所以唤醒文案本身不陈述任何状态
 *      （不说「已降级」「仍降级」），只把人叫醒；状态结论一律由 snapshot 承担，
 *      它会随状态自动撤下。
 */
function staleWakeMessage() {
  return (
    'blackpig-file-guard: read the `blackpig-stale-guard` snapshot; ' +
    'this notice only wakes you, not the current state.'
  )
}

/**
 * 找「协调者」：本会话 `header.parentSession` 指向的那个 agent。
 *
 * 取法与 watchdog 的 `parentWakeability()` 一致（`ctx.get('agents')` + `get(id)`），
 * 全程兜错；取不到就返回 `undefined`（调用方据此只留日志，不嘟囔）。
 */
function coordinatorOf(ctx, actor) {
  try {
    let parentId
    try {
      parentId = actor?.agent?.session?.header?.parentSession
      if (parentId === undefined || parentId === null) parentId = actor?.agent?.session?.header?.parentId
    } catch {
      parentId = undefined
    }
    if (typeof parentId !== 'string' || parentId === '') return undefined
    let agents
    try {
      agents = ctx.get?.('agents')
    } catch {
      agents = undefined
    }
    if (agents === undefined || agents === null || typeof agents.get !== 'function') return undefined
    const parent = agents.get(parentId)
    return parent === undefined || parent === null ? undefined : parent
  } catch {
    return undefined
  }
}

/**
 * 记一次基线写结果：连续失败到阈值 ⇒ 标记该会话「已降级」（快照正文由此渲染）。
 *
 * 成功 ⇒ 清零 + 清标记（下次还能再降级一次，快照随之自动撤下）。
 * 失败 ⇒ 累加，够 3 次且没降级过就置位；**另外**在协调者当时 idle 的情况下
 * 补一次 followup **纯唤醒**（正文只说「去看当前快照」，不重复快照全文）。
 *
 * 为什么唤醒与快照分开：快照由宿主按步重放/替换，**不会唤醒 idle 会话**
 * （`Session.append` / `agent.inject` 明确 "without waking the driver"）。降级发生在
 * 写入路径上，若父会话此刻正闲着，光有快照它永远看不到 —— 所以要一次 followup
 * 把它叫醒；叫醒后模型读到的仍是快照那一份唯一文案，不会出现两处措辞漂移。
 * 父会话在跑（非 idle）时不发：它下一步组装时快照自然就在。
 *
 * 整函数包 try/catch：提醒发不出去是小事，写入被它带崩是事故。
 */
function noteStaleOutcome(ctx, record, outcome, actor, warn) {
  try {
    const entry = staleDegradedEntry(record?.session)
    entry.lastAttemptAt = Date.now()
    if (outcome === 'ok') {
      entry.failures = 0
      entry.notified = false
      // 恢复可写 ⇒ 顺手把「已降级」标志清掉，让写前比对重新生效（否则一次降级会
      // 把整个进程生命周期都留在放行状态）。快照的 text() 读的就是这两个标志，
      // 所以这一步同时把 `[STALE-GUARD-OFF]` 从上下文里撤下来。
      try {
        const stats = state().stale
        stats.persistDenied = false
        stats.degraded = false
      } catch {
        // 计数器拿不到不影响别的。
      }
      return
    }
    entry.failures += 1
    if (entry.notified === true) return
    if (entry.failures < STALE_DEGRADED_THRESHOLD) return
    // 先记标记再发：`followup` 抛错也不能变成「每条观察发一次」。
    // 置位这一刻快照正文就变成非空，下一次组装自然带出 —— 与唤醒彼此独立。
    entry.notified = true
    try {
      const stats = state().stale
      stats.degraded = true
    } catch {
      // 进程级标志写不进也不影响 `entry.notified` 这条判据。
    }
    const code = lastPersistErrorCode
    const parent = coordinatorOf(ctx, actor)
    if (parent === undefined || typeof parent.followup !== 'function') {
      warn(`${STALE_DEGRADED_MARKER} baseline writes fail (${code}, ${STALE_DEGRADED_THRESHOLD} in a row) but no coordinator session is reachable; log-only.`)
      return
    }
    // 只在父会话 **idle** 时补唤醒：它在跑的话下一步就会读到快照，再发一条只是噪声。
    if (staleCoordinatorBusy(parent)) {
      warn(`${STALE_DEGRADED_MARKER} baseline writes fail (${code}) but the coordinator is running; the snapshot will carry the notice, no wake-up followup sent.`)
      return
    }
    try {
      parent.followup(noticeMessage(staleWakeMessage()))
      try {
        const stats = state().stale
        stats.degradedNotices = (Number.isFinite(stats.degradedNotices) ? stats.degradedNotices : 0) + 1
      } catch {
        // 计数失败不影响已发出的提醒。
      }
    } catch (error) {
      warn(`${STALE_DEGRADED_MARKER} followup to the coordinator was declined: ${error instanceof Error ? error.message : String(error)}`)
    }
  } catch {
    // 提醒链路的任何异常都不许影响写入。
  }
}

/**
 * 协调者此刻是否「在跑」（非 idle）。
 *
 * 读 `agent.status`（`dsh-agent` 的类型里是 `'idle' | 'running'`）。读不到时按
 * **在跑**处理：宁可少发一条唤醒（快照仍在），也不要给一个正在跑的会话塞噪声。
 */
function staleCoordinatorBusy(agent) {
  try {
    return agent?.status !== 'idle'
  } catch {
    return true
  }
}

/**
 * 惰性清理：删掉超 TTL 的记录，并在文件数超上限时按 `at` 最旧淘汰。
 *
 * 由调用方每 {@link STALE_SWEEP_EVERY} 次写触发一次，**不开独立定时器**
 * （守卫不该在宿主里常驻一个 timer）。任何失败只 warn。
 *
 * @returns `{ removed, kept }`，读不到目录时返回 `undefined`。
 */
function sweepStaleRecords(warn) {
  const dir = staleDir()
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
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const file = path.join(dir, name)
    let at = 0
    let ok = false
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      at = Number.isFinite(parsed?.at) ? parsed.at : 0
      ok = true
    } catch {
      ok = false // 坏记录一律按「过期」删掉，别让它长期占位。
    }
    if (!ok || now - at > STALE_TTL_MS) {
      try {
        fs.unlinkSync(file)
        removed += 1
      } catch (error) {
        warn(`stale-sweep could not remove "${name}": ${error instanceof Error ? error.message : String(error)}`)
      }
      continue
    }
    kept.push({ file, at })
  }
  if (kept.length > STALE_MAX_FILES) {
    kept.sort((a, b) => a.at - b.at)
    for (const entry of kept.slice(0, kept.length - STALE_MAX_FILES)) {
      try {
        fs.unlinkSync(entry.file)
        removed += 1
      } catch (error) {
        warn(`stale-sweep could not evict "${path.basename(entry.file)}": ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  return { removed }
}

/**
 * 指纹差异文案（供拒绝文案用）。
 *
 * 0.3.0-rc.5 起 `FsVersion` 是**不透明** token：`dsh-fs/src/types.ts` 对它写的是
 * "consumers MUST NOT interpret this token"，`FsInfo` 也只有 `version` / `type` / `size`
 * ——**没有公开的 mtime 字段**。旧实现按 `:` 拆成 `dev:ino:size:mtimeNs:ctimeNs` 再报
 * size / mtime / ctime / inode 差异，那是在解读不透明 token，rc.5 不许；这里只把两枚
 * token 原样对照（相等即「没变过」，不等就把两个值都给出来）。
 */
function readableDiff(baseline, current) {
  return `fingerprint ${baseline} -> ${current}`
}

/** 相对秒数（文案要素 b）。 */
function ageSeconds(at, now) {
  const ms = Math.max(0, now - (Number.isFinite(at) ? at : now))
  return Math.round(ms / 100) / 10
}

/**
 * 组装 `FS_STALE_WRITE_BASELINE` 的拒绝文案。四要素缺一不可：
 *   (a) 文件路径；
 *   (b) 你这个基线是几秒前拿到的、此后它被改过；
 *   (c) 当前指纹 vs 基线指纹（两枚不透明 version token 原样对照）；
 *   (d) 可执行的下一步：重新 `read` 再改；确要整文件覆盖就在 brief 里声明。
 */
function staleRefusalMessage(target, baseline, current, now) {
  const displayPath = target?.displayPath ?? target?.targetKey ?? '<unknown>'
  const age = ageSeconds(baseline.at, now)
  return (
    `cannot write "${displayPath}": stale write baseline (FS_STALE_WRITE_BASELINE); your read is ${age}s old and the file changed: ${readableDiff(baseline.fingerprint, current)}. ` +
    `Next: (1) read it again, then edit (read refreshes the baseline); ` +
    `(2) to replace the whole file over someone else's change, state "whole-file replace" in the brief and say why.`
  )
}

/** 组装 `FS_STALE_NO_BASELINE` 的拒绝文案（保守拒一次，要求先读）。 */
function noBaselineMessage(target) {
  const displayPath = target?.displayPath ?? target?.targetKey ?? '<unknown>'
  return (
    `cannot write "${displayPath}": no write baseline (FS_STALE_NO_BASELINE). ` +
    `No previous fingerprint for this file (first write, or host restarted). Next: read the file once to create the baseline, then retry.`
  )
}

/**
 * 组装 `FS_STALE_OLD_VERSION_WRITE` 的拒绝文案。
 *
 * 必须说清三件事（缺一条模型就会「再试一次同样的写」）：
 *   (a) 你手里的是**旧版本**（给出内容哈希前 8 位，可和 read 到的内容对照）；
 *   (b) 磁盘上现在已经是**更新版本**；
 *   (c) 合法回退的正确做法：先 read 看最新内容，基于它写出**新内容**再写。
 *
 * 刻意**不**提供「重读后重试同一哈希就放行一次」的逃生口 —— 那正是漏洞本身。
 */
function oldVersionMessage(target, hash, baseline) {
  const displayPath = target?.displayPath ?? target?.targetKey ?? '<unknown>'
  const h8 = String(hash ?? '').slice(0, 8)
  const latest8 = String(baseline?.latestHash ?? '').slice(0, 8)
  return (
    `cannot write "${displayPath}": OLD version (FS_STALE_OLD_VERSION_WRITE): yours h8=${h8}, disk is newer h8=${latest8}. ` +
    `Read the latest content, merge, and write **new** content based on it (a hash not in history); do not overwrite directly.`
  )
}

/**
 * 取 `fs` 服务（**只用 `ctx.get`，绝不碰 `ctx.fs`**）。
 *
 * 本插件刻意不 `inject`（见文件头），而不 inject 的上下文里 `ctx.fs` 这个属性访问
 * 会被 cordis 的 proxy 直接抛 `cannot get property "fs" without inject`
 * （`cordis/src/reflect.ts:152`）—— 那不是「服务不在」，是这个访问姿势本身非法。
 * `ctx.get('fs')` 是公开的、与 inject 无关的取法（`reflect.ts:247`）。
 *
 * @returns `{ stat }` 形状的服务，或 `undefined`（服务未就绪 / 不存在）。
 */
function resolveFs(ctx) {
  try {
    const direct = ctx.get?.('fs')
    if (direct !== undefined && direct !== null && typeof direct.stat === 'function') return direct
  } catch {
    // 落到下面的 non-strict 再试一次。
  }
  try {
    const loose = ctx.get?.('fs', false)
    if (loose !== undefined && loose !== null && typeof loose.stat === 'function') return loose
  } catch {
    // 服务确实不可用。
  }
  return undefined
}

/**
 * 写前基线判定（stale 守卫的核心）。
 *
 * 调用顺序由外层保证：**先** {@link decide}（claim），**再** 调本函数 —— 两者
 * 共存时 claim 的拒绝优先（「有人在写」比「你的版本旧」更紧急、更可执行）。
 *
 * @returns `'pass'`（新建 / 无文件）、`'checked'`（一致，且基线已刷新到当前版本）。
 * @throws FsError 带 `FS_STALE_WRITE_BASELINE` / `FS_STALE_NO_BASELINE` /
 *   `FS_STALE_OLD_VERSION_WRITE`。
 */
async function decideStale(ctx, target, actor, net, warn = () => {}, oldVersionEnabled = true) {
  const record = staleRecordPath(target, actor)
  if (record === undefined) return 'pass' // 无路径 ⇒ 无法比对，放行（失败安全）

  const fsService = resolveFs(ctx)
  if (fsService === undefined) return 'pass' // 服务不可用 ⇒ 静默停用本层（外层已 warn 一次）

  // 现取当前指纹（γ 的取法）。stat 取不到 ⇒ 目标不存在，是创建而非覆盖，
  // 没有「旧版本」可陈旧；放行，等写成功的 `fs/observed` 建基线。
  const info = await fsService.stat(target, actor?.signal)
  if (info === undefined || info.type !== 'file') return 'pass'
  const current = String(info.version)

  const baseline = readStaleRecord(record)
  const now = Date.now()

  // ── 基线落不了盘时的降级（沙箱把 `~/.dsh` 挡在外面）──
  // 前提事实（离线实测）：宿主的 `sandbox-policy` 默认 `workspace-write`，其
  // workspaceRoot 是进程 cwd；`~/.dsh` 不在可写根里 ⇒ 本进程对基线目录 `EPERM`。
  // 这种情况下**不能**继续按「无基线 ⇒ 拒」走：基线永远写不进去，每一次写都会
  // 被拒成 `FS_STALE_NO_BASELINE`，等于把整台机器锁死。降级口径是：
  //   ① 该 target 在磁盘上没有基线 且 曾经写入被拒（denied）
  //      ⇒ 放行（本次无可比对，且记不住，只能放行）；
  //   ② 磁盘上**有**基线（先前在可写环境里落过盘）⇒ 照常比对，机制照常生效。
  // 降级只在 `persistDenied` 之后生效，且只置一次标志、warn 一次。
  if (net.persistDenied && baseline === undefined) {
    net.degraded = true
    return 'pass'
  }

  if (baseline === undefined) {
    net.misses += 1
    throw new FsError(noBaselineMessage(target), FS_STALE_NO_BASELINE)
  }
  if (baseline.fingerprint !== current) {
    net.refusals += 1
    throw new FsError(staleRefusalMessage(target, baseline, current, now), FS_STALE_WRITE_BASELINE)
  }

  // ── 旧版本写：指纹闸已过，但内容其实是历史版本（照抄回退）──
  //
  // 指纹一致只说明「写者刚看过当前版本」，不说明「他要写的就是当前版本」：
  // A 读到 v1 → B 改出 v2 → A 重读 v2 → A 手滑又贴回 v1，指纹闸完全放行。
  // 这里用内容哈希历史补上这一层：**严格拒绝**，不给「重读后重试同一哈希」的
  // 逃生口（那正是漏洞路径）。合法回退 = 读最新内容 → 写出新内容，新哈希不在
  // 历史里，自然放行。
  //
  // 只在 `actor.name === 'write'` 时检查：edit / apply_patch 拿不到「整份新内容」，
  // 无法在这里判定（它们的旧版本风险由指纹闸 + 下方 `fs/observed` 的历史维护兜底）。
  if (oldVersionEnabled !== false && typeof baseline.latestHash === 'string') {
    const h = actor?.name === 'write' && typeof actor?.arguments?.content === 'string'
      ? contentHash(actor.arguments.content)
      : undefined
    if (typeof h === 'string' && h !== baseline.latestHash && baseline.history.includes(h)) {
      net.oldVersionRefusals = (Number.isFinite(net.oldVersionRefusals) ? net.oldVersionRefusals : 0) + 1
      throw new FsError(oldVersionMessage(target, h, baseline), FS_STALE_OLD_VERSION_WRITE)
    }
  }
  // 一致：基线已经等于当前指纹 —— 只有 `at` 太旧才重写（否则白花两次 syscall）。
  if (now - baseline.at > STALE_REFRESH_MS) {
    const outcome = writeStaleRecord(record, current)
    if (outcome === 'denied') net.persistDenied = true
    // 刷新失败也要记账：**有**基线的机器哪天变成不可写，同样要响一声（不是只有
    // 「从没写过」的机器才降级）。
    noteStaleOutcome(ctx, record, outcome, actor, warn)
  }
  return 'checked'
}

/**
 * 取（或建）进程内的占用表。
 *
 * 结构固定为 `{ claims: Map<targetKey, claim>, gone: Map<targetKey, tombstone> }`；
 * 若别处留下了形状不对的同名属性，一律重建 —— 半损坏的状态比空状态更危险
 * （可能让某个文件永远被判成「有主」）。
 */
function state() {
  const bag = globalThis
  let current = bag[STATE_KEY]
  if (
    current === undefined ||
    current === null ||
    typeof current !== 'object' ||
    !(current.claims instanceof Map) ||
    !(current.gone instanceof Map)
  ) {
    current = {
      claims: new Map(),
      gone: new Map(),
      // ── blackpig_scope（2026-12-14）──
      // `scope`          : 目录锁表，键 = `${树根}\u0000${规范化目录}`，一个目录一条 claim
      // `scopePending`   : 声明票 Map<sessionId, 票[]>（同回合可并存多张，各自按回合边界/兜底 TTL/uses 作废）
      // `scopeTurn`      : 每个会话当前回合号 Map<sessionId, turn>（agent/pre-step 记录）
      // `scopeActive`    : 正在执行的那次调用 Map<`c:<callId>`, { ticketId, readOnly, paths }>
      // `scopeTimers`    : 每条命令一个心跳 setInterval Map<ticketId, timer>
      scope: new Map(),
      scopePending: new Map(),
      scopeTurn: new Map(),
      scopeActive: new Map(),
      scopeTimers: new Map(),
    }
    bag[STATE_KEY] = current
  }
  // 旧副本 / HMR 留下的对象可能没有这几张表（或形状不对）：一律补成 Map，
  // 半损坏的状态比空状态更危险（可能让某个目录永远被判成「有主」）。
  for (const table of ['scope', 'scopePending', 'scopeActive', 'scopeTimers', 'scopeTurn']) {
    if (!(current[table] instanceof Map)) current[table] = new Map()
  }
  // 声明闸的诊断计数（只读、不参与判定）。
  if (current.scopeStats === undefined || current.scopeStats === null || typeof current.scopeStats !== 'object') {
    current.scopeStats = {
      declared: 0,
      readOnlyDeclared: 0,
      refusedRequired: 0,
      refusedConflict: 0,
      refusedTooWide: 0,
      refusedInvalid: 0,
      acquiredDirs: 0,
      releasedTickets: 0,
      conflicts: 0,
      readOnlyViolations: 0,
      lastError: null,
      // 2026-12-18 q20：只读 shell 命令免票/影子观察计数（诊断用，不参与判定）。
      readCommandExempt: 0,
      readCommandShadowed: 0,
      readCommandShadowLogs: 0,
      readCommandShadowReasons: [],
    }
  }
  // 旧副本 / HMR 可能已持有缺新字段的 scopeStats：补零，不重置既有计数。
  for (const field of ['readCommandExempt', 'readCommandShadowed', 'readCommandShadowLogs']) {
    if (typeof current.scopeStats[field] !== 'number') current.scopeStats[field] = 0
  }
  if (!Array.isArray(current.scopeStats.readCommandShadowReasons)) current.scopeStats.readCommandShadowReasons = []
  // 诊断计数（只读、不参与判定）：跨模块实例共享同一份，排障时能一眼看出
  // 「监听器挂上了吗 / 记录写成功了吗 / 哪一步抛了」。
  if (current.stale === undefined || current.stale === null || typeof current.stale !== 'object') {
    current.stale = {
      applied: 0, observedEvents: 0, recordsWritten: 0, recordFailures: 0,
      checks: 0, refusals: 0, misses: 0, errors: 0, lastError: null, enabled: null, dir: null,
      persistDenied: false, degraded: false, degradedNotices: 0,
      // 旧版本写被拒的次数（诊断用；不参与判定）。
      oldVersionRefusals: 0,
      // read 热路径跳过的整文件读盘哈希次数 / 仍然发生的次数（诊断用；不参与判定）。
      // 同一版本连续观察时指纹不变 ⇒ 内容必然不变 ⇒ 只应计入 hashReads 一次。
      hashReads: 0, hashSkips: 0,
    }
  }
  // 同一进程里若别处先建过旧形状的 stale 计数（HMR / 旧副本），补上这次新增的字段。
  if (typeof current.stale.oldVersionRefusals !== 'number') current.stale.oldVersionRefusals = 0
  if (typeof current.stale.hashReads !== 'number') current.stale.hashReads = 0
  if (typeof current.stale.hashSkips !== 'number') current.stale.hashSkips = 0
  return current
}

/**
 * 读一个 agent 的 sessionId（`actor.agent?.session?.id`，兜 `agent.id`）。
 *
 * 两次读取各自兜错：`session` 可能已被拆掉、`id` 可能是 throwing getter
 * （见 guard-v10.mjs `keyOf` 的同款教训）。取不到返回 `undefined` ——
 * 调用方必须容忍「没有 sessionId」（非 agent 上下文的直接调用）。
 */
function sessionIdOf(actor) {
  try {
    const agent = actor?.agent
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

/**
 * 读一个会话的父会话 id（`header.parentSession`，兜 `header.parentId`）。
 *
 * 与 `coordinatorOf` 同一取法、同样全程兜错。取不到返回 `undefined` —— 调用方据此
 * 把「往上走不动了」当成树根。**不查 `agents` 服务**：父会话可能已经不在活注册表里
 * （重启 / 结束），但 header 上冻着的 id 仍是同一棵树的证据，拿它当根才对。
 */
function parentSessionOf(session) {
  try {
    const header = session?.header
    let parent
    try {
      parent = header?.parentSession
      if (parent === undefined || parent === null) parent = header?.parentId
    } catch {
      parent = undefined
    }
    return typeof parent === 'string' && parent !== '' ? parent : undefined
  } catch {
    return undefined
  }
}

/**
 * 沿 `parentSessionId` 向上找到**最顶层会话 id**（会话树根）—— `blackpig_scope` 目录锁
 * 与「是不是黑猪树」判定的分组键（旧 shell claim 已删除，2026-12-14）。
 *
 * ── 为什么必须分组 ────────────────────────────────────────────────────────────
 *
 * 原实现是 `SHELL_CLAIM_KEY = 'shell'` 一把**全进程**锁：任何一棵树里的任何一个
 * worker 在跑命令，**所有**会话（含与它毫无关系的另一个项目）的 pwsh 全被拒。
 * 2026-12-13 实测：一个卡在 running 的 worker 把会话 30d88e57 的 shell 锁了 200+ 秒。
 * shell 真正需要互斥的粒度是「同一棵树的命令会互相踩」—— 同一棵树共用一个工作目录、
 * 共享同一批后台进程；跨树则是两件不相干的事，没有任何理由互相阻塞。
 *
 * ── 为什么按「根」而不是按「父」──────────────────────────────────────────────
 *
 * 按父分组时，兄弟 worker（同父不同子）互不阻塞，但它们仍在同一个目录里抢同样的
 * 文件/端口，等于把互斥缩没。按根分组 = 「同一棵树内串行，树与树之间并行」，
 * 正好对上「一个项目一条命令线」的直觉。
 *
 * ── 循环保护 ──────────────────────────────────────────────────────────────────
 *
 * 父子关系正常是一棵树；若 header 被写成环（A→B→A），朴素 while 会死循环并卡住
 * **每一次** shell 调用。所以用 `seen` 集合封顶：一旦发现重复 id 立即停，把当前
 * 这个 id 当根。取不到任何 id（非 agent 上下文）返回 `undefined`，由调用方放行。
 *
 * @param actor - 工具执行上下文（`actor.agent.session`）。
 * @returns 会话树根 id；没有 sessionId 时 `undefined`。
 */
function shellRootOf(actor) {
  const self = sessionIdOf(actor)
  if (self === undefined) return undefined
  const seen = new Set([self])
  let current = self
  let session
  try {
    session = actor?.agent?.session
  } catch {
    session = undefined
  }
  for (let depth = 0; depth < 64; depth += 1) {
    const parent = parentSessionOf(session)
    if (parent === undefined) return current
    if (seen.has(parent)) return current // 环：到此为止，别死循环
    seen.add(parent)
    current = parent
    // 拿到父会话对象才能继续往上：`agents.get()` 是公开取法（与 livenessOf 同款）。
    // 取不到（父会话已不在活注册表 / 服务不可用）⇒ 这个 parent id 就是根。
    let next
    try {
      next = actor?.agent?.ctx?.get?.('agents')?.get?.(parent)
    } catch {
      next = undefined
    }
    if (next === undefined || next === null) return current
    try {
      session = next.session
    } catch {
      session = undefined
    }
    if (session === undefined || session === null) return current
  }
  return current
}

/**
 * 读一个 agent 的显示名（派活时的 `description`）。
 *
 * 宿主 0.3.0-rc.5 的读法：`dsh-subagent` 把 `subagent/descriptor` 折进 `sessionProjections`
 * 的 `subagent` 投影（`dsh-subagent/src/projection.ts:180-193`，key 是 `'subagent'`，
 * wire 值是 `{ mode, label?, seq } | null`），宿主自己就是
 * `ctx.sessionProjections.getProjections(session, ['subagent']).values.subagent` 这样取
 * （`dsh-subagent/src/manager.ts:612`、`dsh-api-session-controller/src/commands.ts:502-505`）。
 * 旧实现 `projections.get('subagentIdentity').stateOf(...)` 的投影 key 与方法在 rc.5 都不存在，
 * 只会静默读不到。全程兜错：label 只是**给人看的补充信息**，读不到就退到 id 前缀，
 * 绝不因此影响判定。
 */
function labelOf(agent) {
  try {
    const projections = agent?.ctx?.get?.('sessionProjections')
    const session = agent?.session
    if (projections === undefined || projections === null) return undefined
    if (session === undefined || session === null) return undefined
    if (typeof projections.getProjections !== 'function') return undefined
    const snapshot = projections.getProjections(session, ['subagent'])
    const label = snapshot?.values?.subagent?.label
    if (typeof label === 'string' && label !== '') return label
  } catch {
    // 读不到就是没有：下面退到 id 前缀。
  }
  return undefined
}

/**
 * 四要素里的「持有者身份」。
 *
 * 有 label 给 label（人一眼认得）；没有就给完整 childSessionId —— 文案里的
 * `childSessionId=<全文>` 可原样粘进 `blackpig_send_to_subagent` 的 `agent_id`，
 * 绝不是被截断的半个 id（截断的 id 不可复原、不可执行，等于没给）。
 */
function ownerIdentity(claim) {
  if (typeof claim.ownerLabel === 'string' && claim.ownerLabel !== '') return `"${claim.ownerLabel}"`
  return `childSessionId=${claim.ownerSessionId}`
}

/** 相对秒数（文案要素 c）。 */
function heldSeconds(claim, now) {
  const ms = Math.max(0, now - claim.at)
  return Math.round(ms / 100) / 10
}

/**
 * 组装拒绝文案（中文 —— 与包内现有对外文案语言一致：
 * `subtalk.mjs` 的模型可见错误是英文短句，但给人看的说明性文案一律中文，
 * 且中文版把「下一步怎么做」说全；此处是**给模型看的操作指令**，用中文）。
 *
 * 四要素缺一不可：
 *   (a) displayPath        —— 到底是哪个文件
 *   (b) 持有者身份          —— label 或可复原的 childSessionId
 *   (c) 持有起始时间（相对秒）
 *   (d) 具体可执行的下一步    —— 用 blackpig_send_to_subagent 交给同一个 worker；或等它结束
 */
function refusalMessage(target, claim, now) {
  const displayPath = target?.displayPath ?? target?.targetKey ?? '<unknown>'
  const seconds = heldSeconds(claim, now)
  return (
    `cannot write "${displayPath}": claimed by another worker (${ownerIdentity(claim)}, ${seconds}s). ` +
    `Do not add a second writer or overwrite it. Next: (1) hand this change to that worker with blackpig_send_to_subagent ` +
    `(agent_id=${claim.ownerSessionId}); (2) wait for it to finish, then retry.`
  )
}

/** 放行：`await next()` 一次，原样交回下游值。任何情况下都不丢下游的 intent。 */
async function pass(next) {
  return await next()
}

/**
 * 判断一个 claim 是否已死（R3-prune）。
 *
 * ⚠️ 三态，不是两态：`agents` 服务**取不到 ≠ 已死**。取不到时返回 `'unknown'`
 * 并且**跳过释放** —— 否则守卫在服务未就绪的窗口里会把自己见过的所有占用全清掉，
 * 正好在最需要它的时刻失效。
 */
function livenessOf(ctx, ownerSessionId) {
  let agents
  try {
    agents = ctx.get?.('agents')
  } catch {
    return 'unknown'
  }
  if (agents === undefined || agents === null || typeof agents.get !== 'function') return 'unknown'
  let live
  try {
    live = agents.get(ownerSessionId)
  } catch {
    return 'unknown'
  }
  return live === undefined || live === null ? 'dead' : 'alive'
}

/**
 * 释放一个 targetKey 的占用。
 *
 * 同时写一条 `gone` 记录（最多 16 条）：持有者结束后，文案里仍能说「刚才是谁
 * 写的」，模型重试时不会一脸茫然（这是 R3 的副产品，只供文案，不参与判定）。
 */
function release(stateBag, targetKey) {
  const claim = stateBag.claims.get(targetKey)
  stateBag.claims.delete(targetKey)
  if (claim !== undefined) {
    stateBag.gone.delete(targetKey)
    stateBag.gone.set(targetKey, { ownerSessionId: claim.ownerSessionId, at: Date.now() })
    while (stateBag.gone.size > GONE_CAP) {
      const oldest = stateBag.gone.keys().next()
      if (oldest.done === true) break
      stateBag.gone.delete(oldest.value)
    }
  }
}

/** 释放某个 session 持有的**全部**占用（R3-agent-disposed）。 */
function releaseAll(stateBag, ownerSessionId) {
  for (const [targetKey, claim] of [...stateBag.claims]) {
    if (claim.ownerSessionId === ownerSessionId) release(stateBag, targetKey)
  }
}

/** 解析 TTL：config 优先，其次环境变量，最后默认值。非法值一律回落（不因配置打错而抛）。 */
function resolveTtl(config) {
  const fromConfig = config?.ttlMs
  if (Number.isInteger(fromConfig) && fromConfig > 0) return fromConfig
  let raw
  try {
    raw = process.env?.[TTL_ENV]
  } catch {
    raw = undefined
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed)
  }
  return DEFAULT_TTL_MS
}

/**
 * 当前调用方是否「确认存在兄弟 worker」（R5 的输入）。
 *
 * 只用宿主公开的 `agents.list()`（`dsh-agent/lib/index.js:727`）+ 每个 agent 的
 * `status`：除自己以外还有 `status === 'running'` 的 agent ⇒ 有兄弟。
 * 与 `dsh-subagent` 自己的 `runningDescendants`（`lib/index.js:515`）同一口径。
 *
 * 「取不到」返回 `'unknown'`，由调用方按 R5 选定的口径处理。
 */
function hasRunningPeer(ctx, selfSessionId) {
  let agents
  try {
    agents = ctx.get?.('agents')
  } catch {
    return 'unknown'
  }
  if (agents === undefined || agents === null || typeof agents.list !== 'function') return 'unknown'
  let list
  try {
    list = agents.list()
  } catch {
    return 'unknown'
  }
  if (!Array.isArray(list)) return 'unknown'
  const peers = list.filter((agent) => agent !== undefined && agent !== null && agent.id !== selfSessionId)
  return peers.some((agent) => agent.status === 'running')
}

/**
 * q130：同树内除自己、除树根以外仍 `running` 的 worker 数。
 *
 * 与 {@link hasRunningPeer} 同一取数口径（`agents.list()` + `status`），但按
 * {@link shellRootOf} 限定在同一棵会话树，且不把协调者根算进计数。
 * 「取不到 / 形状不对」返回 `'unknown'` —— 调用方按 fail-closed 处理（照常加闸）。
 * 每次调用现算、不缓存：worker 的 running/idle 随时会变。
 */
function runningSiblingWorkers(ctx, agent, selfSessionId) {
  let agents
  try {
    agents = ctx.get?.('agents')
  } catch {
    return 'unknown'
  }
  if (agents === undefined || agents === null || typeof agents.list !== 'function') return 'unknown'
  let list
  try {
    list = agents.list()
  } catch {
    return 'unknown'
  }
  if (!Array.isArray(list)) return 'unknown'
  let rootId
  try {
    rootId = shellRootOf({ agent })
  } catch {
    rootId = undefined
  }
  if (typeof rootId !== 'string' || rootId === '') return 'unknown'
  let count = 0
  for (const other of list) {
    if (other === undefined || other === null || typeof other !== 'object') return 'unknown'
    let id
    try {
      id = other.id
    } catch {
      return 'unknown'
    }
    if (typeof id !== 'string' || id === '') return 'unknown'
    if (id === selfSessionId || id === rootId) continue
    let otherRoot
    try {
      otherRoot = shellRootOf({ agent: other })
    } catch {
      otherRoot = undefined
    }
    if (typeof otherRoot !== 'string' || otherRoot === '') return 'unknown'
    if (otherRoot !== rootId) continue
    let status
    try {
      status = other.status
    } catch {
      return 'unknown'
    }
    if (typeof status !== 'string' || status === '') return 'unknown'
    if (status === 'running') count += 1
  }
  return count
}

/**
 * q141：本次调用的单人判定（每次 tools/pre-execute 现算，不缓存、不记账）。
 *
 * 只有「同树内除了自己与根以外没有任何 running worker」才返回 `'solo'`；
 * 有其他 running worker ⇒ `'multi'`；agents 服务/形状读不到、树根取不到 ⇒
 * `'unknown'`（调用方 fail-closed，照常加闸）。
 */
function soloWriteVerdict(ctx, actor, selfSessionId) {
  let rootId
  try {
    rootId = shellRootOf(actor)
  } catch {
    rootId = undefined
  }
  if (typeof rootId !== 'string' || rootId === '') return 'unknown'
  const count = runningSiblingWorkers(ctx, actor?.agent, selfSessionId)
  if (count === 'unknown') return 'unknown'
  if (count > 0) return 'multi'
  return 'solo'
}

/**
 * 核心判定。**只做判定**，不做 I/O、不调用 next()；抛错即拒绝，正常返回即放行。
 *
 * 规则（每条都在这里实现，编号与需求一致）：
 *
 *  R4 自己放行 —— owner === 自己 ⇒ 刷新 `at` 后放行。续写自己的活不许锁死自己。
 *     刷新而不重置：TTL 是「这个人还活着」的兜底，一直刷新等于把兜底变成永不过期；
 *     但同一 worker 连续写同一文件本来就该续命，所以刷新（不是新建）是对的。
 *
 *  R2 拒绝    —— 有主 && owner ≠ 自己 && owner 仍存活 ⇒ throw FS_CLAIMED_BY_PEER。
 *     「仍存活」的判据是 R3 三路释放之后还剩下什么：prune 过、TTL 过、disposed
 *     过都已在前面被清掉，走到这里还在的表项就是活的。
 *
 *  R1 占用    —— 无主 ⇒ 登记当前 sessionId 与 label，放行。
 *
 *  R5 单人零登记（设计判断点，**选 A，总是登记、总是拒绝**）：
 *     理由 —— ① 判据可判：不需要依赖 `agents` 服务是否可用、`status` 字段是否
 *     存在，代码路径只有一条；② 不引入 false-negative：两个 worker「同时起步」
 *     时，谁都可能先被调用而彼时对方尚未 `running`，B 分支下双方都看到「没有
 *     兄弟」⇒ 双方都放行 ⇒ 守卫在最典型的撞车场景里恰好失效；③ 自锁死风险
 *     已被 R4 消掉（自己重入永远放行），单人残留的占用只可能由**别人**撞上，
 *     而单人不该有别人的写入；④ 残留必被清：`agent/disposed`（会话结束）与
 *     TTL（600 s 默认）两道，另有 liveness prune 兜底。
 *
 * 任何「拿不到 sessionId」的调用（非 agent 上下文）一律**放行**且不登记：
 * 没有身份就没有归属，登记一个不知属于谁的占用只会误拒后来者。
 */
/**
 * 3.0 适配（2026-12-13）：在 **intent 阶段**算出「本次提交后内容」的哈希。
 *
 * 只做判定、不落盘、不写基线；命中历史版本由调用方抛
 * `FS_STALE_OLD_VERSION_WRITE`。取不到就返回 `undefined`（降级交给版本 guard）。
 *
 * 覆盖范围：
 *   · `write`   —— `actor.arguments.content` 是整份新内容，零 I/O 可算；
 *   · `edit`    —— 读当前内容后按宿主 `literalEdit` 语义求 after
 *                  （`dsh-util-file-operations` 的 normalize/split/join 同款）；
 *   · `apply_patch` —— 用 `@deepseek-ai/dsh-fs-patch` 的 `parsePatch()` 按路径
 *                  挑出属于当前 target 的操作，再取该路径「最后一次写内容」的 after：
 *                  `add` 直接用 `operation.content`；普通 `update` 读当前文本后用
 *                  `applyHunks()` 求 after；`delete` / `move` 不产生本路径的新内容 ⇒
 *                  跳过（delete 仍只由 claim 管，move 行为不变）。
 *
 * @param ctx - 插件上下文（取 fs 服务）。
 * @param target - 宿主 target。
 * @param actor - ToolExecution（`name` / `arguments` / `signal`）。
 * @param warn - 限频 warn（解析/读盘失败时记一条，绝不因此拒绝）。
 * @returns 64 位 hex 或 undefined。
 */
async function intentAfterHash(ctx, target, actor, warn = () => {}) {
  const name = actor?.name
  const args = actor?.arguments
  if (name === 'write' && typeof args?.content === 'string') return contentHash(args.content)
  if (name === 'apply_patch') return applyPatchAfterHash(ctx, target, actor, warn)
  if (name !== 'edit') return undefined
  if (typeof args?.old_string !== 'string' || typeof args?.new_string !== 'string') return undefined
  const fsService = resolveFs(ctx)
  if (fsService === undefined || typeof fsService.readText !== 'function') return undefined
  let before
  try {
    before = await fsService.readText(target, actor?.signal)
  } catch {
    return undefined
  }
  if (typeof before !== 'string') return undefined
  before = normalizeCrlf(before)
  const oldString = normalizeCrlf(args.old_string)
  if (oldString === '') return undefined
  let matches = 0
  for (let index = before.indexOf(oldString); index !== -1; index = before.indexOf(oldString, index + oldString.length)) matches += 1
  if (matches === 0) return undefined
  if (args.replace_all !== true && matches > 1) return undefined
  return contentHash(before.split(oldString).join(normalizeCrlf(args.new_string)))
}

/** `apply_patch` 解析/读盘问题的 warn 限频窗口：同一原因最多每 5 分钟一条。 */
const APPLY_PATCH_WARN_INTERVAL_MS = 5 * 60 * 1000

/** `apply_patch` 解析/读盘问题的 warn 限频表（键 = 原因/路径，值 = 上次 warn 时刻）。 */
const applyPatchWarnAt = new Map()

/**
 * `apply_patch` 内容校验的限频 warn。
 *
 * 为什么必须限频：一次 `apply_patch` 会按目标文件多次触发 intent（preflight + commit
 * 各一轮，多文件时每个 target 一次），解析失败若无条件 warn 会在一次调用里刷出十几条。
 * 同一键 5 分钟内只记一条；失败本身**不阻断**任何 patch（保守跳过）。
 *
 * @param warn - 插件实例的 warn。
 * @param key - 限频键（`parse` / `read:<path>` / `match:<path>`）。
 * @param text - 给日志的说明。
 */
function warnApplyPatchLimited(warn, key, text) {
  const now = Date.now()
  const last = applyPatchWarnAt.get(key)
  if (typeof last === 'number' && now - last < APPLY_PATCH_WARN_INTERVAL_MS) return
  if (applyPatchWarnAt.size > 256) applyPatchWarnAt.clear()
  applyPatchWarnAt.set(key, now)
  try {
    warn(`apply_patch stale check skipped (conservative): ${text}`)
  } catch {
    // 日志通道不可用不能反过来阻断写入。
  }
}

/** 懒加载 `@deepseek-ai/dsh-fs-patch`：解析失败只降级，绝不让插件启动即崩。 */
let fsPatchModulePromise
function loadFsPatchModule() {
  if (fsPatchModulePromise === undefined) {
    fsPatchModulePromise = import('@deepseek-ai/dsh-fs-patch').catch((error) => {
      fsPatchModulePromise = undefined
      throw error
    })
  }
  return fsPatchModulePromise
}

/** 路径比较口径：反斜杠统一、去尾斜杠、小写（与 `staleRecordPath` 的 normalized 同口径）。 */
function comparablePathOf(value) {
  if (typeof value !== 'string' || value === '') return ''
  return value.replace(/\\/g, '/').replace(/\/+$/u, '').toLowerCase()
}

/**
 * 判断 patch 里的一个路径是否就是当前 target。
 *
 * 依次比对：
 *   ① 绝对化后的路径 vs `target.targetKey`（realpath）与 `target.displayPath`；
 *   ② （拿不到 cwd 时）相对路径 vs 显示路径的后缀 —— 只是兜底，可能嘶配，故只在
 *      cwd 缺失时用；宁可漏判（跳过校验）也不误判到别的文件。
 *
 * @param rawPath - patch 里写的路径（通常相对会话 cwd）。
 * @param target - 宿主 target。
 * @param cwd - 会话 cwd。
 * @returns 是否匹配。
 */
function patchPathMatchesTarget(rawPath, target, cwd) {
  const raw = comparablePathOf(rawPath)
  if (raw === '') return false
  const aliases = new Set([
    comparablePathOf(target?.targetKey),
    comparablePathOf(target?.displayPath),
  ].filter((value) => value !== ''))
  if (cwd !== undefined && cwd !== null && cwd !== '') {
    try {
      const absolute = comparablePathOf(path.resolve(cwd, rawPath))
      if (aliases.has(absolute)) return true
    } catch {
      // resolve 失败：退回下面的原样比较。
    }
  }
  if (aliases.has(raw)) return true
  // cwd 缺失时才允许后缀兜底（相对路径只能这样对上绝对显示路径）。
  if (cwd === undefined || cwd === null || cwd === '') {
    for (const alias of aliases) {
      if (alias.endsWith('/' + raw)) return true
    }
  }
  return false
}

/**
 * 从整包 patch 里挑出属于当前 target 的 after 内容并算哈希。
 *
 * @param ctx - 插件上下文。
 * @param target - 宿主 target。
 * @param actor - ToolExecution（`arguments.input` 是整包 patch）。
 * @param warn - 限频 warn。
 * @returns 64 位 hex 或 undefined（解析失败 / 读盘失败 / 没有该文件的写操作）。
 */
async function applyPatchAfterHash(ctx, target, actor, warn) {
  const patch = actor?.arguments?.input
  if (typeof patch !== 'string' || patch === '') return undefined
  let parsed
  try {
    const module = await loadFsPatchModule()
    parsed = module.parsePatch(patch)
  } catch (error) {
    warnApplyPatchLimited(
      warn,
      'parse',
      'cannot load or parse dsh-fs-patch: ' + (error instanceof Error ? error.message : String(error)),
    )
    return undefined
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return undefined
  const cwd = (() => {
    try {
      return actor?.agent?.session?.header?.cwd
    } catch {
      return undefined
    }
  })()
  // 同一 target 可能被多次操作（典型：delete 后 add 同一路径）——只看**最后一次写内容**。
  let last
  for (const operation of parsed) {
    if (operation === null || typeof operation !== 'object') continue
    if (!patchPathMatchesTarget(operation.path, target, cwd)) continue
    last = operation
  }
  if (last === undefined) {
    warnApplyPatchLimited(warn, `match:${comparablePathOf(target?.displayPath)}`, 'no patch operation matched this target path')
    return undefined
  }
  // `delete` 只删内容；`update` + `moveTo` 是 move —— 两者都不写「本路径的新内容」。
  if (last.kind === 'delete') return undefined
  if (last.kind === 'update' && typeof last.moveTo === 'string' && last.moveTo !== '') return undefined
  if (last.kind === 'add') {
    if (typeof last.content !== 'string') return undefined
    return contentHash(last.content)
  }
  if (last.kind !== 'update' || !Array.isArray(last.hunks)) return undefined
  const fsService = resolveFs(ctx)
  if (fsService === undefined || typeof fsService.readText !== 'function') {
    warnApplyPatchLimited(warn, `read:${comparablePathOf(target?.displayPath)}`, 'fs.readText is unavailable')
    return undefined
  }
  let before
  try {
    before = await fsService.readText(target, actor?.signal)
  } catch (error) {
    warnApplyPatchLimited(
      warn,
      `read:${comparablePathOf(target?.displayPath)}`,
      'cannot read the current file: ' + (error instanceof Error ? error.message : String(error)),
    )
    return undefined
  }
  if (typeof before !== 'string') return undefined
  try {
    const module = await loadFsPatchModule()
    const applied = module.applyHunks(normalizeCrlf(before), last.hunks)
    if (applied === null || typeof applied !== 'object' || applied.ok !== true || typeof applied.after !== 'string') {
      warnApplyPatchLimited(warn, `apply:${comparablePathOf(target?.displayPath)}`, 'applyHunks did not produce an after text')
      return undefined
    }
    return contentHash(applied.after)
  } catch (error) {
    warnApplyPatchLimited(
      warn,
      `apply:${comparablePathOf(target?.displayPath)}`,
      'applyHunks threw: ' + (error instanceof Error ? error.message : String(error)),
    )
    return undefined
  }
}

/**
 * 3.0 适配：取写前版本，供 intent 返回 version guard。
 *
 * @param ctx - 插件上下文。
 * @param target - 宿主 target。
 * @param actor - ToolExecution（取 signal）。
 * @returns `String(version)`，目标不存在 / 非文件 / 失败时 undefined。
 */
async function intentVersionOf(ctx, target, actor) {
  const fsService = resolveFs(ctx)
  if (fsService === undefined || typeof fsService.stat !== 'function') return undefined
  let info
  try {
    info = await fsService.stat(target, actor?.signal)
  } catch {
    return undefined
  }
  if (info === undefined || info === null || info.type !== 'file') return undefined
  return String(info.version)
}

/**
 * 读一个 owner 的回合状态（3.0 适配：回合结束就释放 claim）。
 *
 * 不订阅 `agent/status`/`session/event`：它们是 scope-carrier 分发，preset 作用域的
 * 监听收不到别的会话事件（实测）。改为在写前判活时现读 `agent.status`：
 * `idle` = 该 agent 当前没有驱动在跑 ⇒ 上一轮已结束 ⇒ 可以释放它持有的 claim。
 *
 * ⚠️ 2026-12-13 修：原来只认字面量 `'idle'`，`finished` / `ended` / `disposed` 全被当成
 * `'running'`。后三种是**比 idle 更确定**的结束态（会话已收工甚至已销毁），把它们当
 * running 只会让 claim 挂在死人身上、白等 TTL 兜底。现在四种一律 `'ended'`。
 *
 * @returns `'ended'`（idle / finished / ended / disposed）、`'running'`、`'dead'`、
 *   `'unknown'`（取不到服务时不释放）。
 */
function agentTurnStateOf(ctx, ownerSessionId) {
  let agents
  try {
    agents = ctx.get?.('agents')
  } catch {
    return 'unknown'
  }
  if (agents === undefined || agents === null || typeof agents.get !== 'function') return 'unknown'
  let live
  try {
    live = agents.get(ownerSessionId)
  } catch {
    return 'unknown'
  }
  if (live === undefined || live === null) return 'dead'
  let status
  try {
    status = live.status
  } catch {
    return 'unknown'
  }
  if (typeof status === 'string' && SHELL_TURN_ENDED_STATES.has(status)) return 'ended'
  return 'running'
}
function decide(ctx, stateBag, ttlMs, target, actor, now) {
  const targetKey = target?.targetKey
  if (typeof targetKey !== 'string' || targetKey === '') return // 放行：没有权威 key 就无法归属

  // ── R3-prune：先把已死的持有者清掉 ──
  // ⚠️ 3.0 适配（2026-12-13）：**时间不再用于释放**。持有者仍活着就继续持有，
  // 超过 ttlMs 只刷新 `at`（把 TTL 降级为“判活周期”）；只有 livenessOf 明确
  // 判定 `dead` 才释放。理由：旧行为下活着的写者只要跨过一个 TTL 就会被别人
  // 抢走同一文件，正是本守卫要防的并发覆盖。
  for (const [key, claim] of [...stateBag.claims]) {
    if (livenessOf(ctx, claim.ownerSessionId) === 'dead') {
      release(stateBag, key)
      continue
    }
    // 回合结束即释放：owner 已 idle / finished / ended / disposed ⇒ 不再独占。
    if (agentTurnStateOf(ctx, claim.ownerSessionId) === 'ended') {
      release(stateBag, key)
      continue
    }
    if (now - claim.at >= ttlMs) claim.at = now
  }

  const selfId = sessionIdOf(actor)
  const existing = stateBag.claims.get(targetKey)

  if (existing !== undefined) {
    if (selfId !== undefined && existing.ownerSessionId === selfId) {
      // R4：自己续写自己的文件 —— 刷新时间后放行。
      existing.at = now
      return
    }
    // R2：别人持有且仍存活 —— 拒绝。文案四要素齐全。
    throw new FsError(refusalMessage(target, existing, now), FS_CLAIMED_BY_PEER)
  }

  // R1 / R5：无主 ⇒ 登记（R5 选 A：不因为「看起来是单人」就不登记、不因为单人而放宽）。
  if (selfId === undefined) return // 没有身份 ⇒ 无主可登记，放行（也永不拒绝）

  // 记下兄弟判定结果，只用于日志诊断（R5-A 下它**不改变**判定结果）。
  const peer = hasRunningPeer(ctx, selfId)
  stateBag.claims.set(targetKey, {
    ownerSessionId: selfId,
    ownerLabel: labelOf(actor?.agent),
    displayPath: target?.displayPath,
    at: now,
    ttlMs,
    // 诊断字段（只读，不参与判定）：登记当刻是否观察到其他 running agent。
    registeredWithRunningPeer: peer,
  })
}

// ══════════════════════════════════════════════════════════════════════════════
// blackpig_scope：规范化 / 段比较 / 声明票 / 目录锁 / 可见性
// ══════════════════════════════════════════════════════════════════════════════
//
// 这一段的每一条判定都在**纯内存**上完成：不 spawn、不读盘、不做 realpath。
// 理由：闸门跑在 `tools/pre-execute` 里，任何一次同步 I/O 或子进程都会把「锁错目录」
// 升级成「每条命令都卡住」（设计文档 §1 记的两条否决理由）。

/** 声明票的自增序号（只用于票 id 的唯一性，不参与判定）。 */
let scopeSeq = 0

/** 「读不到会话 cwd」只 warn 一次（否则每条声明刷一行）。 */
let scopeCwdWarned = false

/**
 * 规范化一个目录键：小写 + `\` → `/` + 去空段 / `.` + 解 `..` + 去尾斜杠。
 *
 * 与包内现有的指纹分桶同一口径（`staleRecordPath` 用 `replace(/\\/g,'/').toLowerCase()`），
 * 另加一层**纯字符串**的段归一（2026-12-15 修 `..` / `.` 绕过）：`E:\proj\.` 与 `E:\proj`
 * 必须得到**同一个键**，`E:\proj\sub\..` 必须与 `E:\proj` 相等。否则同一真实目录能产生两个
 * 互不相等的锁键 —— 两个工人各占一个键、判据还看不出父子关系，就能同时写同一目录。
 *
 * **有意不做 realpath**：解 junction / symlink 是同步 syscall，且 Windows 上的行为没有
 * 专项实测（同设计文档 §4.1 的已知边界）。字面归一已满足「同一真实目录 ⇒ 同一键」的常见
 * 情形；junction / 8.3 短名 / 符号链接仍不在覆盖范围内（与本次修复前一致，不是回归）。
 *
 * `..` 越过根时**丢弃**（不报错，等价于「停在根」）：Windows 上 `E:\..` 就是 `E:\`。
 * 越界的键最后只剩盘符级（`e:`）或 UNC 共享级（`//server/share`），会被
 * {@link judgeScopeDirs} 的段数判据当 `scope-too-wide` 拒掉（不会变成可用的锁键）。
 *
 * @param raw - 任意输入。
 * @returns 规范化后的键；不是非空字符串 / 归一后什么都不剩时 `undefined`。
 */
function dirKeyOf(raw) {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (trimmed === '') return undefined
  const slashed = trimmed.replace(/\\/g, '/').toLowerCase()
  // UNC（`//server/share/...`）的根是前两段；盘符根与 POSIX 根的根是第一段。
  const unc = slashed.startsWith('//')
  const rooted = unc || slashed.startsWith('/')
  const floor = unc ? 2 : 1
  const segments = []
  for (const segment of slashed.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length > floor) segments.pop()
      continue
    }
    segments.push(segment)
  }
  if (segments.length === 0) return undefined
  const body = segments.join('/')
  if (unc) return `//${body}`
  return rooted ? `/${body}` : body
}

/** 路径段数组：`e:/a/b` → `['e:','a','b']`；`e:` → `['e:']`。 */
function segmentsOf(key) {
  return String(key).split('/').filter((segment) => segment !== '')
}

/**
 * 目录声明是否宽到不该允许：盘符根 / POSIX 根（< 2 段），以及 **UNC 共享根**。
 *
 * UNC 的 `\\server\share` 经 dirKeyOf 归成 `//server/share` 恰好是 2 段，旧的
 * `< 2` 段判据放它过去 —— 但共享根是整台共享的锁，和盘符根同级，必须同样
 * `scope-too-wide`。合法的 `\\server\share\sub` 有 3 段、仍允许。
 */
function isScopeDirTooWide(key) {
  const parts = segmentsOf(key)
  if (parts.length < 2) return true
  return String(key).startsWith('//') && parts.length === 2
}

/**
 * 两个目录的关系（**按路径段比较，不是裸 `startsWith`**）。
 *
 * `E:/ab` 与 `E:/a` 必须判成 `sibling`（裸 `startsWith` 会误判成父子），这是整个函数
 * 存在的理由：误判成 ancestor 会让两个毫不相干的目录互相阻塞。
 *
 * 入参先各自走一遍 {@link dirKeyOf}：调用方忘了小写 / 归一也不会判错（大小写不敏感
 * 在 Windows 上是硬事实）。`descendant` 表示 a 是 b 的后代（a 更窄）。
 *
 * @returns `'same' | 'ancestor' | 'descendant' | 'sibling'`。
 */
export function relateDir(a, b) {
  const aKey = dirKeyOf(a)
  const bKey = dirKeyOf(b)
  if (aKey === undefined || bKey === undefined) return 'sibling'
  const A = segmentsOf(aKey)
  const B = segmentsOf(bKey)
  const n = Math.min(A.length, B.length)
  for (let i = 0; i < n; i += 1) if (A[i] !== B[i]) return 'sibling'
  if (A.length === B.length) return 'same'
  return A.length < B.length ? 'ancestor' : 'descendant'
}

/** 是否「看起来绝对」：`X:\` / `X:/` / `\\server\share` / `/x`。 */
function isAbsDirPath(raw) {
  if (typeof raw !== 'string') return false
  const text = raw.trim()
  // 2026-12-15：单个 `/` 开头也算绝对路径（文案一直这么写；否则 `/srv/proj` 会被判 scope-invalid，
  // 自动声明从 POSIX 路径推出来的父目录也会走不进来）。
  return /^[a-zA-Z]:[\\/]/.test(text) || text.startsWith('\\\\') || text.startsWith('/')
}

/**
 * 目录锁的键：`(树根, 规范化目录, 本次使用的 ticketId)` 三段式。
 *
 * 声明票可在本回合内多次使用（甚至被同一会话的并发调用同时使用），所以同一目录
 * 可能同时有多条 claim；按每次使用的 ticketId 分键，post-execute 只释放本次调用的
 * 那一条，不会把另一条还在运行的 claim 一起删掉。
 */
function scopeClaimKey(rootId, dirKey, ticketId) {
  return `${rootId}\u0000${dirKey}\u0000${String(ticketId ?? '')}`
}

/** 读一个 agent 的 sessionId（`{ agent }` 形状即可）。 */
function agentSessionIdOf(agent) {
  return sessionIdOf({ agent })
}

/** 按 id 找回活着的 agent（取不到就返回 undefined，绝不抛）。 */
function agentByIdOf(ctx, id) {
  try {
    const agents = ctx?.get?.('agents')
    if (agents === undefined || agents === null || typeof agents.get !== 'function') return undefined
    return agents.get(id)
  } catch {
    return undefined
  }
}

/** 一次工具调用的稳定键（`exec.callId`；取不到返回 undefined）。 */
function callKeyOf(exec) {
  try {
    const id = exec?.callId
    if (typeof id === 'string' && id !== '') return id
  } catch {
    // 同 sessionIdOf：throwing getter 一律当没有。
  }
  return undefined
}

/** 读一个 agent **当前实际所属**的 preset id（活绑定优先；读不到返回 undefined）。 */
function composedPresetOf(ctx, agent) {
  const agentCtx = agent?.ctx
  if (agentCtx === undefined || agentCtx === null) return undefined
  for (const carrier of [agentCtx, ctx]) {
    try {
      const registry = carrier?.get?.('agentPresets')
      if (registry === undefined || registry === null) continue
      if (typeof registry.composedPreset === 'function') {
        const id = registry.composedPreset(agentCtx)
        if (typeof id === 'string' && id !== '') return id
        continue
      }
      if (typeof registry.presetForSession === 'function') {
        const id = registry.presetForSession(agent?.session)
        if (typeof id === 'string' && id !== '') return id
      }
    } catch {
      // 换下一个来源（与 guard-v10 的 composedPresetId 同一取向）。
    }
  }
  return undefined
}

/**
 * 一个 agent 的工具面里有没有某个工具。
 *
 * 三态语义：`true`（确证有）/ `false`（读到了面、里面确实没有）/ `undefined`（读不到面）。
 * 「面读到了但是**空的**」也算 `undefined`：组装还没跑完时可见面会是空 Map，那是「还不知道」，
 * 不是「确认没有」—— 把空面当 `false` 会让调用方在错误的时机下结论。
 *
 * ⚠️ 宿主 0.3.0-rc.5 的 `tools` 服务**没有** `schemas()` / `definitions()`（rc.2 起删除；
 * rc.5 实测 `dsh-tools/src/index.ts` 只剩 `register` / `get` / `getAll` 等公开方法）。
 * 只认旧 API 时这里恒 `undefined`，而 `scopeToolReachable()` 旧代码把 `undefined`
 * 当「加闸」—— 注释写着「读不到 ⇒ 放行」，代码实际 fail-closed，声明闸会静默焊死。
 * 所以 `schemas()` 那一支已整段删除（在 rc.5 是永不进的分支，只会误导后来人以为还有旧路）。
 *
 * 取数口径（2026-12-23，去 TS 私有名）：只读公开的 `tools.getAll(scope)`（rc.5 里它返回
 * 该 scope **过完 restriction** 的可见条目，`ToolDefinition[]`，每条带 `.name`；
 * `dsh-tools/src/index.ts:387-389`）。`tools.visible()` / `tools.names()` 是 TS 私有方法
 * （rc.5 源码里仍是 `private`，不对外承诺），已不再调用。
 * `getAll()` 会抛 `ToolRegistryUnavailableError`（`selectBaseRoot()` 找不到根时）—— **必须
 * 当「读不到」**（本函数返回 `undefined`），绝不能吞成空集再被当成「确认没有」。
 *
 * @returns `true` / `false` / `undefined`（读不到工具面）。
 */
function toolSurfaceHas(agent, toolName) {
  try {
    const tools = agent?.ctx?.tools
    if (tools === undefined || tools === null || typeof tools !== 'object') return undefined
    // 唯一公开取数路：`getAll(scope)`。抛错 / 形状不对 ⇒ 读不到（undefined），不当空集。
    let names
    try {
      names = allNamesOf(tools, agent)
    } catch {
      names = undefined
    }
    if (names === undefined || names === null) return undefined
    if (names.size === 0) return undefined // 空面 = 还没组装完，不是「确认没有」。
    return names.has(toolName)
  } catch {
    // 读不到就返回 undefined，由调用方按「判不出来」处理。
  }
  return undefined
}

/**
 * 读 `tools.getAll(scope)` 的工具名集合（rc.5 公开 API；原生根下是每个可见工具）。
 *
 * @returns `Set<string>`；该宿主没有这条 API 或形状不对时 `undefined`。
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
  return names
}

/** 读工具面的有界尝试次数（1 次初读 + 2 次重试）；仍读不到 ⇒ fail-closed。 */
const SCOPE_SURFACE_READ_ATTEMPTS = 3

/** tree 判定缓存上限与「非 header 来源」的短 TTL（composedPreset / 工具面都会变）。 */
const TREE_VERDICT_CACHE_MAX = 1024
const TREE_VERDICT_SOFT_TTL_MS = 15000

/**
 * 进程内缓存：`sessionId → { verdict: 'yes' | 'no', source, at }`。
 * header 来源（含根身份）整会话可缓存；composedPreset / 工具面来源只缓存短 TTL。
 * `'unknown'` 永不进缓存。
 */
const treeVerdictCache = new Map()

/** 「这个 agent 的工具面里确实有 `blackpig_scope`」缓存（只缓存**肯定**的结果）。 */
const scopeToolVisible = new WeakSet()

/** 「这个 agent 的工具面缺 `blackpig_scope` / 读不到」已经 warn 过的集合（每个 agent 只 warn 一次）。 */
const scopeToolMissingWarned = new WeakSet()

/**
 * 工具面告警：同一个 agent 只响一次（缺工具与读不到共用这张表，避免两条消息交替刷屏）。
 *
 * @param agent - 目标 agent（WeakSet 的键）。
 * @param warn - 日志通道。
 * @param message - 要打出去的完整消息。
 */
function warnToolSurfaceOnce(agent, warn, message) {
  if (scopeToolMissingWarned.has(agent)) return
  scopeToolMissingWarned.add(agent)
  try {
    warn(message)
  } catch {
    // 日志不可用不影响放行。
  }
}

/**
 * 自保：一个 agent 的工具面里是否**真的看得到** `blackpig_scope`。
 *
 * 为什么要这一层：闸门的语义是「没有票就拒」，而票只能由 `blackpig_scope` 发。如果某个
 * 工人的工具面里根本没有这把工具（注册落错作用域 / 被别的插件摘掉 / 组装时序），加闸
 * 就等于判它的所有写类调用死刑 —— 那比「少一道闸」严重得多。所以：
 *   · 看得到（`true`）⇒ 缓存并加闸；
 *   · 确认看不到（`false`）⇒ 放行 + 每个 agent 只 warn 一次；
 *   · 读不到工具面（`undefined` / getAll 抛错）⇒ 有界重试后仍读不到就**放行**（跳过闸门），
 *     并通过 `onUnreadable` 通知协调者提醒用户（不改变放行结果）；同一会话限流去重。
 *
 * 读不到 ≠ 没有闸，但也不把可能没有这把工具的 agent 的所有写入拒掉：判不出来时仍站在
 * 放行这一侧，同时让大脑知道闸这一跳被跳过了。只有「本模块自己把工具摘掉、树判定又变回
 * 黑猪」时才保持加闸（见 `selfHidden`），避免把自摘工具当成真缺工具而 fail-open。
 *
 * @returns 是否可以对这个 agent 加闸。
 */
function scopeToolReachable(agent, warn = () => {}, options = {}) {
  try {
    if (agent === null || typeof agent !== 'object') return true
    if (scopeToolVisible.has(agent)) return true
    // 读不到工具面（getAll 抛错 / 空面 / 宿主没有公开读法）⇒ 有界重试；仍读不到就放行，
    // 并通知协调者。只有**确证**面上没有这把工具（has === false）才静默放行。
    let has
    for (let attempt = 0; attempt < SCOPE_SURFACE_READ_ATTEMPTS; attempt += 1) {
      has = toolSurfaceHas(agent, SCOPE_TOOL_NAME)
      if (has !== undefined) break
    }
    if (has === true) {
      scopeToolVisible.add(agent)
      return true
    }
    if (has === false) {
      if (options?.selfHidden === true) {
        // 这把工具是本模块按「非黑猪树」判定摘掉的；树判定随后变回黑猪时不能把
        // 「被我们摘掉」当成「本来就没有」——那会落到 fail-open。保持加闸并保留 warn。
        warnToolSurfaceOnce(
          agent,
          warn,
          `"${SCOPE_TOOL_NAME}" is missing from this session's tool surface because the guard withheld it ` +
            'under a tree verdict that has since changed; the declaration gate stays APPLIED (fail-closed).',
        )
        return true
      }
      warnToolSurfaceOnce(
        agent,
        warn,
        `"${SCOPE_TOOL_NAME}" is not on this session's tool surface, so the declaration gate is skipped for it ` +
          '(requiring a declaration nobody can make would block every write). Check why the tool is withheld.',
      )
      return false
    }
    // has === undefined：重试后仍读不到 ⇒ **放行**（不改变放行结果），warn + 通知协调者。
    warnToolSurfaceOnce(
      agent,
      warn,
      `could not read this session's tool surface after ${SCOPE_SURFACE_READ_ATTEMPTS} bounded attempts ` +
        `(the host's public getAll read did not answer with a usable name list), so the declaration gate is ` +
        'SKIPPED for this call (the call is allowed) and the coordinator is notified.',
    )
    try {
      options?.onUnreadable?.()
    } catch {
      // 通知失败不影响放行结果。
    }
    return false
  } catch {
    // 连判据都抛 ⇒ 同样按「读不到工具面」处理：放行 + 通知（不改变放行结果）。
    try {
      options?.onUnreadable?.()
    } catch {
      // 通知失败不影响放行结果。
    }
    return false
  }
}

/** 清掉 tree 判定缓存（agent 消失 / HMR 卸载时调）。 */
function clearTreeVerdictCache() {
  treeVerdictCache.clear()
}

/** 按会话精确删一条 tree 判定缓存（agent/disposed 只该清这个会话自己的）。 */
function clearTreeVerdictForSession(sessionId) {
  if (typeof sessionId === 'string' && sessionId !== '') treeVerdictCache.delete(sessionId)
}

/**
 * 判一个 agent 属于哪种会话树：黑猪（`'yes'`）/ 别的（`'no'`）/ 判不出来（`'unknown'`）。
 *
 * 判据（爬树 + 查根，三步都读不到才 `'unknown'`）：
 *   ① 根会话的 `session.header.agentPreset`；
 *   ② 根会话的 `agentPresets` 活绑定（`composedPreset` / `presetForSession`）；
 *   ③ 根会话的**工具面**是否含 `blackpig_progress_update`。
 *
 * 根会话（协调者）本身返回 `'no'`：它不拿这把工具，也不被这道闸拦。
 * `'unknown'` **不进缓存**：此刻读不到不代表以后读不到（根会话刚开始组装时工具面还是空的）。
 *
 * @param ctx - 插件上下文（取 `agents` / `agentPresets`）。
 * @param agent - 要判的 agent（`tools/pre-execute` 的 `exec.agent`）。
 * @returns `'yes' | 'no' | 'unknown'`。
 */
function treeVerdictOf(ctx, agent) {
  const self = agentSessionIdOf(agent)
  if (self === undefined) return 'unknown'
  const now = Date.now()
  const cached = treeVerdictCache.get(self)
  if (cached !== undefined) {
    // header / 根身份是会话级稳定判据：整会话可缓存。composedPreset 活绑定与工具面
    // 来源会随地变化：只缓存短 TTL（5–30s），到期重判，避免旧 'yes'/'no' 长期钉住。
    const stable = cached.source === 'header' || cached.source === 'root'
    if (stable || now - cached.at <= TREE_VERDICT_SOFT_TTL_MS) return cached.verdict
    treeVerdictCache.delete(self)
  }
  const computed = computeTreeVerdict(ctx, agent, self)
  if (computed.verdict !== 'unknown') {
    if (!treeVerdictCache.has(self) && treeVerdictCache.size >= TREE_VERDICT_CACHE_MAX) {
      const oldest = treeVerdictCache.keys().next().value
      if (oldest !== undefined) treeVerdictCache.delete(oldest)
    }
    treeVerdictCache.set(self, { verdict: computed.verdict, source: computed.source, at: now })
  }
  return computed.verdict
}

/** {@link treeVerdictOf} 的实现（不读缓存、不写缓存）。 */
function computeTreeVerdict(ctx, agent, self) {
  const rootId = shellRootOf({ agent })
  if (rootId === undefined) return { verdict: 'unknown', source: 'none' }
  if (rootId === self) return { verdict: 'no', source: 'root' }
  const root = agentByIdOf(ctx, rootId)
  if (root === undefined || root === null) return { verdict: 'unknown', source: 'none' }
  // ① 创建时冻在 header 上的 preset（最便宜、最不容易读不到）。
  let fromHeader
  try {
    fromHeader = root?.session?.header?.agentPreset
  } catch {
    fromHeader = undefined
  }
  if (typeof fromHeader === 'string' && fromHeader !== '') {
    return { verdict: fromHeader === BLACKPIG_PRESET_ID ? 'yes' : 'no', source: 'header' }
  }
  // ② agentPresets 活绑定。
  const composed = composedPresetOf(ctx, root)
  if (typeof composed === 'string' && composed !== '') {
    return { verdict: composed === BLACKPIG_PRESET_ID ? 'yes' : 'no', source: 'composed' }
  }
  // ③ 工具面标记（前两条都读不到时才用，且只信「有」）。{@link toolSurfaceHas} 是三态的：
  //    严格 `=== true` 才落到 'yes'；`false` 与 `undefined`（rc.2 上读不到面）都不改变答案，
  //    照旧返回 'unknown' —— 不让「读不到」被当成「是黑猪树」。
  if (toolSurfaceHas(root, BLACKPIG_MARK_TOOL) === true) return { verdict: 'yes', source: 'surface' }
  return { verdict: 'unknown', source: 'none' }
}

/** 布尔包装：只有**确证**是黑猪树才返回 true（`'unknown'` 与 `'no'` 都是 false）。 */
function isBlackpigTree(ctx, actor) {
  return treeVerdictOf(ctx, actor?.agent) === 'yes'
}

/** 同步读会话 cwd（`session.header.cwd`），返回规范化目录键。 */
function sessionCwdKey(actor) {
  try {
    const cwd = actor?.agent?.session?.header?.cwd
    if (typeof cwd === 'string' && cwd !== '') return dirKeyOf(cwd)
  } catch {
    // 读不到就是没有：调用方据此跳过 too-wide 那一轴。
  }
  return undefined
}

// ── 拒绝 / 回执文案（一律英文：这些是给模型看的操作指令）────────────────────

/** `scope-required` 的文案。 */
function scopeRequiredMessage(tool) {
  return `cannot run "${String(tool)}": no ${SCOPE_TOOL_NAME} declaration. Declare first: ` +
    `read -> ${SCOPE_TOOL_NAME}({readOnly: true}); write -> ${SCOPE_TOOL_NAME}({paths: ["C:/work/out.txt"]}) ` +
    `or ${SCOPE_TOOL_NAME}({dirs: ["C:/work"]}) (absolute local paths; uses: N caps calls; this turn only). ` +
    'Do not retry this call unchanged - declare first.'
}

/** `scope-ambiguous` 的文案：多张票 + 目标不可判定时拒绝，给可操作的收窄提示。 */
function scopeAmbiguousMessage(tool, targets) {
  const listed = Array.isArray(targets) && targets.length > 0
    ? targets.map((d) => `${String(d.ticketId)} => ${d.readOnly === true ? 'readOnly' : ([...(d.dirKeys ?? []), ...(d.pathKeys ?? [])].join(',') || '(auto)')}`).join(' | ')
    : '(no explicit targets)'
  return `cannot run "${String(tool)}": multiple scope declarations and no derivable path to match (declared: ${listed}). ` +
    `Next: (1) use a tool with an explicit path (write/edit/apply_patch); ` +
    `(2) drop unneeded declarations with blackpig_scope({drop: "<scopeId>"}) and retry; ` +
    `(3) declare readOnly: true only if this call modifies nothing. The guard will not silently lock the oldest ticket's target.`
}

/** `scope-conflict` 的文案（四要素：目标、持有者、已持有秒数、可执行的下一步）。 */
function scopeConflictMessage(tool, target, held, now) {
  const seconds = Math.max(0, Math.round((now - (Number.isFinite(held?.at) ? held.at : now)) / 1000))
  const owner = held?.ownerSessionId ?? '<unknown>'
  const who = typeof held?.ownerLabel === 'string' && held.ownerLabel !== ''
    ? `"${held.ownerLabel}" (childSessionId=${owner})`
    : `childSessionId=${owner}`
  const targetKind = target?.kind === 'file' ? 'file' : 'directory'
  const heldKind = held?.kind === 'file' ? 'file' : 'directory'
  return `cannot run "${String(tool)}": ${targetKind} "${target?.key}" overlaps ${heldKind} lock "${held?.dirKey}" held by another worker ` +
    `(${who}, holding for ${seconds}s). Next: (1) wait then retry; (2) send it to that worker with blackpig_send_to_subagent ` +
    `(agent_id=${owner}); (3) declare non-overlapping paths or dirs.`
}

/** `scope-too-wide` 的文案。 */
function scopeTooWideMessage(dir) {
  return `"${String(dir)}" is a parent of the session cwd, or a drive/UNC root — declaring it locks every worker in this tree, so it is refused as scope-too-wide. ` +
    'Declare the session cwd or the narrowest subdirectory that will change (a package, an output folder), never the parent that holds it.'
}

/** `scope-invalid` 的文案。 */
function scopeInvalidMessage(raw) {
  return `"${String(raw)}" is not an absolute path (e.g. E:\\work\\proj, E:\\work\\proj\\a.txt, /srv/proj); declare absolute paths only.`
}

/** `scope-too-many` 的文案。 */
function scopeTooManyMessage(count) {
  return `this declaration lists ${String(count)} lock targets (paths + dirs); the cap is ${SCOPE_DIRS_MAX}. ` +
    'Declare their directory instead — one directory target covers them all; never widen above the session cwd (its parent is refused as scope-too-wide).'
}

/** 把声明票兜底 TTL 写成回执里的一小段。 */
function describeScopeDeclTtl(ttlMs) {
  const ms = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : SCOPE_DECL_TTL_MS
  if (ms === SCOPE_DECL_TTL_MS) return '1 hour'
  if (ms >= 60000) return `${Math.round(ms / 60000)} min`
  if (ms >= 1000) return `${Math.round(ms / 1000)} s`
  return `${Math.round(ms)} ms`
}

/** 声明成功后的回执正文（模型看到的那一行）。 */
function scopeReceipt(decl) {
  const id = `[SCOPE ${decl.ticketId}]`
  const targets = Array.isArray(decl.targets)
    ? decl.targets
    : decl.dirKeys.map((key) => ({ key, kind: 'dir' }))
  const scope = decl.readOnly === true
    ? 'readOnly'
    : `${targets.length} target(s) (${targets.map((target) => `${target.kind} ${target.key}`).join(', ')})`
  const claim = decl.readOnly === true ? '' : ' will be claimed'
  const note = typeof decl.note === 'string' && decl.note !== '' ? ` note: "${decl.note}"` : ''
  const ttl = describeScopeDeclTtl(decl.ttlMs)
  if (decl.uses === null || decl.uses === undefined) {
    return `scope-declared: ${scope}${claim} for the rest of this turn; unlimited calls, ` +
      `voided when the turn ends or the fallback TTL expires (${ttl}).${note} ${id}`
  }
  return `scope-declared: ${scope}${claim} for the rest of this turn, up to ${decl.uses} call(s); ` +
    `voided when the turn ends, the uses run out, or the fallback TTL expires (${ttl}).${note} ${id}`
}

/**
 * 校验一次声明：`dirs`（旧字段，全部按目录）与 `paths`（文件或目录，类型以 fs.stat 为准）。
 *
 * 判定顺序（第一条命中即抛，码与文案一一对应）：
 *   0. 条数合计不在 1..{@link SCOPE_DIRS_MAX} ⇒ `scope-too-many`
 *   1. 非绝对路径 ⇒ `scope-invalid`；`paths` 里 stat 不到 / 既非文件也非目录同样 ⇒ `scope-invalid`
 *   2. 目录目标只到盘符级 / UNC 根（段数 < 2，如 `E:\`）⇒ `scope-too-wide`
 *   3. 目录目标是会话 cwd 的**严格祖先** ⇒ `scope-too-wide`（整盘根已被第 2 条先拦）
 *      cwd 本身（`same`）合法：工人 cwd 是 `E:\proj`、要写 `E:\proj\package.json` 时，
 *      唯一合法的窄声明就是 cwd 本身；cwd 的子目录（`descendant`）同样合法。
 *      ⚠️ `scope-too-wide` 只对目录目标适用：文件不是任何目录的祖先，文件目标不做宽度检查。
 *   4. 其余 ⇒ 通过；归一后去重（同一目标写两遍不算错，静默归一）。
 *
 * 读不到 cwd（header 无 `cwd`）时**跳过第 3 条**而不是拒绝整张票：拒绝等于把黑猪树里
 * 所有写类调用焊死（没有票就一律 `scope-required`），方向错得比「少一道宽度检查」更严重。
 *
 * @param dirs - 原始 `args.dirs`（按目录）。
 * @param cwdKey - 会话 cwd 的规范化键（可能 undefined）。
 * @param warn - 日志通道。
 * @param paths - 原始 `args.paths`（绝对的现有文件或目录；类型以 fs.stat 为准）。
 * @returns `{ dirKeys, pathKeys, targets }`，各自规范化、去重；targets 带 kind（'dir' | 'file'）。
 */
function judgeScopeDirs(dirs, cwdKey, warn = () => {}, paths = []) {
  const dirList = Array.isArray(dirs) ? dirs : []
  const pathList = Array.isArray(paths) ? paths : []
  const total = dirList.length + pathList.length
  if (total > SCOPE_DIRS_MAX) throw new FsError(scopeTooManyMessage(total), SCOPE_TOO_MANY)
  const targets = []
  const seen = new Map()
  const addTarget = (raw, kind) => {
    if (!isAbsDirPath(raw)) throw new FsError(scopeInvalidMessage(raw), SCOPE_INVALID)
    const key = dirKeyOf(raw)
    if (key === undefined) throw new FsError(scopeInvalidMessage(raw), SCOPE_INVALID)
    const previous = seen.get(key)
    if (previous !== undefined) {
      if (previous !== kind) {
        throw new FsError(
          `"${String(raw)}" was declared both as a directory and as a file; a path can only be one kind of lock target. Keep one declaration.`,
          SCOPE_INVALID,
        )
      }
      return
    }
    seen.set(key, kind)
    targets.push({ key, kind })
  }
  for (const raw of dirList) {
    addTarget(raw, 'dir')
    if (isScopeDirTooWide(dirKeyOf(raw))) throw new FsError(scopeTooWideMessage(raw), SCOPE_TOO_WIDE)
  }
  for (const raw of pathList) {
    if (!isAbsDirPath(raw)) throw new FsError(scopeInvalidMessage(raw), SCOPE_INVALID)
    const key = dirKeyOf(raw)
    if (key === undefined) throw new FsError(scopeInvalidMessage(raw), SCOPE_INVALID)
    let info
    try {
      info = fs.statSync(raw.trim())
    } catch (error) {
      const detail = error !== null && typeof error === 'object' && typeof error.code === 'string' && error.code !== ''
        ? error.code
        : (error instanceof Error ? error.message : String(error))
      throw new FsError(
        `"${String(raw)}" could not be classified with fs.stat (${detail}), so it is refused as scope-invalid. ` +
          'paths entries must name an existing file or directory; declare absolute existing paths only.',
        SCOPE_INVALID,
      )
    }
    if (info.isDirectory()) {
      addTarget(raw, 'dir')
      if (isScopeDirTooWide(key)) throw new FsError(scopeTooWideMessage(raw), SCOPE_TOO_WIDE)
    } else if (info.isFile()) {
      addTarget(raw, 'file')
    } else {
      throw new FsError(
        `"${String(raw)}" is neither a regular file nor a directory according to fs.stat, so it is refused as scope-invalid.`,
        SCOPE_INVALID,
      )
    }
  }
  if (cwdKey === undefined) {
    if (!scopeCwdWarned) {
      scopeCwdWarned = true
      try {
        warn(
          'could not read the session working directory, so the "too wide" check is skipped for declarations ' +
            'in this session; the declared targets are still locked against other workers.',
        )
      } catch {
        // 日志不可用不影响判定。
      }
    }
  } else {
    for (const target of targets) {
      const key = target.key
      // 2026-12-14 批次 2.5：只拒「目录声明是 cwd 的严格祖先」（E:\ 及其上级）。
      // 2026-12-15：文件目标不参与 —— 文件不是任何目录的祖先，不会把 cwd 祖先化。
      if (target.kind === 'dir' && relateDir(key, cwdKey) === 'ancestor') {
        throw new FsError(scopeTooWideMessage(key), SCOPE_TOO_WIDE)
      }
    }
  }
  return {
    dirKeys: targets.filter((target) => target.kind === 'dir').map((target) => target.key),
    pathKeys: targets.filter((target) => target.kind === 'file').map((target) => target.key),
    targets,
  }
}

// ── 自动声明（2026-12-15）：退回显式工具名单 AUTO_SCOPE_TOOLS ─────────────────────
// 2026-12-15 先试过通用规则「任意参数值是绝对路径 ⇒ 自动锁父目录」；离线误判/漏判测试表明它不够稳：
//   · 误判：pwsh 的命令文本若是裸绝对路径（如 C:\Windows\System32\where.exe）会被当成路径自动锁；
//     write 的 content 里若恰好是一条绝对路径也会被扫描进去（还可能触发 scope-too-wide）。
//   · 漏判：write/edit 的 file_path 是相对路径、或含空格时，严格规则都推不出来（两者都是常见调用）。
// 所以按用户裁定退回显式名单。**新增写类工具时，必须把工具名和它的路径参数字段加进 AUTO_SCOPE_TOOLS**；
// 已知字段名来自宿主 schema：dsh-tool-fs 的 write / edit 都叫 `file_path`。
// `apply_patch` 没有独立路径参数：它只有一个多行 patch 文本字段 `input`。条目
// `{ field: 'input', patch: true }` 表示「这个字段是 patch 文本，要按宿主 @deepseek-ai/dsh-fs-patch
// 的语法按行解析路径」；普通字符串条目仍是普通路径字段。
const AUTO_SCOPE_TOOLS = Object.freeze({
  write: ['file_path'],
  edit: ['file_path'],
  apply_patch: [{ field: 'input', patch: true }],
})

/** 从一条路径字段值解析出「目标文件的归一化键」；相对路径按会话 cwd 解析。 */
function autoScopeTargetKey(raw, cwdKey) {
  if (typeof raw !== 'string') return undefined
  if (raw.trim() === '' || raw.length > 4096) return undefined
  if (/[\u0000-\u001f\u007f"<>|?*]/u.test(raw)) return undefined
  const isAbs = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/u.test(raw)
  if (!isAbs) {
    if (cwdKey === undefined) return undefined
    if (/^[A-Za-z]:/u.test(raw)) return undefined
    return dirKeyOf(cwdKey + '/' + raw)
  }
  return dirKeyOf(raw)
}

/**
 * 从 `apply_patch` 的 `input`（整段 patch 文本）里按行抽出全部目标文件路径（保持原拼写）。
 *
 * 语法以宿主 `@deepseek-ai/dsh-fs-patch` 的 parse.ts 为准（2026-12-15 只读 app.asar 核对）：
 *   BEGIN `*** Begin Patch` / END `*** End Patch` / EOF `*** End of File`
 *   ADD `*** Add File: ` / UPDATE `*** Update File: ` / DELETE `*** Delete File: ` / MOVE `*** Move to: `
 * 整段先 trim（只按 Unicode White_Space，不吃 BOM）；可带 `<<EOF` / `<<'EOF'` / `<<"EOF"` 包壳。
 * 文件头在非 update 体里按 trim 后前缀识别；update 体内只 trimEnd（行首有缩进就不算文件头）。
 * `*** Move to: ` 只在 Update File 之后、第一个 hunk 之前被宿主认作移动目标，这里同位置收路径。
 * 其它任何一行不符合这套语法 ⇒ 返回 null（= 解析失败，调用方不接受任何自动声明）。
 * 返回 [] = 语法合法但没有文件操作（空 patch）；也与解析失败同样回退到 scope-required。
 *
 * @param input - `apply_patch` 的 `input` 参数原文。
 * @returns 路径数组；解析失败 / 非法 patch 返回 null。
 */
function autoScopeApplyPatchPaths(input) {
  if (typeof input !== 'string' || input === '') return null
  const BEGIN = '*** Begin Patch'
  const END = '*** End Patch'
  const EOF = '*** End of File'
  const MOVE = '*** Move to: '
  const ADD = '*** Add File: '
  const DELETE = '*** Delete File: '
  const UPDATE = '*** Update File: '
  const WHITE_SPACE = /\p{White_Space}/u
  const trimEnd = (value) => {
    let end = value.length
    while (end > 0 && WHITE_SPACE.test(value.charAt(end - 1))) end -= 1
    return value.slice(0, end)
  }
  const trim = (value) => {
    let start = 0
    while (start < value.length && WHITE_SPACE.test(value.charAt(start))) start += 1
    return trimEnd(value.slice(start))
  }
  let lines = trim(input).split(/\r?\n/u)
  if (lines.length < 2) return null
  const first = lines[0]
  const last = lines[lines.length - 1]
  if (['<<EOF', "<<'EOF'", '<<"EOF"'].includes(first) && last.endsWith('EOF') && lines.length >= 4) {
    lines = lines.slice(1, -1)
  }
  if (trim(lines[0]) !== BEGIN || trim(lines[lines.length - 1]) !== END) return null
  // 宿主 patchLines：除最后一行外把行尾的 \r 再去掉一次（split 后仍可能留下）。
  lines = lines.map((text, index) => (index < lines.length - 1 ? text.replace(/\r$/u, '') : text))

  const paths = []
  const ops = []
  let ended = false
  const emptyHunk = (hunk) => hunk.oldCount === 0 && hunk.newCount === 0
  const ensureUpdate = (operation) => {
    if (operation === undefined || operation.kind !== 'update') return true
    const previous = operation.hunks[operation.hunks.length - 1]
    return previous !== undefined && !emptyHunk(previous)
  }
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]
    const isLast = index === lines.length - 1
    const operation = ops[ops.length - 1]
    const header = operation?.kind === 'update' && !isLast ? trimEnd(line) : trim(line)
    if (ended && !isLast) {
      if (trim(line) !== '') return null
      continue
    }
    if (header === END) {
      if (!ensureUpdate(operation)) return null
      ended = true
    } else if (header.startsWith(ADD)) {
      if (!ensureUpdate(operation)) return null
      paths.push(header.slice(ADD.length))
      ops.push({ kind: 'add', hunks: [], moveTo: undefined })
    } else if (header.startsWith(DELETE)) {
      if (!ensureUpdate(operation)) return null
      paths.push(header.slice(DELETE.length))
      ops.push({ kind: 'delete', hunks: [], moveTo: undefined })
    } else if (header.startsWith(UPDATE)) {
      if (!ensureUpdate(operation)) return null
      paths.push(header.slice(UPDATE.length))
      ops.push({ kind: 'update', hunks: [], moveTo: undefined })
    } else if (ops.length === 0 && header.startsWith('*** Environment ID:')) {
      return null
    } else if (operation?.kind === 'add' && line.startsWith('+')) {
      // add 内容行，没有路径。
    } else if (operation?.kind === 'update') {
      const text = trimEnd(line)
      const previous = operation.hunks[operation.hunks.length - 1]
      const marker = text === '@@' || text.startsWith('@@ ')
      if (previous?.isEndOfFile) {
        if (text === '') continue
        if (!marker) return null
      }
      if (previous === undefined && operation.moveTo === undefined && text.startsWith(MOVE)) {
        operation.moveTo = text.slice(MOVE.length)
        paths.push(operation.moveTo)
        continue
      }
      if (marker) {
        if (previous !== undefined && emptyHunk(previous)) return null
        operation.hunks.push({ oldCount: 0, newCount: 0, isEndOfFile: false })
        continue
      }
      if (text === EOF) {
        if (previous !== undefined) {
          if (emptyHunk(previous)) return null
          previous.isEndOfFile = true
        }
        continue
      }
      const prefix = line[0]
      if (line !== '' && prefix !== ' ' && prefix !== '+' && prefix !== '-') return null
      if (previous === undefined) operation.hunks.push({ oldCount: 0, newCount: 0, isEndOfFile: false })
      const hunk = operation.hunks[operation.hunks.length - 1]
      if (prefix === '+') hunk.newCount += 1
      else if (prefix === '-') hunk.oldCount += 1
      else {
        hunk.oldCount += 1
        hunk.newCount += 1
      }
    } else {
      return null
    }
  }
  return paths
}

/** 名单内工具 → 参数里的路径字段 → 文件目标（去重）。名单外 / 取不到路径 / patch 解析失败 ⇒ []。 */
function autoScopeTargetsFromArgs(tool, args, cwdKey) {
  const fields = Object.prototype.hasOwnProperty.call(AUTO_SCOPE_TOOLS, tool) ? AUTO_SCOPE_TOOLS[tool] : undefined
  if (fields === undefined) return []
  const targets = []
  const seen = new Set()
  const addPath = (raw) => {
    const key = autoScopeTargetKey(raw, cwdKey)
    if (key === undefined) return false
    if (!seen.has(key)) {
      seen.add(key)
      targets.push({ key, kind: 'file' })
    }
    return true
  }
  for (const spec of fields) {
    const isPatchField = typeof spec === 'object' && spec !== null && spec.patch === true
    const field = typeof spec === 'string' ? spec : spec.field
    const value = args === null || args === undefined ? undefined : args[field]
    if (isPatchField) {
      const paths = autoScopeApplyPatchPaths(value)
      // 解析失败 / 非字符串 / 一条路径都没有 ⇒ 整次自动声明作废（调用方仍按无票 scope-required 拒）。
      if (paths === null || paths.length === 0) return []
      for (const raw of paths) {
        // 抽到却无法归一的路径（超长 / 非法字符 / 相对路径没有 cwd）⇒ 宁可整次自动声明作废，也不漏锁。
        if (!addPath(raw)) return []
      }
      continue
    }
    const values = Array.isArray(value) ? value : [value]
    for (const raw of values) addPath(raw)
  }
  return targets
}

/**
 * 没有手动票且工具在 {@link AUTO_SCOPE_TOOLS} 名单里时的自动声明：
 * 取参数里的路径 → 归一成**文件目标本身**（kind: 'file'）→ 同一 {@link acquireScopeDirs} 登记。
 * 锁文件而不是父目录：同目录下不同文件的 worker 互不阻塞，同一文件仍然冲突；
 * 文件落在别人占着的目录里仍然冲突（见 scopeClaimsOverlap）。
 * 文件目标不适用于 scope-too-wide（文件不是任何目录的祖先）。
 * 返回 undefined = 不在名单 / 参数里没有可推导路径（调用方按原逻辑抛 scope-required）。
 */
function autoScopeDeclaration(exec, tool, self, warn = () => {}) {
  const cwdKey = sessionCwdKey(exec)
  const targets = autoScopeTargetsFromArgs(tool, exec?.arguments, cwdKey)
  if (targets.length === 0) return undefined
  if (targets.length > SCOPE_DIRS_MAX) throw new FsError(scopeTooManyMessage(targets.length), SCOPE_TOO_MANY)
  const pathKeys = targets.map((target) => target.key)
  return {
    ticketId: nextScopeTicketId(self, pathKeys, false),
    sessionId: self,
    at: Date.now(),
    dirs: [],
    paths: [],
    dirKeys: [],
    pathKeys,
    targets,
    readOnly: false,
    note: undefined,
    auto: true,
    uses: null,
    remaining: null,
    ttlMs: SCOPE_DECL_TTL_MS,
  }
}

/** 一条新声明票的 id（8 位十六进制，回执里的 `[SCOPE <id8>]` 锚点）。 */
function nextScopeTicketId(sessionId, dirKeys, readOnly) {
  scopeSeq += 1
  const seed = `${sessionId}\u0000${readOnly === true ? 'readonly' : dirKeys.join('|')}\u0000${Date.now()}\u0000${scopeSeq}`
  return createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 8)
}

/** 每次取用的自增序号（只用于每次使用 id 的唯一性，不参与判定）。 */
let scopeUseSeq = 0

/**
 * 给一次**使用**发唯一的 ticketId：同一张声明票可能被并发使用，
 * post-execute 只能释放这一次调用自己的 claim / 心跳，不能按声明 id 误释放别人的。
 */
function nextScopeUseId(declarationId) {
  scopeUseSeq += 1
  const seed = `${declarationId}\u0000${Date.now()}\u0000${scopeUseSeq}`
  return createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 8)
}

/**
 * `blackpig_scope` 的 execute：只校验 + 记一张票，**不登记任何 claim**。
 *
 * 票可在**本回合内**多次使用：每次 `tools/pre-execute` 从 `scopePending` 取用并扣次数；
 * 回合结束 / 兜底 TTL 到期 / `uses` 用完时作废（见 {@link takeScopeDeclaration}）。
 *
 * @param exec - ToolExecution（取 sessionId）。
 * @param args - 原始参数。
 * @param ttlMs - 声明票兜底 TTL（默认 1 小时，测试可注入更短值）。
 * @returns 输出值（形状见 {@link SCOPE_OUTPUT_SCHEMA}）。
 */
function declareScope(exec, args, ttlMs = SCOPE_DECL_TTL_MS) {
  const hasDirs = Array.isArray(args?.dirs) && args.dirs.length > 0
  const hasPaths = Array.isArray(args?.paths) && args.paths.length > 0
  const hasTargets = hasDirs || hasPaths
  const readOnly = args?.readOnly === true
  // 二选一：都不给 ⇒ scope-required；都给 ⇒ scope-conflict（同一张票不能既说写又说只读）。
  if (!hasTargets && !readOnly) {
    throw new FsError(
      `nothing was declared: pass either paths or dirs (1-${SCOPE_DIRS_MAX} absolute files or directories these calls will write) ` +
        'or readOnly: true (these calls modify nothing). Neither was given.',
      SCOPE_REQUIRED,
    )
  }
  if (hasTargets && readOnly) {
    throw new FsError(
      'paths/dirs and readOnly were both given, but they are mutually exclusive: a call either writes some targets ' +
        'or modifies nothing. Pick one.',
      SCOPE_CONFLICT,
    )
  }
  if (args?.dirs !== undefined && !Array.isArray(args.dirs)) {
    throw new FsError(scopeInvalidMessage(args?.dirs), SCOPE_INVALID)
  }
  if (args?.paths !== undefined && !Array.isArray(args.paths)) {
    throw new FsError(scopeInvalidMessage(args?.paths), SCOPE_INVALID)
  }
  const rawUses = args?.uses
  let uses = null
  if (rawUses !== undefined) {
    if (!Number.isInteger(rawUses) || rawUses < SCOPE_USES_MIN || rawUses > SCOPE_USES_MAX) {
      throw new FsError(
        `uses must be an integer between ${SCOPE_USES_MIN} and ${SCOPE_USES_MAX}; ` +
          `got ${JSON.stringify(rawUses)}. Omit uses for unlimited calls this turn.`,
        SCOPE_INVALID,
      )
    }
    uses = rawUses
  }
  const self = sessionIdOf(exec)
  if (self === undefined) {
    throw new FsError(
      'this call has no session id, so a declaration cannot be attributed to anyone and could never be used.',
      SCOPE_REQUIRED,
    )
  }
  const bag = state()
  const cwdKey = sessionCwdKey(exec)
  const dirs = hasDirs ? args.dirs : []
  const paths = hasPaths ? args.paths : []
  let dirKeys = []
  let pathKeys = []
  let targets = []
  if (hasTargets) {
    try {
      const judged = judgeScopeDirs(dirs, cwdKey, () => {}, paths)
      dirKeys = judged.dirKeys
      pathKeys = judged.pathKeys
      targets = judged.targets
    } catch (error) {
      // 记一笔被拒原因（诊断用；判定结果不受影响，错误原样抛给调用方）。
      if (error instanceof FsError) {
        const stats = bag.scopeStats
        if (error.code === SCOPE_TOO_WIDE) stats.refusedTooWide += 1
        else if (error.code === SCOPE_TOO_MANY) stats.refusedInvalid += 1
        else stats.refusedInvalid += 1
      }
      throw error
    }
  }
  const note = typeof args?.note === 'string' ? args.note.slice(0, SCOPE_NOTE_MAX) : undefined
  const decl = {
    ticketId: nextScopeTicketId(self, [...dirKeys, ...pathKeys], readOnly),
    sessionId: self,
    at: Date.now(),
    dirs,
    paths,
    dirKeys,
    pathKeys,
    targets,
    readOnly,
    note,
    uses,
    remaining: uses,
    turn: bag.scopeTurn.get(self),
    ttlMs: Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : SCOPE_DECL_TTL_MS,
  }
  // 2026-12-16：同回合可以多张声明票并存。旧实现是单槽 `Map<sessionId, 票>`，
  // 后声明会静默覆盖旧票、丢掉旧票剩余 uses；现在按会话存数组，追加新票、旧票保留。
  const pendingBefore = bag.scopePending.get(self)
  const pendingList = Array.isArray(pendingBefore)
    ? pendingBefore
    : (pendingBefore === undefined ? [] : [pendingBefore])
  pendingList.push(decl)
  bag.scopePending.set(self, pendingList)
  const stats = bag.scopeStats
  stats.declared += 1
  if (readOnly) stats.readOnlyDeclared += 1
  return {
    ok: true,
    scopeId: decl.ticketId,
    dirs: dirKeys,
    paths: pathKeys,
    readOnly,
    note: note ?? '',
    message: scopeReceipt(decl),
  }
}

/**
 * 撤销一张**声明票**（不是 claim）。`scope-ambiguous` 时的可操作出路：
 * 多张可写票且本次命令没有可推导路径 ⇒ drop 掉不需要的 scopeId，再重试同一次调用。
 * 只动 `scopePending`（票数组）；不碰任何在飞 claim / scopeActive。幂等失败明确报错。
 *
 * @param exec - ToolExecution（取 sessionId）。
 * @param scopeId - 回执里的 `[SCOPE <id8>]`。
 * @returns `{ ok, scopeId, dropped, dirs, paths, readOnly, note, message }`（与 SCOPE_OUTPUT_SCHEMA 同形）。
 */
function dropScopeDeclaration(exec, scopeId) {
  const self = sessionIdOf(exec)
  if (self === undefined) {
    throw new FsError('this call has no session id, so a declaration cannot be dropped.', SCOPE_REQUIRED)
  }
  const bag = state()
  const pending = bag.scopePending.get(self)
  const list = Array.isArray(pending) ? pending : (pending === undefined ? [] : [pending])
  const at = list.findIndex((d) => d?.ticketId === scopeId)
  if (at < 0) {
    throw new FsError(
      `no declaration ticket "${String(scopeId)}" is open in this session: nothing was dropped. ` +
        `Open tickets: ${list.map((d) => String(d?.ticketId)).join(', ') || '(none)'}. ` +
        'Copy the scopeId verbatim from the blackpig_scope receipt.',
      SCOPE_INVALID,
    )
  }
  const [dropped] = list.splice(at, 1)
  if (list.length === 0) bag.scopePending.delete(self)
  else bag.scopePending.set(self, list)
  return {
    ok: true,
    scopeId,
    dirs: Array.isArray(dropped.dirKeys) ? dropped.dirKeys : [],
    paths: Array.isArray(dropped.pathKeys) ? dropped.pathKeys : [],
    readOnly: dropped.readOnly === true,
    note: typeof dropped.note === 'string' ? dropped.note : '',
    message: `scope-dropped: ticket ${String(scopeId)} is no longer pending; its unused calls are voided. ` +
      `Open tickets remaining: ${list.map((d) => String(d?.ticketId)).join(', ') || '(none)'}. Re-run the tool call you were refused.`,
  }
}

/** `blackpig_scope` 的输出 schema（`additionalProperties: false` ⇒ 必须与返回值逐字一致）。 */
const SCOPE_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', description: 'True when the declaration was accepted.' },
    scopeId: { type: 'string', description: 'Opaque id of this declaration (the `[SCOPE <id8>]` receipt anchor).' },
    dirs: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Normalized (lower-case, forward slashes) directory targets this declaration locks. Empty for a readOnly declaration.',
    },
    paths: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Normalized (lower-case, forward slashes) file targets this declaration locks. Empty when no file path was declared.',
    },
    readOnly: { type: 'boolean', description: 'True when the declaration promises its covered calls modify nothing.' },
    note: { type: 'string', description: 'The optional note, echoed back (truncated at 120 characters).' },
    message: { type: 'string', description: 'The human-readable receipt shown in the conversation.' },
  },
  required: ['ok', 'scopeId', 'dirs', 'paths', 'readOnly', 'message'],
}

/**
 * `blackpig_scope` 的英文 description（逐字，用户拍板；改一个字都要同批改 verify 断言）。
 *
 * 用数组 join 而不是模板字符串：正文里带反引号（`` `dirs` `` 等），模板字符串会提前收尾。
 */
const SCOPE_TOOL_DESCRIPTION = [
  'Cooperative lock: your declaration binds other workers in this tree; overlapping work waits or is refused.',
  '',
  'With 1 worker writes need no declaration (including pwsh). When 2+ workers are active, pwsh writes need a declaration first or are refused `scope-required`; write/edit/apply_patch declare automatically. One declaration covers this turn; `uses` (1-50) caps it; voided at turn end, the 1h TTL, or uses run out.',
  '',
  'Declare exactly one of `paths`/`dirs` (1-64 absolute files/dirs; a file locks that file, a dir its subtree) OR `readOnly:true` — pass both → refused `scope-conflict`; pass neither → refused `scope-required`. `drop` is separate: it releases targets without declaring work.',
  '',
  'Several files? Declare their directory: one target covers its subtree and is usually cheaper.',
  '',
  'Unrelated targets run in parallel; same file/dir or nested serialize. `readOnly: true` only when nothing is modified. Cwd is legal; its parent is `scope-too-wide`.',
  '',
  'Examples (not the full list): `npm install` / `pnpm add`, `git commit` / `reset` / `clean`, `node x.mjs`, `mkdir`, `curl -o`, `tar -x`.',
  '',
  'Think what the command does, not whether it matches a list; resolve the real dir first (`npm prefix`, `git rev-parse --show-toplevel`). Wrong readOnly corrupts files.',
].join('\n')

/**
 * 注册 `blackpig_scope` 工具。
 *
 * @returns `true` = 注册成功；`false` = 拿不到 `tools` 服务或注册抛错（调用方据此**关掉整道闸**，
 *          因为「没有声明工具」+「无票即拒」= 所有写类调用全部卡死）。
 */
/**
 * 把 `ctx.get('tools')` 的返回值渲染成一行诊断（**永不抛**）。
 *
 * 为什么要这个：注册失败曾是**静默**的（return false，调用方只打一句「闸关了」），
 * 于是没人知道是「服务没就绪」还是「服务形状不对」还是「register 抛错」。诊断必须
 * 落到具体形状上，否则每一次排查都要重猜一遍。
 */
function describeToolsService(tools) {
  if (tools === undefined) return 'undefined'
  if (tools === null) return 'null'
  if (typeof tools !== 'object' && typeof tools !== 'function') return `a value of type ${typeof tools}`
  let keys = '(unreadable)'
  try {
    keys = Object.keys(tools).slice(0, 16).join(',') || '(none)'
  } catch {
    // keys 读不到就保持 '(unreadable)'。
  }
  const shape = ['register', 'include', 'getAll', 'get', 'restrict', 'guard', 'execute']
    .map((key) => `${key}=${typeof tools[key]}`)
    .join(' ')
  return `object keys=[${keys}] ${shape}`
}

/** 错误渲染成一行：`name: message | stack 前 5 行`（**永不抛**）。 */
function errorDetail(error) {
  try {
    if (error instanceof Error) {
      const stack = String(error.stack ?? '').split('\n').slice(0, 5).join(' | ')
      return `${error.name}: ${error.message}${stack === '' ? '' : ` | ${stack}`}`
    }
    return String(error)
  } catch {
    return '(error could not be rendered)'
  }
}

function registerScopeTool(ctx, warn, ttlMs) {
  let tools
  try {
    tools = ctx?.get?.('tools')
  } catch (error) {
    warn(`could not read the "tools" service during registration (ctx.get('tools') threw): ${errorDetail(error)}`)
    return false
  }
  if (tools === undefined || tools === null || typeof tools.register !== 'function') {
    warn(
      `the "tools" service was not usable when this plugin applied: ctx.get('tools') -> ${describeToolsService(tools)}`,
    )
    return false
  }
  try {
    tools.register({
      name: SCOPE_TOOL_NAME,
      description: SCOPE_TOOL_DESCRIPTION,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dirs: {
            type: 'array',
            minItems: 1,
            maxItems: SCOPE_DIRS_MAX,
            items: { type: 'string' },
            description:
              'Absolute directories these calls write (1-64), to cover several files at once; dir targets only, use `paths` for files. ' +
              'cwd is legal; its parent is `scope-too-wide`; relative/drive-root refused. Mutually exclusive with `readOnly`.',
          },
          paths: {
            type: 'array',
            minItems: 1,
            maxItems: SCOPE_DIRS_MAX,
            items: { type: 'string' },
            description:
              'Absolute paths these calls write (1-64), files or dirs (fs.stat): a file locks just that file, a dir its subtree. ' +
              'If several files are touched, declaring their directory is usually cheaper. ' +
              'Mutually exclusive with `readOnly`.',
          },
          readOnly: {
            type: 'boolean',
            description:
              'True only when these calls modify nothing (query, listing, status check). Mutually exclusive with `paths`/`dirs`. ' +
              'A readOnly call that writes is reported after the fact.',
          },
          uses: {
            type: 'integer',
            minimum: SCOPE_USES_MIN,
            maximum: SCOPE_USES_MAX,
            description:
              'Optional cap on calls covered (1-50); omit for unlimited this turn. Void when uses run out, the turn ends, or the TTL expires.',
          },
          note: {
            type: 'string',
            maxLength: SCOPE_NOTE_MAX,
            description:
              'Optional note echoed back (truncated at 120 chars).',
          },
          drop: {
            type: 'string',
            description:
              'Void one declaration by scopeId; releases no lock. Drop unneeded tickets to fix `scope-ambiguous`, then retry. Unknown id refused.',
          },
        },
      },
      output: {
        schema: SCOPE_OUTPUT_SCHEMA,
        render: (_renderArgs, value) => [
          {
            type: 'text',
            text: typeof value?.message === 'string' && value.message !== '' ? value.message : 'scope-declared',
          },
        ],
      },
      async execute(args, exec) {
        // 声明自己绝不写文件，但它是后续调用的前置：与写类调用串行执行才安全，
        // 所以**刻意不标** `isConcurrencySafe`（默认即不安全 = 会形成屏障）。
        if (typeof args?.drop === 'string' && args.drop !== '') return dropScopeDeclaration(exec, args.drop)
        return declareScope(exec, args, ttlMs)
      },
    })
    return true
  } catch (error) {
    warn(`registering "${SCOPE_TOOL_NAME}" failed: ${errorDetail(error)}`)
    return false
  }
}

// ── 票的取用 / 目录锁的占用与释放 / 心跳 ─────────────────────────────────────

/**
 * 取用一张票（可多次使用）。
 *
 * 有效期 = min(本回合结束, 兜底 TTL, uses 用完)，任一先到即作废：
 *   · 回合：agentTurnStateOf(...) 为 ended / dead ⇒ 作废；当前 turn 不等于开票时 turn ⇒ 作废。
 *     没记录到 turn（agent/pre-step 未到达）时跳过 turn 比较，仍靠 ended + TTL 兜底。
 *   · 兜底 TTL：从**开票时刻**起算，过期即作废（使用不续期）。
 *   · uses：null = 本回合内不限次数；N = 每次 pre-execute 扣 1，扣到 0 即删票。
 * 作废的票从 scopePending 删除。每次成功取用发一个**新的使用 id**（不是声明 id），
 * 保证同一张声明并发使用时 post-execute 只释放本次调用自己的 claim / 心跳。
 *
 * @returns 票（ticketId 为本次使用的 id）或 `undefined`。
 */
function takeScopeDeclaration(ctx, bag, sessionId, ttlMs, canDeriveTargets = false) {
  const pendingRaw = bag.scopePending.get(sessionId)
  if (pendingRaw === undefined) return undefined
  const pendingList = Array.isArray(pendingRaw) ? pendingRaw : [pendingRaw]
  const now = Date.now()
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : SCOPE_DECL_TTL_MS
  const turnState = agentTurnStateOf(ctx, sessionId)
  const ended = turnState === 'ended' || turnState === 'dead'
  const currentTurn = bag.scopeTurn.get(sessionId)
  // `live` 保留所有未过期、未换回合的声明（**含 remaining=0 的墓碑**）：
  // 墓碑要留到在飞的这次调用结束，post-execute / pre-execute 抛错时才能按 use ticket 退 +1。
  // `valid` 只含还能取用的票（墓碑不进歧义判定，也不参与取用）。
  const live = []
  const valid = []
  for (const decl of pendingList) {
    if (decl === null || typeof decl !== 'object') continue
    const issuedAt = Number.isFinite(decl.at) ? decl.at : 0
    const expired = now - issuedAt > ttl
    const turnChanged = decl.turn !== undefined && currentTurn !== decl.turn
    if (expired || ended || turnChanged) continue
    if (decl.remaining !== null && decl.remaining !== undefined) {
      if (!Number.isInteger(decl.remaining) || decl.remaining < 0) continue
    }
    live.push(decl)
    if (decl.remaining === null || decl.remaining === undefined || decl.remaining > 0) valid.push(decl)
  }
  if (live.length === 0) {
    bag.scopePending.delete(sessionId)
    return undefined
  }
  if (live.length !== pendingList.length || !Array.isArray(pendingRaw)) bag.scopePending.set(sessionId, live)
  if (valid.length === 0) return undefined
  // R3（2026-12-17）：多张票 + 本次调用无法从参数推出目标（如 pwsh）时，FIFO 取老票会
  // 把 claim 错锁到老票的目标（真宿主实测：先声明无限 A、后声明限次 B，先写 B 却锁 A），
  // 并且无限次老票会永久饿死新票。这里改为**拒绝并给可操作提示**，不静默锁错。
  const writable = valid.filter((d) => d.readOnly !== true)
  if (!canDeriveTargets && writable.length > 1) {
    throw new FsError(scopeAmbiguousMessage('this call', valid), SCOPE_AMBIGUOUS)
  }
  // 单张可写票（或目标可推导时按 FIFO）沿用原语义。2026-12-17（agent-17）：
  // 若同会话里还有 readOnly 票排在前面，写类调用必须取**可写票**而不是 readOnly 票
  // （否则写命令会拿着一张 readOnly 票「放行」，实际不占目录锁）。readOnly 票不动。
  const decl = writable.length > 0 ? writable[0] : valid[0]
  if (decl.remaining !== null && decl.remaining !== undefined) {
    decl.remaining -= 1
  }
  // 耗尽（remaining=0）不立刻 splice：留墓碑供本次调用的失败退款；取用侧用
  // `remaining > 0` 过滤，多票歧义判定因此自然忽略墓碑。
  bag.scopePending.set(sessionId, live)
  return {
    ...decl,
    remaining: decl.remaining ?? null,
    ticketId: nextScopeUseId(decl.ticketId),
    declarationId: decl.ticketId,
  }
}

/**
 * 一次调用**没有真正执行完**（本闸自拒 / 下游 pre-execute 抛错 / post-execute 抛错）时，
 * 把 takeScopeDeclaration 扣掉的那 1 次 uses 退回去。
 *
 * 幂等：每个 use ticket 只退一次（记在声明对象上的 `refundedUses`）。墓碑（remaining=0）
 * 仍在 scopePending 里时退回到 1；声明已被 drop / 过期清理则静默不退。
 *
 * @returns 是否真的退了 +1。
 */
function refundScopeUse(bag, sessionId, useTicketId, declarationId) {
  if (typeof sessionId !== 'string' || sessionId === '') return false
  if (typeof useTicketId !== 'string' || useTicketId === '') return false
  const pendingRaw = bag.scopePending.get(sessionId)
  if (pendingRaw === undefined) return false
  const list = Array.isArray(pendingRaw) ? pendingRaw : [pendingRaw]
  const decl = list.find(
    (entry) => entry !== null && typeof entry === 'object' &&
      typeof declarationId === 'string' && declarationId !== '' && entry.ticketId === declarationId,
  )
  if (decl === undefined) return false
  if (decl.remaining === null || decl.remaining === undefined) return false
  if (!Number.isInteger(decl.remaining) || decl.remaining < 0) return false
  if (!(decl.refundedUses instanceof Set)) decl.refundedUses = new Set()
  if (decl.refundedUses.has(useTicketId)) return false
  decl.refundedUses.add(useTicketId)
  decl.remaining += 1
  return true
}

/** 调用成功结束后，把已耗尽且没有在飞使用的墓碑从 scopePending 摘掉（有在飞使用则留）。 */
function pruneExhaustedScopeDeclarations(bag, sessionId) {
  const pendingRaw = bag.scopePending.get(sessionId)
  if (pendingRaw === undefined) return
  const list = Array.isArray(pendingRaw) ? pendingRaw : [pendingRaw]
  const inUse = new Set()
  for (const entry of bag.scopeActive.values()) {
    if (entry?.sessionId === sessionId && typeof entry.declarationId === 'string') inUse.add(entry.declarationId)
  }
  const kept = list.filter((decl) => {
    if (decl === null || typeof decl !== 'object') return false
    if (decl.remaining === null || decl.remaining === undefined || decl.remaining > 0) return true
    return inUse.has(decl.ticketId)
  })
  if (kept.length === 0) bag.scopePending.delete(sessionId)
  else bag.scopePending.set(sessionId, kept)
}

/**
 * 一条 claim 是否可以回收。
 *
 * 判据顺序（2026-12-15 修：心跳从「第一道否决」降级为「最后才参考的正面证据」）：
 *   ① **回合已结束**（idle / finished / ended / disposed）⇒ 可回收。持有者的命令一定跑完
 *      了，这是全表最强的证据。
 *   ② **持有者已死**（`livenessOf === 'dead'`）⇒ 可回收。
 *   ③ **超过 TTL**（`age > ttl`）⇒ 可回收（最后一道逃生口）。
 *   ④ ①②③ 都判不出来时**才**看心跳：`heartbeating === true` 只用来证明「还在跑」
 *      （长构建、长安装），不回收；没有心跳同样不回收（没有任何证据说明可以回收）。
 *
 * 为什么必须这个顺序：`post-execute` 可能**没送达**（调用被中断 / 异常路径），于是
 * `stopScopeHeartbeat` 没跑，定时器每个周期把 `at` 刷成 now 并把 `heartbeating` 置 true。
 * 只要心跳能一票否决，TTL、判活、回合结束这三条逃生口就全部失效 —— 该目录对同树其它
 * worker 变成永久占用，只能等 `agent/disposed` 或卸载。心跳是「持有者自报还在跑」，
 * 回合结束 / 持有者已死是宿主给的硬证据，硬证据优先。
 *
 * 副作用（有意保留）：定时器还活着时 `at` 每个周期被刷新，第 ③ 条自然打不着 —— 这正是
 * 「长构建不该被抢」要的效果；③ 只在**刷新停了**（定时器死了 / 没起来）时才兜底。
 */
function reapableScopeClaim(ctx, claim, now, ttlMs) {
  if (agentTurnStateOf(ctx, claim?.ownerSessionId) === 'ended') return true
  if (livenessOf(ctx, claim?.ownerSessionId) === 'dead') return true
  const age = now - (Number.isFinite(claim?.at) ? claim.at : now)
  if (age > ttlMs) return true
  // ④ 只剩心跳这一条正面证据：还在跳 ⇒ 视为长任务，不回收。
  if (claim?.heartbeating === true) return false
  // 心跳还没跳过（命令刚起）同样不回收 —— 此刻抢走等于抢短命令。
  return false
}

/** 命令结束即释放该票登记的全部 claim（并清掉它自己的心跳）。 */
function releaseScopeTicket(bag, ticketId) {
  if (typeof ticketId !== 'string' || ticketId === '') return 0
  let removed = 0
  for (const [key, claim] of [...bag.scope]) {
    if (claim?.ticketId !== ticketId) continue
    bag.scope.delete(key)
    removed += 1
  }
  stopScopeHeartbeat(bag, ticketId)
  for (const [key, entry] of [...bag.scopeActive]) {
    if (entry?.ticketId === ticketId) bag.scopeActive.delete(key)
  }
  if (removed > 0) bag.scopeStats.releasedTickets += 1
  return removed
}

/** 心跳周期：`max(30000, ttl/3)` —— 一个 TTL 里至少跳三次，且不短于 30 s。 */
function scopeHeartbeatPeriodMs(ttlMs) {
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_SHELL_CLAIM_TTL_MS
  return Math.max(30000, Math.floor(ttl / 3))
}

/** 起一条命令的心跳（同 ticketId 先停旧的，避免叠加）。 */
function startScopeHeartbeat(bag, ticketId, ttlMs, warn = () => {}) {
  stopScopeHeartbeat(bag, ticketId)
  const period = scopeHeartbeatPeriodMs(ttlMs)
  let timer
  try {
    timer = setInterval(() => {
      try {
        const now = Date.now()
        for (const claim of bag.scope.values()) {
          if (claim?.ticketId !== ticketId) continue
          claim.at = now
          claim.heartbeating = true
        }
      } catch (error) {
        try {
          warn(`scope heartbeat threw: ${error instanceof Error ? error.message : String(error)}`)
        } catch {
          // 同上。
        }
      }
    }, period)
    // 不许让一个心跳定时器把进程钉住（宿主退出时 pid 该能走）。
    timer?.unref?.()
  } catch {
    return
  }
  bag.scopeTimers.set(ticketId, timer)
}

/** 停一条命令的心跳（命令结束 / 异常 / 卸载时都必须调）。 */
function stopScopeHeartbeat(bag, ticketId) {
  const timer = bag.scopeTimers.get(ticketId)
  if (timer === undefined) return
  try {
    clearInterval(timer)
  } catch {
    // 清不掉也只能留着，unref 保证它不钉住进程。
  }
  bag.scopeTimers.delete(ticketId)
}

/**
 * 一条已占 claim 与一个待占目标是否冲突（按路径段 + kind 判定）。
 *
 * 几何（dir 会祖先化；file 不会）：
 *   · 目录 claim vs 目录目标：same / ancestor / descendant 冲突，sibling 放行。
 *   · 文件 claim vs 文件目标：只有同一个文件（same）冲突；同目录不同文件放行。
 *   · 目录 claim vs 文件目标：文件在目录里（ancestor）或同一个键（same）才冲突。
 *   · 文件 claim vs 目录目标：目录在文件之上（descendant）不冲突 —— 文件不是任何目录的祖先；
 *     只有同一个键（same）才算同一个目标。
 *
 * @param claim - `bag.scope` 里的已占 claim（读 `dirKey` / `kind`）。
 * @param incoming - 待占目标 `{ key, kind }`。
 * @returns 是否冲突。
 */
function scopeClaimsOverlap(claim, incoming) {
  const claimKind = claim?.kind === 'file' ? 'file' : 'dir'
  const incomingKind = incoming?.kind === 'file' ? 'file' : 'dir'
  const relation = relateDir(claim?.dirKey, incoming?.key)
  if (relation === 'sibling') return false
  if (claimKind === 'file') return relation === 'same'
  if (incomingKind === 'file') return relation === 'same' || relation === 'ancestor'
  return true
}

/**
 * 为一次调用登记文件 / 目录锁。
 *
 * **先全查、再全占**（两段式）：任一条目标冲突 ⇒ 抛 `scope-conflict`，一条都不登记。
 * 一次全占是为了避免「A 拿到 d1 等 d2、B 拿到 d2 等 d1」的循环等待。
 * 冲突几何见 {@link scopeClaimsOverlap}。
 *
 * @param ctx - 插件上下文（判活 / 判回合）。
 * @param bag - {@link state} 的返回值。
 * @param exec - ToolExecution（取树根、label）。
 * @param self - 调用方 sessionId。
 * @param decl - 声明票。
 * @param ttlMs - 超时逃生口阈值。
 * @param warn - 日志通道。
 */
function acquireScopeDirs(ctx, bag, exec, self, decl, ttlMs, warn = () => {}) {
  const rootId = shellRootOf(exec) ?? self
  const now = Date.now()
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : DEFAULT_SHELL_CLAIM_TTL_MS
  const targets = Array.isArray(decl.targets)
    ? decl.targets
    : [...decl.dirKeys].map((key) => ({ key, kind: 'dir' }))
  const sorted = [...targets].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const doomed = new Set()
  let conflict
  for (const target of sorted) {
    for (const [claimKey, claim] of bag.scope) {
      if (claim.rootId !== rootId) continue
      // 自己的 claim 不挡自己（同一会话并发调用自己的目标路径是常态）。
      if (claim.ownerSessionId === self) continue
      if (doomed.has(claimKey)) continue
      if (!scopeClaimsOverlap(claim, target)) continue
      if (reapableScopeClaim(ctx, claim, now, ttl)) {
        doomed.add(claimKey)
        continue
      }
      conflict = { claim, target }
      break
    }
    if (conflict !== undefined) break
  }
  if (conflict !== undefined) {
    bag.scopeStats.conflicts += 1
    throw new FsError(scopeConflictMessage(exec?.name, conflict.target, conflict.claim, now), SCOPE_CONFLICT)
  }
  for (const claimKey of doomed) {
    const claim = bag.scope.get(claimKey)
    bag.scope.delete(claimKey)
    // 2026-12-15：去掉 `heartbeating !== true` 的过滤。漏送 post-execute 的 claim 正好
    // 是「心跳还在跳」的那种，而它现在会因回合结束 / 持有者已死被回收 —— 这条逃生口
    // 必须留日志，否则「偷偷抢走别人的锁」是不可见的。
    if (claim !== undefined) {
      try {
        warn(
          `scope claim escape: released ${claim.kind === 'file' ? 'file' : 'directory'} ${claim.dirKey} (owner=${claim.ownerSessionId}) — the owner was dead, ` +
            'its turn had ended, or the claim outlived the TTL. this is the escape hatch, not the normal path.',
        )
      } catch {
        // 日志不可用不能反过来挡住放行。
      }
    }
  }
  for (const target of sorted) {
    bag.scope.set(scopeClaimKey(rootId, target.key, decl.ticketId), {
      rootId,
      dirKey: target.key,
      kind: target.kind,
      ownerSessionId: self,
      ownerLabel: labelOf(exec?.agent),
      at: now,
      ttlMs: ttl,
      ticketId: decl.ticketId,
      heartbeating: false,
      note: decl.note,
    })
  }
  startScopeHeartbeat(bag, decl.ticketId, ttl, warn)
  bag.scopeStats.acquiredDirs += sorted.length
}

/** 记住「这次调用正在执行」（post-execute 靠它把 claim 还回去 + 查 readOnly 违规）。 */
function rememberActiveCall(bag, exec, sessionId, decl) {
  const callId = callKeyOf(exec)
  const key = callId === undefined ? `s:${sessionId}` : `c:${callId}`
  bag.scopeActive.set(key, {
    key,
    sessionId,
    ticketId: decl.ticketId,
    declarationId: typeof decl.declarationId === 'string' ? decl.declarationId : (typeof decl.ticketId === 'string' ? decl.ticketId : undefined),
    readOnly: decl.readOnly === true,
    // 这次调用期间响过写类 intent 的路径（readOnly 违规证据）。
    paths: new Set(),
    at: Date.now(),
  })
  // 漏掉的 post-execute 会让这张表慢慢长大：超过上限按插入顺序丢最旧的几条
  // （丢掉的后果只是那一次不释放 —— 由 TTL / 判活兜底）。
  if (bag.scopeActive.size > 256) {
    for (const staleKey of [...bag.scopeActive.keys()].slice(0, 64)) bag.scopeActive.delete(staleKey)
  }
}

/** 找回「这次调用」的登记（先按 callId，兜底按 sessionId）。 */
function findActiveCall(bag, execOrActor) {
  const callId = callKeyOf(execOrActor)
  if (callId !== undefined) {
    const hit = bag.scopeActive.get(`c:${callId}`)
    if (hit !== undefined) return hit
  }
  const sessionId = sessionIdOf(execOrActor)
  if (sessionId === undefined) return undefined
  for (const entry of bag.scopeActive.values()) {
    if (entry?.sessionId === sessionId) return entry
  }
  return undefined
}

/**
 * 在工具结果正文里追加一行（readOnly 违规报警）。
 *
 * 为什么要「尽力而为」：`tools/post-execute` 是瀑布，第二个参数是宿主交给监听的
 * **结果对象**（`{ content: [...] }` 形状）。改写它的 `content` 是唯一能让这行字出现在
 * 模型上下文里的通道；形状认不出来时**只记账 + warn**，绝不改瀑布的返回值
 * （改了返回值等于伪造宿主的 result，风险比少一行提示大得多）。
 *
 * @returns 是否真的追加成功。
 */
function appendToolResultText(result, text, warn = () => {}) {
  try {
    if (result === null || typeof result !== 'object') throw new Error('result is not an object')
    if (Array.isArray(result.content)) {
      try {
        result.content.push({ type: 'text', text })
        return true
      } catch {
        // Host 0.3.0-rc.4 freezes the write tool's result content array; replace the whole
        // array instead of pushing (same notice, same "only report, never block" policy).
        result.content = [...result.content, { type: 'text', text }]
        return true
      }
    }
    if (typeof result.content === 'string') {
      result.content = `${result.content}\n${text}`
      return true
    }
    if (typeof result.text === 'string') {
      result.text = `${result.text}\n${text}`
      return true
    }
    throw new Error('unrecognized tool result shape')
  } catch {
    // Host 0.3.0-rc.4 can freeze the result object; the caller then attaches the same
    // notice through the tools/post-execute accept decision instead.
    return false
  }
}

/**
 * 只读 shell 命令影子观察（2026-12-18 q20）：只记录不参与判定。
 * 不记录命令全文（可能含 token/密钥）；只留有限条数的 tool/shell/reason 样本。
 */
function noteReadCommandShadow(stats, verdict, tool, warn) {
  try {
    if (typeof stats.readCommandShadowed !== 'number') stats.readCommandShadowed = 0
    stats.readCommandShadowed += 1
    if (!Array.isArray(stats.readCommandShadowReasons)) stats.readCommandShadowReasons = []
    if (stats.readCommandShadowReasons.length < 16) {
      stats.readCommandShadowReasons.push({
        at: Date.now(),
        tool: String(tool).slice(0, 40),
        shell: typeof verdict?.shell === 'string' ? verdict.shell : null,
        reason: String(verdict?.reason ?? 'unknown').slice(0, 80),
        readCandidate: verdict?.readCandidate === true,
      })
    }
    if (typeof stats.readCommandShadowLogs !== 'number') stats.readCommandShadowLogs = 0
    if (stats.readCommandShadowLogs < 8) {
      stats.readCommandShadowLogs += 1
      warn(
        `read-command shadow (${String(verdict?.reason ?? 'unknown')}): tool=${String(tool)} ` +
          `shell=${String(verdict?.shell ?? '?')} candidate=${verdict?.readCandidate === true}`,
      )
    }
  } catch {
    // 诊断失败绝不影响闸门。
  }
}

// ── q20（2026-12-18）：受控工人的 shell/scope 提示（只改描述与提示，不改任何放行判定）──

/** pwsh 工具描述前缀（仅对受控且可用 blackpig_scope 的工人）。 */
const SHELL_DESC_PREFIX = 'With 1 worker pwsh needs no declaration. When 2+ workers are active: blackpig_scope first for non-exempt shell: readOnly:true for reads, paths/dirs for writes; omitted uses = unlimited; re-declare next turn or when uses run out. '

/** 工人开场提示（runtime-context snapshot；只提示，不改宿主安装文件、不改工具面与守卫）。 */
const SHELL_OPENING_HINT = 'With 1 worker pwsh needs no declaration. When 2+ workers are active: call blackpig_scope before a non-exempt pwsh call (omitted uses = unlimited; re-declare next turn or when uses run out).'

/** 工人开场快照名 / 顺序（独立快照位，避免重复）。 */
const SHELL_OPENING_CONTEXT_NAME = 'blackpig-scope-shell-hint'
const SHELL_OPENING_CONTEXT_ORDER = 1015

/**
 * 宿主 runtime-context 的 CLEARED 用户消息（见 dsh-agent-loop/runtime-context.ts：
 * sections 为空数组时发出，正文为 "Current runtime context: none..."）。
 * 以结构化标识识别，不依赖正文文案：
 * source.kind='runtime-context' + form='snapshot' + sections=[]。
 */
function isRuntimeContextClearedEvent(event) {
  const source = event?.data?.source
  return source?.kind === 'runtime-context' &&
    source.form === 'snapshot' &&
    Array.isArray(source.sections) &&
    source.sections.length === 0
}

/**
 * 开场提示「只投一次」判定：当前可见面里已有同名 section 且 text 精确等于当前文案。
 * runtime-context 的 CLEARED 空快照只说明「当前快照为空」，历史提示节点仍在 surface 上可见，
 * 不得据此判为被清掉（否则每步重投）；只有节点真的被压缩/替换移走才重投。
 * 按 surface 顺序扫描，不要求「最新快照包含它」——兄弟 section 变化产生新快照时旧节点仍在，
 * 仍视为可见，避免每两步重投振荡。
 */
function shellOpeningHintVisible(agent, text) {
  if (typeof text !== 'string' || text === '') return false
  let session
  try { session = agent?.session } catch { return false }
  const nodes = session?.surface?.nodes
  if (nodes === undefined || nodes === null || typeof session?.eventAt !== 'function') return false
  let visible = false
  let checked = 0
  for (const seq of nodes) {
    if (checked++ >= 4000) break
    let event
    try { event = session.eventAt(seq) } catch { continue }
    if (event === null || typeof event !== 'object') continue
    if (isRuntimeContextClearedEvent(event)) continue
    if (event.type !== 'user/message') continue
    const source = event.data?.source
    if (source?.kind !== 'runtime-context' || !Array.isArray(source.sections)) continue
    for (const section of source.sections) {
      if (section?.name === SHELL_OPENING_CONTEXT_NAME && section?.text === text) {
        visible = true
        break
      }
    }
  }
  return visible
}

/**
 * 给受控且可用 `blackpig_scope` 的工人：
 *   ① 在 agent 自己的 scope 注册一份 **pwsh 影子定义**（描述开头加 SHELL_DESC_PREFIX，
 *      execute/参数等全部原样照抄宿主定义；只改模型看到的描述，不改执行、不改守卫）；
 *   ② 在 agent 自己的 scope 注册一个可撤回 runtime-context 快照（SHELL_OPENING_HINT）。
 * 只在确证黑猪树（非根）且工具面含 `blackpig_scope` 的 agent 上生效；普通会话、根协调者
 * 一律不注入。失败只 warn，不影响闸门。
 */
function installWorkerShellHints(ctx, warn) {
  const installed = new WeakSet()
  const disposers = new Map()

  const isControlledWorker = (agent) => {
    try {
      if (isBlackpigTree(ctx, { agent }) !== true) return false
      return toolSurfaceHas(agent, SCOPE_TOOL_NAME) === true
    } catch {
      return false
    }
  }

  const install = (agent) => {
    if (agent === null || typeof agent !== 'object' || installed.has(agent)) return
    if (!isControlledWorker(agent)) return
    installed.add(agent)
    const cleanups = []

    // ① pwsh 描述前缀：在 agent 自己的 scope 注册影子定义（只在原工具可见时才有意义）。
    try {
      const toolsService = typeof ctx.get === 'function' ? ctx.get('tools') : undefined
      const agentTools = agent?.ctx?.tools
      const hasPwsh = toolSurfaceHas(agent, 'pwsh') === true
      if (hasPwsh && toolsService !== undefined && typeof toolsService.get === 'function' &&
          agentTools !== undefined && typeof agentTools.register === 'function') {
        const original = toolsService.get('pwsh', agent)
        if (original !== undefined && original !== null && typeof original.description === 'string' &&
            !original.description.startsWith(SHELL_DESC_PREFIX)) {
          const shadow = { ...original, description: SHELL_DESC_PREFIX + original.description }
          const dispose = agentTools.register(shadow)
          if (typeof dispose === 'function') cleanups.push(dispose)
        }
      }
    } catch (error) {
      try { warn(`installing the pwsh description hint failed: ${error instanceof Error ? error.message : String(error)}`) } catch { /* ignore */ }
    }

    // ② 开场提示：可撤回 runtime-context 快照；text() 每次组装现判条件，空串即撤下。
    try {
      const scope = agent?.ctx
      if (scope !== undefined && scope !== null && typeof scope.inject === 'function') {
        const fiber = scope.inject(['systemPrompt'], (agentScope) => {
          agentScope.systemPrompt.context({
            name: SHELL_OPENING_CONTEXT_NAME,
            order: SHELL_OPENING_CONTEXT_ORDER,
            required: true,
            interpolate: false,
            text: () => (
              isControlledWorker(agent) &&
              !shellOpeningHintVisible(agent, SHELL_OPENING_HINT)
                ? SHELL_OPENING_HINT
                : ''
            ),
          })
        })
        if (fiber !== undefined) cleanups.push(() => { try { fiber?.dispose?.() } catch { /* ignore */ } })
      }
    } catch (error) {
      try { warn(`installing the worker shell opening hint failed: ${error instanceof Error ? error.message : String(error)}`) } catch { /* ignore */ }
    }

    disposers.set(agent, () => {
      for (const fn of cleanups) {
        try { fn() } catch { /* ignore */ }
      }
    })
  }

  const uninstall = (agent) => {
    const fn = disposers.get(agent)
    disposers.delete(agent)
    try { fn?.() } catch { /* ignore */ }
    try { installed.delete(agent) } catch { /* ignore */ }
  }

  // 启动回填 + agent/created 安装（agent/created 只对 apply 之后创建的会话发）。
  try {
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    for (const agent of agents?.list?.() ?? []) install(agent)
  } catch { /* 回填失败不影响 */ }
  try {
    ctx.on('agent/created', (payload) => {
      try { install(payload?.agent) } catch (error) {
        try { warn(`installing worker shell hints on agent/created failed: ${error instanceof Error ? error.message : String(error)}`) } catch { /* ignore */ }
      }
    })
  } catch { /* 订阅失败不影响 */ }
  try {
    ctx.on('agent/pre-step', async (payload, next) => {
      try { install(payload?.agent) } catch { /* ignore */ }
      return typeof next === 'function' ? await next() : undefined
    }, { prepend: true })
  } catch { /* 订阅失败不影响 */ }
  try {
    ctx.on('agent/disposed', (payload) => {
      try { uninstall(payload?.agent) } catch { /* ignore */ }
    })
  } catch { /* 订阅失败不影响 */ }
  try {
    // 切模式事件：立刻撤下该会话的影子描述/开场提示（切回黑猪由 pre-step 重装）。
    ctx.on('agent-preset/selected', (payload) => {
      const sessionId = typeof payload === 'string'
        ? payload
        : (typeof payload?.sessionId === 'string' ? payload.sessionId
          : (typeof payload?.id === 'string' ? payload.id
            : (typeof payload?.session?.id === 'string' ? payload.session.id : '')))
      if (sessionId === '') return
      for (const agent of [...disposers.keys()]) {
        let id = ''
        try { id = agent?.session?.id ?? agent?.id ?? '' } catch { id = '' }
        if (id === sessionId) { try { uninstall(agent) } catch { /* ignore */ } }
      }
    })
  } catch { /* 订阅失败不影响 */ }
}

/**
 * 装上 `blackpig_scope`：工具 + 声明闸 + 目录锁 + 释放 + readOnly 违规证据 + 可见性。
 *
 * 只在 `config.shellOnly === true` 的**根层实例**装（与锁表同一实例）：preset 作用域收不到
 * 别的会话的 `tools/pre-execute`，装在 preset 里就只能看见自己的工人。
 *
 * ⚠️ 工具注册失败 ⇒ **整道闸关掉**并 warn：没有声明工具，任何工人都不可能拿到票，
 * 「无票即拒」会把黑猪树里所有写类调用焊死 —— 那比「这一版没有闸」糟得多。
 *
 * @param ctx - profile 根层插件上下文。
 * @param warn - 日志通道（已带 `blackpig-shell-guard:` 前缀）。
 * @param ttlMs - 目录锁的超时逃生口阈值（= 旧 shell claim TTL）。
 */
function installScopeGate(ctx, warn, ttlMs) {
  const bag = state()
  const declTtlMs = resolveScopeDeclTtlMs()
  if (!registerScopeTool(ctx, warn, declTtlMs)) {
    try {
      warn(
        `"${SCOPE_TOOL_NAME}" could NOT be registered: NO LOCK protects writes in this process. ` +
          'The directory-scope gate is OFF and there is no tree-level fallback, so every write call runs ' +
          'unprotected (no per-tree serialization, no per-directory exclusion) until the tool registers. ' +
          'The underlying reason is the line logged just above this one.',
      )
    } catch {
      // 日志不可用不影响决定。
    }
    return
  }

  // ── ⓪.3 可见性：确证非黑猪的代理把 `blackpig_scope` 从工具面摘掉 ──
  //
  // 只处理 verdict === 'no'。`'unknown'` 一律不动。摘除必须可逆：树判定之后变回
  // 黑猪（composedPreset / 工具面来源只缓存短 TTL）时先把限制撤掉，闸门才能看到工具；
  // 撤不掉就保持加闸（fail-closed），不把「被我们摘掉」当成「本来就没有」。
  const hides = new Map()
  // 工具面不可读时的协调者通知：按根会话限流（同一根会话 60s 内最多一条），失败不抛。
  const surfaceNoticeAt = new Map()
  const SCOPE_SURFACE_NOTICE_COOLDOWN_MS = 60000
  const scopeUnreadableNoticeMessage = () => {
    let id
    try {
      id = globalThis.crypto?.randomUUID?.()
    } catch {
      id = undefined
    }
    if (typeof id !== 'string' || id === '') id = `bp-scope-guard-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
    return {
      id,
      role: 'user',
      content: [
        {
          type: 'text',
          text: '[SCOPE-GUARD] 工具面不可读（重试后仍失败），scope 闸本次跳过放行；请提醒用户。',
        },
      ],
      source: { kind: 'blackpig-file-guard', form: 'notice' },
    }
  }
  const notifySurfaceUnreadable = (exec) => {
    try {
      const rootId = shellRootOf(exec) ?? sessionIdOf(exec)
      if (typeof rootId !== 'string' || rootId === '') return false
      const now = Date.now()
      const last = surfaceNoticeAt.get(rootId)
      if (typeof last === 'number' && now - last < SCOPE_SURFACE_NOTICE_COOLDOWN_MS) return false
      const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
      const rootAgent = agents?.get?.(rootId)
      if (rootAgent === undefined || rootAgent === null || typeof rootAgent.followup !== 'function') return false
      rootAgent.followup(scopeUnreadableNoticeMessage())
      surfaceNoticeAt.set(rootId, now)
      return true
    } catch (error) {
      try {
        warn(
          'could not notify the coordinator that the scope gate skipped an unreadable tool surface: ' +
            (error instanceof Error ? error.message : String(error)),
        )
      } catch { /* 通知失败不影响放行 */ }
      return false
    }
  }
  const hideFrom = (agent) => {
    try {
      if (agent === null || typeof agent !== 'object') return
      if (hides.has(agent)) return
      if (treeVerdictOf(ctx, agent) !== 'no') return
      const tools = agent?.ctx?.tools
      if (tools === undefined || tools === null || typeof tools.restrict !== 'function') return
      const dispose = tools.restrict({ deny: [SCOPE_TOOL_NAME] })
      hides.set(agent, typeof dispose === 'function' ? dispose : undefined)
    } catch (error) {
      try {
        warn(
          `could not withhold "${SCOPE_TOOL_NAME}" from a non-blackpig session; it stays on that tool surface ` +
            '(the gate does not apply there, so it is inert). Underlying error: ' +
            (error instanceof Error ? error.message : String(error)),
        )
      } catch {
        // 同上。
      }
    }
  }
  const restoreHidden = (agent) => {
    if (!hides.has(agent)) return false
    const dispose = hides.get(agent)
    if (typeof dispose !== 'function') return false
    try {
      dispose()
    } catch (error) {
      try {
        warn(
          `could not restore "${SCOPE_TOOL_NAME}" on a session whose tree verdict is blackpig again; ` +
            'the declaration gate stays applied (fail-closed). Underlying error: ' +
            (error instanceof Error ? error.message : String(error)),
        )
      } catch {
        // 同上。
      }
      return false
    }
    hides.delete(agent)
    return true
  }

  // ── ⓪ 回合号观察：agent/pre-step 载荷里的 turn 是「本回合」的权威坐标 ──
  //
  // 声明票记下开票时的 turn；换回合（或 agent 已不在 running 的终态）即作废。
  // 这里只观察并记下 turn，然后原样 return next()（瀑布契约，不能吞掉下游决策）。
  // 根层实例能收到所有 agent 的 pre-step；收不到时还有 agentTurnStateOf + 兜底 TTL。
  try {
    ctx.on('agent/pre-step', async (payload, next) => {
      try {
        const id = agentSessionIdOf(payload?.agent)
        const turn = payload?.turn
        if (id !== undefined && typeof turn === 'number' && Number.isFinite(turn)) {
          // 任何与当前 turn 对不上的票一律作废：包括「开票时没记录到 turn」的票
          // （插件中途加载等极端时序）——宁可让模型补一次声明，也不让它跨回合存活。
          const pending = bag.scopePending.get(id)
          if (Array.isArray(pending)) {
            const kept = pending.filter((decl) => decl?.turn === turn)
            if (kept.length === 0) bag.scopePending.delete(id)
            else if (kept.length !== pending.length) bag.scopePending.set(id, kept)
          } else if (pending !== undefined && pending.turn !== turn) {
            bag.scopePending.delete(id)
          }
          bag.scopeTurn.set(id, turn)
        }
      } catch {
        // 观察失败只影响回合号判据；还有 ended + 兜底 TTL。
      }
      return typeof next === 'function' ? await next() : undefined
    }, { prepend: true })
  } catch (error) {
    try {
      warn(`could not subscribe to agent/pre-step for the scope turn boundary: ${error instanceof Error ? error.message : String(error)}`)
    } catch {
      // 同上。
    }
  }

  // ── ① 声明闸 + 目录锁（命令执行前）──
  //
  // 判定顺序是硬要求（每一条都在省开销或决定安全方向）：
  //   1. 名字不是非空字符串 ⇒ 放行（不是工具调用）。
  //   2. **豁免表**（Set.has，最便宜）⇒ 放行。读类工具在**所有**会话里占绝大多数，
  //      这一步先挡掉它们，别的会话付的代价就是一次哈希查找。
  //   3. **非黑猪树 ⇒ 最前面短路 `return next()`**：判据见 {@link treeVerdictOf}，
  //      判不出来（'unknown'）同样放行 —— 绝不把别人的会话拦下来。
  //   4. **单 worker（solo）⇒ 直接放行**：每次现算同树 running worker 数，只有 1 个
  //      （除自己与根外没有 running worker）时所有写操作（write/edit/apply_patch/
  //      delete/pwsh）不取票、不占锁、不记账。判不出来（unknown）继续走下面。
  //   5. 只读 shell 命令 ⇒ 免票（2+ worker 亦然，判定在取票之前）。
  //   6. 有票 ⇒ 取用（票必须在这之后才取，否则一次免票调用会偷走票）。
  //   7. 无票 ⇒ 路径可推导的 write/edit/apply_patch 自动声明，`pwsh` 等 ⇒ `scope-required`。
  //   8. `readOnly` ⇒ 只登记「这次调用在飞」，不占目录。
  //   9. `paths`/`dirs` ⇒ 一次全占（冲突抛 `scope-conflict`）。
  try {
    ctx.on('tools/pre-execute', async (exec, next) => {
      if (typeof next !== 'function') return undefined
      let tool
      try {
        tool = exec?.name
      } catch {
        tool = undefined
      }
      if (typeof tool !== 'string' || tool === '') return next()
      // 2. 豁免表（比下面的爬树判据便宜得多，且对任何会话早退）。
      if (SCOPE_EXEMPT.has(tool)) return next()
      // 3. 非黑猪树：一点开销都不加（缓存命中是一次 Map 查找）。
      let treeVerdict = 'unknown'
      try {
        treeVerdict = treeVerdictOf(ctx, exec?.agent)
      } catch {
        treeVerdict = 'unknown'
      }
      // 3.1 缓存过期后重判成 'no' 时补摘 `blackpig_scope`（只在确证非黑猪时摘）。
      if (treeVerdict === 'no') {
        try { hideFrom(exec?.agent) } catch { /* 摘不掉最多少一个名字，不影响闸门 */ }
      }
      if (treeVerdict !== 'yes') return next()
      // 3.5 自保：工具面里真有声明工具才加闸（看不到 ⇒ 它无法声明，加闸等于全拒）。
      // 树判定变回黑猪时先把本模块摘掉的 `blackpig_scope` 恢复；恢复不回来就走
      // selfHidden 的 fail-closed 分支，别把「我们自己摘的」当成「本来就没有」。
      if (hides.has(exec?.agent)) restoreHidden(exec?.agent)
      if (
        !scopeToolReachable(exec?.agent, warn, {
          selfHidden: hides.has(exec?.agent),
          onUnreadable: () => notifySurfaceUnreadable(exec),
        })
      ) return next()
      let consumed
      try {
        const self = sessionIdOf(exec)
        if (self === undefined) return next() // 没有身份就没有票可用：放行且不登记
        const stats = bag.scopeStats
        // 3.6 q141：单子代理时所有写操作放行（不取票、不占锁、不调 scope、不记账）。
        // 每次现算：同树内除自己与根外没有 running worker 才算 solo；agents/status 形状
        // 读不到 ⇒ 'unknown'，照常走下方闸门（fail-closed）。
        if (soloWriteVerdict(ctx, exec, self) === 'solo') return await next()
        // 2026-12-18 q20：只读 shell 命令（pwsh/cmd）逐命令判定，安全者免手动票；
        // 判定不了/未实测/有风险者只记影子（kind === 'shadow'）并继续走原票闸。
        // 必须在 takeScopeDeclaration 之前：豁免调用不消耗票、不占目录锁。
        if (READ_COMMAND_TOOL_NAMES.has(tool)) {
          let verdict
          try {
            verdict = classifyReadShellCommand({
              tool,
              args: exec?.arguments,
              platform: process.platform,
            })
          } catch {
            verdict = { kind: 'shadow', shell: null, reason: 'classifier-error', readCandidate: true }
          }
          if (verdict.kind === 'exempt') {
            if (typeof stats.readCommandExempt !== 'number') stats.readCommandExempt = 0
            stats.readCommandExempt += 1
            return await next()
          }
          if (verdict.kind === 'shadow') noteReadCommandShadow(stats, verdict, tool, warn)
        }
        // R3：只有工具的参数里真能推出目标（write/edit/apply_patch）时才允许在多票里按 FIFO 取用；
        // shell/pwsh 不猜路径 ⇒ canDeriveTargets=false，多票时 takeScopeDeclaration 会拒 SCOPE_AMBIGUOUS。
        const cwdKey = sessionCwdKey(exec)
        const canDeriveTargets = autoScopeTargetsFromArgs(tool, exec?.arguments, cwdKey).length > 0
        let decl = takeScopeDeclaration(ctx, bag, self, declTtlMs, canDeriveTargets)
        if (decl === undefined) {
          // 2026-12-15：没有手动票 ⇒ 若工具在 AUTO_SCOPE_TOOLS 名单里，从它的路径参数自动推出文件目标。
          // 名单外（含 pwsh）或取不到路径 ⇒ 仍按原逻辑拒绝 scope-required（所以 pwsh 仍要手动声明）。
          try {
            decl = autoScopeDeclaration(exec, tool, self, warn)
          } catch (error) {
            if (error instanceof FsError && error.code === SCOPE_TOO_WIDE) stats.refusedTooWide += 1
            throw error
          }
          if (decl === undefined) {
            stats.refusedRequired += 1
            throw new FsError(scopeRequiredMessage(tool), SCOPE_REQUIRED)
          }
        }
        consumed = {
          sessionId: self,
          ticketId: decl.ticketId,
          declarationId: typeof decl.declarationId === 'string' ? decl.declarationId : decl.ticketId,
        }
        if (decl.readOnly === true) {
          rememberActiveCall(bag, exec, self, decl)
          return await next()
        }
        acquireScopeDirs(ctx, bag, exec, self, decl, ttlMs, warn)
        rememberActiveCall(bag, exec, self, decl)
        return await next()
      } catch (error) {
        // R2（2026-12-17 真宿主实证）：下游 pre-execute 抛错后宿主**不会**为这次调用发
        // post-execute，claim 会泄漏到 TTL/判死逃生。这里在异常向上传播前**主动释放本次
        // 刚取的票**（releaseScopeTicket 按 ticketId 幂等，后续若有 post-execute 再释放无害）。
        // 只对「错误会继续传播」的分支释放；放行分支（无票可退）不改。
        const isOurRefusal = error instanceof FsError
        let active = undefined
        try { active = findActiveCall(bag, exec) } catch { /* 读不到不阻塞释放 */ }
        if (active !== undefined) {
          try {
            bag.scopeActive.delete(active.key)
            releaseScopeTicket(bag, active.ticketId)
          } catch (releaseError) {
            try { warn('releasing the scope claim after a downstream pre-execute failure threw: ' + (releaseError?.message ?? String(releaseError))) } catch { /* ignore */ }
          }
        }
        // pre-execute 抛错 ⇒ 调用没有真正执行（本闸自拒或下游 pre-execute 失败）：
        // 把这次 takeScopeDeclaration 扣掉的 uses 退回去。按本次 use ticket 幂等。
        if (consumed !== undefined) {
          try {
            refundScopeUse(bag, consumed.sessionId, consumed.ticketId, consumed.declarationId)
          } catch (refundError) {
            try { warn('refunding the scope use after a pre-execute failure threw: ' + (refundError?.message ?? String(refundError))) } catch { /* ignore */ }
          }
        }
        if (isOurRefusal) throw error
        // 非本模块异常：保留「warn + 放行」的既语义（不重复 next —— 下游已经抛错时再 next
        // 会把错误吞成「放行」，与调用方看到的结果不一致）；直接把错误抛给宿主。
        try {
          const stats = bag.scopeStats
          stats.lastError = error instanceof Error ? (error.stack ?? error.message) : String(error)
          warn(
            'the blackpig_scope gate saw a downstream failure; the call is NOT allowed by this gate. ' +
              'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
          )
        } catch { /* warn 不可用不影响抛错 */ }
        throw error
      }
    }, { prepend: true })
  } catch (error) {
    try {
      warn(`could not subscribe to tools/pre-execute for the scope gate: ${error instanceof Error ? error.message : String(error)}`)
    } catch {
      // 同上。
    }
  }

  // ── ② 命令结束立即释放（**不等回合结束**）──
  //
  // `tools/post-execute` 一到就删掉该票的全部 claim 与心跳。三种结束形态一视同仁：
  // 正常返回、工具报错、以及 `pwsh` 的 `kind: 'promoted'`（转后台 job）—— 转后台同样算
  // 「这条命令的同步阶段结束了」，按 spec 释放（后台 job 的后续写入不再由本闸跟踪）。
  //
  // 瀑布契约：**先 `await next()` 再加工**（`next()` 至多一次），否则会把下游结果吞掉。
  try {
    ctx.on('tools/post-execute', async (exec, result, next) => {
      let decision
      try {
        decision = await next()
      } catch (error) {
        // 下游抛错：这次调用结束了，claim 必须还回去（否则最长挂到 TTL）；
        // post-execute 抛错路径同时把这次 uses 退 +1（按 use ticket 幂等）。
        let entry
        try {
          entry = findActiveCall(bag, exec)
          if (entry !== undefined) {
            bag.scopeActive.delete(entry.key)
            releaseScopeTicket(bag, entry.ticketId)
          }
        } catch {
          // 释放失败不影响把原错误抛回调用方。
        }
        if (entry !== undefined) {
          try {
            refundScopeUse(bag, entry.sessionId, entry.ticketId, entry.declarationId)
          } catch (refundError) {
            try {
              warn(
                'refunding the scope use after a tools/post-execute failure threw: ' +
                  (refundError?.message ?? String(refundError)),
              )
            } catch { /* ignore */ }
          }
        }
        throw error
      }
      try {
        const entry = findActiveCall(bag, exec)
        if (entry === undefined) return decision
        bag.scopeActive.delete(entry.key)
        releaseScopeTicket(bag, entry.ticketId)
        // 调用成功结束（含工具返回 error 结果）：不退 uses；把已耗尽且没有在飞使用的
        // 墓碑从 scopePending 摘掉。
        pruneExhaustedScopeDeclarations(bag, entry.sessionId)
        // ── readOnly 违规：只报警，不惩罚、不拒绝后续调用 ──
        if (entry.readOnly === true && entry.paths.size > 0) {
          const stats = bag.scopeStats
          stats.readOnlyViolations += 1
          const changed = [...entry.paths][0]
          const line = `${READONLY_VIOLATION_TAG} you declared readOnly, but this call changed a file (${changed}). ` +
            'The declaration was false. Declare the directories this call writes next time.'
          const appended = appendToolResultText(result, line, warn)
          // 冻结的结果对象不能原地改：通过 post-execute 的 accept decision 把同一句提示
          // 交回宿主（只报告，不拒绝、不改变工具结果成败）。
          if (!appended) {
            const base = Array.isArray(result.content)
              ? result.content
              : (typeof result.content === 'string' ? [{ type: 'text', text: result.content }] : [])
            return { ...(decision ?? {}), kind: 'accept', content: [...base, { type: 'text', text: line }] }
          }
        }
      } catch (error) {
        try {
          warn(
            'releasing the blackpig_scope claim in tools/post-execute threw; the tool result is passed through unchanged. ' +
              'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
          )
        } catch {
          // 同上。
        }
      }
      return decision
    })
  } catch (error) {
    try {
      warn(`could not subscribe to tools/post-execute for the scope gate: ${error instanceof Error ? error.message : String(error)}`)
    } catch {
      // 同上。
    }
  }

  // ── ③ readOnly 违规的**证据**：写类 intent 响过就算「改了文件」──
  //
  // 只记录、绝不改瀑布结果（`return next()` 原样交回）。这三条 intent 覆盖 write /
  // edit / apply_patch / delete 全部落盘路径，与文件 claim 用的是同一组事件。
  for (const event of ['fs/write-intent', 'fs/edit-intent', 'fs/delete-intent']) {
    try {
      ctx.on(event, async (target, actor, next) => {
        try {
          const entry = findActiveCall(bag, actor)
          if (entry !== undefined && entry.readOnly === true) {
            const changed = target?.displayPath ?? target?.targetKey
            if (typeof changed === 'string' && changed !== '') entry.paths.add(changed)
          }
        } catch {
          // 记录证据失败绝不影响这次写入。
        }
        return next()
      })
    } catch (error) {
      try {
        warn(`could not subscribe to ${event} for readOnly evidence: ${error instanceof Error ? error.message : String(error)}`)
      } catch {
        // 同上。
      }
    }
  }

  // ── ④ 可见性订阅：确证非黑猪的代理把 `blackpig_scope` 从工具面摘掉 ──
  //
  // 只处理 verdict === 'no'。`'unknown'` 一律不动：猜错方向的代价不对称 ——
  // 把一个黑猪工人误判成非黑猪并摘掉工具，它就拿不到票，而「无票即拒」会让它的
  // 每一次写类调用都被拒（死锁）；反过来只是工具面多一个用不上的名字。
  try {
    ctx.on('agent/created', (payload) => {
      try {
        hideFrom(payload?.agent)
      } catch {
        // 摘不掉最多少一个名字，不影响闸门。
      }
    })
  } catch (error) {
    try {
      warn(`could not subscribe to agent/created for scope visibility: ${error instanceof Error ? error.message : String(error)}`)
    } catch {
      // 同上。
    }
  }
  // 启动回填：`agent/created` 只对 apply 之后创建的会话发（同本文件快照位那段的教训）。
  try {
    const agentsAtApply = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    for (const agent of agentsAtApply?.list?.() ?? []) hideFrom(agent)
  } catch {
    // 回填失败只影响「重启后已存在的会话仍能看到工具」（无害）。
  }

  // ── ⑤ 会话消失时把它持有的 claim / 票 / 在飞登记全部清掉 ──
  try {
    ctx.on('agent/disposed', (payload) => {
      try {
        const agent = payload?.agent
        const id = agentSessionIdOf(agent)
        // 摘工具的 disposer 一并回收。
        if (hides.has(agent)) {
          try {
            hides.get(agent)?.()
          } catch {
            // 回收失败最多留一层限制，会话已经没了。
          }
          hides.delete(agent)
        }
        if (id === undefined) return
        clearTreeVerdictForSession(id)
        bag.scopePending.delete(id)
        bag.scopeTurn.delete(id)
        for (const [key, claim] of [...bag.scope]) {
          if (claim?.ownerSessionId === id) {
            bag.scope.delete(key)
            stopScopeHeartbeat(bag, claim.ticketId)
          }
        }
        for (const [key, entry] of [...bag.scopeActive]) {
          if (entry?.sessionId === id) bag.scopeActive.delete(key)
        }
      } catch {
        // 清理失败由 TTL / 判活兜底。
      }
    })
  } catch (error) {
    try {
      warn(`could not subscribe to agent/disposed for scope cleanup: ${error instanceof Error ? error.message : String(error)}`)
    } catch {
      // 同上。
    }
  }

  // ── ⑥ 卸载清理（HMR / scope 拆除）：claim、票、心跳一起清 ──
  try {
    ctx.effect(
      () => () => {
        try {
          for (const ticketId of [...bag.scopeTimers.keys()]) stopScopeHeartbeat(bag, ticketId)
          bag.scope.clear()
          bag.scopePending.clear()
          bag.scopeTurn.clear()
          bag.scopeActive.clear()
          clearTreeVerdictCache()
          for (const agent of [...hides.keys()]) {
            try {
              hides.get(agent)?.()
            } catch {
              // 单个 disposer 失败不影响其余清理。
            }
          }
          hides.clear()
          surfaceNoticeAt.clear()
        } catch {
          // 卸载清理失败不影响进程退出。
        }
      },
      'blackpig-file-guard scope teardown',
    )
  } catch {
    // effect 不可用时不清理（进程退出即消失）。
  }
}

export function apply(ctx, config) {
  if (config?.enabled === false) return

  // shell-only 挂载：profile 根层实例只注册 blackpig_scope 目录锁（不带 preset 标签，能收到所有 agent 的 pre-execute）。
  if (config?.shellOnly === true) {
    const shellWarn = (message) => {
      const line = `blackpig-shell-guard: ${message}`
      // 双通道（与 blackpig-msg-ack 同款）：`ctx.logger` 在运行期**不接任何 stdout
      // exporter**（`dsh-app-boot` 的 exporter 只在启动阶段收集 warn/error），所以只写
      // `ctx.logger.warn` 等于把这条 warn 丢进内存 buffer —— 实测 TTL 逃生口触发时
      // 宿主日志里一个字都没有。console 那一路才是人真的能看到的那一路。
      try {
        ctx.logger?.warn?.(line)
      } catch {
        // 日志不可用不影响互斥。
      }
      try {
        console.warn(line)
      } catch {
        // 同上：console 不可用也不影响互斥。
      }
    }
    // TTL 在 apply 时解析一次（环境变量 `DSH_BLACKPIG_SHELL_CLAIM_TTL_MS`，下限 30 s）。
    const shellTtlMs = resolveShellClaimTtlMs()
    // 目录级声明闸 + 目录锁（2026-12-14 起实际生效的那一层）。**必须与锁表同一实例**：
    // preset 作用域收不到别的会话的 `tools/pre-execute`，装在那里只能看见自己的工人。
    //
    // ⚠️ **必须等 `tools` 服务就绪再装**（2026-12-14 修）。早先直接在 `apply()` 里
    // `ctx.get('tools')`，而 Cordis 的激活是「服务可用性驱动」、与 patch 行序无关
    // （基础 bundle 的 cordis.patch.yml 头注释原话：Row order carries no load semantics），
    // 所以一个**没有声明依赖**的插件会在 profile patch 应用的那一刻立即激活 —— 那时
    // tools 服务的提供方还没 provide，`ctx.get('tools')` 返回
    // `undefined`，注册必然失败（离线真宿主实测日志：`ctx.get('tools') -> undefined`）。
    //
    // 修法用 Cordis 的**声明式**等待：`ctx.inject(deps, cb)` 就是
    // `ctx.plugin({ inject, apply })` 的简写，宿主保证依赖就绪后才回调 —— 任意机器、
    // 任意 bundle 组合、任意加载顺序都成立，没有 sleep、没有重试、没有本机假设。
    // 不用模块级 `export const inject = ['tools']` 的原因：那会把同模块里**与 tools
    // 无关**的文件 claim 守卫（`fs/write-intent` 等）也一起挂起 —— 在没挂 tools 服务的
    // 宿主上会连文件 claim 一起消失，是净退步；这里只让「目录锁」这一层等它。
    // 兼容兜底：宿主若没有 `ctx.inject`（非 Cordis 的测试壳 / 更老的宿主），退回「当场
    // 注册」。这一路不是给本机用的时序 hack —— 它只在**没有**声明式等待 API 时才走，
    // 且 `registerScopeTool()` 的失败诊断照常输出。
    if (typeof ctx?.inject === 'function') {
      try {
        ctx.inject(['tools'], (scopeCtx) => {
          installScopeGate(scopeCtx, shellWarn, shellTtlMs)
          installWorkerShellHints(scopeCtx, shellWarn)
        })
      } catch (error) {
        shellWarn(
          'could not wait for the "tools" service; falling back to immediate registration: ' +
            (error instanceof Error ? error.message : String(error)),
        )
        installScopeGate(ctx, shellWarn, shellTtlMs)
        installWorkerShellHints(ctx, shellWarn)
      }
    } else {
      installScopeGate(ctx, shellWarn, shellTtlMs)
      installWorkerShellHints(ctx, shellWarn)
    }
    return
  }

  const warn = (message) => {
    try {
      ctx.logger?.warn?.(`blackpig-file-guard: ${message}`)
    } catch {
      // 日志通道不可用不能反过来炸掉写入语义（同 guard-v10 的 logError 取向）。
    }
  }

  const ttlMs = resolveTtl(config)

  // ── stale 守卫的可用性与计数器 ──
  // `fs` 服务取不到 ⇒ 整个 stale 机制静默停用并 warn **一次**（不刷屏），
  // 且**不**影响 claim 守卫（两者互不依赖）。
  let staleEnabled = config?.staleGuard !== false
  // 旧版本写（回退覆盖）单独一层开关：默认开启；`false` 只关这一层，
  // 不影响上面的指纹闸 / claim 守卫。严格模式 —— 没有自动逃生口。
  let staleOldVersionEnabled = config?.staleGuardOldVersion !== false
  const staleStats = state().stale
  staleStats.applied += 1
  staleStats.enabled = staleEnabled
  staleStats.dir = staleDir() ?? null
  if (staleEnabled) {
    const fsService = resolveFs(ctx)
    if (fsService === undefined) {
      staleEnabled = false
      staleStats.enabled = false
      warn('fs service unavailable — stale-write baseline check is disabled for this scope (claims still active).')
    }
  }

  // ── stale 路径一：`fs/observed` 同步记基线（读成功 / 写成功都到这里）──
  // 契约要求同步记录器、抛错会让工具调用失败 ⇒ 整个函数体包 try/catch，
  // 且全部用同步 fs 调用（不返回 Promise，宿主也不会 await 它）。
  try {
    ctx.on('fs/observed', (target, observation, actor) => {
      try {
        if (!staleEnabled) return
        const stats = state().stale
        stats.observedEvents += 1
        if (observation?.kind !== 'present') return
        const version = observation.version
        if (version === undefined || version === null) return
        const record = staleRecordPath(target, actor)
        if (record === undefined) {
          stats.lastError = 'no record path'
          return
        }
        // 本机已确认 `~/.dsh` 不可写 ⇒ 别再为每条观察付一次失败的 syscall；
        // 但每 STALE_RECOVERY_PROBE_MS 要试一次，用来发现「环境又变可写了」。
        if (stats.persistDenied && !staleRetryDue(record)) return
        // ── 版本历史：识别「写回旧版本」──
        // write 工具**零额外 I/O**：宿主已把解析后的入参放在 `actor.arguments.content`
        // （`ToolExecution extends ToolExecutionInput` 的 `arguments: unknown`）。
        // read / edit / apply_patch / 其它路径拿不到整份新内容 ⇒ 从磁盘读回并哈希
        // （≤4 MiB，失败 / 超限就跳过历史更新，不改旧值）。
        // 整个哈希计算包 try/catch：失败只跳过、绝不抛 —— 监听器抛错会污染读写。
        //
        // ⚡ read 热路径的短路（2026-12-06）：先读旧记录，**指纹没变 ⇒ 内容必然没变**
        // （指纹 = 宿主那枚不透明 `FsVersion`，只做整串相等比较），直接复用 prev.history / prev.latestHash，
        // **不读盘、不算 sha256**。否则每读一次文件（哪怕只读 10 行）都要把整份文件再读
        // 一遍并哈希，读放大跟文件大小成正比。10 分钟内的重复观察连 sidecar 都不重写
        // （只按 `STALE_REFRESH_MS` 的粒度刷新 `at`，与写前判定同一口径）。
        const prev = readStaleRecord(record)
        const versionText = String(version)
        let history
        let latestHash
        let reused = false
        if (prev !== undefined && prev.fingerprint === versionText && typeof prev.latestHash === 'string') {
          stats.hashSkips += 1
          history = prev.history
          latestHash = prev.latestHash
          reused = true
          if (Date.now() - prev.at <= STALE_REFRESH_MS) return
        }
        if (!reused) {
          try {
            let h
            if (actor?.name === 'write' && typeof actor?.arguments?.content === 'string') {
              h = contentHash(actor.arguments.content)
            } else {
              stats.hashReads += 1
              h = diskContentHash(target, STALE_HASH_MAX_BYTES)
            }
            if (typeof h === 'string' && h !== '') {
              const merged = Array.isArray(prev?.history) ? [...prev.history] : []
              if (!merged.includes(h)) merged.push(h)
              history = merged.slice(-OLD_VERSION_HISTORY_MAX)
              latestHash = h
            }
          } catch {
            // 哈希失败：只跳过历史更新（writeStaleRecord 会保留旧值），绝不外抛。
            history = undefined
            latestHash = undefined
          }
        }
        const outcome = writeStaleRecord(record, versionText, { history, latestHash })
        if (outcome === 'ok') {
          stats.recordsWritten += 1
        } else {
          stats.recordFailures += 1
          if (outcome === 'denied' && !stats.persistDenied) {
            stats.persistDenied = true
            warn(
              `cannot persist stale-write baselines under "${staleDir()}" (sandbox denies the path). ` +
                'The stale-write check degrades to allow-through for files without a stored baseline; ' +
                'writes are never blocked by this. Fix by adding that directory to the sandbox writable roots.',
            )
          }
        }
        // 连续 3 次失败 ⇒ 给协调者响一声（每个会话只发一次；恢复后清标记）。
        noteStaleOutcome(ctx, record, outcome, actor, warn)
      } catch (error) {
        // 记基线失败绝不能传染给 read / write 本身。
        try {
          const stats = state().stale
          stats.errors += 1
          stats.lastError = error instanceof Error ? (error.stack ?? error.message) : String(error)
          warn(
            'fs/observed baseline recorder threw; the observation is unaffected. ' +
              'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
          )
        } catch {
          // 连 warn 都炸：静默放弃这次记录。
        }
      }
    })
  } catch (error) {
    staleEnabled = false
    staleStats.enabled = false
    warn(`could not subscribe to fs/observed — stale check disabled: ${error instanceof Error ? error.message : String(error)}`)
  }

  // ── 「写前比对已降级」的快照位：安装 / 回收 / 启动回填 ──
  //
  // 为什么是快照而不是 followup 正文：降级是**当前状态**，会自己恢复
  // （`noteStaleOutcome('ok')` 清 `persistDenied` / `degraded`）。旧实现只发一条
  // followup，恢复后那条警告撤不下来 —— 状态已经变了，模型还揣着旧结论。
  // 快照的 `text()` 每次组装现读状态：降级时给全文、恢复时返回空串 ⇒ 宿主撤下。
  //
  // 为什么必须做启动回填：`agent/created` 的 scope 过滤会让「apply 之前已存在的
  // 会话」永远等不到这条事件（watchdog §15 实测：24 次 tick、`agents.list()` 有
  // 2 个 agent 而 `spawned.size === 0`）。只挂事件 = 重启后第一批会话静默没有快照位。
  const fibers = new Map()
  // 快照位数量：这是「回填到底装没装上」的唯一直接判据（`agent/created` 可能一条都不来）。
  staleStats.slots = () => fibers.size
  const install = (agent) => {
    if (agent === undefined || agent === null || fibers.has(agent)) return
    let disposer
    try {
      disposer = installStaleSnapshot(ctx, agent)
    } catch (error) {
      warn(`installing the stale-guard snapshot failed: ${error instanceof Error ? error.message : String(error)}`)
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
  // 启动回填：`agents` 服务在 apply 时可能还没就绪，拿不到就跳过（事件与 tick 之外
  // 没有别的补偿通道，所以这里只 warn、绝不让插件起不来）。
  try {
    const agentsAtApply = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    for (const agent of agentsAtApply?.list?.() ?? []) install(agent)
  } catch (error) {
    warn(`the startup stale-guard backfill failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  try {
    ctx.on('agent/created', (payload) => {
      try {
        // `install()` 内部按 agent 去重（`agent/created` 在启动 / 恢复两条路径上都可能发）。
        install(payload?.agent)
      } catch (error) {
        warn(`installing the stale-guard snapshot on agent/created failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  } catch (error) {
    warn(`could not subscribe to agent/created: ${error instanceof Error ? error.message : String(error)}`)
  }
  // `agent/disposed`：先回收快照位（放在「是不是本模块管的会话」判断之前 ——
  // 父会话销毁同样要摘），再释放占用。
  try {
    ctx.on('agent/disposed', (payload) => {
      try {
        const agent = payload?.agent
        uninstall(agent)
      } catch {
        // 回收失败不影响下面的占用释放。
      }
    })
  } catch (error) {
    warn(`could not subscribe to agent/disposed for the snapshot teardown: ${error instanceof Error ? error.message : String(error)}`)
  }

  // ── R3 路径一：agent 离开时释放它持有的全部占用 ──
  // `agent/disposed` 是 emit（不是 serial），监听器抛错只被宿主 warn 掉
  // （`dsh-agent/lib/index.js:673-686`），不会传染；这里仍整体包 try，
  // 因为 disposed 时 `session` 可能已被拆掉、我们的读路径必须容忍。
  // 注：黑猪的 `guard-v10.mjs:3406` 也监听同一事件，但管的是**它自己的**
  // GUARD_INSTALL_STATUS 表；本模块的占用表是另一份状态（globalThis 上的
  // Symbol 键），不能被它清掉，所以必须自己注册一份（不是重复注册同一份）。
  try {
    ctx.on('agent/disposed', (payload) => {
      try {
        const agent = payload?.agent
        const id = sessionIdOf({ agent })
        if (id === undefined) return
        releaseAll(state(), id)
      } catch (error) {
        warn(
          'releasing claims of a disposed agent threw — a stale claim may outlive the session. ' +
            'Underlying error: ' + (error instanceof Error ? error.message : String(error)),
        )
      }
    })
  } catch (error) {
    warn(`could not subscribe to agent/disposed: ${error instanceof Error ? error.message : String(error)}`)
  }

  // ── 四条入口：write / edit / apply_patch / delete 都经过各自的 intent waterfall ──
  // delete 只做 claim、不做 stale 判定：删除的语义是「整个文件消失」，不存在
  // 「基线版本过期」这种损坏；claim 仍能提示「另一个会话正占着这个文件」。
  const WATERFALLS = ['fs/write-intent', 'fs/edit-intent', 'fs/delete-intent']

  for (const event of WATERFALLS) {
    try {
      ctx.on(
        event,
        async (target, actor, next) => {
          // ── 独立 try/catch：守卫自己出错 ⇒ 放行，绝不当单点故障 ──
          //
          // 判定顺序是硬要求：**先 claim，再 stale**。理由有二 —— ① claim 能给出
          // 「去找谁」这种可直接执行的下一步，比「你读旧了」更该优先；
          // ② stale 检查要 stat（一次 I/O），claim 是纯内存，先跑便宜的能在多数
          //    冲突里省掉那次 I/O。
          //
          // ⚠️ 下游拒绝时**撤销本次 claim**：claim 是「我此刻要写这个文件」的登记，
          // 若下游（策略 / 沙箱 / 写盘本身）拒绝，这次写并没有发生，留着登记会把
          // 后来者（甚至自己的下一次重试）误判成「别人占着」。旧版没有这一步，
          // 一次被拒的写入会留下最长 600 s 的僵尸占用。
          let claimed = false
          try {
            const now = Date.now()
            decide(ctx, state(), ttlMs, target, actor, now)
            claimed = true
          } catch (error) {
            // 拒绝必须原样抛出（那是本模块唯一的产出）；其余异常一律放行。
            if (error instanceof FsError && error.code === FS_CLAIMED_BY_PEER) throw error
            try {
              warn(
                `${event} guard threw; allowing the write through. ` +
                  'Underlying error: ' + (error instanceof Error ? (error.stack ?? error.message) : String(error)),
              )
            } catch {
              // 连 warn 都炸：仍然放行。
            }
          }

          let currentIntent
          try {
            // ── 3.0（apply_patch delete→add）：删除前拦住“删完再写回旧内容” ──
            // 为什么必须在这里拦：宿主 `preflight` 对 delete 之后的 add 会因
            // `state.touched` 跳过 destination intent，add 的 stale 校验要等到 commit
            // 才触发；那时 delete 已经落盘，文件就没了（实测：Patch stopped after
            // 1 of 2 operations，add 被拒但 delete 已完成）。
            // 判据只针对 **apply_patch 且同一 target 后面还有写内容操作** 的补丁：
            // 取该 target 的最后一次写后内容，若命中历史旧版本 ⇒ 在 delete 之前拒。
            // 单独 delete / delete 后接新内容 / move 全不受影响（仍只 claim）。
            if (staleEnabled && staleOldVersionEnabled && event === 'fs/delete-intent' && actor?.name === 'apply_patch') {
              try {
                const record = staleRecordPath(target, actor)
                const baseline = record === undefined ? undefined : readStaleRecord(record)
                if (baseline !== undefined && typeof baseline.latestHash === 'string') {
                  const afterHash = await applyPatchAfterHash(ctx, target, actor, warn)
                  if (typeof afterHash === 'string' && afterHash !== baseline.latestHash && baseline.history.includes(afterHash)) {
                    throw new FsError(oldVersionMessage(target, afterHash, baseline), FS_STALE_OLD_VERSION_WRITE)
                  }
                }
              } catch (error) {
                if (error instanceof FsError && error.code === FS_STALE_OLD_VERSION_WRITE) throw error
                // 解析 / 读盘失败 ⇒ 保守跳过，删除照旧（不因守卫自身故障拒删）。
              }
            }
            // ── stale 判定：只在 claim 已放行之后跑；delete 不判定 stale ──
            if (staleEnabled && event !== 'fs/delete-intent') {
              staleStats.checks += 1
              // 每 N 次写惰性清理一次（TTL + 上限淘汰），不开独立定时器。
              if (staleStats.checks % STALE_SWEEP_EVERY === 1) {
                try {
                  sweepStaleRecords(warn)
                } catch (error) {
                  warn(`stale sweep threw: ${error instanceof Error ? error.message : String(error)}`)
                }
              }
              await decideStale(ctx, target, actor, staleStats, warn, staleOldVersionEnabled)

              // ── 3.0：提交前内容历史校验（不再等写后 fs/observed）──
              // write 零 I/O；edit 读盘重算 after；apply_patch 解析 patch 取单文件 after
              //（add 直接取 content，普通 update 用 applyHunks；见 applyPatchAfterHash）。
              // 只判定、不写基线、不落盘；命中历史版本立即拒绝，claim 由下面的 catch 撤销。
              if (staleOldVersionEnabled) {
                try {
                  const record = staleRecordPath(target, actor)
                  const baseline = record === undefined ? undefined : readStaleRecord(record)
                  if (baseline !== undefined && typeof baseline.latestHash === 'string') {
                    const afterHash = await intentAfterHash(ctx, target, actor, warn)
                    if (typeof afterHash === 'string' && afterHash !== baseline.latestHash && baseline.history.includes(afterHash)) {
                      throw new FsError(oldVersionMessage(target, afterHash, baseline), FS_STALE_OLD_VERSION_WRITE)
                    }
                  }
                } catch (error) {
                  if (error instanceof FsError && error.code === FS_STALE_OLD_VERSION_WRITE) throw error
                  // 内容校验本身不可用（读盘失败 / 超限）⇒ 跳过，不阻断正常写入。
                }
              }
            }
            currentIntent = await pass(next)
          } catch (error) {
            // 下游（或 stale 拒绝）抛错 ⇒ 就地把 claim 还回去，别留僵尸占用。
            if (claimed) {
              try {
                const selfId = sessionIdOf(actor)
                const key = target?.targetKey
                if (typeof selfId === 'string' && typeof key === 'string') {
                  const held = state().claims.get(key)
                  if (held !== undefined && held.ownerSessionId === selfId) release(state(), key)
                }
              } catch {
                // 撤销失败不影响「已经把错误抛给调用方」这件事。
              }
            }
            throw error
          }

          // ── 写成功后的基线由宿主的 `fs/observed` 负责（见上面的记录器）──
          // 这里**不能**自己 stat：`next()` 只是把 intent 交回给调用方，
          // 真正落盘发生在 waterfall 返回**之后**（`write.ts` 先取 intent 再调
          // `ctx.fs.writeText`）。此刻 stat 读到的是写前内容，用它覆盖基线等于
          // 把刚校验过的旧指纹又写回去 —— 写成功后的新指纹由 `mutation-result.ts`
          // emit 的 `fs/observed` 记录，那条路径覆盖 write / edit / apply_patch 三条。
          //
          // ── 3.0：返回 version guard，让宿主在真正读/写前再复核一次 ──
          // write 用 `{kind:'replaceIfVersion', version}`，edit/delete 用 `{version}`；
          // 目标不存在（新建）时无 guard；已有 peer intent 时让位（不覆盖别人的决策）。
          let versionGuard
          if (staleEnabled) {
            const version = await intentVersionOf(ctx, target, actor)
            if (version !== undefined) {
              versionGuard = event === 'fs/write-intent'
                ? { kind: 'replaceIfVersion', version }
                : { version }
            }
          }
          return currentIntent === undefined ? versionGuard : currentIntent
        },
        { prepend: true },
      )
    } catch (error) {
      warn(`could not subscribe to ${event}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // ── 回合结束就释放 claim：不靠事件，改在判活时读 agent.status ──
  // 实测（2026-12-13）：本插件位于 preset 作用域，`agent/status` 与 `session/event`
  // 都走 scope-carrier 分发，profile/preset 级监听收不到别的会话的事件（DEBUG 落盘
  // 只有 "subscribed"，没有一条 ev=）。于是把“回合结束”折进 decide() 的判活：
  // owner 的 agent.status === 'idle' ⇒ 本轮已结束 ⇒ 释放它持有的 claim。
  // 卸载清理仍走下面的 `ctx.effect`；不依赖任何 dispose 事件。
  // ── 启动时清理（补惰性清理的低频漏洞）──
  // 惰性清理的唯一触发点在 `fs/write-intent` 处理器里（每 50 次写一次）⇒ 一个只读
  // 会话、或重启后没有任何写入的进程，**永远不会清理**。实测（2026-11-29）该目录
  // 10 分钟里 517 → 528 只增不减，一次都没真删过。这里在激活后立刻扫一次，
  // 过期基线不必等下一次写。一次性（`setImmediate`，**不是定时器**），失败只 warn。
  bootSweep('blackpig-file-guard', () => {
    const result = sweepStaleRecords(warn)
    if (result !== undefined && result.removed > 0) {
      warn(`boot sweep removed ${result.removed} stale baseline record(s)`)
    }
  }, warn)

  // ── 诊断出口（供离线验证脚本/日志读，不改判定）──
  try {
    ctx.effect(
      () => () => {
        // HMR / scope 卸载：清掉本进程的表，避免半旧的占用跨世代存活。
        try {
          state().claims.clear()
          state().gone.clear()
        } catch {
          // 清理失败不影响卸载。
        }
        // 快照 disposer 一并回收（否则 HMR 重载会在同一 scope 上叠出第二份
        // `blackpig-stale-guard`，同一段文案渲染两次）。
        for (const agent of [...fibers.keys()]) uninstall(agent)
      },
      'blackpig-file-guard claim teardown',
    )
  } catch {
    // effect 不可用时不清理（进程退出即消失）。
  }
}

/**
 * 只读快照（诊断用）。返回深拷贝，调用方改不坏内部状态。
 *
 * @returns 当前占用与最近释放记录。
 */
export function fileClaimSnapshot() {
  try {
    const bag = state()
    const claims = {}
    for (const [key, claim] of bag.claims) claims[key] = { ...claim }
    const gone = {}
    for (const [key, entry] of bag.gone) gone[key] = { ...entry }
    return { claims, gone }
  } catch {
    return { claims: {}, gone: {} }
  }
}

/**
 * stale 守卫的只读诊断快照（**不读盘**，只回运行期计数与目录）。
 *
 * 离线验证与排查用它确认「机制到底跑没跑」；它不参与任何判定。
 *
 * `slots` = 当前装着 `blackpig-stale-guard` 快照位的 agent 数 —— 这是「启动回填
 * 到底装没装上」的唯一直接判据（`agent/created` 可能一条都不来）。
 * `degraded` / `snapshot` 是当前状态的同一份事实（`snapshot` 就是模型看到的那段正文）。
 *
 * @returns `{ dir, files, counters, slots, degraded, snapshot }`。
 */
export function staleGuardSnapshot() {
  const dir = staleDir()
  let files = 0
  try {
    if (dir !== undefined) {
      files = fs.readdirSync(dir).filter((name) => name.endsWith('.json')).length
    }
  } catch {
    files = 0
  }
  let counters = {}
  try {
    counters = { ...state().stale }
  } catch {
    counters = {}
  }
  let slots = 0
  try {
    slots = typeof counters.slots === 'function' ? counters.slots() : 0
  } catch {
    slots = 0
  }
  return { dir, files, counters, slots, degraded: staleIsDegraded(), snapshot: staleSnapshotText() }
}

/** 进程级降级状态的读写入口（离线探针驱动同一份事实用，不伪造宿主行为）。 */
export const __testStaleGuard = {
  isDegraded: staleIsDegraded,
  snapshotText: staleSnapshotText,
  wakeMessage: staleWakeMessage,
  degradedEntry: staleDegradedEntry,
  setPersistErrorCode: (code) => { lastPersistErrorCode = typeof code === 'string' && code !== '' ? code : 'UNKNOWN' },
  recordOutcome: (session, outcome) => {
    const entry = staleDegradedEntry(session)
    if (outcome === 'ok') {
      entry.failures = 0
      entry.notified = false
      const stats = state().stale
      stats.persistDenied = false
      stats.degraded = false
      return
    }
    entry.failures += 1
    if (entry.failures >= STALE_DEGRADED_THRESHOLD) {
      entry.notified = true
      state().stale.degraded = true
    }
  },
}

/** 开场提示「只投一次」判定的离线探针入口（读真实宿主 surface 形状）。 */
export const __testShellOpeningHintVisible = shellOpeningHintVisible

/** 安装逻辑的离线探针入口（验证仅受控 worker 注册）。 */
export const __testInstallWorkerShellHints = installWorkerShellHints
