import { Router } from 'express';
import { archiveTerm, createTerm, getTerm, listTerms, updateTerm } from '../controllers/termController.js';

const router = Router();

router.get('/', listTerms);
router.get('/:id', getTerm);
router.post('/', createTerm);
router.patch('/:id', updateTerm);
router.delete('/:id', archiveTerm);

export default router;
