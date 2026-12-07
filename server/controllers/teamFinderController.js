import * as teams from './teamFinderService.js';

// Team Finder (Sprint 3) HTTP handlers. Errors that carry a status become
// { error, code } responses; anything else goes to the global error handler.
const endpoint = (fn, status = 200) => async (req, res, next) => {
  try {
    return res.status(status).json(await fn(req));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
};

export const listMyCourses = endpoint((req) => teams.listMyCourses(req.user));
export const getCourseBoard = endpoint((req) => teams.getCourseBoard(req.user, req.params.courseId, req.query));
export const getMyTeams = endpoint((req) => teams.getMyTeams(req.user));
export const createTeam = endpoint((req) => teams.createTeam(req.user, req.params.courseId, req.body), 201);
export const updateTeam = endpoint((req) => teams.updateTeam(req.user, req.params.teamId, req.body));
export const deleteTeam = endpoint((req) => teams.deleteTeam(req.user, req.params.teamId));
export const leaveTeam = endpoint((req) => teams.leaveTeam(req.user, req.params.teamId));
export const startSeeking = endpoint((req) => teams.startSeeking(req.user, req.params.courseId, req.body));
export const stopSeeking = endpoint((req) => teams.stopSeeking(req.user, req.params.courseId));
export const requestToJoin = endpoint((req) => teams.requestToJoin(req.user, req.params.teamId, req.body), 201);
export const inviteStudent = endpoint((req) => teams.inviteStudent(req.user, req.params.teamId, req.body), 201);
export const acceptRequest = endpoint((req) => teams.acceptRequest(req.user, req.params.requestId));
export const rejectRequest = endpoint((req) => teams.rejectRequest(req.user, req.params.requestId));
export const withdrawRequest = endpoint((req) => teams.withdrawRequest(req.user, req.params.requestId));
