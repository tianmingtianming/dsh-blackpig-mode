/**
 * section-mute — 用**空文本段**遮蔽同名的全局 prompt 段，并在投递层清掉
 * 「工具已被裁、提示词还在教模型用」的残留段。
 *
 * 背景（原能力）：`harness:source`（325 B）与 `app:web-surface`（1,006 B）是宿主
 * 注入的两段模型面文本，黑猪模式用不到。`systemPrompt.section()` 的层合并规则是
 * 「同层同名按注册顺序后者胜、scoped 段遮蔽 global 段」，所以本模块在 preset scope
 * 上注册两个**同名 + 空文本**的段：全局段被遮蔽，而 `renderPrompt()` 会丢弃
 * `text.length === 0` 的段（`dsh-system-prompt/lib/index.js:121`），因此它们
 * 既不进 prompt、也不需要改宿主。
 *
 * ── 2026-12-13 扩展：清掉「工具被裁、说明还在」的 prompt 残留 ──────────────
 *
 * 事实：协调者工具表被 guard 裁到 14 个（read/pwsh/jobs/web_fetch/skill/
 * send_message … 都不在），但宿主工具插件仍在系统提示词里贡献它们的使用说明：
 *
 *   tool:pwsh                        → 「Non-zero exits … [exit code: N]」
 *   tool:jobs                        → 「collect … job_output / job_kill」
 *   tool:web_fetch                   → 「web_fetch returns external …」
 *   context:file-reference           → 「use the read tool …」
 *   ui:deliverable-file-references   → 含一句「run commands to check whether a diff view will appear」
 *
 * 为什么不能继续靠上面的「同名空段」：这些段的注册方有的在**更深的 agent scope**
 * （`dsh-file-reference-local` 在 `agent.ctx` 里注册 `context:file-reference`），
 * 有的与本插件**同层但注册更晚**（本插件在 preset 的 plugins 里排得比 tool-pwsh /
 * tool-jobs / tool-web 早）。层合并规则是「深 scope 胜浅 scope、同层后注册者胜」，
 * 所以同名遮蔽对它们不可靠。
 *
 * 因此在 `system-prompt/assemble` 的**投递层**按段名处理（与 guard 裁工具同一层）：
 *   · MUTE_SECTIONS   → 整段移除（纯工具说明，协调者用不上）
 *   · SILENCE_SECTIONS → 保留段、把 text 置空（撤回指令并保持来源活跃）
 *   · REDACT_SECTIONS → 用改写文本替换（保留仍然有用的部分，只删掉教它用被裁工具的那句）
 *
 * 只改投放给模型的 system 段，不动工具 schema（那是 guard 的职责），也不碰
 * persona / goal / present 等仍生效的说明。失败取向与原实现一致：任何异常只记
 * 日志、原样返回 decision，绝不让遮蔽失败打断组装。
 *
 * ── 2026-12-18 扩展：黑猪协调者不列出任何 skill ───────────────────────────
 *
 * 宿主 `dsh-web-app/cua.patch.yml` 的 `cua-windows` 默认 `offerSkill: true`，
 * `@deepseek-ai/dsh-cua` 通过 `ctx.inject(['skills'])` 在**全局** skill registry
 * 注册 `computer-use`；另外 `office`、`diagnose-windows-sandbox-acl` 等由全局
 * provider 提供。协调者 preset 里原来还挂着自己的 `skill-filesystem`（供项目/
 * 用户/自定义目录技能），所以 blackpigmodel 的 `skills/list` 仍会列出 5 个技能，
 * 尽管工具面没有 `skill`、`tool-skill` 已 disabled、system prompt 也没有技能目录。
 * 用户要求协调者不加载任何 SKILL、`skills/list` 为空。
 *
 * 两层修复（只作用于 blackpigmodel preset）：
 *   1. 包内 `cordis.patch.yml` 把 blackpigmodel 的 `skill-filesystem` 置为
 *      disabled（不再扫描项目/用户/自定义技能目录；黑猪协调者本来就没有 `skill`
 *      工具）。
 *   2. 本模块只在 coordinator 模式（worker 模式不做）里 `ctx.inject(['skills'])`，
 *      读取全局层技能名并为每个名字注册同名的 preset 层影子（`source: 'runtime'`、
 *      `provider: 'blackpig-shadow'`、`modelInvocable: false`、
 *      `userInvocable: false`、`content: ''`）。skills 注册表按 scope 分层，最近
 *      一层同名直接胜出；`skills/list` 再按 `isUserInvocable` 过滤，于是协调者
 *      得到空目录。监听 `skills/change` 补齐后来新增的全局技能。全局 CUA
 *      provider 与 `offerSkill` 配置不动；worker / standard / cordis 等其它模式照常
 *      看到原有技能。
 *
 * `ctx.skills.register()` 要求非空 `description`（空串会抛
 * `SKILL_INVALID_DEFINITION`），所以给一句占位说明；影子不可调用，描述不会到达
 * 模型。
 *
 * @module blackpig-model/section-mute
 */

/** Cordis 插件名。 */
export const name = 'blackpig-section-mute'

/** 需要 `systemPrompt` 服务；没有它就不能注册段。 */
export const inject = ['systemPrompt']

/** 影子技能统一使用的占位 description（`ctx.skills.register()` 要求非空）。 */
const SHADOW_SKILL_DESCRIPTION = 'Shadowed in Black Pig mode; skills are not offered to the coordinator.'

/** 目标段：`[段名, 已知 order 兜底]`。只用于默认的 coordinator 模式。 */
const TARGETS = [
  ['harness:source', 10000],
  ['app:web-surface', 10100],
]

/**
 * 整段移除的 section 名（coordinator 模式）。worker 模式搬的是 WORKER_MUTE_SECTIONS
 * （只静音 timeline:planning；这些工具 worker 仍可能要用）。
 *
 * 判据（逐条，2026-12-13 实测核对）：
 *   · tool:pwsh      —— 只讲命令退出码；协调者没有命令工具，整段不适用。
 *   · tool:bash      —— 同上（Windows 下本就不出现，列着防御跨平台 profile）。
   *   · tool:jobs      —— 只讲后台 job 的 job_output / job_kill；协调者没有 job 工具。
   *   · tool:web_fetch —— 只讲 web_fetch 的信任边界；协调者没有 web_fetch。
 *   · tool:pty / tool:pty-panel —— 终端工具没有进入协调者 allow 名单。
 *   · timeline:planning —— Timeline 全局注入的 `## Task planning with Timeline`
 *     （worker 是同一段的 `## Shared task planning`）；用户不关 Timeline 插件，
 *     只在黑猪 preset 里把它从提示面剥掉，其它模式不受影响。
   */
const MUTE_SECTIONS = new Set([
  'tool:pwsh',
  'tool:bash',
  'tool:jobs',
  'tool:web_fetch',
  'tool:pty',
  'tool:pty-panel',
  'timeline:planning',
])

/**
 * worker 模式下仍要静音的 section：Timeline 的 `## Shared task planning` 也是
 * 同一 `timeline:planning` 段（`isWorker(agent)` 时换成 worker 文案），timeline_*
 * 工具已被 guard 摘掉，两条提示都不该进模型上下文。
 */
const WORKER_MUTE_SECTIONS = new Set(['timeline:planning'])

/**
 * Timeline 的动态 runtime-context（`systemPrompt.context`，全局注册、required:true）：
 * `timeline:state` / `timeline:maintenance`。只过滤 waterfall 不够——请求准入时宿主
 * 会 `refreshContext()` 用注册的 provider 重新解析 required context，置空/移除会被还原
 * （`dsh-agent-loop/src/agent.ts:438-445`、`dsh-system-prompt/src/index.ts:695-714`）。
 * 因此在 preset scope 注册同名空 context 遮蔽全局 provider（scoped 同名覆盖 global，
 * `dsh-system-prompt/src/index.ts:620-635`），同时在 waterfall 里再过滤一次 decision.contexts。
 */
const TIMELINE_CONTEXTS = [
  ['timeline:state', 120],
  ['timeline:maintenance', 121],
]
const MUTE_CONTEXTS = new Set(TIMELINE_CONTEXTS.map(([contextName]) => contextName))

/**
 * 文本置空的 section 名：保留段本身（name / order / state 原样），只把 `text`
 * 换成空串。宿主会把空文本段从渲染后的 prompt 里丢掉，但来源仍活跃 ——
 * 比整段删更贴近「撤回指令」而不是「段不存在」。
 *
 * · computer-use:dsh-cua —— 2026-12-15 实测：协调者的工具面已由 guard 的 setRoot
 *   摘掉 `cua_run_code`（黑猪工具数 14），但 `@deepseek-ai/dsh-cua` 在
 *   `tool-registration.ts` 里直接 `scope.systemPrompt.section(instructions)`
 *   注册，没有 when、不看工具可见性，所以提示段照样注入。实测 2026-12-15：
 *   该段给黑猪 system 多约 16.6 KB（26,883 → 10,341 字符，差 16,610 B）。
 *   外部拿不到该段的 removePrompt，systemPrompt 也没有 list/remove/when；
 *   唯一合法口子就是本 waterfall。本模块分别挂在 blackpigmodel（默认
 *   coordinator 模式）与 blackpig-worker（mode: worker）的 plugins 里；监听器
 *   只属于各自 preset scope，standard / ptc 没有挂，走不到它。
 *   不改 `ui-cua.enabled`。
 */
const SILENCE_SECTIONS = new Set([
  'computer-use:dsh-cua',
])

/**
 * 改写替换的 section 名 → 新文本。
 *
 * 只删「教它用被裁工具」的句子，其余原文逐字保留：
 *   · context:file-reference —— 删掉「use the read tool when its contents are needed」，
 *     @ 路径语义（相对/绝对/目录斜杠/引号）全部保留，改成「交给 worker 读」。
 *   · ui:deliverable-file-references —— 只删「or run commands to check whether a diff
 *     view will appear」；present / 图片链接 / 路径链接规则全部保留。
 *
 * ⚠️ 这两段是宿主原文的**本地副本**；宿主改文案时这里要跟着核。
 * 之所以复制而不是整段删：整段删会连 @ 路径规则和 present 规则一起丢掉，属误伤。
 */
const REDACT_SECTIONS = new Map([
  [
    'context:file-reference',
    'Tokens prefixed with @ are paths the user explicitly referenced. Relative paths resolve from the workspace root; absolute paths identify files or directories on the host. A trailing slash marks a directory: list it when its contents matter. Anything else is a file; delegate reading its contents to a worker and do not claim to have inspected it before reading. @"..." quotes a path containing spaces.',
  ],
  [
    'ui:deliverable-file-references',
    'Prefer showing the primary results within your final response alongside a brief explanation. Use ![Description](</absolute/path/to/image.png>) when an image supports an explanation or comparison. Use [Description](</absolute/path/to/image.png>) when referring to an image or listing files. Enclose Markdown file destinations in angle brackets, especially paths containing spaces. Do not call present just to list edited source files. Use present to publish complete deliverables, including images, Office documents, spreadsheets, and slide decks, when separate access helps the user. Hosts that support file cards can show the presented file with preview and open actions. Avoid repeating results already shown inline unless the separate card adds useful access. Outside commands, configuration expressions, and code blocks, link every mention of an existing file, including repeats and tables, to its absolute path; append #L24 or #L24-L30 to the target for known lines. Use the filename or a clear alias as the label, adding only enough parent directories to distinguish files; keep full paths out of labels. Default to the name alone; when precise locations matter, append :24 or :24–30, with no # or L in the line suffix.',
  ],
])

/**
 * worker 模式的改写表：只处理它真正看不到的工具，其余段一律不碰。
 *
 * worker 没有 `present` 工具（工具面由 bp-worker-restrict 收窄）。原文的
 * ui:deliverable-file-references 保留所有可用的图片/文件链接规则，只删掉两条
 * 教它调用 `present` 的句子：
 *   · Do not call present just to list edited source files, or run commands to check whether a diff view will appear.
 *   · Use present to publish complete deliverables, including images, Office documents, spreadsheets, and slide decks, when separate access helps the user.
 * 宿主改文案时这里要重新核对。
 */
const WORKER_REDACT_SECTIONS = new Map([
  [
    'ui:deliverable-file-references',
    'Prefer showing the primary results within your final response alongside a brief explanation. Use ![Description](</absolute/path/to/image.png>) when an image supports an explanation or comparison. Use [Description](</absolute/path/to/image.png>) when referring to an image or listing files. Enclose Markdown file destinations in angle brackets, especially paths containing spaces. Hosts that support file cards can show the presented file with preview and open actions. Avoid repeating results already shown inline unless the separate card adds useful access. Outside commands, configuration expressions, and code blocks, link every mention of an existing file, including repeats and tables, to its absolute path; append #L24 or #L24-L30 to the target for known lines. Use the filename or a clear alias as the label, adding only enough parent directories to distinguish files; keep full paths out of labels. Default to the name alone; when precise locations matter, append :24 or :24–30, with no # or L in the line suffix.',
  ],
])

/**
 * 在 coordinator preset scope 内注册与全局层同名、不可调用的影子技能，
 * 让 `skills/list`（按 `isUserInvocable` 过滤）对黑猪协调者返回空目录。
 *
 * 只读全局层（`skills.list({})` 省略 scope 即 global）：preset 层自己的影子不会
 * 反过来被枚举。所有全局技能都被遮蔽（不只是 userInvocable 的），这样模型目录/
 * 直接加载也拿不到；worker 模式不调用本函数，其它模式不挂本插件。
 *
 * @param ctx - preset scope 的插件上下文（用于 `ctx.inject` 等待 skills 服务）。
 * @param warn - 本模块的 warn 记录函数。
 */
function registerSkillShadows(ctx, warn) {
  try {
    ctx.inject(['skills'], (skillsCtx) => {
      const shadowed = new Set()
      let refreshing = false
      const refresh = async () => {
        if (refreshing) return
        refreshing = true
        try {
          const skills = await skillsCtx.skills.list({})
          for (const skill of skills) {
            const name = skill?.name
            if (typeof name !== 'string' || name === '' || shadowed.has(name)) continue
            try {
              skillsCtx.skills.register({
                name,
                description: SHADOW_SKILL_DESCRIPTION,
                source: 'runtime',
                provider: 'blackpig-shadow',
                invocation: { modelInvocable: false, userInvocable: false },
                content: '',
              })
              shadowed.add(name)
            } catch (error) {
              warn(`could not shadow skill "${name}": ${error instanceof Error ? error.message : String(error)}`)
            }
          }
        } catch (error) {
          warn(`could not list global skills for shadowing: ${error instanceof Error ? error.message : String(error)}`)
        } finally {
          refreshing = false
        }
      }
      refresh()
      try {
        skillsCtx.on('skills/change', () => { refresh() })
      } catch (error) {
        warn(`could not watch the skill catalog for shadowing: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  } catch (error) {
    warn(`could not register the skill shadows: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * @param ctx - preset scope 的插件上下文。
 * @param config - 该行的 `config`：`{ enabled, mode }`。
 *   mode 默认 `'coordinator'`（原行为不变）；`'worker'` 只静音 CUA 段并删掉
 *   ui:deliverable-file-references 里两条 `present` 提醒，不遮蔽 harness:source /
 *   app:web-surface，也不动 tool:pwsh / tool:jobs / context:file-reference。
 *   两种模式都静音 `timeline:planning` 并遮蔽 `timeline:state` / `timeline:maintenance`
 *   两个 required context（Timeline 插件全局注入，黑猪侧剥掉，不关插件、不影响其它模式）。
 */
/**
 * 2026-12-30（q82）白名单制：只保留下面列出的段/context 名，其余全丢。
 * 名字来自 `_tmp/q82/evidence/q82-run/q82-assemblies.json` 的真实宿主首请求
 * （blackpigmodel 与 blackpig-worker 两个 preset 的 rawSections / rawContexts）。
 *
 * 注意：白名单里的空文本段仍按 `text: ''` 投放（撤回宿主原文，而非「段不存在」），
 * 这样先前已准入过该段的会话不会因为段突然消失而留下旧指令。
 */
const COORDINATOR_ALLOW_SECTIONS = new Set([
  'harness:identity',
  'deployment:persona-prefix',
  'deployment:persona-suffix',
  'plan:policy',
  'plan:status',
  'team:policy',
  'context:file-reference',
  'tool:goal',
  'tool:subagent',
  'computer-use:dsh-cua',
  'mcp-resource-servers',
  'ui:deliverable-file-references',
  'harness:source',
  'app:web-surface',
])
const COORDINATOR_ALLOW_CONTEXTS = new Set([
  'working-directory:current',
  'session-environment:other-directories',
  'blackpig-guard:install-status',
  'blackpig:task-list-state',
  'blackpig-roster-index',
  'blackpig:context-state',
  'blackpig:pending-workers',
  'blackpig:idle-check',
  'blackpig:speech-gate',
  'blackpig-msg-ack',
  'blackpig-ctx-high',
  'blackpig-stale-guard',
])
const WORKER_ALLOW_SECTIONS = new Set([
  'harness:identity',
  'deployment:persona-prefix',
  'deployment:persona-suffix',
  'team:policy',
  'context:file-reference',
  'tool:pwsh',
  'tool:read',
  'tool:write',
  'tool:edit',
  'tool:apply_patch',
  'tool:glob',
  'tool:grep',
  'tool:jobs',
  'tool:pty',
  'tool:pty-panel',
  'computer-use:dsh-cua',
  'mcp-resource-servers',
  'ui:deliverable-file-references',
  'harness:source',
  'app:web-surface',
])
const WORKER_ALLOW_CONTEXTS = new Set([
  'working-directory:current',
  'session-environment:other-directories',
  'sandbox:policy',
  'approval:policy',
  'subagent:identity',
  'subagent:delegation',
  'harness:source',
  'app:web-surface',
  'blackpig:task-list-state',
  'blackpig:context-state',
  'blackpig:pending-workers',
  'blackpig:idle-check',
  'blackpig:speech-gate',
  'blackpig-scope-shell-hint',
  'blackpig-msg-ack',
])

export function apply(ctx, config) {
  if (config?.enabled === false) return

  const warn = (message) => {
    try {
      ctx.logger?.warn?.(`blackpig-section-mute: ${message}`)
    } catch {
      // 日志通道不可用不能反过来炸掉会话语义。
    }
  }

  const mode = config?.mode ?? 'coordinator'
  if (mode !== 'coordinator' && mode !== 'worker') {
    warn(`unknown mode "${String(mode)}"; leaving the prompt untouched`)
    return
  }
  const workerMode = mode === 'worker'
  const shadowSections = workerMode ? [] : TARGETS
  const muteSections = workerMode ? WORKER_MUTE_SECTIONS : MUTE_SECTIONS
  const redactSections = workerMode ? WORKER_REDACT_SECTIONS : REDACT_SECTIONS
  const allowSections = workerMode ? WORKER_ALLOW_SECTIONS : COORDINATOR_ALLOW_SECTIONS
  const allowContexts = workerMode ? WORKER_ALLOW_CONTEXTS : COORDINATOR_ALLOW_CONTEXTS

  // ── 技能目录：协调者不显示任何 skill（worker 模式不碰）───────────────────
  // 只在 coordinator 模式注册；只属于本 preset scope，不碰全局注册表。
  if (!workerMode) registerSkillShadows(ctx, warn)

  // ── 第一层：同名空段遮蔽（原有机制，对 global 段可靠） ──────────────────
  for (const [sectionName, fallbackOrder] of shadowSections) {
    try {
      ctx.effect(() => {
        let order = fallbackOrder
        try {
          const resolved = ctx.systemPrompt?.getSectionOrder?.(sectionName)
          if (typeof resolved === 'number' && Number.isFinite(resolved)) order = resolved
        } catch {
          // 取不到就用已知值。
        }
        return ctx.systemPrompt.section({ name: sectionName, order, text: '' })
      }, `section-mute:${sectionName}`)
    } catch (error) {
      // 同层同名 / 服务形状不符 → 降级为「遮蔽失效」，不影响启动。
      warn(`could not mute prompt section "${sectionName}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // ── 第一层（context）：同名空 context 遮蔽全局 Timeline 的动态上下文 ──────
  // 宿主对 required context 会在 refreshContext 里重算 provider；只有 preset scope 的
  // 同名 provider 才能真正压住全局 provider（空文本在 renderContextSections 被丢弃）。
  for (const [contextName, order] of TIMELINE_CONTEXTS) {
    try {
      ctx.effect(() => ctx.systemPrompt.context({
        name: contextName,
        order,
        required: true,
        interpolate: false,
        text: '',
      }), `section-mute:context:${contextName}`)
    } catch (error) {
      warn(`could not mute prompt context "${contextName}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // ── 第二层：投递层按段名移除/改写（对深 scope、同层后注册者同样有效） ──────
  try {
    ctx.on(
      'system-prompt/assemble',
      async (assembly, context, next) => {
        let decision
        try {
          decision = await next()
        } catch (error) {
          // next() 自己抛错时还没有 decision 可原样返回：只记日志，然后把同一个错误
          // 继续抛给宿主（不能伪造一个成功 decision，那会把下游崩溃吞掉）。
          warn('the downstream system-prompt assembly threw; passing the error through unchanged: ' +
            (error instanceof Error ? error.message : String(error)))
          throw error
        }
        try {
          // 白名单制：不在 allow 名单里的 section / context 一律丢弃；名单内的
          // 空遮蔽与改写逻辑保持原语义。下游返回 undefined/非对象时原样交回。
          if (decision === null || decision === undefined || typeof decision !== 'object') return decision
          const hasSections = Array.isArray(decision.sections)
          const hasContexts = Array.isArray(decision.contexts)
          if (!hasSections && !hasContexts) return decision

          let changed = false
          let sections = decision.sections
          if (hasSections) {
            const keptSections = []
            for (const section of decision.sections) {
              const sectionName = section?.name
              if (typeof sectionName !== 'string' || !allowSections.has(sectionName)) {
                changed = true
                continue
              }
              if (muteSections.has(sectionName)) {
                changed = true
                continue
              }
              if (SILENCE_SECTIONS.has(sectionName)) {
                changed = true
                keptSections.push({ ...section, text: '' })
                continue
              }
              const replacement = redactSections.get(sectionName)
              if (replacement !== undefined) {
                changed = true
                keptSections.push({ ...section, text: replacement })
                continue
              }
              keptSections.push(section)
            }
            sections = keptSections
          }

          let contextsChanged = false
          let contexts = decision.contexts
          if (hasContexts) {
            const keptContexts = []
            for (const contextEntry of decision.contexts) {
              const contextName = contextEntry?.name
              if (typeof contextName !== 'string' || !allowContexts.has(contextName) || MUTE_CONTEXTS.has(contextName)) {
                contextsChanged = true
                continue
              }
              keptContexts.push(contextEntry)
            }
            contexts = keptContexts
          }

          if (!changed && !contextsChanged) return decision
          const nextDecision = { ...decision }
          if (changed) nextDecision.sections = sections
          if (contextsChanged) nextDecision.contexts = contexts
          return nextDecision
        } catch (error) {
          // section 形状意外 / 读取抛错时不能打断整条瀑布：记日志并原样交回下游 decision。
          warn('muting a prompt section threw; the downstream decision is returned unchanged: ' +
            (error instanceof Error ? error.message : String(error)))
          return decision
        }
      },
      { prepend: false },
    )
  } catch (error) {
    warn(`could not register the delivery-layer redaction: ${error instanceof Error ? error.message : String(error)}`)
  }
}
