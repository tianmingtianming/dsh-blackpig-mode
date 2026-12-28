> **归档说明（2026-12-01 归档）**：这是 **2026-11-30** 的《黑猪工具面重设计》最终定稿（v3）。23 项已全部收口（22 项实际改动，第 23 项按决定保持不改），并随 `dsh-blackpig-mode` **v1.1.0** 发布。本文是设计过程记录，回答「当时为什么这么定」，**不是现行做法**；现行工具面、`mode-xxxxxxxx` 短码、`interrupt` 默认值等事实见主目录《黑猪工具面重构结果（现行事实）》，并按其中的活指针现查各现行卡。正文原样保留，未删改。 〔2026-12-01 改·归档〕

关键词：23 项改动, 黑猪工具面重设计, 团队开关显隐, mode-xxxxxxxx 短码, blackpig_query({near:"*"}) 〔2026-12-01 改·收尾〕

---

# 黑猪工具面重设计 —— 最终定稿版（23 项改动）

本卡最近全文复核：2026-12-01

> **状态**：**最终定稿（v3）。只描述改动，不改任何代码。** 本文件是唯一交付物；本轮没有动过 `<pkg>` 下的任何文件。
> **取证基线**：`C:\Users\Administrator\.dsh\profiles\desktop\node_modules\dsh-blackpig-mode`（下文简写 `<pkg>`）；
> 宿主源码只读取自 `C:\Users\Administrator\AppData\Local\Programs\DeepSeek Harness\resources\app.asar.unpacked\dsh\node_modules\@deepseek-ai\...`（下文简写 `asar:/...`，即 asar 内同路径）。
> 所有 `path:line` 均为**本次重新打开文件逐行核对**所得（核对结果见 ⑨ 附：本次读过的文件与证据）。
>
> **v3 相对 v2 的唯一实质变化：工具面重新设计。**
> **v2 的「改动 6（名单层挂 `send_to_subagent` 的 `inspect`）」整项作废**，并入本次**新增的查询工具 `blackpig_query`**（普通查询不投递、不打断；但无参名册在缓存未命中时会派探针并写工具表缓存，见 ④ 改动 11）。 〔2026-12-01 改·事实〕
> 其余工具改为只做一件事：`blackpig_subagent_preset`（只管派活）、`blackpig_send_to_subagent`（只管发消息，**`inspect` 删除**）、`blackpig_stop_subagent`、`blackpig_file_info`。
> 由此 v2 里「批次 B：`inspect` 前置返回 / `messageRequired:false` / `inspect`+`interrupt` 会误打断 worker」这一整组风险**不再存在**（该分支被删掉，而不是被前置）。
> 🔴 **2026-12-01 事实更正**：`blackpig_query` 不是「纯只读 / 零副作用」：无参名册在工具表缓存未命中时会派一个一次性探针子会话（`PROBE_PROMPT`）并写 `preset-tools-cache.json`；它不投递消息、不打断、不写业务文件。下文所有「纯只读 / 只读」表述均按此更正读。 〔2026-12-01 改·事实〕

---

## 本文件使用须知（**先读这一节**）

1. **本文描述「改动前的现状 + 改法」，不是「改完之后的样子」。** 所有 `path:line`、代码片段、返回字段、输出格式一律按**改动前**的仓库状态书写。它是**施工图**，不是竣工图。
2. **⚠️ 工具名一律用旧名（除 `blackpig_query` 这一个新名）**：
   - 旧名（现状）：`subagent_preset` / `send_to_subagent` / `stop_subagent` / `file_info`；
   - 新名（本次上线）：`blackpig_subagent_preset` / `blackpig_send_to_subagent` / `blackpig_stop_subagent` / `blackpig_file_info` / **`blackpig_query`（全新，旧库里没有对应物）**。
   - **为什么用旧名写正文**：改动 4（改名）的同步面清单必须能对着**改动前**的代码逐行 grep 得到；若正文写新名，施工时反而找不到落点。
   - **改动 4 落地后，本文所有旧名需同步改新名；逐个判断，禁止全局替换** —— 文件里有大量**宿主**工具名（`send_message` / `list_agents` / `interrupt_agent` / `send_message` / `team_task_*` / `todo_write` / `read_image` / `run_code`）与**历史说明**（如「故意避开宿主的 `send_message`」），全局替换会把这些一起改错。逐处清单见 ④ 改动 4。
3. **编号口径**：**23 项改动，编号 1–23**（与本轮任务书的 A/B/C/D/E/F 六组一一对应，见 ② 表末的组映射）。本文件**不再有** v2 的 `1c` 子项、`T1–T3` 待办、`独立核查项 19`、`19.0–19.4` 这类平行编号 —— 它们已全部折叠进 23 项里的具体条目（折叠关系见 ① 的「从 v2 到 v3 的归档表」）。
4. **状态标注（每项都必须同时给两个）**：
   - **`已验证（现象/代码事实）`** = 该问题/该行为在源码里客观存在、行号与原文已逐行核对；
   - **`未验证（改动后效果）`** = 改完之后的行为，必须按 ④ 真机跑过才能升级为已验证。
   - **本文件没有任何一项「改动后效果」被标成已验证。**
5. **行号基准（本次实测，`LF` 切分）**：
   `guard-v10.mjs` **3,823** 行 / `blackpig-roster.mjs` **2,952** 行 / `subtalk.mjs` **1,134** 行 / `blackpig-watchdog.mjs` **2,578** 行 / `blackpig-missions.mjs` **480** 行 / `file-info.mjs` **859** 行 / `cordis.patch.yml` **500** 行 / `check.ps1` **461** 行 / `verify.ps1` **1,040** 行 / `README.md` **838** 行。
   （v2 写 `guard-v10.mjs` 3,822 行、`file-info.mjs` 858 行 —— 那是 PowerShell `Measure-Object -Line` 对**末尾无换行文件**的差一（少算最后一行）；本次统一按 `LF` 切分计数。）
6. **两套「团队工具」名字不要混**：
   - **宿主**的三个团队控制工具 = `send_message` / `list_agents` / `interrupt_agent`（`guard-v10.mjs:281-283`）；另有 `team_task_*` 四个（`:284-287`）；本部署 `tool-subagent-control.config.interrupt: false` 使 `interrupt_agent` 不注册（功能由 `blackpig_stop_subagent` 覆盖），实际团队开增量为 6。 〔2026-12-01 改·事实〕
   - **黑猪自造**的四个工具 = `file_info`（`:233`）/ `send_to_subagent`（`:245`）/ `stop_subagent`（`:246`）/ `subagent_preset`（`:276`）。
   **本文凡是写「遮蔽三工具」一律指宿主那三个**，改动 1 只动它们，不动黑猪自己的四个。

---

## ① 修订记录（v1 → v2 → v3）

### 1.1 一句话

v2 把「名单/详情查询」挂在 `send_to_subagent` 的 `inspect` 参数上 —— 那是个**写路径工具兼职只读查询**，它带来两个纯增量风险（`inspect:true` 与默认 `interrupt:true` 同传会**真的打断 worker**；`inspect` 必须在 `targetOf` 之前 return，否则名单层会被「一个都没给」抛错挡掉），并且与「复用拦截要给候选」的设计纠缠在一起。
**v3 把这件兼职拆掉**：新开一个**查询工具** `blackpig_query`（四个模式靠参数区分），`send_to_subagent` 回归「只发消息」。工具面从「4 个」变成「5 个」，但**每个工具的语义都变简单了**；除无参名册的探针/缓存写入外，其余查询路径**结构上不可能**触发 `interrupt` / `targetOf` / `briefGaps`。 〔2026-12-01 改·事实〕

### 1.2 从 v2 到 v3 的归档表（**旧编号已全部作废，只作历史参考**）

| v2 编号 | v2 说的是什么 | v3 归档到 | 处理 |
|---|---|---|---|
| 改动 1 / 1c | 三宿主工具随团队开关显隐 + sync 触发点 | **改动 1** | 保留（1c 折进 1，不再单列） |
| 改动 2a | `guard-v10.mjs:279-280` 过期注释 | **改动 2** | 保留并**扩大**（4 处注释 + 到底几个的口径） |
| 改动 2b | `cordis.patch.yml:265-266` 注释 / `:270 interrupt: false` | **改动 3** | 保留并**补上被删掉的数字重算** |
| 改动 3 | 人格第 88 行改写 | **改动 5** | 保留（新名同步进改写稿） |
| 改动 4 | 删 461 B 逐字重复 + 重写 `subtalk.mjs:624-627` | **改动 16** | 保留（并补 `verify.ps1:890` 连带断言） |
| 改动 5 | 人格加「报告核对」两句 | **改动 6** | **重写**：必须**合并进 `:82` 段**，且扩成 7 条（打回 5 次 / 连续 2 次同处 / CLOSE 后才汇报 / 并发 >2 的口径 / 停下三件事） |
| **改动 6** | **名单层挂 `send_to_subagent` 的 `inspect`** | **改动 11**（`blackpig_query({})` / `{near}` / `{near:"*"}`） | **整项作废**，功能并入新工具 |
| 改动 7 / 7a / 7b / 7c | 详情层（最后一条 `assistant/message` + 64 KB + `ctx %`） | **改动 11**（`{detail}` 模式） | 保留细节（64 KB / 32 KB+4 KB 截断写死复用） |
| 改动 8 | `send_to_subagent` 参数改造（`inspect` 必须前置返回） | **改动 4**（改名的同步面之一：删 `inspect`） | **整项作废**：`inspect` 不再存在，无需前置 |
| 改动 9 | `turn-stopping` 钩子清欠账 + T1 缓存 | **改动 15**（台账提醒文案改写） | **改向**：不再「steer 多跑一步」，改为**只改写台账提醒文案**（成本论证见 ④ 改动 15） |
| 改动 10 | watchdog 冷读 BUG（加 `await` + 5 签名 async + `setInterval`） | **改动 17** | 保留（细节全部保留，见 ④ 改动 17） |
| T1 `readMissions` 缓存 | 台账读盘加 memo | **改动 23「不改」清单** | 挂到「本批不做」并说明理由 |
| 改动 11 | `file_info` 加 mtime | **改动 22** | 保留（细节全部保留，含 `MAX_BYTES` 预算影响） |
| 改动 12 | 四工具统一 `blackpig_` 前缀 | **改动 4** | 保留并**扩面**（新增 `DELEGATION_TOOLS` / `FAILED_STEPS_EXEMPT`） |
| 改动 13 | 预设短码 `mode-<8位>` + 报错不列名 + 人格一句 | **改动 9 / 改动 10 / 改动 8** | 拆三段：9=短码渲染+两道 self-preset 闸+reuse-mode-mismatch；10=报错不列名+description；8=人格两句 |
| 独立核查项 19（19.0–19.4） | `contextPressure` 全包调用点审计 | **改动 18**（S1-19 三态）**+ 改动 19**（`[CTX-HIGH]` 静默漏评）**+ ④ 改动 11 的 ctx 读法** | 保留（审计表见 ④ 改动 18 的 18.0） |
| （v2 完全没有） | 复用拦截回执不再给候选 / 删 `Overlap:` 与 `Reuse candidate:` | **改动 12 / 改动 13** | **新增** |
| （v2 完全没有） | `agent/disposed` 抓 `contextPressure` 写 worklog | **改动 14** | **新增** |
| （v2 完全没有） | `list: true` 被失败账本粘滞阻断 | **改动 20** | **新增** |
| （v2 完全没有） | `interrupt` 默认改 false（含 YAML 覆盖） | **改动 21** | **新增**（v2 只说 `cordis.patch.yml:270` 的 `interrupt_agent`，不是这个） |
| （v2 完全没有） | 静默吞错分级处置（A 级 3 / B 级 4 / C 级 158） | **改动 23（不改）+ ③ 末「静默吞错的处置」** | **新增** |

### 1.3 v3 相对 v2 的性质变化（写给评审看）

| 维度 | v2 | v3 |
|---|---|---|
| 只读查询走哪条路径 | `send_to_subagent({inspect:true})` —— 与写路径共用 `execute`，靠「前置 return」隔离 | **独立工具 `blackpig_query`** —— 独立 `register()`、独立 `execute`，与写路径零共用 |
| `inspect`+`interrupt` 误打断 worker | **高危，必须靠位置写死防住** | **结构上不存在**（`send_to_subagent` 不再有 `inspect`） |
| `messageRequired:false` | 要改共用规范化函数 `applyToTools` | **不需要了**（`blackpig_query` 根本没有 `message`） |
| `render` 出假回执 | 必须分流，否则输出 `message accepted into the inbox of …` | **不需要了**（新工具自带 `render`） |
| `Overlap:` / `Reuse candidate:` | 保留 | **删除**（实测无行为价值，见 ④ 改动 12 / ④ 改动 13） |
| 复用拦截回执 | 给 ≤3 个候选 | **不给候选**，只指路 `blackpig_query({near})` |
| 工具个数 | 4 | **5**（+`blackpig_query`） |

---

## ② 改动清单表（**23 项**）

> 「文件·位置」列全部是**改动前**的实测行号。同一项涉及多文件时按「主落点 / 次落点」排列。

| # | 组 | 标题 | 主文件·位置 | 规模 | 风险 | 验证状态 |
|---|---|---|---|---|---|---|
| **1** | A | `send_message`/`list_agents`/`interrupt_agent` 收进团队模式开关显隐（本部署 `interrupt_agent` 不注册，实际 +6） | `guard-v10.mjs:2000`（`isCoordinatorTool`）+ 5 个调用点 `:2397/:2618/:2834/:2969/:3613` + 快路径 `:2398-2405` + 新增 sync 触发 | 中（约 30–60 行） | **高**：判据进三处同源逻辑（`deny`/guard/投递层），判错会整体窄化或漏放 | 现状与代码路径**已验证**；新判据行为**未验证** |
| **2** | A | 修 `guard-v10.mjs` 4 处过期注释 + 定死「到底几个」 | `:41-42`、`:279-280`、`:2428-2432`、`:2785`（并同步 `:2440`/`:2451` 的「6 个」、包内 README 的团队工具数量段「7 个」） | 极小（纯注释） | 低（文本），但**口径不定死会继续自相矛盾** | 原文逐字**已验证**；改后**未验证**  〔2026-12-01 改·引用〕 |
| **3** | A | `cordis.patch.yml:265-266` 注释删 + `:270 interrupt: false` + 重算两个矛盾数字 | `cordis.patch.yml:262-263`（1,702 B/常驻）、`:265-266`（省约 514 B）、`:270` | 极小 | 低（配置），但**数字不重算就是把已知错误留在注释里** | 原文与两个数字**已验证**；改后字节数**未验证** |
| **4** | A | 五工具改名 `blackpig_` 前缀（含删 `inspect`） | `guard-v10.mjs:233/:245/:246/:276`、**`:1583` `DELEGATION_TOOLS`**、**`:1586` `FAILED_STEPS_EXEMPT`**；`cordis.patch.yml:70/:72/:88/:367`；`check.ps1:391-411`；`verify.ps1:706/:886/:890`；各模块 `TOOL_NAME` | 中（约 25–40 处字符串） | **中–高**：漏一处 `DEFAULT_KEEP` ⇒ `:2834` 直接硬拒；漏 `FAILED_STEPS_EXEMPT` ⇒ **派不出去 → 记失败 → 更派不出去**死循环 | 全部落点**已验证**；改后效果**未验证** |
| **5** | B | 人格第 88 行改写（删三工具引用、保留权限原则、`interrupt_agent` 例换 `stop_subagent`） | `cordis.patch.yml:88` | 极小（整行替换） | 低（文本），但**会改变模型行为** | 原文逐字**已验证**；改后**未验证** |
| **6** | B | 人格**合并段**：报告回来按 brief 逐项核对 / 不合格打回 / 5 次或连续 2 次同处判失败 / 合格才 CLOSE 才汇报 / 并发 >2 口径 / 停下说清三件事 | `cordis.patch.yml:82`（**必须与现有那句合并，不得新起段**） | 小（约 1,084 B 追加进同一段） | **中**：新起段会触发 `verify.ps1:749` 的「段数=10」断言失败 | 锚点与段数断言**已验证**；改后**未验证** |
| **7** | B | `pwsh`/`run_code`/`web_fetch` 三工具注明（写在工具名旁的索引里） | `blackpig-roster.mjs:730-788` `renderNumberedTable`（落点待定，见 ④ 改动 7） | 小 | 低；但**名册字节数会涨**，且 `run_code` 被 `:2000` 硬拒、可能根本不出现在索引里 | 「三者不在黑猪工具面上」**已验证**；落点**未定** |
| **8** | B | 加「缺工具先换模式」+ 改 `:74` 的取值口径 + 删两处「知道 id 也能派」 | `cordis.patch.yml:74`；`blackpig-roster.mjs:2858`、`:899`（另见 `:2859`） | 极小 | 低（文本） | 原文**已验证**；改后**未验证** |
| **9** | C | 预设标识改 `mode-<8位短码>`（渲染四处 + 两道 self-preset 闸先解析再比 + `reuse-mode-mismatch` 文案回映射） | `blackpig-roster.mjs:925/:940/:943/:947`；`：2559-2565`、`:2795-2803`；`：2468-2476` | 中（约 25–40 行） | **中**：解析放在 self-preset 闸之后 ⇒ 两道自派闸同时失效；回执把真实名打回模型 ⇒ 短码白做 | 背景数据与代码事实**已验证**；改后**未验证** |
| **10** | C | `unknown-preset`(`:2846`) / `preset-required`(`:2338`) 报错不列预设名 + `preset` description(`:2873`) 与总描述(`:2858`) 同步改 | `blackpig-roster.mjs:2841-2849`、`:2332-2343`、`:2856-2866`、`:2871-2874` | 小 | **中**：只改 `:2846` ⇒ 94% 的真实路径（根本不填）原样漏过 | 原文**已验证**；改后**未验证** |
| **11** | C | **新增查询工具 `blackpig_query`**（无参名册可能派探针并写缓存；其余 `near` / `detail` / `search` 只读） | 新模块（建议 `blackpig-query.mjs`）+ `cordis.patch.yml` 插件行 + `guard-v10.mjs:233-276` 保留集 | **大**（约 250–400 行） | **中–高**：新工具面；`near` 拒错会挡住全部派活前的查询；`search` 必须用宿主 `filterEvents` 并截到自己之前 | 接口事实（`filterEvents` / `readSession` / `listDescendants`）**已验证**；产出**未验证** 〔2026-12-01 改·事实〕 |
| **12** | D | 拦截回执不再给候选（只写「N reusable worker(s) exist …」） | `blackpig-roster.mjs:2275-2279` 的调用点 + 函数去留 | 小 | 低–中：模型失去「复制 id」的捷径，必须自己 `blackpig_query` | 调用点**已验证**；改后**未验证** |
| **13** | D | 删 `Overlap:` 与 `Reuse candidate:` 两行 | `blackpig-roster.mjs:1407-1439`、`:1443-1467`、`:1829-1892`、`:2667-2673`、`:1473`；**`verify.ps1:878-879`** | 中（约 −200 行） | 中：`rememberDispatchPaths` 同时删会让 5 个状态函数变成死代码，要一并判 | 实测触发率**已验证**（Overlap 16/120、改变行为 0；Reuse candidate 真实回执 0）；改后**未验证** |
| **14** | E | `agent/disposed` 里抓 `payload.agent.session` 的 `contextPressure` 写 worklog（先抓再释放） | `blackpig-roster.mjs:2160`（现有监听）+ `blackpig-worklog.mjs` record 加 `ctxPct` | 小–中 | 中：时序写反（先释放再抓）会永远读不到；监听器抛错虽被宿主兜住但会丢台账 | 时序链**已验证**（`dispose()` → `agent/disposed` → `notifySettlement` → `subagent/end`）；产出**未验证** |
| **15** | E | 台账提醒文案改写（`worker alive, still running` → `reported N ago (completed, X KB), unconfirmed` / `no report`） | `blackpig-missions.mjs:419-438` `missionStatusOf` | 小 | 中：`missionStatusOf` 是 `unclosedBlock` 的唯一状态来源，改错会让所有 `UNCLOSED:` 行失去信息 | 现状**已验证**；改后**未验证** |
| **16** | F | 删 461 B 逐字重复 `:2881-2883`（保留 `:2880`）+ 重写 `subtalk.mjs:624-627` 的 `message.description` + 改 `verify.ps1:890` | `blackpig-roster.mjs:2881-2883`、`subtalk.mjs:624-627`、**`verify.ps1:890`** | 极小 | 低（若删多一行就丢 221 B 的 inventory worker 纪律） | 两处原文逐字比对 + 字节实测**已验证**；改后**未验证** |
| **17** | F | watchdog 冷读 Promise 判断写反（`:1348` 加 `await`）+ 5 函数改 async + `setInterval:2452` 加 `void`+catch | `blackpig-watchdog.mjs:1347-1358`、`:2082`、`:2173`、`:1615`、`:1935`、`:2516`、`:2452` | 小改 BUG、**大改连带面** | **中–高**：修好后冷读**首次真正生效**；`watchdogTick` 同步→异步属**破坏性变更** | BUG 与连带面**已验证**；修后**未验证** |
| **18** | F | 复用门槛 S1-19 三态判定（`skip` / `percent undefined` / `number`）；现行输出为名单里的 `ctx=unknown` | `blackpig-roster.mjs:1503-1508`（`contextOccupancyOf`）、`:1722-1789`（`queryWorkerList`；过滤 `:1756`、展示 `:1783-1785`） | 小（约 20–30 行） | **中**：原改的是「谁会进推荐」的唯一闸门；写错会推荐一个已爆窗的 worker | 现行三态契约**已验证**；改后**未验证**；原诊断函数已删除，见 ④ 改动 18 〔2026-12-01 改·事实〕 |
| **19** | F | `[CTX-HIGH]` 静默漏评：`watchdog.mjs:1984` 加 warn；并核实 `:1987`/`:1998` 是无害 `continue`（普通语句，不是 catch） | `blackpig-watchdog.mjs:1981-1998`、`:2058` | 小 | 低（只加可观测性，**不改投递判定**） | 三条分支**已验证**；改后**未验证** |
| **20** | F | `list: true` 被粘滞失败账本阻断：`guard-v10.mjs:1789` 后加 `if (exec?.arguments?.list === true) return undefined` | `guard-v10.mjs:1787-1835`（`inspect()`），账本写入 `:1778` | 极小（1 行） | 低；但**文案不许改**（`:1732-1734` 是对的） | 机制（`FAILED_STEPS_KEY` / TTL 30 min / 只按工具名拦）**已验证**；改后**未验证** |
| **21** | F | `interrupt` 默认改 false（代码 + YAML 覆盖） | `subtalk.mjs:717-719`、`:468`、`:885`；**`cordis.patch.yml:406`**；包内 README 的 interrupt_agent 参数段 | 小 | **中**：只改代码不改 YAML ⇒ 配置覆盖代码默认，**改动无效** | 三处代码事实**已验证**；改后**未验证**  〔2026-12-01 改·引用〕 |
| **22** | F | `file_info` 加 `mtime` + `mtimeMs` | `file-info.mjs:194-203`、`:215-244`、`:479-488`、`:504-565`、`:679`、`:616-620`、`:735-741`（+ `:126` `MAX_BYTES=8192` 预算） | 小（约 25–40 行） | 低–中：`additionalProperties:false` 漏改 ⇒ `ToolOutputError`；**加字段会吃掉 `listing` 可用条数** | 现状（无 mtime、`version` 内含 `mtimeNs`）**已验证**；改后**未验证** |
| **23** | F | 工具面缓存不过期 —— **不改**（用户已定：工具不常变，下次派活实测就能发现） | 无 | 0 | — | 决策**已验证**（用户裁定）；观感**未验证** |

**分组映射**：A 工具面 = 1–4；B 人格 = 5–8；C 名册与预设 = 9–11；D 复用拦截 = 12–13；E 台账与 ctx = 14–15；F 修 BUG = 16–23（23 是「不改」项）。

**计数**：
- 「现象/代码事实已验证」= **23 项全部**；
- 「改动后的实际效果已验证」= **0 项**（全部需按 ④ 真机跑过）；
- 「不改而只记录」= **1 项**（#23），另加 ⑤「静默吞错的处置」里 **C 级 158 处不动**。

---
## ③ 同批依赖表（**必须同批上线 / 谁缺谁不能发**）

> 这一节是**发版闸门**：不满足就宁可整批不发，不允许「先发一半」。
> 本轮用户明确点名的 5 组硬依赖（**遮蔽三工具 ↔ `interrupt:false`、人格改名、`blackpig_query` 上线**；**改名 ↔ 所有引用点 + `DELEGATION_TOOLS` + `FAILED_STEPS_EXEMPT`**；**短码 ↔ 报错不列名 ↔ 两道 self-preset 闸**；**`interrupt` 默认 ↔ `cordis.patch.yml:406`**；**删 461 B ↔ `verify.ps1:890`**）在下表里分别记为 **D1 / D2 / D3 / D4 / D5**，是**不可拆**的。

### 3.1 依赖表

| 依赖 | 涉及改动 | 依赖对象 | 性质 | 缺了会怎样（已论证） |
|---|---|---|---|---|
| **D1** | **1**（遮蔽三工具） | **3**（`cordis.patch.yml:270 interrupt:false`）+ **5**（人格改名/删三工具引用）+ **11**（`blackpig_query` 上线） | **硬（同批）** | ① 只上 1 不上 3：`interrupt_agent` 与 `blackpig_stop_subagent` **并存**，模型有两个「打断」工具且人格不提前者（人格 `:88` 现在还在教 `interrupt_agent`）。② 只上 1 不上 5：人格教模型调一个**已被遮蔽**的工具 ⇒ 死文本 / 报错。③ 只上 1 不上 11 且 12/13 已上：复用拦截回执让模型「想清楚哪个 worker 做过相关工作，想不起来就 `blackpig_query({near})`」—— **而 `blackpig_query` 不存在** ⇒ 模型唯一的补救路径断了，只能瞎猜或 `fresh`（见 D3） |
| **D2** | **4**（改名，含删 `inspect`） | **所有引用点**（`DEFAULT_KEEP` 4 行 / `DELEGATION_TOOLS` / `FAILED_STEPS_EXEMPT` / `cordis.patch.yml` 4 处 / `check.ps1` / `verify.ps1` / 各模块 `TOOL_NAME` 与 description 交叉引用）| **硬（拆开即静默失效）** | ① 名字改了而 `DEFAULT_KEEP`（`guard-v10.mjs:233`/`:245`/`:246`/`:276`）没改 ⇒ `isCoordinatorTool`(`:2000`) 判否 ⇒ `:2834` **一调就死**，报 `is not on the coordinator's tool surface`，日志里**没有任何「名字对不上」的线索**。② 漏 `:1583 DELEGATION_TOOLS` ⇒ 派活闸门（安装失败必改派）**认不出新的派活入口**，闸门形同不存在。③ 漏 `:1586 FAILED_STEPS_EXEMPT` ⇒ **死循环**：`subagent_preset` 派活失败被记进 `FAILED_STEPS_KEY` 账本 → 下一次派活被同一条闸门拦下（「上一步失败，派一个 worker 去解决」）→ 又失败又记账 → **永远派不出去**。这是本项**最隐蔽、最难现场定位**的一种坏法 |
| **D3** | **12 / 13**（复用拦截不给候选 / 删两行） | **11**（`blackpig_query` 上线）| **硬（同批）** | 12 的新回执把「想不起来」的补救路径**唯一地**指向 `blackpig_query({near:"<path>"})`；13 删掉 `Reuse candidate:` 后模型也失去了「回执里直接抄一个 id」的捷径。若 11 未上而 12/13 先上 ⇒ 模型**没有任何手段**查到可复用 worker 的 id8/`reuseId` ⇒ 要么瞎填 `reuseId`（被 `reuse-unknown-id` 拒），要么一律 `fresh`（白丢上下文）。**反过来**：11 先上而 12/13 未上 ⇒ 无害（多一个能查的工具），可以接受 |
| **D4** | **9**（短码）| **10**（报错不列名）+ **两道 self-preset 闸**（`:2559-2565` / `:2795-2803`）+ **8**（人格两句）| **硬（同批）** | ① 只发 9 不发 10：名册里是 `mode-a3f9c2e1`，报错里仍把 `web-agent` 等真实名全列出来 ⇒ **报错变成廉价名册**，模型可以继续靠猜名字派活（实测 94% 的派活根本没查名册），短码白做。② 只发 10 不发 9：报错要求填 `mode-…`，名册里却没有 ⇒ **谁都派不了活**（本节最危险的半成品）。③ **解析顺序错**（把 `shortCode → presetId` 的解析放在 `:2559` 与 `:2795` 这两道闸**之后**）⇒ 闸拿到一边是短码、一边是真实 id，`presetId === selfId` **永远不等** ⇒ **两道「派给自己」的闸同时静默失效** ⇒ 模型可以派出一个「自己」，得到一个**不能再派活的 sub-coordinator** |
| **D5** | **21**（`interrupt` 默认 false）| **`cordis.patch.yml:406` 的 `interruptBeforeSend: true`** | **硬（同批，且必须同一次提交）** | `super` 代码默认在 `subtalk.mjs:468`（`config?.interruptBeforeSend !== false`）读的是 **YAML 的值**；YAML `:406` 写死 `true` ⇒ **只改代码默认是无效改动**（YAML 覆盖之）。只改 YAML 不改代码 `:468` / `:717-719` ⇒ 没配 YAML 的部署仍是 `true`，两处漂移。还要同步 `:885` 里那句「`send_to_subagent` already requests an interrupt」—— 默认变 false 之后这句话**变成假话** |
| **D6** | **16**（删 461 B 重复） | **`verify.ps1:890` 的断言** | **硬（同批）** | `verify.ps1:883` 定义的 `$inputNeedle`（`'If the task is exploratory or its scope is a broad area, write `none`'`）在 `:890` 被断言**必须存在于 `subtalk.mjs`**。而 16 的重写目标正是**删掉** `subtalk.mjs:624-627` 里那句话 ⇒ 不改 `:890` ⇒ **verify.ps1 立刻报 `send_to_subagent 的 message 参数缺 INPUT none 说明`**，一次「正确的删除」会被自检判成回归 |
| **D7** | **17**（冷读 `await`）| 5 个函数签名（`:2082` tick / `:2173` reconcileAll / `:1615` reconcileParent / `:1935` sweepContext / `:2516` watchdogTick 导出）+ `setInterval`(`:2452`) | **硬（不写全就崩）** | 只把 `:1348` 改成 `await` ⇒ 上游非 async ⇒ **`SyntaxError`**；改成 async 但 `:2452` 的 `setInterval` 不 `void`+catch ⇒ **unhandled rejection**（既不会 warn，也可能把进程带走） |
| **D8** | **17** | `watchdogTick` 导出 API（`:2516`）| **硬（破坏性变更）** | 它是**导出同步函数**、返回 `boolean`；改 async 后变 `Promise<boolean>`，同步断言 `watchdogTick() === true` 的调用点与离线单测都会坏。必须写进 PR 的 breaking change 段 |
| **D9** | **6**（人格合并段）| `verify.ps1:745-749` 的「段数 = 10」断言 | **硬（同批）** | 人格按 `\r?\n\r?\n` 切段，`:749` 断言 `$personaParas.Count -ne 10` 就报错。**新起一段 = 11 段 ⇒ 自检失败**。所以 6 的内容**必须合并进 `:82` 那一段**（追加到该段末尾，不新增空行）|
| **D10** | **22**（`file_info` 加 mtime）| 无 | **独立（可单独发、单独回滚）** | 不依赖任何其它改动；它只**加字段**，不改工具名、不改 keep、不改人格。**唯一顺序约束**：若与 4（改名）同批，`OUTPUT_SCHEMA` 与 `description` 要在**同一份 diff 里改全** |
| **D11** | **14**（`agent/disposed` 抓 ctx）| 宿主事件时序（`dispose()` → `agent/disposed` → `notifySettlement` → `subagent/end`）| **硬（顺序写反就读不到）** | 若把抓取放在 `subagent/end` 监听里 ⇒ 那时 agent 已摘除（`manager.ts:1102` 先 `this.resident.delete(childId)`，`:1108` 才发 `subagent/end`）⇒ **永远读不到**。必须挂在 `:2160` 现有的 `agent/disposed` 上，且**先抓 ctx 再释放**（`:2164-2166` 的 `releaseDispatchClaimsOf` 等）|
| **D12** | **18**（三态）| **13**（删 `Reuse candidate:`）| **软（同批更省事）** | 18 的「未知候选」输出（`Reuse? <id8> (<state>) — ctx unknown (<reason>); decide yourself or dispatch fresh`）与 13 要删的 `Reuse candidate:` 是**同一段渲染代码**（`:1878-1891`，历史行号）。分开改 = 两枚 patch 改同一个函数体，必然冲突。**13 删完后 `reuseCandidateFor` 的推荐路径整条消失**，18 的三态加固原本只剩 `reuseCandidateDiagnose` 这一处消费方；该函数已于 2026-11-30 批次 9 连同 8 个相关死符号删除（共删 8,632 字节），现行三态落点改为 `contextOccupancyOf` + `queryWorkerList`（`blackpig-roster.mjs:1503-1508` / `:1722-1789`）→ 见 ④ 改动 18 的处理建议。 〔2026-12-01 改·事实〕 |
| **D13** | **20**（`list:true` 放行）| 4（改名，`DELEGATION_TOOLS`）| **软（但强烈建议同批）** | 20 的修法是在 `inspect()` 里**按参数**放行；`inspect()` 的入口判据是 `DELEGATION_TOOLS.has(toolName)`（`:1789`）。改名后这个 set 里是新名 ⇒ 20 的补丁**必须**放在改名之后的那个 `inspect()` 版本上，否则补丁位置对不上（本项是 1 行，冲突成本低，但漏合就会「粘滞失败」原样留着）|
| **D14** | **7 / 8**（索引与人格文本）| **11**（`blackpig_query`）+ **9/10**（短码）| **软** | 这三项的文本都在「模式名册」上；11 一上线，名册的**主要消费者**从 `subagent_preset({list:true})` 变成 `blackpig_query({})`，7/8 的措辞要写成「名册里的 `mode-xxxxxxxx`」而不是「`subagent_preset` 回执里的」—— **措辞不统一会让模型两处对照**。建议 7/8 与 9/10/11 同一次 PR |

### 3.2 依赖图

```
   ┌──────────────────────────────────────────────────────────────────────┐
   │ 批次 A：团队开关显隐（最小闭环，必须整包上线）                          │
   └──────────────────────────────────────────────────────────────────────┘
        改动 1（isCoordinatorTool 拿 agent + 5 个调用点同传）
          │  ↳ 1 内含 sync 触发点（agent/status 监听 + 快路径比较 + 可选定时）
          │
          ├──► 改动 3（cordis.patch.yml:270 → interrupt:false，并重算 1,702 B / 514 B）  [D1]
          ├──► 改动 5（人格第 88 行 → stop_subagent，删三工具引用）                      [D1]
          ├──► 改动 11（blackpig_query 上线）                                           [D1]
          └──► 改动 2（4 处过期注释 + 定死几个）                                        [软，可紧随]

   ┌──────────────────────────────────────────────────────────────────────┐
   │ 批次 B：人格（纯文本，与 A/C 合批最省冲突）                            │
   └──────────────────────────────────────────────────────────────────────┘
        改动 6（合并进 cordis.patch.yml:82，不新起段）        [D9 ← 段数=10 断言]
        改动 4（五工具改名 + 删 inspect）  ←—— 硬依赖见 D2，与 A/B/C 全部合批
        改动 7（三工具索引注明）
        改动 8（:74 取值口径 + 删两处「知道 id 也能派」）      [D14]

   ┌──────────────────────────────────────────────────────────────────────┐
   │ 批次 C：名册 / 预设 / 新查询工具                                        │
   └──────────────────────────────────────────────────────────────────────┘
        改动 11（blackpig_query：名册 / near / near "*" / detail / search）
          ├──► 改动 9（短码渲染 4 处 + 两道 self-preset 闸先解析再比 + reuse-mode-mismatch 映射）[D4]
          ├──► 改动 10（unknown-preset / preset-required 不列名 + description）               [D4]
          ├──► 改动 12（拦截回执不给候选）                                                     [D3]
          └──► 改动 13（删 Overlap: / Reuse candidate: + verify.ps1:878-879）                 [D3]
        改动 16（删 461 B + 重写 message.description）→ verify.ps1:890 必须同改  [D6]

   ┌──────────────────────────────────────────────────────────────────────┐
   │ 批次 D：台账与 ctx（互不依赖，可单独回滚，但都依赖 14 的时序）         │
   └──────────────────────────────────────────────────────────────────────┘
        改动 14（agent/disposed 抓 ctx → worklog.ctxPct）   [D11 ← 顺序]
        改动 15（missionStatusOf 文案改写）

   ┌──────────────────────────────────────────────────────────────────────┐
   │ 批次 E：独立 BUG 修复（可单发，但每个里面都有内部连带面）              │
   └──────────────────────────────────────────────────────────────────────┘
        改动 17（watchdog 冷读 await + 5 签名 + setInterval + 导出 API）  [D7 / D8]
        改动 18（S1-19 三态）                                             [D12]
        改动 19（[CTX-HIGH] 可观测性）
        改动 20（list:true 放行）                                          [D13]
        改动 21（interrupt 默认 false）                                    [D5]
        改动 22（file_info mtime）                                         [D10]
        改动 23（工具面缓存 —— 不改）
```

### 3.3 发版闸门（建议抄进 PR 模板）

1. **批次 A** 的 `{1, 3, 5, 11}` 未同时出现在 diff 里 ⇒ **不许发**（D1）。
2. **改名**（4）必须同批包含：`guard-v10.mjs` 的 `DEFAULT_KEEP` 四行（`:233`/`:245`/`:246`/`:276`）+ **`:1583 DELEGATION_TOOLS`** + **`:1586 FAILED_STEPS_EXEMPT`** + `cordis.patch.yml`（`:70`/`:72`/`:88`/`:367`）+ `check.ps1:391-411` + `verify.ps1:706/:886/:890` + 各模块 `TOOL_NAME`（D2）。**验收按 ④ 改动 4 的「旧名 0 命中 + 5 个新名齐全」执行。**
3. **短码**：`{9, 10, 8}` 必须同批，且 9 的解析必须**早于**两道 self-preset 闸（D4）。验收按 ④ 改动 9 的 B-11a–B-11d 执行，**`preset-required` 与 `unknown-preset` 两处都要验**。
4. **`interrupt` 默认**：代码 `subtalk.mjs:468`/`:717-719`/`:885` 与 **`cordis.patch.yml:406`** 必须同一次提交（D5），**并在真机上 grep 一次生效值**。
5. **删 461 B**：必须同时改 `verify.ps1:890`（D6），否则自检立刻红。
6. **人格段数**：改完 `cordis.patch.yml:69-88` 后跑一次 `verify.ps1` 的人格断言；**段数必须仍是 10**（D9）。
7. 每一项的「未验证（改动后效果）」必须在 PR 描述里列明 ④ 的验收条号。

---
## ④ 逐项详述

> 每项固定三段：**现状（已验证）** / **改法（写死）** / **验证状态**。行号全部是改动前实测值。

---

### 改动 1：`send_message` / `list_agents` / `interrupt_agent` 收进团队模式开关显隐 〔组 A〕

**目标**：团队开则实际注册的控制工具出现（本部署 `send_message` / `list_agents` 两个；`interrupt_agent` 因 `tool-subagent-control.config.interrupt: false` 不注册，功能由 `blackpig_stop_subagent` 覆盖）；团队关则**从工具面摘掉**（不是「劝模型别用」）。同时保证**切完即生效**。团队开实际增量为 **6** 个（2 控制 + 4 任务板），工具面 **18** 个；`TEAM_CONTROL_TOOLS` 仍保留 3 个名字，用于「若将来注册则随开关显隐」。 〔2026-12-01 改·事实〕

#### 1.1 现状（已验证）

- 三个名字都在保留集里：`guard-v10.mjs:281-283`（`'send_message'` / `'list_agents'` / `'interrupt_agent'`），紧跟 `:278-280` 的团队分节注释；本部署 `interrupt_agent` 不注册，保留它是为了「若注册则随开关显隐」。 〔2026-12-01 改·事实〕
- 判据是**纯静态**集合运算，`guard-v10.mjs:2000`：
  ```js
  const isCoordinatorTool = (name) => name !== 'run_code' && keep.has(name) && !extraDeny.has(name)
  ```
  —— 只要名字在 `keep` 且不在 `extraDeny` 里就**恒为 true**，与团队开关无关。
- 判据是**三处同源**（`:1986-1994` 的注释明写 ①`deny` 计算 ②执行层 guard ③投递层裁剪），**5 个调用点实测**：
  `:2397`（`leaked` 计算）、`:2618`（`deny`）、`:2834`（执行层 guard，硬拒）、`:2969`（`visibleOutsiders`）、`:3613`（投递层 `kept` 过滤）。
- 现成的团队判据：`teamAvailable()` `:1971-1975`，标志物 `TEAM_CAPABILITY_MARKER = 'team_task_create'`（`:1970`）；`teamOn` 是 `WeakMap`（`:2120`），在两处刷新：`:2402`（幂等早退前）与 `:2465`（主路径）。
- 宿主权威判据：`ctx.agentTeams.isEnabled(agent)`，`asar:/dsh/node_modules/@deepseek-ai/dsh-agent-team/src/index.ts:94-97`：
  ```ts
  isEnabled(caller: Agent): boolean {
    const root = this.ctx.subagents.rootOf(caller)
    return this.projection.stateOf(root.session).enabled === true
  }
  ```
  **同步返回布尔**。
- `subagent_preset` 的 `list: true` 分支：`blackpig-roster.mjs:2925-2941`，`renderRows(live)` 只在 `:2935` 走。
- `team_task_*` 四个**不用改**：宿主本来就挂了 `when` —— `asar:/.../dsh-tool-agent-team/src/index.ts:141`、`:182`、`:198`、`:234` 均为 `{ when: ({ agent }) => enabled(agent) }`。

#### 1.2 改法（写死）

**(a) 判据扩签名并拿到 `agent`。** `:2000` 改为 `isCoordinatorTool(name, agent)`：三个团队控制工具名（本部署实际注册 `send_message` / `list_agents` 两个）在 `teamOn.get(agent) !== true` 时返回 false。**5 个调用点（`:2397` / `:2618` / `:2834` / `:2969` / `:3613`）必须同传 `agent`** —— 漏一个就是第四处漂移。

**(b) 以 `agentTeams.isEnabled(agent)` 为权威，`teamAvailable()` 兜底。** 安全读法复用 `guard-v10.mjs:1268-1274` 的范式（`try { ctx.get('agentTeams') } catch` + 校验方法存在）。`teamAvailable()` 只在「读不到 `agentTeams` 服务」时使用：它看的是**可见面里有没有 `team_task_create`**，`isEnabled()` 看的是**根会话的 `team/mode` 选择**；1c 的触发路径保证切开关后立刻重算，所以 `teamAvailable()` 的时序优势不再需要。

**(c) 幂等快路径 `:2398-2405` 必须重算。** 现状 `:2402` **无条件**写 `teamOn` 然后 `:2404 return` —— `deny` 不重算、restriction 不重装。接上 (a) 之后这条路径会算出「`leaked` 为空」→ 直接 return → **「旧工具面 + 新 `teamOn`」半死状态**（文案说团队已开，工具却不在，且**没有任何报错**）。改为：

```js
if (leaked !== null && leaked.length === 0) {
  const nextTeamOn = isEnabledOf(agent)                 // 或 teamAvailable(new Set(nowVisible))
  const prevTeamOn = teamOn.get(agent) === true
  if (nextTeamOn === prevTeamOn) return                 // team 判据未变 → 原行为
  logInfo('blackpig-guard: team capability changed; recomputing the restriction')
}
```
`teamOn.set` 只允许在**重算路径**（`:2465`）发生，快路径**不许**再写。

**(d) 必须新增 sync 触发（宿主在 `when` 变化时不发 `tools/change`）。** `asar:/dsh/node_modules/@deepseek-ai/dsh-tools/src/events.ts:50-56` 的 `tools/change` 只覆盖「注册/反注册/作用域限制变化」，**不含**「`when` 谓词求值结果变化」。所以至少做两条：
1. **`agent/status` 监听**（主触发）：`asar:.../dsh-agent/src/runtime-types.ts:301-310`，`payload: { agent, status: 'idle' | 'running' }`，`@mode emit`；只在 `status === 'running'` 时调 `sync(agent)`，整体 try/catch。
2. **快路径比较 team 判据**（上一条 (c) 已写死）。
3. **（可选）定时 resync**：`setInterval(..., 5_000)` + `unref()` + 自带 try/catch，先只在诊断模式开，由命中率统计后再决定常开。

**(e) `UNAUTHORIZED` 在本 scope 不可达。** 黑猪 `sync()` 在 `:2304` 对 delegated child **已早退**（`if (isDelegatedChild(agent)) { release(agent); return }`），所以走到 `:2398` / `:2465` 的 agent **必然是 root 或非委派会话**。try/catch **仍要写**，但定位改为**防御性**（服务未注入、方法被改名、宿主升级后意外抛错），catch 里按 solo（遮蔽）处理。

**验收口径（写死）**：

> **切开关后，下一次工具调用之前，工具面必须是新的。**
> 测法：`agentTeams.setEnabled(root, true)` → **不发任何工具调用** → 直接读下一次 assembly 的请求头 `header.tools`（读法见 `blackpig-roster.mjs:245-260` `readRealTools`）→ 断言实际注册的两个控制工具（`send_message` / `list_agents`）与四个 `team_task_*` 已出现（本部署团队开共 +6、工具面 18；`interrupt_agent` 不注册）、`deny` 已重装、`teamOn` 与工具面一致；再关，重复。任一不成立 ⇒ **整批不发**。 〔2026-12-01 改·事实〕

#### 1.3 验证状态

- **已验证（现象/代码事实）**：`:2000` 静态判据、5 个调用点行号、`:2398-2405` 快路径无条件写 `teamOn` 后 return、`tools/change` 不含谓词变化、`isEnabled` 同步返回、`when` 四个行号、`:2304` 早退。
- **未验证（改动后效果）**：新判据在真实切开关时能否「下一次调用前生效」。

---

### 改动 2：修 `guard-v10.mjs` 4 处过期注释 + **定死「到底几个」** 〔组 A〕

#### 2.1 现状（逐字实测）

同一句错误陈述在文件里出现了 **4 处**，而且**数字自相矛盾**：

| 位置 | 原文（节选） | 写的是几个 |
|---|---|---|
| `:41-42` | `// ⚠️ 本层注册的工具（Agent Teams 的 9 个由 `tool-agent-team` 注册在 agent 自己的 scope 上）**restrict 摘不掉、也不能出现在 deny 里**，所以必须在保留集里。` | **9** |
| `:279-280` | `// ⚠️ 这 9 个由 tool-agent-team 注册在 agent 自己的 scope 上：` / `//    restrict 既摘不掉、也不能写进 deny（会抛 unknown），必须在保留集里。` | **9** |
| `:2428-2432` | `//   团队那 9 个工具由 `tool-agent-team` 注册在 **agent 自己的 scope 层**上，` … `//   结果大脑连 团队派活工具 都用不了。` | **9** |
| `:2785` | `// （Agent Teams 的 9 个）永远不会进 deny，因此永远可以被放行执行。` | **9** |
| `:2440` | `//   · 判断「团队工具在不在」→ 用可见集（它含本层，且我们只关心这 6 个名字）` | **6** |
| `:2451` | `// 一个 29 工具、一个 23 工具，差集恰好是这 6 个 —— 就是这个竞态。` | **6** |
| 包内 README 的团队工具数量段 | （团队工具数量说法） | **7**  〔2026-12-01 改·引用〕 |

#### 2.2 到底几个 —— **口径必须定死为「两种数，各有各的成分」**

这不是「9 对 6 哪个错」的问题，而是**同一句话把两类工具混成了一个数字**。按源码逐行数（`guard-v10.mjs:281-287`）：

| 类别 | 工具 | 个数 | 注册在哪一层 | 能否被 `restrict` 摘掉 |
|---|---|---|---|---|
| ① 团队**控制**工具（宿主 `dsh-tool-subagent-control`） | `send_message` / `list_agents` / `interrupt_agent` | **3 个名字；本部署实际注册 2**（`interrupt_agent` 因 `config.interrupt: false` 不注册） | 全局层（各 preset 自己声明插件） | **能**（这正是改动 1 的依据） |
| ② 团队**任务板**工具（宿主 `dsh-tool-agent-team`） | `team_task_create` / `_list` / `_get` / `_update` | **4** | agent 自己的 scope 层 | **不能** |
| ①+② 合计（= `guard-v10.mjs:281-287` 保留集里团队段的 7 行） | — | **7 个名字；本部署实际可见增量 6**（团队关 12 → 开 18） | — | — |

**定死口径（写进注释，写死）**：
- 「**9 个**」= **rc.1 时代** `dsh-experimental-tool-agent-team` 一个包注册的团队工具总数（包内 README 的 rc.1 团队工具总数段 原文：「**一个包注册全部 9 个团队工具**」）—— **那是历史数字，rc.2 起已不存在**（包内 README 的 rc.2 拆包说明段：拆成两个插件，控制工具 4 个 = `send_message`/`list_agents`/`wait_agent`/`interrupt_agent`，任务板工具由 base 全局挂）。 〔2026-12-01 改·引用〕
- 「**6 个**」= **本部署 2026-12-01 真实启动验证的实际团队可见增量**：`send_message` / `list_agents`（2）+ `team_task_*`（4）；`interrupt_agent` 不注册。历史某次竞态快照 29 工具 vs 23 工具也差 6，但那是另一回事。
- 「**7 个**」= 保留集里团队段的 **7 个名字**（4 个 `team_task_*` + 3 个控制工具名），**不是实际可见数**；包内 README 的团队工具数量段的同名数字按这个口径复核。 〔2026-12-01 改·引用〕
- **3 个数字里没有一个在描述「当前实际工具面」**。当前保留集团队段是 **7 行**（`:281-287`），其中**任务板 4 行**属于「注册在本层、摘不掉」，**控制 3 个名字**属于「全局层、能摘」；本部署实际注册控制工具 2 个（`interrupt_agent` 不注册），所以团队开实际 +6、工具面 18。 〔2026-12-01 改·事实〕

**改法**：4 处注释统一改成**按类别分写**的版本，并在 `:279` 写死一句：

> `// ⚠️ 下面 7 行分两类，别混成一个数字：`
> `//   · team_task_*（4 个）：宿主 tool-agent-team 注册在 agent 自己的 scope 上，restrict 摘不掉、也不能写进 deny（会抛 unknown）⇒ 必须留在保留集。`
> `//   · send_message / list_agents / interrupt_agent（3 个）：全局层注册，能被 restrict 摘 ⇒ 若注册就随团队开关显隐（见 isCoordinatorTool）。`
> `//   （历史：「9 个」是 rc.1 单个 bundle 的团队工具总数，rc.2 已拆包，不是现在的数。）`
> `//   实际本部署：interrupt_agent 因 tool-subagent-control.config.interrupt: false 不注册`
> `//   （blackpig_stop_subagent 覆盖），团队开实际 +6（12 → 18）；TEAM_CONTROL_TOOLS 仍保留 3 个名字。`

同理修 `:41-42` / `:2428-2432` / `:2785`（只解释「agent 自己 scope 层」这一半），并把 `:2440` / `:2451` 的「6 个」改成「这 4 个（`team_task_*`）」或注明「历史实测快照」；包内 README 的团队工具数量段的「7 个」按「7 个名字（4+3），本部署实际可见 6」口径复核。 〔2026-12-01 改·引用〕

#### 2.3 验证状态

- **已验证（现象/代码事实）**：4 处原文、`:2440`/`:2451` 的「6 个」、包内 README 的团队工具数量段的「7 个」、`:281-287` 的 7 行成分、包内 README 的 rc.1→rc.2 拆包史；2026-12-01 真实 DSH 启动实测：团队关 12 → 开 18（+6）→ 关回 12，`interrupt_agent` 未注册。 〔2026-12-01 改·事实〕 〔2026-12-01 改·引用〕
- **未验证（改动后效果）**：改完注释不影响行为，唯一风险是「改漏一处继续自相矛盾」。

---

### 改动 3：`cordis.patch.yml:265-266` 注释删 + `:270 interrupt: false`（并**重算两个矛盾数字**）〔组 A〕

#### 3.1 现状（逐字实测）

```yaml
262:         # 成本（实测）：4 个工具定义共 1,702 B ≈ 530 token，**与 Team 开关无关、常驻**
263:         #   （它的 apply() 无条件注册，不读 agentTeams.isEnabled）。
264:         #
265:         # interrupt: true —— 黑猪人格里写了 interrupt_agent 的用法（按队友名打断），
266:         #   打通它才不留死文本。不想要可改 false（省约 514 B）。
267:         - id: tool-subagent-control
268:           name: "@deepseek-ai/dsh-tool-subagent-control"
269:           config:
270:             interrupt: true
```

#### 3.2 两个数字为什么必须重算

`:262-263` 说「4 个工具定义共 **1,702 B**，与 Team 开关无关、**常驻**」，`:265-266` 说「改 `interrupt: false` **省约 514 B**」。**这两句互斥**：
- 若 `apply()` 无条件注册 4 个工具（`:263` 说的），那么 `interrupt:false` 顶多是**少注册一个 `interrupt_agent`**，省下的字节是**那一个工具的定义体积**，且**只有在 `apply()` 真的按 `interrupt` 分支决定注册与否时才成立**；
- 而 `:262` 的「**常驻**」二字又声称总量与开关无关 —— 两句至少有一句是错的。

**改法（写死）**：删掉 `:265-266` 两行（理由已随改动 1 + 改动 5 消失：`interrupt_agent` 被遮蔽、人格第 88 行也不再写它）；`:270` 改 `interrupt: false`；**`:262-263` 必须重算并改写**为「按实测值」的形式，且与「改后的实际注册面」一致。**本文件不编数字** —— 实施时按下面两步取数填回：

1. **取改前的实测值**：不改任何配置，抓一次 `header.tools`（读法 `blackpig-roster.mjs:245-260`），把 `send_message` / `list_agents` / `interrupt_agent` / `wait_agent` 四个 schema 的 JSON 字节相加 ⇒ 得到「4 个工具的真实体积」（对照 `:262` 的 1,702 B）。
2. **取改后的差值**：`:270` 改成 `false` 后再抓一次，差值 = 「改 `interrupt:false` 到底省了多少」（对照 `:266` 的 514 B）。
3. 把两个实测值写回 `:262-263`，并**在同一行注明取数时间与工具面快照 id**，避免下一次再出现「两个数字互相打架」。

#### 3.3 验证状态

- **已验证（现象/代码事实）**：`:262-263` 与 `:265-266` 原文、两个数字（1,702 B / 514 B）、`:270` 的 `interrupt: true`、`:265` 的理由（人格写了 `interrupt_agent` 用法）在 `:88` 确实存在。
- **未验证（改动后效果）**：改后真实省的字节数（必须按上面两步实测填回）。

---

### 改动 4：五工具改名 `blackpig_` 前缀（含**删 `inspect`**）〔组 A，D2〕

#### 4.1 改名目标

| 旧名 | 新名 | 备注 |
|---|---|---|
| `subagent_preset` | **`blackpig_subagent_preset`** | 只管派活 |
| `send_to_subagent` | **`blackpig_send_to_subagent`** | 只管发消息；**`inspect` 参数整个删除**（功能并入改动 11） |
| `stop_subagent` | **`blackpig_stop_subagent`** | |
| `file_info` | **`blackpig_file_info`** | |
| （无） | **`blackpig_query`** | 全新，查询工具；无参名册有探针 + 缓存写入副作用，见改动 11 〔2026-12-01 改·事实〕 |

#### 4.2 同步面（**漏一处即静默失效**）—— 必改清单

**① `guard-v10.mjs` 的 `DEFAULT_KEEP`（最危险）**

| 行 | 现内容 | 改成 |
|---|---|---|
| `:233` | `'file_info',` | `'blackpig_file_info',` |
| `:245` | `'send_to_subagent',` | `'blackpig_send_to_subagent',` |
| `:246` | `'stop_subagent',` | `'blackpig_stop_subagent',` |
| `:276` | `'subagent_preset',` | `'blackpig_subagent_preset',` |
| （新增） | — | `'blackpig_query',`（插在 `:276` 之后、`:278` 的团队分节之前） |

**为什么最危险**：名字不在 `keep` ⇒ `isCoordinatorTool`(`:2000`) 判否 ⇒ `:2834` 的投递层白名单兜底**直接硬拒**：
```js
2834:  if (!isCoordinatorTool(toolName)) {
2836:    `blackpig mode: "${toolName}" is not on the coordinator's tool surface ` +
```
表面现象是「工具在表里、一调就报 `not on the coordinator's tool surface`」，**日志里没有任何「名字对不上」的线索**。同时 `:2397` / `:2618` / `:2969` 的 `deny` 计算会把**新名字**算进 deny（`visible − keep`）⇒ 工具**被 restrict 从可见面摘掉**，模型连看都看不到。**两处都坏，且都不报「改名失败」。**

**② `guard-v10.mjs:1583` `DELEGATION_TOOLS`（本轮新增到清单里）**

```js
1582: /** 触发闸门的派活入口：跨模式派活（roster 注册）+ 继续对话（subtalk 注册）。 */
1583: const DELEGATION_TOOLS = new Set(['subagent_preset', 'send_to_subagent'])
```
它决定 `inspect()`（`:1787-1835`，「安装失败必改派」闸）**认不认得新的派活入口**。不改 ⇒ 改名后的派活工具**不再触发闸门** ⇒ 「上一步失败必须派活解决」这条纪律**静默失效**。

**③ `guard-v10.mjs:1586` `FAILED_STEPS_EXEMPT`（本轮新增到清单里，**最隐蔽**）**

```js
1585: /** 不记失败的三个工具，理由见本段标题注释。 */
1586: const FAILED_STEPS_EXEMPT = new Set(['ask_user_question', 'subagent_preset', 'send_to_subagent'])
```
它决定「哪些工具的失败**不进**失败账本」。不改 ⇒ **死循环**：

```
subagent_preset 改名为 blackpig_subagent_preset
  → 不在 FAILED_STEPS_EXEMPT 里
  → 它自己的一次失败被 :1778 记进 FAILED_STEPS_KEY 账本（TTL 30 min）
  → 下一次派活被 :1787 inspect() 拦下：「上一步 `blackpig_subagent_preset` 失败，派一个 worker 去解决它」
  → 唯一能解决它的动作就是「派活」，但派活又被同一条拦下
  → 只有等 TTL 30 分钟过期，或者模型去调一个**没有失败过**的其它工具来清账
```
这是「**派不出去 → 记失败 → 更派不出去**」的闭环。**注意**：`FAILED_STEPS_EXEMPT` 里 `ask_user_question` **不改**（它是宿主工具）。

**④ 其余 `guard-v10.mjs` 命中点**

| 位置 | 现内容 | 判断 |
|---|---|---|
| `:2808` | `'要执行代码请写成任务书派给代理（subagent_preset，代理有完整工具面）。'` | **回执文案（模型会读到）⇒ 要改** |
| `:2855` / `:1469` | 注释与回执里提 `file_info` | 回执 **要改**；纯注释建议改 |
| `:220` / `:237` / `:239` / `:394` | 注释里提 `file_info` | 纯注释，**建议改**（留着会让下一个人 grep 不到） |
| `:41-42` / `:279-280` / `:2428-2432` / `:2785` | 说「团队工具 9 个」 | 是**宿主**工具名 ⇒ **不改名**（按改动 2 修事实） |
| `:56-57` / `:120-122` | 与工具名无关 | 不改 |
| `:119` 附近 | 「必须与 guard 的保留集**逐字一致**」 | **文本不改**，但它正是 ① 的根据 |

**⑤ `cordis.patch.yml`**

| 行 | 现内容（节选） | 改成 |
|---|---|---|
| `:70` | ``Your read-only verification tools are `file_info` and `read_image`…`` | `blackpig_file_info` + `read_image`（**`read_image` 是宿主工具，不改**） |
| `:72` | ``**`subagent_preset` is the only way out.**`` | `blackpig_subagent_preset`（且按改动 8/10 补名册指路） |
| `:88` | `` `send_to_subagent` and `stop_subagent` take `agent_id` … `` | 前两个改新名；该行里的 `send_message` / `interrupt_agent` 按改动 5 整体重写（**不留**） |
| `:367-368` | `keep:` / `  - subagent_preset` | `- blackpig_subagent_preset`；**并新增一行 `- blackpig_query`** |
| `:225` / `:237` / `:283` / `:296` / `:378` / `:391` | 注释里提 `subagent_preset` / `send_to_subagent` | **要改**（都是黑猪自己的工具名；这几处是注释，不影响行为，但会误导） |
| `:41` / `:56` / `:120` / `:122` | 注释里提 `file_info` | **要改**（同上） |
| `:248-253` | 注释里提 `send_message` / `list_agents` / `wait_agent` / `interrupt_agent` | **不改**（宿主名字） |

**⑥ 自检 / 验证脚本（本轮新增到清单里，v2 只写了「先 grep 一遍」）**

| 位置 | 现内容 | 改成 |
|---|---|---|
| `check.ps1:391-411` | `Find-DeniedTool -Lines $patchLines -Tool 'subagent_preset'` 及其三处 `Report` 文案 | `'blackpig_subagent_preset'`（共 **6 处**命中：`:391` 注释、`:397`、`:400`、`:407`、`:409`、`:410`、`:411`） |
| `verify.ps1:706` | `'subagent_preset\` is the only way out'`（人格 needle） | `'blackpig_subagent_preset\` is the only way out'` |
| `verify.ps1:886` | 报错文案 `'subagent_preset 的 prompt 参数缺 INPUT none 说明'` | 改成新名（**这只是问题描述文本**，但 grep 时会被当旧名命中，一并改） |
| `verify.ps1:890` | 报错文案 `'send_to_subagent 的 message 参数缺…'` | **见改动 16（D6）：这一整条断言要重写** |

**⑦ 各模块的名字常量（实测）**

| 模块 | 常量 | 现值 | 改成 |
|---|---|---|---|
| `blackpig-roster.mjs:51` | `TOOL_NAME` | `'subagent_preset'` | `'blackpig_subagent_preset'` |
| `subtalk.mjs:114` | `TOOL_NAME` | `'send_to_subagent'` | `'blackpig_send_to_subagent'` |
| `subtalk.mjs:117` | `INTERRUPT_TOOL_NAME` | `'stop_subagent'` | `'blackpig_stop_subagent'` |
| `file-info.mjs:119` | `TOOL_NAME` | `'file_info'` | `'blackpig_file_info'` |
| 新模块 | `TOOL_NAME` | — | `'blackpig_query'` |

**⑧ 工具自身 `description` / 回执里的交叉引用（逐个判断，禁止全局替换）**

| 位置 | 现文本 | 判断 |
|---|---|---|
| `blackpig-roster.mjs:2721` | ``'Record that id now (into `todo_write`): `send_to_subagent` takes it as `agent_id`…'`` | `todo_write` 宿主 **不改**；`send_to_subagent` **要改** |
| `blackpig-roster.mjs:2722` | ``… `list_agents` lists it as a row named by …`` | 宿主 **不改** |
| `blackpig-roster.mjs:2859` | ``… refused with `reusable-worker-exists` and up to 3 candidates …`` | **要改**（改动 12：不再给候选） |
| `subtalk.mjs:598` | ``'Follow-up to a worker delegated via `subagent_preset`…'`` | **要改** |
| `subtalk.mjs:604` | `'Team members: use \`send_message\`. '` | 宿主 **不改** |
| `subtalk.mjs:605` | ``…（same brief contract as `subagent_preset`）`` | **要改** |
| `subtalk.mjs:620` | ``description: 'The \`childSessionId\` from \`subagent_preset\`.'`` | **要改** |
| `subtalk.mjs:881` | ``'Stop the current turn of a worker delegated via `subagent_preset`…'`` | **要改** |
| `subtalk.mjs:885` | ``'`send_to_subagent` already requests an interrupt before delivering; use this only to stop '`` | **要改**（且按改动 21 语义已变） |
| `file-info.mjs:105-117` | 「为什么叫 `file_info` 而不是 `stat`」 | **要改**，并补一句「加 `blackpig_` 前缀是为与宿主/第三方工具区分」。其中 `read_image` / `job_list` / `task_board_get` 是**宿主名，不改** |
| `file-info.mjs:116-117` | 「不要改成 `run_code`」 | **不改**（说的是 `run_code`） |

#### 4.3 不能全局替换的三个硬理由

1. **宿主工具名会被误伤**：`send_message` / `interrupt_agent` / `list_agents` / `team_task_*` / `todo_write` / `read_image` / `run_code` 在同一批文件里大量出现，且**必须保持宿主原名**（guard 的 `keep` 要能匹配宿主注册的名字）。
2. **`subagent` 是 `subagent_preset` 的字符串前缀**：`guard-v10.mjs:264-265` 的 `'subagent'` / `'subagent_fork'` **必须保留原名**；任何按前缀/子串匹配的替换都会把它们改掉。
3. **有些名字出现在「历史说明」里，不改反而是对的**：例如 `subtalk.mjs` 里解释「**故意避开宿主的 `send_message`**」这类段落 —— 说的是宿主工具，**绝对不改**。

#### 4.4 落点清单（改名 + 删 `inspect`）

**A. 必须改（会改变行为/模型可见输出）**
1. `guard-v10.mjs:233` / `:245` / `:246` / `:276`（`DEFAULT_KEEP`，**+ 新增 `blackpig_query` 一行**）
2. **`guard-v10.mjs:1583` `DELEGATION_TOOLS`**（加 `blackpig_query` **不**加 —— 它不是派活入口）
3. **`guard-v10.mjs:1586` `FAILED_STEPS_EXEMPT`**（四名全换）
4. `guard-v10.mjs:2808`（回执文案）
5. `cordis.patch.yml:70` / `:72` / `:88` / `:367-368`（keep 两行）
6. `blackpig-roster.mjs:51` / `subtalk.mjs:114` / `:117` / `file-info.mjs:119` / 新模块
7. `check.ps1:397`（`-Tool` 参数）+ `:400` / `:407` / `:409` / `:410` / `:411`（文案）
8. `verify.ps1:706` / `:886` / `:890`
9. **`subtalk.mjs`：删除 `inspect` 参数与相关分支**（`send_to_subagent` 不再有 `inspect`；若旧库里有 `inspect` 的实现，一并删）

**B. 建议改（纯注释，不影响行为，但留着会让人 grep 不到）**
`guard-v10.mjs:220` / `:237` / `:239` / `:2855`（回执，属 A）/ `:394` / `:1469`（回执，属 A）；`cordis.patch.yml:41` / `:56` / `:120` / `:122` / `:225` / `:237` / `:283` / `:296` / `:378` / `:391`；`file-info.mjs:105-117`。

**C. 绝对不能改（宿主工具名 / 历史说明）**
`guard-v10.mjs:264-265`（`subagent` / `subagent_fork`）、`:281-287`（团队 7 行）、`:279-280` 与 `:41-42`/`:2428-2432`/`:2785`（说的是宿主团队工具，只修事实）；`cordis.patch.yml:248-253`、`:89-90`（插件行）；`subtalk.mjs` 里所有讨论宿主 `send_message` 的段落；`file-info.mjs:116-117`（`run_code`）。

**D. `send_to_subagent` 的 `inspect` 删除（本项与改动 11 的边界）**
- `subtalk.mjs:614-638` 的 `parameters` 里若已有/将会有 `inspect` ⇒ **不加**；
- `subtalk.mjs` 的 `execute` 里若已有 `inspect` 分流 ⇒ **删掉**（不再需要「前置 return」那套位置纪律）；
- `applyToTools(..., { messageRequired: false })` ⇒ **不加**（`message` 在这个工具上**恒必填**，`subtalk.mjs:637` `required: ['agent_id', 'message']` 不动）；
- **好处**：v2 改动 8 的全部风险（`inspect`+`interrupt` 误打断、`render` 假回执、`targetOf` 抛错）**结构上消失**，因为只读路径根本不在这个工具里。

#### 4.5 验证状态

- **已验证（现象/代码事实）**：`DEFAULT_KEEP` 四行、`:1583`/`:1586` 两个 set、`cordis.patch.yml` 四处、`check.ps1`/`verify.ps1` 行号、各模块 `TOOL_NAME`、平台合法性（`ctx.tools.register()` 只拒 `run_code` 与同层重名，无长度/字符限制：`asar:/.../dsh-tools/src/index.js:433-445`）。
- **未验证（改动后效果）**：改名后是否「旧名 0 命中 + 新名齐全 + 都能执行」。

---
### 改动 5：人格第 88 行改写（删三工具引用、保留权限原则、`interrupt_agent` 例换 `stop_subagent`）〔组 B，D1〕

#### 5.1 现状（逐字，已验证）

`cordis.patch.yml:88`：

> `**One parameter, two accepted values.** `send_to_subagent` and `stop_subagent` take `agent_id` (the full `childSessionId`) or `agent`; `send_message` / `interrupt_agent` take one `agent`: a name, or the `childSessionId` verbatim when the name is unresolved. A name containing `/` that is not in the tree fails loudly; a bare id outside your tree fails as "unavailable". Without `team_task_create` you are solo — no board; that is normal here, not a fault. **The tree is the boundary.** Branches can talk, but authority only runs downward: `interrupt_agent` works on a descendant, never a sibling or cousin. Nothing reaches outside this tree: another session is a separate tree, so cross-session work goes through the user.`

#### 5.2 改法（写死，逐字照用）

> `**One parameter, two accepted values.** `blackpig_send_to_subagent` and `blackpig_stop_subagent` take `agent_id` (the full `childSessionId`) or `agent`. **The tree is the boundary.** Branches can talk, but authority only runs downward: `blackpig_stop_subagent` works on a descendant, never a sibling or cousin. Nothing reaches outside this tree: another session is a separate tree, so cross-session work goes through the user.`

**要点**：
1. **删**三处工具引用：`send_message` / `interrupt_agent` 那句、`/` 名字那句、`Without team_task_create you are solo` 那句（团队开关遮蔽后它们不该出现在人格里）；
2. **保留**权限原则两句（`**The tree is the boundary.**` 与 `Nothing reaches outside this tree…`）—— 这两句是**边界纪律**，与工具名无关；
3. `interrupt_agent` 的例子 → **`blackpig_stop_subagent`**；
4. 名字用改名后的新名（改动 4），**与改动 4 同批**。

#### 5.3 验证状态

- **已验证（现象/代码事实）**：`:88` 原文、`:89` 的 `section-mute` 插件行紧随其后。
- **未验证（改动后效果）**：改写后对模型行为的影响。

---

### 改动 6：人格「报告核对」段 —— **必须合并进 `:82`**（不得新起段）〔组 B，D9〕

#### 6.1 锚点与硬约束（已验证）

- **锚点原文**：`cordis.patch.yml:82` 末尾那句 —— `**A batch reports once, after all of it returns.** With >=2 dispatched together, no single return triggers a report…`（该段以 `**Launch, tell the user, end your turn.**` 开头）。
- **硬约束**：`verify.ps1:745-749`
  ```powershell
  746: $personaText = ($blockLines -join "`n")
  747: $personaParas = @($personaText -split "\r?\n\r?\n" | Where-Object { $_.Trim() -ne '' })
  748: # 2026-11-27：批四人格压缩后为 10 段（新增 "One brief, one deliverable." 段）
  749: if ($personaParas.Count -ne 10) { [void]$personaProblems.Add("人格段数=$($personaParas.Count)（应为 10）") }
  ```
  人格按**空行**切段，**段数必须仍是 10**。所以本次新增内容**只能追加到 `:82` 那一段的末尾**（同一行/同一段、不引入空行），**不能新起一段**。
- 段落压缩史（`:748` 注释）：批四曾把人格压到 10 段。**本次不再压，只合并不新增。**

#### 6.2 合并文本（英文，写死，逐字照用；追加在 `:82` 段末，`With a single subagent, report as usual.` 之后同一段内）

> `**On every return, check the report against its brief before you believe it.** Tick off every deliverable the `OUT:` asked for, item by item. A report that misses one, or asserts one without evidence, never reaches the user as progress: send it back and name the gap in one line, then keep talking to that worker until the report is whole. **A worker is a failure after five bounces, or after two consecutive bounces on the same gap** — then stop bouncing, mark that worker failed and state which gap it could not close. **Only a passing report is CLOSE**: write `` `task: <slug> CLOSE` ``, and the user hears about the job only after that. With more than two workers dispatched together: if every one passed, report once, all of them together; if only some passed, report the passed ones with per-claim source attribution and call out each failed one separately (a failure is a worker that went through the five-bounce path, not one still running). **When you stop short, say exactly three things**: where it is blocked, what you already tried, and which decision you need from the user.`

（**字节数**：**1,084 B**，UTF-8，**单段、无空行**。追加后人格 `prefix` 从 7,720 B → 约 **8,804 B**，仍远在 `cordis.patch.yml:94` 的 `maxBytes: 65536` 之内。）

#### 6.3 七条内容逐条对齐（任务书要求 → 文本落点）

| # | 要求 | 文本落点 |
|---|---|---|
| 1 | 报告回来按 brief 逐项核对 | `Tick off every deliverable the OUT: asked for, item by item.` |
| 2 | 不合格打回继续沟通，不汇报 | `… never reaches the user as progress: send it back and name the gap in one line, then keep talking to that worker until the report is whole.` |
| 3 | **打回 5 次 / 连续 2 次同一处错误 → 判定失败** | `**A worker is a failure after five bounces, or after two consecutive bounces on the same gap** — then stop bouncing, mark that worker failed and state which gap it could not close.` |
| 4 | 合格才 CLOSE，CLOSE 之后才汇报 | `**Only a passing report is CLOSE**: write `task: <slug> CLOSE`, and the user hears about the job only after that.` |
| 5 | 并发 >2 时：全部合格一起报；部分合格则报合格的、失败单独标注（失败 = 走完 5 次流程） | `With more than two workers dispatched together: if every one passed, report once, all of them together; if only some passed, report the passed ones with per-claim source attribution and call out each failed one separately (a failure is a worker that went through the five-bounce path, not one still running).` |
| 6 | 停下时必须说清：卡在哪 / 试过什么 / 要用户定什么 | `**When you stop short, say exactly three things**: where it is blocked, what you already tried, and which decision you need from the user.` |

（第 5 条里的「失败 = 走完 5 次流程」用 `a failure is a worker that went through the five-bounce path` 表达；括号里补一句 `not one still running` 是为了防「把还在跑的当失败报给用户」—— 这与 `:82` 原文 `Report only what a subagent actually gave you` 同源。）

**为什么必须写进人格、而不是写进工具描述**：`briefGaps` 只校验 `TASK` / `INPUT` / `OUT` 三个词**是否出现**（`blackpig-roster.mjs:1003-1007` 的 `BRIEF_LABELS` 三个正则），所以 `OUT: whatever you feel like`、`OUT:` 空、`TASK INPUT OUT` 全通过 —— **代码判不了「齐」**。逐项核对只能靠人格。

#### 6.4 与 `:82` 现有内容的合并方式（写死，避免重复）

`:82` 现有最后一句是 `**A batch reports once, after all of it returns.** … With a single subagent, report as usual.`
**新文本必须紧接其后、同一段内**，且**不得重复**：
- 不重复「no single return triggers a report」（已在）；
- 不重复「post at most one progress line in flight」（已在）；
- 只**新增**「逐项核对 / 打回 / 5 次 / CLOSE 门槛 / 部分合格口径 / 停下三件事」六件事。
- 新增的「并发 >2」一句与现有的「`>=2` dispatched together」是**同一主张的加强版**，写的时候要读一遍上下文，**不要留下两个互相矛盾的阈值**。

#### 6.5 验证状态

- **已验证（现象/代码事实）**：`:82` 原文与段界、`:745-749` 的段数=10 断言、1,084 B 实测、`:94` 的 `maxBytes: 65536`。
- **未验证（改动后效果）**：模型是否真的按「5 次 / 连续 2 次」执行、段数改后是否仍是 10（需跑 `verify.ps1`）。

---

### 改动 7：`pwsh` / `run_code` / `web_fetch` 三工具注明（**落点待定**）〔组 B，D14〕

#### 7.1 为什么要注（已验证的前提）

这三个工具**不在黑猪工具面上**：
- `pwsh` / `web_fetch`：**不在 `DEFAULT_KEEP` 里** ⇒ `isCoordinatorTool` 判否 ⇒ 被 `restrict` 摘掉；
- `run_code`：`:2000` **硬特判** `name !== 'run_code'` ⇒ 判否；执行层 `:2803` 再单独拒一次（`'run_code' 是 PTC 保留传输名，大脑模式下**永久禁止**`）。

**所以「在工具名旁写一行描述」这个做法，对他们三个根本不成立** —— 它们没有 description 可写（工具不在面）。这就是「落点待定」的由来。

#### 7.2 三条文本（写死）

| 工具 | 文本 |
|---|---|
| `pwsh` | `builds anything, so it always looks sufficient — if a mode already lists the tools for this job, use that mode instead` |
| `run_code` | `builds anything through code — if a mode already lists the tools for this job, use that mode instead` |
| `web_fetch` | `fetches one URL as text — it cannot click, log in, or render a page; use browser tools if the job needs those` |

#### 7.3 可行落点（**推荐 ①，②为备选**）

**① 模式名册的全局索引（推荐）** —— `blackpig-roster.mjs:730-788` 的 `renderNumberedTable(numbering)`。它已经被 `:902` 调用（`Global tool index (${numbering.size} tools):`），逐项输出 `[NNN] <tool>,`：

```js
 760:       pushPiece(`[${num3(n)}] ${name}, `)     // 普通工具
 775:       pushPiece(`[${num3(n)}] ${name}, `)     // 单工具 server 不折叠
```

做法：建一张**静态注记表** `const TOOL_INDEX_NOTES = new Map([['pwsh', '…'], ['run_code', '…'], ['web_fetch', '…']])`，在 `:760` / `:775` 拼 `pushPiece` 时，若 `name` 命中表，则拼成 `[${num3(n)}] ${name} — ${note}, `。**要点**：① 只对**索引**加注，模式行（`:947`）的编号区间**一个字节都不动**；② 索引里若**没有**这三个工具（例如某部署确实不给 `pwsh`），就什么都不加（不伪造）；③ 拼接后单行仍受 `:743` 的「100 字符换行」约束，长注记会自动折到续行，**不会破坏编号表结构**。

**② 备选：人格 `:74` 旁边的一句总括** —— 若评审认为索引里加注「太长、稀释名册」，则退化为在 `cordis.patch.yml:74` 那段（「Pick the mode by capability」）后加一句：`If a capability is missing, the first question is not "what can I build with pwsh" but "which mode already lists it".` —— **但这条只是软提醒，且 `:74` 已经很长**，所以不推荐。

**③ 明确否决的落点**：`guard-v10.mjs:2803-2809` 的 `run_code` 拒绝回执里**已经**有「要执行代码请写成任务书派给代理」这句（且 `:2808` 要跟着改名）。**不要**在那里再加长文 —— 那条回执只在**模型已经违规**时才出现，加了也救不回来。

#### 7.4 验证状态

- **已验证（现象/代码事实）**：三个工具都不在 `DEFAULT_KEEP`、`run_code` 在 `:2000` 与 `:2803` 被双拒、`renderNumberedTable` 的 `:760`/`:775` 两个 `pushPiece` 落点、`:902` 的调用、`:743` 的 100 字符折行。
- **未验证（改动后效果）**：注记是否真的改变「用 `pwsh` 硬造工具」的选择（这正是 13.0 那个跑了 17 分钟才崩的案例的根因链第 ① 条）。

---

### 改动 8：加「缺工具先换模式」+ 改 `:74` 的取值口径 + 删两处「知道 id 也能派」〔组 B，D14〕

#### 8.1 现状（逐字实测）

- `cordis.patch.yml:74` 原文（节选）：`…**Pick the mode by capability, never by difficulty.** … Ask one question: which extra capabilities does this work actually need? **If none, take the smallest mode;** reserve a specialised mode for work only it can do. An installed mode can be missing from the roster and still be dispatchable — if the work clearly needs one it does not show, ask the user for its exact preset id instead of guessing. …`
- `blackpig-roster.mjs:899`（名册首行）：`'Tool roster (A numbering: first-seen order across presets; installed modes missing here can still be dispatched if you know their id)'`
- `blackpig-roster.mjs:2858`（工具总描述）：`'… Call `list: true` first; pick by capability ranges, not mode name. An installed mode missing from the roster can still be dispatched if you know its id. '`

#### 8.2 改法（写死）

1. **`cordis.patch.yml:74`**：
   - `If none, take the smallest mode;` → **`If none and the smallest mode lists what the job needs, take it;`**
   - **`:`74` 之后新增一句**（同一段内，不新起段）：**`**Missing a tool? Change the mode, do not improvise one.** If the job needs a capability that no listed tool gives you, that is a signal to move up to a mode that lists it — never a licence to build the tool yourself from `pwsh` or a script.`**
2. **删「知道 id 也能派」两处**（与短码门槛矛盾）：
   - `blackpig-roster.mjs:899` → `'Tool roster (A numbering: first-seen order across presets; a mode missing here is not dispatchable until it shows up)'`
   - `blackpig-roster.mjs:2858` → 删掉 `An installed mode missing from the roster can still be dispatched if you know its id.`，改为 `Ask for the roster instead of guessing an id.`
   - **顺带**：`blackpig-roster.mjs:2859` 里 ``…and up to 3 candidates`` 也要按改动 12 改（不再给候选）。

**为什么必须删**：改动 9/10 的整个设计前提是「**不看名册 = 物理上派不了活**」。若描述还在说「知道 id 也能派」，模型就有一条**绕过名册**的合法路径，短码门槛立刻失效（这正是 v2 13.5 里「否决接受别名」的同一条理由）。

#### 8.3 验证状态

- **已验证（现象/代码事实）**：三处原文逐字。
- **未验证（改动后效果）**：措辞是否真的把「往下选最小模式」的默认改掉（实测 `standard` 占 60.8%）。
---

### 改动 9：预设标识改 `mode-<8位短码>` 〔组 C，D4〕

#### 9.1 背景数据（已验证，来自真实派活台账）

| # | 事实 | 数值 | 含义 |
|---|---|---|---|
| 1 | 派活总数 | **1050** 次 | 样本足够，结论不是个例 |
| 2 | `standard` 占比 | **638 次（60.8%）** | 通用模式吃掉 6 成派活 |
| 3 | `web-agent` 占比 | **31 次（3.0%）** | 唯一带浏览器的模式几乎没被用过 |
| 4 | `list: true` 调用 | **61 次**（23 个去重版本），占派活 **6%** | **94% 的派活是在没看名册的情况下发生的** |
| 5 | `web-agent` 的浏览器工具 | **25 个**（`mcp__web_browser__browser_*`，名册编号 `[113-138]`） | 它是「能上网」的唯一入口 |
| 6 | `blackpig-worker` 的浏览器工具 | **0 个** | 派给它写脚本造工具 = 必然失败 |

**典型失败案例**：`session-70da1bb9-…` 的 **L3733 / L3771 / L3907** —— 该派 `web-agent`（25 个浏览器工具）却派了 `standard`，worker 只能写 PowerShell / Python 脚本「造一个检索工具」；同会话 **L2531** 协调者自述 `That's odd for a "standard" preset` —— **它察觉不对了，但修正方向是错的**：叫 worker「别用浏览器」，而不是换 `web-agent`。那个 worker **跑了 17 分钟才崩**。

**错因链条**：① 名册每个模式只写编号区间，工具名只在开头全局索引里（`:901-903` 的 `Global tool index (138 tools)`，**138 项占名册 62.8% 字节**）⇒ 模型要把区间展开映射到名字，才可能看出「这个模式能上网」；② 名册只在 `list: true` 时出现（`:2925-2941`），而 94% 没调；③ `unknown-preset` 报错把 10 个预设名全列出来（`:2846`）⇒ **白送一份「只有名字、没有能力」的残缺名册**；④ 人格举证责任放反（`:74` 的 `If none, take the smallest mode`）。

#### 9.2 改法 a：渲染层四处

| 位置 | 现在 | 改后 |
|---|---|---|
| `:925` | ``lines.push(`- ${row.id}: — [unknown]`)`` | ``lines.push(`- ${shortCode(row.id)}: — [unknown]`)`` |
| `:940` | ``lines.push(`- ${row.id}: [${num3(n)}]${skillPart} — ${PTC_EXPLANATION[0]}`)`` | 同位置换 `shortCode(row.id)` |
| `:943` | ``lines.push(`- ${row.id}: ${compressRuns(nums)}${skillPart}${regPart}`)``（执行器兜底分支） | 同位置换 |
| `:947` | ``lines.push(`- ${row.id}: ${compressRuns(nums)}${skillPart}${regPart}`)``（普通模式行） | 同位置换 |

- **`shortCode(id)` 返回带前缀的完整串** `mode-xxxxxxxx`（8 位十六进制），算法：`createHash('sha256').update(presetId, 'utf8').digest('hex').slice(0, 8)` —— 与同文件 `:1511` 已有的写法同款，**不新引依赖、不引入随机数**（`:33` 已 `import { createHash } from 'node:crypto'`）。
- **编号分配逻辑（`:890-896` 的 `numbering`）一个字都不动** —— 只换**行首标签**。`[113-138]` 必须仍然是 `[113-138]`，否则「模型从编号区间看出能力」这条唯一线索也被打乱。
- **碰撞**：两个不同 id 有 1/2³² 概率同码。建表时若冲突，**不静默合并**：对冲突的那个 id 用 `slice(0, 9)`… 直到唯一，并 `warn` 一次；确定性仍然保持。
- **不做**「每次调名册重排编号」—— 用户已否决（每次调名册都要重算/重发号，且上一轮记住的号下一轮失效）。

#### 9.3 改法 b：**两道 self-preset 闸必须先解析再比**（本项最容易写错的地方）

现状两道闸都是**拿「模型传入的原始串」直接与 `selfId` 做字符串比较**：

| # | 位置 | 现原文 |
|---|---|---|
| 闸① | `blackpig-roster.mjs:2559-2565` | `if (presetId === selfId) { return failure('self-preset', ...) }` |
| 闸② | `blackpig-roster.mjs:2794-2800`（`presetUnusable()` 内） | `if (presetId === selfId) { return failure('self-preset', `"${presetId}" is this mode itself; delegate from a parent or use a different mode.`) }` |

短码落地后，如果**只**改了渲染入口而没改这里，闸拿到的是 `mode-a3f9c2e1`（短码）而 `selfId` 是真实 id ⇒ **永远不等 ⇒ 两道闸同时静默失效** ⇒ 模型可以派出一个「自己」，得到一个**不能再派活的 sub-coordinator**（`self-preset` 的报错文案原文就写着 `Dispatching to it would create a sub-coordinator that cannot dispatch.`）。

**写死的实现口径（顺序不能动）**：

```
① preset 缺省检查（:2332 preset-required）—— 在此之前**不要**解析（空串解析不出东西）
② ★ 短码 → 真实 id 的解析（只做一次），产出 { presetIdRaw, presetId }
③ 之后所有内部逻辑一律用 presetId（真实 id）
④ 面向模型的回执一律用 presetIdRaw 映射回短码（见 9.4）
⑤ 闸①（:2559）、闸②（:2795）都在 ③ 之后 ⇒ 比较的是「真实 id vs selfId」✅
```

**换句话说：解析必须放在两道闸之前**，而且**只能解析一次**（在 `:2332` 的必填检查之后、`:2559` 之前）。同时保留一份**「模型传入的原始串」**（`presetIdRaw`）专供面向模型的回执。

#### 9.4 改法 c：`reuse-mode-mismatch` 文案把真实 id 映射回短码（`:2468-2476`）

现状：
```js
2465:  } else if (workerMode !== presetId) {
2466:    return failure(
2467:      'reuse-mode-mismatch',
2468:      `worker ${resolved.id} 的模式是 ${workerMode}，你传的是 ${presetId}。` +
2469:        '`send_to_subagent` 不能改模式：要么 reuseId 指向 ' +
2470:        `${workerMode} 的 worker，要么 \`fresh:true\` 新开一个 ${presetId}。`,
2471:      {
2472:        stop: false,
2473:        presetId,
2474:        nextAction:
2475:          `二选一：① 把 reuseId 指向 ${workerMode} 模式的 worker；` +
2476:          `② 传 \`fresh: true\` 新开一个 ${presetId} 的 worker（不要同时传 reuseId）。`,
```

**问题**：这里的 `workerMode` 是**从目录行/会话头读回来的真实 id**（不是模型传的串），`presetId` 是模型传的。短码落地后如果不处理，回执会把 **`web-agent` 这种真实名**打回给模型 ⇒ **短码白做**，且模型会以为「原来可以填真名」。

**改法（写死）**：`workerMode` 与 `presetId` **两处输出都走 `shortCode()` 映射**：
- `${workerMode}` → `${shortCodeOf(workerMode)}`（真实 id → 短码）；
- `${presetId}` → `${presetIdRaw}`（模型传的那个串，本来就已经是短码）；
- 若某真实 id 在当前 registry 里已不存在（模式被卸载）⇒ 写 `mode-??????  (uninstalled)`，**绝不回落到真实 id**。
- 同理适用于该段附近所有把 `${presetId}` / `${workerMode}` 拼进文案的位置（`:2562`、`:2636` 的 fallback 描述、`:2720`、`:2741`）。

#### 9.5 验证状态

- **已验证（现象/代码事实）**：9.1 全部台账数据与失败案例；四处渲染行（`:925`/`:940`/`:943`/`:947`）；`numbering`（`:890-896`）；两道闸原文（`:2559-2565` / `:2794-2800`）；`:2465-2479` 文案；`createHash` 导入（`:33`）与既有用法（`:1511`）。
- **未验证（改动后效果）**：短码能否真的把 `web-agent` 的派活率从 3.0% 拉起来（④ 改动 9 的 B-11e 是唯一能证明这一点 的统计指标）。

---

### 改动 10：`unknown-preset` / `preset-required` 报错不列预设名 + description 同步改 〔组 C，D4〕

#### 10.1 现状（逐字实测）

**① `unknown-preset`**，`blackpig-roster.mjs:2841-2849`：
```js
return failure(
  'unknown-preset',
  `Unknown agent preset "${presetId}".`,
  {
    stop: false,
    nextAction: known.length === 0 ? 'no usable mode; report to the user' : `choose one of: ${known.join(', ')}`,
    presetId,
  },
)
```
`nextAction` 会被 `render()`（`:117-129`，`:121` 追加 `'next: ' + nextAction`）**渲染进模型可见的回执** ⇒ 模型确实看得到那 10 个名字。

**② `preset-required` 也在泄名**，`blackpig-roster.mjs:2332-2343`（`:2338`）：
```js
nextAction: known.ok
  ? (known.ids.length === 0 ? 'no mode is available; report to the user' : `choose one of: ${known.ids.join(', ')}`)
  : `the agent-preset registry could not be read (${known.error}); …`,
```
**这一处比 `unknown-preset` 更要紧** —— `briefGaps` 校验与 `presetUnusable()` 都在 `presetId === ''` 的必填检查（`:2332`）**之后**，所以「根本没查名册」的模型**走的正是这条路**（94% 的真实路径）。

**③ description 还在鼓励「知道 id 就派」**：`:2873` `'Exact agent-preset id from the roster. Required. Call with `list: true` if you do not know the ids.'`；总描述 `:2858` 的那句（见改动 8）。

#### 10.2 改法（写死，照抄）

**① `unknown-preset`**：
```js
nextAction: known.length === 0
  ? 'no usable mode; report to the user'
  : 'unknown preset id. Call `blackpig_query({})` to get the current roster; the `mode-xxxxxxxx` column is the value to pass as `preset`.',
```
**② `preset-required`（`:2338`）**：
```js
nextAction: known.ok
  ? (known.ids.length === 0 ? 'no mode is available; report to the user' : 'a `preset` is required. Call `blackpig_query({})` to get the current roster; the `mode-xxxxxxxx` column is the value to pass as `preset`.')
  : `the agent-preset registry could not be read (${known.error}); this is a registry read failure, NOT "no mode is available" — report it to the user`,
```
（`:2339` 那条「registry 读失败 ≠ 没模式」的区分**必须原样保留** —— 它是 R9/#5 的修复，不能因为改文案而丢掉。）

**③ description 同步**：
- `:2873` 的 `preset` description → `'A `mode-xxxxxxxx` entry copied verbatim from the roster (prefix included). Required. If you do not know it, call `blackpig_query({})` first — do not guess.'`
- `:2858` 的总描述 → 删掉 `pick by capability ranges, not mode name` 与 `An installed mode missing from the roster can still be dispatched if you know its id`，改为 `Call `blackpig_query({})` for the roster; the numbered tool ranges are what tell you a mode's capability, and the `mode-xxxxxxxx` label is what you pass as `preset`.`
- 若 `blackpig_query` 的 `near` 规则同样适用于派活前（不知道路径范围时），在 `:2859` 附近补一句指向 `blackpig_query({near})`（与改动 12 的回执口径一致）。

#### 10.3 **明确禁止**的两件事

1. **报错里不能列短码**（不只是不能列真实名）。列短码 = 把报错变成「可以试用的廉价名册」，同样绕开 `blackpig_query({})`（而且少了编号区间，**更糟**：只有名字没有能力）。
2. **不接受旧名作为别名**。一旦接受 `web-agent`，10 与 8 组合出的硬门槛立刻消失（模型可以继续靠猜名字派活）。

#### 10.4 验证状态

- **已验证（现象/代码事实）**：`:2846`、`:2338`、`:2873`、`:2858` 四处原文；`render()` 的 `:117-129`；「`preset-required` 在 `presetUnusable` 之前」的调用顺序。
- **未验证（改动后效果）**：模型是否因此真的先查名册（能不能把 94% 压下来）。

---

### 改动 11：**新增查询工具 `blackpig_query`** 〔2026-12-01 改·事实〕

> **本项替代 v2 的「改动 6（名单层挂 `send_to_subagent` 的 `inspect`）」，并与 v2 改动 7（详情层）合并。**
> **v2 改动 6 作废**。凡 v2 里「`inspect:true` + `agent_id`」的写法，本节一律改为「`blackpig_query({detail})`」；凡「无参 `inspect`」的写法，一律改为「`blackpig_query({})`」。

#### 11.1 定位（写死）

| 维度 | 规则 |
|---|---|
| 性质 | **查询工具，不是纯只读 / 零副作用**。不投递消息、不打断、不写业务状态；但**无参名册**在缓存未命中时会派一个一次性探针子会话、等待它完成并写 `preset-tools-cache.json`（`blackpig-roster.mjs` 的 `PROBE_PROMPT` / `writeToolsCache`）。其余 `near` / `detail` / `search` 只读。 〔2026-12-01 改·事实〕 |
| 注册 | 独立模块（建议 `blackpig-query.mjs`）**独立 `ctx.tools.register()`**，与 `subtalk.mjs` / `blackpig-roster.mjs` **零共用** |
| 参数 | 四个模式**靠参数区分**，不靠子命令字符串 |
| 与旧工具的关系 | `subagent_preset({list:true})` 的功能**挪到** `blackpig_query({})`；`send_to_subagent` 的 `inspect` **删除**（不迁移实现，只迁移能力） |
| `interrupt` | **不存在这个参数**，结构上不可能打断任何人 |

#### 11.2 四个模式（写死，按判定顺序）

| 调用 | 模式 | 返回 |
|---|---|---|
| `blackpig_query({})` | **模式名册** | 与 `subagent_preset({list:true})` **同一份** `renderRows(live)` 输出（`blackpig-roster.mjs:2905-2941`，短码渲染见改动 9） |
| `blackpig_query({near: "<绝对路径>"})` | **worker 名单，按路径过滤** | 只列「上下文窗口与这条路径有交集」的 worker；字段见 11.4 |
| `blackpig_query({near: "*"})` | **全量名单（不显示路径）** | 同字段，但**不显示任何路径信息** |
| `blackpig_query({detail: "<id>"})` | **worker 详情** | 该 worker **最后一份报告全文** + `ctx`（见 11.5） |
| `blackpig_query({search: "<关键词>"})` | **搜自己的会话记录** | 见 11.6 |

**判定顺序（写死）**：`detail` → `search` → `near` → 空对象（模式名册）。多个参数**同时给**时按此顺序取第一个命中的，并在回执里说明「其余参数被忽略」。

#### 11.3 `near` 参数规则（**必填，无默认**）

**拒错条件**：**不传 `near`，且不是 `search` / `detail` 模式** ⇒ **拒绝**。

**报错原文（逐字，写死）**：

> `near is required: pass the absolute path this job will touch, or near:"*" for the full roster (use "*" only when you genuinely do not know where to look). Nothing was listed.`

**语义**：

| `near` 取值 | 含义 |
|---|---|
| **绝对路径 = 文件** | **精确匹配**该文件 |
| **绝对路径 = 目录** | 前缀匹配 + 后缀（子路径）包含 —— 即「该目录内 / 该目录下的任何东西」都算命中 |
| `"*"` | **全量名单**，且**不显示路径信息**（回执里不出现任何 `path` 字段） |
| 相对路径 / 空串 / 非字符串 | 一律按「不合法」拒，**回同一句报错**（不额外解释，避免钓出格式细节） |

**为什么必填无默认**（理由写死，防止后人「贴心」地补一个默认）：
1. 默认成 `"*"` ⇒ 模型永远走全量（回到「不看名册」的老路）；
2. 默认成 cwd ⇒ 给出**错误的方向感**（worker 的 worklog 里多半不是 cwd）；
3. **必填 + 明确的拒错文本**，是把「你自己想清楚要看哪儿」这件事**逼回模型**的唯一写法 —— 与本文档一贯的「让信息在结构上不可绕过」一致。

**路径历史过期标注**：worker 的 worklog 记录有 TTL。用 `near` 过滤时，若某条路径记录**已过期但仍被命中**（命中来自过期快照），该行追加 **`(path history expired)`** —— 表示「这条路径曾经碰过，但记录已过期，可能已经不准」。**不因此隐藏该行**（隐藏会让模型以为没有可复用对象），但**也不当成可靠命中**。

#### 11.4 名单层字段（`near` / `near:"*"`）

| 字段 | 来源（path:line） | 说明 |
|---|---|---|
| `name` | `listDescendants()` 行的 `name`（`asar:/dsh-subagent/src/projection-types.ts:22-31` 的 `name?: string`） | **可选**；`continuable` / `external` 才有 |
| `id8` | 同上 `id`（`:37`）的前 8 位 | 与现有回执口径一致 |
| `label` | `listDescendants()` 返回行上的 `label` 字段（`SubagentCatalogEntry.label`；`list-children.ts:119-121` 用 `...identity` 展开） | **不是** `readMissions()` 的 `task` slug，**不是** `description` 参数；缺失留空（写 `-`），**不得**用别的字段顶替 |
| `status` | 同一行 `activity`（`asar:/dsh-subagent/src/control-types.ts:34`） | `'running'` → `running`；`'inactive'` → `idle`。**只用这两个词，不用 `done`**（宿主注释：`This does not encode a durable outcome or guarantee continuation delivery.`） |
| `ctx` | `contextOccupancyOf()`（`blackpig-roster.mjs:1503-1508`） | **按 `ctx < 65%` 过滤**（阈值同 `QUERY_CTX_MAX_PCT = 65`，`:1551`；过滤点 `queryWorkerList` `:1756`）。**`ctx` 字段本身可以显示**（本版与 v2 的 C-1 不同：v2 说名单层 0 处 ctx；v3 允许显示，因为 `contextPressure` 已可由改动 14 的 worklog 快照补上，见 11.7）。 〔2026-12-01 改·事实〕 |

**过滤规则（写死）**：
- `ctx` **已知且 ≥ 65%** ⇒ **不列**（与复用门槛同一阈值，保持一致，避免「列出来但推荐不了」）；
- `ctx` **未知**（`skip:true` / `percent:undefined`）⇒ **照样列**，`ctx` 写 `unknown`，**并追加 `(path history expired)` 若路径记录过期** —— 读不到 ≠ 不合格（见改动 18 的同一条纪律）；
- 排序：`status === 'running'` 在前，其余保持 `listDescendants()` 的稳定 pre-order。

**术语纪律**：**不用 `done`**（同 11.4 表）。

#### 11.5 详情层（`detail`）

**「全文」的精确定义（写死）**：

> **全文 = 会话中最后一个 `assistant/message` 事件里 `data.message.content` 数组中的全部 `text` 块，按原序拼接。**

- **只取最后一个** `assistant/message` —— 不是整段会话、不是所有回复、不是原始事件流。理由：协调者问「这个 worker 最后说什么」，多回合会话里把 N 条回复一起倒出来没有意义，而且体积不可控。
- **只取 `content` 里的 `text` 块**；非 `text` 块（图片、工具块）跳过，但在回执里**报出被跳过的块类型与数量**，避免「看起来是全文其实缺了一半」。
- 该会话**没有任何 `assistant/message`** ⇒ 返回明确的 `no assistant reply yet`（不是空串、不是报错）。

**64 KB 上限（写死）**：

| 项 | 值 | 超限行为 |
|---|---|---|
| 返回正文上限 | **64 KB**（UTF-8 字节） | 触发结构化截断 |
| 截断保留 | **开头 32 KB + 结尾 4 KB** | 中间替换为一行提示 |
| 提示文案 | `…[truncated: kept first 32768 B and last 4096 B of <full> B total; N B omitted]…` | 必须含**全长**与**省略量** |

**为什么是「开头+结尾」而不是「只留开头」**：结论通常落在最后一段（worker 的 `OUT:` 交付、失败原因），只留开头会把最有用的部分切掉。

**接口事实（已验证）**：`readSession()` 返回**整个会话的原始事件**，`limit` 与 `signal` **都没有** —— `asar:/dsh/node_modules/@deepseek-ai/dsh-session-query/src/index.ts:186-210`：`@throws` 在 **`:194`**，抛点是 **`:198` 的 `Session.create(...)`（无 try 包裹）**，签名是 `async readSession(sessionId: SessionId)`。**必须 `await`**（仓内范本：`blackpig-roster.mjs:250` `const session = await sessionQuery.readSession(childId)`）。**不能自己读 `.zstd`**（容器契约不对外，`asar:/.../dsh-session-persistence-jsonl/src/zstd.ts:4-8`、`:69-95`）。

**`ctx %`（详情层附带）** —— 见 11.7。

#### 11.6 `search` 模式（**不自写，走宿主 `filterEvents`**）

**接口（已验证）**：`asar:/dsh/node_modules/@deepseek-ai/dsh-session-query/src/index.ts:286-298`：
```ts
  async filterEvents(
    sessionId: SessionId,
    filters: readonly SessionEventResultFilter[],
  ): Promise<SessionEventSearchDocument[]> {
    const ownedFilters = materializeSessionEventResultFilters(filters)
    return this._filterEvents(sessionId, ownedFilters)
  }
```
`SessionEventResultFilter`（`types.ts:216-221`）：
```ts
export type SessionEventResultFilter =
  | ({ kind: 'seq' } & SessionResultRange)     // SessionResultRange = { from?: number; to?: number }（含两端，types.ts:190-196）
  | ({ kind: 'time' } & SessionResultRange)
  | { kind: 'type'; values: readonly SessionEventType[] }
  | { kind: 'surface'; values: readonly SessionEventSurface[] }
  | { kind: 'text'; text: string }             // 字面量、大小写不敏感、空白灵活（types.ts:213-215）
```
过滤数组是 **AND**，`text` 走 `compileSessionTextFilter(filter.text)`（`filters.ts:155-158`）。

**写死的调用形式**：

```js
const selfSeq = /* 本次 tool/call 事件的 seq */ 0
const docs = await ctx.sessionQuery.filterEvents(sessionId, [
  { kind: 'text', text: q },
  { kind: 'seq', from: 0, to: selfSeq - 1 },
])
```

**`selfSeq` 的定义（写死）**：**本次 `tool/call` 的 `seq`**。用途只有一个 —— **防止搜到自己的搜索结果**：本次 `blackpig_query` 调用的 `tool/call` 事件（`arguments` 里带着关键词 `q`）与它自己的输出都会落在同一个会话日志里；若上界不截到 `selfSeq - 1`，下一次 `search` 同一关键词就会命中上一次的**输入参数**，看起来「有结果」但其实只是自己搜过。**这是本模式唯一必须自己处理的坑。**

**其它边界**：
- `q` 为空串 / 非字符串 ⇒ 拒（复用一个明确的 `search-required` 类失败，**不**回落到全量搜索）；
- 返回文档按 `seq` 升序（接口保证）；渲染只取前 N 条 + `+M more`，**每条给 `seq` 与命中行**（便于模型自己再用 `detail` 定位）；
- 一次 `filterEvents` 会 `_corpus.load(sessionId)` 整份读（`index.ts:307-314`），**大会话很贵** ⇒ 结果条数上限与总字节上限都要有（建议与 11.5 的 64 KB 同口径）。

#### 11.7 `ctx` 的读法（详情层附带；**两级**，写死）

| 级 | 条件 | 来源 | 状态 |
|---|---|---|---|
| **① worklog 快照（首选，改动 14 提供）** | 该 worker 已 disposed 且 worklog 里有 `ctxPct` | `blackpig-worklog.mjs` 的 record.`ctxPct`（改动 14 写入） | **未验证**（需改动 14 落地） |
| **② 内存投影（worker 仍 `running`）** | `agents.get(id)` 有值 | `sessionProjections.snapshot(session, ['contextPressure'])` → `projectedTokens`（缺则 `pressureTokens`），分母 `contextWindow`，`pct = round(tokens/window*100)` | **已验证**（`blackpig-roster.mjs:1654-1667` 同源算法；`contextPressure` 标了 `summary: false`，**必须显式传 keys**） |
| **③ 日志现算（已结束且无快照）** | ① ② 都没有 | `readSession()` 后：`usedTokens` 取**最后一个 `assistant/message` 的 `data.usage`**；分母取**最后一个 `request/context` 的 `data.contextWindow`** | **未验证**（宿主字段口径已验证，见下） |

**②的依据**（宿主侧已验证）：`asar:/.../dsh-token-meter/src/usage-projection.ts:82-83` 的 `usageOf()` 取 `assistant/message` 的 `data.usage`；`pressureTokens = inputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0)`（`:78-79`）—— **必须用这个公式**，不能直接拿 `totalTokens`（含 output，会把占比算高）；窗口来自 `request/context.data.contextWindow`（`:175-176`；schema 见 `asar:/.../dsh-session-format-v0-to-v1/src/dispositions.ts:78`）。

**③ 拿不到时，绝不显示 0% 或「很低」**：回执写 `ctx: unknown (worker ended; no usage/contextWindow in its log)`。**读不到 ≠ 低。**

#### 11.8 一个**结构性**好处（v3 独有的收益，写出来抵消「多一个工具」的代价）

v2 的 `inspect` 分支挂在 `send_to_subagent` 的 `execute` 里，它**必须**在 `describeTarget`(`:744`) 与中断块(`:787-804`) **之前** return，否则「看一眼名单」会走成 `requestInterrupt()`（`shouldInterrupt` 在 `:717-719` 默认 true）。v3 里：
- `blackpig_query` 的 `execute` **没有** `targetOf` / `describeTarget` / `briefGaps` / `shouldInterrupt` / `requestInterrupt` 任何一行；
- 它也不共用 `applyToTools`（不需要 `messageRequired:false`）；
- 它的 `render` 是它自己的（不可能输出 `message accepted into the inbox of …`）。

⇒ v2 里那 3 条「位置写死否则出事」的风险，**一条都不存在**。

#### 11.9 验证状态

- **已验证（现象/代码事实）**：`filterEvents` 签名与过滤器种类/范围语义；`readSession` 的 `async` / `@throws` / 抛点；`listDescendants` 行上的 `label` / `name` / `id` / `activity`；`contextOccupancyOf` 的投影读法；`QUERY_CTX_MAX_PCT = 65`（`:1551`；旧 `REUSE_CONTEXT_MAX_PCT` 已于 2026-11-30 批次 9 删除）；`renderRows` 是 `list:true` 唯一走的分支。 〔2026-12-01 改·事实〕
- **未验证（改动后效果）**：`near` 过滤在真实 worklog 上的准不准；`(path history expired)` 的出现频率；`search` 的 `selfSeq` 能否真的截掉自己的回执；64 KB 截断的观感。

---
---

### 改动 12：拦截回执不再给候选（只指路 `blackpig_query`）〔组 D，D3〕

#### 12.1 现状（已验证）

`renderReuseCandidates`，`blackpig-roster.mjs:2267-2279`：
```js
  /**
   * 把可续 worker 渲染成 ≤3 个候选（只在拒绝回执里出现，正常路径零 token）。
   * 每行给 id / name / mode，模型可直接复制完整 id 作 reuseId。
   */
  const renderReuseCandidates = (rows) =>
    rows.slice(0, 3).map((row) => {
      const name = typeof row.name === 'string' && row.name !== '' ? `${row.name} = ` : ''
      return `${name}${row.id} [${row.mode}]`
    })
```
它出现在 `reusable-worker-exists` 拒绝回执里（工具总描述 `:2859` 原文也写着 `otherwise the call is refused with reusable-worker-exists and up to 3 candidates`）。

#### 12.2 改法（写死）

**回执文案（逐字，照用）**：

> `<N> reusable worker(s) exist. Think about which one, if any, did related work. If you do not remember, call blackpig_query with near:"<path>". Pass reuseId or fresh.`

- `<N>` 是**数量**（不是「≤3 个候选」）；**回执里不出现任何 `id` / `name` / `mode`**；
- 报错码保持 `reusable-worker-exists`（模型/测试都在认这个码），只换 `nextAction` / 正文；
- 工具总描述 `:2859` 的 `and up to 3 candidates` **删掉**（与改动 4 同批）。

**`renderReuseCandidates` 的去留（明确交代）**：
- **删除该函数的定义（`:2267-2279`）与所有调用点**；
- **不要**留成「暂时不用」的死代码 —— 留着它，下一个人会以为「候选还能给、只是当前关掉了」，于是把它接回来。这个函数存在的唯一意义就是「给候选」，而本次的设计结论是**不给**。
- 若为了兼容某个离线测试而必须保留符号，则改名为 `renderReuseCount(count)` 并**只返回数量** —— 但更推荐直接删，测试跟着改。

#### 12.3 为什么这样更好（论证，不是审美）

1. **候选里给的是「完整 childSessionId + mode 真实名」**：短码落地后（改动 9），把真实 mode 名打回给模型 = 短码白做；把 24+ 字符的 id 直接塞进回执 = 让模型跳过「想一想哪个 worker 干过这件事」这一步。而这**一步恰恰是用户要它做的**（回执第一句原文）。
2. **实测**：`Reuse candidate:` 在**真实回执里 0 次触发**（见改动 13），说明「给候选」这条路在本部署里**几乎从不发生** —— 为一个 0 次触发的路径维护特判，性价比为负。
3. 与 D3 配套：模型想不起来就去 `blackpig_query({near})`，**工具上给出的名单比回执里截断的 3 个候选更全、也更有上下文**（带 `ctx` / `label` / `status`）。

#### 12.4 验证状态

- **已验证（现象/代码事实）**：`:2275-2279` 函数原文与调用点、`:2859` description 原文。
- **未验证（改动后效果）**：模型是否会因此更频繁地调 `blackpig_query({near})`（而不是一律 `fresh`）。

---

### 改动 13：删除 `Overlap:` 与 `Reuse candidate:` 两行 〔组 D，D3 / D12〕

#### 13.1 实测依据（写进本节，这是删的理由）

| 行 | 触发次数 | 改变模型行为次数 |
|---|---|---|
| `Overlap:` | **16 / 120** 次派活（13.3%） | **0** |
| `Reuse candidate:` | **在真实回执里 0 次** | — |

⇒ `Overlap:` 的 16 次里**没有一次**导致模型改用复用（派活决策完全相同），而它**每次都要花字节和注意力**。`Reuse candidate:` 则是「写了但从不触发」的死路径。

#### 13.2 落点（逐处，全部已验证）

| # | 位置 | 现内容 | 处理 |
|---|---|---|---|
| 1 | `blackpig-roster.mjs:1407-1439` | `overlapReminderFor(state, callerSessionId, prefixes)` —— 生成 `Overlap: worker <id8> already covered …`（`:1434` 的 `head`） | **删函数** |
| 2 | `blackpig-roster.mjs:1443-1467` | `rememberDispatchPaths(...)` —— 调 `overlapReminderFor`（`:1461`）并维护 `dispatchPathsState()` | **删函数**；并把 `dispatchPathsState()` / `releaseDispatchPathsOf()`（`:2165` 调用）/ `pruneDispatchPaths` / `DISPATCH_PATHS_MAX_PER_SESSION` / `extractPathPrefixes` 一并判死（见 13.3） |
| 3 | `blackpig-roster.mjs:1829-1892` | `reuseCandidateFor(...)` —— 生成 `Reuse candidate: <id8> …`（`:1886` 的 `head`） | **删函数**（推荐路径整条消失，见 13.4） |
| 4 | `blackpig-roster.mjs:2667-2673` | 调用点（`let overlapLine = ''` / `try { overlapLine = rememberDispatchPaths(...) } catch`） | **删这段**；并删 `:2680` 起的 `reuseLine` 与它们拼进回执的地方 |
| 5 | `blackpig-roster.mjs:1473` | 注释：``后者更具体、更可执行，所以排在 `Overlap:` **后面**`` | **删/改注释**（否则下一个人会以为这两行还在） |
| 6 | **`verify.ps1:878-879`** | `# Overlap 必须保留（本次不动它）` / `if (-not $rosterText.Contains('Overlap: worker ')) { … 丢了 Overlap: 提醒 }` | **删这两行**（D：不改断言 ⇒ 自检立刻红） |

#### 13.3 `rememberDispatchPaths` 删掉之后的连带面（**必须一次判完**）

`rememberDispatchPaths` 是 `dispatchPathsState()` 的**唯一写入方**。它一删，下面这些变成**只读或完全无人调用**：

| 符号 | 位置 | 判死结论 |
|---|---|---|
| `dispatchPathsState()` | `:1443-1467` 附近 / `globalThis` 上的 Symbol | **删**（无人写、无人有意义地读） |
| `releaseDispatchPathsOf()` | `:2165`（`agent/disposed` 里调用） | **删**（没有状态可释放） |
| `pruneDispatchPaths()` | 同段 | **删** |
| `extractPathPrefixes()` | 同段 | 若 `extractBriefPaths()`（`reuseCandidateFor` 用，`:1831`）**另有一份**则删；若共用则**保留** —— **实施时先 grep 调用点再决定，不要盲删** |
| `DISPATCH_PATHS_MAX_PER_SESSION` / TTL 常量 | 同段 | 删 |

**⚠️ 纪律**：这一波删除**必须逐个 grep 调用点**（`grep -n "dispatchPathsState\|releaseDispatchPathsOf\|rememberDispatchPaths\|overlapReminderFor\|pruneDispatchPaths"`），任何一处漏删都会留下「导入但未使用」的死符号，或者更糟 —— 删了 `releaseDispatchPathsOf` 但 `:2165` 还在调 ⇒ `agent/disposed` 监听器里抛 `ReferenceError`（虽有 try/catch，但会每 disposed 刷一条 warn）。

#### 13.4 删掉 `reuseCandidateFor` 之后，改动 18（S1-19 三态）怎么办

**这是本次最容易漏的一处交叉影响，写死**：

- `reuseCandidateFor`（`:1829-1892`）是 **S1-19 三态加固**的主要消费方（`:1858-1868` 的 `occupancy.skip` / `typeof percent === 'number'` 就是那个「脆弱闸门」）。
- **删掉它之后**，`contextOccupancyOf` 的现行消费方是 `queryWorkerList`（`blackpig-roster.mjs:1722-1789`）；原诊断消费方 `reuseCandidateDiagnose` 已于 2026-11-30 批次 9 连同 8 个相关死符号删除（共删 8,632 字节），三态落点随之外移到 `contextOccupancyOf` + `queryWorkerList`。
- **所以改动 18 的现行落点只剩两步**（推荐路径的僵化闸门不再需要）：
  1. **契约注释**：`contextOccupancyOf` 的 `:1449-1465` 写死三态 —— `skip` 与 `percent: undefined` **都表示未知**，**任何调用方不得把未知当 0 或当合格**；
  2. **名单过滤/展示**：`queryWorkerList` 在 `:1756` 只用 `typeof occupancy?.percent === 'number' && occupancy.percent >= QUERY_CTX_MAX_PCT` 过滤，`:1783-1785` 展示 `ctx=${item.pct}`，未知由 `describeCtx`（`:1650-1654`）写成 `unknown` —— 未知既不排除、也不当合格。
- **反过来看这也是好事**：删掉 `reuseCandidateFor` 与 `reuseCandidateDiagnose` 之后，「读不到 ctx ⇒ 默认低于门槛 ⇒ 错误复用」这条链条**从代码里彻底消失**，S1-19 从「阻断项」降级为「契约文档 + 名单过滤/展示断言」。**这是本方案顺带拿到的安全收益，必须写进 PR。** 〔2026-12-01 改·事实〕

#### 13.5 验证状态

- **已验证（现象/代码事实）**：`:1407-1439` / `:1443-1467` / `:1829-1892` / `:2667-2673` / `:1473` 五处原文；`verify.ps1:878-879` 断言原文；`rememberDispatchPaths` 是 `dispatchPathsState()` 唯一写入方；`reuseCandidateFor` 是 `:1858-1868` 主消费方。
- **未验证（改动后效果）**：删掉 `Overlap:` 后「重复读同一片代码」是否真的变多（16 次里 0 次改变行为 ⇒ 预期不变，但**必须实测**）；`verify.ps1` 删断言后是否还有别的地方依赖它。

---

### 改动 14：`agent/disposed` 里抓 `contextPressure` 写 worklog（**先抓再释放**）〔组 E，D11〕

#### 14.1 时序依据（**已验证，这是本项唯一的技术核心**）

宿主 `asar:/dsh/node_modules/@deepseek-ai/dsh-subagent/src/manager.ts`：

```
....  dispose()/finishDisposal 路径：agent 离开注册表
174:  ctx.on('agent/disposed', ({ agent }) => {           // ← 载荷就是**活着的** agent 对象
176:    const activation = this.resident.get(agent.id)
177:    if (activation?.kind === 'local' && activation.handle.agent === agent) {
178:      void this.close(activation, () => this.finishDisposal(activation, false)).catch(…)
...
1102:   this.resident.delete(childId)                        // ← 此时才真正摘除
1105:   this.notifySettlement(activation, result)            // ← 给父会话发结算消息
1108:   this.host.emitLifecycle('subagent/end', { ... })     // ← 最后才发 subagent/end
```

⇒ **合理顺序**：`dispose()` → **`agent/disposed`（载荷 `payload.agent` 是活 agent，`agent.session` 还能读投影）** → `notifySettlement` → **`subagent/end`（此时已摘除，读不到）**。

**因此在 `subagent/end` 里抓 ctx = 永远读不到**。必须在 `agent/disposed` 里，且 **先抓 ctx，再执行现有的释放逻辑**。

#### 14.2 落点（写死）

`blackpig-roster.mjs:2159-2173` 现有监听：
```js
2159:  try {
2160:    ctx.on('agent/disposed', (payload) => {
2161:      try {
2162:        const id = sessionIdOfAgent(payload?.agent)
2163:        if (id === undefined) return
2164:        releaseDispatchClaimsOf(dispatchClaimsState(), id)
2165:        releaseDispatchPathsOf(dispatchPathsState(), id)
2166:        releaseDispatchCallerOf(id)
2167:      } catch (error) { warn(…) }
```

**改为**（顺序写死）：
```js
ctx.on('agent/disposed', (payload) => {
  const agent = payload?.agent
  const id = sessionIdOfAgent(agent)
  if (id === undefined) return
  // ① 先抓：此刻 `agent.session` 还活着（见 manager.ts:174 的载荷语义）。
  try {
    const snapshot = readContextPressureOf(ctx, agent)   // 复用 blackpig-roster.mjs:1645-1667 的投影读法
    if (snapshot !== undefined) recordCtxPctOf(ctx, id, snapshot)   // blackpig-worklog 里落盘
  } catch (error) { warn(…) }                            // 抓不到只丢这一条，不影响下面
  // ② 再释放（原有逻辑，顺序不动）
  try {
    releaseDispatchClaimsOf(dispatchClaimsState(), id)
    releaseDispatchCallerOf(id)
  } catch (error) { warn(…) }
})
```
**要点**：
1. **两个 try 分开** —— 「抓 ctx 失败」不得阻止「释放 claim」，否则一个读取故障会把去重表永久卡住（同一类「静默吞错 + 副作用」的坑，见 ③-A 级第 2 条）。
2. `readContextPressureOf` **不要**直接调 `contextOccupancyOf(ctx, id)` —— 那个函数内部走 `liveAgentOf()`（`:1617-1626`）查 `agents.get()`，在 `agent/disposed` 这一刻**注册表里可能已经查不到**。应**直接用载荷里的 `agent`**（与 `watchdog.mjs:1845 contextUsageOf(ctx, agent)` 同一手法：入参就是 agent，不查注册表）。
3. 监听器整体**不得抛**（`agent/disposed` 是 `emit`，宿主会兜，但兜住 = 静默丢数据）。
4. **先抓再释放** 是硬约束（D11）：如果先 `releaseDispatchClaimsOf` 再抓，某一天那两行里加了个「顺手清掉 agent 的 session 引用」的优化，抓取就会静默变成永远 `undefined`。

#### 14.3 worklog record 加 `ctxPct`

`blackpig-worklog.mjs` 的 record 形状里加一个字段：

| 字段 | 类型 | 写入时机 | 说明 |
|---|---|---|---|
| `ctxPct` | `number \| undefined` | **只在 `agent/disposed` 那一次写**（每个 worker 一生**最多写一次**） | `Math.min(100, Math.round(tokens / window * 100))`，算法与 `blackpig-roster.mjs:1667` **同源** |
| `ctxPctWindow` | `number \| undefined` | 同上 | 当时的 `contextWindow`，便于事后判断这个百分比的分母 |
| `ctxPctAt` | `number \| undefined` | 同上 | 抓取时刻（`Date.now()`） |

**纪律**：
- 抓不到（无投影 / 无窗口 / 无样本）⇒ **三个键整个缺席**，**绝不写 `0`**（与 `file_info` 的 `sizeKnown:false` ⇒ `sizeBytes` 缺席同一纪律）。
- 这个字段**只用于展示**（改动 11 的 `ctx` 首选读法），**不得**参与任何「能否复用」的判定（现行名单过滤用 `QUERY_CTX_MAX_PCT`（`:1551`）在**活着**的 worker 上判定；旧 `REUSE_CONTEXT_MAX_PCT` 已随 2026-11-30 批次 9 删除）。 〔2026-12-01 改·事实〕
- worklog 的既有上限（2000 次调用 ≈ 137–225 KB，`blackpig-worklog.mjs:36-37`）不受影响 —— 每个 record 多约 **40 B**。

#### 14.4 验证状态

- **已验证（现象/代码事实）**：`manager.ts:174`（`agent/disposed` 载荷是活 agent）、`:1102`（先 `resident.delete`）、`:1105`（`notifySettlement`）、`:1108`（`subagent/end` 在最后）；`runtime-types.ts:292-300` 的注释原文 `An agent left the registry; AgentLoop emits this after driver quiescence and scoped-registration unwind, but before session detachment.`（**「before session detachment」正是本项能成立的前提**）；`blackpig-roster.mjs:2160-2173` 现有监听。
- **未验证（改动后效果）**：`payload.agent.session` 在那一刻投影是否**一定**读得到（「before session detachment」是契约，但投影服务的 `snapshot()` 是否还返回 `contextPressure` 必须真机确认）。

---

### 改动 15：台账提醒文案改写（`worker alive, still running` → `reported N ago (completed, X KB), unconfirmed` / `no report`）〔组 E〕

#### 15.1 现状（已验证）

`blackpig-missions.mjs:419-438` `missionStatusOf(item, ctx, settled)`：
```js
432:        if (live !== undefined && live !== null) return 'worker alive, still running'
433:        return settled === null ? '' : settled.has(childId) ? 'worker died' : 'no settlement'
```
**问题**：`worker alive, still running` 把「工人**还活着**」当成了「这件事**还没做完**」的证明。而实际语义是：**工人活着 ≠ 没交付**（它可能已经报告过、正在等下一件事）；反过来 **`settled` 里的记录才是「它结算了」**。`unclosedBlock()`（`:458-479`）把这句话直接拼进 `UNCLOSED: <task> (<status>, <ago>) — 重派或 ...`，于是模型看到「still running」就**不去确认**（清单只会越来越长）。

#### 15.2 改法（写死）

| 情形 | 现在 | 改后 |
|---|---|---|
| worker 活着，**且已有一份报告**（worklog / 台账里有结算记录） | `worker alive, still running` | **`reported N ago (completed, X KB), unconfirmed`** |
| worker 活着，**但没有任何报告** | `worker alive, still running` | **`no report`** |
| worker 已不在 + `settled` 命中 | `worker died` | 保留（或按同口径改成 `finished N ago, unconfirmed`，**实施时二选一并写进注释**） |
| worker 已不在 + `settled === null` | `''`（整个状态短语不写） | 保留 |
| 读不到 `agents` 服务 | `''` | 保留 |

**`reported N ago (completed, X KB), unconfirmed` 的字段来源（写死）**：
- `N ago` = `formatAgo(now - lastReportAt)`，复用同文件 `:471` 的 `formatAgo`；
- `completed` = worklog / 台账里那条结算记录的 `stopReason`（`completed` / `error` / `aborted`）；
- `X KB` = 结算时那份报告正文的字节数（`lastAssistantMessage` 的字节数；若拿不到则**整段省略**，不写 `0 KB`）；
- `unconfirmed` = **这个词是整条改动的重点**：语料上把「有报告」与「有人确认过」区分开 —— 这正是 `:2863` description 里已经写过的纪律（`a worker settling is NOT confirmation`），只是台账行一直没说。

#### 15.3 为什么不再做 v2 的 `turn-stopping` 钩子（成本论证，写进状态）

v2 的改动 9 是「`agent/turn-stopping` 里读台账、有欠账就 `agent.steer()`」。**本版不做**，理由（已验证）：
- `runtime-types.ts:401-411` 原文：`fresh steering runs another step, none closes the turn` ⇒ **steer 就是让它再跑一步**；
- 每提醒一次 = **多一次模型调用 / 多一个 step**，`turn/end` 随之推迟（`agent.ts:426-433` 的 `finally` 仍会写，但在额外 step 之后）；
- `readMissions()` 是**同步** `fs.readFileSync`（`blackpig-missions.mjs:160`），挂在**每回合**跑还要额外加缓存（v2 的 T1）；
- 而**改写一行文案**就能达到同一目的（让模型看见「有报告但未确认」），**成本是 0 个 step**。

⇒ **结论：用改动 15 替代 v2 的改动 9 + T1。** 若将来实测「文案不够」，再考虑 `turn-stopping`，届时把上面的成本论证原样搬进 PR。

#### 15.4 验证状态

- **已验证（现象/代码事实）**：`:419-438` 原文、`:458-479` 的 `unclosedBlock` 拼接方式、`:471` 的 `formatAgo`、`runtime-types.ts:401-411` 的 steer 语义、`blackpig-missions.mjs:160` 的同步读。
- **未验证（改动后效果）**：新文案是否让模型更常去 `CLOSE` / 去确认（验收看 `UNCLOSED:` 行的平均滞留时长）。

---
---

### 改动 16：删 461 B 逐字重复 `:2881-2883` + 重写 `subtalk.mjs:624-627` + 改 `verify.ps1:890` 〔组 F，D6〕

#### 16.1 现状（逐字实测）

**位置 A（被删方）**：`blackpig-roster.mjs:2875-2884`（`subagent_preset` 的 `prompt.description`）：
```js
2878:  'The complete, self-contained task, labelled `TASK:` / `INPUT:` / `OUT:`. ' +
2879:  'The worker runs under a DIFFERENT mode and cannot see this conversation. ' +
2880:  'Absolute paths, one per line. When two or more workers will touch the same code, dispatch one inventory worker first and pass its notes file (paths + line ranges) here instead of re-listing source dirs. ' +
2881:  'Absolute paths, one per line — only the directories or files you are CERTAIN this task will work in. ' +
2882:  'If the task is exploratory or its scope is a broad area, write `none` (reuse hints are suppressed for this dispatch — that is expected). ' +
2883:  'Do NOT write a generic parent directory (drive root, home dir, the whole workspace) to fill the field: that reads as "I don't know" and produces false reuse hints.',
```

**位置 B**：`subtalk.mjs:622-628`（`send_to_subagent` 的 `message` 属性）：
```js
624:            description: 'The follow-up instruction or correction to deliver. ' +
625:              'Absolute paths, one per line — only the directories or files you are CERTAIN this task will work in. ' +
626:              'If the task is exploratory or its scope is a broad area, write `none` (reuse hints are suppressed for this dispatch — that is expected). ' +
627:              'Do NOT write a generic parent directory (drive root, home dir, the whole workspace) to fill the field: that reads as "I don't know" and produces false reuse hints.',
```
`subtalk.mjs:625-627` 与 roster `:2881-2883` **内容相同（逐字）**，实测 **461 B**（roster 侧三行拼接，含 2 换行）。

#### 16.2 双重问题

1. **逐字重复 461 B**：同一段路径纪律在两个工具的 description 里各占一份，**改一处忘另一处**就是下一个 bug。
2. **根因是「放错了字段」**：`message` 本义是「follow-up instruction or correction」，而 `:625-627` 描述的是 **`prompt` 的路径清单纪律**。挂错字段会让模型以为**每次纠错都必须写一份绝对路径清单**。

#### 16.3 改法（写死）

**A 侧**：删除 `blackpig-roster.mjs:2881-2883` 三行。**⚠️ `:2880` 那句（221 B，inventory worker 纪律）只在 A 侧有，必须保留**；删除范围严格为 `2881-2883`，**不得连带 `2880`**。

**B 侧**：重写 `subtalk.mjs:624-627`：
```js
          message: {
            type: 'string',
            description: 'The follow-up instruction to deliver — what to change or add, and why. ' +
              'Write it as a brief: label the sections `TASK:` / `INPUT:` / `OUT:` (all three are required; a message missing any of them is refused before delivery). ' +
              'For a correction, name the specific deliverable you are correcting; do not restate the whole original task. ' +
              'This field is not a path list — absolute paths belong in the original `blackpig_subagent_preset` `prompt`; a follow-up only needs the paths that are new or changed.',
          },
```
必须做到：① `message` = brief / 纠错指令；② 点明三段式与 `briefGaps` 拒绝行为（`subtalk.mjs` 确实会拒）；③ 明确「这里不是路径清单」；④ 里面的工具名用**新名**（`blackpig_subagent_preset`）。

**C 侧（D6，本轮新增强调）**：`verify.ps1:882-891`
```powershell
882:  # (e) INPUT 参数说明（两个工具都要有那 380 字符）
883:  $inputNeedle = 'If the task is exploratory or its scope is a broad area, write `none`'
884:  if (Test-Path -LiteralPath $rosterPath -PathType Leaf) {
885:      $rosterText = Get-Content -LiteralPath $rosterPath -Raw -Encoding UTF8
886:      if (-not $rosterText.Contains($inputNeedle)) { …'subagent_preset 的 prompt 参数缺 INPUT none 说明' }
887:  }
888:  if (Test-Path -LiteralPath $subtalkPath -PathType Leaf) {
889:      $subtalkText = Get-Content -LiteralPath $subtalkPath -Raw -Encoding UTF8
890:      if (-not $subtalkText.Contains($inputNeedle)) { …'send_to_subagent 的 message 参数缺 INPUT none 说明' }
891:  }
```
**`:890` 断言的正是我们刚刚删掉的那句话** ⇒ 不改它，`verify.ps1` 立刻报 `send_to_subagent 的 message 参数缺 INPUT none 说明`，**一次正确的删除会被自检判成回归**。

**改成（写死）**：
```powershell
888:  if (Test-Path -LiteralPath $subtalkPath -PathType Leaf) {
889:      $subtalkText = Get-Content -LiteralPath $subtalkPath -Raw -Encoding UTF8
890:      # 2026-xx-xx：message 是 brief 不是路径清单，旧断言（INPUT none 说明）已随重复串一并删除。
891:      if (-not $subtalkText.Contains('This field is not a path list')) { [void]$worklogProblems.Add('blackpig_send_to_subagent 的 message 参数缺「不是路径清单」说明') }
             if ($subtalkText.Contains('Absolute paths, one per line')) { [void]$worklogProblems.Add('blackpig_send_to_subagent 的 message 参数又混进了路径清单（461 B 重复串回来了）') }
```
（**反向断言**是关键：不只验「新句子在」，还验「旧句子不在」—— 否则将来有人把重复串加回去，自检不会响。）

**A 侧的断言（`:883-886`）保留但把文本改新名**：`$inputNeedle` 仍然存在（`prompt` 里那句话**没删**），所以 `:886` 只需把 `subagent_preset` 改成 `blackpig_subagent_preset`。

#### 16.4 验证状态

- **已验证（现象/代码事实）**：两处原文逐字；`2880` 与 `2881` 内容不同；`subtalk:625-627` 与 `roster:2881-2883` 相同；**461 B**（roster 侧）/ **543 B**（subtalk 侧四行含首句）；`verify.ps1:883` 的 `$inputNeedle` 与 `:890` 的断言。
- **未验证（改动后效果）**：模型对重写后 `message` description 的理解。

---

### 改动 17：watchdog 冷读 Promise 判断写反（`:1348` 加 `await` + 5 函数 async + `setInterval`）〔组 F，D7 / D8〕

#### 17.1 现状（逐字，已验证）

`blackpig-watchdog.mjs:1347-1358`：
```js
1347:  try {
1348:    const read = ctx.sessionQuery?.readSession?.(parentId)
1349:    // `readSession` 在宿主里是同步返回（`cold-read.ts`）；若将来变异步，这里按
1350:    // 「拿不到」处理 —— 宁可这一轮不补，也不要把 Promise 当事件数组遍历。
1351:    if (read !== null && typeof read === 'object' && typeof read.then !== 'function') {
1352:      const maxSeq = harvest(read.events)
1353:      return { settled, receipts, receiptSeqs, receiptIds, upperSeq: maxSeq, source: 'cold' }
1354:    }
1355:  } catch {
1356:    // 冷读也失败 ⇒ 空集 ⇒ 这一轮不认账（安全方向：不误标已送达）。
1357:  }
1358:  return { settled, receipts, receiptSeqs, receiptIds, upperSeq: undefined, source: 'none' }
```

**BUG**：`readSession` 是 **`async`**（`asar:/.../dsh-session-query/src/index.ts:196`），`read` **恒为 Promise**，`typeof read.then !== 'function'` **永远为 false** ⇒ 分支体**永不执行** ⇒ **冷读回退从未生效**（`source` 永远是 `'none'`）。`:1349` 的注释（「宿主里是同步返回」）本身就是错的。

**旁证**：`blackpig-roster.mjs:250` 对同一接口**用了 `await`**。

#### 17.2 改法 17a：改判据

```js
  try {
    const read = await ctx.sessionQuery?.readSession?.(parentId)
    if (read !== null && typeof read === 'object' && Array.isArray(read.events)) {
      const maxSeq = harvest(read.events)
      return { settled, receipts, receiptSeqs, receiptIds, upperSeq: maxSeq, source: 'cold' }
    }
  } catch { … }
```
判据从「`.then` 不是函数」改为「**有 `events` 数组**」—— 这是**实质判据**，与返回类型无关。同时**改掉 `:1349-1350` 的错注释**。

#### 17.3 改法 17b：**5 个函数签名必须同时改 async**（D7）

只把 `:1348` 改成 `await` 会得到 `SyntaxError`（`await` 不在 async 函数里）。按调用链**一路 `await` 到 `setInterval`**：

| # | 函数 | 行号（已验证） | 改成 |
|---|---|---|---|
| 1 | `tick(instance, now)` | `:2082` | `async function tick(instance, now)` |
| 2 | `reconcileAll(ctx, warn, now)` | `:2173` | `async function reconcileAll(...)` |
| 3 | `reconcileParent(ctx, warn, parentId, agent, now)` | `:1615` | `async function reconcileParent(...)` |
| 4 | `sweepContext(ctx, warn, now)` | `:1935` | `async function sweepContext(...)` |
| 5 | `watchdogTick(now)` | `:2516`（**导出**） | 见 17e（**破坏性变更**） |

`tick()` 体内对 `reconcileAll` / `sweepContext` 的调用要加 `await`；`reconcileAll` 内对 `reconcileParent` 的调用同理。

#### 17.4 改法 17c：`setInterval:2452` 必须 `void` + catch（否则 unhandled rejection）

现状 `:2450-2458`：
```js
2452:    timer = setInterval(() => {
2453:      try {
2454:        tick(instance, clock())
2455:      } catch (error) {
2456:        warn(`a watchdog tick threw and was contained: ${messageOf(error)}`)
2457:      }
2458:    }, tickMs)
```
`tick` 变 async 后，`:2454` 返回的 Promise **不再进 `try/catch`** —— 异步阶段抛的错会变成 **unhandled rejection**（既不会 warn，也可能把进程带走）。改为：
```js
    timer = setInterval(() => {
      void Promise.resolve()
        .then(() => tick(instance, clock()))
        .catch((error) => warn(`a watchdog tick threw and was contained: ${messageOf(error)}`))
    }, tickMs)
```
要点：**`void` + `.catch()` 缺一不可**；另建议加 `let ticking = false` **防重入**（冷读大日志时 tick 堆积）。

#### 17.5 改法 17d：⚠️ **破坏性变更 —— `watchdogTick` 是导出同步 API**

现状 `:2510-2523`：
```js
2516: export function watchdogTick(now) {
2517:   const bag = state()
2518:   const instance = bag.active
2519:   if (instance === undefined) return false
2520:   const at = now === undefined ? instance.clock() : now
2521:   tick(instance, at)
2522:   return true
2523: }
```
- **导出**、**同步**、返回 `boolean`（离线单测 + 人工排障入口，见 `:2511` 注释）。
- 改 async 后变 `Promise<boolean>`，**两类调用方都会坏**：同步断言 `watchdogTick() === true`、以及不 `await` 就继续读 `watchdogSnapshot()` 的测试。
- **必须写进 PR 的 breaking change 段**，给迁移说明：调用方改成 `await watchdogTick()`；若坚持同步，只能提供 `watchdogTickSync()`（内部 fire-and-forget + 返回 `true`），但那**不再是「跑完一轮」的语义**，不建议。

#### 17.6 验证状态

- **已验证（现象/代码事实）**：BUG 存在与根因（`readSession` 是 `async`）、5 个函数签名与行号、`:2452` 的 `setInterval`、`:2516` 的导出同步 API、`blackpig-roster.mjs:250` 的 `await` 旁证。
- **未验证（改动后效果）**：改后 `source === 'cold'` 能否真的出现；`watchdogTick()` 的调用方是否都已适配。

---

### 改动 18：复用门槛 S1-19 三态判定 〔组 F，D12〕

本卡最近全文复核：2026-12-01

> **范围已因改动 13 / 批次 9 两次收窄**：`reuseCandidateFor` 被删 ⇒ 推荐路径消失；`reuseCandidateDiagnose` 已于 2026-11-30 批次 9 连同 8 个相关死符号删除（共删 8,632 字节）⇒ 诊断消费方也消失。三态契约的现行落点随之外移到 `contextOccupancyOf`（`blackpig-roster.mjs:1503-1508`）+ `queryWorkerList`（`:1722-1789`）。本节保留完整的**分析**（这是有价值的推理，不该随删码一起丢），**改法的适用范围**按 13.4 和本节的「现行落点」收窄。 〔2026-12-01 改·事实〕

#### 18.0 `contextPressure` 全包调用点审计（**保留 v2 的审计，只改编号**）

搜索范围：`<pkg>` 下 11 个 `.mjs` 全量搜 `contextPressure|contextOccupancy|contextUsage|QUERY_CTX_MAX_PCT|liveAgentOf|CTX-HIGH|tokenMeter`（旧 `REUSE_CONTEXT_MAX_PCT` 已于 2026-11-30 批次 9 删除，现行常量名 `QUERY_CTX_MAX_PCT`，`:1551`）。 〔2026-12-01 改·事实〕

| # | 调用点（path:line） | 读什么 | 是否依赖 live agent | 受影响？ | 影响形态 |
|---|---|---|---|---|---|
| A | `blackpig-roster.mjs:1503` `contextOccupancyOf()` → `:1504` `liveAgentOf()`；三态计算在 `:1471` `contextOccupancyOfSession()` | 投影 | **是**（`:1504-1506`） | 受影响（已知） | 非 live ⇒ `{skip:true}`，调用方按未知处理 |
| B | ~~`blackpig-roster.mjs:1858`（`reuseCandidateFor` 内）~~ **已删除（改动 13）** | 复用门槛 | 是 | **已随 `reuseCandidateFor` 消失** | 历史留档 |
| C | ~~`blackpig-roster.mjs:1968`（`reuseCandidateDiagnose` 内）~~ **已删除（2026-11-30 批次 9，连同 8 个死符号）**；现行对应 `blackpig-roster.mjs:1752-1756`（`queryWorkerList` 内） | 诊断/名单展示 | 是 | **已迁移** | `describeCtx`（`:1650-1654`）把未知写 `unknown`；`:1756` 只过滤已知 `>= QUERY_CTX_MAX_PCT` 的数字 |
| D | `blackpig-watchdog.mjs:1845` `contextUsageOf(ctx, agent)` | 投影 | **否**（入参是 `agent`） | 不受「已结束 worker」影响 | 见 18.1 |
| E | `blackpig-watchdog.mjs:1983`（`sweepContext` 调 D） | `[CTX-HIGH]` | 否 | **受影响（另一原因）** | 见改动 19 |
| F | `blackpig-watchdog.mjs:1875`（`ctxNoticeText` 的 `${pct}%`） | 文案 | 否 | **不是缺陷** | 只是把 `usage.pct` 拼进文案 |
| G | `blackpig-roster.mjs:1756` 名单过滤 `typeof occupancy?.percent === 'number' && occupancy.percent >= QUERY_CTX_MAX_PCT`（`= 65`，`:1551`） | 判定 | 是 | **受影响 —— S1 级（原复用闸门）** | 未知不排除、也不当合格；原复用门槛 `REUSE_CONTEXT_MAX_PCT` 已删除 |
| H | `blackpig-roster.mjs:1885` 回执 `ctx ${best.percent}%` | 文案 | 是 | 不受影响 | 缺失就不写 |
| I | `subtalk.mjs:284` `liveAgentOf(ctx, id)` → `:359` `describeTarget` | 目标状态 | 是 | 不受影响 | 非 live 时**明确返回 `finished`**（`:374-375`），正确行为 |
| J | `blackpig-watchdog.mjs:398-399` `CONTEXT_PRESSURE_KEY` 常量 | 常量 | — | 不受影响 | — |
| K | `blackpig-watchdog.mjs:119-123` 注释 | 文档 | — | 不受影响 | — |

**全包没有别的 `tokenMeter` / `contextPressure` 读点**（`guard-v10.mjs`、`compat.mjs`、`blackpig-file-guard.mjs`、`blackpig-worklog.mjs`、`blackpig-missions.mjs`、`blackpig-retention.mjs`、`section-mute.mjs`、`file-info.mjs` 均 0 命中）。【已验证】

**2026-12-01 复核**：上表 A/C/G 已按现行代码校正；B 的 `reuseCandidateFor`（改动 13）与 C 的 `reuseCandidateDiagnose`（2026-11-30 批次 9）均已删除。C/G 的现行三态落点为 `contextOccupancyOf` + `queryWorkerList`（`blackpig-roster.mjs:1503-1508` / `:1722-1789`）；其中 `contextOccupancyOf` 现为 6 行 wrapper，三态计算主体在 `contextOccupancyOfSession`（`:1471-1495`）。 〔2026-12-01 改·事实〕

#### 18.1 `watchdog.mjs:1845` 不依赖 live agent（结论：无需改）

- 签名 `contextUsageOf(ctx, agent)`，**入参就是 agent 对象**，函数体内**没有** `agents.get()` / `liveAgentOf`（`:1850-1869` 只读 `agent?.session`）。
- 调用方 `:1974-1980` 已按 live 过滤（`agentById()` 拿不到 ⇒ `bag.spawned.delete(childId)` + `continue`）。
- 读不到的分级很清楚：服务缺失 → `{unavailable:true}`（`:1851-1852`）；`agent.session` 缺失 → `undefined`（`:1854`）；投影抛错 → `undefined`（`:1859-1860`）；无 `contextWindow` → `{pct:null}`（`:1864`）。**没有一处把「读不到」当 0。**

#### 18.2 为什么当年是 S1（**这段分析保留**）

`reuseCandidateFor` 的两道闸门（现已随改动 13 删除，分析留档；以下为删除前原文，其中 `REUSE_CONTEXT_MAX_PCT` 也已在 2026-11-30 批次 9 删除，现行名单过滤用 `QUERY_CTX_MAX_PCT`，`:1551`/`:1756`）： 〔2026-12-01 改·事实〕
```js
1841:  if (agent === undefined) continue                     // 闸门①：非 live 直接淘汰
1860:  if (occupancy.skip) continue                          // 闸门②：算不出占用 ⇒ 淘汰
1862:  if (typeof occupancy.percent === 'number' && occupancy.percent >= REUSE_CONTEXT_MAX_PCT) { … continue }  // 常量已于 2026-11-30 批次 9 删除；历史原文
```
- 闸门①只要有活着的 worker 才继续；闸门②**`skip:true` 一律淘汰**。
- 所以「读不到 ctx ⇒ 默认低于门槛 ⇒ 错误复用」**在当前代码里不成立**。
- **但结构脆弱**：`:1862` 只有 `typeof percent === 'number'` 能拦，`percent === undefined` 会**直接落到 `:1869` 入列并被推荐** —— 「未知」与「合格」在**数据类型上是同一个分支**，只靠 `undefined` 与数字的类型差苟着。**只要有人把 `:1860` 的 `if (occupancy.skip) continue` 放宽（比如「想提高复用率」），错误复用立刻发生。**
- 而本次改动（11 的详情层 ctx、14 的 worklog `ctxPct`）**正好在动这块**：一旦有人想「让已结束 worker 也能算 ctx」，最直觉的实现就是改 `contextOccupancyOf` —— 那就同时打穿两道闸门。

#### 18.3 改法（**三态**，适用范围已按 13.4 收窄）

**(a) `contextOccupancyOf` 的契约注释（`:1449-1465`）写死三态**： 〔2026-12-01 改·事实〕

| 返回形状 | 含义 | 调用方纪律 |
|---|---|---|
| `{ skip: true, reason }` | **读不到**（无服务 / 无 session / 无投影 / 无窗口 / 抛错） | **不得当作 0、不得当作合格** |
| `{ skip: false, window, percent: undefined }` | **有窗口、无样本**（刚派出、还没发过请求，`:1490`） | **同样是未知**，同一处理 |
| `{ skip: false, window, percent: number }` | **算出来了** | 只有这一种可以拿去做阈值比较 |

**(b) 若将来恢复推荐路径**（或改动 13 被回滚），按 v2 的写法**穷尽式**判定：
```js
  const occupancy = contextOccupancyOf(ctx, childId)
  if (occupancy.skip === true) { unknownCandidates.push({ childId, reason: occupancy.reason ?? 'context unavailable' }); continue }
  if (typeof occupancy.percent !== 'number') { unknownCandidates.push({ childId, reason: 'no usage sample yet' }); continue }
  if (occupancy.percent >= QUERY_CTX_MAX_PCT) { warn?.(…); continue }
  candidates.push({ … })            // 到这里的 percent 一定是 number
```
并给「未知候选」一行**不叫** `Reuse candidate:` 的输出（措辞写死）：
> `Reuse? <id8> (<state>) — ctx unknown (<reason>); decide yourself or dispatch fresh`

**为什么选「拒绝推荐 + 如实标注」而不是「硬拒绝复用」**：`ctx` 只是**四个条件之一**（同 caller、仍存活、路径重叠、ctx < 65）；因为一个**观测缺失**就否定整个能力，会把所有「刚派出、还没发过请求」的 worker 一起误杀 —— 而这恰恰是最该复用的对象。

**(c) 现行三态落点：`contextOccupancyOf` + `queryWorkerList`**

> **历史说明**：`reuseCandidateDiagnose` 已于 **2026-11-30 批次 9** 按用户批准整段删除（连同 8 个相关死符号，共删 8,632 字节）；因此本项实现位置随之外移，不能再要求在它里面补三态分支。 〔2026-12-01 改·事实〕

- `contextOccupancyOf`（`blackpig-roster.mjs:1503-1508`；三态计算在 `contextOccupancyOfSession` `:1471-1495`，契约注释 `:1449-1465`）返回三态：
  - `{ skip: true, reason }` —— 读不到，**未知**；
  - `{ skip: false, window, percent: undefined }` —— 有窗口但无样本，**同样是未知**；
  - `{ skip: false, window, percent: number }` —— 只有这一种可以拿去做阈值比较。
- `queryWorkerList`（`blackpig-roster.mjs:1722-1789`）是现行消费方：
  - `:1752-1756` 用 `ctxOccupancyForQuery` 合并活投影/worklog 快照，再经 `describeCtx`（`:1650-1654`）生成展示值并过滤；
  - `:1756` 只过滤 `typeof occupancy?.percent === 'number' && occupancy.percent >= QUERY_CTX_MAX_PCT`，所以 `skip:true` 与 `percent === undefined` **都不排除**；
  - `:1767-1775` 的摘要/空名单文案把「已知 ≥ 65% 被隐藏」与「读不到/未知」分开表述；保留逻辑仍以 `:1756` 的数字类型判断为准。
  - `:1783-1785` 渲染 `ctx=${item.pct}`，未知项显示 `ctx=unknown`（**不是 0%**）。

**核心判据不变：未知 ≠ 0 ≠ 合格**。`skip:true` 与 `percent === undefined` 都只能当未知：不得当 0、不得当已验过低于阈值、也不得从名单里排除；只有 `typeof percent === 'number'` 才允许做阈值比较。 〔2026-12-01 改·事实〕

**(d) 与改动 11 的边界（写死）**：`blackpig_query` 的 `ctx` **另开读取路径**（11.7 的三级），**不改 `contextOccupancyOf` 对非 live 的 `skip` 语义**。

#### 18.4 验证状态

- **已验证（现象/代码事实）**：18.0 的 11 处命中表；`reuseCandidateFor` 双闸门原文（历史留档）；`contextOccupancyOf` 的现行三态返回（`:1503-1508`，计算主体 `contextOccupancyOfSession` `:1471-1495`）；`queryWorkerList` 的过滤与展示（`:1752-1756` / `:1783-1785`）；`describeCtx` 的 `unknown`（`:1650-1654`）；`QUERY_CTX_MAX_PCT = 65`（`:1551`）。
- **未验证（改动后效果）**：「未知 ⇒ 列入 + 标 `ctx unknown`」的观感；原改动 13 删除后 S1-19 已无推荐代码路径。 〔2026-12-01 改·事实〕

---

### 改动 19：`[CTX-HIGH]` 静默漏报（`watchdog.mjs:1984` 加 warn；核实 `:1987`/`:1998` 是**无害 `continue`**）〔组 F〕

#### 19.1 先纠两个定位（**已验证**）

1. **`:1875` 不是判据、也不是「告警是否发出」的判断点。** `:1872-1877` 是**文案拼装函数** `ctxNoticeText(childId, pct, window)`；它只在 `:2051` 的投递处被调用，而到那一行 `usage.pct` **必然已是 number 且 `>= CTX_THRESHOLD_PCT`**（`:2000`/`:2004` 已筛过）。**所以 `:1875` 本身不会漏报，也不会插值出 `undefined%`。**
2. **`:1987` 与 `:1998` 是普通语句、不是 `catch` 块** —— 这是本轮**核实**的结论，必须先说清楚，否则会被人当成「又一个静默吞错」：

```js
1981:    let usage
1982:    try {
1983:      usage = contextUsageOf(ctx, resolved.agent)
1984:    } catch {
1985:      continue                          // ← ① 真正的「静默吞错」：catch 无日志
1986:    }
1987:    if (usage === undefined) continue   // ← ② 普通守卫语句，`continue` 是「跳过这个工人」，无害
1988:    if (usage.unavailable === true) { … :1988-1997 一条 warn + 停用 … }
1998:    if (usage.pct === null) continue    // ← ③ 普通守卫语句，同上，无害
```

⇒ **`:1987` / `:1998` 不是吞错**（它们不会吞掉异常，只是跳过本轮无关心的工人）。**真正要加 warn 的是 `:1984` 的 catch**。

#### 19.2 仍然存在的可观测性缺口（**受影响**）

- `:1984` 的 `catch` **完全静默**：`contextUsageOf` 里「`agent.session` 缺失」（`:1854`）、「snapshot 抛错」（`:1859-1860`）都返回 `undefined`，若它**真的抛了**（例如服务在调用瞬间被卸载），这里既不记日志也不计数 ⇒ **这一轮这个工人被静默漏评**（下一 tick 会重试，所以是「延迟」而非「永久丢失」，但**无任何可观测痕迹**）。
- 对照：服务**整个缺失**时反而是**有声**的（`:1988-1997` 一条 warn + 停用），而「单个工人读不到」是**最该被看见**的情况，却最静默。

#### 19.3 改法（写死）

**① `:1984` 加 warn（唯一必改的一行）**：
```js
1984:    } catch (error) {
1985:      warn(`[CTX-HIGH] reading context usage of ${childId.slice(0, 8)} threw and was skipped this tick: ${messageOf(error)}`)
1986:      continue
1987:    }
```
**② 可选（推荐，但独立于 ①）**：把 `:1987` / `:1998` 的静默跳过做成**计数 + 收敛日志**（**不改变投递行为**）：
```js
    if (usage === undefined) { bag.ctxUnread.set(childId, { reason: 'no contextPressure projection / session unreadable', at: now }); continue }
    …
    if (usage.pct === null) { bag.ctxUnread.set(childId, { reason: 'no contextWindow or no usage sample', at: now }); continue }
    bag.ctxUnread.delete(childId)                       // 读到了就清掉「未知」痕迹
```
并在 `sweepContext` 末尾（`:2058` 之后）加一次**收敛 warn**：
```js
if (bag.ctxUnread.size > 0) {
  warn(`[CTX-HIGH] ${bag.ctxUnread.size} worker(s) had unreadable context this tick and were NOT evaluated: ` +
    [...bag.ctxUnread].slice(0, 5).map(([id, v]) => `${id.slice(0,8)}=${v.reason}`).join(', '))
}
```
要点：
- **`warn` 必须限频**（同 `bag.ctxUnavailable.noted` 的既有做法），否则读不到的工人会每 tick 刷一条；
- **绝不因为读不到就发 `[CTX-HIGH]`** —— 那是伪造告警；只记「漏评」，不发；
- 新增状态 `ctxUnread` 要进 `watchdogSnapshot()`（`:2525-2530` 的返回值），便于离线核对。

#### 19.4 验证状态

- **已验证（现象/代码事实）**：`:1981-1998` 原文（`:1984` 是 catch、`:1987`/`:1998` 是 `if … continue`）；`:2000`/`:2004` 的两次筛选；`:1872-1877` 只是文案；`:2051` 的投递点。
- **未验证（改动后效果）**：warn 的噪音水平（限频是否够）。

---

### 改动 20：`list: true` 被粘滞失败账本阻断 〔组 F，D13〕

#### 20.1 机制（**已验证，逐行**）

1. **失败账本**：`FAILED_STEPS_KEY`（`Map<sessionId, entries[]>`，TTL **30 分钟**）。写入点 `guard-v10.mjs:1778`：
   ```js
   1778:  entries.push({ tool: toolName, code: failure.code, snippet: failure.snippet, at: now })
   ```
2. **拦截器 `inspect()`**（`:1787-1835`）**只看工具名**是否在 `DELEGATION_TOOLS` 里：
   ```js
   1788:  const toolName = exec?.name
   1789:  if (typeof toolName !== 'string' || !DELEGATION_TOOLS.has(toolName)) return undefined
   ```
   —— **不看 `arguments`**。于是 `subagent_preset({ list: true })`（一个**纯只读**的名册查询）与 `subagent_preset({ task: … })`（真派活）走**同一条闸门**。
3. 后果：一次派活失败 → 账本记账 → **接下来 30 分钟内所有 `subagent_preset` 调用都被拦**，包括 `{list: true}`。而 `{list: true}` 恰恰是模型「想搞清楚该派给谁」时**最该能用的那个调用** ⇒ **粘滞状态把补救动作也一起锁死了**。（与改动 4 的 `FAILED_STEPS_EXEMPT` 那条死循环是**同一族**问题。）

#### 20.2 改法（写死，**1 行**）

在 `:1789` 之后紧跟加：

```js
1789:  if (typeof toolName !== 'string' || !DELEGATION_TOOLS.has(toolName)) return undefined
   +    if (exec?.arguments?.list === true) return undefined
```

**要点**：
1. **必须用 `=== true`**（不是真值判断）—— 与 `blackpig-roster.mjs:2925` 的 `if (args?.list === true)` 同口径；schema 里 `list` 就是 `boolean`。
2. **位置必须在 `:1789` 之后**（先确认这是派活工具，再放行只读调用）；放在函数最前面也可以，但**不要**放在 `store` / `prune` 之后（那会先做一次无谓的账本操作）。
3. **`blackpig_query` 不需要这条**：它**不在** `DELEGATION_TOOLS` 里（新工具上线时**不要**加进去），所以 `:1789` 第一关就放行了。
4. **`silent` / 其它参数不放行** —— 只放 `list === true` 这一种**纯只读**形态。

#### 20.3 **不要改文案**（明确写死）

`guard-v10.mjs:1728-1736` 的拒绝文案：
```js
1732:    `上一步 \`${tool}\` 失败（\`${code}\`）。` +
1733:    '派一个能处理的 worker 去解决它（做法：把错误原文写进 brief 的 INPUT 一并交给它）；' +
1734:    '做不到就停下向用户报『未完成 + 证据』。只贴原文、不派活，等于没处理。'
```
**这段话是对的**：它要求「要么派活解决、要么停下报告」，正是本闸门的目的。本次只改**闸门的适用范围**（放行只读），**不改措辞** —— 改了会让「失败必须被处理」这条纪律变软。

#### 20.4 验证状态

- **已验证（现象/代码事实）**：`:1778` 记账、`:1787-1789` 只看工具名、`:1804-1835` 的清除/拦截逻辑、`:1728-1736` 文案、`FAILED_STEPS_KEY` 与 TTL 30 分钟、`:2925` 的 `list === true`。
- **未验证（改动后效果）**：放行 `{list:true}` 之后，「失败必须处理」的纪律是否真的没被绕过（模型不能用 `{list:true}` 之外的只读调用来清账）。

---

### 改动 21：`interrupt` 默认改 `false` 〔组 F，D5〕

#### 21.1 现状（三处，已验证）

| # | 位置 | 现原文 |
|---|---|---|
| 1 | `subtalk.mjs:717-719` | `const shouldInterrupt = args.interrupt === undefined ? interruptBeforeSend : args.interrupt === true` |
| 2 | `subtalk.mjs:468` | `const interruptBeforeSend = config?.interruptBeforeSend !== false` |
| 3 | `cordis.patch.yml:405-406` | `config:` / `interruptBeforeSend: true` |
| 4 | `subtalk.mjs:885` | `'\`send_to_subagent\` already requests an interrupt before delivering; use this only to stop '`（`stop_subagent` 的描述）|
| 5 | 包内 README 的 interrupt_agent 参数段 | 描述 `send_message` 与 `interrupt_agent` 的参数差异（其中提到本包的 `send_to_subagent` / `stop_subagent`）  〔2026-12-01 改·引用〕 |

#### 21.2 改法（写死）

1. **代码默认**：`:468` 改 `const interruptBeforeSend = config?.interruptBeforeSend === true`（默认 **false**）；`:717-719` 的 `shouldInterrupt` 逻辑**保持不变**（它读的就是 `interruptBeforeSend`，只是那个值的默认变了）。
2. **⚠️ YAML 必须同改**：`cordis.patch.yml:406` 的 `interruptBeforeSend: true` → **`false`**。**只改代码默认而不改 YAML ⇒ 配置覆盖代码默认，改动完全无效**（`subtalk.mjs:468` 读的就是这个值）。这两处**必须在同一次提交里**。
3. **`:885` 的描述必须改**：默认 `false` 之后，「`send_to_subagent` already requests an interrupt before delivering」**变成假话**。改为：
   > `'… \`blackpig_send_to_subagent\` interrupts only when you pass \`interrupt: true\`; use this tool to stop a child WITHOUT sending it anything.'`
4. **`:631-634` 的 `interrupt` 参数描述也要改**（现在写 `Default true.`）→ `Default false. Pass true to cancel a running call first (a correction stuck behind a long tool call); leave it false to add information while the direction is still correct.`
5. **包内 README 的 interrupt_agent 参数段** 同步（把「默认先打断」的描述改成「默认只投递」）。 〔2026-12-01 改·引用〕

**为什么默认改 false**：改前每次 `send_to_subagent` 都会**先发一个 cancel**，而 `messageId` 只是宿主准入、**`interruptRequested` 也没有回执**（`:600-602`）—— 一个「顺手补一句」的动作会把 worker 正在跑的长工具调用**打断**，代价是白丢一个动作，收益是「不用等」。而绝大多数 follow-up（补一条路径、加一个约束）方向是对的，**不该被打断**。需要打断的少数情况（纠错）由模型**显式传 `interrupt: true`**。

#### 21.3 验证状态

- **已验证（现象/代码事实）**：`:717-719` / `:468` / `cordis.patch.yml:406` / `:885` / 包内 README 的 interrupt_agent 参数段 五处原文与因果链。 〔2026-12-01 改·引用〕
- **未验证（改动后效果）**：默认 `false` 之后「纠错被旧指令抢跑」的次数是否上升（验收看「同一 worker 被 `send_to_subagent` 纠正后又跑完错误动作」的计数）。

---

### 改动 22：`file_info` 加 `mtime`（`mtime` + `mtimeMs`）〔组 F，D10〕

> 本项**保留 v2 改动 11 的全部细节**（没有任何删减）。

#### 22.1 目标

让大脑（和模型）能回答「**这个东西是什么时候改的**」—— 现在 `file_info` 只回字节数与类型，一问「这份文件比我上次看的时候变了吗」就只能派一个 worker 去 `stat`，或者干脆瞎猜。

#### 22.2 现状（逐行实测）

| 项 | 实测值 | 证据 |
|---|---|---|
| 工具是**自造**的 | 独立小插件，只做「报字节数 / 存在性 / 列目录」 | `file-info.mjs` 共 **859** 行 / **39,726 B** |
| 注册点 | `ctx.tools.register({` 在 `:787`（`:788` 的 `name: TOOL_NAME`） | `file-info.mjs:787` |
| 名字常量 | `const TOOL_NAME = 'file_info'` | `file-info.mjs:119`（`export const name = 'blackpig-file-info'` 是**插件名** `:87`，不是工具名） |
| 返回字段 | `mode` / `listing` / `entries` / `totals` | `OUTPUT_SCHEMA` `:177-281`，`required: ['mode','entries','totals']` |
| **有没有 mtime** | **没有。一个字段都没有** | 输出 schema `:177-281`、`makeEntry()` `:479-488`、`inspectOne()` `:504-565`、`inspectDirectory()` 的 `rows.push` `:679`、`listingLines()` `:611-626`、`render()` `:726-749` |
| `FsInfo` 的声明 | `{ version; type; size?: number; mode?; }` —— **没有 mtime 字段** | 本模块注释 `:60`；`dsh-fs-local/lib/index.js:249-258` 的 `probe()` 只回 `version` / `mode` / `type` / `size` |
| **但底层读到了 mtime** | 只塞进**不透明的** `version` | `dsh-fs-local/lib/index.js:145-148`：`function versionOf(info) { return FsVersion(\`${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}\`); }` —— `info` 来自 `stat(path, { bigint: true })`（`:250`），所以是 **`mtimeNs`：纳秒 BigInt** |
| `listDir` 的条目 | 也带 `version` | `dsh-fs-local/lib/index.js:311-322` |

**一句话**：数据**已经在那条线上流过**（`FsInfo.version` 的第 4 段就是 `mtimeNs`），只是被当成「不透明令牌」扔掉了。

#### 22.3 要加的字段（写死）

在 **`entries[]`** 与 **`listing.entries[]`** 两处各加**两个**字段：

| 字段 | 类型 | 内容 | 何时出现 |
|---|---|---|---|
| `mtime` | `string` | **ISO 8601**，UTC，毫秒精度，形如 `2026-11-30T07:12:33.123Z` | 只在**拿到了**可信时间时出现；拿不到 ⇒ **两个键都整个缺席** |
| `mtimeMs` | `integer` | Unix 毫秒时间戳（`Date.parse(mtime)` 必须等于它） | 同上，与 `mtime` **成对出现、成对缺席** |

#### 22.4 必须同时改的 6 个地方（漏一处就是运行时错误，不是「少个字段」）

| # | 位置（实测） | 改法 |
|---|---|---|
| 1 | `OUTPUT_SCHEMA.listing.entries.items.properties`（**`:194-203`**，`items` 起于 `:194`、`properties` 在 `:197-201`） | 加 `mtime`（`{ type: 'string' }`）/ `mtimeMs`（`{ type: 'integer' }`）。这里 `additionalProperties: false`（`:196`）+ `required: ['name','kind','sizeBytes']`（`:202`）—— **不写进 `required`**（二者可选），但**必须写进 `properties`**，否则多一个键就是 `ToolOutputError` |
| 2 | `OUTPUT_SCHEMA.entries.items.properties`（**`:215-244`**） | 同上（`:217` 也是 `additionalProperties: false`，`:244` 的 `required` 同样**不加**） |
| 3 | `makeEntry()`（**`:479-488`**） | 加第 6/7 个可选参数（或改传对象），保持「`undefined` ⇒ 不写键」的既有写法（`...(sizeBytes === undefined ? {} : { sizeBytes })`） |
| 4 | `inspectOne()`（**`:504-565`**） | **`missing` / `error` / `directory` / `other` 四条早退分支都不带 mtime**（`:509-515` resolve 失败、`:524-530` stat 失败、`:535` missing、`:539` directory、`:543-549` other）；**只有走到 `:552-564`（`type === 'file'`）的两条分支**才尝试解析（`:555-561` 无 size 分支 + `:564` 正常分支） |
| 5 | `inspectDirectory()` 的 `rows.push`（**`:679`**） | 从 `entry.version` 解析；目录项（`kind:'dir'`）**不带** |
| 6 | **渲染（两处）** | `listingLines()` 的 `<entry …>`（**`:616-620`**）与 `render()` 的元数据 `<entry …>`（**`:735-741`**）。**不渲染也不算错**，但模型看的是 text —— 不渲染等于白加。建议：`<entry … mtime="2026-11-30T07:12:33.123Z"/>` |

> ⚠️ **`additionalProperties: false` + 输出校验**：输出方向是硬约束（本模块注释 `:172-175`：多一个键就是 `ToolOutputError`）。所以**先改 schema 再改产出**，或同一个 PR 里一起改 —— 只改产出不改 schema ⇒ **每次调用都抛 `ToolOutputError`**。

#### 22.5 ⚠️ `:126` `MAX_BYTES = 8192` 预算 —— **行为变化必须写进验收**

```js
124: /** 列目录模式的硬限（沿用原 ls）：条目数与文本 UTF-8 字节两个都生效，先到先截。 */
125: const MAX_ENTRIES = 200
126: const MAX_BYTES = 8192
```

**事实（已验证）**：
- `listingLines()` 生成的文本**逐字**既是 `execute` 里的**字节预算依据**，也是 `render` 的最终文本（`:610` 注释：`逐字一致`）；
- 截断走 `fits()`（`:695-699`）—— **先到先截**（条目数 200 或字节 8192，任一先到就停）；
- **每加一个 `<entry … mtime="2026-11-30T07:12:33.123Z"/>` 就是 +40 B 左右**（` mtime="` 8 B + 24 B 的 ISO 串 + `"` 1 B ≈ 33 B，加上后续可能的 `mtimeMs` 会更多 —— 若只渲染 `mtime` 约 **+33 B**，两个都渲染约 **+53 B**）。

**行为变化（写死，必须进验收）**：
- 一条平均长度 **A** 字节的 entry 行，加 mtime 后变 **A + 33**（或 **A + 53**）⇒ `8192 / (A+33)` 条 vs 原来 `8192 / A` 条；
- **例**：若 A ≈ 80 B，原来可容 `8192/80 ≈ **102**` 条 ⇒ 加 mtime 后 `8192/113 ≈ **72**` 条 ⇒ **一次 `listing` 少显示约 30 条**（上限仍是 200 条数，但字节限先到）；
- ⇒ **本项不是「纯粹加字段」**，它**减少了 `listing` 能返回的条目数**。这一点**必须**写进 ④ 改动 22 的验收项，并在 PR 里明说；若不可接受，备选是**只渲染 `mtimeMs`**（`<entry … mt="1766551953123"/>` ≈ +20 B）或**只渲染秒级**（`mtime="2026-11-30T07:12:33Z"` 少 4 B）。**默认方案：只渲染 `mtime`（+33 B），`mtimeMs` 只进 JSON 不进 text。**

#### 22.6 数据来源：**解析 `ctx.fs` 的 `FsInfo.version`**（而不是自己 `stat`）

**结论：选「解析 `version` 字符串」**。理由（按重要性）：

1. **没有第二个 `stat` 可调。** `ctx.fs` 暴露的是 `FileSystem` 服务（`dsh-fs/lib/index.js` 只导出 `FileSystem` / `FsError` / `FsVersion` / `fsErrorFromErrno` 等），provider（`dsh-fs-local`）的 `probe()` 就是**唯一**的元数据出口，而它已把 `mtimeNs` 编进了 `version`（`:145-148`）。
2. **另一条路是 `node:fs`，但它被本模块的安全取向明确排除**：`file-info.mjs:32-37` 写死「`node:fs` 会**绕过**部署的沙箱策略与路径解析契约。`ctx.fs` 是部署真正围栏过的那道 seam」。
3. **解析代价可控**：格式是 `dev:ino:size:mtimeNs:ctimeNs`（`:` 分隔、5 段、全是 BigInt 的十进制串）：
   ```js
   // 只读 version，不改 provider。解析失败一律返回 undefined（= 未知），绝不猜。
   function mtimeOfVersion(version) {
     if (typeof version !== 'string') return undefined
     const parts = version.split(':')
     if (parts.length !== 5) return undefined          // 形状变了 ⇒ 未知（不是抛错）
     const ns = parts[3]
     if (!/^\d+$/.test(ns)) return undefined
     const ms = Number(BigInt(ns) / 1000000n)          // 纳秒 → 毫秒（整数除法）
     if (!Number.isFinite(ms) || ms <= 0) return undefined
     return { mtime: new Date(ms).toISOString(), mtimeMs: ms }
   }
   ```
4. **不能「两个都做」**（先解析、失败再自己 stat）：`ctx.fs` 上**没有**独立的 `stat` 能给纳秒 —— 再 stat 一次拿回来的还是同一个 `version` 字符串。

**风险与硬纪律**：
- `version` 在宿主侧被明确定义为 **opaque**（`dsh-fs/lib/index.js:5` 与 `dsh-fs-local/lib/index.js:145` 都写 `Opaque version token`）。**它的格式不是契约** —— 宿主升级后可能变成 `missing:<targetKey>`（`:1029-1031` 的 `versionAfterWrite` 兜底就是这种形状）或 `v2:…`。
- 所以：**解析失败 ⇒ 两个字段都缺席（未知）**，**绝不**回退成 `0` / 当前时间 / `null`（与「`sizeKnown:false` 绝不编造 0」（`:58-70`）同一纪律）。
- 解析结果**只用于展示**；**不得**参与任何「文件是否被改动」的判定。
- 顺手把「`version` 里含 `mtimeNs`」写进 `file-info.mjs:60` 那行注释旁。

#### 22.7 与 worklog 缓存判据**必须分开**（写死，双向）

| 维度 | worklog / 台账的内部缓存（若有） | 本项（`file_info` 的 mtime） |
|---|---|---|
| 用途 | **内部**：判断文件有没有变，决定要不要重读 | **对外**：给人/模型看的「最后修改时间」 |
| 用哪份时间 | 自己的 `stat` 结果 / TTL | `mtime`（ISO）+ `mtimeMs`（机器可比） |
| 谁消费 | 模块内部 | 模型 / 用户的回执 |

> **规则（写死，双向约束）**：
> 1. **不得用 `file_info` 的 `mtime` 做缓存判据**：它是**被调用那一刻**的快照，不是缓存层每回合都能读到的值；拿它当缓存判据 = 把缓存正确性绑在一个可能根本没人调用的工具上。
> 2. **反之亦然：不得把内部缓存的 `mtimeMs` 暴露成 `file_info` 的输出** —— 那描述的是「缓存什么时候失效」，不是「文件什么时候被改」；TTL 命中时它**根本不是文件的时间**。
> 3. **两处共用一个物理事实（磁盘 mtime）是对的；共用一个变量、一个函数、一个字段都是错的。**

#### 22.8 验证状态

- **已验证（现象/代码事实）**：22.2 的 8 行实测、6 个落点行号、`MAX_BYTES=8192` 与 `fits()` 的「先到先截」、`version` 五段格式与 `mtimeNs`、`version` 是 opaque。
- **未验证（改动后效果）**：mtime 与磁盘是否逐字相符；**`listing` 可用条数下降多少**（必须实测 A 值再算）；`version` 格式漂移时的降级。

---

### 改动 23：工具面缓存不过期 —— **不改**（用户已定）〔组 F〕

**决策（写死，不再讨论）**：**工具面缓存不过期这件事，本次不改。** 理由（用户裁定）：**工具不常变，下次派活实测就能发现**。

**落点**：无。**不做的事**（列出来防止有人「顺手修一下」）：
- 不给 `blackpig-roster.mjs` 的 `collectLive` / `cachePath` 加 TTL 或版本号；
- 不给 `readRealTools`（`:245-260`）的缓存加失效判据；
- 不给 `cordis.patch.yml` 里任何 `cache` 配置加 `ttl`。

**已知代价（写进 ⑤ 已知限制）**：若某次装了新插件/新模式，**名册可能要等到下一次派活才能反映出来**；`blackpig_query({})` 也受同一缓存影响。**这是已接受的代价**，不是缺陷。

**验证状态**：决策**已验证**（用户裁定，2026-05-19 定稿）；观感**未验证（改动后效果）**（即：是否真的「下次派活就能发现」）。

---
## ⑤ 静默吞错的处置（审查结果）

> 本节是**独立审查**（不属于 23 项改动里的任何一项，但与之耦合）：把 `<pkg>` 里所有 `catch { /* 空 */ }` 与「读失败返回空值」的写法扫了一遍，按**后果**分三级。
> **处置原则**：只改「会让故障被固化成正常状态」的那一类。**C 级一律不动** —— 那些是「单条数据坏了就跳过它」，跳过的后果与不跳过一样。

### 5.1 A 级：**必改 3 处**（会伪造状态 / 会把故障固化）

| # | 位置 | 现在的写法 | 为什么必改 | 改法 |
|---|---|---|---|---|
| **A-1** | `blackpig-missions.mjs:172` | `} catch { return empty }`（`readMissions` 的 catch，`empty = { callerSessionId, items: [], readable: false }`） | **读失败返回空 items，且紧接着 `recordDispatch`（`:262-277`）会把这份「空」当成现状写回磁盘** ⇒ 一次临时读盘失败（文件被占用 / 半截 JSON）会把**整份台账覆盖成空**。这是「故障被固化成覆盖写」—— 最坏的一类静默吞错。 | ① `readMissions` 的 catch **必须在回执/写路径上可区分**：`readable:false` 已经是区分位（`:156` 的 `empty.readable = false`），**但调用方没人看它**；② `recordDispatch`（`:265`）与 `closeMission`（`:290`）在 `current.readable === false` 时**必须拒绝写入**，返回一个明确失败（`ledger-unreadable`），而不是拿空账本覆盖；③ 在 catch 里 `warn` 一次（带 file 与 error）。 |
| **A-2** | `blackpig-roster.mjs:259-261` | `} catch { return null }`（`readRealTools` 的 catch，四态压成 `null`：「没发过请求」「读失败」「会话不存在」「header 无 tools」全变 `null`） | **四态压成一态**，且**刷新失败会把旧缓存标成 `captured`** —— 上层拿到 `null` 分不清「这个会话还没发过请求」（正常，`:252-253` 的注释写得很清楚）还是「读取炸了」；更糟的是缓存层会把「这次没读到」当成「这次读到了」的时间戳，于是**旧快照被永久当成新快照**。 | 把返回改成**四态显式对象**：`{ kind: 'no-request-yet' }` / `{ kind: 'unreadable', error }` / `{ kind: 'no-session' }` / `{ kind: 'ok', names }`（或等价的可辨识联合）。cache 的 `capturedAt` **只在 `kind === 'ok'` 时更新**，其余三态保留旧值并**不刷新时间戳**。 |
| **A-3** | `blackpig-watchdog.mjs:2085-2089` | `try { bag = state() } catch { return }`（`tick()` 里取 `state()` 失败就整轮 return） | **整轮巡检静默不跑**：既不记日志、也不计数，外界看到的是「watchdog 在跑、什么都没发现」。`state()` 抛错意味着**整个 watch 表都读不出来** —— 这是最该被看见的情况。 | `catch` 里加 `warn`（限频，同 `warnOnceFactory` 的手法）+ 一个 `bag.lastTickError` 让 `watchdogSnapshot()`（`:2525-2530`）能看见；**仍然 return**（不继续跑是对的，但没有痕迹是错的）。 |

### 5.2 B 级：**建议改 4 处**（不伪造状态，但丢诊断信息）

| # | 位置 | 现状 | 建议 |
|---|---|---|---|
| **B-1** | `blackpig-watchdog.mjs:597` | `} catch { /* 单条投影读炸不影响其余条目；读不到的那条按「不是这个孩子的」处理。 */ }` | 注释说得对，但**按「不是这个孩子的」处理 = 静默少算一个 running**。建议：`catch` 里累加一个 `skippedViews` 计数，在函数末尾（或调用方）`warn` 一次。**不改判定。** |
| **B-2** | `blackpig-watchdog.mjs:1041-1043` | `} catch { return [] }`（watch 表反序列化失败 ⇒ 空表） | **空表 = 「没有任何工人在看」**，与「读失败」不可区分 ⇒ watchdog **静默停止监控所有工人**。建议：`warn` 一次（带 file 名），并**保留上一次成功的表**（若内存里有）。 |
| **B-3** | `blackpig-watchdog.mjs:1330-1332` | `} catch { /* 单条事件形状不对只跳过它。 */ }`（`harvest()` 内） | 单条跳过是对的；但**若整份日志都形状不对**（例如宿主换事件 schema），会得到「0 条 receipt」而毫无提示。建议：统计 `malformed` 数，超过阈值（如 > 事件总数 10%）`warn` 一次。 |
| **B-4** | `blackpig-watchdog.mjs:1984` | `} catch { continue }`（`contextUsageOf` 抛错） | **已在改动 19 处理**（加 warn）。此处只登记为「B 级第 4 处」，**改法见 ④ 改动 19.3**。 |

### 5.3 C 级：**158 处不动**（明确写死）

扫出的其余 **158 处** `catch` 分两类，**都不改**：
1. **单条数据形状校验失败**（「这条记录不是我要的形状就跳过」）—— 跳过与不跳过**结果一样**（反正也用不了它），加日志只会把日志刷满；
2. **可选的诊断/降级路径**（例如「拿不到 label 就留空」）—— 缺省值就是正确行为，报错反而让正常路径变吵。

**判定纪律**：若有人将来想动其中某一处，**必须先证明它属于 A 级或 B 级**（即：会伪造状态 / 会把故障固化 / 会让整轮逻辑静默不跑 / 会让「读失败」与「真的没有」不可区分）。**证明不了就不动。**

---

## ⑥ 验证方法（临时 HOME → 离线 HOME 端到端）

**原则**：先在**临时 HOME** 跑，再在**离线 HOME** 端到端；任何一项未跑通就不得把对应的「未验证」改写为「已验证」。每条都必须带 `path:line` 或字节数证据，回执与日志落盘。

### A. 临时 HOME（隔离，不污染真实配置）

1. 设 `HOME` / `USERPROFILE` 指向空临时目录，复制一份 profile 骨架，**只**放入改动后的 `dsh-blackpig-mode`。
2. **静态检查**：`node --check` 逐个改过的 `.mjs`；`cordis.patch.yml` 用 YAML 解析器试解析（含 `!!js` 自定义标签，需相应 loader）。
3. **单点断言（不启动宿主）**：
   - `A-1a` **`briefGaps('OUT: whatever you feel like')` 应返回 `[]`**（证明改动 6 的必要性 —— 代码判不了「齐」）。
   - `A-1b` **改名自检**：`assert(新名 ∈ DEFAULT_KEEP)` 四个都查 + `assert('blackpig_query' ∈ DEFAULT_KEEP)` + `assert(旧名 ∉ DEFAULT_KEEP)` 四个都查；**并且** `assert(新名 ∈ DELEGATION_TOOLS)`（派活两个）、`assert(新名 ∉ FAILED_STEPS_EXEMPT)` 反向断言 —— **`FAILED_STEPS_EXEMPT` 要断言「四个新派活/控制工具都在里面」**（`blackpig_subagent_preset` / `blackpig_send_to_subagent` 必须在，`blackpig_query` **不在**）。
   - `A-1c` **`isCoordinatorTool` 三态**：`teamOn` 未设 / 设 true / 设 false 三种输入各跑一次，断言**五个调用点**结果同源一致（改动 1）。
   - `A-1d` **`mtimeOfVersion` 单测**（改动 22）：`'1:2:3:1700000000000000000:…'` 合法 5 段 ⇒ 返回 ISO + `mtimeMs` 且 `Date.parse(mtime) === mtimeMs`；`'missing:abc'` / 4 段 / 非数字 ⇒ **返回 `undefined`**（不抛）。
   - `A-1e` **S1-19 三态**（改动 18）：对 `contextOccupancyOf`（`blackpig-roster.mjs:1503-1508`）构造 `{skip:true}` / `{skip:false,percent:undefined}` / `{skip:false,percent:70}` / `{skip:false,percent:30}` 四种，断言 `describeCtx`（`:1650-1654`）分别输出 `unknown` / `unknown` / `70%` / `30%`；并断言 `queryWorkerList` 的过滤（`:1756`）只排除 `typeof percent === 'number' && percent >= 65`，所以前两种都必须保留并显示 `ctx=unknown` —— **`undefined` 绝不能落成 `0%` 或合格**。`reuseCandidateDiagnose()` 已于 2026-11-30 批次 9 删除，不能再作为断言入口。 〔2026-12-01 改·事实〕
   - `A-1f` **`near` 拒错单测**（改动 11）：`blackpig_query({})` 之外，`{detail}` / `{search}` 之外的调用若 `near` 缺失或非绝对路径，**返回的 `reason` 必须逐字等于**那句 `near is required: …`（见 ④ 改动 11.3）。**这条是断言「报错原文没被改写」的唯一手段。**
   - `A-1g` **`near` 匹配语义单测**（改动 11）：`near = <文件>` 只命中该文件；`near = <目录>` 命中「目录内 + 目录下」；`near = "*"` 的返回里**不出现任何 `path` 字段**（用 `grep` 断言）。

### B. 离线 HOME 端到端（不连外网、不花钱）

| # | 断言 | 预期 |
|---|---|---|
| **B-1** | **团队关** | `send_message` / `list_agents` / `interrupt_agent` **不出现**在下发工具面里（读 `header.tools`，读法 `blackpig-roster.mjs:245-260`；其中 `interrupt_agent` 本部署本就不注册），且 `team_task_*` 也不在 |
| **B-2** | **切团队开 → 不调工具 → 再读工具面** | 实际注册的两个控制工具（`send_message` / `list_agents`）与四个 `team_task_*` **已出现**（团队开共 +6、工具面 18；`interrupt_agent` 不注册）、`deny` 已重装、`teamOn` 与工具面**一致**（改动 1 的合并验收，同时证明「不依赖 `tools/change`」）。再切回关，重复 |
| **B-3** | **人格** | 抓一次实际 system prompt：`:88` 是新版（**无** `interrupt_agent` / `send_message` 字样，有 `blackpig_stop_subagent`）；`:82` 段末有 `check the report against its brief` 与 `five bounces`；**段数仍是 10**（`verify.ps1:749`） |
| **B-4** | **`blackpig_query({})` 名册** | 每条模式行形如 `- mode-<8位十六进制>: [003] …`；**全文 grep 不到** `standard` / `web-agent` / `blackpig-worker`；**编号区间与改前逐字节一致**（`[113-138]` 仍是 `[113-138]`） |
| **B-5** | **`blackpig_query({near:"*"})`** | 返回全量名单；**回执里 0 个 `path` 字段**；字段恰为 `name / id8 / label / status / ctx` |
| **B-6** | **`blackpig_query({near:"<绝对路径>"})`** | 只列路径有交集的 worker；**无 `near` 的调用回那句报错原文**（逐字比对 ④ 改动 11.3）；过期记录行带 `(path history expired)` |
| **B-7** | **`blackpig_query({detail:"<id>"})`** | 返回**最后一个** `assistant/message` 的 `text` 块（与 `readSession()` 原文逐字比对），**不是**整段会话；构造一条 > 64 KB 的回复，断言回执含 `truncated: kept first 32768 B and last 4096 B of <full> B`；`ctx` 走三级读法，**拿不到时是 `ctx: unknown`，绝不显示 0%** |
| **B-8** | **`blackpig_query({search:"<q>"})`** | 不命中**自己这次调用**的 `tool/call`（`selfSeq` 上界生效）；结果按 `seq` 升序；大会话不 OOM |
| **B-9** | **改名（改动 4）** | **9a 旧名 0 命中**：全包 grep `subagent_preset` / `send_to_subagent` / `stop_subagent` / `file_info`（`.mjs` + `cordis.patch.yml` + `check.ps1` / `verify.ps1`），命中 **0**（白名单：只允许出现在「历史说明」块，逐条人工确认）。**9b 5 个新名齐全**且**都能真正执行一次**（不是「看得见」而已）。**9c 团队开/关各跑一遍 9a+9b**，两状态下都不许出现 `is not on the coordinator's tool surface` |
| **B-10** | **`file_info` 的 mtime（改动 22）** | 把临时文件的 `LastWriteTimeUtc` 设为确定值（如 `2026-01-02T03:04:05Z`），断言回执 `mtime` 与 `(Get-Item $p).LastWriteTimeUtc.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")` **逐字相符**，且 `mtimeMs === Date.parse(mtime)`；**只改时间戳不改内容**，`mtime` 也要跟着变（证明读的是 mtime 不是 ctime）；`listing` 模式 `file` 行有、`dir` 行没有；`missing` 路径两键**整个缺席**；**全部调用不抛 `ToolOutputError`**；**并记录 `listing` 在加字段前后各返回多少条**（22.5 的行为变化必须量化） |
| **B-11** | **预设短码（改动 9 / 10）** | **11a** 见 B-4；**11b** 抄一个短码派最小任务 ⇒ `ok:true` + `childSessionId`，子会话内部 `agentPreset` = 短码反查出的真实 id；**11c** 旧名（`web-agent`）与空 `preset` **各调一次** ⇒ `unknown-preset` / `preset-required`，两次回执全文（含 `next:` 行）**grep 不到任何真实 id、也 grep 不到任何 `mode-` 短码**；**11d** 重启后短码**逐字不变**，装一个新预设后**旧短码一个都没变**；**11e（统计对照）** 抽样 ≥20 次「需要联网」的派活，看是否更常落到带 `[113-138]` 的那个短码（现状 3.0%） |
| **B-12** | **`interrupt` 默认（改动 21）** | 不传 `interrupt` 调一次 `blackpig_send_to_subagent` ⇒ 回执里 `interruptRequested` **为 false**；传 `interrupt:true` ⇒ 为 true。**并在真机上确认 YAML 的 `interruptBeforeSend` 生效值是 `false`**（这是 D5 的活证据） |
| **B-13** | **`list: true` 不再被阻断（改动 20）** | 制造一次派活失败让账本有记录 ⇒ 立刻调 `blackpig_subagent_preset({list:true})` ⇒ **必须成功返回名册**（改前会被「上一步失败」拦下）；同时调一次真派活 ⇒ **仍应被拦**（证明放行只对只读） |
| **B-14** | **watchdog 冷读（改动 17）** | 构造「父会话活对象读不到」场景 ⇒ `source === 'cold'` **能**出现（修前永远 `'none'`）；`watchdogTick()` 是 `Promise`，`await` 后返回 `boolean` |
| **B-15** | **`[CTX-HIGH]` 可观测性（改动 19）** | 某工人读不到 ⇒ `ctxUnread` 有记录、**恰好一条**收敛 warn、**没有**伪造的 `[CTX-HIGH]`；一个 `pct:80` 的工人**仍然**正常告警 |
| **B-16** | **复用拦截（改动 12 / 13）** | 让 `reusable-worker-exists` 触发一次 ⇒ 回执形如 `<N> reusable worker(s) exist. …`，**不含任何 id / name / mode**；回执里**不出现** `Overlap:` 与 `Reuse candidate:`；`verify.ps1` 全绿（`:878-879` 断言已删） |
| **B-17** | **worklog `ctxPct`（改动 14）** | 让一个 worker 自然结束 ⇒ worklog record 里有 `ctxPct` / `ctxPctWindow` / `ctxPctAt`；**再 `blackpig_query({detail})` 看它的 `ctx` 走的是 ①（worklog 快照）而不是 unknown** |
| **B-18** | **台账文案（改动 15）** | 留一条 `UNCLOSED`，断言状态短语是 `reported N ago (completed, X KB), unconfirmed` 或 `no report`，**不再是** `worker still running` |
| **B-19** | **`message.description`（改动 16）** | 抓一次 `blackpig_send_to_subagent` 的 schema ⇒ `message.description` **不含** `Absolute paths, one per line`，**含** `This field is not a path list`；`blackpig_subagent_preset.prompt` 里 `Absolute paths, one per line` **只出现一次**（改动前是两次）；`verify.ps1` 全绿 |
| **B-20** | **工具面缓存（改动 23，不改）** | 装一个新插件 → **不重启** → 连续两次 `blackpig_query({})`，记录「第一次是否已反映」—— 这是**记录代价**，不是验收项 |

### C. 判定纪律

- **B-2 / B-7 / B-9 / B-10 / B-11 / B-12 / B-13 / B-16** 是「改动后效果」的**核心**：任一项未过，对应改动只能标 **未验证**。
- **B-9 的 9a 是唯一判定「改名有没有漏」的地方** —— 断言必须是**旧名 0 命中**，任何 1 处命中即判未完成。
- **B-4 的编号区间逐字节比对**是唯一判定「短码没有打乱编号」的地方。
- 改前/改后各跑一遍并留 `path:line` 或字节数证据。

---

## ⑦ 已知限制

1. **改动 1 的新判据整体未验证**：`isEnabled()` 与 `teamAvailable()` 在切开关的时序窗口内可能不一致（本版以 `isEnabled()` 为准、`teamAvailable()` 仅兜底，属设计取舍）。`UNAUTHORIZED` 分支在本文件内**不可达**（`sync()` `:2304` 已早退），try/catch 只是防御。
2. **「到底几个」这条口径靠注释维系**：改动 2 的结论是「7 个名字 = 4 个任务板 + 3 个控制工具名；本部署 `interrupt_agent` 不注册，实际可见增量 6」，历史「9 / 6 / 7」三个数字都来自不同时期的快照，其中今天的 6 是 2026-12-01 真实启动实测（12 → 18）。**没有代码断言在守这个数字** —— 下次改保留集时，注释会再漂一次。 〔2026-12-01 改·事实〕
3. **改动 3 的两个数字必须实测填回**：本文件不编数字；实施时按 ④ 改动 3.2 的两步取数。
4. **改动 4 的最大风险是「工具在、一调就死」**：`restrict` / `deny` 计算用的是同一批字符串，任何一处漏改都**不会有安装期报错**。
5. **改动 6 的「5 次 / 连续 2 次」是机制推理**，无实测依据；人格文本的效果只能靠统计观察。**段数=10 是硬约束**，任何新起段都会让 `verify.ps1` 变红。
6. **改动 7 的落点仍未最终确定**（推荐写进 `renderNumberedTable` 的索引，但会让名册变长；备选是人格一句）。三个工具**根本不在黑猪工具面上**，所以「工具名旁的描述」这条路**不成立**。
7. **改动 9 的短码有 1/2³² 的碰撞概率**，必须在建表时就地防住（冲突则确定性加位 + `warn`），**不得静默合并**；且**不接受旧名别名**（否则门槛立刻失效）。
8. **改动 10 只堵了「填错」，没堵「不填」之外的第三条路** —— 若模型学会「先随便填一个短码再读报错」，报错里必须**什么名字都不给**（含短码）才能挡住；这依赖 10.3 的纪律被真的执行。
9. **改动 11 是本次最大的新增面**（250–400 行）：`near` 的匹配语义（文件精确 / 目录前后缀）是**新定义**，没有历史实现可参照；`search` 的 `selfSeq` 是唯一必须自己处理的坑；`ctx` 的三级读法里**①（worklog 快照）依赖改动 14、③（日志现算）依赖宿主日志里同时有 `assistant/message.data.usage` 与 `request/context.data.contextWindow`** —— 后者**未实测**。
10. **改动 12 / 13 删掉候选与两行提示后，模型失去「复制 id」的捷径**：它必须自己调 `blackpig_query({near})`。若模型不调，就会一律 `fresh`（白丢上下文）。这是**有意的取舍**，但需要 B-16 之外再做一次「`fresh` 使用率」的统计对照。
11. **改动 13 的连带删除（`dispatchPathsState()` / `releaseDispatchPathsOf()` 等）必须先 grep 再删**：漏删会留死符号，多删会在 `agent/disposed` 里抛 `ReferenceError`。
12. **改动 14 的前提是「`agent/disposed` 的载荷里 `agent.session` 的投影还读得到」** —— 宿主的注释写着 `before session detachment`（`runtime-types.ts:292-300`），但**投影服务在那一刻是否仍返回 `contextPressure` 必须实测**。读不到时三键缺席（**不写 0**）。
13. **改动 17 是修既有 BUG，会让冷读「第一次真正生效」**：行为面变大，可能暴露此前被掩盖的问题（大日志性能、replay 校验抛错）。`watchdogTick` 由同步变异步是**破坏性变更**，必须给迁移说明。
14. **改动 18 在改动 13 + 批次 9 之后已从「阻断项」降级为「契约 + 名单过滤/展示断言」**：S1-19 的原始风险（读不到 ⇒ 默认低于门槛 ⇒ 错误复用）随 `reuseCandidateFor` 一起消失，诊断函数 `reuseCandidateDiagnose` 也已于 2026-11-30 批次 9 删除。现行三态落点为 `contextOccupancyOf` + `queryWorkerList`（`blackpig-roster.mjs:1503-1508` / `:1722-1789`）。**若将来恢复推荐路径，S1-19 立刻复活**，必须把 18.3(b) 的穷尽式判定一起恢复。 〔2026-12-01 改·事实〕
15. **改动 22 不是「纯粹加字段」**：`MAX_BYTES = 8192` 的预算会**减少 `listing` 可返回的条目数**（估算 A≈80 B 时约 102 条 → 72 条）。这必须量化并接受。
16. **改动 23 的代价**：装了新插件/新模式后，名册可能要**等到下一次派活**才反映；`blackpig_query({})` 受同一缓存影响。**这是已接受的代价。**
17. **v2 的 `turn-stopping` 清欠账（原改动 9）本版不做**：steer **就是让它再跑一步**（`runtime-types.ts:401-411`），每提醒一次多一次模型调用；本版用改动 15 的文案改写替代。**若将来实测「文案不够」，必须把这条成本论证原样搬进 PR。**
18. **v2 的 `readMissions` 缓存 / TTL（原 T1）本版不做**：`turn-stopping` 不挂了，`readMissions` 只走「派活 / 回执 / `agent/disposed`」三条低频路径，同步 `fs.readFileSync`（`:160`）的成本可接受。
19. **A 级 3 处静默吞错（⑤ 5.1）不在 23 项里**：它们是**独立审查的结论**，必须单独成 PR 或与相应改动合批；**不改也不会让本批的任何一项失效**，但会让「台账被覆盖成空」「缓存被标成新」「整轮巡检不跑」这三类故障继续静默。

---

## ⑧ 待确认项

| # | 待确认 | 现状/建议 | 影响面 |
|---|---|---|---|
| 1 | **改动 7 的落点**：写进 `renderNumberedTable` 索引（推荐）还是人格一句？ | 推荐索引（与工具名挨着，模型读名册时必然看到）；代价是名册涨约 300 B | 改动 7、名册字节 |
| 2 | **改动 11 的 `near` 匹配**：「目录前后缀包含」的精确规则？ | 建议：`near` 是目录 D ⇒ 命中 `p` 当 `p === D` 或 `p` 以 `D + sep` 开头，**或** `p` 里包含 `D`（作为一段完整路径前缀）；**大小写与分隔符按平台归一化后比较** | 改动 11、改动 12 的指路是否准 |
| 3 | **改动 11 的名单层是否显示 `ctx`** | 本版**允许显示**（与 v2 的 C-1「名单层 0 处 ctx」不同），因为改动 14 的 worklog 快照补上了「已结束 worker 的 ctx」。**这是与 v2 的显式分歧，请确认** | 改动 11 / 14 |
| 4 | **改动 11 的 `search` 结果上限** | 建议与 64 KB 同口径 + 前 20 条 | 改动 11 |
| 5 | **改动 13 删 `rememberDispatchPaths` 之后，`extractPathPrefixes` 是否与 `extractBriefPaths` 共用** | 实施前先 grep；共用则保留，不共用则删 | 改动 13 |
| 6 | **改动 15 的「worker 已不在 + settled 命中」**：保留 `worker died` 还是改成 `finished N ago, unconfirmed`？ | 建议统一成后者（与新口径一致） | 改动 15 |
| 7 | **改动 18 的三态是否要「恢复推荐路径」** | 本版建议**不恢复**（`blackpig_query` 已承担「找出可复用 worker」的职责）；若要恢复，必须同时恢复 18.3(b) 的穷尽式判定并重跑 S1-19 | 改动 13 / 18 |
| 8 | **改动 20 是否也放行 `{list: true}` 以外的只读形态** | 建议**只放 `list === true`**（唯一确定纯只读的形态） | 改动 20 |
| 9 | **改动 21 的默认值是否还要保留一个「显式纠错」的强提示** | 建议在 `interrupt` 参数描述里给一句「a correction stuck behind a long tool call ⇒ pass true」 | 改动 21 |
| 10 | **⑤ 的 A 级 3 处是否本批一起修** | 建议**同批**（它们与改动 14/15 都在台账/缓存层，分开改会反复动同一批文件） | ⑤ 5.1 |
| 11 | **改动 22 的渲染策略**：只渲染 `mtime`（+33 B）还是两个都渲染（+53 B）？ | 建议**只渲染 `mtime`**，`mtimeMs` 只进 JSON | 改动 22、`listing` 条数 |
| 12 | **交付节奏**：批次 A（`{1,3,5,11}`）与批次 C（`{9,10,11,12,13}`）是否需要同一次发？ | 建议**同一次**（`blackpig_query` 是两者的共同依赖，D1 + D3） | 发版 |

---

## ⑨ 附：本次读过的文件与证据

### 9.1 文件清单（全部只读）

**黑猪包（`<pkg>` = `C:\Users\Administrator\.dsh\profiles\desktop\node_modules\dsh-blackpig-mode`）**

| 文件 | 行数 | 读过的区段 |
|---|---|---|
| `guard-v10.mjs` | 3,823 | `:37-46`、`:220-290`（`DEFAULT_KEEP` 全文）、`:1578-1600`（`DELEGATION_TOOLS` / `FAILED_STEPS_EXEMPT`）、`:1725-1740`、`:1770-1840`（`inspect()`）、`:1995-2010`（`:2000` 判据）、`:2300-2310`、`:2390-2410`、`:2425-2470`、`:2605-2625`、`:2780-2790`、`:2800-2812`、`:2960-2975`、`:3605-3618`；全文件 grep `isCoordinatorTool` |
| `cordis.patch.yml` | 500 | `:60-95`、`:215-245`、`:255-300`、`:360-372`、`:395-412`；全文件 grep 六个工具名 |
| `blackpig-roster.mjs` | 2,952 | `:250-268`、`:725-795`、`:890-905`、`:918-950`、`:1400-1480`、`:1525-1532`、`:1600-1672`、`:1820-1900`、`:1930-1990`、`:2150-2175`、`:2265-2285`、`:2330-2345`、`:2462-2480`、`:2555-2570`、`:2660-2680`、`:2793-2806`、`:2838-2900`、`:2905-2952` |
| `subtalk.mjs` | 1,134 | `:462-472`、`:596-609`、`:610-640`、`:712-722`、`:878-890` |
| `blackpig-missions.mjs` | 480 | `:140-176`、`:255-300`、`:415-442`、`:440-480` |
| `blackpig-watchdog.mjs` | 2,578 | `:590-600`、`:1035-1045`、`:1325-1360`、`:2450-2465`、`:2512-2525`、`:1978-2005`、`:2080-2095` |
| `blackpig-worklog.mjs` | 635 | `:1-40`（口径与上限） |
| `file-info.mjs` | 859 | `:120-130`、`:190-250`、`:475-492`、`:500-570`、`:610-624`、`:670-690`、`:730-745` |
| `check.ps1` | 461 | `:388-414` |
| `verify.ps1` | 1,040 | `:700-712`、`:744-754`、`:872-895` |
| `README.md` | 838 | `:668-678`；`:39` |

**宿主源码（只读，`asar:/dsh/node_modules/@deepseek-ai/...`）**

| 文件 | 读过的区段 / 结论 |
|---|---|
| `dsh-session-query/src/index.ts` | `:186-215`（`readSession`：`async`、`@throws` `:194`、抛点 `:198`）、`:286-298`（`filterEvents`）、`:307-314`（`_filterEvents` 整份 load） |
| `dsh-session-query/src/types.ts` | `:190-196`（`SessionResultRange`：`from`/`to` 均含）、`:205-230`（`SessionEventResultFilter`：`seq` / `time` / `type` / `surface` / `text`）、`:226-230`（`SessionEventSearchDocument`） |
| `dsh-session-query/src/filters.ts` | `:140-162`（`eventPredicate`，含 `text` 走 `compileSessionTextFilter`） |
| `dsh-agent/src/runtime-types.ts` | `:291-310`（`agent/created` / **`agent/disposed`（`@mode emit`，注释 `before session detachment`）** / `agent/status`）、`:418`（`agent/turn-stopping`） |
| `dsh-subagent/src/manager.ts` | `:165-187`（`agent/disposed` 监听，载荷 `{ agent }`）、`:1085-1116`（`:1102 resident.delete` → `:1105 notifySettlement` → `:1108 subagent/end`）、`:1119-1135`（`notifySettlement`） |
| `dsh-subagent/src/lifecycle.ts` | `:25-63`（`emitLifecycle`：**逐 listener try/catch**）、`:109-117`（`renderThrown`） |
| `dsh-subagent/src/types.ts` | `:95-109`（`SubagentRunInfo`：`id` / `parentSessionId` / `provider` / `local`，**无 `agent`**）、`:111-124`（`SubagentRunEndInfo`） |
| `dsh-subagent/src/index.ts` | `:149-166`（`subagent/start` / `subagent/end` 声明） |
| `dsh-agent-team/src/index.ts` | `:94-97`（`isEnabled(caller)`） |
| `dsh-tools/src/events.ts` | `:50-56`（`tools/change` 不含谓词变化） |
| `dsh-agent/src/agent.ts` | `:426-433`（`turn/end` 的 `finally` 无条件写） |
| `dsh-token-meter/src/usage-projection.ts` | `:78-83`（`pressureTokens` 公式 / `usageOf`）、`:175-176`（`request/context.data.contextWindow`） |
| `dsh-fs-local/src/index.js` | `:145-148`（`versionOf`：`dev:ino:size:mtimeNs:ctimeNs`）、`:249-258`（`probe()`）、`:311-322`（`listDirectory`）、`:1028-1031`（`missing:<key>`） |
| `dsh-tools/src/index.js` | `:433-445`（`register()`：只拒 `run_code` 与重名） |

### 9.2 本次核对**发现并纠正**的旧文档事实（写出来，供下一版对照）

| # | 旧文档写的是 | 本次实测 | 落点 |
|---|---|---|---|
| 1 | `guard-v10.mjs` 共 3,822 行 | **3,823 行**（按 `\n` 切分） | 使用须知第 5 条 |
| 2 | `file-info.mjs` 共 858 行 | **859 行** | 同上 |
| 3 | 名单层「完全不显示 ctx」（v2 的 C-1） | **v3 改为允许显示** —— 因为改动 14 的 worklog 快照补上了已结束 worker 的 ctx | ④ 改动 11.4 / ⑧ 第 3 项 |
| 4 | 「改动 9 = `turn-stopping` 清欠账」 | **v3 不做**（steer = 多跑一步，成本写在 ④ 改动 15.3） | ① 1.2 / ④ 改动 15 |
| 5 | 「改动 8 = `inspect` 必须前置返回」 | **v3 整项作废**（`inspect` 删除，只读路径搬到 `blackpig_query`） | ① 1.2 / ④ 改动 11.8 |
| 6 | 同步面清单里没有 `DELEGATION_TOOLS` / `FAILED_STEPS_EXEMPT` / `check.ps1` / `verify.ps1` 的行号 | **本次补全**（`:1583` / `:1586` / `check.ps1:391-411` / `verify.ps1:706/:886/:890`） | ④ 改动 4.2 |
| 7 | `cordis.patch.yml:262-263` 的 1,702 B 与 `:265-266` 的 514 B 两个数字并存 | **两句互斥，必须重算** | ④ 改动 3.2 |

---
