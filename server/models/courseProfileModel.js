import mongoose from 'mongoose';

// Descriptive data for a catalogue course, used by the AI Advisor Assistant to explain and rank
// electives. Kept beside the catalogue (one profile per course) so the Course model and its CSV
// import stay unchanged.
const schema = new mongoose.Schema({
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true, unique: true },
  track: { type: String, trim: true, maxLength: 80, default: '' },
  description: { type: String, trim: true, maxLength: 1000, default: '' },
  topics: { type: [{ type: String, trim: true, maxLength: 60 }], default: [] },
  skills: { type: [{ type: String, trim: true, maxLength: 60 }], default: [] },
  // Core courses whose grades predict how well a student will do in this one.
  relatedCourses: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Course' }], default: [] },
}, { timestamps: true, versionKey: false });

export default mongoose.model('CourseProfile', schema, 'CourseProfiles');
