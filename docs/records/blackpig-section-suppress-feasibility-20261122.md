# 「system prompt 段遮蔽」方案 —— 设计验证报告（dry-run，未动生产）

> **结论先行：方案不可行。** 两条判据都抓不到要抓的东西，且遮蔽的作用粒度（section）比判据的作用粒度（段落）粗一个数量级。
> 只做技术验证 + dry-run 实测：**未改任何生产文件、未动 profile/node_modules、未重启 DSH、未发版**。
> 工作区 `C:\Users\Administrator\Documents\deepseek-harness\default-workspace`；DSH **0.2.2-rc.5**；黑猪包 **1.0.10**（磁盘）。
> 时间 **2026-11-22（+08:00）**。
> 证据强度标注：**[实测]** = 本机跑出来的数字 / **[源码级]** = asar 或插件源码原文 / **[未确定]** = 我做不到或没做。

---

## 0. 三个决定性事实（先看这个，后面全是证据）

| # | 事实 | 后果 | 强度 |
|---|---|---|---|
| **F1** | **33 个「段」只对应 11 个 section。** 人格 20 段 = **一个** `deployment:persona-prefix`（9,649 字符）；mnemon 5 段 = 3 个 section。 | 遮蔽的最小单位是 section，不是段落。**你想删的第 5 段（"One dispatch tool"）和你想留的第 2 段在同一个 section 里 —— 要么全留，要么全删。** | [实测]+[源码级] |
| **F2** | **R1 在真实数据上抓到 2 段 / 535 字符，正确率 0/2。** 两段都是**负面教学**（"`subagent` 不在你面上，别去找"、"没有 `team_task_create` 你才是 solo"）—— 正是任务点名要先验的误伤形态，而且第 5 段正是人格第 4 段。 | R1 把「教模型别用不存在的工具」误判成「教模型用不存在的工具」。**这是判据方向性错误，不是阈值问题**（加阈值重跑仍误伤，见 §3.4）。 | [实测] |
| **F3** | **6,441 字符死文本，R1 命中 0 字符；R2 最多命中 259 字符；mnemon 那 4,855 字符遮蔽后会被宿主瀑布原样复活。** | 就算判据完美，可遮蔽面也只有 ~1,586 字符（见 §5）。**方案天花板 ≈ 目标的 24%，且判据命中率 0%。** | [实测]+[源码级] |

**一句话**：判据（按工具名）和病灶（按 section 归属）是两个不相干的坐标系，交不上。

---

## 1. Q1 — `assemble` 能不能用来枚举 section 名称与文本？

### 1.1 签名与返回结构（源码级，确定）

`dsh/node_modules/@deepseek-ai/dsh-system-prompt/src/index.ts`

- **L621**：`async assemble(context: AssembleContext = {}): Promise<PromptAssembly>`
- **L132-134**：`interface PromptAssembly extends PromptPresentation { tools: ToolSchema[] }`
- **L125-129**：`interface PromptPresentation { sections: AssembledSection[]; contexts: AssembledContext[]; variables: Record<string, string | undefined> }`
- **L93-100**：
  ```ts
  export interface AssembledSection {
    /** The contributing section's unique name. */
    name: string
    /** The resolved (but not yet interpolated) section text. */
    text: string
    /** Whether to interpolate prompt variables. Defaults to true; false preserves literal text. */
    interpolate?: boolean
  }
  ```

**判定：`assemble()` 的返回值里 `sections[].name` 与 `sections[].text` 都在 —— 枚举名称与文本在数据上完全可行。**（`order` 不在返回值里，但遮蔽不需要 order。）

### 1.2 调用有没有副作用？（这是真正的坑）

`assemble()` 本身**不**发 `system-prompt/change`：该事件只在 `ScopedLayers.effect()` 的注册/释放路径上发（`dsh-scope/src/store.ts:260` 与 `:262`，`const notify = options.notify ?? true`），而 `assemble()` 走的是纯读路径（`src/index.ts:638` `this.layers.merge(...)`，无 effect）。**但它会把整条 `system-prompt/assemble` 瀑布跑一遍**（L684-687），于是所有第三方监听器都被触发。本机实测有副作用的监听器至少三个：

| 监听器 | 位置 | 副作用 | 强度 |
|---|---|---|---|
| **mnemon** | `dsh-mnemon/lib/index.js:623769` `async assemblePrompt(assembly, context, next)`，函数体：`this.cancelIdleReview(true)`；`await this.memoryTurn?.begin(turn, context.signal)` | **会真的开一个记忆轮**（`begin` 不是纯读）并取消 idle review | [源码级] |
| **working-directory** | `dsh-working-directory/lib/index.js:70-72`：`await this.ensure(context.agent, context.signal)` | 触发一次目录 `ensure()`（会 FS） | [源码级] |
| **blackpig-guard** | `guard-v10.mjs:3424` `guardNoticeShown.add(agent)` | **一次性窗口被吃掉**：干跑一次 assemble 就把「守卫未生效」提醒标记成已发，且写一条 error 日志（`:3417`） | [源码级] |

另外 `assemble()` 内会调用**全部** tool provider 与 variable provider（L647-658），意味着 `ToolsService` 构造里的 provider 会跑 `selectExecutor(scope)`（`dsh-tools/src/index.ts:113-117`），scope 无 executor 时沿链回落到 root；root 也没有则抛 `ToolExecutorUnavailableError`。

**判定：`assemble()` 可以枚举，但「无副作用」不成立。**在 `agent/created` 干跑一次等于替该会话花掉 mnemon 的一次 `begin()` 和 guard 的一次性提醒。**不建议**作为枚举手段。

### 1.3 更干净的枚举路径（源码级 + 已有生产先例）

编译产物里 `layers` 是**普通实例字段**，不是 `#private`：

`dsh/node_modules/@deepseek-ai/dsh-system-prompt/lib/index.js`
```js
var SystemPrompt = class extends Service {
	static Config = z.object({ ... });
	layers = new ScopedLayers((scope) => new PromptLayer(scope), () => {
		this.ctx.emit("system-prompt/change");
	});
```
（`src/index.ts:446` 写的是 `private readonly layers`，TS `private` **编译后就是普通字段**，运行时可达。我 grep 过编译产物：`has #layers: false`、`has this.layers: true` —— [实测]）

配套的读方法全部是公开方法（`dsh-scope/src/store.ts`）：
- `merge(scope, pick)` **L208-217**：`const merged = new Map(pick(this.global).entries()); for (const layer of this.chainLayers(scope)) { ... merged.set(name, value) }` → **一次拿到该 scope 生效的全部 section（含遮蔽语义）**
- `chainLayers(scope)` **L192-199**、`peek(scope)` **L180-183**

于是：`sp.layers.merge(agentScopeKey, l => l.sections).keys()` = 全部 section 名；`.get(name).text` 还能拿到 provider（函数则按需以 `assembleContextFor(agent)` 求值）。

**这不是我发明的野路子** —— 黑猪 guard 生产代码已经在用同一层耦合：`guard-v10.mjs:1374` `const view = typeof tools?.view === 'function' ? tools.view(agent) : undefined`，而 `view()` 在 `dsh-tools/src/index.ts:199` 同样写成 `private view(...)`。

**判定：枚举地基成立，但走的是「运行时读私有字段」，不是宿主公开契约。** 它零瀑布、零副作用、零成本；代价是升级可能改名。对本方案这种「要判定全量 section」的需求，这是唯一不产生副作用的路。

> 宿主**没有**任何公开枚举 API。`getSectionOrder(name)` 需要先知道名字（`src/index.ts:501-503` 就是 `return SECTION_ORDERS[name]`，一张 33 项常量表），`SECTION_ORDERS` 只覆盖宿主自己的命名，**不含 `mnemon:*` / `app:web-surface` / 插件自定义名**。所以「靠 getSectionOrder 枚举」不成立。

---

## 2. Q2 — 怎么拿某个 agent 的可见工具集？`agent/created` 时刻拿到的是裁过的吗？

### 2.1 两个函数，语义完全不同（源码级）

`dsh-blackpig-mode/guard-v10.mjs`

| 函数 | 行号 | 实现 | 返回 |
|---|---|---|---|
| `visibleToolNames(ctx, agent)` | **1346-1362** | 先 `agent?.ctx?.tools` 再 `ctx.get('tools')`，各自调 `visibleNamesOf` | **已过滤的可见集**（含本层） |
| `visibleNamesOf(tools, agent)` | **1371-1408** | `tools.view(agent).visible` 的 keys，兜底 `schemas()/sdkSchemas()` | 同上 |
| `fullToolNames(ctx, agent)` | **1433-1459** | `registry.view(agent).restrictableNames` | **未过滤的完整继承集（全局层+祖先层，不含本层）** |

宿主侧定义（`dsh-tools/src/index.ts`）：
- **L51-60** `interface ToolView { visible; registrations; knownNames; restrictableNames }`
- **L199-227** `private view(scope)`：继承层 `if (layers.every(layer => layer.admits(name))) visible.set(...)`（**这就是 restriction 过滤点**，L214）；本层 `if (own !== undefined) { for (const [name, registration] of own.tools.entries()) { visible.set(name, registration.definition) } }`（**本层无条件可见，L219-225**）

### 2.2 `agent/created` 时刻拿到的是什么？—— **既不是「已裁过」，也不是「最终集」**

三条源码依据：

1. **时序**：`dsh-agent/src/index.ts:101-114` 明确「Everything registered through `agentCtx` ... exists before `agent/created`, and the first prompt assembly」，且 `:564` 是 `await this.ctx.serial(entry.carrier, 'agent/created', {...})` —— 串行、逐监听器 await。所以 `agent/created` **在首次组装之前**（guard 自己的注释 `:53` 也这么写：`只在两个安全窗口装：agent/created（首次组装之前）与 tools/post-execute`）。
2. **裁剪顺序**：guard 的 `sync()` 在 `agent/created` 里**现算现装**：`deny = fullToolNames − keep`，然后 `agent.ctx.tools.restrict()`。所以在 guard 自己的监听器执行**之前**读到的是**未裁的完整集**；**之后**才是裁过的。
3. **还不是最终集**：guard 自己记录了这个竞态（`:2109-2117`）：「本守卫与 `tool-agent-team` 都挂在 `agent/created` 上，守卫先跑就看不见团队工具……实测同一进程里两个黑猪会话一个 29 工具、一个 23 工具，差集恰好是这 6 个」。

**判定：`agent/created` 时刻既不是「已裁过」，也不是「最终集」，而是「本插件之前的监听器成果 + 自己的注册」。**

### 2.3 真正权威的「本步可见集」在 assemble 的 context 里（源码级）

`dsh-agent-loop/src/agent.ts`
- **L298**：`const toolSet = await this.loopCtx.tools.resolve({ agent: this, modelSelection: selection, signal })`
- **L300**：`const assembly = await this.loopCtx.systemPrompt.assemble({ ...assembleContextFor(this, signal), modelSelection: selection, toolSet })`

即 **先 `tools.resolve()` 定下本步准入集，再 `assemble()`**，并把 `toolSet` 塞进 assembly context（`dsh-tools/src/index.ts:18-23` 给 `AssembleContext` 扩了 `toolSet?: ResolvedToolSet`）。

于是 **每个 section 的 `text(context)` 函数在求值时，`context.toolSet` 就是本步最终准入集**（`ToolsService` 自己的 provider 就是这么用的：`dsh-tools/src/index.ts:113-117` → `this.definitions(scope, toolSet)`）。

**替代时机（结论）**：
- 若「注册哪些遮蔽」必须在**注册时刻**决定 → `agent/created` 只能给出**近似集**，会有团队工具竞态；
- 若把「是否遮蔽」做成 **section.text 的条件函数**（注册时就注册，求值时判断）→ **`context.toolSet` 是唯一权威时点**，且天然免疫竞态。**这是本方案唯一正确的时机设计**（但它救不了 F1/F2/F3，见 §6）。

---

## 3. Q3 — R1 识别准确率（dry-run 实测）

### 3.1 数据源与方法

| 项 | 值 | 强度 |
|---|---|---|
| 会话 | `...\sessions\--C-Users-...-default-workspace--\session-ee1b848e-e835-40e4-bd74-e3395e8b422b\session.v4.jsonl.zstd` | — |
| 解压 | node 24 `zlib.zstdDecompressSync` 逐帧循环，**307 帧**全部成功，合并 3,211,329 B | [实测] |
| 取 prompt | `type==="system/message"` 全session **仅 1 条**（seq 9），`data.message.content[0].text` | [实测] |
| prompt | **18,696 字符**，`split('\n\n')` → **33 段**（与任务口径一致） | [实测] |
| 该 agent 可见集 | 最后一条 `request/header` 的 `header.tools`，**20 个工具** | [实测] |
| 全局工具注册表 | 11 个 session 目录 / 140 个会话 / 180 个 header 求并集 = **107 个**；再并入 asar 里 29 个 `dsh-tool-*/src/index.ts` 声明的名字 | [实测] |

**可见的 20 个工具**：`ask_user_question, create_goal, file_info, get_goal, interrupt_agent, job_kill, job_list, job_output, list_agents, ls, present, read_image, send_message, send_to_subagent, stop_subagent, subagent_preset, todo_write, update_goal, wait_agent, working_directory`

**对账（我的切分 = 任务的数字，逐字一致）**：seg 2–21 = 人格 **20 段 / 9,649 字符**；seg 29–33 = mnemon `strategy`(4,564)+`routing`(291) = **4,855**；seg 26–27 = hdc **1,327**；seg 22 = pwsh **259**；seg 23 = jobs **382**。⇒ 现网死文本 4,855+1,327+259 = **6,441** ✓；重启后 +jobs = **6,823** ✓。

### 3.2 R1 判定表（完整贴出）

`section` 一列是我用「段落首 40 字符 → 反查 25,000+ 个源码文件 → 回溯最近的 `section({name:...})`」定位的归属（[实测]+[源码级]，见 §3.5 的归属表）。
「反引号引用到的工具名」= 段内 `` `x` `` 且 `x` 形如标识符、且命中全局注册表。

| # | section | 首句 60 字符 | 字符 | 反引号引用到的工具名 | 其中「全局有 / 此 agent 不可见」 | R1 判定 | 人工正确性判定 |
|---|---|---|---|---|---|---|---|
| 1 | `harness:identity` | You are an AI agent powered by DeepSeek Harness. | 48 | — | — | 保留 | 正确保留（工具中立） |
| 2 | `deployment:persona-prefix` | This session runs in Black Pig mode: you are the brain of th | 314 | — | — | 保留 | 正确保留 |
| 3 | `deployment:persona-prefix` | **You are the brain; your decisions carry the most weight.** | 369 | — | — | 保留 | 正确保留 |
| 4 | `deployment:persona-prefix` | **You do not do the work yourself**: you cannot write files, | 580 | file_info, ls, read_image, job_output, ask_user_question | — | 保留 | 正确保留（负面清单："you cannot write files…"） |
| **5** | `deployment:persona-prefix` | **One dispatch tool.** `subagent_preset` is the only way out | **173** | subagent_preset, subagent, subagent_fork | **subagent, subagent_fork** | **遮蔽** | ❌ **误判，应保留**（原文明说"they are not on your surface, so do not look for them"） |
| 6 | `deployment:persona-prefix` | **Third-party capabilities are not yours.** When a plugin or | 309 | — | — | 保留 | 正确保留（"do not try it"） |
| 7 | `deployment:persona-prefix` | **Pick the mode by capability, never by difficulty.** Every  | 1009 | — | — | 保留 | 正确保留 |
| 8 | `deployment:persona-prefix` | **Check the workspace notes before you act.** This workspace | 512 | file_info | — | 保留 | 正确保留 |
| 9 | `deployment:persona-prefix` | When what you need is the content of one file, dispatch it a | 240 | — | — | 保留 | 正确保留 |
| 10 | `deployment:persona-prefix` | **Every brief stands alone.** Name the files, the line numbe | 206 | — | — | 保留 | 正确保留 |
| 11 | `deployment:persona-prefix` | **A subagent cannot ask the user anything.** `ask_user_quest | 438 | ask_user_question, DELEGATED_CALLER | — | 保留 | 正确保留 |
| 12 | `deployment:persona-prefix` | **Reuse by default.** A settled or errored subagent cold-res | 738 | — | — | 保留 | 正确保留 |
| 13 | `deployment:persona-prefix` | **Launch, tell the user, end your turn.** Keep one `todo_wri | 575 | todo_write, wait_agent | — | 保留 | 正确保留 |
| 14 | `deployment:persona-prefix` | **A batch reports once, after all of it returns.** When you  | 1113 | — | — | 保留 | 正确保留 |
| 15 | `deployment:persona-prefix` | **A document you cannot read must be read by a subagent.** W | 642 | — | — | 保留 | 正确保留 |
| **16** | `deployment:persona-prefix` | **Two tools take two names, two take one.** `send_to_subagen | **362** | send_to_subagent, stop_subagent, agent_id, agent, send_message, interrupt_agent, childSessionId, list_agents, team_task_create | **team_task_create** | **遮蔽** | ❌ **误判，应保留**（原文"Without `team_task_create` you are solo — no board; that is the normal case here, not a fault"） |
| 17 | `deployment:persona-prefix` | **The tree is the boundary.** Branches can talk, but authori | 325 | interrupt_agent | — | 保留 | 正确保留 |
| 18 | `deployment:persona-prefix` | **Money and confusion go to the user.** Ask before anything  | 280 | — | — | 保留 | 正确保留 |
| 19 | `deployment:persona-prefix` | **A failed tool call is not a result — it is a delegation tr | 629 | — | — | 保留 | 正确保留 |
| 20 | `deployment:persona-prefix` | **A claim of action requires an artifact.** Saying "I dispat | 615 | childSessionId, send_to_subagent, stop_subagent, agent_id | — | 保留 | 正确保留 |
| 21 | `deployment:persona-prefix` | **A stateful or interactive job keeps its mode and its subag | 182 | — | — | 保留 | 正确保留 |
| 22 | `tool:pwsh` | Non-zero exits are reported as `[exit code: N]` markers; inv | 259 | — | — | 保留 | ⚠️ **漏判，应遮蔽**（现网真死文本，但段内**一个工具名都没有**） |
| 23 | `tool:jobs` | Track every background job id you start. You are notified in | 382 | — | — | 保留 | 正确保留（`job_output`/`job_kill` **仍在**当前可见集；1.0.10 生效后才成死文本） |
| 24 | `tool:goal` | create_goal may infer goal intent from a direct human reques | 528 | — | — | 保留 | 正确保留 |
| 25 | `ui:deliverable-file-references` | Prefer showing the primary results within your final respons | 1305 | — | — | 保留 | 正确保留（工具中立） |
| 26 | `harness:source` | The runtime context names the DeepSeek Harness implementatio | 325 | — | — | 保留 | ⚠️ **漏判，应遮蔽**（真死文本，段内无工具名） |
| 27 | `app:web-surface` | You are interacting with the user through the DeepSeek Harne | 1002 | — | — | 保留 | ⚠️ **漏判，应遮蔽**（真死文本，段内无工具名） |
| 28 | `mnemon:snapshot-history` | Mnemon memory snapshots are complete projections in chronolo | 317 | — | — | 保留 | 正确保留（工具中立） |
| 29 | `mnemon:strategy` | MNEMON RUNTIME MEMORY PROTOCOL / Runtime Memory keeps compac | 435 | — | — | 保留 | 正确保留（`read` 此处指"读记忆文件"语义） |
| 30 | `mnemon:strategy` | SEMANTICS AND PRIORITY / - The user's explicit request in th | 1029 | — | — | 保留 | 正确保留 |
| 31 | `mnemon:strategy` | WRITE PROTOCOL / - Manage hot memory exclusively with mnemon_ | 2916 | — | — | 保留 | 正确保留（语义同 29） |
| 32 | `mnemon:strategy` | IMPORTANT: Runtime Memory is always relevant when applicable | 184 | — | — | 保留 | 正确保留（同上） |
| 33 | `mnemon:routing` | Use memory only when needed. Follow the current Mnemon View:  | 291 | — | — | 保留 | ⚠️ **漏判，应遮蔽**（`mnemon_view_*` 确不在面上；**但该段遮蔽无效**，见 §5.3） |

### 3.3 两个必报数字

| 指标 | 数值 |
|---|---|
| **① R1 正确遮蔽** | **0 段 / 0 字符** |
| **② R1 误判（应保留却遮蔽）** | **2 段 / 535 字符**（seg 5：173；seg 16：362） |
| ③ R1 漏判（应遮蔽却保留） | **5 段 / 2,059 字符**（seg 22：259、26：325、27：1002、33：291）＋ mnemon 其余 4 段（4,564 字符，因段内工具名不成立而未命中，合计漏 4,855） |
| 精确率 | **0 / 2 = 0%** |
| 召回率 | **0 / 6,441 = 0%** |

**人格误伤确认（任务点名要先验的那条）**：
- **seg 5 = 人格第 4 段（P04 "One dispatch tool"）= 被 R1 判定遮蔽。任务预判的误伤 100% 复现。**
- 但它**不会**单独消失 —— 因为 F1：seg 5 属于 `deployment:persona-prefix`，**遮蔽该 section = 人格 20 段 / 9,649 字符整段消失**（含身份句、禁用工具清单、汇报纪律）。**这是本方案最危险的失效形态**：本意删 173 字符，实际删 9,649 字符，且模型会失去"你是黑猪、不许动手"的身份。
- `harness:identity`（seg 1）**未被误伤**（段内无工具名）；`working-directory` 相关文本**不在 system prompt 里**（它在 runtime context：`dsh-working-directory/lib/index.js:63-69` 注册的是 `context()` 而非 `section()`，名 `working-directory:current`），**不受段遮蔽影响**。

### 3.4 提高阈值后重跑（判据修正建议 → 实测）

我按任务要求把「至少 2 个不同工具名缺失」「缺失占引用比例 ≥50%」都试了，并把提取方式从「只认反引号」放宽到「正文里出现的工具名」（prose 模式，更接近人类阅读）：

| 判据 | 遮蔽段数 | 字符 | 其中人格段 | 段号 | 结论 |
|---|---|---|---|---|---|
| 反引号 / 任意 1 个缺失 | 2 | 535 | **2** | 5,16 | 0 正确 / 2 误判 |
| 反引号 / ≥2 缺失 | **1** | **173** | **1**（seg 5） | 5 | **仍误伤人格** |
| 反引号 / 比例 ≥0.5 | 1 | 173 | 1 | 5 | 仍误伤 |
| prose / 任意 1 个缺失 | 18 | 10,668 | **14** | 4,5,6,10,11,12,13,14,15,16,18,19,20,21,29,31,32,33 | 灾难 |
| prose / ≥2 缺失 | 7 | 5,955 | 5 | 4,5,12,15,20,31,33 | 误伤 5 段人格 |
| prose / 比例 ≥0.5 | 15 | 9,151 | 11 | … | 灾难 |
| prose / ≥2 且比例 ≥0.5 | 6 | 5,375 | 4 | 5,12,15,20,31,33 | 误伤 4 段人格 |
| **prose / ≥2 且比例 ≥0.8** | 4 | 4,587 | **2**（seg 12,15） | 12,15,31,33 | **人格仍被误伤 2 段**；正确仅 2 段（31、33）且都在 mnemon 段 |

**结论：阈值救不了 R1。**原因不是阈值松，而是**信号方向错**：
- 人格里出现「不在面上的工具名」的地方，**无一例外都是禁令**（`subagent`/`subagent_fork`/`team_task_create`/`write`/`edit`/`read`）。这是黑猪人格的核心设计（"those tools are **taken off your surface**"）。
- 而真死文本（`tool:pwsh` 259、`harness:source` 325、`app:web-surface` 1002）**一个工具名都不含**。
- 唯一"工具名 + 真缺失"重合的是 `mnemon:*`（`mnemon_view_route`/`mnemon_view_action`/`mnemon_runtime_memory`/`skill`/`edit`/`write`），但它**遮蔽无效**（§5.3）。

**若非要保留 R1，唯一可用的修正方向（成本高、收益低）**：
1. **极性判别**：对命中工具名做否定语境检测（同一句内出现 `not on your surface` / `do not` / `never` / `cannot` / `without` / `taken off` → 判为禁令，保留）。实测这能救回 seg 5（"are not on your surface"）与 seg 16（"Without `team_task_create`"），但这是**给自然语言写正则**，跨语言/改写即失效。
2. **只对"工具族标题段"生效**（即 R2 的领域），放弃对人格与 mnemon 的判定。
3. **改成配置式显式名单**（任务里已把它列为备选）—— 这是唯一零误判的路，但它就不再是"通用"方案了。

### 3.5 段落 → section 归属表（本报告所有 section 断言的依据）

[实测] 用段落首 40 字符反查 25,000+ 文件（asar 21,722 条目中所有 js/mjs/cjs + profile 下全部插件 js），回溯最近一次 `section({ name: ... })`。

| 段 | section | 证据位置 | 强度 |
|---|---|---|---|
| 1 | `harness:identity` | `dsh-system-prompt/src/index.ts:456-461` | 源码级 |
| 2–21 | `deployment:persona-prefix` | `dsh-persona/lib/index.js`（`apply()` 里 `section({name: PERSONA_PREFIX_SECTION, ...})`）；正文 = `dsh-blackpig-mode/cordis.patch.yml:69` 的 `prefix: \|-` 块 | 源码级 |
| 22 | `tool:pwsh` | `dsh-tool-pwsh/lib/index.js:367-370` | 源码级 |
| 23 | `tool:jobs` | `dsh-tool-jobs/lib/index.js:295-298` | 源码级 |
| 24 | `tool:goal` | `dsh-tool-goal/lib/index.js:258-261` | 源码级 |
| 25 | `ui:deliverable-file-references` | `dsh-deliverable-file-references/lib/index.js:13-16` | 源码级 |
| 26 | `harness:source` | `dsh-harness-dev-context/lib/index.js:25`（`const HARNESS_SOURCE = "harness:source"`）、`:99-104` | 源码级 |
| 27 | `app:web-surface` | 同上 `:27`（`const WEB_SURFACE = "app:web-surface"`）、`:111-116` | 源码级 |
| 28 | `mnemon:snapshot-history` | `dsh-mnemon/lib/index.js:9271-9274` | 源码级 |
| 29–32 | `mnemon:strategy` | `dsh-mnemon/lib/index.js:9275-9278` | 源码级 |
| 33 | `mnemon:routing` | `dsh-mnemon/lib/index.js:9279-9282`；常量 `:9247` | 源码级 |

**⇒ 33 段 = 11 个 section。** 粒度比 = 3:1，且最失衡的一处是 **20:1**（人格）。

---

## 4. Q4 — 遮蔽注册的幂等性与时机

### 4.1 重复注册会不会撞 `already registered in this scope`？—— **会，抛异常**

`dsh-system-prompt/src/index.ts`
- **L414-416**：
  ```ts
  this.sections = new NamedEntries(name => new Error(scope === undefined
    ? `prompt section "${name}" is already registered (for a per-agent override, register through that agent's \`agent.ctx\` instead)`
    : `prompt section "${name}" is already registered in this scope`))
  ```
  （`scope === undefined` 那句正是"要遮蔽请走 `agent.ctx`"的官方指路 —— 与本方案前提一致。）
- **L485-494** `section()` → `this.layers.effect(this.ctx, layer => layer.sections.insert(section.name, section), { label: 'systemPrompt.section()' })`

`dsh-scope/src/store.ts`
- **L43-54** `NamedEntries.insert()`：
  ```ts
  insert(name: string, value: V): () => void {
    const data = this.data
    if (data.has(name)) throw this.duplicateError(name)
    data.set(name, value)
    let active = true
    return () => { if (!active) return; active = false; data.delete(name); ... }
  }
  ```
  → **同层同名第二次注册必定抛错**；返回的 disposer 是**幂等的**（`active` 守卫）。

**幂等的正确做法**：自己按 agent 记账，第二次直接跳过。黑猪 guard 已有现成范式可抄：
- `guard-v10.mjs:2028` `const state0 = live.get(agent)`（`live` 是 WeakMap）
- `:3363` `const guardNoticeShown = new WeakSet()`，`:3374` `if (guardNoticeShown.has(agent)) return decision`

**判定：注册本身不幂等（抛错），必须插件侧按 agent 记账；disposer 幂等。**

### 4.2 副作用：注册/释放都会发 `system-prompt/change`

`store.ts:226-266` `effect()`：`if (notify) this.onChange()` 在 **yield 之后**（注册，**:262**）与 **disposer 内**（释放，**:260**）各发一次；`onChange` 由构造注入 → `src/index.ts:446-449` `() => { this.ctx.emit('system-prompt/change') }`。

**我实测扫过全 asar：`system-prompt/change` 只有 2 处命中，都在 `dsh-system-prompt` 自己**（`lib/index.js:224,251`，就是 emit 点与注释），另有 `dsh-tool-cordis/lib/types/api-catalog.js` 的 API 目录文案。**没有任何生产监听器**。⇒ 每注册一个遮蔽 section 多一次空转 emit，代价可忽略。

### 4.3 必须在首次组装之前吗？—— **不需要，任意时刻都行**

依据：`assemble()` **每次调用都重新读活表**，无缓存 ——
- `src/index.ts:638`：`const sectionByName = this.layers.merge(scope, layer => layer.sections)`
- `:659`：`const sectionDefinitions = [...sectionByName.values()].sort(comparePromptSections)`
- `:665-674`：逐段求值 `text(context)`
- `:684-687`：跑瀑布

`ScopedLayers.merge` 是当场遍历 `global.entries()` + `chainLayers(scope)`（`store.ts:208-217`），无快照。⇒ **两次 assemble 之间插入注册，下一次就生效**。

官方文档也把这条写成契约：
- `dsh-agent-preset/skills/dsh-doc/references/practices.md:18`：`Add prompt text with ctx.systemPrompt.section().`
- 同文件 **:19**：`Register per-agent behavior on agent.ctx, obtained in an agent/created listener, so it is removed when that agent is disposed. Wrap it in one agent.ctx.effect() and also keep that disposer, keyed by agent, in your plugin's own effect; unloading the plugin does not dispose agent.ctx registrations by itself.`

**注意 §3 的实测补充**：`agent/created` **是**首次组装之前（`dsh-agent/src/index.ts:101-114`、guard 注释 `:53`），所以放这里足够；但**可见工具集**在该时刻还不是最终集（§2.2）。

### 4.4 `agent/created` 的 payload 怎么取到 `agent.ctx`？

- **payload 是对象，`agent` 在 `payload.agent`** —— `dsh-agent/src/index.ts:564` `await this.ctx.serial(entry.carrier, 'agent/created', {...})`；`dsh-agent/src/dispatch.ts:113-118` 的 `fused()` 把 agent 注入 payload。
- **`agent.ctx` 就是 scope 上下文**：`dsh-agent-loop/src/agent.ts:148-149`
  ```ts
  this.scope = createScope(loopCtx, this)
  this.ctx = this.scope.ctx
  ```
  `createScope`（`dsh-scope/src/index.ts:137-147`）`const scoped: Context = fiber.ctx.extend({ [kScope]: key })` —— 所以 `agent.ctx` 天然带 scope 标签，`systemPrompt.section()` 会落到该 agent 的层。
- **黑猪现成写法**：`guard-v10.mjs:3027-3035`
  ```js
  ctx.on('agent/created', (payload) => {
    try {
      const agent = payload?.agent
      if (agent === undefined || agent === null) return
      sync(agent)
  ```
  里面直接用 `agent?.ctx?.tools`（`:1348`、`:2283`）、`agent?.ctx`（`:1526`）。
- **preset 是 agent 的父层（所以 agent.ctx 遮蔽得了 preset 的段）**：`dsh-agent-preset-registry/src/index.ts:282`
  ```ts
  const binding = { parent: bindScopeParent(key, generation.key), generation }
  ```
  即 `bindScopeParent(agentScopeKey, presetGenerationKey)` —— agent 是子、preset 是父；`merge` 里"更近的 scope 胜出"（`store.ts:212-215`）。**方案的这条前提，源码级确认成立。**

**⇒ 遮蔽注册可行、时机自由；真正的问题不在 Q4。**

---

## 5. R2 的实际可行性 + 额外要求

### 5.1 当前 33 段里 section 名形如 `tool:*` 的有几个？

**只有 3 个**：`tool:pwsh`(seg 22)、`tool:jobs`(seg 23)、`tool:goal`(seg 24)。

**为什么只有 3 个 —— 因为宿主自己已经在做同名判据了。** asar 里注册了 **17 个** `tool:*` section（`tool:apply_patch, bash, edit, glob, grep, goal, jobs, pty, pty-panel, pwsh, ralph, read, schedule, session-query, web_fetch, web_search, write`），其中 **14 个自动消失了**，因为它们的 `text` 是**按可见性门控的函数**。范例 `dsh-tool-fs/lib/index.js:249-253`：

```js
ctx.systemPrompt.section({
  name: "tool:read",
  order: ctx.systemPrompt.getSectionOrder("TOOL_READ"),
  text: ({ scope }) => ctx.tools.get("read", scope) === void 0 ? "" : "Use the read tool — not shell commands like cat, sed, head, or tail — ..."
});
```

`tool:write` `:544-548`、`tool:edit` `:1455`、`tool:apply_patch` `:1379` 同构。**这正是本方案想做的事，宿主已经做了 —— 用 `ctx.tools.get(name, scope)` 而不是文本 grep。**

### 5.2 R2 逐段结果

| 段 | section | `<family>` | 可见工具里含该串的名字 | R2 判定 | 人工正确性 |
|---|---|---|---|---|---|
| 22 | `tool:pwsh` | `pwsh` | 无（可见 20 个里没有） | **遮蔽** | ✅ **正确**（现网真死文本 259 字符） |
| 23 | `tool:jobs` | `jobs` | **无**（只有 `job_kill`/`job_list`/`job_output`，都**不含复数 "jobs"**） | **遮蔽** | ❌ **误判**（当前 1.0.9 这三个工具还在可见集里；1.0.10 摘掉后才变正确） |
| 24 | `tool:goal` | `goal` | `create_goal`、`get_goal`、`update_goal` | 保留 | ✅ **正确** |

**R2 的三个硬伤**：
1. **覆盖极窄**：3 段 / 641 字符（其中 382 还是现在不该删的）。对 6,441 字符病灶的覆盖 = **4.0%**。
2. **命名约定不可靠**：`tool:jobs` 的 family 是复数，工具名是单数 —— `family ∈ name` 直接判错。要修得做词形归一（`jobs→job`），那就变成猜规则。
3. **`mnemon` / `harness-dev-context` 根本不叫 `tool:*`**：`mnemon:strategy`、`mnemon:routing`、`mnemon:snapshot-history`、`harness:source`、`app:web-surface`、`ui:deliverable-file-references` —— 这 6 个 section 是 6,350 字符，**R2 一个都碰不到**。

### 5.3 致命补充：mnemon 那 4,855 字符，**遮蔽了也会被复活**

`dsh-mnemon/lib/index.js:9260-9287`（`applyMemoryViewGuidance`）：

```js
function applyMemoryViewGuidance(assembly, view, routingEnabled = true) {
	if (view === void 0) return withoutMemoryViewContext({
		...assembly,
		sections: assembly.sections.filter((section) => section.name !== "mnemon:snapshot-history")
	});
	const sections = assembly.sections.filter((section) => ![
		GUIDANCE_SECTION_NAME,          // "mnemon:routing"        (L9247)
		STRATEGY_SECTION_NAME,          // "mnemon:strategy"       (L9249)
		"mnemon:runtime-memory-protocol",
		"mnemon:snapshot-history"
	].includes(section.name));
	sections.push({ name: "mnemon:snapshot-history", text: SNAPSHOT_GUIDANCE });
	if (view.guidance?.system) sections.push({ name: STRATEGY_SECTION_NAME, text: view.guidance.system });
	if (routingEnabled) sections.push({ name: GUIDANCE_SECTION_NAME, text: view.guidance?.routing ?? "Use memory only when needed. ..." });
	return withoutMemoryViewContext({ ...assembly, sections });
}
```

**它先按名字把你注册的 `''` 遮蔽删掉，再 push 回它自己的正文。** 而且行为分两态：
- `view === undefined`（无记忆轮）→ **只**过滤 snapshot-history；你遮蔽的 strategy/routing 能生效；
- `view !== undefined`（有记忆轮）→ 过滤 4 个名字后**全部重推** → **你的遮蔽被完整覆盖**。

而 `view` 有没有值取决于 `assemblePrompt`（`:623769`）里的 `await this.memoryTurn?.begin(turn, signal)` —— **同一段遮蔽在不同轮次效果不同，不可预测**。

**判定：mnemon 的 5,172 字符（4,855 死文本 + 317 snapshot）对本方案免疫。**这也是宿主 `practices.md:17` 那句 `Do not listen to system-prompt/assemble to add or remove tools or text` 存在的理由 —— 而 mnemon 自己就在踩它，且踩得比本方案更彻底。

### 5.4 R2 该不该砍？

**建议：砍掉现在的 R2 写法，但要保留它的"内核"。**

- **作为"文本 grep + 族名子串匹配"的 R2：砍掉。** 覆盖 4%、`tool:jobs` 复数直接判错。
- **它的正确形态是宿主自己那一套**：`text: ({scope}) => ctx.tools.get('pwsh', scope) === void 0 ? '' : 原文`。这不需要猜族名、不需要读文本、**零误判**，而且 `toolSet` 还能给到本步精确准入集。
- 若只做这一件事，**能稳拿 259 字符（`tool:pwsh`）**，且不需要任何"通用遮蔽插件"——因为遮蔽的定义就是"用同名 section 覆盖"。

---

## 6. 综合判定：方案天花板

### 6.1 可遮蔽面（按 section，真实数据）

| 死文本来源 | 字符 | 所属 section | 遮蔽可得？ | R1 命中 | R2 命中 |
|---|---|---|---|---|---|
| `tool:pwsh` | 259 | `tool:pwsh` | ✅ 可 | ❌ | ✅ |
| `harness-dev-context` | 1,327 | `harness:source`(325) + `app:web-surface`(1002) | ✅ 可 | ❌ | ❌ |
| `mnemon` | 4,855 | `mnemon:strategy`(4,564) + `mnemon:routing`(291) | ❌ **被瀑布复活** | ❌ | ❌ |
| **合计（现网）** | **6,441** | | **可遮蔽 1,586 / 6,441 = 24.6%** | **0%** | **4.0%** |
| `tool:jobs`（重启后） | 382 | `tool:jobs` | ✅ 可 | ❌ | ✅（但当前会误伤） |

**⇒ 判据能达到的理论天花板 = 1,586 字符；实际命中 = R1: 0，R2: 259。**

### 6.2 四条否决理由（按严重度）

| # | 理由 | 依据 |
|---|---|---|
| **1** | **粒度错配**：最小遮蔽单位是 section，人格 20 段是 1 个 section。段级判定 → section 级执行，一次误判代价 9,649 字符。 | §3.5、§0-F1 |
| **2** | **信号方向错**：人格里"工具名不在面上"= 禁令；死文本里"没有工具名"。R1 的判据与病灶正交。 | §3.2、§3.4 |
| **3** | **最强的病灶免疫遮蔽**：mnemon 5,172 字符在瀑布里被按名重建，遮蔽被覆盖。 | §5.3 |
| **4** | **宿主已做同一件事，且做得更好**：14/17 个 `tool:*` 段已按 `ctx.tools.get(name, scope)` 自门控；`practices.md:17` 明文反对拿 assemble 增删文本。 | §5.2、§5.3 |

### 6.3 如果仍要往下做（最小风险路线）

1. **只做 `tool:*` 自门控类**：对每个 `tool:*` section，用 `ctx.tools.get(family, scope)`（宿主原语）判可见性，而不是文本 grep。收益 259（+重启后 382）。**零误判。**
2. **`harness-dev-context` 不走判据，走配置**：这两个 section 名是稳定常量（`harness:source`、`app:web-surface`），要删就显式列名字，别让判据去猜。收益 1,327。
3. **mnemon 放弃遮蔽，改配置**：`dsh-mnemon` 的 `guidance` 由 `boundedRuntimeMemoryProtocol(offers)` 生成（`dsh-mnemon-strategy-default-three-tier/lib/index.js:27004`，调用点 `:39116`），要减文本应改 strategy 配置，而不是外面套遮蔽。
4. **R1 整个砍掉。** 若坚持保留，必须加否定语境极性判别 + `≥2 missing` + `ratio ≥ 0.8`，且**排除 `deployment:persona-prefix` / `deployment:persona-suffix` / `harness:*`**（任务给的排除名单**不够**：它没排掉 `mnemon:*`，而 mnemon 正是唯一会被 R1 大面积命中的来源）。

---

## 7. 证据强度汇总

| 结论 | 强度 | 依据 |
|---|---|---|
| `assemble()` 返回 `{name,text}`，可枚举 | **源码级（确定）** | `dsh-system-prompt/src/index.ts:93-100,125-134,621` |
| `assemble()` 无 `change` 事件，但会跑瀑布、有第三方副作用 | **源码级 + 实测** | `store.ts:260-262`；mnemon `:623769`；working-directory `:70-72`；guard `:3424` |
| `layers` 是运行时可达的普通字段 | **实测** | 编译产物 `has #layers: false` / `has this.layers: true` |
| 同层重名抛错、disposer 幂等 | **源码级（确定）** | `store.ts:43-54`、`src/index.ts:414-416` |
| `agent.ctx` 是带 scope 的上下文、preset 是其父层 | **源码级（确定）** | `loop agent.ts:148-149`；`preset-registry/src/index.ts:282` |
| 注册时机自由（每次 assemble 重读活表） | **源码级（确定）** | `src/index.ts:638,659`；`store.ts:208-217` |
| `agent/created` 的可见集「未裁且非最终」 | **源码级（高）** | `dsh-agent/src/index.ts:101-114,564`；`guard-v10.mjs:53,2109-2117` |
| **33 段 = 11 section** | **实测 + 源码级（高）** | §3.5 归属表 |
| **R1：0 正确 / 2 误判 / 5 漏判** | **实测** | §3.2、§3.3 |
| **R2：3 段覆盖、1 正确 1 误判 1 正确** | **实测 + 源码级** | §5.2 |
| mnemon 遮蔽被瀑布覆盖 | **源码级（高）** | `dsh-mnemon/lib/index.js:9260-9287` |
| 宿主 14/17 个 `tool:*` 已自门控 | **源码级（高）** | `dsh-tool-fs/lib/index.js:252` 等 |
| `tool:pwsh`/`tool:jobs`/`tool:goal` 的 text 未门控 | **源码级（确定）** | `:370` / `:298` / `:261` |
| mnemon 遮蔽在「无记忆轮」时能生效 | **源码级，未实测运行时** | 取决于 `memoryTurn?.begin()` 是否已跑 —— [未确定] |
| 1.0.10 生效后 `job_*` 确实从可见集消失 | **未确定**（需重启新会话实测） | 磁盘 1.0.10 未生效 |

---

## 8. 交付边界（遵守约束）

- 未改生产任何文件；未装/卸插件；未重启 DSH；未发版。
- 未对 desktop 跑 `--dump-config`。
- asar 基址用 `(16 + jsonLength + 3) & ~3` = **5,671,408**（本机实测，与任务一致）；未使用 `.dsh-notes\tmp-asar-*.cjs` 那批算错 8 字节的旧脚本。
- 中文回读一律走 node `fs.readFileSync(p,'utf8')` 或 read 工具，未用 `Get-Content -Raw`。
- 临时脚本全部在 `tmp\`，**已于收尾时删除本报告创建的 24 个**（未触碰该目录原有 130+ 个历史文件）。
