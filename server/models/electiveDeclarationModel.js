import mongoose from 'mongoose';

const selection = new mongoose.Schema({
  blockNumber: { type: Number, required: true, min: 1, validate: Number.isInteger },
  courseOffering: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  academicRecord: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicRecord', required: true },
}, { _id: false, strict: 'throw' });
const schema = new mongoose.Schema({ student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  selections: { type: [selection], default: [], validate: { validator: (rows) => new Set(rows.map((row) => row.blockNumber)).size === rows.length
    && new Set(rows.map((row) => String(row.courseOffering))).size === rows.length, message: 'Select distinct courses and blocks' } },
  revision: { type: Number, default: 0, min: 0, validate: Number.isInteger },
}, { strict: 'throw', timestamps: true, optimisticConcurrency: true });
schema.index({ student: 1, academicTerm: 1 }, { unique: true });
schema.index({ academicTerm: 1, 'selections.courseOffering': 1 });
schema.index({ 'selections.academicRecord': 1 });
export default mongoose.model('ElectiveDeclaration', schema);
