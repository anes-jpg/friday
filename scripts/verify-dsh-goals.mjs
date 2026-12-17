import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import vm from 'node:vm';
import {
  pluginPath, repoRoot, pins, hash, clone, readPinned, between,
  goalBoundaryRunnable, symbols, attachPinnedGoals, pendingPoll, exclusions, excludedGoalInputInbox,
} from './dsh-goal-contract-support.mjs';

// Controlled source contract. Retain terminal output for each execution.
// It executes the production goal boundary and exact pinned service methods,
// never a provider, executable, native server, real HTTP transport or action.
const source = await readFile(pluginPath, 'utf8');
const runnable = goalBoundaryRunnable(source);
const pinnedTool = await readPinned('dsh-tool-goal.js.source.txt', pins.tool);
const pinnedDriver = await readPinned('dsh-goal-round-driver.js.source.txt', pins.driver);
const nativeSource = await readFile(resolve(repoRoot, 'src-tauri/src/dsh_goals.rs'), 'utf8');
const passed = [];
const failed = [];
const never = () => new Promise(() => {});
const flush = async () => { for (let index = 0; index < 40; index += 1) await Promise.resolve(); };

function fixture(config = {}) {
  const agents = new Map();
  const handlers = new Map();
  const tools = new Map();
  const effects = [];
  const calls = [];
  const serviceCalls = [];
  const permits = new Map();
  const abort = new AbortController();
  let serial = 0;
  let nativeRun = null;
  const root = {
    id: 'sdk-goal-root', session: { id: 'sdk-goal-root', header: { origin: 'root' } },
    inbox: excludedGoalInputInbox(),
    status: 'running', cancel() {}, whenIdle: never,
  };
  agents.set(root.id, root);
  const emit = (type, ...args) => { for (const handler of handlers.get(type) ?? []) handler(...args); };
  const contract = attachPinnedGoals(agents, emit, config);
  const goals = contract.goals;
  for (const name of ['get', 'disarm', 'create', 'edit', 'pause', 'resume', 'complete', 'block', 'clear']) {
    const actual = goals[name].bind(goals);
    goals[name] = (...args) => {
      serviceCalls.push({ name, args: clone(args.slice(1)) });
      const value = actual(...args);
      assert.equal(typeof value?.then, 'undefined', 'pinned service methods must remain synchronous');
      return value;
    };
  }
  const h = {
    root, agents, tools, goals, calls, serviceCalls, abort, contract, api: null,
    intercept: null,
    count: path => calls.filter(call => call.path === path).length,
    mutations: name => serviceCalls.filter(call => call.name === name),
    frame: options => contract.frame(root, options),
    view: () => clone(goals.get(root)),
    permit(operation, requestId, runId) {
      if (runId === undefined) runId = ['create', 'resume'].includes(operation.kind) ? 'native-run-1' : nativeRun;
      const value = { sdkSessionId: root.id, requestId, lease: 'lease-' + requestId,
        runId, operation: clone(operation), expiresAt: Date.now() + 60_000 };
      permits.set(requestId, clone(value)); nativeRun = runId;
      return value;
    },
    model(name, args, options = {}) {
      return tools.get(name).execute(args, { agent: options.agent ?? root,
        callId: options.callId ?? 'model-call-' + (++serial), signal: abort.signal, deferContext() {
          throw new Error('Excluded closing-context behavior reached this bounded fixture');
        } });
    },
    desktop(operation, options = {}) {
      const requestId = options.requestId ?? 'desktop-call-' + (++serial);
      return h.api.runGoalControl(h.permit(operation, requestId, options.runId));
    },
    async close() {
      h.api.goalControls.abort(); h.api.goalInputControls.abort();
      await Promise.all([h.api.goalPumping, h.api.goalInputPumping]); await flush();
    },
  };
  const fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(init.body);
    calls.push({ path, body: clone(body) });
    if (path === '/goals/next' || path === '/goal-input/next') return pendingPoll(init.signal);
    if (path === '/goal-input/close-request') {
      // No input delivery is issued in this suite. This empty same-run seal is
      // a controlled native JSON receipt, never proof of native closure/join.
      assert.equal(body.sdkSessionId, root.id);
      assert.equal(body.runId, nativeRun);
      return { ok: true, json: async () => ({ ...body, sealed: true, manifests: [] }) };
    }
    if (h.intercept) {
      const value = await h.intercept(path, body, h);
      if (value !== undefined) return { ok: true, json: async () => clone(value) };
    }
    let result;
    if (path === '/goals/prepare') result = h.permit(body.operation, body.requestId);
    else if (path === '/goals/claim') {
      const permit = permits.get(body.requestId);
      assert.ok(permit, 'synthetic claim requires one exact stored permit');
      assert.equal(body.sdkSessionId, permit.sdkSessionId);
      assert.equal(body.lease, permit.lease);
      result = permit;
    } else if (path === '/goals/commit') {
      result = { goal: body.goal, run: nativeRun === null ? null : { id: nativeRun, state: 'active' },
        stale: false, reconcileRequired: false };
    } else if (path === '/goals/admit') {
      result = { runId: body.runId, turn: body.turn, step: body.step, admissionId: 'synthetic-admission' };
    } else if (path === '/goals/observe') result = { observed: true };
    else throw new Error('Unexpected synthetic route: ' + path);
    return { ok: true, json: async () => clone(result) };
  };
  const context = vm.createContext({
    __goalContractSymbols: symbols,
    process: { env: { FRIDAY_DSH_HOST_URL: 'http://127.0.0.1:54321', FRIDAY_DSH_HOST_TOKEN: 'fixture-only' } },
    fetch, AbortController, AbortSignal, Buffer,
    setTimeout: () => { throw new Error('Unexpected retry timer in bounded goal contract'); },
    clearTimeout() {},
  });
  const apply = new vm.Script(runnable, { filename: 'production-goal-boundary' }).runInContext(context);
  h.api = apply({
    agents, goals, systemPrompt: contract.systemPrompt,
    tools: { register: tool => tools.set(tool.name, tool) },
    on(type, handler) { const list = handlers.get(type) ?? []; list.push(handler); handlers.set(type, list); },
    effect(factory) { effects.push(factory()); },
    subagents: { rootOf: agent => agent, listDescendants: async () => [], interrupt() {}, waitForTreeWork: async () => {} },
  });
  h.frame();
  return h;
}
async function check(name, run, config) {
  let h;
  try { h = fixture(config); await run(h); passed.push(name); console.log('PASS ' + name); }
  catch (error) { failed.push({ name, error: error.stack ?? String(error) }); console.error('FAIL ' + name + ': ' + error.message); }
  finally { if (h) await h.close(); }
}
async function createModel(h, cap) {
  const args = { objective: '  Original objective  ', ...(cap === undefined ? {} : { max_goal_rounds: cap }) };
  return h.model('create_goal', args);
}
const refOf = goal => ({ goal_id: goal.id, revision: goal.revision });

await check('pinned service Create omitted cap is synchronous, trims objective and defaults to 256', h => {
  const created = h.goals.create(h.root, { objective: '  Read sources  ' });
  assert.equal(created.objective, 'Read sources'); assert.equal(created.maxGoalRounds, 256);
  assert.equal(created.phase, 'active'); assert.equal(created.activation, 'armed'); assert.equal(created.revision, 1);
  const read = h.goals.get(h.root); assert.notEqual(read, created); assert.equal(typeof read.then, 'undefined');
});
await check('pinned service configured default is honored', h => {
  assert.equal(h.goals.create(h.root, { objective: 'Read sources' }).maxGoalRounds, 17);
}, { defaultMaxGoalRounds: 17 });
await check('pinned service one-field Edit retains phase, blocker and unspecified value', h => {
  const created = h.goals.create(h.root, { objective: 'Original', maxGoalRounds: 19 });
  const blocked = h.goals.block(h.root, created, { code: 'source-unavailable', message: 'Source unavailable' });
  const objective = h.goals.edit(h.root, blocked, { objective: 'Revised' });
  assert.equal(objective.objective, 'Revised'); assert.equal(objective.maxGoalRounds, 19);
  assert.equal(objective.phase, 'blocked'); assert.deepEqual(clone(objective.blockedReason), { code: 'source-unavailable', message: 'Source unavailable' });
  const cap = h.goals.edit(h.root, objective, { maxGoalRounds: 23 });
  assert.equal(cap.objective, 'Revised'); assert.equal(cap.maxGoalRounds, 23); assert.equal(cap.activation, 'disarmed');
});
await check('pinned service Edit rejects empty and explicit null fields', h => {
  const current = h.goals.create(h.root, { objective: 'Original' });
  for (const request of [{}, { objective: null }, { maxGoalRounds: null }]) {
    assert.throws(() => h.goals.edit(h.root, current, request), /goal edit requires|non-empty string|positive safe integer/);
    assert.equal(h.goals.get(h.root).revision, 1);
  }
});
await check('model Create omits cap through JSON prepare/claim and uses pinned default', async h => {
  const result = await createModel(h);
  assert.equal(result.goal.maxGoalRounds, 256);
  const prepare = h.calls.find(call => call.path === '/goals/prepare').body;
  assert.deepEqual(prepare.operation, { kind: 'create', objective: '  Original objective  ' });
  assert.equal(prepare.messageId, 'human-1'); assert.equal(prepare.turn, 1); assert.equal(prepare.step, 1);
  assert.deepEqual(h.mutations('create')[0].args, [{ objective: '  Original objective  ' }]);
  assert.equal(h.count('/goals/claim'), 1); assert.equal(h.count('/goals/commit'), 1); assert.equal(h.count('/goals/admit'), 1);
});
for (const objectiveOnly of [true, false]) await check('same accepted human turn model ' + (objectiveOnly ? 'objective-only' : 'cap-only') + ' Edit preserves JSON omission', async h => {
  await createModel(h, 19); h.frame({ step: 2 });
  const current = h.view();
  const args = { ...refOf(current), action: 'edit', ...(objectiveOnly ? { objective: 'Revised', max_goal_rounds: 0 } : { objective: '', max_goal_rounds: 29 }) };
  await h.model('update_goal', args);
  const operation = h.calls.filter(call => call.path === '/goals/prepare').at(-1).body.operation;
  const expected = { kind: 'edit', goalId: current.id, revision: current.revision,
    ...(objectiveOnly ? { objective: 'Revised' } : { maxGoalRounds: 29 }) };
  assert.deepEqual(operation, expected);
  assert.deepEqual(h.mutations('edit').at(-1).args[1], objectiveOnly ? { objective: 'Revised' } : { maxGoalRounds: 29 });
  const result = h.view(); assert.equal(result.objective, objectiveOnly ? 'Revised' : 'Original objective');
  assert.equal(result.maxGoalRounds, objectiveOnly ? 19 : 29); assert.equal(result.revision, 2);
  assert.equal(h.calls.filter(call => call.path === '/goals/prepare').at(-1).body.messageId, 'human-1');
});
for (const [field, args] of [['maxGoalRounds', { objective: 'Read', max_goal_rounds: null }], ['objective', { objective: null }]]) {
  await check('explicit null ' + field + ' is preserved on model JSON and never silently defaulted by the adapter', async h => {
    h.intercept = (path, body) => { if (path === '/goals/prepare') {
      assert.equal(body.operation[field], null); throw new Error('Synthetic native DTO refusal; actual serde is a separate Rust gate');
    } };
    if (field === 'objective') {
      const created = h.goals.create(h.root, { objective: 'Original' });
      await assert.rejects(h.model('update_goal', { ...refOf(created), action: 'edit', ...args }), /Synthetic native DTO refusal/);
    } else await assert.rejects(h.model('create_goal', args), /Synthetic native DTO refusal/);
    assert.equal(h.count('/goals/claim'), 0); assert.equal(h.mutations('edit').length, 0);
  });
}
await check('automatic goal source alone cannot authorize human-only model Create', async h => {
  await createModel(h);
  const current = h.view();
  const prepares = h.count('/goals/prepare');
  h.frame({ newTurn: true, turn: 2, source: { kind: 'goal', goalId: current.id,
    revision: current.revision, round: current.roundsStarted + 1 }, messageId: 'automatic-1' });
  await assert.rejects(createModel(h), /direct human/); assert.equal(h.count('/goals/prepare'), prepares);
});
await check('subagent-origin human source cannot authorize model Create', async h => {
  h.root.session.header.origin = 'subagent';
  await assert.rejects(createModel(h), /direct human/); assert.equal(h.count('/goals/prepare'), 0);
});
await check('replaced Agent identity cannot authorize model Create', async h => {
  h.agents.set(h.root.id, { ...h.root });
  await assert.rejects(createModel(h), /exact live calling agent/); assert.equal(h.count('/goals/prepare'), 0);
});
await check('desktop Create and one-field Edit use delivered claims without a model prepare', async h => {
  await h.desktop({ kind: 'create', objective: 'Desktop objective' });
  const current = h.view();
  await h.desktop({ kind: 'edit', goalId: current.id, revision: current.revision, maxGoalRounds: 31 });
  assert.equal(h.view().objective, 'Desktop objective'); assert.equal(h.view().maxGoalRounds, 31);
  assert.equal(h.count('/goals/prepare'), 0); assert.equal(h.count('/goals/claim'), 2);
});
await check('model refuses paused Resume while separate desktop Resume uses the pinned service', async h => {
  const created = h.goals.create(h.root, { objective: 'Original' });
  const paused = h.goals.pause(h.root, created);
  await assert.rejects(h.model('update_goal', { ...refOf(paused), action: 'resume' }), /model cannot resume a paused goal/);
  assert.equal(h.count('/goals/prepare'), 0);
  await h.desktop({ kind: 'resume', goalId: paused.id, revision: paused.revision });
  assert.equal(h.view().activation, 'armed'); assert.equal(h.view().phase, 'active'); assert.equal(h.mutations('resume').length, 1);
});
await check('Inspect uses fresh synchronous read and disarms an unowned upstream goal', async h => {
  h.goals.create(h.root, { objective: 'Original' });
  const result = await h.model('get_goal', {});
  assert.equal(result.activation, 'disarmed'); assert.equal(result.goal.objective, 'Original');
  assert.equal(h.count('/goals/claim'), 1); assert.equal(h.mutations('create').length, 1); assert.equal(h.mutations('resume').length, 0);
  assert.equal(h.calls.find(call => call.path === '/goals/commit').body.goal.activation, 'disarmed');
});
const corruptions = [
  ['session', permit => ({ ...permit, sdkSessionId: 'other' })],
  ['request', permit => ({ ...permit, requestId: 'other' })],
  ['lease', permit => ({ ...permit, lease: 'other-lease' })],
  ['run', permit => ({ ...permit, runId: 'other-run' })],
  ['operation', permit => ({ ...permit, operation: { ...permit.operation, extra: true } })],
  ['expiry', permit => ({ ...permit, expiresAt: 0 })],
];
for (const [label, corrupt] of corruptions) await check('claim identity mismatch rejects ' + label + ' before synchronous mutation', async h => {
  h.intercept = (path, body) => { if (path === '/goals/claim') {
    const prepare = h.calls.find(call => call.path === '/goals/prepare').body;
    return corrupt(h.permit(prepare.operation, body.requestId));
  } };
  await assert.rejects(createModel(h), /exact request, operation or lease/);
  assert.equal(h.mutations('create').length, 0); assert.equal(h.count('/goals/claim'), 1);
  assert.equal(h.api.goalStateFor(h.root).uncertain, true);
});
await check('abort after claim reply fails final authority check without a service mutation', async h => {
  h.intercept = path => { if (path === '/goals/claim') h.abort.abort(); };
  await assert.rejects(createModel(h)); assert.equal(h.mutations('create').length, 0); assert.equal(h.count('/goals/claim'), 1);
});
await check('lost claim reply is never retried and blocks subsequent local mutation', async h => {
  h.intercept = path => { if (path === '/goals/claim') throw new Error('Claim reply lost'); };
  await assert.rejects(createModel(h), /Claim reply lost/);
  await assert.rejects(createModel(h), /previous goal outcome is unconfirmed/);
  assert.equal(h.count('/goals/prepare'), 1); assert.equal(h.count('/goals/claim'), 1); assert.equal(h.mutations('create').length, 0);
});
await check('postcommit reply loss never replays Create and retains disarmed uncertainty', async h => {
  h.intercept = path => { if (path === '/goals/commit') throw new Error('Commit persisted; reply lost'); };
  await assert.rejects(createModel(h), /reply lost/);
  await assert.rejects(createModel(h), /previous goal outcome is unconfirmed/);
  assert.equal(h.mutations('create').length, 1); assert.equal(h.mutations('resume').length, 0);
  assert.equal(h.count('/goals/prepare'), 1); assert.equal(h.count('/goals/claim'), 1); assert.equal(h.count('/goals/commit'), 1);
  assert.equal(h.view().activation, 'disarmed'); assert.equal(h.api.goalStateFor(h.root).uncertain, true);
});
await check('unconfirmed native commit owner disarms the one actual Create', async h => {
  h.intercept = (path, body) => { if (path === '/goals/commit') return { goal: body.goal, run: { id: 'wrong' }, reconcileRequired: false }; };
  await assert.rejects(createModel(h), /did not confirm/); assert.equal(h.mutations('create').length, 1);
  assert.equal(h.view().activation, 'disarmed'); assert.equal(h.api.goalStateFor(h.root).uncertain, true);
});
await check('desktop recovery takes a fresh disarmed read and never replays Create or Resume', async h => {
  const current = h.goals.create(h.root, { objective: 'Persisted objective' }); h.goals.disarm(h.root);
  const before = h.mutations('create').length;
  await h.desktop({ kind: 'reconcile', ticketId: 'desktop-preview-1' }, { runId: null });
  assert.equal(h.view().id, current.id); assert.equal(h.view().activation, 'disarmed');
  assert.equal(h.mutations('create').length, before); assert.equal(h.mutations('resume').length, 0);
  assert.equal(h.calls.find(call => call.path === '/goals/commit').body.goal.id, current.id);
});
await check('desktop recovery refuses an armed upstream goal without replay', async h => {
  h.goals.create(h.root, { objective: 'Persisted objective' });
  await assert.rejects(h.desktop({ kind: 'reconcile', ticketId: 'desktop-preview-1' }, { runId: null }), /armed upstream goal/);
  assert.equal(h.mutations('create').length, 1); assert.equal(h.mutations('resume').length, 0);
});

// Static sentinels are reported separately: they are not Rust execution or proof
// of serde behavior, durable lease ownership, dead-generation ticket consumption,
// fresh voice admission, process joins, provider behavior or runtime acceptance.
const staticChecks = [];
function staticCheck(name, condition) { assert.ok(condition, name); staticChecks.push(name); }
staticCheck('native operations use deny_unknown_fields and camelCase fields', nativeSource.includes('#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase", deny_unknown_fields)]'));
staticCheck('native optional fields use present_option and omit None', nativeSource.split('deserialize_with = "present_option"').length === 4 && nativeSource.includes('T::deserialize(deserializer).map(Some)'));
staticCheck('accepted human source and exact assistant call/frame are required', nativeSource.includes('ledger.calls.get(&input.request_id) != Some(&(input.turn,input.step))') && nativeSource.includes('let human = message.accepted && message.turn == Some(input.turn)'));
staticCheck('recovery consumption propagates failure in its enclosing transaction', nativeSource.includes('recovery::consume(&tx,a.as_ref().ok_or("Recovery authority disappeared")?,ticket_id,input.goal.as_ref())?;'));
staticCheck('pinned model fillers are omitted only for undefined/empty text and undefined/zero cap', pinnedTool.includes('return value !== void 0 && value !== "";') && pinnedTool.includes('return value !== void 0 && value !== 0;'));
staticCheck('pinned driver yields to competing next-turn input', pinnedDriver.includes('state.competingQueued = true;') && pinnedDriver.includes('!state.competingQueued') && pinnedDriver.includes('attempt.stale = true;'));
const critical = between(source, '      claimed = true;', '      value = applyGoalOperation(state, operation);');
// Parse the exact span as synchronous code: comments mentioning "await" are
// harmless, but an actual await in this claim-to-mutation body must fail.
function synchronousClaimBoundary(body) {
  try { new vm.Script('function synchronousClaimBoundary() {\n' + body + '\n}'); return true; }
  catch { return false; }
}
assert.equal(synchronousClaimBoundary(critical + '\nawait Promise.resolve();'), false,
  'claim sentinel must reject an actual asynchronous yield');
staticCheck('no await occurs between validated claim and synchronous mutation', synchronousClaimBoundary(critical));

console.log(JSON.stringify({
  suite: 'controlled production goal boundary plus pinned domain methods',
  pluginSha256: hash(source), pinnedGoalSha256: pins.goal, pinnedToolSha256: pins.tool, pinnedDriverSha256: pins.driver,
  nativeSourceSha256: hash(nativeSource), nativeSourceEvidence: 'static sentinels only; actual Rust tests are separate',
  passed: passed.length, failed: failed.length, cases: passed, errors: failed, staticChecks,
  harnessExecutableExecuted: false, providerExecuted: false, nativeServerExecuted: false, networkExecuted: false,
  exclusions: [...exclusions, 'Native prepare/claim/commit/observe/admit receipts are controlled JSON fixtures.',
    'Goal-input close-request returns only a synthetic empty same-run manifest; no lane delivery, native seal or generation join is executed.',
    'The goal prefix, exact liveRoot and sealed input-lane helpers execute; unrelated jobs/members/desktop pumps are excluded here and exercised by the separate full-plugin legacy candidates.',
    'This suite exercises same-turn retained human model authority only; occupied-goal typed/voice delivery and native input-lane admission are excluded.'],
}, null, 2));
if (failed.length) process.exitCode = 1;
