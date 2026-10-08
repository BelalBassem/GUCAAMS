import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import studentDataRoutes from '../routes/studentDataRoutes.js';
import { authenticate } from '../config/authMiddleware.js';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import Preference from '../models/preferenceModel.js';

const CALLER_ID = '111111111111111111111111';
const STUDENT_ID = '222222222222222222222222';
const TERM_ID = '333333333333333333333333';
const OTHER_ADVISOR_ID = '444444444444444444444444';
const SECRET = 'req58-isolated-test-secret';

function setup(t) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = SECRET;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  // Fail immediately if any code attempts a real database connection/query.
  const unexpectedDatabaseAccess = () => {
    throw new Error('Real database access is forbidden in Req #58 tests');
  };
  t.mock.method(mongoose, 'connect', unexpectedDatabaseAccess);
  t.mock.method(mongoose, 'createConnection', unexpectedDatabaseAccess);
  t.mock.method(mongoose.Query.prototype, 'exec', unexpectedDatabaseAccess);

  const state = {
    caller: {
      _id: CALLER_ID,
      role: 'advisor',
      isActive: true,
      tokenVersion: 0,
      advisingMembership: { isMember: true },
    },
    student: {
      _id: STUDENT_ID,
      role: 'advising_student',
      assignedAdvisor: OTHER_ADVISOR_ID,
    },
    term: {
      _id: TERM_ID,
      advisingEnd: new Date('2027-03-01T12:00:00.000Z'),
    },
    preference: {
      updatedAt: new Date('2027-02-01T09:30:00.000Z'),
      preferences: {
        days: { MON: 'PREFER', THU: 'DAY_OFF' },
        timeRanges: [
          { id: 't1', kind: 'AVOID', from: '08:00', to: '10:00' },
        ],
        groups: ['14', '12'],
        note: 'Prefer later classes.',
        priority: ['groups', 'time:t1', 'day:THU', 'day:MON'],
      },
    },
    targetReads: 0,
    termReads: 0,
    preferenceReads: 0,
  };

  t.mock.method(User, 'findById', (id) => ({
    select: async (fields) => {
      if (fields === '+tokenVersion') {
        assert.equal(String(id), CALLER_ID);
        return state.caller;
      }
      assert.equal(fields, 'role');
      assert.equal(String(id), STUDENT_ID);
      state.targetReads += 1;
      return state.student;
    },
  }));

  t.mock.method(AcademicTerm, 'findOne', async (filter) => {
    assert.deepEqual(filter, { isActive: true });
    state.termReads += 1;
    return state.term;
  });

  t.mock.method(Preference, 'findOne', async (filter) => {
    assert.deepEqual(filter, {
      student: STUDENT_ID,
      term: TERM_ID,
    });
    state.preferenceReads += 1;
    return state.preference;
  });

  const token = jwt.sign({ sub: CALLER_ID, ver: 0 }, SECRET);

  function request({
    studentId = STUDENT_ID,
    authorization = `Bearer ${token}`,
  } = {}) {
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(body) {
          // Match the JSON representation received by the frontend.
          resolve({
            status: this.statusCode,
            body: JSON.parse(JSON.stringify(body)),
          });
          return this;
        },
      };

      // Router.handle receives the path after /api/students is mounted.
      const req = {
        method: 'GET',
        url: `/${studentId}/preferences`,
        get: (name) =>
          name.toLowerCase() === 'authorization' ? authorization : undefined,
      };

      Promise.resolve(authenticate(req, res, () => {
        studentDataRoutes.handle(req, res, (error) => {
          reject(error ?? new Error('Preferences route did not handle request'));
        });
      })).catch(reject);
    });
  }

  return { state, request };
}

test('Req #58 isolated staff preferences endpoint', async (t) => {
  await t.test('production mount preserves the authenticated API path', async () => {
    // Read only; do not import server.js because it bootstraps MongoDB.
    const source = await readFile(new URL('../server.js', import.meta.url), 'utf8');
    assert.match(
      source,
      /app\.use\('\/api\/students', authenticate, studentDataRoutes\)/,
    );
  });

  const accessCases = [
    ['member Advisor', 'advisor', { isMember: true }, 200],
    ['staff not in the advising system', 'staff', undefined, 403],
    ['Advisor (role advisor means currently in the advising system)', 'advisor', undefined, 200],
    ['Coordinator without membership', 'coordinator', undefined, 200],
    ['Advising Student', 'advising_student', undefined, 403],
    ['normal Student', 'normal_student', undefined, 403],
    ['Administrator', 'administrator', undefined, 403],
  ];

  for (const [name, role, membership, expectedStatus] of accessCases) {
    await t.test(`authorization: ${name}`, async (t) => {
      const { state, request } = setup(t);
      state.caller.role = role;
      state.caller.advisingMembership = membership;

      const response = await request();
      assert.equal(response.status, expectedStatus);

      if (expectedStatus === 200) {
        assert.equal(state.preferenceReads, 1);
      } else {
        assert.equal(state.targetReads, 0);
        assert.equal(state.termReads, 0);
        assert.equal(state.preferenceReads, 0);
        assert.deepEqual(response.body, {
          error: role === 'advisor'
            ? 'You are not a member of the advising system'
            : 'You do not have permission to perform this action',
        });
      }
    });
  }

  await t.test('missing or invalid authentication is rejected', async (t) => {
    const { state, request } = setup(t);
    for (const authorization of ['', 'Bearer invalid']) {
      assert.equal((await request({ authorization })).status, 401);
    }
    assert.equal(state.targetReads, 0);
  });

  await t.test('inactive Advisor is rejected by authentication', async (t) => {
    const { state, request } = setup(t);
    state.caller.isActive = false;
    assert.deepEqual(await request(), {
      status: 403,
      body: { error: 'Account is deactivated' },
    });
    assert.equal(state.targetReads, 0);
  });

  await t.test('malformed student ID returns 400 before target lookup', async (t) => {
    const { state, request } = setup(t);
    assert.deepEqual(await request({ studentId: 'not-an-object-id' }), {
      status: 400,
      body: { error: 'Invalid student ID' },
    });
    assert.equal(state.targetReads, 0);
    assert.equal(state.termReads, 0);
    assert.equal(state.preferenceReads, 0);
  });

  await t.test('nonexistent target returns 404', async (t) => {
    const { state, request } = setup(t);
    state.student = null;
    assert.deepEqual(await request(), {
      status: 404,
      body: { error: 'Student not found' },
    });
    assert.equal(state.targetReads, 1);
    assert.equal(state.termReads, 0);
    assert.equal(state.preferenceReads, 0);
  });

  for (const role of ['normal_student', 'advisor', 'coordinator', 'administrator']) {
    await t.test(`non-advising target ${role} returns 400`, async (t) => {
      const { state, request } = setup(t);
      state.student.role = role;
      assert.deepEqual(await request(), {
        status: 400,
        body: { error: 'Target user is not an advising student' },
      });
      assert.equal(state.termReads, 0);
      assert.equal(state.preferenceReads, 0);
    });
  }

  await t.test('returns the exact active-term preference response', async (t) => {
    const { state, request } = setup(t);
    const expected = JSON.parse(JSON.stringify({
      updatedAt: state.preference.updatedAt,
      advisingDeadline: state.term.advisingEnd,
      preferences: state.preference.preferences,
    }));

    const response = await request();
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, expected);
    assert.deepEqual(
      response.body.preferences.priority,
      state.preference.preferences.priority,
    );
    assert.equal(
      response.body.updatedAt,
      state.preference.updatedAt.toISOString(),
    );
    assert.equal(state.targetReads, 1);
    assert.equal(state.termReads, 1);
    assert.equal(state.preferenceReads, 1);

    // Return a newer saved state on a subsequent request.
    state.preference = {
      updatedAt: new Date('2027-02-02T10:00:00.000Z'),
      preferences: {
        ...state.preference.preferences,
        note: 'Updated submission.',
        priority: ['day:MON', 'groups', 'time:t1', 'day:THU'],
      },
    };
    const latest = await request();
    assert.equal(latest.status, 200);
    assert.deepEqual(latest.body, JSON.parse(JSON.stringify({
      updatedAt: state.preference.updatedAt,
      advisingDeadline: state.term.advisingEnd,
      preferences: state.preference.preferences,
    })));
  });

  await t.test('no preferences is a successful empty response', async (t) => {
    const { state, request } = setup(t);
    state.preference = null;
    assert.deepEqual(await request(), {
      status: 200,
      body: {
        updatedAt: null,
        advisingDeadline: state.term.advisingEnd.toISOString(),
        preferences: {
          days: {},
          timeRanges: [],
          groups: [],
          note: '',
          priority: [],
        },
      },
    });
    assert.equal(state.preferenceReads, 1);
  });

  await t.test('no active term preserves the existing 404', async (t) => {
    const { state, request } = setup(t);
    state.term = null;
    assert.deepEqual(await request(), {
      status: 404,
      body: { error: 'No active academic term found' },
    });
    assert.equal(state.preferenceReads, 0);
  });

  await t.test('member Advisor can view other Advisors’ and unassigned students', async (t) => {
    const { state, request } = setup(t);
    for (const assignedAdvisor of [OTHER_ADVISOR_ID, null]) {
      state.student.assignedAdvisor = assignedAdvisor;
      assert.equal((await request()).status, 200);
    }
    assert.equal(state.preferenceReads, 2);
  });
});
