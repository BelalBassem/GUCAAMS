import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  source: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  target: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  sourceName: { type: String, required: true },
  targetName: { type: String, required: true },
  status: { type: String, enum: ['QUEUED', 'REVIEW', 'PUBLISHED', 'EMPTY'], default: 'QUEUED' },
  revision: { type: Number, default: 0 },
  created: { type: [mongoose.Schema.Types.Mixed], default: [] },
  skipped: { type: [mongoose.Schema.Types.Mixed], default: [] },
  groups: { type: [mongoose.Schema.Types.Mixed], default: [] },
  meetings: { type: [mongoose.Schema.Types.Mixed], default: [] },
}, { strict: 'throw', timestamps: true });

schema.index({ target: 1, source: 1, status: 1 });
export default mongoose.model('OfferingDuplication', schema);
