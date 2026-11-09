import * as fake from '../mocks/dashboard.js'
import apiClient, { mockOr } from './apiClient.js'
import { toStatus } from './authService.js'

// The Coordinator's pending-work dashboard, /dashboard (Loay, 122).
//
// Contract status: PROPOSED with Belal, not agreed. Answers from
// mocks/dashboard.js while VITE_USE_MOCKS=true. Every status is
// system-derived and read-only; the page groups by student type, request
// type and Advisor in the browser.
//
//   pendingItem:  { id, type (PENDING_REQUEST_TYPES value), summary ('CSEN 501 tutorial'),
//                   student: { id, fullName, studentId, studentType },
//                   advisor: { id, fullName, email } | null, submittedAt,
//                   link }   the in-app page where it is decided
//   studentRow:   { id, fullName, studentId, studentType, advisor, workflowStatus (ADVISING_STATUS), blockingStep | null }

// GET /dashboard/pending-work
// Server:   { items: [pendingItem], students: [studentRow] }
// Returns:  { items, students }
export async function getPendingWork() {
  const data = await mockOr(() => fake.getPendingWork(), () => apiClient.get('/dashboard/pending-work'))
  return {
    items: data.items.map((item) => ({ ...item, id: String(item.id ?? item._id) })),
    students: data.students.map((student) => ({ ...student, id: String(student.id ?? student._id), workflowStatus: toStatus(student.workflowStatus) })),
  }
}
