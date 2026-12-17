import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { pluginPath as goalPluginPath, rewritePlugin, symbols, attachPinnedGoals, pendingPoll, exclusions, excludedGoalInputInbox } from './dsh-goal-contract-support.mjs';

// Exercise the actual adapter with source-verified service shapes. No Harness,
// provider, process, real HTTP request or native desktop action is executed.
const pluginPath = goalPluginPath;
const source = await readFile(pluginPath, 'utf8');
const runnable = rewritePlugin(source) + '\napply;';
const clone = value => JSON.parse(JSON.stringify(value));
const latch = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  promise.catch(() => {});
  return { promise, resolve, reject };
};
const flush = async () => { for (let i = 0; i < 50; i += 1) await Promise.resolve(); };

function fixture() {
  const agents = new Map();
  const handlers = new Map();
  const effects = [];
  const registered = new Map();
  const calls = [];
  const bindings = new Map();
  const queued = [];
  const deliveries = new Map();
  const epochs = [];
  const timers = new Map();
  const abort = new AbortController();
  const root = { id: 'sdk-root', session: { id: 'sdk-root' }, inbox: excludedGoalInputInbox() };
  agents.set(root.id, root);
  const goalContract = attachPinnedGoals(agents, (type, ...args) => {
    for (const handler of handlers.get(type) ?? []) handler(...args);
  });
  let poll;
  let serial = 0;
  let timerSerial = 0;
  let now = 1000;
  const bindingKey = body => body.memberSdkSessionId + ':' + body.runId;
  const h = {
    agents, root, calls, epochs, bindings, registered, handlers,
    intercept: null, startHook: null, messageHook: null, disposeFailure: false, holdDispose: null,
    catalog: [], drainFailure: false, admissionClosed: false, startCount: 0, messageCount: 0, drainCount: 0,
    count: path => calls.filter(value => value.path === path).length,
    async until(predicate, label, limit = 160) {
      await flush();
      for (let i = 0; !predicate() && i < limit; i += 1) {
        now += 100;
        for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.callback(); }
        await flush();
      }
      assert.ok(predicate(), label);
    },
    async command(operation, options = {}) {
      const requestId = options.requestId ?? 'request-' + (++serial);
      const delivery = { requestId, sdkSessionId: root.id, lease: 'lease-' + requestId, operation };
      const done = latch();
      deliveries.set(requestId, done);
      queued.push(delivery);
      if (poll) { const waiting = poll; poll = null; waiting.resolve({ delivery: queued.shift() }); }
      return done.promise;
    },
    start(options = {}) {
      return h.command({ kind: 'member_start', mode: 'spawn', name: 'researcher', label: 'Research task', prompt: 'Inspect only', ...options.operation }, options);
    },
    tool(id, name = 'friday_list_tools') {
      const agent = agents.get(id);
      if (agent) goalContract.frame(agent);
      return registered.get(name).execute(name === 'friday_action'
        ? { tool: 'files.read', argumentsJson: '{"path":"fixture"}' } : { query: 'files', offset: 0, limit: 5 },
      { agent, callId: 'call-' + (++serial), signal: abort.signal });
    },
    emit(type, info) { for (const handler of handlers.get(type) ?? []) handler(info); },
    end(epoch, stopReason = 'completed', output = [{ type: 'text', text: 'Finished' }]) {
      if (epoch.end) return;
      epoch.end = true;
      if (agents.get(epoch.agent.id) === epoch.agent) agents.delete(epoch.agent.id);
      h.emit('subagent/end', { ...epoch.info, stopReason, lastAssistantMessage: output });
      epoch.result.resolve({ output, stopReason });
    },
    createEpoch(id, name = 'researcher', provider = 'spawn', parentSessionId = root.id) {
      const epoch = { result: latch(), disposed: 0, cancelled: 0, idleWaited: 0, end: false };
      const agent = {
        id, session: { id }, name, root, inbox: excludedGoalInputInbox(),
        cancel(cause, options) {
          assert.equal(cause.kind, 'user');
          assert.equal(options, undefined, 'cold stop must not preserve its inbox');
          epoch.cancelled += 1;
          if (!h.suppressCancelEnd) h.end(epoch, 'aborted');
        },
        async whenIdle() { epoch.idleWaited += 1; },
      };
      epoch.agent = agent;
      epoch.info = { id, runId: 'run-' + (++serial), parentSessionId, provider, local: true };
      epoch.receipt = {
        childId: id, name, messageId: 'accepted-' + (++serial), result: epoch.result.promise,
        async dispose() {
          epoch.disposed += 1;
          if (h.holdDispose) await h.holdDispose.promise;
          if (h.disposeFailure) { h.end(epoch, 'error'); throw new Error('Exact handle teardown failed'); }
          h.end(epoch, 'aborted');
        },
      };
      agents.set(id, agent);
      epochs.push(epoch);
      h.emit('subagent/start', epoch.info);
      return epoch;
    },
    async cleanup() {
      h.intercept = null;
      h.holdDispose?.resolve();
      for (const epoch of epochs) if (!epoch.end) h.end(epoch, 'aborted');
      await flush();
      for (const effect of effects.toReversed()) await effect();
    },
  };
  const fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(init.body);
    calls.push({ path, body: clone(body) });
    if (path === '/goals/next' || path === '/goal-input/next') return pendingPoll(init.signal);
    if (path === '/goals/action') {
      assert.equal(body.runId, undefined, 'legacy members fixture must not invent an occupied goal');
      assert.equal(Number.isSafeInteger(body.turn) && Number.isSafeInteger(body.step), true);
      return { ok: true, json: async () => ({ authorized: true, runId: null }) };
    }
    if (path === '/control/next') {
      if (!queued.length) {
        poll = latch();
        const pending = poll;
        const stopped = () => pending.reject(new Error('Control poll aborted'));
        init.signal.addEventListener('abort', stopped, { once: true });
        if (init.signal.aborted) stopped();
        const result = await pending.promise;
        init.signal.removeEventListener('abort', stopped);
        return { ok: true, json: async () => result };
      }
      return { ok: true, json: async () => ({ delivery: queued.shift() }) };
    }
    if (h.intercept) {
      const override = await h.intercept(path, body);
      if (override !== undefined) return { ok: true, json: async () => clone(override) };
    }
    let result;
    if (path === '/control/claim') result = { claimed: true, goalScope: null };
    else if (path === '/control/result') {
      assert.equal(body.snapshot, undefined, 'member controls must never publish Team board snapshots');
      assert.equal(body.finalResult, true);
      deliveries.get(body.requestId)?.resolve(clone(body));
      result = { saved: true };
    } else if (path === '/members/bind') {
      const key = bindingKey(body);
      assert.equal(bindings.has(key), false, 'bind mutation may not be replayed');
      const saved = {
        ...body, id: 'binding-' + (++serial), sessionId: 'native-root', projectId: 'project-1',
        runtimeId: 'runtime-1', runtimeGeneration: 'generation-1', root: 'C:\\fixture', expectedProjectRoot: 'C:\\fixture',
        providerProfileId: 'provider-1', providerFingerprint: 'fingerprint-1', threadId: 'member-thread-' + serial,
        status: 'running', revokedAt: null, endedAt: null, output: null, outputTruncated: false,
        cleanupConfirmed: false, error: null, createdAt: now, updatedAt: now,
      };
      delete saved.lease;
      bindings.set(key, saved);
      result = saved;
    } else if (path === '/members/get') {
      result = bindings.get(bindingKey(body));
      if (!result) throw new Error('No exact accepted member activation');
    } else if (path === '/members/revoke') {
      result = bindings.get(bindingKey(body));
      assert.ok(result);
      if (result.status === 'running') { result.status = 'stopping'; result.revokedAt = now; }
    } else if (path === '/members/end') {
      result = bindings.get(bindingKey(body));
      if (!result) throw new Error('No exact accepted member activation');
      result.status = body.status;
      result.output = body.output;
      result.outputTruncated = body.outputTruncated;
      result.cleanupConfirmed = body.cleanupConfirmed;
      result.error = body.error;
      result.revokedAt ??= now;
      result.endedAt = now;
    } else if (path === '/tools') result = { tools: [] };
    else if (path === '/execute') result = { result: 'fixture-read' };
    else if (path === '/cancel') result = { cancelled: true };
    else throw new Error('Unexpected fixture route: ' + path);
    return { ok: true, json: async () => clone(result) };
  };
  const context = vm.createContext({
    __goalContractSymbols: symbols,
    process: { env: { FRIDAY_DSH_HOST_URL: 'http://127.0.0.1:54321', FRIDAY_DSH_HOST_TOKEN: 'fixture' } },
    fetch, AbortController, AbortSignal, Buffer,
    setTimeout(callback, ms) { const id = ++timerSerial; timers.set(id, { callback, at: now + ms }); return id; },
    clearTimeout: id => timers.delete(id),
  });
  const apply = new vm.Script(runnable, { filename: fileURLToPath(pluginPath) }).runInContext(context);
  apply({
    tools: { register: tool => registered.set(tool.name, tool) }, agents,
    goals: goalContract.goals, systemPrompt: goalContract.systemPrompt,
    on(type, handler) { const list = handlers.get(type) ?? []; list.push(handler); handlers.set(type, list); },
    effect(factory) { const effect = factory(); effects.push(effect); return effect; },
    jobs: { attachController: () => () => {} }, agentTeams: {},
    subagents: {
      rootOf(agent) { assert.equal(agents.get(agent.id), agent, 'service rejects stale Agent identity'); return agent.root ?? agent; },
      namesOf: agent => ({ self: agent.name }),
      async startActivation(spec) {
        assert.equal(h.admissionClosed, false);
        assert.equal(spec.parent, root);
        assert.equal(spec.delivery, 'parent');
        assert.equal(spec.agentOptions, undefined, 'route must inherit without an override');
        assert.equal(spec.agentPreset, undefined, 'preset must inherit without an override');
        h.startCount += 1;
        const epoch = h.createEpoch(spec.childId, spec.name, spec.provider);
        if (h.startHook) await h.startHook(epoch, spec);
        return epoch.receipt;
      },
      async sendMessage(sender, id) {
        assert.equal(sender, root);
        h.messageCount += 1;
        if (h.messageHook) await h.messageHook(id);
        return 'accepted-message-' + (++serial);
      },
      async listDescendants(id) { assert.equal(id, root.id); return clone(h.catalog); },
      async drainDescendants(parents) {
        assert.equal(parents.length, 1);
        assert.equal(parents[0], root);
        h.drainCount += 1;
        h.admissionClosed = true;
        for (const epoch of epochs) if (!epoch.end) h.end(epoch, h.drainFailure ? 'error' : 'aborted');
        if (h.drainFailure) throw new Error('Drain teardown failed');
      },
    },
  });
  return h;
}

const passed = [];
const failed = [];
async function check(name, run) {
  const h = fixture();
  let failure;
  try { await run(h); }
  catch (error) { failure = error; }
  finally { try { await h.cleanup(); } catch (error) { failure ??= error; } }
  if (failure) { failed.push({ name, error: failure.stack ?? String(failure) }); console.error('FAIL ' + name + ': ' + failure.message); }
  else { passed.push(name); console.log('PASS ' + name); }
}

await check('accepted start binds actual epoch and preserves root tools', async h => {
  const result = await h.start({ requestId: 'reserved-child' });
  assert.equal(result.error, null);
  assert.equal(result.result.memberId, 'reserved-child');
  assert.equal(h.startCount, 1);
  const bind = h.calls.find(value => value.path === '/members/bind').body;
  assert.equal(bind.runId, h.epochs[0].info.runId);
  assert.equal(bind.messageId, h.epochs[0].receipt.messageId);
  await h.tool('reserved-child');
  await h.tool(h.root.id);
  assert.equal(h.count('/tools'), 2);
  const toolCalls = h.calls.filter(value => value.path === '/tools');
  const binding = [...h.bindings.values()][0];
  assert.equal(toolCalls[0].body.memberBindingId, binding.id);
  assert.equal(toolCalls[0].body.rootSdkSessionId, h.root.id);
  assert.equal('memberBindingId' in toolCalls[1].body, false);
  assert.equal('rootSdkSessionId' in toolCalls[1].body, false);
  await h.tool('reserved-child', 'friday_action');
  const action = h.calls.find(value => value.path === '/execute').body;
  assert.equal(action.memberBindingId, binding.id);
  assert.equal(action.rootSdkSessionId, h.root.id);
});
await check('pre-acceptance and pending-bind tool races wait for native admission', async h => {
  const accept = latch();
  const bindReply = latch();
  let earlyTool;
  h.startHook = epoch => { earlyTool = h.tool(epoch.agent.id); return accept.promise; };
  h.intercept = async path => { if (path === '/members/bind') await bindReply.promise; };
  const starting = h.start();
  await h.until(() => h.epochs.length === 1, 'start event captured');
  assert.equal(h.count('/tools'), 0);
  accept.resolve();
  await h.until(() => h.count('/members/bind') === 1, 'accepted input reached native bind');
  assert.equal(h.count('/tools'), 0);
  bindReply.resolve();
  assert.equal((await starting).error, null);
  await earlyTool;
  assert.equal(h.count('/tools'), 1);
});
await check('lifecycle-only opaque child never gets native tools', async h => {
  await h.command({ kind: 'members_inspect' });
  h.createEpoch('opaque');
  await assert.rejects(h.tool('opaque'), /no accepted native-owned activation/);
  assert.equal(h.count('/members/bind'), 0);
  assert.equal(h.count('/tools'), 0);
});
await check('bind reply loss reconciles once without replay', async h => {
  h.intercept = (path, body) => {
    if (path === '/members/bind') {
      h.intercept = null;
      // Let the real fixture route persist, then lose only its reply.
      const fake = { ...body, id: 'binding-lost', sessionId: 'native-root', projectId: 'project-1', runtimeId: 'runtime-1',
        runtimeGeneration: 'generation-1', root: 'C:\\fixture', expectedProjectRoot: 'C:\\fixture', providerProfileId: 'provider-1',
        providerFingerprint: 'fingerprint-1', threadId: 'thread-lost', status: 'running', revokedAt: null, endedAt: null, cleanupConfirmed: false };
      delete fake.lease;
      h.bindings.set(body.memberSdkSessionId + ':' + body.runId, fake);
      throw new Error('Reply lost after durable bind');
    }
  };
  assert.equal((await h.start()).error, null);
  assert.equal(h.count('/members/bind'), 1);
  assert.equal(h.count('/members/get'), 1);
  await h.tool(h.epochs[0].agent.id);
});
await check('unconfirmed bind rejects waiting tools and cleans exact start receipt', async h => {
  let earlyTool;
  h.startHook = epoch => { earlyTool = h.tool(epoch.agent.id).catch(error => error); };
  h.intercept = path => { if (path === '/members/bind' || path === '/members/get') throw new Error('Native observation offline'); };
  const result = await h.start();
  assert.equal(result.error.code, 'FRIDAY_MEMBER_MUTATION_UNCONFIRMED');
  assert.match((await earlyTool).message, /offline/);
  await h.until(() => h.epochs[0].disposed > 0, 'exact start receipt disposed');
  assert.equal(h.count('/tools'), 0);
  assert.equal(h.count('/members/bind'), 1);
  assert.equal(h.count('/members/revoke'), 0, 'start lease cannot impersonate stop');
});
await check('warm message uses accepted receipt without rebinding active epoch', async h => {
  const started = (await h.start()).result;
  const result = await h.command({ kind: 'member_message', memberId: started.memberId, prompt: 'Continue' });
  assert.equal(result.error, null);
  assert.equal(result.result.runId, started.runId);
  assert.match(result.result.messageId, /^accepted-message/);
  assert.equal(h.count('/members/bind'), 1);
  await h.tool(started.memberId);
});
await check('cold message captures fresh epoch and never reuses old stop handle', async h => {
  const started = (await h.start()).result;
  const old = h.epochs[0];
  h.end(old);
  await h.until(() => h.count('/members/end') === 1, 'old natural end saved');
  h.messageHook = id => { h.createEpoch(id); };
  const resumed = await h.command({ kind: 'member_message', memberId: started.memberId, prompt: 'Another task' });
  assert.equal(resumed.error, null);
  assert.notEqual(resumed.result.runId, started.runId);
  assert.equal(h.count('/members/bind'), 2);
  const oldDisposals = old.disposed;
  const stale = await h.command({ kind: 'member_stop', memberId: started.memberId, runId: started.runId });
  assert.equal(stale.error.code, 'FRIDAY_MEMBER_MUTATION_UNCONFIRMED');
  assert.equal(h.count('/members/revoke'), 0);
  assert.equal(old.disposed, oldDisposals);
  await h.tool(started.memberId);
});
await check('exact stop revokes before disposal and requires matching end', async h => {
  const started = (await h.start()).result;
  h.holdDispose = latch();
  const stopping = h.command({ kind: 'member_stop', memberId: started.memberId, runId: started.runId });
  await h.until(() => h.epochs[0].disposed === 1, 'exact receipt stop dispatched');
  assert.equal(h.count('/members/revoke'), 1);
  assert.equal(h.count('/members/end'), 0);
  await assert.rejects(h.tool(started.memberId), /no longer owns native tools/);
  h.holdDispose.resolve();
  const result = await stopping;
  assert.equal(result.error, null);
  assert.equal(result.result.cleanupConfirmed, true);
  assert.equal(result.result.status, 'cancelled');
  assert.equal(h.calls.find(value => value.path === '/members/end').body.cleanupConfirmed, true);
});
await check('lost revoke response reconciles once before exact disposal', async h => {
  const started = (await h.start()).result;
  h.intercept = (path, body) => {
    if (path === '/members/revoke') {
      const binding = h.bindings.get(body.memberSdkSessionId + ':' + body.runId);
      binding.status = 'stopping'; binding.revokedAt = 1000;
      throw new Error('Lost revoke reply');
    }
  };
  const result = await h.command({ kind: 'member_stop', memberId: started.memberId, runId: started.runId });
  assert.equal(result.error, null);
  assert.equal(h.count('/members/revoke'), 1);
  assert.equal(h.count('/members/get'), 1);
  assert.equal(h.epochs[0].disposed, 1);
});
await check('unconfirmed revocation never dispatches upstream disposal', async h => {
  const started = (await h.start()).result;
  h.intercept = path => { if (path === '/members/revoke' || path === '/members/get') throw new Error('Offline'); };
  const result = await h.command({ kind: 'member_stop', memberId: started.memberId, runId: started.runId });
  assert.equal(result.error.code, 'FRIDAY_MEMBER_MUTATION_UNCONFIRMED');
  assert.equal(h.epochs[0].disposed, 0);
  await assert.rejects(h.tool(started.memberId), /no longer owns native tools/);
});
await check('teardown error cannot masquerade as stopped or joined', async h => {
  const started = (await h.start()).result;
  h.disposeFailure = true;
  const result = await h.command({ kind: 'member_stop', memberId: started.memberId, runId: started.runId });
  assert.equal(result.error.code, 'FRIDAY_MEMBER_MUTATION_UNCONFIRMED');
  const ended = h.calls.find(value => value.path === '/members/end').body;
  assert.equal(ended.status, 'failed');
  assert.equal(ended.cleanupConfirmed, false);
});
await check('cold stop uses exact Agent cancellation and reports missing disposal join', async h => {
  const started = (await h.start()).result;
  h.end(h.epochs[0]);
  await h.until(() => h.count('/members/end') === 1, 'old end saved');
  h.messageHook = id => { h.createEpoch(id); };
  const resumed = (await h.command({ kind: 'member_message', memberId: started.memberId, prompt: 'Resume' })).result;
  const oldDisposals = h.epochs[0].disposed;
  const result = await h.command({ kind: 'member_stop', memberId: resumed.memberId, runId: resumed.runId });
  assert.equal(result.error.code, 'FRIDAY_MEMBER_MUTATION_UNCONFIRMED');
  assert.equal(h.epochs[1].cancelled, 1);
  assert.equal(h.epochs[1].idleWaited, 1);
  assert.equal(h.epochs[0].disposed, oldDisposals);
  const ended = h.calls.filter(value => value.path === '/members/end').at(-1).body;
  assert.equal(ended.cleanupConfirmed, false);
  assert.equal(ended.status, 'failed');
});
await check('natural terminal output excludes private reasoning and enforces byte bound', async h => {
  await h.start();
  h.end(h.epochs[0], 'completed', [{ type: 'reasoning', text: 'PRIVATE-REASONING' },
    { type: 'text', text: 'é'.repeat(40_000) }]);
  await h.until(() => h.count('/members/end') === 1, 'terminal callback saved');
  const body = h.calls.find(value => value.path === '/members/end').body;
  assert.equal(body.output.includes('PRIVATE-REASONING'), false);
  assert.equal(body.outputTruncated, true);
  assert.ok(Buffer.byteLength(body.output) <= 48 * 1024);
  assert.equal(body.cleanupConfirmed, true);
});
await check('retired root identity cannot authorize child native tools', async h => {
  const started = (await h.start()).result;
  h.agents.set(h.root.id, { id: h.root.id, session: { id: h.root.id } });
  await assert.rejects(h.tool(started.memberId), /exact owning Team root/);
  assert.equal(h.count('/tools'), 0);
});
await check('inspect returns bounded catalog observations without granting authority', async h => {
  h.catalog = Array.from({ length: 140 }, (_, i) => ({ id: 'catalog-' + i, kind: 'child', parentId: h.root.id, depth: 1,
    activity: 'running', mode: 'continuable', label: 'Task ' + i, name: 'agent-' + i, hasChildren: false, privateReasoning: 'omit' }));
  const result = await h.command({ kind: 'members_inspect' });
  assert.equal(result.error, null);
  assert.equal(result.result.members.length, 128);
  assert.equal(result.result.total, 140);
  assert.equal(result.result.truncated, true);
  assert.equal('privateReasoning' in result.result.members[0], false);
  assert.equal(h.count('/members/bind'), 0);
});
await check('stop-all uses real exact-root drain after durable revocations', async h => {
  const first = (await h.start()).result;
  const second = (await h.start({ operation: { name: 'builder', mode: 'fork' } })).result;
  const result = await h.command({ kind: 'members_stop_all' });
  assert.equal(result.error, null);
  assert.equal(result.result.cleanupConfirmed, true);
  assert.equal(result.result.admissionClosed, true);
  assert.equal(result.result.epochs.length, 2);
  assert.deepEqual(new Set(result.result.epochs.map(value => value.runId)), new Set([first.runId, second.runId]));
  assert.equal(h.count('/members/revoke'), 2);
  assert.equal(h.drainCount, 1);
});
await check('stop-all waits for exact-root cleanup when a cold epoch ends during revoke', async h => {
  const first = (await h.start()).result;
  h.end(h.epochs[0]);
  await h.until(() => h.count('/members/end') === 1, 'original epoch joined');
  h.messageHook = id => { h.createEpoch(id); };
  const cold = (await h.command({ kind: 'member_message', memberId: first.memberId, prompt: 'Resume' })).result;
  const other = (await h.start({ operation: { name: 'builder', mode: 'fork' } })).result;
  const endings = () => h.calls.filter(value => value.path === '/members/end' && [cold.runId, other.runId].includes(value.body.runId));
  let prematureEnds;
  h.intercept = async (path, body) => {
    if (path !== '/members/revoke') return;
    const binding = h.bindings.get(body.memberSdkSessionId + ':' + body.runId);
    binding.status = 'stopping'; binding.revokedAt = 1000;
    if (body.runId === cold.runId) {
      // Native revocation cancels pending tool callbacks before its reply. Both
      // captured activations can therefore finish before the first await ends.
      h.end(h.epochs[1], 'completed');
      h.end(h.epochs[2], 'completed');
      await flush();
      prematureEnds = endings().length;
    }
    return binding;
  };
  const result = await h.command({ kind: 'members_stop_all' });
  assert.equal(result.error, null);
  assert.equal(prematureEnds, 0, 'terminal settlement must wait for the pending root drain');
  assert.equal(h.drainCount, 1);
  assert.equal(result.result.memberCount, 2);
  assert.deepEqual(new Set(result.result.epochs.map(value => value.runId)), new Set([cold.runId, other.runId]));
  assert.equal(endings().length, 2, 'each exact terminal callback is saved once');
  assert.ok(endings().every(value => value.body.cleanupConfirmed && value.body.status === 'completed'));
});
await check('stop-all releases terminal settlement when revocation fails before drain', async h => {
  const first = (await h.start()).result;
  h.end(h.epochs[0]);
  await h.until(() => h.count('/members/end') === 1, 'original epoch joined');
  h.messageHook = id => { h.createEpoch(id); };
  const cold = (await h.command({ kind: 'member_message', memberId: first.memberId, prompt: 'Resume' })).result;
  h.intercept = async (path, body) => {
    if (body.runId !== cold.runId) return;
    if (path === '/members/revoke') { h.end(h.epochs[1], 'completed'); await flush(); throw new Error('Revocation reply unavailable'); }
    if (path === '/members/get') throw new Error('Revocation cannot be reconciled');
  };
  const result = await h.command({ kind: 'members_stop_all' });
  assert.equal(result.error.code, 'FRIDAY_MEMBER_MUTATION_UNCONFIRMED');
  const endings = () => h.calls.filter(value => value.path === '/members/end' && value.body.runId === cold.runId);
  await h.until(() => endings().length === 1, 'the failed cleanup barrier released its terminal waiter');
  assert.equal(h.drainCount, 0);
  assert.equal(endings()[0].body.cleanupConfirmed, false);
  assert.notEqual(endings()[0].body.error, null);
  h.intercept = null;
  await h.command({ kind: 'members_stop_all' });
  assert.equal(endings().length, 1, 'a later drain cannot rewrite an already-unconfirmed historical epoch');
  assert.equal(h.bindings.get(cold.memberId + ':' + cold.runId).cleanupConfirmed, false);
});
await check('late message acceptance cannot reopen an ended member gate', async h => {
  const started = (await h.start()).result;
  const message = latch();
  h.messageHook = () => message.promise;
  const pending = h.command({ kind: 'member_message', memberId: started.memberId, prompt: 'Another task' });
  await h.until(() => h.messageCount === 1, 'warm message dispatched');
  h.end(h.epochs[0]);
  message.resolve();
  const result = await pending;
  assert.equal(result.error.code, 'FRIDAY_MEMBER_MUTATION_UNCONFIRMED');
  assert.equal(h.count('/members/bind'), 1);
  assert.equal(h.count('/tools'), 0);
});
await check('cleanup timeout stays uncertain until a genuine late exact end', async h => {
  const started = (await h.start()).result;
  h.holdDispose = latch();
  let result;
  const stopping = h.command({ kind: 'member_stop', memberId: started.memberId, runId: started.runId }).then(value => { result = value; });
  await h.until(() => result !== undefined, 'bounded stop reported uncertainty');
  assert.equal(result.error.code, 'FRIDAY_MEMBER_MUTATION_UNCONFIRMED');
  assert.equal(h.count('/members/end'), 0);
  assert.equal(h.count('/members/revoke'), 1);
  h.holdDispose.resolve();
  await h.until(() => h.count('/members/end') === 1, 'late actual disposal persisted');
  await stopping;
  assert.equal(h.calls.find(value => value.path === '/members/end').body.cleanupConfirmed, true);
});
await check('wrong-epoch end cannot settle current activation', async h => {
  const started = (await h.start()).result;
  const epoch = h.epochs[0];
  h.emit('subagent/end', { ...epoch.info, runId: 'foreign-run', stopReason: 'completed' });
  await flush();
  assert.equal(h.count('/members/end'), 0);
  await h.tool(started.memberId);
  assert.equal(h.count('/tools'), 1);
});

const report = { checkedAt: new Date().toISOString(), pluginSha256: createHash('sha256').update(source).digest('hex'),
  providerExecuted: false, harnessExecuted: false, nativeActionsExecuted: false, passed, failed };
console.log(JSON.stringify({ ...report, scope: 'Controlled actual-plugin member fixtures with source-pinned dormant goals', exclusions }, null, 2));
console.log(`${passed.length} passed; ${failed.length} failed`);
if (failed.length) process.exitCode = 1;
