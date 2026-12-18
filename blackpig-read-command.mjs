/**
 * blackpig-read-command — conservative static classifier for read-only shell commands.
 *
 * Purpose: let `blackpig_scope` skip a manual declaration ticket when the *entire* call
 * is a proven read-only command (PowerShell cmdlets / CMD internal built-ins). This
 * module is pure static analysis: it never spawns a process, never executes the command
 * text, and does not touch the filesystem.
 *
 * Safety posture:
 *  - Tool-level exemption is NOT added for pwsh/bash/cmd; only a per-call decision.
 *  - The active set is limited to the platforms/shells verified in this round (win32:
 *    pwsh, cmd). Safe candidates on untested platforms/shells are `shadow` only (they
 *    still follow the original declaration ticket flow).
 *  - Anything dynamic (`$`, backtick, `%`, `!`, `^`), any redirection, any command
 *    separator, scriptblock, subshell, call operator, external script, unknown command,
 *    unknown parameter, or unverified platform is at best `shadow` (recorded, then the
 *    caller keeps the original gate).
 *  - External programs resolved only by name (including CMD external read tools), viewer
 *    allowlists, and directory-open/launch exceptions are NOT exempt: their executable
 *    identity or side effects cannot be proven, so they stay under the original
 *    declaration flow (`shadow`).
 */

/** Shell tools this module may classify. `none` for every other tool. */
export const READ_COMMAND_TOOL_NAMES = new Set([
  'pwsh', 'pwsh.exe', 'powershell', 'powershell.exe',
  'cmd', 'cmd.exe',
  'bash', 'bash.exe', 'sh', 'sh.exe', 'zsh', 'zsh.exe', 'dash',
])

export const READ_COMMAND_LIMITS = Object.freeze({
  maxCommandLength: 4096,
  maxPipelineStages: 8,
  maxTokens: 128,
  maxPositionals: 32,
  maxShadowReasons: 16,
})

/** Only these platform/shell pairs are activated in this round. Everything else shadows. */
const ACTIVE_SHELLS_BY_PLATFORM = Object.freeze({
  win32: new Set(['pwsh', 'cmd']),
})

function normalizeShell(tool) {
  const name = String(tool ?? '').toLowerCase()
  if (name === 'pwsh' || name === 'pwsh.exe' || name === 'powershell' || name === 'powershell.exe') return 'pwsh'
  if (name === 'cmd' || name === 'cmd.exe') return 'cmd'
  if (name === 'bash' || name === 'bash.exe' || name === 'sh' || name === 'sh.exe' || name === 'zsh' || name === 'zsh.exe' || name === 'dash') return 'bash'
  return null
}

function isActiveShell(platform, shell) {
  return ACTIVE_SHELLS_BY_PLATFORM[platform]?.has(shell) === true
}

function result(kind, shell, platform, active, reason, readCandidate, extra = {}) {
  return { kind, shell, platform, active, reason, readCandidate, ...extra }
}

function shellCommandFromArgs(args, shell) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, reason: 'arguments-not-object' }
  }
  if (typeof args.command !== 'string' || args.command.trim() === '') {
    return { ok: false, reason: 'missing-command' }
  }
  if (args.run_in_background !== undefined && args.run_in_background !== false) {
    return { ok: false, reason: 'background-not-allowed' }
  }
  if (args.sandbox_permissions !== undefined && args.sandbox_permissions !== null && args.sandbox_permissions !== '') {
    return { ok: false, reason: 'escalation-parameter-unverified' }
  }
  const allowed = new Set(['command', 'description', 'workdir', 'timeout', 'run_in_background', 'sandbox_permissions', 'justification'])
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) return { ok: false, reason: 'unknown-tool-argument' }
  }
  if (args.workdir !== undefined && typeof args.workdir !== 'string') {
    return { ok: false, reason: 'workdir-not-string' }
  }
  return { ok: true, command: args.command }
}

function fail(reason, readCandidate = true, shadow = true) {
  return { safe: false, reason, shadow, readCandidate }
}

function okRead(reason = 'read-only') {
  return { safe: true, reason, shadow: false, readCandidate: true }
}

function isSafeStaticPathForRead(raw, platform) {
  if (typeof raw !== 'string' || raw === '' || raw.length > 4096) return false
  if (/[\u0000-\u001f\u007f]/u.test(raw)) return false
  if (platform === 'win32') {
    // UNC / device paths (`\\server`, `\\?\`, `\\.\`, `//server`)
    if (/^\\\\/u.test(raw) || /^\/\//u.test(raw)) return false
    if (/^[A-Za-z]:[\\/]/u.test(raw)) {
      // Reject alternate data streams / provider syntax after the drive prefix.
      return !raw.slice(2).includes(':')
    }
    if (/^[A-Za-z]:/u.test(raw)) return false // drive-relative `C:foo`
    if (raw.includes(':')) return false // provider path such as HKLM:\
    return true // relative local path
  }
  if (raw.startsWith('//')) return false
  return true
}

// ── PowerShell tokenizer (conservative subset) ────────────────────────────────

function pwshFailReason(ch) {
  if (ch === '>' || ch === '<') return 'redirection'
  if (ch === ';' || ch === '&') return 'mixed-command'
  if (ch === '$' || ch === '`') return 'dynamic-expression'
  if (ch === '(' || ch === ')' || ch === '{' || ch === '}' || ch === '@') return 'unsupported-construct'
  if (ch === '#') return 'comment-not-parsed'
  return 'unsupported-construct'
}

function lexPwsh(command) {
  const tokens = []
  let i = 0
  const n = command.length
  while (i < n) {
    const ch = command[i]
    if (ch === ' ' || ch === '\t') { i += 1; continue }
    if (ch === '|') { tokens.push({ op: '|' }); i += 1; continue }
    if (';(){}&><@$`'.includes(ch)) return { ok: false, reason: pwshFailReason(ch) }
    if (ch === '#') return { ok: false, reason: 'comment-not-parsed' }
    if (ch === "'" || ch === '"') {
      const quote = ch
      i += 1
      let text = ''
      let closed = false
      while (i < n) {
        const c = command[i]
        if (quote === "'") {
          if (c === "'") {
            if (command[i + 1] === "'") { text += "'"; i += 2; continue }
            i += 1
            closed = true
            break
          }
          text += c
          i += 1
          continue
        }
        if (c === '`') return { ok: false, reason: 'dynamic-expression' }
        if (c === '$') return { ok: false, reason: 'dynamic-expression' }
        if (c === '"') { i += 1; closed = true; break }
        if (c === '\r' || c === '\n') return { ok: false, reason: 'multiline-command' }
        text += c
        i += 1
      }
      if (!closed) return { ok: false, reason: 'unterminated-quote' }
      tokens.push({ text, quoted: true })
      continue
    }
    let text = ''
    while (i < n) {
      const c = command[i]
      if (c === ' ' || c === '\t' || c === '|' || ';(){}&><@$`'.includes(c)) break
      if (c === "'" || c === '"') return { ok: false, reason: 'embedded-quote' }
      if (c === '#') return { ok: false, reason: 'comment-not-parsed' }
      text += c
      i += 1
    }
    if (text === '') return { ok: false, reason: 'unsupported-construct' }
    tokens.push({ text, quoted: false })
    if (tokens.length > READ_COMMAND_LIMITS.maxTokens) return { ok: false, reason: 'too-many-tokens' }
  }
  return { ok: true, tokens }
}

function splitStages(tokens) {
  const stages = []
  let current = []
  for (const token of tokens) {
    if (token.op === '|') {
      if (current.length === 0) return { ok: false, reason: 'empty-pipeline-stage' }
      stages.push(current)
      current = []
      if (stages.length >= READ_COMMAND_LIMITS.maxPipelineStages) return { ok: false, reason: 'too-many-pipeline-stages' }
      continue
    }
    current.push(token)
  }
  if (current.length === 0) return { ok: false, reason: 'empty-pipeline-stage' }
  stages.push(current)
  if (stages.length > READ_COMMAND_LIMITS.maxPipelineStages) return { ok: false, reason: 'too-many-pipeline-stages' }
  return { ok: true, stages }
}

// ── PowerShell cmdlet specifications ─────────────────────────────────────────

const COMMON_PARAMS = Object.freeze({
  verbose: { type: 'switch' },
  debug: { type: 'switch' },
  erroraction: { type: 'string' },
  warningaction: { type: 'string' },
  informationaction: { type: 'string' },
  errorvariable: { type: 'string' },
  warningvariable: { type: 'string' },
  informationvariable: { type: 'string' },
  outvariable: { type: 'string' },
  outbuffer: { type: 'string' },
  pipelinevariable: { type: 'string' },
})

function spec(params, options = {}) {
  const map = {}
  for (const [name, type] of Object.entries(params)) {
    map[name.toLowerCase()] = typeof type === 'string' ? { type } : type
  }
  return {
    params: map,
    positional: options.positional ?? 'none',
    maxPositional: options.maxPositional ?? READ_COMMAND_LIMITS.maxPositionals,
    kind: options.kind ?? 'read',
  }
}

const PW_ALIASES = new Map([
  ['ls', 'get-childitem'], ['dir', 'get-childitem'], ['gci', 'get-childitem'],
  ['cat', 'get-content'], ['gc', 'get-content'],
  ['gi', 'get-item'], ['gp', 'get-itemproperty'], ['gl', 'get-location'], ['pwd', 'get-location'],
  ['cd', 'set-location'], ['chdir', 'set-location'], ['sl', 'set-location'],
  ['gm', 'get-member'], ['gv', 'get-variable'], ['ps', 'get-process'], ['gps', 'get-process'], ['gsv', 'get-service'],
  ['echo', 'write-output'], ['select', 'select-object'], ['sort', 'sort-object'],
  ['group', 'group-object'], ['measure', 'measure-object'], ['compare', 'compare-object'],
  ['ii', 'invoke-item'],
])

const PW_SPECS = Object.freeze({
  'get-content': spec({
    path: 'path', literalpath: 'path', encoding: 'string', totalcount: 'string', head: 'string',
    first: 'string', tail: 'string', last: 'string', readcount: 'string', delimiter: 'string', stream: 'string',
    raw: 'switch', wait: 'switch', force: 'switch', asbytestream: 'switch', asstring: 'switch',
  }, { positional: 'paths' }),
  'get-childitem': spec({
    path: 'path', literalpath: 'path', filter: 'string', include: 'string', exclude: 'string',
    depth: 'string', attributes: 'string', recurse: 'switch', force: 'switch', file: 'switch',
    directory: 'switch', hidden: 'switch', readOnly: 'switch', system: 'switch', name: 'switch',
    followsymlink: 'switch', nofollowsymlink: 'switch',
  }, { positional: 'paths' }),
  'get-item': spec({
    path: 'path', literalpath: 'path', filter: 'string', include: 'string', exclude: 'string',
    stream: 'string', force: 'switch',
  }, { positional: 'paths' }),
  'get-itemproperty': spec({
    path: 'path', literalpath: 'path', name: 'string', filter: 'string', include: 'string',
    exclude: 'string', force: 'switch',
  }, { positional: 'paths' }),
  'get-acl': spec({
    path: 'path', literalpath: 'path', inputobject: 'string', filter: 'string', include: 'string',
    exclude: 'string', audit: 'switch', getallcentralaccesspolicies: 'switch',
  }, { positional: 'paths' }),
  'test-path': spec({
    path: 'path', literalpath: 'path', pathtype: 'string', filter: 'string', include: 'string',
    exclude: 'string', olderthan: 'string', newerthan: 'string', isvalid: 'switch',
  }, { positional: 'paths' }),
  'resolve-path': spec({
    path: 'path', literalpath: 'path', relativebasepath: 'string', relative: 'switch',
  }, { positional: 'paths' }),
  'convert-path': spec({ path: 'path', literalpath: 'path' }, { positional: 'paths' }),
  'join-path': spec({
    path: 'path', childpath: 'path', additionalchildpath: 'path', resolve: 'switch',
  }, { positional: 'paths' }),
  'split-path': spec({
    path: 'path', literalpath: 'path', parent: 'switch', leaf: 'switch', leafbase: 'switch',
    extension: 'switch', qualifier: 'switch', noqualifier: 'switch', isabsolute: 'switch', resolve: 'switch',
  }, { positional: 'paths' }),
  'get-location': spec({ psdrive: 'string', psprovider: 'string', stack: 'switch' }),
  'set-location': spec({
    path: 'path', literalpath: 'path', stackname: 'string', passthru: 'switch',
  }, { positional: 'paths' }),
  'get-filehash': spec({
    path: 'path', literalpath: 'path', algorithm: 'string', inputstream: 'string',
  }, { positional: 'paths' }),
  'get-psdrive': spec({ name: 'string', psprovider: 'string', scope: 'string' }, { positional: 'strings' }),
  'get-psprovider': spec({ name: 'string' }, { positional: 'strings' }),
  'get-variable': spec({
    name: 'string', scope: 'string', include: 'string', exclude: 'string',
    valueonly: 'switch',
  }, { positional: 'strings' }),
  'get-member': spec({
    name: 'string', inputobject: 'string', membertype: 'string', view: 'string', static: 'switch',
  }, { positional: 'strings' }),
  'get-process': spec({
    name: 'string', id: 'string', module: 'string', fileversioninfo: 'string', computername: 'string',
    includeusername: 'switch', inputobject: 'string',
  }, { positional: 'strings' }),
  'get-service': spec({
    name: 'string', displayname: 'string', computername: 'string', dependentservices: 'switch',
    requiredservices: 'switch',
  }, { positional: 'strings' }),
  'get-date': spec({
    date: 'string', format: 'string', uformat: 'string', unixtimeseconds: 'string', year: 'string',
    month: 'string', day: 'string', hour: 'string', minute: 'string', second: 'string',
    millisecond: 'string', displayhint: 'string', asutc: 'switch',
  }, { positional: 'strings' }),
  'get-host': spec({}),
  'get-culture': spec({}),
  'get-uiculture': spec({}),
  'get-ciminstance': spec({
    classname: 'string', namespace: 'string', computername: 'string', filter: 'string', query: 'string',
    property: 'string', cimsession: 'string', operationtimeoutsec: 'string', querydialect: 'string',
    resourceuri: 'string', keyonly: 'switch', shallow: 'switch',
  }, { positional: 'strings' }),
  'get-winevent': spec({
    logname: 'string', providername: 'string', filterhashtable: 'string', filterxpath: 'string',
    maxevents: 'string', computername: 'string', credential: 'string', inputobject: 'string',
    oldest: 'switch', force: 'switch',
  }, { positional: 'strings' }),
  'get-computerinfo': spec({ property: 'string', all: 'switch' }, { positional: 'strings' }),
  'compare-object': spec({
    referenceobject: 'string', differenceobject: 'string', property: 'string', syncwindow: 'string',
    culture: 'string', inputobject: 'string', casesensitive: 'switch', includeequal: 'switch',
    excludedifferent: 'switch', passthru: 'switch',
  }, { positional: 'strings' }),
  'group-object': spec({
    property: 'string', inputobject: 'string', noelement: 'switch', ashashtable: 'switch',
    asstring: 'switch', casesensitive: 'switch',
  }, { positional: 'strings' }),
  'measure-object': spec({
    property: 'string', inputobject: 'string', sum: 'switch', average: 'switch', minimum: 'switch',
    maximum: 'switch', standarddeviation: 'switch', allstats: 'switch', line: 'switch', word: 'switch',
    character: 'switch', ignorewhitespace: 'switch',
  }, { positional: 'strings' }),
  'sort-object': spec({
    property: 'string', inputobject: 'string', top: 'string', bottom: 'string', descending: 'switch',
    unique: 'switch', casesensitive: 'switch', stable: 'switch',
  }, { positional: 'strings' }),
  'select-object': spec({
    property: 'string', expandproperty: 'string', excludeproperty: 'string', inputobject: 'string',
    first: 'string', last: 'string', skip: 'string', skiplast: 'string', index: 'string', unique: 'switch',
  }, { positional: 'strings' }),
  'where-object': spec({
    property: 'string', value: 'string', inputobject: 'string', eq: 'string', ne: 'string', gt: 'string',
    ge: 'string', lt: 'string', le: 'string', like: 'string', notlike: 'string', match: 'string',
    notmatch: 'string', contains: 'string', notcontains: 'string', in: 'string', notin: 'string',
    is: 'string', isnot: 'string', ccontains: 'string', cnotcontains: 'string', cin: 'string',
    cnotin: 'string', cnotlike: 'string', cnotmatch: 'string', ceq: 'string', cne: 'string', cgt: 'string',
    cge: 'string', clt: 'string', cle: 'string',
  }, { positional: 'strings' }),
  'select-string': spec({
    pattern: 'string', path: 'path', literalpath: 'path', encoding: 'string', context: 'string',
    culture: 'string', include: 'string', exclude: 'string', inputobject: 'string',
    simplematch: 'switch', casesensitive: 'switch', quiet: 'switch', list: 'switch',
    allmatches: 'switch', notmatch: 'switch', raw: 'switch', noemphasis: 'switch',
  }, { positional: 'paths' }),
  'get-unique': spec({ inputobject: 'string', asstring: 'switch', ontype: 'switch' }),
  'format-hex': spec({
    path: 'path', literalpath: 'path', inputstream: 'string', encoding: 'string', offset: 'string',
    count: 'string', raw: 'switch',
  }, { positional: 'paths' }),
  'format-list': spec({
    property: 'string', groupby: 'string', view: 'string', inputobject: 'string', force: 'switch',
  }, { positional: 'strings' }),
  'format-table': spec({
    property: 'string', groupby: 'string', view: 'string', inputobject: 'string', autosize: 'switch',
    wrap: 'switch', hidetableheaders: 'switch', repeatheader: 'switch', showerror: 'switch',
    displayerror: 'switch', expand: 'switch', force: 'switch',
  }, { positional: 'strings' }),
  'format-wide': spec({
    property: 'string', column: 'string', groupby: 'string', view: 'string', inputobject: 'string',
    autosize: 'switch',
  }, { positional: 'strings' }),
  'import-csv': spec({
    path: 'path', literalpath: 'path', delimiter: 'string', header: 'string', encoding: 'string',
    quotefields: 'string', useculture: 'switch', notypeinformation: 'switch',
  }, { positional: 'paths' }),
  'convertfrom-json': spec({
    inputobject: 'string', depth: 'string', datekind: 'string', ashashtable: 'switch',
  }, { positional: 'strings' }),
  'convertfrom-csv': spec({
    inputobject: 'string', delimiter: 'string', header: 'string', encoding: 'string',
    quotefields: 'string', useculture: 'switch',
  }, { positional: 'strings' }),
  'convertfrom-stringdata': spec({ inputobject: 'string', delimiter: 'string' }, { positional: 'strings' }),
  'convertto-json': spec({
    inputobject: 'string', depth: 'string', escapehandling: 'string', compress: 'switch',
    enumsasstrings: 'switch', asarray: 'switch',
  }, { positional: 'strings' }),
  'convertto-csv': spec({
    inputobject: 'string', delimiter: 'string', usequotes: 'string', notypeinformation: 'switch',
    noheader: 'switch',
  }, { positional: 'strings' }),
  'write-output': spec({ inputobject: 'string', noenumerate: 'switch' }, { positional: 'strings' }),
  'write-host': spec({
    object: 'string', separator: 'string', foregroundcolor: 'string', backgroundcolor: 'string',
    informationaction: 'string', nonewline: 'switch',
  }, { positional: 'strings' }),
  'out-string': spec({ inputobject: 'string', width: 'string', stream: 'switch' }, { positional: 'strings' }),
  'out-host': spec({ inputobject: 'string', paging: 'switch' }, { positional: 'strings' }),
  'out-null': spec({ inputobject: 'string' }, { positional: 'strings' }),
  'get-random': spec({
    inputobject: 'string', maximum: 'string', minimum: 'string', count: 'string', setseed: 'string',
  }, { positional: 'strings' }),
  'get-counter': spec({
    counter: 'string', sampleinterval: 'string', maxsamples: 'string', computername: 'string',
  }, { positional: 'strings' }),
  'invoke-item': spec({ path: 'path', literalpath: 'path' }, { positional: 'paths', kind: 'open-dir' }),
})

const PW_SHADOW_ONLY = new Set([
  'get-command', 'get-help', 'get-module', 'get-history', 'get-psreadlineoption',
  'get-executionpolicy', 'get-psconfiguration', 'get-clipboard', 'get-pscallstack',
  'get-psbreakpoint', 'get-psjob', 'get-psworkflow', 'get-package', 'get-eventlog',
  'get-wmiobject', 'test-connection', 'test-netconnection', 'resolve-dnsname', 'get-winrm',
])

const PW_KNOWN_WRITE = new Set([
  'set-content', 'add-content', 'clear-content', 'out-file', 'tee-object', 'new-item',
  'copy-item', 'move-item', 'rename-item', 'remove-item', 'set-item', 'clear-item',
  'set-itemproperty', 'new-itemproperty', 'remove-itemproperty', 'set-acl', 'export-csv',
  'export-clixml', 'start-transcript', 'stop-transcript', 'new-psdrive', 'remove-psdrive',
  'start-process', 'invoke-expression', 'invoke-webrequest', 'invoke-restmethod', 'invoke-command',
  'import-module', 'remove-module', 'import-modulemanifest', 'new-module', 'start-job', 'stop-job',
  'remove-job', 'set-service', 'start-service', 'stop-service', 'restart-service', 'set-executionpolicy',
  'install-module', 'update-module', 'install-script', 'update-script', 'register-scheduledtask',
  'new-scheduledtask', 'set-scheduledtask', 'disable-scheduledtask', 'enable-scheduledtask',
  'push-location', 'pop-location', 'add-type', 'set-variable', 'remove-variable', 'clear-variable',
  'new-object', 'set-alias', 'new-alias', 'remove-alias', 'export-modulemember', 'update-formatdata',
  'update-typedata', 'set-psdebug', 'set-strictmode', 'set-psreadlineoption', 'add-history',
  'clear-history', 'save-history', 'remove-psdrive', 'new-psdrive', 'mount-psdrive',
])

// ── CMD tokenizer / specifications ───────────────────────────────────────────

function lexCmd(command) {
  const tokens = []
  let i = 0
  const n = command.length
  while (i < n) {
    const ch = command[i]
    if (ch === ' ' || ch === '\t') { i += 1; continue }
    if (ch === '|') { tokens.push({ op: '|' }); i += 1; continue }
    if (ch === '&' || ch === ';') return { ok: false, reason: 'mixed-command' }
    if (ch === '>' || ch === '<') return { ok: false, reason: 'redirection' }
    if (ch === '(' || ch === ')' || ch === '@' || ch === '^') return { ok: false, reason: 'unsupported-construct' }
    if (ch === '%' || ch === '!') return { ok: false, reason: 'dynamic-expression' }
    if (ch === '#') return { ok: false, reason: 'comment-not-parsed' }
    if (ch === '"') {
      i += 1
      let text = ''
      let closed = false
      while (i < n) {
        const c = command[i]
        if (c === '%' || c === '!' || c === '^') return { ok: false, reason: 'dynamic-expression' }
        if (c === '"') { i += 1; closed = true; break }
        if (c === '\r' || c === '\n') return { ok: false, reason: 'multiline-command' }
        text += c
        i += 1
      }
      if (!closed) return { ok: false, reason: 'unterminated-quote' }
      tokens.push({ text, quoted: true })
      continue
    }
    let text = ''
    while (i < n) {
      const c = command[i]
      if (c === ' ' || c === '\t' || c === '|' || '&;<>()@^%!"#'.includes(c)) break
      text += c
      i += 1
    }
    if (text === '') return { ok: false, reason: 'unsupported-construct' }
    tokens.push({ text, quoted: false })
    if (tokens.length > READ_COMMAND_LIMITS.maxTokens) return { ok: false, reason: 'too-many-tokens' }
  }
  return { ok: true, tokens }
}

const CMD_INTERNAL_READ = new Set([
  'dir', 'type', 'tree', 'ver', 'vol', 'cd', 'chdir', 'echo', 'set', 'path',
  'title', 'color', 'prompt', 'cls', 'chcp', 'verify',
])

const CMD_EXTERNAL_READ = new Set([
  'where', 'find', 'findstr', 'fc', 'comp', 'more', 'ping', 'tracert', 'nslookup',
  'netstat', 'tasklist', 'whoami', 'hostname', 'systeminfo', 'ipconfig',
])

const CMD_SHADOW_ONLY = new Set(['sort', 'more.com'])

const CMD_KNOWN_WRITE = new Set([
  'copy', 'xcopy', 'robocopy', 'move', 'del', 'erase', 'mkdir', 'md', 'rmdir', 'rd', 'ren',
  'rename', 'attrib', 'icacls', 'cacls', 'takeown', 'reg', 'sc', 'net', 'schtasks', 'bitsadmin',
  'certutil', 'curl', 'wget', 'powershell', 'pwsh', 'cmd', 'wmic', 'diskpart', 'format',
  'chkdsk', 'defrag', 'sfc', 'dism', 'bcdedit', 'shutdown', 'powercfg', 'taskkill', 'runas',
  'pushd', 'popd', 'call', 'for', 'goto', 'mklink', 'replace', 'setx', 'assoc', 'ftype',
  'subst', 'openfiles', 'cipher', 'compact', 'expand', 'extrac32', 'makecab', 'msiexec',
])

// ── Bash tokenizer / read-only table (shadow-only on the verified platform set) ─

function lexBash(command) {
  const tokens = []
  let i = 0
  const n = command.length
  while (i < n) {
    const ch = command[i]
    if (ch === ' ' || ch === '\t') { i += 1; continue }
    if (ch === '|') { tokens.push({ op: '|' }); i += 1; continue }
    if (ch === '&' || ch === ';') return { ok: false, reason: 'mixed-command' }
    if (ch === '>' || ch === '<') return { ok: false, reason: 'redirection' }
    if (ch === '(' || ch === ')' || ch === '{' || ch === '}' || ch === '[' || ch === ']') return { ok: false, reason: 'unsupported-construct' }
    if (ch === '$' || ch === '`') return { ok: false, reason: 'dynamic-expression' }
    if (ch === '\\' || ch === '!') return { ok: false, reason: 'unsupported-construct' }
    if (ch === '#') return { ok: false, reason: 'comment-not-parsed' }
    if (ch === "'" || ch === '"') {
      const quote = ch
      i += 1
      let text = ''
      let closed = false
      while (i < n) {
        const c = command[i]
        if (quote === "'") {
          if (c === "'") { i += 1; closed = true; break }
          if (c === '\r' || c === '\n') return { ok: false, reason: 'multiline-command' }
          text += c
          i += 1
          continue
        }
        if (c === '$' || c === '`' || c === '\\') return { ok: false, reason: 'dynamic-expression' }
        if (c === '"') { i += 1; closed = true; break }
        if (c === '\r' || c === '\n') return { ok: false, reason: 'multiline-command' }
        text += c
        i += 1
      }
      if (!closed) return { ok: false, reason: 'unterminated-quote' }
      tokens.push({ text, quoted: true })
      continue
    }
    let text = ''
    while (i < n) {
      const c = command[i]
      if (c === ' ' || c === '\t' || c === '|' || '&;<>(){}[]$`\\#!'.includes(c)) break
      if (c === "'" || c === '"') return { ok: false, reason: 'embedded-quote' }
      text += c
      i += 1
    }
    if (text === '') return { ok: false, reason: 'unsupported-construct' }
    tokens.push({ text, quoted: false })
    if (tokens.length > READ_COMMAND_LIMITS.maxTokens) return { ok: false, reason: 'too-many-tokens' }
  }
  return { ok: true, tokens }
}

const BASH_READ = new Map([
  ['cat', { positional: 'paths' }],
  ['head', { positional: 'paths' }],
  ['tail', { positional: 'paths' }],
  ['grep', { positional: 'strings' }],
  ['ls', { positional: 'paths' }],
  ['stat', { positional: 'paths' }],
  ['file', { positional: 'paths' }],
  ['wc', { positional: 'paths' }],
  ['nl', { positional: 'paths' }],
  ['tac', { positional: 'paths' }],
  ['rev', { positional: 'paths' }],
  ['cut', { positional: 'strings' }],
  ['tr', { positional: 'strings' }],
  ['sort', { positional: 'paths', reject: ['-o', '--output'] }],
  ['uniq', { positional: 'paths', maxPositional: 1 }],
  ['comm', { positional: 'paths' }],
  ['cmp', { positional: 'paths' }],
  ['diff', { positional: 'paths' }],
  ['md5sum', { positional: 'paths' }],
  ['sha1sum', { positional: 'paths' }],
  ['sha256sum', { positional: 'paths' }],
  ['md5', { positional: 'paths' }],
  ['cksum', { positional: 'paths' }],
  ['base64', { positional: 'paths' }],
  ['base32', { positional: 'paths' }],
  ['xxd', { positional: 'paths', reject: ['-r', '-revert'] }],
  ['hexdump', { positional: 'paths' }],
  ['od', { positional: 'paths' }],
  ['strings', { positional: 'paths' }],
  ['readelf', { positional: 'paths' }],
  ['objdump', { positional: 'paths' }],
  ['nm', { positional: 'paths' }],
  ['find', { positional: 'paths', reject: ['-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint', '-fprint0', '-fprintf', '-fls', '-files0-from'] }],
  ['realpath', { positional: 'paths' }],
  ['readlink', { positional: 'paths' }],
  ['dirname', { positional: 'paths' }],
  ['basename', { positional: 'paths' }],
  ['pwd', { positional: 'none' }],
  ['id', { positional: 'strings' }],
  ['whoami', { positional: 'none' }],
  ['groups', { positional: 'strings' }],
  ['uname', { positional: 'strings' }],
  ['date', { positional: 'strings', reject: ['-s', '--set'], rejectNonOption: true }],
  ['uptime', { positional: 'none' }],
  ['hostname', { positional: 'strings' }],
  ['df', { positional: 'strings' }],
  ['du', { positional: 'paths' }],
  ['free', { positional: 'strings' }],
  ['vmstat', { positional: 'strings' }],
  ['iostat', { positional: 'strings' }],
  ['ps', { positional: 'strings' }],
  ['pgrep', { positional: 'strings' }],
  ['pidof', { positional: 'strings' }],
  ['lsof', { positional: 'strings' }],
  ['ss', { positional: 'strings' }],
  ['netstat', { positional: 'strings' }],
  ['lsblk', { positional: 'strings' }],
  ['blkid', { positional: 'strings' }],
  ['findmnt', { positional: 'strings' }],
  ['env', { positional: 'none' }],
  ['printenv', { positional: 'strings' }],
  ['which', { positional: 'strings' }],
  ['getent', { positional: 'strings' }],
  ['lsattr', { positional: 'paths' }],
  ['getfacl', { positional: 'paths' }],
  ['tree', { positional: 'paths', reject: ['-o'] }],
  ['jq', { positional: 'paths' }],
  ['cd', { positional: 'paths' }],
  ['echo', { positional: 'strings' }],
  ['printf', { positional: 'strings' }],
  ['true', { positional: 'none' }],
  ['false', { positional: 'none' }],
  ['test', { positional: 'strings' }],
  ['sleep', { positional: 'strings' }],
])

const BASH_SHADOW_ONLY = new Set(['man', 'info', 'less', 'more', 'git', 'ssh', 'scp', 'rsync', 'ldconfig', 'systemctl', 'journalctl', 'dmesg', 'mdfind', 'mdls', 'system_profiler', 'softwareupdate', 'defaults', 'open', 'osascript', 'pbcopy', 'pbpaste', 'screencapture', 'yq'])

const BASH_KNOWN_WRITE = new Set([
  'rm', 'mv', 'cp', 'ln', 'mkdir', 'rmdir', 'touch', 'chmod', 'chown', 'chgrp', 'chattr',
  'truncate', 'dd', 'tee', 'sed', 'awk', 'perl', 'python', 'python3', 'node', 'xargs', 'parallel',
  'tar', 'unzip', 'zip', 'gzip', 'gunzip', 'curl', 'wget', 'npm', 'pip', 'pip3', 'apt', 'apt-get',
  'dpkg', 'rpm', 'pacman', 'brew', 'make', 'gcc', 'clang', 'docker', 'mount', 'umount', 'ip',
  'ifconfig', 'sysctl', 'pmset', 'networksetup', 'launchctl', 'crontab', 'fdisk', 'parted',
  'mkfs', 'shutdown', 'reboot', 'kill', 'pkill', 'killall',
])

// ── PowerShell analysis ──────────────────────────────────────────────────────

function analyzePwshArgs(tokens, commandSpec, options, platform, pathOps) {
  const params = commandSpec.params
  const positionals = []
  const pathValues = []
  let i = 0
  let positionalMode = commandSpec.positional
  let positionalCount = 0
  while (i < tokens.length) {
    const token = tokens[i]
    if (token.op === '|') return fail('mixed-command')
    if (token.quoted) {
      positionalCount += 1
      if (positionalCount > commandSpec.maxPositional) return fail('too-many-positionals')
      positionals.push(token)
      if (positionalMode === 'paths' || (positionalMode === 'string-then-paths' && positionalCount > 1)) {
        if (!isSafeStaticPathForRead(token.text, platform)) return fail('unsafe-path')
        pathValues.push(token.text)
      } else if (positionalMode === 'string-then-paths') {
        // first positional is a pattern/string
      } else if (positionalMode === 'none') {
        return fail('unexpected-positional')
      }
      i += 1
      continue
    }
    const text = token.text
    if (text.startsWith('-') && text !== '-') {
      const raw = text.slice(1)
      const colon = raw.indexOf(':')
      const name = (colon >= 0 ? raw.slice(0, colon) : raw).toLowerCase()
      if (name === '') return fail('unsupported-parameter')
      const inline = colon >= 0 ? raw.slice(colon + 1) : undefined
      const p = params[name] ?? COMMON_PARAMS[name]
      if (p === undefined) return fail('unsupported-parameter')
      if (p.type === 'switch') {
        if (inline !== undefined) return fail('unexpected-parameter-value')
        i += 1
        continue
      }
      let value
      if (inline !== undefined) {
        value = { text: inline, quoted: false }
      } else {
        if (i + 1 >= tokens.length) return fail('missing-parameter-value')
        const next = tokens[i + 1]
        if (next.op === '|') return fail('missing-parameter-value')
        if (!next.quoted && next.text !== '-' && next.text.startsWith('-')) return fail('missing-parameter-value')
        value = next
        i += 1
      }
      if (p.type === 'path' && !isSafeStaticPathForRead(value.text, platform)) return fail('unsafe-path')
      if (p.type === 'path') pathValues.push(value.text)
      i += 1
      continue
    }
    // bare positional
    positionalCount += 1
    if (positionalCount > commandSpec.maxPositional) return fail('too-many-positionals')
    positionals.push(token)
    if (positionalMode === 'paths' || (positionalMode === 'string-then-paths' && positionalCount > 1)) {
      if (!isSafeStaticPathForRead(text, platform)) return fail('unsafe-path')
      pathValues.push(text)
    } else if (positionalMode === 'none') {
      return fail('unexpected-positional')
    }
    i += 1
  }
  return { safe: true, reason: 'read-only', shadow: false, readCandidate: true, pathValues, positionals }
}

function analyzePwshStage(stage, options, platform, pathOps) {
  if (stage.length === 0) return fail('empty-pipeline-stage', false)
  const first = stage[0]
  if (first.quoted) return fail('quoted-command')
  if (first.op === '|') return fail('mixed-command')
  const lower = first.text.toLowerCase()
  if (lower === 'cmd' || lower === 'cmd.exe') {
    return fail('nested-shell-not-allowed', true, true)
  }
  if (lower === 'explorer' || lower === 'explorer.exe') return fail('launch-not-exempt', true, true)
  const canonical = PW_ALIASES.get(lower) ?? lower
  if (canonical === 'invoke-item') return fail('launch-not-exempt', true, true)
  const commandSpec = PW_SPECS[canonical]
  if (commandSpec !== undefined) {
    const parsed = analyzePwshArgs(stage.slice(1), commandSpec, options, platform, pathOps)
    if (!parsed.safe) return parsed
    return parsed
  }
  if (PW_SHADOW_ONLY.has(canonical) || PW_SHADOW_ONLY.has(lower)) return fail('shadow-only-command')
  if (PW_KNOWN_WRITE.has(canonical) || PW_KNOWN_WRITE.has(lower)) return fail('write-command', false, false)
  return fail('unknown-command')
}

function classifyPwsh(command, options, platform, pathOps) {
  // Nested shells are never exempt; report the nested-shell reason before lexing
  // so `cmd /d /c dir ... > out` does not degrade to a generic redirection reason.
  const lead = command.toLowerCase()
  if (lead === 'cmd' || lead === 'cmd.exe' || lead.startsWith('cmd ') || lead.startsWith('cmd\t') || lead.startsWith('cmd.exe ') || lead.startsWith('cmd.exe\t')) {
    return fail('nested-shell-not-allowed', true, true)
  }
  const lex = lexPwsh(command)
  if (!lex.ok) return fail(lex.reason)
  const stages = splitStages(lex.tokens)
  if (!stages.ok) return fail(stages.reason)
  for (const stage of stages.stages) {
    const r = analyzePwshStage(stage, options, platform, pathOps)
    if (!r.safe) return r
  }
  return okRead('read-only-pipeline')
}

// ── CMD analysis ─────────────────────────────────────────────────────────────

function analyzeCmdStage(stage, options, platform, pathOps, singleStage) {
  if (stage.length === 0) return fail('empty-pipeline-stage', false)
  const first = stage[0]
  if (first.quoted) return fail('quoted-command')
  const lower = first.text.toLowerCase()
  if (lower === 'start' || lower === 'explorer' || lower === 'explorer.exe') return fail('launch-not-exempt', true, true)
  if (lower === 'cmd' || lower === 'cmd.exe' || lower === 'powershell' || lower === 'pwsh') return fail('nested-shell-not-allowed')
  if (CMD_INTERNAL_READ.has(lower)) {
    // `echo`, `set`, `path` etc. only write stdout/process state; redirection was
    // rejected by the lexer, so any remaining arguments are harmless text/paths.
    return okRead('cmd-internal-read')
  }
  if (CMD_EXTERNAL_READ.has(lower)) {
    // External CMD programs are resolved by name (PATH/cwd can redirect them) and their
    // executable identity / side effects are not verified; keep the original gate.
    return fail('cmd-external-not-exempt', true, true)
  }
  if (CMD_SHADOW_ONLY.has(lower)) return fail('shadow-only-command')
  if (CMD_KNOWN_WRITE.has(lower)) return fail('write-command', false, false)
  return fail('unknown-command')
}

function classifyCmd(command, options, platform, pathOps) {
  const lex = lexCmd(command)
  if (!lex.ok) return fail(lex.reason)
  const stages = splitStages(lex.tokens)
  if (!stages.ok) return fail(stages.reason)
  const single = stages.stages.length === 1
  for (const stage of stages.stages) {
    const r = analyzeCmdStage(stage, options, platform, pathOps, single)
    if (!r.safe) return r
  }
  return okRead('cmd-read-only')
}

// ── Bash analysis (shadow-only on current verified platforms) ────────────────

function analyzeBashStage(stage, options, platform, pathOps) {
  if (stage.length === 0) return fail('empty-pipeline-stage', false)
  const first = stage[0]
  if (first.quoted) return fail('quoted-command')
  const lower = first.text.toLowerCase()
  const entry = BASH_READ.get(lower)
  if (entry !== undefined) {
    const args = stage.slice(1)
    for (const token of args) {
      if (token.op === '|') return fail('mixed-command')
      if (entry.reject !== undefined) {
        for (const bad of entry.reject) {
          if (token.text === bad || token.text.startsWith(`${bad}=`) || (bad.startsWith('-') && !bad.startsWith('--') && token.text.startsWith(bad) && token.text.length > bad.length)) {
            return fail('unsafe-command-argument')
          }
        }
      }
      if (entry.rejectNonOption === true && !token.text.startsWith('-') && !token.text.startsWith('+')) {
        return fail('unsafe-command-argument')
      }
    }
    if (entry.positional === 'paths') {
      for (const token of args) {
        if (token.text.startsWith('-')) continue
        if (!isSafeStaticPathForRead(token.text, platform)) return fail('unsafe-path')
      }
    }
    if (entry.positional === 'none' && args.length > 0) return fail('unexpected-positional')
    if (entry.maxPositional !== undefined) {
      const count = args.filter((t) => !t.text.startsWith('-')).length
      if (count > entry.maxPositional) return fail('too-many-positionals')
    }
    return okRead('unix-read-only')
  }
  if (BASH_SHADOW_ONLY.has(lower)) return fail('shadow-only-command')
  if (BASH_KNOWN_WRITE.has(lower)) return fail('write-command', false, false)
  return fail('unknown-command')
}

function classifyBash(command, options, platform, pathOps) {
  const lex = lexBash(command)
  if (!lex.ok) return fail(lex.reason)
  const stages = splitStages(lex.tokens)
  if (!stages.ok) return fail(stages.reason)
  for (const stage of stages.stages) {
    const r = analyzeBashStage(stage, options, platform, pathOps)
    if (!r.safe) return r
  }
  return okRead('unix-read-only')
}

// ── Public classifier ────────────────────────────────────────────────────────

export function classifyReadShellCommand({
  tool,
  args,
  platform = process.platform,
} = {}) {
  const shell = normalizeShell(tool)
  if (shell === null) {
    return result('none', null, platform, false, 'not-a-shell-tool', false)
  }
  const active = isActiveShell(platform, shell)
  const argsInfo = shellCommandFromArgs(args, shell)
  if (!argsInfo.ok) {
    return result('shadow', shell, platform, active, argsInfo.reason, true)
  }
  const command = argsInfo.command
  if (command.trim() === '') {
    return result('shadow', shell, platform, active, 'empty-command', true)
  }
  if (command.length > READ_COMMAND_LIMITS.maxCommandLength) {
    return result('shadow', shell, platform, active, 'command-too-long', true)
  }
  if (/[\r\n]/u.test(command)) {
    return result('shadow', shell, platform, active, 'multiline-command', true)
  }
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(command)) {
    return result('shadow', shell, platform, active, 'control-character', true)
  }
  if (/[\u2018\u2019\u201C\u201D]/u.test(command)) {
    return result('shadow', shell, platform, active, 'ambiguous-quotes', true)
  }
  const options = {}
  let analysis
  try {
    if (shell === 'pwsh') analysis = classifyPwsh(command.trim(), options, platform)
    else if (shell === 'cmd') analysis = classifyCmd(command.trim(), options, platform)
    else analysis = classifyBash(command.trim(), options, platform)
  } catch {
    return result('shadow', shell, platform, active, 'classifier-error', true)
  }
  if (analysis.safe) {
    if (active) return result('exempt', shell, platform, true, analysis.reason ?? 'read-only', true)
    return result('shadow', shell, platform, false, 'platform-unverified', true)
  }
  return result(analysis.shadow === true ? 'shadow' : 'none', shell, platform, active, analysis.reason ?? 'unknown', analysis.readCandidate === true)
}
