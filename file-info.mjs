/**
 * blackpig-file-info — 一个**只读**的文件元数据工具（报字节数等）。
 *
 * 一个独立的小插件：只做「报文件的字节数 / 存在性」这一件事。
 * 为什么需要它见下节「它解决什么问题」。
 *
 * ── 它解决什么问题（实测缺陷 D5）─────────────────────────────────────────────
 *
 * 本机部署里**没有任何工具**能取一个文件的元数据：`read` 只回「内容 + 总行数」，
 * 不回字节数；`glob` / `grep` 回的是匹配结果，不是大小。于是「这五个文件一共多大」
 * 这类问题**只能靠 shell**（`Get-Item ... | Measure-Object Length -Sum`）。
 * 而 shell 一旦不可用（沙箱拒绝 / 平台没有可用的 shell / 命令被拦），这个信息就
 * **完全拿不到** —— 没有第二条路可走。这就是 D5。
 *
 * ── 为什么是「本仓库内的绕道」，而不是把 `read` 改了 ──────────────────────────
 *
 * `read` 内部**本来就有**字节数：`dsh-tool-fs` 的 `resolveRegularReadTarget()` 已经
 * 拿到 `info`，`info.size` 就是字节数（见 `dsh-tool-fs/lib/index.js:202-213`、
 * `:348` 用它决定是否流式读）。上游要把它暴露给模型只需三处小改（output schema
 * 加一个字段、返回值带一个字段、render 多打一行）。
 *
 * 但这台机器上**没有可编辑的 DSH 源码树**：只有发布归档（`app.asar`，只读打包件）。
 * 所以上游那半边只能上报，**本模块是绕道**：不去改 `read`，
 * 而是自己注册一个新工具，走**同一道** `ctx.fs` seam 拿同样的 `info`。
 *
 * ── 为什么零 import（本包预设内模块的硬约定）────────────────────────────────
 *
 * 本模块自身零 import；包内仅 subtalk → compat 一条相对引用（本目录现有 6 个 .mjs）。
 * 代价是常量表要自己留一份（例如工具名），收益是不会把
 * `@deepseek-ai/*` 变成 preset 模块图的**硬依赖**：导入失败 = 整份 preset 挂载失败。
 *
 * ── 为什么不用 `node:fs`（这是安全取向，不是风格洁癖）────────────────────────
 *
 * `node:fs` 会**绕过**部署的沙箱策略与路径解析契约。`ctx.fs` 是部署真正围栏过的那道
 * seam：`dsh-fs-sandbox` 注册它（`说明-文件与命令的管控机制.md:35`），`read` / `write` /
 * `edit` / `read_image` 全部经它。所以本模块也用 `ctx.fs.resolve()` +
 * `ctx.fs.stat()` —— 与 `read` 拿到的是**同一个** `info`，只是不读内容。
 *
 * ── 为什么一注册就是普通对象字面量（不是 `defineTool`）───────────────────────
 *
 * `ctx.tools.register()` 的校验只有四件事（`dsh-tools/lib/index.js:2878-2887`）：
 * `output` 是对象且 `output.render` 是函数、`output.schema` 属于受支持的 JSON Schema
 * 子集、`timeoutMs` 若给必须是正有限数、名字不得是保留传输名 `run_code`。
 * **不要求 `defineTool`，也不要求 `parameters` 已被编译。** 同生态里就有现成先例：
 * `dsh-subagent-in-process-driver/lib/index.js:55` 直接注册普通对象字面量。
 *
 * ⚠️ 代价必须写清楚：`register()` **不代验参数**（参数校验只存在于 `defineTool` 包出来
 * 的那层 wrapper 里，见 `dsh-tools/lib/index.js:866-870`）。所以本模块**自己**校验
 * 入参，并把「我宣传了什么」与「我实际强制什么」保持一致 —— 参数 schema 上写了
 * `additionalProperties: false`，就必须真的拒绝多余键。
 *
 * ── 为什么输入是「一组路径」（而不是一个）────────────────────────────────────
 *
 * D5 的原始用例就是「五个文件，要**总**字节数」。一次调用收一组路径，让「一条程序
 * 顶一长串单次调用」的收益也在原生面上成立，并且**总字节数由本工具算**，不必让模型
 * 自己把五个数字加起来（那正是它算错的地方）。
 *
 * ── 「未知大小」必须与 0 字节可区分（本模块最容易被写错的一处）────────────────
 *
 * `FsInfo.size` 是**可选**的（`{ version; type: 'file'|'directory'|'other'; size?: number }`）
 * —— provider 可以不报。`dsh-tool-fs:348` 拿 `info.size === void 0` 当「大小未知」，
 * 配置文档也写「Files at or above this size (**or of unknown size**) stream…」。
 * 所以：
 *
 *   · 大小未知 ⇒ `sizeKnown: false`，**且 `sizeBytes` 这个键整个缺席**（不是 `0`）——
 *     缺席不可能被误读成 0，而 `0` 会被；
 *   · 只有 `type === 'file'` 且 `size` 是有限非负数时，才报 `sizeBytes`；
 *   · 目录**不报字节数**（POSIX 给目录的 size 是元数据块大小，报出来只会被误读），
 *     但仍然如实报 `status: 'directory'`；
 *   · 不存在 / 不可读**各自成类**（`missing` / `error`），绝不当成 0 字节的文件。
 *
 * 批次 1（改动 22）：`FsInfo` 没有独立的 mtime 字段，但 **`version` 字符串里含 `mtimeNs`**。
 * 宿主格式逐字是 `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}`
 * （见 `dsh-fs-local/lib/index.js:146-148` 的 `versionOf()`）⇒ 取第 4 段、除以 1e6 得毫秒。
 *
 * ── 失败要响亮（与「宁可装不上也不注册坏工具」的取向一致）─────────────────────
 *
 * 本模块存在的理由是「拿不到元数据时还有第二条路」。所以**装不上必须喊出来**：
 * `ctx.fs` 不可用 / `tools.register` 抛错时，一条带固定标识的 warn（每种原因一次），
 * 且**宁可什么都不注册**，也不要注册一个调了必然失败的工具 —— 后者会让模型以为
 * 它有这条路，而实际上没有（比没有更糟）。
 *
 * 两个固定标识逐字 ASCII，专供装机后 grep 日志：
 *   · `FILE-INFO-ENGAGED` —— 工具**真的**注册上了；
 *   · `FILE-INFO-SKIPPED reason=…` —— 没注册，以及为什么。
 *
 * @module blackpig-model/file-info
 */

/** Cordis 插件名，用于 loader 诊断。 */
export const name = 'blackpig-file-info'

/**
 * ⚠️ 声明 `fs` 是**硬前置**，而不是可选项。
 *
 * 理由与 `dsh-tool-fs` 逐字相同（`dsh-tool-fs/lib/index.js:1176-1180` 的 inject 就是
 * `["tools","fs","systemPrompt"]`）：没有 fs 服务时，本工具**无法**取得任何元数据，
 * 而它唯一的卖点就是「能取到」。声明 inject 让 cordis 直接把它挂住（mount 审计里
 * 显示为 waiting，是**可见**的），好过注册一个空壳工具。
 *
 * `apply()` 里仍保留一条运行期兜底检查（测试桩 / 局部挂载会绕过 inject），
 * 见下。
 */
export const inject = ['tools', 'fs', 'workingDirectory']

/**
 * 模型面工具名。
 *
 * ── 为什么叫 `blackpig_file_info` 而不是 `stat` ────────────────────────────────────────
 * （批次 2 改动 4：加 `blackpig_` 前缀，与宿主 / 第三方工具名区分开；回执标签名同步改。）
 *
 * 1. `stat` 会**过度承诺**：POSIX `stat` 回 mtime / mode / uid / inode…，而本工具只回
 *    「字节数 + 类型」这几项（`FsInfo` 里本来也只有这些）。名字一旦叫 `stat`，
 *    模型会期待一个它拿不到的完整 stat 结构。
 * 2. 与既有命名风格一致：DSH 的工具名是 snake_case 的「名词_动词/名词」形
 *    （`read_image` `job_list` `job_output` `task_board_get` `subagent_minimal`），
 *    `blackpig_file_info` 落在这个形态里；`stat` 是个孤立的动词。
 * 3. 与 `read` / `grep` / `glob` 并列时也不歧义：那三个都是「对文件做什么」，
 *    `blackpig_file_info` 一眼就是「问它的元数据」。
 *
 * ⚠️ 不要改成 `run_code` —— 那是 PTC 呈现的保留传输名，`register()` 会**硬拒**
 * （`dsh-tools/lib/index.js:2885`）。
 */
const TOOL_NAME = 'blackpig_file_info'

/** 一次调用允许的路径数上限。防的是一条畸形调用把整个回合拖死，不是防模型。 */
const MAX_PATHS = 256

/** 列目录模式的硬限（沿用原 ls）：条目数与文本 UTF-8 字节两个都生效，先到先截。
 *
 * ⚠️ 批次 1（改动 22）：`listingLines()` 每条多渲染一个 `mtime="…"` 属性（ISO 8601）。
 * 这会**吃掉可用条数** —— `inspectDirectory()` 的 `fits()` 循环会自动回退末尾条目，直到整段输出 ≤ 8192 B。
 * **这是预期行为变化**（宁可少列几条，也不超预算；回执里 `shown`/`truncated`/`notice` 会如实告知）。
 * 如果以后要把条数拉回来，应调这个常量或改渲染，而不是删 mtime。
 */
const MAX_ENTRIES = 200
const MAX_BYTES = 8192

/** 装机后可供 grep 的两个固定标识（逐字 ASCII，不要改写或本地化）。 */
const ENGAGED = 'FILE-INFO-ENGAGED'
const SKIPPED = 'FILE-INFO-SKIPPED'

/**
 * 参数 schema（**原始 JSON Schema**，不是 `defineTool` 的 DSL）。
 *
 * 这是直接交给 `register()` 的形状，所以 `required` 必须是**数组**（DSL 里那种
 * 写在属性节点内的 `required: true` 由编译器转换，这里没有编译器）。
 * `assertSupportedJsonSchema` 只接受子集：type / oneOf / properties / required /
 * additionalProperties / items / enum / const + 注解（description/title/default/examples）。
 */
const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    paths: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Paths to report on, resolved by the filesystem backend (relative paths use the session working directory). ' +
        'Required unless `list` is true.',
    },
    path: {
      type: 'string',
      description: 'Directory to list when `list` is true; defaults to the session working directory.',
    },
    list: {
      type: 'boolean',
      description:
        '`true` lists the immediate entries of `path` (name, dir or file, bytes; never content, never recursion). ' +
        'Omit it to report metadata for `paths`.',
    },
    // 2026-12-01：删除 recursive 保留参数；该工具从不递归，参数本身是死配置。
  },
  required: [],
}

/**
 * 输出值的 schema。
 *
 * `additionalProperties: false` 在**输出**方向上是硬约束：上游会用
 * `validateJsonSchemaValue(tool.output.schema, value, "value")` 校验 `execute` 的返回值
 * （`dsh-tools/lib/index.js:3541-3545`），多一个键就是 `ToolOutputError`。
 * 所以这里列出的字段必须与 `inspectOne()` / `totalsOf()` 产出的逐字一致。
 */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    mode: {
      type: 'string',
      enum: ['metadata', 'listing'],
      description: 'Which mode produced this value.',
    },
    listing: {
      type: 'object',
      additionalProperties: false,
      description: 'Present only in listing mode: the direct entries of one directory.',
      properties: {
        path: { type: 'string' },
        entries: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              name: { type: 'string' },
              kind: { type: 'string', enum: ['dir', 'file'] },
              sizeBytes: { type: 'integer' },
              // 批次 1（改动 22）：列目录也报修改时间。两个都**不在 required 里**：解不出来时整对省略，而 `additionalProperties: false` 意味着
              // 多一个没声明的键就是 `ToolOutputError` ⇒ 这里必须与 `rows.push()` 逐字对得上。
              mtime: { type: 'string', description: 'Modification time, ISO 8601 (e.g. 2026-11-29T10:11:12.345Z). Absent when the backend did not report it.' },
              mtimeMs: { type: 'integer', description: 'Modification time in Unix epoch milliseconds (parsed from FsInfo.version mtimeNs).' },
            },
            required: ['name', 'kind', 'sizeBytes'],
          },
        },
        total: { type: 'integer' },
        shown: { type: 'integer' },
        truncated: { type: 'boolean' },
        notice: { type: 'string' },
      },
      required: ['path', 'entries', 'total', 'shown', 'truncated', 'notice'],
    },
    entries: {
      type: 'array',
      description: 'One entry per requested path, in the requested order.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          requestedPath: { type: 'string', description: 'Exactly what the caller asked for.' },
          resolvedPath: {
            type: 'string',
            description: 'The backend-resolved path; equals requestedPath when resolution failed.',
          },
          status: {
            type: 'string',
            enum: ['file', 'directory', 'other', 'missing', 'error'],
            description:
              'What this path is. `missing` = absent, `error` = it could not be inspected (see note), `other` = neither a regular file nor a directory.',
          },
          sizeKnown: {
            type: 'boolean',
            description:
              'True only when this entry carries an authoritative byte count. False means the size is UNKNOWN, which is never the same as 0 bytes.',
          },
          sizeBytes: {
            type: 'integer',
            description: 'Byte count. Present if and only if sizeKnown is true.',
          },
          note: {
            type: 'string',
            description: 'Why this entry is in this state, when that is not self-evident.',
          },
          // 批次 1（改动 22）：修改时间。同样不进 required、解不出就整对省略；与 `makeEntry()` 的展开逐字一致。
          mtime: { type: 'string', description: 'Modification time, ISO 8601. Absent when the backend did not report a parseable version.' },
          mtimeMs: { type: 'integer', description: 'Modification time in Unix epoch milliseconds.' },
        },
        required: ['requestedPath', 'resolvedPath', 'status', 'sizeKnown'],
      },
    },
    totals: {
      type: 'object',
      additionalProperties: false,
      properties: {
        requested: { type: 'integer' },
        files: { type: 'integer' },
        directories: { type: 'integer' },
        others: { type: 'integer' },
        missing: { type: 'integer' },
        errors: { type: 'integer' },
        bytes: {
          type: 'integer',
          description: 'Sum of the KNOWN byte counts only. Unknown sizes contribute nothing, so read unknownSizes before treating this as a total.',
        },
        unknownSizes: { type: 'integer', description: 'How many regular files reported no byte count.' },
        complete: {
          type: 'boolean',
          description: 'True only when every requested path is a regular file whose byte count is known.',
        },
      },
      required: [
        'requested',
        'files',
        'directories',
        'others',
        'missing',
        'errors',
        'bytes',
        'unknownSizes',
        'complete',
      ],
    },
  },
  required: ['mode', 'entries', 'totals'],
}

/** 一个每次进程每种原因只警告一次的记录器（避免刷屏）。 */
function warnOnceFactory(ctx) {
  const seen = new Set()
  return (message) => {
    if (seen.has(message)) return
    seen.add(message)
    try {
      ctx.logger?.warn?.(`blackpig-model/file-info: ${message}`)
    } catch {
      // 日志通道不可用不能反过来炸掉会话。
    }
  }
}

/** 给错误消息用的类型名（`null` / 数组 / typeof，够诊断就行）。 */
function typeName(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/**
 * 校验并归一化入参。
 *
 * ⚠️ 为什么必须自己校验：`ctx.tools.register()` **不代验参数**（只校验 output 与名字），
 * 校验只存在于 `defineTool` 包出来的那层 wrapper 里（`dsh-tools/lib/index.js:866-870`）。
 * 本模块零 import、不调 `defineTool`，所以这一步是**唯一**的入参防线。
 *
 * 抛出的错误会由执行流水线收进 `isError: true` 的工具结果
 * （`dsh-tools/lib/index.js:3310-3314`：`tool.execute` 的 reject → `toolErrorResult`），
 * 也就是说「抛出」在这里是**申报失败的正规方式**，不会变成未捕获异常。
 * 同生态的 `ToolArgsError` 就是这么用的。
 *
 * @param args - 模型生成的原始参数，形状任意。
 * @returns 校验通过的路径数组（保留调用方顺序）。
 */
function parseArgs(args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error(`${TOOL_NAME}: arguments must be an object, received ${typeName(args)}`)
  }
  // 声明了 additionalProperties: false 就必须真的拒绝多余键 —— 否则 schema 在说谎。
  for (const key of Object.keys(args)) {
    // 2026-12-01：recursive 参数已删除，白名单和报错文案同步收窄。
    if (key !== 'paths' && key !== 'path' && key !== 'list') {
      throw new Error(`${TOOL_NAME}: unknown argument "${key}"; this tool accepts only "paths", "path", "list"`)
    }
  }
  if (args.list !== undefined && typeof args.list !== 'boolean') {
    throw new Error(`${TOOL_NAME}: "list" must be a boolean, received ${typeName(args.list)}`)
  }
  // 2026-12-01：recursive 参数及其类型校验已删除；不再接受该键。

  if (args.list === true) {
    if (args.paths !== undefined) {
      throw new Error(`${TOOL_NAME}: pass either "paths" (metadata) or "path" (listing), not both`)
    }
    if (args.path !== undefined && (typeof args.path !== 'string' || args.path.trim() === '')) {
      throw new Error(`${TOOL_NAME}: "path" must be a non-empty string when "list" is true`)
    }
    return { mode: 'listing', path: args.path }
  }

  if (args.path !== undefined) {
    throw new Error(`${TOOL_NAME}: "path" is only valid with "list": true; use "paths" for metadata`)
  }
  const paths = args.paths
  if (paths === undefined) {
    throw new Error(`${TOOL_NAME}: "paths" is required — an array of one or more non-empty path strings`)
  }
  if (!Array.isArray(paths)) {
    throw new Error(`${TOOL_NAME}: "paths" must be an array of strings, received ${typeName(paths)}`)
  }
  if (paths.length === 0) {
    throw new Error(`${TOOL_NAME}: "paths" must not be empty; pass at least one path`)
  }
  if (paths.length > MAX_PATHS) {
    throw new Error(`${TOOL_NAME}: too many paths (${paths.length}); at most ${MAX_PATHS} per call`)
  }
  for (const [index, entry] of paths.entries()) {
    if (typeof entry !== 'string') {
      throw new Error(`${TOOL_NAME}: paths[${index}] must be a string, received ${typeName(entry)}`)
    }
    if (entry.trim() === '') {
      throw new Error(`${TOOL_NAME}: paths[${index}] must be a non-empty string`)
    }
  }
  return { mode: 'metadata', paths }
}

/**
 * 本次调用所属会话的**当前**工作目录。
 *
 * ⚠️ 2026-11-07 修（R13b2，BUG-1）：旧实现只读 `exec.agent.session.header.cwd`，
 * 那是**启动时**的快照。宿主 `dsh-working-directory` 的 `commit()` 只 append
 * `working-directory/change` 事件，**从不回写** `header.cwd`；而 `read` / `write` /
 * `edit` 解析相对路径用的是 `ctx.workingDirectory.ensure(...)` 的投影结果
 * （在 `dsh-tool-fs` 里 `header.cwd` 与 `sessionCwd` 命中 0）。于是用户 `cd` 之后，
 * 本工具与 `read/write/edit` 会把同一个相对路径解析到**不同文件**，本工具还会把
 * 结果静默报成 `missing`。
 *
 * 优先级（取到即停）：
 *   1. `ctx.workingDirectory.ensure(exec.agent, exec.signal)` —— 与宿主同源，`cd` 后仍一致；
 *   2. 取不到（服务缺失 / 抛错 / 未给出非空字符串）→ 退回 `header.cwd`，保持向后兼容；
 *   3. 两者皆无 → undefined，由后端套用它自己的默认值。
 *
 * 每层都包 try：测试桩可以给出任意形状的 exec，日志与兜底绝不能反过来炸掉工具。
 *
 * @param exec - 当前工具执行上下文。
 * @param ctx - preset scope 的插件上下文（`ctx.workingDirectory` 挂在它上面）。
 * @returns 当前 cwd，或 undefined。
 */
async function sessionCwd(exec, ctx) {
  // ① 宿主同源：`working-directory` 的投影值（`cd` 之后只有它是对的）。
  // ⚠️ R13c：Cordis 的 ctx 是 Proxy，读**未在 inject 里声明**的服务会直接抛错
  // （cannot get property ... without inject），而本行原来在 try 之外 ——
  // 一旦抛错就冲掉整个 execute，:352 的 header.cwd 兜底永远到不了（致命）。
  // 现在把这次读取也放进 try：未注入/不可用时静默降级，继续走后面的兜底。
  let candidates = []
  try {
    candidates = [ctx?.workingDirectory]
  } catch {
    // 未注入该服务时静默降级，继续走 agent 的 workingDirectory → header.cwd。
  }
  try {
    const agentWorkingDirectory = exec?.agent?.ctx?.workingDirectory
    if (agentWorkingDirectory !== undefined && agentWorkingDirectory !== null) candidates.push(agentWorkingDirectory)
  } catch {
    // agent.ctx 取值抛错：只走 ctx 这一层。
  }
  for (const workingDirectory of candidates) {
    if (workingDirectory === undefined || workingDirectory === null) continue
    try {
      if (typeof workingDirectory.ensure !== "function") continue
      const current = await workingDirectory.ensure(exec?.agent, exec?.signal)
      // ⚠️ 2026-11-07 修（R15b，BUG-B）：只判空串不 trim，`ensure()` 返回 "   " 时被当成
      // 合法 cwd 写进 `options.cwd`（实测 `{"cwd":"   "}`），与同文件 `parsePaths`(:296)、
      // roster `selfPresetId` 的 trim 口径不一致。现在 trim 后判空；返回值仍是**原值**
      // （不 trim —— 路径里的空格是合法内容），trim 只用于空判。正常非空 cwd 逐字节不变。
      if (typeof current === "string" && current.trim() !== "") return current
      // 个别实现回 { cwd } 形状：只认明确的字符串字段，其余一律当「取不到」。
      if (current !== null && typeof current === "object") {
        const nested = current.cwd
        if (typeof nested === "string" && nested.trim() !== "") return nested
      }
    } catch {
      // 服务抛错 → 换下一个来源，最后退回 header.cwd。
    }
  }

  // ② 向后兼容：启动时的 header.cwd（未接 workingDirectory 服务的部署 / 测试桩）。
  // ⚠️ 2026-11-07 修（R16b，BUG-B）：这一半原来**没有**类型/空白校验，直接把 header 里的值
  // 原样返回 —— `""` / `"   "` / `null` / 数字都会塞进 `options.cwd`（实测 `{"cwd":""}`、
  // `{"cwd":null}`、`{"cwd":123}`），把后端的默认 cwd 顶掉，相对路径解析错位或直接报错。
  // 上面 `ensure()` 那一半（R15b）早已是 `typeof === 'string' && trim() !== ''` 口径，这里现在
  // 与它对齐：只有非空白字符串才返回，否则 undefined（调用方据此**不写** options.cwd）。
  // 返回值仍是**原值**（不 trim —— 路径里的空格是合法内容）；正常 cwd 逐字节不变。
  try {
    const headerCwd = exec?.agent?.session?.header?.cwd
    if (typeof headerCwd === 'string' && headerCwd.trim() !== '') return headerCwd
    return undefined
  } catch {
    return undefined
  }
}

/**
 * XML 属性值转义 —— 路径里出现 `&` / `<` / `"` 时不能让渲染出的文本变成畸形结构。
 *
 * ⚠️ 2026-11-07 修（R12，#2）：原来只转义 4 个字符，`note` 里一旦带上异常消息的
 * `\r\n` / `\t`，属性值里就会出现裸换行，渲染出的 XML 被拆成多行、结构断裂。
 * 现在 CR / LF / TAB 一律改成数字引用（`&#13;` / `&#10;` / `&#9;`），其它行分隔符
 * 与不可见控制字符也做处理，保证属性值永远落在单行。没有控制字符的普通文本
 * 逐字节不变。
 */
function escapeAttribute(text) {
  return String(text)
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/[\u0000-\u001F\u007F\u0085\u2028\u2029]/gu, (char) => {
      if (char === '\r') return '&#13;'
      if (char === '\n') return '&#10;'
      if (char === '\t') return '&#9;'
      // 0x7F 与 U+0085 / U+2028 / U+2029 是行分隔或不可见字符，改成数字引用以保持单行。
      // 其余 C0 控制字符（0x00-0x08、0x0B、0x0C、0x0E-0x1F）在 XML 1.0 里连字符引用
      // 都不合法，替换成 U+FFFD，保证属性值仍是单行、仍是合法 XML。
      if (char === '\u007F' || char === '\u0085' || char === '\u2028' || char === '\u2029') {
        return `&#${char.codePointAt(0)};`
      }
      return '\uFFFD'
    })
}

/**
 * 从 `version` 字符串里取出修改时间（批次 1，改动 22）。
 *
 * 宿主 `versionOf()`（`dsh-fs-local/lib/index.js:146-148`）写的是
 * `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}`，第 4 段就是 `mtimeNs`（纳秒）。
 * 不猜：不是 5 段 / 该段不是整数 / 数值超出安全区间 ⇒ 返回 `undefined`（调用方就不写这两个字段）。
 * 纳秒值在 JS `Number` 里不是精确整数（约 1.7e18），毫秒精度足够，所以转毫秒后 `Math.trunc`。
 *
 * @param version - `FsInfo.version`（对象还是字符串都不假设，先 `String()`）。
 * @returns `{ mtimeMs: number, mtime: string }` 或 `undefined`。
 */
function mtimeOf(version) {
  try {
    if (version === undefined || version === null) return undefined
    const parts = String(version).split(':')
    if (parts.length !== 5) return undefined
    const nsText = parts[3]
    if (typeof nsText !== 'string' || !/^\d+$/.test(nsText)) return undefined
    const ns = Number(nsText)
    if (!Number.isFinite(ns) || ns <= 0) return undefined
    const mtimeMs = Math.trunc(ns / 1e6)
    if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) return undefined
    const date = new Date(mtimeMs)
    if (Number.isNaN(date.getTime())) return undefined
    return { mtimeMs, mtime: date.toISOString() }
  } catch {
    // 解析不了就当没有：宁可少报一个字段，也不报一个假的时间。
    return undefined
  }
}

function makeEntry(requestedPath, resolvedPath, status, sizeKnown, note, sizeBytes, mtimeFields) {
  return {
    requestedPath,
    resolvedPath,
    status,
    sizeKnown,
    ...(note === undefined ? {} : { note }),
    ...(sizeBytes === undefined ? {} : { sizeBytes }),
    // 批次 1（改动 22）：修改时间两个字段（ISO 8601 + 毫秒），解不出就整对省略。
    ...(mtimeFields === undefined ? {} : { mtime: mtimeFields.mtime, mtimeMs: mtimeFields.mtimeMs }),
  }
}

/**
 * 检查**一个**路径。
 *
 * 每个 `await` 都各自包在 try 里：一次调用里某个路径不可读，绝不能把整批结果带走
 * —— D5 的用例（五个文件求和）最怕的就是「其中一个读不到 ⇒ 什么都拿不到」。
 *
 * ⚠️ 只调 `resolve` 与 `stat`：本模块**只读**，绝不调 fs 上任何写入/删除/建目录的方法。
 *
 * @param fs - `ctx.fs` 服务。
 * @param requestedPath - 调用方给的原始路径。
 * @param options - 交给 `fs.resolve` 的解析选项（cwd / signal）。
 * @param signal - 取消信号（转交给 `fs.stat`）。
 * @returns 一个 entry 记录，形状必须落在 OUTPUT_SCHEMA 之内。
 */
async function inspectOne(fs, requestedPath, options, signal) {
  let target
  try {
    target = await fs.resolve(requestedPath, options)
  } catch (error) {
    return makeEntry(
      requestedPath,
      requestedPath,
      'error',
      false,
      `could not resolve this path: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  const resolvedPath = typeof target?.displayPath === 'string' && target.displayPath !== '' ? target.displayPath : requestedPath

  let info
  try {
    info = await fs.stat(target, signal)
  } catch (error) {
    return makeEntry(
      requestedPath,
      resolvedPath,
      'error',
      false,
      `could not stat this path: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  // 缺席的**申报方式**就是 `undefined`（`dsh-tool-fs/lib/index.js:205`），不是抛错。
  if (info === undefined || info === null) {
    return makeEntry(requestedPath, resolvedPath, 'missing', false, 'no such path (absent — this is not a zero-byte file)')
  }

  // 批次 1（改动 22）：修改时间对「正常文件」与「其它类型」都有意义，所以在下面两个分支里都带出。
  const mtimeFields = mtimeOf(info.version)
  if (info.type === 'directory') {
    return makeEntry(requestedPath, resolvedPath, 'directory', false, 'a directory has no meaningful byte count')
  }

  if (info.type !== 'file') {
    return makeEntry(
      requestedPath,
      resolvedPath,
      'other',
      false,
      `the backend reports this as "${String(info.type)}", neither a regular file nor a directory`,
      undefined,
      mtimeFields,
    )
  }

  const size = info.size
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) {
    // ⚠️ 这一支就是「不要编一个 0」的落点。`size` 是可选字段，provider 可以不报。
    return makeEntry(
      requestedPath,
      resolvedPath,
      'file',
      false,
      'the filesystem backend did not report a byte size for this file — the size is UNKNOWN, not 0',
      undefined,
      // 批次 1（改动 22）：大小未知不影响 mtime；同一 version 串里能解析就照样带出。
      mtimeFields,
    )
  }

  return makeEntry(requestedPath, resolvedPath, 'file', true, undefined, Math.trunc(size), mtimeFields)
}

/**
 * 汇总一批 entry。
 *
 * `bytes` 只累加**已知**大小；`unknownSizes` 单独计数，并把 `complete` 置假 ——
 * 这样「总数看似拿到了，其实少了几个」这件事在结构化值里就自曝了，
 * 而不是让调用方从一个静默偏小的和里推断。
 *
 * @param entries - `inspectOne()` 的产出数组。
 * @returns 与 OUTPUT_SCHEMA 的 `totals` 逐字一致的对象。
 */
function totalsOf(entries) {
  const totals = {
    requested: entries.length,
    files: 0,
    directories: 0,
    others: 0,
    missing: 0,
    errors: 0,
    bytes: 0,
    unknownSizes: 0,
    complete: true,
  }
  for (const entry of entries) {
    if (entry.status === 'file') {
      totals.files += 1
      if (entry.sizeKnown === true) totals.bytes += entry.sizeBytes
      else totals.unknownSizes += 1
    } else if (entry.status === 'directory') totals.directories += 1
    else if (entry.status === 'other') totals.others += 1
    else if (entry.status === 'missing') totals.missing += 1
    else totals.errors += 1

    if (!(entry.status === 'file' && entry.sizeKnown === true)) totals.complete = false
  }
  return totals
}

/** 列目录的裁剪说明（条目数与字节数两个上限共用同一口径，沿用原 ls 文案）。 */
function truncationNotice(shown, total) {
  return `Showing ${shown} of ${total} entries; output truncated (cap ${MAX_ENTRIES} entries / ${MAX_BYTES} bytes). ` +
    'Use a narrower path, or dispatch a worker to enumerate more.'
}

/** 把 listing 值渲染成模型面文本（execute 用它算字节预算，render 用它出最终文本 —— 逐字一致）。 */
function listingLines(listing) {
  const entries = Array.isArray(listing?.entries) ? listing.entries : []
  const lines = [
    `<blackpig_file_info mode="listing" path="${escapeAttribute(listing?.path ?? '')}" total="${listing?.total ?? entries.length}" shown="${listing?.shown ?? entries.length}" truncated="${listing?.truncated === true}">`,
  ]
  for (const entry of entries) {
    // 批次 1（改动 22）：每条多一个 `mtime`（ISO 8601）。它会占用 {@link MAX_BYTES} 余额 ⇒ 可用条数变少（fits() 回退，见常量注释）。
    const mtime = typeof entry?.mtime === 'string' && entry.mtime !== '' ? ` mtime="${escapeAttribute(entry.mtime)}"` : ''
    lines.push(
      `  <entry kind="${escapeAttribute(entry?.kind ?? 'file')}" name="${escapeAttribute(entry?.name ?? '')}" bytes="${entry?.sizeBytes ?? 0}"${mtime}/>`,
    )
  }
  if (typeof listing?.notice === 'string' && listing.notice !== '') {
    lines.push(`  <notice>${escapeAttribute(listing.notice)}</notice>`)
  }
  lines.push('</blackpig_file_info>')
  return lines
}

/**
 * 列一个目录的直接子条目。
 *
 * 只调 `fs.resolve` / `fs.stat` / `fs.listDir` —— 全部经 `ctx.fs` 这道部署围栏，
 * **没有任何读取文件正文的调用**。沿用原 ls 的硬限（条目数优先、再按文本字节回退裁剪），
 * 永不递归；目录项大小取 `listDir` 给的 `size`，取不到记 0（绝不编造、绝不读正文）。
 *
 * @param fs - `ctx.fs` 服务。
 * @param requestedPath - `path` 参数（可为 undefined，表示会话 cwd）。
 * @param options - 已含 cwd / signal 的解析选项。
 * @param signal - 取消信号。
 * @returns 与 OUTPUT_SCHEMA.listing 逐字一致的对象。
 */
async function inspectDirectory(fs, requestedPath, options, signal) {
  const raw = typeof requestedPath === 'string' && requestedPath !== '' ? requestedPath : '.'
  let target
  try {
    target = await fs.resolve(raw, options)
  } catch (error) {
    throw new Error(`${TOOL_NAME}: path does not exist or cannot be inspected: ${raw} (${error instanceof Error ? error.message : String(error)})`)
  }
  const display = typeof target?.displayPath === 'string' && target.displayPath !== '' ? target.displayPath : raw

  let info
  try {
    info = await fs.stat(target, signal)
  } catch (error) {
    throw new Error(`${TOOL_NAME}: path does not exist or cannot be inspected: ${display} (${error instanceof Error ? error.message : String(error)})`)
  }
  if (info === undefined || info === null) {
    throw new Error(`${TOOL_NAME}: path does not exist: ${display}`)
  }
  if (info.type !== 'directory') {
    throw new Error(`${TOOL_NAME}: not a directory: ${display}`)
  }

  let listed
  try {
    listed = await fs.listDir(target, signal)
  } catch (error) {
    throw new Error(`${TOOL_NAME}: cannot list directory: ${display} (${error instanceof Error ? error.message : String(error)})`)
  }

  const rows = []
  for (const entry of Array.isArray(listed) ? listed : []) {
    const isDir = entry?.type === 'directory'
    let sizeBytes = 0
    if (!isDir) {
      const size = entry?.size
      if (typeof size === 'number' && Number.isFinite(size) && size >= 0) sizeBytes = Math.trunc(size)
    }
    // 批次 1（改动 22）：条目也拿修改时间。`listDir` 的条目与 `stat` 同形（都带 `version`），解不出就不写键。
    const mtimeFields = mtimeOf(entry?.version)
    rows.push({
      name: String(entry?.name ?? ''),
      kind: isDir ? 'dir' : 'file',
      sizeBytes,
      ...(mtimeFields === undefined ? {} : { mtime: mtimeFields.mtime, mtimeMs: mtimeFields.mtimeMs }),
    })
  }
  rows.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1
    if (a.name < b.name) return -1
    if (a.name > b.name) return 1
    return 0
  })

  const total = rows.length
  // 硬顶 1：条目数。
  let kept = rows.slice(0, MAX_ENTRIES)
  let truncated = total > kept.length
  let notice = truncated ? truncationNotice(kept.length, total) : ''

  // 硬顶 2：文本字节数。逐条回退，直到渲染文本 ≤ MAX_BYTES（说明文字也计入预算）。
  const fits = (entries, note) =>
    Buffer.byteLength(
      listingLines({ path: display, entries, total, shown: entries.length, truncated: total > entries.length || note !== '', notice: note }).join('\n'),
      'utf8',
    ) <= MAX_BYTES
  while (kept.length > 0 && !fits(kept, notice)) {
    kept = kept.slice(0, kept.length - 1)
    truncated = true
    notice = truncationNotice(kept.length, total)
  }
  // 极端情况：连一条 + 说明都装不下 → 只回一条极简说明（仍带总数）。
  if (kept.length === 0 && !fits(kept, notice)) {
    notice = `Output truncated (cap ${MAX_BYTES} bytes); ${total} entries exist. Dispatch a worker to enumerate them.`
  }

  return { path: display, entries: kept, total, shown: kept.length, truncated, notice }
}

/**
 * 把值渲染成模型面文本。
 *
 * 顶部那行**自带总字节数**：D5 的用例（「五个文件一共多大」）不必让模型自己去加。
 * `bytes="unknown"` 是「未知」在文本面的表达 —— 与 0 泾渭分明。
 *
 * ⚠️ renderer 抛错会被上游变成 `output.render failed`（`dsh-tools/lib/index.js:3547-3551`），
 * 所以这里对 `value` 的形状做防御性降级，绝不假设它长什么样。
 *
 * @param args - 原始参数（本渲染不用它，保留签名以符合契约）。
 * @param value - 已校验的返回值。
 * @returns 一个文本内容块。
 */
function render(_args, value) {
  if (value?.mode === 'listing') {
    return [{ type: 'text', text: listingLines(value?.listing ?? {}).join('\n') }]
  }
  const entries = Array.isArray(value?.entries) ? value.entries : []
  const totals = value?.totals ?? {}
  const lines = [
    `<blackpig_file_info requested="${totals.requested ?? entries.length}" files="${totals.files ?? 0}" directories="${totals.directories ?? 0}" others="${totals.others ?? 0}" missing="${totals.missing ?? 0}" errors="${totals.errors ?? 0}" bytes="${totals.bytes ?? 0}" unknown_sizes="${totals.unknownSizes ?? 0}" complete="${totals.complete === true}">`,
  ]
  for (const entry of entries) {
    const size = entry?.sizeKnown === true ? String(entry.sizeBytes) : 'unknown'
    const note = typeof entry?.note === 'string' && entry.note !== '' ? ` note="${escapeAttribute(entry.note)}"` : ''
    // 批次 1（改动 22）：同样把 `mtime` 摊平进文本（模型只看得见 render 的输出）；没有就不出这个属性。
    const mtime = typeof entry?.mtime === 'string' && entry.mtime !== '' ? ` mtime="${escapeAttribute(entry.mtime)}"` : ''
    lines.push(
      `<entry path="${escapeAttribute(entry?.requestedPath ?? '')}" resolved="${escapeAttribute(entry?.resolvedPath ?? '')}" status="${escapeAttribute(entry?.status ?? 'error')}" bytes="${size}"${mtime}${note}/>`,
    )
  }
  if (totals.unknownSizes > 0) {
    lines.push(
      `<warning>${totals.unknownSizes} regular file(s) reported no byte count — bytes is a partial sum, not a total</warning>`,
    )
  }
  lines.push('</blackpig_file_info>')
  return [{ type: 'text', text: lines.join('\n') }]
}

/**
 * 装载只读元数据工具。
 *
 * @param ctx - preset scope 的插件上下文（`ctx.fs` 与 `ctx.tools` 都在它上面）。
 * @param config - 该行在 composition 里的 `config`（只认 `{ enabled }`）。
 */
export function apply(ctx, config) {
  if (config?.enabled === false) return

  const warn = warnOnceFactory(ctx)

  // ── 兜底：能力检查 ──
  //
  // `inject: ['tools','fs']` 已经保证真实宿主里两者都在（缺 fs 时 cordis 会把本行挂住，
  // 在 mount 审计里显示为 waiting）。这里再查一次，防的是**绕过 inject 的情形**：
  // 测试桩、局部挂载、或者某个部署把 fs 换成了一个没有 `stat` 的实现。
  //
  // ⚠️ 绝不「降级成注册一个残缺工具」：那会让模型以为自己有这条路，而调用必然失败 ——
  // 比根本没有这个工具更糟（它会浪费一整轮去试）。
  if (typeof ctx?.tools?.register !== 'function') {
    warn(
      `${SKIPPED} reason=no-tools — ctx.tools.register() is unavailable, so "${TOOL_NAME}" was NOT registered; ` +
        'no file metadata can be reported this session',
    )
    return
  }
  const fs = ctx?.fs
  if (fs === undefined || fs === null || typeof fs.stat !== 'function' || typeof fs.resolve !== 'function') {
    warn(
      `${SKIPPED} reason=no-fs — ctx.fs does not expose resolve()+stat(), so "${TOOL_NAME}" was NOT registered; ` +
        'file byte sizes remain reachable only through a shell this session',
    )
    return
  }

  try {
    ctx.tools.register({
      name: TOOL_NAME,
      description:
        // 2026-12-01：描述补上 metadata 模式 256 路径上限，并移除已删的 recursive 说明。
        'Read-only metadata (byte count, kind) for paths, or list a directory. Default: one entry per path — ' +
        'file → byte count (or explicit unknown-size marker, never a fabricated 0); directory → marked as such; ' +
        'missing/uninspectable → reported, never as 0. With `list: true`, pass one `path`; get immediate entries ' +
        '(name, dir/file, bytes) — names only, never content, never recursion; capped at 200 entries / 8192 bytes, ' +
        'truncated with a total. Metadata mode accepts at most 256 paths. Nothing is read into the conversation ' +
        'or modified.',
      parameters: PARAMETERS,
      output: {
        schema: OUTPUT_SCHEMA,
        render,
      },
      // 纯只读 ⇒ 与别的只读工具并行调度，不让它拖慢无关调用。
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        // 入参非法 ⇒ 抛出（流水线会收成 `isError: true` 的工具结果）。见 parseArgs 的注释。
        const parsed = parseArgs(args)

        // ⚠️ R13b2/BUG-1：改为 await 宿主同源的 workingDirectory 投影；取不到时仍退回 header.cwd。
        const cwd = await sessionCwd(exec, ctx)
        const signal = exec?.signal
        // 与 `dsh-tool-fs` 的 `sessionResolveOptions()` 同构：只在**有值**时才带上该键，
        // 不写 `cwd: undefined`（后者会让后端的默认值被一个显式的 undefined 顶掉）。
        const options = {}
        if (cwd !== undefined) options.cwd = cwd
        if (signal !== undefined && signal !== null) options.signal = signal

        // 列目录模式：沿用原 ls 的硬限（200 条 / 8192 B），永不递归、绝不读正文。
        if (parsed.mode === 'listing') {
          const listing = await inspectDirectory(fs, parsed.path, options, signal)
          return { mode: 'listing', entries: [], totals: totalsOf([]), listing }
        }

        const entries = []
        for (const requestedPath of parsed.paths) {
          // 已取消就不再逐个 stat：剩下的如实标成「没查」，不假装查过。
          if (signal?.aborted === true) {
            entries.push(makeEntry(requestedPath, requestedPath, 'error', false, 'not inspected: this call was aborted'))
            continue
          }
          entries.push(await inspectOne(fs, requestedPath, options, signal))
        }

        return { mode: 'metadata', entries, totals: totalsOf(entries) }
      },
    })
  } catch (error) {
    // 注册失败必须响亮：本模块是「shell 之外的第二条路」，装不上等于 D5 没解决。
    warn(
      `${SKIPPED} reason=register-failed — ${error instanceof Error ? error.message : String(error)}`,
    )
    return
  }

  // ⚠️ 2026-11-07 修（R6，B-7）：日志与注册动作**分开**。走到这里说明
  // `ctx.tools.register()` 已经正常返回，工具确实注册成功；此时 `logger.info`
  // 抛错只能说明「日志通道异常」，绝不能落进上面的 register-failed 把结论翻成
  // 「没注册」（旧人格模块:243-248 已明确禁止这种取向）。
  try {
    ctx.logger?.info?.(
      `blackpig-model/file-info: ${ENGAGED} — registered read-only tool "${TOOL_NAME}" on ctx.fs.resolve()+stat()`,
    )
  } catch (error) {
    // 只在日志通道再记一条（warn 内部同样吞异常）。业务结论不变：注册成功。
    warn(
      `the read-only tool "${TOOL_NAME}" WAS registered, but the info log threw (log channel failure): ` +
        `${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
