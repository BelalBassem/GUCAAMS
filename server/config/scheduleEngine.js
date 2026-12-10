// Deterministic schedule engine for the AI Advisor Assistant.
// It builds complete advising schedules from published meetings and keeps only the ones the
// builder's own validation accepts, so the language model can never produce an invalid schedule:
// it can only choose between candidates this engine created. `validate` is injected (the
// builder's validateBuilder) so this rules module never depends on a controller.
import { HOUR_FIELDS, idOf } from './generatedTimetable.js';
import { meetingsOverlap, meetingTimes } from './teachingTimetable.js';
import { seatOccupants } from './advisingSeats.js';
import { creditSummary, isMandatory } from './advisingEligibility.js';

export const DAY_KEYS = Object.freeze({ SAT: 'saturday', SUN: 'sunday', MON: 'monday', TUE: 'tuesday', WED: 'wednesday', THU: 'thursday' });
export const DAY_ORDER = Object.freeze(Object.values(DAY_KEYS));
export const dayLabel = (day) => `${day[0].toUpperCase()}${day.slice(1)}`;
const listDays = (days) => days.map(dayLabel).join(' and ');
const BEAM_WIDTH = 40;
const COMPONENT_CHOICES = 24;
const BUNDLES_PER_COURSE = 48;
const MAX_COMBINATIONS = 400;

export const DEFAULT_WEIGHTS = Object.freeze({
  compactDays: 1, freeDay: 1, gaps: 1, avoidEarly: 0.5, avoidLate: 0.5, preferenceMatch: 1, groupCohesion: 1, credits: 1, electiveFit: 1,
});

// Three goals that always exist, used directly by the engine-only fallback and as hints to the agent.
export const PRESET_GOALS = Object.freeze([
  { key: 'compact', title: 'Compact week', summary: 'Fewest days on campus and no long gaps.',
    weights: { compactDays: 4, freeDay: 3, gaps: 2, preferenceMatch: 1, groupCohesion: 1, credits: 1 } },
  { key: 'preferences', title: 'Matches preferences', summary: 'Follows the student\'s preferred days, times and groups.',
    weights: { preferenceMatch: 5, avoidEarly: 1, avoidLate: 1, compactDays: 1, groupCohesion: 1, credits: 1 } },
  { key: 'balanced', title: 'Balanced load', summary: 'Uses the credit allowance well, spread over the week, electives included.',
    weights: { credits: 3, electiveFit: 3, gaps: 1, compactDays: 0.5, preferenceMatch: 1, groupCohesion: 2 } },
]);

const combinations = (items, size) => {
  if (size === 0) return [[]];
  const result = [];
  const walk = (start, picked) => {
    if (result.length >= MAX_COMBINATIONS) return;
    if (picked.length === size) { result.push(picked); return; }
    for (let index = start; index < items.length; index++) walk(index + 1, [...picked, items[index]]);
  };
  walk(0, []);
  return result;
};
const clashFree = (meetings) => meetings.every((meeting, index) => meetings.slice(index + 1).every((other) => !meetingsOverlap(meeting, other)));
const toMinutes = (time) => { const [hours, minutes] = String(time ?? '').split(':').map(Number); return hours * 60 + minutes; };

function preferenceScore(meeting, preferences) {
  if (!preferences) return { hits: 0, misses: 0 };
  let hits = 0; let misses = 0;
  const days = preferences.days instanceof Map ? Object.fromEntries(preferences.days) : preferences.days ?? {};
  const choice = Object.entries(days).find(([key]) => DAY_KEYS[key] === meeting.day)?.[1];
  if (choice === 'PREFER') hits++;
  if (choice === 'AVOID') misses++;
  if (choice === 'DAY_OFF') misses += 3;
  const { startTime, endTime } = meetingTimes(meeting);
  for (const range of preferences.timeRanges ?? []) {
    if (toMinutes(startTime) < toMinutes(range.to) && toMinutes(range.from) < toMinutes(endTime)) {
      if (range.kind === 'PREFER') hits++; else misses++;
    }
  }
  if (meeting.componentType === 'LECTURE' && (preferences.groups ?? []).includes(String(meeting.groupNumber))) hits++;
  return { hits, misses };
}

export function scheduleMetrics(meetings, preferences = null) {
  const byDay = new Map();
  for (const meeting of meetings) byDay.set(meeting.day, [...(byDay.get(meeting.day) ?? []), meeting.slot]);
  let gaps = 0;
  for (const slots of byDay.values()) {
    const unique = [...new Set(slots)].sort((a, b) => a - b);
    gaps += unique.length ? unique[unique.length - 1] - unique[0] + 1 - unique.length : 0;
  }
  let preferenceHits = 0; let preferenceMisses = 0;
  for (const meeting of meetings) { const score = preferenceScore(meeting, preferences); preferenceHits += score.hits; preferenceMisses += score.misses; }
  const lectureGroups = new Set(meetings.filter((meeting) => meeting.componentType === 'LECTURE').map((meeting) => meeting.groupNumber));
  return { daysOnCampus: byDay.size, freeDays: DAY_ORDER.filter((day) => !byDay.has(day)), gaps,
    earlyStarts: meetings.filter((meeting) => meeting.slot === 1).length, lateFinishes: meetings.filter((meeting) => meeting.slot === 5).length,
    preferenceHits, preferenceMisses, lectureGroups: lectureGroups.size };
}

// Each hour below the fill floor costs more than any comfort weight (0-5) can win back, so a
// goal reorders schedules of a useful size instead of emptying the schedule to look compact.
const FILL_SHARE = 0.75;
const FILL_PENALTY = 6;

function scoreState(meetings, credits, electiveValue, weights, preferences, fillFloor = 0) {
  const w = { ...DEFAULT_WEIGHTS, ...weights };
  const metrics = scheduleMetrics(meetings, preferences);
  return -FILL_PENALTY * Math.max(0, fillFloor - credits) - w.compactDays * metrics.daysOnCampus * 2 + w.freeDay * Math.min(metrics.freeDays.length, 3)
    - w.gaps * metrics.gaps - w.avoidEarly * metrics.earlyStarts - w.avoidLate * metrics.lateFinishes
    + w.preferenceMatch * (metrics.preferenceHits - 2 * metrics.preferenceMisses)
    - w.groupCohesion * Math.max(0, metrics.lectureGroups - 1) + w.credits * credits * 0.5 + w.electiveFit * electiveValue;
}

// Every way to meet one course's required meetings: floor(h/2) weekly plus h%2 alternating per component.
export function courseBundles(course, meetings, preferences) {
  const perComponent = [];
  for (const [componentType, field] of Object.entries(HOUR_FIELDS)) {
    const hours = course[field] ?? 0;
    if (!hours) continue;
    const available = meetings.filter((meeting) => meeting.componentType === componentType);
    const weekly = available.filter((meeting) => meeting.weekPattern === 'EVERY_WEEK');
    const alternating = available.filter((meeting) => meeting.weekPattern !== 'EVERY_WEEK');
    const choices = [];
    for (const first of combinations(weekly, Math.floor(hours / 2))) {
      for (const second of combinations(alternating, hours % 2)) {
        const picked = [...first, ...second];
        if (clashFree(picked)) choices.push(picked);
      }
    }
    if (!choices.length) return [];
    const local = (picked) => {
      const groups = new Set(picked.map((meeting) => meeting.groupNumber)).size;
      return picked.reduce((sum, meeting) => { const score = preferenceScore(meeting, preferences); return sum + score.hits - 2 * score.misses; }, 0) - groups;
    };
    perComponent.push(choices.sort((a, b) => local(b) - local(a) || a.map((m) => m.slotId).join().localeCompare(b.map((m) => m.slotId).join()))
      .slice(0, COMPONENT_CHOICES));
  }
  let bundles = [[]];
  for (const choices of perComponent) {
    const next = [];
    for (const bundle of bundles) for (const choice of choices) {
      const merged = [...bundle, ...choice];
      if (clashFree(merged)) next.push(merged);
    }
    // Prefer bundles that keep the lecture, tutorial and lab in one group: students expect that.
    const cohesion = (bundle) => new Set(bundle.map((meeting) => meeting.groupNumber)).size;
    bundles = next.sort((a, b) => cohesion(a) - cohesion(b)).slice(0, BUNDLES_PER_COURSE * 4);
  }
  return bundles.filter((bundle) => bundle.length).slice(0, BUNDLES_PER_COURSE);
}

const jaccardDistance = (a, b) => {
  const first = new Set(a); const second = new Set(b);
  const shared = [...first].filter((value) => second.has(value)).length;
  const union = new Set([...first, ...second]).size;
  return union ? 1 - shared / union : 0;
};

/**
 * Plans which courses the schedule should contain, in the order the builder rule requires:
 * fitting mandatory courses oldest first, overdue elective quota next, then optional courses.
 */
export function planCourses({ context, state, goal = {} }) {
  const { options } = state;
  const empty = { ...context.draft, selectedMeetings: [], mandatoryOfferingIds: [], nonMandatoryOfferingIds: [] };
  const credits = creditSummary(empty, context.student, state.seats.offerings, state.extraFunding);
  if (credits.allowed === null) return { infeasible: 'CREDIT_ALLOWANCE_UNCONFIGURED' };
  if (context.draft.bachelorProject) return { infeasible: 'BACHELOR_PROJECT_TERM' };
  // A goal may ask for a lighter load, but never below half the allowance: advising schedules carry the student forward.
  const budget = Math.min(credits.allowed, Math.max(goal.targetCredits ?? credits.allowed, Math.ceil(credits.allowed / 2)));
  const exclude = new Set((goal.excludeCodes ?? []).map((code) => String(code).toUpperCase()));
  const include = new Set((goal.includeCodes ?? []).map((code) => String(code).toUpperCase()));
  const electivePriority = new Map((goal.electiveCodes ?? []).map((code, index) => [String(code).toUpperCase(), index]));
  const required = []; const outstanding = []; let used = 0;
  for (const row of options.mandatory.filter((entry) => !entry.mandatoryExemptForTerm)) {
    // Mandatory courses cannot be excluded: the advising rule puts them first.
    if (used + row.creditHours <= credits.allowed && used + row.creditHours <= 34) { required.push({ ...row, kind: 'MANDATORY' }); used += row.creditHours; }
    else outstanding.push({ code: row.code, name: row.name, creditHours: row.creditHours });
  }
  const electiveLimit = options.electiveRequirement?.allowedSelectionCount ?? 0;
  const overdue = Math.min(options.electiveRequirement?.overdueCount ?? 0, electiveLimit);
  const electives = options.elective.filter((row) => !exclude.has(row.code))
    .sort((a, b) => (electivePriority.get(a.code) ?? 99) - (electivePriority.get(b.code) ?? 99)
      || (goal.electiveScores?.[b.code] ?? 0) - (goal.electiveScores?.[a.code] ?? 0) || a.code.localeCompare(b.code));
  const optional = [
    ...options.nonMandatory.filter((row) => !exclude.has(row.code)).map((row) => ({ ...row, kind: 'OPTIONAL' })),
    ...electives.map((row) => ({ ...row, kind: 'ELECTIVE' })),
  ].sort((a, b) => Number(include.has(b.code)) - Number(include.has(a.code)));
  return { credits, budget, required, optional, outstanding, electiveLimit, overdueElectives: overdue };
}

/**
 * Generates up to `limit` distinct schedules that pass `validate`, best first for the goal.
 * Returns { candidates, outstanding, infeasible? } where each candidate is ready to persist.
 */
export function generateSchedules({ context, state, validate, preferences = null, goal = {}, limit = 3 }) {
  const plan = planCourses({ context, state, goal });
  if (plan.infeasible) return { candidates: [], outstanding: [], infeasible: plan.infeasible };
  const occupancy = seatOccupants(state.seats, { drafts: state.seats.drafts.filter((row) => idOf(row) !== idOf(context.draft)) });
  const offeringById = new Map(state.seats.offerings.map((offering) => [idOf(offering), offering]));
  // goal.freeDays is a hard rule, not a weight: no meeting on those days may be used, so an option
  // built for "Thursday free" really has no Thursday class, or the engine says it cannot exist.
  const freeDays = (goal.freeDays ?? []).filter((day) => DAY_ORDER.includes(day));
  const meetingsFor = (offeringId) => state.seats.meetings.filter((meeting) => idOf(meeting.courseOffering) === offeringId
    && meeting.publicationStatus === 'published' && (occupancy.get(meeting.slotId)?.size ?? 0) < meeting.capacity
    && !freeDays.includes(meeting.day));
  const layers = [...plan.required.map((row) => ({ row, optional: false })), ...plan.optional.map((row) => ({ row, optional: true }))];
  const bundleCache = new Map();
  for (const { row } of layers) {
    const course = offeringById.get(row.offeringId)?.course;
    bundleCache.set(row.offeringId, course ? courseBundles(course, meetingsFor(row.offeringId), preferences) : []);
  }
  const unplaceable = plan.required.filter((row) => !bundleCache.get(row.offeringId).length);
  if (unplaceable.length && freeDays.length) {
    const names = unplaceable.map((row) => row.code).join(', ');
    return { candidates: [], outstanding: plan.outstanding, infeasible: 'FREE_DAY_UNAVAILABLE',
      detail: `${names} ${unplaceable.length === 1 ? 'is a mandatory course that has' : 'are mandatory courses that have'} no meetings with free seats outside ${listDays(freeDays)}.` };
  }
  if (unplaceable.length) {
    return { candidates: [], outstanding: plan.outstanding, infeasible: 'MANDATORY_UNPLACEABLE',
      detail: `${unplaceable.map((row) => row.code).join(', ')} has no meeting combination with free seats.` };
  }
  const fillFloor = Math.floor(plan.budget * FILL_SHARE);
  let beam = [{ meetings: [], courses: [], credits: 0, electives: 0, electiveValue: 0, quota: 0, blocks: [], score: 0 }];
  for (const { row, optional } of layers) {
    const next = [];
    for (const state0 of beam) {
      if (optional) next.push(state0);
      const isElectiveRow = row.kind === 'ELECTIVE';
      if (state0.credits + row.creditHours > plan.budget) continue;
      if (isElectiveRow && (state0.electives >= plan.electiveLimit || state0.blocks.includes(row.blockNumber))) continue;
      for (const bundle of bundleCache.get(row.offeringId)) {
        if (bundle.some((meeting) => state0.meetings.some((other) => meetingsOverlap(meeting, other)))) continue;
        const meetings = [...state0.meetings, ...bundle];
        const electiveValue = state0.electiveValue + (isElectiveRow ? 1 + (goal.electiveScores?.[row.code] ?? 0) : 0);
        const credits = state0.credits + row.creditHours;
        // An overdue elective quota is an obligation, so filling it outranks any comfort preference.
        const quota = state0.quota + (isElectiveRow && state0.electives < plan.overdueElectives ? 100 : 0);
        next.push({ meetings, courses: [...state0.courses, row], credits, electives: state0.electives + Number(isElectiveRow),
          electiveValue, quota, blocks: isElectiveRow ? [...state0.blocks, row.blockNumber] : state0.blocks,
          score: quota + scoreState(meetings, credits, electiveValue, goal.weights, preferences, fillFloor) });
      }
    }
    const seen = new Set();
    beam = next.sort((a, b) => b.score - a.score || a.meetings.map((m) => m.slotId).join().localeCompare(b.meetings.map((m) => m.slotId).join()))
      .filter((entry) => { const key = entry.meetings.map((m) => m.slotId).sort().join('|'); if (seen.has(key)) return false; seen.add(key); return true; })
      .slice(0, BEAM_WIDTH);
    if (!beam.length) break;
  }
  const candidates = [];
  for (const entry of beam) {
    if (candidates.length >= limit) break;
    const slotIds = entry.meetings.map((meeting) => meeting.slotId);
    if (candidates.some((candidate) => jaccardDistance(candidate.slotIds, slotIds) < (goal.minDistance ?? 0.15))) continue;
    const draft = toDraft(context, state, entry);
    const validation = validate({ ...context, draft }, state);
    if (!validation.valid) continue;
    candidates.push({ slotIds, selectedMeetings: draft.selectedMeetings, mandatoryOfferingIds: draft.mandatoryOfferingIds,
      nonMandatoryOfferingIds: draft.nonMandatoryOfferingIds, score: Math.round((entry.score - entry.quota) * 10) / 10,
      courses: entry.courses.map((row) => ({ offeringId: row.offeringId, courseId: row.courseId, code: row.code, name: row.name,
        creditHours: row.creditHours, kind: row.kind })),
      metrics: { creditHours: entry.credits, allowed: plan.credits.allowed, ...scheduleMetrics(entry.meetings, preferences) },
      warnings: validation.issues.filter((issue) => issue.severity === 'WARNING').map(({ code, message }) => ({ code, message })) });
  }
  if (!candidates.length && freeDays.length) {
    return { candidates, outstanding: plan.outstanding, infeasible: 'FREE_DAY_UNAVAILABLE',
      detail: `No schedule that follows every advising rule keeps ${listDays(freeDays)} free.` };
  }
  return { candidates, outstanding: plan.outstanding, ...(candidates.length ? {} : { infeasible: 'NO_VALID_COMBINATION' }) };
}

export function toDraft(context, state, entry) {
  const mandatory = []; const other = [];
  for (const row of entry.courses) {
    const course = state.seats.offerings.find((offering) => idOf(offering) === row.offeringId)?.course;
    (course && isMandatory(course, context, state.academic) ? mandatory : other).push(row.offeringId);
  }
  return { ...context.draft, selectedMeetings: entry.meetings.map((meeting) => ({ slotId: meeting.slotId, offeringId: idOf(meeting.courseOffering) })),
    mandatoryOfferingIds: [...new Set(mandatory)].sort(), nonMandatoryOfferingIds: [...new Set(other)].sort() };
}
