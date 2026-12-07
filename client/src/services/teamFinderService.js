import {
  CANCEL_REASON_LABELS,
  cancelReasonLabel,
  formatCourseCode,
  formatStudentMeta,
  TEAM_MAX_SIZE,
  TEAM_MIN_SIZE,
  TEAM_NOTE_MAX,
  TEAM_REQUEST_KIND,
  TEAM_REQUEST_STATUS,
  TEAM_STATUS,
  toCourse,
  toProfile,
  toRequest,
  toTeam,
} from '../utils/teamFinder.js'
import apiClient from './apiClient.js'

// Project Team Finder (Sprint 3). Contract status for every function in this file:
// agreed with Karam (server/controllers/teamFinderService.js and
// server/routes/teamFinderRoutes.js). Every function calls the server.
//
// Errors are { error, code }; apiClient turns them into an ApiError whose
// message is the server's `error` and `code` is the server's error code.

export {
  CANCEL_REASON_LABELS,
  cancelReasonLabel,
  formatCourseCode,
  formatStudentMeta,
  TEAM_MAX_SIZE,
  TEAM_MIN_SIZE,
  TEAM_NOTE_MAX,
  TEAM_REQUEST_KIND,
  TEAM_REQUEST_STATUS,
  TEAM_STATUS,
  toCourse,
  toProfile,
  toRequest,
  toTeam,
}

// GET /teams/courses
// Returns: { term: { id, name }, courses: [{ id, code, name, seeking, team }] }
export async function getTeamCourses() {
  const { data } = await apiClient.get('/teams/courses')
  return {
    term: data.term ? { id: String(data.term.id), name: data.term.name } : null,
    courses: (data.courses ?? []).map((course) => ({
      id: String(course.courseId ?? course.id),
      code: formatCourseCode(course.code),
      name: course.name ?? '',
      seeking: Boolean(course.seeking),
      team: toTeam(course.team),
    })),
  }
}

// GET /teams/courses/:courseId?sameTutorial=true
// Returns: { course, term, me: { teamId, seeking, seekingNote }, teams, seekers }
export async function getCourseTeamBoard(courseId, { sameTutorial = false } = {}) {
  const params = sameTutorial ? { sameTutorial: true } : undefined
  const { data } = await apiClient.get(`/teams/courses/${encodeURIComponent(courseId)}`, { params })
  return {
    course: toCourse(data.course),
    term: data.term ? { id: String(data.term.id), name: data.term.name } : null,
    me: {
      teamId: data.me?.teamId ? String(data.me.teamId) : null,
      seeking: Boolean(data.me?.seeking),
      seekingNote: data.me?.seekingNote ?? '',
    },
    teams: (data.teams ?? []).map(toTeam),
    seekers: (data.seekers ?? []).map((row) => ({
      student: toProfile(row.student),
      note: row.note ?? '',
      since: row.since ?? null,
    })),
  }
}

// GET /teams/me
// Returns: { term, teams, requests: { sent, received } }
export async function getMyTeams() {
  const { data } = await apiClient.get('/teams/me')
  return {
    term: data.term ? { id: String(data.term.id), name: data.term.name } : null,
    teams: (data.teams ?? []).map(toTeam),
    requests: {
      sent: (data.requests?.sent ?? []).map(toRequest),
      received: (data.requests?.received ?? []).map(toRequest),
    },
  }
}

// POST /teams/courses/:courseId/teams { capacity, note? }
// Returns: team
export async function createTeam(courseId, { capacity, note = '' }) {
  const body = { capacity: Number(capacity), note: note.trim() }
  const { data } = await apiClient.post(`/teams/courses/${encodeURIComponent(courseId)}/teams`, body)
  return toTeam(data.team)
}

// PATCH /teams/:teamId { capacity?, note? }
// Returns: team
export async function updateTeam(teamId, { capacity, note }) {
  const body = {}
  if (capacity !== undefined) body.capacity = Number(capacity)
  if (note !== undefined) body.note = note.trim()
  const { data } = await apiClient.patch(`/teams/${encodeURIComponent(teamId)}`, body)
  return toTeam(data.team)
}

// DELETE /teams/:teamId
// Returns: { deleted: true }
export async function deleteTeam(teamId) {
  const { data } = await apiClient.delete(`/teams/${encodeURIComponent(teamId)}`)
  return { deleted: Boolean(data.deleted) }
}

// POST /teams/:teamId/leave
// Returns: { team | null, deleted, newLeaderId }
export async function leaveTeam(teamId) {
  const { data } = await apiClient.post(`/teams/${encodeURIComponent(teamId)}/leave`)
  return {
    team: toTeam(data.team),
    deleted: Boolean(data.deleted),
    newLeaderId: data.newLeaderId ? String(data.newLeaderId) : null,
  }
}

// PUT /teams/courses/:courseId/seeking { note? }
// Returns: { seeking: true, note }
export async function startSeeking(courseId, { note = '' } = {}) {
  const { data } = await apiClient.put(`/teams/courses/${encodeURIComponent(courseId)}/seeking`, { note: note.trim() })
  return { seeking: Boolean(data.seeking), note: data.note ?? '' }
}

// DELETE /teams/courses/:courseId/seeking
// Returns: { seeking: false }
export async function stopSeeking(courseId) {
  const { data } = await apiClient.delete(`/teams/courses/${encodeURIComponent(courseId)}/seeking`)
  return { seeking: Boolean(data.seeking) }
}

// POST /teams/:teamId/requests { message? }
// Returns: request
export async function requestToJoinTeam(teamId, { message = '' } = {}) {
  const { data } = await apiClient.post(`/teams/${encodeURIComponent(teamId)}/requests`, { message: message.trim() })
  return toRequest(data.request)
}

// POST /teams/:teamId/invites { studentId, message? }
// Returns: request
export async function inviteStudentToTeam(teamId, { studentId, message = '' }) {
  const { data } = await apiClient.post(`/teams/${encodeURIComponent(teamId)}/invites`, {
    studentId: String(studentId),
    message: message.trim(),
  })
  return toRequest(data.request)
}

// POST /teams/requests/:requestId/accept
// Returns: { request, team }
export async function acceptTeamRequest(requestId) {
  const { data } = await apiClient.post(`/teams/requests/${encodeURIComponent(requestId)}/accept`)
  return { request: toRequest(data.request), team: toTeam(data.team) }
}

// POST /teams/requests/:requestId/reject
// Returns: request
export async function rejectTeamRequest(requestId) {
  const { data } = await apiClient.post(`/teams/requests/${encodeURIComponent(requestId)}/reject`)
  return toRequest(data.request)
}

// POST /teams/requests/:requestId/withdraw
// Returns: request
export async function withdrawTeamRequest(requestId) {
  const { data } = await apiClient.post(`/teams/requests/${encodeURIComponent(requestId)}/withdraw`)
  return toRequest(data.request)
}

// Query keys, so every page and dialog invalidates the same Team Finder queries.
export const teamFinderKeys = {
  all: ['team-finder'],
  courses: () => ['team-finder', 'courses'],
  board: (courseId, sameTutorial = false) => ['team-finder', 'board', String(courseId), Boolean(sameTutorial)],
  me: () => ['team-finder', 'me'],
}
