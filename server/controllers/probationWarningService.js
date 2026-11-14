import AcademicRecord from '../models/academicRecordModel.js';
import User from '../models/userModel.js';
import ProbationWarning from '../models/probationWarningModel.js';
import { calculateStudentGpa, GERMAN_GRADE_TENTHS, normalizeGermanGrade } from '../config/studentGpa.js';
import { deriveTermDetails } from '../config/termDetails.js';
import { sendMail } from '../config/mailer.js';

// #118: email a student whose cumulative GPA was on probation (>= 3.70) at the end of
// two consecutive main semesters (Winter/Spring). Called after a grade commits.
const MAIN_SEASONS = ['Winter', 'Spring'];
const idOf = (value) => String(value?._id ?? value);
const graded = (record) => record.status === 'completed' && Object.hasOwn(GERMAN_GRADE_TENTHS, normalizeGermanGrade(record.grade));
const endOf = (term) => new Date(term.termEnd).getTime();

// Pure rule, exported for tests: returns the semesters to warn about, or null.
export function probationStreak(records) {
  const terms = new Map();
  for (const record of records) {
    if (record.term && MAIN_SEASONS.includes(deriveTermDetails(record.term.name)?.season)) terms.set(idOf(record.term), record.term);
  }
  const mains = [...terms.values()].sort((a, b) => endOf(a) - endOf(b));
  // The latest semester in which every one of the student's courses has a grade.
  const latest = mains.findLastIndex((term) => records.filter((r) => idOf(r.term) === idOf(term)).every(graded));
  if (latest < 1) return null;
  const standing = (term) => calculateStudentGpa(records.filter((r) => r.term && endOf(r.term) <= endOf(term)));
  const streak = [];
  for (let index = latest; index >= 0; index -= 1) {
    const { gpa, isProbation } = standing(mains[index]);
    if (!isProbation) break;
    streak.push({ term: mains[index], gpa });
  }
  return streak.length >= 2 ? streak : null;
}

function warningText(student, [current, previous]) {
  return [
    `Dear ${student.fullName},`,
    '',
    `Your cumulative GPA was ${previous.gpa.toFixed(2)} at the end of ${previous.term.name} and ${current.gpa.toFixed(2)} at the end of ${current.term.name}.`,
    'On the German grading scale a cumulative GPA of 3.70 or higher places you on academic probation, so you have now been on probation for two consecutive semesters.',
    'If you do not leave probation by the end of next semester, you may be subject to termination from the university.',
    'Please contact your academic advisor as soon as possible to plan your next semester.',
    '',
    'ACL Advising System',
  ].join('\n');
}

// Best-effort: never throws, so a failed check or email never fails the grade that triggered it.
export async function warnIfProbationStreak(studentId) {
  try {
    const records = await AcademicRecord.find({ student: studentId })
      .select('status grade course term')
      .populate('course', 'lectureHours tutorialHours labHours')
      .populate('term', 'name termEnd')
      .lean();
    const streak = probationStreak(records);
    if (!streak) return null;
    // Once per streak: a warning for any semester in this streak means the student was already told.
    if (await ProbationWarning.exists({ student: studentId, term: { $in: streak.map((row) => row.term._id) } })) return null;
    const student = await User.findById(studentId).select('fullName email').lean();
    if (!student?.email) return null;
    const [current, previous] = streak;
    let warning;
    try {
      // Written first so two grade entries at the same moment cannot both send the email.
      warning = await ProbationWarning.create({ student: studentId, term: current.term._id, previousTerm: previous.term._id,
        gpa: current.gpa, previousGpa: previous.gpa, email: student.email });
    } catch (error) {
      if (error?.code === 11000) return null;
      throw error;
    }
    try {
      await sendMail({ to: student.email, subject: 'Academic probation warning', text: warningText(student, streak) });
    } catch (error) {
      await ProbationWarning.deleteOne({ _id: warning._id });
      throw error;
    }
    return warning;
  } catch (error) {
    console.error('Probation warning check failed', error);
    return null;
  }
}
