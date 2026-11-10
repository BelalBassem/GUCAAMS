import Joi from 'joi';
import mongoose from 'mongoose';
import User, { ADVISING_REASONS, PENDING_REQUEST_TYPES, closedAdvisorHistory } from '../models/userModel.js';
import Major from '../models/majorModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import { getWorkflowState } from './userController.js';
import { readAdvisingCourseEvidence } from './studentStandingService.js';
import { ACADEMIC_STANDINGS, normalizeAcademicStanding } from '../config/studentGpa.js';
import { notifyUser } from '../config/notifications.js';

const assignAdvisorSchema = Joi.object({
  advisorId: Joi.string().hex().length(24).required(),
});

// Labels use the requirements' wording (#59 for reasons; #40, #64, #83 and #108 for requests)
const ADVISING_REASON_LABELS = {
  PROBATION: 'Probation',
  FAILED_COURSES: 'Three or more overdue unpassed courses',
  SPRING_INTAKE: 'Spring intake',
  PREREQUISITE_BLOCKED: 'Overdue prerequisite blocks progression',
  ADVANCED_COURSES: 'Courses taken ahead of the curriculum',
  UNATTENDED_COURSES: 'Unattended courses',
  UNDECLARED_MAJOR: 'Undeclared CS or DMET major',
  TRANSFER: 'Transfer from another major or university',
};
const PENDING_REQUEST_TYPE_LABELS = {
  SLOT_CHANGE: 'Slot-change request',
  MANDATORY_COURSE_REMOVAL: 'Mandatory-course removal request',
  EXTRA_HOURS: 'Extra-hours request',
  EXIT_EXAM: 'Exit-exam request',
  NONE: 'No pending requests',
};

function oneOf(name, values) {
  return Joi.string().trim().allow('').valid(...values)
    .messages({ 'any.only': `${name} must be one of: ${values.join(', ')}`, 'string.base': `${name} must be a single value` });
}

// An empty value means the filter is cleared. Other query parameters are ignored, as before #51.
const listQuerySchema = Joi.object({
  search: Joi.string().trim().allow('').max(100),
  // #52 filters
  advisorId: Joi.string().trim().allow('').pattern(/^([0-9a-fA-F]{24}|me|none)$/)
    .messages({ 'string.pattern.base': 'advisorId must be a valid id, "me" or "none"' }),
  majorId: Joi.string().trim().allow('').hex().length(24)
    .messages({ 'string.hex': 'majorId must be a valid id', 'string.length': 'majorId must be a valid id' }),
  advisingReason: oneOf('advisingReason', [...ADVISING_REASONS, 'NO_CURRENT_REASON']),
  academicStanding: Joi.string().trim().allow('').max(100)
    .custom((value, helpers) => normalizeAcademicStanding(value) ?? helpers.error('any.invalid'))
    .messages({ 'any.invalid': 'academicStanding must be Good Standing or Probation', 'string.base': 'academicStanding must be a single value' }),
  // The calculated workflow status (#6), as shown in the list: its label ("No Schedule Yet") or code (NO_SCHEDULE_YET)
  scheduleStatus: Joi.string().trim().allow('').max(100).pattern(/^[A-Za-z_ ]+$/)
    .messages({ 'string.pattern.base': 'scheduleStatus must be a workflow status, e.g. "No Schedule Yet"', 'string.base': 'scheduleStatus must be a single value' }),
  pendingRequestType: oneOf('pendingRequestType', PENDING_REQUEST_TYPES),
}).unknown(true);

// "No Schedule Yet" and NO_SCHEDULE_YET both become NO_SCHEDULE_YET
function toStatusCode(text) {
  return text.trim().toUpperCase().replace(/\s+/g, '_');
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function serializePerson(user) {
  return user ? { id: user._id, fullName: user.fullName, email: user.email } : null;
}

// #14 - Assign or reassign an advisor to an advising student. The previous assignment is closed in
// advisorHistory; nothing else on the student (schedule, requests, plans) is touched.
export async function assignAdvisor(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid student ID' });
  }
  const { error, value } = assignAdvisorSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const student = await User.findById(req.params.id).select('fullName email role studentId assignedAdvisor');
    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (student.role !== 'advising_student') {
      return res.status(400).json({ error: 'Only advising students can be assigned an advisor' });
    }

    const advisor = await User.findById(value.advisorId);
    if (!advisor) return res.status(404).json({ error: 'Advisor not found' });
    // A staff member must first be added to the advising system (#11) to become an advisor
    if (advisor.role === 'staff') {
      return res.status(409).json({ error: 'This staff member is not in the advising system' });
    }
    if (advisor.role !== 'advisor') {
      return res.status(400).json({ error: 'The selected user is not an advisor' });
    }
    if (!advisor.isActive) {
      return res.status(409).json({ error: 'This advisor account is deactivated' });
    }

    const previousAdvisorId = student.assignedAdvisor ?? null;
    if (previousAdvisorId?.equals(advisor._id)) {
      return res.status(409).json({ error: 'The student is already assigned to this advisor' });
    }

    // Matching the advisor read above makes a concurrent reassignment fail instead of being overwritten
    const now = new Date();
    const result = await User.collection.updateOne(
      { _id: student._id, role: 'advising_student', assignedAdvisor: previousAdvisorId },
      [
        {
          $set: {
            advisorHistory: {
              $concatArrays: [
                closedAdvisorHistory(now, req.user._id, 'reassigned'),
                [{ advisor: advisor._id, assignedAt: now, assignedBy: req.user._id, endedAt: null }],
              ],
            },
            assignedAdvisor: advisor._id,
            updatedAt: now,
          },
        },
      ]
    );
    if (result.matchedCount === 0) {
      return res.status(409).json({ error: "The student's advisor was changed by another request, please try again" });
    }

    // #119 - Tell the new advisor about the assignment. Only the new advisor is notified.
    const studentLabel = student.studentId ? `${student.fullName} (${student.studentId})` : student.fullName;
    await notifyUser({
      recipient: advisor._id,
      type: 'ADVISING_STUDENT_ASSIGNED',
      title: 'New advising student assigned',
      message: `${req.user.fullName} assigned you ${studentLabel}.`,
      link: `/students/${student._id}`,
    });

    const previousAdvisor = previousAdvisorId
      ? await User.findById(previousAdvisorId).select('fullName email')
      : null;
    return res.json({
      student: {
        id: student._id,
        fullName: student.fullName,
        email: student.email,
        studentId: student.studentId ?? null,
        assignedAdvisor: serializePerson(advisor),
      },
      previousAdvisor: serializePerson(previousAdvisor),
    });
  } catch (assignError) {
    return next(assignError);
  }
}

// Remove the advisor assignment from one student, retaining an audit entry.
// advisorId is the advisor confirmed by the caller, not an instruction to remove
// whichever advisor happens to be assigned when the request arrives.
export async function unassignAdvisor(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid student ID' });
  }
  const { error, value } = assignAdvisorSchema.validate(req.body ?? {});
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const student = await User.findById(req.params.id)
      .select('fullName email role studentId assignedAdvisor advisorHistory');
    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (student.role !== 'advising_student') {
      return res.status(400).json({ error: 'Only advising students can have an assigned advisor removed' });
    }

    const respond = (previousAdvisor, removed) => res.json({
      student: { id: student._id, fullName: student.fullName, email: student.email,
        studentId: student.studentId ?? null, assignedAdvisor: null },
      previousAdvisor: serializePerson(previousAdvisor), removed,
    });
    const previousAdvisorId = student.assignedAdvisor;
    if (!previousAdvisorId) return respond(null, false);
    if (String(previousAdvisorId) !== value.advisorId.toLowerCase()) {
      return res.status(409).json({ error: "The student's advisor has changed. Refresh the student details before removing the assignment." });
    }
    const previousAdvisor = await User.findById(previousAdvisorId).select('fullName email');
    const now = new Date();
    const closedHistory = closedAdvisorHistory(now, req.user._id, 'unassigned');
    const hasOpenEntry = (student.advisorHistory ?? []).some((entry) =>
      !entry.endedAt && String(entry.advisor) === String(previousAdvisorId));
    const advisorHistory = hasOpenEntry ? closedHistory : {
      $concatArrays: [closedHistory, [{ advisor: previousAdvisorId,
        endedAt: now, endedBy: req.user._id, endReason: 'unassigned' }]],
    };
    // History and assignment change together in one atomic document update.
    const result = await User.collection.updateOne(
      { _id: student._id, role: 'advising_student', assignedAdvisor: previousAdvisorId },
      [{ $set: { advisorHistory, updatedAt: now } }, { $unset: 'assignedAdvisor' }]
    );
    if (result.matchedCount === 0) {
      return res.status(409).json({ error: "The student's advisor was changed by another request. Refresh the student details before removing the assignment." });
    }
    return respond(previousAdvisor, true);
  } catch (unassignError) {
    return next(unassignError);
  }
}

// #50 - View a list of all advising students, including students assigned to other advisors
// #51 - ?search= matches part of the student ID, full name or GUC email, ignoring case
// #52 - ?advisorId= (id, "me" or "none"), majorId, advisingReason, academicStanding, scheduleStatus and pendingRequestType.
// All given filters and the search must match. scheduleStatus matches the calculated status shown in the
// list (#6's getWorkflowState), so the filter and the status column always agree.
export async function listAdvisingStudents(req, res, next) {
  const { error, value } = listQuerySchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });

  const conditions = [{ role: 'advising_student' }];
  if (value.search) {
    const pattern = new RegExp(escapeRegex(value.search), 'i');
    conditions.push({ $or: [{ studentId: pattern }, { fullName: pattern }, { email: pattern }] });
  }
  if (value.advisorId === 'me') conditions.push({ assignedAdvisor: req.user._id });
  else if (value.advisorId === 'none') conditions.push({ assignedAdvisor: null });
  else if (value.advisorId) conditions.push({ assignedAdvisor: value.advisorId });
  if (value.majorId) conditions.push({ major: value.majorId });
  if (value.academicStanding) conditions.push({ academicStanding: value.academicStanding });
  // Array fields match when they contain the value
  if (value.advisingReason === 'NO_CURRENT_REASON') conditions.push({ $or: [{ advisingReasons: { $size: 0 } }, { advisingReasons: { $exists: false } }] });
  else if (value.advisingReason) conditions.push({ advisingReasons: value.advisingReason });
  if (value.pendingRequestType) conditions.push({ pendingRequestTypes: value.pendingRequestType });

  try {
    const students = await findAdvisingStudents({ $and: conditions });
    // The status is calculated, not stored, so it is filtered after it is worked out
    const status = value.scheduleStatus ? toStatusCode(value.scheduleStatus) : null;
    return res.json({ students: status ? students.filter((student) => student.workflowStatus === status) : students });
  } catch (listError) {
    return next(listError);
  }
}

// #53 - Open one advising student's advising details from the displayed results. Any advising-system
// advisor may open any advising student, including students of other advisors and unassigned students.
// Academic history, transcripts, schedules, preferences and mandatory courses come from their own requirements.
export async function getAdvisingStudent(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid student ID' });
  }

  try {
    const [student] = await findAdvisingStudents({ _id: req.params.id, role: 'advising_student' });
    // Users with any other role are reported the same way, so their data is never exposed
    if (!student) return res.status(404).json({ error: 'Advising student not found' });
    const advisingEvidence = await readAdvisingCourseEvidence(student);
    return res.json({ student: { ...student, advisingEvidence, studentType: 'ADVISING' } });
  } catch (error) {
    return next(error);
  }
}

// Shared by the list (#50-#52) and the details (#53), so both always show the same values
async function findAdvisingStudents(filter) {
  const students = await User.find(filter)
    .select('fullName email role isActive studentId major currentSemester academicStanding gpa advisingEvidence standingConfigurationIssues classificationHistory scheduleStatus assignedAdvisor advisingReasons pendingRequestTypes updatedAt')
    .populate('major', 'name')
    .populate('assignedAdvisor', 'fullName email')
    .sort({ fullName: 1 });

  // Same schedule lookup as #6, so the shared workflow state is calculated from the same input
  const schedules = await StudentSchedule.find({
    student: { $in: students.map((student) => student._id) },
  })
    .select('student updatedAt')
    .sort({ updatedAt: -1 });
  const scheduleByStudent = new Map();
  for (const schedule of schedules) {
    const key = String(schedule.student);
    if (!scheduleByStudent.has(key)) scheduleByStudent.set(key, schedule);
  }

  return students.map((student) => {
    const { workflowStatus, workflowStatusLabel, blockingStep } = getWorkflowState(student, scheduleByStudent.get(String(student._id)));
    return {
      id: student._id,
      fullName: student.fullName,
      email: student.email,
      studentId: student.studentId ?? null,
      major: student.major?.name ?? null,
      majorId: student.major?._id ?? null,
      currentSemester: student.currentSemester ?? null,
      academicStanding: student.academicStanding ?? null,
      gpa: student.gpa ?? null,
      advisingEvidence: student.advisingEvidence ?? [],
      classificationHistory: student.classificationHistory ?? [],
      standingConfigurationIssues: student.standingConfigurationIssues ?? [],
      accountStatus: student.isActive ? 'ACTIVE' : 'INACTIVE',
      // The separate advising-stage field, kept as it is; the status column and the #52 filter use workflowStatus
      scheduleStatus: student.scheduleStatus ?? null,
      assignedAdvisor: serializePerson(student.assignedAdvisor),
      advisingReasons: student.advisingReasons ?? [],
      pendingRequestTypes: student.pendingRequestTypes ?? [],
      workflowStatus,
      workflowStatusLabel,
      blockingStep,
      updatedAt: student.updatedAt,
    };
  });
}

// #52 - The values the filters accept, so the page shows real advisors and majors instead of fixed lists
export async function getFilterOptions(req, res, next) {
  try {
    const [advisors, majors, students] = await Promise.all([
      User.find({ role: 'advisor' }).select('fullName email').sort({ fullName: 1 }),
      Major.find().select('name').sort({ name: 1 }),
      findAdvisingStudents({ role: 'advising_student' }),
    ]);
    return res.json({
      advisors: advisors.map(serializePerson),
      majors: majors.map((major) => ({ id: major._id, name: major.name })),
      advisingReasons: ADVISING_REASONS.map((value) => ({ value, label: ADVISING_REASON_LABELS[value] })),
      academicStandings: Object.entries(ACADEMIC_STANDINGS).map(([value, label]) => ({ value, label })),
      // The calculated statuses advising students currently have, as shown in the list
      scheduleStatuses: [...new Set(students.map((student) => student.workflowStatusLabel).filter(Boolean))].sort(),
      pendingRequestTypes: PENDING_REQUEST_TYPES.map((value) => ({ value, label: PENDING_REQUEST_TYPE_LABELS[value] })),
    });
  } catch (error) {
    return next(error);
  }
}

// #15 - View the name and GUC email of my assigned advisor (null when none is assigned)
export async function getMyAdvisor(req, res, next) {
  try {
    await req.user.populate('assignedAdvisor', 'fullName email');
    const advisor = req.user.assignedAdvisor;
    return res.json({ advisor: advisor ? { fullName: advisor.fullName, email: advisor.email } : null });
  } catch (error) {
    return next(error);
  }
}
