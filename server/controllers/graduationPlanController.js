import Joi from 'joi';
import mongoose from 'mongoose';
import GraduationPlan from '../models/graduationPlanModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import AcademicTerm from '../models/termModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import { calculateElectiveProgress } from '../config/electiveProgress.js';
import {
  creditHours, evaluatePlan, placementSeasons, planningTerms, planRequirements, seasonOfPlanTerm, termCreditLimits,
} from '../config/graduationPlanning.js';

const objectId = (name) => Joi.string().trim().hex().length(24)
  .messages({ 'string.hex': `${name} must be a valid id`, 'string.length': `${name} must be a valid id` });
const entriesSchema = Joi.array().max(100).items(Joi.object({
  courseId: objectId('courseId').required(),
  term: Joi.string().trim().max(30).required(),
}));
const createSchema = Joi.object({ studentId: objectId('studentId').required(), entries: entriesSchema.default([]) });
const updateSchema = Joi.object({ entries: entriesSchema.required() });

const COURSE_FIELDS = '_id code name courseType isArchived majors recommendedSemesters prerequisites corequisites lectureHours tutorialHours labHours';
const STUDENT_FIELDS = 'fullName email studentId role major currentSemester academicStanding assignedAdvisor';

const idOf = (value) => String(value?._id ?? value);
const httpError = (status, message) => Object.assign(new Error(message), { status });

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

// Everything a plan is checked against. A saved plan keeps its terms; a new one plans from the active term.
async function loadPlanningContext(student, planTermNames = null) {
  if (!mongoose.isValidObjectId(student.major)) throw httpError(409, 'Student major reference is missing or invalid');
  if (!Number.isInteger(student.currentSemester) || student.currentSemester < 1) {
    throw httpError(409, 'Student current semester is missing or invalid');
  }
  let terms = planTermNames?.map((name) => ({ name, season: seasonOfPlanTerm(name) }));
  if (!terms) {
    const activeTerm = await AcademicTerm.findOne({ isActive: true, isArchived: false }).select('name').lean();
    terms = activeTerm && planningTerms(activeTerm.name);
    if (!terms) throw httpError(409, 'There is no active term to plan from');
  }
  const courses = await Course.find({ majors: student.major }).select(COURSE_FIELDS).lean();
  const records = await AcademicRecord.find({ student: student._id }).select('course status grade').lean();
  const major = await Major.findById(student.major).select('requiredElectivesBySemester').lean();
  // Only published offerings count towards graduation planning (#27)
  const offerings = await CourseOffering.find({ course: { $in: courses.map((course) => course._id) }, publicationStatus: 'published' })
    .populate('term', 'name').lean();
  const approvedExitExam = await ExitExamRequest.findOne({ student: student._id, status: 'APPROVED' }).select('course').lean();

  const offeringTerms = new Map();
  for (const offering of offerings) {
    if (!offering.term?.name) continue;
    const key = idOf(offering.course);
    offeringTerms.set(key, [...(offeringTerms.get(key) ?? []), offering.term.name]);
  }
  const electiveProgress = calculateElectiveProgress({ student, major, courses, records, terms: [] });
  return {
    terms: termCreditLimits(terms, student),
    requirements: planRequirements({ student, courses, records,
      electivesToRegister: electiveProgress.configured ? electiveProgress.remainingToRegister : 0 }),
    catalogue: new Map(courses.map((course) => [idOf(course), course])),
    seasonsByCourse: new Map(courses.map((course) => [idOf(course), placementSeasons(course, student.major, offeringTerms.get(idOf(course)))])),
    exitExamCourseId: approvedExitExam ? idOf(approvedExitExam.course) : null,
  };
}

const toEntries = (entries) => entries.map((entry) => ({ course: entry.courseId, term: entry.term }));
const evaluate = (context, entries) => evaluatePlan({ ...context, entries });

function serializeCourse(course, context) {
  const code = (id) => context.catalogue.get(idOf(id))?.code ?? null;
  return {
    id: idOf(course), code: course.code, name: course.name, courseType: course.courseType, creditHours: creditHours(course),
    seasons: context.seasonsByCourse.get(idOf(course)) ?? [],
    prerequisites: (course.prerequisites ?? []).map(code).filter(Boolean),
    corequisites: (course.corequisites ?? []).map(code).filter(Boolean),
  };
}

function serializePlan(plan, student, context, evaluation = evaluate(context, plan.entries)) {
  return {
    id: plan._id,
    student: { id: student._id, fullName: student.fullName, email: student.email, studentId: student.studentId },
    advisor: plan.advisor?.fullName ? serializePerson(plan.advisor) : { id: plan.advisor },
    status: plan.status,
    terms: evaluation.terms,
    entries: plan.entries.map((entry) => {
      const course = context.catalogue.get(idOf(entry.course));
      return { term: entry.term, course: course ? { id: idOf(course), code: course.code, name: course.name, creditHours: creditHours(course) } : { id: idOf(entry.course) } };
    }),
    complete: evaluation.complete,
    missing: evaluation.missing,
    electives: evaluation.electives,
    problems: evaluation.problems,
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

// A plan the caller created. Drafts are private, so anyone else's plan is treated as not found (#106).
async function findOwnPlan(planId, advisorId) {
  const plan = mongoose.isValidObjectId(planId) ? await GraduationPlan.findById(planId) : null;
  if (!plan || idOf(plan.advisor) !== idOf(advisorId)) throw httpError(404, 'Graduation plan not found');
  return plan;
}

// #103 - What a plan for one of my advising students has to cover, and where each course may go
export async function getPlanningOptions(req, res) {
  const student = await findAssignedStudent(req.params.studentId, req.user._id);
  const existing = await GraduationPlan.findOne({ student: student._id }).select('advisor status').lean();
  const context = await loadPlanningContext(student);
  res.json({
    student: { id: student._id, fullName: student.fullName, studentId: student.studentId, currentSemester: student.currentSemester,
      academicStanding: student.academicStanding },
    terms: context.terms,
    requiredCourses: context.requirements.required.map((course) => serializeCourse(course, context)),
    electiveOptions: context.requirements.electiveOptions.map((course) => serializeCourse(course, context)),
    electiveSlots: context.requirements.electiveSlots,
    exitExamCourse: context.exitExamCourseId ? serializeCourse(context.catalogue.get(context.exitExamCourseId) ?? { _id: context.exitExamCourseId }, context) : null,
    existingPlan: existing ? { id: idOf(existing.advisor) === idOf(req.user._id) ? existing._id : null, status: existing.status,
      createdByMe: idOf(existing.advisor) === idOf(req.user._id) } : null,
  });
}

// #103, #106 - Create a graduation plan as a private draft. It may be unfinished, but every placement must be valid.
export async function createGraduationPlan(req, res) {
  const { error, value } = createSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  const student = await findAssignedStudent(value.studentId, req.user._id);
  if (await GraduationPlan.exists({ student: student._id })) {
    return res.status(409).json({ error: 'This student already has a graduation plan' });
  }
  const context = await loadPlanningContext(student);
  const entries = toEntries(value.entries);
  const evaluation = evaluate(context, entries);
  if (evaluation.problems.length) return rejectProblems(res, evaluation);

  let plan;
  try {
    plan = await GraduationPlan.create({ student: student._id, advisor: req.user._id, terms: context.terms.map((term) => term.name), entries });
  } catch (err) {
    // The unique student index rejects a concurrent second plan
    if (err?.code === 11000) return res.status(409).json({ error: 'This student already has a graduation plan' });
    throw err;
  }
  res.status(201).json(serializePlan(plan, student, context, evaluation));
}

// #106 - My private drafts, newest first
export async function listMyDraftPlans(req, res) {
  const plans = await GraduationPlan.find({ advisor: req.user._id, status: 'DRAFT' }).sort({ updatedAt: -1 })
    .populate('student', 'fullName email studentId').lean();
  res.json({ plans: plans.map((plan) => ({
    id: plan._id, status: plan.status, terms: plan.terms, plannedCourses: plan.entries.length,
    student: plan.student ? { id: plan.student._id, fullName: plan.student.fullName, email: plan.student.email, studentId: plan.student.studentId } : null,
    lastReview: plan.reviews?.at(-1) ? { decision: plan.reviews.at(-1).decision, note: plan.reviews.at(-1).note } : null,
    updatedAt: plan.updatedAt,
  })) });
}

// #103, #106 - One of my plans, with what is still missing
export async function getGraduationPlan(req, res) {
  const plan = await findOwnPlan(req.params.id, req.user._id);
  const student = await User.findById(plan.student).select(STUDENT_FIELDS);
  if (!student) return res.status(409).json({ error: 'The plan\'s student no longer exists' });
  res.json(serializePlan(plan, student, await loadPlanningContext(student, plan.terms)));
}

// #104 - Replace the courses of my draft. A submitted plan cannot be updated.
export async function updateGraduationPlan(req, res) {
  const { error, value } = updateSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  const plan = await findOwnPlan(req.params.id, req.user._id);
  if (plan.status !== 'DRAFT') return res.status(409).json({ error: 'Only a draft plan can be updated' });
  const student = await findAssignedStudent(plan.student, req.user._id);
  const context = await loadPlanningContext(student, plan.terms);
  const entries = toEntries(value.entries);
  const evaluation = evaluate(context, entries);
  if (evaluation.problems.length) return rejectProblems(res, evaluation);

  // Matching DRAFT makes an update fail if the plan was submitted meanwhile
  const updated = await GraduationPlan.findOneAndUpdate({ _id: plan._id, advisor: req.user._id, status: 'DRAFT' },
    { $set: { entries } }, { returnDocument: 'after', runValidators: true });
  if (!updated) return res.status(409).json({ error: 'Only a draft plan can be updated' });
  res.json(serializePlan(updated, student, context, evaluation));
}

// #105 - Delete my draft. A submitted plan cannot be deleted.
export async function deleteGraduationPlan(req, res) {
  const plan = await findOwnPlan(req.params.id, req.user._id);
  if (plan.status !== 'DRAFT') return res.status(409).json({ error: 'Only a draft plan can be deleted' });
  const result = await GraduationPlan.deleteOne({ _id: plan._id, advisor: req.user._id, status: 'DRAFT' });
  if (!result.deletedCount) return res.status(409).json({ error: 'Only a draft plan can be deleted' });
  res.status(204).end();
}
