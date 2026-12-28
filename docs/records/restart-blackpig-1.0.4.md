# 重启 DSH 让黑猪插件 v1.0.4 生效 — 验证记录

任务：重启 DSH，验证 dsh-blackpig-mode 1.0.4 是否已加载；重启前后对比。
重启方式（唯一）：`powershell -NoProfile -ExecutionPolicy Bypass -File <绝对路径>\tools\dsh-verify\dsh-restart.ps1 -Force`

---

## 步骤 1：重启前基线（落盘时间 2026-11-08T20:47 左右）

### 1.1 时间戳
- 基线采集时刻（本机本地时间，Asia/Shanghai）：**2026-11-08 20:46:50 ~ 20:47:30**

### 1.2 DSH 主进程 PID 与启动时间
- 监听 60856 的进程：**PID 38112**，进程名 `DeepSeek Harness`
- 启动时间：**2026-11-08 00:42:34**
- 当时在跑的 `DeepSeek Harness` 进程（PID / 启动时间）：
  - 10504 / 2026-11-08 00:42:39
  - 10572 / 2026-11-08 00:42:34
  - 11356 / 2026-11-08 00:42:34
  - 23236 / 2026-11-08 00:42:34
  - 23412 / 2026-11-08 20:46:49（当次工具调用的子进程）
  - 29012 / 2026-11-08 15:45:18
  - **38112 / 2026-11-08 00:42:34 ← 监听 60856 的主进程**
  - 41444 / 2026-11-08 00:42:34

### 1.3 Web GUI 端口 60856
- `Get-NetTCPConnection -LocalPort 60856`：**在监听**（State=Listen，OwningProcess=38112；另有 4 条 Established 127.0.0.1:60856）

### 1.4 profiles\desktop\package.json
- 路径：`C:\Users\Administrator\.dsh\profiles\desktop\package.json`
- `dependencies` 条数 = **11**（预期 11 ✓）
  - @xmanrui/dsh-im, @xrn1997/dsh-session-delete, ds-harness-remote, dsh-bili-whale, dsh-blender-plugin, dsh-capability-scope, dsh-mnemon, dsh-multitask, dsh-preview-media, dsh-video-storyboard, dsh-xdpool
- `optionalDependencies` 条数 = **1**（预期 1 ✓）：dsh-blackpig-mode
- `dsh.profile.bundles` 条数 = **13**（预期 13 ✓）
  - @deepseek-ai/dsh-base, @deepseek-ai/dsh-web-app, @xmanrui/dsh-im, dsh-mnemon, dsh-xdpool, ds-harness-remote, @xrn1997/dsh-session-delete, dsh-bili-whale, dsh-preview-media, @deepseek-ai/dsh-experimental-voice-input-bundle, dsh-capability-scope, @deepseek-ai/dsh-experimental-agent-team-profile, **dsh-blackpig-mode**
  - → `dsh-blackpig-mode` 在 13 条中，位置第 13
- 前 3 字节 = `7B 0A 20`（`{`, LF, 空格）→ **无 UTF-8 BOM** ✓
- 文件字节数 = 1159；mtime = 2026-11-08 19:02:36.123

### 1.5 黑猪插件包
- `...\profiles\desktop\node_modules\dsh-blackpig-mode\package.json`
  - version = **1.0.4**
  - 字节数 = 745；mtime = 2026-11-08 19:03:08
- `...\dsh-blackpig-mode\cordis.patch.yml`
  - 字节数 = **37395**（预期 37,395 ✓）
  - sha256 = **ab504ee82bedac1b4ee86fa9a4c87137514966bbbce44296837e27e00d8ce1ca**（预期 ab504ee8…ce1ca ✓）
  - `never by difficulty` 命中数 = **1**（预期 ≥1 ✓）
  - `same strength` 命中数 = **1**（预期 ≥1 ✓）
  - mtime = 2026-11-08 19:03:08

### 1.6 xdpool channel-pack pack.js（“未打补丁”基准）
- 路径：`...\profiles\desktop\node_modules\dsh-xdpool\vendor\channel-pack\pack.js`
- 字节数 = 2937177
- sha256 = **552a9ccfda80b49f3b6e7445827bb26a6d1bb34583e2b2c37127d5877fbc6027**（预期一致 ✓）
- → 重启后必须再算一次，证明未被任何进程改写。

### 1.7 三个配置文件的字节数 / mtime
| 文件 | 字节数 | mtime |
|---|---|---|
| `C:\Users\Administrator\.dsh\channel-pack\state.json` | 29870 | 2026-11-08 20:47:27.005 |
| `C:\Users\Administrator\.dsh\profiles\desktop\.capability-scope.json` | 172666 | 2026-11-08 17:00:21.281 |
| `C:\Users\Administrator\.dsh\profiles\desktop\package.json` | 1159 | 2026-11-08 19:02:36.123 |

注 1：`.capability-scope.json` 实际位置是 **`profiles\desktop\` 下**，不在 `~\.dsh\` 根目录（根目录没有该文件）。`~\.dsh\` 根下另有 3 份 `_preupgrade-*` 历史副本，非当前生效文件。
注 2：`state.json` 的 mtime 是 **20:47:27**，几乎就是基线采集的同一秒 —— 说明该文件被插件**周期性/活跃回写**，不能用它的 mtime 作为“未被改写”的判据，只能做参考。
注 3：`package.json` 的 `dependencies` 里含 `dsh-capability-scope` —— 即 `.capability-scope.json` 的写入方。

### 1.8 附带基线：yujing 工作区 skillsOff 条数
- `.capability-scope.json` → `/workspaces/e:\wendang\blackpigyujing` 的 `skillsOff` = **8 条**
  - diagnose-windows-sandbox-acl, office, office-docx, office-export-pdf, office-pptx, office-recalculate, office-render, office-xlsx
- 其余工作区条数（供交叉核对）：default-workspace=8、`.dsh\whale-work`=70、`e:\wendang\ruhebanzijidezangli`=62、`e:\blackpigfilm`=8、`dsh-rehearsal\whale-work-copy`=8

### 1.9 日志目录探测（重启前）
- `C:\Users\Administrator\.dsh\logs` → **不存在**
- `C:\Users\Administrator\.dsh\.plugin-manager` → **不存在**（其下 `logs\` 亦不存在）
- `C:\Users\Administrator\.dsh\backups` → 存在（内含 `dsh-restart.log`，为重启脚本自身日志）
- → 待重启后再扩大范围找 DSH 插件加载日志；若确实没有，则如实标注“未找到日志”。

---

## 步骤 2：执行重启

（待追加）

---

## 步骤 3：重启后服务起来验证

（待追加）

---

## 步骤 4：重启后复验

（待追加）

---

> ⚠️ **本任务落盘已过期（2026-11-11 复核）**：插件已升到 **1.0.5**（2026-11-10 发布，package.json URL 已指 v1.0.5 tgz），本文 1.0.4 时代的基线数字已被推翻——黑猪 `cordis.patch.yml` 现为 **37,953 B**（非 37,395 B / sha ab504ee8…）。步骤 2–4「待追加」未补即任务中止；后续实际重启验证散见 `dsh-restart.log`（含 2026-11-11 01:23 一次）与 `.dsh-notes\restart-verify-20261111.json`（status=FAIL，收尾未闭环，见 FIXES-20261111.md 待用户决策节）。本文仅作快照存档。
