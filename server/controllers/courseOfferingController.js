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
  result.course = {
    _id: course._id, code: course.code, name: course.name,
    lectureHours: course.lectureHours, tutorialHours: course.tutorialHours, labHours: course.labHours,
  };
  result.term = { _id: term._id, name: term.name };
  Object.assign(result, deriveTermDetails(term.name));
  result.timezone = 'Africa/Cairo';
  result.eligibleGroups = result.eligibleGroups.map((entry) => ({
    ...entry,
    major: { _id: entry.major, name: majorById.get(String(entry.major)).name },
  }));
  result.groups = result.groups.map((group) => ({
    ...group, remainingCapacity: group.maximumCapacity - group.assignedStudentCount,
  }));
  delete result.__v;
  return result;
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
