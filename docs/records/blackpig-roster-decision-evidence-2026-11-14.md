关键词：blackpig-worker 名册, 直接 delegate 不查详情, 前端 i18n 字典, 否决三实跑
场景：要复核「黑猪名册为什么不靠补描述、为什么必须用工具侧硬判据」的原始论证（44 次真实派发、`detail:true` 实调、前端包实跑）时读本篇。
结论：本篇是**记录区留痕**，只存一次性实测论证，不当作现行判据；现行判据现查《黑猪名册与派活硬判据》的「名册问题：被否决的方案」节。

# 黑猪名册问题：证据来源与「否决三」实跑（迁自原黑猪速查，2026-11-29）

> 迁自《黑猪模式插件（dsh-blackpig-mode）速查》（2026-11-29 体积回压 + 按主题拆分，原文件已不复存在）；原文逐字保留，按「历史原文不改写」体例不动数字与结论。

## 名册问题：证据来源与「否决三」实跑

### 否决三：读 `@deepseek-ai/dsh-client-ui-agent-preset` 前端包硬抄字典/长文
- 实跑（agent-80）证明半通用：短描述层纯读前端包只能拿 4/9、另 5 条在 profile YAML；长文（「模式说明」）只对内置 4 个存在、自定义/新 preset 一律 `undefined`；文本随构建漂移（用户截图与本机 4 处标点差异）。
- 要拿全得重抄 `presetDisplayText` 的 fallback 逻辑 + 跨版本读 asar 内部包，脆且不可发布。


## 依据（证据来源，逐条列）
- 会话审计：agent-65（44 次派发与 HARD-FAIL）
- `detail:true` 实调 + 字段核对：agent-67
- 设置页「模式说明」文字来源 = 前端 i18n 字典、黑猪三条调用拿不到：agent-77
- 实读前端包 + 模拟 `presetDisplayText` 9 个 id + 新 preset：agent-80
- 通用化原则出处：`dsh-blackpig-mode` 包 2026-11-02 通用化审计注释（`cordis.patch.yml` L302-314、`blackpig-roster.mjs` L419-433 / L632-642 / L1445-1452），以及 Mnemon「Blackpigfilm」柜里一条标题为「黑猪模式的根本设计原则（导演原话）」的 insight `faf1f638`（⚠️ 这是**已停用的 mnemon 插件里的 insight 记录、不是本工作区文档**，搜 docs 搜不到属正常；那条 insight 现无本地副本留存）。
- 人格明文：`dsh-blackpig-mode\cordis.patch.yml` `persona.prefix` L76（工具不在面上 → 派子代理）、L94（失败即委派触发器）

