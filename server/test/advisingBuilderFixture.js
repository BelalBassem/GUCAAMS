import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import ExtraHours from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import SwapRequest from '../models/swapRequestModel.js';
import ScheduleActivity from '../models/scheduleActivityModel.js';
import Draft from '../models/draftScheduleModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import Offering from '../models/courseOfferingModel.js';
import Term from '../models/termModel.js';
import Record from '../models/academicRecordModel.js';
import Approval from '../models/prerequisiteApprovalModel.js';
import Removal from '../models/mandatoryCourseRemovalRequestModel.js';
import Major from '../models/majorModel.js';
import Preference from '../models/preferenceModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import Elective from '../models/electiveScheduleModel.js';
import Assignment from '../models/studentScheduleModel.js';
import Declaration from '../models/electiveDeclarationModel.js';
import Lock from '../models/offeringTermLockModel.js';
import SlotRequest from '../models/slotChangeRequestModel.js';
import Room from '../models/roomModel.js';
import { emptyDays } from '../config/generatedTimetable.js';

export const id = (number) => number.toString(16).padStart(24, '0');
export const idOf = (value) => String(value?._id ?? value);
const copy = (value) => JSON.parse(JSON.stringify(value));
function valuesAt(row, path) {
  if (!path.length) return Array.isArray(row) ? row : [row];
  if (Array.isArray(row) && /^\d+$/.test(path[0])) return valuesAt(row[Number(path[0])], path.slice(1));
  return Array.isArray(row) ? row.flatMap((value) => valuesAt(value, path)) : valuesAt(row?.[path[0]], path.slice(1));
}
function compareRows(a, b, order) {
  for (const [field, direction] of Object.entries(order)) {
    const [left] = valuesAt(a, field.split('.'));
    const [right] = valuesAt(b, field.split('.'));
    if (left < right) return -direction;
    if (left > right) return direction;
  }
  return 0;
}
export function matches(row, filter = {}) {
  return Object.entries(filter).every(([key, wanted]) => {
    if (key === '$and') return wanted.every((entry) => matches(row, entry));
    if (key === '$or') return wanted.some((entry) => matches(row, entry));
    if (key === '$expr') {
      const evaluate = (expression) => {
        if (typeof expression === 'string' && expression.startsWith('$')) return valuesAt(row, expression.slice(1).split('.'))[0];
        if (!expression || typeof expression !== 'object') return expression;
        if (expression.$and) return expression.$and.every(evaluate);
        if (expression.$gte) return evaluate(expression.$gte[0]) >= evaluate(expression.$gte[1]);
        if (expression.$lte) return evaluate(expression.$lte[0]) <= evaluate(expression.$lte[1]);
        if (expression.$dateToString) return new Intl.DateTimeFormat('en-CA', { timeZone: expression.$dateToString.timezone,
          year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(evaluate(expression.$dateToString.date)));
        throw new Error('Unsupported fixture expression');
      };
      return evaluate(wanted);
    }
    const values = valuesAt(row, key.split('.'));
    if (wanted instanceof RegExp) return values.some((value) => wanted.test(String(value ?? '')));
    if (wanted?.$exists !== undefined) return values.some((value) => value !== undefined) === wanted.$exists;
    if (wanted?.$ne !== undefined) return values.every((value) => idOf(value) !== idOf(wanted.$ne));
    if (wanted?.$in) return values.some((value) => wanted.$in.some((entry) => idOf(value) === idOf(entry)));
    return values.some((value) => idOf(value) === idOf(wanted));
  });
}

export function builderFixture(t) {
  const advisor = { _id: id(1), role: 'advisor', isActive: true, fullName: 'Advisor', email: 'advisor@guc.edu.eg', tokenVersion: 0 };
  const coordinator = { _id: id(2), role: 'coordinator', isActive: true, fullName: 'Coordinator', tokenVersion: 0 };
  const student = { _id: id(3), role: 'advising_student', isActive: true, major: id(4), assignedAdvisor: id(1),
    currentSemester: 6, studentId: '61-1234', fullName: 'Advising Student', email: 'student@student.guc.edu.eg', gpa: 2, tokenVersion: 0 };
  const major = { _id: id(4), name: 'Computer Science and Engineering', requiredElectivesBySemester: [{ semester: 9, count: 2 }, { semester: 10, count: 2 }] };
  const term = { _id: id(5), name: 'Spring 2027', isActive: true, isArchived: false, termStart: '2027-02-01T00:00:00Z',
    termEnd: '2027-06-30T00:00:00Z', teachingStart: '2027-02-01T00:00:00Z', advisingStart: '2027-01-01T00:00:00Z', advisingEnd: '2099-01-01T00:00:00Z' };
  const past = { _id: id(6), name: 'Spring 2025', termStart: '2025-02-01T00:00:00Z', termEnd: '2025-06-30T00:00:00Z' };
  const draft = { _id: id(7), advisor: advisor._id, student: student._id, semesterNumber: 6, academicTerm: term._id,
    createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:00:00Z' };
  const store = new Map([[Draft, [draft]], [User, [advisor, coordinator, student]], [Major, [major]], [Term, [term, past]],
    [Course, []], [Offering, []], [Record, []], [Approval, []], [Removal, []], [Preference, []],
    [Lecture, []], [Tutorial, []], [Elective, []], [Assignment, []], [Declaration, []], [SlotRequest, []], [Room, []], [ExtraHours, []],
    [ExtraHoursCharge, []], [ExitExamRequest, []], [SwapRequest, []], [ScheduleActivity, []]]);
  const state = { store, advisor, coordinator, student, major, term, past, draft, writes: [], failModel: null, transactions: 0, onTransaction: null };
  let tail = Promise.resolve();
  const session = { async withTransaction(work) {
    const before = tail; let release; tail = new Promise((resolve) => { release = resolve; }); await before;
    const snapshot = new Map([...store].map(([model, rows]) => [model, copy(rows)]));
    state.transactions++;
    try { await state.onTransaction?.(); return await work(); }
    catch (error) { for (const [model, rows] of snapshot) store.set(model, rows); throw error; }
    finally { release(); }
  }, async endSession() {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(Lock, 'init', async () => {});
  t.mock.method(Lock, 'updateOne', async () => ({ matchedCount: 1 }));
  for (const [Model] of store) {
    const query = (read, one = false) => {
      let lean = false; let order = null; let skip = 0; let limit = Infinity; const populations = [];
      const materialize = (row) => {
        if (!row) return null;
        const result = copy(row);
        for (const population of populations) {
          if (Model === Offering && population === 'course') result.course = copy(store.get(Course).find((course) => idOf(course) === idOf(result.course)) ?? null);
          if (Model === Record) {
            if (population.includes('course')) result.course = copy(store.get(Course).find((course) => idOf(course) === idOf(result.course)) ?? null);
            if (population.includes('term')) result.term = copy(store.get(Term).find((term) => idOf(term) === idOf(result.term)) ?? null);
            for (const attempt of result.assessmentHistory ?? []) attempt.term = copy(store.get(Term).find((term) => idOf(term) === idOf(attempt.term)) ?? null);
          }
          if (Model === Removal || Model === ExtraHours) {
            const entries = Array.isArray(population) ? population : [{ path: population }];
            for (const { path } of entries) {
              const target = { student: User, requestedBy: User, course: Course, academicTerm: Term, decidedBy: User }[path];
              if (target && result[path]) result[path] = copy(store.get(target).find((value) => idOf(value) === idOf(result[path])) ?? null);
            }
          }
          if (Model === SlotRequest) {
            const { path } = typeof population === 'string' ? { path: population } : population;
            if (path === 'advisor') result.advisor = copy(store.get(User).find((user) => idOf(user) === idOf(result.advisor)) ?? null);
            if (path === 'response.decidedBy' && result.response) result.response.decidedBy = copy(store.get(User).find((user) => idOf(user) === idOf(result.response.decidedBy)) ?? null);
          }
        }
        return lean ? result : Model.hydrate(result);
      };
      return { session() { return this; }, select() { return this; }, sort(value) { order = value; return this; },
        skip(value) { skip = value; return this; }, limit(value) { limit = value; return this; },
        populate(value) { populations.push(value); return this; }, lean() { lean = true; return this; },
        then(resolve, reject) { return Promise.resolve().then(() => { let rows = [...read()];
          if (order) rows.sort((a, b) => compareRows(a, b, order));
          rows = rows.slice(skip, skip + limit); return one ? materialize(rows[0]) : rows.map(materialize);
        }).then(resolve, reject); } };
    };
    t.mock.method(Model, 'init', async () => {});
    t.mock.method(Model, 'find', (filter = {}) => query(() => store.get(Model).filter((row) => matches(row, filter))));
    t.mock.method(Model, 'findById', (key) => query(() => store.get(Model).filter((row) => idOf(row) === idOf(key)), true));
    t.mock.method(Model, 'findOne', (filter) => query(() => store.get(Model).filter((row) => matches(row, filter)), true));
    if (Model === ExtraHours) {
      t.mock.method(Model, 'aggregate', async ([match, set, sort, skip, limit]) => {
        const evaluate = (row, expression) => {
          if (typeof expression === 'string' && expression.startsWith('$')) return valuesAt(row, expression.slice(1).split('.'))[0];
          if (expression?.$eq) return evaluate(row, expression.$eq[0]) === evaluate(row, expression.$eq[1]);
          if (expression?.$cond) {
            const [condition, whenTrue, whenFalse] = expression.$cond;
            return evaluate(row, evaluate(row, condition) ? whenTrue : whenFalse);
          }
          return expression;
        };
        return store.get(Model).filter((row) => matches(row, match.$match))
          .map((row) => ({ ...row, ...Object.fromEntries(Object.entries(set.$set)
            .map(([field, expression]) => [field, evaluate(row, expression)])) }))
          .sort((a, b) => compareRows(a, b, sort.$sort))
          .slice(skip.$skip, skip.$skip + limit.$limit);
      });
      t.mock.method(Model, 'populate', async (rows, references) => {
        const populated = await query(() => rows).populate(references).lean();
        populated.forEach((row, index) => Object.assign(rows[index], row));
        return rows;
      });
    }
    t.mock.method(Model, 'exists', (filter) => query(() => store.get(Model).filter((row) => matches(row, filter)), true));
    t.mock.method(Model, 'distinct', (field, filter = {}) => {
      const value = { session() { return this; }, then(resolve, reject) { return Promise.resolve([...new Set(store.get(Model)
        .filter((row) => matches(row, filter)).flatMap((row) => valuesAt(row, field.split('.'))).map(idOf))]).then(resolve, reject); } }; return value;
    });
    t.mock.method(Model, 'countDocuments', (filter) => { const result = Promise.resolve(store.get(Model).filter((row) => matches(row, filter)).length); result.session = () => result; return result; });
    const write = () => { state.writes.push(Model.modelName); if (state.failModel === Model.modelName) throw new Error('Simulated write failure'); };
    const apply = (row, update) => {
      Object.assign(row, copy(update.$set ?? {}));
      for (const [key, value] of Object.entries(update.$inc ?? {})) row[key] = (row[key] ?? 0) + value;
      if (Model === Draft) row.updatedAt = new Date(Date.parse(row.updatedAt ?? '2027-01-01') + 1000).toISOString();
    };
    t.mock.method(Model, 'updateOne', async (filter, update, options) => {
      assert.equal(options.session, session); const row = store.get(Model).find((row) => matches(row, filter));
      if (row) { write(); apply(row, update); await Model.hydrate(row).validate(); }
      return { matchedCount: row ? 1 : 0 };
    });
    t.mock.method(Model, 'findOneAndUpdate', (filter, update) => query(() => {
      const row = store.get(Model).find((row) => matches(row, filter)); if (!row) return []; write(); apply(row, update); return [row];
    }, true));
    if (Model === User) t.mock.method(User.collection, 'updateOne', async (filter, pipeline, options) => {
      assert.equal(options.session, session);
      const row = store.get(User).find((entry) => matches(entry, filter));
      if (!row) return { matchedCount: 0 };
      write();
      const expression = pipeline[0].$set.pendingRequestTypes;
      if (expression.$setUnion) row.pendingRequestTypes = [...new Set([...(row.pendingRequestTypes ?? []).filter((type) => type !== 'NONE'), 'SLOT_CHANGE'])];
      else if (expression.$let) {
        row.pendingRequestTypes = (row.pendingRequestTypes ?? []).filter((type) => type !== 'SLOT_CHANGE');
        if (!row.pendingRequestTypes.length) row.pendingRequestTypes = ['NONE'];
      } else throw new Error('Unsupported pending-request fixture update');
      return { matchedCount: 1 };
    });
    t.mock.method(Model.prototype, 'save', async function () { await this.validate(); write(); store.get(Model).push(copy(this.toObject())); return this; });
  }
  state.addCourse = ({ number = store.get(Course).length + 10, semester = 6, hours = [2, 2, 2], prerequisites = [], type = 'CORE', published = true } = {}) => {
    const course = { _id: id(number), code: `COURSE${number}`, name: `Course ${number}`, courseType: type, majors: [major._id],
      recommendedSemesters: [{ major: major._id, semester }], lectureHours: hours[0], tutorialHours: hours[1], labHours: hours[2], prerequisites, isArchived: false };
    const offering = { _id: id(number + 1000), course: course._id, term: term._id, publicationStatus: published ? 'published' : 'draft', instructors: [], ...(type === 'ELECTIVE' ? { electiveBlock: 1 } : {}) };
    store.get(Course).push(course); store.get(Offering).push(offering); return { course, offering };
  };
  state.addMeeting = (offering, { type = 'LECTURE', day = 'monday', slot = 1, pattern = 'everyWeek', group = 1, tutorial = 1, published = true } = {}) => {
    const Model = type === 'LECTURE' ? Lecture : Tutorial;
    let source = store.get(Model).find((row) => row.groupNumber === group && (type === 'LECTURE' || row.tutorialNumber === tutorial));
    if (!source) {
      source = { _id: id(2000 + store.get(Lecture).length + store.get(Tutorial).length), academicTerm: term._id, major: major._id,
        semesterNumber: state.student.currentSemester, groupNumber: group, ...(type === 'LECTURE' ? {} : { tutorialNumber: tutorial }),
        plannedStudentCount: 1, publicationStatus: published ? 'published' : 'draft', ...emptyDays() }; store.get(Model).push(source);
    }
    const roomId = id(8000 + ['LECTURE', 'TUTORIAL', 'LAB'].indexOf(type) * 10 + slot);
    if (!store.get(Room).some((room) => room._id === roomId)) store.get(Room).push({ _id: roomId, roomType: type, roomLocation: `${type} room ${slot}` });
    source[day][slot - 1][pattern] = { courseOffering: offering._id, componentType: type, room: roomId,
      instructor: { userId: id(9000 + slot), name: 'Teacher', instructorType: type === 'LECTURE' ? 'Lecturer' : type === 'LAB' ? 'TA Lab' : 'TA Tutorial' } };
    return source;
  };
  state.record = (course, grade, extra = {}) => {
    const record = { _id: id(4000 + store.get(Record).length), student: student._id, course: course._id,
      term: past._id, status: 'completed', grade, ...extra }; store.get(Record).push(record); return record;
  };
  return state;
}
