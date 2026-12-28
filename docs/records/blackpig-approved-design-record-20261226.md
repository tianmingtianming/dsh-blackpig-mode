# 黑猪模式现行设计与验收记录（blackpig-approved-design-record）

关键词：blackpig_start_task, blackpig_new_task_list 改名, blackpig_subagent_preset 删除, 跨文件旧名清理, 序号名册, 一次一个 worker, 全局模型池, 备注, token_limit, blackpig-budget.mjs, client.js 真实 Picker, input/cacheRead/cacheWrite/output, 80% 提醒, deadlineMs, reasoning_effort, report_mode 删除, TASK/INPUT/OUT, progress_update, basis/reason, close, 任务面板, coverage gate, 离线端到端, 仍需实现/验证 〔2026-12-26 改·事实〕

> 记录日期：2026-12-26。定位：**已批准目标与验收契约，不是已实现事实**。后续实现按本记录执行；本轮只修正本记录文件，不改源码、配置或 `verify.ps1`。 〔2026-12-26 改·事实〕

## 0. 口径（先看这节）

- 【已确认·契约】只表示用户已明确确认的目标口径，实现与验收按此执行；**不等于当前线上已实现**。本记录整体是**已批准目标**，不得当作已上线证据。 〔2026-12-26 改·事实〕
- 【现行·审计事实】只表示本轮对工作区 `dsh-blackpig-mode`（v1.2.7，HEAD `3404411`）源码 / 现有文档的审计基线，用来判断差距，不得当作目标已落地。 〔2026-12-26 改·事实〕
- 【待实现/待验证】见文末 §6；这些条目在实现和离线端到端验收前**不得**写成现行事实。 〔2026-12-26 改·事实〕

## 1. 工具生命周期与改名

【已确认·契约】

- `blackpig_start_task` 是 `blackpig_new_task_list` 的**正式改名**，同时是**新建任务 / 首次派活**的唯一入口；名字、参数集与回执以本契约为准，旧名 `blackpig_new_task_list` 随改名退出。 〔2026-12-26 改·事实〕
- **直接删除 `blackpig_subagent_preset`**（名称与工具一并退出，不留兼容别名）；旧名、旧文案以及 guard、verify、compat、file-guard、coverage-gate、watchdog 等跨文件引用必须同步清理，不得留下旧名或旧文案残留。 〔2026-12-26 改·事实〕
- 保留 `blackpig_query`（读名册 / 查询）、`blackpig_send_to_subagent`（续派 / 补证消息）、`blackpig_progress_update`（状态与结项）、`blackpig_stop_subagent`（停止 worker）。 〔2026-12-26 改·事实〕
- `blackpig_scope`、`blackpig_file_info` 等未被本契约点名的工具，其去留不在本次口径内；实现时按现行工具箱处理并在文档中注明，不得把它们写成已确认目标。 〔2026-12-26 改·事实〕
- 实现范围允许后续直接修改 `guard-v10.mjs`、`verify.ps1`、`check.ps1`、`compat.mjs`、`blackpig-file-guard.mjs`、`blackpig-coverage-gate.mjs`、`blackpig-watchdog.mjs`、`blackpig-roster.mjs`、`subtalk.mjs`、`blackpig-budget.mjs`、`client.js`、`cordis.patch.yml`、`README.md`、`CHANGELOG.md` 与相关 `docs/` 文档，以完成改名、删除 `blackpig_subagent_preset` 及旧名 / 旧文案清理。 〔2026-12-26 改·事实〕
- `token_limit` 的消费者是 `blackpig-budget.mjs`，必须纳入实现范围；`client.js` 也必须纳入实现范围，用于删除 basis/reason 面板并接入真实 Picker。 〔2026-12-26 改·事实〕

【现行·审计事实】

- v1.2.7 协调者工具面仍是 14 项：`ask_user_question`、`blackpig_file_info`、`blackpig_new_task_list`、`blackpig_progress_update`、`blackpig_query`、`blackpig_send_to_subagent`、`blackpig_stop_subagent`、`blackpig_subagent_preset` 等（`docs/blackpig-mode-tool-surface.md`:26-27）；派活唯一入口仍是 `blackpig_subagent_preset`（同文件 :35）。 〔2026-12-26 改·事实〕
- 源码注册名：`blackpig_subagent_preset`（`dsh-blackpig-mode/blackpig-roster.mjs`:179、:5445-5446）、`blackpig_query`（:190、:5620-5621）、`blackpig_send_to_subagent`（`subtalk.mjs`:165）、`blackpig_stop_subagent`（`subtalk.mjs`:168）、`blackpig_new_task_list`（`blackpig-task-list.mjs`:254）、`blackpig_progress_update`（:257）。 〔2026-12-26 改·事实〕
- `blackpig_start_task` 与 `token_limit` 在本轮对 `dsh-blackpig-mode\*.mjs`、`*.yml`、`client.js` 的 `Select-String` 中 **0 命中**；现行源码没有这两个名字，属于待实现目标，不是现行事实。`deadlineMs` 现已存在，但为可选参数（缺省 600000ms、低于 60000 抬高到 60000；`blackpig-roster.mjs`:5511-5517、`blackpig-task-list.mjs`:902、:907-909），超时扫描标 `timeout` 并从 pending 移除而不停止 worker；目标改为模型显式输入、无默认。 〔2026-12-26 改·事实〕

## 2. 序号名册

【已确认·契约】

- 名册由系统**按需自动注入**，大脑不再为取名册而必须另发查询调用；注入内容**只含序号 + 名称**两列，不带工具范围、技能范围、说明或能力等级。 〔2026-12-26 改·事实〕
- 序号是大脑引用 worker 模式 / 工具的稳定键；序号版本与上下文压缩后的重注入策略见 §6。 〔2026-12-26 改·事实〕

【现行·审计事实】

- 现行 `blackpig_query({})` 返回的是工具 / 技能索引 + 模式名册，含编号范围等多列信息（`README.md`:45、:51-53），渲染入口 `renderRows` 在 `dsh-blackpig-mode/blackpig-roster.mjs`:1213；它不是"只含序号 + 名称"的两列名册，也不是本轮契约所说的自动注入形态。 〔2026-12-26 改·事实〕

## 3. 调度与模型选择

【已确认·契约】

- **一次只派一个新 worker**：每次 `blackpig_start_task` 只启动一个 worker；需要第二个就再次发起，不在一次派活里并发多个。 〔2026-12-26 改·事实〕
- **模型多选是全局模型池**：界面多选若干模型，构成整个黑猪使用的模型池；**大脑每次派活从池中选择一个模型**，不是一次勾选多个模型同时派给一个 worker。 〔2026-12-26 改·事实〕
- **备注随模型全局保存，只作参考**：备注不进入校验、不拦截、不作为硬规则，只帮助大脑理解该模型适合什么。 〔2026-12-26 改·事实〕
- `reasoning_effort` **保留**：档位校验、用户上限与按实际模型取值的行为按现行口径继续成立，不因模型池设计而取消。 〔2026-12-26 改·事实〕
- **`report_mode` 从首次派活与 `blackpig_send_to_subagent` 的模型可见参数中删除**：首次报告不再要求该参数；需要补证时，由大脑直接通过普通 `blackpig_send_to_subagent` 消息要求补证。旧参数、枚举、必填 / 非法拒绝与自动追加的汇报指令一并退出。 〔2026-12-26 改·事实〕
- **`deadlineMs` 是模型显式输入，无默认值**：不得用隐含默认替大脑填截止时间；超时只提醒大脑，不自动停止 worker。 〔2026-12-26 改·事实〕
- brief 仍必须同时含 `TASK` / `INPUT` / `OUT` 三段。 〔2026-12-26 改·事实〕
- 复用推荐**保留现有筛选条件**（INPUT 路径相关性等判据不变）。 〔2026-12-26 改·事实〕

【现行·审计事实】

- 现行协调者允许并派多个子代理（`README.md`:37）；`blackpig_subagent_preset` 有 `report_mode` 必填校验（`blackpig-roster.mjs`:4244-4248；`subtalk.mjs`:1130），`report_mode` 不是可省参数；模型选择仍是根会话覆盖优先 + 每次派活单独 `reasoning_effort`（`README.md`:91）。本轮源码审计未找到全局模型池多选与备注持久化的已落地实现，按 §6.5 待实现处理。 〔2026-12-26 改·事实〕
- 原型 `blackpig-model-selection-mockup.html` 已画出"可多选"（:819）、备注占位「留句备注（给大脑参考，不是硬规则）」（:840）、「已选 N 个模型」（:925、:1032）——它是**静态交互原型**，不能当作已上线证据。 〔2026-12-26 改·事实〕
- 现行 brief 三段闸有记录（`docs/blackpig-six-dispatch-gates.md`:23、:74）；复用筛选判据见 `docs/blackpig-roster-dispatch-criteria.md`:82、:134-135（方向敏感、只搜父目录只提示不拦）。 〔2026-12-26 改·事实〕

## 4. 预算、token 与提醒

【已确认·契约】

- 每个 worker 的 `token_limit` 由大脑在派活时**显式输入**；不得用隐含默认替大脑填一个额度。该额度的消费者是 `blackpig-budget.mjs`，必须纳入实现范围。 〔2026-12-26 改·事实〕
- token 用量按 **input / cacheRead / cacheWrite / output** 四类分别统计（不用一个合并 total 代替四类）；**缓存 token（cacheRead / cacheWrite）必须计入**，不得漏计。 〔2026-12-26 改·事实〕
- 达到 **80%** 时提醒；提醒要覆盖双端（worker 与大脑），具体见 §6。 〔2026-12-26 改·事实〕
- **超限 / 超时只提醒大脑，不自动停止**：不自动中断 worker、不自动截断、不自动降级或杀掉进程。 〔2026-12-26 改·事实〕

【现行·审计事实】

- v1.2.6 / 1.2.7 已有软预算：默认 8 次模型调用 / 24 次工具调用，80% 只给**运行中的 worker** 一条一次的可撤回 runtime-context 提醒，绝不自动停止 / 截断 / 中断（`blackpig-budget.mjs`:6、:32；`README.md`:45、:57）；尚无 `token_limit` 显式额度参数（0 命中），本轮源码审计未见大脑端预算提醒实现。 〔2026-12-26 改·事实〕
- token 的四个来源键（`inputTokens` / `cacheReadTokens` / `cacheWriteTokens` / `outputTokens`）当前被 `tokenSumOfUsage` 识别后**合并成一个 total**（`blackpig-budget.mjs`:10、:219-231、:238-241），并非四类分别统计；该 total 仅用于展示（:274-277），不是显式额度。token 仅在 usage 可见时展示（`README.md`:57）。 〔2026-12-26 改·事实〕

## 5. 结项与任务面板

【已确认·契约】

- **删除 `basis` / `reason` 两个字段**：结项不再要求依据 / 理由文本。 〔2026-12-26 改·事实〕
- **删除可见的 `close`**：工具面不再暴露 `close` 控制参数 / 入口；任务状态由 `blackpig_progress_update` 结项。 〔2026-12-26 改·事实〕
- **任务状态规则保留现行口径**：worker 状态机、`blackpig_progress_update` 的结项语义等不改；本次只删除 `basis` / `reason` 与可见 `close`。 〔2026-12-26 改·事实〕
- 任务面板**移除依据 / 理由显示**；改为显示 **worker 与 token**（含每个 worker 的 token 用量 / 额度）及**辅助 metrics**。面板实现落在 `client.js`，必须纳入实现范围：删除 basis/reason 面板并接入真实 Picker（不得用私有 picker / 静态原型替代）。 〔2026-12-26 改·事实〕
- 复用推荐保留现有筛选条件不变（同 §3）。 〔2026-12-26 改·事实〕

【现行·审计事实】

- 现行结项必须带独立 `basis` / `reason`（各自去空白非空、互不相同、各 ≤300 字符；`blackpig-task-list.mjs`:384-399）；工具 schema 也有 `basis`（:429）。 〔2026-12-26 改·事实〕
- 现行可见 `close` 在 `blackpig_subagent_preset` 与 `blackpig_send_to_subagent` 上：`close: true` + `task` 是零发信控制调用（`subtalk.mjs`:640-646、:777-792），另有 `close-requires-flag`（`subtalk.mjs`:860-868）。 〔2026-12-26 改·事实〕
- 现行面板在 worker 行显示「依据 / 理由」（`client.js`:561-563）；worker 行还显示预算行与指标行（`blackpig-task-list.mjs`:504、:522-527）。辅助 metrics 的现行口径见 `docs/blackpig-worker-metrics.md`:52。面板的模型选择当前是 `client.js` 自带的私有 picker（注释明确 `One private picker; no Harness UI imports or DOM scans`，`client.js`:203-207；实现 Picker 组件在 :838），不是真实宿主 Picker。 〔2026-12-26 改·事实〕

## 6. 仍需实现 / 验证（不得写成现行）

以下七项均属已批准目标中**未实现或未验证**的部分；本记录不是已实现证据，在完成与离线端到端验收前不得写进现行说明，也不得用本记录当验收通过证据：〔2026-12-26 改·事实〕

1. **真实 host step 含义**：一个 worker 与真实宿主 step / turn 的边界、计数单位及与一次派活的对应关系未核实；实现与验收前须在真实宿主确认。 〔2026-12-26 改·事实〕
2. **预算 / 时间双端提醒与额度**：现行只有 worker 端 80% 模型 / 工具调用提醒（`blackpig-budget.mjs`:6、:32）；大脑端 80% / 超限 / 超时提醒、`token_limit` 显式额度（无默认、缓存 token 计入，消费者 `blackpig-budget.mjs`）与 `deadlineMs` 显式输入（无默认，超时只提醒不自动停止）均待实现，且必须保持"只提醒、不自动停止"。 〔2026-12-26 改·事实〕
3. **coverage gate**：本设计所指覆盖闸的层级、触发条件、文案，以及是否复用现行 `blackpig-coverage-gate.mjs`（其现状是「清单硬闸」）均待定与验证；其中旧工具名引用也须同步清理；不得把现行 `blackpig-coverage-gate.mjs` 直接当作新 coverage gate 已验收。 〔2026-12-26 改·事实〕
4. **序号版本 / 上下文压缩**：自动注入名册的序号版本；上下文压缩 / 重开轮后序号是否保持、何时重注入——均待实现与验证。 〔2026-12-26 改·事实〕
5. **UI RPC 存储与真实 Picker**：全局模型池（多选）与备注的持久化、设置页读写 RPC、重启 / 重开后的回读均待实现；`client.js` 必须删除 basis/reason 面板并接入真实 Picker（当前为私有 picker，`client.js`:203-207、:838）；原型 `blackpig-model-selection-mockup.html` 不算存储或 Picker 实现。 〔2026-12-26 改·事实〕
6. **跨文件旧名清理**：`blackpig_subagent_preset` 的旧名、旧文案与 guard / verify / compat / file-guard / coverage-gate / watchdog 等引用，`blackpig_new_task_list` 改名，`report_mode` 从首次派活与 send 的模型可见参数删除——均须跨文件同步清理并验证 0 残留；允许后续实现直接修改这些文件。 〔2026-12-26 改·事实〕
7. **离线端到端**：新设计（`blackpig_start_task` 改名 + 首次派活、旧名 / `report_mode` 跨文件清理、单 worker、两列名册、模型池选择、`client.js` 真实 Picker 与无 basis/reason 面板、`token_limit` 与四类 usage / 缓存 token、80% / 超限 / 超时提醒、`deadlineMs` 显式无默认、无 basis/reason / close、`progress_update` 结项、面板字段）在离线真宿主的端到端验收尚未执行。 〔2026-12-26 改·事实〕

## 7. 验收对照（实现后逐项判）

> 下表全部是**待实现后的验收判据**，本轮没有一项因本记录而通过；当前列只提供对照基线。 〔2026-12-26 改·事实〕

| 验收项 | 通过判据 | 现行基线（不得冒充通过） |
|---|---|---|
| 工具生命周期 | `blackpig_start_task` 存在，是 `blackpig_new_task_list` 的正式改名和新建 / 首次派活唯一入口；`blackpig_subagent_preset` 与旧 `blackpig_new_task_list` 的注册、文案及 guard / verify / compat / file-guard / coverage-gate / watchdog 跨文件引用 0 命中；query / send / progress / stop 保留 | 现注册 `blackpig_subagent_preset` 与 `blackpig_new_task_list`（`blackpig-roster.mjs`:179、:5445-5446；`blackpig-task-list.mjs`:254） |
| 序号名册 | 按需自动注入；内容只有序号 + 名称两列；无需为取名册发查询调用 | 现 `blackpig_query` 返回带编号范围的模式 / 工具索引（`README.md`:45、:51-53） |
| 单 worker | 一次 `blackpig_start_task` 只产生一个 childSessionId；连续两次才两个 | 现允许协调者并派多个（`README.md`:37） |
| 模型池与备注 | 多选全局模型池；每次派活选一个；备注保存后仅作参考、不参与校验 / 拦截；重启后池与备注仍在；`client.js` 接入真实 Picker | 现为根选择覆盖 + 每次 `reasoning_effort`（`README.md`:91）；模型池存储未见实现；`client.js` 当前为私有 picker（`:203-207`、`:838`） |
| 预算与 token | `token_limit` 显式传入、无默认，缓存 token 计入，消费者 `blackpig-budget.mjs`；四类 usage 分开统计；80% 提醒到 worker 与大脑；`deadlineMs` 显式无默认；超限 / 超时只提醒大脑，worker 不被自动停止 | 现 8/24 软预算、worker 端 80% 提醒、无 `token_limit`（`blackpig-budget.mjs`:6、:32、:10）；token 合并为单一 total（`:219-231`）；`deadlineMs` 可选、默认 600000（`blackpig-task-list.mjs`:902） |
| 汇报契约 | `report_mode` 已从首次派活和 `blackpig_send_to_subagent` 的模型可见参数删除；补证走普通 send 消息；brief 仍含 TASK / INPUT / OUT；保留 `reasoning_effort` | 现 `report_mode` 必填（`blackpig-roster.mjs`:4244-4248；`subtalk.mjs`:1130）；brief 三段闸存在（`docs/blackpig-six-dispatch-gates.md`:23、:74） |
| 结项 | 无 `basis` / `reason` 字段；无可见 `close` 参数；由 `blackpig_progress_update` 结项；任务状态规则保留现行口径 | 现 `basis` / `reason` 必填（`blackpig-task-list.mjs`:384-399）；`close: true` 在原两工具上（`subtalk.mjs`:640-646） |
| 面板 | 不显示依据 / 理由；显示 worker / token 与辅助 metrics；`client.js` 删除 basis/reason 面板并接入真实 Picker | 现面板显示依据 / 理由（`client.js`:561-563）；私有 picker（`:203-207`、`:838`）；worker 行有预算与指标（`blackpig-task-list.mjs`:504、:522-527） |
| 复用推荐 | 现有筛选条件不变（INPUT 路径相关性、方向敏感等） | `docs/blackpig-roster-dispatch-criteria.md`:82、:134-135 |

## 8. 维护检查

- 本记录为修正后的设计 / 验收契约，落点在 `docs/records/`（一次性设计 / 验收契约，按文档库纪律不占主文档"现行做法"位）；本轮只修改本文件，不改其他文档正文。 〔2026-12-26 改·事实〕
- 实现落地后必须同步：`docs/blackpig-mode-tool-surface.md`（工具清单与参数集）、`docs/blackpig-six-dispatch-gates.md`（brief / 预算 / 清单进度硬规则）、`docs/blackpig-roster-dispatch-criteria.md`（复用筛选条件保留）、`docs/blackpig-worker-metrics.md`（面板与辅助 metrics）、`docs/preset运行时名册与live判据.md`（名册注入与序号）、`dsh-blackpig-mode/README.md` 与 `CHANGELOG.md`、包内 `verify.ps1` / `check.ps1` 的整串文案断言，以及 `guard-v10.mjs`、`compat.mjs`、`blackpig-file-guard.mjs`、`blackpig-coverage-gate.mjs`、`blackpig-watchdog.mjs`、`blackpig-roster.mjs`、`subtalk.mjs`、`blackpig-budget.mjs`、`client.js`、`cordis.patch.yml` 中的 `blackpig_subagent_preset` 旧名 / 旧文案引用；后续实现允许直接修改这些文件。旧口径直接删改、不保留墓碑，实测事实留 records。 〔2026-12-26 改·事实〕
- 未改动源码、配置、`verify.ps1`；仅写入本文件。 〔2026-12-26 改·事实〕
- 维护: 无
