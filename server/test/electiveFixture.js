import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import Term from '../models/termModel.js';
import Record from '../models/academicRecordModel.js';
import Offering from '../models/courseOfferingModel.js';
import Room from '../models/roomModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import Assignment from '../models/studentScheduleModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import Declaration from '../models/electiveDeclarationModel.js';
import Approval from '../models/prerequisiteApprovalModel.js';
import Lock from '../models/offeringTermLockModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import { emptyDays } from '../config/generatedTimetable.js';

export const id = (n) => n.toString(16).padStart(24, '0');
const clone = (value) => JSON.parse(JSON.stringify(value));
const idOf = (value) => String(value?._id ?? value);
function valuesAt(row, path) {
  if (!path.length) return Array.isArray(row) ? row : [row];
  if (Array.isArray(row) && /^\d+$/.test(path[0])) return valuesAt(row[Number(path[0])], path.slice(1));
  return Array.isArray(row) ? row.flatMap((value) => valuesAt(value, path)) : valuesAt(row?.[path[0]], path.slice(1));
}
export function matches(row, filter) {
  return Object.entries(filter).every(([key, wanted]) => {
    if (key === '$or') return wanted.some((entry) => matches(row, entry));
    const values = valuesAt(row, key.split('.'));
    if (wanted?.$exists !== undefined) return values.some((value) => value !== undefined) === wanted.$exists;
    if (wanted?.$ne !== undefined) return values.every((value) => idOf(value) !== idOf(wanted.$ne));
    if (wanted?.$in) return values.some((value) => wanted.$in.some((entry) => idOf(value) === idOf(entry)));
    return values.some((value) => idOf(value) === idOf(wanted));
  });
}
export function electiveFixture(t) {
  const cohort = { academicTerm: id(1), major: id(2), semesterNumber: 9 };
  const major = { _id: id(2), name: 'Computer Science and Engineering', faculty: id(90), requiredElectivesBySemester: [{ semester: 9, count: 2 }, { semester: 10, count: 2 }] };
  const term = { _id: id(1), name: 'Winter 2026', termStart: '2026-09-20T00:00:00Z', termEnd: '2027-01-31T00:00:00Z',
    teachingStart: '2026-10-01T00:00:00Z', teachingEnd: '2027-01-01T00:00:00Z', advisingStart: '2026-09-20T00:00:00Z',
    advisingEnd: '2026-09-30T00:00:00Z', scheduleSwapStart: '2026-10-01T00:00:00Z', scheduleSwapEnd: '2026-10-14T00:00:00Z', isActive: true, isArchived: false };
  const student = { _id: id(3), studentId: '58-1234', role: 'normal_student', isActive: true, currentSemester: 9,
    major: id(2), fullName: 'Elective Student', email: 'elective@student.guc.edu.eg', password: 'fixture', gpa: null, academicStanding: 'Good Standing', __v: 0 };
  const courses = [0, 1, 2, 3].map((number) => ({ _id: id(10 + number), code: number ? `ELCT${900 + number}` : 'CORE901', name: ['Core', 'AI', 'ML', 'DS'][number],
    courseType: number ? 'ELECTIVE' : 'CORE', lectureHours: 2, tutorialHours: 2, labHours: 0,
    majors: [id(2)], recommendedSemesters: [{ major: id(2), semester: 9 }], prerequisites: [], corequisites: [], isArchived: false }));
  const offerings = courses.map((course, number) => ({ _id: id(20 + number), course: course._id, term: id(1), publicationStatus: 'published',
    ...(number ? { electiveBlock: number === 2 ? 2 : 1 } : {}), instructors: ['Lecturer', 'TA Tutorial'].map((instructorType, index) => ({
      userId: id(40 + number * 2 + index), name: `${course.name} ${instructorType}`, email: `teacher${number}${index}@guc.edu.eg`, instructorType })) }));
  const rooms = ['LECTURE', 'TUTORIAL'].flatMap((roomType, type) => Array.from({ length: 4 }, (_, n) => ({ _id: id(60 + type * 4 + n), roomType, roomLocation: `${roomType}${n}` })));
  const lecture = { _id: id(80), ...cohort, groupNumber: 1, plannedStudentCount: 1, publicationStatus: 'draft', offeringIds: [id(20)], ...emptyDays(), __v: 0 };
  const tutorial = { _id: id(81), ...cohort, groupNumber: 1, tutorialNumber: 1, plannedStudentCount: 1, publicationStatus: 'draft', offeringIds: [id(20)], ...emptyDays(), __v: 0 };
  lecture.monday[0].everyWeek = { courseOffering: id(20), componentType: 'LECTURE', room: rooms[0]._id, instructor: offerings[0].instructors[0] };
  tutorial.monday[1].everyWeek = { courseOffering: id(20), componentType: 'TUTORIAL', room: rooms[4]._id, instructor: offerings[0].instructors[1] };
  const store = new Map([[DraftSchedule, []], [User, [student]], [Course, courses], [Major, [major]], [Term, [term,
    { _id: id(99), name: 'Summer Makeup 2027', termStart: '2027-08-01Z', termEnd: '2027-08-31Z', makeupAttemptNumber: 2, makeupForTerms: [id(1)] }]],
  [Record, []], [Offering, offerings], [Room, rooms], [Lecture, [lecture]], [Tutorial, [tutorial]],
  [Assignment, [{ _id: id(82), ...cohort, student: id(3), groupNumber: 1, tutorialNumber: 1 }]], [ElectiveSchedule, []], [Declaration, []], [Approval, []]]);
  const state = { store, cohort, term, student, courses, offerings, rooms, major, writes: 0, failModel: null, onLock: null };
  let serial = Promise.resolve();
  const session = { async withTransaction(work) {
    const previous = serial; let release; serial = new Promise((resolve) => { release = resolve; });
    await previous;
    const before = new Map([...store].map(([model, rows]) => [model, clone(rows)]));
    try { return await work(); } catch (error) { for (const [model, rows] of before) store.set(model, rows); throw error; }
    finally { release(); }
  }, async endSession() {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(Lock, 'init', async () => {});
  t.mock.method(Lock, 'updateOne', async () => ({ matchedCount: 1 }));
  for (const [Model] of store) {
    const query = (read, one = false) => {
      let lean = false; let populate = false;
      return { session() { return this; }, select() { return this; }, sort() { return this; },
        lean() { lean = true; return this; }, populate() { populate = true; return this; }, then(resolve, reject) {
          return Promise.resolve().then(() => {
            const rows = read(); const materialize = (row) => {
              if (!row) return null;
              if (populate && Model === Offering) return { ...clone(row), course: clone(store.get(Course).find((course) => idOf(course) === idOf(row.course))) };
              return lean ? clone(row) : Model.hydrate(row);
            };
            return one ? materialize(rows[0]) : rows.map(materialize);
          }).then(resolve, reject);
        } };
    };
    t.mock.method(Model, 'init', async () => {});
    t.mock.method(Model, 'find', (filter = {}) => query(() => store.get(Model).filter((row) => matches(row, filter))));
    t.mock.method(Model, 'findOne', (filter = {}) => query(() => store.get(Model).filter((row) => matches(row, filter)), true));
    t.mock.method(Model, 'findById', (key) => query(() => store.get(Model).filter((row) => idOf(row) === idOf(key)), true));
    t.mock.method(Model, 'exists', (filter) => query(() => store.get(Model).filter((row) => matches(row, filter)), true));
    t.mock.method(Model, 'countDocuments', (filter) => { const count = Promise.resolve(store.get(Model).filter((row) => matches(row, filter)).length); count.session = () => count; return count; });
    const apply = (row, update) => {
      Object.assign(row, clone(update.$set ?? {}));
      for (const [field, increment] of Object.entries(update.$inc ?? {})) row[field] = (row[field] ?? 0) + increment;
      if (update.$pull?.selections) row.selections = row.selections.filter((value) => !matches(value, update.$pull.selections));
    };
    t.mock.method(Model, 'findOneAndUpdate', (filter, update) => query(() => {
      if (state.onLock) { const callback = state.onLock; state.onLock = null; callback(); }
      const row = store.get(Model).find((entry) => matches(entry, filter)); if (row) apply(row, update); return row ? [row] : [];
    }, true));
    const write = () => { state.writes++; if (state.failModel === Model.modelName) throw new Error('Simulated elective write failure'); };
    t.mock.method(Model, 'updateMany', async (filter, update) => { write(); const rows = store.get(Model).filter((row) => matches(row, filter)); for (const row of rows) apply(row, update); return { matchedCount: rows.length, modifiedCount: rows.length }; });
    t.mock.method(Model, 'updateOne', async (filter, update) => { write(); const row = store.get(Model).find((entry) => matches(entry, filter)); if (row) apply(row, update); return { matchedCount: row ? 1 : 0 }; });
    t.mock.method(Model, 'deleteOne', async (filter) => { write(); const rows = store.get(Model); const index = rows.findIndex((row) => matches(row, filter)); if (index >= 0) rows.splice(index, 1); return { deletedCount: index >= 0 ? 1 : 0 }; });
    t.mock.method(Model, 'deleteMany', async (filter) => { write(); const before = store.get(Model); const after = before.filter((row) => !matches(row, filter)); store.set(Model, after); return { deletedCount: before.length - after.length }; });
    t.mock.method(Model, 'bulkWrite', async (operations) => { for (const operation of operations) { write(); const { filter, update } = operation.updateOne; const row = store.get(Model).find((entry) => matches(entry, filter)); if (row) apply(row, update); } return { matchedCount: operations.length }; });
    t.mock.method(Model.prototype, 'save', async function ({ session: actual } = {}) {
      assert.equal(actual, session); await this.validate(); write();
      const rows = store.get(Model); const index = rows.findIndex((row) => idOf(row) === idOf(this));
      const document = clone(this.toObject()); document.__v = (document.__v ?? 0) + (index >= 0 ? 1 : 0);
      if (index >= 0) rows[index] = document; else rows.push(document);
      return this;
    });
    t.mock.method(Model, 'insertMany', async (documents, options) => {
      const instances = documents.map((document) => document instanceof Model ? document : new Model(document));
      for (const document of instances) await document.validate();
      for (const document of instances) await document.save(options);
      return instances;
    });
  }
  return state;
}
