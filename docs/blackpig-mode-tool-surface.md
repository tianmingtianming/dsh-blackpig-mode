关键词：黑猪协调者工具面, 13 项现行工具面（1.2.39）, blackpig_requirement, blackpig_start_task, blackpig_progress_update, 无 skill/无技能描述, allow/restrict 判据, 数量/版本按配置现查, 冷恢复成本回执, 本地模型能力卡 〔2026-12-31 改·事实〕
场景：写协调者测试命令、判断工具在不在面、核对 Team/计划模式差异、查派活/结项参数。

# 黑猪协调者工具面与判据（dsh-blackpig-mode）
本卡最近全文复核：2027-01-01（按 1.2.39 现行契约复核；本机 desktop 现装版本按 profile 现查；工具清单/数量、字节、版本按 `cordis.patch.yml`、`package.json`、`preset-tools-cache.json`、`blackpig-*.mjs` 现查）。〔2027-01-01 改·事实〕
分工：硬闸=《黑猪派活硬闸》;名册/复用/模型=《黑猪名册与派活判据》;安装发布=《黑猪模式插件发布纪律》;提示面=《黑猪提示词面静音与精简》;历史全文见 records 两 `-台账-2026.md`（旧两篇）。

## 现行工具面（1.2.39，Team 关/非计划模式）
- **13 项**：`ask_user_question`、`blackpig_file_info`、`blackpig_progress_update`、`blackpig_query`、`blackpig_requirement`、`blackpig_send_to_subagent`、`blackpig_start_task`、`blackpig_stop_subagent`、`create_goal`、`get_goal`、`present`、`read_image`、`update_goal`。
- 无 `skill` 工具、无技能描述（`available_skills` 0 项）；`computer-use` 仍由全局 CUA 提供、未全局关闭（preset scope 影子隐藏）。
- 七个 `blackpig_*`：`query` 只查（无参给名册+索引，`near`/`detail`/`search` 只读，按需 `refresh`）；`file_info` 只读元数据（不读正文，1.2.4 起无 mtime）；`requirement` 需求 R 台账（`{text}` 建 r<n> / `{id,status,note?}` 更新，混用拒 `requirement-mode-conflict`）；`start_task` 新建任务/首次派活唯一入口；`send_to_subagent` 续做/补证；`stop_subagent` 停 worker；`progress_update` 进度与结项；参数以包内 schema 为准。
- 来源：preset 级 `tool-registry-native` `allow`（过滤整张注册表，含本层 `cua_run_code`，不写 `run_code`）+ `restrict({deny})` 摘 `subagent`/`subagent_fork` 两层。名单数、`allow` 后项数、回弹数、Team 开 6 项增量（`send_message`/`list_agents`/`team_task_*`）按 `cordis.patch.yml`、`preset-tools-cache.json` 现查。
- 不在面：`interrupt_agent`（本部署 `tool-subagent-control.config.interrupt: false` 不注册，按 `cordis.patch.yml` 现查；停 worker 走 `stop_subagent`）、`spawn_teammate`/`wait_agent`/`job_*`、`read`/`grep`/`glob`/`pwsh`/`bash`/`write`/`edit`/`web_search`/`working_directory`；`exit_plan_mode` 仅计划模式条件注册、不计基线。已移除：`blackpig_subagent_preset`、`blackpig_new_task_list`、`todo_write`、`timeline_*`。

## 派活与结项契约（1.2.39 现行）
- 一次只派一个 worker。`start_task` 必填：`items`（恰好一条 `{text}`，系统分配 `q<n>`，不手填 id；拒 0/多条与手填 id/task）、三段 `brief`（`TASK:`/`INPUT:`/`OUT:`）、`requirement`（r<n>，未传拒 `requirement-required`）、`report_limit {max_lines,max_chars}`、`budget {token_limit}`、`deadlineMs`、`model_index`，外加 `tools` 或 `reuse_worker` 二选一（schema 顶层仅 `oneOf: [{required:['tools']},{required:['reuse_worker']}]`；同传拒 `dispatch-choice-conflict`，`START_TASK_TEMPLATE_NEW`/`_REUSE` 按所传字段选；`skills` 可选；多档模型 `reasoning_effort` 必填）；`reuse_worker` 只收合法 UUID/8 位 id8，哨兵/全零（`00000000`/全零 UUID，含 schema `pattern`）/空串拒 `reuse-worker-invalid`；缺失 / 非法一次报全（回 `issues` + 可复制 `template`），创建前零副作用；建 `q` 后派发失败回滚 `q`/`R.children`/report limit 并以 isError 抛出。
- 不传 `preset`/`mode-xxxxxxxx` 短码、`question`/`task`/`description`/`detail`、`match`/grant；无 `report_mode`/`basis`/`reason`/可见 `close`，正文 `task: <slug> CLOSE` 只是文本。
- `reuse_worker`（childSessionId 的完整 UUID 或 8 位 id8 前缀；新派省略并传 `tools`；`"no"/"false"/"none"/"null"` 等哨兵前置拒 `reuse-worker-invalid`）复用保持冻结模式；运行中拒 `worker-busy`、未结拒 `worker-has-open-task`；派发失败回滚已建 `q`。`send_to_subagent` 自动解析该 worker 唯一未结 q<n>（否则 `task-not-active`/`task-ambiguous`），默认只投递不打断，`interrupt: true` 才打断，`report_limit` 省略沿用任务已存值、仅本次可选覆盖。
- 冷恢复回执（1.2.30）：`reuse_worker` / `send_to_subagent`（`targetState=finished`）回执与 `budget_add` 描述在插件本体运行时提示冷恢复成本；文档只留设计结论——任务需要其上下文才复用，只需要报告就新派。 〔2026-12-29 改·事实〕
- 注入面精简（1.2.35，工具名/参数/返回未改）：`start_task` 的 `brief` 字段承载全文落盘/引用/结束清理句；`reuse_worker`/`report_limit` 字段恢复完整原文（含哨兵示例与 example only 限定）；`budget_add` 描述仅删与 `budget` 字段重复的软停句并保留 `never resets used tokens`；`blackpig_requirement` 描述含 `blackpig_requirement({"id":"r5","status":"done"})` → `Requirement r5 is now done.` 示例；schema 必填/default/校验未变。 〔2026-12-31 改·事实〕
- brief/OUT/INPUT/report_limit 权威面（1.2.39）：`start_task` 的 `brief` 字段 schema 是三段（`TASK:` / `INPUT:` 每行绝对路径或 `none` / `OUT:` 三选一：action ≤3 行、conclusion ≤`report_limit.max_lines` 行+证据、relay 写自有临时区只报路径+≤5 行摘要）与必填 `report_limit`（worker 收 `REPORT LIMIT` 行）的唯一权威面；persona、`subtalk` 的 brief 说明、`validateStartTaskArgs` 与 roster `briefRefusal`/`input-paths-unparseable` 只引用它。 〔2027-01-01 改·事实〕
- `progress_update` 只用 q<n> 条目 id；`deferred` 需 note；未派过工不能直接 `answered`（`answered-without-dispatch`）；结项走 `answered`/`dropped`。

## 判据与坑
- 判据：先枚举实际工具面再对照本清单；别从 standard 工具名倒推，别把「无 skill/无技能描述/无团队工具」当故障。
- `allow` 只裁工具面、不裁 `tool:<name>` guidance 段：靠 `tool-fs` config 四键（`read:false/readImage:true/write:false/edit:false`）+ 删 `tool-fs-search` 挂载行关掉；判据见《黑猪提示词面静音与精简》。
- 项数/参数随版本漂移：可变数量、字节、版本按 `package.json`、`cordis.patch.yml`、`preset-tools-cache.json` 现查；历史 14 项与旧工具不作现值。
- 坑：worker settled≠任务完成；`stopRequested:true`/`messageId` 只证明请求已发/宿主收件，不证明已停或已读；`query` 无参名册缓存未命中派一次性探针，空 match 忽略并回退 detail→search→near→名册；`file_info` 不读正文、list 不递归、上限现查。
- 版本与运行态现查《插件维护笔记》的「现行基线」节。 〔2026-12-29 改·事实〕
