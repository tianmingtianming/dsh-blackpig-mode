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
 *   · REDACT_SECTIONS → 用改写文本替换（保留仍然有用的部分，只删掉教它用被裁工具的那句）
 *
 * 只改投放给模型的 system 段，不动工具 schema（那是 guard 的职责），也不碰
 * persona / goal / present 等仍生效的说明。失败取向与原实现一致：任何异常只记
 * 日志、原样返回 decision，绝不让遮蔽失败打断组装。
 *
 * @module blackpig-model/section-mute
 */

/** Cordis 插件名。 */
export const name = 'blackpig-section-mute'

/** 需要 `systemPrompt` 服务；没有它就不能注册段。 */
export const inject = ['systemPrompt']

/** 目标段：`[段名, 已知 order 兜底]`。 */
const TARGETS = [
  ['harness:source', 10000],
  ['app:web-surface', 10100],
]

/**
 * 整段移除的 section 名。
 *
 * 判据（逐条，2026-12-13 实测核对）：
 *   · tool:pwsh      —— 只讲命令退出码；协调者没有命令工具，整段不适用。
 *   · tool:bash      —— 同上（Windows 下本就不出现，列着防御跨平台 profile）。
 *   · tool:jobs      —— 只讲后台 job 的 job_output / job_kill；协调者没有 job 工具。
 *   · tool:web_fetch —— 只讲 web_fetch 的信任边界；协调者没有 web_fetch。
 */
const MUTE_SECTIONS = new Set([
  'tool:pwsh',
  'tool:bash',
  'tool:jobs',
  'tool:web_fetch',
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
 * @param ctx - preset scope 的插件上下文。
 * @param config - 该行的 `config`（只认 `{ enabled }`）。
 */
export function apply(ctx, config) {
  if (config?.enabled === false) return

  const warn = (message) => {
    try {
      ctx.logger?.warn?.(`blackpig-section-mute: ${message}`)
    } catch {
      // 日志通道不可用不能反过来炸掉会话语义。
    }
  }

  // ── 第一层：同名空段遮蔽（原有机制，对 global 段可靠） ──────────────────
  for (const [sectionName, fallbackOrder] of TARGETS) {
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

  // ── 第二层：投递层按段名移除/改写（对深 scope、同层后注册者同样有效） ──────
  try {
    ctx.on(
      'system-prompt/assemble',
      async (assembly, context, next) => {
        const decision = await next()
        // 下游返回 undefined/非对象时原样交回，绝不「修补」（与 guard 同一取向）。
        if (decision === null || decision === undefined || typeof decision !== 'object') return decision
        if (!Array.isArray(decision.sections)) return decision

        let changed = false
        const sections = []
        for (const section of decision.sections) {
          const sectionName = section?.name
          if (typeof sectionName === 'string' && MUTE_SECTIONS.has(sectionName)) {
            changed = true
            continue
          }
          const replacement = typeof sectionName === 'string' ? REDACT_SECTIONS.get(sectionName) : undefined
          if (replacement !== undefined) {
            changed = true
            sections.push({ ...section, text: replacement })
            continue
          }
          sections.push(section)
        }
        return changed ? { ...decision, sections } : decision
      },
      { prepend: false },
    )
  } catch (error) {
    warn(`could not register the delivery-layer redaction: ${error instanceof Error ? error.message : String(error)}`)
  }
}
