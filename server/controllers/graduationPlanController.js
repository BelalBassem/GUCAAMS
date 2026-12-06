import Joi from 'joi';
import mongoose from 'mongoose';
import GraduationPlan, { OPEN_PLAN_STATUSES } from '../models/graduationPlanModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import AcademicTerm from '../models/termModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import { notifyGraduationPlanDecision, notifyCoordinators } from '../config/notifications.js';
import { calculateElectiveProgress } from '../config/electiveProgress.js';
import {
  creditHours, evaluatePlan, extraHoursNeeded, isSummerPlanSeason, planningTerms, planRequirements, seasonOfPlanTerm,
  termCreditLimits, usualCourseSeason, withBachelorTerm,
} from '../config/graduationPlanning.js';

const objectId = (name) => Joi.string().trim().hex().length(24)
  .messages({ 'string.hex': `${name} must be a valid id`, 'string.length': `${name} must be a valid id` });
const entriesSchema = Joi.array().max(100).items(Joi.object({
  courseId: objectId('courseId').required(),
  term: Joi.string().trim().max(30).required(),
}));
// #60 The plan's term for the bachelor project; null for none
const bachelorTermSchema = Joi.string().trim().max(30).allow(null);
const createSchema = Joi.object({ studentId: objectId('studentId').required(), entries: entriesSchema.default([]),
  bachelorTerm: bachelorTermSchema.default(null) });
// Leaving bachelorTerm out keeps the draft's current one
const updateSchema = Joi.object({ entries: entriesSchema.required(), bachelorTerm: bachelorTermSchema });
const decisionSchema = Joi.object({
  decision: Joi.string().valid('ACCEPTED', 'REJECTED').required(),
  responseNote: Joi.string().trim().max(1000).required(),
});
// Drafts are private (#106), so only these appear in the submitted-plans list (#110)
const SUBMITTED_STATUSES = ['SUBMITTED', 'ACCEPTED'];
// A calendar day in the university timezone; an empty value means the filter is cleared
const day = (name) => Joi.string().trim().allow('').pattern(/^\d{4}-\d{2}-\d{2}$/)
  .messages({ 'string.pattern.base': `${name} must be a date like 2026-11-10` });
const listQuerySchema = Joi.object({
  status: Joi.string().trim().allow('').valid(...SUBMITTED_STATUSES),
  advisorId: objectId('advisorId').allow(''),
  submittedFrom: day('submittedFrom'),
  submittedTo: day('submittedTo'),
  search: Joi.string().trim().allow('').max(100),
}).unknown(true);

const COURSE_FIELDS = '_id code name courseType isArchived majors recommendedSemesters prerequisites corequisites lectureHours tutorialHours labHours';
const STUDENT_FIELDS = 'fullName email studentId role major currentSemester academicStanding assignedAdvisor';

const idOf = (value) => String(value?._id ?? value);
const httpError = (status, message) => Object.assign(new Error(message), { status });
const cairoDay = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(date);

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function serializePerson(user) {
  return user ? { id: user._id, fullName: user.fullName, email: user.email } : null;
}

// Only the student's currently assigned advisor plans for them
async function findAssignedStudent(studentId, advisorId) {
  if (!mongoose.isValidObjectId(studentId)) throw httpError(400, 'Invalid student ID');
  const student = await User.findById(studentId).select(STUDENT_FIELDS);
  if (!student) throw httpError(404, 'Student not found');
  if (student.role !== 'advising_student') throw httpError(400, 'Target user is not an advising student');
  if (!student.assignedAdvisor || idOf(student.assignedAdvisor) !== idOf(advisorId)) {
    throw httpError(403, 'Only the student\'s assigned advisor can manage their graduation plan');
  }
  return student;
}

async function confirmedSummerTerms(terms, courses) {
  const names = terms.filter((term) => isSummerPlanSeason(term.season)).map((term) => term.name);
  const termRows = await AcademicTerm.find({ name: { $in: names } }).select('name').lean();
  const confirmed = new Map();
  if (!termRows.length || !courses.length) return confirmed;

  const nameById = new Map(termRows.map((term) => [idOf(term), term.name]));
  const offerings = await CourseOffering.find({
    course: { $in: courses.map((course) => course._id) },
    term: { $in: termRows.map((term) => term._id) },
    publicationStatus: 'published',
  }).select('course term').lean();
  for (const offering of offerings) {
    const courseId = idOf(offering.course);
    if (!confirmed.has(courseId)) confirmed.set(courseId, new Set());
    confirmed.get(courseId).add(nameById.get(idOf(offering.term)));
  }
  return confirmed;
}

// Saved plans retain their four terms and their starting semester.
export async function loadPlanningContext(student, plan = null) {
  if (!mongoose.isValidObjectId(student.major)) throw httpError(409, 'Student major reference is missing or invalid');
  if (!Number.isInteger(student.currentSemester) || student.currentSemester < 1) {
    throw httpError(409, 'Student current semester is missing or invalid');
  }
  let terms = plan?.terms.map((name) => ({ name, season: seasonOfPlanTerm(name) }));
  let firstTermSemester = plan?.firstTermSemester;
  let includedActiveTerm = plan?.includedActiveTerm;
  if (!terms) {
    const activeTerm = await AcademicTerm.findOne({ isActive: true, isArchived: false }).select('name').lean();
    terms = activeTerm && planningTerms(activeTerm.name);
    if (!terms) throw httpError(409, 'There is no active term to plan from');
    const firstTermIsActive = terms[0].name === activeTerm.name;
    includedActiveTerm = firstTermIsActive ? activeTerm._id : undefined;
    firstTermSemester = student.currentSemester + Number(!firstTermIsActive && !isSummerPlanSeason(terms[0].season));
  }
  const courses = await Course.find({ majors: student.major }).select(COURSE_FIELDS).lean();
  const academicRecords = await AcademicRecord.find({ student: student._id }).select('course term status grade').lean();
  // The plan starts before scheduling. Ignore current-term registrations for both prerequisites and elective progress.
  const records = includedActiveTerm ? academicRecords.filter((row) =>
    row.status !== 'in-progress' || idOf(row.term) !== idOf(includedActiveTerm)) : academicRecords;
  const major = await Major.findById(student.major).select('requiredElectivesBySemester').lean();
  const approvedExitExam = await ExitExamRequest.findOne({ student: student._id, status: 'APPROVED' }).select('course').lean();
  const electiveProgress = calculateElectiveProgress({ student, major, courses, records, terms: [] });
  return {
    terms: termCreditLimits(terms, student, firstTermSemester),
    firstTermSemester,
    includedActiveTerm,
    academicStanding: student.academicStanding,
    requirements: planRequirements({ student, courses, records,
      electivesToRegister: electiveProgress.configured ? electiveProgress.remainingToRegister : 0 }),
    catalogue: new Map(courses.map((course) => [idOf(course), course])),
    usualSeasonsByCourse: new Map(courses.map((course) => [idOf(course), usualCourseSeason(course, student.major)])),
    confirmedSummerTermsByCourse: await confirmedSummerTerms(terms, courses),
    exitExamCourseId: approvedExitExam ? idOf(approvedExitExam.course) : null,
  };
}

const toEntries = (entries) => entries.map((entry) => ({ course: entry.courseId, term: entry.term }));
const planTerms = (context, bachelorTerm) => withBachelorTerm(context.terms, bachelorTerm, context.academicStanding);
const evaluate = (context, entries, bachelorTerm = null) => evaluatePlan({ ...context, terms: planTerms(context, bachelorTerm),
  entries, bachelorTerm });

function serializeCourse(course, context) {
  const code = (id) => context.catalogue.get(idOf(id))?.code ?? null;
  return {
    id: idOf(course), code: course.code, name: course.name, courseType: course.courseType, creditHours: creditHours(course),
    usualSeason: context.usualSeasonsByCourse.get(idOf(course)) ?? null,
    confirmedSummerTerms: [...(context.confirmedSummerTermsByCourse.get(idOf(course)) ?? [])].sort(),
    prerequisites: (course.prerequisites ?? []).map(code).filter(Boolean),
    corequisites: (course.corequisites ?? []).map(code).filter(Boolean),
  };
}

// The plan's terms exactly as planned, without checking them again
function plannedTerms(plan, context) {
  return planTerms(context, plan.bachelorTerm).map((term) => {
    const courses = plan.entries.filter((entry) => entry.term === term.name)
      .map((entry) => context.catalogue.get(idOf(entry.course))).filter(Boolean);
    const planned = { ...term, plannedHours: courses.reduce((sum, course) => sum + creditHours(course), 0), courses: courses.map((course) => course.code) };
    return { ...planned, extraHoursNeeded: extraHoursNeeded(planned) };
  });
}

function serializePlan(plan, student, context, evaluation = evaluate(context, plan.entries, plan.bachelorTerm)) {
  // An accepted plan records what was agreed, so it is not checked against the student's later results
  const accepted = plan.status === 'ACCEPTED';
  return {
    id: plan._id,
    student: { id: student._id, fullName: student.fullName, email: student.email, studentId: student.studentId },
    advisor: plan.advisor?.fullName ? serializePerson(plan.advisor) : { id: plan.advisor },
    status: plan.status,
    terms: accepted ? plannedTerms(plan, context) : evaluation.terms,
    bachelorTerm: plan.bachelorTerm ?? null,
    entries: plan.entries.map((entry) => {
      const course = context.catalogue.get(idOf(entry.course));
      const summerOfferingConfirmed = isSummerPlanSeason(seasonOfPlanTerm(entry.term))
        ? context.confirmedSummerTermsByCourse.get(idOf(entry.course))?.has(entry.term) ?? false
        : null;
      return { term: entry.term, summerOfferingConfirmed,
        course: course ? { id: idOf(course), code: course.code, name: course.name, creditHours: creditHours(course) } : { id: idOf(entry.course) } };
    }),
    complete: accepted ? null : evaluation.complete,
    missing: accepted ? null : evaluation.missing,
    electives: accepted ? null : evaluation.electives,
    problems: accepted ? null : evaluation.problems,
    exitExamCourse: context.exitExamCourseId ? context.catalogue.get(context.exitExamCourseId)?.code ?? context.exitExamCourseId : null,
    submittedAt: plan.submittedAt ?? null,
    reviews: (plan.reviews ?? []).map((review) => ({ decision: review.decision, note: review.note, decidedAt: review.decidedAt })),
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

function rejectProblems(res, evaluation) {
  return res.status(400).json({ error: evaluation.problems[0].message, problems: evaluation.problems });
}

// What still stops a plan without problems from being complete
function incompleteMessage(evaluation) {
  const parts = [];
  if (evaluation.missing.length) parts.push(`place ${evaluation.missing.map((course) => course.code).join(', ')}`);
  const electivesShort = evaluation.electives.required - evaluation.electives.planned;
  if (electivesShort > 0) parts.push(`plan ${electivesShort} more elective${electivesShort === 1 ? '' : 's'}`);
  return `The plan is not complete: ${parts.join(' and ')}`;
}

function serializePlanSummary(plan) {
  const lastReview = plan.reviews?.at(-1);
  return {
    id: plan._id, status: plan.status, terms: plan.terms, plannedCourses: plan.entries.length,
    student: plan.student ? { id: plan.student._id, fullName: plan.student.fullName, email: plan.student.email, studentId: plan.student.studentId } : null,
    advisor: plan.advisor?.fullName ? serializePerson(plan.advisor) : { id: plan.advisor },
    submittedAt: plan.submittedAt ?? null,
    lastReview: lastReview ? { decision: lastReview.decision, note: lastReview.note, decidedAt: lastReview.decidedAt } : null,
    updatedAt: plan.updatedAt,
  };
}

// A plan that is mine. Drafts are private, so anyone else's plan is treated as not found (#106).
// A draft belongs to the student's current advisor, as all advising work does: when the Coordinator reassigns the
// student (#14), the new advisor continues the draft, and a plan rejected after that returns to them (#113)
// (TA clarification, 25 November 2026). A submitted plan stays with the advisor who submitted it (#110).
async function findOwnPlan(planId, advisorId) {
  const plan = mongoose.isValidObjectId(planId) ? await GraduationPlan.findById(planId) : null;
  const owner = plan?.status === 'DRAFT'
    ? (await User.findById(plan.student).select('assignedAdvisor').lean())?.assignedAdvisor
    : plan?.advisor;
  if (!owner || idOf(owner) !== idOf(advisorId)) throw httpError(404, 'Graduation plan not found');
  return plan;
}

const OPEN_STATUS = { $in: OPEN_PLAN_STATUSES };

// A plan the Coordinator may see: anything except a private draft (#106, #110)
async function findSubmittedPlan(planId) {
  const plan = mongoose.isValidObjectId(planId) ? await GraduationPlan.findById(planId).populate('advisor', 'fullName email') : null;
  if (!plan || plan.status === 'DRAFT') throw httpError(404, 'Graduation plan not found');
  return plan;
}

async function findPlanStudent(plan) {
  const student = await User.findById(plan.student).select(STUDENT_FIELDS);
  if (!student) throw httpError(409, 'The plan\'s student no longer exists');
  return student;
}

// #103 - What a plan for one of my advising students has to cover, and where each course may go
export async function getPlanningOptions(req, res) {
  const student = await findAssignedStudent(req.params.studentId, req.user._id);
  const existing = await GraduationPlan.findOne({ student: student._id, status: OPEN_STATUS })
    .select('advisor status terms firstTermSemester includedActiveTerm').lean();
  const accepted = await GraduationPlan.findOne({ student: student._id, status: 'ACCEPTED' }).sort({ updatedAt: -1 })
    .select('reviews').lean();
  // The open draft is always mine, since only the assigned advisor gets here; a submitted plan is mine if I submitted it
  const mine = existing && (existing.status === 'DRAFT' || idOf(existing.advisor) === idOf(req.user._id));
  const context = await loadPlanningContext(student, mine ? existing : null);
  res.json({
    student: { id: student._id, fullName: student.fullName, studentId: student.studentId, currentSemester: student.currentSemester,
      academicStanding: student.academicStanding },
    terms: context.terms,
    requiredCourses: context.requirements.required.map((course) => serializeCourse(course, context)),
    electiveOptions: context.requirements.electiveOptions.map((course) => serializeCourse(course, context)),
    electiveSlots: context.requirements.electiveSlots,
    exitExamCourse: context.exitExamCourseId ? serializeCourse(context.catalogue.get(context.exitExamCourseId) ?? { _id: context.exitExamCourseId }, context) : null,
    // The student's open (draft or submitted) plan. createdByMe: whether it is mine to open.
    existingPlan: existing ? { id: mine ? existing._id : null, status: existing.status, createdByMe: Boolean(mine) } : null,
    // The latest accepted plan; a new plan can be made after it, and replaces it for the student once accepted
    acceptedPlan: accepted ? { id: accepted._id, acceptedAt: accepted.reviews?.at(-1)?.decidedAt ?? null } : null,
  });
}

const OPEN_PLAN_EXISTS = 'This student already has a graduation plan in progress';

// #103, #106 - Create a graduation plan as a private draft. It may be unfinished, but every placement must be valid.
// A student has one open plan at a time; after an accepted one, a new plan can be made.
export async function createGraduationPlan(req, res) {
  const { error, value } = createSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  const student = await findAssignedStudent(value.studentId, req.user._id);
  if (await GraduationPlan.exists({ student: student._id, status: OPEN_STATUS })) {
    return res.status(409).json({ error: OPEN_PLAN_EXISTS });
  }
  const context = await loadPlanningContext(student);
  const entries = toEntries(value.entries);
  const evaluation = evaluate(context, entries, value.bachelorTerm);
  if (evaluation.problems.length) return rejectProblems(res, evaluation);

  let plan;
  try {
    plan = await GraduationPlan.create({ student: student._id, advisor: req.user._id, terms: context.terms.map((term) => term.name),
      firstTermSemester: context.firstTermSemester, includedActiveTerm: context.includedActiveTerm, entries, bachelorTerm: value.bachelorTerm });
  } catch (err) {
    // The unique open-plan index rejects a concurrent second plan
    if (err?.code === 11000) return res.status(409).json({ error: OPEN_PLAN_EXISTS });
    throw err;
  }
  res.status(201).json(serializePlan(plan, student, context, evaluation));
}

// #106 - My private drafts: those of the students assigned to me, newest first. A rejected plan is back here with the
// Coordinator's note (#113).
export async function listMyDraftPlans(req, res) {
  const myStudents = await User.find({ role: 'advising_student', assignedAdvisor: req.user._id }).distinct('_id');
  const plans = await GraduationPlan.find({ student: { $in: myStudents }, status: 'DRAFT' }).sort({ updatedAt: -1 })
    .populate('student', 'fullName email studentId').lean();
  res.json({ plans: plans.map(serializePlanSummary) });
}

// #110 - Advisor: the plans I submitted. Coordinator: every submitted plan. Drafts never appear.
// #111 - ?status=, ?advisorId= and ?submittedFrom= / ?submittedTo= (days in the university timezone, both included)
// #112 - ?search= matches part of the student ID, or the Advisor's name or GUC email, ignoring case
export async function listSubmittedPlans(req, res) {
  const { error, value } = listQuerySchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });
  if (value.submittedFrom && value.submittedTo && value.submittedFrom > value.submittedTo) {
    return res.status(400).json({ error: 'submittedFrom must not be after submittedTo' });
  }

  const conditions = [{ status: value.status || { $in: SUBMITTED_STATUSES } }];
  if (req.user.role === 'advisor') conditions.push({ advisor: req.user._id });
  else if (value.advisorId) conditions.push({ advisor: value.advisorId });
  if (value.search) {
    const pattern = new RegExp(escapeRegex(value.search), 'i');
    const students = await User.find({ role: 'advising_student', studentId: pattern }).distinct('_id');
    const advisors = await User.find({ role: 'advisor', $or: [{ fullName: pattern }, { email: pattern }] }).distinct('_id');
    conditions.push({ $or: [{ student: { $in: students } }, { advisor: { $in: advisors } }] });
  }
  const plans = await GraduationPlan.find({ $and: conditions }).sort({ submittedAt: -1 })
    .populate('student', 'fullName email studentId').populate('advisor', 'fullName email').lean();
  // Submission days are compared in the university timezone, so the filter matches the dates people see
  const inRange = (plan) => {
    const submitted = plan.submittedAt ? cairoDay(new Date(plan.submittedAt)) : null;
    return (!value.submittedFrom || (submitted && submitted >= value.submittedFrom))
      && (!value.submittedTo || (submitted && submitted <= value.submittedTo));
  };
  res.json({ plans: plans.filter(inRange).map(serializePlanSummary) });
}

// #103, #106, #110 - A plan. Its Advisor sees it in any state; the Coordinator sees it once submitted.
export async function getGraduationPlan(req, res) {
  const plan = req.user.role === 'coordinator'
    ? await findSubmittedPlan(req.params.id)
    : await findOwnPlan(req.params.id, req.user._id);
  const student = await findPlanStudent(plan);
  res.json(serializePlan(plan, student, await loadPlanningContext(student, plan)));
}

// #104 - Replace the courses of my draft. A submitted plan cannot be updated.
export async function updateGraduationPlan(req, res) {
  const { error, value } = updateSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  const plan = await findOwnPlan(req.params.id, req.user._id);
  if (plan.status !== 'DRAFT') return res.status(409).json({ error: 'Only a draft plan can be updated' });
  const student = await findAssignedStudent(plan.student, req.user._id);
  const context = await loadPlanningContext(student, plan);
  const entries = toEntries(value.entries);
  const bachelorTerm = value.bachelorTerm === undefined ? plan.bachelorTerm ?? null : value.bachelorTerm;
  const evaluation = evaluate(context, entries, bachelorTerm);
  if (evaluation.problems.length) return rejectProblems(res, evaluation);

  // Matching DRAFT makes an update fail if the plan was submitted meanwhile
  const updated = await GraduationPlan.findOneAndUpdate({ _id: plan._id, status: 'DRAFT' },
    { $set: { entries, bachelorTerm, advisor: req.user._id } }, { returnDocument: 'after', runValidators: true });
  if (!updated) return res.status(409).json({ error: 'Only a draft plan can be updated' });
  res.json(serializePlan(updated, student, context, evaluation));
}

// #105 - Delete my draft. A submitted plan cannot be deleted.
export async function deleteGraduationPlan(req, res) {
  const plan = await findOwnPlan(req.params.id, req.user._id);
  if (plan.status !== 'DRAFT') return res.status(409).json({ error: 'Only a draft plan can be deleted' });
  const result = await GraduationPlan.deleteOne({ _id: plan._id, status: 'DRAFT' });
  if (!result.deletedCount) return res.status(409).json({ error: 'Only a draft plan can be deleted' });
  res.status(204).end();
}

// #107 - Submit my draft once every remaining course is placed. An approved exit exam covers its course.
// The submitted plan is read-only while it waits for the Coordinator.
export async function submitGraduationPlan(req, res) {
  const plan = await findOwnPlan(req.params.id, req.user._id);
  if (plan.status !== 'DRAFT') return res.status(409).json({ error: 'Only a draft plan can be submitted' });
  const student = await findAssignedStudent(plan.student, req.user._id);
  const context = await loadPlanningContext(student, plan);
  const evaluation = evaluate(context, plan.entries, plan.bachelorTerm);
  if (evaluation.problems.length) return rejectProblems(res, evaluation);
  if (!evaluation.complete) {
    return res.status(409).json({ error: incompleteMessage(evaluation), missing: evaluation.missing, electives: evaluation.electives });
  }

  // Matching DRAFT makes a second submit fail instead of resetting the submission date
  const submitted = await GraduationPlan.findOneAndUpdate({ _id: plan._id, status: 'DRAFT' },
    { $set: { status: 'SUBMITTED', submittedAt: new Date(), advisor: req.user._id } }, { returnDocument: 'after', runValidators: true });
  if (!submitted) return res.status(409).json({ error: 'Only a draft plan can be submitted' });
  // #120 - after the submission is saved, so a failed notification never undoes it.
  await notifyCoordinators('GRADUATION_PLAN_SUBMITTED', { requestId: submitted._id, studentId: student._id, advisor: req.user });
  res.json(serializePlan(submitted, student, context, evaluation));
}

// #113 - Accept or reject a submitted plan with a response note. A rejected plan returns to the student's advisor
// as a private draft that can be corrected and submitted again; the note stays in the plan's reviews.
// Acceptance confirms the student graduates within one year, which the extra-hours limit reads (#83).
export async function decideGraduationPlan(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Graduation plan not found' });
  const { error, value } = decisionSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  const plan = await findSubmittedPlan(req.params.id);
  if (plan.status !== 'SUBMITTED') return res.status(409).json({ error: 'This graduation plan has already been decided' });
  const student = await findPlanStudent(plan);
  const context = await loadPlanningContext(student, plan);

  const review = { decision: value.decision, note: value.responseNote, decidedBy: req.user._id, decidedAt: new Date() };
  const update = value.decision === 'ACCEPTED'
    ? { $set: { status: 'ACCEPTED' }, $push: { reviews: review } }
    : { $set: { status: 'DRAFT' }, $unset: { submittedAt: 1 }, $push: { reviews: review } };
  // Matching the status makes a concurrent second decision fail instead of overwriting the first.
  // The plan and the student's graduation flag change together or not at all.
  let decided;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      decided = await GraduationPlan.findOneAndUpdate({ _id: plan._id, status: 'SUBMITTED' }, update,
        { returnDocument: 'after', runValidators: true, session }).populate('advisor', 'fullName email');
      if (decided && value.decision === 'ACCEPTED') {
        await User.updateOne({ _id: student._id }, { $set: { graduatingWithinOneYear: true } }, { session });
      }
    });
  } finally {
    await session.endSession();
  }
  if (!decided) return res.status(409).json({ error: 'This graduation plan has already been decided' });
  // #117 - after the decision is committed, so a failed notification never undoes it.
  await notifyGraduationPlanDecision({ studentId: student._id, decision: value.decision, note: value.responseNote });
  res.json(serializePlan(decided, student, context));
}

// #114 - Advising student: my graduation plan, once the Coordinator has accepted it. After a newer plan is accepted,
// that one is shown.
export async function getMyGraduationPlan(req, res) {
  const plan = await GraduationPlan.findOne({ student: req.user._id, status: 'ACCEPTED' }).sort({ updatedAt: -1 })
    .populate('advisor', 'fullName email');
  if (!plan) return res.status(404).json({ error: 'You do not have an accepted graduation plan yet' });
  const student = await findPlanStudent(plan);
  const serialized = serializePlan(plan, student, await loadPlanningContext(student, plan));
  // Earlier rejections were between the Advisor and the Coordinator; the student sees the acceptance
  res.json({ ...serialized, reviews: serialized.reviews.slice(-1) });
}
