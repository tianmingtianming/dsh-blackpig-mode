# 黑猪模式

## 为什么做这个（作者背景）

我是影视导演，不是程序员。这个插件全程由 AI 编写，我一行代码都没看过。

我做影视工作流，遇到的核心困难是：我急需一个干净的上下文。

在使用 multitask 的过程中，我获得了重要启发，也更明确了自己想要的工作方式。

做的途中领悟了一件事：其实根本不需要会话有「读」的功能，它只需要了解它需要的东西。

做完发现一个人生的真谛：人生的上下文只有这么长，一定要用大部分时间去做自己愿意做的事。

## 黑猪模式到底是干什么的？

你可以把它理解成一个剧组。

我是导演，主会话是制片（不是人），子代理是摄影、美术、剪辑、录音等各个部门。

导演需要知道摄影部门拍到了什么、美术部门完成了什么、剪辑部门遇到了什么问题，但导演没有必要把每一份素材、每一张设计图、每一条操作记录都装进自己的脑子里。

我是导演，主会话是制片（不是人），子代理是摄影、美术、剪辑、录音等各个部门。

比如，明天要拆景了，我想知道这场戏还有哪些镜头没拍齐。

我把这件事交给制片。制片安排摄影核对拍摄记录，让剪辑对照分镜表检查已经收到的素材。

摄影说拍过，剪辑却没收到，这和根本没拍是两回事。制片得把两边的记录对上，告诉我哪些镜头确实没拍，哪些只是素材还没交，哪些暂时说不准。至于要不要补拍、能不能拆景，由我来定。

这就是我想要的干净上下文。各部门翻过的表格、查过的文件和中间的操作记录，留在各自的工作里。主会话把结论、依据和需要我拍板的事带回来。

### 这些安排怎样落到工作里

- **主会话（制片，黑猪 `blackpigmodel`）只做判断与调度**：它不能直接读正文、不能跑命令、不能改文件，只保留很少的验证入口——查文件是否存在/类型/大小（`blackpig_file_info`）、看图（`read_image`）。需要看正文或查具体事实时，制片把任务派给摄影、美术、剪辑、录音等子代理，让各部门带回结论、证据和文件路径。
- **证据与验收**：现行不再使用 `basis` / `reason` 字段；任务条目由 `blackpig_progress_update` 标 `answered` / `dropped` 结项，没有派过 worker 的任务不能直接标完成（`answered-without-dispatch` 仍拒）。worker 仍需在报告里给出可核验证据（path:line、字节数、命令输出等）。 〔2026-12-26 改·事实〕
- **选合适的部门**：派活唯一入口是 `blackpig_start_task`（`blackpig_new_task_list` 改名而来，`blackpig_subagent_preset` 已删除），**一次只派一个新 worker**，需要第二个就再次发起。黑猪按可用工具和技能挑选最小覆盖模式（工具 / 技能编号索引与模式名册开局自动注入上下文，`blackpig_query` 只在索引缺失 / 需刷新或查 worker、报告、历史时调用；`blackpig_start_task` 直接按 `tools.indices` 当场选最小模式，没有 match 门禁 / `matchFingerprint`），不是按模型名字猜。默认新开，复用已有可续 worker 需显式 `reuse_worker`（childSessionId 或 id8 前缀；只收合法 worker id，完整 UUID 或 8 位 id8（拒全零 `00000000`/全零 UUID，含 schema `pattern`），新派省略 `reuse_worker` 并传 `tools`，哨兵/全零/空串前置拒 `reuse-worker-invalid`、零副作用；`tools` 与 `reuse_worker` 同传拒 `dispatch-choice-conflict`，schema 顶层仅 `oneOf`，冲突模板按所传字段选 NEW/REUSE；目标必须 idle/finished，运行中拒 `worker-busy`、未结任务拒 `worker-has-open-task`、零副作用；复用即按本次 `budget.token_limit` 重置该 worker 预算，旧 worker 模式不强判一致，`tools`/`skills` 可省略）。**唯一任务身份是系统分配的 `q<n>`**：`blackpig_start_task` 的 `items` 只填 `[{ text }]`（恰好一条，不接受手填 id/task），系统创建条目、分配 `q<n>` 并在回执返回；`blackpig_send_to_subagent` 无 `question`/`task` 入参，按 worker 自动解析其唯一未完成任务（无/已 answered/dropped 拒 `task-not-active`，多条未结拒 `task-ambiguous`，改用 `blackpig_start_task({ reuse_worker })` 开新任务）；`blackpig_progress_update` 只按 `q<n>` 条目 id 结项。复用筛选条件保留。 〔2027-01-01 改·事实〕
- **预算与 token**：每次派活必须显式传 `budget:{ token_limit }`，无默认额度；token 按 input / cacheRead / cacheWrite / output 四类分别累加（内部字段）；额度判断与一切文案数字用有效 token：`effective = input + cacheWrite + output + round(cacheRead × 0.02)`（缓存命中按 2% = 1/50 折算）；不再展示缓存量。展示口径见下文「预算」条。worker 在 20% / 40% / 60% / 80% / 100% 各刷新同一可撤回快照（不新增 followup）：80% 末段警告；100% 严格软停（下一次工具调用被拒、只允许纯文本 DONE/NEED 汇报，60 秒无汇报向协调者发一次 `[BUDGET-ALERT]`）；单 worker 累计 3 次或同一会话树（按协调者会话隔离）10 次软停向协调者发一条 `[BUDGET-WAKE]` 复查提醒，送达后清零对应计数；绝不自动中断或截断。`deadlineMs` 显式必填、无默认，超时只提醒大脑、不停止 worker。 〔2026-12-30 改·事实〕
- **派活契约与模型池**：`blackpig_start_task` 每次派发必须给 `items`（恰好一条 `{ text }`）、三段式 `brief`（`TASK:` / `INPUT:` / `OUT:`；1.2.39 起三段与报告上限以 `start_task` 的 `brief` 字段 schema 为唯一权威面，OUT 三选一 = action ≤3 行 / conclusion ≤`report_limit.max_lines` 行+证据 / relay 写自有临时区只报路径+≤5 行摘要，缺段拒 `brief-not-structured`、INPUT 有内容无绝对路径拒 `input-paths-unparseable`）、`requirement`、`report_limit`、`budget.token_limit`、`deadlineMs`、`model_index`，外加 `tools` 或 `reuse_worker` 二选一（`skills` 可选；多档模型 `reasoning_effort` 必填；schema 顶层仅 `oneOf`）；`reuse_worker` 只收合法 UUID/8 位 id8，哨兵/全零/空串拒 `reuse-worker-invalid`（schema `pattern` 同步），`tools`/`reuse_worker` 同传拒 `dispatch-choice-conflict` 并附按所传字段选择的 NEW/REUSE 模板；一次校验收集全部缺失/非法项并附可复制 `template`，创建前零副作用；建出 `q<n>` 后派发失败回滚该 `q`、`R.children` 与 report limit 并按 isError 抛出。`blackpig_send_to_subagent` 只给已派出的未完成任务追加消息/纠错（无 `question` 参数，`report_limit` 仅作本次可选覆盖）；`report_mode` 已删除。需求用 `blackpig_requirement({ text })` 新建或 `{ id, status }` 更新，混用拒 `requirement-mode-conflict`。面板模型池的**勾选与推理等级按会话保存**（`poolSelection[sessionId]`，无选择回落全局池全部），每次派活必须用 `model_index`（1 起始）从本会话看到的池里选一个模型；模型备注全局保存、保存时只写目录内模型并清理目录外旧条目及其会话引用，仅作大脑参考，不参与校验或拦截；每个模型的推理上限继续生效，`reasoning_effort` 超过上限会被拒。 〔2027-01-01 改·事实〕
- **上下文复用与 65% 例外**：已知上下文占用达到 65% 的 worker 不再承接新任务，避免把快装满的脑子继续灌满。例外是**同一个 durable task 的补充、纠错与收尾**：同一任务继续办不受新任务复用硬线阻断。任务、问题编号与 worker 自动登记，失败发送不会产生假的 running 行。
- **任务数与 worker 数分开算**：任务清单只记录真正派出去的工作（dispatch-only）；纯聊天、普通问候不会凭空建清单。一个任务可关联多个 worker，运行中任务数按未结束任务计数，运行中 worker 数按不同 worker ID 去重计数，超时标记 worker 数与运行中相同 ID 时只算运行中。
- **面板把状态说人话**：根会话右上标题栏有「会话」入口，点开显示已派活任务、worker 真实状态、token 用量 / 额度与 usage 缺失标记（不再显示依据 / 理由或明细 metrics）；原始请求只在任务台账内部用于关联，面板不显示该字段或请求正文。进行中、待派活、待用户、已暂缓、已回报·待验收、失败、超时、已完成、已放弃各有独立标签；空报告、回报异常、超时不会伪装成成功；超时只是「未回报」标记，worker 可能仍在运行，不会显示成已停止。每个 worker 行有「打开会话」按钮（走宿主界面导航打开该子会话，不发送消息、不中断、不调档）。摘要统一给未结、进行中任务、运行中 worker、超时标记 worker、已完成、已放弃六项计数。任务按显示分组排列：未决任务恒在已关闭（已完成/已放弃）之前，组内新建的在前；这只是一份显示副本，不改源顺序、ID、计数或存储。 〔2026-12-27 改·事实〕
- **窄屏与拥挤时让位**：标题栏空间不足时，黑猪只缩小自己的入口（先变状态圆点，再在会挡住原生按钮时把自己的入口移到底部「子代理」菜单里的「会话面板」动作）；空间恢复自动回到标题栏，不隐藏或挪动其他按钮。展开面板后尺寸变化会重算位置，不重复挂载。

### 现行口径（1.2.39，2027-01-01）

- **1.2.39：briefRefusal 统一 / 超时计数提醒 / schema 与校验错门禁 / 静态文案精简**：`blackpig-roster.mjs` 的 `briefRefusal` 与 `input-paths-unparseable` 文案统一为现行 OUT 三选一（action ≤3 行 / conclusion ≤`report_limit.max_lines` 行+证据 / relay 写自有临时区只报路径+≤5 行摘要）与必填 `report_limit` + worker `REPORT LIMIT` 行提示；`brief`/`INPUT`/`OUT`/`report_limit` 以 `blackpig_start_task` 的 `brief` 字段 schema 为唯一权威面，persona/subtalk/validate 的重复复述改为引用该 schema（`budgetContractText` 与 `coordinatorWakeText` 去重，80% 句压为 “deliver its OUT items”）；`[TIMEOUT]` 增加读最后报告并诊断（brief 范围 / deadline / 卡住）与继续/改范围/更新指引；`blackpig-task-list.mjs` 新增超时计数与 `[TIMEOUT-WAKE]`：同 worker 连续 ≥2 或累计 ≥3、同会话树累计 ≥10（2027-01-01 实测现值 2/3/10）只提醒、不停止 worker、不 interrupt、无固定分钟兜底、无新 timer；total 跨 register/reactivate 保留，仅在 reported 成功时清 total+consecutive，failed 非超时只清 consecutive，`[TIMEOUT-WAKE]` followup 成功后才清对应 worker 桶并清树计数；计数进程内并按协调者会话树隔离；`start_task` schema 顶层仅 `oneOf`（`tools`/`reuse_worker`），`dispatch-choice-conflict` 按所传字段选 NEW/REUSE 模板，全零/空 `reuse_worker` 拒 `reuse-worker-invalid`（含 schema `pattern`）；`guard-v10.mjs` 同一校验错连续 ≥3 次（取 `error.info.code` 或消息前缀 `code:`）以 `kind:'validation'` 并入失败步骤账本，之后每次 inspect 持续拒 `failure-not-delegated` 并附 `START_TASK_TEMPLATE_NEW`/`_REUSE`，snippet 取具体错误正文（去 code 前缀，≤80 字符），只抄通用句或仅抄 code 不清账，brief 含正文 ≥16 连续字符清条，只拦 `blackpig_start_task`、不拦不清 `blackpig_send_to_subagent`，1.2.37 重试成功清账保留，`brief` 键纳入委托文本；`verify.ps1` 已更新并 383,758 B（BOM EF BB BF、LF、Parser 0 errors），含 1.2.39 断言与超时/校验错白盒；临时离线 HOME `verify.ps1 -Profile livetest -StrictSizes` 通过 exit 0/FAIL 0/WARN 0；1.2.39 于 2027-01-01 已发布（npm/GitHub v1.2.39）并装入 desktop（31 文件 sha 全一致），已重启运行正常（127.0.0.1:28949）。 〔2027-01-01 改·事实〕
- - **1.2.37：失败步骤门禁「重试原工具成功即清除」修复**：`guard-v10.mjs` 的失败步骤账本原先只记失败、从不清账，协调者重试原工具成功后仍被 `failure-not-delegated` 拦住；现同一协调者会话某工具调用成功（`failureFrom(result)===undefined` 且不是 `isError` 错误结果、非豁免工具）时，按 `sessionId` 删除账本里 `entry.tool===toolName` 的条目（本会话×本工具）。被豁免的失败（权限拒绝/`ABORTED` 系/黑猪策略拒绝）不会误清；只记协调者、FIFO(5)/TTL(30min)/会话销毁清理、多会话隔离、`inspect` 只拦 `blackpig_start_task`（不拦 `blackpig_send_to_subagent`）、brief 必须含失败原文 ≥16 连续字符与豁免表均不变。`verify.ps1` 新增白盒探针按 ①失败入账拒派→②同工具成功清除放行→③其他工具/会话仍拦→④豁免/非协调者不误删→⑤FIFO/TTL 保留 五组断言回归。
- **1.2.36：模型池价格分 0–100（0=免费/无成本，取消 1.2.35 的精确单价栏）+ 能力指标绝对数 + persona 宗旨/规则**：`client.js` 在备注下方加入条目级可选「价格分 0–100（0=免费/无成本，100最贵；留空=未知）」输入（仅可编辑条目；回填/保存/行内错误同备注逻辑；NFKC+trim 后只接受 0–100 整数（0=免费/无成本；全角数字经 NFKC 归一后为合法，如 `２０`→20、`０`→0），拒负数/小数/>100/非数字/科学计数/中文；非法整批不发请求）；`blackpig-subagent-model.mjs` 白名单加 `priceScore`（同规则；0 合法保存/回填/保留，留空=未知不默认 0），`set()` 保留 `priceScore`+`note`，`set-selection` 不带价格分，`overrides.json` 写 `FORMAT_VERSION=4`，读取兼容 v1/v2/v3/v4（v3 旧 `price` 对象丢弃、v1/v2 无 `priceScore` 正常），写 v4 不带旧 price 对象；v4 文件若仍含旧 `price` 对象会 fail-closed（整份 `overrides.json` 不可读），手改/降级前须先移除；旧精确单价实现已取消，但价格分输入仍复用 `priceDraft`/`priceError` 同名变量；`set-pool` 仍拒绝旧 `price` 键（整批 `invalid-request` 零写入）；`blackpig-capabilities.mjs` 的 `steps`/`calls` 改为已交付样本绝对中位数（`steps=4 calls=7`），新增 `tok`（有效 token 中位数，<1000 整数 / ≥1000 用 k 一位小数）、`price`/`cost`（`cost=round(tok/1000×priceScore)`，无量纲，priceScore=0 时正常显示 `price=0`、tok 有效时 `cost=0`，缺一不显示且不把无 price 当 0）；`[cap]` 字段顺序固定（steps/calls → tok → price → cost → eff/step → burn，保留 burn/softstop/budgetAdds/dur/dl/speed/outcome）；名册 Model pool 行尾摘要 `[cap <bucket> n=.. del=..% tok=.. price=.. cost=.. speed=..]`（缺项省略、del=0 省 tok/cost、去 burn、仅 n≥3、≤90 字符、读失败省略），roster 传入该模型 `priceScore`；persona 原 `[cap]` 句替换为 Mission 宗旨 + 最终规则（9,270 字符，仍 10 段）；`verify.ps1` 同步 needle/白盒探针（priceScore 0–100 与 v1–v4、set-pool 旧 price 拒绝、tok/steps/calls/cost/pool tag 新格式、旧样本兼容、输入非法样例、提示面允许 price/cost 但禁 UI 文案/旧对象）。
- **1.2.35：注入面精简 + 能力卡/模型池补强（不改工具名/参数）**：协调者 persona 9,182 → 7,766 字符（1.2.39 现 8,952 字符/10 段，2027-01-01 实测；1.2.35 末段追加 `[cap]`/Model pool 备注使用规则）；预算契约 667 → 547 固定字符 + token 上限十进制位数（2027-01-01 实测现行值：5 位如 50000 为 552、100 为 550；原 593/598/596 已过时；保留 N/缓存口径、先估算、不等 100% 即报 NEED、brain 续同一 q、守 brief 范围、20/40/60/80/100% 检查点、80% 交 OUT、100% 禁工具）；20/40/60/80% 提醒去重但保留 pct、used/limit/left、NEED 语法、80% OUT 三件套与无 budget_add 硬停说明；`[GATE]` 用户回合保留固定发言句、内部回合缩短，pending-workers 头保留“未回不结论/等用户动作”、CONTEXT-STATE、msg-ack legend、shell 开场提示、名册索引头与 `start_task` 的 `reuse_worker`/`report_limit` 字段、`budget_add` 描述去重；独立验收后补回全文落盘/清理、慢 worker 停机丢工作、派活后安静三条规则；例子审计补回 `blackpig_requirement({"id":"r5","status":"done"})` 示例、`never resets used tokens` 与 checkLine 的 “Stop anytime with `NEED +n: reason` if more is needed.”（详见 CHANGELOG 1.2.35）。
- **1.2.34：重启后任务清单按 live 状态核对 worker**：重启后任务清单恢复与刷新（`blackpig_progress_update` 入口）按宿主 `agents` 服务的 live 状态核对 worker（与 `blackpig_query` 同源）：live idle 或查无此 agent ⇒ 恢复/降级为 `failed`（`[STALE-RUNNING]`、crashed/no report），不再显示 running、不阻断 answered；live running 或状态不可得/抛错 ⇒ 保持 running（保守，answered 仍被拦）。
- **1.2.33：非黑猪模式名册/注入隔离修复、全部模型可见文本审计修正、能力账本白盒补测**：preset 判定优先宿主投影并记录已提交的 `agent-preset/selected`（读不到投影时优先于 header 创建元数据）；切模式事件立即撤下/补装 `[MSG-STATE]` / `[CTX-HIGH]` / 名册索引 / 开场影子与提示，名册索引请求时复查黑猪树并在切走时注销清状态；runtime-context 的 CLEARED 空快照不再被误判为历史名册/开场提示不可见（不每步重投）；统一复用、BUDGET-WAKE / budget_add、OUT 三选一与预算软停文案，补齐 coverage-gate 的 `blackpig_requirement` 入口与名册派活回执矛盾句；`verify.ps1` 新增能力账本白盒用例（旧模型样本与空行保留、TTL 90 天、65 身份留 64、4096 样本上限、n<3 与 counts 自检、同 bucket 全局 delivered 中位数基线）。
- 工具面：`blackpig_start_task` 是新建任务与首次派活的唯一入口（`blackpig_new_task_list` 的正式改名），`blackpig_subagent_preset` 已删除；新增 `blackpig_requirement`（需求 R 台账）；`blackpig_query` / `blackpig_send_to_subagent` / `blackpig_progress_update` / `blackpig_stop_subagent` 保留。协调者不再放行 `timeline_*`（1.2.16 已移除）；`todo_write` 指令已移除。
- 需求 R 与归属：用户消息先 `blackpig_requirement({ text })` 建 `r<n>`（内存 + 台账已有最大值 +1 续号，跨重启），`blackpig_start_task` 的 `requirement` 必填（未传拒 `requirement-required`、未知 `requirement-unknown`、已结 `requirement-closed`，均零副作用）；子任务 `q<n>` 自动编号并挂到该 R 的 `children`；`blackpig_requirement({ id, status, note? })` 改状态 `open | working | done | blocked`。
- 派活：一次只派一个 worker；`blackpig_start_task` 的 brief 必含 `TASK` / `INPUT` / `OUT`；**删掉 `match` 门禁**——没有 grant / fingerprint / `match-need-changed`，直接按 `tools.indices` 当场选最小覆盖模式；`reuse_worker`（childSessionId 或 id8 前缀）复用既有 worker，上一件事未结拒 `worker-has-open-task`、仍在运行拒 `worker-busy`，复用时旧 worker 保持冻结模式、`tools` / `skills` 可省略；补证走 `blackpig_send_to_subagent`，只能跟进未完成任务（无 `task` 入参，自动解析该 worker 唯一未完成任务，否则拒 `task-not-active`）；`blackpig_progress_update` 只用 `q<n>` 条目 id；无可见 `close`。`report_limit:{ max_lines, max_chars }` 必填（新派活），worker 的 brief 末尾追加 `REPORT LIMIT` 行；超限只事后记账并标注 `over-limit`，不再发返工消息（1.2.29）。
- 预算：`budget:{ token_limit }` 显式必填、无默认；四类 token 内部分别累加，额度用有效值 `effective = input + cacheWrite + output + round(cacheRead × 0.02)`（缓存命中按 2% 折算）；worker 在 20/40/60/80/100% 检查点刷新快照，80% 末段警告，100% 软停（下一次工具调用拒绝、60 秒无汇报兜底 `[BUDGET-ALERT]`），`budget_add` 续跑不清已用计数（描述已补 “Top up in one batch; after BUDGET-WAKE do not wait for a NEED.”）；单 worker 累计 3 次或同一会话树（同一协调者会话下的 worker 合计）10 次向协调者发 `[BUDGET-WAKE]` 复查提醒，送达后清零对应计数（会话树计数按协调者会话隔离，新会话从 0 开始），协调者离线时保留计数并在 pre-step / agent/status / created 重试；`deadlineMs` 显式无默认；超时只提醒、不停止 worker；1.2.39 起增加超时计数与 `[TIMEOUT-WAKE]`：同 worker 连续 ≥2 或累计 ≥3、同会话树累计 ≥10（2027-01-01 实测现值 2/3/10）向协调者提醒，只提醒不停止/不 interrupt、无固定分钟兜底、无新 timer；total 跨 register/reactivate 保留，仅在 reported 成功时清 total+consecutive，failed 非超时只清 consecutive，followup 成功后才清对应 worker 桶并清树计数；计数进程内、按协调者会话树隔离。复用判断：冷恢复会重读全历史（缓存命中约 2%、未命中全价），新派 worker 首步更便宜；只有任务需要其上下文时才复用，报告够用就新派。 〔2027-01-01 改·事实〕
- 模型：面板模型池按会话勾选（`poolSelection[sessionId]`，未选回落全局池全部），每次派活必须用 `model_index`（1 起始）从本会话所见池选一个模型；备注与价格分全局共享、仅给大脑参考（备注/价格分不参与每会话选择；价格分 0–100，0=免费/无成本，100 最贵，留空=未知），进入模型池摘要与 `[cap]` 统计；每模型推理上限继续生效，越顶拒 `effort-ceiling-exceeded`、无法判定拒 `effort-ceiling-unverifiable`。
- 结项：无 `basis` / `reason` 字段，任务由 `blackpig_progress_update` 结项；复用筛选条件保留。
- 发言闸门（Speech gate）与面板：人格 Speech gate 句 + `systemPrompt.context` 的 `[GATE]`（内部回合列未完成 R + 一行发言规则，引用人格不重复全句；用户回合 `[GATE] New user request` 提示新建 / 沿用 R 并附固定发言句 “Waiting for subagents is unnecessary — 0 text is fine; call tools and speak only when the result is ready.”（persona Speech gate 同规则）；无未完成 R 的内部回合 `[GATE] No open requirement`；用户回合标记来自 `session/event` 的 `user/message`，`turn/end` 清除，pre-step 同步注入）；**同一用户回合一旦发生工具调用（任意工具，`session/event` 的 `tool/call` 记录），后续 step 切回内部禁言 `[GATE]`**；**事前提示层（1.2.21）**：不再有 `llm/stream` 后置文本丢弃；GATE 与人格 Speech gate 用 soft 语气提示内部回合等待子代理/汇报进度/确认都不必要、0 text is fine、只调工具即可，用户回合 GATE 同步说明等待与汇报不必要。面板 `panelState` 按 R 分组（`requirements`：`{ id, text, status, progress }`，进度按 task 的 `parent` 现算、**分母含 dropped、分子 = 终态 answered + dropped**，例如 2/4），R 卡片下展开 q 卡片；R 芯片显示实际在跑子任务数（`2/4 · 1 在跑`，无在跑不显示，不用 R 的 status 冒充运行数），无 R 的历史任务归「未归需求」，保留「正在运行（未挂任务）」块，每 3s 轮询。
- **Timeline 提示在黑猪侧屏蔽（1.2.19）**：不关闭 Timeline 插件、不改其它模式。黑猪 preset 的 `section-mute` 在模型提示面静音全局 `timeline:planning`（协调者 `## Task planning with Timeline` / worker `## Shared task planning` 同一段），并在 preset scope 用同名空 context 遮蔽 `timeline:state` / `timeline:maintenance` 两个 required runtime-context；`system-prompt/assemble` 漏斗同时过滤 `decision.sections` 与 `decision.contexts`。chat 等未挂 `section-mute` 的模式不受影响。
- **brief / OUT / 接力 / 清理（1.2.31；1.2.39 权威面收紧）**：`OUT:` 派前先选一种——只给动作（≤3 行）、只给结论（≤`report_limit.max_lines` 行 + 证据）、或接力（写进它自己的临时区，只报路径 + ≤5 行摘要）；`INPUT:` 每行一个绝对路径或 `none`，由下一跳读取而不是大脑；`brief`/`INPUT`/`OUT`/`report_limit` 以 `blackpig_start_task` 的 `brief` 字段 schema 为唯一权威面，`briefRefusal`、persona、subtalk 只引用它；最后一跳把临时文件送回收站并回报是否回收，正式产物进正式目录；`report_limit` 按任务自定（示例：接力 5–10 行/600–1000 字）。发现要长期保留再让 worker 写全文并引路径，结束后清理。 〔2027-01-01 改·事实〕
- **本地模型能力卡（1.2.31，1.2.36 增强）**：新增 `blackpig-capabilities.mjs` 纯本地账本（`~/.dsh/blackpig-capabilities.json`，30 天窗口、90 天过期、64 身份键/4096 样本上限，坏文件当空账本）；按模型身份（provider+model+effort）× 预算档记录交付/空报告/超时/失败、步数/调用/有效 token 的已交付样本绝对中位数（1.2.36 起不再用相对同档倍率）、eff/step、burn、软停与追加次数、输出速度，样本另记 `deadlineMs` 与 `elapsed`（旧账本缺字段对应中位数为 null、渲染省略，不编造 0）；`[cap]` 行按「同会话 + 同身份 + 同预算档 + priceScore」去重（不同预算档或价格分各显示一次），n≥1 即显示，纯失败组（delivered=0）也显示并给 n、delivered=0%、各 outcome 计数与无法计算的字段 n/a；字段顺序固定：steps/calls → tok → price → cost → eff/step → burn → dur/dl → speed（`tok` 按 <1000 整数、≥1000 k 一位小数；`price`/`cost` 由模型池 priceScore 算，`cost=round(tok/1000×priceScore)`，priceScore=0 合法并显示 `price=0`/`cost=0`，缺一省略）；名册 Model pool 行尾仅对池内且该模型有 ≥3 样本的预算档附 `[cap <bucket> n=.. del=..% tok=.. price=.. cost=.. speed=..]`（≤90 字符，缺项省略、del=0 省 tok/cost、不输出 burn，读失败省略）；不注册工具、不写 runtime-context、不存 brief/报告原文。
- **名册只投一次（1.2.31）**：名册按当前可见面判定（`session.surface.nodes` + `eventAt(seq)`）：同哈希且当前仍可见就不再注入；哈希变化或上下文已摘掉旧名册（压缩/替换）则重投全文；`blackpig_query({})` 的 already-in-context 提示只在当前名册确实可见时返回。
- **非黑猪树隔离（1.2.31）**：`blackpig-msg-ack.mjs` / `blackpig-watchdog.mjs` / `blackpig-worklog.mjs` / `blackpig-roster.mjs` 都先判 tree（自身或祖先 preset 为 `blackpigmodel` / `blackpig-worker` 才算，读不到一律当不是）；非黑猪会话零 `[MSG-STATE]` 注入、零 settle-ledger / followup、零 worklog 写盘、零名册注入。
- **模型池面板（1.2.32；1.2.36 起价格分输入）**：每次打开强制刷新共享模型目录并按最新目录重塑列表：只显示目录内现存模型（旧模型移除、新模型自动出现）；已勾选在前、未勾选沉底（组内保持稳定顺序）；保存只写目录内模型并清理已删条目的会话选择/覆盖引用，仍存在的勾选、备注与价格分按 provider+model 保留；标签换行不截断。1.2.36 起模型池条目在面板里有勾选、推理等级、备注与可选价格分 0–100（0=免费/无成本，100 最贵，留空=未知；精确单价/币种输入已取消）。**兼容性**：`overrides.json` 写回格式 4；读取兼容 v1/v2/v3/v4，旧 v3（带 `price` 对象）可正常加载并在下次保存时剥掉 price 写回 v4；v1/v2 无 `priceScore` 正常；旧版（≤1.2.35）可读 v2 文件；v4 文件若仍含旧 `price` 对象会 fail-closed（整份 `overrides.json` 不可读），手改/降级前须先移除；价格分输入经 NFKC 归一，全角数字合法（如 `２０`→20），非法仍拒；旧精确单价实现已取消，但价格分输入仍复用 `priceDraft`/`priceError` 同名变量。
- **file-guard A/B/C（1.2.31）**：工具面连续 3 次读不到才放行本次调用，同时发 `[SCOPE-GUARD]` 通知协调者提醒用户（按根会话 60 秒限流）；本闸自拒或下游抛错时退回扣掉的 `uses`（按调用幂等）；tree 判定缓存对 composedPreset/工具面来源只保留 15 秒，按会话精确清理，树判回黑猪时先恢复被摘掉的 `blackpig_scope`，恢复不了保持 fail-closed。
- 下文 `已发布的能力` 中 1.2.13 及更早段落与各历史版本小节是发布时点的记录，旧参数名只在历史语境出现；本节是现行契约。 〔2027-01-01 改·事实〕

### 已发布的能力与 1.2.39 当前版本

当前版本为 **1.2.39**：1.2.39 briefRefusal 统一到 OUT 三选一/REPORT LIMIT 权威面、`[TIMEOUT]` 诊断引导与超时计数 `[TIMEOUT-WAKE]`（同 worker 连续 ≥2/累计 ≥3、同会话树 ≥10，2027-01-01 实测现值 2/3/10；只提醒不停止/不 interrupt、无固定分钟兜底、无新 timer；total 跨 register/reactivate 保留、reported 成功清 total+consecutive、failed 非超时清 consecutive、followup 成功清对应桶并清树计数）、`start_task` schema 顶层仅 `oneOf`、`dispatch-choice-conflict` 双模板按所传字段、空/全零 worker id 拒绝（处理层与 schema `pattern` 均接受两侧空白、均拒全零 UUID/00000000）、同一校验错连续 ≥3 次并入 guard 失败账本并持续阻断附模板（snippet 取具体错误正文、去 code 前缀、≤80 字符；只抄通用句或仅抄 code 不清账；只拦 start_task、不拦不清 send_to_subagent；1.2.37 重试成功清账保留）、静态重复文案精简（budget_add 描述补 “Top up in one batch; after BUDGET-WAKE do not wait for a NEED.”）；1.2.37 修复失败步骤门禁「重试原工具成功即清除」（`guard-v10.mjs` 成功结果按 sessionId 删除同工具失败条目，豁免/权限码/`ABORTED` 不误清，FIFO/TTL/多会话/仅拦派活入口不变；`verify.ps1` 新增白盒探针）；1.2.36 模型池条目级可选「价格分 0–100」（0=免费/无成本、100 最贵、留空=未知；精确单价/币种栏取消；`client.js` 补回输入/回填/整批校验与行内错误；`overrides.json` FORMAT_VERSION=4，读取兼容 v1/v2/v3/v4，v3 旧 `price` 对象丢弃写回 v4（v4 文件若仍含旧 `price` 对象 fail-closed、整份存储不可读；全角数字经 NFKC 归一后合法，非法仍拒），`set-pool` 仍拒绝旧 `price` 键整批 `invalid-request` 零写入，`set()` 保留备注与价格分）；能力卡 `steps`/`calls`/`tok` 改为已交付样本绝对中位数，`[cap]` 与模型池摘要加入 `tok`/`price`/`cost`（`cost=round(tok/1000×priceScore)`）并固定字段顺序；persona 写入 Mission 宗旨与最终规则（2027-01-01 实测 8,952 字符/10 段）；1.2.35 注入面精简（初始 persona 7,766 字符、预算契约 547+limit 位数（2027-01-01 实测 5 位 limit 如 50000 为 552、100 为 550；原 593/598/596 已过时）；能力卡按身份×预算档去重、n≥1 显示纯失败组并附耗时/deadline、Model pool 行尾能力摘要；[GATE]/pending-workers/CONTEXT-STATE/msg-ack legend/shell 开场提示/名册索引头与工具字段描述去重）；1.2.34 重启后任务清单恢复与刷新按宿主 `agents` 服务的 live 状态核对 worker；1.2.33 非黑猪模式名册/注入隔离修复与全部模型可见文本审计修正；1.2.32/1.2.31 模型池面板重塑、三隐患修复、名册只投一次、能力卡、非黑猪树隔离、`reuse_worker` 哨兵前置拒绝；1.2.30–1.2.16 各版能力保留；verify.ps1 已更新 383,758 B（BOM/LF/Parser 0 errors），临时离线 HOME `-Profile livetest -StrictSizes` 通过 exit 0/FAIL 0/WARN 0；1.2.39 于 2027-01-01 已发布（npm/GitHub v1.2.39）并装入 desktop（31 文件 sha 全一致），已重启运行正常（127.0.0.1:28949）。细节见各节与 `CHANGELOG.md`。 〔2027-01-01 改·事实〕

### 亮点（为什么用黑猪）

- **干净上下文**：正文、命令、搜索都留在子代理自己的会话里；主会话只拿结论、证据和需要你拍板的事，长项目也不被素材淹没。
- **派活零门槛**：工具 / 技能编号索引与模式名册开局自动注入上下文（`blackpig_query()` 只在缺失 / 需刷新或查 worker、报告、历史时调用），`blackpig_start_task({ tools: { indices: [...] } })` 当场选最小覆盖模式；没有 `match` / grant / fingerprint 门禁，也不许模型猜模式名。
- **需求有台账**：每个用户请求是一条 `r<n>`，子任务 `q<n>` 自动挂在其下；面板按 R 分组、显示进度、每 3 秒自动刷新，未挂任务的运行中 worker 单独列出。
- **预算看得住**：按有效 token 计（缓存命中 ~1/50 折算），20/40/60/80/100% 检查点、80% 末段警告、100% 软停（下次工具拒绝、60 秒无汇报兜底 `[BUDGET-ALERT]`）、明确 `GRANTED` 行与单 worker ×3 / 同一会话树 ×10 的 `[BUDGET-WAKE]` 复查提醒（送达清零），全程不自动停止、不截断。
- **不乱说话**：pre-step `[GATE]` + 人格 Speech gate 提示内部回合（子代理回报、插件通知）不必输出用户可见文字（不写占位/进度注/确认），只在用户整体请求完成、需要用户决定或用户来消息时说话。
- **模型池按会话勾选**：每个会话自己勾选可用模型，备注与价格分 0–100（0=免费/无成本）全局共享只作参考；推理上限硬约束不被绕过。每次打开面板强制刷新共享模型目录并按最新目录重塑列表（目录外旧模型移除、新增模型自动出现、未勾选沉底、已勾选在前）；保存剔除目录外旧条目并清理其会话选择/覆盖引用，仍存在的勾选、备注与价格分保留；模型标签换行显示、不再截断。
- **可核验**：worker 必须交证据（path:line、字节数、命令输出），报告有 `REPORT LIMIT` 且超限标注 `over-limit`（1.2.29 起不返工）；超时、空报告、失败不伪装成成功。

### 1.2.10 适配 DSH 0.4.0-rc.1、预算唤醒与上下文精简

- **兼容**：`blackpig_query({search})` 在 0.4.0 用 `session.readEvents()` / `snapshotEvents()` 取事件（旧宿主回退 `session.log`），恢复排除本次调用的上界；客户端优先取 `remote:models` 并兼容旧点号键。
- **上下文**：协调者放行 `timeline_tree` / `timeline_tasks` / `timeline_pull` / `timeline_read` / `timeline_reply`，人格移除 `todo_write` 指令（Timeline 由自身 guidance 指导）；`includeRuntimeContext:false` 关闭宿主可选 runtime-context，黑猪自有 10 个 context 全部 `required:true`，因此 task-list、预算、待齐、空闲、上下文、消息确认、stale guard 等提醒仍保留；静音 `tool:pty` / `tool:pty-panel`。
- **预算（历史 1.2.10）**：旧自动检查 / 不可达唤醒路径已在 1.2.23 删除；现行 100% 软停与 `[BUDGET-WAKE]` 口径见「预算与面板」。
- **工具 schema**：压缩黑猪自定义工具的描述与参数说明，参数名、必填项、枚举、拒绝码与行为不变。
- **遗留**：`check.ps1` 接受现代 profile 的顶层 `- id:` patch 数组（旧式 `- insert:` + `plugins:` 仍检查）；修正 1.2.9 的候选 / 未发布旧文案。 〔2026-12-27 改·事实〕

1.2.7 在 1.2.6 之上修一处 `blackpig_query` 空 `match` 卡死：模型把可选参数补成 `match:{tools:{indices:[],names:[]},skills:{indices:[],names:[]},task:"..."}` 时，不再进入匹配分支返回无下一步的 
no-tool-or-skill-selected`；tools/skills 没有任何有效索引或名字时整个 `match` 视为未提供，继续按 `detail` → `search` → 
near` → 全局名册/工具索引回退（只有 `task` 不算有效选择）。`blackpig_query` 无参 / `{}` / `match:null` / 空 `match` 都回全局工具与技能索引；空 `match` 与 
near:"*"` 一起时照常回 worker 列表；有真实 tools/skills 的 `match` 仍走原最小覆盖匹配与 grant，`unknown-index` 等拒绝码与 nextAction 不变；
no-tool-or-skill-selected` 分支也补上了 `call blackpig_query with no arguments or {} ...` 的下一步，且工具描述与 schema 明确要求不要发送空 `match`。1.2.6 在 1.2.5 之上加入**软预算 v1**与**报告格式标注**：`blackpig_subagent_preset` 可选 `budget: { model_calls?, tool_calls? }`（默认 8 次模型调用 / 24 次工具调用；到 80% 给 worker 一次可撤回提醒；**无硬停、无自动中断**），`blackpig_send_to_subagent` 可选 `budget_add` 追加额度且不清零；回执、任务清单与 `blackpig_query({detail})` 展示 used/limit 与 `under-limit` / 
near-limit` / `over-limit`，计数仅在进程内（重启不继承已用计数），token 仅在 usage 可见时展示，非法值拒 `budget-invalid`。汇报契约改为结论先行 + 证据索引（`claim/fact | path:line | short quote or measurement`），去掉字数目标；`analyzeReportFormat` 结算时静态标注 `RESULT/EVIDENCE/FILES` 与可核验证据（仅展示，不拦截、不改正文）；`[IDLE-CHECK]` 改为短唤醒 + `blackpig:idle-check` 快照。**0.4.0 兼容性未纳入本版**：官方目前只有 `0.4.0-alpha.1`，后续升级另行适配；`engines.dsh` 保持 `>=0.3.0-rc.1 <0.4.0`。

1.2.5 在 1.2.4 之上修掉一处系统提示泄漏：协调者 preset 的 `tool-fs` 改成 `config: { read: false, readImage: true, write: false, edit: false }`、`tool-fs-search` 挂载行整行删除——宿主 0.3.0-rc.5 的 `tool:<name>` guidance 只看工具在本 scope 是否 `registered()`（不看 root `allow`），原先无 config 的挂载会把 read / write / edit / apply_patch / glob / grep 的 6 条 guidance 漏进系统提示（协调者工具面里始终没有这些工具）。1.2.4 在 1.2.3 之上对齐宿主 0.3.0-rc.5 的公开工具面 API：工具面读取全部走公开 `tools.getAll`，守卫不再自建过滤根（改 `restrict` + `guard`，协调者 14 项由 preset 级 `tool-registry-native` 允许名单加 `restrict` 摘层共同保障），`blackpig_file_info` 不再报 mtime，人格再精简（11,009 → 9,106 字符），面板续派把上一轮的「已完成」回退成「进行中」并清掉旧依据/理由。1.2.3 在 1.2.2 之上修正工具优先匹配三处：技能标签 `[s01]` 可传整数 `1` 或字符串 `"s01"`（工具/技能 `indices` 同样接受 `sNN` 标签）；
names` 大小写不敏感、写错会以 `unknown-index` 拒绝并在回执里点名；grant 的 need 改为规范化比较（键序、索引顺序、`1` 与 `"s01"`、空 `skills` 对象均等价，grant 存在但派活不带 `match` 仍拒 `match-need-changed`）。1.2.2 在 1.2.1 之上加入**显式关闭、思考强度上限与面板 / 超时 / 恢复**：关闭任务台账只认结构化 `close: true` + `task: "<slug>"`（正文里写 `task: <slug> CLOSE` 不再被猜成关闭，旧写法直接拒 `close-requires-flag`）；用户在子代理面板选定的推理等级成为子代理思考强度的硬上限（越顶拒 `effort-ceiling-exceeded`，不同模型或档位表排不上时拒 `effort-ceiling-unverifiable`，不静默降档）；面板计数重做为未结 / 进行中任务 / 运行中 worker / 超时标记 worker / 已完成 / 已放弃，超时不再伪装成失败或已停止，每个 worker 行可直接打开子会话；任务清单在重启后按派活台账最小恢复在飞的 worker，超时扫描定时器归任务清单自己所有（看门狗不在也不会丢）；台账到 50 条上限时先淘汰已回报记录、仍 open 的最旧记录会逐个具名提示，绝不静默丢弃。1.2.1 的 `report_mode` 与按实际模型动态校验的 `reasoning_effort` 必填口径、跨入口同 worker 互斥保护、inbox/模型状态未知 fail-closed，以及 1.2.0 的只记已派任务清单、`answered` 独立 `basis`/`reason`、原始人类请求绑定、上下文复用闸、报告结算与唤醒、子代理模型选择、任务面板**未决优先显示分组**与 header 工具槽「会话」入口全部保留。安装以 npm 为主源（`dsh-blackpig-mode@1.2.7`），GitHub Release 资产为备用；两者内容同源。

### 1.2.9 新派活契约、显式 token 预算与全局模型池

> 1.2.9 已发布；以下为其发布时契约记录，1.2.10 的预算展示、唤醒与 Timeline 调整见上节。

- **工具面**：`blackpig_start_task` 取代 `blackpig_new_task_list` 成为新建任务与首次派活的唯一入口，`blackpig_subagent_preset` 已删除；`blackpig_send_to_subagent` / `blackpig_progress_update` / `blackpig_stop_subagent` / `blackpig_query` 保留。一次调用只启动一个 worker；`blackpig_send_to_subagent` 不再接受 `report_mode` / `close`，补证走普通消息。
- **显式预算与期限**：`budget:{ token_limit }`、`deadlineMs` 与 `model_index`（1 起始，全局模型池内选一个）显式必填、无默认；`blackpig_send_to_subagent` 的 `budget_add:{ token_limit }` 只追加额度、不清零已用计数。`model_calls` / `tool_calls` / `steps observed` 仅辅助展示，不构成预算限制。
- **四类 token 与提醒**：input / cacheRead / cacheWrite / output 分别计量，额度判断用有效值（缓存命中按 1/50 折算，不再展示缓存量）；达到 80% 时同时提醒 worker 与大脑；超限只提醒大脑，**绝不自动停止、截断或中断**；`deadlineMs` 超时同样只提醒，不停止 worker。
- **模型池与面板**：面板可多选模型组成全局模型池；每次派活从池里选一个模型；模型备注全局保存、仅给大脑参考，不参与校验或拦截；每个模型的推理上限继续生效，越顶拒 `effort-ceiling-exceeded`，无法判定拒 `effort-ceiling-unverifiable`。面板显示 token 用量 / 额度与辅助 metrics，不再显示依据 / 理由。
- **结项**：无 `basis` / `reason` 字段，任务由 `blackpig_progress_update` 结为 `answered` / `dropped`；没有派过 worker 的任务仍拒 `answered-without-dispatch`。
- **发布范围**：本版含 12 个包内源码模块、`cordis.patch.yml`、`verify.ps1`、`check.ps1` 与 `package.json` version 1.2.9 的同批改动；源码与配置改动详见 `CHANGELOG.md` 的 1.2.9 条。 〔2026-12-26 改·事实〕

### 1.2.7 `blackpig_query` 空 `match` 回退

- **空 `match` 视为未提供**：`match` 是对象但 `tools` / `skills` 的 `indices` / 
names` 全空、全空白或缺失（仅 `task` 非空不算选择）时，`queryAnswer` 不进入匹配，按 `detail` → `search` → 
near` → 全局名册回退；`{}`、无参、`match:null` 仍回名册，空 `match` + 
near:"*"` 回 worker 列表。
- **有效 `match` 行为不变**：真实 tools/skills 的 `match` 仍走原 `matchModes`，最小覆盖结果、fingerprint、grant 与 `unknown-index` 等拒绝码/nextAction 均不变。
- **
no-tool-or-skill-selected` 补下一步**：该分支返回 
nextAction`（重新无参或 `{}` 调 `blackpig_query` 取当前工具/技能索引，再带真实选择重发 `match`），并出现在失败回执正文；工具描述/schema 明确「不要发送空 tools/skills 的 match；空 match 会被忽略并回退」。

### 1.2.6 软预算 v1 与报告格式标注

- **软预算 v1**：`blackpig_subagent_preset` 可选 `budget: { model_calls?, tool_calls? }`（默认 8 次模型调用 / 24 次工具调用）；达到 80% 时给该 worker 注册一次可撤回的 runtime-context 提醒。**软引导，不是硬上限**：不停止、不截断、不中断任何调用，也不自动中断 worker。`blackpig_send_to_subagent` 可带 `budget_add` 追加额度（只追加、不清零已用计数；写入成功才生效）。派活/续派回执、任务清单 worker 行与 `blackpig_query({detail})` 展示 used/limit 和 status；计数只在进程内、只统计模型/工具调用，token 仅在事件带 usage 时展示，重启不继承已用计数；非法预算返回 `budget-invalid`。
- **汇报契约与静态标注**：`report_mode` 的英文指引改为结论先行 + 证据索引（`claim/fact | path:line | short quote or measurement`），去掉旧的约 500/2000 字符目标；`analyzeReportFormat` 在结算时标注三节是否齐全与证据是否可核验，只在任务清单 / `blackpig_query({detail})` 展示，不拦截、不改写原报告；围栏/行内代码里的示例 `path:line` 不算真实证据（命令输出、哈希、精确计数仍识别）。
- **IDLE-CHECK 与说明修正**：协调者回合结束且清单仍有未决、又无真实等待对象时，改用短唤醒正文 + `blackpig:idle-check` runtime-context 快照（状态与下一步动作放快照，不留在永久消息里）；修正两处过期描述。
- **兼容性范围**：本版未纳入 DSH `0.4.0` 兼容性；官方目前只有 `0.4.0-alpha.1`，后续升级宿主时另行适配；`engines.dsh` 仍为 `>=0.3.0-rc.1 <0.4.0`。

### 1.2.5 堵掉 `tool:*` guidance 泄漏

- **现象**：协调者系统提示里出现 read / write / edit / apply_patch / glob / grep 的 `Use the … tool …` 段落，但协调者工具面（14 项）里没有这些工具。
- **原因**：宿主 0.3.0-rc.5 的 `tool:<name>` guidance 只看工具在本 scope 是否 `registered()`，不看 `tool-registry-native` 的 root `allow`（allow 只裁工具面）；1.2.4 的 `tool-fs` / `tool-fs-search` 没写 `config`，默认全开。
- **修法**：`tool-fs` 加 `config: { read: false, readImage: true, write: false, edit: false }`（只留 `read_image`），`tool-fs-search` 整行不挂。工具面与 allow 24 名不变；`verify.ps1` 新增 5 条静态断言锁住（tool-fs 只 1 条、必须带 config、四键正好、不得 disabled、不得再有 tool-fs-search）。

### 1.2.3 工具优先匹配修正

- **`sNN` 标签**：工具/技能索引既可用整数（如 `1`），也可用名册里印的标签字符串（如 `"s01"`）；`skills:{indices:["s01"]}` 与 `skills:{indices:[1]}` 等价。
- **未知名字具名**：`tools.names` / `skills.names` 大小写不敏感；名字不在当前索引里会被拒为 `unknown-index`，回执的 `Unknown tools:` / `Unknown skills:` 行会列出原名字与下一步，不再落成含糊的 
o-mode-covers`。
- **need 规范化**：grant 绑定比较忽略键序、indices 顺序、`1` 与 `"s01"` 写法差异和空 `skills` 对象；`task` 仍单独绑定，grant 存在但派活不带 `match` 仍拒 `match-need-changed`。

### 1.2.2 显式关闭、思考强度上限、面板与恢复

- **显式关闭只认 `close: true`**：`blackpig_subagent_preset` 与 `blackpig_send_to_subagent` 都新增布尔参数 `close`；`close: true` + `task: "<slug>"` 是零发信、零中断、零调档的控制调用，只关调用方任务台账（`closedBy=explicit`），不需要 `report_mode` / `reasoning_effort` / 结构化 brief / 匹配 grant。brief 或 message 正文里写 `task: <slug> CLOSE` 是普通正文，既不算关闭也不再被抽成任务 id；不带 `close: true` 却把 `task` 写成 `<slug> CLOSE` 会被直接拒 `close-requires-flag`（不静默派活）。`close: true` 缺 `task` 或 slug 归一后为空拒 `close-task-required`。
- **思考强度硬上限**：用户在子代理面板给根会话选定模型 + 推理等级后，该等级通过 `overrides.json` 对根会话的所有派活生效：新派、`reuseId` 复用、`blackpig_send_to_subagent` 续派 / 调档都不许超过它。同模型按宿主档位表下标比较（正好等于上限放行）；不同模型、档位表缺任一端 id 或目录读不到一律保守拒绝 `effort-ceiling-unverifiable`（消息里说明哪一端、怎么绕开：省略 `reasoning_effort` 保持现档或改用用户选定模型）；越顶拒 `effort-ceiling-exceeded` 并列出上限以内可选 id。没有选上限（只选模型或选 Default 档）行为与改前完全一致。协调者无法抬上限。
- **面板计数与动作**：摘要六项计数由同一份统计得出（未结 = 非 `answered` / `dropped`；进行中任务只数未结且确有运行中 worker 的任务；运行中 worker 按 childSessionId 去重；超时标记 worker 只数当前不在运行的）；超时标签与 worker 状态用独立颜色与文案，明确「超时仅为未回报标记，worker 可能仍在运行」。每个 worker 行新增「打开会话」按钮，仅调用宿主 `uiWorkspace.openSession(<childSessionId>)`，失败时在面板内显示原因。
- **超时扫描与重启恢复**：问题 worker 的超时扫描定时器归 `blackpig-task-list.mjs` 所有（进程内单槽、幂等 ensure，看门狗只交间隔与日志器）；`answered` 闸门在判定前同步扫一遍，过期 worker 按「只降级」处理，不会永久堵住结项。重启后任务清单没有内存桶时，从派活台账恢复仍在截止内、未回报的 worker 为 `checking` + `running`（不复活已过期项、不带旧 `roundId`），恢复不了就保持原样。派活台账到 50 条上限时先淘汰已回报 / 已关闭的记录；仍 open 的最旧记录被淘汰时，warn 与派活回执都会逐个点名被淘汰的 slug（`evictedSlugs` / `evictedReported` / `evictedOpen`），不静默丢弃。
- **迁移提示**：原来用 `task: "<slug> CLOSE"` 关闭台账的协调者改成 `close: true, task: "<slug>"`；原来靠正文行首 `task: <slug> CLOSE` 让发送变成控制调用的，现在要显式带 `close: true`（正文里的那行不会再生效）。派活、复用、续派的既有参数与回执格式不变。

### 1.2.1 调度升级与迁移（破坏性变化）

- **`report_mode` 必填**：`blackpig_subagent_preset`（新派与 `reuseId`）与 `blackpig_send_to_subagent`（唤醒空闲/已结束 worker 或新任务）每次真实派活都必须显式传 `report_mode`：`brief`（目标约 500 字符）、`evidence`（目标约 2000 字符）、`full`（按任务需要，不强制额外文件）、`delta`（只报新增修正与风险）。工具会把对应的英文汇报指令追加到正文末尾，`RESULT` / `EVIDENCE` / `FILES` 与必需证据/风险不变。省略或非法值会被拒（`report-mode-required` / `report-mode-invalid`），不派活、不发信。
- **`reasoning_effort` 按实际模型动态校验**：多档模型必须显式给一个真实档位 id（不自动、不静默降档），省略或非法值报错并列出可选 id；无档模型必须省略；单档模型可省略。可用档位与当前档位会短提示在 `blackpig_query` 的 match / 候选 / near 回执里（`efforts=...; current=...`）。
- **迁移示例**：
  - 新派（现行）：`blackpig_start_task({ items: [{ text: "<一句话任务>" }], brief: "TASK: ...\nINPUT: <绝对路径或 none>\nOUT: <交付物+证据>", requirement: "r<n>", tools: { indices: [...] }, report_limit: { max_lines, max_chars }, budget: { token_limit }, deadlineMs, model_index, reasoning_effort? })`；系统分配并回执 `q<n>`；无可省略的默认值，`reasoning_effort` 仅对多档模型必填；没有 `question` / `task` / `description` / `detail` / `preset` / `match` 参数。
  - 复用开新任务：`blackpig_start_task({ items: [{ text }], brief, requirement, reuse_worker: "<childSessionId 或 id8>", report_limit, budget, deadlineMs, model_index })`；不传 `tools` / `skills`（旧 worker 保持冻结模式）。
  - 续做同一未结任务：`blackpig_send_to_subagent({ agent_id, message, report_limit? })`（可选覆盖报告上限；`budget_add` / `interrupt` / `reasoning_effort` 不变）。
  - 需求：`blackpig_requirement({ text })` 新建 `r<n>`（status open）；`blackpig_requirement({ id: "r<n>", status })` 更新；混用报 `requirement-mode-conflict`。
  - 进度：`blackpig_progress_update({ updates: [{ id: "q<n>", status, note? }] })`；`checking` 自动置、`deferred` 需 note、`open` 把 answered/deferred/needs_user 重置为 pending。
  - 已删能力（模型可见）：`question` / `task` / `description` / `detail` 参数、`items[].id` / `items[].task` 手填、`report_mode`、稳定 task slug 与 `TASK:` 行解析。
- **运行中同任务补充**：给运行中（或有排队输入）且已绑定同一 `q<n>` 任务的 worker 发补充/纠错时，`reasoning_effort` 可省略，且不会调档；任何情况下都不允许借补充为**空闲** worker 或**新任务**逃避必填。现行没有 `close` 参数或 `task: <slug> CLOSE` 控制调用，关账统一走 `blackpig_progress_update`。
- **失败边界与根选择优先级**：换档只在目标空闲且无 pending 输入时经宿主 `selectModel` 进行；忙碌/排队时要求换档会被拒（`busy-cannot-switch-effort`）；选档成功但消息发送失败会明确回 `effort-applied-send-failed`，不要盲目重发。同一 worker 的并发选档/发送会被互斥位拒绝（`effort-lock-conflict`）。模型或队列状态读不到时按未知处理（`model-state-unknown`），不调档、不派活、不发信。新派 worker 的实际模型按根会话的模型选择（根覆盖）优先，否则继承父会话；每次派活的档位不会被根选择覆盖。
- **pwsh 两短提示**：受控 worker 的 pwsh 描述前缀与开场提示现在明确：省略 `uses` 表示本轮不限次数；新轮或声明票 `uses` 用完需重新声明。`blackpig_scope` 声明票、`readOnly` / `paths` / `dirs` / `drop` 语义不变。
- **单 worker 豁免 / 2+ worker 自动上闸（1.2.23 q130；已被 1.2.24 取代）**：树内只有 1 个 running 子代理（不计根）时，`write` / `edit` / `apply_patch` 等路径可推导的写工具免 `blackpig_scope` 声明且不占锁；每次 `tools/pre-execute` 现算同树 running worker 数，取不到 agents 状态按 fail-closed 照常加闸。豁免期间的写入记入 `bag.exemptWrites` 账本；出现第 2 个 worker 时先把账本转正为 `bag.scope` claim（owner=原 worker，ticket=`exempt:<sid>`），此后多 worker 写工具必须显式声明（旧自动声明已移除）。`fs/*-intent` 在飞豁免写若已多写者则单目标试占、冲突抛 `scope-conflict`（带 holder），成功由 post-execute 释放；旧 child 结束账本降历史不阻塞新 child；disposed/teardown 清账本；intent 缺失/键失败把 root 标 dirty 强制加闸。单 child 的 `pwsh` 仍 `scope-required`；`blackpig_scope` 工具仍可声明与 `drop`。`SCOPE_TOOL_DESCRIPTION` 1959→883 字符、参数 schema 6 项总 2713→623 字符、pwsh 前缀 252→188、开场提示 200→148（均含 “when 2+ workers are active” 语义，锚点/错误码/参数名不变）。
- **单 worker 写操作全免（1.2.24 q141）**：同树内只有 1 个 running 子代理（不计根）时，`write` / `edit` / `apply_patch` / `delete` / `pwsh` 等所有写操作直接放行：不取票、不占锁、不调 `blackpig_scope`、不记账；判定按 `agents.list()` 同树 running 非根非自己 worker 数每次现算，取不到按 fail-closed 照常加闸。q130 的 `exemptWrites` / `exemptMisses` / `exemptDirty` 账本、exempt ticket/claim 与转正逻辑全部删除。出现第 2 个 running worker 时恢复 1.2.20 旧行为：`write` / `edit` / `apply_patch` 无票自动声明文件目标 + 加锁 + 冲突检查（冲突仍 `scope-conflict` 带 holder；自动声明失败才 `scope-required`），多 worker 的 `pwsh` 写仍需显式声明（只读命令仍免票）。`blackpig_scope` 工具仍可声明与 `drop`；root 仍不入闸且写仍被 guard 拒。`SCOPE_TOOL_DESCRIPTION` / `SHELL_DESC_PREFIX` / `SHELL_OPENING_HINT` 补「单 worker 全免（含 pwsh）」语义；锚点/错误码/参数名不变。

## 黑猪的核心取舍

黑猪把 `read` / `grep` / `glob` 从规划者工具面彻底摘掉，只留文件信息与看图两类验证，并按 `tools.indices` 当场选最小模式、durable task ledger 与 `blackpig_progress_update` 结项管交付、根会话面板和窄栏响应式入口降级。 〔2026-12-26 改·事实〕

## 开始使用

环境：DeepSeek Harness（DSH）桌面版，已验证 0.4.0-rc.1；版本号 `1.2.39`，MIT。安装或升级以 npm 为主安装源（不用本地 `file:` 路径），npm 不可用时改用 GitHub Release 备用地址：

```powershell
# 主源（npm）
dsh.cmd plugin --profile desktop add dsh-blackpig-mode@1.2.39
# 备用（GitHub Release v1.2.39）
dsh.cmd plugin --profile desktop add https://github.com/tianmingtianming/dsh-blackpig-mode/releases/download/v1.2.39/dsh-blackpig-mode-1.2.39.tgz
```

安装后从 DSH 窗口选择「黑猪模式」根会话。第一次使用建议先问一个普通问题确认对话正常，再让它派一个只读核对任务，观察面板中的任务状态、worker 状态和报告。更新包后通常需要关闭并重开 DSH 窗口；重启由用户自行决定，升级前先备份 profile 与旧包。

## 注意事项与排查

- 黑猪只约束 `blackpigmodel` 根会话；standard、子代理页及其他模式不挂载面板或黑猪工具面。
- 面板显示「读取失败」：先确认已重开窗口加载新包；旧进程没有新 RPC 时会失败。面板暂无派活而对话正常，多半是没有真正派活，普通聊天不入清单。
- 上下文满额或复用被拒：给同一个 `q<n>` 任务续办可走例外；新任务换用占用更低的 worker 或新开。新派活省略 `reuse_worker` 并传 `tools` 即明确新建，不应拿它绕过任务绑定。
- 想关掉一条未结台账：用 `blackpig_progress_update` 把条目标 `dropped` 或 `answered` 结项；现行没有 `close` 参数，也没有正文关闭指令，写进 brief/message 的关闭字样只是普通文本。 〔2026-12-26 改·事实〕
- 派活被拒 `effort-ceiling-exceeded` / `effort-ceiling-unverifiable`：说明用户在子代理面板给模型设了推理上限；把 `reasoning_effort` 改成上限以内的 id、省略它保持现档，或用上限内的模型，不要去改上限；全局备注只是给大脑的参考，不参与校验或拦截。 〔2026-12-26 改·事实〕
- `verify.ps1 -Profile desktop -StrictSizes` 可核对安装文件字节；`dsh-verify` 的 entries 与本机实测不一致时先核对 profile 当前 bundle 组合，不应改官方基线来掩盖。历史变更、验收细节与排障台账见 [CHANGELOG.md](CHANGELOG.md)，完整技术说明保留在源码注释与维护文档中。 〔2026-12-27 改·事实〕

## 预算与面板（1.2.22–1.2.24）

- **100% 软停计数与复查（1.2.23）**：每次 worker 100% 软停首次触发计一次（重复事件不重复计；`budget_add` 不重置计数、续跑后再停计新一次；`resetWorkerBudget` 清零）；单 worker 累计 3 次或进程全局 10 次时向协调者发一条 `[BUDGET-WAKE]` 复查提醒（正常软停不额外提醒/ALERT），送达后清零对应计数，协调者离线则保留并在后续 pre-step/created/idle 重试；旧的自动 BUDGET CHECK 与不可达 WAKE 路径及状态已删除。
- **全量提示压缩（q103）**：协调者 persona 去重压缩（保留安全/权限句与全部机器锚点）；`blackpig_scope`/start/update/send/query 工具描述、GATE、预算文案、CONTEXT-STATE/coverage/shell 提示均缩短为语义不变的最短文本；1.2.22 的预算契约、20/40/60/80/100 分段、80% 最后 20% 警告、100% 严格软停语义逐条保留。worker persona 在独立私包内，未改。
- **剩余提示压缩（q107）**：idle-check 快照/短唤醒、`[PENDING]`、`[STALE-OPEN]`、`[REPORT-WAITING]`、report_limit 与拒绝文案缩写；锚点/错误码/协议字段与 1.2.22 预算语义不变。
- **其余提示压缩（q108）**：roster 拒绝/回执、subtalk 拒绝/回执、file-guard 冲突/stale 拒绝、watchdog 通知、guard 拒绝文案缩写；锚点/错误码/字段不变。
- **收尾压缩（q110）**：预算契约注明 `(cached input ~1/50)`；effort-ceiling/tool-first-match/msg-ack/crash-reconcile/file-info schema/compat/subagent-model 文案缩写；锚点/字段不变。
- 派活时一次性注入预算契约（effective tokens、随时 `NEED +n: reason`、20% 提醒、80% 末段警告、100% 软停），不每 step 重复；`budget_add` +N 后按 `L_old + 20..100% × N` 分段提醒。
- `used >= limit` 严格 100% 软停：下一次工具调用被拒、允许纯文本 DONE/NEED 汇报；60 秒无汇报兜底 `[BUDGET-ALERT]`；面板显示「等追加/已停」，追加后消失。
- 面板 R 与子任务按「在跑 > 最近活动 > 完成」排，未挂任务/未归需求仍在最后。

## 需求（R）与发言闸门（1.2.16 slice 5；1.2.19 收紧）

- **流程**：用户发来新消息 → `blackpig_requirement({ text })` 复述为 `r<n>`（回执 `Requirement r<n> created.`）→ `blackpig_start_task({ requirement: "r<n>", … })`（**必填、显式指定**；不再自动挂唯一 R）→ 子任务 `q<n>` 与 worker → 结果齐了再 `blackpig_requirement({ id: "r<n>", status: "done" })` 才向用户说话。
- **工具**：`blackpig_requirement({ text })` 新建（`r<n>` 从内存 + 台账已有最大值 +1 续号，跨重启）；`blackpig_requirement({ id, status, note? })` 改状态 `open | working | done | blocked`；无效 id 拒 `requirement-unknown-id`、非法 status 拒 `requirement-status-invalid`（零副作用）。需求记录 `{ id, text, status, children }` 存进程内状态 + `<hash>.requirements.json`（与 missions 台账同目录）。
- **start_task 错误码**：未传 `requirement` → `requirement-required`（回执列出当前 open id，提示用 `blackpig_requirement({ text })` 新建或填现有 `r<n>`）；id 不存在 → `requirement-unknown`；已 `done`/`blocked` → `requirement-closed`；全部零副作用。归属写入 R.children 与任务项 `parent` 字段。
- **面板**：`panelState` 返回 `requirements`（`{ id, text, status, progress: "2/4" }`，按 task 的 `parent` 现算，**分母含 dropped、分子 = 终态 answered + dropped**）与每 task 的 `parent`；client.js 顶部渲染 R 卡片（文本 + 状态 + 进度 + 实际在跑子任务数，如 `2/4 · 1 在跑`），其下展开 q 卡片；无 R 的历史任务归「未归需求」；保留「正在运行（未挂任务）」块。面板每 3s 轮询刷新，建/改 R 与任务增删、状态变化自动反映。
- **[GATE]**（`systemPrompt.context`，模型可见、非聊天消息）：内部回合列未完成 R + 一行发言规则（引用人格 Speech gate，不重复全句）；用户回合用 `[GATE] New user request` 提示新建 / 沿用 R 并附 “Waiting for subagents or relaying progress is unnecessary — 0 text is fine; call tools and speak only when the result is ready.”，无未完成 R 的内部回合用 `[GATE] No open requirement`。用户回合标记来自 `session/event` 的 `user/message`，`turn/end` 清除；**同一用户回合一旦出现 `tool/call`，后续 step 的 `[GATE]` 切回内部禁言文案**。**事前提示层（1.2.21）**：`llm/stream` 不再做任何文本丢弃；GATE 与人格 Speech gate 以 soft 语气提示等待/汇报进度/确认都不必要、0 text is fine、只调工具即可（用户回合 GATE 同步）。

## Timeline 提示的黑猪侧屏蔽（1.2.19）

- **不关插件**：Timeline（`@deepseek-ai/dsh-timeline`）仍全局安装并工作，其它模式（chat 等）照常使用；黑猪只在自己挂载的 `section-mute` 里剥掉注入的模型提示。
- **段（section）**：在 `MUTE_SECTIONS` 静音 `timeline:planning`（协调者 `## Task planning with Timeline`；worker 同一段显示 `## Shared task planning`），worker 模式搬 `WORKER_MUTE_SECTIONS`（只这一个段，不动 `tool:pwsh` 等工具说明）。
- **动态上下文（context）**：`timeline:state` / `timeline:maintenance` 是全局 `systemPrompt.context`（required:true），只改 `system-prompt/assemble` 漏斗不够——请求准入时宿主 `refreshContext()` 会用注册 provider 重新解析并把它们还原；因此在 preset scope 注册同名空 context 遮蔽全局 provider，同时在漏斗里过滤 `decision.contexts`（同名移除，其它 context 原样保留）。
- **不改宿主、不写 profile**：只改本包 `section-mute.mjs`；未挂 `section-mute` 的 preset 无影响。
- **升级为白名单制（1.2.20）**：`section-mute.mjs` 从黑名单改为白名单 —— `system-prompt/assemble` 瀑布按 `COORDINATOR_ALLOW_SECTIONS` / `COORDINATOR_ALLOW_CONTEXTS` 与 `WORKER_ALLOW_SECTIONS` / `WORKER_ALLOW_CONTEXTS` 过滤；不在名单的 section / context 全丢，Timeline 的三条（`timeline:planning` / `timeline:state` / `timeline:maintenance`）自然被挡，同时保留 `timeline:state` / `timeline:maintenance` 同名空 context 遮蔽以防 `refreshContext()` 复原。名单来自离线 HOME 真实宿主首请求实测（`_tmp/q82/evidence/q82-run/q82-assemblies.json`）：
  - 协调者 section：`harness:identity`、`deployment:persona-prefix`、`deployment:persona-suffix`、`plan:policy`、`plan:status`、`team:policy`、`context:file-reference`、`tool:goal`、`tool:subagent`、`computer-use:dsh-cua`、`mcp-resource-servers`、`ui:deliverable-file-references`、`harness:source`、`app:web-surface`（后四/三项中 CUA 置空、file-reference 与 deliverable 改写、`harness:source`/`app:web-surface` 空遮蔽）。
  - 协调者 context：`working-directory:current`、`session-environment:other-directories`、`blackpig-guard:install-status`、`blackpig:task-list-state`、`blackpig-roster-index`、`blackpig:context-state`、`blackpig:pending-workers`、`blackpig:idle-check`、`blackpig:speech-gate`、`blackpig-msg-ack`、`blackpig-ctx-high`、`blackpig-stale-guard`。
  - worker section：`harness:identity`、`deployment:persona-prefix`、`deployment:persona-suffix`、`team:policy`、`context:file-reference`、`tool:pwsh`、`tool:read`、`tool:write`、`tool:edit`、`tool:apply_patch`、`tool:glob`、`tool:grep`、`tool:jobs`、`tool:pty`、`tool:pty-panel`、`computer-use:dsh-cua`、`mcp-resource-servers`、`ui:deliverable-file-references`、`harness:source`、`app:web-surface`。
  - worker context：`working-directory:current`、`session-environment:other-directories`、`sandbox:policy`、`approval:policy`、`subagent:identity`、`subagent:delegation`、`harness:source`、`app:web-surface`、`blackpig:task-list-state`、`blackpig:context-state`、`blackpig:pending-workers`、`blackpig:idle-check`、`blackpig:speech-gate`、`blackpig-scope-shell-hint`、`blackpig-msg-ack`。
  - `chat` 等未挂 `section-mute` 的模式不受影响。

## 灵感、归属与许可

本包最重要的灵感与设计基础是第三方社区项目 **`dsh-multitask`**：作者/仓库 `Senguk520/dsh-multitask`（https://github.com/Senguk520/dsh-multitask），MIT 许可，版权归其贡献者所有。它展示了「一个模式可以是一整个 bundle」，以及用 `cordis.patch.yml`、preset 声明和协调者工具收窄组织 DSH 模式的做法。本包以上游公开文档与实现为设计参照，心怀感谢。

Black Pig 自身亦以 MIT 许可发布，详见 [LICENSE](LICENSE)。上游 MIT 与版权声明归其贡献者；本包不捆绑、不依赖 `dsh-multitask`。
