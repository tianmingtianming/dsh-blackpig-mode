关键词：黑猪名册, 复用判据, reuse_worker, INPUT 路径相关性, input-paths-unparseable, reuse-path-unrelated, REUSE-MISSED?, reuse-turn-failed, 方向敏感, search 要具体文件, isSeeded, 227 个工人样本, blackpig-worker 工具面, 否决的软手段, opaque provider/model, reasoningEffort, effort-ceiling, 无 report_mode/close 〔2027-01-01 改·事实〕
场景:改名册/派活/复用判据,或查 worker 为何算「碰过」某 INPUT 路径、工具面与模型档位从哪来;历史见 records/blackpig-roster-dispatch-criteria-台账-2026.md.

# 黑猪名册与派活判据（dsh-blackpig-mode）
本卡最近全文复核：2027-01-01（按工作区源码+1.2.39 现行契约复核;数量/版本/路径按 `package.json`、`preset-tools-cache.json`、`cordis.patch.yml`、`blackpig-*.mjs` 现查）。〔2026-12-30 改·事实〕
分工:硬闸/清单/预算/模型/面板=《黑猪派活硬闸》;live 取数/白名单=《preset 运行时名册与 live 判据》;用量数字=《黑猪 worker 用量可见》;发版=《黑猪模式发布纪律》。

## 名册与选人
- 名册问题根因是「该查没查」:能做成工具侧可检查的硬判据,就别写成名册里一句建议(自证式判据在长会话必被静默跳过)。
- 227 个工人样本:95% 调用只需 6 工具(pwsh/read/edit/write/grep/todo_write);「browser 0 次」作废(实为 `mcp__web_browser__` 1 会话 45 次)。
- `blackpig-worker` 只执行 brief、只回报证据;工具面由 worker 模式包内置 restrict 收窄(历史 33→31→15),数量按 `preset-tools-cache.json` 现查。
- 不给 mode 行加名字/用途(用户否决);不按工具数挑;`— [unknown]` 三源见 live 卡。

## 复用（`reuse_worker`,1.2.31 现行）
- `tools` 与 `reuse_worker` 二选一（1.2.39 schema 顶层仅 `oneOf`；同传拒 `dispatch-choice-conflict` 并按所传字段选 `START_TASK_TEMPLATE_NEW`/`_REUSE`）；`reuse_worker` 只收空闲/已结束 worker,且只收合法 worker id(完整 UUID 或 8 位 id8;哨兵/全零（`00000000`/全零 UUID）/空串拒 `reuse-worker-invalid`),保持冻结模式(`tools`/`skills` 省略且忽略),按本次 `budget.token_limit` 重设预算;派发失败回滚已建 `q`。硬拒码见硬闸卡。
- INPUT 路径相关性只作软提示,不再逼二选一(旧 `reuseId`/`fresh` 闸作废):新建且真有 worker 碰过 INPUT → 回执追 `[REUSE-MISSED?] <id8> touched this brief's INPUT (<kind> x<n>) … prefer reuse_worker`;`reuse_worker` 未碰 INPUT → `degraded:['reuse-path-unrelated']` 不拦;无 INPUT 路径不判。`freshReason`/`fresh-needs-reason` 仅内部 delegate 路径。
- 相关判据(方向敏感+归一化):记录路径=INPUT 本身或其子路径才算,祖先目录不算;`/`≡`\`、去尾分隔符、大小写不敏感;`search` 要命中形似具体文件(末段带扩展名;grep 单文件算、glob 目录不算);只搜过父目录→弱信号,只提示不拦;复用闸与 `blackpig_query({near})` 共用 `recordHitsInput()`。强 read/shell-read/search、弱 write/shell-write(标 may not have read);near 汇总 `hits: read×2, write×1`。数据源 worklog(`~/.dsh/blackpig-worklog/`)。
- INPUT 段有内容却无绝对路径 → 拒 `input-paths-unparseable`（1.2.39 文案统一为“每行绝对路径或写 `none`”并给 Windows/POSIX 例）；空段/`none` 放行。`briefRefusal`、OUT/INPUT 细节与 `report_limit`/`REPORT LIMIT` 以 `start_task` 的 `brief` 字段 schema 为唯一权威面（1.2.39 统一）。 〔2027-01-01 改·事实〕记账子会话:`origin==='subagent'` 或 `delegationDepth>0`,`isSeeded:true` 的 fork/种子根不算,前两项不成立才用 `parentSession` 兜底。
- 复用两道闸:闸一发送前 `llm.listProviders`,只明确无 adapter 才拦、不发送;闸二投递后 900ms/40ms 回读同一轮新 `turn/end`,仅 `kind==='error'` 才 ok→false 报 `reuse-turn-failed`(其余 ok:true、提前退出、不改 steer 语义)。
- 冷恢复成本与复用判断（1.2.30）：机制在插件本体，回执 / `budget_add` 描述 / `[BUDGET-WAKE]` 运行时自提示，本卡不复述；只留设计结论——仅当任务需要其上下文才复用，只需要报告就新派。 〔2026-12-29 改·事实〕
- 名册只投一次（1.2.31）：`rosterIndexDeliveryOf` 按当前可见面判定（`session.surface.nodes` + `eventAt(seq)`；runtime-context section `blackpig-roster-index` 或文本兜底）。哈希一致且当前可见→skip 不注入；哈希变化或旧名册已被压缩/摘除→full 重投；`blackpig_query({})` 的 already-in-context 只在当前名册可见时提示；`rosterIndexDelivered` 每会话记录，`agent/disposed` 清理。 〔2026-12-30 改·事实〕
- 本地模型能力卡（1.2.31，1.2.36 增强）：`blackpig-capabilities.mjs` 按模型身份（provider/model/effort）× 预算档记 30 天事实样本（含 `deadlineMs` 与 `elapsed`，旧账本缺 deadlineMs 按 0 兼容、缺 steps/calls/tokens.effective 保留 null 渲染省略不编造 0），`blackpig_start_task` 回执附 `[cap]`，去重键为「同会话 × 身份 × 预算档 × priceScore」（同身份不同预算档各显示一次）；n≥1 即显示，纯失败组（delivered=0）也给 n、delivered=0% 与各 outcome 计数（算不出的输出 n/a）；聚合按 `at - dispatchedAt` 求耗时中位与 deadline 触线次数，`[cap]` 字段顺序固定为 steps/calls → tok → price → cost → eff/step → burn → dur/dl → speed（steps/calls/tok 为已交付样本绝对中位数，tok <1000 整数/≥1000 k 一位小数，cost=round(tok/1000×priceScore) 仅 tok 与 priceScore 都有才显示（priceScore=0 合法并显示 price=0、tok 有效时 cost=0，不省略），price/cost 缺一省略，无 price 不按 0）；名册 Model pool 行尾仅对池内且该模型有 ≥3 样本的预算档附 `[cap <bucket> n=.. del=..% tok=.. price=.. cost=.. speed=..]`（≤90 字符，缺项省略、del=0 省 tok/cost、不输出 burn，读失败省略；roster 从池条目读取 priceScore 传入），其它提示不重复此摘要；纯本地账本，不注册工具、不写 runtime-context。 〔2026-12-31 改·事实〕
- 非黑猪树隔离（1.2.31）：roster 的 worklog/名册安装与 agent 事件先判 tree（自身或祖先 preset 为 `blackpigmodel` / `blackpig-worker`），读不到即不是；派发台账里的 childId 仍算黑猪。 〔2026-12-30 改·事实〕

## 模型与档位（1.2.30 现行）
- provider/model 是 opaque 值:非空字符串即可,不 trim/不归一/不设厂商白名单。`model_index`/模型池/必填口径见硬闸卡。
- `reasoning_effort` 按 `llm.resolveModelInfo` 三态(有档/明确无档 `efforts:[]`/目录读不到):不自动取默认、不静默降档;拒码见硬闸卡。用户上限按 `judgeEffortCeiling` 顺序比档:越顶 `effort-ceiling-exceeded`、不同模型/不可比 `effort-ceiling-unverifiable`(拒绝非降档),协调者不能抬上限。
- 换档只在空闲无 pending 且异档;状态读不到 `model-state-unknown` fail-closed;忙碌/排队拒 `busy-cannot-switch-effort`;已改档发送失败 `effort-applied-send-failed`(别盲目重发)。面板覆盖写 `overrides.json`、只作用于新直属(depth1)子代理。
- 无 `report_mode`/`basis`/`reason`/可见 `close`;结项走 `blackpig_progress_update`;`task: <slug> CLOSE` 只是文本。

## 已否决的软手段（不得复活）
- 三否决(2026-11-14,违反通用性):① profile 给内置 4 preset 补 description(按 id 写死+整表复制≈fork 半个宿主);② 给 `minimal` 假 `files` 标签加特判;③ 读前端包 `@deepseek-ai/dsh-client-ui-agent-preset` 硬抄字典/长文(只对内置 4 个有效、随构建漂移)。
- 硬约束:绝不改宿主(不碰 asar);新增 mode 零改动生效、不维护映射表。故 `DEFAULT_CAPABILITY_HINTS` 映射不做;锚点注入层已下架;`wait_agent` 已删。

## 坑
- 名册看不到≠派不了;工具面不可静态解析、随版本漂移,别抄死数量;worker 自报会漏/幻觉(不传 preset 的 `subagent` 落 standard);离线 CLI 缺 `load_workspace_dependencies` 是环境条件,非生产缺失。
- 别按旧 `reuseId`/`fresh` 写回执;目录级 search 不算碰过文件;brief 三段与拒码见硬闸卡。
