window.__ModuleLoader__.load({
  id: 'dsh-blackpig-mode',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React;
    const { createPortal } = require('react-dom');

    const CHANNEL = '/blackpig-subagent-model';
    const PANEL_CHANNEL = '/blackpig-session-panel';
    const SLOT = 'conversation.input.right';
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
      `.${SLUG}-menu{box-sizing:border-box;position:fixed;margin:0;padding:4px;display:flex;flex-direction:column;width:fit-content;min-width:min(240px,calc(100vw - 24px));max-width:min(420px,calc(100vw - 24px));max-height:min(360px,calc(100dvh - 24px));overflow:hidden;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;z-index:1100}`,
      `.${SLUG}-settingsMenu{width:min(240px,calc(100vw - 24px))}`,
      `.${SLUG}-groups:not([hidden]){display:flex;flex-direction:column;gap:2px;min-height:0;overflow-x:hidden;overflow-y:auto}`,
      `.${SLUG}-group{position:relative}`,
      `.${SLUG}-group + .${SLUG}-group{margin-top:3px}`,
      `.${SLUG}-heading{position:sticky;top:0;z-index:1;margin:0;padding:4px 7px 2px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:500;line-height:16px;overflow-wrap:anywhere}`,
      `.${SLUG}-option{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:auto;min-width:100%;min-height:34px;padding:5px 7px;border:0;border-radius:var(--dsw-radius-md);outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:18px;text-align:left;cursor:pointer}`,
      `.${SLUG}-option:not(:disabled):hover, .${SLUG}-option:focus-visible, .${SLUG}-optionActive:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${SLUG}-option:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}`,
      `.${SLUG}-selected{background:transparent}`,
      `.${SLUG}-optionCopy{display:flex;flex:1;flex-direction:column;min-width:0}`,
      `.${SLUG}-modelName{overflow:hidden;color:inherit;font-size:13px;line-height:18px;font-weight:400;text-overflow:ellipsis;white-space:nowrap}`,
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
      `.${PANEL_SLUG}{position:relative;display:flex;align-items:center;min-width:0;font:inherit}`,
      `.${PANEL_SLUG}-chip{display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap}`,
      `.${PANEL_SLUG}-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${PANEL_SLUG}-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-business-primary,#6ea8fe);flex:none}`,
      `.${PANEL_SLUG}-dot.running{background:#f0b35c}`,
      `.${PANEL_SLUG}-dot.done{background:#58d29b}`,
      `.${PANEL_SLUG}-popover{box-sizing:border-box;position:fixed;width:min(640px,calc(100vw - 24px));max-height:min(480px,calc(100dvh - 24px));display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;z-index:1100;overflow:hidden}`,
      `.${PANEL_SLUG}-head{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#2a3442);font-weight:600}`,
      `.${PANEL_SLUG}-badge{font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary);border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:999px;padding:1px 7px}`,
      `.${PANEL_SLUG}-body{padding:10px 12px;overflow-y:auto;display:flex;flex-direction:column;gap:10px}`,
      `.${PANEL_SLUG}-secTitle{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--dsw-alias-label-tertiary);margin:0 0 4px}`,
      `.${PANEL_SLUG}-box{border:1px solid var(--dsw-alias-border-l2,#2a3442);border-radius:var(--dsw-radius-md);padding:8px 10px;background:var(--dsw-alias-bg-base,transparent)}`,
      `.${PANEL_SLUG}-taskRow{display:grid;grid-template-columns:28px 1fr auto;gap:6px;align-items:start;padding:4px 0;border-top:1px dashed var(--dsw-alias-border-l2,#2a3442)}`,
      `.${PANEL_SLUG}-taskRow:first-of-type{border-top:0}`,
      `.${PANEL_SLUG}-statusPill{font-size:10px;border-radius:999px;padding:1px 7px;border:1px solid var(--dsw-alias-border-l2,#2a3442);color:var(--dsw-alias-label-secondary);white-space:nowrap}`,
      `.${PANEL_SLUG}-statusPill.done{color:#58d29b;border-color:#2e6b52}`,
      `.${PANEL_SLUG}-statusPill.running{color:#f0b35c;border-color:#6b4e27}`,
      `.${PANEL_SLUG}-kv{display:grid;grid-template-columns:54px 1fr;gap:6px;padding:2px 0}`,
      `.${PANEL_SLUG}-k{color:var(--dsw-alias-label-tertiary);font-weight:600}`,
    ].join('');

    const icon = (size = 16) => h('svg', {
      width: size, height: size, viewBox: '0 0 20 20', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
    }, h('path', { d: 'M10 3v4m0 2v2m0 2v2M8 5h4m-6 6h8M6 11v3m8-3v3M3.5 14h5m3 0h5' }),
    h('circle', { cx: 3.5, cy: 14, r: 1 }), h('circle', { cx: 16.5, cy: 14, r: 1 }),
    h('circle', { cx: 6, cy: 17, r: 1 }), h('circle', { cx: 14, cy: 17, r: 1 }));

    const pathOf = (provider, model) => JSON.stringify([provider, model]);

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

      function ModelGate(props) {
        const isSubagent = props.useSession(s => s.subagent != null);
        const preset = props.useProjection('agentPreset');
        if (isSubagent || preset !== 'blackpigmodel') return null;
        return h(React.Fragment, null, h(SessionPanelChip, props), h(Picker, props));
      }

      function SessionPanelChip(props) {
        const { sessionId } = props;
        const [open, setOpen] = useState(false);
        const [data, setData] = useState(null);
        const [err, setErr] = useState(null);
        const [placement, setPlacement] = useState(null);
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

        useEffect(() => {
          panelTicket.current += 1;
          setOpen(false);
          setData(null);
          setErr(null);
        }, [sessionId]);

        useEffect(() => {
          mounted.current = true;
          refresh();
          const timer = setInterval(refresh, 3000);
          return () => { mounted.current = false; clearInterval(timer); };
        }, [refresh]);

        useEffect(() => {
          if (!open) return undefined;
          refresh();
          const place = () => {
            if (!pop.current || !anchor.current) return;
            const r = anchor.current.getBoundingClientRect();
            const w = pop.current.offsetWidth;
            const hgt = pop.current.offsetHeight;
            const edge = 12;
            setPlacement({
              left: Math.max(edge, Math.min(r.right - w, window.innerWidth - w - edge)),
              top: r.top - hgt - 8 >= edge ? r.top - hgt - 8 : Math.min(r.bottom + 8, window.innerHeight - hgt - edge),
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
          return () => {
            document.removeEventListener('pointerdown', docClick, true);
            document.removeEventListener('keydown', key, true);
            window.removeEventListener('resize', place);
          };
        }, [open, refresh]);

        const items = Array.isArray(data?.items) ? data.items : [];
        const runningCount = items.filter(it => it.status === 'checking' || (Array.isArray(it.workers) && it.workers.some(w => w.status === 'running'))).length;
        const doneCount = items.filter(it => it.status === 'answered').length;
        const dotCls = runningCount > 0 ? 'running' : (items.length > 0 && doneCount === items.length ? 'done' : '');
        const summary = err ? '读取失败' : (items.length === 0 ? '暂无派活' : `${runningCount} 运行中 · ${doneCount}/${items.length} 已完成`);
        const statusLabel = st => st === 'answered' ? '已完成' : st === 'checking' ? '进行中' : st === 'needs_user' ? '待用户' : st === 'deferred' ? '已暂缓' : st === 'dropped' ? '已放弃' : '待派活';

        return h('div', { className: PANEL_SLUG, ref: anchor, 'data-dsh-blackpig-panel': 'root' },
          h('button', {
            type: 'button',
            className: `${PANEL_SLUG}-chip`,
            'aria-expanded': open,
            'aria-label': `会话面板：${summary}`,
            onClick: () => setOpen(v => !v),
          },
          h('span', { className: `${PANEL_SLUG}-dot${dotCls ? ` ${dotCls}` : ''}` }),
          h('span', null, '会话'),
          h('span', { style: { opacity: 0.75 } }, summary)),
          open && createPortal(h('div', {
            ref: pop,
            role: 'dialog',
            'aria-label': '黑猪会话面板',
            className: `${PANEL_SLUG}-popover`,
            style: placement ? { left: placement.left, top: placement.top, visibility: 'visible' } : { left: 12, top: 12, visibility: 'hidden' },
          },
          h('div', { className: `${PANEL_SLUG}-head` },
            h('span', null, '会话面板'),
            h('span', { className: `${PANEL_SLUG}-badge` }, '仅派活'),
            h('span', { style: { marginLeft: 'auto', fontWeight: 400, opacity: 0.7, fontSize: 11 } }, String(sessionId).slice(0, 12))),
          h('div', { className: `${PANEL_SLUG}-body` },
            err && h('div', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary)' } }, `读取失败：${err}`),
            h('div', null,
              h('div', { className: `${PANEL_SLUG}-secTitle` }, '原始请求'),
              h('div', { className: `${PANEL_SLUG}-box` }, data?.originalRequest || '（暂无）')),
            h('div', null,
              h('div', { className: `${PANEL_SLUG}-secTitle` }, '已派活任务'),
              h('div', { className: `${PANEL_SLUG}-box` },
                items.length === 0
                  ? h('div', { style: { opacity: 0.7 } }, '暂无已派活任务。未派活的纯讨论不会出现在这里。')
                  : items.map(it => {
                    const workers = Array.isArray(it.workers) ? it.workers : [];
                    const workerText = workers.length === 0 ? '无 worker' : workers.map(w => `${String(w.childSessionId).slice(0, 8)} · ${w.status}`).join('，');
                    const distinctRequests = [...new Set(items.map(x => x?.request).filter(Boolean))];
                    const stCls = it.status === 'answered' ? 'done' : (it.status === 'checking' ? 'running' : '');
                    return h('div', { key: it.id, className: `${PANEL_SLUG}-taskRow` },
                      h('span', { style: { opacity: 0.7 } }, it.id),
                      h('div', null,
                        h('div', null, it.text),
                        (distinctRequests.length > 1 && it.request) && h('div', { style: { opacity: 0.65, fontSize: 11 } }, `来源：${it.request}`),
                        h('div', { style: { opacity: 0.7, fontSize: 11 } }, workerText),
                        (it.basis || it.reason) && h('div', { style: { marginTop: 4 } },
                          it.basis && h('div', { className: `${PANEL_SLUG}-kv` }, h('span', { className: `${PANEL_SLUG}-k` }, '依据'), h('span', null, it.basis)),
                          it.reason && h('div', { className: `${PANEL_SLUG}-kv` }, h('span', { className: `${PANEL_SLUG}-k` }, '理由'), h('span', null, it.reason)))),
                      h('span', { className: `${PANEL_SLUG}-statusPill${stCls ? ` ${stCls}` : ''}` }, statusLabel(it.status)));
                  }))))), document.body));
      }

      function Picker(props) {
        const { sessionId, locked = false } = props;
        const [override, setOverride] = useState(null);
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
          setPending(value => value + 1);
          call('get', { sessionId }).then(data => {
            if (!mounted.current || ticket !== readTicket.current) return;
            setOverride(selectionOf(data?.selection));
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
          const models = ctx.remote?.models;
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
        const catalogShownReady = sharedReady || directCatalogReady;
        const unavailable = catalogShownReady && selected !== null && currentChoice === undefined ? selected : null;
        const catalogLoading = !catalogShownReady && catalog === null;
        const catalogFailed = !catalogShownReady && catalog === undefined;
        const loadingOverride = !overrideLoaded && pending > 0;
        let currentText;
        if (loadingOverride) currentText = '正在读取…';
        else if (currentChoice) currentText = currentChoice.name;
        else if (unavailable) currentText = `${unavailable.provider}/${unavailable.model}`;
        else if (catalogLoading) currentText = '正在读取模型目录…';
        else if (!overrideLoaded) currentText = '读取失败，点击重试';
        else currentText = '当前模型未知';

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
          menuItems.push(h('button', {
            key: 'model', type: 'button', role: 'menuitem', className: `${SLUG}-cell`,
            onClick: () => drill('model'),
          },
          h('span', { className: `${SLUG}-cellLabel` }, '模型'),
          h('span', { className: `${SLUG}-cellValue` }, currentChoice ? currentChoice.name : currentText),
          chevronRight()));
          if (reasoning !== undefined) {
            menuItems.push(h('button', {
              key: 'effort', type: 'button', role: 'menuitem', className: `${SLUG}-cell`,
              onClick: () => drill('effort'),
            },
            h('span', { className: `${SLUG}-cellLabel` }, '推理等级'),
            h('span', { className: `${SLUG}-cellValue` }, effortLabel ?? ''),
            chevronRight()));
          }
          menuItems.push(h('p', { key: 'help', id: helpId, className: `${SLUG}-help` },
            override === null ? '当前跟随大脑模型与推理等级；只影响以后新建的子代理。' : '只影响以后新建的子代理；已有子代理保持原设置。'));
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
        const triggerEffort = effortLabel === undefined ? '' : ` · ${effortLabel}`;
        const triggerText = `${currentText}${triggerEffort}`;
        const menuLabel = pane === 'model' ? '模型' : pane === 'effort' ? '推理等级' : '模型与推理等级';

        return h('div', { className: SLUG, ref: anchor, 'data-dsh-blackpig-submodel': 'root' },
          h('button', {
            ref: trigger, type: 'button',
            title: error
              ? `子代理模型：${error}。点击重试。`
              : `子代理模型：${triggerText}。只对当前会话以后新建的子代理生效；未手选时跟随大脑当前模型与推理等级；已有子代理保持原设置。`,
            'aria-label': `子代理模型：${triggerText}`,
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
                refreshCatalog(false);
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
          h('span', { className: `${SLUG}-text`, style: { maxWidth: 100 } }, currentText),
          h('svg', { className: `${SLUG}-chevron`, width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none',
            'aria-hidden': true, style: { transform: open ? 'rotate(180deg)' : undefined } },
            h('path', { d: 'm3 4.5 3 3 3-3', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))),
          h('span', { role: 'alert', style: suddenStyle }, error ?? ''),
          open && createPortal(h('div', {
            ref: menu, id: menuId, role: pane === 'model' ? 'group' : 'menu', 'aria-label': menuLabel,
            className: `${SLUG}-menu${pane === 'root' ? ` ${SLUG}-settingsMenu` : ''}`,
            style: placement ? { left: placement.left, top: placement.top, visibility: 'visible' }
              : { left: 12, top: 12, visibility: 'hidden' },
            onMouseDown: event => {
              const target = event.target;
              if (target?.closest?.('button') != null) { event.preventDefault(); return; }
              if (target?.closest?.('input, select, textarea, a[href], [role="button"], [contenteditable], [tabindex]') === null) event.preventDefault();
            },
          }, menuItems), document.body));
      }

      function readyIcon() {
        return h('span', { className: `${SLUG}-check`, 'aria-hidden': true }, h('svg', {
          width: 14, height: 14, viewBox: '0 0 14 14', fill: 'none',
        }, h('path', { d: 'm2.5 7.2 2.8 2.8 6.2-6.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' })));
      }

      ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT, id: 'blackpig-subagent-model:selector', order: 0,
      }, ModelGate));
    }

    // Local visual hiding only; accessible errors remain live.
    const suddenStyle = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' };

    exports.inject = ['slots', 'connection', 'remote', 'remote.models'];
    exports.apply = apply;
    return module.exports;
  },
});
