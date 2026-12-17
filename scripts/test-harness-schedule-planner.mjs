import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const resource = join(root, 'src-tauri/resources/harness-schedule-planner');
const entry = join(resource, 'index.mjs');
const fixturePath = join(root, 'scripts/fixtures/harness-schedule-planner/cases-v2.json');
const evidence = join(root, 'scratch/harness-schedule-bridge-2026-12-02/planner-production-v1');
const sha = (value) => createHash('sha256').update(value).digest('hex');
const epoch = (value) => { const result = Date.parse(value); assert.ok(Number.isFinite(result), 'valid fixture reference'); return result; };
const common = { id: 'test', title: 'Test schedule', prompt: 'Test prompt' };
const now = epoch('2026-12-02T08:00:00.000Z');
const results = [];
const requests = [];
const startedAt = new Date().toISOString();
const started = performance.now();
const totalBudgetMs = 180000;
let serial = 0;
assert.equal(process.version, 'v22.23.5', 'run this offline regression with the independently pinned Node version');

function invoke(op, fields, options = {}) {
  assert.ok(performance.now() - started < totalBudgetMs, 'overall test time budget');
  const request = { protocolVersion: 1, requestId: `planner-test-${++serial}`, op, ...fields };
  const requestBytes = options.raw ?? Buffer.from(JSON.stringify(request));
  const began = performance.now();
  const child = spawnSync(process.execPath, ['--max-old-space-size=96', entry, ...(options.args ?? [])], {
    input: requestBytes, encoding: 'utf8', timeout: 10000, maxBuffer: 262144, windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TZ: 'UTC' },
  });
  assert.ifError(child.error);
  assert.equal(child.status, 0, 'transport exits normally'); assert.equal(child.signal, null); assert.equal(child.stderr, '', 'no diagnostic leakage');
  assert.match(child.stdout, /^[^\r\n]+\n$/, 'one and only one LF-terminated response');
  assert.ok(Buffer.byteLength(child.stdout) <= 262144, 'bounded output');
  const response = JSON.parse(child.stdout);
  assert.equal(response.protocolVersion, 1); assert.equal(response.plannerIdentity, 'friday-harness-schedule-planner/1.0.0'); assert.equal(response.dialect, 'dsh-schedule-0.2.2-rc.2');
  if (!options.raw) assert.equal(response.requestId, options.args ? '' : request.requestId);
  requests.push({ op, requestBytes: requestBytes.length, responseBytes: Buffer.byteLength(child.stdout), elapsedMs: Math.round((performance.now() - began) * 100) / 100, ok: response.ok });
  return response;
}
function success(response) { assert.equal(response.ok, true, JSON.stringify(response)); return response.result; }
function rejection(response, code, category) {
  assert.equal(response.ok, false, 'must refuse'); assert.notEqual(response.error.category, 'internal', 'not an unexpected implementation failure');
  if (code) assert.equal(response.error.code, code); if (category) assert.equal(response.error.category, category);
  assert.ok(response.error.message.length < 240, 'safe bounded error');
  return response.error;
}
function subset(actual, expected) { for (const [key, value] of Object.entries(expected)) assert.deepEqual(actual[key], value, `expected ${key}`); return actual; }
function create(timing, fields = {}) { return success(invoke('normalize', { ...common, timing, nowMs: now, ...fields })).record; }
function timingOfInput(input) {
  switch (input.kind ?? input.engine) {
    case 'after': return { kind: 'after', after_seconds: input.seconds };
    case 'at': return { kind: 'at', at: input.at };
    case 'every': return { kind: 'every', every_seconds: input.seconds };
    case 'daily': return { kind: 'daily', daily: input.raw ?? { time: input.time, time_zone: input.zone } };
    case 'weekly': return { kind: 'weekly', weekly: input.raw ?? { time: input.time, time_zone: input.zone, weekdays: input.weekdays } };
    case 'cron': return { kind: 'cron', cron: input.raw ?? { expression: input.expression, time_zone: input.zone } };
    case 'rrule': return { kind: 'rrule', rrule: input.expression };
    default: throw new Error('Unmapped fixture timing');
  }
}
function fixtureCreate(input, reference = input.now) {
  return invoke('normalize', {
    ...common, title: Object.hasOwn(input, 'title') ? input.title : common.title,
    prompt: Object.hasOwn(input, 'prompt') ? input.prompt : common.prompt,
    timing: timingOfInput(input), nowMs: epoch(reference),
  });
}
function unadornedResolution(result) { return { occurrenceAt: result.occurrenceAt, ...(result.nextScheduledAt === undefined ? {} : { nextScheduledAt: result.nextScheduledAt }) }; }
function ruleRecord(input) {
  return { ...common, kind: input.engine, scheduledAt: input.scheduledAt, ...(input.engine === 'cron' ? { expression: input.expression, timeZone: input.zone } : { rrule: input.expression }) };
}
function executeFixture(fixture) {
  const input = fixture.input;
  switch (fixture.op) {
    case 'create': return subset(success(fixtureCreate(input)).record, fixture.expected);
    case 'createReject': return rejection(fixtureCreate(input), fixture.expected.code);
    case 'roundtrip': {
      const record = success(fixtureCreate(input)).record;
      const decoded = success(invoke('validate', { record })).record;
      assert.deepEqual(decoded, record); return subset(decoded, fixture.expected);
    }
    case 'decode': return subset(success(invoke('validate', { record: input.record })).record, fixture.expected);
    case 'decodeReject': return rejection(invoke('validate', { record: input.record }), fixture.expected.code, 'corrupt_record');
    case 'resolve': {
      const record = success(fixtureCreate(input)).record;
      const actual = unadornedResolution(success(invoke('resolve', { record, acceptedAtMs: epoch(input.acceptedAt) })));
      assert.deepEqual(actual, fixture.expected); return actual;
    }
    case 'resolveRecord':
    case 'resolveRule': {
      const actual = unadornedResolution(success(invoke('resolve', { record: input.record ?? ruleRecord(input), acceptedAtMs: epoch(input.acceptedAt) })));
      assert.deepEqual(actual, fixture.expected); return actual;
    }
    case 'resolveReject': return rejection(invoke('resolve', { record: ruleRecord(input), acceptedAtMs: epoch(input.acceptedAt) }), fixture.expected.code);
    case 'ruleNextReject': return rejection(fixtureCreate(input, input.after), fixture.expected.code);
    case 'sequence': {
      const normalized = fixtureCreate(input, input.after);
      let sequence;
      let constructionRefusal;
      if (!normalized.ok) {
        const error = rejection(normalized, undefined, 'input');
        assert.ok(['time_out_of_range', 'not_future'].includes(error.code), 'validated no-future construction refusal');
        constructionRefusal = { category: error.category, code: error.code, originalNullSentinelMappedAt: 'normalize', directRuleNextReturnObserved: false };
        sequence = [null];
      } else {
        const preview = success(invoke('preview', { record: normalized.result.record, limit: input.count }));
        sequence = preview.occurrences.map((item) => item.at);
        if (preview.exhausted && sequence.length < input.count) sequence.push(null);
      }
      assert.deepEqual(sequence, fixture.expected.sequence); return { sequence, ...(constructionRefusal ? { constructionRefusal } : {}) };
    }
    case 'parseAccept': {
      const record = success(fixtureCreate(input, '2026-01-01T00:00:00.000Z')).record;
      const firstLine = record.rrule?.split('\n')[0];
      const actual = { kind: 'accepted', expression: record.expression ?? record.rrule, timeZone: record.timeZone ?? (/^DTSTART;TZID=([^:]+):/.exec(firstLine)?.[1] ?? 'UTC') };
      return subset(actual, fixture.expected);
    }
    case 'parseReject': {
      const error = rejection(fixtureCreate(input, '2026-01-01T00:00:00.000Z'));
      const reason = { invalid_rule: 'syntax', invalid_time_zone: 'time_zone', frequency_too_high: 'density' }[error.code];
      assert.ok(reason, 'must refuse parsing, not an absent future occurrence');
      return subset({ kind: 'rejected', reason }, fixture.expected);
    }
    case 'rruleUpdate':
    case 'rruleUpdateReject': {
      const record = success(fixtureCreate(input)).record;
      const { rrule, ...patch } = input.change;
      if (rrule !== undefined) patch.timing = { kind: 'rrule', rrule };
      const response = invoke('update', { record, patch, nowMs: epoch(input.editNow), resume: input.recompute });
      return fixture.op === 'rruleUpdateReject' ? rejection(response, fixture.expected.code) : subset(success(response).record, fixture.expected);
    }
    default: throw new Error(`Unmapped fixture operation ${fixture.op}`);
  }
}
async function test(id, fn, extra = {}) {
  const began = performance.now();
  try { const actual = await fn(); results.push({ id, ...extra, status: 'passed', elapsedMs: Math.round((performance.now() - began) * 100) / 100, ...(actual === undefined ? {} : { actual }) }); }
  catch (error) { results.push({ id, ...extra, status: 'failed', elapsedMs: Math.round((performance.now() - began) * 100) / 100, error: { name: error.name, message: error.message, stack: error.stack } }); console.error(JSON.stringify({ id, error: error.message })); }
}

const sourceManifest = JSON.parse(await readFile(join(resource, 'source-manifest.json'), 'utf8'));
const inventoryBytes = await readFile(join(resource, 'inventory.json'));
const inventory = JSON.parse(inventoryBytes);
assert.equal(inventory.schemaVersion, 1); assert.equal(inventory.protocolVersion, 1);
assert.equal(inventory.plannerIdentity, 'friday-harness-schedule-planner/1.0.0'); assert.equal(inventory.dialect, 'dsh-schedule-0.2.2-rc.2');
assert.deepEqual(inventory.files, (await snapshotFiles(resource)).filter((item) => item.relativePath !== 'inventory.json'), 'complete inventory matches all actual package bytes');
const verified = [];
for (const item of [sourceManifest.adapter, ...sourceManifest.dependencies]) {
  const path = item.relativePath ?? item.path; const bytes = await readFile(join(resource, path));
  assert.equal(bytes.length, item.bytes); assert.equal(sha(bytes), item.sha256); verified.push({ path, bytes: bytes.length, sha256: sha(bytes) });
}
const fixtureBytes = await readFile(fixturePath); const fixtures = JSON.parse(fixtureBytes);
assert.equal(fixtures.length, 175); assert.equal(new Set(fixtures.map((fixture) => fixture.id)).size, 175);
assert.equal(sha(fixtureBytes), 'a48eee763b3eb4c1240b340d127efb26263ee78ced53f389cb661925573a309e', 'original fixture bytes are unchanged');
for (const fixture of fixtures) await test(fixture.id, () => executeFixture(fixture), { suite: 'mapped-upstream-fixtures', group: fixture.group, originalOperation: fixture.op });

const timings = [
  { kind: 'after', after_seconds: 90 }, { kind: 'at', at: '2026-12-03T09:00:00Z' }, { kind: 'every', every_seconds: 60 },
  { kind: 'daily', daily: { time: '09:00:00', time_zone: 'Africa/Lagos' } },
  { kind: 'weekly', weekly: { time: '09:00:00', time_zone: 'Africa/Lagos', weekdays: [5, 1, 3] } },
  { kind: 'cron', cron: { expression: '0 9 * * 1-5', time_zone: 'Africa/Lagos' } },
  { kind: 'rrule', rrule: 'DTSTART:20261203T090000Z\nRRULE:FREQ=DAILY;COUNT=3' },
];
for (const timing of timings) {
  await test(`protocol_${timing.kind}_roundtrip_preview_and_descriptive_update`, () => {
    const record = create(timing);
    const decoded = success(invoke('validate', { record })).record; assert.deepEqual(decoded, record);
    const preview = success(invoke('preview', { record, limit: 5 })); assert.equal(preview.occurrences[0].at, record.scheduledAt); assert.match(preview.occurrences[0].local, /[+-]\d{2}:\d{2}$/);
    const edited = success(invoke('update', { record, patch: { title: '  Revised  ', prompt: '  Revised prompt  ' }, nowMs: epoch('2026-12-20T12:00:00Z'), resume: false })).record;
    assert.equal(edited.title, 'Revised'); assert.equal(edited.prompt, 'Revised prompt'); assert.equal(edited.kind, record.kind); assert.equal(edited.scheduledAt, record.scheduledAt);
    return { kind: record.kind, previewCount: preview.occurrences.length, exhausted: preview.exhausted };
  }, { suite: 'focused' });
}
const every = create({ kind: 'every', every_seconds: 60 });
await test('resolve_latest_due_without_backlog', () => {
  const result = success(invoke('resolve', { record: every, acceptedAtMs: now + 24 * 60 * 60 * 1000 + 321 }));
  assert.deepEqual(result, { occurrenceAt: '2026-12-03T08:00:00.000Z', nextScheduledAt: '2026-12-03T08:01:00.000Z', coalesced: true, exhausted: false });
}, { suite: 'focused' });
await test('one_shot_exact_and_late_resolution_exhausts', () => {
  for (const timing of timings.slice(0, 2)) {
    const record = create(timing);
    const exact = success(invoke('resolve', { record, acceptedAtMs: epoch(record.scheduledAt) }));
    const late = success(invoke('resolve', { record, acceptedAtMs: epoch(record.scheduledAt) + 86400000 }));
    assert.deepEqual(exact, { occurrenceAt: record.scheduledAt, coalesced: false, exhausted: true }); assert.deepEqual(late, exact);
    rejection(invoke('resolve', { record, acceptedAtMs: epoch(record.scheduledAt) - 1 }), 'not_due');
  }
}, { suite: 'focused' });
await test('unchanged_after_resume_keeps_absolute_target', () => {
  const record = create(timings[0]);
  const rearmed = success(invoke('update', { record, patch: {}, nowMs: now + 1000, resume: true })).record;
  assert.equal(rearmed.kind, 'at'); assert.equal(rearmed.scheduledAt, record.scheduledAt);
  rejection(invoke('update', { record, patch: {}, nowMs: now + 90001, resume: true }), 'not_future');
}, { suite: 'focused' });
await test('unchanged_daily_resume_finds_future', () => {
  const record = create(timings[3]);
  const rearmed = success(invoke('update', { record, patch: {}, nowMs: epoch('2026-12-20T12:00:00Z'), resume: true })).record;
  assert.equal(rearmed.scheduledAt, '2026-12-21T08:00:00.000Z');
}, { suite: 'focused' });
await test('canonical_equivalent_timing_does_not_reanchor', () => {
  const record = create({ kind: 'weekly', weekly: { time: '09:00:00', time_zone: 'UTC', weekdays: [1, 3, 5] } });
  const edited = success(invoke('update', { record, patch: { timing: { kind: 'weekly', weekly: { time: '09:00:00.000', time_zone: 'Etc/UTC', weekdays: [5, 3, 1] } } }, nowMs: epoch('2026-12-20T12:00:00Z'), resume: false })).record;
  assert.equal(edited.scheduledAt, record.scheduledAt);
}, { suite: 'focused' });
await test('changed_timing_reanchors_and_preserves_identity', () => {
  const edited = success(invoke('update', { record: every, patch: { timing: { kind: 'daily', daily: { time: '10:00:00', time_zone: 'UTC' } } }, nowMs: epoch('2026-12-20T12:00:00Z'), resume: false })).record;
  assert.equal(edited.id, every.id); assert.equal(edited.kind, 'daily'); assert.equal(edited.scheduledAt, '2026-12-21T10:00:00.000Z');
}, { suite: 'focused' });
await test('finite_count_exhaustion_and_resume_refusal', () => {
  const record = create({ kind: 'rrule', rrule: 'DTSTART:20261203T090000Z\nRRULE:FREQ=DAILY;COUNT=2' });
  const preview = success(invoke('preview', { record, limit: 5 })); assert.equal(preview.exhausted, true); assert.equal(preview.occurrences.length, 2);
  const result = success(invoke('resolve', { record, acceptedAtMs: epoch('2026-12-20T12:00:00Z') })); assert.equal(result.occurrenceAt, '2026-12-04T09:00:00.000Z'); assert.equal(result.exhausted, true); assert.equal(result.coalesced, true);
  rejection(invoke('update', { record, patch: {}, nowMs: epoch('2026-12-20T12:00:00Z'), resume: true }), 'not_future');
}, { suite: 'focused' });
for (const [expression, expected] of [['0 9 30 2 *', null], ['0 9 31 4 */2', null], ['0 9 29 2 *', '2028-02-29T09:00:00.000Z'], ['0 9 30 2 1', '2027-02-01T09:00:00.000Z'], ['0 9 31 2,3 *', '2027-03-31T09:00:00.000Z']]) {
  await test(`cron_calendar_proof_${expression}`, () => {
    const response = invoke('normalize', { ...common, timing: { kind: 'cron', cron: { expression, time_zone: 'UTC' } }, nowMs: now });
    if (expected === null) rejection(response, 'time_out_of_range'); else assert.equal(success(response).record.scheduledAt, expected);
  }, { suite: 'focused' });
}
await test('empty_cron_saved_floor_is_retained_then_exhausted', () => {
  const record = { ...common, kind: 'cron', expression: '0 9 30 2 *', timeZone: 'UTC', scheduledAt: '2026-12-02T09:00:00.123Z' };
  assert.deepEqual(success(invoke('resolve', { record, acceptedAtMs: epoch('2026-12-20T12:00:00Z') })), { occurrenceAt: record.scheduledAt, coalesced: false, exhausted: true });
  const preview = success(invoke('preview', { record, limit: 100 })); assert.equal(preview.occurrences.length, 1); assert.equal(preview.exhausted, true);
}, { suite: 'focused' });

const invalids = [
  ['unknown_operation', 'unknown', {}, 'unsupported_operation', 'protocol'],
  ['unknown_top_field', 'validate', { record: every, extra: true }, 'invalid_request', 'protocol'],
  ['unknown_record_field', 'validate', { record: { ...every, extra: true } }, 'corrupt_schedule_log', 'corrupt_record'],
  ['oversized_prompt', 'normalize', { ...common, prompt: 'x'.repeat(32769), timing: timings[0], nowMs: now }, 'invalid_prompt', 'input'],
  ['utf8_prompt_bytes', 'normalize', { ...common, prompt: '🟣'.repeat(8193), timing: timings[0], nowMs: now }, 'invalid_prompt', 'input'],
  ['oversized_expression', 'normalize', { ...common, timing: { kind: 'rrule', rrule: 'x'.repeat(8193) }, nowMs: now }, 'invalid_rule', 'input'],
  ['oversized_zone', 'normalize', { ...common, timing: { kind: 'daily', daily: { time: '09:00:00', time_zone: 'x'.repeat(129) } }, nowMs: now }, 'invalid_time_zone', 'input'],
  ['oversized_id', 'normalize', { ...common, id: 'x'.repeat(129), timing: timings[0], nowMs: now }, 'invalid_id', 'input'],
  ['fractional_reference', 'normalize', { ...common, timing: timings[0], nowMs: now + 0.5 }, 'time_out_of_range', 'input'],
  ['reference_year_10000', 'normalize', { ...common, timing: timings[0], nowMs: epoch('+010000-01-01T00:00:00Z') }, 'time_out_of_range', 'input'],
  ['invalid_prompt_type', 'normalize', { ...common, prompt: 1, timing: timings[0], nowMs: now }, 'invalid_prompt', 'input'],
  ['invalid_timing_type', 'normalize', { ...common, timing: null, nowMs: now }, 'invalid_rule', 'input'],
  ['prototype_timing_kind', 'normalize', { ...common, timing: { kind: 'toString', toString: 'x' }, nowMs: now }, 'invalid_rule', 'input'],
  ['limit_zero', 'preview', { record: every, limit: 0 }, 'invalid_limit', 'input'],
  ['limit_101', 'preview', { record: every, limit: 101 }, 'invalid_limit', 'input'],
  ['unknown_patch_field', 'update', { record: every, patch: { scheduledAt: every.scheduledAt }, nowMs: now, resume: false }, 'invalid_request', 'input'],
  ['resume_type', 'update', { record: every, patch: {}, nowMs: now, resume: 1 }, 'invalid_resume', 'input'],
  ['corrupt_untrimmed_prompt', 'validate', { record: { ...every, prompt: ' test ' } }, 'corrupt_schedule_log', 'corrupt_record'],
];
for (const [id, op, fields, code, category] of invalids) await test(id, () => { rejection(invoke(op, fields), code, category); }, { suite: 'focused' });
const malformed = [
  ['invalid_utf8', Buffer.from([0xc3, 0x28]), 'invalid_utf8'],
  ['invalid_json', Buffer.from('{'), 'invalid_json'],
  ['two_json_values', Buffer.from('{}\n{}'), 'invalid_json'],
  ['bom_refused', Buffer.from('\ufeff{}'), 'invalid_json'],
  ['duplicate_keys', Buffer.from('{"protocolVersion":1,"protocolVersion":1}'), 'duplicate_key'],
  ['duplicate_escaped_keys', Buffer.from('{"record":1,"rec\\u006frd":2}'), 'duplicate_key'],
  ['reserved_key', Buffer.from('{"__proto__":{}}'), 'unsafe_key'],
  ['depth_limit', Buffer.from('['.repeat(14) + '0' + ']'.repeat(14)), 'structure_too_deep'],
  ['value_limit', Buffer.from('[' + Array(4097).fill('0').join(',') + ']'), 'too_many_values'],
  ['input_byte_limit', Buffer.from(' '.repeat(131073)), 'input_too_large'],
];
for (const [id, raw, code] of malformed) await test(id, () => { rejection(invoke('unused', {}, { raw }), code, 'protocol'); }, { suite: 'focused' });
await test('arguments_refused', () => { rejection(invoke('unused', {}, { args: ['untrusted-path'] }), 'unexpected_arguments', 'protocol'); }, { suite: 'focused' });
await test('maximum_prompt_and_preview_are_bounded', () => {
  const record = create(timings[2], { prompt: 'x'.repeat(32768) });
  const preview = success(invoke('preview', { record, limit: 100 })); assert.equal(preview.occurrences.length, 100); assert.equal(preview.exhausted, false);
}, { suite: 'focused' });
await test('no_response_before_stdin_eof', async () => {
  const child = spawn(process.execPath, ['--max-old-space-size=96', entry], { windowsHide: true, env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TZ: 'UTC' } });
  let stdout = ''; let stderr = ''; child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; }); child.stderr.on('data', (chunk) => { stderr += chunk; });
  const exit = new Promise((resolvePromise, reject) => { child.once('error', reject); child.once('close', (code, signal) => resolvePromise({ code, signal })); });
  const timer = setTimeout(() => child.kill(), 10000);
  try {
    child.stdin.write(JSON.stringify({ protocolVersion: 1, requestId: 'eof-test', op: 'validate', record: every }));
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 150)); assert.equal(stdout, '');
    child.stdin.end(); const exited = await exit; assert.equal(exited.code, 0); assert.equal(exited.signal, null); assert.equal(stderr, ''); assert.equal(JSON.parse(stdout).ok, true);
  } finally { clearTimeout(timer); if (child.exitCode === null) { child.kill(); await exit; } }
}, { suite: 'focused' });
await test('explicit_time_results_ignore_incidental_clock_seed_and_have_no_forbidden_effects', () => {
  const observations = [];
  for (const seed of [0, 4102444800000]) {
    const child = spawnSync(process.execPath, ['--max-old-space-size=96', join(root, 'scripts/fixtures/harness-schedule-planner/purity-guard.mjs'), String(seed)], {
      encoding: 'utf8', timeout: 10000, maxBuffer: 4096, windowsHide: true,
      env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TZ: 'UTC' },
    });
    assert.ifError(child.error); assert.equal(child.status, 0, child.stderr); assert.equal(child.signal, null); assert.equal(child.stderr, '');
    const actual = JSON.parse(child.stdout); assert.equal(actual.ok, true); assert.equal(actual.operations, 35); assert.equal(actual.importClockReads, 1); assert.deepEqual(actual.deniedEffects, []);
    observations.push(actual);
  }
  assert.equal(observations[0].resultSha256, observations[1].resultSha256, 'explicit-time results ignore incidental dependency clock seeds');
  assert.deepEqual(observations[0].incidentalDateCalls, observations[1].incidentalDateCalls, 'the same incidental constructor sites are exercised');
  return observations;
}, { suite: 'purity-guard' });

async function snapshotFiles(directory) {
  const files = [];
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) files.push(...await snapshotFiles(path));
    else { const bytes = await readFile(path); files.push({ relativePath: relative(resource, path).replaceAll('\\', '/'), bytes: bytes.length, sha256: sha(bytes) }); }
  }
  return files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
}
const counts = results.reduce((total, result) => ({ ...total, [result.status]: (total[result.status] ?? 0) + 1 }), {});
const suites = {};
for (const result of results) { suites[result.suite] ??= {}; suites[result.suite][result.status] = (suites[result.suite][result.status] ?? 0) + 1; }
const report = {
  scope: 'Production stdin subprocesses plus a direct incidental-clock-seed independence and forbidden-effect guard; offline recurrence package; no Harness SEA, service, native host, durable store or application acceptance.',
  startedAt, completedAt: new Date().toISOString(), elapsedMs: Math.round((performance.now() - started) * 100) / 100,
  runtime: { execPath: process.execPath, version: process.version, sha256: sha(await readFile(process.execPath)), timezone: 'UTC' },
  bounds: { subprocessTimeoutMs: 10000, maxOldSpaceMb: 96, maxBuffer: 262144, totalBudgetMs, sequential: true },
  fixtureMapping: {
    create: 'normalize', roundtrip: 'normalize then validate', decode: 'validate', resolve: 'normalize then resolve', resolveRecord: 'resolve',
    sequence: 'normalize at after, then preview; only input/not_future or input/time_out_of_range maps to the fixture null exhaustion sentinel. Each mapped refusal is recorded explicitly; no direct rule.next return is claimed for it, and no timeout/transport/protocol failure maps to exhaustion.',
    parse: 'normalize at a known pre-DTSTART reference; public error codes map to original parser reasons; parseAccept reads the canonical record. Construction is stricter than permissive parse, and no permissive-only acceptance case is claimed.',
    ruleNextReject: 'normalize refuses the same out-of-range reference at the protocol boundary; this does not claim a direct rule.next invocation',
    resolveRule: 'resolve with an explicit durable record retaining the supplied committed floor',
    rruleUpdate: 'normalize then update; change.rrule becomes patch.timing and recompute becomes resume',
    frozenObjects: 'Not claimed across JSON serialization. Original adapter fixture covered freezing; production boundary compares values only.',
  },
  inputs: { fixtureSha256: sha(fixtureBytes), runnerSha256: sha(await readFile(fileURLToPath(import.meta.url))), sourceManifestSha256: sha(await readFile(join(resource, 'source-manifest.json'))), inventorySha256: sha(inventoryBytes), inventoryFileCount: inventory.files.length },
  verifiedSourceFiles: verified, productionFiles: await snapshotFiles(resource), counts, suites, requests, results,
};
await mkdir(evidence, { recursive: true });
const reportPath = join(evidence, `results-${Date.now()}.json`);
await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ reportPath, counts, suites, subprocesses: requests.length, elapsedMs: report.elapsedMs }));
if (counts.failed) process.exitCode = 1;
