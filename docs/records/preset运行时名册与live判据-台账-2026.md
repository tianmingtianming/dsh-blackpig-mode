关键词：preset 运行时名册与 live 判据 台账, 历史全文, 1.1.0 删除 caps 链, 1.2.x 版本台账, 2026-12-29 归档

# preset 运行时名册与 live 判据·台账（2026）

本台账 2026-12-29 新建：主卡 `docs\preset运行时名册与live判据.md` 于同日精简重写为 ≤4KB 现行短卡；本文件保存**重写前全文**（重建 93985 B / 449 行；原文件 101,049 B / 449 行，最后核对日期 2026-12-29）作为历史与证据。历史段落中的数字/版本/端口/字节均为当时快照；现行口径以主卡为准。

## 本次复核证据（2026-12-29）
- 现装包 `C:\Users\Administrator\.dsh\profiles\desktop\node_modules\dsh-blackpig-mode\package.json` version 1.2.25；`CHANGELOG.md` 首条 2026-12-29（1.2.25）。
- `blackpig-roster.mjs`：renderRows 只出 `Tool roster` 标题 + `Global tool index` + `Skill index`（L1260-1289，无 mode 行）；`ROSTER_ALREADY_IN_CONTEXT_MESSAGE` L3633-3634；`blackpig_query` 参数仅 refresh/near/detail/search（L5540-5566）；collectLive 三级取数 L853-1009。
- `cordis.patch.yml`：`tool-registry-native.allow` 23 名（L117）；guard keep L427-435、extraDeny L466-468；tool-fs 四键 L154-160。
- `section-mute.mjs`：白名单 allow 名单 L261-313、过滤 L410-453；`tool-first-match.mjs` closest-mode L209-240。
- 旧卡由会话 `47d88ed3-5963-46bd-9e99-e457d6e5aa29` 的 6 段 read 结果重建；6 行 2000 字符截断中未补齐：413,418,421,423,425,437（其余按原文截断前缀保留）。

---

（以下为重写前全文）

关键词：caps 格式与运维（preset-caps），preset-caps.json，preset-caps-invalid|missing，名册 live 优先，blackpig_query 无参名册，A 规则编号，disabledPresets 禁用模式，名册 — [unknown]，空注册面，三级取数，名册选人提示，不要按工具数量挑，工具优先匹配 tool-first-match，matchFingerprint，派活 grant 闸, 1.2.11 首回合名册自动注入, blackpig_query 短提示 98 字符, refresh:true 强制全量, match ignored, 协调者预算快照 80% 68 字符, budget_add 重置 coordWoken, 1.2.12 预算提醒改造 删 80% 快照, BUDGET-WAKE, BUDGET CHECK, 文案精简 1.19k, 1.2.14 auto BUDGET CHECK, BUDGET-ALERT 180000ms, 1.2.15 scheduleCheckAndWake, BUDGET_CHECK_MAX_ATTEMPTS 3, 1.2.13 Model pool 303 字符, 删 Dispatch model, overLimitCount 3, overLimitTotal 10, 1.2.16 删 match 门禁与 matchFingerprint, reuse_worker, 模型池按会话 poolSelection, 需求 R 分组, effective token, 自动 BUDGET CHECK 成功不 wake, 发言阀门, Timeline 移除, bundles 32, closest-mode 回退, question root 必填, R 编号按会话, 面板 v2, 1.2.19 用户回合 GATE 收紧, llm/stream 文本丢弃兜底, 面板 2/4 口径, Timeline 黑猪侧屏蔽, bundles 33, 1.2.20 section-mute 白名单制, 用户回合文本丢弃补漏, 1.2.21 移除后置文本丢弃, 仅保留 soft 提示, 1.2.22 预算新规则 100% 软停, 面板排序 lastActivityAt, 全量提示压缩 persona 去重 〔2026-12-13 改·事实〕〔2026-12-18 改·事实〕〔2026-12-27 改·事实〕〔2026-12-28 改·事实〕
场景：要判断「某个模式有几个工具 / 名册为什么这样显示 / 某行为什么是 `— [unknown]` / 名册开头那几句选人提示是什么意思 / 怎么禁用某个模式 / 为什么不能静态解析工具面」，或改了 preset 名册与工具面要复核时读这一篇（1.2.0 现行做法）。 〔2026-12-16 改·事实〕
结论：名册完全 live（live 优先、静态 caps 链已删），v3 caps 格式只作历史；改描述无渲染落点、hidden: true 不起作用，真禁用只有 config.disabledPresets。名册里出现 `— [unknown]` 只有两种合法来源（模式 broken，或三级取数全落空），**空注册面不再被当成空工具面**；名册标题下另有四行选人提示，判据是「这个活需要什么工具」，**不是「哪个模式工具最多」**。 〔2026-12-13 改·事实〕

> 🔴 2026-11-29 拆分说明：原《caps 格式与运维（preset-caps）》按「现行做法」与「一次性实测」拆成两篇 —— **本篇 = 现行做法 / 判据**（原一、三、七、八、九、十、十一，加 1.1 / 1.2 与 A 规则）；**一次性实测与逐次记录**（原二、四、五、六 与 2026-11-20 本机重测）现查《模式能力基准测试-跑基准实录-至 1.0.10》。
> 节号沿用原文；原「二/四/五/六」已外移，本篇出现的对应指路都改成了动作式引用，原「第N节」一律改写成「篇名 + 节名」的动作式引用（形如：现查某篇的某节）。

# preset 运行时名册与 live 判据（现行做法） 〔2026-12-01 改·收尾〕

本卡最近全文复核：2026-12-16（本轮只改场景与适用行的现行版本为 1.2.0；其余段落仍按 2026-12-13 / 2026-12-01 复核，未重新核实）

> 适用：`dsh-blackpig-mode` **1.0.10 及以后**（1.2.0 现行，2026-12-16）。 〔2026-12-16 改·事实〕
> **名册 live 优先**：`blackpig_query` 无参调用从活注册表派生
> （`agentPresets.acquireScope` + `tools.view` + `skills.list`）；无参名册在缓存未命中时会派一个一次性探针并写 `preset-tools-cache.json`。
> 静态 `preset-caps.json` **只在接口缺失（老宿主）、单模式取不到、或整体读不到时兜底**（≤1.0.10）。
> 1.1.0 起连这层兜底也没有了（见下「现行状态速览」），所以**日常不再需要跑基准测试**；本篇只描述名册口径 / 渲染契约 / 运维（改描述 / 禁用模式）与「为什么不能静态解析」。 〔2026-12-01 改·事实〕
>
> 🔴 2026-11-26 更正（收敛判据）：上面「不再需要跑基准测试」只对**日常使用**成立，两处不再矛盾：
> **日常不跑** —— 名册 live 优先，`blackpig_query` 无参调用从活注册表现场派生，不跑基准也能选人、也能看工具编号区间； 〔2026-12-01 改·事实〕
> **改了 preset 名册 / 工具面才跑** —— 必须由黑猪自己驱动，并把结果落成 JSON（写哪、怎么跑见《模式能力基准测试-跑基准实录-至 1.0.10》）；
> 触发条件清单见本篇「二、什么时候要重新跑」。
>
> **v3 校验（2026-11-15 起；只对 ≤1.0.10 有落盘入口）**：顶层 `version:3` / `scope` / `baseline` / `baselineTools`；
> 每模式必填 `tools` / `toolCount` / `suitableFor` / `notSuitableFor`。
> **老格式（v1/v2）不兼容**：缺必需字段回 `preset-caps-invalid`（`stop:false`），**不回退包内默认**。
>
> 要查「这台机器装了哪些模式」：直接调用 `blackpig_query`（无参）看名册。 〔2026-12-01 改·事实〕

> **现行状态速览（本机 1.1.0 实测，2026-11-26）**：① 名册**完全 live**（`agentPresets.acquireScope` + `tools.view` + `skills.list`）；
> ② **静态 caps 链已删**（无 `loadPresetCaps` / 无 `defaults/` / 无 `preset-caps-invalid|missing` 错误码）⇒ 原文「跑基准 → 落 JSON」在 1.1.0 上**没有落盘入口**，只作为 ≤1.0.10 的操作记录与「改了名册 / 工具面要复核」的判据保留（记录现查《模式能力基准测试-跑基准实录-至 1.0.10》）；
> ③ 文中会被时间推翻的数字，逐处标了「快照值，仅供对照；现值现查环境」。

---

本卡 2026-12-26 局部复核（仅同步现行派活工具名与历史标注，未通读全卡，不改「最近全文复核」）：§十 已知限制第 1、3 条的现行派活入口改按 `blackpig_start_task`（`blackpig_subagent_preset` 已删除；`blackpig_new_task_list` 已改名，不再作为工具名）；§十三 开头标明它是 2026-12-18 至 2026-12-20 的工具优先匹配记录，其中 `blackpig_subagent_preset` / `match` / `matchFingerprint` / `CLOSE` 等只作当时历史证据，不作为 2026-12-26 现行派活操作；其余段落按各自日期，未重新核实。 〔2026-12-26 改·事实〕

## 一、这份文档是干什么的

黑猪的「名册」是模型选人的唯一依据：它只告诉你每个 preset **有几个工具、适合干什么、不适合干什么**。
这三样数据**没有任何办法在运行时自动算出来**（见第九节），所以只能「跑一次基准测试 → 把结果写进一个 JSON 文件 → 名册读这个文件」。

本文是**现行做法**的操作手册：什么时候要重跑、怎么发现要测哪些模式、怎么改描述、怎么禁用、为什么不能静态解析；「怎么跑 / 数据从哪取 / 结果写哪」三步属一次性实测口径，现查《模式能力基准测试-跑基准实录-至 1.0.10》。

配套的成品数据就是包内 `defaults/preset-caps.json`：4 个内置模式、**核心工具数 33 / 1 / 4 / 35**
（这是排除第三方插件的口径，机器无关）。`list: true` 实际显示的数取决于它读到哪份文件，见 1.1 与 1.2。

> 🔴 2026-11-26 更正：`dsh-blackpig-mode` **1.1.0 已删除 caps 兜底整条链**，包里**没有 `defaults/` 目录**，
> `defaults/preset-caps.json` 不存在。CHANGELOG 1.1.0 原文：「删除 caps 兜底整条链：`defaults/preset-caps.json`、
> 本文、`CAPS_FILE_NAME` / `CAPS_DEFAULTS_RELATIVE` / `loadPresetCaps` / `validateV3` /
> `readCapsCandidate` / `rowsFromCaps`，以及 `preset-caps-invalid` / `preset-caps-missing` 两个错误分支」。
> **动作（别信本文旧描述，现查）**：`Test-Path <包目录>\defaults` + 在包内 `*.mjs` 里 grep `loadPresetCaps` /
> `preset-caps` + 看 `package.json` 的 `files[]` 还列不列它，**以查到的为准**。
> 本机 1.1.0 实测：目录不存在、grep 0 命中、`files[]` 11 项里没有 ⇒ 33 / 1 / 4 / 35 只剩**历史快照**意义。
> 本文其余各处凡写「包内 `defaults/preset-caps.json`」的，一律按本条更正读。

---

### 1.1 两种口径：核心工具数 vs 实测全量工具面

本文件会同时出现两组数字，**它们不是同一个口径，不要混用**：

| 口径 | 数字 | 来源 | 含义 |
|---|---|---|---|
| **核心工具数** | standard 33 / ptc 1 / minimal 4 / cordis 35（**2026-11-20 快照值，现值现查环境**） | 原为包内 `defaults/preset-caps.json`（`scope: "generic"`，**1.1.0 已删此文件**） | **排除第三方插件**后的工具数。这是「装个裸 DSH 就有」的通用工具，**机器无关**，可作所有人的默认值 |
| **实测全量工具面** | **不写死，随机器变**（测法见 1.2） | 用户覆盖层 `~/.dsh/blackpig-preset-caps.json`（`scope: "local"`，基准测试产出，含第三方插件） | **本机实际能调的全部工具**，含各第三方插件注入的工具 |

**为什么差这么多**：第三方插件在 preset 层注入工具，装了就带上。差额 = **那台机器装了哪些带工具的插件**，
所以它是个变量，不是常数：装一个插件差额变大，卸一个变小；而核心口径一个都不动。

- 有些插件**全局注入**：装了就进所有内置模式，于是几个内置模式同步多出同一批工具。
- 有些插件的工具**只进它自己的那个模式**（工具名前缀通常能看出归属）。所以「内置模式多出 N 个」这句话
  **不能套到自定义模式上**——每个模式的差额都要各自测。
- 只有 `run_code` 一个工具的那种模式（`ptc`），插件工具通常一个都没注入，差额为 0。

**该看哪个**：

- 想判断「某个模式在其他机器上大概能干什么」→ 看**核心工具数**（原包内 `defaults/` 是这个口径，`scope:"generic"`；1.1.0 起该文件已不在包里，**历史值 33/1/4/35 已推翻**，见本节末更正）
- 想判断「在**我这台机器上**这个模式现在实际能干什么」→ 看**实测全量**（`~/.dsh/blackpig-preset-caps.json`，`scope:"local"`）
- `list: true` 本身**不认口径，只认文件**：先读用户覆盖层、读不到才回退包内默认。
  🔴 **v3 起**：用户覆盖层存在但**格式不是 v3**（含 v1/v2 老格式）→ 直接回 `preset-caps-invalid`，**不回退**包内默认。
  🔴 **已推翻（2026-11-26）**：1.1.0 起名册完全 live、**不读任何缓存文件**，「只认文件」与 `preset-caps-invalid` / `preset-caps-missing` 两个错误码**整条链已删**（见本节末更正），本条只对 ≤1.0.10 成立。
- 判断「现在显示的是哪份文件的数」→ 拿名册首行 `Global tool index (N tools)` 的 `N`，和两份文件各自的 `baselineTools.length` 对：
  等于哪份，名册读的就是哪份。**数字本身不是口径证据，`scope` 才是。**
- 若把覆盖层换成核心口径的 v3 数据（如直接抄包内 `defaults/`），或覆盖层不存在/读坏回退到包内默认，
  `list: true` 就显示 33 / 1 / 4 / 35
- 一句话：**`list: true` 的数字 = 当前那份文件里记的数字**，不是口径的证据；判断口径要看它读的是哪个文件、里面的 `scope` 是 `generic` 还是 `local`

### 1.2 怎么测现值（五种测法，别抄别人的数）

本节刻意不写任何现值。要现值就现场测，**每条都只依赖当前这一版的行为，不依赖某一台机器的状态**，所以放三年也照样能用。

1. **名册内容 / 各 preset 工具编号区间**——调 `blackpig_query`（无参），返回的 `message` 就是名册原文；
   每个模式那行只给编号区间（如 `[001-057]`），不显示 `(<toolCount> tools)`；要算某模式工具数，数该行编号并集。
   行尾 `~reg` 只在「三级取数全空」的兜底行上出现（含义见 1.3），正常行不会带它。 〔2026-12-13 改·事实〕
   独立来源交叉验证：解开会话日志读 `request/header.tools[]`（取法现查《模式能力基准测试-跑基准实录-至 1.0.10》的「五、数据怎么取（工具清单的唯一权威来源）」节），数组长度应与该编号区间数一致 〔2026-12-01 改·事实〕
   （不一致说明会话被白名单裁剪过，见第十节第 3 条）。
2. **当前协调者 / 某个 preset 的工具面**——两条等价来源：
   ① 会话日志 `request/header` → `tools` 数组长度；
   ② 名册首行 `Global tool index (N tools)` 的 `N`（这是**所有 preset 工具名的并集去重数**，不是某一个模式的数）。
   只要单个模式的数：看它那行的编号区间 `[001-0NN]`，或直接数该模式自己 `tools` 数组的长度。
3. **~~缓存文件在不在~~——已作废（2026-11-26）**：1.1.0 两端都没有了（包内 `defaults/` 删、`~/.dsh/blackpig-preset-caps.json` 不再被读），**只能现测**：用测法 1 / 2 拿 `list: true` 名册原文，以它为准。旧做法（在 → 用它 `scope: local`；不在 → 用包内 `defaults/` `scope: generic`；在但格式坏 → `preset-caps-invalid`）只对 ≤1.0.10 成立。
4. **名册渲染有没有变化**——渲染是纯函数：同一份 caps + 同一个 `selfId`，`renderRoster(caps, selfId)` 的输出
   必须逐字可复现。所以「有没有变」用 **diff** 判：把这次 `list: true` 的原文存下来，与上次存的 diff。
   **空 diff = 行为没变**；有 diff 就是代码或 caps 变了，按本篇「七、怎么改描述」节定位。
   好处：这个测法**不需要记任何数字**，只需要留着上一次的原文。
5. **覆盖层 vs 包内，现在用的是哪份**——除了测法 3 看文件在不在，还能从内容反推：
   名册里各模式的 `suitable` 文本取自 `suitableFor`，用户覆盖层会重写这些描述，
   所以在 `suitable` 里找该部署的特征词就能判断读的是哪份；再交叉验证 `N` 与 `baselineTools.length`（测法 2）。

**v3 两份文件的职责**：

| 文件 | `scope` | 内容 | 谁生成 |
| --- | --- | --- | --- |
| `<包目录>/defaults/preset-caps.json`（**1.1.0 已删，现不存在**） | `generic` | 4 内置模式的通用核心口径（33/1/4/35 = **2026-11-20 快照值，现值现查环境**），剔除第三方插件 | 发布包自带，维护者改 |
| `~/.dsh/blackpig-preset-caps.json` | `local` | 本机真实全量工具面（数值随本机装的插件而变，测法见 1.2 第 1 条），含插件 | 本机历史产物（旧流程，现已不需要） |

> ⚠️ 覆盖层无论是「重跑基准生成」还是「从别处转换而来」，**都必须满足 v3 格式校验**（现查《模式能力基准测试-跑基准实录-至 1.0.10》的「v3 格式（2026-11-15 起）」节；旧节号「第六节」是拆前坐标）；
> 转换来的文件 `scope` 要如实写 `local`，否则里面的数会被误读成通用口径。

---

### 1.3 名册行写 `— [unknown]` 是什么意思（2026-12-13）

**结论：名册里只有三种行是 `— [unknown]`**——① 该模式 **broken**（组合不起来，这一行不许消失）；② 工具面**三级取数全落空**（真·取数失败）；③ 枚举这一行时**抛异常**（同样落 `live: false`，`error` 里带异常消息）。三种都意味着「这一行没有可信工具面」，不是「这个模式没有工具」。看到 `— [unknown]` 先按本节查，别急着当 package 坏了。

**2026-12-13 实测症状**：`blackpig-worker` 那一行**永久**显示 `- mode-342f6ca1: — [unknown]`，而同一时刻该 preset 的真会话请求头里明明有 14 个工具。

**根因**：worker 模式包内置的 restrict 插件（原 `dsh-bp-worker-restrict`）在 `agent/created` 里对整个 registry 挂 deny 之后，`tools.visible(scope)` 从**注册表层**取到的项数是 **0**——这是一个**合法空集**，不是取数失败。旧逻辑把「注册面为空 ⇒ 工具面为空 ⇒ 没有工具 ⇒ 判 unknown」串成了一条链，于是「实测成功但空」和「实测失败」被揉成同一个结果，名册永远写 `— [unknown]`（相关注释与判定现查生产包 `blackpig-roster.mjs` 的 `collectLive` / `narrowWithRegistered`）。〔2026-12-24 改·事实〕

**现行修法（三条，缺一不可）**：

1. **空注册面不再抄成工具面**：注册面是合法空集时，这一行不能拿它当结论。
2. **三级取数全落空才判 unknown**：① 执行器（ptc）直接给 `run_code`；② `preset-tools-cache.json` 缓存命中；③ 请求头实测（先看已结束的子会话样本，再当场派探针）。三条都没拿到才 `live: false`，此时才写 `— [unknown]`、并带 `source: 'registered'`。
3. **请求头样本与注册面取交集，只删不加**：注册面非空时，请求头里的名字 ∩ 注册面名字，**只删不加**——绝不把注册面里的名字并进来，因为那是**未经 deny 过滤**的面，会把被禁的工具写成「这个模式能用」。交集为空说明两个来源互相矛盾，整个样本丢弃，改用别的来源。注册面为空（合法空集）时请求头样本原样保留、可信。

**修后实测（2026-12-13，同一台机）**：`- mode-342f6ca1: [005] [007-012] [014] [017-020] [025-026] [029] [031] [035] [037-049] [133] | s[01-02,05-08]`——工具面回来了，与真会话请求头的 14 项对得上。

**边界**：`~reg` 标记的含义因此收窄了——只有在「三级取数全空」那条兜底分支里 `source` 才会是 `registered`，它不再是「退回注册面凑数」，而是「这一行没有可信工具面」。注册面本身永远不能当工具面的来源。 〔2026-12-13 新建〕

### 1.4 名册开头的四行选人提示

名册标题行后面紧跟**四行**固定提示（原文，逐字）：

```
How to pick a mode: decide what tools this job NEEDS first, then find the
mode whose range covers them. Do NOT pick the mode with the most tools —
a wider surface is not a better fit, and a general-purpose worker does not
know this project's rules. If no mode covers the need, say so instead of guessing.
```

三句话合起来就是判据：**先想清这个活需要什么工具，再看哪个模式的区间覆盖它；不许按工具数量挑；覆盖不了就明说覆盖不了，别猜**。

**为什么要有这四行（2026-12-13 实测）**：名册行里只有 `mode-xxxxxxxx` 短码、没有名字也没有用途（短码是**有意设计**的——不给名字，避免模型按名字猜能力）。协调者于是退回到唯一能比的数字「工具最多」：当天它挑中了 `standard`（34 工具）而不是 `blackpig-worker`。既然设计上不打算给名字，就只能靠这段固定文本把「按数量猜」这个捷径堵掉。

🔴 **不许给任何 mode 行加名字或用途标记**——用户明确否决过：那会变成一条新的偷懒捷径（按名字猜能力），比现在按数量猜更隐蔽。要影响选人，只能改这四行（它与名册正文同属渲染层，改代码而非改数据）。 〔2026-12-13 新建〕

---

## 三、怎么发现要测哪些模式

跑之前得先知道「有哪些 id 要测」。

> 🔴 2026-11-26 更正：1.1.0 起 `list: true` 本身就是**活注册表枚举**（`agentPresets.list()` + `acquireScope`），
> 已装模式直接出现在名册里，**不必先跑基准、也不必先知道 id 清单**。下面 3.1 的「派 worker 读配置」保留为
> **交叉验证 / 兜底**手段（名册列不出某个模式、或要核对配置层声明时用）；方法本身不过期：
> 读 `cordis.patch.yml`、取 `config.id`、别把外层实例名当 id。
> （下面 2026-11-14 那条「唯一入口」按本条读：它现在是**兜底入口**，不再是唯一入口。）

> 🔴 **2026-11-14 第三轮改写**：原来这里的「途径 A：`list: { all: true }`」**已随该参数一起删除**。
> 现在唯一入口是**派一个 worker 读配置文件**（下面 3.1）。删掉 `all: true` 的两条理由见 3.4。

### 3.1 派 worker 读配置文件（唯一入口，1.0.7 第三轮起）

黑猪自己**没有** `read` / `grep` / `glob`（工具面被 `blackpig-guard` 收窄成 `DEFAULT_KEEP` 实测 22 个名字；扣 `extraDeny` 两项后 20 个，常规团队开、未进计划模式时可见 18 项——本部署 `interrupt_agent` 因 `interrupt: false` 不注册）， 〔2026-12-01 改·归档〕
所以它读不了配置文件 —— 但**它可以派一个有 read/grep 的 worker 去读**，再把 id 清单报回来。

**为什么这条路合法**：黑猪（depth 0）派 worker ⇒ worker 是 depth 1，远低于本项目 `maxDepth: 2`。
「派 worker 去读文件」不占用额外深度层级，也不依赖任何特殊参数。

**具体 prompt 模板（在 `blackpigmodel` 会话里直接说给黑猪）**：

```text
派一个 standard 模式的 worker，让它做这件事（它自己有 read / grep）：

读 <DSH_HOME>/profiles/<profile>/cordis.patch.yml，
找所有 name 为 "@deepseek-ai/dsh-agent-preset" 的声明行，
取各自 config.id，加上 4 个内置（standard/ptc/minimal/cordis），
报回完整 id 列表。注意外层实例名（如 preset-blender-worker）不是真正的 id，
真正的 id 在 config.id 里。
```

`<DSH_HOME>` / `<profile>` 在本机是 `C:\Users\Administrator\.dsh` / `desktop`，但**别让 prompt 写死**：
黑猪会把它拼成绝对路径交给 worker，写死在别的机器上就错。

**worker 该回的形状**（一行一个 id，方便直接当待测清单；下面为 2026-12-24 示例，现值用前现算，`web-agent` 已删）：〔2026-12-24 改·事实〕

```text
standard
ptc
minimal
cordis
blender-worker
video-reviewer
davinci-editor
ppt-expert
blackpig-worker
sculta-worker
```

**拿到清单后要做的三件事**：

1. 去掉 `blackpigmodel`（黑猪自己，派自己会被 `self-preset` 拦，见 3.3）。
2. 拿不准的 id 先试派一次 —— 派不存在的 id 只回 `unknown-preset`，**不浪费 LLM 调用**（见 3.3 表）。
3. 这份清单只是「注册表里有哪些」，**不是「哪些测过」**；测过与否看 `preset-caps.json`。

> ⚠️ 不要指望 worker 顺手把「能力」也报回来：能力自述不可靠（实测踩坑见第九节）。
> 这一步只干一件事：**要 id**。

### 3.2 为什么不再用 `list: { all: true }`（已删除）

该参数在 1.0.7 第二轮加、第三轮删。删的两条理由都经代码核查：

1. **只服务基准测试，日常无用。** 黑猪日常只用两个动作：`list: true`（读 `preset-caps.json` 出能力名册）
   和 `delegate`（派活）。`all: true` 只在「跑基准测试第 1 步」用得到，为它养一个 schema 分支 + 一个
   渲染函数不划算。
2. **它绕过 hidden 过滤。** 两条渲染路径的过滤行为完全不同：
   - `renderRoster()`（`blackpig-roster.mjs:342-386`）有**两道过滤**：
     `:364` 跳过自己（`if (id === selfId) continue`）、`:370` 跳过 `hidden: true`（`if (entry.hidden === true) continue`）。
   - 已删除的 `renderAllPresetIds()`（原 `:416-445`）**完全不读 `preset-caps.json`、不判断 hidden**。

   ⇒ 留着 `all: true` 等于开一条后门：名册里**故意藏起来**的模式，用 `all: true` 一样能列出来，
   而且连「不在 caps.json 里的」「broken 的」「自己」都一起列，四类 id 全漏。

现在「有哪些 id」走 `3.1` 的 worker 读配置，`hidden` 的语义只有一处（`list: true`），不会再自相矛盾。

> 🔴 2026-11-26 更正：上面引用的 `blackpig-roster.mjs:342-386` / `:364` / `:370` / `:416-445` 是 1.0.x 的行号，
> 1.1.0 已重写该文件（72 KB、`collectLive()` / `renderRows()`），**行号一律作废**；
> 要定位现查生产包里 `renderRoster` / `renderRows` / `delegate` 的实现，别照抄行号。
> `list: { all: true }` 仍是删除状态，1.1.0 的 `list` 只接受 boolean。

### 3.3 一个必须提醒的点：派未知 id 与「测过」是两件事

`delegate` 的校验是**活的**：`presetUnusable()` 有四道闸，顺序是 `self` → `disabledPresets` → 注册表读取 → `broken` / `unknown`。

| 情况 | 结果 |
| --- | --- |
| 派一个**根本不存在的 id** | 立刻回 `unknown-preset`（`stop: false`，附可用清单）—— **不浪费 LLM 调用**，值得鼓励先试一次 |
| 派一个**存在但没写进 caps.json 的 id** | **派活成功**、正常出结果；只是 `list: true` 不显示它 |
| 派一个存在但组合不起来的 id | 回 `preset-broken`，附 `broken` 原因 |
| 派黑猪自己（`blackpigmodel`） | 回 `self-preset`（`stop: true`）—— 自己不能派自己 |

⇒ 「测过」和「能派」是两个独立维度：**测过 = 名册能说清它；能派 = 注册表里有它且没坏。**
所以基准测试里**不要**把 `blackpigmodel` 放进「要派活去测」的清单（它自己就是派活方，会被 `self-preset` 拦住）；
它的工具面只能从它自己的会话日志里取。

### 3.4 `hidden: true` 只影响名册排版，**不影响派活**

这一条必须说清，否则很容易误以为「hidden = 禁用了」：

| 手段 | 影响 `list: true` 排版？ | 影响 `delegate` 派活？ |
| --- | --- | --- |
| `preset-caps.json` 里 `"hidden": true` | **是**，名册不显示它 | **否，仍能派给它** |
| 不在 `preset-caps.json` 里 | **是**，名册不显示 | **否，仍能派** |
| `config.disabledPresets`（黑猪 roster 的 config） | 否 | **是**，回 `preset-disabled`（`stop: true`） |

⇒ 想**只让大脑别误选**它 → `hidden: true`；想**真禁用**、谁都不许派 → `config.disabledPresets`。
两者不是一回事，见第八节。

---

---

## 七、怎么改描述

只有一件事：**直接编辑 `suitableFor` / `notSuitableFor` 两个字段**，改完存盘即可。
名册那两行文字就变了，改完**不用重跑基准测试**、也不用改任何代码。

> 🔴 2026-11-26 更正：1.1.0 既没有 caps 链、也没有 `suitableFor` / `notSuitableFor` 的渲染入口
> （本机实测：这两个名字在包内 `*.mjs` 里 **0 命中**；名册现在只印编号区间与技能区间，A 规则第 5 条就是
> 「不再打印 suitable / not suitable 两行」）。**动作**：现查生产包里是否还有这两个字段的读取/渲染；
> 若确实没有，则「改描述」在当前版本**没有落点**，要影响名册只能改代码或等上游加回。
> 下面的编辑步骤在 caps 链还在的版本（≤1.0.10）上仍然有效。

两条纪律：

1. **描述里只提核心工具能干什么**（按**核心口径**写：剔除插件后 `tools` 里真有什么才写什么；全量数更大，但不能拿来当描述依据，见 1.1）。别写「管记忆柜」「驱动远程会话」「发 IM 文件」——那些是第三方插件的能力，
   剔除后已经不在 `tools` 里了，写进去就是假话。
2. **不写「更强 / 更聪明 / 更通用」这类空话。** 判断标准必须是工具面：没有 `read/write/edit` 就是不能读写文件；
   没有 `web_fetch/web_search` 就是不能联网；没有浏览器 DOM / 截图 / 点击工具就是不能操作网页界面。

改了 `node_modules` 里的包 → 需要重启 DSH 生效（启动期装载）。只改 `~/.dsh/blackpig-preset-caps.json` 这个用户文件 → 下次 `list` 重读即生效。

---

## 八、怎么禁用某个模式

三件不同的事，别混：

| 想做的事 | 怎么做 | 效果 |
| --- | --- | --- |
| 改描述文字 | 改 `preset-caps.json` 里该模式的 `suitableFor` / `notSuitableFor` | 名册那两行文字变了 |
| **软隐藏**（只在名册不显示） | 该模式加 `"hidden": true` | `list: true` 看不到它；**`delegate` 仍能派给它** |
| **彻底禁用**（不许派） | 黑猪 `cordis.patch.yml` 里 `blackpig-roster` 的 config 加 `disabledPresets: [your-mode-id]` | `delegate` 回 `preset-disabled`（`stop: true`） |

`disabledPresets` 写法：

```yaml
- id: blackpig-roster
  config:
    enabled: true
    selfPresetId: blackpigmodel
    disabledPresets: [your-mode-id]
```

> ⚠️ 两个「看不到」的坑：**名册看不到 ≠ 派不了**（`hidden: true` 或根本不在 JSON 里，都只是不显示）；
> **派活永远是活的校验** —— `delegate` 读 `agentPresets` 注册表确认目标存在且没坏，与基准文件无关。
> 所以基准文件写错只会让名册难看，不会让派活失败。

> 🔴 2026-11-26 更正（本表第 1、2 行）：
> ① **`hidden: true` 现在不起作用** —— 它依赖 caps 文件，而 1.1.0 已删 caps 链；本机实测包里只剩 3 处注释、
>    **没有任何 hidden 过滤代码**，所以写 `hidden: true` 既不会隐藏、也不会拦派活。
> ② 「改 `preset-caps.json` 的描述字段」同上失效（见「七、怎么改描述」的更正）。
> ③ **`config.disabledPresets` 不受影响**，仍是派活硬闸（回 `preset-disabled` / `stop: true`，本机 1.1.0 实测在）。
> **动作**：现查生产包里 `hidden` 是否还有过滤实现（在 `<包目录>\*.mjs` 里 grep `hidden`），以查到的为准。

---

---

## 九、为什么不能用静态解析 / 不能让 worker 自报

### 静态解析走不通

宿主的 `agentPresets` 能给的只有「这个模式装载了哪些模块」，**给不出运行时真实可调用的工具名**：
`definitions(scope)` 要求 scope 是活跃 Agent，静态拿不到。官方原文：

> **a tool schema is not statically knowable**

「模块 → 能力」这条路本来就不稳：装一个插件，所有模式的工具面都变。
v1.0.6 及以前的名册正是靠模块名映射能力词（`DEFAULT_CAPABILITY_HINTS`），结果是又长又不准。
v1.0.7 因此改成「跑一次、存下来、读文件」。

### worker 自报也不行（实测踩坑）

模型对自己工具面的自述**不可靠**。以下是实测踩到的三类，重点在**结论**，不在当时的数字：

1. **同一个模式，两次自述能差几十倍。** 一次把程序内部能调度的工具全算成「我能直接调用」，一次漏到只剩一个。
2. **自报是凭「记得自己用过」，不是凭「查过自己有」。** 有 worker 在自述里列出了它其实没有的工具
   （例如本来就不在它 `tools` 里的 `read` / `write`）。
   某个模式到底有哪些工具，只由它的 `tools` 决定（核心口径见 1.1，全量口径见 1.2 测法 1），**自述不作数**。
3. **派 minimal 实际落成 standard。** 让一个 `standard` worker 用 `subagent` 去开 minimal worker，
   参数写了 `agentPreset: minimal` 也没用——`subagent` 不接受 preset 参数，落成的还是 standard，
   于是你拿到的「minimal 数据」其实是 standard 的。**这就是「必须黑猪自己驱动」的由来。**

结论：**工具清单只信 `request/header` 原文**；worker 只负责写那两句人话（那是它的强项，也只需要它做这个）。

---

---

## 十、已知限制

1. **基准测试必须由黑猪自己驱动。** 普通 worker 的工具面没有 `blackpig_start_task`，无法派指定 preset 的 worker； 〔2026-12-01 改·文字〕〔2026-12-26 改·事实〕
   只有黑猪协调者（有 `blackpig_start_task` 的角色）能跑。见《preset 运行时名册与 live 判据》的「三、怎么发现要测哪些模式」节（怎么跑见《模式能力基准测试-跑基准实录-至 1.0.10》的「四、怎么跑（必须由黑猪自己驱动）」节）。 〔2026-12-01 改·文字〕〔2026-12-26 改·事实〕
2. **一次派活得两份数据。** 工具清单只能从会话日志取（`request/header.tools[]`），描述只能从 worker 回复取。
   少任何一份都不完整；两件事不能合并成一次自述。
3. **preset 名不唯一映射工具集。** 同一个 preset，不同会话的工具数可以差很多（有会话只剩残余几个）。
   根因是**委派方附加的工具白名单**（父会话可以在派活时裁剪子会话的工具），而这份裁剪**不记录在日志的配置字段里**。
   但**黑猪的 `delegate` 不传 `toolFilter`**，所以走黑猪路径时工具集由 preset 唯一决定。
   → 取数时要确认那个会话是黑猪派的（判据是「它是不是 `blackpig_start_task` 派出去的」，**不是工具数**），别混进被裁剪过的会话。 〔2026-12-01 改·文字〕〔2026-12-26 改·事实〕
4. **版本漂移。** 同一模式的工具集在版本之间会变（同一大版本内也换过：同名工具被替换成行为不同的另一个）。
   同一份 JSON **不跨版本通用**。
   → **JSON 必须带 DSH 版本号（`testedOn`），升级后重跑**；判断「有没有变」用 1.2 测法 4 的 diff，别靠记数字（1.1.0 起名册 live，diff 的对象换成 `list: true` 原文）。
5. **同一会话内工具可能变**（实测只有协调者模式出现过中途变化，其余模式稳定）。
   → 统一取第一条 `request/header`。
6. **部分会话没有 `request/header`。** 有的会话从未发过请求（启动即失败/被取消），拿不到清单。
   → 换会话重跑，不编数据。
7. **~~名册发现不了「JSON 之外的模式」~~——已推翻（2026-11-26，1.1.0）**：名册完全 live，会列出注册表里所有模式（跳过自己与 hidden），本条只对 ≤1.0.10 成立。
   要查这台机器装了哪些模式：直接调用 `blackpig_query`（无参），见《preset 运行时名册与 live 判据》的「三、怎么发现要测哪些模式」节。 〔2026-12-01 改·事实〕
   「派一个 standard worker 读 `cordis.patch.yml`」。
   这条路的真实限制：①worker 必须真的读文件、不能凭记忆报（prompt 里已要求按 `name:` 行找 `config.id`）；
   ②它只给 id、不给能力（能力仍要跑基准测出来，跑法现查《模式能力基准测试-跑基准实录-至 1.0.10》）；③文件名/结构变了它可能报错，需人工核一眼。
   `hidden: true` 只影响 `list: true` 排版，**不影响 `delegate` 派活**（要真禁用请用 `config.disabledPresets`，见「怎么禁用某个模式」一节）。

---

---

## 十二、分篇组织与跳转（2026-11-29 拆分）

- **原一、三、七、八、九、十、十一**（本文是什么 / 发现要测哪些模式 / 改描述 / 禁用模式 / 为什么不能静态解析 / 已知限制 / 常见问题）→ **本篇**，节号不变。
- **原二、四、五、六**（什么时候重跑 / 怎么跑 / 数据怎么取 / 结果写到哪 + v3 格式）与**原「2026-11-20 本机 local 口径重测」**（一次性实测快照）→ 现查《模式能力基准测试-跑基准实录-至 1.0.10》：二 →「二、什么时候要重新跑」、四 →「四、怎么跑（必须由黑猪自己驱动）」、五 →「五、数据怎么取（工具清单的唯一权威来源）」、六 →「六、结果写到哪」、v3 格式 →「v3 格式（2026-11-15 起）」、2026-11-20 重测 →「2026-11-20 本机 local 口径重测（DSH 0.2.2-rc.5）」。
- 原文里的「见第N节」已按上表改成动作式的篇名 + 节名引用，不再写「第几节」这种会漂移的坐标；本篇内跨节只需看节标题。
- 1.1 / 1.2 与 A 规则仍在本篇（它们是现行口径判据，不是一次性数据）。

---

## 十三、工具优先匹配（`tool-first-match`，2026-12-18 晚已随 1.2.0 r14 发布并装入生产；2026-12-20 核） 〔2026-12-18 新建〕〔2026-12-20 改·事实〕

> 【历史·2026-12-18 至 2026-12-20 的工具优先匹配记录，不作为 2026-12-26 现行派活操作】本节以下各条中的 `blackpig_subagent_preset`、`match` / `matchFingerprint` grant 闸、`CLOSE` 等只作当时设计与实测的历史证据；2026-12-26 现行派活入口是 `blackpig_start_task`（一次只派一个 worker，`blackpig_subagent_preset` 已删除、不再传旧 `preset` / `report_mode` / `close`）。 〔2026-12-26 注·历史〕

> 这是对「名册开头四行选人提示仍压不住按数量挑模式」的**结构性改造提案**：把「挑哪个模式」从模型自由判断改成工具侧可检查的程序化匹配 + grant 闸。**只改离线 livetest 副本，未同步生产、未重启、未发布**；生产 1.2.0 仍用本篇 §1.4 的四行提示口径。〔2026-12-20 核·事实：上面这句只记 2026-12-18 当时的候选状态；tool-first-match 已随 1.2.0 r14 于 2026-12-18 晚发布并装入生产 profile，2026-12-20 实测生产 `node_modules\dsh-blackpig-mode` 内有 `tool-first-match.mjs` 8,156 B 且 `blackpig-roster.mjs` 已 import `matchModes`，生产 1.2.0 走本节 grant 闸口径。〕

- **两段式名册**：`blackpig_query({})` 无参只出**全局工具编号索引 + 技能索引 + 必要说明，不再有任何 mode 行**（工具编号仍是 A 规则首现序）。协调者先按活需要挑工具编号。
- **`blackpig_query({match:{tools:{indices|names},skills?,task}})`**：纯匹配、不派活、不改状态；由新模块 `tool-first-match.mjs` 的 `matchModes()` 对一份结构化快照求**全部**覆盖所需工具的最小模式（返回 `mode-xxxxxxxx` 短码全集 + `matchFingerprint`）。并列全返回由模型任选；无覆盖则明确报缺哪个工具、建议拆活或问用户，绝不从记忆里挑。技能要 `modelInvocable` 且该模式实测工具面含 `skill` 才算可加载。
- **派活 grant 闸**：`blackpig_subagent_preset` 每次派活（含首次、含 reuseId）都必须带 `{match, matchFingerprint}`，且 match 的 `task` 等于本次 `task`；grant 绑定 session + task + need + 名册指纹 + 启动 bootId，15 分钟过期、重启失效、名册漂移/需求变更即拒。无 grant / 跨任务 / 非最小模式 / 未知工具编号一律显式拒（对应 `match-required` / `match-task-mismatch` / `match-preset-not-minimal` / `unknown-index` 等），拒绝时**零派活**。`task <slug> CLOSE` 是关账不是派活，不受此闸。
- **漏选重配**：工人报告缺某工具时，让它点名该工具，把它加入 match 重新匹配拿新 fingerprint，绝不让它临场自造能力；旧 grant 因 need 变化被 `match-need-changed` 拒。
- **离线验收（2026-12-18，合并包，真离线宿主 + 假 provider + 三变量隔离）**：`_bp-vhome\bp-probe\run-tool-first-20261218.cmd <port> [suffix]` + `overlay-tool-first-20261218.yml` + `probe-tool-first-20261218.mjs`，最终 r4（port 59183）`tool-first-result.json` `pass=true / 19/19`：无参名册无 mode 行、glob/grep/pwsh/read 唯一最小匹配到 15 项 worker、无 grant/跨任务/非最小/未知编号拒绝且零派活、真派活启动 blackpig-worker + CLOSE 不派活、咨询结项回归。静态 `tests/run-cases-v2.mjs` 10/10。**离线实测发现并修复一个真 bug**：`queryAnswer` 的 match 分支原把 `matchModes` 全字段摊进工具返回值，宿主按 `additionalProperties:false` 报 `INVALID_TOOL_OUTPUT`；改为只回 schema 声明的 `ok/message/reason/nextAction`，指纹与模式码都在 message 正文。`verify.ps1 -Profile livetest -StrictSizes` FAIL 0 / WARN 0 / exit 0（roster 243,530 B、tool-first-match 8,309 B、task-list 105,006 B）。部署补丁 `_tmp\tool-first-match-20261218\tool-first-full.patch`（37,589 B / sha256 `BE00BF51…FBCFE`）+ 离线修复在 livetest 副本。〔2026-12-18 新建〕
- 未覆盖：真 provider / 付费 / GUI 点击 / 多端；未验证新匹配对所有存量调用点与复用路径的穷尽兼容（本轮覆盖 query 四模式、dispatch 主路径、CLOSE、reuse 拒绝路径，静态 10 类）。**未部署**。
- **CMD 打开本地文件夹只读免登记（2026-12-18 设计核对，未实现）**：用户确认 PowerShell 与 CMD 打开**已有文件夹**也希望免手工 `blackpig_scope`，但严格限定为「可信资源管理器打开单个已验证的本地普通目录」，不放宽到打开文件 / URL / 快捷方式 / 启动任意程序 / 通用 `Invoke-Item` / `Start-Process`。`dir` 无参仅列当前目录、`CD` 无参仅显示当前目录（本地 `help dir` / `help cd`：`DIR [drive:][path][filename]`、`CD [drive:][path]` 无参显示、`CHDIR [..]`）；`cd <path>` 只改**本进程**当前目录、不落盘，不占目录锁；`tree`（`help tree`：`TREE [drive:][path] [/F] [/A]`）只列目录结构；`ver` 只显示版本（`help ver`）。与之相对，`explorer <dir>` / `start <dir>` 会**启动 GUI 窗口**（`explorer.exe` 打开文件夹 / `start` 用 shell 关联程序打开），属「打开窗口」动作，设计上只允许打开**单个已验证存在的本地普通目录**、不打开文件或 URL、不启动任意程序；不实际弹窗、不改 scope、不部署。两条 shell 的正例：`cmd /c dir`、无参 `cd`、`cd C:\repo\src` 后 `dir`、`tree C:\repo\src /A`、`ver`；PowerShell `Get-ChildItem C:\repo\src`、`Set-Location C:\repo\src`（仅本进程）；打开文件夹例外仅 `explorer.exe C:\repo\src` / PowerShell `Invoke-Item C:\repo\src` 且目标经 `blackpig_file_info` 验证为普通目录、非快捷方式/文件/URL。局限：本环境无法实际弹窗验证，`start /?` / `explorer /?` 在沙箱取不到帮助；仅按本地 `help` 与微软文档语义设计，未实现、未改守卫、未跑窗口，全部离线设计。
- **提示修订（2026-12-18 用户批准，仅离线）**：`cordis.patch.yml` 选人段改为「首次派活前无参 `blackpig_query()` 取工具/技能索引；上下文中索引仍有效则复用、丢失/失效重查；纯讨论不查不 match；每次派活（含复用）按实际所需工具与技能 match，全部并列最小任选，派活带 preset + 相同 match + matchFingerprint；无匹配调拆或问用户；漏选报确切缺项补选重配」。环境变更授权句从选人段移出，归入独立权限段「Money and confusion go to the user」，不放宽授权、不重复。`blackpig-roster.mjs` 的无参 query 说明精简为「返回全局工具与技能索引、首次派活或索引丢失/失效时用」，保留参数事实、优先级与碰盘锚点。离线 r5（port 59184）19/19 PASS，并从真会话文件确认修订后提示串已注入（3 个新串各命中 1 次）。字节：roster 243,642（原 243,530）、cordis 52,583（原 52,353）、verify 113,558；merged.patch.diff 63,922 B / 30 hunks / 6 文件。**未部署/未发布/未重启生产**。〔2026-12-18 改·事实〕〔2026-12-27 注·已被 1.2.11 首回合自动注入取代：协调者首回合名册由 `systemPrompt.context` + `agent/pre-step` + `refreshContext` → runtime-context 自动注入（每回合恰好 1 份），不再要求首次派活前无参 `blackpig_query()`；见下条〕
- **q13 精简短稿与离线验收（2026-12-18 用户已批准，接续 r7，不回滚长稿）**：选人段（`cordis.patch.yml` L74）保留 r5 全部口径并压缩为「首次派活前无参 `blackpig_query()` 取工具/技能索引；上下文中有效索引复用、丢失/失效重查；纯讨论不查不 match；每次派活（含复用）按实际所需工具与技能 match（`tools:{indices:[...]}`、`skills:{indices:[...]}`，无需技能时省略 skills），带 preset + 相同 match + `matchFingerprint`；无匹配调拆或问用户；漏选报确切缺项补选重配」。环境变更授权句独立在权限段 L84「Money and confusion go to the user」，不在选人段、不重复。`blackpig-roster.mjs` L4523 为 `skills?:{indices|names}`，L4524 保留无参短稿「Global tool and skill index. Use before first dispatch or when lost or stale.」。UTF-8 字节（trim/拼接口径）：选人段修订前 1323 → r5 长稿 1330 → q13 1301；无参 query 说明修订前 1933（含尾 LF；去掉尾 LF 1932）→ r5 2044 → q13 1899；权限段单列 286 → 509（raw 300→523）。r7（port 59186）`pass=false / 19/20`：唯一失败 M5.1 是探针旧版 L173 在重配 A 后仍传旧 `fp`，应传重配回执的 `reFp`。探针已修：M5.1 用 `reFp`；保留并显式断言负例 M2.5a/M2.5b（先 A 工具匹配、再技能 B 匹配，旧 A 派活被 `match-task-mismatch` 拒且零派活）；M2.5 收紧为真实 `skills:{indices:[...]}` 最小模式+指纹；M3.1 恢复 `match-need-changed`、M4.2 恢复 `match-preset-not-minimal`；M5.0c 断言同一 `tools:{indices:[...]}+task`。r8（port 59188）`pass=true / 27/27`，真派活启动 `blackpig-worker`（child `c53c63ab-344e-4e1b-83b0-37cb50b3a15e`），CLOSE 不派活，咨询回归通过；真会话 `system/message` 确认 L74/L84 与 roster 新串各命中 1 次、权限句只在 L84。`verify.ps1` 删去误放在 roster 断言里的 `skills:{indices:[<skill indices needed>]}`（该串只在 cordis，已由 persona needle 覆盖）并恢复 UTF-8 BOM；`verify.ps1 -Profile livetest -StrictSizes` FAIL 0 / WARN 0 / exit 0（26 文件；roster 243,497、cordis 52,554、verify 113,693、task-list 105,006、tool-first-match 8,309、package.json 1,493）。审阅包六文件与 livetest 逐字节一致（sha256 见台账），`merged.patch.diff` 64,090 B / sha256 `b07a0aef…e5265` / 31 hunks / 6 文件。**未部署 / 未发布 / 未重启生产**；真实 provider / 付费 / GUI 未验。〔2026-12-18 改·事实〕
- **q14 二轮压缩（2026-12-18，用户已批准，仅离线）**：三段实际压缩：选人段（`cordis.patch.yml` L74）920 B（q13 1301，−381）；query 工具说明（`blackpig-roster.mjs` L4521-4532 拼接）952 B（q13 1899，−947）；权限段（L84）328 B（q13 509，−181）；合计 **2200 B**（q13 3709，−1509；修订前 3541，−1341）。语义保留：首次派活无参 `blackpig_query()` 取编号工具/技能索引；有效复用、丢失/失效重查；纯讨论不查不 match；每次派活（含复用）按需 `tools:{indices:[...]}`+`skills:{indices:[...]}`（无技能省略）+task；单会话仅最近一次 match 有效；紧邻派活；preset+相同 match+`matchFingerprint`；并列最小任选；无匹配调拆或问用户；缺项点名加编号重配；权限段独立保留付费/模式不明/环境变更需明示/结题不编造；query 全部参数分支与优先级 `match → detail → search → near → tool index`、`no arguments`、`near: <absolute path>`、`near: *`、`detail: <id>`、`search: <keyword>`、`reusable-worker-exists`、`[truncated: ...]`、`capture: true`、`64 KB`/`first 32 KB`/`last 4 KB`、`matchFingerprint`、`reuseId` 均保留；已删 `TOOL-FIRST MATCHING` 标签、「What you get depends only…」等重复引导。真宿主假 provider r9（port 59189）`pass=true / 27/27`（原 27 项，未改探针；启动 `blackpig-worker` child `e0a7a679-b81e-4681-b48a-e12b4f0e23a2`，CLOSE 不派活）；实际出站注入逐串比对 `exact={selection:true,permission:true,query:true}`，注入 920/328/952 = 2200 B，旧串命中 0、新锚点各 ≥1（r9 `prompt-hits.json`）。`verify.ps1` 断言同步：persona needle 增 9 至 23 全中（含 `skills:{indices:[...]}`、`Pure discussion: no index, no match.`、`Only this session's latest match is valid`、`paid retry needs a second confirmation` 等），roster 断言改新 no-arg 串并补 near/detail/search/precedence/`reusable-worker-exists`/`[truncated: ...]`/`capture: true`/matchFingerprint/reuseId；字节表 roster 242,538；BOM 保留、PS7/PS5.1 Parser 0 errors；StrictSizes FAIL 0 / WARN 0 / exit 0（26 文件；roster 242,538、cordis 51,992、verify 114,362、task-list 105,006、tool-first-match 8,309、package.json 1,493）。审阅包六文件与 livetest 逐字节一致，`merged.patch.diff` 64,661 B / sha256 `d530c7c0…500e` / 31 hunks / 6 文件。其余未授权项未改：动态无参回执（`blackpig-roster.mjs` L1153-1160，621 B）仍含旧 `match:{tools:[<indices>],skills?:[<s-indices>]}` 数组式提示且与选人段重复；匹配回执（L3084-3087，样例 366 B）重复派活提示；query 参数 descriptions（match/near/detail/search/task 合计约 974 B）与 `blackpig_subagent_preset` 的 match/matchFingerprint 参数（366 B）与工具说明/选人段重复；人格其余段（除选人/权限外 8 段，L72 末句等）无完全重复，未改。**未部署/未发布/未重启生产**；真实 provider/付费/GUI 未验。〔2026-12-18 改·事实〕
- **q15 四处去重/纠错（2026-12-18，用户已批准，仅离线）**：在 q14 之上：① 无参引导（`blackpig-roster.mjs` L1156-1160）删去错误的数组式旧例（缺 task），改为真实嵌套结构 `{tools:{indices:[...]},skills:{indices:[...]},task:"<slug>"}`（task 必填），保留并列任选/无匹配调拆或问用户/缺工具重配，加入「仅本会话最近一次 match 有效、派活需其 matchFingerprint」；该段文本 446→450 B（+4），同输入无参回执 6340→6344 B（+4；实际 `receipts.noArg` 6344 B）。② 成功回执（`:3083-3087`）去重复：唯一回执 366→319 B（−47）、并列行 74→61（−13）、模板 513→453（−60）；实际回执整串与模板展开逐字相等（319 B）。③ query 参数说明（`:4541,4547,4552,4557,4562`）旧 989→904 B（−85：near 309→278、detail 276→263、search 110→98、match 208→184、task 86→81）；④ 派活 `match`/`matchFingerprint`（`:4484,4494`）366→331 B（−35）。常驻源码 roster 242,538→242,363 B（−175）。全部参数事实/机器锚点/占位符顺序保留（`{tools,skills?,task}`、`mode-xxxxxxxx`、`matchFingerprint`、`reusable-worker-exists`、`[truncated: ...]`、`capture: true`、64/32/4 KB、`ctx >= 65%`、`seq / type / time / snippet`、`at most 10 hits`、`childSessionId`、`id8`、`DIRECT child`、`grandchildren`、`task`）。真宿主假 provider 三变量隔离 r10（port 59190，原 27 项）`pass=true / 27/27`，启动 blackpig-worker child `4cdbe4bb-8494-48d2-8019-1bc9bd4f7b5a`、CLOSE 不派活；实际出站注入与旧错例/旧长串逐项校验通过；`verify.ps1` 同步断言（persona 23 全中；roster 增 q15 正向锚点与 11 条旧串反断言；字节表 roster 242363；BOM 保留、PS7/PS5.1 Parser 0）；StrictSizes FAIL0/WARN0/exit0（26 文件；verify 117,082）。审阅包六文件同 sha，`merged.patch.diff` 69,072 B / sha256 `d0278a8f…151cdc` / 31 hunks / 6 文件。审阅件（交付目录外同级）：`_tmp\bp-consultation-20261218\q15-review-20261218.md`（28,234 B；r8→r9 三段与 r9→q15 四组逐项英文+中文对照）。**未部署/未发布/未重启生产**；真实 provider/付费/GUI 未验。〔2026-12-18 改·事实〕
- **q16 无参引导两句替换（2026-12-18，用户已批准，仅离线）**：仅将 q15/r10 无参 query 引导（`blackpig-roster.mjs` L1156）替换为用户批准的两句英文「Select the required tool and skill indices, then call `match` for the smallest available mode. Only the latest match in this session is valid.」（中文「选择所需工具和技能编号，调用 match 获取最小可用模式。仅最近一次匹配有效。」）；调用格式交给参数定义，删旧示例及重复引导；保留 `Tool roster` 列表行、`Global tool index`/`Skill index`、工具/技能编号表、`mode-xxxxxxxx` 等机器标记、空白分隔、行为与权限；成功 match 回执 319 B 逐字未变。字节：旧引导 450 B（回执内 454 B）→ 新 142 B，文本 −308 B、回执内 −312 B；同输入完整无参回执 6344→6032 B（−312），替换回旧引导后与 r10 完整回执逐字相等（仅引导变化），去掉引导后的其余部分相等；新引导命中 1，旧 q15 引导/旧 q14 数组错例等 6 条旧串命中全 0。`verify.ps1` 同步：字节表 roster 242,363→242,018；去掉旧引导 3 条 needle（`Pick mode by TOOLS…`、旧 schema 行、`Only this session's latest match…`），新增两句 needle 与旧引导 5 条反断言；persona 23 全中；BOM 保留、PS7/PS5.1 Parser 0；StrictSizes FAIL0/WARN0/exit0（26 文件；roster 242,018、cordis 51,992、verify 117,524、task-list 105,006、tool-first 8,309、package 1,493）；r11（port 59191）原 27 项 `pass=true / 27/27`，启动 blackpig-worker child `e4b813c8-6eee-4155-94cb-046ff7398d88`，CLOSE 不派活；六文件 sha 一致；`merged.patch.diff` 69,172 B / sha256 `80b0f3ae…1f9da` / 31 hunks / 6 文件。审阅件（交付目录外同级）：`_tmp\bp-consultation-20261218\q16-review-20261218.md`（5,076 B；r10→q16 引导对照与中文译文）。**未部署/未发布/未重启生产**；真实 provider/付费/GUI 未验。〔2026-12-18 改·事实〕
- **q19 五处精简短稿 + task/tool 出站核查（2026-12-18，用户已批准，仅离线 r12）**：在 q16/r11 之上：① 实际出站捕获（`probe-q19-20261219.mjs`，假 provider + 真离线宿主，port 59193；`q19-result.json pass=true/4/4`；exp1/2/3 共 22 个 root 请求 = 7/11/4）确认：detail:false 的 task-list 回执隐藏未变已结项且带 hidden hint（update false 224 B/1 条目行 vs true 317 B/3 条目行；new false 339 B/1 vs true 503 B/3，合成问题约 65 B）；完整重复未发生——工人先发 `send_message` 全文时 `subagent-settled` 通知省略结束正文（A 通知 168 B、`fullReportInBoth=false`；B 新结论也随结束正文被省略、root 未收到；C 未发消息时通知 287 B 含全文），保留未发送兜底、不加去重；连续步骤 runtime 快照是替换（4/4 请求各 1 条 944 B、hash 相同）而非重复，但 `[TASK-LIST-STATE]` 173 B 固定说明 4/4 逐字重复，属硬闸/压缩恢复锚点，保留不改。② 五处精简：task-list consultation 总说明（`blackpig-task-list.mjs:1463` 删 367 B，仅留 `:1506` 参数说明）；`subtalk.mjs:618` 删 brief 契约重复句（保留 OUT 证据形式）；`blackpig-roster.mjs:4446-4448` question 参数删结项阻塞重复 209 B；`:4421` prompt 缺项重配缩为“要求工人点名确切工具”；`:4517` query 匹配行为重复删 96 B；`blackpig-task-list.mjs:1981-1983` question-workers-pending 拒绝句去重保留强提醒。③ 旧数组例修正：`tool-first-match.mjs:168` 与 `blackpig-roster.mjs:3360` nextAction 改 `{tools:{indices:[...]},task:"<slug>"}`；其他短数组例扫描仅此两处。字节：roster 242,018→241,408（−610，含 near 兼容 −142）、task-list 105,006→104,528（−478）、subtalk 67,217→66,996（−221）、tool-first-match 8,309→8,333（+24）、verify 117,524→121,475（+3,951，断言/BOM 非上下文）；cordis 51,992、package 1,493 未变。验收：`dsh-verify.ps1` 基线 PASS/exit 0（entries 277、not-found 0、stable 20.08s，临时 tree 回收）；r12 原 27 项 `pass=true/27/27`（port 59192，启动 `blackpig-worker` child `079414c3…`，CLOSE 不派活）；`verify.ps1 -Profile livetest -StrictSizes` FAIL0/WARN0/exit0（26 文件；roster 241,408、tool-first 8,333、task-list 104,528、subtalk 66,996、verify 121,475；BOM 保留、PS7/PS5.1 Parser 0；q19 正/反断言）；七文件与 livetest sha 一致，`merged.patch.diff` 79,773 B / sha256 `DCCCCC6E…03B898` / 35 hunks / 7 文件；审阅件 `_tmp\bp-consultation-20261218\q19-review-20261219.md`。**未部署/未发布/未重启生产**；真实 provider/付费/GUI 未验；B 的新结论被宿主省略、真实生产 worker 未验为已知限制。 〔2026-12-18 改·事实〕
- **q19 near 兼容修正（2026-12-18，仅离线 r12n，接续 q19/r12）**：生产会话 `session-e9388cea-dfda-4af0-a1ad-98675c7b8c9d` seq 25/41/51/56/61/83/157/162/167 共 9 次传 `{"detail":"","near":"","search":""}` 得 `near-required`；修正为：仅在无有效 detail/search/match 时，省略/null/空串/全空白 near 等价无参工具索引；`near:*` 仍工人列表；非法非空相对路径与数字/数组等错误类型仍拒且不转索引；`match` 优先级不变。`blackpig-roster.mjs` 的 near 描述改 Optional（368 B、schema required []）；`QUERY_NEAR_REQUIRED_MESSAGE` 改为 `near must be an absolute path or "*"; omit near (or pass an empty string) for the global tool/skill index. Nothing was listed.`；`verify.ps1` 加 nearBlank 逻辑与旧串反断言。r12n：q19-near 10/10（原始三空实参 6032 B 与无参逐字相等；空白 near 同；`near:*` 284 B 不同；相对/数字/数组均 148 B 近错；match 319 B 优先并真派活 `blackpig-worker` child `b99ad046…`）；原 27 项 27/27（child `2c2e5d69…`）；q19 4/4；StrictSizes FAIL0/WARN0/exit0（roster 241,408、verify 121,475）；dsh-verify PASS/exit0（stable 20.019s，临时 tree 回收）；7 文件 sha 一致；`merged.patch.diff` 79,773 B/sha256 `DCCCCC6E…03B898`/35 hunks/7 文件。**未部署/未发布/未重启**；真实 provider/GUI 未验。 〔2026-12-18 改·事实〕
- **q20 只读 shell 命令免票 + 工人 scope 提示（2026-12-18，r14 发布版；原 r13 查看器白名单/目录打开例外已撤销）**：① 新模块 `blackpig-read-command.mjs`（41,293 B，纯静态解析、不读文件系统、不执行命令）与 `blackpig-file-guard.mjs` 补丁（206,274→215,747 B）：`SCOPE_EXEMPT` 新增 6 项已核只读工具 `cordis_inspect`/`list_subagent_models`/`schedule_list`/`schedule_view`/`video_help`/`video_danmaku`（39→45；`video_probe`/`video_locate` 不进表）；pwsh/cmd 仍**不进**工具级豁免表，只在 `takeScopeDeclaration` 之前做逐命令判定：仅当整条命令确证只读（PowerShell 白名单只读 cmdlet/别名、CMD 内部只读内建、静态本地路径、单条只读管道）且平台为已验 `win32` 时 `exempt`；动态（`$`/反引号/`%`/`!`/`^`）、重定向、混合 `;`/`&`/`&&`、括号/脚本块、未知命令/参数/缩写、后台、提权、UNC/设备/ADS/provider、symlink 目标、多段非只读管道一律 `shadow`（记录后继续走原票闸）或 `none`（明确写命令，走原票闸）；**按名称解析的外部 CMD 程序（`where/find/findstr/...`，`cmd-external-not-exempt`）、嵌套 shell（`cmd`/`powershell`，`nested-shell-not-allowed`）、查看器与目录打开/启动（`Invoke-Item`/`explorer`/`start`，`launch-not-exempt`）一律 `shadow` 回原闸，不再有白名单/免票例外**（r14 撤销 r13 的 `parseTrustedViewers`/`DSH_BLACKPIG_TRUSTED_VIEWERS`/`node:fs` 接线）。安全只读命令不消耗票、不占目录锁；影子统计 `readCommandShadowed`/`readCommandShadowLogs`/`readCommandShadowReasons`（≤16 条、不记命令全文），写锁/审批/既有声明不变。② 用户批准三项：仅对确证黑猪树且工具面含 `blackpig_scope` 的工人，在 agent 自己的 scope 注册 pwsh 影子定义（描述开头加 `Before the first non-exempt shell command in this turn, call blackpig_scope first: readOnly:true for reads, paths or dirs for writes; re-declare on a new turn. `，execute/参数照抄原定义）并注册独立 runtime-context 开场提示快照（order 1015，`Shell check: before using pwsh, call blackpig_scope first - see the pwsh tool description.`）；普通会话/根协调者不注入；复用（follow-up turn）仍各出现 1 次、不重复。`scopeRequiredMessage` 缩短为 `cannot run "<tool>": no blackpig_scope declaration. Declare first: read -> blackpig_scope({readOnly: true}); write -> blackpig_scope({paths: ["C:/work/out.txt"]}) or blackpig_scope({dirs: ["C:/work"]}) (absolute local paths; uses: N caps calls; this turn only). Do not retry this call unchanged - declare first.`（保留命令占位与错误码 `scope-required`，给正确示例并明确不要原样重试）。`readOnly` 违规提示在宿主冻结结果对象时改由 `tools/post-execute` 的 accept decision 回传同一句 `[READONLY-VIOLATED]`（未放宽任何判定）；下游异常释放把 pre-execute 放行分支的 `return next()` 改为 `return await next()`（否则异步下游拒绝不会进入 catch），r13 S15 实测抛错时 claim/active 仍持有、下一个 pre-step 已清空且目标文件未生成。③ 验收（假 provider + 真离线 livetest，三 HOME 隔离，不部署/不重启/不改宿主安装文件，`app.asar` 244,857,701 B mtime 2026-12-17 未变）：`dsh-verify.ps1` 基线 PASS/exit 0（entries 277、not-found 0、stable 20.251s、临时 tree 回收 5684 文件/751 目录）；q20 真宿主 27/27（port 59206：只读 pwsh/受限管道/六项工具/目录打开仅分类不弹窗/写入·混合·未知·查看器·动态回退/票不消耗/多票歧义/readOnly 报警/下游异常释放/拒绝后声明重试成功/首请求 pwsh 描述前缀与开场提示各 1 次/复用不重复/普通会话 0/宿主安装未改）；原 tool-first 27/27（port 59207）、q19 4/4（port 59208）、q19-near 10/10（port 59209）；独立回归 204/204（199 原 + 5 新增）；`verify.ps1 -Profile livetest -StrictSizes` FAIL0/WARN0/exit0（27 文件；guard 216,064、read-command 47,330、package 1,527、verify 126,800、roster 241,408、task-list 104,528、subtalk 66,996、tool-first 8,333、cordis 51,992；BOM 保留、PS7/PS5.1 Parser 0）；9 文件与 livetest sha 一致；`merged.patch.diff` 704,327 B / sha256 `288A08E7…BF1465` / 38 hunks / 9 文件（相对生产含 r12n）；审阅件 `_tmp\bp-consultation-20261218\q20-review-20261218.md`。**未部署/未发布/未重启生产**；真实 provider/付费/GUI 未验；Linux/macOS 只影子、PS5.1 与 CMD 外部工具 PATH 劫持/OS 缓存副作用未验；正例目录打开只做静态分类、未实际弹窗。 〔2026-12-18 改·事实〕 〔2026-12-18 r14 发布更正：上面 r13 的查看器白名单/目录打开免票与旧字节为历史；r14 撤销该例外后已同版本发布 v1.2.0：main `30b7377`、annotated tag object `58f0c960…`、asset 675,516 B / sha256 `39e8f34e…`、sha512 `sha512-vxO/LLDN…Snhw==`；离线回归 206/206、q20 27/27（59210/59214）、tool-first 27/27（59211/59215）、q19 4/4（59212/59216）、q19-near 10/10（59213/59217）、`verify.ps1 -Profile livetest -StrictSizes` FAIL0/WARN0/exit0（roster 236,834、tool-first 8,156、package 1,464、cordis 51,367、check.ps1 28,022、verify 127,616、guard 215,747、read-command 41,293）；生产已装回（27 文件 vs tgz bad=0、deps=19/bundles=19、spec v1.2.0 URL、lock integrity `sha512-vxO/LLDN…`、包内 strict FAIL0/WARN0/exit0、dsh-verify PASS entries 277），**DSH 未重启**；证据 `_tmp\bp-r13-release-20261218\evidence\release-r14-summary.json`、`_bp-vhome\evidence\_tool-first-20261218\r14\`、`r14b\`。〕
- **1.2.1 调度升级给回执加档位短提示、选人段加派活参数口径（2026-12-20 已发布 v1.2.1，装入 desktop profile 并 19:50 重启）**：`blackpig_query` 的 match 回执尾部多一行 `Dispatch model (actual for a new worker): model <provider>/<model>; efforts=<id|id|…>; current=<id|default>`（无档模型显示 `efforts=none (omit reasoning_effort)`）；`blackpig_query` 的 near 结果里每个 worker 行、以及派活复用闸拒绝里的候选 worker 行各带同形 `efforts=…; current=…` 短提示，取不到目录时不显示该段。短提示只用于挑 `reasoning_effort`，不做校验、不改 grant 闸与 match 判据。选人段（人格）在既有 match 口径后追加：本次派活要选真实档位（多档真实派活必选真实 id、单档可省、无档省略；用户模型路由保留；思考深度与汇报长度不绑定）与 `report_mode`（`brief` / `evidence` / `full` / `delta`，每次真实派活必填），并加「信息不足先派最小摸底、够拆即停 / 合并重叠上下文 / 每条 brief 写 STOP 条件 / 忙碌同任务补充与 CLOSE 例外」；人格仍 10 段、23 条 needle 未减。参数必填口径、拒绝码与模型覆盖关系现查《黑猪六条派活硬闸》的「2026-12-20 1.2.1 调度升级」节与《黑猪名册与派活硬判据》的「跨供应商子代理模型覆盖」节；口径来自已发布 1.2.1 源码（main `a3f4a697…`；`blackpig-roster.mjs` / `subtalk.mjs` / `cordis.patch.yml`）；真实宿主 + 假 provider 端到端 100/100 PASS（`_tmp\dsh-verify\runs\20261220-180758-12636-7718f936\bp-accept-schedule\run-20261220-190815\schedule-summary.json`）、包内 `verify.ps1 -Profile verify -StrictSizes` FAIL0/WARN0/exit0、`dsh-verify` 278 项 PASS/exit0 基线未改；未测真实模型效果。 〔2026-12-20 改·事实〕

- **1.2.2 给短提示加 `ceiling=`、会话面板入口与超时文案改口径（2026-12-21 定稿；当日按发布纪律发布、装入 desktop 并重启验证）**：`blackpig_query` 的 model 短提示（match 回执尾行、near 结果里每个 worker 行、复用闸拒绝里的候选行）在 `efforts=…; current=…` 后追加 `; ceiling=<effort> (the user's cap for child reasoning strength - do not pass an effort above it)`，只在用户面板给根会话选了带 `reasoningEffort` 的覆盖时出现，没选上限逐字不变；短提示只提示，不校验，校验在 `blackpig-effort-ceiling.mjs`（三个入口见《黑猪名册与派活硬判据》的「子代理思考强度硬上限与显式关闭」）。`blackpig_subagent_preset` / `blackpig_send_to_subagent` 工具面新增布尔 `close`（只认结构化 `close: true`，完整口径见《黑猪六条派活硬闸》§七）；`UNCLOSED:` 提示行改为 `close: true, task: "<slug>"`。会话面板（`client.js`）摘要改六项计数（未结 / 进行中任务 / 运行中 worker / 超时标记 worker / 已完成 / 已放弃，`panelSummaryOf` 一份统计）、超时不再伪装成失败或已停止、worker 行加「打开会话」按钮走宿主 `uiWorkspace.openSession`；`data-*` 诊断属性新增 `data-unresolved-count` / `data-answered-count` / `data-dropped-count` / `data-timeout-workers`；原始请求仍不渲染。问题 worker 超时扫描定时器归 `blackpig-task-list.mjs` 单槽（`ensureQuestionTimeoutSweep`），`answered` 闸门前同步扫描，超时文案为「the deadline passed; the worker is not stopped and may still be running」；重启后 `recoverTaskListFromLedger` 从派活台账最小恢复未过期未回报 worker；派活台账 50 条上限先淘汰已回报记录、仍 open 的被淘汰 slug 具名进 warn 与回执（不静默丢弃）。旧探针 `probe-schedule-host.mjs` / `probe-ledger-fix.mjs` / `probe-tool-first-20261218.mjs` 的正文 CLOSE 用例已改 `close: true`；新探针 `probe-wave2-inproc-20261221.mjs`（ceiling / 关闭入参 / 淘汰 / 恢复 / 超时扫描）。**2026-12-21 已发布并装入生产**：commit 3f1c2b7a3ce8bf3b369a6a88a5d783dc977caf63（main）；annotated tag v1.2.2（tag object 1a2a6338092109b5914b23649e74c61a2335d199）；GitHub Release v1.2.2 asset `dsh-blackpig-mode-1.2.2.tgz` 696,256 B / sha256 `7ede48448fdb927eb06193610852fccfca9a7bd8f1349c5ad1282c101bca362a`；npm `latest=1.2.2`（time `2026-12-20T18:33:03.099Z`，tarball 693,440 B / sha256 `2abd716c701af93d48b0ac40f7e3e2fdca178d547e2098d3654cceb78f5c12c5`，SRI 与 `dist.integrity` 一致）；desktop 用 npm 源重装 29 文件 / 2,060,192 B 且与线上 tarball 解包 29/29 相同；2026-12-21 02:40 `dsh-restart.ps1 -Force` 后新主 13760 / 新 host 37796、Web GUI 54459；离线 E2E 361/361 与生产只读 UI 15/15 已验（详见《黑猪改动发布纪律》「2026-12-21 凌晨 dsh-blackpig-mode 1.2.2 发布回执」与 `_tmp\bp-panel-release-20261220\release-122-20261221\STATE.md`）。 〔2026-12-21 核·事实〕

- **1.2.3 工具优先匹配三处修正（`sNN` 标签 / 未知名字具名 / need 规范化；2026-12-22 已发布并装入 desktop profile，用户 2026-12-22 重启后 live 验证通过）**：① `skills:{indices:["s01"]}` 与整数 `1` 同义：`tool-first-match.mjs` 的 `resolveNeed` / `indexMap` 共用 `parseIndex`（字符串先 `trim()` 再 `replace(/^s/i,'')` 后 `Number`，L37），`blackpig-roster.mjs` 两处 `match` schema 的 `indices.items` 放宽为 `anyOf:[{type:'integer',minimum:1},{type:'string',pattern:'^[sS]?[0-9]+$'}]`（L5457/5458 与 L5530/5531；仍是合法 JSON Schema、`additionalProperties:false` 未动；真宿主实测接受 `"s01"` 并选到同一 `mode-bf50ab02`）。② 未知名字不再静默进 `no-mode-covers`：`resolveNeed` 的 `names` 分支按小写反向查索引，查不到进 `unknownNames`（保留原字符串），`matchModes` 返回 `unknownToolNames` / `unknownSkillNames`（L166），`formatMatchReceipt` 失败回执新增 `Unknown tools:` / `Unknown skills:` 行并说明大小写不敏感、须与索引一致、可传整数或 `sNN`、先无参 `blackpig_query` 再选（L3656-3670）；真宿主 `tools:{names:["nosuchtool"]}` 回执含 `Unknown tools: name "nosuchtool"` 且拒为 `unknown-index`，`names:["GLOB",...]` 仍正常匹配。③ need 规范化：新增导出 `canonicalNeed(need)`（固定键序、indices 整数排序去重、`1` 与 `"s01"` 等价、names 小写去重、忽略空容器与 `task`，L68）；`createGrant`（L214）与 `verifyGrant`（L228）共用；等价写法（键序 / indices 顺序不同、`s01` 字符串、空 `skills:{}`）真宿主派活成功启动 `blackpig-worker`，grant 存在但派活不带 `match` 仍 `match-need-changed`（旧探针 M3.1 + 新探针 M3.1 双证），跨任务仍 `match-task-mismatch`。人格选人段（`cordis.patch.yml` L74）补一句 `[s01]` 可传整数 `1` 或字符串 `"s01"`、`names` 大小写不敏感、写错会 `unknown-index` 列出原名。**离线验证**：`_bp-vhome` 三 HOME 隔离 + livetest 换入 29 文件候选；`verify.ps1 -Profile livetest -StrictSizes` **FAIL 0 / WARN 0 / exit 0**（roster 286,885 / tool-first-match 10,204 / cordis 54,579 / package.json 1,651 / verify 149,799 / CHANGELOG 167,215；字节表仍 29 项、files[] 仍 28 项）；模块级 19/19 PASS（`_bp-vhome\bp-probe\probe-tool-first-123-module-20261221.mjs`）、真宿主 1.2.3 探针 18/18 PASS（`probe-tool-first-123-20261221.mjs`，port 59262）、旧 `run-tool-first-20261218.cmd` M3.1 `match-need-changed` PASS（该探针其余 4 项为未跟上 1.2.1 `report_mode` 与 1.2.2 `basis`/`reason` 的既有漂移，与 1.2.3 无关）。 **发布与装入回执（2026-12-22 00:19–00:31 +08，未重启 DSH）**：main commit **`9ba3cd08ffd934974e4be379b6673de270096a93`**（`feat(blackpig): release 1.2.3 tool-first match s-label/unknown-name/canonical-need fixes`，7 文件 +138/−27，`git push origin main` 快进 `3f1c2b7..9ba3cd0`，工作树干净）；annotated tag `v1.2.3` tag object **`438df46af2d8805d125937af53a560329b316048`** → 该 commit（`git cat-file -t v1.2.3`=tag）；GitHub Release **https://github.com/tianmingtianming/dsh-blackpig-mode/releases/tag/v1.2.3**（id 491500407，非 draft/prerelease），资产 `dsh-blackpig-mode-1.2.3.tgz` **699,685 B / digest `sha256:b8af769de2fc1c1f6d2dffc333ae0ef4d1bd8fd5bc47518f40b6fad855d3f8c8`** == 本地 tgz（干净 `git archive HEAD` 生成 29 文件 staging、连打两次同 sha；tar 29 条目全带 `package/`、0 目录条目；解包 29/29 与 staging sha 全同）；npm `dist-tags.latest=**1.2.3**`、`time['1.2.3']=2026-12-21T16:27:27.383Z`、`repository.url=git+https://github.com/tianmingtianming/dsh-blackpig-mode.git`、`engines.dsh=>=0.3.0-rc.1 <0.4.0`、`gitHead=9ba3cd08…`，npm tarball 696,790 B / 29 文件 / 实算 SRI `sha512-Z9taot2MOl+EjN2w0enUoCrqcDr/JlNxbtLY8T9tO2C/deba2u3rfy6MM4Vt0Hh7rBY9Xfw9hftZGaic7CsI6w==` == `dist.integrity`、sha1 `649eb0a192f7f6657cbac6ade205bc55771023bc` == `dist.shasum`、解包 29/29 与 staging 同；desktop 落盘 **1.2.3 / 29 文件 / 2,070,210 B**（`package.json` 1,651 B / `8b732a46…`、`verify.ps1` 149,799 B / `6ddc457b…`、`tool-first-match.mjs` 10,204 B / `2deca25c…`、`cordis.patch.yml` 54,579 B / `c93f7011…`），spec 精确 `1.2.3`、lock integrity = 上述 SRI、与 staging 及 npm 解包逐文件一致（hashDiff 0）；**官方 CLI 首试 `add dsh-blackpig-mode`（不带版本）受 pnpm 24 h 最小发布年龄限制只解析到 1.2.2（exit 0、落盘未变），改 `add dsh-blackpig-mode@1.2.3` exit 0**（CLI 自动在 profile `pnpm-workspace.yaml` 追加 `- dsh-blackpig-mode@1.2.3`）；落盘包 `verify.ps1 -Profile desktop -StrictSizes` **exit 0 / FAIL 0 / WARN 0**；`dsh-verify.ps1` 用官方 `tools\dsh-verify\baseline.json`（entryCount 279、sha `ed5e4d42…8b46`）**PASS / exit 0**（entries 279、not-found 0、bundles skip 0、inactive 0、stable 20.054s，基线未改）。发布装盘时点 DSH 未重启（主 45480 / host 3264、Web GUI 53306）；**用户已于 2026-12-22 重启并 live 验证通过**：Web GUI 53306→**57752**；新会话注入人格已含 1.2.3 新增句 `Skill indices print as [s01]: pass the integer 1 or the string "s01" in skills.indices…`（`cordis.patch.yml` L74）；live `blackpig_query({match:{skills:{indices:["s01"]},task:"bp-query-verify-live"}})` 返回 Minimal mode `mode-fd065cea`；live `blackpig_query({match:{tools:{names:["nosuchtool"]},task:"bp-query-verify-live"}})` 回 `reason: unknown-index`，回执含 `Unknown tools: name "nosuchtool" - not in the current roster.`；规范化 need 同 grant 下换写法 `{"skills":{"indices":[1]},"task":"bp-query-verify-live"}` 派活成功（`Started a "sculta-worker" worker: b79e419d-fa40-4806-b5cb-45fb832e5e5c`，回报 OK）。 〔2026-12-22 改·事实〕

- **1.2.4 宿主 0.3.0-rc.5 公开 API 对齐（2026-12-24 已发布并装入 desktop profile；**2026-12-24 01:13:43 已重启生效**，新 main PID 14068 / host 11384 监听 62859–62861、旧 PID 全 gone；重启后 live 验证：会话 `session-65f6…` seq=1103 `request/header` tools=14 无 `cua_run_code`/`run_code`、seq=1100 system 块#1 人格 9,106 字符含 P7 句、`desktop.log` 启动后 0 error）**：① 工具面读取全部改公开 `tools.getAll(scope)`（rc.5 已删 `schemas()` / `definitions()`，`visible()` / `names()` 是 TS 私有名；`getAll` 抛 `ToolRegistryUnavailableError` 或形状不对 ⇒ 读不到 = `undefined` 不当空集）——`blackpig-roster.mjs` 的 `collectLive` / `near` / `blackpig_query` 索引都走这条，离线真宿主 `blackpig_query({})` 走公开 `getAll` 路径返回名册（I7.1 PASS）。② `guard-v10.mjs` 整段删掉 1.2.0 引入的过滤根（`ROOT_KEEP` / `createFilteredRoot()` / `setRoot()` / `releaseRoot()` / `installCoordinatorRoot()` / `toolRootsOf`），收窄只靠 `restrict({ deny })` + `guard()`，deny 单调累积；rc.5 的 `restrict` 只藏继承层，本 preset agent scope 上注册的 `cua_run_code` 摘不掉，故 `cordis.patch.yml` 新增 `tool-registry-native` 的 `allow` **24 名**，**协调者工具面 14 项 = `allow` 后 16 项 ∩ `restrict` 摘 `subagent` / `subagent_fork` 两层**，restrict 失效回弹 16；`checkGuards()` 返回 `ToolGuardDenial` 对象，判据同时认 string 与 `{reason}`。③ `FsVersion` 当不透明 token 整串比较；`blackpig_file_info` 去 mtime / mtimeMs（rc.5 `FsInfo` 只有 `version` / `type` / `size`）；子代理身份标签改读 `sessionProjections.getProjections(session, ['subagent'])`。④ 面板续派（`reactivateQuestionWorkersForChild`）：只有 `dropped` 永不重开，真挂到该 child 的 `answered` 条目回退成 `checking` 并清 `basis` / `reason`（离线真宿主 I6.4 PASS）；`blackpig_progress_update` 的 `detail` 删重复描述。⑤ 人格 prefix 块 11,009 → 9,106 字符（删 8 句 / 改 3 句，P7 句保留）；包内 `verify.ps1` 现在报「人格 10 段、needle 25 全中、反断言 0、section-mute 已挂载、tool-registry-native allow 24 名（无 run_code / cua_run_code）」。**发布事实**：commit `6b00f96d23a2a0411682d2918c60922e5336bb9e`、annotated tag `v1.2.4`（object `c616b1de…57aac`）、GitHub Release 资产 697,879 B / sha256 `fc457060…93fe`、npm `latest=1.2.4`、desktop 装入 29 文件 / 2,063,316 B。**离线验证**：`verify.ps1 -Profile livetest -StrictSizes` FAIL 0 / WARN 0 / exit 0；离线真宿主终验 **36/38**（`_bp-vhome\evidence\_bp-vhome-verify-20261223\bpv-result.json`，2 个 FAIL 为宿主侧：worker 面少 `load_workspace_dependencies`（**2026-12-24 更正**：生产 worker 工具面里它仍在，由 profile 根层 `dsh-tool-workspace-dependencies` 提供、`preset-tools-cache` 里 worker 15 项含它；离线探针缺它是离线环境条件（`desktop` + `DSH_PRIMARY_RUNTIME`）不满足所致，不是真的没了，离线证据按此标注）、`dsh-file-reference-local` 的 `disposePrompt` TypeError）；官方 `dsh-verify` 装后 278 vs baseline 279 → exit 1，基线未覆盖。**未做**：真实模型调用、1.2.4 上的生产实时面板 / 派活 live 复验（重启后只读 live 已验 tools=14 与人格 9,106 字符，面板 / 派活仍未跑）。 〔2026-12-24 新建〕〔2026-12-24 改·事实〕

- **1.2.5 修 `tool:<name>` guidance 段漏进协调者 system prompt（2026-12-24 已发布并装入 desktop profile；**2026-12-24 01:43:01 重启生效**——新 main PID 17868 / host 32196 监听 49987、旧 14068 / 11384 gone）**：`cordis.patch.yml` 的 `tool-fs` 加 config `read:false / readImage:true / write:false / edit:false`、`tool-fs-search` 挂载行删除、包内 `verify.ps1` 加 5 条断言。**因果**：rc.5 的 `tool:<name>` guidance 段按 `registered()` 渲染（层链 + `restrict`），**不看 root `allow`**；1.2.4 的 preset 级 `tool-registry-native` `allow` 24 名 + guard deny 改从 `getAll` 反推 ⇒ `read` / `write` / `edit` / `apply_patch` / `glob` / `grep` 6 个名字永不进 deny，6 条 guidance 就漏进 system prompt（1.2.3 因这 6 个名字在 `restrict({deny})` 里而没段）。重启后新会话 `session-ed005837` system **5 块**（48 / 9,106 / 401 / 528 / 1,225 字符）、5 个 guidance 探针 0 命中；被恢复的老会话 `session-65f6` 仍用重启前已提交的 8 块（宿主 admission 语义：重启不重建已提交段，compaction 或新会话才清，不属包问题）。**发布事实**：commit `b3709137…`、annotated tag `v1.2.5`（object `2e2f0e8f…`）、GitHub Release 资产 700,715 B / sha256 `9765998a…`、npm `latest=1.2.5`（`time` 2026-12-24 01:39:42 +08）、落盘 29 文件 / 2,071,582 B。 〔2026-12-24 新建〕

- **1.2.7 空 match 回退与 `no-tool-or-skill-selected` nextAction（2026-12-26 已发布 v1.2.7、装入 desktop profile 并 16:05:43/44 重启生效；commit `3404411404282de1a55a625ba3f1caa7efcd2847`，annotated tag `v1.2.7` tag object `55906dbe9485…`，GitHub Release 资产 721,903 B / sha256 `3bbeb65c…f84c`，npm `latest=1.2.7`（`time['1.2.7']=2026-12-26T07:58:48.387Z`、tarball 719,283 B / 30 文件），落盘 1.2.7 / 30 文件 / 2,142,028 B；完整发布 / 验收回执见《黑猪模式插件安装与发布纪律》与记录区《plugins-changelog》2026-12-26 条）**：`blackpig-roster.mjs` 新增 `matchHasSelection`——空 `tools` / `skills`（空数组或只带 `task`、无有效选项）的 match 视为**未提供 match**，按既有优先级 `detail → search → near → 名册` 回退；`tool-first-match.mjs` 的 `no-tool-or-skill-selected` 拒绝回执补 `nextAction`；工具描述 / schema 说明空 match 被忽略、提醒不要发空 `tools` / `skills`。`blackpig_query({})`、无参、`match:null` 仍回名册；有效 match、`unknown-index`、`near`、`search` 行为不变。触发背景：会话 `session-23b01c19` 因模型把 `blackpig_query` 补成空 match（`tools` / `skills` 为空数组）反复返回 `no-tool-or-skill-selected`（19/19 失败、0 次以 `{}` 查询）；1.2.5 / 1.2.6 同路径非回归，根因为模型误用 + 接口对空选择不回退且缺 `nextAction`。验证：`node --check` 23/23、mock 探针 PASS、离线真宿主探针 **20/20 PASS**（自动补全空 match 返回 Global tool index 143 tools、no-tool 0 次、有效 match / unknown / search 回归）；发布前 `verify.ps1 -Profile livetest -StrictSizes` exit 0 / FAIL 0 / WARN 0（离线还原 1.2.5 后同）、发布前 `dsh-verify` PASS / exit 0（entries 279、baseline sha `ed5e4d42…8b46` 未改）；重启后生产 `verify.ps1 -Profile desktop -StrictSizes` exit 0 / FAIL 0 / WARN 0、`dsh-verify` PASS / exit 0（entries 279 未改）、真实会话空 match 调用已返回 Global tool index；内存加载版本未直接读取，行为证据足够。`engines.dsh` 保持 `>=0.3.0-rc.1 <0.4.0`，未纳入 0.4.0 兼容（官方仅 `0.4.0-alpha.1`）。 〔2026-12-26 新建〕

- **1.2.11 首回合名册自动注入与已注入短提示（2026-12-27 实测）**：首回合协调者名册自动注入（`systemPrompt.context` + `agent/pre-step` + `refreshContext` → runtime-context 快照，每回合恰好 1 份，真实名册 3829 字符/101 工具/10 技能）；`blackpig_query` 无参/空 match 已注入时只回 98 字符短提示 `Tool roster is already in your context. Use it there; pass refresh:true to get a fresh full index.`；`refresh:true` 强制全量；空 match 警告新句 `match ignored: no tools/skills selected — using the roster fallback (hint if already in context, full index otherwise)`。〔2026-12-27 改·事实〕
- **1.2.12 预算提醒改造与文案精简（2026-12-27 实测）**：删协调者 80% / 超限快照与 80% 唤醒，仅保留超限短唤醒 `[BUDGET-WAKE] Worker <id8> over limit: <used>/<limit> (over by <over>). Ask for a BUDGET CHECK before adding budget.`；worker checkpoint 加 `If asked for a BUDGET CHECK, answer DONE / CAN-FINISH yes|no / NEED +n / WHY / CUT.`；`budget_add` 自动附 `BUDGET GRANTED: +<n> (limit <newLimit>, <rem> left). Finish only the agreed remaining items; no new scope; deliver the final report before the limit.`；persona 加 `On [BUDGET-WAKE]: send the worker a BUDGET CHECK (DONE / CAN-FINISH yes|no / NEED +n / WHY / CUT); add only up to its justified NEED, and when granting state the must-finish items and what to cut.`；无参 `blackpig_query` 短提示改为 `Roster already in context; refresh:true for a fresh index.`（58 字符，取代 1.2.11 的 98 字符句）；roster 头 / notes 及 task-list / msg-ack / ctx-reminder / file-guard / coverage-gate / crash-reconcile 等文案精简约 1.19k 字符；verify 断言 + 字节表同步。〔2026-12-27 改·事实〕
- **1.2.13 Model pool、删 Dispatch model 与超限唤醒计数（2026-12-27 实测）**：名册新增 `Model pool (for model_index):` 段（动态读 `overrides.json` 的 pool + efforts；3 条：1 `opencode-go/deepseek-v4.1-flash` — 聪明一点 `[efforts: low|medium|high]`；2 `xdpool/hy4flash-free` `[efforts: high]`；3 `xdpool-global/hy4flash-free` `[efforts: high]`；段约 303 字符含标题）；删 match 回执 `Dispatch model (actual for a new worker): …` 整行及全仓残留；`model_index` 描述改为 `1-based index in the Model pool shown in the roster`；超限唤醒计数——单 worker `overLimitCount`（阈值 3）达阈值追加 `Over-limit ×3 on this worker — reconsider your budget estimate, or split/re-scope the brief (or reassign).` 后清零，全局 `overLimitTotal`（阈值 10）追加 `Session over-limit wakes: 10 — reconsider the dispatch strategy and per-worker budget sizing.` 后清零；verify 断言 + 字节表同步。〔2026-12-27 改·事实〕

- **1.2.14/1.2.15 预算唤醒与自动 BUDGET CHECK（2026-12-27 实测）**：1.2.14 wake 去掉 settled 守卫并在 settle（`subagent/end`、`agent/disposed`）路径补发（每周期一次、`budget_add` 重置）；超限且 worker live 时自动发 followup `[BUDGET CHECK] You are over your token limit: <used>/<limit> (over by <over>). Reply to the coordinator now (≤6 lines): DONE / CAN-FINISH yes|no / NEED +n / WHY / CUT.`（每周期一次）；wake 文案带状态 `Auto-sent it a BUDGET CHECK — its reply follows; add only up to its NEED.` 或 `Auto BUDGET CHECK FAILED (<reason>) — ask it yourself.`；无回复报警 `[BUDGET-ALERT] Worker <id8> over limit (<used>/<limit>) but no BUDGET CHECK reply received — review its report, ask it, or decide.`（`budgetCheckPending`，超时 180000ms）；checkpoint 句改 `Over your limit you will be auto-asked for a BUDGET CHECK: answer DONE / CAN-FINISH yes|no / NEED +n / WHY / CUT.`。1.2.14 生产：短命 worker 仍能在协调者下次 idle 收到 wake；自动 BUDGET CHECK 因回调内同步 append 重入（session append cannot reenter…）统一失败，BUDGET-ALERT 对已回信 worker 误报。1.2.15 修：`scheduleCheckAndWake`（setTimeout(0) + pendingCheck 去重 + 发送前重查超限/在线）、`reminderAttempts` + `BUDGET_CHECK_MAX_ATTEMPTS=3` 仅成功置 reminderSent、settle 兜底原因可区分、`noteBudgetCheckReply` 识别 worker 会话 CAN-FINISH/NEED/DONE 回复并清 pending；fix 后重启前已见成功自动发送。20:34:17 重启生效（host pid 15880 / `http://127.0.0.1:21898`）。〔2026-12-27 改·事实〕

- **1.2.16 名册 / 派活 / 预算 / 发言阀门（2026-12-28 实测）**：删 match 门禁与 matchFingerprint，`blackpig_query` 仅 refresh/near/detail/search，`start_task` 直接按 `tools.indices` 选最小模式；`reuse_worker`（childSessionId/id8）复用空闲/已结束 worker 开新任务：在跑→`worker-busy`、有未完成任务→`worker-has-open-task`、复用可省 `tools`/`skills` 并忽略、跳过模式一致闸、`resetWorkerBudget` 重置预算（`addWorkerBudget` 语义不变）；`blackpig_send_to_subagent` 去 `task` 入参，按 worker 当前未完成任务（open/checking）自动判定，无→拒 `task-not-active`（零副作用，提示 `blackpig_start_task({reuse_worker})`），禁用自动换新绑定，`progress_update` 仅 id `q<n>`；需求 R：`blackpig_requirement({text})` 自动 `r<n>`、`start_task` 必填 `requirement: r<n>`（缺→`requirement-required`，无效/已关→拒，无未完成 R→`no-open-requirement`），q 自动编号 `q<n>`（省略 items 自动建条目、回执 `Task q<n> created.`、`task` 不一致→`task-id-mismatch`），面板按 R 分组（text / 状态 / 进度如 2/4、自动刷新、无 R 历史归未归需求、「正在运行（未挂任务）」栏）；模型池勾选 / efforts 按会话：`overrides.json` 新 `poolSelection` map + `set-selection` RPC + `get.sessionPool`，`readRootModelPool(sessionId)` 按会话过滤、无选择回落全局 pool，备注 / 目录仍全局 `pool[]`，roster `Model pool (for model_index)` 与 `start_task` 按会话；预算 effective token（`used = input + cacheWrite + output + round(cacheRead×0.02)`，`CACHE_READ_RATIO=0.02`，文案不显示 cached）、自动 `[BUDGET CHECK]`（超限且 worker live，`setTimeout(0)` 去重、只成功置 `reminderSent`、最多 3 次尝试；成功或 worker not live → 不 wake 不 alert；仅在线发送失败 → `[BUDGET-WAKE] <id8> over limit <used>/<limit>: auto BUDGET CHECK failed (<reason>) — ask it yourself.`；180s 无回复 → `[BUDGET-ALERT] <id8> over limit <used>/<limit>: no BUDGET CHECK reply — review, ask, or decide.`；短 CHECK 文案 `[BUDGET CHECK] Over limit <used>/<limit>. Reply now (≤6 lines): DONE / CAN-FINISH yes|no / NEED +n / WHY / CUT.`；单 worker 3 次 / 全局 10 次提醒句后清零）；发言阀门 Speech gate（内部回合零文字输出、只在用户整体请求完成 / 需用户决定 / 用户主动发消息时说话、pre-step `[GATE]`、`[MSG-ACK-WAKE]` 不再注入）；**Timeline 移除**：黑猪源码 / verify 删净 timeline 引用，生产 profile bundles 白名单删 `@deepseek-ai/dsh-timeline`（bundles 33→32），宿主工具面无 timeline_*、无「Task planning with Timeline」提示；1.2.16 于 2026-12-28 01:07:15 重启生效（host pid 36172 / `http://127.0.0.1:25470`）。〔2026-12-28 改·事实〕
- **1.2.17 名册 / 派活 / 编号 / 面板（2026-12-28 实测）**：`start_task` 无单一模式完整覆盖请求 tools 时不再直接拒，改选覆盖最多模式（coveredTools↓ / coveredSkills↓ / toolCount↑）派活，回执带 `Closest mode selected — missing requested tools: …`（+ extra），0 覆盖才 `no-mode-covers`；回执 closest 文案改 `Missing tools per mode (not covered)`；`question` schema 描述改 root 必填（校验不变）；nextAction 提示不在同一模式时拆分 / 换组合。R 编号与归属：`nextRequirementId` / `nextQuestionId` 只扫本会话（内存 + 本会话台账）从 r1 / q1 续号，不再跨会话跳号 / 撞号；`start_task` 把 `parent` 写入 missions 台账、`recoverTaskListFromLedger` 恢复时还原；children / 进度由任务 parent 反算并过滤无台账孤立 child。面板 v2 UI（client.js）：R 一级卡（`r<n>` + 2 行省略 + 状态芯片，done 默认折叠 `r1 ✓ 完成 n/m · 展开`，可「展开已完成」）；子任务单行（状态点 / ✓ + `q<n>` + 标题省略 + worker id8 + 预算胶囊 + ↗ 打开会话）；预算只显示一次（胶囊 used/limit，超限才红字 + 「超限」）；「正在运行（未挂任务）」折叠区（无则隐藏）；「未归需求」折叠区。1.2.17 于 2026-12-28 02:05:05 触发 → 02:05:30.156 重启生效（host pid 11452 / `http://127.0.0.1:37177`）。 〔2026-12-28 改·事实〕

- **1.2.19 派活 / 面板 / 编号 / Timeline 屏蔽（2026-12-28 实测）**：用户回合 `[GATE]` 末尾加 `Answer the user only — no waiting/progress/confirmation text.`，同回合一旦有工具调用后续 step 即切内部禁言 GATE（`task-list.mjs:2305-2375/:3313`，`turn/end` 清）；`llm/stream` 兜底对出现过人类消息 + 非用户回合 + 带 `blackpig_*` 工具的会话丢弃 assistant 文本 chunk（保留 tool-call/reasoning/usage/finish，`blackpig-ctx-reminder.mjs:611-647`；worker 会话不受影响）；面板进度分母=全部 children、分子=answered+dropped（该例 `2/4`，`task-list.mjs:2204`），R 芯片显示 `2/4 · N 在跑`（无在跑省略，`client.js:535,749`；行级 running 仍按 live agents 状态）；**Timeline 保留并启用**（`@deepseek-ai/dsh-timeline` 在 bundles 33，不再移除）：黑猪 preset 经 `section-mute` 加 `timeline:planning`、preset scope 注册同名空 context 遮蔽 `timeline:state/maintenance`、`system-prompt/assemble` 过滤 `decision.contexts` 屏蔽 Timeline 三条提示（`verify.ps1:856-867`）；不关插件，chat 等模式照常（1.2.16–1.2.17 的 Timeline 移除为历史）。1.2.19 于 2026-12-28 03:26:44.697 重启生效（host pid 5748 / `http://127.0.0.1:2315`；旧 host pid 11452 退出；bundles 33 / deps 22；1.2.20 起 section-mute 改白名单制，见下条）。 〔2026-12-28 改·事实〕

- **1.2.20 派活 / 面板 / Timeline 屏蔽（2026-12-28 实测）**：黑猪侧 `section-mute` 改白名单制：协调者 preset（14 sections / 12 contexts）与 worker preset（20 sections / 15 contexts，保留 tool:pwsh/read/write/edit/apply_patch/glob/grep/jobs/pty/pty-panel、sandbox:policy、approval:policy、subagent:identity/delegation 等）各自独立 allow 名单；`system-prompt/assemble` 按 allow 过滤 sections+contexts、名单外全丢（Timeline 的 `timeline:planning`/`state`/`maintenance` 自然被挡；仍保留 `timeline:state`/`maintenance` 同名空 context 遮蔽防 refreshContext 复原）；未挂 section-mute 的 chat / standard 不受影响；离线 HOME 真宿主验证 4/4 PASS（黑猪首请求无 Timeline 文本；chat / standard 对照保留）；`verify.ps1` 断言 + 字节表（section-mute 24512）。用户回合文本丢弃补漏：`shouldSuppressInternalText` = 内部回合 || 用户回合 toolUsed、`shouldBufferUserTurnText`、`markTurnToolUsed` 在 tool/call 置位、`llm/stream` 三分支（同 step 有 tool-call → 丢 assistant 文本、保留 tool-call/reasoning/usage/finish；用户回合纯文本最终答复放行；内部回合文本仍丢；worker/非黑猪 purpose 不受影响）；离线验证：用户回合 step1 “Waiting” 文本 + `blackpig_query` → 文本丢、tool-call 留；内部回合 chatter 丢；最终纯文本答复保留；verify 字节表 blackpig-task-list.mjs=185648 / blackpig-ctx-reminder.mjs=35601。1.2.20 于 2026-12-28 04:23:36 触发 → 04:23:57.473 重启生效（host pid 51368 / `http://127.0.0.1:23752`；旧 host pid 5748 退出；bundles 33（含 `@deepseek-ai/dsh-timeline`）/ deps 22；1.2.20 的用户回合文本丢弃已由 1.2.21 移除、仅留事前 soft 提示，见下条）。 〔2026-12-28 改·事实〕

- **1.2.21 提示面 / 派活 / 面板（2026-12-28 实测，本地覆盖安装；已被 1.2.22 取代，历史）**：移除全部后置文本丢弃——`blackpig-ctx-reminder.mjs` 删 `llm/stream` 钩子及 `dropAssistantTextChunks` / `dropAssistantTextOnToolCall` / `suppressInternalTextFor` / `bufferUserTurnTextFor` / `blackpigStreamSessionId` / `isAssistantTextChunk` / `isToolCallChunk`（仅留 `gateTextFor`）；`blackpig-task-list.mjs` 删 `shouldSuppressInternalText` / `shouldBufferUserTurnText` / `markHumanSession` / `hasHumanSession` / `humanSessions` 与 pre-step 补记（保留 `markTurnToolUsed` / `userTurnToolUsed` / GATE）；落盘 grep `llm/stream` / `dropAssistantText` = 0。仅保留事前 soft 提示：`gateTextFor`（`blackpig-task-list.mjs:2338-2348`）与 `cordis.patch.yml:82` persona 改 `0 text is fine` 措辞（内部回合约 0 文本即可；等待子代理 / 与子代理沟通汇报不必要，非强制）；离线 HOME 真宿主验证：用户回合 step1 “Waiting” 文本 + `blackpig_query` 均保留（无丢弃）、最终答复保留。section-mute 白名单制（1.2.20）不变。1.2.21 本地 tgz 覆盖装入、未发 npm / 未建 Release / 未 push（源码 HEAD 仍 7f21ee7），2026-12-28 14:20:25 触发 → 14:20:47.370 重启生效（host pid 616（electron 主 24240）/ `http://127.0.0.1:7489`；旧 host pid 51368 退出；bundles 33（含 `@deepseek-ai/dsh-timeline`）/ deps 22）。 〔2026-12-28 改·事实〕
- **1.2.22 预算新规则 / 面板排序 / 提示压缩（2026-12-28 实测，本地覆盖安装；1.2.23 起为历史）**：① 预算新规则：派活契约只注入一次 `[BUDGET] N effective tokens (cached input ~1/50).`；随时停下汇报 `NEED +n: 理由`；分段 20/40/60/80/100；`budget_add` 100→200 新段 120/140/160/180/200 各一次；80%=Last 20% of this segment；100% 严格软停：在跑工具完成、下次 `tools/pre-execute` 拒绝、steer 要求 DONE 或 NEED +n: reason、正常不再额外 ALERT、60s 兜底 ALERT 一次、`budget_add` 清 stopped 同 q 续跑；旧自动 CHECK/WAKE 静默路径清理；面板 `budgetStopped` 等追加/已停标。② 面板排序：R 在跑最上 > 最近活动 > 不活跃/完成；子任务 running > 最近更新 > 完成；未挂任务/未归需求最后；`lastActivityAt`。③ 全量提示压缩+persona 去重（协调者 persona 8869→6067、scope 2829→2173、start 908→629、update 912→767、send 715→658、requirement 490→277、query 618→607、GATE/通知/回执/错误文案压缩，锚点全保留）。本地 tgz **776,232 B / sha256 `39BFE545…21A1`** 经官方 `dsh.cmd plugin --profile desktop add` 覆盖装入 desktop（未发 npm / 未建 Release / 未 push；npm latest 仍 1.2.21，源码 HEAD 仍 `7f21ee7`），落盘 version=1.2.22 / 30 文件 / bundles 33（含 `@deepseek-ai/dsh-timeline`）/ deps 22；**2026-12-28 17:20:21 触发 → 17:20:45.385 重启生效**（新 host pid 25684 / 监听 19027–19030、8326、9230 / Web GUI `http://127.0.0.1:19027`，旧 host pid 616 退出；verify 普通 / `-StrictSizes` + check PASS、22 个 .mjs `--check` 0 错、desktop.log blackpig 报错 0）。 〔2026-12-28 改·事实〕

- **1.2.23 scope 单/多子代理判定 + 预算计数 + live 版本（2026-12-28 实测；npm 发布+安装+重启）**：① **scope 单子代理豁免 / 多子代理自动上锁**（`blackpig-file-guard.mjs`）：每次 pre-execute 现算同树非 root、running、排除自己的 sibling workers 数为 0 才豁免；单 child 时 write/edit/apply_patch/delete 等可枚举写工具直接放行（不调 `blackpig_scope`、无 `scope-required`），pwsh 等不可枚举写仍走原闸；豁免期用既有 fs/*-intent 记 `exemptWrites` 账本；一旦出现第 2 个 running 子代理立即恢复 scope-required/锁，并把账本 promote 为原 worker 的 `exempt:<sid>` scope claim，同时冲突检查扫账本（第 2 个 worker 改同文件报 `scope-conflict` 带 holder，异文件可并行）；旧 child idle/退出清零不阻塞新 child；readOnly/TTL/uses 回归保持；root 本身不在闸且协调者无写工具；fail-closed（agents/status 不可用→unknown→照常加闸）。② **3/10 超限计数接 100% 软停**：`blackpig-budget.mjs` `enforceStop` 首次软停（false→true）调 `noteOverLimitStop` 递增 `overLimitCount` / `overLimitTotal`（重复事件不重复计、`budget_add` 不重置）；单 worker 3 次 / 全局 10 次经 followup 向协调者发 `[BUDGET-WAKE] … 100% soft stops — review; add budget only if justified.`（含 `Over-limit ×3` 与 `Session over-limit stops: 10 — reconsider dispatch/budget.`），送达后清零；离线时 `retryForAgent`/`agent/status` 重试、只成功提醒一次；旧自动 CHECK/WAKE 路径删净。③ scope 文案极简（`SCOPE_TOOL_DESCRIPTION` 1959→883、schema 2713→623、`SHELL_DESC_PREFIX` 252→188、`SHELL_OPENING_HINT` 200→148，加 "When 2+ workers are active"）；verify 锚点保留。④ live：源码 commit `c9a84103ad2193806a71da27db161614689ef8ba` / tag `v1.2.23` / npm `latest=1.2.23`；tgz 780,051 B / sha256 `A609BD49…00C0`；npm tarball 777,618 B / integrity `sha512-9uSavjGS…lUPcw==`、解包 30/30；`add dsh-blackpig-mode@1.2.23` exit 0，落盘 30 文件 / 2,360,638 B / spec=`1.2.23` / bundles 33 / deps 22；2026-12-28 19:36:04 新 host（0.4.0-rc.1）起来，host pid **50500** / 监听 **3374、8326、9230** / Web GUI `http://127.0.0.1:3374`，旧 host pid 25684 退出；22 个 .mjs `--check` 22/22、desktop.log blackpig 报错 0；证据 `_bp-vhome\evidence\_q130-20261228\`（scope 30/30）、`_q131-20261228\`（scope 32/32 + budget 64/64）、`_q126-20261228\`（预算 50/50）。 〔2026-12-28 改·事实〕

- **1.2.24 scope 方案 A′ + 文案名册口径 + live 版本（2026-12-28 实测；npm 发布+安装+重启）**：① **scope 单/多 worker 行为**（`blackpig-file-guard.mjs`，213,104 B）：每次 pre-execute 用 `agents.list()` 现算同树 running 非 root 非自己 sibling==0（unknown→加闸）；sibling==0 时 write/edit/apply_patch 及 pwsh 全部免声明 / 不加锁 / 不记账（`exemptWrites` / `promoteExemptLedger` / `exemptLedgerClaimOf` / `activeExemptWalks` / `exemptMisses` 账本已删）；2+ worker 恢复旧版 1.2.20 `autoScopeDeclaration`（write/edit/apply_patch 无票自动声明 + 加锁 + 冲突检查，不再强制显式 scope）；pwsh 多 worker 仍只读免票、写需显式 scope；root 不在闸；切换瞬间在跑的写不参与冲突检测（已接受代价）；只读命令示例补回“多文件用目录”提示。② **派活 / 编号名册口径**：persona L74 改为工具/技能编号索引开局自动注入，仅缺失/过期或需 near/detail/search/refresh 时才调 `blackpig_query()`（无 `For EVERY dispatch…numbered roster`）；`blackpig-roster.mjs` / `tool-first-match.mjs` nextAction 同步。③ **live**：源码 commit `61b6241c560ec38c0ca78bcea209d348ac497c1c` / tag `v1.2.24`（tag object `1944969a…`）/ npm `latest=1.2.24`；tgz 778,696 B / sha256 `fb6296b7…ad57`（30 文件，Release digest 同）；npm tarball 776,343 B / integrity `sha512-SLRDe2wf…uJ9A==`、解包 30/30；`add dsh-blackpig-mode@1.2.24` exit 0，落盘 30 文件 / 2,353,870 B / spec=`1.2.24` / bundles 33 / deps 22；2026-12-28 22:00:16.884 新 host（0.4.0-rc.1）起来，host pid **34596** / 监听 **15976、8326、9230** / Web GUI `http://127.0.0.1:15976`（HTTP 401），旧 host pid 50500 退出；落盘 1.2.24 已加载、22/22 `.mjs --check`、desktop.log blackpig 报错 0；证据 `_bp-vhome\evidence\_q144-20261228\`（scope 33/33 + budget 64/64 + 文案 9/9 + verify/check/node）、`_q148-*\`（重启独立实测）、`bp-1224-npm-install\`、`bp-1224-release\`、`bp-1224-restart-verify\`。 〔2026-12-28 改·事实〕
## 1.2.35 变更台账（2026-12-31）

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-31 | docs/preset运行时名册与live判据.md:5,11 | 注入精简同步 | 复核日 2026-12-29；无 1.2.35 名册头缩句 | 复核日 2026-12-31；新增注入精简段（名册索引头缩句、工具描述承载字段级细节、brief 字段含全文落盘/引用/清理、反向断言同批） | package.json version=1.2.35；黑猪名册源码/verify 现查 |
