# e2e 清单 — dsh-blackpig-mode v1.0.10 **r6**（重启后验）

基线：tgz **223,751 B / `b492de707e88e6b5c9b6885cc7091eb8a80c5339d2d09123000cd20936d9ef83`**；包内 **14 文件 / 0 目录 / 14 条目**；仓库 HEAD `33ff92bfc7f5271184832c2120a156c6b601af62`；`patches`=r6；spec `file:./patches/dsh-blackpig-mode-1.0.10.tgz`；bundles 15。

## 判据

1. `subagent_preset({list:true})` 形态：`Global tool index` → `Skill index` → 8 行模式 `[区间] | s[…]`。
2. **无任何基准残留**：整块里 `preset-caps` / `[snapshot]` / `benchmark` 均 **0**。
3. 已装包 **14 文件**、**无 `index.mjs`**、无 `defaults\` 目录、无 `docs\preset-bench.md`。
4. system 文本 ≈ **10,663 B**；不含 `Current DeepSeek Harness implementation checkout`、不含 `Web GUI`。
5. `file_info` 两用法仍正常（`{paths:[…]}` 元数据 / `{list:true,path:…}` 列目录 / 混用被拒）。
6. `dsh --version` = **0.2.2-rc.5**。

## 重启结果

（等待 watcher 写入）

### watcher result (
2026-11-24 16:39:18
)

- port: 
0
- dsh --version: 
0.2.2-rc.5
- port reachable: 
0
- DeepSeek process: 
True
- verdict: 
FAIL

