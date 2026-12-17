import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { pluginPath as goalPluginPath, rewritePlugin, symbols, attachPinnedGoals, pendingPoll, exclusions, excludedGoalInputInbox } from './dsh-goal-contract-support.mjs';

// Run the actual production adapter with only its ESM boundary and verified
// pinned service dependencies replaced. No process, model, HTTP or disk action
// is executed by this fixture.
const pluginPath = goalPluginPath;
const source = await readFile(pluginPath, 'utf8');
const runnable = rewritePlugin(source) + '\napply;';
const clone = value => JSON.parse(JSON.stringify(value));
const errors = [];
const results = [];

async function flush() {
  for (let index = 0; index < 24; index += 1) await Promise.resolve();
}

function preparedJob() {
  return {
    id: 'native-job-1', label: 'Inspect repository', status: 'prepared',
    runtimeGeneration: 'generation-1', upstreamJobId: null, spawnAttempted: false,
    pid: null, startIntentAt: null, startedAt: null, joinedAt: null,
    stopRequestedAt: null, outputStart: 0, outputEnd: 0, result: null, error: null,
    action: {
      id: 'native-job-1', runtimeId: 'runtime-1', sessionId: 'friday-session-1',
      sdkSessionId: 'sdk-root-1', callId: 'call-1', requestId: 'request-1',
      threadId: 'harness-friday-session-1', projectId: 'project-1',
      root: 'C:\\fixture-root', providerProfileId: 'provider-1',
      providerFingerprint: 'fingerprint-1', tool: 'shell.run',
      args: { binary: 'git', args: ['status'] }, status: 'claimed',
      runId: null, plan: null, result: null, error: null, createdAt: 1000, updatedAt: 1000,
    },
  };
}

function fixture() {
  let now = 1000;
  let nextTimer = 1;
  const timers = new Map();
  const hooks = [];
  const handlers = new Map();
  const tools = new Map();
  const effects = [];
  const agents = new Map();
  const calls = [];
  const root = { id: 'sdk-root-1', session: { id: 'sdk-root-1' }, inbox: excludedGoalInputInbox() };
  agents.set(root.id, root);
  const goalContract = attachPinnedGoals(agents, (type, ...args) => {
    for (const handler of handlers.get(type) ?? []) handler(...args);
  });
  const abort = new AbortController();
  const h = {
    job: preparedJob(), intercept: null, appendFailure: false, progressFailure: false,
    calls, hooks, agents, tools, abort, output: [], progress: [], controllerAttached: false,
    count: path => calls.filter(call => call.path === path).length,
    async advance(milliseconds = 250) {
      now += milliseconds;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) { timers.delete(id); timer.callback(); }
      }
      await flush();
    },
    async until(predicate, description, iterations = 180) {
      await flush();
      for (let index = 0; !predicate() && index < iterations; index += 1) await h.advance();
      assert.ok(predicate(), description);
    },
    async start() {
      goalContract.frame(root);
      return tools.get('friday_job_start').execute({
        label: 'Inspect repository', binary: 'git', argumentsJson: '["status"]',
      }, { agent: root, callId: 'call-1', signal: abort.signal });
    },
    finish(status = 'cancelled') {
      h.job.status = status;
      h.job.joinedAt = now;
      h.job.result = {
        binary: 'git', exit_code: status === 'completed' ? 0 : -1,
        stdout: '', stderr: '', isError: status !== 'completed',
      };
    },
    // Current exact plugin registers goal, context, job, then control cleanup.
    disposeJobs() { assert.equal(effects.length, 4); return effects[2](); },
    async cleanup() {
      h.intercept = null;
      h.appendFailure = false;
      h.progressFailure = false;
      const upstreamJobId = hooks[0]?.id ?? h.job.upstreamJobId;
      h.job = { ...preparedJob(), upstreamJobId, spawnAttempted: true };
      h.finish();
      // Cordis disposes effects; control polling must stop even if the job
      // cleanup effect is still correctly waiting for its native receipt.
      const disposals = effects.toReversed().map(effect => effect());
      await h.until(() => hooks.every(hook => hook.settled), 'fixture cleanup observed native join');
      await Promise.all(disposals);
    },
  };
  const jobs = {
    attachController() {
      h.controllerAttached = true;
      return () => { h.controllerAttached = false; };
    },
    start(spec) {
      assert.equal(h.controllerAttached, true);
      assert.equal(spec.owner, root.id);
      const id = 'upstream-job-' + (hooks.length + 1);
      const hook = { id, owner: spec.owner, settled: false, rejected: false, outcome: null };
      const producer = spec.run({
        id,
        append(text, options) {
          if (h.appendFailure) throw new Error('Pinned output observer was disposed');
          h.output.push({ text, options: clone(options) });
        },
        updateProgress(value) {
          if (h.progressFailure) throw new Error('Pinned progress observer was disposed');
          h.progress.push(value);
        },
      });
      hook.cancel = producer.cancel;
      hook.done = producer.done;
      producer.done.then(
        outcome => { hook.settled = true; hook.outcome = outcome; },
        error => { hook.settled = true; hook.rejected = true; hook.error = String(error); },
      );
      hooks.push(hook);
      return id;
    },
    get(id, caller) {
      const hook = hooks.find(value => value.id === id);
      assert.ok(hook);
      assert.equal(hook.owner, caller);
      return { id, owner: caller, status: hook.settled ? 'failed' : 'running' };
    },
    kill(id, caller) {
      const hook = hooks.find(value => value.id === id);
      assert.equal(hook.owner, caller);
      hook.cancel();
    },
    wait() { throw new Error('This fixture must not invent a registry wait result'); },
  };
  const fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(init.body);
    calls.push({ path, body });
    if (path === '/goals/next' || path === '/goal-input/next') return pendingPoll(init.signal);
    if (path === '/goals/action') {
      assert.equal(body.runId, undefined, 'legacy jobs fixture must not invent an occupied goal');
      assert.equal(Number.isSafeInteger(body.turn) && Number.isSafeInteger(body.step), true);
      return { ok: true, json: async () => ({ authorized: true, runId: null }) };
    }
    if (path === '/control/next') {
      return new Promise((_resolve, reject) => {
        const aborted = () => reject(new Error('Control poll aborted'));
        init.signal.addEventListener('abort', aborted, { once: true });
        if (init.signal.aborted) aborted();
      });
    }
    let result;
    if (h.intercept) result = await h.intercept(path, body, h);
    if (result === undefined) {
      if (path === '/jobs/prepare' || path === '/jobs/get') result = h.job;
      else if (path === '/jobs/bind') {
        assert.equal(h.job.upstreamJobId, null, 'fixture must never bind twice');
        h.job.upstreamJobId = body.upstreamJobId;
        h.job.status = 'running';
        h.job.spawnAttempted = true;
        h.job.pid = 1234;
        h.job.startedAt = now;
        result = h.job;
      } else if (path === '/jobs/stop') {
        if (!['completed', 'failed', 'cancelled', 'interrupted'].includes(h.job.status)) {
          h.job.status = h.job.spawnAttempted ? 'stopping' : 'cancelled';
          h.job.stopRequestedAt = now;
        }
        result = h.job;
      } else if (path === '/jobs/read') {
        result = {
          job: h.job, after: body.after, next: body.after,
          availableFrom: 0, end: body.after, gap: null, chunks: [], hasMore: false,
        };
      } else if (path === '/cancel') result = { cancelled: true };
      else throw new Error('Unexpected fixture route: ' + path);
    }
    return { ok: true, json: async () => clone(result) };
  };
  const context = vm.createContext({
    __goalContractSymbols: symbols,
    process: { env: { FRIDAY_DSH_HOST_URL: 'http://127.0.0.1:54321', FRIDAY_DSH_HOST_TOKEN: 'fixture-only' } },
    fetch, AbortController, AbortSignal, Buffer,
    Date: class extends Date { static now() { return now; } },
    setTimeout(callback, milliseconds) {
      const id = nextTimer++;
      timers.set(id, { callback, at: now + milliseconds });
      return id;
    },
    clearTimeout: id => timers.delete(id),
  });
  const apply = new vm.Script(runnable, { filename: fileURLToPath(pluginPath) }).runInContext(context);
  apply({
    tools: { register: tool => tools.set(tool.name, tool) }, agents,
    goals: goalContract.goals, systemPrompt: goalContract.systemPrompt,
    on(type, handler) { const list = handlers.get(type) ?? []; list.push(handler); handlers.set(type, list); },
    subagents: { rootOf: agent => agent }, jobs,
    agentTeams: {}, effect: factory => { const effect = factory(); effects.push(effect); return effect; },
  });
  return h;
}

async function check(name, run) {
  const h = fixture();
  let failure;
  try { await run(h); }
  catch (error) { failure = error; }
  finally {
    try { await h.cleanup(); }
    catch (error) { failure ??= error; }
  }
  if (failure) {
    errors.push({ name, error: failure.stack ?? String(failure) });
    console.error('FAIL ' + name + ': ' + failure.message);
  } else {
    results.push(name);
    console.log('PASS ' + name);
  }
}

await check('sustained read outage retains done until a genuine late join', async h => {
  let offline = true;
  h.intercept = path => { if (path === '/jobs/read' && offline) throw new Error('Observation offline'); };
  await h.start();
  for (let index = 0; index < 100; index += 1) await h.advance();
  assert.equal(h.hooks[0].settled, false, '25 seconds without observation must never settle done');
  assert.ok(h.count('/jobs/stop') > 0, 'uncertainty requests exact native stop');
  assert.equal(h.count('/jobs/bind'), 1);
  offline = false;
  h.finish();
  await h.until(() => h.hooks[0].settled, 'late joined receipt settles producer');
  assert.equal(h.hooks[0].rejected, false);
  assert.equal(h.hooks[0].outcome.status, 'killed');
});

await check('lost bind response and reconciliation outage never replay or reject done', async h => {
  let offline = true;
  h.intercept = (path, body) => {
    if (path === '/jobs/bind') {
      h.job.upstreamJobId = body.upstreamJobId;
      h.job.spawnAttempted = true;
      h.job.status = 'running';
      throw new Error('Bind committed, reply lost');
    }
    if (path === '/jobs/get' && offline) throw new Error('Reconciliation offline');
  };
  await h.start();
  for (let index = 0; index < 90; index += 1) await h.advance();
  assert.equal(h.hooks[0].settled, false, 'ambiguous bind cannot settle its producer');
  assert.equal(h.count('/jobs/bind'), 1, 'bind is issued exactly once');
  assert.ok(h.count('/jobs/stop') > 0);
  offline = false;
  h.finish();
  await h.until(() => h.hooks[0].settled, 'saved exact binding and join reconcile');
  assert.equal(h.hooks[0].rejected, false);
});

await check('retired owner remains able to observe its captured cleanup receipt', async h => {
  await h.start();
  h.agents.clear();
  await h.advance();
  h.finish();
  await h.until(() => h.hooks[0].settled, 'retired owner cleanup remains observable');
  assert.equal(h.hooks[0].rejected, false);
});

await check('terminal label without join never settles a spawned process', async h => {
  await h.start();
  h.job.status = 'interrupted';
  h.job.pid = null;
  h.job.startedAt = null;
  for (let index = 0; index < 8; index += 1) await h.advance();
  assert.equal(h.hooks[0].settled, false, 'missing PID and terminal label do not prove join');
  assert.ok(h.count('/jobs/stop') > 0);
  h.finish('interrupted');
  await h.until(() => h.hooks[0].settled, 'only joined receipt settles spawned work');
  assert.equal(h.hooks[0].rejected, false);
});

await check('proved no-spawn cancellation can settle without manufactured joinedAt', async h => {
  h.intercept = (path, body) => {
    if (path !== '/jobs/bind') return;
    h.job.upstreamJobId = body.upstreamJobId;
    h.job.status = 'cancelled';
    return h.job;
  };
  await h.start();
  await h.until(() => h.hooks[0].settled, 'explicit no-spawn receipt settles');
  assert.equal(h.hooks[0].outcome.status, 'killed');
  assert.equal(h.job.joinedAt, null);
});

for (const [field, mutate] of [
  ['runtime generation', job => { job.runtimeGeneration = 'different-generation'; }],
  ['action request', job => { job.action.requestId = 'different-request'; }],
  ['action folder', job => { job.action.root = 'C:\\different-root'; }],
  ['upstream mapping', job => { job.upstreamJobId = 'different-producer'; }],
]) await check('changed ' + field + ' cannot settle or transfer producer ownership', async h => {
  let drift = true;
  h.intercept = (path, body) => {
    if (path !== '/jobs/read' || !drift) return;
    const job = clone(h.job);
    job.status = 'completed';
    job.joinedAt = 2000;
    job.result = { binary: 'git', exit_code: 0, stdout: '', stderr: '', isError: false };
    mutate(job);
    return { job, after: body.after, next: body.after, availableFrom: 0, end: body.after, gap: null, chunks: [], hasMore: false };
  };
  await h.start();
  for (let index = 0; index < 8; index += 1) await h.advance();
  assert.equal(h.hooks[0].settled, false, 'changed identity must remain unconfirmed');
  assert.ok(h.count('/jobs/stop') > 0);
  drift = false;
  h.finish();
  await h.until(() => h.hooks[0].settled, 'original exact owner may settle afterward');
  assert.equal(h.hooks[0].rejected, false);
});

await check('disposed upstream progress observer cannot falsely finish native work', async h => {
  h.progressFailure = true;
  await h.start();
  for (let index = 0; index < 8; index += 1) await h.advance();
  assert.equal(h.hooks[0].settled, false);
  assert.ok(h.count('/jobs/stop') > 0);
  h.finish();
  await h.until(() => h.hooks[0].settled, 'native join still settles after observer disposal');
  assert.equal(h.hooks[0].rejected, false);
});

await check('healthy stdout and stderr stream at independent UTF-8 byte cursors', async h => {
  h.intercept = (path, body) => {
    if (path !== '/jobs/read') return;
    h.job.outputEnd = 10;
    const chunks = body.after === 0
      ? [{ start: 0, end: 7, channel: 'stdout', text: 'one💡', lossy: false }]
      : body.after === 7
        ? [{ start: 7, end: 10, channel: 'stderr', text: 'err', lossy: false }] : [];
    const next = chunks.at(-1)?.end ?? body.after;
    return { job: h.job, after: body.after, next, availableFrom: 0, end: 10, gap: null, chunks, hasMore: next < 10 };
  };
  await h.start();
  await h.until(() => h.output.length === 2, 'both channels stream before settlement');
  assert.equal(h.hooks[0].settled, false);
  assert.deepEqual(h.output.map(chunk => [chunk.text, chunk.options.channel]), [['one💡', 'stdout'], ['err', 'stderr']]);
  assert.deepEqual(h.calls.filter(call => call.path === '/jobs/read').slice(0, 2).map(call => call.body.after), [0, 7]);
  assert.equal(h.count('/jobs/stop'), 0, 'healthy reads never request cancellation');
  h.finish('completed');
  await h.until(() => h.hooks[0].settled, 'joined successful output settles once');
  assert.equal(h.hooks[0].outcome.status, 'completed');
  assert.equal(h.output.length, 2, 'output is never replayed while waiting for join');
});

await check('bounded native ring gaps are explicit in upstream output', async h => {
  h.intercept = (path, body) => {
    if (path !== '/jobs/read') return;
    h.job.outputStart = 40;
    h.job.outputEnd = 44;
    const first = body.after === 0;
    return {
      job: h.job, after: body.after, next: 44, availableFrom: 40, end: 44,
      gap: first ? { from: 0, to: 40, reason: 'Bounded native ring' } : null,
      chunks: first ? [{ start: 40, end: 44, channel: 'stdout', text: 'tail', lossy: false }] : [],
      hasMore: false,
    };
  };
  await h.start();
  await h.until(() => h.output.length === 1, 'ring tail is delivered');
  assert.equal(h.output[0].options.gapBefore, true);
  h.finish();
  await h.until(() => h.hooks[0].settled, 'joined ring output settles');
});

for (const stalled of [true, false]) await check((stalled ? 'nonprogressing' : 'malformed') + ' output page requests stop without publishing invalid output', async h => {
  let invalid = true;
  h.intercept = (path, body) => {
    if (path !== '/jobs/read' || !invalid) return;
    return {
      job: h.job, after: body.after, next: stalled ? body.after : 1, availableFrom: 0, end: 1,
      gap: null, chunks: stalled ? [] : [{ start: 0, end: 1, channel: 'foreign', text: 'x', lossy: false }],
      hasMore: stalled,
    };
  };
  await h.start();
  for (let index = 0; index < 8; index += 1) await h.advance();
  assert.equal(h.hooks[0].settled, false);
  assert.equal(h.output.length, 0);
  assert.ok(h.count('/jobs/stop') > 0);
  invalid = false;
  h.finish();
  await h.until(() => h.hooks[0].settled, 'valid native join remains observable after bad output');
  assert.equal(h.hooks[0].rejected, false);
});

await check('disposed output observer requests stop and waits for native join', async h => {
  h.appendFailure = true;
  h.intercept = (path, body) => {
    if (path !== '/jobs/read') return;
    h.job.outputEnd = 4;
    return {
      job: h.job, after: body.after, next: 4, availableFrom: 0, end: 4, gap: null,
      chunks: body.after === 0 ? [{ start: 0, end: 4, channel: 'stdout', text: 'tail', lossy: false }] : [],
      hasMore: false,
    };
  };
  await h.start();
  for (let index = 0; index < 8; index += 1) await h.advance();
  assert.equal(h.hooks[0].settled, false);
  assert.ok(h.count('/jobs/stop') > 0);
  h.finish();
  await h.until(() => h.hooks[0].settled, 'native cleanup outlives output observer');
  assert.equal(h.hooks[0].rejected, false);
  assert.match(h.hooks[0].outcome.result.outputObservationError, /saved native output/);
});

await check('undelivered bind settles only after exact native no-spawn cancellation', async h => {
  h.intercept = path => { if (path === '/jobs/bind') throw new Error('Bind never arrived'); };
  await h.start();
  await h.until(() => h.hooks[0].settled, 'unbound cancellation proves no process started');
  assert.equal(h.count('/jobs/bind'), 1);
  assert.equal(h.job.spawnAttempted, false);
  assert.equal(h.job.upstreamJobId, null);
  assert.equal(h.job.joinedAt, null);
  assert.equal(h.hooks[0].outcome.status, 'killed');
});

await check('plugin disposal remains pending until its native producer joins', async h => {
  await h.start();
  h.agents.clear();
  let disposed = false;
  const disposal = h.disposeJobs().then(() => { disposed = true; });
  for (let index = 0; index < 8; index += 1) await h.advance();
  assert.equal(disposed, false);
  assert.equal(h.hooks[0].settled, false);
  h.finish();
  await h.until(() => disposed, 'plugin disposal awaits the captured native join');
  await disposal;
});

await check('prepare abort after a valid reply cancels before upstream registration', async h => {
  h.intercept = path => {
    if (path !== '/jobs/prepare') return;
    h.abort.abort();
    return h.job;
  };
  await assert.rejects(h.start());
  assert.equal(h.hooks.length, 0);
  assert.deepEqual(h.calls.find(call => call.path === '/cancel')?.body, {
    sdkSessionId: 'sdk-root-1', callId: 'call-1',
  });
});

for (const aborted of [true, false]) await check((aborted ? 'aborted' : 'lost') + ' prepare sends exact call cancellation without registering', async h => {
  h.intercept = path => {
    if (path !== '/jobs/prepare') return;
    if (aborted) h.abort.abort();
    throw new Error('Prepared response unavailable');
  };
  await assert.rejects(h.start());
  const cancel = h.calls.find(call => call.path === '/cancel');
  assert.deepEqual(cancel?.body, { sdkSessionId: 'sdk-root-1', callId: 'call-1' });
  assert.equal(h.hooks.length, 0);
  assert.equal(h.count('/jobs/bind'), 0);
});

console.log(JSON.stringify({
  suite: 'controlled actual-plugin Harness job producer lifecycle',
  exclusions,
  plugin: fileURLToPath(pluginPath),
  sha256: createHash('sha256').update(source).digest('hex'),
  passed: results.length, failed: errors.length, results, errors,
}, null, 2));
if (errors.length) process.exitCode = 1;
