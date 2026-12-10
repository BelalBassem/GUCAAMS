import test from 'node:test';
import assert from 'node:assert/strict';
import Draft from '../models/draftScheduleModel.js';
import Preference from '../models/preferenceModel.js';
import { builderFixture, id, idOf } from './advisingBuilderFixture.js';
import { readBuilderContext, readBuilderState, validateBuilder } from '../controllers/advisingScheduleService.js';
import { generateSchedules, planCourses, scheduleMetrics, PRESET_GOALS } from '../config/scheduleEngine.js';
import { meetingsOverlap } from '../config/teachingTimetable.js';

const DAYS = ['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday'];

// Gives a course three groups, each with its lecture, tutorial and lab on distinct template cells.
function offer(f, entry, cursor) {
  for (let group = 1; group <= 3; group++) {
    for (const type of ['LECTURE', 'TUTORIAL', 'LAB']) {
      const key = `${type === 'LECTURE' ? 'L' : 'T'}${group}`;
      const at = cursor[key] = (cursor[key] ?? group * 4) + 7;
      f.addMeeting(entry.offering, { type, group, tutorial: 1, day: DAYS[Math.floor(at % 30 / 5)], slot: at % 5 + 1 });
    }
  }
}
async function setup(t, { semester = 6, courses = [[4, 'F'], [4, null], [6, null], [6, null]] } = {}) {
  const f = builderFixture(t); const cursor = {};
  f.student.currentSemester = semester; f.draft.semesterNumber = semester;
  const made = courses.map(([recommended, grade]) => {
    const entry = f.addCourse({ semester: recommended });
    if (grade) f.record(entry.course, grade);
    offer(f, entry, cursor);
    return entry;
  });
  return { f, made };
}
async function run(f, goal = {}, preferences = null) {
  const context = await readBuilderContext(f.draft._id, f.advisor);
  const state = await readBuilderState(context);
  return { context, state, result: generateSchedules({ context, state, validate: validateBuilder, preferences, goal }) };
}
const meetingsOf = (state, candidate) => candidate.selectedMeetings.map(({ slotId }) => state.seats.meetings.find((row) => row.slotId === slotId));

test('every candidate passes builder validation, includes all fitting mandatory courses and has no clash', async (t) => {
  const { f, made } = await setup(t);
  const { context, state, result } = await run(f);
  assert.ok(result.candidates.length >= 2, `expected several candidates, got ${result.candidates.length} (${result.infeasible})`);
  const mandatory = state.options.mandatory.map((row) => row.offeringId);
  assert.deepEqual(mandatory.sort(), [made[0].offering._id, made[1].offering._id].sort());
  for (const candidate of result.candidates) {
    const draft = { ...context.draft, selectedMeetings: candidate.selectedMeetings,
      mandatoryOfferingIds: candidate.mandatoryOfferingIds, nonMandatoryOfferingIds: candidate.nonMandatoryOfferingIds };
    assert.equal(validateBuilder({ ...context, draft }, state).valid, true);
    for (const offeringId of mandatory) assert.ok(candidate.courses.some((row) => row.offeringId === offeringId));
    const meetings = meetingsOf(state, candidate);
    for (let i = 0; i < meetings.length; i++) for (let j = i + 1; j < meetings.length; j++) assert.equal(meetingsOverlap(meetings[i], meetings[j]), false);
    assert.ok(candidate.metrics.creditHours <= candidate.metrics.allowed);
  }
});

test('candidates are distinct and the result is deterministic', async (t) => {
  const { f } = await setup(t);
  const first = (await run(f)).result; const second = (await run(f)).result;
  assert.deepEqual(first.candidates.map((row) => row.slotIds), second.candidates.map((row) => row.slotIds));
  const keys = first.candidates.map((row) => [...row.slotIds].sort().join('|'));
  assert.equal(new Set(keys).size, keys.length);
});

test('a target credit load limits optional courses but never drops a fitting mandatory course', async (t) => {
  const { f } = await setup(t);
  const { result } = await run(f, { targetCredits: 12 });
  assert.ok(result.candidates.length);
  for (const candidate of result.candidates) {
    assert.equal(candidate.metrics.creditHours, 12);
    assert.ok(candidate.courses.every((row) => row.kind === 'MANDATORY'));
  }
});

test('excluded optional courses are left out and included ones are preferred', async (t) => {
  const { f, made } = await setup(t);
  const [, , optionalA, optionalB] = made;
  const { result } = await run(f, { excludeCodes: [optionalA.course.code], includeCodes: [optionalB.course.code] });
  for (const candidate of result.candidates) {
    assert.ok(!candidate.courses.some((row) => row.code === optionalA.course.code));
    assert.ok(candidate.courses.some((row) => row.code === optionalB.course.code));
  }
});

test('meetings without free seats are never used', async (t) => {
  const { f, made } = await setup(t, { courses: [[4, 'F']] });
  const context = await readBuilderContext(f.draft._id, f.advisor);
  const state = await readBuilderState(context);
  const tutorial = state.seats.meetings.find((row) => idOf(row.courseOffering) === made[0].offering._id && row.componentType === 'TUTORIAL');
  for (let n = 0; n < tutorial.capacity; n++) {
    f.store.get(Draft).push({ _id: id(50000 + n), student: id(60000 + n), advisor: f.advisor._id, academicTerm: f.term._id,
      semesterNumber: 6, selectedMeetings: [{ slotId: tutorial.slotId, offeringId: made[0].offering._id }] });
  }
  const { result } = await run(f);
  assert.ok(result.candidates.length);
  for (const candidate of result.candidates) assert.ok(!candidate.slotIds.includes(tutorial.slotId));
});

test('the preferences goal honours requested days off when the timetable allows it', async (t) => {
  const { f } = await setup(t);
  const preferences = { days: { SAT: 'DAY_OFF' }, timeRanges: [], groups: [] };
  f.store.get(Preference).push({ student: f.student._id, term: f.term._id, preferences });
  const goal = PRESET_GOALS.find((row) => row.key === 'preferences');
  const { state, result } = await run(f, goal, preferences);
  assert.ok(result.candidates.length);
  assert.ok(meetingsOf(state, result.candidates[0]).every((meeting) => meeting.day !== 'saturday'));
});

test('the compact goal uses no more campus days than the balanced goal', async (t) => {
  const { f } = await setup(t);
  const compact = (await run(f, PRESET_GOALS[0])).result.candidates[0];
  const balanced = (await run(f, PRESET_GOALS[2])).result.candidates[0];
  assert.ok(compact.metrics.daysOnCampus <= balanced.metrics.daysOnCampus);
});

test('semesters without a configured allowance and bachelor terms are reported, not guessed', async (t) => {
  const { f } = await setup(t, { semester: 2, courses: [[2, null]] });
  assert.equal((await run(f)).result.infeasible, 'CREDIT_ALLOWANCE_UNCONFIGURED');
  const second = await setup(t);
  second.f.draft.bachelorProject = true;
  const context = await readBuilderContext(second.f.draft._id, second.f.advisor);
  assert.equal(planCourses({ context, state: await readBuilderState(context) }).infeasible, 'BACHELOR_PROJECT_TERM');
});

test('a mandatory course without any free meeting combination is reported as unplaceable', async (t) => {
  const f = builderFixture(t);
  f.addCourse({ semester: 4 });
  const { result } = await run(f);
  assert.equal(result.infeasible, 'MANDATORY_UNPLACEABLE');
});

test('metrics count days, gaps and early starts', () => {
  const metrics = scheduleMetrics([{ day: 'sunday', slot: 1, componentType: 'LECTURE', groupNumber: 1 },
    { day: 'sunday', slot: 4, componentType: 'LAB', groupNumber: 1 }, { day: 'monday', slot: 5, componentType: 'LECTURE', groupNumber: 2 }]);
  assert.equal(metrics.daysOnCampus, 2);
  assert.equal(metrics.gaps, 2);
  assert.equal(metrics.earlyStarts, 1);
  assert.equal(metrics.lateFinishes, 1);
  assert.equal(metrics.lectureGroups, 2);
});

test('a goal that only wants a compact week still fills the allowance before trimming days', async (t) => {
  const { f } = await setup(t);
  const full = (await run(f, { weights: PRESET_GOALS[2].weights })).result.candidates[0];
  const compactOnly = { weights: { compactDays: 5, freeDay: 5, gaps: 5, credits: 0, electiveFit: 0, preferenceMatch: 0, groupCohesion: 0 } };
  const { result } = await run(f, compactOnly);
  const best = result.candidates[0];
  assert.ok(best.metrics.creditHours >= Math.floor(best.metrics.allowed * 0.75) || best.metrics.creditHours === full.metrics.creditHours,
    `compact goal kept only ${best.metrics.creditHours} of ${best.metrics.allowed} h (balanced reached ${full.metrics.creditHours})`);
  const tiny = (await run(f, { ...compactOnly, targetCredits: 2 })).result.candidates[0];
  assert.ok(tiny.metrics.creditHours >= Math.floor(Math.ceil(tiny.metrics.allowed / 2) * 0.75),
    `a target of 2 h left ${tiny.metrics.creditHours} of ${tiny.metrics.allowed} h, full ${full.metrics.creditHours}, courses ${tiny.courses.map((row) => row.creditHours)}`);
});

test('a requested free day is a hard rule: no candidate has a class that day, or the engine says why it is impossible', async (t) => {
  const { f } = await setup(t);
  let possible = 0;
  for (const day of DAYS) {
    const { state, result } = await run(f, { freeDays: [day] });
    if (!result.candidates.length) { assert.equal(result.infeasible, 'FREE_DAY_UNAVAILABLE'); assert.ok(result.detail); continue; }
    possible++;
    for (const candidate of result.candidates) {
      assert.ok(meetingsOf(state, candidate).every((meeting) => meeting.day !== day));
      assert.ok(candidate.metrics.freeDays.includes(day));
    }
  }
  assert.ok(possible > 0, 'some single free day should be possible in the fixture');
  const blocked = (await run(f, { freeDays: DAYS })).result;
  assert.equal(blocked.infeasible, 'FREE_DAY_UNAVAILABLE');
  assert.match(blocked.detail, /mandatory course/);
});
