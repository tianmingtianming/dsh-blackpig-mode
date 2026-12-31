# DSH 升级时的黑猪适配清单（dsh-blackpig-mode）

关键词：黑猪DSH升级适配, Node门槛, 回滚备份, tools.getAll, restrict+guard, allow白名单, checkGuards, guidance段, FsVersion, section-mute, apply_patch五坑, worker收窄, .ignored, 安装器exit 2, 窗口期, engines.dsh, 1.2.36契约, q<n>, report_limit必填 〔2026-12-31 改·事实〕

**一句话：DSH 一升级黑猪不会自己报警：先查 Node、备份，在独立 HOME 把守卫/名册/契约改到新 API，最后逐条验；自写插件须进 profile `dependencies`（精确版本、不用 `file:`），否则 pnpm 移进 `.ignored`、收窄静默失效。** 〔2026-12-29 改·事实〕

本卡最近全文复核：2026-12-31（旧全文 71,697 B 归档 `projects\（20261107）dsh-blackpig-mode\docs\records\DSH升级时的黑猪适配清单-台账-2026.md`）〔2026-12-31 改·事实〕

## 一、升级前必查（第一件不过全停）
1. **Node**：新版 `package.json` 的 `engines.node` 对 `node -v`，不够停。
2. **破坏性改动**：release notes 带 `!` 的 commit、`docs/upgrade-guide/` 新目录；无 `!` 也逐项对 §二。
3. **回滚**：备份黑猪包+runtime+profile，可原样放回、副本可读、记版本号。

## 二、黑猪依赖的 DSH API（逐项对；完整符号见归档旧文）
- **A 管道/事件**：`tools/pre-execute`/`post-execute`、`system-prompt/assemble`、`agent/pre-step`、`fs/write-intent`/`edit-intent`/`observed`、`agent/created`/`status`/`disposed`、`agent-preset/selected`、`tools/change`、`session/event`；监听都 `return next()`；不注册 `agent/request`/`llm/stream`。
- **B 工具面**：`restrict({deny})` 只藏继承层+`guard(fn)`（无 `setRoot`/`roots`）；协调者靠 preset root `tool-registry-native` 的 `allow` 兜底；`checkGuards()` 认 string/`{reason}`；只读 `tools.getAll(scope)`（读不到=`undefined`）；guidance 不看 `allow`（`tool-fs` 四键 config、删 `tool-fs-search`）；协调者 `skills/list`=0。〔2026-12-29 改·事实〕
- **C–F**：`startActivation`→`.childId`、`rootOf` 返回对象、`listDescendants`、`sendMessage`/`interrupt`、`agent/disposed` 的 `agent.session`、`contextPressure`、`projections(session,['subagent'])`；`presetId`+短码 `mode-`+`sha256().slice(0,8)`、`agentPresets.list`/`acquireScope`/`composedPreset`；`fs.resolve`/`stat`/`listDir`、`FsVersion` 不透明整串比较；`sessionQuery`、`snapshotEvents()`（不直接读写 `session.v4.jsonl`）。

## 三、升级顺序与验证判据（全过才完成；一条不过先回滚）
① 升 Node、备份三样 → ② 独立 `DSH_HOME`/临时 profile 试（`tools\dsh-verify\dsh-verify.ps1`）→ ③ 按 §二改守卫（删 `restrictableNames`/`setRoot`，sync 不提前 return）并改名册（读不到降级）→ ④ 验守卫：无 `PROTECTION NOT ENGAGED`；`pwsh`/`write`/`edit`/`run_code` 被拒；请求头仅 keep → ⑤ apply_patch 五坑（§四）→ ⑥ 端到端：派活/续聊/停止/守卫/stale/台账/看门狗/worklog/`agent/disposed` → ⑦ worker：`node_modules` 实体目录、`dependencies` 精确版本、`node --check` 0、preset 无 `broken`、名册非 `— [unknown]`；真会话 `request/header.tools` 是收窄唯一硬判据（按 `ALLOW` 现查），装完查 `.ignored` → ⑧ 提示词/技能：无 `computer-use:dsh-cua`；协调者无 `tool:read`/`write`/`edit`/`apply_patch`/`glob`/`grep` guidance；`blackpigmodel` 的 `skills/list`=0 → ⑨ 切模式对各自基线、切回恢复、老会话 system prompt 不重建 → 全过才发兼容版。

## 四、apply_patch 五个坑
① 删除走 `fs/delete-intent` ② 路径从 patch 解析 `*** Add/Update/Delete File`、`*** Move to:` ③ 多文件被拒会锁悬挂（批量提交/回滚或缩 TTL）④ 首次写无 `fs/observed` 基线被 stale 拒（建基线/先 read/放宽）⑤ 与 `edit` 并存都覆盖；验收：最小多文件 patch。

## 五、现行派活契约（1.2.39；现值现查包内 README/CHANGELOG）
- `start_task`：`items` 恰好一条 `{ text }`→系统分配 `q<n>`（拒 0/多条与手填 id/task）；`brief` 三段 `TASK:`/`INPUT:`/`OUT:`；`requirement: r<n>`、`report_limit:{max_lines,max_chars}` 必填；`budget.token_limit`/`deadlineMs`/`model_index` 必填；`tools`|`reuse_worker` 二选一；多档模型 `reasoning_effort` 必填；一次报全缺失项+`template`。
- `requirement`：`{text}`→`r<n>`、`{id,status}` 更新；`send_to_subagent` 无 `question`/`task`，只跟进唯一未结任务，`report_limit` 可选覆盖；`progress_update` 只认 `q<n>`；超限计数按会话树隔离（1.2.26 起）。
- 注入面与校验（1.2.39）：persona 8,952 字符/10 段（2027-01-01 实测）；`budgetContractText` 固定 547 字符 + token 上限十进制位数（5 位 limit 如 50000 为 552、100 为 550；2027-01-01 实测；原 7,525/593/598/596 已过时）；全文落盘/引用/结束清理句在 `start_task` 的 `brief` 字段；升级宿主后按 `verify.ps1` 字节表与 persona/模板/工具描述 needle 复核（现 383,758 B，临时离线 HOME `-StrictSizes` exit 0/FAIL 0/WARN 0），被宿主模板替换时再适配。 〔2027-01-01 改·事实〕

## 六、长期坑 / 失败分支
- **护栏**：`engines.dsh` 已声明，只拦越界安装、不验 API；跨大版本先适配→离线实测→再放宽。
- **`.ignored`**：手工放 `node_modules` 会被 pnpm 移进 `.ignored`（进 `dependencies` 精确版本装回，不手工移回/junction）；主后果=收窄静默失效；`preset-tools-cache.json` 陈旧快照不能当判据。
- **EXE 安装器静默装必 exit 2**（1.2–6s、零写入、无错误输出）：别试 `-Installer`/`--updated`；托盘完全退出→手动双击（无需管理员）→向导→打开 DSH；判据 `VersionInfo.FileVersion` 对 `update-info.json`。现查《DSH 升级与重启硬规则》。
- **窗口期**：新宿主+旧黑猪=半坏，别用黑猪干活；立刻装适配版→重启→按 §三验。
- **回滚**：三样备份原样放回；先验守卫再派活；已提交 system prompt 不因回滚重建。

〔2026-12-29 改·事实〕
