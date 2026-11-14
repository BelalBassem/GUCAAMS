import Joi from 'joi';
import mongoose from 'mongoose';
import DraftSchedule from '../models/draftScheduleModel.js';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import MandatoryCourseRemovalRequest from '../models/mandatoryCourseRemovalRequestModel.js';
import { withCurriculumTransaction } from '../config/offeringTransactions.js';
import { isMandatoryBacklogCourse, mandatoryCurriculumSemester } from '../config/mandatoryCourses.js';
import { readAdvisingEligibility } from '../config/advisingEligibility.js';
import { readBuilderContext, readBuilderState, saveLegacyMandatorySelection } from './advisingScheduleService.js';
import { builderHandler } from './advisingScheduleController.js';
import { notifyCoordinators } from '../config/notifications.js';

const createSchema = Joi.object({ studentId: Joi.string().hex().length(24).lowercase().required() }).unknown(false).required();
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
const idOf = (value) => String(value?._id ?? value);
const selectionSchema = Joi.object({
  mandatoryOfferingIds: Joi.array().items(Joi.string().hex().length(24).lowercase()).unique().required(),
  expectedRevision: Joi.number().integer().min(0).max(Number.MAX_SAFE_INTEGER).required(),
}).unknown(false).required();
const removalRequestSchema = Joi.object({
  courseId: Joi.string().hex().length(24).lowercase().required(),
  reason: Joi.string().trim().max(1000).required(),
}).unknown(false).required();

export const listDraftMandatoryCourses = builderHandler(async (req) => {
  const context = await readBuilderContext(req.params.draftId, req.user);
  return { courses: (await readBuilderState(context)).options.mandatory };
});
export const saveDraftMandatoryCourses = builderHandler((req, value) => saveLegacyMandatorySelection(
  req.params.draftId, req.user, value.mandatoryOfferingIds, value.expectedRevision), selectionSchema);

export const createMandatoryCourseRemovalRequest = builderHandler(async (req, value) => {
  await MandatoryCourseRemovalRequest.init();
  try {
    const request = await withCurriculumTransaction(async (session) => {
      const context = await readBuilderContext(req.params.draftId, req.user, session);
      const { draft, student, term } = context;
      if (term.isArchived) fail(409, 'DRAFT_TERM_ARCHIVED', 'The draft term is archived');
      const academic = await readAdvisingEligibility(context, session);
      const course = academic.courses.find((row) => idOf(row) === value.courseId);
      if (academic.mandatoryExemptions.has(value.courseId)) {
        fail(409, 'MANDATORY_EXEMPTION_ALREADY_APPROVED', 'An exemption is already approved for this course and term');
      }
      if (!course || mandatoryCurriculumSemester(course, student.major, draft.semesterNumber) === null
        || !isMandatoryBacklogCourse(course, academic.history.get(value.courseId) ?? [])) {
        fail(409, 'COURSE_NOT_MANDATORY', 'The course is not in the student’s mandatory backlog');
      }
      const removal = new MandatoryCourseRemovalRequest({ draft: draft._id, student: draft.student,
        academicTerm: draft.academicTerm, course: course._id, requestedBy: req.user._id, reason: value.reason });
      return removal.save({ session });
    });
    // #120 - after the request is saved, so a failed notification never undoes it.
    await notifyCoordinators('MANDATORY_REMOVAL_REQUESTED', { requestId: request._id, studentId: request.student, advisor: req.user, courseId: request.course });
    return { request };
  } catch (error) {
    if (error.code === 11000) fail(409, 'PENDING_REMOVAL_EXISTS', 'A pending removal request already exists for this course and term');
    throw error;
  }
}, removalRequestSchema, 201);

function assertAdvisingWindow(term, receivedAt) {
  const start = term.advisingStart == null ? NaN : new Date(term.advisingStart).getTime();
  const end = term.advisingEnd == null ? NaN : new Date(term.advisingEnd).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) {
    fail(409, 'ADVISING_WINDOW_NOT_CONFIGURED', 'The active term has no valid advising window');
  }
  if (receivedAt.getTime() < start) fail(403, 'ADVISING_WINDOW_NOT_OPEN', 'The advising window has not opened yet');
  if (receivedAt.getTime() >= end) fail(403, 'ADVISING_WINDOW_CLOSED', 'The advising deadline has passed');
}

function isDuplicateDraft(error) {
  return error?.code === 11000 && (Boolean(error.keyPattern?.student && error.keyPattern?.academicTerm)
    || error.message?.includes('one_draft_schedule_per_student_term'));
}

async function createOrReadDraft(studentId, actor, receivedAt) {
  // Term activation/archive uses this same curriculum transaction lock. Read
  // the active term under it, rather than carrying a stale term into the write.
  return withCurriculumTransaction(async (session) => {
    const term = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).session(session).lean();
    if (!term) fail(409, 'NO_ACTIVE_TERM', 'No active academic term is available');
    assertAdvisingWindow(term, receivedAt);

    const student = await User.findById(studentId)
      .select('_id role isActive currentSemester assignedAdvisor').session(session).lean();
    if (!student) fail(404, 'STUDENT_NOT_FOUND', 'Student not found');
    if (student.role !== 'advising_student') fail(409, 'NOT_ADVISING_STUDENT', 'The student must be an advising student');
    if (!student.isActive) fail(409, 'STUDENT_INACTIVE', 'The student account is deactivated');
    if (!student.assignedAdvisor || !mongoose.isValidObjectId(student.assignedAdvisor)) {
      fail(409, 'ADVISOR_REQUIRED', 'Assign an advisor to the student before creating a draft');
    }
    if (actor.role === 'advisor' && idOf(student.assignedAdvisor) !== idOf(actor)) {
      fail(403, 'NOT_ASSIGNED_ADVISOR', 'Only the student\'s assigned advisor or a coordinator can create this draft');
    }
    if (!Number.isSafeInteger(student.currentSemester) || student.currentSemester < 1) {
      fail(409, 'INVALID_STUDENT_SEMESTER', 'The student must have a valid current semester');
    }
    const advisor = await User.findById(student.assignedAdvisor).select('_id role isActive').session(session).lean();
    if (!advisor || advisor.role !== 'advisor' || !advisor.isActive) {
      fail(409, 'ADVISOR_UNAVAILABLE', 'The assigned advisor must be an active advisor');
    }

    // Authorization, current setup and the advising window also apply to retries.
    const existing = await DraftSchedule.findOne({ student: student._id, academicTerm: term._id }).session(session).lean();
    if (existing) return { schedule: existing, created: false };

    const schedule = new DraftSchedule({
      advisor: advisor._id,
      student: student._id,
      semesterNumber: student.currentSemester,
      academicTerm: term._id,
    });
    await schedule.save({ session });
    return { schedule: schedule.toObject(), created: true };
  });
}

// POST /api/advising-schedules — #62, Belal. Preferences and course/slot
// dependencies are deliberately absent from this initial creation contract.
export async function createDraftSchedule(req, res, next) {
  const receivedAt = req.draftScheduleReceivedAt;
  if (!(receivedAt instanceof Date) || !Number.isFinite(receivedAt.getTime())) {
    return next(new Error('Draft schedule receipt time is missing or invalid'));
  }
  const { error, value } = createSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_REQUEST' });

  try {
    // Collection/index creation cannot be performed inside a transaction.
    await DraftSchedule.init();
    let result;
    try {
      result = await createOrReadDraft(value.studentId, req.user, receivedAt);
    } catch (error) {
      if (!isDuplicateDraft(error)) throw error;
      // E11000 aborts its transaction. Start a fresh one to recheck permissions
      // and the window, then read the winner without changing its timestamps.
      result = await createOrReadDraft(value.studentId, req.user, receivedAt);
    }
    return res.status(result.created ? 201 : 200).json({ schedule: result.schedule });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    if (['ValidationError', 'CastError', 'StrictModeError'].includes(error.name)) {
      return res.status(400).json({ error: error.message, code: 'INVALID_REQUEST' });
    }
    return next(error);
  }
}
