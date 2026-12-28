# 黑猪工具面重构 · 最终交付报告

关键词：23 项改动, 三层验证, blackpig_query({near}), 真实 DSH 启动：离线 HOME, v1.1.0 资产仍是带 bug 的旧包 〔2026-12-01 改·收尾〕

**报告对象：** 你（用户）。**范围：** `dsh-blackpig-mode` v1.1.0 的 23 项工具面重构。**放置位置：** `docs\records\`，按工作区规则不受体积限制。 〔2026-12-01 新建〕

## 一、结论

**做完了；代码和离线验证都能用，但生产还没生效。** 23 项核对项已全部收口（22 项实际改了，第 23 项按你的决定保持不改）；静态、23 项运行时、真实 DSH 启动三层验证都通过。可是生产 DSH 进程启动于今天 04:07:56，最后一批文件落盘到 05:50:09，之后没有重启，所以你现在实际运行的仍是旧代码。另一个不能忽略的收尾风险是：GitHub 上的 v1.1.0 资产仍是带 bug 的旧包；如果不重新发布，以后从 URL 重装会装回旧 bug。 〔2026-12-01 新建〕

**这对你意味着什么：** 别把「验证通过」理解成「已经在生产里生效」。现在先用旧实例没问题，但要用这次的新工具面，必须先重启；以后要重新安装，也必须先确认 Release 资产已经换成这次修复后的包。 〔2026-12-01 新建〕

- **能不能用：** 能，但前提是重启 DSH；重启前不能算上线。 〔2026-12-01 新建〕
- **做完了没：** 代码、配置、验证脚本和记录都已收口；GitHub 发布和生产重启是明确未做的两件收尾事。 〔2026-12-01 新建〕
- **最需要马上做什么：** 用 `tools\dsh-verify\dsh-restart.ps1 -Force` 重启，不要用 `Stop-Process`；然后开新会话验证工具面。 〔2026-12-01 新建〕

## 二、改了什么（23 项，按文档编号）

**这对你意味着什么：** 这批不是只改文案，而是把「工具面该有几个、哪些工具能看见、派活和查询怎么分工、报错怎么说话、账本怎么记」一起改了；下面每项一句话，方便你逐条对照。 〔2026-12-01 新建〕

| # | 改动 | 一句话说明 |
|---:|---|---|
| 1 | `send_message` / `list_agents` / `interrupt_agent` 收进团队模式开关显隐 | 团队关时从工具面摘掉，团队开时恢复；本部署 `interrupt_agent` 不注册，所以实际只多 6 个工具。 |
| 2 | 修 4 处过期注释 + 定死工具数口径 | 把「7 个名字 = 4 个任务板 + 3 个控制工具名，实际可见 6 个」定成唯一口径，不再让 9/6/7 三个旧数字互相打架。 |
| 3 | `cordis.patch.yml` 注释删 + `interrupt: false` + 重算数字 | 删掉旧注释，把配置明确设成 `false`，并重算之前矛盾的数字。 |
| 4 | 五工具改名 `blackpig_` 前缀（含删 `inspect`） | 五个工具统一加 `blackpig_` 前缀，同时删掉 `send_to_subagent` 的 `inspect` 兼职入口。 |
| 5 | 人格第 88 行改写 | 去掉已遮蔽工具的引用，保留权限原则，并把 `interrupt_agent` 的例子换成 `stop_subagent`。 |
| 6 | 人格报告核对段合并进 `:82` | 把报告核对、打回、失败判定、并发口径等要求合并进原段，不新起段。 |
| 7 | `pwsh` / `run_code` / `web_fetch` 三工具注明 | 在名册工具索引里补注记，避免模型把「有工具」误当成「该用」。 |
| 8 | 加「缺工具先换模式」+ 改取值口径 + 删两处「知道 id 也能派」 | 把「缺工具就换模式」写成原则，并删掉旧的「知道 id 也能直接派」说法。 |
| 9 | 预设短码 `mode-<8位>` + 两道 self-preset 闸先解析 | 名册和回执使用 `mode-xxxxxxxx`，两道 self-preset 闸都先解析短码再比较。**（原本以为做了、实际没做，这次补上）** |
| 10 | `unknown-preset` / `preset-required` 报错不列预设名 | 两条报错都不再泄露预设真名，统一指向 `blackpig_query`，description 同步改。**（原本以为做了、实际没做，这次补上）** |
| 11 | 新增查询工具 `blackpig_query` | 支持无参名册、`near`、`near:"*"`、`detail`、`search` 五种调用形态，查询和派活分开。 |
| 12 | 拦截回执不再给候选 | 只报「有 N 个可复用 worker」并指路 `blackpig_query({near})`，不再直接给候选 id/name。 |
| 13 | 删 `Overlap:` 与 `Reuse candidate:` 两行 | 删掉两行低价值回执和相应用不上的逻辑，减少噪音。 |
| 14 | `agent/disposed` 抓 `contextPressure` 写 worklog | 在释放前先抓 ctx，把 `ctxPct` / `ctxPctWindow` / `ctxPctAt` 写进 worklog。**（原本以为做了、实际没做，这次补上）** |
| 15 | 台账提醒文案改写 | 已结算但没有报告元数据时输出 `settled N ago (completed), no report metadata, unconfirmed`，不伪造 KB。**（原本以为做了、实际没做；本次为降级实现，详见第六节）** |
| 16 | 删 461 B 重复 + 重写 `subtalk.mjs` message 描述 + 改 `verify.ps1` | 删掉 roster 里逐字重复的 461 B，改成 brief 正文说明，并同步验证断言。 |
| 17 | watchdog 冷读 Promise 判断写反 + 5 函数 async + `setInterval` catch | 冷读真正 `await`，补齐 async 链和定时器的 `void + catch`，worker 结束后的补读才会真的执行。 |
| 18 | 复用门槛 S1-19 三态判定 | 按 `skip` / `unknown` / `number` 三态处理，`ctx=unknown` 不再被当成 0%。 |
| 19 | `[CTX-HIGH]` 静默漏评 | 读不到 ctx 时不再静默跳过，改为 warn 并累计 `ctxUnread`，让「读失败」可见。 |
| 20 | `list: true` 被粘滞失败账本阻断 | 把名册查询从会派活的工具里拆出：删除 `list` 兼容参数，`blackpig_query` 不再受失败账本约束。 |
| 21 | `interrupt` 默认改 `false` | 代码默认值和 `cordis.patch.yml` 的配置统一为 `false`，不再出现 YAML 覆盖代码的矛盾。 |
| 22 | `file_info` 加 `mtime` + `mtimeMs` | metadata 和 listing 都带 ISO 时间和毫秒时间，schema 与 text render 同步声明。 |
| 23 | 工具面缓存不过期——不改 | 按你的决定保持「工具不常变，下次派活实测就能发现」的现状，不做 TTL。 |

上表 23 项与 `docs\blackpig-tool-surface-redesign.md` 第 ② 节标题一一对应；其中第 9、10、14 项是「补课」，第 15 项是「补课但降级」，第 23 项是明确「不改」。 〔2026-12-01 新建〕

## 三、怎么验证的（三层，一层比一层真）

**这对你意味着什么：** 这次没有只靠「看代码像是对的」。先跑静态检查，再逐项跑运行时，最后复制一份离线 HOME、真的启动 DSH、抓真实请求头和真实工具调用；所以下面能说清哪些是「逻辑对」，哪些是「真实契约也对」。 〔2026-12-01 新建〕

1. **静态断言：`verify.ps1` + `check.ps1`。** `verify.ps1 -Profile desktop -StrictSizes` 退出码 0，FAIL 0、WARN 0；`check.ps1 -Profile desktop` 退出码 0，结论 READY、FAIL 0、WARN 0。主检查覆盖 6 大类，`verify.ps1` 有 33 条报告级断言、`check.ps1` 有 26 项检查。 〔2026-12-01 新建〕

2. **运行时验证：`_verify23\verify-all.mjs`。** 本轮重新跑了一次，23 项全部 PASS：`TOTAL 23  PASS 23  FAIL 0`；其中 A 档（真调工具）11 项、B 档（mock ctx 跑真代码）6 项、C 档（文件检查）6 项。 〔2026-12-01 新建〕

3. **真实 DSH 启动：离线 HOME，抓真实 `request/header` 和真实工具调用。** 工具面实际是团队关 **12** → 开 **18** → 关回 **12**；5 次工具调用都正常执行完：`blackpig_query` 名册、`blackpig_query near:"*"`、`blackpig_file_info`、`blackpig_subagent_preset` 缺 preset（预期拒绝）、`blackpig_subagent_preset` 短码派活（成功）。 〔2026-12-01 新建〕

   - 报错不列预设名：✓；短码 `mode-fe6d3468` 成功解析到 `standard` 并派出子会话：✓；人格是新版关键句：✓。 〔2026-12-01 新建〕
   - 这里有一个必须解释的旧期望：证据里的 `expectedToolCounts.teamOn` 还写着 19、`toolCountMatch.teamOn=false`，那是修正前的预期；真实启动证明正确值是 **18**，因为 `interrupt_agent` 因 `interrupt:false` 不注册。旧 checklist 的「+7」也已按实际改成「+6」。 〔2026-12-01 新建〕
   - 证据目录：`_offline-home\evidence-e2e\`，实测 **20 个文件**；`FILES.json` 清单登记 19 个，清单自身没有登记自己。不是 23 个文件，详见第九节。证据生成于 05:44–05:45；之后 05:49–05:50 的收尾改动只是 guard 注释和 verify 字节表，没有行为代码变化，所以证据仍对应当前行为。 〔2026-12-01 新建〕

## 四、今天挖出的 6 个真 BUG（这是最大收获）

**这对你意味着什么：** 这次不只是把新功能做出来，还挖出了 6 个会直接让工具面「看着正常、实际不能用」的硬问题；其中第一个是全部工具调用直接报错的级别。 〔2026-12-01 新建〕

1. **瀑布钩子漏 `return next()`（用户自己修的）。** `tools/pre-execute` 监听器返回 `undefined`，宿主随后读 `decision.kind` 就抛 `Cannot read properties of undefined (reading 'kind')`，结果是**所有工具调用全炸**，而且具体工具根本还没执行。 〔2026-12-01 新建〕
2. **`rootOf()` 返回对象被当字符串。** 真实 API 返回的是对象，代码却按字符串使用；`near:"*"` 和 `near:<path>` **两个模式都是坏的**，不是只有一个模式有问题。 〔2026-12-01 新建〕

3. **`interrupt` 默认值不一致。** YAML 配 `true`、代码写 `false`、描述又说 `false`，三处口径打架；只改代码会被配置覆盖，等于没改。 〔2026-12-01 新建〕

4. **`list:true` 被失败账本粘住。** 上一步派活失败后，查名册也被 `FAILED_STEPS_KEY` 拦住；最终处理不是给 `list` 打补丁，而是把查询拆成独立的 `blackpig_query`，让只读查询不再走派活的失败账本。 〔2026-12-01 新建〕

5. **watchdog 冷读 Promise 判断写反。** 这是一段死代码：worker 结束后的补读从来没有真正生效，表面上看 watchdog 在跑，实际少了一层结算兜底。 〔2026-12-01 新建〕

6. **`[CTX-HIGH]` 静默漏报。** catch 里直接 `continue`，读不到 ctx 就悄悄跳过，既不告警也不计数；现在会 warn 并暴露 `ctxUnread`。 〔2026-12-01 新建〕

## 五、三个「mock 骗人」的教训（这是方法论收获）

**这对你意味着什么：** mock 不是没用，但它只能证明「我的逻辑按我假设的 API 能跑」；它证明不了「真实 API 真的长这样」。跨插件调用只要契约猜错，mock 越完整，假 PASS 越像真的。 〔2026-12-01 新建〕

1. **瀑布契约：** mock 没覆盖 `tools/pre-execute` 的 `next()` 契约，生产上直接炸了才发现。 〔2026-12-01 新建〕
2. **`rootOf()`：** mock 一直返回字符串，真实 API 返回对象，所以测试一直 PASS，真实两个 `near` 模式却都坏。 〔2026-12-01 新建〕
3. **`interrupt_agent`：** mock 里有这个工具，但真实配置 `interrupt:false` 让宿主根本不注册；所以团队开真实是 18 不是 19，mock 里的「全绿」掩盖了注册面差异。 〔2026-12-01 新建〕

**结论：mock 只能验证「逻辑对不对」，验证不了「真实 API 契约对不对」。凡是跨插件调用，必须真启动验一次。** 〔2026-12-01 新建〕

## 六、两处「降级」和「规格调整」（如实写）

**这对你意味着什么：** 有两处没有按最初规格原样做到；一处是数据源不够，宁可少写也不编数字；另一处是工具冲突，按「减少工具面噪音」做了取舍。 〔2026-12-01 新建〕

1. **改动 15 降级：报告时间和大小拿不到。** 设计要求是 `reported N ago (completed, X KB)`，但当前结算台账只有 `stopReason` / `at`，worklog 只有工具足迹，**没有报告正文的时间和大小写入方**。所以常态输出降级为 `settled N ago (completed), no report metadata, unconfirmed`；只有测试或将来真的写入 `reportAt` / `reportBytes` 时才显示 `reported ... X KB`。**没有伪造 KB 数**。另外，活着的 worker 仍沿用 `worker alive, still running`，这条旧口径没有在这次降级里改掉。 〔2026-12-01 新建〕

2. **`interrupt_agent` 不注册：实际增量是 6，不是 7。** `tool-subagent-control.config.interrupt: false` 让它不注册，功能由 `blackpig_stop_subagent` 覆盖；因此团队开实际只多 6 个工具，工具面是 **18** 不是 19。这是改动 1 和改动 3 的冲突，按「减少工具面噪音」的原则裁定为不注册。 〔2026-12-01 新建〕

## 七、没做的事

**这对你意味着什么：** 下面这些不是「忘了」，是明确留到下一步的收尾项；其中重启和 GitHub 发布都会直接影响你明天能不能用、重装会不会回到旧 bug。 〔2026-12-01 新建〕

1. **没发 GitHub。** v1.1.0 资产还是带 bug 的旧版；本轮没有执行 `gh release upload`，也没有重新打包或同步仓库源码。按交付前状态，以后从 URL 重装会装回旧 bug；另外本轮没有联网用 `gh release view` 重核远端 digest，发版前必须按《黑猪模式插件安装与发布纪律》重新核。 〔2026-12-01 新建〕

2. **没重启生产。** 生产 DSH 主进程启动于 2026-12-01 04:07:56，最后一批改动落盘到 05:50:09，所以现在跑的还是旧代码。 〔2026-12-01 新建〕
3. **6 个 `export` 诊断 API 没删。** 仍在的是 `fileClaimSnapshot`、`staleGuardSnapshot`、`guardInstallStatus`、`dispatchClaimsSnapshot`、`watchdogTick`、`watchdogSnapshot`。其中 `watchdogTick` / `watchdogSnapshot` 被 `_verify23\verify-all.mjs` 直接调用，删了会先炸验证脚本。你给的「13 / 13 / 12 个真实消费者」本轮没有按同一统计口径复现出来，所以报告不把这组数字当成已核实事实；可确认的是这轮不能直接全删，需要先处理外部消费面。 〔2026-12-01 新建〕

4. **包内 README 里还有一处旧的「19」口径没改。** 包内 README 的团队工具数量段 仍写团队开实际可见 19 个，真实启动是 18 个；这不在 23 项的主落点里，本轮没有动它。发 GitHub 前建议一并修正，否则用户读包内 README 会以为少了一个工具。 〔2026-12-01 新建〕 〔2026-12-01 改·引用〕

## 八、下一步（给你的行动清单）

**这对你意味着什么：** 按下面顺序做，先让生产跑上新代码，再决定要不要对外发布；清理可以最后做，不要为了省空间先删掉证据。 〔2026-12-01 新建〕

1. **重启 DSH（必须，否则改动不生效）。** 用 `tools\dsh-verify\dsh-restart.ps1 -Force`，不要用 `Stop-Process`。 〔2026-12-01 新建〕
2. **重启后验证。** 开一个新会话：团队关时应看到 12 个工具，`blackpig_query` 应存在；切到团队开应看到 18 个工具，`interrupt_agent` 不出现是正常的，因为它由 `blackpig_stop_subagent` 覆盖。 〔2026-12-01 新建〕
3. **决定要不要发 GitHub。** 不发的话旧 bug 会留在 Release 里；要发的话，先修 README 的 19 口径，再按发布纪律重新打包、用 `gh` 上传，并回读 asset digest；发完最好从 URL 全新安装一次验证。 〔2026-12-01 新建〕
4. **可选清理。** `_offline-home\` 实测 1,745,074,005 bytes（约 1.63 GiB）、`_batch1-backup\` 到 `_batch15-backup\` 是备份；确认重启和验证都没问题后，可以移入回收站。 〔2026-12-01 新建〕

## 九、实测数据与差异说明

**这对你意味着什么：** 下面是我本轮实际量到的数和发现的差异；凡是和你给的数据不一致的，都以这里的实测为准，并在最后列出。 〔2026-12-01 新建〕

### 9.1 当前文件字节数（实测）

| 文件 | 字节数 |
|---|---:|
| `blackpig-roster.mjs` | 166,566 |
| `guard-v10.mjs` | 221,931 |
| `subtalk.mjs` | 60,934 |
| `file-info.mjs` | 44,610 |
| `blackpig-missions.mjs` | 27,776 |
| `blackpig-worklog.mjs` | 29,110 |
| `cordis.patch.yml` | 42,790 |
| `verify.ps1` | 80,755 |
| `check.ps1` | 28,528 |
| `README.md` | 92,107 |
| `CHANGELOG.md` | 75,283 |
| `docs\blackpig-tool-surface-redesign.md` | 190,059 |

以上均为 2026-12-01 本轮实测的磁盘字节数。 〔2026-12-01 新建〕

### 9.2 `verify-all.mjs` 的 SUMMARY 尾部

```text
TOTAL 23  PASS 23  FAIL 0
EXIT_CODE=0
```

脚本实际退出码为 0；A/B/C 档数量分别为 11 / 6 / 6。 〔2026-12-01 新建〕

### 9.3 和你给的数据不一致的地方

1. **证据文件数：你说 23 个，实测 20 个。** `_offline-home\evidence-e2e\` 当前有 20 个文件、合计 309,334 bytes；`FILES.json` 只登记了 19 个，因为它没有把自己列进去。 〔2026-12-01 新建〕
2. **「23 项改动全部落地」：准确说法是 22 项实际改动 + 第 23 项明确不改。** 第 23 项在文档里就是「工具面缓存不过期——不改」，不是这次新写的代码。 〔2026-12-01 新建〕
3. **「watchdogTick / watchdogSnapshot 各 13 个真实消费者、staleGuardSnapshot 12 个」：本轮无法按同一口径复现。** 实测能确认的是 `watchdogTick` / `watchdogSnapshot` 被 `_verify23\verify-all.mjs` 直接调用；其余消费面需要进一步统一统计口径后再下结论。 〔2026-12-01 新建〕
4. **旧测试/旧说明里的「团队开 19」是过时数字，真实是 18。** `acceptance-summary.json` 的 `expectedToolCounts.teamOn=19` 和 包内 README 的团队工具数量段的 19 都与真实启动结果不一致；本次报告按 18 写。 〔2026-12-01 新建〕 〔2026-12-01 改·引用〕

**最终判据：** 代码改动已收口，三层验证已通过；生产生效和 GitHub 发布仍未完成。不要只看测试 PASS 就宣布上线。 〔2026-12-01 新建〕