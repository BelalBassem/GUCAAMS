import apiClient from './apiClient.js'

// Contract status for every function in this file: agreed with Habiba (read
// from server/controllers/preferencesController.js). Every function calls the
// server. Preferences belong to the active term; with no active term the
// server answers 404.
//
//   preferences:
//     { days: { SAT?: 'PREFER' | 'AVOID' | 'DAY_OFF', ... },   a day with no preference is left out
//       timeRanges: [{ id, kind: 'PREFER' | 'AVOID', from: 'HH:mm', to: 'HH:mm' }],
//       groups: ['12', '14'],   study group numbers, in order of preference
//       note,
//       priority: ['day:TUE', 'time:<id>', 'groups', ...],   every preference, most important first
//     }

// The server stores what it is sent and adds its own ids to the time ranges;
// group numbers are numbers in `availableGroups` and text in `groups`.
export const toPreferences = (preferences) => ({
  days: { ...preferences?.days },
  timeRanges: (preferences?.timeRanges ?? []).map(({ id, kind, from, to }) => ({ id, kind, from, to })),
  groups: (preferences?.groups ?? []).map(String),
  note: preferences?.note ?? '',
  priority: preferences?.priority ?? [],
})

const toMine = (data) => ({
  editable: data.editable,
  advisingDeadline: data.advisingDeadline,
  updatedAt: data.updatedAt ?? null,
  availableGroups: (data.availableGroups ?? []).map(String),
  preferences: toPreferences(data.preferences),
})

// GET /preferences/me
// The signed-in advising student's scheduling preferences (req 57).
// Server:   { editable, advisingDeadline, updatedAt, availableGroups: [number], preferences }
// Returns:  {
//   editable,           false once the term's advising period has ended
//   advisingDeadline,   ISO date-time (the term's advisingEnd)
//   updatedAt,          ISO date-time, or null when nothing was submitted yet
//   availableGroups,    group numbers of the published templates for the student's major and semester
//   preferences,
// }
// Errors:   403 not an advising student; 404 no active term
export async function getMyPreferences() {
  const { data } = await apiClient.get('/preferences/me')
  return toMine(data)
}

// PUT /preferences/me
// Request:  { preferences }
// Response: same as getMyPreferences
// Errors:   403 the advising deadline has passed; 400 more than 2 days off,
//           more than 3 groups, or a time range that ends before it starts
export async function saveMyPreferences(preferences) {
  const { data } = await apiClient.put('/preferences/me', { preferences })
  return toMine(data)
}

// GET /students/:studentId/preferences   (User id)
// The latest scheduling preferences an advising student submitted, for
// advisors and coordinators (req 58).
// Returns:  {
//   updatedAt,          ISO date-time of the last submission, or null when
//                       nothing was submitted
//   advisingDeadline,   ISO date-time; the student may submit until then
//   preferences,
// }
// Errors:   403 not an advisor or a coordinator; 404 no active term
export async function getStudentPreferences(studentId) {
  const { data } = await apiClient.get(`/students/${studentId}/preferences`)
  return { updatedAt: data.updatedAt ?? null, advisingDeadline: data.advisingDeadline, preferences: toPreferences(data.preferences) }
}
