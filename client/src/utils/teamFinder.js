import { majorCode } from './formatters.js'
import { TEAM_REQUEST_STATUS, TEAM_STATUS } from './statuses.js'

export { TEAM_REQUEST_STATUS, TEAM_STATUS }

export const TEAM_MIN_SIZE = 2
export const TEAM_MAX_SIZE = 12
export const TEAM_NOTE_MAX = 300

export const TEAM_REQUEST_KIND = {
  JOIN: 'JOIN',
  INVITE: 'INVITE',
}

export const CANCEL_REASON_LABELS = {
  TEAM_FULL: 'Team became full',
  JOINED_A_TEAM: 'Joined another team',
  STOPPED_SEEKING: 'Stopped looking for a team',
  TEAM_CLOSED: 'Team was closed',
  LEFT_COURSE: 'No longer registered in this course',
}

export function cancelReasonLabel(reason) {
  if (!reason) return null
  return CANCEL_REASON_LABELS[reason] ?? reason
}

// 'CSEN 704' from 'CSEN704'.
export function formatCourseCode(code) {
  if (!code) return code ?? ''
  const match = /^([A-Za-z]+)\s*(\d.*)$/.exec(String(code).trim())
  return match ? `${match[1].toUpperCase()} ${match[2]}` : String(code).trim()
}

// 'CSEN · Semester 7 · Group 3, Tutorial 12' (omits fields the server did not send).
export function formatStudentMeta(profile) {
  if (!profile) return ''
  const groupParts = []
  if (profile.groupNumber != null) groupParts.push(`Group ${profile.groupNumber}`)
  if (profile.tutorialNumber != null) groupParts.push(`Tutorial ${profile.tutorialNumber}`)
  return [
    profile.major ? majorCode(profile.major) : null,
    profile.semester != null ? `Semester ${profile.semester}` : null,
    groupParts.length ? groupParts.join(', ') : null,
  ].filter(Boolean).join(' · ')
}

export function toCourse(course) {
  if (!course) return null
  return {
    id: String(course.id ?? course.courseId),
    code: formatCourseCode(course.code),
    name: course.name ?? '',
  }
}

export function toProfile(profile) {
  if (!profile) return null
  return {
    id: String(profile.id ?? profile._id),
    fullName: profile.fullName ?? 'Student',
    major: profile.major ? majorCode(profile.major) : null,
    semester: profile.semester ?? null,
    groupNumber: profile.groupNumber ?? null,
    tutorialNumber: profile.tutorialNumber ?? null,
    studentId: profile.studentId ?? null,
    email: profile.email ?? null,
    joinedAt: profile.joinedAt ?? null,
    isLeader: Boolean(profile.isLeader),
  }
}

export function toTeam(team) {
  if (!team) return null
  return {
    id: String(team.id ?? team._id),
    courseId: String(team.courseId),
    academicTermId: String(team.academicTermId),
    leaderId: String(team.leaderId),
    capacity: Number(team.capacity),
    memberCount: Number(team.memberCount),
    openSpots: Number(team.openSpots ?? Math.max(Number(team.capacity) - Number(team.memberCount), 0)),
    status: team.status,
    note: team.note ?? '',
    revision: Number(team.revision ?? 0),
    isLeader: Boolean(team.isLeader),
    isMine: Boolean(team.isMine),
    createdAt: team.createdAt ?? null,
    course: toCourse(team.course),
    leader: toProfile(team.leader),
    members: Array.isArray(team.members) ? team.members.map(toProfile) : [],
    myPendingRequest: team.myPendingRequest
      ? { id: String(team.myPendingRequest.id), kind: team.myPendingRequest.kind }
      : null,
  }
}

export function toRequest(request) {
  if (!request) return null
  return {
    id: String(request.id ?? request._id),
    kind: request.kind,
    status: request.status,
    teamId: String(request.teamId),
    courseId: String(request.courseId),
    studentId: String(request.studentId),
    message: request.message ?? '',
    createdAt: request.createdAt ?? null,
    decidedAt: request.decidedAt ?? null,
    cancelReason: request.cancelReason ?? null,
    course: toCourse(request.course),
    student: toProfile(request.student),
  }
}
