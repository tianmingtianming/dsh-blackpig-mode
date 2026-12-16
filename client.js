window.__ModuleLoader__.load({
  id: 'dsh-blackpig-mode',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React;

    const CHANNEL = '/blackpig-subagent-model';
    const SLOT = 'conversation.input.right';
    const SLUG = 'dsh-blackpig-submodel';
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
      `.${SLUG}-trigger{display:flex;align-items:center;gap:4px;min-width:0;max-width:220px;height:28px;padding:0 4px 0 6px;border:0;border-radius:var(--dsw-radius-sm);outline:none;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer}`,
      `.${SLUG}-trigger:not(.${SLUG}-plain){background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${SLUG}-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${SLUG}-trigger:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}`,
      `.${SLUG}-trigger:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}`,
      `.${SLUG}-trigger:not(.${SLUG}-plain) .${SLUG}-tag{color:var(--dsw-alias-label-secondary);font-weight:600}`,
      `.${SLUG}-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
      `.${SLUG}-icon{display:flex;flex:none;opacity:.74}`,
      `.${SLUG}-chevron{flex:none;color:var(--dsw-alias-label-caption);transition:transform 120ms ease}`,
      `.${SLUG}-menu{box-sizing:border-box;position:fixed;margin:0;padding:4px;display:flex;flex-direction:column;gap:2px;width:min(280px,calc(100vw - 24px));max-height:min(370px,calc(100dvh - 24px));overflow-y:auto;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;z-index:1100}`,
      `.${SLUG}-heading{margin:0;padding:6px 8px 3px;color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:500;line-height:16px;overflow-wrap:anywhere}`,
      `.${SLUG}-option{display:flex;align-items:center;gap:8px;flex:none;width:100%;min-height:34px;padding:6px 8px;border:0;border-radius:var(--dsw-radius-md);outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;line-height:18px;text-align:left;cursor:pointer}`,
      `.${SLUG}-option:not(:disabled):hover, .${SLUG}-option:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${SLUG}-option:focus-visible{box-shadow:inset 0 0 0 1px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}`,
      `.${SLUG}-option:disabled{color:var(--dsw-alias-label-tertiary);cursor:wait}`,
      `.${SLUG}-option[aria-checked=true]{font-weight:500}`,
      `.${SLUG}-optionName{min-width:0;flex:1;overflow-wrap:anywhere}`,
      `.${SLUG}-check{display:grid;place-items:center;flex:none;width:16px;color:var(--dsw-alias-label-primary)}`,
      `.${SLUG}-status{margin:0;padding:3px 8px 6px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}`,
      `.${SLUG}-status.error{color:var(--dsw-alias-state-error-primary)}`,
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
      return { provider: value.provider, model: value.model };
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

      function ModelGate(props) {
        const snap = props.useSession();
        const isSubagent = snap?.subagent != null;
        const preset = props.useProjection('agentPreset');
        if (isSubagent || preset !== 'blackpigmodel') return null;
        return h(Picker, props);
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
        const anchor = useRef(null);
        const trigger = useRef(null);
        const menu = useRef(null);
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
          onClose.current = () => { setOpen(false); trigger.current?.focus(); };
          const docClick = event => {
            if (!anchor.current?.contains(event.target)) onClose.current?.();
          };
          const key = event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose.current?.(); return; }
            if (!SCROLL_KEYS.has(event.key) || menu.current?.contains(event.target)) return;
            const buttons = [...menu.current.querySelectorAll('button:not(:disabled)')];
            if (buttons.length === 0) return;
            const index = buttons.indexOf(trigger.current);
            const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : event.key === 'Home' ? -index : event.key === 'End' ? buttons.length - index - 1 : event.key === 'PageDown' ? 5 : -5;
            event.preventDefault();
            buttons[Math.max(0, Math.min(buttons.length - 1, index + step))]?.focus({ preventScroll: true });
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
            onClose.current = null;
          };
        }, [open]);

        if (!sessionId) return null;

        const busy = pending > 0 || locked;
        const sharedReady = sharedState !== null && sharedState !== undefined
          && Array.isArray(sharedState.groups)
          && (sharedState.groups.length > 0 || sharedState.status === 'ready' || sharedState.status === 'selecting');
        const directCatalogReady = catalog !== null && catalog !== undefined && Array.isArray(catalog.groups);
        const shownGroups = sharedReady ? sharedState.groups : directCatalogReady ? catalog.groups : [];
        const groups = orderModelProviders(shownGroups);
        const options = [];
        for (const group of groups) {
          if (!group || typeof group.id !== 'string') continue;
          const providerName = group.name || group.id;
          for (const model of Array.isArray(group.models) ? group.models : []) {
            if (!model || typeof model.id !== 'string') continue;
            options.push({
              key: pathOf(group.id, model.id),
              provider: group.id,
              providerName,
              model: model.id,
              name: model.name || model.id,
            });
          }
        }
        const sharedCurrent = sharedReady ? selectionOf(sharedState.current) : null;
        const brain = sharedCurrent ?? brainSelectionOf(modelSelection, catalog);
        const selected = override ?? brain;
        const selectedKey = selected === null ? null : pathOf(selected.provider, selected.model);
        const currentOption = selectedKey === null ? undefined : options.find(option => option.key === selectedKey);
        const catalogShownReady = sharedReady || directCatalogReady;
        const unavailable = catalogShownReady && selected !== null && currentOption === undefined ? selected : null;
        const catalogLoading = !catalogShownReady && catalog === null;
        const catalogFailed = !catalogShownReady && catalog === undefined;
        const loadingOverride = !overrideLoaded && pending > 0;
        let currentText;
        if (loadingOverride) currentText = '正在读取…';
        else if (currentOption) currentText = currentOption.name;
        else if (unavailable) currentText = `${unavailable.provider}/${unavailable.model}`;
        else if (catalogLoading) currentText = '正在读取模型目录…';
        else if (!overrideLoaded) currentText = '读取失败，点击重试';
        else currentText = '当前模型未知';

        const update = async selection => {
          if (!selection || busy) return;
          setError(null);
          setOpen(false);
          trigger.current?.focus();
          const ticket = ++saveTicket.current;
          readTicket.current += 1;
          setPending(value => value + 1);
          try {
            await call('set', { sessionId, selection: { provider: selection.provider, model: selection.model } });
            if (!mounted.current || ticket !== saveTicket.current) return;
            setOverride({ provider: selection.provider, model: selection.model });
            setOverrideLoaded(true);
          } catch {
            if (mounted.current && ticket === saveTicket.current) setError('未能保存子代理模型设置，请重试');
          } finally {
            if (mounted.current) setPending(value => Math.max(0, value - 1));
          }
        };

        const idSuffix = String(sessionId).replace(/[^A-Za-z0-9_-]/g, '_');
        const menuId = `dsh-blackpig-submodel-menu-${idSuffix}`;
        const helpId = `dsh-blackpig-submodel-help-${idSuffix}`;
        const menuItems = [];
        if (unavailable) {
          menuItems.push(h('div', { key: 'current-heading', className: `${SLUG}-heading`, role: 'presentation' }, '当前模型（不在模型目录）'));
          menuItems.push(h('div', {
            key: `current|${selectedKey}`, role: 'menuitemradio', 'aria-checked': 'true', 'aria-disabled': 'true',
            className: `${SLUG}-option`, style: { cursor: 'default' },
          }, h('span', { className: `${SLUG}-optionName` }, `${unavailable.provider}/${unavailable.model}`), readyIcon()));
        }
        for (const [groupIndex, group] of groups.entries()) {
          if (!group || typeof group.id !== 'string') continue;
          const models = Array.isArray(group.models) ? group.models : [];
          if (models.length === 0) continue;
          menuItems.push(h('div', { key: `heading:${group.id}:${groupIndex}`, className: `${SLUG}-heading`, role: 'presentation' }, group.name || group.id));
          for (const option of options.filter(item => item.provider === group.id)) {
            const isSelected = option.key === selectedKey;
            menuItems.push(h('button', {
              key: option.key, type: 'button', role: 'menuitemradio',
              'aria-checked': isSelected, tabIndex: isSelected ? 0 : -1, disabled: busy,
              className: `${SLUG}-option`, onMouseDown: event => event.preventDefault(),
              onClick: () => { void update(option); },
            }, h('span', { className: `${SLUG}-optionName` }, option.name),
            isSelected && readyIcon()));
          }
        }
        if (catalogLoading) menuItems.push(h('p', { role: 'status', className: `${SLUG}-status`, key: 'loading' }, '正在读取模型目录…'));
        if (catalogFailed) menuItems.push(h('p', { role: 'alert', className: `${SLUG}-status error`, key: 'catalog-error' }, '模型目录暂不可用，请稍后重试。'));
        menuItems.push(h('p', { key: 'help', id: helpId, className: `${SLUG}-status` },
          override === null ? '当前跟随大脑模型；只影响以后新建的子代理。' : '只影响以后新建的子代理；已有子代理保持原设置。'));

        return h('div', { className: SLUG, ref: anchor, 'data-dsh-blackpig-submodel': 'root' },
          h('button', {
            ref: trigger, type: 'button',
            title: error
              ? `子代理模型：${error}。点击重试。`
              : `子代理模型：${currentText}。只对当前会话以后新建的子代理生效；未手选时跟随大脑当前模型；已有子代理保持原设置。`,
            'aria-label': `子代理模型：${currentText}`,
            'aria-haspopup': 'menu', 'aria-expanded': open,
            'aria-controls': open ? menuId : undefined,
            'aria-describedby': open ? helpId : undefined,
            disabled: busy,
            className: `${SLUG}-trigger`,
            onMouseDown: event => event.preventDefault(),
            onClick: () => {
              if (busy) return;
              if (!open && !overrideLoaded && error) { void readOverride(); return; }
              if (!open) refreshCatalog(false);
              setOpen(value => !value);
              setError(null);
            },
          },
          h('span', { className: `${SLUG}-icon`, 'aria-hidden': true }, icon(15)),
          h('span', { className: `${SLUG}-tag` }, '子代理'),
          h('span', { className: `${SLUG}-text`, style: { maxWidth: 156 } }, currentText),
          h('svg', { className: `${SLUG}-chevron`, width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none',
            'aria-hidden': true, style: { transform: open ? 'rotate(180deg)' : undefined } },
            h('path', { d: 'm3 4.5 3 3 3-3', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))),
          h('span', { role: 'alert', style: suddenStyle }, error ?? ''),
          open && h('div', {
            ref: menu, id: menuId, role: 'menu', 'aria-label': '选择子代理模型',
            className: `${SLUG}-menu`, style: placement ? { left: placement.left, top: placement.top, visibility: 'visible' }
              : { left: 12, top: 12, visibility: 'hidden' }, onMouseDown: event => event.preventDefault(),
          }, menuItems));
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
