import { Router } from 'express';
import { archiveCourse, createCourse, getCourse, listCourses, updateCourse } from '../controllers/courseController.js';

const router = Router();

router.get('/', listCourses);
router.get('/:id', getCourse);
router.post('/', createCourse);
router.patch('/:id', updateCourse);
router.delete('/:id', archiveCourse);

export default router;
