import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  acceptRequest, createTeam, deleteTeam, getCourseBoard, getMyTeams, inviteStudent, leaveTeam, listMyCourses,
  rejectRequest, requestToJoin, startSeeking, stopSeeking, updateTeam, withdrawRequest,
} from '../controllers/teamFinderController.js';

// Team Finder (Sprint 3): students only. Staff cannot see the course boards.
const router = Router();
router.use(requireAuth, requireRole('normal_student', 'advising_student'));

router.get('/courses', listMyCourses);
router.get('/courses/:courseId', getCourseBoard);
router.post('/courses/:courseId/teams', createTeam);
router.put('/courses/:courseId/seeking', startSeeking);
router.delete('/courses/:courseId/seeking', stopSeeking);
router.get('/me', getMyTeams);
router.post('/requests/:requestId/accept', acceptRequest);
router.post('/requests/:requestId/reject', rejectRequest);
router.post('/requests/:requestId/withdraw', withdrawRequest);
router.patch('/:teamId', updateTeam);
router.delete('/:teamId', deleteTeam);
router.post('/:teamId/requests', requestToJoin);
router.post('/:teamId/invites', inviteStudent);
router.post('/:teamId/leave', leaveTeam);

export default router;
