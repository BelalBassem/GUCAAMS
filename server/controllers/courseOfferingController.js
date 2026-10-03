import Joi from 'joi';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import CourseOffering, { COMPONENT_TYPES, DAYS, TIME_PATTERN, timeInMinutes } from '../models/courseOfferingModel.js';

const objectId = Joi.string().hex().length(24);
const createOfferingSchema = Joi.object({
  courseId: objectId.required(),
  termId: objectId.required(),
  instructors: Joi.array().items(Joi.object({
    name: Joi.string().trim().min(1).required(),
    email: Joi.string().trim().lowercase().email(),
  })).min(1).required(),
  eligibleGroups: Joi.array().items(Joi.object({
    major: objectId.required(),
    semester: Joi.number().integer().min(1).required(),
  })).unique((a, b) => a.major.toLowerCase() === b.major.toLowerCase() && a.semester === b.semester).min(1).required(),
  groups: Joi.array().items(Joi.object({
    type: Joi.string().valid(...COMPONENT_TYPES).required(),
    groupNumber: Joi.number().integer().min(1).required(),
    maximumCapacity: Joi.number().integer().min(1).required(),
    meetings: Joi.array().items(Joi.object({
      day: Joi.string().valid(...DAYS).required(),
      startTime: Joi.string().pattern(TIME_PATTERN).required(),
      endTime: Joi.string().pattern(TIME_PATTERN).required(),
      room: Joi.string().trim().min(1).required(),
    })).min(1).required(),
  })).unique((a, b) => a.type === b.type && a.groupNumber === b.groupNumber).min(1).required(),
}).required();

const updateOfferingSchema = Joi.object({
  instructors: createOfferingSchema.extract('instructors').optional(),
  eligibleGroups: createOfferingSchema.extract('eligibleGroups').optional(),
}).min(1).required();
const updateGroupSchema = Joi.object({
  groupNumber: Joi.number().integer().min(1),
  maximumCapacity: Joi.number().integer().min(1),
}).min(1).required();
const updateMeetingSchema = Joi.object({
  day: Joi.string().valid(...DAYS),
  startTime: Joi.string().pattern(TIME_PATTERN),
  endTime: Joi.string().pattern(TIME_PATTERN),
  room: Joi.string().trim().min(1),
}).min(1).required();

function normalized(value) {
  return value?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '';
}

function sameInstructor(a, b) {
  // Names are the fallback when either record lacks an email.
  return a.email && b.email
    ? normalized(a.email) === normalized(b.email)
    : normalized(a.name) === normalized(b.name);
}

export function timetableConflict(offering, others) {
  const meetings = (item) => item.groups.flatMap((group) => group.meetings);
  const overlap = (a, b) => a.day === b.day && a.startTime < b.endTime && b.startTime < a.endTime;
  const current = meetings(offering);
  // The current data model assigns every offering instructor to all its groups.
  for (let i = 0; i < current.length; i += 1) {
    for (let j = i + 1; j < current.length; j += 1) {
      if (!overlap(current[i], current[j])) continue;
      if (normalized(current[i].room) === normalized(current[j].room)) return 'Room is double booked within this offering';
      if (offering.instructors.length) return 'Instructor is double booked within this offering';
    }
    for (const other of others) {
      const sharedInstructor = offering.instructors.some((a) => other.instructors.some((b) => sameInstructor(a, b)));
      for (const meeting of meetings(other)) {
        if (!overlap(current[i], meeting)) continue;
        if (normalized(current[i].room) === normalized(meeting.room)) return 'Room is double booked in this term';
        if (sharedInstructor) return 'Instructor is double booked in this term';
      }
    }
  }
  return null;
}

export function teachingIssues(groups, course) {
  const issues = [];
  for (const type of COMPONENT_TYPES) {
    const hours = course[`${type}Hours`];
    const componentGroups = groups.filter((group) => group.type === type);
    if (hours > 0 && !componentGroups.length) issues.push(`At least one ${type} group is required`);
    for (const group of componentGroups) {
      const duration = group.meetings.reduce((sum, meeting) => sum + timeInMinutes(meeting.endTime) - timeInMinutes(meeting.startTime), 0);
      if (duration !== hours * 60) issues.push(`${type} group ${group.groupNumber} provides ${duration / 60} of ${hours} required weekly hours`);
    }
  }
  return issues;
}

async function updateOfferingPart(req, res, next, part) {
  const ids = [req.params.id, ...(part !== 'offering' ? [req.params.groupId] : []), ...(part === 'meeting' ? [req.params.meetingId] : [])];
  if (ids.some((id) => objectId.required().validate(id).error)) return res.status(400).json({ error: 'Invalid offering, group or meeting ID' });
  const schema = part === 'offering' ? updateOfferingSchema : part === 'group' ? updateGroupSchema : updateMeetingSchema;
  const { error, value } = schema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const offering = await CourseOffering.findById(req.params.id);
    if (!offering) return res.status(404).json({ error: 'Offering not found' });
    if (offering.publicationStatus !== 'draft') return res.status(409).json({ error: 'Only draft offerings can be edited' });
    if (offering.groups.some((group) => group.assignedStudentCount > 0)) {
      return res.status(409).json({ error: 'Offerings with assigned students cannot be edited until schedule integration is available' });
    }
    let target = offering;
    if (part !== 'offering') {
      target = offering.groups.id(req.params.groupId);
      if (!target) return res.status(404).json({ error: 'Group not found in this offering' });
      if (part === 'meeting') {
        target = target.meetings.id(req.params.meetingId);
        if (!target) return res.status(404).json({ error: 'Meeting not found in this group' });
      }
    }
    const [course, term] = await Promise.all([
      Course.findOne({ _id: offering.course, isArchived: false }),
      AcademicTerm.findOne({ _id: offering.term, isArchived: false }),
    ]);
    if (!course || !term) return res.status(409).json({ error: 'Offering course or term is missing or archived' });
    const termDetails = deriveTermDetails(term.name);
    if (!termDetails) return res.status(409).json({ error: 'Term name does not follow the agreed season/year convention' });
    if (course.offeringSeasons?.length && !course.offeringSeasons.includes(termDetails.season)) {
      return res.status(400).json({ error: 'This course is not offered in the selected term season' });
    }
    target.set(value);
    const eligibleIds = [...new Set(offering.eligibleGroups.map((entry) => String(entry.major)))];
    const courseMajorIds = new Set(course.majors.map(String));
    if (eligibleIds.some((id) => !courseMajorIds.has(id))) return res.status(400).json({ error: 'Eligible majors must belong to the selected course' });
    const majors = await Major.find({ _id: { $in: eligibleIds } }).select('_id name');
    if (majors.length !== eligibleIds.length) return res.status(400).json({ error: 'One or more eligible majors no longer exist' });
    for (const type of COMPONENT_TYPES) {
      const hours = course[`${type}Hours`];
      if (!Number.isInteger(hours) || hours < 0) return res.status(409).json({ error: 'Catalogue component hours are invalid' });
      if (hours === 0 && offering.groups.some((group) => group.type === type)) return res.status(400).json({ error: `This course has no ${type} hours` });
    }
    await offering.validate();
    const others = await CourseOffering.find({ term: offering.term, _id: { $ne: offering._id } });
    const conflict = timetableConflict(offering, others);
    if (conflict) return res.status(409).json({ error: conflict });
    const issues = teachingIssues(offering.groups, course);
    // Reject stale edits and an assignment/publication that happens after the read.
    offering.$where = { publicationStatus: 'draft', groups: { $not: { $elemMatch: { assignedStudentCount: { $gt: 0 } } } } };
    await offering.save();
    return res.json({
      offering: serializeOffering(offering, course, term, majors),
      warnings: offeringWarnings(course), teachingIssues: issues,
    });
  } catch (error) {
    if (error?.name === 'VersionError' || error?.name === 'DocumentNotFoundError') {
      return res.status(409).json({ error: 'Offering changed during this edit; reload and try again' });
    }
    if (error?.name === 'ValidationError' || error?.name === 'CastError') return res.status(400).json({ error: error.message });
    return next(error);
  }
}

export const updateCourseOffering = (req, res, next) => updateOfferingPart(req, res, next, 'offering');
export const updateOfferingGroup = (req, res, next) => updateOfferingPart(req, res, next, 'group');
export const updateOfferingMeeting = (req, res, next) => updateOfferingPart(req, res, next, 'meeting');

async function deleteOfferingPart(req, res, next, part) {
  const ids = [req.params.id, ...(part !== 'offering' ? [req.params.groupId] : []), ...(part === 'meeting' ? [req.params.meetingId] : [])];
  if (ids.some((id) => objectId.required().validate(id).error)) {
    return res.status(400).json({ error: 'Invalid offering, group or meeting ID' });
  }
  try {
    const offering = await CourseOffering.findById(req.params.id);
    if (!offering) return res.status(404).json({ error: 'Offering not found' });
    if (offering.publicationStatus !== 'draft') return res.status(409).json({ error: 'Only draft offerings can be deleted or have slots removed' });
    if (offering.groups.some((group) => group.assignedStudentCount > 0)) {
      return res.status(409).json({ error: 'Move or remove all student assignments before deleting this offering or its slots' });
    }
    // Keep the eligibility check atomic with the write, including concurrent edits.
    const guard = {
      publicationStatus: 'draft',
      groups: { $not: { $elemMatch: { assignedStudentCount: { $gt: 0 } } } },
    };
    if (part === 'offering') {
      const result = await CourseOffering.deleteOne({ _id: offering._id, __v: offering.__v, ...guard });
      if (!result.deletedCount) return res.status(409).json({ error: 'Offering changed during deletion; reload and try again' });
      return res.status(204).end();
    }
    const group = offering.groups.id(req.params.groupId);
    if (!group) return res.status(404).json({ error: 'Group not found in this offering' });
    if (part === 'group') group.deleteOne();
    else {
      const meeting = group.meetings.id(req.params.meetingId);
      if (!meeting) return res.status(404).json({ error: 'Meeting not found in this group' });
      meeting.deleteOne();
    }
    offering.$where = guard;
    await offering.save();
    const [details] = await readOfferingDetails([offering]);
    return res.json(details);
  } catch (error) {
    if (error?.name === 'VersionError' || error?.name === 'DocumentNotFoundError') {
      return res.status(409).json({ error: 'Offering changed during deletion; reload and try again' });
    }
    if (error?.name === 'ValidationError' || error?.name === 'CastError') return res.status(400).json({ error: error.message });
    return next(error);
  }
}

export const deleteCourseOffering = (req, res, next) => deleteOfferingPart(req, res, next, 'offering');
export const deleteOfferingGroup = (req, res, next) => deleteOfferingPart(req, res, next, 'group');
export const deleteOfferingMeeting = (req, res, next) => deleteOfferingPart(req, res, next, 'meeting');

export function deriveTermDetails(name) {
  const match = /^(Winter|Spring|Summer) (\d{4})$/.exec(name ?? '');
  if (!match) return null;
  const season = match[1];
  const year = Number(match[2]);
  const startYear = season === 'Winter' ? year : year - 1;
  if (startYear < 1000 || startYear + 1 > 9999) return null;
  return { season, academicYear: `${startYear}/${startYear + 1}` };
}

function validateCurriculum(groups, course) {
  for (const type of COMPONENT_TYPES) {
    const hours = course[`${type}Hours`];
    if (!Number.isInteger(hours) || hours < 0) {
      return 'The catalogue course needs valid lecture, tutorial and lab hours';
    }
    const componentGroups = groups.filter((group) => group.type === type);
    if (hours === 0 && componentGroups.length > 0) return `This course has no ${type} hours`;
    if (hours > 0 && componentGroups.length === 0) return `At least one ${type} group is required`;
    for (const group of componentGroups) {
      let duration = 0;
      for (const meeting of group.meetings) {
        const minutes = timeInMinutes(meeting.endTime) - timeInMinutes(meeting.startTime);
        if (minutes <= 0) return 'Meeting end must be after its start';
        duration += minutes;
      }
      if (duration !== hours * 60) {
        return `${type} group ${group.groupNumber} must provide ${hours} weekly hours`;
      }
    }
  }
  return null;
}

export function offeringWarnings(course) {
  return !course.offeringSeasons?.length
    ? ['Course offering seasons are missing; season eligibility is unverified. This offering remains a draft.']
    : [];
}

// Shared response shape for creation and the later #23 read endpoints.
export function serializeOffering(offering, course, term, majors) {
  const result = offering.toObject();
  const majorById = new Map(majors.map((major) => [String(major._id), major]));
  result.course = course ? {
    _id: course._id, code: course.code, name: course.name,
    lectureHours: course.lectureHours, tutorialHours: course.tutorialHours, labHours: course.labHours,
  } : null;
  result.term = term ? { _id: term._id, name: term.name } : null;
  Object.assign(result, deriveTermDetails(term?.name) ?? { season: null, academicYear: null });
  result.timezone = 'Africa/Cairo';
  result.eligibleGroups = result.eligibleGroups.map((entry) => ({
    ...entry,
    major: { _id: entry.major, name: majorById.get(String(entry.major))?.name ?? null },
  }));
  result.groups = result.groups.map((group) => ({
    ...group, remainingCapacity: group.maximumCapacity - group.assignedStudentCount,
  }));
  delete result.__v;
  return result;
}

// Load references in batches, including archived records for existing offerings.
async function readOfferingDetails(offerings) {
  if (!offerings.length) return [];
  const uniqueIds = (ids) => [...new Set(ids.map(String))];
  const [courses, terms, majors] = await Promise.all([
    Course.find({ _id: { $in: uniqueIds(offerings.map((item) => item.course)) } }),
    AcademicTerm.find({ _id: { $in: uniqueIds(offerings.map((item) => item.term)) } }),
    Major.find({ _id: { $in: uniqueIds(offerings.flatMap((item) => item.eligibleGroups.map((entry) => entry.major))) } }).select('_id name'),
  ]);
  const courseById = new Map(courses.map((item) => [String(item._id), item]));
  const termById = new Map(terms.map((item) => [String(item._id), item]));
  const majorIds = new Set(majors.map((item) => String(item._id)));
  return offerings.map((item) => {
    const course = courseById.get(String(item.course));
    const term = termById.get(String(item.term));
    const warnings = course
      ? offeringWarnings(course).map((warning) => warning.replace(' This offering remains a draft.', ''))
      : ['Referenced catalogue course is missing.'];
    if (!term) warnings.push('Referenced academic term is missing.');
    else if (!deriveTermDetails(term.name)) warnings.push('Term name does not follow the agreed season/year convention.');
    if (item.eligibleGroups.some((entry) => !majorIds.has(String(entry.major)))) {
      warnings.push('One or more referenced majors are missing.');
    }
    return {
      offering: serializeOffering(item, course, term, majors), warnings,
      teachingIssues: course ? teachingIssues(item.groups, course) : [],
    };
  });
}

export async function listCourseOfferings(req, res, next) {
  const { error, value } = Joi.object({ termId: objectId.required() }).required().validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const term = await AcademicTerm.findById(value.termId);
    if (!term) return res.status(404).json({ error: 'Term not found' });
    const offerings = await CourseOffering.find({ term: term._id });
    const details = await readOfferingDetails(offerings);
    const results = details.map(({ offering, warnings, teachingIssues }) => ({ ...offering, warnings, teachingIssues }));
    results.sort((a, b) => (a.course?.code ?? '').localeCompare(b.course?.code ?? '') || String(a._id).localeCompare(String(b._id)));
    return res.json({ offerings: results });
  } catch (error) {
    return next(error);
  }
}

export async function getCourseOffering(req, res, next) {
  const { error } = objectId.required().validate(req.params.id);
  if (error) return res.status(400).json({ error: 'Invalid offering ID' });
  try {
    const offering = await CourseOffering.findById(req.params.id);
    if (!offering) return res.status(404).json({ error: 'Offering not found' });
    const [details] = await readOfferingDetails([offering]);
    return res.json(details);
  } catch (error) {
    return next(error);
  }
}

// #22: create all groups and meetings together as an unpublished offering.
export async function createCourseOffering(req, res, next) {
  const { error, value } = createOfferingSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const [course, term] = await Promise.all([
      Course.findOne({ _id: value.courseId, isArchived: false }),
      AcademicTerm.findOne({ _id: value.termId, isArchived: false }),
    ]);
    if (!course) return res.status(404).json({ error: 'Course not found or archived' });
    if (!term) return res.status(404).json({ error: 'Term not found or archived' });
    const termDetails = deriveTermDetails(term.name);
    if (!termDetails) {
      return res.status(400).json({ error: 'Term name must use Winter YYYY, Spring YYYY or Summer YYYY' });
    }
    const courseMajorIds = new Set(course.majors.map(String));
    if (value.eligibleGroups.some((entry) => !courseMajorIds.has(entry.major.toLowerCase()))) {
      return res.status(400).json({ error: 'Eligible majors must belong to the selected course' });
    }
    const majorIds = [...new Set(value.eligibleGroups.map((entry) => entry.major.toLowerCase()))];
    const majors = await Major.find({ _id: { $in: majorIds } }).select('_id name');
    if (majors.length !== majorIds.length) {
      return res.status(400).json({ error: 'One or more eligible majors no longer exist' });
    }
    if (course.offeringSeasons?.length && !course.offeringSeasons.includes(termDetails.season)) {
      return res.status(400).json({ error: 'This course is not offered in the selected term season' });
    }
    const curriculumError = validateCurriculum(value.groups, course);
    if (curriculumError) return res.status(400).json({ error: curriculumError });
    const offering = new CourseOffering({
      course: course._id, term: term._id,
      instructors: value.instructors, eligibleGroups: value.eligibleGroups, groups: value.groups,
    });
    await offering.validate();
    // Wait for the unique index before accepting concurrent creation requests.
    await CourseOffering.init();
    await offering.save();
    return res.status(201).json({
      offering: serializeOffering(offering, course, term, majors), warnings: offeringWarnings(course),
    });
  } catch (createError) {
    if (createError?.code === 11000) {
      return res.status(409).json({ error: 'A course offering already exists for this course and term' });
    }
    if (createError?.name === 'ValidationError' || createError?.name === 'CastError') {
      return res.status(400).json({ error: createError.message });
    }
    return next(createError);
  }
}
