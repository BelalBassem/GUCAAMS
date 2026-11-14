import AcademicTerm from '../models/termModel.js';
import User from '../models/userModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import AdvisingReminder from '../models/advisingReminderModel.js';
import { notifyUser } from '../config/notifications.js';

// #121: before the advising deadline (the active term's advisingEnd), remind each advisor about their
// assigned advising students whose schedule is not Processed yet (no draft, Draft or Ready for Student
// Review), and give each coordinator a summary of all open schedules grouped by advisor.
const DAY = 24 * 60 * 60 * 1000;
const MAX_NAMES = 10;
const idOf = (value) => String(value?._id ?? value);

// Which reminder is due now: 1 within the last day, 3 within the last three days, otherwise none.
// Only the latest due reminder is sent, so a server that was off for the 3-day point does not send it late.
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

// Pure message builder, exported for tests: one message per advisor and one shared coordinator summary.
export function reminderMessages({ daysBefore, advisingEnd, openStudents, advisors }) {
  const title = `Advising deadline in ${plural(daysBefore, 'day')}`;
  const deadline = `The advising deadline is ${deadlineText(advisingEnd)}.`;
  const byAdvisor = new Map();
  for (const student of openStudents) {
    const key = student.assignedAdvisor ? idOf(student.assignedAdvisor) : null;
    if (!byAdvisor.has(key)) byAdvisor.set(key, []);
    byAdvisor.get(key).push(student);
  }
  const names = new Map(advisors.map((advisor) => [idOf(advisor), advisor.fullName]));
  const advisorMessages = advisors.filter((advisor) => byAdvisor.has(idOf(advisor))).map((advisor) => {
    const students = byAdvisor.get(idOf(advisor));
    return { recipient: advisor._id, count: students.length, title, link: '/advising-students',
      message: `${students.length === 1 ? "1 of your advising students' schedules is" : `${students.length} of your advising students' schedules are`} not processed yet: ${nameList(students)}. ${deadline}` };
  });
  // Most open schedules first; students without an active advisor are listed last.
  const groups = [...byAdvisor].map(([key, students]) => [names.get(key) ?? null, students.length])
    .sort((a, b) => (a[0] === null) - (b[0] === null) || b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => [name ?? 'no active advisor', count]);
  const summary = { count: openStudents.length, title, link: '/students',
    message: `${plural(openStudents.length, 'advising schedule')} ${openStudents.length === 1 ? 'is' : 'are'} not processed yet (${groups.map(([name, count]) => `${name}: ${count}`).join(', ')}). ${deadline}` };
  return { advisorMessages, summary };
}

// Sends one reminder, at most once per term, recipient and reminder day. Returns true when sent.
async function sendOnce(term, daysBefore, { recipient, count, title, message, link }) {
  let reminder;
  try {
    reminder = await AdvisingReminder.create({ academicTerm: term._id, recipient, daysBefore, openSchedules: count });
  } catch (error) {
    if (error?.code === 11000) return false; // Already sent, possibly by another server.
    throw error;
  }
  const sent = await notifyUser({ recipient, type: 'ADVISING_DEADLINE_REMINDER', title, message, link });
  if (!sent) await AdvisingReminder.deleteOne({ _id: reminder._id }); // Retry on the next run.
  return Boolean(sent);
}

// One run of the daily check. Never throws: failures are logged and retried on the next run.
export async function runAdvisingReminders({ now = new Date() } = {}) {
  try {
    const term = await AcademicTerm.findOne({ isActive: true }).select('name advisingEnd').lean();
    const daysBefore = term ? dueReminder(term.advisingEnd, now) : null;
    if (!daysBefore) return { daysBefore: null, sent: 0 };
    const students = await User.find({ role: 'advising_student', isActive: { $ne: false } })
      .select('fullName studentId assignedAdvisor').lean();
    const processed = new Set((await DraftSchedule.find({ academicTerm: term._id, student: { $in: students.map((s) => s._id) }, status: 'PROCESSED' })
      .select('student').lean()).map((draft) => idOf(draft.student)));
    const openStudents = students.filter((student) => !processed.has(idOf(student)))
      .sort((a, b) => String(a.studentId ?? '').localeCompare(String(b.studentId ?? '')));
    if (!openStudents.length) return { daysBefore, sent: 0 };
    const advisorIds = [...new Set(openStudents.filter((s) => s.assignedAdvisor).map((s) => idOf(s.assignedAdvisor)))];
    const [advisors, coordinators] = await Promise.all([
      User.find({ _id: { $in: advisorIds }, role: 'advisor', isActive: { $ne: false } }).select('fullName').lean(),
      User.find({ role: 'coordinator', isActive: { $ne: false } }).select('_id').lean(),
    ]);
    const { advisorMessages, summary } = reminderMessages({ daysBefore, advisingEnd: term.advisingEnd, openStudents, advisors });
    let sent = 0;
    for (const message of [...advisorMessages, ...coordinators.map(({ _id }) => ({ ...summary, recipient: _id }))]) {
      try {
        if (await sendOnce(term, daysBefore, message)) sent += 1;
      } catch (error) {
        console.error(`Advising reminder to user ${message.recipient} failed:`, error.message);
      }
    }
    return { daysBefore, sent };
  } catch (error) {
    console.error('Advising deadline reminder check failed:', error.message);
    return { daysBefore: null, sent: 0 };
  }
}
