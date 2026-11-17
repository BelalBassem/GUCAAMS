// #122 shared workflow-status service. Run with the database disabled:
//   node --import ./test/noDatabase.js --test test/workflowStatus.test.js
// Every model read is mocked and every model write is recorded and refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import ScheduleActivity from '../models/scheduleActivityModel.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import MandatoryCourseRemovalRequest from '../models/mandatoryCourseRemovalRequestModel.js';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge, { SETTLEMENT_STATUSES } from '../models/extraHoursChargeModel.js';
import SwapRequest from '../models/swapRequestModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
// Mariam's real settlement rule. Safe here: the module only reads gateway keys inside its
// functions, makes no network call at import, and req90.test.js already imports it.
import { assertChoosable } from '../controllers/extraHoursPaymentService.js';
import {
  ADVISING_STAGES, NORMAL_STAGES, WORKFLOW_STATUSES, BLOCKING_STEPS,
  advisingStage, paymentChoiceOpen, awaitingPaymentChoice, deferredToNextInstallment, ownSwapStatus,
  deriveWorkflowState, loadWorkflowRecords, readWorkflowStates,
} from '../controllers/workflowStatusService.js';

// ---------- fixtures ----------
const TERM = { _id: 'term-winter-2026', name: 'Winter 2026', scheduleSwapEnd: new Date('2026-12-01T00:00:00Z') };
const OLD_TERM = { _id: 'term-summer-2026', name: 'Summer 2026' };
const AS_OF = new Date('2026-11-14T10:00:00Z');
const at = (day, hour = 9) => new Date(`2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`);

const advising = (id = 'adv-1', extra = {}) => ({ _id: id, role: 'advising_student', isActive: true, updatedAt: at(1), ...extra });
const normal = (id = 'nor-1', extra = {}) => ({ _id: id, role: 'normal_student', isActive: true, updatedAt: at(1), ...extra });

const bundle = (overrides = {}) => ({
  assignments: [], draft: null, latestActivity: null, slotChanges: [], removals: [],
  extraHours: [], ownSwaps: [], completedSwaps: [], ...overrides,
});
const derive = (student, overrides = {}, options = {}) =>
  deriveWorkflowState(student, bundle(overrides), { activeTerm: TERM, asOf: AS_OF, ...options });

const draft = (extra = {}) => ({ _id: 'draft-1', student: 'adv-1', status: 'DRAFT', revision: 4, updatedAt: at(5), ...extra });
const activity = (action, scheduleRevision, extra = {}) => ({ draft: 'draft-1', action, scheduleRevision, createdAt: at(5), ...extra });
const slotChange = (id = 'sc-1', extra = {}) => ({ _id: id, student: 'adv-1', status: 'PENDING', componentType: 'TUTORIAL', submittedAt: at(6), updatedAt: at(6), ...extra });
const removal = (id = 'mr-1', extra = {}) => ({ _id: id, student: 'adv-1', status: 'PENDING', createdAt: at(7), updatedAt: at(7), ...extra });
const extraHours = (id = 'eh-1', extra = {}) => ({ _id: id, student: 'adv-1', status: 'PENDING', totalHours: 3, isPaid: false, hoursActivated: false, createdAt: at(8), updatedAt: at(8), ...extra });
const approved = (id = 'eh-2', extra = {}) => extraHours(id, { status: 'APPROVED', decidedAt: at(9), updatedAt: at(9), ...extra });
const charge = (requestId = 'eh-2', extra = {}) => ({ _id: `charge-${requestId}`, request: requestId, settlementOption: null, settlementStatus: 'AWAITING_PAYMENT_CHOICE', attempts: [], updatedAt: at(9), ...extra });

const assignment = (id, term, extra = {}) => ({
  _id: id, student: 'nor-1', academicTerm: term, major: 'major-cs', semesterNumber: 5,
  groupNumber: 3, tutorialNumber: 2, updatedAt: at(2), ...extra,
});
const CURRENT = assignment('ss-current', { _id: TERM._id, name: TERM.name });
const swap = (id, extra = {}) => ({
  _id: id, student: 'nor-1', academicTerm: TERM._id, major: 'major-cs', semesterNumber: 5,
  originalAssignment: { studentSchedule: 'ss-current', groupNumber: 3, tutorialNumber: 2 },
  preferences: [{ groupNumber: 4, tutorialNumber: 1 }], status: 'OPEN', submittedAt: at(10),
  closedAt: null, completion: null, createdAt: at(10), updatedAt: at(10), ...extra,
});

// ---------- mocked models ----------
const MODELS = [AcademicTerm, StudentSchedule, DraftSchedule, ScheduleActivity, SlotChangeRequest,
  MandatoryCourseRemovalRequest, ExtraHoursRequest, ExtraHoursCharge, SwapRequest, ExitExamRequest];
const WRITE_METHODS = ['create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'findByIdAndUpdate',
  'bulkWrite', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findByIdAndDelete', 'replaceOne', 'findOneAndReplace'];

const idText = (value) => (value == null ? value : String(value._id ?? value));
const same = (first, second) => (first == null || second == null ? first == second : idText(first) === idText(second));
const valueAt = (row, path) => path.split('.').reduce((value, key) => value?.[key], row);

// Applies the subset of MongoDB filters the service uses: equality, $in, $ne and $or.
function matches(row, filter = {}) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return condition.some((branch) => matches(row, branch));
    const value = valueAt(row, key);
    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
      if ('$in' in condition) return condition.$in.some((entry) => same(entry, value));
      if ('$ne' in condition) return !same(condition.$ne, value);
    }
    return same(condition, value);
  });
}

const comparable = (value) => (value instanceof Date ? value.getTime() : value);
const sortBy = (spec) => (first, second) => {
  for (const [key, direction] of Object.entries(spec)) {
    const a = comparable(valueAt(first, key));
    const b = comparable(valueAt(second, key));
    if (a < b) return -direction;
    if (a > b) return direction;
  }
  return 0;
};

// An awaitable query that records its chained calls and applies sort().
function fakeQuery(result, log) {
  let rows = result;
  const chain = {
    select(...args) { log.push(['select', ...args]); return chain; },
    populate(...args) { log.push(['populate', ...args]); return chain; },
    lean(...args) { log.push(['lean', ...args]); return chain; },
    session(...args) { log.push(['session', ...args]); return chain; },
    sort(spec) { log.push(['sort', spec]); if (Array.isArray(rows)) rows = [...rows].sort(sortBy(spec)); return chain; },
    then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); },
  };
  return chain;
}

function installModels(t, data = {}) {
  const calls = { reads: [], writes: [] };
  const rowsOf = {
    AcademicTerm: data.terms ?? [], StudentSchedule: data.assignments ?? [], DraftSchedule: data.drafts ?? [],
    ScheduleActivity: data.activities ?? [], SlotChangeRequest: data.slotChanges ?? [],
    MandatoryCourseRemovalRequest: data.removals ?? [], ExtraHoursRequest: data.extraHours ?? [],
    ExtraHoursCharge: data.charges ?? [], SwapRequest: data.swaps ?? [], ExitExamRequest: data.exitExams ?? [],
  };
  for (const model of MODELS) {
    const name = model.modelName;
    t.mock.method(model, 'find', (filter) => {
      const log = [];
      calls.reads.push({ model: name, method: 'find', filter, log });
      return fakeQuery(rowsOf[name].filter((row) => matches(row, filter)), log);
    });
    t.mock.method(model, 'findOne', (filter) => {
      const log = [];
      calls.reads.push({ model: name, method: 'findOne', filter, log });
      return fakeQuery(rowsOf[name].find((row) => matches(row, filter)) ?? null, log);
    });
    for (const method of WRITE_METHODS) {
      t.mock.method(model, method, () => { calls.writes.push(`${name}.${method}`); throw new Error('Writes are forbidden'); });
    }
    t.mock.method(model.prototype, 'save', () => { calls.writes.push(`${name}.save`); throw new Error('Writes are forbidden'); });
  }
  return calls;
}
const readsOf = (calls, model) => calls.reads.filter((read) => read.model === model);

// ---------- 1. Every status and its blocking classification ----------
test('1-5: advising stages NOT_STARTED, DRAFT, REOPENED, READY_FOR_STUDENT_REVIEW and PROCESSED are never blocking', () => {
  const cases = [
    [{}, 'NOT_STARTED'],
    [{ draft: draft() }, 'DRAFT'],
    [{ draft: draft({ revision: 7 }), latestActivity: activity('REOPENED', 7) }, 'REOPENED'],
    [{ draft: draft({ status: 'READY_FOR_STUDENT_REVIEW' }) }, 'READY_FOR_STUDENT_REVIEW'],
    [{ draft: draft({ status: 'PROCESSED' }), latestActivity: activity('PROCESSED', 4) }, 'PROCESSED'],
  ];
  for (const [records, stage] of cases) {
    const state = derive(advising(), records);
    assert.deepEqual(state.workflowStatuses, [stage], stage);
    assert.deepEqual(state.blockingSteps, [], stage);
  }
});

test('6-8: a pending slot change gives CHANGE_REQUEST_PENDING; pending removal or extra hours give PENDING_APPROVAL; both are blocking', () => {
  const ready = { draft: draft({ status: 'READY_FOR_STUDENT_REVIEW' }) };
  let state = derive(advising(), { ...ready, slotChanges: [slotChange()] });
  assert.deepEqual(state.workflowStatuses, ['READY_FOR_STUDENT_REVIEW', 'CHANGE_REQUEST_PENDING']);
  assert.deepEqual(state.blockingSteps, ['CHANGE_REQUEST_PENDING']);

  state = derive(advising(), { draft: draft(), removals: [removal()] });
  assert.deepEqual(state.workflowStatuses, ['DRAFT', 'PENDING_APPROVAL']);
  assert.deepEqual(state.blockingSteps, ['PENDING_APPROVAL']);

  state = derive(advising(), { draft: draft(), extraHours: [{ request: extraHours(), charge: null }] });
  assert.deepEqual(state.workflowStatuses, ['DRAFT', 'PENDING_APPROVAL']);
  assert.deepEqual(state.blockingSteps, ['PENDING_APPROVAL']);
});

test('9-10: an approved unsettled request gives blocking AWAITING_PAYMENT_CHOICE; a confirmed deferral gives informational DEFERRED_TO_NEXT_INSTALLMENT', () => {
  let state = derive(advising(), { draft: draft(), extraHours: [{ request: approved(), charge: null }] });
  assert.deepEqual(state.workflowStatuses, ['DRAFT', 'AWAITING_PAYMENT_CHOICE']);
  assert.deepEqual(state.blockingSteps, ['AWAITING_PAYMENT_CHOICE']);

  const deferral = { request: approved('eh-2', { hoursActivated: true }),
    charge: charge('eh-2', { settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT' }) };
  state = derive(advising(), { draft: draft(), extraHours: [deferral] });
  assert.deepEqual(state.workflowStatuses, ['DRAFT', 'DEFERRED_TO_NEXT_INSTALLMENT']);
  assert.deepEqual(state.blockingSteps, []);
});

test('11-12: normal students are SCHEDULE_ASSIGNED or NO_SCHEDULE_YET from the active-term assignment, never blocking', () => {
  let state = derive(normal(), { assignments: [CURRENT] });
  assert.deepEqual(state.workflowStatuses, ['SCHEDULE_ASSIGNED']);
  assert.deepEqual(state.blockingSteps, []);
  state = derive(normal());
  assert.deepEqual(state.workflowStatuses, ['NO_SCHEDULE_YET']);
  assert.deepEqual(state.blockingSteps, []);
});

test('13-16: the own request gives SWAP_REQUEST_OPEN, SWAP_COMPLETED, SWAP_WITHDRAWN or SWAP_EXPIRED, never blocking', () => {
  const cases = [
    [swap('sw-1'), 'SWAP_REQUEST_OPEN'],
    [swap('sw-1', { status: 'COMPLETED', closedAt: at(11), completion: { completedBy: 'nor-2', requesterNewAssignment: { groupNumber: 4, tutorialNumber: 1 } } }), 'SWAP_COMPLETED'],
    [swap('sw-1', { status: 'WITHDRAWN', closedAt: at(11) }), 'SWAP_WITHDRAWN'],
    [swap('sw-1', { status: 'EXPIRED', closedAt: at(11), closeReason: 'ASSIGNMENT_CHANGED' }), 'SWAP_EXPIRED'],
  ];
  for (const [request, status] of cases) {
    const state = derive(normal(), { assignments: [CURRENT], ownSwaps: [request] });
    assert.deepEqual(state.workflowStatuses, ['SCHEDULE_ASSIGNED', status], status);
    assert.deepEqual(state.blockingSteps, [], status);
  }
});

test('17: validated readiness and schedule-validation blockers extend the shared status vocabulary', () => {
  assert.deepEqual([...WORKFLOW_STATUSES].sort(), [
    'AWAITING_PAYMENT_CHOICE', 'CHANGE_REQUEST_PENDING', 'DEFERRED_TO_NEXT_INSTALLMENT', 'DRAFT', 'NOT_STARTED',
    'NO_SCHEDULE_YET', 'PENDING_APPROVAL', 'PROCESSED', 'READY_FOR_STUDENT_REVIEW', 'READY_TO_PROCESS', 'REOPENED', 'SCHEDULE_ASSIGNED',
    'SWAP_COMPLETED', 'SWAP_EXPIRED', 'SWAP_REQUEST_OPEN', 'SWAP_WITHDRAWN',
  ]);
  assert.equal(WORKFLOW_STATUSES.includes('READY_TO_PROCESS'), true);
  assert.deepEqual([...BLOCKING_STEPS].sort(), ['AWAITING_PAYMENT_CHOICE', 'CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'SCHEDULE_INVALID']);
});

// ---------- 2. Multiple simultaneous statuses and blockers ----------
test('18: every applicable status is shown together, with all three blocking steps and nothing hidden', () => {
  const state = derive(advising(), {
    draft: draft({ status: 'READY_FOR_STUDENT_REVIEW' }),
    slotChanges: [slotChange()], removals: [removal()],
    extraHours: [{ request: extraHours(), charge: null }, { request: approved(), charge: charge() }],
  });
  assert.deepEqual(state.workflowStatuses,
    ['READY_FOR_STUDENT_REVIEW', 'CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE']);
  assert.deepEqual(state.blockingSteps, ['CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE']);
});

test('19: several requests of one type show each status once while every request stays in the records', async (t) => {
  const student = advising();
  installModels(t, {
    drafts: [draft({ academicTerm: TERM._id })],
    slotChanges: [slotChange('sc-1', { academicTerm: TERM._id }), slotChange('sc-2', { academicTerm: TERM._id, componentType: 'LAB' })],
    removals: [removal('mr-1', { academicTerm: TERM._id }), removal('mr-2', { academicTerm: TERM._id })],
    extraHours: [extraHours('eh-1', { academicTerm: TERM._id })],
  });
  const records = await loadWorkflowRecords([student], TERM);
  const own = records.get('adv-1');
  assert.deepEqual(own.slotChanges.map((row) => row._id), ['sc-1', 'sc-2']);
  assert.deepEqual(own.removals.map((row) => row._id), ['mr-1', 'mr-2']);
  const state = deriveWorkflowState(student, own, { activeTerm: TERM, asOf: AS_OF });
  assert.deepEqual(state.workflowStatuses, ['DRAFT', 'CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL']);
});

test('20: every combination has exactly one stage, and blocking steps are exactly the blocking statuses present', () => {
  const stages = [
    {}, { draft: draft() }, { draft: draft({ revision: 7 }), latestActivity: activity('REOPENED', 7) },
    { draft: draft({ status: 'READY_FOR_STUDENT_REVIEW' }) }, { draft: draft({ status: 'PROCESSED' }) },
  ];
  const sources = [
    { slotChanges: [slotChange()] }, { removals: [removal()] },
    { extraHours: [{ request: approved(), charge: null }] },
    { extraHours: [{ request: approved('eh-3', { hoursActivated: true }), charge: charge('eh-3', { settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT' }) }] },
  ];
  for (const stage of stages) {
    for (let mask = 0; mask < 2 ** sources.length; mask += 1) {
      const records = { ...stage, extraHours: [] };
      sources.forEach((source, index) => {
        if (!(mask & (1 << index))) return;
        for (const [key, rows] of Object.entries(source)) records[key] = [...(records[key] ?? []), ...rows];
      });
      const state = derive(advising(), records);
      assert.equal(state.workflowStatuses.filter((status) => ADVISING_STAGES.includes(status)).length, 1, JSON.stringify(state));
      assert.deepEqual(state.blockingSteps, state.workflowStatuses.filter((status) => BLOCKING_STEPS.includes(status)));
      assert.equal(state.blockingSteps.some((status) => ADVISING_STAGES.includes(status) || status === 'DEFERRED_TO_NEXT_INSTALLMENT'), false);
    }
  }
  for (const own of [null, swap('sw-1'), swap('sw-1', { status: 'WITHDRAWN', closedAt: at(11) })]) {
    for (const assignments of [[], [CURRENT]]) {
      const state = derive(normal(), { assignments, ownSwaps: own ? [own] : [] });
      assert.equal(state.workflowStatuses.filter((status) => NORMAL_STAGES.includes(status)).length, 1);
      assert.deepEqual(state.blockingSteps, []);
    }
  }
});

// ---------- 3. Current term versus latest recorded assignment ----------
test('21: an assignment only in an older term is NO_SCHEDULE_YET now, with the older one reported separately', () => {
  const older = assignment('ss-old', { _id: OLD_TERM._id, name: OLD_TERM.name }, { semesterNumber: 4 });
  const state = derive(normal(), { assignments: [older] });
  assert.deepEqual(state.workflowStatuses, ['NO_SCHEDULE_YET']);
  assert.equal(state.currentTermAssignment, null);
  assert.deepEqual(state.latestAssignment, {
    academicTerm: { id: OLD_TERM._id, name: 'Summer 2026' }, semesterNumber: 4, groupNumber: 3, tutorialNumber: 2,
  });
});

test('22: the current-term assignment and the latest recorded assignment are kept apart', () => {
  // Newest update first, as loadWorkflowRecords sorts them; here the older term was updated last.
  const older = assignment('ss-old', { _id: OLD_TERM._id, name: OLD_TERM.name }, { groupNumber: 7, tutorialNumber: 1, updatedAt: at(12) });
  const state = derive(normal(), { assignments: [older, CURRENT] });
  assert.deepEqual(state.workflowStatuses, ['SCHEDULE_ASSIGNED']);
  assert.deepEqual(state.currentTermAssignment, { groupNumber: 3, tutorialNumber: 2 });
  assert.deepEqual(state.latestAssignment.academicTerm, { id: OLD_TERM._id, name: 'Summer 2026' });
  assert.equal(state.latestAssignment.groupNumber, 7);
});

test('23: advising students report no normal-student assignment fields', () => {
  const state = derive(advising(), { assignments: [CURRENT], draft: draft() });
  assert.equal(state.currentTermAssignment, null);
  assert.equal(state.latestAssignment, null);
  assert.deepEqual(state.workflowStatuses, ['DRAFT']);
});

// ---------- 4. No active academic term ----------
test('24: without an active term no stage is claimed for either type; the latest assignment is still reported', () => {
  const older = assignment('ss-old', { _id: OLD_TERM._id, name: OLD_TERM.name });
  const normalState = derive(normal(), { assignments: [older], ownSwaps: [swap('sw-1')] }, { activeTerm: null });
  assert.deepEqual(normalState.workflowStatuses, []);
  assert.deepEqual(normalState.blockingSteps, []);
  assert.equal(normalState.currentTermAssignment, null);
  assert.equal(normalState.latestAssignment.academicTerm.name, 'Summer 2026');

  const advisingState = derive(advising(), { draft: draft(), slotChanges: [slotChange()] }, { activeTerm: null });
  assert.deepEqual(advisingState.workflowStatuses, []);
  assert.deepEqual(advisingState.blockingSteps, []);
});

test('25: without an active term only assignments and term-independent exit exams are read', async (t) => {
  const calls = installModels(t, { assignments: [assignment('ss-old', { _id: OLD_TERM._id, name: OLD_TERM.name })] });
  const records = await loadWorkflowRecords([normal(), advising()], null);
  assert.deepEqual(calls.reads.map((read) => read.model), ['StudentSchedule', 'ExitExamRequest']);
  assert.equal(records.get('nor-1').assignments.length, 1);
  assert.deepEqual(calls.writes, []);
});

// ---------- 5. REOPENED versus DRAFT, legacy records and later cycles ----------
test('26-27: any revision change after reopening (Advisor edit or #69 release) shows DRAFT', () => {
  // Reopened at revision 7, then one edit or one #69 release bumped it to 8.
  assert.equal(advisingStage(draft({ revision: 8 }), activity('REOPENED', 7)), 'DRAFT');
  assert.equal(advisingStage(draft({ revision: 7 }), activity('REOPENED', 7)), 'REOPENED');
});

test('28: a later processing cycle that is reopened again shows REOPENED from its own entry', async (t) => {
  // Cycle 1: processed r2, reopened r3, edits to r5. Cycle 2: processed r6, reopened r7.
  const entries = [
    activity('PROCESSED', 2, { createdAt: at(2) }), activity('REOPENED', 3, { createdAt: at(3) }),
    activity('PROCESSED', 6, { createdAt: at(6) }), activity('REOPENED', 7, { createdAt: at(7) }),
  ];
  installModels(t, { drafts: [draft({ revision: 7, academicTerm: TERM._id })], activities: entries });
  const records = await loadWorkflowRecords([advising()], TERM);
  assert.equal(records.get('adv-1').latestActivity.scheduleRevision, 7);
  assert.deepEqual(deriveWorkflowState(advising(), records.get('adv-1'), { activeTerm: TERM }).workflowStatuses, ['REOPENED']);
  // An entry of the first cycle never makes the second cycle look reopened.
  assert.equal(advisingStage(draft({ revision: 3 }), activity('REOPENED', 7)), 'DRAFT');
});

test('29-31: legacy and inconsistent drafts fall back to DRAFT', () => {
  assert.equal(advisingStage({ _id: 'draft-1' }, null), 'DRAFT'); // no status, revision or history
  assert.equal(advisingStage({ _id: 'draft-1' }, activity('REOPENED', 1)), 'DRAFT'); // absent revision is 0
  assert.equal(advisingStage(draft({ revision: 4 }), activity('PROCESSED', 4)), 'DRAFT'); // status says DRAFT
  assert.equal(advisingStage(draft({ revision: 4 }), null), 'DRAFT'); // no activity at all
});

test('32: the loader takes the highest-revision entry of each draft, breaks ties by newest time, and never mixes drafts', async (t) => {
  const calls = installModels(t, {
    drafts: [draft({ academicTerm: TERM._id, revision: 7 }), draft({ _id: 'draft-2', student: 'adv-2', academicTerm: TERM._id, revision: 9 })],
    activities: [
      activity('REOPENED', 7, { createdAt: at(7) }), activity('PROCESSED', 2, { createdAt: at(12) }),
      activity('REOPENED', 9, { draft: 'draft-2', createdAt: at(9) }), activity('PROCESSED', 6, { createdAt: at(6) }),
    ],
  });
  const records = await loadWorkflowRecords([advising(), advising('adv-2')], TERM);
  assert.deepEqual(readsOf(calls, 'ScheduleActivity')[0].log.find(([name]) => name === 'sort')[1], { scheduleRevision: -1, createdAt: -1 });
  assert.equal(records.get('adv-1').latestActivity.scheduleRevision, 7);
  assert.equal(records.get('adv-2').latestActivity.draft, 'draft-2');
  assert.equal(records.get('adv-2').latestActivity.scheduleRevision, 9);
});

test('32b: tied revisions (not produced by the current writers) resolve to the newest entry', async (t) => {
  installModels(t, {
    drafts: [draft({ academicTerm: TERM._id, revision: 5 })],
    activities: [activity('PROCESSED', 5, { createdAt: at(3) }), activity('REOPENED', 5, { createdAt: at(4) })],
  });
  const records = await loadWorkflowRecords([advising()], TERM);
  assert.equal(records.get('adv-1').latestActivity.action, 'REOPENED');
  assert.deepEqual(deriveWorkflowState(advising(), records.get('adv-1'), { activeTerm: TERM }).workflowStatuses, ['REOPENED']);
});

// ---------- 6. Swaps: both participants, stale requests, no writes ----------
const completed = swap('sw-done', {
  status: 'COMPLETED', closedAt: at(11),
  completion: { completedBy: 'nor-2', requesterNewAssignment: { groupNumber: 4, tutorialNumber: 1 } },
});
const completerAssignment = assignment('ss-2', { _id: TERM._id, name: TERM.name }, { student: 'nor-2', groupNumber: 3, tutorialNumber: 2 });

test('33: one completed request gives SWAP_COMPLETED to both its requester and its completer', () => {
  assert.deepEqual(derive(normal(), { assignments: [CURRENT], ownSwaps: [completed] }).workflowStatuses,
    ['SCHEDULE_ASSIGNED', 'SWAP_COMPLETED']);
  assert.deepEqual(derive(normal('nor-2'), { assignments: [completerAssignment], completedSwaps: [completed] }).workflowStatuses,
    ['SCHEDULE_ASSIGNED', 'SWAP_COMPLETED']);
});

test('34: the completer whose own request #37 stored as EXPIRED shows SWAP_EXPIRED and SWAP_COMPLETED, both from real records', () => {
  const ownExpired = swap('sw-own', { student: 'nor-2', status: 'EXPIRED', closedAt: at(11), closeReason: 'ASSIGNMENT_CHANGED' });
  const state = derive(normal('nor-2'), { assignments: [completerAssignment], ownSwaps: [ownExpired], completedSwaps: [completed] });
  assert.deepEqual(state.workflowStatuses, ['SCHEDULE_ASSIGNED', 'SWAP_COMPLETED', 'SWAP_EXPIRED']);
});

test('35: completing someone else\'s request never invents SWAP_EXPIRED', () => {
  const state = derive(normal('nor-2'), { assignments: [completerAssignment], completedSwaps: [completed] });
  assert.equal(state.workflowStatuses.includes('SWAP_EXPIRED'), false);
});

test('36: stale OPEN requests read as SWAP_EXPIRED without any write', async (t) => {
  // Window closed, assignment changed, and a legacy preference without a tutorial.
  assert.equal(ownSwapStatus(swap('sw-1'), { activeTerm: TERM, liveAssignment: CURRENT, asOf: TERM.scheduleSwapEnd }), 'SWAP_EXPIRED');
  assert.equal(ownSwapStatus(swap('sw-1'), { activeTerm: TERM, liveAssignment: { ...CURRENT, tutorialNumber: 9 }, asOf: AS_OF }), 'SWAP_EXPIRED');
  assert.equal(ownSwapStatus(swap('sw-1', { preferences: [{ groupNumber: 4, tutorialNumber: null }] }),
    { activeTerm: TERM, liveAssignment: CURRENT, asOf: AS_OF }), 'SWAP_EXPIRED');
  assert.equal(ownSwapStatus(swap('sw-1'), { activeTerm: TERM, liveAssignment: CURRENT, asOf: AS_OF }), 'SWAP_REQUEST_OPEN');

  const open = swap('sw-1');
  const changedAssignment = { ...CURRENT, tutorialNumber: 9 };
  const calls = installModels(t, { terms: [{ ...TERM, isActive: true, isArchived: false }], assignments: [changedAssignment], swaps: [open] });
  const { states } = await readWorkflowStates([normal()], { asOf: AS_OF });
  assert.deepEqual(states.get('nor-1').workflowStatuses, ['SCHEDULE_ASSIGNED', 'SWAP_EXPIRED']);
  assert.deepEqual(calls.writes, []);
  assert.equal(open.status, 'OPEN'); // the record itself is untouched
});

test('37: only the student\'s latest own request counts', () => {
  const withdrawn = swap('sw-old', { status: 'WITHDRAWN', closedAt: at(9), submittedAt: at(8), createdAt: at(8) });
  const state = derive(normal(), { assignments: [CURRENT], ownSwaps: [withdrawn, swap('sw-new', { submittedAt: at(12), createdAt: at(12) })] });
  assert.deepEqual(state.workflowStatuses, ['SCHEDULE_ASSIGNED', 'SWAP_REQUEST_OPEN']);
});

test('38: the swap query is term-scoped, matches requester or completer, and files a completed request under both students', async (t) => {
  const otherTerm = swap('sw-old-term', { academicTerm: OLD_TERM._id, status: 'WITHDRAWN', closedAt: at(3) });
  const calls = installModels(t, { swaps: [completed, otherTerm] });
  const records = await loadWorkflowRecords([normal(), normal('nor-2')], TERM);
  const { filter } = readsOf(calls, 'SwapRequest')[0];
  assert.equal(filter.academicTerm, TERM._id);
  assert.deepEqual(filter.$or.map((branch) => Object.keys(branch)[0]), ['student', 'completion.completedBy']);
  assert.deepEqual(records.get('nor-1').ownSwaps.map((row) => row._id), ['sw-done']);
  assert.deepEqual(records.get('nor-2').completedSwaps.map((row) => row._id), ['sw-done']);
  assert.deepEqual(records.get('nor-2').ownSwaps, []);
});

// ---------- 7. Payment states and Mariam's settlement rules ----------
test('39-46: payment states follow the settlement record', () => {
  const awaiting = (requestExtra, chargeExtra) => awaitingPaymentChoice({ request: approved('eh-2', requestExtra), charge: chargeExtra === null ? null : charge('eh-2', chargeExtra) });
  assert.equal(awaiting({}, { settlementStatus: 'AWAITING_PAYMENT_CHOICE' }), true); // 39
  assert.equal(awaiting({}, { settlementStatus: 'FAILED', settlementOption: 'PAY_NOW' }), true); // 40
  assert.equal(awaiting({}, { settlementStatus: 'CANCELLED', settlementOption: 'PAY_NOW' }), true); // 41
  assert.equal(awaiting({}, { settlementStatus: 'CANCELLED', settlementOption: 'NEXT_INSTALLMENT' }), false); // 42
  // 43: an open gateway checkout confirms nothing yet (#90 stays Awaiting until confirmed).
  assert.equal(awaiting({}, { settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: 'PAY_NOW',
    attempts: [{ method: 'GATEWAY', status: 'OPEN', startedAt: new Date(AS_OF.getTime() - 60000) }] }), true);
  // 44: wallet payment.
  const paid = { request: approved('eh-2', { isPaid: true, hoursActivated: true }), charge: charge('eh-2', { settlementOption: 'PAY_NOW', settlementStatus: 'PAID' }) };
  assert.equal(awaitingPaymentChoice(paid), false);
  assert.equal(deferredToNextInstallment(paid), false);
  assert.deepEqual(derive(advising(), { draft: draft(), extraHours: [paid] }).workflowStatuses, ['DRAFT']);
  // 45: a deferral record without activated hours is not reported as deferred.
  assert.equal(deferredToNextInstallment({ request: approved('eh-2'), charge: charge('eh-2', { settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT' }) }), false);
  // 46: a legacy paid request with no charge record.
  assert.equal(awaiting({ isPaid: true }, null), false);
  assert.equal(awaiting({}, null), true);
  // Pending and rejected-like requests never await a payment choice.
  assert.equal(awaitingPaymentChoice({ request: extraHours(), charge: null }), false);
});

test('47: paymentChoiceOpen matches Mariam\'s real assertChoosable for every settlement status and option', () => {
  assert.equal(paymentChoiceOpen(null), true);
  assert.doesNotThrow(() => assertChoosable(null, AS_OF));
  for (const settlementStatus of SETTLEMENT_STATUSES) {
    for (const settlementOption of [null, 'PAY_NOW', 'NEXT_INSTALLMENT']) {
      const record = charge('eh-2', { settlementStatus, settlementOption, attempts: [] });
      let choosable = true;
      try { assertChoosable(record, AS_OF); } catch (error) {
        assert.ok(['CHOICE_ALREADY_MADE', 'CHARGE_CANCELLED'].includes(error.code), error.code);
        choosable = false;
      }
      assert.equal(paymentChoiceOpen(record), choosable, `${settlementStatus}/${settlementOption}`);
    }
  }
});

test('48: charges are read only for approved requests and attach to their own request', async (t) => {
  const calls = installModels(t, {
    extraHours: [extraHours('eh-1', { academicTerm: TERM._id }), approved('eh-2', { academicTerm: TERM._id }), approved('eh-3', { academicTerm: TERM._id })],
    charges: [charge('eh-3', { settlementStatus: 'FAILED', settlementOption: 'PAY_NOW' }), charge('eh-other')],
  });
  const records = await loadWorkflowRecords([advising()], TERM);
  assert.deepEqual(readsOf(calls, 'ExtraHoursCharge')[0].filter.request.$in, ['eh-2', 'eh-3']);
  const byRequest = Object.fromEntries(records.get('adv-1').extraHours.map(({ request, charge: row }) => [request._id, row?._id ?? null]));
  assert.deepEqual(byRequest, { 'eh-1': null, 'eh-2': null, 'eh-3': 'charge-eh-3' });
});

// ---------- 8. Inactive students, end to end, timestamps ----------
test('49: inactive students are derived exactly like active ones', () => {
  const records = { draft: draft(), removals: [removal()] };
  assert.deepEqual(derive(advising('adv-1', { isActive: false }), records), derive(advising(), records));
  assert.deepEqual(derive(normal('nor-1', { isActive: false }), { assignments: [CURRENT] }).workflowStatuses, ['SCHEDULE_ASSIGNED']);
});

test('50: readWorkflowStates reads the active term once, derives everyone and writes nothing', async (t) => {
  const calls = installModels(t, {
    terms: [{ ...TERM, isActive: true, isArchived: false }],
    assignments: [CURRENT],
    drafts: [draft({ academicTerm: TERM._id, status: 'READY_FOR_STUDENT_REVIEW' })],
    slotChanges: [slotChange('sc-1', { academicTerm: TERM._id })],
  });
  const students = [advising(), advising('adv-empty', { isActive: false }), normal(), normal('nor-empty')];
  const { activeTerm, records, states } = await readWorkflowStates(students, { asOf: AS_OF });
  assert.equal(readsOf(calls, 'AcademicTerm').length, 1);
  assert.deepEqual(readsOf(calls, 'AcademicTerm')[0].filter, { isActive: true, isArchived: { $ne: true } });
  assert.equal(activeTerm._id, TERM._id);
  assert.equal(records.size, 4);
  assert.deepEqual(states.get('adv-1').workflowStatuses, ['READY_FOR_STUDENT_REVIEW', 'CHANGE_REQUEST_PENDING']);
  assert.deepEqual(states.get('adv-empty').workflowStatuses, ['NOT_STARTED']);
  assert.deepEqual(states.get('nor-1').workflowStatuses, ['SCHEDULE_ASSIGNED']);
  assert.deepEqual(states.get('nor-empty').workflowStatuses, ['NO_SCHEDULE_YET']);
  assert.ok(calls.reads.every((read) => read.log.some(([name]) => name === 'lean')), 'every read is lean');
  assert.deepEqual(calls.writes, []);
});

test('51: updatedAt is the newest record behind the statuses, falling back to the student', () => {
  const state = derive(advising(), { draft: draft({ updatedAt: at(5) }), slotChanges: [slotChange('sc-1', { updatedAt: at(13) })] });
  assert.deepEqual(state.updatedAt, at(13));
  assert.deepEqual(derive(advising('adv-1', { updatedAt: at(3) })).updatedAt, at(3));
  assert.deepEqual(derive(advising(), { draft: draft({ updatedAt: at(5) }), latestActivity: activity('REOPENED', 4, { createdAt: at(11) }) }).updatedAt, at(11));
});
