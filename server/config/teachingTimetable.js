export const TEACHING_DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
export const WEEK_PATTERNS = ['EVERY_WEEK', 'ODD_WEEKS', 'EVEN_WEEKS'];
export const TEACHING_SLOTS = [
  { slot: 1, startTime: '08:15', endTime: '09:45' },
  { slot: 2, startTime: '10:00', endTime: '11:30' },
  { slot: 3, startTime: '11:45', endTime: '13:15' },
  { slot: 4, startTime: '13:45', endTime: '15:15' },
  { slot: 5, startTime: '15:45', endTime: '17:15' },
];
const plain = (entry) => entry.toObject ? entry.toObject() : { ...entry };
const normalized = (value) => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
export const instructorMatches = (first, second) => first.userId && second.userId
  ? String(first.userId) === String(second.userId)
  : first.email && second.email
    ? normalized(first.email) === normalized(second.email)
    : Boolean(normalized(first.name)) && normalized(first.name) === normalized(second.name);

export function groupInstructorRosterIssues(group, roster) {
  return (group.instructors ?? []).filter((teacher) => !(roster ?? []).some((staff) => instructorMatches(teacher, staff)))
    .map((teacher) => `${group.type} group ${group.groupNumber}: instructor ${teacher.name} must be in the offering staff roster`);
}

export const weekPattern = (meeting) => meeting.weekPattern ?? 'EVERY_WEEK';
export const occursInTeachingWeek = (meeting, week) => weekPattern(meeting) === 'EVERY_WEEK' || weekPattern(meeting) === (week % 2 ? 'ODD_WEEKS' : 'EVEN_WEEKS');

// Legacy clock times remain available for reads/audit and conservative conflicts.
export function meetingTimes(meeting) {
  const slot = TEACHING_SLOTS.find((entry) => entry.slot === meeting.slot);
  return slot ? { startTime: slot.startTime, endTime: slot.endTime } : { startTime: meeting.startTime ?? null, endTime: meeting.endTime ?? null };
}

export function meetingsOverlap(a, b) {
  if (a.day !== b.day) return false;
  if (![1, 2].some((week) => occursInTeachingWeek(a, week) && occursInTeachingWeek(b, week))) return false;
  const first = meetingTimes(a); const second = meetingTimes(b);
  return Boolean(first.startTime && first.endTime && second.startTime && second.endTime &&
    first.startTime < second.endTime && second.startTime < first.endTime);
}

export function meetingIssues(meeting) {
  const issues = [];
  if (!TEACHING_DAYS.includes(meeting.day)) issues.push('Meetings must be Saturday through Thursday');
  if (!Number.isInteger(meeting.slot) || meeting.slot < 1 || meeting.slot > 5) issues.push('Meeting needs a slot number from 1 to 5; legacy times require correction');
  if (!WEEK_PATTERNS.includes(weekPattern(meeting))) issues.push('Invalid meeting week pattern');
  if (!String(meeting.room ?? '').trim()) issues.push('Meeting room is required');
  return issues;
}

export function groupTeachingIssues(group, hours) {
  const prefix = `${group.type} group ${group.groupNumber}`;
  if (!Number.isInteger(hours) || hours < 0) return [`${prefix}: catalogue component hours are invalid`];
  const issues = [];
  if (!(group.instructors?.length)) issues.push(`${prefix}: assign group instructors before publication`);
  if (group.instructors?.some((instructor) => !String(instructor.name ?? '').trim())) issues.push(`${prefix}: group instructor names are invalid`);
  if (!Number.isInteger(group.maximumCapacity) || group.maximumCapacity < 1 ||
      !Number.isInteger(group.assignedStudentCount) || group.assignedStudentCount < 0 || group.assignedStudentCount > group.maximumCapacity) {
    issues.push(`${prefix}: capacity or assigned-student count is invalid`);
  }
  const meetings = group.meetings ?? [];
  for (const meeting of meetings) issues.push(...meetingIssues(meeting).map((issue) => `${prefix}: ${issue}`));
  const weekly = meetings.filter((meeting) => weekPattern(meeting) === 'EVERY_WEEK').length;
  const alternating = meetings.filter((meeting) => ['ODD_WEEKS', 'EVEN_WEEKS'].includes(weekPattern(meeting))).length;
  const expectedWeekly = Math.floor(hours / 2); const expectedAlternating = hours % 2;
  if (weekly !== expectedWeekly || alternating !== expectedAlternating) {
    issues.push(`${prefix}: requires ${expectedWeekly} weekly and ${expectedAlternating} alternate-week 90-minute sessions; provides ${weekly} weekly and ${alternating} alternate-week sessions`);
  }
  for (let i = 0; i < meetings.length; i += 1) for (let j = i + 1; j < meetings.length; j += 1) {
    if (meetingsOverlap(meetings[i], meetings[j])) issues.push(`${prefix}: meetings overlap in an occurring week`);
  }
  return [...new Set(issues)];
}

export function serializeMeeting(meeting) {
  return { ...plain(meeting), slot: meeting.slot ?? null, weekPattern: weekPattern(meeting), ...meetingTimes(meeting) };
}
export function serializeGroup(group) {
  return { ...plain(group), instructors: (group.instructors ?? []).map(plain),
    meetings: (group.meetings ?? []).map(serializeMeeting), remainingCapacity: group.maximumCapacity - group.assignedStudentCount };
}
