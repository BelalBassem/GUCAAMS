import { nextId, now, refuse, serverTimetable } from './mockServer.js'
import { SCHEDULE_T11, SCHEDULE_T9 } from './timetable.js'

// Fake whole-schedule swap requests (services/swapRequestService.js, Habiba).
// Rules (35-39): one Open request per student; blocked after the term's swap
// deadline; open requests are anonymous and shown only to students in one of
// the desired groups with the same course set; only the first valid
// completion succeeds, and it swaps both students' whole schedules; only an
// Open request can be withdrawn.
//
// The signed-in normal student is the demo student in group 5, tutorial 7.
// Eligible group ids come from GET /schedule/swap-eligible-groups; an id of
// the form "5:9" (group:tutorial) is read back as group 5, tutorial 9.

const SWAP_DEADLINE = '2026-11-20T23:59:00+02:00'
const OWN_GROUP = { groupNumber: 5, tutorialNumber: 7 }

const groupFromId = (id) => {
  const [, groupNumber, tutorialNumber] = /^(\d+):(\d+)$/.exec(String(id)) ?? []
  return { id: String(id), groupNumber: groupNumber ? Number(groupNumber) : null, tutorialNumber: tutorialNumber ? Number(tutorialNumber) : null }
}

const MINE = [
  { _id: 'sw-11', status: 'WITHDRAWN', currentGroup: OWN_GROUP, desiredGroups: [groupFromId('5:11')], createdAt: '2026-10-02T10:00:00+03:00', completedAt: null, closedAt: '2026-10-03T08:00:00+03:00' },
  { _id: 'sw-07', status: 'EXPIRED', currentGroup: OWN_GROUP, desiredGroups: [groupFromId('5:9'), groupFromId('6:3')], createdAt: '2026-03-01T09:00:00+02:00', completedAt: null, closedAt: '2026-03-15T23:59:00+02:00' },
]

// Other students' open requests that the demo student may take.
const OPEN = [
  { _id: 'sw-31', currentGroup: { groupNumber: 5, tutorialNumber: 9 }, sessions: serverTimetable(SCHEDULE_T9), desiredGroups: [groupFromId('5:7'), groupFromId('5:11')], createdAt: '2026-10-14T13:00:00+03:00' },
  // Taken by someone else a moment ago: completing it is refused.
  { _id: 'sw-32', currentGroup: { groupNumber: 5, tutorialNumber: 11 }, sessions: serverTimetable(SCHEDULE_T11), desiredGroups: [groupFromId('5:7')], createdAt: '2026-10-15T09:20:00+03:00', gone: true },
]

const deadlinePassed = () => Date.now() > Date.parse(SWAP_DEADLINE)
const find = (requestId) => MINE.find((item) => item._id === requestId) ?? refuse(404, 'NOT_FOUND', 'This swap request does not exist.')

export function listMine() {
  return { swapDeadline: SWAP_DEADLINE, requests: MINE }
}

export function createRequest(desiredGroupIds = []) {
  if (deadlinePassed()) refuse(409, 'SWAP_DEADLINE_PASSED', 'The swap deadline has passed.')
  if (MINE.some((item) => item.status === 'OPEN')) refuse(409, 'SWAP_ALREADY_OPEN', 'You already have an open swap request. Withdraw it to make a new one.')
  if (!desiredGroupIds.length) refuse(400, 'NO_GROUPS', 'Pick at least one group you would move to.', { fieldErrors: { desiredGroupIds: 'Pick at least one group.' } })
  const created = { _id: nextId('sw'), status: 'OPEN', currentGroup: OWN_GROUP, desiredGroups: desiredGroupIds.map(groupFromId), createdAt: now(), completedAt: null, closedAt: null }
  MINE.unshift(created)
  return { request: created }
}

export function withdrawRequest(requestId) {
  const item = find(requestId)
  if (item.status !== 'OPEN') refuse(409, 'SWAP_NOT_OPEN', 'Only an open request can be withdrawn.')
  Object.assign(item, { status: 'WITHDRAWN', closedAt: now() })
  return { request: item }
}

export function listOpen() {
  return { requests: OPEN.map((item) => ({ _id: item._id, currentGroup: item.currentGroup, sessions: item.sessions, desiredGroups: item.desiredGroups, createdAt: item.createdAt })) }
}

export function completeRequest(requestId) {
  const index = OPEN.findIndex((item) => item._id === requestId)
  if (index === -1) refuse(409, 'SWAP_NO_LONGER_AVAILABLE', 'This swap is no longer available: it was completed or withdrawn.')
  if (deadlinePassed()) refuse(409, 'SWAP_DEADLINE_PASSED', 'The swap deadline has passed.')
  const item = OPEN[index]
  if (item.gone) {
    OPEN.splice(index, 1)
    refuse(409, 'SWAP_NO_LONGER_AVAILABLE', 'Another student completed this swap first. The list was refreshed.')
  }
  OPEN.splice(index, 1)
  return { request: { _id: item._id, status: 'COMPLETED', completedAt: now() }, newGroup: item.currentGroup }
}
