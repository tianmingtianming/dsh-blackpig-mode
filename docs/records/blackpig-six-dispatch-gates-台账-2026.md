关键词：黑猪六条派活硬闸 台账, 重写前全文, 2026-12-29 归档, 旧版本/事故证据

# 黑猪六条派活硬闸·台账（2026）

本台账 2026-12-29 新建：主卡 `blackpig-six-dispatch-gates.md` 同日精简重写为现行短卡。本文件保存**重写前全文**（76,414 B / 229 行，最后复核 2026-12-27），作为历史与证据；被后续版本废止的闸门、参数、版本、字节只作历史，现行口径以主卡为准。

---

（以下为重写前全文）

关键词：黑猪六条派活硬闸, blackpig_start_task 首派, budget:token_limit, deadlineMs, model_index, 四类 token 分计, 80% 双端提醒, 不自动停止, duplicate-task, failure-not-delegated, INPUT 路径相关性复用闸, input-paths-unparseable, reuse-path-unrelated, 看门狗只 followup, 提醒走 snapshot, checking-needs-worker, 清单进度硬规则, progress_update 结项, 无 report_mode, 无 basis/reason, 无可见 close, question-required, question-workers-pending, 待齐 worker 状态机, empty-report, PENDING, send_to_subagent 续跑重登记, accepted rearm, dispatch-only 清单, 原始请求绑定, 会话面板；历史旧闸仅见按日期标注段 〔2026-12-26 改·事实〕
场景：要核对黑猪协调者派活的六条机制、看门狗行为、brief / task / reuseId / 失败改派四条派活闸、INPUT 路径相关性复用闸（含方向敏感匹配判据）、清单进度工具（`blackpig_progress_update`）的硬规则、待齐 worker 提醒 / 结算状态机，或判断某个拒绝码为什么会触发时读本篇；现行派活与结项参数以 §七、§九的现行口径为准，其余按日期标注的 1.2.x 段落只作历史。 〔2026-12-26 改·事实〕
结论（现行以本条与 §九 为准；旧日期段落只作历史，不作为现行操作）：六条机制共同把「靠模型自觉」换成工具侧可检查的硬判据；文件守卫的损坏原理与实现另见《文件并发写损坏与文件守卫实现》。看门狗只 followup、绝不 interrupt；**状态类提醒走 runtime-context snapshot，followup 只做唤醒（如预算 80% 唤醒）**；③④⑤⑥ 的拒绝码分别是 brief-not-structured / duplicate-task / reuse-mode-mismatch / failure-not-delegated。**复用闸已升级为 INPUT 路径相关性一闸两分支**（`input-paths-unparseable` / 相关才逼二选一且拒活列 id8+路径+kind / 「相关」按方向敏感判（祖先目录不算、`search` 要具体文件、只搜过上级目录只提示不拦）/ 不相关 `reuseId` 只软提示 `reuse-path-unrelated`），权威全文现查《黑猪名册与派活硬判据》的「INPUT 路径相关性复用闸」节。**清单进度工具只记已派任务（dispatch-only）**：`consultation` 例外与错误码已移除；`answered` 不再要求 `basis` / `reason` 字段（两字段已删除），结项由 `blackpig_progress_update` 完成；`blackpig_start_task` 建项时把该条绑定到最近一条真实人类 `user/message`（`item.request`），面板不再显示该字段，后续追问不覆盖；renders `worker <id8>` 与报告状态；`question-workers-pending` / `answered-without-dispatch` / `checking-needs-worker` 保留。紧凑会话面板只读 `/blackpig-session-panel/get`，仅 root `blackpigmodel` 挂载，standard/child 不挂载。2026-12-19 r6 的发布与验收是历史记录；现行版本与运行实例现查《插件维护笔记》的「现行基线」节黑猪行。 〔2026-12-26 改·事实〕

# 黑猪六条派活硬闸（dsh-blackpig-mode）

本卡最近全文复核：2026-12-26（通读全卡；现行口径与旧日期段落冲突处以本段及 §九 为准）：派活入口为 `blackpig_start_task`（`blackpig_subagent_preset` 删除、`blackpig_new_task_list` 改名，一次只派一个 worker）；不传 `report_mode`，补证走普通 `blackpig_send_to_subagent` 消息；无 `basis` / `reason` 字段、无可见 `close`，任务结束由 `blackpig_progress_update`；预算只有显式 `budget:{token_limit}`（无默认、四类 token 分别计量、缓存 token 计入，worker 每 20% 刷新同一快照，协调者 80% 快照并在空闲时每 worker 唤醒一次、>100% 仅更新快照，只提醒不自动停止，不展示调用/step 计数）；`deadlineMs` 显式必填无默认、超时只提醒；`model_index` 必填，模型池多选但每次派一个、每模型推理上限、全局备注仅给大脑参考；复用筛选条件保留。以下按旧日期标注的 §六、§七、§八等口径均只作历史记录，不作为现行操作。 〔2026-12-27 改·事实〕

本卡 2026-12-27 局部复核（黑猪 1.2.10 预算口径）：仅更新本节摘要与 §九预算行的 80% 协调者唤醒、>100% 仅快照、先向 worker 询问再自行决定及展示字段收紧；其余段落未重新核实。 〔2026-12-27 改·事实〕

【历史·不作为现行操作】本卡 2026-12-21 局部复核（1.2.2 候选整合，**仅仓库 + 离线探针准备，未发布 / 未装生产 / 未重启**）：新增第七节，记录 CLOSE 只认结构化 `close: true`（正文 `task: <slug> CLOSE` 不再被猜成控制调用、无 `close: true` 的 `<slug> CLOSE` 拒 `close-requires-flag`）、用户面板选择的子代理思考强度硬上限（`effort-ceiling-exceeded` / `effort-ceiling-unverifiable`）、问题 worker 超时扫描归 task-list 与重启最小恢复、派活台账 50 条上限的淘汰顺序与被淘汰 slug 具名回执；第六节 1.2.1 的「正文 CLOSE 即控制调用」口径**已被第七节取代**，只作 1.2.1 历史事实；其余段落按各自日期，未重新核实。`close: true` 与相关拒绝码现均已退出模型可见参数，不复为现行操作。〔2026-12-26 改·事实〕

【历史·不作为现行操作】本卡 2026-12-24 局部复核（黑猪 1.2.4 面板续派历史；§七 的「未发布」旧状态按发布事实更正）：accepted 续跑（`blackpig_send_to_subagent` 真被宿主接纳）时，**只有 `dropped` 条目永不重开；真挂到该 child 的 `answered` 条目回退成 `checking` 并清掉上一轮的 `basis` / `reason`**（续派 = 这件事又有活人在做，面板不再显示「已完成」），旧口径「`answered` 问题不重开」作废；§七 标题与首段改为已发布口径（1.2.2 于 2026-12-21 发布、2026-12-22 用户重启验证；当时版本 1.2.5）；其余段落按各自日期，未重新核实。清 `basis` / `reason` 只是旧字段的历史行为，现行无这两字段〔2026-12-26 改·事实〕

【历史·不作为现行操作】历史复核记录：2026-12-17 全文复核、2026-12-19 局部复核（当时把任务清单改为 dispatch-only、移除 `consultation`、`answered` 当时改为独立小写 `basis`/`reason`、新增会话面板与原始请求绑定；该 `basis`/`reason` 写法现已被删除，仅作历史）。当时离线 r6 11/11、回归 12/12 通过，随后已按授权发布并装回生产 profile（commit `0fa03b3`、annotated tag object `9dd39354…`、tgz 679,959 B / `607DB69F…4B9A`、包内 StrictSizes 通过、装后 temp-278 `dsh-verify` PASS），**未重启，运行实例待重启激活**。**2026-12-17 11:10 原地覆盖的最终 1.2.0 是当日生产状态；「2026-12-17 回合收尾当前口径」节的新验收只属离线 livetest 工作副本，未发布、未改生产。** useSession selector 修复（23,698 B）→ 下拉紧凑布局（23,397 B）→ 恢复模型名（23,582 B）→ `createPortal` 两级菜单 + `reasoningEffort`（client 40,839 B / Host 24,256 B）。Release v1.2.0 asset 615,186 B / sha256 `8d40b17c…ec60`，annotated tag object `7377e81e…` → commit `b7be2d0`；当时生产已重装（25 文件 vs tgz bad=0、bundles=19、spec URL、lock integrity `sha512-7T/aJk…+ow==`），包内 verify FAIL0/WARN0 exit0、`dsh-verify` PASS exit0（entries 277 / baseline 277）。当时重启：旧主 PID 29436 → 新主 PID 33516 / Web 57672（另 57673–57675、8326），重启后 `dsh-verify` PASS、asset 200 / 40913 B / rev `e64ff4314a72`（含 `createPortal`、`reasoningEffort`），生产窗口截图显示按钮「子代理 DeepSeek V4.1 …」单行、内置模型名完整可见。当时离线真实浏览器 UI e2e 37/37 PASS（16 张截图，`_bp-vhome\evidence\_subagent-model-20261217\ui-offline-20261217\`）。** 〔2026-12-26 改·事实〕

> 〔2026-12-20 注·历史〕本卡上方及下文 2026-12-06 / 2026-12-17 等条目中出现的「原地覆盖」「版本号仍 1.2.0 / 1.1.0」只记录当时的发布做法与验收时点，是历史事实，不是现行操作依据。自 2026-12-20 起 npm 是正式发布目标：npm 同版本号一发布不可重发 / 覆盖（`E403` / `EPUBLISHCONFLICT`），每次发版必须先升 `version`——默认每次发版只升末位 patch（如 1.2.0→1.2.1、1.3.0→1.3.1），只有用户明确要求时才升 minor/major，用户没特别说明就默认 patch，不需再逐次询问；新建 annotated tag 与 GitHub Release 并 `npm publish`，旧「原地覆盖同版本」已废止；本卡的机制判据本身不变。 〔2026-12-20 改·事实〕

> 本卡讲六条机制的判据与拒绝路径。① 文件守卫的实现与并发写损坏原理现查《文件并发写损坏与文件守卫实现》；可复制的 brief 模板与 reuseId / fresh 复用判据现查《黑猪名册与派活硬判据》；INPUT 路径相关性复用闸的权威全文现查《黑猪名册与派活硬判据》的「INPUT 路径相关性复用闸」节。本卡另记 2026-12-09 新增的清单进度硬规则——它不算第七条机制，但同属「工具侧可检查、有拒绝码」这一类，故与六条同处一卡。 〔2026-12-09 改·事实〕

## 一、六条硬机制总览

| # | 机制 | 触发 / 效果 | 错误码 |
|---|---|---|---|
| ① | 文件守卫 `blackpig-file-guard.mjs` | 同一文件已有别的 worker 认领时，拒绝第二次 `write` / `edit` | **`FS_CLAIMED_BY_PEER`** |
| ② | 看门狗 `blackpig-watchdog.mjs` | 工人长时间静默时只用 `followup` 唤醒，**绝不 interrupt** | 无错误码；不拒绝、不杀会话 |
| ③ | brief 三段校验 | `blackpig_start_task` / `blackpig_send_to_subagent` 的 brief 缺 `TASK` / `INPUT` / `OUT` 任一段即拒 | **`brief-not-structured`** 〔2026-12-01 改·文字〕〔2026-12-26 改·事实〕 |
| ④ | `task` 必填 + 派发去重 | 同一调用方下同一 `task` 已有存活 worker 时拒绝再派 | **`duplicate-task`** |
| ⑤ | `reuseId` 模式一致性 | 被复用 worker 的模式与传入 `preset` 不一致时拒绝 | **`reuse-mode-mismatch`** |
| ⑥ | 失败必改派闸 | 协调者刚有工具失败，下一次派活的 brief 未含失败错误原文片段（≥16 连续字符）时拒绝 | **`failure-not-delegated`** 〔2026-12-16 改·事实〕 |

同一版人格从 **8,105 字符压到 7,285 字符**（约 2,026 → 1,821 token，按字符 / 4 粗估；2026-11-27 实测）。人格不是第七条机制，但它是六条闸的说明书，长度会直接影响每次请求成本。 〔2026-12-04 改·事实〕

> ① 的完整机制、陈旧读改写原理、验证输出与写前版本比对现查《文件并发写损坏与文件守卫实现》；本卡只保留它在六条体系里的位置与错误码。

## 二、② 看门狗：只 `followup` 唤醒，绝不 interrupt

`blackpig-watchdog.mjs` 的职责是发现「工人还在，但长时间没有任何动作」，然后发一条 `followup` 催它继续。**它绝不调用 interrupt，绝不杀 worker**——看门狗自己判断错时，代价只能是一条多余的提醒，不能是把正在干活的工人打断。2026-12-10 起它还多了一类职责：子会话 turn 以非 `completed` 结束、且收件箱还有未领消息时补报结算缺失（`[SETTLE-MISSED]`）——这是「宿主永远不结算」那条漏报的兜底，判读与修复按《DSH GUI 卡死：先判层，再动手》的「结算漏报」节现算。 〔2026-12-11 改·事实〕

- **四证判活**：① 生成中；② 工具在飞；③ job 在跑；④ 等审批。四项**全空**才按静默处理；任一项存在就视为「有活物证据」，不报。
- **默认静默阈值**：600 s；env `DSH_BLACKPIG_WATCHDOG_SILENCE_MS` 可覆盖。
- **限次**：同一段静默最多发 **2 条** `followup`；发满后不再刷屏，等工人自己恢复或会话结束。
- **错误码**：无。它不产生拒绝，也不产生中断；验证看的是「该报时有没有 followup」和「真会话里有没有误杀」。

**已验证与未验证必须分开说**：

- 已验证：单元测试 **6/6**（含变异测试）；真会话里「不误杀」——工人阻塞在 `wait_agent`、静默超过阈值时，没有收到 `WATCHDOG-STALLED`、没有被杀、没有 turn/end 或 stop/interrupt。
- **未真实触发**：看门狗「该报时会不会报」没有在真实挂死工人上触发过。离线环境造不出「四证全空」的挂死工人；`wait_agent` 本身属于「工具在飞」，按设计就不算卡死，所以拿它做触发测试必然不中。这是覆盖缺口，不是「已验证」。

### ②-补：提醒类输出一律走 snapshot，不走永久消息

**为什么**：`followup` 一旦发进历史就**永久留在上下文里**，哪怕状态早已恢复，模型每次读到的仍是「现在还是这样」的旧结论。所以**状态类提醒不能发 followup**。

约定（2026-12-04 起，四个模块统一）：

| 模块 | 提醒内容 | 现在怎么呈现 |
|---|---|---|
| `blackpig-watchdog.mjs` | `[CTX-HIGH]` 上下文高压 | runtime-context snapshot（可撤回、内容变了自动替换旧快照） |
| `blackpig-file-guard.mjs` / `guard-v10.mjs` | `[STALE-GUARD-OFF]` 与「guard 未生效」 | snapshot；唤醒仍发一次 followup，但**正文只说「去看本轮快照」，不带标记、不陈述状态** |
| `blackpig-msg-ack.mjs`（新） | 消息已读回执 + 超时告警 | snapshot，**不累积**（同一状态只占一个位，不随轮次叠加）；超时那一刻另发**一条** `[MSG-ACK-WAKE]` followup 唤醒发送方（同一 messageId 只发一次）；`timeout` 不是终态，迟到的 `claimed` / `discarded` 仍可确认并把 overdue 告警从快照撤下，已发唤醒不重置、不重复唤醒 〔2026-12-16 改·事实〕 |

〔2026-12-04 改·事实〕

- **snapshot 文本只许放离散量**：宿主去重是 `deepEqualJson(上一条 sections, 本条 sections)`，整组逐字节相同才不发。把随时间连续变化的量写进文本（秒数、`+N` 计数）＝**每个请求都新增一条快照**（msg-ack 实测：212 请求 207 次新增、累积 284,514 字符，96% 由它驱动）。判据：状态不变时渲染函数输出的 sha256 必须相同；复跑命令现查《黑猪终端验证环境 bp-vhome》的「msg-ack 快照文本」那节。 〔2026-12-04 改·事实〕
- **判据用词别撞车**：告警行里有「超时告警」，legend 里就不要再出现同一词组——探针/巡检用 `text.includes('超时告警')` 判告警，重复用词会让每条请求都被判成告警（msg-ack first-run 踩过）。 〔2026-12-04 实测〕
- **唤醒 vs 结论要分开**：要叫醒 idle 会话只能靠 followup（snapshot 不触发新回合）；所以「叫醒」用 followup、「结论」用 snapshot，唤醒文案里不许写结论。
- **`followup` 可以发给自己**（2026-12-04 实测，推翻「只存在子→父先例」的顾虑）：`Agent.followup()` 就是 `send(msg, 'next-turn', true)`，结构上不分「谁发给谁」，宿主没有 self 校验；空闲时调用 104 ms 内起新回合，且不会自激循环（回合数不增长）。所以「发送方是闲置的自己」这条路径成立——这是 msg-ack 超时唤醒能工作的前提。判据：`agent/status` 由 `idle` 变 `running`、`turn/start` 计数 +1 而 `promptsSent` 不变、出站体里出现唤醒正文。 〔2026-12-04 实测〕
- **唤醒前必须判可唤醒性**（学 watchdog 的 `parentWakeability`）：`agent.status !== 'idle'` ⇒ 跳过（正在跑就发＝纯打断，下一步组装自然有快照）；`agent.ctx.fiber.state` 为 4/5（DISPOSED/UNLOADING）⇒ 跳过（`followup` 会被静默丢弃，不抛错）；`status` 读不到按「在跑」处理。**跳过不算已发**，下一轮 sweep 还会重判，只有真发出去才记 `wakeSentAt`。 〔2026-12-04 实测〕
- 判据：查某个提醒「还在不在生效」，看**最新一次出站请求的 `runtime-context` snapshot 里有不有它**，不是去 grep 历史消息（历史里留着的是旧快照，不代表现状）。
- 三处补齐同款（缺一处就会漏发）：apply 末尾用 `agents.list()` **启动回填**、`fibers` Map 按 agent 去重、`agent/disposed` + `ctx.effect` 双路回收。**启动前就存在的会话永远等不到 `agent/created`**，只靠该事件装快照位必然漏。
- 端到端证据与逐 case 结果现查《黑猪终端验证环境 bp-vhome》里的快照化验证记录（关键词 `[CTX-HIGH]` / `[STALE-GUARD-OFF]`）。 〔2026-12-04 改·事实〕
- **生产状态分两步看**：改动先在 bp-vhome 离线副本做完并验过，**生产包同步与重启是后一步**，由用户决定；验过 ≠ 线上已生效。 〔2026-12-04 改·事实〕

## 三、③～⑥：四条派活硬闸

### ③ brief 三段校验 → `brief-not-structured`

`blackpig_start_task` 与 `blackpig_send_to_subagent` 的 brief 必须同时含三段： 〔2026-12-01 改·文字〕〔2026-12-26 改·事实〕

- `TASK:`：干什么；
- `INPUT:`：读哪些文件，绝对路径；
- `OUT:`：要什么回来，写明 `RESULT / EVIDENCE / FILES`。

缺任一段 → 拒 **`brief-not-structured`**，不派、不发；文案直接给可套用的三段模板。**只验格式，不验内容质量**——三段齐全但内容空洞，仍会放行。

#### ③-补：INPUT 路径相关性复用闸（2026-12-06，一闸两分支） 〔2026-12-06 改·事实〕

> 权威全文现查《黑猪名册与派活硬判据》的「INPUT 路径相关性复用闸」节；本节只留它与 ③ 的关系和拒绝码，避免同一事实写两处。

- ③ 只验三段格式；**INPUT 段里的路径在此处新增强制格式**：有实质内容却解析不到绝对路径 → 拒 **`input-paths-unparseable`**（空段 / `none` 放行）。
- 复用闸升级为**一闸两分支**：brief 有可解析 INPUT 绝对路径时只有碰过该路径的可续 worker 才逼 `reuseId` / `fresh` 二选一（拒活列 id8+命中路径+kind，强=`read`/`shell-read`/`search`、弱=`write`/`shell-write` 标「产出过此文件，未必读过原文」），无相关 worker 直接新建放行，`reuseId` 指向不相关 worker 只软提示 `degraded:['reuse-path-unrelated']`；brief 无 INPUT 路径时退回旧兜底（有可续 worker 就二选一）。**推翻 2026-11-30「拒活不列 id」旧口径，以本处为准。** 〔2026-12-06 改·事实〕
- **「碰过」是方向敏感的**：记录路径必须是 INPUT 本身或其子路径，**祖先目录不算**；`search` 还额外要求命中对象形似具体文件（`grep` 单文件算、`glob` 整目录不算），只搜过上级目录的 worker 单列成弱信号、**只提示不拦**。 〔2026-12-06 改·事实〕
- 端到端证据：`_bp-vhome\evidence\_inputgate-20261206\`，7 项 case A–G + GQ 全过；**该行为已随 `v1.1.0`（`blackpig-roster.mjs` 194,995 B / `5d3a20c8…`，原地覆盖、版本号仍 1.1.0）发到生产 profile**，方向敏感两处收紧另有真实派活回执证据（「另有 1 个可续 worker 只在目录级 search 里出现过该 INPUT 的上级目录…不算碰过该文件」）。 〔2026-12-06 改·事实〕
- **2026-12-11 起该分支多了两句**（**已同步生产（2026-12-11）**）：`related > 0` 且传 `fresh: true` 时回执追加一行 `[REUSE-MISSED?] <id8> touched this brief's INPUT (<kind> x<n>)`，提示改走 `reuseId`；新增可选 `freshReason`，没给理由**照常派活**、只回 `degraded: ['fresh-needs-reason']`（降级标注，不是拒绝），给了则连回显带写进现有派活台账。`reuseId` 分支、`reuse-choice-conflict`、`reusable-worker-exists` 一字未改。判定与文案的权威全文现查《黑猪名册与派活硬判据》的「INPUT 路径相关性复用闸」节。 〔2026-12-11 改·事实〕

### ④ `task` 必填 + 派发去重 → `duplicate-task`

每次派活都要带稳定标签 `task`（小写，空格转 `-`，只留 `[a-z0-9._-]`，≤64 字符）。同一调用方下，同一 `task` 已有存活 worker → 拒 **`duplicate-task`**，文案给**完整** `childSessionId`，可直接粘进 `blackpig_send_to_subagent` 补要求。`reuseId` 复用同一个工人不判重。 〔2026-12-01 改·文字〕

**边界**：去重依赖标签纪律；同一个活换个 `task` 名就能绕过去，这不是身份级去重。

### ⑤ `reuseId` 模式一致性 → `reuse-mode-mismatch`

复用一个既有 worker 时，它的模式必须与传入的 `preset` 一致；不一致 → 拒 **`reuse-mode-mismatch`**。两条出路：把 `reuseId` 指向同模式的 worker，或传 `fresh: true` 新开一个。不许一边复用旧 worker、一边假装换了模式。

### ⑥ 失败必改派闸 → `failure-not-delegated`

协调者某次工具失败后，下一次派活的 brief 必须派一个能处理的 worker 去解决它；做法是把失败的**错误原文**写进 brief 的 INPUT。**仅提及错误码或工具名不算处理**。判据只认失败条目的 `entry.snippet` 错误原文：brief 必须含原文本身或其中至少 **16 个连续字符**（大小写 / 空白归一）的片段；`entry.snippet` 缺失或为空时 **fail-closed** 拒，不用工具名 / 错误码放行。没提 → 拒 **`failure-not-delegated`**。立刻重试同一工具视为已处理。豁免：`ask_user_question`、派活工具自身失败、黑猪策略拒绝、`ABORTED` 系。 〔2026-12-16 改·事实〕

**已实测的盲区**：先用 `blackpig_file_info` 查不存在路径，返回 `status="missing"` 但 `isError=false`，**不记入 `failedSteps`**，所以⑥对「路径不存在」这类失败不触发。本次端到端是靠 `read_image` 读不存在文件、产生 `isError=true` / `FS_NOT_FOUND` 才验到⑥。 〔2026-12-01 改·文字〕

**端到端结果（2026-11-27 实测）**：③④⑤⑥ 均在离线真实会话中通过；② 未触发（原因见上）；① 的四条守卫判据通过。③ 的拒绝文案带 `reason: brief-not-structured`；④ 的拒绝文案带完整 `childSessionId`；⑤ 的拒绝文案指出旧 worker 是 `standard`、传入的是 `minimal`；⑥ 的拒绝文案带 `error.name=BlackpigFailedStep, code=failure-not-delegated`，brief 写明错误后放行。

### 三之补：清单进度硬规则与待齐 worker 状态机（`blackpig_progress_update`） 〔2026-12-09 改·事实〕〔2026-12-16 改·事实〕

清单进度工具也改成工具侧可检查的硬判据，三条规则都不靠模型自觉：

- 标 `checking` 必须带 `childSessionId`，且该 id 必须能在**本会话派活台账**（`blackpig-missions`）里查到；查不到、或台账不存在 / 不可读，一律拒 **`checking-needs-worker`**（fail-closed，不放过）。
- 标 `answered` 现行不再要求 `basis` / `reason` 字段（两字段已删除）；`note` 只作其它状态（如 `deferred` 必须带 note）的可选说明。从未派工的条目 `open→answered` 仍一律拒 **`answered-without-dispatch`**；`consultation` 首建分类与自主结项例外已移除。 〔2026-12-26 改·事实〕
- 清单渲染时，带 worker 的条目标 `worker <id8>` + `reported` / `no report yet`；`reported` 只看**该问题下这个 worker 自己的 `status`**（`reported` 才显示 `reported`，其余显示 `no report yet`），不再读 missions 台账的 `reportAt`——同一 childId 会被复用，按 childId 读 `reportAt` 会把上一个问题的旧报告错挂到新问题。 〔2026-12-11 改·事实〕〔2026-12-16 改·事实〕

**问题维度与待齐 worker 状态机（2026-12-16 口径）**： 〔2026-12-16 改·事实〕

- **登记**：root 协调者调 `blackpig_start_task` 必须带 `question`（某个清单条目的 id）：缺了拒 **`question-required`**，传了不存在拒 **`question-unknown`**。非 root worker 可省略 `question`，沿 `parentSessionId` 继承最近的、带 worker 条目的问题；找不到不拦派活，只是不登记。派活成功 / 复用成功后把该 `childSessionId` 登记到这个问题下（派活失败不登记）；`progress_update(checking, childSessionId)` 也是登记入口，把它登记成 `running` worker。成功回执末尾带 `[PENDING] <id>: N running`。同一 `childSessionId` 可以同时挂在多个问题下。 〔2026-12-16 改·事实〕〔2026-12-26 改·事实〕
- **状态与升级**：`running` → `reported` / `failed` / `empty-report` / `timeout`；`timeout` 不是终态，可被迟到的真实报告 / 失败 / 空报告升级为 `reported` / `failed` / `empty-report`；`failed` 可被迟到的真实报告升级为 `reported`；`reported` 不再被覆盖，`empty-report` 保持终态（空报告不能被后来的片段改写成有报告）。一次结算遍历**所有**挂着这个 childId 的问题逐项更新，不是命中第一个就停。**例外——accepted 续跑**：对一个已结算 worker 用 `blackpig_send_to_subagent` 发出的续跑一旦真正被宿主接纳（`messageId` 已确认，不是被拒回执），该 `childSessionId` 在**所有未丢弃问题**（`dropped` 的除外）下真挂到这个 child 的 worker 都重新登记为 `running`——刷新 `startedAt` / `deadlineAt`、清 `settledAt` / `settledReason`，并立即重算待齐提醒；**其中 `answered` 条目回退成 `checking`**（续派后该条不再算「已完成」）；后续报告按 `running → reported` 正常结算。〔2026-12-24 改·事实〕〔2026-12-26 改·事实〕被拒的发送不重登记；同一轮内 `empty-report` 仍是终态、`reported` 仍不被迟到片段覆盖；续跑后的新一轮如果仍无正文，会重新结算为 `empty-report`。 〔2026-12-16 改·事实〕
- **已知边界（`reuseId` 分支）**：`blackpig_start_task` 的 `reuseId` 分支仍是单 `questionId` 旧口径；同一 child 挂在多个问题时，经它复用只为传入的那个问题登记，**其他未结问题下挂着的该 worker 不会被重开**。能重开所有未结问题的是 accepted 的 `blackpig_send_to_subagent` 续跑。 〔2026-12-16 改·事实〕〔2026-12-26 改·事实〕
- **`answered` 硬闸**：该问题下还有 `running` worker 时拒 **`question-workers-pending`**；`reported` / `failed` / `empty-report` / `timeout` 先按已结算，不挡 `answered`。 〔2026-12-16 改·事实〕
- **待齐提醒**：watchdog 在每次结算 / 超时后重算，task-list 在回合开始、`answered` / `dropped` / `checking` 更新后也重算，交给 ctx-reminder 写进 runtime-context 快照（`blackpig:pending-workers`）。行里展示 running 明细（id8 + 真实耗时）与 failed / empty-report / timeout 计数；全部 `reported` 或问题被回答 / 丢弃后撤下。同一状态的 5 分钟同文去重按规范化文本比较，**忽略 running 行里易变的耗时秒数**（展示文本仍保留真实耗时）；worker 集合 / 状态 / 结算一有真实变化就立即推送新快照。 〔2026-12-16 改·事实〕
- **清单会话桶上限**：任务清单的会话桶最多 **256** 个（2026-12-16 源码值，会变）；超限先淘汰**没有 running worker** 的最旧桶，再淘汰其余最旧桶，当前会话始终保留。 〔2026-12-16 改·事实〕

**判断权仍在协调者**：一条活做完没有，由 AI 判；工具只查「有没有真 worker」这一件事实，不替模型下结论。 〔2026-12-09 改·事实〕

## 四、已知限制与验证边界

以下每条按实测状态写，不把代码推断或单元测试美化成端到端已验证。

1. 看门狗的「该报时会不会报」未真实触发：离线环境造不出「四证全空」的挂死工人；wait_agent 属「工具在飞」⇒按设计不算卡死。已验证的只有单元测试 6/6（含变异测试）+ 真会话里「不误杀」。
2. 工具内部死锁判不出：看门狗只看四证，工具自己卡在内部、但「工具在飞」仍算活物证据。
3. brief 校验只验格式：三段齐全不代表任务描述正确或可执行。
4. 去重依赖标签纪律：同一活换 task 名即可绕过 duplicate-task。
5. blackpig_file_info 盲区：查不存在路径返回 status="missing" 但 isError=false ⇒ 不记入 failedSteps，故⑥对「路径不存在」这类失败不触发；本次是靠 read_image 报错验的。
6. 普通离线 HOME / CLI 的端到端限制：preset 绑定要求有 scope 的 ctx，而 agent ctx 天生可能不带；有真 registry 时黑猪 compose 返回 null，不要 registry 时整行 pending，塞替身 provider 又会让子会话不带 preset；CLI 进不去 desktop，headless 明确拒绝 preset 会话。本轮六机制的真实会话验证是在宿主运行时 + 生产 profile 只读副本的专用 e2e2-home 里做的，不等于普通 dsh 离线 HOME 能复现；「dsh-verify PASS」仍不等于「黑猪功能能用」。
7. 验证覆盖：文件守卫端到端四条已通过（实现细节现查《文件并发写损坏与文件守卫实现》）；其余五条离线真实会话端到端为 ③④⑤⑥ 已通过、② 未触发（见上）。

## 五、2026-12-17 回合收尾当前口径（仅离线 livetest；未发布）

本节只同步 **2026-12-17 当天在 `_bp-vhome` 里验证的行为**（验收报告与证据见下），不改生产/发布状态，也不把本节当发布宣告；旧「三之补：清单进度硬规则与待齐 worker 状态机」的 2026-12-16 口径没写到的以本节为准；其中「全部 reported 即撤下待齐提醒」已被 5.1 的独立 REPORT-WAITING 行取代（PENDING 块撤下，但独立行仍在），5.3 的 read-error 是旧状态表没有的状态。当天三组验收：旧 `_integration-20261217` 49/49 是旧 REPORT-WAITING 文案的历史结果；新 `_integration-acceptance-20261217` **49/49** 是新文案整串回归；最终 `_acceptance-20261217-r4` **63/63 PASS**，`verify.ps1 -Profile livetest -StrictSizes` exit 0 / FAIL 0 / WARN 0（假 provider `bp-probe`、真离线宿主、三 HOME 隔离；证据 `_bp-vhome\evidence\_acceptance-20261217-r4\acceptance-result.json`）。报告 `_tmp\bp-handoff-audit-20261217\acceptance.md`（同日 `integration.md`、`ledger-fix.md`、`model-selection-fix.md` 为前序）；本卡不写跨文档行号指针。 〔2026-12-17 改·事实〕

### 5.1 `[REPORT-WAITING]`：报告已回、缺的是下一步决定

- `checking` 或 `open` 条目下**该题**所有 worker 都已 `reported`（至少一个 worker）时，快照在 `[PENDING]` 块之后单独出一行 `[REPORT-WAITING] <id>: all N worker(s) reported but this item is still checking|open. The report is in hand. Next, choose one: dispatch implementation or acceptance work on it (follow up the reporting worker with blackpig_send_to_subagent, or dispatch a new worker), mark it answered with a note, set needs_user with the reason, set deferred with the named dependency, or drop it. Do not answer from a partial report.` 两条（`checking`/`open` 只差 `still checking` / `still open`）都是**整行**（2026-12-17 新文案，410 B/行），旧 `; mark it answered with a note or drop it.` 已作废。它**不混进** `[PENDING]` 抬头（抬头原句是 `Investigation is NOT back.`，`[PENDING]` 只是行标签），也**不受**另一题还有 worker 在跑（busy）抑制：报告已回，不能再说成「没回来」。只要有 worker 还没 reported，就不出这行。整串验收：A6（真子会话报告 + 自动结算后，父真实出站 runtime-context 快照含此整行；`hasNotBack:false`、无 `[PENDING] q1`）、B10（两个 all-reported 题同现）、A18/B16（续派/恢复后再次出现）。〔2026-12-17 改·事实〕
- **报告回来不是二选一**：明确允许续派 / 续跟同一个 worker（`blackpig_send_to_subagent`）或另派 worker 去做**实现或验收**、带 note 标 `answered`、`needs_user`（写原因）、`deferred`（写具名依赖）、drop；也仍要求「不要用 partial report 作答」。不能说成只鼓励 answered/drop。〔2026-12-17 改·事实〕
- **`reported` 之后的续派会开新轮，不是改旧报告**：真实 accepted 的 `blackpig_send_to_subagent` 使同一个 child 的新 turn 开始、worker 回到 `running`、任务回到 `checking`（A12），旧 `roundId` 换新（真实 `subagent/start` 的 `runId`）；A13 missions 唯一行的 `reportAt`/`reportBytes` 清空并换新 `roundId`，第二篇报告（A16/A17，reportBytes 102、新 reportAt）只记新轮，不串旧轮；此时父快照回到 `[PENDING] q1: 1 running`，不是 REPORT-WAITING（A14）。真实 `progress_update answered` 后 trailing completed turn 的 IDLE-CHECK `2→2`、pending 文本空（A20），不留下无限唤醒。〔2026-12-17 改·事实〕

### 5.2 `[IDLE-CHECK]`：一次受控续办 + 明确暂缓

- 协调者一个正常 `completed` 的 turn 结束后（不是 turn/end 那一刻 agent 仍 running 时立即判），**等真实 `agent/status=idle`** 再判；若任务清单仍有未结（非 answered/dropped）条目且**没有任何真实等待对象**（本会话 worker running、后台 job、审批等待、收件箱 pending、active/armed 或 paused/blocked goal），才发一次 `agent.followup`（`source.kind='user'`）把协调者叫回下一轮。**2026-12-26（1.2.6）起 followup 正文改为短唤醒**：不再内联未决条目清单，只指向本轮 `blackpig:idle-check` runtime-context 快照；完整未决说明（条目、可做动作：派 worker、带依据标 answered、`needs_user`、`deferred`，不要只在正文里空等）放在 `blackpig:idle-check` 快照里（冻结、同一未决状态只唤醒一次）。判定按真实 `agent/status` / 等待服务读，定时 0/50/300ms 仅兜底；读失败（jobs/goals/inbox/审批表抛错）记 `*-unknown`，**不误唤**（宁可等下一轮，不抢真实唤醒）。〔2026-12-17 改·事实〕〔2026-12-26 改·事实〕
- **只发一次、按未决状态签名去重**：`idleWakeSignature` 以题 id/状态、worker 状态/child8/roundId、note 计算（不含时间戳/耗时）；同签名不重复 followup，不自激。`needs_user` 与 `deferred` 是明确等待、不唤；`deferred` 必须有 `note` 说明在等什么，缺则拒 **`deferred-needs-note`**；`open` 可释放回未结。一个真实待办解除（如 job 完成、wait entry 消失）或状态变化，允许再唤**一次**，再不变仍去重。任务无未结 / 全结清不唤。验收：真宿主 A20/B19 收尾后 wakes 不变，C3 运行 job 时 0、完成后的下一 turn 1、再不变仍 1；C8–C12 审批等待表形状、C13–C15 真实 `agent.inject` inbox pending 0、C16–C18 `jobs.list` / C19–C21 `goals.get` 读失败 0 且恢复后恰 1。〔2026-12-17 改·事实〕
- **审批/读失败/inbox 的边界（不要夸成真流程）**：livetest 未 compose dsh-multitask `approval-gate`，没有真审批卡可测；C8/C9 是按真实 `dsh-multitask:approval-wait:v1` 表形（`Map<sessionId,{n,at}>`）做的 **TEST-ONLY 注入**，C9 把表 getter 改为抛错、C10 恢复后测得行为；不代表真实审批工具 / 授权流程验过。**R1 `read-error` 之后生产没有周期重读**：验收靠 B14 用捕获到的真实 `subagent/end` payload（同 child/runId）重放 + 临时把读会话失败改为成功，才 `read-error→reported`；真实迟到重发这条自然路径没单独造。inbox 是真实 `agent.inject` 与真实 getter（测试注入消息、随后 `inbox.remove`），不是用户工具投递；jobs 用宿主真实 `jobs.start` / `list` / `get` 服务但不是用户 job 工具 / 终端后台命令；目标读失败是 **TEST-ONLY** patch `jobs.list` / `goals.get` 抛出，goals 测的是无 goal 的 root。全部为假 provider（`bp-probe`）、真离线宿主，**没有真实供应商网络 / 付费、没有生产 / 重启 / 发布**。〔2026-12-17 改·事实〕

### 5.3 `read-error` 与真空分开；自动 checking / 轮次 / 新旧报告隔离

- **读取失败单列 `read-error`，不是 `failed` 也不是 `empty-report`**：`captureLastReport` 在 live snapshot 不可用时走 `sessionQuery.readSession`，最多 3 次（有界）；三次都抛 → `read-error`，日志明确 `READ FAILURE, NOT AN EMPTY REPORT`（3 次读取 + 2 次 retry 警告，见 B8 的 4 条）。瞬时失败第 2 次成功读到真正文 → `reported`；正常一次读 → `reported`；真只有空文本 → `empty-report`。r4 父快照同时出现 `[PENDING] qP: 0 running, 1 read-error (the report could not be read; the worker is not failed or empty)` 与 `[PENDING] qE: 0 running, 1 empty-report`，同时 `qT` / `qN` 两条 `[REPORT-WAITING]`；没有把 read-error 显示成 `1 failed`。`read-error` 不是终态，迟到真报告可升级 `reported`（B14–B15 同 round、reportBytes 76）；`empty-report` 是终态、不被后来的片段改写成有报告。`read-error` 与 `empty-report` 对 `answered` 硬闸都按已结算，不挡回答（B18 已验）。〔2026-12-17 改·事实〕
- **成功派活自动 `checking`**：root 真实 `blackpig_start_task`（`question` 必填）成功后自动把该题置 `checking`，同一成功路径写 missions 台账（`checking-needs-worker` 校验靠它）；`reuseId` 复用成功同样走该路径、并写 `roundId`。失败 / 被拒派活不自动 checking、不写账。手动 `progress_update checking` 对已注册同 child 幂等：不换 roundId、不重置 startedAt/deadlineAt、已结算不复活。跨会话 / 假 child 在 `checking-needs-worker` 被拒（root2 worker 不可挂到 root1）。〔2026-12-17 改·事实〕〔2026-12-26 改·事实〕
- **轮次是新旧报告隔离的身份**：宿主真实 `subagent/start` / `subagent/end` 的 `runId` 记为 `roundId`；任务清单一题的同一 child 每轮记 own roundId，missions 条目同带 roundId。accepted 续跑（或 reuse 冷恢复）开新 roundId、清上一轮 reportAt/ctx 元数据；旧轮迟到的 `markReported` / `markCtxAtStart` / `settleQuestionWorker(...roundId 旧)` 都拒 / 不写，不会把旧报告贴到新任务；无 `roundId` 且同 child 有多个候选时 `markReported` / `markCtxAtStart` **返回 false 拒写**（比只取第一条安全）。旧轮迟到 / 跨会话假 ID 记 ledger-fix T11–T15 16/16；本轮 A 的真实续派同 child 更换 roundId、missions 同唯一行随新轮且第二篇 reportBytes 只写新轮（A12–A17）再次实测。**没有 roundId 的旧调用兼容路径只在无歧义（≤1 候选）时才写**；现行 watchdog / roster caller 都带 roundId。〔2026-12-17 改·事实〕

### 5.4 dispatch-only 任务清单、原始请求绑定与会话面板（离线 r6 已验；2026-12-19 已发布并装入生产 profile，未重启）〔2026-12-19 改·事实〕

- **只记已派任务**：`consultation` 字段、双标记解析（`BASIS:`/`REASON:`）与错误码 `consultation-immutable` / `consultation-basis-required` 已从 `blackpig-task-list.mjs` 移除；工具描述 / persona / `compat.mjs` 不再写「任务清单管用户交付物」或「未派活纯讨论也可作答」，未派活纯讨论不进入任务清单。普通问候不建清单、不触发 `[IDLE-CHECK]`。
- **结项字段（2026-12-26 现行）**：`blackpig_progress_update` 的 `answered` 不再要求 `basis` / `reason` 字段（两字段已删除），无可见 `close`；任务由 `blackpig_progress_update` 结项。`answered-without-dispatch` / `checking-needs-worker` / `question-workers-pending` 保留；`deferred` 仍需 `note`、`checking` 仍需登记过的 `childSessionId`。 〔2026-12-26 改·事实〕
- **原始请求绑定**：`blackpig_start_task` 建项时从调用方事件日志取最近一条真实人类 `user/message`（`source.kind === 'user'`，过滤 worker 报告、notice、`[IDLE-CHECK]` 等注入提醒），固化到条目的 `request`；同名覆盖不重置旧 `request`，后续无关追问不改变它。无参 `blackpig_query({})` 的 `liveCapture` 探针子代理（`reply OK`）与真实派活 worker 不同；有可续探针时真实派活需 `fresh: true`。旧条目无 `request` 时只按 `firstSeenTurn` 精确回退该回合人类请求，未知回退空，不误贴问候语或最新消息。面板 RPC `/blackpig-session-panel/get` 只聚合条目的 `request` 作为 `originalRequest`，不再读全局最新消息。 〔2026-12-26 改·事实〕
- **紧凑会话面板（生产历史 r6 与 2026-12-19 晚离线候选必须分开看）**：已装生产的 r6 仍在 `ModelGate`（`useSession(s => s.subagent != null)` 与 `agentPreset === 'blackpigmodel'` 门控）内把中文「会话」chip 与底部 Picker 放同一 `conversation.input.right`；弹出 `会话面板 / 仅派活 / 原始请求 / 已派活任务`，每条展示 `依据`/`理由`/worker 与状态；切换会话关闭弹层、清旧数据并用 `panelTicket` 丢弃迟到响应；standard 与真实子代理不挂载；不改侧边栏。**仅 `_bp-vhome` livetest 离线候选（未发布、未改生产包）**已把任务 chip 拆成独立 `PanelGate`，经真实 `ctx.slots.register` 注册在 `conversation.session.header.utilities`（右上标题栏工具流，order 30），而 `ModelGate`/「子代理」Picker 留在底部 `conversation.input.right`（order 0）；窄视口 chip 在 `innerWidth<900`（或宿主宽度不足）时转为只显示状态圆点的紧凑形态（`gap:0;padding:0 6px;justify-content:center`，自然占宽21px，旧圆点+▤为42px），完整摘要保留在 `aria-label`/`title`，面板点击/弹层不变；绝不隐藏或改动邻居、不改全局宿主 CSS。〔2026-12-19 改·事实〕
- **离线验收（2026-12-19，假 provider `bp-probe` + 真离线宿主 + 三 HOME 隔离 + 无头 Chrome）**：`_bp-vhome\evidence\_panel-acceptance-20261219-r6\acceptance-result.json` **11/11 PASS**（真实 `pr2` 绑定、后续追问不改写、legacy 回退、真实 child 父链接、独立 `basis`/`reason` 结项、未 mock 面板 RPC→GUI、子代理页加载完成 0 chip、返回 root 单任务与刷新）；`_bp-vhome\evidence\_release-regression-20261219\regression-result.json` **12/12 PASS**（真实缺 `question` 拒 `question-required`、未知 `question` 拒 `question-unknown`、未派活拒 `answered-without-dispatch`、未登记 child 拒 `checking-needs-worker`、真实 pending worker 拒 `question-workers-pending`、运行时无 IDLE-CHECK、报告后恰好一次 IDLE-CHECK 且同状态去重、双 root 会话隔离）；包内 `verify.ps1 -Profile livetest -StrictSizes` FAIL 0 / WARN 0 / exit 0。**2026-12-19 已发布并装回生产 profile（27 文件 / 1,963,061 B，与 Release URL 下载 27/27 SHA 全同；包内 desktop StrictSizes 通过；装后 temp-278 `dsh-verify` PASS/exit0），未重启；运行实例待用户/协调者重启激活。**〔2026-12-19 改·事实〕
- **离线候选新口径（2026-12-19 晚，仅 `_bp-vhome` livetest，未发布/未装生产/未重启）**：① **任务面板显示分组，取代全局 newest-first**：`client.js` 的 `panelDisplayGroup` 只按归一化 `item.status` 把 `answered`/`dropped` 归 `closed`，其余（`checking` 含 running 或 reported-only 待验收、`open`、`deferred`、`needs_user`、`failed`/`timeout`/`empty-report`/`read-error` 等未决错误、未知）全为 `unresolved`。`orderedItems` 只排序渲染副本：`unresolved` 恒在 `closed` 前，组内按原始 append-only 创建索引倒序（越新越前）；`data-task-index` 保留源索引，新增 `data-display-group` 仅诊断，不改 `items`/存储/ID/计数/独立状态标签（已完成 vs 已放弃等）。完成移入 closed（排到所有未决后）；重开回到 unresolved；最新创建项完成也只能进 closed，不能埋住更早未决；reload 稳定。实际 DOM 探针 `_bp-vhome\bp-probe\probe-grouping-ui-20261219.mjs`，证据 `_bp-vhome\evidence\_panel-grouping-20261219\ui\grouping-result.json` **9/9 PASS**（合成面板 RPC 夹具 + 真离线宿主/候选/无头Chrome；6 张实际 900×700 PNG；初始顺序索引 `8,7,6,4,3,2,1 | 9,5,0`，完成/重开/reload 等各态见结果）。② **布局/兼容**：底部 Picker 长 nowrap 模型名在 403×231 CSS 下曾把 fit-content 下拉撑到 808.5px（菜单框仅到391px）；候选菜单改为视口内定宽、选项 `width:100%;min-width:0;max-width:100%` CSS 省略。独立兼容探针 `_bp-vhome\evidence\_panel-slot-compat-20261219\ui\candidate\ui-result.json` 对最终候选 **44/44 PASS**（hash `452cc92f…`，63,729 B）。D8原样保留3静态+6运行时兄弟和全部命中检查、无断言弱化；修复为紧凑 chip 仅显示状态圆点，自然占宽由42px降到 **21px**（`gap:0;padding:0 6px;justify-content:center`），完整 aria-label/title 与弹层保留：最右测试控件 `header-dyn-after` 实测由399.08..423.08缩至378.08..402.08且可命中，候选280.72..301.72，9兄弟与候选全部命中、零重叠；面板真实点击可开，dialog 在视口内。D8基线对照：生产原r6客户端（请求拦截，header chip真实缺失）仅原生+9测试兄弟时maxRight409.08，超403视口6.078px但所有按钮中心仍可命中；无测试兄弟的生产原生单独maxRight355、零溢出；候选21px+原生单独maxRight355、零溢出、全部命中可开面板。人工9兄弟满载时原生「更多操作」410.08..438.08中心越界为宿主固定控件+过密夹具的容量边界，不通过隐藏/挪动邻居或改全局CSS硬压，已记录为剩余边界。P4独立压力8轮 alt→restore，单次真实点击首击均成功（8/8 alt、8/8 restore，事件带可信标志/时间戳），早先一次flaky未复现、未改Picker逻辑。其余覆盖四视口、真实 `ctx.slots.register` before/equal/after 兄弟、三 worker 行/长中文长 ID、单滚动体真实滚轮到底、Picker 实点选/恢复、原生主模型按钮 clicks、发送按钮仅命中不点击。③ 更新后的旧布局探针 `_bp-vhome\bp-probe\ui-panel-layout-20261219.mjs` 增加分组 oracle，对最终候选 **33/33 PASS**；真实未 mock header-slot 验收新跑 `_bp-vhome\evidence\_panel-acceptance-20261219-r6-header-r2-20261219\acceptance-result.json` **11/11 PASS**（U1 断言 chip 在 `[data-slot="conversation.session.header.utilities"]`、底部 `input.right` 无 panel；旧 `_panel-acceptance-20261219-r6` 保留）。候选 `verify.ps1` 已同步最终 client.js 字节 63729、分组/Picker 边界/D8紧凑圆点 needles；最终离线 `verify.ps1 -Profile livetest -StrictSizes`（三HOME离线）**exit 0 / FAIL 0 / WARN 0**，`client.js 63729 [OK]`，日志 `_bp-vhome\evidence\_panel-slot-compat-20261219\final-strict\verify-strict-final.log`。最终复跑：分组9/9、布局33/33（截图已改用CDP同会话实际尺寸，旧 after-* 不再误写1440×900；超矮滚动体最后一行高于视口时以底边+内边距可达为准）、header-slot未mock验收11/11。生产、发布、重启、付费推理均未触碰。　〔2026-12-19 改·事实〕

- **最终D8响应式迁移（2026-12-19晚，取代上条“21px圆点仍不够”的结论；仅离线候选，生产未改）**：最终`client.js` **82,902 B / sha256 `1cb19f0c…aae342`**。403×231 CSS/DPR1.5下原生「更多操作」在无候选基线中心可命中；任何正占位候选都会使其中`x`中心越界，故仅缩自己无法通过。最终`panelPlacement`用真实中心元素命中检测所有非本控件按钮；不达标时只注销自己的`header.utilities`注册（不留flex gap）并把原「会话面板」入口作为带实时摘要的`menuitem`放入既有底部Picker菜单，真实点击关闭菜单并打开同一个既存dialog（`data-dsh-blackpig-panel-dialog="picker"`，分组/标签/计数/原始请求一致）。迁移时管理器以21px+宿主8px gap预测；空间恢复后`forceCompact`重新注册header，实际几何复核不通过退避1.5s，避免振荡。仅迁自己的入口，不改/隐藏/移动邻居或全局CSS；正常宽屏仍右上expanded。底部Picker `.text` `maxWidth`改`clamp(48px,16vw,100px)`消除满载时最后测试兄弟出viewport。证据`_bp-vhome\evidence\_panel-slot-compat-20261219\ui\relocation\relocation-result.json` **15/15 PASS**（实际DOM、三HOME、真实点击原生更多操作开/Esc关不选menu item；6 header fixture兄弟+4原生全部中心命中，底6兄弟+Picker命中；真实点Picker→会话面板→5行dialog；403打开中缩410×240仍单dialog重锚、焦点在trigger；1440自动回header、403再迁出、同403移除运行时兄弟回header compact、fresh reload expanded）。最终StrictSizes **exit0/FAIL0/WARN0 `client.js 82902 [OK]`**。归属README补丁8处全文已应用（含line40/line881对应段落），不再推荐把下载Multitask当使用步骤，保留上游链接/MIT与中性致谢。主`ui-slot-compat`旧44/44断言假定D8时chip仍在header，已不适用于迁移后语义；新relocation验收为其最终替代，旧脚本未删保留为历史。未发布/未改生产/未重启。　〔2026-12-19 改·事实〕

- **底部密度归因与夹具容量边界（2026-12-20，离线只读对照；仅测试探针/证据/文档变更，产品未改）**：同一真实离线宿主、测试专用兄弟、长名大脑模型已解析，视口 403×231 CSS/DPR1.5，底部 3 静态 + 6 运行时人工兄弟。`--absent` 用 Playwright 请求拦截供应未改生产 r6 `client.js`（52,708 B / sha256 `eb7908a8…b7f6fb`，拦截 2 个脚本）；候选原样供应 livetest `client.js` `458010cb…d42b` / 82,210 B，无拦截。**基线也溢出且更严重**：生产基线底部自有占用为 `candidate-panel` 109 px（x132..241）+ Picker 188 px（x253..441），合计 309 px；原生尾部 `选择模型…` x561..607、中心584、hit=false；`开始录音` x615..643、中心629、hit=false；`发送消息` x651..683、中心667、disabled=true、hit=false；原生 maxRight=683，超出 403 共 280 px；6 个人工底栏兄弟只有前 3 个可见可命中，后 3 个（x453..477、489..513、525..549）也出界。**候选不新增溢出且底栏自有占宽更小**：迁出后底栏仅 Picker 152.46875 px（x132..284.46875；文本 100→64.46875 px 省略），自有占宽减少 156.53125 px；原生尾部 `选择模型…` x404.46875..450.46875、中心427、hit=false；`开始录音` x458.46875..486.46875、中心472、hit=false；`发送消息` x494.46875..526.46875、中心510、disabled=true、hit=false；原生 maxRight=526.46875，超出 403 共 123.46875 px；6 个人工兄弟全部可见可命中。结论：**原生尾部出界是 6 个额外人工底栏兄弟的夹具容量边界，不是候选引入**；候选反而把三个原生尾部整体左移 156.53125 px，基线额外还把后 3 个人工兄弟推出视口。不改产品、不隐藏/移动邻居、不加全局 CSS。归属探针 `_bp-vhome\bp-probe\slotcompat-20261219\bottom-density-compare-20261220.mjs`，证据 `_bp-vhome\evidence\_panel-slot-compat-20261220\bottom-density\baseline-absent.json`、`candidate.json` 及两张实拍 PNG。**最终 oracle 必须显式写明这一容量边界**：legacy `ui-slot-compat` D8c 现标为 visible-peer oracle，只断言全部 9 个可见 peer（Picker+6 人工兄弟+2 个前置原生）逐项中心命中，并在 `fixtureCapacityLimit` 明细列出 3 个出界原生尾部的范围/中心/disabled/hit，明确不声称其可命中；D8j 撤销运行时兄弟回到窄 header 时原生模型/录音命中，空 composer 的原生发送按钮 disabled 不命中仅此一项豁免。更新后 legacy **55/55 PASS exit0**（`_bp-vhome\evidence\_panel-slot-compat-20261220\ui\candidate-r8\ui-result.json`，H0 候选哈希+字节绑定通过），候选未改故 quick release regression 重跑仍 **12/12 PASS exit0**；`verification-manifest.json` 已更新归属、哈希、截图与重测计数。未发布/安装/重启/删除/改生产或市场。　〔2026-12-20 改·事实〕

### 5.5 TODO 分工、精简回执与完整查询、歧义多票的拒绝释放

- **TODO 分工**：`blackpig_start_task` / `blackpig_progress_update` 的清单只管**已派任务（dispatch-only）**；未派活纯讨论不入清单；`todo_write` 只用于多阶段、跨回合、有依赖或成批执行计划，**不是每个 worker 一条的 id 账本**。派活回执里的 `childSessionId` 是权威 id（逐字复制）；找不到完整 id 时用 `blackpig_query` 翻此前派过的 worker。旧找不到-目标错误文案中的 `your todo_write entry` 已改为派活回执 / `blackpig_query`，并明说待办归属（D1/D2；真实 send 不可解析目标触发）。〔2026-12-17 改·事实〕〔2026-12-19 改·事实〕〔2026-12-26 改·事实〕
- **默认精简回执 / `detail:true` 完整清单**：`blackpig_start_task` / `blackpig_progress_update` 默认只回**本次变化 + 未完成 + 异常**以及 `counts`，已完历史不再每次重印；要完整清单（含未改动的已完项和 `kept`）显式传 `detail: true`。2026-12-17 实测（真实任务清单工具）：10 条 answered 历史 + 1 条未结，默认 **184 B / 1 行**、完整 **1240 B / 11 行**；新建清单默认 383 B / 3 条、detail:true 1507 B / 12 条（这些是当日值，会随文案变）。worker 派活回执同样默认精简，`freshReason` / 目录搜索 / unclosed 等细节按 `detail:true`；异步 / 待齐异常（`[PENDING]`、`REUSE-MISSED?` 等）照常保留。**要查完整资料用 `blackpig_query`（`near` / `detail`）**，不要靠重印清单。〔2026-12-17 改·事实〕〔2026-12-26 改·事实〕
- **歧义多票 → 拒绝并给 drop 补救，不是 FIFO 错锁**：同一会话同时有多张可写声明票、而这次调用（如 `pwsh`）无可推导路径时拒 **`scope-ambiguous`**；错误列出每张票 `scopeId => 目标`、下一步可用 `blackpig_scope({ drop: "<scopeId>" })` 只撤销不需要的声明票（只改 `scopePending`，不碰在飞 claim），再重试同一次调用。`uses:1` 的票被真实调用消费一次即失效。写调用同时存在 readOnly 票与可写票时取**可写票**、用可写票占锁（不会拿 readOnly 票放行写）；readOnly 票不做 claim。拒绝的调用没有执行、没有文件、没有 pre-execute claim；drop 后同一 `pwsh` 成功、真实 claim owner 为该 worker、B 票用完。同树其他 worker 已占同目录时拒并点名持有者完整 childSessionId；释放后（新 worker K2）重试成功。**拒绝 / 下游失败也要释放已取 claim**：下游 `tools/pre-execute` 抛错时宿主不发 post-execute，guards 在错误传播前主动幂等释放刚取的票（R2 真管道 5/5）；本模块自己的拒绝（如 scope-ambiguous）不会发生 claim、也不会把票用掉。真实 worker 管线 D 组 12 项验了多票 / readOnly / 同目标竞争（但同 worker 失败后自动重试未单独成功样例；是等释放后新 worker 重试，K2）。具体文件守卫实现 / 声明票 / 授权边界现查《文件并发写损坏与文件守卫实现》的「声明票、scope 并发与拒绝释放」节，不在此重复全文。〔2026-12-17 改·事实〕

## 六、【历史·不作为现行操作】2026-12-20 1.2.1 调度升级：`report_mode` / `reasoning_effort` / CLOSE 零发信控制调用（已发布 v1.2.1，装入 desktop profile 并 19:50 重启；2026-12-26 起相关旧参数已删除） 〔2026-12-26 改·事实〕

本节口径取自 2026-12-20 发布的 1.2.1（main `a3f4a6975a2cb661719c69a905a46460d9f086fc`、annotated tag `v1.2.1` object `531de423e43f9560cf8027fcda7a815331645e2a`；9 个改动文件：`blackpig-roster.mjs` / `subtalk.mjs` / `blackpig-file-guard.mjs` / `blackpig-subagent-model.mjs` / `cordis.patch.yml` / `verify.ps1` / `README.md` / `CHANGELOG.md` / `package.json`）。**以下全节是 1.2.1–1.2.6 的历史机制，只作证据，不作为现行操作**：`report_mode` 必填与四档枚举、`task: <slug> CLOSE` 控制调用、旧派活工具均已于 2026-12-26 退出；现行不传 `report_mode`、无可见 `close`，补证走普通 `blackpig_send_to_subagent` 消息，结项走 `blackpig_progress_update`。2026-12-26 的 §九 取代本节；`reasoning_effort` 的档位目录三态校验、用户上限与旧历史验收证据仍可作沿革参考，但以按实际模型与停用旧参数后的现行实现为准。**1.2.1 已发布（GitHub Release v1.2.1 + npm latest=1.2.1）、装入 desktop profile 并已于 2026-12-20 19:50 重启**（旧 42240/6620:55248 → 新主 13348 / 新 host 33992:58579；19:50:48 `verified=true` 是凭证零使用的进程/端口/磁盘/归档复验，匿名 `GET /` 401，不代表预设/工具面；官方 `dsh-verify` 基线当时仍 278 未改）。当时验收：模块 `node --check` 全过、聚焦单元/模拟边界 47/47、模块装载 9/9、队列/CLOSE 边界 26/26；真实宿主 + 假 provider 端到端 **100/100 PASS / exit 0**（第二路径 `_tmp\dsh-verify\runs\20261220-180758-12636-7718f936\bp-accept-schedule\run-20261220-190815\schedule-summary.json`）；包内 `verify.ps1 -Profile verify -StrictSizes` FAIL 0 / WARN 0 / exit 0；`dsh-verify` 278 项 PASS / exit 0。未测真实模型/供应商/付费；宿主 `llm.resolveModelInfo` / `subagents.selectModel` 的真实推理效果未验。 〔2026-12-26 改·事实〕

- **`report_mode` 硬闸（历史·不作为现行操作）**：本节只记 1.2.1–1.2.6 的旧行为——当时旧派活工具（新派与 `reuseId`）与 `blackpig_send_to_subagent` 的每次真实派活都必须显式传 `report_mode`，取值只收 `brief` / `evidence` / `full` / `delta` 四个字面值（去首尾空白、大小写不敏感）；工具把对应的英文汇报指令（`[REPORT-MODE <mode>] …`）以空行接在正文末尾。**2026-12-26（1.2.6）当时四档统一改「结论先行 + 证据索引」**（一行一条 `claim/fact | path:line | short quote or measurement`），**删除全部字符目标**；`full` 按任务需要且不为报告另造文件、`delta` 只报上次之后新增的发现 / 修正 / 风险；四条都保留 `RESULT` / `EVIDENCE` / `FILES` 与必需证据和风险。当时省略拒 **`report-mode-required`**、非法拒 **`report-mode-invalid`**，零副作用。当时只有两种例外可省：给忙碌且已绑定同一 `task` 的 worker 的纯补充 / 纠错，和 `task: <slug> CLOSE` 控制调用。**现行已删除 `report_mode`、其枚举、必填/非法拒绝与自动追加指令；补证直接发普通消息，不得再推荐本条的必填规则。** 〔2026-12-26 改·事实〕
- **`reasoning_effort` 按实际模型动态校验（档位校验沿用；旧 CLOSE 例外作废）**：档位数据源是宿主 `llm.resolveModelInfo(provider, model)`——三态分开：有档列表 / 模型明确无档（`efforts: []`）/ **目录读不到**。多档模型必须显式给一个真实 id（不自动取默认、不静默降档；缺 → **`reasoning-effort-required`**，不是真实 id → **`reasoning-effort-invalid`**，报错列出允许的 id）；单档模型可省略也可给该 id；无档模型必须省略，给了也拒 **`reasoning-effort-not-supported`**；服务缺失 / 解析抛错 / 元数据不可用 → **`effort-catalog-unavailable`**（查不到 ≠ 无档，不当无档放行）；实际 provider/model 读不到 → **`model-unknown`**。可选档位与本档由 `blackpig_query` 的 match / 候选 / near 回执里的 `efforts=…; current=…` 短提示给出（该短提示的现行口径现查《preset 运行时名册与 live 判据》的「工具优先匹配」节）。**真实派活在多档模型上必须显式选真实 id；只有给忙碌且已绑定同一 `task` 的 worker 的纯补充 / 纠正可省，现行没有 CLOSE 控制调用例外。** 〔2026-12-26 改·事实〕
- **目标状态未知 fail-closed**：活 worker 的 `status` 读不到、`inbox` 缺 `nextTurn` / `nextStep` 队列、读 inbox 抛错、冷观察缺 `modelSelection` 或 inbox 投影、`sessionQuery.observeSession` 不可用或抛错 → 一律 **`model-state-unknown`**（不再把读取失败当空队列），不调档、不真实派活、不发信；状态可读时「忙碌同任务纯补充」语义不变。 〔2026-12-20 新建〕
- **跨入口互斥**：`blackpig_subagent_preset`（`reuseId` 分支）与 `blackpig_send_to_subagent` 共用按**完整 `childSessionId`** 的进程内占位表（非阻塞）；同一 worker 已有选档或发送在飞 → 拒 **`effort-lock-conflict`**（不排队、不换档、不发信、不中断），所有退出路径 `finally` 释放；不改授权、任务闸与配额。 〔2026-12-20 新建〕
- **`blackpig_send_to_subagent` 的 `task: <slug> CLOSE` 是控制调用（零发信）**：正文含行首 `task: <slug> CLOSE` 或 `task` 参数为 `<slug> CLOSE` 时，用与派活同一个 `parseCloseDirective` / `closeMission` 早退——只关调用方自己的任务台账（`closedBy=explicit`），不中断、零发送、零调档、不要求 `report_mode` / `reasoning_effort`（工具 schema 仍是 `message` 必填、`agent_id` / `agent` 均可选，沿用既有的两种名字规范化）；输出 schema 新增 `control`（render 印 `control call (no message sent)`）；无调用方会话 id 拒 `no-caller`、关账抛错拒 `close-failed`，两者同样零发信；不含控制行的正常消息走原有全部闸与流程（不误吞），原控制语法与台账不变。派活工具的 `<slug> CLOSE` 仍零派活、同样免上述新要求。 〔2026-12-20 新建〕
- **模型与档位的来源、覆盖关系与换档时机**（根下拉覆盖仍对未带显式档位的新派有效、但盖不掉本次派活的档位；新派经宿主官方 start `agentOptions`，复用 / 续派经宿主 `subagents.selectModel` 且只在目标空闲无 pending 时）现查《黑猪名册与派活硬判据》的「跨供应商子代理模型覆盖」节；用户自己的模型路由 / 根下拉选择保留。 〔2026-12-20 改·事实〕
- **人格同批改，段数与 needle 未减**：大脑人格仍 10 段、包内 `verify.ps1` 的 23 条 needle 全部保留；选人段追加本次派活的 `reasoning_effort` 与 `report_mode` 口径（思考深度与汇报长度不绑定），并加「信息不足先派一个最小摸底、够拆即停 / 合并重叠上下文 / 每条 brief 写 STOP 条件 / 忙碌同任务补充与 CLOSE 例外」。 〔2026-12-20 新建〕
- **重启后运行态证据（2026-12-20 19:50 后，元数据）**：独立验收员从既有元数据（不读会话正文、不披露会话 ID）读得：20:12:28 父 `blackpigmodel` 请求 header 记录 1603 上 `blackpig_subagent_preset` / `blackpig_send_to_subagent` 实际 **13 / 8 属性**，均含 `reasoning_effort`、`report_mode`（`brief` / `evidence` / `full` / `delta`）；同一 `blackpig-worker` 首轮 20:13:43 与续派 20:15:15 内 model/selection 与 request/header 由 **medium→low**，`evidence` 与 `delta` 英文标记各 1 次、pwsh 提示匹配。两份复验回执均无身份（`_tmp\bp-schedule-7835a1ee-live\restart-exec-receipt.json`、`evidence\post-restart-verification.json`）；不代表已测真实提速，也不代表预设列表认证读取成功。 〔2026-12-20 改·事实〕

## 七、【历史·不作为现行操作】2026-12-21 1.2.2–1.2.7：CLOSE 只认结构化 `close: true` + 子代理思考强度硬上限 + 超时 / 恢复 + 台账安全淘汰（当时已发布；2026-12-26 起无可见 `close`） 〔2026-12-26 改·事实〕

本节口径取自 2026-12-21 仓库 `_tmp\bp-panel-release-20261220\repo` 里 1.2.2 候选（`package.json` version 1.2.2、files[] 28 项）。**以下全节只记 1.2.2–1.2.7 发布时的历史机制，不作为现行操作**：1.2.2 已于 2026-12-21 按 npm 时代十二步发布，2026-12-22 用户重启后 live 验证通过；当时 1.2.4 把「续派后 `answered` 条目回退 `checking` 并清 `basis` / `reason`」补进状态机；1.2.6 的旧软预算 / 旧汇报契约 / IDLE-CHECK 短唤醒见第八节（历史）；1.2.7 只修 `blackpig_query` 空 match 回退与 `no-tool-or-skill-selected` nextAction。**2026-12-26 现行已无可见 `close`、无 `basis` / `reason` 字段；结项由 `blackpig_progress_update` 标 `answered` / `dropped`，补证直接发普通消息，正文 `CLOSE` 只是普通文本，不会被抽成 durable task id，也不构成任何控制调用。** 以下思考强度上限、超时 / 恢复、台账安全淘汰等未提及字段的机制沿用；与删除参数有关的段落只作历史。 〔2026-12-26 改·事实〕

- **关闭任务台账只认结构化入参（历史·不作为现行操作）**：当时旧派活工具与 `blackpig_send_to_subagent` 都新增布尔参数 `close`；当时唯一触发是 `close: true` + `task: "<slug>"`（`parseCloseDirective(args)` 只看布尔入参与 `task`，不看 `brief` / `message` 正文），这类调用零派活 / 零发信 / 零中断 / 零调档；当时只关调用方自己的台账（`closedBy=explicit`），回执带 `control: true`。当时 `close: true` 缺 `task` → 拒 **`close-task-required`**；`task` 写成 `<slug> CLOSE` 却没带 `close: true` → 拒 **`close-requires-flag`**；`UNCLOSED:` 提示行与工具说明当时也同步改为 `close: true, task: "<slug>"`。**现行没有可见 `close` 参数，也没有这些拒绝码的现行推荐用法；请用 `blackpig_progress_update` 结项。**〔2026-12-26 改·事实〕
- **台账里 `task: <slug> CLOSE` 不再是任务 id**：`blackpig-task-occupancy.mjs` 的 `taskSlugFromText` / `explicitTaskSlug` 删掉 `CLOSE` 可选后缀、`hasCloseDirective` 整条删除；正文里那行既不算关账也不再被抽成 durable task。 〔2026-12-21 改·事实〕
- **子代理思考强度硬上限**（用户面板选择的推理等级）：判据唯一出处 `blackpig-effort-ceiling.mjs` 的 `judgeEffortCeiling({ceiling,target,targetCatalog,requested})`；读取走 `blackpig-subagent-model.mjs` 的 `readCallerEffortCeiling(ctx,{agent,sessionId,signal})`（沿 `parentSession` 链找非 subagent 根，读 `overrides.json` 里该根的覆盖）。没选上限（没有 `reasoningEffort` / 只选模型 / Default 档）→ `state:'none'` 行为不变；没指定档位 → `no-request` 不判；同模型按宿主档位表顺序比下标，`requested <= ceiling` 放行；越顶 → **`effort-ceiling-exceeded`**（错误列出上限以内可选 id）；不同模型、档位表缺任一端 id、目录不可得 → **`effort-ceiling-unverifiable`**（消息说明哪一端、怎么绕开：省略 `reasoning_effort` 保持现档或改用用户选定模型）；**不静默降档**。三个入口都在任何副作用（`randomUUID` / `bindDispatchSelection` / `selectModel` / 中断 / 发送）之前判：新派、`reuseId` 复用、`blackpig_send_to_subagent` 续派 / 调档。 `blackpig_query` 的 model 短提示在 `efforts=...; current=...` 后追加 `; ceiling=<effort> (the user's cap ...)`（没选上限不印）。 〔2026-12-21 改·事实〕
- **问题 worker 超时扫描与重启恢复**：`DEFAULT_QUESTION_SWEEP_MS = 30000` / `QUESTION_SWEEP_ENV = 'DSH_BLACKPIG_QUESTION_SWEEP_MS'` 的权威出处移到 `blackpig-task-list.mjs`（`blackpig-watchdog.mjs` 按原名 re-export）；定时器归 task-list 的进程内单槽（`ensureQuestionTimeoutSweep` 幂等、`stopQuestionTimeoutSweep(owner)` 只回收自己的），看门狗只交间隔与日志器，不再自己建 timer；`answered` 闸门在判定前**同步** `sweepQuestionTimeouts`，过期 worker 按「只降级」处理、`timeout` 不是已停止，文案改为「the deadline passed; the worker is not stopped and may still be running」；`sweepQuestionTimeouts` 加重入闸与逐桶 / 逐条兜错。重启后任务清单没有内存桶时 `recoverTaskListFromLedger(sessionId,{warn})` 从派活台账恢复仍在截止内、未回报（无 `reportAt`）的 worker 为 `checking` + `running`（不加旧 `roundId`、不复活过期项、不覆盖已有桶），`applyNewItems` / `applyUpdates` 在无桶时先尝试恢复。 〔2026-12-21 改·事实〕
- **派活台账上限的安全淘汰**：`MISSIONS_ITEMS_MAX` 仍是 50，其他上限与「不自动过期」不变；超出时**先淘汰已回报 / 已关闭的记录**（`reportAt` 已写；显式 CLOSE 的记录本来就被删掉、重派同 slug 就地替换），还超才按 `dispatchedAt` 最旧淘汰仍 open 的记录；`writeMissions` 返回 `{evicted, evictedSlugs, evictedReported, evictedOpen}`，warn 一行逐个点名被淘汰 slug；`recordDispatch` 把同一份清单交回调用方，`blackpig-roster.mjs` 在派活 / 复用回执里追加 `LEDGER: evicted N task-ledger entries at the 50-entry cap: <slugs> (...reported/closed entries are evicted first, open ones only when nothing reported was left and they are listed here - nothing was dropped silently)`，**还 open 的记录绝不静默丢弃**。`checking-needs-worker` 仍 fail-closed；当「清单登记过但台账已查不到」（到上限被淘汰或 CLOSED）时会 warn 一行具名（`evicted at the 50-entry ledger cap, or CLOSEd`）。 〔2026-12-21 改·事实〕

## 八、【历史·不作为现行操作】2026-12-26 1.2.6：软预算 v1 / 汇报契约 / IDLE-CHECK 短唤醒（已被 §九 显式 token_limit 与普通消息补证口径取代） 〔2026-12-26 改·事实〕

本节只记 2026-12-26 发布的 `dsh-blackpig-mode@1.2.6` 当时口径（main `08f089e11af5db2e0dbd36a18303a39388cdf7c0`、annotated tag `v1.2.6`、GitHub Release `v1.2.6`、npm `latest=1.2.6`；2026-12-26 装入 desktop profile 并 13:47 重启生效；完整发布 / 验收见《黑猪模式插件安装与发布纪律》1.2.6 记录与记录区《plugins-changelog》）。**以下软预算 v1（`model_calls` / `tool_calls` 默认 8 / 24）与 `report_mode` 汇报契约只作历史证据，不作为现行操作；现行口径见 §九：唯一预算是显式 `budget:{token_limit}`，无默认，`model_calls` / `tool_calls` / `steps observed` 仅辅助展示，不传 `report_mode`。** 〔2026-12-26 改·事实〕

- **旧软预算 v1（历史·不作为现行操作）**：当时旧派活工具可选 `budget: { model_calls?, tool_calls? }`（缺省 8 模型调用 / 24 工具调用；当时非法参数拒 **`budget-invalid`**）；`blackpig_send_to_subagent` 当时可选 `budget_add` 追加额度（**不清零已用**）；计数为任务内进程内计数（重启后不继承已用）；当时 80% 粗阈值一次英文提醒（冻结快照：同一轮内不刷新、旧额度清后新额度可再提醒）；回执 / 任务清单 / `blackpig_query({detail})` 展示 used/limit 与 `under-limit` / `near-limit` / `over-limit`；token 仅在 usage 可靠时显示；**无自动硬停 / 中断 / 截断**，超限后 worker 仍可正常完成并结算；worker 不能自行续费，报告额度缺口时由大脑用带 `budget_add` 的续派处理。当时独立离线真宿主探针 **25/25 PASS**（假 provider、三 HOME 隔离）。**现行改为唯一显式 `budget:{token_limit}`，四类 token 分别计量，80% 同时提醒 worker 与大脑，超限只提醒大脑；本条旧 8/24 默认与工具调用额度不得再作为推荐。**
- **历史汇报契约（只作证据，不作为现行参数推荐）**：当时 `REPORT_FORMAT_GUIDE` 四档（`brief` / `evidence` / `full` / `delta`）统一改为**结论先行 + 证据索引**（一行一条 `claim/fact | path:line | short quote or measurement`），**删除全部字符目标**。`analyzeReportFormat` 在结算与 `blackpig_query({detail})` 做**事后静态标注** `report format: ok/incomplete; evidence=verifiable/unverified`，不改写报告、不拦截派活；围栏 / 行内代码里的样例 `path:line` 不算证据，命令输出 / 哈希 / 精确计数照常识别。**现行不再传 `report_mode`；报告仍须结论先行 + 证据索引与 `RESULT / EVIDENCE / FILES`。**
- **IDLE-CHECK 改短唤醒**：`[IDLE-CHECK]` 的 followup 正文改为短唤醒（不再内联未决条目清单，指向 `blackpig:idle-check`），完整说明放进 `blackpig:idle-check` runtime-context 快照；触发条件（真实 idle、无真实等待对象、未决条目）不变。
- **两处过期描述修正**：拒活候选相关描述、`UNCLOSED` 提示在 `detail:true` 下的展示口径已按现行实现更正。
- **0.4.0 兼容暂缓**：1.2.6 未纳入 0.4.0 兼容（官方仅 `0.4.0-alpha.1`，无稳定 / RC），`engines.dsh` 保持 `>=0.3.0-rc.1 <0.4.0`；升级路径见《DSH 升级时的黑猪适配清单》。
- **边界**：离线证据为假 provider 真离线宿主，真实模型是否遵从预算收尾与报告格式、真实 GUI / 浏览器交互、生产环境下的长会话行为均未验证；生产真宿主行为证据见记录区《plugins-changelog》1.2.6 条（派活回执含 budget 行、任务清单 / `blackpig_query detail` 显示 budget + format）。

## 九、2026-12-27 现行口径（取代 §八 的软预算 / report_mode 口径） 〔2026-12-27 改·事实〕

- **派活与结项**：`blackpig_start_task` 是新建任务与首次派活的唯一入口（`blackpig_new_task_list` 改名、`blackpig_subagent_preset` 删除），一次只派一个 worker；`blackpig_send_to_subagent` 负责续派 / 补证普通消息；`blackpig_progress_update` 负责结项；无 `report_mode`、无 `basis` / `reason` 字段、无可见 `close`。
- **预算与 token**：`blackpig_start_task` 必填 `budget:{token_limit}`（正整数、无默认、非法拒 `budget-invalid`）；`blackpig_send_to_subagent` 可选 `budget_add` 追加 `token_limit`（不清零已用）。token 按 `input` / `cacheRead` / `cacheWrite` / `output` 四类分别计量，缓存 token 计入；展示（回执、清单、`blackpig_query` 明细、面板）只保留总量 / 额度、剩余或超出、状态与 usage 缺失标记，不展示四类拆分及 `model_calls` / `tool_calls` / `steps observed` 计数。worker 在 20/40/60/80/100% 各刷新同一快照；协调者 80% 写快照，并在 `idle` 时 `agent.followup` 唤醒一次（每个 worker 生命周期仅一次；`coordWoken` 不随 `budget_add` 重置）；唤醒与快照文案要求协调者先向 worker 询问实情与方向是否需要调整，再自行决定（追加预算或收尾只是结果，无需问用户）；超过 100% 只更新超限快照、不再唤醒。**绝不自动停止 / 截断 / 中断 / 降级 worker**。
- **截止时间**：`deadlineMs` 每次派活显式必填、无默认；超时只提醒大脑并标「未回报」，worker 不被停止。
- **派活契约**：brief 必须含 `TASK` / `INPUT` / `OUT`；补证走普通 `blackpig_send_to_subagent` 消息，不再传 `report_mode`；复用筛选条件保留（INPUT 路径相关性闸、方向敏感、`search` 要具体文件、无 INPUT 路径兜底均不变）。
- **模型池**：面板全局模型池可多选，每次派活选一个模型；全局备注仅给大脑参考，不参与校验或拦截；每模型推理上限继续生效（越顶拒 `effort-ceiling-exceeded` / `effort-ceiling-unverifiable`）。
- **其余规则**：worker 状态机、待齐 worker 提醒、派活台账 50 条安全淘汰、重启恢复、会话面板分组与打开会话按钮均沿用现行口径，不因本次删除字段而改动；其中 `basis` / `reason`、可见 `close` 与 `report_mode` 只作被删除的历史名称，不进入现行推荐。

- **会话面板「仅派活」只读任务清单条目（2026-12-27 源码实测）**：`blackpig-subagent-model.mjs:922-923` 的 `panelState` 取 `taskListOf(sessionId).items`，worker 只是条目下 `item.workers`（:938-948）；agents 注册表仅覆盖已列 worker 状态（:924-941）；`client.js:652/655` 只渲染 items。经 `send_to_subagent` 冷恢复但任务清单无条目的 task 不会显示；要显示需先建 task-list 条目。 〔2026-12-27 改·事实〕

### 2026-12-29 文档现行口径 1.2.30 预算段冷恢复成本（文档同步）〔2026-12-29 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-29 | docs/blackpig-six-dispatch-gates.md:1 | 新增关键词 | 无冷恢复关键词 | 加「冷恢复, 复用成本」 | docs 现查 |
| 2026-12-29 | docs/blackpig-six-dispatch-gates.md:11 | 预算段补口径 | 无冷恢复成本 | 冷恢复命中约 2%/失配全价、实测失配 1/37≈2.7%（CI 0.5–13.8%）、首步中位 2.4k/3.6k、S>~10k 新派更省；需要上下文才复用、只要报告就新派；追加覆盖 used+context+margin；budget_add 发送前预留/失败回滚/成功后清 60s ALERT 定时器 | CHANGELOG.md:5-11；blackpig-budget.mjs:639,641-649,741；subtalk.mjs:206,703；cordis.patch.yml:80,82 |

### 2026-12-29 文档漂移修正：report_limit 超限只记账不返工〔2026-12-29 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-29 | docs/blackpig-six-dispatch-gates.md:21 | 纠错（旧口径） | 超限首次返工、二次收下并标 over-limit | 超限只记账并标 over-limit（不返工，1.2.29 起） | CHANGELOG.md:19；blackpig-task-list.mjs:367-382；blackpig-watchdog.mjs:1576-1585 |

### 2026-12-29 文档收尾：AGENTS 契约细节迁入与预算段收缩（1.2.30）〔2026-12-29 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2026-12-29 | docs/blackpig-six-dispatch-gates.md:1 | 关键词 | 含 100% 软停/冷恢复/复用成本 | 删机制关键词（对应段已收缩） | docs 现查 |
| 2026-12-29 | docs/blackpig-six-dispatch-gates.md:8 | 迁入契约细节 | items 未注拒 0/多条；二选一未注冲突码 | 补拒 0/多条与手填 id/task、同传拒 dispatch-choice-conflict | 工作区 AGENTS.md 原第 61 行 |
| 2026-12-29 | docs/blackpig-six-dispatch-gates.md:11 | 机制段收缩 | 预算 effective token/分段/软停/冷恢复成本/预算预留回滚等细节 | 机制在插件本体自提示；留设计结论 + token_limit 必填 + deadline 超时提醒 | 用户要求：机制放本体；docs 现查 |
| 2026-12-31 | docs/blackpig-six-dispatch-gates.md:1,5,19 | 固定模板同步 | 复核日 2026-12-29；提醒段无 1.2.35 模板口径 | 复核日 2026-12-31；提醒段新增 1.2.35 固定模板（[GATE] 用户回合固定句/内部缩短、[PENDING] 头尾缩短保留未回不结论与等用户动作、CONTEXT-STATE/shell 开场提示/名册索引头缩句、锚点不变） | package.json version=1.2.35；CHANGELOG 1.2.35；docs 现查 |

### 2027-01-01 失败步骤门禁修复收尾（1.2.37）〔2027-01-01 改·事实〕

| 日期 | 文件:行 | 标记类型 | 旧值 | 新值 | 证据 |
|---|---|---|---|---|---|
| 2027-01-01 | guard-v10.mjs record | 修复（行为） | 同工具重试成功后仍被 failure-not-delegated 拦 | 成功结果按 sessionId 删除账本 entry.tool===toolName 条目 | guard-v10.mjs record/isErrorResult；verify.ps1 白盒探针 PASS |
| 2027-01-01 | docs/blackpig-six-dispatch-gates.md:5,9 | 口径同步 | 复核 2026-12-31；「立刻重试同工具算已处理」未落地 | 复核 2027-01-01；标明 1.2.37 成功即清除（被豁免失败结果不算成功） | guard-v10.mjs record；verify.ps1 白盒探针 |
| 2027-01-01 | verify.ps1 6/6 | 回归 | 无失败门禁探针 | 驱动 installFailedStepsGate 真实 post/pre 监听器五组断言 + 6 needle | verify.ps1 白盒探针 RESULT PASS |
| 2027-01-01 | docs/blackpig-six-dispatch-gates.md:1,5,8,9,11 | 1.2.39 口径同步 | 复核 2026-12-31（1.2.37 口径） | 复核 2027-01-01（1.2.39）：schema 顶层仅 oneOf；冲突双模板按所传字段选；拒全零 worker id；同校验错连续≥3 并入 guard 失败账本持续阻断并附模板；[TIMEOUT] 加读最后报告/诊断引导；超时计数同 worker 连2/累3、会话树10；[TIMEOUT-WAKE] 只提醒不停止 | docs/blackpig-six-dispatch-gates.md:1,5,8,9,11；CHANGELOG.md:5-17；1.2.39 未发版 |
| 2027-01-01 | docs/blackpig-six-dispatch-gates.md:1,5,8,9,11；verify.ps1 | 1.2.39 修复与验证 PASS | 超时清零口径/guard snippet 未定；verify.ps1 未实跑 | 超时 total 跨 register/reactivate 保留、阈值 2/3/10、只提醒不停止/不 interrupt、无新 timer；guard snippet 取具体错误正文（去 code 前缀、≤80 字符）、只抄通用句/仅抄 code 不清账、持续拒绝、只拦 start_task；budget_add 描述补 “Top up in one batch; after BUDGET-WAKE do not wait for a NEED.”；reuse 处理层与 schema pattern 接受两侧空白、拒全零 UUID/00000000；verify.ps1 383,758 B 含 1.2.39 断言与超时/校验错白盒，离线 -Profile livetest -StrictSizes exit 0/FAIL 0/WARN 0 | verify.ps1 实测；CHANGELOG.md:8,11,15,17；README.md:47,56,71；1.2.39 未发版/未装入生产 |
