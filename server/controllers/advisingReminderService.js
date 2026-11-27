import AcademicTerm from '../models/termModel.js';
import User from '../models/userModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import { notifyUser } from '../config/notifications.js';

const DAY = 24 * 60 * 60 * 1000;
const MAX_NAMES = 10;
const idOf = (value) => String(value?._id ?? value);

// Which reminder is due now: 1 within the last day, 3 within the last three days, otherwise none.
export function dueReminder(advisingEnd, now) {
  const left = new Date(advisingEnd).getTime() - now.getTime();
  if (!Number.isFinite(left) || left <= 0) return null;
  if (left <= DAY) return 1;
  if (left <= 3 * DAY) return 3;
  return null;
}

const deadlineText = (date) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
}).format(new Date(date));
const who = (student) => (student.studentId ? `${student.fullName} (${student.studentId})` : student.fullName);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
function nameList(students) {
  const shown = students.slice(0, MAX_NAMES).map(who).join(', ');
  return students.length > MAX_NAMES ? `${shown} and ${students.length - MAX_NAMES} more` : shown;
}

function advisorReminder(students) {
  students.sort((a, b) => String(a.studentId ?? '').localeCompare(String(b.studentId ?? '')));
  const opening = students.length === 1
    ? "1 of your advising students' schedules is"
    : `${students.length} of your advising students' schedules are`;
  return { message: `${opening} not processed yet: ${nameList(students)}.`, link: '/advising-students' };
}

async function coordinatorReminder(students) {
  const advisorIds = [...new Set(students.filter((student) => student.assignedAdvisor)
    .map((student) => idOf(student.assignedAdvisor)))];
  const advisors = advisorIds.length
    ? await User.find({ _id: { $in: advisorIds }, role: 'advisor', isActive: { $ne: false } }).select('fullName').lean()
    : [];
  const names = new Map(advisors.map((advisor) => [idOf(advisor), advisor.fullName]));
  const counts = new Map();
  for (const student of students) {
    const advisorId = idOf(student.assignedAdvisor);
    const key = names.has(advisorId) ? advisorId : null;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const groups = [...counts].map(([advisorId, count]) => [names.get(advisorId) ?? null, count])
    .sort((a, b) => (a[0] === null) - (b[0] === null) || b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => `${name ?? 'no active advisor'}: ${count}`);
  const opening = `${plural(students.length, 'advising schedule')} ${students.length === 1 ? 'is' : 'are'}`;
  return { message: `${opening} not processed yet (${groups.join(', ')}).`, link: '/students' };
}

// #121: one new in-app notification per eligible sign-in.
export async function notifyAdvisingDeadlineOnLogin(user) {
  const isAdvisor = user.role === 'advisor';
  if (process.env.ADVISING_REMINDERS_ENABLED === 'false' || (!isAdvisor && user.role !== 'coordinator')) return;

  try {
    const term = await AcademicTerm.findOne({ isActive: true }).select('advisingEnd').lean();
    const daysBefore = term ? dueReminder(term.advisingEnd, new Date()) : null;
    if (!daysBefore) return;

    const studentFilter = { role: 'advising_student', isActive: { $ne: false } };
    if (isAdvisor) studentFilter.assignedAdvisor = user._id;
    const students = await User.find(studentFilter).select('fullName studentId assignedAdvisor').lean();
    if (!students.length) return;

    const drafts = await DraftSchedule.find({
      academicTerm: term._id,
      student: { $in: students.map((student) => student._id) },
      status: 'PROCESSED',
    }).select('student').lean();
    const processed = new Set(drafts.map((draft) => idOf(draft.student)));
    const openStudents = students.filter((student) => !processed.has(idOf(student)));
    if (!openStudents.length) return;

    const { message, link } = isAdvisor ? advisorReminder(openStudents) : await coordinatorReminder(openStudents);
    await notifyUser({
      recipient: user._id,
      type: 'ADVISING_DEADLINE_REMINDER',
      title: `Advising deadline in ${plural(daysBefore, 'day')}`,
      message: `${message} The advising deadline is ${deadlineText(term.advisingEnd)}.`,
      link,
    });
  } catch (error) {
    console.error('Advising deadline reminder check failed:', error.message);
  }
}
