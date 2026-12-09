import { createLlmProvider } from './llmProvider.js';

const place = { type: ['string', 'null'], maxLength: 120 };
const campusDestinations = ['admission', 'student-affairs', 'library', 'clinic', 'football-field', 'sports-courts', 'exam-halls'];
const format = {
  type: 'object', additionalProperties: false,
  properties: {
    origin: place, destination: place, nextClass: { type: 'boolean' },
    suggestions: { type: 'array', items: { type: 'string', enum: campusDestinations }, maxItems: 2 },
  },
  required: ['origin', 'destination', 'nextClass', 'suggestions'],
};

const instructions = `Extract the user's campus walking directions request as JSON.
Copy the explicitly stated starting place into origin and the explicitly stated target place into destination. Use a verbatim phrase from the request and keep any floor number and wing together, such as "third floor of C5". Use null for omitted or unclear places.
If the target is the user's next scheduled class, set nextClass to true and destination to null. Only set nextClass when the next class is the destination, not if it is merely mentioned.
If the user describes an errand or activity without naming a destination, set destination to null and suggest up to two plausible destinations from this list:
- admission: admissions and applying to the university.
- student-affairs: student services and academic paperwork for enrolled students.
- library: books, reading, and studying.
- clinic: on-campus health care.
- football-field and sports-courts: outdoor exercise and sports.
- exam-halls: exams when the exact room or hall is unspecified. This is never the user's next scheduled class.
For unspecified paperwork, suggest both admission and student-affairs. For a general workout, suggest football-field and sports-courts. Return an empty suggestions array for an explicit destination, next class, or an unrelated request.
Never infer a room, starting point, or directions. Return only the JSON fields.
Examples:
"I'm at Gate 2. Take me to my next class." becomes {"origin":"Gate 2","destination":null,"nextClass":true,"suggestions":[]}.
"I need to get some papers." becomes {"origin":null,"destination":null,"nextClass":false,"suggestions":["admission","student-affairs"]}.
"Take me to the third floor of C5." becomes {"origin":null,"destination":"third floor of C5","nextClass":false,"suggestions":[]}.`;

const words = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export async function interpretCampusDirections(transcript, { provider = createLlmProvider() } = {}) {
  if (provider.name !== 'ollama') return null;
  try {
    const { content } = await provider.chat({
      format, temperature: 0, signal: AbortSignal.timeout(12000),
      messages: [{ role: 'system', content: instructions }, { role: 'user', content: transcript }],
    });
    const { origin, destination, nextClass, suggestions = [] } = JSON.parse(content);
    const utterance = ` ${words(transcript)} `;
    const isExcerpt = (value) => value === null || (typeof value === 'string' && value.length <= 120 &&
      Boolean(words(value)) && utterance.includes(` ${words(value)} `));
    if (!Array.isArray(suggestions) || suggestions.length > 2 || suggestions.some((id) => !campusDestinations.includes(id))) return null;
    if (typeof nextClass !== 'boolean' || (nextClass && destination !== null) ||
        (suggestions.length && (destination !== null || nextClass)) || !isExcerpt(origin) || !isExcerpt(destination) ||
        (!origin && !destination && !nextClass && !suggestions.length)) return null;
    return { origin, destination, nextClass, ...(suggestions.length ? { suggestions: [...new Set(suggestions)] } : {}) };
  } catch {
    return null;
  }
}
