/**
 * blackpig-effort-ceiling — 用户选定的「子代理思考强度上限」的**唯一**判据（纯叶子模块）。
 *
 * ── 上限是什么 ────────────────────────────────────────────────────────────────
 * 用户在子代理面板（`client.js` 的两级菜单）里选定 model + 推理等级，`blackpig-subagent-model`
 * 把这一组选择按**根会话 id** 存进 `overrides.json`。用户选的那个推理等级就是「这个根会话
 * 派出去的子代理最多能思考到哪一档」—— 协调者（以及它下面的 worker，只要还是走本包的两个
 * 派活工具）在 `reasoning_effort` 里指定的档位**不得超过**它。
 *
 * ── 判据只有三条（逐条说清，别在下游再写第二套）────────────────────────────────
 *   · **没选上限** ⇒ 什么都不管。覆盖里没有 `reasoningEffort`（用户只选了模型 / 选了
 *     Default 档）就是没选上限，行为与改前逐字一致（`state: 'none'`）。
 *   · **同一模型**（provider + model 都是 opaque 字符串，逐字相同）⇒ 用宿主
 *     `llm.resolveModelInfo(provider, model)` 给**该模型自己**的有序档位数组比下标：
 *     `requested 的下标 <= ceiling 的下标` 才放行。档位 id 是 opaque 字符串，**没有**跨模型
 *     的等级表，也不按名字猜（`off` / `low` / `high` 只是名字，不是序）。
 *   · **不同模型 / 目录不可得 / 任一端不在该模型的档位表里** ⇒ 排不到同一条有序链上 ⇒
 *     **保守拒绝** `effort-ceiling-unverifiable`，消息里说清是哪一种、以及怎么绕开
 *     （省略 `reasoning_effort` 保持 worker 现档，或改用用户选定的模型）。查不到 ≠ 无上限，
 *     也 ≠ 低于上限 —— 一律不猜。
 *
 * ── 它不管什么 ────────────────────────────────────────────────────────────────
 *   · 不读盘、不写盘、不认识 ctx、不调宿主、无 apply()：纯函数，可单独单元验证。
 *   · 不管「协调者没指定的档位」（`requested` 为空）：那不是协调者控制的调档，不改行为。
 *     现存闸已经把多档模型上的省略拒成 `reasoning-effort-required`，所以这里不重复判。
 *
 * ── 层级纪律（这就是它单独成文件的原因）────────────────────────────────────────
 * profile 层（`blackpig-subagent-model.mjs`）与 preset 层（`blackpig-roster.mjs` /
 * `subtalk.mjs`）**都** import 本文件，谁也不用反过来 import 对方：profile 层 import
 * preset 层插件会把挂载关系搞乱。上层「读上限」的那一步（走父链 + 读 `overrides.json`）
 * 留在 `blackpig-subagent-model.mjs` 的 `readCallerEffortCeiling()`，它 import 本文件。
 *
 * @module blackpig-mode/blackpig-effort-ceiling
 */

/** 判定状态：没有选上限（行为与改前一致）。 */
export const EFFORT_CEILING_NONE = 'none'

/** 判定状态：本调用没有指定档位（不是协调者控制的调档）。 */
export const EFFORT_CEILING_NO_REQUEST = 'no-request'

/** 判定状态：请求档位在上限之内（含正好等于上限）。 */
export const EFFORT_CEILING_WITHIN = 'within'

/** 拒绝码：请求档位高于用户上限。 */
export const EFFORT_CEILING_EXCEEDED = 'effort-ceiling-exceeded'

/**
 * 拒绝码：无法把请求档位与上限排到同一条有序档位链上
 * （不同模型 / 档位表里没有这两个 id / 模型或档位表不可得）。
 */
export const EFFORT_CEILING_UNVERIFIABLE = 'effort-ceiling-unverifiable'

/** provider / model / 档位 id 都是 opaque 值：只要求非空字符串，**不 trim、不归一**。 */
function valueIdOf(value) {
  return typeof value === 'string' && value !== '' ? value : ''
}

/**
 * 把「上限」归一成 `{ provider, model, effort }`；不是一条完整上限时返回 `null`。
 *
 * 认两种输入形状：`{ provider, model, effort }`（归一后的）与
 * `{ provider, model, reasoningEffort }`（`overrides.json` 里那条覆盖的原样记录）。
 * 没有 `effort` / `reasoningEffort` ⇒ `null`（= 没选上限，不是「选了最低档」）。
 *
 * @param value - 覆盖记录或已归一的上下限。
 * @returns {{ provider: string, model: string, effort: string }|null}
 */
export function ceilingOf(value) {
  if (value === null || typeof value !== 'object') return null
  const provider = valueIdOf(value.provider)
  const model = valueIdOf(value.model)
  const effort = valueIdOf(value.effort) || valueIdOf(value.reasoningEffort)
  if (provider === '' || model === '' || effort === '') return null
  return { provider, model, effort }
}

/**
 * 从「用户保存的子代理覆盖」里取上限（`ceilingOf()` 的语义化别名；覆盖里字段名是
 * `reasoningEffort`）。只读，不改入参。
 *
 * @param override - `readRootModelOverride()` 的返回值（或 `null`）。
 * @returns {{ provider: string, model: string, effort: string }|null}
 */
export function ceilingOfOverride(override) {
  return ceilingOf(override)
}

/**
 * 档位表 → 有序 id 数组（`modelEffortCatalogOf()` 成功结果的形状）。
 *
 * **顺序就是宿主给的顺序**（低 → 高），本模块不重排、不按名字排序、不设等级表。
 * 坏项（非对象 / 空 id / 重复 id）直接跳过，不猜它排在哪。
 *
 * @param catalog - `{ efforts: Array<{ id: string }> }`（可为 null）。
 * @returns {string[]}
 */
export function effortTierIdsOf(catalog) {
  const efforts = Array.isArray(catalog?.efforts) ? catalog.efforts : []
  const ids = []
  const seen = new Set()
  for (const item of efforts) {
    if (item === null || typeof item !== 'object') continue
    if (typeof item.id !== 'string' || item.id === '' || seen.has(item.id)) continue
    seen.add(item.id)
    ids.push(item.id)
  }
  return ids
}

/**
 * 一个档位在该模型有序档位表里的下标（不在表里 / id 不合法 ⇒ -1）。
 *
 * @param catalog - 档位表。
 * @param effortId - 档位 id（opaque，逐字比较）。
 * @returns {number} 下标或 -1。
 */
export function effortTierIndexOf(catalog, effortId) {
  if (typeof effortId !== 'string' || effortId === '') return -1
  return effortTierIdsOf(catalog).indexOf(effortId)
}

/**
 * 上限判定 —— 两个入口（`blackpig_subagent_preset` 的新派 / 复用、`blackpig_send_to_subagent`
 * 的续派 / 调档）共用的**唯一**一份。
 *
 * @param {object} input
 * @param {object|null} [input.ceiling] - 用户上限（`{provider, model, effort}` 或覆盖记录）；
 *   `null`/`undefined` = 没选上限。
 * @param {object|null} [input.target] - 这次档位会落到哪个模型上（`{provider, model}`）。
 * @param {object|null} [input.targetCatalog] - **目标模型自己的**档位表（`modelEffortCatalogOf`）。
 * @param {string|undefined} [input.requested] - 本次调用要设的档位 id（省略 = 没指定）。
 * @returns {{ ok: true, state: string, ceiling: object|null, requested?: string }
 *   | { ok: false, state: string, code: string, ceiling: object, requested: string,
 *       message: string, nextAction: string }}
 */
export function judgeEffortCeiling({ ceiling, target, targetCatalog, requested } = {}) {
  const cap = ceilingOf(ceiling)
  if (cap === null) return { ok: true, state: EFFORT_CEILING_NONE, ceiling: null }
  if (typeof requested !== 'string' || requested === '') {
    return { ok: true, state: EFFORT_CEILING_NO_REQUEST, ceiling: cap }
  }
  const capText = `${cap.provider}/${cap.model} at ${JSON.stringify(cap.effort)}`
  const targetProvider = valueIdOf(target?.provider)
  const targetModel = valueIdOf(target?.model)
  if (targetProvider === '' || targetModel === '') {
    return {
      ok: false,
      state: 'unverifiable',
      code: EFFORT_CEILING_UNVERIFIABLE,
      ceiling: cap,
      requested,
      message:
        `the model reasoning_effort=${JSON.stringify(requested)} would apply to is unknown, so it cannot be checked ` +
        `against the user's cap on child reasoning strength (${capText}). Nothing was dispatched or sent.`,
      nextAction:
        'dispatch to a model whose provider/model is known, or omit reasoning_effort to keep the current effort',
    }
  }
  if (targetProvider !== cap.provider || targetModel !== cap.model) {
    return {
      ok: false,
      state: 'unverifiable',
      code: EFFORT_CEILING_UNVERIFIABLE,
      ceiling: cap,
      requested,
      message:
        `reasoning_effort=${JSON.stringify(requested)} applies to ${targetProvider}/${targetModel}, but the user capped ` +
        `child reasoning strength on ${capText}. Effort tiers are ordered per model only (the host tier list of that ` +
        'exact provider/model), so these two cannot be compared - this is a refusal, not a downgrade. ' +
        'Nothing was dispatched or sent.',
      nextAction:
        `omit reasoning_effort to keep the worker's current effort, or use the model the user selected (${cap.provider}/${cap.model})`,
    }
  }
  const ids = effortTierIdsOf(targetCatalog)
  const capIndex = ids.indexOf(cap.effort)
  const wantIndex = ids.indexOf(requested)
  if (capIndex < 0 || wantIndex < 0) {
    const listed = ids.length === 0 ? '(the model reports no effort tiers)' : ids.join(', ')
    const missing = capIndex < 0 && wantIndex < 0
      ? `neither the cap id ${JSON.stringify(cap.effort)} nor the requested id ${JSON.stringify(requested)}`
      : capIndex < 0
        ? `the cap id ${JSON.stringify(cap.effort)}`
        : `the requested id ${JSON.stringify(requested)}`
    return {
      ok: false,
      state: 'unverifiable',
      code: EFFORT_CEILING_UNVERIFIABLE,
      ceiling: cap,
      requested,
      message:
        `cannot order reasoning_effort=${JSON.stringify(requested)} against the user's cap (${JSON.stringify(cap.effort)}) ` +
        `for ${targetProvider}/${targetModel}: that model's effort tier list contains ${missing}. Reported tiers: ${listed}. ` +
        'The catalog may have changed since the cap was picked (or the tier list is unreadable), so the comparison is ' +
        'refused rather than guessed. Nothing was dispatched or sent.',
      nextAction:
        'omit reasoning_effort to keep the worker\'s current effort, or re-pick (or clear) the child model in the panel so the cap matches this catalog',
    }
  }
  if (wantIndex > capIndex) {
    const allowed = ids.slice(0, capIndex + 1)
    return {
      ok: false,
      state: 'above',
      code: EFFORT_CEILING_EXCEEDED,
      ceiling: cap,
      requested,
      message:
        `reasoning_effort=${JSON.stringify(requested)} is above the user's cap for child reasoning strength ` +
        `(${JSON.stringify(cap.effort)} = tier ${capIndex + 1} of ${ids.length} on ${targetProvider}/${targetModel}; ` +
        `tiers are ordered low to high in the host catalog list: ${ids.join(', ')}). Allowed at or below the cap: ` +
        `${allowed.join(', ')}. The cap is the user's choice in the subagent panel and a coordinator cannot raise it. ` +
        'Nothing was dispatched or sent.',
      nextAction: `pass reasoning_effort as one of: ${allowed.join(', ')}`,
    }
  }
  return { ok: true, state: EFFORT_CEILING_WITHIN, ceiling: cap, requested }
}