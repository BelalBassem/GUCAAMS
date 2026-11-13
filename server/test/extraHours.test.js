import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import Extra from '../models/extraHoursRequestModel.js';
import Draft from '../models/draftScheduleModel.js';
import User from '../models/userModel.js';
import Offering from '../models/courseOfferingModel.js';
import Term from '../models/termModel.js';
import { builderFixture, id, idOf } from './advisingBuilderFixture.js';
import { extraHoursOptions, getExtraHoursOptions, quoteExtraHours, createExtraHoursRequest, decideExtraHoursRequest,
  listDraftExtraHoursRequests, listExtraHoursRequests, getExtraHoursRequest } from '../controllers/extraHoursRequestController.js';
import { getBuilder, readBuilderContext, readBuilderState, availableSlots, saveCourseSlots, validateBuilder } from '../controllers/advisingScheduleService.js';
import draftRoutes from '../routes/draftScheduleRoutes.js';
import extraRoutes from '../routes/extraHoursRequestRoutes.js';

async function call(handler, req) {
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({ params: {}, query: {}, ...req }, response, (error) => { throw error; }); return response;
}
function refreshReferences(f) {
  for (const [key, model] of [['student', User], ['advisor', User], ['coordinator', User], ['draft', Draft], ['term', Term]]) {
    f[key] = f.store.get(model).find((row) => idOf(row) === idOf(f[key]));
  }
}
const create = async (f, courses, more = {}) => {
  try { return await call(createExtraHoursRequest, { user: f.advisor, params: { draftId: f.draft._id }, body: { courses, ...more } }); }
  finally { refreshReferences(f); }
};
const decide = async (f, request, status = 'APPROVED', note = 'Reviewed.') => {
  try { return await call(decideExtraHoursRequest(status), { user: f.coordinator, params: { id: request.id }, body: { note } }); }
  finally { refreshReferences(f); }
};
const line = (course, hours = 2) => ({ courseId: course._id, hours });

test('form options hide a course after its first saved meeting and restore it after the last removal', async (t) => {
  const f = builderFixture(t); const selected = f.addCourse(); const other = f.addCourse();
  f.addMeeting(selected.offering);
  const options = async () => (await call(getExtraHoursOptions, { user: f.advisor, params: { draftId: f.draft._id } })).body.courses;
  assert.deepEqual((await options()).map((course) => course.courseId), [selected.course._id, other.course._id]);
  const context = await readBuilderContext(f.draft._id, f.advisor); const state = await readBuilderState(context);
  const slotIds = availableSlots(context, state, selected.offering._id).slots.map((slot) => slot.slotId);
  await saveCourseSlots(f.draft._id, f.advisor, selected.offering._id, slotIds, 0);
  assert.deepEqual((await options()).map((course) => course.courseId), [other.course._id]);
  await saveCourseSlots(f.draft._id, f.advisor, selected.offering._id, [], 1);
  assert.deepEqual((await options()).map((course) => course.courseId), [selected.course._id, other.course._id]);
  f.store.get(Offering).find((row) => row._id === selected.offering._id).publicationStatus = 'draft';
  assert.deepEqual((await options()).map((course) => course.courseId), [other.course._id], 'removal does not bypass eligibility');
});

test('legacy selections are hidden from the form without invalidating pending request review or approval', async (t) => {
  const f = builderFixture(t); const course = f.addCourse(); const backlog = f.addCourse({ semester: 4 });
  const request = (await create(f, [line(course.course)])).body.request;
  f.draft.nonMandatoryOfferingIds = [course.offering._id];
  f.draft.mandatoryOfferingIds = [backlog.offering._id];
  const options = await call(getExtraHoursOptions, { user: f.advisor, params: { draftId: f.draft._id } });
  assert.deepEqual(options.body.courses, []);
  const detail = await call(getExtraHoursRequest, { user: f.coordinator, params: { id: request.id } });
  assert.equal(detail.body.request.canApprove, true);
  assert.equal((await call(listDraftExtraHoursRequests, { user: f.advisor, params: { draftId: f.draft._id } })).body.requests.length, 1);
  assert.equal((await decide(f, request)).body.request.status, 'APPROVED');
});

test('partial extra hours are priced per course, persisted and unpaid without modifying the draft', async (t) => {
  const f = builderFixture(t); const repeated = f.addCourse({ semester: 4 }); f.record(repeated.course, 'F');
  const fresh = f.addCourse({ hours: [2, 2, 0] });
  const before = structuredClone(f.draft);
  const result = await create(f, [line(repeated.course, 1), line(fresh.course, 2)], { note: 'One repeated hour and two new hours.' });
  assert.equal(result.statusCode, 201); const request = result.body.request;
  assert.equal(request.status, 'PENDING'); assert.equal(request.isPaid, false); assert.equal(request.totalHours, 3);
  assert.equal(request.totalCost, 2600); assert.deepEqual(request.courses.map((row) => [row.repeated, row.pricePerHour, row.subtotal]), [[true, 1000, 1000], [false, 800, 1600]]);
  assert.equal(String(request.draftId), f.draft._id); assert.equal(String(request.advisor.id), f.advisor._id);
  assert.equal(String(request.student.id), f.student._id); assert.equal(String(request.academicTerm.id), f.term._id);
  assert.deepEqual(f.draft, before); assert.deepEqual(f.writes, ['ExtraHoursRequest']);
  assert.equal((await call(listDraftExtraHoursRequests, { user: f.advisor, params: { draftId: f.draft._id } })).body.requests.length, 1);
  assert.equal((await create(f, [line(fresh.course)])).statusCode, 409);
  const approved = await decide(f, request); assert.equal(approved.body.request.status, 'APPROVED'); assert.equal(approved.body.request.isPaid, false);
  const builder = await getBuilder(f.draft._id, f.advisor);
  assert.equal(builder.creditHours.allowed, 30); assert.equal(builder.creditHours.extra, 0); assert.equal(builder.creditHours.unpaidExtra, 3);
  assert.deepEqual(f.draft, before); assert.deepEqual(f.writes, ['ExtraHoursRequest', 'ExtraHoursRequest']);
});

test('deferred (activated but unpaid) extra hours count as usable, like paid ones (Mariam #92)', async (t) => {
  const f = builderFixture(t); const course = f.addCourse({ hours: [2, 2, 0] });
  const request = (await create(f, [line(course.course, 2)])).body.request; await decide(f, request);
  assert.equal((await getBuilder(f.draft._id, f.advisor)).creditHours.extra, 0);
  Object.assign(f.store.get(Extra)[0], { hoursActivated: true, hoursActivatedAt: new Date() });
  const builder = await getBuilder(f.draft._id, f.advisor);
  assert.equal(builder.creditHours.extra, 2); assert.equal(builder.creditHours.unpaidExtra, 0);
  assert.equal(f.store.get(Extra)[0].isPaid, false, 'a deferral is not a payment');
  f.store.get(Extra)[0].hoursActivated = false;
  assert.equal((await getBuilder(f.draft._id, f.advisor)).creditHours.extra, 0, 'revoking activation removes the hours (#102)');
});

test('probation boundary, semester limits, graduation default and trusted graduation flag govern requests', async (t) => {
  const f = builderFixture(t); const course = f.addCourse();
  assert.equal(User.schema.path('graduatingWithinOneYear').defaultValue, false);
  assert.equal((await extraHoursOptions(f.draft._id, f.advisor)).public.maximumIncrease, 3);
  f.student.gpa = 3.699; assert.equal((await create(f, [line(course.course, 4)])).statusCode, 409);
  f.student.graduatingWithinOneYear = true;
  assert.equal((await quoteExtraHours(f.draft._id, f.advisor, { courses: [line(course.course, 4)] })).totalHours, 4);
  f.student.gpa = 3.7;
  assert.equal((await create(f, [line(course.course, 1)])).body.code, 'PROBATION_NOT_ALLOWED');
  f.student.gpa = 2; f.draft.semesterNumber = 3;
  assert.equal((await extraHoursOptions(f.draft._id, f.advisor)).public.maximumIncrease, 0);
  f.draft.semesterNumber = 1;
  assert.equal((await extraHoursOptions(f.draft._id, f.advisor)).public.standardAllowance, null);
  f.draft.semesterNumber = 13; f.student.currentSemester = 13;
  const late = f.addCourse({ semester: 13 });
  assert.equal((await extraHoursOptions(f.draft._id, f.advisor)).public.maximumIncrease, 10);
  f.student.graduatingWithinOneYear = false;
  assert.equal((await create(f, [line(late.course, 4)])).statusCode, 409);
});

test('approved paid and unpaid requests share cumulative caps and cannot fund the same course twice beyond its hours', async (t) => {
  const f = builderFixture(t); const course = f.addCourse({ hours: [2, 0, 0] }); const other = f.addCourse();
  const request = (await create(f, [line(course.course, 2)])).body.request; await decide(f, request);
  assert.equal((await create(f, [line(course.course, 1)])).body.code, 'EXTRA_HOURS_LIMIT');
  assert.equal((await create(f, [line(other.course, 2)])).body.code, 'EXTRA_HOURS_LIMIT');
  f.store.get(Extra)[0].isPaid = true;
  const last = (await create(f, [line(other.course, 1)])).body.request; await decide(f, last);
  assert.equal((await extraHoursOptions(f.draft._id, f.advisor)).public.remainingRequestableHours, 0);
  assert.equal((await create(f, [line(other.course, 1)])).statusCode, 409);
});

test('creation and approval fail closed for unpublished, passed, unmet-prerequisite and archived courses', async (t) => {
  const f = builderFixture(t); const course = f.addCourse();
  const hidden = f.addCourse({ published: false });
  const pre = f.addCourse({ semester: 4 }); const dependent = f.addCourse({ prerequisites: [pre.course._id] });
  const passed = f.addCourse(); f.record(passed.course, 'D');
  for (const invalid of [hidden, dependent, passed]) assert.equal((await create(f, [line(invalid.course, 1)])).body.code, 'COURSE_INELIGIBLE');
  const request = (await create(f, [line(course.course)])).body.request;
  f.student.gpa = 3.7;
  assert.equal((await decide(f, request)).body.code, 'PROBATION_NOT_ALLOWED');
  f.student.gpa = 2; f.store.get(Offering).find((row) => idOf(row) === course.offering._id).publicationStatus = 'draft';
  assert.equal((await decide(f, request)).body.code, 'COURSE_INELIGIBLE');
  f.store.get(Offering).find((row) => idOf(row) === course.offering._id).publicationStatus = 'published'; f.term.isArchived = true;
  assert.equal((await decide(f, request)).statusCode, 409);
  assert.equal((await decide(f, request, 'REJECTED')).body.request.status, 'REJECTED', 'historical rejection remains possible');
});

test('quote changes and cumulative/graduation changes are rechecked under decision locks', async (t) => {
  const f = builderFixture(t); const course = f.addCourse(); f.student.graduatingWithinOneYear = true;
  const request = (await create(f, [line(course.course, 4)])).body.request;
  f.student.graduatingWithinOneYear = false;
  assert.equal((await decide(f, request)).statusCode, 409);
  f.student.graduatingWithinOneYear = true; f.record(course.course, 'F');
  assert.equal((await decide(f, request)).body.code, 'QUOTE_CHANGED');
  assert.equal(f.store.get(Extra)[0].status, 'PENDING');
  const detail = (await call(getExtraHoursRequest, { user: f.coordinator, params: { id: request.id } })).body.request;
  assert.equal(detail.canApprove, false); assert.ok(detail.approvalIssue);
});

test('concurrent submissions and decisions have one winner; a failed write rolls back and rejection permits resubmission', async (t) => {
  const f = builderFixture(t); const course = f.addCourse();
  const results = await Promise.all([create(f, [line(course.course)]), create(f, [line(course.course)])]);
  assert.deepEqual(results.map((row) => row.statusCode).sort(), [201, 409]); assert.equal(f.store.get(Extra).length, 1);
  const request = results.find((row) => row.statusCode === 201).body.request;
  f.failModel = 'ExtraHoursRequest'; await assert.rejects(decide(f, request), /Simulated write failure/);
  assert.equal(f.store.get(Extra)[0].status, 'PENDING'); f.failModel = null;
  const decisions = await Promise.all([decide(f, request, 'REJECTED'), decide(f, request)]);
  assert.deepEqual(decisions.map((row) => row.statusCode).sort(), [200, 409]);
  assert.equal((await create(f, [line(course.course)])).statusCode, 201);
  const index = Extra.schema.indexes().find(([, options]) => options.unique);
  assert.deepEqual(index[0], { student: 1, academicTerm: 1 }); assert.deepEqual(index[1].partialFilterExpression, { status: 'PENDING' });
});

test('untrusted identity, payment, prices and graduation flags and malformed hours/notes are rejected', async (t) => {
  const f = builderFixture(t); const course = f.addCourse();
  for (const field of ['student', 'advisor', 'academicTerm', 'isPaid', 'paymentReference', 'paidAt', 'graduatingWithinOneYear', 'totalCost']) {
    assert.equal((await create(f, [line(course.course)], { [field]: true })).statusCode, 400, field);
  }
  for (const courses of [[], [line(course.course, 0)], [line(course.course, 1.5)], [line(course.course), line(course.course)], [{ ...line(course.course), pricePerHour: 1 }]]) {
    assert.equal((await create(f, courses)).statusCode, 400);
  }
  const request = (await create(f, [line(course.course)])).body.request;
  for (const note of ['', ' ', 'x'.repeat(1001)]) assert.equal((await decide(f, request, 'APPROVED', note)).statusCode, 400);
  assert.equal((await call(decideExtraHoursRequest('APPROVED'), { user: f.coordinator, params: { id: request.id }, body: { note: 'Okay', isPaid: true } })).statusCode, 400);
  assert.equal((await decide(f, request, 'REJECTED', 'x')).statusCode, 200);
});

test('approved paid funding is course-specific during slot saves, sharing validation and last-meeting removal', async (t) => {
  const f = builderFixture(t);
  const base = f.addCourse({ hours: [28, 0, 0] }); const funded = f.addCourse({ hours: [4, 0, 0] }); const unrelated = f.addCourse({ hours: [4, 0, 0] });
  f.draft.nonMandatoryOfferingIds = [base.offering._id];
  const request = (await create(f, [line(funded.course, 2)])).body.request; await decide(f, request);
  // A trusted future payment write is simulated only in this in-memory fixture.
  f.store.get(Extra)[0].isPaid = true;
  for (const [entry, day] of [[funded, 'monday'], [unrelated, 'tuesday']]) f.addMeeting(entry.offering, { day });
  const slots = async (entry) => { const context = await readBuilderContext(f.draft._id, f.advisor); const state = await readBuilderState(context); return availableSlots(context, state, entry.offering._id).slots.map((row) => row.slotId); };
  const save = async (entry, chosen) => saveCourseSlots(f.draft._id, f.advisor, entry.offering._id, chosen, f.store.get(Draft)[0].revision ?? 0);
  await assert.rejects(save(unrelated, await slots(unrelated)), (error) => error.code === 'EXTRA_HOURS_COURSE_MISMATCH');
  const fundedSlots = await slots(funded); const saved = await save(funded, fundedSlots);
  assert.equal(saved.creditHours.selected, 32); assert.equal(saved.creditHours.allowed, 32); assert.equal(saved.creditHours.fundedSelected, 2);
  await save(funded, []);
  assert.equal((await getBuilder(f.draft._id, f.advisor)).creditHours.selected, 28);
  await assert.rejects(save(unrelated, await slots(unrelated)), (error) => error.code === 'EXTRA_HOURS_COURSE_MISMATCH');
  assert.equal(f.store.get(Extra)[0].isPaid, true, 'cleanup preserves financial history');
  const context = await readBuilderContext(f.draft._id, f.advisor); const state = await readBuilderState(context);
  const hypothetical = { ...context, draft: { ...context.draft, nonMandatoryOfferingIds: [base.offering._id, unrelated.offering._id] } };
  assert.ok(validateBuilder(hypothetical, state).issues.some((issue) => issue.code === 'EXTRA_HOURS_COURSE_MISMATCH'));
});

test('live route authentication, assignment, role restrictions and scoped history prevent cross-student access', async (t) => {
  const f = builderFixture(t); const course = f.addCourse(); process.env.JWT_SECRET = 'extra-hours-test-only';
  t.after(() => { delete process.env.JWT_SECRET; });
  const invoke = (router, actor, method, url, body = {}, anonymous = false) => new Promise((resolve, reject) => {
    const token = jwt.sign({ sub: actor._id, ver: actor.tokenVersion ?? 0 }, process.env.JWT_SECRET);
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; resolve(this); return this; } };
    router.handle({ method, url, query: {}, body, get: () => anonymous ? '' : `Bearer ${token}` }, res, reject);
  });
  const path = `/${f.draft._id}/extra-hours-requests`; const body = { courses: [line(course.course)] };
  assert.equal((await invoke(draftRoutes, f.coordinator, 'POST', path, body)).statusCode, 403);
  assert.equal((await invoke(draftRoutes, f.student, 'GET', path)).statusCode, 403);
  assert.equal((await invoke(draftRoutes, f.advisor, 'GET', path, {}, true)).statusCode, 401);
  const other = { ...f.advisor, _id: id(99) }; f.store.get(User).push(other);
  assert.equal((await invoke(draftRoutes, other, 'POST', path, body)).statusCode, 403);
  const request = (await invoke(draftRoutes, f.advisor, 'POST', path, body)).body.request;
  assert.equal((await invoke(extraRoutes, f.advisor, 'GET', '/')).statusCode, 403);
  assert.equal((await invoke(extraRoutes, other, 'GET', `/${request.id}`)).statusCode, 403);
  assert.equal((await invoke(extraRoutes, f.advisor, 'POST', `/${request.id}/approve`, { note: 'Okay' })).statusCode, 403);
  assert.equal((await invoke(extraRoutes, f.coordinator, 'GET', `/${request.id}`)).statusCode, 200);
  assert.equal((await invoke(draftRoutes, f.coordinator, 'GET', path)).body.requests.length, 1);
  f.student.assignedAdvisor = other._id;
  assert.equal((await invoke(draftRoutes, f.advisor, 'GET', path)).statusCode, 403);
  assert.equal((await invoke(draftRoutes, other, 'GET', path)).body.requests.length, 1);
  f.store.get(Extra).push({ ...f.store.get(Extra)[0], _id: id(998), draft: id(888), academicTerm: id(777), student: id(666) });
  assert.equal((await call(listDraftExtraHoursRequests, { user: other, params: { draftId: f.draft._id } })).body.requests.length, 1);
  const queue = (await call(listExtraHoursRequests, { user: f.coordinator, query: { status: 'PENDING', page: 2, limit: 1 } })).body;
  assert.equal(queue.total, 2); assert.equal(queue.requests.length, 1); assert.equal(queue.page, 2);
});
