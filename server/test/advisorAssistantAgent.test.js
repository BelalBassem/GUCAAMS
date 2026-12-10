import test from 'node:test';
import assert from 'node:assert/strict';
import AssistantRun from '../models/advisorAssistantRunModel.js';
import CourseProfile from '../models/courseProfileModel.js';
import Draft from '../models/draftScheduleModel.js';
import { builderFixture, id, idOf, matches } from './advisingBuilderFixture.js';
import { readBuilderContext, readBuilderState, validateBuilder } from '../controllers/advisingScheduleService.js';
import { applyScheduleOption, comparisonTradeoffs, factProblem, factSummary, freeDaysIn, readRun, untakenElectives, runScheduleAgent, sanitizeGoal, setAssistantProviderFactory, startRun } from '../controllers/advisorAssistantService.js';
import { createLlmProvider } from '../config/llmProvider.js';

const DAYS = ['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday'];
const copy = (value) => JSON.parse(JSON.stringify(value));

function mockRuns(t) {
  const rows = [];
  const chain = (value) => ({ lean: async () => copy(value), sort() { return this; }, limit() { return this; } });
  const apply = (row, update) => {
    Object.assign(row, copy(update.$set ?? {}));
    for (const [key, value] of Object.entries(update.$push ?? {})) row[key] = [...(row[key] ?? []), copy(value)];
    row.updatedAt = new Date().toISOString();
  };
  t.mock.method(AssistantRun, 'create', async (doc) => {
    const row = { _id: id(70000 + rows.length), status: 'QUEUED', steps: [], result: null, provider: {}, usage: {}, applied: {}, error: {},
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...copy(doc) };
    rows.push(row); return copy(row);
  });
  t.mock.method(AssistantRun, 'exists', async (filter) => rows.some((row) => matches(row, filter)));
  t.mock.method(AssistantRun, 'updateMany', async () => ({ matchedCount: 0 }));
  t.mock.method(AssistantRun, 'findById', (key) => chain(rows.find((row) => idOf(row) === idOf(key)) ?? null));
  t.mock.method(AssistantRun, 'find', (filter) => chain(rows.filter((row) => matches(row, filter))));
  t.mock.method(AssistantRun, 'findOneAndUpdate', (filter, update) => {
    const row = rows.find((entry) => matches(entry, filter)); if (row) apply(row, update); return chain(row ?? null);
  });
  t.mock.method(AssistantRun, 'updateOne', async (filter, update) => { const row = rows.find((entry) => matches(entry, filter)); if (row) apply(row, update); return { matchedCount: row ? 1 : 0 }; });
  t.mock.method(CourseProfile, 'find', () => chain([]));
  return rows;
}

function offer(f, entry, cursor) {
  for (let group = 1; group <= 3; group++) for (const type of ['LECTURE', 'TUTORIAL', 'LAB']) {
    const key = `${type === 'LECTURE' ? 'L' : 'T'}${group}`;
    const at = cursor[key] = (cursor[key] ?? group * 4) + 7;
    f.addMeeting(entry.offering, { type, group, tutorial: 1, day: DAYS[Math.floor(at % 30 / 5)], slot: at % 5 + 1 });
  }
}
function setup(t) {
  const f = builderFixture(t); const cursor = {};
  for (const [semester, grade] of [[4, 'F'], [4, null], [6, null], [6, null]]) {
    const entry = f.addCourse({ semester }); if (grade) f.record(entry.course, grade); offer(f, entry, cursor);
  }
  return { f, rows: mockRuns(t) };
}
async function finished(runId, actor) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const run = await readRun(runId, actor);
    if (!['QUEUED', 'RUNNING'].includes(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('run did not finish');
}

// A scripted model that behaves like a good agent, reading candidate ids from tool results.
function scriptedAgent({ invent = false } = {}) {
  let turn = 0;
  return { name: 'scripted', model: 'test-model', local: true, ping: async () => ({ available: true }),
    async chat({ messages, tools, format }) {
      if (format) return { content: JSON.stringify(format.required.includes('electives') ? { electives: [] } : { summary: 'Plan summary', risks: [] }), toolCalls: [], usage: {} };
      assert.ok(tools.some((tool) => tool.name === 'generate_schedule'));
      const ids = messages.filter((row) => row.role === 'tool' && row.name === 'generate_schedule')
        .flatMap((row) => JSON.parse(row.content).candidates.map((candidate) => candidate.candidateId));
      const call = (name, args = {}) => ({ content: '', toolCalls: [{ id: `t${turn}`, name, arguments: args }], usage: { promptTokens: 10, completionTokens: 5 } });
      turn++;
      if (turn === 1) return { ...call('get_student_snapshot'), content: 'Reading the record first.' };
      if (turn === 2) return call('generate_schedule', { name: 'Compact', weights: { compactDays: 5 } });
      if (turn === 3) return call('generate_schedule', { name: 'Light', targetCredits: 12 });
      if (turn === 4) return call('generate_schedule', { name: 'Full', weights: { credits: 5 } });
      const unique = [...new Set(ids)];
      if (invent && turn === 5) return call('finalize_options', { options: unique.slice(0, 2).concat('c99').map((candidateId) => ({ candidateId, title: 'X', summary: 'Y', tradeoffs: [] })) });
      return call('finalize_options', { options: unique.slice(0, 3).map((candidateId, index) => ({ candidateId, title: `Option ${index + 1}`,
        summary: 'A valid schedule.', tradeoffs: ['Fewer days'] })) });
    } };
}

test('the agent loop returns the model\'s three picks among real candidates', async () => {
  const candidates = new Map(); const steps = [];
  const tools = {
    get_student_snapshot: async () => ({ content: {}, label: 'snapshot', summary: '' }),
    generate_schedule: async () => { const key = `c${candidates.size + 1}`; candidates.set(key, {}); return { content: { candidates: [{ candidateId: key }] }, label: 'built', summary: '' }; },
  };
  const provider = scriptedAgent();
  const picks = await runScheduleAgent({ chat: provider.chat, tools, candidates, step: async (row) => steps.push(row) });
  assert.deepEqual(picks.map((row) => row.candidateId), ['c1', 'c2', 'c3']);
  assert.ok(steps.some((row) => row.type === 'MODEL' && row.summary.includes('Reading')));
});

test('an invented candidate id is refused and the agent must correct it', async () => {
  const candidates = new Map(); const steps = [];
  const tools = { get_student_snapshot: async () => ({ content: {}, label: 's', summary: '' }),
    generate_schedule: async () => { const key = `c${candidates.size + 1}`; candidates.set(key, {}); return { content: { candidates: [{ candidateId: key }] }, label: 'b', summary: '' }; } };
  const picks = await runScheduleAgent({ chat: scriptedAgent({ invent: true }).chat, tools, candidates, step: async (row) => steps.push(row) });
  assert.ok(steps.some((row) => row.ok === false && row.summary.includes('Unknown candidateId')));
  assert.equal(picks.length, 3);
});

test('a model that never finishes hits the step limit', async () => {
  const chat = async () => ({ content: '', toolCalls: [{ id: 'x', name: 'get_student_snapshot', arguments: {} }], usage: {} });
  await assert.rejects(runScheduleAgent({ chat, tools: { get_student_snapshot: async () => ({ content: {}, label: 's', summary: '' }) },
    candidates: new Map(), step: async () => {}, maxToolCalls: 4 }), (error) => error.code === 'AGENT_GUARDRAIL');
});

test('goals from the model are clamped and cleaned', () => {
  const goal = sanitizeGoal({ name: 'x'.repeat(100), weights: { compactDays: 99, gaps: -3, unknown: 2 }, includeCodes: ['csen 401'], targetCredits: 90 });
  assert.equal(goal.name.length, 40);
  assert.deepEqual(goal.weights, { compactDays: 5, gaps: 0 });
  assert.deepEqual(goal.includeCodes, ['CSEN 401']);
  assert.equal(goal.targetCredits, undefined);
});

test('a scripted agent run produces three valid options that can be applied', async (t) => {
  const { f } = setup(t);
  setAssistantProviderFactory(() => scriptedAgent()); t.after(() => setAssistantProviderFactory(null));
  const started = await startRun({ actor: f.advisor, studentId: f.student._id, kind: 'SCHEDULE', interests: 'likes mornings' });
  const run = await finished(started.id, f.advisor);
  assert.equal(run.status, 'SUCCEEDED', JSON.stringify(run.error));
  assert.equal(run.provider.fallback, false);
  assert.equal(run.result.options.length, 3);
  assert.ok(run.usage.modelCalls >= 5);
  assert.ok(run.steps.some((row) => row.tool === 'generate_schedule'));
  assert.ok(run.result.options.every((option) => !option.selectedMeetings && option.courses.every((course) => course.slots.length)));
  assert.ok(run.result.options.every((option) => Array.isArray(option.tradeoffs) && !option.tradeoffs.includes('Fewer days')), 'trade-offs come from the engine, not the model');

  const applied = await applyScheduleOption({ actor: f.advisor, runId: run.id, optionId: run.result.options[1].id, expectedRevision: 0 });
  assert.equal(applied.validation.valid, true);
  assert.equal(applied.schedule.revision, 1);
  const saved = f.store.get(Draft)[0];
  const context = await readBuilderContext(f.draft._id, f.advisor);
  assert.equal(validateBuilder(context, await readBuilderState(context)).valid, true);
  assert.ok(saved.selectedMeetings.length > 0);
  await assert.rejects(applyScheduleOption({ actor: f.advisor, runId: run.id, optionId: run.result.options[0].id, expectedRevision: 0 }),
    (error) => error.status === 409 && error.code === 'SCHEDULE_CHANGED');
});

test('without a model the run falls back to engine presets and says so', async (t) => {
  const { f } = setup(t);
  setAssistantProviderFactory(() => createLlmProvider({ AI_PROVIDER: 'none' })); t.after(() => setAssistantProviderFactory(null));
  const run = await finished((await startRun({ actor: f.advisor, studentId: f.student._id, kind: 'SCHEDULE' })).id, f.advisor);
  assert.equal(run.status, 'SUCCEEDED');
  assert.equal(run.provider.fallback, true);
  assert.match(run.provider.fallbackReason, /No language model/);
  assert.ok(run.result.options.length >= 2);
  assert.ok(run.steps.some((row) => row.type === 'FALLBACK'));
  assert.equal(new Set(run.result.options.map((row) => row.candidateId)).size, run.result.options.length);
});

test('a Bachelor project term is refused with its reason before the model is asked', async (t) => {
  const { f } = setup(t);
  f.draft.bachelorProject = true;
  let asked = 0;
  setAssistantProviderFactory(() => ({ ...scriptedAgent(), name: 'scripted', model: 'test', chat: async () => { asked++; throw new Error('should not be called') } }));
  t.after(() => setAssistantProviderFactory(null));
  const run = await finished((await startRun({ actor: f.advisor, studentId: f.student._id, kind: 'SCHEDULE' })).id, f.advisor);
  assert.equal(run.status, 'FAILED');
  assert.equal(run.error.code, 'BACHELOR_PROJECT_TERM');
  assert.match(run.error.message, /Bachelor project term/);
  assert.equal(asked, 0);
  assert.equal(run.provider.name, 'scripted');
});

test('only the assigned Advisor can start or read runs, and one run per student and kind is open at a time', async (t) => {
  const { f, rows } = setup(t);
  setAssistantProviderFactory(() => createLlmProvider({ AI_PROVIDER: 'none' })); t.after(() => setAssistantProviderFactory(null));
  const other = { _id: id(99), role: 'advisor' };
  await assert.rejects(startRun({ actor: other, studentId: f.student._id, kind: 'SCHEDULE' }), (error) => error.status === 403 && error.code === 'NOT_ASSIGNED_ADVISOR');
  rows.push({ _id: id(71000), kind: 'SCHEDULE', student: f.student._id, advisor: f.advisor._id, status: 'RUNNING', updatedAt: new Date().toISOString() });
  await assert.rejects(startRun({ actor: f.advisor, studentId: f.student._id, kind: 'SCHEDULE' }), (error) => error.status === 409 && error.code === 'RUN_IN_PROGRESS');
  await assert.rejects(readRun(id(71000), other), (error) => error.status === 403);
});

test('a student without a draft is told to create one first', async (t) => {
  const { f } = setup(t);
  f.store.set(Draft, []);
  await assert.rejects(startRun({ actor: f.advisor, studentId: f.student._id, kind: 'SCHEDULE' }), (error) => error.status === 409 && error.code === 'NO_ACTIVE_DRAFT');
});

test('free days are read from what the Advisor typed, and negations are ignored', () => {
  assert.deepEqual(freeDaysIn('machine learning, data, wants Thursdays free'), ['thursday']);
  assert.deepEqual(freeDaysIn('Sat off; no classes on tue or Thurs'), ['saturday', 'tuesday', 'thursday']);
  assert.deepEqual(freeDaysIn('Thursday is not free'), []);
  assert.deepEqual(freeDaysIn('likes Monday mornings'), []);
  assert.deepEqual(sanitizeGoal({ name: 'x', freeDays: ['Thu', 'nope', 'saturday'] }).freeDays, ['saturday', 'thursday']);
});

test('the agent cannot call an option "Thursday free" when it has Thursday classes, and must include a possible requested free day', async () => {
  const candidates = new Map([['c1', { metrics: { freeDays: ['saturday', 'tuesday', 'wednesday'] } }],
    ['c2', { metrics: { freeDays: ['thursday'] } }], ['c3', { metrics: { freeDays: [] } }], ['c4', { metrics: { freeDays: ['sunday'] } }]]);
  const steps = []; const replies = [
    [{ candidateId: 'c1', title: 'Thursday Free', summary: 'A schedule with Thursday free.' }, { candidateId: 'c3', title: 'Compact', summary: 'Short.' }, { candidateId: 'c4', title: 'Full', summary: 'Full.' }],
    [{ candidateId: 'c1', title: 'Compact', summary: 'Three days on campus.' }, { candidateId: 'c3', title: 'Full', summary: 'Full.' }, { candidateId: 'c4', title: 'Light', summary: 'Light.' }],
    [{ candidateId: 'c2', title: 'Thursday free', summary: 'No class on Thursday.' }, { candidateId: 'c3', title: 'Full', summary: 'Full.' }, { candidateId: 'c4', title: 'Light', summary: 'Light.' }],
  ];
  let turn = 0;
  const chat = async () => ({ content: '', usage: {}, toolCalls: [{ id: `f${turn}`, name: 'finalize_options',
    arguments: { options: replies[turn++].map((row) => ({ ...row, tradeoffs: [] })) } }] });
  const picks = await runScheduleAgent({ chat, tools: {}, candidates, step: async (row) => steps.push(row),
    freeDayChecks: [{ day: 'thursday', possible: true, candidateId: 'c2' }] });
  const rejected = steps.filter((row) => row.ok === false).map((row) => row.summary);
  assert.match(rejected[0], /says Thursday is free, but candidate c1 has classes/);
  assert.match(rejected[1], /asked for Thursday free and candidate c2/);
  assert.equal(picks[0].candidateId, 'c2');
});

test('an engine-only run reports whether the requested free day is possible and keeps one option for it', async (t) => {
  const { f } = setup(t);
  setAssistantProviderFactory(() => createLlmProvider({ AI_PROVIDER: 'none' })); t.after(() => setAssistantProviderFactory(null));
  for (const day of DAYS) {
    const run = await finished((await startRun({ actor: f.advisor, studentId: f.student._id, kind: 'SCHEDULE', interests: `wants ${day}s free` })).id, f.advisor);
    assert.equal(run.status, 'SUCCEEDED', JSON.stringify(run.error));
    const [request] = run.result.freeDayRequests;
    assert.equal(request.day, day);
    assert.ok(run.steps.some((row) => row.tool === 'check_free_day'));
    const freeOptions = run.result.options.filter((option) => option.metrics.freeDays.includes(day)).map((option) => option.id);
    assert.deepEqual(request.optionIds, freeOptions);
    if (request.possible) assert.ok(freeOptions.length >= 1, `${day} is possible, so an option must keep it free`);
    else { assert.equal(freeOptions.length, 0); assert.ok(request.detail); }
  }
});

const option = (days, freeDays, creditHours, courses, extra = {}) => ({ metrics: { daysOnCampus: days, freeDays, creditHours, allowed: 24,
  earlyStarts: 1, lateFinishes: 1, gaps: 0, preferenceHits: 0, ...extra }, courses: courses.map(([code, kind]) => ({ code, kind })) });

test('titles and summaries are checked against each schedule\'s facts and the other options', () => {
  const compact = option(3, ['sunday', 'monday', 'tuesday'], 24, [['AS102', 'MANDATORY'], ['ELCT905', 'ELECTIVE'], ['ELCT903', 'ELECTIVE']]);
  const freeDays = option(4, ['saturday', 'monday'], 24, [['AS102', 'MANDATORY'], ['ELCT902', 'ELECTIVE']]);
  const light = option(6, [], 20, [['AS102', 'MANDATORY']], { earlyStarts: 0 });
  const peers = [compact, freeDays, light];
  assert.equal(factProblem('Compact Week Schedule', compact, peers), null);
  assert.equal(factProblem('Saturday and Monday free, 4 days on campus', freeDays, peers), null);
  assert.match(factProblem('Limited elective options.', compact, peers), /limited electives/);
  assert.match(factProblem('Compact week', freeDays, peers), /another option has fewer days/);
  assert.match(factProblem('Includes ELCT902', compact, peers), /ELCT902, which is not in this schedule/);
  assert.match(factProblem('Top Electives Schedule', light, peers), /has none/);
  assert.match(factProblem('Only 2 days on campus', compact, peers), /it has 3 days/);
  assert.match(factProblem('No early starts', compact, peers), /at 8:15/);
  assert.match(factProblem('Fewest days on campus', compact, [compact, option(3, [], 24, [])]), /every other option also has 3/);
  assert.equal(factProblem('Compact', compact, [compact, option(3, [], 24, [])]), null);
  assert.equal(factSummary(compact), '3 days on campus with Sunday, Monday and Tuesday free, 24 of 24 credit hours, electives ELCT905 and ELCT903.');
  assert.deepEqual(comparisonTradeoffs(compact, peers), ['Fewest days on campus', 'Only one with Sunday and Tuesday off', 'Most electives']);
  assert.deepEqual(comparisonTradeoffs(light, peers), ['Most days on campus', 'Lighter load', 'No elective']);
});

test('electives the student has already taken, passed or failed, are never suggested', () => {
  const state = { academic: { records: [{ course: 'a', grade: 'A', status: 'completed' }, { course: 'b', grade: 'F', status: 'completed' }] },
    options: { elective: [{ courseId: 'a', code: 'ELCT901' }, { courseId: 'b', code: 'ELCT902' }, { courseId: 'c', code: 'ELCT903' }] } };
  assert.deepEqual(untakenElectives(state).map((row) => row.code), ['ELCT903']);
});
