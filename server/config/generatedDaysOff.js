import { DAY_FIELDS, HOUR_FIELDS, emptyDays, flattenTemplate, placeMeetings, sameCohort, scheduleError } from './generatedTimetable.js';

const usedDays = (templates) => new Set(templates.flatMap(flattenTemplate).map((meeting) => meeting.day));
export const daysOff = (templates) => DAY_FIELDS.filter((day) => !usedDays(templates).has(day));
const combinations = (days, count) => count === 0 ? [[]] : days.flatMap((day, index) =>
  combinations(days.slice(index + 1), count - 1).map((rest) => [day, ...rest]));

// Older tutorial templates saved every unused core day in offDays. Only the
// requested target is reserved; other unused days remain available for electives.
export function reservedCoreDaysOff(tutorial, core) {
  const parent = core.find((row) => row.tutorialNumber == null && sameCohort(row, tutorial)
    && row.groupNumber === tutorial.groupNumber);
  const policy = tutorial.generationPolicy ?? parent?.generationPolicy;
  if (!policy) return [];
  const target = Number.isInteger(policy.targetDaysOff) ? policy.targetDaysOff : policy.offDays.length;
  const siblings = core.filter((row) => row.tutorialNumber != null && sameCohort(row, tutorial)
    && row.groupNumber === tutorial.groupNumber);
  const available = daysOff([...(parent ? [parent] : []), ...siblings]);
  const preferred = [...new Set([...(parent?.generationPolicy?.offDays ?? []), ...(policy.offDays ?? []), ...available])]
    .filter((day) => available.includes(day));
  if (preferred.length < target) throw scheduleError('Core meetings leave too few days for the reserved days-off target', 'DAYS_OFF_CONFLICT');
  return preferred.slice(0, target);
}

function maskChoices(groupNumbers, options, limit = 24) {
  const choices = []; const seen = new Set();
  const total = groupNumbers.reduce((count, group) => count * options.get(group).length, 1);
  const add = (indexes) => {
    const key = indexes.join(':');
    if (seen.has(key)) return;
    seen.add(key); choices.push(new Map(groupNumbers.map((group, index) => [group, options.get(group)[indexes[index]]])));
  };
  // The saved intended dates for every lecture group are the first choice.
  add(groupNumbers.map(() => 0));
  if (total > limit) for (let attempt = 1; attempt < limit; attempt++) {
    add(groupNumbers.map((group, index) => (attempt + index * (1 + Math.floor(attempt / 4))) % options.get(group).length));
  }
  for (let ordinal = 0; ordinal < total && choices.length < limit; ordinal++) {
    let remainder = ordinal;
    add(groupNumbers.map((group) => {
      const count = options.get(group).length; const index = remainder % count;
      remainder = Math.floor(remainder / count); return index;
    }));
  }
  return { choices, total };
}

export function dayOffSummary(lectures, tutorials) {
  const groups = lectures.map((lecture) => {
    const children = tutorials.filter((row) => row.groupNumber === lecture.groupNumber && sameCohort(row, lecture));
    return { groupNumber: lecture.groupNumber, targetDaysOff: children[0]?.generationPolicy?.targetDaysOff ?? lecture.generationPolicy?.targetDaysOff ?? null,
      intendedOffDays: lecture.generationPolicy?.offDays ?? children[0]?.generationPolicy?.offDays ?? [],
      achievedDaysOff: children.length ? daysOff([lecture, children[0]]).length : null,
      offDays: children.length ? daysOff([lecture, children[0]]) : null,
      tutorials: children.map((child) => ({ tutorialNumber: child.tutorialNumber, offDays: daysOff([lecture, child]) })) };
  });
  const achieved = groups.length && groups.every((group) => group.achievedDaysOff === groups[0].achievedDaysOff) ? groups[0].achievedDaysOff : null;
  const warnings = achieved === 0 ? ['These schedules have no shared teaching day off; the preferred target was not achieved.']
    : achieved === 1 ? ['These schedules have one shared teaching day off; two days off could not be placed.'] : [];
  if ([...lectures, ...tutorials].some((row) => row.generationPolicy?.searchLimited)) warnings.push('The scheduling search reached a limit while trying a preferred arrangement; the saved schedule is valid, but optimality is not proven.');
  return { targetDaysOff: groups[0]?.targetDaysOff ?? null, achievedDaysOff: achieved, groups, warnings };
}

export function validateSharedDaysOff(lectures, tutorials) {
  const summary = dayOffSummary(lectures, tutorials);
  const complete = summary.groups.filter((group) => group.tutorials.length);
  if (!complete.length) return;
  for (const group of complete) if (group.tutorials.some((child) => child.offDays.join() !== group.offDays.join())) {
    throw scheduleError(`All tutorials in lecture group ${group.groupNumber} must have the same days off`, 'DAYS_OFF_CONFLICT');
  }
  if (complete.some((group) => group.achievedDaysOff !== complete[0].achievedDaysOff)) {
    throw scheduleError('All groups in this major and semester must have the same number of days off', 'DAYS_OFF_CONFLICT');
  }
}

// Each invocation places only the supplied component templates. Lecture planning
// uses component totals for space checks; it never creates tutorial/lab meetings.
export function placeWithDaysOff(kind, documents, offerings, rooms, existing, { maxMilliseconds = 5000, maxNodes = 40000, random = Math.random, reserveSlots = 0, existingMeetings = [] } = {}) {
  const cohort = documents[0];
  const parents = kind === 'LECTURE' ? documents : existing.filter((row) => row.tutorialNumber == null && sameCohort(row, cohort));
  const groupNumbers = [...new Set(documents.map((row) => row.groupNumber))];
  const totalUnits = reserveSlots * 2 + offerings.reduce((sum, offering) => sum + Object.values(HOUR_FIELDS).reduce((hours, field) => hours + offering.course[field], 0), 0);
  let hitSearchLimit = false;
  for (const target of [2, 1, 0]) {
    // Two weekly slot units per cell, including alternating sessions.
    if (totalUnits > (6 - target) * 10) continue;
    const options = new Map(groupNumbers.map((group) => {
      const parent = parents.find((row) => row.groupNumber === group);
      const candidates = combinations(kind === 'LECTURE' ? DAY_FIELDS : daysOff([parent]), target);
      const intended = parent?.generationPolicy?.offDays;
      if (intended?.length === target) candidates.sort((a, b) => Number(b.join() === intended.join()) - Number(a.join() === intended.join()));
      return [group, candidates];
    }));
    if ([...options.values()].some((rows) => !rows.length)) continue;
    const deadline = Date.now() + maxMilliseconds;
    const { choices, total } = maskChoices(groupNumbers, options);
    let attempted = 0;
    for (const masks of choices) {
      if (Date.now() >= deadline) break;
      attempted += 1;
      documents.forEach((row) => Object.assign(row, emptyDays()));
      const allowed = new Map([...masks].map(([group, mask]) => [group, DAY_FIELDS.filter((day) => !mask.includes(day))]));
      try {
        placeMeetings(documents, offerings, rooms, existing, { random, maxNodes, maxMilliseconds: Math.max(1, deadline - Date.now()),
          allowedDays: allowed, existingMeetings, compact: true, completed: () => {
            if (kind === 'LECTURE') return true;
            try {
              validateSharedDaysOff(parents, documents);
              return documents.every((row) => {
                const parent = parents.find((entry) => entry.groupNumber === row.groupNumber);
                const occupied = new Set([parent, row].flatMap(flattenTemplate).map((entry) => `${entry.day}:${entry.slot}`));
                const free = allowed.get(row.groupNumber).reduce((sum, day) => sum + Array.from({ length: 5 }, (_, slot) => !occupied.has(`${day}:${slot + 1}`)).filter(Boolean).length, 0);
                return free >= reserveSlots;
              });
            } catch { return false; }
          } });
        if (kind !== 'LECTURE') {
          const actual = dayOffSummary(parents, documents).achievedDaysOff;
          if (actual < target) continue;
        }
        for (const row of documents) row.generationPolicy = { version: 1, targetDaysOff: target,
          offDays: masks.get(row.groupNumber),
          searchLimited: hitSearchLimit };
        return { targetDaysOff: target, searchLimited: hitSearchLimit };
      } catch (error) {
        if (!['SCHEDULING_SEARCH_LIMIT', 'SCHEDULE_CONFLICT'].includes(error.code)) throw error;
        if (error.code === 'SCHEDULING_SEARCH_LIMIT') hitSearchLimit = true;
        // A missing room/roster is configuration, not a days-off problem.
        if (/no .* in the offering roster|No .* rooms|hours are invalid/.test(error.message)) throw error;
      }
    }
    if (attempted < total) hitSearchLimit = true;
  }
  throw scheduleError(hitSearchLimit ? 'Scheduling search limit reached; no complete schedule was saved. Retry or adjust the available resources.'
    : 'No complete timetable satisfies the room, instructor and shared days-off constraints.', hitSearchLimit ? 'SCHEDULING_SEARCH_LIMIT' : 'SCHEDULE_CONFLICT');
}
