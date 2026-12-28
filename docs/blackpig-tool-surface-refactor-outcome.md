关键词：黑猪工具面现状, 13 项现行工具面（2026-12-26 工作区源码口径）, 协调者无 skill, 六个 blackpig_* 工具, blackpig_start_task 首派, blackpig_progress_update 结项, 不传 preset 或 mode 短码, model_index, interrupt 默认不打断, 无 report_mode / basis / reason / 可见 close；历史 14 项与旧工具只见标注历史段 〔2026-12-26 改·事实〕
场景：接手黑猪协调者、写测试命令、向别人解释「现在工具面是什么样」时先读本篇；不要翻 2026-11-30 的设计稿找现行做法。
结论：**2026-12-26 现行（按工作区包内源码注册名，Team 关、未进入计划模式）协调者工具面 13 项**，无 `skill` 工具、无技能描述（完整清单与判据现查《黑猪协调者工具面与判据》的「真实工具面」节）；Team 开的 6 项增量仍是 2026-12-01 快照、未复测；2026-12-18 生产实测与 2026-12-24 离线复测的 14 项只作历史基线。六个 `blackpig_*` 工具分别管查询、文件元数据、新建任务 / 首次派活、续派 / 补证、停止、进度与结项；新派必须用 `blackpig_start_task` 并传工具 / 技能序号，不再传 `preset` 或 `mode-xxxxxxxx` 短码；一次只派一个 worker，`report_mode` 已删除，无 `basis` / `reason` 字段与可见 `close`；`blackpig_send_to_subagent` 默认只投递、不打断。版本与运行态现查《插件维护笔记》的「现行基线」节。 〔2026-12-26 改·事实〕

# 黑猪工具面重构结果（现行事实）

本卡最近全文复核：2026-12-26（通读全卡并按工作区现行源码同步：§一工具面 13 项、§二六个 `blackpig_*` 工具含 `blackpig_start_task` 与 `blackpig_progress_update`、§三不再传旧 `preset` / `mode-xxxxxxxx` 短码、§五结项走 `blackpig_progress_update`、§七现行操作改用新入口；以下按旧日期标注的复核记录只作历史，不作为现行操作）。适用口径：2026-12-26 工作区未提交实现；发布包、生产落盘与运行实例版本按《插件维护笔记》的「现行基线」节现查，不把本卡当作已发布 / 已重启证据。 〔2026-12-26 改·事实〕

【历史·不作为现行操作】本卡 2026-12-24 局部复核（黑猪 1.2.4 + DSH 0.3.0-rc.5）：当时 §二 `blackpig_file_info` 与 §五 边界两条去掉 mtime（1.2.4 起 `FsInfo` 无公开 mtime、`FsVersion` 不可解读，`blackpig_file_info` 不再报 `mtime` / `mtimeMs`，该只读边界仍有效）；当时 §一 的 14 项复测与来源机制（preset 级 `allow` 24 名 + `restrict` 摘两层）现查《黑猪协调者工具面与判据》的「真实工具面」节；其余段落按各自日期，未重新核实。14 / 24 / 16 只作当时历史值。 〔2026-12-26 改·事实〕

【历史·不作为现行操作】本卡 2026-12-24 二次局部复核（黑猪 1.2.5）：当时适用包版本记 1.2.5（2026-12-24 01:43:01 重启生效）；补一条「`allow` 只裁工具面、不裁 `tool:<name>` guidance 段」——1.2.5 用 `cordis.patch.yml` 的 `tool-fs` config `read:false / readImage:true / write:false / edit:false` + 删 `tool-fs-search` 挂载行关掉那 6 条 guidance（按 `registered()` 渲染、不看 root `allow`；该提示面判据沿用现行），陷阱与判据现查《黑猪提示词面静音与精简》的「`tool:<name>` guidance 段不看 `allow`（2026-12-24，黑猪 1.2.5）」节；当时工具面 14 项与其余段落按各自日期，未重新核实。 〔2026-12-26 改·事实〕

> 本卡只讲「改完之后现在是什么样」，不写 23 项改动的过程。设计稿、逐项施工图和当时的取舍已归档到 `docs\records\blackpig-tool-surface-redesign-20261130.md`；最终交付报告在 `docs\records\blackpig-refactor-2026-12-01-report.md`。不要把设计稿当现行做法卡。 〔2026-12-01 改·归档〕

## 一、工具面项数（2026-12-26 现行源码口径 13 项） 〔2026-12-26 改·事实〕

**2026-12-26 现行按工作区包内源码注册名：协调者工具面是 13 项**（Team 关、未进入计划模式），其中无 `skill` 工具、工具面不带任何技能描述。**完整工具名清单、Team 开 6 项增量（仍是 2026-12-01 快照、未复测）与判据，现查《黑猪协调者工具面与判据》的「真实工具面」节**。工具面由 preset 级 `tool-registry-native` 的 `allow` 23 名 + `restrict({deny})` 摘掉 `subagent` / `subagent_fork` 两层得到；按当前名单口径 `allow` 后 15 项、摘两层后 13 项，`restrict` 失效回弹 15 项。**2026-12-18 生产实测（DSH 0.3.0-rc.4、dsh-blackpig-mode 1.2.0）的 14 项与 2026-12-24 离线复测的 14 项只作历史基线（当时 `allow` 24 / 回弹 16）**；2026-12-01 的「Team 关 12 / Team 开 18」以及旧 `blackpig_subagent_preset` / `blackpig_new_task_list` 清单均不再作现值，只记历史台账。 〔2026-12-26 改·事实〕

- **`interrupt_agent` 不在 Team 开的增量里**：本部署 `tool-subagent-control.config.interrupt: false` 使它根本不注册，停 worker 由 `blackpig_stop_subagent` 覆盖；看到 Team 开没有它不是插件坏了。 〔2026-12-01 改·归档〕
- `exit_plan_mode` 只在进入计划模式后条件注册，**不计入**基线。 〔2026-12-01 改·归档〕
- `spawn_teammate` / `wait_agent` / `job_kill` / `job_list` / `job_output` 都不在现行工具面；`read` / `grep` / `pwsh` / `bash` / `write` / `edit` / `web_search` / `working_directory` 也不在。协调者要做这些事，必须派 worker。 〔2026-12-01 改·归档〕
- `computer-use` 仍由全局 CUA provider 提供，**没有全局关闭**；协调者自己没有 `skill` 工具、技能列表也没有它，是 preset scope 的隐藏影子所致（机制见《黑猪提示词面静音与精简》的「技能目录影子（2026-12-18，DSH 0.3.0-rc.4）」节），不是全局停掉了 CUA。 〔2026-12-18 改·事实〕
- 上面的项数和工具名会随包升级漂移；判据是「先枚举实际工具面，再对照现行清单」，现值按《黑猪协调者工具面与判据》和《插件维护笔记》的「现行基线」节现查。 〔2026-12-01 改·归档〕

## 二、六个 `blackpig_*` 工具各干什么（2026-12-26 现行） 〔2026-12-26 改·事实〕

| 工具 | 现在的职责（一句话） |
|---|---|
| `blackpig_query` | 只做查询：无参给模式名册；`near: <path>` 查碰过该路径的 worker；`near: "*"` 查 ctx < 65% 且无路径明细的 worker；`detail: <id>` 看某个 worker 的最后一份报告；`search: <keyword>` 搜本会话历史。它不派活、不发消息、不打断；唯一副作用是无参名册缓存未命中时会派一次性探针并写工具表缓存。 |
| `blackpig_file_info` | 只读元数据：类型、存在性、字节数；`list: true` 只列目录直接子条目（最多 200 条 / 8 KB，不递归）。**1.2.4 起不再报 `mtime` / `mtimeMs`**（rc.5 的 `FsInfo` 只有 `version` / `type` / `size`，`FsVersion` 不可解读）。它**不读正文**。 〔2026-12-24 改·事实〕 |
| `blackpig_start_task` | **新建任务 / 首次派活唯一入口（一次只派一个新 worker）**：可带 `items` 建项 / 更新清单，并绑定原始请求；派活时 brief 必须含 `TASK:` / `INPUT:` / `OUT:`，传 `tools.indices`（及需要的 `skills.indices`）由系统选最小覆盖模式，不再传 `preset` 或短码；必须显式传 `budget:{token_limit}`、`deadlineMs`、`model_index`（全局模型池序号），`reasoning_effort` 按实际模型与用户上限校验；同一 `task` slug 有存活 worker 会拒 `duplicate-task`，INPUT 路径相关性复用闸保留（`reuseId` / `fresh` 仍可选）。成功回执给 `childSessionId`；不传 `report_mode`、无 `close`。 〔2026-12-26 改·事实〕 |
| `blackpig_send_to_subagent` | 只给**已经派出的直接子 worker** 发消息 / 追问 / 纠偏；默认只投递、**不打断**，只有显式 `interrupt: true` 才请求取消当前调用；`messageId` 只证明宿主收件，不证明 worker 读了或停了。message 同样要三段式 brief。 |
| `blackpig_stop_subagent` | 只停某个直接子 worker 的当前轮，保留它的收件箱和后代，不发任何消息；`stopRequested: true` + `verified: false` 只表示「请求已发出」，不能当成「已停成功」的证据。它替代本部署未注册的 `interrupt_agent`。 |
| `blackpig_progress_update` | **进度与结项入口**：用 `updates:[{id,status,note?}]` 维护清单；`answered` / `dropped` 结项，无 `basis` / `reason` 字段，无可见 `close`；`deferred` 仍需 `note`，`checking` 仍需登记过的 `childSessionId`，未派过工的条目不能直接 `answered`（`answered-without-dispatch`）。 〔2026-12-26 改·事实〕 |

## 三、派活选模式：不再传 `preset` 或 `mode-xxxxxxxx` 短码（2026-12-26 现行） 〔2026-12-26 改·事实〕

- 先调 `blackpig_query({})` 取编号的工具 / 技能索引与模式名册；`blackpig_start_task` 传 `tools.indices`（及需要的 `skills.indices`），系统按最小覆盖自动选模式。工具说明明确要求**绝不传 `preset` 或 mode 短码**。 〔2026-12-26 改·事实〕
- `mode-` + 8 位小写十六进制（`sha256(presetId)` 前 8 位）仍可能出现在名册 / 回执里作模式展示，但**不是模型要传给派活工具的参数**；请按工具 / 技能序号选，不按真实 preset id、模式名或短码猜，旧短码参数没有现行别名。 〔2026-12-26 改·事实〕
- 短码由 preset id 确定性计算、重启后逐字不变是旧显示层的性质，仅作历史说明，不影响现行按序号匹配的派活契约。 〔2026-12-26 改·事实〕

## 四、`interrupt` 语义：默认不打断 〔2026-12-01 改·归档〕

- `blackpig_send_to_subagent` 的默认值是**只投递**：`config?.interruptBeforeSend === true` 才打断；`cordis.patch.yml` 里也明确写 `interruptBeforeSend: false`。 〔2026-12-01 改·归档〕
- 需要停一个 worker 时用 `blackpig_stop_subagent`，不要用「发消息 + interrupt」冒充停止；后者只是请求取消，宿主不给回执，`interruptRequested: true` / `interruptVerified: false` 不能当确认。 〔2026-12-01 改·归档〕
- Team 开的增量里没有 `interrupt_agent` 的直接原因也是这条：`tool-subagent-control` 配了 `interrupt: false`，`interrupt_agent` 不注册。 〔2026-12-01 改·归档〕〔2026-12-18 改·文字〕

## 五、其他现行事实（接手前要知道） 〔2026-12-01 改·归档〕

- **协调者没有执行手**：没有 `read` / `grep` / `pwsh` / `bash` / `write` / `edit` / `web_search` / `working_directory`；只保留 `blackpig_file_info`、`read_image` 这类只读核验面。要内容、要改代码、要跑命令，一律派 worker。 〔2026-12-01 改·归档〕
- **通报不等于确认**：worker 结算（settled）不等于任务完成；成功派活会进任务台账，任务条目由 `blackpig_progress_update` 标 `answered` / `dropped` 结项。**现行没有可见 `close` 参数，也不再支持用 `task: <slug> CLOSE` 关账；正文 `CLOSE` 只是普通文本。** 〔2026-12-26 改·事实〕
- **台账现在能记到「报告已到」了**：子会话 `subagent/end` 时，若它最后一条 assistant 消息有正文，就在本会话派活台账（`blackpig-missions`）的对应条目上补 `reportAt` / `reportBytes`；被中止、报错、或没回话一律不补。这条是**旁路**：不 await、不抛，写失败只 warn 一行，**不影响结算流程本身**。有了这两个字段，未闭合清单才会显示 `reported N ago (completed, X KB), unconfirmed`；拿不到元数据时仍是 `settled N ago (completed), no report metadata, unconfirmed`，**依旧不伪造 KB 数**；活着的 worker 仍显示 `worker alive, still running`。 〔2026-12-09 改·事实〕
- **看门狗只 followup，绝不 interrupt**：工人长时间静默时它发提醒唤醒协调者，不杀 worker、不打断当前轮；2026-12-10 起另有第二类职责（子代理 turn 以非 `completed` 结束且有未领消息时补报结算缺失），判读与修复按《DSH GUI 卡死：先判层，再动手》的「结算漏报」节现算。 〔2026-12-11 改·事实〕
- **`blackpig_query` 的无参名册是唯一会碰盘的模式**：缓存未命中会派一次性探针并写工具表缓存；`near` / `detail` / `search` 只读。`detail` 超过 64 KB 时截为头 32 KB + 尾 4 KB，并带 `[truncated: ...]` 标记。 〔2026-12-01 改·归档〕
- **`blackpig_file_info` 的边界**：metadata 模式最多 256 个路径；列表模式最多 200 条 / 8192 B；只给名字、类型和字节数（**1.2.4 起没有 mtime**），永远不读正文、不递归。 〔2026-12-01 改·归档〕〔2026-12-24 改·事实〕

## 六、活指针（不要抄本卡数字，按卡现算） 〔2026-12-01 改·归档〕

| 要查什么 | 去哪张现行卡 |
|---|---|
| 工具面项数、工具名、Team 开关、计划模式差异 | 《黑猪协调者工具面与判据》的「真实工具面」节 |
| `reuseId` / `fresh` 复用硬判据、brief 模板、名册与 227 个工人样本 | 《黑猪名册与派活硬判据》 |
| 六条派活硬闸、拒绝码、看门狗、文件守卫 | 《黑猪六条派活硬闸》 |
| 安装、发版、三方 sha256、Release URL 纪律 | 《黑猪模式插件安装与发布纪律》 |
| 临时 HOME 验证环境 bp-vhome | 《黑猪终端验证环境 bp-vhome》 |
| 重启后端到端验证清单 | 《blackpig-mode 重启后端到端验证清单（判据可复用；正文里的 1.0.9 基线是历史值）》 |
| 会变的包版本、payload、bundles、依赖条数 | 《插件维护笔记 · 现行基线（唯一权威定点）》的「现行基线」节 |
| 名册渲染、`blackpig_query` 无参名册、A 规则编号 | 《preset 运行时名册与 live 判据（现行做法）》 〔2026-12-01 改·收尾〕 |
| 2026-11-30 设计稿原文（历史，不作现值） | `docs\records\blackpig-tool-surface-redesign-20261130.md` |
| 23 项逐项交付与验证结果（历史） | `docs\records\blackpig-refactor-2026-12-01-report.md` |

## 七、一句话给后来人 〔2026-12-01 改·归档〕

先枚举实际工具面（现行项数与清单现查《黑猪协调者工具面与判据》的「真实工具面」节；2026-12-26 现行 Team 关 13 项，2026-12-18 的 14 项只作历史），再用 `blackpig_query({})` 取编号索引与名册，用 `blackpig_start_task` 一次派一个 worker（传 `brief`、`tools.indices`、`budget:{token_limit}`、`deadlineMs`、`model_index` 等，不传旧 `preset` / 短码 / `report_mode`），用 `blackpig_send_to_subagent` 默认不打断地追问 / 补证（普通消息，不传 `report_mode`），用 `blackpig_progress_update` 标状态并结项（无 `basis` / `reason` / 可见 `close`），用 `blackpig_stop_subagent` 真停。旧 `blackpig_subagent_preset` 及 `CLOSE` 控制调用只作历史，不要按它们施工。 〔2026-12-26 改·事实〕
