// Explainable elective ranking for the AI Advisor Assistant. Every score is built from named
// factors (grades in related courses, stated interests, seat availability) so an advisor can see
// why an elective ranks where it does; the language model only rewrites these facts as prose.
import { GERMAN_GRADE_TENTHS, PASSING_GRADES, normalizeGermanGrade } from './studentGpa.js';

const idOf = (value) => String(value?._id ?? value);
const STOP_WORDS = new Set(['and', 'the', 'for', 'with', 'of', 'in', 'on', 'to', 'a', 'an', 'is', 'are', 'or', 'he', 'she', 'they',
  'wants', 'likes', 'student', 'interested', 'interest', 'would', 'like', 'more', 'some', 'into', 'about', 'want']);

export const tokens = (text) => [...new Set(String(text ?? '').toLowerCase().match(/[a-z][a-z0-9+#.-]{1,}/g) ?? [])]
  .map((word) => word.replace(/[.-]+$/, '')).filter((word) => word.length > 1 && !STOP_WORDS.has(word));

// German scale: A+ (0.7) is best, D (4.0) is the lowest pass. Returns 1 for A+, 0 for D, null for a fail or no grade.
export function gradeStrength(grade) {
  const normalized = normalizeGermanGrade(grade);
  if (!PASSING_GRADES.includes(normalized)) return null;
  return Math.round(((40 - GERMAN_GRADE_TENTHS[normalized]) / 33) * 100) / 100;
}

function bestGrades(records) {
  const best = new Map();
  for (const record of records ?? []) {
    if (record.status !== 'completed') continue;
    const strength = gradeStrength(record.grade);
    const key = idOf(record.course);
    if (strength !== null && strength > (best.get(key)?.strength ?? -1)) best.set(key, { strength, grade: normalizeGermanGrade(record.grade) });
  }
  return best;
}

/**
 * @param electives  [{ courseId, code, name }]
 * @param profiles   Map courseId -> { description, topics[], skills[], relatedCourses[], track }
 * @param records    the student's academic records
 * @param catalogue  Map courseId -> course (for related course codes)
 * @param interests  free text from the advisor; preferenceNote: the student's own preference note
 * @param available  Map courseId -> boolean (a published meeting combination with free seats exists)
 */
export function rankElectives({ electives, profiles = new Map(), records = [], catalogue = new Map(), interests = '', preferenceNote = '', available = new Map() }) {
  const grades = bestGrades(records);
  const wanted = tokens(`${interests} ${preferenceNote}`);
  const hasInterests = wanted.length > 0;
  return electives.map((elective) => {
    const profile = profiles.get(idOf(elective.courseId)) ?? null;
    const factors = [];
    const related = (profile?.relatedCourses ?? []).map(idOf);
    const relatedGrades = related.filter((courseId) => grades.has(courseId))
      .map((courseId) => ({ code: catalogue.get(courseId)?.code ?? courseId, ...grades.get(courseId) }));
    const gradeScore = relatedGrades.length ? relatedGrades.reduce((sum, row) => sum + row.strength, 0) / relatedGrades.length : 0.5;
    if (relatedGrades.length) {
      factors.push({ factor: 'GRADES', impact: gradeScore >= 0.6 ? 'positive' : gradeScore < 0.35 ? 'negative' : 'neutral',
        detail: `Grades in related courses: ${relatedGrades.map((row) => `${row.code} (${row.grade})`).join(', ')}` });
    } else factors.push({ factor: 'GRADES', impact: 'neutral', detail: 'No graded related course on record' });

    const vocabulary = new Set(tokens([profile?.track, ...(profile?.topics ?? []), ...(profile?.skills ?? []), elective.name, profile?.description].join(' ')));
    const matched = wanted.filter((word) => vocabulary.has(word));
    const interestScore = hasInterests ? Math.min(1, matched.length / Math.min(3, wanted.length)) : 0;
    if (hasInterests) {
      factors.push({ factor: 'INTERESTS', impact: matched.length ? 'positive' : 'neutral',
        detail: matched.length ? `Matches stated interests: ${matched.join(', ')}` : 'No overlap with the stated interests' });
    }
    const isAvailable = available.has(idOf(elective.courseId)) ? available.get(idOf(elective.courseId)) : true;
    factors.push({ factor: 'AVAILABILITY', impact: isAvailable ? 'positive' : 'negative',
      detail: isAvailable ? 'Has meetings with free seats this term' : 'No meeting combination with free seats this term' });

    const score = hasInterests ? 0.45 * gradeScore + 0.4 * interestScore + 0.15 * Number(isAvailable)
      : 0.75 * gradeScore + 0.25 * Number(isAvailable);
    return { courseId: idOf(elective.courseId), code: elective.code, name: elective.name, track: profile?.track ?? null,
      description: profile?.description ?? null, topics: profile?.topics ?? [], score: Math.round(score * 100) / 100, available: isAvailable, factors };
  }).sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
}
