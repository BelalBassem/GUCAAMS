import CourseOffering, { COMPONENT_TYPES, DAYS, TIME_PATTERN, timeInMinutes } from '../models/courseOfferingModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import { deriveTermDetails } from './courseOfferingController.js';

// Re-evaluate current references for creation, editing, reads and publication.
// Reads report damaged/stale references; writes reject them.
export async function evaluateTemplate(template, session, { strict = true } = {}) {
  const issues = [];
  const problem = (status, message) => {
    if (strict) throw Object.assign(new Error(message), { status });
    issues.push(message);
  };
  const term = await AcademicTerm.findById(template.term).session(session);
  const major = await Major.findById(template.major).session(session);
  if (!term || term.isArchived) problem(404, 'Term not found or archived');
  if (term && !deriveTermDetails(term.name)) problem(409, 'Term name does not follow the agreed season/year convention');
  if (!major) problem(404, 'Major not found');
  const offerings = await CourseOffering.find({ _id: { $in: template.courses.map((entry) => entry.offeringId) } }).session(session);
  const byId = new Map(offerings.map((offering) => [String(offering._id), offering]));
  const catalogue = await Course.find({ _id: { $in: offerings.map((offering) => offering.course) } }).session(session);
  const courseById = new Map(catalogue.map((course) => [String(course._id), course]));
  const majorId = String(template.major);
  if (!template.courses.length) issues.push('Select at least one course before publishing this template');
  const meetings = [];
  const details = [];
  for (const selection of template.courses) {
    const offering = byId.get(String(selection.offeringId));
    if (!offering) { problem(409, 'A selected offering no longer exists'); details.push({ offeringId: selection.offeringId, groupIds: selection.groupIds, course: null, groups: [] }); continue; }
    if (String(offering.term) !== String(template.term) || offering.publicationStatus !== 'published') problem(409, 'All referenced offerings must be published in the template term');
    const course = courseById.get(String(offering.course));
    if (!course || course.isArchived) problem(409, 'A selected offering references a missing or archived catalogue course');
    if (!offering.eligibleGroups.some((entry) => String(entry.major) === majorId && entry.semester === template.semester)) problem(400, 'Every selected offering must allow the template major and semester');
    if (course && !course.majors.map(String).includes(majorId)) problem(409, 'A selected course no longer belongs to the template major');
    const groups = selection.groupIds.map((id) => offering.groups.id(id));
    if (groups.some((group) => !group)) problem(400, 'A selected group does not belong to its offering');
    const available = groups.filter(Boolean);
    if (new Set(available.map((group) => group.type)).size !== available.length) problem(400, 'Select at most one group per component type for each course');
    if (course) for (const type of COMPONENT_TYPES) {
      const hours = course[`${type}Hours`];
      if (!Number.isInteger(hours) || hours < 0) { problem(409, 'Catalogue component hours are invalid'); continue; }
      const group = available.find((entry) => entry.type === type);
      if (hours === 0 && group) problem(400, 'Selected group belongs to a component not taught by this course');
      if (hours > 0 && !group) issues.push(`${course.code}: select a ${type} group before publication`);
      if (group) {
        const valid = group.meetings.length && group.meetings.every((meeting) => DAYS.includes(meeting.day) && TIME_PATTERN.test(meeting.startTime) && TIME_PATTERN.test(meeting.endTime) && meeting.endTime > meeting.startTime);
        const duration = valid ? group.meetings.reduce((sum, meeting) => sum + timeInMinutes(meeting.endTime) - timeInMinutes(meeting.startTime), 0) : -1;
        if (duration !== hours * 60) problem(409, 'A selected published group has invalid or incomplete teaching hours');
      }
    }
    for (const group of available) for (const meeting of group.meetings) {
      if (DAYS.includes(meeting.day) && TIME_PATTERN.test(meeting.startTime) && TIME_PATTERN.test(meeting.endTime)) {
        meetings.push({ ...meeting.toObject(), code: course?.code ?? String(offering._id) });
      }
    }
    details.push({
      offeringId: offering._id, groupIds: selection.groupIds,
      course: course ? { _id: course._id, code: course.code, name: course.name } : null,
      instructors: offering.instructors.map((entry) => entry.toObject()),
      groups: available.map((group) => ({ ...group.toObject(), remainingCapacity: group.maximumCapacity - group.assignedStudentCount })),
    });
  }
  meetings.sort((a, b) => a.day.localeCompare(b.day) || a.startTime.localeCompare(b.startTime));
  for (let i = 1; i < meetings.length; i += 1) {
    const previous = meetings[i - 1]; const current = meetings[i];
    if (previous.day === current.day && current.startTime < previous.endTime) { problem(409, `Selected timetable overlaps: ${previous.code} and ${current.code}`); break; }
  }
  const serialized = template.toObject(); delete serialized.__v;
  return {
    template: {
      ...serialized, term: term ? { _id: term._id, name: term.name } : null,
      major: major ? { _id: major._id, name: major.name } : null,
      ...deriveTermDetails(term?.name), timezone: 'Africa/Cairo', courses: details,
    }, validationIssues: issues, readyForPublication: issues.length === 0,
  };
}
