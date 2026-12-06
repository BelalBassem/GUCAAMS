import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { requireAdvisingMember } from '../middleware/advisingMiddleware.js';
import { applyAssistantOption, getAssistantRun, getAssistantStatus, listAssistantRuns, postAssistantRun } from '../controllers/advisorAssistantController.js';

// AI Advisor Assistant (Omar, Sprint 3 extra feature). Advisors only; every run is also checked
// against the student's currently assigned Advisor in the service.
const router = Router();
const advisor = [requireAuth, requireRole('advisor'), requireAdvisingMember];

router.get('/status', ...advisor, getAssistantStatus);
router.get('/runs', ...advisor, listAssistantRuns);
router.post('/runs', ...advisor, postAssistantRun);
router.get('/runs/:runId', ...advisor, getAssistantRun);
router.post('/runs/:runId/options/:optionId/apply', ...advisor, applyAssistantOption);

export default router;
