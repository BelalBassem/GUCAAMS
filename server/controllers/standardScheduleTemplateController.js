import Joi from 'joi';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import CourseOffering, { COMPONENT_TYPES, timeInMinutes } from '../models/courseOfferingModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import { withPublishedOfferingReferences } from '../config/offeringReferences.js';
import { deriveTermDetails } from './courseOfferingController.js';

const objectId = Joi.string().hex().length(24).lowercase();
const createSchema = Joi.object({
  termId: objectId.required(), majorId: objectId.required(),
  semester: Joi.number().integer().min(1).required(),
  studyGroupNumber: Joi.number().integer().min(1).required(),
  courses: Joi.array().items(Joi.object({
    offeringId: objectId.required(), groupIds: Joi.array().items(objectId).unique().default([]),
  })).unique('offeringId').default([]),
}).required();

function fail(status, message) { throw Object.assign(new Error(message), { status }); }

export async function standardScheduleTemplateOptions(req, res, next) {
  const schema = Joi.object({ termId: objectId, majorId: objectId, semester: Joi.number().integer().min(1) }).and('termId', 'majorId', 'semester');
  const { error, value } = schema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const terms = await AcademicTerm.find({ isArchived: false }).select('_id name').sort({ name: 1 });
    const majors = await Major.find().select('_id name').sort({ name: 1 });
    if (!value.termId) return res.json({ terms, majors, offerings: [] });
    if (!terms.some((term) => String(term._id) === value.termId)) return res.status(404).json({ error: 'Term not found or archived' });
    if (!majors.some((major) => String(major._id) === value.majorId)) return res.status(404).json({ error: 'Major not found' });
    const offerings = await CourseOffering.find({
      term: value.termId, publicationStatus: 'published',
      eligibleGroups: { $elemMatch: { major: value.majorId, semester: value.semester } },
    });
    const courses = await Course.find({ _id: { $in: offerings.map((offering) => offering.course) }, isArchived: false });
    const courseById = new Map(courses.map((course) => [String(course._id), course]));
    const results = offerings.filter((offering) => courseById.get(String(offering.course))?.majors.map(String).includes(value.majorId)).map((offering) => {
      const course = courseById.get(String(offering.course));
      return {
        offeringId: offering._id,
        course: { _id: course._id, code: course.code, name: course.name, lectureHours: course.lectureHours, tutorialHours: course.tutorialHours, labHours: course.labHours },
        instructors: offering.instructors,
        groups: offering.groups.map((group) => ({ ...group.toObject(), remainingCapacity: group.maximumCapacity - group.assignedStudentCount })),
      };
    });
    results.sort((a, b) => a.course.code.localeCompare(b.course.code));
    return res.json({ terms, majors, offerings: results });
  } catch (error) { return next(error); }
}

export async function createStandardScheduleTemplate(req, res, next) {
  const { error, value } = createSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    // Ensure the identity index exists before concurrent requests can create duplicates.
    await StandardScheduleTemplate.init();
    const result = await withPublishedOfferingReferences(value.termId, value.courses.map((entry) => entry.offeringId), async (session) => {
      const term = await AcademicTerm.findOne({ _id: value.termId, isArchived: false }).session(session);
      if (!term) fail(404, 'Term not found or archived');
      if (!deriveTermDetails(term.name)) fail(409, 'Term name does not follow the agreed season/year convention');
      const major = await Major.findById(value.majorId).session(session);
      if (!major) fail(404, 'Major not found');
      const offerings = await CourseOffering.find({ _id: { $in: value.courses.map((entry) => entry.offeringId) } }).session(session);
      const byId = new Map(offerings.map((offering) => [String(offering._id), offering]));
      const catalogue = await Course.find({ _id: { $in: offerings.map((offering) => offering.course) }, isArchived: false }).session(session);
      const courseById = new Map(catalogue.map((course) => [String(course._id), course]));
      const issues = value.courses.length ? [] : ['Select at least one course before publishing this template'];
      const selectedMeetings = [];
      const courseDetails = [];
      for (const selection of value.courses) {
        const offering = byId.get(selection.offeringId);
        const course = courseById.get(String(offering.course));
        if (!course) fail(409, 'A selected offering references a missing or archived catalogue course');
        if (!offering.eligibleGroups.some((entry) => String(entry.major) === value.majorId && entry.semester === value.semester)) {
          fail(400, 'Every selected offering must allow the template major and semester');
        }
        if (!course.majors.map(String).includes(value.majorId)) fail(409, 'A selected course no longer belongs to the template major');
        const groups = selection.groupIds.map((id) => offering.groups.id(id));
        if (groups.some((group) => !group)) fail(400, 'A selected group does not belong to its offering');
        if (new Set(groups.map((group) => group.type)).size !== groups.length) fail(400, 'Select at most one group per component type for each course');
        for (const type of COMPONENT_TYPES) {
          const hours = course[`${type}Hours`];
          if (!Number.isInteger(hours) || hours < 0) fail(409, 'Catalogue component hours are invalid');
          const group = groups.find((entry) => entry.type === type);
          if (hours === 0 && group) fail(400, 'Selected group belongs to a component not taught by this course');
          if (hours > 0 && !group) issues.push(`${course.code}: select a ${type} group before publication`);
          if (group) {
            const duration = group.meetings.reduce((sum, meeting) => sum + timeInMinutes(meeting.endTime) - timeInMinutes(meeting.startTime), 0);
            if (duration !== hours * 60) fail(409, 'A selected published group has incomplete teaching hours');
          }
        }
        for (const group of groups) for (const meeting of group.meetings) {
          selectedMeetings.push({ ...meeting.toObject(), code: course.code });
        }
        courseDetails.push({
          offeringId: offering._id, course: { _id: course._id, code: course.code, name: course.name },
          instructors: offering.instructors.map((instructor) => instructor.toObject()),
          groups: groups.map((group) => ({ ...group.toObject(), remainingCapacity: group.maximumCapacity - group.assignedStudentCount })),
        });
      }
      selectedMeetings.sort((a, b) => a.day.localeCompare(b.day) || a.startTime.localeCompare(b.startTime));
      for (let i = 1; i < selectedMeetings.length; i += 1) {
        const previous = selectedMeetings[i - 1]; const current = selectedMeetings[i];
        if (previous.day === current.day && current.startTime < previous.endTime) fail(409, `Selected timetable overlaps: ${previous.code} and ${current.code}`);
      }
      const template = new StandardScheduleTemplate({
        term: term._id, major: major._id, semester: value.semester, studyGroupNumber: value.studyGroupNumber,
        courses: value.courses, createdBy: req.user._id,
      });
      await template.save({ session });
      const serialized = template.toObject(); delete serialized.__v;
      return {
        template: { ...serialized, term: { _id: term._id, name: term.name }, major: { _id: major._id, name: major.name }, ...deriveTermDetails(term.name), timezone: 'Africa/Cairo', courses: courseDetails },
        validationIssues: issues, readyForPublication: issues.length === 0,
      };
    });
    return res.status(201).json(result);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'A template already exists for this term, major, semester and study group' });
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (error.name === 'ValidationError' || error.name === 'CastError') return res.status(400).json({ error: error.message });
    return next(error);
  }
}
