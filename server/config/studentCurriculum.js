import { deriveTermDetails } from './termDetails.js';

export const regularOrdinal = (name) => {
  const details = deriveTermDetails(name);
  if (!details || !['Winter', 'Spring'].includes(details.season)) return null;
  const year = Number(name.split(' ').at(-1));
  return 2 * year - (details.season === 'Spring' ? 1 : 0);
};
export function intakeFromStudentId(studentId) {
  const match = /^(\d+)-\d{4,5}$/.exec(studentId ?? '');
  if (!match || Number(match[1]) < 1) return null;
  const prefix = Number(match[1]);
  const remainder = (prefix - 1) % 3;
  const winterYear = 2026 + (prefix - remainder - 70) / 3;
  return { prefix, season: ['Winter', 'Spring', 'Summer'][remainder], year: winterYear + (remainder ? 1 : 0) };
}
export function expectedTermName(student, semester) {
  const intake = intakeFromStudentId(student.studentId);
  if (!intake) return null;
  const first = 2 * intake.year - (intake.season === 'Spring' ? 1 : 0);
  const ordinal = first + semester - 1;
  return ordinal % 2 ? `Spring ${(ordinal + 1) / 2}` : `Winter ${ordinal / 2}`;
}
