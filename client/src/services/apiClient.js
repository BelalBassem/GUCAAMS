import axios from 'axios'

// Single axios instance for the whole app. Pages never import axios; they call
// functions in services/<feature>Service.js, which use this client.
//
// Auth contract status: agreed with Karam. The token from POST /auth/login is
// sent as "Authorization: Bearer <token>" (server/middleware/authMiddleware.js).

// Signing in always goes to the server. This switch only decides what answers
// for endpoints the backend has not delivered yet: fixtures from mocks/ when
// "true", the real (failing) request otherwise. A service function that is
// integrated no longer reads it.
export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true'

// Each tab keeps its own login session, including across page reloads.
const STORAGE_KEY = 'acl.session'

export function readSession() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function writeSession(session) {
  try {
    if (session) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session))
    else sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage may be unavailable in restricted browser contexts.
  }
}

// One error shape for every failed request, so pages can show the server's reason.
export class ApiError extends Error {
  constructor({ message, status = 0, code = null, fieldErrors = {}, details = null, cause } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    // The server's name for the reason ('ACTIVE_TERM_REQUIRED'), when it sends one.
    this.code = code
    // { fieldName: 'message' } when the server rejects specific fields.
    this.fieldErrors = fieldErrors
    // The whole error body, for refusals that carry data (the blockers of a
    // 409 PROCESS_BLOCKED, for example).
    this.details = details
    this.cause = cause
  }
}

let onUnauthorized = null
let onWorkflowMutation = null

export function setWorkflowMutationHandler(handler) {
  onWorkflowMutation = handler
}

// AuthProvider registers a handler that signs the user out when the server
// answers 401 (expired or invalid session), or 403 because the account was
// deactivated while it was signed in.
export function setUnauthorizedHandler(handler) {
  onUnauthorized = handler
}

// What requireAuth answers for a deactivated account (server/middleware/authMiddleware.js).
const DEACTIVATED_MESSAGE = 'Account is deactivated'
const NOTICE_KEY = 'acl.signedOutNotice'

// Why the app signed the user out, for the sign-in page to explain: 'deactivated' or null.
export function readSignedOutNotice() {
  try {
    return sessionStorage.getItem(NOTICE_KEY)
  } catch {
    return null
  }
}

export function clearSignedOutNotice() {
  try {
    sessionStorage.removeItem(NOTICE_KEY)
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api',
  timeout: 15000,
})

apiClient.interceptors.request.use((config) => {
  const token = readSession()?.token
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

apiClient.interceptors.response.use(
  (response) => {
    const { method, url = '' } = response.config
    if (!['get', 'head', 'options'].includes(method) &&
      /\/(advising-schedules|advising-students|mandatory-removal-requests|extra-hours|extra-hours-requests|slot-change-requests|swap-requests|schedule-assignments|graduation-plans|exit-exam-requests|elective-declarations|academic-records|users|terms)(\/|$)/.test(url)) {
      Promise.resolve(onWorkflowMutation?.()).catch(() => {})
    }
    return response
  },
  (error) => {
    const status = error.response?.status ?? 0
    const body = error.response?.data
    // Only a request that carried a session can end it: a refused sign-in is not one.
    const signedIn = Boolean(error.config?.headers?.Authorization)
    const deactivated = status === 403 && body?.error === DEACTIVATED_MESSAGE
    if (signedIn && deactivated) {
      try {
        sessionStorage.setItem(NOTICE_KEY, 'deactivated')
      } catch {
        // The user is still signed out; only the explanation is lost.
      }
    }
    if ((status === 401 || (signedIn && deactivated)) && onUnauthorized) onUnauthorized()

    let message = body?.error || body?.message
    const timedOut = !error.response && ['ECONNABORTED', 'ETIMEDOUT'].includes(error.code)
    if (!message) {
      if (timedOut) message = 'The server took too long to respond. Refresh the page to check the latest state.'
      else if (!error.response) message = "Couldn't reach the server. Check your connection and try again."
      else if (status >= 500) message = 'The server had a problem. Try again in a moment.'
      else message = 'The request could not be completed.'
    }
    const code = body?.code ?? (timedOut ? 'REQUEST_TIMEOUT' : !error.response ? 'NETWORK_ERROR' : null)
    return Promise.reject(new ApiError({ message, status, code, fieldErrors: body?.fieldErrors ?? body?.errors ?? {}, details: body && typeof body === 'object' ? body : null, cause: error }))
  },
)

export default apiClient

// Used by services while an endpoint is not delivered: resolves with a copy of
// the fixture after a short delay, so loading states are visible.
export function mockResponse(data, delay = 350) {
  return new Promise((resolve) => {
    setTimeout(() => resolve(structuredClone(data)), delay)
  })
}

// Runs a fake endpoint from mocks/ after a short delay. The handler returns
// what the server would send, or throws an ApiError the way the server would
// refuse (see refuse() in mocks/mockServer.js). Services pass the result
// through the same adapter as the real response.
export function mockRequest(handler, delay = 350) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(structuredClone(handler()))
      } catch (error) {
        reject(error instanceof ApiError ? error : new ApiError({ message: error.message, status: 500, cause: error }))
      }
    }, delay)
  })
}

// The response body of an endpoint that is not delivered yet: the fake from
// mocks/ while mocks are on, the real request otherwise.
//   const data = await mockOr(() => fake.getSchedule(id), () => apiClient.get(`/advising-schedules/${id}`))
// To integrate, replace the call with: const { data } = await apiClient.get(...)
export function mockOr(handler, request) {
  return USE_MOCKS ? mockRequest(handler) : request().then(({ data }) => data)
}

// Rejects the way a failed request would, for mocking error cases.
export function mockError(message, status = 400, fieldErrors = {}, delay = 350) {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new ApiError({ message, status, fieldErrors })), delay)
  })
}
