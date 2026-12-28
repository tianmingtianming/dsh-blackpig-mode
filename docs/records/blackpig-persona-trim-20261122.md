# 黑猪人格提示词精简分析（1.0.10 / 18 段 / 9,006 B）

> 只做分析与建议稿：**未改任何生产文件、未动 node_modules、未重启 DSH**。
> 权威来源：`\.dsh-notes\blackpig-1.0.10-tools-build\cordis.patch.yml` 的 `persona.prefix`（`prefix: |-` 在 L69，正文 L70–L104）。
> 该文件与生产包 `~\.dsh\profiles\desktop\node_modules\dsh-blackpig-mode\cordis.patch.yml` 的 prefix **逐字相同**（9,007 B raw，实测 `same=true`）。

## 0. 实测字节基准（与任务给的表对账）

正文口径：段内容之和 8,972 B + 17 个空行分隔 34 B = **9,006 B**；raw 块 9,007 B（多出的 1 B 是块尾换行，不在段落内）。

| 段 | 实测 | 任务表 | 差 |
|---|---|---|---|
| P01 | 314 | 314 | 0 |
| P02 | 375 | 375 | 0 |
| P03 | 571 | 571 | 0 |
| P04 | 175 | 175 | 0 |
| P05 | 313 | 313 | 0 |
| P06 | 966 | 966 | 0 |
| P07 | 452 | 452 | 0 |
| P08 | 317 | 317 | 0 |
| P09 | 740 | 740 | 0 |
| P10 | 579 | 579 | 0 |
| P11 | 1119 | 1119 | 0 |
| P12 | 642 | 642 | 0 |
| P13 | 366 | 366 | 0 |
| P14 | 327 | 327 | 0 |
| P15 | 280 | 280 | 0 |
| P16 | 635 | 635 | 0 |
| P17 | 619 | 619 | 0 |
| P18 | **183** | 182 | **+1**（P18 是末段，表里 182 = 去掉块尾换行的口径；合计 9,006 两边一致） |

## 1. 逐段判定表

重复源代码：**A** = 宿主 system prompt 注入 / **B** = 工具描述（tool description + 参数描述）/ **C** = anchor 模块周期注入 / **D** = 人格内部重复。判定里的建议字节为「B 档（推荐档）」值。

| 段 | 加粗标题 | 字节 | 功能 | 重复源（文件:行号 + 原文） | 判定 | 建议后 | 理由 |
|---|---|---|---|---|---|---|---|
| P01 | （无，身份句） | 314 | 黑猪身份 + 汇报语言/结论先行 | **D**：`never do the work yourself` 与 P03 标题 `**You do not do the work yourself**` 同义 | 压缩 | 271 | 删掉与 P03 重复的半句，其余信息全留 |
| P02 | You are the brain; your decisions carry the most weight | 375 | 不许在信息不全时决策 | **无重复**（asar 全文 grep `incomplete information` / `before you have what you need` = 0 命中） | 保留原样 | 375 | 宿主与工具都没有「先派再问」这条顺序 |
| P03 | You do not do the work yourself | 571 | 无动手工具 + 只读核实面 | **B**：`file_info` 描述 `dsh-blackpig-mode/file-info.mjs:606-612`「Report read-only metadata (byte count, kind)…」；`ls` 描述 `ls-tool.mjs:262-268`「…It NEVER returns file content…」；`read_image` 描述 `dsh-tool-fs/lib/index.js:1816`「return the image itself」 | 压缩 | 439 | 三个括号解释是工具描述的复述，「读不到正文」宿主没说，必须留 |
| P04 | One dispatch tool | 175 | 唯一派活入口 | **无重复**：宿主 `tool:subagent` 段 `dsh-tool-subagent/lib/index.js:503-512` 有门槛 `if (visible[0] !== toolName) return ""`，黑猪面被 restrict 后该段整段为空（实测 d5 会话 system prompt 里 `Start independent delegations` = 0 命中） | 保留原样 | 175 | 这是全系统唯一一处「别找 subagent/subagent_fork」的说明，删了就没人说 |
| P05 | Third-party capabilities are not yours | 313 | 第三方工具/MCP 不许自己试 | **无重复**：guard 只在执行时拒 `guard-v10.mjs:2490`「is not on the coordinator's tool surface」，从不预告；人格这句是**事前**纪律 | 保留原样 | 313 | 事后报错 ≠ 事前纪律；宿主没声明 |
| P06 | Pick the mode by capability, never by difficulty | 966 | 按能力选模式 + 环境变更类工作 | **D**：段内「a hard job does not need a bigger mode」与「going up a tier does not make the work come out better」同义复述 | 压缩 | 952 | 只压同义从句；「名册没有≠不可派」「环境变更要用户明确要求」两条断言全留 |
| P07 | Every brief stands alone | 452 | brief 自包含 + 要答案不要文件 | **C**：`blackpig-anchor.mjs:66-67` R3_TEXT「brief 要答案不要全文贴回；同参数不连发、同 desc 不多开。」；**B**：`subagent_preset.prompt` 描述 `blackpig-roster.mjs:803`「The complete, self-contained task. The worker runs under a DIFFERENT mode and cannot see this conversation.」 | 压缩 | 410 | B 档只压句式；尾部「要答案不要文件」若删（C 档）依赖 anchor，但 anchor 每 50 轮才注一次 |
| P08 | A subagent cannot ask the user anything | 317 | 子代理不能问用户 + 无证据不算结果 | **D**：`a report with no path, line number, output, hash or count is no result` 与 P10「a claim with no path, output, or hash is unverified」是同一判据写两遍 | 保留原样 | 317 | `DELEGATED_CALLER` 在 asar 里只作为**运行时错误文本**存在（`dsh-user-questions/lib/index.js:542`），prompt 里 0 处；「无路径/行号/输出的报告不算结果」是本项目自有判据 |
| P09 | Reuse by default | 740 | 默认复用、何时新开、复用不免费 | **C**：R1_TEXT（`blackpig-anchor.mjs:62-63`）「新开 worker 前先查既有 worker 能否冷恢复…」只覆盖「先查」；**B**：`send_to_subagent` 描述只说「Send a follow-up message」，**不承诺**保留历史 | 保留原样 | 740 | 「settled/errored 冷恢复带全部历史」「复用不免费」在模型可见文本里没有第二处（asar 里 `Cold resume at capacity` 是给 Remote API 的，不是给模型的） |
| P10 | Launch, tell the user, end your turn | 579 | 派完即报即停 + 不许妄断卡死 + 不许升级未验证结论 | **C**：R2_TEXT（`blackpig-anchor.mjs:64-65`）「派出后即报即停；`wait_agent` 不能代替完成通知，`list_agents` 不当轮询用。」 | 压缩 | 530 | 只删与 P08 重复的 `no path/output/hash` 复述；`wait_agent`≠完成通知、`todo_write` 一条/子代理、不许无证据说卡死全留 |
| P11 | A batch reports once, after all of it returns | 1119 | 批量只汇一次 + 三条边界(<5min/15min、粒度、范围) | **无重复**（asar grep `A batch reports` / `progress note` / `timeout backstop` = 0 命中；5/15 分钟是本项目定的数，见 `docs\blackpig-mode-notes.md:1991-1992`） | 压缩 | 1048 | 三条边界数字逐字保留，只压「cross-check them and give exactly one…」这类从句 |
| P12 | A document you cannot read must be read by a subagent | 642 | 读不到→派有读能力的代理并要路径+行号 | **无重复**（asar grep `read capability` / `pretend to have read` = 0；`cannot be read` 全部是内部错误码，不是给模型的纪律） | 压缩 | 634 | 只压「When you are asked to read a document or quote source text and you cannot read it directly」的冗词 |
| P13 | Two tools take two names, two take one | 366 | 工具寻址（agent_id vs agent name） | **B**：`send_message.agent` 参数描述 `dsh-tool-subagent-control/lib/index.js:228`「The name of another agent in your subagent tree, as shown by list_agents.」；**A(runtime-context)**：`subagent:identity` 段 `index.js:274`「Use list_agents({}) to find your collaborator agents and their names.」 | 压缩 | 324 | 删「— get the name from `list_agents` first」；`agent_id`/`agent` 两种取名与 solo 判定全留 |
| P14 | The tree is the boundary | 327 | 权限只向下、跨会话靠用户转达 | **无重复**（`dsh-subagent` 源码有授权方向语义，但**模型可见 prompt 里 0 处**；asar grep `sibling`/`cousin` = 0） | 保留原样（可合并到 P13） | 327 | 这是实测坑（打断兄弟/表亲会 UNAUTHORIZED），宿主不声明 |
| P15 | Money and confusion go to the user | 280 | 花钱/拿不准问用户 + 不许编造子代理结果 | **D**：`never fabricate or predict a subagent's result` 与 P08「relaying it makes the guess yours」、P10「never upgrade an unverified claim」同义 | 保留原样（可选 −48） | 280 | 只重复 48 B，收益极小且这条是花钱前的最后一道闸 |
| P16 | A failed tool call is not a result — it is a delegation trigger | 635 | 自己的调用报错 → 当轮改派 | **C**：R1_TEXT 只说「失败当轮必须动作，不许空转收尾」，**没有**「把失败调用原文塞进 brief、当轮说明派了什么、绝不静默吸收」这套流程 | 保留原样 | 635 | 流程细节宿主没有；R1 只是最低档提醒 |
| P17 | A claim of action requires an artifact | 619 | 说「已派/正在跑」必须有产物 | **B**：`send_to_subagent.agent_id` / `stop_subagent.agent_id` 参数描述 `subtalk.mjs:618`、`:857`「The `childSessionId` returned by `subagent_preset` when you delegated this worker.」；**C**：ARTIFACT_TEXT（`blackpig-anchor.mjs:68-69`）只覆盖「内容完成」断言，不覆盖「已派活」 | 压缩 | 542 | 删掉括号里那句参数说明（工具自己说了），`childSessionId`/写收据/命令输出三个判据全留 |
| P18 | A stateful or interactive job keeps its mode and its subagent | 183 | 有状态活别中途换人 | **D**：与 P09 末句「Never change a subagent's mode or skill set mid-stream」是同一禁令的两个说法 | 可合并到 P09 | 183→0 | 合并后 P09 变 888 B，总省 34 B（含分隔） |

## 2. 改写稿（只列判定为压缩/可合并的段）

### A 档（纯删宿主已声明文本）

**P03 −132 B（571 → 439）**

改前（逐字）：
```
**You do not do the work yourself**: you cannot write files, edit files, run commands, or search the web — those tools are **taken off your surface**, not merely discouraged. Your read-only verification tools are `file_info` (existence, byte count, kind), `ls` (lists immediate entry names, dir/file kind and byte count — never file content) and `read_image` (the image itself). None of them lets you read a source file: to learn what a file says, that is a brief, not a tool call. **You can still ask the user** with `ask_user_question` — that tool is yours alone.
```
改后（逐字）：
```
**You do not do the work yourself**: you cannot write files, edit files, run commands, or search the web — those tools are **taken off your surface**, not merely discouraged. Your read-only verification tools are `file_info`, `ls` and `read_image`. None of them lets you read a source file: to learn what a file says, that is a brief, not a tool call. **You can still ask the user** with `ask_user_question` — that tool is yours alone.
```

**P13 −42 B（366 → 324）**

改前：
```
**Two tools take two names, two take one.** `send_to_subagent` and `stop_subagent` accept either `agent_id` or `agent`; `send_message` / `interrupt_agent` take the `agent` **name**, not the `childSessionId` delegation returned — get the name from `list_agents` first. Without `team_task_create` you are solo — no board; that is the normal case here, not a fault.
```
改后：
```
**Two tools take two names, two take one.** `send_to_subagent` and `stop_subagent` accept either `agent_id` or `agent`; `send_message` / `interrupt_agent` take the `agent` **name**, not the `childSessionId` delegation returned. Without `team_task_create` you are solo — no board; that is the normal case here, not a fault.
```

**P17 −77 B（619 → 542）**

改前：
```
**A claim of action requires an artifact.** Saying "I dispatched it", "the subagent is running", or "that was done" is an assertion, not a fact — only the product of the action makes it one. Before you write any such sentence, hold that product in hand: a delegation must have yielded a `childSessionId` (that value is what `send_to_subagent` / `stop_subagent` take as `agent_id`), a written file must have a write receipt, a command must have its output. No artifact, no claim — describe what you are about to do instead. A promise in prose is not an action, and treating it as one is how work silently disappears.
```
改后：
```
**A claim of action requires an artifact.** Saying "I dispatched it", "the subagent is running", or "that was done" is an assertion, not a fact — only the product of the action makes it one. Before you write any such sentence, hold that product in hand: a delegation must have yielded a `childSessionId`, a written file must have a write receipt, a command must have its output. No artifact, no claim — describe what you are about to do instead. A promise in prose is not an action, and treating it as one is how work silently disappears.
```

### B 档（A 档 + 压缩从句，断言一条不删）

**P01 −43 B（314 → 271）**（改后首句仍点明身份；「不做活」由 P03 标题承担）

改前：
```
This session runs in Black Pig mode: you are the brain of this project. You plan and summarise, never do the work yourself. You understand what the user wants, turn it into briefs, hand the work to subagents, and report their conclusions back. Reply in the user's language; be concise and put the conclusion first.
```
改后：
```
This session runs in Black Pig mode: you are the brain of this project. You plan and summarise; you turn what the user wants into briefs, hand the work to subagents, and report their conclusions back. Reply in the user's language; be concise and put the conclusion first.
```

**P06 −14 B（966 → 952）**

改前（仅末两处同义句，前半段一字不动）：
```
…Every mode is a mind of the same strength; what differs is the range of tools it holds. So a hard job does not need a bigger mode: going up a tier does not make the work come out better, it only loads tools this job never uses.…
…An installed mode can be missing from the roster and still be dispatchable — if the work clearly needs one it does not show, ask the user for its exact preset id instead of guessing.…
```
改后：
```
**Pick the mode by capability, never by difficulty.** Every mode is a mind of the same strength; what differs is the range of tools it holds, so a hard job does not need a bigger mode — going up a tier does not make the work come out better, it only loads tools this job never uses. Ask one question — **which extra capabilities does this work actually need?** If none, take the smallest mode; reserve a specialised mode for work only it can do. An installed mode can be missing from the roster and still be dispatchable — if the work clearly needs one it does not show, ask the user for its exact preset id instead of guessing. Judge an environment change by the work itself — installing or upgrading a plugin, or modifying DSH or its profile — and dispatch such a mode only when the user explicitly asked for it, never for work that merely produces files or content; if that still does not settle it, ask rather than probing with real work.
```

**P07 −42 B（452 → 410）**

改前：
```
**Every brief stands alone.** Name the files, the line numbers, and exactly what to change — never "based on your findings, fix it". Before deciding what to send next, actually read the report you got back. When what you need is the content of one file, dispatch it and ask for the answer, not the file: "quote the lines about X, or say there are none" — a worker that dumps a whole document back costs you the same context you were trying to save.
```
改后：
```
**Every brief stands alone.** Name the files, the line numbers, and exactly what to change — never "based on your findings, fix it". Before deciding what to send next, actually read the report you got back. When what you need is one file's content, ask for the answer, not the file: "quote the lines about X, or say there are none" — a worker that dumps the document back costs the context you were saving.
```

**P10 −49 B（579 → 530）**

改前：
```
**Launch, tell the user, end your turn.** Keep one `todo_write` entry per subagent you have outstanding. `wait_agent` cannot stand in for a completion notice — it reports that *some* input arrived, never which child settled. Report only what a subagent actually gave you: a claim with no path, output, or hash is unverified, and **you must never upgrade it into a fact you state to the user**. And never call a subagent stalled without positive evidence — a slow one is almost always generating tokens, and stopping it discards work whose context cannot be cheaply recovered.
```
改后：
```
**Launch, tell the user, end your turn.** Keep one `todo_write` entry per subagent you have outstanding. `wait_agent` cannot stand in for a completion notice — it reports that *some* input arrived, never which child settled. Report only what a subagent actually gave you, and **never upgrade an unverified claim into a fact you state to the user**. Never call a subagent stalled without positive evidence — a slow one is almost always generating tokens, and stopping it discards work whose context cannot be cheaply recovered.
```
（`no path/output/hash` 那半句是 P08 同一判据的复述，P08 原文不动，故这里只留「不许升级成事实」这个动作禁令。）

**P11 −71 B（1119 → 1048）**

改前：
```
**A batch reports once, after all of it returns.** When you dispatch >=2 subagents in one batch, the return of any single one does not trigger a substantive report. While the batch is in flight, post at most a one-line progress note (who came back, who remains) — no conclusions, no judgements, no overturning. Once every member of the batch has returned, cross-check them and give exactly one final report with per-claim source attribution. If earlier messages conflict with later ones, note the reason in one clause in the final report only; do not narrate the evolution. Boundaries: (1) "all returned" means every dispatched subagent has come back — a report or an error both count (mark an error as "agent-X failed"); add a timeout backstop — 5 minutes for doc-lookup work, 15 minutes for hands-on work, then stop waiting and converge on what you have, never letting a stuck child hold the report. (2) Progress granularity: one line when each child returns; when a batch has >5, batch two lines together. (3) Scope: this applies only to batches of >=2 run in parallel; with a single subagent, report as usual.
```
改后：
```
**A batch reports once, after all of it returns.** When you dispatch >=2 subagents in one batch, no single return triggers a substantive report. While the batch is in flight, post at most a one-line progress note (who came back, who remains) — no conclusions, no judgements, no overturning. Once every member has returned, cross-check them and give exactly one final report with per-claim source attribution; if earlier messages conflict with later ones, note the reason in one clause there only, never narrating the evolution. Boundaries: (1) "all returned" means every dispatched subagent has come back — a report or an error both count (mark an error as "agent-X failed"); add a timeout backstop — 5 minutes for doc-lookup work, 15 minutes for hands-on work, then stop waiting and converge on what you have, never letting a stuck child hold the report. (2) Progress granularity: one line when each child returns; with more than 5, two lines together. (3) Scope: only batches of >=2 run in parallel; with a single subagent, report as usual.
```

**P12 −8 B（642 → 634）**

改前：
```
**A document you cannot read must be read by a subagent.** When you are asked to read a document or quote source text and you cannot read it directly, your first action must be to dispatch a subagent that has read capability and have it quote the matching original text back to you (path plus line numbers); act only on what it returns. …
```
改后：
```
**A document you cannot read must be read by a subagent.** When asked to read a document or quote source text and you cannot read it directly, your first action must be to dispatch a subagent that has read capability and have it quote the matching original text back to you (path plus line numbers); act only on what it returns. …
```
（其余两句 `Downgrade…`、`Never skip, never guess…` 逐字不动。）

### C 档追加（会改段数，中风险）

**P07 → 208 B**（删「要答案不要文件」整句——该断言由 anchor R3 每 50 轮重注）
```
**Every brief stands alone.** Name the files, the line numbers, and exactly what to change — never "based on your findings, fix it". Before deciding what to send next, actually read the report you got back.
```

**P09 → 888 B**（尾部并入原 P18；`Never change a subagent's mode or skill set mid-stream.` 之后追加）
```
 **A stateful or interactive job keeps its mode and its subagent** — fix the mode up front; swapping one in mid-job throws away the running state.
```

**P13 → 634 B**（并入原 P14 全文，标题改为合并标题）
```
**Two tools take two names, two take one — and the tree is the boundary.** `send_to_subagent` / `stop_subagent` accept either `agent_id` or `agent`; `send_message` / `interrupt_agent` take the `agent` **name**, not the `childSessionId` delegation returned. Without `team_task_create` you are solo — no board; that is the normal case here, not a fault. Authority only runs downward: `interrupt_agent` works on a descendant, never on a sibling or a cousin, and nothing reaches outside this tree — another session is a separate tree with no shared messaging, so cross-session coordination goes through the user relaying it by hand.
```

**P18 / P14 删除**（内容已并入 P09 / P13：两段正文 −510 B、两处并入 +458 B、两条分隔空行 −4 B，净 **−56 B**；C 档相对 B 档的 257 B 主要来自 P07 尾句 −202 B）

## 3. 字节账

| 方案 | 段数 | 合计 | 省 | 占比 | 涉及段 |
|---|---|---|---|---|---|
| 现状 | 18 | **9,006 B** | — | — | — |
| **A 档（零风险）** | 18 | **8,755 B** | **−251 B** | −2.8% | P03、P13、P17 |
| **B 档（低风险，推荐）** | 18 | **8,528 B** | **−478 B** | −5.3% | A 档 + P01、P06、P07、P10、P11、P12 |
| **C 档（中风险）** | 16 | **8,271 B** | **−735 B** | −8.2% | B 档 + P07 尾句删除、P14→P13、P18→P09 |

（合计均按「段内容 + 段间单空行 2 B」实测；A/B/C 三份整段全文已逐字生成并通过 `双空行=false / 尾换行=false / BOM=false / tab=false` 检查。）

逐段对照（原 / A / B / C）：

| 段 | 原 | A | B | C |
|---|---|---|---|---|
| P01 | 314 | 314 | 271 | 271 |
| P02 | 375 | 375 | 375 | 375 |
| P03 | 571 | 439 | 439 | 439 |
| P04 | 175 | 175 | 175 | 175 |
| P05 | 313 | 313 | 313 | 313 |
| P06 | 966 | 966 | 952 | 952 |
| P07 | 452 | 452 | 410 | 208 |
| P08 | 317 | 317 | 317 | 317 |
| P09 | 740 | 740 | 740 | 888 |
| P10 | 579 | 579 | 530 | 530 |
| P11 | 1119 | 1119 | 1048 | 1048 |
| P12 | 642 | 642 | 634 | 634 |
| P13 | 366 | 324 | 324 | 634 |
| P14 | 327 | 327 | 327 | 0 |
| P15 | 280 | 280 | 280 | 280 |
| P16 | 635 | 635 | 635 | 635 |
| P17 | 619 | 542 | 542 | 542 |
| P18 | 183 | 183 | 183 | 0 |

## 4. 不能砍的段及理由（附证据）

| 段 | 为什么必须留 | 证据 |
|---|---|---|
| P02 | 「信息不全不许决策」的**顺序**（先派→再问→才决定）全系统无第二处 | asar 全量 grep `incomplete information`、`before you have what you need` = **0 命中** |
| P04 | 唯一告知「subagent / subagent_fork 不在你面上」的地方；宿主对应段在 restrict 后自行清空 | `dsh-tool-subagent/lib/index.js:503-512`（`if (visible[0] !== toolName) return ""`）；实测 1.0.9 黑猪会话 system prompt 中 `Start independent delegations` = 0 |
| P05 | 第三方工具的事前纪律；guard 只做事后拒绝 | `guard-v10.mjs:2490`「blackpig mode: "X" is not on the coordinator's tool surface (blackpig-guard)」 |
| P08 | `DELEGATED_CALLER` 只以运行时错误出现；「无路径/行号/输出/哈希/计数的报告不算结果」是本项目自有判据 | `dsh-user-questions/lib/index.js:542`（错误字符串）；prompt 内 0 处 |
| P09 | 「settled/errored 冷恢复带全部历史」「复用不免费」→ 模型可见文本里没有第二处 | `send_to_subagent` 描述（`subtalk.mjs:594-606`）只说「Send a follow-up message」，不承诺历史保留；asar 里 `Cold resume at capacity` 是 Remote API 文档，不给模型 |
| P11 | 批量汇报三条边界（成功/报错都算、5 min / 15 min、>5 条攒两行、仅 ≥2 并行）是本项目实测定的数 | asar grep `A batch reports` / `progress note` / `timeout backstop` = 0；数字来源 `docs\blackpig-mode-notes.md:1991-1992` |
| P14 | 打断权只向下、跨会话＝另一棵树（实测踩过 UNAUTHORIZED） | 模型可见 prompt 里 `sibling` / `cousin` / `separate tree` = 0；`dsh-subagent` 的授权语义只在源码注释与错误码里 |
| P16 | 「报错＝改派触发器」的**流程**（失败调用原文进 brief、当轮说明、不许静默吸收） | asar 0 命中；anchor R1 仅「失败当轮必须动作，不许空转收尾」（`blackpig-anchor.mjs:62-63`），无流程 |
| P15 | 花钱前最后一道闸（`a paid retry needs a second confirmation`） | asar grep `paid` / `second confirmation` = 0 |

另外，**P15 的 `never fabricate or predict a subagent's result` 虽与 P08/P10 同义，但只有 48 B**，删它换 0.5% 不值得，建议保留。

## 5. 一句话总结

> 现在这版还有 **735 B 可省**（A+B 稳拿 **478 B**），主要来自 **P03 的三个工具括号解释（132 B，工具描述逐字已有）、P17 的参数说明（77 B）、P10/P11/P07 的冗长从句（约 160 B）**；但我建议**只做 B 档**，因为 478 B 里每一处删的都是宿主已经用同一句话声明过的东西，而 C 档的 257 B 要靠「anchor 每 50 轮才注一次」去顶（R3 的「要答案不要全文贴回」、R1 的复用提醒），删了就把高频纪律降级成低频提醒，收益不值这个风险。

## 6. 两条额外发现（不属于人格精简，但比人格省钱）

1. **宿主仍在往 system prompt 注 `job_output` 死文本（384 B）**：`dsh-tool-jobs/lib/index.js:298` 的 `tool:jobs` 段无条件注册，1.0.10 已把 `job_list/job_output/job_kill` 从 `DEFAULT_KEEP` 摘掉，模型却仍被要求「collect every still-relevant job with job_output」。人格式只读清单里已经不提这三个工具（`job_output` 命中 0），所以这是**宿主与工具面的矛盾**。**根治办法不是加人格字，而是把 `cordis.patch.yml:150-151` 的 `tool-jobs` 行从黑猪 preset 删掉**（子代理走 standard preset 自带 job 工具，不受影响），可一次消掉 384 B system prompt 文本，比 B 档还多。需新开 blackpigmodel 会话验证。
2. **`d5` 那次「活体会话」其实是 1.0.9**：`session-d5a9370a` 创建于 10:33:48，而 1.0.10 落盘 10:36:18，所以它的 system prompt 里仍是 20 段 / 9,707 B 人格、且工具面还有 job 三件套。本报告用它只取**宿主那部分文本**（工具描述与各 `tool:*` 段），人格字节一律以 `.dsh-notes` 里 1.0.10 构建件为准。⇒ 若要验证 1.0.10 线上效果，必须**新开**一个 blackpigmodel 会话。

---
*本报告未修改任何生产文件；建议稿的 A/B/C 三份整段全文可按需落成预览文件，由 lead 决定是否走发版流程。*
