import { randomUUID } from 'node:crypto';
import {
  CAPACITIES, NORMAL_CAPACITIES, INSTRUCTOR_CATEGORY, emptyDays, PATTERN_FIELDS, flattenTemplate, idOf,
  validateTimetables, eligibleOffering,
} from './generatedTimetable.js';
import { coreMeetings, flattenElectiveSchedule, validateElectiveSchedules, electiveMeetingConflict, electiveOfferingEligible } from './electiveTimetable.js';
import { meetingsOverlap, instructorMatches } from './teachingTimetable.js';
import { isElective } from './electiveProgress.js';
import { TEACHING_ROLES, teachingMajorCode } from './teachingMajors.js';

const fields = Object.fromEntries(Object.entries(PATTERN_FIELDS).map(([field, value]) => [value, field]));
const groupKey = (row) => [idOf(row.major), row.semesterNumber, row.groupNumber, row.tutorialNumber ?? ''].join(':');
const cohortKey = (row) => [idOf(row.major), row.semesterNumber].join(':');
const formatGroup = (row) => `semester ${row.semesterNumber}, group ${row.groupNumber}${row.tutorialNumber == null ? '' : ` / tutorial ${row.tutorialNumber}`}`;
const position = (row) => ({ day: row.day, slot: row.slot });

export function copyDuplicationLayouts(source, mapping) {
  const groups = new Map();
  const meetings = [];
  const sourceCore = [...source.lectures, ...source.tutorials];
  const byCohort = new Map();
  for (const row of sourceCore) {
    const key = cohortKey(row);
    if (!byCohort.has(key)) byCohort.set(key, []);
    byCohort.get(key).push(row);
  }
  const layoutCohorts = new Map();
  const addGroup = (row) => {
    const key = groupKey(row);
    if (!groups.has(key)) groups.set(key, {
      id: key, major: idOf(row.major), semesterNumber: row.semesterNumber,
      groupNumber: row.groupNumber, ...(row.tutorialNumber == null ? {} : { tutorialNumber: row.tutorialNumber }),
    });
  };
  const add = (row, template, blockNumber) => {
    const courseOffering = mapping.get(idOf(row.courseOffering));
    if (!courseOffering) return;
    // Keep the whole cohort grid, including intentionally empty groups.
    const key = cohortKey(template);
    if (!layoutCohorts.has(courseOffering)) layoutCohorts.set(courseOffering, new Set());
    layoutCohorts.get(courseOffering).add(key);
    for (const member of byCohort.get(key) ?? []) addGroup(member);
    addGroup(template);
    meetings.push({
      id: randomUUID(), groupId: groupKey(template), courseOffering, componentType: row.componentType,
      ...position(row), weekPattern: row.weekPattern, room: idOf(row.room),
      instructorId: row.instructor?.userId ? idOf(row.instructor.userId) : null,
      instructorName: row.instructor?.name ?? null, maximumCapacity: CAPACITIES[row.componentType],
      ...(blockNumber == null ? {} : { blockNumber }),
    });
  };
  for (const template of sourceCore) {
    for (const row of flattenTemplate(template)) add(row, template);
  }
  for (const template of source.electives) {
    for (const row of flattenElectiveSchedule(template, source.offerings)) {
      const option = template.blocks.find((entry) => entry.blockNumber === row.blockNumber)?.options
        .find((entry) => idOf(entry.courseOffering) === idOf(row.courseOffering));
      const instructorId = option?.[row.componentType.toLowerCase()]?.instructorId;
      add({ ...row, instructor: row.instructor ?? { userId: instructorId } }, template, row.blockNumber);
    }
  }
  return { groups: [...groups.values()], meetings, layoutCohorts };
}

export function reviewDuplication(batch, state, users, assignments) {
  const issues = [];
  const issue = (kind, message, row = null, other = null) => {
    issues.push({ kind, message, ...(row && { meetingId: row.id, offeringId: row.courseOffering,
      day: row.day, slot: row.slot, weekPattern: row.weekPattern }), ...(other?.id && { otherMeetingId: other.id }) });
  };
  const copied = new Set(batch.created.map((entry) => idOf(entry.offeringId)));
  const majorById = new Map(state.majors.map((major) => [idOf(major), major]));
  const userById = new Map(users.map((user) => [idOf(user), user]));
  const roomById = new Map(state.rooms.map((room) => [idOf(room), room]));
  const offerings = state.offerings.map((row) => copied.has(idOf(row)) ? { ...row, publicationStatus: 'published' } : row);
  const offeringById = new Map(offerings.map((row) => [idOf(row), row]));
  const existingCore = [...state.lectures, ...state.tutorials];
  const groupById = new Map();
  const pending = [];
  const electiveRows = new Map();

  for (const entry of batch.created) {
    const row = offeringById.get(idOf(entry.offeringId));
    if (!row?.course || row.course.isArchived) {
      issue('COURSE', `${entry.code}: the catalogue course is unavailable`);
      continue;
    }
    if (isElective(row.course) && (!Number.isInteger(row.electiveBlock)
      || row.course.lectureHours !== 2 || row.course.tutorialHours !== 2 || row.course.labHours !== 0)) {
      issue('ELECTIVE', `${entry.code}: electives require a choice block, two lecture hours, two tutorial hours and no lab`);
    }
    for (const instructor of row.instructors) {
      const user = userById.get(idOf(instructor.userId));
      if (!user?.isActive || !TEACHING_ROLES.includes(user.role) || !teachingMajorCode(majorById.get(idOf(user.teachingMajor)))
          || !(row.course.majors ?? []).some((major) => idOf(major) === idOf(user.teachingMajor))) {
        issue('INSTRUCTOR', `${entry.code}: replace unavailable or ineligible instructor ${instructor.name} in the offering roster`);
      }
    }
  }

  for (const group of batch.groups) {
    if (!majorById.has(idOf(group.major)) || group.semesterNumber === 8) {
      issue('COHORT', `The major or semester for ${formatGroup(group)} is unavailable`);
    }
    groupById.set(group.id, { academicTerm: batch.target, major: group.major, semesterNumber: group.semesterNumber,
      groupNumber: group.groupNumber, ...(group.tutorialNumber == null ? {} : { tutorialNumber: group.tutorialNumber }),
      plannedStudentCount: 0, publicationStatus: 'draft', ...emptyDays() });
  }
  const protectedCohorts = new Set([...existingCore, ...state.electives, ...assignments].map(cohortKey));
  for (const key of new Set([...groupById.values()].map(cohortKey))) {
    if (protectedCohorts.has(key)) issue('COHORT', `Existing target schedules or assignments protect cohort ${key}`);
  }
  for (const row of offerings.filter((offering) => copied.has(idOf(offering)) && offering.course && !offering.course.isArchived)) {
    const blocked = isElective(row.course)
      ? state.electives.some((entry) => row.course.majors?.some((major) => idOf(major) === idOf(entry.major)))
      : [...state.lectures, ...assignments].some((entry) => eligibleOffering(row, entry));
    if (blocked) issue('COHORT', `${row.course.code}: existing target schedules prevent adding this offering`);
  }

  for (const entry of batch.created) {
    const offering = offeringById.get(idOf(entry.offeringId));
    if (!offering?.course || offering.course.isArchived) continue;
    for (const key of entry.layoutCohorts ?? []) {
      const [major, semester] = key.split(':');
      const candidate = { academicTerm: batch.target, major, semesterNumber: Number(semester) };
      const eligible = isElective(offering.course) ? electiveOfferingEligible : eligibleOffering;
      if (eligible(offering, candidate) && !batch.meetings.some((meeting) => meeting.courseOffering === entry.offeringId
        && cohortKey(groupById.get(meeting.groupId) ?? {}) === key)) {
        issue('TIMETABLE', `${entry.code}: restore the copied layout for cohort ${key} before publishing`);
      }
    }
  }
  for (const meeting of batch.meetings) {
    const group = groupById.get(meeting.groupId);
    const offering = offeringById.get(idOf(meeting.courseOffering));
    const field = fields[meeting.weekPattern];
    const cell = group?.[meeting.day]?.[meeting.slot - 1];
    const forElective = meeting.blockNumber != null;
    const label = `${offering?.course?.code ?? meeting.courseOffering} · ${group ? formatGroup(group) : 'unknown group'}`;
    const belongs = group && offering && (forElective ? electiveOfferingEligible(offering, group) : eligibleOffering(offering, group));
    if (!belongs || !field || !cell || meeting.maximumCapacity !== CAPACITIES[meeting.componentType]
      || (forElective ? group.tutorialNumber == null || meeting.componentType === 'LAB'
        || meeting.weekPattern !== 'EVERY_WEEK' || meeting.blockNumber !== offering.electiveBlock
        : (group.tutorialNumber == null) !== (meeting.componentType === 'LECTURE'))) {
      issue('TIMETABLE', `${label}: this meeting does not match current course, group or timetable rules`, meeting);
      continue;
    }
    const rosterEntry = offering.instructors.find((staff) => idOf(staff.userId) === meeting.instructorId
      && staff.instructorType === INSTRUCTOR_CATEGORY[meeting.componentType]);
    const user = userById.get(meeting.instructorId);
    const instructor = rosterEntry && user?.isActive && TEACHING_ROLES.includes(user.role)
      && teachingMajorCode(majorById.get(idOf(user.teachingMajor)))
      && offering.course.majors?.some((major) => idOf(major) === idOf(user.teachingMajor))
      ? { userId: user._id, name: user.fullName, email: user.email, instructorType: rosterEntry.instructorType } : null;
    if (!instructor) issue('INSTRUCTOR', `${label}: choose a current ${INSTRUCTOR_CATEGORY[meeting.componentType]} from the offering roster`, meeting);
    if (roomById.get(meeting.room)?.roomType !== meeting.componentType) {
      issue('ROOM', `${label}: choose a valid ${meeting.componentType.toLowerCase()} room`, meeting);
    }

    pending.push({ ...meeting, major: group.major, semesterNumber: group.semesterNumber, groupNumber: group.groupNumber,
      tutorialNumber: group.tutorialNumber, instructor, audience: forElective || group.tutorialNumber != null ? 'TUTORIAL' : 'GROUP',
      ...(forElective && { choiceKey: `${meeting.groupId}:${meeting.blockNumber}:${meeting.componentType}` }) });
    if (!instructor) continue;
    if (!forElective) {
      if (cell[field] || (field === 'everyWeek' ? cell.oddWeeks || cell.evenWeeks : cell.everyWeek)) {
        issue('GROUP', `${label}: this group already has a meeting in the slot`, meeting);
        continue;
      }
      cell[field] = { courseOffering: meeting.courseOffering, componentType: meeting.componentType, room: meeting.room, instructor };
      continue;
    }
    if (!electiveRows.has(meeting.groupId)) electiveRows.set(meeting.groupId, {
      academicTerm: batch.target, major: group.major, semesterNumber: group.semesterNumber,
      groupNumber: group.groupNumber, tutorialNumber: group.tutorialNumber, publicationStatus: 'draft', blocks: [],
    });
    const schedule = electiveRows.get(meeting.groupId);
    let block = schedule.blocks.find((entry) => entry.blockNumber === meeting.blockNumber);
    if (!block) {
      block = { blockNumber: meeting.blockNumber, options: [] };
      schedule.blocks.push(block);
    }
    const component = meeting.componentType.toLowerCase();
    if (block[component] && (block[component].day !== meeting.day || block[component].slot !== meeting.slot)) {
      issue('ELECTIVE', `${label}: alternatives in this elective block must share their ${component} time`, meeting);
    }
    block[component] = position(meeting);
    let option = block.options.find((entry) => entry.courseOffering === meeting.courseOffering);
    if (!option) {
      option = { courseOffering: meeting.courseOffering };
      block.options.push(option);
    }
    if (option[component]) issue('ELECTIVE', `${label}: duplicate elective meeting`, meeting);
    option[component] = { room: meeting.room, instructorId: instructor.userId };
  }

  const liveMeetings = [...coreMeetings(existingCore), ...state.electives.flatMap((entry) => flattenElectiveSchedule(entry, state.offerings))];
  const busySlots = new Map();
  const slotKey = (row) => `${row.day}:${row.slot}`;
  const occupy = (row) => {
    const key = slotKey(row);
    if (!busySlots.has(key)) busySlots.set(key, []);
    busySlots.get(key).push(row);
  };
  for (const meeting of liveMeetings) occupy(meeting);
  for (const meeting of pending) {
    const code = offeringById.get(idOf(meeting.courseOffering))?.course?.code;
    for (const other of busySlots.get(slotKey(meeting)) ?? []) {
      if (!meetingsOverlap(meeting, other)) continue;
      const room = idOf(meeting.room) === idOf(other.room);
      const teacher = Boolean(meeting.instructor && other.instructor && instructorMatches(meeting.instructor, other.instructor));
      const otherCode = offeringById.get(idOf(other.courseOffering))?.course?.code ?? 'another meeting';
      const otherMeeting = `${otherCode} (${formatGroup(other)})`;
      const roomName = roomById.get(meeting.room)?.roomLocation ?? 'the selected room';
      if (room) issue('ROOM', `${code}: ${roomName} is also used by ${otherMeeting}`, meeting, other);
      if (teacher) issue('INSTRUCTOR', `${code}: ${meeting.instructor.name} also teaches ${otherMeeting}`, meeting, other);
      if (!room && !teacher && electiveMeetingConflict({ ...meeting, instructor: meeting.instructor ?? {} },
        { ...other, instructor: other.instructor ?? {} }) === 'student group') {
        issue('GROUP', `${code}: the student group also attends ${otherCode}`, meeting, other);
      }
    }
    occupy(meeting);
  }

  const core = [...groupById.values()];
  for (const row of core) row.offeringIds = offerings.filter((offering) => eligibleOffering(offering, row)).map(idOf);
  const electives = [...electiveRows.values()];
  const electiveCohorts = new Set(electives.map(cohortKey));
  for (const row of core) {
    if (row.tutorialNumber != null && electiveCohorts.has(cohortKey(row)) && !electiveRows.has(groupKey(row))) {
      issue('ELECTIVE', `Add the elective block meetings for ${formatGroup(row)}`);
    }
  }
  const populations = new Map();
  for (const user of users) {
    if (!user.isActive || !['normal_student', 'advising_student'].includes(user.role)) continue;
    const key = cohortKey({ major: user.major, semesterNumber: user.currentSemester });
    populations.set(key, (populations.get(key) ?? 0) + 1);
  }
  for (const key of new Set(core.map(cohortKey))) {
    let remaining = populations.get(key) ?? 0;
    const parents = core.filter((row) => cohortKey(row) === key && row.tutorialNumber == null);
    for (const parent of parents) {
      const children = core.filter((row) => cohortKey(row) === key && row.groupNumber === parent.groupNumber && row.tutorialNumber != null);
      if (!children.length) issue('COHORT', `Add a tutorial subgroup for ${formatGroup(parent)}`);
      parent.plannedStudentCount = Math.min(remaining, NORMAL_CAPACITIES.LECTURE, children.length * NORMAL_CAPACITIES.TUTORIAL);
      remaining -= parent.plannedStudentCount;
      let unmatched = parent.plannedStudentCount;
      for (const child of children) {
        child.plannedStudentCount = Math.min(unmatched, NORMAL_CAPACITIES.TUTORIAL);
        unmatched -= child.plannedStudentCount;
      }
    }
    for (const child of core.filter((row) => cohortKey(row) === key && row.tutorialNumber != null)) {
      if (!parents.some((row) => row.groupNumber === child.groupNumber)) issue('COHORT', `Missing parent lecture group for ${formatGroup(child)}`);
    }
    if (remaining) issue('CAPACITY', `The copied groups for cohort ${key} need capacity for ${remaining} more students`);
  }

  const liveAndCopiedCore = [...existingCore, ...core];
  if (!issues.length) {
    try {
      validateTimetables(liveAndCopiedCore, offerings, state.rooms);
      for (const schedule of electives) {
        if (schedule.blocks.some((block) => !block.lecture || !block.tutorial
          || block.options.some((option) => !option.lecture || !option.tutorial))) {
          throw new Error('Each elective option needs a lecture and tutorial');
        }
      }
      validateElectiveSchedules([...state.electives, ...electives], liveAndCopiedCore, offerings, state.rooms, state.majors);
    } catch (error) {
      issue('TIMETABLE', error.message);
    }
  }
  return { issues, core, electives };
}
