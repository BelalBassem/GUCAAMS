import apiClient from './apiClient.js'

// Google Calendar sync for students (req 116): the card on /schedule and the
// /calendar/callback page Google returns to.
//
// Contract status: agreed with Menna, read from
// server/controllers/calendarController.js (../CALENDAR_SYNC_HANDOFF.md).
// Always calls the server. Normal and advising students only. OAuth only: the
// student signs in on Google's own page, so the app never sees a calendar
// password. The server keeps an encrypted refresh token and creates one
// recurring event per meeting of the processed schedule for the teaching
// period, in the Africa/Cairo timezone, with code, name, type, time, room and
// instructor. Syncing again replaces the previous events.
//
//   calendarStatus:
//     { provider ('GOOGLE'), connected, accountEmail | null, lastSyncedAt | null,
//       eventsCreated,       events made by the last sync (0 before the first)
//       available,           false until the schedule is processed, or while the
//                            server has no Google settings
//       unavailableReason }  why not, or null
//
// Errors are { error, code }; ApiError carries the code.

// The React Query key of a student's calendarStatus, shared by the card and the callback page.
export const calendarStatusKey = (userId) => ['calendar-status', userId]

// The codes pages react to.
export const CALENDAR_ERRORS = {
  SCHEDULE_NOT_PROCESSED: 'SCHEDULE_NOT_PROCESSED',
  CALENDAR_NOT_CONFIGURED: 'CALENDAR_NOT_CONFIGURED',
  INVALID_STATE: 'INVALID_STATE',
  ACCESS_DENIED: 'ACCESS_DENIED',
  INVALID_CODE: 'INVALID_CODE',
  NOT_CONNECTED: 'NOT_CONNECTED',
  SYNC_IN_PROGRESS: 'SYNC_IN_PROGRESS',
  CALENDAR_UNAVAILABLE: 'CALENDAR_UNAVAILABLE',
}

const toStatus = (data) => ({
  provider: data.provider ?? 'GOOGLE',
  connected: Boolean(data.connected),
  accountEmail: data.accountEmail ?? null,
  lastSyncedAt: data.lastSyncedAt ?? null,
  eventsCreated: data.eventsCreated ?? 0,
  available: data.available !== false,
  unavailableReason: data.unavailableReason ?? null,
})

// GET /calendar/status
// Server:   calendarStatus
export async function getCalendarStatus() {
  const { data } = await apiClient.get('/calendar/status')
  return toStatus(data)
}

// GET /calendar/google/auth-url
// Google's consent page for the signed-in student. The page sends the browser
// there; Google returns to <app>/calendar/callback?code=&state= (the server's
// GOOGLE_REDIRECT_URI). The state expires after 10 minutes.
// Server:   { url }
// Errors:   409 SCHEDULE_NOT_PROCESSED; 503 CALENDAR_NOT_CONFIGURED
export async function getGoogleAuthUrl() {
  const { data } = await apiClient.get('/calendar/google/auth-url')
  return data.url
}

// POST /calendar/google/callback
// Request:  { code, state }   from the callback address. Google's code works once.
// Server:   calendarStatus   now connected
// Errors:   400 INVALID_STATE (expired, forged or another student's link),
//           ACCESS_DENIED (no code, or the calendar permission was unticked), INVALID_CODE
export async function completeGoogleCallback({ code, state }) {
  const { data } = await apiClient.post('/calendar/google/callback', { code, state })
  return toStatus(data)
}

// POST /calendar/sync
// Creates the events for the processed schedule, replacing the previous sync's.
// Server:   { eventsCreated, lastSyncedAt, term }   term is the term's name
// Errors:   409 NOT_CONNECTED (never connected, or access revoked in Google; the
//           connection is then removed), SCHEDULE_NOT_PROCESSED, SYNC_IN_PROGRESS;
//           502 CALENDAR_UNAVAILABLE
export async function syncCalendar() {
  const { data } = await apiClient.post('/calendar/sync')
  return { eventsCreated: data.eventsCreated ?? 0, lastSyncedAt: data.lastSyncedAt ?? null, term: data.term ?? null }
}

// DELETE /calendar
// Disconnects: Google access is revoked and the token forgotten. Events already
// created stay in the student's calendar.
// Server:   calendarStatus   disconnected
export async function disconnectCalendar() {
  const { data } = await apiClient.delete('/calendar')
  return toStatus(data)
}
