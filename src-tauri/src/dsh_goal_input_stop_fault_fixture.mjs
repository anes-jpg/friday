// SOURCE ONLY / UNPARSED / UNIMPORTED / UNRUN, 2026-12-03.
// Separate fixture-owned plugin. Never edits the production host plugin or its
// closure state. Native requests run first; only a response is held/corrupted.
export const name = 'friday-actual-stop-response-fault-fixture';
export const inject = ['agents', 'goals'];
export function apply(ctx) {
  const hub = __FRIDAY_FIXTURE_HUB_JSON__;
  const mode = __FRIDAY_FIXTURE_MODE_JSON__;
  const endpoint = process.env.FRIDAY_DSH_HOST_URL;
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint ?? '') || !/^http:\/\/127\.0\.0\.1:\d+$/.test(hub)) {
    throw new Error('The Stop fault fixture requires isolated loopback endpoints.');
  }
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  const nativeFetch = globalThis.fetch;
  const deliveries = new Map();
  let originalStop;
  let created = false;
  let held = false;
  let faulted = false;
  let replay = false;
  let replayed = false;
  let replayObserved = false;
  let faultPolled = false;
  function local(sdkSessionId) {
    const agent = ctx.agents.get(sdkSessionId);
    const goal = agent && ctx.goals.get(agent);
    return { sdkSessionId, agentPresent: Boolean(agent), status: agent?.status ?? null,
      goal: goal ? { id: goal.id, revision: goal.revision, phase: goal.phase, activation: goal.activation } : null };
  }
  async function report(kind, details, holding = false, signal) {
    const response = await nativeFetch(hub + (holding ? '/fixture/hold' : '/fixture/audit'), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, ...details }), signal: signal ?? AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error('The fixture audit/gate was not acknowledged.');
    return response.json();
  }
  const wrapped = async function(input, init) {
    const address = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (typeof address !== 'string' || !address.startsWith(endpoint + '/')) return Reflect.apply(nativeFetch, this, [input, init]);
    const path = new URL(address).pathname;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    if (path === '/goals/next' && faulted && !faultPolled) {
      faultPolled = true;
      await report('poll-after-claim-fault', { mode, requestId: originalStop?.requestId ?? null,
        runId: originalStop?.runId ?? null, local: originalStop ? local(originalStop.sdkSessionId) : null });
    }
    if (path === '/goals/next' && replay && !replayed) {
      if (!originalStop || originalStop.expiresAt <= Date.now()) throw new Error('Actual stale Stop lease expired before its replay boundary; no forged extension is allowed.');
      replayed = true;
      await report('stale-stop-replayed', { requestId: originalStop.requestId, runId: originalStop.runId,
        expiresAt: originalStop.expiresAt, at: Date.now(), local: local(originalStop.sdkSessionId) });
      // Reuse the authentic original native delivery byte values. No new run,
      // lease, operation, goal revision or expiration is manufactured.
      return new Response(JSON.stringify({ delivery: originalStop }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (path === '/goals/next' && replayed && !replayObserved) {
      replayObserved = true;
      await report('stale-stop-returned-to-poll', { requestId: originalStop.requestId, runId: originalStop.runId, local: local(originalStop.sdkSessionId) });
    }
    const delivery = body && deliveries.get(body.requestId);
    const isStop = delivery?.operation?.kind === 'stop';
    if (isStop && ['/goals/claim', '/goals/commit'].includes(path)) {
      await report(path === '/goals/claim' ? 'stop-claim-called' : 'stop-commit-called', {
        requestId: body.requestId, runId: delivery.runId, local: local(delivery.sdkSessionId), hasError: Boolean(body.error),
      });
    }
    const response = await Reflect.apply(nativeFetch, this, [input, init]);
    if (!['/goals/next', '/goals/claim', '/goals/commit', '/goals/observe', '/goals/settle'].includes(path)) return response;
    const result = await response.clone().json();
    // The host starts its first long poll before this companion applies. Its
    // subsequent actual claim is still observable; retain that authentic
    // receipt so the first create commit can arm the observation-delay case.
    if (path === '/goals/claim' && response.ok && result?.requestId === body?.requestId && result?.operation) {
      deliveries.set(result.requestId, result);
    }
    if (path === '/goals/next' && result?.delivery) {
      const value = result.delivery;
      deliveries.set(value.requestId, value);
      if (value.operation?.kind === 'stop') {
        if (originalStop) throw new Error('The fixture observed a second actual Stop delivery.');
        originalStop = JSON.parse(JSON.stringify(value));
        await report('stop-delivered', { requestId: value.requestId, runId: value.runId, local: local(value.sdkSessionId) });
      }
    }
    if (path === '/goals/commit' && delivery?.operation?.kind === 'create' && response.ok) created = true;
    if (path === '/goals/observe' && created && mode === 'queue-held' && !held) {
      held = true;
      await report('held-queue-observation', { runId: body.runId, nativeReturned: response.ok, local: local(body.sdkSessionId) }, true, init?.signal);
    }
    if (path === '/goals/claim' && isStop && response.ok) {
      await report('stop-claim-native-returned', { requestId: body.requestId, runId: result.runId, local: local(delivery.sdkSessionId) });
      if (mode === 'claim-held' && !held) {
        held = true;
        await report('held-stop-claim', { requestId: body.requestId, runId: result.runId, local: local(delivery.sdkSessionId) }, true, init?.signal);
      } else if (mode === 'claim-lost' || mode === 'claim-malformed') {
        if (faulted) throw new Error('Actual Stop claim was retried after its injected uncertainty.');
        faulted = true;
        await report('stop-claim-faulted', { mode, requestId: body.requestId, runId: result.runId, local: local(delivery.sdkSessionId) });
        if (mode === 'claim-lost') throw new Error('FRIDAY_FIXTURE_LOST_ACTUAL_STOP_CLAIM_REPLY');
        return new Response(JSON.stringify({ deliberatelyMalformedActualClaimReply: true }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
    }
    if (path === '/goals/commit' && isStop) {
      await report('stop-commit-native-returned', { requestId: body.requestId, runId: delivery.runId, nativeStatus: response.status, local: local(delivery.sdkSessionId) });
      if (mode === 'commit-held' && !held && response.ok) {
        held = true;
        await report('held-stop-commit', { requestId: body.requestId, runId: delivery.runId, local: local(delivery.sdkSessionId) }, true, init?.signal);
      }
    }
    if (path === '/goals/commit' && delivery?.operation?.kind === 'resume' && response.ok && mode === 'stale-replay') {
      if (!originalStop || result?.run?.id === originalStop.runId || result?.reconcileRequired !== false) throw new Error('The fixture has no actual confirmed later owner to receive the old Stop.');
      replay = true;
      await report('later-resume-native-returned', { requestId: body.requestId, runId: result.run.id, local: local(delivery.sdkSessionId) });
    }
    if (path === '/goals/settle' && response.ok) await report('native-settlement-returned', { runId: body.runId, local: local(body.sdkSessionId) });
    return response;
  };
  Object.defineProperty(globalThis, 'fetch', { value: wrapped, writable: true, configurable: true, enumerable: descriptor?.enumerable ?? false });
  ctx.on('goal/activation-changed', ({ sessionId }) => {
    if (faulted) void report('local-after-claim-fault', { mode, local: local(sessionId) }).catch(() => {});
  });
  ctx.effect(() => () => {
    if (globalThis.fetch === wrapped) {
      if (descriptor) Object.defineProperty(globalThis, 'fetch', descriptor);
      else if (!Reflect.deleteProperty(globalThis, 'fetch')) throw new Error('Cannot restore fixture-owned fetch descriptor.');
    }
  });
}
