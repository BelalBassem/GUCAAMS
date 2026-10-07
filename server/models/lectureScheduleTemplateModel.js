import mongoose from 'mongoose';
import { generatedTemplateSchema } from './generatedTemplateSchema.js';

export default mongoose.model('LectureScheduleTemplate', generatedTemplateSchema(), 'LectureScheduleTemplates');
