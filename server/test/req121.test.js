import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import AcademicTerm from '../models/termModel.js';
import User from '../models/userModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import AdvisingReminder from '../models/advisingReminderModel.js';
import Notification from '../models/notificationModel.js';
import { dueReminder, reminderMessages, runAdvisingReminders } from '../controllers/advisingReminderService.js';
import { startAdvisingReminderJob } from '../config/advisingReminderJob.js';

// Run with: node --import ./test/noDatabase.js --test test/req121.test.js
// #121 - advisors and coordinators are reminded 3 days and 1 day before the advising deadline about open schedules.

const oid = () => new mongoose.Types.ObjectId();
const DEADLINE = new Date('2027-01-01T00:00:00Z');
const at = (iso) => new Date(iso);
const TERM = { _id: oid(), name: 'Winter 2026', advisingEnd: DEADLINE };
const DALLAL = { _id: oid(), fullName: 'Dallal Abdelaziz' };
const SAMER = { _id: oid(), fullName: 'Samer Amin' };
const COORDINATORS = [{ _id: oid() }, { _id: oid() }];
const student = (n, advisor) => ({ _id: oid(), fullName: `Student ${n}`, studentId: `61-000${n}`, assignedAdvisor: advisor?._id ?? null });

// ---- When a reminder is due

test('the 3-day reminder is due from 3 days before, the 1-day reminder from 1 day before, none after the deadline', () => {
  assert.equal(dueReminder(DEADLINE, at('2026-12-28T23:59:59Z')), null);
  assert.equal(dueReminder(DEADLINE, at('2026-12-29T00:00:00Z')), 3);
  assert.equal(dueReminder(DEADLINE, at('2026-12-30T23:59:59Z')), 3);
  assert.equal(dueReminder(DEADLINE, at('2026-12-31T00:00:00Z')), 1);
  assert.equal(dueReminder(DEADLINE, at('2026-12-31T23:59:59Z')), 1);
  assert.equal(dueReminder(DEADLINE, at('2027-01-01T00:00:00Z')), null);
  assert.equal(dueReminder(null, at('2026-12-31T00:00:00Z')), null);
});

// ---- The messages

test('each advisor gets only their own students; the coordinator summary is grouped by advisor', () => {
  const open = [student(1, DALLAL), student(2, DALLAL), student(3, SAMER), student(4, null)];
  const { advisorMessages, summary } = reminderMessages({ daysBefore: 3, advisingEnd: DEADLINE, openStudents: open, advisors: [DALLAL, SAMER] });
  assert.deepEqual(advisorMessages.map((m) => [String(m.recipient), m.count]), [[String(DALLAL._id), 2], [String(SAMER._id), 1]]);
  assert.equal(advisorMessages[0].title, 'Advising deadline in 3 days');
  assert.equal(advisorMessages[0].message, "2 of your advising students' schedules are not processed yet: "
    + 'Student 1 (61-0001), Student 2 (61-0002). The advising deadline is 1 Jan 2027, 02:00.');
  assert.match(advisorMessages[1].message, /^1 of your advising students' schedules is not processed yet: Student 3 \(61-0003\)\./);
  assert.equal(advisorMessages[0].link, '/advising-students');
  assert.equal(summary.message, '4 advising schedules are not processed yet (Dallal Abdelaziz: 2, Samer Amin: 1, no active advisor: 1). '
    + 'The advising deadline is 1 Jan 2027, 02:00.');
  assert.equal(summary.link, '/students');
});

test('the 1-day reminder says "1 day" and long lists are shortened', () => {
  const open = Array.from({ length: 12 }, (_, n) => student(n, DALLAL));
  const { advisorMessages, summary } = reminderMessages({ daysBefore: 1, advisingEnd: DEADLINE, openStudents: open, advisors: [DALLAL] });
  assert.equal(advisorMessages[0].title, 'Advising deadline in 1 day');
  assert.match(advisorMessages[0].message, /Student 9 \(61-0009\) and 2 more\./);
  assert.match(summary.message, /^12 advising schedules are not processed yet \(Dallal Abdelaziz: 12\)/);
});

// ---- A run against the database (mocked)

const query = (value) => ({ select() { return this; }, lean() { return this; },
  then(done, reject) { return Promise.resolve(value).then(done, reject); } });

function setup(t, { term = TERM, students, processed = [], sent = new Set(), notifyFails = false } = {}) {
  const state = { notifications: [], reminders: [], deleted: [], draftFilter: null, reads: 0 };
  t.mock.method(AcademicTerm, 'findOne', () => query(term));
  t.mock.method(User, 'find', (filter) => {
    state.reads += 1;
    if (filter.role === 'advising_student') return query(students);
    if (filter.role === 'advisor') return query([DALLAL, SAMER].filter((a) => filter._id.$in.includes(String(a._id))));
    return query(COORDINATORS);
  });
  t.mock.method(DraftSchedule, 'find', (filter) => { state.draftFilter = filter; return query(processed.map((s) => ({ student: s._id }))); });
  t.mock.method(AdvisingReminder, 'create', async (doc) => {
    const key = `${doc.academicTerm}|${doc.recipient}|${doc.daysBefore}`;
    if (sent.has(key)) throw Object.assign(new Error('duplicate'), { code: 11000 });
    sent.add(key);
    const row = { _id: oid(), ...doc };
    state.reminders.push(row);
    return row;
  });
  t.mock.method(AdvisingReminder, 'deleteOne', async (filter) => { state.deleted.push(filter); return { deletedCount: 1 }; });
  t.mock.method(Notification, 'create', async (doc) => {
    if (notifyFails) throw new Error('write failed');
    state.notifications.push(doc);
    return doc;
  });
  t.mock.method(console, 'error', () => {});
  return state;
}

test('3 days before: each advisor and every coordinator is reminded once; processed schedules are left out', async (t) => {
  const s1 = student(1, DALLAL); const s2 = student(2, DALLAL); const s3 = student(3, SAMER);
  const state = setup(t, { students: [s1, s2, s3], processed: [s2] });
  const result = await runAdvisingReminders({ now: at('2026-12-29T00:00:05Z') });
  assert.deepEqual(result, { daysBefore: 3, sent: 4 });
  assert.equal(state.draftFilter.status, 'PROCESSED');
  assert.equal(String(state.draftFilter.academicTerm), String(TERM._id));
  assert.deepEqual(state.notifications.map((n) => String(n.recipient)),
    [DALLAL, SAMER, ...COORDINATORS].map((u) => String(u._id)));
  assert.ok(state.notifications.every((n) => n.type === 'ADVISING_DEADLINE_REMINDER'));
  assert.match(state.notifications[0].message, /^1 of your advising students' schedules is not processed yet: Student 1 \(61-0001\)\./);
  assert.match(state.notifications[2].message, /^2 advising schedules are not processed yet \(Dallal Abdelaziz: 1, Samer Amin: 1\)/);
  assert.deepEqual(state.reminders.map((r) => [r.daysBefore, r.openSchedules]), [[3, 1], [3, 1], [3, 2], [3, 2]]);
});

test('the next daily run (or another server) does not send the same reminder again; the 1-day reminder still goes out', async (t) => {
  const sent = new Set();
  const students = [student(1, DALLAL)];
  let state = setup(t, { students, sent });
  assert.equal((await runAdvisingReminders({ now: at('2026-12-29T00:00:00Z') })).sent, 3);
  state = setup(t, { students, sent });
  assert.equal((await runAdvisingReminders({ now: at('2026-12-30T00:00:00Z') })).sent, 0);
  assert.equal(state.notifications.length, 0);
  state = setup(t, { students, sent });
  assert.deepEqual(await runAdvisingReminders({ now: at('2026-12-31T00:00:00Z') }), { daysBefore: 1, sent: 3 });
  assert.equal(state.notifications[0].title, 'Advising deadline in 1 day');
});

test('nothing is sent when every schedule is processed', async (t) => {
  const s1 = student(1, DALLAL);
  const state = setup(t, { students: [s1], processed: [s1] });
  assert.deepEqual(await runAdvisingReminders({ now: at('2026-12-31T00:00:00Z') }), { daysBefore: 1, sent: 0 });
  assert.equal(state.notifications.length, 0);
  assert.equal(state.reminders.length, 0);
});

test('when no reminder is due, only the term is read', async (t) => {
  const state = setup(t, { students: [student(1, DALLAL)] });
  assert.deepEqual(await runAdvisingReminders({ now: at('2026-12-20T00:00:00Z') }), { daysBefore: null, sent: 0 });
  assert.deepEqual(await runAdvisingReminders({ now: at('2027-01-02T00:00:00Z') }), { daysBefore: null, sent: 0 });
  assert.equal(state.reads, 0);
  setup(t, { term: null, students: [] });
  assert.deepEqual(await runAdvisingReminders({ now: at('2026-12-31T00:00:00Z') }), { daysBefore: null, sent: 0 });
});

test('a failed notification removes its reminder row so the next run retries, and never throws', async (t) => {
  const state = setup(t, { students: [student(1, DALLAL)], notifyFails: true });
  assert.deepEqual(await runAdvisingReminders({ now: at('2026-12-31T00:00:00Z') }), { daysBefore: 1, sent: 0 });
  assert.equal(state.deleted.length, 3);
  assert.deepEqual(state.deleted.map((d) => String(d._id)), state.reminders.map((r) => String(r._id)));
});

test('a failed database read is logged and swallowed', async (t) => {
  setup(t, { students: [] });
  t.mock.method(AcademicTerm, 'findOne', () => { throw new Error('db down'); });
  assert.deepEqual(await runAdvisingReminders({ now: at('2026-12-31T00:00:00Z') }), { daysBefore: null, sent: 0 });
  assert.equal(console.error.mock.callCount(), 1);
});

// ---- The daily timer

test('the job checks once at start-up, then every day at midnight UTC', async () => {
  const delays = []; const runs = []; const pending = [];
  const stop = startAdvisingReminderJob({ enabled: true, now: () => at('2026-12-28T18:30:00Z'),
    run: async ({ now }) => { runs.push(now); }, schedule: (fn, delay) => { delays.push(delay); pending.push(fn); return {}; } });
  assert.deepEqual(delays, [0]);
  await pending.shift()();
  assert.equal(runs.length, 1);
  assert.deepEqual(delays, [0, 5.5 * 60 * 60 * 1000]);
  stop();
});

test('ADVISING_REMINDERS_ENABLED=false turns the job off', () => {
  const delays = [];
  startAdvisingReminderJob({ enabled: false, schedule: (fn, delay) => { delays.push(delay); return {}; } });
  assert.deepEqual(delays, []);
});
