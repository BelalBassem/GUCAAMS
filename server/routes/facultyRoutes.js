import { Router } from 'express';
import { listFaculties } from '../controllers/facultyController.js';

const router = Router();

router.get('/', listFaculties);

export default router;
