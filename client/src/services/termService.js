import apiClient, { ApiError } from './apiClient.js'
import { toTerm } from './offeringService.js'

// Contract status for every function in this file: agreed with Belal (read
// from server/controllers/termController.js and models/termModel.js).
// The term endpoints are for administrators only. getTerms is in
// offeringService.js, next to the toTerm adapter.

const DATE_FIELDS = ['registrationStart', 'registrationEnd', 'advisingStart', 'advisingEnd', 'scheduleSwapStart', 'scheduleSwapEnd']

const toServerTerm = (values) => ({ name: values.name, ...Object.fromEntries(DATE_FIELDS.map((field) => [field, values[field]])) })

// The model answers "AcademicTerm validation failed: registrationEnd:
// Registration end must be on or after its start". Keep the reason only, and
// attach it to the field it names.
function withFieldErrors(error) {
  const match = /validation failed: (\w+): (.+)$/.exec(error.message)
  if (!match) return error
  const [, field, message] = match
  return new ApiError({ message, status: error.status, fieldErrors: { [field]: message }, cause: error })
}

async function send(request) {
  try {
    const { data } = await request()
    return { term: toTerm(data.term) }
  } catch (error) {
    throw withFieldErrors(error)
  }
}

// POST /terms
// Creates an academic term with its three windows (req 16).
// Takes:    { name ('Winter 2026'), ...the six dates as YYYY-MM-DD }
// Request:  the same
// Server:   201 { term }
// Returns:  { term: { id, name, active, ...the six dates } }
// Errors:   400 a window ends before it starts (fieldErrors names the end date);
//           409 "A term with this name already exists"
export function createTerm(values) {
  return send(() => apiClient.post('/terms', toServerTerm(values)))
}

// PATCH /terms/:id
// Updates a term's name and windows (req 17). Same request, response and errors
// as createTerm, plus 404 when the term was archived.
export function updateTerm(id, values) {
  return send(() => apiClient.patch(`/terms/${id}`, toServerTerm(values)))
}
