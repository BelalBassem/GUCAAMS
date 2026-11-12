import Joi from 'joi';
import mongoose from 'mongoose';
import Course from '../models/courseModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import User from '../models/userModel.js';
import MandatoryCourseRemovalRequest, {
  MANDATORY_REMOVAL_STATUSES,
} from '../models/mandatoryCourseRemovalRequestModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { releaseRemovedCourse, readBuilderContext } from './advisingScheduleService.js';
import { readAdvisingEligibility, removalEvidence } from '../config/advisingEligibility.js';
import AcademicTerm from '../models/termModel.js';

const objectId = Joi.string().trim().hex().length(24);
const dateOnly = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).custom((value, helpers) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? value : helpers.error('any.invalid');
});
const listSchema = Joi.object({
  search: Joi.string().trim().max(100).allow(''),
  studentId: objectId.allow(''),
  advisorId: objectId.allow(''),
  status: Joi.string().trim().uppercase().valid(...MANDATORY_REMOVAL_STATUSES).allow(''),
  fromDate: dateOnly.allow(''),
  toDate: dateOnly.allow(''),
  page: Joi.number().integer().min(1).max(1_000_000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(25),
}).unknown(false);
const decisionSchema = Joi.object({ note: Joi.string().trim().max(1000).required() }).unknown(false).required();

const summaryFields = 'draft student academicTerm course requestedBy status createdAt';
const references = [
  { path: 'student', select: 'fullName studentId email' },
  { path: 'requestedBy', select: 'fullName email' },
  { path: 'course', select: 'code name' },
  { path: 'academicTerm', select: 'name' },
];
const detailReferences = [...references, { path: 'decidedBy', select: 'fullName role' }];
const submittedDay = { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: 'Africa/Cairo' } };

function summarizeRequest({ _id, draft, student, academicTerm, course, requestedBy, status, createdAt }) {
  return {
    id: _id,
    draftId: draft,
    student: student && { id: student._id, fullName: student.fullName, studentId: student.studentId, email: student.email },
    advisor: requestedBy && { id: requestedBy._id, fullName: requestedBy.fullName, email: requestedBy.email },
    course: course && { id: course._id, code: course.code, name: course.name },
    academicTerm: academicTerm && { id: academicTerm._id, name: academicTerm.name },
    status,
    submittedAt: createdAt,
  };
}

async function requestFilter({ search, studentId, advisorId, status, fromDate, toDate }) {
  const filter = {};
  if (studentId) filter.student = studentId;
  if (advisorId) filter.requestedBy = advisorId;
  if (status) filter.status = status;
  const dateConditions = [];
  if (fromDate) dateConditions.push({ $gte: [submittedDay, fromDate] });
  if (toDate) dateConditions.push({ $lte: [submittedDay, toDate] });
  if (dateConditions.length) filter.$expr = { $and: dateConditions };

  if (search) {
    // Treat user input as literal text, including regex metacharacters.
    const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const [students, courses, advisors] = await Promise.all([
      User.distinct('_id', { studentId: pattern }),
      Course.distinct('_id', { code: pattern }),
      User.distinct('_id', { $or: [{ fullName: pattern }, { email: pattern }] }),
    ]);
    filter.$or = [
      { student: { $in: students } },
      { course: { $in: courses } },
      { requestedBy: { $in: advisors } },
    ];
  }
  return filter;
}

export async function listMandatoryCourseRemovalRequests(req, res) {
  const { error, value } = listSchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_QUERY' });
  const { fromDate, toDate, page, limit } = value;
  if (fromDate && toDate && fromDate > toDate) {
    return res.status(400).json({ error: 'fromDate must be on or before toDate', code: 'INVALID_QUERY' });
  }

  const filter = await requestFilter(value);
  const [requests, total] = await Promise.all([
    MandatoryCourseRemovalRequest.find(filter).select(summaryFields)
      .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).populate(references).lean(),
    MandatoryCourseRemovalRequest.countDocuments(filter),
  ]);
  return res.json({ requests: requests.map(summarizeRequest), page, limit, total });
}

export async function getMandatoryCourseRemovalRequest(req, res) {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ error: 'Invalid request ID', code: 'INVALID_REQUEST' });
  }
  const request = await readRequestDetail(req.params.id);
  if (!request) return res.status(404).json({ error: 'Removal request not found', code: 'REMOVAL_NOT_FOUND' });
  return res.json({ request });
}

// #64: request history for the current Advisor, scoped to an authorized draft.
// The Coordinator's global search/list permissions remain unchanged.
export async function listDraftMandatoryRemovalRequests(req, res, next) {
  if (!mongoose.isObjectIdOrHexString(req.params.draftId)) {
    return res.status(400).json({ error: 'Invalid draft ID', code: 'INVALID_REQUEST' });
  }
  try {
    const { draft } = await readBuilderContext(req.params.draftId, req.user);
    const requests = await MandatoryCourseRemovalRequest.find({
      draft: draft._id, student: draft.student, academicTerm: draft.academicTerm,
    }).select(`${summaryFields} reason responseNote decidedBy decidedAt`)
      .sort({ createdAt: -1, _id: -1 }).populate(detailReferences).lean();
    return res.json({ requests: requests.map((request) => ({
      ...summarizeRequest(request), explanation: request.reason,
      decision: request.decidedAt ? {
        note: request.responseNote, decidedAt: request.decidedAt,
        decidedBy: request.decidedBy && { id: request.decidedBy._id, fullName: request.decidedBy.fullName, role: request.decidedBy.role },
      } : null,
    })) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
}

async function readRequestDetail(id) {
  const request = await MandatoryCourseRemovalRequest.findById(id)
    .select(`${summaryFields} reason responseNote decidedBy decidedAt`).populate(detailReferences).lean();
  if (!request) return null;
  const { decidedBy } = request;
  const draft = await DraftSchedule.findById(request.draft).lean();
  const student = draft ? await User.findById(draft.student).lean() : null;
  const term = draft ? await AcademicTerm.findById(draft.academicTerm).lean() : null;
  const academicEvidence = draft && student && term
    ? removalEvidence(request.course?._id ?? request.course, await readAdvisingEligibility({ draft, student, term })) : null;
  return {
    ...summarizeRequest(request),
    explanation: request.reason,
    academicEvidence,
    decision: request.decidedAt ? {
      note: request.responseNote,
      decidedAt: request.decidedAt,
      decidedBy: decidedBy && { id: decidedBy._id, fullName: decidedBy.fullName, role: decidedBy.role },
    } : null,
  };
}

const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };

async function removeFromDraft(request, session) {
  const filter = { _id: request.draft, student: request.student, academicTerm: request.academicTerm };
  const draft = await DraftSchedule.findOne(filter).session(session).lean();
  if (!draft) fail(409, 'REMOVAL_DRAFT_UNAVAILABLE', 'The request’s matching draft is unavailable');
  if (String(draft.status).toUpperCase() === 'PROCESSED') return;
  const term = await AcademicTerm.findById(request.academicTerm).session(session).lean();
  if (!term || term.isArchived) fail(409, 'DRAFT_TERM_ARCHIVED', 'A non-archived draft term is required to apply removal');

  const offerings = await CourseOffering.find({ course: request.course, term: request.academicTerm })
    .select('_id').session(session).lean();
  await releaseRemovedCourse(draft, offerings.map((offering) => offering._id), session);
}

export function decideMandatoryCourseRemovalRequest(status) {
  return async (req, res, next) => {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ error: 'Invalid request ID', code: 'INVALID_REQUEST' });
    }
    const { error, value } = decisionSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_REQUEST' });

    try {
      const initial = await MandatoryCourseRemovalRequest.findById(id).select('academicTerm').lean();
      if (!initial) fail(404, 'REMOVAL_NOT_FOUND', 'Removal request not found');
      await withOfferingTermTransaction(initial.academicTerm, async (session) => {
        const request = await MandatoryCourseRemovalRequest.findOneAndUpdate(
          { _id: id, status: 'PENDING' },
          { $set: { status, responseNote: value.note, decidedBy: req.user._id, decidedAt: new Date() } },
          { new: true, runValidators: true, session },
        ).lean();
        if (!request) fail(409, 'NOT_PENDING', 'This removal request has already been decided');
        if (status === 'APPROVED') await removeFromDraft(request, session);
      }, { lockCurriculum: true });
      return res.json({ request: await readRequestDetail(id) });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
      return next(error);
    }
  };
}
