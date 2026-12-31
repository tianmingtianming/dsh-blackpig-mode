#Requires -Version 5.1
<#
.SYNOPSIS
    dsh-blackpig-mode 安装后生效验证（只读为主）

.DESCRIPTION
    装完包后运行（通常无需重启）。核对：包是否落盘且文件完整、profile 是否登记了包、
    是否还残留旧 preset 声明、dsh --dump-config 能否正常合成并含 preset-blackpigmodel。

    字节数默认只作参考、不影响退出码（写死字节对下载者没有意义）；维护者本机要严格
    校验包内文件字节时加 -StrictSizes。

    本脚本不写任何 profile 文件，也不修改 cordis.patch.yml / package.json。
    唯一可能的副作用：若 profile 缺 cordis.yml，`dsh --dump-config` 会自动生成一份
    空壳（正常 profile 本来就有），脚本会先提示这一点。

    已知平台限制：dsh 的 CLI 会硬拒绝 `--profile desktop`（报 "managed exclusively
    by the Electron application"），所以对 desktop 无法直接 dump-config。此时脚本
    会自动改用「影子 profile」：在 %TEMP% 下复制一份 package.json + cordis.patch.yml，
    node_modules 用目录联接指回真 profile（只读），再对这个临时 profile 跑
    dump-config，跑完立刻删除临时目录。真 profile 的 node_modules 不被写入。

.PARAMETER Profile
    目标 profile 名，默认 desktop。路径为 $DSH_HOME\profiles\<名>。

.PARAMETER StrictSizes
    按内置字节表严格判定（不符计 WARN → 影响 exit code）。默认关闭：字节表只打印作参考。
    只在「维护者本机源码自检」时使用；普通安装用户不需要它。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\verify.ps1

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File C:\path\to\verify.ps1 -Profile desktop

.NOTES
    退出码：0 = 可直接使用  1 = 缺件或有冲突  2 = 环境不满足或关键输入不可读（找不到 dsh/profile、package.json 或 patch 读不到/解析失败等），由 -Hard 标记；
    FAIL 与 WARN 都认 -Hard（desktop 被 CLI 独占、影子 profile 不可用这类环境问题亦折算为 2，不折算 1）；标记后会继续跑完剩余检查，最终统一 exit
#>
[CmdletBinding()]
param(
    [string]$Profile = 'desktop',

    # 默认不按字节数判死：写死字节对「从 GitHub 装包的人」毫无意义
    # （版本一升、换行符一口径变化，期望值必然对不上，却会让人以为自己装坏了）。
    # 维护者本机自检需要严格判字节时，显式加 -StrictSizes。
    [switch]$StrictSizes
)

$ErrorActionPreference = 'Stop'

$script:failCount = 0
$script:warnCount = 0
$script:hardStop = $false
$script:verdicts = New-Object System.Collections.ArrayList

function Report {
    param([string]$Tag, [string]$No, [string]$Title, [string]$Detail, [switch]$Hard)
    $label = '[OK]  '
    if ($Tag -eq 'WARN') {
        $label = '[WARN]'
        $script:warnCount++
        # 2026-11-07 修（R14）：WARN 也要能标「无法判断」，与 check.ps1:63 同口径。
        # 带 -Hard 的 WARN = 环境不满足 / 读不到、无法判断 → exit 2（BLOCKED）；
        # 不带 -Hard 的 WARN = 真有残留 / 冲突 → 仍 NEEDS-CLEANUP（exit 1），其它 WARN 语义不变。
        if ($Hard) { $script:hardStop = $true }
    }
    elseif ($Tag -eq 'FAIL') {
        $label = '[FAIL]'
        $script:failCount++
        if ($Hard) { $script:hardStop = $true }
    }
    Write-Output ("{0} {1} {2} — {3}" -f $label, $No, $Title, $Detail)
}

function Get-DshHome {
    if ($env:DSH_HOME) { return $env:DSH_HOME }
    if ($env:USERPROFILE) { return (Join-Path $env:USERPROFILE '.dsh') }
    return (Join-Path $HOME '.dsh')
}

function Find-PresetDeclaration {
    param([string]$Path)
    $found = New-Object System.Collections.ArrayList
    if (-not (Test-Path -LiteralPath $Path)) { return $found }
    # 读取失败（例如被独占打开）不中断整个脚本：只记下原因并返回空集合。
    # 注意 Report 走 Write-Output，不能在本函数内调用（会被返回值吞掉），
    # 统一由调用方报 FAIL/置位，再跳过「无残留」判定，保证结论行照常输出。
    $lines = @()
    try {
        $lines = @(Get-Content -LiteralPath $Path -Encoding UTF8)
    } catch {
        $script:presetReadError = $_.Exception.Message
        return $found
    }
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $raw = $lines[$i]
        $kind = $null
        if ($raw -match '^\s*-\s+id\s*:\s*["'']?preset-blackpigmodel["'']?\s*(?:#.*)?$') {
            $kind = 'preset-blackpigmodel'
        }
        elseif ($raw -match '^\s*-\s+id\s*:\s*["'']?blackpigmodel["'']?\s*(?:#.*)?$') {
            $kind = 'blackpigmodel'
        }
        if (-not $kind) { continue }
        [void]$found.Add([pscustomobject]@{ Line = $i + 1; Text = $raw.Trim(); Kind = $kind })
    }
    return $found
}

# 内置期望值表（字节，UTF-8 口径）—— **参考信息，默认不参与判定**
#
# 为什么要降级（2026-11-08）：本脚本随 npm 包发布，下载者拿到的是自己的副本。
# 写死字节对下载者只有两种结果：要么恰好相同（没提供任何信息），要么不同
# （于是报 WARN → exit 1，让人误以为装坏了）。而版本一升级、换行符口径一变，
# 这张表必然过期。所以默认只打印「实际 / 期望 / 差值」供参考，不参与 exit code；
# 维护者本机要严格校验时加 -StrictSizes。
#
# 同理不要改成 SHA256：换行符口径变化或副本落后一个版本，SHA 一样对不上，
# 脆弱的根因不变，只是换了一种脆弱。
#
# 维护者改完源码、重新打包后，应把这里更新为 `npm pack` 产物里的实测值。
$expected = [ordered]@{
    # 覆盖口径（2027-01-01 对齐 1.2.39）：package.json 的 files[] 共 30 项（含 blackpig-capabilities.mjs），
    # **全部**在这张表里；表内共 31 项（files[] 30 + package.json）。
    # 其中 README / CHANGELOG / cordis.patch.yml / check.ps1 / verify.ps1 / blackpig-ctx-reminder.mjs
    # 同时列在下面的 $skipSizeCheck（允许编辑，字节值只作参考）。表里另有 package.json 自己
    # （不在 files[] 里，但 npm 总会打包，也要能核到）。⇒ 包目录里不该再出现「非清单文件」。
    'cordis.patch.yml'    = 55904  # 2027-01-01 实测（1.2.39：persona 8,952 字符/10 段；brief/OUT 复述改为引用 start_task schema；skipSizeCheck）
    'blackpig-subagent-model.mjs' = 58268  # 2026-12-31 实测（1.2.36：priceScore 0-100（0=免费/无成本）/FORMAT_VERSION=4，读 v1-v4，v3 剥离旧 price；set-selection 文案含 notes/priceScore）
    'client.js'           = 131670  # 2026-12-31 实测（1.2.36：模型池价格分 0-100（0=免费/无成本）输入/回填/整批校验与行内错误）
    'guard-v10.mjs'       = 228391  # 2027-01-01 实测（1.2.39 修复：校验错 snippet 抽 `- [<code>] <具体错误>` 正文）
    'blackpig-roster.mjs' = 300705  # 2027-01-01 实测（1.2.39：briefRefusal/input-paths-unparseable 统一 OUT 三选一 + REPORT LIMIT）
    'tool-first-match.mjs' =   12143  # 2026-12-30 实测（q143 / 1.2.24：名册自动注入口径 nextAction）
    'blackpig-retention.mjs' = 5243  # 2026-11-29 新增：三处留存参数 RETAIN 唯一出处 + bootSweep 启动清理
    'blackpig-missions.mjs' = 58848  # 2026-12-30 实测（q55 / 1.2.17：parent 读白名单 + recordDispatch 写入/沿用）
    'blackpig-effort-ceiling.mjs' = 11469  # 2026-12-21 实测（1.2.2 新增纯叶子：子代理思考强度硬上限唯一判据 judgeEffortCeiling；无 apply/无 IO）
    'blackpig-worklog.mjs' = 34617  # 2026-12-30 实测（1.2.31：非黑猪树隔离守卫）
    'blackpig-ctx-reminder.mjs' =  32501  # 2026-12-31 实测（1.2.35：CONTEXT-STATE 缩句；skipSizeCheck）
    'blackpig-task-occupancy.mjs' = 3079  # 2026-12-26 实测（1.2.9：终态/截止语义适配；字节以本表为准）
    'blackpig-task-list.mjs' = 216363  # 2027-01-01 实测（1.2.39 修复：register/reactivate 不清累计 total、零计数清理、schema trim 口径）
    'blackpig-budget.mjs' = 53711  # 2027-01-01 实测（1.2.39：契约/Wake 去重句）
    'blackpig-coverage-gate.mjs' = 14583  # 2026-12-31 实测（1.2.32：missing 提示补 requirement 与三入口）
    'blackpig-msg-ack.mjs' =  37621  # 2026-12-31 实测（1.2.35：无改动，legend 恢复原样）
    'blackpig-crash-reconcile.mjs' = 60037  # 2026-12-27 实测（1.2.11：崩溃通知文案精简）
    'blackpig-file-guard.mjs' = 227665  # 2026-12-31 实测（1.2.35：shell 开场提示缩句）
    'blackpig-read-command.mjs' =  41293  # 2026-12-18 q20 实测（保守只读 shell 分类器，纯静态解析、无文件系统访问；外部 CMD/查看器/启动例外回原登记；嵌套 shell 先判；新增模块；字节以本表为准）
    'blackpig-watchdog.mjs'   = 151059  # 2026-12-31 实测（[CTX-HIGH] text 复查黑猪树 + 切模式注销）
    'subtalk.mjs'         = 88519  # 2027-01-01 实测（1.2.39 修复：budget_add 描述补 Top up in one batch 句）
    'file-info.mjs'       = 40436  # 2026-12-29 实测（1.2.27：list+paths:[] 容忍与示例文案）
    'section-mute.mjs'    =  24512  # 2026-12-30 实测（1.2.19 / q71：黑猪侧屏蔽 Timeline section + required contexts）
    'compat.mjs'          = 77838  # 2026-12-27 实测（1.2.10：todo_write 错误文案改 Timeline）
    'blackpig-capabilities.mjs' = 36726  # 2026-12-31 实测（1.2.36：steps/calls/tok 绝对中位数 + price/cost（0 合法显示 price=0/cost=0）+ 池摘要新格式）
    'package.json'        = 1935  # 2027-01-01 实测（1.2.39：version=1.2.39）；files[] 30 项；无 BOM
    'README.md'           = 66058  # 2027-01-01 实测（1.2.39：briefRefusal 统一/超时计数/schema oneOf/校验错门禁；skipSizeCheck）
    'CHANGELOG.md'        = 239479  # 2027-01-01 实测（1.2.39：1.2.38 未发版并合入 1.2.39；skipSizeCheck）
    'LICENSE'             = 1094   # 2026-11-28：仓库 LICENSE 实测 1094（原 1073）
    'check.ps1'           = 29118  # 2026-12-29 实测；仍在 skipSizeCheck（脚本随检查项增删而变）
    'verify.ps1'          = 383758  # 自引用：按原规则跳过（写死自身字节必然追不上），值仅作参考
}

# 不参与字节校验的文件（允许编辑，或换行符随 git 配置变化）：
#   README.md  —— 随文档更新
#   CHANGELOG.md —— 1.0.8 新增，随编辑变化
#   cordis.patch.yml —— 人格随编辑变化，写死字节必然追不上；人格以段数与逐条断言核对
#   verify.ps1 —— 自身，改一次字节就变，参与校验必然自死循环
#   check.ps1  —— 该脚本本身随检查项增删而变。.gitattributes 的 *.ps1 text eol=lf 只保证
#                 入库与打包的换行符口径是 LF，并不保证「包内文件 = 源码 = 已安装副本」三者
#                 字节数一致（已安装副本可能是上次打包留下的，会落后于源码，见重打包待办）。
#                 真正跳过的理由是：写死字节的期望值必然追不上脚本编辑。
# 注意：不要改用 SHA256 —— 换行符口径一变、或副本落后一个版本，SHA 同样对不上。
$skipSizeCheck = @('README.md', 'CHANGELOG.md', 'cordis.patch.yml', 'check.ps1', 'verify.ps1', 'blackpig-ctx-reminder.mjs')

# ── 脚本来源布局判定（2026-11-24：锚点下架后重键）──────────────────────────
# 原判据用 blackpig-anchor.mjs + CHANGELOG.md 判断「脚本来自新构建目录」；锚点模块
# 已于 2026-11-24 下架、文件删除，故改键为 CHANGELOG.md + compat.mjs（两者都是
# 1.0.8+ 才有的文件，且本次未删）。装机副本缺这些新文件仍属「新版未装」而非包损坏，
# 1/5 据此降级为 OK。必须在 1/5 之前赋值（1/5 的分支要读它）。
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$isNewBuildLayout = (Test-Path -LiteralPath (Join-Path $scriptDir 'compat.mjs')) -and (Test-Path -LiteralPath (Join-Path $scriptDir 'CHANGELOG.md'))

$dshHome    = Get-DshHome
$profileDir = Join-Path (Join-Path $dshHome 'profiles') $Profile
$patchPath  = Join-Path $profileDir 'cordis.patch.yml'
$cordisPath = Join-Path $profileDir 'cordis.yml'
$pkgPath    = Join-Path $profileDir 'package.json'
$pkgDir     = Join-Path (Join-Path $profileDir 'node_modules') 'dsh-blackpig-mode'

Write-Output '============================================================'
Write-Output ' 黑猪模式 · 安装后生效验证 (verify.ps1)   只读核对'
Write-Output '============================================================'
Write-Output (" profile   : {0}" -f $Profile)
Write-Output (" profile 目录: {0}" -f $profileDir)
Write-Output (" DSH_HOME  : {0}" -f $dshHome)
Write-Output ' 说明: 本脚本不写 profile 文件。唯一例外是 dsh --dump-config 在缺 cordis.yml'
Write-Output '       时会自动补一份空壳，正常 profile 本来就有该文件。'
Write-Output ''

# ── 0. dsh 可执行 ──
$dshCmd = $null
$cands = @()
if ($env:LOCALAPPDATA) { $cands += (Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd') }
if ($env:ProgramFiles) { $cands += (Join-Path $env:ProgramFiles 'DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd') }
foreach ($c in $cands) { if (Test-Path -LiteralPath $c) { $dshCmd = $c; break } }
if (-not $dshCmd) {
    $gc = Get-Command dsh -ErrorAction SilentlyContinue
    if ($gc) { $dshCmd = $gc.Source }
}
if ($dshCmd) { Report 'OK' '0/5' 'dsh' ('找到 ' + $dshCmd) }   # 找不到时由下面 4. dump-config 段以 0/5 与 4/5 两条 FAIL 报出（同一根因，如实计分）

# ── 1. 包落盘 + 文件字节数 ──
if (-not (Test-Path -LiteralPath $pkgDir -PathType Container)) {
    Report 'FAIL' '1/5' '包落盘' ("没有 " + $pkgDir + " —— 包没装上，或 dsh plugin add 失败")
    [void]$script:verdicts.Add('缺少 dsh-blackpig-mode 包目录')
} else {
    $fileRows = @()
    $sizeBad  = 0
    $missing  = 0
    $readErr  = 0
    # 读取失败明细先收集（文件名 + 原因），循环结束后只发一条 1/5，避免同号重复、failCount 按文件数翻倍
    $readFailures = @()
    $missingNames = @()
    foreach ($name in $expected.Keys) {
        $fp = Join-Path $pkgDir $name
        $skip = ($skipSizeCheck -contains $name)
        if (-not (Test-Path -LiteralPath $fp -PathType Leaf)) {
            if ($skip) {
                $fileRows += ("  {0,-20} {1,10}  (不参与字节校验，但文件本应在)" -f $name, 'MISSING')
            } else {
                $fileRows += ("  {0,-20} {1,10}  期望 {2}" -f $name, 'MISSING', $expected[$name])
            }
            $missing++
            $missingNames += $name
            continue
        }
        try {
            $len = (Get-Item -LiteralPath $fp).Length
        } catch {
            # 读单个文件失败只收集明细（文件名 + 原因），继续校验其它文件与后续各项；
            # 1/5 的 FAIL 统一在循环结束后发一条，避免同一编号重复、failCount 按文件数翻倍。
            $readErr++
            $readFailures += ('{0}（{1}）' -f $name, $_.Exception.Message)
            [void]$script:verdicts.Add(('包文件无法读取: ' + $name))
            $fileRows += ("  {0,-20} {1,10}  [FAIL] 无法读取" -f $name, 'ERROR')
            continue
        }
        if ($skip) {
            $fileRows += ("  {0,-20} {1,10}  [SKIP] 不参与字节校验（允许编辑）" -f $name, $len)
            continue
        }
        if ($len -eq $expected[$name]) {
            $fileRows += ("  {0,-20} {1,10}  [OK]" -f $name, $len)
        } else {
            $fileRows += ("  {0,-20} {1,10}  [WARN] 期望 {2} (差 {3})" -f $name, $len, $expected[$name], ($len - $expected[$name]))
            $sizeBad++
        }
    }
    $extraFiles = @()
    try {
        $extraFiles = @(Get-ChildItem -LiteralPath $pkgDir -File | Where-Object { -not $expected.Contains($_.Name) })
    } catch {
        $readErr++
        $readFailures += ('包目录 {0}（{1}）' -f $pkgDir, $_.Exception.Message)
        [void]$script:verdicts.Add('无法读取包目录 dsh-blackpig-mode')
    }
    if ($readErr -gt 0) {
        # 全部读取失败（含目录）只报一条 1/5；明细并入该条文本，前 3 个列名，其余以「等 N 个」概括
        $shown = @($readFailures | Select-Object -First 3)
        $readDetail = ($shown -join '；')
        if ($readFailures.Count -gt $shown.Count) { $readDetail += ('；等 {0} 个' -f $readFailures.Count) }
        Report 'FAIL' '1/5' '包落盘' ('{0} 处读取失败，1/5 未能完整判定: {1}' -f $readErr, $readDetail) -Hard
        Write-Output ('       有 {0} 处读取失败，1/5 未能完整判定（见上面 [FAIL] 行）' -f $readErr)
        [void]$script:verdicts.Add('包文件/目录读取失败，1/5 判定不完整')
    } elseif ($missing -gt 0 -and $isNewBuildLayout) {
        # 脚本自身属于 1.0.8 新布局（脚本目录含新文件），而装机副本还是 1.0.7：
        # 新文件缺失属「未装新版」，不是包损坏。降级为 OK（不计 FAIL）；其余文件齐全性照常已核。
        Report 'OK' '1/5' '包落盘' ('缺 {0} 个文件（{1}）——本脚本来自构建目录，装机副本落后于源码，属「新版未装」状态，非包损坏；装完后复跑应为 0 缺件' -f $missing, (($missingNames | Sort-Object) -join ' / '))
    } elseif ($missing -gt 0) {
        Report 'FAIL' '1/5' '包落盘' ("目录存在，但缺 {0} 个文件（共 {1} 个应到）" -f $missing, $expected.Count)
    } elseif ($sizeBad -gt 0 -and $StrictSizes) {
        Report 'WARN' '1/5' '包落盘' ("{0} 个文件齐全，{1} 个字节数与期望不符（-StrictSizes 已开；明细见下一行）" -f ($expected.Count - $missing), $sizeBad)
    } elseif ($sizeBad -gt 0) {
        Report 'OK' '1/5' '包落盘' ("{0} 个文件齐全（{1} 个字节数与内置参考值不同，属正常——版本/换行符差异；要严格判请加 -StrictSizes）" -f ($expected.Count - $missing), $sizeBad)
    } else {
        Report 'OK' '1/5' '包落盘' (($expected.Count - $missing).ToString() + ' 个文件齐全，字节数与内置期望值全部一致；README.md 不参与字节校验（允许编辑）')
    }
    Write-Output '       文件明细（字节，UTF-8 口径）:'
    Write-Output '       注: 本脚本 (verify.ps1) 与 check.ps1 不参与字节校验（换行符随 git 配置变化，见 .gitattributes 的 *.ps1 eol=lf）'
    Write-Output ('       注: 字节数为参考信息，默认不影响退出码（加 -StrictSizes 才按字节判）：{0}' -f $(if ($StrictSizes) { '当前已开启严格字节判定' } else { '当前未开启严格字节判定' }))
    foreach ($r in $fileRows) { Write-Output $r }
    if ($extraFiles.Count -gt 0) {
        Write-Output ('       另有 {0} 个非清单文件（不参与校验）: {1}' -f $extraFiles.Count, (($extraFiles | ForEach-Object { $_.Name }) -join ', '))
    }
    if ($missing -gt 0 -and $isNewBuildLayout) {
        # 脚本自身属于 1.0.8 新布局（脚本目录含新文件），而装机副本还是 1.0.7：
        # 新文件缺失属「未装新版」，不是包损坏。降级为提示，不计 FAIL；
        # 其余应到文件的齐全性已在上面逐个核对。
        Write-Output '       [INFO] 装机副本缺 1.0.8+ 新文件（compat.mjs / CHANGELOG.md）——本脚本来自新构建目录，属「新版未装」状态，非包损坏；装完后复跑本脚本应为 0 缺件'
    }
    if ($missing -gt 0 -and -not $isNewBuildLayout) { [void]$script:verdicts.Add('包文件不完整') }
    if ($sizeBad -gt 0 -and $StrictSizes) { [void]$script:verdicts.Add('包文件字节数与内置参考值不符（-StrictSizes）') }
}

# ── 2. profile package.json 登记 ──
if (-not (Test-Path -LiteralPath $pkgPath)) {
    Report 'FAIL' '2/5' 'profile 登记' ("读不到 " + $pkgPath) -Hard
    [void]$script:verdicts.Add('profile package.json 缺失')
} else {
    $pkgBad = $false
    try {
        $pkg = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    } catch {
        $pkg = $null
        $pkgBad = $true
        Report 'FAIL' '2/5' 'profile 登记' ('package.json 解析失败: ' + $_.Exception.Message) -Hard
        [void]$script:verdicts.Add('profile package.json 无法解析')
    }
    # PS 5.1 的 ConvertFrom-Json 对空文件/纯空白/null/[] 不抛异常，会返回 $null 或数组；
    # 不在这里立即校验，2/5 会被整段静默跳过，最终报出假 READY。
    if (-not $pkgBad -and $null -eq $pkg) {
        $pkgBad = $true
        Report 'FAIL' '2/5' 'profile 登记' 'package.json 内容为空或为 null，无法判断是否登记' -Hard
        [void]$script:verdicts.Add('profile package.json 内容为空或为 null')
    }
    if (-not $pkgBad -and ($pkg -is [System.Array] -or $pkg -is [string] -or $pkg -is [ValueType])) {
        $pkgBad = $true
        Report 'FAIL' '2/5' 'profile 登记' ('package.json 根不是对象（实际为 ' + $pkg.GetType().Name + '），无法判断是否登记') -Hard
        [void]$script:verdicts.Add('profile package.json 根不是对象')
    }
    if (-not $pkgBad -and $pkg) {
        $deps = @()
        if ($pkg.dependencies) { $deps = @($pkg.dependencies.PSObject.Properties.Name) }
        $optDeps = @()
        if ($pkg.optionalDependencies) { $optDeps = @($pkg.optionalDependencies.PSObject.Properties.Name) }
        $bundles = @()
        if ($pkg.dsh -and $pkg.dsh.profile -and $pkg.dsh.profile.bundles) { $bundles = @($pkg.dsh.profile.bundles) }

        # 按 README 第 7 条：用本地 file: 指向 tgz 安装时，依赖应放进 optionalDependencies。
        # 因此 dependencies 与 optionalDependencies 任一含本包，都算「已登记」，不报 FAIL。
        $inDeps    = ($deps    -contains 'dsh-blackpig-mode')
        $inOptDeps = ($optDeps -contains 'dsh-blackpig-mode')
        $inBundles = ($bundles -contains 'dsh-blackpig-mode')

        $where = @()
        if ($inDeps)    { $where += 'dependencies' }
        if ($inOptDeps) { $where += 'optionalDependencies' }

        if ($where.Count -gt 0 -and $inBundles) {
            Report 'OK' '2/5' 'profile 登记' (($where -join ' 与 ') + ' 与 dsh.profile.bundles 都登记了 dsh-blackpig-mode')
            if ($inOptDeps) {
                Write-Output '       [INFO] 该包登记在 optionalDependencies（按 README 第 7 条，属正常）'
                if ($inDeps) { Write-Output '       [INFO] dependencies 里也有一份；两处并存不影响运行，留一处即可' }
            }
        } else {
            $miss = @()
            if ($where.Count -eq 0) { $miss += 'dependencies/optionalDependencies' }
            if (-not $inBundles)    { $miss += 'dsh.profile.bundles' }
            Report 'FAIL' '2/5' 'profile 登记' ('缺: ' + ($miss -join ' 与 ') + ' —— 重跑 dsh plugin --profile ' + $Profile + ' add dsh-blackpig-mode')
            [void]$script:verdicts.Add(('profile 缺 ' + ($miss -join '/')))
        }
    }
}

# ── 3. 旧 preset 声明残留 ──
# R17C：本段数出的 preset 声明条数同时作为 4/5 的「已知残留基线」，
# 让「patch 里本来就有旧声明」这个根因只在 3/5 判一次，不在 4/5 二次判死。
$presetResidualDecls = 0
if (-not (Test-Path -LiteralPath $patchPath)) {
    Report 'OK' '3/5' '旧声明残留' '没有 cordis.patch.yml（干净 profile 的正常状态；包靠 bundle 层挂载）'
} else {
    $script:presetReadError = $null
    $decls = @(Find-PresetDeclaration -Path $patchPath)
    # 只数形如 - id: preset-blackpigmodel 的声明；旧式 - id: blackpigmodel 只抬模糊命中，不计入基线
    $presetResidualDecls = @($decls | Where-Object { $_.Kind -eq 'preset-blackpigmodel' }).Count
    if ($script:presetReadError) {
        Report 'FAIL' '3/5' '旧声明残留' ('无法读取 cordis.patch.yml: ' + $script:presetReadError) -Hard
        [void]$script:verdicts.Add('cordis.patch.yml 无法读取')
    } elseif ($decls.Count -eq 0) {
        Report 'OK' '3/5' '旧声明残留' 'cordis.patch.yml 里没有 blackpigmodel 的旧声明'
    } else {
        $lineList = (($decls | ForEach-Object { $_.Line }) -join ', ')
        Report 'FAIL' '3/5' '旧声明残留' ("还残留 {0} 处 blackpigmodel 声明，行号: {1} —— 会与包内声明冲突" -f $decls.Count, $lineList)
        foreach ($d in $decls) { Write-Output ("       第 {0} 行: {1}" -f $d.Line, $d.Text) }
        Write-Output '       处置: 删掉这些行所在的整个 - insert: 块后重启 DSH。'
        [void]$script:verdicts.Add(('cordis.patch.yml 残留旧声明（第 ' + $lineList + ' 行）'))
    }
}

# ── 4. dsh --dump-config ──
$dumpPresetHits = 0
$dumpIdHits = 0
$dumpCode = $null
$dumpLines = New-Object System.Collections.ArrayList
$dumpNote = ''
# 命中统计来自哪次调用：real = 真 profile（默认），shadow = 影子 profile。
# 4/5 的判定一律按它取值，不再靠 $dumpNote 的字符串前缀猜来源。
$dumpSource = 'real'
# [4] 影子 profile 的 file: 依赖绝对化失败时不再单独发一条 4/5（否则同一编号两条、warnCount 计 2），
# 而是记在这里，并入后面唯一那条 4/5 的文本。
$shadowSpecNote = ''

function Invoke-DumpConfig {
    param([string]$DshCmd, [string]$ProfileName)
    # 2026-11-07 修（R17C）：不能写成 $raw = @(& $DshCmd ... 2>&1)。$ErrorActionPreference='Stop'
    # 下只要 stderr 被兜成终止错误，整条赋值就作废，事后只剩一条「调用异常」，
    # 命中统计必然偏 0（preset-blackpigmodel 永远数不到）。
    # 改成「边收边落定」：输出逐行进 $lines，异常只追加一条，已经收到的行不丢。
    $old = $ErrorActionPreference
    $lines = New-Object System.Collections.ArrayList
    $c = $null
    try {
        $ErrorActionPreference = 'Continue'
        & $DshCmd --profile $ProfileName --dump-config 2>&1 | ForEach-Object {
            if ($null -eq $_) { return }
            if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$lines.Add([string]$_.Exception.Message) }
            else { [void]$lines.Add([string]$_) }
        }
        $c = $LASTEXITCODE
    } catch {
        # 已收到的行留在 $lines 里；退出码未知，如实记 -1。
        [void]$lines.Add('调用异常: ' + $_.Exception.Message)
        $c = -1
    } finally {
        $ErrorActionPreference = $old
    }
    return [pscustomobject]@{ Code = $c; Lines = $lines }
}

if (-not $dshCmd) {
    Report 'FAIL' '0/5' 'dsh' '找不到 dsh.cmd，无法验证运行时能否合成' -Hard
    # [3] 补一条 4/5：结论段声称编号覆盖 0/5–5/5，而这里原来只发 0/5 就离开，
    # 整轮不出现 4/5，与说明不符。现按「跳过」明确报出（同一根因，属如实计分）。
    Report 'FAIL' '4/5' 'dump-config' 'dsh 不可用，跳过运行时合成验证'
    [void]$script:verdicts.Add('找不到 dsh.cmd')
    $dumpCode = -1
} elseif (-not (Test-Path -LiteralPath $profileDir -PathType Container)) {
    Report 'FAIL' '4/5' 'dump-config' ('profile 目录不存在: ' + $profileDir) -Hard
    [void]$script:verdicts.Add('profile 目录不存在')
    $dumpCode = -1
} else {
    if (-not (Test-Path -LiteralPath $cordisPath)) {
        Write-Output '       [提示] profile 缺 cordis.yml，dsh 会自动补一份空壳（这是 dsh 的标准行为）'
    }

    $res = Invoke-DumpConfig -DshCmd $dshCmd -ProfileName $Profile
    $dumpCode = $res.Code
    $dumpLines = $res.Lines
    # 先把原始输出落定，再拼文本做判定（$dumpLines 在 Invoke-DumpConfig 里已逐行收好，不会因 catch 丢行）
    $joined = ((@($dumpLines) | ForEach-Object { [string]$_ }) -join "`n")

    # desktop 由 Electron 独占：CLI 会硬拒绝，改用影子 profile 复核。
    # 显式布尔：仅当「这次调用的是真 profile」且「输出含独占拒绝串」时才为真。
    # 不再用 $dumpNote 前缀判断来源 —— 影子成功/失败都会改 $dumpNote，前缀判断会把分支指错。
    $electronLock = (($dumpSource -eq 'real') -and ($joined -match 'managed exclusively by the Electron application'))

    if ($electronLock) {
        Write-Output '       [说明] dsh CLI 拒绝直接读 desktop（Electron 独占），改用影子 profile 复核'
        Write-Output '              （%TEMP% 下临时代理：复制 package.json + cordis.patch.yml，'
        Write-Output '                node_modules 用目录联接指回真 profile；跑完立即删除）'
        $shadowHome = Join-Path $env:TEMP ('bp-verify-shadow-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        $shadowName = 'bpverify' + (Get-Random -Minimum 1000 -Maximum 9999)
        $shadowProf = Join-Path (Join-Path $shadowHome 'profiles') $shadowName
        $shadowOk = $false
        $shadowFailReason = ''
        try {
            New-Item -ItemType Directory -Force -Path $shadowProf | Out-Null

            # 影子 package.json 只保留 base + web-app + 本包三条 bundle 登记，
            # 其余第三方 bundle 与依赖一律去掉：用户自己的 bundle 加载失败不该算到本包头上。
            $shadowPkgText = $null
            $srcBundles = @()
            try {
                $srcPkg = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
                $srcVer = '0.0.0'
                if ($srcPkg -and $srcPkg.dependencies -and $srcPkg.dependencies.'dsh-blackpig-mode') {
                    $srcVer = [string]$srcPkg.dependencies.'dsh-blackpig-mode'
                } elseif ($srcPkg -and $srcPkg.optionalDependencies -and $srcPkg.optionalDependencies.'dsh-blackpig-mode') {
                    $srcVer = [string]$srcPkg.optionalDependencies.'dsh-blackpig-mode'
                }
                if ($srcPkg -and $srcPkg.dsh -and $srcPkg.dsh.profile -and $srcPkg.dsh.profile.bundles) {
                    $srcBundles = @($srcPkg.dsh.profile.bundles)
                }
                # 影子 profile 落在 %TEMP%，相对的 file: spec 抄过去无法解析（见文件头「官方装法是 file: 指向 tgz」）。
                # 这里只把「非绝对的 file: spec」按真 profile 目录解析成绝对路径；版本号 / github: / https 原样保留。
                if ($srcVer -match '^file:(.+)$') {
                    $fileSpec = $Matches[1].Trim()
                    $isAbsSpec = ($fileSpec -match '^[A-Za-z]:[\\/]') -or $fileSpec.StartsWith('\') -or $fileSpec.StartsWith('/')
                    if (-not $isAbsSpec) {
                        try {
                            $absSpec = (Resolve-Path -LiteralPath (Join-Path $profileDir $fileSpec) -ErrorAction Stop).Path
                            $srcVer = 'file:' + ($absSpec -replace '\\', '/')
                        } catch {
                            $shadowSpecNote = ('影子 profile 的 file: 依赖无法绝对化，按原值保留: ' + $srcVer + ' —— ' + $_.Exception.Message)
                            [void]$script:verdicts.Add(('影子 profile 的 file: 依赖无法绝对化（' + $srcVer + '）'))
                        }
                    }
                }
                $shadowPkg = [ordered]@{
                    name         = 'dsh-profile-' + $shadowName
                    private      = $true
                    dependencies = [ordered]@{ 'dsh-blackpig-mode' = $srcVer }
                    dsh          = @{ profile = @{ bundles = @(
                        '@deepseek-ai/dsh-base',
                        '@deepseek-ai/dsh-web-app',
                        'dsh-blackpig-mode'
                    ) } }
                }
                $shadowPkgText = ($shadowPkg | ConvertTo-Json -Depth 8)
            } catch {
                # 真 package.json 读不动时退回原样复制，至少还比没有强
                Copy-Item -LiteralPath $pkgPath -Destination (Join-Path $shadowProf 'package.json') -ErrorAction Stop
                $shadowPkgText = $null
            }
            if ($shadowPkgText) {
                $enc = New-Object System.Text.UTF8Encoding($false)
                [System.IO.File]::WriteAllText((Join-Path $shadowProf 'package.json'), $shadowPkgText, $enc)
                foreach ($bn in @('@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-blackpig-mode')) {
                    if ($srcBundles -notcontains $bn) {
                        Write-Output ('       [注意] 真 profile 的 bundles 里本来就没有 ' + $bn + '，影子仍按最小集登记')
                    }
                }
                Write-Output '       [说明] 影子 package.json 只登记 base + web-app + dsh-blackpig-mode（剔除了用户自己的其它 bundle，避免误报）'
            }

            if (Test-Path -LiteralPath $patchPath) {
                Copy-Item -LiteralPath $patchPath -Destination (Join-Path $shadowProf 'cordis.patch.yml') -ErrorAction Stop
            }

            # node_modules 用目录联接指回真 profile；mklink 失败必须检查，不能吞掉
            $realNm = Join-Path $profileDir 'node_modules'
            $linkOk = $true
            if (Test-Path -LiteralPath $realNm -PathType Container) {
                $link = Join-Path $shadowProf 'node_modules'
                $mkOut = @(cmd /c mklink /J "$link" "$realNm" 2>&1)
                $mkCode = $LASTEXITCODE
                if ($mkCode -ne 0) {
                    $linkOk = $false
                    $mkTxt = (($mkOut | ForEach-Object { ([string]$_).Trim() }) -join ' ')
                    if ($mkTxt.Length -gt 200) { $mkTxt = $mkTxt.Substring(0,200) + '…' }
                    $shadowFailReason = ('目录联接建立失败（mklink /J 退出码 {0}）: {1}' -f $mkCode, $mkTxt)
                } elseif (-not (Test-Path -LiteralPath (Join-Path $link 'dsh-blackpig-mode'))) {
                    $linkOk = $false
                    $shadowFailReason = ('目录联接已建立，但通过联接访问不到 dsh-blackpig-mode（目标 ' + $realNm + ' 不可用）')
                }
            } else {
                $linkOk = $false
                $shadowFailReason = ('真 profile 没有 node_modules 目录: ' + $realNm)
            }

            if (-not $linkOk) {
                $shadowOk = $false
            } else {
                $oldHome = $env:DSH_HOME
                $env:DSH_HOME = $shadowHome
                try {
                    $res2 = Invoke-DumpConfig -DshCmd $dshCmd -ProfileName $shadowName
                } finally {
                    $env:DSH_HOME = $oldHome
                }
                $dumpCode = $res2.Code
                $dumpLines = $res2.Lines
                $dumpNote = '阴影 profile 复核'
                $dumpSource = 'shadow'
                $shadowOk = $true
            }
        } catch {
            $shadowFailReason = $_.Exception.Message
            Write-Output ('       [提示] 影子 profile 建立失败: ' + $_.Exception.Message)
        } finally {
            if (Test-Path -LiteralPath $shadowHome) {
                try { Remove-Item -LiteralPath $shadowHome -Recurse -Force -ErrorAction Stop }
                catch { Write-Output ('       [提示] 临时目录未删净，请手工删除: ' + $shadowHome) }
            }
        }
        if (-not $shadowOk) {
            $dumpNote = 'desktop 被 CLI 独占，且影子 profile 不可用'
            Write-Output ''
            Write-Output '       [WARN] 影子 profile 没能建起来，本次未验证运行时合成（这是环境问题，不是包坏了）'
            if ($shadowFailReason) { Write-Output ('              原因: ' + $shadowFailReason) }
            Write-Output '              人工验证步骤:'
            Write-Output '                1) 打开 DSH（desktop），新建会话，看 preset 列表里有没有「黑猪模式」；'
            Write-Output '                2) 有 = 包已生效，本条 WARN 可忽略；'
            Write-Output '                3) 没有 = 再看本脚本第 1/2/3 项的结论，以及 DSH 日志里的加载报错。'
        }
    }

    $dumpText = ((@($dumpLines) | ForEach-Object { [string]$_ }) -join "`n")
    $dumpPresetHits = ([regex]::Matches($dumpText, 'preset-blackpigmodel')).Count
    $dumpIdHits = ([regex]::Matches($dumpText, 'blackpigmodel')).Count
    # 精确计数：只认真正的 preset 声明行（id / config.id 为 blackpigmodel），
    # 不数 YAML 注释、也不数依赖名回显 —— 否则「根本没挂上」的 0/0 判定永远触发不了（R17C 修）。
    $dumpDeclHits = ([regex]::Matches($dumpText, '(?m)^[ \t]*-?[ \t]*(?:config\.id|id)[ \t]*:[ \t]*["'']?blackpigmodel["'']?[ \t]*$')).Count
    # 本次计入统计的输出本身是不是 Electron 独占拒绝（真 profile / 影子 profile 都可能被拒）
    $dumpLocked = ($dumpText -match 'managed exclusively by the Electron application')
    # 已知残留基线：真 profile 的 cordis.patch.yml 里本来就有 preset 声明时，3/5 已单独报过；
    # 那份 patch 会被复制进影子、也会一起合成，于是多出相应的 preset 命中。
    # 用「包自身 1 条 + 已知残留 N 条」当上限，同一根因不在 4/5 再判一次死。
    $expectedPresetHits = 1 + $presetResidualDecls

    if ($null -eq $dumpCode) { $dumpCode = -1 }
    $suffix = ''
    if ($dumpNote) { $suffix = '  [' + $dumpNote + ']' }
    if ($shadowSpecNote) { $suffix += '   [提示: ' + $shadowSpecNote + ']' }

    if ($electronLock -and $dumpSource -eq 'real') {
        # 真 profile 被独占、且影子复核没成功（$dumpSource 仍为 real）：不判死，降级为 WARN 并说明。
        # 2026-11-07 修（R14）：这是环境问题（不是包坏了），带 -Hard → exit 2（环境不满足），
        # 不再折算成 exit 1（NEEDS-CLEANUP），与 .NOTES 的「2 = 环境不满足」一致。
        # 2026-11-07 修（R17C）：判据由 $dumpNote 前缀改为 $dumpSource，影子失败时才落进本支。
        Report 'WARN' '4/5' 'dump-config' ('desktop 被 dsh CLI 独占，无法 dump-config，运行时合成未验证（其余检查照常）' + $suffix) -Hard
        [void]$script:verdicts.Add('desktop 无法 dump-config（平台限制）')
    } elseif ($dumpLocked) {
        # 计入统计的这次 dump 也是 Electron 独占拒绝（影子 profile 也没绕开）：同属环境限制，
        # 不能算包坏了 —— 按 .NOTES 的「2 = 环境不满足」报 WARN + -Hard（exit 2），不报 FAIL（exit 1）。
        Report 'WARN' '4/5' 'dump-config' ('desktop 被 dsh CLI 独占，影子 profile 也没能绕开，运行时合成未验证（其余检查照常）' + $suffix) -Hard
        [void]$script:verdicts.Add('desktop 无法 dump-config（平台限制）')
    } elseif ($dumpCode -ne 0) {
        Report 'FAIL' '4/5' 'dump-config' ("exit code = {0}（应为 0）—— 配置合成失败，见下方前几行{1}" -f $dumpCode, $suffix)
        foreach ($l in ($dumpLines | Select-Object -First 12)) { Write-Output ('       | ' + $l) }
        [void]$script:verdicts.Add(('dump-config exit ' + $dumpCode))
    } elseif ($dumpPresetHits -eq 0 -and $dumpDeclHits -eq 0) {
        # 「根本没挂上」：精确串与真正的声明行都没有；注释 / 依赖名抬高的模糊命中不作数。
        Report 'FAIL' '4/5' 'dump-config' ("exit code = 0，但输出里既没有 preset-blackpigmodel，也没有 id: blackpigmodel 声明行（模糊命中 blackpigmodel x{0}，不作数）—— 包没被合成进配置{1}" -f $dumpIdHits, $suffix)
        [void]$script:verdicts.Add('dump-config 里没有黑猪 preset')
    } elseif ($dumpPresetHits -eq 0) {
        Report 'WARN' '4/5' 'dump-config' ("exit code = 0，命中 preset-blackpigmodel x0 / blackpigmodel x{0} —— 名字在但没找到 preset 声明行，人工复核{1}" -f $dumpIdHits, $suffix)
        [void]$script:verdicts.Add('dump-config 命中数可疑')
    } elseif ($dumpPresetHits -gt $expectedPresetHits) {
        Report 'FAIL' '4/5' 'dump-config' ("exit code = 0，但 preset-blackpigmodel 命中 {0} 次，超出上限（包自身 1 次 + 已知残留 {1} 次 = {2} 次）—— 重复声明，启动会报 Duplicate agent preset{3}" -f $dumpPresetHits, $presetResidualDecls, $expectedPresetHits, $suffix)
        [void]$script:verdicts.Add(('dump-config 里 preset 出现 ' + $dumpPresetHits + ' 次（重复声明）'))
    } elseif ($dumpPresetHits -gt 1) {
        # 命中数落在 (1, 1 + 已知残留]：多出来的都来自 3/5 已单独报过的旧声明残留。
        # 同一根因不重复判死 —— 这里只提示，不计 FAIL（3/5 已把待清理项说清）。
        Report 'WARN' '4/5' 'dump-config' ("exit code = 0，preset-blackpigmodel 命中 {0} 次，多出的 {1} 次来自 cordis.patch.yml 里已有的旧声明残留（同一根因已在 3/5 报过，不再计 FAIL）—— 清掉 3/5 那几行后重跑{2}" -f $dumpPresetHits, ($dumpPresetHits - 1), $suffix)
        [void]$script:verdicts.Add('dump-config 命中数含 3/5 已报的旧声明残留（同一根因，不重复计）')
    } elseif ($shadowSpecNote) {
        Report 'WARN' '4/5' 'dump-config' ("exit code = 0，命中 preset-blackpigmodel x{0} / blackpigmodel x{1}，但影子 profile 的 file: 依赖未能绝对化，结果需人工复核{2}" -f $dumpPresetHits, $dumpIdHits, $suffix)
    } else {
        Report 'OK' '4/5' 'dump-config' ("exit code = 0，命中 preset-blackpigmodel x{0} / blackpigmodel x{1}{2}" -f $dumpPresetHits, $dumpIdHits, $suffix)
    }
    Write-Output ("       输出共 {0} 行 / {1} 字符（只统计，不打印全文）" -f $dumpLines.Count, $dumpText.Length)
    $warns = @($dumpLines | Where-Object { $_ -match '^\s*dsh:\s' } | Select-Object -First 5)
    if ($warns.Count -gt 0) {
        Write-Output '       dsh 自身的告警（不影响本判定，供参考）:'
        foreach ($w in $warns) { Write-Output ('       ! ' + $w.Trim()) }
    }
}

# ── 附: 守卫安装状态 · 只读诊断（不改变 exit code）──
#
# 背景（P0-3，2026-12-03 已修）：旧实现往 system-prompt/assemble 的 decision.contexts 追加
# `{ name: 'blackpig-guard:install-status', required: true }`，但宿主在 runtime-context 被抑制时只保留
# **通过 systemPrompt.context() 注册**的 required 项（靠 contextByName 查名）。直接追加的那条不在该表里，
# 抑制态下会被整条过滤掉。现在该提示已改为 `systemPrompt.context()` 正规注册的可撤回快照
# （`guard-v10.mjs` 的 `installStatusSnapshot()`，`engaged` 时返回空串自动撤下）。
# 日志、`guardInstallStatus()` 与快照三者同源；这一段仍是查状态表的入口：
# 把当前进程里这张状态表原样打出来。
#
# 只读：不写任何文件、不加载插件、不改 exit code（只是输出）。读不到就明说读不到。
Write-Output ''
Write-Output '── 附: 守卫安装状态（guardInstallStatus，只读诊断，不影响 exit code）──'
$guardModPath = Join-Path $pkgDir 'guard-v10.mjs'
if (-not (Test-Path -LiteralPath $guardModPath -PathType Leaf)) {
    Write-Output '       [INFO] 读不到 guard-v10.mjs（包未落盘），本项跳过'
} else {
    try {
        # 用 node 直接 import 模块并打印状态表。不启动任何插件、不触碰 profile。
        $probe = @'
import { pathToFileURL } from 'node:url'
// 探针经 stdin 执行（node --input-type=module - <guard-v10.mjs>）：argv[1] = '-'，argv[2] = 模块路径。
// 模块路径必须从 argv[2] 取（不要改成 argv[1]，那是 '-'，导入必失败）。
const mod = await import(pathToFileURL(process.argv[2]).href)
const snapshot = mod.guardInstallStatus()
const keys = Object.keys(snapshot)
console.log('BLACKPIG_GUARD_STATUS_KEYS=' + JSON.stringify(keys))
if (keys.length === 0) {
  console.log('BLACKPIG_GUARD_STATUS_EMPTY=1')
} else {
  for (const key of keys) console.log('BLACKPIG_GUARD_STATUS_ROW=' + key + ' ' + JSON.stringify(snapshot[key]))
}
'@
        # 2026-12-20 修：探针改为经内存标准输入送进 `node --input-type=module -`，不落盘、不删文件
        # （用户规则：不得直接删文件）。PS 5.1 / 7 均可用；显式 UTF-8（无 BOM）保证特殊字符与
        # 中文路径不损坏；参数序号不变：argv[1] = '-'，argv[2] = guard-v10.mjs 路径。
        # 2026-11-07 修（R18G）：同 Invoke-DumpConfig —— 不能把原生命令 2>&1 收进单次赋值，
        # $ErrorActionPreference='Stop' 下 stderr 被兜成终止错误时整条赋值作废。改成边收边落定：
        # 输出逐行进 $probeOut，异常只追加一条，已经收到的行不丢。
        $old = $ErrorActionPreference
        $oldEnc = $OutputEncoding
        $probeOut = New-Object System.Collections.ArrayList
        try {
            $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
            $ErrorActionPreference = 'Continue'
            $probe | & node --input-type=module - $guardModPath 2>&1 | ForEach-Object {
                if ($null -eq $_) { return }
                if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$probeOut.Add([string]$_.Exception.Message) }
                else { [void]$probeOut.Add([string]$_) }
            }
        } catch {
            # 已收到的行留在 $probeOut 里；异常只追加一条。
            [void]$probeOut.Add('调用异常: ' + $_.Exception.Message)
        } finally {
            $ErrorActionPreference = $old
            $OutputEncoding = $oldEnc
        }
        $probeLines = @($probeOut | ForEach-Object { [string]$_ })
        $statusRows = @($probeLines | Where-Object { $_ -like 'BLACKPIG_GUARD_STATUS_ROW=*' })
        $empty = @($probeLines | Where-Object { $_ -like 'BLACKPIG_GUARD_STATUS_EMPTY=1' }).Count -gt 0
        if ($statusRows.Count -gt 0) {
            Write-Output ('       本进程外静态导入：状态表有 {0} 条记录（只在插件真正装载并 sync 过之后才可能有内容）:' -f $statusRows.Count)
            foreach ($r in $statusRows) { Write-Output ('       ' + $r.Substring('BLACKPIG_GUARD_STATUS_ROW='.Length)) }
        } elseif ($empty) {
            Write-Output '       [INFO] 状态表为空：说明本次探测是全新进程，尚未有会话 sync 过（正常，不是失败）。'
            Write-Output '              真实进程里的状态请看 DSH 日志中 blackpig-guard 的 PROTECTION LOST / RE-INSTALL FAILED /'
            Write-Output '              PROTECTION NOT ENGAGED 行 —— 那是不受 runtime-context 抑制影响的通道。'
        } else {
            Write-Output '       [INFO] 探测没有拿到状态表输出（模块导入失败或 node 不可用），原始输出前 6 行:'
            foreach ($l in ($probeLines | Select-Object -First 6)) { Write-Output ('       | ' + $l) }
        }
    } catch {
        Write-Output ('       [INFO] 状态表探测异常（不影响判定）: ' + $_.Exception.Message)
    }
}

# ── 5/5 人格与遮蔽静态断言（只读；不启动会话、不量运行时字节）──────────────
# >>> PERSONA_ASSERTIONS（单一真相：tools/assert-persona.mjs 解析本块，勿另抄一份）
$personaNeedles = @(
    'blackpig_start_task` is the only way to start a new worker.'
    'Update task status through `blackpig_progress_update({ updates: [{ id: "q<n>", status, note? }] })`'
    'DELEGATED_CALLER'
    'childSessionId'
    'a second send runs the brief twice'
    'targetState=finished'
    'a completion notice arrives on its own'
    'ask_user_question'
    'Never answer only some'
    'no usable subagent exists'
    'based on your findings, fix it'
    'spend it sparingly'
    'Ask for the answer, not the file'
    # 2026-12-18 q14 prompt compression: lock the compressed selection/permission semantics.
    'Pure discussion: no index.'
    'Indices accept the integer or the `sNN` label in both `tools.indices` and `skills.indices`'
    '**`blackpig_start_task` is the only way to start a new worker.**'
    'No `match`, `matchFingerprint`, `preset`, `question`/`task`/`description`/`detail` parameters'
    # 2026-12-30 q143：编号名册开局自动注入，blackpig_query() 只在缺失/需刷新或查询时调用。
    'The numbered tool/skill index is already in context (injected at session start)'
    '`blackpig_query()`: only for a missing/stale index'
    # 2026-12-30 q45：预算句最短同义（数字已折算、正常按它估预算）。
    # 2026-12-30：预算估偏乐观，按读+改+测估、宁可给宽（省一次停摆比多给预算便宜）。
    'Budget = effective tokens (cache hits already discounted ~1/50). Estimate by task type: read-only investigation vs write/change (include verification); when unsure, estimate wide and split the task; split mixed tasks into two.'
    'At 80% the worker must deliver its OUT items and stop expanding scope.'
    'two NEEDs from the same worker with no product → stop adding, cut scope.'
    'A budget-dropped task: reuse that worker first (reuse_worker); a new brief must name what exists and not redo it.'
    '`update_goal` complete/blocked only in a direct human turn or the current goal round.'
    # 2026-12-30：人格末尾补"brief 要清晰且范围收紧，预算是范围上限不是消费目标"。
    '**Write a clear, tightly scoped brief** — vague or broad briefs let workers wander and burn the budget. The budget is a scope cap, not a target to spend: keep the brief to the task at hand.'
    'Money and confusion go to the user.'
    'paid retry needs a second confirmation'
    'only if the user explicitly asked for it'
    # 2026-12-21 1.2.3: skill label / name refusal wording (persona L74).
    '(e.g. `[s01]`: `1` or `"s01"`)'
    # 2026-12-23 FAIL P7：这句（"只报子代理实际给出的内容、不把未核实说法升级成事实"）删后真请求里无承载，
    # 已从 git 还原到人格 L82 —— 正向 needle 锁住不许再删（含分号与后半句的小写 never）。
    'Report only what a subagent actually gave you and never upgrade an unverified claim into a fact you state to the user; never call a subagent stalled without evidence — a slow one is usually generating tokens; stopping it discards work.'
    # 2026-12-31 1.2.32：BUDGET-WAKE 统一口径——有 NEED 按需追加，否则按剩余工作决定。
    'On [BUDGET-WAKE]: review the last report; if it has a NEED, add only up to it (NEED +n: reason); else decide from the remaining work; when granting state must-finish items and what to cut.'
    '**After you dispatch, stay quiet** — a dispatch is not news. A `[TIMEOUT]` notice means the deadline passed and the worker was NOT stopped — check its work before deciding.'
    # 2026-12-31 1.2.36：Mission 宗旨 + `[cap]`/备注/价格分/tok/steps/calls/cost 的最终规则。
    'Mission: pick the right model, write tight briefs, size budget and deadline from evidence, and get the same job done simpler, faster, with fewer tokens.'
    'Quality comes first from Model pool notes; exclude models whose notes fail the task, then compare efficiency.'
    '`[cap]` and pool notes are evidence, not verdicts: notes hold quality/preferences/cost hints, `[cap]` holds measured history.'
    'Low `delivered%` or failed counts → unreliable, don''t hand it big work (check whether the brief was too loose first); `timeout` → more deadline or split; `empty-report` → tighten OUT.'
    '`burn≥90%`, `softstop≥1` or high `budgetAdds` → add ~25% budget or split; low `burn` with enough n → trim budget; `burn%` only says whether your budget fit—never rank cost by it.'
    '`tok` is the spending quantity (median effective tokens per delivered run); `steps`/`calls` are absolute medians of a delivered run—higher means more tokens and rounds'
    '`price` is the user''s 0–100 relative cost score (0=free/no cost, 100 most expensive, blank unknown); compare rough cost by `cost = tok × price` (precomputed as `cost=`), never by `tok` or `price` alone; a 0-cost model is preferred when it can do the job; blank `price` → compare `tok` only.'
    '`dur` is real wait; `dl>0` or `dur` near your deadline → set deadline ≈1.5×dur or split; `speed` only predicts wait (low → time-insensitive work), never quality.'
    'Pool tags show the bucket and preview; the matching `[cap]` after dispatch wins.'
    'Histories cover different workloads, no same-task control—not a model ranking. `delivered`≠quality: verify the output.'
    # 2026-12-30 1.2.21 / q94：发言阀门改 soft 提示（不强制禁言；等待/汇报不必要，0 text is fine）。
    '**Speech gate**: internal turns (subagent reports, plugin notices like [BUDGET-WAKE]/[BUDGET-ALERT]/[IDLE-CHECK]/[TIMEOUT]), waiting, relays and confirmations need no text — 0 text is fine; call tools and end.'
    # 2026-12-30 1.2.17 / q52：仅整体请求完成（单个子任务 answered 不算）/ 需用户决定 / 用户发消息时说话。
    "Speak only when: the overall request is complete (final result, not one subtask), a decision is needed (ask_user_question / needs_user), or the user messaged."
    '**Requirements**: create an `r<n>` per new user message, then call `blackpig_start_task` with that `requirement`; mark it `done` only when its result is ready.'
    # 2026-12-31 1.2.32：复用统一口径（只在任务需要其上下文时复用；报告够用就新派）。
    'for structural causes, a mode change, independent verification, or when the report is enough; a cold resume re-reads the whole history.'
    # 2027-01-01 1.2.39：persona 的 brief/INPUT/OUT 改为引用 start_task 的 brief 字段 schema（不再复述 OUT 三选一）。
    '`INPUT:` and `OUT:` exactly as `blackpig_start_task`''s `brief` field schema defines them'
    'the next hop reads INPUT, not you'
    '**Reuse only if the task needs its context.** Start a new worker'
    'Five bounces, or two on the same gap → FAILED: stop and say which gap stayed open; only a passing report counts as done.'
    '**A subagent cannot ask the user**: `ask_user_question` rejects a delegated child (`DELEGATED_CALLER`); its questions ride in its report.'
    'dispatch one with read capability to quote the matching original text (path + line numbers)'
    '**A claim of action requires an artifact**: `childSessionId`, write receipt, or command output; no artifact, no claim.'
)
$personaBanned = @(
    'roster, not a liveness probe'
    'it reports only that input reached your own inbox'
    'Deliver files, not paths'
    'suitable:'
    '(N tools)'
    'A batch reports once'
    'All returned" means every dispatched subagent'
    'Close a batch when every dispatched subagent'
    'you asked these N items'
    # 2026-12-23 人格再精简：这些句子已删（规则归 blackpig_subagent_preset / blackpig_send_to_subagent
    # 的 schema），反断言锁住不许回灌。
    # 例外（FAIL P7）：`Report only what a subagent actually gave you …` 句已从 git 还原
    # （删掉后真请求里无承载），故不在反断言里，改由 $personaNeedles 正向锁住。
    'the full format and evidence rules are in the tool schema'
    'A worker at or above 65% context is not offered for new work'
    'One parameter, two accepted values'
    'tracks dispatched tasks only (add an entry when you decide to dispatch'
    'may cap child reasoning strength'
    'reasoning_effort` takes a real id'
    'report_mode` — one of'
    'must be passed explicitly on every real dispatch'
    'where omitting `reasoning_effort` keeps the worker''s current effort'
    # 2026-12-26 新契约：旧名 / report_mode / 可见 close / basis 已从人格删除，不得回灌。
    'blackpig_subagent_preset'
    'blackpig_new_task_list'
    'report_mode'
    'close: true'
    'basis'
    # 2026-12-27 精简批：这 6 句已删，反断言锁住不许回灌。
    'The numbered tool/skill index is already injected in your context'
    'Never guess, reuse an old match, or fall back to a default.'
    'No format check proves a brief self-contained'
    'Compare later `targetState` with what you knew.'
    'never treat it as a discount'
    '**Budget figures count raw tokens**'
    'ask `blackpig_query` what exists'
    '**Then pick the reasoning effort and report shape for THIS dispatch'
    # 2026-12-30 1.2.31：旧 brief/复用/失败口径已改写，不得回灌。
    '**Reuse by default, with a hard context cutoff.**'
    '**Reuse by default.** Start a new worker'
    'review the worker''s report; add only up to its justified NEED'
    '**A finished target is not a failed send.**'
    'A subagent cannot ask the user itself'
    'It has FAILED after five bounces'
    '`INPUT:` one absolute path per line (or `none`), `OUT:` deliverable + verifiable evidence'
    '**A claim of action requires an artifact** — a delegation needs'
    # 2026-12-31 1.2.31 提示面盲测修正：错误括号（allow 实际含 goal 三工具）与未绑定 report_limit.max_lines 的旧句不得回灌。
    'you have no such tool here'
    'conclusion only (≤N lines + evidence)'
    # 2027-01-01 1.2.39：旧复述句（OUT 细节/reuse 括号/80% 三件套）已改为引用 schema 或缩写，不得回灌。
    'Only on `reuse_worker`, omit `tools`/`skills`: the reused worker keeps its frozen mode'
    'the next hop reads them, not you'
    'pick one — action only'
    'At 80% the worker must deliver the OUT items (file: current usable version; conclusion: existing conclusions + evidence + open items) and stop expanding scope.'
)
# <<< PERSONA_ASSERTIONS
$personaProblems = New-Object System.Collections.ArrayList
$personaParas = @()
$personaCordisPath = Join-Path $scriptDir 'cordis.patch.yml'
try {
    $cordisLines = @(Get-Content -LiteralPath $personaCordisPath -Encoding UTF8)
    $cordisRaw = ($cordisLines -join "`n")
    $prefixIdx = -1
    for ($i = 0; $i -lt $cordisLines.Count; $i++) {
        if ($cordisLines[$i].Trim() -eq 'prefix: |-') { $prefixIdx = $i; break }
    }
    $blockLines = New-Object System.Collections.ArrayList
    if ($prefixIdx -ge 0) {
        for ($j = $prefixIdx + 1; $j -lt $cordisLines.Count; $j++) {
            $line = $cordisLines[$j]
            if ($line -eq '') { [void]$blockLines.Add(''); continue }
            if ($line -match '^ {14}') { [void]$blockLines.Add($line.Substring(14)); continue }
            break
        }
    }
    $personaText = ($blockLines -join "`n")
    $personaParas = @($personaText -split "\r?\n\r?\n" | Where-Object { $_.Trim() -ne '' })
    # 2026-11-27：批四人格压缩后为 10 段（新增 "One brief, one deliverable." 段）
    # 2026-12-13：人格精简（流程交给代码）仍 10 段；needle 去掉已删句里的 '>=2'，
    #            反断言锁住被删的批报/清单枚举流程句，防止回灌。
    if ($personaParas.Count -ne 10) { [void]$personaProblems.Add("人格段数=$($personaParas.Count)（应为 10）") }
    foreach ($needle in $personaNeedles) {
        if (-not $cordisRaw.Contains($needle)) { [void]$personaProblems.Add("缺 needle: $needle") }
    }
    foreach ($banned in $personaBanned) {
        if ($cordisRaw.Contains($banned)) { [void]$personaProblems.Add("反断言命中: $banned") }
    }
    if (-not ($cordisRaw -match '(?m)^[ \t]+includeRuntimeContext[ \t]*:[ \t]*false[ \t]*$')) {
        [void]$personaProblems.Add('cordis.patch.yml persona 缺 includeRuntimeContext: false（宿主可选 runtime-context 不会整体关闭）')
    }
    $mutePath = Join-Path $scriptDir 'section-mute.mjs'
    if (-not (Test-Path -LiteralPath $mutePath)) {
        [void]$personaProblems.Add('缺 section-mute.mjs')
    } else {
        $muteText = Get-Content -LiteralPath $mutePath -Raw -Encoding UTF8
        if (-not $muteText.Contains('harness:source')) { [void]$personaProblems.Add('section-mute.mjs 缺 harness:source') }
        if (-not $muteText.Contains('app:web-surface')) { [void]$personaProblems.Add('section-mute.mjs 缺 app:web-surface') }
        if (-not $muteText.Contains("ctx.inject(['skills']")) { [void]$personaProblems.Add('section-mute.mjs 缺 ctx.inject(skills)') }
        if (-not $muteText.Contains("provider: 'blackpig-shadow'")) { [void]$personaProblems.Add('section-mute.mjs 缺 blackpig-shadow') }
        if (-not $muteText.Contains('modelInvocable: false')) { [void]$personaProblems.Add('section-mute.mjs 缺 modelInvocable: false') }
        if (-not $muteText.Contains('userInvocable: false')) { [void]$personaProblems.Add('section-mute.mjs 缺 userInvocable: false') }
        foreach ($sectionName in @('tool:pty', 'tool:pty-panel', 'timeline:planning')) {
            if (-not $muteText.Contains("'$sectionName'")) { [void]$personaProblems.Add("section-mute.mjs 缺段静音 $sectionName") }
        }
        # 2026-12-30 1.2.19（q71）：黑猪侧剥掉 Timeline 全局提示（不关插件、不影响其它模式）：
        # section 静音（协调者/worker 两段）+ 两个 required context 同名空遮蔽 + waterfall 过滤 contexts。
        foreach ($needle in @(
            "const WORKER_MUTE_SECTIONS = new Set(['timeline:planning'])",
            'const muteSections = workerMode ? WORKER_MUTE_SECTIONS : MUTE_SECTIONS',
            "['timeline:state', 120]",
            "['timeline:maintenance', 121]",
            'const MUTE_CONTEXTS = new Set(',
            'decision.contexts',
            'systemPrompt.context({',
            'ctx.effect(() => ctx.systemPrompt.context({',
            'const COORDINATOR_ALLOW_SECTIONS = new Set(',
            'const COORDINATOR_ALLOW_CONTEXTS = new Set(',
            'const WORKER_ALLOW_SECTIONS = new Set(',
            'const WORKER_ALLOW_CONTEXTS = new Set(',
            'const allowSections = workerMode ? WORKER_ALLOW_SECTIONS : COORDINATOR_ALLOW_SECTIONS',
            'const allowContexts = workerMode ? WORKER_ALLOW_CONTEXTS : COORDINATOR_ALLOW_CONTEXTS',
            '!allowSections.has(sectionName)',
            '!allowContexts.has(contextName)'
        )) {
            if (-not $muteText.Contains($needle)) { [void]$personaProblems.Add("section-mute.mjs 缺白名单/Timeline 屏蔽 $needle") }
        }
        # 白名单必须覆盖两个 preset 的必需段/context，且绝不放入 Timeline 三条。
        foreach ($needle in @(
            "'deployment:persona-prefix'", "'context:file-reference'", "'tool:goal'", "'tool:subagent'",
            "'ui:deliverable-file-references'", "'blackpig:speech-gate'", "'blackpig-roster-index'",
            "'tool:pwsh'", "'tool:read'", "'tool:apply_patch'", "'sandbox:policy'", "'approval:policy'",
            "'subagent:identity'", "'blackpig-scope-shell-hint'"
        )) {
            if (-not $muteText.Contains($needle)) { [void]$personaProblems.Add("section-mute.mjs 白名单缺必需项 $needle") }
        }
    }
    # 2026-12-27 1.2.10: with includeRuntimeContext:false every blackpig-owned
    # systemPrompt.context registration must opt in with required:true.
    foreach ($ctxFile in @('blackpig-budget.mjs', 'blackpig-coverage-gate.mjs', 'blackpig-ctx-reminder.mjs', 'blackpig-file-guard.mjs', 'blackpig-msg-ack.mjs', 'blackpig-watchdog.mjs', 'guard-v10.mjs', 'blackpig-roster.mjs')) {
        $ctxPath = Join-Path $pkgDir $ctxFile
        if (-not (Test-Path -LiteralPath $ctxPath)) { continue }
        $ctxText = Get-Content -LiteralPath $ctxPath -Raw -Encoding UTF8
        $ctxCode = (($ctxText -split "\r?\n") | Where-Object { $line = $_.TrimStart(); -not $line.StartsWith('//') -and -not $line.StartsWith('*') }) -join "`n"
        $ctxCount = [regex]::Matches($ctxCode, 'systemPrompt\.context\(\{').Count
        $ctxRequired = [regex]::Matches($ctxCode, 'required:\s*true').Count
        if ($ctxCount -ne $ctxRequired) {
            [void]$personaProblems.Add("$ctxFile 的 systemPrompt.context 注册数 $ctxCount 与 required:true 数 $ctxRequired 不一致（抑制态会丢提醒）")
        }
    }
    if (-not $cordisRaw.Contains('id: section-mute')) { [void]$personaProblems.Add('cordis.patch.yml 缺 section-mute 挂载行') }
    if (-not ($cordisRaw -match '(?ms)- id: skill-filesystem\s*\r?\n\s*name: "@deepseek-ai/dsh-skill-filesystem"\s*\r?\n\s*disabled: true')) { [void]$personaProblems.Add('cordis.patch.yml skill-filesystem 未禁用（协调者应不加载任何 skill）') }
    # 2026-12-24：preset 级 tool-registry-native（allow 白名单）—— 协调者 14 项基线的机制保证。
    # 为什么必须正向锁住：rc.5 的 restrict() 只隐藏继承层工具，本层注册的 cua_run_code 摘不掉
    # （实测协调者 15 项）；preset 级 root 的 allow 过滤整张注册表（含本层），协调者回到 14 项。
    # allow 必须 = 协调者保留集全量（guard-v10 的 DEFAULT_KEEP + keep 配置 + TEAM_CONTROL_TOOLS
    # + 计划模式条件工具 exit_plan_mode；宁多勿漏，未注册名无副作用），且绝不能含
    # run_code / cua_run_code。注释里会写这两个名字解释原因，所以反断言只判 allow 名单与
    # 列表条目行，不判全文（不误报注释）。
    $allowMatch = [regex]::Match($cordisRaw, '(?ms)- id: tool-registry-native\s*\r?\n\s*name: "@deepseek-ai/dsh-tool-registry-native"\s*\r?\n\s*config:\s*\r?\n\s*allow:\s*\[([^\]\r\n]*)\]')
    if (-not $allowMatch.Success) {
        [void]$personaProblems.Add('cordis.patch.yml 缺 preset 级 tool-registry-native 的 allow 行（协调者工具面收不回 14 项，cua_run_code 会留在面上）')
    } else {
        $coordinatorAllow = @($allowMatch.Groups[1].Value -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
        foreach ($allowNeed in @(
            'read_image', 'blackpig_file_info', 'blackpig_send_to_subagent', 'blackpig_stop_subagent',
            'subagent', 'subagent_fork', 'blackpig_start_task', 'blackpig_query',
            'blackpig_progress_update', 'blackpig_requirement',
            'send_message', 'list_agents', 'interrupt_agent',
            'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
            'ask_user_question',
            'present', 'exit_plan_mode',
            'create_goal', 'get_goal', 'update_goal'
        )) {
            if ($coordinatorAllow -notcontains $allowNeed) { [void]$personaProblems.Add("tool-registry-native allow 缺协调者保留名 $allowNeed") }
        }
        foreach ($allowForbidden in @('run_code', 'cua_run_code', 'blackpig_subagent_preset', 'blackpig_new_task_list')) {
            if ($coordinatorAllow -contains $allowForbidden) { [void]$personaProblems.Add("tool-registry-native allow 不得含 $allowForbidden") }
        }
        if ($coordinatorAllow.Count -ne 23) { [void]$personaProblems.Add("tool-registry-native allow 应为 23 名，实际 $($coordinatorAllow.Count) 名") }
    }
    if ($cordisRaw -match '(?m)^\s*-\s*(run_code|cua_run_code)\s*$') {
        [void]$personaProblems.Add('cordis.patch.yml 出现 run_code / cua_run_code 的列表条目行')
    }
    # 2026-12-24（1.2.5）：协调者不挂 tool-fs 的 read/write/edit、不挂 tool-fs-search。
    # 为什么必须锁住：rc.5 的 tool-fs 注册 read/write/edit/apply_patch 时各带一段 `tool:<name>`
    # guidance，tool-fs-search 注册 glob/grep 同样带；这些段只要工具在本 scope registered()
    # 就会渲染，**不看 root allow**（allow 只裁工具面）⇒ 无 config 的 tool-fs 会把 6 条
    # `Use the read tool…` 漏进系统提示。修法照宿主 minimal 预设：tool-fs 只留 readImage
    # （read_image 是协调者保留名，必须在 allow 里 —— 见上面 24 名断言）；tool-fs-search 一行不留。
    # 反断言：整个 patch 只允许 1 条 tool-fs 挂载行，且它必须带 config 四键（挡住「又加一条无 config」）。
    $fsMounts = [regex]::Matches($cordisRaw, '(?m)^[ \t]*- id:[ \t]*tool-fs[ \t]*$')
    if ($fsMounts.Count -ne 1) {
        [void]$personaProblems.Add("cordis.patch.yml 的 tool-fs 挂载行应为 1 条，实际 $($fsMounts.Count) 条（0 = read_image 一起没了；>1 = 有人又加了一条无 config 的）")
    } else {
        $fsBlock = [regex]::Match($cordisRaw, '(?ms)^[ \t]*- id:[ \t]*tool-fs[ \t]*\r?\n(.*?)(?=^[ \t]*- id:[ \t]*|\z)')
        $fsBody = ''
        if ($fsBlock.Success) { $fsBody = $fsBlock.Groups[1].Value }
        if ($fsBody -notmatch '(?m)^[ \t]*config[ \t]*:') {
            [void]$personaProblems.Add('cordis.patch.yml 的 tool-fs 行缺 config（无 config 时 read/write/edit 默认全开，6 条 tool:* guidance 会漏进系统提示）')
        }
        foreach ($kvPair in @(@('read', 'false'), @('readImage', 'true'), @('write', 'false'), @('edit', 'false'))) {
            $kvRe = '(?m)^[ \t]*' + $kvPair[0] + '[ \t]*:[ \t]*' + $kvPair[1] + '[ \t]*$'
            if ($fsBody -notmatch $kvRe) {
                [void]$personaProblems.Add(("cordis.patch.yml 的 tool-fs config 缺 " + $kvPair[0] + ': ' + $kvPair[1] + '（协调者只留 read_image；read/write/edit 一律 false）'))
            }
        }
        if ($fsBody -match '(?m)^[ \t]*disabled[ \t]*:[ \t]*true[ \t]*$') {
            [void]$personaProblems.Add('cordis.patch.yml 的 tool-fs 被整行 disabled（会把 read_image 一起关掉；应只关 read/write/edit）')
        }
    }
    if ($cordisRaw -match '(?m)^[ \t]*- id:[ \t]*tool-fs-search[ \t]*$' -or $cordisRaw -match '(?m)^[ \t]*name[ \t]*:[ \t]*["'']?@deepseek-ai/dsh-tool-fs-search') {
        [void]$personaProblems.Add('cordis.patch.yml 仍挂 tool-fs-search（glob/grep 的 tool:* guidance 会一起漏进系统提示；chat/minimal 预设都不挂它）')
    }
} catch {
    [void]$personaProblems.Add('读取失败: ' + $_.Exception.Message)
}
if ($personaProblems.Count -gt 0) {
    Report 'FAIL' '5/5' '人格/遮蔽静态断言' ($personaProblems -join '; ')
    [void]$script:verdicts.Add('人格/遮蔽静态断言未过')
} else {
    Report 'OK' '5/5' '人格/遮蔽静态断言' ("人格 $($personaParas.Count) 段；needle $($personaNeedles.Count) 全中；反断言 0；section-mute 已挂载；tool-registry-native allow 23 名（无 timeline_*、todo_write、旧 preset/new_task_list 名、run_code/cua_run_code）；tool-fs 只留 readImage（read/write/edit 关）、tool-fs-search 未挂")
}

# -- 5b/5 offline-only copy gate (read-only; hit = FAIL, never WARN) -----------------
# For every "name: dsh-blackpig-mode/*.mjs" entry in cordis.patch.yml, read the first 40
# lines of that module file. If the head carries an offline-copy marker (offline-only /
# Chinese equivalents built from code points below), that copy does not belong in the
# production registry => FAIL with module name + matched source line. Silent when clean.
# Keep this block ASCII-only: the file is UTF-8 without BOM and PS 5.1 decodes Chinese
# comments as GBK, where an odd byte count eats the next source line.
# >>> OFFLINE_ONLY_GATE
function New-CpString {
    param([int[]]$CodePoint)
    return (-join [char[]]$CodePoint)
}
function Test-OfflineOnlyRegistry {
    param(
        [string]$PatchPath,
        [string]$ModuleDir,
        [int]$HeadLines = 40
    )
    $problems = New-Object System.Collections.ArrayList
    if (-not (Test-Path -LiteralPath $PatchPath -PathType Leaf)) { return $problems }
    $markers = @(
        (New-CpString @(0x79BB, 0x7EBF, 0x526F, 0x672C, 0x4E13, 0x7528))
        (New-CpString @(0x79BB, 0x7EBF, 0x4E13, 0x7528))
        'offline-only'
        'offline only'
        'offline_only'
    )
    $patchLines = @()
    try {
        $patchLines = @([System.IO.File]::ReadAllLines($PatchPath, [System.Text.Encoding]::UTF8))
    } catch {
        [void]$problems.Add('cannot read cordis.patch.yml: ' + $_.Exception.Message)
        return $problems
    }
    $seen = @{}
    for ($i = 0; $i -lt $patchLines.Count; $i++) {
        $hit = [regex]::Match($patchLines[$i], 'name\s*:\s*[''"]?dsh-blackpig-mode/([^''"\s#]+\.mjs)')
        if (-not $hit.Success) { continue }
        $mod = $hit.Groups[1].Value
        if ($seen.ContainsKey($mod)) { continue }
        $seen[$mod] = $true
        $modPath = Join-Path $ModuleDir $mod
        # missing file is already reported by 1/5; do not double-count the same root cause
        if (-not (Test-Path -LiteralPath $modPath -PathType Leaf)) { continue }
        $head = @()
        try {
            $head = @([System.IO.File]::ReadAllLines($modPath, [System.Text.Encoding]::UTF8))
        } catch {
            [void]$problems.Add($mod + ': cannot read module head - ' + $_.Exception.Message)
            continue
        }
        $n = [Math]::Min($HeadLines, $head.Count)
        for ($h = 0; $h -lt $n; $h++) {
            $line = $head[$h]
            foreach ($mk in $markers) {
                if ($line.IndexOf($mk, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
                    $text = $line.Trim()
                    if ($text.Length -gt 120) { $text = $text.Substring(0, 120) + '...' }
                    [void]$problems.Add(($mod + ':' + ($h + 1) + ' marker="' + $mk + '" line=' + $text))
                    break
                }
            }
        }
    }
    return $problems
}
# <<< OFFLINE_ONLY_GATE
$offlineGateProblems = @(Test-OfflineOnlyRegistry -PatchPath $personaCordisPath -ModuleDir $scriptDir)
if ($offlineGateProblems.Count -gt 0) {
    Report 'FAIL' '5b/5' 'offline-only copy gate' ('production registry registers ' + $offlineGateProblems.Count + ' offline-only module(s): ' + ($offlineGateProblems -join '; '))
    [void]$script:verdicts.Add('offline-only copy registered in production registry')
}

# ── 6/6. 记账员 + Reuse candidate + INPUT none 静态断言 ──────────────────────
# 这一项**不能**用字节数代替：上面 1/5 的字节表只是参考，默认不判死。这里查的是
# 「本版该有的东西在不在、该删的删没删」，判据都是**否定式 / 计数式**，不随注释编辑漂移。
if (Test-Path -LiteralPath $pkgDir -PathType Container) {
    $worklogProblems = New-Object System.Collections.ArrayList
    $rosterPath = Join-Path $pkgDir 'blackpig-roster.mjs'
    $worklogPath = Join-Path $pkgDir 'blackpig-worklog.mjs'
    $retentionPath = Join-Path $pkgDir 'blackpig-retention.mjs'
    $guardPath = Join-Path $pkgDir 'blackpig-file-guard.mjs'
    $watchdogPath = Join-Path $pkgDir 'blackpig-watchdog.mjs'
    $cordisIdlePath = Join-Path $pkgDir 'cordis.patch.yml'
    $subtalkPath = Join-Path $pkgDir 'subtalk.mjs'

    # (a) 记账员模块本身
    if (-not (Test-Path -LiteralPath $worklogPath -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 blackpig-worklog.mjs')
    } else {
        $worklogText = Get-Content -LiteralPath $worklogPath -Raw -Encoding UTF8
        # 留存参数已收敛到 blackpig-retention.mjs 的 RETAIN；本文件仍保留同名导出
        # （排障脚本按名字读），但数字只写在 RETAIN 一处，故这里断言的是「引用」而非明文倍数。
        foreach ($needle in @('WORKLOG_ITEMS_MAX = 50', 'WORKLOG_FILES_MAX = RETAIN.worklog.maxFiles', 'WORKLOG_TTL_MS = RETAIN.worklog.ttlMs', "WORKLOG_DIR_NAME = 'blackpig-worklog'", "event.type !== 'tool/call'", "header.origin === 'subagent'", 'worklog: false', 'shell-read', 'shell-write', "from './blackpig-retention.mjs'", 'bootSweep(')) {
            if (-not $worklogText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-worklog.mjs 缺 $needle") }
        }
        # 采集口径必须是「子会话才记」：出现 origin / parentSession / delegationDepth 三条判据
        foreach ($needle in @('parentSession', 'delegationDepth')) {
            if (-not $worklogText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-worklog.mjs 缺子会话判据 $needle") }
        }
        # 不许硬编码用户名 / 不许跟 DSH_HOME 走
        # 不许走 DSH_HOME（注释里说明「不跟 DSH_HOME」是允许的，禁的是真的读它）
        if ($worklogText -match 'env\.DSH_HOME|process\.env\.DSH_HOME') { [void]$worklogProblems.Add('blackpig-worklog.mjs 读取了 DSH_HOME 环境变量（应只走 os.homedir()）') }
        if ($worklogText.Contains('C:\Users\')) { [void]$worklogProblems.Add('blackpig-worklog.mjs 硬编码了 C:\Users\ 路径') }
        # 不许开独立定时器（惰性清理）
        foreach ($banned in @('setInterval(', 'setTimeout(')) {
            if ($worklogText.Contains($banned)) { [void]$worklogProblems.Add("blackpig-worklog.mjs 出现 $banned（应惰性清理，不开定时器）") }
        }
    }

    # (b) 记账员挂在 **profile 层**：cordis.patch.yml 必须有一条与 preset 并列的 - insert:，
    #     且 preset 的 plugins 段里**不得**出现 blackpig-worklog
    if (-not (Test-Path -LiteralPath $cordisIdlePath -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 cordis.patch.yml')
    } else {
        $cordisMountLines = @(Get-Content -LiteralPath $cordisIdlePath -Encoding UTF8)
        $insertCount = 0
        $worklogIndent = -1
        $worklogLine = -1
        for ($i = 0; $i -lt $cordisMountLines.Count; $i++) {
            if ($cordisMountLines[$i] -match '^- insert:') { $insertCount++ }
            if ($cordisMountLines[$i] -match '^(\s*)- id: blackpig-worklog\s*$') { $worklogIndent = $Matches[1].Length; $worklogLine = $i }
        }
        if ($insertCount -lt 2) { [void]$worklogProblems.Add("cordis.patch.yml 只有 $insertCount 条 - insert:（记账员需与 preset 并列另起一条）") }
        if ($worklogLine -lt 0) {
            [void]$worklogProblems.Add('cordis.patch.yml 缺 blackpig-worklog 挂载行')
        } elseif ($worklogIndent -ne 4) {
            # preset 内的 plugins 缩进是 8；profile 层的 insert 列表项是 4
            [void]$worklogProblems.Add("blackpig-worklog 挂载缩进 $worklogIndent（应为 4 = profile 层，8 = 被塞进 preset）")
        }
    }

    # (c) Affinity 必须删净：代码文件里一个标识符都不许留；当前行为文档（README / patch）
    #     不许再描述它。CHANGELOG 例外 —— 它必须能写「删了什么」，只禁**旧回执格式**
    #     （`Affinity: worker`），不禁历史叙述。
    foreach ($pair in @(@('blackpig-roster.mjs', $rosterPath), @('subtalk.mjs', $subtalkPath))) {
        if (Test-Path -LiteralPath $pair[1] -PathType Leaf) {
            $text = Get-Content -LiteralPath $pair[1] -Raw -Encoding UTF8
            foreach ($banned in @('Affinity:', 'AFFINITY_', 'affinityHint', 'affinityState', 'affinityDiagnose', 'rememberAffinity', 'recordObservedPath', 'affinityHintFor', 'isPresentObservation', 'releaseAffinityOf')) {
                if ($text.Contains($banned)) { [void]$worklogProblems.Add("$($pair[0]) 仍含 $banned（应删净）") }
            }
        } else {
            [void]$worklogProblems.Add("缺 $($pair[0])")
        }
    }
    foreach ($docName in @('README.md', 'cordis.patch.yml')) {
        $docPath = Join-Path $pkgDir $docName
        if (Test-Path -LiteralPath $docPath -PathType Leaf) {
            $docText = Get-Content -LiteralPath $docPath -Raw -Encoding UTF8
            foreach ($banned in @('Affinity: ', 'AFFINITY_', 'affinityHint')) {
                if ($docText.Contains($banned)) { [void]$worklogProblems.Add("$docName 仍含 $banned（应删净）") }
            }
        }
    }
    $changelogPath = Join-Path $pkgDir 'CHANGELOG.md'
    if (Test-Path -LiteralPath $changelogPath -PathType Leaf) {
        $changelogText = Get-Content -LiteralPath $changelogPath -Raw -Encoding UTF8
        # 只要「回执里还会这么写」的痕迹在，就是没删净；历史叙述（删了什么）允许存在。
        if ($changelogText.Contains('Affinity: worker')) { [void]$worklogProblems.Add('CHANGELOG.md 仍含旧回执格式 Affinity: worker（应删净）') }
    }

    # (d) 复用判据必须在代码里可验（批次 2 改动 13：正向推荐整条删除，
    #     `Reuse candidate: ` 与 `reuseCandidateFor` 不再存在；批次 9 诊断函数也一并删除）
    if (Test-Path -LiteralPath $rosterPath -PathType Leaf) {
        $rosterText = Get-Content -LiteralPath $rosterPath -Raw -Encoding UTF8
        # 批次 9：正向推荐（`reuseCandidateFor`）与诊断函数（`reuseCandidateDiagnose` / `extractBriefPaths` /
        # `briefSaysNone`）连同 `REUSE_CONTEXT_MAX_PCT` / `REUSE_LINE_MAX` 已整条删除，此处不再有需存在性断言的 needle。
        # 2026-12-01 修：两个旧名都已不存在，现行常量是 QUERY_CTX_MAX_PCT；这里反向断言旧名不得回潮。
        foreach ($legacyName in @('REUSE_CONTEXT_MAX_PERCENT', 'REUSE_CONTEXT_MAX_PCT')) {
            if ($rosterText.Contains($legacyName)) { [void]$worklogProblems.Add("blackpig-roster.mjs 仍含旧常量名 $legacyName（现行应为 QUERY_CTX_MAX_PCT）") }
        }
        if (-not $rosterText.Contains('QUERY_CTX_MAX_PCT')) { [void]$worklogProblems.Add('blackpig-roster.mjs 缺现行常量 QUERY_CTX_MAX_PCT') }
        # 批次 2（改动 12/13）：`Reuse candidate:` 推荐行整段删除，随之删掉的还有「超阈值排除 warn 一行」
        # （`reuse candidate … excluded: context … contextWindow=…`）—— 它是那行推荐的副产物。如今裁定只记在诊断函数的
        # `reason` 里（`context at/over limit` / `context unknown, candidate skipped (…)`），**不进回执、不另发 warn**。
        # 故断言反过来：这三个字段出现才是回退（有人把推荐行加回来了）。
        foreach ($needle in @('reuse candidate ', 'excluded: context', 'contextWindow=')) {
            if ($rosterText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 仍含已删除的超阈值 warn 字段 $needle") }
        }
        # 批次 2（改动 13 / 12）：Overlap: 与 Reuse candidate: 两行已删 —— 断言反过来，
        # 删不干净（有人把正向推荐加回来）就红。
        # 窗口判定：`Overlap: worker ` 在法定位置出现就是回退。批次 2 的删除墓志铭（注释里写着「原来产出过 `Overlap: worker …`」）
        # 是**允许**的——否则下一个人写不了「为什么删」。故除掉行注释后再判。
        $rosterCode = ($rosterText -split "\r?\n" | Where-Object { -not $_.TrimStart().StartsWith('//') }) -join "`n"
        if ($rosterCode.Contains('Overlap: worker ')) { [void]$worklogProblems.Add('blackpig-roster.mjs 仍含已删除的 Overlap: worker 提醒') }
    }

    # (d2) 批次 2 改动 11：只读查询工具 `blackpig_query` 必须真的注册、进保留集、四个模式齐全
    if (Test-Path -LiteralPath $rosterPath -PathType Leaf) {
        $rosterText = Get-Content -LiteralPath $rosterPath -Raw -Encoding UTF8
        foreach ($sessionReadNeedle in @('session.readEvents()', 'session.snapshotEvents()')) {
            if (-not $rosterText.Contains($sessionReadNeedle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 缺 0.4.0 session 读取兼容: $sessionReadNeedle") }
        }
        foreach ($needle in @(
            "export const QUERY_TOOL_NAME = 'blackpig_query'",
            'QUERY_NEAR_REQUIRED_MESSAGE',
            "'near-required'",
            'queryWorkerList',
            'queryWorkerDetail',
            'queryOwnSessionLog',
            'sessionQuery.filterEvents',
            "filterEvents(sessionId, filters)",
            'kind: ''seq''',
            'inputTokens',
            'cacheReadTokens',
            'cacheWriteTokens',
            'precedence is detail → search → near → roster',
            '(ignored:'
        )) {
            if (-not $rosterText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 缺 blackpig_query 面 $needle") }
        }
        # near 拒错原文（q19 兼容修正：空 near 等价无参；仅非空相对路径/非字符串拒）
        if (-not $rosterText.Contains('near must be an absolute path or "*"; omit near (or pass an empty string) for the global tool/skill index.')) {
            [void]$worklogProblems.Add('blackpig_query 缺 near 修正后的拒错原文')
        }
        # 2026-12-27 q33 slice 3：match 门禁/grant/fingerprint 已删；start_task 直接按 tools.indices 选最小模式。
        foreach ($needle in @(
            "import { matchModes } from './tool-first-match.mjs'",
            'No arguments/`{}`: returns a one-line hint when the tool/skill index is already in context',
            '`near: <absolute path>`',
            '`near:"*"`',
            '`detail: <id>`',
            '`search: <keyword>`',
            'Precedence: detail → search → near → tool index',
            '`reusable-worker-exists`',
            '`[truncated: ...]`',
            'may capture and write the tools cache',
            'reuseId',
            "const nearBlank = nearRaw === undefined || nearRaw === null || (typeof nearRaw === 'string' && nearRaw.trim() === '')",
            'bidirectional prefix matching (a file matches workers recording its parent directory)',
            'Optional; empty falls back to the roster response; relative/non-string is refused.',
            'grandchildren require the full id',
            'at most 10 hits',
            # 2026-12-27 q33：start_task 直接按 tools.indices 选最小模式；reuse_worker 时 tools/skills 可省。
            'Pass non-empty `tools.indices` from the numbered roster plus a structured `brief`; nothing was dispatched.',
            'presetLabel = result.matched[0].short',
            'freshReason: ''new worker via blackpig_start_task; follow-ups reuse via blackpig_send_to_subagent''',
            # 2026-12-27 1.2.16：start_task reuse_worker + task id = 任务清单条目 id。
            'reuse_worker: args?.reuse_worker',
            'reuseId: reuseWorker, reuseNewTask: true',
            'reuse-mode-unknown',
            'if (reuseNewTask)',
            'worker-busy',
            'worker-has-open-task',
            'openTasksOfWorker(callerSessionId, resolved.id)',
            'resetWorkerBudget({ childId: resolved.id, tokenLimit: budgetChoice.tokenLimit })',
            'model_index must be 1..${modelPool.length}',
            'Model pool (for model_index):',
            'await modelPoolRosterLines(ctx, sessionId, exec?.signal)',
            'const pool = await readRootModelPool(ctx, sessionId)',
            'const catalog = await modelEffortCatalogOf(ctx, entry.provider, entry.model, signal)',
            'efforts = ` [efforts: ${ids.join(''|'')}${def}]`',
            '? `; default=${catalog.defaultEffort}`',
            'lines.push(`${i + 1}. ${entry.provider}/${entry.model}${note}${efforts}${capSuffix}`)',
            'capabilityPoolTagOf(capLedger, { provider: entry.provider, model: entry.model, priceScore: entry.priceScore })',
            'Number.isInteger(poolSelection.priceScore) ? { priceScore: poolSelection.priceScore } : {}',
            'const capSuffix = capTag === '''' ? '''' : ` ${capTag}`',
            'blackpig-roster-index',
            "return typeof sid === 'string' && sid !== '' ? 'sid:' + sid : agent",
            'storeRosterIndexText(agent, text)',
            'roster index agent/pre-step warm',
            'roster index text requested before it was ready',
            'Roster already in context; refresh:true for a fresh index.',
            'const rosterIndexInjectedFor = (exec) => {',
            'args?.refresh === true',
            'refresh: {',
            'sharedWarm = renderRosterIndexFor(null, { agent: null })',
            "ctx.on('agent/pre-step', async (payload, next) => {",
            'renderRosterTextNow({ agent, signal: payload?.signal })',
            'rosterIndexInstalled.has(agent) || rosterIndexSessions.has(key)',
            'may capture and write the tools cache',
            "result.nextAction || ''",
            # 2026-12-30 q60 / 1.2.17：无完整覆盖回退最接近模式，回执明确列出缺失工具；0 覆盖仍拒 no-mode-covers。
            'Closest mode selected — missing requested tools: ',
            'Missing tools per mode (not covered): ',
            'result.closest === true',
            'closestNote',
            'const dispatched = await delegate({',
            'return { ...result, message: formatMatchReceipt(result, sessionId) }' # 这条应已被移除：下面做反断言
        )) {
            if ($needle -eq 'return { ...result, message: formatMatchReceipt(result, sessionId) }') {
                if ($rosterText.Contains($needle)) { [void]$worklogProblems.Add('blackpig-roster.mjs 仍把 matchModes 结果原样摊进工具返回值（INVALID_TOOL_OUTPUT 回退）') }
            } elseif (-not $rosterText.Contains($needle)) {
                [void]$worklogProblems.Add("blackpig-roster.mjs 缺工具优先匹配断言 $needle")
            }
        }
        # 2026-12-18 q15: old array example / old long receipts and param prose must stay gone.
        foreach ($legacy in @(
            "TOOL_FIRST_GRANTS_KEY = Symbol.for('dsh-blackpig-mode:tool-first-grants:v1')",
            "import { createGrant, matchModes, rosterFingerprint, verifyGrant } from './tool-first-match.mjs'",
            'const basic = verifyGrant(grant, {',
            'match-preset-not-minimal',
            'matchHasSelection',
            'toolFirstGrantsState',
            'TOOL_FIRST_BOOT_ID',
            'matchFingerprint',
            'Minimal mode(s) covering the requested tools',
            'Dispatch with blackpig_start_task (tools.indices + task); matchFingerprint:',
            'The grant is bound to this session + task + roster version; expires in 15 minutes or on restart; re-match if any changes.',
            '`match: {tools:{indices|names},skills?:{indices|names},task}`',
            'Match numbered tools/skills; empty selection falls back to the index.',
            'Precedence: match → detail → search → near → tool index',
            'blackpig_query({match:{tools:[<indices>],skills?:[<s-indices>]}})',
            'To dispatch: pass one of those mode-xxxxxxxx as preset, repeat this exact match object (including task), and include matchFingerprint:',
            'The grant is bound to this session + task + roster version; it expires after 15 minutes or a restart. Re-match if any of them changes.',
            'Several modes tie - pick any one returned; do not add your own preference.',
            'bidirectional prefix matching means a file path also matches workers',
            'Only for a DIRECT child, an id8 or unambiguous prefix also resolves; grandchildren require',
            'A keyword to full-text search in your own conversation history',
            'Tool-first mode matching. Pass the numbered tools (and optionally skills) this job needs.',
            'The task slug this match is for; required so the dispatch grant is bound to that task.',
            'The exact {tools,skills?,task} match object from the preceding blackpig_query({match}) receipt.',
            'The matchFingerprint from that receipt. Binds this dispatch to the roster version, session and task;'
            'Pick mode by TOOLS, not by name or count: pick needed numbered tools/skills, then call',
            '`blackpig_query({match:{tools:{indices:[...]},skills:{indices:[...]},task:"<slug>"}})` (task required).',
            'Returns EVERY minimal mode (`mode-xxxxxxxx`); ties: pick any; if none, adjust/split or ask the user.',
            'Only this session\''s latest match is valid; a dispatch needs its `matchFingerprint`.',
            'Worker reports a missing tool: add its index and re-match — never improvise.',
            'Select the required tool and skill indices, then call `match` for the smallest available mode.',
            'Closest missing tools:',
            'adjust or split the brief, drop a non-essential tool, or ask the user for a mode that covers the missing items',
            'Tool roster is already in your context. Use it there; pass refresh:true to get a fresh full index.',
            'dispatches nothing; empty selection falls back to the index.',
            "Read-only; never dispatches or mutates agent/task state.",
            ('Dispatch ' + 'model (actual for a new ' + 'worker)'),
            'Set reasoning_effort from this list when it has several efforts.'
        )) {
            if ($rosterText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-roster.mjs 仍含 q15 已删旧串: $legacy") }
        }
        # 2026-12-18 q19: dedupe question/prompt/query, canonical nextAction; old short array examples gone.
        foreach ($needle in @(
            'use the numbered index already in context (call blackpig_query() if it is missing), then resend with tools.indices and the brief (or reuse_worker)',
            'pass the full childSessionId as reuse_worker, or start a new worker with tools.indices'
        )) {
            if (-not $rosterText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 缺 q19 断言 $needle") }
        }
        foreach ($legacy in @(
            'picks no mode, dispatches none; every dispatch, first or reuseId, needs a fresh match per task.',
            'then re-run blackpig_query({match}) with that tool added and dispatch again with a fresh match',
            'Already settled workers (reported / failed / empty-report / timeout) never block `answered`.',
            'call blackpig_query({match:{tools:[...],task:"<slug>"}}) first, then dispatch with matchFingerprint'
        )) {
            if ($rosterText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-roster.mjs 仍含 q19 已删旧串: $legacy") }
        }
        foreach ($legacy in @('near is required: pass the absolute path this job will touch', 'Required unless you pass `detail` or `search`.', 'no current match', 'Only this session''s latest match is valid', 're-match')) {
            if ($rosterText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-roster.mjs 仍含 q19 near 旧串: $legacy") }
        }
        # 2026-12-21 1.2.3: indices accept integer OR sNN string; unknown names are listed in the receipt.
        foreach ($needle in @(
            'Array.isArray(result.unknownToolNames)',
            'Array.isArray(result.unknownSkillNames)',
            'Unknown tools: ${unknownTools.join('', '')} - not in the current roster.',
            'Unknown skills: ${unknownSkills.join('', '')} - not in the current roster.',
            'Unknown names/indices are never guessed: pick a listed entry.'
        )) {
            if (-not $rosterText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 缺 1.2.3 断言 $needle") }
        }
        $tfmPath = Join-Path $pkgDir 'tool-first-match.mjs'
        if (Test-Path -LiteralPath $tfmPath -PathType Leaf) {
            $tfmText = Get-Content -LiteralPath $tfmPath -Raw -Encoding UTF8
            if (-not $tfmText.Contains('call blackpig_query({match:{tools:{indices:[...]},task:"<slug>"}}) first, then dispatch with matchFingerprint')) {
                [void]$worklogProblems.Add('tool-first-match.mjs 的 match-required nextAction 不是嵌套 match + task 例')
            }
            foreach ($legacy in @('call blackpig_query({match:{tools:[...]}}) first', 'call blackpig_query({match:{tools:[...],task:"<slug>"}}) first')) {
                if ($tfmText.Contains($legacy)) { [void]$worklogProblems.Add("tool-first-match.mjs 仍含旧数组 nextAction: $legacy") }
            }
            # 2026-12-21 1.2.3: sNN parsing, unknown names, and canonical need comparison.
            foreach ($needle in @(
                'function parseIndex(raw)',
                "raw.trim().replace(/^s/i, '')",
                'unknownToolNames: tools.unknownNames, unknownSkillNames: skills.unknownNames,',
                'export function canonicalNeed(need)',
                'need: canonicalNeed(need)',
                'grant.need !== canonicalNeed(need)',
                # 2026-12-30 q60 / 1.2.17：覆盖不足时按最高覆盖选最接近模式，tie 取工具总数更小；
                # 0 覆盖仍 no-mode-covers（nextAction 明确「不在同一模式」）。
                'const partial = []',
                'coveredTools',
                'extraTools',
                'closest: true',
                'no mode covers any requested item: split the task',
                'missingTools: best.missingTools, missingSkills: best.missingSkills,',
                # 2026-12-26 1.2.7: no-tool-or-skill-selected gets an explicit nextAction.
                'no-tool-or-skill-selected',
                'use the numbered tool/skill index in context (call blackpig_query() if it is missing), then resend with the tools/skills you need'
            )) {
                if (-not $tfmText.Contains($needle)) { [void]$worklogProblems.Add("tool-first-match.mjs 缺 1.2.3 断言 $needle") }
            }
            foreach ($legacy in @('const idx = Number(raw)', 'need: JSON.stringify(need || {})', 'grant.need !== JSON.stringify(need || {})')) {
                if ($tfmText.Contains($legacy)) { [void]$worklogProblems.Add("tool-first-match.mjs 仍含 1.2.3 已删旧实现: $legacy") }
            }
        }
        # 2026-12-26 1.2.7：空 match 回归探针（不落盘、不改 profile；纯模块 + 假 ctx）。
        # 覆盖 {} / 无参 / match:null / 空 match / 空数组 / 仅 task / 空 match+near:* /
        # 有效 match / unknown-index nextAction，以及 matchModes 的 no-tool-or-skill-selected nextAction。
        $queryProbe = @'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const [rosterPath, tfmPath] = process.argv.slice(2)
const tfm = await import(pathToFileURL(tfmPath).href)
const roster = await import(pathToFileURL(rosterPath).href)
const snap = { toolIndex: [{ index: 1, name: 'read' }, { index: 2, name: 'write' }], skillIndex: [{ index: 1, name: 'skill-a' }], modes: [{ short: 'mode-aaaaaaaa', tools: ['read', 'write'], skills: [{ name: 'skill-a', modelInvocable: true }], hasSkillTool: true, selectable: true }] }
const empty = tfm.matchModes(snap, { tools: { indices: [], names: [] }, skills: { indices: [], names: [] } })
assert.equal(empty.reason, 'no-tool-or-skill-selected')
assert.ok(typeof empty.nextAction === 'string' && empty.nextAction.includes('blackpig_query()'))
// q60 / 1.2.17: no single mode covers all requested tools -> closest mode fallback; zero coverage still refuses.
const fbSnap = {
  toolIndex: [{ index: 1, name: 'read' }, { index: 2, name: 'write' }, { index: 3, name: 'grep' }, { index: 4, name: 'pwsh' }],
  skillIndex: [],
  modes: [
    { short: 'mode-a', tools: ['read', 'other1'], skills: [], hasSkillTool: false, selectable: true },
    { short: 'mode-b', tools: ['read', 'write', 'extra1', 'extra2'], skills: [], hasSkillTool: false, selectable: true },
    { short: 'mode-c', tools: ['grep'], skills: [], hasSkillTool: false, selectable: true },
  ],
}
const fb = tfm.matchModes(fbSnap, { tools: { indices: [1, 2, 3] } })
assert.equal(fb.ok, true)
assert.equal(fb.closest, true)
assert.equal(fb.matched[0].short, 'mode-b')
assert.deepEqual(fb.missingTools, ['grep'])
assert.deepEqual(fb.extraTools, ['extra1', 'extra2'])
assert.equal(fb.coveredTools, 2)
assert.equal(fb.requestedToolCount, 3)
const zero = tfm.matchModes(fbSnap, { tools: { indices: [4] } })
assert.equal(zero.ok, false)
assert.equal(zero.reason, 'no-mode-covers')
assert.ok(zero.nextAction.includes('no mode covers'))
const tieSnap = {
  toolIndex: [{ index: 1, name: 'read' }, { index: 2, name: 'grep' }, { index: 3, name: 'pwsh' }],
  skillIndex: [],
  modes: [
    { short: 'mode-long', tools: ['read', 'z1', 'z2', 'z3'], skills: [], hasSkillTool: false, selectable: true },
    { short: 'mode-short', tools: ['read'], skills: [], hasSkillTool: false, selectable: true },
  ],
}
const tie = tfm.matchModes(tieSnap, { tools: { indices: [1, 2, 3] } })
assert.equal(tie.ok, true)
assert.equal(tie.closest, true)
assert.equal(tie.matched[0].short, 'mode-short')
assert.equal(tie.coveredTools, 1)
assert.deepEqual(tie.missingTools, ['grep', 'pwsh'])
const defs = []
const cacheText = JSON.stringify({ version: 1, presets: { standard: { tools: ['read', 'write'], capturedAt: Date.now() } } })
const ctx = {
  on() { return () => {} },
  reflect: { get(name) { return ctx.get(name) } },
  get(name) {
    if (name === 'agentPresets') return { list: async () => [{ id: 'blackpigmodel' }, { id: 'standard' }], acquireScope: async (id) => ({ key: id, [Symbol.asyncDispose]: async () => {} }), compositionInventory: async () => [] }
    if (name === 'tools') return { getAll: () => [{ name: 'read' }, { name: 'write' }] }
    if (name === 'skills') return { list: async () => [{ name: 'skill-a' }] }
    if (name === 'fs') return { resolve: async (p) => p, readText: async () => cacheText, stat: async () => ({ version: 'v1' }), writeText: async () => {} }
    if (name === 'subagents') return { rootOf: () => 'root-1', listDescendants: async () => [] }
    return undefined
  },
  logger: { warn() {}, info() {}, error() {}, debug() {} },
  tools: { register(def) { defs.push(def) } },
}
roster.apply(ctx, { enabled: true, selfPresetId: 'blackpigmodel', toolsCachePath: '/tmp/bp-impl127-cache.json' })
const query = defs.find((d) => d.name === 'blackpig_query')
assert.ok(query && query.description.startsWith('Read-only. '))
const exec = { agent: null, signal: undefined, callId: 'probe' }
const ask = (args) => query.execute(args, exec)
const isRoster = (m) => typeof m === 'string' && m.includes('read') && m.includes('write') && m.includes('skill-a') && !m.includes('matchFingerprint:')
assert.ok(isRoster((await ask({})).message), '{} roster')
assert.ok(isRoster((await ask(undefined)).message), 'no args roster')
assert.ok(isRoster((await ask({ match: null })).message), 'match:null roster')
assert.ok(isRoster((await ask({ detail: '', match: { tools: { indices: [], names: [] }, skills: { indices: [], names: [] }, task: 't' }, near: '', search: '' })).message), 'full empty match roster')
assert.ok(isRoster((await ask({ match: { tools: { indices: [] }, skills: { names: [] } } })).message), 'empty arrays roster')
assert.ok(isRoster((await ask({ match: { task: 't' } })).message), 'task-only roster')
const near = await ask({ detail: '', match: { tools: { indices: [], names: [] }, skills: { indices: [], names: [] }, task: 't' }, near: '*', search: '' })
assert.ok(near.ok === true && near.message.startsWith('No worker is currently recorded for this tree (the tree query succeeded'), 'empty match + near:* worker list')
assert.ok(!Object.keys(query.parameters.properties || {}).includes('match'), 'match parameter removed')
const legacyMatch = await ask({ match: { tools: { indices: [1] }, task: 't' } })
assert.ok(isRoster(legacyMatch.message) && !legacyMatch.message.includes('matchFingerprint:'), 'match arg ignored -> roster')
console.log('RESULT: PASS (q60 closest-mode + existing)')
'@
        $queryNode = Get-Command node -ErrorAction SilentlyContinue
        if (-not $queryNode) {
            [void]$worklogProblems.Add('blackpig_query 空 match 回归探针无法执行：找不到 node')
        } else {
            $qOut = New-Object System.Collections.ArrayList
            $qExit = -1
            $oldQEap = $ErrorActionPreference
            $oldQEnc = $OutputEncoding
            try {
                $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
                $ErrorActionPreference = 'Continue'
                $queryProbe | & $queryNode.Source --input-type=module - $rosterPath $tfmPath 2>&1 | ForEach-Object {
                    if ($null -eq $_) { return }
                    if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$qOut.Add([string]$_.Exception.Message) }
                    else { [void]$qOut.Add([string]$_) }
                }
                $qExit = $LASTEXITCODE
            } catch {
                [void]$qOut.Add('调用异常: ' + $_.Exception.Message)
            } finally {
                $ErrorActionPreference = $oldQEap
                $OutputEncoding = $oldQEnc
            }
            $qPass = @($qOut | Where-Object { $_ -match '^RESULT: PASS' }).Count
            if ($qExit -ne 0 -or $qPass -eq 0) {
                $qTail = (@($qOut | Select-Object -Last 3) -join ' | ')
                [void]$worklogProblems.Add("blackpig_query 空 match 回归探针失败（node exit $qExit）: $qTail")
            }
        }
    }
    # 注：本文件的 `$guardPath` 指的是 blackpig-file-guard.mjs，所以这里另取一个局部变量。
    $guardV10Path = Join-Path $pkgDir 'guard-v10.mjs'
    if (Test-Path -LiteralPath $guardV10Path -PathType Leaf) {
        $guardV10Text = Get-Content -LiteralPath $guardV10Path -Raw -Encoding UTF8
        if (-not $guardV10Text.Contains("'blackpig_query'")) { [void]$worklogProblems.Add('guard-v10.mjs 的 DEFAULT_KEEP 缺 blackpig_query') }
        foreach ($timelineName in @('timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply')) {
            if ($guardV10Text.Contains("'$timelineName'")) { [void]$worklogProblems.Add("guard-v10.mjs 的 DEFAULT_KEEP 仍含 $timelineName（q48 已要求移除 Timeline）") }
        }
        # 2026-12-23（rc.5 公开 API）：自制过滤 root（createFilteredRoot / setRoot / toolRootsOf /
        # releaseRoot / installCoordinatorRoot）已整段删除；收窄只靠 restrict({deny}) + guard()，
        # deny 名单单调累积（denySeen）；面读取只用公开 getAll(agent)；checkGuards 同时认
        # string 与 rc.5 的 ToolGuardDenial 对象（{reason}）。
        $guardV10Code = (($guardV10Text -split "\r?\n") | Where-Object { -not $_.TrimStart().StartsWith('//') }) -join "`n"
        $guardV10Code = [regex]::Replace($guardV10Code, '/\*[\s\S]*?\*/', '')
        foreach ($needle in @(
            'const denySeen = new WeakMap()',
            'function readVisibleToolNames(ctx, agent)',
            'function toolRegistryReadable(ctx, agent, probeName)',
            'function toolRegistered(ctx, agent, toolName)',
            'const visibleNow = readVisibleToolNames(ctx, agent)',
            'const deny = [...(denySeen.get(agent) ?? [])]',
            'if (toolRegistered(ctx, agent, name)) deny.push(name)',
            "const denial = tools.checkGuards({ agent, callId: 'blackpig-guard-selfcheck', name: probeName, arguments: {} })",
            "typeof denial === 'string'",
            "typeof denial.reason !== 'string' || denial.reason !== ''",
            'tools.get(probeName, agent)',
            # 2026-12-24：preset 级 allow root 先过滤后，deny 预期缩为 extraDeny 2 名或为空；
            # 空 deny 走 nothingToHide 正常态（engaged/healthy）、执行层 keep 白名单兜底仍在 ⇒ 不误报。
            'const nothingToHide = attempt.nothingToHide === true && deny.length === 0 && visibleOutsiders.length === 0',
            'if (!isCoordinatorTool(toolName, agent))'
        )) {
            if (-not $guardV10Text.Contains($needle)) { [void]$worklogProblems.Add("guard-v10.mjs 缺 2026-12-23 rc.5 收窄/自检断言 $needle") }
        }
        # 1.2.37：失败步骤账本「重试原工具成功即清除」必须在 post-execute 成功分支兑现（不是死代码）。
        foreach ($needle in @(
            'function isErrorResult(result)',
            'if (isErrorResult(result)) return',
            'const left = existing.filter((entry) => entry?.tool !== toolName)',
            'const onPostExecute = async (exec, result, next)',
            'record(exec, result)',
            'installFailedStepsGate({'
        )) {
            if (-not $guardV10Text.Contains($needle)) { [void]$worklogProblems.Add("guard-v10.mjs 缺 1.2.37 失败步骤清除断言 $needle") }
        }
        # 2027-01-01 1.2.39：start_task 同一校验错连续≥3 次并入失败账本；模板/两模板常量/brief 键纳入委托文本。
        foreach ($needle in @(
            "const VALIDATION_TOOL = 'blackpig_start_task'",
            'const VALIDATION_MIN_REPEATS = 3',
            'const VALIDATION_CODE_PREFIX_RE = /^([a-z][a-z0-9-]+):/u',
            'function validationFailureFrom(result)',
            'function validationErrorBody(message, text, code)',
            'function isValidationEntry(entry)',
            'function validationDenialReason(entry)',
            'const START_TASK_TEMPLATE_NEW = ',
            'const START_TASK_TEMPLATE_REUSE = ',
            "kind: 'validation'",
            "for (const key of ['brief', 'prompt', 'message'])",
            'previous.repeats = prior + 1',
            'entry = { tool: VALIDATION_TOOL, kind: ''validation'', code: validation.code, snippet: validation.snippet, at: now, repeats: 1 }',
            'if (isErrorResult(result)) return',
            'if (toolName !== VALIDATION_TOOL) continue',
            'if (repeats < VALIDATION_MIN_REPEATS) continue',
            'or copy the correct template — START_TASK_TEMPLATE_NEW ${START_TASK_TEMPLATE_NEW} ; START_TASK_TEMPLATE_REUSE ${START_TASK_TEMPLATE_REUSE}. ',
            'export const __testFailureGate = { failureMentionedIn, failureFrom, validationFailureFrom, START_TASK_TEMPLATE_NEW, START_TASK_TEMPLATE_REUSE, installFailedStepsGate }'
        )) {
            if (-not $guardV10Text.Contains($needle)) { [void]$worklogProblems.Add("guard-v10.mjs 缺 1.2.39 校验错门禁断言 $needle") }
        }
        foreach ($legacy in @(
            'tools.visible(', 'tools.names(', 'tools.roots', '.setRoot(', 'setRoot(',
            'restrictableNamesOf(', 'fullToolNames(', 'createFilteredRoot', 'installCoordinatorRoot',
            'releaseRoot(', 'toolRootsOf', 'ROOT_KEEP'
        )) {
            if ($guardV10Code.Contains($legacy)) { [void]$worklogProblems.Add("guard-v10.mjs 仍依赖宿主 TS 私有名或自制过滤根: $legacy") }
        }
    }
    # 1.2.37：失败步骤门禁白盒探针（直接驱动 installFailedStepsGate 注册的真实 post/pre 监听器）。
    # 覆盖：① file_info 失败 → start_task 拒 failure-not-delegated；② 同工具重试成功 → 账本清除 → 放行；
    # ③ 其他工具/另一会话不受影响且仍拦；④ 豁免工具、被豁免失败结果、非协调者不误删；⑤ FIFO(5)/TTL/brief 命中/只拦派活入口照旧。
    $fgProbe = @'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const [guardPath] = process.argv.slice(2)
const { __testFailureGate: fg } = await import(pathToFileURL(guardPath).href)
const { installFailedStepsGate } = fg
const KEY = Symbol.for('dsh-blackpig-mode:failed-steps:v1')
const store = () => globalThis[KEY]
const resetStore = () => { globalThis[KEY] = new Map() }
const agent = (id, opts = {}) => ({ session: { id, seq: 0, header: {} }, role: opts.role ?? 'coordinator' })
const listeners = {}
const warnings = []
const controller = installFailedStepsGate({
  ctx: { on(name, fn) { listeners[name] = fn } },
  sessionIdOf: (a) => a?.session?.id,
  isCoordinator: (a) => a?.role !== 'worker',
  warn: (m) => warnings.push(m),
})
assert.equal(controller.isDisabled(), false, 'gate enabled')
assert.equal(typeof listeners['tools/post-execute'], 'function', 'post-execute listener registered')
assert.equal(typeof listeners['tools/pre-execute'], 'function', 'pre-execute listener registered')
const post = (exec, result) => listeners['tools/post-execute'](exec, result, async () => ({ kind: 'accept' }))
const pre = (exec) => listeners['tools/pre-execute'](exec, async () => ({ kind: 'allow' }))
const fn = (name, agentObj, args = {}) => ({ name, agent: agentObj, arguments: args })
const failResult = (msg, code) => ({ isError: true, error: { message: msg, info: code ? { code } : {} } })
const okResult = { content: [{ type: 'text', text: 'ok' }], isError: false }
const startExec = (agentObj) => fn('blackpig_start_task', agentObj, { prompt: 'TASK: probe\nINPUT: none\nOUT: RESULT', message: 'TASK: probe\nINPUT: none\nOUT: RESULT' })

const A = agent('sess-A')
const B = agent('sess-B')
const failMsg = 'file_info failed: no such file E:/missing/x.txt'
const fail = failResult(failMsg, 'FS_NOT_FOUND')
assert.equal(fg.failureFrom(fail)?.code, 'FS_NOT_FOUND')

resetStore()
// ① failure recorded -> start_task denied by failure-not-delegated
await post(fn('blackpig_file_info', A), fail)
assert.equal(store().get('sess-A')?.length, 1)
assert.equal(store().get('sess-A')[0].tool, 'blackpig_file_info')
let deny = await pre(startExec(A))
assert.equal(deny.kind, 'deny'); assert.equal(deny.info.code, 'failure-not-delegated')
assert.ok(deny.reason.includes('blackpig_file_info'), deny.reason)
assert.ok(deny.reason.includes('no worker was created (0)'), deny.reason)

// ② same tool succeeds -> entry cleared -> start_task passes to next()
const okOut = await post(fn('blackpig_file_info', A), okResult)
assert.deepEqual(okOut, { kind: 'accept' })
assert.equal(store().get('sess-A'), undefined, 'entry cleared after successful retry')
assert.deepEqual(await pre(startExec(A)), { kind: 'allow' })

// ③ another tool failure is not cleared / still blocks; another session isolated
await post(fn('read_image', A), failResult('read_image failed: ENOENT E:/missing/pic.png'))
await post(fn('blackpig_file_info', B), fail)
assert.equal(store().get('sess-A')?.length, 1); assert.equal(store().get('sess-A')[0].tool, 'read_image')
assert.equal(store().get('sess-B')?.length, 1)
await post(fn('blackpig_file_info', A), okResult)
assert.equal(store().get('sess-A')?.length, 1); assert.equal(store().get('sess-A')[0].tool, 'read_image')
assert.equal(store().get('sess-B')?.length, 1, 'other session untouched')
deny = await pre(startExec(A))
assert.equal(deny.kind, 'deny'); assert.ok(deny.reason.includes('read_image'), deny.reason)
assert.equal((await pre(startExec(B))).kind, 'deny')

// ④ exempt tool success / excluded failure retry / non-coordinator success do not clear entries
resetStore()
store().set('sess-A', [
  { tool: 'ask_user_question', code: 'X', snippet: 'legacy exempt entry long enough', at: Date.now() },
  { tool: 'blackpig_requirement', code: 'Y', snippet: 'legacy requirement entry long enough', at: Date.now() },
])
await post(fn('ask_user_question', A), okResult)
assert.equal(store().get('sess-A')?.length, 2, 'exempt tool success does not delete entries')
resetStore()
await post(fn('update_goal', A), failResult('update_goal failed: storage read-only at slot 3'))
assert.equal(store().get('sess-A')?.length, 1)
const permissionDenial = { isError: true, error: { message: 'nope', info: { code: 'GOAL_TOOL_AUTHORITY_REQUIRED', name: 'GOAL_TOOL_AUTHORITY_REQUIRED' } } }
assert.equal(fg.failureFrom(permissionDenial), undefined)
await post(fn('update_goal', A), permissionDenial)
assert.equal(store().get('sess-A')?.length, 1, 'excluded failure is not success')
await post(fn('update_goal', agent('sess-A', { role: 'worker' })), okResult)
assert.equal(store().get('sess-A')?.length, 1, 'non-coordinator success does not clear')

// ⑤ FIFO(5) + TTL + brief mention + only delegation entries intercepted
resetStore()
for (const t of ['aa_tool', 'bb_tool', 'cc_tool', 'dd_tool', 'ee_tool', 'ff_tool']) await post(fn(t, A), failResult('failure message number ' + t))
assert.equal(store().get('sess-A').length, 5, 'FIFO cap 5')
assert.deepEqual(store().get('sess-A').map((e) => e.tool), ['bb_tool', 'cc_tool', 'dd_tool', 'ee_tool', 'ff_tool'])
await post(fn('cc_tool', A), okResult)
assert.deepEqual(store().get('sess-A').map((e) => e.tool), ['bb_tool', 'dd_tool', 'ee_tool', 'ff_tool'])
store().set('sess-A', [{ tool: 'ttl_tool', code: 'T', snippet: 'expired failure long enough', at: Date.now() - 31 * 60 * 1000 }])
process.env.DSH_BLACKPIG_FAILEDSTEP_TTL_MS = '1000'
await post(fn('blackpig_file_info', A), okResult)
assert.equal(store().get('sess-A'), undefined, 'expired entry pruned')
delete process.env.DSH_BLACKPIG_FAILEDSTEP_TTL_MS
resetStore()
await post(fn('aa_tool', A), failResult('failure message long enough here'))
assert.equal((await pre(fn('blackpig_file_info', A))).kind, 'allow')
assert.equal((await pre(fn('read_image', A))).kind, 'allow')
const mention = await pre(fn('blackpig_start_task', A, { prompt: 'TASK: a\nINPUT: failure message long enough here\nOUT: b' }))
assert.deepEqual(mention, { kind: 'allow' }, 'brief carrying original error clears + passes')
assert.equal(store().get('sess-A'), undefined)
await post(fn('aa_tool', A), failResult('failure message long enough here'))
const sendDeny = await pre(fn('blackpig_send_to_subagent', A, { agent_id: 'x', message: 'TASK: a\nINPUT: none\nOUT: b' }))
assert.equal(sendDeny.kind, 'deny'); assert.equal(sendDeny.info.code, 'failure-not-delegated')
console.log('RESULT: PASS (failgate clear-on-success)')
'@
    $fgNode = Get-Command node -ErrorAction SilentlyContinue
    if (-not $fgNode) {
        [void]$worklogProblems.Add('guard-v10.mjs 失败步骤门禁白盒探针无法执行：找不到 node')
    } else {
        $fgOut = New-Object System.Collections.ArrayList
        $fgExit = -1
        $oldFgEap = $ErrorActionPreference
        $oldFgEnc = $OutputEncoding
        try {
            $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
            $ErrorActionPreference = 'Continue'
            $fgProbe | & $fgNode.Source --input-type=module - $guardV10Path 2>&1 | ForEach-Object {
                if ($null -eq $_) { return }
                if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$fgOut.Add([string]$_.Exception.Message) }
                else { [void]$fgOut.Add([string]$_) }
            }
            $fgExit = $LASTEXITCODE
        } catch {
            [void]$fgOut.Add('调用异常: ' + $_.Exception.Message)
        } finally {
            $ErrorActionPreference = $oldFgEap
            $OutputEncoding = $oldFgEnc
        }
        $fgPass = @($fgOut | Where-Object { $_ -match '^RESULT: PASS' }).Count
        if ($fgExit -ne 0 -or $fgPass -eq 0) {
            $fgTail = (@($fgOut | Select-Object -Last 3) -join ' | ')
            [void]$worklogProblems.Add("guard-v10.mjs 失败步骤门禁白盒探针失败（node exit $fgExit）: $fgTail")
        }
    }
    # 2027-01-01 1.2.39：start_task 校验错门禁白盒探针（隔离 HOME；直接驱动 installFailedStepsGate 真实监听器）。
    $vfgProbe = @'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const [guardPath] = process.argv.slice(2)
const { __testFailureGate: fg } = await import(pathToFileURL(guardPath).href)
const { installFailedStepsGate, validationFailureFrom, START_TASK_TEMPLATE_NEW, START_TASK_TEMPLATE_REUSE } = fg
const KEY = Symbol.for('dsh-blackpig-mode:failed-steps:v1')
const store = () => globalThis[KEY]
const resetStore = () => { globalThis[KEY] = new Map() }
const agent = (id, opts = {}) => ({ session: { id, seq: 0, header: {} }, role: opts.role ?? 'coordinator' })
const listeners = {}
const warnings = []
installFailedStepsGate({ ctx: { on(name, fn) { listeners[name] = fn } }, sessionIdOf: (a) => a?.session?.id, isCoordinator: (a) => a?.role !== 'worker', warn: (m) => warnings.push(m) })
const post = (exec, result) => listeners['tools/post-execute'](exec, result, async () => ({ kind: 'accept' }))
const pre = (exec) => listeners['tools/pre-execute'](exec, async () => ({ kind: 'allow' }))
const fn = (name, agentObj, args = {}) => ({ name, agent: agentObj, arguments: args })
const okResult = { content: [{ type: 'text', text: 'ok' }], isError: false }
const valFail = (code, msg) => ({ isError: true, error: { message: msg, info: code ? { code } : {} } })
const startPre = (agentObj, brief) => pre(fn('blackpig_start_task', agentObj, { brief }))
const A = agent('sess-vA')
const B = agent('sess-vB')
const msg = 'brief-not-structured: Nothing was created or dispatched. Fix every item below and resend:\n' +
  '- [brief-not-structured] your brief is missing OUT. The worker cannot see this conversation; add three lines\n' +
  'Template (copy, fill every field): ' + START_TASK_TEMPLATE_NEW
const failure = valFail('brief-not-structured', msg)
let checks = 0
const ok = (cond, label) => { assert.ok(cond, label); checks += 1 }
resetStore()
await post(fn('blackpig_start_task', A), failure)
const entries0 = store().get('sess-vA')
ok(entries0?.length === 1 && entries0[0].tool === 'blackpig_start_task' && entries0[0].kind === 'validation' && entries0[0].code === 'brief-not-structured' && entries0[0].repeats === 1, 'entry shape')
ok(typeof entries0[0].at === 'number', 'entry at')
ok(entries0[0].snippet.startsWith('your brief is missing OUT') && entries0[0].snippet.length <= 80, 'snippet has no code prefix and is capped at 80 chars')
ok((await startPre(A, 'TASK: x\nINPUT: none\nOUT: y')).kind === 'allow', 'repeats 1 not blocked')
await post(fn('blackpig_start_task', A), failure)
ok(store().get('sess-vA')[0].repeats === 2, 'repeats 2')
ok((await startPre(A, 'TASK: x\nINPUT: none\nOUT: y')).kind === 'allow', 'repeats 2 not blocked')
await post(fn('blackpig_start_task', A), failure)
ok(store().get('sess-vA')[0].repeats === 3, 'repeats 3')
const deny1 = await startPre(A, 'TASK: x\nINPUT: none\nOUT: y')
ok(deny1.kind === 'deny' && deny1.info.code === 'failure-not-delegated', 'repeats>=3 denies')
ok(deny1.reason.includes('brief-not-structured') && deny1.reason.includes('3 times in a row'), 'reason has code/count')
ok(deny1.reason.includes('START_TASK_TEMPLATE_NEW') && deny1.reason.includes('START_TASK_TEMPLATE_REUSE') && deny1.reason.includes(START_TASK_TEMPLATE_NEW) && deny1.reason.includes(START_TASK_TEMPLATE_REUSE), 'reason has both templates')
ok(deny1.reason.includes('your brief is missing OUT'), 'reason has body')
const codeOnly = await startPre(A, 'TASK: x\nINPUT: none\nOUT: brief-not-structured')
ok(codeOnly.kind === 'deny', 'code only does not clear')
ok((await startPre(A, 'TASK: x\nINPUT: none\nOUT: y')).kind === 'deny', 'repeats>=3 sustained deny')
const frag = store().get('sess-vA')[0].snippet.slice(0, 16)
const cleared = await startPre(A, 'TASK: x\nINPUT: ' + frag + '\nOUT: y')
ok(cleared.kind === 'allow' && store().get('sess-vA') === undefined, '16-char body clears')
// 1.2.39 修复：真实 task-list execute 抛错格式（通用句 + `- [<code>] <具体错误>` + Template）。
// snippet 必须抽具体错误正文：只抄通用句不清/仍拒；含真实具体错误 ≥16 连续字符清条放行；只抄 code 不清。
const realMsg = 'brief-not-structured: Nothing was created or dispatched. Fix every item below and resend:\n' +
  '- [brief-not-structured] your brief is missing INPUT, OUT. The worker cannot see this conversation; add three lines\n' +
  'Template (copy, fill every field): ' + START_TASK_TEMPLATE_NEW
const realFail = { isError: true, error: { message: realMsg } }
{
  const rvf = validationFailureFrom(realFail)
  ok(rvf?.code === 'brief-not-structured', 'real format code')
  ok(rvf.snippet.startsWith('your brief is missing INPUT, OUT') && !rvf.snippet.includes('Nothing was created'), 'real format snippet is the specific body')
  ok(rvf.snippet.length <= 80, 'real format snippet capped')
  resetStore()
  for (let k = 0; k < 3; k++) await post(fn('blackpig_start_task', A), realFail)
  ok(store().get('sess-vA')?.[0]?.repeats === 3, 'real format repeats 3')
  const generic = await startPre(A, 'TASK: x\nINPUT: none\nOUT: Nothing was created or dispatched. Fix every item below and resend')
  ok(generic.kind === 'deny', 'generic boilerplate does not clear')
  ok(store().get('sess-vA')?.[0]?.repeats === 3, 'generic boilerplate keeps entry')
  const detail = await startPre(A, 'TASK: x\nINPUT: your brief is missing INPUT, OUT.\nOUT: y')
  ok(detail.kind === 'allow' && store().get('sess-vA') === undefined, 'real specific body >=16 chars clears')
  resetStore()
  for (let k = 0; k < 3; k++) await post(fn('blackpig_start_task', A), realFail)
  const codeOnlyReal = await startPre(A, 'TASK: x\nINPUT: none\nOUT: brief-not-structured')
  ok(codeOnlyReal.kind === 'deny', 'real format code only does not clear')
  const sustainedReal = await startPre(A, 'TASK: x\nINPUT: none\nOUT: y')
  ok(sustainedReal.kind === 'deny' && sustainedReal.reason.includes('brief-not-structured') && sustainedReal.reason.includes('3 times in a row') &&
    sustainedReal.reason.includes(START_TASK_TEMPLATE_NEW) && sustainedReal.reason.includes(START_TASK_TEMPLATE_REUSE) &&
    sustainedReal.reason.includes('your brief is missing INPUT, OUT'), 'real format sustained deny + templates/body')
}
resetStore()
await post(fn('blackpig_start_task', A), failure); await post(fn('blackpig_start_task', A), failure)
// 1.2.39 边界修复：运行期派发拒斥（无 `- [<code>]` 参数校验项）不是校验错，不入账、不拦 start_task。
const busyMsg = 'worker-busy: worker 12345678 is busy with task q12. Next: wait for it to finish or pick another worker.'
const busyFail = valFail('worker-busy', busyMsg)
ok(validationFailureFrom(busyFail) === null, 'worker-busy is not a validation failure')
for (let k = 0; k < 4; k++) await post(fn('blackpig_start_task', A), busyFail)
ok(store().get('sess-vA')?.length === 1 && store().get('sess-vA')[0].repeats === 2, 'worker-busy writes no validation ledger entry')
ok((await startPre(A, 'TASK: x\nINPUT: none\nOUT: y')).kind === 'allow', 'worker-busy does not block start_task')
ok(validationFailureFrom(valFail('worker-has-open-task', 'worker-has-open-task: worker 12345678 still has an unfinished task. Next: finish it or pick another worker.')) === null, 'worker-has-open-task is not a validation failure')
ok(validationFailureFrom(valFail('reuse-worker-invalid', 'reuse-worker-invalid: reuse_worker must be an existing worker id: nope')) === null, 'bare runtime rejection with code prefix is not a validation failure')
ok(validationFailureFrom({ isError: true, error: { message: 'plain failure with no code anywhere', info: {} } }) === null, 'non-validation error -> null')
// 只换 code（带真实 `- [<code>]` 列表项）仍是校验错：重置为新 episode。
await post(fn('blackpig_start_task', A), valFail('dispatch-choice-conflict', 'dispatch-choice-conflict: Nothing was created or dispatched. Fix every item below and resend:\n- [dispatch-choice-conflict] Pass either `reuse_worker` or `tools`/`skills`, not both.\nTemplate (copy, fill every field): ' + START_TASK_TEMPLATE_NEW))
ok(store().get('sess-vA')?.some((e) => e.kind === 'validation' && e.code === 'dispatch-choice-conflict' && e.repeats === 1), 'different code resets to 1')
ok((await startPre(A, 'TASK: x\nINPUT: none\nOUT: y')).kind === 'allow', 'reset 1 not blocked')
// info.code 与消息内 `- [<code>]` 不匹配：用第一个列表项的 code 与正文，绝不用通用首句。
const mismatchMsg = 'brief-not-structured: Nothing was created or dispatched. Fix every item below and resend:\n' +
  '- [requirement-required] requirement is required: pass the open requirement this task belongs to\n' +
  'Template (copy, fill every field): ' + START_TASK_TEMPLATE_NEW
const vf = validationFailureFrom({ isError: true, error: { message: mismatchMsg, info: { code: 'info-code' } } })
ok(vf?.code === 'requirement-required' && vf.snippet.startsWith('requirement is required') && !vf.snippet.includes('Nothing was created'), 'info.code mismatch uses first item code/body, not generic sentence')
ok(vf.snippet.length <= 80, 'mismatch snippet capped')
const vf2 = validationFailureFrom({ isError: true, error: { message: 'msg-code: Nothing was created or dispatched. Fix every item below and resend:\n- [msg-code] specific detail body long enough\nTemplate (copy, fill every field): x' } })
ok(vf2?.code === 'msg-code' && vf2.snippet === 'specific detail body long enough', 'message prefix fallback')
resetStore()
await post(fn('blackpig_start_task', A), failure)
await post(fn('blackpig_start_task', A), okResult)
ok(store().get('sess-vA') === undefined, 'start_task success clears')
resetStore()
await post(fn('blackpig_start_task', A), failure); await post(fn('blackpig_start_task', A), failure); await post(fn('blackpig_start_task', A), failure)
ok((await pre(fn('blackpig_send_to_subagent', A, { agent_id: 'x', message: 'TASK: x\nINPUT: none\nOUT: y' }))).kind === 'allow', 'send_to_subagent not blocked')
await post(fn('blackpig_send_to_subagent', A), okResult)
ok(store().get('sess-vA')?.length === 1 && store().get('sess-vA')[0].repeats === 3, 'send success does not clear validation entry')
resetStore()
await post(fn('blackpig_start_task', agent('sess-vA', { role: 'worker' })), failure)
ok(store().get('sess-vA') === undefined, 'non-coordinator not recorded')
resetStore()
await post(fn('blackpig_start_task', A), failure); await post(fn('blackpig_start_task', A), failure); await post(fn('blackpig_start_task', A), failure)
await post(fn('blackpig_start_task', A), { isError: true, error: { message: 'plain failure with no code anywhere', info: {} } })
ok(store().get('sess-vA')?.[0]?.repeats === 3, 'no-code error keeps entry')
ok((await startPre(B, 'TASK: x\nINPUT: none\nOUT: y')).kind === 'allow', 'other session sees no validation blocker')
resetStore()
for (const t of ['aa_tool', 'bb_tool', 'cc_tool', 'dd_tool', 'ee_tool']) await post(fn(t, A), { isError: true, error: { message: 'failure message long enough ' + t, info: { code: 'X_' + t } } })
await post(fn('blackpig_start_task', A), failure); await post(fn('blackpig_start_task', A), failure); await post(fn('blackpig_start_task', A), failure)
ok(store().get('sess-vA').length === 5 && store().get('sess-vA').some((e) => e.kind === 'validation' && e.repeats === 3), 'FIFO 5 keeps validation entry')
resetStore()
await post(fn('blackpig_start_task', A), failure)
store().get('sess-vA')[0].at = Date.now() - 31 * 60 * 1000
process.env.DSH_BLACKPIG_FAILEDSTEP_TTL_MS = '1000'
await post(fn('blackpig_start_task', A), { isError: true, error: { message: 'no code error after ttl', info: {} } })
ok(store().get('sess-vA') === undefined, 'expired validation entry pruned')
delete process.env.DSH_BLACKPIG_FAILEDSTEP_TTL_MS
resetStore()
await post(fn('blackpig_file_info', A), { isError: true, error: { message: 'file_info failed: no such file E:/x', info: { code: 'FS_NOT_FOUND' } } })
await post(fn('blackpig_file_info', A), okResult)
ok(store().get('sess-vA') === undefined, '1.2.37 retry-success clear preserved')
console.log('RESULT: PASS (validation gate, checks=' + checks + ')')
'@
    $vfgNode = Get-Command node -ErrorAction SilentlyContinue
    if (-not $vfgNode) {
        [void]$worklogProblems.Add('guard-v10.mjs 校验错门禁白盒探针无法执行：找不到 node')
    } else {
        $vfgHome = Join-Path ([System.IO.Path]::GetTempPath()) ('bp-vfg-' + [guid]::NewGuid().ToString('N'))
        $vfgOut = New-Object System.Collections.ArrayList
        $vfgExit = -1
        $oldVfgHome = $env:HOME; $oldVfgProfile = $env:USERPROFILE; $oldVfgProbeHome = $env:PROBE_HOME
        $oldVfgEap = $ErrorActionPreference; $oldVfgEnc = $OutputEncoding
        try {
            New-Item -ItemType Directory -Path $vfgHome -Force | Out-Null
            $env:HOME = $vfgHome; $env:USERPROFILE = $vfgHome; $env:PROBE_HOME = $vfgHome
            $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
            $ErrorActionPreference = 'Continue'
            $vfgProbe | & $vfgNode.Source --input-type=module - $guardV10Path 2>&1 | ForEach-Object {
                if ($null -eq $_) { return }
                if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$vfgOut.Add([string]$_.Exception.Message) }
                else { [void]$vfgOut.Add([string]$_) }
            }
            $vfgExit = $LASTEXITCODE
        } catch {
            [void]$vfgOut.Add('调用异常: ' + $_.Exception.Message)
        } finally {
            $ErrorActionPreference = $oldVfgEap; $OutputEncoding = $oldVfgEnc
            $env:HOME = $oldVfgHome; $env:USERPROFILE = $oldVfgProfile; $env:PROBE_HOME = $oldVfgProbeHome
            try { Remove-Item -LiteralPath $vfgHome -Recurse -Force -ErrorAction SilentlyContinue } catch { }
        }
        $vfgPass = @($vfgOut | Where-Object { $_ -match '^RESULT: PASS' }).Count
        if ($vfgExit -ne 0 -or $vfgPass -eq 0) {
            $vfgTail = (@($vfgOut | Select-Object -Last 3) -join ' | ')
            [void]$worklogProblems.Add("guard-v10.mjs 校验错门禁白盒探针失败（node exit $vfgExit）: $vfgTail")
        }
    }
    # 2026-12-23：其余模块同样不许再调 TS 私有名 tools.visible() / tools.names()。
    foreach ($pair in @(
        @('subtalk.mjs', @('tools.names(', 'tools.visible(')),
        @('blackpig-file-guard.mjs', @('tools.visible(', 'tools.names(')),
        @('blackpig-coverage-gate.mjs', @('tools.visible(', 'tools.names(')),
        @('blackpig-ctx-reminder.mjs', @('tools.visible(', 'tools.names(')),
        @('blackpig-roster.mjs', @('tools.visible(', 'tools.names('))
    )) {
        $modPath = Join-Path $pkgDir $pair[0]
        if (-not (Test-Path -LiteralPath $modPath -PathType Leaf)) { continue }
        $modText = Get-Content -LiteralPath $modPath -Raw -Encoding UTF8
        $modCode = (($modText -split "\r?\n") | Where-Object { -not $_.TrimStart().StartsWith('//') }) -join "`n"
        $modCode = [regex]::Replace($modCode, '/\*[\s\S]*?\*/', '')
        foreach ($legacy in $pair[1]) {
            if ($modCode.Contains($legacy)) { [void]$worklogProblems.Add("$($pair[0]) 仍调用 TS 私有名 $legacy") }
        }
    }
    if (Test-Path -LiteralPath $subtalkPath -PathType Leaf) {
        $subtalkLiveText = Get-Content -LiteralPath $subtalkPath -Raw -Encoding UTF8
        if (-not $subtalkLiveText.Contains('tools.restrict({ deny: requestedDeny })')) {
            [void]$worklogProblems.Add('subtalk.mjs 缺公开 restrict({ deny }) 直接提交（2026-12-23 去私有名口径）')
        }
    }
    $rosterPrivPath = Join-Path $pkgDir 'blackpig-roster.mjs'
    if (Test-Path -LiteralPath $rosterPrivPath -PathType Leaf) {
        $rosterPrivText = Get-Content -LiteralPath $rosterPrivPath -Raw -Encoding UTF8
        foreach ($needle in @("typeof tools?.getAll !== 'function'", 'const registered = tools.getAll(lease.key)', 'tools.getAll is missing')) {
            if (-not $rosterPrivText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 缺 2026-12-23 公开 getAll 断言 $needle") }
        }
    }
    $cgPath = Join-Path $pkgDir 'blackpig-coverage-gate.mjs'
    if (Test-Path -LiteralPath $cgPath -PathType Leaf) {
        $cgText = Get-Content -LiteralPath $cgPath -Raw -Encoding UTF8
        foreach ($needle in @('function allNamesOf(tools, agent)', 'const definitions = tools.getAll(agent)')) {
            if (-not $cgText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-coverage-gate.mjs 缺 2026-12-23 getAll 断言 $needle") }
        }
    }
    # (d3) 批次 11：blackpig_subagent_preset 的复用 / CLOSE / 降级回执。
    # CLOSE（parseCloseDirective）与「CLOSE 先于 duplicate-task」已由 (g) 的任务台账断言覆盖，不重复。
    if (Test-Path -LiteralPath $rosterPath -PathType Leaf) {
        $rosterReuseText = Get-Content -LiteralPath $rosterPath -Raw -Encoding UTF8
        foreach ($needle in @('reusable-worker-exists', 'stop: do not retry', "degraded: ['reuse-choice-required']")) {
            if (-not $rosterReuseText.Contains($needle)) { [void]$worklogProblems.Add("blackpig_subagent_preset 契约缺 $needle") }
        }
        # (d3b) 2026-12-05 复用两道闸：闸一（provider 可用性，发送前拦）+ 闸二（投递后回读出错即翻失败）。
        # 判据是**否定式**（该有的机制在不在、该带的结构化字段在不在），不随注释编辑漂移。
        foreach ($needle in @(
            'reuse-provider-unavailable',
            'reuse-turn-failed',
            'providerAvailabilityGateOf',
            'turnEndAfterSend',
            'descriptorOfEvents',
            'last turn: turn='
        )) {
            if (-not $rosterReuseText.Contains($needle)) { [void]$worklogProblems.Add("复用闸契约缺 $needle（2026-12-05 两道闸）") }
        }
        # 闸一必须在发送之前：`reuse-provider-unavailable` 的 return 必须出现在 callSendMessage 之前。
        $gateOneAt = $rosterReuseText.IndexOf('reuse-provider-unavailable')
        $sendCallAt = $rosterReuseText.IndexOf('const sent = await callSendMessage(ctx')
        if ($gateOneAt -ge 0 -and $sendCallAt -ge 0 -and $gateOneAt -gt $sendCallAt) {
            [void]$worklogProblems.Add('闸一（reuse-provider-unavailable）出现在 callSendMessage 之后，起不到「别发」的作用')
        }
    }
    # (d3c) 闸一/闸二 的唯一判据在 compat.mjs（两条发送路径共用），断言它真的用了注册表读法。
    $compatPath = Join-Path $pkgDir 'compat.mjs'
    if (Test-Path -LiteralPath $compatPath -PathType Leaf) {
        $compatText = Get-Content -LiteralPath $compatPath -Raw -Encoding UTF8
        foreach ($needle in @(
            'export function providerAvailabilityOf',
            'llm.listProviders',
            'export async function turnEndAfterSend',
            'export async function resumeProviderGate',
            'export function providerAvailabilityGateOf',
            'RESUME_PROVIDER_UNKNOWN',
            'do not retry it — re-read the original dispatch receipt (blackpig_query can look up prior workers) and copy the full id verbatim.',
            # 2026-12-23：wait_agent 探测改用 rc.5 的公开 getAll(undefined)（definitions() 已删）。
            'definitions = tools.getAll(undefined)'
        )) {
        if ($compatText.Contains('your todo_write entry')) { [void]$worklogProblems.Add('目标错误文案仍在教 todo_write entry（与待办归属冲突）') }
            if (-not $compatText.Contains($needle)) { [void]$worklogProblems.Add("复用闸实现缺 $needle（compat.mjs）") }
        }
        if ($compatText.Contains('tools?.definitions?.(undefined)')) { [void]$worklogProblems.Add('compat.mjs 仍把 rc.5 已删的 tools.definitions() 当唯一 wait_agent 探针') }
        # 闸一必须「宁放勿拦」：unknown 分支必须返回 ok:true（不许把查询失败当不可用）。
        if (-not $compatText.Contains('availability.state !== RESUME_PROVIDER_UNAVAILABLE')) {
            [void]$worklogProblems.Add('闸一把 unknown 当成了不可用（应只在 state === unavailable 时拦）')
        }
    }

    # (d4) 批次 11：send_to_subagent 的 interrupt 默认值与 messageId 语义。
    if (Test-Path -LiteralPath $cordisIdlePath -PathType Leaf) {
        $sendPatchText = Get-Content -LiteralPath $cordisIdlePath -Raw -Encoding UTF8
        if (-not $sendPatchText.Contains('interruptBeforeSend: false')) {
            [void]$worklogProblems.Add('包内 cordis.patch.yml 缺 interruptBeforeSend: false（send 默认不应先打断）')
        }
    }
    if (Test-Path -LiteralPath $subtalkPath -PathType Leaf) {
        $subtalkSendText = Get-Content -LiteralPath $subtalkPath -Raw -Encoding UTF8
        foreach ($needle in @(
            'Receipt `messageId` proves host inbox admission only, not that the child read or stopped.'
        )) {
            if (-not $subtalkSendText.Contains($needle)) { [void]$worklogProblems.Add("blackpig_send_to_subagent 缺 messageId/入箱语义: $needle") }
        }
    }

    # (d5) 批次 11：file_info 三个硬上限。
    $fileInfoPath = Join-Path $pkgDir 'file-info.mjs'
    if (-not (Test-Path -LiteralPath $fileInfoPath -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 file-info.mjs')
    } else {
        $fileInfoText = Get-Content -LiteralPath $fileInfoPath -Raw -Encoding UTF8
        foreach ($needle in @('const MAX_ENTRIES = 200', 'const MAX_BYTES = 8192', 'const MAX_PATHS = 256')) {
            if (-not $fileInfoText.Contains($needle)) { [void]$worklogProblems.Add("file-info.mjs 缺 $needle") }
        }
        # 2026-12-23：rc.5 FsInfo 无公开 mtime 字段、FsVersion 不许解读 ⇒ 撤掉从 version 拆段取 mtime。
        foreach ($legacy in @('mtimeOf(', 'parsed from FsInfo.version mtimeNs', 'mtimeFields')) {
            if ($fileInfoText.Contains($legacy)) { [void]$worklogProblems.Add("file-info.mjs 仍在拆不透明 FsVersion 取 mtime: $legacy") }
        }
    }

    # (d6) 批次 11：团队三工具显隐（权威判据 agentTeams.isEnabled）。
    if (Test-Path -LiteralPath $guardV10Path -PathType Leaf) {
        $guardTeamText = Get-Content -LiteralPath $guardV10Path -Raw -Encoding UTF8
        foreach ($needle in @('const TEAM_CONTROL_TOOLS', 'const teamOn = new WeakMap()', 'agentTeams.isEnabled(agent)')) {
            if (-not $guardTeamText.Contains($needle)) { [void]$worklogProblems.Add("guard-v10.mjs 缺团队三工具显隐契约 $needle") }
        }
    }

    # (d7) 批次 11：tools/pre-execute 是 waterfall。纯字符串检查抓不到「漏 return next()」，
    # 所以这里真的加载 guard、抓出全部 pre-execute 监听器、逐个调用并检查返回值可读。
    # 探针随 verify.ps1 内联生成，经内存标准输入送进 node（2026-12-20：不落盘、不删文件），
    # 发行时不依赖工作区里的任何辅助文件。
    $waterfallProbe = @'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const target = process.argv[2]
if (!target) { console.error('usage: node probe.mjs <guard-v10.mjs>'); process.exit(2) }
const handlers = []
const quiet = () => {}
const ctx = {
  on(event, fn) { handlers.push({ event, fn }); return () => {} },
  get() { return undefined },
  logger: { warn: quiet, info: quiet, error: quiet, debug: quiet },
  effect(fn) { try { const r = typeof fn === 'function' ? fn() : undefined; return typeof r === 'function' ? r : () => {} } catch { return () => {} } },
  inject() { return [] },
  set() {},
  emit() {},
}
const mod = await import(pathToFileURL(path.resolve(target)).href)
mod.apply(ctx, { enabled: true, presetId: 'blackpigmodel', keep: [], extraDeny: [], hardDeny: true })
const pre = handlers.filter((h) => h.event === 'tools/pre-execute')
if (pre.length === 0) {
  console.log('RESULT: FAIL (no tools/pre-execute listener registered)')
  process.exit(1)
}
const SENTINEL = Object.freeze({ kind: 'allow', marker: 'from-host-downstream' })
const exec = {
  name: 'list_agents', arguments: {}, callId: 'preexecute-probe',
  agent: undefined, parent: undefined, signal: new AbortController().signal, session: {},
}
let failures = 0
for (let i = 0; i < pre.length; i++) {
  const fn = pre[i].fn
  if (typeof fn !== 'function') {
    console.log(`  listener[${i}] FAIL: not a function`)
    failures++
    continue
  }
  if (fn.length < 2) {
    console.log(`  listener[${i}] FAIL: fn.length=${fn.length} < 2 (missing next parameter)`)
    failures++
  }
  let out
  let threw = null
  try {
    out = await fn(exec, async () => SENTINEL)
  } catch (error) {
    threw = error
  }
  if (threw) {
    console.log(`  listener[${i}] FAIL: threw ${threw.message}`)
    failures++
    continue
  }
  if (out === undefined || out === null) {
    console.log(`  listener[${i}] FAIL: returned ${String(out)} (host would crash reading decision.kind)`)
    failures++
    continue
  }
  let kind
  try { kind = out && out.kind } catch (error) { kind = 'READ_THREW:' + error.message }
  if (kind === undefined) {
    console.log(`  listener[${i}] FAIL: returned value has no readable kind`)
    failures++
    continue
  }
  console.log(`  listener[${i}] OK: fn.length=${fn.length}, returned kind=${String(kind)}`)
}
console.log(failures === 0 ? `RESULT: PASS (${pre.length} pre-execute listener(s) preserve the waterfall)` : `RESULT: FAIL (${failures} broken listener check(s))`)
process.exit(failures === 0 ? 0 : 1)
'@
    $waterfallOut = New-Object System.Collections.ArrayList
    $waterfallExit = -1
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
        [void]$worklogProblems.Add('瀑布契约无法执行：找不到 node')
    } else {
        try {
            $oldEap = $ErrorActionPreference
            $oldEnc = $OutputEncoding
            try {
                $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
                $ErrorActionPreference = 'Continue'
                $waterfallProbe | & $nodeCmd.Source --input-type=module - $guardV10Path 2>&1 | ForEach-Object {
                    if ($null -eq $_) { return }
                    if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$waterfallOut.Add([string]$_.Exception.Message) }
                    else { [void]$waterfallOut.Add([string]$_) }
                }
                $waterfallExit = $LASTEXITCODE
            } finally {
                $ErrorActionPreference = $oldEap
                $OutputEncoding = $oldEnc
            }
        } catch {
            [void]$worklogProblems.Add('瀑布契约探针执行异常: ' + $_.Exception.Message)
        }
        $waterfallLines = @($waterfallOut | ForEach-Object { [string]$_ })
        $waterfallPass = @($waterfallLines | Where-Object { $_ -match '^RESULT: PASS' })
        if ($waterfallExit -ne 0 -or $waterfallPass.Count -eq 0) {
            $waterfallTail = (@($waterfallLines | Select-Object -Last 4) -join ' | ')
            [void]$worklogProblems.Add(("tools/pre-execute 瀑布契约失败（node exit {0}）: {1}" -f $waterfallExit, $waterfallTail))
        }
    }

    # 2026-12-01 修正判据位置：keep 列表写在**包内** cordis.patch.yml 的 blackpig-guard 段
    # （本部署 profile 侧 cordis.patch.yml 根本没有 blackpig-guard，那是「用户要额外
    #  放行第三方工具」时才写的覆盖层）。原判据只读 $patchPath(=profile 侧) ⇒ 必误报
    #  「keep 缺 blackpig_query」。与 2026-11-23 plugin-check 把 preset 判据从
    #  「只读 profile patch」扩成「profile + 包内 patch 合并」是同一类错误。
    # 判据：包内 patch 必须有；profile 侧若存在 keep 覆盖，也必须含（覆盖是整体替换不是合并）。
    $pkgPatchPath = Join-Path $pkgDir 'cordis.patch.yml'
    if (Test-Path -LiteralPath $pkgPatchPath -PathType Leaf) {
        $pkgPatchText = Get-Content -LiteralPath $pkgPatchPath -Raw -Encoding UTF8
    if (-not $pkgPatchText.Contains('- blackpig_query')) { [void]$worklogProblems.Add('包内 cordis.patch.yml 的 keep 缺 blackpig_query') }
    if (-not $pkgPatchText.Contains('- blackpig_requirement')) { [void]$worklogProblems.Add('包内 cordis.patch.yml 的 keep 缺 blackpig_requirement') }
    } else {
        [void]$worklogProblems.Add('包内 cordis.patch.yml 不存在')
    }
    if (Test-Path -LiteralPath $patchPath -PathType Leaf) {
        $patchText = Get-Content -LiteralPath $patchPath -Raw -Encoding UTF8
        if ($patchText -match '(?m)^\s*keep\s*:' -and -not $patchText.Contains('- blackpig_query')) {
            [void]$worklogProblems.Add('profile cordis.patch.yml 覆盖了 keep 但缺 blackpig_query')
        }
    }

    # (e) INPUT 参数说明。批次 1 改动 16 之后两个工具又不同了：
    #   · blackpig_subagent_preset（prompt）仍静态断言 `INPUT none` 口径（那句只在 prompt 侧保留）；
    #   · blackpig_send_to_subagent（message）的本义是 brief 正文、不是路径，改断言三段契约 + `briefGaps` 拒绝句。
    $inputNeedle = 'If the task is exploratory or its scope is a broad area, write `none`'
    $messageBriefNeedles = @('self-contained brief', 'For a supplement/correction plain prose is enough; for a redo, a self-contained brief with `TASK:` / `INPUT:`', 'briefGaps', 'brief-not-structured', 'Refused with `task-not-active` when the worker has no open/checking task, and `task-ambiguous` when it has several', 'Optional override of the report limit for THIS continuation only')
    # 批次 1（改动 16）：prompt 侧那行 `none` 样板**已故意删除**（去重、约 461 B）。
    # 故这里反过来断言「不许回退」：再出现就是有人把它加回去了。
    if (Test-Path -LiteralPath $rosterPath -PathType Leaf) {
        $rosterText = Get-Content -LiteralPath $rosterPath -Raw -Encoding UTF8
        if ($rosterText.Contains($inputNeedle)) { [void]$worklogProblems.Add('blackpig_subagent_preset 的 prompt 参数又写回了已删除的 INPUT none 样板（批次 1 改动 16 已删）') }
        # 2027-01-01 1.2.39：briefRefusal / input-paths-unparseable 统一到现行 OUT 三选一 + REPORT LIMIT。
        foreach ($needle in @(
            '`TASK:` what to do / `INPUT:` one absolute path per line (or `none`) / ',
            '`OUT:` pick one — action only (≤3 lines), conclusion only (≤report_limit.max_lines lines + evidence), or relay (write to a temp area it owns; report only the path + ≤5-line summary). ',
            '`report_limit` is required; the worker receives a REPORT LIMIT line in its task text.',
            '`TASK: <what this job must do>` / `INPUT: <absolute file paths to read, one per line, or none>` / ',
            '`OUT: pick one — action only (≤3 lines) / conclusion only (≤report_limit.max_lines lines + evidence) / relay (temp area it owns; report only the path + ≤5-line summary)`, ',
            'with `report_limit: { max_lines, max_chars }` (the worker gets a REPORT LIMIT line).',
            'INPUT has no parsable absolute path: put one absolute path per line (Windows `C:\\dir\\file.md`; POSIX `/dir/file.md`), or write `none`.',
            'put one absolute path per line in the INPUT section (Windows: C:\\dir\\file.md; POSIX: /dir/file.md), or write `none`, then resend this exact call.'
        )) {
            if (-not $rosterText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 缺 1.2.39 briefRefusal/input 新文案 $needle") }
        }
        foreach ($legacy in @(
            'which files to read (absolute paths)',
            '`OUT:` what to return (state RESULT / EVIDENCE / FILES; EVIDENCE with path:line or byte counts).',
            'state RESULT / EVIDENCE / FILES',
            'EVIDENCE with path:line or byte counts'
        )) {
            if ($rosterText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-roster.mjs 仍含 1.2.39 已删旧 brief 文案: $legacy") }
        }
    }
    if (Test-Path -LiteralPath $subtalkPath -PathType Leaf) {
        $subtalkText = Get-Content -LiteralPath $subtalkPath -Raw -Encoding UTF8
        foreach ($needle in $messageBriefNeedles) {
            if (-not $subtalkText.Contains($needle)) { [void]$worklogProblems.Add("blackpig_send_to_subagent 的 message 参数缺 brief 契约说明段 $needle") }
        }
        # 2027-01-01 1.2.39：brief 说明改为引用 start_task 的 brief 字段 schema（旧 OUT 细节复述不得回灌）。
        if (-not $subtalkText.Contains('exactly as the `blackpig_start_task` `brief` field schema defines them')) {
            [void]$worklogProblems.Add('subtalk.mjs 缺 1.2.39 brief 说明引用 start_task 的 brief 字段 schema')
        }
        if ($subtalkText.Contains('OUT:` action only / conclusion only / relay (as in blackpig_start_task)')) {
            [void]$worklogProblems.Add('subtalk.mjs 仍含 1.2.39 已删旧 OUT 复述')
        }
        # 2026-12-23：message 参数删掉 `(one per line)` 与「an unlabelled message cannot be executed safely because」两段。
        if (-not $subtalkText.Contains('incomplete briefs are refused as `brief-not-structured`.')) {
            [void]$worklogProblems.Add('subtalk.mjs 的 message 参数缺 brief-not-structured 拒绝句（2026-12-23 文案）')
        }
        foreach ($legacy in @('an unlabelled message cannot be executed safely', '(one per line)')) {
            if ($subtalkText.Contains($legacy)) { [void]$worklogProblems.Add("subtalk.mjs 仍含 2026-12-23 已删的 message 文案: $legacy") }
        }
        foreach ($legacy in @('The message must carry `TASK:` / `INPUT:` / `OUT:` labels', 'one missing any of them is refused with `brief-not-structured` and nothing is sent.')) {
            if ($subtalkText.Contains($legacy)) { [void]$worklogProblems.Add("subtalk.mjs 仍含 q19 已删重复句: $legacy") }
        }
        foreach ($needle in @('OUT must name verifiable evidence (path:line, byte counts, or exact counts);', 'prefer earlier notes over re-reading source.')) {
            if (-not $subtalkText.Contains($needle)) { [void]$worklogProblems.Add("subtalk.mjs 缺 q19 保留句 $needle") }
        }
        if ($subtalkText.Contains($inputNeedle)) { [void]$worklogProblems.Add('blackpig_send_to_subagent 的 message 参数仍写着路径口径（应改写为 brief 正文口径）') }
        # 2026-12-27 1.2.16 slice 2：send_to_subagent 去掉 task 入参，按 worker 自动解析未完成任务。
        foreach ($needle in @(
            'To start a new task use `blackpig_start_task` (with `reuse_worker` to reuse an idle/finished worker).',
            'start a new task with blackpig_start_task({ reuse_worker: "${targetId}" , ... })',
            'const openTaskIds = openTasksOfWorker(callerSessionId, targetId)',
            'task-not-active',
            'task-not-active: worker ${targetId} has no unfinished task',
            'reactivateQuestionWorkersForChild(questionOwnerSessionId, targetId, { taskId: taskSlug })'
        )) {
            if (-not $subtalkText.Contains($needle)) { [void]$worklogProblems.Add("subtalk.mjs 缺 q32 断言 $needle") }
        }
        foreach ($legacy in @('task-mismatch: task=', 'const shouldBindNew =', 'task-required: a direct send must name the durable task id')) {
            if ($subtalkText.Contains($legacy)) { [void]$worklogProblems.Add("subtalk.mjs 仍含 q32 已删路径: $legacy") }
        }
    }

    # (e2) bp-schedule 1.2.1：report_mode / reasoning_effort / 跨入口互斥 / inbox 未知 fail-closed / CLOSE 控制调用
    if (Test-Path -LiteralPath $rosterPath -PathType Leaf) {
        $bpRosterText = Get-Content -LiteralPath $rosterPath -Raw -Encoding UTF8
        foreach ($needle in @(
            'export async function modelEffortCatalogOf(ctx, provider, model, signal)',
            'export function judgeEffortChoice(catalog, rawEffort)',
            'export function effortIsSame(catalog, currentEffort, requested)',
            'export async function inspectChildModel(ctx, childId, signal)',
            'export async function describeCallerEffortBrief(ctx, sender, signal)',
            'export function acquireChildEffortLock(childId)',
            'const releaseEffortLock = acquireChildEffortLock(resolved.id)',
            'bindDispatchSelection(reservedChildId, boundSelection)',
            'effort-lock-conflict',
            'llm.resolveModelInfo',
            'reasoning-effort-required',
            'reasoning-effort-not-supported',
            'no readable inbox queues (nextTurn/nextStep)',
            'carried no complete inbox projection (next-turn/next-step)',
            'the cold observation of worker ${childId} carried no modelSelection projection',
            # 2026-12-26 新契约：思考强度硬上限三个入口保留。
            'judgeEffortCeiling({',
            'readCallerEffortCeiling(ctx',
            'newDispatchCeilingState',
            'reuseCeilingState',
            'ceiling=${ceiling.ceiling.effort}',
            'ledgerEvictedLine',
            'evictedSlugs',
            # 2026-12-26 新契约：内部匹配/单 worker/模型池与 deadlineMs 必填；report_mode 已删。
            'Pass non-empty `tools.indices` from the numbered roster plus a structured `brief`; nothing was dispatched.',
            'presetLabel = result.matched[0].short',
            'freshReason: ''new worker via blackpig_start_task; follow-ups reuse via blackpig_send_to_subagent''',
            'model_index must be 1..${modelPool.length}',
            'reuse_worker',
            'reuseNewTask',
            'worker-busy',
            'worker-has-open-task',
            'resetWorkerBudget({ childId: resolved.id, tokenLimit: budgetChoice.tokenLimit })',
            'deadlineMs is required (positive ms, no default). Nothing was dispatched.',
            'deadlineMs: args?.deadlineMs',
            'budget: args?.budget,',
            # 2026-12-26 新契约：token_limit 必填无默认（预算模块校验）。
            'normalizeBudget(args?.budget)',
            'budget-invalid',
            'const contractNote = budgetContractText(budgetPreview)',
            'const budgetPreview = initialBudgetRecord({ tokenLimit: budgetChoice.tokenLimit })',
            'beginWorkerBudget({',
            'budgetDisplayLine(',
            'budgetDisplayLineFor(childId)',
            'reportFormatLine(last.text)'
        )) {
            if (-not $bpRosterText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 缺 bp-schedule 1.2.1 断言 $needle") }
        }
        foreach ($legacy in @(
            'nextTurn = Array.isArray(inbox?.nextTurn) ? inbox.nextTurn.length : 0',
            'nextTurn = Array.isArray(inbox?.[''next-turn'']) ? inbox[''next-turn''].length : 0',
            # 1.2.2：正文 CLOSE 猜测（旧三参数签名）不得回潮。
            'parseCloseDirective(args?.task',
            'parseCloseDirective(args?.prompt'
        )) {
            if ($bpRosterText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-roster.mjs 仍把 inbox 读取失败当空队列: $legacy") }
        }
        foreach ($legacy in @(
            'Aim for about 500 characters',
            'Aim for up to about 2000 characters',
            'aim ~500 characters',
            'aim up to ~2000 characters',
            'Never drop required evidence or risks just to fit the target.',
            'does NOT list them',
            'the receipt ends with `UNCLOSED:` lines',
            # 2026-12-26 新契约：report_mode/CLOSE 控制/自动汇报格式指令退出，不得回灌。
            'export const REPORT_MODES',
            'export function normalizeReportMode(',
            'export function withReportMode(',
            'report-mode-required',
            'report-mode-invalid',
            'const closeRaw = parseCloseDirective(args)',
            'looksLikeCloseTaskArg(args?.task)',
            'report_mode: {',
            'close: {',
            'REPORT_FORMAT_GUIDE',
            'RESULT: conclusion first, the key numbers, and any unverified points or risks.',
            'pass `detail: true` to include up to 3 `UNCLOSED:` lines'
        )) {
            if ($bpRosterText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-roster.mjs 仍含已删除/过期的汇报或描述旧串: $legacy") }
        }
    }
    if (Test-Path -LiteralPath $subtalkPath -PathType Leaf) {
        $bpSubtalkText = Get-Content -LiteralPath $subtalkPath -Raw -Encoding UTF8
        foreach ($needle in @(
            # 2026-12-26 新契约：send / stop 分开注册；send 无 report_mode / close 控制参数。
            'export const TOOL_NAME = ''blackpig_send_to_subagent''',
            'export const INTERRUPT_TOOL_NAME = ''blackpig_stop_subagent''',
            'name: TOOL_NAME,',
            'name: INTERRUPT_TOOL_NAME,',
            "required: ['agent_id', 'message']",
            "required: ['token_limit']",
            'token_limit: { type: ''integer'', minimum: 1, maximum: BUDGET_TOKEN_LIMIT_MAX }',
            'Optional ADDITIONAL token limit (',
            'adds to the current limit, never resets used tokens',
            'Use after the worker asked for more budget (NEED +n: reason), or after a [BUDGET-WAKE]/[BUDGET-ALERT] when the work is still needed; amount ≤ justified need; the message must state the remaining items and what to cut.',
            'Top up in one batch; after BUDGET-WAKE do not wait for a NEED.',
            'A grant clears the stop/checkpoint state but never resets used tokens or the 3/10 soft-stop review counts; invalid values are refused with `budget-invalid` before any side effect.',
            # 2026-12-29 1.2.30：冷恢复成本提示（subtalk 回执 / budget_add 描述）+ 发送前预留/失败回滚。
            # 冷恢复文案本体在 blackpig-budget.mjs（coldResumeHintText），subtalk 只断言接线点。
            'A finished target cold-resumes by re-reading the full history; an add below that cost can be eaten before its first tool call — grant used+context+margin, or start a new worker.',
            'coldResumeNoteOf(targetId)',
            'coldResumeHintText({ ctxPct, ctxPctWindow })',
            'reasonParts.push(coldNote)',
            'snapshotWorkerBudget(targetId)',
            'rollbackReservedBudget()',
            'restoreWorkerBudget(targetId, budgetSnapshot)',
            'clearStopAlertTimerFor(targetId)',
            'budgetReserved ? (budgetOf(targetId) ?? budgetStateBefore) : budgetStateBefore',
            "reason: reasonParts.join(' | ')",
            'judgeEffortCeiling({',
            'readCallerEffortCeiling(ctx',
            'const ceilingVerdict = judgeEffortCeiling({',
            'if (ceilingVerdict.ok !== true)',
            "from './blackpig-effort-ceiling.mjs'",
            'const releaseEffortLock = acquireChildEffortLock(targetId)',
            'effort-lock-conflict',
            'judgeEffortChoice(effortCatalog, effortRaw)',
            'reasoning_effort: {',
            'Same rules as `blackpig_start_task`',
            'the receipt says `effort-applied-send-failed` — do not blind-resend.',
            # 2026-12-25 soft budget：budget_add 追加 token_limit（不清零计数）/ 非法先拒 / 回执展示。
            'normalizeBudgetAdd(args?.budget_add)',
            'budget-invalid',
            'budget_add: {',
            'appendBudgetHint(String(args.message) + reportLimitAppend, budgetPreview, { addedTokens: addToken })',
            'beginWorkerBudget({',
            'addWorkerBudget({ childId: targetId, tokenAdd: addToken })',
            'budgetDisplayLine(',
            'sentBudgetLine'
        )) {
            if (-not $bpSubtalkText.Contains($needle)) { [void]$worklogProblems.Add("subtalk.mjs 缺 bp-schedule 1.2.1 断言 $needle") }
        }
        # 1.2.30：发送前先预留预算状态（调用顺序必须早于 callSendMessage），失败分支才回滚。
        $subtReserveAt = $bpSubtalkText.IndexOf('snapshotWorkerBudget(targetId)')
        $subtSendAt = $bpSubtalkText.IndexOf('sent = await callSendMessage(compatView.ctx')
        if ($subtReserveAt -lt 0 -or $subtSendAt -lt 0 -or $subtReserveAt -gt $subtSendAt) {
            [void]$worklogProblems.Add('subtalk.mjs 预算预留必须在 callSendMessage 之前（发送前预留、失败回滚）')
        }
        $subtRollbackAt = $bpSubtalkText.IndexOf('const rollbackReservedBudget = () => {')
        if ($subtRollbackAt -lt 0 -or $subtRollbackAt -gt $subtSendAt) {
            [void]$worklogProblems.Add('subtalk.mjs 缺发送失败回滚函数（rollbackReservedBudget）')
        }
        if ($bpSubtalkText.Contains('markWorkerBudgetStopped')) {
            [void]$worklogProblems.Add('subtalk.mjs 仍引用已删除的 markWorkerBudgetStopped')
        }
        foreach ($legacy in @('hasCloseDirective', 'parseCloseDirective(args?.task', 'parseCloseDirective(args?.message',
            # 2026-12-23：旧的长文案已替换，不许回灌。
            'Reasoning effort for the target worker', 'HARD CAP: the user may set a child reasoning strength',
            '(aim ~500 characters)', 'This boolean is the ONLY way to close from this tool',
            # 2026-12-26 新契约：report_mode / 可见 close / CLOSE 控制路径退出，不得回灌。
            'report_mode',
            'close: true',
            'const closeRaw = parseCloseDirective(args)',
            'const controlCall = args?.close === true',
            'report-mode-required',
            'report-mode-invalid',
'close-requires-flag',
'close-task-required',
'permits a new 80% snapshot')) {
            if ($bpSubtalkText.Contains($legacy)) { [void]$worklogProblems.Add("subtalk.mjs 仍含 1.2.1 正文 CLOSE 猜测: $legacy") }
        }
    }
    $bpModelPath = Join-Path $scriptDir 'blackpig-subagent-model.mjs'
    if (Test-Path -LiteralPath $bpModelPath -PathType Leaf) {
        $bpModelText = Get-Content -LiteralPath $bpModelPath -Raw -Encoding UTF8
        foreach ($needle in @(
            'export function bindDispatchSelection(childId, selection)',
            'export function releaseDispatchSelection(childId)',
            'export function takeDispatchSelection(childId)',
            'export async function effectiveNewDelegateSelection(ctx, options = {})',
            'const dispatchSelection = takeDispatchSelection(header.id);',
            'DISPATCH_BINDINGS_KEY = Symbol.for(''dsh-blackpig-mode:dispatch-model-bindings:v1'')',
            # 2026-12-21 1.2.2 候选：上限读取与父链根解析（同一份 rootSessionIdOf 供 onCreated 与 ceiling 共用）。
            'export async function readCallerEffortCeiling(ctx, options = {})',
            'async function rootSessionIdOf(ctx, agent, signal)',
            'function observeHeader(ctx, sessionId, signal)',
            "from './blackpig-effort-ceiling.mjs'",
            'ceilingOfOverride(override)'
        )) {
            if (-not $bpModelText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-subagent-model.mjs 缺 bp-schedule 1.2.1 断言 $needle") }
        }
    }
    # (e3) 2026-12-21 1.2.2 候选：子代理思考强度硬上限（用户面板选择的推理等级）的唯一判据模块。
    #      纯叶子：profile 层与 preset 层都 import 它，它不 import 任何人、不读盘、无 apply。
    $ceilingPath = Join-Path $pkgDir 'blackpig-effort-ceiling.mjs'
    if (-not (Test-Path -LiteralPath $ceilingPath -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 blackpig-effort-ceiling.mjs（子代理思考强度上限判据）')
    } else {
        $ceilingText = Get-Content -LiteralPath $ceilingPath -Raw -Encoding UTF8
        foreach ($needle in @(
            'export function judgeEffortCeiling(',
            'export function ceilingOf(value)',
            'export function ceilingOfOverride(override)',
            "EFFORT_CEILING_EXCEEDED = 'effort-ceiling-exceeded'",
            "EFFORT_CEILING_UNVERIFIABLE = 'effort-ceiling-unverifiable'",
            "EFFORT_CEILING_NONE = 'none'",
            "EFFORT_CEILING_NO_REQUEST = 'no-request'",
            'export function effortTierIdsOf(catalog)',
            'Allowed at or below the cap: ',
            'a refusal, not a downgrade'
        )) {
            if (-not $ceilingText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-effort-ceiling.mjs 缺 $needle") }
        }
        if ($ceilingText -match 'export function apply' -or $ceilingText.Contains('ctx.on(') -or $ceilingText.Contains("from 'node:fs'") -or $ceilingText.Contains('process.env')) {
            [void]$worklogProblems.Add('blackpig-effort-ceiling.mjs 不是纯叶子（出现 apply/事件/读盘/环境变量）')
        }
    }
    # (f) 统一清理策略（批次二）：共享常量 + 三处启动清理 + 剔除 gave-up + [SETTLE-STUCK]
    #     判据都是**存在式 / 否定式**，不随注释编辑漂移。
    if (-not (Test-Path -LiteralPath $retentionPath -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 blackpig-retention.mjs（三处留存参数的唯一出处）')
    } else {
        $retentionText = Get-Content -LiteralPath $retentionPath -Raw -Encoding UTF8
        foreach ($needle in @('export const RETAIN', 'staleGuard: { maxFiles: 2000', 'settleLedger: { maxFiles: 2000', 'worklog: { maxFiles: 2000', 'export function bootSweep', 'setImmediate(run)')) {
            if (-not $retentionText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-retention.mjs 缺 $needle") }
        }
        if (-not $retentionText.Contains('stuckMs: 10 * MINUTE_MS')) { [void]$worklogProblems.Add('blackpig-retention.mjs 的 RETAIN.settleLedger.stuckMs 不是 10 分钟') }
        # 必须是叶子模块：没有 apply()、没有事件订阅（否则层级关系会被 import 反转）
        if ($retentionText -match 'export function apply' -or $retentionText.Contains("ctx.on(")) {
            [void]$worklogProblems.Add('blackpig-retention.mjs 不该有 apply() 或事件订阅（应是纯常量/工具叶子模块）')
        }
    }
    # 三处都必须挂启动清理（bootSweep），且都 import 共享常量
    foreach ($pair in @(@('blackpig-file-guard.mjs', $guardPath), @('blackpig-watchdog.mjs', $watchdogPath))) {
        if (-not (Test-Path -LiteralPath $pair[1] -PathType Leaf)) {
            [void]$worklogProblems.Add("缺 $($pair[0])")
            continue
        }
        $text = Get-Content -LiteralPath $pair[1] -Raw -Encoding UTF8
        if (-not $text.Contains("from './blackpig-retention.mjs'")) { [void]$worklogProblems.Add("$($pair[0]) 未 import blackpig-retention.mjs") }
        if (-not $text.Contains('bootSweep(')) { [void]$worklogProblems.Add("$($pair[0]) 缺启动时清理 bootSweep(") }
        if (-not $text.Contains('RETAIN.')) { [void]$worklogProblems.Add("$($pair[0]) 未引用共享留存常量 RETAIN") }
    }
    if (Test-Path -LiteralPath $guardPath -PathType Leaf) {
        $guardText = Get-Content -LiteralPath $guardPath -Raw -Encoding UTF8
        # ── 树根 / TTL / 终态集合（2026-12-13 口径；2026-12-14 旧树级 shell 锁已删除）──
        # 旧锁（registerShellClaim / acquireShell / shellRefusalMessage / SHELL_TOOLS /
        # bag.shell 表 / FS_SHELL_CLAIMED_BY_PEER）已整段删除；下面只断言**仍存活、且被
        # 新 scope 闸复用**的符号：shellRootOf / parentSessionOf / TTL 三常量 / 终态集合。
        # 判据一律存在式 / 否定式；否定式只查**代码行**（先剔 `//` 行注释与 JSDoc 块再匹配）。
        # 目的：真把全进程单锁写回代码，`SHELL_CLAIM_KEY` 那条照样会抓到。
        $guardCode = (($guardText -split "\r?\n") | Where-Object { -not $_.TrimStart().StartsWith('//') }) -join "`n"
        $guardCode = [regex]::Replace($guardCode, '/\*[\s\S]*?\*/', '')
        if (-not $guardCode.Contains('function shellRootOf(actor)')) { [void]$worklogProblems.Add('blackpig-file-guard.mjs 缺 shellRootOf（目录锁 / 黑猪树判定必须按会话树根分组）') }
        # 锚在声明式上：只要代码里（注释已剔）还出现 SHELL_CLAIM_KEY 的赋值/声明就算回退，不再依赖具体引号写法。
        # 直接对全文匹配会被源码里描述旧实现的注释撞成假失败，所以先剔注释再对代码行匹配。
        if ($guardCode -match '(?m)^\s*(?:export\s+)?(?:const|let|var)\s+SHELL_CLAIM_KEY\b') { [void]$worklogProblems.Add('blackpig-file-guard.mjs 仍是全进程单锁 SHELL_CLAIM_KEY（应为会话树根键）') }
        if (-not $guardText.Contains('parentSessionOf(session)')) { [void]$worklogProblems.Add('blackpig-file-guard.mjs 缺 parentSessionOf（沿 parentSessionId 找树根）') }
        foreach ($needle in @('DEFAULT_SHELL_CLAIM_TTL_MS = 120000', "SHELL_CLAIM_TTL_ENV = 'DSH_BLACKPIG_SHELL_CLAIM_TTL_MS'", 'SHELL_CLAIM_TTL_MIN_MS = 30000', "SHELL_TURN_ENDED_STATES = new Set(['idle', 'finished', 'ended', 'disposed'])")) {
            if (-not $guardText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 缺 $needle") }
        }
        foreach ($needle in @('const STALE_MAX_FILES = RETAIN.staleGuard.maxFiles', 'const STALE_TTL_MS = RETAIN.staleGuard.ttlMs', 'FS_STALE_OLD_VERSION_WRITE')) {
            if (-not $guardText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 缺 $needle") }
        }
        # ── 2026-12-23 rc.5 静默点（宿主 0.3.0-rc.5 app.asar 实查：dsh-tools 无 schemas()/definitions()；
        #    dsh-subagent 的投影 key 是 'subagent'，值是 {mode,label?,seq}|null；dsh-fs 的 FsInfo 无公开
        #    mtime 字段、FsVersion 不许解读）──
        foreach ($needle in @(
            "const snapshot = projections.getProjections(session, ['subagent'])",
            'function readableDiff(baseline, current) {',
            'return `fingerprint ${baseline} -> ${current}`',
            'Examples (not the full list): `npm install` / `pnpm add`',
            "['register', 'include', 'getAll', 'get', 'restrict', 'guard', 'execute']",
            'function allNamesOf(tools, agent)'
        )) {
            if (-not $guardText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 缺 1.4.0 rc.5 断言 $needle") }
        }
        foreach ($legacy in @('tools.schemas', "get?.('subagentIdentity')", 'mtimeNs', 'ctimeNs', 'Examples of things that are NOT read-only')) {
            if ($guardCode.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 仍含 rc.5 已失效/违规的旧写法: $legacy") }
        }

        # ── 2026-12-14 批次 2.5：目录声明闸（scope）口径 ──
        # 上面的树根 / TTL / 终态断言对应的是**仍被 scope 闸复用**的符号（旧树级 shell 锁本体
        # 已于 2026-12-14 删除），不存在「旧锁是否已死」的歧义：原先的 (f2b) 短路断言随旧锁
        # 一起删除，不再保留。
        # 新判据一律存在式 / 否定式，且 relateDir / judgeScopeDirs 先取出函数体再匹配 ——
        # 注释里写的「不要用 startsWith」「别把 same 判死」不会让断言假过或假失败。
        $exemptAt = $guardText.IndexOf('const SCOPE_EXEMPT = new Set([')
        $exemptBody = ''
        if ($exemptAt -ge 0) {
            $exemptEnd = $guardText.IndexOf('])', $exemptAt)
            if ($exemptEnd -gt $exemptAt) { $exemptBody = $guardText.Substring($exemptAt, $exemptEnd - $exemptAt) }
        }
        if ($exemptBody -eq '') {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 缺 SCOPE_EXEMPT 豁免表（默认拒绝的配套表）')
        } else {
            foreach ($name in @("'blackpig_scope'", "'blackpig_file_info'", "'load_workspace_dependencies'", "'list_mcp_resources'", "'read_mcp_resource'", "'list_mcp_resource_templates'")) {
                if (-not $exemptBody.Contains($name)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 的 SCOPE_EXEMPT 缺 $name") }
            }
            # 写类工具进豁免表 = 永久放行一类写入，必须一个都没有
            foreach ($name in @("'write'", "'edit'", "'apply_patch'", "'pwsh'", "'bash'", "'remote_download_file'", "'remote_upload_file'", "'remote_create_worktree'")) {
                if ($exemptBody.Contains($name)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 把写类工具 $name 放进了 SCOPE_EXEMPT") }
            }
        }
        # ── 2026-12-18 q20：只读 shell 命令免票 / 影子记录（保守口径）──
        # 只免手动 scope 票；工具级只加 6 个已核只读工具，pwsh/cmd 不进豁免表；
        # 写锁 / 审批 / 既有声明全部不变。判定在 takeScopeDeclaration 之前，
        # 安全只读命令不消耗票、不占目录锁；其余只记影子并继续走原票闸。
        foreach ($name in @("'cordis_inspect'", "'list_subagent_models'", "'schedule_list'", "'schedule_view'", "'video_help'", "'video_danmaku'")) {
            if (-not $exemptBody.Contains($name)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 的 SCOPE_EXEMPT 缺 q20 只读工具 $name") }
        }
        foreach ($name in @("'video_probe'", "'video_locate'")) {
            if ($exemptBody.Contains($name)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 把未确认只读的 $name 放进了 SCOPE_EXEMPT") }
        }
        foreach ($needle in @(
            "import { classifyReadShellCommand, READ_COMMAND_TOOL_NAMES } from './blackpig-read-command.mjs'",
            "if (READ_COMMAND_TOOL_NAMES.has(tool)) {",
            "verdict = classifyReadShellCommand({",
            "if (verdict.kind === 'exempt') {",
            "stats.readCommandExempt += 1",
            "if (verdict.kind === 'shadow') noteReadCommandShadow(stats, verdict, tool, warn)",
            "function noteReadCommandShadow(",
            "readCommandShadowReasons: []",
            # 2026-12-18 q20 追加（用户批准）：受控工人提示只在黑猪树且工具面含 blackpig_scope 时生效；
            # 缩短后的 scope-required 报错必须保留命令占位、参数事实、只读/写入例与“不要原样重试”。
            'const SHELL_DESC_PREFIX = ''With 1 worker pwsh needs no declaration. When 2+ workers are active: blackpig_scope first for non-exempt shell: readOnly:true for reads, paths/dirs for writes; omitted uses = unlimited; re-declare next turn or when uses run out. ''',
            'const SHELL_OPENING_HINT = ''With 1 worker pwsh needs no declaration. 2+ workers: blackpig_scope before a non-exempt pwsh call (omitted uses = unlimited; re-declare next turn or when uses run out).''',
            'if (isBlackpigTree(ctx, { agent }) !== true) return false',
            'function isRuntimeContextClearedEvent(event)',
            "source.form === 'snapshot'",
            'source.sections.length === 0',
            'function shellOpeningHintVisible(agent, text)',
            '!shellOpeningHintVisible(agent, SHELL_OPENING_HINT)',
            'const shadow = { ...original, description: SHELL_DESC_PREFIX + original.description }',
            'agentTools.register(shadow)',
            'name: SHELL_OPENING_CONTEXT_NAME',
            'kind: ''accept'', content: [...base, { type: ''text'', text: line }]',
            'no ${SCOPE_TOOL_NAME} declaration. Declare first: ',
            'Do not retry this call unchanged - declare first.',
            'return await next()'
        )) {
            if (-not $guardText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 缺 q20 读命令接线 $needle") }
        }
        if ($guardText.Contains('re-declare on a new turn. ')) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 仍含旧的 pwsh 短提示（未写 uses 用完/新轮重声明与省略 uses 不限次数）')
        }
        if ($guardText.Contains('this call has no scope declaration')) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 仍含 q20 已缩短的旧 scope-required 长句')
        }
        if ($guardText.Contains('DSH_BLACKPIG_TRUSTED_VIEWERS') -or $guardText.Contains('trustedViewers') -or $guardText.Contains('parseTrustedViewers')) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 仍含已撤销的查看器白名单/环境变量接线')
        }
        $readExemptAt = $guardText.IndexOf("if (READ_COMMAND_TOOL_NAMES.has(tool)) {")
        $takeTicketAt = $guardText.IndexOf("let decl = takeScopeDeclaration(ctx, bag, self")
        if ($readExemptAt -lt 0 -or $takeTicketAt -lt 0 -or $readExemptAt -ge $takeTicketAt) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 的只读命令免票判定不在 takeScopeDeclaration 之前（会消耗声明票/占锁）')
        }
        # ── 2026-12-30 q141：单 worker 全免（含 pwsh）/ 2+ worker 恢复旧自动声明 ──
        # 单 worker（同树除自己与根外无 running worker）时所有写操作直接放行：不取票、不占锁、
        # 不调 scope、不记账；取不到 agents 判定（unknown）⇒ fail-closed 照常加闸。
        # 2+ worker：write/edit/apply_patch 无票自动声明（旧版行为）；pwsh 写仍要显式 scope。
        # 账本（exemptWrites/exemptMisses/exemptDirty 等）已彻底删除，solo 写不留痕迹。
        foreach ($needle in @(
            'function runningSiblingWorkers(',
            'function soloWriteVerdict(',
            "if (soloWriteVerdict(ctx, exec, self) === 'solo') return await next()",
            'function autoScopeDeclaration(',
            'decl = autoScopeDeclaration(exec, tool, self, warn)',
            'function takeScopeDeclaration(',
            'stats.refusedRequired += 1',
            'When 2+ workers are active',
            'With 1 worker writes need no declaration',
            'With 1 worker pwsh needs no declaration',
            # 2026-12-30 q143：补回多文件→声明目录提示（最简同义句）。
            'Several files? Declare their directory',
            'cover several files at once',
            'declaring their directory is usually cheaper'
        )) {
            if (-not $guardText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 缺 q141 断言 $needle") }
        }
        # 单 worker 放行判定必须在 takeScopeDeclaration 之前（不取票/不占锁）。
        $soloAt = $guardText.IndexOf("if (soloWriteVerdict(ctx, exec, self) === 'solo') return await next()")
        $takeAt = $guardText.IndexOf('let decl = takeScopeDeclaration(ctx, bag, self')
        if ($soloAt -lt 0 -or $takeAt -lt 0 -or $soloAt -ge $takeAt) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 的单 worker 放行判定不在 takeScopeDeclaration 之前（会消耗声明票/占锁）')
        }
        # 多 worker 自动声明必须在 scope-required 之前。
        $autoAt = $guardText.IndexOf('decl = autoScopeDeclaration(exec, tool, self, warn)')
        $reqAt = $guardText.IndexOf('throw new FsError(scopeRequiredMessage(tool), SCOPE_REQUIRED)')
        if ($autoAt -lt 0 -or $reqAt -lt 0 -or $autoAt -ge $reqAt) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 的多 worker 自动声明不在 scope-required 之前')
        }
        # q141 负断言：q130 账本相关符号彻底删除（零残留）。
        foreach ($banned in @(
            'exemptWrites', 'exemptMisses', 'exemptDirty', 'exemptLedgerClaimOf', 'promoteExemptLedger',
            'activeExemptWalks', 'markExemptMiss', 'markExemptDirty', 'recordExemptWriteIntent',
            'findScopeConflict', 'soloExemptCalls', 'soloExemptWrites', 'exemptPromotions',
            'exemptRecorded', 'exemptTicket', 'exemptRoot', 'exemptTargets', 'exempt:'
        )) {
            if ($guardText.Contains($banned)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 仍含已删除的 q130 账本符号 $banned") }
        }
        $readCmdPath = Join-Path $pkgDir 'blackpig-read-command.mjs'
        if (-not (Test-Path -LiteralPath $readCmdPath -PathType Leaf)) {
            [void]$worklogProblems.Add('缺 blackpig-read-command.mjs（只读 shell 分类器）')
        } else {
            $readCmdText = Get-Content -LiteralPath $readCmdPath -Raw -Encoding UTF8
            foreach ($needle in @(
                'export function classifyReadShellCommand(',
                'export const READ_COMMAND_TOOL_NAMES = new Set([',
                "win32: new Set(['pwsh', 'cmd'])",
                "return result('shadow', shell, platform, false, 'platform-unverified', true)",
                "'cmd-external-not-exempt'",
                "'launch-not-exempt'"
            )) {
                if (-not $readCmdText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-read-command.mjs 缺 $needle") }
            }
            foreach ($banned in @('parseTrustedViewers', 'trusted-viewer-verified-file', 'open-verified-local-directory', 'nested-cmd-read-only', 'verifyDirectory(', 'verifyRegularFile(', "from 'node:fs'")) {
                if ($readCmdText.Contains($banned)) { [void]$worklogProblems.Add("blackpig-read-command.mjs 仍含已撤销的只读边界例外 $banned") }
            }
            if ($readCmdText.Contains('child_process') -or $readCmdText.Contains('execSync') -or $readCmdText.Contains('spawnSync')) {
                [void]$worklogProblems.Add('blackpig-read-command.mjs 不该执行命令（只做静态解析）')
            }
        }
        if (-not $guardText.Contains('function relateDir(')) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 缺 relateDir（目录关系必须按路径段判定）')
        }
        $relateFn = [regex]::Match($guardText, '(?s)function relateDir\([^\r\n]*\).*?\r?\n\}')
        if (-not $relateFn.Success) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 的 relateDir 函数体取不到，无法校验判据')
        } else {
            $relateBody = $relateFn.Value
            if ($relateBody.Contains('.startsWith(')) {
                [void]$worklogProblems.Add('blackpig-file-guard.mjs 的 relateDir 用了裸 startsWith（E:/ab 与 E:/a 会被误判成父子）')
            }
            if (-not $relateBody.Contains('segmentsOf(')) {
                [void]$worklogProblems.Add('blackpig-file-guard.mjs 的 relateDir 未按路径段比较（缺 segmentsOf）')
            }
        }
        if (-not $guardText.Contains('function judgeScopeDirs(')) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 缺 judgeScopeDirs（声明宽度校验）')
        }
        $judgeFn = [regex]::Match($guardText, '(?s)function judgeScopeDirs\([^\r\n]*\).*?\r?\n\}')
        if (-not $judgeFn.Success) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 的 judgeScopeDirs 函数体取不到，无法校验判据')
        } else {
            $judgeBody = $judgeFn.Value
            # 只拒「声明是 cwd 的严格祖先」：relateDir(decl, cwd) === 'ancestor'
            if (-not $judgeBody.Contains("relateDir(key, cwdKey) === 'ancestor'")) {
                [void]$worklogProblems.Add("blackpig-file-guard.mjs 的 scope-too-wide 判据不是 relateDir(decl, cwd) === 'ancestor'（cwd 本身必须可声明）")
            }
            if ($judgeBody.Contains("relation === 'same'")) {
                [void]$worklogProblems.Add('blackpig-file-guard.mjs 仍把「声明 == cwd」判成 scope-too-wide（cwd 本身应合法）')
            }
            if ($judgeBody.Contains('.startsWith(')) {
                [void]$worklogProblems.Add('blackpig-file-guard.mjs 的 judgeScopeDirs 用了裸 startsWith 做目录冲突判定')
            }
        }
        if (-not $guardText.Contains('function isBlackpigTree(')) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 缺 isBlackpigTree（闸门只在黑猪树内生效）')
        }
        if (-not $guardText.Contains("ctx.on('tools/post-execute'")) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 缺 tools/post-execute 监听（命令结束必须立即释放声明票）')
        }
        # ── 2026-12-14 批次 2.8：tools 服务就绪时序（防止「当场同步注册」被改回去）──
        # 判据只看**代码**（$guardCode，注释已剔）：注释里写「用 ctx.inject」不算数；
        # 真把 inject 分支删成「apply 里无条件同步注册」，下面两条必然命中。
        if (-not $guardCode.Contains("ctx.inject(['tools']")) {
            [void]$worklogProblems.Add("blackpig-file-guard.mjs 缺 ctx.inject(['tools']（目录锁必须等 tools 服务就绪再装，不能在 apply 里当场 ctx.get('tools')）")
        }
        # 安装动作必须出现在 inject 调用**之后**（= 在回调里装）；只有能力探测、没有注入也算回退。
        # 注意 installScopeGate 的定义（:2877）早于调用（:3218），所以先截 inject 之后的片段再找。
        $capAt = $guardCode.IndexOf("typeof ctx?.inject === 'function'")
        $injectAt = $guardCode.IndexOf("ctx.inject(['tools']")
        $afterInject = ''
        if ($injectAt -ge 0) { $afterInject = $guardCode.Substring($injectAt) }
        $installAt = -1
        if ($afterInject -ne '') { $installAt = $afterInject.IndexOf('installScopeGate(') }
        if ($capAt -lt 0 -or $injectAt -lt 0 -or $installAt -lt 0) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 的目录锁没有 inject 分支（必须有 ctx.inject 能力探测 + 在回调里安装；无条件同步注册不能是唯一路径）')
        }
        # 注册失败必须打印具体原因，不是静默 return false（旧行为只打一句「闸关了」，排查只能重猜）
        if (-not $guardCode.Contains('function describeToolsService(')) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 缺 describeToolsService（tools 服务不可用时必须打印它的实际形状）')
        }
        if (-not $guardCode.Contains('${describeToolsService(tools)}')) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 的「tools 服务不可用」告警没带 describeToolsService(tools) 诊断（等于静默）')
        }
        if (-not $guardCode.Contains('function errorDetail(') -or -not $guardCode.Contains('${errorDetail(error)}')) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 缺 errorDetail（注册抛错必须打印 name: message + stack 前几行）')
        }
    }
    # (f3) 2026-12-14 批次 2.5：任务清单两条新判据 —— [STALE-OPEN] 与 answered-without-dispatch。
    #      判据取常量名与文案原文：常量被删 / 文案被改写都会命中（注释里的解释不算）。
    $taskListPath = Join-Path $pkgDir 'blackpig-task-list.mjs'
    if (-not (Test-Path -LiteralPath $taskListPath -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 blackpig-task-list.mjs（任务清单）')
    } else {
        $taskListText = Get-Content -LiteralPath $taskListPath -Raw -Encoding UTF8
        foreach ($needle in @(
            "STALE_OPEN_MARKER = '[STALE-OPEN]'",
            "ANSWERED_WITHOUT_DISPATCH = 'answered-without-dispatch'",
            "REPORT_WAITING_MARKER = '[REPORT-WAITING]'",
"IDLE_CHECK_MARKER = '[IDLE-CHECK]'",
            "from './blackpig-budget.mjs'",
            'budgetDisplayLineFor(workerId)',
            'export function staleOpenLine(item, turns, options = {})',
            '(`answered-without-dispatch`): dispatch a worker or drop it.',
            'all ${workers.length} reported; still checking. ${REPORT_WAITING_NEXT}',
            'all ${workers.length} reported; still open. ${REPORT_WAITING_NEXT}',
            'dispatch implementation/acceptance work (follow up via `blackpig_send_to_subagent` or start a new worker), ',
            'mark answered, set needs_user, set deferred with the named dependency, or drop it. ',
            'approval-unknown',
            'approval-waiting',
            'jobs-unknown',
            'goal-unknown',
            'inbox-unknown',
            'idleWakeSignature(sessionId, items)',
            'Once per state.',
            # 2026-12-25：短唤醒 + idle-check 快照；报告格式事后静态标注（多形态证据、不拦截）。
            'IDLE_CHECK_WAKE_TEXT',
            'See blackpig:idle-check; act this turn.',
            'setIdleCheckReminder(',
            'clearIdleCheckReminder(',
            'export function analyzeReportFormat(text)',
            'export function noteReportFormat(',
            'export function reportFormatOf(childId, roundId)',
            'report format: ok (RESULT/EVIDENCE/FILES; evidence=verifiable)',
            'report format: incomplete (missing ',
            'evidence=unverified',
            'reportFormatOf(workerId, roundIdOfChild(workerId))',
            'function hasVerifiableEvidence(parts)',
            'function looksLikePathLine(line)',
            'function stripInlineCode(line)',
            'const outsideCode = []',
            'if (inFenceCode) continue',
            'outsideCode.some(looksLikePathLine)',
            'function splitReportSections(text)',
            "deferred-needs-note",
            '`items` is required: exactly one entry `{ "text": "<one-line task>" }`. The system assigns its id `q<n>`.',
            'required for `deferred`, optional for other statuses',
            'worker-live-running:',
            "'agents', false",
            'worker-tree-running:',
            'export function parseReportLimit(raw)',
            'report_limit: {',
            'export function reportLimitLine(limit)',
            'REPORT LIMIT: ≤ ${limit.max_lines} lines, ≤ ${limit.max_chars} chars.',
            'export function evaluateReportLimit({ childId, roundId, text } = {})',
            'export function reportLimitCounts(text)',
            'export function setChildReportLimit(childId, limit)',
            'export function childReportLimitOf(childId)',
            "marker: 'over-limit'",
            'annotation: annotationOverride',
            'const detail = options?.detail === true',
            # 2026-12-26 新契约：blackpig_start_task 注册入口、单 worker、token_limit/deadlineMs 必填无默认、
            # model_index 全局模型池选择、预算四维展示结构。
            "NEW_TASK_LIST_TOOL = 'blackpig_start_task'",
            "export const PROGRESS_UPDATE_TOOL = 'blackpig_progress_update'",
            'Start ONE new worker for ONE new task (one call per task)',
            'tools` (non-empty indices/names; new worker — the plugin picks the minimal mode; never pass a preset/mode code)',
            'reuse_worker` (existing idle/finished childSessionId or unique id8; omit `tools`/`skills` — the worker keeps its frozen mode)',
            "add('tool-selection-required',",
            "required: ['token_limit']",
            'is required: { token_limit } positive integer 1..',
            'deadlineMs: {',
            'REQUIRED: positive ms deadline (no default); values below 60000 become 60000. Timeout marks `timeout`, notifies once, and never stops the worker.',
            'model_index: {',
            'REQUIRED: 1-based index in the Model pool shown in the roster (no default)',
            'reuse_worker: {',
            'reuse_worker: {',
            'Alternative to `tools`: reuse an idle/finished worker (childSessionId or unique id8 prefix) for this new task.',
            'Do not pass id/task.',
            'is refused before side effects.',
            'The system assigns its id `q<n>` and shows it on the panel; the receipt returns that id.',
            'export function nextQuestionId(sessionId)',
            'export function openTasksOfWorker(sessionId, childSessionId)',
            'dispatch-choice-conflict',
            'reuse-worker-invalid',
            'export function isValidWorkerId',
            'const WORKER_ID_RE = /^(?!00000000$)(?!00000000-0000-0000-0000-000000000000$)(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8})$/',
            '`reuse_worker` accepts only a valid worker id (full UUID or 8-char id8); bad values/sentinels → `reuse-worker-invalid`.',
            'For a NEW worker omit `reuse_worker` and pass `tools`; pass `reuse_worker` only to reuse a valid worker id.',
            "pattern: '^\\s*(?!00000000\\s*$)(?!00000000-0000-0000-0000-000000000000\\s*$)(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8})\\s*$'",
            'export function rollbackNewTask',
            'rollbackNewTask(sessionId, taskId, requirementRow.id)',
            "if (dispatch === null || typeof dispatch !== 'object' || dispatch.ok !== true) {",
            'Task ${taskId} created.',
            'deadlineMs is required (a positive number of milliseconds) and has no default; nothing was registered.',
            'deadline-required',
            "required: ['text', 'tokensUsed', 'tokenLimit', 'tokensRemaining', 'status', 'usageMissing']",
            'token_limit: { type: ''integer'', minimum: 1, maximum: BUDGET_TOKEN_LIMIT_MAX }',
            'budgetSummaryOf(',
            'budget: {',
            # 2026-12-19 dispatch-only task-list: consultation removed; 2026-12-26 basis/reason fields removed.
            'needs_user with reason, deferred with a named dependency, or drop. Once per state.',
            'closeMission(sessionId, slug,',
            'export function humanMessageTextOf(',
            'export function latestHumanRequestOf(',
            'export function legacyRequestForTurn(',
            'request: originRequest',
            'This investigation has NOT come back. Do not answer, do not conclude, do not guess, and do not present a partial conclusion; if you are not certain, do not answer.',
            # 2026-12-21 1.2.2 候选：超时扫描定时器归 task-list 单槽（owner 唯一）+ 重启最小恢复 + timeout 只是未回报标记。
            'export const DEFAULT_QUESTION_SWEEP_MS = 30000',
            "export const QUESTION_SWEEP_ENV = 'DSH_BLACKPIG_QUESTION_SWEEP_MS'",
            'export function ensureQuestionTimeoutSweep(intervalMs, options = {})',
            'export function stopQuestionTimeoutSweep(owner)',
            'export function resolveQuestionSweepIntervalMs(configured)',
            'export function refreshPendingReminder(sessionId, at, warn = defaultQuestionSweepWarn)',
            'export function recoverTaskListFromLedger(sessionId, options = {})',
            'export function reconcileLiveWorkers(sessionId, options = {})',
            'export function liveWorkerStateOf(agentsService, childSessionId)',
            'export function agentsServiceOf(ctx)',
            "STALE_RUNNING_MARKER = '[STALE-RUNNING]'",
            'crashed/no report',
            'deadline passed; still running, not stopped',
            "QUESTION_SWEEP_KEY = Symbol.for('dsh-blackpig-mode:question-timeout-sweep:v1')",
            'if (slot.sweeping === true) return []',
            'evicted at the ${MISSIONS_ITEMS_MAX}-entry ledger cap, or CLOSEd',
            'checking stays refused fail-closed (checking-needs-worker)',
            'armQuestionTimeoutSweep()',
            # 2026-12-30：accepted 续派只重开 open/checking 的那一条未结任务（taskId），
            # answered/dropped 为终态绝不复活（修 send-after-close 放行）。
            "if (item.status !== 'open' && item.status !== 'checking') continue",
            "if (taskId !== '' && String(item.id) !== taskId) continue",
            # 2026-12-30 1.2.16 slice 5：需求实体 R（工具/状态机/持久化/归属/进度）+ [GATE] 发言闸门两套文案。
            "export const REQUIREMENT_TOOL = 'blackpig_requirement'",
            'export function requirementsOf(sessionId, warn)',
            'export function nextRequirementId(sessionId)',
            'export function createRequirement(sessionId, text, options = {})',
            'export function updateRequirementStatus(sessionId, args, options = {})',
            'export function attachRequirementChild(sessionId, requirementId, taskId, options = {})',
            'export function requirementProgressOf(row, sessionId)',
            'export function requirementOutputOf(row, sessionId)',
            'export function gateTextFor(sessionId, options = {})',
            'export function markUserRequest(sessionId)',
            'export function clearUserRequest(sessionId)',
            'export function isUserTurn(sessionId)',
            'export function markTurnToolUsed(sessionId)',
            'export function userTurnToolUsed(sessionId)',
            '[GATE] Active requirements: ',
            'Requirement ${id} created.',
            'To finish: `blackpig_requirement({"id":"r5","status":"done"})` → `Requirement r5 is now done.`',
            '[GATE] New user request: call blackpig_requirement({ text }) first; start_task is refused without an open requirement.',
            'reuse it if the same; else call blackpig_requirement({ text }) first.',
            '[GATE] No open requirement: Internal turn: create one with blackpig_requirement({ text }).',
            'Waiting for subagents is unnecessary — 0 text is fine; call tools and speak only when the result is ready.',
            'Investigation is NOT back: do not answer, conclude, guess, or forecast while any worker is running. Speak only when the user must act; else wait.',
            'If the findings should outlive the worker, have it write the full report to a file and cite the path in OUT; remove the file when the task ends.',
            'requirement-required',
            'requirement-unknown',
            'requirement-closed',
            'requirement-status-invalid',
            'requirement-unknown-id',
            'requirement-text-required',
            'REQUIRED: the open/working requirement `r<n>` this task belongs to',
            # 2026-12-30 q60 / 1.2.17：question 描述与真实校验一致（root 必填；非 root 继承可省）。
            'REQUIRED: the open/working requirement `r<n>` this task belongs to (pass it explicitly; there is no auto-pick).',
            'REQUIRED: the open/working requirement `r<n>` this task belongs to',
            'taskItem.parent = requirementRow.id',
            'attachRequirementChild(sessionId, requirementRow.id, taskId, { warn })',
            # 2026-12-30（q55 / 1.2.17）：R/Q 编号只扫本会话（内存 + 本会话台账），parent 随 missions 台账持久化/恢复。
            'for (const row of requirementsOf(sessionId)) consider(row?.id)',
            'for (const item of Array.isArray(bucket?.items) ? bucket.items : []) {',
            "parent: typeof row.parent === 'string' ? row.parent.trim() : ''",
            "...row.parent === '' ? {} : { parent: row.parent },",
            'requirement: requirementRow.id,',
            'name: REQUIREMENT_TOOL,',
            'event?.type === ''user/message''',
            'last.role === ''user'''
        )) {
            if (-not $taskListText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-task-list.mjs 缺 $needle") }
        }
        # 2027-01-01 1.2.39：schema oneOf / 双模板 / 全零 id 拒绝 / brief schema 权威面 / 超时计数与 [TIMEOUT-WAKE]。
        foreach ($needle in @(
            'New dispatch: pass `tools`, omit `reuse_worker`. Reuse: pass only `reuse_worker`, omit `tools`/`skills`.',
            'Non-compliant: both `tools` and `reuse_worker` (`dispatch-choice-conflict`); an empty or all-zero `reuse_worker` such as ""/"00000000"/"00000000-0000-0000-0000-000000000000" (`reuse-worker-invalid`).',
            'For a new worker: non-empty numbered tools needed (indices from the roster). New dispatch: pass `tools` and omit `reuse_worker`. With `reuse_worker`: omit `tools`/`skills`; passing both is refused `dispatch-choice-conflict`.',
            "oneOf: [{ required: ['tools'] }, { required: ['reuse_worker'] }],",
            'let template = reuseValid ? START_TASK_TEMPLATE_REUSE : START_TASK_TEMPLATE_NEW',
            'const hasToolsField = args?.tools !== undefined',
            'const keepTools = hasToolsField',
            'template = keepTools ? START_TASK_TEMPLATE_NEW : START_TASK_TEMPLATE_REUSE',
            'delete `reuse_worker` to keep `tools` (new worker)',
            'delete `tools`/`skills` to keep `reuse_worker` (the reused worker keeps its frozen mode)',
            '`brief` is required: see the `blackpig_start_task` `brief` field schema for the three sections (`TASK:` what to do / `INPUT:` / `OUT:`).',
            'Missing sections → `brief-not-structured`; unparsable INPUT → `input-paths-unparseable`; both errors include a copyable template.',
            'INPUT has no parsable absolute path: put one absolute path per line (Windows `C:\\dir\\file.md`; POSIX `/dir/file.md`), or write `none`. Nothing was created or dispatched.',
            'Sentinels such as "no"/"false"/"none"/"yes"/"0"/"null"/"undefined"/"new" and empty/all-zero ids such as "00000000" are refused.',
            'brief: `${brief}\n\n${reportLimitLine(reportLimit)}`,',
            "export const TIMEOUT_COUNTS_KEY = Symbol.for('dsh-blackpig-mode:timeout-counts:v1')",
            'export const TIMEOUT_WAKE_WORKER_CONSECUTIVE = 2',
            'export const TIMEOUT_WAKE_WORKER_TOTAL = 3',
            'export const TIMEOUT_WAKE_TREE_TOTAL = 10',
            'export function timeoutWakeText(',
            '[TIMEOUT-WAKE] ${q} worker ${id8}: ${workerTotal} timeout(s) total, ${workerConsecutive} consecutive — check its last report / brief boundary and time estimate; tighten/split/extend; NOT stopped. Check with blackpig_query({near:"*"}).${treePart}',
            'Session timeouts: ${tree} — this is a pattern, not a one-off; review brief scope/deadlines before dispatching more.',
            '[TIMEOUT] ${q} worker ${id8} deadline passed; NOT stopped, status timeout. Read its last report and diagnose: brief scope too large, deadline too short, or worker stuck; continue/re-scope/update via blackpig_progress_update; do not assume failure. Check with blackpig_query({near:"*"}).',
            'function deliverTimeoutWakes(slot, warn)',
            'if (typeof slot?.followupOf !== ''function'') return 0',
            'if (!sent) continue',
            'state.trees.delete(sessionId)',
            'record.total = timeoutCountOf(record.total) + 1',
            'record.consecutive = timeoutCountOf(record.consecutive) + 1',
            'state.trees.set(sessionId, timeoutCountOf(state.trees.get(sessionId)) + 1)',
            'function pruneTimeoutWorkerIfIdle(state, key)',
            'state.workers.delete(key)',
            'state.workers.delete(timeoutWorkerKey(sessionId, childId))',
            'clearTimeoutTotal(sessionId, childId)',
            'clearTimeoutConsecutive(sessionId, childId)',
            'noteQuestionTimeoutCount(sessionId, item.id, worker.childSessionId, at)',
            'deliverTimeoutWakes(slot, warn)',
            'if (status === QUESTION_WORKER_REPORTED) {',
            'else if (status !== QUESTION_WORKER_TIMEOUT) {',
            'const workerHit = consecutive >= TIMEOUT_WAKE_WORKER_CONSECUTIVE || total >= TIMEOUT_WAKE_WORKER_TOTAL',
            'const treeHit = treeTotal >= TIMEOUT_WAKE_TREE_TOTAL && !wokenTrees.has(sessionId)'
        )) {
            if (-not $taskListText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-task-list.mjs 缺 1.2.39 断言 $needle") }
        }
        # 1.2.39 超时计数不新增定时器：全文件 setInterval/setTimeout 仍各 1 处（既有扫描/IDLE 唤醒）。
        if (([regex]::Matches($taskListText, 'setInterval\(')).Count -ne 1) { [void]$worklogProblems.Add('blackpig-task-list.mjs 出现多余 setInterval（1.2.39 超时计数不得新增定时器）') }
        if (([regex]::Matches($taskListText, 'setTimeout\(')).Count -ne 1) { [void]$worklogProblems.Add('blackpig-task-list.mjs 出现多余 setTimeout（1.2.39 超时计数不得新增定时器）') }
        # 2027-01-01 1.2.39 修复：register / reactivate 不得再清累计 total（只有 reported / 唤醒成功清账）。
        if (([regex]::Matches($taskListText, 'clearTimeoutTotal\(sessionId, childId\)')).Count -ne 1) {
            [void]$worklogProblems.Add('blackpig-task-list.mjs 的 clearTimeoutTotal 调用不是仅 1 处（只允许 reported 清账；register/reactivate 不得清 total）')
        }
        if (([regex]::Matches($taskListText, 'clearTimeoutConsecutive\(sessionId, childId\)')).Count -ne 2) {
            [void]$worklogProblems.Add('blackpig-task-list.mjs 的 clearTimeoutConsecutive 调用不是仅 1 处（只允许结算清 consecutive）')
        }
        foreach ($legacy in @(
            'CONSULTATION_IMMUTABLE',
            'CONSULTATION_BASIS_REQUIRED',
            'parseCompletionNote',
            'target.consultation === true',
            'Set `consultation: true` ONLY for a pure discussion',
            'wait until every worker on it settles (reported / failed / empty-report / timeout), and if you are not certain, do not answer.',
            # 2026-12-23：续派跳过 answered 的旧分支与 detail 参数长描述已删，不许回灌。
            "if (item.status === 'answered' || item.status === 'dropped') continue",
            'Pass true for the FULL list (all items, including unchanged completed ones)',
            # 2026-12-26 新契约：basis/reason 字段、report_mode/close 可见参数、旧工具名退出，不得回灌。
            'validateCompletionFields',
            'ANSWERED_NEEDS_BASIS_MESSAGE',
            'answered-needs-basis',
            'basis',
            'report_mode',
            'close: true',
            'blackpig_subagent_preset',
            'blackpig_new_task_list',
            # q55：编号不得再扫全部会话（会让本会话跳号/重启回退）。
            'for (const bucket of taskListState().sessions.values())',
            'for (const rows of requirementState().bySession.values())',
            'Task-list entry id answered (e.g. `q3`); defaults to the only item id when this call creates one.'
            # 1.2.31：reuse_worker 不再接受空/哨兵；旧 trim-only 与失败后不回滚、catch 吞错路径不得回灌。
            "const reuse = typeof args?.reuse_worker === 'string' ? args.reuse_worker.trim() : ''",
            "const template = reuse !== '' ? START_TASK_TEMPLATE_REUSE : START_TASK_TEMPLATE_NEW",
            "if (reuse !== '') {",
            'return refuse(''tool-failed'', `${NEW_TASK_LIST_TOOL} failed: ${error instanceof Error ? error.message : String(error)}`)',
            # 1.2.39：旧 brief/reuse 复述、旧 TIMEOUT 文案、旧 pattern 不得回灌。
            '`reuse_worker` accepts only a valid worker id (full UUID or 8-char id8); for a NEW worker omit it and pass `tools`',
            "pattern: '^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{8})$'",
            '`brief` is required: three sections — `TASK:` what to do; `INPUT:` one absolute path per line, or `none`; `OUT:` action only / conclusion only / relay (as in blackpig_start_task).',
            'INPUT has no parsable absolute path: put one absolute path per line (Windows `C:\\dir\\file.md`; POSIX `/dir/file.md`), or write `none`. The worker cannot see this conversation.',
            'deadline passed; NOT stopped, status timeout. Check with blackpig_query({near:"*"}); follow up or update via blackpig_progress_update.',
            'not: { required: [''tools''] }'
        )) {
            if ($taskListText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-task-list.mjs 仍含已删除旧串: $legacy") }
        }
        foreach ($needle in @(
            'roundIdOfChild(childSessionId)',
            'function roundIdOfChild(',
            "ctx.on('subagent/start'",
            'const pendingIdleCheck = new Map()',
            'pendingIdleCheck.set(sessionId, turn)',
            "ctx.on('agent/status'",
            "if (agent.status !== 'idle') return false"
        )) {
            if (-not $taskListText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-task-list.mjs 缺轮次支持 $needle") }
        }
        if (-not $taskListText.Contains('found.push(''approval-unknown'')')) { [void]$worklogProblems.Add('任务清单审批表读失败未按 approval-unknown 处理（必须存在的范围是新版文案）') }
        foreach ($needle in @('found.push(''approval-waiting'')','found.push(''jobs-unknown'')','found.push(''goal-unknown'')','found.push(''inbox-unknown'')')) { if (-not $taskListText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-task-list.mjs 缺等待对象 unknown 分支 $needle") } }
    }
    # (f2) 2026-12-13：blackpig-worker 的注册面必须仍是 31 项。
    #      bp-worker-restrict 把下发面收到 15 项，但 acquireScope(blackpig-worker) 拿到的注册面上
    #      **看不到**这条 restriction（名册只走注册面），一旦再加挂任何"初始化时 restrict"的插件，
    #      注册面就再少一截 —— 名册因此曾经把该模式列成 — [unknown]。
    #      判据是**存在式**：数 compositionInventory() 里 blackpig-worker 行的 bp-worker-restrict，
    #      有且仅有一条（多一条 = 有人在别处又挂了它，少一条 = 收窄被摘掉）。
    #      另外名册源码里不许再出现 `names.length === 0 ⇒ live:false` 这条把空面判成 unknown 的老路。
    if ($guardText.Contains("'bp-worker-restrict'") -or $guardText.Contains("dsh-bp-worker-restrict")) { [void]$worklogProblems.Add('blackpig-file-guard.mjs 不该涉及 bp-worker-restrict（那是 preset 侧插件）') }
    $rosterF2 = Join-Path $pkgDir 'blackpig-roster.mjs'
    if (-not (Test-Path -LiteralPath $rosterF2 -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 blackpig-roster.mjs（名册）')
    } else {
        $rosterText = Get-Content -LiteralPath $rosterF2 -Raw -Encoding UTF8
        # 锚在「把**空工具面**判成 live:false / unknown」这条老路上，而不是裸的 `names.length === 0`：
        # ① 空面直接决定 live 值 —— `live: names.length === 0 ? false : …`（判的是 live，不是 `why:` 那行）；
        # ② 或者直接把空面写死成 `live: false`（`tools: []` 后紧跟 live:false）；
        # ③ 三元里 `names.length === 0 ?` 分支后面紧跟 `live: false`。
        # 旧写法 `$rosterText.Contains('names.length === 0')` 会撞上 :326 无关且**合法**的 header 解析行
        # （`why: names.length === 0 ? 'empty tool list in header' : 'ok'`，那里决定的是「有没有请求头」，
        #  不是「注册面空就判死」），所以老的整串匹配既假失败、又检不到真正的回退写法。
        # 只查代码行（`//` 行注释与 JSDoc 块先剔掉），注释里写「不要再这样写」不算回退。
        $rosterCodeF2Lines = @($rosterText -split "\r?\n" | ForEach-Object { $_ } |
            Where-Object { -not $_.TrimStart().StartsWith('//') })
        $rosterLiveFalseOnEmpty = $false
        foreach ($ln in $rosterCodeF2Lines) {
            $code = [regex]::Replace($ln, '/\*[\s\S]*?\*/', '')
            if ($code -match 'live\s*:[^,}\r\n]*names\.length\s*(===|==)\s*0\s*\?\s*false') { $rosterLiveFalseOnEmpty = $true; break }
            if ($code -match 'names\.length\s*(===|==)\s*0\s*\?[^\r\n]*live:\s*false') { $rosterLiveFalseOnEmpty = $true; break }
            if ($code -match 'tools:\s*\[\]\s*,\s*live:\s*false|null\s*,\s*live:\s*false') { $rosterLiveFalseOnEmpty = $true; break }
        }
        if (-not $rosterLiveFalseOnEmpty) {
            # 跨行写法：`if (names.length === 0) { … live: false … }` —— 必须落在**同一条 if** 里（花括号配平收口），
            # 不许越过该 if 的收口去碰后面另一条 if 里的 live:false（`toolNames.length === 0` 那条是**合法的**：
            # 三级取数全落空才不 live，不是「注册面空就判死」）。用 [regex] 静态调用，避免 -match 的逐行语义。
            $f2All = $rosterCodeF2Lines -join "`n"
            $f2If = [regex]::Match($f2All, 'names\.length\s*(===|==)\s*0\s*\)\s*\{')
            if ($f2If.Success) {
                $f2Tail = $f2All.Substring($f2If.Index + $f2If.Length)
                $f2Depth = 1
                $f2End = -1
                for ($f2ci = 0; $f2ci -lt $f2Tail.Length; $f2ci++) {
                    $f2ch = $f2Tail[$f2ci]
                    if ($f2ch -eq '{') { $f2Depth++ } elseif ($f2ch -eq '}') { $f2Depth--; if ($f2Depth -le 0) { $f2End = $f2ci; break } }
                }
                if ($f2End -gt 0 -and ([regex]::Match($f2Tail.Substring(0, $f2End), 'live:\s*false')).Success) { $rosterLiveFalseOnEmpty = $true }
            }
        }
        if ($rosterLiveFalseOnEmpty) { [void]$worklogProblems.Add('名册仍把"空注册面"判成 unknown（应保留 live:true + source=registered）') }
    }
    if (Test-Path -LiteralPath $watchdogPath -PathType Leaf) {
        $wdText = Get-Content -LiteralPath $watchdogPath -Raw -Encoding UTF8
        foreach ($needle in @('export const SETTLE_TTL_MS = RETAIN.settleLedger.ttlMs', 'export const SETTLE_MAX_FILES = RETAIN.settleLedger.maxFiles', 'export const SETTLE_STUCK_MS = RETAIN.settleLedger.stuckMs', "export const SETTLE_STUCK_MARKER = '[SETTLE-STUCK]'", 'stuckNotified', "state: item.state === 'pending'")) {
            if (-not $wdText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-watchdog.mjs 缺 $needle") }
        }
        # gave-up 必须在清理里被剔除（不是只受 TTL 约束）
        if (-not $wdText.Contains("filter((item) => item?.state !== 'gave-up')")) {
            [void]$worklogProblems.Add('blackpig-watchdog.mjs 的 sweep 未剔除 gave-up 条目')
        }
        # 报警文案的四要素必须在代码里逐字可验
        foreach ($needle in @('finished ${minutes}m ago without a settlement notice', 'stopReason=', 'retries=${attempts}). Ignore / check whether the parent can be woken.')) {
            if (-not $wdText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-watchdog.mjs 的 [SETTLE-STUCK] 文案缺 $needle") }
        }
        # 2026-12-21 1.2.2 候选：超时扫描定时器的唯一 owner 归 task-list；看门狗只交间隔与日志器、按原名 re-export 常量。
        foreach ($needle in @(
            'ensureQuestionTimeoutSweep(questionSweepMs, { warn, owner: ''watchdog'' })',
            'stopQuestionTimeoutSweep(''watchdog'')',
            'refreshPendingReminder(sessionId, at, warn)',
            'noteReportFormat({ childId, roundId, text: last.text, at })',
            'evaluateReportLimit({ childId, roundId, text: last.text })',
            'report format: over-limit',
            'report format: over-limit (lines ${limitVerdict.counts.lines}',
            'export { DEFAULT_QUESTION_SWEEP_MS, QUESTION_SWEEP_ENV }'
        )) {
            if (-not $wdText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-watchdog.mjs 缺 1.2.2 超时扫描归 task-list 契约 $needle") }
        }
        foreach ($gone in @('REPORT_LIMIT_REWORK_TEXT', 'bp-report-limit-', 'report-limit rework', 'callSendMessage(')) {
            if ($wdText.Contains($gone)) { [void]$worklogProblems.Add("blackpig-watchdog.mjs 不应再含事后返工/重发字符串 $gone") }
        }
        if ($wdText.Contains('questionTimer') -or $wdText.Contains('export const DEFAULT_QUESTION_SWEEP_MS')) {
            [void]$worklogProblems.Add('blackpig-watchdog.mjs 又自己建问题超时定时器/常量（1.2.2 起归 blackpig-task-list.mjs 单槽所有）')
        }
    }

    # (f3) 2026-12-17：子代理模型选择。provider/model 是宿主 catalog 的 opaque
    # 值（可以含 / 多段），不得被路径式 isId 拒绝；但 sessionId 仍必须走 isId。
    $smPath = Join-Path $pkgDir 'blackpig-subagent-model.mjs'
    $smClientPath = Join-Path $pkgDir 'client.js'
    if ((Test-Path -LiteralPath $smPath -PathType Leaf) -and (Test-Path -LiteralPath $smClientPath -PathType Leaf)) {
        $smText = Get-Content -LiteralPath $smPath -Raw -Encoding UTF8
        $smClient = Get-Content -LiteralPath $smClientPath -Raw -Encoding UTF8
        foreach ($needle in @('function isValueId(value)', 'isValueId(value.provider)', 'isValueId(value.model)', '!isId(record.sessionId)', '!isId(payload.sessionId)', 'isValueId(record.provider)', 'isValueId(record.model)', 'MAX_NOTE_LENGTH = 80', 'export async function readRootModelPool(ctx, sessionId)', "endpoint === 'set-pool'", 'set-pool requires sessionId and models', 'Supported endpoints are get, set, clear, set-pool, and set-selection.', 'poolSelection', 'set-selection requires sessionId and models', '(notes/priceScore stay global via set-pool).', 'sessionPool: sessionPoolCopy(state, payload.sessionId)', 'const setSelection = (sessionId, models, validate)', 'sessionPoolCopy(next, sessionId)', 'selected model is not in the model pool', 'FORMAT_VERSION = 4', 'MAX_PRICE_SCORE = 100', 'function priceScoreOf(value)', 'priceScoreOf(value.priceScore)', 'return value >= 0 && value <= MAX_PRICE_SCORE ? value : null;', "key === 'priceScore'", "allowLegacyPrice && key === 'price'", 'poolEntryOf(candidate, raw.version === 3)', 'raw.version !== 1 && raw.version !== 2 && raw.version !== 3 && raw.version !== 4', 'expected format version 1, 2, 3 or 4', 'set-pool requires sessionId and models: an array of {provider, model, optional reasoningEffort, optional note, optional priceScore (integer 0-100)}.', 'optional note <=80 chars, optional integer priceScore 0-100.', 'Number.isInteger(entry.priceScore) ? { priceScore: entry.priceScore } : {}', 'existing?.priceScore', 'saved.priceScore !== model.priceScore')) {
            if (-not $smText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-subagent-model.mjs 缺模型值校验 needle $needle") }
        }
        # 1.2.36：模型模块不再保留价格字段的校验/复制/断言实现；legacy 读兼容只剩读取键名与丢弃。
        foreach ($legacy in @('MAX_PRICE ', 'PRICE_CURRENCIES', 'priceOf(', 'priceCopy', 'samePrice', 'keptPrice', 'optional price {', 'price {input?', '单价', 'poolPrice', 'priceDraft', 'priceError')) {
            if ($smText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-subagent-model.mjs 仍含已移除的模型池单价实现 $legacy") }
        }
        # 旧路径式校验不得再用于 provider/model。
        if ($smText -match '!isId\(value\.(provider|model)\)' -or $smText -match '!isId\(record\.(provider|model)\)') {
            [void]$worklogProblems.Add('blackpig-subagent-model.mjs 仍用 isId 校验 provider/model（会拒含 / 的合法 ID）')
        }
        if ($smText.Contains('coordinatorReminderOf')) {
            [void]$worklogProblems.Add('blackpig-subagent-model.mjs 仍引用已删除的 coordinatorReminderOf（协调者预算快照已删）')
        }
        foreach ($needle in @('setOverride(previous)', '未能保存子代理模型设置，请重试', 'choice.key === selectedKey')) {
                    }
        # 2026-12-19 panel layout fix: one scroll body, wrap long IDs/Chinese text/unbroken strings, no fixed 28px id column.
        foreach ($needle in @('overflow-wrap:anywhere', 'overscroll-behavior:contain', 'grid-template-columns:max-content minmax(0,1fr)', 'PANEL_SLUG}-rCard', 'PANEL_SLUG}-rHead', 'PANEL_SLUG}-taskLine', 'PANEL_SLUG}-tMeta', 'PANEL_SLUG}-taskMeta')) {
            if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺 panel layout needle $needle") }
        }
        foreach ($legacy in @('grid-template-columns:28px 1fr auto', 'slice(0, 8) · ', 'PANEL_SLUG}-statusPill', 'PANEL_SLUG}-reqCard', 'PANEL_SLUG}-taskTop', 'PANEL_SLUG}-taskId', 'PANEL_SLUG}-workerBudget', 'PANEL_SLUG}-workerState')) {
            if ($smClient.Contains($legacy)) { [void]$worklogProblems.Add("client.js 仍含 panel layout 旧串 $legacy") }
        }
        # 2026-12-30 1.2.16 slice 5：需求 R 面板（panelState requirements + parent；client 按 R 分组/未归需求/3s 轮询）。
        foreach ($needle in @('requirements: requirementsOf(sessionId)', 'parent: typeof item?.parent === ''string''')) {
            if (-not $smText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-subagent-model.mjs 缺 requirement panel needle $needle") }
        }
        foreach ($needle in @('data-requirement-id', 'data-requirement-status', '未归需求', 'requirements: data?.requirements', 'const reqGroups = new Map(reqs.map', 'reqGroups.get(parent).push(row)')) {
            if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺 requirement panel needle $needle") }
        }
        foreach ($needle in @('setInterval(refresh, 3000)')) {
            if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺面板 3s 轮询刷新 needle $needle") }
        }
        $ctxReminderPath = Join-Path $pkgDir 'blackpig-ctx-reminder.mjs'
        if (Test-Path -LiteralPath $ctxReminderPath -PathType Leaf) {
            $ctxReminderText = Get-Content -LiteralPath $ctxReminderPath -Raw -Encoding UTF8
            foreach ($needle in @("import { gateTextFor } from './blackpig-task-list.mjs'", "name: 'blackpig:speech-gate'", 'return id === undefined ? '''' : gateTextFor(id)', 'ctx.on(''agent/pre-step''')) {
                if (-not $ctxReminderText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-ctx-reminder.mjs 缺 speech gate needle $needle") }
            }
            foreach ($banned in @('llm/stream', 'dropAssistantTextChunks', 'dropAssistantTextOnToolCall', 'suppressInternalTextFor', 'bufferUserTurnTextFor', 'isToolCallChunk', 'text-delta')) {
                if ($ctxReminderText.Contains($banned)) { [void]$worklogProblems.Add("1.2.21 后置文本丢弃已移除，blackpig-ctx-reminder.mjs 不应含 $banned") }
            }
        }
        # 2026-12-30 1.2.21（q94）：仅事前 GATE 提示，不做事后文本丢弃。
        $taskListPath = Join-Path $pkgDir 'blackpig-task-list.mjs'
        $taskListText = if (Test-Path -LiteralPath $taskListPath -PathType Leaf) { Get-Content -LiteralPath $taskListPath -Raw -Encoding UTF8 } else { '' }
        foreach ($banned in @('shouldSuppressInternalText', 'shouldBufferUserTurnText', 'markHumanSession', 'hasHumanSession', 'humanSessions')) {
            if ($taskListText.Contains($banned)) { [void]$worklogProblems.Add("1.2.21 后置文本丢弃已移除，blackpig-task-list.mjs 不应含 $banned") }
        }
        # 2026-12-19 user-facing panel must not render the original request section, label or request text.
        # Durable per-task request binding stays in server data/RPC; only the panel view is removed.
        foreach ($legacy in @('原始请求', 'originalRequest', 'PANEL_SLUG}-taskSource', '来源：', 'distinctRequests', '依据', '理由', 'basis')) {
            if ($smClient.Contains($legacy)) { [void]$worklogProblems.Add("client.js 仍渲染原始请求字段 $legacy") }
        }
        # 2026-12-19 display-only grouping（取代全局 newest-first）：未决先于已关闭，组内按创建索引倒序；源顺序/索引/计数/存储不改。
        foreach ($needle in @('const panelDisplayGroup = item => {', "return status === 'answered' || status === 'dropped' ? 'closed' : 'unresolved';", '.map((it, index) => ({ it, index, group: panelDisplayGroup(it) }))', "a.group === 'unresolved' ? -1 : 1", "'data-display-group': group", 'unassigned.map(({ it, index, group }) => panelTaskRowNode(it, index, group, onOpenWorker, treeRunning))', 'const treeRunning = orderedItems.some(({ it }) =>',
            'const panelItemRunning = it =>',
            'data-budget-stopped'': ''true''', '已回报·树内另有运行中 worker')) {
            if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺 panel grouping needle $needle") }
        }
        if ($smClient.Contains('.sort((a, b) => b.index - a.index)')) { [void]$worklogProblems.Add('client.js 仍是全局 newest-first 排序（新口径要求 unresolved 先于 closed）') }
        # 2026-12-19 bottom Picker 403 CSS bug: fit-content menu grew to the nowrap long-name max-content width (808.5px).
        foreach ($needle in @('width:min(420px,calc(100vw - 24px));min-width:min(240px,calc(100vw - 24px));max-width:min(420px,calc(100vw - 24px));min-height:0', '.${SLUG}-groups:not([hidden]){display:flex;flex-direction:column;gap:2px;min-width:0;max-width:100%;min-height:0;overflow-x:hidden;overflow-y:auto}', '.${SLUG}-option{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:100%;min-width:0;max-width:100%;min-height:34px')) { if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺 Picker 长名边界 needle $needle") } }
        if ($smClient.Contains('flex-direction:column;width:fit-content;min-width:min(240px')) { [void]$worklogProblems.Add('client.js Picker 菜单仍是 fit-content（长 nowrap 模型名会撑出视口）') }
        # 2026-12-19 D8 compact footprint: narrow chip shows only status dot, natural 21px width; full summary still in aria-label/title and popover untouched.
        foreach ($needle in @('.${PANEL_SLUG}-chip.compact{gap:0;padding:0 6px;flex:none;justify-content:center}')) { if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺 D8 compact footprint needle $needle") } }
        foreach ($legacy in @('compactGlyph', 'gap:5px;padding:0 7px;flex:none')) { if ($smClient.Contains($legacy)) { [void]$worklogProblems.Add("client.js 仍含旧 D8 42px compact 占位 $legacy") } }
        # 2026-12-19 responsive relocation: only our header entry is unregistered when saturated; action lives in our Picker menu; timer returns compact header when fit; native/peer CSS untouched.
        foreach ($needle in @('const panelPlacement = {', 'function registerHeaderPanel()', 'function unregisterHeaderPanel()', 'registerHeaderPanel();', 'requestRelocation(trailing, known)', 'data-dsh-blackpig-panel-action', "'data-dsh-blackpig-panel-dialog': 'picker'", '会话面板入口已移入本菜单', "maxWidth: 'clamp(48px, 16vw, 100px)'", 'useMovedPanel(sessionId, panelRelocated, trigger)')) { if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺 relocation needle $needle") } }
        # 2026-12-21 1.2.2 candidate panel: one summary for every surface with six counts,
        # timeout tracked separately (never "stopped"), and a per-worker open-session action.
        foreach ($needle in @(
            'const panelSummaryOf = items => {',
            'const panelSummaryText = counts => counts.total === 0',
            'const panelDotClass = counts => counts.runningWorkers > 0',
            'const panelWorkerVisual = state => state === ''running'' ? ''running'' : (state === ''reported'' ? ''reported'' : (state === ''timeout'' ? ''timeout'' : ''bad''))',
            'const panelOrderedItems = items => items',
            'const panelOpenChildSession = childSessionId => {',
            'navigation.openSession(id)',
            'const panelWorkerNodes = (worker, onOpenWorker) => {',
            'const panelTaskRowNode = (it, index, group, onOpenWorker, treeRunning = false) => {',
            'const panelDialogHead = sessionId =>',
        'const panelDialogBody = ({ err, openError, orderedItems, onOpenWorker, reminder, unattachedRunning, requirements }) => {',
            '正在运行（未挂任务）',
            "'data-unresolved-count': counts.unresolved",
            "'data-answered-count': counts.answered",
            "'data-dropped-count': counts.dropped",
            "'data-timeout-workers': counts.timeoutWorkers",
            'data-dsh-blackpig-worker-open',
            '打开会话',
            '超时仅为未回报标记，worker 可能仍在运行。',
            'timeout is a "not back yet" marker, never a failure or a liveness claim.',
            '未结 ${counts.unresolved} · 进行中任务 ${counts.runningTasks} · 运行中 worker ${counts.runningWorkers} · 超时标记 worker ${counts.timeoutWorkers} · 已完成 ${counts.answered} · 已放弃 ${counts.dropped}',
            # 1.2.10: the panel shows only total/limit/status and the usage-gap marker.
            'const panelBudgetLine = budget => {',
            'const gap = budget.usageMissing > 0 ?',
            'data-budget-status',
            'data-budget-tokens',
            'data-budget-usage',
            'data-budget-tokens-line',
            'call(''get'', { sessionId })',
            'Array.isArray(data?.pool)',
            'call(''set-pool'', { sessionId, models: globalModels })',
            'call(''set-selection'', { sessionId, models: selectionModels })',
            'data?.sessionPool',
            'noteDraft',
            'poolEntryOfClient',
            '留句备注（给大脑参考，不是硬规则）',
            '可多选模型：勾选与推理等级只对当前会话生效；备注与价格分全局共享，只给大脑参考（价格分 0–100，0=免费/无成本，100 最贵，留空=未知），不是硬规则，也不会进入 worker 提示词。',
            '已选 ${activeDraft.length} 个模型',
            'const catalogPresent = key => !catalogShownReady || choiceByKey.has(key);',
            'const activeDraft = draft.filter(entry => catalogPresent(pathOf(entry.provider, entry.model)));',
            'if (listedKeys.has(key) || !catalogPresent(key)) return;',
            'const checkedListed = listedEntries.filter(entry => draftByKey.has(entry.key));',
            'listedEntries.push(...checkedListed, ...uncheckedListed);',
            'const savedPool = pool.filter(entry => catalogPresent(pathOf(entry.provider, entry.model)));'
        )) {
            if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺 1.2.2 面板 needle $needle") }
        }
        foreach ($legacy in @('panelRunningCounts', '运行中子代理', '${doneCount}/${items.length} 已完成', 'const runningCounts = ', 'panelBudgetAuxLine', 'data-budget-aux-line', 'tokensInput', 'tokensCacheRead', 'tokensCacheWrite', 'tokensOutput', 'modelCalls', 'toolCalls', 'stepsObserved', 'usageCalls')) {
            if ($smClient.Contains($legacy)) { [void]$worklogProblems.Add("client.js 仍含旧面板计数口径 $legacy") }
        }
        # 1.2.32：模型池面板按最新目录重塑列表 / 已勾选在前未勾选沉底 / 保存剔除目录外旧条目。
        # 旧口径（保存的全局池原样全显、未按目录过滤）不得回灌。
        foreach ($legacy in @("The picker's own list is the saved global model pool", 'const visiblePool = sessionPool.length > 0 ? sessionPool : pool;')) {
            if ($smClient.Contains($legacy)) { [void]$worklogProblems.Add("client.js 仍含旧模型池口径 $legacy") }
        }
        foreach ($needle in @(
            "// The picker list is projected from the host's current model catalog:",
            'const checkedListed = listedEntries.filter(entry => draftByKey.has(entry.key));',
            'listedEntries.push(...checkedListed, ...uncheckedListed);',
            'const savedPool = pool.filter(entry => catalogPresent(pathOf(entry.provider, entry.model)));'
        )) {
            if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺 1.2.32 模型池 needle $needle") }
        }
        # 1.2.36：模型池条目级可选价格分 0–100（0=免费/无成本，100 最贵，留空=未知），回填/保存/行内错误同备注逻辑，非法整批不发请求。
        foreach ($needle in @(
            'const [noteDraft, setNoteDraft] = useState({});',
            'const [priceDraft, setPriceDraft] = useState({});',
            'const [priceError, setPriceError] = useState(null);',
            'setNoteDraft(Object.fromEntries(incoming.map(entry => [pathOf(entry.provider, entry.model), typeof entry.note === ''string'' ? entry.note : ''''])));',
            'setPriceDraft(poolPriceScoreDraftsOf(incoming));',
            'setNoteDraft(Object.fromEntries(globalModels.map(entry => [pathOf(entry.provider, entry.model), typeof entry.note === ''string'' ? entry.note : ''''])));',
            'setPriceDraft(poolPriceScoreDraftsOf(globalModels));',
            'POOL_PRICE_SCORE_MAX = 100',
            'POOL_PRICE_SCORE_INVALID_TEXT = ''只能填 0–100 的整数（0=免费/无成本，100 最贵；留空=未知）''',
            'if (!/^\d+$/.test(text)) return { ok: false };',
            'if (!Number.isSafeInteger(number) || number < 0 || number > POOL_PRICE_SCORE_MAX) return { ok: false };',
            'if (Number.isInteger(value.priceScore) && value.priceScore >= 0 && value.priceScore <= 100) entry.priceScore = value.priceScore;',
            'const priceScoreErrorFor = entry => {',
            'const priceScoreOf = (entry, key) => {',
            'setPriceError(message);',
            'setPriceError(null);',
            'const setDraftPriceScore = (choice, priceScore) => {',
            'data-pool-price-score',
            'data-pool-price-error',
            '价格分 0–100（0=免费/无成本，100最贵；留空=未知）',
            '...(priceScore !== undefined ? { priceScore } : {}),',
            '...(note !== '''' ? { note } : {}), ...(priceScore !== undefined ? { priceScore } : {}),',
            '可多选模型：勾选与推理等级只对当前会话生效；备注与价格分全局共享，只给大脑参考（价格分 0–100，0=免费/无成本，100 最贵，留空=未知），不是硬规则，也不会进入 worker 提示词。'
        )) {
            if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺 1.2.36 价格分 needle $needle") }
        }
        foreach ($legacy in @('POOL_PRICE_MAX', 'POOL_PRICE_CURRENCIES', 'POOL_PRICE_DECIMAL', 'poolPriceTextOf', 'poolPriceOfDraft', 'poolPriceDraftOf', 'poolPriceDraftsOf', 'poolPriceInput', 'poolPriceCur', 'poolPriceError', '输入单价', '输出单价', '备注与单价', '单价', 'data-pool-price''', 'priceErrorFor', 'setDraftPrice(')) {
            if ($smClient.Contains($legacy)) { [void]$worklogProblems.Add("client.js 仍含已取消的模型池单价 UI $legacy") }
        }
        # 1.2.36：提示面允许 price/cost/tok（相对价格分与估算成本），但不得出现 UI 文案或旧 price 对象接口。
        $pricePromptSurfaces = @('cordis.patch.yml', 'blackpig-roster.mjs', 'blackpig-task-list.mjs', 'blackpig-capabilities.mjs', 'subtalk.mjs')
        $priceAllowedNeedles = @(
            @('cordis.patch.yml', '`price` is the user''s 0–100 relative cost score (0=free/no cost, 100 most expensive, blank unknown)'),
            @('blackpig-roster.mjs', 'priceScore: entry.priceScore'),
            @('blackpig-capabilities.mjs', 'price=${summary.priceScore}'),
            @('blackpig-capabilities.mjs', 'cost=${summary.cost}'),
            @('blackpig-capabilities.mjs', 'const tokText = formatTok(summary.tokMedian)')
        )
        foreach ($pair in $priceAllowedNeedles) {
            $pairPath = Join-Path $pkgDir $pair[0]
            if (-not (Test-Path -LiteralPath $pairPath -PathType Leaf)) { continue }
            $pairText = Get-Content -LiteralPath $pairPath -Raw -Encoding UTF8
            if (-not $pairText.Contains($pair[1])) { [void]$worklogProblems.Add("$($pair[0]) 缺 1.2.36 价格分提示面 needle $($pair[1])") }
        }
        foreach ($surface in $pricePromptSurfaces) {
            $surfacePath = Join-Path $pkgDir $surface
            if (-not (Test-Path -LiteralPath $surfacePath -PathType Leaf)) { continue }
            $surfaceText = Get-Content -LiteralPath $surfacePath -Raw -Encoding UTF8
            foreach ($banned in @('输入单价', '输出单价', '币种', '单价', 'price {input', '"price":', 'priceDraft', 'priceError', 'POOL_PRICE', 'data-pool-price', 'currency: ''USD''', 'currency: ''CNY''')) {
                if ($surfaceText.Contains($banned)) { [void]$worklogProblems.Add("$surface 不应把 UI 文案/旧 price 对象写进提示面: $banned") }
            }
        }
        # 2026-12-30 1.2.17 / q57 面板 v2：R 一级卡 + done 默认折叠一行摘要 + 展开已完成，
        # 子任务单行（状态点/✓ + q + 标题省略 + worker id8 + 预算胶囊 + ↗），
        # 未归需求/未挂任务折叠区；预算只显示一次，仅超限红字 + 超限小标。
        foreach ($needle in @(
            'const panelRequirementChip = (requirement, runningChildren = 0) => {',
            'const runText = running > 0 ? ` · ${running} 在跑` : '''';',
            'const runningChildren = rows.filter(({ it }) => (Array.isArray(it?.workers) ? it.workers : []).some(worker => panelWorkerRawState(worker) === ''running'')).length;',
            'const panelBudgetOver = budget => budget !== null && budget.tokenLimit > 0 && budget.tokensUsed > budget.tokenLimit;',
            'data-requirement-toggle',
            'aria-expanded',
            '展开已完成',
            'PANEL_SLUG}-doneSummary',
            'PANEL_SLUG}-doneOk',
            'PANEL_SLUG}-rCard${done ? '' is-done'' : ''''}${expanded ? '''' : '' is-collapsed''}',
            'PANEL_SLUG}-chip ${chip.cls}',
            '超出预算上限',
            '超限',
            'PANEL_SLUG}-taskLine',
            'PANEL_SLUG}-taskCont',
            'PANEL_SLUG}-budget${over ? '' is-over'' : ''''}',
            '↗',
            'h(panelDialogBody, {',
            'data-unassigned-section',
            'data-unattached-section',
            'PANEL_SLUG}-fold',
            '未归需求',
            '正在运行（未挂任务）'
        )) {
            if (-not $smClient.Contains($needle)) { [void]$worklogProblems.Add("client.js 缺面板 v2 needle $needle") }
        }
    }

    # (g) 任务台账（批次三）：落盘 / 上限 / 两条关闭路径 / 不自动过期 / 纯叶子模块
    #     全部是**存在式 + 否定式**判据：改注释不会让它们漂。
    $missionsPath = Join-Path $pkgDir 'blackpig-missions.mjs'
    if (-not (Test-Path -LiteralPath $missionsPath -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 blackpig-missions.mjs（任务台账）')
    } else {
        $missionsText = Get-Content -LiteralPath $missionsPath -Raw -Encoding UTF8
        foreach ($needle in @(
            "MISSIONS_DIR_NAME = 'blackpig-missions'",
            'MISSIONS_ITEMS_MAX = 50',
            'UNCLOSED_LINES_MAX = 3',
            'BRIEF_SNIPPET_MAX = 80',
            'export function missionsDir',
            'export function parseCloseDirective',
            'export function recordDispatch',
            'export function closeMission',
            'export function unclosedBlock',
            'UNCLOSED: ',
            "worker alive, still running",
            "'worker died'",
            "'no settlement'",
            "digest('hex')",
            'raw.roundId',
            'markReported',
            'item.roundId === round',
            'markCtxAtStart',
            'targets.length === 0',
            # 2026-12-21 1.2.2 候选：结构化 close:true 只认布尔入参；正文一眼不看。
            'export function parseCloseDirective(args)',
            'export function looksLikeCloseTaskArg(rawTask)',
            'args.close !== true) return',
            'close: true'
            # 台账上限的安全淘汰：先淘汰已回报/已关闭；仍 open 的 slug 逐个具名返回并 warn，不静默丢弃。
            'function isReportedItem(item)',
            'evictedSlugs',
            'evictedReported',
            'evictedOpen',
            'reported/closed entries are evicted first',
            # q55：parent 与任务台账同读写，重启恢复归属；旧记录无 parent 容忍。
            "typeof raw.parent === 'string' && raw.parent.trim() !== '' ? { parent: raw.parent.trim() } : {}",
            'const priorParent = current.items.find((item) => item.task === slug)?.parent',
            "const explicitParent = typeof parent === 'string' ? parent.trim() : ''",
            "...effectiveParent === '' ? {} : { parent: effectiveParent },"
        )) {
            if (-not $missionsText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-missions.mjs 缺 $needle") }
        }
        # 纯叶子模块：不许有 apply()、不许订阅事件（层级关系会被 import 反转）
        if ($missionsText -match 'export function apply' -or $missionsText.Contains('ctx.on(')) {
            [void]$worklogProblems.Add('blackpig-missions.mjs 不该有 apply() 或事件订阅（应是纯叶子模块）')
        }
        # **不许**有自动过期：卡住的记录正是最该看的
        # 判据是「不许出现任何定时 / 过期机制」，只查代码标识符（注释里写「没有 TTL 字段」
        # 这种否定式说明是允许的 —— 所以这里查的是 setInterval/setTimeout/expiresAt 等
        # 真的会执行的东西，以及 ttl 常量名）。
        foreach ($banned in @('ttlMs', 'TTL_MS', 'setInterval(', 'setTimeout(', 'queueMicrotask(', 'expiresAt', 'expiredAt', 'purgeStale')) {
            if ($missionsText.Contains($banned)) { [void]$worklogProblems.Add("blackpig-missions.mjs 出现 $banned（台账不自动过期）") }
        }
        # 1.2.2：从正文猜 CLOSE 的两条旧正则与旧三参数签名都不得回潮（CLOSE 只认 close:true）。
        foreach ($banned in @('CLOSE_IN_ARG_RE', 'CLOSE_IN_BRIEF_RE', 'parseCloseDirective(rawTask', 'parseCloseDirective(args?.task', 'CLOSE_IN_BRIEF')) {
            if ($missionsText.Contains($banned)) { [void]$worklogProblems.Add("blackpig-missions.mjs 仍含正文 CLOSE 猜测 $banned（1.2.2 起只认 close:true）") }
        }
        # 不许硬编码用户名；不许跟 DSH_HOME 走（与 worklog 同一取舍）
        if ($missionsText -match 'env\.DSH_HOME') { [void]$worklogProblems.Add('blackpig-missions.mjs 读取了 DSH_HOME 环境变量（应只走 os.homedir()）') }
        if ($missionsText.Contains('C:\Users\')) { [void]$worklogProblems.Add('blackpig-missions.mjs 硬编码了 C:\Users\ 路径') }
        # 不加新工具：台账只经 brief 约定式关闭
        if ($missionsText.Contains('ctx.tools') -or $missionsText.Contains('tools.register')) {
            [void]$worklogProblems.Add('blackpig-missions.mjs 试图注册工具（应只用 brief 约定式，不加关闭工具）')
        }
    }
    # roster 必须接上台账的四个入口，且 CLOSE 判定排在 duplicate-task 之前
    if (Test-Path -LiteralPath $rosterPath -PathType Leaf) {
        $rosterMissions = Get-Content -LiteralPath $rosterPath -Raw -Encoding UTF8
        foreach ($needle in @("from './blackpig-missions.mjs'", 'recordDispatch(', 'unclosedBlock(', 'ledgerEvictedLine(', 'MISSIONS_ITEMS_MAX', 'presetLabel = result.matched[0].short', 'const dispatched = await delegate({')) {
            if (-not $rosterMissions.Contains($needle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 缺任务台账接入 $needle") }
        }
        foreach ($needle in @('parent: requirementParent', 'requirement: args?.requirement,', "const requirementParent = typeof args?.requirement === 'string' ? args.requirement.trim() : ''")) {
            if (-not $rosterMissions.Contains($needle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 缺 q55 需求归属 needle $needle") }
        }
        # 2026-12-26 新契约：CLOSE 控制路径已删（结项走 blackpig_progress_update）；
        # 派活内部读名册、固定选首个最小模式后只调用一次 delegate（一次派活只起一个 worker）。
        if ($rosterMissions.Contains('parseCloseDirective(') -or $rosterMissions.Contains('closeMission(')) {
            [void]$worklogProblems.Add('blackpig-roster.mjs 仍调用已删除的 CLOSE 控制路径（CLOSE 只在 blackpig_progress_update 结项）')
        }
        $chooseAt = $rosterMissions.IndexOf('presetLabel = result.matched[0].short')
        $delegateAt = $rosterMissions.IndexOf('const dispatched = await delegate({')
        if ($chooseAt -lt 0 -or $delegateAt -lt 0 -or $chooseAt -gt $delegateAt) {
            [void]$worklogProblems.Add('blackpig-roster.mjs 的内部匹配选模（chosen）没有排在 delegate 之前')
        }
    }
    # 打包清单必须含新文件（漏了 = 装完没有这个模块，派活直接起不来）。
    # 判据读的是**包自己的** package.json（$pkgDir），不是 profile 的（$pkgPath 是 profile 登记表）。
    $pkgManifestPath = Join-Path $pkgDir 'package.json'
    if (Test-Path -LiteralPath $pkgManifestPath -PathType Leaf) {
        try {
            $pkgJson = Get-Content -LiteralPath $pkgManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
            $filesList = @($pkgJson.files)
            if ($filesList -notcontains 'blackpig-missions.mjs') {
                [void]$worklogProblems.Add('包 package.json 的 files[] 缺 blackpig-missions.mjs')
            }
            if ($filesList -notcontains 'blackpig-ctx-reminder.mjs') {
                [void]$worklogProblems.Add('包 package.json 的 files[] 缺 blackpig-ctx-reminder.mjs')
            }
            if ($filesList -notcontains 'blackpig-subagent-model.mjs') {
                [void]$worklogProblems.Add('包 package.json 的 files[] 缺 blackpig-subagent-model.mjs')
            }
            if ($filesList -notcontains 'client.js') {
                [void]$worklogProblems.Add('包 package.json 的 files[] 缺 client.js')
            }
            if ($filesList -notcontains 'blackpig-read-command.mjs') {
                [void]$worklogProblems.Add('包 package.json 的 files[] 缺 blackpig-read-command.mjs')
            }
            if ($filesList -notcontains 'blackpig-task-occupancy.mjs') {
                [void]$worklogProblems.Add('包 package.json 的 files[] 缺 blackpig-task-occupancy.mjs')
            }
            if ($filesList -notcontains 'blackpig-effort-ceiling.mjs') {
                [void]$worklogProblems.Add('包 package.json 的 files[] 缺 blackpig-effort-ceiling.mjs')
            }
            if ($filesList -notcontains 'blackpig-budget.mjs') {
                [void]$worklogProblems.Add('包 package.json 的 files[] 缺 blackpig-budget.mjs')
            }
            if ($filesList -notcontains 'blackpig-capabilities.mjs') {
                [void]$worklogProblems.Add('包 package.json 的 files[] 缺 blackpig-capabilities.mjs')
            }
            if ($filesList.Count -ne 30) {
                [void]$worklogProblems.Add("包 package.json 的 files[] 应为 30 项，实际 $($filesList.Count) 项")
            }
            if ([string]$pkgJson.version -ne '1.2.39') {
                [void]$worklogProblems.Add("包 package.json version 应为 1.2.39，实际 $($pkgJson.version)")
            }
            $pkgReadmePath = Join-Path $pkgDir 'README.md'
            if (Test-Path -LiteralPath $pkgReadmePath -PathType Leaf) {
                $pkgReadmeText = Get-Content -LiteralPath $pkgReadmePath -Raw -Encoding UTF8
                if (-not $pkgReadmeText.Contains('现行口径（1.2.39，2027-01-01）')) { [void]$worklogProblems.Add('README.md 缺现行口径（1.2.39，2027-01-01）') }
                if (-not $pkgReadmeText.Contains('当前版本为 **1.2.39**')) { [void]$worklogProblems.Add('README.md 缺 当前版本为 **1.2.39**') }
            }
            $pkgChangelogPath = Join-Path $pkgDir 'CHANGELOG.md'
            if (Test-Path -LiteralPath $pkgChangelogPath -PathType Leaf) {
                $pkgChangelogText = Get-Content -LiteralPath $pkgChangelogPath -Raw -Encoding UTF8
                if (-not $pkgChangelogText.Contains('## 2027-01-01（1.2.39：')) { [void]$worklogProblems.Add('CHANGELOG.md 缺 1.2.39 顶部条目') }
                if (-not $pkgChangelogText.Contains('1.2.38 未发版')) { [void]$worklogProblems.Add('CHANGELOG.md 缺 1.2.38 未发版说明') }
            }
            if ($expected.Count -ne 31) {
                [void]$worklogProblems.Add("verify.ps1 字节表应为 31 项（files[] 30 + package.json），实际 $($expected.Count) 项")
            }
            $occPath = Join-Path $pkgDir 'blackpig-task-occupancy.mjs'
            if (-not (Test-Path -LiteralPath $occPath -PathType Leaf)) {
                [void]$worklogProblems.Add('缺 blackpig-task-occupancy.mjs（共享占用策略 helper）')
            } else {
                $occText = Get-Content -LiteralPath $occPath -Raw -Encoding UTF8
                foreach ($needle in @('TASK_OCCUPANCY_MAX_PCT = 65', 'export function normalizeTaskSlug', 'export function questionTaskMatches', 'export function occupancyDecision', 'export function isTaskBoundToChild', 'export function childHasDifferentTask', 'export function rejectionMessage', 'It may finish work already bound to its task; use blackpig_start_task for a new worker.')) {
                    if (-not $occText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-task-occupancy.mjs 缺 $needle") }
                }
                if ($occText -match 'percent\s*<\s*65' -or $occText -match 'percent\s*<=\s*65') {
                    [void]$worklogProblems.Add('blackpig-task-occupancy.mjs 仍硬编码阈值而非 TASK_OCCUPANCY_MAX_PCT')
                }
            }
        } catch {
            # 包 package.json 解析失败已由 1/5 的字节表覆盖，这里不重复计
        }
    }

    # (d) 上下文/压缩提醒：模块在、挂 profile 层（与 preset 并列）、阈值运行时读、瀑布 return next()
    $ctxReminderPath = Join-Path $pkgDir 'blackpig-ctx-reminder.mjs'
    if (-not (Test-Path -LiteralPath $ctxReminderPath -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 blackpig-ctx-reminder.mjs')
    } else {
        $ctxText = Get-Content -LiteralPath $ctxReminderPath -Raw -Encoding UTF8
        foreach ($needle in @("event?.type !== 'compaction/summary'", "'agent/pre-step'", 'export function effectiveThresholdRatio', "ctx.get('sessionProjections')", 'snapshot(session, [PRESSURE_KEY])', 'agent.inject(', 'systemPrompt.context({', 'return next()', 'projectedTokens', "IDLE_CHECK_CONTEXT_NAME = 'blackpig:idle-check'", 'setIdleCheckReminder', 'idleCheckReminderOf')) {
            if (-not $ctxText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-ctx-reminder.mjs 缺 $needle") }
        }
        if ($ctxText.Contains('tokenMeter.contextPressure')) { [void]$worklogProblems.Add('blackpig-ctx-reminder.mjs 用了 tokenMeter.contextPressure()（应为 sessionProjections 的 projectedTokens）') }
        if ($ctxText.Contains('C:\Users\')) { [void]$worklogProblems.Add('blackpig-ctx-reminder.mjs 硬编码了 C:\Users\ 路径') }
    }
    if (Test-Path -LiteralPath $cordisIdlePath -PathType Leaf) {
        $ctxMountLines = @(Get-Content -LiteralPath $cordisIdlePath -Encoding UTF8)
        $ctxMountLine = -1
        $ctxMountIndent = -1
        for ($i = 0; $i -lt $ctxMountLines.Count; $i++) {
            if ($ctxMountLines[$i] -match '^(\s*)- id: blackpig-ctx-reminder\s*$') { $ctxMountIndent = $Matches[1].Length; $ctxMountLine = $i }
        }
        if ($ctxMountLine -lt 0) {
            [void]$worklogProblems.Add('cordis.patch.yml 缺 blackpig-ctx-reminder 挂载行')
        } elseif ($ctxMountIndent -ne 4) {
            [void]$worklogProblems.Add("blackpig-ctx-reminder 挂载缩进 $ctxMountIndent（应为 4 = profile 层，8 = 被塞进 preset）")
        }
    }

    # (d2) 软预算（2026-12-25；1.2.23 起 100% 软停按次计数，3/10 发复查提醒并清零）：模块在、profile 层挂载、绝不硬停；
    #      budget_add 是追加（不清零）/ 非法值在副作用前拒。
    $budgetPath = Join-Path $pkgDir 'blackpig-budget.mjs'
    if (-not (Test-Path -LiteralPath $budgetPath -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 blackpig-budget.mjs（软预算计数/提醒模块）')
    } else {
        $budgetText = Get-Content -LiteralPath $budgetPath -Raw -Encoding UTF8
        foreach ($needle in @(
            'export const BUDGET_WARN_RATIO = 0.8',
            'export const BUDGET_TOKEN_LIMIT_MAX = 1000000000',
            'export const OVER_LIMIT_WARN_COUNT = 3',
            'export const OVER_LIMIT_TOTAL_WARN = 10',
            'export const BUDGET_INVALID = ''budget-invalid''',
            'export const BUDGET_STATE_KEY = Symbol.for(''dsh-blackpig-mode:budget:v2'')',
            'export function normalizeBudget(raw)',
            'export function normalizeBudgetAdd(raw)',
            'budget is required; token_limit is explicit and has no default.',
            'token_limit is missing; it has no default.',
            'export function initialBudgetRecord({ tokenLimit } = {})',
            'export function beginWorkerBudget(',
            'export function addWorkerBudget(',
            'export function resetWorkerBudget({ childId, tokenLimit } = {})',
            'record.overLimitCount = 0',
            'export const CACHE_READ_RATIO = 0.02',
            'parts.effective = Math.round(parts.input + parts.cacheWrite + parts.output + parts.cacheRead * CACHE_READ_RATIO)',
            'tokens${usageGapOf(record)}',
            'export function tokenPartsOfUsage(usage)',
            '[''inputTokens'', ''input'']',
            '[''cacheReadTokens'', ''cacheRead'']',
            '[''cacheWriteTokens'', ''cacheWrite'']',
            '[''outputTokens'', ''output'']',
            'record.tokensInput += parts.input',
            'record.tokensCacheRead += parts.cacheRead',
            'record.tokensCacheWrite += parts.cacheWrite',
            'record.tokensOutput += parts.output',
            'record.tokens += parts.effective',
            'used >= limit * BUDGET_WARN_RATIO',
            'export function budgetOverLimit(record)',
            'export function budgetStatusOf(record)',
            'export function budgetDisplayLine(',
            'export function budgetSummaryOf(childSessionId)',
            'export function workerMilestoneOf(record)',
            'export function settleWorkerBudget(childSessionId)',
            'export function coordinatorWakeText(record, overCount',
            'overCount >= OVER_LIMIT_WARN_COUNT',
            'Before adding budget, review: was the budget too conservative, or is the task direction/brief unclear or too big?',
            'Session over-limit stops: ${totalCount} — this is a pattern, not a one-off. Before dispatching more, review your recent dispatches: budgets too low, briefs too broad or unclear, or too many workers at once?',
            'const overCount = (Number.isInteger(record.overLimitCount) ? record.overLimitCount : 0) + 1',
            'function sessionTreeKeyOf(record)',
            'export function overLimitTotalOf(record)',
            'setOverLimitTotalOf(record, totalCount >= OVER_LIMIT_TOTAL_WARN ? 0 : totalCount)',
            'const totalCount = overLimitTotalOf(record) + 1',
            'const totalCount = overLimitTotalOf(record)',
            'if (!(state.overLimitBySession instanceof Map)) state.overLimitBySession = new Map()',
            "if ('overLimitTotal' in state) {",
            'record.overLimitCount = overCount >= OVER_LIMIT_WARN_COUNT ? 0 : overCount',
            '[BUDGET-WAKE] ${id8} over limit ${figures.used}/${figures.limit} — worker stopped at 100% soft stop (${overCount} stops). Before adding budget, review: was the budget too conservative, or is the task direction/brief unclear or too big? Read its last report for what remains. Cold resume re-reads the full history (a miss bills full price); a small add may be eaten before its first tool call — grant used+context+margin, or start a new worker.',
            # 2026-12-29 1.2.30：冷恢复文案（共用文本源）+ 60s ALERT 定时器清理机制 + 预留快照/回滚。
            'export function coldResumeHintText(',
            'Cold resume re-reads its full history (~${S} tokens): ~${hit} on a cache hit, ~${S} on a miss. If its report is enough, start a new worker; reuse only if the task needs its context.',
            'Cold resume re-reads its full history: ~2% on a cache hit, full price on a miss. If its report is enough, start a new worker; reuse only if the task needs its context.',
            'export function clearStopAlertTimerFor(childSessionId)',
            'export function snapshotWorkerBudget(childSessionId)',
            'export function restoreWorkerBudget(childSessionId, snapshot)',
            'const BUDGET_RESERVE_SNAPSHOT_FIELDS = [',
            'stopAlertClearers().add(clearStopAlertTimer)',
            'STOP_ALERT_CLEARERS_KEY',
            'const deliverOverLimitReview = (record) => {',
            'const noteOverLimitStop = (record) => {',
            'if (overCount < OVER_LIMIT_WARN_COUNT && totalCount < OVER_LIMIT_TOTAL_WARN) return false',
            'agent.followup(noticeMessage(coordinatorWakeText(record, overCount, totalCount)))',
            'noteOverLimitStop(record)',
            '|| record.stopped === true) return false',
            'deliverOverLimitReview(record)',
            'deliverOverLimitReview(coordinatorRecord)',
            'Stop anytime with `NEED +n: reason` if more is needed.',
            'A `NEED +n: reason` resumes the same q via budget_add.',
            'effective = input + cacheWrite + output + round(cacheRead × 0.02)',
            'if (selfRecord !== undefined && budgetOverLimit(selfRecord)) enforceStop(selfRecord)',
            'const STOP_REPORT_HEAD = /^(?:DONE|NEED\s*[+-]?\d|CAN-FINISH)\b/',
            'const stopReportHeadOf = (text) => {',
            'const assistantTextOfEvent = (event) => {',
            "noteStopReport(record, assistantTextOfEvent(event))",
            "noteStopReport(record, String(info?.report ?? info?.text ?? ''))",
            'record.overLimitCount = overCount',
            'setOverLimitTotalOf(record, totalCount)',
            'BUDGET GRANTED: +${add} (limit ${limit}, ${rem} left). Finish only the agreed remaining items; ',
            'no new scope; report before the limit.',
            'tokensUsed: used',
            'tokensRemaining: Math.max(0, limit - used)',
            'export function budgetHintText(',
            'export function budgetContractText(record)',
            '(cached input ~1/50)',
            'Estimate first; if it will exceed, do not wait for 100% — report `NEED +n: reason` at the next checkpoint.',
            "Stay within the brief\'s scope; do not broaden or add unrequested work — say so first if more is needed.",
            'Checkpoints at 20/40/60/80/100%; at 80% deliver the OUT items — file: current usable version; conclusion: conclusions + evidence + open items — and stop expanding scope; ',
            'at 100% tools are blocked — stop with DONE or NEED +n: reason.',
            'deliver what OUT requires now — file: current usable version; conclusion: conclusions + evidence + open items — ',
            'export function budgetSegmentMilestones(oldLimit, add)',
            'export function budgetMilestonesOf(record)',
            'export function budgetNewMilestones(record)',
            'export function budgetStopToolRefusal(record)',
            'export function budgetStopStepText(record)',
            'export function budgetStopAlertText(record)',
            'export const BUDGET_STOP_ALERT_MS = 60000',
            'export const BUDGET_CONTRACT_CONTEXT_NAME = ''blackpig-budget-contract''',
            'ctx.on(''tools/pre-execute'', async (payload, next) => {',
            'export function budgetReminderText(',
            'export function handleBudgetSessionEvent(',
            'Soft cap; wrap up with results+gaps, or ask for more in your report (you cannot raise it yourself).',
            '% checkpoint:',
            'agent.steer({ role: ''user'', content: [{ type: ''text'', text: record.hardStopText }], source: { kind: ''user'' } })',
            "ctx.on('agent/status', (payload) => {",
            "ctx.on('subagent/end', (info) => {",
            'systemPrompt.context({',
            'return typeof next === ''function'' ? await next() : undefined'
        )) {
            if (-not $budgetText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-budget.mjs 缺 $needle") }
        }
        foreach ($banned in @('subagents.interrupt(', 'agent.stop(', 'agent.cancel(', 'fs.writeFileSync(', 'ctx.tools', 'DEFAULT_BUDGET_MODEL_CALLS', 'DEFAULT_BUDGET_TOOL_CALLS', 'coordOverWoken', 'coordinatorOverWakeText', 'exceeded its token limit by', 'coordinatorReminderText', 'coordinatorOverLimitText', 'coordinatorReminderOf', 'BUDGET_COORDINATOR_CONTEXT_NAME', 'BUDGET_COORDINATOR_CONTEXT_ORDER', 'coordWarnText', 'coordOverText', 'coordWarned', 'coordOverWarned', 'tryWarnCoordinator', 'installCoordinatorSnapshot', 'if (record.coordWoken === true || !budgetThresholdReached(record)) return false', 'wakeCoordinatorIfIdle', 'ensureAutoBudgetCheck', 'scheduleCheckAndWake', 'noteBudgetCheckReply', 'autoBudgetCheckText', 'budgetAlertText', 'budgetAlert(', 'budgetCheckTimers', 'pendingCheck', 'coordWoken', 'reminderSent', 'reminderError', 'reminderAttempts', 'budgetCheckPending', 'budgetAlerted', 'BUDGET_CHECK', 'BUDGET CHECK', 'coordinatorWakeText(record, overCount, totalCount, check)', 'state.overLimitTotal =')) {
            if ($budgetText.Contains($banned)) { [void]$worklogProblems.Add("blackpig-budget.mjs 不许硬停/发消息/注册工具/落盘: $banned") }
        }
        # 2027-01-01 1.2.39：budgetContractText / coordinatorWakeText 的重复句已删，不得回灌。
        foreach ($legacyBudget in @(
            'Stop anytime if short: report `NEED +n: reason` (the brain will budget_add and continue the same q).',
            'Do not top up in small amounts and do not wait for a NEED.'
        )) {
            if ($budgetText.Contains($legacyBudget)) { [void]$worklogProblems.Add("blackpig-budget.mjs 仍含 1.2.39 已删重复句: $legacyBudget") }
        }
        $addFnStart = $budgetText.IndexOf('export function addWorkerBudget(')
        if ($addFnStart -lt 0) {
            [void]$worklogProblems.Add('blackpig-budget.mjs 缺 addWorkerBudget 函数')
        } else {
            $addFnEnd = $budgetText.IndexOf("`nexport function ", $addFnStart + 10)
            if ($addFnEnd -lt 0) { $addFnEnd = $budgetText.Length }
            $addFnBody = $budgetText.Substring($addFnStart, $addFnEnd - $addFnStart)
            if ($addFnBody -notmatch 'record\.stopped\s*=\s*false') {
                [void]$worklogProblems.Add('addWorkerBudget 未重置 stopped（追加额度后再次 100% 应重新触发软停计数）')
            }
            foreach ($addNeedle in @('record.stopped = false')) {
                if (-not $addFnBody.Contains($addNeedle)) { [void]$worklogProblems.Add("addWorkerBudget 缺追加后重置 $addNeedle") }
            }
            if ($addFnBody.Contains('overLimitCount')) {
                [void]$worklogProblems.Add('addWorkerBudget 不得重置 overLimitCount（100% 软停计数跨额度累计）')
            }
            if ($addFnBody.Contains('coordinatorReminder') -or $addFnBody.Contains('coordOverText')) {
                [void]$worklogProblems.Add('addWorkerBudget 仍引用已删除的协调者快照文本')
            }
        }
        if ($budgetText.Contains('C:\Users\')) { [void]$worklogProblems.Add('blackpig-budget.mjs 硬编码了 C:\Users\ 路径') }
        if ($budgetText.Contains('record.modelUsed * 5 >= record.modelLimit * 4')) {
            [void]$worklogProblems.Add('blackpig-budget.mjs 仍把阈值硬编码为 modelUsed * 5 >= modelLimit * 4（应使用 BUDGET_WARN_RATIO）')
        }
        # 1.2.30：markWorkerBudgetStopped 死代码已删（roster 复用回执 + 旧 timer 清理断言）。
        $taskListDeadPath = Join-Path $pkgDir 'blackpig-task-list.mjs'
        if (Test-Path -LiteralPath $taskListDeadPath -PathType Leaf) {
            $taskListDeadText = Get-Content -LiteralPath $taskListDeadPath -Raw -Encoding UTF8
            if ($taskListDeadText.Contains('markWorkerBudgetStopped')) {
                [void]$worklogProblems.Add('blackpig-task-list.mjs 仍含已删除的 markWorkerBudgetStopped')
            }
        }
        $subagentModelDeadPath = Join-Path $pkgDir 'blackpig-subagent-model.mjs'
        if (Test-Path -LiteralPath $subagentModelDeadPath -PathType Leaf) {
            $subagentModelDeadText = Get-Content -LiteralPath $subagentModelDeadPath -Raw -Encoding UTF8
            if ($subagentModelDeadText.Contains('markWorkerBudgetStopped')) {
                [void]$worklogProblems.Add('blackpig-subagent-model.mjs 仍 import 已删除的 markWorkerBudgetStopped')
            }
        }
        $rosterColdPath = Join-Path $pkgDir 'blackpig-roster.mjs'
        if (Test-Path -LiteralPath $rosterColdPath -PathType Leaf) {
            $rosterColdText = Get-Content -LiteralPath $rosterColdPath -Raw -Encoding UTF8
            foreach ($rosterColdNeedle in @('coldResumeHintText', 'reuseColdNote', 'clearStopAlertTimerFor(resolved.id)', "'\n' + reuseColdNote +")) {
                if (-not $rosterColdText.Contains($rosterColdNeedle)) {
                    [void]$worklogProblems.Add("blackpig-roster.mjs 缺 1.2.30 复用回执断言 $rosterColdNeedle")
                }
            }
        }
        # 1.2.26：超限计数按会话树隔离的行为探针（不落盘、不改 profile；纯模块 + 假 ctx）。
        # 会话 A 累计 9 次不影响会话 B 首次超限（B 不唤醒）；A 第 10 次触发会话级唤醒并只清 A 桶；
        # 旧全局 overLimitTotal 迁移删除不崩溃。
        $budgetProbe = @'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const [budgetPath] = process.argv.slice(2)
const budget = await import(pathToFileURL(budgetPath).href)
const { apply, beginWorkerBudget, addWorkerBudget, noteBudgetModelCall, budgetOf, overLimitTotalOf, coordinatorWakeText, BUDGET_STATE_KEY, clearStopAlertTimerFor, snapshotWorkerBudget, restoreWorkerBudget } = budget
let checks = 0
const ok = (cond, label) => { assert.ok(cond, label); checks += 1 }
// legacy global state migrates without crashing and does not leak into buckets
globalThis[BUDGET_STATE_KEY] = { workers: new Map(), overLimitTotal: 9 }
ok(overLimitTotalOf({ childId: 'legacy', callerSessionId: 'root-legacy' }) === 0, 'legacy overLimitTotal does not become bucket count')
const migrated = globalThis[BUDGET_STATE_KEY]
ok(!('overLimitTotal' in migrated), 'legacy overLimitTotal removed')
ok(migrated.overLimitBySession instanceof Map, 'overLimitBySession map installed')
delete globalThis[BUDGET_STATE_KEY]
const agents = new Map()
const followups = []
const makeAgent = (id) => ({
  id, session: { id }, ctx: { inject: () => ({ dispose() {} }) },
  followup: (m) => { followups.push({ to: id, text: m?.content?.[0]?.text ?? '' }) }, steer: () => {},
})
for (const root of ['rootA', 'rootB']) agents.set(root, makeAgent(root))
const handlers = new Map()
const ctx = {
  on: (n, f) => { handlers.set(n, f); return () => {} },
  get: (n) => (n === 'agents' ? { get: (id) => agents.get(id) } : undefined),
  logger: { warn: () => {} },
}
apply(ctx, {})
const preExecute = handlers.get('tools/pre-execute')
ok(typeof preExecute === 'function', 'tools/pre-execute handler registered')
const mkWorker = (childId, rootId) => {
  agents.set(childId, makeAgent(childId))
  beginWorkerBudget({ childId, callerSessionId: rootId, task: 't', roundId: 'r', tokenLimit: 100 })
  noteBudgetModelCall(childId, { inputTokens: 200 })
}
const stopOnce = async (childId) => {
  addWorkerBudget({ childId, tokenAdd: 1 })
  const r = await preExecute({ agent: { session: { id: childId } } }, () => undefined)
  ok(r !== undefined && r.kind === 'deny', 'stop denied for ' + childId)
}
const wakesTo = (id) => followups.filter((f) => f.to === id)
mkWorker('wA1', 'rootA')
mkWorker('wB1', 'rootB')
for (let i = 0; i < 9; i += 1) await stopOnce('wA1')
ok(overLimitTotalOf(budgetOf('wA1')) === 9, 'session A bucket = 9')
ok(wakesTo('rootA').length === 3, 'session A worker wakes at 3/6/9')
ok(wakesTo('rootA').every((f) => !f.text.includes('Session over-limit stops:')), 'no session text at 9')
await stopOnce('wB1')
ok(wakesTo('rootB').length === 0, 'session B first stop triggers no wake')
ok(overLimitTotalOf(budgetOf('wB1')) === 1, 'session B bucket = 1')
ok(overLimitTotalOf(budgetOf('wA1')) === 9, 'session A bucket untouched by B')
await stopOnce('wA1')
ok(wakesTo('rootA').length === 4, 'session A 10th stop wakes coordinator')
ok(wakesTo('rootA')[3].text.includes('Session over-limit stops: 10'), 'session wake text reports 10')
ok(overLimitTotalOf(budgetOf('wA1')) === 0, 'session A bucket cleared after delivery')
ok(budgetOf('wA1').overLimitCount === 1, 'worker overLimitCount kept below 3')
ok(overLimitTotalOf(budgetOf('wB1')) === 1, 'session B bucket unaffected by A clear')
for (let i = 0; i < 9; i += 1) await stopOnce('wB1')
ok(wakesTo('rootB').length === 4, 'session B wakes at its own 3/6/9/10')
ok(wakesTo('rootB')[3].text.includes('Session over-limit stops: 10'), 'session B wake reports its own 10')
ok(overLimitTotalOf(budgetOf('wB1')) === 0, 'session B bucket cleared after delivery')
const probeRecord = budgetOf('wA1')
globalThis[BUDGET_STATE_KEY].overLimitBySession.set('rootA', 10)
ok(coordinatorWakeText(probeRecord, 1).includes('Session over-limit stops: 10'), 'wake text default uses bucket')
globalThis[BUDGET_STATE_KEY].overLimitBySession.delete('rootA')
ok(!coordinatorWakeText(probeRecord, 1).includes('Session over-limit stops:'), 'empty bucket omits session text')
// 1.2.30: snapshot/restore covers all 15 fields (milestonesHit deep copy) and leaves tokens/overLimitCount alone.
{
  const rec = budgetOf('wA1')
  rec.tokenLimit = 100
  rec.segmentBase = 40
  rec.segmentAdd = 60
  rec.warned = true
  rec.warnPending = true
  rec.warnText = 'warn-text'
  rec.workerMilestone = 40
  rec.milestonesHit = [20, 40]
  rec.stopped = true
  rec.stoppedAt = 123
  rec.stopAlerted = true
  rec.contractDelivered = true
  rec.hardStopText = 'hard-stop'
  rec.settled = true
  rec.settledAt = 456
  rec.updatedAt = 789
  rec.tokens = 777
  rec.overLimitCount = 5
  const snap = snapshotWorkerBudget('wA1')
  addWorkerBudget({ childId: 'wA1', tokenAdd: 50 })
  restoreWorkerBudget('wA1', snap)
  ok(rec.tokenLimit === 100 && rec.segmentBase === 40 && rec.segmentAdd === 60, 'restore keeps tokenLimit/segmentBase/segmentAdd')
  ok(rec.warned === true && rec.warnPending === true && rec.warnText === 'warn-text', 'restore keeps warned/warnPending/warnText')
  ok(rec.workerMilestone === 40 && rec.milestonesHit.join(',') === '20,40', 'restore keeps workerMilestone/milestonesHit')
  ok(rec.milestonesHit !== snap.milestonesHit, 'restore deep-copies milestonesHit')
  ok(rec.stopped === true && rec.stoppedAt === 123 && rec.stopAlerted === true, 'restore keeps stopped/stoppedAt/stopAlerted')
  ok(rec.contractDelivered === true && rec.hardStopText === 'hard-stop', 'restore keeps contractDelivered/hardStopText')
  ok(rec.settled === true && rec.settledAt === 456 && rec.updatedAt === 789, 'restore keeps settled/settledAt/updatedAt')
  ok(rec.tokens === 777 && rec.overLimitCount === 5, 'restore leaves tokens/overLimitCount untouched')
}
// 1.2.30: a pending 60s stop alert timer is cleared only on grant; a new stop creates a fresh timer and alerts.
{
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const fakeTimers = new Map()
  let timerSeq = 0
  globalThis.setTimeout = (fn) => { timerSeq += 1; fakeTimers.set(timerSeq, fn); return timerSeq }
  globalThis.clearTimeout = (id) => { fakeTimers.delete(id) }
  try {
    agents.set('rootT', makeAgent('rootT'))
    mkWorker('wT', 'rootT')
    const first = await preExecute({ agent: { session: { id: 'wT' } } }, () => undefined)
    ok(first.kind === 'deny', 'timer: first stop denied')
    ok(fakeTimers.size === 1, 'timer: pending 60s stop alert installed')
    addWorkerBudget({ childId: 'wT', tokenAdd: 1 })
    ok(clearStopAlertTimerFor('wT') === true, 'timer: clearStopAlertTimerFor clears the pending timer')
    ok(fakeTimers.size === 0, 'timer: old timer removed after grant')
    const second = await preExecute({ agent: { session: { id: 'wT' } } }, () => undefined)
    ok(second.kind === 'deny', 'timer: stop after grant denied again')
    ok(fakeTimers.size === 1, 'timer: a new stop installs a fresh timer')
    const [entry] = [...fakeTimers.entries()]
    fakeTimers.delete(entry[0])
    entry[1]()
    ok(wakesTo('rootT').some((f) => f.text.includes('[BUDGET-ALERT]')), 'timer: fresh timer still fires BUDGET-ALERT')
    // failure path: never clearing leaves the pending alert to fire (no ALERT swallowed).
    agents.set('rootF', makeAgent('rootF'))
    mkWorker('wF', 'rootF')
    await preExecute({ agent: { session: { id: 'wF' } } }, () => undefined)
    ok(fakeTimers.size === 1, 'timer: failure path keeps pending alert timer')
    const [fer] = [...fakeTimers.entries()]
    fakeTimers.delete(fer[0])
    fer[1]()
    ok(wakesTo('rootF').some((f) => f.text.includes('[BUDGET-ALERT]')), 'timer: uncleared old timer still alerts after a failed send')
  } finally {
    globalThis.setTimeout = realSetTimeout
    globalThis.clearTimeout = realClearTimeout
  }
}
console.log('RESULT: PASS (' + checks + ' assertions)')
'@
        $budgetNode = Get-Command node -ErrorAction SilentlyContinue
        if (-not $budgetNode) {
            [void]$worklogProblems.Add('blackpig-budget.mjs 会话树超限计数探针无法执行：找不到 node')
        } else {
            $bpOut = New-Object System.Collections.ArrayList
            $bpExit = -1
            $oldBpEap = $ErrorActionPreference
            $oldBpEnc = $OutputEncoding
            try {
                $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
                $ErrorActionPreference = 'Continue'
                $budgetProbe | & $budgetNode.Source --input-type=module - $budgetPath 2>&1 | ForEach-Object {
                    if ($null -eq $_) { return }
                    if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$bpOut.Add([string]$_.Exception.Message) }
                    else { [void]$bpOut.Add([string]$_) }
                }
                $bpExit = $LASTEXITCODE
            } catch {
                [void]$bpOut.Add('调用异常: ' + $_.Exception.Message)
            } finally {
                $ErrorActionPreference = $oldBpEap
                $OutputEncoding = $oldBpEnc
            }
            $bpPass = @($bpOut | Where-Object { $_ -match '^RESULT: PASS' }).Count
            if ($bpExit -ne 0 -or $bpPass -eq 0) {
                $bpTail = (@($bpOut | Select-Object -Last 3) -join ' | ')
                [void]$worklogProblems.Add("blackpig-budget.mjs 会话树超限计数探针失败（node exit $bpExit）: $bpTail")
            }
        }
    }
    if (Test-Path -LiteralPath $cordisIdlePath -PathType Leaf) {
        $budgetMountLines = @(Get-Content -LiteralPath $cordisIdlePath -Encoding UTF8)
        $budgetMountLine = -1
        $budgetMountIndent = -1
        for ($i = 0; $i -lt $budgetMountLines.Count; $i++) {
            if ($budgetMountLines[$i] -match '^(\s*)- id: blackpig-budget\s*$') { $budgetMountIndent = $Matches[1].Length; $budgetMountLine = $i }
        }
        if ($budgetMountLine -lt 0) {
            [void]$worklogProblems.Add('cordis.patch.yml 缺 blackpig-budget 挂载行')
        } elseif ($budgetMountIndent -ne 4) {
            [void]$worklogProblems.Add("blackpig-budget 挂载缩进 $budgetMountIndent（应为 4 = profile 层，8 = 被塞进 preset）")
        }
    }

    # 1.2.31：reuse_worker 哨兵前置拒绝 + 派发失败回滚白盒探针（隔离 HOME，临时目录跑完即删）。
    $reuseProbe = @'
import assert from 'node:assert/strict'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
const [taskListPath, rosterPath] = process.argv.slice(2)
const tl = await import(pathToFileURL(taskListPath).href)
const roster = await import(pathToFileURL(rosterPath).href)
const { registerTaskListTools, validateStartTaskArgs, createRequirement, isValidWorkerId, taskListOf, requirementsOf, taskReportLimitOf } = tl
const { START_TASK_TEMPLATE_NEW, START_TASK_TEMPLATE_REUSE } = tl
assert.ok(process.env.PROBE_HOME && os.homedir().toLowerCase().startsWith(process.env.PROBE_HOME.toLowerCase()), 'isolated HOME')
const tools = []
registerTaskListTools({ tools: { register(t) { tools.push(t) } } }, () => {})
const startTool = tools.find((t) => t.name === 'blackpig_start_task')
const UUID = '123e4567-e89b-12d3-a456-426614174000'
const exec = { agent: { session: { id: '', seq: 0, header: {} } } }
const base = (requirement) => ({ items: [{ text: 'probe task' }], brief: 'TASK: probe\nINPUT: none\nOUT: ok', requirement, report_limit: { max_lines: 20, max_chars: 2000 }, budget: { token_limit: 50000 }, deadlineMs: 600000, model_index: 1 })
const run = (sessionId, args) => { exec.agent.session.id = sessionId; return startTool.execute(args, exec) }
createRequirement('probe-sentinel', 'sentinel probe')
assert.equal(isValidWorkerId(UUID), true); assert.equal(isValidWorkerId(UUID.slice(0, 8)), true)
assert.equal(isValidWorkerId('00000000'), false, 'all-zero id8 refused')
assert.equal(isValidWorkerId('00000000-0000-0000-0000-000000000000'), false, 'all-zero UUID refused')
// 1.2.39 修复：schema pattern 与 isValidWorkerId 的 trim 口径一致（两侧空白两边都接受；全零两边都拒）。
const reusePattern = new RegExp(startTool.parameters.properties.reuse_worker.pattern)
assert.equal(reusePattern.test(UUID), true, 'schema accepts UUID')
assert.equal(reusePattern.test(UUID.slice(0, 8)), true, 'schema accepts id8')
assert.equal(reusePattern.test(' ' + UUID + ' '), true, 'schema accepts padded UUID')
assert.equal(reusePattern.test(' 123e4567 '), true, 'schema accepts padded id8')
assert.equal(isValidWorkerId(' ' + UUID + ' '), true, 'handler trims padded UUID')
assert.equal(reusePattern.test(' 00000000 '), false, 'schema rejects padded all-zero')
assert.equal(isValidWorkerId(' 00000000 '), false, 'handler rejects padded all-zero')
assert.equal(reusePattern.test('No'), false, 'schema rejects sentinel')
for (const sentinel of ['No', 'false', 'none', 'yes', '0', 'null', 'undefined', 'new']) {
  assert.equal(isValidWorkerId(sentinel), false, sentinel)
  const check = validateStartTaskArgs({ ...base('r1'), reuse_worker: sentinel, tools: { indices: [1] } }, 'probe-sentinel')
  assert.equal(check.ok, false); assert.ok(check.issues.some((i) => i.code === 'reuse-worker-invalid'), sentinel)
  let threw = false
  try { await run('probe-sentinel', { ...base('r1'), reuse_worker: sentinel }) } catch { threw = true }
  assert.equal(threw, true, sentinel + ' must throw/isError')
  assert.equal((taskListOf('probe-sentinel')?.items ?? []).length, 0, sentinel + ' creates no q')
}
{
  const zeroCheck = validateStartTaskArgs({ ...base('r1'), reuse_worker: '00000000' }, 'probe-sentinel')
  assert.equal(zeroCheck.ok, false); assert.ok(zeroCheck.issues.some((i) => i.code === 'reuse-worker-invalid'))
  const conflictTools = validateStartTaskArgs({ ...base('r1'), reuse_worker: UUID, tools: { indices: [1] } }, 'probe-sentinel')
  assert.equal(conflictTools.ok, false); assert.ok(conflictTools.issues.some((i) => i.code === 'dispatch-choice-conflict'))
  assert.equal(conflictTools.template, START_TASK_TEMPLATE_NEW, 'conflict with tools uses NEW template')
  const conflictSkills = validateStartTaskArgs({ ...base('r1'), reuse_worker: UUID, skills: { indices: [1] } }, 'probe-sentinel')
  assert.equal(conflictSkills.ok, false); assert.ok(conflictSkills.issues.some((i) => i.code === 'dispatch-choice-conflict'))
  assert.equal(conflictSkills.template, START_TASK_TEMPLATE_REUSE, 'conflict without tools uses REUSE template')
}
assert.deepEqual(requirementsOf('probe-sentinel')[0].children, [])
let dispatched = null
roster.installStartTaskDispatcher(async (args) => { dispatched = args; return { ok: true, childSessionId: UUID, message: 'stub reused.', presetId: 'mode-x' } })
for (const [sessionId, worker] of [['probe-reuse-uuid', UUID], ['probe-reuse-id8', UUID.slice(0, 8)]]) {
  createRequirement(sessionId, 'reuse probe'); dispatched = null
  const result = await run(sessionId, { ...base('r1'), reuse_worker: worker })
  assert.equal(result.ok, true); assert.equal(dispatched.reuse_worker, worker)
  const items = taskListOf(sessionId)?.items ?? []
  assert.equal(items.length, 1); assert.equal(items[0].id, 'q1')
}
createRequirement('probe-new', 'new probe'); dispatched = null
const newResult = await run('probe-new', { ...base('r1'), tools: { indices: [1] } })
assert.equal(newResult.ok, true); assert.equal(dispatched.reuse_worker, ''); assert.deepEqual(dispatched.tools, { indices: [1] })
assert.equal(taskListOf('probe-new')?.items?.length, 1)
roster.installStartTaskDispatcher(async () => ({ ok: false, reason: 'reuse-mode-unknown', stop: false, message: 'cannot read mode; nothing dispatched.', nextAction: 'list workers' }))
createRequirement('probe-fail', 'fail probe')
let msg = ''
try { await run('probe-fail', { ...base('r1'), reuse_worker: UUID }) } catch (e) { msg = e instanceof Error ? e.message : String(e) }
assert.ok(msg.includes('reuse-mode-unknown'), msg)
assert.equal((taskListOf('probe-fail')?.items ?? []).length, 0)
assert.deepEqual(requirementsOf('probe-fail')[0].children, [])
assert.equal(taskReportLimitOf('probe-fail', 'q1'), undefined)
console.log('RESULT: PASS (sentinels=8 zero=2 conflict=2 templates reuse=UUID+id8 new=ok rollback=clean)')
'@
    $reuseNode = Get-Command node -ErrorAction SilentlyContinue
    if (-not $reuseNode) {
        [void]$worklogProblems.Add('blackpig-task-list.mjs reuse_worker 白盒探针无法执行：找不到 node')
    } else {
        $reuseTlPath = Join-Path $pkgDir 'blackpig-task-list.mjs'
        $reuseRosterPath = Join-Path $pkgDir 'blackpig-roster.mjs'
        $reuseHome = Join-Path ([System.IO.Path]::GetTempPath()) ('bp-reuse-' + [guid]::NewGuid().ToString('N'))
        $reuseOut = New-Object System.Collections.ArrayList
        $reuseExit = -1
        $oldHome = $env:HOME; $oldProfile = $env:USERPROFILE; $oldProbeHome = $env:PROBE_HOME
        $oldEap = $ErrorActionPreference; $oldEnc = $OutputEncoding
        try {
            New-Item -ItemType Directory -Path $reuseHome -Force | Out-Null
            $env:HOME = $reuseHome; $env:USERPROFILE = $reuseHome; $env:PROBE_HOME = $reuseHome
            $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
            $ErrorActionPreference = 'Continue'
            $reuseProbe | & $reuseNode.Source --input-type=module - $reuseTlPath $reuseRosterPath 2>&1 | ForEach-Object {
                if ($null -eq $_) { return }
                if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$reuseOut.Add([string]$_.Exception.Message) }
                else { [void]$reuseOut.Add([string]$_) }
            }
            $reuseExit = $LASTEXITCODE
        } catch {
            [void]$reuseOut.Add('调用异常: ' + $_.Exception.Message)
        } finally {
            $ErrorActionPreference = $oldEap; $OutputEncoding = $oldEnc
            $env:HOME = $oldHome; $env:USERPROFILE = $oldProfile; $env:PROBE_HOME = $oldProbeHome
            try { Remove-Item -LiteralPath $reuseHome -Recurse -Force -ErrorAction SilentlyContinue } catch { }
        }
        $reusePass = @($reuseOut | Where-Object { $_ -match '^RESULT: PASS' }).Count
        if ($reuseExit -ne 0 -or $reusePass -eq 0) {
            $reuseTail = (@($reuseOut | Select-Object -Last 3) -join ' | ')
            [void]$worklogProblems.Add("blackpig-task-list.mjs reuse_worker 白盒探针失败（node exit $reuseExit）: $reuseTail")
        }
    }

    # 2027-01-01 1.2.39：超时计数/[TIMEOUT-WAKE] 白盒探针（隔离 HOME，临时目录跑完即删；直接驱动真实 sweep/settle/register 与 followup 槽）。
    $timeoutProbe = @'
import assert from 'node:assert/strict'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
const [taskListPath] = process.argv.slice(2)
const tl = await import(pathToFileURL(taskListPath).href)
const { TASK_LIST_KEY, TIMEOUT_COUNTS_KEY, QUESTION_WORKER_RUNNING, timeoutWakeText, sweepQuestionTimeouts, runQuestionTimeoutSweep, setTimeoutNotifier, settleQuestionWorker, registerQuestionWorker, reactivateQuestionWorkersForChild, stopQuestionTimeoutSweep, taskListState } = tl
assert.ok(process.env.PROBE_HOME && os.homedir().toLowerCase().startsWith(process.env.PROBE_HOME.toLowerCase()), 'isolated HOME')
let checks = 0
const ok = (cond, label) => { assert.ok(cond, label); checks += 1 }
const wakes = []
let sendOk = true
setTimeoutNotifier((sessionId, text) => { wakes.push({ sessionId, text }); return sendOk })
const SWEEP_KEY = Symbol.for('dsh-blackpig-mode:question-timeout-sweep:v1')
const resetAll = () => { globalThis[TASK_LIST_KEY] = { sessions: new Map() }; globalThis[TIMEOUT_COUNTS_KEY] = { workers: new Map(), trees: new Map() }; globalThis['dsh-blackpig-mode:timeout-notified:v1'] = new Set(); wakes.length = 0; sendOk = true }
const seed = (sid, q, child, deadlineAt) => { const st = taskListState(); if (!st.sessions.has(sid)) st.sessions.set(sid, { items: [] }); st.sessions.get(sid).items.push({ id: q, text: 'probe', status: 'open', workers: [{ childSessionId: child, status: QUESTION_WORKER_RUNNING, startedAt: 0, deadlineAt }] }) }
const rec = (sid, child) => globalThis[TIMEOUT_COUNTS_KEY].workers.get(sid + '\n' + child)
const tree = (sid) => globalThis[TIMEOUT_COUNTS_KEY].trees.get(sid)
const total = (sid, child) => rec(sid, child)?.total ?? 0
const consec = (sid, child) => rec(sid, child)?.consecutive ?? 0
const wstat = (sid, q, child) => taskListState().sessions.get(sid)?.items.find((i) => i.id === q)?.workers?.find((w) => w.childSessionId === child)?.status
ok(timeoutWakeText({ questionId: 'q1', childSessionId: 'abcdef012345', total: 3, consecutive: 2 }).includes('NOT stopped'), 'wake text says NOT stopped')
ok(timeoutWakeText({ questionId: 'q1', childSessionId: 'abcdef012345', total: 3, consecutive: 2 }).includes('blackpig_query({near:"*"})'), 'wake text has query')
ok(timeoutWakeText({ questionId: 'q1', childSessionId: 'abcdef012345', total: 3, consecutive: 2, treeTotal: 10, treeHit: true }).includes('Session timeouts: 10'), 'wake text has tree part')
// 重复 sweep 不重复入账 + 状态 timeout。
resetAll(); seed('sA', 'q1', 'childA1', 100)
const h1 = sweepQuestionTimeouts(1000); const h2 = sweepQuestionTimeouts(2000)
ok(h1.length === 1 && h2.length === 0 && total('sA', 'childA1') === 1 && consec('sA', 'childA1') === 1, 'duplicate sweep counts once')
ok(tree('sA') === 1, 'tree total increments')
ok(wstat('sA', 'q1', 'childA1') === 'timeout', 'status is timeout')
// 会话树隔离。
resetAll(); seed('sIso1', 'q1', 'childIso1', 100); sweepQuestionTimeouts(1000)
seed('sIso2', 'q1', 'childIso2', 100); sweepQuestionTimeouts(1000)
ok(tree('sIso1') === 1 && tree('sIso2') === 1 && total('sIso1', 'childIso1') === 1, 'tree/session isolation')
// 同 worker 连续 2 次：register/reactivate 不清 total；2 次唤醒一次；唤醒成功清+删条目；无新 timer。
resetAll(); seed('sB', 'q1', 'childB1', 100); sweepQuestionTimeouts(1000)
registerQuestionWorker('sB', 'q1', 'childB1', { now: 2000, deadlineMs: 60000 })
ok(total('sB', 'childB1') === 1 && consec('sB', 'childB1') === 1, 'register keeps total+consecutive')
const timerBefore = globalThis[SWEEP_KEY]?.timer
ok(timerBefore !== undefined, 'sweep timer exists after register')
reactivateQuestionWorkersForChild('sB', 'childB1', { now: 3000, deadlineMs: 60000 })
ok(total('sB', 'childB1') === 1 && consec('sB', 'childB1') === 1, 'reactivate keeps total+consecutive')
sweepQuestionTimeouts(100000)
ok(total('sB', 'childB1') === 2 && consec('sB', 'childB1') === 2, 'second timeout increments both')
runQuestionTimeoutSweep()
ok(wakes.length === 1 && wakes[0].sessionId === 'sB' && wakes[0].text.startsWith('[TIMEOUT-WAKE]') && wakes[0].text.includes('2 timeout(s) total, 2 consecutive'), 'consecutive>=2 wakes once')
ok(rec('sB', 'childB1') === undefined, 'successful wake clears+prunes worker bucket')
ok(wstat('sB', 'q1', 'childB1') === 'timeout', 'worker status stays timeout after wake (no interrupt)')
runQuestionTimeoutSweep()
ok(wakes.length === 1, 'wake not repeated after successful delivery')
ok(globalThis[SWEEP_KEY]?.timer === timerBefore, 'no new sweep timer created')
// 非连续 3 次（register + failed 只清 consecutive、不清 total）达到累计 3 即唤醒。
resetAll(); seed('sN', 'q1', 'childN1', 100); sweepQuestionTimeouts(1000)
registerQuestionWorker('sN', 'q1', 'childN1', { now: 2000, deadlineMs: 60000 })
ok(total('sN', 'childN1') === 1 && consec('sN', 'childN1') === 1, 'register keeps total before non-consecutive run')
settleQuestionWorker('sN', 'childN1', 'failed', { now: 3000 })
ok(total('sN', 'childN1') === 1 && consec('sN', 'childN1') === 0, 'failed clears consecutive only (total kept)')
registerQuestionWorker('sN', 'q1', 'childN1', { now: 4000, deadlineMs: 60000 })
sweepQuestionTimeouts(100000)
ok(total('sN', 'childN1') === 2 && consec('sN', 'childN1') === 1, 'second non-consecutive timeout increments total')
settleQuestionWorker('sN', 'childN1', 'failed', { now: 100001 })
ok(total('sN', 'childN1') === 2 && consec('sN', 'childN1') === 0, 'failed keeps total at 2')
registerQuestionWorker('sN', 'q1', 'childN1', { now: 100002, deadlineMs: 60000 })
sweepQuestionTimeouts(200000)
ok(total('sN', 'childN1') === 3 && consec('sN', 'childN1') === 1, 'non-consecutive total reaches 3')
runQuestionTimeoutSweep()
ok(wakes.length === 1 && wakes[0].sessionId === 'sN' && wakes[0].text.includes('3 timeout(s) total') && wakes[0].text.includes('1 consecutive'), 'total>=3 wakes even when consecutive<2')
ok(rec('sN', 'childN1') === undefined, 'total-threshold wake clears worker bucket')
// followup 失败保留桶、下轮重试成功才清。
resetAll(); sendOk = false; seed('sC', 'q1', 'childC1', 100); sweepQuestionTimeouts(1000)
registerQuestionWorker('sC', 'q1', 'childC1', { now: 2000, deadlineMs: 60000 }); sweepQuestionTimeouts(100000)
runQuestionTimeoutSweep()
ok(wakes.length === 1 && total('sC', 'childC1') === 2 && consec('sC', 'childC1') === 2, 'failed followup keeps buckets')
sendOk = true; runQuestionTimeoutSweep()
ok(wakes.length === 2 && rec('sC', 'childC1') === undefined, 'retry delivers and clears')
// reported 清 total+consecutive；之后不再唤醒。
resetAll(); seed('sD', 'q1', 'childD1', 100); sweepQuestionTimeouts(1000)
registerQuestionWorker('sD', 'q1', 'childD1', { now: 2000, deadlineMs: 60000 }); sweepQuestionTimeouts(100000)
ok(total('sD', 'childD1') === 2 && consec('sD', 'childD1') === 2, 'pre-settle counts')
settleQuestionWorker('sD', 'childD1', 'reported', { now: 100001 })
ok(rec('sD', 'childD1') === undefined, 'reported clears total+consecutive')
runQuestionTimeoutSweep()
ok(wakes.length === 0, 'reported worker does not wake')
// failed 只清 consecutive。
resetAll(); seed('sE', 'q1', 'childE1', 100); sweepQuestionTimeouts(1000)
registerQuestionWorker('sE', 'q1', 'childE1', { now: 2000, deadlineMs: 60000 }); sweepQuestionTimeouts(100000)
settleQuestionWorker('sE', 'childE1', 'failed', { now: 100001 })
ok(total('sE', 'childE1') === 2 && consec('sE', 'childE1') === 0, 'failed keeps total, clears consecutive')
// 树 10：worker 未达阈值，只清树桶。
resetAll()
for (let i = 1; i <= 10; i += 1) { seed('sT', 'q' + i, 'childT' + i, 100); sweepQuestionTimeouts(1000) }
ok(tree('sT') === 10 && wakes.length === 0, 'tree total reaches 10 without worker wake')
runQuestionTimeoutSweep()
ok(wakes.length === 1 && wakes[0].sessionId === 'sT' && wakes[0].text.includes('Session timeouts: 10'), 'tree 10 wakes once with tree text')
ok(!globalThis[TIMEOUT_COUNTS_KEY].trees.has('sT'), 'tree bucket cleared after delivery')
ok(total('sT', 'childT1') === 1, 'worker buckets kept when only tree hit')
try { stopQuestionTimeoutSweep() } catch { /* timer cleanup */ }
console.log('RESULT: PASS (timeout counts/wake/tree, checks=' + checks + ')')
'@
    $timeoutNode = Get-Command node -ErrorAction SilentlyContinue
    if (-not $timeoutNode) {
        [void]$worklogProblems.Add('blackpig-task-list.mjs 超时计数白盒探针无法执行：找不到 node')
    } else {
        $timeoutTlPath = Join-Path $pkgDir 'blackpig-task-list.mjs'
        $timeoutHome = Join-Path ([System.IO.Path]::GetTempPath()) ('bp-timeout-' + [guid]::NewGuid().ToString('N'))
        $timeoutOut = New-Object System.Collections.ArrayList
        $timeoutExit = -1
        $oldTmpHome = $env:HOME; $oldTmpProfile = $env:USERPROFILE; $oldTmpProbeHome = $env:PROBE_HOME
        $oldTmpEap = $ErrorActionPreference; $oldTmpEnc = $OutputEncoding
        try {
            New-Item -ItemType Directory -Path $timeoutHome -Force | Out-Null
            $env:HOME = $timeoutHome; $env:USERPROFILE = $timeoutHome; $env:PROBE_HOME = $timeoutHome
            $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
            $ErrorActionPreference = 'Continue'
            $timeoutProbe | & $timeoutNode.Source --input-type=module - $timeoutTlPath 2>&1 | ForEach-Object {
                if ($null -eq $_) { return }
                if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$timeoutOut.Add([string]$_.Exception.Message) }
                else { [void]$timeoutOut.Add([string]$_) }
            }
            $timeoutExit = $LASTEXITCODE
        } catch {
            [void]$timeoutOut.Add('调用异常: ' + $_.Exception.Message)
        } finally {
            $ErrorActionPreference = $oldTmpEap; $OutputEncoding = $oldTmpEnc
            $env:HOME = $oldTmpHome; $env:USERPROFILE = $oldTmpProfile; $env:PROBE_HOME = $oldTmpProbeHome
            try { Remove-Item -LiteralPath $timeoutHome -Recurse -Force -ErrorAction SilentlyContinue } catch { }
        }
        $timeoutPass = @($timeoutOut | Where-Object { $_ -match '^RESULT: PASS' }).Count
        if ($timeoutExit -ne 0 -or $timeoutPass -eq 0) {
            $timeoutTail = (@($timeoutOut | Select-Object -Last 3) -join ' | ')
            [void]$worklogProblems.Add("blackpig-task-list.mjs 超时计数白盒探针失败（node exit $timeoutExit）: $timeoutTail")
        }
    }

    # 1.2.34：重启后任务清单 live 核对白盒探针（隔离 HOME，临时目录跑完即删）。
    $liveProbe = @'
import assert from 'node:assert/strict'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
const [taskListPath, missionsPath] = process.argv.slice(2)
const tl = await import(pathToFileURL(taskListPath).href)
const missions = await import(pathToFileURL(missionsPath).href)
const { recoverTaskListFromLedger, applyUpdates, taskListOf, liveWorkerStateOf, reconcileLiveWorkers, pendingReminderText, STALE_RUNNING_MARKER, QUESTION_WORKER_RUNNING, QUESTION_WORKER_FAILED } = tl
assert.ok(process.env.PROBE_HOME && os.homedir().toLowerCase().startsWith(process.env.PROBE_HOME.toLowerCase()), 'isolated HOME')
const UUID1 = '11111111-1111-4111-8111-111111111111'
const UUID2 = '22222222-2222-4222-8222-222222222222'
const UUID3 = '33333333-3333-4333-8333-333333333333'
const UUID4 = '44444444-4444-4444-8444-444444444444'
const UUID5 = '55555555-5555-4555-8555-555555555555'
const UUID6 = '66666666-6666-4666-8666-666666666666'
const UUID7 = '77777777-7777-4777-8777-777777777777'
const UUID8 = '88888888-8888-4888-8888-888888888888'
const UUID9 = '99999999-9999-4999-8999-999999999999'
const future = () => Date.now() + 3600000
function seed(sessionId, task, childId, extra = {}) {
  const r = missions.recordDispatch({ callerSessionId: sessionId, task, childId, brief: 'TASK: probe\nINPUT: none\nOUT: ok', now: Date.now() - 5000, ...extra })
  assert.equal(r.persisted, true, 'ledger persisted for ' + sessionId)
}
const agentsWith = (get) => ({ get })
// 纯函数钩子：live 状态来源与保守口径。
assert.equal(liveWorkerStateOf(agentsWith(() => ({ status: 'running' })), UUID1).status, 'running')
assert.equal(liveWorkerStateOf(agentsWith(() => ({ status: 'idle' })), UUID1).status, 'idle')
assert.equal(liveWorkerStateOf(agentsWith(() => ({ fiber: { state: '1' } })), UUID1).status, 'running')
assert.equal(liveWorkerStateOf(agentsWith(() => undefined), UUID1).reason, 'absent')
assert.equal(liveWorkerStateOf(undefined, UUID1).status, 'unknown')
assert.equal(liveWorkerStateOf(agentsWith(() => { throw new Error('boom') }), UUID1).reason, 'lookup-threw')
assert.equal(liveWorkerStateOf(agentsWith(() => ({ status: '?' })), UUID1).reason, 'state-unavailable')
// 1) open + 无 live/idle ⇒ 不 running、不阻断 answered、不产生 [PENDING] running。
for (const [sid, get] of [['probe-absent', () => undefined], ['probe-idle', () => ({ status: 'idle' })]]) {
  seed(sid, 'q1', UUID1, { deadlineAt: future() })
  const agents = agentsWith(get)
  const bucket = recoverTaskListFromLedger(sid, { agents })
  assert.ok(bucket && bucket.items.length === 1, sid + ' recovered')
  const w = bucket.items[0].workers[0]
  assert.equal(w.status, QUESTION_WORKER_FAILED, sid + ' failed')
  assert.equal(w.status === QUESTION_WORKER_RUNNING, false, sid + ' not running')
  assert.ok(bucket.items[0].note.includes(STALE_RUNNING_MARKER), sid + ' note marker')
  assert.ok(bucket.items[0].note.includes('crashed/no report'), sid + ' note reason')
  const text = pendingReminderText(sid, Date.now())
  assert.ok(!/1 running|running \(/.test(text), sid + ' no pending running: ' + text)
  const ok = applyUpdates(sid, [{ id: 'q1', status: 'answered' }], 0, { agents })
  assert.equal(ok.ok, true, sid + ' answered allowed')
}
// 2) open + live running ⇒ 恢复 running 且 startedAt=dispatchedAt。
{
  const t0 = Date.now() - 12345
  seed('probe-live-running', 'q1', UUID2, { now: t0, deadlineAt: future() })
  const agents = agentsWith(() => ({ status: 'running' }))
  const bucket = recoverTaskListFromLedger('probe-live-running', { agents })
  const w = bucket.items[0].workers[0]
  assert.equal(w.status, QUESTION_WORKER_RUNNING)
  assert.equal(w.startedAt, t0)
  assert.ok(pendingReminderText('probe-live-running', Date.now()).includes('1 running'))
  const blocked = applyUpdates('probe-live-running', [{ id: 'q1', status: 'answered' }], 0, { agents })
  assert.equal(blocked.ok, false); assert.equal(blocked.reason, 'question-workers-pending')
}
// 3) live 查询抛错 / 不可得 ⇒ 保持 running 且 answered 仍被拦。
for (const [sid, options] of [
  ['probe-throw', { agents: agentsWith(() => { throw new Error('boom') }) }],
  ['probe-unavailable', {}],
  ['probe-unknown-state', { agents: agentsWith(() => ({ status: '?' })) }],
]) {
  seed(sid, 'q1', UUID3, { deadlineAt: future() })
  const bucket = recoverTaskListFromLedger(sid, options)
  assert.equal(bucket.items[0].workers[0].status, QUESTION_WORKER_RUNNING, sid + ' stays running')
  const blocked = applyUpdates(sid, [{ id: 'q1', status: 'answered' }], 0, options)
  assert.equal(blocked.ok, false, sid + ' answered blocked')
  assert.equal(blocked.reason, 'question-workers-pending', sid + ' reason')
}
// 4) 首次 progress_update 后列表与 live 一致（stale running 自动降级）。
{
  seed('probe-stale', 'q1', UUID4, { deadlineAt: future() })
  let live = { status: 'running' }
  const agents = agentsWith(() => live)
  const bucket = recoverTaskListFromLedger('probe-stale', { agents })
  assert.equal(bucket.items[0].workers[0].status, QUESTION_WORKER_RUNNING)
  live = { status: 'idle' }
  const res = applyUpdates('probe-stale', [{ id: 'q1', status: 'answered' }], 0, { agents })
  assert.equal(res.ok, true, 'stale running auto-downgraded, answered allowed')
  const w = taskListOf('probe-stale').items[0].workers[0]
  assert.equal(w.status, QUESTION_WORKER_FAILED)
  assert.equal(w.settledReason, 'stale-running')
  assert.ok(taskListOf('probe-stale').items[0].note.includes(STALE_RUNNING_MARKER))
  assert.equal(res.items[0].workers[0].status, QUESTION_WORKER_FAILED)
  assert.ok(!/1 running|running \(/.test(pendingReminderText('probe-stale', Date.now())))
  assert.equal(reconcileLiveWorkers('probe-stale', { agents }).changed, 0)
}
// 5) 既有 recover 用例不回退：无 deadline ⇒ timeoutDisabled；过期/终态不复活；已有桶不覆盖。
{
  seed('probe-no-deadline', 'q1', UUID5)
  const agents = agentsWith(() => ({ status: 'running' }))
  const bucket = recoverTaskListFromLedger('probe-no-deadline', { agents })
  const w = bucket.items[0].workers[0]
  assert.equal(w.status, QUESTION_WORKER_RUNNING)
  assert.equal(w.timeoutDisabled, true)
  assert.equal(w.deadlineAt, undefined)
}
{
  seed('probe-expired', 'q1', UUID6, { deadlineAt: Date.now() - 1000 })
  assert.equal(recoverTaskListFromLedger('probe-expired', { agents: agentsWith(() => undefined) }), undefined)
  assert.equal(taskListOf('probe-expired'), undefined)
}
{
  seed('probe-terminal', 'q1', UUID7, { deadlineAt: future() })
  assert.equal(missions.settleMissionWorker({ callerSessionId: 'probe-terminal', childId: UUID7, state: 'failed', at: Date.now() }), true)
  assert.equal(recoverTaskListFromLedger('probe-terminal', { agents: agentsWith(() => undefined) }), undefined)
}
{
  seed('probe-state-running', 'q1', UUID8, { deadlineAt: future() })
  const agents = agentsWith(() => ({ status: 'running' }))
  const first = recoverTaskListFromLedger('probe-state-running', { agents })
  assert.ok(first)
  first.items[0].note = 'kept'
  first.items[0].workers[0].status = 'reported'
  assert.equal(recoverTaskListFromLedger('probe-state-running', { agents }), undefined, 'existing bucket never overwritten')
  assert.equal(taskListOf('probe-state-running').items[0].note, 'kept')
}
// 已有桶 + live 不可得：reconcile 不动 running，answered 仍被拦。
{
  seed('probe-no-agents', 'q1', UUID9, { deadlineAt: future() })
  const bucket = recoverTaskListFromLedger('probe-no-agents')
  assert.equal(bucket.items[0].workers[0].status, QUESTION_WORKER_RUNNING)
  const res = applyUpdates('probe-no-agents', [{ id: 'q1', status: 'needs_user', note: 'wait' }], 0, {})
  assert.equal(res.ok, true)
  assert.equal(taskListOf('probe-no-agents').items[0].workers[0].status, QUESTION_WORKER_RUNNING)
  const blocked = applyUpdates('probe-no-agents', [{ id: 'q1', status: 'answered' }], 0, {})
  assert.equal(blocked.ok, false); assert.equal(blocked.reason, 'question-workers-pending')
}
console.log('RESULT: PASS (live states=6 recover absent/idle=2 live-running=1 error/unavailable=3 stale-autodowngrade=1 regressions=5)')
'@
    $liveNode = Get-Command node -ErrorAction SilentlyContinue
    if (-not $liveNode) {
        [void]$worklogProblems.Add('blackpig-task-list.mjs 重启 live 核对白盒探针无法执行：找不到 node')
    } else {
        $liveTlPath = Join-Path $pkgDir 'blackpig-task-list.mjs'
        $liveMissionsPath = Join-Path $pkgDir 'blackpig-missions.mjs'
        $liveHome = Join-Path ([System.IO.Path]::GetTempPath()) ('bp-live-' + [guid]::NewGuid().ToString('N'))
        $liveOut = New-Object System.Collections.ArrayList
        $liveExit = -1
        $oldHome = $env:HOME; $oldProfile = $env:USERPROFILE; $oldProbeHome = $env:PROBE_HOME
        $oldEap = $ErrorActionPreference; $oldEnc = $OutputEncoding
        try {
            New-Item -ItemType Directory -Path $liveHome -Force | Out-Null
            $env:HOME = $liveHome; $env:USERPROFILE = $liveHome; $env:PROBE_HOME = $liveHome
            $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
            $ErrorActionPreference = 'Continue'
            $liveProbe | & $liveNode.Source --input-type=module - $liveTlPath $liveMissionsPath 2>&1 | ForEach-Object {
                if ($null -eq $_) { return }
                if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$liveOut.Add([string]$_.Exception.Message) }
                else { [void]$liveOut.Add([string]$_) }
            }
            $liveExit = $LASTEXITCODE
        } catch {
            [void]$liveOut.Add('调用异常: ' + $_.Exception.Message)
        } finally {
            $ErrorActionPreference = $oldEap; $OutputEncoding = $oldEnc
            $env:HOME = $oldHome; $env:USERPROFILE = $oldProfile; $env:PROBE_HOME = $oldProbeHome
            try { Remove-Item -LiteralPath $liveHome -Recurse -Force -ErrorAction SilentlyContinue } catch { }
        }
        $livePass = @($liveOut | Where-Object { $_ -match '^RESULT: PASS' }).Count
        if ($liveExit -ne 0 -or $livePass -eq 0) {
            $liveTail = (@($liveOut | Select-Object -Last 3) -join ' | ')
            [void]$worklogProblems.Add("blackpig-task-list.mjs 重启 live 核对白盒探针失败（node exit $liveExit）: $liveTail")
        }
    }

    # (h) 1.2.31：A/B/C 三隐患修复 + 名册只投一次 + 本地模型能力卡 + 非黑猪树隔离
    # A) file-guard：工具面有界重试后放行并通知协调者（不拒绝、不静默）；
    # B) 自拒/下游抛错退 uses + 墓碑清理；C) tree 判定缓存短 TTL/上限/精确清理 + restoreHidden fail-closed。
    $fgA = Join-Path $pkgDir 'blackpig-file-guard.mjs'
    if (Test-Path -LiteralPath $fgA -PathType Leaf) {
        $fgAText = Get-Content -LiteralPath $fgA -Raw -Encoding UTF8
        foreach ($needle in @(
            'const SCOPE_SURFACE_READ_ATTEMPTS = 3',
            'const TREE_VERDICT_CACHE_MAX = 1024',
            'const TREE_VERDICT_SOFT_TTL_MS = 15000',
            'function scopeToolReachable(agent, warn = () => {}, options = {})',
            'for (let attempt = 0; attempt < SCOPE_SURFACE_READ_ATTEMPTS; attempt += 1) {',
            'options?.onUnreadable?.()',
            'if (options?.selfHidden === true) {',
            'function refundScopeUse(bag, sessionId, useTicketId, declarationId)',
            'function pruneExhaustedScopeDeclarations(bag, sessionId)',
            'function clearTreeVerdictForSession(sessionId)',
            "const stable = cached.source === 'header' || cached.source === 'root'",
            'const restoreHidden = (agent) => {',
            'const SCOPE_SURFACE_NOTICE_COOLDOWN_MS = 60000',
            '[SCOPE-GUARD] 工具面不可读（重试后仍失败），scope 闸本次跳过放行；请提醒用户。',
            'if (hides.has(exec?.agent)) restoreHidden(exec?.agent)',
            'selfHidden: hides.has(exec?.agent)',
            'onUnreadable: () => notifySurfaceUnreadable(exec)',
            "declarationId: typeof decl.declarationId === 'string' ? decl.declarationId : decl.ticketId",
            'refundScopeUse(bag, consumed.sessionId, consumed.ticketId, consumed.declarationId)',
            'refundScopeUse(bag, entry.sessionId, entry.ticketId, entry.declarationId)',
            'pruneExhaustedScopeDeclarations(bag, entry.sessionId)',
            'clearTreeVerdictForSession(id)'
        )) {
            if (-not $fgAText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 缺 1.2.31 断言 $needle") }
        }
        if (-not $fgAText.Contains('SKIPPED for this call (the call is allowed) and the coordinator is notified.')) {
            [void]$worklogProblems.Add('blackpig-file-guard.mjs 缺 1.2.31 工具面不可读放行+通知文案')
        }
        foreach ($legacy in @(
            'so the declaration gate is SKIPPED for it.',
            "could not read this session's tool surface (the host's public getAll read"
        )) {
            if ($fgAText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-file-guard.mjs 仍含 1.2.31 已删旧文案: $legacy") }
        }
    }

    # 名册只投一次：新函数/哈希/表面可见判定/query 判定/去重记录清理。
    $rosterOncePath = Join-Path $pkgDir 'blackpig-roster.mjs'
    if (Test-Path -LiteralPath $rosterOncePath -PathType Leaf) {
        $rosterOnceText = Get-Content -LiteralPath $rosterOncePath -Raw -Encoding UTF8
        foreach ($needle in @(
            "const ROSTER_INDEX_SECTION_NAME = 'blackpig-roster-index'",
            'function rosterIndexHashOf(text)',
            'function rosterTextInValue(value, text, depth = 0)',
            'function rosterTextVisibleInSession(agent, text)',
            "if (nodes === undefined || nodes === null || typeof session?.eventAt !== 'function') return false",
            'section?.name === ROSTER_INDEX_SECTION_NAME && section?.text === text',
            'return visible',
            "if (event.type === 'user/message') {",
            'function rosterIndexDeliveryOf(agent, currentText, deliveredRecord)',
            "if (rosterTextVisibleInSession(agent, currentText)) return { decision: 'skip', record: previous }",
            'function rosterIndexVisibleForQuery(agent, currentText)',
            'export const __testRosterIndexDeliveryOf = rosterIndexDeliveryOf',
            'export const __testIsBlackpigTreeAgent = isBlackpigTreeAgent',
            'export const __testTreePresetOfAgent = treePresetOfAgent',
            'const rosterIndexDelivered = new Map()',
            'const rosterIndexDisposers = new Map()',
            'const disposeRosterIndex = (agent) => {',
            'rosterIndexDisposers.set(keyOfAgent, {',
            "if (!isBlackpigTreeAgent(ctx, agent)) return ''",
            "if (event.type === 'agent-preset/selected') {",
            'noteCommittedPreset(sid, selected)',
            'const COMMITTED_PRESET_BY_SESSION = new Map()',
            'rosterIndexDelivered.set(key, delivery.record)',
            'rosterIndexDelivered.delete(key)',
            "if (delivery.decision === 'skip') return ''",
            'const sender = exec?.agent ?? null',
            'rosterIndexDelivered.set(rosterIndexKeyOf(sender), { hash: rosterIndexHashOf(currentText), text: currentText })',
            'return rosterIndexVisibleForQuery(sender, cached)'
        )) {
            if (-not $rosterOnceText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-roster.mjs 缺 1.2.31 名册只投一次断言 $needle") }
        }
        foreach ($legacy in @(
            "return typeof cached === 'string' && cached !== ''",
            "storeRosterIndexText(exec.agent, String(roster?.message ?? ''))",
            'if (wantsRefresh && exec?.agent !== undefined && exec?.agent !== null) {',
            'function rosterEventIsRuntimeContextCleared(event)',
            'if (rosterEventIsRuntimeContextCleared(event)) {'
        )) {
            if ($rosterOnceText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-roster.mjs 仍含 1.2.31 已删名册投递旧实现: $legacy") }
        }
    }

    # 本地模型能力卡：新模块 + 导入 + 账本/回执相关 + 纯叶子（不写 runtime-context、不注册工具）。
    $capAssertPath = Join-Path $pkgDir 'blackpig-capabilities.mjs'
    if (-not (Test-Path -LiteralPath $capAssertPath -PathType Leaf)) {
        [void]$worklogProblems.Add('缺 blackpig-capabilities.mjs（本地模型能力卡）')
    } else {
        $capAssertText = Get-Content -LiteralPath $capAssertPath -Raw -Encoding UTF8
        foreach ($needle in @(
            "export const CAPABILITIES_FILE = 'blackpig-capabilities.json'",
            "export const CAPABILITY_BUCKETS = Object.freeze(['small', 'mid', 'large'])",
            'export function bucketOfTokenLimit(limit)',
            'export function outcomeOfStatus(status)',
            'export function capabilityFilePath()',
            'export function noteCapabilityDispatch({',
            'export function noteCapabilityIdentityUpdate({',
            'export function noteCapabilitySoftStop(childId)',
            'export function noteCapabilityBudgetAdd(childId)',
            'export function noteCapabilityStepStart(childId, at)',
            'export function noteCapabilityModelOutput(childId, outputTokens, at)',
            'export function settleCapability({',
            'export function capabilitySummaryOf(ledger,',
            'export function renderCapabilityLine(summary)',
            'export function capabilityLineFor({',
            'export function cleanupCapabilitySession(sessionId)',
            'export function readCapabilityLedger(file)',
            'export function pruneCapabilityLedger(ledger, now = Date.now())',
            'export function writeCapabilityLedger(ledger, file)',
            'delivered=report received, not quality-verified',
            '~/.dsh/blackpig-capabilities.json',
            # 1.2.36：绝对中位数（steps/calls/tok）+ priceScore/cost + 池摘要新格式。
            'if (!isCount(n) || n < 1)',
            'steps=n/a calls=n/a',
            'eff/step=n/a | burn=n/a',
            'export function capabilityPoolTagOf(ledger, { provider, model, priceScore, now = Date.now() } = {})',
            'export function capabilitySummaryOf(ledger, { provider, model, effort, bucket, priceScore, now = Date.now() } = {})',
            'function priceScoreValueOf(value)',
            'function costOf(tokMedian, priceScore)',
            'Math.round((tokMedian / 1000) * priceScore)',
            'return typeof value === ''number'' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : null',
            'if (summary.priceScore !== undefined && summary.priceScore !== null',
            'Number.isInteger(summary.priceScore) && summary.priceScore >= 0 && summary.priceScore <= 100',
            ' | price=${summary.priceScore}',
            'cost=${summary.cost}',
            'const tokText = formatTok(summary.tokMedian)',
            'tag.length <= 90',
            'elapsedMedianMs',
            'deadlineHits',
            'dur=${Math.round(summary.elapsedMedianMs / 60000)}m dl='
        )) {
            if (-not $capAssertText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-capabilities.mjs 缺 $needle") }
        }
        foreach ($banned in @('systemPrompt.context', 'ctx.on(', 'ctx.tools', 'fetch(', 'https://', 'http://', 'child_process', 'require(')) {
            if ($capAssertText.Contains($banned)) { [void]$worklogProblems.Add("blackpig-capabilities.mjs 不应含 $banned（纯本地账本旁路，不写 runtime-context/不注册工具）") }
        }
        if ($capAssertText.Contains('C:\Users\')) { [void]$worklogProblems.Add('blackpig-capabilities.mjs 硬编码了 C:\Users\ 路径') }
        foreach ($pair in @(
            @('blackpig-budget.mjs', "import { noteCapabilityModelOutput, noteCapabilitySoftStop, noteCapabilityStepStart } from './blackpig-capabilities.mjs'"),
            @('blackpig-budget.mjs', 'noteCapabilityModelOutput(childId, parts?.output ?? 0, Date.now())'),
            @('blackpig-budget.mjs', 'noteCapabilitySoftStop(String(record.childId'),
            @('blackpig-budget.mjs', 'noteCapabilityStepStart(childId, Date.now())'),
            @('blackpig-roster.mjs', "from './blackpig-capabilities.mjs'"),
            @('blackpig-roster.mjs', 'noteCapabilityDispatch({'),
            @('blackpig-roster.mjs', 'capabilityLineFor({'),
            @('blackpig-roster.mjs', 'capabilityPoolTagOf('),
            @('blackpig-roster.mjs', 'readCapabilityLedger()'),
            @('blackpig-roster.mjs', 'deadlineMs: resolvedDeadlineMs,'),
            @('blackpig-roster.mjs', 'cleanupCapabilitySession(id)'),
            @('blackpig-task-list.mjs', "import { outcomeOfStatus, settleCapability } from './blackpig-capabilities.mjs'"),
            @('blackpig-task-list.mjs', 'recordCapabilityOutcome({'),
            @('blackpig-task-list.mjs', 'settleCapability({'),
            @('subtalk.mjs', "import { noteCapabilityBudgetAdd, noteCapabilityIdentityUpdate } from './blackpig-capabilities.mjs'"),
            @('subtalk.mjs', 'noteCapabilityBudgetAdd(targetId)'),
            @('subtalk.mjs', 'noteCapabilityIdentityUpdate({')
        )) {
            $ip = Join-Path $pkgDir $pair[0]
            if (-not (Test-Path -LiteralPath $ip -PathType Leaf)) { continue }
            $it = Get-Content -LiteralPath $ip -Raw -Encoding UTF8
            if (-not $it.Contains($pair[1])) { [void]$worklogProblems.Add("$($pair[0]) 缺 1.2.31 能力卡接线断言 $($pair[1])") }
        }
    }

    # 非黑猪树隔离：四个模块各自带 tree 守卫（读不到 preset 一律当不是）。
    $treeGuard = @(
        @('blackpig-msg-ack.mjs', @(
            "const BLACKPIG_PRESET_IDS = new Set(['blackpigmodel', 'blackpig-worker'])",
            'function guardPresetOf(ctx, agent)',
            'function isBlackpigTreeAgent(ctx, agent)',
            'if (!isBlackpigTreeAgent(ctx, payload?.agent)) return',
            "if (!isBlackpigTreeAgent(ctx, agent)) return ''"
        )),
        @('blackpig-watchdog.mjs', @(
            "const BLACKPIG_TREE_PRESET_IDS = new Set(['blackpigmodel', 'blackpig-worker'])",
            'function treePresetOf(ctx, agent)',
            'function isBlackpigTreeAgent(ctx, agent)',
            'function isBlackpigTreeParent(ctx, parentId)',
            'function recordReceivable(ctx, warn, parentId, childId, stopReason, at)',
            'if (!isBlackpigTreeAgent(ctx, agent)) return',
            'if (!isBlackpigTreeParent(ctx, parentId)) return',
            'if (!isBlackpigTreeAgent(ctx, parent)) {',
            'if (!isBlackpigTreeAgent(ctx, agent)) continue'
        )),
        @('blackpig-worklog.mjs', @(
            "const BLACKPIG_PRESET_IDS = new Set(['blackpigmodel', 'blackpig-worker'])",
            'function guardPresetOfSession(ctx, session)',
            'function isBlackpigTreeSession(ctx, session, childId)',
            'if (dispatchTaskState().has(childId)) return true',
            'if (!isBlackpigTreeSession(ctx, session, childId)) return',
            'function handleSessionEvent(ctx, session, event, warn, state)',
            'handleSessionEvent(ctx, session, event, warn, state)'
        )),
        @('blackpig-roster.mjs', @(
            "const BLACKPIG_TREE_PRESET_IDS = new Set(['blackpigmodel', 'blackpig-worker'])",
            'function isBlackpigTreeAgent(ctx, agent, selfPreset = undefined)',
            'const worklogOwner = isBlackpigTreeAgent(ctx, payload?.agent) || dispatchCallersState().has(id)',
            'if (!dispatchCallersState().has(sessionId)) return',
            'disposeRosterIndex(agent)',
            '// 守卫失败：注销并清状态，切模式立即失效（不等 agent/disposed）。'
        ))
    )
    foreach ($entry in $treeGuard) {
        $tp = Join-Path $pkgDir $entry[0]
        if (-not (Test-Path -LiteralPath $tp -PathType Leaf)) { continue }
        $tt = Get-Content -LiteralPath $tp -Raw -Encoding UTF8
        foreach ($needle in $entry[1]) {
            if (-not $tt.Contains($needle)) { [void]$worklogProblems.Add("$($entry[0]) 缺 1.2.31 非黑猪树隔离断言 $needle") }
        }
    }
    foreach ($pair in @(
        @('blackpig-watchdog.mjs', 'recordReceivable(warn, parentId, childId, kind, at)'),
        @('blackpig-worklog.mjs', 'handleSessionEvent(session, event, warn, state)')
    )) {
        $tp2 = Join-Path $pkgDir $pair[0]
        if (Test-Path -LiteralPath $tp2 -PathType Leaf) {
            $tt2 = Get-Content -LiteralPath $tp2 -Raw -Encoding UTF8
            if ($tt2.Contains($pair[1])) { [void]$worklogProblems.Add("$($pair[0]) 仍含 1.2.31 已删的无守卫调用 $($pair[1])") }
        }
    }

    # 工具说明/回执文案：OUT 三选一、接力临时区、最后一跳回收、report_limit 自定。
    $tlOutPath = Join-Path $pkgDir 'blackpig-task-list.mjs'
    if (Test-Path -LiteralPath $tlOutPath -PathType Leaf) {
        $tlOutText = Get-Content -LiteralPath $tlOutPath -Raw -Encoding UTF8
        foreach ($needle in @(
            'the worker reads them, not you',
            'pick one before dispatch — action only (≤3 lines), conclusion only (≤report_limit.max_lines lines + evidence), or relay (write to a temp area it owns; report only the path + ≤5-line summary)',
            'On the last hop, have the temp files sent to the Recycle Bin and report whether recycled; formal artifacts go to the formal directory.',
            'set it per task — e.g. relay 5–10 lines/600–1000 chars (example only); the worker gets a REPORT LIMIT line in its task text.',
            'Lead RESULT; one line/item; evidence = key numbers/file:line only; no raw logs/dumps; details yours.'
        )) {
            if (-not $tlOutText.Contains($needle)) { [void]$worklogProblems.Add("blackpig-task-list.mjs 缺 1.2.31 工具说明/回执断言 $needle") }
        }
        foreach ($legacy in @(
            'brief` (three sections: `TASK:` what to do',
            'no raw logs/whole-file dumps; details stay with you.',
            'no stored deadline; still running, not stopped',
            'deadline passed; worker NOT stopped — its status is timeout.',
            'conclusion only (≤N lines + evidence)'
        )) {
            if ($tlOutText.Contains($legacy)) { [void]$worklogProblems.Add("blackpig-task-list.mjs 仍含 1.2.31 已删旧文案: $legacy") }
        }
    }

    # 1.2.31 提醒/沟通最短化：新文案必须命中，旧长文案不得回潮。
    $shortPairs = @(
        @('blackpig-budget.mjs', 'exhausted. Stop; no more tools; reply DONE or NEED +n: reason.', 'Stop work; no more tools'),
        @('blackpig-budget.mjs', 'stop; reply DONE or NEED +n: reason (no more tools).', 'Stop work; no more tools'),
        @('blackpig-budget.mjs', 'no DONE/NEED report in 60s — review, add budget, or decide.', 'no DONE/NEED report within 60s'),
        @('blackpig-budget.mjs', 'deliver what OUT requires now — ', 'Last 20% of this segment'),
        @('blackpig-budget.mjs', 'without budget_add you are hard-stopped at 100%; ', 'you will be hard-stopped at 100%;'),
        @('blackpig-budget.mjs', '(${rem} left). Pace; ', 'Pace the work;'),
        @('blackpig-msg-ack.mjs', 'unclaimed >${minutes} min.', 'unclaimed for over ${minutes} min.'),
        @('blackpig-msg-ack.mjs', 'state: runtime-context snapshot or blackpig_query({near:"*"}).', 'state is in the runtime-context snapshot, or blackpig_query'),
        @('blackpig-msg-ack.mjs', '(more unclaimed)', '(more unclaimed, not listed)'),
        @('blackpig-msg-ack.mjs', 'unclaimed = target has not started; "alert" = overdue', 'target has not started on your message'),
        @('blackpig-ctx-reminder.mjs', '[CONTEXT-STATE] Context compacted / nearly full — memory may be unreliable; ', 'Context was compacted'),
        @('blackpig-coverage-gate.mjs', 'call blackpig_requirement (new user request), blackpig_start_task (new task), or blackpig_progress_update (continuing) first.', 'call blackpig_start_task (new) or blackpig_progress_update (continuing) first.')
        @('blackpig-roster.mjs', 'you cannot edit those files yourself; stay quiet', 'Tell the user what you dispatched')
        @('blackpig-task-list.mjs', 'soft limit: at 100% the next tool call is blocked (never interrupts/truncates; alert after 60s).', 'soft limit, never auto-stops.')
        @('subtalk.mjs', 'exactly as the `blackpig_start_task` `brief` field schema defines them', 'OUT:` action only / conclusion only / relay (as in blackpig_start_task)')
        @('blackpig-task-list.mjs', 'Missing sections → `brief-not-structured`; unparsable INPUT → `input-paths-unparseable`; both errors include a copyable template.', 'OUT:` action only / conclusion only / relay (as in blackpig_start_task)')
    )
    foreach ($row in $shortPairs) {
        $rp = Join-Path $pkgDir $row[0]
        if (-not (Test-Path -LiteralPath $rp -PathType Leaf)) { continue }
        $rt = Get-Content -LiteralPath $rp -Raw -Encoding UTF8
        if (-not $rt.Contains($row[1])) { [void]$worklogProblems.Add("$($row[0]) 缺 1.2.31 短文案断言 $($row[1])") }
        if ($rt.Contains($row[2])) { [void]$worklogProblems.Add("$($row[0]) 仍含 1.2.31 已删旧文案 $($row[2])") }
    }

    # 1.2.31 能力卡 + 名册只投一次 白色盒探针（纯模块；临时账本在 %TEMP% 下，跑完删除）。
    $capProbe = @'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [capPath, rosterPath] = process.argv.slice(2)
const cap = await import(pathToFileURL(capPath).href)
const roster = await import(pathToFileURL(rosterPath).href)
let checks = 0
const ok = (cond, label) => { assert.ok(cond, label); checks += 1 }
ok(cap.bucketOfTokenLimit(50000) === 'small', 'bucket small')
ok(cap.bucketOfTokenLimit(80000) === 'mid', 'bucket mid low')
ok(cap.bucketOfTokenLimit(160000) === 'mid', 'bucket mid high')
ok(cap.bucketOfTokenLimit(160001) === 'large', 'bucket large')
ok(cap.bucketOfTokenLimit(0) === '', 'bucket invalid')
ok(cap.outcomeOfStatus('reported') === 'delivered', 'status reported->delivered')
ok(cap.outcomeOfStatus('timeout') === 'timeout', 'status timeout passes through')
ok(cap.outcomeOfStatus('nope') === '', 'status unknown')
const dir = mkdtempSync(join(tmpdir(), 'bp-cap-'))
const file = join(dir, 'ledger.json')
try {
  for (let i = 1; i <= 3; i += 1) {
    cap.noteCapabilityDispatch({ childId: 'c1', sessionId: 's1', taskId: 'q' + i, roundId: 'r' + i, provider: 'p', model: 'm', effort: 'high', tokenLimit: 100000 })
    const res = cap.settleCapability({ childId: 'c1', roundId: 'r' + i, taskId: 'q' + i, outcome: 'reported', reportFormat: 'report format: ok (RESULT/EVIDENCE/FILES; evidence=verifiable)', at: 1000 * i, file, stats: { budgetLimit: 100000, steps: 4, toolCalls: 6, modelCalls: 5, tokens: { input: 100, cacheRead: 1000, cacheWrite: 10, output: 20, effective: 150 } } })
    ok(res.ok === true, 'settle ok r' + i)
  }
  let ledger = cap.readCapabilityLedger(file)
  ok(ledger.samples.length === 3, 'ledger has 3 samples')
  ok(ledger.samples.every((s) => s.outcome === 'delivered' && s.reportFormat === 'ok' && s.tokens.effective === 150), 'sample fields')
  cap.settleCapability({ childId: 'c1', roundId: 'r1', taskId: 'q1', outcome: 'reported', at: 9000, file, stats: { budgetLimit: 100000, steps: 5, toolCalls: 0, modelCalls: 0, tokens: { effective: 160 } } })
  ledger = cap.readCapabilityLedger(file)
  ok(ledger.samples.length === 3, 'same key overwrites')
  ok(ledger.samples.find((s) => s.key === 'c1|r1').tokens.effective === 160, 'overwritten sample updated')
  writeFileSync(file, '{not json', 'utf8')
  ok(cap.readCapabilityLedger(file).samples.length === 0, 'bad ledger -> empty')
  const now = Date.now()
  const oldSample = { key: 'old', at: now - 91 * 86400000, provider: 'p', model: 'm', effort: '', bucket: 'mid', outcome: 'delivered', tokens: {}, speed: {} }
  const many = []
  for (let i = 0; i < 70; i += 1) many.push({ key: 'k' + i, at: now, provider: 'p', model: 'm' + i, effort: '', bucket: 'mid', outcome: 'delivered', tokens: {}, speed: {} })
  const pruned = cap.pruneCapabilityLedger({ samples: [oldSample, ...many] }, now)
  ok(pruned.samples.every((s) => s.at >= now - 90 * 86400000), 'prune drops >90d')
  ok(new Set(pruned.samples.map((s) => s.provider + '|' + s.model)).size <= 64, 'prune caps 64 identities')
  for (let i = 1; i <= 3; i += 1) cap.noteCapabilityDispatch({ childId: 'c2', sessionId: 's1', taskId: 'q' + i, roundId: 'r' + i, provider: 'p', model: 'm', effort: 'high', tokenLimit: 100000 })
  for (let i = 1; i <= 3; i += 1) cap.settleCapability({ childId: 'c2', roundId: 'r' + i, taskId: 'q' + i, outcome: 'reported', at: now + i, file, stats: { budgetLimit: 100000, steps: 4, toolCalls: 4, modelCalls: 4, tokens: { effective: 100 } } })
  const summary = cap.capabilitySummaryOf(cap.readCapabilityLedger(file), { provider: 'p', model: 'm', effort: 'high', bucket: 'mid', now: now + 10 })
  ok(summary !== null && summary.n === 3 && summary.counts.delivered === 3 && summary.stepsMedian === 4 && summary.callsMedian === 8 && summary.tokMedian === 100, 'summary of 3 delivered (absolute medians)')
  const rendered = cap.renderCapabilityLine(summary)
  ok(rendered.ok === true && rendered.line.startsWith('[cap] p/m/high | bucket=mid | n=3'), 'render line ok')
  ok(cap.renderCapabilityLine({ ...summary, counts: { ...summary.counts, delivered: 2 } }).ok === false, 'render self-check rejects count mismatch')
  const line1 = cap.capabilityLineFor({ sessionId: 's1', provider: 'p', model: 'm', effort: 'high', bucket: 'mid', now: now + 10, file })
  ok(line1 === rendered.line, 'capabilityLineFor first returns line')
  ok(cap.capabilityLineFor({ sessionId: 's1', provider: 'p', model: 'm', effort: 'high', bucket: 'mid', now: now + 10, file }) === '', 'same session/identity only once')
  cap.cleanupCapabilitySession('s1')
  ok(cap.capabilityLineFor({ sessionId: 's1', provider: 'p', model: 'm', effort: 'high', bucket: 'mid', now: now + 10, file }) === rendered.line, 'after session cleanup line returns again')
  // 1.2.32 能力账本补测（q62）：样本保留 / TTL / 上限 / 渲染自检 / 同 bucket 全局基线。
  const DAY = 86400000
  const fileA = join(dir, 'ledger-a.json')
  for (let i = 1; i <= 3; i += 1) {
    cap.noteCapabilityDispatch({ childId: 'old1', sessionId: 's-old-a', taskId: 'q' + i, roundId: 'r' + i, provider: 'p', model: 'oldmodel', effort: 'high', tokenLimit: 100000 })
    cap.settleCapability({ childId: 'old1', roundId: 'r' + i, taskId: 'q' + i, outcome: 'reported', at: now - 5000 + i, file: fileA, stats: { budgetLimit: 100000, steps: 4, toolCalls: 6, modelCalls: 5, tokens: { effective: 150 } } })
  }
  const missingLine = cap.capabilityLineFor({ sessionId: 's-new-a', provider: 'p', model: 'newmodel', effort: 'high', bucket: 'mid', now: now + 10, file: fileA })
  ok(missingLine === '' && !missingLine.includes('oldmodel'), 'a: new model gets empty line, no oldmodel leak')
  const oldLine = cap.capabilityLineFor({ sessionId: 's-old-a', provider: 'p', model: 'oldmodel', effort: 'high', bucket: 'mid', now: now + 10, file: fileA })
  ok(oldLine.startsWith('[cap] p/oldmodel/high | bucket=mid | n=3'), 'a: oldmodel same identity renders line')
  for (let i = 1; i <= 3; i += 1) {
    cap.noteCapabilityDispatch({ childId: 'other1', sessionId: 's-other-a', taskId: 'q' + i, roundId: 'r' + i, provider: 'p', model: 'newmodel', effort: 'high', tokenLimit: 100000 })
    cap.settleCapability({ childId: 'other1', roundId: 'r' + i, taskId: 'q' + i, outcome: 'reported', at: now + 100 + i, file: fileA, stats: { budgetLimit: 100000, steps: 4, toolCalls: 6, modelCalls: 5, tokens: { effective: 150 } } })
  }
  const ledgerAB = cap.readCapabilityLedger(fileA)
  ok(ledgerAB.samples.filter((s) => s.provider === 'p' && s.model === 'oldmodel' && s.effort === 'high').length === 3, 'b: oldmodel samples kept after settling another model')
  ok(ledgerAB.samples.filter((s) => s.provider === 'p' && s.model === 'newmodel' && s.effort === 'high').length === 3, 'b: other model samples written')
  const ttlLedger = { samples: [{ key: 'stale1', at: now, provider: 'p', model: 'm', effort: '', bucket: 'mid', outcome: 'delivered', tokens: {}, speed: {} }] }
  ok(cap.pruneCapabilityLedger(ttlLedger, now + 91 * DAY).samples.length === 0, 'c: prune drops all samples 91d later')
  const boundary = { samples: [
    { key: 'edge-old', at: now - 90 * DAY - 1, provider: 'p', model: 'm', effort: '', bucket: 'mid', outcome: 'delivered', tokens: {}, speed: {} },
    { key: 'edge-new', at: now - 90 * DAY, provider: 'p', model: 'm', effort: '', bucket: 'mid', outcome: 'delivered', tokens: {}, speed: {} },
  ] }
  const boundaryPruned = cap.pruneCapabilityLedger(boundary, now)
  ok(boundaryPruned.samples.length === 1 && boundaryPruned.samples[0].key === 'edge-new', 'c: prune TTL keeps exact 90d boundary')
  const identSamples = []
  for (let i = 0; i < 65; i += 1) identSamples.push({ key: 'id' + i, at: now - i, provider: 'p', model: 'id' + i, effort: '', bucket: 'mid', outcome: 'delivered', tokens: {}, speed: {} })
  const identPruned = cap.pruneCapabilityLedger({ samples: identSamples }, now)
  ok(identPruned.samples.length === 64 && identPruned.samples.every((s) => s.model !== 'id64'), 'c: prune keeps newest 64 of 65 identities')
  const manySamples = []
  for (let i = 0; i < 4100; i += 1) manySamples.push({ key: 'k' + i, at: now - i, provider: 'p', model: 'm', effort: '', bucket: 'mid', outcome: 'delivered', tokens: {}, speed: {} })
  const manyPruned = cap.pruneCapabilityLedger({ samples: manySamples }, now)
  ok(manyPruned.samples.length === 4096 && manyPruned.samples.every((s) => s.key !== 'k4096' && s.key !== 'k4099'), 'c: prune caps samples at 4096 newest')
  const goodN2 = cap.renderCapabilityLine({ ...summary, n: 2, deliveredPct: 100, counts: { 'delivered': 2, 'empty-report': 0, timeout: 0, failed: 0, 'read-error': 0 } })
  ok(goodN2.ok === true && goodN2.line.includes(' | n=2 |'), 'd: render accepts n=2 (n≥1 shown)')
  const badN0 = cap.renderCapabilityLine({ ...summary, n: 0, deliveredPct: 0, counts: { 'delivered': 0, 'empty-report': 0, timeout: 0, failed: 0, 'read-error': 0 } })
  ok(badN0.ok === false && badN0.error === 'n<1', 'd: render rejects n=0')
  const badSum = cap.renderCapabilityLine({ ...summary, counts: { ...summary.counts, delivered: 2 } })
  ok(badSum.ok === false && badSum.error === 'outcome counts sum != n', 'd: render rejects counts sum != n')
  const fileB = join(dir, 'ledger-b.json')
  for (let i = 1; i <= 2; i += 1) {
    cap.noteCapabilityDispatch({ childId: 'short1', sessionId: 's-short', taskId: 'q' + i, roundId: 'r' + i, provider: 'p', model: 'shortmodel', effort: 'high', tokenLimit: 100000 })
    cap.settleCapability({ childId: 'short1', roundId: 'r' + i, taskId: 'q' + i, outcome: 'reported', at: now + 200 + i, file: fileB, stats: { budgetLimit: 100000, steps: 4, toolCalls: 6, modelCalls: 5, tokens: { effective: 150 } } })
  }
  const shortWarns = []
  const shortLine = cap.capabilityLineFor({ sessionId: 's-short-b', provider: 'p', model: 'shortmodel', effort: 'high', bucket: 'mid', now: now + 300, file: fileB, warn: (m) => shortWarns.push(String(m)) })
  ok(shortLine.startsWith('[cap] p/shortmodel/high | bucket=mid | n=2'), 'd: capabilityLineFor shows n=2 line')
  ok(shortWarns.length === 0, 'd: n=2 line has no self-check warn')
  ok(cap.capabilityLineFor({ sessionId: 's-short-b', provider: 'p', model: 'nomodel', effort: 'high', bucket: 'mid', now: now + 300, file: fileB }) === '', 'd: model without samples hides line')
  const mkS = (model, i, steps) => ({ key: model + '|' + i, at: now - 2000 + i, provider: 'p', model, effort: '', bucket: 'mid', outcome: 'delivered', steps, toolCalls: 0, modelCalls: steps, tokens: { effective: 100 }, budgetLimit: 100000, speed: {}, softStop: 0, budgetAdds: 0 })
  const eLedger = { samples: [
    mkS('mA', 1, 2), mkS('mA', 2, 4), mkS('mA', 3, 6),
    mkS('mB', 1, 10), mkS('mB', 2, 20), mkS('mB', 3, 30),
    mkS('mC', 1, 100), mkS('mC', 2, 100), mkS('mC', 3, 100),
  ] }
  const sumA = cap.capabilitySummaryOf(eLedger, { provider: 'p', model: 'mA', effort: '', bucket: 'mid', now: now + 10 })
  const sumB = cap.capabilitySummaryOf(eLedger, { provider: 'p', model: 'mB', effort: '', bucket: 'mid', now: now + 10 })
  ok(sumA !== null && sumA.n === 3 && sumA.counts.delivered === 3 && sumA.counts['empty-report'] === 0, 'e: model A n/counts')
  ok(sumB !== null && sumB.n === 3 && sumB.counts.delivered === 3, 'e: model B n/counts')
  ok(sumA !== null && sumA.stepsMedian === 4 && sumA.callsMedian === 4 && sumA.tokMedian === 100, 'e: model A absolute medians (no cross-model ratio)')
  ok(sumB !== null && sumB.stepsMedian === 20 && sumB.callsMedian === 20, 'e: model B absolute medians (no cross-model ratio)')
  // 1.2.35 能力卡：纯失败组 / bucket 去重 / 耗时与 deadline / 池摘要 / 旧样本兼容。
  const fileC = join(dir, 'ledger-c.json')
  for (let i = 1; i <= 3; i += 1) {
    cap.noteCapabilityDispatch({ childId: 'fail1', sessionId: 's-fail', taskId: 'q' + i, roundId: 'r' + i, provider: 'p', model: 'failmodel', effort: 'high', tokenLimit: 100000, dispatchedAt: now - 600000 + i * 1000, deadlineMs: 120000 })
    const settledFail = cap.settleCapability({ childId: 'fail1', roundId: 'r' + i, taskId: 'q' + i, outcome: i === 1 ? 'timeout' : (i === 2 ? 'failed' : 'empty-report'), at: now - 600000 + i * 1000 + (i === 1 ? 180000 : 60000), file: fileC, stats: { budgetLimit: 100000 } })
    ok(settledFail.ok === true, 'f: pure-failure settle ok r' + i)
  }
  const failSummary = cap.capabilitySummaryOf(cap.readCapabilityLedger(fileC), { provider: 'p', model: 'failmodel', effort: 'high', bucket: 'mid', now: now + 10 })
  ok(failSummary !== null && failSummary.n === 3 && failSummary.counts.delivered === 0 && failSummary.deliveredPct === 0, 'f: pure-failure summary n/delivered')
  ok(failSummary.counts.timeout === 1 && failSummary.counts.failed === 1 && failSummary.counts['empty-report'] === 1, 'f: pure-failure outcome counts')
  ok(failSummary.stepsMedian === null && failSummary.callsMedian === null && failSummary.tokMedian === null && failSummary.burn === null && failSummary.effPerStep === null, 'f: pure-failure uncomputable fields null')
  ok(failSummary.elapsedMedianMs === 60000 && failSummary.deadlineHits === 1, 'f: elapsed median + deadline hit count')
  ok(cap.readCapabilityLedger(fileC).samples.every((s) => s.deadlineMs === 120000 && s.elapsed > 0), 'f: sample deadlineMs/elapsed recorded')
  const failLine = cap.renderCapabilityLine(failSummary)
  ok(failLine.ok === true && failLine.line.includes(' | n=3 | delivered=0%') && failLine.line.includes('timeout=1 failed=1 read-error=0'), 'f: pure-failure line renders n/delivered/counts')
  ok(failLine.line.includes('steps=n/a calls=n/a | eff/step=n/a | burn=n/a') && failLine.line.includes('dur=1m dl=1'), 'f: pure-failure n/a + dur/dl')
  ok(cap.capabilityLineFor({ sessionId: 's-fail', provider: 'p', model: 'failmodel', effort: 'high', bucket: 'mid', now: now + 10, file: fileC }) === failLine.line, 'f: capabilityLineFor shows pure-failure group')
  const fileD = join(dir, 'ledger-d.json')
  for (let i = 1; i <= 3; i += 1) {
    cap.noteCapabilityDispatch({ childId: 'bk1', sessionId: 's-bk', taskId: 'q' + i, roundId: 'r' + i, provider: 'p', model: 'bucketmodel', effort: 'high', tokenLimit: 100000, dispatchedAt: now - 5000, deadlineMs: 60000 })
    cap.settleCapability({ childId: 'bk1', roundId: 'r' + i, taskId: 'q' + i, outcome: 'reported', at: now - 5000 + 60000 * i, file: fileD, stats: { budgetLimit: 100000, steps: 4, toolCalls: 4, modelCalls: 4, tokens: { effective: 1000 } } })
  }
  cap.noteCapabilityDispatch({ childId: 'bk2', sessionId: 's-bk', taskId: 'q9', roundId: 'r9', provider: 'p', model: 'bucketmodel', effort: 'high', tokenLimit: 500000, dispatchedAt: now - 5000, deadlineMs: 60000 })
  cap.settleCapability({ childId: 'bk2', roundId: 'r9', taskId: 'q9', outcome: 'reported', at: now + 55000, file: fileD, stats: { budgetLimit: 500000, steps: 4, toolCalls: 4, modelCalls: 4, tokens: { effective: 1000 } } })
  const bkMid = cap.capabilityLineFor({ sessionId: 's-bk', provider: 'p', model: 'bucketmodel', effort: 'high', bucket: 'mid', now: now + 60000, file: fileD })
  const bkLarge = cap.capabilityLineFor({ sessionId: 's-bk', provider: 'p', model: 'bucketmodel', effort: 'high', bucket: 'large', now: now + 60000, file: fileD })
  const bkMidAgain = cap.capabilityLineFor({ sessionId: 's-bk', provider: 'p', model: 'bucketmodel', effort: 'high', bucket: 'mid', now: now + 60000, file: fileD })
  ok(bkMid.startsWith('[cap] p/bucketmodel/high | bucket=mid') && bkLarge.startsWith('[cap] p/bucketmodel/high | bucket=large'), 'g: same identity different buckets each shown')
  ok(bkMidAgain === '', 'g: same identity same bucket deduped')
  const legacySummary = cap.capabilitySummaryOf({ samples: [{ key: 'legacy', at: now, provider: 'p', model: 'legacy', effort: '', bucket: 'mid', outcome: 'delivered', steps: 4, toolCalls: 4, modelCalls: 4, tokens: { effective: 100 }, budgetLimit: 100000, speed: {} }] }, { provider: 'p', model: 'legacy', effort: '', bucket: 'mid', now: now + 10 })
  ok(legacySummary !== null && legacySummary.n === 1 && legacySummary.deadlineHits === 0 && legacySummary.elapsedMedianMs === null, 'h: legacy sample without deadlineMs aggregates safely')
  ok(cap.renderCapabilityLine(legacySummary).ok === true, 'h: legacy sample renders')
  const poolLedger = cap.readCapabilityLedger(fileD)
  const poolTag = cap.capabilityPoolTagOf(poolLedger, { provider: 'p', model: 'bucketmodel', now: now + 60000 })
  ok(poolTag === '[cap mid n=3 del=100% tok=1k]' && !poolTag.includes('burn=') && poolTag.length <= 90, 'i: pool tag picks bucket with most samples (mid n=3)')
  ok(cap.capabilityPoolTagOf(poolLedger, { provider: 'p', model: 'onlytwo', now: now + 60000 }) === '', 'i: pool tag empty without a ≥3-sample bucket')
  ok(cap.capabilityPoolTagOf(cap.readCapabilityLedger(fileC), { provider: 'p', model: 'failmodel', now: now + 10 }) === '[cap mid n=3 del=0%]', 'i: pool tag omits tok/cost when nothing delivered')
  // 1.2.36: priceScore (0-100, 0=free/no cost) + cost = tok/1000*price; tok formatting; missing fields omitted.
  ok(cap.capabilityPoolTagOf(poolLedger, { provider: 'p', model: 'bucketmodel', priceScore: 20, now: now + 60000 }) === '[cap mid n=3 del=100% tok=1k price=20 cost=20]', 'j: pool tag price+cost')
  ok(cap.capabilityPoolTagOf(cap.readCapabilityLedger(fileC), { provider: 'p', model: 'failmodel', priceScore: 20, now: now + 10 }) === '[cap mid n=3 del=0% price=20]', 'j: pool tag del=0 omits tok/cost but keeps price')
  const mkTok = (model, i, tok) => ({ key: model + '|' + i, at: now - 3000 + i, provider: 'p', model, effort: '', bucket: 'mid', outcome: 'delivered', steps: 4, toolCalls: 3, modelCalls: 4, tokens: { effective: tok }, budgetLimit: 100000, speed: { outputTokens: 1200, ms: 10000 }, softStop: 0, budgetAdds: 0 })
  const priceLedger = { samples: [mkTok('mP', 1, 42000), mkTok('mP', 2, 42000), mkTok('mP', 3, 42000)] }
  const priceTag = cap.capabilityPoolTagOf(priceLedger, { provider: 'p', model: 'mP', priceScore: 20, now: now + 10 })
  ok(priceTag === '[cap mid n=3 del=100% tok=42k price=20 cost=840 speed=120]', 'j: pool tag full format ' + priceTag)
  const priceSummary = cap.capabilitySummaryOf(priceLedger, { provider: 'p', model: 'mP', effort: '', bucket: 'mid', priceScore: 20, now: now + 10 })
  const priceLine = cap.renderCapabilityLine(priceSummary)
  ok(priceLine.ok === true && priceLine.line.includes('| steps=4 calls=7 | tok=42k | price=20 | cost=840 | eff/step='), 'j: cap line order steps/calls/tok/price/cost')
  ok(priceSummary.cost === 840 && priceSummary.priceScore === 20 && priceSummary.stepsMedian === 4 && priceSummary.callsMedian === 7, 'j: cost/priceScore/steps/calls')
  const noPriceSummary = cap.capabilitySummaryOf(priceLedger, { provider: 'p', model: 'mP', effort: '', bucket: 'mid', now: now + 10 })
  const noPriceLine = cap.renderCapabilityLine(noPriceSummary)
  ok(noPriceSummary.priceScore === null && noPriceSummary.cost === null && noPriceLine.ok === true && !noPriceLine.line.includes('price=') && !noPriceLine.line.includes('cost='), 'j: blank price omits price/cost (never 0)')
  const zeroSummary = cap.capabilitySummaryOf(priceLedger, { provider: 'p', model: 'mP', effort: '', bucket: 'mid', priceScore: 0, now: now + 10 })
  ok(zeroSummary.priceScore === 0 && zeroSummary.cost === 0, 'j: priceScore 0 is a real value with cost 0')
  const zeroLine = cap.renderCapabilityLine(zeroSummary)
  ok(zeroLine.ok === true && zeroLine.line.includes('| tok=42k | price=0 | cost=0 |'), 'j: priceScore 0 renders price=0 and cost=0, not omitted')
  ok(cap.capabilityPoolTagOf(priceLedger, { provider: 'p', model: 'mP', priceScore: 0, now: now + 10 }) === '[cap mid n=3 del=100% tok=42k price=0 cost=0 speed=120]', 'j: pool tag keeps price=0 cost=0')
  ok(cap.capabilityPoolTagOf(cap.readCapabilityLedger(fileC), { provider: 'p', model: 'failmodel', priceScore: 0, now: now + 10 }) === '[cap mid n=3 del=0% price=0]', 'j: pool tag del=0 keeps price=0 and omits cost')
  for (const badPrice of [101, -1, 1.5, '20', null]) {
    const s = cap.capabilitySummaryOf(priceLedger, { provider: 'p', model: 'mP', effort: '', bucket: 'mid', priceScore: badPrice, now: now + 10 })
    ok(s.priceScore === null && s.cost === null, 'j: invalid priceScore ignored ' + String(badPrice))
  }
  ok(cap.renderCapabilityLine({ ...priceSummary, priceScore: -1 }).ok === false && cap.renderCapabilityLine({ ...priceSummary, priceScore: 101 }).ok === false && cap.renderCapabilityLine({ ...priceSummary, cost: -1 }).ok === false, 'j: render self-check rejects bad price/cost')
  ok(cap.capabilityPoolTagOf(priceLedger, { provider: 'p', model: 'mP', priceScore: 101, now: now + 10 }) === '[cap mid n=3 del=100% tok=42k speed=120]', 'j: invalid priceScore omitted from pool tag')
  const oldOnly = { samples: [{ key: 'anc', at: now, provider: 'p', model: 'anc', effort: '', bucket: 'mid', outcome: 'delivered', budgetLimit: 100000, speed: {} }] }
  const ancSummary = cap.capabilitySummaryOf(oldOnly, { provider: 'p', model: 'anc', effort: '', bucket: 'mid', now: now + 10 })
  ok(ancSummary !== null && ancSummary.stepsMedian === null && ancSummary.callsMedian === null && ancSummary.tokMedian === null, 'k: old sample without steps/calls/tokens aggregates to null (not 0)')
  const ancLine = cap.renderCapabilityLine(ancSummary)
  ok(ancLine.ok === true && !ancLine.line.includes('steps=') && !ancLine.line.includes('tok='), 'k: old sample omits missing fields')
  ok(cap.capabilityPoolTagOf(oldOnly, { provider: 'p', model: 'anc', now: now + 10 }) === '', 'k: old sample cannot form pool tag below n>=3')
  ok(cap.capabilityPoolTagOf({ samples: Array.from({ length: 3 }, (_, i) => ({ key: 'anc|' + i, at: now, provider: 'p', model: 'anc', effort: '', bucket: 'mid', outcome: 'delivered', budgetLimit: 100000, speed: {} })) }, { provider: 'p', model: 'anc', now: now + 10 }) === '[cap mid n=3 del=100%]', 'k: pool tag omits tok/cost/speed for old samples')
  const delivery = roster.__testRosterIndexDeliveryOf
  const visible = roster.__testRosterIndexVisibleForQuery
  const mk = (events) => ({ session: { surface: { nodes: events.map((_, i) => i + 1) }, eventAt: (seq) => events[seq - 1] } })
  const runtimeEvent = { type: 'user/message', data: { source: { kind: 'runtime-context', sections: [{ name: 'blackpig-roster-index', text: 'ROSTER-TEXT' }] } } }
  const first = delivery(mk([]), 'ROSTER-TEXT', null)
  ok(first.decision === 'full' && first.record.text === 'ROSTER-TEXT' && typeof first.record.hash === 'string' && first.record.hash.length === 40, 'first roster delivery full')
  ok(delivery(mk([runtimeEvent]), 'ROSTER-TEXT', first.record).decision === 'skip', 'same hash + visible -> skip')
  ok(delivery(mk([{ type: 'user/message', data: { text: 'other' } }]), 'ROSTER-TEXT', first.record).decision === 'full', 'same hash but not visible -> full')
  ok(delivery(mk([runtimeEvent]), 'ROSTER-TEXT-2', first.record).decision === 'full', 'changed hash -> full')
  ok(delivery(mk([runtimeEvent]), '', first.record).decision === 'none', 'empty text -> none')
  ok(visible(mk([runtimeEvent]), 'ROSTER-TEXT') === true, 'query visible true')
  ok(visible(mk([]), 'ROSTER-TEXT') === false, 'query visible false')
  // T1/T5：CLEARED 空快照不把仍在 surface 的名册判成不可见；连续多轮 CLEARED 不重复投。
  const clearedEvent = { type: 'user/message', data: { source: { kind: 'runtime-context', form: 'snapshot', sections: [] } } }
  ok(delivery(mk([runtimeEvent, clearedEvent]), 'ROSTER-TEXT', first.record).decision === 'skip', 'T1 same hash + roster then CLEARED -> skip')
  ok(delivery(mk([clearedEvent]), 'ROSTER-TEXT', first.record).decision === 'full', 'T1 same hash + no roster -> full')
  ok(delivery(mk([runtimeEvent, clearedEvent]), 'ROSTER-TEXT-2', first.record).decision === 'full', 'T1 changed hash + CLEARED -> full')
  ok(visible(mk([runtimeEvent, clearedEvent, clearedEvent, clearedEvent]), 'ROSTER-TEXT') === true, 'T5 multi-round CLEARED keeps roster visible')
  ok(delivery(mk([runtimeEvent, clearedEvent, clearedEvent, clearedEvent]), 'ROSTER-TEXT', first.record).decision === 'skip', 'T5 multi-round CLEARED -> skip')
  // T2/T4：树判定——投影服务可用返回非黑猪 id 时禁止回落 header；黑猪子会话仍算黑猪树。
  const treeAgent = (id, headerPreset, parentId) => ({
    id,
    session: { id, header: { id, agentPreset: headerPreset, ...(parentId ? { parentSession: parentId } : {}) }, surface: { nodes: [] }, eventAt: () => null },
  })
  const treeCtx = (presetForSession) => ({
    get(name) {
      if (name === 'agentPresets') return presetForSession === undefined ? undefined : { presetForSession }
      if (name === 'agents') return { get: () => undefined, list: () => [] }
      return undefined
    },
    reflect: { get: () => undefined },
  })
  const t2Agent = treeAgent('t2', 'blackpigmodel')
  ok(roster.__testTreePresetOfAgent(treeCtx(() => 'chat'), t2Agent) === 'chat', 'T2 projection chat wins over header blackpigmodel')
  ok(roster.__testIsBlackpigTreeAgent(treeCtx(() => 'chat'), t2Agent) === false, 'T2 header blackpigmodel + projection chat -> no injection')
  ok(roster.__testIsBlackpigTreeAgent(treeCtx(() => 'blackpig-worker'), treeAgent('t4c', 'blackpig-worker')) === true, 'T4 blackpig-worker child still injected')
  ok(roster.__testIsBlackpigTreeAgent(treeCtx(() => 'standard'), treeAgent('t4o', 'standard')) === false, 'T4 unrelated standard session not injected')
  ok(roster.__testTreePresetOfAgent(treeCtx(undefined), treeAgent('t4n', 'chat')) === 'chat' && roster.__testIsBlackpigTreeAgent(treeCtx(undefined), treeAgent('t4n', 'chat')) === false, 'T4 agentPresets missing + header chat -> no injection')
  // T2/T3：假 ctx 驱动 apply——黑猪安装→text() 可用；投影切 chat 后 text()=''；事件切 chat 触发 disposer；切回可重装。
  const mkScope = () => {
    const s = { defs: [], disposed: 0, systemPrompt: { context(def) { s.defs.push(def) } }, inject(_deps, cb) { cb(s); return { dispose() { s.disposed += 1 } } } }
    return s
  }
  const mkAgent = (id, headerPreset, scope) => ({ id, session: { id, header: { id, agentPreset: headerPreset }, surface: { nodes: [] }, eventAt: () => null }, ctx: scope })
  const applyCtx = (agents, selected, withPresets = true) => {
    const handlers = new Map()
    const ctx = {
      get(name) {
        if (name === 'agents') return { list: () => agents, get: (id) => agents.find((a) => a.session.id === id) }
        if (name === 'agentPresets') return withPresets ? { presetForSession: (session) => selected.get(session.id) ?? null } : undefined
        if (name === 'tools') return { register() {}, getAll: () => [] }
        return undefined
      },
      reflect: { get: (name) => (name === 'agents' ? { list: () => agents, get: (id) => agents.find((a) => a.session.id === id) } : undefined) },
      on(name, fn) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(fn) },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      tools: { register() {} },
      effect() {},
    }
    roster.apply(ctx, {})
    return handlers
  }
  const t3Scope = mkScope()
  const t3Agent = mkAgent('t3', 'blackpigmodel', t3Scope)
  const t3Sel = new Map([['t3', 'blackpigmodel']])
  const t3Handlers = applyCtx([t3Agent], t3Sel)
  ok(t3Scope.defs.length === 1 && t3Scope.defs[0].name === 'blackpig-roster-index', 'T3 blackpig agent installs roster index')
  const t3Text = t3Scope.defs[0].text
  t3Sel.set('t3', 'chat')
  ok(t3Text() === '', 'T3 projection switched to chat -> text() empty')
  const t3OnEvent = (t3Handlers.get('session/event') ?? [])[0]
  ok(typeof t3OnEvent === 'function', 'T3 session/event handler registered')
  t3OnEvent(t3Agent.session, { type: 'agent-preset/selected', data: { agentPreset: 'chat' } })
  ok(t3Scope.disposed === 1, 'T3 agent-preset/selected=chat disposes injected context')
  t3Sel.set('t3', 'blackpigmodel')
  t3OnEvent(t3Agent.session, { type: 'agent-preset/selected', data: { agentPreset: 'blackpigmodel' } })
  ok(t3Scope.defs.length === 2, 'T3 switch back to blackpig re-installs roster index')
  const t2Scope = mkScope()
  applyCtx([mkAgent('t2b', 'blackpigmodel', t2Scope)], new Map([['t2b', 'chat']]))
  ok(t2Scope.defs.length === 0, 'T2 fresh apply header=blackpigmodel + projection chat injects nothing')
  console.log('RESULT: PASS (capabilities + roster isolation, checks=' + checks + ')')
} finally {
  try { rmSync(dir, { recursive: true, force: true }) } catch {}
}
'@
    $capNode = Get-Command node -ErrorAction SilentlyContinue
    if (-not $capNode) {
        [void]$worklogProblems.Add('能力卡/名册只投一次探针无法执行：找不到 node')
    } else {
        $cpOut = New-Object System.Collections.ArrayList
        $cpExit = -1
        $oldCpEap = $ErrorActionPreference
        $oldCpEnc = $OutputEncoding
        try {
            $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
            $ErrorActionPreference = 'Continue'
            $capProbe | & $capNode.Source --input-type=module - $capAssertPath $rosterOncePath 2>&1 | ForEach-Object {
                if ($null -eq $_) { return }
                if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$cpOut.Add([string]$_.Exception.Message) }
                else { [void]$cpOut.Add([string]$_) }
            }
            $cpExit = $LASTEXITCODE
        } catch {
            [void]$cpOut.Add('调用异常: ' + $_.Exception.Message)
        } finally {
            $ErrorActionPreference = $oldCpEap
            $OutputEncoding = $oldCpEnc
        }
        $cpPass = @($cpOut | Where-Object { $_ -match '^RESULT: PASS' }).Count
        if ($cpExit -ne 0 -or $cpPass -eq 0) {
            $cpTail = (@($cpOut | Select-Object -Last 3) -join ' | ')
            [void]$worklogProblems.Add("能力卡/名册只投一次探针失败（node exit $cpExit）: $cpTail")
        }
    }

    # 1.2.36 模型池价格分 0–100（0=免费/无成本）+ v1–v4 格式兼容白盒探针（隔离临时 HOME；覆盖 v1/v2/v3/v4 读取、
    # v3 旧 price 对象加载并剥离写回 v4、set-pool 带 price 键整批拒绝零写入、set() 保留备注+priceScore、
    # v4 含旧 price 对象 fail-closed、selection 不带 price/priceScore）。
    $poolModelPath = Join-Path $pkgDir 'blackpig-subagent-model.mjs'
    if (Test-Path -LiteralPath $poolModelPath -PathType Leaf) {
        $poolProbe = @'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [modelPath] = process.argv.slice(2)
const mod = await import(pathToFileURL(modelPath).href)
const { FORMAT, FORMAT_VERSION, CHANNEL } = mod
let checks = 0
const ok = (cond, label) => { assert.ok(cond, label); checks += 1 }
const noOldPrice = text => !text.includes('"price":') && !text.includes('单价')

const homes = []
const freshHome = () => {
  const h = mkdtempSync(join(tmpdir(), 'bp-pool-'))
  homes.push(h)
  return h
}
let home = freshHome()
let handle
const storePathOf = h => join(h, 'data', 'dsh-blackpig-mode', 'subagent-models', 'overrides.json')
const sessions = new Map([['root1', { header: { id: 'root1' } }]])
function mount(h) {
  home = h
  const handlers = new Map()
  const ctx = {
    get(name) {
      if (name === 'dshHomePath') return (...parts) => join(home, ...parts)
      if (name === 'sessions') return { get: id => sessions.get(id) }
      if (name === 'agentPresets') return { presetForSession: () => 'blackpigmodel' }
      return undefined
    },
    inject(_deps, cb) {
      cb({
        connection: { rpc: { handle(channel, handler) { handlers.set(channel, handler) } } },
        effect(fn) { fn() },
      })
    },
    effect(fn) { fn() },
    on() {},
    emit() {},
    logger: { warn() {} },
  }
  mod.apply(ctx)
  handle = handlers.get(CHANNEL)
}
const call = async (endpoint, payload) => handle(endpoint, payload)
const setPool = async (models) => call('set-pool', { sessionId: 'root1', models })
const valid = async (models, label) => {
  const res = await setPool(models)
  ok(res.ok === true, label + ': expected ok, got ' + JSON.stringify(res))
}

try {
  mount(home)
  ok(FORMAT_VERSION === 4, 'FORMAT_VERSION is 4')
  ok(typeof handle === 'function', 'RPC handler registered')

  // Note + priceScore save: writes v4, no legacy price object anywhere.
  await valid([{ provider: 'p', model: 'm', note: 'keep note', priceScore: 20 }], 'note+priceScore pool accepted')
  let g = await call('get', { sessionId: 'root1' })
  ok(g.ok === true && g.value.pool.length === 1 && g.value.pool[0].note === 'keep note', 'note round-trips')
  ok(g.value.pool[0].priceScore === 20 && g.value.sessionPool[0].priceScore === 20, 'priceScore round-trips to pool and sessionPool')
  ok(!('price' in g.value.pool[0]) && g.value.sessionPool.every(entry => !('price' in entry)), 'get/sessionPool expose no legacy price object')
  let fileText = readFileSync(storePathOf(home), 'utf8')
  ok(noOldPrice(fileText), 'written file has no legacy price object or unit-price text')
  ok(JSON.parse(fileText).version === 4 && JSON.parse(fileText).pool[0].note === 'keep note' && JSON.parse(fileText).pool[0].priceScore === 20, 'written file is v4 with note+priceScore')

  // priceScore 0 = free/no cost: a real stored value, never treated as unknown.
  await valid([{ provider: 'p', model: 'm', note: 'keep note', priceScore: 0 }], 'priceScore 0 pool accepted')
  g = await call('get', { sessionId: 'root1' })
  ok(g.value.pool.length === 1 && g.value.pool[0].priceScore === 0 && g.value.sessionPool[0].priceScore === 0, 'priceScore 0 round-trips to pool and sessionPool')
  fileText = readFileSync(storePathOf(home), 'utf8')
  ok(JSON.parse(fileText).version === 4 && JSON.parse(fileText).pool[0].priceScore === 0, 'written file keeps priceScore 0')
  await valid([{ provider: 'p', model: 'm', note: 'keep note', priceScore: 20 }], 'back to priceScore 20')
  fileText = readFileSync(storePathOf(home), 'utf8')

  // Blank priceScore = unknown: the field is omitted, never written as 0.
  await valid([{ provider: 'p', model: 'm', note: 'keep note', priceScore: 20 }, { provider: 'p', model: 'm2' }], 'second model without priceScore accepted')
  g = await call('get', { sessionId: 'root1' })
  ok(g.value.pool.length === 2 && !('priceScore' in g.value.pool.find(x => x.model === 'm2')), 'blank priceScore is omitted, not 0')
  await valid([{ provider: 'p', model: 'm', note: 'keep note', priceScore: 20 }], 'back to one model')

  // Old clients sending the removed price object key are rejected as one batch, zero write.
  const goodBytes = fileText
  const badPayloads = [
    [{ provider: 'p', model: 'm', note: 'keep note', price: { input: 1, output: 2, currency: 'USD' } }, 'cost object'],
    [{ provider: 'p', model: 'm', price: { input: 0, output: 0, currency: 'CNY' } }, 'zero cost'],
    [{ provider: 'p', model: 'm', price: null }, 'null cost'],
    [{ provider: 'p', model: 'm', price: 'free' }, 'string cost'],
    [{ provider: 'p', model: 'ok' }, { provider: 'p', model: 'm', price: { input: 1, currency: 'USD' } }, 'mixed batch'],
    [{ provider: 'p', model: 'm', note: 'keep note', priceScore: -1 }, 'priceScore negative'],
    [{ provider: 'p', model: 'm', note: 'keep note', priceScore: 1.5 }, 'priceScore decimal'],
    [{ provider: 'p', model: 'm', note: 'keep note', priceScore: 101 }, 'priceScore over 100'],
    [{ provider: 'p', model: 'm', note: 'keep note', priceScore: '20' }, 'priceScore string'],
    [{ provider: 'p', model: 'm', note: 'keep note', priceScore: null }, 'priceScore null'],
    [{ provider: 'p', model: 'm', note: 'keep note', priceScore: true }, 'priceScore boolean'],
    [{ provider: 'p', model: 'm', note: 'keep note', priceScore: 1e2 }, 'priceScore exponent value is still number 100'],
    [{ provider: 'p', model: 'ok', note: 'fine', priceScore: 10 }, { provider: 'p', model: 'm', priceScore: 101 }, 'priceScore mixed batch'],
  ]
  for (const [payload, label] of badPayloads) {
    const res = await setPool(payload)
    ok(res.ok === false && res.error?.code === 'invalid-request', label + ': expected invalid-request, got ' + JSON.stringify(res))
    ok(readFileSync(storePathOf(home), 'utf8') === goodBytes, label + ': store untouched')
  }
  g = await call('get', { sessionId: 'root1' })
  ok(g.value.pool.length === 1 && g.value.pool[0].model === 'm' && g.value.pool[0].note === 'keep note', 'rejected batches left the pool unchanged')

  // set() keeps the note and priceScore and still writes v4 without any legacy price object.
  let res = await call('set', { sessionId: 'root1', selection: { provider: 'p', model: 'm', reasoningEffort: 'high' } })
  ok(res.ok === true, 'set accepted')
  g = await call('get', { sessionId: 'root1' })
  const entry = g.value.pool.find(x => x.provider === 'p' && x.model === 'm')
  ok(entry.note === 'keep note' && entry.reasoningEffort === 'high' && entry.priceScore === 20, 'set() keeps the note and priceScore')
  fileText = readFileSync(storePathOf(home), 'utf8')
  ok(JSON.parse(fileText).version === 4 && noOldPrice(fileText), 'set() writes v4 without legacy price object')

  // Per-session selection rejects both priceScore and the removed price object key, and never carries them.
  res = await call('set-selection', { sessionId: 'root1', models: [{ provider: 'p', model: 'm', price: { input: 9, currency: 'USD' } }] })
  ok(res.ok === false && res.error?.code === 'invalid-request', 'selection rejects cost key')
  res = await call('set-selection', { sessionId: 'root1', models: [{ provider: 'p', model: 'm', priceScore: 20 }] })
  ok(res.ok === false && res.error?.code === 'invalid-request', 'selection rejects priceScore')
  res = await call('set-selection', { sessionId: 'root1', models: [{ provider: 'p', model: 'm' }] })
  ok(res.ok === true, 'selection without price keys accepted')
  g = await call('get', { sessionId: 'root1' })
  ok(g.value.sessionPool.length === 1 && g.value.sessionPool[0].note === 'keep note' && g.value.sessionPool[0].priceScore === 20 && !('price' in g.value.sessionPool[0]), 'sessionPool keeps global note/priceScore and no legacy price')
  ok(g.value.selection === null || (!('price' in g.value.selection) && !('priceScore' in g.value.selection)), 'selection never carries price fields')

  // v1 file: legacy single override upgrades into the pool (no priceScore), then saves as v4.
  const homeV1 = freshHome()
  mkdirSync(join(homeV1, 'data', 'dsh-blackpig-mode', 'subagent-models'), { recursive: true })
  writeFileSync(storePathOf(homeV1), JSON.stringify({
    format: FORMAT, version: 1,
    selected: [{ sessionId: 'root1', provider: 'p', model: 'm', reasoningEffort: 'high' }], seen: [],
  }), 'utf8')
  mount(homeV1)
  g = await call('get', { sessionId: 'root1' })
  ok(g.ok === true && g.value.pool.length === 1 && g.value.pool[0].model === 'm' && !('price' in g.value.pool[0]) && !('priceScore' in g.value.pool[0]), 'v1 store reads and upgrades')
  res = await call('set', { sessionId: 'root1', selection: { provider: 'p', model: 'm' } })
  ok(res.ok === true, 'v1 store set accepted')
  fileText = readFileSync(storePathOf(homeV1), 'utf8')
  ok(JSON.parse(fileText).version === 4 && noOldPrice(fileText), 'v1 store saves as v4')

  // v2 file with a note: reads normally; set() keeps the note and saves as v4.
  const homeV2 = freshHome()
  mkdirSync(join(homeV2, 'data', 'dsh-blackpig-mode', 'subagent-models'), { recursive: true })
  writeFileSync(storePathOf(homeV2), JSON.stringify({
    format: FORMAT, version: 2, selected: [], seen: [],
    pool: [{ provider: 'p', model: 'm', note: 'old note' }], poolSelection: {},
  }), 'utf8')
  mount(homeV2)
  g = await call('get', { sessionId: 'root1' })
  ok(g.ok === true && g.value.pool.length === 1 && g.value.pool[0].note === 'old note' && !('price' in g.value.pool[0]) && !('priceScore' in g.value.pool[0]), 'v2 store reads')
  res = await call('set', { sessionId: 'root1', selection: { provider: 'p', model: 'm' } })
  ok(res.ok === true, 'v2 store set accepted')
  let saved = JSON.parse(readFileSync(storePathOf(homeV2), 'utf8'))
  ok(saved.version === 4 && saved.pool[0].note === 'old note' && !('price' in saved.pool[0]), 'v2 store saves as v4 and keeps the note')

  // v3 file with the removed price object: loads fully, hides it, and the next save strips it to v4.
  const homeV3 = freshHome()
  mkdirSync(join(homeV3, 'data', 'dsh-blackpig-mode', 'subagent-models'), { recursive: true })
  writeFileSync(storePathOf(homeV3), JSON.stringify({
    format: FORMAT, version: 3, selected: [], seen: [],
    pool: [{ provider: 'p', model: 'm', note: 'legacy note', price: { input: 3.5, output: 7, currency: 'CNY' } }], poolSelection: {},
  }), 'utf8')
  mount(homeV3)
  g = await call('get', { sessionId: 'root1' })
  ok(g.ok === true && g.value.pool.length === 1 && g.value.pool[0].note === 'legacy note' && !('price' in g.value.pool[0]), 'v3 store with legacy price object loads and hides it')
  ok(g.value.sessionPool.length === 1 && g.value.sessionPool[0].note === 'legacy note' && !('price' in g.value.sessionPool[0]), 'v3 legacy price object never reaches sessionPool')
  ok(!JSON.stringify(g).includes('"price":'), 'get result exposes no legacy price object anywhere')
  res = await call('set', { sessionId: 'root1', selection: { provider: 'p', model: 'm' } })
  ok(res.ok === true, 'v3 store set accepted')
  fileText = readFileSync(storePathOf(homeV3), 'utf8')
  saved = JSON.parse(fileText)
  ok(saved.version === 4 && saved.pool[0].note === 'legacy note' && noOldPrice(fileText), 'v3 store save strips the legacy price object and writes v4')

  // A second v3 load that saves through set-pool also strips and writes v4.
  const homeV3b = freshHome()
  mkdirSync(join(homeV3b, 'data', 'dsh-blackpig-mode', 'subagent-models'), { recursive: true })
  writeFileSync(storePathOf(homeV3b), JSON.stringify({
    format: FORMAT, version: 3, selected: [], seen: [],
    pool: [{ provider: 'p', model: 'm', note: 'pool note', price: { input: 1, currency: 'USD' } }], poolSelection: {},
  }), 'utf8')
  mount(homeV3b)
  await valid([{ provider: 'p', model: 'm', note: 'pool note' }], 'v3 store set-pool accepted')
  fileText = readFileSync(storePathOf(homeV3b), 'utf8')
  saved = JSON.parse(fileText)
  ok(saved.version === 4 && saved.pool[0].note === 'pool note' && noOldPrice(fileText), 'v3 store set-pool strips the legacy price object and writes v4')

  // v4 file with priceScore: reads and round-trips (including 0 = free); invalid stored priceScore blocks the store.
  const homeV4 = freshHome()
  mkdirSync(join(homeV4, 'data', 'dsh-blackpig-mode', 'subagent-models'), { recursive: true })
  writeFileSync(storePathOf(homeV4), JSON.stringify({
    format: FORMAT, version: 4, selected: [], seen: [],
    pool: [{ provider: 'p', model: 'm', note: 'v4 note', priceScore: 20 }], poolSelection: {},
  }), 'utf8')
  mount(homeV4)
  g = await call('get', { sessionId: 'root1' })
  ok(g.ok === true && g.value.pool.length === 1 && g.value.pool[0].note === 'v4 note' && g.value.pool[0].priceScore === 20, 'v4 store reads note+priceScore')
  res = await call('set', { sessionId: 'root1', selection: { provider: 'p', model: 'm' } })
  ok(res.ok === true, 'v4 store set accepted')
  saved = JSON.parse(readFileSync(storePathOf(homeV4), 'utf8'))
  ok(saved.version === 4 && saved.pool[0].note === 'v4 note' && saved.pool[0].priceScore === 20, 'v4 set keeps note+priceScore')
  const homeV4zero = freshHome()
  mkdirSync(join(homeV4zero, 'data', 'dsh-blackpig-mode', 'subagent-models'), { recursive: true })
  writeFileSync(storePathOf(homeV4zero), JSON.stringify({
    format: FORMAT, version: 4, selected: [], seen: [],
    pool: [{ provider: 'p', model: 'm', note: 'free note', priceScore: 0 }], poolSelection: {},
  }), 'utf8')
  mount(homeV4zero)
  g = await call('get', { sessionId: 'root1' })
  ok(g.ok === true && g.value.pool.length === 1 && g.value.pool[0].priceScore === 0 && g.value.sessionPool[0].priceScore === 0, 'v4 store reads priceScore 0')
  res = await call('set', { sessionId: 'root1', selection: { provider: 'p', model: 'm' } })
  ok(res.ok === true, 'v4 zero store set accepted')
  saved = JSON.parse(readFileSync(storePathOf(homeV4zero), 'utf8'))
  ok(saved.version === 4 && saved.pool[0].note === 'free note' && saved.pool[0].priceScore === 0, 'v4 set keeps priceScore 0')
  const homeV4bad = freshHome()
  mkdirSync(join(homeV4bad, 'data', 'dsh-blackpig-mode', 'subagent-models'), { recursive: true })
  writeFileSync(storePathOf(homeV4bad), JSON.stringify({
    format: FORMAT, version: 4, selected: [], seen: [],
    pool: [{ provider: 'p', model: 'm', priceScore: 101 }], poolSelection: {},
  }), 'utf8')
  mount(homeV4bad)
  g = await call('get', { sessionId: 'root1' })
  ok(g.ok === false, 'v4 store with priceScore 101 fails closed')

  console.log('RESULT: PASS (subagent-model priceScore + v1-v4 compatibility, checks=' + checks + ')')
} finally {
  for (const dir of homes) { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
}
'@
        $poolNode = Get-Command node -ErrorAction SilentlyContinue
        if (-not $poolNode) {
            [void]$worklogProblems.Add('模型池价格分/v1–v4 兼容白盒探针无法执行：找不到 node')
        } else {
            $ppOut = New-Object System.Collections.ArrayList
            $ppExit = -1
            $oldPpEap = $ErrorActionPreference
            $oldPpEnc = $OutputEncoding
            try {
                $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
                $ErrorActionPreference = 'Continue'
                $poolProbe | & $poolNode.Source --input-type=module - $poolModelPath 2>&1 | ForEach-Object {
                    if ($null -eq $_) { return }
                    if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$ppOut.Add([string]$_.Exception.Message) }
                    else { [void]$ppOut.Add([string]$_) }
                }
                $ppExit = $LASTEXITCODE
            } catch {
                [void]$ppOut.Add('调用异常: ' + $_.Exception.Message)
            } finally {
                $ErrorActionPreference = $oldPpEap
                $OutputEncoding = $oldPpEnc
            }
            $ppPass = @($ppOut | Where-Object { $_ -match '^RESULT: PASS' }).Count
            if ($ppExit -ne 0 -or $ppPass -eq 0) {
                $ppTail = (@($ppOut | Select-Object -Last 3) -join ' | ')
                [void]$worklogProblems.Add("模型池价格分/v1–v4 兼容白盒探针失败（node exit $ppExit）: $ppTail")
            }
        }
    }

    # 1.2.36 客户端价格分解析白盒探针：从 client.js 源码提取 poolPriceScoreTextOf / poolPriceScoreDraftsOf /
    # poolEntryOfClient 直接执行（new Function，不加载浏览器模块），覆盖 0 合法保存、全角０→0、负数/101/1.5/abc 非法、
    # 留空合法=未知、回填 0 不为空、客户端投影保留 0。
    $clProbePath = Join-Path $pkgDir 'client.js'
    if (Test-Path -LiteralPath $clProbePath -PathType Leaf) {
        $clProbe = @'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const [clientPath] = process.argv.slice(2)
const text = readFileSync(clientPath, 'utf8')
let checks = 0
const ok = (cond, label) => { assert.ok(cond, label); checks += 1 }
const sliceFunction = (name) => {
  const start = text.indexOf('function ' + name + '(')
  if (start < 0) throw new Error('missing ' + name)
  const braceStart = text.indexOf('{', start)
  let depth = 0
  for (let i = braceStart; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1
    else if (text[i] === '}') { depth -= 1; if (depth === 0) return text.slice(start, i + 1) }
  }
  throw new Error('unterminated ' + name)
}
const maxMatch = /const POOL_PRICE_SCORE_MAX = (\d+);/.exec(text)
ok(maxMatch !== null && maxMatch[1] === '100', 'client POOL_PRICE_SCORE_MAX is 100')
const parser = new Function('POOL_PRICE_SCORE_MAX', 'return ' + sliceFunction('poolPriceScoreTextOf'))(100)
ok(parser('').ok === true && parser('').empty === true, 'blank is valid and unknown')
ok(parser('   ').ok === true && parser('   ').empty === true, 'whitespace-only is valid and unknown')
ok(parser('0').ok === true && parser('0').empty === undefined && parser('0').value === 0, '0 is a real savable value')
ok(parser('０').ok === true && parser('０').value === 0, 'full-width ０ normalizes to 0')
ok(parser('２０').ok === true && parser('２０').value === 20, 'full-width digits normalize to 20')
ok(parser('100').ok === true && parser('100').value === 100, '100 is valid')
ok(parser(' 0 ').ok === true && parser(' 0 ').value === 0, '0 survives trim')
for (const bad of ['-1', '101', '1.5', 'abc', '1e2', '+1', '－1', '一', '0x1', '1,000', 'NaN']) {
  ok(parser(bad).ok === false, 'rejected: ' + bad)
}
const pathOf = (provider, model) => JSON.stringify([provider, model])
const draftsOf = new Function('pathOf', 'return ' + sliceFunction('poolPriceScoreDraftsOf'))(pathOf)
const drafts = draftsOf([
  { provider: 'p', model: 'm', priceScore: 0 },
  { provider: 'p', model: 'n' },
  { provider: 'p', model: 'o', priceScore: 100 },
])
ok(drafts[pathOf('p', 'm')] === '0' && drafts[pathOf('p', 'n')] === '' && drafts[pathOf('p', 'o')] === '100', 'drafts backfill 0 as "0", unknown as blank')
const entryOf = new Function('return ' + sliceFunction('poolEntryOfClient'))()
const zeroEntry = entryOf({ provider: 'p', model: 'm', priceScore: 0 })
ok(zeroEntry !== null && zeroEntry.priceScore === 0, 'client projection keeps priceScore 0')
const badEntry = entryOf({ provider: 'p', model: 'm', priceScore: 101 })
ok(badEntry !== null && !('priceScore' in badEntry), 'client projection drops priceScore 101')
const negEntry = entryOf({ provider: 'p', model: 'm', priceScore: -1 })
ok(negEntry !== null && !('priceScore' in negEntry), 'client projection drops negative priceScore')
console.log('RESULT: PASS (client priceScore 0-100 parser/drafts/projection, checks=' + checks + ')')
'@
        $clNode = Get-Command node -ErrorAction SilentlyContinue
        if (-not $clNode) {
            [void]$worklogProblems.Add('客户端价格分白盒探针无法执行：找不到 node')
        } else {
            $clOut = New-Object System.Collections.ArrayList
            $clExit = -1
            $oldClEap = $ErrorActionPreference
            $oldClEnc = $OutputEncoding
            try {
                $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
                $ErrorActionPreference = 'Continue'
                $clProbe | & $clNode.Source --input-type=module - $clProbePath 2>&1 | ForEach-Object {
                    if ($null -eq $_) { return }
                    if ($_ -is [System.Management.Automation.ErrorRecord]) { [void]$clOut.Add([string]$_.Exception.Message) }
                    else { [void]$clOut.Add([string]$_) }
                }
                $clExit = $LASTEXITCODE
            } catch {
                [void]$clOut.Add('调用异常: ' + $_.Exception.Message)
            } finally {
                $ErrorActionPreference = $oldClEap
                $OutputEncoding = $oldClEnc
            }
            $clPass = @($clOut | Where-Object { $_ -match '^RESULT: PASS' }).Count
            if ($clExit -ne 0 -or $clPass -eq 0) {
                $clTail = (@($clOut | Select-Object -Last 3) -join ' | ')
                [void]$worklogProblems.Add("客户端价格分白盒探针失败（node exit $clExit）: $clTail")
            }
        }
    }

    if ($worklogProblems.Count -gt 0) {
        Report 'FAIL' '6/6' '记账员/契约/瀑布/统一清理/任务台账断言' ($worklogProblems -join '; ')
        [void]$script:verdicts.Add('记账员/契约/瀑布/统一清理/任务台账断言未过')
    } else {
        Report 'OK' '6/6' '记账员/契约/瀑布/统一清理/任务台账断言' '记账员模块+profile 层挂载 2 条 insert；Affinity 全库 0 命中；Reuse 判定闭包 9 项已整段删除（批次 9，含诊断函数与两个阈值常量）；已确认 INPUT none 样板不再存在；RETAIN 唯一出处 + 三处 bootSweep 启动清理 + gave-up 剔除 + [SETTLE-STUCK]（10 分钟）；任务台账叶子模块（无 apply / 无事件 / 无 TTL / 无 task_close）+ blackpig_start_task 内部匹配固定选首个模式（单 worker）先于 delegate + files[] 已含新文件；批次 11 契约（query 优先级/ignored、复用降级回执、messageId 入箱≠读到、file-info 三上限、团队三工具显隐）+ tools/pre-execute 瀑布契约已实跑；上下文/压缩提醒模块（压缩线运行时读 + profile 层挂载 + 瀑布 return next()）断言已加；批次 2.5：SCOPE_EXEMPT（无写类工具）+ relateDir 按段比较 + judgeScopeDirs 只拒 cwd 的严格祖先（cwd 本身合法）+ isBlackpigTree + tools/post-execute 释放 + 旧树级 shell 锁整段已删除（断言随代码一并删除）+ [STALE-OPEN]/answered-without-dispatch 断言已加；批次 2.8：等 tools 服务就绪的 inject 分支（不许无条件同步注册）+ describeToolsService/errorDetail 失败诊断断言已加；q20 只读 shell 命令免票/影子（SCOPE_EXEMPT 六工具入表、pwsh/cmd 仍不豁免、判定在取票前、写锁/审批不变、分类器不执行命令）断言已加；2026-12-26 新契约：无 report_mode/close/basis/reason 参数（roster/subtalk/task-list 反断言）+ token_limit 必填无默认 + deadlineMs 必填无默认 + 缓存 token（cacheRead/cacheWrite）计入四类统计 + 预算展示结构 + 模型池/备注 UI+RPC（client.js + blackpig-subagent-model.mjs）+ 子代理思考强度硬上限（纯叶子 + 三入口）+ 面板六项计数/worker-token-辅助 metrics/打开会话按钮 + 超时扫描归 task-list 单槽与重启最小恢复 + 台账上限先淘汰已回报并具名回执（evictedSlugs）+ soft budget（blackpig-budget.mjs + profile 层挂载 + 起步/追加/提醒/展示）+ 1.2.31：file-guard 工具面重试/放行+通知、退 uses/墓碑清理、tree 缓存 TTL/精确清理/restoreHidden + 名册只投一次（哈希/表面可见/query 判定）+ 本地模型能力卡（纯叶子账本/回执/每会话一次，不写 runtime-context）+ 非黑猪树四模块隔离 + OUT/接力/回收/report_limit 与短文案断言及白色盒探针 + files[] 30 项 / 字节表 31 项'
    }
}

# ── 结论（非检查项；检查项编号为 0/5 – 6/6，该说明已写进下面的结论行）──
Write-Output ''
Write-Output '------------------------------------------------------------'
if ($script:hardStop) { $codeOut = 2 }
elseif ($script:failCount -gt 0 -or $script:warnCount -gt 0) { $codeOut = 1 }
else { $codeOut = 0 }

if ($script:verdicts.Count -eq 0) {
    $verdict = '可直接使用 —— 包已落盘、profile 已登记、无冲突、dsh 能正常合成 preset。'
} else {
    $verdict = ('有 ' + $script:verdicts.Count + ' 处待处理: ' + ($script:verdicts -join '; '))
}
Write-Output (" 结论（非检查项；检查项 0/5 – 6/6）: {0}" -f $verdict)
Write-Output (" (FAIL {0} / WARN {1})" -f $script:failCount, $script:warnCount)
if ($codeOut -eq 0) {
    Write-Output (' 下一步: 重启 DSH 后新建会话，preset 里应能看到「黑猪模式」。')
}
Write-Output (" exit code: {0}" -f $codeOut)
Write-Output '------------------------------------------------------------'

exit $codeOut
