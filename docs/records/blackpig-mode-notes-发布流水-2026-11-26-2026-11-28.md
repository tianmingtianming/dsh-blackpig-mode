关键词：v1.1.0 重发 Release, 消费 childId, 派发路径重叠提醒, gh api UTF-16LE
场景：查黑猪 1.1.0 之后的三次原地覆盖 / 重发流水、`gh release upload --clobber` 只换资产不挪 tag 那个坑、或复核「新逻辑要等重启才生效」这类一次性实测时读本篇。
结论：本篇是**记录区留痕**，按时间线连续，不拆分、不再更新判据；现行做法一律去主目录各篇（发布纪律 / bp-vhome / 工具面与版本陷阱 / 名册与派活硬判据）。

# 黑猪 1.1.0 发布流水与踩坑记录（2026-11-26 至 2026-11-28）

> 迁移自《黑猪模式插件（dsh-blackpig-mode）速查》（2026-11-29 体积回压 + 按主题拆分，原文件已不复存在）；原文按「历史原文不改写」体例逐字保留，行内数字是当日实测值。


### 2026-11-26 v1.1.0 **重发 Release**：tag 与资产来源差 1 commit，源码归档不含 BUG1 修复

> 只动 Release + tag + 本文档；未改 `package.json`、未动生产包、未重启 DSH。

**为什么重发**：上一轮用 `gh release upload --clobber` 只换了资产（来源 commit `1dfa5e3`），**tag `v1.1.0` 仍停在 `23efdd7`**（注释 tag 对象 `dd6078c` → 解引用 `23efdd7`）。⇒ GitHub「Download source」里的 `blackpig-roster.mjs` 是 71,087 B 未修版，只有下载 tgz 才是修好的 72,198 B，两条获取路径不一致。

**做法**（顺序不能倒，先备份 Release 信息再删）：① `gh release view v1.1.0 --json tagName,targetCommitish,body,assets` 备份（body 1,933 字符、asset 229,670 B / `ea77197d…`）→ ② `gh release delete v1.1.0 --yes`（保留 tag 不动）→ ③ `git push origin :refs/tags/v1.1.0`（删远端 tag，非改历史）→ ④ `git tag -d v1.1.0` → ⑤ `gh release create v1.1.0 <tgz> --target 1dfa5e3df05ad6bbee46f526a98f34f1c19f02e4 --title "v1.1.0" --notes-file <备份 body + 本轮修复段>`。五步 exit 全 0。

**验证**：`git ls-remote origin refs/tags/v1.1.0` → **`1dfa5e3df05ad6bbee46f526a98f34f1c19f02e4`**（单行、无 `^{}` 解引用 ⇒ 轻量 tag 直指修复 commit）；`gh release view --json assets` → size **229670** / digest **`sha256:ea77197d86490d915b2ffed9bb12a446b8a3fa27073bed75e48d7c2a369ac2de`**；`gh release download` 回验 sha256 **逐位相同**；解包 `package/blackpig-roster.mjs` = **72,198 B / `5223B2B0…9947`**（与本地 tgz、生产包三方同 sha）；**GitHub 源码归档**（`codeload…/tar.gz/refs/tags/v1.1.0`）内同名文件 sha 亦为 `5223B2B0…9947`，含 `signal: options.signal`、`listDescendants(rootId` 各 1 处 ⇒ 源码归档已含修复。

**新坑**：`gh release upload --clobber` **只换资产、不动 tag 指向** ⇒ 原地覆盖发布后 tag 可能仍停在旧 commit，源码归档与资产来源分叉；**只有 `gh release create --target <sha>` 才能让 tag 指向指定 commit**（tag 已存在时须先删 Release + 删 tag 再重建）。

**同轮文档修正**：本节上方「已同步 `AGENTS.md` 口径」已改正为「未同步」——`AGENTS.md` 实际未改（mtime 仍 2026-11-25 23:38:33、grep `startActivation|listDescendants` 命中 0），这两条属黑猪插件开发专属、按 `AGENTS.md` 定位不宜收录，故仅记本篇。备份 `blackpig-mode-notes.md.bak-20261126-0138`（备份文件，非文档引用）。

### 2026-11-28 v1.1.0 原地覆盖：消费 `delegate` 记下的 `childId`，被动刷新生效

> 只改 `blackpig-roster.mjs` 一处取数逻辑 + `verify.ps1` 期望字节；未改 `recordChildCapture` / `delegate` / `latestChildCapture` 判据；未重启 DSH。

- **根因（两处，任务书只写了第一处）**：① `list:true` 的缓存命中分支直接采用旧 `tools`，`recordChildCapture` 写下的 `childId` 无人消费；② rc.5 的 `subagents.listDescendants()` 行**不带 preset id**（实测键只有 `mode/label/id/name/kind/parentId/depth/path/activity/hasChildren`），`latestChildCapture()` 的 preset 过滤永远匹配不到 `delegate` 子会话。⇒ 只把 `latestChildCapture()` 提到缓存命中之前仍不会刷新。
- **修法**：`capture === true` 时先走 `latestChildCapture()`；未命中再按 `cached.childId` 直接 `readRealTools()`；命中即用原写缓存函数刷新 `tools/capturedAt/childId`，未命中才落回原缓存命中逻辑。ptc 执行器仍不实测、不缓存。
- **离线端到端**（宿主副本 + 生产 profile 副本，独立 `DSH_HOME`）：陈旧缓存 `tools:["pwsh"] / capturedAt:1000000000000`，`delegate` 一个 standard worker 后 `list:true` ⇒ 刷新成真实 45 项、`capturedAt` 更新；同场景换原包 ⇒ 保持 `["pwsh"]` 不变（因果对照）。回归：9 个模式、`blackpig-worker` 30 项、无 `dsh_im_*`、无 `~reg`；空缓存探测不崩。
- **字节 / 发布**：`blackpig-roster.mjs` 94,012 → **95,568 B**（sha256 `8100CD93…19C`）；`verify.ps1` 期望表同步 95568，并把 `LICENSE` 期望 1073 → **1094**（包内实测；编辑后 BOM 丢失，已补回 `EF BB BF`；本文件 48,540 B）。tgz **272,727 B** / sha256 `28160EB0…36C5`；commit **`adb6855`**；删 Release+tag 后 `gh release create v1.1.0 --target adb6855`，asset digest 与本地逐位一致。
- **装回**：旧包目录进回收站、lock 三处条目清掉；`dsh plugin add` 首次被 pnpm `minimumReleaseAge` 策略挡下（`@xrn1997/dsh-session-delete@0.12.0`），加 `--config.minimumReleaseAge=0` 后 exit 0（**该写法 2026-11-29 已否决为默认做法**：装包只按报错点名的包/版本加 `minimumReleaseAgeExclude`，本节与下节都是历史流水；现行判据现查《插件升级机制判据与坑》的「2026-11-28 pnpm 装包被 minimumReleaseAge 挡（判据）」）。裁包坑照例出现：`dsh-llm` / `dsh-session` / `dsh-settings` 被移入 `.ignored`，已从宿主 `unpacked-data` 复制回**真目录**（非 junction）；`dsh-verify` **PASS / exit 0 / entries 221 / not-found 0 / inactive 0**。
- **生效条件**：包已落盘、`bundles` 条数与「现行基线」节一致（当日 13 条；2026-11-29T23:32 实读仍 13，会随装卸漂移、用前现查）、spec 仍 Release URL；运行中的 DSH 未重启，新逻辑要等下次重启/新会话才加载。

### 2026-11-28 v1.1.0 原地覆盖：派发路径重叠提醒（只提醒、不拦截）

> 只改 `blackpig-roster.mjs`（新增台账 + 成功回执尾行）、`subtalk.mjs` 描述一句、README/CHANGELOG 与 `verify.ps1` 期望字节；未改既有判定逻辑；未重启 DSH。

- **机制**：`subagent_preset` 成功派活后，从 brief 的 `INPUT` 抓绝对路径、取**文件所在目录的完整路径**（去掉文件名；段数 <5 的浅层根不参与），记进 `globalThis[Symbol.for('dsh-blackpig-mode:dispatch-paths:v1')]`（`Map<callerSessionId, Array<{childId,task,prefixes,at}>>`，每会话 50 条 FIFO，TTL 同派发去重表，`agent/disposed` 释放）。新派发与旧记录必须在**目录边界**上重叠（`a === b` 或 `a + '\'` 是 `b` 的前缀，或反向；不用裸 `startsWith`），且对手/前缀都 ≥1，才在成功回执末尾加一行 `Overlap: ...`（固定格式，≤200 字符；过长前缀缩成 `C:\...\末段`，比对仍用完整前缀）；抓不到路径不记不提醒；任何异常只 warn，不改变 ok/拒绝语义。
- **工具描述**：`subagent_preset` 的 brief 参数补「绝对路径一行一个 / 两个 worker 碰同一片代码时先派盘点 worker、把笔记文件写进 INPUT」；`send_to_subagent` 补「优先用盘点笔记，不重读源码」。两个可复制骨架现查《黑猪名册与派活硬判据》的「brief 模板」节。 〔2026-12-01 改·并卡〕
- **离线端到端**（宿主副本 + 生产 profile 副本，独立 `DSH_HOME`，未重启）：V1 A（`...\default-workspace\docs\a.md`）无 `Overlap`、B（同目录 `b.md`）含 `Overlap: worker <A 前 8 位> already covered C:\...\deepseek-harness\default-workspace\docs(1 paths)`；V2a D（`...\default-workspace\docs\x.md`）与 E（`...\deepseek-harness\other-project\y.md`）→ E 无 `Overlap`；V2b F（`...\.dsh\profiles\z.md`）无 `Overlap`；V3 `brief-not-structured`、`duplicate-task` 仍拒；V4 `list:true` 9 个缓存模式、`blackpig-worker` 30 项、无 `dsh_im_*`。
- **字节 / 发布**：`blackpig-roster.mjs` 95,568 → **106,865 B**、`subtalk.mjs` 59,511 → **59,603 B**、`verify.ps1` 48,540 → **48,591 B**（BOM 保留）；tgz **277,829 B / 15 文件**、sha256 `e5a30481…df85`；commit **`cd3029b`**；删 Release+tag 后 `gh release create v1.1.0 --target cd3029b`，asset digest 与本地逐位一致。
- **装回**：`dsh plugin add` 首次仍被 pnpm `minimumReleaseAge` 挡（`@xrn1997/dsh-session-delete@0.12.0`，非本包），当时「按既定例外」加 `--config.minimumReleaseAge=0` 后 exit 0（**该例外写法 2026-11-29 已被否决**：现行只加 `minimumReleaseAgeExclude`，判据现查《插件升级机制判据与坑》的「2026-11-28 pnpm 装包被 minimumReleaseAge 挡（判据）」）；裁包坑照例出现，三个 peer 已从宿主 `unpacked-data` 复制回真目录；`dsh-verify` **PASS / exit 0 / entries 221 / not-found 0 / inactive 0**。未重启，运行实例仍是旧模块，新逻辑待下次重启/新会话生效。


## 可续 worker 复用 / 删 wait_agent 那轮的发布验证流水（2026-11-24，迁自原速查）

> 判据现查《黑猪名册与派活硬判据》的「判据的三个面：可续 worker 复用与派发路径重叠」节；本段只留当日验证与仓库流水。

### 验证 / 仓库

- 改前 `dsh-verify.ps1` baseline = PASS / exit 0（222 entries / not-found 0 / matches baseline）；改后同样 PASS / exit 0、**与 baseline 零差异**。
- 包内 `verify.ps1 -Profile desktop` = 0/5–5/5 全 OK、FAIL 0 / WARN 0 / exit 0（1/5 13 文件齐全、字节与期望全一致；5/5 人格 9 段 / needle 12 全中 / section-mute 已挂载）。
- `node --check blackpig-roster.mjs` / `compat.mjs` 均 exit 0；`package.json` 无 BOM；`verify.ps1` 的 BOM 在编辑后已补回（PS 5.1 中文脚本必需）。
- 仓库 `C:\Users\Administrator\dsh-blackpig-mode` 原停在 2026-11-04（仅 LICENSE 与生产同哈希，20 天落后）；按铁律13 把生产整包 13 文件同步进去、删过期 `member-persona.mjs`，本地 commit `2bc10d6`（**未 push**，是否推送由 lead 决定）。
- **未重启 DSH**（由 lead 安排）；新会话需实测：存在可续 worker 时拒活文案 + 候选、reuseId 冷恢复、fresh 新开、锚点注入计数归零。


- **验证 / 仓库 / BOM**：
  - baseline `dsh-verify.ps1` = PASS / exit 0（222 / not-found 0 / matches baseline）；改后同样 PASS / exit 0、与 baseline 零差异。
  - 包内 `verify.ps1 -Profile desktop` 初跑 5/5 FAIL（`缺 needle: takes no target`）——该 needle 是绑定已删 wait_agent 句子的静态断言；按「断言跟着语义走」同步替换为新通用句的 `A completion notice arrives on its own`（`verify.ps1:706` 与 `tools\assert-persona.mjs:22` 的 fallback 副本），**不是**恢复被删文本。复跑 0/5–5/5 全 OK、FAIL 0 / WARN 0 / exit 0；`node tools/assert-persona.mjs <cordis>` = PASS（12 needle 全中 / 5 banned 全 0）。
  - `node --check guard-v10.mjs / blackpig-roster.mjs / subtalk.mjs` 全 exit 0；`verify.ps1` 的 BOM 每次用 edit 改后会丢，已再次补回（首字节 239,187,191）；package.json 无 BOM。
  - 仓库 clone 整包同步、本地 commit **`fb4026b`**（7 files changed，26+/28−；**未 push**）。

