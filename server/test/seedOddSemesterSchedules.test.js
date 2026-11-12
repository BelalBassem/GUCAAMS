import test from 'node:test';
import assert from 'node:assert/strict';
import { planOddSemesterSchedules, seedOddSemesterSchedules, SEED_ID, SEMESTERS, snapshotFingerprint } from '../seeds/seedOddSemesterSchedules.js';
import { templateMeetings, seatOccupants } from '../config/advisingSeats.js';
import { validateTimetables, NORMAL_CAPACITIES } from '../config/generatedTimetable.js';
import { validateElectiveSchedules } from '../config/electiveTimetable.js';

const id = (number) => number.toString(16).padStart(24, '0');
const asOf = new Date('2026-11-12T10:00:00Z');
const clone = (value) => structuredClone(value);
function fixture() {
  let next = 100;
  const snapshot = Object.fromEntries(['users', 'majors', 'courses', 'terms', 'rooms', 'offerings', 'lectures', 'tutorials', 'electives', 'assignments', 'declarations', 'records', 'approvals', 'drafts', 'swaps'].map((key) => [key, []]));
  snapshot.majors = ['Computer Science and Engineering', 'Digital Media Engineering and Technology'].map((name, index) => ({ _id: id(index + 2), name, requiredElectivesBySemester: [{ semester: 9, count: 2 }, { semester: 10, count: 2 }] }));
  for (let year = 2022; year <= 2026; year++) {
    const termId = year === 2026 ? id(1) : id(next++);
    snapshot.terms.push({ _id: termId, name: `Winter ${year}`, isActive: year === 2026, isArchived: false,
      termStart: `${year}-10-10T00:00:00Z`, termEnd: `${year + 1}-01-30T00:00:00Z`, teachingStart: `${year}-10-12T00:00:00Z` });
    snapshot.terms.push({ _id: id(next++), name: `Summer Makeup ${year + 1}`, makeupAttemptNumber: 2, makeupForTerms: [termId], termEnd: `${year + 1}-08-31T00:00:00Z` });
  }
  for (const major of snapshot.majors) {
    for (let number = 0; number < 6; number++) snapshot.users.push({ _id: id(next++), fullName: `Teacher ${next}`, email: `teacher${next}@guc.edu.eg`, role: 'staff', isActive: true, teachingMajor: major._id });
    for (const semester of SEMESTERS) {
      snapshot.courses.push({ _id: id(next++), code: `C${major._id.slice(-1)}${semester}`, name: `Core ${semester}`, courseType: 'CORE',
        lectureHours: 2, tutorialHours: 2, labHours: 2, majors: [major._id], recommendedSemesters: [{ major: major._id, semester }], prerequisites: [], corequisites: [], isArchived: false });
      for (const role of ['normal_student', 'normal_student', 'advising_student']) snapshot.users.push({ _id: id(next++), fullName: `Student ${next}`, email: `student${next}@student.guc.edu.eg`, role, isActive: true,
        studentId: `${70 - (semester - 1) * 1.5}-${String(next).padStart(4, '0')}`, major: major._id, currentSemester: semester, advisingReasons: [] });
    }
  }
  for (let number = 0; number < 4; number++) snapshot.courses.push({ _id: id(next++), code: `ELCT90${number + 1}`, name: `Elective ${number + 1}`, courseType: 'ELECTIVE',
    lectureHours: 2, tutorialHours: 2, labHours: 0, majors: snapshot.majors.map((major) => major._id), recommendedSemesters: snapshot.majors.map((major) => ({ major: major._id, semester: 9 })), prerequisites: [], corequisites: [], isArchived: false });
  for (const type of ['LECTURE', 'TUTORIAL', 'LAB']) for (let number = 0; number < 4; number++) snapshot.rooms.push({ _id: id(next++), roomType: type, roomLocation: `${type}${number}` });
  for (const student of snapshot.users.filter((row) => row.role === 'normal_student')) {
    for (const course of snapshot.courses.filter((row) => row.courseType === 'CORE' && row.majors.includes(student.major) && row.recommendedSemesters[0].semester < student.currentSemester)) {
      const year = 2026 - (student.currentSemester - course.recommendedSemesters[0].semester) / 2;
      snapshot.records.push({ _id: id(next++), student: student._id, course: course._id, term: snapshot.terms.find((row) => row.name === `Winter ${year}`)._id, status: 'completed', grade: 'A' });
    }
  }
  return snapshot;
}
const plan = (snapshot) => planOddSemesterSchedules(snapshot, { asOf, attempts: 1 });
function generatedState(result, snapshot) {
  const offerings = result.writes.offerings.map((row) => ({ ...row, course: snapshot.courses.find((course) => course._id === row.course) }));
  const state = { ...result.writes, offerings, drafts: snapshot.drafts };
  state.meetings = templateMeetings(state);
  return state;
}

test('one repair builds both majors and all five odd semesters using valid offerings/resources', async () => {
  const snapshot = fixture(); const before = JSON.stringify(snapshot); const result = await plan(snapshot);
  assert.equal(result.summary.relevantCourses, 14); assert.equal(result.summary.cohorts, 10); assert.equal(result.summary.activeNormalStudentsAssigned, 20);
  assert.equal(result.writes.assignments.length, 20); assert.equal(result.writes.lectures.length, 10); assert.equal(result.writes.tutorials.length, 10);
  assert.equal(result.writes.electives.length, 2); assert.equal(result.writes.records.length, 8);
  assert.ok(result.writes.records.every((row) => row.status === 'in-progress' && !row.grade && !row.assessmentHistory));
  const state = generatedState(result, snapshot);
  validateTimetables([...state.lectures, ...state.tutorials], state.offerings, snapshot.rooms);
  validateElectiveSchedules(state.electives, [...state.lectures, ...state.tutorials], state.offerings, snapshot.rooms, snapshot.majors);
  assert.ok(state.lectures.every((row) => row.plannedStudentCount === 3), 'advising students count toward planning');
  const occupants = seatOccupants(state);
  assert.ok(state.meetings.every((meeting) => occupants.get(meeting.slotId).size <= NORMAL_CAPACITIES[meeting.componentType]));
  assert.equal(JSON.stringify(snapshot), before, 'planning does not mutate input or write grades');
});

test('rebuild preserves published IDs, existing placements, elective selections and academic history', async () => {
  const snapshot = fixture(); const first = await plan(snapshot);
  for (const [key, rows] of Object.entries(first.writes)) snapshot[key].push(...clone(rows));
  const firstStudent = snapshot.declarations[0].student;
  const original = clone(snapshot.declarations.find((row) => row.student === firstStudent));
  const history = clone(snapshot.records); const again = await plan(snapshot);
  assert.equal(again.writes.records.length, 0);
  assert.deepEqual(again.writes.declarations.find((row) => row.student === firstStudent), original);
  assert.deepEqual(again.writes.assignments, first.writes.assignments);
  for (const key of ['lectures', 'tutorials', 'electives', 'offerings']) assert.deepEqual(again.writes[key].map((row) => row._id).sort(), first.writes[key].map((row) => row._id).sort());
  assert.deepEqual(snapshot.records, history);
  assert.equal(again.summary.counts.assignments.retained, 20);
});

test('completed marker returns before reading or preparing any database data', async () => {
  let reads = 0;
  const result = await seedOddSemesterSchedules({ apply: true, io: { readMarker: async () => ({ _id: SEED_ID }), read: async () => { reads++; }, prepare: () => assert.fail() } });
  assert.equal(result.mode, 'unchanged'); assert.equal(reads, 0);
});

function memoryIO(input) {
  let data = clone(input), marker = null;
  const state = { prepares: 0, writes: 0, failWrite: false, alterInput: false, locks: [] };
  const io = {
    read: async () => clone(data), readMarker: async () => marker,
    prepare: async () => { state.prepares++; if (state.alterInput) data.rooms[0].roomLocation += '-changed'; },
    transaction: async (_term, work) => {
      const before = clone(data), previousMarker = marker;
      try { return await work({ fixture: true }); } catch (error) { data = before; marker = previousMarker; throw error; }
    },
    lockStudents: async (ids) => { state.locks = ids; },
    write: async (result) => {
      state.writes++;
      for (const [key, rows] of Object.entries(result.writes)) {
        const ids = new Set(rows.map((row) => row._id));
        data[key] = [...data[key].filter((row) => !ids.has(row._id)), ...clone(rows)];
      }
      if (state.failWrite) throw new Error('Simulated transaction failure');
    },
    mark: async (result) => { marker = { _id: SEED_ID, summary: result.summary }; },
  };
  return { io, state, read: () => clone(data), marker: () => marker };
}

test('preview writes nothing; apply is atomic and a second application is refused', async () => {
  const db = memoryIO(fixture());
  const preview = await seedOddSemesterSchedules({ asOf, attempts: 1, io: db.io });
  assert.equal(preview.mode, 'preview'); assert.equal(db.state.prepares, 0); assert.equal(db.state.writes, 0); assert.equal(db.marker(), null);
  const result = await seedOddSemesterSchedules({ apply: true, asOf, attempts: 1, io: db.io });
  assert.equal(result.mode, 'apply'); assert.equal(db.marker()._id, SEED_ID); assert.equal(db.state.locks.length, 20);
  const fingerprint = snapshotFingerprint(db.read());
  assert.equal((await seedOddSemesterSchedules({ apply: true, io: db.io })).mode, 'unchanged');
  assert.equal(snapshotFingerprint(db.read()), fingerprint); assert.equal(db.state.writes, 1);
});

test('transaction failure rolls back changes and completion marker; input changes abort before writes', async () => {
  const db = memoryIO(fixture()); db.state.failWrite = true;
  const before = snapshotFingerprint(db.read());
  await assert.rejects(seedOddSemesterSchedules({ apply: true, asOf, attempts: 1, io: db.io }), /Simulated transaction failure/);
  assert.equal(snapshotFingerprint(db.read()), before); assert.equal(db.marker(), null);
  db.state.failWrite = false;
  assert.equal((await seedOddSemesterSchedules({ apply: true, asOf, attempts: 1, io: db.io })).mode, 'apply');
  const changed = memoryIO(fixture()); changed.state.alterInput = true;
  await assert.rejects(seedOddSemesterSchedules({ apply: true, asOf, attempts: 1, io: changed.io }), /Database inputs changed/);
  assert.equal(changed.state.writes, 0); assert.equal(changed.marker(), null);
});

test('wrong term, protected references and missing resources fail before applying', async () => {
  const wrong = fixture(); wrong.terms.find((row) => row.isActive).name = 'Winter 2027'; await assert.rejects(plan(wrong), /Winter 2026/);
  const snapshot = fixture(); const result = await plan(snapshot); snapshot.lectures = clone(result.writes.lectures);
  snapshot.drafts.push({ academicTerm: id(1), selectedMeetings: [{ slotId: `LECTURE:${snapshot.lectures[0]._id}:offering:LECTURE:monday:1:EVERY_WEEK:0` }] });
  await assert.rejects(plan(snapshot), /advising draft holds meetings/);
  snapshot.drafts = []; snapshot.swaps.push({ academicTerm: id(1), major: id(2), semesterNumber: 1, status: 'OPEN' });
  await assert.rejects(plan(snapshot), /open swap request/);
  const noRooms = fixture(); noRooms.rooms = noRooms.rooms.filter((row) => row.roomType !== 'LAB');
  await assert.rejects(plan(noRooms), /no business data was written/);
});

test('automatic elective choices exclude unmet prerequisites and respect the normal-student role', async () => {
  const snapshot = fixture();
  const unavailable = snapshot.courses.find((row) => row.code === 'ELCT901'); unavailable.prerequisites = [id(9999)];
  const result = await plan(snapshot);
  assert.ok(result.writes.records.every((row) => row.course !== unavailable._id));
  assert.ok(result.writes.assignments.every((assignment) => snapshot.users.find((student) => student._id === assignment.student).role === 'normal_student'));
  const bad = fixture(); bad.users.find((row) => row.role === 'normal_student').advisingReasons = ['TRANSFER'];
  await assert.rejects(plan(bad), /not academically eligible/);
});

test('insufficient teaching capacity stages demo staff and keeps normal seat limits for a large cohort', async () => {
  const snapshot = fixture();
  const seen = new Set();
  snapshot.users = snapshot.users.filter((user) => {
    if (user.role !== 'staff') return true;
    if (seen.has(user.teachingMajor)) return false;
    seen.add(user.teachingMajor); return true;
  });
  const base = snapshot.users.find((user) => user.role === 'normal_student' && user.currentSemester === 1);
  for (let number = 0; number < 50; number++) snapshot.users.push({ ...base, _id: id(5000 + number), email: `extra${number}@student.guc.edu.eg`, studentId: `70-${5000 + number}` });
  const result = await plan(snapshot);
  assert.ok(result.writes.users.length > 0);
  assert.ok(result.writes.users.every((user) => user.role === 'staff' && user.isActive && user.teachingMajor && user.password.length >= 32));
  const state = generatedState(result, snapshot); const occupied = seatOccupants(state);
  assert.equal(result.writes.assignments.length, 70);
  assert.ok(state.meetings.every((meeting) => occupied.get(meeting.slotId).size <= NORMAL_CAPACITIES[meeting.componentType]));
});
