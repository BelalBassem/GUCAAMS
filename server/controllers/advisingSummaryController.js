import mongoose from 'mongoose';
import AcademicRecord from '../models/academicRecordModel.js';
import AcademicTerm from '../models/termModel.js';
import Course from '../models/courseModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import User from '../models/userModel.js';
import { creditSummary } from '../config/advisingEligibility.js';
import { bachelorEligibility } from '../config/bachelorEligibility.js';
import { readExtraFunding } from '../config/extraHours.js';
import { academicStandingForGpa, ACADEMIC_STANDINGS } from '../config/studentGpa.js';
import { normalizeDraft, processingBlockers, PROCESSED } from './advisingScheduleService.js';

async function readScheduleStatus(draft) {
  if (!draft) return 'NOT_STARTED';
  if (draft.status === PROCESSED) return PROCESSED;
  const blockers = new Set((await processingBlockers(draft)).map(({ code }) => code));
  if (blockers.has('SLOT_CHANGE_PENDING')) return 'CHANGE_REQUEST_PENDING';
  if (blockers.has('MANDATORY_REMOVAL_PENDING') || blockers.has('EXTRA_HOURS_PENDING')) return 'PENDING_APPROVAL';
  if (blockers.has('EXTRA_HOURS_PAYMENT_PENDING')) return 'AWAITING_PAYMENT_CHOICE';
  return draft.status;
}

export async function getAdvisingSummary(req, res) {
  const { studentId } = req.params;
  if (!mongoose.isObjectIdOrHexString(studentId)) return res.status(400).json({ error: 'Invalid student ID' });
  const student = await User.findById(studentId)
    .select('role major currentSemester gpa advisingReasons').lean();
  if (!student) return res.status(404).json({ error: 'Student not found' });
  if (student.role !== 'advising_student') return res.status(400).json({ error: 'The account is not an advising student' });

  const [term, courses, records] = await Promise.all([
    AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).select('_id').lean(),
    student.major ? Course.find({ majors: student.major }).select('code isArchived courseType recommendedSemesters').lean() : [],
    AcademicRecord.find({ student: student._id, status: 'completed' }).select('course status grade').lean(),
  ]);
  const saved = term && await DraftSchedule.findOne({ student: student._id, academicTerm: term._id }).lean();
  const draft = saved ? normalizeDraft(saved) : null;
  const semester = draft?.semesterNumber ?? student.currentSemester;
  const [scheduleStatus, funding] = await Promise.all([
    readScheduleStatus(draft),
    draft ? readExtraFunding({ draft }) : undefined,
  ]);
  const { standard, allowed } = creditSummary({ semesterNumber: semester }, student, [], funding);
  return res.json({
    advisingReasons: student.advisingReasons ?? [],
    allowance: { semester: semester ?? null, base: standard, allowed,
      probation: academicStandingForGpa(student.gpa) === ACADEMIC_STANDINGS.PROBATION },
    scheduleStatus,
    bachelorEligibility: bachelorEligibility(courses, records, student.major),
  });
}
