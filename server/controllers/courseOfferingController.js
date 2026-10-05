import Joi from 'joi';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import CourseOffering, { COMPONENT_TYPES, DAYS } from '../models/courseOfferingModel.js';
import { WEEK_PATTERNS, groupTeachingIssues, meetingsOverlap, serializeGroup } from '../config/teachingTimetable.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';

const objectId = Joi.string().hex().length(24).lowercase();
const instructors = Joi.array().items(Joi.object({ name: Joi.string().trim().min(1).required(), email: Joi.string().trim().lowercase().email() }));
const meetingFields = { day: Joi.string().valid(...DAYS), slot: Joi.number().integer().min(1).max(5), weekPattern: Joi.string().valid(...WEEK_PATTERNS), room: Joi.string().trim().min(1) };
const meetingSchema = Joi.object(Object.fromEntries(Object.entries(meetingFields).map(([key, field]) => [key, key === 'weekPattern' ? field.default('EVERY_WEEK') : field.required()])));
const groupSchema = Joi.object({
  type: Joi.string().valid(...COMPONENT_TYPES).required(), groupNumber: Joi.number().integer().min(1).required(),
  maximumCapacity: Joi.number().integer().min(1).required(), instructors: instructors.default([]), meetings: Joi.array().items(meetingSchema).default([]),
});
const eligibleGroups = Joi.array().items(Joi.object({ major: objectId.required(), semester: Joi.number().integer().min(1).required() })).unique((a, b) => a.major === b.major && a.semester === b.semester).min(1);
const createSchema = Joi.object({
  courseId: objectId.required(), termId: objectId.required(), instructors: instructors.min(1).required(), eligibleGroups: eligibleGroups.required(),
  groups: Joi.array().items(groupSchema).unique((a, b) => a.type === b.type && a.groupNumber === b.groupNumber).default([]),
}).required();
const updateSchemas = {
  offering: Joi.object({ instructors: instructors.min(1), eligibleGroups }).min(1).required(),
  group: Joi.object({ groupNumber: Joi.number().integer().min(1), maximumCapacity: Joi.number().integer().min(1), instructors }).min(1).required(),
  meeting: Joi.object(meetingFields).min(1).required(),
};
const normalized = (value) => value?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '';
const sameInstructor = (a, b) => a.email && b.email ? normalized(a.email) === normalized(b.email) : normalized(a.name) === normalized(b.name);
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export function timetableConflict(offering, others) {
  const entries = (item) => item.groups.flatMap((group) => group.meetings.map((meeting) => ({ meeting,
    instructors: group.instructors?.length ? group.instructors : item.publicationStatus === 'published' ? item.instructors : [] })));
  const current = entries(offering);
  const conflict = (a, b, location) => {
    if (!meetingsOverlap(a.meeting, b.meeting)) return null;
    if (normalized(a.meeting.room) === normalized(b.meeting.room)) return `Room is double booked ${location}`;
    if (a.instructors.some((first) => b.instructors.some((second) => sameInstructor(first, second)))) return `Instructor is double booked ${location}`;
    return null;
  };
  for (let i = 0; i < current.length; i += 1) {
    for (let j = i + 1; j < current.length; j += 1) { const issue = conflict(current[i], current[j], 'within this offering'); if (issue) return issue; }
    for (const other of others) for (const entry of entries(other)) { const issue = conflict(current[i], entry, 'in this term'); if (issue) return issue; }
  }
  return null;
}
export function teachingIssues(groups, course) {
  const issues = [];
  for (const type of COMPONENT_TYPES) {
    const hours = course[`${type}Hours`]; const selected = groups.filter((group) => group.type === type);
    if (!Number.isInteger(hours) || hours < 0) { issues.push(`Catalogue ${type} hours are invalid`); continue; }
    if (hours > 0 && !selected.length) issues.push(`At least one ${type} group is required`);
    if (hours === 0 && selected.length) issues.push(`This course has no ${type} component`);
    for (const group of selected) issues.push(...groupTeachingIssues(group, hours));
  }
  return issues;
}
function handleError(error, res, next) {
  if (error.status) return res.status(error.status).json({ error: error.message });
  if (error.code === 11000) return res.status(409).json({ error: 'A course offering already exists for this course and term' });
  if (['VersionError', 'DocumentNotFoundError'].includes(error.name) || error.hasErrorLabel?.('TransientTransactionError')) return res.status(409).json({ error: 'Offering changed; reload and try again' });
  if (['ValidationError', 'CastError'].includes(error.name)) return res.status(400).json({ error: error.message });
  return next(error);
}
export function deriveTermDetails(name) {
  const match = /^(Winter|Spring|Summer) (\d{4})$/.exec(name ?? '');
  if (!match) return null;
  const year = Number(match[2]); const startYear = match[1] === 'Winter' ? year : year - 1;
  if (startYear < 1000 || startYear + 1 > 9999) return null;
  return { season: match[1], academicYear: `${startYear}/${startYear + 1}` };
}
export function serializeOffering(offering, course, term, majors) {
  const result = offering.toObject(); delete result.__v;
  const majorById = new Map(majors.map((major) => [String(major._id), major]));
  result.course = course ? { _id: course._id, code: course.code, name: course.name, lectureHours: course.lectureHours, tutorialHours: course.tutorialHours, labHours: course.labHours } : null;
  result.term = term ? { _id: term._id, name: term.name } : null;
  Object.assign(result, deriveTermDetails(term?.name) ?? { season: null, academicYear: null });
  result.timezone = 'Africa/Cairo';
  result.eligibleGroups = result.eligibleGroups.map((entry) => ({ ...entry, major: { _id: entry.major, name: majorById.get(String(entry.major))?.name ?? null } }));
  result.groups = offering.groups.map(serializeGroup);
  return result;
}
async function metadata(offering, session, active = false) {
  const course = await Course.findById(offering.course).session(session);
  const term = await AcademicTerm.findById(offering.term).session(session);
  const ids = [...new Set(offering.eligibleGroups.map((entry) => String(entry.major)))];
  const majors = await Major.find({ _id: { $in: ids } }).select('_id name').session(session);
  if (active) {
    if (!course || course.isArchived || !term || term.isArchived || !deriveTermDetails(term.name)) fail(409, 'Offering requires an active course and a valid non-archived term');
    if (majors.length !== ids.length || ids.some((id) => !course.majors.map(String).includes(id))) fail(400, 'Eligible majors must exist and belong to the selected course');
    for (const type of COMPONENT_TYPES) {
      if (!Number.isInteger(course[`${type}Hours`]) || course[`${type}Hours`] < 0) fail(409, 'Catalogue component hours are invalid');
      if (course[`${type}Hours`] === 0 && offering.groups.some((group) => group.type === type)) fail(400, `This course has no ${type} component`);
    }
  }
  return { course, term, majors };
}
function details(offering, { course, term, majors }) {
  const warnings = [];
  if (!course) warnings.push('Referenced catalogue course is missing');
  if (!term || !deriveTermDetails(term.name)) warnings.push('Referenced term is missing or does not follow the agreed naming convention');
  if (offering.eligibleGroups.some((entry) => !majors.some((major) => String(major._id) === String(entry.major)))) warnings.push('Referenced major is missing');
  return { offering: serializeOffering(offering, course, term, majors), warnings, teachingIssues: course ? teachingIssues(offering.groups, course) : [] };
}
export async function listCourseOfferings(req, res, next) {
  const { error, value } = Joi.object({ termId: objectId.required() }).required().validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    if (!await AcademicTerm.exists({ _id: value.termId })) fail(404, 'Term not found');
    const offerings = await CourseOffering.find({ term: value.termId }); const results = [];
    for (const offering of offerings) { const result = details(offering, await metadata(offering)); results.push({ ...result.offering, warnings: result.warnings, teachingIssues: result.teachingIssues }); }
    results.sort((a, b) => (a.course?.code ?? '').localeCompare(b.course?.code ?? '') || String(a._id).localeCompare(String(b._id)));
    return res.json({ offerings: results });
  } catch (error) { return handleError(error, res, next); }
}
export async function getCourseOffering(req, res, next) {
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid offering ID' });
  try {
    const offering = await CourseOffering.findById(req.params.id);
    if (!offering) fail(404, 'Offering not found');
    return res.json(details(offering, await metadata(offering)));
  } catch (error) { return handleError(error, res, next); }
}
export async function createCourseOffering(req, res, next) {
  const { error, value } = createSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    await CourseOffering.init();
    const result = await withOfferingTermTransaction(value.termId, async (session) => {
      const offering = new CourseOffering({ course: value.courseId, term: value.termId, instructors: value.instructors, eligibleGroups: value.eligibleGroups, groups: value.groups });
      const info = await metadata(offering, session, true);
      await validateDraftConflicts(offering, session); await offering.save({ session });
      return details(offering, info);
    });
    return res.status(201).json(result);
  } catch (error) { return handleError(error, res, next); }
}
async function validateDraftConflicts(offering, session) {
  await offering.validate();
  const others = await CourseOffering.find({ term: offering.term, publicationStatus: 'published', _id: { $ne: offering._id } }).session(session);
  const conflict = timetableConflict(offering, others);
  if (conflict) fail(409, conflict);
}
async function mutateOffering(req, res, next, part, action) {
  const ids = [req.params.id, ...(part !== 'offering' && !(action === 'add' && part === 'group') ? [req.params.groupId] : []), ...(part === 'meeting' && action !== 'add' ? [req.params.meetingId] : [])];
  if (ids.some((id) => objectId.required().validate(id).error)) return res.status(400).json({ error: 'Invalid offering, group or meeting ID' });
  const schema = action === 'add' ? (part === 'group' ? groupSchema : meetingSchema).required() : updateSchemas[part];
  const checked = action === 'delete' ? { value: {} } : schema.validate(req.body);
  if (checked.error) return res.status(400).json({ error: checked.error.details[0].message });
  try {
    const initial = await CourseOffering.findById(req.params.id).select('term');
    if (!initial) fail(404, 'Offering not found');
    const result = await withOfferingTermTransaction(initial.term, async (session) => {
      let offering = await CourseOffering.findById(req.params.id).session(session);
      if (!offering) fail(404, 'Offering not found');
      let target = offering;
      if (part !== 'offering' && !(action === 'add' && part === 'group')) {
        target = offering.groups.id(req.params.groupId);
        if (!target) fail(404, 'Group not found in this offering');
        if (part === 'meeting' && action !== 'add') { target = target.meetings.id(req.params.meetingId); if (!target) fail(404, 'Meeting not found in this group'); }
      }
      const capacityOnly = action === 'update' && part === 'group' && Object.keys(checked.value).length === 1 && checked.value.maximumCapacity !== undefined;
      if (!capacityOnly && (offering.publicationStatus !== 'draft' || offering.groups.some((group) => group.assignedStudentCount > 0))) fail(409, 'Structural changes require an unassigned draft offering');
      if (capacityOnly) {
        const term = await AcademicTerm.findById(offering.term).session(session);
        if (!term || term.isArchived) fail(409, 'A non-archived term is required');
        if (checked.value.maximumCapacity < target.assignedStudentCount) fail(409, 'Capacity cannot be below the assigned student count');
        const updated = await CourseOffering.updateOne({ _id: offering._id, __v: offering.__v, 'groups._id': target._id },
          { $set: { 'groups.$.maximumCapacity': checked.value.maximumCapacity }, $inc: { __v: 1 } }, { session });
        if (!updated.matchedCount) fail(409, 'Offering changed during capacity edit');
        offering = await CourseOffering.findById(offering._id).session(session);
        return details(offering, await metadata(offering, session));
      }
      if (action === 'delete' && part === 'offering') { await CourseOffering.deleteOne({ _id: offering._id, __v: offering.__v }, { session }); return null; }
      if (action === 'delete') target.deleteOne();
      else if (action === 'add' && part === 'group') offering.groups.push(checked.value);
      else if (action === 'add') target.meetings.push(checked.value);
      else { target.set(checked.value); if (part === 'meeting' && checked.value.slot !== undefined) { target.startTime = undefined; target.endTime = undefined; } }
      const info = await metadata(offering, session, action !== 'delete');
      if (action !== 'delete') await validateDraftConflicts(offering, session);
      await offering.save({ session });
      return details(offering, info);
    });
    if (result === null) return res.status(204).end();
    return res.status(action === 'add' ? 201 : 200).json(result);
  } catch (error) { return handleError(error, res, next); }
}
export const updateCourseOffering = (req, res, next) => mutateOffering(req, res, next, 'offering', 'update');
export const updateOfferingGroup = (req, res, next) => mutateOffering(req, res, next, 'group', 'update');
export const updateOfferingMeeting = (req, res, next) => mutateOffering(req, res, next, 'meeting', 'update');
export const addOfferingGroup = (req, res, next) => mutateOffering(req, res, next, 'group', 'add');
export const addOfferingMeeting = (req, res, next) => mutateOffering(req, res, next, 'meeting', 'add');
export const deleteCourseOffering = (req, res, next) => mutateOffering(req, res, next, 'offering', 'delete');
export const deleteOfferingGroup = (req, res, next) => mutateOffering(req, res, next, 'group', 'delete');
export const deleteOfferingMeeting = (req, res, next) => mutateOffering(req, res, next, 'meeting', 'delete');
