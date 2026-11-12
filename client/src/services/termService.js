import apiClient, { ApiError } from './apiClient.js'
import { TERM_DATE_FIELDS, toTerm } from './offeringService.js'

// Contract status for every function in this file: agreed with Belal, from his
// handoff of 6 Oct 2026 (server/models/termModel.js, controllers/termController.js).
// Writing is for administrators only. getTerms is in offeringService.js, next
// to the toTerm adapter.

const toServerTerm = (values) => ({ name: values.name, ...Object.fromEntries(TERM_DATE_FIELDS.map((field) => [field, values[field]])) })

// GET /terms/:id. Resolve the exact draft term, including older terms.
export async function getTerm(id) {
  const { data } = await apiClient.get(`/terms/${id}`)
  return { ...toTerm(data.term), archived: Boolean(data.term.isArchived) }
}

// The server answers with one message. When it names a date ("teachingEnd: ..."
// from the model, or "teachingEnd must be ..."), it shows next to that date.
function withFieldErrors(error) {
  if (error.status !== 400) return error
  if (/term name must be/i.test(error.message)) {
    const reason = `The server does not accept this season yet. ${error.message}.`
    return new ApiError({ message: reason, status: error.status, fieldErrors: { season: reason }, cause: error })
  }
  const message = error.message.replace(/^.*validation failed: /, '')
  const field = TERM_DATE_FIELDS.find((name) => new RegExp(`\\b${name}\\b`).test(message))
  if (!field) return new ApiError({ message, status: error.status, cause: error })
  const reason = message.replace(new RegExp(`^${field}: `), '')
  return new ApiError({ message: reason, status: error.status, fieldErrors: { [field]: reason }, cause: error })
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
// Creates an academic term with its dates (req 16). It starts not active.
// Takes:    { name ('Winter 2027', 'Summer Round 1 2027': a TERM_SEASONS label and a year), termStart, termEnd, teachingStart, teachingEnd, advisingStart,
//             advisingEnd, scheduleSwapStart, scheduleSwapEnd } (dates as YYYY-MM-DD)
// Request:  the same
// Server:   201 { term }
// Returns:  { term }, in the shape of getTerms
// Errors:   400 the name is not a season the server knows and a year (fieldErrors.season), a start is after its end, or
//           teaching, advising or swap dates fall outside the term (fieldErrors names the date
//           when the message does); 409 "A term with this name already exists"
export function createTerm(values) {
  return send(() => apiClient.post('/terms', toServerTerm(values)))
}

// PATCH /terms/:id
// Updates a term's name and dates (req 17). Same request, response and errors
// as createTerm, plus 404 when the term was archived.
export function updateTerm(id, values) {
  return send(() => apiClient.patch(`/terms/${id}`, toServerTerm(values)))
}

// PATCH /terms/:id
// Switches a term on or off. Switching one on switches every other term off;
// no active term at all is allowed.
// Request:  { isActive }
// Server:   { term }
// Returns:  { term }
export function setTermActive(id, active) {
  return send(() => apiClient.patch(`/terms/${id}`, { isActive: active }))
}
