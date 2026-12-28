关键词：rc.2 升级后黑猪模式丢了 5 个团队工具，agent-team-profile bundle，tool-subagent-control
场景：黑猪模式升级后团队工具变少，或要给 preset 补挂工具行时翻。
结论：根因是 rc.2 把团队工具拆成两个插件而黑猪 preset 只挂了其中一个，方案 A 补挂 tool-subagent-control 已实机验证。
# rc.2 升级后黑猪模式丢了 5 个团队工具 —— 根因与修复方案（2026-11-12）

本卡最近全文复核：2026-12-01

> **✅ 已修复并发布（v1.0.6），见第四节（三、修复方案已执行；四、验证结果已实机通过）。**
> 我此前两次判断都错了，本文以实测数据为准。

---

## 一、事实（硬数据，不是推断）

### 1.1 升级前：黑猪会话确实有全部 9 个团队工具

扫描 `~/.dsh/sessions/` 下所有 `agentPreset: blackpigmodel` 的会话，取每次 `request/header` 的 `tools` 列表：

| 会话 | 时间 | 工具数 | 团队工具 |
|---|---|---|---|
| `session-9c414a0f`（黑猪牌预警项目） | 11-08 → **11-11T14:02** | 24 | **9 个全有** |
| `session-70da1bb9` | 11-10T17:32 → **11-11T18:15** | 24 | **9 个全有** |
| `session-70da1bb9` | 11-12T11:27 / 11:34（**rc.2 之后**） | **15** | **0 个** ❌ |
| `session-9f4de462`（今天新开，开了 Team 开关） | 11-12T11:42 | 19 | 4 个（只有 `team_task_*`） |

**`22 → 15` 的分界线就在 rc.2 升级（19:13）之后。导演的记忆是对的，我两次判断都错了。**

### 1.2 rc.1 为什么有：agent-team-profile bundle 把「工具行」换成了 Team 版

rc.1 的 `@deepseek-ai/dsh-experimental-agent-team-profile` bundle 定义（GitHub 源码原文，728 B）：

```yaml
# Experimental Agent Teams profile layer. Apply after dsh-base so these replacements
# keep direct delegation and coordination on the Team tools.

- id: tool-subagent-control
  disabled: true          # ← 禁掉 subagent-control

- id: tool-subagent
  disabled: true          # ← 禁掉 subagent

- id: tool-subagent-fork
  disabled: true          # ← 禁掉 subagent_fork

- insert:
    - id: agent-team
      name: '@deepseek-ai/dsh-experimental-agent-team'
      config: { maxMembers: 8, maxTasks: 256, ... }
    - id: tool-agent-team
      name: '@deepseek-ai/dsh-experimental-tool-agent-team'
      config: { freshProvider: spawn, forkProvider: fork }
    - id: ui-agent-team
      name: '@deepseek-ai/dsh-experimental-client-ui-agent-team'
```

**关键：rc.1 的 `dsh-experimental-tool-agent-team` 一个包就注册了全部 9 个团队工具**
（`spawn_teammate` / `send_message` / `list_agents` / `interrupt_agent` / `wait_agent` / `team_task_*`）。
黑猪 preset 挂 `@deepseek-ai/dsh-tool-subagent`（其 config 里 `agentPreset: standard`），
在 rc.1 下这些工具**由全局 base 层的 agent-team-profile bundle 提供**，所以黑猪大脑拿到了完整的 9 个。

### 1.3 rc.2 为什么没了：团队工具被拆到两个插件，而黑猪 preset 只挂了其中一个

rc.2 用 `RETIRED_BUNDLES` 退役了 agent-team-profile，并把工具**拆开**。实测 rc.2 asar 里两个插件的注册内容：

| 插件 | 注册的工具 |
|---|---|
| `@deepseek-ai/dsh-tool-subagent-control` | `send_message`、`list_agents`、`wait_agent`、`interrupt_agent` |
| `@deepseek-ai/dsh-tool-agent-team` | `team_task_create/list/get/update` |

而 rc.2 的 `dsh-base/cordis.patch.yml`（asar 内原文）是这样挂的：

```yaml
- id: agent-team          name: '@deepseek-ai/dsh-agent-team'
- id: tool-agent-team     name: '@deepseek-ai/dsh-tool-agent-team'
- id: tool-subagent-control
  name: '@deepseek-ai/dsh-tool-subagent-control'
  config: { interrupt: false }
- id: tool-subagent       name: '@deepseek-ai/dsh-tool-subagent'   ← 黑猪 preset 也重挂了这一行
- id: tool-subagent-fork ...
```

**根因**：黑猪 preset 的 `plugins:` 里**重挂了 `tool-subagent` 与 `tool-subagent-fork`**（见黑猪 `cordis.patch.yml` L208/L235），
但**没有挂 `tool-subagent-control`**。rc.1 时这两个行由 agent-team-profile bundle 禁用，工具由 Team 插件给；
rc.2 拆开后，`send_message`/`list_agents`/`wait_agent`/`interrupt_agent` 归属 `tool-subagent-control` ——
**那一行从没在黑猪 preset 里出现过**，所以这 4 个工具彻底消失。

`team_task_*` 之所以还在（开 Team 开关时）：它们归 `tool-agent-team`，而那一行由**全局 base preset** 挂载，
黑猪开了 Team 开关后就能拿到 4 个。

**注意 rc.2 还移除了 `spawn_teammate`**（官方迁移指引：改用 `subagent`/`subagent_fork` 派活），
所以第 9 个工具是上游主动删的，不是我们的问题。

### 1.4 黑猪 1.0.5 的 README 里的「兼容」指的是另一件事

黑猪包内 README 的委派控制兼容段： 〔2026-12-01 改·引用〕
> **新增：委派控制接口的版本兼容层（`compat.mjs`）+ `restrict()` 的失败保护 —— 防 DSH 下一版静默搞坏。**

这个 `compat.mjs` 兼容的是 **`send_message` 的参数形状**（旧 `agent_id` vs 新 `agent` 名字），
以及 `SUBAGENT_CATALOG_VERSION` 的探测。它**不负责保证工具被挂载** ——
工具不存在时 `compat.mjs` 无能为力（它的 `detectControlApi` 会返回 `undefined`，然后 fallback 到旧契约）。

**所以「当时做了兼容」是真的，但那次兼容解决的是参数契约，不是挂载缺失。** 这次是新的、不同的破坏。

---

## 二、影响

| 能力 | rc.1（升级前） | rc.2 修复后（Team 关） | rc.2 修复后（Team 开） |
|---|---|---|---|
| `subagent_preset` 派活 | ✅ | ✅ | ✅ |
| `send_to_subagent` 跟进 | ✅ | ✅ | ✅ |
| `stop_subagent` 停 | ✅ | ✅ | ✅ |
| `team_task_*` 任务板 | ✅ | ❌ | ✅（4 个） |
| `send_message`（按名给队友发消息） | ✅ | ❌ | ✅（随 Team 开关显隐，2026-12-01 复核） |
| `list_agents`（列队友） | ✅ | ❌ | ✅（随 Team 开关显隐，2026-12-01 复核） |
| `wait_agent`（等队友） | ✅ | ❌ | ❌（2026-11-24 从 `DEFAULT_KEEP` 删除） |
| `interrupt_agent`（打断队友） | ✅ | ❌ | ✅（随 Team 开关显隐，2026-12-01 复核） |
| `spawn_teammate` | ✅ | ❌（上游删除） | ❌（上游删除） |

> 2026-12-01 复核：`send_message` / `list_agents` / `interrupt_agent` 三者由 guard 的 `TEAM_CONTROL_TOOLS` 随 Team 开关显隐；`wait_agent` 已从保留集删除。 〔2026-12-01 改·事实〕

**后果（2026-12-01 复核）**：`send_message` / `list_agents` / `interrupt_agent` 三个控制工具已按 Team 开关显隐，不再恒缺；`wait_agent` 已从保留集删除，不再作为可用路径。大脑仍可退回 `blackpig_subagent_preset` + `blackpig_send_to_subagent` 的轻量路径（这条路径本身工作正常）。 〔2026-12-01 改·事实〕

---

## 三、修复方案（**方案 A 已于 2026-11-12 执行**，B/C 留作备查）

### 方案 A（推荐）：黑猪 preset 补挂 `tool-subagent-control`

在黑猪 `cordis.patch.yml` 的 `plugins:` 里、紧跟 `tool-subagent` 那行之后插入：

```yaml
        - id: tool-subagent-control
          name: "@deepseek-ai/dsh-tool-subagent-control"
          config:
            interrupt: true      # 黑猪人格里写了 interrupt_agent 的用法，要开
```

- **收益**：`send_message` / `list_agents` / `interrupt_agent` 三个控制工具回来，并由 guard 的 `TEAM_CONTROL_TOOLS` 按 Team 开关显隐（开 ✅ / 关 ❌，已实测确认）；`wait_agent` 后于 2026-11-24 从保留集删除。 〔2026-12-01 改·事实〕
- **风险**：`tool-subagent-control` 可能在 base preset 已经挂过一次；preset 里再挂同名 id 会不会
  「service already registered」？黑猪注释里明确记过这个坑（L199-203：**只装工具行、不装服务**）。
  `tool-subagent-control` 是纯工具插件（只 `defineTool` + `ctx.tools.register`，实测 asar 源码 12,354 B，
  无 service 注册），**理论上安全**，但必须按铁律先跑 `dsh-verify.ps1`。
- **工作量**：改 preset → verify → 发黑猪 1.0.6 → 更新 profile 依赖 URL → install → 重启验证。

### 方案 B：接受现状，把黑猪人格里 Team 相关文案删掉

黑猪的设计初衷就是「窄工具面、只派轻量 subagent」。rc.2 恰好强制了这一点。
删掉 L83 那段 Team 文案 + `DEFAULT_KEEP` 里那 9 个名字，让文档与事实一致。

- **收益**：零风险，人格不再对模型撒谎。
- **代价**：失去任务板能力；与「升级前有的能力」相比是退化。

### 方案 C：什么都不做，只记录

人格文案保留（大脑会看到「if team_task_create is present」并自行判断），
实际只有开了 Team 开关才有任务板。**不推荐**——这正是「判据指向不存在的东西」，会诱导模型乱试。

---

## 四、验证结果（2026-11-12 21:45，方案 A 已执行、已发布、**已实机验证**）

### 已完成的修复（含一次原地重发）

**发布 v1.0.6（原地覆盖）**：https://github.com/tianmingtianming/dsh-blackpig-mode/releases/tag/v1.0.6

| 步骤 | 结果 |
|---|---|
| preset 补挂 `tool-subagent-control`（`interrupt: true`） | ✅ 已加 |
| 人格删 `Agent Teams` 段（rc.2 自动注入 `TEAM_POLICY`） | ✅ |
| 人格删 `spawn_teammate` / roster / `TEAM_MEMBER_LIMIT` 死文本 | ✅ |
| 修参数名：`send_message`/`interrupt_agent` 只收 `agent` 名 | ✅ 按实测 schema 改 |
| 修语义 `list_agents` 看得见 continuable 子代理 | ✅ |
| 删与工具描述**逐字重复**的 6 处 | ✅ −约 560 B |
| **删除 `member-persona.mjs`**（无触发路径） | ✅ −453 行 / −23,330 B |
| `dsh-verify.ps1` | ✅ PASS + exit 0（219 entry，与基线一致） |
| `--dump-config` 确认 `tool-subagent-control` 进 preset | ✅ |
| 打 tgz（首版） | ⚠️ 205,998 B `69FB0026…A990BA` —— **已作废** |
| 打 tgz（第一次覆盖） | ⚠️ 197,345 B `D9D52ACA…18F8F` —— **已作废**（缺第三方工具条款） |
| **打 tgz（第二次覆盖，现行）** | ✅ **198,797 B** `E4CAEC73…B9E711`，payload 11 文件 |
| 发 / 覆盖 GitHub release v1.0.6 | ✅ 覆盖两次；资产 digest = 本地 sha256 逐位一致 |
| git commit / tag / push | ✅ `daf1b23`，本地 HEAD = 远程 main = 远程 tag（tag 强制移动过两次） |
| profile URL → v1.0.6 + install | ✅ 无 BOM；node_modules 11 文件与 src 逐字节一致 |
| 包内 `verify.ps1` | ✅ exit 0（FAIL 0 / WARN 0），`cordis 31674 [OK]` / `package.json 719 [OK]` |
| `dsh-verify.ps1`（装完后） | ✅ PASS + exit 0（219 entry，9 条预期 inactive，与基线一致） |

### 🔴 第二次覆盖：补回 v1.0.3 误删的条款

| 项 | 结果 |
|---|---|
| 丢的是哪段 | `**Third-party capabilities are not yours.**` |
| 谁丢的 | **v1.0.3**（2026-11-08，commit `6388132`「sync source with released tarball」），**不是 1.0.6** |
| 怎么发现的 | 用户指出「黑猪人格里现在少了一端，类似如果你需要使用什么工具但被挡了，派子代理去做」 |
| 判据 | 逐版本解包各版 tgz 的 `prefix: |-` 块：1.0.0/1.0.1/1.0.2 在，**1.0.3 起消失**，1.0.4/1.0.5/1.0.6首版 均无 |
| 为什么是缺陷 | ①guard 同类提醒只在 `guardInstallStatus() !== engaged` 时注入，正常态一句话不说 ②现存的「失败=改派」只管事后，丢的是事前 ③v1.0.3 连 `(a guard refusal ...)` 括注一起删了 ④`dsh-mnemon` 确实在注入记忆协议而工具被摘 |
| 修法 | 按 `subagent` 现行术语重写，插在 `**One dispatch tool.**` 之后；比原文多一句 `naming the tool in the brief` |
| 字节 | 人格 7,066→**7,437 B**；`cordis.patch.yml` 31,345→**31,674 B**；段落 14→**15** |

**这一轮的三个操作坑**（已写进 现查《黑猪模式插件安装与发布纪律》的「这一轮踩到的三个坑」节）：`edit` 会剥 `.ps1` 的 BOM → 必须回验；node 补 BOM 会补成双 BOM → 先判前 3 字节；pnpm 直连 GitHub Release 超时（`gh api` 却通）→ 用 `gh release download` 拉本地再 `add`，装完把 `file:` URL 改回 Release URL。


### ✅ 实机验证（重启 DSH 0.2.2-rc.2 之后）

| 状态 | 会话 | 工具数 | 4 个控制工具 | `team_task_*` |
|---|---|---|---|---|
| 修复前（rc.2 刚升完） | — | 15 | ❌ 0 | 0 |
| **修复后 · 团队关** | `session-a729a8e8` | **19** | ✅ 全在 | 0（符合预期） |
| **修复后 · 团队开** | `session-91115e6f` | **23** | ✅ 全在 | ✅ 4 个 |

**逐项**：
- `request/header.tools` 里确认 `send_message` / `list_agents` / `wait_agent` / `interrupt_agent` **全部出现** ✅
- `team/mode` = `{"enabled": true}` 已落盘 ✅
- `TEAM_POLICY` 注入在 system prompt（17,397 字符）内 ✅
- **`subagent:identity` 注入在 `system-reminder` 用户消息里**，不是 `system/message` —— 找它别搜错位置。原文：`You are the root agent. Your name is "lead". To message other agents, use send_message({ agent: "<agent-name>", message: "..." }). Use list_agents({}) to find your collaborator agents and their names.`
- `list_agents` 真调用 → `lead [running] — root agent`（未派活时只有 root，正常）
- `team_task_list` 真调用 → `{"tasks":[]}`（空板，工具正常）
- 行为验证：大脑能问用户 = YES；跨会话边界 = CANNOT（与人格一致）
- 看门狗 pid 48908 **扛住重启** ✅
- 未查：DSH 日志的 `PROTECTION LOST` 三行（`verify.ps1` FAIL 0 / WARN 0 + 实机派活链路正常，间接覆盖）

### 原「待验证的未知」最终答案

1. **补挂后工具会不会出现？** → ✅ **会**。实机 19 / 23 两种状态都确认。
   源码依据：`tool-subagent-control` 的 `apply()` **无条件注册**（`inject` 只有
   `tools/subagents/agents/systemPrompt`，全文无 `agentTeams`/`isEnabled`），与 Team 开关无关、常驻。
2. **preset 里重挂与 base 重名是否冲突？** → ✅ **不冲突**。`dsh-verify` real boot 通过、包内 `verify.ps1` exit 0。
3. **`guard` 要不要改？** → ✅ **不用改**。`DEFAULT_KEEP` 里本来就有这 4 个名字。

### 成本（最终实测）

| 场景 | 变化 |
| 场景 | 变化 |
|---|---|
| Team 关 | **+1,164 B ≈ +364 token** |
| Team 开 | 另加系统注入 `TEAM_POLICY` 947 B，共 **+2,111 B ≈ +660 token** |

（构成：**+2,216 B** 工具定义常驻；人格 **−1,052 B**（7,953 → 6,901）。
`member-persona.mjs` 删掉的 23,330 B 是**代码体积，不进每轮上下文**。）

---

## 四之二、这轮里我犯的 4 个错（都在过程中被实测纠正）

1. **把「黑猪没挂 tool-agent-team」当根因** → 查历史会话才发现 rc.1 有 9 个工具，是宿主全局注入。
2. **把 rc.2 的插件拆分当成「黑猪本来的设计」** → 没回答「升级前为什么有」。
3. **给黑猪写测试命令时照搬标准模式工具名**（`send_message`/`list_agents`）→ 它如实回 `NONE`，
   应查它自己的工具面再出题。
4. **人格里写「三个 handle 参数相同」** → 实测 `send_message`/`interrupt_agent` 只收名字，
   传 id 会因缺必填字段失败。**这条最危险：会导致真实调用失败，不是措辞问题。**

**通用教训**：
- 查「以前有没有」→ 直接扫历史会话的 `request/header.tools`，那是模型当时实际看到的东西。
- 查「现在有没有」→ 读 asar 里的**实际注入文本**（tool description / TEAM_POLICY / identity），
  不要用 README 或配置推断。
- 找 `subagent:identity` 要搜 `user/message` 的 `system-reminder`，不是 `system/message`。

---

## 五、我的判断错误记录（按红线 6，不静默改）

1. **第一次错**：说「黑猪 preset 没挂 `tool-agent-team`，所以团队工具本来就不存在」。
   → 错在没查 rc.1 的历史，把「现在没有」当成「从来没有」。
2. **第二次错**：说「`team_task_*` 和 `send_message` 分属两个插件，`tool-subagent-control` 不在黑猪 preset
   所以永远没有，这是设计」。
   → 这次识别出了插件拆分，但把「rc.2 的拆分会造成退化」误判成「黑猪本来的设计」，
   仍然没回答「升级前为什么有」这个问题。
3. **正确做法**（下次）：查「以前有没有」要**直接扫历史会话的 `request/header.tools`**，
   这是唯一能看到「某时刻模型实际看到了什么」的证据，比读配置和源码推断可靠。
