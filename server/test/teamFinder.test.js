import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import Team from '../models/teamModel.js';
import TeamMembership from '../models/teamMembershipModel.js';
import TeamSeeker from '../models/teamSeekerModel.js';
import TeamRequest from '../models/teamRequestModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import Notification from '../models/notificationModel.js';
import { requireRole } from '../middleware/authMiddleware.js';
import { teamCourseReader } from '../controllers/teamFinderService.js';
import * as api from '../controllers/teamFinderController.js';

// Run with: node --import ./test/noDatabase.js --test test/teamFinder.test.js
// Team Finder (Sprint 3). The database is replaced by a small in-memory store that keeps
// the unique indexes and rolls a transaction back when it throws, so races and rollbacks
// behave like MongoDB. Transactions run one at a time, as conflicting ones would.

const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const idOf = (value) => String(value?._id ?? value);
const TERM = { _id: oid(500), name: 'Winter 2026', isActive: true };
const OLD_TERM = { _id: oid(501), name: 'Spring 2026' };
const CSEN = { courseId: idOf(oid(600)), code: 'CSEN701', name: 'Embedded Systems' };
const DMET = { courseId: idOf(oid(601)), code: 'DMET502', name: 'Computer Graphics' };
const student = (n, name, role = 'normal_student', extra = {}) => ({
  _id: oid(n), fullName: name, studentId: `61-${n}`, email: `${name.toLowerCase()}@student.guc.edu.eg`,
  role, isActive: true, major: { code: 'CSEN' }, currentSemester: 7, ...extra,
});
const ALI = student(1, 'Ali');
const SARA = student(2, 'Sara');
const OMAR = student(3, 'Omar');
const MONA = student(4, 'Mona', 'advising_student');
const NOUR = student(5, 'Nour');
const HANA = student(6, 'Hana');
const YARA = student(7, 'Yara');
const STAFF = { _id: oid(9), fullName: 'Dr Staff', role: 'staff', isActive: true };

// ---- In-memory store ------------------------------------------------------------------------

const UNIQUE = {
  memberships: [['student', 'academicTerm', 'course']],
  seekers: [['student', 'academicTerm', 'course']],
  requests: [['team', 'student', (doc) => doc.status === 'PENDING']],
};
const norm = (value) => (value instanceof Date ? value.toISOString()
  : value && typeof value === 'object' && (value._bsontype || value instanceof mongoose.Types.ObjectId) ? String(value) : value);
const eq = (a, b) => String(norm(a)) === String(norm(b));
const read = (doc, path) => (path === 'members.student' ? doc.members.map((member) => member.student) : doc[path]);
const operator = (cond) => cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)
  && !(cond instanceof mongoose.Types.ObjectId) && Object.keys(cond).some((key) => key.startsWith('$'));

function matches(doc, filter = {}) {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return cond.some((part) => matches(doc, part));
    if (key === '$expr') return doc.members.length < doc.capacity; // The only $expr: a free place.
    const value = read(doc, key);
    const has = (target) => (Array.isArray(value) ? value.some((item) => eq(item, target)) : eq(value, target));
    if (operator(cond)) {
      return Object.entries(cond).every(([op, arg]) => {
        if (op === '$ne') return !has(arg);
        if (op === '$in') return arg.some((target) => has(target));
        throw new Error(`Unsupported operator ${op}`);
      });
    }
    return has(cond);
  });
}

function makeStore() {
  const db = { teams: [], memberships: [], seekers: [], requests: [] };
  let clock = Date.parse('2026-12-01T10:00:00Z');
  const tick = () => new Date(clock += 1000);
  const copy = (doc) => (doc ? { ...doc, members: doc.members?.map((member) => ({ ...member })) } : doc);
  function checkUnique(name, doc, ignore = null) {
    for (const keys of UNIQUE[name] ?? []) {
      const fields = keys.filter((key) => typeof key === 'string');
      const when = keys.find((key) => typeof key === 'function') ?? (() => true);
      if (!when(doc)) continue;
      if (db[name].some((row) => row !== ignore && when(row) && fields.every((field) => eq(row[field], doc[field])))) {
        throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
      }
    }
  }
  function apply(doc, update) {
    const next = copy(doc);
    Object.assign(next, update.$set ?? {});
    for (const [key, amount] of Object.entries(update.$inc ?? {})) next[key] = (next[key] ?? 0) + amount;
    for (const [key, item] of Object.entries(update.$push ?? {})) next[key] = [...next[key], item];
    next.updatedAt = tick();
    return next;
  }
  const replace = (name, oldDoc, newDoc) => { db[name][db[name].indexOf(oldDoc)] = newDoc; };
  return { db, tick, copy, checkUnique, apply, replace };
}

function query(produce) {
  let sortSpec = null;
  const chain = {
    then: (resolve, reject) => Promise.resolve().then(() => {
      const value = produce();
      if (sortSpec && Array.isArray(value)) {
        const [[key, dir]] = Object.entries(sortSpec);
        value.sort((a, b) => (new Date(a[key]) - new Date(b[key])) * dir);
      }
      return value;
    }).then(resolve, reject),
    sort(spec) { sortSpec = spec; return chain; },
  };
  for (const method of ['select', 'session', 'lean', 'populate']) chain[method] = () => chain;
  return chain;
}

function mockCollection(t, Model, name, store) {
  const { db, tick, copy, checkUnique, apply, replace } = store;
  t.mock.method(Model, 'findOne', (filter) => query(() => copy(db[name].find((doc) => matches(doc, filter)) ?? null)));
  t.mock.method(Model, 'find', (filter) => query(() => db[name].filter((doc) => matches(doc, filter)).map(copy)));
  t.mock.method(Model, 'create', async (docs) => docs.map((input) => {
    const now = tick();
    const doc = { _id: input._id ?? new mongoose.Types.ObjectId(), createdAt: now, updatedAt: now, ...copy(input) };
    if (name === 'seekers' || name === 'requests') { doc.note ??= ''; doc.message ??= ''; }
    checkUnique(name, doc);
    db[name].push(doc);
    return copy(doc);
  }));
  t.mock.method(Model, 'findOneAndUpdate', async (filter, update, options = {}) => {
    const doc = db[name].find((row) => matches(row, filter));
    if (!doc) {
      if (!options.upsert) return null;
      const now = tick();
      const created = apply({ _id: new mongoose.Types.ObjectId(), createdAt: now, ...filter }, update);
      checkUnique(name, created);
      db[name].push(created);
      return copy(created);
    }
    const next = apply(doc, update);
    checkUnique(name, next, doc);
    replace(name, doc, next);
    return copy(options.new ? next : doc);
  });
  t.mock.method(Model, 'updateMany', async (filter, update) => {
    const rows = db[name].filter((row) => matches(row, filter));
    for (const row of rows) replace(name, row, apply(row, update));
    return { modifiedCount: rows.length };
  });
  t.mock.method(Model, 'deleteOne', async (filter) => {
    const index = db[name].findIndex((row) => matches(row, filter));
    if (index >= 0) db[name].splice(index, 1);
    return { deletedCount: index >= 0 ? 1 : 0 };
  });
  t.mock.method(Model, 'deleteMany', async (filter) => {
    const before = db[name].length;
    db[name] = db[name].filter((row) => !matches(row, filter));
    return { deletedCount: before - db[name].length };
  });
}

// courses: student id -> course list; groups: student id -> { groupNumber, tutorialNumber }
function setup(t, { courses = {}, groups = {}, users = [ALI, SARA, OMAR, MONA, NOUR, HANA, YARA], term = TERM, notifyFails = false } = {}) {
  const store = makeStore();
  const state = { db: store.db, notifications: [], courses, users, term };
  for (const [Model, name] of [[Team, 'teams'], [TeamMembership, 'memberships'], [TeamSeeker, 'seekers'], [TeamRequest, 'requests']]) {
    mockCollection(t, Model, name, store);
  }
  // Transactions run one at a time and are rolled back when the work throws.
  let queue = Promise.resolve();
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction(work) {
      const run = queue.then(async () => {
        const snapshot = Object.fromEntries(Object.entries(store.db).map(([key, rows]) => [key, [...rows]]));
        try {
          return await work();
        } catch (error) {
          Object.assign(store.db, snapshot);
          throw error;
        }
      });
      queue = run.catch(() => {});
      return run;
    },
    async endSession() {},
  }));
  t.mock.method(teamCourseReader, 'activeTerm', async () => {
    if (!state.term) throw Object.assign(new Error('No active academic term found'), { status: 404, code: 'NO_ACTIVE_TERM' });
    return state.term;
  });
  t.mock.method(teamCourseReader, 'coursesOf', async (who) => state.courses[idOf(who._id)] ?? []);
  const findUser = (filter) => state.users.find((user) => matches(user, Object.fromEntries(Object.entries(filter).filter(([key]) => key !== 'role'))));
  t.mock.method(User, 'findOne', (filter) => query(() => {
    const user = findUser(filter);
    return user && (!filter.role || filter.role.$in.includes(user.role)) ? { ...user } : null;
  }));
  t.mock.method(User, 'find', (filter) => query(() => state.users.filter((user) => matches(user, filter)).map((user) => ({ ...user }))));
  t.mock.method(StudentSchedule, 'find', (filter) => query(() => Object.entries(groups)
    .filter(([id]) => filter.student.$in.some((target) => eq(target, id))).map(([id, group]) => ({ student: id, ...group }))));
  t.mock.method(StudentSchedule, 'findOne', (filter) => query(() => {
    const group = groups[idOf(filter.student)];
    return group ? { student: filter.student, ...group } : null;
  }));
  const catalogue = [CSEN, DMET].map((course) => ({ _id: new mongoose.Types.ObjectId(course.courseId), code: course.code, name: course.name }));
  t.mock.method(Course, 'find', (filter) => query(() => catalogue.filter((course) => matches(course, filter))));
  t.mock.method(Course, 'findById', (id) => query(() => catalogue.find((course) => eq(course._id, id)) ?? null));
  t.mock.method(Notification, 'create', async (doc) => {
    if (notifyFails) throw new Error('notification store down');
    state.notifications.push(doc);
    return doc;
  });
  t.mock.method(console, 'error', () => {});
  return state;
}

async function call(handler, user, { params = {}, body, query: q = {} } = {}) {
  const res = { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
  let nextError;
  await handler({ user, params, body, query: q }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}

const everyone = (list = [CSEN]) => Object.fromEntries([ALI, SARA, OMAR, MONA, NOUR, HANA, YARA].map((user) => [idOf(user._id), list]));
const createTeam = (user, capacity = 3, course = CSEN, extra = {}) => call(api.createTeam, user, { params: { courseId: course.courseId }, body: { capacity, ...extra } });
const join = (user, teamId, message) => call(api.requestToJoin, user, { params: { teamId }, body: message === undefined ? {} : { message } });
const invite = (leader, teamId, target, message) => call(api.inviteStudent, leader, { params: { teamId }, body: { studentId: idOf(target._id), ...(message ? { message } : {}) } });
const seek = (user, course = CSEN, note) => call(api.startSeeking, user, { params: { courseId: course.courseId }, body: note === undefined ? {} : { note } });
const decide = (action, user, requestId) => call(api[action], user, { params: { requestId } });
const teamDoc = (state, teamId) => state.db.teams.find((team) => eq(team._id, teamId));
const requestDoc = (state, requestId) => state.db.requests.find((row) => eq(row._id, requestId));
const types = (state) => state.notifications.map((row) => `${row.type}->${idOf(row.recipient)}`);

// ---- Access ------------------------------------------------------------------------------------

test('Team Finder - only students reach the routes; staff get 403', async () => {
  const res = await call(requireRole('normal_student', 'advising_student'), STAFF);
  assert.equal(res.statusCode, 403);
});

test('Team Finder - a course the student does not take is refused with 403 NOT_IN_COURSE', async (t) => {
  const state = setup(t, { courses: { [idOf(ALI._id)]: [DMET] } });
  const board = await call(api.getCourseBoard, ALI, { params: { courseId: CSEN.courseId } });
  assert.equal(board.statusCode, 403);
  assert.equal(board.body.code, 'NOT_IN_COURSE');
  const created = await createTeam(ALI);
  assert.equal(created.body.code, 'NOT_IN_COURSE');
  assert.equal(state.db.teams.length, 0);
});

test('Team Finder - an advising student without a Ready or Processed schedule has no courses', async (t) => {
  setup(t, { courses: {} });
  const res = await createTeam(MONA);
  assert.equal(res.statusCode, 403);
  const list = await call(api.listMyCourses, MONA);
  assert.deepEqual(list.body.courses, []);
});

test('Team Finder - no active term returns 404 NO_ACTIVE_TERM; a bad id returns 400 INVALID_ID', async (t) => {
  const state = setup(t, { courses: everyone() });
  assert.equal((await call(api.getCourseBoard, ALI, { params: { courseId: 'abc' } })).body.code, 'INVALID_ID');
  assert.equal((await call(api.updateTeam, ALI, { params: { teamId: 'nope' }, body: { capacity: 3 } })).body.code, 'INVALID_ID');
  assert.equal((await decide('acceptRequest', ALI, '123')).body.code, 'INVALID_ID');
  state.term = null;
  const res = await call(api.listMyCourses, ALI);
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, 'NO_ACTIVE_TERM');
});

test('Team Finder - a team of a term that is no longer active cannot be changed (409 TERM_CLOSED)', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  state.term = { ...OLD_TERM, _id: oid(502) };
  for (const res of [await join(SARA, team.id), await call(api.updateTeam, ALI, { params: { teamId: team.id }, body: { capacity: 4 } }),
    await call(api.leaveTeam, ALI, { params: { teamId: team.id } }), await call(api.deleteTeam, ALI, { params: { teamId: team.id } })]) {
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, 'TERM_CLOSED');
  }
  assert.equal(state.db.teams.length, 1);
});

test('Team Finder - an unknown team returns 404 TEAM_NOT_FOUND', async (t) => {
  setup(t, { courses: everyone() });
  const res = await join(SARA, idOf(oid(999)));
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, 'TEAM_NOT_FOUND');
});

// ---- Creating and editing teams ------------------------------------------------------------------

test('Team Finder - creating a team makes the student its leader and first member', async (t) => {
  const state = setup(t, { courses: everyone() });
  const res = await createTeam(ALI, 4, CSEN, { note: '  need a React person  ' });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.team.capacity, 4);
  assert.equal(res.body.team.memberCount, 1);
  assert.equal(res.body.team.openSpots, 3);
  assert.equal(res.body.team.status, 'OPEN');
  assert.equal(res.body.team.leaderId, idOf(ALI._id));
  assert.equal(res.body.team.note, 'need a React person');
  assert.equal(state.db.memberships.length, 1);
  assert.deepEqual(state.notifications, []);
});

test('Team Finder - team size must be a whole number from 2 to 12', async (t) => {
  const state = setup(t, { courses: everyone([CSEN, DMET]) });
  for (const capacity of [1, 13, 0, -2, 2.5, '5', null]) {
    const res = await createTeam(ALI, capacity);
    assert.equal(res.statusCode, 400, `capacity ${capacity}`);
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  assert.equal((await call(api.createTeam, ALI, { params: { courseId: CSEN.courseId }, body: {} })).statusCode, 400);
  assert.equal((await createTeam(ALI, 2)).statusCode, 201);
  assert.equal((await createTeam(SARA, 12)).statusCode, 201);
  assert.equal(state.db.teams.length, 2);
});

test('Team Finder - notes over 300 characters and unknown fields are refused', async (t) => {
  setup(t, { courses: everyone() });
  assert.equal((await createTeam(ALI, 3, CSEN, { note: 'x'.repeat(301) })).statusCode, 400);
  assert.equal((await createTeam(ALI, 3, CSEN, { leader: idOf(SARA._id) })).statusCode, 400);
  assert.equal((await createTeam(ALI, 3, CSEN, { note: 'x'.repeat(300) })).statusCode, 201);
});

test('Team Finder - one team per course, but teams in different courses are allowed', async (t) => {
  const state = setup(t, { courses: everyone([CSEN, DMET]) });
  assert.equal((await createTeam(ALI, 3, CSEN)).statusCode, 201);
  const again = await createTeam(ALI, 4, CSEN);
  assert.equal(again.statusCode, 409);
  assert.equal(again.body.code, 'ALREADY_IN_TEAM');
  assert.equal(state.db.teams.length, 1, 'the refused team is rolled back');
  assert.equal((await createTeam(ALI, 3, DMET)).statusCode, 201);
  const sara = (await createTeam(SARA, 3, DMET)).body.team;
  assert.equal((await join(ALI, sara.id)).body.code, 'ALREADY_IN_TEAM');
});

test('Team Finder - creating a team removes the seeker post and cancels pending requests in that course', async (t) => {
  const state = setup(t, { courses: everyone([CSEN, DMET]) });
  const sara = (await createTeam(SARA)).body.team;
  const saraDmet = (await createTeam(SARA, 3, DMET)).body.team;
  await seek(ALI);
  const pending = (await join(ALI, sara.id)).body.request;
  const otherCourse = (await join(ALI, saraDmet.id)).body.request;
  await createTeam(ALI);
  assert.equal(state.db.seekers.length, 0);
  assert.equal(requestDoc(state, pending.id).status, 'CANCELLED');
  assert.equal(requestDoc(state, pending.id).cancelReason, 'JOINED_A_TEAM');
  assert.equal(requestDoc(state, otherCourse.id).status, 'PENDING', 'other courses are untouched');
});

test('Team Finder - the leader edits the size and note; members and others cannot', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  await decide('acceptRequest', ALI, (await join(SARA, team.id)).body.request.id);
  const notLeader = await call(api.updateTeam, SARA, { params: { teamId: team.id }, body: { capacity: 5 } });
  assert.equal(notLeader.statusCode, 403);
  assert.equal(notLeader.body.code, 'NOT_TEAM_LEADER');
  assert.equal((await call(api.updateTeam, OMAR, { params: { teamId: team.id }, body: { note: 'hi' } })).statusCode, 403);
  assert.equal((await call(api.updateTeam, ALI, { params: { teamId: team.id }, body: {} })).statusCode, 400);
  const res = await call(api.updateTeam, ALI, { params: { teamId: team.id }, body: { capacity: 6, note: 'updated' } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.team.capacity, 6);
  assert.equal(teamDoc(state, team.id).note, 'updated');
});

test('Team Finder - the size cannot go below the members; equal fills the team; raising reopens it', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI, 4)).body.team;
  await decide('acceptRequest', ALI, (await join(SARA, team.id)).body.request.id);
  const omarRequest = (await join(OMAR, team.id)).body.request;
  const below = await call(api.updateTeam, ALI, { params: { teamId: team.id }, body: { capacity: 1 } });
  assert.equal(below.statusCode, 400, 'below the minimum size is invalid input');
  await decide('acceptRequest', ALI, (await join(HANA, team.id)).body.request.id);
  const belowMembers = await call(api.updateTeam, ALI, { params: { teamId: team.id }, body: { capacity: 2 } });
  assert.equal(belowMembers.statusCode, 409);
  assert.equal(belowMembers.body.code, 'CAPACITY_BELOW_MEMBERS');
  const full = await call(api.updateTeam, ALI, { params: { teamId: team.id }, body: { capacity: 3 } });
  assert.equal(full.body.team.status, 'FULL');
  assert.equal(requestDoc(state, omarRequest.id).status, 'CANCELLED');
  assert.equal(requestDoc(state, omarRequest.id).cancelReason, 'TEAM_FULL');
  const reopened = await call(api.updateTeam, ALI, { params: { teamId: team.id }, body: { capacity: 5 } });
  assert.equal(reopened.body.team.status, 'OPEN');
  assert.equal(reopened.body.team.openSpots, 2);
});

// ---- Looking for a team -------------------------------------------------------------------------

test('Team Finder - a student posts once per course as looking for a team and can update the note', async (t) => {
  const state = setup(t, { courses: everyone() });
  assert.deepEqual((await seek(SARA, CSEN, 'good at C')).body, { seeking: true, note: 'good at C' });
  assert.deepEqual((await seek(SARA, CSEN, 'good at C and Python')).body, { seeking: true, note: 'good at C and Python' });
  assert.equal(state.db.seekers.length, 1);
  assert.equal((await seek(SARA, CSEN, 'y'.repeat(301))).statusCode, 400);
  assert.equal((await call(api.startSeeking, SARA, { params: { courseId: CSEN.courseId }, body: { capacity: 3 } })).statusCode, 400);
});

test('Team Finder - a student in a team cannot post as looking for one', async (t) => {
  const state = setup(t, { courses: everyone() });
  await createTeam(ALI);
  const res = await seek(ALI);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'ALREADY_IN_TEAM');
  assert.equal(state.db.seekers.length, 0);
});

test('Team Finder - stopping the search removes the post and cancels pending invites', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  await seek(SARA);
  const sent = (await invite(ALI, team.id, SARA)).body.request;
  const res = await call(api.stopSeeking, SARA, { params: { courseId: CSEN.courseId } });
  assert.deepEqual(res.body, { seeking: false });
  assert.equal(state.db.seekers.length, 0);
  assert.equal(requestDoc(state, sent.id).cancelReason, 'STOPPED_SEEKING');
  assert.equal((await call(api.stopSeeking, SARA, { params: { courseId: CSEN.courseId } })).statusCode, 200, 'repeat is harmless');
});

// ---- Join requests ------------------------------------------------------------------------------

test('Team Finder - a join request tells the leader once', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  const res = await join(SARA, team.id, 'I know Verilog');
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.request.kind, 'JOIN');
  assert.equal(res.body.request.status, 'PENDING');
  assert.equal(res.body.request.message, 'I know Verilog');
  assert.deepEqual(state.notifications, [{
    recipient: ALI._id, type: 'TEAM_JOIN_REQUESTED', title: 'New join request',
    message: 'Sara (61-2) asked to join your CSEN701 team.', link: '/teams',
  }]);
});

test('Team Finder - a second pending request to the same team is refused and notifies nobody', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  await join(SARA, team.id);
  const again = await join(SARA, team.id);
  assert.equal(again.statusCode, 409);
  assert.equal(again.body.code, 'REQUEST_ALREADY_PENDING');
  assert.equal(state.notifications.length, 1);
  await seek(OMAR);
  await invite(ALI, team.id, OMAR);
  assert.equal((await join(OMAR, team.id)).body.code, 'REQUEST_ALREADY_PENDING', 'a pending invite also blocks a request');
});

test('Team Finder - a rejected or withdrawn request can be sent again', async (t) => {
  setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  await decide('rejectRequest', ALI, (await join(SARA, team.id)).body.request.id);
  const second = await join(SARA, team.id);
  assert.equal(second.statusCode, 201);
  await decide('withdrawRequest', SARA, second.body.request.id);
  assert.equal((await join(SARA, team.id)).statusCode, 201);
});

test('Team Finder - joining your own team or a full team is refused', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI, 2)).body.team;
  assert.equal((await join(ALI, team.id)).body.code, 'ALREADY_IN_TEAM');
  await decide('acceptRequest', ALI, (await join(SARA, team.id)).body.request.id);
  const full = await join(OMAR, team.id);
  assert.equal(full.statusCode, 409);
  assert.equal(full.body.code, 'TEAM_FULL');
  assert.equal(state.db.requests.filter((row) => row.status === 'PENDING').length, 0);
});

// ---- Accepting, rejecting and withdrawing -------------------------------------------------------

test('Team Finder - the leader accepts: the student joins, stops seeking and other requests in the course close', async (t) => {
  const state = setup(t, { courses: everyone([CSEN, DMET]) });
  const team = (await createTeam(ALI, 4)).body.team;
  const other = (await createTeam(OMAR, 4)).body.team;
  const dmetTeam = (await createTeam(HANA, 4, DMET)).body.team;
  await seek(SARA);
  const request = (await join(SARA, team.id)).body.request;
  const otherRequest = (await join(SARA, other.id)).body.request;
  const dmetRequest = (await join(SARA, dmetTeam.id)).body.request;
  state.notifications.length = 0;
  const res = await decide('acceptRequest', ALI, request.id);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.request.status, 'ACCEPTED');
  assert.equal(res.body.team.memberCount, 2);
  assert.equal(teamDoc(state, team.id).members.length, 2);
  assert.equal(state.db.seekers.length, 0);
  assert.equal(requestDoc(state, otherRequest.id).status, 'CANCELLED');
  assert.equal(requestDoc(state, dmetRequest.id).status, 'PENDING');
  assert.deepEqual(state.notifications, [{
    recipient: SARA._id, type: 'TEAM_REQUEST_ACCEPTED', title: 'Join request accepted', message: 'You joined a CSEN701 team.', link: '/teams',
  }]);
});

test('Team Finder - only the leader accepts a join request; strangers cannot see it', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  const request = (await join(SARA, team.id)).body.request;
  const self = await decide('acceptRequest', SARA, request.id);
  assert.equal(self.statusCode, 403);
  assert.equal(self.body.code, 'NOT_ALLOWED');
  const stranger = await decide('acceptRequest', OMAR, request.id);
  assert.equal(stranger.statusCode, 404);
  assert.equal(stranger.body.code, 'REQUEST_NOT_FOUND');
  assert.equal((await decide('acceptRequest', ALI, idOf(oid(998)))).statusCode, 404);
  assert.equal(teamDoc(state, team.id).members.length, 1);
});

test('Team Finder - the last place filled closes the team, cancels the rest and tells every member', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI, 3)).body.team;
  await decide('acceptRequest', ALI, (await join(SARA, team.id)).body.request.id);
  const omar = (await join(OMAR, team.id)).body.request;
  const hana = (await join(HANA, team.id)).body.request;
  await seek(YARA);
  const yaraInvite = (await invite(ALI, team.id, YARA)).body.request;
  state.notifications.length = 0;
  const res = await decide('acceptRequest', ALI, omar.id);
  assert.equal(res.body.team.status, 'FULL');
  assert.equal(res.body.team.openSpots, 0);
  assert.equal(requestDoc(state, hana.id).cancelReason, 'TEAM_FULL');
  assert.equal(requestDoc(state, yaraInvite.id).cancelReason, 'TEAM_FULL');
  assert.deepEqual(types(state), [
    `TEAM_REQUEST_ACCEPTED->${idOf(OMAR._id)}`,
    `TEAM_FULL->${idOf(ALI._id)}`, `TEAM_FULL->${idOf(SARA._id)}`, `TEAM_FULL->${idOf(OMAR._id)}`,
  ]);
  assert.equal((await decide('acceptRequest', ALI, hana.id)).body.code, 'REQUEST_NOT_PENDING');
});

test('Team Finder - two accepts for the last place at the same moment: exactly one wins', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI, 2)).body.team;
  await seek(OMAR);
  const sara = (await join(SARA, team.id)).body.request;
  const omarInvite = (await invite(ALI, team.id, OMAR)).body.request;
  const results = await Promise.all([decide('acceptRequest', ALI, sara.id), decide('acceptRequest', OMAR, omarInvite.id)]);
  assert.deepEqual(results.map((res) => res.statusCode).sort(), [200, 409]);
  assert.equal(results.find((res) => res.statusCode === 409).body.code, 'TEAM_FULL');
  assert.equal(teamDoc(state, team.id).members.length, 2);
  assert.equal(state.db.memberships.length, 2, 'the loser has no membership left behind');
});

test('Team Finder - if the free place is gone at the final update, the whole accept is rolled back', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI, 3)).body.team;
  await seek(SARA);
  const request = (await join(SARA, team.id)).body.request;
  const original = Team.findOneAndUpdate;
  t.mock.method(Team, 'findOneAndUpdate', async (filter, ...rest) => (filter.$expr ? null : original(filter, ...rest)));
  const res = await decide('acceptRequest', ALI, request.id);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'TEAM_FULL');
  assert.equal(state.db.memberships.length, 1);
  assert.equal(state.db.seekers.length, 1);
  assert.equal(requestDoc(state, request.id).status, 'PENDING');
});

test('Team Finder - a request is decided once: repeats and simultaneous decisions are refused', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI, 4)).body.team;
  const request = (await join(SARA, team.id)).body.request;
  const [first, second] = await Promise.all([decide('acceptRequest', ALI, request.id), decide('acceptRequest', ALI, request.id)]);
  assert.deepEqual([first.statusCode, second.statusCode].sort(), [200, 409]);
  assert.equal(teamDoc(state, team.id).members.length, 2);
  for (const action of ['acceptRequest', 'rejectRequest']) {
    const res = await decide(action, ALI, request.id);
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, 'REQUEST_NOT_PENDING');
  }
  const withdrawn = (await join(OMAR, team.id)).body.request;
  const [withdraw, accept] = await Promise.all([decide('withdrawRequest', OMAR, withdrawn.id), decide('acceptRequest', ALI, withdrawn.id)]);
  assert.deepEqual([withdraw.statusCode, accept.statusCode].sort(), [200, 409]);
});

test('Team Finder - rejecting tells the student without a reason; only the leader rejects a join request', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  const request = (await join(SARA, team.id)).body.request;
  assert.equal((await decide('rejectRequest', SARA, request.id)).statusCode, 403);
  state.notifications.length = 0;
  const res = await decide('rejectRequest', ALI, request.id);
  assert.equal(res.body.request.status, 'REJECTED');
  assert.deepEqual(state.notifications, [{
    recipient: SARA._id, type: 'TEAM_REQUEST_REJECTED', title: 'Join request not accepted',
    message: 'Your request to join a CSEN701 team was not accepted.', link: '/teams',
  }]);
  assert.equal(teamDoc(state, team.id).members.length, 1);
});

test('Team Finder - the student withdraws a join request, the leader withdraws an invite, nobody is told', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  const request = (await join(SARA, team.id)).body.request;
  await seek(OMAR);
  const sent = (await invite(ALI, team.id, OMAR)).body.request;
  state.notifications.length = 0;
  assert.equal((await decide('withdrawRequest', ALI, request.id)).statusCode, 403);
  assert.equal((await decide('withdrawRequest', OMAR, sent.id)).statusCode, 403);
  assert.equal((await decide('withdrawRequest', SARA, request.id)).body.request.status, 'WITHDRAWN');
  assert.equal((await decide('withdrawRequest', ALI, sent.id)).body.request.status, 'WITHDRAWN');
  assert.deepEqual(state.notifications, []);
});

test('Team Finder - a student who dropped the course or was deactivated cannot be accepted', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  const sara = (await join(SARA, team.id)).body.request;
  const omar = (await join(OMAR, team.id)).body.request;
  state.courses[idOf(SARA._id)] = [];
  const dropped = await decide('acceptRequest', ALI, sara.id);
  assert.equal(dropped.statusCode, 409);
  assert.equal(dropped.body.code, 'STUDENT_NOT_IN_COURSE');
  state.users = state.users.map((user) => (eq(user._id, OMAR._id) ? { ...user, isActive: false } : user));
  const inactive = await decide('acceptRequest', ALI, omar.id);
  assert.equal(inactive.statusCode, 409);
  assert.equal(inactive.body.code, 'STUDENT_UNAVAILABLE');
  assert.equal(teamDoc(state, team.id).members.length, 1);
});

// ---- Invites ------------------------------------------------------------------------------------

test('Team Finder - the leader invites a student who is looking; the student is told once', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  await seek(SARA);
  const res = await invite(ALI, team.id, SARA, 'join us!');
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.request.kind, 'INVITE');
  assert.equal(res.body.request.studentId, idOf(SARA._id));
  assert.deepEqual(state.notifications, [{
    recipient: SARA._id, type: 'TEAM_INVITE_RECEIVED', title: 'Team invite',
    message: 'Ali (61-1) invited you to their CSEN701 team.', link: '/teams',
  }]);
});

test('Team Finder - invites are refused for non-leaders, yourself, unknown, non-seeking, busy or other-course students', async (t) => {
  const state = setup(t, { courses: { ...everyone(), [idOf(NOUR._id)]: [DMET] } });
  const team = (await createTeam(ALI)).body.team;
  await decide('acceptRequest', ALI, (await join(SARA, team.id)).body.request.id);
  await createTeam(OMAR);
  await seek(HANA);
  const cases = [
    [await invite(SARA, team.id, HANA), 403, 'NOT_TEAM_LEADER'],
    [await invite(ALI, team.id, ALI), 400, 'INVALID_REQUEST'],
    [await invite(ALI, team.id, { _id: oid(997) }), 404, 'STUDENT_NOT_FOUND'],
    [await invite(ALI, team.id, STAFF), 404, 'STUDENT_NOT_FOUND'],
    [await invite(ALI, team.id, YARA), 409, 'STUDENT_NOT_SEEKING'],
    [await invite(ALI, team.id, OMAR), 409, 'ALREADY_IN_TEAM'],
    [await invite(ALI, team.id, SARA), 409, 'ALREADY_IN_TEAM'],
    [await invite(ALI, team.id, NOUR), 409, 'STUDENT_NOT_IN_COURSE'],
    [await call(api.inviteStudent, ALI, { params: { teamId: team.id }, body: { studentId: 'bad' } }), 400, 'INVALID_REQUEST'],
  ];
  for (const [res, status, code] of cases) {
    assert.equal(res.statusCode, status, code);
    assert.equal(res.body.code, code);
  }
  assert.equal(state.notifications.filter((row) => row.type === 'TEAM_INVITE_RECEIVED').length, 0);
});

test('Team Finder - accepting an invite joins the team, tells the leader and closes other invites', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  const other = (await createTeam(OMAR)).body.team;
  await seek(SARA);
  const fromAli = (await invite(ALI, team.id, SARA)).body.request;
  const fromOmar = (await invite(OMAR, other.id, SARA)).body.request;
  assert.equal((await decide('acceptRequest', ALI, fromAli.id)).statusCode, 403, 'the leader cannot accept for the student');
  state.notifications.length = 0;
  const res = await decide('acceptRequest', SARA, fromAli.id);
  assert.equal(res.statusCode, 200);
  assert.equal(teamDoc(state, team.id).members.length, 2);
  assert.equal(state.db.seekers.length, 0);
  assert.equal(requestDoc(state, fromOmar.id).cancelReason, 'JOINED_A_TEAM');
  assert.deepEqual(state.notifications, [{
    recipient: ALI._id, type: 'TEAM_REQUEST_ACCEPTED', title: 'Invite accepted',
    message: 'Sara (61-2) accepted your invite and joined your CSEN701 team.', link: '/teams',
  }]);
});

test('Team Finder - declining an invite tells the leader', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  await seek(SARA);
  const sent = (await invite(ALI, team.id, SARA)).body.request;
  assert.equal((await decide('rejectRequest', ALI, sent.id)).statusCode, 403);
  state.notifications.length = 0;
  assert.equal((await decide('rejectRequest', SARA, sent.id)).body.request.status, 'REJECTED');
  assert.deepEqual(types(state), [`TEAM_INVITE_DECLINED->${idOf(ALI._id)}`]);
  assert.equal(state.db.seekers.length, 1, 'still looking after declining');
});

// ---- Leaving and closing ------------------------------------------------------------------------

test('Team Finder - a member leaving a full team reopens it', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI, 2)).body.team;
  await decide('acceptRequest', ALI, (await join(SARA, team.id)).body.request.id);
  assert.equal(teamDoc(state, team.id).status, 'FULL');
  const res = await call(api.leaveTeam, SARA, { params: { teamId: team.id } });
  assert.equal(res.body.team.status, 'OPEN');
  assert.equal(res.body.newLeaderId, null);
  assert.equal(state.db.memberships.length, 1);
  assert.equal((await seek(SARA)).statusCode, 200, 'free to look again');
});

test('Team Finder - when the leader leaves, the member who joined earliest leads', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI, 5)).body.team;
  await decide('acceptRequest', ALI, (await join(SARA, team.id)).body.request.id);
  await decide('acceptRequest', ALI, (await join(OMAR, team.id)).body.request.id);
  const pending = (await join(HANA, team.id)).body.request;
  const res = await call(api.leaveTeam, ALI, { params: { teamId: team.id } });
  assert.equal(res.body.newLeaderId, idOf(SARA._id));
  assert.equal(teamDoc(state, team.id).leader.toString(), idOf(SARA._id));
  assert.equal(requestDoc(state, pending.id).status, 'PENDING', 'the new leader can still answer it');
  assert.equal((await decide('acceptRequest', SARA, pending.id)).statusCode, 200);
  assert.equal((await decide('acceptRequest', ALI, pending.id)).statusCode, 404, 'the old leader no longer sees it');
});

test('Team Finder - the last member leaving deletes the team and cancels what is pending', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  const pending = (await join(SARA, team.id)).body.request;
  const res = await call(api.leaveTeam, ALI, { params: { teamId: team.id } });
  assert.deepEqual(res.body, { team: null, deleted: true, newLeaderId: null });
  assert.equal(state.db.teams.length, 0);
  assert.equal(state.db.memberships.length, 0);
  assert.equal(requestDoc(state, pending.id).cancelReason, 'TEAM_CLOSED');
});

test('Team Finder - a non-member cannot leave', async (t) => {
  setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  const res = await call(api.leaveTeam, SARA, { params: { teamId: team.id } });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'NOT_TEAM_MEMBER');
});

test('Team Finder - only the leader deletes the team; members are freed and pending requests close', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  await decide('acceptRequest', ALI, (await join(SARA, team.id)).body.request.id);
  const pending = (await join(OMAR, team.id)).body.request;
  assert.equal((await call(api.deleteTeam, SARA, { params: { teamId: team.id } })).statusCode, 403);
  const res = await call(api.deleteTeam, ALI, { params: { teamId: team.id } });
  assert.deepEqual(res.body, { deleted: true });
  assert.equal(state.db.teams.length, 0);
  assert.equal(state.db.memberships.length, 0);
  assert.equal(requestDoc(state, pending.id).cancelReason, 'TEAM_CLOSED');
  assert.equal((await createTeam(SARA)).statusCode, 201, 'a freed member can start a new team');
});

test('Team Finder - an edit based on an old read is refused with 409 TEAM_CHANGED', async (t) => {
  const state = setup(t, { courses: everyone() });
  const team = (await createTeam(ALI)).body.team;
  const original = Team.findOneAndUpdate;
  t.mock.method(Team, 'findOneAndUpdate', async (filter, ...rest) => ('revision' in filter ? null : original(filter, ...rest)));
  const res = await call(api.updateTeam, ALI, { params: { teamId: team.id }, body: { capacity: 5 } });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'TEAM_CHANGED');
  assert.equal(teamDoc(state, team.id).capacity, 3);
});

// ---- Dropped courses ----------------------------------------------------------------------------

test('Team Finder - a student who dropped a course leaves its team, post and requests when opening Team Finder', async (t) => {
  const state = setup(t, { courses: everyone([CSEN, DMET]) });
  const team = (await createTeam(ALI, 4)).body.team;
  await decide('acceptRequest', ALI, (await join(SARA, team.id)).body.request.id);
  const other = (await createTeam(OMAR, 4, DMET)).body.team;
  await seek(ALI, DMET);
  const pending = (await join(ALI, other.id)).body.request;
  const kept = (await createTeam(HANA, 3, CSEN)).body.team;
  state.courses[idOf(ALI._id)] = [];
  const res = await call(api.listMyCourses, ALI);
  assert.deepEqual(res.body.courses, []);
  assert.equal(teamDoc(state, team.id).leader.toString(), idOf(SARA._id));
  assert.equal(teamDoc(state, team.id).members.length, 1);
  assert.equal(state.db.seekers.length, 0);
  assert.equal(requestDoc(state, pending.id).cancelReason, 'LEFT_COURSE');
  assert.ok(teamDoc(state, kept.id), 'other students are untouched');
});

// ---- Board, my courses and my teams -------------------------------------------------------------

test('Team Finder - the board lists open teams and other seekers, never emails', async (t) => {
  const state = setup(t, { courses: everyone(), groups: { [idOf(ALI._id)]: { groupNumber: 1, tutorialNumber: 2 } } });
  const open = (await createTeam(ALI, 4, CSEN, { note: 'web project' })).body.team;
  const full = (await createTeam(OMAR, 2)).body.team;
  await decide('acceptRequest', OMAR, (await join(HANA, full.id)).body.request.id);
  await seek(SARA, CSEN, 'C and Python');
  await seek(YARA);
  const mine = (await join(YARA, open.id)).body.request;
  const res = await call(api.getCourseBoard, YARA, { params: { courseId: CSEN.courseId } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.course, { id: CSEN.courseId, code: 'CSEN701', name: 'Embedded Systems' });
  assert.deepEqual(res.body.teams.map((team) => team.id), [open.id], 'full teams are not listed');
  assert.equal(res.body.teams[0].note, 'web project');
  assert.equal(res.body.teams[0].openSpots, 3);
  assert.deepEqual(res.body.teams[0].myPendingRequest, { id: mine.id, kind: 'JOIN' });
  assert.deepEqual(res.body.teams[0].leader, { id: idOf(ALI._id), fullName: 'Ali', major: 'CSEN', semester: 7, groupNumber: 1, tutorialNumber: 2 });
  assert.deepEqual(res.body.seekers.map((row) => row.student.fullName), ['Sara'], 'you are not listed to yourself');
  assert.deepEqual(res.body.me, { teamId: null, seeking: true, seekingNote: '' });
  assert.ok(!JSON.stringify(res.body).includes('@'), 'no email on the board');
  assert.equal(state.notifications.every((row) => !row.message.includes('@')), true);
});

test('Team Finder - the same-tutorial filter keeps students of my tutorial only', async (t) => {
  setup(t, {
    courses: everyone(),
    groups: {
      [idOf(ALI._id)]: { groupNumber: 1, tutorialNumber: 2 }, [idOf(SARA._id)]: { groupNumber: 1, tutorialNumber: 2 },
      [idOf(OMAR._id)]: { groupNumber: 3, tutorialNumber: 1 }, [idOf(HANA._id)]: { groupNumber: 1, tutorialNumber: 2 },
      [idOf(YARA._id)]: { groupNumber: 3, tutorialNumber: 1 },
    },
  });
  const mineTeam = (await createTeam(SARA)).body.team;
  await createTeam(OMAR);
  await seek(HANA);
  await seek(YARA);
  const res = await call(api.getCourseBoard, ALI, { params: { courseId: CSEN.courseId }, query: { sameTutorial: 'true' } });
  assert.deepEqual(res.body.teams.map((team) => team.id), [mineTeam.id]);
  assert.deepEqual(res.body.seekers.map((row) => row.student.fullName), ['Hana']);
  const all = await call(api.getCourseBoard, ALI, { params: { courseId: CSEN.courseId }, query: { sameTutorial: 'false' } });
  assert.equal(all.body.teams.length, 2);
  const advising = await call(api.getCourseBoard, MONA, { params: { courseId: CSEN.courseId }, query: { sameTutorial: 'true' } });
  assert.equal(advising.statusCode, 409);
  assert.equal(advising.body.code, 'TUTORIAL_FILTER_UNAVAILABLE');
  const bad = await call(api.getCourseBoard, ALI, { params: { courseId: CSEN.courseId }, query: { page: '2' } });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.body.code, 'INVALID_QUERY');
});

test('Team Finder - my courses show my team or search status per course', async (t) => {
  setup(t, { courses: everyone([CSEN, DMET]) });
  const team = (await createTeam(ALI, 3)).body.team;
  await seek(ALI, DMET);
  const res = await call(api.listMyCourses, ALI);
  assert.equal(res.body.term.name, 'Winter 2026');
  const [csen, dmet] = res.body.courses;
  assert.equal(csen.team.id, team.id);
  assert.equal(csen.team.isLeader, true);
  assert.equal(csen.seeking, false);
  assert.equal(dmet.team, null);
  assert.equal(dmet.seeking, true);
});

test('Team Finder - my teams show teammates with emails and split sent and received requests', async (t) => {
  setup(t, { courses: everyone([CSEN, DMET]) });
  const team = (await createTeam(ALI, 4)).body.team;
  const saraJoin = (await join(SARA, team.id)).body.request;
  await decide('acceptRequest', ALI, saraJoin.id);
  const incoming = (await join(OMAR, team.id)).body.request;
  await seek(HANA);
  const outgoingInvite = (await invite(ALI, team.id, HANA)).body.request;
  const dmetTeam = (await createTeam(YARA, 3, DMET)).body.team;
  const myJoin = (await join(ALI, dmetTeam.id)).body.request;
  const res = await call(api.getMyTeams, ALI);
  assert.equal(res.body.teams.length, 1);
  const [mine] = res.body.teams;
  assert.equal(mine.course.code, 'CSEN701');
  assert.deepEqual(mine.members.map((member) => [member.fullName, member.email, member.isLeader]), [
    ['Ali', 'ali@student.guc.edu.eg', true], ['Sara', 'sara@student.guc.edu.eg', false],
  ]);
  assert.deepEqual(res.body.requests.sent.map((row) => row.id).sort(), [outgoingInvite.id, myJoin.id].sort());
  assert.deepEqual(res.body.requests.received.map((row) => [row.id, row.status]).sort(), [[incoming.id, 'PENDING'], [saraJoin.id, 'ACCEPTED']].sort(),
    'decided requests stay in the history');
  assert.ok(res.body.requests.received.every((row) => !('email' in row.student)), 'requesters do not show emails');
  const sara = await call(api.getMyTeams, SARA);
  assert.deepEqual(sara.body.requests.received, [], 'members who are not leaders do not receive team requests');
});

// ---- Notifications never undo actions -----------------------------------------------------------

test('Team Finder - a failed notification never undoes the action', async (t) => {
  const state = setup(t, { courses: everyone(), notifyFails: true });
  const team = (await createTeam(ALI, 2)).body.team;
  const request = await join(SARA, team.id);
  assert.equal(request.statusCode, 201);
  const accepted = await decide('acceptRequest', ALI, request.body.request.id);
  assert.equal(accepted.statusCode, 200);
  assert.equal(teamDoc(state, team.id).status, 'FULL');
  assert.equal(state.db.memberships.length, 2);
});
