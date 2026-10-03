import { Router } from 'express';
import { listMajors } from '../controllers/majorController.js';

const router = Router();

router.get('/', listMajors);

export default router;
