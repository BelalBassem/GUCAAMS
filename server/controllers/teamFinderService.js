import Joi from 'joi';
import mongoose from 'mongoose';
import Team, { TEAM_MAX_SIZE, TEAM_MIN_SIZE } from '../models/teamModel.js';
import TeamMembership from '../models/teamMembershipModel.js';
import TeamSeeker from '../models/teamSeekerModel.js';
import TeamRequest from '../models/teamRequestModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import { readAssignedSchedule } from './generatedScheduleReadService.js';
import { advisingStudentView } from './scheduleController.js';
import {
  notifyTeamFull, notifyTeamInviteAccepted, notifyTeamInviteDeclined, notifyTeamInviteReceived,
  notifyTeamJoinAccepted, notifyTeamJoinRejected, notifyTeamJoinRequested,
} from '../config/notifications.js';

// Team Finder (Sprint 3, Karam). Students who take the same course in the active term
// build project teams: a team posts open places, a student without a team posts that
// they are looking for one, and either side asks the other (JOIN request / INVITE).
//
// Who takes a course is read the same way as the student's "my courses" page: a normal
// student's assigned group and declared electives, or an advising student's Ready or
// Processed advising schedule. Every write runs in one transaction; the unique
// TeamMembership index keeps one team per student, course and term.

export const teamError = (status, code, message) => Object.assign(new Error(message), { status, code });
const idOf = (value) => String(value?._id ?? value);
const sameId = (a, b) => a != null && b != null && idOf(a) === idOf(b);
const STUDENT_ROLES = ['normal_student', 'advising_student'];

// --- Course and term readers (mocked in tests) -------------------------------------------

export const teamCourseReader = {
  async activeTerm() {
    const term = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).lean();
    if (!term) throw teamError(404, 'NO_ACTIVE_TERM', 'No active academic term found');
    return term;
  },
  // The courses the student takes in the term: [{ courseId, code, name }].
  async coursesOf(student, term) {
    const list = (courses) => courses.map((course) => ({ courseId: idOf(course.courseId), code: course.code, name: course.name }));
    if (student.role === 'advising_student') {
      try {
        return list((await advisingStudentView(student, student, idOf(term._id))).courses);
      } catch (error) {
        if (error.status === 404) return []; // No Ready or Processed advising schedule yet.
        throw error;
      }
    }
    if (student.role !== 'normal_student') return [];
    const schedule = await readAssignedSchedule(student._id, { term, allowUnassigned: true });
    return schedule ? list(schedule.courses) : [];
  },
};

export async function inTransaction(work) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

// --- Validation ----------------------------------------------------------------------------

const note = Joi.string().trim().max(300).allow('');
const capacity = Joi.number().integer().strict().min(TEAM_MIN_SIZE).max(TEAM_MAX_SIZE);
const objectId = Joi.string().custom((value, helpers) => (mongoose.isObjectIdOrHexString(value) ? value : helpers.error('any.invalid')));
const schemas = {
  createTeam: Joi.object({ capacity: capacity.required(), note }).unknown(false),
  updateTeam: Joi.object({ capacity, note }).min(1).unknown(false),
  seeking: Joi.object({ note }).unknown(false),
  join: Joi.object({ message: note }).unknown(false),
  invite: Joi.object({ studentId: objectId.required(), message: note }).unknown(false),
  board: Joi.object({ sameTutorial: Joi.boolean().truthy('true').falsy('false') }).unknown(false),
};

function validate(schema, input, code = 'INVALID_REQUEST') {
  const { error, value } = schema.validate(input ?? {}, { convert: true });
  if (error) throw teamError(400, code, error.details[0].message);
  return value;
}

function checkId(id, label) {
  if (!mongoose.isObjectIdOrHexString(id)) throw teamError(400, 'INVALID_ID', `Invalid ${label} ID`);
}

// --- Shared reads ----------------------------------------------------------------------------

async function courseContext(student, courseId) {
  checkId(courseId, 'course');
  const term = await teamCourseReader.activeTerm();
  const courses = await teamCourseReader.coursesOf(student, term);
  const course = courses.find((row) => row.courseId === String(courseId).toLowerCase());
  if (!course) throw teamError(403, 'NOT_IN_COURSE', 'You are not registered in this course this term');
  return { term, course, courses };
}

async function loadTeam(teamId, session = null) {
  checkId(teamId, 'team');
  const team = await Team.findOne({ _id: teamId }).session(session).lean();
  if (!team) throw teamError(404, 'TEAM_NOT_FOUND', 'Team not found');
  return team;
}

// Teams of an earlier term are history: nobody can change them.
async function activeTermOf(team) {
  const term = await teamCourseReader.activeTerm();
  if (!sameId(team.academicTerm, term._id)) throw teamError(409, 'TERM_CLOSED', 'This team belongs to a term that is no longer active');
  return term;
}

const isMember = (team, studentId) => team.members.some((member) => sameId(member.student, studentId));
const isFull = (team) => team.status === 'FULL' || team.members.length >= team.capacity;

export function teamSummary(team) {
  return {
    id: idOf(team._id), courseId: idOf(team.course), academicTermId: idOf(team.academicTerm), leaderId: idOf(team.leader),
    capacity: team.capacity, memberCount: team.members.length, openSpots: Math.max(team.capacity - team.members.length, 0),
    status: team.status, note: team.note ?? '', revision: team.revision ?? 0,
  };
}

export function requestView(request) {
  return {
    id: idOf(request._id), kind: request.kind, status: request.status, teamId: idOf(request.team), courseId: idOf(request.course),
    studentId: idOf(request.student), message: request.message ?? '', createdAt: request.createdAt ?? null,
    decidedAt: request.decidedAt ?? null, cancelReason: request.cancelReason ?? null,
  };
}

// What other students see: never the email (shown only inside the same team).
async function profiles(studentIds, term, { withContact = false } = {}) {
  const ids = [...new Set(studentIds.map(idOf))];
  if (!ids.length) return new Map();
  const [users, assignments] = await Promise.all([
    User.find({ _id: { $in: ids } }).select('fullName studentId email major currentSemester').populate('major', 'code name').lean(),
    StudentSchedule.find({ academicTerm: term._id, student: { $in: ids } }).select('student groupNumber tutorialNumber').lean(),
  ]);
  const groups = new Map(assignments.map((row) => [idOf(row.student), row]));
  return new Map(users.map((user) => {
    const group = groups.get(idOf(user._id));
    return [idOf(user._id), {
      id: idOf(user._id), fullName: user.fullName, major: user.major?.code ?? user.major?.name ?? null,
      semester: user.currentSemester ?? null, groupNumber: group?.groupNumber ?? null, tutorialNumber: group?.tutorialNumber ?? null,
      ...(withContact ? { studentId: user.studentId ?? null, email: user.email } : {}),
    }];
  }));
}

// --- Shared writes (inside a transaction) -----------------------------------------------------

async function cancelPending(filter, reason, session, now) {
  await TeamRequest.updateMany({ ...filter, status: 'PENDING' },
    { $set: { status: 'CANCELLED', cancelReason: reason, decidedAt: now } }, { session });
}

// A student who joins a team in a course stops looking in that course.
async function afterJoin(studentId, termId, courseId, session, now) {
  await TeamSeeker.deleteOne({ student: studentId, academicTerm: termId, course: courseId }, { session });
  await cancelPending({ student: studentId, academicTerm: termId, course: courseId }, 'JOINED_A_TEAM', session, now);
}

// Removes one member. The last member leaving deletes the team; a leaving leader hands
// over to the member who joined earliest. Returns { team, deleted, newLeaderId }.
async function removeMember(team, studentId, session, now) {
  const others = team.members.filter((member) => !sameId(member.student, studentId));
  await TeamMembership.deleteOne({ team: team._id, student: studentId }, { session });
  if (!others.length) {
    const result = await Team.deleteOne({ _id: team._id, revision: team.revision }, { session });
    if (!result.deletedCount) throw teamError(409, 'TEAM_CHANGED', 'The team changed; refresh and try again');
    await cancelPending({ team: team._id }, 'TEAM_CLOSED', session, now);
    return { team: null, deleted: true, newLeaderId: null };
  }
  const leaderLeft = sameId(team.leader, studentId);
  const earliest = [...others].sort((a, b) => (new Date(a.joinedAt) - new Date(b.joinedAt)) || idOf(a.student).localeCompare(idOf(b.student)))[0];
  const leader = leaderLeft ? earliest.student : team.leader;
  const updated = await Team.findOneAndUpdate({ _id: team._id, revision: team.revision },
    { $set: { members: others, leader, status: others.length >= team.capacity ? 'FULL' : 'OPEN' }, $inc: { revision: 1 } },
    { new: true, session });
  if (!updated) throw teamError(409, 'TEAM_CHANGED', 'The team changed; refresh and try again');
  return { team: updated, deleted: false, newLeaderId: leaderLeft ? idOf(leader) : null };
}

// A student who no longer takes a course leaves its team, loses its seeker post and its
// pending requests and invites. Runs when the student opens Team Finder.
async function dropStaleCourses(student, term, courses) {
  const taken = new Set(courses.map((row) => row.courseId));
  const stale = (row) => !taken.has(idOf(row.course));
  const filter = { student: student._id, academicTerm: term._id };
  const [memberships, seekers, pending] = await Promise.all([
    TeamMembership.find(filter).lean(),
    TeamSeeker.find(filter).lean(),
    TeamRequest.find({ ...filter, status: 'PENDING' }).lean(),
  ]);
  const now = new Date();
  for (const membership of memberships.filter(stale)) {
    await inTransaction(async (session) => {
      const team = await Team.findOne({ _id: membership.team }).session(session).lean();
      if (team && isMember(team, student._id)) return removeMember(team, student._id, session, now);
      return TeamMembership.deleteOne({ _id: membership._id }, { session }); // Row of a team that is gone.
    });
  }
  const staleSeekers = seekers.filter(stale).map((row) => row._id);
  if (staleSeekers.length) await TeamSeeker.deleteMany({ _id: { $in: staleSeekers } });
  const staleRequests = pending.filter(stale).map((row) => row._id);
  if (staleRequests.length) {
    await TeamRequest.updateMany({ _id: { $in: staleRequests }, status: 'PENDING' },
      { $set: { status: 'CANCELLED', cancelReason: 'LEFT_COURSE', decidedAt: now } });
  }
}

// --- Reads -------------------------------------------------------------------------------------

// GET /api/teams/courses - TF-1
export async function listMyCourses(student) {
  const term = await teamCourseReader.activeTerm();
  const courses = await teamCourseReader.coursesOf(student, term);
  await dropStaleCourses(student, term, courses);
  const filter = { student: student._id, academicTerm: term._id };
  const [memberships, seekers] = await Promise.all([TeamMembership.find(filter).lean(), TeamSeeker.find(filter).lean()]);
  const teams = memberships.length ? await Team.find({ _id: { $in: memberships.map((row) => row.team) } }).lean() : [];
  const teamOf = new Map(teams.map((team) => [idOf(team.course), team]));
  const seeking = new Set(seekers.map((row) => idOf(row.course)));
  return {
    term: { id: idOf(term._id), name: term.name },
    courses: courses.map((course) => {
      const team = teamOf.get(course.courseId);
      return {
        courseId: course.courseId, code: course.code, name: course.name, seeking: seeking.has(course.courseId),
        team: team ? { ...teamSummary(team), isLeader: sameId(team.leader, student._id) } : null,
      };
    }),
  };
}

// GET /api/teams/courses/:courseId?sameTutorial=true - TF-4
export async function getCourseBoard(student, courseId, query) {
  const { sameTutorial = false } = validate(schemas.board, query, 'INVALID_QUERY');
  const { term, course } = await courseContext(student, courseId);
  const scope = { academicTerm: term._id, course: course.courseId };
  const [teams, seekers, membership, pending, ownGroup] = await Promise.all([
    Team.find({ ...scope, status: 'OPEN' }).sort({ createdAt: -1 }).lean(),
    TeamSeeker.find(scope).sort({ createdAt: -1 }).lean(),
    TeamMembership.findOne({ ...scope, student: student._id }).lean(),
    TeamRequest.find({ ...scope, student: student._id, status: 'PENDING' }).lean(),
    sameTutorial ? StudentSchedule.findOne({ academicTerm: term._id, student: student._id }).lean() : null,
  ]);
  if (sameTutorial && !ownGroup) {
    throw teamError(409, 'TUTORIAL_FILTER_UNAVAILABLE', 'The same-tutorial filter needs an assigned tutorial group');
  }
  const people = await profiles([...teams.flatMap((team) => team.members.map((member) => member.student)), ...seekers.map((row) => row.student)], term);
  const inMyTutorial = (profile) => !sameTutorial || (profile?.groupNumber === ownGroup.groupNumber && profile?.tutorialNumber === ownGroup.tutorialNumber);
  const pendingByTeam = new Map(pending.map((row) => [idOf(row.team), row]));
  const mySeeker = seekers.find((row) => sameId(row.student, student._id));

  const teamRows = teams
    .map((team) => ({ team, members: team.members.map((member) => people.get(idOf(member.student))).filter(Boolean) }))
    .filter(({ members }) => members.some(inMyTutorial))
    .map(({ team, members }) => {
      const request = pendingByTeam.get(idOf(team._id));
      return {
        ...teamSummary(team), leader: people.get(idOf(team.leader)) ?? null, members, createdAt: team.createdAt ?? null,
        isMine: sameId(membership?.team, team._id),
        myPendingRequest: request ? { id: idOf(request._id), kind: request.kind } : null,
      };
    });
  const seekerRows = seekers
    .filter((row) => !sameId(row.student, student._id))
    .map((row) => ({ student: people.get(idOf(row.student)) ?? null, note: row.note ?? '', since: row.createdAt ?? null }))
    .filter((row) => row.student && inMyTutorial(row.student));

  return {
    course: { id: course.courseId, code: course.code, name: course.name },
    term: { id: idOf(term._id), name: term.name },
    me: { teamId: membership ? idOf(membership.team) : null, seeking: Boolean(mySeeker), seekingNote: mySeeker?.note ?? null },
    teams: teamRows,
    seekers: seekerRows,
  };
}

// GET /api/teams/me - TF-8
export async function getMyTeams(student) {
  const term = await teamCourseReader.activeTerm();
  await dropStaleCourses(student, term, await teamCourseReader.coursesOf(student, term));
  const memberships = await TeamMembership.find({ student: student._id, academicTerm: term._id }).lean();
  const teams = memberships.length ? await Team.find({ _id: { $in: memberships.map((row) => row.team) } }).lean() : [];
  const ledIds = teams.filter((team) => sameId(team.leader, student._id)).map((team) => team._id);
  const requests = await TeamRequest.find({ academicTerm: term._id, $or: [{ student: student._id }, { team: { $in: ledIds } }] })
    .sort({ createdAt: -1 }).lean();
  const courseIds = [...new Set([...teams.map((team) => idOf(team.course)), ...requests.map((row) => idOf(row.course))])];
  const [courses, members, others] = await Promise.all([
    courseIds.length ? Course.find({ _id: { $in: courseIds } }).select('code name').lean() : [],
    profiles(teams.flatMap((team) => team.members.map((member) => member.student)), term, { withContact: true }),
    profiles(requests.map((row) => row.student), term),
  ]);
  const courseOf = new Map(courses.map((course) => [idOf(course._id), { id: idOf(course._id), code: course.code, name: course.name }]));
  const led = new Set(ledIds.map(idOf));
  const sent = [];
  const received = [];
  for (const request of requests) {
    const mine = sameId(request.student, student._id);
    const row = { ...requestView(request), course: courseOf.get(idOf(request.course)) ?? null, student: others.get(idOf(request.student)) ?? null };
    // JOIN: the student sent it, the leader received it. INVITE: the other way round.
    const sentByMe = request.kind === 'JOIN' ? mine : !mine && led.has(idOf(request.team));
    (sentByMe ? sent : received).push(row);
  }
  return {
    term: { id: idOf(term._id), name: term.name },
    teams: teams.map((team) => ({
      ...teamSummary(team), course: courseOf.get(idOf(team.course)) ?? null, isLeader: sameId(team.leader, student._id),
      members: team.members.map((member) => ({ ...members.get(idOf(member.student)), joinedAt: member.joinedAt,
        isLeader: sameId(member.student, team.leader) })),
    })),
    requests: { sent, received },
  };
}

// --- Teams ---------------------------------------------------------------------------------------

// POST /api/teams/courses/:courseId/teams { capacity, note? } - TF-2
export async function createTeam(student, courseId, body) {
  const value = validate(schemas.createTeam, body);
  const { term, course } = await courseContext(student, courseId);
  const now = new Date();
  const teamId = new mongoose.Types.ObjectId();
  const team = await inTransaction(async (session) => {
    try {
      await TeamMembership.create([{ academicTerm: term._id, course: course.courseId, student: student._id, team: teamId }], { session });
    } catch (error) {
      if (error.code === 11000) throw teamError(409, 'ALREADY_IN_TEAM', 'You are already in a team for this course');
      throw error;
    }
    const [created] = await Team.create([{
      _id: teamId, academicTerm: term._id, course: course.courseId, leader: student._id, capacity: value.capacity,
      note: value.note ?? '', members: [{ student: student._id, joinedAt: now }], status: 'OPEN', revision: 0,
    }], { session });
    await afterJoin(student._id, term._id, course.courseId, session, now);
    return created.toObject ? created.toObject() : created;
  });
  return { team: teamSummary(team) };
}

function assertLeader(team, student) {
  if (!sameId(team.leader, student._id)) throw teamError(403, 'NOT_TEAM_LEADER', 'Only the team leader can do this');
}

// PATCH /api/teams/:teamId { capacity?, note? } - TF-2/TF-9. Lowering the size to the member
// count fills the team; raising a full team reopens it.
export async function updateTeam(student, teamId, body) {
  const value = validate(schemas.updateTeam, body);
  await activeTermOf(await loadTeam(teamId));
  const now = new Date();
  const updated = await inTransaction(async (session) => {
    const team = await loadTeam(teamId, session);
    assertLeader(team, student);
    const size = value.capacity ?? team.capacity;
    if (size < team.members.length) {
      throw teamError(409, 'CAPACITY_BELOW_MEMBERS', `The team already has ${team.members.length} members`);
    }
    const status = team.members.length >= size ? 'FULL' : 'OPEN';
    const set = { capacity: size, status, ...(value.note !== undefined ? { note: value.note } : {}) };
    const saved = await Team.findOneAndUpdate({ _id: team._id, revision: team.revision }, { $set: set, $inc: { revision: 1 } }, { new: true, session });
    if (!saved) throw teamError(409, 'TEAM_CHANGED', 'The team changed; refresh and try again');
    if (status === 'FULL') await cancelPending({ team: team._id }, 'TEAM_FULL', session, now);
    return saved;
  });
  return { team: teamSummary(updated) };
}

// DELETE /api/teams/:teamId - TF-9 (leader closes the team)
export async function deleteTeam(student, teamId) {
  await activeTermOf(await loadTeam(teamId));
  const now = new Date();
  await inTransaction(async (session) => {
    const team = await loadTeam(teamId, session);
    assertLeader(team, student);
    const result = await Team.deleteOne({ _id: team._id, revision: team.revision }, { session });
    if (!result.deletedCount) throw teamError(409, 'TEAM_CHANGED', 'The team changed; refresh and try again');
    await TeamMembership.deleteMany({ team: team._id }, { session });
    await cancelPending({ team: team._id }, 'TEAM_CLOSED', session, now);
  });
  return { deleted: true };
}

// POST /api/teams/:teamId/leave - TF-9
export async function leaveTeam(student, teamId) {
  await activeTermOf(await loadTeam(teamId));
  const result = await inTransaction(async (session) => {
    const team = await loadTeam(teamId, session);
    if (!isMember(team, student._id)) throw teamError(403, 'NOT_TEAM_MEMBER', 'You are not a member of this team');
    return removeMember(team, student._id, session, new Date());
  });
  return { team: result.team ? teamSummary(result.team) : null, deleted: result.deleted, newLeaderId: result.newLeaderId };
}

// --- Seeking -------------------------------------------------------------------------------------

// PUT /api/teams/courses/:courseId/seeking { note? } - TF-3 (creates or updates the post)
export async function startSeeking(student, courseId, body) {
  const value = validate(schemas.seeking, body);
  const { term, course } = await courseContext(student, courseId);
  const scope = { student: student._id, academicTerm: term._id, course: course.courseId };
  const seeker = await inTransaction(async (session) => {
    if (await TeamMembership.findOne(scope).session(session).lean()) {
      throw teamError(409, 'ALREADY_IN_TEAM', 'You are already in a team for this course');
    }
    return TeamSeeker.findOneAndUpdate(scope, { $set: { note: value.note ?? '' } },
      { new: true, upsert: true, setDefaultsOnInsert: true, session });
  });
  return { seeking: true, note: seeker?.note ?? value.note ?? '' };
}

// DELETE /api/teams/courses/:courseId/seeking - TF-9. Pending invites to the student close.
export async function stopSeeking(student, courseId) {
  checkId(courseId, 'course');
  const term = await teamCourseReader.activeTerm();
  const scope = { student: student._id, academicTerm: term._id, course: courseId };
  await inTransaction(async (session) => {
    await TeamSeeker.deleteOne(scope, { session });
    await cancelPending({ ...scope, kind: 'INVITE' }, 'STOPPED_SEEKING', session, new Date());
  });
  return { seeking: false };
}

// --- Requests and invites ------------------------------------------------------------------------

function duplicatePending(error) {
  if (error.code === 11000) {
    return teamError(409, 'REQUEST_ALREADY_PENDING', 'There is already a pending request or invite between you and this team');
  }
  return error;
}

function assertOpen(team) {
  if (isFull(team)) throw teamError(409, 'TEAM_FULL', 'This team is already full');
}

// POST /api/teams/:teamId/requests { message? } - TF-5
export async function requestToJoin(student, teamId, body) {
  const value = validate(schemas.join, body);
  const found = await loadTeam(teamId);
  await activeTermOf(found);
  const { term, course } = await courseContext(student, found.course);
  const request = await inTransaction(async (session) => {
    const team = await loadTeam(teamId, session);
    if (await TeamMembership.findOne({ student: student._id, academicTerm: term._id, course: course.courseId }).session(session).lean()) {
      throw teamError(409, 'ALREADY_IN_TEAM', 'You are already in a team for this course');
    }
    assertOpen(team);
    try {
      const [created] = await TeamRequest.create([{
        team: team._id, academicTerm: term._id, course: course.courseId, student: student._id, kind: 'JOIN',
        createdBy: student._id, message: value.message ?? '', status: 'PENDING',
      }], { session });
      return { request: created.toObject ? created.toObject() : created, leader: team.leader };
    } catch (error) { throw duplicatePending(error); }
  });
  await notifyTeamJoinRequested(request.leader, student, course.code);
  return { request: requestView(request.request) };
}

// POST /api/teams/:teamId/invites { studentId, message? } - TF-7 (only students who are seeking)
export async function inviteStudent(leader, teamId, body) {
  const value = validate(schemas.invite, body);
  const found = await loadTeam(teamId);
  const term = await activeTermOf(found);
  assertLeader(found, leader);
  const { course } = await courseContext(leader, found.course);
  if (sameId(value.studentId, leader._id)) throw teamError(400, 'INVALID_REQUEST', 'You cannot invite yourself');
  const target = await User.findOne({ _id: value.studentId, role: { $in: STUDENT_ROLES }, isActive: true }).lean();
  if (!target) throw teamError(404, 'STUDENT_NOT_FOUND', 'Student not found');
  const theirCourses = await teamCourseReader.coursesOf(target, term);
  if (!theirCourses.some((row) => row.courseId === course.courseId)) {
    throw teamError(409, 'STUDENT_NOT_IN_COURSE', 'This student is not registered in the course this term');
  }
  const request = await inTransaction(async (session) => {
    const team = await loadTeam(teamId, session);
    assertLeader(team, leader);
    assertOpen(team);
    const scope = { student: target._id, academicTerm: term._id, course: course.courseId };
    if (isMember(team, target._id) || await TeamMembership.findOne(scope).session(session).lean()) {
      throw teamError(409, 'ALREADY_IN_TEAM', 'This student is already in a team for this course');
    }
    if (!await TeamSeeker.findOne(scope).session(session).lean()) {
      throw teamError(409, 'STUDENT_NOT_SEEKING', 'This student is not looking for a team in this course');
    }
    try {
      const [created] = await TeamRequest.create([{
        team: team._id, academicTerm: term._id, course: course.courseId, student: target._id, kind: 'INVITE',
        createdBy: leader._id, message: value.message ?? '', status: 'PENDING',
      }], { session });
      return created.toObject ? created.toObject() : created;
    } catch (error) { throw duplicatePending(error); }
  });
  await notifyTeamInviteReceived(target._id, leader, course.code);
  return { request: requestView(request) };
}

// Loads a request the student is part of (as the student or the current leader). Anyone
// else gets 404 so requests of other teams stay private.
async function loadRequest(requestId, student) {
  checkId(requestId, 'request');
  const request = await TeamRequest.findOne({ _id: requestId }).lean();
  if (!request) throw teamError(404, 'REQUEST_NOT_FOUND', 'Request not found');
  const team = await Team.findOne({ _id: request.team }).lean();
  if (!sameId(request.student, student._id) && !sameId(team?.leader, student._id)) {
    throw teamError(404, 'REQUEST_NOT_FOUND', 'Request not found');
  }
  if (request.status !== 'PENDING') throw teamError(409, 'REQUEST_NOT_PENDING', `This request is already ${request.status.toLowerCase()}`);
  if (!team) throw teamError(409, 'REQUEST_NOT_PENDING', 'This team no longer exists');
  return { request, team };
}

async function courseCode(courseId) {
  try {
    return (await Course.findById(courseId).select('code').lean())?.code ?? 'course';
  } catch {
    return 'course';
  }
}

async function decide(requestId, actorId, status, session, now) {
  const decided = await TeamRequest.findOneAndUpdate({ _id: requestId, status: 'PENDING' },
    { $set: { status, decidedBy: actorId, decidedAt: now } }, { new: true, session });
  if (!decided) throw teamError(409, 'REQUEST_NOT_PENDING', 'This request was already decided');
  return decided;
}

// POST /api/teams/requests/:requestId/accept - TF-6 (leader accepts a JOIN) / TF-7 (student accepts an INVITE)
export async function acceptRequest(actor, requestId) {
  const { request, team: found } = await loadRequest(requestId, actor);
  const term = await activeTermOf(found);
  const join = request.kind === 'JOIN';
  if (join ? !sameId(found.leader, actor._id) : !sameId(request.student, actor._id)) {
    throw teamError(403, 'NOT_ALLOWED', join ? 'Only the team leader can accept a join request' : 'Only the invited student can accept an invite');
  }
  // The joining student must still take the course and have an active account.
  const joiner = join ? await User.findOne({ _id: request.student, role: { $in: STUDENT_ROLES }, isActive: true }).lean() : actor;
  if (!joiner) throw teamError(409, 'STUDENT_UNAVAILABLE', 'This student account is no longer active');
  const courses = await teamCourseReader.coursesOf(joiner, term);
  if (!courses.some((row) => sameId(row.courseId, request.course))) {
    throw teamError(409, 'STUDENT_NOT_IN_COURSE', 'This student is no longer registered in the course');
  }
  const now = new Date();
  const result = await inTransaction(async (session) => {
    const team = await loadTeam(request.team, session);
    assertOpen(team);
    try {
      await TeamMembership.create([{ academicTerm: term._id, course: request.course, student: joiner._id, team: team._id }], { session });
    } catch (error) {
      if (error.code === 11000) throw teamError(409, 'ALREADY_IN_TEAM', 'This student is already in a team for this course');
      throw error;
    }
    // Conditional on a free place, so two accepts for the last place cannot both succeed.
    const joined = await Team.findOneAndUpdate({
      _id: team._id, status: 'OPEN', 'members.student': { $ne: joiner._id },
      $expr: { $lt: [{ $size: '$members' }, '$capacity'] },
    }, { $push: { members: { student: joiner._id, joinedAt: now } }, $inc: { revision: 1 } }, { new: true, session });
    if (!joined) throw teamError(409, 'TEAM_FULL', 'This team is already full');
    const decided = await decide(request._id, actor._id, 'ACCEPTED', session, now);
    await afterJoin(joiner._id, term._id, request.course, session, now);
    let saved = joined;
    if (joined.members.length >= joined.capacity) {
      saved = await Team.findOneAndUpdate({ _id: team._id }, { $set: { status: 'FULL' }, $inc: { revision: 1 } }, { new: true, session }) ?? joined;
      await cancelPending({ team: team._id }, 'TEAM_FULL', session, now);
    }
    return { decided, team: saved };
  });
  const code = await courseCode(request.course);
  if (join) await notifyTeamJoinAccepted(joiner._id, code);
  else await notifyTeamInviteAccepted(result.team.leader, actor, code);
  if (result.team.status === 'FULL') await notifyTeamFull(result.team.members.map((member) => member.student), code);
  return { request: requestView(result.decided), team: teamSummary(result.team) };
}

// POST /api/teams/requests/:requestId/reject - TF-6 / TF-7. No reason is recorded or shown.
export async function rejectRequest(actor, requestId) {
  const { request, team } = await loadRequest(requestId, actor);
  await activeTermOf(team);
  const join = request.kind === 'JOIN';
  if (join ? !sameId(team.leader, actor._id) : !sameId(request.student, actor._id)) {
    throw teamError(403, 'NOT_ALLOWED', join ? 'Only the team leader can reject a join request' : 'Only the invited student can decline an invite');
  }
  const decided = await inTransaction((session) => decide(request._id, actor._id, 'REJECTED', session, new Date()));
  const code = await courseCode(request.course);
  if (join) await notifyTeamJoinRejected(request.student, code);
  else await notifyTeamInviteDeclined(team.leader, actor, code);
  return { request: requestView(decided) };
}

// POST /api/teams/requests/:requestId/withdraw - TF-9 (the student withdraws a JOIN, the leader an INVITE)
export async function withdrawRequest(actor, requestId) {
  const { request, team } = await loadRequest(requestId, actor);
  await activeTermOf(team);
  const join = request.kind === 'JOIN';
  if (join ? !sameId(request.student, actor._id) : !sameId(team.leader, actor._id)) {
    throw teamError(403, 'NOT_ALLOWED', join ? 'Only the student who sent it can withdraw a join request' : 'Only the team leader can withdraw an invite');
  }
  const decided = await inTransaction((session) => decide(request._id, actor._id, 'WITHDRAWN', session, new Date()));
  return { request: requestView(decided) };
}
