import { now, refuse } from './mockServer.js'

// Fake Google Calendar connection (services/calendarService.js, Menna).
// Rules (116): OAuth only, no calendar password; recurring events for the
// teaching period in the university timezone. The fake "consent page" sends
// the browser straight back to /calendar/callback with a code.

const state = { connected: false, email: null, lastSyncedAt: null, eventsCreated: 0, pendingState: null }

const status = () => ({ provider: 'GOOGLE', connected: state.connected, accountEmail: state.email, lastSyncedAt: state.lastSyncedAt, available: true, unavailableReason: null })

export function getStatus() {
  return status()
}

export function getAuthUrl() {
  state.pendingState = `st-${Date.now()}`
  return { url: `${window.location.origin}/calendar/callback?code=mock-auth-code&state=${state.pendingState}` }
}

export function completeCallback({ code, state: returned }) {
  if (!code) refuse(400, 'ACCESS_DENIED', 'Google did not grant access to your calendar.')
  if (!returned || returned !== state.pendingState) refuse(400, 'INVALID_STATE', 'This sign-in link expired. Start connecting again from My Schedule.')
  Object.assign(state, { connected: true, email: 'salma.farouk@gmail.com', pendingState: null })
  return status()
}

export function sync() {
  if (!state.connected) refuse(409, 'NOT_CONNECTED', 'Connect your Google Calendar first.')
  Object.assign(state, { lastSyncedAt: now(), eventsCreated: 13 })
  return { eventsCreated: state.eventsCreated, lastSyncedAt: state.lastSyncedAt }
}

export function disconnect() {
  Object.assign(state, { connected: false, email: null, lastSyncedAt: null })
  return status()
}
