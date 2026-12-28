关键词：blackpig-task-list blackpig-coverage-gate blackpig-ctx-reminder 清单硬闸 上下文提醒 未验证 2026-12-02
场景：要判断 dsh-blackpig-mode 这三个新模块（任务清单、清单硬闸、上下文提醒）现在能不能用、验没验、要不要重启读本篇。
结论：代码已在生产包目录与 `cordis.patch.yml`，但 T1–T4 端到端验证全部未做、未重启、功能未生效——验证完成前不得宣称可用、不得据此发版。

# dsh-blackpig-mode 三个新模块状态（2026-12-02）

本卡最近全文复核：2026-12-02

> 本卡只记这三个模块的**当前状态**：代码已在、未验证、未生效。装机 / 发版纪律现查《黑猪模式插件安装与发布纪律》；验证环境现查《黑猪终端验证环境 bp-vhome（临时 HOME，不碰生产）》；工具面总览现查《黑猪工具面重构结果（现行事实）》。

## 一、三个模块各是什么

本卡文件名：`blackpig-gate-modules-status-20261202.md`（位于 `docs\records\`）。

### 1. `blackpig-task-list.mjs`（24,583 B）

- 提供 `blackpig_new_task_list` / `blackpig_progress_update` 两个工具。
- 状态存在 `globalThis[Symbol.for('dsh-blackpig-mode:task-list:v1')]`。

### 2. `blackpig-coverage-gate.mjs`（14,079 B）

- 在 `agent/pre-step` 的 **step 1** 注入 `[TASK-LIST GATE]` 提示。
- 注入方式是追加：`{kind:'enter', messages:[...payload.messages, injected]}`。
- 限流：每个 `sessionId + turn` 最多 2 次。

### 3. `blackpig-ctx-reminder.mjs`（10,859 B）

- 监听 `session/event` 的 `compaction/summary`，以及 `agent/pre-step` 的 `contextPressure`。
- 阈值**运行时读宿主 `DEFAULT_THRESHOLD_RATIO`**，提醒线 = 压缩线 × 100 − 15。
- 代码里**无 65 / 80 硬编码**。

> 注：上面三个体积是 2026-12-02 实测值，模块改了就变，用前按盘上现量。

〔2026-12-02 新建〕

## 二、做到哪一步、卡在哪

| 层 | 状态 |
|---|---|
| 代码落盘 | ✅ 三者均已写入生产包目录 |
| 打包清单 | ✅ 已登记 `package.json` 的 `files[]`（19 项） |
| 注册 | ✅ `cordis.patch.yml` 已加注册（45700 B，含 profile 层 `- insert:`） |
| 端到端验证 T1–T4 | ❌ **全部未做** |
| 运行实例生效 | ❌ **未重启，功能未生效** |

未完成的原因：两个子代理都卡在「搭离线宿主」上，其中之一导致了 2026-12-02 的安装目录误删事故（过程与根因链搜「app.asar.unpacked」，完整台账见 `docs\records\incident-20261202-asar-unpacked-deleted.md`）。

〔2026-12-02 新建〕

## 三、判据口径

- 在完成**离线 HOME 端到端验证**（复制真实 profile、抓到真实产物：出站 body / 注入文案 / 行为证据）之前，**不得宣称这三个模块可用**，只能说「代码已在、未验证、未生效」。
- **不得据这三个模块发版**；`dsh-verify` PASS、静态检查、规则求值都不算验证。
- 验证必须用**现成脚本**，不许自搭离线宿主（禁令条号见工作区根目录的 `AGENTS.md` 第 18 / 19 / 20 条，本篇不复制全文）。
- 主目录落点：本次在《DSH 升级与重启硬规则》的「临时 HOME 验证」节加了一行事故提示；**主目录暂无其他合适落点**记这三个模块本身的状态。

〔2026-12-02 新建〕

## 四、相关文档

- 事故台账（为什么会卡在「搭离线宿主」）：搜「app.asar.unpacked」。
- 验证环境用法：搜「bp-vhome 临时 HOME」。
- 三个模块上线后的工具面总览以《黑猪工具面重构结果（现行事实）》为准（本篇只记状态、不改总览）。

〔2026-12-02 新建〕
