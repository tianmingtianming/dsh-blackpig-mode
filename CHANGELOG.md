# Changelog — dsh-blackpig-mode

本卡最近全文复核：2027-01-01

## 2027-01-01（1.2.39：静态重复文案精简 / briefRefusal 统一 / 超时计数提醒 / schema 与校验错门禁）

- **1.2.38 未发版**：无独立发布；其改动全部合入 1.2.39（按发布纪律，不补发、不复用 tag）。
- **静态重复文案精简**：`blackpig-budget.mjs` 的 `budgetContractText` 把 “Stop anytime if short: report `NEED +n: reason` (the brain will budget_add and continue the same q).” 压为 “A `NEED +n: reason` resumes the same q via budget_add.”；`coordinatorWakeText` 去掉与 `budget_add` 描述重复的 “Do not top up in small amounts and do not wait for a NEED.”；`cordis.patch.yml` persona 的 brief/INPUT/OUT 细节改为引用 `blackpig_start_task` 的 `brief` 字段 schema，80% 句压为 “deliver its OUT items”；`subtalk.mjs` 重做 brief 说明同样引用该 schema；`budget_add` 描述补 “Top up in one batch; after BUDGET-WAKE do not wait for a NEED.”；2027-01-01 实测 `budgetContractText` 固定 547 字符（5 位上限如 50,000 为 552、100 为 550；原 593/598/596 已过时）。
- **briefRefusal 统一到现行 OUT 三选一 / REPORT LIMIT**：`blackpig-roster.mjs` 的 `briefRefusal` 与 `input-paths-unparseable` 文案改为 `TASK:` / `INPUT:`（每行一个绝对路径或 `none`）/ `OUT:` 三选一（action ≤3 行；conclusion ≤`report_limit.max_lines` 行 + 证据；relay 写自有临时区只报路径 + ≤5 行摘要），并提示必填 `report_limit` 与 worker 收到的 `REPORT LIMIT` 行；`validateStartTaskArgs`、`blackpig_send_to_subagent`、persona 不再复述旧 OUT 细节。
- **`[TIMEOUT]` 诊断引导**：`timeoutNoticeText` 增加读最后报告并诊断（brief 范围过大 / deadline 过短 / worker 卡住）、继续/改范围/更新走 `blackpig_progress_update`、不要假定失败；仍只提醒、不停止 worker。
- **超时计数与 `[TIMEOUT-WAKE]` 督促提醒**：`blackpig-task-list.mjs` 在 running→timeout 转换处递增计数（同 worker 累计 total / 连续 consecutive，按协调者会话树累计 tree total；进程内、跨重启从 0、按会话树隔离）；同 worker 连续 ≥2 或累计 ≥3、同会话树累计 ≥10 时向协调者 `followup` 一次 `[TIMEOUT-WAKE]`（worker 仍为 timeout、绝不 interrupt，无固定分钟兜底）；followup 成功才清零对应桶（对应 worker 桶与树计数），失败下轮重试；total 跨 register/reactivate 保留，仅在 reported 成功时清 total+consecutive，failed 非超时只清 consecutive；无固定分钟兜底、不 interrupt、无新 timer；会话树计数按 caller 会话隔离。
- **`start_task` schema 顶层 `oneOf`**：仅加顶层 `oneOf: [{ required: ['tools'] }, { required: ['reuse_worker'] }]`（无 `anyOf`/`not` 等），`tools` 字段描述同步新派/reuse 规则。
- **`dispatch-choice-conflict` 双模板按所传字段选择**：同时传 `reuse_worker` 与 `tools`/`skills` 时按所传字段选模板（传了 `tools` → `START_TASK_TEMPLATE_NEW`，否则 `START_TASK_TEMPLATE_REUSE`），文案分别提示删除 `reuse_worker` 保留 `tools` / 删除 `tools`/`skills` 保留 `reuse_worker`；`tools`/`skills` 字段存在即算冲突（不再要求非空）。
- **拒全零 worker id（含 schema pattern）**：`WORKER_ID_RE` 与 `reuse_worker` schema `pattern` 排除 `00000000` 与全零 UUID；空串/全零值拒 `reuse-worker-invalid`、零副作用。
- **同一校验错连续 ≥3 次并入 guard 失败账本**：`guard-v10.mjs` 的 `blackpig_start_task` 校验错（取 `error.info.code` 或消息前缀 `code:`）连续同 code ≥3 次时以 `kind:'validation'` 条目并入失败步骤账本（FIFO(5)/TTL(30min)/disposed/会话隔离沿用）；此后每次 `inspect` 持续拒 `failure-not-delegated` 并附 `START_TASK_TEMPLATE_NEW`/`_REUSE` 正确模板，brief 含该错误正文 ≥16 连续字符即清（snippet 取具体错误正文、去 code 前缀、≤80 字符；只抄通用句或仅抄 code 不清账）；换 code/成功/超时清账；只拦 `blackpig_start_task`，不拦不清 `send_to_subagent`；1.2.37 重试成功清账保留；`delegationBriefText` 增加 `brief` 键；`__testFailureGate` 导出 `validationFailureFrom` 与两模板。
- **BRIEF/OUT/INPUT/REPORT LIMIT 权威面收紧**：`blackpig_start_task` 的 `brief` 字段 schema 为三段与 `report_limit` 的唯一权威面，persona/subtalk/roster/validate 文案改为引用该 schema（不足段仍拒 `brief-not-structured`、INPUT 有内容无绝对路径仍拒 `input-paths-unparseable`）。
- **版本/文档**：`package.json` version=1.2.39（`repository`/`engines.dsh`/`files[]` 30 项无需新增文件）；README/CHANGELOG、docs 现行卡（six-dispatch-gates/tool-surface/roster-dispatch-criteria/提示词面静音与精简/03/06）、records 六字段台账与工作区 `docs\全库插件补丁索引.md` 同步；`verify.ps1` 已更新并 383,758 B（BOM EF BB BF、LF、Parser 0 errors），含 1.2.39 断言与超时/校验错白盒；临时离线 HOME `verify.ps1 -Profile livetest -StrictSizes` 通过（exit 0/FAIL 0/WARN 0）；1.2.39 已于 2027-01-01 发布（commit 004d1b6822、annotated tag v1.2.39、npm/GitHub v1.2.39，tgz sha256 5e6571a5…9690）并装入 desktop（31 文件 sha 全一致），已重启运行正常（127.0.0.1:28949）。

## 2027-01-01（1.2.37：失败步骤门禁「重试原工具成功即清除」修复）

- **修复**：`guard-v10.mjs` 失败步骤账本原先只在 `tools/post-execute` 记失败、从不因重试成功而清账，协调者重试原工具成功后仍被 `failure-not-delegated` 拦住，与拒绝文案「retry the original tool first」不符。现在同一协调者会话某工具调用结果非失败（`failureFrom(result)===undefined` 且不是 `isError` 错误结果）且该工具属于会入账类别（不在 `FAILED_STEPS_EXEMPT`）时，按 `sessionId` 删除账本里 `entry.tool===toolName` 的条目（本会话×本工具）。被豁免的失败（权限拒绝/`ABORTED` 系/黑猪策略拒绝）是 `isError` 结果，不会误清；其余不变：只记协调者、FIFO(5)/TTL(30min)/agent disposed 清理/进程重启语义、多会话隔离、`inspect` 只拦 `blackpig_start_task`/`blackpig_send_to_subagent`、brief 16 字符原文规则与豁免表。
- **回归测试**：`verify.ps1` 新增直接驱动 `installFailedStepsGate` 注册的真实 post/pre 监听器白盒探针：file_info 失败→start_task 拒 `failure-not-delegated`；同工具成功→条目清除→放行；其他工具/其他会话不受影响仍拦；豁免工具、被豁免失败结果、非协调者不误删；FIFO(5)/TTL/只拦派活入口/brief 原文命中照旧；并断言成功清除代码与 `record(exec, result)` 存在（非死代码）。
- **版本/文档**：`package.json` version=1.2.37；README/CHANGELOG 顶部条目、`docs/blackpig-six-dispatch-gates.md` 现行卡（复核日期 2027-01-01）、records 六字段台账与工作区 `docs/全库插件补丁索引.md` 同步；`verify.ps1` 字节表/needle 更新，BOM 保留，WS5.1+pwsh7 Parser 0 errors；离线临时 profile `verify.ps1 -StrictSizes` exit0/FAIL0/WARN0；未发布、未安装、未改生产 profile。
## 2026-12-31（1.2.36：模型池价格分 0–100（0=免费/无成本）/ 能力指标绝对数 / persona 宗旨与规则）

- **取消旧精确单价实现、改为可选价格分 0–100（0=免费/无成本）**：1.2.35 的模型池条目输入/输出单价与币种栏（`.poolPrice` 等旧精确单价实现）已取消；当前价格分输入仍复用 `priceDraft`/`priceError` 同名变量（草稿与行内错误状态）；`client.js` 在备注下方加入条目级可选「价格分 0–100（0=免费/无成本，100最贵；留空=未知）」输入（仅可编辑条目；回填/保存/行内错误同备注逻辑；NFKC+trim 后必须是 0–100 整数，0 合法保存（0=免费/无成本），全角数字经 NFKC 归一后为合法，如 `２０`→20、`０`→0，非法仍拒：负数/小数/>100/非数字/科学计数/中文；非法整批不发请求，零部分写入）。
- **服务端 priceScore 与 v4 存储**：`blackpig-subagent-model.mjs` 白名单加 `priceScore`（整数 0–100；0=免费/无成本且为合法值，留空=未知、不默认 0，负数/>100/小数/非数字非法整批 `invalid-request`）；`set()` 保留 `priceScore`+`note`；`set-selection` 不带价格分；`overrides.json` 写 `FORMAT_VERSION=4`；读取兼容 v1/v2/v3/v4（v3 旧 `price` 对象丢弃，v1/v2 无 `priceScore` 正常），写 v4 不带旧 price 对象；v4 文件若仍含旧 `price` 对象会 fail-closed（整份 `overrides.json` 不可读），手改/降级前须先移除；保留 1.2.35 的 `set-pool` 带 `price` 键整批拒绝语义（防旧客户端）。
- **能力指标绝对值**：`blackpig-capabilities.mjs` 的 `steps`/`calls` 去掉相对同档倍率，改为每次已交付样本的绝对中位数（如 `steps=4 calls=7`）；新增 `tok`（已交付样本有效 token 中位数；<1000 整数、≥1000 用 k 一位小数，如 `tok=42k`）；新增 `cost = round(tok/1000 × priceScore)`（无量纲，仅 tok 与 priceScore 都有才显示（priceScore=0 合法并显示 `price=0`/`cost=0`，不省略），不把无 price 当 0）；`[cap]` 字段顺序固定为 steps/calls → tok → price → cost → eff/step → burn（仍保留 burn%/softstop/budgetAdds/dur/dl/speed/outcome 计数）；名册 Model pool 行尾摘要改为 `[cap <bucket> n=12 del=83% tok=42k price=20 cost=840 speed=120]`（缺项省略、del=0 省 tok/cost、去 burn、仅 n≥3、≤90 字符、读失败省略），roster 从模型池读取并传入该模型 `priceScore`。
- **人格**：`cordis.patch.yml` 原 `[cap]` 句替换为 Mission 宗旨 + 最终规则（质量先看 Model pool notes、证据非裁决、n/delivered/timeout/empty-report/burn/tok/steps/calls/price/cost/dur/dl/speed 的用法；9,270 字符，仍 10 段），不新增段落。
- **校验**：`verify.ps1` 更新字节表、persona needles、模型模块/客户端 needle、提示面改为允许 price/cost/tok 但禁 UI 文案与旧 price 对象；白盒探针覆盖 priceScore 0–100 校验（0 合法保存、全角０→0、负数/101/1.5/abc 非法、留空未知）与 v1–v4 读取/迁移、set-pool 带旧 price 拒绝、`set()` 保留价格分、`set-selection` 拒绝价格分、steps/calls/tok 绝对中位数、price/cost、pool tag 新格式、旧样本缺字段兼容、输入价格非法样例；BOM EF BB BF、Parser 0 errors；离线 `verify.ps1 -StrictSizes` FAIL0/WARN0/exit0。
- **版本/文档**：`package.json` version=1.2.36；README/CHANGELOG、docs 现行卡（03/06/release-discipline/roster-dispatch-criteria/提示词面静音/工具面/DSH适配）、records 台账与工作区全库补丁索引同步；未发布、未安装、未重启、未改生产 profile。

## 2026-12-31（1.2.35：注入面精简 / persona 与预算契约缩短 / 模板与工具描述去重）

- **协调者 persona 精简**：`cordis.patch.yml` persona.prefix 9,182 → 7,766 字符（10 段不变；文件 56,112 → 54,706 B；末段追加 `[cap]`/Model pool 备注使用规则 239 字符）。去掉与工具 schema/宿主模板重复的复述：brief/OUT/报告要求的细节引用 `brief` 字段、Requirements 的两式细节引用 `blackpig_requirement` 说明；保留角色与核实顺序、发言闸门、复用/验收/预算/范围/树边界等全部行为句；对应 needle 断言同步改写，被移走的细节由工具 schema 承载。独立验收补回：全文落盘/引用路径/结束清理句移入 `start_task` 的 `brief` 字段描述；`stopping it discards work` 与 `**After you dispatch, stay quiet** — a dispatch is not news.`（连同 `[TIMEOUT]` 句）恢复到 persona；`[GATE]` 用户回合恢复固定发言句。
- **预算契约与提醒**：`blackpig-budget.mjs` 的 `budgetContractText` 667 → 598 字符（固定文案 593 字符 + token 上限十进制位数：5 位如 50000 为 598、limit=100 为 596；保留 N/缓存 ~1/50、先估算、不等 100% 即报 `NEED +n: reason`、brain 续同一 q、守 brief 范围/不扩范围、20/40/60/80/100% 检查点、80% 交 OUT 三件套/文件三种交付、100% 禁工具 + DONE/NEED）；`budgetReminderText` 的 checkLine 恢复 `Stop anytime with \`NEED +n: reason\` if more is needed.`（20/40/60% 提醒明说可随时报 NEED），80% 文案去掉重复措辞（保留 pct、used/limit/left、NEED 语法、80% OUT 三件套、停止扩范围与无 `budget_add` 100% 硬停说明）；100% 文案（拒工具/步提示/60s ALERT）不动。预算闸门/计数/定时器逻辑未改。
- **逐轮固定模板**：`blackpig-task-list.mjs` 的 `[GATE]` 内部回合变体缩短，用户回合保留固定发言句（“Waiting for subagents is unnecessary — 0 text is fine; call tools and speak only when the result is ready.”）；`[PENDING]` 头尾缩短（保留未回不结论 + “Speak only when the user must act; else wait.” + 判证据是否够）；`blackpig-ctx-reminder.mjs` 的 `[CONTEXT-STATE]`、`blackpig-file-guard.mjs` `SHELL_OPENING_HINT`、`blackpig-roster.mjs` 名册索引头同批缩句；`blackpig-msg-ack.mjs` legend 恢复原样（others need no action）；`[TASK-LIST-STATE]` missing 模板已最短保留原样；动态数字未动。
- **工具描述去重**：`blackpig-task-list.mjs` 的 `reuse_worker` 与 `report_limit` 字段、`subtalk.mjs` 的 `report_limit` 字段恢复完整原文（保留全部哨兵示例与 “example only” 限定）；`budget_add` 描述仅删与 `start_task` 的 `budget` 字段重复的软停句（该规则仍在 `budget` 字段），其余按需追加/3-10 计数/`budget-invalid`/冷恢复语义保留；`brief` 字段新增全文落盘/引用/清理句。字段名/类型/必填/default/校验未改。
- **独立验收修复与全量复查**：按 q10 审计恢复三条无等价承载规则（见上：`brief` 全文落盘、`stopping it discards work`、派活后安静/用户回合 GATE 固定句）；例子审计补正：`blackpig_requirement` 工具描述补模型可见示例 `blackpig_requirement({"id":"r5","status":"done"})` → `Requirement r5 is now done.`，`budget_add` 描述恢复 `never resets used tokens`；`git diff HEAD` 逐条对照原始文案确认其余删改均有等价承载（工具 schema/运行期通知/预算提醒），无规则、示例、错误码、sentinel、格式串或数字口径丢失。
- **能力卡（1.2.35 追加）**：`blackpig-capabilities.mjs` 的 `[cap]` 去重键从「会话 × 模型身份」改为「会话 × 模型身份 × 预算档」（同身份不同预算档各显示一次）；渲染门槛 n≥3 → n≥1（仅 n<1 隐藏）；纯失败组（delivered=0）也渲染，n、delivered=0%、各 outcome 计数照给，steps/calls/eff-step/burn 输出 n/a，自检不崩不误隐藏；样本新增 `deadlineMs` 与 `elapsed`（`noteCapabilityDispatch` 加 `deadlineMs`，`roster.mjs` 复用/新派两处传 `resolvedDeadlineMs`），聚合按 `at - dispatchedAt` 求耗时中位与触线次数，`[cap]` 行尾追加 `dur=<中位分钟>m dl=<触线数>`（≤15 字符）；旧账本缺 `deadlineMs` 字段按 0 兼容；新增 `capabilityPoolTagOf` 供名册 Model pool 行尾用（同 provider/model 跨 effort，取样本数最多且 n≥3 的 bucket，`[cap n=.. del=..% burn=..%]` ≤55 字符，delivered=0 省 burn，读失败省略）。
- **人格（1.2.35 追加）**：persona 末段追加 `[cap]` 与 Model pool 备注使用规则（证据/偏好；burn≥90% 或 softstop≥1 → 下轮预算 +~25% 或拆 brief；steps/calls>1.2x → 该模型更费步；speed 低 → 只用于质量关键活；n 少只当提示；delivered≠质量），不新增段落（仍 10 段），不重复预算/慢 worker 句。
- **版本/文档/校验**：`package.json` version=1.2.35（`files[]` 仍 30 项、字节表仍 31 项）；README 现行版本与本版内容同步；`verify.ps1` 字节表与 persona/能力卡探针/模板/工具描述 needle 同步（BOM 保留）；离线校验结果见本轮回报；未安装、未重启、未改生产 profile。

## 2026-12-31（1.2.34：重启后任务清单 live 核对 / stale running 自动降级）

- **重启恢复 live 核对**：`blackpig-task-list.mjs` 的 `recoverTaskListFromLedger` 新增 `options.agents`（宿主 `agents` 服务，与 `blackpig_query` 同源；`agent.status` → `agent.fiber.state`）。台账 open/running 记录恢复时，live 明确 idle 或宿主查无此 agent ⇒ worker 直接恢复为 `failed`（`settledReason: 'stale-running'`），条目带 `[STALE-RUNNING]` 备注（crashed/no report），不再显示 running、不产生 `[PENDING]` running、不阻断 `answered`；live 为 running 或服务不可得 / `get` 抛错 / 状态读不出 ⇒ 保持 running（保守，answered 仍被拦）。
- **刷新路径自动降级**：新增导出 `reconcileLiveWorkers` / `liveWorkerStateOf` / `agentsServiceOf` / `STALE_RUNNING_MARKER`；`applyUpdates`（`blackpig_progress_update` 入口，answered 硬闸之前）与 `applyNewItems` 对内存 `worker.status==='running'` 查 live，已非 running 且无 report ⇒ 自动降级 failed（`[STALE-RUNNING]`，同步结算台账），live 不可得时不动。
- **验证/文档**：`verify.ps1` 新增隔离 HOME 白盒探针（absent/idle 不 running 且 answered 放行、live running 恢复且 `startedAt=dispatchedAt`、抛错/不可得/状态未知保持 running 且 answered 被拦、首次 progress_update 自动降级、无 deadline→timeoutDisabled / 过期 / 终态 / 已有桶 / 无 agents 既有用例不回退）与静态断言；`package.json` version=1.2.34（`files[]` 仍 30 项、字节表 31 项）；README 现行版本与本版内容同步；`verify.ps1` 字节表同步（BOM 保留）；离线 livetest 两轮 FAIL0/WARN0、check READY；未重启生产。

## 2026-12-31（1.2.33：非黑猪模式名册/注入隔离修复 / 全部模型可见文本审计修正 / 能力账本白盒补测）

- **非黑猪模式名册 / 注入隔离修复**：preset 判定以宿主投影（`agentPresets`）最权威（读到非黑猪 id 不回落 header），投影读不到时用已提交的 `agent-preset/selected` 记录优先于 `composedPreset` 与 header（header 只是创建元数据）；`blackpig-roster.mjs` / `blackpig-msg-ack.mjs` / `blackpig-watchdog.mjs` / `blackpig-file-guard.mjs` / `blackpig-ctx-reminder.mjs` 监听 `agent-preset/selected`，切走非黑猪立即撤下/注销 `[MSG-STATE]`、`[CTX-HIGH]`、名册索引、影子描述/开场提示并清缓存、投递与预热状态，切回黑猪立即补装；名册索引在请求时复查黑猪树，`pre-step` 守卫失败即注销清理；runtime-context 的 CLEARED 空快照不再被当作历史名册/开场提示被清掉（名册索引与 file-guard 开场提示按 surface 可见性判定，不每步重投）；`roster` 导出 `__testIsBlackpigTreeAgent` / `__testTreePresetOfAgent` / `__testNoteCommittedPreset`。
- **全部模型可见文本审计修正**：统一复用口径（仅任务需要其上下文才复用；报告够用就新派）、BUDGET-WAKE / budget_add 按 NEED 或剩余工作、OUT 三选一（action/conclusion/relay）校验文案、`budget` 软停描述（100% 拒下一次工具调用、60 秒告警、绝不中断/截断）；名册派活回执删去「告诉用户 / 写他人文件」矛盾句，保留「自己不能改文件且保持安静」；coverage-gate missing 提示补 `blackpig_requirement` 入口。
- **能力账本白盒补测**：`verify.ps1` 新增能力账本白盒用例（旧模型样本与空行保留、TTL 90 天、65 身份留 64、4096 样本上限、n<3 与 counts 自检、同 bucket 全局 delivered 中位数基线）。
- **版本/文档/校验**：`package.json` version=1.2.33（`files[]` 仍 30 项、字节表 31 项）；README 现行版本与本版内容同步；`verify.ps1` 字节表（package.json / README / CHANGELOG）同步（BOM 保留）；离线 livetest 两轮 FAIL0/WARN0、check READY；未安装、未重启生产。

## 2026-12-31（1.2.32：模型池面板按最新目录重塑列表 / 已勾选在前未勾选沉底 / 保存清理目录外旧条目）

- **模型池面板**：每次打开强制刷新共享模型目录并按最新目录重塑列表：只显示目录内现存模型（目录外旧模型移除、新增模型自动出现）；已勾选模型排前、未勾选沉底（组内保持稳定顺序）；保存只写目录内模型并清理已删模型的会话选择/覆盖引用，仍存在的勾选与备注按 provider+model 保留；修复标签截断。
- **版本/文档/校验**：`package.json` version=1.2.32（`files[]` 仍 30 项、字节表 31 项）；README 现行版本与模型池口径同步；`verify.ps1` 字节表（client.js 125245、README/CHANGELOG 实测值）与面板 needle 断言同步（BOM 保留）。

## 2026-12-30（1.2.31：A/B/C 三隐患修复 / 名册只投一次 / 提示与接力规则 / 本地模型能力卡 / 非黑猪树隔离）

- **A（工具面读不到不再静默 / 不拒绝）**：`blackpig-file-guard.mjs` 的 `scopeToolReachable` 改为有界重试 `SCOPE_SURFACE_READ_ATTEMPTS = 3`；仍读不到工具面时**放行本次调用**（不拒绝，保持 fail-open 语义），同时通过 `[SCOPE-GUARD]` 通知（`followup`）协调者提醒用户；按根会话 60s 限流去重，通知失败不影响放行；`selfHidden`（本模块自摘 `blackpig_scope`）保持加闸 fail-closed。
- **B（失败调用退 uses + 墓碑清理）**：`takeScopeDeclaration` 耗尽票保留墓碑（`remaining=0`）至在飞调用结束；新增 `refundScopeUse`（按 use ticket 幂等退 +1）与 `pruneExhaustedScopeDeclarations`；本闸自拒 / 下游 `tools/pre-execute` 抛错 / `tools/post-execute` 抛错均退款，成功结束才清理无在飞使用的墓碑（`declarationId` 贯穿 active call 记录）。
- **C（tree 判定缓存）**：`treeVerdictCache` 改存 `{ verdict, source, at }`；header/root 稳定来源整会话缓存，composedPreset/工具面来源只缓存 `TREE_VERDICT_SOFT_TTL_MS = 15000`；上限 `TREE_VERDICT_CACHE_MAX = 1024` 逐条淘汰最旧；`agent/disposed` 改按会话精确清理 `clearTreeVerdictForSession`；树判据变回黑猪时 `restoreHidden` 先撤限制，撤不掉按 fail-closed 加闸。
- **名册只投一次**：`blackpig-roster.mjs` 新增 `rosterIndexHashOf` / `rosterTextVisibleInSession` / `rosterIndexDeliveryOf` / `rosterIndexVisibleForQuery`（`ROSTER_INDEX_SECTION_NAME = 'blackpig-roster-index'`）；按「当前可见面」（`session.surface.nodes` + `eventAt(seq)`，runtime-context section 或文本兜底）判定：哈希一致且当前可见→跳过注入；哈希变化或已不可见（压缩/摘除）→重投全文；`blackpig_query({})` 的 already-in-context 只在当前名册确实可见时提示；`rosterIndexDelivered` 按会话记录并在 `agent/disposed` 清理；导出 `__testRosterIndexDeliveryOf` 供离线探针。
- **提示 / 提醒 / 沟通最短化 + 文件接力 + 用完即清**：协调者 persona 与 `blackpig_start_task` 的 brief 说明改为 OUT 三选一（action ≤3 行 / conclusion ≤N 行+证据 / relay 写自有临时区，只报路径 + ≤5 行摘要）；INPUT 由下一跳读取；最后一跳临时文件送 Recycle Bin 并回报是否回收；正式产物放正式目录；`report_limit` 按任务自定（示例 relay 5–10 行/600–1000 字）；复用/失败/DELEGATED_CALLER/artifact 句同步收紧。提醒文案更新：`[BUDGET]` 100%/80%/checkpoint、`[BUDGET-ALERT]`、`[MSG-ACK-WAKE]`、`[MSG-STATE]` legend、`[CONTEXT-STATE]`、`[GATE]`、`[TIMEOUT]`、`REPORT LIMIT` 行与 idle 短唤醒均缩短为同义最短文本（锚点/错误码/字段不变）。
- **本地模型能力卡（纯本地账本）**：新增 `blackpig-capabilities.mjs`（656 行；`~/.dsh/blackpig-capabilities.json`，原子写，30 天窗口、90 天过期、64 身份键/4096 样本上限，坏文件当空账本）；`budget` 记录 soft stop / step 起点 / assistant 输出 token 与耗时；`roster` 派活与 `subtalk` 续派/改档时记身份与预算档；`task-list` 结算（reported/timeout 等）写样本；`blackpig_start_task` 回执附 `[cap]` 行（同一会话同一模型身份只附一次，渲染前自检失败则隐藏并 warn）；不注册工具、不写 runtime-context、不存 brief/报告原文。
- **`reuse_worker` 前置校验与派发失败回滚**：`blackpig-task-list.mjs` 的 `validateStartTaskArgs` 只接受合法 worker id（完整小写 UUID 或 8 位 id8 前缀，`isValidWorkerId`/`WORKER_ID_RE`），`"no"/"false"/"none"/"yes"/"0"/"null"/"undefined"/"new"` 等哨兵/乱串前置拒 `reuse-worker-invalid`（isError=true、零副作用，文案：新 worker 请省略 `reuse_worker` 并传 `tools`，复用才传有效 worker id）；schema `reuse_worker` 加同形 `pattern` 与说明，`START_TOOL_DESCRIPTION` 同步；`start_task` 校验错误直接抛给宿主（不再被 catch 吞成普通 `tool-failed`）；新增 `rollbackNewTask`，派发抛错或返回非 `ok:true`（如 `reuse-mode-unknown`/`worker-busy`/`reuse-send-failed`）时撤销已建 `q<n>`、`R.children` 与 report limit 后抛出（isError=true）；正常成功路径不变。
- **非黑猪树隔离**：`blackpig-msg-ack.mjs` / `blackpig-watchdog.mjs` / `blackpig-worklog.mjs` / `blackpig-roster.mjs` 各自加 tree 守卫（自身或沿 `header.parentSession` 上溯任一祖先 preset 为 `blackpigmodel`/`blackpig-worker` 才处理；读不到一律当不是）；非黑猪会话零 `[MSG-STATE]` 注入/零登记、零 settle-ledger/零 followup、零 worklog 写盘、零名册注入/缓存；watchdog `recordReceivable` / `handleSessionEvent` 改为带 `ctx` 版本。
- **版本/文档/校验**：`package.json` version=1.2.31，`files[]` 加入 `blackpig-capabilities.mjs`（30 项）；README / docs 现行章节同步（含 `reuse_worker` 合法 id 前置拒绝与派发失败回滚）；`verify.ps1` 字节表、files[] 计数（30/31）、A/B/C、名册只投一次、能力卡、隔离、OUT/接力/回收/短文案正向与反向断言，新增 `reuse-worker-invalid`/`rollbackNewTask` 正反断言与隔离 HOME 白盒探针，能力卡+名册纯函数白色盒探针同步（BOM 保留）；`check.ps1` 无 files/import 列表，无需同步。未安装、未重启生产。

## 2026-12-29（1.2.30：冷恢复成本提示 / budget_add 预留与回滚 / 60s ALERT 定时器清理 / 死代码删除）

- **冷恢复成本提示**：`blackpig-budget.mjs` 新增 `coldResumeHintText({ ctxPct, ctxPctWindow })`（S=round(ctxPct/100×ctxPctWindow)，hit=round(2000+0.02×S)），subtalk `targetState=finished` 回执（含 interruptReason 优先分支）与 roster `reuse_worker` 回执共用同一句：有数据 `Cold resume re-reads its full history (~S tokens): ~hit on a cache hit, ~S on a miss. If its report is enough, start a new worker; reuse only if the task needs its context.`，无数据退化为 `Cold resume re-reads its full history: ~2% on a cache hit, full price on a miss. If its report is enough, start a new worker; reuse only if the task needs its context.`；running 目标不追加。
- **人格 / 工具说明**：`cordis.patch.yml` 复用段补 `Reuse only if the task needs its context (if its report is enough, start a new worker); a cold resume re-reads the whole history.`；`budget_add` 描述补 `A finished target cold-resumes by re-reading the full history; an add below that cost can be eaten before its first tool call — grant used+context+margin, or start a new worker.`；`[BUDGET-WAKE]` 补 `Cold resume re-reads the full history (a miss bills full price); a small add may be eaten before its first tool call — grant used+context+margin, or start a new worker.`
- **budget_add 发送前预留与回滚**：`subtalk.mjs` 对已有预算记录在 `callSendMessage` 之前先拍快照（`snapshotWorkerBudget`）并 `addWorkerBudget` 预留；发送成功后只收尾（无旧记录才 `beginWorkerBudget`）；`callSendMessage` 抛错、`sent.ok===false`、messageId 缺失时用 `restoreWorkerBudget` 回滚 tokenLimit/segmentBase/segmentAdd/warned/warnPending/warnText/workerMilestone/milestonesHit（深拷贝）/stopped/stoppedAt/stopAlerted/contractDelivered/hardStopText/settled/settledAt/updatedAt 15 项，不碰 tokens/overLimitCount；`reuse-turn-failed`（消息已接纳）不回滚。
- **60 秒 `[BUDGET-ALERT]` 定时器**：`blackpig-budget.mjs` 增加模块级清理器注册（`clearStopAlertTimerFor`），`apply` 内注册按 childId 清旧 timer；subtalk 追加成功与 roster 复用重置成功后调用，失败分支不清（不吞旧 ALERT）；只清此刻已存在的 timer，之后新触发的 100% 软停会重新装 timer 并正常发 ALERT；`noteStopReport`/`turn/end`/`subagent/end`/`disposed` 行为不变；`addWorkerBudget` 函数体不出现 `overLimitCount`。
- **死代码**：删除 `blackpig-task-list.mjs` 的 `markWorkerBudgetStopped` 与 `blackpig-subagent-model.mjs` 的 import；面板 `budgetStopped` 仍由 `budgetOverLimit`/记录兜底。
- **80% 检查点跳过是设计**：`budgetMilestonesOf`/`budgetNewMilestones` 只返回已越过且未提醒过的里程碑（追加后的旧段已越里程碑不重复提醒），不是缺陷，逻辑不改。
- **版本/文档/校验**：`package.json` version=1.2.30；README 现行版本号与预算复用提示更新；`verify.ps1` 断言、行为探针与字节表同步（BOM 保留）。

## 2026-12-30（1.2.29：BUDGET-ALERT 误取消 / report_limit 事后提示失效 / 版本）

- **1.2.28 未发布**：无独立变更，合入 1.2.29。
- **P3 BUDGET-ALERT 误取消**：`blackpig-budget.mjs` 的 `noteStopReport` 不再 `JSON.stringify` 扫整段事件/报告正文；只取 `assistant/message` 事件的 message text 块（或 `subagent/end` 报告文本）首行，且只看 trim 后行首 `DONE` / `NEED ±n` / `CAN-FINISH`；正文/工具结果/原始 JSON 任意位置出现这些词不再误清 60 秒告警计时器。
- **P1 report_limit 事后提示失效**：`subagent/end → settleQuestionFromReport → captureLastReport` 发生在宿主把报告投递给父会话之后，无干净交付前钩子；降级为只记账/格式标注：删除 watchdog 里对 worker 的返工 `followup` 与 fallback `callSendMessage`、删除 `REPORT_LIMIT_REWORK_TEXT` 与 attempts 状态键；`evaluateReportLimit` 超限一律返回 `over-limit`（不再消耗 attempts、不再发消息），超限仍记 `report format: over-limit (lines … / chars …)`。
- **P2**：P1 降级后已无报告返工/重发路径（无 delivered 标记可误置）；旧 attempts 进程内记录忽略即可，不破坏现有记录读取。
- **版本/文档/校验**：`package.json` version=1.2.29；README 现行口径与安装版本更新；`verify.ps1` 断言与字节表同步（BOM 保留）。

## 2026-12-29（1.2.27：提醒卡片化 / 校验拒绝 isError / 预算收口提示 / query 空结果冷却）

- **提醒卡片化**：`blackpig-budget.mjs` 的 `noticeMessage` 改为 `source: { kind: 'blackpig-budget', form: 'notice' }`（`[BUDGET-ALERT]` 与 `[BUDGET-WAKE]` 共用）；`blackpig-task-list.mjs` 的 `[TIMEOUT]` followup 改为 `kind: 'blackpig-timeout'`，同文件 `[IDLE-CHECK]` 短唤醒改为 `kind: 'blackpig-idle-check'`，均带 `form: 'notice'`。worker 内部 steer 不变；`humanMessageTextOf` 对非 `user` kind 照旧返回空串，watchdog 的 `parentFactsOf` 仍按正文 `[SETTLE-MISSED]` 认回执，file-guard/msg-ack 无 source.kind 识别逻辑。
- **file-info**：`{list:true, path, paths:[]}` 的空数组 `paths` 视为未传，不再报 `not both`；真冲突报错附 metadata(`paths`) 与 listing(`path`+`list:true`) 示例；metadata 模式空 `paths` 仍拒。
- **失败步骤闸门文案**：`guard-v10.mjs` 的 `failedStepDenialReason` 指明这是主代理自己某步失败导致的阻塞，先修正参数重调原工具；派子代理不能解除该阻塞（`${tool}`/`${code}` 占位符与顺序不变）。
- **start_task 拒绝 isError**：`blackpig_start_task` 校验拒绝（`reasoning-effort-invalid` / `dispatch-choice-conflict` / brief 缺失等）改为抛出错误，宿主结果 `isError=true`；`blackpig_start_task` 在 `FAILED_STEPS_EXEMPT` 内，不触发 blocked-step 闸门，修正后立即重发可用。成功回执对同 `requirement` 下同/近似文本或近期（1h）因预算 dropped 的任务追加 `[NOTE]` 提醒（优先 `reuse_worker`/续用或给足预算），不拒绝调用。
- **提示与规则**：协调者 persona 补预算按任务类型估算（不写死数字）、80% 必需交付 OUT、NEED 一次批够、同 worker 连续 2 次 NEED 无产物就停、预算 dropped 优先 `reuse_worker`、`update_goal` complete/blocked 仅直接人类回合或当前 goal round；`budgetContractText` 与 80% `budgetReminderText` 改按 FILE/CONCLUSION 类型收口（文件→当前可用版本；结论→已有结论+证据+未决项），`[BUDGET]` 与 `NEED +n: reason` 保留；预算闸门逻辑未改。
- **blackpig_query detail 冷却**：同调用方会话 + 同 worker 的 detail 在 30s 内重复且上次结果无文本（无 assistant 回复或最后报告无 text）时返回缓存结果并附一行英文提示（刚查过、无新内容，稍后或换方式）；有文本结果不缓存不拦；缓存为模块级 Map，按 30s TTL 剪枝、上限 200。
- **版本/文档/校验**：`package.json` 1.2.27；README 现行口径与安装命令更新；`verify.ps1` 字节表与文案断言、`check.ps1` 同步。

## 2026-12-29（1.2.26：超限计数按会话树隔离）

- **`overLimitTotal` 按会话树隔离**：`blackpig-budget.mjs` 删除进程级全局 `overLimitTotal`，改为按协调者会话 id 分桶的 `overLimitBySession`（`overLimitTotalOf` / `setOverLimitTotalOf`，键取 worker 的 `callerSessionId`）；新会话从 0 开始，送达 `[BUDGET-WAKE]` 只清对应会话树桶，单 worker 3 次与会话树 10 次阈值不变；旧进程内状态里的 `overLimitTotal` 字段在读取时迁移删除（不崩溃）；`Session over-limit stops: N` 文案不变。

## 2026-12-29（1.2.25：单一 `q<n>` 任务身份 / 一次报全错误 / requirement 两模式 / 超时通知 / 旧词清理）

- **单一任务身份**：任务号只由系统分配 `q<n>`。`blackpig_start_task` 的 `items` 必须恰好一条 `{ text }`（自动 `q<n>`，拒绝 0 条/多条、拒绝手填 `items[].id`/`items[].task`）；删除模型可见的 `question` / `task` / `description` / `detail` 参数、`report_mode` 与 `TASK:` 行 task slug 解析；`blackpig-task-occupancy.mjs` 删 `taskSlugFromText` / `explicitTaskSlug` / `briefTaskSlug`，任务绑定只按 `q<n>`。
- **start_task 校验**：新增 `validateStartTaskArgs`（零副作用）一次收集全部缺失/非法项，返回 `issues` + 可复制 `template`（`START_TASK_TEMPLATE_NEW` / `_REUSE`）；`brief` 三段校验复用 roster 的 `briefGaps` / `briefRefusal` / `inputPathsOf`（缺段 `brief-not-structured`、INPUT 不可解析 `input-paths-unparseable`）；`tools` 与 `reuse_worker` 二选一（冲突 `dispatch-choice-conflict`），`report_limit` / `budget.token_limit` / `deadlineMs` / `model_index` 无默认必填，多档模型 `reasoning_effort` 必填。
- **requirement 两模式**：`blackpig_requirement({ text })` 新建 `r<n>`，`{ id, status, note? }` 更新；混用拒 `requirement-mode-conflict`（附两段 template），缺 `text` 拒 `requirement-text-required`。
- **send_to_subagent**：删除 `question` 参数；`report_limit` 改为本次可选覆盖（省略沿用任务已存值）；仍只跟进 worker 唯一未结任务（无 `task-not-active`、多条 `task-ambiguous`）；去掉 `report-limit-required` 新工分支与 `question-task-mismatch`。
- **超时通知**：`runQuestionTimeoutSweep` 首次命中向协调者 `followup` 一次 `[TIMEOUT]`（含 `q<n>`、worker id8、明确 worker 未停止），同一 `q/worker` 去重、发送失败不记账；状态仍只标 `timeout`，不停止 worker；定时器仍归 task-list 单槽。
- **文案**：persona / GATE / scope / query / roster 拒绝与回执文案按 `q<n>`、`reuse_worker`、`tools`、`deferred` 需 `note` 等新契约改写；`[TIMEOUT]` 进 Speech gate 通知列表；query `near:"*"` 说明改为 running/known workers；`create`/`query` 回执去旧词。
- **README / verify / check**：README 现行口径与迁移示例同步；`verify.ps1` / `check.ps1` 期望、needle、字节表同步（BOM 保留）。

## 2026-12-30（1.2.24：单 worker 写操作全免（含 pwsh）/ 2+ worker 恢复自动声明、删除豁免账本）

- **单 worker 全免（q141）**：`blackpig-file-guard.mjs` 的 `soloWriteVerdict` 每次 `tools/pre-execute` 现算同树 running worker 数（除自己与根）；solo 时 `write`/`edit`/`apply_patch`/`delete`/`pwsh` 等所有写操作直接 `return next()` —— 不取票、不占锁、不调 scope、不记账。agents/status 读不到 ⇒ `'unknown'` 继续走闸（fail-closed）；root 仍不入闸。
- **删除 q130 账本**：彻底移除 `exemptWrites` / `exemptMisses` / `exemptDirty`、`exemptLedgerClaimOf` / `promoteExemptLedger` / `activeExemptWalks` / `markExemptMiss` / `markExemptDirty` / `recordExemptWriteIntent` / `findScopeConflict`、exempt ticket/claim 分支与 `soloExemptCalls` 等计数；solo 写入不留任何记录。
- **2+ worker 恢复旧自动声明**：`autoScopeDeclaration` 与调用照回 1.2.20；`write`/`edit`/`apply_patch` 无票时从路径参数自动声明文件目标 + 加锁 + 冲突检查（冲突仍 `scope-conflict` 带 holder；自动声明失败才 `scope-required`）；`pwsh` 多 worker 仍只读免票、写需显式 scope。
- **文案**：`SCOPE_TOOL_DESCRIPTION` 与 `SHELL_DESC_PREFIX` / `SHELL_OPENING_HINT` 补「单 worker 全免（含 pwsh）；2+ worker pwsh 需声明、write/edit/apply_patch 自动声明」；锚点/错误码/参数名/`Examples (not the full list)` 不变。
- **verify**：q130 的「多 worker 无票 scope-required / 单 child pwsh scope-required / 账本 promote」断言改为 q141 新行为（solo 放行、自动声明、账本符号反断言）；字节表同步。未 commit、未发布、未安装、未重启。

## 2026-12-30（1.2.23 待发：100% 软停计数 / 3·10 复查提醒 / 旧自动 BUDGET CHECK 清理）

- **单 worker 豁免 / 2+ worker 上闸（q130）**：`blackpig-file-guard.mjs` 新增 `runningSiblingWorkers` / `soloWriteVerdict`，仅当同树内除自己与根外无 running worker（且未被标 dirty、无不可枚举豁免写）时，对 `write`/`edit`/`apply_patch`（`autoScopeTargetsFromArgs` 可推导）免声明、不占锁；每次 `tools/pre-execute` 现算不缓存；agents/status 形状读不到 ⇒ fail-closed 加闸。豁免写入经 `fs/*-intent` 记入 `bag.exemptWrites<root,key,{sid,kind,at,label}>`；第 2 个 worker 出现时 `promoteExemptLedger` 转正为 `bag.scope` claim（owner=原 worker，ticket=`exempt:<sid>`），`acquireScopeDirs` 冲突检查同时扫账本（对已写文件报 `scope-conflict` 带 holder），同 owner 转正不判冲突；在飞豁免写在 intent 阶段若已多写者则单目标试占（冲突抛 `scope-conflict`、成功 post-execute 释放）；旧 child idle/dead 账本降历史不阻塞新 child；disposed/teardown 清账本；intent 缺失/键失败标 root dirty 强制加闸。旧自动声明 `autoScopeDeclaration` 移除：多 worker 写工具必须显式 `blackpig_scope` 声明（单 child `pwsh` 仍 `scope-required`）；`blackpig_scope` 工具仍注册可用可 `drop`。文案压缩：`SCOPE_TOOL_DESCRIPTION` 1959→883、参数 schema 6 项 2713→623、`SHELL_DESC_PREFIX` 252→188、`SHELL_OPENING_HINT` 200→148，前缀/提示加 “when 2+ workers are active”；锚点/错误码/参数名/JSON 字段不变。`verify.ps1` 同步字节与 q130 断言。
- **软停计数（q125）**：`blackpig-budget.mjs` 的 `enforceStop` 首次触发时 `overLimitCount++`/进程全局 `overLimitTotal++`（同一停重复事件不重复计；`addWorkerBudget` 不重置且清 `stopped`，续跑后再停计新一次；`resetWorkerBudget` 清零）；单 worker 3 次或全局 10 次时 `deliverOverLimitReview` 向协调者 followup `[BUDGET-WAKE]` 复查提醒，送达后清零对应计数，协调者离线时计数保留并在 `retryForAgent`/`agent/status` 重试；正常 100% 软停不额外提醒/ALERT。
- **旧路径清理**：删除旧自动 BUDGET CHECK / 不可达唤醒路径的函数、常量与状态字段（旧协调者唤醒标记、提醒发送状态、待发标记、定时器与旧告警文案）；`coordinatorWakeText` 去旧失败分支，base/全局句改为「先复盘根因」口径（单 worker 停 `(<n> stops)` + 先复盘预算/方向与 brief、读最后报告、不小额补、不等 NEED；会话级为模式问题，先复盘近期派活预算/brief/并发）；`verify.ps1` needle 同步/反断言，字节表同步。
- **验证**：单测 `budget-softstop.test.mjs` PASS（3 次/跨 worker 10 次/去重/清零/加预算不重置/离线重试）；未 commit、未发布、未安装、未重启。

## 2026-12-30（1.2.22 待发：派活预算契约 / 分段阈值 / 严格 100% 软停 / 面板活跃度排序）

- **派活预算契约（q101）**：`blackpig-budget.mjs` 新增 `budgetContractText` / `BUDGET_CONTRACT_CONTEXT_NAME`，在 `agent/created` 时以 worker scope `systemPrompt.context` 一次性注入（每 worker 只注入一次，不每 step 重复）；`blackpig-roster.mjs` / `subtalk.mjs` 派活与续派正文不再每步附加预算提示（仅 `budget_add` 保留 GRANTED 行）。契约写明预算 X effective tokens、随时可 `NEED +n: reason`、20% 提醒、80% 末段警告、100% 强制软停。
- **分段阈值提醒**：新增 `budgetInitialMilestones` / `budgetSegmentMilestones` / `budgetMilestonesOf` / `budgetNewMilestones`；起步段按 20/40/60/80/100% × 初始额度，`budget_add` +N 后按 `L_old + 20/40/60/80/100% × N` 分段（100→200 得 120/140/160/180/200），只对新跨过的里程碑各提醒一次；80% 文案点明最后 20% 与 `NEED +n: reason`。
- **严格 100% 软停**：`used >= limit` 即 `tools/pre-execute` 拒绝下一次工具调用（不打断正在执行的那次），`agent.steer` 发 `[BUDGET] 100%: stop work; reply DONE or NEED +n: reason`；60 秒无汇报向协调者发一次 `[BUDGET-ALERT]`（`BUDGET_STOP_ALERT_MS`）；正常 DONE/NEED 汇报不再额外 ALERT，清理旧自动 BUDGET CHECK/WAKE 静默路径；`budget_add` 清 stopped、新段重新提醒。
- **面板排序与 stopped 标记**：`blackpig-task-list.mjs` 增 `noteRequirementActivity` / `markWorkerBudgetStopped` 与 `requirementOutputOf.lastActivityAt`；`panelState` 输出 `lastActivityAt` / `budgetStopped`；`client.js` 按「在跑 > 最近活动 > 完成」排 R 与子任务，worker 100% 软停显示「等追加/已停」，追加后消失。
- **全量提示压缩（q103）**：协调者 persona `cordis.patch.yml` 去重压缩 8869→6067 字符（10 段，保留安全/权限句、P7 两句、BUDGET-WAKE/Speech gate/Requirements 锚点）；`blackpig-file-guard.mjs` 的 `blackpig_scope` 描述与 shell 前缀/开场提示压缩；`blackpig-task-list.mjs` GATE 四套与 start/update/requirement 描述压缩（保留 `[GATE]`/`Internal turn`/`0 text is fine`/等待与汇报不必要）；`subtalk.mjs` / `blackpig-roster.mjs` 工具描述压缩；`blackpig-budget.mjs` hint/GRANTED/契约/checkpoint 压缩（保留 `NEED +n: reason`、20/40/60/80/100 分段、80% 最后 20% 警告、100% 严格软停汇报）；`blackpig-ctx-reminder.mjs` CONTEXT-STATE 与 `blackpig-coverage-gate.mjs` GATE_MESSAGE 缩短。只压措辞/去重，不改逻辑；worker persona 在独立私包内未动。
- **剩余提示/通知/回执压缩（q107）**：`blackpig-task-list.mjs` 的 idle-check 快照与其短 followup、`[PENDING]` 抬头/落款与明细、`[STALE-OPEN]`、`[REPORT-WAITING]`、report_limit 行与返工/校验拒绝文案全部缩短；`verify.ps1` needle 同步、字节表按现码更新。语义、锚点、错误码、占位符与 1.2.22 预算语义不变。
- **其余文案压缩（q108）**：`blackpig-roster.mjs` 拒绝/nextAction/起始回执/模式 id 报错压缩；`subtalk.mjs` 回执/拒绝理由压缩（task-not-active、reuse-provider-unavailable、effort-applied-send-failed、cold-resume/unknown 说明等）；`blackpig-file-guard.mjs` 的 stale/claimed/scope-* 拒绝文案压缩；`blackpig-watchdog.mjs` 的 `[WATCHDOG-STALLED]`/`[SETTLE-STUCK]`/`[SETTLE-MISSED]` 通知压缩；`guard-v10.mjs` 的 run_code 拒绝与重复轮询/清单拒绝文案压缩。锚点/错误码/字段不变。
- **收尾文案（q110）**：预算契约补 `(cached input ~1/50)`（只契约一次，不每 step）；`effort-ceiling`/`tool-first-match`/`blackpig-msg-ack`/`blackpig-crash-reconcile`/`file-info` schema/`compat`/`blackpig-subagent-model` 的提示/拒绝/回执文案压缩；锚点/错误码/字段不变。
- **verify / 文档**：`verify.ps1` 同步 1.2.22 needle 与字节表（BOM EF BB BF 保留）；未 bump、未 commit、未发布、未重启生产。
## 2026-12-30（1.2.21：移除后置文本丢弃 / 改事前 soft 提示）

- **移除全部后置丢弃（q94）**：`blackpig-ctx-reminder.mjs` 删除 `llm/stream` 钩子与 `dropAssistantTextChunks` / `dropAssistantTextOnToolCall` / `suppressInternalTextFor` / `bufferUserTurnTextFor` / `blackpigStreamSessionId` / `isAssistantTextChunk` / `isToolCallChunk`，仅保留 `gateTextFor` 事前提示；`blackpig-task-list.mjs` 删除 `shouldSuppressInternalText` / `shouldBufferUserTurnText` / `markHumanSession` / `hasHumanSession` 与 `humanSessions` 状态，保留 `markTurnToolUsed` / `userTurnToolUsed` / `[GATE]` 切换。彻底避免工具调用后最终纯文本答复被静默丢弃。
- **事前提示改 soft 语气（q94）**：`gateTextFor` 四条 GATE 与 `cordis.patch.yml` 人格 `**Speech gate**` 改为 “waiting for subagents, relaying progress or writing confirmations is not necessary — 0 text is fine; call tools and end”，不再用强硬 “output NO text”；用户回合 GATE 同步说明等待/汇报不必要。
- **verify / 文档**：`verify.ps1` 删旧丢弃断言、加新提示文案断言与丢弃函数反断言，同步字节表（`blackpig-ctx-reminder.mjs` 30885 / `blackpig-task-list.mjs` 183679 / `cordis.patch.yml` 55764，BOM EF BB BF 保留）；README / CHANGELOG 写 1.2.21；`package.json` version=1.2.21。未 commit、未发布、未重启生产。

## 2026-12-30（1.2.20：section-mute 白名单制 / 用户回合文本丢弃）

- **黑猪侧 section-mute 白名单制（q82）**：`section-mute.mjs` 由黑名单改为白名单——协调者 / worker 各自 `COORDINATOR_ALLOW_SECTIONS` / `COORDINATOR_ALLOW_CONTEXTS` 与 `WORKER_ALLOW_SECTIONS` / `WORKER_ALLOW_CONTEXTS`（名单取自离线 HOME 真宿主首请求装配实测），`system-prompt/assemble` 瀑布丢弃名单外全部 section / context；Timeline 三条（`timeline:planning` / `timeline:state` / `timeline:maintenance`）自然被挡，仍保留两条同名空 context 遮蔽防 `refreshContext()` 复原；chat 等未挂本插件的模式不受影响。worker 保留其工具段与 `sandbox:policy` / `approval:policy` / `subagent:identity` / `blackpig-scope-shell-hint` 等必需段。
- **用户回合文本丢弃（q83）**：`blackpig-task-list.mjs` 的 `shouldSuppressInternalText` 扩展为「内部回合 || 用户回合已 tool/call 后的 step」，新增 `shouldBufferUserTurnText`；`blackpig-ctx-reminder.mjs` 在 `llm/stream` 对需抑制 step 丢文本，对用户回合首步缓冲判定——同 step 出现 tool-call 则丢文本、保留 tool-call/reasoning/usage/finish，纯文本（无工具）最终答复原样放行。
- **verify / 文档**：`verify.ps1` 同步白名单与 q83 needle 断言、更新 `section-mute.mjs`(24512) / `blackpig-ctx-reminder.mjs`(35601) / `blackpig-task-list.mjs`(185648) 字节表（BOM EF BB BF 保留）；README / CHANGELOG 写明白名单与本版口径。离线 HOME 真宿主验证通过；未重启生产。
## 2026-12-30（1.2.19：发言闸门收紧 / 内部回合文本丢弃 / 面板进度与在跑数 / Timeline 黑猪侧屏蔽）

- **发言阀门（q68）**：用户回合 `[GATE] New user request` 文案末尾新增 “Answer the user only — no waiting/progress/confirmation text.”；同一用户回合内一旦出现 `tool/call`（任意工具，含 `start_task` / `blackpig_*`），后续 step 的 `[GATE]` 切回内部禁言文案（回合状态记 `toolUsed`，`turn/end` 清零）；pre-step 仍兜底标记用户回合。`blackpig-task-list.mjs` 新增 `markTurnToolUsed` / `userTurnToolUsed` / `markHumanSession` / `hasHumanSession` / `shouldSuppressInternalText`。
- **内部回合文本丢弃（q68）**：用宿主真实钩子 `llm/stream` 瀑布（`dsh-llm/src/index.ts:1194`，`options.sessionId` 来自 `dsh-agent-loop/src/agent.ts:744`），在 `blackpig-ctx-reminder.mjs` 对内部回合的 assistant 文本丢弃 text block-start / text-delta / text block-end，保留 tool-call / reasoning / usage / finish；仅对“出现过人类消息 + 当前非用户回合 + 请求带 `blackpig_*` 工具”的会话生效（worker 会话与用户回合原文不受影响）。重启后人类历史在 pre-step 从会话日志补记为 `markHumanSession`。
- **面板（q68）**：`requirementProgressOf` 分母含全部 children、分子 = 终态 answered + dropped（示例 2/4，`task-list.mjs:2204`；tool schema 同步）；R 芯片改为 `2/4 · 1 在跑`（在跑数 = 该 R 下 worker 被判 running 的子任务数，无在跑省略；`client.js:535,749`），不再用 R 的 status 冒充运行数；行级 running 仍先查宿主 agents status/fiber.state，缺 live 才回落台账。
- **Timeline 黑猪侧屏蔽（q71）**：用户不能关 Timeline 插件；只改本包 `section-mute.mjs`：`MUTE_SECTIONS` 加 `timeline:planning`（coordinator），worker 模式用 `WORKER_MUTE_SECTIONS` 同样静音该段（`## Shared task planning`）；`timeline:state` / `timeline:maintenance` 是全局 required context，请求准入时 `refreshContext()` 会重解析，故在 preset scope 注册同名空 context 遮蔽全局 provider，并在 `system-prompt/assemble` 瀑布同时过滤 `decision.sections` 与 `decision.contexts`；其它模式不挂 `section-mute`，不受影响。
- **verify / 文档**：`verify.ps1` 加 Timeline 遮蔽断言并更新 `section-mute.mjs` / 字节表；README 现行口径更新到 1.2.19 并补 Timeline 屏蔽说明。本版 q68/q71 只改源码与 verify，未 commit、未 bump package.json、未发布、未重启；临时 DSH_HOME 验证后已回收。

## 2026-12-27（1.2.10：适配 DSH 0.4.0-rc.1 / Timeline 放行 / runtime-context 总开关 / 预算 80% 协调者唤醒与提示精简 / 工具 schema 压缩 / check.ps1 修正）

- **0.4.0 兼容**：`blackpig_query({search})` 改用 `session.readEvents()` / `snapshotEvents()` 取事件（旧宿主回退 `session.log`），恢复 `selfSeq` 上界；客户端优先解析 `remote:models`，保留旧 `remote.models` 回退。
- **Timeline 与提示面**：协调者 allow 名单与 `DEFAULT_KEEP` 加入 `timeline_tree` / `timeline_tasks` / `timeline_pull` / `timeline_read` / `timeline_reply`，人格移除 `todo_write` 指令与 allow/keep 项（Timeline 由自身 guidance 指导）；`section-mute` 静音未放行的 `tool:pty` / `tool:pty-panel`。
- **runtime-context**：persona 设 `includeRuntimeContext:false`；黑猪自有 10 个 runtime-context 全部标 `required:true`（guard 状态原已 required），确保任务闸门、预算、待齐、空闲、上下文、消息确认、stale guard 等不被总开关过滤；不再依赖空 context 覆盖 `harness:source` / `app:web-surface`。
- **预算**：worker 在 20% / 40% / 60% / 80% / 100% 各刷新同一份可撤回快照；worker 达到 80% 时 `followup` 唤醒空闲协调者（仅 `idle`；`[BUDGET-WAKE]`，每 worker 生命周期一次，忙碌/离线时保留快照并在后续 idle/created/pre-step 重试；`coordWoken` 不随 `budget_add` 重置）。唤醒文案要求协调者先通过 `blackpig_send_to_subagent` 向 worker 询问实情与方向是否需要调整，再自行决定；追加预算或收尾只是可能的结果，无需询问用户。超过 100% 不再唤醒，只更新超限快照；worker `subagent/end` 与 `budget_add` 撤下陈旧快照提醒；协调者快照同 worker 超限时只列超限文本。提示、回执、任务清单和面板只显示总量 / 额度、剩余或超出、状态与 usage 缺失标记，移除四类 token 拆分和 model/tool/step 辅助计数。
- **工具 schema**：压缩 `blackpig_start_task` / `blackpig_send_to_subagent` / `blackpig_query` / `blackpig_progress_update` / `blackpig_file_info` / `blackpig_stop_subagent` 的描述与参数说明；参数名、枚举、必填项、拒绝码与执行逻辑不变。
- **旧文档 / check**：`check.ps1` 接受现代 profile 的顶层 `- id:` patch 数组，只有出现 `- insert:` / `plugins:` 旧结构时才按旧规则校验；README 当前版本与安装命令更新到 1.2.10，1.2.9 候选文案改注为已发布历史。
- **验证**：`node --check` 全部源码模块通过；`verify.ps1 -Profile verify -StrictSizes` 离线副本 **FAIL 0 / WARN 0 / exit 0**；`check.ps1 -Profile desktop` **READY / exit 0**（不再因现代 profile 无顶层 `- insert:` 误报）；DSH 0.4.0-rc.1 离线真宿主（`_bp-vhome` verify profile + Timeline / terminal bundle，stub provider，无外联）抓到首请求 17 个工具（含 5 个 `timeline_*`）且不再含 terminal/todo_write；首请求 `timeline:planning` 在、`tool:pty`/`tool:pty-panel` 不在，`harness:source`/`app:web-surface`/sandbox/approval 可选 runtime-context 全部不在，working-directory 与 task-list-state 在；离线真宿主探针对真实协调者会话的假 worker 验证（run `20261227-135336`）：799/1000 不唤醒；800/1000 时 `agent.followup` 产生第二次真实 stub 请求，含 `[BUDGET-WAKE]` 与 `[BUDGET] Worker`，文案要求先向 worker 问清实情与方向再自行决定、无需问用户；1001/1000 不再产生新请求、只保留超限快照；`addWorkerBudget` 后 1601/2000 也不重新唤醒（`coordWoken` 保持）。worker 20% checkpoint 文本走模块探针验证。验证边界：未跑真实模型、未装生产、未发布、未重启。 〔2026-12-27 改·事实〕

## 2026-12-26（1.2.9 已发布：新派活契约 —— `blackpig_start_task` 首派 / 单 worker / 显式 `token_limit` 与 `deadlineMs` / 全局模型池 / 无 `report_mode`·`basis`·`reason`·`close`）

> 2026-12-27 注：1.2.9 已发布并装入；以下“发布候选 / 未发布 / 未验证”措辞为发布前历史记录。

- **工具面**：`blackpig_start_task` 成为新建任务与首次派活唯一入口（由 `blackpig_new_task_list` 改名，`blackpig_subagent_preset` 删除）；`blackpig_query` / `blackpig_send_to_subagent` / `blackpig_progress_update` / `blackpig_stop_subagent` 保留；一次派活只启动一个 worker，brief 仍必须含 `TASK` / `INPUT` / `OUT`。
- **源码 · 派活与结项**：`blackpig-task-list.mjs` 注册 `blackpig_start_task` / `blackpig_progress_update`；`blackpig-roster.mjs` 不再注册旧派活工具，改为供 `blackpig_start_task` 调用的内部名册匹配与派活执行（一次只派一个 worker）；`subtalk.mjs` 只注册 `blackpig_send_to_subagent` / `blackpig_stop_subagent`，删除 `report_mode` / `close` 参数与 `blackpig_subagent_preset` 文案。派活必填 `budget:{ token_limit }`、`deadlineMs`、`model_index`（1 起始，全局模型池内选一个）；运行中同任务补充可省略 `task`（多绑定拒 `task-ambiguous`）；冷恢复前新增 provider 可用性闸（`reuse-provider-unavailable`）；补证走普通 `blackpig_send_to_subagent` 消息；结项无 `basis` / `reason`，由 `blackpig_progress_update` 标 `answered` / `dropped`。
- **源码 · 预算与 token**：`blackpig-budget.mjs` 改为单一显式 `token_limit`（无默认、`BUDGET_TOKEN_LIMIT_MAX = 1000000000`）；`budget_add:{ token_limit }` 只追加额度、不清零已用计数；input / cacheRead / cacheWrite / output 四类分别计量，缓存 token 计入合计；达到 80% 时同时提醒 worker 与大脑，超限只提醒大脑，**绝不自动停止、截断或中断**；`model_calls` / `tool_calls` / `steps observed` 仅辅助展示。`deadlineMs` 显式必填无默认，超时只提醒。
- **源码 · 模型池与面板**：`blackpig-subagent-model.mjs` 新增 `readRootModelPool` 与 `set-pool` RPC（全局模型池、每模型推理等级与备注）；`client.js` 增加模型池多选 UI、模型备注、token 用量 / 额度与辅助 metrics，不再显示依据 / 理由；`subtalk.mjs` 的推理上限改按实际目标模型的 provider/model 读取；`guard-v10.mjs` / `blackpig-file-guard.mjs` 的保留集与提示改用 `blackpig_start_task`；`compat.mjs` / `blackpig-coverage-gate.mjs` / `blackpig-watchdog.mjs` / `blackpig-effort-ceiling.mjs` 同步工具名、错误提示与注释。
- **配置**：`cordis.patch.yml` 同批改动——人格前缀改为 `blackpig_start_task` 为唯一新派入口、结项走 `blackpig_progress_update`（移除 `report_mode` / `close: true` / 旧工具名口径）；`tool-registry-native` 的 `allow` 名单以 `blackpig_start_task` 替换 `blackpig_subagent_preset` 与 `blackpig_new_task_list`（24 → 23 个名字）。
- **verify / check**：`verify.ps1` 同批改动——字节期望表按实测更新，人格正向 / 反向断言及 roster、subtalk、task-list、budget、client、subagent-model 的静态断言同步新契约（`token_limit` / `deadlineMs` / `model_index`、四类 token、模型池 RPC、旧参数不得回灌）；`check.ps1` 的 extraDeny 检查对象改为 `blackpig_start_task`。**本版不是仅文档同步：源码 12 个模块、配置 `cordis.patch.yml` 与 `verify.ps1` / `check.ps1` 均有实际改动。**
- **版本与文档**：按用户明确要求将发布目标由 1.2.8 递增为 **1.2.9**（1.2.8 未发布、无 tag，1.2.9 亦未发布）；`package.json` version **1.2.9**（`files[]` 清单不变、无新增文件）；`README.md` 现行口径、已发布能力与安装命令（`dsh-blackpig-mode@1.2.9`、`v1.2.9`）同步到 1.2.9，并明确 1.2.9 是尚未发布、尚未验证的发布候选；历史版本条目不改写。
- **验证边界**：本次只做版本号与 `README.md` / `CHANGELOG.md` 同步；`node --check`、`verify.ps1`、离线宿主验证未在本次文档改动中运行，`verify.ps1` 的字节表也未同步（不在本次授权范围），发布前须按发布纪律补跑并更新；未提交、未打 tag、未发布、未安装。 〔2026-12-26 改·事实〕

## 2026-12-26（1.2.7：`blackpig_query` 空 `match` 回退修复 + `no-tool-or-skill-selected` 下一步）

- **背景**：运行时/模型把 `blackpig_query` 可选参数补成 `{"match":{"tools":{"indices":[],"names":[]},"skills":{"indices":[],"names":[]},"task":"..."},"detail":"","near":"","search":""}`；旧实现看到 `match` 是对象就进 `matchModes`，空选择返回 `no-tool-or-skill-selected` 且无 `nextAction`，会话 19/19 次卡死；`{}` / 无参 / `match:null` 正常回名册。
- **修法**：`blackpig-roster.mjs` 的 `queryAnswer` 入口新增 `matchHasSelection(match)`：`match` 是对象但 `tools` / `skills` 的 `indices` / `names` 没有任何非空条目（空数组/空字符串/缺失；仅 `task` 非空不算选择）时视为未提供 `match`，继续 `detail` → `search` → `near` 回退；全空时走 `renderRosterReceipt` 回全局名册/工具索引。非空但非法的条目仍交给 `matchModes`，`unknown-index` 等拒绝码与 `nextAction` 不变；有效 tools/skills 的最小覆盖匹配、fingerprint 与 grant 未改。
- **`no-tool-or-skill-selected` 下一步**：`tool-first-match.mjs` 该分支补 `nextAction: call blackpig_query with no arguments or {} to get the current tool/skill index, then resend ...`；`formatMatchReceipt` 失败回执原有 `result.nextAction || ''` 行会输出它，已在 `verify.ps1` 加断言锁定。
- **工具文案/schema**：`blackpig_query` 描述与 `match`/`tools`/`skills` 说明明确 `no arguments` 或 `{}` 回全局工具/技能索引、不要发送空 `tools`/`skills` 的 `match`、空 `match`（空 indices/names 或只有 task）会被忽略并按未提供回退；未加 DSH 不支持的 JSON Schema 关键字，`match:null` 仍等价无参。
- **同批同步**：`package.json` version **1.2.7**（`files[]` 仍 29 项，无新增文件）；`README.md` 版本号/安装命令/1.2.7 说明；`verify.ps1` 字节表与断言更新（空 match/空数组/仅 task/空 match+near/有效 match/unknown-index/`no-tool-or-skill-selected` nextAction）。未纳入 DSH 0.4.0 兼容，`engines.dsh` 仍 `>=0.3.0-rc.1 <0.4.0`。
- **验证**：`node --check` 全部 22 个 `.mjs` 通过；临时 mock 探针覆盖 `{}`/无参/`match:null`/空 match/空数组/仅 task/空 match+`near:"*"`/有效 match/`unknown-index`/`no-tool-or-skill-selected` nextAction；离线 `verify.ps1 -Profile verify -StrictSizes`（临时 DSH_HOME）**FAIL 0 / WARN 0 / exit 0**；未提交/未发布/未装生产/未重启。 〔2026-12-26 改·事实〕

## 2026-12-26（1.2.6：软预算 v1、报告格式标注与 IDLE-CHECK 短唤醒；未纳入 DSH 0.4.0 兼容）

- **软预算 v1**：`blackpig_subagent_preset` 可选 `budget: { model_calls?, tool_calls? }`（默认 8 次模型调用 / 24 次工具调用）；达到 80%（`BUDGET_WARN_RATIO`）时给该 worker 注册一次可撤回的 runtime-context 提醒。**软引导、不是硬上限**：不停止、不截断、不中断任何调用，也不自动中断 worker；`blackpig_send_to_subagent` 可选 `budget_add` 追加额度（只追加、不清零已用计数；写入成功才生效）。派活/续派回执、任务清单 worker 行与 `blackpig_query({detail})` 展示 used/limit 和 under-limit / near-limit / over-limit；计数仅在进程内、只统计模型/工具调用；token 仅在事件带 usage 时展示；重启不继承已用计数；非法预算返回 `budget-invalid`。
- **汇报契约与报告格式标注**：`report_mode` 英文指引改为结论先行 + 证据索引（`claim/fact | path:line | short quote or measurement`），去掉旧的约 500 / 2000 字符目标；`analyzeReportFormat` 在结算时静态标注三节是否齐全与证据是否可核验（`path:line` 路径判定跳过围栏/行内代码样例，命令输出、哈希、精确计数仍识别），只在任务清单 / `blackpig_query({detail})` 展示，不拦截、不改写原报告。`[IDLE-CHECK]` 改为短唤醒正文 + `blackpig:idle-check` runtime-context 快照，状态与下一步动作放快照；修正两处过期描述。
- **两处独立验证问题修复**：`blackpig-budget.mjs` 的阈值计算实际使用 `BUDGET_WARN_RATIO`（默认 0.8，行为不变）；`blackpig-task-list.mjs` 的 `hasVerifiableEvidence` 不再把围栏/行内代码里的示例 `path:line` 当真实证据。
- **兼容性范围**：本版未纳入 DSH 0.4.0 兼容性；官方目前只有 `0.4.0-alpha.1`，后续升级宿主时另行适配。`engines.dsh` 保持 `>=0.3.0-rc.1 <0.4.0`。
- **同批同步**：`package.json` version **1.2.6**（`files[]` 仍 29 项，无新增包内文件）；`README.md` 版本号/安装命令/1.2.6 说明；`verify.ps1` 字节表与版本注释按实测更新（README / CHANGELOG / package.json 字节同步）。
- **验证**：全部 22 个 `.mjs` `node --check` exit 0；离线 `verify.ps1 -Profile livetest -StrictSizes`（`_bp-vhome` 三 HOME 隔离）**FAIL 0 / WARN 0 / exit 0**；候选临时装入 `_bp-vhome` livetest 后已按备份逐文件还原为 1.2.5，未装生产、未重启、未提交/发布/打 tag。 〔2026-12-26 改·事实〕

## 2026-12-24（1.2.5：修 1.2.4 回归 —— 协调者 preset 的 tool-fs 只留 readImage、删掉 tool-fs-search 挂载行，堵掉 6 条 tool:<name> guidance 漏进系统提示）

- **背景（宿主 0.3.0-rc.5 行为）**：`tool-fs` 注册 `read` / `write` / `edit` / `apply_patch` 时各带一段 `tool:<name>` guidance，`tool-fs-search` 注册 `glob` / `grep` 同样各带一段；这些段**只看工具在本 scope 是否 `registered()`**，不看 `tool-registry-native` 的 root `allow`（allow 只裁工具面）。1.2.4 里协调者 preset 那两行 `- id: tool-fs` / `- id: tool-fs-search` 都没写 `config`（默认全开），于是 6 条 `tool:read` / `tool:write` / `tool:edit` / `tool:apply_patch` / `tool:glob` / `tool:grep` 的 guidance 漏进了系统提示——协调者工具面（14 项）里根本没有这些工具。
- **修法（`cordis.patch.yml`，照宿主 minimal 预设）**：`tool-fs` 加 `config: { read: false, readImage: true, write: false, edit: false }`（只留 `readImage`，因为 `read_image` 是协调者保留名、已在 preset 级 `tool-registry-native` allow 的 24 名里；`apply_patch` 随 `edit: false` 一起去掉、工具行 `ls` 的旧说明不动）；**整行删掉 `- id: tool-fs-search`**（chat / minimal 预设都不挂它，协调者本来没有 glob/grep）。协调者 14 项工具面与 allow 24 名不变；`cordis.patch.yml` 54,705 → 55,528 B。
- **`verify.ps1` 新增 5 条静态断言**：① patch 里 `tool-fs` 挂载行只允许 1 条（0 条 = `read_image` 一起没了；>1 条 = 有人又加了一条无 config 的）；② 该行必须有 `config:`；③ config 四键必须正好 `read: false` / `readImage: true` / `write: false` / `edit: false`（逐键正则）；④ 该行不得整行 `disabled: true`（会把 `read_image` 一起关掉）；⑤ 全文不得再出现 `tool-fs-search` 挂载行或 `@deepseek-ai/dsh-tool-fs-search`。5/5 的 OK 行补「tool-fs 只留 readImage（read/write/edit 关）、tool-fs-search 未挂」。字节表 `cordis.patch.yml` 54,705 → 55,528（skipSizeCheck）。
- **同批同步**：`package.json` version **1.2.5**（`files[]` 仍 28 项、包内无新增文件；无 BOM）；`README.md` 版本号 / 安装命令（`dsh-blackpig-mode@1.2.5`、`v1.2.5`）/「已发布的能力」段与新增「1.2.5 堵掉 tool:* guidance 泄漏」小节；`CHANGELOG.md` 本条；`verify.ps1` 字节表 `README.md` / `CHANGELOG.md` 参考值按实测更新。
- **验证**：离线 `verify.ps1 -Profile livetest -StrictSizes`（`_bp-vhome` 三 HOME 隔离）**FAIL 0 / WARN 0 / exit 0**。未做真实宿主端到端探针（本轮只改 preset 挂载与静态断言）；生产未装、未重启、未改 workspace 文档。 〔2026-12-24 改·事实〕

## 2026-12-24（1.2.4：宿主 0.3.0-rc.5 公开 API 对齐、guard 去 setRoot/roots、file-info 去 mtime、人格再精简 + preset 工具白名单、面板续派回退 answered）

- **宿主 0.3.0-rc.5 工具面只读公开 API（去 TS 私有名）**：`blackpig-file-guard.mjs` / `guard-v10.mjs` / `blackpig-coverage-gate.mjs` / `blackpig-ctx-reminder.mjs` / `blackpig-roster.mjs` / `compat.mjs` / `subtalk.mjs` 的工具面读取从 `tools.visible()` / `tools.names()` / `tools.definitions()` / `tools.schemas()` 全部改到 rc.5 公开的 `tools.getAll(scope)`（返回 `ToolDefinition[]`，取 `.name`）；`getAll` 抛 `ToolRegistryUnavailableError` 或形状不对 ⇒ 读不到 = `undefined`，**不当空集**（不误判「工具面为空」）。
- **`guard-v10.mjs` 去掉自制过滤 root（依赖 `tools.setRoot()` 与 `tools.roots` 私有表）**：整段删除 `ROOT_KEEP` / `createFilteredRoot()` / `setRoot()` 路径 / `releaseRoot()` / `installCoordinatorRoot()` 与 `toolRootsOf`；收窄只靠公开 `tools.restrict({ deny })`（隐藏）+ `tools.guard()`（硬拒）；deny 名单按单调累积维护（`hiddenByRestrict` 记被 restrict 真藏住过的名字，可见面只读 `tools.getAll(agent)`，新出现的非保留名补进 deny）；`run_code` 不进 deny（rc.5 `restrict()` 拒该名），由 guard 第一条永久拒；**`tools.checkGuards()` 返回值同时认 string 与 `{reason}` 对象**（rc.5 返回 `ToolGuardDenial` 对象，旧代码 `typeof reason === 'string'` 恒 false ⇒ 每次 sync 误报 `FAIL-CLOSED CHECK FAILED`）；restrict 自检区分「本层注册、restrict 摘不掉」的合法豁免（如桌面层 `cua_run_code`）与真坏层。
- **`blackpig-file-guard.mjs`**：删 `tools.schemas()` 死分支（rc.5 无该 API）；`subagentIdentity` 标签改读公开 `sessionProjections.getProjections(session, ['subagent'])`（旧 `get?.('subagentIdentity')` 删除）；`FsVersion` 当**不透明** token 整串相等比较（`readableDiff` 不再按 `:` 拆段读 size/mtime/ctime/inode）；`toolSurfaceHas` 只留公开 `getAll`；`blackpig_scope` 描述示例块缩短。
- **`file-info.mjs` 不再报 mtime**：rc.5 的 `FsInfo` 只有 `version` / `type` / `size`、没有公开 mtime 字段，`FsVersion` 明写不可解读 ⇒ 撤掉从 `version` 拆段取 `mtimeNs` 的做法、`OUTPUT_SCHEMA` 的 `mtime` 字段与 listing 的 mtime 渲染；`MAX_ENTRIES` / `MAX_BYTES` / `MAX_PATHS` 三上限不变。
- **`compat.mjs`**：`detectControlApi` 的 `wait_agent` 探测改读 `tools.getAll(undefined)`（rc.5 已删 `definitions()`，旧探测恒 undefined ⇒ `hasWaitAgent` 永远 false）；`getAll` 缺席才退回旧 `definitions()`。`subtalk.mjs` 的 delegated child 隐藏 interrupt 工具直接 `tools.restrict({ deny: requestedDeny })`（不再与 `tools.names().restrictable` 求交）。
- **面板续派回退 `answered`（`blackpig-task-list.mjs` 的 `reactivateQuestionWorkersForChild`）**：只有 `dropped` 永不重开；真正挂到该 child 的 `answered` 条目回退成 `checking` 并清掉上一轮的 `basis` / `reason`（续派 = 这件事又有活人在做，面板不再显示「已完成」）；`blackpig_progress_update` 的 `detail` 参数删重复描述。
- **`cordis.patch.yml` 人格再精简**（人格 prefix 块 11,009 → 9,106 字符）：删 7 处与工具 schema 重复的规则句——`reasoning_effort` 真实档位枚举（several/no/one）、用户 `ceiling` 上限（`effort-ceiling-exceeded` / `effort-ceiling-unverifiable` 句）、`report_mode` 显式必填、`TASK`/`INPUT`/`OUT` 三段式与「规则在 schema 里」提示、65% 上下文、任务清单「只记已派任务」、「一个参数两个值」；「思考深度与汇报长度不绑」与 `todo_write` 句以更短句保留。P7 句 `Report only what a subagent actually gave you and never upgrade an unverified claim into a fact you state to the user; never call a subagent stalled without evidence` 精简中曾误删，已按 1.2.3 原文还原（`verify.ps1` 新增正向 needle 锁定，另加 9 条反断言锁住被删句不回灌）。
- **preset 级工具白名单（`cordis.patch.yml` 新增 `tool-registry-native` 的 `allow` 24 名）**：rc.5 的 `restrict({ deny })` 只隐藏**继承层**工具，本 preset agent scope 上注册的 `cua_run_code` 属本层注册、摘不掉（协调者实测 15 项）；preset root 的 `allow` 过滤整张注册表（含本层），协调者工具面回到 **14 项**基线。allow = 协调者保留集全量（`DEFAULT_KEEP` + keep 配置 + `TEAM_CONTROL_TOOLS` + 计划模式条件工具 `exit_plan_mode`），绝不写 `run_code` / `cua_run_code`；只收窄协调者，worker 用各自 preset 不受影响。
- **同批同步**：`package.json` version **1.2.4**（`files[]` 仍 28 项、包内无新增文件；无 BOM）；本条 `CHANGELOG.md`；`verify.ps1` 字节表 29 项按实测更新（`cordis.patch.yml` 54,705 / `guard-v10.mjs` 217,692 / `blackpig-roster.mjs` 287,955 / `blackpig-task-list.mjs` 123,906 / `blackpig-file-guard.mjs` 213,814 / `subtalk.mjs` 91,007 / `file-info.mjs` 40,696 / `compat.mjs` 76,029 / `blackpig-coverage-gate.mjs` 14,558 / `blackpig-ctx-reminder.mjs` 27,961）并补 rc.5 公开 API / 不透明 FsVersion / `getProjections` / `getAll` / `checkGuards` 双层返回 / `tool-registry-native` allow 的正向与反断言。
- **验证**：1.2.4 离线 `verify.ps1 -Profile livetest -StrictSizes`（`_bp-vhome` 三 HOME 隔离）**FAIL 0 / WARN 0 / exit 0**。未跑真实宿主端到端探针（本轮只做公共 API 口径对齐）；生产未装、未重启、未改 workspace 文档。 〔2026-12-24 改·事实〕

## 2026-12-21（1.2.3：技能标签 `sNN` 可传、未知名字具名报错、need 规范化比较）

- **技能/工具索引兼容 `sNN` 标签**：`tool-first-match.mjs` 的 `resolveNeed`（原 `Number(raw)` 不接受 `s01`）与 `indexMap` 共用 `parseIndex`（字符串先 `trim()` 再 `replace(/^s/i,'')` 后 `Number`）；`skills:{indices:["s01"]}` 与整数 `1` 解析为同一索引，工具索引同样接受整数或 `sNN` 标签；非法/越界仍走 `unknown-index`。`blackpig-roster.mjs` 两处 `match` 参数 schema 的 `indices.items` 放宽为 `anyOf: [{type:'integer',minimum:1},{type:'string',pattern:'^[sS]?[0-9]+$'}]`（派活入参与 `blackpig_query` 同口径，仍是合法 JSON Schema、`additionalProperties:false` 未改）。人格选人段（`cordis.patch.yml` L74）补一句：技能标签 `[s01]` 可传整数 `1` 或字符串 `"s01"`，`names` 大小写不敏感、不在索引里的名字会以 `unknown-index` 拒绝并列出原名。
- **未知名字具名报错**：`resolveNeed` 的 `names` 分支由「无条件收下」改为按归一化小写反向查 `index`，查不到进 `unknownNames`（保留原字符串）；`matchModes` 的 `unknown` 分支返回 `unknownToolNames` / `unknownSkillNames`（原 `unknownToolIndices` / `unknownSkillIndices` 保留），`reason` 仍为 `unknown-index`；`formatMatchReceipt` 失败回执新增 `Unknown tools:` / `Unknown skills:` 行（索引与名字分开打印，名字带引号）并说明名字大小写不敏感、必须与索引完全一致、可传整数或 `sNN`、应重新无参 `blackpig_query` 后选一个列出的条目。合法名字（含大小写差异）仍正常匹配。
- **need 规范化比较（grant 绑定）**：新增导出 `canonicalNeed(need)`——固定键序 `tools`→`skills`、`indices`→`names`，indices 按整数排序去重（`1` 与 `"s01"` 等价），names 归一化小写、排序去重，空数组/空对象不产生键，忽略 `task`（`grant.task` 仍单独精确校验）；`createGrant`（原 `JSON.stringify(need || {})`）与 `verifyGrant`（原逐字符比较）共用。等价写法（键序不同、indices 顺序不同、整数 1 与 `"s01"`、空 `skills` 对象）通过；grant 存在但派活不带 `match` 仍拒 `match-need-changed`；`task` 变化仍先拒 `match-task-mismatch`。
- **同批同步**：`package.json` version **1.2.3**（`files[]` 仍 28 项、包内无新增文件）；`CHANGELOG.md` 本条；`verify.ps1` 字节表更新（29 项不变：`blackpig-roster.mjs` / `tool-first-match.mjs` / `cordis.patch.yml` / `package.json` / `CHANGELOG.md` 的实测值）并补人格与 roster 新断言。
- **验证**：1.2.3 离线端到端验证在 `_bp-vhome` 独立离线 HOME（三 HOME 变量隔离、livetest profile 换入候选）完成：`verify.ps1 -Profile livetest -StrictSizes` FAIL 0 / WARN 0 / exit 0；工具优先真宿主探针（`run-tool-first-20261218.cmd`）M3.1 仍 `match-need-changed`；`s01` 字符串、未知名字回执、等价 need 派活、`999999` 拒绝均有实测证据。**未 commit / 未 push / 未打 tag / 未 npm publish / 未装生产 / 未重启**。 〔2026-12-21 改·事实〕

## 2026-12-21（1.2.2 候选整合：显式 close:true / 子代理思考强度硬上限 / 面板计数与超时 / 台账安全淘汰）

**仅仓库 `_tmp\bp-panel-release-20261220\repo` 的 1.2.2 候选整合 + verify / README / 离线探针准备：未 commit、未 push、未打 tag、未 npm publish、未装 desktop、未重启；完整离线端到端验收由下一个 worker 执行。** 本轮只做静态检查（全部 22 个包内 js/mjs `node --check` exit 0、两 ps1 语法 0 errors、verify 静态 needle 逐文件核对）与纯模块级探针 `probe-wave2-inproc-20261221.mjs`（25/25 PASS，不是宿主 E2E）。

- **显式关闭只认 `close: true`（破坏性）**：`blackpig_subagent_preset` / `blackpig_send_to_subagent` 新增布尔 `close`；`close: true` + `task: "<slug>"` 是零派活 / 零发信 / 零中断 / 零调档的控制调用（`closedBy=explicit`，回执 `control: true`，render 印 `control call (no message sent)`），不需要 `preset`、`report_mode`、`reasoning_effort`、匹配 grant 或结构化 brief。正文（`prompt` / `message`）里的 `task: <slug> CLOSE` 是普通文本：不再被猜成关账，也不再被 `blackpig-task-occupancy.mjs` 抽成 durable task id（`hasCloseDirective` 删除、`taskSlugFromText` / `explicitTaskSlug` 去掉 CLOSE 后缀）。没带 `close: true` 的 `<slug> CLOSE` 参数拒 **`close-requires-flag`**（不再静默归一成 `t-a-close` 派活），`close: true` 缺 `task` 或归一后为空拒 **`close-task-required`**。`UNCLOSED:` 提示行、工具说明与 `verify.ps1` 断言同步改成 `close: true, task: "<slug>"`，并加旧正则 / 旧三参数签名的否定断言。
- **子代理思考强度硬上限**：新增纯叶子模块 `blackpig-effort-ceiling.mjs`（`judgeEffortCeiling`、`ceilingOf`、`ceilingOfOverride`、`effortTierIdsOf`；无 apply / 无事件 / 无读盘 / 不读环境变量）；`blackpig-subagent-model.mjs` 新增 `readCallerEffortCeiling(ctx,{agent,sessionId,signal})` 与 `rootSessionIdOf`（沿 `parentSession` 链找非 subagent 根读 `overrides.json`，只读；读不到 = `ceiling: null` 视为没选上限，行为不变）。同模型按宿主档位表**顺序**比下标，`requested <= ceiling` 放行；越顶拒 **`effort-ceiling-exceeded`**（列出上限以内可选 id）；不同模型 / 档位表缺任一端 id / 目录不可得拒 **`effort-ceiling-unverifiable`**（拒绝，不静默降档；消息给下一步：省略 `reasoning_effort` 保持现档或改用用户选定模型）；省略档位回 `no-request` 不判。三个入口都在任何副作用之前判：新派（`randomUUID` / `bindDispatchSelection` 前）、`reuseId` 复用（`selectModel` 前）、`blackpig_send_to_subagent` 续派 / 调档（`selectModel` / 中断 / 发送前）；拒绝零副作用并带同一个 `degraded` 码。`blackpig_query` 的 model 短提示在 `efforts=…; current=…` 后追加 `; ceiling=<effort> (the user's cap for child reasoning strength - do not pass an effort above it)`，没选上限不印；人格选人段与两个工具的 `reasoning_effort` 说明同批写明硬上限与两个拒绝码。
- **面板计数 / 超时 / 打开会话（`client.js`）**：`panelSummaryOf` 一份统计出未结 / 进行中任务 / 运行中 worker（按 childSessionId 去重）/ 超时标记 worker（同 ID 正在运行则不算超时）/ 已完成 / 已放弃；`panelSummaryText` 统一给 header chip 的 `aria-label` / `title`、Picker 行与 dialog；旧 `${runningTasks} 进行中任务 · ${runningWorkers} 运行中子代理 · ${done}/${total} 已完成` 口径删除。`timeout` 获得独立 `timeout` 颜色类与「超时仅为未回报标记，worker 可能仍在运行。」提示，status pill 在纯超时时不再落 `bad` 类；`data-*` 新增 `data-unresolved-count` / `data-answered-count` / `data-dropped-count` / `data-timeout-workers`。每个 worker 行新增「打开会话」按钮（`data-dsh-blackpig-worker-open`），点击只调用宿主 `uiWorkspace.openSession(<裸 childSessionId>)`，失败在面板内显示原因，不发消息 / 不中断 / 不调档；header chip 与 Picker 迁移态的 dialog 抽成 `panelDialogHead` / `panelDialogBody` / `panelTaskRowNode` / `panelWorkerNodes` 共用。原始请求仍不渲染。
- **超时扫描与重启恢复（`blackpig-task-list.mjs`）**：`DEFAULT_QUESTION_SWEEP_MS = 30000` / `QUESTION_SWEEP_ENV = 'DSH_BLACKPIG_QUESTION_SWEEP_MS'` 的权威出处移到 task-list（`blackpig-watchdog.mjs` 按原名 re-export，不再自建 timer）；`ensureQuestionTimeoutSweep(intervalMs,{warn,owner})` 进程内单槽幂等（更短间隔才重建）、`stopQuestionTimeoutSweep(owner)` 只回收自己的，`refreshPendingReminder` 收编看门狗的待齐提醒重算；`sweepQuestionTimeouts` 加重入闸与逐桶 / 逐条兜错；`questionWorkerLine` 的 timeout 文案改为 `${n} timeout (…) (the deadline passed; the worker is not stopped and may still be running)`；`answered` 闸门在判定前**同步** `sweepQuestionTimeouts`。重启后无内存桶时 `recoverTaskListFromLedger(sessionId,{now,warn})` 从派活台账恢复仍在截止内、未回报（无 `reportAt`）的 worker 为 `checking` + `running`（不带旧 `roundId`、不复活过期项、不覆盖已有桶），`applyNewItems` / `applyUpdates` 在无桶时先尝试恢复。
- **派活台账上限的安全淘汰（`blackpig-missions.mjs` / `blackpig-roster.mjs`）**：`MISSIONS_ITEMS_MAX` 仍 50、不自动过期不变；超出时**先淘汰已回报 / 已关闭的记录**（`reportAt` 已写；显式 CLOSE 的记录本来就被删掉、重派同 slug 就地替换），还超才按 `dispatchedAt` 最旧淘汰仍 open 的记录；`writeMissions` 返回 `{evicted, evictedSlugs, evictedReported, evictedOpen, written}`，warn 一行逐个点名被淘汰 slug；`recordDispatch` 把同一份清单交回调用方，roster 在派活 / 复用回执里追加 `LEDGER: evicted N task-ledger entries at the 50-entry cap: <slugs> (R reported, O still open/unreported; reported/closed entries are evicted first, open ones only when nothing reported was left and they are listed here - nothing was dropped silently). Re-dispatch or close: true anything still owed.`，**还 open 的记录绝不静默丢弃**。`checking-needs-worker` 仍 fail-closed；「清单登记过但台账已查不到」时另 warn 一行具名（`evicted at the 50-entry ledger cap, or CLOSEd`）。`parseCloseDirective(args)` 只看布尔入参与 `task`（旧 `CLOSE_IN_ARG_RE` / `CLOSE_IN_BRIEF_RE` 删除）。
- **上下文提醒（`blackpig-ctx-reminder.mjs`）**：工具面兜底探测加节流重试 `TOOL_SURFACE_RETRY_MS = 5000`（`false` 只是「还没确认」，按间隔重探；`true` 永久沿用；快照与事件路径共用同一份探测器），避免冷启动探到 `false` 后快照永远不出 `[CONTEXT-STATE]`。
- **同批同步**：`package.json` version **1.2.2**、`files[]` **28 项**（新增 `blackpig-effort-ceiling.mjs`）；`verify.ps1` 字节表 **29 项**（files[] 28 + `package.json`）全部按实测重写、新增 1.2.2 的 close / ceiling / 面板 / 超时与恢复 / 淘汰断言及旧口径反断言；`README.md` 描述 1.2.2 现状与迁移提示；`cordis.patch.yml` 人格加 `close: true` 与 `ceiling=` 口径；旧探针 `probe-schedule-host.mjs`（M 段 + 新 C 段 ceiling + M9 旧正文指令非控制）、`probe-ledger-fix.mjs`（T10）、`probe-tool-first-20261218.mjs`（M5.3）的正文 CLOSE 用例改显式 `close: true`；`ui-panel-layout-20261219.mjs` 与 `probe-grouping-ui-20261219.mjs` 的摘要 oracle 改为六项计数并加「打开会话」按钮断言；新增 `bp-probe\probe-wave2-inproc-20261221.mjs`（25 项：ceiling 纯判据 / `close:true` 入参 / 台账淘汰 / 重启恢复 / 超时扫描 owner，证据 `_bp-vhome\evidence\_wave2-inproc-20261221\wave2-inproc-result.json`）。
- **验证边界**：22 个包内 js/mjs `node --check` exit 0；`verify.ps1` / `check.ps1` PowerShell 7 与 5.1 Parser 0 errors（verify.ps1 保持 UTF-8 BOM + LF）；纯模块探针 25/25 PASS；**未运行** `verify.ps1 -StrictSizes`、真实宿主探针（`run-schedule-host.ps1` / UI 探针）与 `dsh-verify`，官方 baseline 未动；未提交 / 未发布 / 未装生产 / 未重启。 〔2026-12-21 改·事实〕

## 2026-12-20（1.2.1：调度升级 — report_mode / reasoning_effort / CLOSE 控制调用 / 跨入口互斥）

- **`report_mode`（破坏性必填）**：`blackpig_subagent_preset`（新派与 `reuseId`）与 `blackpig_send_to_subagent`（唤醒空闲/已结束 worker 或新任务）每次真实派活必须显式传 `brief` | `evidence` | `full` | `delta`；工具在正文末尾追加对应英文汇报指令（保留 `RESULT` / `EVIDENCE` / `FILES` 与必需证据/风险；brief 目标约 500 字符、evidence 约 2000 字符，非硬截断；full 不强制额外文件；delta 只要新增修正与风险）。省略或非法值拒绝（`report-mode-required` / `report-mode-invalid`），零副作用。
- **`reasoning_effort`（按实际模型动态校验）**：用宿主 `llm.resolveModelInfo` 读实际模型档位——多档必须显式真实 id（不自动、不静默降档，报错列可选 id）、单档可省、无档必须省；目录不可得与明确无档分开报（`effort-catalog-unavailable` 对 `reasoning-effort-not-supported`）。`blackpig_query` 的 match / 候选 / near 回执带 `efforts=...; current=...` 短提示。
- **新派 / 复用 / 续派**：新派经宿主官方 start `agentOptions` 设完整选择（首个 preStep 前生效），并保留 childId 一次性绑定防并发串档；根下拉选择优先，但覆盖不了每次派活的档位。复用/续派按目标自身状态（活 `agents.get()` 的 `model.current()`/`status`/`inbox`，冷 `sessionQuery.observeSession` 的 `modelSelection.next ?? lastUsed` 与 inbox 投影）判断；空闲无 pending 且同档免切换，否则 `await subagents.selectModel(..., {kind:'ancestor', agent: 调用方}, signal)` 确认后才发送；忙碌/排队拒绝调档（`busy-cannot-switch-effort`）；选档后发送失败明确回 `effort-applied-send-failed`（ok:false），不谎报成功。
- **跨入口互斥**：`blackpig_subagent_preset`(reuseId) 与 `blackpig_send_to_subagent` 共用按完整 childId 的进程内占位表（非阻塞；冲突回 `effort-lock-conflict`，不排队），所有退出 finally 释放；不改授权、任务闸与配额。
- **inbox 未知 fail-closed**：活 inbox 读不到/抛错/不完整、冷投影缺 modelSelection 或 inbox 一律 `model-state-unknown`（不再当空队列），不调档、不真实派活；可读时忙碌同任务补充语义不变。
- **CLOSE 控制调用**：`blackpig_send_to_subagent` 正文含行首 `task: <slug> CLOSE`（或 `task` 参数 `<slug> CLOSE`）时按控制调用早退：同一 `parseCloseDirective` / `closeMission` 关调用方台账、不中断、不发送、不调档、不要求两参数；输出 schema 增 `control`（render 显示 `control call (no message sent)`）。正常消息不误吞，原控制语法与台账不变。
- **pwsh 两短提示与人格**：`SHELL_DESC_PREFIX` / `SHELL_OPENING_HINT` 明确「省略 uses 本轮不限次数；新轮或 uses 用完重新声明」；`non-exempt` / `readOnly` / `paths` / `dirs` / `drop` 语义与判定未改。大脑人格并入 per-dispatch 档位、思考深度与汇报长度无绑定、信息不足先最小摸底并够拆即停、合并重叠上下文、STOP 条件、忙碌同任务补充与 CLOSE 例外；保留原 10 段与全部 23 条 needle。
- **验证**：模块 `node --check` 全过；聚焦单元/模拟边界 47/47、模块装载 9/9、队列/CLOSE 边界 26/26；隔离真宿主 + 假 provider 端到端回归 **100/100 PASS / exit 0**（同一 worker 档位 `low`→`high`→`low`、CLOSE 零消息、`brief` / `evidence` / `full` / `delta` 四种报告各送达一次、`effort-lock-conflict` 零副作用），未测真实模型效果。`verify.ps1 -Profile verify -StrictSizes` **exit 0 / FAIL 0 / WARN 0**（两处内存探针免临时文件：守卫状态与 `tools/pre-execute` 瀑布改走 `node --input-type=module -` 标准输入，不落盘不删文件）；官方 `dsh-verify` 278 项 **PASS / exit 0**，基线未改；未改生产。　〔2026-12-20 改·事实〕

## 2026-12-19（同版本 1.2.0；仅离线 livetest：dispatch-only 任务清单 + 紧凑会话面板 + 原始请求绑定）

**仅改 `_bp-vhome` livetest 工作副本；生产/发布/重启/外网未触碰；`dsh-verify` 官方 baseline 未改。** 离线验收证据：`_bp-vhome\evidence\_panel-acceptance-20261219-r6\`（真实离线宿主 + 假 provider `bp-probe` + 三 HOME 隔离 + 无头 Chrome，**11/11 PASS**；r5 保留为历史 7/7 及 r2–r4 历史失败）；回归：`_bp-vhome\evidence\_panel-20261219\r5\`（13/13 PASS）。

- **Dispatch-only 任务清单与结项字段**：`blackpig-task-list.mjs` 移除 `consultation` 例外与标记解析；`blackpig_progress_update` 的 `answered` 必须携带独立的 `basis` 与 `reason`（去空白非空、互不相同、≤300 字符），`note` 不再可绕过；保留 `answered-without-dispatch`、`checking-needs-worker`、`question-workers-pending`。
- **会话面板不再渲染原始请求（2026-12-19 晚用户要求）**：`client.js` 的两个面板渲染入口（标题栏 chip 与其 Picker 菜单迁移态）都不再渲染「原始请求」区或 `originalRequest` 正文，也不再渲染每条任务的「来源：<request>」行；只保留任务标题、状态、worker 状态与依据/理由。台账里的 `item.request`、`firstSeenTurn` 回退与 `/blackpig-session-panel/get` 的原始请求数据仍保留，供任务关联与后续逻辑使用；本变更仅移除面向用户的显示。`verify.ps1` 对 `client.js` 加入否定断言，防止该标签或请求正文重新出现在面板。
- **原始请求按任务绑定（本次修复）**：`blackpig_new_task_list` 创建新项时读取调用方事件日志中最近一条真实人类 `user/message`（`source.kind === 'user'`，排除 worker 返回、notice、`[IDLE-CHECK]`/`[WATCHDOG-STALLED]`/`[SETTLE-MISSED]` 等注入提醒），写入条目 `request`；后续无关追问不覆盖已绑定的 `request`。无参 `blackpig_query({})` 的 `liveCapture` 会现场派 `PROBE_PROMPT='reply OK'` 探针子代理，假 provider 必须按 prompt 区分探针与真实 worker；真实派活需 `fresh: true` 或不复用探针子代理。旧记录缺 `request` 时仅按 `firstSeenTurn` 对应回合的人类请求回退，回合未知/不匹配返回空，绝不拿问候语或最新消息乱贴。面板 RPC `/blackpig-session-panel/get` 按条目 `request` 聚合 `originalRequest`（去重保序），不再读全局最新消息。
- **紧凑会话面板（仅 root `blackpigmodel`；仅离线候选）**：`client.js` 的 `ModelGate`（`useSession(s => s.subagent != null)` 与 `agentPreset === 'blackpigmodel'` 门控）现在只渲染底部输入区的「子代理」`Picker`，而 `PanelGate` 用同一个门控单独把 `SessionPanelChip` 通过真实 `ctx.slots.register` 注册到 `conversation.session.header.utilities`（id `blackpig-session-panel:chip`，order 30，随宿主标题栏右上工具区流式排布，不绝对定位）。`conversation.input.right` 只保留 `ModelGate`（id `blackpig-subagent-model:selector`，order 0），避免任务 chip 与 Picker 在底部工具条争宽。中文标签（会话/会话面板/仅派活/已派活任务/依据/理由/状态）保留；原始请求标签与请求正文已按上文移除，popover 经 `createPortal` 挂 `document.body`；切换 `sessionId` 时关闭弹层、清旧数据并递增 `panelTicket` 丢弃迟到响应；非黑猪/子代理/standard 会话不挂载。
- **任务面板显示分组（2026-12-19 最新口径，取代全局 newest-first；仅离线候选 display-only）**：`panelDisplayGroup(item)` 只看归一化 `item.status`：仅 `answered` / `dropped` 为 `closed`，其余（`checking` 含 running / reported-only、`open`、`deferred`、`needs_user`、失败/超时/空报告/回报异常等）全部 `unresolved`。`orderedItems` 对 `items.map((it,index)=>({it,index,group}))` 的新副本排序：`unresolved` 在 `closed` 前，组内 `b.index - a.index`（创建越新越前），同索引稳定；不回写 `items`/存储、不改 ID/计数/原 `data-task-index`，新增 `data-display-group` 仅供诊断，各状态独立标签保持不变。旧 `.sort((a,b)=>b.index-a.index)` 全局最新在前已删除。新增独立实际 DOM 探针 `_bp-vhome\bp-probe\probe-grouping-ui-20261219.mjs`，证据 `_bp-vhome\evidence\_panel-grouping-20261219\ui\grouping-result.json`：交错老/新 open、running、deferred、reported、answered、dropped、needs_user、failed 共 10 项；6 个状态转换（完成移后、重开新完成项前移、重开最老已完成项带 running 前移、最新 open 完成后不埋住更老的 pending）及整页 reload，**9/9 PASS**，6 张实际 900×700 PNG；夹具为合成面板 RPC 载荷，实际离线宿主/候选客户端/无头 Chrome 渲染 DOM，不改后端存储。
- **会话面板布局修复与兼容检查（仅离线候选，保留分组口径）**：`client.js` 修复三个实际可见问题：① `conversation.input.right` 的旧面板内容会挤压底部控件，现拆成独立 header chip（见上）；② 窄/矮视口与长中文、无分隔长 ID、依据/理由下任务行改用 `overflow-wrap:anywhere` + normal 换行、单一滚动体 `overscroll-behavior:contain`、状态 pill 不再 `nowrap`，popover `max-height:min(480px,100dvh - 76px)`，紧凑宽度按窗口/宿主宽度切换；③ 2026-12-19 实测底部 Picker 模型列表菜单在 403×231 CSS（604×347 的 150% 等效视口）下，fit-content 宽度被 nowrap 的 82 字长模型名撑到 808.5px，而菜单边框只到 391px；现菜单/分组/选项都以视口为硬边界（`width:100%;min-width:0;max-width:100%`），长模型名只在触发文本/选项文本内 CSS 省略，完整值保留在 `aria-label`/`title`。独立探针 `slotcompat-20261219/ui-slot-compat-20261219.mjs` 的测试专用客户端扩展通过真实 `ctx.slots.register` 在两槽注册静态与运行时 `before/equal/after` 兄弟控件（不是 DOM 插入），对最终候选（sha256 `452cc92faaf942f5af87c51c25b2f37d6062e7cce2ce70e95beaee8333561777`，63,729 B）结果 **44/44 PASS**。D8（403×231 CSS/DPR1.5、原样保留 3 个静态 + 6 个运行时测试兄弟与全部 hit-test，未改断言）修复：旧紧凑 chip 圆点+▤自然占 42px，最右 `header-dyn-after` 为 399.08..423.08px、中心越界不可命中；现候选 `client.js` 的 `.chip.compact{gap:0;padding:0 6px;flex:none;justify-content:center}` 只显示状态圆点，自然占宽 **21px**，不再渲染 `compactGlyph`，完整摘要仍在 `aria-label`/`title`，点击打开原 dialog。实测窄栏 header：原9个测试兄弟+候选全部 `hit=true`、零重叠，`header-dyn-after` 为378.08..402.08，候选为280.72..301.72；底部兄弟与Picker全部可命中。对照基线（`d8-compare.mjs --absent` 以请求拦截装入未改生产r6客户端 hash `eb7908a8…`，真实 header chip 缺失）：仅原生+9测试兄弟时最右原生「更多操作」381.08..409.08（超出403视口6.078px但中心395在界内、所有按钮可命中），无重叠；生产原生单独（`--native-only --absent`）maxRight355/0溢出，候选21px共存原生单独（`--native-only`）maxRight355/0溢出、全部可命中、面板可开。人工9兄弟满载 + 候选21px时原生「更多操作」410.08..438.08中心越界：这是宿主固定控件+人工过密夹具的容量边界，候选正占位无法在不隐藏/不覆盖邻居的前提下消除；真实流式工具条不叠加这些测试夹具时无此问题，安全降级是保留圆点21px、不隐藏任何邻居/不改宿主CSS，并在过密环境依赖宿主overflow而非裁剪邻居。其余通过项含：四视口（1440×900、420×520、483×278@1.25、403×231@1.5）header/Picker 槽内顺序、零重叠、可命中、单一滚动体真实滚轮到底、三 worker 行、Picker 打开/搜索/选本地备用选项/恢复原始长模型全走真实 UI（最后一次 P4 独立压力探针 `slotcompat-20261219/p4-stress.mjs` 对最终候选做 8 轮 alt→restore，每轮真实 pointerdown/mousedown/mouseup/pointerup/click 均由 `isTrusted:true` 记录并带 Date.now/performance.now：alt首击 8/8 成功、restore首击 8/8 成功、零恢复重试，settle 43–1373ms，事件/host覆盖详情在 `ui/p4-stress/p4-stress-result.json`；早先单次失败未能复现，未改 Picker 逻辑。最终包内 `verify.ps1 -Profile livetest -StrictSizes`（三HOME离线、最终哈希）**exit 0 / FAIL 0 / WARN 0**，`client.js 63729 [OK]`。分组探针在最终候选上复跑 **9/9 PASS**；更新后的旧 `ui-panel-layout-20261219.mjs`（加入未决先于已关闭的独立 oracle）**33/33 PASS**；真实未 mock 的 header-slot 验收（新目录 `_panel-acceptance-20261219-r6-header-r2-20261219`）**11/11 PASS**：U1 明确断言 chip 挂载在 `[data-slot="conversation.session.header.utilities"]` 且底部 `input.right` 无 panel；旧 r6 目录保留未覆盖。
- **2026-12-19 最终 D8 响应式迁移（取代上文21px圆点仍不足以保证原生「更多操作」可命中的结论；仅离线候选，生产未改）**：`client.js` 最终 **82,902 B / SHA-256 `1cb19f0c98a1aa69a22742bee5baf089720908d377646c43b301a81b23aae342`**。403×231 CSS/DPR1.5满载时，无候选基线的原生「更多操作」中心可命中；任何正占位候选圆点都会使其中心越界。最终方案 `panelPlacement`：普通header渲染用真实中心元素命中检测所有非本控件按钮；不达标记下尾随peers并**只注销自己的header.utilities注册**（不让null占flex gap）。原触发器的「会话面板」动作移到既有底部 Picker 菜单（`useMovedPanel`，实时摘要 `data-panel-summary`，`data-dsh-blackpig-panel-action="picker"`），真实点击关闭菜单并打开同一个既存dialog渲染（`data-dsh-blackpig-panel-dialog="picker"`，分组/计数/标签/原始请求相同）；按Picker trigger上方预算限高并重锚，Esc关闭并把焦点留在Picker trigger，不产生双弹层。迁移时250ms管理器按21px+宿主8px gap=29px预测重新插入是否使所有peer中心在视口内；可容则`forceCompact`真实重注册header，PanelGate `useLayoutEffect`用真实几何复核，仍紧则回迁并退避1.5s；无振荡。`SessionPanelChip`紧凑态同步初始化+layout effect避免首帧展开误判。只动自己的注册/尺寸，不隐藏/移动/改样式原生或测试邻居，不改全局CSS；正常宽屏仍原生右上展开chip，native-only403×231仍header圆点21px、maxRight355/零溢出/全命中/面板可开。另将底部Picker `.text` 的 `maxWidth` 改为 `clamp(48px,16vw,100px)`（宽屏仍100px），解决403满载时最后一个底部测试兄弟中心越界；长名保留完整aria/title/menu。独立实际DOM探针 `_bp-vhome\bp-probe\slotcompat-20261219\relocation-acceptance.mjs` 对最终hash **15/15 PASS**（真实离线宿主/候选/Chrome+三HOME；面板为合成fixture；真实点击原生「更多操作」开菜单/Esc关闭不选menu item；6 header fixture兄弟+4原生全部命中，底部6兄弟+Picker全部命中；真实点击Picker→会话面板动作→5行分组dialog打开且仅1个；403打开中缩410×240仍单dialog重锚；回1440自动header；再回403自动迁出；同403移除运行时兄弟自动回header compact；fresh reload恢复expanded）。`verify.ps1 -Profile livetest -StrictSizes`最终 **exit0/FAIL0/WARN0, client.js 82902 [OK]**。归属补丁按 `attribution-readme.patch.md` 8处全文应用到本README。未发布/未改生产/未重启。

- **`blackpig-subagent-model.mjs`**：`panelState` 逐项读取 `item.request` 或按 `firstSeenTurn` 回退 `legacyRequestForTurn`；新增 `PANEL_CHANNEL` `/blackpig-session-panel` 的 `get` 路由并沿用 `isBlackpigRoot` fail-closed。
- **边界**：仅离线 `bp-probe` 假 provider 与无头 Chrome 验证，未接真实模型/付费/生产/重启/发布；`dsh-verify`（workspace 级）受既有 `dsh-sculta-mode` 277→278 基线漂移影响仍 exit 1（与本包无关，未覆盖 baseline）。　〔2026-12-19 改·事实〕

## 2026-12-18（同版本 1.2.0：只读 shell 命令免票 + 受控工人 scope 提示）

- 新增 `blackpig-read-command.mjs`：只对整条确证只读的 `pwsh`/`cmd` 命令逐命令豁免手动 `blackpig_scope` 票（PowerShell 只读 cmdlet / CMD 内部只读内建，仅已验 `win32`）；不增工具级豁免，写锁、审批与既有声明不变。
- 受控且工具面含 `blackpig_scope` 的黑猪工人：pwsh 描述前缀提示先声明；runtime-context 开场提示一次；`scope-required` 报错缩短但保留错误码、命令占位、只读/写入例与「不要原样重试」；`readOnly` 违规提示在冻结结果上通过 accept decision 回传；下游 pre-execute 抛错时以 `return await next()` 释放声明票/claim/active/pending。
- 保守边界：只按名称解析的外部 CMD 程序、查看器白名单、目录打开/启动例外（`Invoke-Item`/`explorer`/`start`、嵌套 `cmd`）不豁免，全部 `shadow` 回原登记；未验平台仍只观察，不扩大权限。

## 2026-12-18（同版本 1.2.0；离线 livetest：RC4 `tools.setRoot` 退出黑猪/切回黑猪兼容修复）

**仅改 `_bp-vhome` livetest 工作副本的 `guard-v10.mjs`、`README.md`、`CHANGELOG.md`、`verify.ps1`；生产/发布/重启/外网未触碰；上一工人的 `section-mute.mjs` / `cordis.patch.yml` 技能隐藏修复保持不变。** 证据：`_tmp\bp-root-fix-20261218\evidence-before\`（修改前 guard，port 59061）与 `_tmp\bp-root-fix-20261218\evidence-after\`（修改后，port 59062）；探针 `_tmp\bp-root-fix-20261218\probe-root-fix.mjs`、`overlay-root-fix.yml`、`run-root-fix.cmd`；技能回归 `_tmp\bp-root-fix-20261218\evidence-skills-after\`。

- **根因（DSH 0.3.0-rc.4）**：guard 在 `agent/created` 对 agent scope `tools.setRoot(createFilteredRoot())`；切 preset 时宿主 `binding.parent.rebind(newGeneration.key)` 保留同一 agent scope，guard `agent-preset/selected → resync → sync` 的 `owner !== presetId` 分支调用 `releaseRoot()` → `setRoot()` disposer。RC4 disposer 只置 `record.registry = undefined` 并保留 WeakMap 最近记录，`selectBaseRoot()` 不再回落到新 preset generation 根/宿主根而抛 `ToolRegistryUnavailableError`；官方 `dsh-tools/README.md` 明说 unloaded root 仍被选中为 unavailable，直到装替代 root。修改前探针在 `blackpigmodel→standard/chat/minimal` 均复现 `turn/end error`（无出站请求、`getAll` 同错），空白往返返回后 `record.registry` 也为 undefined。
- **`guard-v10.mjs` 修法**：新增 `toolRootsOf(agent)` 能力探测宿主 `tools.roots` WeakMap（key=agent；RC4 `ctx.reflect.get('tools', false).roots` 实测可取）；`installCoordinatorRoot()` 成功 `setRoot` 后记 `state.rc4Roots = true`；`releaseRoot()` 先从 `roots` 删除仅本 agent 的 guard 记录再调用 disposer（观察者可见目标根；探测/删除失败则保留过滤 root 并 warn，绝不把会话留成无 root；旧宿主无 `roots` 时走原路径）；`resync()` 在 `sync(agent)` 后补调 `installCoordinatorRoot(agent)`，切回黑猪重新装过滤 root。
- **离线真宿主实测（假 provider `bp-probe`，三 HOME 隔离，port 59061→59062）**：修改后 `blackpigmodel→standard` 完成且工具面 34 项=standard 基线；`→chat` 完成且仅 `web_fetch,web_search` 2 项；`→minimal` 完成且 3 项 `cua_run_code,pwsh,read_image`；未切走黑猪 14 项且 agent 自层探针工具 `probe_agent_layer_tool` 仍被过滤 root 隐藏；空白 `blackpigmodel→standard→blackpigmodel` 返回后 `roots.get(agent).registry` live、`getAll=14`、探针工具不可见、发消息 `completed` 14 项；未参与切换的 standard(34)/cordis(34)/blackpigmodel(14) 均 `completed` 且工具面逐名等于基线。
- **技能隐藏回归**：重跑 `skills-shadow` 探针（`evidence-skills-after\shadow-result.json`）：`blackpigmodel` `skills/list` 0 项、工具面 14 项；`blackpig-worker` 4 项、`standard` 6 项、`cordis` 6 项；动态技能后 worker 5 项、协调者仍 0 项——上一修复保持有效。
- **`verify.ps1`**：字节表 `guard-v10.mjs 228136 → 231725`；新增静态断言 `const toolRootsOf = (agent) =>`、`state.rc4Roots === true`、`roots.delete(agent)`、`installCoordinatorRoot(agent)`；保持 UTF-8 BOM、PS 7.7.1 与 5.1 Parser 均 0 errors。`node --check guard-v10.mjs` 和 `node --check probe-root-fix.mjs` 均 exit 0。
- **边界**：宿主在首条消息启动后 `agent-preset/locked`，切回黑猪仅以空白会话往返验证；PTC 目标未真宿主实测；依赖 RC4 未文档化 `tools.roots`，升级需复验；未发布/未装回/未重启生产。　〔2026-12-18 改·事实〕

## 2026-12-18（同版本 1.2.0；离线 livetest：blackpigmodel 协调者 `skills/list` 隐藏全部技能）

**仅改 `_bp-vhome` livetest 工作副本；生产/发布/重启/外网未触碰。** 生产只读基线证据 `_tmp\bp-rc4-compat-20261218\skills-root-d7e0b315.txt` / `skills-worker-c61b90c1.txt` 显示修改前 blackpigmodel 与 blackpig-worker 的 `skills/list` 各 5 项（含 `computer-use`）、`sessions-scan` 显示协调者工具面 14 项无 CUA、`system-prompt-check` 显示无 CUA 提示段；本轮离线实测证据 `_bp-vhome\evidence\_skills-shadow-20261218\shadow-result.json`（假 provider `bp-probe` 真离线宿主，port 58941，DSH_HOME/USERPROFILE/HOME 三变量隔离；`shadow-probe.log`、`verify-strict.log`）。

- **`cordis.patch.yml`（仅 blackpigmodel preset）**：`skill-filesystem` 置 `disabled: true`（与已 disabled 的 `tool-skill` 一致）；协调者不加载任何 skill。仅动 blackpigmodel 段，worker / standard / cordis 等 preset 的 skill-filesystem 仍启用。
- **`section-mute.mjs`**：新增 `registerSkillShadows(ctx, warn)`，只在 coordinator 模式（`!workerMode`）`ctx.inject(['skills'])` 后读取全局层 `skills.list({})`，为每个全局技能注册同名 preset 层影子（`source:'runtime'`、`provider:'blackpig-shadow'`、`modelInvocable:false`、`userInvocable:false`、`content:''`；给非空占位 `description` 以满足 `skills.register()` 校验）；监听 `skills/change` 补齐后续新增的全局技能。`ctx.inject` / `register` 两处异常分别 try/catch 只 `warn('blackpig-section-mute: ...')`；worker 模式不调用，不改 worker 的技能目录。
- **离线实测（port 58941）**：blackpigmodel `skills/list` **0 项**、工具面 14 项无 `skill`、发送给模型的近端请求中无 `available_skills` / 无 computer-use 目录（仅 workspace AGENTS 文本含 `blackpig-search` 一词）；blackpig-worker `skills/list` **4 项**（`blackpig-search`、`computer-use`、`diagnose-windows-sandbox-acl`、`office`，保持原样）、工具面 13 项无 `skill`（该离线 profile 原本已 disabled `tool-skill`）；standard 与 cordis 各 **6 项**（含 `computer-use`）、工具面 34 项含 `skill`、提示词含 `<available_skills>` 目录。动态补技能：probe 启动后向全局层注册 `zz-shadow-probe`，blackpigmodel 仍 **0 项**、blackpig-worker 变 **5 项**（含新技能），`skills/change` 监听生效且仅协调者遮蔽。详细原文见 `shadow-result.json`。
- **`README.md` / `CHANGELOG.md` / `verify.ps1`**：README 文件说明与新增「skills/list 隐藏全部技能」节；verify 字节表 `section-mute 13654 → 18365`、新增 `ctx.inject(['skills'])` / `blackpig-shadow` / `modelInvocable: false` / `userInvocable: false` 及 `skill-filesystem disabled` 静态断言；保持 UTF-8 BOM（EF BB BF）、PS 7.7.1 与 5.1 Parser 均 0 errors。离线 `verify.ps1 -Profile livetest -StrictSizes`（三 HOME 离线）**exit 0 / FAIL 0 / WARN 0**，25 文件齐全、section-mute 18365 字节 [OK]；`node --check section-mute.mjs` exit 0。

## 2026-12-17（同版本 1.2.0；离线 livetest 末次验收补遗：报告已回后的下一步、read-error 真宿主对照、等待对象）

**仅改 `_bp-vhome` livetest 工作副本；生产/发布/重启/外网均未触碰。** 证据与逐项计数见 `_tmp\bp-handoff-audit-20261217\acceptance.md`（假 provider 真离线宿主；新版 REPORT-WAITING 真宿主结果在 `_bp-vhome\evidence\_acceptance-20261217\`；旧 `_integration-20261217` 49 项为旧文案历史结果，不覆盖）。

- **`blackpig-task-list.mjs`**：① `[REPORT-WAITING]` 文案从「只教 mark answered / drop」改成给出报告回来后的完整下一步：续派实现或验收（用 `blackpig_send_to_subagent` 续跟回来的 worker，或派新 worker）、带 note 标 answered、`needs_user`、带具名依赖 `deferred`、drop；仍明确不要用 partial report 作答。`checking`/`open` 两种抬头、`[PENDING]` 独立性、busy 不抑制、未全部 reported 不出行均保留；共同后缀提取为 `REPORT_WAITING_NEXT`（向外可见的旧子串 `all N worker(s) reported but this item is still checking` 保留）。② `waitingObjectsOf` 的审批表读取若抛错，从「静默忽略」改成 `approval-unknown`（和 jobs/goals/inbox 的读失败一样不误唤；审批表缺失仍然不算等待）。③ 不再教「todo_write 条目记 worker id」。
- **`compat.mjs`**：找不到 agent 目标的错误文案不再说「re-read your todo_write entry」，改为派活回执 / `blackpig_query` 查此前派过的 worker，并写明 todo_write 只用于多阶段或跨回合执行计划；待办归属与人格一致。
- **`README.md` / `CHANGELOG.md` / `verify.ps1`**：同步新 REPORT-WAITING 整串、审批表读失败处理和待办归属；verify 的整串断言改为新文案（旧 `; mark it answered` 两串删除），字节表按实测更新。verify 保持 UTF-8 BOM。
## 2026-12-17（同版本 1.2.0；离线 livetest：回合收尾集成验收 — REPORT-WAITING / IDLE-CHECK / 默认 delta 回执 / R3 可操作补救 / 无 roundId 不串账）

**仅改 `_bp-vhome` livetest 工作副本；生产、发布、重启、外网均未触碰；模型选择与 ledger 的上一轮文件保持。** 证据：`_bp-vhome\evidence\_integration-20261217\integration-result.json`（真实离线宿主 + 真实工具/turn，假 provider，49 项）；报告：`_tmp\bp-handoff-audit-20261217\integration.md`。

- **`blackpig-task-list.mjs`**：① 新增 `deferred` 明确暂缓状态（必须带 `note`，否则 `deferred-needs-note`），`open` 可释放；② `[REPORT-WAITING]` 保持独立于 `[PENDING]`、不受 busy 抑制；③ `[IDLE-CHECK]` 改为在真实 `agent/status=idle` 后判定（turn/end 时仍 running，旧检查永不成立）；按未决状态签名（`idleWakeSignature`）去重，同一状态只发一次，不自激；真实等待对象（runner worker / jobs / 审批 / 收件箱 / active 或 paused goal）与 `needs_user`/`deferred` 不唤，依赖解除或状态变化后才再允许一次；④ 默认回执只含本次变化 + 未完成 + 异常，`detail:true` 才给完整清单与 kept；实测 10 条 answered 历史：默认 184 B / 1 行 vs 完整 1240 B / 11 行，new_task_list 383 B vs 1507 B。
- **`blackpig-file-guard.mjs`**：`scope-ambiguous` 拒绝文案给出可操作下一步；新增 `blackpig_scope({ drop: "<scopeId>" })` 撤销声明票（只动 `scopePending`）；`uses:1` 的票照常被真实调用消费；多票里有 readOnly+可写时写调用取可写票并真占锁（旧逻辑会取到排在前面的 readOnly 票直接放行写）。真实 worker 管线：先拒绝（无 claim/无文件）→ drop A → 同一次 pwsh 真占 B 并写出 → B 票耗尽；同树另一 worker 占 C 时拒绝并点名持有者，释放后新 worker 可写。
- **`blackpig-watchdog.mjs` + `blackpig-task-list.mjs`**：R1 读取失败单列 `read-error`（既不是 failed 也不是 empty-report），可被迟到真报告升级；REPORT-WAITING/IDLE-CHECK 断言加入 `verify.ps1`，字节表与真实现值对齐。
- **`blackpig-missions.mjs`**：`markReported`/`markCtxAtStart` 在**没有 roundId** 且同 child 有多个候选条目时**拒绝写**（返回 false），不再把旧轮迟到报告写亮到同 child 的多个任务；带 roundId 时只写该轮。
- 包内 `README.md` 增「回合收尾 / 多票 / 任务回执（2026-12-17 集成验收，仅离线 livetest）」；`CHANGELOG.md` 即本条；`verify.ps1` 字节表更新（task-list 96809、file-guard 206274、missions 42618、watchdog 144485）并保留 BOM。
## 2026-12-17（同版本 1.2.0；离线 livetest：模型选择通用值契约 + 失败保留 + 原生 popover 竞态）

**只改 `_bp-vhome` livetest 工作副本；生产/发布/重启/外网未碰。** 证据：`_tmp\bp-handoff-audit-20261217\model-selection-fix.md`（`_bp-vhome\evidence\_subagent-model-fix-20261217\model-fix-round1-result.json` 26/26 PASS；同目录 `model-fix-round2-result.json` 冷重启 5/5 PASS；`ui\ui-model-fix-result.json` 无头 Chrome 23/23 PASS）。根因：`blackpig-subagent-model.mjs` 原 `isId` 是 sessionId/parentSession 的路径安全校验，却误用于 provider/model；宿主 `dsh-agent selectionSchema` 与 `dsh-subagent modelSelection` control 契约均为 `z.string().min(1)`，catalog 逐字按 provider 分组 + `entry.id===model`，本机 commnadcode 有 `deepseek/deepseek-v4.1-flash`、`tencent/hy4-flash`、`deepseek/deepseek-v4.1-flash-fast`，另有 `org/team/plus-model`、简单 `simple-model`、同名不同渠道。修复：新增 `isValueId(value)`（非空字符串，不 trim/不归一/无厂商特判）校验 RPC 与读盘 provider/model；`isId` 只继续校验 sessionId/parentSession（`\\`、`/`、控制字符、`.`/`..`、首尾空白、256 上限）；`reasoningEffort` 要求非空字符串或省略；原样存、回读、`agent.model.select({provider,model,...effort})`（只有 depth1 新直属子代理，brain 不变，已有 worker 不被改）；保存失败明确错误。`client.js`：精确匹配改 `JSON.stringify([provider,model])`（不是斜杠拼接），同名不同 provider 不串；推理档位仅来自所选模型 `reasoning.efforts/defaultEffort`（4 档/2 档/无档不硬编码）；换模型只发 provider+model 清旧 effort；RPC 保存失败恢复上一确认 override 并显示 `save-failed` 原文，不把失败值当已保存；开菜单前 `closeForeignPopovers()` 关闭外部 workspace popover，避免吞点击后 trigger 一直 disabled（实测发现）。原生 `dsh-client-ui-model-selection` **不导出 ModelSelect**，只导出 `ModelDirectory/ModelDirectoryResolver/apply/inject` 且自带 slot 写会话自身 `modelSelection`（不能传独立保存回调），故保留本插件根会话覆盖的独立持久化目标，复用其共享目录 store / 同一 catalog RPC / 事件 / reasoning 元数据契约。当前字节/哈希：host 24821 B / `a157e951…`；client 42523 B / `ab658df4…`；verify.ps1 107552 B（BOM 保留、Parser 0 errors、`-StrictSizes` FAIL0/WARN0 exit0）；未改大脑、ledger 文件、模型选择以外的业务代码。**未验**：真实模型供应商/网络付费；1440×900 外尺寸；原生组件未来是否新增公开独立回调。〔2026-12-17 改·事实〕

## 2026-12-17（同版本 1.2.0；离线 livetest：跨轮登记 roundId + checking 幂等 + 未记载 REPORT-WAITING 收录）

**只动 `_bp-vhome` livetest 工作副本；生产/发布/重启未碰，模型选择文件未改。** 证据：`_tmp\bp-handoff-audit-20261217\ledger-fix.md`（验收 `_bp-vhome\evidence\_ledger-fix-20261217\ledger-fix-result.json`，16/16 PASS，假 provider 真离线宿主，port 58865）。改动：`blackpig-missions.mjs` 记录/读取 `roundId`（宿主 `subagent/start.runId`），`markReported`/`markCtxAtStart` 只改匹配 roundId 的条目、无 roundId 时更新所有同 child 条目（不再只写首条）；`recordDispatch`、`reactivateMissionRounds` 维护轮次；`blackpig-roster.mjs` 用 (child,runId) 记 ctxAtStart 首调用、派活/reuse 传 roundId；`blackpig-task-list.mjs` 学 `subagent/start` 的 runId，worker 存 roundId，`settleQuestionWorker` 接受 runId、拒绝旧轮；`blackpig-watchdog.mjs` 把 `subagent/end.runId` 传到 report/settle；`subtalk.mjs` accepted send 后同步 missions roundId；`applyUpdates` 手动重复 checking 幂等（不重置 startedAt/deadlineAt、不复活已结算 worker）。并发核对发现**未记载修改**：task-list 由 implementation.md 的 81710 B 变为 83206 B（13:23:59），多出 `REPORT_WAITING_MARKER/[REPORT-WAITING]`、`checkingReportedLine`、`openReportedLine`；本轮保留并顺带纳入 roundId（终态 86585 B）。当前字节/哈希：missions 41891 / eef494eb…；task-list 86585 / b5a2ec2e…；roster 227207 / 4feae044…；watchdog 144241 / 459bcc3e…；subtalk 67217 / 8ae12b23…；verify.ps1（BOM 保留）105987 B、FAIL 0/WARN 0/exit 0。**未验**：真实模型 provider（本验收只用假 provider）、真实用户长跑旧轮迟到（用假 provider 阻断/释放构造）、冷重启后 roundId 的持久（map 是内存，重启从新 start 事件重建）。〔2026-12-17 改·事实〕

## 2026-12-17（同版本 1.2.0；离线 livetest 副本：六项调度修补 + R1/R2/R3 隐患修补）

**仅改 `_bp-vhome` livetest 工作副本，未碰生产/发布/重启。** 六项：① checking+全 reported 无人接手新增 `checkingReportedLine`，不受 busy 抑制、逐题一行；② turn 正常结束且无 worker/needs_user/open 依赖时，每会话每回合一次 `[IDLE-CHECK]` followup（有上限、可去重、失败不重试，真暂缓/等用户不自激）；③ reuse/send 成功回执按真实 child 写 missions 台账，checking 前必核 ledger，假 ID/跨会话拒；④ 人格与派活回执去掉「每工人一条 todo_write」，改为清单管用户交付、TODO 只管跨轮依赖/分批；⑤ 派活回执默认只给变化/待办/异常，诊断 hints/unclosed 走 `detail:true`；⑥ 新建/复用成功回执后自动置 checking，已结算不复活、失败不改。R1：watchdog 读报告失败限次重试(3)，持续失败判 `failed`（可升级）并打 READ FAILURE 明确提示，与真 `empty-report` 分开，绝不伪造子任务失败/空报告。R3：多张可写票且工具无可推导路径（shell/pwsh）时拒 `scope-ambiguous` 并给收窄提示，不再静默 FIFO 锁老票目标/饿死新票。字节表更新：roster 224625→226600、task-list 78224→81710、file-guard 199917→202115、watchdog 143071→144086。`verify.ps1 -Profile livetest -StrictSizes` FAIL 0 / WARN 0 / exit 0，人格 10 段与全部 needle 断言通过。完整证据见 `_tmp\bp-handoff-audit-20261217\implementation.md`。〔2026-12-17 改·事实〕

## 2026-12-17（同版本 1.2.0；工作副本：子代理下拉菜单可见 + 模型/推理等级两级选择）

**只改工作副本，未安装、未发版、未重启、未动生产与 `_bp-vhome`。** 菜单不可见根因：菜单渲染在插件根 div 内、`position:fixed`，但 DSH `.composerSeat` 的 `will-change: transform` 成为 fixed 包含块，按视口坐标算出的 left/top 把菜单推到屏幕下方。修法：client.js 顶部 `require('react-dom')` 取 `createPortal`，`open && createPortal(menuDiv, document.body)`（menu ref、样式、placement 视口坐标不变）；外部 pointerdown 同时检查 `anchor.current?.contains(event.target)` 与 `menu.current?.contains(event.target)`（照内置 ModelSelect 注释「The portaled card is outside the trigger subtree; check both.」）；Escape 在子页先退回根页，根页关闭；选项点击后仍立即关闭。菜单结构照内置 ModelSelect 改为两级：根页「模型」「推理等级」两个 cell（当前模型无 reasoning 元数据时无推理等级 cell）；模型页按 provider 分组（`orderModelProviders`：deepseek-account 最前、deepseek-official 次之、其余 catalog 原顺序；`deepseek-account` 组名「DeepSeek 账号」），可选模型 >4 时显示搜索框（NFKC 小写、空格分词、名称/ID 前缀/子串/有序子序列或描述子串匹配，按档位排序），每行模型名 + `aria-checked` 选中勾；推理等级页取当前模型 `reasoning.efforts` 的 `id`/`name`，`defaultEffort` 缺失时加「Default」行（省略 reasoningEffort），deepseek-account/official 隐藏 `off` 除非是 default。无 override 默认高亮 = 大脑根会话 `modelSelection.next`（含 reasoningEffort；无记录回退 catalog default）；选模型只存 provider+model（effort 走模型默认），选推理等级保留当前模型并保存 reasoningEffort；重选当前生效值只关闭不写；无「跟随/恢复默认」选项。触发按钮保持紧凑（图标+「子代理」+模型名 maxWidth 100+箭头），**不加 effort 小字**（避免加宽挤掉内置模型选择器），effort 在菜单根页与 title/aria-label 里。Host `blackpig-subagent-model.mjs`：override 可为 `{provider, model, reasoningEffort?}`；`isSelection` 只接受 provider/model + 可选字符串 reasoningEffort（数字/null/对象/数组/额外键都 `invalid-request`）；`get` 原样返回、`overrides.json` 序列化含它、`set` 校验含它；`onCreated` 仅 depth1 注入 `agent.model.select({provider, model, ...(typeof reasoningEffort === 'string' ? {reasoningEffort} : {})})`，无 effort 时不带该键。`verify.ps1` 期望字节：client.js 23582 → **40839**、blackpig-subagent-model.mjs 23043 → **24256**（BOM `EF BB BF` 保留、PS 7.7.1 与 5.1 Parser 均 0 errors）；`node --check` 两文件 exit 0；全文件 `useSession()` 无参 0 处。隔离假 ctx 自检 `_tmp/selfcheck-subagent-model.mjs` **31/31 PASS**（RPC set/get 带 reasoningEffort、overrides.json 序列化、depth1 注入收到 reasoningEffort、无 effort 时注入对象不含该键、effort-only set 保留 provider/model、8 种非法 selection 均 invalid-request 且不改文件、额外 payload 键/null selection 拒、非黑猪根 not-allowed、clear、重新激活从盘重载 reasoningEffort、depth2 不注入）。**写作时端到端/真实宿主与 UI 像素未验证**（本轮未重启/未装）；**随后离线真实浏览器 UI e2e 37/37 PASS**（16 张截图，`_bp-vhome\evidence\_subagent-model-20261217\ui-offline-20261217\`），真实宿主 `run-subagent-model` round1 44/44、round2 26/26 PASS，asset HTTP 200（rev `4e83dc5688a1`）含 `createPortal` 2 处、`reasoningEffort` 10 处。 〔2026-12-17 改·事实〕

## 2026-12-17（同版本 1.2.0；线上 UI 修复：恢复收起态模型名，同时保持紧凑不挤）

**版本号仍 1.2.0（原地覆盖，不升版号）。** 上一版把按钮里的模型名 span 删掉后，线上收起态只剩图标 +「子代理」+ 下箭头，用户看不到当前模型。修法：在图标、标签之后、下箭头之前恢复 `${SLUG}-text` span（显示 `${currentText}`，inline `maxWidth:100`）与 `.text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`；保留 `.tag` 的 `flex:0 0 auto;white-space:nowrap;font-weight:400`、透明底仅 `:hover` / `:focus-visible` 着色、无 `max-width:220px`；`title` / `aria-label` 仍带完整当前模型文本，菜单、RPC、gate 判定、无「跟随」选项与 `useSession(s => s.subagent != null)` 均不变，无 `useSession()` 无参调用。目标是按钮总宽约 180–190px 且内置模型选择器仍显示模型名（若进入 data-model-compact 图标态则继续收小 maxWidth）。`verify.ps1` 的 client.js 期望字节 23397 → 23582（BOM `EF BB BF` 保留、PS 5.1 Parser 0 errors）；`node --check client.js` exit 0。离线真实宿主复验（`_bp-vhome` livetest）：`verify.ps1 -Profile livetest -StrictSizes` FAIL 0 / WARN 0 / exit 0；`run-subagent-model.cmd` round1 44/44、round2 26/26 PASS；asset HTTP 200，rev 由 `4f61bf0e4557` 变为 `9c19bdbfa534`，捕获的 asset 中 `.text` 的 nowrap/ellipsis CSS 与 `maxWidth: 100` 文本 span 均命中、`useSession(s => s.subagent != null)`=1 / 无参=0、`plain` 与 `max-width:220px` 均 0。〔2026-12-17 改·事实〕

## 2026-12-17（同版本 1.2.0；线上 UI 修复：下拉紧凑形态、标签不换行、去掉常驻 hover 底色）

**版本号仍 1.2.0（原地覆盖，不升版号）。** 线上截图确认三个排版问题：① 「子代理」标签被挤成「子代/理」两行并溢出按钮；② 按钮静止时已有深灰 hover 底色（旧样式对 `:not(.plain)` 常驻 `interactive-bg-hover`，组件从未加 plain 类）；③ 新按钮 `max-width:220px` 加模型名文本，把内置模型选择器挤成只剩图标。修法：删掉 `-trigger:not(-plain)` 的常驻背景规则（保留 `:hover` 与 `:focus-visible`）；`.tag` 改为 `flex:0 0 auto;white-space:nowrap;font-weight:400;color:var(--dsw-alias-label-secondary)`；`.trigger` 去掉 `max-width:220px`；收起态按钮只保留图标 +「子代理」+ 下箭头，移除 `${SLUG}-text` 模型名 span 及其 CSS（模型名仍完整保留在 `title` 与 `aria-label`，菜单仍有列表和当前选中标记）；打开菜单、选择、RPC、gate 判定、无「跟随」选项与 `useSession(s => s.subagent != null)` selector 修复不变；全文件无 `useSession()` 无参调用。`verify.ps1` 的 client.js 期望字节 23698 → 23397（BOM `EF BB BF` 保留、PS 5.1 Parser 0 errors）；`node --check client.js` exit 0。离线真实宿主复验（`_bp-vhome` livetest，三 HOME 变量隔离）：`verify.ps1 -Profile livetest -StrictSizes` FAIL 0 / WARN 0 / exit 0；`run-subagent-model.cmd` round1 44/44、round2 26/26 PASS；asset HTTP 200，rev 由 `4500a6253e7d` 变为 `4f61bf0e4557`，捕获的 asset 中 `useSession(s => s.subagent != null)`=1、无参 `useSession()`=0、紧凑 `.tag` CSS 命中、plain 常驻背景与 `max-width:220px` 均 0 命中、按钮内模型名 span 0 命中且 title/aria-label 仍含当前模型。〔2026-12-17 改·事实〕

## 2026-12-17（同版本 1.2.0；线上 UI 下拉不显示修复：useSession 必须传 selector）

**版本号仍 1.2.0（原地覆盖，不升版号）。** 线上真实 UI 中 `client.js` 的下拉从不显示。根因：`ModelGate` 把 DSH 0.3.0-rc.2 的 `props.useSession()` 当无参 hook 调用；该 API 是 `useSelector(sel, eq)`，无参时 selector 为 `undefined`，渲染时抛 `TypeError: selector is not a function`，被 `SlotErrorBoundary` 吞掉 ⇒ 任何会话都看不到组件（内置模型选择器不受影响）。修法：`const isSubagent = props.useSession(s => s.subagent != null);`，删除原 `snap` 中间变量；`useProjection('agentPreset')`、`useProjection('modelSelection')`、其它 hooks/条件/样式未动；全文件再无 `useSession()` 无参调用。`verify.ps1` 的 client.js 期望字节 23720 → 23698（BOM `EF BB BF` 保留、PS 5.1 Parser 0 errors）；`node --check client.js` exit 0。离线真实宿主复验（`_bp-vhome` 的 livetest，三 HOME 变量隔离）：`verify.ps1 -Profile livetest -StrictSizes` FAIL 0 / WARN 0 / exit 0；`run-subagent-model.cmd` round1 44/44、round2 26/26 PASS；客户端 asset HTTP 200，rev 由 `ec14f65d342f` 变为 `4500a6253e7d`，捕获的 asset 里 `useSession(s => s.subagent != null)` 命中 1 次、`useSession()` 无参命中 0（pre-fix 旧 asset 为 0 / 1）。〔2026-12-17 改·事实〕

## 2026-12-17（同版本 1.2.0；真实宿主离线 e2e 后的装载修复）

在 `_bp-vhome` 的 `--profile livetest` 真实宿主（假 provider `bp-probe`，不发真实付费请求）跑首轮 e2e 时发现并修复两处只在真实装载路径出现的问题：① `blackpig-subagent-model` 用 `ctx.inject(['connection'], …)` 注册 RPC 时，`connection` 先于 Web server 就绪，注册抛出 `connection: RPC channels require a WebServer`，通道永久缺失；改为等待 `connection` + `webServer`（宿主 timeline 插件同款）。② `dsh.client` 已声明但 boot graph 没有 `dsh-blackpig-mode` 行：`dsh-client-modules` 只按「Loader 行名恰为包名根」发现 client；补 `package.json` 的 `main` 与 `"exports"."` 指向 `blackpig-subagent-model.mjs`，把该行 `name` 从 `dsh-blackpig-mode/blackpig-subagent-model.mjs` 改为 `dsh-blackpig-mode`（`id` 不变，仍是同一个 Host 模块）。`verify.ps1` 的严格字节表最终值为 `blackpig-subagent-model.mjs` 23043 B、`package.json` 1403 B（`client.js` 23720 B 未变）；BOM 保留、`Parser::ParseFile` 0 errors、`-StrictSizes` 6/6 exit 0。修复后同一离线真宿主：round1 44/44 PASS、round2（重启后的新宿主进程）26/26 PASS——覆盖 set/get/clear 与真实 `overrides.json`、depth1 子代理首请求模型为 X、清掉覆盖后首请求继承大脑模型、非黑猪根与子代理 sessionId 三种 endpoint 均 `not-allowed`、内置 `subagents/selectModelByUser` 手改 Y 后下一轮仍用 Y、重启后 overrides 仍在且旧子代理冷启动仍为 Y 不被改回。证据在 `_bp-vhome\evidence\_subagent-model-20261217\`；生产 profile 未动、未安装、未重启 DSH、未发版。〔2026-12-17 改·事实〕

## 2026-12-17（版本号仍 1.2.0；原地覆盖发布用）：并入子代理模型下拉

**版本号仍 1.2.0（不升版号）：本次只改工作副本，未安装到生产 profile、未重启 DSH、未发版；生产 `node_modules` 未动。** 把独立子代理模型插件的按根会话模型覆盖并入本包：新增 Host 模块 `blackpig-subagent-model.mjs` 与浏览器 `client.js`（`dsh.client` web），并在 `cordis.patch.yml` 的 profile 层 `insert` 末尾挂载；`package.json` 增 `"./client": "./client.js"` 导出与 `files[]` 两项（22 → 24 项）。〔2026-12-17 改·事实〕

- **新语义**：黑猪根会话（当前 `agentPreset === 'blackpigmodel'` 且非子代理）的输入框右下角多一个独立下拉，模型列表与内置选择器同源：优先 `ctx.get('modelDirectories')?.directoryFor(sessionId)` 的共享 `store`（`state.groups`），取不到时回退到同一个 `ctx.remote.models.catalog()` 返回的 groups，并订阅内置选择器相同的五个刷新事件与 `connection/reset`；显示顺序沿用 `orderModelProviders`（`deepseek-account` 最前、`deepseek-official` 其次），空模型组不显示。不合并 `conversation.input.model.options` / `.pane`（它们是菜单控件，不增加模型行），也不按插件名过滤/特判；任何经 `ctx.llm.registerAdapter` 注册 provider 的模型自动出现在 catalog groups。〔2026-12-17 改·事实〕
- **默认值/选项**：下拉没有「继承/默认」选项。RPC `get` 没有 override 时，选中值显示大脑当前模型（`useProjection('modelSelection')` 的 `next`，无记录时用 catalog default）；有 override 时显示保存的 provider/model；两者不在当前 catalog 时仍显示原值。用户手选某模型 → RPC `set` 成功后就地更新为 override，不改大脑模型；没有恢复默认按钮（RPC `clear` 仍保留给后续使用者）。〔2026-12-17 改·事实〕
- **Host 注入语义**：根会话的覆盖只注入新起的 **深度 = 1** 的黑猪根直接子代理（沿 `parentSession` 只走 `origin === 'subagent'` 的链到根，最多 64 跳、防环、租约在 `finally` 释放）；深度 ≥ 2 的孙代理及更深层不注入根 override，原生继承直接父代理当前模型——depth1 得到 B 后其子继承 B，depth1 在子代理界面手选 D 后其子继承 D，无覆盖时 depth1 原生继承大脑模型、更深层依次继承。`source === 'resume'` 不注入，非 `startup` 只 warn 跳过；`origin !== 'subagent'` 且深度 0 的普通 fork 不当作子代理；已在持久 `seen` 的 startup 重注册不注入。所有深度新起（黑猪根下、startup、未见过）的子代理先原子持久化 `seen`（FIFO 写队列、临时文件+fsync+rename）；无覆盖也记 `seen`（避免以后设了覆盖再重启时误改旧子代理），写 `seen` 失败不注入，有覆盖时只对 depth1 同步调用一次 `agent.model.select({provider, model})`，注入抛错保留 `seen` 不再重试。不监听子代理内置选择器写的事件，不回写、不禁用；子代理界面不显示本下拉。〔2026-12-17 改·事实〕
- **RPC/持久化**：新增 Host 模块注册 `'/blackpig-subagent-model'` 通道，`get` / `set` / `clear` 每个 endpoint 先校验 sessionId 是根会话（`origin !== 'subagent'`、`delegationDepth` 不为正）且当前 preset 为 `blackpigmodel`（活路径 `agentPresets.presetForSession(session)`；冷路径 `sessionQuery.observeSession(sessionId, { projectionMode: 'all' })` 的 `projections.values.agentPreset`，projection 不可用时才降级 `lease.header.agentPreset`；读不到 fail closed 返回 `not-allowed`）。覆盖按根会话保存在 `ctx.get('dshHomePath')('data', 'dsh-blackpig-mode', 'subagent-models')` 下的 `overrides.json`（格式 `dsh-blackpig-mode/subagent-model-overrides`，version 1），损坏文件拒读不静默覆盖；修复旧代码对 Session 的 `session.header` 误读（应为 `header`）。〔2026-12-17 改·事实〕
- **配置/清单**：`package.json` 增 `"./client": "./client.js"` 与 `dsh.client`（`platform: "web"`、`immediately: true`、`inject: ["@deepseek-ai/dsh-client-ui-conversation"]`）；`cordis.patch.yml` 第二个顶层 `insert` 末尾（`blackpig-crash-reconcile` 之后）增 `blackpig-subagent-model`，缩进 4/6；`verify.ps1` 的 `$expected` 最终值 `blackpig-subagent-model.mjs` 23043 B、`client.js` 23720 B，`package.json` 1403 B（`files[]` 24 项，e2e 修复后加 `main`/根导出）；BOM 保留、`Parser::ParseFile` 0 errors。〔2026-12-17 改·事实〕
- **验证（e2e 前只做工作副本静态/隔离单元自检）**：`node --check blackpig-subagent-model.mjs` 与 `node --check client.js` 均 exit 0；`package.json` 合法 JSON、首三字节非 BOM；`cordis.patch.yml` YAML 解析通过且新增 profile 层挂载；`verify.ps1` PowerShellParser 0 errors、BOM `EF BB BF`；`$expected` 中新增两文件与 package.json 的字节数与实测一致。隔离自检 `_tmp/selfcheck.mjs` 用假 ctx（dshHomePath / connection.rpc.handle / agentPresets.presetForSession / sessionQuery.observeSession / agent/created 回调）跑 14 个用例全 PASS（含 RPC 拒绝非黑猪/子代理/深委派/未知会话；set/get/clear；有覆盖注入、无覆盖零注入仍记 seen；重启后旧 seen 不注入；resume/重复 startup/普通 fork 不注入；孙代理沿父链找根仍记 seen 但 depth≥2 不注入（原生继承）；depth1 手选 D 后 depth2 继承 D 且根 override 不覆盖；子代理手选后插件只调一次 select 且无模型监听；注入抛错保留 seen；seen 写失败不注入）。真实宿主 e2e 结果见上面的 2026-12-17 续条。〔2026-12-17 改·事实〕

## 2026-12-16（版本号仍 1.2.0；原地覆盖发布）：send_to_subagent 续跑重登记 question worker

**版本号仍 1.2.0（原地覆盖，不升版号）：本修复由离线验证副本同步进生产并原地覆盖发布 v1.2.0；DSH 未重启，重启由下一阶段单独执行。** 修复一个已证实的状态机缺口：`blackpig_send_to_subagent` 冷恢复一个已结算 worker 后，后一轮真实报告无法把 worker 从 `empty-report` 等状态回写成 `reported`。

- **症状**：用 `blackpig_send_to_subagent` 续跑一个已被结算为 `empty-report`（同类的 `reported` / `failed` / `timeout` 也一样）的 question worker 后，`[PENDING]` 仍永久显示 `1 empty-report`；后续 `subagent/end` 的真实报告结算得 `already-settled`，问题只能手动 answered/dropped。
- **根因**：`subtalk.mjs` 的 send 成功路径只 `recordSent`，不把该 child 在问题清单里的 worker 重新置为 `running`；`settleQuestionWorker()` 的 `canSettle` 只允许 running 首次结算、timeout→非 timeout、failed→reported，终态 `empty-report` 无法由迟到片段升级（这是「空报告不能被后来的片段改写」的同轮终态设计）。
- **修法**：`blackpig-task-list.mjs` 新增 `reactivateQuestionWorkersForChild(sessionId, childSessionId, { now?, deadlineMs? })`：遍历该会话清单全部 item，跳过 `answered` / `dropped`，对 `workers[].childSessionId` 匹配的条目重置为 `running`，刷新 `startedAt` / `deadlineAt`、清 `settledAt` / `settledReason`，并立即 `setPendingReminder(pendingReminderText(...))`；无匹配 / 无清单是 no-op。
- **接线**：`subtalk.mjs` 只在 `messageId` 已确认接纳（`sent.ok !== false` 且 messageId 非空，`recordSent` 之后）调用该 helper；被拒的调用绝不重开。重登记失败只 warn，不把已经 accepted 的发送说成失败；`sessionIdOfAgent` 导出供 subtalk 复用。
- **语义**：同一轮结算内 `empty-report` 终态与「reported 不被迟到片段覆盖」不变；显式 accepted 的 send 是同一 child 的**新一轮开工**，重新登记为 running，后续正常 `running→reported / failed / empty-report` 结算。running worker 的 send 只刷新计时、不新增 worker；多个问题共享同一 child 时全部未结问题都重开；旧 `worker` 字段也经 `ensureWorkersOf` 迁移后匹配。
- **验证（离线，三变量隔离）**：`bp-probe\probe-send-rearm-inproc.mjs` 32/32 PASS；真实 host `run-send-rearm.cmd 58781` 18/18 PASS（真实 subagent 派发→空文本结算 empty-report→真实 `blackpig_send_to_subagent` accepted→running→真实第二轮文本报告→reported，快照 PENDING 撤下、answered 通过；被拒的 brief 不重开；未续跑对照仍 empty-report 终态）。`verify.ps1 -StrictSizes` FAIL 0 / exit 0（更新 `blackpig-task-list.mjs` / `subtalk.mjs` / 文档字节表后）。

## 2026-12-16（版本 1.2.0）：待齐/回执/失败闸/声明票等 9 个已证实缺陷

**版本 1.2.0（2026-12-16）：本版本由离线验证副本（inproc 41/41、fileguard 13/13、host 5/5、verify.ps1 -StrictSizes FAIL 0 / exit 0）同步进生产并发版；版本号由 1.1.0 升至 1.2.0；DSH 未重启，重启由下一阶段单独执行。**

- **B-01 失败必改派闸**：`guard-v10.mjs` 的 `failureMentionedIn()` 只认 `entry.snippet` 里的错误原文（整段或至少 16 个连续字符，大小写/空白归一）；只写 tool 名或 error code 不再放行；entry 没有原文 snippet 时 fail closed。同步 `verify.ps1` 字节表。
- **B-02 消息回执**：`blackpig-msg-ack.mjs` 的 `mark()` 允许 `timeout` 后被真实 `agent/inbox/claimed` / `discarded` 确认（刷新终态、撤下 overdue 告警）；已发超时唤醒的 `wakeSentAt` 不重置、不重复唤醒；PENDING 期行为不变。
- **B-04 待齐提醒去重**：`blackpig-ctx-reminder.mjs` 的 5 分钟同文比较改用规范化正文——忽略 running 行里 `id8 时长` 的易变耗时（展示文本仍保留真实耗时）；`blackpig-task-list.mjs` 的 `progress_update(checking)` 在状态不变时 `changed=false`、无新快照，新 worker / 状态变化 / 结算立即推送。
- **B-05 工人足迹**：`blackpig-worklog.mjs` 的 `isSubagentSession()` 加 `header.isSeeded === true → false`（与 guard-v10 / subtalk 同口径）；fork 根不再写 worklog，真子会话仍写。
- **B-06 UNC 声明根**：`blackpig-file-guard.mjs` 识别 UNC 共享根（`\\server\share` → `//server/share` 两段）与盘符根同等判 `scope-too-wide`；`\\server\share\sub` 合法。
- **B-07 多张声明票**：同 session `scopePending` 从单槽改为票数组，同回合可并存多张声明票（各自按 uses / TTL / 回合结束失效，FIFO 取用；后声明不再覆盖旧票的剩余 uses）；`tools/post-execute` 仍只释放本次 claim，回执文案与 `[SCOPE <id8>]` 锚点不变。
- **B-08 会话桶上限**：`blackpig-task-list.mjs` 的 `sessions` Map 加 256 上限，超限先淘汰无 running worker 的最旧桶、再淘汰最旧桶；当前会话始终不丢。
- **B-09 section-mute 失败取向**：`section-mute.mjs` 的 `system-prompt/assemble` 处理段异常时只 warn 并原样返回下游 decision；`next()` 自己抛错时记日志后原样 rethrow（没有 decision 可返还）。
- **第 9 项 迟到报告升级**：`settleQuestionWorker()` 允许 `failed → reported`（用户裁定：非 completed 的 turn/end 可能只是暂时失败，closing report 是最终事实）；`timeout` 的迟到报告/失败/空报告升级保持；`empty-report` 保持终态不升级，`reported` 不再被覆盖；`questionWorkerLine` 随状态重算后提醒撤下。
- **文档/断言**：README 的待齐提醒、失败闸、scope、worklog 段已按上述口径更新；`verify.ps1` 的 `$expected` 表同步全部改动的 7 个源码模块字节数（`guard-v10 228136`、`blackpig-msg-ack 34303`、`blackpig-task-list 75096`、`blackpig-ctx-reminder 26590`、`blackpig-worklog 31292`、`blackpig-file-guard 199917`、`section-mute 13654`），STRICT 跑过 FAIL 0 / WARN 0。

## 2026-12-15（版本号仍 1.1.0）：删 guard-v10.mjs 投递层死代码

**版本号仍是 1.1.0**，不新建 tag；同版本按日期追加。本次只改 `guard-v10.mjs`（228,364 → 221,620 B）与包内 `verify.ps1`（同步字节表），其它文件一行未动。

- **删除**：`guard-v10.mjs` 里 `system-prompt/assemble` 的投递层裁剪监听（原 `:3876-3992`，含 `decision.tools ?? assembly?.tools` 取数、`filter`、下限保护与日志/warn）。宿主 0.3.0 起该瀑布入参 `PromptPresentation` 只有 `{sections, contexts, variables}`、不携带 `tools`，且宿主在瀑布之后用自己算出的局部 `tools` 覆盖返回值 ⇒ 该监听每次都在「工具数组不存在就原样返回」处退出，裁剪一次都不会执行，属确认失效的死代码。
- **保留**：工具面裁剪仍由 `restrict()`（视图层，工具面变化时重装 deny）与 `guard()`（执行层，逐次拒绝）两层负责，行为未变；视图层 deny、执行层 guard、`isCoordinatorTool` 判据一字未动。
- **注释**：原成段「不许删 / 三道防线」注释改为一句话说明该层已删除，避免后人误以为投递层仍在生效。
- **verify.ps1**：字节表 `guard-v10.mjs` 期望值改为 2026-12-15 实测 221,620；无断言锚定被删字符串，未放宽任何断言。

**同日第二轮：修 `toolSurfaceHas()` 的 rc.2 兼容缺陷（工具面读不到 ⇒ 声明闸静默失效）。** 版本号仍 1.1.0，不新建 tag；本次只改 `blackpig-file-guard.mjs`（164,093 → 170,087 B）与包内 `verify.ps1`（104,666 → 104,691 B，仅同步字节表），`package.json` / `cordis.patch.yml` 一行未动。

- **症状**：宿主 0.3.0-rc.2 **已删除** `ctx.tools.schemas()`（迁移说明原文：`schemas()` / `definitions()` 没有替代方法，`ctx.tools.getAll()` 列出的是根注册表的条目），而 `toolSurfaceHas()` 只认 `tools.schemas` ⇒ 在 rc.2 上恒返回 `undefined`。`scopeToolReachable()` 旧代码又把 `undefined` 当「加闸」⇒ 声明闸在黑猪树里**静默 fail-closed**，与它自己注释写的「读不到 ⇒ 放行」正好相反。
- **修法 ①（让判据在 rc.2 上真能判）**：`tools.schemas()` 还在时仍走旧路（向后兼容，行为不变）；否则按 `tools.visible(scope)`（已按 restriction 过滤的可见面，Map）→ `tools.getAll(scope)`（原生根下每条可见工具定义）→ `tools.names(scope)`（`known` + `restrictable`）逐路 `try`，第一个能给出**非空**名字集合的一路说了算；全都读不到、或面是空的（组装未完成）⇒ 返回 `undefined`，不瞎猜。
- **修法 ②（修兜底极性，与注释对齐）**：`has === undefined` 改为 **跳过闸门**（`return false`）并 `warn` 一次（每个 agent 一条、不静默）：`could not read this session's tool surface (...) so the declaration gate is SKIPPED for it.`。`has === false` 仍是跳过 + warn（原文案一字未动），`has === true` 仍是加闸；`catch` 分支同样改为跳过。取向：两个方向代价不对称 —— 少一道闸只损失并发保护，加错一道闸会把一个**可能根本没有这把工具**的 agent 的每一次写都拒掉。
- **③ 那处不受影响**：`computeTreeVerdict()` 仍用 `toolSurfaceHas(root, BLACKPIG_MARK_TOOL) === true`；三态下 `false` 与 `undefined` 都不会落到 `'yes'`（已在调用点加注，避免后人把三态改成 `if (has)`）。
- **验证（离线 HOME，三变量全指 `_bp-vhome`：`DSH_HOME` / `USERPROFILE` / `HOME`，开跑前回读打印）**：探针驱动离线副本里真实模块的 `apply({shellOnly:true})` 与 `tools/pre-execute` 闸门，六场景 `{A 面里有工具 ⇒ 拒 scope-required、B 被 restrict 掉 ⇒ 放行 + warn、C 无可读 API ⇒ 放行 + warn、D 空面 ⇒ 放行 + warn、E 黑猪判据读不到 ⇒ 保持 unknown 不加闸、F 旧宿主 schemas ⇒ 仍生效}`，判据 `"ok": true`。**不是完整 GUI 会话端到端**：探针直接调闸门处理器（假 cordis ctx + 真实模块 + `@deepseek-ai/dsh-fs` 的 FsError shim），宿主 AgentLoop 那一段未参与。
- **verify.ps1**：字节表 `blackpig-file-guard.mjs` 改成 2026-12-15 实测 170,087；默认与 `-StrictSizes` 各跑一次，均 `FAIL 0 / WARN 0`、exit 0；无断言锚定被改字符串，未放宽任何断言。
- **生产未动**：本轮只在离线副本（`_bp-vhome\.dsh\profiles\livetest\node_modules\dsh-blackpig-mode`）改；生产 `profiles\desktop\node_modules\dsh-blackpig-mode\blackpig-file-guard.mjs` 仍是 164,093 B / sha256 `DB6F98CB…E35D`。同步进生产与重启由用户决定。

## 2026-12-14（版本号仍 1.1.0）：shell 锁在长命令运行期间心跳续期，TTL 逃生口不再抢走活命令的锁

**版本号仍是 1.1.0**，不新建 tag；同版本按日期追加。本次只改 `blackpig-file-guard.mjs`（111,990 → 119,275 B）与包内 `verify.ps1`（96,720 → 98,557 B，字节表同步为新值并加 4 条防回退断言），`package.json` / `cordis.patch.yml` / `blackpig-roster.mjs` 一行未动。

- **症状**：worker A 跑一条 130 秒的 `npm install`，第 120 秒 TTL 到期，同一会话树里的 B 抢走 shell 锁；A 命令跑完想跑第二条，反被 B 拒（`FS_SHELL_CLAIMED_BY_PEER`，`childSessionId=peer-B`）。锁在**持有者命令运行期间**没有任何东西续期，TTL 把「命令在飞」误判成「持有者卡死」。
- **根因**：`at` 只在 acquire 时写一次，另一次刷新发生在「持有者再跑下一条命令」时；一条命令运行期间 `at` 不前进，`age > ttl` 就触发逃生口释放。对照文件 claim 表（`decide()` 里 `if (now - claim.at >= ttlMs) claim.at = now` 的续期循环），shell 表没有对应机制。
- **修法（两处，缺一不可）**：
  1. **心跳续期**（新增 `startShellHeartbeat` / `stopShellHeartbeat` / `shellHeartbeatAlive` / `shellHeartbeatIntervalMs`，常量 `SHELL_CLAIM_HEARTBEAT_MIN_MS = 30000`）：`tools/pre-execute` 放行 shell 命令后给本树 claim 起心跳（间隔 `max(30s, TTL/3)`），每跳把 `at` 刷成 now；只在「本树 claim 仍在且 owner 仍是自己」+「自己的回合仍是 running」两条同时成立时续期，否则自停。命令结束由 `tools/post-execute`（瀑布，`return next()`）停跳；插件卸载时一并清定时器。定时器 `unref()`，不钉住进程。
  2. **TTL 逃生口收紧**：判据从裸 `age > ttl` 改成 `age > ttl && !heartbeating`（`heartbeating = 回合 running && 心跳还在跳`）。心跳还在跳 = 命令确实在飞 ⇒ 不释放，只把 `at` 前移；心跳停了而回合还挂在 running ⇒ 这才是卡死，照旧释放并打 `shell claim TTL escape` warn。**逃生口没有取消**：卡死的持有者仍会被 TTL 踢掉。
- **为什么两处都要**：单靠心跳，若定时器因宿主事件缺失没起来，长命令仍会被误伤；单靠判据，无法区分「命令在飞」与「卡在 running」。心跳把「命令在飞」变成可见证据，判据才有东西可判。
- **文案零改动**：`FS_SHELL_CLAIMED_BY_PEER`、`shell claim TTL escape: released root=...`、`this shell lock covers this session tree only` 逐字未动（verify.ps1 的三条锚点因此不受影响）。
- **验证（进程内复现 + 静态证据，**不是端到端**）**：探针直接驱动真实模块的 `apply()` + 假 cordis ctx，TTL 取生产默认 120000（不缩短），真实时钟跑 120 s / 130 s 时间线。**修复前**：第 120 秒 `B-at-TTL ALLOWED`（`shell claim TTL escape ... after 120s`）、第 130 秒 `A-second REFUSED code=FS_SHELL_CLAIMED_BY_PEER`（holder 是 peer-B）——bug 复现。**修复后**：第 120 秒 `B-at-TTL REFUSED`（holder 仍是 owner-A）、第 130 秒 `A-second ALLOWED`；再验「持有者卡死」仍可被踢：命令结束后 `at` 停跳，再过一整个 TTL 后 `B-after-TTL ALLOWED` 并打逃生口 warn。三态判据 `{bStoleLockAtTtl:false, aSecondRefused:false, stuckOwnerReleasedAfterTtl:true}`。
- **边界（必须知道）**：离线宿主里**子会话无法再进一轮**（`agent.followup` 抛 `session "..." cannot append outside a SessionStore`，`ctx.tools.execute` 走子会话则得到 `session "..." is not live in this store`），所以「真实宿主真的会为一条 130 秒 `pwsh` 调用发 `tools/pre-execute`」这一环**未做端到端验证**，本次是进程内复现 + 静态断言。
- **verify.ps1 反向验证**：注入三种回退写法（裸 `age > ttl` 判据、删掉 `tools/post-execute` 监听、把 `startShellHeartbeat` 改名）后**逐一 FAIL**（exit 1）；未注入时 FAIL 0 / WARN 0、exit 0（离线 livetest 与生产 desktop 各跑一次）。
- **踩过的坑**：离线副本用 robocopy 从生产同步时，`verify.ps1` 的 UTF-8 BOM 会丢（`23 52 65` 起头），5.1 解析立刻报 186 个错误；同步/编辑 `.ps1` 后必须回写 `EF BB BF` 并用 `Parser::ParseFile` 复核 0 errors。

**同日第二轮（发包前最终状态）：声明式写锁 `blackpig_scope` 取代会话树级 shell 锁。** 版本号仍 1.1.0，不新建 tag；上面那轮的 shell 锁心跳随「会话树级 shell 锁」整体停用，写并发闸门改由按目录的声明式写锁承担。

- **新增 `blackpig_scope` 工具**：写类调用前必须先声明 `dirs`（1–8 个绝对目录）或 `readOnly: true`；不在豁免表里的工具没有声明票一律拒 `scope-required`。豁免表 39 项只读工具（`read` / `grep` / `glob` / `web_fetch` / `todo_write` 等）。
- **目录锁按路径段判冲突**：`same` / `ancestor` / `descendant` 冲突，`sibling` 放行 —— 不是裸 `startsWith`，`/a/b` 不会误锁 `/a/bc`。声明等于或宽于 cwd 的**严格祖先** ⇒ `scope-too-wide`；**cwd 本身合法**。
- **释放与心跳按命令**：命令结束即释放（`tools/post-execute`），心跳按**命令**发而非按回合。
- **`readOnly` 只报警不惩罚**：声明 `readOnly: true` 却实际写了文件 ⇒ `post-execute` 追加 `[READONLY-VIOLATED]` 报警并计数。
- **可见范围**：`blackpig_scope` 只在**黑猪会话树**内可见，非黑猪会话树完全不受影响。
- **移除会话树级 shell 锁**：旧的「一棵树一把 shell 锁」短路停用，由 `blackpig_scope` 的目录锁替代 —— 并发 worker 在**不同目录**可并行，不再互等。
- **修注册时序**：`tools` 服务未就绪导致注册失败 → 改用 `ctx.inject(['tools'], …)` 等就绪再装；注册失败时打印具体原因并明确「无锁」，**不回退树锁**。
- **任务清单（`blackpig-task-list.mjs`）**：修 `[PENDING]` 在「所有 worker 都在跑」时返回空 → 只要有 running 就出提醒；`[PENDING]` 提示加头尾硬话（未回不许下结论 / 自己判断证据够不够）；新增 `[STALE-OPEN]`（`open` 条目超过 3 轮没有 worker 就提醒）与 `answered-without-dispatch`（从未派过 worker 的条目不许直接标 answered）；派活回执、`question-workers-pending`、`answered-needs-basis` 文案改命令式。
- **人格（`cordis.patch.yml`）**：新增「先查后答」（任何断言 / 推断 / 评价前必须说得出出处，说不出就是还没查）、「结论唯一」（一个回答只给一个结论，发现错了重写整段，不许追加「更正」让两版并存）、「输出预算」（每步一行进度，不写小作文）；指不出来源时只说「不知道」，去掉「这是推断」这个免罪选项。
- **工具描述**：`blackpig_query` 的 `near:"*"` 从劝退式（「只在完全不知道去哪找时用」）改为邀请式（「想知道谁还在跑就用它」）；派活回执里指错的工具名改正（无参 `blackpig_query` 只返回模式名册，不是 worker 树）；`blackpig_subagent_preset` 的 description 砍掉复述参数描述的部分：3,282 B → 约 942 B。

**同日第三轮：旧会话树级 shell 锁整段删除（净 −153 行）。** 版本号仍 1.1.0，不新建 tag；只改 `blackpig-file-guard.mjs`（改后 3,566 行 / 164,093 B，2026-12-14 实测），`package.json` / `cordis.patch.yml` 一行未动。

- **删除**：`registerShellClaim` / `acquireShell` / `shellRefusalMessage` 三个函数、`bag.shell` 这张表、`SHELL_TOOLS` 工具名单、错误码 `FS_SHELL_CLAIMED_BY_PEER`，以及 shell 心跳四件套（`startShellHeartbeat` / `stopShellHeartbeat` / `shellHeartbeatAlive` / `shellHeartbeatIntervalMs`）与固定键 `SHELL_CLAIM_KEY = 'shell'` 的取用路径，整段移除，净 **−153 行**。上一轮记的是「旧的会话树锁短路停用」；本轮才把实现整段删除，代码里不再有这条死路径。
- **保留（不是遗留，被新目录锁复用）**：`shellRootOf` 仍算会话树根——目录锁用它分组、也用它判「是不是黑猪树」；`agentTurnStateOf` 仍判四终态（`idle` / `finished` / `ended` / `disposed`）供 claim 回收；`parentSessionOf` 仍被 `shellRootOf` 调用。`DEFAULT_SHELL_CLAIM_TTL_MS`（120000）/ `SHELL_CLAIM_TTL_ENV` / `resolveShellClaimTtlMs` 也都还在，`SCOPE_DECL_TTL_MS` **直接取** `DEFAULT_SHELL_CLAIM_TTL_MS` 的值——环境变量 `DSH_BLACKPIG_SHELL_CLAIM_TTL_MS` 从此控制**声明票 TTL**，与 shell 锁无关。
- **影响**：同一棵树内的串行互斥不再由 shell 锁提供，改由 `blackpig_scope` 按声明目录判冲突（`same` / `ancestor` / `descendant` 冲突，`sibling` 放行）。同树不同目录的 worker 现在可并行；`this shell lock covers this session tree only` 这句文案随锁消失，`FS_SHELL_CLAIMED_BY_PEER` 已不再可能抛出。
- **坑保留**：① claim 的超时逃生口不能退化成裸 `age > ttl`——2026-12-14 进程内复现过「130 秒的命令在第 120 秒被同树 B 抢走锁、第 130 秒 A 被拒」，目录锁的 `reapableScopeClaim` 沿用 `age > ttl && !heartbeating`；② 「一把大锁」的方案都会重犯 2026-12-13 那次事故——一个卡在 running 的 worker 锁死所有会话 200+ 秒。
- **`verify.ps1` 未动**：`SHELL_CLAIM_KEY` 的否定式断言保留作防回退（源码里已无该键的声明，断言照常通过），字节表里 `blackpig-file-guard.mjs` 已是 164,093。

## 2026-12-14（版本号仍 1.1.0）：verify.ps1 否定式断言改为先剥注释再结构化匹配

**版本号仍是 1.1.0**，不新建 tag；同版本按日期追加。本次只改包内 `verify.ps1`（92,962 → 96,720 B），`blackpig-file-guard.mjs` / `blackpig-roster.mjs` / `package.json` 一行未动。

- **症状**：2026-12-13 的 verify 有两条 FAIL 是**假失败** —— 实现早已是新口径（file-guard 用 `shellRootOf(actor)` 按会话树根分组，roster 三级取数、空注册面不判 unknown），FAIL 只因为否定式断言用了裸子串匹配，撞上了源码注释与无关代码。
- **两个撞点**：`$guardText.Contains("SHELL_CLAIM_KEY = 'shell'")` 撞上 `blackpig-file-guard.mjs` 里描述旧实现的 JSDoc（两处，写的是「原实现是全进程单锁」）；`$rosterText.Contains('names.length === 0')` 撞上 `blackpig-roster.mjs` 里一行无关且合法的请求头解析（`why: names.length === 0 ? 'empty tool list in header' : 'ok'`）。
- **修法**：先剔 `//` 行注释与 `/* */` 块注释，再按**声明式锚点**（`(?m)^\s*(?:export\s+)?(?:const|let|var)\s+SHELL_CLAIM_KEY\b`）与**花括号配平收口**做结构化匹配；名册空面判死只认三种落在 `live` 上的形状，跨行 `if` 必须在该条 if 的收口内命中。
- **反向验证**：5 种伪造写法（`SHELL_CLAIM_KEY` 写回全进程单锁、空面三元 `live:false`、写死 `tools:[],live:false`、跨行 if、弱等 `==`）逐一注入后**全部 FAIL**；注释里写回退写法**不误报**。改后 FAIL 0 / WARN 0、exit 0。
- **踩过的两个 PowerShell 坑**：第一版跨行正则 `names\.length\s*=== 0\s*\)\s*\{[\s\S]{0,400}?live:` 拿定长窗口代替配平，撞上名册里那条合法的 `if (toolNames.length === 0)` 而误报；`-match` 在数组上逐元素匹配、`[^\r\n]` 在 `-match` 下语义不同，跨行匹配须用 `[regex]::Match` 静态调用 + 单元素字符串。
- **BOM**：含中文的 `.ps1` 必须带 BOM（`EF BB BF`），编辑工具改完会静默丢 BOM，每次改完重写 BOM 并用 `Parser::ParseFile` 校验 0 errors。

## 2026-12-13（版本号仍 1.1.0）：问题维度：question 必填/继承、未齐硬闸、待齐提醒

**版本号仍是 1.1.0**，不新建 tag；同版本按日期追加。

- **question 必填**：`blackpig_subagent_preset` 新增 `question`（清单条目 id）。root 协调者**必填**，缺 → `question-required`，不存在 → `question-unknown`；非 root worker **可继承**：省略时沿 `parentSessionId` 找最近的、带 worker 条目的问题，找到即登记，找不到仍派活（只是不登记）。成功回执末尾带 `[PENDING] <id>: N running`。
- **未齐硬闸**：`blackpig_progress_update` 把 `checking` 变成登记 worker；该问题仍有 `running` worker 时拒绝 `answered`（`question-workers-pending`）。`reported` / `failed` / `empty-report` / `timeout` 才算结算，不拦。
- **待齐提醒**：`blackpig-watchdog` 在「回来一个但未齐」时写 `[PENDING]` runtime-context 快照（`blackpig-ctx-reminder`），按会话去重、至少 5 分钟一条；全部结算/清空后自动撤下。watchdog 新增 `reported` / `failed` / `empty-report` 分类与 `timeout` 超时扫描。
- **apply_patch 内容级校验**：apply_patch 补上内容级校验：delete→add / update 回写旧版本在落盘前被 `FS_STALE_OLD_VERSION_WRITE` 拒绝；解析失败保守跳过并限频告警。

## 2026-12-13（版本号仍 1.1.0）：shell 锁改为会话树内互斥 + TTL 逃生 + 终态判定

**版本号仍是 1.1.0**，不新建 tag；同版本按日期追加。本次只改 `blackpig-file-guard.mjs` 的 shell 独占部分，文件 claim / stale 守卫一行未动。

- **会话树内互斥**：`SHELL_CLAIM_KEY` 从固定 `'shell'`（一把全进程锁）改成按**会话树根**分组 —— 沿 `header.parentSession`（兜 `parentId`）向上找到最顶层会话 id 当键，带环保护（`seen` 集合封顶，环上就地当根）。同一棵树里的会话仍然串行，树与树之间互不阻塞。原实现下，任何一棵树里一个卡在 running 的 worker 会让全进程所有会话的 `pwsh` / `bash` / `run_code` 被拒（2026-12-13 实测锁了另一个项目的会话 200+ 秒）。
- **TTL 逃生口**：`SHELL_CLAIM_TTL_MS` 默认 120000，环境变量 `DSH_BLACKPIG_SHELL_CLAIM_TTL_MS` 覆盖，下限 30000（低于下限抬到下限），在 `apply` 时解析一次。只兜「持有者活着但卡在 running」这一种病态：超时自动释放并打一条 `blackpig-shell-guard: shell claim TTL escape: ...`——`ctx.logger` 运行期不接 stdout exporter，所以同时走 `console.warn`。常规释放仍走下面两条。
- **终态判定**：`agentTurnStateOf` 把 `idle` / `finished` / `ended` / `disposed` 全部视为已结束（原实现只认字面量 `'idle'`，其余三种被当成 running，claim 会挂在死人身上白等 TTL）。
- **释放按持有者扫全表**：`releaseAll` 不再只删固定的 `'shell'` 键，改为遍历 `stateBag.shell` 删「这一条确实是它持有」的条目（键变成树根后固定键会漏删）。
- **拒绝文案**：改为 `the shell is claimed by another worker in the same session tree (childSessionId=<id>, holding for <N>s). this shell lock covers this session tree only - sessions in another tree run their commands freely.`，第三个选项从「下一轮再跑」改成「找它的协调者停掉它」。
- **`verify.ps1`**：字节表更新 `blackpig-file-guard.mjs` / `CHANGELOG.md`；新增存在式/否定式静态断言（`shellRootOf` 在、`SHELL_CLAIM_KEY = 'shell'` 不在、TTL 三个常量与终态集合逐字在、拒绝文案含 `this shell lock covers this session tree only`），并新增一条「名册不许把空注册面判成 unknown」。

## 2026-12-13（版本号仍 1.1.0）：worker 名册不再 `— [unknown]` + 名册加选人提示

**版本号仍是 1.1.0**，不新建 tag；同版本按日期追加。本次只改 `blackpig-roster.mjs`。

- **症状**：名册里 `- mode-342f6ca1: — [unknown]`（blackpig-worker），其余 12 个模式都有区间。
- **根因**：`dsh-bp-worker-restrict`（挂在 blackpig-worker preset 里）在 `agent/created` 里对 registry 挂 deny，之后 `tools.visible(acquireScope(id).key)` 是**0 项** —— 同一时刻该 preset 真会话的 `request/header` 有 14 项。而名册旧逻辑把「注册面为空」直接抄进工具面，于是行拿到空表 ⇒ 渲染层写 `[unknown]`。
- **修法**：注册面不再冒充工具面。先做三级取数（缓存 / 请求头实测），只有全落空才判 `live:false`（`[unknown]` 恢复它本来的含义：真·取不到）。请求头实测值再用注册面**收窄**（只删不加）：探针子会话的请求头会多出 `list_agents` / `wait_agent` / `read_image` / `apply_patch` 四项（真会话里没有），交集之后就与真会话一致。本轮实测到的面同时登记进内存，同一轮渲染就能看到。
- **选人提示**：名册标题行下面加三行（`How to pick a mode: …`），只写「先定需要什么工具、再按区间挑模式，别挑工具最多的，没模式覆盖就直说」。**不给任何 mode 行加名字或用途标记**。

## 2026-12-11（版本号仍 1.1.0）：worker 用量可见 + 复用的两条软行为

**版本号仍是 1.1.0**，不新建 tag；同版本按日期追加。

- **复用软行为**：`fresh: true` 且确有 worker 碰过本次 INPUT → 成功回执追一行 `[REUSE-MISSED?] <id8> touched this brief's INPUT (read x1) — if it is still the same job, prefer reuseId cold-resume; directory-only or parent-dir searches do not count.`；新增可选 `freshReason`（超 40 字符截断并注明），没给理由**照常派活**、只回 `degraded: ["fresh-needs-reason"]`，给了则写进现有派活台账的 `note`。
- **用量可见**：派活回执新增 `ctx N% as of …`（取 worklog 顶层 `ctxPct`/`ctxPctAt`，取不到整行省略）；结算清单 / 任务清单 / `blackpig_query` detail 新增 `took` / `wrote` / `read <=` / `ctx a% -> b%` 四行，各自带括号注解。
- **台账**：`blackpig-missions` 新增 `ctxAtStart` / `ctxAtStartWindow` / `ctxAtStartFrom`（子会话第一次 `tool/call` 抓一次），读/写白名单同步。
- **worklog**：`write` 记精确 `bytes`（+`bytesTotal`），`read` 记 `sizeMax`（文件大小上限），shell 两类不记字节。
- **纪律**：新增/改动的面向大脑文案一律纯 ASCII 英文（中文只在文档与源码注释）。
## 1.1.0（2026-12-01）：`tools/pre-execute` 监听丢了 `return next()`，全部工具调用报 `reading 'kind'`

> **版本号仍是 1.1.0**，不新建 tag；同版本按日期追加（仓库惯例）。本次只改 `guard-v10.mjs` 一处。

**症状**：黑猪会话里**任何**工具调用（`list_agents` / `subagent_preset` / `blackpig_file_info` …）都立刻返回同一条错误：

```
Error: Cannot read properties of undefined (reading 'kind')
```

**根因**：`guard-v10.mjs` 为「切完团队开关后下一次工具调用就看到新工具面」新增的 resync 监听写成

```js
ctx.on('tools/pre-execute', (exec) => { /* sync(agent) */ })   // ← 没有 next 参数、没有返回值
```

`tools/pre-execute` 是**瀑布（waterfall）**。不拥有决策的监听器必须把下游 decision 原样交回（宿主文档原句：「a waterfall listener … that does not own the decision must return `next()`」）。写成普通监听后它返回 `undefined`，整条链的 decision 变成 `undefined`，宿主随即读 `decision.kind` 抛错 —— 于是**每一次工具调用都失败**，而具体工具根本没被执行。本包 `blackpig-watchdog.mjs` 里早就记着同一条教训（「写成普通监听（返回 undefined）会让每一次工具调用拿到 undefined —— 表现为工具全炸、动作却已经执行」）。

**修法**：监听器签名改为 `(exec, next)`，函数**末尾无条件** `return next()`；`agent` 为空时只跳过 `sync`，不再提前 `return`。

**判据**（可复跑，离线）：
- `node --check guard-v10.mjs` → exit 0
- 用一个 mock ctx 装载本模块、取它注册在 `tools/pre-execute` 上的监听器，按宿主的方式驱动：修前 listener 返回 `undefined` 且读 `.kind` 复现出**与线上逐字相同**的错误串；修后两个监听器都返回 `next()` 的值。脚本：工作区 `tools\dsh-home-restore\_guard-preexecute-probe.mjs`。
- 包内 `verify.ps1 -Profile desktop` = exit 0（FAIL 0 / WARN 0），`check.ps1` = READY；`verify.ps1` 字节表 `guard-v10.mjs` 219464 → **220378**。

## 1.1.0（2026-11-29）：任务台账（派出去但没确认完成的活一直挂着）

> **版本号仍是 1.1.0**，不新建 tag；同版本按日期追加（仓库惯例）。本次一件事：新增**任务台账** `blackpig-missions.mjs`，把「派出去但没人确认完成」的活记在盘上，并在**每次派活的回执末尾**列出来。

**一句话**：**工人正常结算不算完成**。宿主的结算通知只说明「这个工人这一轮结束了」，不说明「活干完了」——实测最常见的漏账正是工人照常结算却**零输出 / 半成品**：通知一到，协调者不再回看，那件活从此消失。结算对账（`blackpig-watchdog`）补的是「通知没送到」，补上就结账；任务台账管的是「通知送到了、没人确认产出」：**只有显式关闭才算完成**。

**1. 新模块 `blackpig-missions.mjs`（纯叶子模块）**

- **没有 `apply()`、没有事件订阅**，只被 `blackpig-roster.mjs` import。理由与 `blackpig-retention.mjs` 逐条相同：一旦它也成了有 `apply()` 的插件，preset 去 import 一个 profile 层插件会把挂载层级反转。
- **落盘**：`os.homedir()/.dsh/blackpig-missions/<sha256(callerSessionId)[0:16]>.json`，**一协调者一文件**（判据天然按 caller 聚合，一次读就能把它全部欠账拿到；反过来一记录一文件要先扫全目录才能列出最近 3 条）。用 `os.homedir()`，**不跟 `DSH_HOME`**、不硬编码用户名 —— 与 worklog / settle-ledger 同一取舍。
- **形状**：`{"callerSessionId":"…","items":[{"task","childId","brief","dispatchedAt","state":"open","note"?}]}`。字段只留这些，**不加没人消费的字段**（例如「曾经被替换过」—— 没有任何代码会读它）。`brief` 只留**前 80 字**（记录不该把整份 brief 抄进盘）。
- **上限**：每会话 **50 条**，超出按 `dispatchedAt` 最旧淘汰 + `warn` 一行。
- **不自动过期**：**没有 TTL、没有定时器**。卡住的记录正是最该看的，按时间清理等于先把最该看的扔掉；只有重派或显式 CLOSE 会让它消失。

**2. 两条、也只有两条关闭路径（不加新工具）**

| 路径 | 写法 | 语义 |
| --- | --- | --- |
| 重派同一 `task` 标签 | 再用同一个 slug 派一次 | **隐式关**掉旧记录（有人接手了）；台账里该 slug 始终只有 **1 条**，`dispatchedAt` 是新的 |
| 显式放弃 | `task: <slug> CLOSE` | 从台账删掉该 slug；**不派活**（`dispatched: false`），不需要 `preset`、也不需要 TASK/INPUT/OUT 三段 |

- **不新增关闭工具**：工具面已经够长，brief 内的约定式零成本。
- **CLOSE 的判定位置**：`delegate()` 里**最早**的一步，排在 `preset` 必填 → brief 三段校验 → `duplicate-task` **之前**。三条都是判据，不是偏好：① CLOSE 不是派活，拿 brief 校验拒它等于永远关不掉；② `duplicate-task` 的人工出路正是「重派或关掉」，让闸拦住关账，欠账就只能等自然消失（而台账没有 TTL）；③ `t-a CLOSE` 归一化后是 `t-a-close`，那是另一个 slug —— 会关错东西并顺手多记一条假欠账。
- **`duplicate-task` 闸本身一条都没改**：台账只是额外记录，不改那道闸的判据与次序（先判 CLOSE，再走原有判定）。

**3. 暴露频率与回执形状**

- **每次派活都判**，成功回执末尾追加（**≤3 行**，多的写 `+N more`）；**正常态零输出**（一个 `UNCLOSED:` 都不出现，回执与改动前逐字节一致）。
- 行的形状（最老的排最前 —— 挂得最久的债最该先看；刚派出的这一件**不列**）：

```
UNCLOSED: t-fix-parser (worker died, 3h ago) — 重派或 `task: t-fix-parser CLOSE`
UNCLOSED: t-audit-2 (no settlement, 12m ago) — 重派或 `task: t-audit-2 CLOSE`
+2 more
```

**4. 状态怎么算（宁可少说，不许编）**

| 分支 | 判据 | 写什么 |
| --- | --- | --- |
| ① 还活着 | `ctx.reflect.get('agents', false)?.get(childId)` 非空 | `worker alive, still running` —— **仍列出**（刚派出去还没回也算挂着），只是标 running |
| ② 已结束 | 不在活注册表，但 `blackpig-settle-ledger` 里有它（宿主已结算 = 这个人结束了） | `worker died` |
| ③ 没看到结束 | 不在活注册表、结算台账也读不到这条 | `no settlement` |
| ④ 什么都不知道 | 结算台账目录本身读不到 | **什么都不写，只写 `Nh ago`** |

拿不准就只留时间。台账的失败方向必须是「多列一条 + 少说一句」，不是「编一个状态」：`no settlement`（没看到它结束）与 `worker died`（确认结束）是两句话，不许互相顶替。

**5. 失败安全**

落账与列示各自 `try` + `warn`：任何异常**绝不影响那次派活本身**的成败，也不影响回执里的成功文案。台账读不到时只表现为「这次回执没有未闭合清单」，不编一条出来。

**6. 验证（离线，未 push / 未发布 / 未装机 / 未重启生产）**

- M 组：M1 落账（`~/.dsh/blackpig-missions/` 下出现该会话 json，含一条 `state:open`）/ M2 暴露（再派活，回执末尾含 `UNCLOSED: t-a …`，≤3 条）/ M3 显式关（回执说已关闭、记录消失、`dispatched:false`、**没有真的派 worker**）/ M4 隐式关（重派同 slug，台账仍只 1 条、`dispatchedAt` 是新的）/ M5 正常态零输出 / M6 上限（51 → 50，淘汰最旧 + warn 一行）/ M7 重启不丢 / M8 工人死后状态标注（died 或只写时间，**不编**）。
- V 组（回归）：（已在 1.2.0 移除）`Reuse candidate:`、`none` 抑制、无 `Affinity:`、worklog 采集（read/write/shell-read 各一条）、启动时清理、`gave-up` 剔除、`[SETTLE-STUCK]`、四道闸、`FS_CLAIMED_BY_PEER`、`FS_STALE_WRITE_BASELINE`、`[SETTLE-MISSED]`、`[CTX-HIGH]`、`list:true` 10 模式 / `blackpig-worker` 工具数 / `dsh_im_` = 0。
- `verify.ps1`：字节表同步（新增 `blackpig-missions.mjs` 一项、`package.json` files[] 16 项），**新增 6/6 的任务台账静态断言**（叶子模块 / 不自动过期 / 不加工具 / CLOSE 先于 duplicate-task / `files[]` 含新文件），默认与 `-StrictSizes` 均 exit 0。

## 1.1.0（2026-11-29）：统一清理策略（启动时清理 + 删 gave-up + `[SETTLE-STUCK]`）

> **版本号仍是 1.1.0**，不新建 tag；同版本按日期追加（仓库惯例）。本次三件事：把三处旁路记录的清理参数收敛成一处、给三处都补上**启动时清理**、结算台账**剔除 `gave-up`**、`receivable` 卡住 10 分钟发 `[SETTLE-STUCK]`。

**一句话**：以前惰性清理只挂在写入路径上 ⇒ **没有写入就永远不清**（实测 10 分钟里 `blackpig-stale-guard` 517 → 528 只增不减，一次都没真删过）。现在进程一起来先扫一次；`gave-up`（父会话已不存在、补发没有接收方）不再等 24 h TTL，清理时直接剔除；真欠条（`receivable`）卡超过 10 分钟就给协调者报一次 `[SETTLE-STUCK]`。

**1. 共享常量 `blackpig-retention.mjs`（新增）**

- 三处清理参数收敛到 `RETAIN = { staleGuard: {maxFiles:2000, ttlMs:24h}, settleLedger: {maxFiles:2000, ttlMs:24h, stuckMs:10min}, worklog: {maxFiles:2000, ttlMs:48h} }`。
- **为什么没塞进 `blackpig-worklog.mjs`**：记账员挂在 **profile 层**，守卫与看门狗挂在**大脑 preset 的 plugins 段**。preset 层模块去 import 一个 profile 层插件，等于让层级关系被一个 `import` 反转（记账员自己也有 `apply()`），将来挪动/改名会连带 preset 起不来。所以放成一个**没有 `apply()`、没有事件订阅的叶子模块**，三边都能安全 import。
- 三个模块原常量（`STALE_MAX_FILES` / `SETTLE_TTL_MS` / `WORKLOG_TTL_MS` …）**名字全部保留**，取值改为引用 `RETAIN` —— `verify.ps1` 与排障脚本仍按名字读它们，数字只写一遍。

**2. 启动时清理（三处）**

- `blackpig-file-guard.mjs` / `blackpig-watchdog.mjs` / `blackpig-worklog.mjs` 的 `apply()` 之后各跑一次自己的 sweep，经 `blackpig-retention.mjs` 的 `bootSweep()` 调度：**一次性**（`setImmediate`，宿主没有就 `queueMicrotask`，再没有才同步），**不开定时器**，失败只 warn。
- **为什么需要它**：守卫的 sweep 唯一触发点在 `fs/write-intent` 里（每 50 次写一次），看门狗挂在 `writeSettleRecords` 计数上，记账员挂在写入路径上一小时最多一次 —— 只读会话、或重启后还没写入的进程，**永远不会清理**。
- 判据：启动后即使**一次写入都没有**，过期文件也被清掉（离线端到端：6→2 / 5→1 / 5→2，见验证）。

**3. 结算台账删 `gave-up`**

- `sweepSettleRecords()` 里先剔除 `state === 'gave-up'` 的条目（不必等 24 h TTL），再走原有的 TTL / 上限逻辑。
- **理由**：`gave-up` 的含义是「父会话已不存在 / 唤不醒，补发**没有接收方**」。它不是欠条，是**已经无法履行**的记录：留着不会让任何人收到通知，只会让台账一直占位、让下一轮巡检继续把它读回内存再判一遍。当「便于排查」也没有意义 —— 原委已经在会话日志里（三处 `warn` 都带 `[SETTLE-MISSED] child=… parent=… 标记 gave-up`）。
- 剔除后 `items` 为空 ⇒ **删掉整个文件**：直接复用 `writeSettleRecords()` 已有的空数组分支（`items.length === 0` ⇒ `unlinkSync`），不重复实现。认不出 `parentId` 的坏记录退回按坏文件删。
- **`receivable` 不动**：那是真欠条（父还活着、只是还没收到），必须留着重试。

**4. `[SETTLE-STUCK]`（`receivable` 卡住 10 分钟）**

- 判据：某条 `state === 'receivable'` 且 `now - item.at > SETTLE_STUCK_MS`（**10 分钟**，具名常量，取值来自 `RETAIN.settleLedger.stuckMs`）⇒ 给协调者发一条 `followup`。
- 文案（≤200 字符）：`[SETTLE-STUCK] 工人 <id8> 已结束 10 分钟仍未送达结算通知（stopReason=<x>，已重试 <n> 次）。可选：忽略 / 检查父会话是否可唤醒。`
- **每条只报一次**：标记 `stuckNotified` 随条目落盘，跨 tick、跨重启都不重复。**发送失败不写标记**（没送到不算报过，下一轮再试）；**发送成功也不清账**（沿用「延迟核对」语义：下一轮读到父日志有这条文本才认/才清）。
- 阈值为什么 10 分钟：正常路径「工人结束 → 父收到结算」是秒级；10 分钟说明父唤不醒或补发一直被拒，再等只会静默。它必须大于一次正常重试往返（`SETTLE_RETRY_MIN_MS` 30 s × 几次），否则刚记上账就报警 = 噪音。

**5. 验证（离线，未 push / 未发布 / 未装机 / 未重启生产）**

- C 组：C1 启动清基线（6→2，留 2 条新鲜的）/ C2 启动清台账（5→1）/ C3 启动清 worklog（5→2）/ C4 `gave-up` 剔除（2 条 gave-up 消失、同文件的 `receivable` 保留、整份 gave-up 的文件被删）/ C5 上限仍生效（2001→2000）。
- S 组：S1 11 分钟前的 `receivable` 报警 1 条且 `stuckNotified` 落盘 / S2 再跑 3 轮不重复 / S3 5 分钟前不报 / S4 正常补发 `credited=1` 且不触发 STUCK。
- V 组（回归）：`Reuse candidate:`（含 65% 边界）/ `none` 抑制 / 无 `Affinity:` / worklog 采集 / `Overlap:` / 四道闸 / `FS_CLAIMED_BY_PEER` / `FS_STALE_WRITE_BASELINE` / `[SETTLE-MISSED]` `credited=1` / `[CTX-HIGH]` / `[STALE-GUARD-OFF]` / `list:true` 10 模式 / `dsh_im_` = 0。
- `verify.ps1`：字节表同步，默认与 `-StrictSizes` 均 exit 0。

## 1.2.0（2026-11-30，批次 3）：人格定稿 + 工具描述配套（**最后一轮语义改动**）

> 批次 2 已经把行为改完（删 `Overlap:` / `Reuse candidate:`、新增查询工具 `blackpig_query`、`interrupt` 代码默认改 false——当时 YAML 未改，`interruptBeforeSend` 仍为 `true`；2026-12-01 补改 YAML 为 `false`、三工具随团队开关显隐）。本批只做**文案面**的配套，不改任何行为代码。 〔2026-12-01 改·事实〕

- **人格（`cordis.patch.yml` 的 `prefix`）**：
  - `:88` 改写：删掉 `send_message` / `interrupt_agent` 的引用、`/` 名字那句、`Without team_task_create you are solo` 那句；权限原则两句保留，例子换成 `blackpig_stop_subagent`。
  - `:82` 合并（**不新起段**，段数仍 10）：报告回来按 brief 逐项核对 → 不合格打回 → 打回 5 次或连续 2 次同一处判失败 → 合格才 `CLOSE` → 批量口径（合格一起报、失败单独标注）→ 停下说清「卡在哪 / 试过什么 / 要用户定什么」；并把「All returned」的判据升级为「都回来了**且核对过了**」，同时保留「报错也算回来、不阻塞收口」。
  - `:74`：`If none, take the smallest mode;` → `If none and the smallest mode lists what the job needs, take it;`；加「缺工具先换模式，不要自己造；`pwsh` 什么都显得够用」。
  - `:72`：加「不知道有哪些模式、或忘了谁碰过某个路径 → 调 `blackpig_query`」。
  - 实测：`prefix` **7,330 B → 8,203 B / 10 段**（`maxBytes: 65536`）。
- **工具描述**：
  - `blackpig_query`：重写为「四个模式什么时候用哪个」的选择判据（`{}` 名册 / `near` 路径名单 / `near:"*"` 全量 / `detail` 最后报告 + ctx / `search` 自己的会话记录），不写字段格式（那在参数描述里）。
  - `blackpig_send_to_subagent`：`interrupt` 的描述从 `Default true` 改成 `Default false`（批次 2 只改了 `subtalk.mjs` 的代码默认；YAML `interruptBeforeSend` 当时未改、仍为 `true`；2026-12-01 补改 YAML 为 `false`）；顺手删掉「Team members: use `send_message`」。 〔2026-12-01 改·事实〕
  - `blackpig_stop_subagent`：`already requests an interrupt before delivering` → `interrupts only when you pass interrupt: true`。
  - `blackpig_subagent_preset`：`list` 说明改为「转发到 `blackpig_query`；看名册用 `blackpig_query`，这里只派活」；删两处「知道 id 也能派」。
  - 名册全局索引（`renderNumberedTable`）为 `pwsh` / `run_code` / `web_fetch` 加注记（三者不在黑猪工具面上，所以注记只能写在索引里）。
- **一致性清理**：`send_message` / `list_agents` / `interrupt_agent` 不再以「还可用」口吻出现在人格与工具文案里（`list_agents lists it`、`Team members: use send_message`、`要更多信息就 send_message 追问它` 三处已改）；解释历史决策的注释按原样保留。
- **README**：现行工具名统一为 `blackpig_` 前缀；`Overlap:` / `Reuse candidate:` / `inspect` 名单层相关段落标注「已移除」；历史段落顶部加「旧名对照」提示。
## 1.1.0（2026-11-29）：记账员 + Reuse candidate（取代 Affinity）

> **版本号仍是 1.1.0**，不新建 tag；同版本按日期追加（仓库惯例）。本次四件事一起落地：新增 profile 层「记账员」、把复用推荐换成 `Reuse candidate:`、把旧的那行亲和提示**整条删净**、`INPUT` 参数说明补 `none`。

**一句话**：复用推荐不再靠 `fs/observed`（只覆盖约 1/3 调用），改读一本**落盘的工人足迹**——记账员在 **profile 层**监听子会话 `session/event` 的 `tool/call`，记下 read / write / grep / glob / pwsh 里**显式出现**的路径；派活时按这本账判「这个工人还活着、真的碰过你要碰的地方、上下文还不到 60%」，就在成功回执末尾补一行 `Reuse candidate:`。

**1. 记账员 `blackpig-worklog.mjs`（新增，profile 层）**

- **挂载**：`cordis.patch.yml` 里**新增第二条 `- insert:`**，与 `preset-blackpigmodel` 那条**并列**；**不塞进 preset 的 `plugins`**。理由：profile 层（无 preset scope 标签）的 `ctx.on('session/event')` 能收到子会话**全部**事件（实测子会话 75 条事件含 10 条 `tool/call`，read/glob/grep/pwsh/write 全在）；进了 preset 就带上标签，只收得到本 preset 自己的事件。`{ global: true }` 加不加**零差异**（profile 层本无标签；那选项的真实作用是穿透 preset 标签），所以本模块不加。
- **只记子会话**：`session.header.origin === 'subagent'`，或 `parentSession` / `delegationDepth` 非空；**协调者自己的调用一条不记**。
- **路径口径**：`read` / `read_image` / `write` / `edit` 取 `arguments.file_path`，相对路径用 `path.resolve(session.header.cwd, file_path)` 补绝对（实测 10 条 read 里 2 条是相对路径）；`grep` / `glob` 取 `path`，没有 `path` 时只在 `pattern` 本身是路径（含分隔符、无通配符）时采信；`pwsh` / `bash` **只认显式路径**（`Get-Content X` / `Select-String -Path X` / `cat X` / `Out-File X` / `Set-Content X` / `> X`），跑脚本（`python x.py` / `node y.js`）**不猜不记**。`tool/result.meta.path` 只覆盖 5/20，**只作旁证**；`working-directory/change` 实测 0 条，不依赖。
- **记录形状**：`{"childId","task","items":[{"kind":"read|write|search|shell-read|shell-write","path","at"}],"updatedAt"}` —— **只留 name 与路径，不存 `arguments` 原文**。数据量：2000 次调用 ≈ 137–225 KB。
- **落盘**：`os.homedir()/.dsh/blackpig-worklog/<sha256(childId)[0:16]>.json`（**不硬编码用户名、不跟 `DSH_HOME`**）。三个上限：每工人 **50** 条路径（超出丢最旧）/ 目录内最多 **2000** 个文件（超出按 `updatedAt` 最旧淘汰）/ **TTL 48 小时**惰性清理（**不开独立定时器**）。写盘先 tmp 再 rename。
- **失败安全**：任何异常 catch + warn 后忽略，**绝不影响宿主运行**；`worklog: false` 可整体关闭。

**2. `Reuse candidate:`（取代 `Affinity: …` 那一行）**

- **判据（四条全中）**：① 同 `callerSessionId`；② 仍存活（`ctx.reflect.get('agents', false)?.get(childId)` 非空）；③ 路径重叠 —— **精确相同或父子包含**（`a === b` / `a + '\'` 是 `b` 前缀 / 反向；兄弟不算），**不做深度阈值、不做泛化排除**（用户明确否掉，会误伤 `E:\Documents` 这类真实目标）；④ 上下文占用 **< 65%**（具名常量 `REUSE_CONTEXT_MAX_PCT = 65`；`pct === null` ⇒ 跳过该候选；`pct >= 65` ⇒ 明确不推荐）。**阈值 65，排除时记 warn**（候选 `childId` 前 8 位 + 实测 `pct` + `contextWindow`），该日志**不进回执**，只供以后判断阈值松紧。
- **选择**：重叠路径数最多；并列取 `updatedAt` 最近。**只推 1 个。**
- **文案（≤200 字符，追加在成功回执末尾，排在 `Overlap:` 之后）**：`Reuse candidate: <id8> (<idle|running>, ctx <pct>%) — 读过 <N> 处，如 <第一条重叠路径>`。状态 / 百分比拿不到就省略对应项（不编）；**不说「省 X 秒」**；**无候选一个字都不加**。
- **数据源**：进程内只留 `childId → { callerSessionId, task, at }` 派发台账，路径一律读记账员落盘文件 ⇒ **重启后老工人的路径仍在**。开关 `reuseHint: false`。

**3. 删掉 Affinity**

`Affinity:` 的生成逻辑、`AFFINITY_KEY` / `AFFINITY_OBSERVED_MAX` / `AFFINITY_CONTEXT_MAX_PERCENT` / `AFFINITY_LINE_MAX` 四个常量、`affinityState()` / `affinityDiagnose()` / `rememberAffinity()` / `affinityHintFor()` / `recordObservedPath()` / `isPresentObservation()` / `absolutePathOfTarget()` / `childSessionIdOfActor()` / `releaseAffinityOf()`、对 `fs/observed` 的订阅、以及 `affinityHint` 配置项**全部删除**；README / CHANGELOG / verify.ps1 里的相关段落同步改写。**`Overlap:` 保留不动**（逻辑不同，且已证明可靠）。

**4. `INPUT` 支持 `none`**

`subagent_preset` 的 `prompt` 与 `send_to_subagent` 的 `message` 参数说明各追加一段（英文，约 380 字符）：只写你有把握的目录 / 文件；探索性或范围很大就写 `none`（本次派活**不做**复用推荐，这是预期行为）；**不许**拿泛化父目录（盘符根 / home / 整个工作区）去凑。代码里读 brief 的 `INPUT:` 段，出现**独立词** `none`（大小写不敏感）⇒ 本次`不做` reuse candidate（**仍正常派发、仍记账**）。

## 1.1.0（2026-11-29）：文件亲和复用推荐（**已被上一节取代**）

> **本节的 `Affinity:` 行已于同日被上面的「记账员 + Reuse candidate」整体取代并删除（该节的两行推荐于 1.2.0 也一并移除）**（数据源从 `fs/observed` 换成记账员落盘、阈值 65%→60%、文案换成 `Reuse candidate:`）。此处只留历史留痕，**不要再按本节实现**。

**一句话**：`subagent_preset` 派新工人成功后，若同一协调者手上还有**仍存活**、且读过你要碰的路径的老工人，就在回执末尾补一行亲和行，点名是谁、重叠几条路径、为什么值得复用、它自己的上下文到多少了。

- **与 `Overlap:` 的分工（两条回执行均已于 1.2.0 移除，此处为历史记录）**：`Overlap:` 说的是「这块地方有人碰过」（那个人可能已经死了）；亲和行说的是「这个工人**还活着**、可以直接复用」。两条同时出现时亲和行在后（更 actionable）。
- **数据来源**（已作废）：`fs/observed`（宿主读成功时发，全局广播）+ brief 的 `INPUT` 路径前缀。台账是 `globalThis[Symbol.for('dsh-blackpig-mode:affinity:v1')]`，**进程内、不落盘**，每个工人留最近 50 条实际读过的文件绝对路径。**作废原因**：`fs/observed` 只覆盖 `read` / `read_image`，shell 读与 `grep` / `glob` 不发事件，覆盖率约 1/3 ⇒ 推荐经常点不中。
- **失败取向**（沿用至今）：任何异常（投影读抛错、台账读抛错）一律 catch 后跳过推荐并 warn 一行，**派发照常成功**。
- **当次离线验证**（宿主副本 + 生产 profile 只读副本，独立 `DSH_HOME`，未重启）：命中项点名 A、含具体路径与占用百分比（184 字符）；工人已死 / 路径不重叠 / 占用 66% 三种情形都无该行（66% 无、10% 有，阈值判据一行未改，只在投影缝上注入占用值做 A/B）；`brief-not-structured` / `duplicate-task` / `reuse-mode-mismatch` / `failure-not-delegated` / `FS_STALE_WRITE_BASELINE` / `FS_CLAIMED_BY_PEER` 全部仍生效；名册 10 模式 / `blackpig-worker` 30 项 / `dsh_im_` 0。

## 1.1.0（2026-11-29）：写前版本比对（挡住陈旧读改写）

> **版本号仍是 1.1.0**，不新建 tag；同版本按日期追加（仓库惯例）。本次只**新增**一层写前校验，不改 `FS_CLAIMED_BY_PEER` 的任何行为。

**一句话**：`blackpig-file-guard.mjs` 除了「同一文件只许一个 worker 写」，现在还记「本会话上次看到这个文件是哪一版」，写前现取当前指纹与之比；不一致就拒，并把差异与下一步写进错误文案。

- **为什么**：实测 87.5% 的写坏是**陈旧读改写**——A 读到 v1，中位 388 秒后才写，期间 B 已改过，A 的整文件覆盖把 B 的改动静默抹掉。claim 守卫只看「此刻有没有人占着」，看不见「手里拿的是不是旧版本」。
- **基线在哪**：`os.homedir()/.dsh/blackpig-stale-guard/<sha256(会话+路径)[0:16]>.json`，内容 `{ path, fingerprint, at }`。**一文件一记录，不是共享大 JSON**（否则每次写都要读整份再写回，等于把要修的并发写冲突搬进守卫自己的存储）。上限 2000 条 / TTL 24h，每 50 次写惰性清理一次。
- **为什么落盘**：宿主自带的 `fs-observation-policy` 用内存 WeakMap，重启归零。本机制落盘 ⇒ **跨重启有效**（离线 V8 实测：重启宿主、恢复会话、外部改文件后再写 ⇒ 仍被拒）。
- **两个新错误码**：`FS_STALE_WRITE_BASELINE`（基线不一致，文案含路径 / 几秒前 / size·mtime 差异 / 「重新 read 再改」或「在 brief 里声明整文件替换」）、`FS_STALE_NO_BASELINE`（首次写或重启后无基线，保守拒一次，提示先 `read`）。
- **逃生口**：`read` 成功会由宿主 `fs/observed` 把基线刷新到当前版本 ⇒ 「被拒 → 重读 → 重试」自然放行，不需要计时器。
- **顺手修掉**：下游（策略 / 沙箱 / 写盘）拒绝时**撤销本次 claim**，不再留下最长 600 s 的僵尸占用。
- **失败取向不变**：任何内部异常一律 catch 后放行 + warn；`staleGuard: false` 可单独关掉这一层（claim 不受影响）；`fs` 服务取不到则整层静默停用并 warn 一次。
- **局限**：shell 写（`pwsh` / `bash` / `run_code`）仍不经过 `ctx.fs`，所以「别人用 shell 改了文件」只会体现在下次写前的指纹差异里，不会当场拦；`delete-intent` 仍未挂。沙箱把 `~/.dsh` 挡在可写根之外时基线落不了盘，此时该层自动降级为放行（绝不锁死写入），并 warn 一次。

## 1.1.0（2026-11-28）：派发路径重叠提醒（只提醒，不拦截）

> **版本号仍是 1.1.0**，不新建 tag；同版本按日期追加（仓库惯例）。本次只加提醒与工具描述文案，不改任何 `ok` / 拒绝语义。

**一句话**：`subagent_preset` 成功派活后，从 brief 的 `INPUT` 抽绝对路径前缀（盘符 + 3 段）记进进程内台账；下一次派活若与本会话此前 worker 的路径前缀重叠，成功回执末尾追加一行 `Overlap: ...`，提示复用或改传盘点笔记。**只提醒、绝不拦截**——解析 / 台账异常只 `warn` 并跳过。

- 台账：`globalThis[Symbol.for('dsh-blackpig-mode:dispatch-paths:v1')]`，`Map<callerSessionId, Array<{ childId, task, prefixes, at }>>`；每会话上限 50 条（FIFO），TTL 与派发去重表一致，`agent/disposed` 释放。
- 前缀：Windows 绝对路径（盘符 + `\` 或 `/`），取**文件所在目录的完整路径**（去掉文件名）；段数 <5 的浅层根排除，边界匹配（`a === b` 或 `a + '\'` 前缀），每 brief 最多 20 个、去重。
- 判定：一方是另一方的前缀（大小写不敏感）即重叠；重叠对手 ≥1 且重叠前缀 ≥1 才提醒。文案固定、一行 ≤200 字符。
- 工具描述：`subagent_preset` 的 brief 参数补「绝对路径一行一个 / 先派盘点 worker、把笔记文件写进 INPUT」；`send_to_subagent` 补「优先用盘点笔记，不重读源码」。
- 离线验证（独立 HOME + 生产 profile 副本，未重启 DSH）：V1 A 无 `Overlap` / B 含 `Overlap: worker <A 前 8 位>`；V2 C 无 `Overlap`；V3 `brief-not-structured`、`duplicate-task` 仍拒；V4 `list:true` 9 个缓存模式、`blackpig-worker` 30 项、无 `dsh_im_*`。

## 1.1.0（2026-11-27）：六条硬机制与人格压缩

> **版本号仍是 1.1.0**，不新建版本号（仓库惯例：同版本多节，按日期追加）。本节记本版六条机制与人格压缩；文件守卫的挂载细节见下一节。

**一句话**：把「并行派活」从口头约定变成六道机器闸门 —— 冲突可见、卡死可唤、brief 可验、重复可拦、模式可对、失败必改派。文件 / 派发类闸门都在**真正发生之前**判定，拦下时只回执、不落盘、不中断正在跑的工人；看门狗只在事中观察，只唤醒、不杀。

**1. 文件写冲突守卫（`blackpig-file-guard.mjs`）**

- 挂 `fs/write-intent` / `fs/edit-intent`（`{prepend: true}`），write / edit / apply_patch 三条落盘路径都在**真正写之前**判定。
- 同一文件已被另一个在跑的 worker 占用时，后写者被拒，错误码 **`FS_CLAIMED_BY_PEER`**；文案含**文件路径**、持有者**完整 `childSessionId`**、**已持有秒数**、**两条出路**（`send_to_subagent` 把活交给同一 worker / 等它结束后重试）。
- 占用随 `agent/disposed`（worker 结束）、判死、TTL（默认 **600 s**，env **`DSH_BLACKPIG_FILE_CLAIM_TTL_MS`**）自动释放，无需人工清理；同一 worker 反复写自己占的文件放行。

**2. 父侧看门狗（`blackpig-watchdog.mjs`）**

- 四证判活：模型正在生成（`agent/assistant-stream` 未 end）/ 工具在飞（`pre-execute` 已发未回）/ 后台 job 在跑（`jobs.list`）/ 等审批；**任一为真只刷新计时，绝不计时**。
- 四证全空且静默超阈值（默认 **600 s**，env **`DSH_BLACKPIG_WATCHDOG_SILENCE_MS`**）→ 给协调者发一条 `[WATCHDOG-STALLED]` 通知把它唤醒，**绝不 interrupt 工人**；同一段静默期最多 2 条通知，任何活动恢复即复位。
- 证据源取不到 → 该工人永久跳过监控，绝不退化成「按时间判死」。

**3. brief 三段格式校验**：`subagent_preset` / `send_to_subagent` 的 brief 缺 `TASK` / `INPUT` / `OUT` 任一 → 拒 **`brief-not-structured`**。

- 2026-11-27 追加（不改校验逻辑，只改描述文案）：派活工具描述（`subagent_preset` 工具 description 讲 `OUT` 那段、`send_to_subagent` description）**要求 OUT 写明证据形式**（`path:line` / 字节数 / 计数）。依据 **228 个工人实测**：brief 里给了标签骨架时 **71.4%** 照做、L4 从 **10.4% 降到 0.9%**；`OUT` 没要求证据形式时，报告大量只靠零散数字擦边。
- 2026-11-27 追加（人格收敛，避免两处重复收费）：人格里 `**Every brief stands alone.** …` 那句由 **132 → 95 字符**（人格总数 **7,285 → 7,248** 字符，段数仍 **10**）：证据形式的细节已由 `subagent_preset` / `send_to_subagent` 的参数说明承担，人格不再重复要求。

**4. 必填 `task` 标签 + 派发去重**：同一调用方下同一 `task` 已有存活 worker → 拒 **`duplicate-task`**（文案给 `send_to_subagent` 的完整 `childSessionId`）；`reuseId` 复用不判重。

**5. `reuseId` 模式一致性**：复用的 worker 模式与传入 `preset` 不符 → 拒 **`reuse-mode-mismatch`**。

**6. 失败必改派闸**：协调者某次工具失败后，下一次派活必须**派一个能处理的 worker 去解决它**（做法：把错误原文写进 brief 的 INPUT）；**仅提及错误码 / 工具名不算处理**，否则拒 **`failure-not-delegated`**。立刻重试同一工具视为已处理。豁免：`ask_user_question`、派活工具自身失败、黑猪策略拒绝、`ABORTED` 系。判据是**形式的**：保证注意到了失败并做了交代，不保证真的处理。

**7. 人格压缩**：`persona.prefix` **8,105 → 7,285 字符**（按字符/4 粗估约 **2,026 → 1,821 token**；实测日期 2026-11-27）。删掉已被代码接管的文字，新增「一条 brief = 一个产物」判据。

**已知限制（七条，不许粉饰）**

| # | 限制 | 后果 / 判据 |
| --- | --- | --- |
| 1 | **shell 写不拦** | 工人用 `pwsh` / `bash` / `run_code` 写文件绕过 `ctx.fs`，文件守卫看不见 |
| 2 | **`delete-intent` 未挂** | 先删后重建可绕过占用检查 |
| 3 | **`fs-observation-policy` 一旦启用会截断链** | 守卫完全失效；判据：`--dump-config` 里该插件那行 `disabled` 不再为 `true` |
| 4 | **工具内部死锁看门狗判不出来** | 永远表现为「工具在飞」，按安全边永不触发 |
| 5 | **brief 校验只验格式** | 验不了「brief 是否自足、产物是否可验收」——那部分靠人格判据 |
| 6 | **去重依赖标签纪律** | 同一件事换了 `task` 写法就拦不住 |
| 7 | **同一微任务内两 worker 同时起步的竞态** | 代码推断不会双双读到无主，**未实测** |

**验证（分级）**

- 单元测试：批二 **15/15**、看门狗 **6/6**（含变异测试）、批三 **10/10**。
- 装载层：`dsh-verify` **PASS + exit 0**（临时 HOME 装载）。
- 文件守卫：**离线黑猪会话端到端四条已通过** —— 后写者被拒 / 文件未被覆盖 / 文案含持有者 id / 前者结束后重试成功。
- 其余五条：截至本次发布，**机制层与装载层已验证；真实黑猪会话端到端未在本文档成稿时确认**（见 README「验证状态」表）。

## 1.1.0（2026-11-27）：新增文件写冲突守卫 blackpig-file-guard

> **版本号仍是 1.1.0**，未建新 tag。本轮带源码修复（新增守卫模块），因此按「删 Release → 删 tag → `gh release create v1.1.0 --target <新 sha>`」让 tag 指向带本模块的提交；`package.json` 的 `version` 未动，`files[]` 增加一项 `blackpig-file-guard.mjs`。

**新增文件写冲突守卫 `blackpig-file-guard`：并行 worker 写同一文件时，后写者被拒并被告知持有者，占用随 agent 结束自动释放。**

- **挂载**：`cordis.patch.yml:421`（`- id: blackpig-file-guard` / `config: {enabled: true, ttlMs: 600000}`）；挂 `fs/write-intent` 与 `fs/edit-intent` 两条 waterfall（`{prepend: true}`），一次覆盖 write / edit / apply_patch 三条落盘路径。
- **拒绝码 `FS_CLAIMED_BY_PEER`**，文案四要素：哪个文件（`displayPath`）、持有者（label 或**完整** `childSessionId`）、已持有秒数、可执行的下一步（`send_to_subagent` 交给同一个 worker，或等它结束后重试）。
- **释放三路**：`agent/disposed`（会话结束即释放，主路径）、`agents.get()` 判活（取不到 ≠ 已死，三态处理）、TTL 兜底（默认 600000 ms，可用环境变量 `DSH_BLACKPIG_FILE_CLAIM_TTL_MS` 覆盖）。
- **失败取向**：守卫自身任何异常一律放行 + `logger.warn`，绝不当单点故障；放行时 `return await next()` 交回下游原值，不合成任何 intent（不改变宿主「无条件覆盖」语义）。

**文件守卫自身的三个边界**（本版机制的完整七条见上一节）：

1. **shell 写入不拦**：`pwsh` / `bash` / `run_code` 写文件绕过 `ctx.fs`，守卫拦不到（宿主原生策略同一条边界）。
2. **`fs-observation-policy` 启用后失效**：它占同一 waterfall 且先截断则守卫完全失效；`--dump-config` 里该行 `disabled` 不再是 `true` 就要重测本守卫。
3. **仅同进程内生效**：占用表在 `globalThis[Symbol.for('dsh-blackpig-mode:file-claims:v1')]`，不落盘、不跨进程，两个 DSH 实例之间不共享。

**验证**：`dsh-verify` **PASS + exit 0**（未盖基线）；离线端到端四条判据（c1 后写被拒 / c2 冲突期间先写不丢 / c3 文案带可执行持有者身份 / c4 释放后重试成功）**全中**。此后在同一版本上又补做了**离线黑猪会话**端到端，四条同样全过（后写者被拒 / 文件未被覆盖 / 文案含持有者 id / 前者结束后重试成功）：**原先「离线 HOME 构造不出黑猪 preset 会话」的结论已被这次补测推翻，以补测为准。**

## 2026-11-26 v1.1.0 **再次原地覆盖**（版本号不变）：探针缺 `signal` = BUG1 真因

> **版本号仍是 1.1.0**，**不建新 tag**。`gh release upload v1.1.0 --clobber` 覆盖同一资产，
> `package.json` 的 `version` 未动。上一节（2026-11-25）的记录保持原文不删，本节是它的**修正**。

### BUG1 真因：`startActivation()` 的 spec 少了必填的 `signal`

- **上一版为什么没修好**：2026-11-25 那版修的是「等」——把 `await activation.result` 改成等
  `activation.result.promise`。但探针**在创建阶段就抛了**，`activation` 根本没拿到，那条等待代码
  一次都没执行到。当时的离线 mock 没复刻宿主对 `signal` 的硬校验，所以 mock 显示「修好了」。
- **根因**：`subagents.startActivation(spec)` 的 `spec.signal` 是**必填**。宿主
  `SubagentActivationSpec` 的 `signal` 缺失时，`manager.trackStartup()` 第一句
  `signal.throwIfAborted()`（`dsh-subagent/lib/manager.js:642`）直接抛 **TypeError**
  （`Cannot read properties of undefined (reading 'throwIfAborted')`）。该异常被 `liveCapture()` 的
  `try/catch` 吞成一条 warn，`liveCapture()` 返回 `null` ⇒ 每个模式都退回 `tools.view()` 注册面并标
  `~reg` ⇒ **9 个模式全员 `~reg`，表现为静默回退，日志里只有一条不显眼的 warn**。
- **对照组**：`delegate` 路径（`blackpig-roster.mjs` 的 `:1311`）一直传 `signal: exec?.signal`，
  所以**派活正常、只有探针挂**——这也是为什么之前容易误判成「等待逻辑坏了」。
- **修法**：`collectLive()` 调用点补 `signal: exec?.signal`；探针 `startActivation` 的 spec 补
  `signal: options.signal`。
- **离线 harness 复现/验证**（`%TEMP%\bp-harness\harness.cjs`，忠实复刻
  `spec.signal.throwIfAborted()` 与 `activation.result` 的 resolver 对象形态）：
  ```
  修前（生产包 71087 B）：~reg = 9 ; startActivation 抛 TypeError → 全部退回注册面
  修后（本版 72198 B）  ：~reg = 0 ; startActivation 调用 8 次全成功 ; 缓存写满 1844 B
  二次调用              ：0 次探针（走缓存），4 ms
  ```

### 附带修复：`listDescendants()` 必须传 `rootSessionId`

- **根因**：宿主签名是 `listDescendants(rootSessionId, signal)`（`dsh-subagent/lib/types/list-children.js`），
  原来**无参调用** ⇒ 每次都抛 `SUBAGENT_CONTROL_SESSION_STORE_UNAVAILABLE`，被 `catch` 吞掉。
  后果不是名册坏掉（还有派探针兜底），而是「免费回看已结束子会话」这条路径**等于不存在**，
  每次都得白派一个探针。
- **修法**：`latestChildCapture()` 改为 `listDescendants(rootId)`，`rootId` 取 `parent?.id`；
  `rootId` 为空时直接返回 `null`（不再发无参调用去撞异常）。

### 其它

- `verify.ps1` 字节表同步：`blackpig-roster.mjs` 71087 → **72198**。
- 包内 `README.md` / `CHANGELOG.md` 同步（`~reg` 三级取数章节补两条 ⚠️ 修复说明）。
- 三处修复**只动 `blackpig-roster.mjs`**；`inject` 仍是 `['tools', 'subagents', 'agentPresets']`，
  `package.json` 的 `version` 仍是 `1.1.0`，`files[]` 仍是 11 项。

## 2026-11-25 v1.1.0 **原地覆盖**（版本号不变）：修两个实测 bug

> **版本号 1.1.0 保持不变**，未建新 tag。按用户裁定「版本号更新用户说了算，不说就默认覆盖」
> 与纪律「原地覆盖当前版本」，用 `gh release upload v1.1.0 --clobber` 覆盖 v1.1.0 的 Release 资产。
> （同日更早那次 1.1.0 发布保持原文不删，见下一节；本节是它的**修补覆盖**。）

### BUG1（致命）：`list: true` 里所有非 ptc 模式全部 `~reg`，实测路径全挂

- **现象**：9 个模式全部退到注册面并标 `~reg`；ptc 正常（它走执行器特判、不实测）。
- **根因**：`liveCapture()` 里写的是 `await activation.result`。宿主 `subagents.startActivation()`
  返回的 `activation.result` 是 `Promise.withResolvers()` 的 **resolver 对象**
  （`{ promise, resolve, reject }`），**不是 thenable** —— `await` 一个普通对象会在 **0 ms** 内返回
  （实测 `typeof result = object` / `result.then = undefined` / `elapsed = 0`）。
  后果：探针子会话**刚创建、还没发出任何请求**，紧接着 `readRealTools()` 读请求头拿到「没有请求头」
  → 返回 `null` → 每个模式都退回注册面并标 `~reg`。
  宿主真正暴露的等待入口是 `activation.result.promise`（`dsh-subagent/lib/index.js:2211`）。
- **修法**：新增模块级 `awaitActivation(activation)`，兼容三种形态（thenable / `{ promise }` / 都没有），
  `liveCapture()` 改为 `await awaitActivation(activation)`。**没有**把 `inject` 加任何服务。
- **实测对照**（同样复刻宿主 resolver 对象形态，子会话 300 ms 后才写出请求头）：
  ```
  BEFORE  - standard: [001-003] ~reg            ptc 两行    elapsed 1ms   （根本没等）
  AFTER   - standard: [001-004]                 ptc 一行    elapsed 314ms （真的等了）
  ```

### BUG2：`list: true` 里 ptc 输出两行

- **根因**：`renderRows()` 先**无条件** push 一条 `- ptc: [058] | s[…]`，随后 `if (row.source === 'executor')`
  又 push 一条 `- ptc: [058] — <说明…>`，同一个模式出现两次。
- **修法**：执行器分支**接管**这一行——编号 + 技能 + 说明写在同一行（`- ptc: [NNN] | s[…] — 说明`），
  说明续行仍缩进两格；非执行器行保持原样。

### 其它

- `verify.ps1` 字节表同步：`blackpig-roster.mjs` 68514 → **71087**。
- 包内 `README.md` 同步名册章节（实测行为、`~reg` 含义、ptc 单行）。
- 两处修复都**只动 `blackpig-roster.mjs`**；`inject` 仍是 `['tools', 'subagents', 'agentPresets']`。

## 2026-11-25 v1.1.0：名册显示**真实工具面**（不再拿注册面冒充）

> 版本号 **1.0.10 → 1.1.0**（`package.json` 的 `version` 已 bump）。

- **根因**：`subagent_preset({ list: true })` 的工具区间取自 `tools.view(scope).visible` —— 那是该 scope 下**已注册**的工具集，不等于模型实际下发的工具表。executor 类模式最典型：`ptc` 注册了整套被代理的工具，模型真正能直接调的只有 `run_code`，名册却把整套都列了出来。
- **改为实测值**：新增 `readRealTools(ctx, childId)`，数据链 `sessionQuery.readSession(childId)` → 折叠 `request/header` 事件 → `header.tools`（= 模型当时看到的真表）。新建会话没有请求头时返回 `null`，任何异常也 `null`，绝不把「读不到」当成「零个工具」。
- **折叠实现放在本包内**（`foldLastRequestHeader()`）：**没有** `import { foldRequestHeader } from '@deepseek-ai/dsh-session'`。2026-11-25 实测该裸包在本部署两个解析根下都 `ERR_MODULE_NOT_FOUND`（profile 的 `node_modules\@deepseek-ai` 只有 `cosmokit` / `schemastery`，宿主包在 `app.asar` 里），ESM 静态 import 在装载期解析失败会让整个 `blackpig-roster` 起不来、工具与 `delegate` 一起消失。折叠判据与上游等价：遍历事件取**最后一条** `request/header` 的 `data.header`。
- **ptc 特判**：挂载了 `@deepseek-ai/dsh-tool-executor-ptc` 的模式（本部署即 `ptc`）固定返回 `['run_code']`，**不实测、不缓存**；名册在该行下面另出一段 5 行说明（Programmatic Tool Calling / 什么时候用 / 只有 `run_code` 可直接调）。说明行里的编号由全局首现发号自动产生，不硬编码。
- **首次实测 + 被动采集 + `~reg` 回退**（三级取数）：
  1. ptc 执行器 → `run_code`（`source: executor`）；
  2. 缓存命中 → 用缓存值（`source: captured`）；
  3. 缓存未命中 → 先回看该 preset **已结束**、且比缓存新的子会话（免费采样），没有才当场派一个极短子代理（`reply OK`，**等它跑完**、不设超时）再读请求头；成功即写缓存（`source: captured`）。
  实测拿不到时退回 `tools.view()` 的注册面并标 `source: registered`，渲染成编号后带 ` ~reg`：那些编号是「注册了」而不是「模型真能直接调」，不许伪装成实测值。
- **被动采集**：`delegate` 成功路径把 `{ presetId → childId }` 记进缓存（**只记 childId，不覆盖已有 `tools` / `capturedAt`**），下次 `list: true` 就能回看该子会话刷新工具表，省掉再派探针。
- **缓存文件**：路径优先取 `config.toolsCachePath`（`cordis.patch.yml` 可配）；未配置时由**本次进程的 `DSH_HOME`** 推出 `${DSH_HOME}/profiles/desktop/preset-tools-cache.json`（`DSH_HOME` 未设置则退 `homedir()/.dsh`，与 `dsh-home-paths` 的 `defaultDshHome()` 同口径）。**代码里不写死 `~` 或任何机器路径**：`fs.readText` 会经 `expandHomePrefix()` → `os.homedir()` 展开，而 `homedir()` 只看 USERPROFILE、与 `DSH_HOME` 无关 ⇒ 隔离实例（临时 `DSH_HOME`）会把缓存写进生产 profile，多 HOME 互踩。结构：`{ "version": 1, "presets": { "<id>": { "tools": [...], "capturedAt": <epochMs>, "childId": "..." } } }`。读失败 / 不存在 / 结构不符 → 空表、不抛；写失败只 `warnOnce` 一次，绝不阻塞名册；写入意图按 `fs.stat()` 的结果分三支：文件存在且 `FsInfo.version` 可用 → `{ kind: 'replaceIfVersion', version }`（版本令牌**只能**来自 `stat()`，宿主契约明写 `MUST NOT interpret this token`，不许自己造）；文件不存在 → `{ kind: 'createIfAbsent' }`；create 撞上已存在 → 重读拿版本再替换。任何写失败（含 `FS_STALE_VERSION`）只 warn 一次，名册不受影响。
- **`inject` 未动**：仍是 `['tools', 'subagents', 'agentPresets']`。`sessionQuery` / `fs` / `skills` / `workingDirectory` 一律用 `ctx.get()` 按需取，取不到就降级 —— 往 `inject` 里加拿不到的服务会让整个插件静默失活。
- **已知限制**：
  - 实测要**真的派一个子代理并等它跑完**（用户要求不设超时），首次 `list: true` 因此会慢，并消耗一次极小子会话；缓存命中后只剩回看（无新建会话）。
  - 工具表只会**事后刷新**：某模式升级了插件、但缓存的 `capturedAt` 比新会话还新时，回看会跳过它，仍显示旧表，直到该子会话比缓存更新或缓存被删。想强制重测就删缓存文件。
  - 缓存按 preset id 存，**不区分 DSH 版本**；宿主升级后工具面可能变，删缓存即可重测。
  - 取不到插件表（`agentPresets.plugins()` 不可用）时，ptc 只能按 `row.id === 'ptc'` 兜底判据识别；其他 executor 类模式会被当成普通模式实测。
  - 回看依赖 `subagents.listDescendants()` 与行上的 `agentPreset` / `createdAt` 字段；字段缺失时只是少一次免费采样，不影响当场实测。
  - 缓存路径默认按 `DSH_HOME` 推导，但**profile 目录名仍写死 `desktop`**：非 desktop profile 的部署要显式配 `config.toolsCachePath`，否则多个 profile 会共用同一份缓存（只是缓存，最坏是互相加速、不会损坏）。
- **打包（缺陷已定位，脚本未改）**：`tools/build-blackpig-tgz.mjs` 的 `walk()` 收 staging 下的**全部**条目，**不读 `package.json` 的 `files[]`、也不过掉点文件**。拿仓库根当 `--staging .` 打，条目数 **278**、其中 `.git` 占 **264**（含 `.git/COMMIT_EDITMSG`）= 2 MB 级 tgz。⇒ 打 1.1.0 的包**必须**先建干净 staging（只拷 `files[]` 的 11 个文件、不递归、不含 `.git`），再从 staging 打；打完用 `tar -tzf | grep -c '^\.git/'` 应为 **0**。
- `verify.ps1` 期望字节同步：`blackpig-roster.mjs` 46944 → **68514**（初版 64274，含本轮三个缺陷修复）、`package.json` 709 → **708**（BOM 保留）。

## 2026-11-24 追加（版本号不 bump，仍 1.0.10）：可控工具描述保守精简

- 只精简黑猪自注册的 4 个工具描述，防误用语义全保留：`subagent_preset` 963→895 B（保留先 list:true、按能力区间选、reuseId/fresh 判据原文不动）、`send_to_subagent` 1064→651 B（保留 messageId 只证明入队、interruptVerified=false、下一轮投递）、`stop_subagent` 634→483 B（保留 send_to_subagent 先请求 interrupt）、`file_info` 846→541 B（保留 list:true 与 200 条/8192 B 上限）。
- 合计省 **937 B ≈234 token**；宿主工具描述零改动。`verify.ps1` 期望字节同步（roster 46944 / subtalk 57920 / file-info 39726，BOM 已补回）。

## 2026-11-24 追加（版本号不 bump，仍 1.0.10）：删除 wait_agent

- **从大脑工具面删除 `wait_agent`**：`guard-v10.mjs` 的 `DEFAULT_KEEP`/`TRIM_EXEMPT_TOOLS`/`TEAM_ONLY_TOOLS` 各删一处；该工具只等自己收件箱输入、无 target、不能替代完成通知，属误导面。`DEFAULT_KEEP` 21 名（删前 22）、扣 extraDeny 后可用 19（删前 20）。
- **清理死提示**：guard 轮询闸门的 team 分支不再说「要等队友就调用一次 wait_agent」，改为等结算通知自动到；`blackpig-roster.mjs` 派活回执、`subtalk.mjs` stop 回执删 wait_agent 误导线；人格（cordis.patch.yml:80）那条禁令改为通用表述「结算通知自动唤醒、派出即报即停」。`compat.mjs` 里的 wait_agent 仅作宿主版本探测参考（不作判据），保留。README 工具计数同步。

## 2026-11-24 追加（版本号不 bump，仍 1.0.10）：可续 worker 硬判据 + 锚点注入下架

- **`subagent_preset` 复用硬判据**：存在 `mode==='continuable'` 的直接子会话时，`delegate` 要求显式二选一——`reuseId`（冷恢复，`compat.callSendMessage`，不新建）或 `fresh:true`（新开）；都不传 → `reusable-worker-exists` + ≤3 候选（仅拒时回，正常路径零新增 token）。名册走 durable catalog 投影，不进每轮上下文；不判 desc 相似。schema +`reuseId`/+`fresh`（4→6 参数，工具定义 ≈+705 B ≈176 token）。
- **锚点注入层下架**：删除 `blackpig-anchor.mjs` 与 `cordis.patch.yml` 挂载行，L2/L3/L3+ 每轮/周期机器注入全部停止；保留 L1 静态人格句 `**Reuse by default.**`。`package.json files[]` 去该文件，`verify.ps1` 期望表/布局判据同步（section-mute 未动）。
- 验证：`dsh-verify` 改前改后均 PASS/exit 0（零差异）；包内 `verify.ps1` 0/5–5/5 全 OK、exit 0。

## 1.0.10（2026-11-23～2026-11-24 原地覆盖；版本号字符串不变，仍是 1.0.10）

> 本节记的是**同一个版本号下的原地覆盖**：`package.json` 的 `version` 保持 `1.0.10`，
> 只重打 tgz 并覆盖 GitHub Release `v1.0.10` 的资产，不产生 1.0.11。
> 判断装机版本仍看 `package.json` 的 `version` + 本节日期。

### 2026-11-24 r6（删净基准测试残留；名册完全 live）

> 同一版本号 `1.0.10` 下原地覆盖；**版本号不 bump**。

- **删除 caps 兜底整条链**：`defaults/preset-caps.json`、`docs/preset-bench.md`、`CAPS_FILE_NAME` / `CAPS_DEFAULTS_RELATIVE` / `loadPresetCaps` / `validateV3` / `readCapsCandidate` / `rowsFromCaps`，以及 `preset-caps-invalid` / `preset-caps-missing` 两个错误分支。
- **名册只走 live**：`agentPresets.acquireScope` 或 `tools.view` 缺失时直接渲染一句 `live roster unavailable: agentPresets.acquireScope is missing`（带 `degraded: ['live-roster-unavailable']`），**不再读任何文件**。
- **取不到的模式**：行显示 `- <id>: — [unknown]`；`[snapshot]` 回填与标记删除。
- 连带：`package.json` `files[]` 12 项、包 **14 文件 / 0 目录 / 14 打包条目**；`verify.ps1` 删两行期望值、`skipSizeCheck` 去掉 `docs/preset-bench.md`；README 里 caps 段落改为「不依赖基准快照」。
- **死物清理**：`guard-v10.mjs` 删 `spawn_teammate`（三张表 + `TEAMMATE_FORBIDDEN_TOOL` + 队友摘除分支）；删 `index.mjs` 及 `package.json` 的 `main` 与 `exports["."]`（保留 `"./*"` 子路径映射）；清掉 roster 的 caps 注释、guard 的旧人格模块/currentTurn 历史注释、compat/subtalk 的旧子会话列举接口注释。
- 未动用户文件 `~/.dsh/blackpig-preset-caps.json`（已另备份；确认后再删）。

### 2026-11-24 r4（技能编号 S-Num-A）

> 同一版本号 `1.0.10` 下原地覆盖；**版本号不 bump**。

- **技能编号**：名册新增 `Skill index (NN):` 段（`[s01] …`，首现序 = 模式顺序 × 每模式 `skills.list()` 顺序，约 100 字符折行）；
  模式行改为「工具区间在前、技能区间在后」：`- standard: [001-057] | s[01-07]`。
- **删除** `skills:` 行及其 `only in` 子句、重复名单（归属由模式行的 `s[…]` 表达）。
- caps 兜底（无 live 技能）时省略 `Skill index` 与模式行 `s[…]`，不留空占位。
- 真实数据实测：整块 5,174 B → **4,839 B（−335 B，−6.47%）**；`blackpig-roster.mjs` 50,617 B。

### 2026-11-24 r3（索引命名空间折叠 + P4 人格压缩）

> 同一版本号 `1.0.10` 下原地覆盖；**版本号不 bump**。

- **索引折叠（A）**：`renderRows` 的全局索引把连续同 server 的 `mcp__<server>__<tool>` 折成组头
  `mcp__<server>__: ` + 组内 `[NNN] <tool>,`（去掉每项重复的 server 前缀）；编号与模式行完全不变。
  收益：r2 实测规模下索引块 4,395 B → 3,177 B（−1,218 B）；单 server 仅 1 个工具时不折叠。
- **P4 压缩（C①）**：persona 第 4 段（`**Every brief stands alone.**`）由 1,746 B 压到 **1,594 B**；
  段数仍 **9**；`based on your findings, fix it` / `Ask for the answer, not the file` / `spend it sparingly`
  / `DELEGATED_CALLER` / `childSessionId` 全部保留。`cordis.patch.yml` 35,030 B。

### 2026-11-24 阶段 1–5（人格/描述压缩、`ls` 并入、名册实时派生、段遮蔽）

> 同一版本号 `1.0.10` 下的原地改动；**版本号不 bump**。

- **人格（阶段 1）**：`persona.prefix` 仍是 **9 段**，删/压 14 处（P1/P4/P5/P6/P8/P9），新增「上下文纪律」一节；判据只认段数 9 与逐条断言。
- **工具描述压缩（阶段 2）**：上线口径 `send_to_subagent` 2,262→**1,854** B、`stop_subagent` 1,105→**923** B、`subagent_preset` 1,395→**1,197** B。
- **`ls` 并入 `file_info`（阶段 3）**：工具面 **16→15**；`file_info` 新增 `list?: boolean`（列直接子条目，200 条 / 8192 B 硬顶，永不递归），`ls-tool.mjs` 删除。
- **名册改为实时派生（阶段 4）**：`list: true` 优先走 `agentPresets.acquireScope` + `tools.view` + `skills.list`；接口缺失才回退 `preset-caps.json`；每模式只列编号区间（不再有 `(N tools)` / suitable 两行），新增 `skills:` 行；取不到的模式保留行并标 `[snapshot]` / `[unknown]`。
- **新增 `section-mute.mjs`（阶段 5）**：在 preset scope 注册空文本段遮蔽 `harness:source`（10,000）与 `app:web-surface`（10,100）；宿主 `renderPrompt` 丢弃空文本段，故不进 prompt。

### 2026-11-23 最终修订（9 段人格 + 四处回执/判据订正 + preset-bench 通用化）

**人格精简**：`cordis.patch.yml` 的 `persona.prefix` 由 17 段合并为 **9 段**——同类断言归段
（身份/只读、唯一出口/第三方、按能力选模式、brief/报告/产物、复用/finished、启动/批量、
钱与困惑、路径被堵/工具失败委派、参数/树边界），删去宿主已声明与不影响行为的冗词，
所有关键断言逐条保留。`timeout backstop` / 具体分钟数等瞬时判据一律不在人格内。
段落判据只认「段数 = 9」与逐条断言，不认任何字节数当现状。

**四处订正**（都按通用契约，不写本机值）：
- `guard-v10.mjs` 的 `teamAvailable()` 只认 `team_task_create` 一个团队能力标志物——
  `wait_agent` 由宿主无条件注册、`spawn_teammate` 在 rc.5 已不存在，用整张清单求 any
  会让无团队部署误判成 teamMode 恒真、solo 文案不可达。
- `subtalk.mjs` 的 `send_to_subagent` 描述改为「同树任意成员互发」；回执 reason 增
  `finished`（COLD RESUME）与 `unknown`（目标未查成）两支——`ok:true` + `messageId`
  只证明宿主接纳，不证明到达预期 worker，绝不重发确认。
- `blackpig-roster.mjs` 派活回执改为：`send_to_subagent` 收 `agent_id`，也收 agent 名字
  或 unambiguous id prefix（不写死前缀长度阈值，判据在 `compat.mjs` 常量里）。
- `compat.mjs` 的 `targetOf()` 报错改为完整 childSessionId 的裸 `<uuid>` 与
  `session-<uuid>` 两种形态都接受（与文件内已有判据一致）。

**preset-bench 通用化**：包内 `docs/preset-bench.md` 换用去掉本机瞬时值的新版；
`README.md` 的 `preset-caps.json` 描述不再写死字节数。

**打包/校验**：`tools\build-blackpig-tgz.mjs` 打带 `package/` 前缀的 tgz，
`verify-entry-files.mjs` 判入口落盘；`verify.ps1` 期望表同步所有改动文件字节。

### 2026-11-23 修订（C-1 人格 + 摘 `working_directory`）

**修订 1：人格 18 段 → 17 段（`cordis.patch.yml`）**

- **删 P11 的「超时兜底 5/15 分钟」整句**：那段超时数字属于宿主超时策略该管的事，
  写进人格只会让模型对「超时多久算异常」另立一套判据。
- **P18「有状态任务保持模式」并入 P09「默认复用」**：两段讲的是同一件事的两半
  （复用已有 worker / 别中途换模式），分成两段反而让「什么时候该换」和「换了会怎样」
  拆在两个地方。合并后仍在同一段里，判据一条不少。
- 当轮实测（历史值，之后的精简见本文件「最终修订」节）：人格正文 **18 段 → 17 段**；
  `cordis.patch.yml` 该轮由 35,420 B 降至 34,748 B（−672）。段落从 L70 起、正文至 L102、
  L103 空行、L104 起 `- id: agent-instructions`。
- 判据（新措辞必须在、旧措辞必须不在）：`timeout backstop` 全程 **0 命中**；
  `stateful or interactive` **1 命中**（并入 P09 后仍保留该句）。

**修订 2：`guard-v10.mjs` 的 `DEFAULT_KEEP` 摘掉 `working_directory`**

- **为什么摘**：协调者持有 `working_directory` 就能自己换工作目录，等于给「只判断、
  不动手」的大脑开了一个能影响**后续所有派活相对路径**的口子——它换一次，
  队友的默认 cwd 与它的判断基准就错位了。
- **摘后行为**：协调者不再能自己 `cd`；**相对路径基准固定为会话创建目录**，
  绝对路径完全不受影响（`file_info` / `ls` / `read_image` 传绝对路径照样能用）。
- **只动保留集，不动裁剪豁免表**：`:574` 的 `TRIM_EXEMPT_TOOLS` 里那行 `working_directory`
  **保留**（同 `job_kill` 先例——那是「结果太小不需要裁剪」的表，与「大脑能持有什么」
  是两套语义；留着它只影响裁剪，不还给大脑任何工具）。
- 实测：`DEFAULT_KEEP` **25 名 → 24 名**；`guard-v10.mjs` **197,330 → 197,307 B**（−23）。
  全文件 `working_directory` 剩余命中 **1 处**（`:573`，即上面的裁剪豁免表）；
  `node --check guard-v10.mjs` exit 0。

**修订 3：README 的保留集数字同步**

- `DEFAULT_KEEP` **28 → 24** 名；扣掉 `extraDeny: [subagent, subagent_fork]` 后可**用 22 个**
  （原 26）。旧文那句「后台任务 3 个（`job_list` / `job_output` / `job_kill`）」**删除**
  ——这三个 v1.0.10 首发时已不在保留集，写在那里是把历史值当现状。
- `verify.ps1` 内置期望表跟着改：`guard-v10.mjs` 197330 → **197307**；
  `cordis.patch.yml` 期望值本就是 `0`（不参与字节校验），**无需变更**；
  `package.json` 981 不变（版本号没动）。

**修订 4：这次覆盖顺带钉死打包方式**

- 新 tgz 用 `tools\build-blackpig-tgz.mjs` 打，条目一律带 `package/` 前缀
  （`package/lib/client.js` / `package/defaults/preset-caps.json` / `package/docs/preset-bench.md`），
  包根无裸 `client.js` 这类摊平指纹。装完仍须跑一次
  `tools\dsh-backup\verify-entry-files.mjs` 作双保险。

## 1.0.9 (2026-11-19)

> **本版本号是当前唯一在装的版本，且**不随修复 bump**。用户明确要求「别搞这么多版本」，
> 所以 1.0.9 之后的所有修复都合进 1.0.9 这一节（下面的「修订」段落按时间追加），
> 不再产生 1.0.10 / 1.0.11 之类的小版本号。**判断装机版本请看 `package.json` 的
> `version` 字段 + 本节最新修订日期，不要看 `patches\` 里 tgz 的文件名。**
> 文件名 `dsh-blackpig-mode-1.0.9.tgz` 会被**原地覆盖**（旧件另存
> `.bak-20261119-1.0.10`）。

### 2026-11-19 修订（装机后长会话验收实测暴露的三处缺陷）

这一轮修的是 1.0.9 装机后**长会话真实调用**暴露的问题，不是代码写错而是「回执与报错没把话说全」。

**修订 1：前缀解析回执不回显解析结果（缺陷 1）**

- **症状**（session-5c60e4d6 实测）：传 `{"agent_id": "0587566b"}` 成功，回执原文是
  `message accepted into the inbox of subagent 0587566b | messageId=… | targetState=finished`
  —— 回显的是**输入值**，**没有任何地方显示它解析到了完整 id**
  `0587566b-e451-47be-b3d6-2510e2cc96b9`。发错 worker 时无从判断解析对不对。
- **根因**：宿主 `sendMessage` 只回 `messageId`，回执正文由本包 `render()` 拼；旧 render 直接
  回显 `targetOf(args)`（= 输入值），解析结论只活在 `resolved.id` 里，没有进正文。
- **修法**：`compat.mjs` 新增 `resolutionNote(how, from, to, source)` —— **只在真的发生了转换时**
  产出说明（`id-prefix` / `resolveName`），`full-id` 与 `known-id` 直通返回 `undefined`
  （不制造噪音）。`resolveTargetId()` 的返回值新增 `note` 字段，`callSendMessage()` 把它带进
  结构化结果（`note` / `requested`），`subtalk.mjs` 的 render 把 `resolvedNote` 摊平进正文：
  `(resolved "0587566b" → 0587566b-e451-47be-b3d6-2510e2cc96b9 via durable child catalog id-prefix match @ sessionQuery.subagentCatalog)`。
  **宿主文本一个字没改**，只是本包在正文里补了这一段。

**修订 2：0 命中时没有列出相似候选（缺陷 2）**

- **症状**（实测传 `zzzzzzzz`）：报错末尾只有
  `… durable child catalog id-prefix match via sessionQuery.subagentCatalog → 0 candidate(s)`，
  设计稿承诺的「0 命中按最长公共前缀给近似候选」**一条都没给**。
- **根因**：`similarCandidates()` 里那行 `.filter((entry) => entry.score > 0)` ——
  `zzzzzzzz` 与任何 UUID 首字符都不共享 ⇒ 名册 409 条**全部被滤掉** ⇒ 返回空数组 ⇒
  `candidateNote` 整段为空。**名册越大反而越给不出候选**，与设计意图正好相反。
- **修法**：去掉 `score > 0` 过滤，名册非空就一定给前 3；同分（真实 409 条名册里全部同分 0）
  按 **`createdAt` 降序（最近派出的排前面）** 再按 id 升序（保证稳定）。候选文案统一为
  `"name" = <完整 id> [mode]`（`candidateText()`）—— **名字 + 完整 id + mode** 三样齐全，
  模型能直接判断「这条还能不能续」。名册读不到时正文明确写 `catalog unavailable`，
  与「名册为空」（`… is EMPTY`）是两种可区分的结果，不假装有候选。

**修订 3：`readCallerChildCatalog` 的过滤规则写进注释（409 条名册查证结论）**

- **实测**（session-24720769，758+ turn）：`subagentCatalog` 投影 **411 条、全部
  `parentSession` 指向该根会话、全部 `delegationDepth=1`、全部 `mode=continuable`**；
  410/410 有对应磁盘会话目录、`session-trash` 命中 0、无一孙子会话自带 catalog。
  ⇒ **409 是真实的 409 个直接子会话，不是混入了孙代理 / 别的父会话 / trash 残留**。
  投影本身按父会话分区（`subagent/catalog` 事件只 append 到 parent），无需再加语义过滤。
- **结论**：函数保持「只做形状清洗」（丢坏行 / 去重 / 保留 external 与 one-shot），
  并把这条判据与实测数字写进函数注释，避免下次有人以为需要按 `mode` 过滤。
  顺带：行对象补 `label` / `createdAt` / `activity` 三个已经能读到的字段（候选排序与诊断要用）。

### 修复：8 位 childId 前缀容错实测不生效（缺陷 A）

- **根因**：宿主 `resolveName()` 对**不含 "/"** 的名字有一个回退分支——树内查不到名字时**原样返回输入**（`dsh-subagent/lib/index.js:3072-3079` 的 `return brandString(name)`）。8 位前缀（如 `ed43bb07`）恰好匹配宿主名字字符集 `[a-z][a-z0-9-]{0,31}`，于是 `compat.resolveTargetId()` 在第 2 级就把回弹值当解析成功的 id 返回，第 3 级前缀匹配**永远没机会跑**，原值被当全量 id 交给服务层，冷恢复时报 `subagent "ed43bb07" is unavailable`（宿主 NOT_RESUMABLE，`:2256/2300`）。实测：L78 传 `"agent_id":"ed43bb07"` → L79 报错；L85 换完整 UUID → L86 成功。
- **修法**（`compat.mjs` `resolveTargetId`）：宿主 resolveName 返回值**与输入原样相同**时不可采信（不区分「名字真叫这个」与「没查到回弹」——现实中名字是 ≤32 位小写连字符、id 是 36 位 UUID，自指情况不存在），落到第 3 级前缀匹配；真解析（返回 id ≠ 输入）直通不受影响。
- **报错自纠正增强**：`unresolvedTargetError` 现列出**调用方可见名册里前缀最像的候选**（最多 3 个完整 id 原文），模型可直接复制正确写法；双参不一致报错同样给出各值语义（1.0.8 已有，保留）。

### 修复：L2 失败判据对 completed 结算失灵（缺陷 B）

- **实测**：4 条 subagent-settled 全部 `stopReason=completed`，其中探针子代理读不存在文件、正文含 `Error: cannot read … not found`，但 v1.0.8 的 `SETTLEMENT_FAILURE_RE` 只认显式失败变体（failed/was stopped/ran out of room/declined/ended abnormally）→ 全部漏判 → L2 窗口从未开启。
- **修法**（`blackpig-anchor.mjs`）：两层判据——第 1 层保留原显式失败变体；第 2 层新增「completed 结算 + 同块正文内行首级失败证据」（`Error:`/`ERROR:` 行首（m 标志）、宿主级失败词（is unavailable/not resumable，仅结算消息本体）、中文失败回显（命令失败 / exit code: 非零））。
- **误报防护**：证据必须与结算首句在**同一块正文**内；`Error:` 只认行首（句中引用不命中）；普通用户消息里的 Error 不触发（必须先是结算首句形态）。已知残余误报面：子代理把以 `Error:` 开头的日志行作为证据完整引用——有意接受（那种情况多注一条 ~50 token 提醒远优于漏判后重开 worker 的重放成本）。
- 窗口行为不变：5 轮固定 R1→artifact→R1 循环铺满（触发轮 fresh + 后续 4 轮），成功冷恢复提前关窗。

### 修复：完整 UUID 被 1.0.9 自己的判据拒掉（完整 id 直通）

- **问题**：上一轮改动让**完整 UUID 在 resolveName 回弹后被拒**（`id === wanted` 且 `looksLikeIdPrefix` 为真 → 不采信），落到依赖已删 API 的前缀匹配 → 恒 `BLACKPIG_UNRESOLVED_TARGET`。1.0.8 明明可用的「传完整 childSessionId 冷恢复」全断。
- **修法**：新增**第 0 级**——目标本身是完整 36 位 UUID（裸形态 `/^[0-9a-f]{8}-…-[0-9a-f]{12}$/i` 或带 `session-` 前缀形态）时**直接采信原值**：不调 `isKnownId`、不调 `resolveName`、不查任何目录，返回 `how: 'full-id'`。

### 修复：目录读取改用当前版本真实存在的 API

- **根因**：`subagents.listChildren()` **在 DSH v0.2.1-rc.2 已被删除**（归档内 `dsh/docs/upgrade-guide/v0.2.1-rc.2/subagent-service-methods/guide.zh.md:13`）。于是前缀匹配与 `catalogHas()` 恒失败。
- **修法**：`readCallerChildCatalog(ctx, sub, sender, signal)` 单一读法 —— 主路径 `ctx.get('sessionQuery').observeSession(parentId, { signal }).projections?.values.subagentCatalog`（宿主 `listChildren` 自己的实现，`dsh-subagent/lib/index.js:2444-2455`；lease 用 `[Symbol.dispose]()` 释放），退路 `sub.listDescendants(sub.rootOf(sender).id, signal)`（`:3153`）按行上的 `parentId` 过滤直接子会话。**不再有第二条目录读法。**

### 诊断

- `tried` 只记**真正执行过**的来源（1.0.9 在调用前 push，没跑的项也进了报错）。
- `control API: old` 从面向用户的报错里**移除**（该字段不参与任何分支，只会把排查引向「宿主版本不对」）；三探针全失败时 `detectControlApi()` 返回 `CONTROL_API_UNDETERMINED`，原因进内部 warn 日志与 `error.controlApi` 字段。

### 单测（不依赖 DSH，`node` 直跑，对**生产文件**跑）

- 解析层 9/9 PASS：前缀解析 resolved 回显 / `full-id` 直通无噪音 / 0 命中列 ≤3 候选（名字+完整id+mode）/ 名册读不到写 `catalog unavailable` / 混合名册只留本父会话直接子会话 / 409 条名册复现（唯一命中 + 歧义拒绝 + 候选排序稳定）/ `tried` 只含已执行项 / `detectControlApi` 不谎报 old / 报错不含 `control API`。
- 端到端 4/4 PASS：走 `subtalk.mjs` 真实工具注册 → `execute` → `render`，断言**模型实际看到的正文**。

### 2026-11-19 二次修订：名册显示策略（`blackpig-anchor.mjs` L3+）

1.0.9 装机后长会话实测（session-24720769，403~415 个 worker）暴露旧名册注入的三个毛病：
只列 8 条、**按 id 字典序**取前 8（等于随机抽最早期派出的那几个）、**不标运行状态**
（只有 `[可冷恢复]`，看不出 running 还是 inactive）。本轮按 N 分档重做显示策略。

**1. 头部改成分区计数（两种档位都输出）**

```
现存 worker 名册已变化：共 19 个（running 10 / inactive 9 / 可冷恢复 19 个）。
```

- `running` / `inactive` 来自 `listDescendants()` 行上的 `activity`
  （`dsh-subagent/src/list-children.ts:124`）；`activity` 取不到时如实计入 `unknown`
  分区并在行上标 `unknown/…`，**不假装 running**。
- `可冷恢复` = `mode === 'continuable'` 的条数（与旧口径一致）。

**2. 列表改按 N 分档的混合制（不再是固定 8 条）**

| N（名册总行数） | 行为 |
|---|---|
| `N = 0` | **不注入**（空名册没有可提醒的内容，注一句「名册为空」只是噪音） |
| `1 ≤ N ≤ 20` | **全部列出**，不截断、不输出「另有 K 个」行 |
| `N > 20` | 只列**最近 8 个** + 截断行 |

- 排序键一律 `createdAt` **倒序**（最近的在前）。`createdAt` 只能从 `subagentCatalog`
  目录投影 join（`listDescendants` 在 `list-children.ts:121` 把它解构掉了），
  读法同 `compat.readCallerChildCatalog()` 的主路径；**取不到时退化为按 id 升序**并在
  代码注释里写明退化原因。
- 每条格式：`- agent-17 [inactive/可冷恢复]` / `- agent-4 [running]` —— 状态在前，
  一眼看出要不要冷恢复（`running` 的不挂模式尾缀，因为它直接 send 就行）。
- 截断行（仅 `N > 20`）：
  `（完整名册用 list_agents；另有 K 个未列出，其中可冷恢复 J 个）`。
  K = N − 8，J = 未列出部分里 `mode === 'continuable'` 的个数；`K = 0` 时不输出该行。

**3. 变化判据 key 改成含 activity**

旧 key = `[id, resumable]` 的 JSON。`running → inactive` 时 id 集合与 mode 都没变 ⇒ key 不变
⇒ **不重注**，而那恰恰是最该提醒的时刻（一个刚空出来的 worker 变成可复用候选）。
新 key = `SHA-1(JSON([id, activity, mode]))`（只在内存里比对，409 条名册下仍是 40 字符）。

**为什么小名册要全列（数据依据，见设计稿第十二节）**：session-24720769 全程只注入了
**8 次**名册（不是每轮），8 次列 8 条共 2,304 字符 ≈ 1,536 token（按 1.5 字符/token 粗估）；
若当初**全列**，8 次共 99,540 字符 ≈ 66,360 token（27.6 倍）。**但 27.6 倍乘的是一个很小的基数**
——正常会话（≤20 个 worker）全列一次 605 字符（≈207 token 细估 / ≈403 token 粗估），
一次性、不重复，与「完整名单有决策价值」相比完全划算；只有 400+ 条这种规模才必须截断。

**单测 13/13 PASS**（对真实文件跑，走真实 `apply()` → `agent/pre-step` 注册路径，
断言模型实际会看到的注入正文）：19 条全列 / 21 条只列 8 + 截断行含 `list_agents` /
20 条边界全列 / 416 条只列 8 / 空名册不注入 / `running→inactive` 必须重注 /
`activity` 缺失标 `unknown` / `createdAt` 缺失退化 / ≤8 条无截断行 / createdAt 倒序 /
无变化不重注 / listDescendants 抛错不假装空名册 / token 估算。

## 沿革（版本号变更史，不要据此判断装机版本）

- **1.0.9**：本文件当前的版本；2026-11-19 当天先发了 1.0.9，随后因回归紧急装过一版临时编号
  1.0.10（仅当日晚间存在数小时，**从未对外发布**），用户要求「别搞这么多版本」后，
  1.0.10 的全部修复**回并进 1.0.9**，版本号字符串改回 1.0.9，`patches\dsh-blackpig-mode-1.0.9.tgz`
  原地覆盖（旧件存为 `.bak-20261119-1.0.10`）。因此：**若看到 1.0.10 的 tgz/备份目录，
  那是历史上的临时件，内容与当前 1.0.9 等价或更旧，不要回滚到它。**
- **1.0.8**：`blackpig-anchor.mjs` 锚点提醒模块首次落地（L2/L3/L3+）。
- **1.0.9 首发**：缺陷 A/B 修复（resolveName 回弹判据放宽、L2 判据两层）。
