import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

// Controlled source-contract support, not a running Harness/Loader/RPC service.
// Run from the repository root. Exact pinned domain methods and replay fold run
// unchanged; decorators, schemas, Cordis initialization and transport do not.
export const repoRoot = process.cwd();
export const pluginPath = pathToFileURL(resolve(repoRoot, 'src-tauri/src/dsh_host_plugin.mjs'));
export const evidenceRoot = resolve(repoRoot, 'scratch/harness-goal-implementation-packet-2026-12-03/source-evidence');
export const pins = Object.freeze({
  // Reviewed work-context integration plus the static FRIDAY conversation
  // section. Removing only that section reproduces the preceding plugin pin.
  // Independent source-boundary checks: verify-dsh-work-context{,-pinned}.mjs.
  plugin: '38e36ddbb09b5f6694700308b74d2d5b5d89fceab25e1f763a2fe708e168f45d',
  goal: 'e17dc2886e1bc3c265fa9406ed4a101dd000ed66f8d8cc43f3075346434729cc',
  tool: 'f0504ff77f432c1c7359afbad53117290530eac5ba601eec800e93efbe0186d9',
  driver: '8c56696eaac68e61a38b1068ea0f0dff976440e72b49ef4814fbea93c8b48b0c',
});
export const hash = text => createHash('sha256').update(text).digest('hex');
export const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
export const readPinned = async (filename, expected) => {
  const source = await readFile(resolve(evidenceRoot, filename), 'utf8');
  assert.equal(hash(source), expected, 'source evidence changed: ' + filename);
  return source;
};
export function exactReplace(source, from, to) {
  assert.equal(source.split(from).length, 2, 'expected one exact source boundary: ' + from.slice(0, 96));
  return source.replace(from, to);
}
export function between(source, start, end) {
  assert.equal(source.split(start).length, 2, 'exact start marker');
  const offset = source.indexOf(start);
  assert.equal(source.indexOf(end, offset) >= 0, true, 'exact end marker');
  return source.slice(offset, source.indexOf(end, offset));
}

// HarnessError inheritance, Loader and text utilities are outside this local
// contract. The explicit error boundary exposes only the read code/message
// fields. Unused text utilities fail closed instead of inventing their result.
class HarnessBoundaryError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}
const unusedTextBoundary = () => { throw new Error('Excluded Harness text utility reached this bounded verifier'); };
const goalSource = await readPinned('dsh-goal.js.source.txt', pins.goal);
const pure = between(goalSource, '//#region lib/types/runtime.js', '//#region lib/types/index.js');
const decorators = between(goalSource, 'var __runInitializers =', '/** Wire payload schema');
let service = between(goalSource, '/** Validate a caller-visible positive safe-integer round cap. */', '//#endregion\nexport {');
service = exactReplace(service,
  'static Config = z.object({ defaultMaxGoalRounds: z.number().default(256) });',
  'static Config = undefined;');
let uuid = 0;
const pinnedContext = vm.createContext({
  HarnessError: HarnessBoundaryError,
  randomUUID: () => 'source-contract-' + (++uuid),
  TypertRemoteService: class { constructor(ctx) { this.ctx = ctx; } },
  Remote: () => () => undefined,
  Service: { init: Symbol('excluded-cordis-init') },
  SessionSeq: value => value,
  agentEvents: (ctx, agent) => ({ emit: (type, payload) => ctx.emit(type, { agent, ...payload }) }),
});
const pinned = new vm.Script(pure + '\n' + decorators + '\n' + service
  + '\n({ GoalService, GoalId, foldGoal });', { filename: 'pinned-dsh-goal-domain-source' }).runInContext(pinnedContext);
export const symbols = {
  GoalId: pinned.GoalId, HarnessError: HarnessBoundaryError,
  createHash,
  boundContextSummary: unusedTextBoundary, createUserMessage: unusedTextBoundary,
};
export const excludedGoalInputInbox = () => ({
  prepend() { throw new Error('Excluded input restoration reached this bounded verifier'); },
});
export const exclusions = [
  'Pinned executable, module Loader/import resolution, Cordis and Remote transport are not executed.',
  'Zod/Schemastery schemas and GoalService.init projection registration are excluded.',
  'HarnessError is an explicit code/message boundary; text utilities fail if reached.',
  'Synthetic native receipts are not Rust serde, durable ownership or runtime acceptance.',
  'Work-context providers are registered but not evaluated; token metering, LLM and compaction are excluded.',
  'Goal-input polls remain pending without deliveries; inbox restoration fails closed if reached.',
];

export function rewritePlugin(source) {
  assert.equal(hash(source), pins.plugin, 'integrated plugin baseline changed; review before rebaselining');
  let runnable = exactReplace(source, "import { defineTool } from '@deepseek-ai/dsh-tools';", 'const defineTool = value => value;');
  runnable = exactReplace(runnable, "import { createHash } from 'node:crypto';", 'const { createHash } = __goalContractSymbols;');
  runnable = exactReplace(runnable, "import { GoalId } from '@deepseek-ai/dsh-goal';", 'const { GoalId } = __goalContractSymbols;');
  runnable = exactReplace(runnable,
    "import { HarnessError, boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm';",
    'const { HarnessError, boundContextSummary, createUserMessage } = __goalContractSymbols;');
  runnable = exactReplace(runnable,
    "import { toolPairingBalancedBefore } from '@deepseek-ai/dsh-compaction';",
    "const toolPairingBalancedBefore = () => { throw new Error('Excluded compaction service reached this bounded verifier'); };");
  runnable = exactReplace(runnable, 'export const name =', 'const name =');
  runnable = exactReplace(runnable, 'export const inject =', 'const inject =');
  return exactReplace(runnable, 'export function apply(ctx)', 'function apply(ctx)');
}
export function goalBoundaryRunnable(source) {
  const runnable = rewritePlugin(source);
  const prefix = between(runnable, '// FRIDAY-owned adapter', '  // Desktop controls are not model tools.');
  const liveRoot = between(runnable, '  function liveRoot(id, expected) {', '\n  // A lifecycle event identifies');
  const inputLanes = between(runnable, 'function createGoalInputLanes({ ctx, rawPost, createUserMessage, digestText,', '// END sealed lane adapter');
  return prefix + '\n' + liveRoot + '\nreturn { goalStateFor, goalSnapshot, applyGoalOperation, checkGoalPermit, executeGoalPermit, runGoalControl, goalControls, goalPumping, goalInputControls, goalInputPumping };\n}\n'
    + inputLanes + '\napply;';
}
export function pendingPoll(signal) {
  return new Promise((_resolve, reject) => {
    const aborted = () => reject(new Error('Synthetic poll aborted'));
    signal.addEventListener('abort', aborted, { once: true });
    if (signal.aborted) aborted();
  });
}

export function attachPinnedGoals(agents, emit, config = {}) {
  const events = new WeakMap();
  const boundaries = new WeakMap();
  let initiator;
  const systemSections = [];
  const systemContexts = [];
  agents.list = () => [...agents.values()];
  agents.currentInitiator = () => initiator;
  agents.turnBoundaryOf = session => ({ openTurnStartSeq: boundaries.get(session) ?? null });
  const serviceContext = { agents, emit };
  const goals = new pinned.GoalService(serviceContext, config);
  goals.goalProjectionHandle = { stateOf(session) {
    const folded = pinned.foldGoal(events.get(session) ?? []);
    return {
      failure: null,
      current: folded.goal === undefined ? null : {
        goal: folded.goal, roundsStarted: folded.roundsStarted,
        createdAt: folded.createdAt, updatedAt: folded.updatedAt,
      },
    };
  } };
  function record(agent, type, data) {
    const session = agent.session;
    let log = events.get(session);
    if (!log) {
      log = []; events.set(session, log);
      session.header ??= { origin: 'root' };
      session.seq = 0;
      session.snapshotEvents = () => log.slice();
      session.append = (kind, value) => record(agent, kind, value);
    }
    const event = { seq: log.length, type, data: clone(data) };
    log.push(event); session.seq = log.length;
    if (type === 'turn/start') boundaries.set(session, event.seq);
    if (type === 'turn/end') boundaries.delete(session);
    emit('session/event', session, event);
    return event;
  }
  function frame(agent, { turn = 1, step = 1, source = { kind: 'user' }, messageId = 'human-1', newTurn = false } = {}) {
    initiator = agent;
    if (!events.has(agent.session) || newTurn) {
      record(agent, 'turn/start', { turn });
      if (source !== null) record(agent, 'user/message', { id: messageId, source, content: [] });
    }
    record(agent, 'step/start', { turn, step });
  }
  const systemPrompt = {
    getSectionOrder(name) { assert.equal(name, 'TOOL_GOAL'); return 0; },
    section(value) {
      if (value.name === 'friday:conversation') {
        assert.equal(value.order, -100);
        assert.equal(typeof value.text, 'string');
        assert.ok(value.text.trim());
        return;
      }
      assert.equal(value.name, 'tool:goal');
      systemSections.push(clone(value));
    },
    context(value) {
      assert.equal(value.name, 'friday:work-context');
      assert.equal(value.required, true);
      assert.equal(value.interpolate, false);
      assert.equal(typeof value.text, 'function');
      assert.ok(Number.isFinite(value.order));
      // Registration only. Invoking the provider or request/compaction methods
      // is outside these goal/member/job source contracts and must fail closed.
      systemContexts.push({ name: value.name, required: value.required, order: value.order });
    },
  };
  return { goals, systemPrompt, systemSections, systemContexts, frame, record, setInitiator: agent => { initiator = agent; } };
}
