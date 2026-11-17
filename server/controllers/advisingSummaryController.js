import mongoose from 'mongoose';
import AcademicRecord from '../models/academicRecordModel.js';
import Course from '../models/courseModel.js';
import User from '../models/userModel.js';
import { creditSummary } from '../config/advisingEligibility.js';
import { bachelorEligibility } from '../config/bachelorEligibility.js';
import { readExtraFunding } from '../config/extraHours.js';
import { academicStandingForGpa, ACADEMIC_STANDINGS } from '../config/studentGpa.js';
import { normalizeDraft } from './advisingScheduleService.js';
import { readWorkflowStates, workflowResponse } from './workflowStatusService.js';

export async function getAdvisingSummary(req, res) {
  const { studentId } = req.params;
  if (!mongoose.isObjectIdOrHexString(studentId)) return res.status(400).json({ error: 'Invalid student ID' });
  const student = await User.findById(studentId)
    .select('role isActive major currentSemester gpa advisingReasons updatedAt').lean();
  if (!student) return res.status(404).json({ error: 'Student not found' });
  if (student.role !== 'advising_student') return res.status(400).json({ error: 'The account is not an advising student' });

  const [workflow, courses, records] = await Promise.all([
    readWorkflowStates([student]),
    student.major ? Course.find({ majors: student.major }).select('code isArchived courseType recommendedSemesters').lean() : [],
    AcademicRecord.find({ student: student._id, status: 'completed' }).select('course status grade').lean(),
  ]);
  const saved = workflow.records.get(String(student._id)).draft;
  const draft = saved ? normalizeDraft(saved) : null;
  const semester = draft?.semesterNumber ?? student.currentSemester;
  const funding = draft ? await readExtraFunding({ draft }) : undefined;
  const { standard, base, extra, allowed, approvedExtra, unpaidExtra } = creditSummary({ ...draft, semesterNumber: semester }, student, [], funding);
  const state = workflowResponse(workflow.states.get(String(student._id)));
  return res.json({
    advisingReasons: student.advisingReasons ?? [],
    allowance: { semester: semester ?? null, base: standard, standard, probationAllowance: base, extra, approvedExtra, unpaidExtra, allowed,
      probation: academicStandingForGpa(student.gpa) === ACADEMIC_STANDINGS.PROBATION },
    ...state,
    scheduleStatus: state.workflowStatus,
    bachelorEligibility: bachelorEligibility(courses, records, student.major),
  });
}
