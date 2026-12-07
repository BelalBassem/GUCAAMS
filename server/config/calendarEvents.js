import { TEACHING_SLOTS } from './teachingTimetable.js';

// #116 - The university timezone. Event times are Cairo wall-clock times, so they stay right across daylight saving.
export const UNIVERSITY_TIME_ZONE = 'Africa/Cairo';
// Teaching weeks run Saturday to Thursday
const DAY_OFFSET = { saturday: 0, sunday: 1, monday: 2, tuesday: 3, wednesday: 4, thursday: 5 };
const TYPE_LABEL = { LECTURE: 'Lecture', TUTORIAL: 'Tutorial', LAB: 'Lab' };

export const cairoDay = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: UNIVERSITY_TIME_ZONE }).format(new Date(date));
export const addDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
// Days since the Saturday of the same week (also used by the Room Finder's teaching weeks)
export const saturdayOffset = (day) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 1) % 7;

// The first date a meeting takes place in the teaching period. Week 1 is the week containing the teaching start;
// odd-week meetings start in week 1 and even-week meetings in week 2, then repeat every two weeks.
export function firstMeetingDay(session, teachingStartDay) {
  const interval = session.weekPattern === 'EVERY_WEEK' ? 1 : 2;
  let day = addDays(addDays(teachingStartDay, -saturdayOffset(teachingStartDay)),
    (session.weekPattern === 'EVEN_WEEKS' ? 7 : 0) + DAY_OFFSET[session.day]);
  while (day < teachingStartDay) day = addDays(day, 7 * interval);
  return day;
}

function description(session, term) {
  const instructors = (session.instructors ?? []).map((entry) => entry?.name).filter(Boolean);
  const group = session.type === 'LECTURE' ? session.groupNumber && `Group ${session.groupNumber}`
    : [session.groupNumber && `Group ${session.groupNumber}`, session.tutorialNumber && `${TYPE_LABEL[session.type]} ${session.tutorialNumber}`]
      .filter(Boolean).join(' / ');
  return [
    `Course: ${session.courseCode} - ${session.courseName}`,
    `Type: ${TYPE_LABEL[session.type] ?? session.type}`,
    `Time: ${session.startTime}-${session.endTime} (slot ${session.slot})`,
    `Room: ${session.room ?? 'Not announced'}`,
    instructors.length ? `Instructor: ${instructors.join(', ')}` : null,
    group || null,
    session.weekPattern === 'ODD_WEEKS' ? 'Odd teaching weeks' : session.weekPattern === 'EVEN_WEEKS' ? 'Even teaching weeks' : null,
    `Term: ${term.name}`,
  ].filter(Boolean).join('\n');
}

// One recurring Google Calendar event per meeting, for the term's teaching period.
// session: { courseCode, courseName, type, day, slot, weekPattern, room, instructors, groupNumber, tutorialNumber }
export function calendarEvents(sessions, term) {
  const teachingStart = cairoDay(term.teachingStart);
  const teachingEnd = cairoDay(term.teachingEnd);
  // RRULE UNTIL is in UTC; the end of the last teaching day in UTC is after every Cairo class that day
  const until = `${teachingEnd.replaceAll('-', '')}T235959Z`;
  return sessions.flatMap((raw) => {
    const times = TEACHING_SLOTS.find((entry) => entry.slot === raw.slot);
    if (!times || !(raw.day in DAY_OFFSET)) return [];
    const session = { ...raw, weekPattern: raw.weekPattern ?? 'EVERY_WEEK', ...times };
    const day = firstMeetingDay(session, teachingStart);
    if (day > teachingEnd) return [];
    return [{
      summary: `${session.courseCode} ${session.courseName} (${TYPE_LABEL[session.type] ?? session.type})`,
      location: session.room ?? undefined,
      description: description(session, term),
      start: { dateTime: `${day}T${session.startTime}:00`, timeZone: UNIVERSITY_TIME_ZONE },
      end: { dateTime: `${day}T${session.endTime}:00`, timeZone: UNIVERSITY_TIME_ZONE },
      recurrence: [`RRULE:FREQ=WEEKLY;INTERVAL=${session.weekPattern === 'EVERY_WEEK' ? 1 : 2};UNTIL=${until}`],
      extendedProperties: { private: { source: 'guc-advising-schedule', term: term.name } },
    }];
  });
}
