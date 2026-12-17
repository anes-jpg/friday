import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { brotliDecompressSync } from 'node:zlib';
import vm from 'node:vm';

// Opt-in offline source contract. No executable/Loader/provider is launched.
// This keeps exact embedded rc2 code distinct from older saved audit excerpts.
const exe = await readFile('scratch/dsh-provider-probe/0.2.2rc2/deepseek-harness-sdk-runtime-win-x64.exe');
const hash = value => createHash('sha256').update(value).digest('hex');
assert.equal(hash(exe), 'a3a56fad32059c85e520d892821e50ce5fe4ebcc88eac2c48839f4207efc8e39');
const manifest = JSON.parse(exe.subarray(94443354, 98133713));
function embedded(name, expected) {
  const pair = manifest.offsets[`/node/node_modules/@deepseek-ai/${name}/lib/index.js`];
  assert.ok(pair);
  const source = brotliDecompressSync(exe.subarray(98133744 + pair[0], 98133744 + pair[0] + pair[1])).toString('utf8');
  assert.equal(hash(source), expected, name);
  return source;
}
function declaration(source, signature) {
  const from = source.indexOf(signature);
  const to = source.indexOf('\n}', from);
  assert.ok(from >= 0 && to > from);
  return source.slice(from, to + 2);
}
const prompt = embedded('dsh-system-prompt', '619c2f5d6291377e85eb2a682476ab5fa96a2c5e03230fbf0ed6c4d06fa704ac');
const driver = embedded('dsh-agent-loop', 'f09f60814d4e96a880f41b9fc3832f33c56a28f954f48810d8439ce83ad6ffa8');
const compact = embedded('dsh-compaction-basic', 'e1a3019949d01b22baa91d6eb672d9559d76b97fb5bb45e0428715a316bf11d4');
const pairing = embedded('dsh-compaction', '9db5200bd40b7d046e52308c7cbf209fd95946b22c0a7d10b0a082a992b04533');

// Execute refreshContext itself, including required contexts under suppression.
const methodStart = prompt.indexOf('\trefreshContext(assembly, context = {}) {');
const methodEnd = prompt.indexOf('\n\t}', methodStart) + 3;
assert.ok(methodStart > 0 && methodEnd > methodStart);
const refreshContext = new vm.Script(declaration(prompt, 'function resolveContext(')
  + '\n({' + prompt.slice(methodStart, methodEnd) + '\n}).refreshContext').runInNewContext();
let liveText = '';
const providers = new Map([['friday:work-context', { name: 'friday:work-context', required: true,
  order: 100, interpolate: false, text: ({ agent }) => `${agent.id}:${liveText}` }]]);
const registry = { layers: { merge: () => providers,
  global: { runtimeContextSuppressors: { isEmpty: () => false } }, chainLayers: () => [] } };
const frame = { agent: { id: 'exact-agent' }, scope: {} };
const accepted = { contexts: [] };
assert.equal(refreshContext.call(registry, accepted, frame).contexts[0].text, 'exact-agent:');
liveText = 'fresh native content';
assert.equal(refreshContext.call(registry, accepted, frame).contexts[0].text, 'exact-agent:fresh native content');
assert.equal(accepted.contexts.length, 0);
console.log('PASS unchanged pinned refreshContext restores current required Agent-bound context');

// Bind the timing to the actual pinned request method, not a guessed hook name.
const requestStart = driver.indexOf('const { config, preparedCall } = await this.prepareRequest(turn, step, decision.selection, signal);');
const refreshStart = driver.indexOf('this.loopCtx.systemPrompt.refreshContext(assembly,', requestStart);
const requestBuild = driver.indexOf('const request = this.buildRequest(config, preparedCall, assembly.tools,', requestStart);
assert.ok(requestStart > 0 && requestStart < refreshStart && refreshStart < requestBuild);
assert.ok(driver.includes('await this.dispatch.waterfall("agent/request", {'));
assert.ok(driver.includes('live.settle("assistant/attempt"'));
console.log('PASS pinned driver refresh occurs after awaited request middleware and before request assembly');

// Run exact pairing/range code, retaining the system head and complete tool pairs.
const pairingStart = pairing.indexOf('const balanceCacheBySession');
const pairingEnd = pairing.indexOf('//#endregion', pairingStart);
const selector = new vm.Script(pairing.slice(pairingStart, pairingEnd) + '\n'
  + declaration(compact, 'function systemHead(') + '\n'
  + declaration(compact, 'function selectCompactableRange(')
  + '\n({ selectCompactableRange, toolPairingBalancedBefore });').runInNewContext();
function surface(events) {
  return { surface: { nodes: events.map(event => event.seq), replaceGeneration: 0 },
    eventAt: seq => events.find(event => event.seq === seq) };
}
const session = surface([
  { seq: 1, type: 'system/message', data: {} },
  { seq: 2, type: 'user/message', data: {} },
  { seq: 3, type: 'assistant/message', data: { message: { content: [{ type: 'tool-call' }] } } },
  { seq: 4, type: 'tool/result', data: {} },
  { seq: 5, type: 'user/message', data: {} },
]);
const measurement = { nodes: [{ seq: 1, tokens: 1000 }, { seq: 2, tokens: 9000 },
  { seq: 3, tokens: 1000 }, { seq: 4, tokens: 1000 }, { seq: 5, tokens: 5000 }] };
const range = selector.selectCompactableRange(session, measurement, 4587);
assert.equal(range.start, 2); assert.equal(range.end, 4);
assert.equal(selector.toolPairingBalancedBefore(session, 4), false);
assert.equal(selector.toolPairingBalancedBefore(session, 5), true);
console.log('PASS unchanged pinned compaction range keeps the system head and balanced recent tail');

// Execute the exact runtime-context projector. A changed UUID outside the
// section text must not append duplicates; a shadowed snapshot is refreshed.
const projectionStart = driver.indexOf('var RuntimeContextProjection = class {');
const projectionEnd = driver.indexOf('\n};', projectionStart) + 3;
assert.ok(projectionStart > 0 && projectionEnd > projectionStart);
const Projection = new vm.Script(driver.slice(projectionStart, projectionEnd)
  + '\nRuntimeContextProjection;').runInNewContext({
  eventsNewestFirst: () => [], isOwned: message => message.source?.kind === 'runtime-context',
  sectionsOf: message => message.source.sections,
  isReplacementSurfaceEvent: event => event.type === 'test/replacement',
  deepEqualJson: isDeepStrictEqual, SOURCE: 'runtime-context', CLEARED: 'cleared',
  createUserMessage: value => value,
});
let observe;
const projectionSession = { surface: { nodes: [] } };
const projection = new Projection({ on(name, fn) { assert.equal(name, 'session/event'); observe = fn; } }, projectionSession);
const sections = [{ name: 'friday:work-context', text: 'stable protected context' }];
const message = projection.project(sections);
assert.equal(message.source.kind, 'runtime-context');
assert.equal(message.source.form, 'snapshot');
observe(projectionSession, { type: 'user/message', seq: 7, data: message });
assert.equal(projection.project(sections), undefined);
observe(projectionSession, { type: 'test/replacement', sourceEventSeqs: [7] });
assert.ok(projection.project(sections));
console.log('PASS unchanged pinned projector reuses equal snapshots and restores compacted context');
console.log(JSON.stringify({ checks: 4, runtimeSha256: hash(exe),
  limitations: ['Only exact extracted pure methods run; Cordis, native host and real Agent/LLM do not.',
    'The executable is read as bytes and is never launched. No dependency or network operation runs.'] }, null, 2));
