import { mockUserIdFor } from '../mocks/users.js'
import { MOCK_PREFERENCES, NO_PREFERENCES } from '../mocks/preferences.js'
import apiClient, { USE_MOCKS, mockResponse, readSession } from './apiClient.js'

// Contract status for every function in this file: proposed (Habiba).

// Mock mode keeps saved preferences in memory, so they survive moving between
// pages (not a browser refresh).
const mockStore = structuredClone(MOCK_PREFERENCES)
const mockUserId = () => mockUserIdFor(readSession()?.user)

// GET /preferences/me
// The signed-in advising student's scheduling preferences (req 57).
// Response: {
//   editable,           false once the advising deadline has passed
//   advisingDeadline,   ISO date-time
//   updatedAt,          ISO date-time, or null when nothing was submitted yet
//   availableGroups,    group numbers the student may ask for (['T9', 'T11'])
//   preferences: {
//     days: { SAT?: 'PREFER' | 'AVOID' | 'DAY_OFF', ... },   a day with no preference is left out
//     timeRanges: [{ id, kind: 'PREFER' | 'AVOID', from: 'HH:mm', to: 'HH:mm' }],
//     groups: ['T12', 'T14'],   in order of preference
//     note,
//     priority: ['day:TUE', 'time:<id>', 'groups', ...],   every preference, most important first
//   },
// }
export async function getMyPreferences() {
  if (USE_MOCKS) {
    return mockResponse(mockStore[mockUserId()] ?? NO_PREFERENCES)
  }
  const { data } = await apiClient.get('/preferences/me')
  return data
}

// PUT /preferences/me
// Request:  the `preferences` object above
// Response: same as getMyPreferences
// Errors:   403 the advising deadline has passed; 400 with fieldErrors
export async function saveMyPreferences(preferences) {
  if (USE_MOCKS) {
    const id = mockUserId()
    mockStore[id] = { ...(mockStore[id] ?? NO_PREFERENCES), preferences, updatedAt: new Date().toISOString() }
    return mockResponse(mockStore[id])
  }
  const { data } = await apiClient.put('/preferences/me', preferences)
  return data
}

// GET /students/:studentId/preferences
// The latest scheduling preferences an advising student submitted, for
// advisors and coordinators (req 58).
// Response: {
//   updatedAt,          ISO date-time of the last submission, or null when
//                       nothing was submitted
//   advisingDeadline,   ISO date-time; the student may submit until then
//   preferences,        same object as in getMyPreferences
// }
export async function getStudentPreferences(studentId) {
  if (USE_MOCKS) {
    const { updatedAt, advisingDeadline, preferences } = mockStore[studentId] ?? NO_PREFERENCES
    return mockResponse({ updatedAt, advisingDeadline, preferences })
  }
  const { data } = await apiClient.get(`/students/${studentId}/preferences`)
  return data
}
