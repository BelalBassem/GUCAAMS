import { Router } from 'express';
import {
  archiveCourse,
  createCourse,
  getCourse,
  listCourses,
  updateCourse,
} from '../controllers/courseController.js';
import { importCourses } from '../controllers/courseImportController.js';
import { receiveCourseCsvUpload } from '../middleware/courseCsvUpload.js';

const router = Router();

router.post('/import', receiveCourseCsvUpload, importCourses);
router.get('/', listCourses);
router.get('/:id', getCourse);
router.post('/', createCourse);
router.patch('/:id', updateCourse);
router.delete('/:id', archiveCourse);

export default router;
