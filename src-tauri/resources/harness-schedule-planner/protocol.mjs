// FRIDAY-owned transport boundary. No clock, timer, storage or execution authority.
export const PROTOCOL_VERSION = 1;
export const PLANNER_IDENTITY = 'friday-harness-schedule-planner/1.0.0';
export const DIALECT = 'dsh-schedule-0.2.2-rc.2';
export const LIMITS = Object.freeze({ inputBytes: 131072, outputBytes: 262144, depth: 12, values: 4096, promptBytes: 32768, expressionBytes: 8192, identityBytes: 128, zoneBytes: 128, preview: 100 });

export class PlannerError extends Error {
  constructor(category, code, message) {
    super(message);
    this.name = 'PlannerError';
    this.category = category;
    this.code = code;
  }
}

export function protocolError(code = 'invalid_request', message = 'The planner request is invalid.') {
  return new PlannerError('protocol', code, message);
}

export function envelope(requestId, payload) {
  return { protocolVersion: PROTOCOL_VERSION, requestId, plannerIdentity: PLANNER_IDENTITY, dialect: DIALECT, ...payload };
}

// Scan before JSON.parse so duplicate keys and structural budgets cannot disappear
// during parsing. String escapes and numeric grammar are still checked by JSON.parse.
export function parseRequest(bytes) {
  if (bytes.length > LIMITS.inputBytes) throw protocolError('input_too_large', 'The planner request exceeds the input byte limit.');
  let source;
  try { source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw protocolError('invalid_utf8', 'The planner request must be valid UTF-8.'); }
  let at = 0;
  let values = 0;
  const whitespace = () => { while (at < source.length && /[\u0009\u000a\u000d\u0020]/.test(source[at])) at++; };
  const bad = () => { throw protocolError('invalid_json', 'The planner request must contain one strict JSON value.'); };
  const string = () => {
    if (source[at] !== '"') return bad();
    const start = at++;
    let escaped = false;
    while (at < source.length) {
      const character = source[at++];
      if (escaped) { escaped = false; continue; }
      if (character === '\\') { escaped = true; continue; }
      if (character === '"') {
        try { return JSON.parse(source.slice(start, at)); } catch { return bad(); }
      }
    }
    return bad();
  };
  const visit = (depth) => {
    if (depth > LIMITS.depth) throw protocolError('structure_too_deep', 'The planner request exceeds the nesting limit.');
    if (++values > LIMITS.values) throw protocolError('too_many_values', 'The planner request exceeds the value limit.');
    whitespace();
    if (source[at] === '"') { string(); return; }
    if (source[at] === '{') {
      at++; whitespace();
      if (source[at] === '}') { at++; return; }
      const keys = new Set();
      for (;;) {
        whitespace(); const key = string();
        if (++values > LIMITS.values) throw protocolError('too_many_values', 'The planner request exceeds the value limit.');
        if (keys.has(key)) throw protocolError('duplicate_key', 'The planner request contains a duplicate object key.');
        if (key === '__proto__' || key === 'prototype' || key === 'constructor') throw protocolError('unsafe_key', 'The planner request contains a reserved object key.');
        keys.add(key); whitespace();
        if (source[at++] !== ':') return bad();
        visit(depth + 1); whitespace();
        const delimiter = source[at++];
        if (delimiter === '}') return;
        if (delimiter !== ',') return bad();
      }
    }
    if (source[at] === '[') {
      at++; whitespace();
      if (source[at] === ']') { at++; return; }
      for (;;) {
        visit(depth + 1); whitespace();
        const delimiter = source[at++];
        if (delimiter === ']') return;
        if (delimiter !== ',') return bad();
      }
    }
    const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(source.slice(at));
    if (!match) return bad();
    at += match[0].length;
  };
  visit(0); whitespace();
  if (at !== source.length) bad();
  try { return JSON.parse(source); } catch { return bad(); }
}

export function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function exactFields(value, required, optional = [], category = 'protocol') {
  const allowed = new Set([...required, ...optional]);
  if (!isObject(value) || required.some((key) => !Object.hasOwn(value, key)) || Object.keys(value).some((key) => !allowed.has(key))) {
    throw new PlannerError(category, category === 'corrupt_record' ? 'corrupt_schedule_log' : 'invalid_request', 'The supplied object has missing or unsupported fields.');
  }
}

export function safeRequestId(request) {
  return isObject(request) && typeof request.requestId === 'string' && request.requestId.trim() === request.requestId && Buffer.byteLength(request.requestId) <= LIMITS.identityBytes ? request.requestId : '';
}
