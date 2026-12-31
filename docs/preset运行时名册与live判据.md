关键词：live 名册, blackpig_query, refresh:true, 首回合自动注入, 三级取数, preset-tools-cache.json, 空注册面, live:false, 不可静态解析, tool-registry-native allow, restrict deny, DEFAULT_KEEP, extraDeny, tool-fs guidance, section-mute 白名单, SCOPE_EXEMPT, disabledPresets, hidden 无效, closest-mode, reuse_worker

# preset 运行时名册与 live 判据（现行）

本卡最近全文复核：2026-12-31 〔2026-12-31 改·事实〕

版本/名单/路径/字节按 `package.json`、`cordis.patch.yml`、`blackpig-*.mjs`、profile 现查；历史见 `records\preset运行时名册与live判据-台账-2026.md`。

## 名册与选人
- `blackpig_query({})` 是唯一取法：上下文中已有索引→短提示（文案查源码）；否则回全局工具编号索引+技能索引+Model pool。`refresh:true` 强制全量，无参/空参可能派探针写 `preset-tools-cache.json`。
- 注入精简（1.2.35）：名册索引头缩句；工具描述承载字段级细节（persona 只留跨工具规则/指针），`start_task` 的 `brief` 字段含全文落盘/引用/结束清理句；名册/索引头反向断言随文案同批更新。 〔2026-12-31 改·事实〕
- 名册无 mode 行、无 suitable、无四行提示（`— [unknown]`/`~reg` 只存内部行，不再打印）；编号按 rows×工具首现发号，不截断、无字节上限。`blackpig_start_task` 按 `tools:{indices}` 现选：最小全覆盖（并列任选）；无全覆盖选覆盖最多（`closest`+缺项）；0 覆盖拒 `no-mode-covers`。无 match 门禁/grant/fingerprint；`reuse_worker` 时 tools/skills 可省且忽略。
- live 取数：`agentPresets.acquireScope`+`tools.getAll(scope)`（注册面）+`skills.list`；工具面三级：executor（ptc）固定 `run_code`→缓存 `preset-tools-cache.json`（路径 `config.toolsCachePath`/DSH_HOME 派生，查源码）→请求头实测（先回看已结束子会话，再派探针）。
- 硬判据：空注册面是合法空集，不当工具面、不并进结果；注册面∩实测**只删不加**；仅 broken/三级全空/枚举异常→`live:false`；缺 `tools.getAll`→`live roster unavailable`，不编造。`— [unknown]` 只此三源。
- 核对：`request/header.tools[]` 唯一权威；`Global tool index (N tools)` 是全 preset 工具并集去重数，不是单模式数；`blackpig_query` 的 near:"*"/detail/search 查 worker 与自身历史，优先级 detail→search→near→索引。查已装模式直接 `blackpig_query`；交叉验证读 profile `cordis.patch.yml` 的 `@deepseek-ai/dsh-agent-preset` 的 `config.id`（外层名≠id；worker 读、别写死路径）；`list:{all:true}` 已删。

## 白名单与分层（按文件现查）
- 协调者工具面：preset `tool-registry-native.allow`（root 级过滤整表，绝不写 `run_code`/`cua_run_code`）→`restrict({deny})` 摘继承层→`guard-v10.mjs` 的 `DEFAULT_KEEP`+config `keep`/`extraDeny` 执行层兜底；本层注册工具 restrict 摘不掉，故须 allow。
- `allow` 不裁 `tool:<name>` guidance（按 `registered()` 渲染）：`tool-fs` config 关 read/write/edit、不挂 `tool-fs-search`、停用 `tool-skill`/`skill-filesystem`（查配置）。
- `section-mute.mjs` 白名单制（协调者/worker 各自 allow sections+contexts，名单外全丢，Timeline 被挡）；`blackpig-file-guard.mjs` 的 `SCOPE_EXEMPT`+只读命令白名单、单 worker 写全免/2+ worker 自动声明（按文件现查）。本包不写死第三方工具名；放行精确名加 `blackpig-guard.config.keep`。

## 禁用与坑
- 唯一派活硬闸是 `blackpig-roster.config.disabledPresets`（`preset-disabled`/stop）；`hidden:true` 已无过滤代码、无效；名册看不到≠派不了。派活活校验注册表：未测/未列仍可派，不存在→`unknown-preset`，坏模式→`preset-broken`，自己→`self-preset`。
- 不可静态解析工具面（schema 非静态可知）；不信 worker 自报（会漏/幻觉；`subagent` 不传 preset 落 standard，别用它测模式）。父会话可另加工具白名单裁剪子会话且不记日志：取数只认黑猪 `blackpig_start_task` 派出的会话（按派活判定，不按工具数）。工具面随版本漂移：升级重测，变化用 `refresh:true` 原文 diff；未列模式别猜 id；勿给 mode 行加名字/用途。
