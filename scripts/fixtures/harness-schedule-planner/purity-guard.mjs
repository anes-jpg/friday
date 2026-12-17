// Test-only guards. Never imported by the production planner.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import childProcess from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import { createHash } from 'node:crypto';

const deniedEffects = [];
const forbid = (label) => () => { const error = new Error(`Forbidden planner effect: ${label}`); deniedEffects.push({ label, stack: error.stack }); throw error; };
for (const name of ['setTimeout', 'setInterval', 'setImmediate', 'fetch', 'WebSocket']) globalThis[name] = forbid(name);
for (const name of ['appendFile', 'appendFileSync', 'writeFile', 'writeFileSync', 'createWriteStream', 'mkdir', 'mkdirSync', 'mkdtemp', 'mkdtempSync', 'rm', 'rmSync', 'rmdir', 'rmdirSync', 'unlink', 'unlinkSync', 'rename', 'renameSync', 'copyFile', 'copyFileSync', 'truncate', 'truncateSync', 'chmod', 'chmodSync', 'chown', 'chownSync', 'symlink', 'symlinkSync', 'link', 'linkSync', 'utimes', 'utimesSync']) fs[name] = forbid(`fs.${name}`);
for (const name of ['appendFile', 'writeFile', 'mkdir', 'mkdtemp', 'rm', 'rmdir', 'unlink', 'rename', 'copyFile', 'truncate', 'chmod', 'chown', 'symlink', 'link', 'utimes']) fsPromises[name] = forbid(`fs/promises.${name}`);
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) childProcess[name] = forbid(`child_process.${name}`);
http.request = forbid('http.request'); http.get = forbid('http.get'); http.createServer = forbid('http.createServer');
https.request = forbid('https.request'); https.get = forbid('https.get'); https.createServer = forbid('https.createServer');
net.connect = forbid('net.connect'); net.createConnection = forbid('net.createConnection'); net.createServer = forbid('net.createServer');
tls.connect = forbid('tls.connect'); tls.createServer = forbid('tls.createServer'); dgram.createSocket = forbid('dgram.createSocket');
dns.lookup = forbid('dns.lookup'); dns.resolve = forbid('dns.resolve');
syncBuiltinESMExports();

const originalDate = Date;
const fixedClockSeedMs = Number(process.argv[2] ?? '0');
assert.ok(Number.isSafeInteger(fixedClockSeedMs));
let phase = 'import';
let importClockReads = 0;
const incidentalDateCalls = new Map();
function seededDate() {
  const stack = new Error().stack ?? '';
  const caller = stack.split('\n').find((line) => line.includes('/harness-schedule-planner/node_modules/'))?.trim().replace(/^.*\/harness-schedule-planner\//, '') ?? 'unknown';
  const key = `${phase}:${caller}`;
  incidentalDateCalls.set(key, (incidentalDateCalls.get(key) ?? 0) + 1);
  return new originalDate(fixedClockSeedMs);
}
const guardedNow = () => {
  if (phase === 'import') { importClockReads++; return fixedClockSeedMs; }
  return forbid('Date.now during operation')();
};
globalThis.Date = new Proxy(originalDate, {
  apply: forbid('Date() implicit clock'),
  construct(target, args, newTarget) { if (args.length === 0) return seededDate(); return Reflect.construct(target, args, newTarget); },
  get(target, property, receiver) { return property === 'now' ? guardedNow : Reflect.get(target, property, receiver); },
});

const { dispatchRequest } = await import('../../../src-tauri/resources/harness-schedule-planner/planner.mjs');
phase = 'operation';
// Exact unchanged Temporal 0.5.1 initializes its unused Temporal.Now helper once.
assert.equal(importClockReads, 1);
const nowMs = Date.parse('2026-12-02T08:00:00.000Z');
const timings = [
  { kind: 'after', after_seconds: 90 }, { kind: 'at', at: '2026-12-03T09:00:00Z' }, { kind: 'every', every_seconds: 60 },
  { kind: 'daily', daily: { time: '09:00:00', time_zone: 'Africa/Lagos' } },
  { kind: 'weekly', weekly: { time: '09:00:00', time_zone: 'Africa/Lagos', weekdays: [1, 3, 5] } },
  { kind: 'cron', cron: { expression: '0 9 * * 1-5', time_zone: 'Africa/Lagos' } },
  { kind: 'rrule', rrule: 'DTSTART:20261203T090000Z\nRRULE:FREQ=DAILY;COUNT=3' },
];
let operations = 0;
const observedResults = [];
function call(op, fields) {
  const response = dispatchRequest({ protocolVersion: 1, requestId: `purity-${++operations}`, op, ...fields });
  observedResults.push(response);
  assert.equal(response.ok, true, JSON.stringify({ response, deniedEffects })); return response.result;
}
for (const timing of timings) {
  const record = call('normalize', { id: 'pure', title: 'Pure test', prompt: 'Pure prompt', timing, nowMs }).record;
  call('validate', { record }); call('preview', { record, limit: 3 });
  call('update', { record, patch: { title: 'Revised' }, nowMs, resume: false });
  call('resolve', { record, acceptedAtMs: Date.parse(record.scheduledAt) });
}
assert.deepEqual(deniedEffects, []);
assert.deepEqual([...incidentalDateCalls], [['operation:node_modules/@js-temporal/polyfill/dist/index.esm.js:1:36161)', 1002]], 'only the audited Temporal scratch Date constructor is exercised');
process.stdout.write(JSON.stringify({ ok: true, operations, fixedClockSeedMs, importClockReads, incidentalDateCalls: [...incidentalDateCalls].map(([caller, count]) => ({ caller, count })), deniedEffects, resultSha256: createHash('sha256').update(JSON.stringify(observedResults)).digest('hex') }) + '\n');
