import mongoose from 'mongoose';

// Team Finder: a student without a team in a course who is looking for one.
// One post per student, course and term; it is removed when the student joins a team.
const schema = new mongoose.Schema({
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  note: { type: String, trim: true, maxlength: 300, default: '' },
}, { strict: 'throw', timestamps: true, versionKey: false });

schema.index({ student: 1, academicTerm: 1, course: 1 }, { unique: true, name: 'one_seeker_post_per_student_course_term' });
schema.index({ academicTerm: 1, course: 1, createdAt: -1 });

export default mongoose.model('TeamSeeker', schema, 'TeamSeekers');
