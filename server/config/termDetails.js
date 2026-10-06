// Shared by term validation and offering/schedule metadata.
export function deriveTermDetails(name) {
  if (typeof name !== 'string') return null;
  const match = /^(Winter|Spring|Summer) (\d{4})$/.exec(name);
  if (!match) return null;
  const year = Number(match[2]);
  const startYear = match[1] === 'Winter' ? year : year - 1;
  if (startYear < 1000 || startYear + 1 > 9999) return null;
  return { season: match[1], academicYear: `${startYear}/${startYear + 1}` };
}

export const TERM_NAME_MESSAGE = 'Term name must be Winter YYYY, Spring YYYY, or Summer YYYY';
