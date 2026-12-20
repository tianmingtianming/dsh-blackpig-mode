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
- **证据与验收**：每条结论要有依据（`basis`，哪个 worker/文件行/命令输出）和理由（`reason`，为何满足要求）。两者分开填写、去空白非空、互不相同、各不超过 300 字符；`answered` 不填或只写 `note` 会被拒。没有派过 worker 的任务不能直接标完成。
- **选合适的部门**：黑猪按可用工具和技能挑选最小覆盖模式（`blackpig_query({match})` 返回最小模式和 `matchFingerprint`），不是按模型名字猜。协调者可以并派多个子代理；默认新开（`fresh:true`），复用已有可续 worker 需显式 `reuseId`，可续候选会让选择变明确。
- **上下文复用与 65% 例外**：已知上下文占用达到 65% 的 worker 不再承接新任务，避免把快装满的脑子继续灌满。例外是**同一个 durable task 的补充、纠错与收尾**：同一任务继续办不受新任务复用硬线阻断。任务、问题编号与 worker 自动登记，失败发送不会产生假的 running 行。
- **任务数与 worker 数分开算**：任务清单只记录真正派出去的工作（dispatch-only）；纯聊天、普通问候不会凭空建清单。一个任务可关联多个 worker，运行中任务数按任务计数，运行中子代理数按不同 worker ID 去重计数。
- **面板把状态说人话**：根会话右上标题栏有「会话」入口，点开显示已派活任务、依据/理由和 worker 真实状态；原始请求只在任务台账内部用于关联，面板不显示该字段或请求正文。进行中、待派活、待用户、已暂缓、已回报·待验收、失败、已完成、已放弃各有独立标签；空报告、回报异常、超时不会伪装成成功。任务按显示分组排列：未决任务恒在已关闭（已完成/已放弃）之前，组内新建的在前；这只是一份显示副本，不改源顺序、ID、计数或存储。
- **窄屏与拥挤时让位**：标题栏空间不足时，黑猪只缩小自己的入口（先变状态圆点，再在会挡住原生按钮时把自己的入口移到底部「子代理」菜单里的「会话面板」动作）；空间恢复自动回到标题栏，不隐藏或挪动其他按钮。展开面板后尺寸变化会重算位置，不重复挂载。

### 已发布的能力

1.2.1 在 1.2.0 之上加入**调度升级**：`report_mode`（`brief` / `evidence` / `full` / `delta`）与按实际模型动态校验的 `reasoning_effort` 成为真实派活的必填口径（多档必选真实 id、单档可省、无档省略），CLOSE 变成真正的零发信控制调用，跨入口同 worker 的选档/发送加互斥保护，inbox/模型状态读不到时按未知 fail-closed。1.2.0 的只记已派任务清单、`answered` 独立 `basis`/`reason`、原始人类请求绑定、上下文复用闸、报告结算与唤醒、子代理模型选择、任务面板**未决优先显示分组**与 header 工具槽「会话」入口全部保留。安装以 npm 为主源（`dsh-blackpig-mode@1.2.1`），GitHub Release 资产为备用；两者内容同源。

### 1.2.1 调度升级与迁移（破坏性变化）

- **`report_mode` 必填**：`blackpig_subagent_preset`（新派与 `reuseId`）与 `blackpig_send_to_subagent`（唤醒空闲/已结束 worker 或新任务）每次真实派活都必须显式传 `report_mode`：`brief`（目标约 500 字符）、`evidence`（目标约 2000 字符）、`full`（按任务需要，不强制额外文件）、`delta`（只报新增修正与风险）。工具会把对应的英文汇报指令追加到正文末尾，`RESULT` / `EVIDENCE` / `FILES` 与必需证据/风险不变。省略或非法值会被拒（`report-mode-required` / `report-mode-invalid`），不派活、不发信。
- **`reasoning_effort` 按实际模型动态校验**：多档模型必须显式给一个真实档位 id（不自动、不静默降档），省略或非法值报错并列出可选 id；无档模型必须省略；单档模型可省略。可用档位与当前档位会短提示在 `blackpig_query` 的 match / 候选 / near 回执里（`efforts=...; current=...`）。
- **迁移示例**：
  - 新派：`blackpig_subagent_preset({ preset, task, question, prompt, report_mode: "evidence", reasoning_effort: "<match/候选里的 efforts id>", match, matchFingerprint })`（无档/单档模型可省略 `reasoning_effort`）。
  - 复用：`blackpig_subagent_preset({ preset, task, prompt, reuseId, report_mode, reasoning_effort, match, matchFingerprint })`。
  - 续派：`blackpig_send_to_subagent({ agent_id, message, report_mode, reasoning_effort })`。
- **运行中同任务补充 / CLOSE 例外**：给运行中（或有排队输入）且已绑定同一 task 的 worker 发补充/纠错时，`report_mode` / `reasoning_effort` 可省略，且不会调档；任何情况下都不允许借补充为**空闲** worker 或**新任务**逃避必填。`task: <slug> CLOSE` 是控制调用：只关调用方任务台账、不要求这两个参数、**不向 worker 发送任何消息**、不调档。
- **失败边界与根选择优先级**：换档只在目标空闲且无 pending 输入时经宿主 `selectModel` 进行；忙碌/排队时要求换档会被拒（`busy-cannot-switch-effort`）；选档成功但消息发送失败会明确回 `effort-applied-send-failed`，不要盲目重发。同一 worker 的并发选档/发送会被互斥位拒绝（`effort-lock-conflict`）。模型或队列状态读不到时按未知处理（`model-state-unknown`），不调档、不派活、不发信。新派 worker 的实际模型按根会话的模型选择（根覆盖）优先，否则继承父会话；每次派活的档位不会被根选择覆盖。
- **pwsh 两短提示**：受控 worker 的 pwsh 描述前缀与开场提示现在明确：省略 `uses` 表示本轮不限次数；新轮或声明票 `uses` 用完需重新声明。`blackpig_scope` 声明票、`readOnly` / `paths` / `dirs` / `drop` 语义不变。

## 黑猪的核心取舍

黑猪把 `read` / `grep` / `glob` 从规划者工具面彻底摘掉，只留文件信息与看图两类验证，并用 `match`/`matchFingerprint` 选最小模式、durable task ledger 与独立 `basis`/`reason` 管交付、根会话面板和窄栏响应式入口降级。

## 开始使用

环境：DeepSeek Harness（DSH）桌面版，0.3 系列；版本号 `1.2.1`，MIT。安装或升级以 npm 为主安装源（不用本地 `file:` 路径），npm 不可用时改用 GitHub Release 备用地址：

```powershell
# 主源（npm）
dsh.cmd plugin --profile desktop add dsh-blackpig-mode@1.2.1
# 备用（GitHub Release v1.2.1）
dsh.cmd plugin --profile desktop add https://github.com/tianmingtianming/dsh-blackpig-mode/releases/download/v1.2.1/dsh-blackpig-mode-1.2.1.tgz
```

安装后从 DSH 窗口选择「黑猪模式」根会话。第一次使用建议先问一个普通问题确认对话正常，再让它派一个只读核对任务，观察面板中的任务状态、worker 状态和报告。更新包后通常需要关闭并重开 DSH 窗口；重启由用户自行决定，升级前先备份 profile 与旧包。

## 注意事项与排查

- 黑猪只约束 `blackpigmodel` 根会话；standard、子代理页及其他模式不挂载面板或黑猪工具面。
- 面板显示「读取失败」：先确认已重开窗口加载新包；旧进程没有新 RPC 时会失败。面板暂无派活而对话正常，多半是没有真正派活，普通聊天不入清单。
- 上下文满额或复用被拒：给同一个 durable task 续办可走例外；新任务换用占用更低的 worker 或新开。`fresh` 是明确的重新选择，不应拿来绕过任务绑定。
- `verify.ps1 -Profile desktop -StrictSizes` 可核对安装文件字节；官方 `dsh-verify` 的 277→278 预期差异只来自既有的 `preset-sculta-worker`，不应改官方基线来掩盖。历史变更、验收细节与排障台账见 [CHANGELOG.md](CHANGELOG.md)，完整技术说明保留在源码注释与维护文档中。

## 灵感、归属与许可

本包最重要的灵感与设计基础是第三方社区项目 **`dsh-multitask`**：作者/仓库 `Senguk520/dsh-multitask`（https://github.com/Senguk520/dsh-multitask），MIT 许可，版权归其贡献者所有。它展示了「一个模式可以是一整个 bundle」，以及用 `cordis.patch.yml`、preset 声明和协调者工具收窄组织 DSH 模式的做法。本包以上游公开文档与实现为设计参照，心怀感谢。

Black Pig 自身亦以 MIT 许可发布，详见 [LICENSE](LICENSE)。上游 MIT 与版权声明归其贡献者；本包不捆绑、不依赖 `dsh-multitask`。
