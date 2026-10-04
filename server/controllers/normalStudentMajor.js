import Major from '../models/majorModel.js';

const normalize = (value) => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const aliases = {
  cs: 'Computer Science and Engineering',
  csen: 'Computer Science and Engineering',
  dmet: 'Digital Media Engineering and Technology',
};

// Preserve User.major's existing string contract; never guess a faculty or ID.
export async function resolveNormalStudentMajor(value, session) {
  const input = normalize(value);
  if (!input) throw Object.assign(new Error('Student major is missing'), { status: 409 });
  const name = normalize(aliases[input] ?? input);
  const majors = await Major.find({}).select('_id name').session(session);
  const matches = majors.filter((major) => normalize(major.name) === name);
  if (matches.length !== 1) {
    throw Object.assign(new Error(matches.length ? 'Student major is ambiguous; correct the major catalogue' : 'Student major does not match a known major'), { status: 409 });
  }
  return matches[0];
}
