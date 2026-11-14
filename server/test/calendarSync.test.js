import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import calendarRoutes from '../routes/calendarRoutes.js';
import { calendarSchedule } from '../controllers/calendarController.js';
import CalendarConnection from '../models/calendarConnectionModel.js';
import User from '../models/userModel.js';
import { calendarEvents, cairoDay, firstMeetingDay } from '../config/calendarEvents.js';
import { decryptToken, encryptToken } from '../config/googleCalendar.js';

// Run with: node --import ./test/noDatabase.js --test test/calendarSync.test.js
const SECRET = 'calendar-sync-isolated-test-secret';
const id = (n) => String(n).padStart(24, 'c');
const STUDENT = id(1);
const ADVISING = id(2);
const ADVISOR = id(3);
const TERM = { _id: id(9), name: 'Winter 2026',
  // Midnight in Cairo (UTC+3 in September) on Monday 21 September; the teaching week began on Saturday 19 September
  teachingStart: new Date('2026-09-20T21:00:00Z'), teachingEnd: new Date('2026-12-31T10:00:00Z') };
const session = (extra = {}) => ({ courseCode: 'CSEN 701', courseName: 'Embedded Systems', type: 'LECTURE', day: 'tuesday', slot: 1,
  weekPattern: 'EVERY_WEEK', room: 'H13', instructors: [{ name: 'Dr. Amr' }], groupNumber: 2, tutorialNumber: null, ...extra });

const ENV = { GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret',
  GOOGLE_REDIRECT_URI: 'http://localhost:5173/calendar/callback', CALENDAR_TOKEN_KEY: 'ab'.repeat(32), JWT_SECRET: SECRET };
function withEnv(t, values = ENV) {
  const previous = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  for (const key of Object.keys(ENV)) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test('#116 meetings start on their first teaching day; alternating weeks keep their parity', () => {
  const first = (day, weekPattern) => firstMeetingDay({ day, weekPattern }, '2026-09-21');
  // The week of Saturday 19 September is week 1; its Saturday and Sunday are before teaching starts
  assert.equal(first('saturday', 'EVERY_WEEK'), '2026-09-26');
  assert.equal(first('tuesday', 'EVERY_WEEK'), '2026-09-22');
  assert.equal(first('saturday', 'ODD_WEEKS'), '2026-10-03');
  assert.equal(first('wednesday', 'ODD_WEEKS'), '2026-09-23');
  assert.equal(first('saturday', 'EVEN_WEEKS'), '2026-09-26');
  assert.equal(first('monday', 'EVEN_WEEKS'), '2026-09-28');
  assert.equal(cairoDay(TERM.teachingStart), '2026-09-21');
});

test('#116 each meeting becomes a recurring event in the university timezone with its course details', () => {
  const [weekly, alternating, ...rest] = calendarEvents([
    session(),
    session({ type: 'LAB', day: 'saturday', slot: 5, weekPattern: 'ODD_WEEKS', instructors: [], room: null, tutorialNumber: 4 }),
    session({ slot: 9 }),
  ], TERM);
  assert.equal(rest.length, 0, 'a meeting without a valid slot is left out');
  assert.deepEqual(weekly, {
    summary: 'CSEN 701 Embedded Systems (Lecture)',
    location: 'H13',
    description: 'Course: CSEN 701 - Embedded Systems\nType: Lecture\nTime: 08:15-09:45 (slot 1)\nRoom: H13\nInstructor: Dr. Amr\nGroup 2\nTerm: Winter 2026',
    start: { dateTime: '2026-09-22T08:15:00', timeZone: 'Africa/Cairo' },
    end: { dateTime: '2026-09-22T09:45:00', timeZone: 'Africa/Cairo' },
    recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=1;UNTIL=20261231T235959Z'],
    extendedProperties: { private: { source: 'guc-advising-schedule', term: 'Winter 2026' } },
  });
  assert.equal(alternating.start.dateTime, '2026-10-03T15:45:00');
  assert.equal(alternating.recurrence[0], 'RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261231T235959Z');
  assert.equal(alternating.location, undefined);
  // No instructor line when none is announced
  assert.equal(alternating.description, 'Course: CSEN 701 - Embedded Systems\nType: Lab\nTime: 15:45-17:15 (slot 5)\nRoom: Not announced\nGroup 2 / Lab 4\nOdd teaching weeks\nTerm: Winter 2026');
  // A meeting whose first occurrence is after the teaching period has no event
  assert.deepEqual(calendarEvents([session()], { ...TERM, teachingEnd: new Date('2026-09-21T10:00:00Z') }), []);
});

test('#116 refresh tokens are stored encrypted', (t) => {
  withEnv(t);
  const stored = encryptToken('1//refresh-token');
  assert.doesNotMatch(stored, /refresh-token/);
  assert.notEqual(encryptToken('1//refresh-token'), stored, 'a fresh IV each time');
  assert.equal(decryptToken(stored), '1//refresh-token');
});

// A chainable, awaitable stand-in for a Mongoose query
function query(result) {
  const chain = { select: () => chain, lean: () => chain,
    then: (resolve, reject) => Promise.resolve(typeof result === 'function' ? result() : result).then(resolve, reject) };
  return chain;
}

function setup(t, { env = ENV } = {}) {
  withEnv(t, env);
  const forbidden = () => { throw new Error('Database access is forbidden in calendar tests'); };
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);

  const state = { connection: null, google: [], refreshToken: '1//refresh', nextEvent: 0, failInsertAt: null, tokenStatus: 200,
    scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.events',
    schedule: { term: TERM, sessions: [
      { ...session(), room: { roomLocation: 'H13' } },
      { ...session({ type: 'TUTORIAL', day: 'sunday', slot: 2, tutorialNumber: 4 }), room: { roomLocation: 'C7.201' } },
    ] } };
  const users = {
    [STUDENT]: { _id: STUDENT, role: 'normal_student' },
    [ADVISING]: { _id: ADVISING, role: 'advising_student' },
    [ADVISOR]: { _id: ADVISOR, role: 'advisor' },
  };
  for (const user of Object.values(users)) Object.assign(user, { isActive: true, tokenVersion: 0 });
  t.mock.method(User, 'findById', (userId) => query(users[String(userId)] ?? null));
  t.mock.method(calendarSchedule, 'read', async () => {
    if (state.schedule instanceof Error) throw state.schedule;
    return state.schedule;
  });

  const mine = (filter) => state.connection && String(state.connection.user) === String(filter.user) ? state.connection : null;
  t.mock.method(CalendarConnection, 'findOne', (filter) => query(() => mine(filter)));
  t.mock.method(CalendarConnection, 'exists', async (filter) => Boolean(mine(filter)));
  t.mock.method(CalendarConnection, 'findOneAndUpdate', (filter, update) => query(() => {
    if (filter.$or) {
      // Claiming the sync: only when no other sync is running
      const connection = mine(filter);
      if (!connection || connection.syncStartedAt) return null;
      Object.assign(connection, update.$set);
      return { ...connection, eventIds: [...connection.eventIds] };
    }
    state.connection ??= { _id: id(50), user: filter.user, eventIds: [], lastSyncedAt: null, syncStartedAt: null };
    Object.assign(state.connection, update.$set);
    return { ...state.connection };
  }));
  t.mock.method(CalendarConnection, 'updateOne', async (filter, update) => {
    if (state.connection?._id === filter._id) Object.assign(state.connection, update.$set);
    return { modifiedCount: 1 };
  });
  t.mock.method(CalendarConnection, 'deleteOne', async () => { state.connection = null; return { deletedCount: 1 }; });
  t.mock.method(CalendarConnection, 'findOneAndDelete', (filter) => query(() => {
    const connection = mine(filter);
    state.connection = null;
    return connection;
  }));

  // Google, as seen by the server
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    if (String(url).startsWith('http://127.0.0.1')) return realFetch(url, init);
    const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body) : null;
    state.google.push({ url: String(url), method: init.method, authorization: init.headers?.authorization, body });
    const reply = (status, json) => new Response(json === undefined ? null : JSON.stringify(json), { status });
    if (url === 'https://oauth2.googleapis.com/token' && body.grant_type === 'authorization_code') {
      if (body.code !== 'good-code') return reply(400, { error: 'invalid_grant' });
      const idToken = ['x', Buffer.from(JSON.stringify({ email: 'student@gmail.com' })).toString('base64url'), 'y'].join('.');
      return reply(200, { access_token: 'access-1', refresh_token: state.refreshToken, scope: state.scope, id_token: idToken });
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      return state.tokenStatus === 200 ? reply(200, { access_token: 'access-2' }) : reply(state.tokenStatus, { error: 'invalid_grant' });
    }
    if (url === 'https://oauth2.googleapis.com/revoke') return reply(200, {});
    if (init.method === 'DELETE') return reply(204);
    state.nextEvent += 1;
    if (state.nextEvent === state.failInsertAt) return reply(500, { error: 'backend' });
    return reply(200, { id: `event-${state.nextEvent}` });
  });

  const app = express();
  app.use(express.json());
  app.use('/api/calendar', calendarRoutes);
  app.use((err, req, res, next) => res.status(err.status ?? 500).json({ error: err.message }));
  const server = app.listen(0);
  t.after(() => server.close());
  const call = async (userId, method, path, body) => {
    const response = await realFetch(`http://127.0.0.1:${server.address().port}/api/calendar${path}`, {
      method,
      headers: { authorization: `Bearer ${jwt.sign({ sub: userId, ver: 0 }, SECRET)}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const stateFor = (userId) => jwt.sign({ sub: userId }, SECRET, { audience: 'calendar-oauth', expiresIn: '10m' });
  return { state, call, stateFor };
}

test('#116 only students use calendar sync; it is available once the schedule is processed', async (t) => {
  const { state, call } = setup(t);
  assert.equal((await call(ADVISOR, 'GET', '/status')).status, 403);
  const ready = await call(STUDENT, 'GET', '/status');
  assert.deepEqual(ready.body, { provider: 'GOOGLE', connected: false, accountEmail: null, lastSyncedAt: null, eventsCreated: 0,
    available: true, unavailableReason: null });
  state.schedule = Object.assign(new Error('Your schedule can be added to a calendar once it is processed'), { status: 409, code: 'SCHEDULE_NOT_PROCESSED' });
  const waiting = await call(ADVISING, 'GET', '/status');
  assert.equal(waiting.body.available, false);
  assert.equal(waiting.body.unavailableReason, 'Your schedule can be added to a calendar once it is processed');
  const notProcessed = await call(ADVISING, 'GET', '/google/auth-url');
  assert.deepEqual([notProcessed.status, notProcessed.body.code], [409, 'SCHEDULE_NOT_PROCESSED']);
});

test('#116 without Google settings the server says calendar sync is not configured', async (t) => {
  const { call } = setup(t, { env: { JWT_SECRET: SECRET } });
  assert.equal((await call(STUDENT, 'GET', '/status')).body.unavailableReason, 'Calendar sync is not configured on the server');
  const url = await call(STUDENT, 'GET', '/google/auth-url');
  assert.deepEqual([url.status, url.body.code], [503, 'CALENDAR_NOT_CONFIGURED']);
});

test('#116 the student connects through Google OAuth; only an encrypted refresh token is kept', async (t) => {
  const { state, call, stateFor } = setup(t);
  const { status, body } = await call(STUDENT, 'GET', '/google/auth-url');
  assert.equal(status, 200);
  const url = new URL(body.url);
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('client_id'), 'client-id');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:5173/calendar/callback');
  assert.equal(url.searchParams.get('scope'), 'openid email https://www.googleapis.com/auth/calendar.events');
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(jwt.verify(url.searchParams.get('state'), SECRET, { audience: 'calendar-oauth' }).sub, STUDENT);

  // Google's answer must come back to the student who started connecting
  for (const [request, code] of [[{ code: 'good-code', state: 'forged' }, 'INVALID_STATE'], [{ code: 'good-code', state: stateFor(ADVISING) }, 'INVALID_STATE'],
    [{ state: stateFor(STUDENT) }, 'ACCESS_DENIED'], [{ code: 'bad-code', state: stateFor(STUDENT) }, 'INVALID_CODE']]) {
    const refused = await call(STUDENT, 'POST', '/google/callback', request);
    assert.deepEqual([refused.status, refused.body.code], [400, code]);
  }
  state.scope = 'openid email';
  assert.equal((await call(STUDENT, 'POST', '/google/callback', { code: 'good-code', state: stateFor(STUDENT) })).body.code, 'ACCESS_DENIED');
  assert.equal(state.connection, null);

  state.scope = 'openid email https://www.googleapis.com/auth/calendar.events';
  const connected = await call(STUDENT, 'POST', '/google/callback', { code: 'good-code', state: stateFor(STUDENT) });
  assert.equal(connected.status, 200);
  assert.equal(connected.body.connected, true);
  assert.equal(connected.body.accountEmail, 'student@gmail.com');
  assert.doesNotMatch(state.connection.refreshToken, /refresh/);
  assert.equal(decryptToken(state.connection.refreshToken), '1//refresh');
  assert.equal(state.google.find((row) => row.body?.grant_type === 'authorization_code').body.redirect_uri, 'http://localhost:5173/calendar/callback');
});

test('#116 a sync replaces the previous events with recurring events for the processed schedule', async (t) => {
  const { state, call } = setup(t);
  assert.deepEqual((await call(STUDENT, 'POST', '/sync')).body.code, 'NOT_CONNECTED');
  state.connection = { _id: id(50), user: STUDENT, accountEmail: 'student@gmail.com', refreshToken: encryptToken('1//refresh'),
    eventIds: ['old-1', 'old-2'], lastSyncedAt: null, syncStartedAt: null };

  const { status, body } = await call(STUDENT, 'POST', '/sync');
  assert.equal(status, 200);
  assert.equal(body.eventsCreated, 2);
  assert.equal(body.term, 'Winter 2026');
  const [refresh, ...calls] = state.google;
  assert.deepEqual([refresh.body.grant_type, refresh.body.refresh_token], ['refresh_token', '1//refresh']);
  assert.deepEqual(calls.map((row) => [row.method, row.url.split('/events')[1], row.authorization]), [
    ['DELETE', '/old-1', 'Bearer access-2'], ['DELETE', '/old-2', 'Bearer access-2'],
    ['POST', '', 'Bearer access-2'], ['POST', '', 'Bearer access-2']]);
  assert.deepEqual(calls.slice(2).map((row) => [row.body.summary, row.body.location, row.body.start.dateTime]), [
    ['CSEN 701 Embedded Systems (Lecture)', 'H13', '2026-09-22T08:15:00'],
    ['CSEN 701 Embedded Systems (Tutorial)', 'C7.201', '2026-09-27T10:00:00']]);
  assert.deepEqual(state.connection.eventIds, ['event-1', 'event-2']);
  assert.equal(state.connection.academicTerm, TERM._id);
  assert.ok(state.connection.lastSyncedAt);
  assert.equal(state.connection.syncStartedAt, null);

  // One sync at a time
  state.connection.syncStartedAt = new Date();
  assert.deepEqual((await call(STUDENT, 'POST', '/sync')).body.code, 'SYNC_IN_PROGRESS');
});

test('#116 a failed sync remembers the events it created; revoked access disconnects', async (t) => {
  const { state, call } = setup(t);
  state.connection = { _id: id(50), user: STUDENT, accountEmail: 'student@gmail.com', refreshToken: encryptToken('1//refresh'),
    eventIds: ['old-1'], lastSyncedAt: null, syncStartedAt: null };
  state.failInsertAt = 2;
  const failed = await call(STUDENT, 'POST', '/sync');
  assert.deepEqual([failed.status, failed.body.code], [502, 'CALENDAR_UNAVAILABLE']);
  // old-1 was removed and event-1 was created before the failure: the next sync removes event-1
  assert.deepEqual(state.connection.eventIds, ['event-1']);
  assert.equal(state.connection.syncStartedAt, null);

  state.tokenStatus = 400;
  const revoked = await call(STUDENT, 'POST', '/sync');
  assert.deepEqual([revoked.status, revoked.body.code], [409, 'NOT_CONNECTED']);
  assert.equal(state.connection, null);
  assert.equal((await call(STUDENT, 'GET', '/status')).body.connected, false);
});

test('#116 disconnecting revokes Google access and forgets the token', async (t) => {
  const { state, call } = setup(t);
  state.connection = { _id: id(50), user: STUDENT, accountEmail: 'student@gmail.com', refreshToken: encryptToken('1//refresh'),
    eventIds: ['event-1'], lastSyncedAt: new Date(), syncStartedAt: null };
  const { status, body } = await call(STUDENT, 'DELETE', '/');
  assert.equal(status, 200);
  assert.equal(body.connected, false);
  assert.equal(state.connection, null);
  assert.deepEqual(state.google.map((row) => [row.url, row.body.token]), [['https://oauth2.googleapis.com/revoke', '1//refresh']]);
});
