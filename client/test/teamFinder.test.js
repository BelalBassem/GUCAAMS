import assert from 'node:assert/strict'
import test from 'node:test'
import { appLinkFor, sidebarFor } from '../src/routes/routeConfig.js'
import { ROLES } from '../src/utils/roles.js'
import { notificationTypeMeta, statusMeta, TEAM_STATUS } from '../src/utils/statuses.js'
import {
  cancelReasonLabel,
  formatCourseCode,
  formatStudentMeta,
  toProfile,
  toRequest,
  toTeam,
} from '../src/utils/teamFinder.js'

test('Team Finder routes appear under Campus right after Room Finder for students only', () => {
  for (const role of [ROLES.NORMAL_STUDENT, ROLES.ADVISING_STUDENT]) {
    const campus = sidebarFor(role).find((group) => group.label === 'Campus')
    assert.ok(campus, `Campus group missing for ${role}`)
    const paths = campus.items.map((item) => item.path)
    assert.deepEqual(paths.slice(0, 3), ['/rooms', '/room-bookings', '/teams'])
    assert.equal(appLinkFor('/teams', role), '/teams')
    assert.equal(appLinkFor('/teams/65f000000000000000000001', role), '/teams/65f000000000000000000001')
  }

  for (const role of [ROLES.STAFF, ROLES.ADVISOR, ROLES.COORDINATOR, ROLES.ADMINISTRATOR]) {
    const allPaths = sidebarFor(role).flatMap((group) => group.items.map((item) => item.path))
    assert.ok(!allPaths.includes('/teams'), `Staff role ${role} should not see /teams`)
    assert.equal(appLinkFor('/teams', role), null)
  }
})

test('Team Finder adapters format course codes, profiles, teams, requests and cancel reasons cleanly', () => {
  assert.equal(formatCourseCode('CSEN704'), 'CSEN 704')
  assert.equal(formatCourseCode('DMET 502'), 'DMET 502')

  const boardProfile = toProfile({
    id: 'u1',
    fullName: 'Ahmed Hosny',
    major: 'Computer Science and Engineering',
    semester: 7,
    groupNumber: 3,
    tutorialNumber: 12,
  })
  assert.equal(boardProfile.email, null)
  assert.equal(boardProfile.studentId, null)
  assert.equal(formatStudentMeta(boardProfile), 'CSEN · Semester 7 · Group 3, Tutorial 12')

  const team = toTeam({
    id: 't1',
    courseId: 'c1',
    academicTermId: 'term1',
    leaderId: 'u1',
    capacity: 4,
    memberCount: 2,
    status: TEAM_STATUS.OPEN,
    note: 'Looking for backend help',
    course: { id: 'c1', code: 'CSEN704', name: 'Advanced Computer Lab' },
    members: [
      { id: 'u1', fullName: 'Ahmed Hosny', email: 'ahmed.hosny@student.guc.edu.eg', studentId: '61-1234', isLeader: true },
    ],
  })
  assert.equal(team.openSpots, 2)
  assert.equal(team.course.code, 'CSEN 704')
  assert.equal(team.members[0].email, 'ahmed.hosny@student.guc.edu.eg')

  const req = toRequest({
    id: 'r1',
    kind: 'JOIN',
    status: 'CANCELLED',
    teamId: 't1',
    courseId: 'c1',
    studentId: 'u2',
    cancelReason: 'TEAM_FULL',
    course: { id: 'c1', code: 'CSEN704', name: 'Advanced Computer Lab' },
  })
  assert.equal(cancelReasonLabel(req.cancelReason), 'Team became full')
  assert.equal(statusMeta(TEAM_STATUS.FULL).label, 'Full')
  assert.equal(notificationTypeMeta('TEAM_JOIN_REQUESTED').category, 'TEAMS')
  assert.equal(notificationTypeMeta('TEAM_FULL').category, 'TEAMS')
})
