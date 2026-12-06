import mongoose from 'mongoose';

// Team Finder: one row per student in a team. The unique index makes "at most one team
// per course and term" a database rule, so two simultaneous joins cannot both succeed.
// A student can still be in teams of different courses.
const schema = new mongoose.Schema({
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  team: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', required: true },
}, { strict: 'throw', timestamps: true, versionKey: false });

schema.index({ student: 1, academicTerm: 1, course: 1 }, { unique: true, name: 'one_team_per_student_course_term' });
schema.index({ team: 1 });

export default mongoose.model('TeamMembership', schema, 'TeamMemberships');
