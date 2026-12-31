关键词：13 项现行工具面（2026-12-26 工作区源码口径）, 协调者无 skill 无技能描述, blackpig_start_task 首派与建项, blackpig_progress_update 结项, interrupt_agent 不注册, tool-registry-native allow 23 名, restrict 摘 subagent/subagent_fork 两层, allow 后 15 项 / restrict 失效回弹 15 项, allow 不裁 guidance 段, tool-fs config 四键, tool-fs-search 挂载行删除, 无 report_mode/basis/reason/close；历史：旧 14 项 / allow 24 / 回弹 16 仅见按日期标注段，不作为现行操作 〔2026-12-26 改·事实〕
场景：写黑猪协调者的测试命令、判断某个工具在不在协调者工具面、核对 Team 开关与计划模式差异时读本篇。
结论：**2026-12-26 现行（按工作区包内源码注册名）协调者工具面是 13 项**：`blackpig_start_task`（`blackpig_new_task_list` 改名，首派与建项唯一入口）取代 `blackpig_subagent_preset`（已删除），`blackpig_query` / `blackpig_send_to_subagent` / `blackpig_progress_update` / `blackpig_stop_subagent` 保留；其中无 `skill` 工具、工具面不带任何技能描述（`skills/list` 0 项）。**2026-12-18 生产实测（DSH 0.3.0-rc.4、黑猪 1.2.0）14 项与 2026-12-24 离线真宿主（DSH 0.3.0-rc.5、黑猪 1.2.4、假 provider、三 HOME 隔离）14 项逐名复测只作历史基线，不作为现行清单或操作依据**；Team 开加 6 项仍是 2026-12-01 快照、未复测。现行工具面由 preset 级 `tool-registry-native` 的 **`allow` 23 名**（过滤整张注册表，含本层注册的 `cua_run_code`，绝不写 `run_code` / `cua_run_code`）+ **`restrict({deny})` 摘掉 `subagent` / `subagent_fork` 两层**共同得到：按当前名单口径 `allow` 后 15 项，摘两层后 13 项，**`restrict` 失效会回弹 15 项**；旧 14 项 / `allow` 24 名 / 回弹 16 项只属于改名前的历史基线。派活唯一入口是 `blackpig_start_task`（一次只派一个 worker）；跟已派出 worker 说话 / 补证用 `blackpig_send_to_subagent`（普通消息，不传 `report_mode`）；任务由 `blackpig_progress_update` 结项；中断用 `blackpig_stop_subagent`。会过期的版本与运行态按《插件维护笔记》的「现行基线」节现查。 〔2026-12-26 改·事实〕

# 黑猪协调者工具面与判据（dsh-blackpig-mode）

本卡最近全文复核：2026-12-26（通读全卡并按现行工作区源码同步：工具面 13 项、`allow` 23 名 / `allow` 后 15 项 / `restrict` 失效回弹 15 项、首派入口 `blackpig_start_task`、无 `blackpig_subagent_preset` / `blackpig_new_task_list`、无 `report_mode` / `basis` / `reason` / `close`、`deadlineMs` 与 `budget:{token_limit}` 显式必填；以下按日期标注的段落一律只作历史事实，不作为现行操作） 〔2026-12-26 改·事实〕

【历史·不作为现行操作】本卡 2026-12-20 局部复核（当时只记参数集与 1.2.1 调度升级；**1.2.1 已发布 v1.2.1、装入 desktop profile 并已于 19:50 重启：旧 42240/6620:55248 → 新 13348/33992:58579，`verified=true` 见 release-discipline 节**）：当时旧「8 参数」已过期，`blackpig_subagent_preset` 当时参数集按包内工具 schema 实数重写正文两处——1.2.0 落盘包 **11 个**，1.2.1（已发布并装入 desktop）加 `report_mode` / `reasoning_effort` 共 **13 个**；工具面 14 项及其余段落未重新核实。该工具与 `report_mode` 现已删除，上述参数只留作历史证据。 〔2026-12-26 改·事实〕

【历史·不作为现行操作】本卡 2026-12-24 局部复核（黑猪 1.2.4 对齐 DSH 0.3.0-rc.5）：当时工具面 14 项的**来源机制**记为 preset 级 `tool-registry-native` `allow` 24 名 + `restrict` 摘 `subagent` / `subagent_fork` 两层（当时 `allow` 后 16 项、restrict 失效回弹 16）；补 2026-12-24 离线真宿主复测（当时 14 项逐名不变、standard 34 项）；`subagent` / `subagent_fork` 的拦法随机制改写；参数集与其余段落按各自日期，未重新核实。旧 14 / 24 / 16 均不是现行值。 〔2026-12-26 改·事实〕

【历史·不作为现行操作】本卡 2026-12-24 二次局部复核（黑猪 1.2.5）：§一 增一条「`allow` 只裁工具面、不裁提示段」（rc.5 `tool:<name>` guidance 段按 `registered()` 渲染、不看 root `allow`，1.2.5 用 `tool-fs` config 四键 + 删 `tool-fs-search` 挂载行关掉），并记当时已装 1.2.5（2026-12-24 01:43:01 重启生效）；当时工具面 14 项与其余段落按各自日期，未重新核实。该提示面判据仍有效，但当时版本与 14 项数字只作历史。 〔2026-12-26 改·事实〕

> 本卡只讲协调者现行工具面：有哪些工具、怎么判、为什么不是标准模式那一套。改完后的总览（现状、五个 `blackpig_*` 工具、短码、interrupt 语义）见《黑猪工具面重构结果（现行事实）》；发版与安装现查《黑猪模式插件安装与发布纪律》；名册复用判据现查《黑猪名册与派活硬判据》。 〔2026-12-01 改·归档〕

【历史·不作为现行操作】本卡 2026-12-26 局部复核（黑猪 1.2.6 时点）：当时协调者工具面仍 **14 项**、worker 仍 **15 项**；当时 `blackpig_subagent_preset` 在 1.2.1 的 13 个参数基础上新增可选 `budget: { model_calls?, tool_calls? }`（当时共 **14 个**），`blackpig_send_to_subagent` 新增可选 `budget_add`；派活回执 / 任务清单 / `blackpig_query({detail})` 展示 used/limit 与 under/near/over-limit 以及事后 `report format:` 标注；大脑仍不可读文件（`blackpig_query detail` 只读最后 assistant 文本、`blackpig_file_info` 只元数据）。这是 1.2.6 的旧软预算 v1 口径，已被现行显式 `budget:{token_limit}` 取代；不得照此推荐 `model_calls` / `tool_calls` 定额或旧工具。 〔2026-12-26 改·事实〕

【历史·不作为现行操作】本卡 2026-12-26 二次局部复核（黑猪 1.2.7 发布时点）：当时记录的协调者工具面 14 项、worker 15 项、旧派活工具 14 参数口径只属那个已发布版本，现已被工作区改名与删除口径取代；`blackpig_query` 空 match（`tools` / `skills` 空数组或只带 `task`）视为未提供 match，按 `detail → search → near → 名册` 回退，`no-tool-or-skill-selected` 拒绝回执补 `nextAction`，工具描述 / schema 说明空 match 被忽略并提醒不要发空 `tools` / `skills`；`blackpig_query({})` / 无参 / `match:null` 仍回名册，有效 match / `unknown-index` / `near` / `search` 行为不变。查询回退行为仍沿用；版本运行态按《插件维护笔记》的「现行基线」节现查。 〔2026-12-26 改·事实〕

## 一、真实工具面（写测试命令前必读）

**别照搬标准模式的工具名。** 2026-12-26 现行（按包内源码注册名）：协调者工具面是 **13 项**（旧 2026-12-18 实测 14 项是历史基线：`blackpig_new_task_list` 改名为 `blackpig_start_task`，`blackpig_subagent_preset` 删除）：

```
ask_user_question  blackpig_file_info  blackpig_start_task  blackpig_progress_update
blackpig_query  blackpig_send_to_subagent  blackpig_stop_subagent
create_goal  get_goal  present  read_image  todo_write  update_goal
```

**以上 13 项里没有 `skill`，也没有任何技能描述（`available_skills`）**：无技能工具、工具面不带技能描述的判据沿用 2026-12-18 生产只读实测（当时协调者 `skills/list` = 0 项、`hasSkillTool=false`、system 中无 `available_skills` 目录；当时工具面为历史 14 项，本条按 2026-12-26 现行 13 项更新计数）。`computer-use` 仍由全局 CUA provider 提供，**没有全局关闭**——standard / cordis 的技能列表照常含 `computer-use`（机制与证据见《黑猪提示词面静音与精简》的「技能目录影子（2026-12-18，DSH 0.3.0-rc.4）」节）。 〔2026-12-26 改·事实〕

**Team 开**另加 6 项（`send_message`、`list_agents`、`team_task_create` / `list` / `get` / `update`）仍是 2026-12-01 快照，2026-12-18 未复测。`interrupt_agent` 因本部署 `tool-subagent-control.config.interrupt: false` **不注册**，停 worker 由 `blackpig_stop_subagent` 覆盖；`exit_plan_mode` 仅在进入计划模式后条件注册，不计入基线；`spawn_teammate` / `wait_agent` / `job_kill` / `job_list` / `job_output` 都不在现行工具面。`read` / `grep` / `pwsh` / `bash` / `write` / `edit` / `web_search` / `working_directory` 也不在。 〔2026-12-01 改·归档〕

- 派活唯一入口是 **`blackpig_start_task`**（`blackpig_new_task_list` 的正式改名，同时是新建任务 / 首次派活唯一入口；一次只启动一个 worker）；`blackpig_subagent_preset` 已删除。`subagent` / `subagent_fork` 在 1.2.4 起由 preset 级 `allow` 放进来再被 `restrict({deny})` 摘掉这两层——rc.5 的 `restrict` 只藏继承层；更早版本由 guard 保留集的 `extraDeny` 拦。 〔2026-12-26 改·事实〕
- 跟已派出的 worker 说话 / 补证用 **`blackpig_send_to_subagent`**（普通消息，不传 `report_mode`；旧名 `send_to_subagent`，不是 `send_message`）；任务结项用 `blackpig_progress_update`；中断用 `blackpig_stop_subagent`（旧名 `stop_subagent`，不是 `interrupt_agent`）。 〔2026-12-26 改·事实〕
- **`allow` 只裁工具面、不裁提示段（2026-12-24 起沿用，历史对照：1.2.4 / 1.2.5）**：rc.5 的 `tool:<name>` guidance 段按 `registered()`（层链 + `restrict`）渲染、**不看 root `allow`**，所以当时 1.2.4 的 `allow` 24 名把 `read` / `write` / `edit` / `apply_patch` / `glob` / `grep` 裁出工具面后，这 6 条 guidance 仍进协调者 system prompt；1.2.5 改用 `cordis.patch.yml` 的 `tool-fs` config `read:false / readImage:true / write:false / edit:false` + 删 `tool-fs-search` 挂载行关掉。该四键配置与删挂载行仍是现行做法；当时的 24 名与 1.2.5 版本只是历史对照。陷阱与判据现查《黑猪提示词面静音与精简》的「`tool:<name>` guidance 段不看 `allow`（2026-12-24，黑猪 1.2.5）」节。 〔2026-12-26 改·事实〕

> 工具面项数与参数集会随包升级漂移：上面的清单是 **2026-12-26 现行工作区源码注册快照**（13 项；`allow` 23 名、`allow` 后 15 项、`restrict` 摘两层后 13 项），判据（「别照搬标准模式工具名」）不变，**项数与运行态现按《插件维护笔记》的「现行基线」节现查**。`blackpig_start_task` 参数集以包内工具 schema 为准：派活时必填 `brief`（TASK/INPUT/OUT）、`deadlineMs`、`budget:{token_limit}`、`model_index` 等显式输入，无 `report_mode` / `close`；`reasoning_effort` 按实际模型与每模型推理上限校验；模型池可多选、每次派活用 `model_index` 选一个模型，全局备注仅给大脑参考。 〔2026-12-26 改·事实〕

## 二、为什么是这些工具

- 协调者的职责只有四类：问清需求、维护目标与待办、派活/续聊/停 worker、把结果呈现给人。工具面围绕这四类保留；文件读写、命令执行、搜索、浏览器等执行面交给 worker，所以标准模式的 read / grep / pwsh / bash / write / edit / web_search / working_directory 不在协调者工具面。
- 派活必须走黑猪自己的工具，不能靠宿主通用子代理工具：现行由 preset 级 `allow` 把 `subagent` / `subagent_fork` 放进注册表，再由 `restrict({deny})` 摘掉这两层；更早版本由 guard 保留集的 `extraDeny` 拦，那是历史机制，不是现行推荐。
- Team 关时不需要团队协作工具；Team 开才条件注册 `send_message`、`list_agents` 与 `team_task_create` / `list` / `get` / `update` 这 6 项。`interrupt_agent` 本部署不注册（`interrupt: false`），所以不在这 6 项里。 〔2026-12-01 改·归档〕
- 计划模式只额外注册 exit_plan_mode，不计入基线。
- 判据：测试或排查时先枚举实际工具面，再对照本卡「真实工具面」节的现行清单（2026-12-26 为 13 项；2026-12-18 / 2026-12-24 的 14 项只作历史基线；Team 开的 6 项增量是 2026-12-01 快照）；不要从 standard 模式的工具名倒推，也不要把「Team 关时没有团队工具」或「Team 开没有 interrupt_agent」误判成插件坏了，更不要把「没有 `skill`、没有技能描述」误判成故障。 〔2026-12-26 改·事实〕

## 三、核对顺序

1. 先确认当前是否 Team 开、是否在计划模式。
2. 再按本卡「真实工具面」节的现行清单核对工具名；项数会随包升级漂移，项数与运行态按《插件维护笔记》的「现行基线」节现查。 〔2026-12-26 改·事实〕
3. 派活参数以包内工具 schema 为准（2026-12-26 现行：`blackpig_start_task` 派活时必填 `brief`、`deadlineMs`、`budget:{token_limit}`、`model_index` 等显式输入，无 `report_mode` / `close`；建项/更新清单可用 `items`；`blackpig_send_to_subagent` 补证不传 `report_mode`，可按需带 `budget_add`）；复用规则保留，现查《黑猪名册与派活硬判据》的「INPUT 路径相关性复用闸」节。 〔2026-12-26 改·事实〕
4. 需要判断「工具没出现」是不是安装问题：依赖与插件页判据现查《黑猪模式插件安装与发布纪律》的「安装、依赖与 pnpm 闸门」节。

### 2026-12-29 文档现行版本 1.2.30 与冷恢复回执/预算说明（文档同步）〔2026-12-29 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-29 | docs/blackpig-mode-tool-surface.md:1,5,8,15 | 现行版本 | 1.2.26（含关键词 13 项现行工具面） | 1.2.30 | package.json version=1.2.30；CHANGELOG.md 首条 1.2.30 |
| 2026-12-29 | docs/blackpig-mode-tool-surface.md:19 | 新增口径 | — | reuse_worker / send_to_subagent(targetState=finished) 回执追加冷恢复成本句；budget_add 描述追加冷恢复全价提示 | subtalk.mjs:206,703；blackpig-roster.mjs:4777,4785；blackpig-budget.mjs:647,649 |

### 2026-12-29 文档收尾：AGENTS 迁入与冷恢复段收缩（1.2.30）〔2026-12-29 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-29 | docs/blackpig-mode-tool-surface.md:5 | 现装版本 | 按 1.2.30 现行契约复核 | 并记本机 desktop 现装 1.2.30（2026-12-29 实测） | 任务简报实测；docs 现查 |
| 2026-12-29 | docs/blackpig-mode-tool-surface.md:11,16,18 | 迁入契约细节 | items 未注拒 0/多条；requirement {id,status}；send_to_subagent report_limit 仅本次可选覆盖 | 补 items 拒绝条件、dispatch-choice-conflict、issues+template、requirement note?、report_limit 省略沿用已存值 | 工作区 AGENTS.md 原第 61 行 |
| 2026-12-29 | docs/blackpig-mode-tool-surface.md:19 | 机制段收缩 | 冷恢复成本句英文原文 + budget_add 描述全文 | 机制在插件本体运行时提示，文档只留设计结论（需要上下文才复用、只要报告就新派） | 用户要求：机制放本体、文档不复述；docs 现查 |
| 2026-12-31 | docs/blackpig-mode-tool-surface.md:1,5,8,15,20 | 版本与注入面同步 | 按 1.2.31 现行契约；工具面/契约标题 1.2.31/1.2.30 | 复核日与标题改 1.2.35；新增注入面精简段（brief 字段承载全文落盘/清理、reuse_worker/report_limit 原文恢复、budget_add 去重并保留 never resets used tokens、requirement done 示例、schema 未变） | package.json version=1.2.35；docs 现查；CHANGELOG 1.2.35 |
| 2027-01-01 | docs/blackpig-mode-tool-surface.md:1,5,8,15,16,21 | 1.2.39 口径同步 | 复核 2026-12-31（1.2.35 注入面口径） | 复核 2027-01-01（1.2.39 权威面）：brief 字段 schema 为三段与 report_limit 的唯一权威面，其他面不重复 OUT/INPUT/REPORT LIMIT 定义 | docs/blackpig-mode-tool-surface.md:1,5,8,15,16,21；CHANGELOG.md:16；1.2.39 未发版 |
| 2027-01-01 | docs/blackpig-mode-tool-surface.md:1,5,8,15,16,21；verify.ps1 | 1.2.39 修复与验证 PASS | 超时清零口径/guard snippet 未定；verify.ps1 未实跑 | 超时 total 跨 register/reactivate 保留、阈值 2/3/10、只提醒不停止/不 interrupt、无新 timer；guard snippet 取具体错误正文（去 code 前缀、≤80 字符）、只抄通用句/仅抄 code 不清账、持续拒绝、只拦 start_task；budget_add 描述补 “Top up in one batch; after BUDGET-WAKE do not wait for a NEED.”；reuse 处理层与 schema pattern 接受两侧空白、拒全零 UUID/00000000；verify.ps1 383,758 B 含 1.2.39 断言与超时/校验错白盒，离线 -Profile livetest -StrictSizes exit 0/FAIL 0/WARN 0 | verify.ps1 实测；CHANGELOG.md:8,11,15,17；README.md:47,56,71；1.2.39 未发版/未装入生产 |
