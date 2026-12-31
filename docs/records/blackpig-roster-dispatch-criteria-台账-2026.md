关键词：blackpig-worker 名册, blackpig_start_task reuseId, 227 个工人样本, 现行复用硬判据, INPUT 路径相关性复用闸, input-paths-unparseable, reuse-path-unrelated, reuse-provider-unavailable, reuse-turn-failed, 方向敏感前缀匹配, recordHitsInput, looksLikeFilePath, queryDirSearchHits, normalizeQueryPath, REUSE-MISSED, fresh-needs-reason, freshReason, isSeeded, question-required, 待齐 worker 状态机, 跨供应商子代理模型覆盖, 全局模型池, model_index, model-index-invalid, opaque provider model, reasoningEffort, modelDirectories, 全局模型池, token_limit, deadlineMs, 无 report_mode, 无可见 close 〔2026-12-26 改·事实〕
场景：改黑猪名册 / 派活回执 / 复用判据，判断某个「靠模型自己记得查」的软手段能不能落地，或查已否决方案与通用化硬约束、复用为什么会被拦、某个 worker 为什么算「碰过 / 没碰过」某条 INPUT 路径时读本篇。 〔2026-12-06 改·文字〕
结论：名册的几类系统性软手段（靠补描述让大脑去查、读前端包硬抄说明、锚点注入层、名册显示策略）都**已否决**在本篇「名册问题：被否决的方案」节；现行可用的是**工具侧客观硬判据**——**INPUT 路径相关性复用闸（2026-12-06，一闸两分支，已随 `v1.1.0` 发版落地生产）**：brief 有可解析 INPUT 绝对路径时按路径相关性判（相关 worker 才逼 `reuseId` / `fresh` 二选一并回 id8 + 命中路径 + kind；无相关直接新建放行；`reuseId` 指向不相关 worker 只软提示 `reuse-path-unrelated`），brief 无 INPUT 路径时退回旧的「有可续 worker 就二选一」兜底；**「相关」用方向敏感判据**——记录路径必须是 INPUT 本身或其子路径才算，**祖先目录不算**（`search` 还额外要求记录形似具体文件），只搜过上级目录的 worker 单列成弱信号、只提示不拦；外加**2026-12-05 的两道复用闸**（闸一发送前查冻结 provider 还在不在 → `reuse-provider-unavailable`；闸二投递后回读本轮结局 → `reuse-turn-failed`），见本篇「现行硬判据」。INPUT 段有内容却解析不到绝对路径 → `input-paths-unparseable`（空段 / `none` 放行）。`Overlap:` / `Reuse candidate:` 两条派发路径重叠提醒已于 2026-11-30 删除。装包 / 发版现查《黑猪模式插件安装与发布纪律》；工具面、`installed` 只认 `dependencies` 现查《黑猪协调者工具面与判据》；验证环境现查《黑猪终端验证环境 bp-vhome》。 〔2026-12-06 改·事实〕

> 〔2026-12-26 局部复核（黑猪 1.2.7）：本卡的名册复用 / 派活硬判据不变；`blackpig_query` 空 match 回退与 `no-tool-or-skill-selected` nextAction 属工具优先匹配口径，权威全文见《preset 运行时名册与 live 判据》§十三。〕

> 〔2026-12-27 局部复核（黑猪 1.2.10 预算口径）：仅更新「软预算参数」段的 80% 协调者唤醒、>100% 仅快照、先向 worker 询问再自行决定及展示字段收紧；其余段落未重新核实。〕

# 黑猪名册与派活硬判据（dsh-blackpig-mode）

本卡最近全文复核：2026-12-26（通读全卡并按现行工作区源码同步：派活入口 `blackpig_start_task`、显式 `budget:{token_limit}`、`deadlineMs` 与 `model_index`、全局模型池 / 每模型推理上限、无 `report_mode` / `basis` / `reason` / 可见 `close`；复用筛选条件保留。早前按日期标注的历史段保留，只作历史证据，不作为现行操作） 〔2026-12-26 改·事实〕

本卡 2026-12-26 局部复核（现行口径）：派活入口为 `blackpig_start_task`（`blackpig_subagent_preset` 删除、`blackpig_new_task_list` 改名，一次只派一个 worker）；复用筛选保留（INPUT 路径相关性闸、方向敏感、`search` 要具体文件、无 INPUT 路径兜底均不变）；不传 `report_mode`、无 `basis` / `reason`、无可见 `close`，结项由 `blackpig_progress_update`；预算为显式 `budget:{token_limit}`（无默认、四类 token 分计、缓存 token 计入、80% 双端提醒、只提醒不自动停止）；`deadlineMs` 显式无默认；全局模型池可多选，每次派活必须用 `model_index` 从池中选一个模型（缺失或越界拒不合法索引、零副作用），每模型推理上限、全局备注仅给大脑参考。 〔2026-12-26 改·事实〕

本卡 2026-12-20 局部复核（1.2.1 调度升级的模型 / 档位口径；**1.2.1 已发布 v1.2.1、装入 desktop profile 并 19:50 重启**）：在「跨供应商子代理模型覆盖」节补「每次派活的 `reasoning_effort`」一段（新派经 start `agentOptions`、复用 / 续派经宿主 `selectModel`、根下拉覆盖仍有效但盖不掉本次派活档位、未知状态 fail-closed、多档真实派活必选真实 id、用户模型路由保留）；其余段落未重新核实。 〔2026-12-20 改·事实〕

> 本卡只讲名册与派活判据；已否决方案保留原话与裁决日期，防止换个说法复活。
> 一句话判据：**能做成工具侧可检查的硬判据，就别做成名册里的一句建议**——自证式判据（「模型自己判断要不要查」）在长会话里必然被静默跳过。

## brief 模板 〔2026-12-01 改·并卡〕

> 三段硬校验的机制判据（为什么必须三段、拒码 `brief-not-structured`）现查《黑猪六条派活硬闸》的「③ brief 三段校验 → brief-not-structured」节；这里只留可复制模板与派活顺序。 〔2026-12-01 改·并卡〕
> `blackpig_start_task` / `blackpig_send_to_subagent` 的 `INPUT` 是否落在同一区域，用 `blackpig_query({near})` 现查；优先复用已有盘点笔记或改传盘点笔记。 〔2026-12-01 改·去重〕〔2026-12-26 改·事实〕

### 一、盘点 brief（先派它，产物是笔记文件）

适用：同一片代码要派 2 个以上 worker，或后续会多次读同一批文件。
要点：**只读、不改源码**，唯一产物是一份笔记文件（路径 + 行号区间 + 一句话）。

```
TASK: 盘点 <模块名> 的实现位置与证据，只读，不修改任何源码；产物是一份笔记文件。
INPUT:
- <绝对目录或文件 1，例如 C:\Users\Administrator\Documents\proj\src\parser>
- <绝对目录或文件 2>
OUT:
- 把结果写入笔记文件 <绝对路径>\inventory-<模块名>.md，每条一行：相对/绝对路径 + 行号区间 + 一句话说明
- 回执给 RESULT / EVIDENCE / FILES；EVIDENCE 至少 3 条 path:line，FILES 给笔记文件的绝对路径与字节数
```

### 二、实施 brief（把盘点笔记写进 INPUT）

适用：盘点已完成，一个或多个 worker 按同一份笔记动手。
要点：`INPUT` 第一行就是**盘点笔记文件**，并明说「先读它，不要重新扫源码目录」。

```
TASK: 按笔记文件修改 <模块名>，只改 <范围>，不改范围外文件。
INPUT:
- <盘点笔记的绝对路径>（上一个盘点 worker 的产物：先读它，不要重新扫描源码目录）
- <需要改的文件 1>（只读确认现状）
OUT:
- 改动文件清单 + 每个文件的关键行号 + 跑过的校验命令与结果
- 回执给 RESULT / EVIDENCE / FILES；EVIDENCE 给 path:line 或字节数，不许只写「已完成」
```

### 三、使用顺序

1. 先派**一个**盘点 worker，等它交出笔记文件（回执里有 `FILES`）。
2. 再派实施 worker（1 个或多个），`INPUT` 里写笔记文件路径，不重列源码目录。
3. 第二个实施 worker 的 `INPUT` 与第一个重叠时，用 `blackpig_query({near})` 现查覆盖范围；
   优先 `blackpig_send_to_subagent` 复用已有 worker，或把盘点笔记作为 `INPUT` 传给它。〔2026-12-01 改·事实〕

## 名册问题：被否决的方案（不得执行）

### 决策背景（2026-11-14）

黑猪名册问题 · 软手段否决与硬判据决策

### 根因
**根因不是信息不全，是「该查没查」。**

审计会话 `session-c3472f9e-50f6-41a6-929b-a1332f45c6e3`：44 次真实派发 = standard×35 / minimal×9 / ptc×0，`ask:true` 与 `detail:true` **一次都没用**，全部直接 delegate；第 2、3 次派 `minimal` 去改 `.py` 代码 → 两次 HARD-FAIL。信息其实能拿到（宿主 `compositionInventory()` 的 preset 级对象本来就带 `name`/`description`，`detail:true` 返回 preset 的 plugins YAML 原文），缺的是外部力量逼它去拿。
> ⚠️ **2026-11-14 已推翻（部分）**：上句对**自定义 preset** 成立（blackpigmodel / blender-worker / video-reviewer / davinci-editor / web-agent 的声明里确实写了 `config.description`），对**内置 4 个（standard / ptc / minimal / cordis）不成立**。实测 `dsh-web-app/presets/{standard,ptc,minimal,cordis}.patch.yml` 的 `config:` 只有 `id` / `order` / `plugins`，**没有 `description` 字段**；宿主 `registry/src/index.ts:199,244,408` 都是「`description === undefined` 就省略」，故 `list()` / `readDocument()` / `compositionInventory()` 对这 4 个返回 `undefined`。宿主 RPC schema（`lib/typert.host.js:12,23`）里 `description` 的官方注释是 "One sentence on what this preset is for."，字段与契约都在，**缺的是声明里的值**。⇒ 「让 `readPresetDetail` 保留 `document.description` 就能补一句人话」对内置 4 个无效，此路已否。
> 不被推翻的部分：`detail:true` 返回的 **YAML config** 确实含真相（实调 `minimal` 见 `tool-fs` 下 `read:false / readImage:true / write:false / edit:false`），所以①「逼它查一次」比「补一句描述」更根本。

**第一优先级 = 把「遇 `?` 标签 / 描述为空 → `delegate` 之前必须有一次 `detail:true` 或 `ask:true` 的回执」做成工具侧可检查的硬判据，而不是名册里一句建议。**

理由（对应记忆条【禁令失效先查判据】）：现有规则是条件句「To resolve a `?` label, escalate...」，且名册同时写着「Pick the SMALLEST mode that covers the job」；判据是**自证式**的（模型自己判断"我这情况算不算需要解析"），加上省步数纪律、名册只在会话开头出现一次（seq=22，之后 1,136 条记录），静默跳过是必然结果。**补再多描述，只要还是「建议它去查」，长会话里照样会被跳过。**

### 硬约束（用户两条原则）
1. **绝对不改宿主**（不碰 app.asar）
2. **通用性**：新增 agent mode 零改动自动生效，不维护任何按工具名/模式名的映射表

这条硬判据本身满足两条：不改宿主、不维护映射表、任何新 preset 自动触发「先查详情」。

### 现行状态（2026-11-29 起）
**①行为硬判据已落地**：`blackpig_start_task` 的复用闸已升级为 **INPUT 路径相关性一闸两分支**（详见本篇「现行硬判据」的「INPUT 路径相关性复用闸」节）；②③仍维持否决，不得执行。派发路径重叠提醒（`Overlap:` / `Reuse candidate:`）已于 2026-11-30 删除，不再是现行判据。 〔2026-12-06 改·事实〕〔2026-12-26 改·事实〕

### 已否决的方案（不得执行，违反通用性；用户 2026-11-14 裁定）

本包要发布给别人用，任何按 preset id / 模块名写死的做法都不可接受。以下两条**明确否决**，不是「优先级低」，是「不许做」：

#### 否决一：profile 侧 `cordis.patch.yml` 给内置 4 个 preset 补 `description`
- **违规点 1（按 id 写死）**：`preset-standard` / `preset-ptc` / `preset-minimal` / `preset-cordis` 四个具体 id 写死在配置里。别人装黑猪时 DSH 版本不同、内置 preset 集合变了，这四行要么对不上要么漏 —— 正是 2026-11-02 通用化审计注释原文「每加一个新模式就要改黑猪配置 ⇒ 模式不可通用」要消灭的东西。
- **违规点 2（复制宿主声明，更致命）**：`config` 整体替换要求逐字重述整张 `plugins` 表，等于把 0.2.2-rc.2 的内置声明完整复制一份进 profile。宿主一升级改了 plugins，这份就冻结在旧版；别人的环境更是完全不同。**这不是配置，是把半个宿主 fork 了。**

#### 否决二：修 `minimal` 名册里「假 `files` 标签」
- **违规点**：要针对 `tool-fs` 这个具体模块名 / `minimal` 这个具体 id 加特判，等于往 `shortLabel` 里塞项目专用判断 —— 直接违反 `blackpig-roster.mjs` 包内注释「默认映射表**禁止写死任何项目专用模块**」。
- **且治标不治本**：它只修这一个谎言，下一个模块被配成只读时名册照样撒谎。

#### 否决三：读 `@deepseek-ai/dsh-client-ui-agent-preset` 前端包硬抄字典/长文
- 实跑（agent-80）证明半通用：短描述层纯读前端包只能拿 4/9、另 5 条在 profile YAML；长文（「模式说明」）只对内置 4 个存在、自定义/新 preset 一律 `undefined`；文本随构建漂移（用户截图与本机 4 处标点差异）。
- 要拿全得重抄 `presetDisplayText` 的 fallback 逻辑 + 跨版本读 asar 内部包，脆且不可发布。

**唯一保留的是上一节的①行为硬判据**：它不含任何 id、不含任何模块名、不含任何映射表，检查的是「这轮有没有查过详情」这个行为，新 preset 自动触发、零改动、不碰 asar —— 满足「不改宿主 + 通用 + 可发布」。

**并顺带兜住被否决方案想解决的问题**：`minimal` 撒谎时强制 `detail` 会读到 `tool-fs` 的 config；内置 4 个没描述时强制 `ask` 让模式自述能力。不用写死任何一句描述，机制自己补。


## 明确不做（带理由，别省）
- 不给 `DEFAULT_CAPABILITY_HINTS` 加 `'dsh-tool-executor-ptc': 'code-run'` 之类的映射行 —— 每加一个工具/模式就要改一次，违反通用性
- 不读 `@deepseek-ai/dsh-client-ui-agent-preset` 前端包硬抄字典/长文 —— 见上节「否决三」，理由与裁定以「已否决的方案」节为准，不在此重复
- 不改 asar、不追求让大脑拿到工具级 description/参数 schema（那些在插件的 `defineTool` 里，黑猪是调度器不是执行者）
- 不承诺「像设置页一样清楚」—— 目标只是「派活前有一句人话 + 强制查证」


**依据（证据来源）**：会话审计 44 次派发与 HARD-FAIL、`detail:true` 实调、前端 i18n 字典、通用化审计注释出处、人格明文行号，以及否决三的实跑过程，现查《blackpig-roster-decision-evidence-2026-11-14》的「名册问题：证据来源与『否决三』实跑」节；本卡只留判据与否决结论。

> 2026-11-29 补充：派发路径重叠提醒已删除；现行复用判据现为 INPUT 路径相关性一闸两分支（`reuseId` / `fresh` 二选一是其中「有相关 worker」或「无 INPUT 路径兜底」两分支的要求），见本篇「现行硬判据」。 〔2026-12-06 改·事实〕

## 现行硬判据：可续 worker 复用（INPUT 路径相关性闸 + reuseId / fresh） 〔2026-12-06 改·事实〕

> 这条是工具侧硬判据；派发路径重叠提醒（`Overlap:` / `Reuse candidate:`）已于 2026-11-30 删除，不再是现行判据。**运行时现值不在这里**：包是否已落盘、`dependencies` / `bundles` 条数按《插件维护笔记》的「现行基线」节现查，装回与落盘核对现查《黑猪模式插件安装与发布纪律》的「安装、依赖与 pnpm 闸门」节。 〔2026-12-01 改·事实〕

### INPUT 路径相关性复用闸（一闸两分支） 〔2026-12-06 改·事实〕

> 这节是复用闸的**唯一权威全文**：2026-12-06 把旧的「有可续 worker 就一律逼 `reuseId` / `fresh` 二选一」升级为「一闸两分支」，并按用户本次明确要求**推翻 2026-11-30 的「拒活文案不列 id / 不给候选」旧口径**——现在有相关 worker 时拒活文案**主动回 id8 + 命中路径 + kind**。两道旧闸（查 provider / 回读本轮结局，见下节）继续叠加生效，不冲突。

**分支 A：brief 有可解析的 INPUT 绝对路径——按路径相关性判**（判据以 2026-12-06 已发布的「方向敏感版本」为准，见下方「匹配判据」） 〔2026-12-06 改·事实〕
- 只有**碰过 INPUT 路径**的可续 worker 才逼二选一（`reuseId` / `fresh`）；拒活文案实际形如 `5 reusable worker(s) exist, 1 of which touched this brief's INPUT (1 read/searched it, 0 only wrote it).` + `candidates that touched the INPUT path (id8 + hit path + kind):`（含 **id8 + 命中路径 + kind**），不再「不列 id」。 〔2026-12-11 改·事实〕此时 `reuseId` 指向相关 worker 冷恢复、`fresh: true` 新开，两者都不传 → 拒 `reusable-worker-exists`，两者都传 → `reuse-choice-conflict`。
- **没有相关 worker 时直接新建放行**，不被无关的可续 worker 卡住。
- `reuseId` 指向的 worker **没碰过** INPUT 路径 → **不硬拒**，照常冷恢复，只回 `degraded: ['reuse-path-unrelated']` 软提示（文案「这个 worker 的 worklog 未碰过本次 INPUT 路径」）。
- 判相关用 worker 的 **worklog**（`~/.dsh/blackpig-worklog/`，记账员采集的真实工具足迹）；`blackpig_query({near:"<path>"})` 按同一份数据出名单。〔2026-12-06 改·事实〕
- **记账员的子会话判据（2026-12-16）**：`origin === 'subagent'` 或 `delegationDepth > 0` 才算子会话；`isSeeded === true`（且没有前两项）的 fork / 种子根**不算**；只有前两项都不成立时才用非空 `parentSession` 兜底（与 guard / subtalk 的 `isDelegatedChild` 同口径）。 〔2026-12-16 改·事实〕

**匹配判据：方向敏感 + `search` 要具体文件** 〔2026-12-06 改·事实〕
- **方向敏感**：只有 worker 的记录路径是 **INPUT 本身、或落在 INPUT 之内（子路径）** 才算相关；记录路径是 INPUT 的**祖先目录**不算（`blackpig-roster.mjs` 的 `queryPathsRelated()` 只判 `right.startsWith(left + '\\')`，不再反向）；比较前经 `normalizeQueryPath()` 规范化——`/` 与 `\` 等价、去尾部分隔符、大小写不敏感。
- **`search` 额外要求命中对象形似具体文件**（`looksLikeFilePath()`，按路径末段带不带扩展名判）：`grep` 单个文件算碰过；`glob` 一整个目录不算碰过。
- **闸与 `blackpig_query({near})` 共用同一判据**（`recordHitsInput()`），所以两处口径不会互相矛盾。
- **只搜过父目录的弱信号**（`queryDirSearchHits()`）：worker 只 `search` 了 INPUT 文件所在目录、没碰过文件本身时，单列一行提示——回执实际写 `N more reusable worker(s) only saw a parent directory of this INPUT in a directory-level search (e.g. <path>); the file itself does not count. If you suspect it did search it, re-check with blackpig_query({near:"<path>"}).`；**只提示、不拦、不参与强制选择**。 〔2026-12-11 改·事实〕
- 这几个函数名只是定位用的锚点，别当判据：判据永远是上面三条规则。

**分支 B：brief 无 INPUT 路径——维持旧兜底**（作为兜底，不误伤纯描述类 brief）
- 解析不到任何 INPUT 绝对路径（空段 / `none` 占位词）时，退回旧规则：**有可续 worker 就逼 `reuseId` / `fresh` 二选一**，不按路径相关性过滤；文案为不带 id 的通用句（`N reusable worker(s) exist…`）。

**INPUT 路径格式强制**（与两分支并列，先验格式再判闸）
- INPUT 段**有实质内容**但解析不到任何绝对路径 → 拒 **`input-paths-unparseable`**，文案「INPUT 段存在但一条合法绝对路径都解析不到，请把路径一行一个写成绝对路径；worker 看不到本对话。」。
- **空段 / `none` 占位词放行**（走分支 B 兜底，不误伤探索性 / 纯描述类 brief）。路径要求：一行一个、绝对路径。

**问题维度（派活前还要带 `question`）**：root 协调者调 `blackpig_start_task` 必须带 `question`（清单条目 id；缺 `question-required`、不存在 `question-unknown`）；非 root worker 可省略并沿 `parentSessionId` 继承最近的、带 worker 条目的问题。成功回执末尾带 `[PENDING] <id>: N running`。worker 状态机、`answered` 硬闸与待齐提醒的全文现查《黑猪六条派活硬闸》的「三之补：清单进度硬规则与待齐 worker 状态机」节。 〔2026-12-16 改·事实〕〔2026-12-26 改·事实〕

**kind 分层（强 / 弱）**——决定文案怎么写、算不算「读过」
- 强：`read` / `shell-read` / `search` = **读过/找过**。
- 弱：`write` / `shell-write` = **只写过**，文案标「产出过此文件，未必读过原文」（用户拍板保留 write 但降级，怕漏报上一步产物的作者）。
- `blackpig_query({near:"<path>"})` 的输出**按 worker 汇总 kind**，形如 `hits: read×2, write×1`；`shell-write` 归到 `write`。 〔2026-12-06 改·事实〕

**`fresh` 也要说理由 + 漏复用提醒**（2026-12-11，**已同步生产（2026-12-11）**） 〔2026-12-11 改·事实〕
- **漏复用提醒**：`related.length > 0` 且本次传了 `fresh: true` 时，回执末尾追加一行 `[REUSE-MISSED?] <id8> touched this brief's INPUT (<kind> x<n>) - if it is still the same job, prefer reuseId cold-resume; directory-only or parent-dir searches do not count.`。实测原文（F1）：`[REUSE-MISSED?] e2f6faf6 touched this brief's INPUT (read x1) - if it is still the same job, prefer reuseId cold-resume; directory-only or parent-dir searches do not count.`
- **可选参数 `freshReason`**（string）：超过 **40** 字符截断至 40，回执标 `(original N chars, truncated to 40)`（实测 F2b：`(original 50 chars, truncated to 40)`）。`fresh: true` + `related.length > 0` + **没给理由** → **照常派活**，回执带 `degraded: ['fresh-needs-reason']`（是**降级标注**，不是拒绝）；给了 → 回执回显 `freshReason: <原文>`，并以 `note: "freshReason: …"` 写进**现有**派活台账（`blackpig-missions` 的 `recordDispatch`，不新建第二份台账）。
- `related.length === 0` → **不要求理由、不降级**，探索 / 纯咨询不受影响（实测 F3 无 `fresh-needs-reason`，只有既有的目录级弱信号那行）。
- **三条未变**：`reuseId` 分支（含 `degraded:['reuse-path-unrelated']`）、`reuse-choice-conflict`、`reusable-worker-exists` 的判定与文案**一字未改**（回归 F4a / F4b / F5 全过；F5 仍回「共 5 个可续 worker，其中 1 个碰过 INPUT 路径」）。
- **未验证 / 边界**（按未验证对待，别当结论）：`freshReason` 只在「有可续 worker 且 `related > 0`」这一分支内解析；离线宿主读不到子会话目录时**不回显**理由；`related` 依赖 worklog，worker 从未落盘则判不出。

**端到端证据**：离线 HOME `_bp-vhome\evidence\_inputgate-20261206\`，7 项 case A–G + GQ 全过（A 拒 `input-paths-unparseable`；B 无相关新建放行；C/G 拒活列 id8+路径+kind、G 验证弱文案；D/GQ `near` 出 `hits` 汇总；E `reuseId` 指向不相关 worker → `degraded:['reuse-path-unrelated']`；F 无 INPUT 路径退回旧兜底）。**该行为已随 `blackpig-roster.mjs` 194,995 B / `5d3a20c8…`（`v1.1.0` 原地覆盖、版本号仍 1.1.0）发到生产 profile**，其中方向敏感匹配 + `search` 要具体文件这两处收紧另有一次真实派活证据：回执出现「另有 1 个可续 worker 只在目录级 search 里出现过该 INPUT 的上级目录…不算碰过该文件」。 〔2026-12-06 改·事实〕

**软预算参数（2026-12-27 1.2.10 现行）**：`blackpig_start_task` 必填 `budget: { token_limit }`（正整数、无默认；非法拒 **`budget-invalid`**，零副作用）；`blackpig_send_to_subagent` 可选 `budget_add` 追加 `token_limit`（**不清零已用**）。token 按 `input` / `cacheRead` / `cacheWrite` / `output` 四类分别计量，缓存 token 计入；派活 / 续派回执、任务清单、`blackpig_query({detail})` 与面板只展示总量 / 额度、剩余或超出、状态与 usage 缺失标记，不展示四类拆分及 `model_calls` / `tool_calls` / `steps observed` 计数。worker 在 20/40/60/80/100% 各刷新同一快照；协调者 80% 写快照，并在 `idle` 时 `followup` 唤醒一次（每个 worker 生命周期仅一次，`budget_add` 不重置已唤醒标记）；唤醒与快照文案要求协调者先向 worker 询问实情与方向是否需要调整，再自行决定（追加预算或收尾只是结果，无需问用户）；超过 100% 只更新超限快照、不再唤醒。**无自动硬停 / 中断 / 截断**，`deadlineMs` 显式必填无默认、超时只提醒。完整口径现查《黑猪六条派活硬闸》的「2026-12-27 现行口径」节。 〔2026-12-27 改·事实〕

### 复用两道闸：查 provider（闸一）+ 回读本轮结局（闸二） 〔2026-12-05 改·事实〕

**为什么加**：冷恢复由宿主用子会话日志里**冻结的** `subagent/descriptor.agentProvider` 物化（宿主 `dsh-subagent` 的 `restoreTarget()`），所以 provider 从当前宿主消失后（插件升级 / 路由改名 / 凭据删除），**每一次**复用都必死于子会话第一个请求（`NO_ADAPTER`）；而投递本身是成功的（`messageId` 已回、`steer` 已唤醒），工具于是回 `ok:true` —— 看起来像派活了。实测两条样本：`NO_ADAPTER` 在投递后 **42 ms** 结束、`MISSING_CREDENTIAL` **261 ms**。

**闸一（发送前查 provider，`blackpig-roster.mjs` 的 reuse 分支、`callSendMessage` 之前）**
- 读该 worker 的 `subagent/descriptor`（取第一条即权威），拿 `agentProvider` / `agentModel`。
- 查法：`ctx.reflect.get('llm', false).listProviders()` —— **adapter 注册表本身**。不用 `resolveModelInfo()`：它按模型解析，provider 在册而模型不在目录时会抛 `INVALID_MODEL_INFO`，把「模型没上架」误读成「provider 没了」。
- **只有「明确查到该 provider 没 adapter」才拦** → `reuse-provider-unavailable`，**不发送**（worker 不会被白唤醒），回执带冻结的 `provider/model`、当前注册的 provider 列表、以及**改用 `fresh: true`** 的建议。
- **宁放勿拦**（三态）：取不到 descriptor / descriptor 没有 `agentProvider`（老 worker）→ 放行；llm 服务缺失、无 `listProviders`、抛错、返回非数组 → 一律 `unknown` → **放行**。闸自己抛错也只 warn + 放行。

**闸二（投递后短时窗回读，两条发送路径都上）**
- 位置：`blackpig-roster.mjs` 的 reuse 成功分支、`subtalk.mjs` 的 `callSendMessage` 成功分支之后。
- 窗口 **900 ms**、轮询 40 ms；判据是**同一轮内**新出现的 `turn/end`（发送前记基线：最后一条 `turn/end` 与最后一条 `turn/start` 的轮次取大者）。
- 本轮 `kind === 'error'` → 把 `ok` 翻成 `false`，原样带回子会话的错误码与消息（`reuse-turn-failed`，文案含「在 X 毫秒内结束且报错：<code> <message>；建议改用 fresh: true」）。
- **只有 error 才翻**：`completed` / `aborted` 等一律保持 `ok:true`；窗口内没有新的 `turn/end`（还在跑 / 还没起来）→ `ok:true`。窗口是**提前退出**的：一看到本轮 `turn/end`（无论成败）立刻返回，正常路径不被拖满。
- 900 ms 的取值依据：上面两条实测时延（42 ms / 261 ms），取最慢一例的约 3.4 倍余量。

**闸二不改变回执语义**：`subtalk.mjs` 里「`messageId` = host admission only」那段注释逐字保留（已用脚本对改前副本逐字节比对，4/4 命中）；闸二加的是**另一个事实来源**（回读子会话日志看到的本轮结局），不冒充投递证明。

**边界（不许做）**：不改 `steer` 投递语义（`wakeup=true` 是对的）；不因为闸二把「正在跑的慢 worker」判成失败（必须只认同一轮的 `turn/end`）。

## 2026-11-24：可续 worker 复用硬判据 + 锚点注入层下架（推荐1 + 推荐2）

> 用户批准「推荐1 + 推荐2 都做；推荐3 不做；section-mute 升级检测已做不要碰」。版本号**不 bump**（仍 1.0.10）。

### 推荐1（2026-11-24 历史记录，不作为现行操作）：当时派活工具的 reuseId / fresh 二选一硬判据 〔2026-12-26 改·事实〕

- **机制**（`blackpig-roster.mjs`，47,159 B / SHA256 `FC01881083A8…`）：
  - `delegate()` 在活校验之后、新建之前调 `reusableChildrenOf()`（走 `compat.readCallerChildCatalog()`：主路径 `sessionQuery.subagentCatalog` 投影、退路 `subagents.listDescendants()`），只认 `mode === 'continuable'` 的**直接子会话**。名册**不进每轮上下文**，只读这一刻。
  - 存在可续 worker 时强制二选一：`reuseId`（完整 id / 唯一前缀，走 `compat.resolveTargetId()` 解析 + `callSendMessage()` 冷恢复，**不新建子会话**）或 `fresh: true`（明确新开）。两者都不传 → 结构化拒绝 `reusable-worker-exists`；两者都传 → `reuse-choice-conflict`。无 `reuseId` 解析失败 → `reuse-id-unresolved`；解析结果不在可续集合 → 拒（防解析到别的 worker）。以上为 2026-11-24 原始引入时的口径；**拒活是否列候选、二选一何时触发，现以本篇「INPUT 路径相关性复用闸」节为准（2026-12-06 一闸两分支，有相关 worker 才逼二选一并回 id8+路径+kind，无 INPUT 路径才走此兜底）。** 〔2026-12-06 改·事实〕
  - **没有可续 worker 时保持原行为**，不传这两个参数（零 friction）。`preset` 仍必填无默认（I2）；不判断 desc 相似（避开 I7 上下文重叠≠任务相似、I3 验证新实例例外）；不写任何「请确认你查过名册」的自证句。
  - 工具 schema 从 4 参数增至 6（+`reuseId` / `fresh`），description 同步说明二选一。
- **token delta（实测）**：工具定义 description **614→963 B（+349）**；参数 schema 文本约 **502→858 B（+356）**；合计 **≈+705 B ≈176 token**（@4B/token）。仅此一次常驻；名册候选只在被拒时回。锚点注入层删除省掉每轮/周期注入，二者净额需新会话实测。
- **方向依据**：与 SECTION-2 的 detail/ask 删除同构——用**工具侧客观判据**替代「靠模型自己记得查」，判据外部可验、不进上下文。

### 推荐2：锚点提醒注入层整体下架（L2/L3/L3+）

- 🔴 **已推翻（2026-11-24）**：本文件「2026-11-19 名册显示策略二次修订」「锚点注入按 N 分档」「L2/L3/L3+ 每轮/周期机器注入仍有效」等表述**全部成为历史**——`blackpig-anchor.mjs` 已从生产包删除，`cordis.patch.yml` 的挂载行已摘，`package.json` `files[]` 已去掉该文件，复用纪律改由上面的工具侧硬判据强制。原因：机器注入是自证式软手段，长会话仍被稀释；硬判据才是「外部可验」的判据（对应【禁令失效先查判据】）。
- **保留**：`cordis.patch.yml` persona.prefix 里的 L1 静态句 `**Reuse by default.**`（:78）——它是静态人格段、不是注入，随工具判据一起讲同一件事。锚点旧设计稿现查《blackpig 锚点提醒模块（anchor reminder）设计稿 · v2（长会话遗忘复用主线）》，仅为历史，勿据此复活。
- **连带清理**：`verify.ps1` 期望表删 `blackpig-anchor.mjs` 行、`$isNewBuildLayout` 改键 `compat.mjs + CHANGELOG.md`、`package.json` 期望字节 736→709（files[] 11 项）、`blackpig-roster.mjs` 期望 38943→47159；section-mute 挂载/字节**未动**。

### 验证 / 仓库

- 改前 `dsh-verify.ps1` baseline = PASS / exit 0（222 entries / not-found 0 / matches baseline）；改后同样 PASS / exit 0、**与 baseline 零差异**。
- 包内 `verify.ps1 -Profile desktop` = 0/5–5/5 全 OK、FAIL 0 / WARN 0 / exit 0（1/5 13 文件齐全、字节与期望全一致；5/5 人格 9 段 / needle 12 全中 / section-mute 已挂载）。
- `node --check blackpig-roster.mjs` / `compat.mjs` 均 exit 0；`package.json` 无 BOM；`verify.ps1` 的 BOM 在编辑后已补回（PS 5.1 中文脚本必需）。
- 仓库 `C:\Users\Administrator\dsh-blackpig-mode` 原停在 2026-11-04（仅 LICENSE 与生产同哈希，20 天落后）；按铁律13 把生产整包 13 文件同步进去、删过期 `member-persona.mjs`，本地 commit `2bc10d6`（**未 push**，是否推送由 lead 决定）。
- **未重启 DSH**（由 lead 安排）；该 2026-11-24 批次的新会话实测项（拒活文案 + 候选、reuseId 冷恢复、fresh 新开、锚点注入计数归零）已由 2026-12-06 的 INPUT 路径相关性闸 E2E 覆盖其中相关项，见本篇「INPUT 路径相关性复用闸」节；锚点注入计数归零该项不在本次 E2E 范围内。 〔2026-12-06 改·事实〕

### 2026-11-24 追加：从大脑工具面删除 wait_agent（同日，版本号仍 1.0.10）

- **改动**（生产 `node_modules\dsh-blackpig-mode\`）：
  - `guard-v10.mjs`：`DEFAULT_KEEP` 删 `'wait_agent'`（:284），`TRIM_EXEMPT_TOOLS`（:541）/ `TEAM_ONLY_TOOLS`（:1576）各删一处；轮询闸门 team 分支的拒活文案不再说「要等队友就调用一次 wait_agent」，改为「等结算通知自动到」；相关注释里的 wait_agent 指代一并清掉。`DEFAULT_KEEP` **22→21 名**、扣 extraDeny 后可用 **20→19**。
  - `cordis.patch.yml:80` 人格禁令「wait_agent cannot stand in for a completion notice…」改为通用表述「结算通知会自己到——结束回合等它唤醒，不轮询某个 worker 的进度」；:358 团队工具注释删 wait_agent。
  - `blackpig-roster.mjs` 派活回执、`subtalk.mjs` stop_subagent 回执各删一条指向 wait_agent 的误导线。
  - `compat.mjs` 保留：那里的 wait_agent 只是宿主版本探测的参考信号（不作判据），与大脑工具面无关。
- **理由**：wait_agent 只等自己收件箱输入、无 target、不告诉哪个 worker 结算，属误导面；完成通知机制已经覆盖「等 worker」的正确语义。
- **🔴 历史/活断言区分**：docs 里关于 wait_agent 的绝大部分命中是历史记录（rc.2 回归 现查《rc.2 升级后黑猪模式丢了 5 个团队工具》、release 快照、preset-bench、plugin-patches 的 11-23 订正、锚点设计稿 R2 等），按「历史原文不改写」保留不动。现查《blackpig 锚点提醒模块（anchor reminder）设计稿 · v2（长会话遗忘复用主线）》的「十、发布流程（blackpig-mode 1.0.8，与 v1 相同）」节 的 R2 文案是**已下架模块**的历史设计稿（锚点已于同日删除），不代表现行规则。
- **验证 / 仓库 / BOM**：
  - baseline `dsh-verify.ps1` = PASS / exit 0（222 / not-found 0 / matches baseline）；改后同样 PASS / exit 0、与 baseline 零差异。
  - 包内 `verify.ps1 -Profile desktop` 初跑 5/5 FAIL（`缺 needle: takes no target`）——该 needle 是绑定已删 wait_agent 句子的静态断言；按「断言跟着语义走」同步替换为新通用句的 `A completion notice arrives on its own`（`verify.ps1:706` 与 `tools\assert-persona.mjs:22` 的 fallback 副本），**不是**恢复被删文本。复跑 0/5–5/5 全 OK、FAIL 0 / WARN 0 / exit 0；`node tools/assert-persona.mjs <cordis>` = PASS（12 needle 全中 / 5 banned 全 0）。
  - `node --check guard-v10.mjs / blackpig-roster.mjs / subtalk.mjs` 全 exit 0；`verify.ps1` 的 BOM 每次用 edit 改后会丢，已再次补回（首字节 239,187,191）；package.json 无 BOM。
  - 仓库 clone 整包同步、本地 commit **`fb4026b`**（7 files changed，26+/28−；**未 push**）。



## blackpig-worker 工具面与 227 个工人样本 〔2026-12-01 改·并卡〕

- **位置**：生产 profile 的 `cordis.patch.yml` **639–675 行**，是一个 `- insert:` 块，`order: 96`，共 **9 个 plugins**（`persona`、`tool-pwsh`、`tool-fs`、`tool-fs-search`、`tool-todo`、`tool-jobs`、`tool-subagent-control`、`skill-filesystem`、`tool-skill`）。
- **备份**（现场已清理：2026-11-28 清理 `_work`，原证据目录已不存在；结论保留，实测日期 2026-11-27）。
- **定位**：只执行 brief、只回报证据；不派活、不联网、不排日程。适合「给明确输入和输出格式」的执行型工人。

### 工具面：33 个，vs standard 49 个

- **实测省量**：约 **2.3 万字符 / 5,700 token 每次请求**（2026-11-27 实测）。
- **地板工具**（profile 级 bundle 提供，任何 preset 摘不掉）：`working_directory`、`load_workspace_dependencies`、`dsh_im_*`（3 个）、`remote_*`（13 个）。
- **纠正一个错误认知：`pwsh` 不是「地板」**。它必须由 preset 行自己声明 `tool-pwsh`；不写就没有 pwsh（本轮实测工具数 32→33）。
- **`read_image` 不是单独配的**：由 `dsh-tool-fs` 的 `readImage` 默认 `true` 带来。
- **为什么是 33 而不是 30**：`dsh-tool-jobs` 整包注册会带 `job_list`，`dsh-tool-subagent-control` 整包注册会带 `list_agents` / `wait_agent`；这些不是逐工具挑出来的，而是整包一起进。

### 2026-12-11：工具面从 31 收窄到 15（离线验证通过、生产已同步、待重启生效）〔2026-12-11 改·事实〕
- **改前基线**：生产 `preset-tools-cache.json` 的 `blackpig-worker.tools` 是 **31 项**（2026-12-11 读取；`dsh_im_*` 已不在内）。上面「33 个」是 2026-11-27 的旧快照，不能当现值用；改前 31 项里这次摘掉的 16 项 = `remote_*`（14 个，含 `remote_wait_sessions`）+ `wait_agent` + `list_agents`。**重启前生产运行实例仍是 31 项。**
- **做法**：新插件 `dsh-bp-worker-restrict`（一个 `index.mjs` 的 Cordis 插件）只挂在 `blackpig-worker` preset 的 `plugins` 末尾，写法和 `blackpigmodel` 挂 `guard-v10.mjs` 相同；在 `agent/created` 与 `tools/post-execute` 两个窗口调 `agent.ctx.tools.restrict({ deny })`。restrict 前先与 `tools.view(agent).restrictableNames` 求交，未知名字记 error 后丢弃（不提交未知名）；每个 agent 只装一次（WeakMap 幂等）；装/卸都包 `quietly()` 吞掉 `tools/change` 回声。**不改 guard**。
- **逻辑单测（2026-12-11，mock 上下文）**：同一 agent 连发两次 `agent/created` 只调一次 restrict（幂等）；deny 里混入一个不存在名时只提交可限制的 15 个并记 error；非 `blackpig-worker` 的 agent 不调 restrict（挂错 scope 的保险）。
- **deny 16 个 / 保留 15 个**：deny 为 `remote_create_session`、`remote_create_worktree`、`remote_download_file`、`remote_get_operation`、`remote_interrupt_session`、`remote_list_hosts`、`remote_list_presets`、`remote_list_sessions`、`remote_list_workspaces`、`remote_read_session`、`remote_select_preset`、`remote_send_message`、`remote_upload_file`、`remote_wait_sessions`、`wait_agent`、`list_agents`；保留 `edit` / `glob` / `grep` / `job_kill` / `job_list` / `job_output` / `load_workspace_dependencies` / `pwsh` / `read` / `read_image` / `send_message` / `skill` / `todo_write` / `working_directory` / `write`。完整清单以插件内 `DEFAULT_DENY` 为唯一来源。
- **离线端到端（2026-12-11，`_bp-vhome`，`DSH_HOME`/`USERPROFILE`/`HOME` 三变量都指离线根）**：同一个 probe、同一个 overlay 做因果对照——摘掉插件挂载是 **31 项**；挂上插件是 **15 项**，16 个 deny 一个不剩、15 个保留一个不少。抓取点是假 provider 收到的出站 turn request 的 `tools[]`（与宿主 `request/header.tools[]` 同一个数组）；worker 子会话由 `blackpig_subagent_preset` 以 `preset: blackpig-worker` 派出，root 事件里 tool/result 原文为 `Started a "blackpig-worker" worker: cb061e85…`。证据在 `_bp-vhome\evidence\bp-probe-child-tools-w15.json`（15）与 `…-control31.json`（31）。
- **overlay 为什么要补 `workspace-dependencies`**：该 bundle 在 CLI 启动的非 desktop profile 下被 `disabled`（判据 `profileContext.name !== 'desktop' || !DSH_PRIMARY_RUNTIME`），生产 Electron 下是启用的；不补它，worker 基线只有 30 项、`load_workspace_dependencies` 会被误判成「被插件摘掉」。overlay 只把 `source` 指向只读的已安装 primary runtime、不设 `root`（不复制、不安装、不写生产）。**2026-12-24 实锤（1.2.4 离线真宿主终验 I2.5）**：离线探针确实报了「worker 工具面 14 项、缺 `load_workspace_dependencies`」——这正是本条的离线环境条件不满足（CLI 起的 profile，`desktop` 与 `DSH_PRIMARY_RUNTIME` 都不成立，bundle 被 `disabled`），**不是插件把它摘掉、生产也没丢**（生产 Electron 下启用，`preset-tools-cache` 里 worker 15 项含它）。离线验收读到少它时按离线条件标注，不得写成基线漂移或生产缺失。 〔2026-12-24 改·事实〕
- **组合 / 启动检查（2026-12-11）**：离线 `dsh-verify.ps1` 对离线 desktop profile 是 **PASS / exit 0**（226 个顶层条目、not-found 0、inactive 0、matches baseline）。生产 profile 的 `dsh-verify.ps1`：`--dump-config` 227 个顶层条目、not-found 0、listener up；但 baseline diff 报 3 个 `ERR_MODULE_NOT_FOUND` 的 CLI-only 假失败（`better-sidebar` / `dsh-context` / `llm-xdpool` 分别找不到 `@deepseek-ai/dsh-settings` / `dsh-session` / `dsh-llm`），退出码 1。用**改前备份 patch** 在同一临时树复跑，3 个失败原样重现 ⇒ 与本插件无关；baseline 未改（不为了 PASS 盖基线）。
- **生产同步（2026-12-11 已执行，未重启）**：插件两个文件复制到 `.dsh\profiles\desktop\node_modules\dsh-bp-worker-restrict\`，sha256 与离线源逐位一致（`index.mjs` `5109159D…566B` / `package.json` `72AD7985…C0264`）；生产 `cordis.patch.yml` 的 `preset-blackpig-worker` 的 `plugins` 末尾已追加 `- id: bp-worker-restrict` + `name: 'dsh-bp-worker-restrict/index.mjs'`。改前备份：`docs\records\cordis.patch.yml.bak-20261211-pre-bp-worker-restrict`（34,575 B）。**未重启** ⇒ 生产运行实例仍是 31 项，重启后才会变成 15；回滚 = 删挂载两行 + 删插件目录 + 重启。〔2026-12-11 改·事实〕

> 〔2026-12-24 改·事实〕收窄能力已并入 GitHub Packages 私源包 `@tianmingtianming/dsh-blackpig-worker-mode@1.0.0`：`blackpig-worker` preset 与 restrict 插件都在该包内（包内 `cordis.patch.yml` 的 `plugins` 挂 `name: '@tianmingtianming/dsh-blackpig-worker-mode'`），profile 不再有 `dsh-bp-worker-restrict` 依赖与 `_tools` 下 tgz；上面的 2026-12-11 做法与下游实测保留为历史记录。

### 227 个工人样本的统计结论

- **95% 的调用只需要 6 个工具**：`pwsh` / `read` / `edit` / `write` / `grep` / `todo_write`。
- **编码段 10 个工具覆盖 99.8%**：108/108 个会话都在这个工具面内完成。
- **`HEAVY browser_ 0 次` 已作废**：真实工具名带 `mcp__web_browser__` 前缀，实际是 **1 个会话 45 次**，且出自 `web-agent` preset 的工人——不能拿来证明执行工人不需要浏览器。
- **`standard` 49 个工具 = 47,755 字符 ≈ 11,939 token/请求**（按字符 / 4 粗估；2026-11-27 实测）。

> `blackpig-worker` 已写入生产 patch，但和六条机制一样，**要重启 DSH 才会进入运行实例**。重启前不能把「工具面已配好」说成「生产会话已按 33 个工具运行」。

## 2026-12-13：收窄插件把 worker 一行打成 `— [unknown]`（根因已修）+ 名册加选人提示 〔2026-12-13 改·事实〕

- **症状**：`blackpig-worker` 那一行**永久** `- mode-342f6ca1: — [unknown]`，同一时刻该 preset 真会话请求头里明明有 14 个工具。
- **根因（与本节上面那个收窄插件直接相关）**：worker 模式包内置的 restrict 插件（原 `dsh-bp-worker-restrict`）挂 deny 之后，从**注册表层**取 `tools.visible(scope)` 得到 **0 项**——这是**合法空集**，不是取数失败。旧逻辑把它串成「注册面为空 ⇒ 工具面为空 ⇒ 判 unknown」，于是「实测成功但空」和「实测失败」撞成了同一个结果。 〔2026-12-24 改·事实〕
- **修法三条**：① 空注册面不再抄成工具面；② 三级取数（执行器 / 缓存 / 请求头实测）全落空才判 unknown；③ 请求头样本与注册面**取交集、只删不加**（注册面是未过 deny 的面，绝不能并进来）。
- **修后实测**：`- mode-342f6ca1: [005] [007-012] [014] [017-020] [025-026] [029] [031] [035] [037-049] [133] | s[01-02,05-08]`，与真会话请求头的 14 项对得上。
- **选人提示（同日加）**：名册标题下固定四行——先想清这个活**需要什么工具**再看区间；**不要按工具数量挑**；覆盖不了就明说。理由：名册行只有短码、没有名字（**有意设计**），协调者当天于是按「工具最多」挑中了 `standard`（34 工具）而不是 `blackpig-worker`。
- 🔴 **不许给任何 mode 行加名字或用途标记**（用户明确否决：会变成新的偷懒捷径）。加提示只能加这几行固定文本。
- 机制细节、`~reg` 标记的新含义、`— [unknown]` 的三种合法来源（broken / 三级取数全空 / 抛异常）与逐条判据现查《preset 运行时名册与 live 判据》的「`— [unknown]` 是什么意思」与「名册开头的四行选人提示」两节；本节只留与本卡（收窄插件 + 选人）有关的那一半。〔2026-12-13 新建〕

## 跨供应商子代理模型覆盖（2026-12-17 离线验收；该能力已随 1.2.0 发布，2026-12-24 现行 1.2.5 仍走本节口径）

本节是**子代理模型从哪里来、覆盖谁、哪些值算合法、推理能力怎么选**的当前口径。只记录 2026-12-17 在 `_bp-vhome` 假 provider 真离线宿主上的验收（`model-selection-fix.md`，26/26 + 冷重启 5/5 + 无头 UI 23/23）；**不是发布声明、不证明真实模型供应商/付费**。旧 `docs\` 无模型选择卡（只有旧临时报告），这是最先出现该当前结论的常驻文档；若以后出现独立模型卡，本节应整段迁走不留重复全文。〔2026-12-17 改·事实〕

- **覆盖关系与目标**：黑猪根会话的「子代理模型」选择保存在本插件自己的 `overrides.json`；它只覆盖**后续新直属（depth 1）子代理**，**改不了大脑**（探测全程根 `bp-probe/bp-probe`）、**也不改已有子代理**（旧 c1 维持原模型；重启后 cold projection 仍旧值）。新直属子代理首请求的 provider/model/effort 按所选值，**重启后**新建的仍用已保存的 slash+high；根会话自己的模型菜单是另一件事。选择器只显示在 `agentPreset === 'blackpigmodel'` 且非子代理的会话；无「继承 / 默认」选项。**未测真实模型供应商、非 Windows、Chrome 1440×900 以外尺寸、Web 外平台/宿主版本**。 〔2026-12-17 改·事实〕
- **provider / model 是 opaque 值，不是路径**：旧 `isId` 把 provider/model 当 `sessionId/parentSession` 一类路径校验，误拒 `deepseek/deepseek-v4.1-flash`、`tencent/hy4-flash`、`org/team/plus-model` 等合法 slash ID（宿主 `dsh-agent selectionSchema` 与 `dsh-subagent modelSelection` 契约都只是 `z.string().min(1)`，`isModelInCatalog` 按 provider 分组后逐字比 `entry.id === model`）。现行：`isId` 仍只管 sessionId/parentSession（路径、控制字符、`.`/`..`、首尾空白、256 上限）；provider/model 用只要求非空字符串的 opaque 值校验，**不 trim、不归一、不设厂商白名单**，原样存/读/比较/注入 `agent.model.select`。空 provider、空 model、非字符串 model、空/null `reasoningEffort`、多余键仍 `invalid-request`；`sessionId: session/../escape` 仍 `invalid-request`。**12-17 改后实测** UI/RPC set→get→文件逐字保持 slash、多段和 simple；同名不同 provider 两模型 store 分别保留、checked 互不串。 〔2026-12-17 改·事实〕
- **推理能力（`reasoningEffort`）只按目录元数据给，不猜**：`reasoningEffort` 是可选字符串（空串/null 拒、**省略 = 不存该字段**），换模型时旧 effort 清掉。菜单数据来自共享目录的 `model.reasoning.efforts[].id/name` 与 `defaultEffort`：4 档（Off/Low/Medium/High、default low）出 checked 当前档；2 档无 default 出 `Default/On/Off`；无 reasoning 元数据则不显示推理等级 cell。这只是**目录声明的能力**，不承诺某真实供应商支持某档；**只测了离线假 catalog 的上述形状**。UI 的失败保留也验了：注入保存失败（`save-failed`）时 store sha 与失败前相同、原 slash+High 保留、`role=alert`/title 明示原因；不是真实磁盘满/权限失败。〔2026-12-17 改·事实〕
- **共享的是原生目录与能力数据，不是嵌入原生控件**：宿主 `dsh-client-ui-model-selection/lib/client.js` 只公开导出 `apply` / `inject` / `ModelDirectory` / `ModelDirectoryResolver`，**不导出 `ModelSelect` 组件**（那是它自己注册 `conversation.input.model` slot 的私有实现，构造时绑定 `selectModel` RPC 写**会话自身**的 `modelSelection`，不能指到本插件根会话 `overrides.json`）。所以黑猪保留自己独立的保存目标和自己的两级菜单，只复用公开的目录/刷新数据源（`ctx.remote.models.catalog()` groups 与 `modelDirectories.directoryFor(sessionId).store`、目录/凭据/刷新事件）及同一元数据契约，**不是直接嵌入原生控件**。`ModelDirectory` 内部 API 有升级风险，升级宿主后要重查；另测出并修了原生外部 popover（工作区弹层）盖住/吞掉本菜单点击导致 trigger 一直 disabled 的竞态（打开黑猪菜单前先 Escape + 关外部 `aria-expanded=true` 的 menu/listbox/dialog）。〔2026-12-17 改·事实〕
- **边界 / 证据入口**：全部模型值只来自本机假 provider 目录（`bp-probe`）——没有向真 Command.Code 或任何供应商发请求，「服务端接受该 ID」不在本卡证明；UI 用无头 Chrome 1440×900 独立 profile；保存失败是 route 注入，不是真实磁盘故障。证据 `_bp-vhome\evidence\_subagent-model-fix-20261217\` 的 `model-fix-round1-result.json` 26/26、`model-fix-round2-result.json`（冷重启同 DSH_HOME）5/5、`ui\ui-model-fix-result.json` 23/23，旧模型探针 `_subagent-model-20261217\sm-host-round1/2` 44/44 + 26/26 回归；复跑入口 `_bp-vhome\bp-probe\run-model-fix.cmd` 与 `_bp-vhome\evidence\_subagent-model-fix-20261217\ui\run-ui-model-fix.cmd`，用法见 `_bp-vhome\README.md` 的模型节。与六条派活闸的状态机、read-error/IDLE-CHECK 无关，不写进那套。 〔2026-12-17 改·事实〕

**每次派活的 `reasoning_effort`（2026-12-20 的 1.2.1 发布 / 重启是历史时点；2026-12-26 现行规则见下）** 〔2026-12-26 改·事实〕

- **模型池与每模型推理上限（2026-12-26 现行）**：面板可多选全局模型池，但每次派活只选一个模型，`blackpig_start_task` 必须显式传 `model_index`（1 = 池中第一个；缺失或越界在任何副作用前拒 `model-index-invalid`，池为空或不可读拒 `model-pool-empty`）；模型备注全局保存、仅给大脑参考，不参与校验 / 拦截；用户为模型设定的推理上限对每次新派 / 续派继续生效（`effort-ceiling-exceeded` / `effort-ceiling-unverifiable`）。 〔2026-12-26 改·事实〕

- **新派 worker 的模型与档位（2026-12-26 现行）**：新派只能从用户选定的全局模型池按 `model_index` 选一个模型（池为空 / 不可读拒 `model-pool-empty`，索引缺失或越界拒 `model-index-invalid`）；随后按该模型目录决定 `reasoning_effort` 可选 / 必填 / 必须省略，并校验每模型推理上限及用户上限，档位由宿主官方 start `agentOptions` 在首个 preStep 前生效。旧的「根下拉覆盖优先 / 父会话继承新派模型」只属 1.2.1–1.2.7 历史路由，不作为现行推荐；复用 / 续派仍按目标 worker 自己的模型与状态判。
- **复用（`reuseId`）与续派（`blackpig_send_to_subagent`）按目标自己的状态判**：活 worker 读 `agents.get()` 的 `status` / `inbox`（`nextTurn` / `nextStep`）/ `model.current()`；冷 worker 读 `sessionQuery.observeSession` 投影里的 `modelSelection`（`next ?? lastUsed`）与 inbox 投影。任何一处读不到都按未知 fail-closed（`model-state-unknown`，不调档、不发送、不真实派活）。
- **何时换档**：只有目标空闲且无 pending 输入、且请求档位与现状不同档时才换（同档比较按「当前显式档 ?? 模型默认档」）；换档用宿主 `subagents.selectModel(..., {kind:'ancestor', agent: 调用方}, signal)`（授权是调用方本人，绝不冒充 user），确认返回后才继续发送。忙碌（running）或有排队输入时一律拒换档 `busy-cannot-switch-effort`——给忙碌同任务 worker 的纯补充不调档。选档成功但投递失败回 `effort-applied-send-failed`（档位已记下，别盲目重发）。
- **档位目录读法（2026-12-26 现行）**：宿主 `llm.resolveModelInfo(provider, model)`，三态分开（有档列表 / 明确无档 `efforts: []` / 目录读不到）；多档模型真实派活必须显式给真实 id（缺拒 `reasoning-effort-required`，非真实 id 拒 `reasoning-effort-invalid`），单档可省略也可给该 id，无档必须省略（给了拒 `reasoning-effort-not-supported`）；目录不可用拒 `effort-catalog-unavailable`，实际 provider/model 读不到拒 `model-unknown`，均不自动取默认、不静默降档。可选档位值由 `blackpig_query` 的 `efforts=…; current=…` 短提示给（现查《preset 运行时名册与 live 判据》的「工具优先匹配」节）。**只有给忙碌且已绑定同一 `task` 的 worker 的纯补充 / 纠正可省（且不调档）；现行已删除 `report_mode`，没有 CLOSE 控制调用例外，补证直接发普通消息。** 历史验收（2026-12-20，旧派活口径，仅作证据、不作为现行操作）：真实宿主 + 假 provider 端到端 100/100 PASS、包内 verify FAIL0/WARN0/exit0、官方 dsh-verify 278 项 PASS；旧发布、端口及 `report_mode` 明细不再重复，只保留历史记录。 〔2026-12-26 改·事实〕

**子代理思考强度硬上限 / 每模型推理上限（2026-12-21 定稿；2026-12-26 现行：无显式 close）** 〔2026-12-21 改·事实〕〔2026-12-26 改·事实〕

- **上限来源与读取**：用户在子代理面板给根会话选的模型 + 推理等级写在 `overrides.json`（`reasoningEffort`）；`blackpig-subagent-model.mjs` 的 `readCallerEffortCeiling(ctx,{agent,sessionId,signal})` 沿 `parentSession` 链找到非 `subagent` 根（`rootSessionIdOf`），只读该根的覆盖。读不到 / 没有覆盖 / 覆盖里没有 `reasoningEffort` 一律 `ceiling: null`（fail-open：视为没选上限，行为与改前逐字一致）。读盘只读，不唤醒、不写盘。 〔2026-12-21 改·事实〕
- **判据只有一份**：纯叶子模块 `blackpig-effort-ceiling.mjs` 的 `judgeEffortCeiling({ceiling,target,targetCatalog,requested})`；同模型按宿主档位表**顺序**（`effortTierIdsOf` 不重排、不按名字猜等级）比 `requested <= ceiling`；档位 id 是 opaque 值，跨模型没有等级表。越顶拒 **`effort-ceiling-exceeded`**（列出上限以内可选 id），不同模型 / 任一端不在档位表 / 目录不可得拒 **`effort-ceiling-unverifiable`**（拒绝，不是降档；消息给下一步：省略 `reasoning_effort` 保持现档或用用户选定模型）；省略 `reasoning_effort` 的调用回 `no-request` 不判；没选上限回 `none`。协调者不能抬上限（这是用户面板的选择，不是派活参数）。 〔2026-12-21 改·事实〕
- **三个入口都在副作用之前判**：新派（`judgeEffortChoice` 之后、`randomUUID` / `bindDispatchSelection` 之前）、`reuseId` 复用（`effortIsSame` / `selectModel` 之前）、`blackpig_send_to_subagent` 续派 / 调档（`judgeEffortChoice` 之后、`effortIsSame` / `selectModel` / 中断 / 发送之前）。拒绝都零副作用（不派活、不选档、不中断、不发信），`degraded` 带同一个码。`blackpig_query` 的 model 短提示在 `efforts=…; current=…` 后追加 `; ceiling=<effort> (the user's cap for child reasoning strength - do not pass an effort above it)`，没选上限不印。 〔2026-12-21 改·事实〕
- **关闭 / 结项（2026-12-26 现行）**：现行没有 `close` 参数；任务条目由 `blackpig_progress_update` 标 `answered` / `dropped` 结项；正文 `task: <slug> CLOSE` 只是普通文本，不会被猜成控制调用，也不再被抽成 durable task id。无 `basis` / `reason` 字段。 〔2026-12-26 改·事实〕

### 2026-12-29 文档现行口径 1.2.30 与冷恢复成本/复用判断（文档同步）〔2026-12-29 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-29 | docs/blackpig-roster-dispatch-criteria.md:5,14,22 | 现行版本 | 1.2.26 现行 | 1.2.30 现行 | package.json version=1.2.30；docs 现查 |
| 2026-12-29 | docs/blackpig-roster-dispatch-criteria.md:20 | 新增复用判据 | — | 冷恢复重读全历史（命中约 2%、失配全价、实测失配 1/37≈2.7%）、命中首步中位~3.6k、新派首步中位~2.4k；需要上下文才复用、只要报告就新派；追加覆盖最坏全价（used+context+margin） | 2026-12-29 实测（样本小会变）；blackpig-budget.mjs:639,647,649；blackpig-roster.mjs:4777,4785 |

### 2026-12-29 文档收尾：冷恢复成本段收缩（1.2.30）〔2026-12-29 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-29 | docs/blackpig-roster-dispatch-criteria.md:20 | 机制段收缩 | 冷恢复成本/实测数字/复用判据/追加额度细节 | 机制在插件本体自提示；只留设计结论（需要上下文才复用、只要报告就新派） | 用户要求：机制放本体；docs 现查 |

### 2026-12-31 能力卡 1.2.35 增强与 Model pool 行尾摘要（文档同步）〔2026-12-31 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-31 | docs/blackpig-roster-dispatch-criteria.md:22 | 能力卡口径增强 | 同会话同身份一次、30 天事实样本、`[cap]` 回执 | 去重键加预算档（同身份不同档各一次）；n≥1 显示；纯失败组给 n/delivered=0%/outcome、算不出的 n/a；样本 `deadlineMs`/`elapsed` + `dur/dl`；Model pool 行尾仅 ≥3 样本的档附 `[cap n=.. del=..% burn=..%]`（≤55 字符，读失败省略） | blackpig-capabilities.mjs 33440 B；blackpig-roster.mjs 299472 B（1230-1260、5150-5162、5469-5481）；verify.ps1 探针 f/g/h/i |

### 2026-12-31 1.2.36 能力指标绝对数与 price/cost（文档同步）〔2026-12-31 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-31 | docs/blackpig-roster-dispatch-criteria.md:22 | 能力卡口径增强 | steps/calls 相对同档倍率；池摘要 [cap n=.. del=..% burn=..%]（≤55） | steps/calls/tok 已交付样本绝对中位数；[cap] 字段顺序固定并加 tok/price/cost（cost=round(tok/1000×priceScore)）；池摘要 [cap <bucket> n=.. del=..% tok=.. price=.. cost=.. speed=..]（≤90、缺项省略、del=0 省 tok/cost、无 burn）；旧样本缺字段渲染省略 | blackpig-capabilities.mjs 36698 B；blackpig-roster.mjs 300286 B；verify.ps1 探针 e/j/k |

### 2026-12-31 1.2.36 修订：价格分 0–100（0=免费/无成本）与能力卡 0 值（文档同步）〔2026-12-31 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-31 | docs/blackpig-roster-dispatch-criteria.md:22 | 能力卡口径修订 | priceScore=0 非法（按未知省略 price/cost） | priceScore=0 合法：显示 price=0、tok 有效时 cost=0（不省略），无 priceScore 才省略 price/cost；池 tag 同规则 | blackpig-capabilities.mjs 36726 B；verify.ps1 探针 j（price=0/cost=0/pool tag） |
| 2027-01-01 | docs/blackpig-roster-dispatch-criteria.md:1,5,15,18 | 1.2.39 口径同步 | briefRefusal 旧 OUT 含 RESULT/EVIDENCE/FILES；INPUT 旧句 | briefRefusal 统一 OUT 三选一 + REPORT LIMIT，删旧 RESULT/EVIDENCE/FILES；INPUT 最短路径句；oneOf/双模板/全零 id | docs/blackpig-roster-dispatch-criteria.md:1,5,15,18；CHANGELOG.md:9,12-14；1.2.39 未发版 |
| 2027-01-01 | docs/blackpig-roster-dispatch-criteria.md:1,5,15,18；verify.ps1 | 1.2.39 修复与验证 PASS | 超时清零口径/guard snippet 未定；verify.ps1 未实跑 | 超时 total 跨 register/reactivate 保留、阈值 2/3/10、只提醒不停止/不 interrupt、无新 timer；guard snippet 取具体错误正文（去 code 前缀、≤80 字符）、只抄通用句/仅抄 code 不清账、持续拒绝、只拦 start_task；budget_add 描述补 “Top up in one batch; after BUDGET-WAKE do not wait for a NEED.”；reuse 处理层与 schema pattern 接受两侧空白、拒全零 UUID/00000000；verify.ps1 383,758 B 含 1.2.39 断言与超时/校验错白盒，离线 -Profile livetest -StrictSizes exit 0/FAIL 0/WARN 0 | verify.ps1 实测；CHANGELOG.md:8,11,15,17；README.md:47,56,71；1.2.39 未发版/未装入生产 |
