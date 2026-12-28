关键词：B 步骤交接文档，把 desktop profile 从旧内联包换到，start=728 end=1141 count=414，基准值（2026-11-04 01:0x 实测）
场景：要复盘或重做「把 desktop profile 从旧内联包换到 dsh-blackpig-mode」那次五步替换（2026-11-04 实测）时。
结论：五步替换按本文执行完毕、可完整回滚；本文属**一次性操作记录**（记录区），不作现行做法——现行黑猪装包 / 复验去搜黑猪模式与插件补丁主题。
> 2026-11-26 由「黑猪模式发布」目录移入记录区（一次性五步操作记录）。

# B 步骤交接文档：把 desktop profile 从旧内联包换到 `dsh-blackpig-mode`

> 本文所有结论都带 `文件:行号` 或命令输出。路径以本机为准（`$env:USERPROFILE = C:\Users\Administrator`）。
> 本文只描述操作，不代替判断：**任何一步的实测值与本文基准值不一致，就停下来。**

---

## 1. 一句话说清这份文档干什么

**这是给「非黑猪模式会话」用的操作手册。**

谁读：要在 `desktop` profile 上执行 B 步骤（删掉 `cordis.patch.yml` 里旧的 `preset-blackpigmodel` 声明块、移除旧包 `dsh-blackpig-model`、装新包 `dsh-blackpig-mode`）的那个 agent。

什么情况下读：用户说「做 B 步骤 / 换黑猪模式新包 / 把黑猪模式改成插件包」时。

读完能做什么：在**另一个模式（例如 `standard`）的会话**里，按第 4 节五步完成替换，按第 5 节能完整回滚。

**为什么不能在黑猪模式会话里做**：B 步骤要删掉的正是黑猪模式自己依赖的那块声明（人格、`file-info`、`blackpig-roster`、`guard`、`subtalk` 全挂在里面，见 `cordis.patch.yml:729-1141`）。块一被摘掉，正在跑的会话可能当场失去 `file_info` 与 `subagent_preset` —— 那时连「派个工人去回滚」都做不到。所以：**换到 `standard`（或任何非 `blackpigmodel`）模式的会话里做**，并且先确认没有别的会话正在改这个文件（见 6.2）。

---

## 2. 当前状态（必须先实测核对再动手）

在 `desktop` profile 目录上跑下面几条，把实测值与基准值逐项对照。

```powershell
$d = 'C:\Users\Administrator\.dsh\profiles\desktop'
$p = Join-Path $d 'cordis.patch.yml'
$j = Join-Path $d 'package.json'
$t = 'C:\Users\Administrator\Desktop\dsh-blackpig-mode-1.0.0.tgz'

# 1) cordis.patch.yml：字节 / 行数 / SHA256 / mtime
"bytes=$((Get-Item $p).Length)"
"lines=$(([IO.File]::ReadAllLines($p,[Text.Encoding]::UTF8)).Count)"
"sha=$((Get-FileHash $p -Algorithm SHA256).Hash)"
"mtime=$((Get-Item $p).LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'))"

# 2) package.json：字节 / SHA256
"pkg_bytes=$((Get-Item $j).Length)"
"pkg_sha=$((Get-FileHash $j -Algorithm SHA256).Hash)"

# 3) 桌面 tgz：字节 / SHA256 / 条目数
"tgz_bytes=$((Get-Item $t).Length)"
"tgz_sha=$((Get-FileHash $t -Algorithm SHA256).Hash)"
"tgz_entries=$(@(tar -tzf $t).Count)"
```

**基准值（2026-11-04 01:0x 实测）：**

| 对象 | 基准值 | 备注 |
|---|---|---|
| `cordis.patch.yml` 字节 | **64,299** | 无 BOM、纯 LF、末尾有换行 |
| 行数 | **1,146** | 用 `[IO.File]::ReadAllLines` 或 node `split('\n')` 数；**不要**用 `Get-Content \| Measure-Object -Line`（它给 1,104，空行不计） |
| SHA256 | `24D5EBD1987DA2DF2EA5B03E533458C58B47C7FD6FFFD2FA60AF75B81CA8E460` | |
| mtime | `2026-11-03 23:58:30` | |
| `package.json` 字节 | **1,128** | |
| `package.json` SHA256 | `DA47CEDAB689F043DCC6EA5C09FCADD0876B279D8E762AA2A17AD1B3B0298B8D` | 38 行，末尾**无**换行 |
| 桌面 tgz 字节 | **133,458** | |
| 桌面 tgz SHA256 | `0287C4575915FA99D47A5D6F60681915EA745D7A0570E12377AA0FD097FF3EED` | |
| tgz 条目数 | **11** | `package/LICENSE … package/cordis.patch.yml` |

**要删的块（基准）：`cordis.patch.yml` L728–L1141，共 414 行**

- `L728` = `- insert:`（缩进 0），`L729` = `    - id: preset-blackpigmodel`
- `L1141` = `              interruptBeforeSend: true`（块内最后一行）
- `L1142` = `- id: subagent` ← **属下一项，绝不能删**（`L1142-L1146` 是 `@deepseek-ai/dsh-subagent` 的 `maxActiveSubagents/maxDepth`）

**同块内的锚点（基准）：**

- `keep:` 在 **L1066**，其成员 `- subagent_preset` 在 **L1067**（该表本部署只剩这一项）
- `extraDeny:` 在 **L1096**，成员 `- subagent` / `- subagent_fork` 在 **L1097–L1098**
- 块内 `dsh-blackpig-model/...` 子路径引用共 5 处：L861、L1002、L1042、L1101、L1138

**用 `check.ps1` 交叉核对（只读，抄到 `%TEMP%` 再跑，不要原地跑仓库里的 .ps1）：**

```powershell
$chk = Join-Path $env:TEMP 'bp-check.ps1'
Copy-Item 'C:\Users\Administrator\dsh-blackpig-mode\check.ps1' $chk -Force
powershell -NoProfile -ExecutionPolicy Bypass -File $chk -Profile desktop
```

基准输出（`check.ps1` 第 3 项）：

```
[FAIL] 3/7 preset 冲突 — cordis.patch.yml 已有 blackpigmodel 声明，共 2 处，行号: 729, 732
            命中: 729(preset-blackpigmodel)  732(blackpigmodel)
            第 729 行: - id: preset-blackpigmodel   所属 insert 块起点: 第 728 行
            第 732 行: id: blackpigmodel            所属 insert 块起点: 第 728 行
```

完整基准：`exit code: 1`，`FAIL 1 / WARN 2`（3/7 FAIL；4/7 WARN 已含 `dsh-blackpig-model`；5/7 WARN 旧名残留目录）。**任何一项与上表不符 → 停，不要继续。**

---

## 3. 为什么必须换到非黑猪模式会话（风险说明）

**机制（已读源码）：**

1. `dsh plugin add` 最后会写 profile 的 `package.json`，并把新包名追加进 `dsh.profile.bundles`
   （`@deepseek-ai/dsh-plugin-manager` 的 `reconcile()`，`lib/types/operations.js:95-122`，调用点在 `operations.js:559`）。
2. `dsh-hmr` 监视两个东西：profile 的 `cordis.patch.yml` 与 `package.json`。
   源码**不在**磁盘上的 `dsh-hmr\lib\` 目录里，而在
   `C:\Users\Administrator\AppData\Local\Programs\DeepSeek Harness\resources\app.asar` 内
   `dsh/node_modules/@deepseek-ai/dsh-hmr/lib/index.js`（1,466 行，60,934 B）—— 本节后续引用简写为
   `dsh-hmr/lib/index.js`。其中 `:849` 定义 `manifestPath = join(profile.dir, "package.json")`；
   `L872` 监 patch 文件、`L873` 监 manifest。
3. 任一变化 → `refresh()`（`dsh-hmr/lib/index.js:853-870`）→ `this.reconcileProfile()`（`L865`）
   → `recomposeProfile(...)`（`dsh-hmr/lib/index.js:1359`）→ 停掉并替换已加载的模块/条目、重新发布配置。
   manifest 那一路还有短路：`dsh.profile.bundles` 没变就直接 return（`L855`），所以**只改 patch 也会触发**（`L872` 的 `refresh(false)` 不短路）。

**为什么这在本例里危险**：要摘掉的 L728–L1141 这一个 `- insert:` 块里挂着
`persona`（`L737`）、`file-info`（`L860`）、`tool-fs`/`tool-fs-search`/`tool-jobs`（`L864`/`L866`/`L870`）、
`blackpig-roster`（`L1001`）、`blackpig-guard`（`L1041`，`keep:`/`extraDeny:` 都在它下面，L1066/L1096）、
`member-persona`（`L1100`）、`blackpig-subtalk`（`L1137`）。
块被摘掉时，若当前会话正跑在这个 preset 上，**可能当场失去 `file_info` 与 `subagent_preset`**；
没了 `subagent_preset` 就派不出工人，也就没有「派个工人去回滚」这条退路。

**另一面（如实写）**：也有说法称「已经开着的会话和它们的子会话会保留自己启动时那份插件 revision」
（包内 README 的相关说明，转述源码行为）。源码里确实有支撑：preset 的 generation 带 `users` 引用计数， 〔2026-12-01 改·引用〕
`collect()` 在 `users !== 0` 时直接返回、不 dispose
（`@deepseek-ai/dsh-agent-preset-registry/lib/index.js:545-548`，计数在 `L650/L662/L673`）。
**但这一点我没有实测**（没有在真实黑猪会话里做删除试验）。

**结论**：换到非黑猪模式会话更稳，但这不是「绝对会炸、必须逃跑」级别的危险。真正不能省的是第 5 节的四样回滚材料。

---

## 4. 执行步骤（五步）

> 全程在 `standard` 模式会话、且确认无并发写入（6.2）后执行。
> 时间戳统一：`$ts = Get-Date -Format 'yyyyMMdd-HHmmss'`。

### 步骤 1 备份 + 存块

```powershell
$ts = Get-Date -Format 'yyyyMMdd-HHmmss'
$d  = 'C:\Users\Administrator\.dsh\profiles\desktop'
$p  = Join-Path $d 'cordis.patch.yml'
$j  = Join-Path $d 'package.json'

Copy-Item $p "$p.bak-B-$ts" -Force
Copy-Item $j "$j.bak-B-$ts" -Force
"bak_patch=$((Get-Item "$p.bak-B-$ts").Length)  bak_pkg=$((Get-Item "$j.bak-B-$ts").Length)"
# 期望：bak_patch=64299   bak_pkg=1128
```

存块并算 SHA（按**实测**边界取，不照抄行号）：

```powershell
# 把下面存成 %TEMP%\bp-boundary.cjs，用 node 跑；输出 start/end/count
$s = Join-Path $env:TEMP 'bp-boundary.cjs'
@'
const fs=require('fs');
const p=process.argv[2];
const lines=fs.readFileSync(p,'utf8').split('\n');
if(lines[lines.length-1]==='')lines.pop();
const hit=lines.findIndex(l=>/^\s*-\s*id:\s*preset-blackpigmodel\s*$/.test(l));
if(hit<0){console.log('NO_PRESET');process.exit(2);}
let start=-1;
for(let j=hit;j>=0;j--){ if(/^- insert:\s*$/.test(lines[j])){ start=j; break; } }
let end=lines.length-1;
for(let j=hit+1;j<lines.length;j++){ if(/^[^\s#]/.test(lines[j])){ end=j-1; break; } }
console.log('start='+(start+1)+' end='+(end+1)+' count='+(end-start+1));
console.log('startText='+JSON.stringify(lines[start]));
console.log('endText='+JSON.stringify(lines[end]));
console.log('nextText='+JSON.stringify(lines[end+1]));
fs.writeFileSync(process.env.TEMP+'\\bp-block-L728-1141.txt',lines.slice(start,end+1).join('\n')+'\n','utf8');
'@ | Set-Content -LiteralPath $s -Encoding UTF8   # 注意：用 node 跑，不要用 .ps1

& 'C:\Program Files\nodejs\node.exe' $s $p
# 期望输出（基准）：
# start=728 end=1141 count=414
# startText="- insert:"
# endText="              interruptBeforeSend: true"
# nextText="- id: subagent"
```

核对块文件：

```powershell
$b = Join-Path $env:TEMP 'bp-block-L728-1141.txt'
"bytes=$((Get-Item $b).Length)"
"sha=$((Get-FileHash $b -Algorithm SHA256).Hash)"
# 期望：bytes=36762
#       sha=F4D3B6F4C431B691781573CAC4ED58C19C8F934ABEC7E42A9A474C94314CED64
#       （= 414 行原文 + 末尾一个 LF；若去掉末尾换行，则是 939E18D6…EABC2F）
```

**必做**：把 `startText/endText/nextText` 三行肉眼确认一遍 ——
`- insert:` 在 L728、块尾是 `interruptBeforeSend: true`（缩进 14）、下一行是顶格 `- id: subagent`。
**任一不符就停**（说明有别的会话改过这个文件）。

### 步骤 2 删块（414 行）

```powershell
$ps = Join-Path $env:TEMP 'bp-delete-block.cjs'
@'
const fs=require('fs');
const p=process.argv[2];
const lines=fs.readFileSync(p,'utf8').split('\n');
if(lines[lines.length-1]==='')lines.pop();
const hit=lines.findIndex(l=>/^\s*-\s*id:\s*preset-blackpigmodel\s*$/.test(l));
if(hit<0){console.log('NO_PRESET');process.exit(2);}
let start=-1;
for(let j=hit;j>=0;j--){ if(/^- insert:\s*$/.test(lines[j])){ start=j; break; } }
let end=lines.length-1;
for(let j=hit+1;j<lines.length;j++){ if(/^[^\s#]/.test(lines[j])){ end=j-1; break; } }
const kept=lines.slice(0,start).concat(lines.slice(end+1));
fs.writeFileSync(p,kept.join('\n')+'\n','utf8');
console.log('removed='+(end-start+1)+' newLines='+kept.length);
'@ | Set-Content -LiteralPath $ps -Encoding UTF8

& 'C:\Program Files\nodejs\node.exe' $ps $p
# 期望：removed=414 newLines=732
"after_bytes=$((Get-Item $p).Length)"
"after_sha=$((Get-FileHash $p -Algorithm SHA256).Hash)"
# 期望（仅在删前 SHA 仍为 24D5EB… 时成立）：
# after_bytes=27537  after_sha=97AE868E7CA971EA146107DFC12C5625E79D31E57245C963CDD1CDAE0A29DF04
```

验证（三条都要过）：

```powershell
$L = [IO.File]::ReadAllLines($p,[Text.Encoding]::UTF8)
"preset-blackpigmodel=$((($L | ? {$_ -match 'preset-blackpigmodel'}).Count))"   # 期望 0
"blackpigmodel=$((($L | ? {$_ -match 'blackpigmodel'}).Count))"                # 期望 1，且只剩 L477 的 selectedDefault
"preset-blender-worker=$((($L | ? {$_ -match 'preset-blender-worker'}).Count))" # 期望 2（删前也是 2）
"preset-video-reviewer=$((($L | ? {$_ -match 'preset-video-reviewer'}).Count))" # 期望 2
"preset-davinci-editor=$((($L | ? {$_ -match 'preset-davinci-editor'}).Count))" # 期望 1
```

〔2026-12-24 改·事实：上述期望计数是 2026-11 交接时点的 profile 文本（当时 preset 声明还在 profile）；2026-12-24 17:57 起 4 个 preset 已随 `@tianmingtianming/*` 模式包声明、profile 无 inline preset，别再把这段计数当现行判据。〕

⚠️ **基准与一句口号的差异（实测）**：`blackpigmodel` 删后**不是 0 次，而是 1 次** ——
`cordis.patch.yml:477` 的 `selectedDefault: blackpigmodel` 在块外（L477 < L728），删块不会碰它，**也不该碰**。
`check.ps1` 的第 3 项仍会报「没有声明」，因为它的正则要求行首是 `id:`（`check.ps1:83-88`），`selectedDefault:` 不匹配。
所以正确口径是：**`preset-blackpigmodel` = 0 次；`blackpigmodel` = 1 次（L477，保留）。**

YAML 必须能解析（js-yaml 4.3.2 + `!!js` schema）：

```powershell
$y = Join-Path $env:TEMP 'bp-yaml-check.cjs'
@'
const fs=require('fs');
const YAML=require('C:/Users/Administrator/AppData/Roaming/npm/node_modules/davinci-resolve-mcp/node_modules/js-yaml');
const jsType=new YAML.Type('tag:yaml.org,2002:js',{kind:'scalar',construct:d=>d});
const schema=YAML.DEFAULT_SCHEMA.extend([jsType]);
try{
  const doc=YAML.load(fs.readFileSync(process.argv[2],'utf8'),{schema});
  console.log('PARSE=OK entries='+(Array.isArray(doc)?doc.length:'not-array'));
}catch(e){
  console.log('PARSE=FAIL '+(e.reason||e.message));
  process.exitCode=1;
}
'@ | Set-Content -LiteralPath $y -Encoding UTF8

& 'C:\Program Files\nodejs\node.exe' $y $p
# 期望：PARSE=OK entries=23      （删前是 entries=24）
```

**`PARSE=FAIL` 立即还原**：

```powershell
Copy-Item "$p.bak-B-$ts" $p -Force
```

### 步骤 3 移除旧包 `dsh-blackpig-model`

先备份仍在（`package.json.bak-B-$ts` 已存）。改两处，注意**尾逗号**：

- `package.json:16` 是 `dependencies` 的最后一项（带 `"dsh-blackpig-model": "file:…"`），删它要同时去掉 `package.json:15` 行尾的逗号；
- `package.json:34` 是 `bundles` 的最后一项，删它要同时去掉 `package.json:33` 行尾的逗号。

```powershell
$fix = Join-Path $env:TEMP 'bp-pkg-fix.cjs'
@'
const fs=require('fs');
const p=process.argv[2];
const L=fs.readFileSync(p,'utf8').split('\n');
const b=L.findIndex(l=>/^\s*"dsh-blackpig-model"\s*$/.test(l));
const d=L.findIndex(l=>l.includes('"dsh-blackpig-model": "file:'));
if(b<0||d<0){console.log('NOT_FOUND b='+b+' d='+d);process.exit(2);}
const out=L.slice();
out.splice(b,1); out[b-1]=out[b-1].replace(/,\s*$/,'');   // 先删后面的 bundle 项
out.splice(d,1); out[d-1]=out[d-1].replace(/,\s*$/,'');   // 再删前面的 dep 项
const txt=out.join('\n');
JSON.parse(txt);                                          // 不合法就抛，不落盘
fs.writeFileSync(p,txt,'utf8');
console.log('ok lines='+out.length);
'@ | Set-Content -LiteralPath $fix -Encoding UTF8

& 'C:\Program Files\nodejs\node.exe' $fix $j
# 期望：ok lines=36
"pkg_bytes=$((Get-Item $j).Length)  pkg_sha=$((Get-FileHash $j -Algorithm SHA256).Hash)"
# 期望：pkg_bytes=987
#       pkg_sha=63E38B4C8EC5C27F04186E7A8A3D3EA0D905333A7F15F5F5A9F6C244FC932119
# 校验：dependencies 11 项，dsh.profile.bundles 13 项
node -e "const j=require(process.argv[1]);console.log(Object.keys(j.dependencies).length,j.dsh.profile.bundles.length)" "$j"
```

把旧包**移走**（不要直删）：

```powershell
$old = Join-Path $d 'node_modules\dsh-blackpig-model'
$dst = Join-Path $env:TEMP 'bp-old-model-pkg'
if (Test-Path $dst) { throw "目标已存在，先确认：$dst" }
New-Item -ItemType Directory -Path (Split-Path $dst) -Force | Out-Null
Move-Item -LiteralPath $old -Destination $dst
"moved_files=$((Get-ChildItem $dst -File).Count) bytes=$(($(Get-ChildItem $dst -File) | Measure-Object Length -Sum).Sum)"
# 期望：moved_files=7  bytes=269814
Test-Path $old   # 期望 False
```

### 步骤 4 装新包

```powershell
& 'C:\Users\Administrator\AppData\Local\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd' `
  plugin --profile desktop add 'C:\Users\Administrator\Desktop\dsh-blackpig-mode-1.0.0.tgz'
"exit=$LASTEXITCODE"   # 期望 0
```

（`dsh.cmd` 存在且 `dsh plugin --help` 正常：`--profile <name>` 是必填项，参数原样转给 pnpm。）

装后逐个字节核对 11 个文件：

```powershell
$m = Join-Path $d 'node_modules\dsh-blackpig-mode'
$expect = [ordered]@{
  'LICENSE'=1073; 'package.json'=727; 'README.md'=23586; 'blackpig-roster.mjs'=74754
  'file-info.mjs'=25863; 'guard-v10.mjs'=121315; 'member-persona.mjs'=15054
  'subtalk.mjs'=35140; 'check.ps1'=13564; 'verify.ps1'=22982; 'cordis.patch.yml'=36180
}
$bad = 0
foreach ($k in $expect.Keys) {
  $f = Join-Path $m $k
  if (-not (Test-Path $f)) { "MISSING $k"; $bad++; continue }
  $len = (Get-Item $f).Length
  if ($len -ne $expect[$k]) { "WARN $k $len != $($expect[$k])"; $bad++ } else { "OK   $k $len" }
}
"files=$((Get-ChildItem $m -File).Count) bad=$bad"   # 期望 files=11 bad=0
```

**注意 README 是 23,586（不是 23,047）** —— 改过两轮，2026-11-04 00:45 那一版为准（tgz 内实测 23,586）。
`verify.ps1` 内置表里 README.md 仍写着 20582，但那三个文件在 `skipSizeCheck` 里
（`verify.ps1:95`、`verify.ps1:107`），只会打印 `[SKIP]`，不会报 WARN。
**这是脚本自身的记录滞后，不是装坏了、也不是版本不符**——不要因此去改 README 或重打包装，`[SKIP]` 出现即属正常。
`check.ps1` / `verify.ps1` 同样不参与字节校验（`.gitattributes:6` 规定 `*.ps1 eol=crlf`）。

### 步骤 5 验证

```powershell
$v = Join-Path $env:TEMP 'bp-verify.ps1'
Copy-Item (Join-Path $d 'node_modules\dsh-blackpig-mode\verify.ps1') $v -Force
powershell -NoProfile -ExecutionPolicy Bypass -File $v -Profile desktop
"verify_exit=$LASTEXITCODE"
```

要贴完整输出 + 退出码。期望：1/5 包落盘 OK（11 个文件字节全对）；2/5 登记 OK；
3/5 无旧声明 OK；4/5 `dsh --dump-config` 被 Electron 独占，脚本自动改用 `%TEMP%` 影子 profile 复核，
应报 `PARSE=OK` 级结果（`命中 preset-blackpigmodel x1`）；总退出码 **0**。
若 4/5 降级成 WARN（影子 profile 建不起来），那是环境问题，按脚本提示人工在 UI 里看模式选择。

```powershell
$chk2 = Join-Path $env:TEMP 'bp-check2.ps1'
Copy-Item (Join-Path $d 'node_modules\dsh-blackpig-mode\check.ps1') $chk2 -Force
powershell -NoProfile -ExecutionPolicy Bypass -File $chk2 -Profile desktop
"check_exit=$LASTEXITCODE"
```

**装后 `check.ps1` 预期返回 exit 1，这是设计行为，不是故障，别去「清理」。**
原因：第 4 项在 `dependencies` / `bundles` 里看到 `dsh-blackpig-mode` 就报 WARN
（`check.ps1:230-236`，原文「已装过属正常情况；升级/重装直接重跑 dsh plugin add 覆盖即可，
不要删包、不要手改上面这两处声明」），而任何 WARN 都把结论压成 `NEEDS-CLEANUP` 并 `exit 1`
（`check.ps1:293-295`、`check.ps1:313`）。第 3 项此时应当是 `[OK]`。

---

## 5. 回滚手册

**四样材料，缺一不可：**

| # | 路径 | 内容 |
|---|---|---|
| 1 | `C:\Users\Administrator\.dsh\profiles\desktop\cordis.patch.yml.bak-B-<时间戳>` | 删块前的整份 patch（64,299 B / `24D5EB…`） |
| 2 | `C:\Users\Administrator\.dsh\profiles\desktop\package.json.bak-B-<时间戳>` | 改包前的 package.json（1,128 B / `DA47CED…`） |
| 3 | `%TEMP%\bp-block-L728-1141.txt` | 被删块的原文（36,762 B / `F4D3B6F4…`），可取回单块 |
| 4 | `%TEMP%\bp-old-model-pkg\` | 旧包目录（7 个文件 / 269,814 B） |

回滚命令：

```powershell
$ts = '<你第 1 步记下的时间戳>'
$d  = 'C:\Users\Administrator\.dsh\profiles\desktop'
$p  = Join-Path $d 'cordis.patch.yml'
$j  = Join-Path $d 'package.json'

# ① 先把新包移走（否则新旧两套共存，两个 bundle 都声明 blackpigmodel → Duplicate agent preset）
$new = Join-Path $d 'node_modules\dsh-blackpig-mode'
if (Test-Path $new) { Move-Item -LiteralPath $new -Destination (Join-Path $env:TEMP "bp-new-mode-moved-$ts") }
Test-Path $new    # 期望 False

# ② 还原两份配置
Copy-Item "$p.bak-B-$ts" $p -Force
Copy-Item "$j.bak-B-$ts" $j -Force

# ③ 把旧包搬回原位
Move-Item -LiteralPath (Join-Path $env:TEMP 'bp-old-model-pkg') -Destination (Join-Path $d 'node_modules\dsh-blackpig-model')

# ④ 验收
"patch_bytes=$((Get-Item $p).Length) patch_sha=$((Get-FileHash $p -Algorithm SHA256).Hash)"
"pkg_bytes=$((Get-Item $j).Length)   pkg_sha=$((Get-FileHash $j -Algorithm SHA256).Hash)"
# 期望恢复：patch_bytes=64299  patch_sha=24D5EBD1987DA2DF2EA5B03E533458C58B47C7FD6FFFD2FA60AF75B81CA8E460
#           pkg_bytes=1128    pkg_sha=DA47CEDAB689F043DCC6EA5C09FCADD0876B279D8E762AA2A17AD1B3B0298B8D
```

**必须提醒的一点**：`pnpm-lock.yaml`（现 95,694 B，其中 6 处提到 `dsh-blackpig-model`：L23-25、L536-537、L1816）
已经被 `plugin add` 改写过，上述回滚**不会**还原它。还原后要么跑一次
`dsh plugin --profile desktop install`，要么接受 lockfile 与 `package.json` 短暂不一致。
回滚后建议再跑一次 `check.ps1`：期望 3/7 `[OK]`、4/7 WARN、5/7 INFO（旧包回来了）。

---

## 6. 已知的坑

**6.1 行号会漂，动手前必须重新实测边界。**
今晚 23:58:30 实测：`keep:` 从 L1064 漂到 **L1066**（成员行 L1065 → **L1067**），`extraDeny:` 从 L1094 到 **L1096**，
整块顺移 2 行。原因是另一个会话往 `davinci-mcp` 的 `env:` 里加了两行：
`cordis.patch.yml:707` 的 `DAVINCI_RESOLVE_BRIDGE_CONFIG` 与 `cordis.patch.yml:708` 的 `DAVINCI_RESOLVE_BRIDGE`。
（旁证：23:18 的备份 `cordis.patch.yml.bak-port-20261103-232635` 里 `keep:` 在 L1062，1,159 行 / 63,240 B。）
**所以：不能照抄本文的 L728/L1141/1066/1096；用第 4 步 `bp-boundary.cjs` 现场取边界并核对三行上下文。**

**6.2 多会话并行改同一 profile。**
那两行的写入来自工作区 `C:\Users\Administrator\Documents\deepseek-harness\default-workspace` 下的会话
`3f9578fd-ac56-4ce2-9267-43135ed05a63`：`seq=132/133`（`assistant/message` + `tool/call`）是一次 `edit`，
`arguments` 的 `file_path` 指向 `...\profiles\desktop\cordis.patch.yml`，模型 `glm-5.3-flash`，
时间 `2026-11-03T15:58:30.655Z`（= 本地 23:58:30，与文件 mtime 逐秒吻合）。
（同会话 `seq=128` 那次 `edit` 失败：`Error: invalid escalation: justification is only valid together with sandbox_permissions`，
所以真正的写入只有一次。）
**做 B 之前：确认没有别的会话在跑，尤其是 default-workspace 那个工作区的子会话。**

**6.3 `npm pack` 会把备份打进包。**
源目录 `C:\Users\Administrator\dsh-blackpig-mode` 若存在 `README*.bak*`，打出来就是 12 条目。
现在桌面这份 tgz 是 11 条目（`tar -tzf` 实测：LICENSE / package.json / README.md / blackpig-roster.mjs /
file-info.mjs / guard-v10.mjs / member-persona.mjs / subtalk.mjs / check.ps1 / verify.ps1 / cordis.patch.yml）。
打包前把 `*.bak*` 移出源目录。**这一条我没实测**（本任务禁止跑 `npm pack`），只有现有 tgz 的条目清单作旁证。

**6.4 桌面 profile 被 Electron 独占。**
`dsh --profile desktop --dump-config` 会被硬拒，实测输出：
`error: profile "desktop" is managed exclusively by the Electron application`，`exit=1`
（跑完 `package.json` 与 `cordis.patch.yml` 的 SHA 均未变，确认这条命令没有副作用）。
`verify.ps1` 会自己在 `%TEMP%` 建影子 profile 绕过：复制 `package.json` + `cordis.patch.yml`，
`node_modules` 用 `mklink /J` 目录联接指回真 profile，跑完删掉（`verify.ps1:283-296`、`L342-361`）。

**6.5 两个包名只差一个字母，是两个不同的包。**
`node_modules\dsh-blackpig-model`（带 l）= 旧的内联版依赖，7 个文件、269,814 B，
它的 `cordis.patch.yml` 只有 3 字节内容 `[]`，模块路径写成 `dsh-blackpig-model/file-info.mjs`（5 处引用）。
`node_modules\dsh-blackpig-mode`（无 l）= 新包，11 个文件，模块路径 `dsh-blackpig-mode/...`。
`check.ps1` 把前者报为「旧名残留目录」（`check.ps1:144`、`check.ps1:253-256`），处置是删掉它。

**6.6（实测补充）在这个 `%TEMP%` 里写 node 脚本必须用 `.cjs`。**
`%TEMP%\package.json` 里 `"type": "module"`，`bp-xxx.js` 会被当 ESM，`require` 直接报
`ReferenceError: require is not defined in ES module scope`。本文所有脚本都用 `.cjs`。
另外 node 不在 DSH 的 runtime 目录下，实际是 `C:\Program Files\nodejs\node.exe`（v24.21.0）。

**6.7（实测补充）`selectedDefault: blackpigmodel` 会留在 L477。**
删块后 `blackpigmodel` 仍被引用 1 次（`cordis.patch.yml:477`），
`.capability-scope.json` 里也有两个工作区记着这个 preset（`L5`、`L1567`，值 `"preset": "blackpigmodel"`）。
装上新包后这个名字由新包提供，所以最终一致；但**步骤 2 到步骤 4 之间有一个短暂窗口**，
默认 preset 指向一个暂时不存在的 id。这个窗口的影响我**没有实测**（源码里 `capability-scope` 的
切换失败会打 warn 而不是抛错：`src/index.mjs:804-807`），因此两条建议：这个窗口尽量短；不要把 L477 删掉。

---

## 7. 做完之后

1. **重启 DSH 才能看到新模式**（稳妥做法）。理论上 HMR 会自动重组，但重启最省事；
   `verify.ps1` 末尾也写着「下一步: 重启 DSH 后新建会话，preset 里应能看到「黑猪模式」。」
2. 重启后**开一个新会话**，在模式选择里确认有「黑猪模式」（`id: blackpigmodel`，`order: 6`）。
   若没有：回到步骤 5 的两份脚本输出，看 4/5 与 2/5。
3. 在那个黑猪模式会话里**试调一次 `mnemon_*` 工具**（例如 `mnemon_recall`）——大脑没有这些工具，
   调用应被 guard 拒绝 / 不在工具面上。
   依据：`guard-v10.mjs` 在**大脑自己的 agent scope** 上装 `tools.restrict({ deny })`（`guard-v10.mjs:11`、
   `L33`、`L985`），`DEFAULT_KEEP` 在 `L113`；本部署的 `keep:` 只放行了 `subagent_preset`
   （`cordis.patch.yml:1066-1067`），没有替记忆插件补名字。
   注意这是**已知噪音**：包内 README 的相关说明写明记忆协议仍会被宿主无条件注入到系统提示里， 〔2026-12-01 改·引用〕
   所以大脑会「看到提示却调不到工具」——这是设计内的，不是装坏了。真要查历史/写记忆，派子代理去做。

---

## 附：本次实测环境

- DSH 桌面：`C:\Users\Administrator\AppData\Local\Programs\DeepSeek Harness\`（runtime 版本见 `runtime\primary-runtime\runtime.json`：`"desktopVersion": "0.2.1-rc.5"`，node `24.21.0`，pnpm `11.28.5`）
- CLI：`resources\runtime\cli\bin\dsh.cmd`（243 B）
- `dsh-hmr` 源码在 `app.asar` 内（`dsh/node_modules/@deepseek-ai/dsh-hmr/lib/index.js`，1,466 行，60,934 B），不在磁盘目录下，需从 asar 读
- js-yaml 4.3.2 有两份：asar 内 `dsh/node_modules/js-yaml`（不可 require），磁盘上可用的一份在
  `C:\Users\Administrator\AppData\Roaming\npm\node_modules\davinci-resolve-mcp\node_modules\js-yaml`
