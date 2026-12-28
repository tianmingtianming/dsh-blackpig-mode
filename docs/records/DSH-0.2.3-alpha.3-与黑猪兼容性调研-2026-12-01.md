# DSH 0.2.3-alpha.3 与黑猪兼容性调研（2026-12-01）

关键词：DSH 0.2.3-alpha.3，黑猪兼容性，blackpig-guard，tools.view，apply_patch，fs/delete-intent，Node 24.22.3

## 一、结论

**现在不升级。** 本机 DSH `0.2.2-rc.5` 就是 npm 上标为 `latest` 的版本，没有落后稳定版；最新的 `0.2.3-alpha.3` 是预发布版。升上去黑猪有 3 处会坏，其中 2 处是同一个根因；另有 5 处需要适配。

大白话讲：第一道门槛是 Node 版本不够，DSH 自己就起不来；第二道门槛是 DSH 把工具注册表 API 重构了，黑猪守卫取不到工具名单，`blackpig-guard` 会整个不安装，`blackpig_query({})` 的名册也读不出来。就算硬把这两道绕过去，后面还有 5 个适配点，其中 `apply_patch` 删除文件绕过并发保护是真漏洞。建议继续用 `0.2.2-rc.5`，等 alpha3 进入更稳定通道、黑猪完成适配、Node 也升级后，再按《DSH 升级时的黑猪适配清单》在独立 HOME 里验证。

〔2026-12-01 新建〕

## 二、版本现状

| 口径 | 版本 | 时间 |
|---|---|---|
| 本机 DSH | `0.2.2-rc.5` | 2026-11-18 |
| npm `latest` | `0.2.2-rc.5` | 2026-11-18T13:17:23Z |
| npm `next` | `0.2.2-rc.5` | 同上 |
| npm `alpha` | `0.2.3-alpha.3` | 2026-11-28T12:35:25Z |
| GitHub 最新 Release | `dsh-v0.2.3-alpha.3` | 2026-11-28T12:36:49Z，pre-release |

- DSH 仓库：`https://github.com/deepseek-ai/deepseek-harness`（public，默认分支 `master`）。
- 本机运行时：Electron 44.7.0 / Node 24.21.0 / pnpm 11.28.5。
- 本机 profile 有 14 个依赖插件（`dsh.profile.bundles` 为 13 条）；逐包核对 spec 与落盘版本，**0 处不一致**。
- 但《插件维护笔记》的「现行基线」有 2 处漂移：`dsh-context` 记 0.88.0，实际落盘 0.89.0；`@xmanrui/dsh-im` 记 5.10.0，实际已不在依赖中（`node_modules` 下也不存在）。
- 版本时间口径说明：npm 时间和 GitHub Release 时间均为 UTC；本机 DSH 安装日为 2026-11-18。

〔2026-12-01 新建〕

## 三、0.2.3 三个 alpha 的变更摘要

- **alpha.1（2026-11-22）**：插件市场支持 Git 仓库来源、时间线插件、代码审阅页、会话状态区、Web 远程登录，以及 Linear / Notion / 腾讯文档 / 飞书 / 企业微信 / 腾讯会议 / 钉钉连接器。
- **alpha.2（2026-11-22）**：**Node 要求提到 `^24.22.3 || >=26.13.1`**。
- **alpha.3（2026-11-28）**：语音输入 / 朗读、Office 预览、IM 插件、插件管理页「连接器」标签、子智能体可切换模型与传图、修复工具权限判断、修复远程 MCP 会话失效、修复重复 Zod、**文件编辑模式 `apply_patch` 默认跟随 `edit`**、Web / Desktop 升 React 19。

〔2026-12-01 新建〕

## 四、P0：会坏的三处

### P0-1：Node 版本不够

- 本机 Node 为 `24.21.0`，alpha3 的 `engines.node` 要求 `^24.22.3 || >=26.13.1`。
- 相关 commit：`09d9609a28e5a201d3113a1854049ead07c31ebe`，来自 `chore/node-24-22-3-floor` 分支；提交信息为 `chore(deps): raise the Node.js floor to 24.22.3`。
- 后果：DSH 起不来，改黑猪是白改。

〔2026-12-01 新建〕

### P0-2：黑猪守卫（`blackpig-guard`）整个不安装 ★最严重

**根因**：DSH 做了工具注册表重构，commit `74cf97c2658192f508d5be3ad8a2822ee8fdfe29`，提交信息为 `refactor(tools)!: compose tool registries under scoped roots`；**带 `!` 是破坏性改动**。

被删除的 API 与黑猪的使用位置：

| 被删 API | 黑猪用在哪 |
|---|---|
| `tools.view()` | `guard-v10.mjs:1357`、`:1427`、`blackpig-roster.mjs:517`、`:656` |
| `tools.schemas()` / `sdkSchemas` | `guard-v10.mjs:1373-1385`，另在 `:1460` 的兜底路径使用 |
| `tools.definitions()` | `compat.mjs:297`（仅诊断探针；原稿写 `guard-v10.mjs:1427-1436` 有误，见下方复核修正） |
| `view.restrictableNames` | `guard-v10.mjs:1427`、`subtalk.mjs:540-545` |

> 复核修正：已落盘的 `guard-v10.mjs` 里没有 `tools.definitions()` 调用。`guard-v10.mjs:1427-1436` 实际读取的是 `view().restrictableNames`；`tools.definitions()` 在已落盘黑猪里唯一出现的位置是 `compat.mjs:297`。这不改变 P0-2 的结论。

就工具面读取而言，alpha3 只剩 `get()`（`packages/core/tools/src/index.ts:371`）和 `getAll()`（`:385`），没有 `view` / `schemas` / `definitions`。

**后果链**：`visibleNamesOf()` 返回 `[]` → `fullToolNames()` 返回 `[]` → `sync()` 在 `guard-v10.mjs:2609` 进入 `PROTECTION NOT ENGAGED` 分支并提前 `return` → `restrict()`（`guard-v10.mjs:2837`）和 `guard()`（`guard-v10.mjs:2888`）都不安装。

**也就是说：工具面限制和硬拒绝层都没了。** 黑猪退化成「普通模式 + 一堆杂物」。PTC 模式下 `run_code` 还可能逃逸（这条是代码级推断，未实测）。

官方升级指南：`docs/upgrade-guide/v0.2.3-alpha.2/tool-registry-roots/guide.md`。其中 `:14` 给出注册表只保留 `get()` / `getAll()` 的新口径，`:16` 明列 `definitions()`、`schemas()`、`ResolvedToolSet` 被删除且 `restrict({ deny })` 现在接受未提供的名字，`:28` 再次说明 `schemas()` / `definitions()` 没有替代。

〔2026-12-01 新建〕

### P0-3：`blackpig_query({})` 名册不可用

- `blackpig-roster.mjs:515-517`：`if (typeof presets?.acquireScope !== 'function' || typeof tools?.view !== 'function') return null`。
- `blackpig-roster.mjs:656`：`const names = [...tools.view(lease.key).visible.keys()]`。
- 后果：`collectLive()` 返回 `null`，`blackpig_query({})` 返回 `live roster unavailable`，且错误文本 `live roster unavailable: agentPresets.acquireScope is missing`（`:2371`）错误地归因到 `acquireScope`；实际缺的是 `tools.view`。

这和 P0-2 是同一个根因：DSH 删了 `tools.view`。所以「守卫不安装」和「名册不可用」要一起修，不能只补一处。

〔2026-12-01 新建〕

## 五、P1：需适配的五处

1. **守卫的 `restrictableNames` 前置校验**（`guard-v10.mjs:2742-2803`）——光换 `getAll()` 不够。这段校验也得删或改写，否则 `restrictWith()` 仍会走降级路径，限制装不上。
2. **worklog 记不到 `apply_patch` 的路径** —— `blackpig-worklog.mjs:108` 已把 `apply_patch` 放进 `WRITE_TOOLS`，但 `blackpig-worklog.mjs:111` 的 `PATH_FIELDS` 只认 `file_path` / `filePath` / `path` / `target` / `filename`；而 `apply_patch` 的参数只有 `{ input: string }`（`packages/fs/tool-fs/src/apply-patch.ts:10`）→ `near` 查询会漏掉只用 `apply_patch` 的 worker。
3. **文件守卫不监听 `fs/delete-intent`** ★真漏洞 —— `blackpig-file-guard.mjs:1111` 的 `WATERFALLS` 只有 `['fs/write-intent', 'fs/edit-intent']`，而 `patch/plan.ts:78-81` 里删除走 `fs/delete-intent` → **`apply_patch` 的「删除文件」绕过黑猪的并发保护**。
4. **多文件 patch 中途被拒时 claim 悬挂** —— `patch/preflight.ts:146-157` 逐条 check 但不中止；`patch/index.ts:30-35` 只要有 refusal 就直接返回、不 commit；黑猪在 `blackpig-file-guard.mjs:1132` 登记的 claim 只在 `:1163-1177` 下游抛错时释放 → 前面已经登记的 claim 可能挂到 TTL（默认 600 秒）。
5. **`apply_patch` 首次写文件会被 stale 守卫拒一次** —— `blackpig-file-guard.mjs:679-685` 无基线时抛 `FS_STALE_NO_BASELINE`；而 `apply_patch` 的 preflight 用 `ctx.fs.readText()`（`patch/preflight.ts:65-67`）不 emit `fs/observed`，不建立基线 → 工人没先 `read` 就被拒一次。

〔2026-12-01 新建〕

## 六、确认没变的（原以为会坏，实际没事）

- **`tools/pre-execute` / `post-execute` 签名与 waterfall 契约**：`packages/core/tools/src/events.ts:18,41`、`pipeline.ts:270-273,577-580`，签名和 `next()` 契约都在。
- **`system-prompt/assemble`**：`guard-v10.mjs:3714-3812` 的监听仍然对得上。
- **`fs/write-intent` / `fs/edit-intent` / `fs/observed`**：`packages/fs/fs/src/index.ts:70,78,86,96`。
- **`ctx.tools.register()`**：API 没变。复核修正：实现位置是 `packages/core/tools/src/index.ts:166-175`；原稿写的 `contracts.ts:56-69` 实际是 `ToolDefinition` 接口契约，不是 `register()` 的定义处。
- **`ctx.tools.guard()`**：`index.ts:533`，API 没变。P0-2 的问题是 guard 根本没走到安装这一步，不是这个 API 改签名。
- **子代理全家**：`rootOf` 返回对象不是字符串（`index.ts:309-311`）、`listDescendants`（`:467-469`）、`startActivation`（`:261-276`）、`sendMessage`（`:386-392`）、`interrupt`（`:410-411`）、`agent/disposed` 载荷（`runtime-types.ts:300`）。
- **`agentPresets.list/acquireScope/composedPreset`**：`packages/preset/agent-preset-registry/src/index.ts:203,344,400-409`。
- **短码算法**：`mode-xxxxxxxx = 'mode-' + sha256(presetId).slice(0,8)`（`blackpig-roster.mjs:58-67`）——`blackpigmodel` 仍是 `mode-33e48bdb`。
- **`contextPressure` 投影**：`packages/llm/token-meter/src/projection.ts:32-50,70-78`。
- **会话持久化**：黑猪只走 `sessionQuery` / `session/event` / `snapshotEvents()`，**没有直接读写 `session.v4.jsonl`**，所以 SQLite 事件行迁移（`cbc645722621b8f26b912b3cb986f30369d881aa`）不影响它。
- **`apply_patch` 不是替代 write/edit**：它在 rc.5 就有（`packages/fs/tool-fs/src/index.ts:53` 默认 `false`），alpha3 改为 `applyPatch: config.applyPatch ?? config.edit`（`:66-69`）；编辑开启时模型看到的仍是 `apply_patch` 和 `edit` 并存。
- **`apply_patch` 仍走通用 pipeline**：它是普通 `ctx.tools.register(defineTool(...))`（`apply-patch.ts:17-50`），pre/post 事件照发。
- **React 19 / 连接器 / Office / 音频 / IM**：黑猪没有 client entry（`package.json:7-31` 只有 `.mjs` 和 `cordis.patch.yml` 这类 bundle 内容），这批客户端功能不构成黑猪升级阻塞。

〔2026-12-01 新建〕

## 七、P2：可选增强

- `subagents.selectModel(childId, selection, authority, signal)`（`index.ts:427-433`）——可给 worker 指定模型。
- `SubagentPromptRequest.content` 支持图片（`control-types.ts:78-92`）——可发图给 worker。
- `compositionInventory()`（`agent-preset-registry/src/index.ts:414`）——可改进 PTC 模式识别。
- `compat.detectControlApi` 的 `tools.definitions()` 探针（`compat.mjs:297`）——只影响诊断，不影响守卫主路径。

这些都不改变「现在不升级」的结论，属于以后适配时可以顺手做的增强。

〔2026-12-01 新建〕

## 八、两个查不到的

1. **`0.2.2-rc.5` 的支持截止日期** —— 官方仓库没有 EOL / support window 声明；截至 2026-12-01 检索未找到。这是「未找到」，不是「官方确认没有」。
2. **`0.2.3` 什么时候走出 alpha** —— 没有公开路线图；截至 2026-12-01 没有可核实的日期。

〔2026-12-01 新建〕

## 九、调研方式与局限

- **纯静态对照**：原调研读了黑猪 13 个源文件 + DSH alpha3 的 30 个源文件/文档。黑猪的 13 个源/配置文件（11 个 `.mjs` + `package.json` + `cordis.patch.yml`）本轮已按落盘包核对；DSH 侧本轮抽样复核了 17 个关键源文件/文档（含工具注册表、fs/patch、子代理、preset、token-meter 与升级指南），**「30 个」这个总数引自调研，未复核**。
- **没有在 alpha3 上真跑黑猪** —— 只读要求，且本机 Node 24.21.0 不满足 alpha3 的 Node 下限。
- 所以以上「会坏」都是**代码级推断**，不是实测。真要升，必须先按《DSH 升级时的黑猪适配清单》在独立 HOME 里验，尤其要验证守卫是否真的安装、删除文件是否被并发保护拦住、`apply_patch` 首写和拒绝回滚是否符合预期。

〔2026-12-01 新建〕