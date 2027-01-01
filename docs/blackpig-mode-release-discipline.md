关键词：dsh-blackpig-mode, 默认 patch, 版本不可覆盖, annotated tag, 干净源码 tgz, npm publish, 重装重启, verify.ps1, 常见坑

# 黑猪模式插件发布纪律(dsh-blackpig-mode)

本卡最近全文复核:2027-01-01 〔2027-01-01 改·事实〕

现值按 `package.json`,`verify.ps1`,`tools\build-blackpig-tgz.mjs`,`CHANGELOG.md`,npm/gh 现查.改完按十二步发到 npm+GitHub,重装,重启验证;判据是逐文件 sha256,非 exit 0.

## 工具入口
发布用 `node tools\blackpig-release.mjs`（`--help` 自描述全部子命令）：先 `all --dry-run` 看计划，`check` 只读核对，执行 `all --yes`，重启需 `--authorize-restart`；十二步与铁律仍是判据，工具按其校验。 〔2026-12-31 改·事实〕

## 安装源与装后判据
- 主安装源是 npm(`dsh.cmd plugin --profile desktop add dsh-blackpig-mode`);禁用本地 `file:`.npm 装入判据:registry `dist-tags.latest`(或显式版本)== 目标版本 == 落盘 version;GitHub URL 装入判据:URL 版本 == 目标版本 == 落盘 version.同 URL 换资产会 exit 0 但落盘旧内容,判据看落盘字节 / sha;GitHub URL 装时 lock integrity = 新 tgz sha512、落盘逐文件 sha == 本次所装源 tgz(`bad=0`)、`gh release view` digest == 本地 sha256.
- 认证只查状态 / 账号(`gh auth status` / `gh api user --jq .login`),不输出令牌;npm token 不输出不落文档. 〔2026-12-29 改·事实〕

## 1.2.30 发布事实（2026-12-29 实测；现行值按 profile / 包 / npm / gh 现查）
- 源码 commit `47e13e41d44bf21bba582e1ae837fa6676594c2f`;annotated tag `v1.2.30`(tag object `a5470624…`);GitHub Release `v1.2.30` 非 draft,资产 tgz sha256 `be1bd359049b48df9b04418b10bde72e3df89cdb9116277d270809530711416b`(795,813 B);npm `latest=1.2.30`(time `2026-12-29T09:15:31.782Z`).
- desktop 已从 npm 重装 1.2.30:30 文件 sha 全一致、deps 22、bundles 33;`verify.ps1 -Profile desktop -StrictSizes` FAIL0/WARN0,`check.ps1` READY.**待用户重启生效**(重启前只能说已装入).
- 装前 `dsh-verify` 基线条目漂移 279→298:用临时期望 298 复跑 PASS,官方 baseline 未改(2026-12-29 当次实测;条目数会变,现跑现查).
- 1.2.30 新增点:冷恢复成本提示、`budget_add` 预留 / 回滚、`[BUDGET-ALERT]` 定时器清理(机制细节在插件本体、运行时自提示,本卡不复述). 〔2026-12-29 改·事实〕

## 1.2.36 发布事实（2026-12-31 实测；现行值按 profile / 包 / npm / gh 现查）
- 源码 commit `433dba490796480bd76869cdc6ce6271487b184d`（父 `af8032aff3d189ddc88a0b981f9dd171b79eacb6`）；annotated tag `v1.2.36`（`git cat-file -t`=`tag`，指向发布 commit）；GitHub Release `v1.2.36` 非 draft/prerelease，资产 `dsh-blackpig-mode-1.2.36.tgz` sha256 `1feba3e476df57c95f790b19328b181a8589261c244aa358676befd51e0f8920`（865,215 B，31/31）；npm `latest=1.2.36`（time `2026-12-31T15:21:10.361Z`；dist.integrity `sha512-PivjiSaYyB7Eu1PH8jibxAxqe7trY0/EnP7H931j1K00I/p/C/FNeC382VLZJpiL3SppuieUjYsYHGpJOFNCaQ==`、shasum `9ea37207fd1700e53507e345afd6041e7438d399`）。
- desktop 已从 npm 重装 1.2.36：deps 22、bundles 33、spec=`1.2.36`、落盘 31 文件；`verify.ps1 -Profile desktop -StrictSizes` FAIL0/WARN0/exit0、`check.ps1` READY（FAIL0/WARN0/exit0）。**状态：已装入，待用户重启生效**（重启前只说已装入）。
- 装后 `dsh-verify`：临时 baseline 298 条 PASS（官方 `tools\dsh-verify\baseline.json` sha256 `ed5e4d4201fd46a0e793d1a97a1ebc90de9c1cef504fe6d3ec6bd9c97ffe8b46` 未改）；装前同源条目 279→298 属本次预期，重跑用临时期望 298。
- 功能：版本号 1.2.36；模型池条目级可选价格分 0–100（0=免费/无成本、100 最贵、留空=未知；1.2.35 精确单价/币种栏取消），`client.js` 输入/回填/整批校验/行内错误，`blackpig-subagent-model.mjs` 白名单 `priceScore`、`set()` 保留 `priceScore`+`note`、`set-selection` 不带、`overrides.json` 写 `FORMAT_VERSION=4`、读取兼容 v1/v2/v3/v4（v3 旧 `price` 对象丢弃、v1/v2 无 priceScore 正常）、写 v4 不带旧 price，`set-pool` 仍拒绝旧 `price` 键整批 `invalid-request` 零写入；能力卡 `steps`/`calls`/`tok` 为已交付样本绝对中位数，`[cap]` 与 Model pool 摘要加 `tok`/`price`/`cost`（`cost=round(tok/1000×priceScore)`，priceScore=0 合法并显示 `price=0`/`cost=0`），池摘要 `[cap <bucket> n=.. del=..% tok=.. price=.. cost=.. speed=..]`（≤90、缺项省略、del=0 省 tok/cost、无 burn）；persona 9,270 字符（10 段，Mission 宗旨与最终规则）；1.2.35 其余保留（预算契约 593 + token 上限位数、能力卡按身份×预算档去重/n≥1/纯失败组/dur-dl 等）；`files[]` 30 项、字节表 31 项；`verify.ps1` 字节表、needle 与白盒探针同批同步，提示面允许 price/cost/tok 但禁 UI 文案/旧 price 对象，离线 FAIL0/WARN0/exit0；本次未重跑浏览器 e2e。已发布并装入 desktop，待用户重启生效（重启后再验运行实例）；发布按十二步。 〔2026-12-31 改·事实〕

## 1.2.37 发布事实（2027-01-01 实测；现行值按 profile / 包 / npm / gh 现查）
- 源码 commit `a3b11de4aad29295ade9dce93d37ed04f2531ba0`；annotated tag `v1.2.37`（`git cat-file -t`=`tag`，指向发布 commit）；GitHub Release `v1.2.37` 非 draft/prerelease，资产 `dsh-blackpig-mode-1.2.37.tgz` sha256 `2de86e7cd937112635e7231931e5f9ae3face59aeaeaec65c7e824c5571a44e0`（869,529 B，31/31）；npm `latest=1.2.37`（time `2026-12-31T17:58:24.987Z`；dist.integrity `sha512-JtxROiXXK3eQgGy+cVqEDvsspRNdOaHPXmiPWAQCi/ByDd8K5D5bHraZk8zkE/pY0uOO5GhiB3NJvf7QGNEpjw==`、shasum `c3cb8d51e7cc21a86afa8c8ce3fb28b9442e3d50`）。
- desktop 已从 npm 重装 1.2.37：deps 21、bundles 32（`dsh-chat-embed` 已由用户在另一操作中卸载，bundles/deps 同步移除，非本版变动、未恢复）、spec=`1.2.37`、落盘 31 文件逐文件 sha==仓库（bad=0）、`guard-v10.mjs` 218,834 B；`verify.ps1 -Profile desktop -StrictSizes` FAIL0/WARN0/exit0、`check.ps1` READY（FAIL0/WARN0/exit0）。**状态：已装入，待用户重启生效**（重启前只说已装入）。
- 装后 `dsh-verify`：临时 baseline 297 条 PASS/exit0（官方 `tools\dsh-verify\baseline.json` sha256 `ed5e4d4201fd46a0e793d1a97a1ebc90de9c1cef504fe6d3ec6bd9c97ffe8b46` 未改）；装前 297 → 装后 297；临时 baseline sha256 `14f60ab1cb073530a2d75fc9d358f7430eec415e724b6242fec221d95503fa11`。
- 功能：版本号 1.2.37；失败步骤门禁修复「重试原工具成功即清除」（同一协调者会话某工具成功结果按 sessionId 删除同工具失败条目；被豁免失败不误清；机制细节见 `docs/blackpig-six-dispatch-gates.md`）。 〔2027-01-01 改·事实〕
- 1.2.38 未发版（无独立 release/tag/npm 条目），合入 1.2.39。 〔2027-01-01 改·事实〕

## 1.2.39 发布事实（2027-01-01 实测；现行值按 profile / 包 / npm / gh 现查）
- 源码 commit `004d1b6822`（HEAD）；annotated tag `v1.2.39`（`git cat-file -t`=`tag`，指向发布 commit，已推）；GitHub Release `v1.2.39` 非 draft/prerelease，资产 `dsh-blackpig-mode-1.2.39.tgz` sha256 `5e6571a5ae1390f9f622642d678dbd8b6aebd8a54e03e51f7109017576a59690`；npm `dsh-blackpig-mode@1.2.39` 已发一次，latest=1.2.39。
- desktop 已从 npm 装入 1.2.39：31 文件 sha 与仓库/tgz 全一致（sha_mismatch=0）；`verify.ps1 -Profile desktop -StrictSizes` FAIL0/WARN0/exit0、`check.ps1` READY；已重启完成（`dsh-restart.ps1 -Force` done 2027-01-01 06:47），DSH 运行正常：Electron PID 59124（窗口 session-ce78594b…）、node server PID 67692 监听 127.0.0.1:28949（旧 1296 判据已过时）。
- 装后 `dsh-verify`：先以临时 baseline 297 条 PASS（`evidence\baseline-temp-1.2.39-297.json`，entryCount=297，sha `4A5690E8…F3FE`）；2027-01-01 经用户批准以 `-SaveBaseline` 刷新官方 `tools\dsh-verify\baseline.json` 至 297（178 B，sha256 `4A5690E88551BF8692D052864A4A941DDC832F41D5B520EED96B1780FB04F3FE`，与临时期望同值），默认基线复跑 PASS/exit 0（`evidence\dsh-verify-official-refresh-PASS.txt`）；旧 279（178 B，sha256 `ED5E4D42…8B46`）备份 `evidence\baseline-official-279-before.json`；279→297 为生产 profile cordis 顶层 id 20→26 的正常漂移。
- 基础设施：`tools\blackpig-release.mjs` 修复 Windows 调 `dsh.cmd` 引号 bug（`windowsVerbatimArguments`，备份 `evidence\blackpig-release.mjs.bak-before-cmdquote`），新增 `BLACKPIG_DSH_VERIFY_BASELINE` 传临时基线（未设保持原行为，备份 `.bak-before-temp-baseline`）。
- app.asar：2027-01-01 复核仍为补丁版 sha256 `92436c380e5920a95934e471527dbcd7d9d10424331ca4558c799e7f551391e6`，原件备份 `tools\app-asar-sessionid-patch\backup\app.asar.d2be2659c803.orig`（sha `d2be2659…`）。
- 收尾：post-restart-check 挂起进程已清；staging/pack/4 个 dsh-verify run 目录共 2558 文件+1824 目录已送回收站（manifest `tools\_bp-vhome\evidence\_bp-1.2.39-20270101\post-cleanup-manifest.json`，allAbsent=true）。 〔2027-01-01 改·事实〕

## 铁律
1. 版本号唯一:先 bump `package.json` version;npm 同版本不可重发/覆盖.默认仅升末位 patch(未说明即默认),用户明确要求才升 minor/major;禁原地覆盖,同 URL 换资产,复用旧 tag;出问题修源码后默认再发 patch,不靠 `npm unpublish`.
2. 两面分工:GitHub=源码+Release(每版新 annotated tag+自建 tgz+正文);npm=包仓库+索引源.`repository` 回指仓库,缺/错探针不收录;两面齐才算发布.
3. checklist 每步"已做+证据"或"红线跳过+理由",禁静默跳过.

## 十二步(不可省/调换)
1. 改源码,同步 README/CHANGELOG,人格/工具面;禁改生产 `node_modules`.
2. bump version;确认 repository/engines.dsh/files[]/private:false;verify.ps1 字节表同批同步.
3. `_bp-vhome` 三 HOME(DSH_HOME/USERPROFILE/HOME)跑 `verify.ps1 -Profile livetest -StrictSizes`,FAIL0/WARN0/exit0;按改动跑回归与真宿主 E2E;未过停.
4. commit+push main:git status 干净,远端 main==本地 HEAD,只含本版.
5. 新 annotated tag `v<版本>` 推送;`git cat-file -t`=tag,指向发布 commit;每版新 tag,不移/不强推;禁 `gh release create --target`.
6. 从干净源码(或 `package.json+files[]` staging,无 `.git`)用 `tools\build-blackpig-tgz.mjs` 打包;两打同 sha256;`tar -tzf` 无多文件;解包==源码逐文件 sha256.
7. `gh release create v<版本> <tgz> --verify-tag --notes-file ...`;回读非 draft/prerelease,digest==本地 sha256;禁网页上传/旧 tag `--clobber`;直连优先,否则 HTTP(S)_PROXY=`http://127.0.0.1:7897`;gh auth 状态只查.
8. 干净 repo 一次 `npm publish --access public`(npm-cli 现查);token 不打/不落库;凭据/2FA 失败不换旧版重发.
9. 等传播(首次 `0.0.0-stage`);回读 latest,time[版本],repository.url,engines.dsh;实下 tarball:sha512 SRI==integrity,sha1==shasum,解包==repo `package.json+files[]`.
10. 重装:`dsh.cmd plugin --profile desktop add dsh-blackpig-mode@<版本>`(npm 主源;GitHub 仅新 tag 新 URL;禁 `file:`);24h 内显式 `@版本`(CLI 自动加 minimumReleaseAgeExclude);装前 dsh-verify;核落盘 version,sha 对源 tgz,deps/bundles/spec/lock 对齐.
11. 重启 `dsh-restart.ps1 -Force`(不 Stop-Process;按授权);验证运行版本,`verify.ps1 -Profile desktop -StrictSizes`,`dsh-verify` 现行基线 PASS,功能实测;未重启只能说已装入.
12. 同轮更新本卡,补丁索引,更新日志,新坑.〔2026-12-29 改·事实〕

## 全部更新不留尾巴
A 仓库源码+README+CHANGELOG+verify.ps1 字节表+cordis.patch.yml;已 push,新 annotated tag.B docs\:本卡,补丁索引,更新日志,新坑.C 包内 README/CHANGELOG(字节变了同批同步表).D 逐文件 sha256:D1 仓库发布 commit==生产包;D2 生产包==所装源 tgz;D3 Release asset==本地自建 tgz;D4 npm integrity==实下 tarball sha512,解包==干净 repo.GitHub/npm tgz 字节可不同;文件数按 files[] 现算.三层(发布/装入/运行)不可互代. 〔2026-12-29 改·事实〕

## 常见坑
- tag 形态:重建/`--target` 丢 annotated;`gh api .../git/ref/tags/<tag> --jq .object.sha` 再查 git/tags/<sha>:200=annotated,404=lightweight;digest 对不证明形态.恢复 `git tag -a`+push --force+`gh release create --verify-tag`.
- 打包:摊平指纹按 files[] 过滤(根层 client.js 曾误报);带 `.git` 多打;离线副本 CRLF 顶出仓库口径(eol=lf),发版前归一.
- verify.ps1:`edit` 剥 BOM,改后查 `EF BB BF` 且 Parser 0 errors;node 写 BOM 防双 BOM;否定断言先剥注释,按锚点/花括号配平,反例须 FAIL,注释不误报;字节表漏同步静默漏检(非包损坏),模块增删与表同批;package.json 在表内,部分文件 $skipSizeCheck(现查 verify.ps1).
- 安装:卡片只认 dependencies(optionalDependencies 无卡片);禁 file:(tgz 被挪使整个 pnpm install ENOENT);minimumReleaseAge 拦时把报错点名版本加入 pnpm-workspace.yaml 的 minimumReleaseAgeExclude,别关政策,别 `pnpm clean --lockfile`;装后 exit1 若 ERR_PNPM_IGNORED_BUILDS 看落盘字节;exit0/downloaded1 也不算;版本看包内 version+payload sha,不看目录名/semver/README 顺序.
- gh/其他:`gh auth status` 绿≠push 可用,需 `gh auth setup-git`;LICENSE 行尾差异比内容不比字节.历史:同 URL 换资产 exit0 仍旧字节(旧 lockfile integrity 未变,pnpm 复用 store),现已禁覆盖,只认落盘 sha;回收站对硬链接不可靠,删包前备份须 Copy-Item 真目录.生产 client.js 端点可能 401/404,以逐文件 sha+`node --check` 为准;useSession 须传 selector,否则 UI 被 SlotErrorBoundary 吞;UI 只认真实浏览器 e2e;只读 shell 分类器原因码顺序被回归钉死,改优先级跑 regression.
