import mongoose from 'mongoose';

// Offering-owned coordination record; Belal's term model stays unchanged.
const schema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm' },
  revision: { type: Number, default: 0 },
}, { versionKey: false });

export default mongoose.model('OfferingTermLock', schema);
