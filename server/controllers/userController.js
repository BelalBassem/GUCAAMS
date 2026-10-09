import User, { STUDENT_ROLES } from '../models/userModel.js';
import Major from '../models/majorModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import { endAdvising } from './advisorController.js';
import Joi from 'joi';
import { withAcademicRecordTransaction, lockStudentForAcademicRecords } from './academicRecordWriteService.js';
import { recalculateLockedStudentStanding, readAdvisingCourseEvidence } from './studentStandingService.js';
import { normalizeAcademicStanding } from '../config/studentGpa.js';

// #4 - View my own profile (the user comes from the token, so no one can view another user's profile)
export async function getMyProfile(req, res) {
  const user = req.user;

  const profile = {
    id: user._id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
  };

  if (STUDENT_ROLES.includes(user.role)) {
    const majorId = user.major ? String(user.major) : null;
    const major = user.major ? await Major.findById(user.major).select('_id name') : null;
    profile.studentId = user.studentId ?? null;
    profile.studentType = user.role === 'advising_student' ? 'Advising Student' : 'Normal Student';
    profile.major = major?.name ?? null;
    profile.majorId = majorId;
    profile.currentSemester = user.currentSemester ?? null;
    profile.academicStanding = user.academicStanding ?? null;
    profile.gpa = user.gpa ?? null;
    profile.advisingReasons = user.advisingReasons ?? [];
    profile.advisingEvidence = user.advisingEvidence ?? [];
    profile.standingConfigurationIssues = user.standingConfigurationIssues ?? [];

    // Only advising students have an assigned Advisor
    if (user.role === 'advising_student') {
      await user.populate('assignedAdvisor', 'fullName email');
      profile.assignedAdvisor = user.assignedAdvisor
        ? { fullName: user.assignedAdvisor.fullName, email: user.assignedAdvisor.email }
        : null;
    }

    // Calculated the same way as the #6 student list, so both always show the same status
    const schedule = await StudentSchedule.findOne({ student: user._id })
      .select('updatedAt')
      .sort({ updatedAt: -1 })
      .lean();
    const { workflowStatus, workflowStatusLabel, blockingStep } = getWorkflowState(user, schedule);
    profile.workflowStatus = workflowStatus;
    profile.workflowStatusLabel = workflowStatusLabel;
    profile.blockingStep = blockingStep;
  }

  res.json(profile);
}

// Workflow status is calculated from completed workflow actions, never stored (#6).
// StudentSchedule is the assignment source of truth. Later workflows (swaps,
// advising drafts) can add their states here without stale User.scheduleStatus values.
export function getWorkflowState(student, schedule) {
  if (schedule) {
    return {
      workflowStatus: 'SCHEDULE_ASSIGNED',
      workflowStatusLabel: 'Schedule Assigned',
      blockingStep: null,
      updatedAt: schedule.updatedAt,
    };
  }
  return {
    workflowStatus: 'NO_SCHEDULE_YET',
    workflowStatusLabel: 'No Schedule Yet',
    blockingStep: null,
    updatedAt: student.updatedAt,
  };
}

// All workflow statuses listed in the requirement (normal-student and advising-student), used to validate #8 filters
const WORKFLOW_STATUSES = [
  'SCHEDULE_ASSIGNED', 'NO_SCHEDULE_YET', 'SWAP_REQUEST_OPEN', 'SWAP_COMPLETED', 'SWAP_WITHDRAWN', 'SWAP_EXPIRED',
  'NOT_STARTED', 'DRAFT', 'READY_FOR_STUDENT_REVIEW', 'CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL',
  'AWAITING_PAYMENT_CHOICE', 'DEFERRED_TO_NEXT_INSTALLMENT', 'READY_TO_PROCESS', 'PROCESSED', 'REOPENED',
];
const STUDENT_TYPE_ROLES = { NORMAL: 'normal_student', ADVISING: 'advising_student' };
// Filter value meaning "not assigned / no status / no blocking step"
const NONE = 'none';
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const MAX_SEARCH_LENGTH = 100;

// Makes user input match literally inside a regex (e.g. "." or "(" are not treated as patterns)
function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// #8 - Turns the filter query parameters into database conditions plus filters on calculated fields.
// Workflow status and blocking step are calculated (not stored), so they are applied after calculation.
// Returns { error } for an invalid value.
function parseStudentFilters(query) {
  const conditions = [];
  const calculated = {};

  for (const key of ['studentType', 'advisorId', 'majorId', 'currentSemester', 'academicStanding', 'workflowStatus', 'blockingStep', 'accountStatus']) {
    const raw = query[key];
    if (raw === undefined) continue;
    if (typeof raw !== 'string') return { error: `${key} must be a single value` };
    const value = raw.trim();
    if (!value) continue;
    if (value.length > MAX_SEARCH_LENGTH) return { error: `${key} must be at most ${MAX_SEARCH_LENGTH} characters` };

    switch (key) {
      case 'studentType': {
        const role = STUDENT_TYPE_ROLES[value.toUpperCase()];
        if (!role) return { error: 'studentType must be NORMAL or ADVISING' };
        conditions.push({ role });
        break;
      }
      case 'advisorId':
        // Only advising students have an advisor; "none" means advising students without one
        if (value.toLowerCase() === NONE) conditions.push({ role: 'advising_student', assignedAdvisor: null });
        else if (OBJECT_ID.test(value)) conditions.push({ role: 'advising_student', assignedAdvisor: value });
        else return { error: 'advisorId must be a valid id or "none"' };
        break;
      case 'majorId':
        if (!OBJECT_ID.test(value)) return { error: 'majorId must be a valid id' };
        conditions.push({ major: value });
        break;
      case 'currentSemester': {
        const semester = Number(value);
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(semester) || semester < 1) {
          return { error: 'currentSemester must be a positive whole number' };
        }
        conditions.push({ currentSemester: semester });
        break;
      }
      case 'academicStanding': {
        const standing = normalizeAcademicStanding(value);
        if (!standing) return { error: 'academicStanding must be Good Standing or Probation' };
        conditions.push({ academicStanding: standing });
        break;
      }
      case 'workflowStatus': {
        const status = value.toUpperCase().replace(/\s+/g, '_');
        if (value.toLowerCase() === NONE) calculated.workflowStatus = 'NO_SCHEDULE_YET';
        else if (WORKFLOW_STATUSES.includes(status)) calculated.workflowStatus = status;
        else return { error: `workflowStatus must be "none" or one of: ${WORKFLOW_STATUSES.join(', ')}` };
        break;
      }
      case 'blockingStep':
        calculated.blockingStep = value.toLowerCase() === NONE ? null : value;
        break;
      case 'accountStatus': {
        const status = value.toUpperCase();
        if (status === 'ACTIVE') conditions.push({ isActive: true });
        else if (status === 'INACTIVE') conditions.push({ isActive: { $ne: true } });
        else return { error: 'accountStatus must be ACTIVE or INACTIVE' };
        break;
      }
    }
  }

  return { conditions, calculated };
}

// #6 - List all students and their current scheduling workflow status (Coordinator / Administrator)
// #7 - Optional ?q= searches by student ID, full name or GUC email (case-insensitive, partial match)
// #8 - Optional filters (see parseStudentFilters); all given filters and the search must match
export async function listStudents(req, res) {
  const { q } = req.query;
  if (q !== undefined && typeof q !== 'string') {
    return res.status(400).json({ error: 'Search term must be a single value' });
  }
  const search = (q ?? '').trim();
  if (search.length > MAX_SEARCH_LENGTH) {
    return res.status(400).json({ error: `Search term must be at most ${MAX_SEARCH_LENGTH} characters` });
  }

  const { error, conditions, calculated } = parseStudentFilters(req.query);
  if (error) return res.status(400).json({ error });

  const filter = { $and: [{ role: { $in: STUDENT_ROLES } }, ...conditions] };
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$and.push({ $or: [{ studentId: pattern }, { fullName: pattern }, { email: pattern }] });
  }

  const students = await User.find(filter)
    .select('fullName email role isActive studentId major currentSemester academicStanding gpa advisingReasons advisingEvidence standingConfigurationIssues classificationHistory assignedAdvisor updatedAt')
    .populate('major', 'name')
    .populate('assignedAdvisor', 'fullName email')
    .sort({ fullName: 1 })
    .lean();

  // Latest retained assignment per student; unassignment removes the record.
  const schedules = await StudentSchedule.find({
    student: { $in: students.map((student) => student._id) },
  })
    .select('student updatedAt')
    .sort({ updatedAt: -1 })
    .lean();
  const scheduleByStudent = new Map();
  for (const schedule of schedules) {
    const key = String(schedule.student);
    if (!scheduleByStudent.has(key)) scheduleByStudent.set(key, schedule);
  }

  const rows = students.map((student) => ({
    id: student._id,
    fullName: student.fullName,
    email: student.email,
    studentId: student.studentId ?? null,
    studentType: student.role === 'advising_student' ? 'ADVISING' : 'NORMAL',
    major: student.major?.name ?? null,
    majorId: student.major?._id ?? null,
    currentSemester: student.currentSemester ?? null,
    academicStanding: student.academicStanding ?? null,
    gpa: student.gpa ?? null,
    advisingReasons: student.advisingReasons ?? [],
    advisingEvidence: student.advisingEvidence ?? [],
    standingConfigurationIssues: student.standingConfigurationIssues ?? [],
    // Only advising students have an assigned Advisor
    assignedAdvisor:
      student.role === 'advising_student' && student.assignedAdvisor
        ? { id: student.assignedAdvisor._id, fullName: student.assignedAdvisor.fullName, email: student.assignedAdvisor.email }
        : null,
    accountStatus: student.isActive ? 'ACTIVE' : 'INACTIVE',
    ...getWorkflowState(student, scheduleByStudent.get(String(student._id))),
  }));

  const filtered = rows.filter((row) =>
    Object.entries(calculated).every(([key, value]) => row[key] === value)
  );

  res.json(filtered);
}

// Shape a populated user reference as { id, fullName, email }, or null when missing (e.g. deleted)
function personSummary(user) {
  return user ? { id: user._id, fullName: user.fullName, email: user.email } : null;
}

// #9 - View one student's details (Coordinator / Administrator).
// Returns every stored student field except secrets (password, token version, reset OTP) and the
// unmaintained scheduleStatus text. Academic records, wallet and notifications stay behind their own endpoints.
export async function getStudentDetails(req, res) {
  const { id } = req.params;
  if (!/^[0-9a-fA-F]{24}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid student id' });
  }

  const student = await User.findOne({ _id: id, role: { $in: STUDENT_ROLES } })
    .select('fullName email role isActive studentId major currentSemester academicStanding gpa advisingReasons advisingEvidence standingConfigurationIssues classificationHistory assignedAdvisor advisorHistory createdAt updatedAt')
    .populate('major', 'name')
    .populate('assignedAdvisor', 'fullName email')
    .populate('advisorHistory.advisor advisorHistory.assignedBy advisorHistory.endedBy', 'fullName email')
    .lean();
  if (!student) {
    return res.status(404).json({ error: 'Student not found' });
  }

  // Latest retained generated assignment (same rule as the #6 list).
  const schedule = await StudentSchedule.findOne({ student: student._id })
    .select('academicTerm groupNumber tutorialNumber semesterNumber createdAt updatedAt')
    .populate('academicTerm', 'name')
    .sort({ updatedAt: -1 })
    .lean();

  const isAdvising = student.role === 'advising_student';
  const advisingEvidence = await readAdvisingCourseEvidence(student);

  res.json({
    id: student._id,
    fullName: student.fullName,
    email: student.email,
    studentId: student.studentId ?? null,
    studentType: isAdvising ? 'ADVISING' : 'NORMAL',
    major: student.major?.name ?? null,
    majorId: student.major?._id ?? null,
    currentSemester: student.currentSemester ?? null,
    academicStanding: student.academicStanding ?? null,
    gpa: student.gpa ?? null,
    advisingReasons: student.advisingReasons ?? [],
    advisingEvidence,
    standingConfigurationIssues: student.standingConfigurationIssues ?? [],
    // Only advising students have advisors
    assignedAdvisor: isAdvising ? personSummary(student.assignedAdvisor) : null,
    advisorHistory: isAdvising
      ? (student.advisorHistory ?? []).map((entry) => ({
          advisor: personSummary(entry.advisor),
          assignedAt: entry.assignedAt,
          assignedBy: personSummary(entry.assignedBy),
          endedAt: entry.endedAt ?? null,
          endedBy: personSummary(entry.endedBy),
          endReason: entry.endReason ?? null,
        }))
      : [],
    accountStatus: student.isActive ? 'ACTIVE' : 'INACTIVE',
    ...getWorkflowState(student, schedule),
    schedule: schedule
      ? {
          id: schedule._id,
          term: schedule.academicTerm ? { id: schedule.academicTerm._id, name: schedule.academicTerm.name } : null,
          semester: schedule.semesterNumber,
          studyGroupNumber: schedule.groupNumber,
          groupNumber: schedule.groupNumber,
          tutorialNumber: schedule.tutorialNumber,
          status: 'published',
          assignedBy: null,
          assignedAt: schedule.createdAt,
          updatedAt: schedule.updatedAt,
        }
      : null,
    createdAt: student.createdAt,
  });
}

// Administrator-only cohort corrections use the same lock and standing transaction as grades.
export async function updateStudentCohort(req, res, next) {
  const objectId = Joi.string().hex().length(24);
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid student ID' });
  const parsed = Joi.object({ studentId: Joi.string().pattern(/^\d{2}-\d{4,5}$/),
    majorId: objectId, currentSemester: Joi.number().integer().min(1) }).unknown(false).min(1).required().validate(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error.details[0].message });
  try {
    const result = await withAcademicRecordTransaction(async (session) => {
      const student = await lockStudentForAcademicRecords(req.params.id, session);
      const changes = { ...parsed.value };
      if (changes.majorId) {
        if (!await Major.exists({ _id: changes.majorId }).session(session)) throw Object.assign(new Error('Major not found'), { status: 404 });
        changes.major = changes.majorId; delete changes.majorId;
      }
      await User.updateOne({ _id: student._id }, { $set: changes }, { session, runValidators: true });
      const updated = student.toObject ? student.toObject() : student;
      return { student: await recalculateLockedStudentStanding({ ...updated, ...changes }, session, { trigger: 'COHORT_CHANGE' }) };
    });
    return res.json(result);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'Student ID is already assigned' });
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
}

// #10 - Activate or deactivate a user account (Administrator only).
// Only isActive changes; nothing is deleted, so academic, scheduling and audit history stay intact.
// Login and requireAuth already reject inactive accounts, so deactivation blocks access immediately.
export async function setAccountStatus(req, res) {
  const { id } = req.params;
  if (!/^[0-9a-fA-F]{24}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid user id' });
  }
  const { isActive } = req.body ?? {};
  if (typeof isActive !== 'boolean') {
    return res.status(400).json({ error: 'isActive must be true or false' });
  }
  // An administrator may deactivate other administrators, but never their own account
  if (!isActive && String(req.user._id) === id) {
    return res.status(400).json({ error: 'You cannot deactivate your own account' });
  }
  // A deactivated advisor leaves the advising system: back to 'staff', students unassigned (#12).
  // Reactivation does not make them an advisor again; a Coordinator must add them (#11).
  if (!isActive) await endAdvising(id, req.user._id);

  const user = await User.findByIdAndUpdate(id, { $set: { isActive } }, { new: true })
    .select('fullName email role isActive')
    .lean();
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  res.json({
    id: user._id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    accountStatus: user.isActive ? 'ACTIVE' : 'INACTIVE',
  });
}

// #10 - List every user account (all roles) so an Administrator can pick one to activate or deactivate
export async function listUsers(req, res) {
  const users = await User.find()
    .select('fullName email role studentId isActive')
    .sort({ fullName: 1 })
    .lean();

  res.json(
    users.map((user) => ({
      id: user._id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      studentId: user.studentId ?? null,
      accountStatus: user.isActive ? 'ACTIVE' : 'INACTIVE',
    }))
  );
}
