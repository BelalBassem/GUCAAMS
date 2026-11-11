import Joi from 'joi';
import mongoose from 'mongoose';
import DraftSchedule from '../models/draftScheduleModel.js';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import Course from '../models/courseModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import MandatoryCourseRemovalRequest from '../models/mandatoryCourseRemovalRequestModel.js';
import PrerequisiteApproval from '../models/prerequisiteApprovalModel.js';
import { withCurriculumTransaction, withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { isMandatoryBacklogCourse, mandatoryCurriculumSemester } from '../config/mandatoryCourses.js';
import { academicStandingForGpa, normalizeGermanGrade, PASSING_GRADES } from '../config/studentGpa.js';
import { creditHours, standardCreditLimit } from '../config/graduationPlanning.js';

const createSchema = Joi.object({
  studentId: Joi.string().hex().length(24).lowercase().required(),
}).unknown(false).required();

const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
const idOf = (value) => String(value?._id ?? value);

// FA and FC have ambiguous legacy attendance semantics. Only ABS is a
// confirmed attendance failure for the backlog, and neither proves attendance.
const ATTENDED_GRADES = new Set([...PASSING_GRADES, 'F', 'FF', 'FX']);

function validPriorAttendance(record) {
  const originalGrade = record.assessmentHistory?.find((attempt) => attempt.attemptNumber === 0)?.grade;
  return ATTENDED_GRADES.has(normalizeGermanGrade(originalGrade ?? record.grade));
}

const selectionSchema = Joi.object({
  mandatoryOfferingIds: Joi.array().items(Joi.string().hex().length(24).lowercase()).unique().required(),
}).unknown(false).required();

const removalRequestSchema = Joi.object({
  courseId: Joi.string().hex().length(24).lowercase().required(),
  reason: Joi.string().trim().max(1000).required(),
}).unknown(false).required();

async function readDraftContext(draftId, actor, session = null) {
  const draft = await DraftSchedule.findById(draftId).session(session).lean();
  if (!draft) fail(404, 'DRAFT_NOT_FOUND', 'Draft schedule not found');
  const student = await User.findById(draft.student)
    .select('role isActive major assignedAdvisor academicStanding gpa').session(session).lean();
  if (!student) fail(404, 'STUDENT_NOT_FOUND', 'Student not found');
  if (actor.role === 'advisor' && idOf(student.assignedAdvisor) !== idOf(actor)) {
    fail(403, 'NOT_ASSIGNED_ADVISOR', 'Only the student’s assigned advisor or a coordinator can access these courses');
  }
  if (!student.isActive || student.role !== 'advising_student' || !mongoose.isObjectIdOrHexString(student.major)) {
    fail(409, 'INVALID_ADVISING_STUDENT', 'The draft must belong to an active advising student with a major');
  }

  const term = await AcademicTerm.findById(draft.academicTerm).select('termStart isArchived').session(session).lean();
  const termStart = term?.termStart == null ? NaN : new Date(term.termStart).getTime();
  if (!Number.isFinite(termStart)) fail(409, 'INVALID_DRAFT_TERM', 'The draft has no valid academic term');
  return { draft, student, term, termStart };
}

async function readSelectedOfferings(ids, session = null) {
  if (!ids.length) return [];
  return CourseOffering.find({ _id: { $in: ids } })
    .populate('course', 'prerequisites lectureHours tutorialHours labHours isArchived').session(session).lean();
}

function prerequisiteConflictWith(selectedOfferings) {
  const selectedCourses = new Set(selectedOfferings.map((offering) => idOf(offering.course)));
  const selectedPrerequisites = new Set(selectedOfferings.flatMap((offering) => offering.course?.prerequisites ?? []).map(idOf));
  return (course) => selectedPrerequisites.has(idOf(course))
    || (course.prerequisites ?? []).some((id) => selectedCourses.has(idOf(id)));
}

async function readPriorCompletedAttempts({ draft, termStart }, session, courseId) {
  const filter = { student: draft.student, status: 'completed' };
  if (courseId) filter.course = courseId;
  const records = await AcademicRecord.find(filter)
    .populate('term assessmentHistory.term', 'termStart termEnd').session(session).lean();
  return records.filter((record) => record.term?.termEnd != null && new Date(record.term.termEnd).getTime() < termStart);
}

function approvedRemovalScope(draft) {
  return { draft: draft._id, student: draft.student, academicTerm: draft.academicTerm, status: 'APPROVED' };
}

async function readEligibleMandatoryCourses(context, selectedOfferings, session = null) {
  const { draft, student } = context;
  // Keep reads sequential when running under the same transaction session.
  const catalogue = await Course.find({ majors: student.major, isArchived: { $ne: true } }).session(session).lean();
  const records = await readPriorCompletedAttempts(context, session);
  const exemptions = await PrerequisiteApproval.find({
    student: draft.student, term: draft.academicTerm, basis: 'INSTRUCTOR_EXEMPTION',
    isActive: true, revokedAt: { $exists: false },
  }).session(session).lean();
  const removedCourses = new Set((await MandatoryCourseRemovalRequest
    .distinct('course', approvedRemovalScope(draft)).session(session)).map(idOf));

  const priorRecords = new Map();
  const attended = new Set();
  for (const record of records) {
    const courseId = idOf(record.course);
    const history = priorRecords.get(courseId) ?? [];
    history.push(record);
    priorRecords.set(courseId, history);
    if (validPriorAttendance(record)) attended.add(courseId);
  }

  const conflicts = prerequisiteConflictWith(selectedOfferings);
  const candidates = new Map();
  for (const course of catalogue) {
    const recommendedSemester = mandatoryCurriculumSemester(course, student.major, draft.semesterNumber);
    if (recommendedSemester === null || conflicts(course)) continue;
    const courseId = idOf(course);
    if (removedCourses.has(courseId)) continue;
    const prerequisites = (course.prerequisites ?? []).map(idOf);
    if (prerequisites.some((id) => !attended.has(id) && !exemptions.some((approval) =>
      idOf(approval.course) === courseId && idOf(approval.prerequisite) === id))) continue;

    if (!isMandatoryBacklogCourse(course, priorRecords.get(courseId) ?? [])) continue;
    candidates.set(courseId, {
      courseId, code: course.code, name: course.name, creditHours: creditHours(course), recommendedSemester,
    });
  }

  const offerings = candidates.size ? await CourseOffering.find({
    course: { $in: [...candidates.keys()] }, term: draft.academicTerm, publicationStatus: 'published',
  }).select('course').session(session).lean() : [];
  return offerings.map((offering) => ({
    ...candidates.get(idOf(offering.course)), offeringId: idOf(offering),
  })).sort((a, b) => a.recommendedSemester - b.recommendedSemester || a.code.localeCompare(b.code));
}

export async function listDraftMandatoryCourses(req, res, next) {
  const { draftId } = req.params;
  if (!mongoose.isObjectIdOrHexString(draftId)) {
    return res.status(400).json({ error: 'Invalid draft ID', code: 'INVALID_REQUEST' });
  }

  try {
    const context = await readDraftContext(draftId, req.user);
    const { draft } = context;
    const selectedIds = [...new Set([
      ...(draft.mandatoryOfferingIds ?? []), ...(draft.nonMandatoryOfferingIds ?? []),
    ].map(idOf))];
    const selectedOfferings = await readSelectedOfferings(selectedIds);
    return res.json({ courses: await readEligibleMandatoryCourses(context, selectedOfferings) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
}

async function saveMandatorySelection(draftId, actor, mandatoryIds, session) {
  const context = await readDraftContext(draftId, actor, session);
  const { draft, student, term } = context;
  if (term.isArchived) fail(409, 'DRAFT_TERM_ARCHIVED', 'The draft term is archived');
  if (!Number.isSafeInteger(draft.semesterNumber) || draft.semesterNumber < 3) {
    fail(409, 'INVALID_STUDENT_SEMESTER', 'The draft must be for semester 3 or later');
  }

  const otherIds = (draft.nonMandatoryOfferingIds ?? []).map(idOf);
  const combinedIds = [...new Set([...mandatoryIds, ...otherIds])];
  if (combinedIds.length !== mandatoryIds.length + otherIds.length) {
    fail(409, 'DUPLICATE_DRAFT_OFFERING', 'An offering can only be selected once');
  }
  const offerings = await readSelectedOfferings(combinedIds, session);
  if (offerings.length !== combinedIds.length || offerings.some((offering) =>
    !offering.course || offering.course.isArchived || idOf(offering.term) !== idOf(draft.academicTerm)
    || offering.publicationStatus !== 'published')) {
    fail(409, 'DRAFT_OFFERING_UNAVAILABLE', 'Every selected offering must be published for the draft term');
  }

  const conflicts = prerequisiteConflictWith(offerings);
  if (offerings.some(({ course }) => conflicts(course))) {
    fail(409, 'PREREQUISITE_PAIR', 'A prerequisite and its dependent course cannot both be selected');
  }
  if (mandatoryIds.length) {
    const eligible = new Set((await readEligibleMandatoryCourses(context, offerings, session)).map(({ offeringId }) => offeringId));
    if (mandatoryIds.some((id) => !eligible.has(id))) {
      fail(409, 'INELIGIBLE_MANDATORY_OFFERING', 'Every mandatory selection must be eligible for this draft');
    }
  }

  const selectedCreditHours = offerings.reduce((total, { course }) => {
    const components = [course.lectureHours, course.tutorialHours, course.labHours];
    if (components.some((hours) => !Number.isSafeInteger(hours) || hours < 0) || creditHours(course) <= 0) {
      fail(409, 'INVALID_COURSE_HOURS', 'A selected course has invalid credit hours');
    }
    return total + creditHours(course);
  }, 0);
  const standing = student.academicStanding ?? academicStandingForGpa(student.gpa);
  const allowedCreditHours = standardCreditLimit(draft.semesterNumber, standing);
  if (selectedCreditHours > allowedCreditHours) {
    fail(409, 'CREDIT_LIMIT_EXCEEDED', 'The combined course selections exceed the student’s credit allowance');
  }

  const previous = draft.mandatoryOfferingIds?.map(idOf).sort();
  const unchanged = previous?.length === mandatoryIds.length && previous.every((id, index) => id === mandatoryIds[index]);
  const schedule = unchanged ? draft : await DraftSchedule.findByIdAndUpdate(draftId,
    { $set: { mandatoryOfferingIds: mandatoryIds } }, { new: true, runValidators: true, session }).lean();
  return { schedule, selectedCreditHours, allowedCreditHours, remainingCreditHours: allowedCreditHours - selectedCreditHours };
}

export async function saveDraftMandatoryCourses(req, res, next) {
  const { draftId } = req.params;
  if (!mongoose.isObjectIdOrHexString(draftId)) {
    return res.status(400).json({ error: 'Invalid draft ID', code: 'INVALID_REQUEST' });
  }
  const { error, value } = selectionSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_REQUEST' });

  try {
    const initial = await DraftSchedule.findById(draftId).select('academicTerm').lean();
    if (!initial) fail(404, 'DRAFT_NOT_FOUND', 'Draft schedule not found');
    const result = await withOfferingTermTransaction(initial.academicTerm, (session) =>
      saveMandatorySelection(draftId, req.user, value.mandatoryOfferingIds.sort(), session), { lockCurriculum: true });
    return res.json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
}

export async function createMandatoryCourseRemovalRequest(req, res, next) {
  const { draftId } = req.params;
  if (!mongoose.isObjectIdOrHexString(draftId)) {
    return res.status(400).json({ error: 'Invalid draft ID', code: 'INVALID_REQUEST' });
  }
  const { error, value } = removalRequestSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_REQUEST' });

  try {
    await MandatoryCourseRemovalRequest.init();
    const request = await withCurriculumTransaction(async (session) => {
      const context = await readDraftContext(draftId, req.user, session);
      const { draft, student, term } = context;
      if (term.isArchived) fail(409, 'DRAFT_TERM_ARCHIVED', 'The draft term is archived');
      const course = await Course.findOne({ _id: value.courseId, majors: student.major }).session(session).lean();
      if (!course || mandatoryCurriculumSemester(course, student.major, draft.semesterNumber) === null
        || !isMandatoryBacklogCourse(course, await readPriorCompletedAttempts(context, session, value.courseId))
        || await MandatoryCourseRemovalRequest.exists({ ...approvedRemovalScope(draft), course: value.courseId }).session(session)) {
        fail(409, 'COURSE_NOT_MANDATORY', 'The course is not in the student’s mandatory backlog');
      }
      const removal = new MandatoryCourseRemovalRequest({
        draft: draft._id, student: draft.student, academicTerm: draft.academicTerm, course: course._id,
        requestedBy: req.user._id, reason: value.reason,
      });
      return removal.save({ session });
    });
    return res.status(201).json({ request });
  } catch (error) {
    if (error.code === 11000 && (error.message?.includes('one_pending_mandatory_removal_per_course_term')
      || (error.keyPattern?.student && error.keyPattern?.academicTerm && error.keyPattern?.course))) {
      return res.status(409).json({
        error: 'A pending removal request already exists for this course and term', code: 'PENDING_REMOVAL_EXISTS',
      });
    }
    if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
}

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
