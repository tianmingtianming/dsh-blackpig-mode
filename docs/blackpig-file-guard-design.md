关键词：文件并发写, 陈旧读改写, FS_CLAIMED_BY_PEER, FS_STALE_WRITE_BASELINE, FS_STALE_NO_BASELINE, FS_STALE_OLD_VERSION_WRITE, FsVersion 不透明整串, blackpig_scope, 方案 A′, 单 worker 免声明, scope-conflict, scope-required, scope-ambiguous, 按源码现查 〔2026-12-29 改·事实〕
场景：查同一文件并发写为什么被拒/放行、2+ worker 如何声明与加锁、stale-guard 边界与漏洞时读本篇。
结论：现行 1.2.31（按 `package.json` / `blackpig-file-guard.mjs` 现查）有认领 + 写前版本指纹 + 旧版本内容哈希三层；scope 为方案 A′（单 worker 免声明、2+ worker 才锁/冲突）。历史全文见 `records\blackpig-file-guard-design-台账-2026.md`。

# 文件并发写守卫（dsh-blackpig-mode）
本卡最近全文复核：2026-12-30（按 1.2.31 现行契约复核；字节/行数/版本/错误码按 `blackpig-file-guard.mjs`、`package.json`、`cordis.patch.yml` 现查）。〔2026-12-30 改·事实〕

## 现行机制（按 blackpig-file-guard.mjs 现查）
- 认领层：监听 `fs/write-intent`、`fs/edit-intent`（及 `fs/delete-intent`），同一文件被另一存活 worker 持有时拒 `FS_CLAIMED_BY_PEER`；文案四要素：文件、持有者完整 id/label、持有时长、可执行下一步。占用在进程内 `globalThis[Symbol.for('dsh-blackpig-mode:file-claims:v1')]`，TTL 常量/覆盖环境变量按源码现查。
- 基线层：同一 `{prepend:true}` 监听器内先 claim 再 stale；从宿主 `fs/observed` 记「本会话上次读到/写出」的版本，落盘 `~/.dsh/blackpig-stale-guard/`（键=会话+路径，不写工作区）；写前现取 `ctx.fs.stat().version` 整串比较，不一致拒 `FS_STALE_WRITE_BASELINE`，无基线保守拒 `FS_STALE_NO_BASELINE`；`read` 成功刷新基线即放行（重读后重试）。
- 旧版本层：记录内容哈希历史（上限按源码 `OLD_VERSION_HISTORY_MAX` 现查），把历史版本整份写回拒 `FS_STALE_OLD_VERSION_WRITE`（覆盖「重读后又贴回旧内容」）。
- 指纹不拆段：`FsVersion` 是不透明 token，只做整串相等比较，内部格式不是契约（按源码 `readableDiff` 现查）。
- 声明闸（`blackpig_scope`，根层实例）：默认拒绝+豁免表；`write`/`edit`/`apply_patch` 可从参数自动声明，`pwsh` 写须显式声明（只读命令逐条免票）；paths/dirs 一次性全占，冲突拒 `scope-conflict`，无票拒 `scope-required`，多票且目标推不出拒 `scope-ambiguous`；`uses` 限次、`drop` 撤销未用票、`readOnly` 只放行不占锁。
- 工具面读法与计数（1.2.31）：`scopeToolReachable` 读不到工具面时有界重试 3 次；仍读不到则**放行本次调用**并 `[SCOPE-GUARD]` 通知协调者提醒用户（按根会话 60 秒限流；通知失败不影响放行）；本模块按非黑猪树自摘 `blackpig_scope` 后树判定变回黑猪时先 `restoreHidden`，撤不掉按 `selfHidden` 保持加闸（fail-closed）。
- 退票与墓碑（1.2.31）：票耗尽不立刻删（`remaining=0` 墓碑留到在飞调用结束）；本闸自拒、下游 `pre-execute` 抛错、`post-execute` 抛错按 use ticket 幂等退 +1（`refundScopeUse`）；成功结束由 `pruneExhaustedScopeDeclarations` 清理无在飞使用的墓碑。
- tree 判定缓存（1.2.31）：缓存 `{verdict, source, at}`；header/root 来源整会话缓存，composedPreset/工具面来源只缓存 15 秒；上限 1024 逐条淘汰最旧；`agent/disposed` 按会话精确清理（`clearTreeVerdictForSession`）。

## 触发判据（1.2.30，方案 A′）
- 同树 running 子代理（不计根）仅 1 个：全部写操作（write/edit/apply_patch/delete/pwsh）免声明、不占锁、不记账。
- 2+ worker：`write`/`edit`/`apply_patch` 无票自动声明并加锁/查冲突；`pwsh` 写须先 `blackpig_scope`；只读 shell 命令仍逐条免票；root 不入 scope 闸，写仍受文件认领/版本守卫约束。
- 判定每次 `tools/pre-execute` 现算；取不到 agents 状态按 fail-closed 照常加闸。

## 边界与限制
- shell 写（`pwsh`/`bash`/`run_code`、`Set-Content`/`>` 等）绕过 `ctx.fs`，文件认领与版本守卫都拦不到；scope 锁只挡声明/并发，不验证落盘内容。
- 宿主 `fs-observation-policy` 若启用并先截断同一 waterfall，守卫可能失效（按配置与源码现查，变更即重测）。
- 同微任务并发竞态无实测；任何异步化改动必须重验。
- scope 只覆盖黑猪树；判不出树的会话不加闸（工具面读不到时放行本次并通知协调者提醒用户）；守卫自身异常或基线目录不可写一律 warn+放行（fail-open），绝不锁死写入；被摘工具的恢复失败是唯一 fail-closed 例外。
- 旧的 stale-guard 增强（`allowFullReplace` 等）不进生产；现行仍不做语义级 merge，只认领与版本/内容比对。

## 坑与失败分支
- 认领被拒：等持有者结束重试或转交同一 worker；不要截断 session id（必须完整可执行）。
- 下游 pre-execute 抛错时宿主不发 post-execute：守卫在 catch 里主动释放本次票/claim，避免僵尸占用；释放兜底为 `agent/disposed`、`agents.get` 三态（取不到不放行释放）、TTL。
- 基线写盘遇沙箱 EPERM 自动降级放行并 warn 一次；离线验证必须隔离 HOME，且至少一条「应被拒」用例拿到错误码，避免全放行假绿。
- 复跑用真宿主运行时（`ELECTRON_RUN_AS_NODE` + 临时 `DSH_HOME`）；历史复现脚本已清理，方法按档案现查。
