import { isDeepStrictEqual } from 'node:util';
import { isFourDigitYearInstant } from '@deepseek-ai/dsh-util-time';
import { ScheduleInputError, ScheduleLogError, createScheduleRecord, updateScheduleRecord, decodeScheduleRecord, resolveRecurringOccurrence, formatScheduleLocalTime, parseCronInput, normalizedTiming, timingOf, validateTiming, scheduleTitle } from './upstream-domain.mjs';
import { PROTOCOL_VERSION, LIMITS, PlannerError, envelope, exactFields, isObject, protocolError, safeRequestId } from './protocol.mjs';

const INPUT_MESSAGES = Object.freeze({
  invalid_prompt: 'A non-empty title of at most 120 characters and a non-empty prompt are required.',
  invalid_rule: 'The timing rule is invalid or unsupported.',
  invalid_time_zone: 'An explicit supported IANA time zone is required.',
  frequency_too_high: 'The recurrence is more frequent than the supported minimum.',
  time_out_of_range: 'No future occurrence is representable in the supported four-digit-year range.',
  not_future: 'The rule has no occurrence strictly after the supplied reference time.',
});

function inputError(code, message) { return new PlannerError('input', code, message); }
function boundedText(value, maxBytes, code, category = 'input', allowBlank = false) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > maxBytes || (!allowBlank && value.trim().length === 0)) {
    throw new PlannerError(category, code, 'A required text field is invalid or exceeds its byte limit.');
  }
}
function identity(value, category = 'input') {
  boundedText(value, LIMITS.identityBytes, category === 'corrupt_record' ? 'corrupt_schedule_log' : 'invalid_id', category);
  if (value.trim() !== value) throw new PlannerError(category, category === 'corrupt_record' ? 'corrupt_schedule_log' : 'invalid_id', 'An identity must already be trimmed.');
}
function epoch(value) {
  if (!Number.isSafeInteger(value) || !isFourDigitYearInstant(value)) throw inputError('time_out_of_range', 'Reference times must be integer epoch milliseconds in the four-digit-year range.');
}
function prompt(value, category = 'input') {
  boundedText(value, LIMITS.promptBytes, category === 'corrupt_record' ? 'corrupt_schedule_log' : 'invalid_prompt', category);
}
function selectorBounds(value, category = 'input') {
  if (!isObject(value)) return;
  for (const key of ['time_zone', 'timeZone']) {
    if (Object.hasOwn(value, key)) boundedText(value[key], LIMITS.zoneBytes, category === 'corrupt_record' ? 'corrupt_schedule_log' : 'invalid_time_zone', category);
  }
  for (const key of ['expression', 'rrule']) {
    if (Object.hasOwn(value, key)) boundedText(value[key], LIMITS.expressionBytes, category === 'corrupt_record' ? 'corrupt_schedule_log' : 'invalid_rule', category);
  }
}
function checkedTiming(value) {
  if (!isObject(value) || !['after', 'at', 'every', 'daily', 'weekly', 'cron', 'rrule'].includes(value.kind)) throw inputError('invalid_rule', INPUT_MESSAGES.invalid_rule);
  const timing = validateTiming(value);
  if (timing.kind === 'rrule') boundedText(timing.rrule, LIMITS.expressionBytes, 'invalid_rule');
  else if (timing.kind === 'at') {
    if (typeof timing.at === 'string') boundedText(timing.at, LIMITS.expressionBytes, 'invalid_rule');
    else selectorBounds(timing.at);
  } else selectorBounds(timing[timing.kind]);
  return timing;
}
function checkedRecord(value) {
  if (!isObject(value)) throw new PlannerError('corrupt_record', 'corrupt_schedule_log', 'The saved schedule record is invalid.');
  identity(value.id, 'corrupt_record'); prompt(value.prompt, 'corrupt_record'); selectorBounds(value, 'corrupt_record');
  return decodeScheduleRecord(value);
}

// This receives only an upstream-validated canonical field. Expansion is bounded
// by the field's numeric range, independent of dates or elapsed history.
function fieldValues(field, minimum, maximum) {
  const values = new Set();
  for (const part of field.split(',')) {
    const [range, stepText] = part.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    const [start, end] = range === '*' ? [minimum, maximum] : range.includes('-') ? range.split('-').map(Number) : [Number(range), Number(range)];
    if (!Number.isSafeInteger(step) || step < 1 || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < minimum || end > maximum || start > end) throw new Error('Validated cron field invariant failed');
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values;
}

export function cronCalendarIsEmpty(canonicalExpression) {
  const fields = canonicalExpression.split(' ');
  if (fields.length !== 5) throw new Error('Validated cron expression invariant failed');
  // Both restricted day fields select OR, so weekday matches remain possible.
  if (!fields[2].startsWith('*') && !fields[4].startsWith('*')) return false;
  const days = fieldValues(fields[2], 1, 31);
  const months = fieldValues(fields[3], 1, 12);
  const maximumDays = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return ![...months].some((month) => [...days].some((day) => day <= maximumDays[month]));
}

function rejectEmptyCron(timing) {
  if (timing.kind !== 'cron') return;
  const parsed = parseCronInput(timing.cron);
  if (cronCalendarIsEmpty(parsed.expression)) throw inputError('time_out_of_range', INPUT_MESSAGES.time_out_of_range);
}

function resolve(record, acceptedAtMs) {
  const floor = Date.parse(record.scheduledAt);
  if (acceptedAtMs < floor) throw inputError('not_due', 'The decision time precedes the committed occurrence.');
  if (record.kind === 'after' || record.kind === 'at' || (record.kind === 'cron' && cronCalendarIsEmpty(record.expression))) {
    return { occurrenceAt: record.scheduledAt, coalesced: false, exhausted: true };
  }
  const decision = resolveRecurringOccurrence(record, acceptedAtMs);
  return { ...decision, coalesced: decision.occurrenceAt !== record.scheduledAt, exhausted: decision.nextScheduledAt === undefined };
}

function preview(record, limit) {
  const occurrences = [];
  let cursor = record;
  let exhausted = false;
  for (let index = 0; index < limit; index++) {
    occurrences.push({ at: cursor.scheduledAt, local: formatScheduleLocalTime(cursor, cursor.scheduledAt) });
    const decision = resolve(cursor, Date.parse(cursor.scheduledAt));
    if (decision.exhausted) { exhausted = true; break; }
    if (!(Date.parse(decision.nextScheduledAt) > Date.parse(cursor.scheduledAt))) throw new Error('Non-increasing recurrence cursor');
    cursor = { ...cursor, scheduledAt: decision.nextScheduledAt };
  }
  return { occurrences, exhausted };
}

function execute(request) {
  const common = ['protocolVersion', 'requestId', 'op'];
  if (!isObject(request) || request.protocolVersion !== PROTOCOL_VERSION) throw protocolError('unsupported_protocol', 'Protocol version 1 is required.');
  identity(request.requestId, 'protocol');
  switch (request.op) {
    case 'normalize': {
      exactFields(request, [...common, 'id', 'title', 'prompt', 'timing', 'nowMs']);
      identity(request.id); scheduleTitle(request.title); prompt(request.prompt); epoch(request.nowMs);
      const timing = checkedTiming(request.timing); rejectEmptyCron(timing);
      const record = createScheduleRecord(request.id, request.title, request.prompt, timing, request.nowMs);
      return { record: checkedRecord(record) };
    }
    case 'validate': {
      exactFields(request, [...common, 'record']);
      return { record: checkedRecord(request.record) };
    }
    case 'preview': {
      exactFields(request, [...common, 'record', 'limit']);
      const record = checkedRecord(request.record);
      if (!Number.isInteger(request.limit) || request.limit < 1 || request.limit > LIMITS.preview) throw inputError('invalid_limit', 'Preview limit must be an integer from 1 through 100.');
      return preview(record, request.limit);
    }
    case 'update': {
      exactFields(request, [...common, 'record', 'patch', 'nowMs', 'resume']);
      const record = checkedRecord(request.record);
      exactFields(request.patch, [], ['title', 'prompt', 'timing'], 'input');
      epoch(request.nowMs);
      if (typeof request.resume !== 'boolean') throw inputError('invalid_resume', 'Resume must be an explicit boolean.');
      if (Object.hasOwn(request.patch, 'title')) scheduleTitle(request.patch.title);
      if (Object.hasOwn(request.patch, 'prompt')) prompt(request.patch.prompt);
      const timing = Object.hasOwn(request.patch, 'timing') ? checkedTiming(request.patch.timing) : timingOf(record);
      const changed = Object.hasOwn(request.patch, 'timing') && !isDeepStrictEqual(normalizedTiming(timing), normalizedTiming(timingOf(record)));
      if (changed || request.resume) rejectEmptyCron(timing);
      return { record: checkedRecord(updateScheduleRecord(record, request.patch, request.nowMs, request.resume)) };
    }
    case 'resolve': {
      exactFields(request, [...common, 'record', 'acceptedAtMs']);
      const record = checkedRecord(request.record); epoch(request.acceptedAtMs);
      return resolve(record, request.acceptedAtMs);
    }
    default: throw protocolError('unsupported_operation', 'The planner operation is unsupported.');
  }
}

export function errorResponse(requestId, error) {
  if (error instanceof PlannerError) return envelope(requestId, { ok: false, error: { category: error.category, code: error.code, message: error.message } });
  if (error instanceof ScheduleInputError) return envelope(requestId, { ok: false, error: { category: 'input', code: Object.hasOwn(INPUT_MESSAGES, error.code) ? error.code : 'invalid_rule', message: INPUT_MESSAGES[error.code] ?? INPUT_MESSAGES.invalid_rule } });
  if (error instanceof ScheduleLogError) return envelope(requestId, { ok: false, error: { category: 'corrupt_record', code: 'corrupt_schedule_log', message: 'The saved schedule record violates the pinned recurrence dialect.' } });
  if (error instanceof RangeError) return envelope(requestId, { ok: false, error: { category: 'input', code: 'time_out_of_range', message: INPUT_MESSAGES.time_out_of_range } });
  return envelope(requestId, { ok: false, error: { category: 'internal', code: 'planner_failure', message: 'The recurrence planner could not complete this request.' } });
}

export function dispatchRequest(request) {
  const requestId = safeRequestId(request);
  try { return envelope(requestId, { ok: true, result: execute(request) }); }
  catch (error) { return errorResponse(requestId, error); }
}
