import * as fake from '../mocks/calendar.js'
import apiClient, { mockOr } from './apiClient.js'

// Google Calendar sync for students (req 116): the card on /schedule and the
// /calendar/callback page Google returns to.
//
// Contract status: PROPOSED with Menna, not agreed. Answers from
// mocks/calendar.js while VITE_USE_MOCKS=true. OAuth only: the app never sees
// a calendar password. The server keeps the tokens and creates recurring
// events for the teaching period in the university timezone, each with code,
// name, type, time, room and instructor.
//
//   calendarStatus:
//     { provider ('GOOGLE'), connected, accountEmail | null, lastSyncedAt | null,
//       available,           false until the student's schedule is processed
//       unavailableReason }  why not, or null

const toStatus = (data) => ({
  provider: data.provider ?? 'GOOGLE',
  connected: Boolean(data.connected),
  accountEmail: data.accountEmail ?? null,
  lastSyncedAt: data.lastSyncedAt ?? null,
  available: data.available !== false,
  unavailableReason: data.unavailableReason ?? null,
})

// GET /calendar/status
// Server:   calendarStatus
export async function getCalendarStatus() {
  return toStatus(await mockOr(() => fake.getStatus(), () => apiClient.get('/calendar/status')))
}

// GET /calendar/google/auth-url
// Google's consent page for the signed-in student. The page sends the browser
// there; Google returns to <app>/calendar/callback?code=&state=.
// Server:   { url }
// Errors:   409 SCHEDULE_NOT_PROCESSED
export async function getGoogleAuthUrl() {
  const data = await mockOr(() => fake.getAuthUrl(), () => apiClient.get('/calendar/google/auth-url'))
  return data.url
}

// POST /calendar/google/callback
// Request:  { code, state }   from the callback address
// Server:   calendarStatus   now connected
// Errors:   400 INVALID_STATE (link expired or reused), ACCESS_DENIED (the student refused)
export async function completeGoogleCallback({ code, state }) {
  return toStatus(await mockOr(() => fake.completeCallback({ code, state }), () => apiClient.post('/calendar/google/callback', { code, state })))
}

// POST /calendar/sync
// Creates or replaces the events for the current schedule.
// Server:   { eventsCreated, lastSyncedAt }
// Errors:   409 NOT_CONNECTED, SCHEDULE_NOT_PROCESSED
export async function syncCalendar() {
  return mockOr(() => fake.sync(), () => apiClient.post('/calendar/sync'))
}

// DELETE /calendar
// Disconnects and forgets the tokens. Events already created stay in the
// student's calendar.
// Server:   calendarStatus
export async function disconnectCalendar() {
  return toStatus(await mockOr(() => fake.disconnect(), () => apiClient.delete('/calendar')))
}
