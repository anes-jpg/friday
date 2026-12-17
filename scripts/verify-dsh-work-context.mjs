import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// A focused source-boundary verifier, NOT native or pinned-Loader acceptance.
// The actual integrated helper runs unchanged against explicit service seams.
const source = await readFile('src-tauri/src/dsh_host_plugin.mjs', 'utf8');
const start = '// BEGIN runtime work-context bridge.';
const end = '// END runtime work-context bridge.';
assert.equal(source.split(start).length, 2);
assert.equal(source.split(end).length, 2);
const bridgeSource = source.slice(source.indexOf(start), source.indexOf(end));
const createBridge = new vm.Script(bridgeSource + '\ncreateRuntimeWorkContextBridge;', {
  filename: 'integrated-runtime-work-context-bridge',
}).runInNewContext({ Buffer, AbortSignal, Error, Map, WeakMap, Set, Number, Promise });
const tick = async () => { await Promise.resolve(); await Promise.resolve(); };
let checks = 0;
async function check(name, run) {
  await run();
  checks += 1;
  process.stdout.write(`PASS ${name}\n`);
}
function fixture() {
  const hooks = new Map();
  const effects = [];
  const agents = new Map();
  const calls = [];
  const compactions = [];
  const settings = { failPrepare: false, blocked: false, invalidOwner: false,
    failCommit: false, decline: false, total: 0, compactedTotal: 0, balanced: true,
    window: 32768, afterPrepare: null };
  let section;
  let preparations = 0;
  const ctx = {
    agents,
    systemPrompt: { context(value) { section = value; } },
    on(name, fn, options) {
      const entries = hooks.get(name) ?? [];
      options?.prepend ? entries.unshift(fn) : entries.push(fn);
      hooks.set(name, entries);
    },
    effect(fn) { effects.push(fn()); },
    tokenMeter: {
      estimateMessage(message) { return message.estimate ?? 20; },
      measure(session) {
        return { totalTokens: settings.total,
          nodes: session.surface.nodes.map(seq => ({ seq, tokens: session.eventAt(seq).price ?? 0 })) };
      },
    },
    llm: { async resolveModelInfo() { return { context: { contextWindow: settings.window }, defaultMaxTokens: 4096 }; } },
    compaction: { async compactRegion(from, to, agent, signal) {
      assert.equal(signal.aborted, false);
      compactions.push({ from, to, agent });
      settings.total = settings.compactedTotal;
      return { shadowedRange: { start: from, end: to } };
    } },
  };
  agents.turnBoundaryOf = session => ({ openTurnStartSeq: session.turnStart });
  function agent(id = 'root') {
    const events = new Map();
    const value = { id, session: { id, turnStart: 0, surface: { nodes: [] },
      requestHeader() { return undefined; }, eventAt(seq) { return events.get(seq); } } };
    value.events = events;
    value.revoked = false;
    value.proof = { sdkSessionId: id };
    agents.set(id, value);
    return value;
  }
  function record(agentValue, type, data, price = 0) {
    const seq = agentValue.events.size + 1;
    const event = { seq, type, data, price };
    agentValue.events.set(seq, event);
    if (['user/message', 'assistant/message', 'system/message'].includes(type)) agentValue.session.surface.nodes.push(seq);
    if (type === 'turn/start') agentValue.session.turnStart = seq;
    for (const fn of hooks.get('session/event') ?? []) fn(agentValue.session, event);
    return event;
  }
  const bridge = createBridge({ ctx,
    toolPairingBalancedBefore() { return settings.balanced; },
    async resolveOwner(agentValue, signal) {
      signal.throwIfAborted();
      return { proof: agentValue.proof, assertCurrent() {
        if (agentValue.revoked) throw new Error('Exact child epoch revoked');
      } };
    },
    async rawPost(path, body, signal) {
      calls.push({ path, body, signal });
      if (path === '/context/commit') {
        if (settings.failCommit) throw new Error('Commit reply lost');
        return { receipt: { delivery: body.delivery } };
      }
      assert.equal(path, '/context/prepare');
      if (settings.failPrepare) throw new Error('Native context unavailable');
      const text = settings.decline ? '' : `Saved context for ${body.sdkSessionId}`;
      const fingerprint = createHash('sha256').update(text).digest('hex');
      const requestId = `preparation-${++preparations}`;
      const response = { packet: { text, blocked: settings.blocked, fingerprint,
        requestId, usedBytes: Buffer.byteLength(text), budgetBytes: body.maxContextBytes },
        ...(text ? { receipt: { ...body, requestId, fingerprint, delivery: 'prepared' } } : {}) };
      if (settings.invalidOwner) response.receipt.sdkSessionId = 'unrelated';
      settings.afterPrepare?.();
      return response;
    },
  });
  async function pre(agentValue, messages = [], options = {}) {
    const controller = options.controller ?? new AbortController();
    const args = { agent: agentValue, turn: options.turn ?? 1, step: options.step ?? 1, signal: controller.signal };
    const decision = options.decision ?? { kind: 'enter', messages };
    const result = await hooks.get('agent/pre-step')[0](args, async () => decision);
    return { ...args, controller, result, decision };
  }
  async function request(frame, config = { provider: 'friday-workspace-v1', model: 'local', maxTokens: 4096 }) {
    return hooks.get('agent/request')[0](frame, async () => config);
  }
  function snapshot(agentValue) {
    const text = section.text({ agent: agentValue });
    return record(agentValue, 'user/message', { id: `snapshot-${agentValue.events.size}`,
      source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name: bridge.sectionName, text }] }, content: [] });
  }
  return { ctx, agents, agent, record, pre, request, snapshot, calls, settings, compactions, effects,
    text: value => section.text({ agent: value }), section, hooks };
}
function human(text = 'Build the workspace', estimate = 20) {
  return { id: 'human-input', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }], estimate };
}

await check('required context refresh is Agent-bound and preserves exact claimed input', async () => {
  const f = fixture(), a = f.agent(), input = human();
  assert.equal(f.section.required, true);
  assert.equal(f.section.interpolate, false);
  assert.equal(f.text(a), '');
  const frame = await f.pre(a, [input]);
  assert.equal(frame.result, frame.decision);
  assert.equal(frame.result.messages[0], input);
  const config = { provider: 'friday-workspace-v1', model: 'local' };
  assert.equal(await f.request(frame, config), config);
  assert.equal(f.text(a), 'Saved context for root');
  assert.equal(f.calls[0].body.query, 'Build the workspace');
  assert.deepEqual(input.source, { kind: 'user' });
});
await check('surface admission alone is never classified as a model attempt', async () => {
  const f = fixture(), a = f.agent(), frame = await f.pre(a, [human()]);
  await f.request(frame);
  f.snapshot(a);
  assert.equal(f.calls.filter(call => call.path.endsWith('/commit')).length, 0);
  const attempt = f.record(a, 'assistant/attempt', { turn: 1, step: 1 });
  await tick();
  const commit = f.calls.find(call => call.path.endsWith('/commit')).body;
  assert.equal(commit.delivery, 'submitted');
  assert.ok(commit.contextEventSeq < commit.requestEventSeq);
  assert.equal(commit.requestEventSeq, attempt.seq);
});
await check('unchanged context text reuses a retained snapshot across steps', async () => {
  const f = fixture(), a = f.agent();
  const first = await f.pre(a, [human()]);
  await f.request(first);
  const snapshot = f.snapshot(a);
  f.record(a, 'assistant/message', { turn: 1, step: 1, content: [] });
  const second = await f.pre(a, [], { step: 2 });
  await f.request(second);
  assert.equal(f.text(a), snapshot.data.source.sections[0].text);
  f.record(a, 'assistant/attempt', { turn: 1, step: 2 });
  assert.equal(f.calls.filter(call => call.path.endsWith('/commit'))[1].body.contextEventSeq, snapshot.seq);
});
await check('parallel agents never share cached text, queries or native proof', async () => {
  const f = fixture(), a = f.agent('a'), b = f.agent('b');
  const af = await f.pre(a, [human('Project A')]);
  const bf = await f.pre(b, [human('Project B')]);
  await Promise.all([f.request(af), f.request(bf)]);
  assert.equal(f.text(a), 'Saved context for a');
  assert.equal(f.text(b), 'Saved context for b');
  assert.deepEqual(f.calls.map(call => [call.body.sdkSessionId, call.body.query]), [['a', 'Project A'], ['b', 'Project B']]);
});
await check('replaced Agent identity cannot reuse an accepted frame', async () => {
  const f = fixture(), a = f.agent(), frame = await f.pre(a, [human()]);
  f.agent();
  await assert.rejects(f.request(frame), /exact live request frame/);
  assert.equal(f.text(a), '');
  assert.equal(f.calls.length, 0);
});
await check('child revocation while context is loading rejects late preparation', async () => {
  const f = fixture(), a = f.agent('child');
  a.proof = { sdkSessionId: 'child', memberBindingId: 'epoch-1', rootSdkSessionId: 'root' };
  f.settings.afterPrepare = () => { a.revoked = true; };
  await assert.rejects(f.request(await f.pre(a, [human()])), /epoch revoked/);
  assert.equal(f.text(a), '');
  assert.equal(f.calls[0].body.memberBindingId, 'epoch-1');
});
await check('failed native retrieval clears the previous runtime text', async () => {
  const f = fixture(), a = f.agent();
  await f.request(await f.pre(a, [human()]));
  const second = await f.pre(a, [], { step: 2 });
  f.settings.failPrepare = true;
  await assert.rejects(f.request(second), /Native context unavailable/);
  assert.equal(f.text(a), '');
  assert.equal(f.calls.find(call => call.path.endsWith('/commit')).body.delivery, 'uncertain');
});
await check('rejected and cancelled pre-steps cannot prepare context', async () => {
  const f = fixture(), a = f.agent();
  await f.pre(a, [], { decision: { kind: 'reject' } });
  await assert.rejects(f.request({ agent: a, turn: 1, step: 1 }), /no accepted exact pre-step/);
  const controller = new AbortController();
  controller.abort();
  await f.pre(a, [], { controller });
  assert.equal(f.calls.length, 0);
});
await check('blocked pins and mismatched receipts fail closed', async () => {
  for (const field of ['blocked', 'invalidOwner']) {
    const f = fixture(), a = f.agent();
    f.settings[field] = true;
    await assert.rejects(f.request(await f.pre(a, [human()])), /protected pins|exact owner/);
    assert.equal(f.text(a), '');
  }
});
await check('query is valid UTF8 and its fully escaped wire body fits64KiB', async () => {
  const f = fixture(), a = f.agent();
  const message = human(('\\"\n😀漢\u0085').repeat(30000));
  await f.request(await f.pre(a, [message]));
  const { body } = f.calls[0];
  assert.ok(Buffer.byteLength(body.query) <= 24 * 1024);
  assert.ok(Buffer.byteLength(JSON.stringify(body)) < 64 * 1024);
  assert.ok(!body.query.includes('\ufffd'));
  assert.ok(!body.query.includes('\u0085'));
});
await check('new incoming input participates in proactive balanced compaction', async () => {
  const f = fixture(), a = f.agent();
  f.record(a, 'system/message', {}, 1000);
  const old = f.record(a, 'user/message', { id: 'old', source: { kind: 'user' }, content: [] }, 10000);
  f.record(a, 'user/message', { id: 'recent', source: { kind: 'user' }, content: [] }, 5000);
  f.settings.total = 16000;
  f.settings.compactedTotal = 7000;
  await f.request(await f.pre(a, [human('New large input', 6000)]));
  assert.equal(f.compactions.length, 1);
  assert.equal(f.compactions[0].from, old.seq);
  assert.equal(f.compactions[0].to, old.seq);
  assert.ok(f.calls[0].body.maxContextBytes < 16384);
});
await check('unsafe tool-pair cuts are never compacted or sent onward', async () => {
  const f = fixture(), a = f.agent();
  f.record(a, 'system/message', {}, 1000);
  f.record(a, 'user/message', { source: { kind: 'user' }, content: [] }, 10000);
  f.record(a, 'user/message', { source: { kind: 'user' }, content: [] }, 5000);
  f.settings.total = 16000; f.settings.balanced = false;
  await assert.rejects(f.request(await f.pre(a, [human('large', 6000)])), /do not fit/);
  assert.equal(f.compactions.length, 0);
  assert.equal(f.calls.length, 0);
});
await check('turn changes and disposal synchronously remove cached context', async () => {
  const f = fixture(), a = f.agent();
  await f.request(await f.pre(a, [human()]));
  f.record(a, 'turn/end', { turn: 1 });
  assert.equal(f.text(a), '');
  await f.request(await f.pre(a, [human()], { turn: 2 }));
  for (const fn of f.hooks.get('agent/disposed')) fn({ agent: a });
  assert.equal(f.text(a), '');
  await Promise.all(f.effects.map(fn => fn()));
});
await check('a newer snapshot cannot masquerade as the prepared context', async () => {
  const f = fixture(), a = f.agent();
  await f.request(await f.pre(a, [human()]));
  f.snapshot(a);
  f.record(a, 'user/message', { source: { kind: 'runtime-context', form: 'snapshot',
    sections: [{ name: 'other-provider', text: 'changed' }] }, content: [] });
  f.record(a, 'assistant/attempt', { turn: 1, step: 1 });
  assert.equal(f.calls.find(call => call.path.endsWith('/commit')).body.delivery, 'uncertain');
});
await check('native disabled context is empty and produces no delivery claim', async () => {
  const f = fixture(), a = f.agent();
  f.settings.decline = true;
  await f.request(await f.pre(a, [human()]));
  f.record(a, 'assistant/attempt', { turn: 1, step: 1 });
  assert.equal(f.text(a), '');
  assert.equal(f.calls.filter(call => call.path.endsWith('/commit')).length, 0);
});

await check('actual integrated member resolver cancels pending admission and rejects replaced epochs', async () => {
  const normalized = source.replaceAll('\r\n', '\n');
  const resolverStart = normalized.indexOf('    async resolveOwner(agent, signal) {', normalized.indexOf('  createRuntimeWorkContextBridge({ ctx,'));
  const resolverEnd = normalized.indexOf('\n  });\n  function checkMemberBinding', resolverStart);
  assert.ok(resolverStart > 0 && resolverEnd > resolverStart);
  const method = normalized.slice(resolverStart, resolverEnd);
  const agents = new Map(), memberEpochs = new Map();
  const root = { id: 'root', session: { id: 'root' } };
  const child = { id: 'child', session: { id: 'child' } };
  agents.set(root.id, root); agents.set(child.id, child);
  const resolver = new vm.Script('({' + method + '\n}).resolveOwner').runInNewContext({
    ctx: { agents, subagents: { rootOf: () => root } }, memberEpochs, Error, Promise,
    liveRoot(id, expected) { assert.equal(id, root.id); assert.equal(agents.get(id), expected); },
    exactMember(epoch) { if (memberEpochs.get(epoch.id) !== epoch) throw new Error('Replaced exact epoch'); },
  });
  let admit;
  const epoch = { id: child.id, agent: child, root, intent: {}, admitted: true, revoked: false,
    binding: { id: 'native-epoch', status: 'running', revokedAt: null, endedAt: null },
    admission: { promise: new Promise(resolve => { admit = resolve; }) } };
  memberEpochs.set(child.id, epoch);
  const cancelled = new AbortController();
  const pendingAdmission = resolver(child, cancelled.signal);
  cancelled.abort(new Error('User cancelled'));
  await assert.rejects(pendingAdmission, /User cancelled/);
  const loading = resolver(child, new AbortController().signal);
  memberEpochs.set(child.id, { ...epoch });
  admit();
  await assert.rejects(loading, /Replaced exact epoch/);
  memberEpochs.set(child.id, epoch);
  const owner = await resolver(child, new AbortController().signal);
  assert.equal(owner.proof.memberBindingId, 'native-epoch');
  assert.equal(owner.proof.rootSdkSessionId, 'root');
  epoch.revoked = true;
  assert.throws(owner.assertCurrent, /exact member activation/);
});

await check('cancelled requests and nonshrinking compaction never prepare context', async () => {
  const cancelled = fixture(), a = cancelled.agent();
  const frame = await cancelled.pre(a, [human()]);
  frame.controller.abort();
  await assert.rejects(cancelled.request(frame));
  assert.equal(cancelled.calls.length, 0);
  const f = fixture(), b = f.agent();
  f.record(b, 'system/message', {}, 1000);
  f.record(b, 'user/message', { source: { kind: 'user' }, content: [] }, 10000);
  f.record(b, 'user/message', { source: { kind: 'user' }, content: [] }, 5000);
  f.settings.total = 16000; f.settings.compactedTotal = 16000;
  await assert.rejects(f.request(await f.pre(b, [human('large', 6000)])), /did not reduce/);
  assert.equal(f.calls.length, 0);
});

assert.ok(source.includes("import { toolPairingBalancedBefore } from '@deepseek-ai/dsh-compaction';"));
assert.ok(source.includes('await epoch.admission.promise;'));
assert.ok(source.includes('exactMember(epoch);'));
assert.ok(source.includes("epoch.binding?.status !== 'running'"));
assert.ok(!bridgeSource.includes("compactIfNeeded(agent, 'context-overflow'"));
console.log(JSON.stringify({ checks, helperSha256: createHash('sha256').update(bridgeSource).digest('hex'),
  pluginSha256: createHash('sha256').update(source).digest('hex'),
  limitations: ['Explicit service seams, not the pinned Loader/Agent implementation.',
    'No native compile, private HTTP host, durable SQLite or real model call is executed.'] }, null, 2));
