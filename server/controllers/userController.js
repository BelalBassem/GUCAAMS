import User, { STUDENT_ROLES } from '../models/userModel.js';
import Major from '../models/majorModel.js';
import Schedule from '../models/scheduleModel.js';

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

    // Only advising students have an assigned Advisor
    if (user.role === 'advising_student') {
      await user.populate('assignedAdvisor', 'fullName email');
      profile.assignedAdvisor = user.assignedAdvisor
        ? { fullName: user.assignedAdvisor.fullName, email: user.assignedAdvisor.email }
        : null;
    }

    profile.scheduleStatus = user.scheduleStatus ?? null;
  }

  res.json(profile);
}

// Workflow status is calculated from completed workflow actions, never stored (#6).
// Only #30 schedule assignment exists so far; later workflows (swaps, advising drafts) add their cases here.
// A normal student without a schedule has no status in the requirement, so it stays null.
function getWorkflowState(student, schedule) {
  if (student.role === 'advising_student') {
    return { workflowStatus: 'NOT_STARTED', blockingStep: null, updatedAt: student.updatedAt };
  }
  if (schedule) {
    return { workflowStatus: 'SCHEDULE_ASSIGNED', blockingStep: null, updatedAt: schedule.updatedAt };
  }
  return { workflowStatus: null, blockingStep: null, updatedAt: student.updatedAt };
}

const MAX_SEARCH_LENGTH = 100;

// Makes user input match literally inside a regex (e.g. "." or "(" are not treated as patterns)
function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// #6 - List all students and their current scheduling workflow status (Coordinator / Administrator)
// #7 - Optional ?q= searches by student ID, full name or GUC email (case-insensitive, partial match)
export async function listStudents(req, res) {
  const { q } = req.query;
  if (q !== undefined && typeof q !== 'string') {
    return res.status(400).json({ error: 'Search term must be a single value' });
  }
  const search = (q ?? '').trim();
  if (search.length > MAX_SEARCH_LENGTH) {
    return res.status(400).json({ error: `Search term must be at most ${MAX_SEARCH_LENGTH} characters` });
  }

  const filter = { role: { $in: STUDENT_ROLES } };
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ studentId: pattern }, { fullName: pattern }, { email: pattern }];
  }

  const students = await User.find(filter)
    .select('fullName email role isActive studentId major currentSemester academicStanding assignedAdvisor updatedAt')
    .populate('major', 'name')
    .populate('assignedAdvisor', 'fullName email')
    .sort({ fullName: 1 })
    .lean();

  // Latest non-archived schedule per student, newest first so the first one seen wins
  const schedules = await Schedule.find({
    student: { $in: students.map((student) => student._id) },
    status: { $in: ['active', 'processed'] },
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
    // Only advising students have an assigned Advisor
    assignedAdvisor:
      student.role === 'advising_student' && student.assignedAdvisor
        ? { id: student.assignedAdvisor._id, fullName: student.assignedAdvisor.fullName, email: student.assignedAdvisor.email }
        : null,
    accountStatus: student.isActive ? 'ACTIVE' : 'INACTIVE',
    ...getWorkflowState(student, scheduleByStudent.get(String(student._id))),
  }));

  res.json(rows);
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
    .select('fullName email role isActive studentId major currentSemester academicStanding assignedAdvisor advisorHistory createdAt updatedAt')
    .populate('major', 'name')
    .populate('assignedAdvisor', 'fullName email')
    .populate('advisorHistory.advisor advisorHistory.assignedBy advisorHistory.endedBy', 'fullName email')
    .lean();
  if (!student) {
    return res.status(404).json({ error: 'Student not found' });
  }

  // Latest non-archived schedule (same rule as the #6 list)
  const schedule = await Schedule.findOne({ student: student._id, status: { $in: ['active', 'processed'] } })
    .select('term studyGroupNumber semester status assignedBy createdAt updatedAt')
    .populate('term', 'name')
    .populate('assignedBy', 'fullName email')
    .sort({ updatedAt: -1 })
    .lean();

  const isAdvising = student.role === 'advising_student';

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
          term: schedule.term ? { id: schedule.term._id, name: schedule.term.name } : null,
          semester: schedule.semester,
          studyGroupNumber: schedule.studyGroupNumber,
          status: schedule.status,
          assignedBy: personSummary(schedule.assignedBy),
          assignedAt: schedule.createdAt,
          updatedAt: schedule.updatedAt,
        }
      : null,
    createdAt: student.createdAt,
  });
}
