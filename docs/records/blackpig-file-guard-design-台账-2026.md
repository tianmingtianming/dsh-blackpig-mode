关键词：文件并发写损坏, 陈旧读改写, FS_STALE_WRITE_BASELINE, FS_STALE_NO_BASELINE, dev:ino:size:mtimeNs:ctimeNs, FsVersion 不透明整串比较, stale-guard 增强已废弃, allowFullReplace, 重新读后写放行, 声明票, scope-ambiguous, blackpig_scope drop, uses:1, readOnly 可写票, 下游预执行释放, SHELL_DESC_PREFIX, SHELL_OPENING_HINT, pwsh 省略 uses 〔2026-12-06 改·事实〕〔2026-12-17 改·事实〕〔2026-12-20 改·事实〕〔2026-12-24 改·事实〕
场景：两个 worker 并发改同一文件、要查 FS_CLAIMED_BY_PEER 的判据与释放逻辑、判断 fs-observation-policy / shell 写 / delete-intent 的边界，或核对写前版本比对是否已生效、stale-guard 还有哪些漏洞时读本篇。
结论：进程内文件认领只能拦「此刻有人正在写」，拦不住两次都从旧版本出发的陈旧读改写；写前版本比对（stale-guard）是第二层，**已随生产包上线**（`blackpig-file-guard.mjs` 69,290 B，2026-12-06 实测）。用户最初担心的「A 读 → B 改 → A 用旧副本写」**生产版本来就能拦**（指纹闸报 `FS_STALE_WRITE_BASELINE`），2026-12-06 试过的 stale-guard 增强（`allowFullReplace` 显式声明、部分读不允许整份写）**不进生产**；真正还剩的漏洞只有一条——「A 读 → B 追加 → A **重新读** → A 用旧副本写」会放行，**尚未修复**，见本卡「四、2026-12-06 实测后放弃的增强与仍留的漏洞」。 〔2026-12-06 改·事实〕

# 文件并发写损坏与文件守卫实现（dsh-blackpig-mode）

本卡最近全文复核：2026-12-17（本轮新增「声明票、scope 并发与拒绝释放」节；其余旧段仍按 2026-12-06 / 2026-12-01 及更早各次复核，未重新核实）

本卡 2026-12-20 局部复核（§六 受控工人 pwsh 提示句的 1.2.1 变更；**1.2.1 已发布 v1.2.1、装入 desktop profile 并 19:50 重启**）：在「只读 shell 命令免票 + 受控工人 scope 提示」节尾补 1.2.1 新两句与「省略 uses 本轮不限 / 新轮或 uses 用完重声明 / drop 即作废」读法，并注明放行判定未改；其余段落未重新核实。 〔2026-12-20 改·事实〕

> 本卡只讲文件并发写损坏与文件守卫。六条机制总览、看门狗与四条派活闸现查《黑猪六条派活硬闸》；blackpig-worker 工具面与 227 个工人样本现查《黑猪名册与派活硬判据》。

## 一、并发写损坏到底怎么发生（大白话 + 两张图，2026-11-28 实测）

**一句话机制**：工人 A 和工人 B 都从同一版文件出发，各自改各自的，最后谁后写谁就把前一个人的修改盖掉。**守卫只检查「动手这一刻有没有别人正在写」，所以两次都放行**——这不是「谁违规」，而是两个人拿到的都是旧版本、却都以为自己的版本是最新的（陈旧读改写）。

```mermaid
sequenceDiagram
    participant A as 工人A
    participant B as 工人B
    participant F as 文件
    participant G as 守卫
    Note over A,F: 文件第38行是 ];
    A->>F: 读文件，记住第38行是 ];
    F-->>A: 返回原始内容
    B->>F: 也读文件，记住同样内容
    F-->>B: 返回原始内容
    A->>F: 写入自己的修改，文件变成原始+A
    Note over G: 查一下：此刻没人在写
    G-->>A: 放行
    B->>F: 写入原始+B
    Note over F: A 的修改消失，文件里只剩原始+B
    Note over G: 再查一下：此刻没人在写
    G-->>B: 也放行
    Note over A,G: 两次写入都合法，守卫从头到尾没看见异常
```

**为什么守卫拦不住**：守卫的台账只记「谁此刻占着文件」，**不记「谁读过什么版本」**。有人占着时它能拦；没人占着时，它无法判断来写的人手里是不是旧内容——漏洞就在「没人在写就放行」这一条：它只看占用，不看版本。

```mermaid
flowchart TD
    T["守卫台账"] --> R1["只记：谁此刻占着文件"]
    T --> R2["不记：谁读过什么版本"]
    R1 --> D{"此刻有人在写吗"}
    R2 --> D
    D -->|"有人在写"| N["拒绝写入，能拦"]
    D -->|"没人在写"| Y["放行"]
    Y --> V["<b>陈旧写从这里溜过去</b>"]
    style Y fill:#ffcccc,stroke:#cc0000,stroke-width:2px,color:#990000
    style V fill:#ffcccc,stroke:#cc0000,stroke-width:3px,color:#990000
```

**真实损坏现场（2026-11-28 23:05–23:07 实录）**：两个人都在修同一处结构错位，结果互相打架、越修越乱。

```mermaid
sequenceDiagram
    participant W1 as 工人1
    participant W2 as 工人2
    participant F as 文件
    participant G as 守卫
    W1->>F: 23:05:38 用 pwsh 把整块对象替换进数组
    Note over F: 结构错位
    Note over W1: 23:06:44 看到 SyntaxError: Unexpected token '}', 第38行
    W1->>F: 23:06:52 删第38行，想修
    W2->>F: 23:07:02 同时删第39–85行，想修
    Note over W1,W2: 两人在修同一处错位，互相打架
```

**量化判据（同一文件、2026-11-28 实测）**：

| 项目 | 数据 |
| --- | --- |
| 该文件被多少会话写过 | 74 个会话 |
| 总写入次数 | 263 次 |
| 按工具拆分 | edit 190 次、pwsh 72 次、整文件 write 1 次 |
| 并发窗口，5 分钟内跨会话写同一文件 | 27 个 |
| 其中发生在守卫已实证工作之后 | 22 个 |
| 主因：陈旧读改写 | 14/16，占 87.5% |
| shell 写入 | 6 窗 |
| 同微任务并发 | 0 |
| 守卫拦截 `FS_CLAIMED_BY_PEER` | 96 次，涉及 21 个会话，最早 11-27 21:38 |

⇒ **判读**：守卫一直在工作，主要问题不是它没拦，而是它看不见「陈旧版本」这一类写入；所以修法只能是「写前版本比对」（见本卡「写前版本比对」），不是加强认领。

**为什么「没重启」不是原因**：守卫最早在 11-27 21:38 就已经在拦，比 11-28 08:25 那次重启早约 11 小时。损坏发生在守卫已经工作期间，「重启把状态弄丢了」解释不了这次事故。

**三条候选路怎么选（2026-11-28 的候选对比；最终落地见本卡「写前版本比对」）**：

```mermaid
flowchart LR
    P["要解决：陈旧写覆盖别人的修改"] --> S1["方案一：宿主开关 fs-observation-policy<br/>当时 disabled: true"]
    P --> S2["方案二：黑猪自己加版本校验"]
    P --> S3["方案三：无状态比对（当时还在调研）"]
    S1 --> S1A["读时记版本指纹<br/>设备号:inode:大小:mtime纳秒:ctime纳秒"]
    S1A --> S1B["写时比对<br/>不一致报 FS_STALE_VERSION"]
    S1B --> S1C["优点：连 shell 写入都能识破"]
    S1B --> S1D["缺点：记忆在内存，重启后归零<br/>没读就写会被拒，报 FS_NOT_OBSERVED"]
    S2 --> S2A["缺点：B 用 shell 改不产生占用，照样漏"]
    S3 --> S3A["写前现读当前指纹<br/>跟改动前记下的比，不一致就拒"]
    S3A --> S3B["优点：不依赖内存，重启后照样有效"]
    style S1C fill:#ddffdd,stroke:#228822
    style S2A fill:#ffcccc,stroke:#cc0000
    style S3B fill:#ddffdd,stroke:#228822
```

- **方案一：宿主开关 `fs-observation-policy`。** 读的时候记下版本指纹（`设备号:inode:大小:mtime 纳秒:ctime 纳秒`），写的时候再比对；版本变了就报 `FS_STALE_VERSION`。它连 shell 写入都能识破。但记忆在内存里，重启后归零；**没读就写也会被拒，报 `FS_NOT_OBSERVED`**（这条缺点在本卡「写前版本比对」 的落地里被「按会话+路径落盘基线」抵消）。
- **方案二：黑猪自己加版本校验。** 问题是 B 用 shell 改文件不会产生占用，照样会漏。
- **方案三：无状态比对。** 写前现读当前指纹，跟「改动前记下的」比，不一致就拒。它不依赖内存，重启后照样有效，当时还在调研。
- **当时的取舍**：优先推进方案一、同时继续调研方案三，方案二单独用不够。→ **落地结果**：本卡「写前版本比对」实际采用的是「`fs/observed` 事件记基线 + 落盘 + 写前现取 `dev:ino:size:mtimeNs:ctimeNs`」，等于把方案三的「无状态比对」嫁接到方案一的宿主观察事件上，并补掉了方案一自己的两个坑。

**三处必须说清的限制（做任何版本校验方案前先认这三条）**：

1. **shell 写入是最大洞**：`pwsh` 的 `fs.writeFileSync` / `>` / `Set-Content` 都不经过守卫监听点，守卫根本没机会拦（与本卡「已知限制」第 2 条同一条边界）。
2. **误伤风险**：工人读完去干别的、回来时文件确实变了，但别人的改动本来跟自己无关，也会被拦一次、要求重读——这正是本卡「写前版本比对」 用「按会话+路径分桶」和「read 成功即刷新基线」两个逃生口压住的地方。
3. **两个工人先后改同一文件是合理的**：A 改上半、B 改下半，本来可以共存；但长持有或版本校验都可能挡住这种合法操作，**最终仍要靠串行化解决**，别指望校验层单独兜住。

---

### 1.1 问题：两个工人改同一个文件，谁都收不到失败

黑猪把活拆给多个 worker（`blackpig_subagent_preset` / `blackpig_send_to_subagent`），但**并行工人互不知情**。宿主默认行为是「后写者无条件覆盖」：`dsh-tool-fs` 的 write 走 `ctx.waterfall('fs/write-intent', target, exec, () => void 0)`，没有策略时返回 `undefined`，源码注释写明 `omission allows unconditional overwrite`。于是先写的那份**静默消失**，两边都回报成功——大脑拿到两份「已完成」，磁盘上只剩一份。这是黑猪模式下最容易发生、又最难在汇报里看出来的损坏。 〔2026-12-01 改·文字〕

**当时只有一句文案，没有任何校验**：派活回执里那句 `that touches different files.`（`blackpig-roster.mjs:1345-1346`，工作副本；生产包同位）只是劝告，缺一个「谁是第一个开工的」的判据。

**全库搜「写冲突 / 文件冲突 / 文件级锁 / 按文件认领 / 文件守卫 / FS_CLAIMED_BY_PEER」命中 0**（2026-11-27，`docs\` 四区全量 grep），即：这个问题此前**既没有方案，也没有被否决过**。`preset-tools-cache.json` 里也**没有任何文件字段**——工具面缓存不记录「谁在改哪个文件」。

**同族的历史证据**（不是本节引入的新问题）：宿主 `fs-observation-policy` 默认 `disabled: true` 时，两个工人并行改同一文件，两个都「成功」，后写的静默赢，没有任何一方被告知（现查《04 · 反面案例：11 个真实踩过的坑》的「案例 11 · 把「宿主的默认值」当成永久契约」节）。那一条保护的是「先读后写」，**不是**工人之间的互斥。

### 1.2 方案判断：为什么必须做在运行层

- **worktree 隔离是主流**：Claude Code `isolation: worktree`（https://docs.claude.com/en/docs/claude-code/sub-agents）、Codex Worktrees（https://developers.openai.com/codex/worktrees）、Cursor subagents（https://docs.cursor.com/agent/subagents）——冲突从根上不成立，代价是合并成本转移给协调者。黑猪没有 git/worktree 层，**这条路走不通**。
- **官方明写「靠 brief 分派文件」不成立**：Claude Code Agent Teams 原话 **「Two teammates editing the same file leads to overwrites. Break the work so each teammate owns a different set of files.」**（https://docs.claude.com/en/docs/claude-code/agent-teams）——分工只降低概率，不提供拒绝。
- **软隔离被实测否决**：arXiv 2605.20563v1（https://arxiv.org/abs/2605.20563）——指令约束常被违反，导致静默覆盖；termiprotocol.com（https://termiprotocol.com/）同向：依赖 agent 自觉必失败，**锁必须由运行层强制**。与本工作区反例同构（现查《04 · 反面案例：11 个真实踩过的坑》的「附：这 11 条的共性」节）。
- **跨 LLM 调用的持久锁不可取**：dnotifier.com（https://dnotifier.com/）——卡死的 agent 会占住锁。⇒ 锁必须有超时 + 持有者死亡判定，不能靠调用方自己释放。
- **CRDT 是另一条路但不对症**：arXiv 2510.18893（https://arxiv.org/abs/2510.18893）提速 21.1% / 降速 39.4%，只适合「同一份结构化文档被多方增量改」，不适合「两个工人各写一整份文件」。

**判断**：黑猪没有 worktree（大脑不能跑命令，也没有 git 层），唯一可行位置是**运行层拦截**——在宿主 `fs/*-intent` 上做进程内认领，而不是靠人格、brief 或看板。持久化（写盘 / 跨进程）按 dnotifier 那条否掉：卡死即占锁。

---

### 1.3 技术依据

1. **`cordis` 的 `waterfall` 是链式**：`waterfall(...args)` 逐个 `shift()` 回调、每个回调收到 `next`，`next()` 至多调用一次（二次调用直接抛 `next() called multiple times`），**不调 `next()` 即截断全部下游**。
2. **`dsh-fs` 的事件签名**：`fs/write-intent(target: FsTarget, actor: object | undefined, next) => Promise<FsWriteIntent | undefined>`，注释写明 `the first listener that returns an intent owns the decision rather than composing with peers`；`fs/edit-intent` 同在，`fs/delete-intent` 也在同一接口块。
3. **返回 `undefined` = 无条件覆盖**：`omission allows unconditional overwrite`——所以守卫**绝不能**自己合成 `{kind:'createIfAbsent'}` 之类的 intent，那会给每次写入凭空加一层 CAS，把普通并发写变成 `FS_STALE_VERSION`。
4. **现有唯一监听者的范式**：`dsh-workspace-changes` 用 `{prepend: true}` + `const intent = await next()` + `return intent` 原样回传。守卫与它的区别只在**判定时机**：要抢在别的监听者之前判定，所以先判定、再 `next()`。
5. **黑猪自己的 waterfall 契约注释**：`tools/post-execute` 与 `system-prompt/assemble` 处都写着「必须先 `await next()`，再叠加」——直接 return 等于短路整条链。本守卫是**刻意截断**的那一类，所以必须在拒绝时一次 `next()` 都不调，且只在拒绝时这么做。

### 1.4 实现与释放

- **规模与位置**：`blackpig-file-guard.mjs`（389 行 / 21,028 B；现场已清理：2026-11-28 清理 `_work`，原证据目录已不存在；结论保留，实测日期 2026-11-27）；生产挂载为 `blackpig-file-guard`，配置 `enabled: true, ttlMs: 600000`；`package.json` 的 `files[]` 已包含该文件。
- **状态存放**：`globalThis[Symbol.for('dsh-blackpig-mode:file-claims:v1')]`，进程内、不落盘。用 `globalThis` 是因为同一进程里 preset scope 可能 apply 多次（HMR / 多 profile），分裂成几份互相看不见的表就等于守卫失效；用 `Symbol.for` 是为了不进 JSON、不撞键。
- **R1 占用**：无主 ⇒ 登记 `{ownerSessionId, ownerLabel, at, ttlMs}` 并放行；拿不到 sessionId（非 agent 上下文）⇒ 放行且不登记（没有身份就没有归属）。
- **R2 拒绝**：有主且 owner ≠ 自己 ⇒ 抛 `FsError(…, FS_CLAIMED_BY_PEER)`。文案**四要素缺一不可**：(a) 哪个文件（`displayPath`）(b) 持有者身份（label，或**完整** `childSessionId`——截断的 id 不可复原、不可执行）(c) 持有起始时间（相对秒）(d) 可执行的下一步（`blackpig_send_to_subagent` 交给同一个 worker；或等它结束重试）。 〔2026-12-01 改·文字〕
- **R3 三路释放**：① `agent/disposed`（会话结束即释放）② `agents.get(id)` 判死活（**三态**：取不到 ≠ 已死，取不到时 `'unknown'` 并跳过释放，否则会在服务未就绪窗口把自己见过的占用全清掉）③ TTL 兜底，默认 600000 ms，env `DSH_BLACKPIG_FILE_CLAIM_TTL_MS` 可覆盖。
- **R4 自己放行**：`owner === 自己` ⇒ 刷新 `at` 后放行（刷新而不重置：TTL 是「它还活着」的兜底，一直重置等于把兜底变成永不过期）。
- **R5 选 A（总是登记、总是拒绝）**：否决 B（「只在看到兄弟时才登记」）的理由——B 依赖 `agents` 服务可用 + `status` 字段存在，且**两个工人同时起步时双方都可能看不到对方** ⇒ 双方都放行 ⇒ 守卫在最典型的撞车场景恰好失效；自锁死风险已被 R4 消掉，残留占用由 R3 两道清。
- **失败取向**：守卫自身任何异常（取 sessionId 失败、agents 形状不符、表被外部改坏）一律**放行 + `logger.warn`**。守卫是保险，不是单点故障：它自己做错，代价只能是「这一次没拦住」，绝不能变成「这一次谁都不许写」。

### 1.5 验证状态

| 级别 | 结果 | 证据 |
|---|---|---|
| **静态 / 启动** | `dsh-verify` **PASS + exit 0**（entries 222 / not-found 0 / inactive 0） | 2026-11-27 实测；发布与安装状态现查《黑猪模式插件安装与发布纪律》的「发布、装入 profile、运行实例三层判据」节 |
| **机制验证** | **四条判据全中** | 真 cordis + 真 `dsh-fs-local` + 真装好的守卫 |
| **真·黑猪端到端** | **四条已通过** | 真会话里第二次写被拒、冲突期不覆盖、文案带持有者身份、释放后重试成功 |

机制验证原始输出（节选；现场已清理：2026-11-28 清理 `_work`，原证据目录已不存在；结论保留，实测日期 2026-11-27）：

```text
[write-1-A] {"ok":true,...,"intent":null}
[file-after-1] {"content":"A\n"}
[write-2-B] {"ok":false,"code":"FS_CLAIMED_BY_PEER","name":"FsError",
  "message":"cannot write \"...\\contested.txt\": file is claimed by another worker
  (childSessionId=session-aaaa1111-...0001, holding for 0.1s). 这个文件已被另一个 worker 占用…"}
[file-after-2] {"content":"A\n"}
[write-3-B-retry] {"ok":true,...}
[file-final] {"content":"B\n"}
[verdict] {"c1_secondWriteRejected":true,"c2_duringConflict":true,
           "c3_messageHasOwnerIdentity":true,"c4_retrySucceeded":true}
```

判据逐条：**c1** 第二个工人的写被拒；**c2** 冲突期间文件仍是 A（`file-after-2` = `A`，先写的不丢）；**c3** 文案带可执行持有者身份；**c4** 释放后重试成功（终值 `B`，即「后写者赢」只在**授权之后**发生）。注意 `c2` 的正确读法是「冲突期间不被覆盖」，不是「终值保持 A」。

## 二、写前版本比对（2026-11-29 落地；2026-12-06 实测已在生产生效） 〔2026-12-06 改·事实〕

**一句话**：同一个 `blackpig-file-guard.mjs` 里新增第二层——记「本会话上次看到这个文件是哪一版」，写前现取指纹比，不一致就拒 `FS_STALE_WRITE_BASELINE`；没基线就保守拒一次 `FS_STALE_NO_BASELINE`。

- **为什么在同一文件**：两层共用同一个 `{prepend:true}` 监听器、同一次 `next()`，顺序是**先 claim 再 stale**（claim 能给「去找谁」，比「你读旧了」更可执行；且 claim 是纯内存，先跑便宜的能省掉冲突时的 stat）。
- **选型 = α 记基线 + β 落盘 + γ 写时取指纹**：基线只能从宿主 `fs/observed`（`read` 成功与写成功都 emit）拿；内存版重启即失（宿主自带 `fs-observation-policy` 正是这个毛病），所以落盘；写前必须现取当前指纹，用 `dev:ino:size:mtimeNs:ctimeNs`（宿主 `dsh-fs-local` 自己给 stale guard 用的同一枚 token，自带 size / ctimeNs，兜住 git 承认的「同秒两次写 mtime 不变」）。
- **基线位置**：`~/.dsh/blackpig-stale-guard/<sha256(会话+路径)[0:16]>.json`，`{ path, fingerprint, at }`。与 `preset-tools-cache.json` 同层，**不写工作区**。一文件一记录（共享大 JSON = 把要修的并发写冲突搬进守卫自己的存储）；上限 2000 / TTL 24h / 每 50 次写惰性清理。
- **为什么按「会话+路径」分桶**：只按文件记会自我致盲 —— A 读 v1、B 读 v1、B 写 v2（写成功的 `fs/observed` 把全局基线顶成 v2）、A 写 ⇒ 当前 == 基线 ⇒ 放行 ⇒ B 的改动被抹掉。基线必须回答「**这个写者**上次看到哪一版」。
- **逃生口不需要计时器**：`read` 成功即把基线刷到当前版本 ⇒「被拒 → 重读 → 重试」自然放行。
- **顺手修掉 claim 残留**：下游（策略 / 沙箱 / 写盘）拒绝时撤销本次 claim；旧版一次被拒的写会留下最长 600 s 的僵尸占用。
- **沙箱前提（实测踩到）**：宿主 `sandbox-policy` 默认 `workspace-write`，可写根是进程 cwd；`~/.dsh` 不在里面 ⇒ 基线写盘 `EPERM`。此时该层**自动降级为放行**并 warn 一次（绝不锁死写入）。离线验证因此必须用**中完整性**的宿主副本：`_work\fix-cache\install-copy` 那棵树在 `_work` 下，继承了 Low 完整性标签，任何进程从那里跑都写不了 `~/.dsh`；改成复制到 `Documents\deepseek-harness\stale-guard-host`（无 Low 标签）即可写。
- **离线验证（2026-11-29，全绿）**：V1 陈旧读改写被拒且文件未被覆盖（文案四要素齐）；V2 连读两次 `edit` 不误伤；V3 无基线被拒、`read` 后放行；V7 基线在 `~/.dsh/blackpig-stale-guard`、工作区无 `.dsh-blackpig` 残留；V8 重启宿主后恢复同一会话、外部改文件、再写 ⇒ 仍被拒；V5 claim / `brief-not-structured` / `duplicate-task` 回归正常；V6 20 次连写 170 ms（原守卫）→ 211 ms（含新机制），约 1.24 倍。
- **已生效**：发布 + 装入生产 profile + `dsh-verify` PASS + exit 0 + entries 221 / inactive 0；2026-12-06 实测生产 `blackpig-file-guard.mjs` 为 69,290 B，运行实例已含本层（用户最初担心的「A 读 → B 改 → A 用旧副本写」实测被拒 `FS_STALE_WRITE_BASELINE`、B 的内容存活）。本节仍留的漏洞与本期放弃的增强见本卡「四」。 〔2026-12-06 改·事实〕
- **rc.5 起指纹只当不透明 token（1.2.4，2026-12-24）**：宿主 rc.5 的 `FsVersion` 明写不可解读、`FsInfo` 只有 `version` / `type` / `size`；`blackpig-file-guard.mjs` 的 `readableDiff` 不再按 `:` 拆段读 size / mtime / ctime / inode，改成**整串相等比较**（token 内部格式变化不再影响判定，但也拿不到分项）；同批 `file-info.mjs` 撤掉从 `version` 拆段取 `mtimeNs` 与输出 schema / listing 的 mtime 渲染——`blackpig_file_info` 不再报 mtime。上面的 `dev:ino:size:mtimeNs:ctimeNs` 只是宿主 `dsh-fs-local` 生成 token 的当前写法，不要把它当契约去解析。 〔2026-12-24 改·事实〕

## 三、已知限制 〔2026-12-01 改·拆卡〕

以下每条都按实测状态写，不把「代码推断」或「单元测试」美化成「端到端已验证」。

1. shell 写不拦：pwsh / bash / run_code 写文件绕过 ctx.fs，blackpig-file-guard.mjs 拦不到。原生策略同样管不到 shell，这是同一条边界。
2. delete-intent 未挂：只挂 fs/write-intent 与 fs/edit-intent。删除 + 重建可以绕过认领。
3. fs-observation-policy 一旦启用会截断链：它在同一 waterfall 上先占位，先截断则守卫完全失效。判据是配置里 disabled 变为非 true 就要重测。
4. 同微任务并发竞态未实测：decide() 是同步段（无 await），理论上同 tick 起步不会交错；但这只有代码推理，没有实测，任何异步化改动都必须重验。

## 四、2026-12-06 实测后放弃的增强与仍留的漏洞 〔2026-12-06 改·事实〕

> 本节只写结论与判据；为什么放弃、踩了哪些坑的长理由记在该工作区记录区那份「2026-12-06 stale-guard 增强废弃」台账里，不复述。

**结论一：生产版 stale-guard 本来就拦得住用户最初担心的那个场景，增强不需要。** 「A 读 → B 改 → A 用旧副本写」在本卡「二、写前版本比对」这套指纹闸下会被拒 `FS_STALE_WRITE_BASELINE`，实测 B 的内容存活。之前用来驱动修复的 `P1-a` 用例是**伪用例**：它的 `desired` 恰好是 `baseline.content` 的真前缀（`"v1\nbase\n"` 是 `"v1\nbase\nmine\nother\n"` 的前缀），按「纯删尾部」规则本来就该放行，而且那一轮磁盘内容 == 基线，根本没有「别人的新增」可被抹掉——拿它当「守卫失灵」的证据是错的。

**结论二：本期试过的 stale-guard 增强全部不进生产。** 具体是 `allowFullReplace` 显式声明、部分读不允许整份写这两条；理由不是「优先级低」，是它们解决的是伪用例、真场景已被既有指纹闸覆盖。生产版 `blackpig-file-guard.mjs`（69,290 B，2026-12-06 实测）**从未包含**离线迭代时引入的致命 bug（`fs/observed` 监听器引用了 `if` 块内的 `const fsService`，作用域越界，每次 read/write 抛 `fsService is not defined` 被 catch 吞掉 ⇒ 基线永远记不上）；那条 bug 只存在于 142,734 B 的离线迭代版里。

**结论三（待办，未修复）：真正存在的漏洞只有一条**——「A 读 → B 追加 → A **重新读** → A 用旧副本写」。A 重新读会把基线刷成 B 追加后的版本，之后 A 拿自己手里那份旧副本写，指纹对得上 ⇒ 放行 ⇒ 实测 B 的内容被抹掉。**判不了的原因**：纯文本 + 指纹里没有任何字段能表达「这次写是基于哪一次读的内容」，指纹一致就必然放行。要判它得**换信号**（例如记录每次读到的内容摘要并比对该次写的基线来源，而不是只比文件指纹），这属于新机制，尚未设计、尚未实现。**本节写的是「未修复」，别当成「已修复」。**

**两条必须记住的手法教训（下次做离线 E2E 之前先看）**：
- **homedir 必须隔离**：离线驱动 / 调试脚本若没把 `HOME`（`USERPROFILE`）指到临时目录，基线会写进真实的 `~/.dsh/blackpig-stale-guard/`。本期发生 4 次这种污染（各轮已自行清理），并留下 15 个指向已删 `_tmp` 路径的孤儿基线记录。判据：跑离线脚本前先确认它打印的 homedir 是临时目录，跑完再数一遍真实目录的 `.json` 条数没变。
- **「全绿」可能是空转**：离线 E2E 若桩化 `@deepseek-ai/dsh-fs` 失败，守卫会在第一行就 `return 'pass'`，于是全部用例「通过」而实际一行判据都没执行。判据：E2E 必须至少有一条**应当被拒**的用例真的被拒（拿到 `FS_STALE_WRITE_BASELINE` 之类的错误码），只有「全放行」的全绿不算数。

## 附：复跑

机制验证要跑在**宿主运行时**（`ELECTRON_RUN_AS_NODE=1` + 临时 `DSH_HOME` + `DSH_BLACKPIG_FILE_CLAIM_TTL_MS=3600000`）；复现脚本已随 `_work` 清理，方法见本节描述；用普通 `node` 跑会 import 不到宿主 `.asar` 内的 `cordis` / `dsh-fs-local`。

## 五、声明票、scope 并发与拒绝释放（2026-12-17 离线 livetest 验收口径）

本节是**声明票（scope 声明）与并发写守卫的当前口径**，只记 2026-12-17 在 `_bp-vhome` 真离线宿主（假 provider `bp-probe`、三 HOME 隔离）的实测与报告原文；不是发布宣告，也不代表生产已更新。旧结论（`valid[0]` 取第一张票、FIFO 放行）已被下列实测替代。证据：`_bp-vhome\evidence\_integration-20261217\integration-result.json` 的 D 组 12 项、`_bp-vhome\evidence\_acceptance-20261217-r4\acceptance-result.json` 63/63、`_tmp\bp-handoff-audit-20261217\integration.md` 的 D 段与 `implementation.md` 的 R2/R3 行、`_bp-vhome\evidence\_r1-r3-20261217\r2-downstream-result.json`（R2 真管道 5/5）。 〔2026-12-17 改·事实〕

- **声明票是什么**：黑猪树里的写类工具调用必须先有 `blackpig_scope` 声明的票（除非在读豁免表、或工具能从参数推目标自动声明）；票只挂在 `scopePending`，**声明不等于占锁**，一次真实写调用才从票里取 claim 并占目录，调用结束（post-execute）按 ticketId 幂等释放。`uses:1` 的票被真实调用消费一次后即失效、无限票可被后续调用继续用；`blackpig_scope({ drop: "<scopeId>" })` 撤销的是**未用的声明票**（只动 `scopePending`，不碰在飞 claim）。〔2026-12-17 改·事实〕
- **多票歧义 → `scope-ambiguous` 拒绝，不是 FIFO 错锁**：同一会话同时开了多张可写声明票、而这次调用（典型 `pwsh`）无法从参数推出目标时，守卫**不猜**，拒绝并给出 `scopeId => 目标` 列表 + 「pick one / drop with `blackpig_scope({drop})` / narrow」下一步。真实 worker 管线（D 组）：无限 A（`0975d16b`）先声明、B `uses:1`（`ee293576`）在后，`pwsh` 写 B 被拒 `multiple scope declarations`，**没产生 pre-execute 观察、没生成文件**；随后真实 drop A，再重试**同一个 pwsh** 成功写出 B 文件，pre-execute 观察到 claim `dirKey=…/scope/b, owner=worker-id8`，pending 里 `uses:1` 的 B 票已消费（A 目标无文件）。文案里工具名当时是 `"this call"` 而非 `"pwsh"`，属已记录未改的观察，不改变拒绝码与可操作下一步。〔2026-12-17 改·事实〕
- **readOnly + 可写票同时存在时取可写票**：同一 worker 先 `blackpig_scope({readOnly:true})` 再声明可写票 C（`uses:1`），真实 `pwsh` 写 C 成功，pre-execute 观察到 C 的 claim 属于该 worker；旧逻辑取排在前的 readOnly 票直接放行写的问题已修。readOnly 票只放行不 claim、不占锁；从 `valid` 列表按 index 移除用尽的票。（D7）〔2026-12-17 改·事实〕
- **同树同目标竞争**：同树两真实 worker H/K；H 先声明 C 并 `pwsh Start-Sleep 14` 占住，K 声明 C 后真实 `pwsh` 被拒，错误点名 `overlaps a directory lock … held by another worker in the same session tree (childSessionId=<H 全 id>, holding for 0s)`，K 没写文件。H 结束并释放后**新 worker K2** 重新声明 C + 写成功，真实 claim owner 是 K2；**同一 K 失败后未自动重试，「同一 worker 同 turn 重试」没有单独成功样例**。方向：释放后才能重试，别把「新 worker 成功」说成「失败自动恢复」。（D9/D10）〔2026-12-17 改·事实〕
- **拒绝 / 下游失败也须释放 claim**：R2 真宿主确认「下游 `tools/pre-execute` 抛错后宿主不发 `post-execute`」，旧路子会留 claim 到 TTL/判死；修法在 guard 自己的 pre-execute `catch` 里错误继续向上传播前，`findActiveCall` + `releaseScopeTicket`（幂等）主动释放刚取的票、删 `scopeActive`，非本模块异常不再「warn + 放行 + 二次 next」而直接 throw；单次 throw、无 next 重入。R2 真管道 **5/5 PASS**（DS.1 throw 真发生、DS.3 抛错时 claim 在持、DS.4 结束后无该 worker claim、DS.5 无 next 重入）。**模块自己的拒绝**（`scope-ambiguous` / `scope-required`）在取 claim 前抛出，不占锁、也不消耗声明票；`takeScopeDeclaration` 只有实际接受调用时才移除 `uses:1`。〔2026-12-17 改·事实〕
- **边界**：本节实测均假 provider、真离线宿主、全在 `_bp-vhome`；未验证生产 live、真模型供应商、网络审批、真实用户（审批表是用精确表形状做的 TEST-ONLY 注入，见《黑猪六条派活硬闸》的「2026-12-17 回合收尾当前口径」节）；没有 `read-error` 的周期自动恢复（恢复是重放真实 `subagent/end` payload 测试）。真宿主旧 R2 注入是真实 `tools/pre-execute` 下游抛错（不是 read_image 工具体错误），但重放/注入本身只用于离线验收。**声明票超时/判死回收仍在**（`agent/disposed`、`agents.get` 未知不放行释放、TTL 兜底）；该机制的旧段（§一·1.4）保留其当时事实，按本节覆盖其过期处。〔2026-12-17 改·事实〕

## 六、只读 shell 命令免票 + 受控工人 scope 提示（2026-12-18 r14 发布口径）

本节只记 q20 在 r12n 之上新增的**只读免票**与**工人提示**口径；证据为 `_bp-vhome` 真离线宿主（假 provider、三 HOME 隔离）的 r14 结果。r14 撤销了 r13 的查看器白名单/目录打开/启动/外部 CMD 豁免（`parseTrustedViewers`/`DSH_BLACKPIG_TRUSTED_VIEWERS`/`node:fs` 全部移除），并已同版本发布 v1.2.0 装回生产（commit `30b7377`、tag object `58f0c960…`、asset 675,516 B / sha256 `39e8f34e…`；**未重启**）。证据：`_bp-vhome\evidence\_tool-first-20261218\r14\`（q20 27/27、tool-first 27/27、q19 4/4、q19-near 10/10）、`r14b\`（LF 归一化后复跑同结果）、`_tmp\bp-r13-release-20261218\evidence\release-r14-summary.json`；独立回归 `_tmp\bp-scope-read-20261218\regression.mjs` **206/206**。〔2026-12-18 改·事实〕

- **只读命令免票是逐命令判定，不是工具级豁免**：`SCOPE_EXEMPT` 只加 6 个已核只读工具（`cordis_inspect`/`list_subagent_models`/`schedule_list`/`schedule_view`/`video_help`/`video_danmaku`，39→45），`pwsh`/`cmd` **仍不在**表里；判定在 `takeScopeDeclaration` 之前完成：仅当整条命令确证只读（PowerShell 白名单只读 cmdlet/别名、CMD 内部只读内建、静态本地路径、单条只读管道）且平台为已验 `win32` 才 `exempt`（不消耗票、不占目录锁）；任何动态、重定向、混合、脚本块、未知命令/参数、UNC/设备/ADS/provider、symlink 目标、多段非只读管道一律 `shadow`（记录后继续走原票闸）或 `none`（走原票闸）；**按名称解析的外部 CMD（`cmd-external-not-exempt`）、嵌套 shell（`nested-shell-not-allowed`，先于重定向判定）、查看器与目录打开/启动（`launch-not-exempt`）一律回原闸**。`video_probe`/`video_locate` 不进表。影子统计只存 tool/shell/reason/readCandidate，≤16 条，不记命令全文。**写锁、审批、既有声明与 `scope-required` 默认拒绝方向均未放宽**。〔2026-12-18 改·事实〕
- **受控工人的两处提示只改描述与提示，不改判定**：仅对确证黑猪树（非根）且工具面含 `blackpig_scope` 的工人，在 agent 自己的 scope 注册一份 `pwsh` 影子定义（描述开头加「本回合首次非豁免 shell 命令前先 `blackpig_scope`；读用 `readOnly:true`、写用 `paths`/`dirs`；新回合重新声明」；execute/参数照抄宿主定义），并注册独立 runtime-context 开场提示快照（`order 1015`，`Shell check: before using pwsh, call blackpig_scope first - see the pwsh tool description.`）。普通会话/根协调者不注入；复用 follow-up turn 仍各出现 1 次、不重复；不改宿主安装文件。〔2026-12-18 新建〕
- **`scope-required` 缩短但保留事实**：`cannot run "<tool>": no blackpig_scope declaration. Declare first: read -> blackpig_scope({readOnly: true}); write -> blackpig_scope({paths: ["C:/work/out.txt"]}) or blackpig_scope({dirs: ["C:/work"]}) (absolute local paths; uses: N caps calls; this turn only). Do not retry this call unchanged - declare first.` 错误码 `scope-required`、命令占位与 `readOnly`/`paths`/`dirs`/`uses` 事实保留，并给出正确只读/写入例与「不要原样重试」；旧长句不再出现。〔2026-12-18 新建〕
- **readOnly 违规提示在冻结结果上的回传**：宿主 0.3.0-rc.4 的 `write` 结果对象/`content` 数组不可原地改；守卫仍计数 `readOnlyViolations`，并在 `tools/post-execute` 用 accept decision 回传同一句 `[READONLY-VIOLATED]`（只报告，不拒绝、不改变结果成败）——未放宽任何判定。该回退在 r13 q20 探针中实测（`readOnlyViolation.hasTag=true`、`violations=1`）。〔2026-12-18 新建〕
- **下游 pre-execute 异常释放补修（2026-12-18 r13）**：§五所述「catch 里主动释放」在代码里是 `return next()`，在 async 监听器里不会接住下游的异步拒绝；r13 探针实测：非豁免写命令（已取票+claim）遇到下游抛错时，下一个 `agent/pre-step` 仍能读到 claim/active（atThrow claims=1 / active=1），直到 agent 销毁才消失。改为 `return await next()` 后同一探针显示下一个 pre-step 已清空 claim/active/pending 且目标文件未生成（S15）；只补齐注释承诺的释放，不放宽任何放行判定。〔2026-12-18 新建〕
- **本次未验**：真实 provider/付费/GUI 未验；Linux/macOS 命令只记 shadow；PowerShell 5.1 未实测；外部 CMD 程序按名称识别、一律回原 `blackpig_scope` 闸（PATH/cwd 劫持与 OS 缓存副作用未归入本闸）；查看器/目录打开/启动只测静态分类与回退拒绝，未实际弹窗；六项工具在 standard / video-reviewer 受控工人上实测，其他组合未逐一验证；r14 包已装回生产但 DSH **未重启**，运行实例仍为旧插件。〔2026-12-18 改·事实〕
- **1.2.1 把上面两句提示改长（2026-12-20 已发布 v1.2.1，装入 desktop profile 并 19:50 重启）**：§六 那两句常量在 1.2.1 里改为 `SHELL_DESC_PREFIX = 'Before the first non-exempt shell command in this turn, call blackpig_scope first: readOnly:true for reads, paths or dirs for writes; omitting uses means unlimited calls this turn; re-declare on a new turn or when its uses are exhausted (a dropped ticket is void). '` 与 `SHELL_OPENING_HINT = 'Shell check: before a non-exempt pwsh call, call blackpig_scope first - omitting uses means unlimited calls this turn; re-declare on a new turn or when its uses are exhausted - see the pwsh tool description.'`；读法：**省略 `uses` = 本轮不限次数**，**新轮**或**声明票的 `uses` 用完**都要重新声明，**票据被 `drop` 即作废**。仍只改描述与提示：`non-exempt`、`readOnly`、`paths` / `dirs`、`drop` 的语义与任何放行判定均未改；1.2.1 包内 `verify.ps1` 的整串断言与两条旧串反断言同批同步（包内 `verify.ps1 -Profile verify -StrictSizes` FAIL0/WARN0/exit0）；1.2.1 已装入并重启，运行态 pwsh 提示匹配（见《黑猪六条派活硬闸》§六 重启后运行态证据）。 〔2026-12-20 改·事实〕

### 2026-12-29 文档现行版本 1.2.26→1.2.30（文档同步）〔2026-12-29 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-29 | docs/blackpig-file-guard-design.md:3,6,15 | 现行版本 | 1.2.26 | 1.2.30 | package.json version=1.2.30；docs/blackpig-file-guard-design.md 现查 |
