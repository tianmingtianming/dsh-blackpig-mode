关键词：dsh-blackpig-mode 源码沿革, v1.1.0 同名不同包, 2026-11-27 发布状态, 98 个重复包副本, 1.0.7 期快照 〔2026-12-01 改·拆卡〕
场景：要查黑猪插件源码清单的历史快照、旧版本 tgz / README / git tag 的版本陷阱，或追溯 2026-11-27 发布与装入 profile 后尚未重启的状态时读本篇。
结论：这是拆卡时归档的原文与历史实测，不是现行做法；现行工具面、发布纪律、装包判据分别看主目录对应卡。

# 黑猪工具面源码与发布版本历史（2026-12-01 拆卡归档）

> 本记录保留拆卡前原文，日期、版本号、字节数与路径均按当时写；不作现值判据。

## 一、源码清单、周边位置与源码坑（原文）

## 源码清单、兼容性与周边位置

### 源码清单（`src\`，均为 .mjs / .ps1）

guard-v10.mjs 196,819 · blackpig-roster.mjs 102,521 · subtalk.mjs 54,964 · file-info.mjs 31,745 · compat.mjs 26,659 · ~~member-persona.mjs~~（**1.0.6 已删**）· cordis.patch.yml 31,345 · README.md 47,122 · verify.ps1 42,037 · check.ps1 24,604 · LICENSE 1,073 · package.json 719　—— 🔴 2026-11-26 注：本节为 **1.0.7 期快照**（含已删 `member-persona.mjs`、缺 `section-mute.mjs`），**非现行源码**；现行以生产包 **13 文件**为准（见「2026-11-25 v1.1.0」节 S5）。
> 上面源码清单只作「有哪些文件」的索引，**字节一律不据此判断新旧**：payload 条目、`files[]` 项数、tgz 字节 按《插件维护笔记》的「现行基线」节现查；打包后必须核 `total files` 与包内清单，不能只看 sha256（见《黑猪模式插件安装与发布纪律》的「这一轮踩到的三个坑」节）。

> ✅ **兼容性（1.1.0 × DSH 0.2.2-rc.5 实机验证）**：包内 `verify.ps1` PASS / exit 0、`dsh-verify.ps1` PASS / exit 0；上面 rc.2 期的 219 entry / 12 文件、rc.5 期的 222 entries 都是当日实测，**entries 与 bundles 条数现按基线节现查**。原两段验证记录（rc.2 真机会话 `session-90767dd3` 的 `subagent_preset` / `send_to_subagent` / catalog v3 实证）见记录区台账「巡检与升级台账」对应日期小节。

### 什么时候读什么


- **接手 / 冷启动这个插件** → 现查《无记忆新对话冷启动接手文档 —— dsh-blackpig-mode》（45,699 B，逐条流程；⚠️ 版本陈述看上面「版本陷阱」）
- **插件自身文档与 changelog** → 去搜 dsh-blackpig-mode 插件自身文档与 changelog（41,493 B） 〔2026-12-01 改·引用〕
- **这个包的发布史与踩坑流水** → 现查《blackpig-mode-notes-发布流水-2026-11-26-2026-11-28》的「黑猪 1.1.0 发布流水与踩坑记录」节（记录区，按时间线连续的留痕）
- **要装哪个包** → 当前用 `https://github.com/tianmingtianming/dsh-blackpig-mode/releases/download/v1.1.0/dsh-blackpig-mode-1.1.0.tgz`（回退用 `1.0.4.tgz`，再回退 `1.0.3.tgz`）；`1.0.2.tgz` 仅作历史资产保留，不要装
> 🔴 2026-11-27：`docs\blackpig-release\blackpig-1.0.5\` 已整体移走（进隔离区与 `docs\archive\`），下列路径不可达。装包只看 GitHub Release URL（现行 v1.1.0 的 tgz）；本地 `file:` 写法已于 2026-11-25 作废。原始交接文档现查《无记忆新对话冷启动接手文档 —— dsh-blackpig-mode》。（本条原路径已就地替换为 Release URL） 〔2026-12-01 改·引用〕
- **2026-11-19 锚点提醒设计稿 v2（1.0.8 计划，未实现）** → 去搜黑猪锚点提醒设计相关的文档（主线=长会话遗忘复用：静态基线句 L1 / 事件窗口 L2 / 周期锚定 L3 + 最小可见化；含 pre-step 名册核验结论与 7 条常量措辞、验收标准）
### 来源与体积

- 迁入来源：影视工作区 `E:\blackpigfilm`，2026-11-07 迁入本工作区。
- 目录内另有 `src\.git`（完整历史）与 3 个 `_backup-2026-11-06` 快照目录、多代 tgz 备份。

### 坑

- **目录名沿革**：`docs\blackpig-release\blackpig-1.0.5\` —— 原名 `blackpig-1.0.2`，2026-11-08 改为 `blackpig-1.0.4`，2026-11-10 改为 `blackpig-1.0.5`（目录名与内容版本现已一致）。认版本仍只看包内 `version` 与 sha256，不看目录名。
- **时间戳不可用**：src 内与目录内的多代 tgz 大量 LastWriteTime 相同（迁移复制时间），判断新旧只能看包内 `version` 与 payload 字节。
- **src 里的 `.bak-*` 文件很多**（`cordis.patch.yml.bak-*` / `package.json.bak-*` / `verify.ps1.bak-*`），全部被 `.gitignore` 的 `*.bak-*` 排除、也 `files` 白名单不进包 —— 但 `npm pack` 会把**未匹配忽略规则的**文件一起打进去（本次 1.0.5 首轮打包误收了 `README.md.bak-blackpig-20261108-185520`，包体 218,592 B / 13 文件）。已移出 `src\` 到 `docs\blackpig-release\`，重打后 12 文件正常。**打包后必须核 `total files` 与包内清单，不能只看 sha256。**


## 二、安装、依赖、兼容性与插件页实测（原文）

## 安装与依赖与 pnpm 闸门（2026-11-10 定，2026-11-29 复核订正）

> 🔴 现行：profile 里黑猪放在 `dependencies`，spec 保持 GitHub Release URL、不回 `file:`；判据只看两件事：URL 版本 == 目标版本、不是 `file:` 路径。`minimumReleaseAge` 只按报错点名的包/版本加 `minimumReleaseAgeExclude`。〔2026-12-01 改·事实〕


- **profile 依赖指向 GitHub Release URL**（`C:\Users\Administrator\.dsh\profiles\desktop\package.json` 的 `dependencies`）：
  `"dsh-blackpig-mode": "https://github.com/tianmingtianming/dsh-blackpig-mode/releases/download/v1.1.0/dsh-blackpig-mode-1.1.0.tgz"`
- 备份：`package.json.bak-20261108-pre-github-url`（更早）、`package.json.bak-20261110-pre-v105`（本次改 URL 前，回滚=覆盖回去）。
- 黑猪依赖放在 profile 的 `dependencies`，spec 保持 GitHub Release URL；不要放 `optionalDependencies`，否则插件页不出现卡片。〔2026-12-01 改·事实〕
- 旧状态（已废弃）：曾指向 `file:E:/blackpigfilm/workspace/_store/release/blackpig-1.0.2/dsh-blackpig-mode-1.0.3.tgz`，该路径随影视工作区迁走已不存在。
- 🔴 **直连 GitHub 时好时坏**（2026-11-10 实测：`git push` 首报 `schannel: failed to receive handshake`，重试即通；`Invoke-WebRequest` 直连 200 通）。装包/推送失败时**先挂代理 `127.0.0.1:7897` 再试**（`$env:HTTP_PROXY`/`$env:HTTPS_PROXY` 或 `pnpm config set proxy`）。离线兜底可用 `docs\blackpig-release\blackpig-1.0.5\dsh-blackpig-mode-1.0.5.tgz`（与 GitHub 资产 sha256 相同，均为 `a6b8d35ec54e3d56b41b7848b739de91a6fb96a4be6496747e05012e7a877a16`，204,216 B）。
> 🔴 2026-11-27：`docs\blackpig-release\blackpig-1.0.5\` 已整体移走（进隔离区与 `docs\archive\`），下列路径不可达。装包只看 GitHub Release URL（现行 v1.1.0 的 tgz）；本地 `file:` 写法已于 2026-11-25 作废。原始交接文档现查《无记忆新对话冷启动接手文档 —— dsh-blackpig-mode》。 〔2026-12-01 改·引用〕
- 🔴 **装包会被 `minimumReleaseAge` 政策拦下**（2026-11-10 首次踩到）：`dsh.cmd plugin --profile desktop install` 会在装之前校验 lockfile 全部 201 条（⚠️ 2026-11-11 实测 integrity 条目 **200** 条，数字随 lockfile 漂移；校验时以 `grep -c 'resolution: {integrity'` 实测为准），报 `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`（本次是 `@xrn1997/dsh-session-delete@0.8.0` 发布不足 policy 窗口）。修法：把该精确版本追加进 `profiles\desktop\pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 列表（本次已加 `@xrn1997/dsh-session-delete@0.3.1 || 0.5.0 || 0.6.1 || 0.8.0`，备份 `pnpm-workspace.yaml.bak-20261110-pre-v105`）。**别用 `pnpm clean --lockfile`**，那会重解析整棵依赖树。
  - ⚠️ **拦的可能根本不是你要装的那个包**（2026-11-12 第二次踩到）：装 blackpig 时被拦的是 lockfile 里**已有的** `dsh-multitask@1.5.1`（当天 02:07 发布，还在冷却窗口），报错行里压根没提 blackpig。**看报错点名的是哪个包、哪个版本**，把那一条加进 `minimumReleaseAgeExclude`（本次加 `dsh-multitask@1.2.25 || 1.5.1`，备份 `pnpm-workspace.yaml.bak-20261112-pre-bp106r2`），不要笼统关掉政策。
- 🔴 **pnpm 下载 GitHub Release 资产会超时，但 `gh` 通**（2026-11-12 实测）：`github.com:443` 与 `objects.githubusercontent.com` 直连被阻断（`Invoke-WebRequest`/`curl` 均 `Could not connect`），挂 `127.0.0.1:7897` 代理也失败；而 `gh api` / `gh release download` **正常**（1–3 s）。**所以装包不要用 Release URL 直接 `dsh plugin add`**，改成：
  1. `gh release download v1.0.6 -R tianmingtianming/dsh-blackpig-mode -p "*.tgz" -D <临时目录>`
  2. `node -e` 把 profile `package.json` 的 `optionalDependencies['dsh-blackpig-mode']` 改成 `file:<本地 tgz 绝对路径>`
  3. `dsh.cmd plugin --profile desktop install`
  4. **装完必须改回 Release URL** —— 留 `file:` 指向 `%TEMP%` 或工作区，临时目录一清、工作区一挪，插件就消失（2026-11-12 实际踩到：install 把 URL 自动改写成了 `file:C:/.../Temp/bpdl/...tgz`，已手工改回）。
> 🔴 2026-11-26 更正（**该做法已于 2026-11-25 推翻**）：上面第 2 步「改成 `file:<本地 tgz>`」与第 4 步「装完必须改回 Release URL」都不再是现行做法——**spec 保持 Release URL、不回 `file:`**（用户裁定：「本地的包挪位置会导致整个所有的插件都崩溃，但 URL 不会」）。第 1 步 `gh release download` 取包、「看字节不看退出码」的判据仍有效。**现行判据只看两件事：URL 版本 == 目标版本、不是 `file:` 路径**；本地 `file:` 指向的 tgz 一旦被删/挪走，`pnpm install` 会因 `ENOENT` 整体失败、连累其它插件。
- 🔴 **装完 exit 1 不一定是失败**：本次 `pnpm install` 打出 `+ dsh-blackpig-mode 1.0.5` 后以 `ERR_PNPM_IGNORED_BUILDS`（`dsh-xdpool@2.6.4` 有 install script 未批准）退出 1。**判据看字节不看退出码**：`node_modules\dsh-blackpig-mode` 12 个文件已换新、`cordis.patch.yml` sha256 = `038ec332…44b2c`（与 GitHub 包内那份相同）即为装成功。（2026-11-12 同样：`ERR_PNPM_IGNORED_BUILDS dsh-xdpool@2.6.5` exit 1，但 11 个文件已全部换新。）
- 已装现状（**2026-11-12 22:45 实测**）：`node_modules\dsh-blackpig-mode` version=**1.0.6**，**11 个文件**全部与 src 逐字节相等（guard-v10.mjs 196,819 / blackpig-roster.mjs 102,521 / subtalk.mjs 54,964 / **member-persona.mjs 已不存在** / file-info.mjs 31,745 / compat.mjs 26,659 / cordis.patch.yml **31,674** / README.md 50,398 / package.json **719** / LICENSE 1,073 / check.ps1 24,604 / verify.ps1 42,037）；`package.json` 无 BOM；`bundles` **12 条**含 `dsh-blackpig-mode`。
> 🔴 **2026-11-29 实测更正（原句「现值 → `cordis.patch.yml` 34,751 B / payload 13 个文件」已推翻，会变、用前现查）**：现行 `cordis.patch.yml` **40,582 B**、包根 **18 条目 / 11 个 `.mjs`**、`package.json` 的 `files[]` **16 项**、递归 `.mjs` **11**、**无 `main`**（`index.mjs` / `ls-tool.mjs` 均不存在）、`package.json` 855 B（version 仍 1.1.0）。**「13 个文件」只是 v1.1.0 发布当时的 tgz 条目数（历史值）**；权威现值见《插件维护笔记》的「现行基线」节「黑猪 payload 文件数」行。`bundles` 条数别抄旧数，用前现查（2026-11-29T23:32 实读 13，条数随装卸漂移）。
- 改完依赖后必须：`dsh-verify.ps1` 过 PASS+exit 0 → 手动 `dsh.cmd plugin --profile desktop install`（或按上面 `gh release download` 那条走）→ 复验 bundles 里仍含 `dsh-blackpig-mode`（条数与「现行基线」节一致即可，别拿旧常数判）、`cordis.patch.yml` 字节与「现行基线」节该行一致（**2026-11-29 实测 40,582 B，会变，用前现查**；旧值 34,751 B 已过时）。

### 兼容性：DSH 0.2.2-rc.5（1.1.0 实机验证）


> ✅ **2026-11-12 19:13 已实机验证通过**（DSH 从 0.2.2-rc.1 升到 rc.2）：
> 包内 `verify.ps1` **exit 0**（FAIL 0 / WARN 0，12 文件齐全，preset 能合成）；
> `preset-blackpigmodel` 在 `--dump-config` 的 219 条 entry 里**存在**；
> `dsh-verify.ps1` PASS + exit 0（219 entry、0 not-found、9 inactive 为预期假阴性）；
> profile 里 `dsh-blackpig-mode` 仍在 bundles 中。
>
> ✅ **19:30 真机会话实测完成**（会话 `session-90767dd3`，`agentPreset: blackpigmodel`）：
> `subagent_preset` 派活成功 → 子会话 `662b874d-f483-462a-b4b6-064974d1dda5`
> （`parentSession` 指向该黑猪会话、`origin: subagent`、depth=1、`agentPreset: standard`）；
> `send_to_subagent` 复用成功（`messageId=23e544bb-…`）；catalog v3 记录
> `{"label":"回报 hello","name":"agent-1"}` —— **SUBAGENT_CATALOG_VERSION=3 确实带 name**，
> 与升级前静态推断一致。**黑猪 1.0.5 × DSH 0.2.2-rc.2 实机兼容确认。**
> ✅ **2026-11-26 追加（rc.5 下 1.1.0 实测）**：包内 `verify.ps1` PASS / exit 0、`dsh-verify.ps1` PASS / exit 0（**222** entries、not-found 0；当日 bundles 15，2026-11-29T23:32 实读为 13，条数会随装卸漂移、用前现查）；上面 rc.2 期的 219 entry / 12 文件为历史快照。

> 🔴 2026-11-29 复核：上面「版本陷阱」的现行版本 = **1.1.0**（`v1.1.0` 为轻量 tag，指向最新修复 commit，由 `gh release create --target <sha>` 重建）；回退序 1.0.4 → 1.0.3 不变。版本号、tgz 字节、资产 digest 一律 按《插件维护笔记》的「现行基线」节现查。

### 插件页为什么没有卡片（原文）

### 为什么卡片不出现：`installed` 只认 `dependencies`

### 3. 关键坑：`installed` 只认 `dependencies`

- 宿主判定（本轮从 `app.asar` 直接读原文核对）：`pluginManager.readBundles()` 里
  `const recorded = manifest.dependencies ?? {}` → `const dependencies = Object.keys(recorded)` →
  `const installed = dependencies.includes(name)`。**只读 profile 的 `dependencies`，
  完全不读 `optionalDependencies`**。
- 后果：包写在 `optionalDependencies` 里时，**插件页连「已安装插件」卡片都不会出现**
  （前端 `plugins` 页的 `listed` 过滤：`pkg.installed || pkg.official || pkg.error !== undefined`，
  黑猪既非 official 也没有 error ⇒ 被滤掉），自然也没有启用/停用开关。功能本身是正常的、模式也能用，
  **只是没有卡片**——这一点最容易误判成「装坏了」。
- 本轮实测：手工把 profile `package.json` 第 11 行的黑猪依赖从 `optionalDependencies` **移到 `dependencies`**
  （URL 写法）后，用户目视确认插件页出现**普通卡片 + 开关** ✅。
  现状（2026-11-24 时点）：`dependencies` 15 条 / `optionalDependencies` **0 条** / `bundles` **15** 条（2026-11-29T23:32 实读 bundles 13、dependencies 14，会漂移，用前现查）。

## 三、2026-11-25 v1.1.0 发布 / 装回 / 重启（原文）

### 2026-11-25 v1.1.0：名册读真实工具面（三级取数 + ptc 特判 + `~reg`）+ 发布 / 装回 / 重启（spec 定为保持 Release URL）


> 全程未 `Stop-Process`、未删会话、未碰 `~/.dsh/storages/*.json`。版本号 **1.0.10 → 1.1.0**（正式 bump）。

**S1 干净 staging（上次踩坑的根治）**：`tools\build-blackpig-tgz.mjs` 的 `walk()` **不读 `files[]`、也不过点文件**，从 clone 根直接打会把 `.git` 的 264 条目打进去（上次 2,026,377 B）。本轮在 `%TEMP%\bp110\staging` 只放平铺文件。
- **与任务书的一处实测差异**：1.1.0 当时 `files[]` 只列 **11 个文件**，但 `package.json` 自身与 `LICENSE` 不在 `files[]` 里；**当时生产包与 1.0.10 tgz 实为 13 个文件**（11 + `package.json` + `LICENSE`，`tar -tzf` 实测 1.0.10 = 13 条目），且打包脚本本身要求 staging 含 `package.json`（否则 `exit 1`）。⇒ staging 放 **13 个文件 / 621,926 B / 0 子目录 / 无 `.git`**，以 `files[]` 为准的说法在此处不成立。
  - 🔴 **2026-11-29 实测（现值，覆盖上面这三组旧数，会变、用前现查）**：现行包根 **18 条目 / 其中 11 个 `.mjs`**、`package.json` 的 `files[]` **16 项**、递归 `.mjs` **11**、**无 `main`**（`index.mjs`、`ls-tool.mjs` 均不存在）；当时打的 tgz 也是 **13 条目 / 227,706 B**（`_out_blackpig\dsh-blackpig-mode-1.1.0.tgz`，`package/` 前缀）。⇒ 「13 文件」是 v1.1.0 刚发布时的 payload，**不是现行值**；现行口径唯一的定点是《插件维护笔记》的「现行基线」节的「黑猪 payload 文件数」行。

**S2 tgz**：`node tools\build-blackpig-tgz.mjs --staging %TEMP%\bp110\staging --out %TEMP%\bp110\dsh-blackpig-mode-1.1.0.tgz` → **224,911 B** / sha256 **`E091A0CFB10CEFAE758D2D28FDC00BE26FD3BD055D663CFF45F9EF856D982BBA`**；13 条目（13 文件 + 0 目录）、**全部带 `package/` 前缀**、`.git` 条目 **0**、逐文件 sha 13/13、**连打两次 sha 一致**。

**S3 Release**：commit **`23efdd7`**（5 文件，+481/−10）→ tag `v1.1.0` → `git push` + `git push --tags`（均 exit 0，`92202ff..23efdd7`）；`gh release create v1.1.0 <tgz> --notes-file ...` exit 0 → https://github.com/tianmingtianming/dsh-blackpig-mode/releases/tag/v1.1.0 ；REST 回读 asset **size 224,911 / digest `sha256:e091a0cf…982bba`**，与本地逐位一致。仓库身份用 `--local` 设置（全局无 user.name/email）。

**S4 装回**：`dsh.cmd plugin --profile desktop add <v1.1.0 URL>` → **exit 0**（`+ dsh-blackpig-mode 1.1.0`，`Packages: +1`）。装前 spec = `file:./patches/dsh-blackpig-mode-1.0.10.tgz`，装后 = Release URL（见下）。

**S4 的 spec 形态决定（本轮最重要的一条）**：装完**保持 Release URL，未改回 `file:`**。
- 用户裁定（原话）：「本地的包挪位置会导致整个所有的插件都崩溃，但 URL 不会。」
- 依据（《blackpig-mode-notes-台账-2026-11-08-2026-11-26》里「2026-11-15 黑猪 1.0.7 发布与装回」那节）：「tgz 被删/挪走后 `pnpm install` 会因 `ENOENT` 整体失败、连别的插件都装不了」⇒ 本地 `file:` 是**全 profile 连锁**风险。
- 与 2026-11-20 降级事故的区别：那次是 **URL 被回写成停在 v1.0.7 的旧 tag**（现查《插件维护笔记》），危险源是「URL 指向旧 tag」，不是「URL」。本轮 URL 指向**全新 tag v1.1.0**（历史从未装过），无缓存/版本冲突。
- 因此 `AGENTS.md` 原铁律 10（「spec 必须是 `file:`、装完立刻改回」）**已推翻并改写**为「保持 Release URL、查 URL 版本 == 目标版本」；发布 checklist 第 4 步同步订正。

**S5 落盘核对（只信字节/sha）**：生产 `node_modules\dsh-blackpig-mode` **version = 1.1.0**；当时 `blackpig-roster.mjs` **68,514 B**、`verify.ps1` **48,161 B**、`cordis.patch.yml` **34,751 B**、`package.json` **708 B**（⚠️ **历史值**：2026-11-29 实测这四个文件已变为 138,775 / 67,137 / 40,582 / 855 B——只因后续版本化，判据是 sha 而不是字节；字节会变，用前现查）；**13 文件对 tgz 逐文件 sha 全同（0 差异）**、与 staging 全同、生产无多余文件、**无摊平**；`dsh.profile.bundles` 当时 **15 条**（历史值；2026-11-29T23:32 实读 13，条数随装卸漂移，**用前现查**《插件维护笔记》的「现行基线」节），含 `dsh-blackpig-mode`；`optionalDependencies` 无黑猪条目。tgz 已复制到 `patches\dsh-blackpig-mode-1.1.0.tgz`（当时 224,911 B / 同 sha）。

**S6 verify.ps1**：`powershell -NoProfile -ExecutionPolicy Bypass -File <生产包>\verify.ps1 -Profile desktop -StrictSizes` → **PASS / exit 0**（FAIL 0 / WARN 0；1/5 包落盘 13 文件齐全、2/5 profile 登记 OK、4/5 dump-config exit 0 命中 `preset-blackpigmodel` x1 / `blackpigmodel` x5、5/5 人格 9 段 / needle 12 全中）。

**S7 重启**：`tools\dsh-verify\dsh-restart.ps1 -Force`（未用 `Stop-Process`）→ 新主进程 PID **8064**（23:25:55 起）、GUI 端口 **49933 → 60162**（旧端口已释放）、`dsh --version` = 0.2.2-rc.5。

**异常如实记**：① `gh api` 结果落盘是 **UTF-16LE**（PowerShell `>` 重定向），`JSON.parse` 前必须按 BOM `FF FE` 转 `utf16le`，否则 `Unexpected token`（同一类坑：`gh` 的 JSON 输出不能直接落盘再解析——见《blackpig-mode-notes-台账-2026-11-08-2026-11-26》里「2026-11-23 第二次原地覆盖」那节的「异常如实记」，本条再次复现）。② 用 `node -e "...字符串..."` 经 pwsh 传参改文档时，**反引号会被 pwsh 吞掉**（`file:`→`ile:`、`docs\blackpig`→`docsblackpig`），第一版把 AGENTS.md 写坏，已改用 `.cjs` 脚本文件重写修好；**改含反引号/反斜杠的中文文档必须走脚本文件，不要走 `node -e`**。③ `.mjs` 后缀会让 `require` 报 `require is not defined in ES module scope`，一次性脚本用 `.cjs`。

## 四、版本陷阱（原文）

### 🔴 版本陷阱（必读，2026-11-29 复核）

### 🔴 版本陷阱（必读）

- `src\dsh-blackpig-mode-1.1.0.tgz`（157,022 B，version 字段写的是 1.1.0）：**当时版本号写错的历史遗留**——原计划定版 1.1.0、后改定 1.0.3 才对，这个包是改定之前打的，payload 是旧字节（guard 145,702 B / roster 74,800 B / member-persona 15,336 B，与当前源码 196,819 / 102,521 / 23,330 不符）。**已于 2026-11-08 移出目录、归档进 `docs\blackpig-release\_archived-redundant-20261107.zip`，不再占用目录。结论不变：只用 1.0.5（当前）/ 1.0.4（上一版回退），勿按 semver 取最大值误选。**（与现行 1.1.0 同名不同包，勿混）
- 现查《无记忆新对话冷启动接手文档 —— dsh-blackpig-mode》，其中有四处写「当前 version = 1.1.0」，同样是那次版本号改定前留下的**过时陈述**，与 `package.json` 实测 1.0.5 冲突（这四处已于 2026-11-08 各加一条「更正」注记，原文按「历史原文不改写」体例保留）。以本文件与 `package.json` 为准。
- `src\README.md` 的 changelog 现为 `### v1.1.0`（最新）、`### v1.0.5`、`### v1.0.4`、`### v1.0.6` 与 `### v1.0.2`（原此处为 `### v1.1.0`「内部草稿号，从未发布」，该号已于 2026-11-25 正式发布）；安装 URL 已升到 **v1.1.0**（见 README「安装（三种，按推荐顺序）」章节）。
- git 与 GitHub：`src\.git` 本地最后提交 `d12ac24`「v1.0.5: a claim of action requires an artifact」（2026-11-10），其上为 `58e69c5`「v1.0.4: mark the 1.1.0 changelog heading as an unpublished draft number」；本地 tag 已有 v1.0.0 / v1.0.1 / v1.0.2 / v1.0.3 / v1.0.4 / **v1.0.5** 六个；GitHub 远程已发至 **v1.0.5**（https://github.com/tianmingtianming/dsh-blackpig-mode/releases/tag/v1.0.5，tag 对象 `71c3c74`，解引用到 commit `d12ac24` = 本地 HEAD）。
> 🔴 2026-11-26 更正：远程发布态现值 = **v1.1.0**（轻量 tag 直指 `1dfa5e3df05a…`）；上句「v1.0.5 / tag 对象 `71c3c74`」为 2026-11-10 历史快照。

## 五、2026-11-27 发布与安装状态（原文）

## 六、发布与安装状态

**发布（2026-11-27 实测）**：

- GitHub Release：https://github.com/tianmingtianming/dsh-blackpig-mode/releases/tag/v1.1.0
- 版本号仍是 **1.1.0，未 bump**；tag 已重指到修复 commit **`e2db026`**。
- 资产 digest **`sha256:db3b4c0f…7d9429`**，**271,422 B**；与本地逐位一致。
- 仓库源码已同步：**9 files, +2,041**。

**生产安装（2026-11-27 实测）**：

- `bundles` **14**（含该包）；`dependencies` **15**，spec 仍是 Release URL；落盘版本 **1.1.0**。
- `blackpig-watchdog.mjs` 在，sha **`3e5f383e…`**；`blackpig-file-guard.mjs` 在，sha **`cd29b6c1…`**。
- `dsh-verify` **PASS + exit 0**：entries **222** / not-found **0** / inactive **0**。
- 基线已按正当理由刷新 **221→222**（现场已清理：2026-11-28 清理 `_work`，原证据目录已不存在；结论保留，实测日期 2026-11-27）。
- **尚未重启**：pid **72836**，StartTime **2026-11-27 02:21:25** 未变。

**裁定口径**：发布、装入 profile、离线冒烟都不等于真桌面实例已生效。必须等用户重启后，在真实例里复验六条机制的触发与 `dsh-verify`，才能说「已上线」。


## 六、当时待办（原文）

## 八、待办

- `node_modules\.ignored\` 里还有 **98 个文件的重复包副本**未清；删除须入回收站，目前未获授权（2026-11-27 实测）。
- 等用户重启 DSH 后，在真实例复验六条机制触发情况与 `dsh-verify`，再更新「是否上线」的结论。

## 七、拆卡前的辅助导航与自我识别（原文）

- **不知道自己是哪个会话/要备份自己** → 现查《blackpig-mode-notes-台账-2026-11-08-2026-11-26》的「2026-11-29 黑猪协调者确认自己是哪个会话：没有现成工具，靠标志性内容反查」。
