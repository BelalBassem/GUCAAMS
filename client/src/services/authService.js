import { MOCK_USERS } from '../mocks/users.js'
import apiClient, { USE_MOCKS, mockError, mockResponse } from './apiClient.js'

// Contract status for every function in this file: proposed (Karam).

// POST /auth/login
// Request:  { email, password }
// Response: { token, user: { id, fullName, email, role, ...student fields } }
// Errors:   401 wrong email or password; 403 account inactive
export async function login({ email, password }) {
  if (USE_MOCKS) {
    const user = MOCK_USERS.find((u) => u.email.toLowerCase() === email.trim().toLowerCase())
    if (!user || !password) return mockError('Email or password is incorrect.', 401)
    return mockResponse({ token: `mock-token-${user.id}`, user })
  }
  const { data } = await apiClient.post('/auth/login', { email, password })
  return data
}

// GET /auth/me
// Response: { user }
export async function getCurrentUser() {
  if (USE_MOCKS) {
    return mockResponse({ user: null }, 0)
  }
  const { data } = await apiClient.get('/auth/me')
  return data
}

// POST /auth/logout
// Response: 204
export async function logout() {
  if (USE_MOCKS) return mockResponse(null, 0)
  await apiClient.post('/auth/logout')
  return null
}

// POST /auth/password-reset/request
// Request:  { email }
// Response: 204 (a one-time code is emailed)
export async function requestPasswordReset({ email }) {
  if (USE_MOCKS) return mockResponse(null)
  await apiClient.post('/auth/password-reset/request', { email })
  return null
}

// POST /auth/password-reset/verify
// Request:  { email, code }
// Response: { resetToken }
// Errors:   400 wrong or expired code
export async function verifyResetCode({ email, code }) {
  if (USE_MOCKS) {
    if (code !== '481516') return mockError('That code is wrong or has expired. Request a new one.', 400)
    return mockResponse({ resetToken: 'mock-reset-token' })
  }
  const { data } = await apiClient.post('/auth/password-reset/verify', { email, code })
  return data
}

// POST /auth/password-reset/confirm
// Request:  { resetToken, password }
// Response: 204
export async function resetPassword({ resetToken, password }) {
  if (USE_MOCKS) return mockResponse(null)
  await apiClient.post('/auth/password-reset/confirm', { resetToken, password })
  return null
}
