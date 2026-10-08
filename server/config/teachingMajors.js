export const TEACHING_ROLES = Object.freeze(['staff', 'advisor', 'coordinator']);
export const TEACHING_MAJOR_NAMES = Object.freeze({
  CSEN: 'Computer Science and Engineering',
  DMET: 'Digital Media Engineering and Technology',
});

export const normalizeAcademicName = (value) => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export function teachingMajorCode(major) {
  return Object.keys(TEACHING_MAJOR_NAMES).find((code) =>
    normalizeAcademicName(major?.name) === normalizeAcademicName(TEACHING_MAJOR_NAMES[code]));
}

export function resolveTeachingMajors(records) {
  return Object.fromEntries(Object.entries(TEACHING_MAJOR_NAMES).map(([code, name]) => {
    const matches = records.filter((record) => teachingMajorCode(record) === code);
    if (matches.length !== 1) throw new Error(`Teaching major ${name} is ${matches.length ? 'ambiguous' : 'missing'}. No users were written.`);
    return [code, matches[0]];
  }));
}
