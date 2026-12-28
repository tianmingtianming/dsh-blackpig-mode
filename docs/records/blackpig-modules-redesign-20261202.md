本卡最近全文复核：2026-12-02
关键词：blackpig-coverage-gate blackpig-ctx-reminder runtime-context compaction-basic preset 重设计 2026-12-02 〔2026-12-02 新建〕
# 黑猪三模块重设计（可执行设计稿，2026-12-02） 〔2026-12-02 新建〕
> 本卡只写设计，不改代码、不碰生产、不新增第二篇。旧状态结论按「搜「T1-T7 不通过」」核对：T1/T4 通过，T2/T3/T5/T6/T7 不通过；三个模块不能上线。重设计的目标是把「永久注入」改成「可替换的运行时快照」，把「读源码常量」改成「读运行时配置」，把「看 header 猜协调者」改成「按会话 preset 判定」。〔2026-12-02 新建〕
> 本文引用已有文档一律用强词搜索：旧账搜「T1-T7 不通过」，验证环境搜「bp-vhome」，普通离线 HOME 限制搜「普通离线 HOME」。源码与工具路径按「路径:行号 — 原文」写出，属于可核对的源码证据。〔2026-12-02 新建〕

## 〇、设计依据：七条已查实的宿主能力 〔2026-12-02 新建〕

1. 严格可撤回注入不可行：session log 是唯一真相，`agent.inject()` / `pre-step enter` / `additionalContexts` 都会落盘；普通注入不能「提示一次后撤回」。证据：`dsh-agent\README.md:74-77 — 原文：Agent.ctx is the agent's scoped context: registrations made through it (tools, prompt sections, variables, event listeners, restrictions) apply to that agent alone and unwind on disposal. ... The agent/* events let plugins act on live work without depending on the loop package. agent/pre-step can reject a proposed step or replace the messages entering it`；`dsh-agent-loop\src\agent.ts:469-483 — 原文：for (const message of decision.messages) { if (message.source.kind === 'runtime-context') { if (context !== undefined && !contextAdmitted) { this.session.append('user/message', context, { surfaceOp: 'append' }) ... } } else { this.session.append('user/message', message, { surfaceOp: 'append' }) } } if (context !== undefined && !contextAdmitted) { this.session.append('user/message', context, { surfaceOp: 'append' }) }`；`dsh-agent-loop\src\agent.ts:600-608 — 原文：for (const context of result.additionalContexts) { this.inbox.splice('next-step', this.inbox.nextStep.length, 0, [context]) } ... for (const context of error.partial.additionalContexts) { this.inbox.splice('next-step', this.inbox.nextStep.length, 0, [context]) }`；`dsh-agent-loop\src\agent.ts:734,743 — 原文：const boundaryMessages = session.deriveMessages() ... messages: boundaryMessages`；`dsh-tools\src\contracts.ts:386-389 — 原文：PostToolDecision = | { kind: 'accept'; content?: ContentBlock[]; value?: never; additionalContexts?: UserMessage[] } | { kind: 'accept'; value: JsonValue; content?: never; additionalContexts?: UserMessage[] } | { kind: 'block'; feedback: ContentBlock[]; info?: ToolErrorInfo; additionalContexts?: UserMessage[] }`。〔2026-12-02 新建〕
2. 替代方案是 runtime-context snapshot：用 `ctx.systemPrompt.context()` 注册动态文本，宿主生成 `source.kind='runtime-context', form:'snapshot'` 的 user message；内容变化时生成新快照，宿主在 `agent.ts:471-475` 把旧快照替换掉而不是继续把旧文案当现行事实。证据：`dsh-system-prompt\src\index.ts:520-528 — 原文：context(context: PromptContext): () => void { if (!Number.isFinite(context.order)) { throw new TypeError(...) } return this.layers.effect(this.ctx, layer => layer.contexts.insert(context.name, context), { label: 'systemPrompt.context()' }) }`；`dsh-agent-loop\src\runtime-context.ts:164-179 — 原文：project(sections: readonly ContextSnapshotSection[]): UserMessage | undefined { const previous = this.retained?.sections ... if (previous !== undefined && deepEqualJson(previous, sections)) return ... const intro = this.retained === undefined ? 'The following information describes your current session:' : 'The following information describes your current session. It replaces earlier versions of this context, including any retained in conversation summaries.' ... return createUserMessage({ content: [{ type: 'text', text: snapshot }], source: { kind: SOURCE, form: 'snapshot', sections } }) }`；`dsh-agent-loop\src\agent.ts:471-475 — 原文：if (message.source.kind === 'runtime-context') { if (context !== undefined && !contextAdmitted) { this.session.append('user/message', context, { surfaceOp: 'append' }) contextAdmitted = true } }`。〔2026-12-02 新建〕
3. 限流按会话可行：稳定 id 取 `payload.agent.session.id ?? payload.agent.id`，`agent/status` payload 是 `{agent,status}`，用 `globalThis[Symbol.for(...)]` 的 Map 保存，idle 清理。证据：`dsh-agent\src\runtime-types.ts:301-310 — 原文：Agent status changed (idle ⇄ running) ... @param payload.agent - the agent whose status flipped. @param payload.status - the status just entered (the transition's destination). ... 'agent/status'(this: Scoped<Agent>, payload: { agent: Agent; status: AgentStatus }): void`；`dsh-agent\src\runtime-types.ts:351 — 原文：'agent/pre-step'(this: Scoped<Agent>, payload: { agent: Agent; messages: UserMessage[]; turn: number; step: number; signal: AbortSignal; modelSelection: Readonly<ModelSelection> }, next: () => Promise<PreStepDecision>): Promise<PreStepDecision>`；`blackpig-coverage-gate.mjs:56-65,73-102,109-112,282-318,324-336 — 原文：let current = bag[key]; if (current === undefined || current === null || typeof current !== 'object' || !(current.sessions instanceof Map)) { current = { sessions: new Map() }; bag[key] = current } ... if (session.turns.size > MAX_TURNS_PER_SESSION) { const keys = [...session.turns.keys()].sort((left, right) => left - right); while (keys.length > MAX_TURNS_PER_SESSION) session.turns.delete(keys.shift()) } ... gateState().sessions.delete(sessionId) ... if (payload?.step !== 1) return await next() ... if (payload?.status !== 'idle') return; clearSession(sessionIdOfAgent(payload?.agent))`。〔2026-12-02 新建〕
4. 阈值读运行时配置可行，且不许 grep 源码：`ctx.configEditor.configuration()` 返回 `{entry,inherited,override}[]`，按 `entry.options.id === 'compaction-basic'` 找，effective = `{...inherited, ...override}`，读 `thresholdRatio`；modelPolicies 按 `resolveTargetPolicy` 取当前 provider/model 的精确覆盖；退路是 `ctx.settings.describe()`；最后才用默认 `DEFAULT_THRESHOLD_RATIO=0.8`。证据：`dsh-config-editor\src\index.ts:46-69 — 原文：configuration(): Array<{ entry: Entry; inherited: Record<string, unknown>; override: Record<string, unknown> }> { ... return entries.map(entry => ({ entry, inherited: overridden.has(entry.options.id) ? this.inherited(entry, loaded) : structuredClone((composed.get(entry.options.id)?.config ?? {}) as Record<string, unknown>), override: structuredClone((loaded.patches.findLast(row => row.id === entry.options.id && row.config !== undefined,)?.config ?? {}) as Record<string, unknown>) })) }`；`dsh-settings\src\index.ts:302-332 — 原文：describe(options?: SettingsDescribeOptions): SettingsDescriptor[] { const active = new Set<string>() const descriptors = this.ownerContext.configEditor.configuration().flatMap(({ entry, inherited, override }) => { ... return [{ autoGenerate, ns: entry.options.id as SettingsNamespace, schema: form.toJSON(), revision, applies: 'live' as const, value: options?.redactSecrets ? redacted.value : value, base: options?.redactSecrets ? redactSecrets(form as z<never>, base).value : base, user: options?.redactSecrets ? redactSecrets(form as z<never>, user).value : user, ...options?.redactSecrets ? { secrets: redacted.secrets } : {}, }] }) }`；`dsh-compaction-basic\src\config.ts:20,78,118-138 — 原文：const DEFAULT_THRESHOLD_RATIO = 0.8 ... const thresholdRatio = config.thresholdRatio ?? DEFAULT_THRESHOLD_RATIO ... export function resolveTargetPolicy(config: ResolvedConfig, target: Pick<LlmCallConfig, 'provider' | 'model'>,): ResolvedTargetPolicy { const override = config.modelPolicies.find(policy => (policy.provider === target.provider && policy.model === target.model)) ... thresholdRatio: override?.thresholdRatio ?? config.thresholdRatio }`。〔2026-12-02 新建〕
5. preset 判定可行：`ctx.get('agentPresets').presetForSession(agent.session)` 读 agentPreset projection；该 projection 由 `agent-preset/selected` 事件推进，比 header 可靠；`selectedDefault` 只表示后续会话默认值，不能判当前会话。证据：`dsh-agent-preset-registry\src\index.ts:81-91 — 原文：/** Default preset for a subsequently created session. */ get defaultId(): string { return this.config.selectedDefault.get() ?? this.config.default } ... presetForSession(session: Session): string | null { return this.agentPresetProjectionHandle.stateOf(session) }`；`dsh-agent-preset-registry\src\session.ts:12-13,36-46 — 原文：Reconstruction reads the agentPreset Session projection, never the header alone. ... Current Session preset, initialized from its header and advanced by selection events. export const agentPresetProjectionDefinition = { key: 'agentPreset', stateSchema: agentPresetSchema, init: header => header.agentPreset ?? null, apply: (state, event) => event.type === 'agent-preset/selected' ? event.data.agentPreset : state, wire: { viewSchema: agentPresetSchema, view: state => state }, stateVersion: 1 }`。〔2026-12-02 新建〕
6. 工具面判定必须传 `agent` 本身：`tools.resolve({agent}).view(scope)` 要求 `scope === agent`，传 `agent.ctx` 恒空；这是旧 T1 的根因，留作坑记录但结论必须改。证据：搜「scope bug」命中旧账的 T1 根因；`blackpig-coverage-gate.mjs:176-209 — 原文：const scope = agent?.ctx ?? agent ... const toolSet = await tools.resolve({ agent, modelSelection, signal }) ... const visible = toolSet?.view?.(scope) ... return visible.has(PROGRESS_UPDATE_TOOL)`；`dsh-agent-loop\src\agent.ts:298-303 — 原文：const toolSet = await this.loopCtx.tools.resolve({ agent: this, modelSelection: selection, signal }) ... const decision = await this.dispatch.waterfall('agent/pre-step', { messages: claimed, ...position, signal, modelSelection: selection }, ...)`。〔2026-12-02 改·事实〕
7. 普通离线 HOME 不等于黑猪功能可复现：preset 绑定、registry、CLI/headless 限制会让普通离线环境验不到真实黑猪路径；`dsh-verify` PASS 也不等于功能可用。证据：搜「普通离线 HOME」:81 — 原文：普通离线 HOME / CLI 的端到端限制：preset 绑定要求有 scope 的 ctx，而 agent ctx 天生可能不带；有真 registry 时黑猪 compose 返回 null，不要 registry 时整行 pending，塞替身 provider 又会让子会话不带 preset；CLI 进不去 desktop，headless 明确拒绝 preset 会话。本轮六机制的真实会话验证是在宿主运行时 + 生产 profile 只读副本的专用 e2e2-home 里做的，不等于普通 dsh 离线 HOME 能复现；「dsh-verify PASS」仍不等于「黑猪功能能用」。〔2026-12-02 改·事实〕

## 一、三个模块各自的新职责与边界 〔2026-12-02 新建〕

`blackpig-task-list` 负责清单事实：注册 `blackpig_new_task_list` / `blackpig_progress_update`，维护按会话分桶的 TaskItem 列表、turn 戳、revision，向闸门暴露只读快照接口；它不注册运行时上下文、不注入提示、不读 compaction 或 preset。输出是工具回执（`ok`/`message`/可选 `reason`/`sessionId`/`items`/`counts`/`kept`），内部 TaskItem 可带 `updatedAt`，但工具输出必须继续裁剪成 strict schema 允许的字段。〔2026-12-02 改·事实〕

`blackpig-coverage-gate` 负责「本回合是否已整理清单」的判定与闸门文本：读 task-list 的会话桶和 `tool/call` 事实，按会话计数；用 `agent.ctx.systemPrompt.context()` 注册名为 `blackpig-gate` 的 runtime-context section，文本只表达当前状态（缺清单时为 `[TASK-LIST GATE] ...`，已整理时为空或中性放行句）。它不再返回 `{kind:'enter', messages:[...]}` 注入永久消息，不再使用 `GATE_SOURCE_KIND='blackpig-task-list-gate'` 作为计数依据。〔2026-12-02 改·事实〕

`blackpig-ctx-reminder` 负责上下文风险提醒：读 effective `thresholdRatio`，算 `reminderPct = thresholdRatio * 100 - 15` 与 `resetPct = reminderPct - 15`；监听 `compaction/summary` 按 compactionId 去重，监听 `contextPressure` 做滞回；用同样机制注册名为 `blackpig-ctx-reminder` 的 runtime-context section，文本为 `[CONTEXT] ...`。它不写 task-list、不管闸门，也不使用 `agent.inject()` 投递永久 notice。〔2026-12-02 改·事实〕

三者边界用一句话记：task-list 写事实，coverage-gate 读事实并写 gate section，ctx-reminder 只读压缩/压力事实并写 reminder section；两个 section 由宿主合成同一个 runtime-context snapshot，任何模块都不允许直接改用户消息数组。〔2026-12-02 新建〕

## 二、blackpig-coverage-gate：snapshot 替代注入与 T1–T4 新判据 〔2026-12-02 新建〕

实现方式：在确认是当前黑猪会话后，在 `agent.ctx` 上注册 `ctx.systemPrompt.context({name:'blackpig-gate', order:<固定小数>, text:()=>gateTextFor(agent)})`；provider 每次 assemble 读取同一会话的 state，返回空字符串表示本 section 退出快照。宿主把非空 sections 合成 `source.kind='runtime-context', form:'snapshot'` 的 user message；内容未变时 `deepEqualJson(previous, sections)` 命中，不新增快照；内容变化时宿主追加一条新快照并在 intro 里声明它替换旧版本。〔2026-12-02 新建〕

`gateTextFor(agent)` 的判定顺序固定：① 用 `payload.agent.session.id ?? payload.agent.id` 取 sessionId，取不到返回空；② 用 `presetForSession(agent.session)` 确认 `blackpigmodel`，否则返回空；③ 用 `tools.resolve({agent, modelSelection, signal}).view(agent)` 确认 `blackpig_progress_update` 在面上，scope 必须传 agent 本身；④ 读 `taskListUpdatedThisTurn(sessionId, turn)` 或本回合 `tool/call` 事实，已整理返回空；⑤ 本会话 gate-on 次数未超限则返回 `[TASK-LIST GATE] ...`，否则返回空并 warn。〔2026-12-02 改·事实〕

限流从「每 turn 最多 2 次注入」改成「每 session 最多 2 次 gate-on 状态」：state 记 `gate.gateCount` 和 `gate.lastGateText`；同一 gate 文本重复不算新次数（`deepEqual` 由宿主兜底），从有 gate 变成无 gate 再变回有 gate 才算下一次；idle 清会话的 gate/reminder 临时项，但不清 task-list 正文。〔2026-12-02 改·事实〕

| 编号 | 新判据（可证伪） | 抓什么真实产物 |
|---|---|---|
| T1 | 不调清单工具直接回答时，最新 runtime-context snapshot 的 text 含 `[TASK-LIST GATE]`，且出站请求 messages 中含该 snapshot；不得出现 `source.kind='blackpig-task-list-gate'` 的 notice | 出站 body 的 `messages[]`、会话事件的 `user/message`、snapshot 的 `source.form/sections` |
| T2 | 先调清单工具再回答时，最新 runtime-context snapshot 不含 `[TASK-LIST GATE]`；旧日志里曾出现 gate 不算失败，但不得再 `agent.inject()` 或产生新的 gate notice | 工具调用前后各一份出站 body，对比最新 snapshot 的 text/sections |
| T3 | 连续 3 个 prompt 不调清单工具，gate-on 状态切换总数 ≤2；第 3 轮放行时最新 snapshot 不含 gate；按 session 计数不是按 turn 计数 | 3 轮 `turn/end.reason.kind`、state 快照、每轮出站 body 的 gate marker |
| T4 | `standard` preset 会话没有 gate section，出站 body 与会话事件中没有 `[TASK-LIST GATE]`，也不注册 gate context | `session/create` 的 `agentPreset`、出站 body、runtime-context sections、工具面 `blackpigTools` | 〔2026-12-02 改·事实〕

T1–T4 的通过口径统一改成「看最新 snapshot 文本和 sections」，不再统计永久 `[TASK-LIST GATE]` 消息数量；旧消息仍在 session log 是宿主事实，不作为失败证据。〔2026-12-02 改·事实〕

## 三、blackpig-ctx-reminder：effective 阈值、去重、preset 与 T5–T7 新判据 〔2026-12-02 新建〕

阈值读取顺序固定为三层：① `ctx.configEditor.configuration()` 找 `entry.options.id === 'compaction-basic'`，`effective = {...inherited, ...override}`；② 若当前 provider/model 命中 modelPolicies，用与 `resolveTargetPolicy` 相同的精确匹配规则取 `override.thresholdRatio ?? effective.thresholdRatio`，否则用 effective 顶层 `thresholdRatio`；③ 读不到时退 `ctx.settings.describe()` 的 live form；④ 仍读不到才用 `DEFAULT_THRESHOLD_RATIO=0.8`，并 warn 一次。全程禁止 grep 源码，禁止再从 `src/config.ts` 正则抠常量。〔2026-12-02 改·事实〕

去重与滞回：compaction 触发用 `compaction/summary` 的 `data.compactionId` 作为 Set key，同 session 同 id 只把 reminder section 置为 `[CONTEXT]` 一次；压力触发用 `reminderPct/hysteresis` 的 `atPct` 布尔量，占用回落到 `resetPct` 以下才允许再次置位。section 文本不变时宿主不会生成新快照，因此「只出现一次」在新判据里等于「只有一次 snapshot 状态切换把 `[CONTEXT]` 置入」。〔2026-12-02 改·事实〕

preset 筛选：每次触发与每个 provider 计算文本前都调用 `ctx.get('agentPresets').presetForSession(agent.session)`，只有返回 `blackpigmodel` 才允许非空 reminder section；`defaultId/selectedDefault` 只做后续会话默认值，不参与当前会话判定。子会话仍按 header 排除，但 header 不再是「是否黑猪」的判据。〔2026-12-02 改·事实〕

| 编号 | 新判据（可证伪） | 抓什么真实产物 |
|---|---|---|
| T5 | 在 overlay 里真正启用 compaction-basic 后，`compaction/summary` 事件 >0；同一 `compactionId` 只造成一次 `[CONTEXT]` 置入；之后 snapshot 状态不再因同一 id 变化 | `bp-probe-events-*` 的 `compactionEvents[]`、会话 `user/message` 的 runtime-context snapshot、state 快照 |
| T6 | 把 effective thresholdRatio 从 0.8 改成 0.6（并同步 modelPolicies/headroomTokens/maxTokens）后，reminderPct 从 65 变成 45；出站请求在实测占用 ≥45% 时出现 `[CONTEXT]`，<35% 不出现；不得出现固定 65% | `configEditor.describe()` 输出、overlay 配置、出站 body 的 `contextPressure` 与 snapshot text |
| T7 | `standard` preset 会话的 reminder section 恒空；出站 body 与 session log 没有 `[CONTEXT]`；`blackpigmodel` 对照会话同条件下有 | `session/create` 的 `agentPreset`、`presetForSession` 返回值、两路出站 body 对比 | 〔2026-12-02 改·事实〕

T5/T6/T7 全部以真实压缩事件、真实配置读取结果、真实出站请求为证据；只要 `compaction/summary` 为 0，T5 记为「没验到」而不是通过。〔2026-12-02 改·事实〕

## 四、blackpig-task-list：工具契约保持 schema 严格 〔2026-12-02 新建〕

工具 schema 不改：`parameters` 与 `output.schema` 继续 `additionalProperties:false`，`required` 只放 `ok`/`message`，`items[]` 只暴露 `id`/`text`/`status`（有 note 时加 `note`）；`updatedAt` 只能留在内部 TaskItem，输出前用 `toOutputItems` 投影裁掉。新增字段一律不加——schema 不允许就不加，任何要跨模块共享的新信息放进程内 state，不进模型可见工具契约。〔2026-12-02 改·事实〕

给前两者读的内部接口固定为三个纯函数：`taskListSnapshot(sessionId, turn)` 返回 `{items, turn, revision, satisfied}`；`taskListUpdatedThisTurn(sessionId, turn)` 保留布尔口径；`taskListRevision(sessionId)` 给 snapshot provider 做变化判断。三个接口只读，不创建空桶，不改变 turn，不抛错；读不到按空表处理。〔2026-12-02 新建〕

共享方式仍走 `globalThis[Symbol.for('dsh-blackpig-mode:redesign:v2')]` 的 sessions Map，而不是模块 import：task-list 在 preset 作用域写桶，coverage-gate 在 profile 作用域读同一桶；HMR 重载任一模块只重建函数，不重建全局表。〔2026-12-02 新建〕

## 五、状态存储结构：dsh-blackpig-mode:redesign:v2 〔2026-12-02 新建〕

建议形状如下（进程内、不落盘、不进工具 schema）：〔2026-12-02 新建〕

```text
globalThis[Symbol.for('dsh-blackpig-mode:redesign:v2')] = {
  version: 2,
  sessions: Map<sessionId, {
    preset: string | null,
    createdAt: number,
    lastSeenAt: number,
    taskList: { items: TaskItem[], turn: number, revision: number },
    gate: {
      turns: Map<turn, { called: boolean, gateOn: boolean, snapshotText: string | null }>,
      gateCount: number,
      lastGateText: string | null,
    },
    reminder: {
      atPct: boolean,
      compacted: Set<compactionId>,
      lastThresholdSignature: string | null,
      lastReminderPct: number | null,
    },
    contexts: { gateRegistered: boolean, reminderRegistered: boolean },
  }>,
}
```
〔2026-12-02 新建〕

按 session 分桶的键用 `payload.agent.session.id ?? payload.agent.id`；`agent/status` 收到 `status:'idle'` 时立即清 `gate.turns`、`gate.lastGateText`、`reminder.atPct`、`contexts`，保留 `taskList` 与 `reminder.compacted` 以防同一 compactionId 回放重复提醒；整桶只在 TTL 或 LRU 淘汰时删除。〔2026-12-02 改·事实〕

防膨胀上限建议：MAX_SESSIONS=256、MAX_TURNS_PER_SESSION=64、MAX_COMPACTION_IDS=64、MAX_TASK_ITEMS=40；超限时按 `lastSeenAt` 淘汰最旧会话，会话内按 turn 数字升序删旧 turn，compacted Set 删最早插入项；阈值会从运行时配置读，若将来宿主给出现成上限，以宿主为准。〔2026-12-02 新建〕

## 六、风险：快照仍会落一条日志 〔2026-12-02 改·事实〕

runtime-context 第一次生成时宿主仍会 `session.append('user/message', context, {surfaceOp:'append'})`，内容变化时也仍会追加新快照；所以只能做到「旧快照不再被当作现行事实、不再产生永久 notice」，做不到「一条日志都不落」。证据：`dsh-agent-loop\src\agent.ts:469-483 — 原文：this.session.append('user/message', context, { surfaceOp: 'append' })`；`dsh-agent-loop\src\runtime-context.ts:164-179 — 原文：It replaces earlier versions of this context, including any retained in conversation summaries.`。〔2026-12-02 改·事实〕

如果产品要求「一条都不落」，只能改宿主：提供不进 session log 的 transient context 通道，或修改 `RuntimeContext.project` 与 surface 的替换语义；插件层不要伪造方案，也不要再退回 `agent.inject()` / `{kind:'enter'}` / `additionalContexts`，这三条都会落盘。〔2026-12-02 改·事实〕

## 七、验证策略：离线先行、抓真实产物、按新 T1–T7 判定 〔2026-12-02 新建〕

所有改动先在 `_bp-vhome` 离线副本做：从生产只读同步到 `_bp-vhome\.dsh\profiles\desktop` 与 `livetest` 两个副本，先查 sha256 一致再改；用现成 `run-probe.cmd` / `run-cases.ps1`，先查端口不占用；不写生产、不重启生产 DSH、不拿普通离线 HOME 冒充黑猪功能验证。用法搜「bp-vhome」，普通离线 HOME 限制搜「普通离线 HOME」。〔2026-12-02 新建〕

每项测试必须抓真实产物：`bp-probe-calls-<case>.json` 的出站 body（`purpose:null` 的 turn 请求、messages、toolCount、blackpigTools）、`bp-probe-events-<case>.json` 的 `hookTrace`/`turns[].events`、`bp-probe-case-<case>.json` 的 `turnEnd.reason.kind`/`compactionEvents[]`、`session/create` 的 `agentPreset`、`configEditor.describe()` 输出、以及 state 快照；判本次产物要看 `RESULT` 行、mtime 与本轮端口，旧 evidence 不算。〔2026-12-02 新建〕

T5/T6 必须在 probe overlay 里单独启用作用域受限的 `compaction-basic`，并同时给 `modelPolicies`、`headroomTokens`、`maxTokens`，否则压缩不触发或阈值被第二项压低；`contextPressure` 分子取适配器回报的 provider usage，桩适配器回报多少就验多少，不拿公式当结果。〔2026-12-02 改·事实〕

上线门槛：T1–T7 新判据全通过，且没有新 `[TASK-LIST GATE]` notice、`[CONTEXT]` notice、`agent.inject()` 永久消息；任一不通过或没验到，就不上线、不同步生产、不重启 DSH。当前生产注册遗留风险仍按旧账处理：搜「T1-T7 不通过」，用户决定前不得动生产注册。〔2026-12-02 改·事实〕
