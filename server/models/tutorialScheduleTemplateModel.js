import mongoose from 'mongoose';
import { generatedTemplateSchema } from './generatedTemplateSchema.js';

// Tutorials and labs use separate component records for the same tutorialNumber.
// Readers combine both records with their parent lecture timetable.
export default mongoose.model('TutorialScheduleTemplate', generatedTemplateSchema(true), 'TutorialScheduleTemplates');
