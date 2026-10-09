import { DAY_FIELDS, CAPACITIES, INSTRUCTOR_CATEGORY, idOf, flattenTemplate, sameCohort, scheduleError } from './generatedTimetable.js';
import { instructorMatches, meetingsOverlap } from './teachingTimetable.js';
import { isElective } from './electiveProgress.js';
import { reservedCoreDaysOff } from './generatedDaysOff.js';

export const electiveKey = (row) => `${idOf(row.academicTerm)}:${idOf(row.major)}:${row.semesterNumber}:${row.groupNumber}:${row.tutorialNumber}`;
export const sameTutorial = (a, b) => sameCohort(a, b) && a.groupNumber === b.groupNumber && a.tutorialNumber === b.tutorialNumber;
export function electiveOfferingEligible(offering, cohort) {
  return offering.publicationStatus === 'published' && idOf(offering.term) === idOf(cohort.academicTerm)
    && isElective(offering.course) && !offering.course.isArchived && cohort.semesterNumber >= 9
    && offering.course.majors?.some((id) => idOf(id) === idOf(cohort.major));
}
const audienceConflict = (a, b) => a.major === b.major && a.semesterNumber === b.semesterNumber && a.groupNumber === b.groupNumber
  && (a.audience === 'GROUP' || b.audience === 'GROUP' || a.tutorialNumber === b.tutorialNumber);
export function electiveMeetingConflict(a, b) {
  if (!meetingsOverlap(a, b)) return null;
  if (idOf(a.room) === idOf(b.room)) return 'room';
  if (instructorMatches(a.instructor, b.instructor)) return 'instructor';
  // Alternatives in one choice block are mutually exclusive for each student.
  const alternatives = a.choiceKey && a.choiceKey === b.choiceKey && idOf(a.courseOffering) !== idOf(b.courseOffering);
  return audienceConflict(a, b) && !alternatives ? 'student group' : null;
}
export const coreMeetings = (templates) => templates.flatMap(flattenTemplate).map((row) => ({ ...row,
  audience: row.componentType === 'LECTURE' ? 'GROUP' : 'TUTORIAL' }));
export function flattenElectiveSchedule(schedule, offerings) {
  const byId = new Map(offerings.map((row) => [idOf(row), row]));
  return schedule.blocks.flatMap((block) => block.options.flatMap((option) => ['LECTURE', 'TUTORIAL'].map((componentType) => {
    const field = componentType.toLowerCase();
    const offering = byId.get(idOf(option.courseOffering));
    const instructor = offering?.instructors.find((row) => idOf(row.userId) === idOf(option[field].instructorId)
      && row.instructorType === INSTRUCTOR_CATEGORY[componentType]);
    return { ...block[field], courseOffering: idOf(option.courseOffering), componentType, instructor,
      room: idOf(option[field].room), weekPattern: 'EVERY_WEEK', major: idOf(schedule.major),
      semesterNumber: schedule.semesterNumber, groupNumber: schedule.groupNumber, tutorialNumber: schedule.tutorialNumber,
      source: idOf(schedule._id ?? electiveKey(schedule)), blockNumber: block.blockNumber, audience: 'TUTORIAL',
      choiceKey: `${electiveKey(schedule)}:${block.blockNumber}:${componentType}` };
  })));
}
export function validateElectiveSchedules(schedules, core, offerings, rooms, majors) {
  const byId = new Map(offerings.map((row) => [idOf(row), row]));
  const roomById = new Map(rooms.map((row) => [idOf(row), row]));
  const busy = coreMeetings(core);
  for (const schedule of schedules) {
    const parent = core.find((row) => sameCohort(row, schedule) && row.groupNumber === schedule.groupNumber && row.tutorialNumber == null);
    const tutorial = core.find((row) => sameTutorial(row, schedule));
    if (!parent || !tutorial) throw scheduleError('Electives require existing lecture and tutorial templates', 'TUTORIALS_REQUIRED');
    const offDays = reservedCoreDaysOff(tutorial, core);
    const major = majors.find((row) => idOf(row) === idOf(schedule.major));
    const count = major?.requiredElectivesBySemester?.find((row) => row.semester === (schedule.semesterNumber % 2 ? 9 : 10))?.count;
    if (!Number.isInteger(count) || count < 1 || schedule.blocks.length !== count) throw scheduleError('Elective blocks must match the major requirement', 'ELECTIVE_REQUIREMENTS_REQUIRED');
    const blockNumbers = new Set();
    for (const block of schedule.blocks) {
      if (!Number.isInteger(block.blockNumber) || block.blockNumber < 1 || block.blockNumber > count || blockNumbers.has(block.blockNumber)) throw scheduleError('Invalid elective block numbers', 'INVALID_ELECTIVE_SCHEDULE', 400);
      blockNumbers.add(block.blockNumber);
      for (const field of ['lecture', 'tutorial']) if (!DAY_FIELDS.includes(block[field]?.day)
        || !Number.isInteger(block[field]?.slot) || block[field].slot < 1 || block[field].slot > 5) throw scheduleError('Invalid elective position', 'INVALID_ELECTIVE_SCHEDULE', 400);
      for (const field of ['lecture', 'tutorial']) if (offDays.includes(block[field].day)) {
        throw scheduleError('Elective positions must preserve the tutorial group’s reserved days off', 'DAYS_OFF_CONFLICT');
      }
      const expected = offerings.filter((offering) => electiveOfferingEligible(offering, schedule) && offering.electiveBlock === block.blockNumber).map(idOf);
      const actual = block.options.map((option) => idOf(option.courseOffering));
      if (!expected.length || expected.length !== actual.length || new Set(actual).size !== actual.length
        || expected.some((id) => !actual.includes(id))) throw scheduleError('Each block must contain every published eligible offering assigned to it', 'ELECTIVE_OPTIONS_CHANGED');
      for (const option of block.options) {
        const offering = byId.get(idOf(option.courseOffering));
        if (offering.course.lectureHours !== 2 || offering.course.tutorialHours !== 2 || offering.course.labHours !== 0) throw scheduleError('Electives require one weekly lecture and tutorial, without labs');
      }
    }
    if (tutorial.plannedStudentCount > Math.min(CAPACITIES.LECTURE, CAPACITIES.TUTORIAL)) throw scheduleError('The tutorial group exceeds elective capacity');
    for (const meeting of flattenElectiveSchedule(schedule, offerings)) {
      if (!meeting.instructor) throw scheduleError(`Elective ${meeting.componentType} instructor must belong to its offering roster`);
      if (roomById.get(idOf(meeting.room))?.roomType !== meeting.componentType) throw scheduleError(`Elective ${meeting.componentType} requires a matching room`);
      const conflict = busy.map((other) => electiveMeetingConflict(meeting, other)).find(Boolean);
      if (conflict) throw scheduleError(`Conflicting elective ${conflict} on ${meeting.day}, slot ${meeting.slot}`);
      busy.push(meeting);
    }
  }
}

// Place a shared position, then all parallel alternatives, without moving core meetings.
export function placeElectiveSchedules({ cohort, tutorials, core, offerings, rooms, existing = [], blockCount,
  maxNodes = 50000, maxMilliseconds = 5000 }) {
  const busy = [...coreMeetings(core), ...existing.flatMap((row) => flattenElectiveSchedule(row, offerings))];
  const documents = tutorials.map((tutorial) => ({ ...cohort, groupNumber: tutorial.groupNumber, tutorialNumber: tutorial.tutorialNumber,
    publicationStatus: 'draft', blocks: Array.from({ length: blockCount }, (_, index) => ({ blockNumber: index + 1,
      lecture: null, tutorial: null, options: offerings.filter((offering) => electiveOfferingEligible(offering, cohort)
        && offering.electiveBlock === index + 1).map((offering) => ({ courseOffering: idOf(offering), lecture: null, tutorial: null })) })) }));
  if (!blockCount || documents.some((row) => row.blocks.some((block) => !block.options.length))) throw scheduleError('Publish at least one elective offering in every required block', 'ELECTIVE_OPTIONS_REQUIRED');
  const byId = new Map(offerings.map((row) => [idOf(row), row]));
  const roomsByType = new Map(['LECTURE', 'TUTORIAL'].map((type) => [type, rooms.filter((room) => room.roomType === type)]));
  const positionsByGroup = new Map();
  for (const schedule of documents) {
    const tutorial = tutorials.find((row) => sameTutorial(row, schedule));
    const offDays = reservedCoreDaysOff(tutorial, core);
    const audience = { major: idOf(schedule.major), semesterNumber: schedule.semesterNumber,
      groupNumber: schedule.groupNumber, tutorialNumber: schedule.tutorialNumber, audience: 'TUTORIAL' };
    const occupied = busy.filter((meeting) => audienceConflict(audience, meeting));
    const usedDays = new Set(occupied.map((meeting) => meeting.day));
    const positions = DAY_FIELDS.filter((day) => !offDays.includes(day))
      .sort((a, b) => Number(!usedDays.has(a)) - Number(!usedDays.has(b)))
      .flatMap((day) => Array.from({ length: 5 }, (_, slot) => ({ day, slot: slot + 1 })))
      .filter((position) => !occupied.some((meeting) => meetingsOverlap(position, meeting)));
    if (positions.length < blockCount * 2) throw scheduleError(
      `Group ${schedule.groupNumber}, tutorial ${schedule.tutorialNumber} has ${positions.length} free weekly positions outside its ${offDays.length} reserved days off; ${blockCount * 2} are required for electives`, 'ELECTIVE_POSITIONS_REQUIRED');
    positionsByGroup.set(electiveKey(schedule), positions);
  }
  const tasks = documents.flatMap((schedule) => schedule.blocks.flatMap((block) => ['LECTURE', 'TUTORIAL'].map((componentType) => {
    const candidates = block.options.map((option) => ({ option, teachers: byId.get(idOf(option.courseOffering)).instructors
      .filter((row) => row.instructorType === INSTRUCTOR_CATEGORY[componentType]) }));
    const unique = candidates.flatMap((row) => row.teachers).filter((teacher, index, all) =>
      all.findIndex((other) => instructorMatches(teacher, other)) === index);
    if (roomsByType.get(componentType).length < candidates.length) throw scheduleError(
      `Block ${block.blockNumber} has ${candidates.length} parallel ${componentType.toLowerCase()} alternatives but only ${roomsByType.get(componentType).length} matching rooms`, 'ELECTIVE_RESOURCES_REQUIRED');
    if (unique.length < candidates.length) throw scheduleError(
      `Block ${block.blockNumber} needs ${candidates.length} distinct ${INSTRUCTOR_CATEGORY[componentType]} instructors at the same time; its rosters provide ${unique.length}. Assign separate instructors to parallel alternatives`, 'ELECTIVE_RESOURCES_REQUIRED');
    return { schedule, block, componentType, candidates };
  }))).sort((a, b) => b.candidates.length - a.candidates.length);
  let nodes = 0;
  const deadline = Date.now() + maxMilliseconds;
  const budget = () => {
    if (++nodes > maxNodes || Date.now() > deadline) throw scheduleError(
      'Elective scheduling could not finish within the search limit. No elective schedules were saved; review instructor availability and the reserved core days off', 'SCHEDULING_SEARCH_LIMIT');
  };
  function solve(index) {
    if (index === tasks.length) return true;
    const { schedule, block, componentType, candidates } = tasks[index];
    const field = componentType.toLowerCase();
    for (const position of positionsByGroup.get(electiveKey(schedule))) {
      budget();
      const probe = { ...position, componentType, weekPattern: 'EVERY_WEEK', major: idOf(schedule.major),
        semesterNumber: schedule.semesterNumber, groupNumber: schedule.groupNumber, tutorialNumber: schedule.tutorialNumber, audience: 'TUTORIAL' };
      const overlapping = busy.filter((meeting) => meetingsOverlap(probe, meeting));
      if (overlapping.some((meeting) => audienceConflict(probe, meeting))) continue;
      const freeRooms = roomsByType.get(componentType).filter((room) => !overlapping.some((meeting) => idOf(meeting.room) === idOf(room)));
      if (freeRooms.length < candidates.length) continue;
      const available = candidates.map((row) => ({ ...row,
        teachers: row.teachers.filter((teacher) => !overlapping.some((meeting) => instructorMatches(teacher, meeting.instructor))) }));
      if (available.some((row) => !row.teachers.length)) continue;
      const selected = new Map();
      function assignTeachers(remaining) {
        if (!remaining.length) {
          const start = busy.length;
          block[field] = position;
          block.options.forEach((option, optionIndex) => {
            const teacher = selected.get(idOf(option.courseOffering));
            option[field] = { room: idOf(freeRooms[optionIndex]), instructorId: idOf(teacher.userId) };
            busy.push({ ...probe, courseOffering: idOf(option.courseOffering), instructor: teacher,
              room: option[field].room, choiceKey: `${electiveKey(schedule)}:${block.blockNumber}:${componentType}` });
          });
          if (solve(index + 1)) return true;
          busy.length = start; block[field] = null;
          block.options.forEach((option) => { option[field] = null; });
          return false;
        }
        // Choose the most constrained roster first. Matching rooms are interchangeable
        // here, so their permutations do not need to be searched or backtracked.
        const options = remaining.map((row) => ({ ...row, teachers: row.teachers.filter((teacher) =>
          ![...selected.values()].some((other) => instructorMatches(teacher, other))) })).sort((a, b) => a.teachers.length - b.teachers.length);
        const first = options[0];
        for (const teacher of first.teachers) {
          budget(); selected.set(idOf(first.option.courseOffering), teacher);
          if (assignTeachers(options.slice(1))) return true;
          selected.delete(idOf(first.option.courseOffering));
        }
        return false;
      }
      if (assignTeachers(available)) return true;
    }
    return false;
  }
  if (!solve(0)) throw scheduleError('No collision-free elective schedule fits the available rooms and instructors outside the reserved core days off');
  return documents;
}

export function selectionsFitSchedule(selections, schedule) {
  return (!selections?.length || schedule?.publicationStatus === 'published') && (selections ?? []).every((selection) =>
    schedule?.blocks.some((block) => block.blockNumber === selection.blockNumber
      && block.options.some((option) => idOf(option.courseOffering) === idOf(selection.courseOffering))));
}
