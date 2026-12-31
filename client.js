window.__ModuleLoader__.load({
  id: 'dsh-blackpig-mode',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } = React;
    const { createPortal } = require('react-dom');

    const CHANNEL = '/blackpig-subagent-model';
    const PANEL_CHANNEL = '/blackpig-session-panel';
      const SLOT = 'conversation.input.right';
      const PANEL_HEADER_SLOT = 'conversation.session.header.utilities';
    const SLUG = 'dsh-blackpig-submodel';
    const PANEL_SLUG = 'dsh-blackpig-panel';
    const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp']);
    // The same Host catalog invalidation events the built-in model selector
    // listens to. Its shared `modelDirectories` store is preferred when the
    // service is available; the fallback reads the very same Host catalog RPC.
    const CATALOG_EVENTS = [
      'llm/adapters-updated',
      'llm/models-updated',
      'settings/document-updated',
      'credentials/record-updated',
      'credentials/reference-updated',
    ];
    const STYLE = [
      `.${SLUG}{position:relative;display:flex;align-items:center;min-width:0;font:inherit}`,
      `.${SLUG}-trigger{display:flex;align-items:center;gap:4px;min-width:0;height:28px;padding:0 4px 0 6px;border:0;border-radius:var(--dsw-radius-sm);outline:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer}`,
      `.${SLUG}-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${SLUG}-trigger:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}`,
      `.${SLUG}-trigger:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}`,
      `.${SLUG}-tag{flex:0 0 auto;white-space:nowrap;font-weight:400;color:var(--dsw-alias-label-secondary)}`,
      `.${SLUG}-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
      `.${SLUG}-icon{display:flex;flex:none;opacity:.74}`,
      `.${SLUG}-chevron{flex:none;color:var(--dsw-alias-label-caption);transition:transform 120ms ease}`,
      // 2026-12-19 layout fix: a nowrap long model name made the fit-content drop-up grow past the viewport; bound the menu itself and let option text ellipsize.
      `.${SLUG}-menu{box-sizing:border-box;position:fixed;margin:0;padding:4px;display:flex;flex-direction:column;width:min(420px,calc(100vw - 24px));min-width:min(240px,calc(100vw - 24px));max-width:min(420px,calc(100vw - 24px));min-height:0;max-height:min(360px,calc(100dvh - 24px));overflow:hidden;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;z-index:1100}`,
      `.${SLUG}-settingsMenu{width:min(240px,calc(100vw - 24px))}`,
      `.${SLUG}-groups:not([hidden]){display:flex;flex-direction:column;gap:2px;min-width:0;max-width:100%;min-height:0;overflow-x:hidden;overflow-y:auto}`,
      `.${SLUG}-group{position:relative}`,
      `.${SLUG}-group + .${SLUG}-group{margin-top:3px}`,
      `.${SLUG}-heading{position:sticky;top:0;z-index:1;margin:0;padding:4px 7px 2px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:500;line-height:16px;overflow-wrap:anywhere}`,
      `.${SLUG}-option{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:100%;min-width:0;max-width:100%;min-height:34px;padding:5px 7px;border:0;border-radius:var(--dsw-radius-md);outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:18px;text-align:left;cursor:pointer}`,
      `.${SLUG}-option:not(:disabled):hover, .${SLUG}-option:focus-visible, .${SLUG}-optionActive:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${SLUG}-option:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}`,
      `.${SLUG}-selected{background:transparent}`,
      `.${SLUG}-optionCopy{display:flex;flex:1;flex-direction:column;min-width:0}`,
      `.${SLUG}-modelName{overflow:hidden;color:inherit;font-size:13px;line-height:18px;font-weight:400;text-overflow:ellipsis;white-space:nowrap}`,
      // Pool rows show complete provider/model labels; long ids wrap instead of being clipped.
      `.${SLUG}-poolMain .${SLUG}-modelName{flex:0 1 auto;max-width:100%;overflow:visible;text-overflow:clip;white-space:normal;overflow-wrap:anywhere}`,
      `.${SLUG}-check{display:grid;place-items:center;flex:0 0 14px;width:14px;color:var(--dsw-alias-label-primary)}`,
      `.${SLUG}-cell{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:auto;min-width:100%;height:34px;padding:0 8px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;text-align:left;outline:none}`,
      `.${SLUG}-cell:focus-visible, .${SLUG}-cell:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${SLUG}-cellLabel{flex:0 0 auto;white-space:nowrap}`,
      `.${SLUG}-cellValue{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:var(--dsw-alias-label-tertiary)}`,
      `.${SLUG}-cellChevron{flex:0 0 auto;width:12px;height:12px;color:var(--dsw-alias-label-tertiary)}`,
      `.${SLUG}-searchRow{position:relative;flex-shrink:0;margin:2px 0 3px}`,
      `.${SLUG}-search{box-sizing:border-box;display:flex;width:100%;height:auto;padding:5px 7px;border:0 solid transparent;border-radius:var(--dsw-radius-md);outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:normal}`,
      `.${SLUG}-searchWithQuery{padding-right:34px}`,
      `.${SLUG}-search::placeholder{color:var(--dsw-alias-label-caption)}`,
      `.${SLUG}-searchClear{position:absolute;top:50%;right:4px;transform:translateY(-50%);display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}`,
      `.${SLUG}-searchClear:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${SLUG}-status, .${SLUG}-empty{margin:0;padding:8px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}`,
      `.${SLUG}-status.error{color:var(--dsw-alias-state-error-primary)}`,
      `.${SLUG}-help{margin:0;padding:3px 8px 6px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}`,
      `.${SLUG}-poolRow{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;min-width:0;padding:4px 7px;border-radius:var(--dsw-radius-md)}`,
      `.${SLUG}-poolRow:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${SLUG}-poolMain{display:flex;flex:1 1 130px;flex-wrap:wrap;align-items:center;gap:2px 6px;min-width:0}`,
      `.${SLUG}-poolCheck{flex:0 0 auto;margin:0}`,
      `.${SLUG}-poolEffort{flex:0 0 auto;max-width:92px;height:22px;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:11px}`,
      `.${SLUG}-poolNote{box-sizing:border-box;flex:1 1 100%;min-width:0;height:24px;padding:0 6px;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px}`,
      // Optional per-model price row (informational only): sits under the note.
      `.${SLUG}-poolPrice{display:flex;flex:1 1 100%;flex-wrap:wrap;align-items:center;gap:4px 6px;min-width:0}`,
      `.${SLUG}-poolPriceInput{box-sizing:border-box;flex:1 1 64px;min-width:0;height:24px;padding:0 6px;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px}`,
      `.${SLUG}-poolPriceCur{flex:0 0 auto;height:24px;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:11px}`,
      `.${SLUG}-poolPriceError{flex:1 1 100%;margin:0;padding:0 7px;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px;overflow-wrap:anywhere}`,
      `.${SLUG}-poolFoot{display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex:0 0 auto;padding:6px 7px 3px;border-top:1px solid var(--dsw-alias-border-l2,#2a3442);font-size:11px}`,
      `.${SLUG}-poolCount{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-tertiary)}`,
      `.${SLUG}-poolBtn{flex:0 0 auto;height:24px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;cursor:pointer}`,
      `.${SLUG}-poolBtn:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}`,
      `.${SLUG}-poolSave{border-color:var(--dsw-alias-state-business-primary,#6ea8fe);color:var(--dsw-alias-label-primary)}`,
      `.${SLUG}-poolRef{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:10px}`,
      `.${SLUG}-poolState{flex:0 0 auto;padding:0 4px;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:999px;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:14px;white-space:nowrap}`,
      `.${PANEL_SLUG}{position:relative;display:flex;align-items:center;flex:0 1 auto;min-width:0;max-width:100%;font:inherit}`,
      `.${PANEL_SLUG}-chip{display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap;min-width:0}`,
      // 2026-12-19 D8 compact footprint: at narrow widths show only the status dot. Natural box = 7px dot + 12px padding + 2px border = 21px (was 42px with glyph), leaving neighbour flex items their original gaps. Full summary stays in aria-label/title and the popover is unchanged.
      `.${PANEL_SLUG}-chip.compact{gap:0;padding:0 6px;flex:none;justify-content:center}`,
      `.${PANEL_SLUG}-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${PANEL_SLUG}-chipLabel{flex:0 0 auto}`,
      // 2026-12-20 panel summary: the explicit unresolved/answered/dropped/running/
      // timeout copy is longer than the old N/M copy; bound it so the wide chip keeps
      // its existing footprint and never pushes header neighbours. Full text stays in
      // the button's aria-label/title and the Picker menu row title.
      `.${PANEL_SLUG}-summary{min-width:0;max-width:min(38vw,360px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.75}`,
      `.${PANEL_SLUG}-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-business-primary,#6ea8fe);flex:none}`,
      `.${PANEL_SLUG}-dot.running{background:#f0b35c}`,
      `.${PANEL_SLUG}-dot.done{background:#58d29b}`,
      `.${PANEL_SLUG}-popover{box-sizing:border-box;position:fixed;width:min(640px,calc(100vw - 24px));max-width:calc(100vw - 16px);max-height:min(480px,calc(100vh - 76px));max-height:min(480px,calc(100dvh - 76px));display:flex;flex-direction:column;min-width:0;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;z-index:1100;overflow:hidden}`,
      `.${PANEL_SLUG}-head{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;padding:8px 12px;min-width:0;flex:0 0 auto;border-bottom:1px solid var(--dsw-alias-border-l2,#2a3442);font-weight:600}`,
      `.${PANEL_SLUG}-badge{font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary);border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:999px;padding:1px 7px;max-width:100%;overflow-wrap:anywhere;word-break:break-word}`,
      `.${PANEL_SLUG}-headMeta{margin-left:auto;font-weight:400;opacity:.7;font-size:11px;min-width:0;max-width:100%;overflow-wrap:anywhere;word-break:break-word}`,
      `.${PANEL_SLUG}-body{flex:1 1 auto;min-height:0;min-width:0;padding:10px 12px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;display:flex;flex-direction:column;gap:10px}`,
      `.${PANEL_SLUG}-error{min-width:0;overflow-wrap:anywhere;word-break:break-word;white-space:pre-wrap;color:var(--dsw-alias-state-error-primary)}`,
      `.${PANEL_SLUG}-secTitle{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--dsw-alias-label-tertiary);margin:0 0 4px;min-width:0;overflow-wrap:anywhere;word-break:break-word}`,
      `.${PANEL_SLUG}-box{min-width:0;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-md);padding:8px 10px;background:var(--dsw-alias-bg-base,transparent);overflow-wrap:anywhere;word-break:break-word;white-space:pre-wrap}`,
      `.${PANEL_SLUG}-emptyNote{opacity:.7;overflow-wrap:anywhere;word-break:break-word}`,
      // 2026-12-30 1.2.17 / q57 panel v2: R primary cards with done default-collapsed rows,
      // compact single-line subtask rows (state dot/check + q id + title + id8 + budget pill + open icon),
      // and collapsible sections for unassigned history and unattached running workers.
      `.${PANEL_SLUG}-toolbar{display:flex;align-items:center;justify-content:flex-end;min-width:0;flex:0 0 auto}`,
      `.${PANEL_SLUG}-expandDone{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;cursor:pointer;user-select:none}`,
      `.${PANEL_SLUG}-expandDone input{accent-color:var(--dsw-alias-state-business-primary,#6ea8fe);margin:0;cursor:pointer}`,
      `.${PANEL_SLUG}-reqList{display:flex;flex-direction:column;gap:8px;min-width:0}`,
      `.${PANEL_SLUG}-rCard{min-width:0;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-md);background:rgba(255,255,255,.025);overflow:hidden}`,
      `.${PANEL_SLUG}-rCard.is-done{border-color:#2e6b52;background:rgba(70,185,107,.06)}`,
      `.${PANEL_SLUG}-rHead{box-sizing:border-box;width:100%;min-width:0;min-height:38px;display:flex;align-items:center;gap:8px;padding:7px 10px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}`,
      `.${PANEL_SLUG}-rHead:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${PANEL_SLUG}-rHead:focus-visible{outline:none;box-shadow:inset 0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}`,
      `.${PANEL_SLUG}-rid{flex:0 0 auto;font:600 10px/1 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--dsw-alias-state-business-primary,#6ea8fe);background:rgba(110,168,254,.12);border:1px solid rgba(110,168,254,.22);padding:3px 5px;border-radius:4px;letter-spacing:.3px}`,
      `.${PANEL_SLUG}-rCard.is-done .${PANEL_SLUG}-rid{color:#58d29b;background:rgba(88,210,155,.1);border-color:rgba(88,210,155,.22)}`,
      `.${PANEL_SLUG}-rText{flex:1 1 auto;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;word-break:break-word}`,
      `.${PANEL_SLUG}-doneSummary{display:none;flex:1 1 auto;min-width:0;align-items:center;gap:6px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
      `.${PANEL_SLUG}-doneOk{flex:0 0 auto;color:#58d29b;font-weight:600}`,
      `.${PANEL_SLUG}-doneHint{flex:0 0 auto;margin-left:auto;color:var(--dsw-alias-label-tertiary);font-size:11px}`,
      `.${PANEL_SLUG}-chip{flex:0 0 auto;font-size:10px;line-height:1;padding:4px 7px;border-radius:999px;white-space:nowrap;border:1px solid var(--dsw-alias-border-l2,#2a3442);color:var(--dsw-alias-label-secondary)}`,
      `.${PANEL_SLUG}-chip.is-working{color:#8fb8ff;background:rgba(110,168,254,.12);border-color:rgba(110,168,254,.25)}`,
      `.${PANEL_SLUG}-chip.is-done{color:#58d29b;background:rgba(88,210,155,.12);border-color:rgba(88,210,155,.25)}`,
      `.${PANEL_SLUG}-chip.is-blocked{color:#f0b35c;background:rgba(240,179,92,.12);border-color:rgba(240,179,92,.25)}`,
      `.${PANEL_SLUG}-chev{flex:0 0 auto;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:1;transition:transform .15s}`,
      `.${PANEL_SLUG}-rCard.is-collapsed .${PANEL_SLUG}-chev{transform:rotate(-90deg)}`,
      `.${PANEL_SLUG}-rCard.is-collapsed .${PANEL_SLUG}-rBody{display:none}`,
      `.${PANEL_SLUG}-rCard.is-collapsed.is-done .${PANEL_SLUG}-rText,.${PANEL_SLUG}-rCard.is-collapsed.is-done .${PANEL_SLUG}-chip{display:none}`,
      `.${PANEL_SLUG}-rCard.is-collapsed.is-done .${PANEL_SLUG}-doneSummary{display:flex}`,
      `.${PANEL_SLUG}-rBody{border-top:1px solid var(--dsw-alias-border-l2,#2a3442);padding:4px 0 5px}`,
      `.${PANEL_SLUG}-tasks{position:relative;margin-left:18px;padding-left:10px;min-width:0}`,
      `.${PANEL_SLUG}-tasks::before{content:"";position:absolute;left:-6px;top:2px;bottom:8px;width:1px;background:var(--dsw-alias-border-l2,#2a3442)}`,
      `.${PANEL_SLUG}-tasks::after{content:"";position:absolute;left:-6px;top:15px;width:7px;height:1px;background:var(--dsw-alias-border-l2,#2a3442)}`,
      `.${PANEL_SLUG}-taskRow{display:flex;flex-direction:column;min-width:0}`,
      `.${PANEL_SLUG}-taskLine{display:flex;align-items:center;gap:6px;min-width:0;min-height:30px;padding:3px 6px;border-radius:5px;font-size:11.5px;line-height:16px}`,
      `.${PANEL_SLUG}-taskLine:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${PANEL_SLUG}-taskLineMore{padding-left:20px;color:var(--dsw-alias-label-tertiary)}`,
      `.${PANEL_SLUG}-state{flex:0 0 auto;width:14px;height:14px;display:inline-flex;align-items:center;justify-content:center;font-size:10px;line-height:1;border-radius:50%}`,
      `.${PANEL_SLUG}-state.is-done{color:#58d29b;background:rgba(88,210,155,.14)}`,
      `.${PANEL_SLUG}-state.is-running{color:#6ea8fe}`,
      `.${PANEL_SLUG}-state.is-running::before{content:"";width:7px;height:7px;border-radius:50%;background:#6ea8fe;box-shadow:0 0 0 3px rgba(110,168,254,.16)}`,
      `.${PANEL_SLUG}-state.is-reported{color:#8fb8ff}`,
      `.${PANEL_SLUG}-state.is-timeout{color:#e0c36a}`,
      `.${PANEL_SLUG}-state.is-bad{color:#f2788c}`,
      `.${PANEL_SLUG}-state.is-idle{color:var(--dsw-alias-label-tertiary)}`,
      `.${PANEL_SLUG}-taskCont{flex:0 0 auto;color:var(--dsw-alias-label-tertiary);font-size:10px}`,
      `.${PANEL_SLUG}-tid{flex:0 0 auto;font:600 10px/1 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--dsw-alias-label-secondary)}`,
      `.${PANEL_SLUG}-tTitle{flex:1 1 40px;min-width:0;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
      `.${PANEL_SLUG}-tMeta{flex:0 1 auto;display:inline-flex;align-items:center;gap:5px;min-width:0;overflow:hidden}`,
      `.${PANEL_SLUG}-taskMeta{flex:0 0 auto;font-size:10px;line-height:15px;color:var(--dsw-alias-label-tertiary)}`,
      `.${PANEL_SLUG}-workerLabel{flex:0 1 auto;min-width:0;max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;line-height:15px;color:var(--dsw-alias-label-secondary)}`,
      `.${PANEL_SLUG}-wid{flex:0 0 auto;font:10px/1 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--dsw-alias-label-tertiary);white-space:nowrap;padding:3px 4px;border-radius:4px;background:rgba(255,255,255,.03)}`,
      `.${PANEL_SLUG}-budget{flex:0 0 auto;font:10px/1 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--dsw-alias-label-tertiary);white-space:nowrap;padding:3px 5px;border-radius:4px;background:rgba(255,255,255,.03)}`,
      `.${PANEL_SLUG}-budget.is-over{color:#f2788c;background:rgba(229,91,91,.12);border:1px solid rgba(229,91,91,.28)}`,
      `.${PANEL_SLUG}-overTag{flex:0 0 auto;font-size:9px;line-height:1;color:#f2788c;background:rgba(229,91,91,.12);border:1px solid rgba(229,91,91,.28);padding:2px 4px;border-radius:3px;white-space:nowrap}`,
      `.${PANEL_SLUG}-workerOpen{flex:0 0 auto;box-sizing:border-box;width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12px;line-height:1;cursor:pointer;text-decoration:none}`,
      `.${PANEL_SLUG}-workerOpen:hover:not(:disabled){background:rgba(110,168,254,.14);color:#8fb8ff}`,
      `.${PANEL_SLUG}-workerOpen:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}`,
      `.${PANEL_SLUG}-workerOpen:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}`,
      `.${PANEL_SLUG}-fold{min-width:0;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base,transparent);overflow:hidden}`,
      `.${PANEL_SLUG}-foldHead{display:flex;align-items:center;gap:7px;padding:8px 10px;min-width:0;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary);list-style:none;cursor:pointer;user-select:none}`,
      `.${PANEL_SLUG}-foldHead::-webkit-details-marker{display:none}`,
      `.${PANEL_SLUG}-foldHead:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${PANEL_SLUG}-foldCaret{color:var(--dsw-alias-label-tertiary);font-size:9px;transition:transform .15s}`,
      `.${PANEL_SLUG}-fold[open] .${PANEL_SLUG}-foldCaret{transform:rotate(90deg)}`,
      `.${PANEL_SLUG}-foldBadge{font:10px/1 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--dsw-alias-label-tertiary)}`,
      `.${PANEL_SLUG}-foldList{padding:0 10px 7px;display:flex;flex-direction:column;gap:2px;min-width:0}`,
      `.${PANEL_SLUG}-foldRow{display:flex;align-items:center;gap:8px;min-width:0;min-height:26px;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary)}`,
      `.${PANEL_SLUG}-oid{flex:0 0 auto;font:10px/1 ui-monospace,SFMono-Regular,Consolas,monospace;color:#8fb8ff;white-space:nowrap;padding:3px 5px;border-radius:4px;background:rgba(110,168,254,.1)}`,
      `.${PANEL_SLUG}-olabel{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-primary)}`,
      `.${PANEL_SLUG}-ostate{flex:0 0 auto;font-size:10px;color:#8fb8ff}`,
      `.${PANEL_SLUG}-kv{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px;padding:2px 0;min-width:0}`,
      `.${PANEL_SLUG}-k{color:var(--dsw-alias-label-tertiary);font-weight:600;white-space:nowrap}`,
      `.${PANEL_SLUG}-kv > :last-child{min-width:0;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}`,
    ].join('');

    const icon = (size = 16) => h('svg', {
      width: size, height: size, viewBox: '0 0 20 20', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
    }, h('path', { d: 'M10 3v4m0 2v2m0 2v2M8 5h4m-6 6h8M6 11v3m8-3v3M3.5 14h5m3 0h5' }),
    h('circle', { cx: 3.5, cy: 14, r: 1 }), h('circle', { cx: 16.5, cy: 14, r: 1 }),
    h('circle', { cx: 6, cy: 17, r: 1 }), h('circle', { cx: 14, cy: 17, r: 1 }));

    const pathOf = (provider, model) => JSON.stringify([provider, model]);
    // Stable, readable provider/model identity used by the DOM and by the
    // unavailable-model fallback. Internal object keys stay pathOf().
    const modelRefOf = (provider, model) => `${provider}/${model}`;

    // Catalog metadata is optional for a saved pool entry. Always keep the
    // entry's own saved effort selectable even when the host catalog does not
    // list that provider/model (or is still loading).
    function effortOptionsOf(choice, ...entries) {
      const options = [];
      const seen = new Set();
      const push = (id, name) => {
        if (typeof id !== 'string' || id === '' || seen.has(id)) return;
        seen.add(id);
        options.push({ id, name: typeof name === 'string' && name !== '' ? name : id });
      };
      for (const level of Array.isArray(choice?.reasoning?.efforts) ? choice.reasoning.efforts : []) {
        if (level !== null && typeof level === 'object') push(level.id, level.name);
      }
      for (const entry of entries) {
        if (entry !== null && entry !== undefined && typeof entry.reasoningEffort === 'string') push(entry.reasoningEffort, entry.reasoningEffort);
      }
      return options;
    }

    function poolEntryOfClient(value) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
      if (typeof value.provider !== 'string' || value.provider === '') return null;
      if (typeof value.model !== 'string' || value.model === '') return null;
      const entry = { provider: value.provider, model: value.model };
      if (typeof value.reasoningEffort === 'string' && value.reasoningEffort !== '') entry.reasoningEffort = value.reasoningEffort;
      if (typeof value.note === 'string' && value.note.trim() !== '') entry.note = value.note.trim().slice(0, 80);
      const price = value.price;
      if (price !== null && typeof price === 'object' && !Array.isArray(price)
        && (price.currency === 'USD' || price.currency === 'CNY')) {
        const next = { currency: price.currency };
        if (typeof price.input === 'number' && Number.isFinite(price.input)) next.input = price.input;
        if (typeof price.output === 'number' && Number.isFinite(price.output)) next.output = price.output;
        if (next.input !== undefined || next.output !== undefined) entry.price = next;
      }
      return entry;
    }

    // Optional per-model price (global pool only, never per-session and never
    // shown to the model). Input strings are NFKC-normalized, trimmed, and then
    // accepted only as plain decimals: 0–100000 with at most 4 decimals. Both
    // empty omits the price field entirely; 0 is a real value, not empty.
    const POOL_PRICE_MAX = 100000;
    const POOL_PRICE_CURRENCIES = ['USD', 'CNY'];
    const POOL_PRICE_DECIMAL = /^\d+(?:\.\d{1,4})?$/;
    const POOL_PRICE_INVALID_TEXT = '只能填 0–100000 的数字，最多 4 位小数（不接受负数、千分位、中文数字、货币符号或科学计数法）';

    function poolPriceTextOf(value) {
      if (typeof value !== 'string') return { ok: false };
      const text = value.normalize('NFKC').trim();
      if (text === '') return { ok: true, empty: true };
      if (!POOL_PRICE_DECIMAL.test(text)) return { ok: false };
      const number = Number(text);
      if (!Number.isFinite(number) || number < 0 || number > POOL_PRICE_MAX) return { ok: false };
      return { ok: true, value: number };
    }

    function poolPriceOfDraft(draft) {
      if (draft === null || typeof draft !== 'object') return { ok: true };
      const input = poolPriceTextOf(typeof draft.input === 'string' ? draft.input : '');
      if (!input.ok) return { ok: false, field: 'input' };
      const output = poolPriceTextOf(typeof draft.output === 'string' ? draft.output : '');
      if (!output.ok) return { ok: false, field: 'output' };
      if (input.empty && output.empty) return { ok: true };
      const currency = draft.currency === undefined ? 'USD' : draft.currency;
      if (!POOL_PRICE_CURRENCIES.includes(currency)) return { ok: false, field: 'currency' };
      return {
        ok: true,
        price: {
          ...(input.empty ? {} : { input: input.value }),
          ...(output.empty ? {} : { output: output.value }),
          currency,
        },
      };
    }

    function poolPriceDraftOf(entry) {
      const price = entry !== null && typeof entry === 'object' ? entry.price : undefined;
      return {
        input: price !== null && typeof price === 'object' && typeof price.input === 'number' ? String(price.input) : '',
        output: price !== null && typeof price === 'object' && typeof price.output === 'number' ? String(price.output) : '',
        currency: price !== null && typeof price === 'object' && price.currency === 'CNY' ? 'CNY' : 'USD',
      };
    }

    function poolPriceDraftsOf(entries) {
      return Object.fromEntries(entries.map(entry => [pathOf(entry.provider, entry.model), poolPriceDraftOf(entry)]));
    }

    function selectionOf(value) {
      if (value === null || typeof value !== 'object') return null;
      if (typeof value.provider !== 'string' || value.provider === '') return null;
      if (typeof value.model !== 'string' || value.model === '') return null;
      return {
        provider: value.provider,
        model: value.model,
        ...(typeof value.reasoningEffort === 'string' ? { reasoningEffort: value.reasoningEffort } : {}),
      };
    }

    // The root's saved model comes from the same durable projection the
    // built-in selector uses (`modelSelection.next`), falling back to the
    // catalog default while no request/selection has been recorded yet.
    function brainSelectionOf(projection, catalog) {
      if (projection !== null && typeof projection === 'object') {
        const next = selectionOf(projection.next);
        if (next !== null) return next;
      }
      const direct = selectionOf(projection);
      if (direct !== null) return direct;
      return catalog !== null && catalog !== undefined ? selectionOf(catalog.default) : null;
    }

    // The built-in composer model selector puts the account and official
    // providers first and preserves every other provider's relative order.
    // This is the same generic display ordering, not a filtering list.
    function orderModelProviders(groups) {
      const rank = (id) => id === 'deepseek-account' ? 0 : id === 'deepseek-official' ? 1 : 2;
      return groups
        .map((group, index) => ({ group, index }))
        .sort((left, right) => rank(left.group?.id) - rank(right.group?.id) || left.index - right.index)
        .map(entry => entry.group);
    }

    // Mirrors the built-in selector's model search without importing its
    // private UI code: fold case/width, split the query into terms, then
    // accept a term as a name/id prefix, substring or ordered subsequence,
    // or as a description substring. Better tiers sort first inside a group.
    function normalizeSearchText(value) {
      return String(value ?? '').normalize('NFKC').toLowerCase();
    }

    function fuzzySearchScore(term, text) {
      const at = text.indexOf(term);
      if (at === 0) return 4;
      if (at > 0) return 3;
      let position = 0;
      for (const char of term) {
        position = text.indexOf(char, position);
        if (position === -1) return undefined;
        position += char.length;
      }
      return 2;
    }

    function choiceSearchScore(choice, terms) {
      let total = 0;
      for (const term of terms) {
        const fuzzy = Math.max(
          fuzzySearchScore(term, choice.foldedName) ?? 0,
          fuzzySearchScore(term, choice.foldedId) ?? 0,
        );
        const score = fuzzy > 0 ? fuzzy : (choice.foldedDescription.includes(term) ? 1 : undefined);
        if (score === undefined) return undefined;
        total += score;
      }
      return total;
    }

    function releaseSubscription(disposer) {
      if (typeof disposer === 'function') return disposer();
      if (typeof disposer?.dispose === 'function') return disposer.dispose();
    }

    // One private picker; no Harness UI imports or DOM scans. It only handles
    // root blackpigmodel sessions and never renders for a subagent or another
    // preset. No "inherit/default" row is offered: the displayed value with no
    // override is the brain's current model, which is exactly what native
    // inheritance follows.
    function apply(ctx) {
      const doc = typeof document === 'undefined' ? undefined : document;
      const style = doc?.createElement('style');
      if (style && typeof doc.head?.append === 'function') {
        style.dataset.dshBlackpigSubagentModel = 'style';
        style.textContent = STYLE;
        doc.head.append(style);
        ctx.effect(() => () => { if (style.isConnected) style.remove(); }, 'blackpig-subagent-model: style');
      }
      const call = async (endpoint, payload) => {
        const response = await ctx.connection.rpc.call(CHANNEL, endpoint, payload);
        if (!response?.ok) throw new Error(response?.error?.message ?? 'Could not read or save the subagent model setting.');
        return response.value;
      };
      const callPanel = async (endpoint, payload) => {
        const response = await ctx.connection.rpc.call(PANEL_CHANNEL, endpoint, payload);
        if (!response?.ok) throw new Error(response?.error?.message ?? 'Could not read session panel state.');
        return response.value;
      };

      // Responsive placement for ONLY our panel trigger. Both entries stay on
      // their real host slots; when header.utilities cannot hold the 21px dot
      // trigger without making a native/peer button center-unhittable, the
      // header renderer returns null and the discoverable action moves into
      // our existing bottom Picker menu. No neighbor styles/DOM/global CSS.
      const panelPlacement = {
        relocated: false,
        forceCompact: false,
        trailing: new Set(),
        knownPeers: new Set(),
        attemptingReturn: false,
        listeners: new Set(),
        emit() { for (const listener of [...panelPlacement.listeners]) { try { listener(); } catch { /* keep notifying */ } } },
        subscribe(listener) { panelPlacement.listeners.add(listener); return () => panelPlacement.listeners.delete(listener); },
        getRelocated() { return panelPlacement.relocated; },
        getForceCompact() { return panelPlacement.forceCompact; },
        update(relocated, forceCompact) {
          const nextForce = forceCompact === undefined ? panelPlacement.forceCompact : forceCompact === true;
          if (panelPlacement.relocated === relocated && panelPlacement.forceCompact === nextForce) return;
          panelPlacement.relocated = relocated;
          panelPlacement.forceCompact = nextForce;
          panelPlacement.emit();
        },
      };

      function ModelGate(props) {
        const isSubagent = props.useSession(s => s.subagent != null);
        const preset = props.useProjection('agentPreset');
        if (isSubagent || preset !== 'blackpigmodel') return null;
        return h(Picker, props);
      }

      // Header slot registration is owned by this manager so saturation can
      // dispose ONLY our header entry (a null render would still leave a flex
      // gap). A lightweight timer exists only while relocated and tests the
      // counterfactual compact footprint; no host CSS/DOM or peer styles change.
      let headerRegDispose = null;
      let headerInjectDispose = null;
      let relocationTimer = null;
      let lastFailedReturnAt = 0;
      function headerRowOf() { return typeof document === 'undefined' ? null : document.querySelector('[data-slot="conversation.session.header.utilities"]')?.parentElement ?? null; }
      function headerKeyOf(el, index) { return el.getAttribute('aria-label') || el.getAttribute('data-bp-slot-sibling') || el.getAttribute('title') || String(el.innerText || el.className || index); }
      function headerPeersOf(row, own) {
        return [...row.querySelectorAll('button')].filter(el => {
          if (own && own.contains(el)) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        }).map((el, index) => ({ key: headerKeyOf(el, index), el, r: el.getBoundingClientRect() }));
      }
      function registerHeaderPanel() {
        if (headerRegDispose || headerInjectDispose) return;
        headerInjectDispose = ctx.slots.inject(PANEL_HEADER_SLOT, () => {
          if (headerRegDispose) return headerRegDispose;
          headerRegDispose = ctx.slots.register({ name: PANEL_HEADER_SLOT, id: 'blackpig-session-panel:chip', order: 30 }, PanelGate);
          return headerRegDispose;
        });
      }
      function unregisterHeaderPanel() {
        const registration = headerRegDispose;
        headerRegDispose = null;
        if (typeof registration === 'function') { try { registration(); } catch { /* already disposed */ } }
        const injection = headerInjectDispose;
        headerInjectDispose = null;
        if (typeof injection === 'function') { try { injection(); } catch { /* already disposed */ } }
      }
      function predictedHeaderFits() {
        if (typeof window === 'undefined') return false;
        const row = headerRowOf();
        if (!row) return false;
        const peers = headerPeersOf(row, null);
        if (peers.length === 0) return false;
        const FOOTPRINT = 29; // our compact 21px dot trigger + host 8px flex gap
        return peers.every(p => {
          const shifted = panelPlacement.trailing.has(p.key) || !panelPlacement.knownPeers.has(p.key);
          const center = p.r.left + p.r.width / 2 + (shifted ? FOOTPRINT : 0);
          return center >= 0 && center <= window.innerWidth;
        });
      }
      function requestRelocation(trailing, known) {
        if (panelPlacement.relocated) return;
        if (panelPlacement.attemptingReturn) { lastFailedReturnAt = Date.now(); panelPlacement.attemptingReturn = false; }
        panelPlacement.trailing = new Set(trailing);
        panelPlacement.knownPeers = new Set(known);
        panelPlacement.relocated = true;
        panelPlacement.forceCompact = true;
        panelPlacement.emit();
        unregisterHeaderPanel();
        if (relocationTimer === null) {
          relocationTimer = setInterval(() => {
            if (!panelPlacement.relocated) return;
            if (Date.now() < lastFailedReturnAt + 1500) return;
            if (!predictedHeaderFits()) return;
            // Predicted fit: re-register the real header entry in compact mode.
            // PanelGate's layout effect confirms actual geometry; if it is still
            // too tight it calls requestRelocation again and backs off 1.5s.
            panelPlacement.relocated = false;
            panelPlacement.attemptingReturn = true;
            panelPlacement.emit();
            registerHeaderPanel();
          }, 250);
        }
      }

      function PanelGate(props) {
        const isSubagent = props.useSession(s => s.subagent != null);
        const preset = props.useProjection('agentPreset');
        const relocated = useSyncExternalStore(panelPlacement.subscribe, panelPlacement.getRelocated, () => false);
        const forceCompact = useSyncExternalStore(panelPlacement.subscribe, panelPlacement.getForceCompact, () => false);
        const check = useCallback(() => {
          if (typeof document === 'undefined' || isSubagent || preset !== 'blackpigmodel') return;
          const row = headerRowOf();
          if (!row) return;
          const own = row.querySelector('[data-dsh-blackpig-panel="root"]');
          if (!own) return;
          // Normal header render: actual geometry is ground truth. A peer is
          // reachable only when its center is inside the viewport and hit-tests
          // to itself or its own child. Record trailing peers for the return
          // prediction, which uses the same insertion point.
          const peers = headerPeersOf(row, own);
          if (peers.length === 0) return;
          const ownLeft = own.getBoundingClientRect().left;
          const trailing = peers.filter(p => p.r.left >= ownLeft - 0.5).map(p => p.key);
          const known = peers.map(p => p.key);
          const badPeers = peers.map(p => {
            const cx = Math.round((p.r.left + p.r.right) / 2), cy = Math.round((p.r.top + p.r.bottom) / 2);
            const hit = document.elementFromPoint(cx, cy);
            const inside = cx >= 0 && cx <= window.innerWidth && cy >= 0 && cy <= window.innerHeight;
            return { key: p.key, cx, cy, inside, hitOk: !!hit && (hit === p.el || p.el.contains(hit)), hit: hit ? hit.tagName + '.' + String(hit.className || '').slice(0, 50) : null };
          }).filter(p => !p.inside || !p.hitOk);
          panelPlacement.lastUnhit = badPeers;
          const unhittable = badPeers.length > 0;
          // Relocation is only for the compact dot trigger (<=25px) when the
          // toolbar is overcrowded. The normal expanded wide chip keeps its
          // historical right-header presentation even if auxiliary native
          // controls are tight; never churn registrations/unmount an open dialog.
          if (unhittable && own.getBoundingClientRect().width <= 25) { requestRelocation(trailing, known); return; }
          panelPlacement.trailing = new Set(trailing);
          panelPlacement.knownPeers = new Set(known);
          if (panelPlacement.attemptingReturn) panelPlacement.attemptingReturn = false;
        }, [isSubagent, preset]);
        useLayoutEffect(() => {
          if (isSubagent || preset !== 'blackpigmodel') return undefined;
          let scheduled = false;
          const schedule = () => { if (scheduled) return; scheduled = true; const raf = window.requestAnimationFrame(() => { scheduled = false; check(); }); return raf; };
          check();
          window.addEventListener('resize', schedule);
          const row = headerRowOf();
          const observer = typeof MutationObserver === 'function' && row ? new MutationObserver(schedule) : null;
          if (observer && row) observer.observe(row, { childList: true, subtree: true });
          return () => { window.removeEventListener('resize', schedule); if (observer) observer.disconnect(); };
        }, [isSubagent, preset, check]);
        if (isSubagent || preset !== 'blackpigmodel') return null;
        if (relocated) return null;
        return h(SessionPanelChip, { ...props, forceCompact });
      }

      const PANEL_WORKER_LABELS = { running: '运行中', reported: '已回报', failed: '失败', timeout: '超时', 'empty-report': '空报告', 'read-error': '回报异常', stale: '已过期' };
      const panelWorkerState = value => String(value ?? '').trim().toLowerCase();
      const panelWorkerRawState = worker => worker?.stale === true ? 'stale' : panelWorkerState(worker?.status);
      const panelWorkerStatusLabel = state => PANEL_WORKER_LABELS[state] ?? (state || '未知');
      const panelWorkerShortId = id => { const s = String(id ?? '').trim(); return s === '' ? '无 ID' : (s.length > 8 ? s.slice(0, 8) : s); };
      const panelWorkerAssignmentLabel = worker => {
        for (const key of ['assignmentLabel', 'assignment', 'label']) {
          const value = worker?.[key];
          if (typeof value === 'string' && value.trim() !== '') return value.trim();
        }
        return '';
      };
      // timeout is a "not back yet" marker, never a failure or a liveness claim.
      const panelWorkerVisual = state => state === 'running' ? 'running' : (state === 'reported' ? 'reported' : (state === 'timeout' ? 'timeout' : 'bad'));
      const panelBudgetOf = worker => {
        const value = worker?.budget;
        if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
        const num = field => typeof value[field] === 'number' && Number.isFinite(value[field]) && value[field] >= 0 ? value[field] : 0;
        return {
          text: typeof value.text === 'string' ? value.text : '',
          tokensUsed: num('tokensUsed'),
          tokenLimit: num('tokenLimit'),
          status: typeof value.status === 'string' ? value.status : '',
          usageMissing: num('usageMissing'),
        };
      };
      const panelBudgetLine = budget => {
        const limit = budget.tokenLimit > 0 ? String(budget.tokenLimit) : '未设';
        const gap = budget.usageMissing > 0 ? ` · usage 缺失 ${budget.usageMissing}` : '';
        return `${budget.tokensUsed}/${limit}${gap}`;
      };
      const panelBudgetOver = budget => budget !== null && budget.tokenLimit > 0 && budget.tokensUsed > budget.tokenLimit;
      const panelTaskDisplay = (item, options = {}) => {
        const status = panelWorkerState(item?.status);
        const workers = (Array.isArray(item?.workers) ? item.workers : []).filter(worker => panelWorkerRawState(worker) !== 'stale');
        const states = workers.map(worker => panelWorkerRawState(worker));
        // 真实 running worker 优先：任务清单缓存状态可能滞后于宿主（send 后续派活）。
        if (states.includes('running')) return { label: '进行中', cls: 'running' };
        if (status === 'answered') return { label: '已完成', cls: 'done' };
        if (status === 'dropped') return { label: '已放弃', cls: '' };
        if (status === 'needs_user') return { label: '待用户', cls: '' };
        if (status === 'deferred') return { label: '已暂缓', cls: '' };
        if (states.length > 0) {
          if (states.every(state => state === 'reported')) {
            if (options.treeRunning === true) {
              return { label: '已回报·树内另有运行中 worker', cls: 'reported', hint: '树内仍有 worker 运行中，不等于全部完成。' };
            }
            return { label: '已回报·待验收', cls: 'reported' };
          }
          const failed = states.filter(state => state === 'failed').length;
          const timedOut = states.filter(state => state === 'timeout').length;
          if (failed > 0 && timedOut > 0) return { label: '失败·超时', cls: 'bad', hint: '含超时标记；超时仅为未回报标记，worker 可能仍在运行。' };
          if (failed > 0) return { label: '失败', cls: 'bad' };
          if (timedOut > 0) return { label: '超时', cls: 'timeout', hint: '超时仅为未回报标记，worker 可能仍在运行。' };
          if (states.includes('empty-report')) return { label: '空报告', cls: 'bad' };
          if (states.includes('read-error')) return { label: '回报异常', cls: 'bad' };
          if (states.includes('reported')) return { label: '部分已回报', cls: 'reported' };
        }
        if (status === 'checking') return { label: '已登记', cls: '' };
        return { label: '待派活', cls: '' };
      };
      const panelRequirementChip = (requirement, runningChildren = 0) => {
        const status = String(requirement?.status ?? '').trim().toLowerCase();
        const progress = String(requirement?.progress ?? '').trim();
        const suffix = progress !== '' ? ` ${progress}` : '';
        // 实际在跑数量来自 live agents 判定的 running 子任务，不再用 R 的 status 冒充运行数。
        const running = Number.isFinite(Number(runningChildren)) && Number(runningChildren) > 0 ? Math.floor(Number(runningChildren)) : 0;
        const runText = running > 0 ? ` · ${running} 在跑` : '';
        if (status === 'done') return { label: `已完成${suffix}${runText}`, cls: 'is-done' };
        if (status === 'blocked') return { label: `已阻塞${suffix}${runText}`, cls: 'is-blocked' };
        return { label: `${progress !== '' ? progress : '进行中'}${runText}`, cls: 'is-working' };
      };
      // Display-only grouping. Only answered/dropped are closed; every other
      // status (running/checking, open/awaiting dispatch, deferred, needs_user,
      // returned-but-unanswered/reported, failed/timeout/read-error and unknown)
      // stays unresolved. This projector never mutates items or their storage.
      const panelDisplayGroup = item => {
        const status = panelWorkerState(item?.status);
        return status === 'answered' || status === 'dropped' ? 'closed' : 'unresolved';
      };
      // Display-only sort: unresolved before closed; running first, then most recent
      // activity (lastActivityAt/updatedAt), then newest creation. Never mutates storage.
      const panelItemRunning = it => Array.isArray(it?.workers) && it.workers.some(worker => panelWorkerRawState(worker) === 'running');
      const panelItemActivity = it => {
        const at = Number(it?.lastActivityAt ?? it?.updatedAt);
        return Number.isFinite(at) ? at : 0;
      };
      const panelOrderedItems = items => items
        .map((it, index) => ({ it, index, group: panelDisplayGroup(it) }))
        .sort((a, b) => (a.group === b.group ? 0 : a.group === 'unresolved' ? -1 : 1)
          || Number(panelItemRunning(b.it)) - Number(panelItemRunning(a.it))
          || panelItemActivity(b.it) - panelItemActivity(a.it)
          || b.index - a.index);

      // ── One summary for every surface ────────────────────────────────────────
      // The header chip, its aria-label/title, the Picker menu row, the dialog and
      // the diagnostic data-* attributes all read these counts, so the summary can
      // never drift from the unresolved-vs-closed grouping:
      //   unresolved = every item panelDisplayGroup puts in 'unresolved'
      //                (answered+dropped+unresolved === total)
      //   answered / dropped = the two closed statuses, explicit and separate
      //   runningTasks = UNRESOLVED items with at least one non-stale running
      //                  worker (a closed item stays closed even if a worker of it
      //                  is still alive; runningWorkers below still counts that worker)
      //   runningWorkers = distinct childSessionId marked running (a worker may be
      //                    attached to several questions; a child is counted once)
      //   timeoutWorkers = distinct childSessionId marked timeout that is NOT
      //                    currently running anywhere. Timeout is tracked separately
      //                    from liveness: it must never be phrased as "stopped".
      const panelSummaryOf = items => {
        const list = Array.isArray(items) ? items : [];
        const runningIds = new Set();
        const timeoutIds = new Set();
        let unresolved = 0;
        let answered = 0;
        let dropped = 0;
        let runningTasks = 0;
        for (const item of list) {
          const status = panelWorkerState(item?.status);
          const closed = status === 'answered' || status === 'dropped';
          if (status === 'answered') answered += 1;
          else if (status === 'dropped') dropped += 1;
          else unresolved += 1;
          let taskRunning = false;
          for (const worker of (Array.isArray(item?.workers) ? item.workers : [])) {
            const raw = panelWorkerRawState(worker);
            const id = String(worker?.childSessionId ?? '').trim();
            if (raw === 'running') {
              taskRunning = true;
              if (id !== '') runningIds.add(id);
            } else if (raw === 'timeout' && id !== '') {
              timeoutIds.add(id);
            }
          }
          if (taskRunning && !closed) runningTasks += 1;
        }
        // A child that is actually running somewhere is live: never also present it
        // as timed out.
        for (const id of runningIds) timeoutIds.delete(id);
        return {
          total: list.length,
          unresolved,
          answered,
          dropped,
          runningTasks,
          runningWorkers: runningIds.size,
          timeoutWorkers: timeoutIds.size,
        };
      };
      const panelSummaryText = counts => counts.total === 0
        ? '暂无派活'
        : `未结 ${counts.unresolved} · 进行中任务 ${counts.runningTasks} · 运行中 worker ${counts.runningWorkers} · 超时标记 worker ${counts.timeoutWorkers} · 已完成 ${counts.answered} · 已放弃 ${counts.dropped}`;
      const panelDotClass = counts => counts.runningWorkers > 0
        ? 'running'
        : (counts.total > 0 && counts.answered === counts.total ? 'done' : '');

      // Host UI navigation only. Verified in the installed app.asar (0.3.0-rc.4):
      // @deepseek-ai/dsh-client-ui-workspace/src/client/navigation.ts:42-47,208,309-311
      // provides `uiWorkspace.openSession(SessionTarget)`; the public client catalog
      // documents it at @deepseek-ai/dsh-cordis-client-runner/src/client/api-catalog.ts:334-341;
      // SessionTarget = SessionId | SubagentAddress
      // (@deepseek-ai/dsh-api-session-controller/src/client/contract/sessions.ts:22).
      // We pass the BARE child SessionId: the host resolves the durable direct-parent
      // address from its own state (api-session-controller manager.resolveTarget), so
      // this plugin never guesses parentSessionId or mode. The service is resolved
      // defensively at click time (ctx.get resolves a non-injected service; cordis
      // lib/index.js:1195), so no inject change is required and no message, interrupt
      // or model call is made. A synchronous host refusal becomes inline panel text.
      const panelOpenChildSession = childSessionId => {
        const id = String(childSessionId ?? '').trim();
        if (id === '') return { ok: false, message: '该 worker 没有子会话 ID，无法打开。' };
        let navigation;
        try { navigation = ctx.get?.('uiWorkspace') ?? ctx.uiWorkspace; } catch { navigation = undefined; }
        if (typeof navigation?.openSession !== 'function') {
          return { ok: false, message: '当前宿主未提供 uiWorkspace.openSession，无法打开子会话。' };
        }
        try {
          navigation.openSession(id);
          return { ok: true };
        } catch (error) {
          const detail = error instanceof Error && error.message !== '' ? error.message : '宿主拒绝了该目标';
          return { ok: false, message: `无法打开子会话 ${panelWorkerShortId(id)}：${detail}` };
        }
      };

      // Shared dialog pieces: the header chip dialog and the Picker-relocated dialog
      // render the same head, body, rows, counts and worker action.
      const panelWorkerNodes = (worker, onOpenWorker) => {
        const fullId = String(worker?.childSessionId ?? '').trim();
        const stateKey = panelWorkerRawState(worker);
        const stateLabel = panelWorkerStatusLabel(stateKey);
        const note = panelWorkerAssignmentLabel(worker);
        const budget = panelBudgetOf(worker);
        const over = panelBudgetOver(budget);
        const stateProps = stateKey === 'timeout' ? { title: '超时仅为未回报标记，worker 可能仍在运行。' } : {};
        return h(React.Fragment, null,
          note !== '' && h('span', { className: `${PANEL_SLUG}-workerLabel`, title: note }, note),
          h('span', { className: `${PANEL_SLUG}-wid`, title: fullId === '' ? `worker：${stateLabel}` : `worker id8: ${fullId} · ${stateLabel}`, ...stateProps }, panelWorkerShortId(fullId)),
          budget === null
            ? h('span', { className: `${PANEL_SLUG}-budget is-missing`, title: '无预算记录' }, '无预算')
            : h('span', {
                className: `${PANEL_SLUG}-budget${over ? ' is-over' : ''}`,
                title: `预算使用 ${budget.tokensUsed} / ${budget.tokenLimit > 0 ? budget.tokenLimit : '未设'}`,
                'data-budget-status': budget.status,
                'data-budget-tokens': `${budget.tokensUsed}/${budget.tokenLimit}`,
                'data-budget-usage': String(budget.usageMissing),
                'data-budget-tokens-line': 'true',
              }, panelBudgetLine(budget)),
          worker?.budgetStopped === true && h('span', { className: `${PANEL_SLUG}-overTag`, 'data-budget-stopped': 'true', title: '100% 软停，等待追加预算' }, '等追加/已停'),
          over && h('span', { className: `${PANEL_SLUG}-overTag`, title: '超出预算上限' }, '超限'),
          h('button', {
            type: 'button',
            className: `${PANEL_SLUG}-workerOpen`,
            'data-dsh-blackpig-worker-open': fullId,
            disabled: fullId === '',
            title: fullId === '' ? '该 worker 没有子会话 ID，无法打开子会话。' : `打开会话 ${fullId}`,
            'aria-label': fullId === '' ? '无法打开子会话：缺少子会话 ID' : `打开会话 ${panelWorkerShortId(fullId)}`,
            onClick: event => { event.preventDefault(); event.stopPropagation(); if (typeof onOpenWorker === 'function') onOpenWorker(fullId); },
          }, '↗'));
      };
      const panelTaskRowNode = (it, index, group, onOpenWorker, treeRunning = false) => {
        const workers = Array.isArray(it?.workers) ? it.workers : [];
        const display = panelTaskDisplay(it, { treeRunning });
        const stateTone = display.cls === 'done' ? 'done'
          : (display.cls === 'running' ? 'running'
            : (display.cls === 'reported' ? 'reported'
              : (display.cls === 'timeout' ? 'timeout'
                : (display.cls === 'bad' ? 'bad' : 'idle'))));
        const stateGlyph = stateTone === 'done' ? '✓'
          : (stateTone === 'bad' ? '×'
            : (stateTone === 'timeout' ? '!' : (stateTone === 'idle' ? '·' : '')));
        const stateTitle = display.hint ? `${display.label} · ${display.hint}` : display.label;
        const stateNode = h('span', { className: `${PANEL_SLUG}-state is-${stateTone}`, title: stateTitle, 'aria-label': display.label, 'data-task-display': display.label }, stateGlyph);
        const idNode = h('span', { className: `${PANEL_SLUG}-tid`, title: it.id }, it.id);
        const titleNode = h('span', { className: `${PANEL_SLUG}-tTitle`, title: it.text }, it.text);
        const rowAttrs = { className: `${PANEL_SLUG}-taskRow`, 'data-task-id': it.id, 'data-task-index': index, 'data-task-status': it.status, 'data-display-group': group, 'data-worker-count': workers.length };
        if (workers.length === 0) {
          return h('div', { key: it.id, ...rowAttrs },
            h('div', { className: `${PANEL_SLUG}-taskLine` },
              stateNode, idNode, titleNode,
              h('span', { className: `${PANEL_SLUG}-taskMeta` }, '无 worker')));
        }
        return h('div', { key: it.id, ...rowAttrs }, workers.map((worker, workerIndex) => {
          const fullId = String(worker?.childSessionId ?? '').trim();
          const stateKey = panelWorkerRawState(worker);
          const meta = h('span', { className: `${PANEL_SLUG}-tMeta` }, panelWorkerNodes(worker, onOpenWorker));
          if (workerIndex === 0) {
            return h('div', { key: `${it.id}-worker-0`, className: `${PANEL_SLUG}-taskLine`, 'data-worker-id': fullId, 'data-worker-state': stateKey },
              stateNode, idNode, titleNode, meta);
          }
          return h('div', { key: `${it.id}-worker-${workerIndex}`, className: `${PANEL_SLUG}-taskLine ${PANEL_SLUG}-taskLineMore`, 'data-worker-id': fullId, 'data-worker-state': stateKey },
            h('span', { className: `${PANEL_SLUG}-taskCont`, title: `同一任务 ${it.id} 的另一个 worker` }, `↳ ${it.id}`),
            meta);
        }));
      };
      const panelDialogHead = sessionId => h('div', { className: `${PANEL_SLUG}-head` },
        h('span', null, '会话面板'),
        h('span', { className: `${PANEL_SLUG}-badge` }, '仅派活'),
        h('span', { className: `${PANEL_SLUG}-headMeta` }, String(sessionId).slice(0, 12)));
      const panelDialogBody = ({ err, openError, orderedItems, onOpenWorker, reminder, unattachedRunning, requirements }) => {
        // 2026-12-30 1.2.17 / q57 panel v2: display-only view state for default-collapsed
        // done requirements. Expand-all resets per-R overrides; 3s refresh keeps it.
        const [expandDone, setExpandDone] = useState(false);
        const [openOverrides, setOpenOverrides] = useState({});
        const treeRunning = orderedItems.some(({ it }) => (Array.isArray(it?.workers) ? it.workers : []).some(worker => panelWorkerRawState(worker) === 'running'));
        // 需求分组：按 task 的 parent 现算（不存冗余 children）；无 R 的历史任务归「未归需求」。
        const reqs = Array.isArray(requirements) ? requirements : [];
        const reqGroups = new Map(reqs.map(r => [String(r?.id ?? ''), []]));
        const reqActivity = r => {
          const at = Number(r?.lastActivityAt ?? r?.updatedAt);
          return Number.isFinite(at) ? at : 0;
        };
        const sortedReqs = [...reqs].sort((a, b) => {
          const runningOf = r => (reqGroups.get(String(r?.id ?? '')) ?? []).some(({ it }) => panelItemRunning(it));
          return Number(runningOf(b)) - Number(runningOf(a))
            || reqActivity(b) - reqActivity(a)
            || String(b?.id ?? '').localeCompare(String(a?.id ?? ''));
        });
        const unassigned = [];
        for (const row of orderedItems) {
          const parent = String(row.it?.parent ?? '');
          if (parent !== '' && reqGroups.has(parent)) reqGroups.get(parent).push(row);
          else unassigned.push(row);
        }
        const unassignedRows = unassigned.map(({ it, index, group }) => panelTaskRowNode(it, index, group, onOpenWorker, treeRunning));
        const requirementCards = sortedReqs.map(r => {
          const rid = String(r?.id ?? '');
          const status = String(r?.status ?? 'open');
          const done = status.toLowerCase() === 'done';
          const text = String(r?.text ?? '');
          const progress = String(r?.progress ?? '').trim();
          const rows = reqGroups.get(rid) ?? [];
          const defaultOpen = !done || expandDone;
          const expanded = openOverrides[rid] === undefined ? defaultOpen : openOverrides[rid] === true;
          const runningChildren = rows.filter(({ it }) => (Array.isArray(it?.workers) ? it.workers : []).some(worker => panelWorkerRawState(worker) === 'running')).length;
          const chip = panelRequirementChip(r, runningChildren);
          return h('article', {
            key: rid,
            className: `${PANEL_SLUG}-rCard${done ? ' is-done' : ''}${expanded ? '' : ' is-collapsed'}`,
            'data-requirement-id': rid,
            'data-requirement-status': status,
          },
            h('button', {
              type: 'button',
              className: `${PANEL_SLUG}-rHead`,
              'aria-expanded': expanded,
              'data-requirement-toggle': rid,
              title: done && !expanded ? `${text || rid}（已完成${progress !== '' ? ` ${progress}` : ''}，点击展开）` : undefined,
              onClick: event => {
                event.preventDefault();
                setOpenOverrides(previous => ({
                  ...previous,
                  [rid]: !(previous[rid] === undefined ? defaultOpen : previous[rid] === true),
                }));
              },
            },
              h('span', { className: `${PANEL_SLUG}-rid` }, rid),
              h('span', { className: `${PANEL_SLUG}-rText`, title: text || undefined }, text),
              done && h('span', { className: `${PANEL_SLUG}-doneSummary` },
                h('span', { className: `${PANEL_SLUG}-doneOk` }, '✓'),
                h('span', null, `完成${progress !== '' ? ` ${progress}` : ''}`),
                h('span', null, '·'),
                h('span', { className: `${PANEL_SLUG}-doneHint` }, '展开')),
              h('span', { className: `${PANEL_SLUG}-chip ${chip.cls}`, title: chip.label }, chip.label),
              h('span', { className: `${PANEL_SLUG}-chev`, 'aria-hidden': true }, '▾')),
            h('div', { className: `${PANEL_SLUG}-rBody` }, rows.length === 0
              ? h('div', { className: `${PANEL_SLUG}-tasks` },
                h('div', { className: `${PANEL_SLUG}-emptyNote` }, '暂无子任务'))
              : h('div', { className: `${PANEL_SLUG}-tasks` },
                rows.map(row => panelTaskRowNode(row.it, row.index, row.group, onOpenWorker, treeRunning)))));
        });
        return h('div', { className: `${PANEL_SLUG}-body` },
        err && h('div', { role: 'alert', className: `${PANEL_SLUG}-error` }, `读取失败：${err}`),
        openError && h('div', { role: 'alert', className: `${PANEL_SLUG}-error` }, openError),
        typeof reminder === 'string' && reminder !== '' && h('div', { 'data-root-reminder': 'true' },
          h('div', { className: `${PANEL_SLUG}-secTitle` }, '根提醒'),
          h('div', { className: `${PANEL_SLUG}-box` }, reminder)),
        reqs.length > 0 && h('div', { className: `${PANEL_SLUG}-toolbar` },
          h('label', { className: `${PANEL_SLUG}-expandDone`, title: '展开所有已完成的需求' },
            h('input', {
              type: 'checkbox',
              checked: expandDone,
              onChange: event => {
                setExpandDone(event.target.checked === true);
                setOpenOverrides({});
              },
            }),
            h('span', null, '展开已完成'))),
        reqs.length > 0 && h('div', { className: `${PANEL_SLUG}-reqList` }, requirementCards),
        reqs.length > 0
          ? (unassigned.length > 0 && h('details', { className: `${PANEL_SLUG}-fold`, 'data-unassigned-section': 'true' },
              h('summary', { className: `${PANEL_SLUG}-foldHead` },
                h('span', { className: `${PANEL_SLUG}-foldCaret`, 'aria-hidden': true }, '▸'),
                h('span', null, '未归需求'),
                h('span', { className: `${PANEL_SLUG}-foldBadge` }, String(unassigned.length))),
              h('div', { className: `${PANEL_SLUG}-foldList` }, unassignedRows)))
          : h('div', { className: `${PANEL_SLUG}-reqList` },
              h('div', { className: `${PANEL_SLUG}-secTitle` }, '已派活任务'),
              unassigned.length === 0
                ? h('div', { className: `${PANEL_SLUG}-emptyNote` }, '暂无已派活任务。未派活的纯讨论不会出现在这里。')
                : unassignedRows),
        Array.isArray(unattachedRunning) && unattachedRunning.length > 0 && h('details', { className: `${PANEL_SLUG}-fold`, 'data-unattached-section': 'true' },
          h('summary', { className: `${PANEL_SLUG}-foldHead` },
            h('span', { className: `${PANEL_SLUG}-foldCaret`, 'aria-hidden': true }, '▸'),
            h('span', null, '正在运行（未挂任务）'),
            h('span', { className: `${PANEL_SLUG}-foldBadge` }, String(unattachedRunning.length))),
          h('div', { className: `${PANEL_SLUG}-foldList` },
            unattachedRunning.map(w => {
              const id8 = String(w?.id8 ?? '');
              const stateKey = panelWorkerRawState(w);
              const label = typeof w?.label === 'string' ? w.label : '';
              return h('div', { key: String(w?.childId ?? id8), className: `${PANEL_SLUG}-foldRow`, 'data-unattached-worker': id8 },
                h('span', { className: `${PANEL_SLUG}-state is-${stateKey === 'running' ? 'running' : 'idle'}`, title: panelWorkerStatusLabel(stateKey) }),
                h('span', { className: `${PANEL_SLUG}-oid`, title: String(w?.childId ?? '') || undefined }, id8),
                label !== '' ? h('span', { className: `${PANEL_SLUG}-olabel`, title: label }, label) : null,
                h('span', { className: `${PANEL_SLUG}-ostate`, title: 'worker 状态' }, panelWorkerStatusLabel(stateKey)));
            }))));
      };

      function SessionPanelChip(props) {
        const { sessionId, forceCompact = false } = props;
        const [open, setOpen] = useState(false);
        const [data, setData] = useState(null);
        const [err, setErr] = useState(null);
        const [openError, setOpenError] = useState(null);
        const [placement, setPlacement] = useState(null);
        const [compact, setCompact] = useState(() => forceCompact === true || (typeof window !== 'undefined' && window.innerWidth < 900));
        const anchor = useRef(null);
        const pop = useRef(null);
        const mounted = useRef(true);
        const panelTicket = useRef(0);

        const refresh = useCallback(() => {
          if (!sessionId) return;
          const ticket = ++panelTicket.current;
          callPanel('get', { sessionId }).then(val => {
            if (!mounted.current || ticket !== panelTicket.current) return;
            setData(val);
            setErr(null);
          }).catch(e => {
            if (!mounted.current || ticket !== panelTicket.current) return;
            setErr(e instanceof Error ? e.message : 'Failed to load');
          });
        }, [sessionId]);

        const openWorker = useCallback(childSessionId => {
          const outcome = panelOpenChildSession(childSessionId);
          setOpenError(outcome.ok === true ? null : outcome.message);
        }, []);

        useEffect(() => {
          panelTicket.current += 1;
          setOpen(false);
          setData(null);
          setErr(null);
          setOpenError(null);
        }, [sessionId]);

        useEffect(() => {
          mounted.current = true;
          refresh();
          const timer = setInterval(refresh, 3000);
          return () => { mounted.current = false; clearInterval(timer); };
        }, [refresh]);

        useLayoutEffect(() => {
          const measure = () => {
            const el = anchor.current;
            const hostWidth = el?.parentElement?.parentElement?.getBoundingClientRect?.().width || window.innerWidth;
            setCompact(forceCompact === true || window.innerWidth < 900 || hostWidth < 820);
          };
          measure();
          window.addEventListener('resize', measure);
          const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
          if (ro && anchor.current?.parentElement) ro.observe(anchor.current.parentElement);
          return () => { window.removeEventListener('resize', measure); if (ro) ro.disconnect(); };
        }, [forceCompact]);

        useEffect(() => {
          if (!open) return undefined;
          refresh();
          const place = () => {
            if (!pop.current || !anchor.current) return;
            const r = anchor.current.getBoundingClientRect();
            const w = pop.current.offsetWidth;
            const hgt = pop.current.offsetHeight;
            const edge = 8;
            const gap = 6;
            const maxLeft = Math.max(edge, window.innerWidth - w - edge);
            const maxTop = Math.max(edge, window.innerHeight - hgt - edge);
            setPlacement({
              left: Math.max(edge, Math.min(r.left, maxLeft)),
              top: Math.max(edge, Math.min(r.bottom + gap, maxTop)),
            });
          };
          place();
          const docClick = e => {
            if (!anchor.current?.contains(e.target) && !pop.current?.contains(e.target)) setOpen(false);
          };
          const key = e => { if (e.key === 'Escape') setOpen(false); };
          document.addEventListener('pointerdown', docClick, true);
          document.addEventListener('keydown', key, true);
          window.addEventListener('resize', place);
          const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
          if (ro) { if (anchor.current) ro.observe(anchor.current); if (anchor.current?.parentElement) ro.observe(anchor.current.parentElement); }
          return () => {
            document.removeEventListener('pointerdown', docClick, true);
            document.removeEventListener('keydown', key, true);
            window.removeEventListener('resize', place);
            if (ro) ro.disconnect();
          };
        }, [open, refresh, compact]);

        const items = Array.isArray(data?.items) ? data.items : [];
        const counts = panelSummaryOf(items);
        const dotCls = panelDotClass(counts);
        const summary = err ? '读取失败' : panelSummaryText(counts);
        // Display-only grouped copy. Storage stays append-only registration order
        // (blackpig-task-list.mjs mergeItems appends new ids; applyUpdates does not move them):
        // original indexes are kept for data-task-index, counts, labels and source order.
        // Unresolved work sorts before closed work; newest creation first inside each group.
        // Sorting a fresh copy never reorders source items or writes back to storage.
        const orderedItems = panelOrderedItems(items);

        return h('div', { className: PANEL_SLUG, ref: anchor, 'data-dsh-blackpig-panel': 'root',
          'data-running-tasks': counts.runningTasks, 'data-running-workers': counts.runningWorkers,
          'data-done-count': counts.answered, 'data-total-count': counts.total,
          'data-unresolved-count': counts.unresolved, 'data-answered-count': counts.answered,
          'data-dropped-count': counts.dropped, 'data-timeout-workers': counts.timeoutWorkers,
          'data-compact': compact ? 'true' : 'false' },
          h('button', {
            type: 'button',
            className: `${PANEL_SLUG}-chip${compact ? ' compact' : ''}`,
            'aria-expanded': open,
            'aria-label': `会话面板：${summary}`,
            title: `会话面板：${summary}`,
            onClick: () => setOpen(v => !v),
          },
          h('span', { className: `${PANEL_SLUG}-dot${dotCls ? ` ${dotCls}` : ''}` }),
          compact
            ? null
            : h(React.Fragment, null,
              h('span', { className: `${PANEL_SLUG}-chipLabel` }, '会话'),
              h('span', { className: `${PANEL_SLUG}-summary` }, summary))),
          open && createPortal(h('div', {
            ref: pop,
            role: 'dialog',
            'aria-label': '黑猪会话面板',
            className: `${PANEL_SLUG}-popover`,
            style: placement ? { left: placement.left, top: placement.top, visibility: 'visible' } : { left: 12, top: 12, visibility: 'hidden' },
          },
          panelDialogHead(sessionId),
          h(panelDialogBody, { err, openError, orderedItems, onOpenWorker: openWorker, reminder: data?.reminder, unattachedRunning: data?.unattachedRunning, requirements: data?.requirements })), document.body));
      }

      // Relocated panel controller. Mounted for the lifetime of the bottom
      // Picker, so closing its menu does not unmount an open panel dialog.
      // It is active only while the header trigger is relocated. Data, labels,
      // grouping, counts and dialog markup mirror SessionPanelChip exactly.
      function useMovedPanel(sessionId, enabled, anchorRef) {
        const [open, setOpen] = useState(false);
        const [data, setData] = useState(null);
        const [err, setErr] = useState(null);
        const [openError, setOpenError] = useState(null);
        const [placement, setPlacement] = useState(null);
        const pop = useRef(null);
        const mounted = useRef(true);
        const ticket = useRef(0);

        const refresh = useCallback(() => {
          if (!sessionId || !enabled) return;
          const id = ++ticket.current;
          callPanel('get', { sessionId }).then(val => {
            if (!mounted.current || id !== ticket.current) return;
            setData(val);
            setErr(null);
          }).catch(e => {
            if (!mounted.current || id !== ticket.current) return;
            setErr(e instanceof Error ? e.message : 'Failed to load');
          });
        }, [sessionId, enabled]);

        const openWorker = useCallback(childSessionId => {
          const outcome = panelOpenChildSession(childSessionId);
          setOpenError(outcome.ok === true ? null : outcome.message);
        }, []);

        useEffect(() => {
          mounted.current = true;
          return () => { mounted.current = false; ticket.current += 1; };
        }, []);

        useEffect(() => {
          ticket.current += 1;
          setOpen(false);
          setData(null);
          setErr(null);
          setOpenError(null);
          setPlacement(null);
        }, [sessionId, enabled]);

        useEffect(() => {
          if (!enabled || !sessionId) return undefined;
          refresh();
          const timer = setInterval(refresh, 3000);
          return () => clearInterval(timer);
        }, [enabled, sessionId, refresh]);

        useEffect(() => {
          if (!open || !enabled) return undefined;
          refresh();
          const place = () => {
            if (!pop.current || !anchorRef.current) return;
            const r = anchorRef.current.getBoundingClientRect();
            const w = pop.current.offsetWidth;
            const hgt = pop.current.offsetHeight;
            const edge = 8;
            const gap = 6;
            const above = r.top - hgt - gap;
            const below = r.bottom + gap;
            const maxLeft = Math.max(edge, window.innerWidth - w - edge);
            const maxTop = Math.max(edge, window.innerHeight - hgt - edge);
            const aboveBudget = Math.floor(r.top - gap - edge);
            const belowBudget = Math.floor(window.innerHeight - r.bottom - gap - edge);
            if (aboveBudget >= 120) {
              // Bottom-anchored alternate: give the dialog a viewport-safe cap
              // so it sits above our Picker trigger without covering it.
              const height = Math.min(hgt, aboveBudget);
              setPlacement({ left: Math.max(edge, Math.min(r.left, maxLeft)), top: Math.max(edge, r.top - gap - height), maxHeight: aboveBudget });
            } else {
              setPlacement({ left: Math.max(edge, Math.min(r.left, maxLeft)), top: above >= edge ? above : Math.max(edge, Math.min(below, maxTop)), maxHeight: Math.max(120, belowBudget) });
            }
          };
          place();
          const docClick = event => {
            // Unlike the header chip, a click on the Picker trigger closes this
            // dialog first (pointerdown), then the trigger's click opens its menu.
            if (pop.current?.contains(event.target)) return;
            setOpen(false);
          };
          const key = event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            anchorRef.current?.focus();
          };
          document.addEventListener('pointerdown', docClick, true);
          document.addEventListener('keydown', key, true);
          window.addEventListener('resize', place);
          const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
          if (ro) { if (pop.current) ro.observe(pop.current); if (anchorRef.current) ro.observe(anchorRef.current); }
          return () => {
            document.removeEventListener('pointerdown', docClick, true);
            document.removeEventListener('keydown', key, true);
            window.removeEventListener('resize', place);
            if (ro) ro.disconnect();
          };
        }, [open, enabled, refresh, anchorRef]);

        const items = Array.isArray(data?.items) ? data.items : [];
        const counts = panelSummaryOf(items);
        const dotCls = panelDotClass(counts);
        const summary = err ? '读取失败' : panelSummaryText(counts);
        const orderedItems = panelOrderedItems(items);
        const node = open && enabled && createPortal(h('div', {
          ref: pop,
          role: 'dialog',
          'aria-label': '黑猪会话面板',
          'data-dsh-blackpig-panel-dialog': 'picker',
          className: `${PANEL_SLUG}-popover ${PANEL_SLUG}-fromPicker`,
          style: placement ? { left: placement.left, top: placement.top, maxHeight: placement.maxHeight ? `${placement.maxHeight}px` : undefined, visibility: 'visible' } : { left: 12, top: 12, visibility: 'hidden' },
        },
        panelDialogHead(sessionId),
        h(panelDialogBody, { err, openError, orderedItems, onOpenWorker: openWorker, reminder: data?.reminder, unattachedRunning: data?.unattachedRunning, requirements: data?.requirements })), document.body);
        return { open: open && enabled, data, err, summary, dotCls, placement, node, openDialog: () => { if (!enabled) return; refresh(); setOpen(true); }, closeDialog: () => setOpen(false) };
      }

      function Picker(props) {
        const { sessionId, locked = false } = props;
        const [override, setOverride] = useState(null);
        const [pool, setPool] = useState([]);
        const [sessionPool, setSessionPool] = useState([]);
        const [draft, setDraft] = useState([]);
        const [noteDraft, setNoteDraft] = useState({});
        const [priceDraft, setPriceDraft] = useState({});
        const [priceError, setPriceError] = useState(null);
        const [overrideLoaded, setOverrideLoaded] = useState(false);
        const [catalog, setCatalog] = useState(null);
        const [open, setOpen] = useState(false);
        const [pending, setPending] = useState(0);
        const [error, setError] = useState(null);
        const [placement, setPlacement] = useState(null);
        const [pane, setPane] = useState('root');
        const [query, setQuery] = useState('');
        const [highlightedIndex, setHighlightedIndex] = useState(null);
        const anchor = useRef(null);
        const trigger = useRef(null);
        const menu = useRef(null);
        const searchRef = useRef(null);
        const keyState = useRef(null);
        const readTicket = useRef(0);
        const saveTicket = useRef(0);
        const catalogTicket = useRef(0);
        const mounted = useRef(true);
        const onClose = useRef(null);
        const panelRelocated = useSyncExternalStore(panelPlacement.subscribe, panelPlacement.getRelocated, () => false);
        const movedPanel = useMovedPanel(sessionId, panelRelocated, trigger);
        const modelSelection = props.useProjection('modelSelection');
        // Prefer the exact shared directory instance the built-in composer
        // selector reads. Its store already owns catalog lifecycle, refresh
        // events and connection/reset. This lookup is defensive: the service is
        // not a public Cordis dependency and may be absent.
        let sharedDirectory;
        try { sharedDirectory = ctx.get?.('modelDirectories')?.directoryFor?.(sessionId); } catch { sharedDirectory = undefined; }
        const sharedStore = sharedDirectory?.store;
        const subscribeShared = useCallback(listener => {
          if (typeof sharedStore?.subscribe !== 'function') return () => {};
          const unsubscribe = sharedStore.subscribe(listener);
          return typeof unsubscribe === 'function' ? unsubscribe : () => {};
        }, [sharedStore]);
        const readShared = useCallback(
          () => typeof sharedStore?.getSnapshot === 'function' ? sharedStore.getSnapshot() : undefined,
          [sharedStore],
        );
        const sharedState = useSyncExternalStore(subscribeShared, readShared, () => undefined);

        useEffect(() => {
          mounted.current = true;
          return () => {
            mounted.current = false;
            readTicket.current += 1;
            saveTicket.current += 1;
            catalogTicket.current += 1;
          };
        }, []);

        const readOverride = useCallback(() => {
          if (!sessionId) return;
          const ticket = ++readTicket.current;
          setError(null);
          setOverrideLoaded(false);
          setOverride(null);
          setPool([]);
          setSessionPool([]);
          setDraft([]);
          setNoteDraft({});
          setPriceDraft({});
          setPriceError(null);
          setPending(value => value + 1);
          call('get', { sessionId }).then(data => {
            if (!mounted.current || ticket !== readTicket.current) return;
            setOverride(selectionOf(data?.selection));
            const incoming = Array.isArray(data?.pool) ? data.pool.map(poolEntryOfClient).filter(Boolean) : [];
            const sessionIncoming = Array.isArray(data?.sessionPool) ? data.sessionPool.map(poolEntryOfClient).filter(Boolean) : incoming;
            setPool(incoming);
            setSessionPool(sessionIncoming);
            setDraft(sessionIncoming.map(entry => ({ ...entry })));
            setNoteDraft(Object.fromEntries(incoming.map(entry => [pathOf(entry.provider, entry.model), typeof entry.note === 'string' ? entry.note : ''])));
            setPriceDraft(poolPriceDraftsOf(incoming));
            setOverrideLoaded(true);
          }).catch(() => {
            if (mounted.current && ticket === readTicket.current) {
              setError('无法读取当前会话的设置');
            }
          }).finally(() => {
            if (mounted.current) setPending(value => Math.max(0, value - 1));
          });
        }, [sessionId]);

        const refreshCatalog = useCallback((clearFirst) => {
          let models
          try {
            models = ctx.get?.('remote:models') ?? ctx.get?.('remote.models') ?? ctx.remote?.models
          } catch {
            models = ctx.remote?.models
          }
          if (typeof models?.catalog !== 'function') {
            if (clearFirst) setCatalog(undefined);
            return;
          }
          const ticket = ++catalogTicket.current;
          if (clearFirst) setCatalog(null);
          else setCatalog(current => current === undefined ? null : current);
          let request;
          try { request = models.catalog(); } catch { request = Promise.reject(new Error('catalog unavailable')); }
          Promise.resolve(request).then(response => {
            if (!mounted.current || ticket !== catalogTicket.current) return;
            if (!response?.ok || !Array.isArray(response.value?.groups)) throw new Error('invalid model catalog');
            setCatalog({ groups: response.value.groups, default: response.value.default ?? null });
          }).catch(() => {
            if (mounted.current && ticket === catalogTicket.current) setCatalog(undefined);
          });
        }, []);

        // The shared modelDirectories store caches its ready catalog until a
        // host invalidation event or an explicit refreshCatalog(). Reopening
        // this panel must re-read the host catalog, otherwise the shared store
        // keeps supplying stale groups and the local direct fetch is ignored.
        const refreshSharedCatalog = useCallback(() => {
          try {
            const directories = ctx.get?.('modelDirectories');
            if (typeof directories?.refreshCatalog === 'function') {
              return Promise.resolve(directories.refreshCatalog()).catch(() => {});
            }
          } catch { /* service absent: the direct catalog fetch below is the fallback */ }
          return undefined;
        }, []);

        useEffect(() => {
          if (!sessionId) return undefined;
          readOverride();
          refreshCatalog(true);
          const offReset = ctx.on('connection/reset', () => {
            setError(null);
            setOpen(false);
            readOverride();
            refreshCatalog(true);
          });
          return () => { releaseSubscription(offReset); };
        }, [sessionId, readOverride, refreshCatalog]);

        useEffect(() => {
          const remote = ctx.remote;
          if (typeof remote?.$on !== 'function') return undefined;
          const releases = [];
          for (const event of CATALOG_EVENTS) {
            try {
              const off = remote.$on(event, () => refreshCatalog(false));
              if (off !== undefined) releases.push(off);
            } catch { /* A host without this event simply does not send it. */ }
          }
          return () => { for (const off of releases) { try { releaseSubscription(off); } catch { /* ignore */ } } };
        }, [refreshCatalog]);

        useEffect(() => {
          if (!open) return undefined;
          const place = () => {
            if (!menu.current || !anchor.current) return;
            const r = anchor.current.getBoundingClientRect();
            const width = menu.current.offsetWidth;
            const height = menu.current.offsetHeight;
            const edge = 12;
            const next = {
              left: Math.max(edge, Math.min(r.right - width, window.innerWidth - width - edge)),
              top: r.top - height - 8 >= edge ? r.top - height - 8 : Math.min(r.bottom + 8, window.innerHeight - height - edge),
            };
            setPlacement(current => current?.left === next.left && current?.top === next.top ? current : next);
          };
          place();
          let observer;
          if (typeof ResizeObserver === 'function' && menu.current) {
            observer = new ResizeObserver(place);
            observer.observe(menu.current);
          }
          onClose.current = () => {
            setOpen(false);
            setPane('root');
            setQuery('');
            setHighlightedIndex(null);
            trigger.current?.focus();
          };
          const docClick = event => {
            if (!anchor.current?.contains(event.target) && !menu.current?.contains(event.target)) onClose.current?.();
          };
          const key = event => {
            if (event.isComposing) return;
            const state = keyState.current;
            if (!state) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              if (state.pane !== 'root' && state.hasCurrentChoice) state.back();
              else onClose.current?.();
              return;
            }
            if (state.pane === 'model' && state.showSearch) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (state.busy || state.visibleChoices.length === 0) return;
                state.stepHighlight(event.key === 'ArrowDown' ? 1 : -1);
                searchRef.current?.focus();
                return;
              }
              if (event.target === searchRef.current && (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey))) {
                if (event.key === 'Tab' && state.visibleChoices.length === 0) return;
                event.preventDefault();
                const choice = state.visibleChoices[state.activeChoiceIndex];
                if (!state.busy && choice !== undefined) state.chooseModel(choice);
                return;
              }
            }
            if (event.key === 'Tab') {
              if (event.shiftKey && state.pane !== 'root' && state.hasCurrentChoice) {
                event.preventDefault();
                state.back();
              }
              return;
            }
            if (!SCROLL_KEYS.has(event.key) || event.target === searchRef.current) return;
            const buttons = [...(menu.current?.querySelectorAll('button[role="menuitem"]:not(:disabled), button[role="menuitemradio"]:not(:disabled)') ?? [])];
            if (buttons.length === 0) return;
            const active = buttons.indexOf(document.activeElement);
            const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : event.key === 'Home' ? -active : event.key === 'End' ? buttons.length - active - 1 : event.key === 'PageDown' ? 5 : -5;
            event.preventDefault();
            const next = active === -1
              ? (step >= 0 ? 0 : buttons.length - 1)
              : Math.max(0, Math.min(buttons.length - 1, active + step));
            buttons[next]?.focus({ preventScroll: true });
          };
          document.addEventListener('pointerdown', docClick, true);
          document.addEventListener('keydown', key, true);
          window.addEventListener('resize', place);
          window.addEventListener('scroll', place, true);
          return () => {
            document.removeEventListener('pointerdown', docClick, true);
            document.removeEventListener('keydown', key, true);
            window.removeEventListener('resize', place);
            window.removeEventListener('scroll', place, true);
            observer?.disconnect();
            onClose.current = null;
          };
        }, [open]);

        // Drilled panes replace the focused root cell; put keyboard focus on
        // the search field or the checked/first row after the pane mounts.
        useEffect(() => {
          if (!open || pane === 'root') return;
          if (pane === 'model' && searchRef.current) { searchRef.current.focus(); return; }
          const checked = menu.current?.querySelector('[role="menuitemradio"][aria-checked="true"]:not([disabled])');
          const first = menu.current?.querySelector('button[role="menuitemradio"]:not(:disabled)');
          (checked ?? first)?.focus({ preventScroll: true });
        }, [open, pane]);

        if (!sessionId) return null;

        const busy = pending > 0 || locked;
        const sharedReady = sharedState !== null && sharedState !== undefined
          && Array.isArray(sharedState.groups)
          && (sharedState.groups.length > 0 || sharedState.status === 'ready' || sharedState.status === 'selecting');
        const directCatalogReady = catalog !== null && catalog !== undefined && Array.isArray(catalog.groups);
        const shownGroups = sharedReady ? sharedState.groups : directCatalogReady ? catalog.groups : [];
        const groups = orderModelProviders(shownGroups);
        const choices = [];
        for (const group of groups) {
          if (!group || typeof group.id !== 'string') continue;
          // The built-in selector localizes only the account provider label;
          // every other group keeps its catalog name verbatim.
          const providerName = group.id === 'deepseek-account' ? 'DeepSeek 账号' : (group.name || group.id);
          for (const model of Array.isArray(group.models) ? group.models : []) {
            if (!model || typeof model.id !== 'string') continue;
            const name = model.name || model.id;
            const description = typeof model.description === 'string' ? model.description : '';
            choices.push({
              key: pathOf(group.id, model.id),
              provider: group.id,
              providerName,
              model,
              modelId: model.id,
              name,
              description,
              foldedName: normalizeSearchText(name),
              foldedId: normalizeSearchText(model.id),
              foldedDescription: normalizeSearchText(description),
              reasoning: model.reasoning !== null && typeof model.reasoning === 'object'
                && Array.isArray(model.reasoning.efforts) ? model.reasoning : undefined,
            });
          }
        }
        const showSearch = choices.length > 4;
        const searchTerms = normalizeSearchText(query).split(/\s+/).filter(Boolean);
        const visibleChoices = showSearch && searchTerms.length > 0
          ? choices
            .map((choice, index) => ({ choice, index, score: choiceSearchScore(choice, searchTerms) }))
            .filter(entry => entry.score !== undefined)
            .sort((left, right) => right.score - left.score || left.index - right.index)
            .map(entry => entry.choice)
          : choices;
        const visibleGroups = [];
        for (const group of groups) {
          if (!group || typeof group.id !== 'string') continue;
          const items = visibleChoices.filter(choice => choice.provider === group.id);
          if (items.length > 0) visibleGroups.push({ group, items });
        }
        const visibleIndex = new Map(visibleChoices.map((choice, index) => [choice.key, index]));
        // The picker list is projected from the host's current model catalog:
        // a saved provider/model is shown only while the catalog still offers
        // it, catalog entries the pool does not know are added as unchecked
        // candidates, and unchecked rows sink below checked ones. Each group
        // keeps its stable saved/catalog order.
        const catalogShownReady = sharedReady || directCatalogReady;
        const choiceByKey = new Map(choices.map(choice => [choice.key, choice]));
        const catalogPresent = key => !catalogShownReady || choiceByKey.has(key);
        const poolByKey = new Map(pool.map(entry => [pathOf(entry.provider, entry.model), entry]));
        const activeDraft = draft.filter(entry => catalogPresent(pathOf(entry.provider, entry.model)));
        const draftByKey = new Map(activeDraft.map(entry => [pathOf(entry.provider, entry.model), entry]));
        const listedEntries = [];
        const listedKeys = new Set();
        const listEntry = (entry, saved) => {
          const key = pathOf(entry.provider, entry.model);
          if (listedKeys.has(key) || !catalogPresent(key)) return;
          listedKeys.add(key);
          listedEntries.push({ key, provider: entry.provider, model: entry.model, saved });
        };
        for (const entry of pool) listEntry(entry, true);
        for (const entry of activeDraft) listEntry(entry, false);
        const checkedListed = listedEntries.filter(entry => draftByKey.has(entry.key));
        const uncheckedListed = listedEntries.filter(entry => !draftByKey.has(entry.key));
        listedEntries.length = 0;
        listedEntries.push(...checkedListed, ...uncheckedListed);
        const addGroups = [];
        for (const entry of visibleGroups) {
          const items = entry.items.filter(choice => !listedKeys.has(choice.key));
          if (items.length > 0) addGroups.push({ group: entry.group, items });
        }
        const sharedCurrent = sharedReady ? selectionOf(sharedState.current) : null;
        const brain = sharedCurrent ?? brainSelectionOf(modelSelection, catalog);
        const selected = override ?? brain;
        const selectedKey = selected === null ? null : pathOf(selected.provider, selected.model);
        const currentChoice = selectedKey === null ? undefined : choices.find(choice => choice.key === selectedKey);
        const reasoning = currentChoice?.reasoning;
        const effectiveEffort = selected === null ? undefined : selected.reasoningEffort ?? reasoning?.defaultEffort;
        let effortLabel;
        if (currentChoice === undefined) effortLabel = undefined;
        else if (reasoning === undefined) effortLabel = selected.reasoningEffort;
        else if (effectiveEffort === undefined) effortLabel = 'Default';
        else effortLabel = reasoning.efforts.find(level => level.id === effectiveEffort)?.name ?? effectiveEffort;
        const hidesOff = currentChoice !== undefined
          && (currentChoice.provider === 'deepseek-account' || currentChoice.provider === 'deepseek-official');
        const effortChoices = [];
        if (reasoning !== undefined) {
          if (reasoning.defaultEffort === undefined) effortChoices.push({ key: 'provider-default', effort: undefined, label: 'Default' });
          const offered = hidesOff
            ? reasoning.efforts.filter(level => level.id !== 'off' || level.id === reasoning.defaultEffort)
            : reasoning.efforts;
          for (const level of offered) {
            if (level === null || typeof level !== 'object' || typeof level.id !== 'string') continue;
            effortChoices.push({ key: `effort:${level.id}`, effort: level.id, label: level.name || level.id });
          }
        }
        const currentVisibleIndex = selectedKey === null ? -1 : (visibleIndex.get(selectedKey) ?? -1);
        const activeChoiceIndex = visibleChoices.length === 0 ? -1
          : Math.min(highlightedIndex ?? Math.max(0, currentVisibleIndex), visibleChoices.length - 1);
        const unavailable = catalogShownReady && selected !== null && currentChoice === undefined ? selected : null;
        const catalogLoading = !catalogShownReady && catalog === null;
        const catalogFailed = !catalogShownReady && catalog === undefined;
        const loadingOverride = !overrideLoaded && pending > 0;
        let currentText;
        if (loadingOverride) currentText = '正在读取…';
        else if (!overrideLoaded) currentText = '读取失败，点击重试';
        else if (pool.length === 0) currentText = '跟随大脑';
        else {
          const visiblePool = (sessionPool.length > 0 ? sessionPool : pool)
            .filter(entry => catalogPresent(pathOf(entry.provider, entry.model)));
          if (visiblePool.length === 0) currentText = '跟随大脑';
          else {
            const first = visiblePool[0];
            const firstChoice = choices.find(choice => choice.provider === first.provider && choice.modelId === first.model);
            const firstName = firstChoice ? firstChoice.name : `${first.provider}/${first.model}`;
            currentText = visiblePool.length === 1 ? firstName : `${firstName} 等 ${visiblePool.length} 个`;
          }
        }

        const closeMenu = () => {
          setOpen(false);
          setPane('root');
          setQuery('');
          setHighlightedIndex(null);
          trigger.current?.focus();
        };
        // The slot also holds the built-in workspace/model selectors. Opening a
        // blackpig menu when another popover is open leaves that popover over
        // the trigger and swallows the next click, which can leave a save
        // permanently disabled. Close any non-blackpig open menu first.
        const closeForeignPopovers = () => {
          try {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            const openEls = [...document.querySelectorAll('[aria-expanded="true"]')]
              .filter(el => el.getAttribute('aria-haspopup') === 'menu' || el.getAttribute('aria-haspopup') === 'listbox' || el.getAttribute('aria-haspopup') === 'dialog');
            for (const el of openEls) {
              if (anchor.current?.contains(el) || menu?.current?.contains?.(el)) continue;
              try { el.click(); } catch { /* best-effort close of a foreign popover */ }
            }
          } catch { /* never let popover cleanup break this picker */ }
        };

        const update = async selection => {
          if (!selection || busy) return;
          const previous = override;
          setError(null);
          closeMenu();
          const ticket = ++saveTicket.current;
          readTicket.current += 1;
          setPending(value => value + 1);
          try {
            const next = { provider: selection.provider, model: selection.model };
            if (typeof selection.reasoningEffort === 'string') next.reasoningEffort = selection.reasoningEffort;
            await call('set', { sessionId, selection: next });
            if (!mounted.current || ticket !== saveTicket.current) return;
            setOverride(next);
            setOverrideLoaded(true);
          } catch (saveError) {
            if (mounted.current && ticket === saveTicket.current) {
              // A failed write must not display the rejected choice as if it
              // had been persisted: restore the last confirmed override (or
              // the inherited brain view when there was none) and surface the
              // RPC's reason in the alert/title.
              setOverride(previous);
              const detail = saveError instanceof Error && saveError.message !== ''
                ? saveError.message
                : '';
              setError('未能保存子代理模型设置，请重试' + (detail === '' ? '' : '：' + detail));
            }
          } finally {
            if (mounted.current) setPending(value => Math.max(0, value - 1));
          }
        };

        const savePool = async () => {
          if (busy || activeDraft.length === 0) return;
          const selectionModels = activeDraft.map(entry => ({
            provider: entry.provider,
            model: entry.model,
            ...(typeof entry.reasoningEffort === 'string' && entry.reasoningEffort !== '' ? { reasoningEffort: entry.reasoningEffort } : {}),
          }));
          const noteOf = key => (typeof noteDraft[key] === 'string' ? noteDraft[key].trim().slice(0, 80) : '');
          // Only catalog-present models are persisted: dropping a stale pool
          // entry makes the host prune poolSelection/selected references to it
          // (setPool keeps every surviving selection and override).
          const savedPool = pool.filter(entry => catalogPresent(pathOf(entry.provider, entry.model)));
          const globalKeys = new Set(savedPool.map(entry => pathOf(entry.provider, entry.model)));
          // Prices are validated up front: any invalid value rejects the whole
          // batch inline, with no request and no partial write.
          const priceErrorFor = entry => {
            const key = pathOf(entry.provider, entry.model);
            if (!Object.prototype.hasOwnProperty.call(priceDraft, key)) return null;
            const parsed = poolPriceOfDraft(priceDraft[key]);
            if (parsed.ok) return null;
            const field = parsed.field === 'input' ? '输入单价' : parsed.field === 'output' ? '输出单价' : '币种';
            return `${field}无效（${entry.provider}/${entry.model}）：${POOL_PRICE_INVALID_TEXT}`;
          };
          for (const entry of [...savedPool, ...activeDraft]) {
            const message = priceErrorFor(entry);
            if (message !== null) {
              setError(null);
              setPriceError(message);
              return;
            }
          }
          const priceOf = (entry, key) => {
            if (!Object.prototype.hasOwnProperty.call(priceDraft, key)) {
              return entry.price !== null && typeof entry.price === 'object' ? { ...entry.price } : undefined;
            }
            const parsed = poolPriceOfDraft(priceDraft[key]);
            return parsed.ok ? parsed.price : undefined;
          };
          const globalModels = savedPool.map(entry => {
            const key = pathOf(entry.provider, entry.model);
            const note = Object.prototype.hasOwnProperty.call(noteDraft, key) ? noteOf(key) : (entry.note ?? '');
            const price = priceOf(entry, key);
            return {
              provider: entry.provider, model: entry.model,
              ...(typeof entry.reasoningEffort === 'string' && entry.reasoningEffort !== '' ? { reasoningEffort: entry.reasoningEffort } : {}),
              ...(note !== '' ? { note } : {}),
              ...(price !== undefined ? { price } : {}),
            };
          });
          for (const entry of activeDraft) {
            const key = pathOf(entry.provider, entry.model);
            if (globalKeys.has(key)) continue;
            const note = noteOf(key);
            const price = priceOf(entry, key);
            globalModels.push({
              provider: entry.provider, model: entry.model,
              ...(note !== '' ? { note } : {}), ...(price !== undefined ? { price } : {}),
            });
          }
          setError(null);
          setPriceError(null);
          const ticket = ++saveTicket.current;
          readTicket.current += 1;
          setPending(value => value + 1);
          try {
            await call('set-pool', { sessionId, models: globalModels });
            await call('set-selection', { sessionId, models: selectionModels });
            if (!mounted.current || ticket !== saveTicket.current) return;
            setPool(globalModels.map(entry => ({ ...entry })));
            setNoteDraft(Object.fromEntries(globalModels.map(entry => [pathOf(entry.provider, entry.model), typeof entry.note === 'string' ? entry.note : ''])));
            setPriceDraft(poolPriceDraftsOf(globalModels));
            setSessionPool(selectionModels.map(entry => ({ ...entry })));
            setDraft(selectionModels.map(entry => ({ ...entry })));
            closeMenu();
          } catch (saveError) {
            if (mounted.current && ticket === saveTicket.current) {
              const detail = saveError instanceof Error && saveError.message !== '' ? saveError.message : '';
              setError('未能保存模型池设置，请重试' + (detail === '' ? '' : '：' + detail));
            }
          } finally {
            if (mounted.current) setPending(value => Math.max(0, value - 1));
          }
        };

        const toggleDraft = choice => {
          setDraft(current => current.some(entry => pathOf(entry.provider, entry.model) === choice.key)
            ? current.filter(entry => pathOf(entry.provider, entry.model) !== choice.key)
            : [...current, { provider: choice.provider, model: choice.modelId }]);
        };
        const patchDraft = (choice, patch) => {
          setDraft(current => current.map(entry => pathOf(entry.provider, entry.model) === choice.key ? { ...entry, ...patch } : entry));
        };
        const setDraftEffort = (choice, effort) => {
          patchDraft(choice, { reasoningEffort: effort === '' ? undefined : effort });
        };
        const setDraftNote = (choice, note) => {
          setNoteDraft(current => ({ ...current, [choice.key]: note }));
        };
        const setDraftPrice = (choice, patch) => {
          setPriceDraft(current => ({
            ...current,
            [choice.key]: { input: '', output: '', currency: 'USD', ...(current[choice.key] ?? {}), ...patch },
          }));
          setPriceError(null);
        };

        // Mirrors the built-in selector's two-level choice semantics: picking
        // a model submits provider+model only (the adapter/model default effort
        // then applies), while picking an effort keeps the current model and
        // submits provider+model+reasoningEffort (an omitted effort means the
        // provider default). Re-picking the effective value just closes.
        const chooseModel = choice => {
          if (selected !== null && selected.provider === choice.provider && selected.model === choice.modelId) {
            closeMenu();
            return;
          }
          void update({ provider: choice.provider, model: choice.modelId });
        };

        const chooseEffort = effort => {
          if (selected === null) return;
          if (effectiveEffort === effort) {
            closeMenu();
            return;
          }
          const selection = { provider: selected.provider, model: selected.model };
          if (effort !== undefined) selection.reasoningEffort = effort;
          void update(selection);
        };

        const drill = next => {
          setQuery('');
          setHighlightedIndex(null);
          setPane(next);
        };

        const back = () => {
          setQuery('');
          setHighlightedIndex(null);
          setPane('root');
        };

        const stepHighlight = direction => {
          if (visibleChoices.length === 0) return;
          setHighlightedIndex(current => {
            const base = current ?? Math.max(0, currentVisibleIndex);
            return (base + direction + visibleChoices.length) % visibleChoices.length;
          });
        };

        const idSuffix = String(sessionId).replace(/[^A-Za-z0-9_-]/g, '_');
        const menuId = `dsh-blackpig-submodel-menu-${idSuffix}`;
        const helpId = `dsh-blackpig-submodel-help-${idSuffix}`;
        const chevronRight = () => h('svg', {
          className: `${SLUG}-cellChevron`, width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': true,
        }, h('path', { d: 'm4.5 3 3 3-3 3', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }));
        const menuItems = [];
        if (pane === 'root') {
          if (showSearch) {
            menuItems.push(h('div', { key: 'search', className: `${SLUG}-searchRow` },
              h('input', {
                ref: searchRef, type: 'text', role: 'searchbox', 'aria-label': '搜索模型…', placeholder: '搜索模型…',
                className: `${SLUG}-search${query !== '' ? ` ${SLUG}-searchWithQuery` : ''}`,
                'aria-controls': `${menuId}-pool`, autoComplete: 'off', spellCheck: false, value: query,
                onChange: event => { setQuery(event.target.value); setHighlightedIndex(0); },
              }),
              query !== '' && h('button', {
                key: 'clear', type: 'button', className: `${SLUG}-searchClear`, 'aria-label': '清除搜索',
                onClick: () => { setQuery(''); setHighlightedIndex(null); searchRef.current?.focus(); },
              }, h('svg', { width: 14, height: 14, viewBox: '0 0 14 14', fill: 'none', 'aria-hidden': true },
                h('path', { d: 'm3.5 3.5 7 7m0-7-7 7', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' })))));
          }
          if (catalogLoading) menuItems.push(h('p', { role: 'status', className: `${SLUG}-status`, key: 'loading' }, '正在读取模型目录…'));
          if (catalogFailed) menuItems.push(h('p', { role: 'alert', className: `${SLUG}-status error`, key: 'catalog-error' }, '模型目录暂不可用，请稍后重试。'));
          const poolNodes = [];
          if (listedEntries.length > 0) {
            poolNodes.push(h('div', { key: 'saved-heading', className: `${SLUG}-heading`, role: 'presentation' }, '模型池'));
          }
          for (const listed of listedEntries) {
            const ref = modelRefOf(listed.provider, listed.model);
            const choice = choiceByKey.get(listed.key);
            const savedEntry = poolByKey.get(listed.key);
            const selectedEntry = draftByKey.get(listed.key);
            const checked = selectedEntry !== undefined;
            // Saved entries may outlive the host catalog. Keep them visible
            // and readable: model id first, provider as the short reference,
            // and the explicit not-listed state only when catalog is ready.
            const name = choice ? choice.name : listed.model;
            const levels = effortOptionsOf(choice, selectedEntry, savedEntry);
            const toggleListed = () => setDraft(current => current.some(item => pathOf(item.provider, item.model) === listed.key)
              ? current.filter(item => pathOf(item.provider, item.model) !== listed.key)
              : [...current, {
                provider: listed.provider, model: listed.model,
                ...(typeof savedEntry?.reasoningEffort === 'string' ? { reasoningEffort: savedEntry.reasoningEffort } : {}),
              }]);
            poolNodes.push(h('div', { key: `pool|${listed.key}`, className: `${SLUG}-poolRow`, 'data-model-key': ref, 'data-pool-entry': listed.saved ? 'saved' : 'added' },
              h('label', { className: `${SLUG}-poolMain`, title: choice ? `${name} (${ref})` : ref },
                h('input', { type: 'checkbox', className: `${SLUG}-poolCheck`, checked, disabled: busy, 'aria-label': `选择 ${name}`, onChange: toggleListed }),
                h('span', { className: `${SLUG}-modelName` }, name),
                h('span', { key: 'ref', className: `${SLUG}-poolRef` }, listed.provider),
                choice === undefined && catalogShownReady && h('span', { key: 'state', className: `${SLUG}-poolState` }, '目录未列出')),
              h('select', {
                className: `${SLUG}-poolEffort`, 'aria-label': `${name} 推理等级`,
                value: selectedEntry?.reasoningEffort ?? '', disabled: busy || !checked || levels.length === 0,
                onChange: event => setDraftEffort({ key: listed.key }, event.target.value),
              },
              h('option', { value: '' }, 'Default'),
              ...levels.map(level => h('option', { key: level.id, value: level.id }, level.name))),
              h('input', {
                type: 'text', className: `${SLUG}-poolNote`, placeholder: '留句备注（给大脑参考，不是硬规则）',
                'aria-label': `${name} 的备注`, maxLength: 80, value: noteDraft[listed.key] ?? savedEntry?.note ?? '',
                disabled: busy || !(savedEntry !== undefined || checked), onChange: event => setDraftNote({ key: listed.key }, event.target.value),
              }),
              // Price row exists only where the note is editable; values are
              // informational and never sent into any prompt.
              !(busy || !(savedEntry !== undefined || checked)) && h('div', {
                key: 'price', className: `${SLUG}-poolPrice`, 'data-pool-price': ref,
              },
              h('input', {
                type: 'text', className: `${SLUG}-poolPriceInput`, placeholder: '输入单价', inputMode: 'decimal',
                'aria-label': `${name} 的输入单价`, value: priceDraft[listed.key]?.input ?? '',
                onChange: event => setDraftPrice({ key: listed.key }, { input: event.target.value }),
              }),
              h('input', {
                type: 'text', className: `${SLUG}-poolPriceInput`, placeholder: '输出单价', inputMode: 'decimal',
                'aria-label': `${name} 的输出单价`, value: priceDraft[listed.key]?.output ?? '',
                onChange: event => setDraftPrice({ key: listed.key }, { output: event.target.value }),
              }),
              h('select', {
                className: `${SLUG}-poolPriceCur`, 'aria-label': `${name} 的币种`,
                value: priceDraft[listed.key]?.currency ?? 'USD',
                onChange: event => setDraftPrice({ key: listed.key }, { currency: event.target.value }),
              }, h('option', { value: 'USD' }, 'USD'), h('option', { value: 'CNY' }, 'CNY')))));
          }
          if (addGroups.length > 0) {
            poolNodes.push(h('div', { key: 'add-heading', className: `${SLUG}-heading`, role: 'presentation' }, '从模型目录添加'));
          }
          for (const [groupIndex, entry] of addGroups.entries()) {
            const groupLabel = entry.group.id === 'deepseek-account' ? 'DeepSeek 账号' : (entry.group.name || entry.group.id);
            poolNodes.push(h('div', { key: `group:${entry.group.id}:${groupIndex}`, className: `${SLUG}-group`, role: 'group', 'aria-label': groupLabel },
              h('div', { className: `${SLUG}-heading`, role: 'presentation' }, groupLabel),
              ...entry.items.map(choice => {
                const selectedEntry = draft.find(item => pathOf(item.provider, item.model) === choice.key);
                const checked = selectedEntry !== undefined;
                const levels = Array.isArray(choice.reasoning?.efforts) ? choice.reasoning.efforts : [];
                return h('div', { key: choice.key, className: `${SLUG}-poolRow`, 'data-model-key': modelRefOf(choice.provider, choice.modelId), 'data-pool-entry': 'candidate' },
                  h('label', { className: `${SLUG}-poolMain`, title: choice.name },
                    h('input', { type: 'checkbox', className: `${SLUG}-poolCheck`, checked, disabled: busy, 'aria-label': `选择 ${choice.name}`, onChange: () => toggleDraft(choice) }),
                    h('span', { className: `${SLUG}-modelName` }, choice.name),
                    choice.name !== modelRefOf(choice.provider, choice.modelId) && h('span', { key: 'ref', className: `${SLUG}-poolRef` }, modelRefOf(choice.provider, choice.modelId))),
                  h('select', {
                    className: `${SLUG}-poolEffort`, 'aria-label': `${choice.name} 推理等级`,
                    value: selectedEntry?.reasoningEffort ?? '', disabled: busy || !checked || levels.length === 0,
                    onChange: event => setDraftEffort(choice, event.target.value),
                  },
                  h('option', { value: '' }, 'Default'),
                  ...levels.filter(level => level !== null && typeof level === 'object' && typeof level.id === 'string')
                    .map(level => h('option', { key: level.id, value: level.id }, level.name || level.id))),
                  h('input', {
                    type: 'text', className: `${SLUG}-poolNote`, placeholder: '留句备注（给大脑参考，不是硬规则）',
                    'aria-label': `${choice.name} 的备注`, maxLength: 80, value: noteDraft[choice.key] ?? '',
                    disabled: busy || !checked, onChange: event => setDraftNote(choice, event.target.value),
                  }),
                  !(busy || !checked) && h('div', {
                    key: 'price', className: `${SLUG}-poolPrice`, 'data-pool-price': choice.key,
                  },
                  h('input', {
                    type: 'text', className: `${SLUG}-poolPriceInput`, placeholder: '输入单价', inputMode: 'decimal',
                    'aria-label': `${choice.name} 的输入单价`, value: priceDraft[choice.key]?.input ?? '',
                    onChange: event => setDraftPrice(choice, { input: event.target.value }),
                  }),
                  h('input', {
                    type: 'text', className: `${SLUG}-poolPriceInput`, placeholder: '输出单价', inputMode: 'decimal',
                    'aria-label': `${choice.name} 的输出单价`, value: priceDraft[choice.key]?.output ?? '',
                    onChange: event => setDraftPrice(choice, { output: event.target.value }),
                  }),
                  h('select', {
                    className: `${SLUG}-poolPriceCur`, 'aria-label': `${choice.name} 的币种`,
                    value: priceDraft[choice.key]?.currency ?? 'USD',
                    onChange: event => setDraftPrice(choice, { currency: event.target.value }),
                  }, h('option', { value: 'USD' }, 'USD'), h('option', { value: 'CNY' }, 'CNY'))));
              })));
          }
          if (poolNodes.length > 0) {
            menuItems.push(h('div', { key: 'pool', id: `${menuId}-pool`, className: `${SLUG}-groups`, 'aria-label': '模型池' }, poolNodes));
          } else if (catalogShownReady) {
            menuItems.push(h('div', { key: 'empty', className: `${SLUG}-empty`, role: 'status' }, choices.length === 0 ? '暂无可用模型' : '没有匹配的模型。'));
          }
          if (priceError) {
            menuItems.push(h('p', {
              key: 'pool-price-error', role: 'alert', 'data-pool-price-error': 'true',
              className: `${SLUG}-poolPriceError`,
            }, priceError));
          }
          menuItems.push(h('div', { key: 'pool-foot', className: `${SLUG}-poolFoot` },
            h('span', { className: `${SLUG}-poolCount`, 'aria-live': 'polite' }, activeDraft.length === 0 ? '未选择模型' : `已选 ${activeDraft.length} 个模型`),
            h('button', { key: 'cancel', type: 'button', className: `${SLUG}-poolBtn`, disabled: busy, onClick: () => { setDraft(sessionPool.map(entry => ({ ...entry }))); setNoteDraft(Object.fromEntries(pool.map(entry => [pathOf(entry.provider, entry.model), typeof entry.note === 'string' ? entry.note : '']))); setPriceDraft(poolPriceDraftsOf(pool)); setPriceError(null); closeMenu(); } }, '取消'),
            h('button', { key: 'save', type: 'button', className: `${SLUG}-poolBtn ${SLUG}-poolSave`, disabled: busy || activeDraft.length === 0, onClick: () => { void savePool(); } }, '保存')));
          menuItems.push(h('p', { key: 'pool-help', id: helpId, className: `${SLUG}-help` }, '可多选模型：勾选与推理等级只对当前会话生效；备注与单价全局共享，只给大脑参考，不是硬规则，也不会进入 worker 提示词。'));
          if (panelRelocated) {
            menuItems.push(h('button', {
              key: 'session-panel', type: 'button', role: 'menuitem',
              className: `${SLUG}-cell ${SLUG}-panelCell`, 'data-dsh-blackpig-panel-action': 'picker',
              'aria-haspopup': 'dialog', 'aria-expanded': movedPanel.open,
              title: `会话面板：${movedPanel.summary}。标题栏空间不足时，会话面板入口移到本菜单。`,
              onClick: () => { closeMenu(); movedPanel.openDialog(); },
            },
            h('span', { className: `${SLUG}-cellLabel` }, '会话面板'),
            h('span', { className: `${SLUG}-cellValue`, 'data-panel-summary': 'true' }, movedPanel.summary),
            chevronRight()));
          }
        } else if (pane === 'model') {
          if (showSearch) {
            menuItems.push(h('div', { key: 'search', className: `${SLUG}-searchRow` },
              h('input', {
                ref: searchRef, type: 'text', role: 'searchbox', 'aria-label': '搜索模型…', placeholder: '搜索模型…',
                className: `${SLUG}-search${query !== '' ? ` ${SLUG}-searchWithQuery` : ''}`,
                'aria-controls': `${menuId}-models`, autoComplete: 'off', spellCheck: false, value: query,
                onChange: event => { setQuery(event.target.value); setHighlightedIndex(0); },
              }),
              query !== '' && h('button', {
                key: 'clear', type: 'button', className: `${SLUG}-searchClear`, 'aria-label': '清除搜索',
                onClick: () => { setQuery(''); setHighlightedIndex(null); searchRef.current?.focus(); },
              }, h('svg', { width: 14, height: 14, viewBox: '0 0 14 14', fill: 'none', 'aria-hidden': true },
                h('path', { d: 'm3.5 3.5 7 7m0-7-7 7', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' })))));
          }
          if (catalogLoading) menuItems.push(h('p', { role: 'status', className: `${SLUG}-status`, key: 'loading' }, '正在读取模型目录…'));
          if (catalogFailed) menuItems.push(h('p', { role: 'alert', className: `${SLUG}-status error`, key: 'catalog-error' }, '模型目录暂不可用，请稍后重试。'));
          if (unavailable) {
            menuItems.push(h('div', { key: 'current-heading', className: `${SLUG}-heading`, role: 'presentation' }, '当前模型（不在模型目录）'));
            menuItems.push(h('div', {
              key: `current|${selectedKey}`, role: 'menuitemradio', 'aria-checked': 'true', 'aria-disabled': 'true',
              className: `${SLUG}-option`, style: { cursor: 'default' },
            }, h('span', { className: `${SLUG}-optionCopy` }, h('span', { className: `${SLUG}-modelName` }, `${unavailable.provider}/${unavailable.model}`)), readyIcon()));
          }
          const groupNodes = [];
          for (const [groupIndex, entry] of visibleGroups.entries()) {
            const groupLabel = entry.group.id === 'deepseek-account' ? 'DeepSeek 账号' : (entry.group.name || entry.group.id);
            groupNodes.push(h('div', {
              key: `group:${entry.group.id}:${groupIndex}`, className: `${SLUG}-group`, role: 'group', 'aria-label': groupLabel,
            },
            h('div', { className: `${SLUG}-heading`, role: 'presentation' }, groupLabel),
            ...entry.items.map(choice => {
              const index = visibleIndex.get(choice.key);
              const isSelected = choice.key === selectedKey;
              const isActive = index === activeChoiceIndex;
              return h('button', {
                key: choice.key, type: 'button', role: 'menuitemradio', 'aria-checked': isSelected,
                id: `${menuId}-model-${index}`, tabIndex: showSearch ? -1 : 0, disabled: busy,
                'data-highlighted': isActive ? '' : undefined,
                className: `${SLUG}-option${isActive ? ` ${SLUG}-optionActive` : ''}`,
                title: choice.name,
                onMouseDown: event => event.preventDefault(),
                onMouseMove: busy || !showSearch || index === activeChoiceIndex ? undefined : () => setHighlightedIndex(index),
                onFocus: () => setHighlightedIndex(index),
                onClick: () => chooseModel(choice),
              }, h('span', { className: `${SLUG}-optionCopy` }, h('span', { className: `${SLUG}-modelName` }, choice.name)),
              isSelected && readyIcon());
            })));
          }
          if (groupNodes.length > 0) {
            menuItems.push(h('div', {
              key: 'models', id: `${menuId}-models`, className: `${SLUG}-groups`, role: 'menu', 'aria-label': '模型',
            }, groupNodes));
          } else if (catalogShownReady) {
            menuItems.push(h('div', { key: 'empty', className: `${SLUG}-empty`, role: 'status' },
              choices.length === 0 ? '暂无可用模型' : '没有匹配的模型。'));
          }
        } else if (pane === 'effort') {
          if (effortChoices.length === 0) {
            menuItems.push(h('div', { key: 'empty-efforts', className: `${SLUG}-empty` }, '当前模型未提供推理等级。'));
          } else {
            menuItems.push(h('div', { key: 'efforts', className: `${SLUG}-groups` },
              effortChoices.map(level => {
                const isSelected = effectiveEffort === level.effort;
                return h('button', {
                  key: level.key, type: 'button', role: 'menuitemradio', 'aria-checked': isSelected,
                  className: `${SLUG}-option`, disabled: busy,
                  onMouseDown: event => event.preventDefault(),
                  onClick: () => chooseEffort(level.effort),
                }, h('span', { className: `${SLUG}-optionCopy` }, h('span', { className: `${SLUG}-modelName` }, level.label)),
                isSelected && readyIcon());
              })));
          }
        }

        keyState.current = {
          pane, showSearch, visibleChoices, activeChoiceIndex, busy,
          hasCurrentChoice: currentChoice !== undefined,
          stepHighlight, chooseModel, back,
        };
        const triggerEffort = '';
        const triggerText = `${currentText}${triggerEffort}`;
        const menuLabel = pane === 'model' ? '模型' : pane === 'effort' ? '推理等级' : '模型与推理等级';

        return h('div', { className: SLUG, ref: anchor, 'data-dsh-blackpig-submodel': 'root', 'data-panel-relocated': panelRelocated ? 'true' : 'false' },
          h('button', {
            ref: trigger, type: 'button',
            title: error
              ? `子代理模型池：${error}。点击重试。`
              : `子代理模型池：${triggerText}。可多选模型；大脑每次派活从池中选择一个；每模型可设推理等级与备注，备注只作参考。${panelRelocated ? '会话面板入口已移入本菜单。' : ''}`,
            'aria-label': `子代理模型池：${triggerText}`,
            'aria-haspopup': 'menu', 'aria-expanded': open,
            'aria-controls': open ? menuId : undefined,
            'aria-describedby': open && pane === 'root' ? helpId : undefined,
            disabled: busy,
            className: `${SLUG}-trigger`,
            onMouseDown: event => event.preventDefault(),
            onClick: () => {
              if (busy) return;
              if (!open && !overrideLoaded && error) { void readOverride(); return; }
              if (!open) {
                closeForeignPopovers();
                void refreshSharedCatalog();
                refreshCatalog(false);
                setDraft(sessionPool.map(entry => ({ ...entry })));
                setNoteDraft(Object.fromEntries(pool.map(entry => [pathOf(entry.provider, entry.model), typeof entry.note === 'string' ? entry.note : ''])));
                setPriceDraft(poolPriceDraftsOf(pool));
                setPriceError(null);
                setPane('root');
                setQuery('');
                setHighlightedIndex(null);
              }
              setOpen(value => !value);
              setError(null);
            },
          },
          h('span', { className: `${SLUG}-icon`, 'aria-hidden': true }, icon(15)),
          h('span', { className: `${SLUG}-tag` }, '子代理'),
          // Own-footprint compaction at narrow widths: long labels already use
          // ellipsis + full aria/title/menu, so shrink the visible cap before it
          // can push our bottom test/sibling controls past a 403px viewport.
          h('span', { className: `${SLUG}-text`, style: { maxWidth: 'clamp(48px, 16vw, 100px)' } }, currentText),
          h('svg', { className: `${SLUG}-chevron`, width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none',
            'aria-hidden': true, style: { transform: open ? 'rotate(180deg)' : undefined } },
            h('path', { d: 'm3 4.5 3 3 3-3', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))),
          h('span', { role: 'alert', style: suddenStyle }, error ?? ''),
          open && createPortal(h('div', {
            ref: menu, id: menuId, role: pane === 'model' ? 'group' : 'menu', 'aria-label': menuLabel,
            className: `${SLUG}-menu`,
            style: placement ? { left: placement.left, top: placement.top, visibility: 'visible' }
              : { left: 12, top: 12, visibility: 'hidden' },
            onMouseDown: event => {
              const target = event.target;
              if (target?.closest?.('button') != null) { event.preventDefault(); return; }
              if (target?.closest?.('input, select, textarea, a[href], [role="button"], [contenteditable], [tabindex]') === null) event.preventDefault();
            },
          }, menuItems), document.body), movedPanel.node);
      }

      function readyIcon() {
        return h('span', { className: `${SLUG}-check`, 'aria-hidden': true }, h('svg', {
          width: 14, height: 14, viewBox: '0 0 14 14', fill: 'none',
        }, h('path', { d: 'm2.5 7.2 2.8 2.8 6.2-6.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' })));
      }

      ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT, id: 'blackpig-subagent-model:selector', order: 0,
      }, ModelGate));
      // Placement B: the task panel is a separate header utility in host flow.
      // Unique id + stable order; DSH sorts ascending order then registration order.
      // No absolute positioning, no other plugin is touched, and Picker remains in input.right.
      registerHeaderPanel();
    }

    // Local visual hiding only; accessible errors remain live.
    const suddenStyle = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' };

    // `remote:models` is the DSH 0.4 key; `remote.models` remains the 0.3 fallback.
    // Both are resolved at call time so the client works across the transition.
    exports.inject = ['slots', 'connection', 'remote'];
    exports.apply = apply;
    return module.exports;
  },
});
