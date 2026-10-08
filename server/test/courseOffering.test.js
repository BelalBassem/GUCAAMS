import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import CourseOffering, { INSTRUCTOR_TYPES } from '../models/courseOfferingModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import Schedule from '../models/scheduleModel.js';
import User, { ROLES } from '../models/userModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import { registerOfferingReferenceModels } from '../config/offeringReferences.js';
import {
  createCourseOffering, listCourseOfferings, getCourseOffering,
  updateCourseOffering, deleteCourseOffering, serializeOffering,
} from '../controllers/courseOfferingController.js';
import { setOfferingPublication } from '../controllers/courseOfferingPublicationController.js';
import offeringRoutes from '../routes/courseOfferingRoutes.js';
import templateRoutes from '../routes/standardScheduleTemplateRoutes.js';
import assignmentRoutes from '../routes/standardScheduleAssignmentRoutes.js';
import scheduleRoutes from '../routes/scheduleRoutes.js';

registerOfferingReferenceModels({ scheduleModel: Schedule, templateModel: StandardScheduleTemplate });

const objectId = () => new mongoose.Types.ObjectId();
const staff = () => INSTRUCTOR_TYPES.map((instructorType, index) => ({ userId: String(objectId()), name: `Instructor ${index}`, instructorType }));
const unexpected = (error) => { throw error; };
function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { this.ended = true; return this; },
  };
}
function query(value) {
  return {
    select() { return this; },
    session() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
}

function fixture(t) {
  const majors = [{ _id: objectId(), name: 'Computer Science and Engineering' }, { _id: objectId(), name: 'Digital Media Engineering and Technology' }];
  const course = { _id: objectId(), code: 'CSEN101', name: 'Test Course', lectureHours: 2, tutorialHours: 1, labHours: 1, isArchived: false, majors: [majors[0]._id] };
  const term = { _id: objectId(), name: 'Summer Round 1 2027', isArchived: false };
  const body = { courseId: String(course._id), termId: String(term._id), instructors: staff() };
  const users = body.instructors.map((entry, index) => ({ _id: entry.userId, fullName: entry.name, email: `instructor${index}@guc.edu.eg`,
    role: ['staff', 'advisor', 'coordinator'][index], isActive: true, teachingMajor: majors[0]._id }));
  const documents = new Map();
  const references = { template: null, schedule: null };
  t.mock.method(Lecture, 'exists', () => query(null));
  t.mock.method(Tutorial, 'exists', () => query(null));
  const state = { saveError: null };
  const session = {
    withTransaction: t.mock.fn(async (work, options) => {
      assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      return work();
    }),
    endSession: t.mock.fn(async () => {}),
  };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => OfferingTermLock);
  const locks = t.mock.method(OfferingTermLock, 'updateOne', async (filter, update, options) => {
    assert.ok(mongoose.isValidObjectId(filter._id));
    if (update.$inc) assert.equal(options.session, session);
    return { matchedCount: 1 };
  });
  t.mock.method(CourseOffering, 'init', async () => CourseOffering);
  t.mock.method(User, 'find', (filter) => query(users.filter((user) => filter.role.$in.includes(user.role) && user.isActive
    && filter.$or.some((lookup) => lookup._id ? String(user._id) === String(lookup._id)
      : lookup.email ? user.email === lookup.email : lookup.fullName.test(user.fullName)))));
  t.mock.method(Major, 'find', (filter) => query(majors.filter((major) => filter._id.$in.includes(String(major._id)))));
  t.mock.method(Course, 'findById', (id) => query(String(id) === String(course._id) ? course : null));
  t.mock.method(AcademicTerm, 'findById', (id) => query(String(id) === String(term._id) ? term : null));
  t.mock.method(AcademicTerm, 'exists', async ({ _id }) => String(_id) === String(term._id) ? { _id } : null);
  t.mock.method(CourseOffering, 'findById', (id) => query(documents.has(String(id)) ? CourseOffering.hydrate(documents.get(String(id))) : null));
  t.mock.method(CourseOffering, 'find', ({ term: termId }) => query([...documents.values()]
    .filter((document) => String(document.term) === String(termId)).map((document) => CourseOffering.hydrate(document))));
  const saves = t.mock.method(CourseOffering.prototype, 'save', async function (options) {
    assert.equal(options.session, session);
    await this.validate();
    if (state.saveError) throw state.saveError;
    if ([...documents.values()].some((document) => String(document._id) !== String(this._id) &&
        String(document.course) === String(this.course) && String(document.term) === String(this.term))) {
      throw Object.assign(new Error('duplicate course/term'), { code: 11000 });
    }
    documents.set(String(this._id), this.toObject());
    return this;
  });
  const deletes = t.mock.method(CourseOffering, 'deleteOne', async ({ _id }, options) => {
    assert.equal(options.session, session);
    return { deletedCount: documents.delete(String(_id)) ? 1 : 0 };
  });
  t.mock.method(StandardScheduleTemplate, 'exists', (filter) => {
    assert.deepEqual(filter.status, { $in: ['draft', 'published'] });
    return query(references.template);
  });
  t.mock.method(Schedule, 'exists', (filter) => {
    assert.deepEqual(filter.status, { $in: ['active', 'processed'] });
    return query(references.schedule);
  });
  return { course, term, documents, references, state, body, session, saves, deletes, locks, users, majors };
}
async function create(body) {
  const res = response();
  await createCourseOffering({ body }, res, unexpected);
  return res;
}

test('CourseOffering stores only the four requested fields and _id, with required instructor categories', async () => {
  const values = { course: objectId(), term: objectId(), instructors: staff() };
  const offering = new CourseOffering(values);
  await offering.validate();
  assert.deepEqual(Object.keys(offering.toObject()).sort(), ['_id', 'course', 'instructors', 'publicationStatus', 'term']);
  assert.equal(offering.publicationStatus, 'draft');
  assert.deepEqual(INSTRUCTOR_TYPES, ['Lecturer', 'TA Tutorial', 'TA Lab']);
  assert.ok(offering.instructors.every((instructor) => instructor._id === undefined));
  assert.equal(CourseOffering.schema.path('instructors').schema.path('userId').options.ref, 'User');
  assert.ok(CourseOffering.schema.indexes().some(([fields, options]) => fields.course === 1 && fields.term === 1 && options.unique));
  for (const field of ['groups', 'meetings', 'eligibleGroups', 'createdAt', 'updatedAt', '__v']) {
    assert.equal(CourseOffering.schema.path(field), undefined);
    assert.throws(() => new CourseOffering({ ...values, [field]: [] }), /not in schema/);
  }
  for (const instructors of [[], [{ name: 'Dr Test' }], [{ name: 'Dr Test', instructorType: 'TA' }], [{ name: ' ', instructorType: 'Lecturer' }]]) {
    await assert.rejects(new CourseOffering({ ...values, instructors }).validate());
  }
  for (const publicationStatus of ['PUBLISHED', 'archived', null]) {
    await assert.rejects(new CourseOffering({ ...values, publicationStatus }).validate());
  }
  await assert.rejects(new CourseOffering({ ...values, instructors: [{ ...staff()[0], groupType: 'lecture' }] }).validate(),
    (error) => error.errors.instructors?.reason?.name === 'StrictModeError');
});

test('all three teaching roles can hold every instructor category and resolve by ID, email or normalized name', async (t) => {
  const { body, documents, users } = fixture(t);
  users[0].fullName = 'Dr. Teacher (CSEN)';
  for (const [index, user] of users.entries()) for (const instructorType of INSTRUCTOR_TYPES) {
    const identity = index === 0 ? { name: '  dr.   teacher (csen)  ' }
      : index === 1 ? { email: user.email.toUpperCase() } : { userId: String(user._id) };
    const created = await create({ ...body, instructors: [{ ...identity, instructorType }] });
    assert.equal(created.statusCode, 201, `${user.role} / ${instructorType}`);
    assert.deepEqual(created.body.offering.instructors, [{ userId: String(user._id), name: user.fullName, email: user.email, instructorType }]);
    documents.clear();
  }
});

test('invalid instructor accounts and teaching majors reject creation without saving', async (t) => {
  const { body, users, majors, course, saves, documents } = fixture(t);
  const original = { ...users[0] };
  const cases = [
    { isActive: false }, { role: 'normal_student' }, { role: 'administrator' },
    { teachingMajor: undefined }, { teachingMajor: objectId() }, { teachingMajor: majors[1]._id },
  ];
  majors.push({ _id: objectId(), name: 'Architecture' });
  cases.push({ teachingMajor: majors[2]._id });
  for (const change of cases) {
    Object.assign(users[0], original, change);
    const result = await create({ ...body, instructors: [body.instructors[0]] });
    assert.equal(result.statusCode, 400, JSON.stringify(change));
  }
  Object.assign(users[0], original);
  assert.equal((await create({ ...body, instructors: [{ userId: String(objectId()), instructorType: 'Lecturer' }] })).statusCode, 400);
  assert.equal(saves.mock.callCount(), 0);
  assert.equal(documents.size, 0);
  // Either teaching major is eligible when the catalogue course explicitly includes it.
  course.majors.push(majors[1]._id);
  users[0].teachingMajor = majors[1]._id;
  assert.equal((await create({ ...body, instructors: [body.instructors[0]] })).statusCode, 201);
});

test('ambiguous names require ID/email and duplicate user/category entries are rejected', async (t) => {
  const { body, users, documents, saves } = fixture(t);
  users[1].fullName = users[0].fullName;
  const byName = { name: users[0].fullName, instructorType: 'Lecturer' };
  const ambiguous = await create({ ...body, instructors: [byName] });
  assert.equal(ambiguous.statusCode, 400);
  assert.match(ambiguous.body.error, /ambiguous/);
  const byEmail = { email: users[0].email, instructorType: 'Lecturer' };
  assert.equal((await create({ ...body, instructors: [byEmail, body.instructors[0]] })).statusCode, 400);
  assert.equal(saves.mock.callCount(), 0);
  const created = await create({ ...body, instructors: [byEmail, { ...byEmail, instructorType: 'TA Lab' }] });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.offering.instructors.length, 2);
  const before = [...documents.values()].map((entry) => entry.instructors);
  const updated = response();
  await updateCourseOffering({ params: { id: String(created.body.offering._id) }, body: { instructors: [byName] } }, updated, unexpected);
  assert.equal(updated.statusCode, 400);
  assert.deepEqual([...documents.values()].map((entry) => entry.instructors), before);
  assert.equal(saves.mock.callCount(), 1);
});

test('API rejects removed fields and invalid instructor/identifier input before database work', async (t) => {
  const init = t.mock.method(CourseOffering, 'init', async () => { throw new Error('Unexpected database work'); });
  const find = t.mock.method(CourseOffering, 'findById', () => { throw new Error('Unexpected database work'); });
  const body = { courseId: String(objectId()), termId: String(objectId()), instructors: staff() };
  for (const field of ['groups', 'meetings', 'eligibleGroups', 'createdAt', 'updatedAt', '__v', 'publicationStatus', 'course', 'term']) {
    const rejected = await create({ ...body, [field]: [] });
    assert.equal(rejected.statusCode, 400, field);
    const update = response();
    await updateCourseOffering({ params: { id: String(objectId()) }, body: { instructors: staff(), [field]: [] } }, update, unexpected);
    assert.equal(update.statusCode, 400, field);
  }
  for (const instructors of [[], [{ name: 'Test' }], [{ name: 'Test', instructorType: 'lecturer' }],
    [{ name: ' ', instructorType: 'Lecturer' }], [{ name: 'Test', instructorType: 'Lecturer', email: 'invalid' }]]) {
    assert.equal((await create({ ...body, instructors })).statusCode, 400);
  }
  for (const invalidBody of [undefined, {}, { ...body, courseId: 'bad' }, { ...body, termId: 'bad' }]) {
    assert.equal((await create(invalidBody)).statusCode, 400);
  }
  for (const handler of [getCourseOffering, updateCourseOffering, deleteCourseOffering, setOfferingPublication]) {
    const res = response();
    await handler({ params: { id: 'z'.repeat(24) }, body: { instructors: staff(), status: 'PUBLISHED' } }, res, unexpected);
    assert.equal(res.statusCode, 400);
  }
  for (const invalidBody of [{}, { status: 'published' }, { status: 'PUBLISHED', groups: [] }]) {
    const res = response();
    await setOfferingPublication({ params: { id: String(objectId()) }, body: invalidBody }, res, unexpected);
    assert.equal(res.statusCode, 400);
  }
  assert.equal(init.mock.callCount(), 0);
  assert.equal(find.mock.callCount(), 0);
});

test('create, list, detail, roster update, publication and deletion work without groups', async (t) => {
  const { body, documents, session, saves, locks, users } = fixture(t);
  users[0].fullName = 'Dr Test';
  users[0].email = 'test@guc.edu.eg';
  body.instructors[0] = { name: '  Dr Test  ', email: 'TEST@GUC.EDU.EG', instructorType: 'Lecturer' };
  const created = await create(body);
  assert.equal(created.statusCode, 201);
  const id = String(created.body.offering._id);
  assert.equal(created.body.offering.instructors[0].name, 'Dr Test');
  assert.equal(created.body.offering.instructors[0].email, 'test@guc.edu.eg');
  assert.equal(created.body.offering.instructors[0].userId, String(users[0]._id));
  assert.equal(created.body.offering.publicationStatus, 'draft');
  assert.equal(created.body.offering.season, 'Summer Round 1');
  assert.equal(created.body.offering.academicYear, '2026/2027');
  assert.equal(created.body.offering.groups, undefined);
  assert.equal(created.body.teachingIssues, undefined);
  assert.equal(documents.size, 1);
  assert.equal((await create(body)).statusCode, 409);
  assert.equal(documents.size, 1);

  const listed = response();
  await listCourseOfferings({ query: { termId: body.termId } }, listed, unexpected);
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.body.offerings.length, 1);
  assert.equal(String(listed.body.offerings[0]._id), id);
  const detail = response();
  await getCourseOffering({ params: { id } }, detail, unexpected);
  assert.equal(detail.statusCode, 200);
  assert.deepEqual(detail.body.warnings, []);

  const updated = response();
  users[2].fullName = 'Lab Assistant';
  const instructors = [{ name: 'Lab Assistant', instructorType: 'TA Lab' }];
  await updateCourseOffering({ params: { id }, body: { instructors } }, updated, unexpected);
  assert.equal(updated.statusCode, 200);
  assert.deepEqual(updated.body.offering.instructors, [{ ...instructors[0], userId: String(users[2]._id), email: users[2].email }]);
  assert.equal(String(updated.body.offering._id), id);

  const published = response();
  await setOfferingPublication({ params: { id }, body: { status: 'PUBLISHED' } }, published, unexpected);
  assert.equal(published.statusCode, 200);
  assert.equal(published.body.offering.publicationStatus, 'published');
  const savedCount = saves.mock.callCount();
  await setOfferingPublication({ params: { id }, body: { status: 'PUBLISHED' } }, response(), unexpected);
  assert.equal(saves.mock.callCount(), savedCount);
  for (const handler of [updateCourseOffering, deleteCourseOffering]) {
    const blocked = response();
    await handler({ params: { id }, body: { instructors: staff() } }, blocked, unexpected);
    assert.equal(blocked.statusCode, 409);
  }
  const unpublished = response();
  await setOfferingPublication({ params: { id }, body: { status: 'UNPUBLISHED' } }, unpublished, unexpected);
  assert.equal(unpublished.body.offering.publicationStatus, 'draft');
  const deleted = response();
  await deleteCourseOffering({ params: { id } }, deleted, unexpected);
  assert.equal(deleted.statusCode, 204);
  assert.equal(deleted.ended, true);
  assert.equal(documents.size, 0);
  assert.equal(session.endSession.mock.callCount(), session.withTransaction.mock.callCount());
  assert.ok(locks.mock.calls.some(({ arguments: args }) => args[1].$inc && args[2].session === session));
});

test('missing or archived course/term references cannot create or publish offerings', async (t) => {
  const { body, course, term, documents, saves } = fixture(t);
  for (const [field, id] of [['courseId', objectId()], ['termId', objectId()]]) {
    assert.equal((await create({ ...body, [field]: String(id) })).statusCode, 409);
  }
  for (const reference of [course, term]) {
    reference.isArchived = true;
    assert.equal((await create(body)).statusCode, 409);
    reference.isArchived = false;
  }
  term.name = 'Summer 2027';
  assert.equal((await create(body)).statusCode, 409);
  assert.equal(documents.size, 0);
  assert.equal(saves.mock.callCount(), 0);
  term.name = 'Winter 2027';
  const created = await create(body);
  const id = String(created.body.offering._id);
  course.isArchived = true;
  const published = response();
  await setOfferingPublication({ params: { id }, body: { status: 'PUBLISHED' } }, published, unexpected);
  assert.equal(published.statusCode, 409);
  assert.equal(documents.get(id).publicationStatus, 'draft');
});

test('missing offerings and terms return 404, and invalid list queries return 400', async (t) => {
  fixture(t);
  for (const handler of [getCourseOffering, updateCourseOffering, deleteCourseOffering, setOfferingPublication]) {
    const res = response();
    const body = handler === setOfferingPublication ? { status: 'PUBLISHED' } : { instructors: staff() };
    await handler({ params: { id: String(objectId()) }, body }, res, unexpected);
    assert.equal(res.statusCode, 404);
  }
  const missingTerm = response();
  await listCourseOfferings({ query: { termId: String(objectId()) } }, missingTerm, unexpected);
  assert.equal(missingTerm.statusCode, 404);
  for (const query of [{}, { termId: 'bad' }, { termId: String(objectId()), groups: [] }]) {
    const res = response();
    await listCourseOfferings({ query }, res, unexpected);
    assert.equal(res.statusCode, 400);
  }
});

test('preserved template and schedule references block unpublishing and deletion', async (t) => {
  const { body, documents, references, deletes, saves } = fixture(t);
  const created = await create(body);
  const id = String(created.body.offering._id);
  for (const reference of ['template', 'schedule']) {
    references[reference] = { _id: objectId() };
    documents.get(id).publicationStatus = 'published';
    const blocked = response();
    await setOfferingPublication({ params: { id }, body: { status: 'UNPUBLISHED' } }, blocked, unexpected);
    assert.equal(blocked.statusCode, 409);
    assert.equal(documents.get(id).publicationStatus, 'published');
    documents.get(id).publicationStatus = 'draft';
    const deletion = response();
    await deleteCourseOffering({ params: { id } }, deletion, unexpected);
    assert.equal(deletion.statusCode, 409);
    assert.equal(documents.size, 1);
    references[reference] = null;
  }
  assert.equal(deletes.mock.callCount(), 0);
  assert.equal(saves.mock.callCount(), 1);
});

test('write failures end the transaction and do not report success or replace saved data', async (t) => {
  const { body, documents, state, session } = fixture(t);
  const created = await create(body);
  const id = String(created.body.offering._id);
  const before = JSON.stringify(documents.get(id));
  state.saveError = new Error('simulated write failure');
  for (const [handler, request] of [
    [createCourseOffering, { body }],
    [updateCourseOffering, { params: { id }, body: { instructors: [body.instructors[2]] } }],
    [setOfferingPublication, { params: { id }, body: { status: 'PUBLISHED' } }],
  ]) {
    const res = response();
    let forwarded;
    await handler(request, res, (error) => { forwarded = error; });
    assert.equal(forwarded, state.saveError);
    assert.equal(res.body, undefined);
    assert.equal(res.ended, undefined);
    assert.equal(JSON.stringify(documents.get(id)), before);
    assert.equal(documents.size, 1);
  }
  assert.equal(session.endSession.mock.callCount(), session.withTransaction.mock.callCount());
});

test('serialization excludes old stored fields and keeps all six season categories', () => {
  const legacy = { _id: objectId(), instructors: staff(), publicationStatus: 'draft', groups: [], eligibleGroups: [], meetings: [], createdAt: new Date(), __v: 3 };
  for (const season of ['Winter', 'Spring', 'Summer Round 1', 'Summer Round 2', 'Spring Makeup', 'Summer Makeup']) {
    const result = serializeOffering({ toObject: () => legacy }, null, { _id: objectId(), name: `${season} 2027` });
    assert.equal(result.season, season);
    assert.equal(result.academicYear, season === 'Winter' ? '2027/2028' : '2026/2027');
    for (const field of ['groups', 'meetings', 'eligibleGroups', 'createdAt', 'updatedAt', '__v']) assert.equal(result[field], undefined);
  }
});

function authenticatedRequests(t) {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'course-offering-test-secret';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const userId = String(objectId());
  let user;
  t.mock.method(User, 'findById', () => query(user));
  const token = jwt.sign({ sub: userId, ver: 0 }, process.env.JWT_SECRET);
  return (router, method, url, role, authorization = `Bearer ${token}`, queryValues = {}) => {
    user = { _id: userId, role, isActive: true, tokenVersion: 0 };
    return new Promise((resolve, reject) => {
      const res = response();
      res.json = function (body) { this.body = body; resolve(this); return this; };
      res.end = function () { this.ended = true; resolve(this); return this; };
      const req = { method, url, body: {}, query: queryValues, get: () => authorization };
      router.handle(req, res, (error) => error ? reject(error) : resolve({ statusCode: 404 }));
    });
  };
}

test('offering listing accepts coordinators while detail and mutations remain administrator-only', async (t) => {
  const request = authenticatedRequests(t);
  const routes = [['GET', '/'], ['GET', '/bad-id'], ['POST', '/'], ['PATCH', '/bad-id'], ['PATCH', '/bad-id/publication'], ['DELETE', '/bad-id']];
  for (const [method, url] of routes) {
    assert.equal((await request(offeringRoutes, method, url, undefined, '')).statusCode, 401);
    assert.equal((await request(offeringRoutes, method, url, 'administrator', 'Bearer invalid')).statusCode, 401);
    for (const role of ROLES.filter((role) => role !== 'administrator')) {
      const expected = method === 'GET' && url === '/' && role === 'coordinator' ? 400 : 403;
      assert.equal((await request(offeringRoutes, method, url, role)).statusCode, expected, role);
    }
    assert.equal((await request(offeringRoutes, method, url, 'administrator')).statusCode, 400);
  }
});

test('coordinators and administrators can look up course details and linked instructor choices by term', async (t) => {
  const { body, course, term } = fixture(t);
  const created = await create(body);
  assert.equal(created.statusCode, 201);
  const request = authenticatedRequests(t);
  for (const role of ['coordinator', 'administrator']) {
    const result = await request(offeringRoutes, 'GET', '/', role, undefined, { termId: body.termId });
    assert.equal(result.statusCode, 200);
    assert.equal(result.body.offerings.length, 1);
    const [offering] = result.body.offerings;
    assert.equal(String(offering.course._id), String(course._id));
    assert.equal(offering.course.code, course.code);
    assert.equal(offering.course.name, course.name);
    assert.equal(String(offering.term._id), String(term._id));
    assert.deepEqual(offering.instructors, created.body.offering.instructors);
    assert.ok(offering.instructors.every((entry) => entry.userId && entry.name && entry.email && entry.instructorType));
  }
});

test('group and meeting routes are removed for every old mutation method', async (t) => {
  const request = authenticatedRequests(t);
  const offeringId = objectId(); const groupId = objectId(); const meetingId = objectId();
  for (const [method, path] of [
    ['POST', `/${offeringId}/groups`], ['PATCH', `/${offeringId}/groups/${groupId}`], ['DELETE', `/${offeringId}/groups/${groupId}`],
    ['POST', `/${offeringId}/groups/${groupId}/meetings`], ['PATCH', `/${offeringId}/groups/${groupId}/meetings/${meetingId}`],
    ['DELETE', `/${offeringId}/groups/${groupId}/meetings/${meetingId}`],
  ]) assert.equal((await request(offeringRoutes, method, path, 'administrator')).statusCode, 404);
});

test('deferred template, assignment and schedule APIs retain authorization and never access scheduling records', async (t) => {
  const request = authenticatedRequests(t);
  const accesses = [];
  for (const model of [CourseOffering, StandardScheduleTemplate, Schedule]) {
    for (const method of ['find', 'findById', 'findOne', 'create', 'updateOne', 'updateMany', 'deleteOne', 'deleteMany', 'bulkWrite']) {
      accesses.push(t.mock.method(model, method, () => { throw new Error('Deferred scheduling API accessed the database'); }));
    }
  }
  const id = objectId();
  const endpoints = [
    ...[['GET', '/options'], ['GET', '/'], ['GET', `/${id}`], ['POST', '/'], ['PATCH', `/${id}`], ['PATCH', `/${id}/publication`]]
      .map(([method, path]) => [templateRoutes, method, path, 'coordinator']),
    [assignmentRoutes, 'GET', '/', 'coordinator'], [assignmentRoutes, 'POST', '/', 'coordinator'],
    [scheduleRoutes, 'GET', '/my-courses', 'normal_student'], [scheduleRoutes, 'GET', '/my-courses', 'advising_student'],
    [scheduleRoutes, 'GET', '/swap-eligible-groups', 'normal_student'], [scheduleRoutes, 'GET', `/view/${id}`, 'advisor'],
  ];
  for (const [router, method, path, role] of endpoints) {
    const unavailable = await request(router, method, path, role);
    assert.equal(unavailable.statusCode, 501);
    assert.equal(unavailable.body.code, 'GROUP_SCHEDULING_UNAVAILABLE');
    assert.match(unavailable.body.error, /groups and meetings/);
    assert.equal((await request(router, method, path, undefined, '')).statusCode, 401);
    if (!path.startsWith('/view/')) assert.equal((await request(router, method, path, 'staff')).statusCode, 403);
  }
  assert.ok(accesses.every((access) => access.mock.callCount() === 0));
});
