import { Router } from 'express';
import { requireAdmin } from '../config/authMiddleware.js';
import { archiveTerm, createTerm, getTerm, listTerms, updateTerm } from '../controllers/termController.js';

const router = Router();

router.get('/', listTerms);
router.get('/:id', getTerm);
router.post('/', requireAdmin, createTerm);
router.patch('/:id', requireAdmin, updateTerm);
router.delete('/:id', requireAdmin, archiveTerm);

export default router;
