import mongoose from 'mongoose';
import { generatedTemplateSchema } from './generatedTemplateSchema.js';

// Each subgroup stores its tutorial and lab meetings together. Readers merge
// the parent lecture timetable without storing duplicate lecture meetings.
export default mongoose.model('TutorialScheduleTemplate', generatedTemplateSchema(true), 'TutorialScheduleTemplates');
