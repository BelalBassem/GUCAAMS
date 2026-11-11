import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import Major from '../models/majorModel.js';
import Course from '../models/courseModel.js';
import Term from '../models/termModel.js';
import Room from '../models/roomModel.js';
import Offering from '../models/courseOfferingModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import Elective from '../models/electiveScheduleModel.js';
import Assignment from '../models/studentScheduleModel.js';
import Declaration from '../models/electiveDeclarationModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import Approval from '../models/prerequisiteApprovalModel.js';
import Draft from '../models/draftScheduleModel.js';
import Swap from '../models/swapRequestModel.js';
import { resolveTeachingMajors, TEACHING_ROLES } from '../config/teachingMajors.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { balancedSizes, emptyDays, eligibleOffering, sameCohort, idOf, HOUR_FIELDS, INSTRUCTOR_CATEGORY,
  DAY_FIELDS, placeMeetings, NORMAL_CAPACITIES, validateTimetables, flattenTemplate } from '../config/generatedTimetable.js';
import { validateSharedDaysOff } from '../config/generatedDaysOff.js';
import { placeElectiveSchedules, validateElectiveSchedules, flattenElectiveSchedule, sameTutorial, selectionsFitSchedule } from '../config/electiveTimetable.js';
import { isElective, calculateElectiveProgress, electiveTermCount } from '../config/electiveProgress.js';
import { declarationAllowance, validateDeclarationSelections } from '../config/electiveDeclaration.js';
import { calculateStudentStanding, dependencyBlocks } from '../config/studentStanding.js';
import { templateMeetings, seatOccupants, assertSeatCapacity } from '../config/advisingSeats.js';
import { lockStudentsForAcademicRecords } from '../controllers/academicRecordWriteService.js';

export const SEED_ID = 'odd-semester-schedules-winter-2026-v1';
export const SEMESTERS = Object.freeze([1, 3, 5, 7, 9]);
const MODELS = { users: User, majors: Major, courses: Course, terms: Term, rooms: Room, offerings: Offering,
  lectures: Lecture, tutorials: Tutorial, electives: Elective, assignments: Assignment, declarations: Declaration,
  records: AcademicRecord, approvals: Approval, drafts: Draft, swaps: Swap };
const plain = (value) => JSON.parse(JSON.stringify(value));
const fail = (message) => { throw new Error(message); };
const compare = (a, b) => String(a).localeCompare(String(b), 'en');
const cohortKey = (row) => `${idOf(row.major)}:${row.semesterNumber}`;
const templateKey = (row) => `${cohortKey(row)}:${row.groupNumber}:${row.tutorialNumber ?? 0}`;
const seededId = (kind, key) => createHash('sha256').update(`${SEED_ID}:${kind}:${key}`).digest('hex').slice(0, 24);
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
export const snapshotFingerprint = (snapshot) => createHash('sha256').update(JSON.stringify(canonical(plain(snapshot)))).digest('hex');
const uniqueBy = (rows, key, label) => {
  const map = new Map();
  for (const row of rows) {
    const value = key(row);
    if (map.has(value)) fail(`Duplicate ${label}: ${value}. Repair it before running this seed.`);
    map.set(value, row);
  }
  return map;
};
function randomFor(attempt) {
  let state = 74021 + attempt * 7919;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}
function shuffled(rows, random) {
  const result = [...rows];
  for (let at = result.length - 1; at > 0; at--) { const other = Math.floor(random() * (at + 1)); [result[at], result[other]] = [result[other], result[at]]; }
  return result;
}

export async function readOddSemesterSnapshot(session = null) {
  const result = {};
  // No automatic collections/indexes, writes, hooks or registration services in preview.
  // Sequential reads also support a single MongoDB transaction session.
  for (const [key, Model] of Object.entries(MODELS)) {
    let query = Model.find({}).sort({ _id: 1 }).session(session);
    if (key === 'users') query = query.select('_id __v fullName email role isActive major teachingMajor currentSemester studentId advisingReasons advisingEvidence gpa academicStanding');
    result[key] = await query.lean();
  }
  return plain(result);
}

function setup(snapshot) {
  const active = snapshot.terms.filter((term) => term.isActive && !term.isArchived);
  if (active.length !== 1 || active[0].name !== 'Winter 2026' || active[0].makeupAttemptNumber) fail('Winter 2026 must be the single active, non-archived regular term.');
  const term = active[0];
  const majors = Object.values(resolveTeachingMajors(snapshot.majors));
  const majorIds = new Set(majors.map(idOf));
  const target = (row) => idOf(row.academicTerm) === idOf(term) && majorIds.has(idOf(row.major)) && SEMESTERS.includes(row.semesterNumber);
  const students = snapshot.users.filter((user) => user.isActive && ['normal_student', 'advising_student'].includes(user.role)
    && majorIds.has(idOf(user.major)) && SEMESTERS.includes(user.currentSemester));
  const normals = students.filter((user) => user.role === 'normal_student');
  if (!normals.length) fail('No active normal students match the target cohorts.');
  for (const student of normals) assertNormalStanding(student, snapshot, snapshot.records);
  const targetSources = new Set([...snapshot.lectures, ...snapshot.tutorials, ...snapshot.electives].filter(target).map(idOf));
  if (snapshot.drafts.some((draft) => idOf(draft.academicTerm) === idOf(term)
    && draft.selectedMeetings?.some((row) => targetSources.has(row.slotId.split(':')[1])))) fail('An advising draft holds meetings in the schedules being rebuilt. No repair was applied.');
  if (snapshot.swaps.some((request) => target(request) && request.status === 'OPEN')) fail('An open swap request references a target cohort. Resolve it before rebuilding.');
  const assignments = snapshot.assignments.filter((row) => idOf(row.academicTerm) === idOf(term));
  uniqueBy(assignments, (row) => idOf(row.student), 'student/term assignment');
  for (const row of assignments.filter(target)) {
    const user = snapshot.users.find((entry) => idOf(entry) === idOf(row.student));
    if (!user || user.role !== 'normal_student' || !majorIds.has(idOf(user.major)) || !SEMESTERS.includes(user.currentSemester)) fail('An existing target assignment has an unsuitable or missing student; resolve that reference first.');
  }
  return { term, majors, majorIds, target, students, normals };
}

function assertNormalStanding(student, snapshot, records) {
  const standing = calculateStudentStanding({ student, courses: snapshot.courses, terms: snapshot.terms, majors: snapshot.majors,
    records: records.filter((row) => idOf(row.student) === idOf(student)),
    approvals: snapshot.approvals.filter((row) => idOf(row.student) === idOf(student) && !row.revokedAt), asOf: snapshot.asOf ? new Date(snapshot.asOf) : new Date() });
  if (standing.role !== 'normal_student' || standing.standingConfigurationIssues.length) fail(`Student ${student.studentId ?? idOf(student)} is not academically eligible for normal assignment: ${[...standing.advisingReasons, ...standing.standingConfigurationIssues].join('; ')}`);
}

function prepareOfferings(snapshot, context) {
  const { term, majorIds } = context;
  const relevant = snapshot.courses.filter((course) => !course.isArchived && course.recommendedSemesters?.some((entry) => majorIds.has(idOf(entry.major)) && SEMESTERS.includes(entry.semester)))
    .sort((a, b) => compare(a.code, b.code));
  const existing = uniqueBy(snapshot.offerings.filter((row) => idOf(row.term) === idOf(term)), (row) => idOf(row.course), 'course/term offering');
  const staff = snapshot.users.filter((user) => user.isActive && TEACHING_ROLES.includes(user.role)).sort((a, b) => compare(a.email, b.email));
  const users = new Map(staff.map((user) => [idOf(user), user]));
  const blockCounts = [0, 0];
  for (const course of relevant.filter(isElective)) {
    const block = existing.get(idOf(course))?.electiveBlock;
    if (block != null && ![1, 2].includes(block)) fail(`${course.code}: existing elective block must be 1 or 2.`);
    if (block) blockCounts[block - 1]++;
  }
  const changed = relevant.map((course) => {
    const old = existing.get(idOf(course));
    const pool = staff.filter((user) => course.majors.some((major) => idOf(major) === idOf(user.teachingMajor)));
    if (!pool.length) fail(`${course.code}: no active teaching account matches this course’s majors.`);
    const instructors = new Map();
    const add = (user, instructorType) => instructors.set(`${idOf(user)}:${instructorType}`, { userId: user._id, name: user.fullName, email: user.email, instructorType });
    for (const row of old?.instructors ?? []) {
      const user = users.get(idOf(row.userId));
      if (user && pool.includes(user) && Object.values(INSTRUCTOR_CATEGORY).includes(row.instructorType)) add(user, row.instructorType);
    }
    // Offering rosters are pools, not simultaneous teaching commitments. Giving
    // the planner several eligible accounts prevents a single arbitrary TA bottleneck.
    for (const [component, field] of Object.entries(HOUR_FIELDS)) if (course[field] > 0) for (const user of pool) add(user, INSTRUCTOR_CATEGORY[component]);
    let electiveBlock = old?.electiveBlock;
    if (isElective(course) && !electiveBlock) {
      electiveBlock = blockCounts[0] <= blockCounts[1] ? 1 : 2;
      blockCounts[electiveBlock - 1]++;
    }
    return { _id: old?._id ?? seededId('offering', `${idOf(term)}:${idOf(course)}`), course: course._id, term: term._id,
      publicationStatus: 'published', instructors: [...instructors.values()], ...(electiveBlock ? { electiveBlock } : {}) };
  });
  const byCourse = new Map(snapshot.courses.map((course) => [idOf(course), course]));
  const overrides = new Map(changed.map((row) => [idOf(row), row]));
  const offerings = [...snapshot.offerings.filter((row) => idOf(row.term) === idOf(term)).map((row) => overrides.get(idOf(row)) ?? row),
    ...changed.filter((row) => !existing.has(idOf(row.course)))].map((row) => ({ ...row, course: byCourse.get(idOf(row.course)) }));
  if (offerings.some((row) => !row.course)) fail('An existing active-term offering references a missing course.');
  return { changed, offerings, relevant };
}

function makeCohorts(snapshot, context) {
  return context.majors.flatMap((major) => SEMESTERS.map((semesterNumber) => {
    const members = context.students.filter((user) => idOf(user.major) === idOf(major) && user.currentSemester === semesterNumber);
    const retained = snapshot.assignments.filter((row) => context.target(row) && idOf(row.major) === idOf(major) && row.semesterNumber === semesterNumber)
      .map((row) => snapshot.users.find((user) => idOf(user) === idOf(row.student))).filter((user) => !user.isActive);
    const count = new Set([...members, ...retained].map(idOf)).size;
    return { academicTerm: context.term._id, major: major._id, semesterNumber, count, label: `${major.name} semester ${semesterNumber}` };
  })).filter((cohort) => cohort.count);
}

export function teachingWorkload(snapshot, context, offerings) {
  const demand = new Map(context.majors.map((major) => [idOf(major), 0]));
  for (const cohort of makeCohorts(snapshot, context)) {
    const groups = balancedSizes(cohort.count, NORMAL_CAPACITIES.LECTURE);
    const subgroups = groups.reduce((sum, count) => sum + balancedSizes(count, NORMAL_CAPACITIES.TUTORIAL).length, 0);
    const core = offerings.filter((row) => eligibleOffering(row, cohort));
    let hours = core.reduce((sum, row) => sum + row.course.lectureHours / 2 * groups.length
      + (row.course.tutorialHours + row.course.labHours) / 2 * subgroups, 0);
    if (cohort.semesterNumber === 9) hours += offerings.filter((row) => isElective(row.course) && row.publicationStatus === 'published'
      && row.course.majors.some((major) => idOf(major) === idOf(cohort.major))).length * 2 * subgroups;
    demand.set(idOf(cohort.major), demand.get(idOf(cohort.major)) + hours);
  }
  const outsideCore = [...snapshot.lectures, ...snapshot.tutorials].filter((row) => idOf(row.academicTerm) === idOf(context.term) && !context.target(row));
  const outsideElectives = snapshot.electives.filter((row) => idOf(row.academicTerm) === idOf(context.term) && !context.target(row));
  const outside = [...outsideCore.flatMap(flattenTemplate), ...outsideElectives.flatMap((row) => flattenElectiveSchedule(row, offerings))]
    .reduce((sum, row) => sum + (row.weekPattern === 'EVERY_WEEK' ? 1 : 0.5), 0);
  return { demand, required: [...demand.values()].reduce((sum, count) => sum + count, outside) };
}

function addRequiredTeachingAccounts(snapshot, context, offerings) {
  const workload = teachingWorkload(snapshot, context, offerings);
  const staff = snapshot.users.filter((user) => user.isActive && TEACHING_ROLES.includes(user.role) && context.majorIds.has(idOf(user.teachingMajor)));
  const newUsers = [];
  // User-approved extension: create demo teachers only when the existing pool
  // cannot cover even the theoretical workload. The seed then leaves 20% search
  // headroom; this is a bootstrap heuristic, not a new application workload rule.
  const target = workload.required > staff.length * 30 ? Math.ceil(workload.required / 24) : staff.length;
  const emails = new Set(snapshot.users.map((user) => user.email.toLowerCase()));
  while (staff.length + newUsers.length < target) {
    const major = [...context.majors].sort((a, b) => {
      const count = (row) => [...staff, ...newUsers].filter((user) => idOf(user.teachingMajor) === idOf(row)).length;
      return workload.demand.get(idOf(b)) / Math.max(1, count(b)) - workload.demand.get(idOf(a)) / Math.max(1, count(a));
    })[0];
    const label = major.name === 'Computer Science and Engineering' ? 'CSEN' : 'DMET';
    let number = 1, email;
    do { email = `schedule.repair.winter2026.${label.toLowerCase()}.${String(number++).padStart(2, '0')}@guc.edu.eg`; } while (emails.has(email));
    emails.add(email);
    newUsers.push({ _id: seededId('teacher', email), fullName: `Winter 2026 Schedule Staff ${label} ${String(number - 1).padStart(2, '0')}`,
      email, role: 'staff', isActive: true, teachingMajor: major._id, password: randomBytes(32).toString('base64url') });
  }
  snapshot.users.push(...newUsers);
  return { newUsers, weeklyMeetings: workload.required, previousTeachers: staff.length };
}

// Reuse the production placement engine in small resource-balanced steps, then
// validate the complete replacement with the normal hard scheduling rules.
const teachingDomains = new WeakMap();
function placeSeedComponents(kind, documents, parents, offerings, rooms, existing, electives, allOfferings, reserveSlots, random) {
  const allMeetingCount = offerings.reduce((sum, offering) => sum + Object.values(HOUR_FIELDS).reduce((total, field) => total + Math.ceil(offering.course[field] / 2), 0), 0);
  const usedByGroup = new Map();
  const completed = [];
  const electiveMeetings = electives.flatMap((row) => flattenElectiveSchedule(row, allOfferings));
  if (kind === 'LECTURE') {
    const busy = existing.flatMap(flattenTemplate).concat(electiveMeetings);
    const dayLoad = (day) => busy.filter((meeting) => meeting.day === day).reduce((sum, meeting) => sum + (meeting.weekPattern === 'EVERY_WEEK' ? 1 : 0.5), 0);
    // Elective cohorts are placed first. Later cohorts share one day off on
    // their busiest resource day, rather than forcing a meeting into a full day.
    const domain = documents[0].semesterNumber === 9 ? DAY_FIELDS : [...DAY_FIELDS].sort((a, b) => dayLoad(a) - dayLoad(b)).slice(0, 5);
    for (const parent of parents) teachingDomains.set(parent, domain);
  }
  // Spread bootstrap meetings instead of searching vast equivalent room
  // permutations for a compact layout. Each one-meeting placement still uses
  // the production engine, followed by authoritative full-course validation.
  for (const document of documents) {
    const parent = kind === 'TUTORIAL' ? parents.find((row) => row.groupNumber === document.groupNumber) : null;
    const tasks = offerings.flatMap((offering) => Object.entries(HOUR_FIELDS).flatMap(([component, field]) => {
      if ((kind === 'LECTURE') !== (component === 'LECTURE')) return [];
      return Array.from({ length: Math.ceil(offering.course[field] / 2) }, (_, index) => ({ offering, component, field, alternating: index >= Math.floor(offering.course[field] / 2) }));
    })).sort((a, b) => Number(a.alternating) - Number(b.alternating) || a.offering.instructors.length - b.offering.instructors.length);
    const domain = teachingDomains.get(parent ?? document) ?? DAY_FIELDS;
    const permitted = usedByGroup.get(document.groupNumber) ?? domain;
    for (const task of tasks) {
      const own = [...(parent ? flattenTemplate(parent) : []), ...flattenTemplate(document)];
      const usedDays = new Set(own.map((meeting) => meeting.day));
      const busy = [...existing, ...completed, document].flatMap(flattenTemplate).concat(electiveMeetings);
      const load = (day) => busy.filter((meeting) => meeting.day === day).reduce((sum, meeting) => sum + (meeting.weekPattern === 'EVERY_WEEK' ? 1 : 0.5), 0);
      const days = shuffled(permitted, random).sort((a, b) => Number(usedDays.has(a)) - Number(usedDays.has(b)) || load(a) - load(b));
      const oneMeeting = { ...task.offering, course: { ...task.offering.course, lectureHours: 0, tutorialHours: 0, labHours: 0,
        [task.field]: task.alternating ? 1 : 2 } };
      let placed = false;
      for (const day of days) {
        try {
          placeMeetings([document], [oneMeeting], rooms, [...existing, ...completed, document], { random, compact: false,
            allowedDays: new Map([[document.groupNumber, [day]]]), existingMeetings: electiveMeetings, maxNodes: 30000, maxMilliseconds: 300 });
          placed = true; break;
        } catch (error) { if (!['SCHEDULE_CONFLICT', 'SCHEDULING_SEARCH_LIMIT'].includes(error.code)) throw error; }
      }
      if (!placed) fail(`No remaining resource position for ${task.offering.course.code} ${task.component}.`);
    }
    completed.push(document);
    if (kind === 'TUTORIAL') {
      const meetings = [parent, document].flatMap(flattenTemplate);
      const used = [...new Set(meetings.map((meeting) => meeting.day))];
      if (used.length !== Math.min(domain.length, allMeetingCount)) fail(`Bootstrap teaching-day coverage could not be balanced: group ${document.groupNumber}/${document.tutorialNumber} uses ${used.length} days, expected ${Math.min(domain.length, allMeetingCount)}.`);
      usedByGroup.set(document.groupNumber, used);
      const free = DAY_FIELDS.filter((day) => !used.includes(day));
      document.generationPolicy = parent.generationPolicy = { version: 1, targetDaysOff: Math.min(2, free.length), offDays: free.slice(0, 2), searchLimited: false };
      const occupied = new Set(meetings.map((meeting) => `${meeting.day}:${meeting.slot}`));
      if (30 - occupied.size - free.slice(0, 2).length * 5 < reserveSlots) fail('Insufficient weekly positions remain for elective blocks.');
    }
  }
  if (kind === 'TUTORIAL') validateSharedDaysOff(parents, documents);
}

function rebuildTemplates(snapshot, context, offerings, { attempts = 6, log = () => {} } = {}) {
  const oldLectures = uniqueBy(snapshot.lectures.filter(context.target), templateKey, 'lecture group');
  const oldTutorials = uniqueBy(snapshot.tutorials.filter(context.target), templateKey, 'tutorial group');
  const oldElectives = uniqueBy(snapshot.electives.filter(context.target), templateKey, 'elective group');
  const cohorts = makeCohorts(snapshot, context);
  const cost = (cohort) => {
    const hours = offerings.filter((offering) => eligibleOffering(offering, cohort)).reduce((sum, row) => sum + Object.values(HOUR_FIELDS).reduce((total, field) => total + row.course[field], 0), 0);
    return Math.ceil(cohort.count / 8) * (hours + (cohort.semesterNumber === 9 ? 40 : 0));
  };
  const ordered = [...cohorts].sort((a, b) => Number(b.semesterNumber === 9) - Number(a.semesterNumber === 9) || cost(b) - cost(a) || compare(cohortKey(a), cohortKey(b)));
  const identity = (old, kind, row) => ({ ...row, _id: old.get(templateKey(row))?._id ?? seededId(kind, `${idOf(context.term)}:${templateKey(row)}`) });
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const random = randomFor(attempt);
    const state = { lectures: snapshot.lectures.filter((row) => idOf(row.academicTerm) === idOf(context.term) && !context.target(row)),
      tutorials: snapshot.tutorials.filter((row) => idOf(row.academicTerm) === idOf(context.term) && !context.target(row)),
      electives: snapshot.electives.filter((row) => idOf(row.academicTerm) === idOf(context.term) && !context.target(row)) };
    const rooms = shuffled(snapshot.rooms, random);
    const rosterOptions = offerings.map((row) => ({ ...row, instructors: shuffled(row.instructors, random) }));
    try {
      const order = attempt ? [...shuffled(ordered.filter((row) => row.semesterNumber === 9), random), ...shuffled(ordered.filter((row) => row.semesterNumber !== 9), random)] : ordered;
      for (const cohort of order) {
        log(`Planning ${cohort.label} (${cohort.count} students; attempt ${attempt + 1})`);
        const base = { academicTerm: cohort.academicTerm, major: cohort.major, semesterNumber: cohort.semesterNumber };
        const coreOfferings = rosterOptions.filter((row) => eligibleOffering(row, cohort));
        if (!coreOfferings.length && cohort.semesterNumber < 9) fail(`${cohort.label}: no eligible core offerings.`);
        const parents = balancedSizes(cohort.count, NORMAL_CAPACITIES.LECTURE).map((plannedStudentCount, index) => identity(oldLectures, 'lecture', {
          ...base, groupNumber: index + 1, plannedStudentCount, publicationStatus: 'published', offeringIds: coreOfferings.map(idOf), ...emptyDays() }));
        const reserveSlots = electiveTermCount(context.majors.find((row) => idOf(row) === idOf(cohort.major)), cohort.semesterNumber) * 2;
        log(`  Lecture placement: ${coreOfferings.map((row) => `${row.course.code}(${row.course.lectureHours}/${row.course.tutorialHours}/${row.course.labHours})`).join(', ')}`);
        if (coreOfferings.length) placeSeedComponents('LECTURE', parents, parents, coreOfferings, rooms, [...state.lectures, ...state.tutorials], state.electives, rosterOptions, reserveSlots, random);
        state.lectures.push(...parents);
        const children = parents.flatMap((parent) => balancedSizes(parent.plannedStudentCount, NORMAL_CAPACITIES.TUTORIAL).map((plannedStudentCount, index) => identity(oldTutorials, 'tutorial', {
          ...base, groupNumber: parent.groupNumber, tutorialNumber: index + 1, plannedStudentCount, publicationStatus: 'published', offeringIds: coreOfferings.map(idOf), ...emptyDays() })));
        log(`  Tutorial/lab placement: ${children.length} subgroups`);
        if (coreOfferings.length) placeSeedComponents('TUTORIAL', children, parents, coreOfferings, rooms, [...state.lectures, ...state.tutorials], state.electives, rosterOptions, reserveSlots, random);
        state.tutorials.push(...children);
        validateSharedDaysOff(parents, children);
        if (cohort.semesterNumber === 9) {
          const count = electiveTermCount(context.majors.find((row) => idOf(row) === idOf(cohort.major)), 9);
          if (count !== 2) fail(`${cohort.label}: expected the confirmed two elective blocks.`);
          const overlays = placeElectiveSchedules({ cohort: base, tutorials: children, core: [...state.lectures, ...state.tutorials],
            offerings: rosterOptions, rooms, existing: state.electives, blockCount: count });
          state.electives.push(...overlays.map((row) => identity(oldElectives, 'elective', { ...row, publicationStatus: 'published' })));
        }
      }
      validateTimetables([...state.lectures, ...state.tutorials], offerings, snapshot.rooms);
      validateElectiveSchedules(state.electives, [...state.lectures, ...state.tutorials], offerings, snapshot.rooms, snapshot.majors);
      return { ...state, cohorts };
    } catch (error) { lastError = error; log(`Planning attempt ${attempt + 1} could not complete: ${error.message}`); }
  }
  fail(`No valid full-term replacement was found; no business data was written. ${lastError?.message}`);
}

function allocateStudents(snapshot, context, templates) {
  const current = snapshot.assignments.filter((row) => idOf(row.academicTerm) === idOf(context.term));
  const result = current.filter((row) => !context.target(row) && !context.normals.some((student) => idOf(student) === idOf(row.student)));
  const byStudent = new Map(current.map((row) => [idOf(row.student), row]));
  const targets = [...context.normals, ...current.filter(context.target).map((row) => snapshot.users.find((student) => idOf(student) === idOf(row.student))).filter((student) => !student.isActive)];
  const students = [...new Map(targets.map((student) => [idOf(student), student])).values()].sort((a, b) => compare(a.studentId, b.studentId) || compare(idOf(a), idOf(b)));
  const declarations = snapshot.declarations.filter((row) => idOf(row.academicTerm) === idOf(context.term));
  const groupCount = (cohort, group) => result.filter((row) => sameCohort(row, cohort) && row.groupNumber === group).length;
  const subgroupCount = (cohort, group, tutorial) => result.filter((row) => sameCohort(row, cohort) && row.groupNumber === group && row.tutorialNumber === tutorial).length;
  const available = (cohort, template) => groupCount(cohort, template.groupNumber) < NORMAL_CAPACITIES.LECTURE
    && subgroupCount(cohort, template.groupNumber, template.tutorialNumber) < NORMAL_CAPACITIES.TUTORIAL;
  const candidates = (student) => {
    const cohort = { academicTerm: context.term._id, major: student.major, semesterNumber: student.currentSemester };
    const selections = declarations.find((row) => idOf(row.student) === idOf(student))?.selections ?? [];
    return templates.tutorials.filter((row) => sameCohort(row, cohort) && available(cohort, row)
      && selectionsFitSchedule(selections, templates.electives.find((overlay) => sameTutorial(row, overlay))))
      .sort((a, b) => groupCount(cohort, a.groupNumber) - groupCount(cohort, b.groupNumber)
        || a.groupNumber - b.groupNumber || subgroupCount(cohort, a.groupNumber, a.tutorialNumber) - subgroupCount(cohort, b.groupNumber, b.tutorialNumber)
        || a.tutorialNumber - b.tutorialNumber);
  };
  // Retain valid saved placements before allocating any new seats.
  const pending = [];
  for (const student of students) {
    const old = byStudent.get(idOf(student));
    const compatible = old && candidates(student).find((row) => sameCohort(row, old) && row.groupNumber === old.groupNumber && row.tutorialNumber === old.tutorialNumber);
    if (compatible) result.push(old); else pending.push(student);
  }
  for (const student of pending) {
    const chosen = candidates(student)[0];
    if (!chosen) fail(`No compatible normal-student seat is available for ${student.studentId}.`);
    result.push({ ...(byStudent.get(idOf(student)) ?? {}), _id: byStudent.get(idOf(student))?._id ?? seededId('assignment', `${idOf(context.term)}:${idOf(student)}`),
      academicTerm: context.term._id, student: student._id, major: student.major, semesterNumber: student.currentSemester,
      groupNumber: chosen.groupNumber, tutorialNumber: chosen.tutorialNumber });
  }
  return result;
}

function originTerm(student, courseId, context, snapshot) {
  const history = snapshot.records.filter((row) => idOf(row.student) === idOf(student) && idOf(row.course) === courseId);
  const evidence = student.advisingEvidence?.find((row) => row.courseId === courseId)?.originTermId;
  const ids = new Set([context.term._id, evidence, ...history.flatMap((row) => [row.term, row.originTerm])].filter(Boolean).map(idOf));
  return snapshot.terms.filter((row) => ids.has(idOf(row))).sort((a, b) => new Date(a.termStart) - new Date(b.termStart))[0]?._id ?? context.term._id;
}

function fillElectiveSelections(snapshot, context, templates, assignments, offerings) {
  const declarations = plain(snapshot.declarations.filter((row) => idOf(row.academicTerm) === idOf(context.term)));
  uniqueBy(declarations, (row) => idOf(row.student), 'student/term elective declaration');
  uniqueBy(snapshot.records, (row) => `${idOf(row.student)}:${idOf(row.course)}:${idOf(row.term)}`, 'academic enrollment');
  const records = [];
  const state = { ...templates, offerings, assignments, declarations, drafts: snapshot.drafts.filter((row) => idOf(row.academicTerm) === idOf(context.term)) };
  state.meetings = templateMeetings(state);
  const occupants = seatOccupants(state);
  const termMap = new Map(snapshot.terms.map((row) => [idOf(row), row]));
  const students = context.normals.filter((student) => student.currentSemester === 9).sort((a, b) => compare(a.studentId, b.studentId) || compare(idOf(a), idOf(b)));
  for (const student of students) {
    const assignment = assignments.find((row) => idOf(row.student) === idOf(student));
    const overlay = templates.electives.find((row) => sameTutorial(row, assignment));
    if (!overlay) fail(`${student.studentId}: no assigned elective schedule.`);
    const saved = declarations.find((row) => idOf(row.student) === idOf(student));
    const retained = saved?.selections ?? [];
    if (!selectionsFitSchedule(retained, overlay)) fail(`${student.studentId}: the rebuilt schedule cannot preserve existing elective choices.`);
    for (const row of retained) {
      const offering = offerings.find((entry) => idOf(entry) === idOf(row.courseOffering));
      const record = snapshot.records.find((entry) => idOf(entry) === idOf(row.academicRecord));
      if (!record || !offering || idOf(record.student) !== idOf(student) || idOf(record.term) !== idOf(context.term) || idOf(record.course) !== idOf(offering.course)) fail(`${student.studentId}: an existing elective academic-record reference is inconsistent.`);
    }
    const history = [...snapshot.records, ...records].filter((row) => idOf(row.student) === idOf(student));
    const major = context.majors.find((row) => idOf(row) === idOf(student.major));
    const progress = calculateElectiveProgress({ student, major, courses: snapshot.courses, records: history, terms: snapshot.terms, asOf: new Date(snapshot.asOf) });
    const count = declarationAllowance({ student, major, progress, records: history, courses: snapshot.courses, termId: context.term._id, selections: retained });
    const needed = Math.max(0, count - retained.length);
    if (!needed) continue;
    const blocks = overlay.blocks.filter((block) => !retained.some((row) => row.blockNumber === block.blockNumber));
    const possibilities = [];
    function enumerate(at, picked) {
      if (picked.length === needed) { possibilities.push(picked); return; }
      if (at >= blocks.length) return;
      for (const option of blocks[at].options) {
        const offering = offerings.find((row) => idOf(row) === idOf(option.courseOffering));
        if (!offering || !isElective(offering.course) || progress.passedCourseIds.includes(idOf(offering.course))
          || history.some((row) => idOf(row.course) === idOf(offering.course) && (row.status === 'in-progress' || idOf(row.term) === idOf(context.term)))
          || retained.some((row) => idOf(row.courseOffering) === idOf(offering))) continue;
        enumerate(at + 1, [...picked, { blockNumber: blocks[at].blockNumber, offering }]);
      }
      enumerate(at + 1, picked);
    }
    enumerate(0, []);
    const eligible = possibilities.flatMap((choices) => {
      const staged = choices.map(({ offering }) => ({ _id: seededId('record', `${idOf(student)}:${idOf(offering.course)}:${idOf(context.term)}`), student: student._id,
        course: offering.course._id, term: context.term._id, originTerm: originTerm(student, idOf(offering.course), context, snapshot), status: 'in-progress' }));
      const approvals = snapshot.approvals.filter((row) => idOf(row.student) === idOf(student) && !row.revokedAt);
      if (new Set(choices.map(({ offering }) => idOf(offering.course))).size !== choices.length || choices.some(({ offering }) => dependencyBlocks(offering.course, context.term, [...history, ...staged], approvals, termMap).length)) return [];
      const meetings = choices.flatMap(({ offering, blockNumber }) => state.meetings.filter((meeting) => meeting.sourceKind === 'ELECTIVE'
        && sameTutorial(meeting, assignment) && idOf(meeting.courseOffering) === idOf(offering) && meeting.blockNumber === blockNumber));
      if (meetings.length !== choices.length * 2 || meetings.some((meeting) => occupants.get(meeting.slotId).size + Number(!occupants.get(meeting.slotId).has(idOf(student))) > NORMAL_CAPACITIES[meeting.componentType])) return [];
      const score = meetings.reduce((total, meeting) => total + occupants.get(meeting.slotId).size / meeting.capacity, 0);
      return [{ choices, staged, meetings, score, codes: choices.map(({ offering }) => offering.course.code).sort().join(':') }];
    }).sort((a, b) => a.score - b.score || compare(a.codes, b.codes));
    const choice = eligible[0];
    if (!choice) fail(`${student.studentId}: no complete, eligible elective combination has seats.`);
    const final = [...retained, ...choice.choices.map(({ offering, blockNumber }, index) => ({ blockNumber, courseOffering: offering._id, academicRecord: choice.staged[index]._id }))];
    validateDeclarationSelections(final.map((row) => ({ blockNumber: row.blockNumber, offeringId: idOf(row.courseOffering) })), overlay, count);
    assertNormalStanding(student, snapshot, [...snapshot.records, ...records, ...choice.staged]);
    records.push(...choice.staged);
    if (saved) { saved.selections = final; saved.revision = (saved.revision ?? 0) + 1; }
    else declarations.push({ _id: seededId('declaration', `${idOf(context.term)}:${idOf(student)}`), student: student._id, academicTerm: context.term._id, selections: final, revision: 1 });
    for (const meeting of choice.meetings) occupants.get(meeting.slotId).add(idOf(student));
  }
  assertSeatCapacity(state);
  return { declarations, records };
}

export async function planOddSemesterSchedules(input, { asOf = new Date(), attempts = 6, log } = {}) {
  const snapshot = plain(input);
  snapshot.asOf = asOf.toISOString();
  const context = setup(snapshot);
  let prepared = prepareOfferings(snapshot, context);
  const teaching = addRequiredTeachingAccounts(snapshot, context, prepared.offerings);
  if (teaching.newUsers.length) {
    log?.(`Teaching capacity: ${teaching.weeklyMeetings} weekly meetings; adding ${teaching.newUsers.length} demo teaching accounts to ${teaching.previousTeachers} existing teachers.`);
    prepared = prepareOfferings(snapshot, context);
  }
  const templates = rebuildTemplates(snapshot, context, prepared.offerings, { attempts, log });
  const assignments = allocateStudents(snapshot, context, templates);
  const elective = fillElectiveSelections(snapshot, context, templates, assignments, prepared.offerings);
  const writes = { users: teaching.newUsers, offerings: prepared.changed,
    lectures: templates.lectures.filter(context.target), tutorials: templates.tutorials.filter(context.target), electives: templates.electives.filter(context.target),
    assignments: assignments.filter(context.target), declarations: elective.declarations.filter((row) => context.normals.some((student) => idOf(student) === idOf(row.student))), records: elective.records };
  for (const [key, rows] of Object.entries(writes)) for (let index = 0; index < rows.length; index++) {
    const document = new MODELS[key](rows[index]);
    if (key === 'users') {
      // The full asynchronous teaching-major check and password hash run again
      // in User.save inside the apply transaction. Planning remains read-only.
      const error = document.validateSync();
      if (error) throw error;
    } else await document.validate();
    rows[index] = plain(document.toObject());
  }
  const removals = {};
  for (const key of ['lectures', 'tutorials', 'electives']) removals[key] = snapshot[key].filter((row) => context.target(row) && !writes[key].some((entry) => idOf(entry) === idOf(row))).map(idOf);
  const counts = Object.fromEntries(Object.entries(writes).map(([key, rows]) => {
    const previous = new Map(input[key].map((row) => [idOf(row), row]));
    return [key, { created: rows.filter((row) => !previous.has(idOf(row))).length,
      updated: rows.filter((row) => previous.has(idOf(row)) && signature(row) !== signature(previous.get(idOf(row)))).length,
      retained: rows.filter((row) => previous.has(idOf(row)) && signature(row) === signature(previous.get(idOf(row)))).length, removed: removals[key]?.length ?? 0 }];
  }));
  return { termId: context.term._id, fingerprint: snapshotFingerprint(input), writes, removals,
    summary: { seedId: SEED_ID, term: context.term.name, relevantCourses: prepared.relevant.length, cohorts: templates.cohorts.length,
      activeNormalStudentsAssigned: context.normals.length, seedOnlyElectiveDeadlineException: true,
      weeklyTeachingMeetings: teaching.weeklyMeetings, additionalDemoTeachingAccounts: teaching.newUsers.length, counts } };
}

function signature(row) {
  const { createdAt, updatedAt, __v, ...data } = row;
  return JSON.stringify(canonical(data));
}

async function writePlan(plan, session) {
  for (const [key, rows] of Object.entries(plan.writes)) {
    const Model = MODELS[key];
    if (key === 'users') {
      // Use save, not bulk insertion: the existing hook hashes each random
      // password exactly once. Never replace an existing account or log secrets.
      for (const row of rows) {
        if (await User.exists({ $or: [{ _id: row._id }, { email: row.email }] }).session(session)) fail('A proposed demo teaching account is already occupied.');
        await new User(row).save({ session });
      }
      continue;
    }
    const existing = await Model.find({ _id: { $in: rows.map((row) => row._id) } }).session(session).lean();
    const previous = new Map(existing.map((row) => [idOf(row), plain(row)]));
    const operations = rows.flatMap((row) => {
      const old = previous.get(idOf(row));
      if (old && signature(old) === signature(row)) return [];
      if (key === 'records' && old) fail('A proposed new academic-record ID is already occupied.');
      return [{ replaceOne: { filter: { _id: row._id }, replacement: { ...row,
        ...(old?.createdAt ? { createdAt: old.createdAt } : {}), ...(old && key !== 'offerings' ? { __v: (old.__v ?? 0) + 1 } : {}) }, upsert: true } }];
    });
    if (operations.length) await Model.bulkWrite(operations, { session, ordered: true });
  }
  for (const [key, ids] of Object.entries(plan.removals)) if (ids.length) await MODELS[key].deleteMany({ _id: { $in: ids }, academicTerm: plan.termId }).session(session);
}

const defaultIO = {
  read: readOddSemesterSnapshot,
  readMarker: (session = null) => mongoose.connection.db.collection('SeedRuns').findOne({ _id: SEED_ID }, { session }),
  prepare: async () => {
    for (const key of ['users', 'offerings', 'lectures', 'tutorials', 'electives', 'assignments', 'declarations', 'records']) await MODELS[key].createIndexes();
    try { await mongoose.connection.db.createCollection('SeedRuns'); } catch (error) { if (error.code !== 48) throw error; }
  },
  transaction: (termId, work) => withOfferingTermTransaction(termId, work, { lockCurriculum: true }),
  lockStudents: (ids, session) => lockStudentsForAcademicRecords(ids, session),
  write: writePlan,
  mark: (plan, session) => mongoose.connection.db.collection('SeedRuns').insertOne({ _id: SEED_ID, academicTerm: new mongoose.Types.ObjectId(plan.termId),
    completedAt: new Date(), inputFingerprint: plan.fingerprint, summary: plan.summary }, { session }),
};

export async function seedOddSemesterSchedules({ apply = false, asOf = new Date(), attempts = 6, log = () => {}, io = defaultIO } = {}) {
  if (await io.readMarker()) return { mode: 'unchanged', seedId: SEED_ID, message: 'Winter 2026 scheduling repair already completed; nothing was changed.' };
  const plan = await planOddSemesterSchedules(await io.read(), { asOf, attempts, log });
  if (!apply) return { mode: 'preview', ...plan.summary };
  await io.prepare();
  return io.transaction(plan.termId, async (session) => {
    if (await io.readMarker(session)) return { mode: 'unchanged', seedId: SEED_ID };
    if (snapshotFingerprint(await io.read(session)) !== plan.fingerprint) fail('Database inputs changed during planning. No repair was applied; run the seed again.');
    await io.lockStudents(plan.writes.assignments.map((row) => row.student), session);
    await io.write(plan, session);
    await io.mark(plan, session);
    return { mode: 'apply', ...plan.summary };
  });
}

async function main() {
  if (process.argv.slice(2).some((arg) => arg !== '--apply') || process.argv.filter((arg) => arg === '--apply').length > 1) fail('Usage: npm run seed:odd-semester-schedules [-- --apply]');
  const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let uri;
  try { uri = dotenv.parse(await readFile(path.join(serverDir, '.env'))).MONGO_URL; } catch { fail('Could not read server/.env.'); }
  if (!uri) fail('MONGO_URL is missing from server/.env.');
  try {
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    console.log(`Database: ${mongoose.connection.db.databaseName}`);
    console.log(JSON.stringify(await seedOddSemesterSchedules({ apply: process.argv.includes('--apply'), log: console.log }), null, 2));
  } finally { await mongoose.disconnect(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => {
  console.error(error.name === 'Error' ? error.message : `Scheduling repair failed (${error.name}); the repair transaction was not completed.`);
  process.exitCode = 1;
});
