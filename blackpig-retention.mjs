/**
 * blackpig-retention — 三处「留存与清理」参数的**唯一出处** + 启动时清理的统一调度（零依赖）。
 *
 * ── 为什么要单独一个文件 ──────────────────────────────────────────────────────
 *
 * 三个模块各自记一种盘上记录，上限 / TTL 此前**三份各写一遍**：
 *   · `blackpig-file-guard.mjs`  `~/.dsh/blackpig-stale-guard/`  2000 文件 / 24 h
 *   · `blackpig-watchdog.mjs`    `~/.dsh/blackpig-settle-ledger/` 2000 文件 / 24 h
 *   · `blackpig-worklog.mjs`      `~/.dsh/blackpig-worklog/`       2000 文件 / 48 h
 * 三份数字漂移过一次就会变成「一处改了、另两处没改」的暗坑，而它们回答的是同一个
 * 问题（这台机器上的旁路记录留多久）。所以收敛成 {@link RETAIN} 一处。
 *
 * **为什么不是放进 `blackpig-worklog.mjs`**：记账员挂在 **profile 层**
 * （`cordis.patch.yml` 的第二条 `- insert:`），而守卫与看门狗挂在**大脑 preset 的
 * plugins 段**里。preset 层模块去 import 一个 profile 层模块，等于让「preset 的依赖」
 * 牵进一个只为 profile 层写的插件（它自己也有 `apply()`）；层级关系会被这一个
 * `import` 悄悄反转，将来谁把记账员挪走 / 改名，preset 立刻起不来。放成一个
 * **没有 `apply()`、没有事件订阅、只导出常量与一个纯函数的叶子模块**，三边都能
 * 安全 import，也不改变任何一方的挂载关系。
 *
 * ── 启动时清理（本档解决的第二个问题）────────────────────────────────────────
 *
 * 三处清理原先都只挂在**写入路径**上（守卫每 50 次写、台账每 50 次写、记账员每小时
 * 最多一次）。这有个低频漏洞：**没有写入就永远不清理**。实测（2026-11-29）
 * `blackpig-stale-guard` 目录 517 → 528 个文件、10 分钟只增不减，惰性清理一次都没
 * 真删过东西（目录才 15.7 h < 24 h TTL，且触发条件要求先有写入）。
 * {@link bootSweep} 让每个模块在 `apply()` 之后**立刻扫一次**：过期记录不等下一次写。
 *
 * **不开独立定时器**：只在启动后跑一次（外加原有的惰性清理），宿主里不常驻 timer。
 *
 * @module blackpig-mode/blackpig-retention
 */

/** 一小时 / 一分钟的毫秒数（`RETAIN` 的时间单位，便于核对倍数）。 */
export const HOUR_MS = 60 * 60 * 1000

/** 一分钟的毫秒数。 */
export const MINUTE_MS = 60 * 1000

/**
 * 三处旁路记录的统一留存策略。
 *
 *   · `maxFiles` 目录内最多保留多少个记录文件（超出按各自的时间字段淘汰最旧的）；
 *   · `ttlMs`    记录多久没更新就算过期（启动时清理与惰性清理都用它）；
 *   · `stuckMs`  只有结算台账有：`receivable` 超过这么久仍未送达 ⇒ `[SETTLE-STUCK]`。
 *
 * 三个模块仍各自导出自己的常量（`STALE_*` / `SETTLE_*` / `WORKLOG_*`），但**取值全部
 * 引用这里** —— 数字只写一遍；那些导出的名字保留是因为 `verify.ps1` 与外部排障脚本
 * 会按名字读它们。
 */
export const RETAIN = {
  staleGuard: { maxFiles: 2000, ttlMs: 24 * HOUR_MS },
  settleLedger: { maxFiles: 2000, ttlMs: 24 * HOUR_MS, stuckMs: 10 * MINUTE_MS },
  worklog: { maxFiles: 2000, ttlMs: 48 * HOUR_MS },
}

/**
 * 在插件激活后**立刻**跑一次清理（一次性，不是定时器）。
 *
 * 为什么不用同步直调：`apply()` 是宿主装载链上的一环，扫 2000 个 sidecar（readdir +
 * 逐文件读 JSON）要几十毫秒，卡在装载链上会拖慢启动与 `dump-config`。推迟到**下一个
 * 宏任务**（`setImmediate`）跑，既保证「启动后很快清掉」，又不占装载时间；宿主没有
 * `setImmediate` 时退到微任务（`queueMicrotask`），再没有才同步跑 —— 三条路都只跑一次。
 *
 * **绝不开定时器**：这里没有 `setInterval` / `setTimeout`，跑完即结束。
 *
 * 任何异常只 warn：清理是旁路维护，失败绝不影响宿主启动，也绝不影响各自模块的
 * 判定逻辑（守卫、看门狗、记账员都不依赖它成功）。
 *
 * @param label - 日志前缀（哪个模块的启动清理）。
 * @param sweep - 无参清理函数（模块自己的 `sweep*Records` / `sweepWorklogDir` 包装）。
 * @param warn - 只记日志的 warn。
 */
export function bootSweep(label, sweep, warn) {
  const run = () => {
    try {
      sweep()
    } catch (error) {
      try {
        warn(`${label} boot sweep threw; nothing else is affected: ${error instanceof Error ? error.message : String(error)}`)
      } catch {
        // 连 warn 都炸：清理是旁路，静默放弃。
      }
    }
  }
  try {
    if (typeof setImmediate === 'function') {
      setImmediate(run)
      return
    }
  } catch {
    // 落到微任务。
  }
  try {
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(run)
      return
    }
  } catch {
    // 落到同步。
  }
  run()
}
