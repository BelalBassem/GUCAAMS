export const TERM_SEASONS = Object.freeze([
  'Spring',
  'Winter',
  'Summer Round 1',
  'Summer Round 2',
  'Spring Makeup',
  'Summer Makeup',
]);

const TERM_NAME_PATTERN = new RegExp(
  '^(' + TERM_SEASONS.toSorted((a, b) => b.length - a.length).join('|') + ') (\\d{4})$'
);

export function deriveTermDetails(name) {
  if (typeof name !== 'string') return null;
  const match = TERM_NAME_PATTERN.exec(name);
  if (!match) return null;

  const season = match[1];
  const year = Number(match[2]);
  const startYear = season === 'Winter' ? year : year - 1;
  if (startYear < 1000 || startYear + 1 > 9999) return null;

  return { season, academicYear: startYear + '/' + (startYear + 1) };
}

export const TERM_NAME_MESSAGE = 'Term name must be one of ' + TERM_SEASONS.join(', ') + ' followed by a four-digit year';
