import Joi from 'joi';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import CourseOffering, { COMPONENT_TYPES } from '../models/courseOfferingModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { offeringReferenceBlocker } from '../config/offeringReferences.js';
import { deriveTermDetails, serializeOffering, teachingIssues, timetableConflict } from './courseOfferingController.js';

const objectId = Joi.string().hex().length(24).required();
const publicationSchema = Joi.object({ status: Joi.string().valid('PUBLISHED', 'UNPUBLISHED').required() }).required();

function fail(status, message, issues) {
  throw Object.assign(new Error(message), { status, issues });
}

export async function setOfferingPublication(req, res, next) {
  if (objectId.validate(req.params.id).error) return res.status(400).json({ error: 'Invalid offering ID' });
  const { error, value } = publicationSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const initial = await CourseOffering.findById(req.params.id).select('term');
    if (!initial) return res.status(404).json({ error: 'Offering not found' });
    const result = await withOfferingTermTransaction(initial.term, async (session) => {
      const offering = await CourseOffering.findById(req.params.id).session(session);
      if (!offering) fail(404, 'Offering not found');
      const term = await AcademicTerm.findById(offering.term).session(session);
      const course = await Course.findById(offering.course).session(session);
      const ids = [...new Set(offering.eligibleGroups.map((entry) => String(entry.major)))];
      const majors = await Major.find({ _id: { $in: ids } }).select('_id name').session(session);
      const target = value.status === 'PUBLISHED' ? 'published' : 'draft';
      if (target === 'published' && offering.publicationStatus !== 'published') {
        if (!term || term.isArchived || !deriveTermDetails(term.name)) fail(409, 'A valid, active academic term is required');
        if (!course || course.isArchived) fail(409, 'An active catalogue course is required');
        if (majors.length !== ids.length || ids.some((id) => !course.majors.map(String).includes(id))) {
          fail(409, 'Eligible majors must exist and belong to the course');
        }
        if (COMPONENT_TYPES.some((type) => !Number.isInteger(course[`${type}Hours`]) || course[`${type}Hours`] < 0)) {
          fail(409, 'Catalogue component hours are invalid');
        }
        if (COMPONENT_TYPES.some((type) => course[`${type}Hours`] === 0 && offering.groups.some((group) => group.type === type))) {
          fail(409, 'Offering contains a component not taught by this course');
        }
        const issues = teachingIssues(offering.groups, course, offering.instructors);
        if (issues.length) fail(409, 'Complete teaching hours are required before publication', issues);
        offering.publicationStatus = 'published';
        await offering.validate();
        const others = await CourseOffering.find({ term: offering.term, publicationStatus: 'published', _id: { $ne: offering._id } }).session(session);
        const conflict = timetableConflict(offering, others);
        if (conflict) fail(409, conflict);
        await offering.save({ session });
      } else if (target === 'draft' && offering.publicationStatus === 'published') {
        if (offering.groups.some((group) => group.assignedStudentCount > 0)) fail(409, 'Assigned students prevent unpublishing');
        const blocker = await offeringReferenceBlocker(offering, session);
        if (blocker) fail(409, blocker);
        offering.publicationStatus = 'draft';
        await offering.save({ session });
      }
      return {
        offering: serializeOffering(offering, course, term, majors), warnings: [],
        teachingIssues: course ? teachingIssues(offering.groups, course, offering.instructors) : [],
      };
    });
    return res.json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message, ...(error.issues ? { teachingIssues: error.issues } : {}) });
    if (error.name === 'ValidationError') return res.status(409).json({ error: error.message });
    if (error.name === 'VersionError' || error.hasErrorLabel?.('TransientTransactionError')) {
      return res.status(409).json({ error: 'Concurrent offering change; reload and try again' });
    }
    return next(error);
  }
}
