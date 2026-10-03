import mongoose from 'mongoose';

const majorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    faculty: { type: mongoose.Schema.Types.ObjectId, ref: 'Faculty', required: true },
  },
  { timestamps: true }
);

majorSchema.index({ faculty: 1, name: 1 }, { unique: true });

export default mongoose.model('Major', majorSchema);
