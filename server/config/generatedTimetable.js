import { isElective } from './electiveProgress.js';
import { TEACHING_DAYS, instructorMatches } from './teachingTimetable.js';

export const DAY_FIELDS = Object.freeze(TEACHING_DAYS.map((day) => day.toLowerCase()));
export const PATTERN_FIELDS = Object.freeze({ everyWeek: 'EVERY_WEEK', oddWeeks: 'ODD_WEEKS', evenWeeks: 'EVEN_WEEKS' });
export const CAPACITIES = Object.freeze({ LECTURE: 20, TUTORIAL: 10, LAB: 10 });
export const NORMAL_ASSIGNMENT_RATIO = 0.8;
export const NORMAL_CAPACITIES = Object.freeze(Object.fromEntries(
  Object.entries(CAPACITIES).map(([component, capacity]) => [component, Math.floor(capacity * NORMAL_ASSIGNMENT_RATIO)]),
));
export const INSTRUCTOR_CATEGORY = Object.freeze({ LECTURE: 'Lecturer', TUTORIAL: 'TA Tutorial', LAB: 'TA Lab' });
export const HOUR_FIELDS = Object.freeze({ LECTURE: 'lectureHours', TUTORIAL: 'tutorialHours', LAB: 'labHours' });
export const templateComponents = (template) => template.tutorialNumber == null ? ['LECTURE'] : ['TUTORIAL', 'LAB'];
export const idOf = (value) => String(value?._id ?? value);
export const sameCohort = (entry, cohort) => idOf(entry.academicTerm) === idOf(cohort.academicTerm)
  && idOf(entry.major) === idOf(cohort.major) && entry.semesterNumber === cohort.semesterNumber;
export const scheduleError = (message, code = 'SCHEDULE_CONFLICT', status = 409) => Object.assign(new Error(message), { status, code });

export function balancedSizes(count, capacity) {
  if (!Number.isInteger(count) || count < 0 || !Number.isInteger(capacity) || capacity < 1) throw new Error('Invalid cohort count or capacity');
  if (!count) return [];
  const groups = Math.ceil(count / capacity);
  return Array.from({ length: groups }, (_, index) => Math.floor(count / groups) + (index < count % groups ? 1 : 0));
}

export function emptyDays() {
  return Object.fromEntries(DAY_FIELDS.map((day) => [day, Array.from({ length: 5 }, () => ({ everyWeek: null, oddWeeks: null, evenWeeks: null }))]));
}

export function eligibleOffering(offering, cohort) {
  const course = offering.course;
  return offering.publicationStatus === 'published' && idOf(offering.term) === idOf(cohort.academicTerm)
    && course && !isElective(course) && !course.isArchived && (course.majors ?? []).some((major) => idOf(major) === idOf(cohort.major))
    && (course.recommendedSemesters ?? []).some((entry) => idOf(entry.major) === idOf(cohort.major) && entry.semester === cohort.semesterNumber);
}

export function flattenTemplate(template) {
  const result = [];
  for (const day of DAY_FIELDS) for (const [index, cell] of (template[day] ?? []).entries()) {
    for (const [field, pattern] of Object.entries(PATTERN_FIELDS)) {
      const value = cell?.[field];
      const meeting = value?.toObject ? value.toObject() : value;
      if (meeting) result.push({
        ...meeting, day, slot: index + 1, weekPattern: pattern,
        major: idOf(template.major), semesterNumber: template.semesterNumber, groupNumber: template.groupNumber,
        tutorialNumber: template.tutorialNumber, source: idOf(template._id),
      });
    }
  }
  return result;
}

const weeks = (meeting) => meeting.weekPattern === 'EVERY_WEEK' ? [1, 2] : [meeting.weekPattern === 'ODD_WEEKS' ? 1 : 2];
export function resourceConflict(a, b) {
  if (idOf(a.room) === idOf(b.room)) return 'room';
  if (instructorMatches(a.instructor, b.instructor)) return 'instructor';
  if (a.major === b.major && a.semesterNumber === b.semesterNumber && a.groupNumber === b.groupNumber
      && ((a.componentType === 'LECTURE' && a.audience !== 'TUTORIAL') || (b.componentType === 'LECTURE' && b.audience !== 'TUTORIAL') || a.tutorialNumber === b.tutorialNumber)) return 'student group';
  return null;
}

function occupancy(meetings) {
  const cells = new Map();
  const keys = (meeting) => weeks(meeting).map((week) => `${meeting.day}:${meeting.slot}:${week}`);
  return {
    conflict(meeting) {
      for (const key of keys(meeting)) for (const other of cells.get(key) ?? []) {
        const reason = resourceConflict(meeting, other);
        if (reason) return reason;
      }
      return null;
    },
    add(meeting) { for (const key of keys(meeting)) cells.set(key, [...(cells.get(key) ?? []), meeting]); },
    remove(meeting) { for (const key of keys(meeting)) cells.set(key, cells.get(key).filter((other) => other !== meeting)); },
    seed() { for (const meeting of meetings) this.add(meeting); return this; },
  }.seed();
}

export function validateTimetables(templates, offerings, rooms) {
  const offeringMap = new Map(offerings.map((offering) => [idOf(offering), offering]));
  const roomMap = new Map(rooms.map((room) => [idOf(room), room]));
  const busy = occupancy([]);
  for (const template of templates) {
    const components = templateComponents(template);
    const meetings = flattenTemplate(template);
    for (const day of DAY_FIELDS) {
      if (!Array.isArray(template[day]) || template[day].length !== 5) throw scheduleError(`${day} must contain exactly five slots`, 'INVALID_TIMETABLE', 400);
      for (const cell of template[day]) if (cell.everyWeek && (cell.oddWeeks || cell.evenWeeks)) {
        throw scheduleError('A weekly meeting cannot share its slot with an alternating meeting');
      }
    }
    for (const meeting of meetings) {
      const component = meeting.componentType;
      const offering = offeringMap.get(idOf(meeting.courseOffering));
      if (!offering || !eligibleOffering(offering, template)) throw scheduleError('Every meeting requires a published offering for this term, major and semester');
      if (!components.includes(component)) throw scheduleError('Meeting component does not match its template');
      if (!offering.instructors.some((staff) => staff.instructorType === INSTRUCTOR_CATEGORY[component]
          && instructorMatches(staff, meeting.instructor) && staff.instructorType === meeting.instructor.instructorType)) {
        throw scheduleError(`Meeting requires an offering roster member categorized as ${INSTRUCTOR_CATEGORY[component]}`);
      }
      if (roomMap.get(idOf(meeting.room))?.roomType !== component) throw scheduleError(`Meeting requires a ${component} room`);
      const conflict = busy.conflict(meeting);
      if (conflict) throw scheduleError(`Conflicting ${conflict} on ${meeting.day}, slot ${meeting.slot}`);
      busy.add(meeting);
    }
    for (const offering of offerings.filter((entry) => eligibleOffering(entry, template))) for (const component of components) {
      const hours = offering.course[HOUR_FIELDS[component]];
      if (!Number.isInteger(hours) || hours < 0) throw scheduleError('Course component hours are invalid');
      const entries = meetings.filter((meeting) => idOf(meeting.courseOffering) === idOf(offering) && meeting.componentType === component);
      if (entries.filter((meeting) => meeting.weekPattern === 'EVERY_WEEK').length !== Math.floor(hours / 2)
          || entries.filter((meeting) => meeting.weekPattern !== 'EVERY_WEEK').length !== hours % 2) {
        throw scheduleError(`${offering.course.code}: ${component} requires ${Math.floor(hours / 2)} weekly and ${hours % 2} alternating meetings`);
      }
    }
  }
}

function shuffled(values, random) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

// Pure scheduling: no database access or student assignment. All results are saved only after this succeeds.
export function placeMeetings(templates, offerings, rooms, existing, {
  random = Math.random, maxNodes = 100000, maxMilliseconds = 5000,
  allowedDays, existingMeetings = [], compact = false, completed = () => true,
} = {}) {
  const busy = occupancy([...existing.flatMap(flattenTemplate), ...existingMeetings]);
  const tasks = [];
  for (const template of templates) for (const offering of offerings) for (const component of templateComponents(template)) {
    const hours = offering.course[HOUR_FIELDS[component]];
    if (!Number.isInteger(hours) || hours < 0) throw scheduleError('Course component hours are invalid');
    if (!hours) continue;
    const instructors = offering.instructors.filter((staff) => staff.instructorType === INSTRUCTOR_CATEGORY[component]);
    const availableRooms = rooms.filter((room) => room.roomType === component);
    if (!instructors.length) throw scheduleError(`${offering.course.code}: no ${INSTRUCTOR_CATEGORY[component]} in the offering roster`);
    if (!availableRooms.length) throw scheduleError(`No ${component} rooms are available`);
    for (let index = 0; index < Math.floor(hours / 2) + hours % 2; index += 1) {
      tasks.push({ template, offering, component, instructors, rooms: availableRooms, alternating: index >= Math.floor(hours / 2), tie: random() });
    }
  }
  tasks.sort((a, b) => Number(a.alternating) - Number(b.alternating)
    || a.instructors.length * a.rooms.length - b.instructors.length * b.rooms.length
    || (compact ? a.template.groupNumber - b.template.groupNumber || (a.template.tutorialNumber ?? 0) - (b.template.tutorialNumber ?? 0) : 0)
    || a.tie - b.tie);
  let nodes = 0;
  const deadline = Date.now() + maxMilliseconds;
  function solve(index) {
    if (index === tasks.length) return completed(templates);
    const task = tasks[index];
    const days = allowedDays?.get(task.template.groupNumber) ?? DAY_FIELDS;
    const positions = shuffled(days.flatMap((day) => Array.from({ length: 5 }, (_, slot) => ({ day, slot: slot + 1 }))), random);
    if (compact) {
      const own = [...flattenTemplate(task.template), ...existing.filter((entry) => entry.tutorialNumber == null
        && sameCohort(entry, task.template) && entry.groupNumber === task.template.groupNumber).flatMap(flattenTemplate)];
      const siblings = templates.filter((entry) => entry !== task.template && entry.groupNumber === task.template.groupNumber).flatMap(flattenTemplate);
      const score = ({ day, slot }) => {
        const entries = own.filter((entry) => entry.day === day);
        const siblingDay = siblings.some((entry) => entry.day === day);
        const distance = entries.length ? Math.min(...entries.map((entry) => Math.abs(entry.slot - slot))) : slot;
        return (entries.length ? 100 + entries.length * 5 : siblingDay ? 90 : 0) - distance;
      };
      positions.sort((a, b) => score(b) - score(a));
    }
    for (const { day, slot } of positions) for (const field of shuffled(task.alternating ? ['oddWeeks', 'evenWeeks'] : ['everyWeek'], random)) {
      const cell = task.template[day][slot - 1];
      if (cell[field] || cell.everyWeek || (field === 'everyWeek' && (cell.oddWeeks || cell.evenWeeks))) continue;
      for (const instructor of shuffled(task.instructors, random)) for (const room of shuffled(task.rooms, random)) {
        if (++nodes > maxNodes || Date.now() > deadline) throw scheduleError('Scheduling search limit reached; adjust existing schedules or provide more available instructors/rooms', 'SCHEDULING_SEARCH_LIMIT');
        const entry = { courseOffering: idOf(task.offering), componentType: task.component,
          instructor: { ...(instructor.userId ? { userId: idOf(instructor.userId) } : {}), name: instructor.name,
            ...(instructor.email ? { email: instructor.email } : {}), instructorType: instructor.instructorType }, room: idOf(room) };
        const meeting = { ...entry, day, slot, weekPattern: PATTERN_FIELDS[field], major: idOf(task.template.major),
          semesterNumber: task.template.semesterNumber, groupNumber: task.template.groupNumber, tutorialNumber: task.template.tutorialNumber };
        if (busy.conflict(meeting)) continue;
        cell[field] = entry;
        busy.add(meeting);
        if (solve(index + 1)) return true;
        busy.remove(meeting);
        cell[field] = null;
      }
    }
    return false;
  }
  if (!solve(0)) throw scheduleError('No collision-free timetable could be generated with the available instructors, rooms and slots');
  return templates;
}

export function combineDays(templates) {
  const days = emptyDays();
  for (const template of templates) for (const day of DAY_FIELDS) for (let index = 0; index < 5; index += 1) {
    for (const field of Object.keys(PATTERN_FIELDS)) if (template[day][index][field]) days[day][index][field] = template[day][index][field];
  }
  return days;
}
