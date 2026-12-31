/**
 * Host half of the Black Pig Mode subagent-model dropdown.
 *
 * A root conversation running the `blackpigmodel` preset can save one
 * provider/model override, optionally with a reasoning effort. Every newly
 * created delegate in that root's
 * delegation chain is recorded first (durably). Only a depth-1 direct child of
 * the root receives the override, before its first model request; deeper
 * delegates keep native inheritance from their direct parent. With no override
 * nothing is written to any agent.
 *
 * The same saved effort also caps coordinator-controlled dispatches: the preset
 * layer reads it through `readCallerEffortCeiling()` (read-only) and enforces
 * it with the pure policy in `blackpig-effort-ceiling.mjs`. That module is a
 * leaf on purpose — this profile-layer module never imports the preset layer.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { taskListOf, legacyRequestForTurn, requirementOutputOf, requirementsOf, noteRequirementActivity } from './blackpig-task-list.mjs';
import { ceilingOfOverride } from './blackpig-effort-ceiling.mjs';
import { budgetSummaryOf, budgetOf, budgetOverLimit } from './blackpig-budget.mjs';

export const name = 'blackpig-subagent-model';
export const inject = [];

export const CHANNEL = '/blackpig-subagent-model';
export const PANEL_CHANNEL = '/blackpig-session-panel';
export const FORMAT = 'dsh-blackpig-mode/subagent-model-overrides';
export const FORMAT_VERSION = 3;
export const DATA_CATEGORY = 'data';
export const CHANGED_EVENT = 'blackpig-subagent-model/changed';

const PRESET_ID = 'blackpigmodel';
const MAX_ID_LENGTH = 256;
const MAX_POOL_MODELS = 32;
const MAX_NOTE_LENGTH = 80;
const MAX_PRICE = 100000;
const PRICE_CURRENCIES = ['USD', 'CNY'];
// Root lookup follows persisted parentSession links only a bounded number of
// hops. A normal delegation chain is much shorter; anything deeper falls back
// to the direct parent rather than risking an unbounded or cyclic walk.
const MAX_PARENT_WALK = 64;
const STATE_DIR_PARTS = [DATA_CATEGORY, 'dsh-blackpig-mode', 'subagent-models'];
const EMPTY_STATE = () => ({ overrides: new Map(), seen: new Set(), pool: new Map(), selections: new Map() });

function modelKeyOf(provider, model) {
  return JSON.stringify([provider, model]);
}

// A pool price is informational only (never enters prompts or selections).
// Numbers must be plain JSON decimals: finite, 0..100000, at most 4 decimals,
// no negative zero and no exponent spelling. Currency is required and exact.
function priceValueOf(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Object.is(value, -0)) return false;
  if (value < 0 || value > MAX_PRICE) return false;
  const text = String(value);
  if (/[eE]/.test(text)) return false;
  const dot = text.indexOf('.');
  return dot === -1 || text.length - dot - 1 <= 4;
}

function priceOf(value) {
  if (!isRecord(value)) return null;
  if (!Object.keys(value).every(key => key === 'input' || key === 'output' || key === 'currency')) return null;
  if (!PRICE_CURRENCIES.includes(value.currency)) return null;
  const price = { currency: value.currency };
  for (const key of ['input', 'output']) {
    if (value[key] !== undefined) {
      if (!priceValueOf(value[key])) return null;
      price[key] = value[key];
    }
  }
  // Both numbers empty: the field is omitted instead of storing an empty price.
  if (price.input === undefined && price.output === undefined) return null;
  return price;
}

function priceCopy(price) {
  if (!isRecord(price)) return undefined;
  if (price.currency !== 'USD' && price.currency !== 'CNY') return undefined;
  const copy = { currency: price.currency };
  if (typeof price.input === 'number' && Number.isFinite(price.input)) copy.input = price.input;
  if (typeof price.output === 'number' && Number.isFinite(price.output)) copy.output = price.output;
  return copy.input === undefined && copy.output === undefined ? undefined : copy;
}

function samePrice(left, right) {
  if (left === undefined || right === undefined) return left === right;
  return left.currency === right.currency && left.input === right.input && left.output === right.output;
}

function poolEntryOf(value) {
  if (!isRecord(value)) return null;
  if (!Object.keys(value).every(key => key === 'provider' || key === 'model' || key === 'reasoningEffort' || key === 'note' || key === 'price')) return null;
  if (!isValueId(value.provider) || !isValueId(value.model)) return null;
  if (value.reasoningEffort !== undefined
    && (typeof value.reasoningEffort !== 'string' || value.reasoningEffort.length === 0)) return null;
  let note;
  if (value.note !== undefined) {
    if (typeof value.note !== 'string') return null;
    note = value.note.trim();
    if (note.length > MAX_NOTE_LENGTH || /[\u0000-\u001f\u007f]/.test(note)) return null;
  }
  let price;
  if (value.price !== undefined) {
    price = priceOf(value.price);
    if (price === null) return null;
  }
  return {
    provider: value.provider,
    model: value.model,
    ...(typeof value.reasoningEffort === 'string' ? { reasoningEffort: value.reasoningEffort } : {}),
    ...(note !== undefined && note !== '' ? { note } : {}),
    ...(price !== undefined ? { price } : {}),
  };
}

function poolCopy(state) {
  return [...state.pool.values()].map(entry => {
    const price = priceCopy(entry.price);
    return {
      provider: entry.provider,
      model: entry.model,
      ...(typeof entry.reasoningEffort === 'string' ? { reasoningEffort: entry.reasoningEffort } : {}),
      ...(typeof entry.note === 'string' && entry.note !== '' ? { note: entry.note } : {}),
      ...(price !== undefined ? { price } : {}),
    };
  });
}

// One entry of a per-session pool selection: a model that must exist in the
// global pool, with an optional per-session reasoning effort override. Notes
// are never per-session; they stay on the global pool entry.
function selectionEntryOf(value) {
  if (!isRecord(value)) return null;
  if (!Object.keys(value).every(key => key === 'provider' || key === 'model' || key === 'reasoningEffort')) return null;
  if (!isValueId(value.provider) || !isValueId(value.model)) return null;
  if (value.reasoningEffort !== undefined
    && (typeof value.reasoningEffort !== 'string' || value.reasoningEffort.length === 0)) return null;
  return {
    provider: value.provider,
    model: value.model,
    ...(typeof value.reasoningEffort === 'string' ? { reasoningEffort: value.reasoningEffort } : {}),
  };
}

function selectionCopy(entries) {
  return entries.map(entry => ({
    provider: entry.provider,
    model: entry.model,
    ...(typeof entry.reasoningEffort === 'string' ? { reasoningEffort: entry.reasoningEffort } : {}),
  }));
}

function normalizeSelectionInput(models) {
  if (!Array.isArray(models) || models.length > MAX_POOL_MODELS) return null;
  const out = [];
  const keys = new Set();
  for (const raw of models) {
    const entry = selectionEntryOf(raw);
    if (entry === null) return null;
    const key = modelKeyOf(entry.provider, entry.model);
    if (keys.has(key)) return null;
    keys.add(key);
    out.push(entry);
  }
  return out;
}

// The pool a given root session actually sees: its saved selection filters the
// global pool (global order kept, unselected models dropped) and each selected
// entry's own reasoning effort replaces the global one. A missing or empty
// selection falls back to the whole global pool.
function sessionPoolCopy(state, sessionId) {
  const selection = state.selections.get(sessionId);
  if (!Array.isArray(selection) || selection.length === 0) return poolCopy(state);
  const chosen = new Map(selection.map(entry => [modelKeyOf(entry.provider, entry.model), entry]));
  const out = [];
  for (const entry of state.pool.values()) {
    const selected = chosen.get(modelKeyOf(entry.provider, entry.model));
    if (selected === undefined) continue;
    const price = priceCopy(entry.price);
    out.push({
      provider: entry.provider,
      model: entry.model,
      ...(typeof selected.reasoningEffort === 'string' ? { reasoningEffort: selected.reasoningEffort } : {}),
      ...(typeof entry.note === 'string' && entry.note !== '' ? { note: entry.note } : {}),
      ...(price !== undefined ? { price } : {}),
    });
  }
  return out;
}

function normalizePoolInput(models) {
  if (!Array.isArray(models) || models.length > MAX_POOL_MODELS) return null;
  const out = [];
  const keys = new Set();
  for (const raw of models) {
    const entry = poolEntryOf(raw);
    if (entry === null) return null;
    const key = modelKeyOf(entry.provider, entry.model);
    if (keys.has(key)) return null;
    keys.add(key);
    out.push(entry);
  }
  return out;
}

// ── Per-dispatch reasoning-effort bindings (bp-schedule) ────────────────────
// A dispatch reserves the child Session id itself (startActivation `childId`)
// and may set the complete selection through the official `agentOptions` start
// option. This process-wide registry remembers which child id was dispatched
// with an explicit reasoning effort, so the root dropdown override below can
// never replace that per-dispatch choice. Keyed by the reserved child Session
// id, one-shot, bounded and short-lived; never a shared "current dispatch"
// variable, so concurrent dispatches cannot be applied to the wrong child.
const DISPATCH_BINDINGS_KEY = Symbol.for('dsh-blackpig-mode:dispatch-model-bindings:v1');
const DISPATCH_BINDING_TTL_MS = 300000;
const DISPATCH_BINDING_MAX = 64;

function dispatchBindings() {
  let bag = globalThis[DISPATCH_BINDINGS_KEY];
  if (!isRecord(bag) || !(bag.bindings instanceof Map)) {
    bag = { bindings: new Map() };
    globalThis[DISPATCH_BINDINGS_KEY] = bag;
  }
  return bag.bindings;
}

function pruneDispatchBindings(map, now) {
  for (const [id, entry] of map) {
    if (!isRecord(entry) || typeof entry.at !== 'number' || now - entry.at > DISPATCH_BINDING_TTL_MS) map.delete(id);
  }
  while (map.size > DISPATCH_BINDING_MAX) {
    const first = map.keys().next();
    if (first.done === true) break;
    map.delete(first.value);
  }
}

/** Bind one reserved child Session id to the complete selection this dispatch applies. */
export function bindDispatchSelection(childId, selection) {
  if (!isId(childId) || !isSelection(selection)) return false;
  const bindings = dispatchBindings();
  pruneDispatchBindings(bindings, Date.now());
  bindings.set(childId, {
    provider: selection.provider,
    model: selection.model,
    ...(typeof selection.reasoningEffort === 'string' ? { reasoningEffort: selection.reasoningEffort } : {}),
    at: Date.now(),
  });
  return true;
}

/** Drop a binding that was never consumed (failed or aborted start). */
export function releaseDispatchSelection(childId) {
  if (!isId(childId)) return false;
  return dispatchBindings().delete(childId);
}

/** Take and remove the one-shot binding for a newly created child. */
export function takeDispatchSelection(childId) {
  if (!isId(childId)) return undefined;
  const bindings = dispatchBindings();
  pruneDispatchBindings(bindings, Date.now());
  const entry = bindings.get(childId);
  if (entry === undefined) return undefined;
  bindings.delete(childId);
  const selection = { provider: entry.provider, model: entry.model };
  if (typeof entry.reasoningEffort === 'string') selection.reasoningEffort = entry.reasoningEffort;
  return isSelection(selection) ? selection : undefined;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Mirrors dsh-subagent's delegationDepthOf: a resumed child can carry a fresh
// runtime depth while its header still has the persisted one. Use the larger
// of the valid values; an absent or malformed value contributes zero.
function delegationDepthOf(agent) {
  const persisted = agent?.session?.header?.delegationDepth;
  const runtime = agent?.options?.subagentDepth;
  const headerDepth = Number.isSafeInteger(persisted) && persisted >= 0 ? persisted : 0;
  const runtimeDepth = Number.isSafeInteger(runtime) && runtime >= 0 ? runtime : 0;
  return Math.max(headerDepth, runtimeDepth);
}

// Session ids are opaque file/directory-name material: reject path delimiters
// and controls. Provider ids and model ids are NOT paths: the host stores them
// as opaque strings (dsh-agent selectionSchema / subagent control:
// provider/model z.string().min(1)) and real catalog ids may contain '/' or
// multiple segments. Use isValueId for provider/model; never normalize, trim,
// cap or qualify them with a fallback here.
function isId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH
    && !/[\\/\u0000-\u001f\u007f]/.test(value) && value !== '.' && value !== '..'
    && value.trim().length === value.length;
}

function isValueId(value) {
  return typeof value === 'string' && value.length > 0;
}

// reasoningEffort is optional: an omitted value leaves the adapter/model
// default in charge, while a present value must be a string.
function isSelection(value) {
  if (!isRecord(value) || !isValueId(value.provider) || !isValueId(value.model)) return false;
  if (!Object.keys(value).every(key => key === 'provider' || key === 'model' || key === 'reasoningEffort')) return false;
  return value.reasoningEffort === undefined
    || (typeof value.reasoningEffort === 'string' && value.reasoningEffort.length > 0);
}

// Never qualify a known-provider/model value with a default or fallback provider:
// a missing or absent catalog is not evidence that the saved model is unavailable.
function offlineCopy(selection) {
  return selection === null ? null : {
    provider: selection.provider,
    model: selection.model,
    ...(typeof selection.reasoningEffort === 'string' ? { reasoningEffort: selection.reasoningEffort } : {}),
  };
}

function result(value) {
  return { ok: true, value };
}

function failure(code, message) {
  return { ok: false, error: { code, message, details: {} } };
}

function warn(ctx, message, error) {
  try {
    ctx.logger?.warn?.(`[blackpig-subagent-model] ${message}${error === undefined ? '' : `: ${String(error?.message ?? error)}`}`);
  } catch { /* A broken logger must not change lifecycle or persistence semantics. */ }
}

function toStoredState(raw) {
  if (!isRecord(raw) || raw.format !== FORMAT || (raw.version !== 1 && raw.version !== 2 && raw.version !== FORMAT_VERSION)
    || !Array.isArray(raw.selected) || !Array.isArray(raw.seen)) {
    throw new Error('expected format version 1, 2 or 3');
  }
  const allowedTop = raw.version === 1
    ? ['format', 'version', 'selected', 'seen']
    : ['format', 'version', 'selected', 'seen', 'pool', 'poolSelection'];
  if (!Object.keys(raw).every(key => allowedTop.includes(key))) {
    throw new Error('unexpected fields');
  }
  const state = EMPTY_STATE();
  let records = 0;
  for (const record of raw.selected) {
    records++;
    if (!Object.keys(record ?? {}).every(key => key === 'sessionId' || key === 'provider' || key === 'model' || key === 'reasoningEffort')
      || !isId(record.sessionId) || !isValueId(record.provider) || !isValueId(record.model)
      || (record.reasoningEffort !== undefined
        && (typeof record.reasoningEffort !== 'string' || record.reasoningEffort.length === 0))
      || state.overrides.has(record.sessionId)) {
      throw new Error('invalid or duplicate model selection');
    }
    state.overrides.set(record.sessionId, {
      provider: record.provider,
      model: record.model,
      ...(typeof record.reasoningEffort === 'string' ? { reasoningEffort: record.reasoningEffort } : {}),
    });
  }
  for (const id of raw.seen) {
    records++;
    if (!isId(id) || state.seen.has(id)) throw new Error('invalid or duplicate seen session ID');
    state.seen.add(id);
  }
  if (raw.version !== 1 && raw.poolSelection !== undefined) {
    if (!isRecord(raw.poolSelection)) throw new Error('invalid pool selection map');
    for (const [sessionId, entries] of Object.entries(raw.poolSelection)) {
      if (!isId(sessionId) || !Array.isArray(entries)) throw new Error('invalid pool selection entry');
      const normalized = normalizeSelectionInput(entries);
      if (normalized === null) throw new Error('invalid pool selection entry');
      state.selections.set(sessionId, normalized);
    }
  }
  if (raw.version === 1) {
    // Upgrade a v1 single root selection into a one-model pool without losing
    // the per-root override or its reasoning ceiling.
    for (const [, selection] of [...state.overrides.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)) {
      state.pool.set(modelKeyOf(selection.provider, selection.model), {
        provider: selection.provider,
        model: selection.model,
        ...(typeof selection.reasoningEffort === 'string' ? { reasoningEffort: selection.reasoningEffort } : {}),
      });
    }
  } else {
    if (!Array.isArray(raw.pool)) throw new Error('expected model pool');
    for (const candidate of raw.pool) {
      const entry = poolEntryOf(candidate);
      if (entry === null) throw new Error('invalid model pool entry');
      const key = modelKeyOf(entry.provider, entry.model);
      if (state.pool.has(key)) throw new Error('duplicate model pool entry');
      state.pool.set(key, entry);
    }
    for (const override of state.overrides.values()) {
      if (!state.pool.has(modelKeyOf(override.provider, override.model))) {
        throw new Error('override model is not in the model pool');
      }
    }
    // A session may only select models that exist in the global pool.
    for (const entries of state.selections.values()) {
      for (const entry of entries) {
        if (!state.pool.has(modelKeyOf(entry.provider, entry.model))) {
          throw new Error('selected model is not in the model pool');
        }
      }
    }
  }
  // Reject phantom entries hidden behind the ignored enumeration properties.
  if (records !== raw.selected.length + raw.seen.length) throw new Error('unexpected fields');
  return state;
}

function serialize(state) {
  const selected = [...state.overrides.entries()]
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([sessionId, selection]) => ({ sessionId, ...selection }));
  const poolSelection = {};
  for (const sessionId of [...state.selections.keys()].sort()) {
    const entries = state.selections.get(sessionId);
    if (Array.isArray(entries) && entries.length > 0) poolSelection[sessionId] = selectionCopy(entries);
  }
  return `${JSON.stringify({ format: FORMAT, version: FORMAT_VERSION,
    selected, seen: [...state.seen].sort(), pool: poolCopy(state), poolSelection }, null, 2)}\n`;
}

async function replaceFile(path, contents) {
  const temporary = join(`${path}.${process.pid}.${randomUUID()}.tmp`);
  let handle;
  let created = false;
  try {
    handle = await open(temporary, 'wx', 0o600);
    created = true;
    await handle.writeFile(contents, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, path);
    created = false;
  } finally {
    if (handle !== undefined) await handle.close().catch(() => {});
    // Failed atomic-write temp files are not user data; production data
    // (including corrupt stores) is never silently replaced.
    if (created) {
      try { await unlink(temporary); } catch { /* Preserve the original write error. */ }
    }
  }
}

/**
 * Read the saved root dropdown selection without writing anything. Returns
 * null when there is no override or the store cannot be read (in both cases
 * the host would inject nothing, so normal inheritance applies).
 */
export async function readRootModelOverride(ctx, sessionId) {
  if (!isId(sessionId)) return null;
  let directoryPath;
  try {
    let resolver;
    try { resolver = typeof ctx?.get === 'function' ? ctx.get('dshHomePath') : undefined; } catch { resolver = undefined; }
    if (typeof resolver !== 'function' && typeof ctx?.reflect?.get === 'function') {
      try {
        const reflected = ctx.reflect.get('dshHomePath', false);
        if (typeof reflected === 'function') resolver = reflected;
      } catch { /* treat as unavailable */ }
    }
    if (typeof resolver !== 'function') return null;
    directoryPath = resolver(...STATE_DIR_PARTS);
  } catch { return null; }
  if (typeof directoryPath !== 'string' || directoryPath === '') return null;
  try {
    const source = await readFile(join(directoryPath, 'overrides.json'), 'utf8');
    const state = toStoredState(JSON.parse(source.replace(/^\uFEFF/, '')));
    const override = state.overrides.get(sessionId);
    return override === undefined ? null : offlineCopy(override);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    return null;
  }
}

/**
 * Read the multi-select model pool as seen by one root session: the session's
 * saved selection filters the global pool (global order kept, unselected
 * models dropped; each selected entry may carry its own reasoning effort),
 * while the brain-reference note always comes from the global pool entry.
 * Missing/empty selection falls back to the whole global pool. Read-only; an
 * unreadable store behaves like an empty pool, exactly as no UI selection does.
 */
export async function readRootModelPool(ctx, sessionId) {
  if (!isId(sessionId)) return null;
  let directoryPath;
  try {
    let resolver;
    try { resolver = typeof ctx?.get === 'function' ? ctx.get('dshHomePath') : undefined; } catch { resolver = undefined; }
    if (typeof resolver !== 'function' && typeof ctx?.reflect?.get === 'function') {
      try {
        const reflected = ctx.reflect.get('dshHomePath', false);
        if (typeof reflected === 'function') resolver = reflected;
      } catch { /* treat as unavailable */ }
    }
    if (typeof resolver !== 'function') return null;
    directoryPath = resolver(...STATE_DIR_PARTS);
  } catch { return null; }
  if (typeof directoryPath !== 'string' || directoryPath === '') return null;
  try {
    const source = await readFile(join(directoryPath, 'overrides.json'), 'utf8');
    const state = toStoredState(JSON.parse(source.replace(/^\uFEFF/, '')));
    return sessionPoolCopy(state, sessionId);
  } catch {
    return null;
  }
}

/**
 * Resolve the model selection a brand-new delegate will actually run with:
 * the root's saved dropdown override for a direct child of that root, else the
 * parent's own current choice (normal inheritance). Read-only: never changes
 * the saved override, the parent, or any user default.
 */
export async function effectiveNewDelegateSelection(ctx, options = {}) {
  const { parent, callerSessionId, callerIsRoot } = options;
  let inherited = null;
  try {
    const raw = typeof parent?.model?.current === 'function' ? parent.model.current() : undefined;
    inherited = isSelection(raw) ? offlineCopy(raw) : null;
  } catch { inherited = null; }
  if (callerIsRoot === true && isId(callerSessionId)) {
    const override = await readRootModelOverride(ctx, callerSessionId);
    if (override !== null && isSelection(override)) return { ok: true, selection: override, source: 'root-override' };
  }
  if (inherited === null) {
    return {
      ok: false,
      code: 'model-unknown',
      message:
        'the provider/model for this dispatch is unknown (no saved root selection or parent model); ' +
        'reasoning_effort cannot be validated; nothing was dispatched',
    };
  }
  return { ok: true, selection: inherited, source: 'inherited' };
}

// ── Delegation-chain root + the user's reasoning-effort ceiling ──────────────

/** Read one persisted session header through a read-only observation lease. */
function observeHeader(ctx, sessionId, signal) {
  const query = ctx.get('sessionQuery') ?? ctx.sessionQuery;
  if (typeof query?.observeSession !== 'function') throw new Error('sessionQuery.observeSession is unavailable');
  const pending = query.observeSession(sessionId, {
    projectionMode: 'none', ...(signal === undefined ? {} : { signal }),
  });
  return Promise.resolve(pending).then(lease => {
    try {
      if (!isRecord(lease) || typeof lease[Symbol.dispose] !== 'function') throw new Error('observeSession did not return a disposable lease');
      const header = lease.header;
      if (!isRecord(header)) throw new Error('session observation has no header');
      return header;
    } finally {
      try { lease?.[Symbol.dispose]?.(); } catch { /* Release only; the header was already read. */ }
    }
  });
}

/**
 * Walk parentSession links from a delegate back to its non-subagent root.
 * Same rule the `agent/created` injection uses (see onCreated): only
 * origin:'subagent' links are followed; ordinary forks/side conversations end
 * the walk. Throws when the chain is missing, cyclic, mismatched or too deep.
 */
async function rootSessionIdOf(ctx, agent, signal) {
  const ownHeader = agent.session?.header;
  if (!isRecord(ownHeader) || ownHeader.id !== agent.id) throw new Error('agent session header is invalid');
  // A direct child (depth 1) whose parent is an ordinary root can be answered
  // from its own header without reading anything else. Deeper chains, or a
  // depth-1 child whose parent is itself a subagent (resumed with fresh
  // options), need the persisted parent headers.
  let parentId = ownHeader.parentSession;
  if (!isId(parentId)) throw new Error('subagent header has no parentSession');
  if (delegationDepthOf(agent) === 1) {
    // Peek only when a header is already in memory; never wake for the peek.
    try {
      const peek = ctx.get('sessions')?.get?.(parentId)?.header;
      if (isRecord(peek) && peek.id === parentId && peek.origin !== 'subagent') return { id: parentId };
    } catch { /* Fall through to the read-only observation walk. */ }
  }
  const visited = new Set([ownHeader.id]);
  let hops = 0;
  let currentId = parentId;
  while (hops < MAX_PARENT_WALK) {
    if (visited.has(currentId)) throw new Error('parentSession chain contains a cycle');
    visited.add(currentId);
    const header = await observeHeader(ctx, currentId, signal);
    if (header.id !== currentId) throw new Error('parentSession chain identity mismatch');
    hops++;
    if (header.origin !== 'subagent') return { id: currentId };
    if (!isId(header.parentSession)) throw new Error('subagent parent has no parentSession');
    currentId = header.parentSession;
  }
  throw new Error('parentSession chain is too deep');
}

/**
 * Read the user-selected child reasoning strength that caps this caller.
 *
 * The cap is the same store the subagent panel writes (`overrides.json`), keyed
 * by the delegation-chain ROOT of the caller: the caller itself when it is the
 * root, else the first non-subagent ancestor (the walk the depth-1 override
 * injection already uses). Read-only; never writes, resumes or wakes anything.
 *
 * FAIL-OPEN on purpose: a missing store, an override without `reasoningEffort`
 * (the user picked a model but left the effort to the model default), or a
 * chain that cannot be resolved all yield `ceiling: null`, which means "no cap
 * selected" and leaves behaviour byte-for-byte unchanged. `state` tells those
 * cases apart so a later wave can tighten the policy without changing this API.
 *
 * @param ctx - plugin context.
 * @param {object} [options]
 * @param [options.agent] - calling agent (used to tell a delegate from a root and to walk the chain).
 * @param [options.sessionId] - calling session id.
 * @param [options.signal] - abort signal.
 * @returns {Promise<{ceiling: {provider:string,model:string,effort:string}|null, state:'ceiling'|'no-caller'|'no-override'|'no-effort'|'root-unknown', rootSessionId:string}>}
 */
export async function readCallerEffortCeiling(ctx, options = {}) {
  const none = (state, rootSessionId = '') => ({ ceiling: null, state, rootSessionId });
  try {
    const sessionId = options?.sessionId;
    if (!isId(sessionId)) return none('no-caller');
    const agent = options?.agent;
    let rootSessionId = sessionId;
    let isDelegate = false;
    try {
      // The agent's own header decides "am I a delegate"; it does not depend on
      // which of the caller's ids (session.id / header.id / agent.id) was passed.
      const header = agent?.session?.header;
      const ownId = isRecord(header) && typeof agent?.id === 'string' && header.id === agent.id ? agent.id : '';
      isDelegate = ownId !== '' && (header.origin === 'subagent' || delegationDepthOf(agent) >= 1);
    } catch { isDelegate = false; }
    if (isDelegate) {
      try {
        const resolved = await rootSessionIdOf(ctx, agent, options?.signal);
        if (!isId(resolved?.id)) return none('root-unknown');
        rootSessionId = resolved.id;
      } catch (error) {
        warn(ctx, `could not resolve the delegation-chain root of ${sessionId}; the reasoning-effort ceiling is treated as unset`, error);
        return none('root-unknown');
      }
    }
    // A pool entry can carry its own reasoning effort, which acts as the
    // user's per-model ceiling. When the caller asks for a model explicitly,
    // prefer that model's saved ceiling; otherwise preserve the old per-root
    // override behaviour byte-for-byte.
    const requestedProvider = typeof options?.provider === 'string' ? options.provider : undefined;
    const requestedModel = typeof options?.model === 'string' ? options.model : undefined;
    if (requestedProvider !== undefined && requestedModel !== undefined) {
      const pool = await readRootModelPool(ctx, rootSessionId);
      if (Array.isArray(pool)) {
        const entry = pool.find(candidate => candidate.provider === requestedProvider && candidate.model === requestedModel);
        if (entry !== undefined) {
          const ceiling = ceilingOfOverride(entry);
          return ceiling === null
            ? none('no-effort', rootSessionId)
            : { ceiling, state: 'ceiling', rootSessionId };
        }
      }
    }
    const override = await readRootModelOverride(ctx, rootSessionId);
    if (override === null) return none('no-override', rootSessionId);
    const ceiling = ceilingOfOverride(override);
    if (ceiling === null) return none('no-effort', rootSessionId);
    return { ceiling, state: 'ceiling', rootSessionId };
  } catch {
    return none('root-unknown');
  }
}

export function apply(ctx) {
  let path;
  let state;
  let writeTail = Promise.resolve();
  let loaded;
  let disposed = false;
  const resolver = typeof ctx.get === 'function' ? ctx.get('dshHomePath') : undefined;
  const homePath = typeof resolver === 'function' ? resolver : undefined;
  const directory = () => homePath === undefined ? undefined : homePath(...STATE_DIR_PARTS);

  // Read at most once per activation. No empty file is written merely by loading.
  // Invalid/unsupported content stays on disk and blocks reads, sets and injections.
  // To recover, back up the store, then repair it or move it out of this directory.
  loaded = (async () => {
    const directoryPath = directory();
    if (directoryPath === undefined) throw new Error('the host dshHomePath provider is unavailable');
    path = join(directoryPath, 'overrides.json');
    let source;
    try {
      source = await readFile(path, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return EMPTY_STATE();
      throw error;
    }
    return toStoredState(JSON.parse(source.replace(/^\uFEFF/, '')));
  })();

  // Landing the in-memory snapshot is not a disk write. Disk writes occur only
  // via commitReplacing. A pending commit shares one FIFO tail, which is also
  // used by startup's one-time seen marker, so it cannot miss that marker.
  async function ensureState() {
    const current = await loaded;
    if (state === undefined) {
      if (disposed) throw new Error('plugin is shutting down');
      state = current;
    }
    return state;
  }

  function commitReplacing(mutator, validate) {
    const change = writeTail.then(async () => {
      const next = await ensureState();
      if (disposed || path === undefined) throw new Error('plugin is shutting down');
      if (!isRecord(next)) throw new Error('store load failed');
      const candidate = {
        overrides: new Map(next.overrides), seen: new Set(next.seen), pool: new Map(next.pool),
        selections: new Map([...next.selections].map(([id, entries]) => [id, selectionCopy(entries)])),
      };
      mutator(candidate);
      validate(candidate);
      await mkdir(dirname(path), { recursive: true });
      if (disposed) throw new Error('plugin is shutting down');
      await replaceFile(path, serialize(candidate));
      if (disposed || state === undefined) throw new Error('plugin is shutting down');
      state = candidate;
      if (typeof ctx.emit === 'function') ctx.emit(CHANGED_EVENT);
    });
    writeTail = change.catch(() => {});
    return change;
  }

  const set = (sessionId, selection, validate) => commitReplacing(next => {
    const entry = {
      provider: selection.provider,
      model: selection.model,
      ...(typeof selection.reasoningEffort === 'string' ? { reasoningEffort: selection.reasoningEffort } : {}),
    };
    const key = modelKeyOf(entry.provider, entry.model);
    const existing = next.pool.get(key);
    const keptPrice = priceCopy(existing?.price);
    next.pool.set(key, {
      ...entry,
      ...(typeof existing?.note === 'string' ? { note: existing.note } : {}),
      ...(keptPrice !== undefined ? { price: keptPrice } : {}),
    });
    next.overrides.set(sessionId, entry);
  }, validate);
  const clear = (sessionId, validate) => commitReplacing(next => { next.overrides.delete(sessionId); }, validate);
  const setPool = (models, validate) => commitReplacing(next => {
    next.pool = new Map(models.map(entry => [modelKeyOf(entry.provider, entry.model), entry]));
    // Prune every session selection down to the models that still exist in
    // the new global pool; an emptied selection reverts to the whole pool.
    for (const [sessionId, entries] of [...next.selections.entries()]) {
      const kept = entries.filter(entry => next.pool.has(modelKeyOf(entry.provider, entry.model)));
      if (kept.length === 0) next.selections.delete(sessionId);
      else next.selections.set(sessionId, kept);
    }
    // Keep every persisted root override inside the new global pool and sync
    // its effort to what that session sees (per-session effort wins).
    for (const [sessionId, override] of [...next.overrides.entries()]) {
      const entry = sessionPoolCopy(next, sessionId)
        .find(candidate => candidate.provider === override.provider && candidate.model === override.model);
      if (entry === undefined) { next.overrides.delete(sessionId); continue; }
      next.overrides.set(sessionId, {
        provider: entry.provider,
        model: entry.model,
        ...(typeof entry.reasoningEffort === 'string' ? { reasoningEffort: entry.reasoningEffort } : {}),
      });
    }
  }, validate);
  const setSelection = (sessionId, models, validate) => commitReplacing(next => {
    // A model picked from the catalog for this session is added to the global
    // pool (catalog) if missing; the selection itself stays per-session.
    for (const entry of models) {
      const key = modelKeyOf(entry.provider, entry.model);
      if (!next.pool.has(key)) next.pool.set(key, { provider: entry.provider, model: entry.model });
    }
    if (models.length === 0) next.selections.delete(sessionId);
    else next.selections.set(sessionId, selectionCopy(models));
  }, validate);

  function liveSessionOf(sessionId) {
    try {
      const session = ctx.get('sessions')?.get?.(sessionId);
      if (isRecord(session?.header)) return session;
    } catch { /* Fall through to the live agent registry. */ }
    try {
      const session = ctx.get('agents')?.get?.(sessionId)?.session;
      if (isRecord(session?.header)) return session;
    } catch { /* Fall through to the persisted observation path. */ }
    return undefined;
  }

  function livePresetOf(session) {
    try {
      const presets = ctx.get('agentPresets');
      if (typeof presets?.presetForSession !== 'function') return { known: false };
      const value = presets.presetForSession(session);
      if (value === null || typeof value === 'string') return { known: true, value };
      return { known: false };
    } catch (error) {
      return { known: false, error };
    }
  }

  async function observeSessionWithPreset(sessionId, signal) {
    const query = ctx.get('sessionQuery') ?? ctx.sessionQuery;
    if (typeof query?.observeSession !== 'function') throw new Error('sessionQuery.observeSession is unavailable');
    let lease;
    try {
      lease = await query.observeSession(sessionId, {
        projectionMode: 'all', ...(signal === undefined ? {} : { signal }),
      });
      if (!isRecord(lease) || !isRecord(lease.header)) throw new Error('session observation has no header');
      const header = lease.header;
      const values = lease.projections?.values;
      let preset;
      if (isRecord(values) && Object.prototype.hasOwnProperty.call(values, 'agentPreset')
        && values.agentPreset !== undefined) {
        preset = values.agentPreset;
      } else {
        // The projection is the authoritative current preset. Only when the
        // observation did not carry it may the persisted creation header be used.
        preset = header.agentPreset;
      }
      return { header, preset };
    } finally {
      try { lease?.[Symbol.dispose]?.(); } catch { /* A lease release failure must not leak into judgement. */ }
    }
  }

  async function sessionPresetInfo(sessionId, signal) {
    const live = liveSessionOf(sessionId);
    if (live !== undefined && live.header.id === sessionId) {
      const livePreset = livePresetOf(live);
      if (livePreset.known) return { header: live.header, preset: livePreset.value };
    }
    return observeSessionWithPreset(sessionId, signal);
  }

  // A usable root is a non-subagent session with no persisted/runtime
  // delegation depth, whose CURRENT preset (projection, not just its creation
  // header) is blackpigmodel. Unreadable or missing data fails closed.
  async function isBlackpigRoot(sessionId, signal) {
    let info;
    try {
      info = await sessionPresetInfo(sessionId, signal);
    } catch (error) {
      warn(ctx, `could not read the preset for session ${sessionId}`, error);
      return false;
    }
    const header = info?.header;
    if (!isRecord(header) || header.id !== sessionId) return false;
    if (header.origin === 'subagent') return false;
    if (Number.isSafeInteger(header.delegationDepth) && header.delegationDepth > 0) return false;
    return info.preset === PRESET_ID;
  }

  async function rpc(ctx, endpoint, payload) {
    if (!isRecord(payload) || !isId(payload.sessionId)) return failure('invalid-request', 'A valid sessionId is required.');
    if (endpoint === 'get' || endpoint === 'set' || endpoint === 'clear' || endpoint === 'set-pool' || endpoint === 'set-selection') {
      let allowed = false;
      try { allowed = await isBlackpigRoot(payload.sessionId); } catch { allowed = false; }
      if (!allowed) {
        return failure('not-allowed', 'Model overrides work only for blackpigmodel root sessions.');
      }
    }
    if (endpoint === 'get') {
      if (Object.keys(payload).length !== 1) return failure('invalid-request', 'get accepts only sessionId.');
      const state = await ensureState();
      return result({
        selection: offlineCopy(state.overrides.get(payload.sessionId) ?? null),
        pool: poolCopy(state),
        sessionPool: sessionPoolCopy(state, payload.sessionId),
      });
    }
    if (endpoint === 'set') {
      if (Object.keys(payload).length !== 2 || !isSelection(payload.selection)) {
        return failure('invalid-request', 'set requires sessionId and a selection `{ provider, model, reasoningEffort? }` with non-empty strings.');
      }
      const selection = { provider: payload.selection.provider, model: payload.selection.model };
      if (typeof payload.selection.reasoningEffort === 'string') selection.reasoningEffort = payload.selection.reasoningEffort;
      try {
        await set(payload.sessionId, selection, next => {
          const saved = next.overrides.get(payload.sessionId);
          if (saved?.provider !== selection.provider
            || saved?.model !== selection.model
            || saved?.reasoningEffort !== selection.reasoningEffort) throw new Error('selection was not persisted');
        });
        return result({ ok: true });
      } catch (error) {
        warn(ctx, 'could not save the override', error);
        return failure('save-failed', 'Could not write the subagent model override.');
      }
    }
    if (endpoint === 'clear') {
      if (Object.keys(payload).length !== 1) return failure('invalid-request', 'clear accepts only sessionId.');
      try {
        await clear(payload.sessionId, next => {
          if (next.overrides.has(payload.sessionId)) throw new Error('selection was not cleared');
        });
        return result({ ok: true });
      } catch (error) {
        warn(ctx, 'could not clear the override', error);
        return failure('save-failed', 'Could not write the subagent model override.');
      }
    }
    if (endpoint === 'set-pool') {
      if (Object.keys(payload).length !== 2 || !Object.prototype.hasOwnProperty.call(payload, 'models')) {
        return failure('invalid-request', 'set-pool requires sessionId and models: an array of {provider, model, optional reasoningEffort, optional note, optional price}.');
      }
      const models = normalizePoolInput(payload.models);
      if (models === null) {
        return failure('invalid-request', 'models: at most 32 unique provider/model entries; each allows provider, model, optional non-empty reasoningEffort, optional note <=80 chars, optional price {input?, output?, currency: USD|CNY} with 0-100000 numbers of at most 4 decimals.');
      }
      try {
        await setPool(models, next => {
          if (next.pool.size !== models.length) throw new Error('model pool was not persisted');
          for (const model of models) {
            const saved = next.pool.get(modelKeyOf(model.provider, model.model));
            if (saved === undefined || saved.reasoningEffort !== model.reasoningEffort || (saved.note ?? '') !== (model.note ?? '') || !samePrice(saved.price, model.price)) {
              throw new Error('model pool entry was not persisted');
            }
          }
          for (const override of next.overrides.values()) {
            if (!next.pool.has(modelKeyOf(override.provider, override.model))) throw new Error('override is outside the model pool');
          }
        });
        return result({ ok: true });
      } catch (error) {
        warn(ctx, 'could not save the model pool', error);
        return failure('save-failed', 'Could not write the model pool.');
      }
    }
    if (endpoint === 'set-selection') {
      if (Object.keys(payload).length !== 2 || !Object.prototype.hasOwnProperty.call(payload, 'models')) {
        return failure('invalid-request', 'set-selection requires sessionId and models: `{ provider, model, reasoningEffort? }` (notes stay global via set-pool).');
      }
      const models = normalizeSelectionInput(payload.models);
      if (models === null) {
        return failure('invalid-request', 'models: at most 32 unique provider/model entries; each allows provider, model, optional non-empty reasoningEffort.');
      }
      try {
        await setSelection(payload.sessionId, models, next => {
          const saved = next.selections.get(payload.sessionId) ?? [];
          if (saved.length !== models.length) throw new Error('model selection was not persisted');
          for (const model of models) {
            const found = saved.find(entry => entry.provider === model.provider && entry.model === model.model);
            if (found === undefined || found.reasoningEffort !== model.reasoningEffort) throw new Error('model selection entry was not persisted');
            if (!next.pool.has(modelKeyOf(model.provider, model.model))) throw new Error('selected model is outside the model pool');
          }
        });
        return result({ ok: true });
      } catch (error) {
        warn(ctx, 'could not save the model selection', error);
        return failure('save-failed', 'Could not write the model selection.');
      }
    }
    return failure('unknown-endpoint', 'Supported endpoints are get, set, clear, set-pool, and set-selection.');
  }

  ctx.effect(() => () => { disposed = true; }, 'blackpig-subagent-model: lifetime');

  // agent/created is announced from inside agents.create, before the subagent
  // runtime registers its ownership tree. Asking the subagent service for the
  // root there throws UNAUTHORIZED and must not be used. The root is resolved
  // from the child's own persisted header, walking only parentSession links of
  // origin:'subagent' sessions (`rootSessionIdOf` at module scope: the
  // reasoning-effort ceiling reader walks the same chain).
  async function onCreated(payload) {
    const { agent, source, signal } = payload ?? {};
    if (!agent || !isId(agent.id)) {
      if (agent?.session?.header?.origin === 'subagent' && delegationDepthOf(agent) >= 1) {
        warn(ctx, 'invalid delegating agent ID; skipping');
      }
      return;
    }
    // Only a delegate can receive this plugin's choice; a normal/root/side
    // conversation announcement is ignored without touching its model, history
    // or the store. A header marked origin:'subagent' or a positive delegation
    // depth marks a delegate to consider.
    const header = agent.session?.header;
    const depth = delegationDepthOf(agent);
    if (header?.origin !== 'subagent' && depth === 0) return;
    if (!isRecord(header) || header.id !== agent.id) return;
    // dsh-agent AgentModel.select calls the child's OWN session.append
    // synchronously; no Promise returned. dsh-agent announces serially, so
    // returning a Promise holds dispatch until the persisted seen marker is
    // written. Never call flush, followup, inject, submit, or any other wake API.
    if (source === 'resume') return;
    if (source !== 'startup') {
      warn(ctx, `unrecognized lifecycle source ${String(source)} for ${agent.id}; skipping`);
      return;
    }
    let current;
    try { current = await ensureState(); } catch (error) { warn(ctx, `state unavailable; skipping ${agent.id}`, error); return; }
    if (disposed) return;
    if (current.seen.has(header.id)) return; // Already handled in an earlier run.
    // Resolve the blackpig root for every new delegate so its seen marker can
    // be persisted. The root must be a non-subagent session whose current
    // preset is blackpigmodel; unreadable/other roots are skipped.
    let rootKey;
    try {
      rootKey = (await rootSessionIdOf(ctx, agent, signal)).id;
    } catch (error) {
      rootKey = header.parentSession;
      warn(ctx, `root lookup failed for ${agent.id}; using direct parent ${String(rootKey)}`, error);
    }
    if (disposed) return;
    if (!isId(rootKey)) return;
    let allowed = false;
    try { allowed = await isBlackpigRoot(rootKey, signal); } catch (error) { warn(ctx, `preset lookup failed for ${rootKey}`, error); }
    if (disposed) return;
    if (!allowed) return;
    // Only a depth-1 direct child of the root receives the root override. A
    // depth>=2 delegate must keep native inheritance from its direct parent:
    // if depth-1 was manually switched to D, depth-2 inherits D, not the root
    // override. All depths still persist seen before that decision is applied.
    // If this write fails, do not inject. Any later override for the root is
    // captured under the same FIFO commit queue, so the selected model is
    // consistent with what was written.
    const injectsRootOverride = depth === 1;
    // A per-dispatch choice (bound to this reserved child Session id) is already
    // applied through the official start `agentOptions`; take the one-shot
    // binding first so the root dropdown override can never replace that
    // per-dispatch reasoning effort.
    const dispatchSelection = takeDispatchSelection(header.id);
    let injection;
    try {
      await commitReplacing(next => {
        if (next.seen.has(header.id)) throw new Error('delegation was already recorded during startup');
        const override = next.overrides.get(rootKey);
        if (dispatchSelection !== undefined) {
          injection = dispatchSelection;
        } else if (injectsRootOverride && override !== undefined) {
          injection = {
            provider: override.provider,
            model: override.model,
            ...(typeof override.reasoningEffort === 'string' ? { reasoningEffort: override.reasoningEffort } : {}),
          };
        }
        next.seen.add(header.id);
      }, next => {
        if (!next.seen.has(header.id)) throw new Error('new delegation was not recorded');
      });
    } catch (error) {
      warn(ctx, `could not record the new delegation ${agent.id}; skipping injection`, error);
      return;
    }
    if (injection !== undefined && !disposed) {
      try {
        // Synchronous append only. Do not await, flush or wake anything: the
        // loop's initializeAgent awaits agent/created before its first request.
        agent.model.select(injection);
      } catch (error) {
        // The durable seen marker intentionally remains: this is a one-shot
        // injection and a later re-registration must not try again.
        warn(ctx, `injection failed for ${agent.id}; the seen marker remains`, error);
      }
    }
  }

  const listener = payload => onCreated(payload);
  // global:true bypasses the per-agent scope filter so announcements from
  // delegated agents (which run in their own child context) reach this plugin.
  if (typeof ctx.on === 'function') ctx.effect(() => ctx.on('agent/created', listener, { global: true }), 'blackpig-subagent-model: agent/created');
  else warn(ctx, 'agent/created events are unavailable');

  // Host RPC returns {ok:true,value:[endpoint's contract value]}; the Web carrier
  // strips the outer envelope. Endpoint values: get→{selection}, set→{ok:true},
  // clear→{ok:true}. Every endpoint authorizes the session as a blackpigmodel
  // root before reading or writing the per-session store.
  const handleRpc = async (endpoint, payload) => {
    if (disposed) return failure('unavailable', 'Plugin is shutting down.');
    try {
      return await rpc(ctx, endpoint, payload);
    } catch (error) {
      warn(ctx, `request ${String(endpoint)} failed`, error);
      return failure('storage-unavailable', 'The saved overrides could not be read.');
    }
  };

  function extractNoteParts(note) {
    if (typeof note !== 'string' || note.trim() === '') return null;
    return null;
  }

  async function panelState(sessionId) {
    const live = liveSessionOf(sessionId);
    let events;
    try { events = live?.snapshotEvents?.(); } catch { events = undefined; }
    if (!Array.isArray(events)) {
      try {
        const query = ctx.get('sessionQuery') ?? ctx.sessionQuery;
        const read = await query?.readSession?.(sessionId);
        if (Array.isArray(read?.events)) events = read.events;
      } catch { /* ignore */ }
    }
    const bucket = taskListOf(sessionId);
    const rawItems = Array.isArray(bucket?.items) ? bucket.items : [];
    // 真实运行态：面板状态以宿主 agents 注册表为准（send 后续派活可能把 worker 重新拉回
    // running，而任务清单缓存里仍是 reported/finished）。
    const liveAgentsForPanel = (() => {
      try { return (typeof ctx.get === 'function' ? ctx.get('agents') : undefined) ?? ctx.reflect?.get?.('agents', false); } catch { return undefined; }
    })();
    const liveRunningOf = (childId) => {
      try {
        const liveAgent = liveAgentsForPanel?.get?.(childId);
        if (liveAgent === undefined || liveAgent === null) return false;
        const liveStatus = typeof liveAgent.status === 'string' ? liveAgent.status : '';
        const fiberState = typeof liveAgent?.fiber?.state === 'string' ? liveAgent.fiber.state : '';
        return liveStatus === 'running' || fiberState === 'running';
      } catch { return false; }
    };
    const items = rawItems.map(item => {
      const workers = Array.isArray(item?.workers) ? item.workers.map(w => ({
        childSessionId: String(w?.childSessionId ?? ''),
        status: liveRunningOf(String(w?.childSessionId ?? '')) ? 'running' : String(w?.status ?? 'running'),
        ...(Number.isFinite(w?.startedAt) ? { startedAt: w.startedAt } : {}),
        ...(Number.isFinite(w?.settledAt) ? { settledAt: w.settledAt } : {}),
        ...(() => {
          const budget = budgetSummaryOf(String(w?.childSessionId ?? ''));
          if (budget === undefined) return {};
          return { budget, budgetStopped: budgetOverLimit(budgetOf(String(w?.childSessionId ?? ''))) === true || w?.budgetStopped === true };
        })(),
        ...(Number.isFinite(w?.budgetStoppedAt) ? { budgetStoppedAt: w.budgetStoppedAt } : {}),
      })) : [];
      const bound = typeof item?.request === 'string' && item.request.trim() !== ''
        ? item.request.trim()
        : legacyRequestForTurn(events, item?.firstSeenTurn);
      return {
        id: String(item?.id ?? ''),
        text: String(item?.text ?? ''),
        status: String(item?.status ?? 'open'),
        request: bound,
        parent: typeof item?.parent === 'string' && item.parent !== '' ? item.parent : '',
        lastActivityAt: Number.isFinite(item?.lastActivityAt) ? item.lastActivityAt : (Number.isFinite(item?.updatedAt) ? item.updatedAt : 0),
        ...(typeof item?.note === 'string' && item.note !== '' ? { note: item.note } : {}),
        workers,
      };
    });
    // 正在运行、但没有挂在任何任务条目 workers 里的子 worker（例如任务已结项、
    // worker 仍在跑，或刚被唤醒）：单列出来，避免面板漏看运行中的活。
    const attachedChildIds = new Set();
    for (const item of items) {
      for (const w of item.workers) {
        if (w.childSessionId !== '') attachedChildIds.add(w.childSessionId);
      }
    }
    const labelOfPanelAgent = (agent) => {
      try {
        const projections = (typeof ctx.get === 'function' ? ctx.get('sessionProjections') : undefined) ?? ctx.sessionProjections;
        const session = agent?.session;
        if (projections !== undefined && projections !== null && session !== undefined && session !== null
          && typeof projections.getProjections === 'function') {
          const label = projections.getProjections(session, ['subagent'])?.values?.subagent?.label;
          if (typeof label === 'string' && label !== '') return label;
        }
      } catch { /* label is optional */ }
      const header = agent?.session?.header ?? {};
      for (const key of ['label', 'title']) {
        if (typeof header[key] === 'string' && header[key] !== '') return header[key];
      }
      return '';
    };
    const unattachedRunning = [];
    let liveAgents = [];
    try { liveAgents = typeof liveAgentsForPanel?.list === 'function' ? liveAgentsForPanel.list() : []; } catch { liveAgents = []; }
    for (const agent of Array.isArray(liveAgents) ? liveAgents : []) {
      if (agent === null || typeof agent !== 'object') continue;
      const childId = String(agent?.id ?? '');
      if (childId === '' || childId === sessionId || attachedChildIds.has(childId)) continue;
      const status = typeof agent.status === 'string' ? agent.status : '';
      const fiberState = typeof agent?.fiber?.state === 'string' ? agent.fiber.state : '';
      if (status !== 'running' && fiberState !== 'running') continue;
      let node = agent;
      let underThisRoot = false;
      for (let depth = 0; depth < 32 && node !== null && typeof node === 'object'; depth += 1) {
        const header = node?.session?.header ?? {};
        const parentId = typeof header.parentSession === 'string' ? header.parentSession : '';
        if (parentId === '') break;
        if (parentId === sessionId) { underThisRoot = true; break; }
        let parentAgent;
        try { parentAgent = liveAgentsForPanel?.get?.(parentId); } catch { parentAgent = undefined; }
        if (parentAgent === undefined || parentAgent === null) break;
        node = parentAgent;
      }
      if (!underThisRoot) continue;
      const budget = budgetSummaryOf(childId);
      unattachedRunning.push({
        childId,
        id8: childId.slice(0, 8),
        label: labelOfPanelAgent(agent),
        status: 'running',
        ...(budget === undefined ? {} : { budget }),
      });
    }
    const requests = [];
    for (const item of items) {
      if (item.request !== '' && !requests.includes(item.request)) requests.push(item.request);
    }
    return {
      sessionId,
      originalRequest: requests.join('\n'),
      requirements: requirementsOf(sessionId).map((row) => requirementOutputOf(row, sessionId)),
      items,
      unattachedRunning,
    };
  }

  const handlePanelRpc = async (endpoint, payload) => {
    if (disposed) return failure('unavailable', 'Plugin is shutting down.');
    if (!isRecord(payload) || !isId(payload.sessionId)) return failure('invalid-request', 'A valid sessionId is required.');
    if (endpoint !== 'get') return failure('unknown-endpoint', 'Supported endpoints: get.');
    let allowed = false;
    try { allowed = await isBlackpigRoot(payload.sessionId); } catch { allowed = false; }
    if (!allowed) return failure('not-allowed', 'Session panel is only available for root sessions running the blackpigmodel preset.');
    try {
      return result(await panelState(payload.sessionId));
    } catch (error) {
      warn(ctx, 'panel state read failed', error);
      return failure('storage-unavailable', 'Could not read session panel state.');
    }
  };
  if (typeof ctx.inject === 'function') {
    // Registering an RPC channel requires the Web server at registration time.
    // The connection plugin alone may become available before the Web server, so
    // wait for both (matching the host's timeline plugin). Injecting only
    // 'connection' races the Web server and permanently loses the channel.
    ctx.inject(['connection', 'webServer'], scope => {
      scope.effect(() => scope.connection.rpc.handle(CHANNEL, handleRpc), 'blackpig-subagent-model: RPC channel');
      scope.effect(() => scope.connection.rpc.handle(PANEL_CHANNEL, handlePanelRpc), 'blackpig-session-panel: RPC channel');
    });
  } else {
    const connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined;
    if (typeof connection?.rpc?.handle === 'function') {
      ctx.effect(() => connection.rpc.handle(CHANNEL, handleRpc), 'blackpig-subagent-model: RPC channel');
      ctx.effect(() => connection.rpc.handle(PANEL_CHANNEL, handlePanelRpc), 'blackpig-session-panel: RPC channel');
    } else warn(ctx, 'connection.rpc is unavailable; UI requests cannot be served');
  }
}
