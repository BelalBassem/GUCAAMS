import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import preferencesRoutes from '../routes/preferencesRoutes.js';
import { authenticate } from '../config/authMiddleware.js';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import Preference from '../models/preferenceModel.js';
import LectureScheduleTemplate from '../models/lectureScheduleTemplateModel.js';

// Run with: node --import ./test/noDatabase.js --test test/req57.test.js
const STUDENT_ID = '111111111111111111111111';
const TERM_ID = '333333333333333333333333';
const MAJOR_ID = '444444444444444444444444';
const SECRET = 'req57-isolated-test-secret';
const DAY = 86400000;
const EMPTY = { days: {}, timeRanges: [], groups: [], note: '', priority: [] };
const VALID = {
  days: { MON: 'PREFER', THU: 'DAY_OFF' },
  timeRanges: [{ id: 't1', kind: 'AVOID', from: '08:15', to: '09:45' }],
  groups: ['3', '1'],
  note: 'Prefer later classes.',
  priority: ['groups', 'time:t1', 'day:THU', 'day:MON'],
};

function setup(t) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = SECRET;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  // Fail immediately on any real connection, query or write.
  const forbidden = () => { throw new Error('Database access is forbidden in Req #57 tests'); };
  t.mock.method(mongoose, 'connect', forbidden);
  t.mock.method(mongoose, 'createConnection', forbidden);
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);
  const writes = ['create', 'insertMany', 'bulkWrite', 'updateOne', 'updateMany', 'replaceOne',
    'findOneAndUpdate', 'findByIdAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findByIdAndDelete'];
  for (const model of [User, AcademicTerm, Preference, LectureScheduleTemplate]) {
    for (const method of writes) {
      if (typeof model[method] === 'function') t.mock.method(model, method, forbidden);
    }
  }

  const state = {
    user: {
      _id: STUDENT_ID,
      role: 'advising_student',
      isActive: true,
      tokenVersion: 0,
      major: MAJOR_ID,
      currentSemester: 5,
    },
    term: { _id: TERM_ID, advisingEnd: new Date(Date.now() + DAY) },
    groups: [3, 1, 2],
    saved: null,
    reads: { term: 0, student: 0, groups: 0, preference: 0 },
    upserts: [],
  };

  // requireAuth calls findById(...).select('+tokenVersion'); the controller awaits findById directly.
  t.mock.method(User, 'findById', (id) => {
    assert.equal(String(id), STUDENT_ID);
    return {
      select: async (fields) => {
        assert.equal(fields, '+tokenVersion');
        return state.user;
      },
      then: (resolve, reject) => {
        state.reads.student += 1;
        return Promise.resolve(state.user).then(resolve, reject);
      },
    };
  });
  t.mock.method(AcademicTerm, 'findOne', async (filter) => {
    assert.deepEqual(filter, { isActive: true });
    state.reads.term += 1;
    return state.term;
  });
  t.mock.method(LectureScheduleTemplate, 'distinct', async (field, filter) => {
    assert.equal(field, 'groupNumber');
    assert.deepEqual(filter, {
      academicTerm: TERM_ID,
      major: MAJOR_ID,
      semesterNumber: 5,
      publicationStatus: 'published',
    });
    state.reads.groups += 1;
    return [...state.groups];
  });
  t.mock.method(Preference, 'findOne', async (filter) => {
    assert.deepEqual(filter, { student: STUDENT_ID, term: TERM_ID });
    state.reads.preference += 1;
    return state.saved;
  });
  // Records the upsert instead of writing it. Like MongoDB's $set of the whole
  // preferences object, each save replaces the single stored record.
  t.mock.method(Preference, 'findOneAndUpdate', async (filter, update, options) => {
    state.upserts.push({ filter, update, options });
    state.saved = {
      updatedAt: new Date(Date.UTC(2027, 1, 1, 9, state.upserts.length)),
      preferences: structuredClone(update.preferences),
    };
    return state.saved;
  });

  const token = jwt.sign({ sub: STUDENT_ID, ver: 0 }, SECRET);

  function request(method, { body, authorization = `Bearer ${token}` } = {}) {
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          // Match the JSON representation received by the frontend.
          resolve({ status: this.statusCode, body: JSON.parse(JSON.stringify(payload)) });
          return this;
        },
      };
      // Router.handle receives the path after /api/preferences is mounted.
      const req = {
        method,
        url: '/me',
        body,
        get: (name) => (name.toLowerCase() === 'authorization' ? authorization : undefined),
      };
      Promise.resolve(authenticate(req, res, () => {
        preferencesRoutes.handle(req, res, (error) => {
          reject(error ?? new Error('Preferences route did not handle request'));
        });
      })).catch(reject);
    });
  }

  return { state, request };
}

test('Req #57 isolated student preferences endpoints', async (t) => {
  await t.test('production mount keeps the authenticated API path', async () => {
    // Read only; do not import server.js because it bootstraps MongoDB.
    const source = await readFile(new URL('../server.js', import.meta.url), 'utf8');
    assert.match(source, /app\.use\('\/api\/preferences', authenticate, preferencesRoutes\)/);
  });

  for (const method of ['GET', 'PUT']) {
    await t.test(`${method}: missing or invalid token is rejected`, async (t) => {
      const { state, request } = setup(t);
      for (const authorization of ['', 'Bearer invalid']) {
        assert.equal((await request(method, { authorization, body: { preferences: VALID } })).status, 401);
      }
      assert.equal(state.reads.term, 0);
    });

    await t.test(`${method}: inactive account is rejected`, async (t) => {
      const { state, request } = setup(t);
      state.user.isActive = false;
      assert.deepEqual(await request(method, { body: { preferences: VALID } }), {
        status: 403,
        body: { error: 'Account is deactivated' },
      });
      assert.equal(state.reads.term, 0);
    });

    for (const role of ['normal_student', 'advisor', 'coordinator', 'administrator']) {
      await t.test(`${method}: ${role} is forbidden`, async (t) => {
        const { state, request } = setup(t);
        state.user.role = role;
        assert.deepEqual(await request(method, { body: { preferences: VALID } }), {
          status: 403,
          body: { error: 'Access denied: only advising students can manage their preferences' },
        });
        assert.equal(state.reads.term, 0);
        assert.equal(state.upserts.length, 0);
      });
    }

    await t.test(`${method}: no active term returns 404`, async (t) => {
      const { state, request } = setup(t);
      state.term = null;
      assert.deepEqual(await request(method, { body: { preferences: VALID } }), {
        status: 404,
        body: { error: 'No active academic term found' },
      });
      assert.equal(state.upserts.length, 0);
    });
  }

  await t.test('GET with nothing submitted returns the empty default and sorted published groups', async (t) => {
    const { state, request } = setup(t);
    assert.deepEqual(await request('GET'), {
      status: 200,
      body: {
        editable: true,
        advisingDeadline: state.term.advisingEnd.toISOString(),
        updatedAt: null,
        availableGroups: [1, 2, 3],
        preferences: EMPTY,
        hasPreferences: false,
      },
    });
    assert.equal(state.reads.groups, 1);
    assert.equal(state.reads.preference, 1);
  });

  await t.test('GET returns the saved preferences and their last update time', async (t) => {
    const { state, request } = setup(t);
    state.saved = { updatedAt: new Date('2027-01-15T10:00:00.000Z'), preferences: VALID };
    const response = await request('GET');
    assert.equal(response.status, 200);
    assert.equal(response.body.updatedAt, '2027-01-15T10:00:00.000Z');
    assert.deepEqual(response.body.preferences, VALID);
    assert.equal(response.body.hasPreferences, true);
  });

  await t.test('GET reads hasPreferences from a stored record whose days are a Map', async (t) => {
    const { state, request } = setup(t);
    const stored = (days) => ({ updatedAt: new Date('2027-01-15T10:00:00.000Z'),
      preferences: { days, timeRanges: [], groups: [], note: '', priority: [] } });
    state.saved = stored(new Map([['SUN', 'AVOID']]));
    assert.equal((await request('GET')).body.hasPreferences, true);
    state.saved = stored(new Map());
    assert.equal((await request('GET')).body.hasPreferences, false);
  });

  await t.test('GET of a legacy record without a note is still read correctly', async (t) => {
    const { state, request } = setup(t);
    state.saved = { updatedAt: new Date('2027-01-15T10:00:00.000Z'),
      preferences: { days: {}, timeRanges: [], groups: [], priority: [] } };
    const response = await request('GET');
    assert.equal(response.status, 200);
    assert.equal(response.body.hasPreferences, false);
  });

  await t.test('GET with no published groups returns an empty list', async (t) => {
    const { state, request } = setup(t);
    state.groups = [];
    assert.deepEqual((await request('GET')).body.availableGroups, []);
  });

  await t.test('GET after the advising deadline is read-only', async (t) => {
    const { state, request } = setup(t);
    state.term.advisingEnd = new Date(Date.now() - DAY);
    const response = await request('GET');
    assert.equal(response.status, 200);
    assert.equal(response.body.editable, false);
  });

  await t.test('PUT upserts the student and active-term preferences and returns the saved state', async (t) => {
    const { state, request } = setup(t);
    const response = await request('PUT', { body: { preferences: VALID } });
    assert.deepEqual(response, {
      status: 200,
      body: {
        editable: true,
        advisingDeadline: state.term.advisingEnd.toISOString(),
        updatedAt: '2027-02-01T09:01:00.000Z',
        availableGroups: [1, 2, 3],
        preferences: VALID,
        hasPreferences: true,
      },
    });
    assert.deepEqual(state.upserts, [{
      filter: { student: STUDENT_ID, term: TERM_ID },
      update: { preferences: VALID },
      options: { upsert: true, returnDocument: 'after', runValidators: true },
    }]);
  });

  await t.test('PUT updates an existing submission', async (t) => {
    const { state, request } = setup(t);
    state.saved = { updatedAt: new Date('2027-01-15T10:00:00.000Z'), preferences: VALID };
    const updated = { ...VALID, note: 'Updated note.', priority: ['day:MON', 'groups', 'time:t1', 'day:THU'] };
    const response = await request('PUT', { body: { preferences: updated } });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.preferences, updated);
    assert.equal(state.upserts.length, 1);
  });

  // Every field is optional; empty means no preferences.
  for (const [name, preferences] of [
    ['an empty object', {}],
    ['every field explicitly empty', EMPTY],
    ['a whitespace-only note', { note: '   ' }],
  ]) {
    await t.test(`PUT accepts ${name} as no preferences`, async (t) => {
      const { state, request } = setup(t);
      const response = await request('PUT', { body: { preferences } });
      assert.equal(response.status, 200);
      assert.equal(response.body.hasPreferences, false);
      assert.deepEqual(response.body.preferences, EMPTY);
      assert.deepEqual(state.upserts[0].update, { preferences: EMPTY });
    });
  }

  for (const [name, preferences] of [
    ['only a preferred day', { days: { MON: 'PREFER' } }],
    ['only an avoided day', { days: { SAT: 'AVOID' } }],
    ['only a day off', { days: { THU: 'DAY_OFF' } }],
    ['only a preferred time range', { timeRanges: [{ id: 't1', kind: 'PREFER', from: '08:15', to: '09:45' }] }],
    ['only an avoided time range', { timeRanges: [{ id: 't1', kind: 'AVOID', from: '14:45', to: '16:15' }] }],
    ['only a preferred group', { groups: ['2'] }],
    ['only a note', { note: 'Morning classes please.' }],
    ['preferences without any priority', { days: { MON: 'PREFER' }, groups: ['1'] }],
  ]) {
    await t.test(`PUT accepts ${name}`, async (t) => {
      const { state, request } = setup(t);
      const response = await request('PUT', { body: { preferences } });
      assert.equal(response.status, 200);
      assert.equal(response.body.hasPreferences, true);
      assert.deepEqual(response.body.preferences, { ...EMPTY, ...preferences });
      assert.equal(state.upserts.length, 1);
    });
  }

  await t.test('PUT stores the trimmed note and drops the server range _id sent back', async (t) => {
    const { state, request } = setup(t);
    const preferences = { note: '  Hello  ',
      timeRanges: [{ _id: 'abc', id: 't1', kind: 'PREFER', from: '08:15', to: '09:45' }] };
    assert.equal((await request('PUT', { body: { preferences } })).status, 200);
    assert.deepEqual(state.upserts[0].update.preferences, { ...EMPTY, note: 'Hello',
      timeRanges: [{ id: 't1', kind: 'PREFER', from: '08:15', to: '09:45' }] });
  });

  await t.test('the latest save always determines the current state', async (t) => {
    const { state, request } = setup(t);
    const steps = [
      [{}, false, EMPTY],
      [{ days: { MON: 'PREFER' }, priority: ['day:MON'] }, true, { ...EMPTY, days: { MON: 'PREFER' }, priority: ['day:MON'] }],
      [EMPTY, false, EMPTY],
      [{ groups: ['2'] }, true, { ...EMPTY, groups: ['2'] }],
      [{ note: 'Only a note now.' }, true, { ...EMPTY, note: 'Only a note now.' }],
      [{}, false, EMPTY],
    ];
    for (const [index, [preferences, hasPreferences, expected]] of steps.entries()) {
      const saved = await request('PUT', { body: { preferences } });
      assert.equal(saved.status, 200);
      assert.equal(saved.body.hasPreferences, hasPreferences, `PUT step ${index + 1}`);
      const current = await request('GET');
      assert.equal(current.body.hasPreferences, hasPreferences, `GET step ${index + 1}`);
      assert.deepEqual(current.body.preferences, expected, `GET step ${index + 1}`);
      assert.equal(current.body.updatedAt, saved.body.updatedAt);
    }
    // One record per student and term, always fully replaced.
    assert.equal(state.upserts.length, steps.length);
    for (const upsert of state.upserts) assert.deepEqual(upsert.filter, { student: STUDENT_ID, term: TERM_ID });
  });

  for (const [name, body] of [
    ['a missing preferences field', {}],
    ['a missing body', undefined],
    ['null preferences', { preferences: null }],
    ['a list', { preferences: [] }],
    ['text', { preferences: 'MON' }],
    ['a number', { preferences: 5 }],
  ]) {
    await t.test(`PUT rejects ${name} and keeps the saved preferences`, async (t) => {
      const { state, request } = setup(t);
      state.saved = { updatedAt: new Date('2027-01-15T10:00:00.000Z'), preferences: VALID };
      const response = await request('PUT', { body });
      assert.equal(response.status, 400);
      assert.equal(typeof response.body.error, 'string');
      assert.equal(state.upserts.length, 0);
      assert.deepEqual((await request('GET')).body.preferences, VALID);
    });
  }

  const range = (fields) => ({ id: 't1', kind: 'PREFER', from: '08:15', to: '09:45', ...fields });
  for (const [name, preferences, error] of [
    ['more than 2 days off', { days: { MON: 'DAY_OFF', TUE: 'DAY_OFF', WED: 'DAY_OFF' } }, 'You can ask for at most 2 days off'],
    ['more than 3 groups', { groups: ['1', '2', '3', '4'] }, 'You can choose at most 3 preferred groups'],
    ['a range ending before it starts', { timeRanges: [range({ from: '10:00', to: '08:15' })] },
      'Time range t1 is invalid: end time must be after start time'],
    ['a range ending when it starts', { timeRanges: [range({ id: 't2', from: '08:15', to: '08:15' })] },
      'Time range t2 is invalid: end time must be after start time'],
    ['an unknown preference field', { colour: 'red' }, 'Unknown preference field: colour'],
    ['days that are not an object', { days: ['MON'] }, 'days must be an object'],
    ['an unknown day', { days: { FRI: 'PREFER' } }, 'Unknown day: FRI'],
    ['an unknown day choice', { days: { MON: 'BANANA' } }, 'Day MON must be one of PREFER, AVOID, DAY_OFF'],
    ['a null day choice', { days: { MON: null } }, 'Day MON must be one of PREFER, AVOID, DAY_OFF'],
    ['time ranges that are not a list', { timeRanges: {} }, 'timeRanges must be a list'],
    ['a time range that is not an object', { timeRanges: ['08:15'] }, 'Each time range must be an object'],
    ['an extra time-range field', { timeRanges: [range({ room: 'C7' })] }, 'A time range may only contain id, kind, from and to'],
    ['a time range without an id', { timeRanges: [range({ id: ' ' })] }, 'Each time range needs an id'],
    ['a duplicate time-range id', { timeRanges: [range(), range({ from: '10:00', to: '11:30' })] }, 'Time range t1 is listed twice'],
    ['an unknown time-range kind', { timeRanges: [range({ kind: 'BOGUS' })] }, 'Time range t1 kind must be one of PREFER, AVOID'],
    ['a missing time-range kind', { timeRanges: [range({ kind: undefined })] }, 'Time range t1 kind must be one of PREFER, AVOID'],
    ['a malformed time', { timeRanges: [range({ from: 'aa', to: 'zz' })] }, 'Time range t1 times must use HH:mm'],
    ['an out-of-range time', { timeRanges: [range({ to: '24:00' })] }, 'Time range t1 times must use HH:mm'],
    ['groups that are not a list', { groups: 'abc' }, 'groups must be a list'],
    ['a numeric group', { groups: [2] }, 'Each preferred group must be a positive group number'],
    ['a non-numeric group', { groups: ['A'] }, 'Each preferred group must be a positive group number'],
    ['group zero', { groups: ['0'] }, 'Each preferred group must be a positive group number'],
    ['a duplicate group', { groups: ['2', '2'] }, 'A preferred group is listed twice'],
    ['a note that is not text', { note: 42 }, 'note must be text'],
    ['a note over 500 characters', { note: 'x'.repeat(501) }, 'The note can be at most 500 characters'],
    ['priority that is not a list', { priority: 'groups' }, 'priority must be a list'],
    ['priority for an unsubmitted day', { days: { MON: 'PREFER' }, priority: ['day:TUE'] },
      'Priority entry day:TUE does not match a submitted preference'],
    ['priority for an unknown time range', { timeRanges: [range()], priority: ['time:t9'] },
      'Priority entry time:t9 does not match a submitted preference'],
    ['priority for groups when none were chosen', { priority: ['groups'] },
      'Priority entry groups does not match a submitted preference'],
    ['a non-text priority entry', { groups: ['1'], priority: [1] }, 'Priority entry 1 does not match a submitted preference'],
    ['a duplicate priority entry', { groups: ['1'], priority: ['groups', 'groups'] }, 'A priority entry is listed twice'],
  ]) {
    await t.test(`PUT rejects ${name} without saving`, async (t) => {
      const { state, request } = setup(t);
      assert.deepEqual(await request('PUT', { body: { preferences } }), { status: 400, body: { error } });
      assert.equal(state.upserts.length, 0);
    });
  }

  await t.test('PUT rejects invalid values when updating an existing record and keeps it', async (t) => {
    const { state, request } = setup(t);
    state.saved = { updatedAt: new Date('2027-01-15T10:00:00.000Z'), preferences: VALID };
    const response = await request('PUT', { body: { preferences: { ...VALID, note: 'x'.repeat(501) } } });
    assert.equal(response.status, 400);
    assert.equal(state.upserts.length, 0);
    assert.deepEqual((await request('GET')).body.preferences, VALID);
  });

  await t.test('PUT accepts the exact limits: 2 days off, 3 groups and a 500-character note', async (t) => {
    const { state, request } = setup(t);
    const preferences = { days: { MON: 'DAY_OFF', TUE: 'DAY_OFF' }, groups: ['1', '2', '3'], note: 'x'.repeat(500) };
    assert.equal((await request('PUT', { body: { preferences } })).status, 200);
    assert.equal(state.upserts.length, 1);
  });

  for (const [name, offset] of [['after', -DAY], ['exactly at', 0]]) {
    await t.test(`PUT ${name} the advising deadline returns 403 without saving`, async (t) => {
      const { state, request } = setup(t);
      state.term.advisingEnd = new Date(Date.now() + offset);
      assert.deepEqual(await request('PUT', { body: { preferences: VALID } }), {
        status: 403,
        body: { error: 'The advising deadline has passed; preferences can no longer be changed' },
      });
      assert.equal(state.upserts.length, 0);
    });
  }

  await t.test('connection, query and write guards are active', async (t) => {
    setup(t);
    assert.throws(() => mongoose.connect('mongodb://forbidden'), /forbidden/);
    assert.throws(() => mongoose.createConnection('mongodb://forbidden'), /forbidden/);
    assert.throws(() => User.find().exec(), /forbidden/);
    for (const model of [User, AcademicTerm, LectureScheduleTemplate]) {
      assert.throws(() => model.create({}), /forbidden/);
      assert.throws(() => model.updateOne({}, {}), /forbidden/);
      assert.throws(() => model.deleteMany({}), /forbidden/);
    }
    assert.throws(() => Preference.deleteMany({}), /forbidden/);
  });
});
