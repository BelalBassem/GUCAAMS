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

const STORAGE_KEY = 'acl.session'

export function readSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function writeSession(session) {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage can be unavailable (private mode); the session then lasts for the tab only.
  }
}

// One error shape for every failed request, so pages can show the server's reason.
export class ApiError extends Error {
  constructor({ message, status = 0, code = null, fieldErrors = {}, cause } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    // The server's name for the reason ('ACTIVE_TERM_REQUIRED'), when it sends one.
    this.code = code
    // { fieldName: 'message' } when the server rejects specific fields.
    this.fieldErrors = fieldErrors
    this.cause = cause
  }
}

let onUnauthorized = null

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
  (response) => response,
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
    return Promise.reject(new ApiError({ message, status, code, fieldErrors: body?.fieldErrors ?? body?.errors ?? {}, cause: error }))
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

// Rejects the way a failed request would, for mocking error cases.
export function mockError(message, status = 400, fieldErrors = {}, delay = 350) {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new ApiError({ message, status, fieldErrors })), delay)
  })
}
